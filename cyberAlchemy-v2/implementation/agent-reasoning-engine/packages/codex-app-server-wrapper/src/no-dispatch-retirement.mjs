import {isAbsolute, resolve} from 'node:path';
import {digestValue, freezeResult} from './canonical.mjs';
import {validContinuationDispatchReference} from './prepared-continuation-contract.mjs';
import {validTurnRejectionProof, turnRejectionMatches} from './turn-rejection-proof.mjs';

export const RETIRING_RECOVERY_SCHEMA = 'are.codex-windows-client-recovery/v10';
export const TURN_RETIREMENT_SCHEMA = 'are.codex-client-turn-retirement/v1';
export const MAX_RETIRED_TURN_RECEIPTS = 256;
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = value => typeof value === 'string' && value === value.trim()
  && value.length > 0 && Buffer.byteLength(value) <= 256;
function closedData(value, keys) {
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  const own = Reflect.ownKeys(value);
  return own.length === keys.length && own.every(key => keys.includes(key)
    && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'));
}
export function validUnconsumedRetirementIntent(value) {
  try {
    const common = ['schema_version','thread_id','request_key','text_digest','request_binding_digest','created_at','cwd'];
    if (!value || !Object.hasOwn(Object.getOwnPropertyDescriptor(value, 'schema_version') ?? {}, 'value')) return false;
    const initial = value.schema_version === 'are.codex-client-pending-turn/v3';
    const continued = value.schema_version === 'are.codex-client-pending-turn/v4';
    if (!initial && !continued || !closedData(value, [...common, initial ? 'prompt_admission' : 'continuation_dispatch'])) return false;
    return [value.thread_id, value.request_key].every(id) && [value.text_digest, value.request_binding_digest].every(hash)
      && typeof value.cwd === 'string' && isAbsolute(value.cwd) && resolve(value.cwd) === value.cwd
      && Buffer.byteLength(value.cwd) <= 4096 && typeof value.created_at === 'string'
      && Number.isFinite(Date.parse(value.created_at))
      && (initial ? value.prompt_admission === null : closedData(value.continuation_dispatch,
        ['schema_version','input_digest','entry_digest','handoff_digest','semantic_binding_digest'])
        && validContinuationDispatchReference(value.continuation_dispatch));
  } catch {return false;}
}
export function validTurnRetirement(value) {
  try {
    if (!closedData(value, ['schema_version','intent','proof','retired_at','retirement_digest','authority_effect'])
      || value.schema_version !== TURN_RETIREMENT_SCHEMA || value.authority_effect !== 'none'
      || !validUnconsumedRetirementIntent(value.intent) || !validTurnRejectionProof(value.proof)
      || typeof value.retired_at !== 'string' || !Number.isFinite(Date.parse(value.retired_at))
      || !hash(value.retirement_digest) || Buffer.byteLength(JSON.stringify(value)) > 32768) return false;
    if (!turnRejectionMatches(value.proof, {threadId: value.intent.thread_id, requestKey: value.intent.request_key,
      requestBindingDigest: value.intent.request_binding_digest, connectionEpochDigest: value.proof.connection_epoch_digest,
      responseErrorDigest: value.proof.response_error_digest})) return false;
    const {retirement_digest, ...material} = value;
    return digestValue(material) === retirement_digest;
  } catch {return false;}
}
// Integrity only: the private writer must obtain proof from its fixed trusted
// live gateway reader, not from a caller-uploaded row or resealed hash.
export function materializeTurnRetirement(intent, proof) {
  const material = {schema_version: TURN_RETIREMENT_SCHEMA, intent, proof,
    retired_at: new Date().toISOString(), authority_effect: 'none'};
  const row = freezeResult({...material, retirement_digest: digestValue(material)});
  if (!validTurnRetirement(row)) throw Error('windows-client.retirement-record-invalid');
  return row;
}

// Open Questions: restored retirement/history needs actual owner requalification;
// host/CLI selection and joined recovery are subsequent HC-04.A4.3 obligations.
