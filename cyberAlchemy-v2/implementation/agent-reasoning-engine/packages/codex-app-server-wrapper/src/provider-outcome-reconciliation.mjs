import {randomBytes} from 'node:crypto';
import {closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, opendirSync, readlinkSync,
  realpathSync, unlinkSync, writeSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {canonicalJson, digestValue, freezeResult} from './canonical.mjs';
import {decodeJournal, journalBinding, validGatewayProviderDurableState} from './gateway-provider-journal.mjs';
import {captureProviderOutcomeWitnesses} from './provider-outcome-witness.mjs';
import {acquireProviderRecoveryClaim} from './provider-recovery-transaction.mjs';
import {observeProviderWriterIdentity, providerWriterBindingMatches, validProviderWriterMarker} from './provider-writer-identity.mjs';
import {acquireProviderRecoveryFence, privateRecoveryOwner, providerRecoverySocketFence, providerRecoveryStateFence,
  sameRecoveryOwner, syncRecoveryDirectory} from './provider-recovery-fence.mjs';
import {captureProviderSocketIdentity, hashProviderEvidence, readProviderEvidence, readProviderSocketWitness, writeProviderEvidence} from './provider-socket-witness.mjs';

const MAX = 8 * 1024 * 1024, ID = /^[a-f0-9]{32}$/;
const fail = suffix => {throw new Error('gateway.provider-journal-reconciliation-' + suffix);};
const identity = i => ({dev: i.dev, ino: i.ino});
const fileIdentity = i => ({...identity(i), size: i.size, mtime_ms: i.mtimeMs, ctime_ms: i.ctimeMs});
const closed = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const same = (a, b) => canonicalJson(a) === canonicalJson(b);
function namespace() {
  if (process.platform !== 'linux') fail('platform-unsupported');
  let ns; try {ns = readlinkSync('/proc/self/ns/net');} catch {fail('namespace-unavailable');}
  if (!/^net:\[[0-9]{1,20}\]$/.test(ns)) fail('namespace-unavailable'); return ns;
}
function directory(path) {
  const info = lstatSync(path);
  if (!info.isDirectory() || !privateRecoveryOwner(info) || realpathSync(path) !== path) fail('directory-invalid'); return info;
}
function json(file) {
  const text = new TextDecoder('utf-8', {fatal: true}).decode(file.bytes), value = JSON.parse(text);
  if (canonicalJson(value) + '\n' !== text) fail('metadata-invalid'); return value;
}
const optional = (path, max) => lstatSync(path, {throwIfNoEntry: false}) ? readProviderEvidence(path, max) : null;
const archivePath = (root, id) => join(root, 'provider-reconciliation-' + id);
function boundedEntries(path, maximum, allowed = null) {
  const dir = opendirSync(path); let count = 0, archives = 0;
  try {for (let row; (row = dir.readSync());) {
    if (++count > maximum || (allowed && !allowed.includes(row.name))) fail('capacity-or-entry-invalid');
    if (!allowed && row.name.startsWith('provider-reconciliation-') && ++archives >= 16) fail('capacity-or-entry-invalid');
  }} finally {dir.closeSync();}
}
const names = ['transaction.json', 'original.jsonl', 'intended.jsonl', 'writer.json', 'socket-owner.json', 'result.json'];

function material(options, original, lock, socketWitness, socket, rootInfo, journalInfo, archive_id) {
  const {selected, durable_state} = options, binding = journalBinding(selected, durable_state), decoded = decodeJournal(original, options);
  const witnesses = captureProviderOutcomeWitnesses({...options, root: durable_state.state_dir, binding, decoded,
    journal_identity: journalInfo, retain_results: true});
  const writerSha = hashProviderEvidence(lock.bytes), uncertain = [...decoded.requests.values()].filter(r => r.status === 'unknown');
  if (!uncertain.length) fail('no-uncertain-requests');
  let sequence = decoded.sequence, previous_digest = decoded.previousDigest;
  const additions = [], pins = []; let missing = 0;
  for (const row of uncertain) {
    const w = witnesses.records.get(row.request.request_id);
    if (!w || w.writer_sha256 !== writerSha) {missing++; continue;}
    const record = {schema_version: 'are.gateway-provider-journal-record/v1', sequence: ++sequence, previous_digest,
      event: {status: 'completed', request: row.request, result: w.result}};
    previous_digest = digestValue(record);
    additions.push(Buffer.from(canonicalJson({...record, record_digest: previous_digest}) + '\n'));
    pins.push({request_id: row.request.request_id, witness_sha256: w.witness_sha256, result_digest: w.result_digest});
  }
  const intended = Buffer.concat([original, ...additions]);
  if (intended.length > MAX) fail('capacity-exceeded');
  const intendedDecoded = decodeJournal(intended, options);
  const plan = {schema_version: 'are.provider-outcome-reconciliation/v1', archive_id, lease_namespace: namespace(),
    binding: {selection_digest: selected.selection_digest, selection_sha256: selected.selection_sha256,
      backend_agent: selected.value.backend_agent, binding_digest: durable_state.binding_digest},
    state_directory: identity(rootInfo), socket_directory: identity(socket.directory), journal_identity: identity(journalInfo),
    writer_identity: fileIdentity(lock.info), writer_sha256: writerSha, witness_identity: fileIdentity(socketWitness.info),
    witness_sha256: hashProviderEvidence(socketWitness.bytes), socket_identity: identity(socket.info),
    original_sha256: hashProviderEvidence(original), intended_sha256: hashProviderEvidence(intended),
    original_bytes: original.length, intended_bytes: intended.length, outcome_pins: pins, authority_effect: 'none'};
  if (Buffer.byteLength(canonicalJson(plan)) > 65536) fail('metadata-budget-exceeded');
  witnesses.verify();
  return {plan, intended, decoded, intendedDecoded, witnesses, missing, uncertain: uncertain.length};
}

function capture(options, own = new Map()) {
  const {selected, durable_state, archive_id = null, verify_selection} = options;
  namespace(); verify_selection();
  if (!validGatewayProviderDurableState(durable_state) || archive_id !== null && (typeof archive_id !== 'string' || !ID.test(archive_id))) fail('selection-invalid');
  const root = durable_state.state_dir, rootInfo = directory(root), socketPath = selected.value.socket_path;
  const socket = captureProviderSocketIdentity(socketPath), journal = readProviderEvidence(join(root, 'provider-requests.jsonl'), MAX);
  const lock = readProviderEvidence(join(root, 'provider-writer.lock'), 4096), marker = json(lock), witness = readProviderSocketWitness(root);
  if (!validProviderWriterMarker(marker) || !providerWriterBindingMatches(marker, journalBinding(selected, durable_state))
    || marker.schema_version !== 'are.gateway-provider-writer/v2'
    || witness.value.writer_sha256 !== hashProviderEvidence(lock.bytes) || witness.value.selection_digest !== selected.selection_digest
    || witness.value.selection_sha256 !== selected.selection_sha256 || witness.value.binding_digest !== durable_state.binding_digest
    || !same(witness.value.socket, socket.value)) fail('writer-or-socket-unverified');
  const archive = archive_id === null ? null : archivePath(root, archive_id), captures = [];
  let archiveInfo = null, transaction = null, original = journal.bytes, intendedCopy = null, result = null;
  const get = (name, max) => {const item = optional(join(archive, name), max); captures.push({name, item}); return item;};
  if (archive) {
    archiveInfo = directory(archive); boundedEntries(archive, 16, names);
    transaction = get('transaction.json', 65537); if (!transaction) fail('metadata-missing');
    const before = get('original.jsonl', MAX), after = get('intended.jsonl', MAX), writer = get('writer.json', 4096), socketOwner = get('socket-owner.json', 4096);
    if (!before || !after || !writer || !socketOwner) fail('archive-incomplete');
    if (!writer.bytes.equals(lock.bytes) || !socketOwner.bytes.equals(witness.bytes)) fail('archive-owner-mismatch');
    original = before.bytes; intendedCopy = after.bytes; result = get('result.json', 32768);
  }
  const m = material(options, original, lock, witness, socket, rootInfo, journal.info, archive_id ?? '0'.repeat(32));
  if (transaction && (!same(json(transaction), m.plan) || !intendedCopy.equals(m.intended))) fail('metadata-or-intent-mismatch');
  if (journal.bytes.length < original.length || journal.bytes.length > m.intended.length
    || !journal.bytes.equals(m.intended.subarray(0, journal.bytes.length))) fail('journal-prefix-mismatch');
  if (m.missing && archive) fail('outcome-evidence-missing');
  const guards = ['state', 'socket'].map(role => {
    const path = role === 'state' ? providerRecoveryStateFence(root) : providerRecoverySocketFence(socketPath);
    const evidence = optional(path, 4096); let owner = 'absent-at-inspection';
    if (evidence) {
      const v = json(evidence);
      if (!archive || !closed(v, ['schema_version', 'nonce', 'marker', 'archive_id', 'transaction_sha256', 'namespace', 'role', 'authority_effect'])
        || v.schema_version !== 'are.provider-recovery-fence/v2' || v.archive_id !== archive_id || v.transaction_sha256 !== digestValue(m.plan)
        || v.namespace !== m.plan.lease_namespace || v.role !== role || v.authority_effect !== 'none'
        || !validProviderWriterMarker(v.marker) || v.marker.schema_version !== 'are.gateway-provider-writer/v2'
        || v.marker.nonce !== v.nonce || !providerWriterBindingMatches(v.marker, m.plan.binding)) fail('guard-unverifiable');
      owner = own.has(path) ? 'owned-current-attempt' : observeProviderWriterIdentity(v.marker);
      if (own.has(path)) own.get(path).verify();
    }
    return {role, path, evidence, owner};
  });
  const writerOwner = observeProviderWriterIdentity(marker), complete = journal.bytes.equals(m.intended);
  const record = {schema_version: 'are.gateway-provider-outcome-reconciliation-result/v1', status: 'journal-reconciled', archive_id,
    selection_digest: selected.selection_digest, selection_sha256: selected.selection_sha256, binding_digest: durable_state.binding_digest,
    original_journal_sha256: m.plan.original_sha256, reconciled_journal_sha256: m.plan.intended_sha256,
    completion_basis: 'retained-local-callback-output',
    reconciled_request_count: m.uncertain, record_count: m.intendedDecoded.requests.size,
    original_writer_retained: true, explicit_writer_reclamation_required: true, provider_redispatch_allowed: false,
    qualification: 'unqualified', authority_effect: 'none'};
  if (result && (!complete || !same(json(result), record))) fail('result-invalid');
  const verify = () => {
    verify_selection(); if (namespace() !== m.plan.lease_namespace || !sameRecoveryOwner(directory(root), rootInfo)
      || !same(captureProviderSocketIdentity(socketPath).value, socket.value)) fail('owner-changed');
    for (const [path, item, max] of [[join(root, 'provider-requests.jsonl'), journal, MAX], [join(root, 'provider-writer.lock'), lock, 4096],
      [join(root, 'provider-socket-owner.json'), witness, 4096]]) {
      const now = readProviderEvidence(path, max);
      if (!same(fileIdentity(now.info), fileIdentity(item.info)) || !now.bytes.equals(item.bytes)) fail('owner-changed');
    }
    for (const g of guards) {
      const now = optional(g.path, 4096);
      if (!!now !== !!g.evidence || now && (!same(fileIdentity(now.info), fileIdentity(g.evidence.info)) || !now.bytes.equals(g.evidence.bytes))) fail('guard-changed');
    }
    if (archive) {
      if (!sameRecoveryOwner(directory(archive), archiveInfo)) fail('owner-changed'); boundedEntries(archive, 16, names);
      for (const {name, item} of captures) {
        const now = optional(join(archive, name), name.endsWith('.jsonl') ? MAX : name === 'transaction.json' ? 65537 : 32768);
        if (!!now !== !!item || now && (!same(fileIdentity(now.info), fileIdentity(item.info)) || !now.bytes.equals(item.bytes))) fail('archive-changed');
      }
    }
    m.witnesses.verify();
  };
  verify();
  const eligible = writerOwner === 'dead-at-inspection' && m.missing === 0
    && guards.every(g => ['absent-at-inspection', 'dead-at-inspection', 'owned-current-attempt'].includes(g.owner));
  const summary = freezeResult({schema_version: 'are.gateway-provider-outcome-reconciliation-inspection/v1', archive_id,
    selection_digest: selected.selection_digest, selection_sha256: selected.selection_sha256, binding_digest: durable_state.binding_digest,
    original_journal_sha256: m.plan.original_sha256, intended_journal_sha256: m.plan.intended_sha256,
    current_journal_sha256: hashProviderEvidence(journal.bytes), journal_bytes: journal.bytes.length, intended_bytes: m.intended.length,
    uncertain_request_count: m.uncertain, matched_outcome_count: m.uncertain - m.missing, original_writer_state: writerOwner,
    journal_state: complete ? 'intended-complete' : journal.bytes.length === original.length ? 'original' : 'intended-prefix',
    state_guard_owner: guards[0].owner, socket_guard_owner: guards[1].owner, eligible_for_explicit_reconciliation: eligible,
    snapshot_digest: digestValue({plan: m.plan, journal: fileIdentity(journal.info), writerOwner,
      guards: guards.map(g => ({role: g.role, owner: g.owner, sha256: g.evidence && hashProviderEvidence(g.evidence.bytes)})),
      result: result && hashProviderEvidence(result.bytes)}),
    automatic_recovery_allowed: false, provider_redispatch_allowed: false, qualification: 'unqualified', authority_effect: 'none'});
  return {root, rootInfo, socket, journal, lock, witness, archive, archiveInfo, result, guards, verify, summary, record, ...m};
}
export function inspectProviderOutcomeReconciliation(options) {return capture(options).summary;}

async function run(options, create) {
  let initial = capture(options), own = new Map(), touched = false;
  if (!same(initial.summary, options.expected_snapshot)) fail('snapshot-mismatch');
  if (!initial.summary.eligible_for_explicit_reconciliation) fail('ineligible');
  // Same journal/namespace claim across all new/resumed reconciliation archives.
  const claim = await acquireProviderRecoveryClaim({plan: {...initial.plan,
    archive_id: digestValue({journal: initial.plan.journal_identity, operation: 'local-output-reconciliation'}).slice(0, 32)}});
  try {
    if (!same(capture(options).summary, options.expected_snapshot)) fail('snapshot-mismatch');
    if (create) {
      boundedEntries(initial.root, 128);
      const archive_id = randomBytes(16).toString('hex'), archive = archivePath(initial.root, archive_id);
      const plan = {...initial.plan, archive_id}; initial.verify(); claim.verify();
      mkdirSync(archive, {mode: 0o700}); const archiveInfo = directory(archive); touched = true;
      syncRecoveryDirectory(initial.root, initial.rootInfo);
      for (const [name, bytes] of [['original.jsonl', initial.journal.bytes], ['intended.jsonl', initial.intended],
        ['writer.json', initial.lock.bytes], ['socket-owner.json', initial.witness.bytes]]) {
        initial.verify(); claim.verify(); writeProviderEvidence(join(archive, name), bytes);
      }
      syncRecoveryDirectory(archive, archiveInfo); initial.verify(); claim.verify();
      writeProviderEvidence(join(archive, 'transaction.json'), Buffer.from(canonicalJson(plan) + '\n'));
      syncRecoveryDirectory(archive, archiveInfo); options = {...options, archive_id};
    }
    const current = () => {claim.verify(); const v = capture(options, own); if (!v.summary.eligible_for_explicit_reconciliation) fail('ineligible'); return v;};
    let value = current();
    for (const g of value.guards.filter(g => !g.evidence)) {
      current(); own.set(g.path, acquireProviderRecoveryFence(g.path, {transaction: value.plan, role: g.role}));
    }
    value = current();
    if (value.journal.bytes.length < value.intended.length) {
      const path = join(value.root, 'provider-requests.jsonl');
      const fd = openSync(path, constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        if (!same(fileIdentity(fstatSync(fd)), fileIdentity(value.journal.info))) fail('journal-changed');
        let offset = value.journal.bytes.length;
        while (offset < value.intended.length) {
          current(); const n = writeSync(fd, value.intended, offset, value.intended.length - offset);
          if (n < 1) fail('write-incomplete'); touched = true; offset += n;
        }
        fsyncSync(fd);
      } finally {closeSync(fd);}
      syncRecoveryDirectory(value.root, value.rootInfo);
    } else {
      const fd = openSync(join(value.root, 'provider-requests.jsonl'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {if (!same(fileIdentity(fstatSync(fd)), fileIdentity(value.journal.info))) fail('journal-changed'); fsyncSync(fd);} finally {closeSync(fd);}
    }
    value = current();
    if (value.summary.journal_state !== 'intended-complete') fail('completion-unconfirmed');
    decodeJournal(value.journal.bytes, options);
    if (!value.result) {touched = true; writeProviderEvidence(join(value.archive, 'result.json'), Buffer.from(canonicalJson(value.record) + '\n'));}
    syncRecoveryDirectory(value.archive, value.archiveInfo);
    for (const g of current().guards) {
      current(); touched = true;
      if (own.has(g.path)) {own.get(g.path).release(); own.delete(g.path);}
      else {unlinkSync(g.path); syncRecoveryDirectory(dirname(g.path), directory(dirname(g.path)));}
    }
    value = capture(options);
    if (!value.result || value.summary.journal_state !== 'intended-complete'
      || value.guards.some(g => g.evidence)) fail('release-unconfirmed');
    return freezeResult({...value.record, status: 'reconciled'});
  } catch (error) {
    for (const guard of own.values()) {try {touched ? guard.retain() : guard.release();} catch { /* Preserve uncertain ownership. */ }}
    if (error.message?.startsWith('gateway.provider-')) throw error; fail('uncertain');
  } finally {await claim.close();}
}
export const reconcileProviderOutcomes = options => run({...options, archive_id: null}, true);
export const resumeProviderOutcomeReconciliation = options => run(options, false);

// Open Questions: local callback completion is not external effect success;
// partial/corrupt/uncommitted metadata is retained, not repaired. Same-user
// authenticity/inode-CAS, power-loss/native/Windows qualification remain separate.
