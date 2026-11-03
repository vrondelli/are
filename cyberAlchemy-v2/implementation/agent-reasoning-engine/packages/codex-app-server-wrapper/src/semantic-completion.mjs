import {composeSemanticLifecycle, selectSemanticDomain} from "../../semantic-input-runtime/index.mjs";
import {verifyFrozenContextEnvelope, verifyRecordDigest} from "../../semantic-judgment-evaluator/index.mjs";
import {verifyRuntimeJournalCut} from "../../runtime-journal/index.mjs";
import {digestValue, fail, freezeResult, isRecord, nonEmptyString} from "./canonical.mjs";
import {projectContinuationBinding} from '../../request-decision-router/index.mjs';
import {validContinuationDispatchReference} from './prepared-continuation-contract.mjs';

export const CODEX_SEMANTIC_COMPLETION_SCHEMA = "are.codex-semantic-completion/v1";
export const CODEX_REASONING_RECEIPT_BINDING_SCHEMA = "are.codex-reasoning-receipt-binding/v1";

const verifiedSemanticCompletions = new WeakSet();

function verified(value) {
  const result = freezeResult(value);
  verifiedSemanticCompletions.add(result);
  return result;
}

export function isVerifiedSemanticCompletion(value) {
  return isRecord(value) && verifiedSemanticCompletions.has(value);
}

// Integrity projection of already owned turn state, not a new router or approval.
export function resolveSemanticTurnRequestContext(state) {
  if (!isRecord(state?.request_context)) return fail('semantic-completion', ['semantic.request-context-required']);
  if (state.hosted_continuation_reference === undefined) return {ok:true,value:state.request_context,authority_effect:'none'};
  try {
    const reference = state.hosted_continuation_reference;
    const binding = projectContinuationBinding(state.request_context);
    const resolution = state.route_decision?.continuation_resolution;
    const scope = state.request_context.continuation_context.handoff.next_action.scope;
    if (!validContinuationDispatchReference(reference) || resolution?.accepted !== true
      || reference.semantic_binding_digest !== binding.binding_digest
      || resolution.binding?.binding_digest !== binding.binding_digest
      || digestValue(resolution.scope) !== binding.scope_digest || digestValue(scope) !== binding.scope_digest)
      throw Error('semantic.continuation-scope-mismatch');
    return freezeResult({ok:true,value:{...state.request_context, ...scope,
      field_postures: {...state.request_context.field_postures,
        ...Object.fromEntries(Object.keys(scope).map(key => [key, 'inferred']))},
      semantic_scope_basis: {schema_version: 'are.bound-semantic-scope/v1',
        binding_digest: binding.binding_digest, scope_digest: binding.scope_digest, authority_effect: 'none'}},authority_effect:'none'});
  } catch {return fail('semantic-completion', ['semantic.continuation-scope-unverified']);}
}

function disabled() {
  return verified({
    schema_version: CODEX_SEMANTIC_COMPLETION_SCHEMA,
    ok: true,
    disposition: "disabled",
    notify: false,
    evaluator_calls: 0,
    authority_effect: "none",
  });
}

function receiptBinding(result, turnState, binding, journalCut) {
  const receipt = result.reasoning_receipt;
  const outcome = result.semantic_outcome?.outcome;
  const receiptDigest = result.reasoning_receipt_exact_bytes_digest;
  const reasons = [];
  if (!isRecord(receipt)) reasons.push("semantic.reasoning-receipt-required");
  else if (!verifyRecordDigest(receipt)) reasons.push("semantic.reasoning-receipt-record-digest-invalid");
  if (!nonEmptyString(receiptDigest) || (isRecord(receipt) && digestValue(receipt) !== receiptDigest)) reasons.push("semantic.reasoning-receipt-digest-invalid");
  if (!nonEmptyString(outcome) || receipt?.terminal_outcome !== outcome) reasons.push("semantic.reasoning-receipt-outcome-mismatch");
  if (receipt?.context_epoch_id !== turnState?.context_epoch_id) reasons.push("semantic.reasoning-receipt-context-epoch-mismatch");
  if (receipt?.context_envelope_digest !== turnState?.context_envelope_digest
    || receipt?.input_digests?.context_envelope !== turnState?.context_envelope_digest) {
    reasons.push("semantic.reasoning-receipt-context-envelope-mismatch");
  }
  if (result.semantic_input_materialization?.context_epoch_id !== turnState?.context_epoch_id
    || result.semantic_input_materialization?.context_envelope_digest !== turnState?.context_envelope_digest) {
    reasons.push("semantic.materialization-context-mismatch");
  }
  if (binding?.binding_id !== result.binding_id) reasons.push("semantic.reasoning-receipt-domain-binding-mismatch");
  if (result.runtime_journal_source_cut_digest !== journalCut?.cut_digest) {
    reasons.push("semantic.reasoning-receipt-runtime-cut-mismatch");
  }
  if (reasons.length > 0) return fail("semantic-receipt-binding", reasons);
  const material = {
    schema_version: CODEX_REASONING_RECEIPT_BINDING_SCHEMA,
    thread_id: turnState.thread_id,
    turn_id: turnState.turn_id,
    context_epoch_id: turnState.context_epoch_id,
    context_envelope_digest: turnState.context_envelope_digest,
    binding_id: result.binding_id,
    conclusion_domain: binding.conclusion_domain,
    owner_ref: binding.owner_ref,
    evaluator_id: binding.evaluator_id,
    semantic_materialization_id: result.semantic_input_materialization.materialization_id,
    semantic_materialization_digest: result.semantic_input_materialization.canonical_digest,
    semantic_outcome: outcome,
    reasoning_receipt_digest: receiptDigest,
    runtime_journal_cut_digest: result.runtime_journal_source_cut_digest,
    authority_effect: "none",
  };
  return freezeResult({...material, binding_digest: digestValue(material)});
}

function summary(result, turnState = null, binding = null, journalCut = null) {
  if (!result.ok) {
    const value = {
      schema_version: CODEX_SEMANTIC_COMPLETION_SCHEMA,
      ok: false,
      disposition: "block",
      stage: result.stage ?? "semantic-lifecycle",
      reason_codes: result.reason_codes ?? ["semantic.completion-blocked"],
      semantic_materialization_id: null,
      semantic_outcome: null,
      reasoning_receipt_digest: null,
      evaluator_calls: result.evaluator_calls ?? 0,
      notify: true,
      authority_effect: "none",
    };
    return verified({...value, summary_digest: digestValue(value)});
  }
  const boundReceipt = result.disposition === "evaluated" ? receiptBinding(result, turnState, binding, journalCut) : null;
  if (boundReceipt && boundReceipt.ok === false) return summary({...boundReceipt, evaluator_calls: result.evaluator_calls ?? 0});
  const value = {
    schema_version: CODEX_SEMANTIC_COMPLETION_SCHEMA,
    ok: true,
    disposition: result.disposition,
    binding_id: result.binding_id ?? null,
    semantic_materialization_id: result.semantic_input_materialization?.materialization_id ?? null,
    semantic_materialization_digest: result.semantic_input_materialization?.canonical_digest ?? null,
    semantic_outcome: result.semantic_outcome?.outcome ?? null,
    reasoning_receipt_digest: result.reasoning_receipt_exact_bytes_digest ?? null,
    reasoning_receipt_binding: boundReceipt,
    evaluator_calls: result.evaluator_calls ?? 0,
    notify: true,
    claim_ceiling: result.claim_ceiling ?? null,
    authority_effect: "none",
  };
  return verified({...value, summary_digest: digestValue(value)});
}

export async function evaluateSemanticCompletion(input = {}) {
  const configuration = input.configuration;
  if (!isRecord(configuration) || configuration.enabled !== true) return disabled();
  if (configuration.trigger !== "turn/completed") return summary(fail("semantic-completion", ["semantic.trigger-unsupported"]));
  if (!isRecord(input.semantic_profile)) return summary(fail("semantic-completion", ["semantic.profile-required"]));
  if (!isRecord(input.turn_state)) return summary(fail("semantic-completion", ["semantic.turn-state-missing"]));
  const state = freezeResult(input.turn_state);
  const semanticProfile = input.semantic_profile;
  if (!nonEmptyString(state.thread_id) || !nonEmptyString(state.turn_id)
    || !nonEmptyString(state.request_context?.request_id) || !Object.hasOwn(state, "rpc_id")
    || !nonEmptyString(state.preflight_decision_digest)) {
    return summary(fail("semantic-completion", ["semantic.turn-state-identity-invalid"]));
  }
  const envelope = verifyFrozenContextEnvelope(state.context_envelope);
  if (!envelope.ok) return summary(fail("semantic-completion", envelope.reason_codes));
  if (envelope.digest !== state.context_envelope_digest
    || envelope.value.context_epoch_id !== state.context_epoch_id) {
    return summary(fail("semantic-completion", ["semantic.turn-state-context-mismatch"]));
  }
  const requests = (Array.isArray(envelope.value.included_items) ? envelope.value.included_items : [])
    .filter(item => item.item_kind === "request");
  if (requests.length !== 1 || ["request_id", "raw_request", "objective_kind"].some(key =>
    requests[0].content?.[key] !== state.request_context[key])) {
    return summary(fail("semantic-completion", ["semantic.turn-state-request-mismatch"]));
  }
  const message = freezeResult(input.completion_message ?? null);
  if (!isRecord(message) || message.method !== "turn/completed" || Object.hasOwn(message, "id")
    || message.jsonrpc !== undefined && message.jsonrpc !== "2.0"
    || message.params?.threadId !== state.thread_id || message.params?.turn?.id !== state.turn_id) {
    return summary(fail("semantic-completion", ["semantic.completion-message-turn-mismatch"]));
  }
  // Capture JSON evidence before an asynchronous callback can mutate its
  // caller-owned input, and reverify instead of relying on a mutable cache key.
  const journalCut = freezeResult(input.runtime_journal_cut ?? null);
  const verifiedJournalCut = verifyRuntimeJournalCut(journalCut);
  if (!verifiedJournalCut.ok) return summary(fail("semantic-completion", verifiedJournalCut.reason_codes ?? ["semantic.runtime-journal-cut-invalid"]));
  const journalEvents = journalCut.events;
  if (journalEvents.some((event) => event.thread_id !== state.thread_id || event.turn_id !== state.turn_id)) {
    return summary(fail("semantic-completion", ["semantic.runtime-journal-cut-turn-mismatch"]));
  }
  // Hash verification is not a join: a valid cut can belong to another context
  // or carry conflicting inner identities. Check before any provider call.
  if (journalEvents.some(event => !isRecord(event.content) || event.content.thread_id !== state.thread_id
    || event.content.turn_id !== state.turn_id || event.content.event_kind !== event.event_kind)) {
    return summary(fail("semantic-completion", ["semantic.runtime-journal-cut-inner-identity-mismatch"]));
  }
  const bindings = journalEvents.filter(event => event.event_kind === "turn-state-bound");
  const boundTurn = bindings[0];
  if (bindings.length !== 1 || boundTurn.content.context_envelope_digest !== state.context_envelope_digest
    || boundTurn.content.context_epoch_id !== state.context_epoch_id
    || boundTurn.content.rpc_id !== state.rpc_id
    || boundTurn.content.decision_digest !== state.preflight_decision_digest) {
    return summary(fail("semantic-completion", ["semantic.runtime-journal-cut-context-mismatch"]));
  }
  const completions = journalEvents.filter(event => event.event_kind === "turn-completed-observed");
  if (completions.length !== 1 || completions[0].sequence <= boundTurn.sequence
    || completions[0].content.method !== "turn/completed"
    || completions[0].content.message_digest !== digestValue(message)) {
    return summary(fail("semantic-completion", ["semantic.runtime-journal-completion-unverified"]));
  }

  // A bound "do next" intentionally keeps absent objective fields absent in
  // the raw request. Semantic selection must use its VERIFIED active scope,
  // not mistake that absence for leaving the original conclusion domain.
  // Keep the raw request/envelope untouched and record the derivation basis.
  const semanticScope = resolveSemanticTurnRequestContext(state);
  if (!semanticScope.ok) return summary(semanticScope);
  const semanticRequest = semanticScope.value;
  const selection = selectSemanticDomain(semanticRequest, state.route_decision, semanticProfile);
  if (!selection.ok || selection.disposition === "not-applicable") return summary(selection);

  let supplied = {};
  if (typeof input.semantic_input_provider === "function") {
    try {
      supplied = await input.semantic_input_provider({
        completion_message: message,
        turn_state: state,
      }) ?? {};
    } catch (error) {
      return summary(fail("semantic-input-provider", [`semantic.input-provider-failed:${error?.name ?? "Error"}`]));
    }
  }
  if (!isRecord(supplied)) return summary(fail("semantic-input-provider", ["semantic.input-provider-result-invalid"]));
  if (Object.hasOwn(supplied, "runtime_journal") || Object.hasOwn(supplied, "runtime_journal_cut")) {
    return summary(fail("semantic-input-provider", ["semantic.runtime-journal-provider-injection-forbidden"]));
  }
  const lifecycle = typeof input.semantic_lifecycle === "function" ? input.semantic_lifecycle : composeSemanticLifecycle;
  const telemetry = {};
  const requestContext = freezeResult({
    ...semanticRequest,
    ...(typeof supplied.owner_ref === "string" ? {owner_ref: supplied.owner_ref} : {}),
  });
  let result;
  try {
    result = await lifecycle({
      context_envelope: state.context_envelope,
      request_context: requestContext,
      route_decision: state.route_decision,
      profile: semanticProfile,
      as_of: supplied.as_of,
      created_at: supplied.created_at,
      mode: supplied.mode,
      observation_candidates: supplied.observation_candidates,
      observation_sources: supplied.observation_sources,
      challenge_state: supplied.challenge_state,
      runtime_journal_cut: journalCut,
      previous_materialization: supplied.previous_materialization,
      current_sources: supplied.current_sources,
      telemetry,
    });
  } catch (error) {
    return summary(fail("semantic-lifecycle", [`semantic.lifecycle-threw:${error?.name ?? "Error"}`]));
  }
  return summary(result, state, selection.binding, journalCut);
}
