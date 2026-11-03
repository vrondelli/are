import assert from 'node:assert/strict';
import {createHash, createHmac} from 'node:crypto';
import {chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {connect} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createGatewayProviderEndpointService, createGatewayProviderEndpointClient,
  loadGatewayProviderSelection, GATEWAY_PROVIDER_SERVICE_LIMITS} from '../index.mjs';
import {canonicalJson} from '../src/canonical.mjs';
import {prepareCodexIntentLifecycle} from '../src/intent-lifecycle.mjs';
import {managedGatewayProviderArgs, verifyManagedGatewayProviderReadiness} from '../bin/are-managed-session.mjs';

const token = 'c'.repeat(64);
const keys = ['intent_provider', 'correction_provider', 'semantic_input_provider', 'objective_provider'];
const tick = () => new Promise(accept => setTimeout(accept, 10));
async function until(predicate) {for (let n = 0; n < 200; n++) {if (predicate()) return; await tick();} assert.fail('fixture wait timed out');}
function fixture(t, {backend = 'codex', handlers = {}, timeout_ms = 2000, max_in_flight = 2, max_frame_bytes = 8192} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'are-service250-')); chmodSync(root, 0o700);
  const consumer = backend === 'dsh' ? 'dsh:web-host' : 'codex:human-chat';
  const socket_path = process.platform === 'win32' ? '\\\\.\\pipe\\are-service-' + createHash('sha256').update(root).digest('hex').slice(0, 20)
    : join(root, 'service.sock');
  const selection = {schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: backend,
    socket_path, bindings: [{consumer_id: consumer, lane: 'interaction-bound', providers: keys, requirement_seed: 'none'}],
    limits: {timeout_ms, max_frame_bytes, max_in_flight}};
  const path = join(root, 'selection.json'); writeFileSync(path, JSON.stringify(selection), {mode: 0o600});
  const selected = loadGatewayProviderSelection({selection_path: path,
    selection_sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
    loaded_profile: {gateway: {allowed_clients: [{consumer_id: consumer, lane: 'interaction-bound'}]}}, backend_agent: backend});
  const calls = [];
  const provider_bindings = new Map([[consumer, {lane: 'interaction-bound', providers: Object.fromEntries(keys.map(kind => [kind,
    (input, options) => {calls.push({kind, input, options}); return handlers[kind] ? handlers[kind](input, options)
      : {fixture: true, kind, input};}]))}]]);
  const service = createGatewayProviderEndpointService({selected, token, provider_bindings});
  const clients = [];
  const client = () => {const value = createGatewayProviderEndpointClient({selected, token}); clients.push(value); return value;};
  const initial = client(), providers = initial.bindings().get(consumer).providers;
  t.after(async () => {for (const value of clients) value.close(); await service.close(); rmSync(root, {recursive: true, force: true});});
  return {root, path, socket_path, selected, selection, consumer, calls, service, client, initial, providers, provider_bindings};
}
const code = expected => error => error.code === 'gateway.provider-' + expected;

for (const backend of ['codex', 'dsh']) test('actual explicit service supplies all four callbacks for ' + backend + ' without model/native calls', async t => {
  const h = fixture(t, {backend});
  assert.equal(h.service.inspect().status, 'not-started'); assert.equal(existsSync(h.socket_path), false);
  const ready = await h.service.start(); assert.equal(ready.status, 'listening');
  assert.equal((await h.service.start()).status, 'listening');
  if (process.platform !== 'win32') assert.equal(statSync(h.socket_path).mode & 0o777, 0o600);
  for (const kind of keys) {
    const input = {request: 'supplied offline request', nested: [false, null, '日本語 🦉']};
    assert.deepEqual(await h.providers[kind](input), {fixture: true, kind, input});
  }
  assert.equal(h.calls.length, 4); assert.ok(h.calls.every(row => Object.isFrozen(row.input)));
  assert.ok(h.calls.every(row => row.options.consumer_id === h.consumer && row.options.lane === 'interaction-bound'));
  await until(() => h.service.inspect().active_request_count === 0);
  const observed = h.service.inspect(); assert.equal(observed.request_record_count, 4);
  assert.equal(observed.qualification, 'unqualified'); assert.equal(observed.authority_effect, 'none');
  assert.ok(!JSON.stringify(observed).includes(token)); assert.ok(!JSON.stringify(observed).includes(h.root));
  assert.ok(!JSON.stringify(observed).includes('supplied offline request'));
  assert.deepEqual(observed.service_limits, GATEWAY_PROVIDER_SERVICE_LIMITS);
  console.log(JSON.stringify({provider_service_backend: backend, deterministic_callbacks: 4, model_calls: 0, native_launches: 0,
    qualification: observed.qualification, replay_scope: observed.replay_scope}));
});

test('service refuses forged owner selection and incomplete or foreign handler scopes before listening', t => {
  const h = fixture(t);
  const create = provider_bindings => createGatewayProviderEndpointService({selected: h.selected, token, provider_bindings});
  assert.throws(() => createGatewayProviderEndpointService({selected: structuredClone(h.selected), token,
    provider_bindings: h.provider_bindings}), code('selection-owner-verification-required'));
  assert.throws(() => create(new Map()), code('service-bindings-invalid'));
  assert.throws(() => create(new Map([[h.consumer, {lane: 'plan-bound', providers: h.provider_bindings.get(h.consumer).providers}]])),
    code('service-bindings-invalid'));
  const extra = new Map(h.provider_bindings); extra.set('foreign', extra.get(h.consumer));
  assert.throws(() => create(extra), code('service-bindings-invalid'));
  const changed = new Map([[h.consumer, {lane: 'interaction-bound', providers: {...h.provider_bindings.get(h.consumer).providers,
    shell: () => assert.fail('not selected')}}]]);
  assert.throws(() => create(changed), code('service-bindings-invalid'));
  assert.equal(existsSync(h.socket_path), false); assert.equal(h.calls.length, 0);
});

test('startup refuses changed pins and existing paths without taking over or removing them', async t => {
  const h = fixture(t);
  writeFileSync(h.path, JSON.stringify({...h.selection, limits: {...h.selection.limits, timeout_ms: 1}}));
  await assert.rejects(h.service.start(), code('selection-pin-mismatch'));
  assert.equal(h.service.inspect().status, 'faulted'); assert.equal(h.calls.length, 0);
  if (process.platform !== 'win32') {
    const other = fixture(t); writeFileSync(other.socket_path, 'keep existing owner');
    await assert.rejects(other.service.start(), code('service-path-exists'));
    await other.service.close(); assert.equal(readFileSync(other.socket_path, 'utf8'), 'keep existing owner');
  }
});

test('completed exact input replays across fresh clients without a second handler invocation', async t => {
  const h = fixture(t); await h.service.start();
  const input = {request: 'same exact input', request_ref: 'one'};
  const first = await h.providers.intent_provider(input);
  const next = h.client().bindings().get(h.consumer).providers;
  assert.deepEqual(await next.intent_provider(input), first);
  assert.equal(h.calls.length, 1); assert.equal(h.service.inspect().request_record_count, 1);
  assert.equal(h.service.inspect().replay_scope, 'current-service-generation-only');
  assert.deepEqual(await next.intent_provider({...input, request_ref: 'two'}), {fixture: true, kind: 'intent_provider',
    input: {...input, request_ref: 'two'}});
  assert.equal(h.calls.length, 2);
});

test('uncertain handler outcome quarantines service and clients; late success does not become confirmed', async t => {
  let resolveHandler;
  const h = fixture(t, {timeout_ms: 100, handlers: {intent_provider: () => new Promise(accept => {resolveHandler = accept;})}});
  await h.service.start();
  const pending = h.providers.intent_provider({request: 'bounded uncertain outcome'});
  const rejected = assert.rejects(pending, code('delivery-unconfirmed'));
  await until(() => Boolean(resolveHandler)); await rejected;
  await until(() => h.service.inspect().reconciliation_required);
  assert.equal(h.initial.inspect().status, 'reconciliation-required');
  assert.equal(h.service.inspect().uncertain_request_count, 1);
  assert.equal(h.calls[0].options.signal.aborted, true);
  resolveHandler({late: 'not acknowledged'}); await until(() => h.service.inspect().active_request_count === 0);
  assert.equal(h.service.inspect().retained_result_bytes, 0);
  assert.equal(h.service.inspect().uncertain_request_count, 1);
  const fresh = h.client().bindings().get(h.consumer).providers;
  await assert.rejects(fresh.intent_provider({request: 'do not retry'})); assert.equal(h.calls.length, 1);
});

test('handler errors and oversized results refuse rather than fabricating successful evidence', async t => {
  for (const handler of [() => {throw Error('private secret failure');}, () => 'x'.repeat(8192)]) {
    const h = fixture(t, {handlers: {semantic_input_provider: handler}}); await h.service.start();
    await assert.rejects(h.providers.semantic_input_provider({turn: 'one'}), code('delivery-unconfirmed'));
    await until(() => h.service.inspect().reconciliation_required);
    assert.equal(h.calls.length, 1); assert.equal(h.service.inspect().retained_result_bytes, 0);
    assert.equal(JSON.stringify(h.service.inspect()).includes('private secret'), false);
  }
});

test('selected record ceilings never silently evict replay evidence', async t => {
  const h = fixture(t); await h.service.start();
  for (let n = 0; n < GATEWAY_PROVIDER_SERVICE_LIMITS.request_records; n++) {
    await h.providers.intent_provider({request_ref: String(n)});
  }
  assert.equal(h.service.inspect().request_record_count, 128); assert.equal(h.calls.length, 128);
  await assert.rejects(h.providers.intent_provider({request_ref: 'overflow'}), code('delivery-unconfirmed'));
  assert.equal(h.service.inspect().request_record_count, 128); assert.equal(h.calls.length, 128);
  assert.equal(h.service.inspect().reconciliation_required, false, 'Capacity rejection never invokes a handler.');
  const next = h.client().bindings().get(h.consumer).providers;
  await next.intent_provider({request_ref: '0'}); assert.equal(h.calls.length, 128);
});

test('unauthenticated or noncanonical hello never reaches a handler', async t => {
  const h = fixture(t); await h.service.start();
  const hello = {schema_version: 'are.gateway-provider-hello/v1', nonce: 'd'.repeat(64), selection_digest: h.selected.selection_digest,
    consumer_id: h.consumer, lane: 'interaction-bound', provider_kind: 'intent_provider'};
  const sign = value => ({...value, signature: createHmac('sha256', token).update(canonicalJson(value)).digest('hex')});
  const invalid = [{...sign(hello), signature: '0'.repeat(64)}, sign({...hello, consumer_id: 'foreign'})];
  for (const text of [...invalid.map(row => canonicalJson(row) + '\n'), JSON.stringify(sign(hello), null, 2) + '\n']) {
    await new Promise((accept, reject) => {
      const socket = connect(h.socket_path); const timer = setTimeout(() => {socket.destroy(); reject(Error('raw fixture timeout'));}, 2000);
      socket.on('connect', () => socket.write(text)); socket.on('error', () => {});
      socket.once('close', () => {clearTimeout(timer); accept();});
    });
  }
  assert.equal(h.calls.length, 0); assert.equal(h.service.inspect().request_record_count, 0);
});

test('explicit close stops admission and preserves unknown delivery instead of restarting it', async t => {
  let release;
  const h = fixture(t, {handlers: {objective_provider: () => new Promise(accept => {release = accept;})}});
  await h.service.start(); const pending = h.providers.objective_provider({request: 'close while pending'});
  const rejected = assert.rejects(pending, code('delivery-unconfirmed')); await until(() => Boolean(release));
  await h.service.close(); await rejected;
  assert.equal(h.service.inspect().status, 'closed'); assert.equal(h.service.inspect().uncertain_request_count, 1);
  release({late: true}); await until(() => h.service.inspect().active_request_count === 0);
  assert.equal(h.service.inspect().retained_result_bytes, 0);
  assert.equal((await h.service.close()).status, 'closed');
  await assert.rejects(h.service.start(), code('service-closed'));
});

test('actual intent and correction owners consume service callbacks without a fake peer or model', async t => {
  const h = fixture(t, {handlers: {
    intent_provider: input => ({objective: input.objective_hint ?? input.request, target: 'offline-supplied-owner', disposition: 'act'}),
    correction_provider: () => 'none',
  }});
  await h.service.start();
  const input = {configuration: {enabled: true}, request_ref: 'service250:first',
    message: {params: {input: [{type: 'text', text: 'Describe one bounded feature.'}]}},
    intent_provider: h.providers.intent_provider, correction_provider: h.providers.correction_provider};
  const first = await prepareCodexIntentLifecycle(input);
  assert.equal(first.ok, true, JSON.stringify(first.reason_codes));
  const second = await prepareCodexIntentLifecycle({...input, request_ref: 'service250:second', previous_contract: first.intent_contract});
  assert.equal(second.ok, true, JSON.stringify(second.reason_codes));
  assert.equal(first.intent_contract.objective, 'Describe one bounded feature.');
  assert.equal(h.calls.filter(row => row.kind === 'intent_provider').length, 2);
  assert.equal(h.calls.filter(row => row.kind === 'correction_provider').length, 1);
});

test('actual retained-result byte ceiling reserves capacity before invoking a handler', async t => {
  const h = fixture(t, {timeout_ms: 10000, max_frame_bytes: 1048576,
    handlers: {semantic_input_provider: () => 'x'.repeat(900000)}});
  await h.service.start();
  for (let n = 0; n < 4; n++) assert.equal((await h.providers.semantic_input_provider({request_ref: String(n)})).length, 900000);
  assert.equal(h.calls.length, 4);
  await assert.rejects(h.providers.semantic_input_provider({request_ref: 'overflow'}), code('delivery-unconfirmed'));
  assert.equal(h.calls.length, 4); assert.equal(h.service.inspect().request_record_count, 4);
  assert.ok(h.service.inspect().retained_result_bytes >= 3600000);
  assert.ok(h.service.inspect().retained_result_bytes <= GATEWAY_PROVIDER_SERVICE_LIMITS.retained_result_bytes);
  assert.equal(h.service.inspect().reconciliation_required, false);
});

test('selection drift after callback execution withholds its result and preserves unknown delivery', async t => {
  const h = fixture(t, {handlers: {semantic_input_provider: () => {
    writeFileSync(h.path, JSON.stringify({...h.selection, limits: {...h.selection.limits, timeout_ms: 1}}));
    return {must_not_be_acknowledged: true};
  }}});
  await h.service.start();
  await assert.rejects(h.providers.semantic_input_provider({request_ref: 'one'}), code('delivery-unconfirmed'));
  assert.equal(h.calls.length, 1); assert.equal(h.service.inspect().retained_result_bytes, 0);
  assert.equal(h.service.inspect().uncertain_request_count, 1);
});

test('service connection ceiling rejects excess work before dispatching another callback', async t => {
  const releases = [];
  const h = fixture(t, {max_in_flight: 2, handlers: {intent_provider: () => new Promise(accept => releases.push(accept))}});
  await h.service.start();
  const first = h.providers.intent_provider({request_ref: 'first'});
  const other = h.client().bindings().get(h.consumer).providers;
  const second = other.intent_provider({request_ref: 'second'});
  await until(() => releases.length === 2);
  const extra = h.client().bindings().get(h.consumer).providers;
  await assert.rejects(extra.intent_provider({request_ref: 'third'}));
  assert.equal(h.calls.length, 2); assert.equal(h.service.inspect().active_request_count, 2);
  releases[0]({result: 'first'}); releases[1]({result: 'second'});
  assert.deepEqual(await first, {result: 'first'}); assert.deepEqual(await second, {result: 'second'});
  await until(() => h.service.inspect().active_request_count === 0);
  assert.equal(h.service.inspect().reserved_result_bytes, 0);
});

test('managed gateway readiness still declares a selected client, not an automatically active service', async t => {
  const h = fixture(t); const config = {providerSelection: h.selected};
  assert.deepEqual(managedGatewayProviderArgs(config), ['--provider-endpoint-selection', h.path,
    '--provider-endpoint-selection-sha256', h.selected.selection_sha256]);
  verifyManagedGatewayProviderReadiness(config, {provider_endpoint: h.initial.inspect()});
  await h.service.start();
  verifyManagedGatewayProviderReadiness(config, {provider_endpoint: h.initial.inspect()});
  assert.throws(() => verifyManagedGatewayProviderReadiness(config, {provider_endpoint: h.service.inspect()}),
    /gateway-provider-binding-mismatch/);
  assert.equal(h.calls.length, 0, 'Readiness does not probe or invoke providers.');
});

// Open Questions: cross-generation durable reconciliation, interpreter/source
// qualification, Windows named-pipe ACLs and actual managed service launch remain on the complete roadmap.
