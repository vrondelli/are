import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createGatewayWrapperFactory, createPersistentGateway, projectAdapterObservation, readAdapterObservation} from '../index.mjs';
import {ADAPTER_OBSERVATION_RESPONSE_SCHEMA} from '../src/gateway.mjs';
import {readProviderHandoffObservation, validProviderHandoffObservation} from '../src/provider-handoff-observation.mjs';
import {createGatewayProviderEndpointClient, loadGatewayProviderSelection} from '../src/gateway-provider-endpoint.mjs';

const features = {intent_compilation_enabled: true, semantic_evaluation_enabled: true,
  objective_resolution_enabled: false, requirement_tracking_enabled: false};
function factoryFixture({bound = true, enabled = true} = {}) {
  let effects = 0;
  const callback = () => {effects++; throw Error('observation invoked a provider or constructor');};
  const profile = {profile_id: 'observer-only', turn_bindings: {}, interaction_learning: {enabled: false},
    reasoning_state: {ledger_id: 'observer-only'}, intent_compilation: {enabled}, semantic_evaluation: {enabled},
    gateway: {reasoning_state: {mode: 'process-memory'}, allowed_clients: [
      {consumer_id: 'private-consumer-do-not-project', lane: 'interaction-bound'}]}};
  const factory = createGatewayWrapperFactory({loaded: {decision_profile: {}, semantic_profile: {},
    definition_catalog: {}, ontology_snapshot: {}, source_snapshot: [], context_source_provider: callback},
    effective_profile: profile, backend_agent: 'codex', module_port: {}, continuity_provider: callback,
    wrapper_constructor: callback, provider_bindings: bound ? new Map([['private-consumer-do-not-project',
      {lane: 'interaction-bound', providers: {intent_provider: callback, semantic_input_provider: callback}}]]) : undefined});
  return {factory, effects: () => effects};
}
function endpoint(status = 'selected-unprobed', transport = 'not-observed', active = 0) {
  return {schema_version: 'are.gateway-provider-endpoint/v1', status, selection_digest: 'a'.repeat(64),
    selection_sha256: 'b'.repeat(64), backend_agent: 'codex', active_request_count: active,
    limits: {timeout_ms: 1000, max_frame_bytes: 4096, max_in_flight: 2},
    transport_observation: transport, qualification: 'unqualified', authority_effect: 'none'};
}

test('real factory observation separates declared flags from explicit bindings and never invokes them', () => {
  for (const [bound, enabled] of [[true, true], [true, false], [false, true]]) {
    const f = factoryFixture({bound, enabled});
    const summary = readProviderHandoffObservation({factory: f.factory});
    assert.equal(validProviderHandoffObservation(summary), true);
    assert.equal(summary.endpoint_status, 'disabled');
    assert.equal(summary.explicit_callback_count, bound ? 2 : 0);
    assert.equal(summary.binding_status, bound ? 'explicit-bindings-present' : 'none-bound');
    assert.equal(summary.features.intent_compilation_enabled, enabled);
    assert.equal(summary.features.semantic_evaluation_enabled, enabled);
    assert.equal(f.effects(), 0);
    assert.equal(Object.isFrozen(summary.features), true);
    assert.doesNotMatch(JSON.stringify(summary), /private-consumer|provider_kind|selection_digest|selection_sha256|token|socket|prompt/);
  }
});

test('missing, accessor, throwing, malformed, asynchronous and opaque inspection report unknown rather than zero', () => {
  let accessorCalls = 0;
  const accessor = () => {};
  Object.defineProperty(accessor, 'inspectProviderBindings', {get() {accessorCalls++; throw Error('private');}});
  const f = factoryFixture();
  const bad = fn => Object.assign(() => {}, {inspectProviderBindings: fn});
  for (const factory of [undefined, () => {}, accessor, bad(() => {throw Error('private');}),
    bad(() => ({})), bad(() => Promise.reject(Error('private'))),
    bad(() => ({...f.factory.inspectProviderBindings(), consumer_count: 99})),
    new Proxy(() => {}, {getOwnPropertyDescriptor() {throw Error('private');}})]) {
    const result = readProviderHandoffObservation({factory});
    assert.equal(result.binding_status, 'unavailable');
    assert.equal(result.explicit_callback_count, null);
    assert.equal(result.features, null);
    assert.equal(validProviderHandoffObservation(result), true);
    assert.doesNotMatch(JSON.stringify(result), /private/);
  }
  assert.equal(accessorCalls, 0);
});

test('transport states are bounded client observations, not reasoning qualification', () => {
  const {factory} = factoryFixture();
  for (const state of [endpoint(), endpoint('selected-transport-observed', 'peer-authenticated-at-call', 1),
    endpoint('selected-transport-observed', 'reply-verified-at-call'),
    endpoint('reconciliation-required', 'peer-authenticated-at-call', 1), endpoint('closed', 'reply-verified-at-call')]) {
    const result = readProviderHandoffObservation({factory, endpoint_inspector: () => state});
    assert.equal(validProviderHandoffObservation(result), true);
    assert.equal(result.endpoint_status, state.status);
    assert.equal(result.transport_observation, state.transport_observation);
    assert.equal(result.active_request_count, state.active_request_count);
    assert.equal(result.qualification, 'unqualified');
    assert.equal(result.authority_effect, 'none');
  }
  for (const inspect of [() => {throw Error('private');}, () => Promise.reject(Error('private')),
    () => ({...endpoint(), limits: {...endpoint().limits, max_in_flight: 17}}),
    () => endpoint('selected-unprobed', 'reply-verified-at-call'),
    () => endpoint('closed', 'reply-verified-at-call', 1),
    () => endpoint('reconciliation-required', 'not-observed')]) {
    const result = readProviderHandoffObservation({factory, endpoint_inspector: inspect});
    assert.equal(result.endpoint_status, 'unavailable');
    assert.equal(result.active_request_count, null);
    assert.equal(result.explicit_callback_count, 2, 'valid captured bindings survive endpoint inspection failure');
  }
});

test('closed public shape refuses extra data, false qualification and invalid counts', () => {
  const base = readProviderHandoffObservation({factory: factoryFixture().factory});
  for (const patch of [{prompt: 'private'}, {authority_effect: 'granted'}, {qualification: 'qualified'},
    {active_request_count: 1}, {active_request_count: -1}, {active_request_count: 17},
    {explicit_callback_count: 641}, {explicit_callback_count: null}, {binding_status: 'none-bound'},
    {features: {...features, arbitrary: true}}, {features: {...features, intent_compilation_enabled: 1}},
    {endpoint_status: 'ready'}, {transport_observation: 'unavailable'}]) {
    assert.equal(validProviderHandoffObservation({...base, ...patch}), false, JSON.stringify(patch));
  }
});

test('actual owner-verified endpoint client inspection stays unprobed until transport and reports close', () => {
  const directory = mkdtempSync(join(tmpdir(), 'are-provider-inspect-'));
  let client;
  try {
    const selectionPath = join(directory, 'selection.json');
    const selection = {schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: 'codex',
      socket_path: join(directory, 'not-listening.sock'), bindings: [{consumer_id: 'private-consumer-do-not-project',
        lane: 'interaction-bound', providers: ['intent_provider'], requirement_seed: 'none'}],
      limits: {timeout_ms: 1000, max_frame_bytes: 4096, max_in_flight: 2}};
    writeFileSync(selectionPath, JSON.stringify(selection), {mode: 0o600});
    const selected = loadGatewayProviderSelection({selection_path: selectionPath,
      selection_sha256: createHash('sha256').update(readFileSync(selectionPath)).digest('hex'),
      loaded_profile: {gateway: {allowed_clients: [{consumer_id: 'private-consumer-do-not-project', lane: 'interaction-bound'}]}},
      backend_agent: 'codex'});
    client = createGatewayProviderEndpointClient({selected, token: 'a'.repeat(64)});
    const f = factoryFixture();
    const read = () => readProviderHandoffObservation({factory: f.factory, endpoint_inspector: client.inspect});
    assert.equal(read().endpoint_status, 'selected-unprobed');
    assert.equal(read().transport_observation, 'not-observed');
    assert.equal(read().active_request_count, 0);
    client.close();
    assert.equal(read().endpoint_status, 'closed');
    assert.equal(read().qualification, 'unqualified');
    assert.equal(f.effects(), 0);
    assert.doesNotMatch(JSON.stringify(read()), /selection.json|not-listening|private-consumer/);
  } finally {client?.close(); rmSync(directory, {recursive: true, force: true});}
});

test('actual private gateway socket projects captured factory/current inspector without opening a backend', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'are-provider-observer-'));
  const token = 'observer-fixture-only-token-32-bytes';
  const f = factoryFixture();
  let state = endpoint();
  const options = {listen_path: join(directory, 'g.sock'), observation_listen_path: join(directory, 'o.sock'),
    observation_token: token, wrapper_factory: f.factory, provider_endpoint_inspector: () => state,
    spawn_impl() {throw Error('native backend forbidden');}};
  const gateway = createPersistentGateway(options);
  options.wrapper_factory = () => {throw Error('retargeted factory forbidden');};
  try {
    await gateway.start();
    for (const next of [endpoint(), endpoint('selected-transport-observed', 'reply-verified-at-call', 1),
      endpoint('reconciliation-required', 'peer-authenticated-at-call')]) {
      state = next;
      const result = await readAdapterObservation({socket_path: join(directory, 'o.sock'), token});
      assert.equal(result.provider_handoff.endpoint_status, state.status);
      assert.equal(result.provider_handoff.active_request_count, state.active_request_count);
      assert.equal(result.provider_handoff.explicit_callback_count, 2);
      assert.equal(result.backend.status, 'not-observed');
      assert.equal(result.host_task_control.status, 'unverified');
      assert.deepEqual(gateway.inspect().sessions, []);
      assert.equal(f.effects(), 0);
    }
  } finally {await gateway.close(); rmSync(directory, {recursive: true, force: true});}
});

test('actual observer reader preserves legacy absence and refuses a malformed present field', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'are-provider-reader-'));
  const token = 'observer-fixture-only-token-32-bytes';
  const base = projectAdapterObservation({runtime_epoch_id: 'fixture-epoch', backend_adapter_id: 'fixture-agent/v1',
    observed_at_unix_ms: Date.now(), started: true, sessions: [], faulted_session_present: false,
    incomplete_history_audit_present: false, backend_capabilities: {operations: {turn_start: 'unknown',
      turn_interrupt: 'unknown', turn_steer: 'unknown', thread_resume: 'unknown', thread_compact: 'unknown',
      effect_requests: 'unknown'}, history_persistence: 'unknown'}});
  let observation = base;
  const sockets = new Set();
  const server = createServer(socket => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket));
    socket.once('data', bytes => {const request = JSON.parse(bytes.toString());
      socket.end(JSON.stringify({schema_version: ADAPTER_OBSERVATION_RESPONSE_SCHEMA, nonce: request.nonce, observation}) + '\n');});
  });
  try {
    await new Promise((resolve, reject) => {server.once('error', reject); server.listen(join(directory, 'o.sock'), resolve);});
    const legacy = await readAdapterObservation({socket_path: join(directory, 'o.sock'), token});
    assert.equal(Object.hasOwn(legacy, 'provider_handoff'), false);
    observation = {...base, provider_handoff: {endpoint_status: 'ready'}};
    await assert.rejects(readAdapterObservation({socket_path: join(directory, 'o.sock'), token}), /adapter.observation-incompatible/);
    assert.throws(() => projectAdapterObservation({...base, sessions: [], provider_handoff: null}), /provider-handoff-invalid/);
  } finally {for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve));
    rmSync(directory, {recursive: true, force: true});}
});
