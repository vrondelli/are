import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {emptyDshSemanticObservation, validDshSemanticObservation} from '../src/dsh-semantic-observation.mjs';
import {readAdapterObservation} from '../src/adapter-observation-client.mjs';
import {createDshWebAdapterObservationServer, projectDshWebActivity, projectDshWebAdapterObservation}
  from '../../dsh-gateway-backend-adapter/src/web-adapter-observation.mjs';

const identity = {thread_ref: `backend-thread:${'a'.repeat(64)}`, binding_id: 'private-binding', generation: 1};
const empty = status => emptyDshSemanticObservation(identity, status);
export const semanticFixture = (status = 'result-retained') => ({...empty('not-retained'), status,
  checkpoint_digest: 'b'.repeat(64), preparation_event_digest: 'c'.repeat(64),
  attempt_event_digest: status === 'preparation-retained' ? null : 'd'.repeat(64),
  completion_event_digest: status === 'result-retained' ? 'e'.repeat(64) : null,
  outcome: status === 'result-retained' ? 'evaluated' : null, evaluator_calls: status === 'result-retained' ? 1 : null});

test('semantic checkpoint contract distinguishes unknown counts from genuine retained evidence', () => {
  for (const status of ['disabled', 'not-retained', 'unavailable']) assert.equal(validDshSemanticObservation(empty(status)), true);
  for (const status of ['preparation-retained', 'attempt-retained', 'result-retained']) assert.equal(validDshSemanticObservation(semanticFixture(status)), true);
  assert.equal(validDshSemanticObservation({...semanticFixture(), outcome: 'block', evaluator_calls: 0}), true);
  assert.equal(validDshSemanticObservation({...semanticFixture(), outcome: 'not-applicable', evaluator_calls: 0}), true);
  assert.doesNotMatch(JSON.stringify(empty('disabled')), /private-binding/);
  assert.notEqual(emptyDshSemanticObservation({...identity, generation: 2}, 'not-retained').binding_digest, empty('not-retained').binding_digest);
});

for (const patch of [{prompt: 'private'}, {raw_reasoning: 'private'}, {status: 'running'}, {authority_effect: 'approved'},
  {source: 'metadata'}, {generation: 0}, {generation: 1.5}, {thread_ref: 'foreign'}, {binding_digest: 'wrong'},
  {checkpoint_digest: null}, {preparation_event_digest: null}, {attempt_event_digest: null}, {completion_event_digest: null},
  {evaluator_calls: 0}, {evaluator_calls: 2}, {outcome: 'improvement-proved'}]) test('semantic closed contract refuses ' + JSON.stringify(patch), () => {
  assert.equal(validDshSemanticObservation({...semanticFixture(), ...patch}), false);
});

test('semantic-rich Agent rows keep complete checkpoints within the unchanged observer budget', () => {
  const records = Array.from({length: 16}, (_, index) => {
    const thread_ref = `backend-thread:${(index + 1).toString(16).padStart(64, '0')}`;
    return {status: 'active', thread_ref, semantic_evaluation: {...semanticFixture(), thread_ref}};
  });
  const activity = projectDshWebActivity({agent_records: records, host_observations: []});
  assert.equal(activity.agents.length + activity.omitted_agent_count, 16);
  assert.ok(activity.agents.every(row => validDshSemanticObservation(row.semantic_evaluation)));
  const full = projectDshWebAdapterObservation({runtime_epoch_id: 'x'.repeat(256), gateway_healthy: true,
    host_running: true, faulted: false, quarantined: false, dsh_web_activity: activity});
  assert.ok(Buffer.byteLength(JSON.stringify({schema_version: 'are.adapter-observation-response/v1',
    nonce: 'n'.repeat(128), observation: full})) < 16 * 1024);
});

test('authenticated shared reader rejects malformed or foreign semantic rows rather than stripping them', async t => {
  const home = mkdtempSync(join(tmpdir(), 'are-semantic-observation-')), socket_path = join(home, 'o.sock');
  const token = 'offline-semantic-observer-only-'.repeat(2);
  const observation = () => projectDshWebAdapterObservation({runtime_epoch_id: 'semantic-contract-fixture', gateway_healthy: true,
    host_running: true, faulted: false, quarantined: false, dsh_web_activity: projectDshWebActivity({agent_records: [
      {status: 'active', thread_ref: identity.thread_ref, semantic_evaluation: semanticFixture()}], host_observations: []})});
  let patch = null;
  const server = await createDshWebAdapterObservationServer({path: socket_path, token, observe() {
    const value = structuredClone(observation());
    if (patch) Object.assign(value.dsh_web_activity.agents[0].semantic_evaluation, patch);
    return value;
  }});
  t.after(async () => {try {await server.close();} finally {rmSync(home, {recursive: true, force: true});}});
  assert.deepEqual((await readAdapterObservation({socket_path, token})).dsh_web_activity.agents[0].semantic_evaluation, semanticFixture());
  for (const next of [{prompt: 'private'}, {thread_ref: `backend-thread:${'f'.repeat(64)}`}, {status: 'running'},
    {authority_effect: 'approved'}, {checkpoint_digest: null}, {evaluator_calls: 2}]) {
    patch = next; await assert.rejects(readAdapterObservation({socket_path, token}), /adapter.observation-incompatible/);
  }
});
