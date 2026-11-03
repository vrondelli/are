import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {COMPANION_RUNTIME_SOURCE_OPTIONS, materializeProductClosure} from '../../../src/product.mjs';
import {prepareProviderHistoryReaderPackage, providerHistoryReaderBuildExpectation, verifyProviderHistoryReaderPackage}
  from './package-provider-history-reader.mjs';
import {selectPackagedProviderHistoryCompanionSource} from './provider-history-launch.mjs';
import {createGatewayProviderEndpointClient, createGatewayProviderEndpointService, loadGatewayProviderSelection}
  from '../../../packages/codex-app-server-wrapper/index.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const root = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const closure = materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS);
const expectedNode = sha(fs.readFileSync(process.execPath));
const input = () => ({root, closure, source_closure_digest: closure.closure_digest,
  node_path: fs.realpathSync(process.execPath), node_sha256: expectedNode, node_version: process.version});
const clone = value => JSON.parse(JSON.stringify(value));
let cached;
const packaged = () => cached ??= prepareProviderHistoryReaderPackage(input());
function temporary(t) {const dir = fs.mkdtempSync(join(tmpdir(), 'are-history-package274-')); fs.chmodSync(dir, 0o700);
  t.after(() => fs.rmSync(dir, {recursive: true, force: true})); return dir;}
function tree(dir) {return fs.readdirSync(dir).sort().map(name => {const path = join(dir, name), s = fs.lstatSync(path);
  return {name, ino: s.ino, size: s.size, mode: s.mode, mtime: s.mtimeMs, ctime: s.ctimeMs,
    ...(s.isDirectory() ? {children: tree(path)} : s.isFile() ? {sha: sha(fs.readFileSync(path))} : {})};});}
const refused = fn => assert.throws(fn, /history.package-unverified/);
test('real selected product closure prepares complete reader pins without native code or writes', () => {
  const p = packaged(); assert.equal(p.source_closure_digest, closure.closure_digest);
  assert.equal(p.node_sha256, expectedNode); assert.equal(p.selection.sources.length, 38);
  assert.equal(p.selection.sources.reduce((n, row) => n + row.byte_count, 0), 326370);
  // This required transitive owner is already pinned by reviewed406; do not
  // trim the reader back to the historical37-module fixture to satisfy a count.
  assert.equal(p.selection.sources.find(row=>row.path==='packages/request-intent-runtime/src/requirement-operation-fast-path.mjs')?.sha256,
    'd75a04dbc73cfede421f5118973f5660e90fe3a3876790935a4c7ed801137c42');
  assert.equal(p.selection_digest, sha(JSON.stringify(p.selection)));
  assert.equal(p.selection_bytes, Buffer.byteLength(JSON.stringify(p.selection)));
  assert.equal(p.are_entry_sha256, sha(fs.readFileSync(join(root, 'bin/are.mjs'))));
  assert.equal(p.qualification, 'unqualified'); assert.equal(p.authority_effect, 'none');
  assert.equal(verifyProviderHistoryReaderPackage(p, p.package_digest), true);
  assert.ok(Object.isFrozen(p.selection.sources[0]));
});
test('missing, wrong, drifting and incomplete independent source or Node pins cannot emit a package', () => {
  for (const mutation of [v => {v.source_closure_digest = 'a'.repeat(64);}, v => {v.node_sha256 = 'a'.repeat(64);},
    v => {delete v.node_sha256;}, v => {v.node_version = 'unknown';}, v => {v.closure.files[0].sha256 = 'a'.repeat(64);},
    v => {v.closure.files = v.closure.files.filter(row => !row.path.endsWith('/provider-history-source.mjs'));},
    v => {v.closure.authority_effect = 'approved';}, v => {v.accept_current = true;}]) {
    const v = clone(input()); mutation(v); refused(() => prepareProviderHistoryReaderPackage(v));
  }
  const v = clone(input()); v.closure.files = v.closure.files.filter(row => !row.path.endsWith('/provider-history-source.mjs'));
  const {closure_digest, ...material} = v.closure; v.closure.closure_digest = sha(JSON.stringify(material));
  v.source_closure_digest = v.closure.closure_digest; refused(() => prepareProviderHistoryReaderPackage(v));
});
test('package metadata cannot substitute a current source pin, even when the descriptor is resealed', () => {
  const v = clone(input()), row = v.closure.files.find(row => row.path.endsWith('/provider-history-source.mjs'));
  row.sha256 = 'a'.repeat(64); const {closure_digest, ...material} = v.closure;
  v.closure.closure_digest = sha(JSON.stringify(material)); v.source_closure_digest = v.closure.closure_digest;
  refused(() => prepareProviderHistoryReaderPackage(v));
});
test('package validation refuses substituted independent pin, resealed false identity and nested getters', () => {
  const p = packaged(); refused(() => verifyProviderHistoryReaderPackage(p, 'a'.repeat(64)));
  for (const mutation of [v => {v.qualification = 'qualified';}, v => {v.selection.node_sha256 = 'a'.repeat(64);},
    v => {v.selection.sources[0].path = '../outside.mjs';}, v => {v.selection.sources[0].byte_count = 1048577;}]) {
    const v = clone(p); mutation(v); v.selection_digest = sha(JSON.stringify(v.selection));
    v.selection_bytes = Buffer.byteLength(JSON.stringify(v.selection));
    const {package_digest, ...material} = v; v.package_digest = sha(JSON.stringify(material));
    refused(() => verifyProviderHistoryReaderPackage(v, v.package_digest));
  }
  const v = clone(p); let called = 0;
  Object.defineProperty(v.selection.sources, '0', {enumerable: true, get() {called++; throw Error('secret');}});
  refused(() => verifyProviderHistoryReaderPackage(v, v.package_digest)); assert.equal(called, 0);
  const unsafe = input(); Object.defineProperty(unsafe, 'root', {enumerable: true, get() {called++; throw Error();}});
  refused(() => prepareProviderHistoryReaderPackage(unsafe)); assert.equal(called, 0);
});
test('builder absence stays unselected; partial/invalid explicit pins refuse', () => {
  assert.equal(providerHistoryReaderBuildExpectation({}), null);
  for (const env of [{ARE_COMPANION_HISTORY_READER_NODE_SHA256: expectedNode},
    {ARE_COMPANION_HISTORY_READER_SOURCE_CLOSURE_SHA256: closure.closure_digest},
    {ARE_COMPANION_HISTORY_READER_SOURCE_CLOSURE_SHA256: 'bad', ARE_COMPANION_HISTORY_READER_NODE_SHA256: expectedNode}]) {
    refused(() => providerHistoryReaderBuildExpectation(env));
  }
  assert.deepEqual(providerHistoryReaderBuildExpectation({ARE_COMPANION_HISTORY_READER_SOURCE_CLOSURE_SHA256: closure.closure_digest,
    ARE_COMPANION_HISTORY_READER_NODE_SHA256: expectedNode}), {source_closure_digest: closure.closure_digest, node_sha256: expectedNode, node_version: process.version});
});
for (const backend of ['codex', 'dsh']) test('original owner + package-bound full backend/history selection: ' + backend, async t => {
  const dir = temporary(t), state_dir = join(dir, 'state'); fs.mkdirSync(state_dir, {mode: 0o700});
  const consumer_id = backend === 'codex' ? 'codex:human-chat' : 'dsh:web-host', token = 'c'.repeat(64);
  const token_file = join(dir, 'token'), selection_path = join(dir, 'selection.json'); fs.writeFileSync(token_file, token, {mode: 0o600});
  fs.writeFileSync(selection_path, JSON.stringify({schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: backend,
    socket_path: join(dir, 'provider.sock'), bindings: [{consumer_id, lane: 'interaction-bound', providers: ['intent_provider'], requirement_seed: 'none'}],
    limits: {timeout_ms: 1500, max_frame_bytes: 8192, max_in_flight: 2}}), {mode: 0o600});
  const selected = loadGatewayProviderSelection({selection_path, selection_sha256: sha(fs.readFileSync(selection_path)), backend_agent: backend,
    loaded_profile: {gateway: {allowed_clients: [{consumer_id, lane: 'interaction-bound'}]}}});
  let calls = 0;
  const service = createGatewayProviderEndpointService({selected, token, durable_state: {state_dir, binding_digest: 'b'.repeat(64)},
    provider_bindings: new Map([[consumer_id, {lane: 'interaction-bound', providers: {intent_provider: () => {calls++; return {private_return: 'never render'};}}}]])});
  const client = createGatewayProviderEndpointClient({selected, token}); t.after(async () => {client.close(); await service.close();}); await service.start();
  const issued = service.provisionHistorySource({configuration_path: join(dir, 'history.json'), token_file, token_sha256: sha(token)});
  const p = packaged(), readerPath = join(dir, 'reader.json'); fs.writeFileSync(readerPath, JSON.stringify(p.selection), {mode: 0o600});
  const request = {issued, reader: {root, selection_path: readerPath, selection_sha256: p.selection_digest},
    packaged: p, package_digest: p.package_digest, backend: {node_path: fs.realpathSync(process.execPath), entry_path: join(root, 'bin/are.mjs')}};
  const before = tree(dir), chosen = selectPackagedProviderHistoryCompanionSource(request);
  assert.equal(chosen.environment.ARE_COMPANION_NODE, request.backend.node_path);
  assert.equal(chosen.environment.ARE_COMPANION_ENTRY, request.backend.entry_path);
  assert.equal(Object.keys(chosen.environment).length, 6); assert.equal(calls, 0); assert.deepEqual(tree(dir), before);
  await client.bindings().get(consumer_id).providers.intent_provider({private_prompt: 'never render'}); await service.close();
  const embedded = fs.readFileSync(new URL('./provider-history-reader.mjs', import.meta.url), 'utf8')
    + '\nawait runProviderHistoryReader(process.argv.slice(1));';
  const retained = tree(dir);
  const read = spawnSync(chosen.environment.ARE_COMPANION_NODE, ['--experimental-vm-modules', '--input-type=module', '--no-warnings', '--eval', embedded,
    '--', '--root', root, '--selection', readerPath, '--selection-sha256', p.selection_digest,
    '--config', issued.configuration_path, '--config-sha256', issued.configuration_digest], {env: {}, encoding: 'utf8', timeout: 5000, maxBuffer: 16384});
  assert.equal(read.status, 0, read.stderr); const observation = JSON.parse(read.stdout).observation;
  assert.equal(observation.backend_agent, backend); assert.equal(observation.retained_output_count, 1);
  assert.equal(observation.source_digest, issued.owner_source_digest); assert.equal(calls, 1); assert.deepEqual(tree(dir), retained);
  assert.doesNotMatch(read.stdout, /private_prompt|never render|token_file|state_dir/);
  for (const change of [v => {v.package_digest = 'a'.repeat(64);}, v => {v.backend.entry_path = join(dir, 'foreign.mjs');},
    v => {v.reader.root = dir;}, v => {v.reader.selection_sha256 = 'a'.repeat(64);}, v => {v.backend.node_path = token_file;}]) {
    const v = clone(request); change(v); assert.throws(() => selectPackagedProviderHistoryCompanionSource(v), /history.packaged-launch-selection-unverified/);
  }
  assert.deepEqual(tree(dir), retained);
});
test('both builder sources integrate opt-in package preparation without selecting runtime config', () => {
  for (const name of ['build-linux.mjs', 'build-windows.mjs']) {
    const source = fs.readFileSync(new URL('./' + name, import.meta.url), 'utf8');
    assert.match(source, /const historyExpectation = providerHistoryReaderBuildExpectation\(\)/);
    assert.match(source, /if \(historyExpectation\)/); assert.match(source, /prepareProviderHistoryReaderPackage\(/);
    assert.match(source, /history\.source_closure_digest !== closure\.closure_digest/);
    assert.match(source, /provider-history-reader-package\.json/); assert.match(source, /flag: 'wx'/);
    assert.match(source, /let historyReaderPackage = null/);
    assert.match(source, /provider_history_reader_package: historyReaderPackage/);
    assert.doesNotMatch(source, /ARE_COMPANION_PROVIDER_HISTORY_CONFIG|ARE_COMPANION_PROVIDER_HISTORY_READER_SELECTION/);
  }
});

// Open Questions: fixture independent pins are not signed/frozen package approval;
// no actual builder/staging/native app, model/provider or installed acceptance.
