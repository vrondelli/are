import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {loadGatewayProviderBootstrap} from '../src/gateway-provider-bootstrap.mjs';
import {createGatewayProviderEndpointClient, loadGatewayProviderSelection} from '../src/gateway-provider-endpoint.mjs';
import {createManagedGatewayProviderLifetime, managedProviderSocketPath} from '../src/managed-provider-lifetime.mjs';
import {createDshOwnedProviderLifetime} from '../../dsh-gateway-backend-adapter/src/web-provider-lifetime.mjs';
import {dshOwnedProviderConsumer} from '../../dsh-gateway-backend-adapter/src/web-provider-selection.mjs';
import {compileRepositoryRuntimeBundle} from '../src/repository-runtime-bundle.mjs';
import {parseManagedSessionArgs, runManagedSession} from '../bin/are-managed-session.mjs';
import {parseDshWebHostArgs, runDshWebHost} from '../../dsh-gateway-backend-adapter/bin/are-dsh-web-host.mjs';

const token = 'f'.repeat(64), hash = value => createHash('sha256').update(value).digest('hex');
const providers = ['intent_provider', 'correction_provider', 'semantic_input_provider', 'objective_provider'];
const graph = JSON.parse(readFileSync(new URL('../../dsh-gateway-backend-adapter/config/dsh-host-owned-managed-provider252.parent.candidate.json', import.meta.url)));
const tick = () => new Promise(resolve => setTimeout(resolve, 5));
async function until(check) {for (let n = 0; n < 500; n++) {if (check()) return; await tick();} assert.fail('offline wait exceeded');}
const source = `globalThis[CONFIG_SLOT].imports++;
export function createAreGatewayProviders(configuration, context) {
  const state = globalThis[configuration.fixture_slot]; state.initializations++;
  if (!Object.isFrozen(configuration) || !Object.isFrozen(context.bindings)) throw Error('not frozen');
  return new Map(context.bindings.map(row => [row.consumer_id, {lane: row.lane,
    providers: Object.fromEntries(row.providers.map(kind => [kind, input => {
      state.calls++; return {fixture: true, kind, input, label: configuration.label};
    }]))}]));
}`;
function fixture(t, backend = 'codex', customSource = null) {
  const root = mkdtempSync(join(tmpdir(), 'are-bootstrap254-')), state = join(root, 'state'), capsule = join(root, 'capsule');
  mkdirSync(state, {mode: 0o700}); mkdirSync(capsule, {mode: 0o700});
  const slot = 'are_fixture_' + randomUUID(), observed = {imports: 0, initializations: 0, calls: 0}; globalThis[slot] = observed;
  const consumer = backend === 'codex' ? 'codex:human-chat' : dshOwnedProviderConsumer(state);
  const selectionPath = join(state, 'providers.json'), entryPath = join(capsule, 'fixture.mjs'), manifestPath = join(capsule, 'bootstrap.json');
  const value = {schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: backend,
    socket_path: managedProviderSocketPath(state), bindings: [{consumer_id: consumer, lane: 'interaction-bound',
      providers: backend === 'codex' ? providers : ['objective_provider'], requirement_seed: 'none'}],
    limits: {timeout_ms: 2000, max_frame_bytes: 8192, max_in_flight: 2}};
  writeFileSync(selectionPath, JSON.stringify(value), {mode: 0o600});
  const descriptor = {workspace: state, selection_path: selectionPath, selection_sha256: hash(readFileSync(selectionPath))};
  const selected = loadGatewayProviderSelection({...descriptor, backend_agent: backend,
    loaded_profile: {gateway: {allowed_clients: [{consumer_id: consumer, lane: 'interaction-bound'}]}}});
  const config = {stateDir: state, providerSelection: selected, runtimeBundle: 'fixture-only-not-a-qualified-capsule', runtimeBundleDigest: 'a'.repeat(64)};
  const manifest = {schema_version: 'are.gateway-provider-bootstrap-selection/v1', backend_agent: backend,
    bindings: value.bindings, entry_file: 'fixture.mjs', entry_sha256: '', configuration: {fixture_slot: slot, label: 'offline-only'},
    review_ref: 'fixture-review', open_questions_ref: 'fixture-questions', qualification: 'unqualified', authority_effect: 'none'};
  const owners = [], clients = [];
  const writeSource = text => {writeFileSync(entryPath, text.replaceAll('CONFIG_SLOT', JSON.stringify(slot)), {mode: 0o600}); manifest.entry_sha256 = hash(readFileSync(entryPath));};
  const writeManifest = () => {writeFileSync(manifestPath, JSON.stringify(manifest), {mode: 0o600});
    return {selection_path: manifestPath, selection_sha256: hash(readFileSync(manifestPath))};};
  writeSource(customSource ?? source); let bootstrapDescriptor = writeManifest();
  const load = (overrides = {}) => loadGatewayProviderBootstrap({descriptor: bootstrapDescriptor, selected, token, ...overrides});
  const lifetime = (overrides = {}) => {
    const options = {provider_bootstrap: bootstrapDescriptor};
    const owner = backend === 'codex' ? createManagedGatewayProviderLifetime({config, token, options, ...overrides})
      : createDshOwnedProviderLifetime({selected: {home: state, workspace: state, providerSelection: descriptor, semanticSelection: null},
        manifest: graph, token, options, ...overrides});
    owners.push(owner); return owner;
  };
  const client = () => {const c = createGatewayProviderEndpointClient({selected, token}); clients.push(c); return c.bindings().get(consumer).providers;};
  t.after(async () => {for (const c of clients) c.close(); for (const o of owners) await o.close();
    delete globalThis[slot]; rmSync(root, {recursive: true, force: true});});
  return {root, state, capsule, slot, observed, config, selected, manifest, entryPath, manifestPath, load, lifetime, client,
    writeSource, writeManifest, repin() {bootstrapDescriptor = writeManifest(); return bootstrapDescriptor;},
    journal: join(state, 'provider-state/provider-requests.jsonl'), lock: join(state, 'provider-state/provider-writer.lock')};
}

for (const backend of ['codex', 'dsh']) test('explicit pinned bootstrap is inactive, starts exact handlers and replays durably for ' + backend, async t => {
  const h = fixture(t, backend), owner = h.lifetime();
  assert.equal(owner.inspect().bootstrap.status, 'prepared'); assert.equal(owner.inspect().service, null);
  assert.equal(existsSync(h.journal), false); assert.equal(h.observed.imports, 0);
  await owner.start(); await owner.start(); assert.equal(h.observed.imports, 1); assert.equal(h.observed.initializations, 1); assert.equal(h.observed.calls, 0);
  const kinds = backend === 'codex' ? providers : ['objective_provider'];
  for (const kind of kinds) assert.deepEqual(await h.client()[kind]({id: 'repeat'}), {fixture: true, kind, input: {id: 'repeat'}, label: 'offline-only'});
  const binding = owner.inspect().service.durability.binding_digest; assert.equal(binding, owner.inspect().bootstrap.binding_digest);
  await owner.close(); const resumed = h.lifetime(); await resumed.start();
  for (const kind of kinds) await h.client()[kind]({id: 'repeat'});
  assert.equal(h.observed.calls, kinds.length); assert.equal(h.observed.imports, 2); assert.equal(h.observed.initializations, 2);
  const observation = JSON.stringify(resumed.inspect());
  for (const privateValue of [h.root, h.slot, token, 'offline-only', 'repeat']) assert.equal(observation.includes(privateValue), false);
  assert.equal(resumed.inspect().bootstrap.sandbox, false); assert.equal(resumed.inspect().bootstrap.dependency_closure, 'unproved');
  assert.equal(resumed.inspect().qualification, 'unqualified'); assert.equal(resumed.inspect().authority_effect, 'none');
});

test('real selection and credential ownership precede any code evaluation', t => {
  const h = fixture(t);
  assert.throws(() => h.load({selected: structuredClone(h.selected)}), /selection-owner-verification-required/);
  assert.throws(() => h.load({token: 'invalid'}), /token-invalid/);
  assert.throws(() => h.load({descriptor: {get selection_path() {assert.fail('accessor executed');}, selection_sha256: 'a'.repeat(64)}}), /selection-invalid/);
  assert.throws(() => h.load({descriptor: {selection_path: h.manifestPath, selection_sha256: Symbol('invalid')}}), /selection-invalid/);
  assert.equal(h.observed.imports, 0); assert.equal(existsSync(h.journal), false);
});

for (const defect of ['backend', 'bindings', 'traversal', 'configuration', 'budget', 'qualification', 'extra', 'missing-bindings']) {
  test('closed bootstrap selection refuses ' + defect + ' without evaluation', t => {
    const h = fixture(t);
    if (defect === 'backend') h.manifest.backend_agent = 'dsh';
    if (defect === 'bindings') h.manifest.bindings = [{...h.manifest.bindings[0], consumer_id: 'foreign'}];
    if (defect === 'traversal') h.manifest.entry_file = '../fixture.mjs';
    if (defect === 'configuration') h.manifest.configuration = [];
    if (defect === 'budget') h.manifest.configuration = {large: 'x'.repeat(32768)};
    if (defect === 'qualification') h.manifest.qualification = 'qualified';
    if (defect === 'extra') h.manifest.fallback_model = 'never';
    if (defect === 'missing-bindings') delete h.manifest.bindings;
    h.repin(); assert.throws(() => h.load()); assert.equal(h.observed.imports, 0); assert.equal(existsSync(h.journal), false);
  });
}

for (const defect of ['symlink', 'hardlink', 'public-file', 'public-parent', 'oversize', 'invalid-utf8', 'pin']) {
  test('bounded private source read refuses ' + defect + ' without evaluation', t => {
    const h = fixture(t);
    if (defect === 'symlink') {const target = join(h.capsule, 'target.mjs'); renameSync(h.entryPath, target); symlinkSync(target, h.entryPath);}
    if (defect === 'hardlink') linkSync(h.entryPath, join(h.capsule, 'link.mjs'));
    if (defect === 'public-file') {if (process.platform === 'win32') return t.skip('POSIX modes are not Windows ACL proof'); chmodSync(h.entryPath, 0o644);}
    if (defect === 'public-parent') {if (process.platform === 'win32') return t.skip('POSIX modes are not Windows ACL proof'); chmodSync(h.capsule, 0o755);}
    if (defect === 'oversize') {h.writeSource('x'.repeat(1048577)); h.repin();}
    if (defect === 'invalid-utf8') {writeFileSync(h.entryPath, Buffer.from([255])); h.manifest.entry_sha256 = hash(readFileSync(h.entryPath)); h.repin();}
    if (defect === 'pin') writeFileSync(h.entryPath, '// different');
    assert.throws(() => h.load()); assert.equal(h.observed.imports, 0); assert.equal(existsSync(h.journal), false);
  });
}

test('changed manifest or source after inspection refuses before module evaluation', async t => {
  const h = fixture(t), owner = h.lifetime(); h.writeSource('// changed');
  await assert.rejects(owner.start(), /bootstrap-initialization-failed/); assert.equal(h.observed.imports, 0);
  assert.equal(owner.inspect().status, 'faulted'); assert.equal(existsSync(h.journal), false);
  const other = fixture(t), otherOwner = other.lifetime(); other.manifest.configuration.label = 'changed'; other.repin();
  await assert.rejects(otherOwner.start(), /bootstrap-initialization-failed/); assert.equal(other.observed.imports, 0);
});

for (const body of ['syntax', 'missing-export', 'throws', 'non-map', 'foreign-map']) {
  test('invalid module/factory ' + body + ' cannot open the service', async t => {
    const cases = {syntax: 'export {{{', 'missing-export': 'export const wrong = true;',
      throws: 'export function createAreGatewayProviders() {throw Error("PRIVATE_DETAIL");}',
      'non-map': 'export function createAreGatewayProviders() {return {};}',
      'foreign-map': 'export function createAreGatewayProviders() {return new Map([["foreign", {lane:"interaction-bound", providers:{}}]]);}'};
    const h = fixture(t, 'codex', cases[body]), owner = h.lifetime();
    await assert.rejects(owner.start(), error => {assert.equal(error.message.includes('PRIVATE_DETAIL'), false); return true;});
    assert.equal(owner.inspect().status, 'faulted'); assert.equal(existsSync(h.journal), false);
    assert.equal(h.observed.calls, 0);
  });
}

test('explicit bootstrap and direct handler options are mutually exclusive', t => {
  const h = fixture(t); assert.throws(() => h.lifetime({options: {provider_bootstrap: h.repin(), provider_service: null}}), /lifetime-options-invalid/);
  assert.throws(() => h.lifetime({config: {...h.config, runtimeBundle: null}}), /requires-pinned-selection/);
  const defaultOwner = h.lifetime({options: {}}); assert.equal(defaultOwner.inspect().status, 'external-unprobed'); assert.equal(h.observed.imports, 0);
});

test('changed configuration changes durable identity and cannot replay prior work', async t => {
  const h = fixture(t), first = h.lifetime(); await first.start(); await h.client().intent_provider({id: 'identity'}); await first.close();
  const before = readFileSync(h.journal), digest = first.inspect().bootstrap.binding_digest;
  h.manifest.configuration.label = 'new-configuration'; h.repin(); const changed = h.lifetime();
  assert.notEqual(changed.inspect().bootstrap.binding_digest, digest);
  await assert.rejects(changed.start(), /journal-binding-mismatch/);
  assert.deepEqual(readFileSync(h.journal), before); assert.equal(h.observed.calls, 1); assert.equal(existsSync(h.lock), false);
  // Trusted initialization precedes journal readiness. Refusal is not zero
  // initialization effects and does not grant automatic reconciliation.
  assert.equal(h.observed.initializations, 2);
});

test('held writer refuses callbacks but does not pretend trusted initialization never ran', async t => {
  const h = fixture(t), first = h.lifetime(); await first.start(); const before = readFileSync(h.lock), next = h.lifetime();
  await assert.rejects(next.start(), /journal-writer-held/); assert.deepEqual(readFileSync(h.lock), before);
  assert.equal(h.observed.calls, 0); assert.equal(h.observed.initializations, 2);
});

const waiting = `export async function createAreGatewayProviders(configuration, context) {
 const state = globalThis[configuration.fixture_slot]; state.initializations++;
 await new Promise(resolve => {state.release = resolve; context.signal.addEventListener('abort', resolve, {once:true});});
 return new Map(context.bindings.map(row => [row.consumer_id, {lane:row.lane, providers:Object.fromEntries(row.providers.map(kind => [kind, () => ({fixture:true})]))}]));
}`;
test('concurrent close aborts a cooperative initializer and never resurrects listener or journal', async t => {
  const h = fixture(t, 'codex', waiting), owner = h.lifetime(); const rejection = assert.rejects(owner.start(), /bootstrap-initialization-failed/);
  await until(() => h.observed.initializations === 1); await owner.close(); await rejection;
  assert.equal(owner.inspect().status, 'closed'); assert.equal(existsSync(h.journal), false); assert.equal(h.observed.calls, 0);
  assert.equal(await owner.stopped, 'provider-service');
});

test('close before start never evaluates source and forbids a later start', async t => {
  const h = fixture(t), owner = h.lifetime(); await owner.close(); await assert.rejects(owner.start(), /lifetime-closed/);
  assert.equal(h.observed.imports, 0); assert.equal(existsSync(h.journal), false);
});

test('source drift during factory wait refuses readiness after already executed trusted initialization', async t => {
  const h = fixture(t, 'codex', waiting), owner = h.lifetime(); const rejection = assert.rejects(owner.start(), /bootstrap-initialization-failed/);
  await until(() => h.observed.initializations === 1); h.writeSource('// changed during initialization'); h.observed.release(); await rejection;
  assert.equal(existsSync(h.journal), false); assert.equal(h.observed.calls, 0); assert.equal(h.observed.initializations, 1);
});

test('private state parent replaced while initializer waits cannot inherit the journal', async t => {
  const h = fixture(t, 'codex', waiting), owner = h.lifetime(); const rejection = assert.rejects(owner.start(), /state-directory-changed/);
  await until(() => h.observed.initializations === 1); renameSync(h.state, join(h.root, 'preserved-state')); mkdirSync(h.state, {mode: 0o700});
  h.observed.release(); await rejection; assert.equal(existsSync(h.journal), false); assert.equal(h.observed.calls, 0);
});

test('actual Codex managed entry refuses broken bootstrap before children and model-wire guard', async t => {
  const h = fixture(t, 'codex', 'export {{{'), root = fileURLToPath(new URL('../', import.meta.url));
  const workspace = join(h.root, 'workspace'), distribution = join(h.root, 'distribution');
  mkdirSync(workspace, {mode: 0o700}); mkdirSync(distribution, {mode: 0o700});
  const bundle = compileRepositoryRuntimeBundle({profile_path: join(root, 'profiles/repository-codex-0162-alpha17.candidate.json'),
    policy_bundle_path: join(root, '../request-decision-router/profiles/cyberalchemy-route-pack-v1.json'),
    repository_root: resolve(root, '../../../../..'), bundle_id: 'provider-bootstrap254-offline'});
  assert.equal(bundle.ok, true, JSON.stringify(bundle.reason_codes)); const path = join(distribution, 'runtime.json'); writeFileSync(path, JSON.stringify(bundle.value));
  const input = parseManagedSessionArgs(['--repository-root', workspace, '--codex-command', process.execPath,
    '--state-dir', h.state, '--runtime-bundle', path, '--provider-endpoint-selection', h.selected.selection_path,
    '--provider-endpoint-selection-sha256', h.selected.selection_sha256]);
  const previous = process.env.ARE_GATEWAY_PROVIDER_TOKEN; process.env.ARE_GATEWAY_PROVIDER_TOKEN = token; let output = '';
  try {
    await assert.rejects(runManagedSession(input, {write: value => {output += value;}}, {provider_bootstrap: h.repin()}), /bootstrap-initialization-failed/);
    assert.equal(output, ''); assert.equal(existsSync(h.journal), false);
    assert.equal(existsSync(join(h.state, 'gateway.sock')), false); assert.equal(existsSync(join(h.state, 'sessions.jsonl')), false);
  } finally {if (previous === undefined) delete process.env.ARE_GATEWAY_PROVIDER_TOKEN; else process.env.ARE_GATEWAY_PROVIDER_TOKEN = previous;}
});

test('actual DSH Host entry refuses malformed bootstrap selection pre-native and consumes the private token', async t => {
  const h = fixture(t, 'dsh'), input = parseDshWebHostArgs(['--home', h.state, '--workspace', h.state,
    '--provider-endpoint-selection', h.selected.selection_path, '--provider-endpoint-selection-sha256', h.selected.selection_sha256]);
  const previous = process.env.ARE_GATEWAY_PROVIDER_TOKEN; process.env.ARE_GATEWAY_PROVIDER_TOKEN = token; let output = '';
  try {
    await assert.rejects(runDshWebHost(input, {write: value => {output += value;}},
      {provider_bootstrap: {selection_path: h.manifestPath, selection_sha256: '0'.repeat(64)}}), error => {
        assert.equal(error.record?.phase, 'loading-manifest'); return true;
      });
    assert.equal(process.env.ARE_GATEWAY_PROVIDER_TOKEN, undefined); assert.equal(output, '');
    assert.equal(h.observed.imports, 0); assert.equal(existsSync(h.journal), false);
  } finally {if (previous === undefined) delete process.env.ARE_GATEWAY_PROVIDER_TOKEN; else process.env.ARE_GATEWAY_PROVIDER_TOKEN = previous;}
});

// Open Questions: actual interpreter quality/dependency isolation, native
// acceptance, hung initializers and Windows ACLs are deliberately not fixtures.
