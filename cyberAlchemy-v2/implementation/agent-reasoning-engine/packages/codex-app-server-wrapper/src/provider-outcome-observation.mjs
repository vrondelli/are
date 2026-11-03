import {freezeResult} from './canonical.mjs';
const closed = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(Object.getOwnPropertyDescriptor(v, k) ?? {}, 'value'));
const count = (v, max) => Number.isSafeInteger(v) && v >= 0 && v <= max;
export const createProviderOutcomeRetentionObservation = (status, counts = null) => freezeResult({
  schema_version: 'are.provider-outcome-retention-observation/v1', status,
  retained_output_count: counts?.retained ?? null, unfinished_with_output_count: counts?.withOutput ?? null,
  unfinished_without_output_count: counts?.withoutOutput ?? null,
  evidence_basis: counts ? 'owner-memory-and-file-metadata' : null,
  provider_redispatch_allowed: false, qualification: 'unqualified', authority_effect: 'none'});
export function validProviderOutcomeRetentionObservation(v, owner) {
  if (!closed(v, ['schema_version', 'status', 'retained_output_count', 'unfinished_with_output_count',
    'unfinished_without_output_count', 'evidence_basis', 'provider_redispatch_allowed', 'qualification', 'authority_effect'])
    || v.schema_version !== 'are.provider-outcome-retention-observation/v1' || v.provider_redispatch_allowed !== false
    || v.qualification !== 'unqualified' || v.authority_effect !== 'none' || !owner || owner.ownership !== 'managed'
    || !count(owner.durable_record_count, 128) || !count(owner.uncertain_request_count, 128)
    || !count(owner.active_request_count, 16)) return false;
  if (v.status !== 'observed') return ['unavailable', 'unsupported'].includes(v.status)
    && v.retained_output_count === null && v.unfinished_with_output_count === null
    && v.unfinished_without_output_count === null && v.evidence_basis === null;
  return v.evidence_basis === 'owner-memory-and-file-metadata'
    && [v.retained_output_count, v.unfinished_with_output_count, v.unfinished_without_output_count].every(n => count(n, 128))
    && v.unfinished_with_output_count <= v.retained_output_count
    && v.unfinished_with_output_count + v.unfinished_without_output_count <= owner.uncertain_request_count + owner.active_request_count
    && v.unfinished_with_output_count + v.unfinished_without_output_count <= owner.durable_record_count
    && v.retained_output_count - v.unfinished_with_output_count
      <= owner.durable_record_count - v.unfinished_with_output_count - v.unfinished_without_output_count;
}

// Open Questions: owner memory and file metadata do not prove external effects,
// recovery permission, delivery, power-loss durability or native portability.
