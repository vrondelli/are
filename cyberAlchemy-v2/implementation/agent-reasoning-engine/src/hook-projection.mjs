import {createHash} from 'node:crypto';
import {digestValue, freezeResult} from '../packages/codex-app-server-wrapper/src/canonical.mjs';
import {verifyPreparedPromptPublicEvidence} from '../packages/codex-app-server-wrapper/src/prepared-prompt-evidence.mjs';
import {CONTINUATION_HOOK_SCHEMA, continuationDigestKeys, continuationDispatchProof,
  continuationHookMaterial} from '../packages/codex-app-server-wrapper/src/prepared-continuation-contract.mjs';
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');
const preparedSchema = 'are.prompt-prepared-hook-evidence/v1';
function validPreparedEvidence(value, event) {
  if (!record(event) || event.hook_event_name !== 'UserPromptSubmit' || typeof event.prompt !== 'string'
    || typeof event.turn_id !== 'string' || !record(value)
    || Object.keys(value).sort().join(',') !== 'admission_digest,authority_effect,event_digest,mode,prepared_evidence,schema_version'
    || value.schema_version !== preparedSchema || value.mode !== 'prepared-dispatch' || value.authority_effect !== 'none'
    || value.event_digest !== digestValue(event)
    || !['are.gateway-prepared-prompt/v1','are.gateway-prepared-prompt/v3'].includes(value.prepared_evidence?.schema_version)
    || !verifyPreparedPromptPublicEvidence(value.prepared_evidence, {thread_id: event.session_id, prompt_sha256: sha(event.prompt),
      ...(value.prepared_evidence.schema_version === 'are.gateway-prepared-prompt/v3' ? {native_turn_id: event.turn_id} : {})})) return false;
  return value.admission_digest === digestValue({native_turn_id: event.turn_id, event_digest: value.event_digest,
    prepared_evidence_digest: value.prepared_evidence.evidence_digest,
    model_entry_receipt_digest: value.prepared_evidence.model_entry_receipt.receipt_digest, status: 'consumed'});
}
function validContinuationEvidence(value, event) {
  try {
    if (!record(event) || event.hook_event_name !== 'UserPromptSubmit' || typeof event.prompt !== 'string'
      || typeof event.turn_id !== 'string' || !record(value)
      || Object.keys(value).sort().join(',') !== 'admission_digest,authority_effect,event_digest,hook_binding_digest,mode,prepared_evidence,schema_version'
      || value.schema_version !== CONTINUATION_HOOK_SCHEMA || value.mode !== 'prepared-continuation' || value.authority_effect !== 'none'
      || value.event_digest !== digestValue(event) || typeof value.hook_binding_digest !== 'string'
      || !/^[a-f0-9]{64}$/.test(value.hook_binding_digest)
      || !['are.gateway-prepared-prompt/v2','are.gateway-prepared-prompt/v4'].includes(value.prepared_evidence?.schema_version)
      || !verifyPreparedPromptPublicEvidence(value.prepared_evidence, {thread_id: event.session_id, prompt_sha256: sha(event.prompt),
        ...(value.prepared_evidence.schema_version === 'are.gateway-prepared-prompt/v4' ? {native_turn_id: event.turn_id} : {})})) return false;
    const reference = {schema_version: 'are.continuation-dispatch-reference/v1',
      ...Object.fromEntries(continuationDigestKeys.map(key => [key, value.prepared_evidence[key]]))};
    return value.admission_digest === digestValue({native_turn_id: event.turn_id, event_digest: value.event_digest,
      binding_digest: value.hook_binding_digest, dispatch_proof: continuationDispatchProof(reference, value.prepared_evidence)});
  } catch {return false;}
}
export function continuationPromptProjection(observation, event) {
  const evidence = continuationHookMaterial(observation?.evidence, observation?.event_digest,
    observation?.hook_binding_digest, observation?.admission_digest);
  if (observation?.ok !== true || observation.kind !== 'prepared-continuation' || !validContinuationEvidence(evidence, event))
    return {ok: false, kind: 'block', stdout: boundPromptUnavailable(), reason_codes: ['hosted-hooks.continuation-proof-unavailable'], authority_effect: 'none'};
  const context = JSON.stringify(evidence);
  if (Buffer.byteLength(context) > 4096) throw Error('hook.prepared-projection-too-large');
  return freezeResult({ok: true, kind: 'direct', phase: 'prompt', authority_effect: 'none', stdout: {
    hookSpecificOutput: {hookEventName: 'UserPromptSubmit', additionalContext: context}}});
}
export function preparedPromptProjection(observation, event) {
  const evidence = {schema_version: preparedSchema, mode: 'prepared-dispatch', authority_effect: 'none',
    event_digest: observation?.event_digest, admission_digest: observation?.admission_digest, prepared_evidence: observation?.evidence};
  if (observation?.ok !== true || observation.kind !== 'prepared' || !validPreparedEvidence(evidence, event)) {
    return {ok: false, kind: 'block', stdout: boundPromptUnavailable(), reason_codes: ['hosted-hooks.prepared-proof-unavailable'], authority_effect: 'none'};
  }
  const context = JSON.stringify(evidence);
  if (Buffer.byteLength(context) > 4096) throw Error('hook.prepared-projection-too-large');
  return freezeResult({ok: true, kind: 'direct', phase: 'prompt', authority_effect: 'none', stdout: {
    hookSpecificOutput: {hookEventName: 'UserPromptSubmit', additionalContext: context}}});
}
export const boundPromptUnavailable = () => ({decision: 'block', reason: 'ARE bound prompt verification is unavailable.'});
export function isPromptBlockProjection(decision) {
  const out = decision?.stdout;
  return decision?.ok === false && decision.kind === 'block' && record(out)
    && Object.keys(out).sort().join(',') === 'decision,reason' && out.decision === 'block'
    && typeof out.reason === 'string' && out.reason.trim().length > 0 && out.reason.length <= 1024;
}
export function isBoundPromptProjection(decision, event) {
  try {
    const out = decision?.stdout, specific = out?.hookSpecificOutput;
    if (decision?.ok !== true || decision.kind !== 'direct' || !record(out)
      || Object.keys(out).join(',') !== 'hookSpecificOutput' || !record(specific)
      || Object.keys(specific).sort().join(',') !== 'additionalContext,hookEventName'
      || specific.hookEventName !== 'UserPromptSubmit' || typeof specific.additionalContext !== 'string') return false;
    if (specific.additionalContext.startsWith('{')) {
      const prepared = JSON.parse(specific.additionalContext);
      if (prepared.schema_version === preparedSchema) return Buffer.byteLength(specific.additionalContext) <= 4096
        && validPreparedEvidence(prepared, event);
      if (prepared.schema_version === CONTINUATION_HOOK_SCHEMA) return Buffer.byteLength(specific.additionalContext) <= 4096
        && validContinuationEvidence(prepared, event);
      return false;
    }
    const evidence = JSON.parse(specific.additionalContext.split('\n').at(-1));
    return evidence.schema_version === 'are.prompt-hook-evidence/v1' && evidence.authority_effect === 'none'
      && evidence.mode === 'bound-continuation' && evidence.disposition === 'routed' && evidence.context_kind === 'direct'
      && /^[a-f0-9]{64}$/.test(evidence.continuation_binding_digest ?? '');
  } catch { return false; }
}
