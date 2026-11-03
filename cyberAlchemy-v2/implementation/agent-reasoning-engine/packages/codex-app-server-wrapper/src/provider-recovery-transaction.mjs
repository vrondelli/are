import {createServer} from 'node:net';
import {linkSync, lstatSync, opendirSync, readlinkSync, realpathSync, unlinkSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {canonicalJson, digestValue, freezeResult} from './canonical.mjs';
import {decodeJournal, validGatewayProviderDurableState} from './gateway-provider-journal.mjs';
import {observeProviderWriterIdentity, providerWriterBindingMatches, validProviderWriterMarker} from './provider-writer-identity.mjs';
import {acquireProviderRecoveryFence, privateRecoveryOwner, providerRecoverySocketFence,
  providerRecoveryStateFence, sameRecoveryOwner, syncRecoveryDirectory} from './provider-recovery-fence.mjs';
import {hashProviderEvidence, readProviderEvidence, readProviderSocketWitness, writeProviderEvidence} from './provider-socket-witness.mjs';

const fail = suffix => {throw new Error('gateway.provider-journal-recovery-transaction-' + suffix);};
const HEX = /^[a-f0-9]{64}$/, ID = /^[a-f0-9]{32}$/, NS = /^net:\[[0-9]{1,20}\]$/;
const closed = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const identity = info => ({dev: info.dev, ino: info.ino});
const fileIdentity = (info, ctime = true) => ({...identity(info), size: info.size, mtime_ms: info.mtimeMs,
  ...(ctime ? {ctime_ms: info.ctimeMs} : {})});
const binding = (selected, state) => ({selection_digest: selected.selection_digest, selection_sha256: selected.selection_sha256,
  backend_agent: selected.value.backend_agent, binding_digest: state.binding_digest});
function namespace() {
  if (process.platform !== 'linux') fail('platform-unsupported');
  let value; try {value = readlinkSync('/proc/self/ns/net');} catch {fail('namespace-unavailable');}
  if (!NS.test(value)) fail('namespace-unavailable'); return value;
}
function privateDirectory(path, expected = null) {
  const info = lstatSync(path);
  if (!info.isDirectory() || !privateRecoveryOwner(info) || realpathSync(path) !== path
    || (expected && !sameRecoveryOwner(info, expected))) fail('directory-changed');
  return info;
}
const optionalFile = (path, maximum, links = [1]) => lstatSync(path, {throwIfNoEntry: false})
  ? {...readProviderEvidence(path, maximum, {allowed_links: links}), path} : null;
function jsonEvidence(captured) {
  const text = new TextDecoder('utf-8', {fatal: true}).decode(captured.bytes), value = JSON.parse(text);
  if (canonicalJson(value) + '\n' !== text) fail('evidence-invalid'); return value;
}
const validIdentity = (v, keys) => closed(v, keys) && keys.every(k => typeof v[k] === 'number' && Number.isFinite(v[k]) && v[k] >= 0)
  && ['dev', 'ino', 'size'].filter(k => keys.includes(k)).every(k => Number.isSafeInteger(v[k]));
const initialKeys = ['schema_version', 'backend_agent', 'selection_digest', 'selection_sha256', 'binding_digest',
  'journal_status', 'writer_status', 'writer_owner_state', 'journal_sha256', 'writer_sha256', 'journal_bytes', 'record_count',
  'completed_request_count', 'uncertain_request_count', 'retained_result_bytes', 'uncertain_requests',
  'automatic_recovery_allowed', 'provider_redispatch_allowed', 'qualification', 'authority_effect'];
function validTransaction(v, options) {
  const {selected, durable_state} = options, b = binding(selected, durable_state), i = v?.initial;
  return closed(v, ['schema_version', 'archive_id', 'lease_namespace', 'binding', 'initial', 'state_directory',
    'socket_directory', 'journal_identity', 'writer_identity', 'witness_identity', 'socket_identity', 'witness_sha256', 'authority_effect'])
    && v.schema_version === 'are.provider-recovery-transaction/v1' && ID.test(v.archive_id ?? '')
    && typeof v.lease_namespace === 'string' && NS.test(v.lease_namespace) && v.authority_effect === 'none'
    && canonicalJson(v.binding) === canonicalJson(b) && typeof v.witness_sha256 === 'string' && HEX.test(v.witness_sha256)
    && validIdentity(v.state_directory, ['dev', 'ino']) && validIdentity(v.socket_directory, ['dev', 'ino'])
    && validIdentity(v.socket_identity, ['dev', 'ino'])
    && validIdentity(v.journal_identity, ['dev', 'ino', 'size', 'mtime_ms', 'ctime_ms'])
    && validIdentity(v.writer_identity, ['dev', 'ino', 'size', 'mtime_ms'])
    && validIdentity(v.witness_identity, ['dev', 'ino', 'size', 'mtime_ms', 'ctime_ms'])
    && closed(i, initialKeys) && i.schema_version === 'are.gateway-provider-recovery-inspection/v2'
    && Object.keys(b).every(k => i[k] === b[k]) && i.journal_status === 'completed-only'
    && i.writer_status === 'present-unverified' && i.writer_owner_state === 'dead-at-inspection'
    && ['journal_sha256', 'writer_sha256'].every(k => typeof i[k] === 'string' && HEX.test(i[k]))
    && Number.isSafeInteger(i.journal_bytes) && i.journal_bytes > 0 && i.journal_bytes <= 8 * 1024 * 1024
    && Number.isSafeInteger(i.record_count) && i.record_count >= 0 && i.record_count <= options.limits.request_records
    && i.completed_request_count === i.record_count && i.uncertain_request_count === 0
    && Array.isArray(i.uncertain_requests) && i.uncertain_requests.length === 0
    && Number.isSafeInteger(i.retained_result_bytes) && i.retained_result_bytes >= 0
    && i.retained_result_bytes <= options.limits.retained_result_bytes
    && i.automatic_recovery_allowed === false && i.provider_redispatch_allowed === false
    && i.qualification === 'unqualified' && i.authority_effect === 'none';
}
export function createProviderRecoveryTransaction({archive_id, selected, durable_state, initial, directory, socket, journal, lock, witness}) {
  return freezeResult({schema_version: 'are.provider-recovery-transaction/v1', archive_id, lease_namespace: namespace(),
    binding: binding(selected, durable_state), initial, state_directory: identity(directory), socket_directory: identity(socket.directory),
    journal_identity: fileIdentity(journal.info), writer_identity: fileIdentity(lock.info, false), witness_identity: fileIdentity(witness.info),
    socket_identity: identity(socket.info), witness_sha256: hashProviderEvidence(witness.bytes), authority_effect: 'none'});
}
const archiveNames = ['transaction.json', 'provider-requests.jsonl', 'provider-socket-owner.json', 'inspection.json',
  'provider-writer.lock', 'provider.sock', 'result.json'];
function checkArchiveEntries(path) {
  const dir = opendirSync(path); let count = 0;
  try {let entry; while ((entry = dir.readSync())) {
    if (++count > 16 || !archiveNames.includes(entry.name)) fail('archive-entry-invalid');
  }} finally {dir.closeSync();}
}
function archivedResult(plan) {
  const i = plan.initial;
  return {schema_version: 'are.gateway-provider-reclamation/v1', status: 'archived', archive_id: plan.archive_id,
    selection_digest: plan.binding.selection_digest, selection_sha256: plan.binding.selection_sha256,
    binding_digest: plan.binding.binding_digest, journal_sha256: i.journal_sha256, writer_sha256: i.writer_sha256,
    record_count: i.record_count, retained_result_bytes: i.retained_result_bytes,
    provider_redispatch_allowed: false, qualification: 'unqualified', authority_effect: 'none'};
}
// Exact private capture. JSON metadata is an integrity binding, not signature,
// proof of outcome, permission to overwrite evidence, or a completed receipt.
function capture(options, own = new Map(), previousFences = new Map()) {
  const {selected, durable_state, archive_id, verify_selection} = options;
  if (!validGatewayProviderDurableState(durable_state) || typeof archive_id !== 'string' || !ID.test(archive_id)) fail('selection-invalid');
  const ns = namespace(); verify_selection();
  const root = durable_state.state_dir, archive = join(root, 'provider-recovery-' + archive_id), socketPath = selected.value.socket_path;
  const rootInfo = privateDirectory(root), archiveInfo = privateDirectory(archive), parentInfo = privateDirectory(dirname(socketPath));
  checkArchiveEntries(archive);
  const captures = [];
  const get = (path, max, links) => {const value = optionalFile(path, max, links); captures.push({path, value}); return value;};
  const manifest = get(join(archive, 'transaction.json'), 32768);
  if (!manifest) fail('metadata-missing'); const plan = jsonEvidence(manifest), planSha = hashProviderEvidence(manifest.bytes.subarray(0, -1));
  if (!validTransaction(plan, options) || plan.archive_id !== archive_id) fail('metadata-invalid');
  if (plan.lease_namespace !== ns) fail('namespace-mismatch');
  if (!sameRecoveryOwner(rootInfo, plan.state_directory) || !sameRecoveryOwner(parentInfo, plan.socket_directory)) fail('directory-changed');
  const journal = get(join(root, 'provider-requests.jsonl'), 8 * 1024 * 1024);
  if (!journal || canonicalJson(fileIdentity(journal.info)) !== canonicalJson(plan.journal_identity)
    || journal.bytes.length !== plan.initial.journal_bytes || hashProviderEvidence(journal.bytes) !== plan.initial.journal_sha256) fail('journal-changed');
  const decoded = decodeJournal(journal.bytes, options);
  if (decoded.requests.size !== plan.initial.record_count || decoded.retainedBytes !== plan.initial.retained_result_bytes
    || [...decoded.requests.values()].some(r => r.status !== 'completed')) fail('outcome-unverified');
  const journalCopy = get(join(archive, 'provider-requests.jsonl'), 8 * 1024 * 1024);
  if (journalCopy && hashProviderEvidence(journalCopy.bytes) !== plan.initial.journal_sha256) fail('archive-copy-invalid');
  const writerPath = join(root, 'provider-writer.lock'), writerCopyPath = join(archive, 'provider-writer.lock');
  const writer = get(writerPath, 4096, [1, 2]), writerCopy = get(writerCopyPath, 4096, [1, 2]);
  if (!writer && !writerCopy) fail('writer-evidence-missing');
  for (const item of [writer, writerCopy].filter(Boolean)) {
    if (canonicalJson(fileIdentity(item.info, false)) !== canonicalJson(plan.writer_identity)
      || item.info.nlink !== Number(!!writer) + Number(!!writerCopy)
      || hashProviderEvidence(item.bytes) !== plan.initial.writer_sha256) fail('writer-changed');
  }
  const marker = jsonEvidence(writer ?? writerCopy);
  if (!validProviderWriterMarker(marker) || !providerWriterBindingMatches(marker, plan.binding)) fail('writer-changed');
  const originalOwner = observeProviderWriterIdentity(marker);
  const witnessPath = join(root, 'provider-socket-owner.json'), witnessCopyPath = join(archive, 'provider-socket-owner.json');
  const witness = get(witnessPath, 4096), witnessCopy = get(witnessCopyPath, 4096);
  if (!witness && !witnessCopy) fail('witness-evidence-missing');
  for (const item of [witness, witnessCopy].filter(Boolean)) {
    if (hashProviderEvidence(item.bytes) !== plan.witness_sha256
      || (item === witness && canonicalJson(fileIdentity(item.info)) !== canonicalJson(plan.witness_identity))) fail('witness-changed');
  }
  const witnessValue = readProviderSocketWitness(witness ? root : archive).value;
  if (witnessValue.selection_digest !== plan.binding.selection_digest || witnessValue.selection_sha256 !== plan.binding.selection_sha256
    || witnessValue.binding_digest !== plan.binding.binding_digest || witnessValue.writer_sha256 !== plan.initial.writer_sha256
    || canonicalJson(witnessValue.socket) !== canonicalJson({...plan.socket_identity,
      parent_dev: plan.socket_directory.dev, parent_ino: plan.socket_directory.ino})) fail('witness-changed');
  const socketCopyPath = join(archive, 'provider.sock');
  const socket = lstatSync(socketPath, {throwIfNoEntry: false}), socketCopy = lstatSync(socketCopyPath, {throwIfNoEntry: false});
  if (!socket && !socketCopy) fail('socket-evidence-missing');
  for (const info of [socket, socketCopy].filter(Boolean)) {
    if (!info.isSocket() || !privateRecoveryOwner(info) || !sameRecoveryOwner(info, plan.socket_identity)
      || info.nlink !== Number(!!socket) + Number(!!socketCopy)) fail('socket-changed');
  }
  const inspection = get(join(archive, 'inspection.json'), 32768), result = get(join(archive, 'result.json'), 4096);
  if (inspection && canonicalJson(jsonEvidence(inspection)) !== canonicalJson(plan.initial)) fail('inspection-changed');
  if (result && canonicalJson(jsonEvidence(result)) !== canonicalJson(archivedResult(plan))) fail('result-changed');
  const fences = [];
  for (const [role, path] of [['state', providerRecoveryStateFence(root)], ['socket', providerRecoverySocketFence(socketPath)]]) {
    const evidence = get(path, 4096); let ownerState = 'absent-at-inspection';
    if (evidence) {
      const v = jsonEvidence(evidence);
      if (!closed(v, ['schema_version', 'nonce', 'marker', 'archive_id', 'transaction_sha256', 'namespace', 'role', 'authority_effect'])
        || v.schema_version !== 'are.provider-recovery-fence/v2' || v.role !== role || v.archive_id !== archive_id
        || v.transaction_sha256 !== planSha || v.namespace !== ns || v.authority_effect !== 'none'
        || !validProviderWriterMarker(v.marker) || v.marker.schema_version !== 'are.gateway-provider-writer/v2'
        || v.nonce !== v.marker.nonce || !providerWriterBindingMatches(v.marker, plan.binding)) fail('fence-unverifiable');
      ownerState = observeProviderWriterIdentity(v.marker);
      if (own.has(path)) own.get(path).verify();
      const old = previousFences.get(path);
      if (old && (!sameRecoveryOwner(old.info, evidence.info) || hashProviderEvidence(old.bytes) !== hashProviderEvidence(evidence.bytes))) fail('fence-changed');
    } else if (own.has(path) || previousFences.has(path)) fail('fence-changed');
    fences.push({role, path, evidence, ownerState});
  }
  const originalsRemoved = !writer && !witness && !socket;
  const completeArchive = !!(journalCopy && writerCopy && witnessCopy && socketCopy && inspection && result);
  const guarded = fences.every(f => f.evidence && (f.ownerState === 'dead-at-inspection' || own.has(f.path)));
  const released = originalsRemoved && completeArchive && fences.every(f => !f.evidence || f.ownerState === 'dead-at-inspection' || own.has(f.path));
  const eligible = originalOwner === 'dead-at-inspection' && (guarded || released);
  // Final stable snapshot checks cover files, absent names, sockets and parents.
  for (const row of captures) {
    const now = lstatSync(row.path, {throwIfNoEntry: false}), old = row.value?.info;
    if (old ? !now || !sameRecoveryOwner(now, old) || now.mode !== old.mode || now.uid !== old.uid || now.nlink !== old.nlink
      || now.size !== old.size || now.mtimeMs !== old.mtimeMs || now.ctimeMs !== old.ctimeMs : now) fail('snapshot-changed');
  }
  for (const [path, old] of [[socketPath, socket], [socketCopyPath, socketCopy]]) {
    const now = lstatSync(path, {throwIfNoEntry: false});
    if (old ? !now?.isSocket() || !sameRecoveryOwner(now, old) || now.nlink !== old.nlink || now.mode !== old.mode || now.ctimeMs !== old.ctimeMs : now) fail('snapshot-changed');
  }
  privateDirectory(root, rootInfo); privateDirectory(archive, archiveInfo); privateDirectory(dirname(socketPath), parentInfo);
  if (namespace() !== ns) fail('namespace-mismatch'); verify_selection();
  const snapshot = digestValue({files: captures.map(r => ({name: r.path, info: r.value ? {...fileIdentity(r.value.info),
    mode: r.value.info.mode, uid: r.value.info.uid, nlink: r.value.info.nlink, sha256: hashProviderEvidence(r.value.bytes)} : null})),
    sockets: [socket, socketCopy].map(i => i ? {...identity(i), mode: i.mode, nlink: i.nlink, ctime_ms: i.ctimeMs} : null),
    directories: [rootInfo, archiveInfo, parentInfo].map(identity), originalOwner, guards: fences.map(f => f.ownerState)});
  const summary = freezeResult({schema_version: 'are.gateway-provider-recovery-transaction-inspection/v1', archive_id,
    selection_digest: selected.selection_digest, selection_sha256: selected.selection_sha256, binding_digest: durable_state.binding_digest,
    transaction_sha256: planSha, snapshot_digest: snapshot, original_writer_state: originalOwner,
    state_guard_owner: fences[0].ownerState, socket_guard_owner: fences[1].ownerState,
    archive_state: completeArchive ? 'retained-complete' : 'retained-partial', original_names_removed: originalsRemoved,
    eligible_for_explicit_resume: eligible, automatic_recovery_allowed: false, provider_redispatch_allowed: false,
    qualification: 'unqualified', authority_effect: 'none'});
  return {summary, plan, root, archive, socketPath, rootInfo, archiveInfo, parentInfo, journal, journalCopy,
    writer, writerCopy, witness, witnessCopy, socket, socketCopy, inspection, result, fences};
}
export const inspectProviderRecoveryTransaction = options => capture(options).summary;

export async function acquireProviderRecoveryClaim(value) {
  const path = '\0are-provider-recovery-' + digestValue({root: value.plan.state_directory,
    archive_id: value.plan.archive_id, binding: value.plan.binding, namespace: value.plan.lease_namespace});
  const server = createServer(socket => socket.destroy()); server.maxConnections = 1;
  let faulted = false;
  await new Promise((resolve, reject) => {
    const error = e => {server.off('listening', ready); reject(new Error('gateway.provider-journal-recovery-transaction-'
      + (e.code === 'EADDRINUSE' ? 'claim-held' : 'claim-unavailable')));};
    const ready = () => {server.off('error', error); resolve();};
    server.once('error', error); server.once('listening', ready); server.listen(path);
  });
  server.on('error', () => {faulted = true;});
  return {verify() {if (faulted || !server.listening || namespace() !== value.plan.lease_namespace) fail('claim-lost');},
    close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))};
}
// Explicit continuation only. Kernel claim disappears on process death, so
// repeated recovery does not recursively need another stale pathname lock.
export async function resumeProviderRecoveryTransaction(options) {
  const initial = capture(options);
  if (canonicalJson(initial.summary) !== canonicalJson(options.expected_snapshot)) fail('snapshot-mismatch');
  if (!initial.summary.eligible_for_explicit_resume) fail('ineligible');
  const claim = await acquireProviderRecoveryClaim(initial), own = new Map(); let touched = false;
  const previousFences = new Map(initial.fences.filter(f => f.evidence).map(f => [f.path, f.evidence]));
  const current = () => {claim.verify(); const value = capture(options, own, previousFences);
    if (!value.summary.eligible_for_explicit_resume) fail('ineligible'); return value;};
  try {
    if (canonicalJson(current().summary) !== canonicalJson(options.expected_snapshot)) fail('snapshot-mismatch');
    for (const f of initial.fences.filter(f => !f.evidence)) {
      const guard = acquireProviderRecoveryFence(f.path, {transaction: initial.plan, role: f.role}); own.set(f.path, guard);
    }
    let value = current();
    for (const [name, present, bytes] of [
      ['provider-requests.jsonl', value.journalCopy, value.journal.bytes],
      ['provider-socket-owner.json', value.witnessCopy, (value.witness ?? value.witnessCopy).bytes],
      ['inspection.json', value.inspection, Buffer.from(canonicalJson(value.plan.initial) + '\n')],
    ]) if (!present) {current(); touched = true; writeProviderEvidence(join(value.archive, name), bytes); syncRecoveryDirectory(value.archive, value.archiveInfo);}
    value = current();
    for (const [from, to, present] of [[join(value.root, 'provider-writer.lock'), join(value.archive, 'provider-writer.lock'), value.writerCopy],
      [value.socketPath, join(value.archive, 'provider.sock'), value.socketCopy]]) {
      if (!present) {current(); touched = true; linkSync(from, to); syncRecoveryDirectory(value.archive, value.archiveInfo);}
    }
    value = current();
    for (const [path, present, parent, info] of [[value.socketPath, value.socket, dirname(value.socketPath), value.parentInfo],
      [join(value.root, 'provider-writer.lock'), value.writer, value.root, value.rootInfo],
      [join(value.root, 'provider-socket-owner.json'), value.witness, value.root, value.rootInfo]]) {
      if (present) {current(); touched = true; unlinkSync(path); syncRecoveryDirectory(parent, info);}
    }
    value = current();
    if (!value.result) {touched = true; writeProviderEvidence(join(value.archive, 'result.json'), Buffer.from(canonicalJson(archivedResult(value.plan)) + '\n'));}
    syncRecoveryDirectory(value.archive, value.archiveInfo); value = current();
    if (value.summary.archive_state !== 'retained-complete' || !value.summary.original_names_removed) fail('incomplete');
    for (const f of value.fences) {
      claim.verify(); options.verify_selection();
      if (own.has(f.path)) {own.get(f.path).release(); own.delete(f.path);}
      else {
        const now = readProviderEvidence(f.path, 4096);
        if (!sameRecoveryOwner(now.info, f.evidence.info) || hashProviderEvidence(now.bytes) !== hashProviderEvidence(f.evidence.bytes)) fail('fence-changed');
        touched = true; unlinkSync(f.path); syncRecoveryDirectory(dirname(f.path), privateDirectory(dirname(f.path)));
      }
    }
    const final = capture(options);
    if (!final.summary.eligible_for_explicit_resume || !final.summary.original_names_removed
      || final.summary.state_guard_owner !== 'absent-at-inspection' || final.summary.socket_guard_owner !== 'absent-at-inspection') fail('release-unconfirmed');
    return freezeResult({...archivedResult(final.plan), schema_version: 'are.gateway-provider-recovery-transaction-result/v1',
      status: 'resumed', transaction_sha256: final.summary.transaction_sha256});
  } catch (error) {
    for (const f of own.values()) {try {touched ? f.retain() : f.release();} catch { /* Keep uncertain ownership. */ }}
    if (error.message?.startsWith('gateway.provider-')) throw error; fail('uncertain');
  } finally {await claim.close();}
}

// Open Questions: partial/corrupt metadata or copies are retained and refused,
// never overwritten; legacy guards, hostile same-user races, OS portability,
// native qualification and independently witnessed unknown outcomes remain open.
