import assert from 'node:assert/strict';
import {fork, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import {createGatewayProviderEndpointClient, createGatewayProviderEndpointService, loadGatewayProviderSelection,
  validProviderHistoryObservation} from '../index.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const entry = fileURLToPath(new URL('../bin/are-provider-history.mjs', import.meta.url));
function fixture(t, backend = 'codex') {
  const root = fs.mkdtempSync(join(tmpdir(), 'are-provider-history-ui265-')); fs.chmodSync(root, 0o700);
  const state_dir = join(root, 'state'); fs.mkdirSync(state_dir, {mode: 0o700});
  const token = 'c'.repeat(64), token_file = join(root, 'token'), selection_path = join(root, 'selection.json');
  const consumer_id = backend === 'codex' ? 'codex:human-chat' : 'dsh:web-host';
  fs.writeFileSync(token_file, token, {mode: 0o600});
  fs.writeFileSync(selection_path, JSON.stringify({schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: backend,
    socket_path: join(root, 'provider.sock'), bindings: [{consumer_id, lane: 'interaction-bound', providers: ['intent_provider'], requirement_seed: 'none'}],
    limits: {timeout_ms: 1500, max_frame_bytes: 8192, max_in_flight: 2}}), {mode: 0o600});
  const config = {schema_version: 'are.provider-history-source/v1', backend_agent: backend, selection_path,
    selection_sha256: sha(fs.readFileSync(selection_path)), allowed_clients: [{consumer_id, lane: 'interaction-bound'}],
    state_dir, binding_digest: 'b'.repeat(64), token_file, token_sha256: sha(token), qualification: 'unqualified', authority_effect: 'none'};
  const path = join(root, 'history.json'), save = () => {fs.writeFileSync(path, JSON.stringify(config), {mode: 0o600});}; save();
  const selected = loadGatewayProviderSelection({selection_path, selection_sha256: config.selection_sha256, backend_agent: backend,
    loaded_profile: {gateway: {allowed_clients: config.allowed_clients}}});
  const children = [], services = [], clients = []; let calls = 0;
  t.after(async () => {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) {
      const ended = once(child, 'exit'); child.kill('SIGKILL'); await ended;
    }
    for (const client of clients) client.close(); for (const service of services) await service.close();
    fs.rmSync(root, {recursive: true, force: true});
  });
  const run = (args = ['--config', path, '--config-sha256', sha(fs.readFileSync(path))]) =>
    spawnSync(process.execPath, [entry, ...args], {encoding: 'utf8', timeout: 5000, maxBuffer: 16384});
  const complete = async () => {
    const service = createGatewayProviderEndpointService({selected, token, durable_state: {state_dir, binding_digest: config.binding_digest},
      provider_bindings: new Map([[consumer_id, {lane: 'interaction-bound', providers: {intent_provider: input => {
        calls++; return {private_return: 'never display', input};
      }}}]])}); services.push(service); await service.start();
    const client = createGatewayProviderEndpointClient({selected, token}); clients.push(client);
    await client.bindings().get(consumer_id).providers.intent_provider({private_prompt: 'never display'}); await service.close();
  };
  const crash = async mode => {
    const child = fork(fileURLToPath(new URL('./fixtures/provider-outcome-witness.mjs', import.meta.url)),
      [selection_path, state_dir, mode], {stdio: ['ignore', 'ignore', 'ignore', 'ipc']}); children.push(child);
    let ready = false; child.on('message', v => {if (v.kind === 'ready') ready = true;});
    for (let n = 0; !ready && child.exitCode === null && child.signalCode === null && n < 400; n++) await new Promise(r => setTimeout(r, 10));
    assert.equal(ready, true); const ended = once(child, 'exit');
    const client = createGatewayProviderEndpointClient({selected, token}); clients.push(client);
    await assert.rejects(client.bindings().get(consumer_id).providers.intent_provider({private_prompt: 'unknown delivery'}));
    const [, signal] = await ended; assert.equal(signal, 'SIGKILL');
  };
  return {root, config, path, save, run, complete, crash, calls: () => calls};
}
function tree(root) {return fs.readdirSync(root).sort().map(name => {const path = join(root, name), s = fs.lstatSync(path);
  return {name, ino: s.ino, mode: s.mode, size: s.size, mtime: s.mtimeMs, ctime: s.ctimeMs,
    ...(s.isDirectory() ? {children: tree(path)} : s.isFile() ? {sha: sha(fs.readFileSync(path))} : {})};});}
function refused(result) {assert.equal(result.status, 2, result.stderr); assert.equal(result.stdout, '');
  assert.equal(result.stderr, 'history.read-failed\n'); assert.equal(result.signal, null);}

for (const backend of ['codex', 'dsh']) {
  test('explicit fresh-process collector verifies completed output without contents or writes: ' + backend,
    {skip: process.platform !== 'linux'}, async t => {
      const h = fixture(t, backend); await h.complete(); const before = tree(h.root);
      const first = h.run(), second = h.run(); assert.equal(first.status, 0, first.stderr); assert.equal(second.status, 0, second.stderr);
      const value = JSON.parse(first.stdout), next = JSON.parse(second.stdout);
      assert.deepEqual(Object.keys(value).sort(), ['configuration_digest', 'observation', 'schema_version']);
      assert.equal(value.configuration_digest, sha(fs.readFileSync(h.path))); assert.equal(validProviderHistoryObservation(value.observation), true);
      assert.equal(value.observation.record_count, 1); assert.equal(value.observation.retained_output_count, 1);
      assert.equal(value.observation.backend_agent, backend); assert.equal(next.observation.snapshot_digest, value.observation.snapshot_digest);
      assert.doesNotMatch(first.stdout + first.stderr, /never display|private_prompt|token_file|state_dir|consumer_id/);
      assert.equal(h.calls(), 1); assert.deepEqual(tree(h.root), before);
    });
  for (const mode of ['before-witness', 'after-directory-sync']) test('collector reads actual interrupted Node owner without retry: ' + backend + ':' + mode,
    {skip: process.platform !== 'linux'}, async t => {
      const h = fixture(t, backend); await h.crash(mode); const before = tree(h.root), result = h.run();
      assert.equal(result.status, 0, result.stderr); const v = JSON.parse(result.stdout).observation;
      assert.equal(v.record_count, 1); assert.equal(v.retained_output_count, mode === 'before-witness' ? 0 : 1);
      assert.equal(v.unfinished_with_output_count, mode === 'before-witness' ? 0 : 1);
      assert.equal(v.unfinished_without_output_count, mode === 'before-witness' ? 1 : 0);
      assert.equal(v.provider_redispatch_allowed, false); assert.deepEqual(tree(h.root), before);
    });
}
test('verified empty scope reports zero; absent root refuses intact', {skip: process.platform !== 'linux'}, t => {
  const h = fixture(t), before = tree(h.root), value = h.run(); assert.equal(value.status, 0, value.stderr);
  assert.equal(JSON.parse(value.stdout).observation.record_count, 0); assert.deepEqual(tree(h.root), before);
  h.config.state_dir = join(h.root, 'missing'); h.save(); const missing = tree(h.root); refused(h.run()); assert.deepEqual(tree(h.root), missing);
});
test('configuration, source, credential and binding pin mismatches refuse with closed errors', {skip: process.platform !== 'linux'}, t => {
  for (const kind of ['config-pin', 'source-pin', 'credential-pin', 'binding', 'allowlist', 'extra', 'authority', 'backend']) {
    const h = fixture(t); let args;
    if (kind === 'config-pin') args = ['--config', h.path, '--config-sha256', 'a'.repeat(64)];
    else if (kind === 'source-pin') h.config.selection_sha256 = 'a'.repeat(64);
    else if (kind === 'credential-pin') h.config.token_sha256 = 'a'.repeat(64);
    else if (kind === 'binding') h.config.binding_digest = 'not a digest';
    else if (kind === 'allowlist') h.config.allowed_clients[0].consumer_id = 'foreign';
    else if (kind === 'extra') h.config.private_extra = 'never echo';
    else if (kind === 'authority') h.config.authority_effect = 'approved';
    else h.config.backend_agent = 'dsh';
    h.save(); const before = tree(h.root); refused(h.run(args)); assert.deepEqual(tree(h.root), before);
  }
});
test('nonprivate, linked, oversized or non-UTF8 credentials/configuration refuse', {skip: process.platform !== 'linux'}, t => {
  for (const kind of ['config-mode', 'token-mode', 'parent-mode', 'symlink', 'hardlink', 'oversized', 'non-utf8']) {
    const h = fixture(t);
    if (kind === 'config-mode') fs.chmodSync(h.path, 0o644);
    if (kind === 'token-mode') fs.chmodSync(h.config.token_file, 0o644);
    if (kind === 'parent-mode') fs.chmodSync(h.root, 0o755);
    if (kind === 'symlink') {const link = join(h.root, 'linked'); fs.symlinkSync(h.path, link); h.path = link;}
    if (kind === 'hardlink') fs.linkSync(h.path, join(h.root, 'linked'));
    if (kind === 'oversized') fs.writeFileSync(h.path, ' '.repeat(32769));
    if (kind === 'non-utf8') {const bytes = Buffer.alloc(64, 0xe1); fs.writeFileSync(h.config.token_file, bytes);
      h.config.token_sha256 = sha(bytes); h.save();}
    const before = tree(h.root); refused(h.run(kind === 'symlink'
      ? ['--config', h.path, '--config-sha256', sha(fs.readFileSync(h.path))] : undefined)); assert.deepEqual(tree(h.root), before);
  }
});
test('valid but foreign journal binding refuses instead of showing empty or adopted history',
  {skip: process.platform !== 'linux'}, async t => {
    const h = fixture(t); await h.complete(); h.config.binding_digest = 'd'.repeat(64); h.save();
    const before = tree(h.root); refused(h.run()); assert.deepEqual(tree(h.root), before); assert.equal(h.calls(), 1);
  });
test('unknown/missing CLI arguments never start a source or leak input', t => {
  const h = fixture(t); for (const args of [[], ['--config', h.path], ['--config', h.path, '--config-sha256', 'a'.repeat(64), '--repair'],
    ['--config', 'private input', '--config-sha256', 'invalid']]) refused(h.run(args));
});

test('actual completed fixture collector readings feed the real manual renderer for both backends',
  {skip: process.platform !== 'linux'}, async t => {
    const app = fs.readFileSync(new URL('../../../apps/desktop-companion/ui/app.js', import.meta.url), 'utf8');
    for (const backend of ['codex', 'dsh']) {
      const h = fixture(t, backend); await h.complete(); const before = tree(h.root), read = h.run();
      assert.equal(read.status, 0, read.stderr); const value = JSON.parse(read.stdout), nodes = new Map();
      const node = () => ({textContent: '', children: [], dataset: {}, setAttribute() {},
        replaceChildren(...v) {this.children = v;}, append(...v) {this.children.push(...v);}});
      const document = {documentElement: {dataset: {page: 'test'}}, createElement: node,
        getElementById(id) {if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id);}};
      const commands = [], context = vm.createContext({document, setTimeout, clearTimeout, TextEncoder,
        globalThis: {__TAURI__: {core: {invoke: command => {
          if (command === 'get_preferences') return Promise.resolve({skin: 'verdant', orbPlacement: 'bottom-right'});
          commands.push(command); return Promise.resolve(value);
        }}}}});
      vm.runInContext(app, context); await context.readVerifiedProviderHistory();
      assert.deepEqual(commands, ['get_provider_history_snapshot']);
      const text = nodes.get('verified-provider-history-result').children.map(v => v.textContent).join(' ');
      assert.match(text, new RegExp(backend + '.*At read: records 1.*retained returns 1'));
      assert.match(text, new RegExp(value.configuration_digest)); assert.match(text, new RegExp(value.observation.snapshot_digest));
      assert.doesNotMatch(text, /never display|private_prompt|token_file|state_dir/); assert.deepEqual(tree(h.root), before);
    }
  });

// Open Questions: offline Node actors prove these candidate reads, not native
// Codex/DSH, installed transport, Windows ACLs, delivery or recovery permission.
