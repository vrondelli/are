import {createHash, randomBytes} from 'node:crypto';
import {closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync,
  realpathSync, unlinkSync, writeSync} from 'node:fs';
import {isAbsolute, join, resolve} from 'node:path';
import {canonicalJson, digestValue, freezeResult} from './canonical.mjs';
import {createProviderWriterMarker, observeProviderWriterIdentity,
  providerWriterBindingMatches, validProviderWriterMarker} from './provider-writer-identity.mjs';
import {assertNoProviderRecoveryFence} from './provider-recovery-fence.mjs';
import {hashProviderEvidence, recordProviderSocketWitness} from './provider-socket-witness.mjs';
import {captureProviderOutcomeWitnesses, openProviderOutcomeWitnesses, PROVIDER_OUTCOME_MAX_BYTES} from './provider-outcome-witness.mjs';

const MAX_BYTES = 8 * 1024 * 1024;
const HEX = /^[a-f0-9]{64}$/;
const closed = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const fail = suffix => {throw new Error('gateway.provider-journal-' + suffix);};
const privateOwned = info => process.platform === 'win32'
  || ((info.mode & 0o077) === 0 && info.uid === process.getuid());
const same = (a, b) => a.dev === b.dev && a.ino === b.ino;

// Explicit Host-supplied identity, not proof of interpreter review/qualification.
// No ambient state directory, stale-lock takeover, truncation or history eviction.
export function validGatewayProviderDurableState(value) {
  return closed(value, ['state_dir', 'binding_digest']) && typeof value.state_dir === 'string'
    && isAbsolute(value.state_dir) && resolve(value.state_dir) === value.state_dir
    && !value.state_dir.includes('\0') && HEX.test(value.binding_digest ?? '');
}

export function journalBinding(selected, durable_state) {
  return {schema_version: 'are.gateway-provider-journal-binding/v1',
    selection_digest: selected.selection_digest, selection_sha256: selected.selection_sha256,
    backend_agent: selected.value.backend_agent, binding_digest: durable_state.binding_digest,
    authority_effect: 'none'};
}
function validSummary(value, selected) {
  if (!closed(value, ['request_id', 'input_digest', 'consumer_id', 'lane', 'provider_kind'])
    || !HEX.test(value.request_id ?? '') || !HEX.test(value.input_digest ?? '')) return false;
  const owner = selected.value.bindings.find(row => row.consumer_id === value.consumer_id);
  return owner?.lane === value.lane && owner.providers.includes(value.provider_kind)
    && value.request_id === digestValue({selection_digest: selected.selection_digest,
      consumer_id: value.consumer_id, lane: value.lane, provider_kind: value.provider_kind, input_digest: value.input_digest});
}

// One decoder governs service replay and non-mutating recovery inspection.
// Inspection cannot relax frame/result validation or turn unknown into complete.
export function decodeJournal(bytes, {selected, durable_state, limits, validate_result}) {
  const requests = new Map();
  let sequence = 0, previousDigest = null, retainedBytes = 0, bindingRecordDigest = null;
  if (bytes.length && bytes.at(-1) !== 10) fail('incomplete');
  const text = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
  for (const line of bytes.length ? text.split('\n').slice(0, -1) : []) {
    if (!line || Buffer.byteLength(line) > selected.value.limits.max_frame_bytes + 2048
      || sequence > limits.request_records * 2) fail('corrupt');
    const value = JSON.parse(line);
    if (!closed(value, ['schema_version', 'sequence', 'previous_digest', 'event', 'record_digest'])
      || value.schema_version !== 'are.gateway-provider-journal-record/v1' || value.sequence !== sequence + 1
      || value.previous_digest !== previousDigest || !HEX.test(value.record_digest ?? '')
      || canonicalJson(value) !== line) fail('corrupt');
    const {record_digest, ...material} = value;
    if (digestValue(material) !== record_digest) fail('corrupt');
    const event = value.event;
    if (sequence === 0) {
      if (canonicalJson(event) !== canonicalJson(journalBinding(selected, durable_state))) fail('binding-mismatch');
      bindingRecordDigest = record_digest;
    } else {
      if (!closed(event, event?.status === 'started' ? ['status', 'request'] : ['status', 'request', 'result'])
        || !['started', 'completed'].includes(event.status) || !validSummary(event.request, selected)) fail('corrupt');
      const old = requests.get(event.request.request_id);
      if (event.status === 'started') {
        if (old || requests.size >= limits.request_records) fail('corrupt');
        requests.set(event.request.request_id, {status: 'unknown', started: true, request: freezeResult(event.request), started_record_digest: record_digest});
      } else {
        if (old?.status !== 'unknown' || canonicalJson(old.request) !== canonicalJson(event.request)) fail('corrupt');
        validate_result(event.result, event.request);
        const count = Buffer.byteLength(canonicalJson(event.result));
        if (retainedBytes + count > limits.retained_result_bytes) fail('capacity-exceeded');
        old.result = freezeResult(event.result); old.status = 'completed'; retainedBytes += count;
      }
    }
    sequence++; previousDigest = record_digest;
  }
  return {requests, sequence, previousDigest, retainedBytes, bindingRecordDigest};
}

// Explicit owner-local snapshot only: never opens a writer, creates a file,
// clears a lock, invokes a provider, or rewrites/adopts an uncertain result.
function captureJournalRecovery(options) {
  const {durable_state, selected} = options;
  if (!validGatewayProviderDurableState(durable_state)) fail('selection-invalid');
  const root = durable_state.state_dir, noFollow = process.platform === 'win32' ? 0 : constants.O_NOFOLLOW;
  let directory;
  try {
    directory = lstatSync(root);
    if (!directory.isDirectory() || !privateOwned(directory) || realpathSync(root) !== root) fail('directory-invalid');
    const captures = [];
    const unchanged = (a, b) => same(a, b) && a.size === b.size && a.mtimeMs === b.mtimeMs
      && a.ctimeMs === b.ctimeMs && a.mode === b.mode && a.uid === b.uid && a.nlink === b.nlink;
    function capture(name, maximum) {
      const path = join(root, name), before = lstatSync(path, {throwIfNoEntry: false});
      if (!before) {captures.push({path, info: null}); return null;}
      if (!before.isFile() || !privateOwned(before) || before.nlink !== 1 || before.size > maximum) fail('file-invalid');
      const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | noFollow);
      try {
        const info = fstatSync(fd);
        if (!unchanged(before, info) || !info.isFile()) fail('owner-changed');
        const bytes = Buffer.alloc(info.size);
        let offset = 0;
        while (offset < bytes.length) {
          const n = readSync(fd, bytes, offset, bytes.length - offset, offset);
          if (n < 1) fail('read-incomplete'); offset += n;
        }
        if (!unchanged(info, fstatSync(fd))) fail('owner-changed');
        captures.push({path, info}); return bytes;
      } finally {closeSync(fd);}
    }
    const lock = capture('provider-writer.lock', 4096), bytes = capture('provider-requests.jsonl', MAX_BYTES);
    let marker = null;
    if (lock !== null) {
      const text = new TextDecoder('utf-8', {fatal: true}).decode(lock); marker = JSON.parse(text);
      if (!validProviderWriterMarker(marker) || canonicalJson(marker) + '\n' !== text) fail('lock-invalid');
      if (!providerWriterBindingMatches(marker, journalBinding(selected, durable_state))) fail('binding-mismatch');
    }
    const decoded = decodeJournal(bytes ?? Buffer.alloc(0), options);
    const writerOwnerState = marker === null ? 'absent-at-inspection' : observeProviderWriterIdentity(marker);
    const parent = lstatSync(root);
    if (!same(parent, directory) || !parent.isDirectory() || !privateOwned(parent) || realpathSync(root) !== root) fail('owner-changed');
    for (const {path, info} of captures) {
      const now = lstatSync(path, {throwIfNoEntry: false});
      if (info ? !now?.isFile() || !unchanged(info, now) : now) fail('owner-changed');
    }
    const uncertain = [...decoded.requests.values()].filter(row => row.status === 'unknown');
    const sha = value => value === null ? null : createHash('sha256').update(value).digest('hex');
    const snapshot = freezeResult({schema_version: 'are.gateway-provider-recovery-inspection/v2',
      backend_agent: selected.value.backend_agent, selection_digest: selected.selection_digest,
      selection_sha256: selected.selection_sha256, binding_digest: durable_state.binding_digest,
      journal_status: bytes === null ? 'absent' : bytes.length === 0 ? 'empty'
        : uncertain.length ? 'reconciliation-required' : 'completed-only',
      writer_status: lock === null ? 'absent-at-inspection' : 'present-unverified',
      writer_owner_state: writerOwnerState,
      journal_sha256: sha(bytes), writer_sha256: sha(lock), journal_bytes: bytes?.length ?? 0,
      record_count: decoded.requests.size, completed_request_count: decoded.requests.size - uncertain.length,
      uncertain_request_count: uncertain.length, retained_result_bytes: decoded.retainedBytes,
      uncertain_requests: uncertain.map(row => ({request_id: row.request.request_id, input_digest: row.request.input_digest})),
      automatic_recovery_allowed: false, provider_redispatch_allowed: false,
      qualification: 'unqualified', authority_effect: 'none'});
    return {snapshot, decoded, journal_identity: captures.find(row => row.path === join(root, 'provider-requests.jsonl'))?.info,
      marker, verify() {
        if (!same(lstatSync(root), directory) || realpathSync(root) !== root || !privateOwned(lstatSync(root))) fail('owner-changed');
        for (const {path, info} of captures) {
          const now = lstatSync(path, {throwIfNoEntry: false});
          if (info ? !now?.isFile() || !unchanged(info, now) : now) fail('owner-changed');
        }
      }};
  } catch (error) {
    if (error.message?.startsWith('gateway.provider-journal-')) throw error;
    fail('corrupt');
  }
}

export function inspectGatewayProviderJournalRecovery(options) {return captureJournalRecovery(options).snapshot;}

export function inspectGatewayProviderJournalOutcomes(options) {
  const {request_id = null} = options;
  if (request_id !== null && (typeof request_id !== 'string' || !HEX.test(request_id))) fail('outcome-request-invalid');
  const captured = captureJournalRecovery(options), {snapshot, decoded, journal_identity} = captured;
  const witnesses = captureProviderOutcomeWitnesses({...options, root: options.durable_state.state_dir,
    binding: journalBinding(options.selected, options.durable_state), decoded, journal_identity});
  let completed = 0, uncertain = 0, linked = 0;
  for (const [id, row] of decoded.requests) if (witnesses.records.has(id)) {
    if (row.status === 'completed') completed++; else {
      uncertain++; if (witnesses.records.get(id).writer_sha256 === snapshot.writer_sha256) linked++;
    }
  }
  const row = request_id === null ? null : decoded.requests.get(request_id), witness = witnesses.records.get(request_id);
  const selectedRequest = request_id === null ? null : {request_id, journal_state: row?.status ?? 'absent',
    witness_state: !witness ? 'absent' : row.status === 'completed' ? 'completed-result-matched'
      : witness.writer_sha256 === snapshot.writer_sha256 ? 'retained-original-writer-matched' : 'retained-writer-unlinked',
    witness_sha256: witness?.witness_sha256 ?? null, result_digest: witness?.result_digest ?? null,
    writer_owner_state: witness ? observeProviderWriterIdentity(witness.writer_marker) : 'unavailable'};
  witnesses.verify(); captured.verify();
  return freezeResult({schema_version: 'are.gateway-provider-outcome-inspection/v1',
    backend_agent: snapshot.backend_agent, selection_digest: snapshot.selection_digest,
    selection_sha256: snapshot.selection_sha256, binding_digest: snapshot.binding_digest,
    journal_sha256: snapshot.journal_sha256, writer_sha256: snapshot.writer_sha256,
    retention_support: witnesses.supported ? 'linux-private-files' : 'unsupported-platform',
    record_count: snapshot.record_count, completed_with_witness_count: completed,
    uncertain_with_witness_count: uncertain, uncertain_without_witness_count: snapshot.uncertain_request_count - uncertain,
    uncertain_original_writer_matched_count: linked, evidence_bytes: witnesses.byteCount ?? 0,
    max_evidence_bytes: PROVIDER_OUTCOME_MAX_BYTES, selected_request: selectedRequest,
    snapshot_digest: digestValue({snapshot, witnesses: [...witnesses.records].map(([id, value]) => [id, value.witness_sha256]), selectedRequest}),
    automatic_recovery_allowed: false, provider_redispatch_allowed: false, outcome_adoption_allowed: false,
    qualification: 'unqualified', authority_effect: 'none'});
}

export function openGatewayProviderJournal({durable_state, selected, limits, validate_result}) {
  if (!validGatewayProviderDurableState(durable_state)) fail('selection-invalid');
  const root = durable_state.state_dir;
  let directory;
  try {directory = lstatSync(root);} catch {fail('directory-invalid');}
  if (!directory.isDirectory() || !privateOwned(directory) || realpathSync(root) !== root) fail('directory-invalid');
  const path = join(root, 'provider-requests.jsonl'), lockPath = join(root, 'provider-writer.lock');
  const noFollow = process.platform === 'win32' ? 0 : constants.O_NOFOLLOW;
  const binding = journalBinding(selected, durable_state);
  let lock, lockIdentity, descriptor, identity, byteCount = 0, sequence = 0, previousDigest = null;
  let closedJournal = false, faulted = false, retainedBytes = 0;
  let socketWitness = null, writerSha = null, writerMarker = null, outcomeWitnesses = null, bindingRecordDigest = null;
  let requests = new Map();
  function syncDirectory() {
    if (process.platform === 'win32') return; // Native ACL/directory durability qualification is separate.
    const parent = openSync(root, constants.O_RDONLY | constants.O_DIRECTORY | noFollow);
    try {if (!same(fstatSync(parent), directory)) fail('directory-changed'); fsyncSync(parent);}
    finally {closeSync(parent);}
  }
  function current() {
    assertNoProviderRecoveryFence({state_dir: root, socket_path: selected.value.socket_path});
    const parent = lstatSync(root), actual = fstatSync(descriptor), named = lstatSync(path), writer = lstatSync(lockPath);
    if (!parent.isDirectory() || !same(parent, directory) || !privateOwned(parent) || realpathSync(root) !== root
      || !actual.isFile() || !privateOwned(actual) || actual.nlink !== 1 || !named.isFile() || !same(named, actual)
      || !same(actual, identity) || actual.size !== byteCount || actual.mtimeMs !== identity.mtimeMs
      || actual.ctimeMs !== identity.ctimeMs || !writer.isFile() || !same(writer, lockIdentity)
      || !privateOwned(writer) || writer.nlink !== 1 || writer.size !== lockIdentity.size
      || writer.mtimeMs !== lockIdentity.mtimeMs || writer.ctimeMs !== lockIdentity.ctimeMs) fail('owner-changed');
    outcomeWitnesses?.verify();
  }
  function writeAll(bytes) {
    let offset = 0;
    while (offset < bytes.length) {
      const n = writeSync(descriptor, bytes, offset, bytes.length - offset);
      if (n < 1) fail('write-incomplete'); offset += n;
    }
    fsyncSync(descriptor); byteCount += bytes.length; identity = fstatSync(descriptor);
  }
  function append(event) {
    if (closedJournal || faulted) fail('unavailable');
    try {
      current();
      const material = {schema_version: 'are.gateway-provider-journal-record/v1',
        sequence: sequence + 1, previous_digest: previousDigest, event};
      const record = {...material, record_digest: digestValue(material)};
      const bytes = Buffer.from(canonicalJson(record) + '\n');
      if (bytes.length > selected.value.limits.max_frame_bytes + 2048 || byteCount + bytes.length > MAX_BYTES) fail('capacity-exceeded');
      writeAll(bytes); sequence++; previousDigest = record.record_digest;
    } catch (error) {faulted = true; throw error;}
  }
  function summary(frame) {
    return {request_id: frame.request_id, input_digest: frame.input_digest, consumer_id: frame.consumer_id,
      lane: frame.lane, provider_kind: frame.provider_kind};
  }
  function release() {
    if (descriptor !== undefined) {closeSync(descriptor); descriptor = undefined;}
    socketWitness?.release(); socketWitness = null;
    if (lock !== undefined) {
      closeSync(lock); lock = undefined;
      const named = lstatSync(lockPath, {throwIfNoEntry: false});
      // Never delete a replacement or anything in a substituted parent.
      if (named?.isFile() && same(named, lockIdentity) && same(lstatSync(root), directory) && realpathSync(root) === root) {
        unlinkSync(lockPath); syncDirectory();
      }
    }
  }
  try {
    assertNoProviderRecoveryFence({state_dir: root, socket_path: selected.value.socket_path});
    try {lock = openSync(lockPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollow, 0o600);}
    catch {fail('writer-held');}
    lockIdentity = fstatSync(lock);
    assertNoProviderRecoveryFence({state_dir: root, socket_path: selected.value.socket_path});
    writerMarker = createProviderWriterMarker({binding, nonce: randomBytes(32).toString('hex')});
    const marker = Buffer.from(canonicalJson(writerMarker) + '\n');
    if (writeSync(lock, marker) !== marker.length) fail('lock-write-incomplete');
    fsyncSync(lock); lockIdentity = fstatSync(lock);
    writerSha = hashProviderEvidence(marker);
    const before = lstatSync(path, {throwIfNoEntry: false});
    if (before && (!before.isFile() || !privateOwned(before) || before.nlink !== 1 || before.size > MAX_BYTES)) fail('file-invalid');
    descriptor = openSync(path, constants.O_RDWR | constants.O_APPEND | constants.O_CREAT | constants.O_NONBLOCK | noFollow, 0o600);
    identity = fstatSync(descriptor); byteCount = identity.size;
    if (!identity.isFile() || !privateOwned(identity) || identity.nlink !== 1 || byteCount > MAX_BYTES
      || (before && !same(before, identity))) fail('file-invalid');
    syncDirectory(); current();
    const bytes = Buffer.alloc(byteCount);
    let offset = 0;
    while (offset < byteCount) {const n = readSync(descriptor, bytes, offset, byteCount - offset, offset); if (n < 1) fail('read-incomplete'); offset += n;}
    current();
    ({requests, sequence, previousDigest, retainedBytes, bindingRecordDigest} = decodeJournal(bytes,
      {selected, durable_state, limits, validate_result}));
    current();
    if (sequence === 0) {append(binding); bindingRecordDigest = previousDigest;}
    outcomeWitnesses = openProviderOutcomeWitnesses({root, binding, selected, limits, validate_result, journal_identity: identity,
      decoded: {requests, bindingRecordDigest}});
    current();
  } catch (error) {
    try {release();} catch { /* Original refusal remains primary; never retry an uncertain write. */ }
    if (error.message?.startsWith('gateway.provider-journal-')) throw error;
    fail('corrupt');
  }
  return Object.freeze({
    bindSocket() {
      if (closedJournal || faulted || socketWitness) fail('unavailable');
      current();
      socketWitness = recordProviderSocketWitness({root, socket_path: selected.value.socket_path,
        selected, binding_digest: durable_state.binding_digest, writer_sha256: writerSha});
      current();
    },
    restored: () => ({requests: new Map([...requests].map(([key, row]) => [key, {...row}])), retained_result_bytes: retainedBytes}),
    started(frame) {const request = summary(frame); if (!validSummary(request, selected) || requests.has(frame.request_id)
      || requests.size >= limits.request_records) fail('request-invalid');
      append({status: 'started', request}); requests.set(frame.request_id, {status: 'unknown', started: true, request: freezeResult(request), started_record_digest: previousDigest});},
    completed(frame, result) {const request = summary(frame), old = requests.get(frame.request_id);
      if (old?.status !== 'unknown' || canonicalJson(old.request) !== canonicalJson(request)) fail('request-invalid');
      validate_result(result, request); const bytes = Buffer.byteLength(canonicalJson(result));
      if (retainedBytes + bytes > limits.retained_result_bytes) fail('capacity-exceeded');
      try {outcomeWitnesses.record({request, result, started_record_digest: old.started_record_digest,
        writer_marker: writerMarker, verify_writer: current});}
      catch (error) {faulted = true; throw error;}
      append({status: 'completed', request, result}); old.status = 'completed'; old.result = freezeResult(result); retainedBytes += bytes;},
    verify() {if (closedJournal || faulted) fail('unavailable');
      try {current();} catch (error) {faulted = true; throw error;}},
    inspect: () => freezeResult({schema_version: 'are.gateway-provider-journal/v1',
      status: closedJournal ? 'closed' : faulted ? 'faulted' : 'open', record_count: requests.size,
      uncertain_request_count: [...requests.values()].filter(row => row.status === 'unknown').length,
      outcome_retention: outcomeWitnesses.inspectRetention(requests),
      retained_result_bytes: retainedBytes, journal_bytes: byteCount, max_journal_bytes: MAX_BYTES,
      binding_digest: durable_state.binding_digest, qualification: 'unqualified', authority_effect: 'none'}),
    close() {if (!closedJournal) {closedJournal = true; release();}},
  });
}

// Open Questions: interrupted recovery, external reconciliation,
// authenticated interpreter identity and Windows durability qualification
// remain with the whole finishing roadmap; hashes do not grant authority.
