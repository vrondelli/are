import {constants, closeSync, existsSync, fstatSync, lstatSync, openSync, readSync, realpathSync} from 'node:fs';
import {isAbsolute, join} from 'node:path';
import {createHash} from 'node:crypto';
import {canonicalJson, digestValue, freezeResult} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {REASONING_STATE_LOG_VERIFICATION_SCHEMA, rebuildReasoningStateIndexes} from '../../reasoning-state-runtime/index.mjs';

export const DSH_RECOVERY_MAX_BYTES = 8 * 1024 * 1024;
export const DSH_RECOVERY_MAX_RECORDS = 4096;
const LEDGER_ID = 'dsh-objectives:are-gateway-sessions:file';

function failure(code) { throw new Error(code); }
function fingerprint(stat) {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs, stat.nlink].join(':');
}

// Internal owner-side snapshot helper. Its raw bytes/path are never a renderer
// payload, CLI result, resume permit, or permission to adopt an uncertain tail.
export function readDshObjectiveRecoverySnapshot(home) {
  if (process.platform !== 'linux') failure('dsh-recovery.platform-not-qualified');
  if (typeof home !== 'string' || !isAbsolute(home)) failure('dsh-recovery.home-absolute-required');
  const homeStat = lstatSync(home);
  if (!homeStat.isDirectory() || homeStat.isSymbolicLink()) failure('dsh-recovery.home-type-invalid');
  if (homeStat.uid !== process.getuid() || (homeStat.mode & 0o077) !== 0) failure('dsh-recovery.home-not-private');
  const path = join(realpathSync(home), 'are-web-gateway.jsonl.objectives.jsonl');
  let fd;
  try { fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
  catch (error) {
    if (error.code === 'ENOENT') return {missing: true};
    failure(error.code === 'ELOOP' ? 'dsh-recovery.source-symlink' : 'dsh-recovery.source-open-failed');
  }
  try {
    const before = fstatSync(fd, {bigint: true});
    if (!before.isFile() || before.nlink !== 1n) failure('dsh-recovery.source-type-or-links-invalid');
    if (before.uid !== BigInt(process.getuid()) || (before.mode & 0o077n) !== 0n) failure('dsh-recovery.source-not-private');
    if (before.size > BigInt(DSH_RECOVERY_MAX_BYTES)) failure('dsh-recovery.source-byte-limit');
    // Allocate only the bounded file size plus one growth-detection byte. A
    // concurrent append cannot make this diagnostic perform an unbounded read.
    const buffer = Buffer.alloc(Number(before.size) + 1);
    let length = 0;
    while (length < buffer.length) {
      const count = readSync(fd, buffer, length, buffer.length - length, null);
      if (count === 0) break;
      length += count;
    }
    if (length !== Number(before.size) || fingerprint(before) !== fingerprint(fstatSync(fd, {bigint: true}))
      || fingerprint(before) !== fingerprint(lstatSync(path, {bigint: true}))) failure('dsh-recovery.source-changing');
    return {path, bytes: buffer.subarray(0, length), fingerprint: fingerprint(before)};
  } finally { closeSync(fd); }
}

function stillMatches(source) {
  try { return fingerprint(lstatSync(source.path, {bigint: true})) === source.fingerprint; }
  catch { return false; }
}

/** Offline objective-journal diagnosis, never a writer or native resume permit. */
export function inspectDshObjectiveRecovery(input = {}) {
  const base = {schema_version: 'are.dsh-objective-recovery-inspection/v1',
    scope: 'bounded-objective-file-snapshot', status: 'source-unavailable', reason_codes: [],
    source_digest: null, byte_count: null, record_count: null,
    last_verified_checkpoint_digest: null, uncheckpointed_record_count: null,
    writer_marker: 'not-assessed', native_ownership: 'not-assessed', can_resume: false,
    limits: {maximum_bytes: DSH_RECOVERY_MAX_BYTES, maximum_records: DSH_RECOVERY_MAX_RECORDS},
    external_calls: 0, writes: 0, authority_effect: 'none'};
  const finish = fields => {
    const material = {...base, ...fields};
    return freezeResult({...material, assessment_digest: digestValue(material)});
  };
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(key => key !== 'home')) return finish({reason_codes: ['dsh-recovery.arguments-invalid']});
  const {home} = input;
  if (process.platform !== 'linux') return finish({status: 'unsupported', reason_codes: ['dsh-recovery.platform-not-qualified']});
  let source;
  try { source = readDshObjectiveRecoverySnapshot(home); }
  catch (error) {
    const code = /^dsh-recovery\.[a-z0-9-]+$/u.test(error.message) ? error.message : 'dsh-recovery.source-unavailable';
    return finish({status: code === 'dsh-recovery.source-changing' ? 'source-changing' : 'source-unavailable', reason_codes: [code]});
  }
  if (source.missing) return finish({status: 'not-present', reason_codes: ['reasoning.log-missing']});
  const unchanged = fields => stillMatches(source)
    ? finish({...fields, writer_marker: existsSync(`${source.path}.writer.lock`) ? 'present-unverified' : 'absent'})
    : finish({status: 'source-changing', reason_codes: ['dsh-recovery.source-changing']});
  const captured = {byte_count: source.bytes.length,
    source_digest: createHash('sha256').update(source.bytes).digest('hex')};
  let text;
  try { text = new TextDecoder('utf-8', {fatal: true}).decode(source.bytes); }
  catch { return unchanged({...captured, status: 'invalid', reason_codes: ['reasoning.log-utf8-invalid']}); }
  if (text.length > 0 && !text.endsWith('\n')) return unchanged({...captured, status: 'invalid', reason_codes: ['reasoning.log-torn-tail']});
  const lines = text.length === 0 ? [] : text.slice(0, -1).split('\n');
  if (lines.length > DSH_RECOVERY_MAX_RECORDS) return unchanged({...captured, reason_codes: ['dsh-recovery.source-record-limit']});
  const records = [];
  for (const line of lines) {
    if (!line) return unchanged({...captured, status: 'invalid', reason_codes: ['reasoning.log-blank-record']});
    let record;
    try { record = JSON.parse(line); }
    catch { return unchanged({...captured, status: 'invalid', reason_codes: ['reasoning.log-json-invalid']}); }
    try {
      if (canonicalJson(record) !== line) return unchanged({...captured, status: 'invalid', reason_codes: ['reasoning.log-record-noncanonical']});
    } catch { return unchanged({...captured, status: 'invalid', reason_codes: ['reasoning.log-record-noncanonical']}); }
    records.push(record);
  }
  // Index rebuilding validates every event digest/chain, epoch, checkpoint,
  // ledger identity and frontier using the owning runtime's verifier. The
  // structured input is parsed bounded data, not a claimed file-verification
  // receipt. Never project a last checkpoint from a rejected record stream.
  let verified;
  try { verified = rebuildReasoningStateIndexes({schema_version: REASONING_STATE_LOG_VERIFICATION_SCHEMA, records},
    {expected_ledger_id: LEDGER_ID}); }
  catch { return unchanged({...captured, status: 'invalid', reason_codes: ['dsh-recovery.verification-failed']}); }
  if (!verified.ok) return unchanged({...captured, status: 'invalid', reason_codes:
    [...new Set(verified.reason_codes.filter(code => /^reasoning\.[a-z0-9-]+$/u.test(code)))].slice(0, 16)});
  const index = verified.value;
  const checkpointIndex = records.findLastIndex(record => record.record_kind === 'reasoning-state-checkpoint');
  const checkpointed = records.length > 0 && checkpointIndex === records.length - 1;
  return unchanged({...captured, record_count: records.length,
    last_verified_checkpoint_digest: index.latest_checkpoint_digest,
    uncheckpointed_record_count: records.length - checkpointIndex - 1,
    status: records.length === 0 ? 'empty' : checkpointed ? 'checkpoint-readable' : 'checkpoint-gap',
    reason_codes: records.length === 0 || checkpointed ? [] : ['reasoning.log-uncheckpointed-tail']});
}
