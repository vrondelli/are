import assert from "node:assert/strict";
import test from "node:test";
import {createHash} from "node:crypto";
import {resolve} from "node:path";
import {decide} from "../../../src/decision-cli.mjs";
import {loadRepositoryProfile, createReasoningStateLedger} from "../index.mjs";
import {createOwnedObjectiveLifecycle} from "../src/objective-session-lifecycle.mjs";
import {createCodexObjectiveLifecycle} from "../src/objective-lifecycle.mjs";
import {evaluateOwnedRequestPreflight, evaluateTurnPreflight} from "../src/preflight.mjs";
import {REQUEST_CONTEXT_KEY} from "../src/request-context.mjs";
import {semanticModulePort} from "./semantic-module-fixture.mjs";

const root = resolve(import.meta.dirname, "..");
const loaded = loadRepositoryProfile(resolve(root, "profiles/repository-v1.json"), resolve(root, "../../../../.."));
assert.equal(loaded.ok, true, loaded.reason_codes?.join(","));
const sources = {decision_profile: loaded.decision_profile, definition_catalog: loaded.definition_catalog,
  ontology_snapshot: loaded.ontology_snapshot, context: loaded.value.context, instructions: loaded.instructions,
  supplemental_context_items: loaded.supplemental_context_items, current_sources: loaded.source_snapshot,
  projection_policy: loaded.value.context_projection};
const scope = {objective_kind: "research", requested_effects: ["draft"], target_refs: ["bounded-tests"], constraints: []};
const description = "Research context management approaches.";
const session = "continuation-session";
const postures = {request_id: "inferred", raw_request: "explicit", objective_kind: "explicit",
  requested_effects: "inferred", target_refs: "inferred", constraints: "absent", evidence_refs: "absent"};
const sha = text => createHash("sha256").update(text).digest("hex");
const owned = (id, text) => ({consumer_ref: "dsh:host", scope_ref: "conversation-a", thread_ref: "backend-thread:a",
  request_ref: id, request: text});
const start = (id, text) => ({id, method: "turn/start", params: {threadId: "backend-thread:a", input: [{type: "text", text}]}});

// A real CLI-emitted handoff and real lifecycle resolution, never a fabricated
// portable receipt or bypass of the owner's objective-resolution verifier.
async function fixture(kind, reply = "do next", hint = false) {
  const seed = {schema_version: "are.cli-request/v1", session_id: session, request_id: "anchor",
    request: {raw_request: description, ...scope, field_postures: postures}};
  const route = decide("route", seed);
  assert.equal(route.kind, "direct");
  const end = decide("continue", {...seed, previous_receipt: route.receipt, continuation: {
    completion: {completion_id: "completed", status: "completed", continuation_required: true, evidence_refs: ["offline-fixture"]},
    options: [{option_id: "next", route_id: "CA2-ROUTE-RESEARCH", effect_classes: ["draft"], reversible: true}],
    next_action: {objective_id: "research-objective", action_id: "next", description: "Review research evidence",
      scope, authorization_ref: "user-request:anchor"}}});
  assert.ok(end.result.handoff, JSON.stringify(end));
  const handoff = structuredClone(end.result.handoff);
  const context = {handoff, host_state: {session_id: session, status: "active", active_handoff_digests: [handoff.handoff_digest]},
    semantic_assessment: {schema_version: "are.semantic-continuation-assessment/v1", session_id: session,
      reply_request_id: "reply", reply_sha256: sha(reply), handoff_digest: handoff.handoff_digest,
      decision: "continue", scope_changed: false, assessment_source: "caller-semantic"}};
  const binding = {lane: "interaction-bound", consumer_ref: "dsh:host", purpose: "repository-request",
    source_epoch: "fixture-source", session_id: session, request_id: "reply", continuation_context: context};
  const options = {ledger: createReasoningStateLedger(), configuration: {enabled: true}, module_port: semanticModulePort()};
  let input;
  if (kind === "native") {
    const lifecycle = createOwnedObjectiveLifecycle(options);
    assert.equal((await lifecycle.prepare(owned("anchor", description))).ok, true);
    const request = owned("reply", reply);
    const prepared = await lifecycle.prepare(request);
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    input = {...sources, owned_request: request, turn_binding: binding, objective_resolution: prepared.resolution};
  } else {
    const lifecycle = createCodexObjectiveLifecycle({profile_id: "continuation-fixture", ...options});
    assert.equal((await lifecycle.prepare(start("anchor", description), binding)).ok, true);
    const message = start("reply", reply);
    const prepared = await lifecycle.prepare(message, binding);
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    if (hint) {
      delete binding.continuation_context;
      message.params.additionalContext = {[REQUEST_CONTEXT_KEY]: {kind: "application", value: JSON.stringify({
        schema_version: "are.request-context-hint/v1", raw_request: reply, continuation_context: context})}};
    }
    input = {...sources, message, turn_binding: binding, objective_resolution: prepared.resolution};
  }
  return {input, context, evaluate: () => (kind === "native" ? evaluateOwnedRequestPreflight : evaluateTurnPreflight)(input,
    {module_port: semanticModulePort()})};
}

for (const kind of ["native", "codex"]) {
  for (const reply of ["do next", "  do next\n"]) test(`${kind} composes a bound handoff with verified objective history and exact reply ${JSON.stringify(reply)}`, async () => {
    const f = await fixture(kind, reply);
    const before = structuredClone(f.input);
    const result = f.evaluate();
    assert.equal(result.action, kind === "native" ? "prepared" : "forward", JSON.stringify(result.directive));
    assert.equal(result.request_context.raw_request, reply);
    assert.equal(result.request_context.session_id, session);
    assert.deepEqual(result.request_context.continuation_context, f.context);
    assert.deepEqual(result.directive.selected_route_or_candidates, ["CA2-ROUTE-RESEARCH"]);
    assert.equal(result.composition.value.route_decision.continuation_resolution.accepted, true);
    assert.equal(result.request_context.field_postures.objective_kind, "absent");
    assert.deepEqual(f.input, before);
    if (kind === "native") assert.deepEqual(result.original_request, f.input.owned_request);
    else assert.deepEqual(result.forwarded_message.params.input, f.input.message.params.input);
  });

  for (const [name, mutate] of [
    ["stopped", f => f.context.semantic_assessment.decision = "stop"],
    ["consumed", f => f.context.host_state.status = "consumed"],
    ["foreign session", f => f.input.turn_binding.session_id = "foreign"],
    ["foreign reply", f => f.context.semantic_assessment.reply_request_id = "foreign"],
    ["changed bytes", f => f.context.semantic_assessment.reply_sha256 = sha("changed reply")],
    ["broader effects", f => f.input.turn_binding.requested_effects = ["destructive"]],
    ["broader targets", f => f.input.turn_binding.target_refs = ["outside"]],
    ["conflicting approval", f => f.input.turn_binding.approval_context = {}],
    ["null binding", f => f.input.turn_binding.continuation_context = null],
    ["false binding", f => f.input.turn_binding.continuation_context = false],
    ["bad objective receipt", f => f.input.objective_resolution = {...f.input.objective_resolution, resolution_digest: "0".repeat(64)}],
  ]) test(`${kind} rejects ${name} without parent-description fallback`, async () => {
    const f = await fixture(kind); mutate(f);
    const result = f.evaluate();
    assert.equal(result.ok === false || result.action === "block", true, JSON.stringify(result.directive));
    assert.equal(result.forwarded_message == null, true);
    assert.equal(result.original_request, undefined);
  });

  for (const invalid of [null, false]) test(`${kind} malformed binding cannot use a lexical-looking reply (${invalid})`, async () => {
    const f = await fixture(kind);
    // This ingress also permits fresh requests without objective history.
    // Verify the lexical control first, then show that an invalid supplied
    // binding cannot disappear and use that control path.
    delete f.input.objective_resolution;
    if (kind === "native") f.input.owned_request.request = description;
    else f.input.message.params.input[0].text = description;
    delete f.input.turn_binding.continuation_context;
    assert.equal(f.evaluate().action, kind === "native" ? "prepared" : "forward");
    f.input.turn_binding.continuation_context = invalid;
    const result = f.evaluate();
    assert.equal(result.action, "block");
    assert.deepEqual(result.directive.reason_codes, ["continuation-context.invalid"]);
  });

  test(`${kind} exact pending approval also survives verified objective history`, async () => {
    const f = await fixture(kind);
    delete f.input.turn_binding.continuation_context;
    const proposal = decide("propose", {schema_version: "are.cli-request/v1", session_id: session,
      request_id: "present-proposal", request: {raw_request: "Present the next bounded step"},
      proposal: {proposal_id: "bounded-research", question: "Review the bounded research evidence?", scope}});
    const pending = proposal.result.pending_proposal;
    assert.ok(pending);
    f.input.turn_binding.approval_context = {pending_proposal: pending,
      host_state: {session_id: session, status: "pending", active_proposal_digests: [pending.proposal_digest]},
      semantic_assessment: {schema_version: "are.semantic-approval-assessment/v1", session_id: session,
        reply_request_id: "reply", reply_sha256: sha("do next"), proposal_digest: pending.proposal_digest,
        decision: "approve", scope_changed: false, assessment_source: "caller-semantic"}};
    const result = f.evaluate();
    assert.equal(result.action, kind === "native" ? "prepared" : "forward", JSON.stringify(result.directive));
    assert.equal(result.request_context.raw_request, "do next");
    assert.equal(result.composition.value.route_decision.approval_resolution.accepted, true);
    assert.equal(result.composition.value.route_decision.authority_effect, "none");
  });
}

test("Codex exact hinted reply survives objective normalization", async () => {
  const f = await fixture("codex", "  do next\n", true);
  assert.equal(f.evaluate().action, "forward");
});

test("Codex rejects a hint for different transported bytes", async () => {
  const f = await fixture("codex", "do next", true);
  // Equivalent normalized objective text but different transport bytes.
  f.input.message.params.input[0].text = " do next";
  const result = f.evaluate();
  assert.equal(result.ok, false);
  assert.deepEqual(result.reason_codes, ["request.semantic-reply-input-mismatch"]);
});

test("Codex rejects conflicting host and hint handoffs", async () => {
  const f = await fixture("codex", "do next", true);
  f.input.turn_binding.continuation_context = {...f.context, host_state: {...f.context.host_state, status: "consumed"}};
  const result = f.evaluate();
  assert.equal(result.ok, false);
  assert.deepEqual(result.reason_codes, ["request.semantic-binding-conflict"]);
});
