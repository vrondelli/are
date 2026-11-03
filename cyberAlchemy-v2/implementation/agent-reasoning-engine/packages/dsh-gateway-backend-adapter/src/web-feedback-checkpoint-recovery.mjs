import {createHash} from 'node:crypto';
import {constants, closeSync, fstatSync, fsyncSync, lstatSync, openSync, writeSync} from 'node:fs';
import {canonicalJson, digestValue, freezeResult} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {inspectReasoningStateWriterLock, REASONING_STATE_CHECKPOINT_SCHEMA,
  REASONING_STATE_LOG_VERIFICATION_SCHEMA, rebuildReasoningStateIndexes} from '../../reasoning-state-runtime/index.mjs';
import {DSH_RECOVERY_MAX_BYTES, DSH_RECOVERY_MAX_RECORDS,
  readDshObjectiveRecoverySnapshot} from './web-recovery-inspection.mjs';

const LEDGER_ID = 'dsh-objectives:are-gateway-sessions:file';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim().length > 0;
const same = (left, right) => canonicalJson(left) === canonicalJson(right);
const fingerprint = stat => [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs, stat.nlink].join(':');
function requireProof(condition, code) { if (!condition) throw new Error(`dsh-learning-recovery.${code}`); }

function parseRecords(bytes) {
  const source = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
  requireProof(source.endsWith('\n'), 'source-invalid');
  const lines = source.slice(0, -1).split('\n');
  requireProof(lines.length <= DSH_RECOVERY_MAX_RECORDS, 'record-limit');
  const records = lines.map(line => {
    const value = JSON.parse(line);
    requireProof(line === canonicalJson(value), 'source-invalid');
    return value;
  });
  validateRecords(records);
  return records;
}

function validateRecords(records) {
  // The owning runtime validates the chain, all digests, epochs, checkpoint
  // relationships and ledger identity. These parsed records are not a claimed
  // external file-verification receipt.
  const verified = rebuildReasoningStateIndexes({schema_version: REASONING_STATE_LOG_VERIFICATION_SCHEMA, records},
    {expected_ledger_id: LEDGER_ID});
  requireProof(verified.ok, 'source-invalid');
}

// Internal owner-workflow precondition, not authentication or a lock permit.
export function assertDshFeedbackRecoveryWriterLock(path, lock) {
  requireProof(record(lock) && typeof lock.inspect === 'function', 'lock-not-held');
  const info = lock.inspect();
  const marker = lstatSync(`${path}.writer.lock`);
  requireProof(marker.isFile() && !marker.isSymbolicLink() && marker.nlink === 1
    && marker.uid === process.getuid() && (marker.mode & 0o077) === 0 && marker.size <= 4096, 'lock-not-held');
  const actual = inspectReasoningStateWriterLock({path});
  requireProof(info.released === false && info.lock_path === `${path}.writer.lock`
    && actual.ok && actual.disposition === 'active' && !actual.recovery_marker_present
    && actual.record.schema_version === 'are.reasoning-state-writer-lock/v2'
    && actual.record.process_id === process.pid && info.process_id === process.pid
    && info.owner_id === actual.record.owner_id && info.lock_digest === actual.record.lock_digest, 'lock-not-held');
}

export function selectDshFeedbackRecoveryTail(records) {
  requireProof(records.length >= 3 && records.at(-3).record_kind === 'reasoning-state-checkpoint'
    && records.at(-2).record_kind === 'reasoning-state-event' && records.at(-1).record_kind === 'reasoning-state-epoch',
  'tail-unsupported');
  const event = records.at(-2).value;
  const epoch = records.at(-1).value;
  const key = `dsh-feedback-source:${event.content?.native_event_digest}`;
  requireProof(event.event_kind === 'dsh-learning-feedback-source' && event.idempotency_key === key
    && same(event.provenance_refs, [key]) && same(epoch.event_digests, [event.event_digest])
    && epoch.consumer_ref === event.content.participant_ref && epoch.request_ref === key
    && same(epoch.selected_dependencies, []) && epoch.context_envelope_digest === null && same(epoch.frontier, {}),
  'tail-unsupported');
  return {event, epoch};
}

function sourceContent(input, joined, native) {
  requireProof(record(joined?.identity) && text(joined.identity.consumer_ref) && text(joined.identity.thread_ref), 'binding-unverified');
  requireProof(record(native) && native.data?.sessionId === input.session_id
    && ['feedback/message-put', 'feedback/message-delete'].includes(native.type)
    && Number.isSafeInteger(native.seq) && native.seq >= 0, 'native-unverified');
  const deleted = native.type === 'feedback/message-delete';
  const item = native.data.item;
  const messageId = deleted ? native.data.messageId : item?.messageId;
  requireProof(text(messageId) && Buffer.byteLength(messageId) <= 4096
    && (deleted || ['positive', 'negative'].includes(item?.rating) && text(item.version)
      && (item.note === undefined || text(item.note) && Buffer.byteLength(item.note) <= 4096)), 'native-unverified');
  const nativeDigest = digestValue(native);
  return {participant_ref: joined.identity.consumer_ref, thread_ref: joined.identity.thread_ref,
    message_id_digest: digestValue(messageId), native_event_seq: native.seq, native_event_digest: nativeDigest,
    operation: deleted ? 'delete' : 'put', version_digest: deleted ? null : digestValue(item.version),
    text_digest: deleted || item.note === undefined ? null : digestValue(item.note),
    feedback_id: `dsh-native:${nativeDigest}`, authority_effect: 'none'};
}

// Internal transaction checks shared by source repair and retained projection
// retry. Callers must first verify the owning record stream and held services.
export function assertDshFeedbackRecoveryRequest(input) {
  requireProof(record(input) && Object.keys(input).sort().join(',')
    === 'expected_source_digest,home,owned_binding,session_id,writer_lock'
    && /^[a-f0-9]{64}$/u.test(input.expected_source_digest) && text(input.session_id)
    && record(input.owned_binding) && Object.keys(input.owned_binding).sort().join(',') === 'binding_id,consumer_id,generation,writer_ref'
    && ['binding_id', 'consumer_id', 'writer_ref'].every(key => text(input.owned_binding[key]))
    && Number.isSafeInteger(input.owned_binding.generation) && input.owned_binding.generation >= 1, 'arguments-invalid');
}

export async function verifyDshFeedbackRecoveryEvidence(ports, input, event) {
  const joined = await ports.read_historical_binding({...input.owned_binding, session_id: input.session_id});
  const native = await ports.read_native_event({session_id: input.session_id, native_event_seq: event.content.native_event_seq});
  const expected = sourceContent(input, joined, native);
  requireProof(same(event.content, expected), 'source-evidence-mismatch');
  const observations = (await ports.session_store.getSession(input.owned_binding.consumer_id))?.host_observations;
  requireProof(Array.isArray(observations) && ['dsh-message-feedback-admitted', 'dsh-message-feedback-committed'].every(kind =>
    observations.some(row => row.kind === kind && row.thread_ref === expected.thread_ref
      && row.binding_id_digest === digestValue(input.owned_binding.binding_id)
      && row.generation === input.owned_binding.generation && row.native_event_seq === expected.native_event_seq
      && row.event_digest === expected.native_event_digest)), 'commit-unverified');
  // Native reads await the owning service. Revalidate the full historical
  // binding chain afterward; quarantine during that wait cannot be hidden by
  // an earlier activation-frontier join. Draining/release still grant no resume.
  const rechecked = await ports.read_historical_binding({...input.owned_binding, session_id: input.session_id});
  requireProof(same(expected, sourceContent(input, rechecked, native)), 'source-evidence-mismatch');
  return {joined: rechecked, native};
}

/** Candidate internal owner port: never a generic tail-adoption or resume API.
 * Ports must be trusted, read-only historical binding/native/gateway readers.
 * The caller holds the actual core writer lock; this function neither acquires,
 * releases nor breaks it. Default Host recovery remains unchanged and refusing.
 */
export function createDshFeedbackCheckpointRecovery({read_historical_binding, read_native_event, session_store} = {}) {
  if (typeof read_historical_binding !== 'function' || typeof read_native_event !== 'function'
    || typeof session_store?.getSession !== 'function') throw new TypeError('dsh-learning-recovery.ports-required: recovery-ports-required');
  return Object.freeze({async reconcile(input) {
    let appendStatus = 'not-started';
    let fd;
    const finish = fields => freezeResult({ok: false, disposition: 'held', reason_codes: [],
      checkpoint_append_status: appendStatus, checkpoint_digest: null,
      model_requests_dispatched: 0, authority_effect: 'none', ...fields});
    try {
      assertDshFeedbackRecoveryRequest(input);
      const source = readDshObjectiveRecoverySnapshot(input.home);
      requireProof(!source.missing, 'source-missing');
      assertDshFeedbackRecoveryWriterLock(source.path, input.writer_lock);
      const records = parseRecords(source.bytes);
      const already = records.at(-1)?.record_kind === 'reasoning-state-checkpoint';
      const prefix = already ? records.slice(0, -1) : records;
      const prefixBytes = already ? source.bytes.subarray(0,
        source.bytes.length - Buffer.byteLength(`${canonicalJson(records.at(-1))}\n`)) : source.bytes;
      requireProof(hash(prefixBytes) === input.expected_source_digest, 'source-changed');
      const {event, epoch} = selectDshFeedbackRecoveryTail(prefix);
      await verifyDshFeedbackRecoveryEvidence({read_historical_binding, read_native_event, session_store}, input, event);
      const material = {schema_version: REASONING_STATE_CHECKPOINT_SCHEMA, ledger_id: LEDGER_ID,
        checkpoint_kind: 'manual', epoch_id: epoch.epoch_id, epoch_digest: epoch.epoch_digest,
        subject_digest: digestValue(event.content), head_event_digest: event.event_digest,
        durability: 'append-only-file-fsync', authority_effect: 'none'};
      const cp = {...material, checkpoint_digest: digestValue(material)};
      const wrapper = {record_kind: 'reasoning-state-checkpoint', value: cp};
      validateRecords([...prefix, wrapper]);
      requireProof(!already || same(records.at(-1), wrapper), 'checkpoint-conflict');
      const line = Buffer.from(`${canonicalJson(wrapper)}\n`);
      requireProof(prefix.length + 1 <= DSH_RECOVERY_MAX_RECORDS && prefixBytes.length + line.length <= DSH_RECOVERY_MAX_BYTES, 'append-limit');
      // Awaited read ports can race an external append/replacement or a released
      // owner handle. Re-capture and re-check before opening a write descriptor.
      assertDshFeedbackRecoveryWriterLock(source.path, input.writer_lock);
      const current = readDshObjectiveRecoverySnapshot(input.home);
      requireProof(!current.missing && current.fingerprint === source.fingerprint
        && current.bytes.equals(source.bytes), 'source-changed');
      fd = openSync(source.path, constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      requireProof(fingerprint(fstatSync(fd, {bigint: true})) === source.fingerprint
        && fingerprint(lstatSync(source.path, {bigint: true})) === source.fingerprint, 'source-changed');
      assertDshFeedbackRecoveryWriterLock(source.path, input.writer_lock);
      if (!already) {
        // Once a write is attempted any failure is uncertain. Never truncate or
        // roll back history, and never claim an unflushed checkpoint retained.
        appendStatus = 'outcome-unknown';
        let offset = 0;
        while (offset < line.length) {
          const count = writeSync(fd, line, offset, line.length - offset, null);
          requireProof(count > 0, 'append-incomplete');
          offset += count;
        }
      }
      fsyncSync(fd);
      assertDshFeedbackRecoveryWriterLock(source.path, input.writer_lock);
      const after = readDshObjectiveRecoverySnapshot(input.home);
      const expectedBytes = already ? source.bytes : Buffer.concat([source.bytes, line]);
      requireProof(!after.missing && after.path === source.path && after.bytes.equals(expectedBytes)
        && fingerprint(fstatSync(fd, {bigint: true})) === after.fingerprint, 'post-append-unverified');
      parseRecords(after.bytes);
      appendStatus = already ? 'already-retained' : 'appended-and-fsynced';
      return finish({ok: true, disposition: already ? 'already-retained' : 'checkpoint-retained',
        checkpoint_digest: cp.checkpoint_digest});
    } catch (error) {
      const code = /^dsh-learning-recovery\.[a-z0-9-]+$/u.test(error.message)
        ? error.message : 'dsh-learning-recovery.evidence-unavailable';
      return finish({disposition: appendStatus === 'outcome-unknown' ? 'outcome-unknown' : 'held', reason_codes: [code]});
    } finally { if (fd !== undefined) closeSync(fd); }
  }});
}
