import assert from "node:assert/strict";
import test from "node:test";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {decide} from "../src/decision-cli.mjs";
import {digestValue} from "../packages/codex-app-server-wrapper/src/canonical.mjs";

const sha = s => createHash("sha256").update(s).digest("hex");
const cli = new URL("../bin/are.mjs", import.meta.url).pathname;
const scope = {objective_kind: "implement", requested_effects: ["implementation", "persistent-mutation"],
  target_refs: ["bounded-prototype", "bounded-tests"], constraints: ["Offline only; no deletion or provider calls"]};
const nextScope = {...scope, target_refs: ["bounded-tests"]};
const postures = objective_kind => ({request_id: "inferred", raw_request: "explicit", objective_kind,
  requested_effects: "inferred", target_refs: "inferred", constraints: "inferred", evidence_refs: "absent"});
function run(operation, input) {
  const p = spawnSync(process.execPath, [cli, "decide", operation], {input: JSON.stringify(input), encoding: "utf8", timeout: 30000});
  assert.equal(p.error, undefined);
  const output = JSON.parse(p.stdout);
  assert.equal(p.status, output.kind === "gate" ? 3 : output.kind === "block" ? 2 : 0);
  return output;
}
function seed() {
  return {schema_version: "are.cli-request/v1", session_id: "continuation-session", request_id: "implement-objective",
    request: {raw_request: "Implement the bounded prototype and tests", ...scope, field_postures: postures("explicit")}};
}
function completion(input, route, action = "test-prototype", actionScope = nextScope) {
  return {...input, previous_receipt: route.receipt, continuation: {
    completion: {completion_id: `done-${input.request_id}`, status: "completed", continuation_required: true, evidence_refs: ["offline-fixture"]},
    options: [{option_id: action, route_id: "CA2-ROUTE-IMPLEMENT", effect_classes: scope.requested_effects,
      reversible: true, owner_gate_ref: "Owner of the exact implementation scope"}],
    next_action: {objective_id: "bounded-objective", action_id: action, description: "Test the bounded prototype",
      scope: actionScope, authorization_ref: "user-request:implement-objective"}}};
}
function fixture(reply = "do next", executor = decide) {
  const input = seed(); const route = executor("route", input);
  const continued = executor("continue", completion(input, route));
  assert.equal(continued.kind, "gate"); // existing consequential check is unchanged
  assert.ok(continued.result.handoff, JSON.stringify(continued));
  const handoff = structuredClone(continued.result.handoff);
  return {schema_version: input.schema_version, session_id: input.session_id, request_id: "continue-next",
    request: {raw_request: reply, objective_kind: "implement", field_postures: postures("inferred"),
      continuation_context: {handoff,
        host_state: {session_id: input.session_id, status: "active", active_handoff_digests: [handoff.handoff_digest]},
        semantic_assessment: {schema_version: "are.semantic-continuation-assessment/v1", session_id: input.session_id,
          reply_request_id: "continue-next", reply_sha256: sha(reply), handoff_digest: handoff.handoff_digest,
          decision: "continue", scope_changed: false, assessment_source: "caller-semantic"}}}};
}
const reseal = h => {const {handoff_digest, ...m} = h; h.handoff_digest = digestValue(m);};

for (const reply of ["do next", "continue", "sim, continue", "继续", "  do next\n"]) {
  test(`bound continuation preserves reply and inferred posture: ${JSON.stringify(reply)}`, () => {
    const input = fixture(reply); const original = structuredClone(input);
    const route = decide("route", input);
    assert.equal(route.kind, "direct", JSON.stringify(route));
    assert.equal(route.route_contract.route_id, "CA2-ROUTE-IMPLEMENT");
    assert.equal(route.result.continuation_resolution.binding.objective_id, "bounded-objective");
    assert.equal(route.result.evaluated_routes.find(x => x.route_id === "CA2-ROUTE-IMPLEMENT").objective_posture, "bound-continuation");
    const context = decide("context", {...input, previous_receipt: route.receipt});
    assert.equal(context.kind, "direct", JSON.stringify(context));
    assert.equal(context.result.caller_field_postures.objective_kind, "inferred");
    assert.deepEqual(input, original);
  });
}

test("real CLI restart round trips host-carried JSON without a session store", () => {
  const input = JSON.parse(JSON.stringify(fixture("do next", run)));
  const route = run("route", input);
  assert.equal(route.kind, "direct");
  assert.equal(run("context", {...input, previous_receipt: route.receipt}).kind, "direct");
});

test('packed context preserves a real handoff and cannot alter its continuation scope', () => {
  const input = fixture('continue'), route = decide('route', input);
  const context = decide('context', {...input, previous_receipt: route.receipt,
    context_delivery: {schema_version: 'are.cli-context-delivery-request/v1', representation: 'owner-lossless/v1', consumer: 'are-cli-context/v1'}});
  assert.equal(context.kind, 'direct');
  assert.equal(context.result.context_envelope.schema_version, 'are.context-envelope/v2');
  assert.deepEqual(decide('route', input).result.continuation_resolution.scope, nextScope);
  const widened = structuredClone(input); widened.request.target_refs = ['unapproved-target'];
  assert.equal(decide('context', {...widened, previous_receipt: route.receipt,
    context_delivery: {schema_version: 'are.cli-context-delivery-request/v1', representation: 'owner-lossless/v1', consumer: 'are-cli-context/v1'}}).kind, 'block');
});

test("unbound next does not make an inferred objective selecting", () => {
  const input = fixture(); delete input.request.continuation_context;
  assert.equal(decide("route", input).kind, "block");
});

test("stop, ambiguity and scope changes are not ordinary continuation", () => {
  for (const [decision, scope_changed, expected] of [["stop", false, "block"], ["uncertain", false, "gate"],
    ["unrelated", false, "gate"], ["change", true, "gate"], ["continue", true, "gate"]]) {
    const input = fixture(); Object.assign(input.request.continuation_context.semantic_assessment, {decision, scope_changed});
    assert.equal(decide("route", input).kind, expected);
  }
  for (const digests of [[], ["one", "two"]]) {
    const input = fixture(); input.request.continuation_context.host_state.active_handoff_digests = digests;
    assert.equal(decide("route", input).kind, "gate");
  }
});

test("drift, replacement, cross-session, scope escalation and conflicting binding fail closed", () => {
  const cases = [
    x => x.session_id = "other",
    x => x.request_id = "implement-objective",
    x => x.request.raw_request = "delete originals",
    x => x.request.objective_kind = "publish",
    x => x.request.target_refs = ["other archive"],
    x => x.request.requested_effects = ["destructive"],
    x => x.request.constraints = ["provider calls allowed"],
    x => x.request.approval_context = {},
    x => x.request.continuation_context.host_state.status = "consumed",
    x => x.request.continuation_context.host_state.active_handoff_digests = ["replaced"],
    x => x.request.continuation_context.semantic_assessment.reply_request_id = "other",
    x => x.request.continuation_context.semantic_assessment.extra = true,
    x => x.request.continuation_context.handoff.next_action.description += " drift",
    x => {const h = x.request.continuation_context.handoff; h.decision_profile_digest = "0".repeat(64); reseal(h);},
    x => {const h = x.request.continuation_context.handoff; h.source_receipt.route_decision_digest = "other"; reseal(h);},
    x => {const h = x.request.continuation_context.handoff; h.next_action.scope.requested_effects.push("destructive"); reseal(h);},
    x => {const h = x.request.continuation_context.handoff; h.next_action.scope.constraints = []; reseal(h);},
    x => {const h = x.request.continuation_context.handoff; h.next_action.scope.target_refs = ["other"]; reseal(h);},
    x => {const h = x.request.continuation_context.handoff; h.source_request.field_postures.objective_kind = "inferred"; reseal(h);},
    x => {const h = x.request.continuation_context.handoff; h.source_request.continuation_context = {}; reseal(h);},
  ];
  for (const change of cases) {
    const input = fixture(); change(input);
    // Resealed cases reach source/scope validation rather than stopping only
    // because the host still points at the previous digest.
    const c = input.request.continuation_context;
    if (change.toString().includes("reseal(h)")) {
      c.host_state.active_handoff_digests = [c.handoff.handoff_digest];
      c.semantic_assessment.handoff_digest = c.handoff.handoff_digest;
    }
    assert.equal(decide("route", input).kind, "block", change.toString());
  }
});

test("handoff projection cannot widen scope or choose a different option", () => {
  for (const change of [
    x => x.continuation.next_action.scope.requested_effects = ["destructive"],
    x => x.continuation.next_action.scope.constraints = [],
    x => x.continuation.next_action.scope.target_refs = ["outside"],
    x => x.continuation.next_action.action_id = "other-action",
  ]) {
    const input = seed(); const route = decide("route", input); const end = structuredClone(completion(input, route)); change(end);
    assert.equal(decide("continue", end).kind, "block");
  }
});

test("multiple options or failed completion emit no actionable handoff", () => {
  const input = seed(); const route = decide("route", input); const end = completion(input, route);
  end.continuation.options.push({...end.continuation.options[0], option_id: "another"});
  const multi = decide("continue", end); assert.equal(multi.kind, "gate"); assert.equal(multi.result.handoff, undefined);
  end.continuation.options.pop(); end.continuation.completion.status = "failed";
  const failed = decide("continue", end); assert.equal(failed.kind, "block"); assert.equal(failed.result.handoff, undefined);
});

test("effect stays within next-action scope and keeps existing owner gate", () => {
  const input = fixture(); const route = decide("route", input);
  const bound = route.result.continuation_resolution.binding.scope_digest;
  const effect = {method: "item/fileChange/requestApproval", item_id: "change-fixture",
    proposal: {continuation_scope_digest: bound, target_refs: ["bounded-tests"]},
    metadata: {effect_classes: ["implementation"], reversible: true, owner_gate_ref: "Owner of the exact implementation scope"}};
  const output = decide("effect", {...input, previous_receipt: route.receipt, effect});
  assert.equal(output.kind, "gate"); assert.equal(output.authority_effect, "none");
  for (const change of [x => x.proposal.target_refs = ["bounded-prototype"], x => x.metadata.effect_classes = ["destructive"],
    x => delete x.proposal.continuation_scope_digest]) {
    const altered = structuredClone(effect); change(altered);
    assert.equal(decide("effect", {...input, previous_receipt: route.receipt, effect: altered}).kind, "block");
  }
});

test("repeated continuations retain one anchor without growing history or changing objective", () => {
  const input = fixture(); const route = decide("route", input);
  const end = completion(input, route, "test-again");
  const result = decide("continue", end); assert.ok(result.result.handoff, JSON.stringify(result));
  assert.deepEqual(result.result.handoff.source_request, input.request.continuation_context.handoff.source_request);
  assert.equal(result.result.handoff.source_request.continuation_context, undefined);
  for (const field of ["objective_id", "authorization_ref"]) {
    const changed = structuredClone(end); changed.continuation.next_action[field] = "different";
    assert.equal(decide("continue", changed).kind, "block");
  }
});

test("a semantically approved anchor can continue without another approval", () => {
  const first = seed(); first.request = {raw_request: "what next?"};
  const prepared = decide("propose", {...first, proposal: {proposal_id: "bounded-proposal",
    question: "Implement the bounded prototype and tests?", scope}});
  const p = prepared.result.pending_proposal;
  const approved = {...first, request_id: "approved-anchor", request: {raw_request: "yes",
    field_postures: postures("absent"), approval_context: {pending_proposal: p,
      host_state: {session_id: first.session_id, status: "pending", active_proposal_digests: [p.proposal_digest]},
      semantic_assessment: {schema_version: "are.semantic-approval-assessment/v1", session_id: first.session_id,
        reply_request_id: "approved-anchor", reply_sha256: sha("yes"), proposal_digest: p.proposal_digest,
        decision: "approve", scope_changed: false, assessment_source: "caller-semantic"}}}};
  const route = decide("route", approved); assert.equal(route.kind, "direct");
  const end = decide("continue", completion(approved, route));
  assert.ok(end.result.handoff, JSON.stringify(end));
  const input = fixture(); const c = input.request.continuation_context;
  c.handoff = end.result.handoff;
  c.host_state.active_handoff_digests = [c.handoff.handoff_digest];
  c.semantic_assessment.handoff_digest = c.handoff.handoff_digest;
  assert.equal(decide("route", input).kind, "direct");
  assert.equal(decide("context", {...input, previous_receipt: decide("route", input).receipt}).kind, "direct");
});

test("closed nested records and oversized handoffs fail before continuation", () => {
  for (const change of [
    x => x.request.continuation_context.extra = true,
    x => x.request.continuation_context.host_state.extra = true,
    x => x.request.continuation_context.handoff.next_action.scope.extra = true,
    x => x.request.continuation_context.handoff.next_action.extra = true,
    x => x.request.continuation_context.handoff.source_request.raw_request = "x".repeat(262144),
  ]) {
    const input = fixture(); change(input); assert.equal(decide("route", input).kind, "block");
  }
});
