import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {createManagedCompanionHistoryProvisioner} from './managed-companion-history.mjs';
import {prepareProviderHistoryReaderPackage} from './package-provider-history-reader.mjs';
import {COMPANION_RUNTIME_SOURCE_OPTIONS, materializeProductClosure} from '../../../src/product.mjs';
import {createManagedProviderServiceLifetime, managedProviderSocketPath} from '../../../packages/codex-app-server-wrapper/src/managed-provider-lifetime.mjs';
import {createGatewayProviderEndpointClient, loadGatewayProviderSelection} from '../../../packages/codex-app-server-wrapper/src/gateway-provider-endpoint.mjs';
import {prepareManagedCompanionHistorySelection, splitManagedCompanionHistoryOptions} from '../../../packages/codex-app-server-wrapper/bin/are-managed-session.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const root = resolve(import.meta.dirname, '../../..');
const closure = materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS);
const node = fs.realpathSync(process.execPath);
let packageValue;
const packaged = () => packageValue ??= prepareProviderHistoryReaderPackage({root, closure,
  source_closure_digest: closure.closure_digest, node_path: node, node_sha256: sha(fs.readFileSync(node)), node_version: process.version});
function tree(dir) {return fs.readdirSync(dir).sort().map(name => {const path = join(dir, name), s = fs.lstatSync(path);
  return {name, ino: s.ino, mode: s.mode, size: s.size, mtime: s.mtimeMs, ctime: s.ctimeMs,
    ...(s.isDirectory() ? {children: tree(path)} : s.isFile() ? {sha: sha(fs.readFileSync(path))} : {})};});}
function fixture(t, backend = 'codex') {
  const dir = fs.mkdtempSync(join(tmpdir(), 'are-managed-history275-')), state = join(dir, 'state');
  fs.chmodSync(dir, 0o700); fs.mkdirSync(state, {mode: 0o700});
  const consumer = backend === 'codex' ? 'codex:human-chat' : 'dsh:web-host', token = 'c'.repeat(64);
  const token_file = join(dir, 'token'); fs.writeFileSync(token_file, token, {mode: 0o600});
  const selection_path = join(state, 'provider-selection.json');
  fs.writeFileSync(selection_path, JSON.stringify({schema_version: 'are.gateway-provider-endpoint-selection/v1',
    backend_agent: backend, socket_path: managedProviderSocketPath(state), bindings: [{consumer_id: consumer,
      lane: 'interaction-bound', providers: ['intent_provider'], requirement_seed: 'none'}],
    limits: {timeout_ms: 1500, max_frame_bytes: 8192, max_in_flight: 2}}), {mode: 0o600});
  const selected = loadGatewayProviderSelection({selection_path, selection_sha256: sha(fs.readFileSync(selection_path)),
    loaded_profile: {gateway: {allowed_clients: [{consumer_id: consumer, lane: 'interaction-bound'}]}}, backend_agent: backend});
  let calls = 0; const binding_digest = 'b'.repeat(64);
  const provider_bindings = new Map([[consumer, {lane: 'interaction-bound', providers: {intent_provider: () => {calls++; return {private_output: 'never show'};}}}]]);
  const owner = createManagedProviderServiceLifetime({selected, token, state_dir: state,
    source_binding: {kind: backend === 'codex' ? 'codex-runtime-bundle' : 'dsh-runtime-graph', digest: 'a'.repeat(64)},
    options: {provider_service: {provider_bindings, binding_digest}}});
  const client = createGatewayProviderEndpointClient({selected, token});
  const input = {packaged: packaged(), package_digest: packaged().package_digest, root,
    node_path: node, entry_path: join(root, 'bin/are.mjs'), selection_path: join(dir, 'reader.json'),
    configuration_path: join(dir, 'history.json'), token_file, token_sha256: sha(token)};
  t.after(async () => {client.close(); await owner.close(); fs.rmSync(dir, {recursive: true, force: true});});
  return {dir, state, owner, client, consumer, input, calls: () => calls, selected};
}
function read(input) {
  const embedded = fs.readFileSync(new URL('./provider-history-reader.mjs', import.meta.url), 'utf8')
    + '\nawait runProviderHistoryReader(process.argv.slice(1));';
  const digest = sha(fs.readFileSync(input.configuration_path));
  const r = spawnSync(node, ['--experimental-vm-modules', '--no-warnings', '--input-type=module', '--eval', embedded,
    '--', '--root', root, '--selection', input.selection_path, '--selection-sha256', input.packaged.selection_digest,
    '--config', input.configuration_path, '--config-sha256', digest], {env: {}, encoding: 'utf8', timeout: 5000, maxBuffer: 16384});
  assert.equal(r.status, 0, r.stderr); assert.doesNotMatch(r.stdout, /never show|private_output|token_file|state_dir/);
  return JSON.parse(r.stdout).observation;
}
for (const backend of ['codex', 'dsh']) test('original managed owner provisions private package selection and retained reads: ' + backend, async t => {
  const h = fixture(t, backend), before = tree(h.dir), provision = createManagedCompanionHistoryProvisioner(h.input);
  assert.deepEqual(tree(h.dir), before); assert.equal(h.owner.inspect().status, 'prepared');
  assert.throws(() => h.owner.provisionHistorySource({}), /provider-service-unavailable/);
  await h.owner.start();
  const chosen = await prepareManagedCompanionHistorySelection(h.owner, provision);
  assert.equal(Object.keys(chosen.environment).length, 6); assert.equal(h.calls(), 0);
  assert.equal(fs.statSync(h.input.selection_path).mode & 0o777, 0o600);
  assert.equal(fs.statSync(h.input.configuration_path).mode & 0o777, 0o600);
  assert.equal(chosen.environment.ARE_COMPANION_NODE, node); assert.equal(chosen.environment.ARE_COMPANION_ENTRY, h.input.entry_path);
  const zero = read(h.input); assert.equal(zero.retained_output_count, 0);
  await h.client.bindings().get(h.consumer).providers.intent_provider({private_prompt: 'not rendered'}); await h.owner.close();
  const retained = tree(h.dir), one = read(h.input);
  assert.equal(one.retained_output_count, 1); assert.equal(one.source_digest, zero.source_digest); assert.equal(h.calls(), 1);
  await assert.rejects(provision(h.owner), /history.managed-provision-failed/); assert.deepEqual(tree(h.dir), retained);
  assert.throws(() => h.owner.provisionHistorySource({}), /provider-service-unavailable/);
});
test('disabled and external owners cannot issue history or call a provisioner', async () => {
  for (const selected of [null, {value: {backend_agent: 'codex'}, selection_digest: 'a'.repeat(64)}]) {
    const owner = createManagedProviderServiceLifetime({selected}); let calls = 0;
    assert.throws(() => owner.provisionHistorySource({}), /history-owned-service-required/);
    await assert.rejects(prepareManagedCompanionHistorySelection(owner, () => {calls++;}), /history-selection-unverified/);
    assert.equal(calls, 0);
  }
});
test('closed explicit host options reject accessors, symbols and unknown discovery switches', () => {
  assert.deepEqual(splitManagedCompanionHistoryOptions({}), {providerOptions: {}, provision: null});
  const provision = () => {}; assert.equal(splitManagedCompanionHistoryOptions({companion_history: provision}).provision, provision);
  let getters = 0;
  const unsafe = {}; Object.defineProperty(unsafe, 'companion_history', {enumerable: true, get() {getters++;}});
  for (const options of [unsafe, {[Symbol('x')]: 1}, {companion_history: {}}, {accept_current: true}]) {
    assert.throws(() => splitManagedCompanionHistoryOptions(options), /managed-session\./);
  }
  assert.equal(getters, 0);
});
test('pre-existing or colliding destination cannot be overwritten at preparation', t => {
  const h = fixture(t); fs.writeFileSync(h.input.selection_path, 'keep', {mode: 0o600}); const before = tree(h.dir);
  assert.throws(() => createManagedCompanionHistoryProvisioner(h.input), /history.managed-provision-failed/);
  assert.deepEqual(tree(h.dir), before);
  const other = fixture(t); assert.throws(() => createManagedCompanionHistoryProvisioner({...other.input,
    configuration_path: other.input.selection_path}), /history.managed-provision-failed/);
});
test('uncertain owner-config issuance retains reader evidence and never retries', async t => {
  const h = fixture(t); fs.writeFileSync(h.input.token_file, 'd'.repeat(64), {mode: 0o600});
  h.input.token_sha256 = sha('d'.repeat(64)); const provision = createManagedCompanionHistoryProvisioner(h.input);
  await h.owner.start(); await assert.rejects(provision(h.owner), /history.managed-provision-failed/);
  assert.equal(fs.existsSync(h.input.selection_path), true); assert.equal(fs.existsSync(h.input.configuration_path), false);
  const retained = tree(h.dir); await assert.rejects(provision(h.owner), /history.managed-provision-failed/);
  assert.deepEqual(tree(h.dir), retained); assert.equal(h.calls(), 0);
});
test('captured preparation cannot be retargeted through later caller-object mutation', async t => {
  const h = fixture(t), input = {...h.input, packaged: JSON.parse(JSON.stringify(h.input.packaged))};
  const provision = createManagedCompanionHistoryProvisioner(input); input.configuration_path = join(h.dir, 'foreign');
  input.packaged.selection.sources[0].sha256 = 'e'.repeat(64); await h.owner.start();
  await prepareManagedCompanionHistorySelection(h.owner, provision);
  assert.equal(fs.existsSync(h.input.configuration_path), true); assert.equal(fs.existsSync(input.configuration_path), false);
});
test('callback closure/readiness failure withdraws selection before any app launch', async t => {
  const h = fixture(t); await h.owner.start();
  await assert.rejects(prepareManagedCompanionHistorySelection(h.owner, async () => ({environment: {}})), /history-selection-unverified/);
  await assert.rejects(prepareManagedCompanionHistorySelection(h.owner, async () => {await h.owner.close(); return {};}), /history-selection-unverified/);
  assert.equal(fs.existsSync(h.input.configuration_path), false);
});
test('real managed launch adopts selection before guard/native children and passes only selected six values to Companion', () => {
  const source = fs.readFileSync(new URL('../../../packages/codex-app-server-wrapper/bin/are-managed-session.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('await providerLifetime.start()'), history = source.indexOf('if (provision) companionHistory =', start);
  assert.ok(history > start && history < source.indexOf('await startModelWireGuard', start));
  assert.ok(history < source.indexOf('gateway = launch', start));
  const spawn = source.indexOf('companion = startManagedCompanion'); assert.ok(spawn > history);
  assert.ok(source.indexOf('...(companionHistory?.environment ?? {})', spawn) > spawn);
  assert.match(source, /companion-history-requires-managed-owner-and-companion/);
  assert.match(source, /parentStop\.wait\(providerLifetime\.wait\(companion\.ready\)\)/);
  assert.ok(source.indexOf('await companion?.close()') < source.indexOf('await stop(client)'));
});

// Open Questions: synthetic source labels qualify only disposable owner mechanics;
// no native managed journey, model/provider call, authenticated Host or installation.

