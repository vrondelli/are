import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {createManagedGatewayProviderLifetime, createGatewayProviderEndpointClient,
  loadGatewayProviderSelection, managedProviderSocketPath} from '../index.mjs';
import {compileRepositoryRuntimeBundle} from '../src/repository-runtime-bundle.mjs';
import {parseManagedSessionArgs, preflightManagedSession, runManagedSession,
  verifyManagedGatewayProviderReadiness} from '../bin/are-managed-session.mjs';

const token = 'c'.repeat(64), binding_digest = 'b'.repeat(64);
const keys = ['intent_provider', 'correction_provider', 'semantic_input_provider', 'objective_provider'];
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
async function until(predicate) {for (let n = 0; n < 300; n++) {if (predicate()) return; await tick();} assert.fail('offline wait exceeded');}
function fixture(t, backend = 'codex', handler = (input, kind) => ({fixture: true, input, kind})) {
  const root = mkdtempSync(join(tmpdir(), 'are-life252-')), state = join(root, 'state'); mkdirSync(state, {mode: 0o700});
  const consumer = backend === 'codex' ? 'codex:human-chat' : 'dsh:web-host';
  const path = join(state, 'selection.json'), socket_path = managedProviderSocketPath(state);
  const value = {schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: backend, socket_path,
    bindings: [{consumer_id: consumer, lane: 'interaction-bound', providers: keys, requirement_seed: 'none'}],
    limits: {timeout_ms: 2000, max_frame_bytes: 8192, max_in_flight: 2}};
  writeFileSync(path, JSON.stringify(value), {mode: 0o600});
  const selected = loadGatewayProviderSelection({selection_path: path,
    selection_sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
    loaded_profile: {gateway: {allowed_clients: [{consumer_id: consumer, lane: 'interaction-bound'}]}}, backend_agent: backend});
  // Synthetic bundle label only for owner mechanics; actual managed preflight
  // below uses a verified compiled portable bundle, never this label as proof.
  const config = {providerSelection: selected, stateDir: state, runtimeBundle: join(root, 'fixture-only-bundle'),
    runtimeBundleDigest: 'a'.repeat(64)};
  const calls = [], lifetimes = [], clients = [];
  const provider_bindings = new Map([[consumer, {lane: 'interaction-bound', providers: Object.fromEntries(keys.map(kind => [kind,
    (input, options) => {calls.push({kind, options}); return handler(input, kind, options);}]))}]]);
  const options = {provider_service: {provider_bindings, binding_digest}};
  const lifetime = (overrides = {}) => {const owner = createManagedGatewayProviderLifetime({config, token, options, ...overrides});
    lifetimes.push(owner); return owner;};
  const client = () => {const value = createGatewayProviderEndpointClient({selected, token}); clients.push(value);
    return value.bindings().get(consumer).providers;};
  t.after(async () => {for (const client of clients) client.close(); for (const value of lifetimes) await value.close();
    rmSync(root, {recursive: true, force: true});});
  return {root, state, path, socket_path, selected, config, options, calls, consumer, lifetime, client,
    journal: join(state, 'provider-state', 'provider-requests.jsonl'), lock: join(state, 'provider-state', 'provider-writer.lock')};
}
const code = suffix => error => error.code === 'gateway.provider-' + suffix;

for (const backend of ['codex', 'dsh']) test('explicit managed lifetime is inactive, starts real service and replays after restart for ' + backend, async t => {
  const h = fixture(t, backend), first = h.lifetime();
  assert.equal(first.inspect().status, 'prepared'); assert.equal(existsSync(h.journal), false); assert.equal(existsSync(h.socket_path), false);
  let stopped = false; first.stopped.then(() => {stopped = true;}); await tick(); assert.equal(stopped, false);
  const ready = await first.start(); assert.equal(ready.status, 'ready'); assert.equal(ready.service.status, 'listening');
  assert.equal(h.calls.length, 0); assert.equal(ready.qualification, 'unqualified'); assert.equal(ready.authority_effect, 'none');
  assert.equal((await first.start()).status, 'ready');
  for (const kind of keys) assert.deepEqual(await h.client()[kind]({id: 'exact-one'}), {fixture: true, input: {id: 'exact-one'}, kind});
  await first.close(); assert.equal(await first.stopped, 'provider-service'); assert.equal(existsSync(h.lock), false);
  const next = h.lifetime(); await next.start();
  for (const kind of keys) await h.client()[kind]({id: 'exact-one'});
  assert.equal(h.calls.length, 4); assert.equal(next.inspect().service.request_record_count, 4);
  const observed = JSON.stringify(next.inspect()); assert.ok(!observed.includes(h.root)); assert.ok(!observed.includes(token));
  assert.ok(!observed.includes('exact-one')); assert.equal(next.inspect().runtime_bundle_digest, h.config.runtimeBundleDigest);
  await assert.rejects(first.start(), /managed-session.provider-lifetime-closed/);
});

test('absent owned option preserves disabled/external-unprobed defaults without opening or closing an external service', async t => {
  const h = fixture(t), before = readdirSync(h.state);
  const external = h.lifetime({options: {}}); assert.equal((await external.start()).ownership, 'external');
  assert.equal(external.inspect().status, 'external-unprobed'); assert.equal(external.stopped, null);
  await external.close(); assert.deepEqual(readdirSync(h.state), before); assert.equal(h.calls.length, 0);
  const disabled = h.lifetime({config: {...h.config, providerSelection: null}, options: {}});
  assert.equal((await disabled.start()).status, 'disabled'); assert.equal(disabled.stopped, null);
});

test('closed host options, real selection ownership, pinned bundle and managed socket boundary are enforced before effects', t => {
  const h = fixture(t);
  assert.throws(() => h.lifetime({options: {provider_service: h.options.provider_service, fallback_model: 'no'}}), /lifetime-options-invalid/);
  assert.throws(() => h.lifetime({options: {get provider_service() {assert.fail('must not invoke accessor');}}}), /lifetime-options-invalid/);
  assert.throws(() => h.lifetime({options: {provider_service: {...h.options.provider_service, loader: () => {}}}}), /lifetime-options-invalid/);
  assert.throws(() => h.lifetime({options: {provider_service: {...h.options.provider_service, binding_digest: 'invalid'}}}), /lifetime-options-invalid/);
  assert.throws(() => h.lifetime({config: {...h.config, runtimeBundle: null}}), /requires-pinned-selection/);
  assert.throws(() => h.lifetime({config: {...h.config, providerSelection: null}}), /requires-pinned-selection/);
  assert.throws(() => h.lifetime({config: {...h.config, providerSelection: structuredClone(h.selected)}}), code('selection-owner-verification-required'));
  assert.throws(() => h.lifetime({config: {...h.config, stateDir: h.root}}), /owned-socket-binding-mismatch/);
  assert.equal(existsSync(h.journal), false); assert.equal(h.calls.length, 0);
});

test('captured handler functions are not retargeted by later Host map mutation', async t => {
  const h = fixture(t), first = h.lifetime();
  h.options.provider_service.provider_bindings.get(h.consumer).providers.intent_provider = () => assert.fail('late mutation');
  h.options.provider_service.binding_digest = 'e'.repeat(64);
  await first.start(); await h.client().intent_provider({id: 'captured'});
  assert.equal(h.calls.length, 1); assert.equal(first.inspect().service.durability.binding_digest, binding_digest);
});

test('event-driven service quarantine stops supervision without a poller and preserves unresolved work', async t => {
  const h = fixture(t, 'codex', () => {throw new Error('private callback detail');}); const first = h.lifetime(); await first.start();
  await assert.rejects(h.client().intent_provider({id: 'failure'}), code('delivery-unconfirmed'));
  assert.equal(await first.stopped, 'provider-service'); assert.equal(first.inspect().status, 'faulted');
  assert.equal(first.inspect().service.uncertain_request_count, 1); assert.ok(!JSON.stringify(first.inspect()).includes('private callback'));
  await first.close(); await assert.rejects(h.lifetime().start(), code('service-reconciliation-required'));
  assert.equal(h.calls.length, 1);
});

test('provider failure also breaks a pending child-readiness wait before managed ready can be announced', async t => {
  const h = fixture(t, 'codex', () => {throw new Error('supplied offline failure');}), first = h.lifetime();
  assert.throws(() => first.assertReady(), /provider-service-unavailable/); await first.start();
  let finishReadiness; const readiness = new Promise(resolve => {finishReadiness = resolve;});
  const guarded = assert.rejects(first.wait(readiness), /provider-service-unavailable/);
  await assert.rejects(h.client().intent_provider({id: 'startup-failure'}), code('delivery-unconfirmed'));
  await guarded; assert.throws(() => first.assertReady(), /provider-service-unavailable/);
  finishReadiness({late_ready: true}); assert.equal(first.inspect().status, 'faulted');
});

test('owner close aborts admission but does not claim an uncooperative handler has stopped', async t => {
  let release; const h = fixture(t, 'codex', () => new Promise(resolve => {release = resolve;})), first = h.lifetime(); await first.start();
  const request = h.client().intent_provider({id: 'pending'}), rejected = assert.rejects(request, code('delivery-unconfirmed'));
  await until(() => h.calls.length === 1); await first.close(); await rejected;
  assert.equal(first.inspect().status, 'closed'); assert.equal(first.inspect().service.active_request_count, 1);
  assert.equal(first.inspect().service.uncertain_request_count, 1); assert.equal(await first.stopped, 'provider-service');
  release({late: true}); await until(() => first.inspect().service.active_request_count === 0);
  await assert.rejects(h.lifetime().start(), code('service-reconciliation-required'));
});

test('concurrent start and close cannot resurrect the listener or leave an owned writer', async t => {
  const h = fixture(t), first = h.lifetime(); const started = first.start(); const rejected = assert.rejects(started, /closed/);
  await first.close(); await rejected;
  assert.equal(first.inspect().status, 'closed'); assert.equal(existsSync(h.lock), false);
  if (process.platform !== 'win32') assert.equal(existsSync(h.socket_path), false);
  assert.equal(h.calls.length, 0);
});

test('existing journal directory symlink and held writer refuse without automatic takeover', async t => {
  const h = fixture(t), target = join(h.root, 'preserve'); mkdirSync(target, {mode: 0o700});
  symlinkSync(target, join(h.state, 'provider-state'));
  await assert.rejects(h.lifetime().start(), code('journal-directory-invalid')); assert.deepEqual(readdirSync(target), []);
  rmSync(join(h.state, 'provider-state')); const first = h.lifetime(); await first.start(); const bytes = readFileSync(h.lock);
  await assert.rejects(h.lifetime().start(), code('journal-writer-held')); assert.deepEqual(readFileSync(h.lock), bytes);
  assert.equal(h.calls.length, 0);
});

test('client readiness and owned listener readiness remain different observations', async t => {
  const h = fixture(t), first = h.lifetime(); await first.start();
  assert.throws(() => verifyManagedGatewayProviderReadiness(h.config, {provider_endpoint: first.inspect().service}), /binding-mismatch/);
  const client = createGatewayProviderEndpointClient({selected: h.selected, token}); t.after(() => client.close());
  verifyManagedGatewayProviderReadiness(h.config, {provider_endpoint: client.inspect()}); assert.equal(h.calls.length, 0);
});

test('actual managed launcher refuses owned unresolved service and malformed options before native children or model guard', async t => {
  let release; const h = fixture(t, 'codex', () => new Promise(resolve => {release = resolve;}));
  const root = fileURLToPath(new URL('../', import.meta.url)), workspace = join(h.root, 'workspace'), distribution = join(h.root, 'distribution');
  mkdirSync(workspace, {mode: 0o700}); mkdirSync(distribution, {mode: 0o700});
  const bundle = compileRepositoryRuntimeBundle({profile_path: join(root, 'profiles/repository-codex-0162-alpha17.candidate.json'),
    policy_bundle_path: join(root, '../request-decision-router/profiles/cyberalchemy-route-pack-v1.json'),
    repository_root: resolve(root, '../../../../..'), bundle_id: 'managed-provider-lifetime252-offline'});
  assert.equal(bundle.ok, true, JSON.stringify(bundle.reason_codes)); const path = join(distribution, 'runtime.json'); writeFileSync(path, JSON.stringify(bundle.value));
  const input = parseManagedSessionArgs(['--repository-root', workspace, '--codex-command', process.execPath,
    '--state-dir', h.state, '--runtime-bundle', path, '--provider-endpoint-selection', h.path,
    '--provider-endpoint-selection-sha256', h.selected.selection_sha256]);
  const config = preflightManagedSession(input); assert.notEqual(config.runtimeBundleDigest, h.config.runtimeBundleDigest);
  const prior = process.env.ARE_GATEWAY_PROVIDER_TOKEN; process.env.ARE_GATEWAY_PROVIDER_TOKEN = token;
  let output = ''; const sink = {write: value => {output += value;}};
  try {
    await assert.rejects(runManagedSession(input, sink, {provider_service: {...h.options.provider_service, binding_digest: 'bad'}}), /lifetime-options-invalid/);
    const first = h.lifetime({config}); await first.start();
    await assert.rejects(runManagedSession(input, sink, h.options), code('journal-writer-held'));
    const request = h.client().intent_provider({id: 'managed-unresolved'}), rejected = assert.rejects(request, code('delivery-unconfirmed'));
    await until(() => h.calls.length === 1); await first.close(); await rejected;
    await assert.rejects(runManagedSession(input, sink, h.options), code('service-reconciliation-required'));
    assert.equal(output, ''); assert.equal(existsSync(join(h.state, 'gateway.sock')), false);
    assert.equal(existsSync(join(h.state, 'sessions.jsonl')), false);
    release({late: true}); await until(() => first.inspect().service.active_request_count === 0);
  } finally {if (prior === undefined) delete process.env.ARE_GATEWAY_PROVIDER_TOKEN; else process.env.ARE_GATEWAY_PROVIDER_TOKEN = prior;}
});

test('actual managed callsites bind startup, failure supervision, ready observation and consumer-first shutdown', () => {
  const source = readFileSync(new URL('../bin/are-managed-session.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('await providerLifetime.start()'), guard = source.indexOf('await startModelWireGuard', start);
  const launch = source.indexOf('gateway = launch', start), close = source.indexOf('await providerLifetime.close()', launch);
  assert.ok(start >= 0 && guard > start && launch > start);
  assert.ok(close > source.indexOf('await stop(gateway)', launch));
  assert.ok(source.includes('provider_service: providerLifetime.inspect()'));
  assert.ok(source.includes('...(providerLifetime.stopped ? [providerLifetime.stopped] : [])'));
  assert.ok(source.includes('providerLifetime.wait(awaitReady(gateway'));
  assert.ok(source.includes('providerLifetime.wait(awaitReady(client'));
  assert.ok(!source.includes('setInterval(() => providerLifetime'));
});
