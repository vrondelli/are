import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {randomUUID} from "node:crypto";
import {once} from "node:events";
import {mkdtempSync, rmSync} from "node:fs";
import {createServer} from "node:net";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {promisify} from "node:util";

import {projectGatewayThreadObservation, projectWrapperReasoningThreads, validLearningFeedbackObservation,
  validObjectiveContinuityObservation, validObjectiveInterpretationObservation, validPlanSourceObservation, THREAD_OBSERVATION_MAX_BYTES} from "../src/thread-observation.mjs";
import {digestValue} from "../src/canonical.mjs";
import {materializeReasoningPlanContext} from "../../reasoning-state-runtime/index.mjs";
import {projectDshPlanProgress, validDshPlanProgress} from '../src/dsh-objective-checkpoint-observation.mjs';
import {readGatewayThreadObservation} from "../src/thread-observation-client.mjs";
import {THREAD_OBSERVATION_RESPONSE_SCHEMA} from "../src/gateway.mjs";

const digest = (letter) => letter.repeat(64);
const execFileAsync = promisify(execFile);

function sourceSummary(planDigest = digest('c'), fields = {}) {
  const material = {schema_version: 'are.plan-source-observation/v1', source: 'plan-owner',
    plan_context_digest: planDigest, status: 'verified-at-read', source_count: 12,
    selection_digest: digest('e'), authority_effect: 'none', ...fields};
  return {...material, observation_digest: digestValue(material)};
}

test('plan source status verifies exact retained sources without exposing paths or changing declared progress', () => {
  const input = {thread_ref: 'private-thread', parent_plan_ref: 'private-plan', parent_plan_digest: digest('a'),
    previous_plan_context_digest: null, source_refs: [{source_ref: 'private-plan', source_digest: digest('a')}],
    feature_obligations: [{obligation_id: 'private-work', summary: 'private scope', status: 'active'}],
    active_slice_id: 'private-work', unresolved_decisions: []};
  const plan = materializeReasoningPlanContext(input, {expected_thread_ref: input.thread_ref,
    source_digests: {'private-plan': digest('a')}}).value;
  const base = {plan_contexts: [{event_kind: 'plan-context-recorded', sequence: 1, content: plan}]};
  const snapshot = {status: 'verified-at-read', selection_digest: digest('b'), source_digests: {'private-plan': digest('a')}};
  const observed = patch => projectWrapperReasoningThreads({...base, ...patch})[0];
  const verified = observed({plan_source_snapshot: snapshot});
  assert.equal(verified.plan_sources.status, 'verified-at-read');
  assert.equal(verified.plan_sources.source_count, 1);
  assert.equal(validPlanSourceObservation(verified.plan_sources, plan.plan_context_digest), true);
  assert.equal(observed({}).plan_sources.status, 'not-reported');
  for (const invalid of [null, {...snapshot, privatePath: '/private'}, {...snapshot, selection_digest: null},
    {...snapshot, source_digests: {}}, {...snapshot, source_digests: {'private-plan': digest('f')}},
    {...snapshot, source_digests: Object.fromEntries(Array.from({length: 17}, (_, i) => ['extra-' + i, digest('a')]))},
    {...snapshot, status: 'unverified-at-read', source_digests: null}]) {
    const row = observed({plan_source_snapshot: invalid});
    assert.equal(row.plan_sources.status, 'unverified-at-read');
    assert.equal(row.plan_obligation_count, verified.plan_obligation_count);
    assert.equal(row.plan_completed_count, 0);
    assert.equal(row.checkpoint_digest, null);
    assert.equal(row.phase, 'retained-state');
  }
  assert.doesNotMatch(JSON.stringify(verified.plan_sources), /private-|source_refs|source_digests|model_admitted|progress_verified/);
  const gateway = threads => projectGatewayThreadObservation({runtime_epoch_id: 'epoch:sources',
    observed_at_unix_ms: Date.now(), sessions: [{consumer_id: 'private-consumer', threads}]});
  assert.notEqual(gateway([verified]).snapshot_digest,
    gateway([observed({plan_source_snapshot: {...snapshot, status: 'unverified-at-read', source_digests: null}})]).snapshot_digest);
  for (const patch of [{status: 'completed'}, {source_count: 17}, {source_count: 0}, {selection_digest: null},
    {authority_effect: 'activated'}, {privatePrompt: 'secret'}, {plan_context_digest: digest('c')},
    {observation_digest: digest('d')}]) {
    assert.equal(validPlanSourceObservation({...verified.plan_sources, ...patch}, plan.plan_context_digest), false);
    assert.throws(() => gateway([{...verified, plan_sources: {...verified.plan_sources, ...patch}}]), /plan\.source-observation-invalid/);
  }
  assert.equal(validPlanSourceObservation(null, null), true);
});

test('read-time source status drift invalidates an otherwise unchanged thread pagination snapshot', () => {
  const threads = Array.from({length: 40}, (_, i) => ({thread_ref: `backend-thread:${i.toString(16).padStart(64, '0')}`,
    phase: 'turn-active', reasoning_epoch_digest: digest('a'), checkpoint_digest: digest('b'),
    latest_frontier_digest: null, latest_frontier_event_sequence: null, last_completion_status: null,
    plan_context_digest: digest('c'), plan_context_event_sequence: 1, plan_obligation_count: 35,
    plan_completed_count: 0, plan_open_decision_count: 11, plan_sources: sourceSummary()}));
  const input = {runtime_epoch_id: 'epoch:source-pagination', observed_at_unix_ms: Date.now(),
    sessions: [{consumer_id: 'private-consumer', threads}]};
  const first = projectGatewayThreadObservation(input);
  const next = {page_offset: 32, expected_snapshot_digest: first.snapshot_digest};
  assert.equal(projectGatewayThreadObservation({...input, ...next}).threads.length, 8);
  threads[0].plan_sources = sourceSummary(digest('c'), {status: 'unverified-at-read'});
  assert.notEqual(projectGatewayThreadObservation(input).snapshot_digest, first.snapshot_digest);
  assert.throws(() => projectGatewayThreadObservation({...input, ...next}), /thread\.observation-source-changed/);
});

test('retained-only latest plan heads remain visible without forging model epochs or progress proof', () => {
  const input = {thread_ref: 'private-plan-only-thread', parent_plan_ref: 'private-plan', parent_plan_digest: digest('a'),
    previous_plan_context_digest: null, source_refs: [{source_ref: 'private-plan', source_digest: digest('a')}],
    feature_obligations: [{obligation_id: 'private-old', summary: 'private old work', status: 'active'}],
    active_slice_id: 'private-old', unresolved_decisions: []};
  const build = value => materializeReasoningPlanContext(value, {expected_thread_ref: input.thread_ref, source_digests: {'private-plan': digest('a')}}).value;
  const first = build(input);
  const second = build({...input, previous_plan_context_digest: first.plan_context_digest,
    feature_obligations: [...input.feature_obligations, {obligation_id: 'private-added', summary: 'private retained scope', status: 'open'}]});
  const events = [{event_kind: 'plan-context-recorded', sequence: 5, content: second},
    {event_kind: 'plan-context-recorded', sequence: 2, content: first}];
  const rows = projectWrapperReasoningThreads({plan_contexts: events});
  assert.equal(rows.length, 1);
  assert.equal(rows[0].phase, 'retained-state');
  assert.equal(rows[0].plan_context_digest, second.plan_context_digest);
  assert.equal(rows[0].plan_obligation_count, 2);
  assert.equal(rows[0].plan_completed_count, 0);
  for (const key of ['reasoning_epoch_digest', 'checkpoint_digest', 'latest_frontier_digest', 'latest_frontier_event_sequence', 'last_completion_status']) assert.equal(rows[0][key], null);
  const observation = projectGatewayThreadObservation({runtime_epoch_id: 'epoch:retained-only', observed_at_unix_ms: Date.now(),
    sessions: [{consumer_id: 'private-consumer', threads: rows}]});
  assert.equal(observation.ongoing_thread_count, 0);
  assert.equal(observation.threads[0].accepted_turn_start_count, 0);
  assert.doesNotMatch(JSON.stringify(observation), /private-|progress_verified|model_admitted/);
  for (const patch of [{reasoning_epoch_digest: digest('b')}, {checkpoint_digest: digest('b')},
    {latest_frontier_digest: digest('c')}, {latest_frontier_event_sequence: 1}, {last_completion_status: 'completed'}, {recovery_turn_ref: digest('d')}]) {
    assert.throws(() => projectGatewayThreadObservation({runtime_epoch_id: 'epoch:retained-only', observed_at_unix_ms: Date.now(),
      sessions: [{consumer_id: 'private-consumer', threads: [{...rows[0], ...patch}]}]}), /invalid reasoning facts/);
  }
  const active = projectWrapperReasoningThreads({plan_contexts: events, active: [{thread_id: input.thread_ref,
    reasoning_epoch_digest: digest('b'), reasoning_checkpoint_digest: digest('c')}]});
  assert.equal(active.length, 1);
  assert.equal(active[0].phase, 'turn-active');
  assert.equal(active[0].plan_context_digest, second.plan_context_digest);
});

test('interpretation summary is closed and bound to the same retained objective owner', () => {
  const rawThread = 'private-objective-only';
  const objectiveMaterial = {schema_version: 'are.objective-continuity-observation/v1', source: 'objective-owner',
    binding_ref: digestValue(['objective-thread', rawThread]), status: 'observed', state_digest: digest('a'),
    active_count: 1, suspended_count: 0, requirement_continuity_digest: null, authority_effect: 'none'};
  const objective = {...objectiveMaterial, observation_digest: digestValue(objectiveMaterial)};
  const interpretationMaterial = {schema_version: 'are.objective-interpretation-observation/v1', source: 'objective-owner',
    binding_ref: objective.binding_ref, status: 'observed', state_digest: objective.state_digest,
    resolution_digest: digest('b'), checkpoint_digest: digest('c'), transition: 'interrupt', authority_effect: 'none'};
  const seal = material => ({...material, observation_digest: digestValue(material)});
  const interpretation = seal(interpretationMaterial);
  const input = {retained_thread_refs: [rawThread, rawThread], objective_observer: () => objective,
    interpretation_observer: () => interpretation};
  const rows = projectWrapperReasoningThreads(input);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].phase, 'retained-state');
  assert.equal(rows[0].objective_interpretation.checkpoint_digest, digest('c'));
  for (const patch of [{privatePrompt: 'do not render'}, {transition: 'completed'}, {checkpoint_digest: null},
    {authority_effect: 'activated'}, {observation_digest: digest('d')}]) {
    assert.equal(validObjectiveInterpretationObservation({...interpretation, ...patch}), false);
  }
  for (const patch of [{state_digest: digest('f')}, {binding_ref: digest('e')}]) {
    assert.throws(() => projectWrapperReasoningThreads({...input, interpretation_observer: () => seal({...interpretationMaterial, ...patch})}), /interpretation-observation-invalid/);
  }
  assert.equal(validObjectiveInterpretationObservation(null), true);
  assert.doesNotMatch(JSON.stringify(rows), /private-|objective_id/);
});

test('authenticated thread read admits retained-state and refuses mixed model facts', async () => {
  const input = {thread_ref: 'private-plan-only', parent_plan_ref: 'private-plan', parent_plan_digest: digest('a'),
    previous_plan_context_digest: null, source_refs: [{source_ref: 'private-plan', source_digest: digest('a')}],
    feature_obligations: [{obligation_id: 'a', summary: 'private work', status: 'active'}], active_slice_id: 'a', unresolved_decisions: []};
  const plan = materializeReasoningPlanContext(input, {expected_thread_ref: input.thread_ref, source_digests: {'private-plan': digest('a')}});
  let observation = projectGatewayThreadObservation({runtime_epoch_id: 'epoch:retained', observed_at_unix_ms: Date.now(),
    sessions: [{consumer_id: 'private-consumer', threads: projectWrapperReasoningThreads({plan_contexts: [{event_kind: 'plan-context-recorded', sequence: 1, content: plan.value}]})}]});
  const token = 'p'.repeat(32);
  const server = createServer(socket => {
    socket.once('data', bytes => {const request = JSON.parse(bytes.toString()); assert.equal(request.token, token);
      socket.end(JSON.stringify({schema_version: THREAD_OBSERVATION_RESPONSE_SCHEMA, nonce: request.nonce,
        authority_effect: 'none', observation}) + '\n');});
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const options = {socket_path: `tcp://127.0.0.1:${server.address().port}`, token};
    assert.equal((await readGatewayThreadObservation(options)).threads[0].phase, 'retained-state');
    observation = {...observation, threads: [{...observation.threads[0], checkpoint_digest: digest('b')}]};
    await assert.rejects(readGatewayThreadObservation(options), /incompatible/);
  } finally {await new Promise(resolve => server.close(resolve));}
});

test('DSH and shared thread projections accept bounded whole-product plans without claiming completion', () => {
  const threadId = `backend-thread:${digest('a')}`;
  for (const count of [35, 64]) {
    const input = {thread_ref: threadId, parent_plan_ref: 'whole-product', parent_plan_digest: digest('b'),
      previous_plan_context_digest: null, source_refs: [{source_ref: 'whole-product', source_digest: digest('b')}],
      feature_obligations: Array.from({length: count}, (_, index) => ({obligation_id: `requirement-${index}`,
        summary: `Private requirement ${index}`, status: index === count - 1 ? 'active' : 'open'})),
      active_slice_id: `requirement-${count - 1}`, unresolved_decisions: [{decision_id: 'choice', question: 'Private choice?'}]};
    const plan = materializeReasoningPlanContext(input, {expected_thread_ref: threadId, source_digests: {'whole-product': digest('b')}});
    assert.equal(plan.ok, true);
    const progress = projectDshPlanProgress(plan.value);
    assert.equal(progress.obligation_count, count);
    assert.equal(progress.completed_count, 0);
    assert.equal(progress.active_slice_ordinal, count);
    assert.equal(validDshPlanProgress(progress), true);
    for (const invalid of [{obligation_count: 65, open_count: 64, active_slice_ordinal: 65},
      {open_decision_count: 33}, {posture: 'verified-completion'}, {privatePrompt: 'secret'}]) {
      assert.equal(validDshPlanProgress({...progress, ...invalid}), false);
    }
    const projected = projectWrapperReasoningThreads({active: [{thread_id: threadId,
      reasoning_epoch_digest: digest('c'), reasoning_checkpoint_digest: digest('d')}],
      plan_contexts: [{event_kind: 'plan-context-recorded', sequence: 3, content: plan.value}]});
    const observed = projectGatewayThreadObservation({runtime_epoch_id: 'epoch:whole-product',
      observed_at_unix_ms: Date.now(), sessions: [{consumer_id: 'private-consumer', threads: projected}]});
    assert.equal(observed.threads[0].plan_obligation_count, count);
    assert.equal(observed.threads[0].plan_active_slice_ordinal, count);
    assert.equal(observed.threads[0].plan_completed_count, 0);
    assert.doesNotMatch(JSON.stringify(observed), /Private requirement|Private choice/);
    assert.throws(() => projectGatewayThreadObservation({runtime_epoch_id: 'epoch:whole-product',
      observed_at_unix_ms: Date.now(), sessions: [{consumer_id: 'private-consumer', threads: [{...projected[0], plan_obligation_count: 65}]}]}), /invalid reasoning facts/);
  }
});

function feedbackSummary(fields = {}) {
  const value = {schema_version: 'are.learning-feedback-observation/v1', source: 'learning-owner',
    binding_ref: digest('a'), status: 'observed', mode: 'apply-scoped', durability: 'append-only-file-fsync',
    state_digest: digest('b'), checkpoint_digest: digest('c'), pending_feedback_count: 2,
    retained_lesson_count: 1, disabled_lesson_count: 0, dispatched_application_count: 3,
    evaluated_application_count: 1, authority_effect: 'none', ...fields};
  return {...value, observation_digest: digestValue(value)};
}

function objectiveSummary(thread = 'private:a', fields = {}) {
  const value = {schema_version: 'are.objective-continuity-observation/v1', source: 'objective-owner',
    binding_ref: digestValue(['objective-thread', thread]), status: 'observed', state_digest: digest('b'),
    active_count: 1, suspended_count: 2, requirement_continuity_digest: digest('c'), authority_effect: 'none', ...fields};
  return {...value, observation_digest: digestValue(value)};
}

test('objective continuity is closed, bound to the exact backend thread, and independent of model phase', () => {
  const valid = objectiveSummary();
  assert.equal(validObjectiveContinuityObservation(valid), true);
  assert.equal(validObjectiveContinuityObservation(undefined), true);
  for (const invalid of [objectiveSummary('private:a', {prompt: 'secret'}), {...valid, suspended_count: 3},
    objectiveSummary('private:a', {active_count: 2}), objectiveSummary('private:a', {suspended_count: 17}),
    objectiveSummary('private:a', {suspended_count: -1}), objectiveSummary('private:a', {status: 'disabled'}),
    objectiveSummary('private:a', {status: 'no-records'}), objectiveSummary('private:a', {status: 'turn-completed'})]) {
    assert.equal(validObjectiveContinuityObservation(invalid), false);
  }
  const rows = projectWrapperReasoningThreads({active: [{thread_id: 'private:a',
    reasoning_epoch_digest: digest('d'), reasoning_checkpoint_digest: digest('e')}],
    objective_observer: thread => objectiveSummary(thread)});
  const input = {runtime_epoch_id: 'epoch:objectives', observed_at_unix_ms: Date.now(),
    sessions: [{consumer_id: 'private:consumer', threads: rows}]};
  const observed = projectGatewayThreadObservation(input);
  assert.equal(observed.threads[0].phase, 'turn-active');
  assert.equal(observed.threads[0].objective_continuity.suspended_count, 2);
  assert.doesNotMatch(JSON.stringify(observed), /private:|prompt|objective_id/);
  const changed = projectGatewayThreadObservation({...input, sessions: [{...input.sessions[0],
    threads: [{...rows[0], objective_continuity: objectiveSummary('private:a', {suspended_count: 3})}]}]});
  assert.notEqual(changed.snapshot_digest, observed.snapshot_digest);
  assert.throws(() => projectGatewayThreadObservation({...input, sessions: [{...input.sessions[0],
    threads: [{...rows[0], objective_continuity: {...valid, active_count: 0}}]}]}), /continuity-observation-invalid/);
  assert.throws(() => projectWrapperReasoningThreads({active: [{thread_id: 'private:a',
    reasoning_epoch_digest: digest('d'), reasoning_checkpoint_digest: digest('e')}],
    objective_observer: () => objectiveSummary('private:b')}), /continuity-observation-invalid/);
});

test('learning feedback projection verifies closed digest-bound counters and keeps exact private thread association', () => {
  const valid = feedbackSummary(); assert.equal(validLearningFeedbackObservation(valid), true);
  assert.equal(validLearningFeedbackObservation(null), true);
  for (const invalid of [feedbackSummary({prompt: 'private'}), {...valid, pending_feedback_count: 3},
    feedbackSummary({disabled_lesson_count: 2}), feedbackSummary({evaluated_application_count: 4}),
    feedbackSummary({status: 'disabled'}), feedbackSummary({status: 'no-records'}),
    feedbackSummary({pending_feedback_count: -1}), feedbackSummary({durability: 'unknown'})]) {
    assert.equal(validLearningFeedbackObservation(invalid), false);
  }
  const privateIds = [];
  const rows = projectWrapperReasoningThreads({active: ['private:a', 'private:b'].map(thread_id => ({thread_id,
    reasoning_epoch_digest: digest('d'), reasoning_checkpoint_digest: digest('e')})),
    learning_observer: thread => {privateIds.push(thread); return feedbackSummary({binding_ref: digestValue(thread),
      pending_feedback_count: thread === 'private:a' ? 1 : 2});}});
  assert.deepEqual(privateIds.sort(), ['private:a', 'private:b']);
  const publicRows = projectGatewayThreadObservation({runtime_epoch_id: 'epoch:feedback', observed_at_unix_ms: Date.now(),
    sessions: [{consumer_id: 'private:consumer', threads: rows}]}).threads;
  assert.equal(publicRows.find(row => row.thread_ref === `backend-thread:${digestValue('private:a')}`).learning_feedback.pending_feedback_count, 1);
  assert.doesNotMatch(JSON.stringify(publicRows), /private:|prompt|instruction/);
  assert.throws(() => projectWrapperReasoningThreads({active: [{thread_id: 'private:a', reasoning_epoch_digest: digest('d'),
    reasoning_checkpoint_digest: digest('e')}], learning_observer: () => ({...valid, pending_feedback_count: 3})}), /feedback-observation-invalid/);
});

test('feedback candidate projection is optional closed and digest-bound, with independent failure', () => {
  const current = {schema_version: 'are.learning-evolution-projection/v1', source: 'learning-owner',
    scope: 'owner-feedback-transitions', status: 'current', projected_count: 3, reason_codes: [], authority_effect: 'none'};
  const summary = feedbackSummary({evolution_projection: current});
  assert.equal(validLearningFeedbackObservation(summary), true);
  assert.equal(validLearningFeedbackObservation(feedbackSummary()), true);
  assert.equal(validLearningFeedbackObservation({...summary, evolution_projection: {...current, projected_count: 4}}), false);
  const unavailable = {...current, status: 'unavailable', projected_count: null,
    reason_codes: ['learning.feedback-evolution-sink-unavailable']};
  assert.equal(validLearningFeedbackObservation(feedbackSummary({evolution_projection: unavailable})), true);
  for (const changes of [{text: 'private'}, {scope: 'thread'}, {projected_count: -1}, {projected_count: 1_000_001},
    {status: 'active'}, {reason_codes: ['private error']}, {status: 'unavailable'}, {status: 'disabled'},
    {status: 'current', reason_codes: ['learning.feedback-evolution-sink-unavailable']}]) {
    assert.equal(validLearningFeedbackObservation(feedbackSummary({evolution_projection: {...current, ...changes}})), false);
  }
  assert.equal(validLearningFeedbackObservation(feedbackSummary({evolution_projection: null})), false);
  const rows = projectWrapperReasoningThreads({active: [{thread_id: 'private:a', reasoning_epoch_digest: digest('d'),
    reasoning_checkpoint_digest: digest('e')}], learning_observer: () => summary});
  assert.deepEqual(rows[0].learning_feedback.evolution_projection, current);
});

test("thread projection exposes explicit epoch and completion frontier without raw identity or content", () => {
  const threadId = "private-backend-thread-42";
  const frontier = {
    frontier: {frontier_digest: digest("a"), state: {schema_version: "are.codex-completion-frontier-state/v1", thread_id: threadId, completion: {status: "completed"}, private_text: "never project"}},
    event: {sequence: 7},
    epoch: {epoch_digest: digest("b")},
    checkpoint: {checkpoint_digest: digest("c")},
  };
  const completed = projectWrapperReasoningThreads({frontiers: [frontier]});
  assert.equal(completed.length, 1);
  assert.equal(completed[0].phase, "turn-completed");
  assert.equal(completed[0].latest_frontier_digest, digest("a"));
  assert.doesNotMatch(JSON.stringify(completed), /private-backend-thread|never project/);

  const active = projectWrapperReasoningThreads({frontiers: [frontier], active: [{thread_id: threadId, reasoning_epoch_digest: digest("d"), reasoning_checkpoint_digest: digest("e")}]});
  assert.equal(active[0].phase, "turn-active");
  assert.equal(active[0].reasoning_epoch_digest, digest("d"));
  assert.equal(active[0].latest_frontier_digest, digest("a"));
  const recovered = projectWrapperReasoningThreads({frontiers: [frontier], active: [{thread_id: threadId,
    turn_id: "private-recovered-turn", reasoning_epoch_digest: digest("d"),
    reasoning_checkpoint_digest: digest("e"), recovery_unverified: true}]});
  assert.equal(recovered[0].phase, "recovery-unverified");
  assert.equal(recovered[0].recovery_turn_ref, digestValue("private-recovered-turn"));
  assert.equal(recovered[0].latest_frontier_digest, digest("a"), "The earlier verified frontier remains historical evidence.");
});

test("gateway thread projection is bounded and distinct from host activation", () => {
  const threads = Array.from({length: 40}, (_, index) => ({thread_ref: `backend-thread:${index.toString(16).padStart(64, "0")}`, phase: "turn-active", reasoning_epoch_digest: digest("a"), checkpoint_digest: digest("b"), latest_frontier_digest: null, latest_frontier_event_sequence: null, last_completion_status: null}));
  const observation = projectGatewayThreadObservation({runtime_epoch_id: "epoch:test", observed_at_unix_ms: Date.now(), sessions: [{consumer_id: "private-consumer", threads}]});
  assert.equal(observation.scope, "gateway-backend-threads-not-host-activation");
  assert.equal(observation.thread_count, 40);
  assert.equal(observation.ongoing_thread_count, 40);
  assert.equal(observation.omitted_ongoing_thread_count, 8);
  assert.equal(observation.degraded_steer_thread_count, null, "Legacy wrappers do not imply zero degraded threads.");
  assert.equal(observation.unknown_dispatch_count, null, "Missing durable-store facts do not imply zero unknown outcomes.");
  assert.equal(observation.unknown_hosted_effect_dispatch_count, null,
    "Older gateways do not imply zero unresolved hosted effects.");
  assert.equal(observation.unknown_thread_creation_count, null, "Older gateways do not imply zero unknown thread creations.");
  assert.equal(observation.accepted_unresolved_turn_count, null, "Missing host-acceptance facts do not imply zero accepted turns.");
  assert.equal(observation.threads.length, 32);
  assert.equal(observation.truncated, true);
  assert.equal(observation.page_offset, 0);
  assert.equal(observation.next_offset, 32);
  assert.match(observation.snapshot_digest, /^[0-9a-f]{64}$/);
  const second = projectGatewayThreadObservation({runtime_epoch_id: "epoch:test", observed_at_unix_ms: Date.now(),
    sessions: [{consumer_id: "private-consumer", threads}], page_offset: 32,
    expected_snapshot_digest: observation.snapshot_digest});
  assert.equal(second.page_offset, 32);
  assert.equal(second.next_offset, null);
  assert.equal(second.threads.length, 8);
  assert.equal(second.omitted_ongoing_thread_count, 32);
  assert.equal(second.snapshot_digest, observation.snapshot_digest);
  assert.throws(() => projectGatewayThreadObservation({runtime_epoch_id: "epoch:test", observed_at_unix_ms: Date.now(),
    sessions: [{consumer_id: "private-consumer", threads: threads.slice(1)}], page_offset: 32,
    expected_snapshot_digest: observation.snapshot_digest}), /source-changed/);
  assert.throws(() => projectGatewayThreadObservation({runtime_epoch_id: "epoch:test", observed_at_unix_ms: Date.now(),
    sessions: [{consumer_id: "private-consumer", threads}], page_offset: 64}), /invalid-page/);
  assert.doesNotMatch(JSON.stringify(observation), /private-consumer/);
});

test("gateway thread projection carries only dated, bounded relay catalog facts", () => {
  const now = Date.now();
  const threadRef = `backend-thread:${digest("a")}`;
  const thread = {thread_ref: threadRef, phase: "turn-active", reasoning_epoch_digest: digest("b"),
    checkpoint_digest: digest("c"), latest_frontier_digest: null, last_completion_status: null};
  const input = {runtime_epoch_id: "epoch:relay", observed_at_unix_ms: now,
    sessions: [{consumer_id: "private-consumer", threads: [thread],
      mcp_hook_relay_checks: [{thread_ref: threadRef, status: "listed", checked_at_unix_ms: now - 500}]}]};
  const observed = projectGatewayThreadObservation(input);
  assert.deepEqual(observed.threads[0].mcp_hook_relay_check,
    {status: "listed", checked_at_unix_ms: now - 500});
  assert.doesNotMatch(JSON.stringify(observed), /private-consumer/);
  assert.throws(() => projectGatewayThreadObservation({...input, sessions: [{...input.sessions[0],
    mcp_hook_relay_checks: [{thread_ref: threadRef, status: "connected", checked_at_unix_ms: now}]}]}),
  /invalid MCP relay/);
});

test("thread observation client reads a second page and rejects changed source facts", async () => {
  const directory = process.platform === "win32" ? null : mkdtempSync(join(tmpdir(), "are-thread-pages-"));
  const path = directory ? join(directory, "observation.sock") : `\\\\.\\pipe\\are-thread-pages-${process.pid}-${randomUUID()}`;
  const token = "test-only-thread-observation-token-32-bytes";
  const threads = Array.from({length: 40}, (_, index) => ({thread_ref: `backend-thread:${index.toString(16).padStart(64, "0")}`,
    phase: "turn-active", reasoning_epoch_digest: digest("a"), checkpoint_digest: digest("b"),
    latest_frontier_digest: null, latest_frontier_event_sequence: null, last_completion_status: null,
    plan_context_digest: digest("c"), plan_context_event_sequence: 3, plan_obligation_count: 7,
    plan_completed_count: 2, plan_open_decision_count: 1,
    plan_active_slice_ordinal: 3, plan_active_slice_status: "active",
    plan_sources: sourceSummary(),
    learning_feedback: feedbackSummary({binding_ref: digestValue(index)}),
    objective_continuity: objectiveSummary(String(index)),
    objective_interpretation: (() => {
      const objective = objectiveSummary(String(index));
      const material = {schema_version: 'are.objective-interpretation-observation/v1', source: 'objective-owner',
        binding_ref: objective.binding_ref, status: 'observed', state_digest: objective.state_digest,
        resolution_digest: digest('d'), checkpoint_digest: digest('e'), transition: 'continue', authority_effect: 'none'};
      return {...material, observation_digest: digestValue(material)};
    })()}));
  let changed = false;
  let tampered = false;
  let objectiveTampered = false;
  let sourcesTampered = false;
  let oversized = false;
  const server = createServer((socket) => {
    // The bounded reader deliberately closes while the oversized write is pending.
    socket.on('error', error => { if (error.code !== 'ECONNRESET') throw error; });
    let input = "";
    socket.on("data", (chunk) => {
      input += chunk.toString("utf8");
      if (!input.includes("\n")) return;
      const request = JSON.parse(input.slice(0, input.indexOf("\n")));
      const response = {schema_version: THREAD_OBSERVATION_RESPONSE_SCHEMA, nonce: request.nonce, authority_effect: "none"};
      try {
        response.observation = projectGatewayThreadObservation({runtime_epoch_id: "epoch:client-pages",
          observed_at_unix_ms: Date.now(), unknown_dispatch_count: 2,
          unknown_hosted_effect_dispatch_count: 1,
          sessions: [{consumer_id: "private-consumer", threads: changed ? threads.slice(1) : threads}],
          page_offset: request.page_offset, expected_snapshot_digest: request.expected_snapshot_digest ?? undefined});
      } catch (error) { response.error = error.message; }
      if (tampered && response.observation?.threads[0]) {
        response.observation = JSON.parse(JSON.stringify(response.observation));
        response.observation.threads[0] = {
        ...response.observation.threads[0], learning_feedback: {...response.observation.threads[0].learning_feedback,
          pending_feedback_count: 3}};
      }
      if (objectiveTampered && response.observation?.threads[0]) {
        response.observation = JSON.parse(JSON.stringify(response.observation));
        response.observation.threads[0].objective_continuity.suspended_count = 3;
      }
      if (sourcesTampered && response.observation?.threads[0]) {
        response.observation = JSON.parse(JSON.stringify(response.observation));
        response.observation.threads[0].plan_sources.source_count = 11;
      }
      if (oversized) response.padding = 'x'.repeat(THREAD_OBSERVATION_MAX_BYTES);
      socket.end(`${JSON.stringify(response)}\n`);
    });
  });
  try {
    server.listen(path);
    await once(server, "listening");
    const first = await readGatewayThreadObservation({socket_path: path, token});
    assert.ok(Buffer.byteLength(JSON.stringify({schema_version: THREAD_OBSERVATION_RESPONSE_SCHEMA,
      nonce: "x".repeat(32), authority_effect: "none", observation: first})) > 32 * 1024);
    assert.equal(first.threads[0].plan_active_slice_ordinal, 3);
    assert.equal(first.threads[0].learning_feedback.pending_feedback_count, 2);
    assert.equal(first.threads[0].objective_continuity.suspended_count, 2);
    assert.equal(first.threads[0].plan_sources.status, 'verified-at-read');
    sourcesTampered = true;
    await assert.rejects(readGatewayThreadObservation({socket_path: path, token}), /incompatible/);
    sourcesTampered = false;
    assert.ok(Buffer.byteLength(JSON.stringify(first)) > 64 * 1024, 'Rich32 rows must not silently disappear at the old read ceiling.');
    assert.ok(Buffer.byteLength(JSON.stringify(first)) < THREAD_OBSERVATION_MAX_BYTES, 'Full32 rows retain a finite128KiB ceiling.');
    assert.equal(first.unknown_hosted_effect_dispatch_count, 1);
    const second = await readGatewayThreadObservation({socket_path: path, token, page_offset: 32,
      expected_snapshot_digest: first.snapshot_digest});
    assert.equal(second.threads.length, 8);
    assert.equal(second.page_offset, 32);
    const cli = await execFileAsync(process.execPath, [fileURLToPath(new URL("../../../bin/are.mjs", import.meta.url)),
      "thread-status", "--json", "--socket", path, "--offset", "32", "--snapshot-digest", first.snapshot_digest],
    {encoding: "utf8", env: {...process.env, ARE_ADAPTER_OBSERVATION_TOKEN: token}});
    assert.equal(JSON.parse(cli.stdout).page_offset, 32);
    assert.equal(JSON.parse(cli.stdout).unknown_hosted_effect_dispatch_count, 1);
    tampered = true;
    await assert.rejects(readGatewayThreadObservation({socket_path: path, token}), /thread\.observation-incompatible/);
    tampered = false;
    objectiveTampered = true;
    await assert.rejects(readGatewayThreadObservation({socket_path: path, token}), /thread\.observation-incompatible/);
    objectiveTampered = false;
    oversized = true;
    await assert.rejects(readGatewayThreadObservation({socket_path: path, token}), /thread\.observation-too-large/);
    oversized = false;
    changed = true;
    await assert.rejects(readGatewayThreadObservation({socket_path: path, token, page_offset: 32,
      expected_snapshot_digest: first.snapshot_digest}), /thread\.observation-source-changed/);
  } finally {
    server.close();
    if (directory) rmSync(directory, {recursive: true, force: true});
  }
});

test("gateway prioritizes ongoing Reasoning State over completed history within the observation bound", () => {
  const thread = (index, phase) => ({thread_ref: `backend-thread:${index.toString(16).padStart(64, "0")}`,
    phase, reasoning_epoch_digest: digest("a"), checkpoint_digest: digest("b"),
    latest_frontier_digest: null, latest_frontier_event_sequence: null, last_completion_status: null});
  const threads = [...Array.from({length: 35}, (_, index) => thread(index, "turn-completed")),
    thread(35, "turn-active"), thread(36, "dispatch-pending"), thread(37, "recovery-unverified")];
  const observation = projectGatewayThreadObservation({runtime_epoch_id: "epoch:priority",
    observed_at_unix_ms: Date.now(), sessions: [{consumer_id: "private-consumer", threads}]});
  assert.equal(observation.thread_count, 38);
  assert.equal(observation.ongoing_thread_count, 3);
  assert.equal(observation.omitted_ongoing_thread_count, 0);
  assert.deepEqual(observation.threads.slice(0, 3).map((item) => item.phase),
    ["recovery-unverified", "turn-active", "dispatch-pending"]);
  assert.equal(observation.threads.length, 32);
});

test("gateway preserves the recovered-unverified phase without presenting an active turn", () => {
  const threadRef = `backend-thread:${digest("a")}`;
  const turnRef = digestValue("private-recovered-turn");
  const observed = projectGatewayThreadObservation({runtime_epoch_id: "epoch:recovered", observed_at_unix_ms: Date.now(),
    sessions: [{consumer_id: "private-consumer", threads: [{thread_ref: threadRef,
      phase: "recovery-unverified", reasoning_epoch_digest: digest("b"), checkpoint_digest: digest("c"),
      latest_frontier_digest: null, latest_frontier_event_sequence: null, last_completion_status: null,
      recovery_turn_ref: turnRef}], host_observations: [
        {kind: "turn-history-verified", thread_ref: threadRef, turn_ref: digestValue("different-turn"),
          turn_status: "completed", observation_digest: digest("d")},
        {kind: "turn-history-verified", thread_ref: threadRef, turn_ref: turnRef,
          turn_status: "interrupted", observation_digest: digest("e")},
      ]}]});
  assert.equal(observed.threads[0].phase, "recovery-unverified");
  assert.equal(observed.threads[0].recovery_host_status, "interrupted");
  assert.equal(observed.threads[0].recovery_host_observation_digest, digest("e"));
  assert.doesNotMatch(JSON.stringify(observed), /private-consumer/);
  assert.doesNotMatch(JSON.stringify(observed), /private-recovered-turn|different-turn/);
});

test("gateway distinguishes checkpointed host-terminal recovery from an ARE completion frontier", () => {
  const threadId = "private-terminal-thread", turnId = "private-terminal-turn";
  const threadRef = `backend-thread:${digestValue(threadId)}`;
  const projected = projectWrapperReasoningThreads({recovered_terminal: [{thread_id: threadId,
    turn_id: turnId, reasoning_epoch_digest: digest("a"), reasoning_checkpoint_digest: digest("b"),
    recovery_terminal_status: "interrupted"}]});
  assert.equal(projected[0].phase, "recovery-terminal");
  assert.equal(projected[0].latest_frontier_digest, null);
  const observed = projectGatewayThreadObservation({runtime_epoch_id: "epoch:terminal", observed_at_unix_ms: Date.now(),
    sessions: [{consumer_id: "private-consumer", threads: projected, host_observations: [
      {kind: "turn-history-verified", thread_ref: threadRef, turn_ref: digestValue(turnId),
        turn_status: "interrupted", observation_digest: digest("c")},
    ]}]});
  assert.equal(observed.threads[0].phase, "recovery-terminal");
  assert.equal(observed.threads[0].recovery_host_status, "interrupted");
  assert.equal(observed.threads[0].latest_frontier_digest, null);
  assert.doesNotMatch(JSON.stringify(observed), /private-terminal-/);
  const completedHost = projectWrapperReasoningThreads({recovered_terminal: [{thread_id: threadId,
    turn_id: turnId, reasoning_epoch_digest: digest("a"), reasoning_checkpoint_digest: digest("b"),
    recovery_terminal_status: "completed"}]});
  assert.equal(completedHost[0].phase, "recovery-terminal");
  assert.equal(completedHost[0].latest_frontier_digest, null);
  const laterFrontier = {frontier: {frontier_digest: digest("d"),
    state: {schema_version: "are.codex-completion-frontier-state/v1", thread_id: threadId,
      completion: {status: "completed"}}}, event: {sequence: 12}, epoch: {epoch_digest: digest("e")},
    checkpoint: {checkpoint_digest: digest("f")}};
  const afterNextTurn = projectWrapperReasoningThreads({frontiers: [laterFrontier], recovered_terminal: [{thread_id: threadId,
    turn_id: turnId, reasoning_epoch_digest: digest("a"), reasoning_checkpoint_digest: digest("b"),
    recovery_terminal_status: "interrupted", recovery_terminal_event_sequence: 11}]});
  assert.equal(afterNextTurn[0].phase, "turn-completed");
});

test("gateway projects marked host recovery separately from accepted-response history", () => {
  const threadId = "private-marked-terminal-thread", turnId = "private-marked-terminal-turn";
  const threadRef = `backend-thread:${digestValue(threadId)}`;
  const projected = projectWrapperReasoningThreads({recovered_terminal: [{thread_id: threadId,
    turn_id: turnId, reasoning_epoch_digest: digest("a"), reasoning_checkpoint_digest: digest("b"),
    recovery_terminal_status: "completed"}]});
  const observed = projectGatewayThreadObservation({runtime_epoch_id: "epoch:marked-terminal",
    observed_at_unix_ms: Date.now(), sessions: [{consumer_id: "private-consumer", threads: projected,
      host_observations: [{kind: "turn-marker-observed", thread_ref: threadRef,
        turn_ref: digestValue(turnId), turn_status: "completed", observation_digest: digest("c")}] }]});
  assert.equal(observed.threads[0].phase, "recovery-terminal");
  assert.equal(observed.threads[0].marked_host_turn_count, 1);
  assert.equal(observed.threads[0].verified_host_turn_count, 0);
  assert.equal(observed.threads[0].recovery_host_status, "completed");
  assert.equal(observed.threads[0].recovery_host_observation_digest, digest("c"));
  assert.doesNotMatch(JSON.stringify(observed), /private-marked-terminal-/);
});

test("gateway thread projection exposes bounded content-free dispatch recovery", () => {
  const observation = projectGatewayThreadObservation({runtime_epoch_id: "epoch:dispatch", observed_at_unix_ms: Date.now(),
    unknown_dispatch_count: 2, unknown_hosted_effect_dispatch_count: 1,
    unknown_thread_creation_count: 1,
    accepted_unresolved_turn_count: 1, recovered_dispatch_count: 1, sessions: []});
  assert.equal(observation.thread_count, 0);
  assert.equal(observation.unknown_dispatch_count, 2);
  assert.equal(observation.unknown_hosted_effect_dispatch_count, 1);
  assert.notEqual(projectGatewayThreadObservation({runtime_epoch_id: "epoch:dispatch",
    observed_at_unix_ms: Date.now(), unknown_dispatch_count: 2,
    unknown_hosted_effect_dispatch_count: 0, unknown_thread_creation_count: 1,
    accepted_unresolved_turn_count: 1, recovered_dispatch_count: 1, sessions: []}).snapshot_digest,
  observation.snapshot_digest, "An effect uncertainty change must invalidate a paged snapshot.");
  assert.equal(observation.unknown_thread_creation_count, 1);
  assert.equal(observation.accepted_unresolved_turn_count, 1);
  assert.equal(observation.recovered_dispatch_count, 1);
  assert.throws(() => projectGatewayThreadObservation({runtime_epoch_id: "epoch:dispatch", observed_at_unix_ms: Date.now(),
    unknown_dispatch_count: -1, sessions: []}), /invalid dispatch recovery facts/);
  assert.throws(() => projectGatewayThreadObservation({runtime_epoch_id: "epoch:dispatch", observed_at_unix_ms: Date.now(),
    unknown_dispatch_count: 1, unknown_thread_creation_count: 2, sessions: []}), /invalid dispatch recovery facts/);
  assert.throws(() => projectGatewayThreadObservation({runtime_epoch_id: "epoch:dispatch", observed_at_unix_ms: Date.now(),
    unknown_dispatch_count: 1, unknown_hosted_effect_dispatch_count: 2, sessions: []}),
  /invalid dispatch recovery facts/);
  assert.throws(() => projectGatewayThreadObservation({runtime_epoch_id: "epoch:dispatch", observed_at_unix_ms: Date.now(),
    unknown_hosted_effect_dispatch_count: 1, sessions: []}), /invalid dispatch recovery facts/);
  assert.throws(() => projectGatewayThreadObservation({runtime_epoch_id: "epoch:dispatch", observed_at_unix_ms: Date.now(),
    recovered_dispatch_count: -1, sessions: []}), /invalid dispatch recovery facts/);
  assert.throws(() => projectGatewayThreadObservation({runtime_epoch_id: "epoch:dispatch", observed_at_unix_ms: Date.now(),
    accepted_unresolved_turn_count: 1, sessions: []}), /invalid dispatch recovery facts/);
  assert.throws(() => projectGatewayThreadObservation({runtime_epoch_id: "epoch:dispatch", observed_at_unix_ms: Date.now(),
    unknown_dispatch_count: 0, accepted_unresolved_turn_count: 1, sessions: []}), /invalid dispatch recovery facts/);
  const threadRef = `backend-thread:${digest("a")}`;
  const perThread = projectGatewayThreadObservation({runtime_epoch_id: "epoch:dispatch", observed_at_unix_ms: Date.now(),
    unknown_dispatch_count: 0, recovered_dispatch_count: 1, sessions: [{consumer_id: "private-consumer",
      threads: [{thread_ref: threadRef, phase: "turn-completed", reasoning_epoch_digest: digest("b"),
        checkpoint_digest: digest("c"), latest_frontier_digest: digest("d"),
        latest_frontier_event_sequence: 1, last_completion_status: "completed",
        recovered_dispatch_count: 1}]}]});
  assert.equal(perThread.threads[0].recovered_dispatch_count, 1);
  assert.doesNotMatch(JSON.stringify(perThread), /private-consumer/);
  assert.throws(() => projectGatewayThreadObservation({runtime_epoch_id: "epoch:dispatch", observed_at_unix_ms: Date.now(),
    recovered_dispatch_count: 0, sessions: [{consumer_id: "private-consumer", threads: [{...perThread.threads[0],
      recovered_dispatch_count: 1}]}]}), /inconsistent dispatch recovery facts/);
});

test("hosted-effect uncertainty joins only matching bounded backend-thread rows", () => {
  const thread = (letter) => ({thread_ref: `backend-thread:${digest(letter)}`,
    phase: "turn-active", reasoning_epoch_digest: digest("c"), checkpoint_digest: digest("d"),
    latest_frontier_digest: null, last_completion_status: null,
    unknown_hosted_effect_dispatch_count: 1});
  const input = {runtime_epoch_id: "epoch:effect-thread", observed_at_unix_ms: Date.now(),
    unknown_dispatch_count: 1, unknown_hosted_effect_dispatch_count: 1,
    sessions: [{consumer_id: "private-consumer", threads: [thread("a")]}]};
  const observation = projectGatewayThreadObservation(input);
  assert.equal(observation.threads[0].unknown_hosted_effect_dispatch_count, 1);
  assert.doesNotMatch(JSON.stringify(observation), /private-consumer/);
  assert.throws(() => projectGatewayThreadObservation({...input,
    sessions: [{consumer_id: "private-consumer", threads: [thread("a"), thread("b")]}]}),
  /inconsistent hosted-effect dispatch facts/);
  assert.throws(() => projectGatewayThreadObservation({...input,
    unknown_hosted_effect_dispatch_count: null}), /inconsistent hosted-effect dispatch facts/);
});

test("gateway thread projection counts only reported degraded steer continuity", () => {
  const observation = projectGatewayThreadObservation({runtime_epoch_id: "epoch:continuity", observed_at_unix_ms: Date.now(),
    sessions: [{consumer_id: "one", threads: [], degraded_steer_thread_count: 1},
      {consumer_id: "two", threads: [], degraded_steer_thread_count: 2}]});
  assert.equal(observation.degraded_steer_thread_count, 3);
  assert.equal(observation.thread_count, 0);
  assert.throws(() => projectGatewayThreadObservation({runtime_epoch_id: "epoch:continuity", observed_at_unix_ms: Date.now(),
    sessions: [{consumer_id: "one", threads: [], degraded_steer_thread_count: -1}]}), /invalid continuity facts/);
});

test("gateway projection joins only bounded host receipts to the matching reasoning thread", () => {
  const firstRef = `backend-thread:${digest("a")}`;
  const secondRef = `backend-thread:${digest("b")}`;
  const thread = (thread_ref) => ({thread_ref, phase: "turn-active", reasoning_epoch_digest: digest("c"), checkpoint_digest: digest("d"), latest_frontier_digest: null, latest_frontier_event_sequence: null, last_completion_status: null, raw_private_text: "do not project"});
  const observation = projectGatewayThreadObservation({
    runtime_epoch_id: "epoch:host-facts", observed_at_unix_ms: Date.now(),
    sessions: [{consumer_id: "private-consumer", threads: [thread(firstRef), thread(secondRef)], host_observations: [
      {kind: "turn-start-accepted", thread_ref: firstRef, observation_digest: digest("0"), private_payload: "do not project"},
      {kind: "turn-history-verified", thread_ref: firstRef, observation_digest: digest("2"), private_payload: "do not project"},
      {kind: "turn-completion-observed", thread_ref: firstRef, observation_digest: digest("3"), private_payload: "do not project"},
      {kind: "steer-accepted", thread_ref: firstRef, observation_digest: digest("e"), private_payload: "do not project"},
      {kind: "compaction-turn-accepted", thread_ref: firstRef, observation_digest: digest("9")},
      {kind: "compaction-item-completed", thread_ref: firstRef, observation_digest: digest("f")},
      {kind: "steer-accepted", thread_ref: secondRef, observation_digest: digest("1")},
    ]}],
  });
  const first = observation.threads.find((entry) => entry.thread_ref === firstRef);
  const second = observation.threads.find((entry) => entry.thread_ref === secondRef);
  assert.equal(first.accepted_turn_start_count, 1);
  assert.equal(first.verified_host_turn_count, 1);
  assert.equal(first.accepted_steer_count, 1);
  assert.equal(first.accepted_compaction_turn_count, 1);
  assert.equal(first.completed_compaction_item_count, 1);
  assert.equal(first.latest_host_observation_digest, digest("f"));
  assert.equal(second.accepted_steer_count, 1);
  assert.equal(second.accepted_turn_start_count, 0);
  assert.equal(second.accepted_compaction_turn_count, 0);
  assert.equal(second.completed_compaction_item_count, 0);
  assert.doesNotMatch(JSON.stringify(observation), /private-consumer|do not project|private_payload|raw_private_text/);
  assert.throws(() => projectGatewayThreadObservation({runtime_epoch_id: "epoch:host-facts", observed_at_unix_ms: Date.now(), sessions: [{consumer_id: "consumer", threads: [thread(firstRef)], host_observations: [{kind: "unknown", thread_ref: firstRef, observation_digest: digest("e")}]}]}), /invalid host facts/);
});

test("DSH Web observations cannot masquerade as Codex reasoning receipts", () => {
  const threadRef = `backend-thread:${digest("a")}`;
  const kinds = ["dsh-turn-terminal-observed", "dsh-queue-edit-observed",
    "dsh-queue-remove-observed", "dsh-queue-steer-observed", "dsh-session-release-observed"];
  const view = projectGatewayThreadObservation({runtime_epoch_id: "epoch:dsh-cross-adapter",
    observed_at_unix_ms: Date.now(), sessions: [{consumer_id: "private-consumer",
      threads: [{thread_ref: threadRef, phase: "turn-active",
        reasoning_epoch_digest: digest("b"), checkpoint_digest: digest("c"),
        latest_frontier_digest: null, last_completion_status: null}],
      host_observations: kinds.map((kind, index) => ({kind, thread_ref: threadRef,
        observation_digest: String(index).repeat(64)}))}]});
  assert.equal(view.threads[0].accepted_turn_start_count, 0);
  assert.equal(view.threads[0].verified_host_turn_count, 0);
  assert.equal(view.threads[0].latest_host_observation_digest, null);
  assert.equal(view.threads[0].phase, "turn-active");
});

test("thread observation exposes only verified bounded plan progress", () => {
  const threadId = "private-backend-thread-plan";
  const planInput = {
    thread_ref: threadId,
    parent_plan_ref: "private-plan-path",
    parent_plan_digest: digest("a"),
    previous_plan_context_digest: null,
    feature_obligations: [
      {obligation_id: "private-done", summary: "secret completed work", status: "completed"},
      {obligation_id: "private-current", summary: "secret current work", status: "active"},
    ],
    active_slice_id: "private-current",
    unresolved_decisions: [{decision_id: "private-choice", question: "secret decision"}],
    source_refs: [{source_ref: "private-plan-path", source_digest: digest("a")}],
  };
  const plan = materializeReasoningPlanContext(planInput, {expected_thread_ref: threadId, source_digests: {"private-plan-path": digest("a")}});
  assert.equal(plan.ok, true);
  const active = [{thread_id: threadId, reasoning_epoch_digest: digest("b"), reasoning_checkpoint_digest: digest("c")}];
  const projected = projectWrapperReasoningThreads({active, plan_contexts: [{event_kind: "plan-context-recorded", sequence: 3, content: plan.value}]});
  assert.equal(projected[0].plan_context_digest, plan.digest);
  assert.equal(projected[0].plan_obligation_count, 2);
  assert.equal(projected[0].plan_completed_count, 1);
  assert.equal(projected[0].plan_open_decision_count, 1);
  assert.equal(projected[0].plan_active_slice_ordinal, 2);
  assert.equal(projected[0].plan_active_slice_status, "active");
  assert.doesNotMatch(JSON.stringify(projected), /private-|secret/);
  const observed = projectGatewayThreadObservation({runtime_epoch_id: "epoch:plan", observed_at_unix_ms: Date.now(), sessions: [{consumer_id: "private-consumer", threads: projected}]});
  assert.equal(observed.threads[0].plan_context_digest, plan.digest);
  assert.equal(observed.threads[0].plan_completed_count, 1);
  assert.equal(observed.threads[0].plan_active_slice_ordinal, 2);
  assert.equal(observed.threads[0].plan_active_slice_status, "active");
  const forged = projectWrapperReasoningThreads({active, plan_contexts: [{event_kind: "plan-context-recorded", sequence: 3, content: {...plan.value, plan_context_digest: digest("f")}}]});
  assert.equal(forged[0].plan_context_digest, null);
  assert.throws(() => projectGatewayThreadObservation({runtime_epoch_id: "epoch:plan", observed_at_unix_ms: Date.now(), sessions: [{consumer_id: "private-consumer", threads: [{...projected[0], plan_completed_count: 3}]}]}), /invalid reasoning facts/);
  assert.throws(() => projectGatewayThreadObservation({runtime_epoch_id: "epoch:plan", observed_at_unix_ms: Date.now(), sessions: [{consumer_id: "private-consumer", threads: [{...projected[0], plan_active_slice_ordinal: 3}]}]}), /invalid reasoning facts/);
  assert.throws(() => projectGatewayThreadObservation({runtime_epoch_id: "epoch:plan", observed_at_unix_ms: Date.now(), sessions: [{consumer_id: "private-consumer", threads: [{...projected[0], plan_active_slice_status: "completed"}]}]}), /invalid reasoning facts/);
});
