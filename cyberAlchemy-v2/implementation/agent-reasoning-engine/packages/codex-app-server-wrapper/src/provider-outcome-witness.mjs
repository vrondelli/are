import {createProviderOutcomeRetentionObservation as retention} from './provider-outcome-observation.mjs';
import {lstatSync, mkdirSync, opendirSync, realpathSync} from 'node:fs';
import {join} from 'node:path';
import {canonicalJson, digestValue, freezeResult} from './canonical.mjs';
import {hashProviderEvidence, readProviderEvidence, writeProviderEvidence} from './provider-socket-witness.mjs';
import {privateRecoveryOwner, sameRecoveryOwner, syncRecoveryDirectory} from './provider-recovery-fence.mjs';
import {observeProviderWriterIdentity, providerWriterBindingMatches, validProviderWriterMarker} from './provider-writer-identity.mjs';

const HEX = /^[a-f0-9]{64}$/;
const fail = suffix => {throw new Error('gateway.provider-journal-outcome-' + suffix);};
const closed = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const unchanged = (a, b) => sameRecoveryOwner(a, b) && a.size === b.size && a.mtimeMs === b.mtimeMs
  && a.ctimeMs === b.ctimeMs && a.mode === b.mode && a.uid === b.uid && a.nlink === b.nlink;
export const PROVIDER_OUTCOME_MAX_BYTES = 8 * 1024 * 1024;
const directoryPath = root => join(root, 'provider-outcomes');
function privateDirectory(path) {
  const info = lstatSync(path);
  if (!info.isDirectory() || !privateRecoveryOwner(info) || realpathSync(path) !== path) fail('directory-invalid');
  return info;
}
function names(path, maximum) {
  const dir = opendirSync(path), result = [];
  try {
    for (let row; (row = dir.readSync());) {
      if (result.length >= maximum || !/^[a-f0-9]{64}\.json$/.test(row.name) || !row.isFile()) fail('entry-invalid');
      result.push(row.name);
    }
  } finally {dir.closeSync();}
  return result.sort();
}
function verifyCapture(root, rootInfo, directory, records, absent) {
  if (!sameRecoveryOwner(privateDirectory(root), rootInfo)) fail('owner-changed');
  const path = directoryPath(root), now = lstatSync(path, {throwIfNoEntry: false});
  if (absent) {if (now) fail('owner-changed'); return;}
  if (!sameRecoveryOwner(privateDirectory(path), directory)) fail('owner-changed');
  if (canonicalJson(names(path, 128)) !== canonicalJson([...records.keys()].map(id => id + '.json').sort())) fail('owner-changed');
  for (const [id, row] of records) {
    const info = lstatSync(join(path, id + '.json'));
    if (!info.isFile() || !privateRecoveryOwner(info) || !unchanged(row.info, info)) fail('owner-changed');
  }
}

// Private exact-output retention, not an external-effect outcome oracle.
// Never creates evidence during inspection or adopts it into the journal.
export function captureProviderOutcomeWitnesses({root, binding, decoded, journal_identity, selected, limits, validate_result, retain_results = false}) {
  if (process.platform !== 'linux') return {supported: false, records: new Map(), verify() {}};
  try {
    const rootInfo = privateDirectory(root), path = directoryPath(root), directory = lstatSync(path, {throwIfNoEntry: false});
    const records = new Map(); let byteCount = 0, resultBytes = 0;
    if (directory) {
      privateDirectory(path);
      for (const name of names(path, limits.request_records)) {
        const id = name.slice(0, -5), row = decoded.requests.get(id);
        if (!row) fail('unbound');
        const captured = readProviderEvidence(join(path, name), selected.value.limits.max_frame_bytes + 8192);
        byteCount += captured.bytes.length;
        if (byteCount > PROVIDER_OUTCOME_MAX_BYTES) fail('capacity-exceeded');
        const text = new TextDecoder('utf-8', {fatal: true}).decode(captured.bytes), v = JSON.parse(text);
        if (!closed(v, ['schema_version', 'journal_binding', 'journal_identity', 'binding_record_digest', 'started_record_digest',
          'request', 'writer_marker', 'writer_sha256', 'result', 'result_digest', 'qualification', 'authority_effect', 'witness_digest'])
          || v.schema_version !== 'are.provider-outcome-witness/v1' || v.qualification !== 'unqualified' || v.authority_effect !== 'none'
          || canonicalJson(v) + '\n' !== text || !HEX.test(v.witness_digest ?? '')
          || !closed(v.journal_identity, ['dev', 'ino']) || !Object.values(v.journal_identity).every(n => Number.isSafeInteger(n) && n >= 0)
          || !sameRecoveryOwner(v.journal_identity, journal_identity)
          || canonicalJson(v.journal_binding) !== canonicalJson(binding)
          || v.binding_record_digest !== decoded.bindingRecordDigest || v.started_record_digest !== row.started_record_digest
          || canonicalJson(v.request) !== canonicalJson(row.request)
          || !validProviderWriterMarker(v.writer_marker) || v.writer_marker.schema_version !== 'are.gateway-provider-writer/v2'
          || !providerWriterBindingMatches(v.writer_marker, binding)
          || v.writer_sha256 !== hashProviderEvidence(Buffer.from(canonicalJson(v.writer_marker) + '\n'))
          || v.result_digest !== digestValue(v.result)) fail('binding-invalid');
        const {witness_digest, ...material} = v;
        if (digestValue(material) !== witness_digest) fail('binding-invalid');
        validate_result(v.result, v.request);
        resultBytes += Buffer.byteLength(canonicalJson(v.result));
        if (resultBytes > limits.retained_result_bytes) fail('capacity-exceeded');
        if (row.status === 'completed' && canonicalJson(row.result) !== canonicalJson(v.result)) fail('result-mismatch');
        records.set(id, {info: captured.info, witness_sha256: hashProviderEvidence(captured.bytes), result_digest: v.result_digest,
          writer_marker: freezeResult(v.writer_marker), writer_sha256: v.writer_sha256, result_bytes: Buffer.byteLength(canonicalJson(v.result)),
          ...(retain_results ? {result: freezeResult(v.result)} : {})});
      }
    }
    const verify = () => verifyCapture(root, rootInfo, directory, records, !directory);
    verify();
    return {supported: true, rootInfo, directory, records, byteCount, resultBytes, verify};
  } catch (error) {if (error.message?.startsWith('gateway.provider-journal-outcome-')) throw error; fail('invalid-or-changed');}
}

// Loaded once per writer. Verify names/inodes on each operation, not full result
// contents on every callback. Existing files are neither overwritten nor evicted.
export function openProviderOutcomeWitnesses(options) {
  const captured = captureProviderOutcomeWitnesses(options);
  if (!captured.supported) return Object.freeze({verify() {}, record() {}, inspectRetention: () => retention('unsupported')});
  const {root, binding, decoded, journal_identity, selected, limits, validate_result} = options;
  const {records, rootInfo} = captured; let directory = captured.directory, byteCount = captured.byteCount, resultBytes = captured.resultBytes;
  const verify = () => verifyCapture(root, rootInfo, directory, records, !directory);
  return Object.freeze({verify, inspectRetention(requests) {
    // Metadata checks over the already validated owner capture, not a fresh
    // result-content read, durability verdict or permission to reconcile.
    try {
      verify(); let withOutput = 0, withoutOutput = 0;
      for (const [id, row] of requests) if (row.status === 'unknown') {
        if (records.has(id)) withOutput++; else withoutOutput++;
      }
      return retention('observed', {retained: records.size, withOutput, withoutOutput});
    } catch {return retention('unavailable');}
  }, record({request, result, started_record_digest, writer_marker, verify_writer}) {
    verify_writer(); verify(); validate_result(result, request);
    if (records.has(request.request_id) || records.size >= limits.request_records) fail('already-present-or-capacity');
    if (!validProviderWriterMarker(writer_marker) || writer_marker.schema_version !== 'are.gateway-provider-writer/v2'
      || !providerWriterBindingMatches(writer_marker, binding) || observeProviderWriterIdentity(writer_marker) !== 'alive-at-inspection') fail('writer-unverified');
    if (![journal_identity.dev, journal_identity.ino].every(n => Number.isSafeInteger(n) && n >= 0)
      || !HEX.test(decoded.bindingRecordDigest ?? '') || !HEX.test(started_record_digest ?? '')) fail('journal-unverified');
    const material = {schema_version: 'are.provider-outcome-witness/v1', journal_binding: binding,
      journal_identity: {dev: journal_identity.dev, ino: journal_identity.ino}, binding_record_digest: decoded.bindingRecordDigest,
      started_record_digest, request, writer_marker, writer_sha256: hashProviderEvidence(Buffer.from(canonicalJson(writer_marker) + '\n')),
      result, result_digest: digestValue(result), qualification: 'unqualified', authority_effect: 'none'};
    const bytes = Buffer.from(canonicalJson({...material, witness_digest: digestValue(material)}) + '\n');
    const count = Buffer.byteLength(canonicalJson(result));
    if (bytes.length > selected.value.limits.max_frame_bytes + 8192 || byteCount + bytes.length > PROVIDER_OUTCOME_MAX_BYTES
      || resultBytes + count > limits.retained_result_bytes) fail('capacity-exceeded');
    if (!directory) {
      mkdirSync(directoryPath(root), {mode: 0o700}); directory = privateDirectory(directoryPath(root));
      syncRecoveryDirectory(root, rootInfo);
    }
    verify_writer(); verify();
    const info = writeProviderEvidence(join(directoryPath(root), request.request_id + '.json'), bytes);
    records.set(request.request_id, {info, witness_sha256: hashProviderEvidence(bytes), result_digest: material.result_digest,
      writer_marker, writer_sha256: material.writer_sha256, result_bytes: count});
    byteCount += bytes.length; resultBytes += count;
    syncRecoveryDirectory(directoryPath(root), directory); verify_writer(); verify();
  }});
}

// Open Questions: explicit adoption requires separately reviewed reconciliation;
// callback return is not proof of external effects, delivery, semantic accuracy
// or hostile same-user authenticity. Windows/macOS retention is unsupported here.
