import assert from 'node:assert/strict';
import {fork, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import * as api from '../src/gateway-provider-endpoint.mjs';
import {createManagedPlanContextProvider} from '../src/managed-plan-context.mjs';
import {prepareCodexIntentLifecycle} from '../src/intent-lifecycle.mjs';
import {backendEnvironment, GATEWAY_PRIVATE_ENV_KEYS} from '../src/backend-environment.mjs';
import {managedGatewayProviderArgs, verifyManagedGatewayProviderReadiness} from '../bin/are-managed-session.mjs';

const token = 'a'.repeat(64);
const providers = ['intent_provider', 'correction_provider', 'semantic_input_provider', 'objective_provider'];
const profile = {gateway: {allowed_clients: [{consumer_id: 'codex:human-chat', lane: 'interaction-bound'}]}};
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const code = expected => error => error.code === `gateway.provider-${expected}`;
function fixture(t, {behavior = 'normal', limits = {}, seed = 'none'} = {}) {
  const home = mkdtempSync(join(tmpdir(), 'are-ipc235-'));
  const children = [];
  t.after(async () => {
    for (const child of children) {
      if (child.exitCode === null) {
        const exited = once(child, 'exit');
        child.kill(); await exited;
      }
    }
    rmSync(home, {recursive: true, force: true});
  });
  const path = join(home, 'selection.json');
  const selection = {schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: 'codex',
    socket_path: process.platform === 'win32' ? `\\\\.\\pipe\\are-fixture-${sha(home).slice(0, 20)}` : join(home, 'p.sock'),
    bindings: [{consumer_id: 'codex:human-chat', lane: 'interaction-bound', providers, requirement_seed: seed}],
    limits: {timeout_ms: 800, max_frame_bytes: 8192, max_in_flight: 2, ...limits}};
  const write = value => {writeFileSync(path, JSON.stringify(value), {mode: 0o600}); return sha(readFileSync(path));};
  const pin = write(selection);
  const load = (value = selection, options = {}) => api.loadGatewayProviderSelection({selection_path: path,
    selection_sha256: write(value), loaded_profile: profile, backend_agent: 'codex', ...options});
  const selected = api.loadGatewayProviderSelection({selection_path: path, selection_sha256: pin,
    loaded_profile: profile, backend_agent: 'codex'});
  const client = api.createGatewayProviderEndpointClient({selected, token});
  t.after(() => client.close());
  const binding = client.bindings(seed === 'none' ? {} : {selected_plan: {provider: () => {throw Error('not-selected');}}})
    .get('codex:human-chat').providers;
  const messages = [];
  async function peer() {
    const child = fork(new URL('./fixtures/provider-endpoint-peer.mjs', import.meta.url), [],
      {stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: {PATH: process.env.PATH}});
    children.push(child);
    const ready = new Promise((accept, reject) => {
      const timer = setTimeout(() => reject(Error('fixture-peer-timeout')), 5000);
      child.on('message', message => {messages.push(message); if (message.kind === 'ready') {clearTimeout(timer); accept();}});
      child.once('exit', () => {clearTimeout(timer); reject(Error('fixture-peer-exited'));});
    });
    child.send({socket_path: selection.socket_path, token, selection_digest: selected.selection_digest,
      row: selection.bindings[0], behavior});
    await ready;
    return child;
  }
  return {home, path, pin, selection, selected, load, write, client, binding, peer, messages};
}
const tick = () => new Promise(resolveTick => setTimeout(resolveTick, 20));
async function waitRequest(messages) {
  for (let index = 0; index < 100; index++) {if (messages.some(row => row.kind === 'request')) return; await tick();}
  assert.fail('fixture request not observed');
}

test('selection is explicit pinned private data and cannot be forged by JSON cloning', t => {
  const f = fixture(t);
  assert.throws(() => api.createGatewayProviderEndpointClient({selected: JSON.parse(JSON.stringify(f.selected)), token}),
    code('selection-owner-verification-required'));
  assert.throws(() => api.createGatewayProviderEndpointClient({selected: f.selected, token: 'weak'}), code('token-invalid'));
  assert.throws(() => f.load(f.selection, {selection_sha256: '0'.repeat(64)}), code('selection-pin-mismatch'));
  assert.throws(() => f.load(f.selection, {selection_sha256: null}), code('selection-pin-required'));
  assert.throws(() => f.load({...f.selection, backend_agent: 'dsh'}), code('selection-shape-invalid'));
  assert.throws(() => f.load({...f.selection, module_path: '/tmp/provider.mjs'}), code('selection-shape-invalid'));
  assert.equal(f.client.inspect().status, 'selected-unprobed');
  assert.equal(f.client.inspect().qualification, 'unqualified');
  assert.equal(JSON.stringify(f.client.inspect()).includes(token), false);
  assert.equal(JSON.stringify(f.client.inspect()).includes(f.home), false);
});

test('selection rejects undeclared scopes, duplicate callbacks and asynchronous seeding', t => {
  const f = fixture(t), row = f.selection.bindings[0];
  for (const change of [{consumer_id: 'other'}, {lane: 'plan-bound'}, {providers: [...providers, 'intent_provider']},
    {providers: ['requirement_seed_provider']}, {requirement_seed: 'remote'}, {providers: [], requirement_seed: 'none'}]) {
    assert.throws(() => f.load({...f.selection, bindings: [{...row, ...change}]}), code('selection-binding-invalid'));
  }
  assert.throws(() => f.load({...f.selection, limits: {...f.selection.limits, timeout_ms: 30001}}), code('selection-shape-invalid'));
});

test('all four callback keys preserve JSON payloads through Node process IPC without token or pre-auth context', async t => {
  const f = fixture(t); await f.peer();
  for (const key of providers) {
    const input = {request: 'Define one bounded feature.', state: {consumer_ref: 'codex:human-chat'},
      completion_message: {params: {threadId: 'fixture'}}, nested: [false, null, 3]};
    const result = await f.binding[key](input);
    assert.deepEqual(result, {fixture: true, provider_kind: key, input});
    assert.equal(Object.isFrozen(result), true);
  }
  assert.equal(f.messages.filter(row => row.kind === 'request').length, 4);
  assert.ok(f.messages.filter(row => row.kind === 'hello').every(row => !row.has_input && !row.token_on_wire));
  assert.ok(f.messages.filter(row => row.kind === 'request').every(row => !row.token_on_wire));
  assert.equal(f.client.inspect().active_request_count, 0);
  assert.equal(f.client.inspect().transport_observation, 'reply-verified-at-call');
  assert.equal(f.client.inspect().qualification, 'unqualified');
});

test('failed peer authentication sends no provider input and permits no assumed readiness', async t => {
  const f = fixture(t, {behavior: 'bad-auth'}); await f.peer();
  await assert.rejects(f.binding.intent_provider({private_context: 'must-stay-local'}), code('peer-authentication-failed'));
  await tick();
  assert.equal(f.messages.some(row => row.kind === 'request'), false);
  assert.equal(f.client.inspect().status, 'selected-unprobed');
});

test('actual gateway intent caller and correction owner work over IPC with absent optional fields', async t => {
  const f = fixture(t, {behavior: 'intent-candidate'}); await f.peer();
  const input = {configuration: {enabled: true}, request_ref: 'fixture-intent:first',
    message: {params: {input: [{type: 'text', text: 'Describe one bounded feature.'}]}},
    intent_provider: f.binding.intent_provider, correction_provider: f.binding.correction_provider};
  const first = await prepareCodexIntentLifecycle(input);
  assert.equal(first.ok, true, JSON.stringify(first.reason_codes));
  const second = await prepareCodexIntentLifecycle({...input, request_ref: 'fixture-intent:second',
    previous_contract: first.intent_contract});
  assert.equal(second.ok, true, JSON.stringify(second.reason_codes));
  await tick();
  const intent = f.messages.find(row => row.kind === 'request' && row.provider_kind === 'intent_provider');
  assert.equal(Object.hasOwn(intent.input, 'objective_hint'), false);
  assert.equal(Object.hasOwn(intent.input, 'source_refs'), false);
  assert.equal(f.messages.filter(row => row.kind === 'request' && row.provider_kind === 'correction_provider').length, 1);
  assert.equal(first.intent_contract.objective, 'Describe one bounded feature.');
});

for (const behavior of ['wrong-nonce', 'wrong-input', 'wrong-request', 'wrong-scope', 'oversized', 'malformed', 'duplicate-key', 'trailing']) {
  test(`${behavior} response quarantines uncertain delivery without retry`, async t => {
    const f = fixture(t, {behavior}); await f.peer();
    await assert.rejects(f.binding.intent_provider({request: 'fixture'}), code('delivery-unconfirmed'));
    assert.equal(f.client.inspect().status, 'reconciliation-required');
    await assert.rejects(f.binding.intent_provider({request: 'second'}), code('reconciliation-required'));
    await tick();
    assert.equal(f.messages.filter(row => row.kind === 'connection').length, 1);
  });
}

for (const behavior of ['stall-response', 'no-eof', 'slow-chunks']) {
  test(`${behavior} obeys one cumulative deadline, not a sliding idle timer`, async t => {
    const f = fixture(t, {behavior, limits: {timeout_ms: 120}}); await f.peer();
    const start = performance.now();
    await assert.rejects(f.binding.intent_provider({request: 'fixture'}), code('delivery-unconfirmed'));
    assert.ok(performance.now() - start < 1500);
    assert.equal(f.client.inspect().active_request_count, 0);
  });
}

test('pre-auth timeout has no delivered context or retry', async t => {
  const f = fixture(t, {behavior: 'stall-hello', limits: {timeout_ms: 120}}); await f.peer();
  await assert.rejects(f.binding.intent_provider({request: 'fixture'}), code('deadline-exceeded'));
  assert.equal(f.messages.some(row => row.kind === 'request'), false);
  assert.equal(f.client.inspect().status, 'selected-unprobed');
});

test('aborted input and oversize/non-JSON data refuse before opening a socket', async t => {
  const f = fixture(t); await f.peer();
  const signal = AbortSignal.abort();
  await assert.rejects(f.binding.objective_provider({}, {signal}), code('aborted'));
  await assert.rejects(f.binding.intent_provider({request: 'x'.repeat(8192)}), code('frame-budget-exceeded'));
  await assert.rejects(f.binding.intent_provider({undefined_field: undefined}), code('json-data-required'));
  await assert.rejects(f.binding.intent_provider(JSON.parse('{"__proto__":{"hidden":"must-not-be-dropped"}}')), code('json-data-required'));
  const accessor = {}; Object.defineProperty(accessor, 'value', {enumerable: true, get() {assert.fail('accessor invoked');}});
  await assert.rejects(f.binding.intent_provider(accessor), code('json-data-required'));
  await tick(); assert.equal(f.messages.some(row => row.kind === 'connection'), false);
});

test('in-flight admission, objective AbortSignal and close release resources once', async t => {
  const f = fixture(t, {behavior: 'stall-response', limits: {max_in_flight: 1}}); await f.peer();
  const abort = new AbortController();
  const work = f.binding.objective_provider({request: 'fixture'}, {signal: abort.signal});
  const rejected = assert.rejects(work, code('delivery-unconfirmed'));
  await waitRequest(f.messages);
  await assert.rejects(f.binding.intent_provider({}), code('in-flight-limit'));
  abort.abort(); await rejected;
  assert.equal(f.client.inspect().active_request_count, 0);
  assert.equal(f.client.inspect().transport_observation, 'peer-authenticated-at-call');
  assert.equal(f.client.inspect().qualification, 'unqualified');
  f.client.close();
  await assert.rejects(f.binding.intent_provider({}), code('client-closed'));
  assert.equal(f.client.inspect().status, 'closed');
});

test('close cancels an already delivered invocation without pretending peer work stopped', async t => {
  const f = fixture(t, {behavior: 'stall-response'}); await f.peer();
  const work = f.binding.intent_provider({request: 'fixture'});
  const rejected = assert.rejects(work, code('delivery-unconfirmed'));
  await waitRequest(f.messages); f.client.close(); await rejected;
  assert.equal(f.client.inspect().active_request_count, 0);
});

test('selection drift is rechecked before each callback instead of cached or silently repinned', async t => {
  const f = fixture(t); await f.peer(); f.write({...f.selection, limits: {...f.selection.limits, timeout_ms: 900}});
  await assert.rejects(f.binding.intent_provider({}), code('selection-pin-mismatch'));
  await tick(); assert.equal(f.messages.some(row => row.kind === 'connection'), false);
});

test('POSIX permission and symlink checks reject redirected selection and socket paths', {skip: process.platform === 'win32'}, async t => {
  const f = fixture(t); await f.peer();
  chmodSync(f.path, 0o644); assert.throws(() => f.load(), code('selection-file-invalid')); chmodSync(f.path, 0o600);
  const linked = join(f.home, 'alias.json'); symlinkSync(f.path, linked);
  assert.throws(() => f.load(f.selection, {selection_path: linked}), code('selection-file-invalid'));
  chmodSync(f.selection.socket_path, 0o666);
  await assert.rejects(f.binding.intent_provider({}), code('socket-private-owned-required'));
});

test('selected-plan requirement seed stays synchronous and retains all 35 obligations', t => {
  const f = fixture(t, {seed: 'selected-plan-obligations'});
  assert.throws(() => f.client.bindings(), code('selected-plan-required'));
  const packageRoot = new URL('../', import.meta.url).pathname;
  const selectedPlan = createManagedPlanContextProvider({workspace: resolve(packageRoot, '../../../..'),
    selection_path: resolve(packageRoot, '../dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json')});
  const selected = selectedPlan.provider({thread_ref: 'fixture-scope'}).input;
  const binding = f.client.bindings({selected_plan: selectedPlan}).get('codex:human-chat').providers;
  const seed = binding.requirement_seed_provider({request_ref: 'fixture-request', state: {consumer_ref: 'codex:human-chat',
    scope_ref: 'fixture-scope', state_digest: 'b'.repeat(64), active_objective: {objective_id: 'fixture-objective'}}});
  assert.equal(seed?.then, undefined);
  assert.deepEqual(seed.requirements, selected.feature_obligations.map(row => row.summary).sort());
  assert.equal(seed.requirements.length, 35);
  assert.equal(f.client.inspect().active_request_count, 0);
  assert.throws(() => binding.requirement_seed_provider({state: {consumer_ref: 'other'}}), code('seed-scope-invalid'));
});

test('provider secret is gateway-only and managed args/readiness bind exact selection without claiming health', t => {
  const f = fixture(t), config = {providerSelection: f.selected};
  assert.ok(GATEWAY_PRIVATE_ENV_KEYS.includes(api.GATEWAY_PROVIDER_TOKEN_ENV));
  assert.deepEqual(backendEnvironment({[api.GATEWAY_PROVIDER_TOKEN_ENV]: token, PATH: '/fixture'}), {PATH: '/fixture'});
  assert.deepEqual(managedGatewayProviderArgs(config), ['--provider-endpoint-selection', f.path,
    '--provider-endpoint-selection-sha256', f.pin]);
  assert.deepEqual(managedGatewayProviderArgs({}), []);
  verifyManagedGatewayProviderReadiness(config, {provider_endpoint: f.client.inspect()});
  assert.throws(() => verifyManagedGatewayProviderReadiness(config,
    {provider_endpoint: {...f.client.inspect(), selection_digest: '0'.repeat(64)}}), /gateway-provider-binding-mismatch/);
  assert.throws(() => verifyManagedGatewayProviderReadiness(config,
    {provider_endpoint: {...f.client.inspect(), status: 'ready'}}), /gateway-provider-binding-mismatch/);
  assert.throws(() => verifyManagedGatewayProviderReadiness({}, {provider_endpoint: f.client.inspect()}), /gateway-provider-binding-mismatch/);
});

test('production CLI refuses missing/duplicate selection flags and changed pin before backend inspection', t => {
  const f = fixture(t), cli = new URL('../bin/are-codex-gateway.mjs', import.meta.url).pathname;
  const base = ['--listen', join(f.home, 'gateway.sock'), '--codex-command', join(f.home, 'no-native-backend')];
  const run = args => spawnSync(process.execPath, [cli, ...base, ...args], {cwd: f.home, encoding: 'utf8', timeout: 15000,
    env: {PATH: process.env.PATH, [api.GATEWAY_PROVIDER_TOKEN_ENV]: token}});
  const missing = run(['--provider-endpoint-selection', f.path]);
  assert.equal(missing.status, 2, missing.stderr);
  const duplicate = run(['--provider-endpoint-selection', f.path, '--provider-endpoint-selection', f.path,
    '--provider-endpoint-selection-sha256', f.pin]);
  assert.equal(duplicate.status, 2, duplicate.stderr);
  const changed = run(['--provider-endpoint-selection', f.path, '--provider-endpoint-selection-sha256', '0'.repeat(64)]);
  assert.equal(changed.status, 15, changed.stderr);
  assert.equal(JSON.parse(changed.stderr).reason, 'gateway.provider-selection-pin-mismatch');
  assert.equal((changed.stdout + changed.stderr).includes(token), false);
  assert.equal(f.messages.length, 0);
  const source = readFileSync(cli, 'utf8');
  assert.ok(source.indexOf('delete process.env[key]') < source.indexOf('const hostCatalogVerification'));
});

test('serializer rejects aggregate byte, depth, node and prototype-setter hazards without dropping data', () => {
  assert.throws(() => api.encodeGatewayProviderFrame({a: 'x'.repeat(600), b: 'x'.repeat(600)}, 1024), code('frame-budget-exceeded'));
  assert.throws(() => api.encodeGatewayProviderFrame(JSON.parse('{"__proto__":{"dropped":true}}')), code('json-data-required'));
  assert.throws(() => api.encodeGatewayProviderFrame(Array(32769).fill(null)), code('input-budget-exceeded'));
  let deep = null; for (let index = 0; index < 66; index++) deep = {value: deep};
  assert.throws(() => api.encodeGatewayProviderFrame(deep), code('input-budget-exceeded'));
});
