import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {projectGatewayThreadObservation} from '../../../packages/codex-app-server-wrapper/src/thread-observation.mjs';
import {digestValue} from '../../../packages/codex-app-server-wrapper/src/canonical.mjs';
import {STAGES, validProbeObservation, probeAcknowledgement} from './test-managed-threads-browser.mjs';

function message(stage) {
  const retained = stage.startsWith('retained-');
  const sources = {schema_version: 'are.plan-source-observation/v1', source: 'plan-owner',
    plan_context_digest: 'd'.repeat(64), status: stage === 'retained-source-drift' ? 'unverified-at-read' : 'verified-at-read',
    source_count: 12, selection_digest: 'e'.repeat(64), authority_effect: 'none'};
  const material = {schema_version: 'are.objective-continuity-observation/v1', source: 'objective-owner',
    binding_ref: 'a'.repeat(64), status: 'observed', state_digest: 'b'.repeat(64), active_count: 1,
    suspended_count: stage === 'interrupted-objective' ? 1 : 0, requirement_continuity_digest: 'c'.repeat(64), authority_effect: 'none'};
  const observation = projectGatewayThreadObservation({runtime_epoch_id: 'epoch:probe-test', observed_at_unix_ms: Date.now(),
    sessions: [{consumer_id: 'private-consumer', threads: [{thread_ref: `backend-thread:${'a'.repeat(64)}`,
      phase: retained ? 'retained-state' : stage === 'active' ? 'turn-active' : 'turn-completed',
      reasoning_epoch_digest: retained ? null : 'b'.repeat(64), checkpoint_digest: retained ? null : 'c'.repeat(64),
      latest_frontier_digest: null, latest_frontier_event_sequence: null, last_completion_status: null,
      plan_context_digest: 'd'.repeat(64), plan_context_event_sequence: 1,
      plan_obligation_count: 35, plan_completed_count: 0, plan_open_decision_count: 11,
      plan_sources: {...sources, observation_digest: digestValue(sources)},
      objective_continuity: {...material, observation_digest: digestValue(material)}}]}]});
  return {schema_version: 'are.managed-thread-probe-observation/v1', stage, observation,
    observation_digest: digestValue(observation)};
}

test('joining protocol requires each actual ordered stage and independent owner/plan facts', () => {
  assert.equal(Object.isFrozen(STAGES), true);
  for (const stage of STAGES) {
    const value = message(stage);
    assert.equal(validProbeObservation(value, stage), true);
    for (const other of STAGES.filter(value => value !== stage)) assert.equal(validProbeObservation(value, other), false);
    assert.equal(validProbeObservation({...value, prompt: 'private'}, stage), false);
    assert.equal(validProbeObservation({...value, observation_digest: 'e'.repeat(64)}, stage), false);
    const wrong = structuredClone(value); wrong.observation.threads[0].plan_obligation_count = 34;
    wrong.observation_digest = digestValue(wrong.observation);
    assert.equal(validProbeObservation(wrong, stage), false);
  }
});

test('source join refuses forged, foreign, private, over-limit and wrong-stage verification summaries', () => {
  for (const mutate of [source => {source.observation_digest = 'f'.repeat(64);},
    source => {source.plan_context_digest = 'f'.repeat(64);},
    source => {source.source_path = '/private/plan.md';},
    source => {source.source_count = 17;}, source => {source.source_count = 11;},
    source => {source.status = 'complete';}, source => {source.selection_digest = null;},
    source => {source.status = 'not-reported';}]) {
    const value = structuredClone(message('active')); mutate(value.observation.threads[0].plan_sources);
    const source = value.observation.threads[0].plan_sources;
    // Except for the explicit forged-digest case, reseal the changed material
    // so each negative exercises its semantic/shape contract independently.
    if (source.observation_digest !== 'f'.repeat(64)) {
      const {observation_digest: _old, ...material} = source;
      source.observation_digest = digestValue(material);
    }
    value.observation_digest = digestValue(value.observation);
    assert.equal(validProbeObservation(value, 'active'), false);
  }
  const value = structuredClone(message('retained-source-drift'));
  const {observation_digest: _old, ...material} = value.observation.threads[0].plan_sources;
  material.status = 'verified-at-read';
  value.observation.threads[0].plan_sources = {...material, observation_digest: digestValue(material)};
  value.observation_digest = digestValue(value.observation);
  assert.equal(validProbeObservation(value, 'retained-source-drift'), false, 'Valid hashes cannot invent the expected actual drift status.');
});

test('retained-only joining refuses any invented model admission or frontier facts', () => {
  for (const stage of STAGES.filter(stage => stage.startsWith('retained-'))) {
    for (const [field, falseFact] of [['reasoning_epoch_digest', 'f'.repeat(64)], ['checkpoint_digest', 'f'.repeat(64)],
      ['latest_frontier_digest', 'f'.repeat(64)], ['latest_frontier_event_sequence', 1],
      ['last_completion_status', 'completed'], ['recovery_turn_ref', 'private-turn']]) {
      const value = structuredClone(message(stage)); value.observation.threads[0][field] = falseFact;
      value.observation_digest = digestValue(value.observation);
      assert.equal(validProbeObservation(value, stage), false, field);
    }
  }
});

test('joining refuses changed owner digests, false suspension or alleged authority', () => {
  for (const mutate of [value => {value.observation.threads[0].objective_continuity.suspended_count = 1;},
    value => {value.observation.authority_effect = 'activate';},
    value => {value.observation.threads[0].objective_continuity = null;},
    value => {value.observation.threads.push(value.observation.threads[0]);}]) {
    const value = structuredClone(message('active')); mutate(value); value.observation_digest = digestValue(value.observation);
    assert.equal(validProbeObservation(value, 'active'), false);
  }
});

test('acknowledgement binds exact observation and stage and contains no private paths or identity', () => {
  const value = message('active');
  assert.deepEqual(probeAcknowledgement(value, true), {schema_version: 'are.companion-thread-probe-ack/v1',
    stage: 'active', observation_digest: value.observation_digest, ok: true});
  assert.equal(probeAcknowledgement(value, false).ok, false);
  assert.doesNotMatch(JSON.stringify(probeAcknowledgement(value, true)), /private-consumer|thread_ref|token|path/);
});

test('unsupported CLI arguments refuse without browser/native session or build allocation', () => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./test-managed-threads-browser.mjs', import.meta.url)),
    '/not-a-native-host', '--ignored-extra'], {encoding: 'utf8', timeout: 5000});
  assert.equal(result.status, 1);
  const refusal = JSON.parse(result.stderr);
  assert.equal(refusal.ok, false);
  assert.match(refusal.reason, /^Usage:/);
  assert.equal(refusal.external_model_calls, 0);
  assert.equal(refusal.current_chat_control, false);
});
