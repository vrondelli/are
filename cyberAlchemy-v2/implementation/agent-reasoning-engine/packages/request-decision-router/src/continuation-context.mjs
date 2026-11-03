import {canonicalJson, canonicalizeJson, deepFreeze, sha256HexText} from "../../intent-route-resolver/index.mjs";
import {isVerifiedDecisionProfile} from "./verified-profile.mjs";

const digest = x => sha256HexText(canonicalJson(x));
const record = x => x !== null && typeof x === "object" && !Array.isArray(x);
const text = x => typeof x === "string" && x.trim().length > 0 && x.length <= 65536;
const exact = (x, keys) => record(x) && canonicalJson(Object.keys(x).sort()) === canonicalJson([...keys].sort());
const list = x => Array.isArray(x) && x.length <= 128 && x.every(text) && new Set(x).size === x.length;
const scopeKeys = ["objective_kind", "requested_effects", "target_refs", "constraints"];
const actionKeys = ["objective_id", "action_id", "description", "scope", "authorization_ref"];
const handoffKeys = ["schema_version", "session_id", "issued_request_id", "source_request", "source_receipt", "next_action", "decision_profile_digest", "handoff_digest", "authority_effect"];
const equalList = (a, b) => canonicalJson([...a].sort()) === canonicalJson([...b].sort());
const validScope = s => exact(s, scopeKeys) && text(s.objective_kind) && scopeKeys.slice(1).every(k => list(s[k]));
const validAction = a => exact(a, actionKeys) && actionKeys.filter(k => k !== "scope").every(k => text(a[k])) && validScope(a.scope);
const within = (s, parent) => s.objective_kind === parent.objective_kind
  && s.requested_effects.every(e => parent.requested_effects.includes(e))
  && s.target_refs.every(t => parent.target_refs.includes(t))
  && (parent.target_refs.length === 0 || s.target_refs.length > 0)
  && equalList(s.constraints, parent.constraints);

// Deterministic integrity projection, not routing, meaning assessment or
// current-profile authority. Recovery can check its retained association
// without reclassifying the reply or inventing a new owner/profile decision.
export function projectContinuationBinding(input) {
  const c = input?.continuation_context, h = c?.handoff, a = c?.semantic_assessment;
  if (!text(input?.session_id) || !text(input?.request_id) || typeof input?.raw_request !== 'string'
    || !exact(c, ['handoff','host_state','semantic_assessment']) || !exact(h, handoffKeys)
    || h.schema_version !== 'are.cli-continuation-handoff/v1' || h.authority_effect !== 'none'
    || !validAction(h.next_action) || h.session_id !== input.session_id
    || !exact(a, ['schema_version','session_id','reply_request_id','reply_sha256','handoff_digest','decision','scope_changed','assessment_source'])
    || a.schema_version !== 'are.semantic-continuation-assessment/v1' || a.decision !== 'continue' || a.scope_changed !== false
    || !['caller-semantic','provider-semantic'].includes(a.assessment_source)
    || a.session_id !== input.session_id || a.reply_request_id !== input.request_id
    || a.reply_sha256 !== sha256HexText(input.raw_request) || a.handoff_digest !== h.handoff_digest)
    throw Error('cli.continuation-binding-material-invalid');
  const {handoff_digest, ...handoffMaterial} = h;
  if (digest(handoffMaterial) !== handoff_digest) throw Error('cli.continuation-binding-material-invalid');
  const material = {schema_version: 'are.cli-continuation-binding/v1', session_id: input.session_id,
    reply_request_id: input.request_id, handoff_digest, scope_digest: digest(h.next_action.scope),
    objective_id: h.next_action.objective_id, action_id: h.next_action.action_id,
    authorization_ref: h.next_action.authorization_ref, assessment_digest: digest(a), authority_effect: 'none'};
  return deepFreeze(canonicalizeJson({...material, binding_digest: digest(material)}));
}

// Structural/scope preflight only. It neither asserts completion nor selects,
// issues or authorizes an action; terminal evaluation still owns those checks.
export function validateContinuationPlanScope({handoff, plan, route_id}) {
  const option = plan?.options?.[0], action = plan?.next_action;
  if (!exact(plan, ['options','next_action']) || !Array.isArray(plan.options) || plan.options.length !== 1
    || !exact(option, ['option_id','route_id','effect_classes','reversible','owner_gate_ref'])
    || !text(option.option_id) || option.option_id.length > 256 || option.route_id !== route_id
    || typeof option.reversible !== 'boolean' || option.owner_gate_ref !== null && (!text(option.owner_gate_ref) || option.owner_gate_ref.length > 256)
    || !list(option.effect_classes) || option.effect_classes.length === 0 || !validAction(action) || action.objective_id.length > 256 || action.action_id.length > 256
    || action.action_id !== option.option_id || !equalList(option.effect_classes, action.scope.requested_effects)
    || !validAction(handoff?.next_action) || !within(action.scope, handoff.next_action.scope)
    || action.objective_id !== handoff.next_action.objective_id
    || action.authorization_ref !== handoff.next_action.authorization_ref) throw Error('cli.continuation-plan-scope-invalid');
  return deepFreeze({status: 'PASS', authority_effect: 'none'});
}

// A portable host-owned record, not an approval, durable session or authority.
// The caller owns active/consumed state and judges meaning; no lexical fallback.
export function createContinuationHandoff({session_id, request_id, request, receipt, next_action, route, decision}, profile) {
  if (!isVerifiedDecisionProfile(profile) || route.kind !== "direct" || !validAction(next_action)) throw Error("cli.handoff-invalid");
  const prior = route.continuation_resolution;
  const parent = prior?.scope ?? route.approval_resolution?.scope ?? {
    objective_kind: request.objective_kind, requested_effects: request.requested_effects ?? [],
    target_refs: request.target_refs ?? [], constraints: request.constraints ?? [],
  };
  if (!prior && !route.approval_resolution && request.field_postures?.objective_kind !== "explicit") throw Error("cli.handoff-explicit-anchor-required");
  const selected = decision.options.find(o => o.option_id === decision.selected_option_id);
  if (!selected || selected.posture !== "admissible" || next_action.action_id !== selected.option_id
    || selected.route_id !== route.selected.route_id || !equalList(selected.effect_classes, next_action.scope.requested_effects)) throw Error("cli.handoff-selected-action-required");
  if (!validScope(parent) || !within(next_action.scope, parent)) throw Error("cli.handoff-outside-existing-scope");
  if (prior && (next_action.objective_id !== request.continuation_context.handoff.next_action.objective_id
    || next_action.authorization_ref !== request.continuation_context.handoff.next_action.authorization_ref)) throw Error("cli.handoff-objective-or-authorization-changed");
  const anchor = prior ? request.continuation_context.handoff : {source_request: request, source_receipt: receipt};
  const material = {schema_version: "are.cli-continuation-handoff/v1", session_id, issued_request_id: request_id,
    source_request: anchor.source_request, source_receipt: anchor.source_receipt,
    next_action, decision_profile_digest: profile.profile_digest, authority_effect: "none"};
  if (Buffer.byteLength(canonicalJson(material)) > 262144) throw Error("cli.handoff-too-large");
  return deepFreeze(canonicalizeJson({...material, handoff_digest: digest(material)}));
}

export function resolveContinuationContext(input, profile, routeSource) {
  const stop = (kind, reason) => deepFreeze({kind, accepted: false, reason_codes: [reason], scope: null, binding: null, authority_effect: "none"});
  if (!isVerifiedDecisionProfile(profile)) return stop("block", "continuation-context.profile-unverified");
  const c = input.continuation_context;
  if (!exact(c, ["handoff", "host_state", "semantic_assessment"])) return stop("block", "continuation-context.invalid");
  const h = c.handoff;
  if (!exact(h, handoffKeys) || h.schema_version !== "are.cli-continuation-handoff/v1" || h.authority_effect !== "none"
    || !validAction(h.next_action) || !text(h.issued_request_id)
    || Buffer.byteLength(canonicalJson(h)) > 262144) return stop("block", "continuation-context.handoff-invalid");
  const {handoff_digest, ...material} = h;
  if (digest(material) !== handoff_digest) return stop("block", "continuation-context.handoff-drift");
  if (h.session_id !== input.session_id || h.source_receipt?.session_id !== input.session_id) return stop("block", "continuation-context.session-mismatch");
  if (input.request_id === h.issued_request_id || input.request_id === h.source_receipt?.request_id) return stop("block", "continuation-context.successor-required");
  if (h.decision_profile_digest !== profile.profile_digest) return stop("block", "continuation-context.profile-drift");
  const source = h.source_request;
  if (!record(source) || source.continuation_context || !text(source.raw_request)) return stop("block", "continuation-context.anchor-invalid");
  const routed = routeSource({schema_version: "are.request-context/v1", ...source,
    request_id: h.source_receipt.request_id, session_id: input.session_id});
  const anchorScope = routed.approval_resolution?.scope ?? {objective_kind: source.objective_kind,
    requested_effects: source.requested_effects ?? [], target_refs: source.target_refs ?? [], constraints: source.constraints ?? []};
  if (routed.kind !== "direct" || !routed.approval_resolution && source.field_postures?.objective_kind !== "explicit"
    || !validScope(anchorScope) || !within(h.next_action.scope, anchorScope)) return stop("block", "continuation-context.anchor-scope-invalid");
  const receiptMaterial = {schema_version: "are.cli-route-receipt/v1", session_id: input.session_id,
    request_id: h.source_receipt.request_id, request_digest: digest(source), decision_profile_digest: profile.profile_digest,
    route_decision_digest: routed.decision_digest, authority_effect: "none"};
  if (canonicalJson({...receiptMaterial, receipt_digest: digest(receiptMaterial)}) !== canonicalJson(h.source_receipt)) return stop("block", "continuation-context.anchor-receipt-mismatch");
  const state = c.host_state;
  if (!exact(state, ["session_id", "status", "active_handoff_digests"]) || state.session_id !== input.session_id || !list(state.active_handoff_digests)) return stop("block", "continuation-context.host-state-invalid");
  if (state.status !== "active") return stop("block", "continuation-context.inactive");
  if (state.active_handoff_digests.length !== 1) return stop("gate", "continuation-context.single-active-action-required");
  if (state.active_handoff_digests[0] !== handoff_digest) return stop("block", "continuation-context.replaced-handoff");
  const a = c.semantic_assessment;
  if (!exact(a, ["schema_version", "session_id", "reply_request_id", "reply_sha256", "handoff_digest", "decision", "scope_changed", "assessment_source"])
    || a.schema_version !== "are.semantic-continuation-assessment/v1"
    || !["continue", "stop", "change", "uncertain", "unrelated"].includes(a.decision)
    || typeof a.scope_changed !== "boolean" || !["caller-semantic", "provider-semantic"].includes(a.assessment_source)) return stop("block", "continuation-context.assessment-invalid");
  if (a.session_id !== input.session_id || a.reply_request_id !== input.request_id
    || a.reply_sha256 !== sha256HexText(input.raw_request) || a.handoff_digest !== handoff_digest) return stop("block", "continuation-context.assessment-binding-mismatch");
  if (a.scope_changed || a.decision === "change") return stop("gate", "continuation-context.scope-change-requires-routing");
  if (a.decision === "stop") return stop("block", "continuation-context.stopped");
  if (a.decision !== "continue") return stop("gate", "continuation-context.meaning-unresolved");
  const scope = h.next_action.scope;
  if (input.objective_kind && input.objective_kind !== scope.objective_kind) return stop("block", "continuation-context.reply-objective-outside-scope");
  for (const k of scopeKeys.slice(1)) if (input[k]?.length && !equalList(input[k], scope[k])) return stop("block", `continuation-context.reply-${k}-outside-scope`);
  const binding = projectContinuationBinding(input);
  return deepFreeze(canonicalizeJson({kind: "direct", accepted: true, reason_codes: ["continuation-context.bound-existing-objective"],
    scope, binding, authority_effect: "none"}));
}
