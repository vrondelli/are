import {canonicalJson, digestValue, freezeResult, isRecord, nonEmptyString} from "./canonical.mjs";
import {createOwnedObjectiveLifecycle} from "./objective-session-lifecycle.mjs";
import {getRequirementContinuitySnapshots} from './objective-requirements.mjs';
import {isVerifiedHostedContinuationInput} from './hosted-continuation-input.mjs';

export const OBJECTIVE_CONTEXT_KEY = "cyberalchemy.are.objective";

// Codex wire normalization stays at the facade; durable lifecycle behavior is shared.
export function createCodexObjectiveLifecycle({profile_id, ...options}) {
  const inputsByTicket = new WeakMap();
  function matchingInput(message, verified) {
    return isVerifiedHostedContinuationInput(verified) && message?.method === 'turn/start'
      && digestValue(message) === verified.message_digest
      && message.params?.threadId === verified.packet.thread_id && message.params.input?.length === 1
      && message.params.input[0]?.type === 'text' && message.params.input[0].text === verified.request.raw_request;
  }
  const owned = createOwnedObjectiveLifecycle({...options, normalize_request: ({message, binding, continuation_request_ref}) => {
    if (!isRecord(message.params) || !nonEmptyString(message.params.threadId) || !Array.isArray(message.params.input)
      || message.params.input.some(item => !isRecord(item)) || !nonEmptyString(binding?.consumer_ref)
      || !["string", "number"].includes(typeof message.id)) return {ok: false, reason_codes: ["objective.codex-request-invalid"]};
    return {ok: true, value: {consumer_ref: binding.consumer_ref,
      scope_ref: canonicalJson([profile_id, message.params.threadId]), thread_ref: message.params.threadId,
      request: message.params.input.filter(item => item.type === "text" && typeof item.text === "string").map(item => item.text.trim()).join("\n"),
      request_ref: continuation_request_ref ?? `codex-objective:${canonicalJson(message.params.clientUserMessageId ?? message.id)}`}};
  }});
  return {
    prepare(message, binding, loadSources = null, selected_context = [], trusted_requirement_seed = null,assert_current=()=>{}) {
      return owned.prepare({message, binding}, loadSources, selected_context, trusted_requirement_seed,null,assert_current);
    },
    validate_continuation(message, binding, verified) {
      if (!matchingInput(message, verified)) return freezeResult({ok: false,
        reason_codes: ['objective.continuation-input-unverified'], authority_effect: 'none'});
      const semantic = verified.route.continuation_resolution.binding;
      // The original semantic reply remains one request across transport/RPC
      // retries. This override is facade-private, never read from native params
      // or accepted on ordinary prepare(). Physical bytes still bind the ticket.
      const requestRef = `codex-continuation:${digestValue({session: verified.packet.cli_session_id, reply: verified.packet.reply_request_id})}`;
      const ticket = owned.verify_continuation({message, binding, continuation_request_ref: requestRef}, semantic.objective_id, {
        input_digest: verified.packet.input_digest, semantic_binding_digest: semantic.binding_digest,
        handoff_digest: verified.packet.continuation_context.handoff.handoff_digest});
      if (ticket.ok) inputsByTicket.set(ticket, {verified, message_digest: digestValue(message), requestRef});
      return ticket;
    },
    prepare_continuation(message, binding, ticket, loadSources = null, selected_context = [],assert_current=()=>{}) {
      const retained = inputsByTicket.get(ticket);
      if (!retained || !matchingInput(message, retained.verified) || digestValue(message) !== retained.message_digest) {
        return Promise.resolve(freezeResult({ok: false, reason_codes: ['objective.continuation-input-unverified'], authority_effect: 'none'}));
      }
      return owned.prepare_continuation({message, binding, continuation_request_ref: retained.requestRef}, ticket, loadSources, selected_context,assert_current);
    },
    inspect: owned.inspect,
    observeThread: owned.observeThread,
    retainedThreadRefs: owned.retainedThreadRefs,
    observeInterpretation: owned.observeInterpretation,
  };
}

export function addObjectiveContext(message, objective) {
  if (!objective?.resolution) return message;
  const r = objective.resolution;
  return freezeResult({...message, params: {...message.params, additionalContext: {...message.params.additionalContext,
    [OBJECTIVE_CONTEXT_KEY]: {kind: "application", value: canonicalJson({schema_version: objective.requirement_continuity ? "are.codex-objective-fragment/v2" : "are.codex-objective-fragment/v1",
      active_objective: r.next_state.active_objective, state_digest: r.next_state.state_digest, resolution_digest: r.resolution_digest,
      transition: r.transition, classification_basis: r.classification_basis, completion_criteria_posture: r.completion_criteria_posture,
      ...(objective.requirement_continuity ? {requirement_snapshot: getRequirementContinuitySnapshots(objective.requirement_continuity).find(s => s.objective_id === r.next_state.active_objective.objective_id),
        requirement_continuity_digest: objective.requirement_continuity.continuity_digest} : {}),
      authority_effect: "none"})}}}});
}
