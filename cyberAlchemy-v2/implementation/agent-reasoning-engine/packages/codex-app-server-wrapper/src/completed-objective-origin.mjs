import {digestValue, freezeResult, isRecord, nonEmptyString} from './canonical.mjs';
import {verifyCodexModelEntryReceipt} from './model-entry-receipt.mjs';

export const GATEWAY_COMPLETED_OBJECTIVE_GET = 'cyberalchemy/gateway/completedObjective/get';
export const COMPLETED_OBJECTIVE_ORIGIN_SCHEMA = 'are.completed-objective-origin/v1';
const exact = (v, keys) => isRecord(v) && Object.keys(v).sort().join(',') === [...keys].sort().join(',');
const id = v => nonEmptyString(v) && v === v.trim() && Buffer.byteLength(v) <= 256;
const hash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const queryKeys = ['thread_id','request_key','request_binding_digest','prompt_sha256','turn_id'];
const evidenceKeys = ['schema_version', ...queryKeys, 'native_objective_id','source_context','model_entry_receipt',
  'completion_frontier_digest','completion_checkpoint_digest','completion_message_digest','decision_profile_digest',
  'authority_effect','completion_scope','origin_digest'];

export function validCompletedObjectiveQuery(query) {
  return exact(query, queryKeys) && [query.thread_id, query.request_key, query.turn_id].every(id)
    && [query.request_binding_digest, query.prompt_sha256].every(hash);
}
// Operator-declared source scope, not inferred meaning, approval or policy.
// It is accepted only in the original signed initial prompt by its host.
export function validInitialSemanticAnchor(value) {
  return exact(value, ['objective_kind','requested_effects','target_refs','constraints']) && id(value.objective_kind)
    && Buffer.byteLength(JSON.stringify(value)) <= 16384
    && ['requested_effects','target_refs','constraints'].every(key => Array.isArray(value[key]) && value[key].length <= 64
      && value[key].every(item => nonEmptyString(item) && item === item.trim() && Buffer.byteLength(item) <= 2048)
      && new Set(value[key]).size === value[key].length);
}
// The recorded initial semantic anchor is mandatory. A caller's proposed next
// action cannot retrospectively create one or relabel inferred scope explicit.
export function validOriginatingSourceContext(context) {
  if (!exact(context, ['schema_version','request_id','raw_request','objective_kind','requested_effects',
    'target_refs','constraints','evidence_refs','field_postures'])
    || context.schema_version !== 'are.request-context/v1' || !id(context.request_id) || !id(context.objective_kind)
    || !nonEmptyString(context.raw_request) || Buffer.byteLength(context.raw_request) > 65536
    || !exact(context.field_postures, ['request_id','raw_request','objective_kind','requested_effects','target_refs','constraints','evidence_refs'])
    || context.field_postures.objective_kind !== 'explicit'
    || Object.values(context.field_postures).some(v => !['explicit','inferred','unknown','absent'].includes(v))) return false;
  return ['requested_effects','target_refs','constraints','evidence_refs'].every(key =>
    Array.isArray(context[key]) && context[key].length <= 128 && context[key].every(nonEmptyString));
}
export function verifyCompletedObjectiveOrigin(value, expected) {
  // Structural integrity only. The wrapper's real state association and the
  // caller's authenticated same-RPC read establish provenance. This validator
  // cannot authenticate an uploaded/resealed source_context or grant authority.
  try {
    if (!validCompletedObjectiveQuery(expected) || !exact(value, evidenceKeys)
      || Buffer.byteLength(JSON.stringify(value)) > 131072 || value.schema_version !== COMPLETED_OBJECTIVE_ORIGIN_SCHEMA
      || value.authority_effect !== 'none' || value.completion_scope !== 'native-turn-only'
      || queryKeys.some(key => value[key] !== expected[key]) || !id(value.native_objective_id)
      || !validOriginatingSourceContext(value.source_context)
      || !['completion_frontier_digest','completion_checkpoint_digest','completion_message_digest','decision_profile_digest','origin_digest'].every(key => hash(value[key]))
      || !verifyCodexModelEntryReceipt(value.model_entry_receipt, {request_binding_digest: expected.request_binding_digest})
      || value.model_entry_receipt.source !== 'direct'
      || value.model_entry_receipt.thread_ref !== `backend-thread:${digestValue(expected.thread_id)}`
      || value.model_entry_receipt.objective_id_digest !== digestValue(value.native_objective_id)) return false;
    const {origin_digest, ...material} = value;
    return digestValue(material) === origin_digest;
  } catch {return false;}
}
export function materializeCompletedObjectiveOrigin(fields) {
  const material = {schema_version: COMPLETED_OBJECTIVE_ORIGIN_SCHEMA, ...fields,
    completion_scope: 'native-turn-only', authority_effect: 'none'};
  const evidence = freezeResult({...material, origin_digest: digestValue(material)});
  const query = Object.fromEntries(queryKeys.map(key => [key, fields[key]]));
  if (!verifyCompletedObjectiveOrigin(evidence, query)) throw Error('completed-objective.origin-invalid');
  return evidence;
}
