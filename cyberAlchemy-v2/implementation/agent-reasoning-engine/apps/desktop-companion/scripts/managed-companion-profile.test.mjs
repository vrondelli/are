import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {COMPANION_RUNTIME_SOURCE_OPTIONS, materializeProductClosure} from '../../../src/product.mjs';
import {prepareProviderHistoryReaderPackage} from './package-provider-history-reader.mjs';
import {createManagedCompanionHistoryProvisioner, createRetainedManagedCompanionHistoryProvisioner} from './managed-companion-history.mjs';
import {loadManagedCompanionHistoryProfile} from '../../../packages/codex-app-server-wrapper/src/managed-companion-history-profile.mjs';
import {createManagedProviderServiceLifetime, managedProviderSocketPath} from '../../../packages/codex-app-server-wrapper/src/managed-provider-lifetime.mjs';
import {createGatewayProviderEndpointClient, loadGatewayProviderSelection} from '../../../packages/codex-app-server-wrapper/src/gateway-provider-endpoint.mjs';
import {loadManagedSessionHostOptions, parseManagedSessionArgs, preflightManagedSession, prepareManagedCompanionHistorySelection} from '../../../packages/codex-app-server-wrapper/bin/are-managed-session.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const root = resolve(import.meta.dirname, '../../..'), node = fs.realpathSync(process.execPath);
const closure = materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS);
let cached;
const packaged = () => cached ??= prepareProviderHistoryReaderPackage({root, closure,
  source_closure_digest: closure.closure_digest, node_path: node, node_sha256: sha(fs.readFileSync(node)), node_version: process.version});
function retainedFiles(input) {return [input.selection_path, input.configuration_path, input.token_file].map(path => {
  const s = fs.lstatSync(path); return {path, sha: sha(fs.readFileSync(path)), ino: s.ino, mode: s.mode, size: s.size, mtime: s.mtimeMs, ctime: s.ctimeMs};
});}
function fixture(t, backend = 'codex', handler = () => ({private_output: 'never render'})) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'are-history-profile276-')), state = join(dir, 'state');
  fs.chmodSync(dir, 0o700); fs.mkdirSync(state, {mode: 0o700});
  const consumer = backend === 'codex' ? 'codex:human-chat' : 'dsh:web-host', token = 'c'.repeat(64);
  const token_file = join(dir, 'token'); fs.writeFileSync(token_file, token, {mode: 0o600});
  const selection_path = join(state, 'provider-selection.json');
  fs.writeFileSync(selection_path, JSON.stringify({schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: backend,
    socket_path: managedProviderSocketPath(state), bindings: [{consumer_id: consumer, lane: 'interaction-bound', providers: ['intent_provider'], requirement_seed: 'none'}],
    limits: {timeout_ms: 1500, max_frame_bytes: 8192, max_in_flight: 2}}), {mode: 0o600});
  const selected = loadGatewayProviderSelection({selection_path, selection_sha256: sha(fs.readFileSync(selection_path)), backend_agent: backend,
    loaded_profile: {gateway: {allowed_clients: [{consumer_id: consumer, lane: 'interaction-bound'}]}}});
  let calls = 0; const owners = [];
  const createOwner = (digest = 'a'.repeat(64), credential = token, binding = 'b'.repeat(64)) => {
    const owner = createManagedProviderServiceLifetime({selected, token: credential, state_dir: state,
      source_binding: {kind: backend === 'codex' ? 'codex-runtime-bundle' : 'dsh-runtime-graph', digest},
      options: {provider_service: {binding_digest: binding, provider_bindings: new Map([[consumer,
        {lane: 'interaction-bound', providers: {intent_provider: () => {calls++; return handler();}}}]])}}});
    owners.push(owner); return owner;
  };
  const owner = createOwner(), client = createGatewayProviderEndpointClient({selected, token});
  const input = {packaged: packaged(), package_digest: packaged().package_digest, root, node_path: node,
    entry_path: join(root, 'bin/are.mjs'), selection_path: join(dir, 'reader.json'), configuration_path: join(dir, 'history.json'), token_file, token_sha256: sha(token)};
  t.after(async () => {client.close(); for (const o of owners) await o.close(); fs.rmSync(dir, {recursive: true, force: true});});
  const writeProfile = (mode, configuration = input, change = {}) => {
    const path = join(dir, 'profile-' + mode + '.json');
    fs.writeFileSync(path, JSON.stringify({schema_version: 'are.managed-companion-history-profile/v1', mode, configuration,
      qualification: 'unqualified', authority_effect: 'none', ...change}), {mode: 0o600});
    return {selection_path: path, selection_sha256: sha(fs.readFileSync(path))};
  };
  return {dir, state, owner, client, consumer, input, selected, createOwner, writeProfile, calls: () => calls};
}
async function issued(t, backend) {
  const h = fixture(t, backend), issue = createManagedCompanionHistoryProvisioner(h.input);
  await h.owner.start(); await issue(h.owner);
  await h.client.bindings().get(h.consumer).providers.intent_provider({private_prompt: 'never render'});
  await h.owner.close();
  h.retained = {...h.input, configuration_digest: sha(fs.readFileSync(h.input.configuration_path))}; return h;
}
for (const backend of ['codex', 'dsh']) test('clean restart verifies retained files using current owner without issuance or dispatch: ' + backend, async t => {
  const h = await issued(t, backend), owner = h.createOwner(); await owner.start();
  const before = retainedFiles(h.input), p = h.writeProfile('retained', h.retained);
  const loaded = loadManagedCompanionHistoryProfile(p);
  assert.equal(loaded.mode, 'retained'); assert.equal(loaded.authority_effect, 'none');
  const chosen = await prepareManagedCompanionHistorySelection(owner, loaded.companion_history);
  assert.equal(Object.keys(chosen.environment).length, 6); assert.equal(h.calls(), 1);
  const verified = owner.verifyRetainedHistorySource({configuration_path: h.input.configuration_path,
    configuration_digest: h.retained.configuration_digest, token_file: h.input.token_file, token_sha256: h.input.token_sha256});
  assert.equal(verified.schema_version, 'are.provider-history-source-verified/v1');
  assert.equal(verified.persistence, 'retained-read-only-verified');
  assert.equal(chosen.environment.ARE_COMPANION_PROVIDER_HISTORY_CONFIG_SHA256, h.retained.configuration_digest);
  const source = fs.readFileSync(new URL('./provider-history-reader.mjs', import.meta.url), 'utf8') + '\nawait runProviderHistoryReader(process.argv.slice(1));';
  const read = spawnSync(node, ['--experimental-vm-modules', '--no-warnings', '--input-type=module', '--eval', source,
    '--', '--root', root, '--selection', h.input.selection_path, '--selection-sha256', h.input.packaged.selection_digest,
    '--config', h.input.configuration_path, '--config-sha256', h.retained.configuration_digest], {env: {}, encoding: 'utf8', timeout: 5000, maxBuffer: 16384});
  assert.equal(read.status, 0, read.stderr); const observed = JSON.parse(read.stdout).observation;
  assert.equal(observed.retained_output_count, 1); assert.equal(observed.source_digest, verified.owner_source_digest);
  assert.doesNotMatch(read.stdout, /private_output|private_prompt|never render|token_file|state_dir/);
  assert.deepEqual(retainedFiles(h.input), before);
  await owner.close(); await assert.rejects(loaded.companion_history(owner), /history.managed-provision-failed/);
});
test('issue profile prepares without writing and forbids unknown modes, claims, pins and getters', t => {
  const h = fixture(t), valid = h.writeProfile('issue');
  const prepared = loadManagedCompanionHistoryProfile(valid); assert.equal(typeof prepared.companion_history, 'function');
  assert.equal(fs.existsSync(h.input.selection_path), false); assert.equal(fs.existsSync(h.input.configuration_path), false);
  assert.throws(() => loadManagedCompanionHistoryProfile({...valid, selection_sha256: '0'.repeat(64)}), /profile-unverified/);
  for (const change of [{mode: 'adopt'}, {qualification: 'qualified'}, {authority_effect: 'approve'}, {accept_current: true}]) {
    assert.throws(() => loadManagedCompanionHistoryProfile(h.writeProfile('issue', h.input, change)), /profile-unverified/);
  }
  let getters = 0; const unsafe = {...valid}; Object.defineProperty(unsafe, 'selection_path', {enumerable: true, get() {getters++;}});
  assert.throws(() => loadManagedCompanionHistoryProfile(unsafe), /profile-unverified/); assert.equal(getters, 0);
  fs.chmodSync(valid.selection_path, 0o644); assert.throws(() => loadManagedCompanionHistoryProfile(valid), /profile-unverified/);
});
test('retained preparation refuses changed pins, redirected files, loose permissions and foreign backend', async t => {
  const h = await issued(t), before = retainedFiles(h.input);
  for (const change of [{configuration_digest: '0'.repeat(64)}, {token_sha256: '0'.repeat(64)},
    {package_digest: '0'.repeat(64)}, {selection_path: join(h.dir, 'missing')}, {entry_path: h.input.token_file}]) {
    assert.throws(() => createRetainedManagedCompanionHistoryProvisioner({...h.retained, ...change}), /history.managed-provision-failed/);
  }
  assert.deepEqual(retainedFiles(h.input), before);
  const redirected = join(h.dir, 'redirected'); fs.symlinkSync(h.input.configuration_path, redirected);
  assert.throws(() => createRetainedManagedCompanionHistoryProvisioner({...h.retained, configuration_path: redirected}), /history.managed-provision-failed/);
  fs.chmodSync(h.input.configuration_path, 0o644);
  assert.throws(() => createRetainedManagedCompanionHistoryProvisioner(h.retained), /history.managed-provision-failed/);
});
test('owner verification requires current credential, binding and exact owner configuration even with a new file pin', async t => {
  const h = await issued(t), provision = createRetainedManagedCompanionHistoryProvisioner(h.retained);
  const foreign = h.createOwner('a'.repeat(64), 'c'.repeat(64), 'd'.repeat(64));
  await assert.rejects(foreign.start()); await foreign.close();
  const wrongToken = h.createOwner('a'.repeat(64), 'd'.repeat(64)); await wrongToken.start();
  await assert.rejects(provision(wrongToken), /history.managed-provision-failed/); await wrongToken.close();
  const owner = h.createOwner(); await owner.start();
  const config = JSON.parse(fs.readFileSync(h.input.configuration_path)); config.backend_agent = 'dsh';
  fs.writeFileSync(h.input.configuration_path, JSON.stringify(config), {mode: 0o600});
  const altered = {...h.retained, configuration_digest: sha(fs.readFileSync(h.input.configuration_path))};
  const prepare = createRetainedManagedCompanionHistoryProvisioner(altered), before = retainedFiles(h.input);
  await assert.rejects(prepare(owner), /history.managed-provision-failed/); assert.deepEqual(retainedFiles(h.input), before);
  assert.equal(h.calls(), 1);
});
test('prepared, disabled and external owners cannot verify retained sources', async t => {
  const h = await issued(t), provision = createRetainedManagedCompanionHistoryProvisioner(h.retained);
  await assert.rejects(provision(h.createOwner()), /history.managed-provision-failed/);
  for (const selected of [null, {value: {backend_agent: 'codex'}, selection_digest: 'a'.repeat(64)}]) {
    const owner = createManagedProviderServiceLifetime({selected});
    assert.throws(() => owner.verifyRetainedHistorySource({}), /history-owned-service-required/);
  }
});
test('uncertain retained work blocks restart before history selection and never dispatches again', async t => {
  const h = fixture(t, 'codex', () => {throw Error('synthetic offline failure');});
  await h.owner.start(); await createManagedCompanionHistoryProvisioner(h.input)(h.owner);
  await assert.rejects(h.client.bindings().get(h.consumer).providers.intent_provider({id: 'uncertain'}));
  await h.owner.close(); const before = retainedFiles(h.input);
  const provision = createRetainedManagedCompanionHistoryProvisioner({...h.input,
    configuration_digest: sha(fs.readFileSync(h.input.configuration_path))});
  const restarted = h.createOwner(); await assert.rejects(restarted.start(), /reconciliation-required/);
  await assert.rejects(provision(restarted), /history.managed-provision-failed/);
  assert.equal(h.calls(), 1); assert.deepEqual(retainedFiles(h.input), before);
});
test('actual launcher resolves only explicit pinned profiles and parses both paired profile switches', async t => {
  const h = fixture(t), profile = h.writeProfile('issue');
  assert.deepEqual(await loadManagedSessionHostOptions({}), {});
  const options = await loadManagedSessionHostOptions({provider_bootstrap_selection: '/explicit/bootstrap.json', provider_bootstrap_selection_sha256: 'a'.repeat(64),
    companion_history_profile: profile.selection_path, companion_history_profile_sha256: profile.selection_sha256});
  assert.equal(typeof options.companion_history, 'function');
  assert.deepEqual(options.provider_bootstrap, {selection_path: '/explicit/bootstrap.json', selection_sha256: 'a'.repeat(64)});
  assert.equal(fs.existsSync(h.input.selection_path), false);
  const argv = ['--repository-root', root, '--codex-command', node, '--state-dir', h.state, '--runtime-bundle', '/explicit/bundle.json',
    '--provider-bootstrap-selection', '/explicit/bootstrap.json', '--provider-bootstrap-selection-sha256', 'a'.repeat(64),
    '--companion-history-profile', profile.selection_path, '--companion-history-profile-sha256', profile.selection_sha256];
  const parsed = parseManagedSessionArgs(argv); assert.equal(parsed.companion_history_profile, profile.selection_path);
  assert.equal(parsed.provider_bootstrap_selection_sha256, 'a'.repeat(64));
  assert.throws(() => preflightManagedSession({...parsed, provider_bootstrap_selection_sha256: null}), /host-profile-source-invalid/);
  assert.throws(() => preflightManagedSession({...parsed, provider_endpoint_selection: '/explicit/providers.json'}), /requires-flagged-owned-host/);
  await assert.rejects(loadManagedSessionHostOptions({companion_history_profile: profile.selection_path, companion_history_profile_sha256: '0'.repeat(64)}), /profile-unverified/);
});
test('Core packaged ownership and unchanged native reader projection have exact byte identity', () => {
  for (const name of ['provider-history-package', 'provider-history-reader', 'provider-history-launch', 'managed-companion-history', 'managed-companion-history-profile']) {
    assert.ok(closure.files.some(row => row.path.endsWith('/packages/codex-app-server-wrapper/src/' + name + '.mjs')));
  }
  assert.deepEqual(fs.readFileSync(join(root, 'packages/codex-app-server-wrapper/src/provider-history-reader.mjs')),
    fs.readFileSync(new URL('./provider-history-reader.mjs', import.meta.url)));
  const entry = join(root, 'packages/codex-app-server-wrapper/bin/are-managed-session.mjs');
  const run = spawnSync(node, ['--input-type=module', '--eval', `const m = await import(${JSON.stringify('file://' + entry)}); await m.loadManagedSessionHostOptions({}); try {await m.loadManagedSessionHostOptions({companion_history_profile:'/never/read',companion_history_profile_sha256:'a'.repeat(64)});process.exitCode=1;} catch(e) {if(e.message!=='managed-session.companion-history-profile-unverified')process.exitCode=2;}`], {encoding: 'utf8', timeout: 5000});
  assert.equal(run.status, 0, run.stderr);
});

// Open Questions: fixtures prove source/read-only owner mechanics, not provider
// interpretation, native/GUI launch, installation, authentication or activation.
