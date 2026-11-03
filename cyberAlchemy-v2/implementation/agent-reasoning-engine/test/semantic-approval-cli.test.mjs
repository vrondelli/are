import assert from "node:assert/strict";
import test from "node:test";
import {createHash} from "node:crypto";
import {decide} from "../src/decision-cli.mjs";
import {assessSemanticApproval} from "../packages/request-decision-router/index.mjs";
const sha = text => createHash("sha256").update(text).digest("hex");
const scope = {objective_kind: "implement", requested_effects: ["implementation", "persistent-mutation"],
  target_refs: ["G02 r2 cold archive recovery package"], constraints: ["No deletion; preserve original archive and receipts"]};
function fixture(reply = "yes", decision = "approve", changed = false) {
  const seed = {schema_version: "are.cli-request/v1", session_id: "approval-session-A", request_id: "prepare-question",
    request: {raw_request: "so what next?"}, proposal: {proposal_id: "g02-r2-recovery-only", question: "Shall I prepare the G02 r2 deduplicated recovery package, with no deletion?", scope}};
  const proposed = decide("propose", seed);
  assert.equal(proposed.kind, "gate");
  const pending = structuredClone(proposed.result.pending_proposal);
  return {schema_version: "are.cli-request/v1", session_id: seed.session_id, request_id: "reply-yes", request: {
    raw_request: reply, field_postures: {request_id: "inferred", raw_request: "explicit", objective_kind: "absent", requested_effects: "absent", target_refs: "absent", constraints: "absent", evidence_refs: "absent"},
    approval_context: {pending_proposal: pending,
      host_state: {session_id: seed.session_id, status: "pending", active_proposal_digests: [pending.proposal_digest]},
      semantic_assessment: {schema_version: "are.semantic-approval-assessment/v1", session_id: seed.session_id,
        reply_request_id: "reply-yes", reply_sha256: sha(reply), proposal_digest: pending.proposal_digest,
        decision, scope_changed: changed, assessment_source: "caller-semantic"}}}};
}

for (const reply of ["yes", "A", "go ahead", "sim, pode preparar", "Sí, adelante", "That sounds good—keep the original untouched", "同意", "👍"]) {
  test(`semantic scoped confirmation needs no implementation keyword: ${reply}`, () => {
    const input = fixture(reply);
    const routed = decide("route", input);
    assert.equal(routed.kind, "direct");
    assert.equal(routed.route_contract.route_id, "CA2-ROUTE-IMPLEMENT");
    assert.equal(routed.result.approval_resolution.binding.reply_sha256, sha(reply));
    assert.equal(input.request.raw_request, reply);
    assert.equal(input.request.field_postures.objective_kind, "absent");
    assert.ok(routed.result.evaluated_routes.find(r => r.route_id === "CA2-ROUTE-IMPLEMENT").reason_codes.includes("route.confirmed-proposal-objective-match"));
  });
}

test("semantic confirmation survives real context preflight without rewriting reply or postures", () => {
  const input = fixture(); const route = decide("route", input);
  const context = decide("context", {...input, previous_receipt: route.receipt});
  assert.equal(context.kind, "direct", JSON.stringify(context));
  assert.deepEqual(context.result.directive.selected_route_or_candidates, ["CA2-ROUTE-IMPLEMENT"]);
  assert.equal(context.result.caller_field_postures.objective_kind, "absent");
  assert.equal(input.request.raw_request, "yes");
});

for (const [reply, decision, changed, kind] of [["no", "decline", false, "block"], ["maybe", "uncertain", false, "gate"],
  ["yes but delete originals", "modify", true, "gate"], ["what is the weather?", "unrelated", false, "gate"]]) {
  test(`semantic ${decision} never grants scope: ${reply}`, () => {
    assert.equal(decide("route", fixture(reply, decision, changed)).kind, kind);
  });
}

test("a bare yes with no pending binding still does not invent intent", () => {
  const input = fixture(); delete input.request.approval_context;
  assert.equal(decide("route", input).kind, "block");
});

test("scope, session, reply, profile, active-state and pending-record drift fail closed", () => {
  const cases = [
    x => x.session_id = "another-session",
    x => x.request.raw_request = "yes but delete the original",
    x => x.request.approval_context.semantic_assessment.reply_request_id = "other-reply",
    x => x.request.approval_context.pending_proposal.question += " changed",
    x => x.request.approval_context.pending_proposal.scope.target_refs.push("other archive"),
    x => x.request.approval_context.pending_proposal.decision_profile_digest = "0".repeat(64),
    x => x.request.approval_context.host_state.status = "consumed",
    x => x.request.approval_context.host_state.active_proposal_digests = ["other proposal"],
    x => x.request.approval_context.semantic_assessment.extra = "bypass",
    x => x.request.approval_context.pending_proposal.extra = "bypass",
    x => x.request.approval_context.host_state.extra = "bypass",
    x => x.request.requested_effects = ["destructive"],
    x => x.request.target_refs = ["different archive"],
    x => x.request.constraints = ["deletion allowed"],
    x => x.request.objective_kind = "publish",
  ];
  for (const change of cases) { const input = fixture(); change(input); assert.equal(decide("route", input).kind, "block"); }
});

test("multiple or missing live proposals require clarification", () => {
  for (const digests of [[], ["one", "two"]]) {
    const input = fixture(); input.request.approval_context.host_state.active_proposal_digests = digests;
    assert.equal(decide("route", input).kind, "gate");
  }
});

test("confirmed no-deletion preparation cannot authorize destructive effects or different targets", () => {
  const input = fixture(); const route = decide("route", input);
  const metadata = {effect_classes: ["persistent-mutation"], reversible: true, owner_gate_ref: "Owner of the exact implementation scope"};
  const proposal = {approval_scope_digest: route.result.approval_resolution.binding.scope_digest, target_refs: scope.target_refs, operation: "prepare-recovery-only"};
  const assess = (p = proposal, m = metadata) => decide("effect", {...input, previous_receipt: route.receipt,
    effect: {method: "item/fileChange/requestApproval", item_id: "archive-prepare", proposal: p, metadata: m}});
  assert.equal(assess().kind, "gate"); // Existing protected/owner gates retained.
  assert.equal(assess(proposal, {...metadata, effect_classes: ["destructive"]}).kind, "block");
  assert.equal(assess({...proposal, target_refs: ["other archive"]}).kind, "block");
  assert.equal(assess({...proposal, approval_scope_digest: "other"}).kind, "block");
  assert.equal(assess({operation: "unbound write"}).kind, "block");
});

test("optional semantic provider receives meaning context, not keyword authorization rules", async () => {
  const input = fixture("please proceed with only the first package");
  let calls = 0;
  const assessed = await assessSemanticApproval({session_id: input.session_id, request_id: input.request_id,
    raw_request: input.request.raw_request, pending_proposal: input.request.approval_context.pending_proposal}, async value => {
    calls++; assert.equal(value.reply, input.request.raw_request); assert.deepEqual(value.scope, scope);
    return {decision: "approve", scope_changed: false};
  });
  assert.equal(calls, 1);
  input.request.approval_context.semantic_assessment = assessed;
  assert.equal(decide("route", input).kind, "direct");
  await assert.rejects(assessSemanticApproval({}, null), /provider-required/);
});

test("propose is non-authorizing and cannot declare effects outside the selected route", () => {
  const input = {schema_version: "are.cli-request/v1", session_id: "proposal", request_id: "candidate",
    request: {raw_request: "what next"}, proposal: {proposal_id: "no-wide-delete", question: "May I prepare it?", scope: {...scope, requested_effects: ["destructive"]}}};
  const result = decide("propose", input);
  assert.equal(result.kind, "block");
  assert.equal(result.authority_effect, "none");
});
