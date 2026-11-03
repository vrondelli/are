import {
  compileRequestIntent,
  detectCorrection,
  materializeIntentReflection,
  materializeUserControlProfile,
  projectIntentInspection,
  materializeIntentContract, verifyIntentContract, digestIntentMaterial,
} from "../../request-intent-runtime/index.mjs";
import {canonicalJson, digestValue, freezeResult, isRecord, nonEmptyString} from "./canonical.mjs";
import {isVerifiedHostedContinuationInput} from './hosted-continuation-input.mjs';

export const INTENT_CONTEXT_KEY = "cyberalchemy.are.request-intent";
export const CODEX_INTENT_LIFECYCLE_SCHEMA = "are.codex-intent-lifecycle/v1";

function requestText(message) {
  return (Array.isArray(message?.params?.input) ? message.params.input : [])
    .filter((item) => isRecord(item) && item.type === "text" && nonEmptyString(item.text))
    .map((item) => item.text.trim())
    .join("\n");
}

function result(fields) {
  return freezeResult({schema_version: CODEX_INTENT_LIFECYCLE_SCHEMA, ...fields, authority_effect: "none"});
}

export async function prepareCodexIntentLifecycle(input = {}) {
  const configuration = isRecord(input.configuration) ? input.configuration : {enabled: false};
  if (configuration.enabled !== true) return result({ok: true, disposition: "disabled", provider_calls: 0, intent_contract: null, reflection: null, inspection: null});
  const request = requestText(input.message);
  if (!request || !nonEmptyString(input.request_ref)) return result({ok: false, disposition: "blocked", reason_codes: ["intent.codex-request-invalid"], provider_calls: 0, intent_contract: null, reflection: null, inspection: null});
  let correction = null;
  if (isRecord(input.previous_contract)) {
    const detected = await detectCorrection({request, request_ref: input.request_ref, previous_contract: input.previous_contract}, input.correction_provider);
    if (!detected.ok) return result({ok: false, disposition: "blocked", reason_codes: detected.reason_codes, provider_calls: detected.provider_calls ?? 0, intent_contract: null, reflection: null, inspection: null});
    correction = detected.value;
  }
  const compilationInput = {
    request,
    request_ref: input.request_ref,
    objective_hint: input.objective_resolution?.next_state?.active_objective?.description,
    context_envelope_digest: input.context_envelope_digest,
    reasoning_epoch_digest: input.reasoning_epoch_digest,
    predecessor_contract_digest: correction ? input.previous_contract.intent_contract_digest : null,
    route_candidate: input.route_candidate,
    source_refs: input.source_refs,
  };
  // These are this caller's known optional fields, not arbitrary provider data.
  // Omit absent options explicitly so the real callback input is JSON-safe;
  // do not weaken transport validation or silently coerce/drop user payloads.
  for (const key of ['objective_hint', 'context_envelope_digest', 'reasoning_epoch_digest', 'route_candidate', 'source_refs']) {
    if (compilationInput[key] === undefined) delete compilationInput[key];
  }
  const compiled = await compileRequestIntent(compilationInput, input.intent_provider);
  if (!compiled.ok) return result({ok: false, disposition: "blocked", reason_codes: compiled.reason_codes, provider_calls: compiled.provider_calls ?? 0, intent_contract: null, reflection: null, inspection: null});
  if (input.objective_resolution && compiled.value.contract.objective !== input.objective_resolution.next_state.active_objective.description) return result({ok: false, disposition: "blocked", reason_codes: ["intent.resolved-objective-mismatch"], provider_calls: compiled.value.provider_calls, intent_contract: null, reflection: null, inspection: null});
  let reflection = null;
  if (correction) {
    reflection = materializeIntentReflection({
      correction_candidate: correction,
      previous_contract: input.previous_contract,
      corrected_contract: compiled.value.contract,
      causal_analysis: ["The successor request explicitly corrected the preceding interpreted intent."],
      proposed_scope: configuration.control_profile?.correction_retention ?? "current-interaction",
      provenance_refs: [`request:${input.request_ref}`],
    });
  }
  let controlProfile;
  try { controlProfile = materializeUserControlProfile(configuration.control_profile ?? {}); }
  catch { return result({ok: false, disposition: "blocked", reason_codes: ["intent.codex-control-profile-invalid"], provider_calls: compiled.value.provider_calls, intent_contract: null, reflection: null, inspection: null}); }
  const inspected = projectIntentInspection({contract: compiled.value.contract, control_profile: controlProfile, reflection});
  if (!inspected.ok) return result({ok: false, disposition: "blocked", reason_codes: inspected.reason_codes, provider_calls: compiled.value.provider_calls, intent_contract: null, reflection: null, inspection: null});
  return result({ok: true, disposition: correction ? "corrected" : "compiled", provider_calls: compiled.value.provider_calls, intent_contract: compiled.value.contract, reflection, inspection: inspected.value, control_profile_digest: controlProfile.control_profile_digest, reason_codes: []});
}

// A verified unchanged continuation keeps the existing interpreted contract.
// Rebind delivery provenance; do not ask correction/intent providers to select
// another meaning for an already owner-admitted reply.
export function continueCodexIntentLifecycle(input = {}) {
  if (input.configuration?.enabled !== true) return result({ok: true, disposition: 'disabled', provider_calls: 0,
    intent_contract: null, reflection: null, inspection: null});
  const previous = input.previous_contract;
  const verified = input.verified_continuation;
  if (!isVerifiedHostedContinuationInput(verified) || !isRecord(input.message) || digestValue(input.message) !== verified.message_digest
    || verified.route.continuation_resolution.binding.binding_digest !== input.continuation_binding_digest
    || verified.route.continuation_resolution.binding.objective_id !== input.objective_resolution?.next_state?.active_objective?.objective_id
    || !verifyIntentContract(previous).ok || previous.objective !== input.objective_resolution?.next_state?.active_objective?.description
    || previous.disposition !== 'act' || !nonEmptyString(input.request_ref) || !requestText(input.message)
    || !/^[a-f0-9]{64}$/.test(input.continuation_binding_digest ?? '')) return result({ok: false,
      disposition: 'blocked', reason_codes: ['intent.continuation-contract-unverified'], provider_calls: 0,
      intent_contract: null, reflection: null, inspection: null});
  try {
    const {schema_version, authority_effect, intent_contract_digest, ...fields} = previous;
    const contract = materializeIntentContract({...fields, request_ref: input.request_ref,
      request_digest: digestIntentMaterial(requestText(input.message)), context_envelope_digest: input.context_envelope_digest,
      reasoning_epoch_digest: input.reasoning_epoch_digest, predecessor_contract_digest: previous.intent_contract_digest,
      source_refs: [...previous.source_refs, ...(input.source_refs ?? []), `continuation-binding:${input.continuation_binding_digest}`]});
    const control = materializeUserControlProfile(input.configuration.control_profile ?? {});
    const inspection = projectIntentInspection({contract, control_profile: control, reflection: null});
    if (!inspection.ok) throw Error('intent.continuation-inspection-unavailable');
    return result({ok: true, disposition: 'continued', provider_calls: 0, intent_contract: contract, reflection: null,
      inspection: inspection.value, control_profile_digest: control.control_profile_digest, reason_codes: []});
  } catch {return result({ok: false, disposition: 'blocked', reason_codes: ['intent.continuation-contract-unverified'],
    provider_calls: 0, intent_contract: null, reflection: null, inspection: null});}
}

export function addIntentLifecycleContext(message, lifecycle) {
  if (!lifecycle || lifecycle.disposition === "disabled") return message;
  const params = isRecord(message?.params) ? message.params : {};
  const additionalContext = isRecord(params.additionalContext) ? params.additionalContext : {};
  return freezeResult({...message, params: {...params, additionalContext: {...additionalContext, [INTENT_CONTEXT_KEY]: {kind: "application", value: canonicalJson({schema_version: "are.codex-intent-fragment/v1", intent_contract: lifecycle.intent_contract, inspection: lifecycle.inspection, reflection: lifecycle.reflection, authority_effect: "none"})}}}});
}
