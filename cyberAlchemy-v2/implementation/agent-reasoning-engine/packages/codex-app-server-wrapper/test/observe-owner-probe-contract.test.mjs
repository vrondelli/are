import assert from 'node:assert/strict';
import test from 'node:test';
import {digestValue} from '../src/canonical.mjs';
import {OBSERVE_OWNER_STAGES, validObserveOwnerRead, validObserveDecisionJoin, validObserveAdapterJoin,
  validNativeOwnerExpectation, bindNativeOwnerExpectation} from '../scripts/observe-owner-probe-contract.mjs';

function fixture(pending = 0) {
  const material = {schema_version: 'are.learning-feedback-observation/v1', source: 'learning-owner',
    binding_ref: '1'.repeat(64), status: 'observed', mode: 'observe', durability: 'append-only-file-fsync',
    state_digest: '2'.repeat(64), checkpoint_digest: '3'.repeat(64), pending_feedback_count: pending,
    retained_lesson_count: 0, disabled_lesson_count: 0, dispatched_application_count: 0,
    evaluated_application_count: 0, authority_effect: 'none'};
  const thread = {authority_effect: 'none', runtime_epoch_id: 'unit-fixture-epoch', observed_at_unix_ms: 1,
    schema_version: 'are.gateway-thread-observation/v1', source: 'gateway-in-process',
    scope: 'gateway-backend-threads-not-host-activation', thread_count: 1, page_offset: 0,
    next_offset: null, snapshot_digest: '5'.repeat(64), threads: [{thread_ref: `backend-thread:${'4'.repeat(64)}`,
      consumer_ref: `gateway-consumer:${'6'.repeat(64)}`, plan_obligation_count: 35, plan_completed_count: 0,
      plan_open_decision_count: 11, plan_sources: {source_count: 12},
      learning_feedback: {...material, observation_digest: digestValue(material)}}]};
  const decisions = {schema_version: 'are.gateway-decision-observation/v1', source: 'gateway-in-process',
    scope: 'gateway-backend-decisions-not-durable-host-history', authority_effect: 'none',
    runtime_epoch_id: thread.runtime_epoch_id, observed_at_unix_ms: 1, session_count: 1, decision_count: 1,
    truncated: false, decisions: [{consumer_ref: thread.threads[0].consumer_ref, thread_ref: thread.threads[0].thread_ref,
      decision_digest: '7'.repeat(64), evidence_event_digest: '8'.repeat(64), event_sequence: 1,
      reason_codes: ['continuation.no-successor']}]};
  const adapter = {endpoint: 'tcp://127.0.0.1:65535', snapshot: {schema_version: 'are.adapter-observation/v1',
    source: 'gateway-in-process', authority_effect: 'none', runtime_epoch_id: thread.runtime_epoch_id,
    selected_backend_adapter_id: 'codex-app-server/v1'}};
  return {thread, decisions, adapter};
}

test('shared owner contract retains all five Codex and nine DSH stages', () => {
  assert.deepEqual(OBSERVE_OWNER_STAGES.codex, ['completed', 'feedback-pending', 'restart-pending', 'dismissed', 'continued']);
  assert.equal(OBSERVE_OWNER_STAGES.dsh.length, 9);
  for (const stage of OBSERVE_OWNER_STAGES.codex) {
    const pending = ['feedback-pending', 'restart-pending'].includes(stage) ? 1 : 0;
    const f = fixture(pending), expected = bindNativeOwnerExpectation(f.thread, stage, pending, f.decisions, f.adapter);
    assert.equal(validNativeOwnerExpectation(expected), true);
    assert.deepEqual(Object.keys(expected).sort(), ['decisions', 'pending', 'stage', 'thread_ref']);
    assert.equal(JSON.stringify(expected).includes('learning_feedback'), false);
  }
});

test('shared binder refuses mismatched feedback count, epoch, consumer or adapter source', () => {
  for (const mutate of [f => {f.thread.threads[0].learning_feedback.pending_feedback_count = 1;},
    f => {f.decisions.runtime_epoch_id = 'foreign';}, f => {f.decisions.decisions[0].consumer_ref = `gateway-consumer:${'0'.repeat(64)}`;},
    f => {f.adapter.snapshot.selected_backend_adapter_id = 'deepseek-harness-web/are-v1';}]) {
    const f = fixture(); mutate(f);
    assert.throws(() => bindNativeOwnerExpectation(f.thread, 'completed', 0, f.decisions, f.adapter));
  }
});

test('shared native expectation refuses private fields, invented counts and altered stage postures', () => {
  for (const mutate of [x => {x.private_text = 'do not retain';}, x => {x.pending = 1;}, x => {x.stage = 'unknown';},
    x => {x.decisions = [];}, x => {x.decisions = Array(33).fill(x.decisions[0]);}, x => {x.decisions[0].event_sequence = 0;},
    x => {x.decisions[0].reason_codes = ['private raw text'];}, x => {x.decisions[0].raw_text = 'private';}]) {
    const f = fixture(), x = bindNativeOwnerExpectation(f.thread, 'completed', 0, f.decisions, f.adapter);
    mutate(x); assert.equal(validNativeOwnerExpectation(x), false);
  }
});

test('shared owner guard cannot turn a valid applying or uncheckpointed feedback record into Observe proof', () => {
  for (const changes of [{mode: 'apply-scoped'}, {durability: 'process-memory'}, {checkpoint_digest: null},
    {dispatched_application_count: 1}, {retained_lesson_count: 1}, {raw_text: 'private'}]) {
    const f = fixture(), {observation_digest, ...material} = {...f.thread.threads[0].learning_feedback, ...changes};
    f.thread.threads[0].learning_feedback = {...material, observation_digest: digestValue(material)};
    assert.equal(validObserveOwnerRead(f.thread, 'codex', 0), false);
  }
});

test('shared decision guard retains bounded current-process zero-history semantics', () => {
  const f = fixture();
  assert.equal(validObserveDecisionJoin(f.thread, f.decisions), true);
  f.decisions.decisions = []; f.decisions.decision_count = 0;
  assert.equal(validObserveDecisionJoin(f.thread, f.decisions), true);
  assert.throws(() => bindNativeOwnerExpectation(f.thread, 'completed', 0, f.decisions, f.adapter));
});

test('shared adapter guard still requires the exact current epoch and numeric loopback endpoint', () => {
  const f = fixture();
  assert.equal(validObserveAdapterJoin(f.thread, f.adapter.snapshot, f.adapter.endpoint), true);
  for (const endpoint of ['tcp://localhost:1', 'tcp://127.0.0.1:0', 'tcp://127.0.0.1:01', 'tcp://127.0.0.1:65536', '/tmp/not-selected'])
    assert.equal(validObserveAdapterJoin(f.thread, f.adapter.snapshot, endpoint), false);
  assert.equal(validObserveAdapterJoin(f.thread, {...f.adapter.snapshot, runtime_epoch_id: 'foreign'}, f.adapter.endpoint), false);
});
