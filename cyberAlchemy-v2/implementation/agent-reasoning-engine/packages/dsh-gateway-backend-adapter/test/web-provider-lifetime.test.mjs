import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createDshOwnedProviderLifetime} from '../src/web-provider-lifetime.mjs';
import {dshOwnedProviderConsumer, loadDshOwnedProviderSelection} from '../src/web-provider-selection.mjs';
import {parseDshWebHostArgs, preflightDshWebHost, runDshWebHost} from '../bin/are-dsh-web-host.mjs';
import {createGatewayProviderEndpointClient} from '../../codex-app-server-wrapper/src/gateway-provider-endpoint.mjs';
import {managedProviderSocketPath} from '../../codex-app-server-wrapper/src/managed-provider-lifetime.mjs';

const token = 'd'.repeat(64), binding_digest = 'e'.repeat(64);
const manifest = JSON.parse(readFileSync(new URL('../config/dsh-host-owned-managed-provider252.parent.candidate.json', import.meta.url)));
// Exact valid declared ancestor only, not current graph/native qualification.
// Source graph verification is separately exercised by dsh-graph-successor.
function fixture(t, handler = input => ({fixture: true, input})) {
  const home = mkdtempSync(join(tmpdir(), 'are-dsh-life253-'));
  const consumer = dshOwnedProviderConsumer(home), path = join(home, 'provider.json');
  const value = {schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: 'dsh',
    socket_path: managedProviderSocketPath(home),
    bindings: [{consumer_id: consumer, lane: 'interaction-bound', providers: ['objective_provider'], requirement_seed: 'none'}],
    limits: {timeout_ms: 2000, max_frame_bytes: 8192, max_in_flight: 2}};
  writeFileSync(path, JSON.stringify(value), {mode: 0o600});
  const descriptor = {workspace: home, selection_path: path,
    selection_sha256: createHash('sha256').update(readFileSync(path)).digest('hex')};
  const selected = {home, workspace: home, providerSelection: descriptor, semanticSelection: null};
  const calls = [], owned = [], clients = [];
  const options = {provider_service: {binding_digest, provider_bindings: new Map([[consumer,
    {lane: 'interaction-bound', providers: {objective_provider(input, context) {
      calls.push(context); return handler(input, context);
    }}}]])}};
  const lifetime = (overrides = {}) => {const owner = createDshOwnedProviderLifetime({selected, manifest, token, options, ...overrides});
    owned.push(owner); return owner;};
  const client = () => {const service = createGatewayProviderEndpointClient({selected: loadDshOwnedProviderSelection(descriptor).selected, token});
    clients.push(service); return service.bindings().get(consumer).providers.objective_provider;};
  t.after(async () => {for (const c of clients) c.close(); for (const o of owned) await o.close(); rmSync(home, {recursive: true, force: true});});
  return {home, consumer, selected, options, calls, lifetime, client, value,
    journal: join(home, 'provider-state/provider-requests.jsonl'), lock: join(home, 'provider-state/provider-writer.lock')};
}

test('Host owner binds exact DSH consumer/graph, stays inactive and replays completed work after restart', async t => {
  const h = fixture(t), first = h.lifetime();
  assert.equal(first.inspect().status, 'prepared'); assert.equal(existsSync(h.journal), false);
  assert.equal(first.inspect().runtime_bundle_digest, null);
  assert.equal(first.inspect().runtime_graph_digest, manifest.material_digest);
  await first.start(); assert.equal(h.calls.length, 0);
  const run = h.client(); assert.deepEqual(await run({id: 'owned-input'}), {fixture: true, input: {id: 'owned-input'}});
  await first.close(); const next = h.lifetime(); await next.start(); await h.client()({id: 'owned-input'});
  assert.equal(h.calls.length, 1); assert.equal(next.inspect().service.request_record_count, 1);
  const observed = JSON.stringify(next.inspect());
  assert.ok(!observed.includes(h.home)); assert.ok(!observed.includes(token)); assert.ok(!observed.includes('owned-input'));
  assert.equal(next.inspect().qualification, 'unqualified'); assert.equal(next.inspect().authority_effect, 'none');
});

test('disabled and external modes do not start, probe or close an externally owned service', async t => {
  const h = fixture(t), before = readdirSync(h.home);
  const external = h.lifetime({options: {}}); assert.equal((await external.start()).status, 'external-unprobed');
  assert.equal(external.stopped, null); await external.close(); assert.deepEqual(readdirSync(h.home), before);
  const disabled = h.lifetime({selected: {...h.selected, providerSelection: null}, options: {}});
  assert.equal((await disabled.start()).status, 'disabled'); assert.equal(h.calls.length, 0);
});

test('closed options, wrong socket/owner and altered graph refuse without journal creation', t => {
  const h = fixture(t);
  for (const options of [{unexpected: true}, {get provider_service() {throw new Error('never read');}},
    {provider_service: {...h.options.provider_service, binding_digest: 'bad'}}]) {
    assert.throws(() => h.lifetime({options}), /lifetime-options-invalid/);
  }
  assert.throws(() => h.lifetime({manifest: {...manifest, material_digest: '0'.repeat(64)}}));
  assert.throws(() => h.lifetime({selected: {...h.selected, providerSelection: null}}), /requires-pinned-selection/);
  const foreign = new Map([['browser-forged', h.options.provider_service.provider_bindings.get(h.consumer)]]);
  assert.throws(() => h.lifetime({options: {provider_service: {...h.options.provider_service, provider_bindings: foreign}}}), /service-bindings-invalid/);
  const selection_path = h.selected.providerSelection.selection_path;
  writeFileSync(selection_path, JSON.stringify({...h.value, socket_path: join(h.home, 'foreign.sock')}), {mode: 0o600});
  const descriptor = {...h.selected.providerSelection,
    selection_sha256: createHash('sha256').update(readFileSync(selection_path)).digest('hex')};
  assert.throws(() => h.lifetime({selected: {...h.selected, providerSelection: descriptor}}), /owned-socket-binding-mismatch/);
  assert.equal(existsSync(h.journal), false);
});

test('held writer refuses startup, preserves live ownership and never invokes a provider', async t => {
  const h = fixture(t), first = h.lifetime(); await first.start(); const held = readFileSync(h.lock);
  const second = h.lifetime(); await assert.rejects(second.start(), /journal-writer-held/);
  assert.deepEqual(readFileSync(h.lock), held); assert.equal(first.inspect().status, 'ready'); assert.equal(h.calls.length, 0);
});

test('unavailable service stops readiness; durable unknown work refuses a subsequent owner', async t => {
  const h = fixture(t, () => {throw new Error('private callback detail');}), owner = h.lifetime();
  await owner.start(); const ready = assert.rejects(owner.wait(new Promise(() => {})), /service-unavailable/);
  await assert.rejects(h.client()({id: 'uncertain'}));
  await ready; assert.equal(await owner.stopped, 'provider-service');
  assert.equal(owner.inspect().status, 'faulted'); await owner.close();
  await assert.rejects(h.lifetime().start(), /service-reconciliation-required/);
  assert.equal(h.calls.length, 1);
});

test('actual Host entry refuses malformed ownership before native imports, gateway and service files', async t => {
  const h = fixture(t), input = parseDshWebHostArgs(['--home', h.home, '--workspace', h.home]);
  const before = readdirSync(h.home), output = [];
  await assert.rejects(runDshWebHost(input, {write: x => output.push(x)}, {unexpected: true}), error => {
    assert.equal(error.record?.phase, 'validating-input'); return true;
  });
  assert.deepEqual(readdirSync(h.home), before); assert.deepEqual(output, []); assert.equal(h.calls.length, 0);
  assert.equal(preflightDshWebHost(input).home, h.home);
  const previous = process.env.ARE_GATEWAY_PROVIDER_TOKEN;
  try {
    process.env.ARE_GATEWAY_PROVIDER_TOKEN = token;
    const ownedInput = {...input, provider_endpoint_selection: h.selected.providerSelection.selection_path,
      provider_endpoint_selection_sha256: h.selected.providerSelection.selection_sha256};
    await assert.rejects(runDshWebHost(ownedInput, {write: x => output.push(x)}, {unexpected: true}), error => {
      assert.equal(error.record?.phase, 'validating-input'); return true;
    });
    assert.equal(process.env.ARE_GATEWAY_PROVIDER_TOKEN, undefined);
    assert.deepEqual(readdirSync(h.home), before); assert.deepEqual(output, []); assert.equal(h.calls.length, 0);
  } finally {
    if (previous === undefined) delete process.env.ARE_GATEWAY_PROVIDER_TOKEN;
    else process.env.ARE_GATEWAY_PROVIDER_TOKEN = previous;
  }
});

test('actual Host source verifies before start/import, retains async construction and closes consumers first', () => {
  const source = readFileSync(new URL('../bin/are-dsh-web-host.mjs', import.meta.url), 'utf8');
  assert.ok(source.indexOf('const verified = await verifyDshGraphManifest') < source.indexOf('await providerLifetime.start()'));
  assert.ok(source.indexOf('await providerLifetime.start()') < source.indexOf('import(pathToFileURL(join(dshRoot'));
  assert.ok(source.indexOf('await providerLifetime.start()') < source.indexOf('store = await createDshWebGatewayJournalWorker'));
  assert.match(source, /host = await nativeAdoption\.construct\(runProfile/u);
  assert.doesNotMatch(source, /host\?\.shutdown\.shutdown|nativeSignalListeners/u);
  assert.ok(source.indexOf('assertDshOwnedNativeManifest(manifest)') < source.indexOf('await providerLifetime.start()'));
  assert.ok(source.indexOf('() => nativeAdoption.close()') < source.indexOf('() => store?.close()'));
  assert.ok(source.indexOf('() => store?.close()') < source.indexOf('() => providerLifetime.close()'));
  assert.match(source, /provider_service: providerLifetime\.inspect\(\)/u);
  assert.match(source, /providerLifetime\.stopped \? \[providerLifetime\.stopped\]/u);
  assert.match(source, /parentStop\.close\(\)/u);
  assert.ok(source.indexOf('() => companion?.close()') < source.indexOf('() => observationServer?.close()'));
  assert.match(source, /parentStop\.stopped/u);
  assert.doesNotMatch(source, /setInterval/u);
});

// Open Questions: native happy-path/late-construction cleanup are not exercised
// here; supplied deterministic callbacks are not a qualified interpreter.
