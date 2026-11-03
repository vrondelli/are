import assert from 'node:assert/strict';
import test from 'node:test';
import {DSH_JOIN_STAGES, validDshJoinObservation} from './test-dsh-owner-browser.mjs';

function fixture() {
  return {schema_version: 'are.adapter-observation/v1', source: 'dsh-web-host-process',
    selected_backend_adapter_id: 'deepseek-harness-web/are-v1', authority_effect: 'none',
    runtime_epoch_id: 'fixture-epoch', observed_at_unix_ms: Date.now(),
    dsh_web_activity: {status: 'observed', active_agent_count: 1, omitted_agent_count: 0,
      agents: [{thread_ref: `backend-thread:${'a'.repeat(64)}`, native_turn_state: 'closed-observed',
        last_turn_evidence: 'terminal-retained', are_plan_head: {
          schema_version: 'are.dsh-plan-head-summary/v1', status: 'checkpoint-retained',
          checkpoint_digest: 'b'.repeat(64), plan_context_digest: 'c'.repeat(64),
          sources: 'verified-at-read', selection_relation: 'matches-startup',
          plan_progress: {schema_version: 'are.dsh-plan-progress/v1', posture: 'checkpointed-declaration',
            obligation_count: 35, completed_count: 0, open_count: 34, active_count: 1, deferred_count: 0,
            open_decision_count: 11, active_slice_ordinal: 31, active_slice_status: 'active'}}}]}};
}

test('finishing join stages require exact declaration/source postures without allocating optional runtimes', () => {
  assert.equal(DSH_JOIN_STAGES.length, 7);
  for (const stage of DSH_JOIN_STAGES) {
    const value = fixture();
    if (stage.endsWith(':active')) {
      value.dsh_web_activity.agents[0].native_turn_state = 'open-observed';
      value.dsh_web_activity.agents[0].last_turn_evidence = 'model-entry-retained';
    }
    value.dsh_web_activity.agents[0].are_plan_head.sources = stage.endsWith(':drift')
      ? 'unverified-at-read' : 'verified-at-read';
    assert.equal(validDshJoinObservation(value, stage), true);
    value.dsh_web_activity.agents[0].are_plan_head.sources = stage.endsWith(':drift')
      ? 'verified-at-read' : 'unverified-at-read';
    assert.equal(validDshJoinObservation(value, stage), false);
  }
});

test('joining guard rejects malformed, foreign, over-budget or unretained source data', () => {
  for (const change of [v => {v.source = 'gateway-in-process';}, v => {v.authority_effect = 'activated';},
    v => {v.selected_backend_adapter_id = 'foreign';}, v => {v.runtime_epoch_id = '';},
    v => {v.observed_at_unix_ms = -1;}, v => {v.dsh_web_activity.agents = [];},
    v => {v.dsh_web_activity.omitted_agent_count = 1;}, v => {v.dsh_web_activity.active_agent_count = 2;},
    v => {v.dsh_web_activity.agents[0].thread_ref = 'foreign-thread';},
    v => {v.dsh_web_activity.agents[0].native_turn_state = 'open-observed';},
    v => {v.dsh_web_activity.agents[0].last_turn_evidence = 'model-entry-retained';},
    v => {v.dsh_web_activity.agents[0].are_plan_head.private_prompt = 'synthetic';},
    v => {v.dsh_web_activity.agents[0].are_plan_head.selection_relation = 'different-from-startup';},
    v => {v.synthetic_padding = 'x'.repeat(16 * 1024);}]) {
    const value = fixture(); change(value);
    assert.equal(validDshJoinObservation(value, DSH_JOIN_STAGES[1]), false);
  }
  assert.equal(validDshJoinObservation(null, DSH_JOIN_STAGES[0]), false);
  assert.equal(validDshJoinObservation(fixture(), 'unknown'), false);
});

test('joining guard refuses lost obligations, decisions, false completion and an unrelated active slice', () => {
  for (const changes of [{obligation_count: 30}, {completed_count: 1}, {open_decision_count: 7},
    {active_slice_ordinal: 1}, {posture: 'verified-product-completion'}, {private_reasoning: 'synthetic'}]) {
    const value = fixture(); Object.assign(value.dsh_web_activity.agents[0].are_plan_head.plan_progress, changes);
    assert.equal(validDshJoinObservation(value, DSH_JOIN_STAGES[1]), false);
  }
});
