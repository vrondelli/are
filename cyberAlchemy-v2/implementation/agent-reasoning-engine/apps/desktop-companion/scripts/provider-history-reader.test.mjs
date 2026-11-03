import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {SourceTextModule} from 'node:vm';
import test from 'node:test';
import {captureProviderHistoryReader} from './provider-history-reader.mjs';
import {selectProviderHistoryCompanionSource} from './provider-history-launch.mjs';
import {createGatewayProviderEndpointClient, createGatewayProviderEndpointService, loadGatewayProviderSelection}
  from '../../../packages/codex-app-server-wrapper/index.mjs';

const ENTRY = 'packages/codex-app-server-wrapper/bin/are-provider-history.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const root = fileURLToPath(new URL('../../../', import.meta.url));
const embedded = fs.readFileSync(new URL('./provider-history-reader.mjs', import.meta.url), 'utf8')
  + '\nawait runProviderHistoryReader(process.argv.slice(1));';
const clone = value => JSON.parse(JSON.stringify(value));
function temporary(t) {
  const path = fs.mkdtempSync(join(tmpdir(), 'are-history-reader273-')); fs.chmodSync(path, 0o700);
  t.after(() => fs.rmSync(path, {recursive: true, force: true})); return path;
}
function selection(readerRoot) {
  const sources = [], seen = new Set(), pending = [ENTRY];
  while (pending.length) {
    const key = pending.pop(); if (seen.has(key)) continue; seen.add(key);
    const path = resolve(readerRoot, key), bytes = fs.readFileSync(path);
    sources.push({path: key, sha256: sha(bytes), byte_count: bytes.length});
    const m = new SourceTextModule(bytes.toString('utf8'));
    for (const r of m.moduleRequests) if (r.specifier.startsWith('.')) pending.push(relative(readerRoot, resolve(dirname(path), r.specifier)));
  }
  return {schema_version: 'are.provider-history-reader-selection/v1', entry: ENTRY,
    node_version: process.version, node_sha256: sha(fs.readFileSync(process.execPath)),
    sources: sources.sort((a, b) => a.path.localeCompare(b.path)), qualification: 'unqualified', authority_effect: 'none'};
}
function pin(t, readerRoot = root, value = selection(readerRoot)) {
  const dir = temporary(t), path = join(dir, 'reader.json');
  fs.writeFileSync(path, JSON.stringify(value), {mode: 0o600});
  return {value, dir, path, input: {root: resolve(readerRoot), selection_path: path, selection_sha256: sha(fs.readFileSync(path))}};
}
function invoke(reader, config, configPin, extra = [], source = embedded) {
  return spawnSync(process.execPath, ['--experimental-vm-modules', '--input-type=module', '--no-warnings', '--eval', source, '--',
    '--root', reader.root, '--selection', reader.selection_path, '--selection-sha256', reader.selection_sha256,
    '--config', config, '--config-sha256', configPin, ...extra], {encoding: 'utf8', timeout: 5000, maxBuffer: 32768, env: {}});
}
function tree(dir) {return fs.readdirSync(dir).sort().map(name => {const path = join(dir, name), s = fs.lstatSync(path);
  return {name, ino: s.ino, mode: s.mode, size: s.size, mtime: s.mtimeMs, ctime: s.ctimeMs,
    ...(s.isDirectory() ? {children: tree(path)} : s.isFile() ? {sha: sha(fs.readFileSync(path))} : {})};});}
function refuse(run) {assert.equal(run.status, 2, run.stderr); assert.equal(run.stdout, '');
  assert.match(run.stderr, /history.reader-unverified\n$/); assert.doesNotMatch(run.stderr, /private_prompt|token_file|state_dir/);}

for (const backend of ['codex', 'dsh']) test('embedded captured reader + explicit host selection read actual owner: ' + backend, async t => {
  const dir = temporary(t), state_dir = join(dir, 'state'); fs.mkdirSync(state_dir, {mode: 0o700});
  const consumer_id = backend === 'codex' ? 'codex:human-chat' : 'dsh:web-host', token = 'c'.repeat(64);
  const token_file = join(dir, 'token'), selection_path = join(dir, 'selection.json');
  fs.writeFileSync(token_file, token, {mode: 0o600});
  fs.writeFileSync(selection_path, JSON.stringify({schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: backend,
    socket_path: join(dir, 'provider.sock'), bindings: [{consumer_id, lane: 'interaction-bound', providers: ['intent_provider'], requirement_seed: 'none'}],
    limits: {timeout_ms: 1500, max_frame_bytes: 8192, max_in_flight: 2}}), {mode: 0o600});
  const selected = loadGatewayProviderSelection({selection_path, selection_sha256: sha(fs.readFileSync(selection_path)), backend_agent: backend,
    loaded_profile: {gateway: {allowed_clients: [{consumer_id, lane: 'interaction-bound'}]}}});
  let calls = 0;
  const service = createGatewayProviderEndpointService({selected, token, durable_state: {state_dir, binding_digest: 'b'.repeat(64)},
    provider_bindings: new Map([[consumer_id, {lane: 'interaction-bound', providers: {intent_provider: () => {calls++; return {private_return: 'never render'};}}}]])});
  const client = createGatewayProviderEndpointClient({selected, token});
  t.after(async () => {client.close(); await service.close();});
  await service.start();
  const issued = service.provisionHistorySource({configuration_path: join(dir, 'history.json'), token_file, token_sha256: sha(token)});
  const p = pin(t), beforeSelection = tree(dir), selectedReader = selectProviderHistoryCompanionSource({issued, reader: p.input});
  assert.deepEqual(tree(dir), beforeSelection); assert.equal(calls, 0); assert.equal(selectedReader.reader_source_count, 38);
  assert.equal(p.value.sources.find(row=>row.path==='packages/request-intent-runtime/src/requirement-operation-fast-path.mjs')?.sha256,
    'd75a04dbc73cfede421f5118973f5660e90fe3a3876790935a4c7ed801137c42');
  assert.equal(selectedReader.environment.ARE_COMPANION_PROVIDER_HISTORY_CONFIG, issued.configuration_path);
  assert.equal(selectedReader.environment.ARE_COMPANION_PROVIDER_HISTORY_READER_SELECTION_SHA256, p.input.selection_sha256);
  assert.equal(selectedReader.qualification, 'unqualified'); assert.equal(selectedReader.authority_effect, 'none');
  let run = invoke(p.input, issued.configuration_path, issued.configuration_digest);
  assert.equal(run.status, 0, run.stderr); assert.equal(JSON.parse(run.stdout).observation.record_count, 0);
  await client.bindings().get(consumer_id).providers.intent_provider({private_prompt: 'never render'}); await service.close();
  const retained = tree(dir); run = invoke(p.input, issued.configuration_path, issued.configuration_digest);
  assert.equal(run.status, 0, run.stderr); const observation = JSON.parse(run.stdout).observation;
  assert.equal(observation.backend_agent, backend); assert.equal(observation.record_count, 1);
  assert.equal(observation.retained_output_count, 1); assert.equal(observation.source_digest, issued.owner_source_digest);
  assert.equal(calls, 1); assert.deepEqual(tree(dir), retained);
  assert.doesNotMatch(run.stdout, /never render|private_prompt|token_file|state_dir/);
  const before = tree(dir);
  assert.throws(() => selectProviderHistoryCompanionSource({issued: {...issued, configuration_digest: 'f'.repeat(64)}, reader: p.input}), /history.launch-selection-unverified/);
  assert.throws(() => selectProviderHistoryCompanionSource({issued: {...issued, qualification: 'qualified'}, reader: p.input}), /history.launch-selection-unverified/);
  assert.deepEqual(tree(dir), before);
});

function synthetic(t, source = 'process.stdout.write("captured-only\\n");') {
  const readerRoot = temporary(t), path = join(readerRoot, ENTRY); fs.mkdirSync(dirname(path), {recursive: true}); fs.writeFileSync(path, source);
  const bytes = fs.readFileSync(path);
  const value = {schema_version: 'are.provider-history-reader-selection/v1', entry: ENTRY,
    node_version: process.version, node_sha256: sha(fs.readFileSync(process.execPath)),
    sources: [{path: ENTRY, sha256: sha(bytes), byte_count: bytes.length}], qualification: 'unqualified', authority_effect: 'none'};
  const p = pin(t, readerRoot, value); return {...p, readerRoot, sourcePath: path};
}
test('wrong interpreter/source/manifest/version/closure pins refuse before selected evaluation', t => {
  for (const kind of ['manifest', 'node', 'version', 'source', 'bytes', 'missing', 'extra', 'authority', 'entry', 'unknown']) {
    const p = synthetic(t); const value = clone(p.value);
    if (kind === 'node') value.node_sha256 = 'a'.repeat(64);
    if (kind === 'version') value.node_version = 'v0.0.0';
    if (kind === 'source') value.sources[0].sha256 = 'a'.repeat(64);
    if (kind === 'bytes') value.sources[0].byte_count++;
    if (kind === 'missing') value.sources = [];
    if (kind === 'extra') {const path = join(p.readerRoot, 'packages/unused.mjs'); fs.writeFileSync(path, 'export const unused = 1;');
      value.sources.push({path: 'packages/unused.mjs', sha256: sha(fs.readFileSync(path)), byte_count: fs.statSync(path).size});}
    if (kind === 'authority') value.authority_effect = 'approved';
    if (kind === 'entry') value.entry = 'packages/other.mjs';
    if (kind === 'unknown') value.accept_current = true;
    fs.writeFileSync(p.path, JSON.stringify(value)); p.input.selection_sha256 = kind === 'manifest' ? 'a'.repeat(64) : sha(fs.readFileSync(p.path));
    const before = tree(p.readerRoot); refuse(invoke(p.input, p.path, p.input.selection_sha256)); assert.deepEqual(tree(p.readerRoot), before);
  }
});
test('relative/redirected/nonprivate selection and redirected source refuse', t => {
  for (const kind of ['relative', 'mode', 'link', 'hardlink', 'source-link']) {
    const p = synthetic(t);
    if (kind === 'relative') p.input.selection_path = relative(process.cwd(), p.path);
    if (kind === 'mode') fs.chmodSync(p.path, 0o644);
    if (kind === 'link') {fs.symlinkSync(p.path, join(p.dir, 'link')); p.input.selection_path = join(p.dir, 'link');}
    if (kind === 'hardlink') fs.linkSync(p.path, join(p.dir, 'link'));
    if (kind === 'source-link') {fs.renameSync(p.sourcePath, p.sourcePath + '.old'); fs.symlinkSync(p.sourcePath + '.old', p.sourcePath);}
    refuse(invoke(p.input, p.path, p.input.selection_sha256));
  }
});
test('unlisted local, foreign package and dynamic import cannot execute', t => {
  for (const source of ['import "./missing.mjs";', 'import "foreign";', 'await import("node:fs");']) {
    const p = synthetic(t, source);
    refuse(invoke(p.input, p.path, p.input.selection_sha256));
  }
});
test('captured execution ignores subsequent same-path source substitution', async t => {
  const p = synthetic(t), reader = captureProviderHistoryReader(p.input);
  fs.writeFileSync(p.sourcePath, 'process.stdout.write("substituted\\n");');
  const originalArgv = process.argv;
  const records = [], write = process.stdout.write; process.stdout.write = bytes => {records.push(String(bytes)); return true;};
  try {await reader.evaluate(p.path, p.input.selection_sha256);} finally {process.stdout.write = write;}
  assert.deepEqual(records, ['captured-only\n']);
  assert.equal(process.argv, originalArgv);
  assert.throws(() => captureProviderHistoryReader(p.input), /history.reader-unverified/);
});
test('closed input refuses accessors/symbols and unknown native arguments without getters', t => {
  const p = synthetic(t); let calls = 0; const input = {...p.input};
  Object.defineProperty(input, 'root', {enumerable: true, get() {calls++; throw Error('secret');}});
  assert.throws(() => captureProviderHistoryReader(input), /history.reader-unverified/); assert.equal(calls, 0);
  assert.throws(() => captureProviderHistoryReader({...p.input, [Symbol('hidden')]: true}), /history.reader-unverified/);
  const launch = {}; Object.defineProperty(launch, 'issued', {enumerable: true, get() {calls++; throw Error();}});
  launch.reader = p.input; assert.throws(() => selectProviderHistoryCompanionSource(launch), /history.launch-selection-unverified/); assert.equal(calls, 0);
  refuse(invoke(p.input, p.path, p.input.selection_sha256, ['--repair']));
});
test('oversized selection/source and path traversal refuse without executing selected code', t => {
  for (const kind of ['selection', 'source', 'traversal', 'duplicate', 'cardinality']) {
    const p = synthetic(t), value = clone(p.value);
    if (kind === 'selection') fs.writeFileSync(p.path, ' '.repeat(131073));
    else {
      if (kind === 'source') {fs.writeFileSync(p.sourcePath, ' '.repeat(1048577));
        value.sources[0].sha256 = sha(fs.readFileSync(p.sourcePath)); value.sources[0].byte_count = 1048577;}
      if (kind === 'traversal') value.sources[0].path = 'packages/../../outside.mjs';
      if (kind === 'duplicate') value.sources.push(clone(value.sources[0]));
      if (kind === 'cardinality') value.sources = Array.from({length: 129}, () => clone(value.sources[0]));
      fs.writeFileSync(p.path, JSON.stringify(value));
    }
    p.input.selection_sha256 = sha(fs.readFileSync(p.path)); const before = tree(p.readerRoot);
    refuse(invoke(p.input, p.path, p.input.selection_sha256)); assert.deepEqual(tree(p.readerRoot), before);
  }
});
test('private history child excludes inherited Node options and unrelated source credentials', t => {
  const p = synthetic(t, 'if(process.env.NODE_OPTIONS || process.env.ARE_ADAPTER_OBSERVATION_TOKEN) throw Error("inherited"); process.stdout.write("isolated\\n");');
  const previous = {options: process.env.NODE_OPTIONS, token: process.env.ARE_ADAPTER_OBSERVATION_TOKEN};
  process.env.NODE_OPTIONS = '--import=/private/never-run.mjs'; process.env.ARE_ADAPTER_OBSERVATION_TOKEN = 'never inherit';
  try {const run = invoke(p.input, p.path, p.input.selection_sha256); assert.equal(run.status, 0, run.stderr); assert.equal(run.stdout, 'isolated\n');}
  finally {
    for (const [key, value] of [['NODE_OPTIONS', previous.options], ['ARE_ADAPTER_OBSERVATION_TOKEN', previous.token]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
test('native source embeds the exact reader and Windows staging retains its compile-time input', () => {
  const native = fs.readFileSync(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
  const windows = fs.readFileSync(new URL('./build-windows.mjs', import.meta.url), 'utf8');
  assert.match(native, /include_str!\("\.\.\/\.\.\/scripts\/provider-history-reader\.mjs"\)/);
  assert.match(native, /await runProviderHistoryReader\(process\.argv\.slice\(1\)\)/);
  assert.match(native, /if embedded_history \{ command\.env_clear\(\); \}/);
  const start = windows.indexOf('function copySource('), end = windows.indexOf('cpSync(join(appRoot, "ui")', start);
  assert.ok(start > 0 && end > start);
  assert.match(windows.slice(start, end), /"scripts\/provider-history-reader\.mjs"/);
});

// Open Questions: these are embedded-source Node fixtures, not compiled/native
// Companion, actual Codex/DSH/model execution, signed packaging or Windows proof.
