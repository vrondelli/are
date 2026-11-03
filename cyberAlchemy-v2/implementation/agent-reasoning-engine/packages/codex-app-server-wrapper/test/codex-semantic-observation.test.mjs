import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from 'node:net';
import {digestValue} from '../src/canonical.mjs';
import {emptyCodexSemanticObservation, validCodexSemanticObservation, observeCodexSemanticCheckpoints} from '../src/codex-semantic-observation.mjs';
import {projectWrapperReasoningThreads, projectGatewayThreadObservation} from '../src/thread-observation.mjs';
import {readGatewayThreadObservation} from '../src/thread-observation-client.mjs';
import {THREAD_OBSERVATION_RESPONSE_SCHEMA} from '../src/gateway.mjs';

const h = c => c.repeat(64), id = 'private-thread', ref = `backend-thread:${digestValue(id)}`;
function fixture() {
  const state = {schema_version: 'are.codex-semantic-turn-state/v1', thread_id: id,
    reasoning_checkpoint_digest: h('a'), raw_request: 'PRIVATE', rpc_id: 245};
  const event = {event_kind: 'semantic-turn-state-prepared', event_digest: h('b'),
    content: {state, state_digest: digestValue(state)}};
  const checkpoint = {checkpoint_kind: 'before-model-request', checkpoint_digest: h('c'),
    subject_digest: digestValue(state), epoch_digest: h('d')};
  const result = {schema_version: 'are.codex-semantic-completion/v1', disposition: 'evaluated',
    evaluator_calls: 1, authority_effect: 'none'};
  result.summary_digest = digestValue(result);
  const entry = {event: {event_digest: h('e'), sequence: 5}, checkpoint: {checkpoint_digest: h('f')},
    frontier: {frontier_digest: h('a'), state: {schema_version: 'are.codex-completion-frontier-state/v1',
      thread_id: id, semantic_completion: result}}};
  const ledger = {snapshot: () => [event], checkpoints: () => [checkpoint],
    getEpoch: () => ({event_digests: [event.event_digest]}), frontiers: () => [entry]};
  return {state, event, checkpoint, result, entry, ledger};
}
const active = {thread_ref: ref, phase: 'turn-active', checkpoint_digest: h('a')};
const completed = {thread_ref: ref, phase: 'turn-completed', checkpoint_digest: h('f'), latest_frontier_digest: h('a')};

test('closed optional content-free contract validates every truthful retained stage', () => {
  const f = fixture();
  for (const status of ['disabled', 'not-retained', 'unavailable']) assert.equal(validCodexSemanticObservation(emptyCodexSemanticObservation(ref, status)), true);
  for (const thread of [active, completed]) {
    const row = observeCodexSemanticCheckpoints({ledger: f.ledger, enabled: true, thread_id: id, thread});
    assert.equal(validCodexSemanticObservation(row, ref), true);
    assert.doesNotMatch(JSON.stringify(row), /PRIVATE|private-thread|raw_request/);
    for (const patch of [{raw_reasoning: 'secret'}, {status: 'running'}, {authority_effect: 'grant'},
      {thread_ref: `backend-thread:${h('c')}`}, {checkpoint_digest: null}, {source: 'transport'}]) {
      assert.equal(validCodexSemanticObservation({...row, ...patch}, ref), false);
    }
  }
  assert.equal(validCodexSemanticObservation(null), true);
  assert.equal(validCodexSemanticObservation(undefined), true);
});

for (const [name, mutate, thread] of [
  ['prepared state drift', f => {f.state.raw_request = 'changed';}, active],
  ['wrong current checkpoint', f => {f.state.reasoning_checkpoint_digest = h('b');}, active],
  ['wrong preparation checkpoint', f => {f.checkpoint.subject_digest = h('a');}, active],
  ['unsealed preparation event', f => {f.ledger.getEpoch = () => ({event_digests: []});}, active],
  ['duplicate preparation proofs', f => {f.ledger.checkpoints = () => [f.checkpoint, f.checkpoint];}, active],
  ['wrong retained completion thread', f => {f.entry.frontier.state.thread_id = 'foreign';}, completed],
  ['uncheckpointed completion result', f => {f.entry.checkpoint.checkpoint_digest = h('a');}, completed],
  ['completion summary drift', f => {f.result.evaluator_calls = 0;}, completed],
  ['duplicate completion proofs', f => {f.ledger.frontiers = () => [f.entry, f.entry];}, completed],
  ['unreadable owner', f => {f.ledger.frontiers = () => {throw Error('private');};}, completed],
]) test(name + ' does not become retained semantic evidence', () => {
  const f = fixture(); mutate(f);
  const row = observeCodexSemanticCheckpoints({ledger: f.ledger, enabled: true, thread_id: id, thread});
  assert.ok(['not-retained', 'unavailable'].includes(row.status));
  assert.equal(row.result_digest, null);
  assert.equal(row.evaluator_calls, null);
});

test('recovery and disabled states never claim evaluation activity or terminal semantic success', () => {
  const f = fixture();
  const read = (thread, enabled = true) => observeCodexSemanticCheckpoints({ledger: f.ledger, enabled, thread_id: id, thread});
  assert.equal(read({...active, phase: 'recovery-unverified'}).status, 'preparation-retained');
  assert.equal(read({...active, phase: 'recovery-terminal'}).status, 'not-retained');
  assert.equal(read(completed, false).status, 'disabled');
});

test('actual wrapper and gateway projections retain the closed semantic row and reject a foreign join', () => {
  const f = fixture();
  const input = {pending: [{thread_id: id, reasoning_epoch_digest: h('d'), reasoning_checkpoint_digest: h('a')}],
    semantic_observer: (thread_id, thread) => observeCodexSemanticCheckpoints({ledger: f.ledger, enabled: true, thread_id, thread})};
  const rows = projectWrapperReasoningThreads(input);
  const gatewayInput = {runtime_epoch_id: 'offline-epoch', observed_at_unix_ms: 1000,
    sessions: [{consumer_id: 'private-consumer', threads: rows}]};
  const projected = projectGatewayThreadObservation(gatewayInput);
  assert.equal(projected.threads[0].semantic_evaluation.status, 'preparation-retained');
  const foreign = {...rows[0], semantic_evaluation: {...rows[0].semantic_evaluation, thread_ref: `backend-thread:${h('b')}`}};
  assert.throws(() => projectGatewayThreadObservation({...gatewayInput, sessions: [{consumer_id: 'fixture', threads: [foreign]}]}), /semantic.observation-invalid/);
});

test('authenticated actual thread reader carries semantic checkpoints and refuses mixed or private payloads', async () => {
  const f = fixture();
  const threads = projectWrapperReasoningThreads({pending: [{thread_id: id, reasoning_epoch_digest: h('d'), reasoning_checkpoint_digest: h('a')}],
    semantic_observer: (thread_id, thread) => observeCodexSemanticCheckpoints({ledger: f.ledger, enabled: true, thread_id, thread})});
  const valid = projectGatewayThreadObservation({runtime_epoch_id: 'fixture-epoch', observed_at_unix_ms: Date.now(),
    sessions: [{consumer_id: 'fixture-consumer', threads}]});
  let observation = valid;
  const token = 'p'.repeat(32);
  const server = createServer(socket => socket.once('data', bytes => {
    const request = JSON.parse(bytes.toString()); assert.equal(request.token, token);
    socket.end(JSON.stringify({schema_version: THREAD_OBSERVATION_RESPONSE_SCHEMA, nonce: request.nonce,
      authority_effect: 'none', observation}) + '\n');
  }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const options = {socket_path: `tcp://127.0.0.1:${server.address().port}`, token};
    assert.equal((await readGatewayThreadObservation(options)).threads[0].semantic_evaluation.status, 'preparation-retained');
    for (const patch of [{thread_ref: `backend-thread:${h('b')}`}, {raw_reasoning: 'PRIVATE'}, {status: 'running'}]) {
      observation = {...valid, threads: [{...valid.threads[0], semantic_evaluation: {...valid.threads[0].semantic_evaluation, ...patch}}]};
      await assert.rejects(readGatewayThreadObservation(options), /incompatible/);
    }
    const {semantic_evaluation, ...legacy} = valid.threads[0];
    observation = {...valid, threads: [legacy]};
    assert.equal((await readGatewayThreadObservation(options)).threads[0].semantic_evaluation, undefined);
  } finally {await new Promise(resolve => server.close(resolve));}
});
