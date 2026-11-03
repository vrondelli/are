import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {createGatewayProviderEndpointService, createGatewayProviderEndpointClient, loadGatewayProviderSelection} from '../index.mjs';
const sha = v => createHash('sha256').update(v).digest('hex');
const collector = fileURLToPath(new URL('../bin/are-provider-history.mjs', import.meta.url));
async function fixture(t, backend = 'codex', start = true, durable = true, clientCount = 1) {
  const root = fs.mkdtempSync(join(tmpdir(), 'are-history-owner272-')); fs.chmodSync(root, 0o700);
  const state_dir = join(root, 'state'); fs.mkdirSync(state_dir, {mode: 0o700});
  const selection_path = join(root, 'selection.json'), token_file = join(root, 'token'), token = 'c'.repeat(64);
  fs.writeFileSync(token_file, token, {mode: 0o600});
  const consumer_id = backend === 'codex' ? 'codex:human-chat' : 'dsh:web-host';
  const allowed_clients = clientCount === 1 ? [{consumer_id, lane: 'interaction-bound'}]
    : Array.from({length: clientCount}, (_, i) => ({consumer_id: 'consumer-' + i + '-' + 'x'.repeat(240), lane: 'interaction-bound'}));
  fs.writeFileSync(selection_path, JSON.stringify({schema_version: 'are.gateway-provider-endpoint-selection/v1',
    backend_agent: backend, socket_path: join(root, 'provider.sock'),
    bindings: allowed_clients.map(row => ({...row, providers: ['intent_provider'], requirement_seed: 'none'})),
    limits: {timeout_ms: 1500, max_frame_bytes: 8192, max_in_flight: 2}}), {mode: 0o600});
  const selected = loadGatewayProviderSelection({selection_path, selection_sha256: sha(fs.readFileSync(selection_path)),
    backend_agent: backend, loaded_profile: {gateway: {allowed_clients}}});
  const durable_state = {state_dir, binding_digest: 'b'.repeat(64)};
  let calls = 0;
  const service = createGatewayProviderEndpointService({selected, token, durable_state: durable ? durable_state : null,
    provider_bindings: new Map(allowed_clients.map(row => [row.consumer_id, {lane: row.lane, providers: {intent_provider: () => {
      calls++; return {private_return: 'must never leave the collector'};
    }}}]))});
  const clients = [];
  t.after(async () => {for (const client of clients) client.close(); await service.close(); fs.rmSync(root, {recursive: true, force: true});});
  if (start) await service.start();
  const configuration_path = join(root, 'history.json');
  const input = {configuration_path, token_file, token_sha256: sha(token)};
  const issue = value => service.provisionHistorySource(value ?? input);
  const collect = issued => spawnSync(process.execPath, [collector, '--config', issued.configuration_path,
    '--config-sha256', issued.configuration_digest], {encoding: 'utf8', timeout: 5000, maxBuffer: 16384});
  const complete = async () => {
    const client = createGatewayProviderEndpointClient({selected, token}); clients.push(client);
    await client.bindings().get(consumer_id).providers.intent_provider({private_prompt: 'never display'});
  };
  return {root, selected, durable_state, allowed_clients, service, input, issue, collect, complete, calls: () => calls};
}
function fingerprint(root) {
  return fs.readdirSync(root).sort().map(name => {const path = join(root, name), s = fs.lstatSync(path);
    return {name, ino: s.ino, mode: s.mode, size: s.size, mtime: s.mtimeMs, ctime: s.ctimeMs,
      ...(s.isDirectory() ? {children: fingerprint(path)} : s.isFile() ? {sha: sha(fs.readFileSync(path))} : {})};
  });
}
const rejected = () => error => error.code === 'gateway.provider-history-source-provision-failed'
  && error.message === 'gateway.provider-history-source-provision-failed';

for (const backend of ['codex', 'dsh']) test('actual owner issues private source; fresh collector restores completed history: ' + backend,
  {skip: process.platform !== 'linux'}, async t => {
    const h = await fixture(t, backend), before = fingerprint(h.durable_state.state_dir);
    const issued = h.issue();
    assert.equal(issued.schema_version, 'are.provider-history-source-issued/v1');
    assert.equal(issued.backend_agent, backend);
    assert.equal(issued.qualification, 'unqualified'); assert.equal(issued.authority_effect, 'none');
    assert.equal(issued.persistence, 'file-and-parent-fsync-observed'); assert.equal(h.calls(), 0);
    assert.deepEqual(fingerprint(h.durable_state.state_dir), before);
    const bytes = fs.readFileSync(issued.configuration_path), config = JSON.parse(bytes);
    assert.equal(issued.configuration_digest, sha(bytes)); assert.equal(issued.configuration_bytes, bytes.length);
    assert.ok(bytes.length <= 32768); assert.equal(fs.statSync(issued.configuration_path).mode & 0o777, 0o600);
    assert.deepEqual(config.allowed_clients, h.selected.value.bindings.map(r => ({consumer_id: r.consumer_id, lane: r.lane})));
    assert.equal(config.state_dir, h.durable_state.state_dir); assert.equal(config.binding_digest, h.durable_state.binding_digest);
    assert.deepEqual(issued.companion_environment, {ARE_COMPANION_PROVIDER_HISTORY_CONFIG: issued.configuration_path,
      ARE_COMPANION_PROVIDER_HISTORY_CONFIG_SHA256: issued.configuration_digest});
    let read = h.collect(issued); assert.equal(read.status, 0, read.stderr);
    assert.equal(JSON.parse(read.stdout).observation.record_count, 0);
    await h.complete(); await h.service.close();
    const retained = fingerprint(h.root); read = h.collect(issued);
    assert.equal(read.status, 0, read.stderr);
    const value = JSON.parse(read.stdout);
    assert.equal(value.observation.source_digest, issued.owner_source_digest);
    assert.equal(value.observation.record_count, 1); assert.equal(value.observation.retained_output_count, 1);
    assert.equal(value.observation.provider_redispatch_allowed, false);
    assert.equal(h.calls(), 1); assert.deepEqual(fingerprint(h.root), retained);
    assert.doesNotMatch(read.stdout + read.stderr, /never display|private_prompt|must never leave|state_dir|token_file/);
  });

test('source issuance remains bound to the actual captured owner after caller data mutation',
  {skip: process.platform !== 'linux'}, async t => {
    const h = await fixture(t);
    h.durable_state.state_dir = join(h.root, 'foreign'); h.durable_state.binding_digest = 'd'.repeat(64);
    h.allowed_clients[0].consumer_id = 'foreign';
    const issued = h.issue(), config = JSON.parse(fs.readFileSync(issued.configuration_path));
    assert.equal(config.state_dir, join(h.root, 'state')); assert.equal(config.binding_digest, 'b'.repeat(64));
    assert.equal(config.allowed_clients[0].consumer_id, 'codex:human-chat');
    assert.equal(h.calls(), 0); assert.equal(h.collect(issued).status, 0);
  });

test('issuance cannot create a config for unopened, closed or non-durable owners',
  {skip: process.platform !== 'linux'}, async t => {
    const h = await fixture(t, 'codex', false);
    assert.throws(() => h.issue(), e => e.code === 'gateway.provider-history-owner-not-ready');
    assert.equal(fs.existsSync(h.input.configuration_path), false);
    await h.service.start(); await h.service.close();
    assert.throws(() => h.issue(), e => e.code === 'gateway.provider-history-owner-not-ready');
    assert.equal(fs.existsSync(h.input.configuration_path), false);
    const ephemeral = await fixture(t, 'codex', true, false);
    assert.throws(() => ephemeral.issue(), e => e.code === 'gateway.provider-history-owner-not-ready');
    assert.equal(fs.existsSync(ephemeral.input.configuration_path), false);
  });

test('complete captured client scope exceeding the private config budget refuses without pruning',
  {skip: process.platform !== 'linux'}, async t => {
    const h = await fixture(t, 'codex', true, true, 128), before = fingerprint(h.root);
    assert.throws(() => h.issue(), rejected());
    assert.equal(fs.existsSync(h.input.configuration_path), false);
    assert.deepEqual(fingerprint(h.root), before); assert.equal(h.calls(), 0);
  });

test('foreign/changed credentials and extra owner/scope arguments refuse without writes',
  {skip: process.platform !== 'linux'}, async t => {
    const h = await fixture(t);
    const foreign = join(h.root, 'foreign-token'); fs.writeFileSync(foreign, 'd'.repeat(64), {mode: 0o600});
    for (const input of [{...h.input, token_file: foreign, token_sha256: sha('d'.repeat(64))},
      {...h.input, token_sha256: 'a'.repeat(64)}, {...h.input, selected: h.selected},
      {...h.input, state_dir: join(h.root, 'foreign')}, {...h.input, binding_digest: 'e'.repeat(64)},
      {...h.input, allowed_clients: []}]) {
      const before = fingerprint(h.root); assert.throws(() => h.issue(input), rejected());
      assert.deepEqual(fingerprint(h.root), before);
    }
    let called = 0; const input = {...h.input}; Object.defineProperty(input, 'token_file', {get() {called++; throw Error('private');}});
    assert.throws(() => h.issue(input), rejected()); assert.equal(called, 0);
    const symbols = {...h.input}; symbols[Symbol('private')] = 1; assert.throws(() => h.issue(symbols), rejected());
    assert.equal(fs.existsSync(h.input.configuration_path), false); assert.equal(h.calls(), 0);
  });

test('exclusive issuance never overwrites its own prior config or other private evidence',
  {skip: process.platform !== 'linux'}, async t => {
    const h = await fixture(t), issued = h.issue(), before = fingerprint(h.root);
    assert.throws(() => h.issue(), rejected()); assert.deepEqual(fingerprint(h.root), before);
    for (const configuration_path of [h.input.token_file, h.selected.selection_path,
      join(h.root, 'state', 'journal.ndjson')]) {
      if (!fs.existsSync(configuration_path)) fs.writeFileSync(configuration_path, 'private evidence', {mode: 0o600});
      const prior = fingerprint(h.root);
      assert.throws(() => h.issue({...h.input, configuration_path}), rejected());
      assert.deepEqual(fingerprint(h.root), prior);
    }
    assert.equal(h.collect(issued).status, 0); assert.equal(h.calls(), 0);
  });

test('nonprivate and redirected destinations or credentials refuse without adopting another tree',
  {skip: process.platform !== 'linux'}, async t => {
    const h = await fixture(t);
    const publicDir = join(h.root, 'public'); fs.mkdirSync(publicDir, {mode: 0o755});
    const linkDir = join(h.root, 'redirected'); fs.symlinkSync(publicDir, linkDir);
    const linkedToken = join(h.root, 'linked-token'); fs.symlinkSync(h.input.token_file, linkedToken);
    const hardToken = join(h.root, 'hard-token'); fs.linkSync(h.input.token_file, hardToken);
    for (const input of [{...h.input, configuration_path: join(publicDir, 'history.json')},
      {...h.input, configuration_path: join(linkDir, 'history.json')}, {...h.input, token_file: linkedToken},
      {...h.input, token_file: hardToken}, {...h.input, configuration_path: 'relative-private-input'}]) {
      const before = fingerprint(h.root); assert.throws(() => h.issue(input), rejected());
      assert.deepEqual(fingerprint(h.root), before);
    }
  });

test('selection drift before issuance rejects rather than publishing a plausible source',
  {skip: process.platform !== 'linux'}, async t => {
    const h = await fixture(t); fs.appendFileSync(h.selected.selection_path, ' ');
    const before = fingerprint(h.root);
    assert.throws(() => h.issue(), e => e.code === 'gateway.provider-selection-pin-mismatch');
    assert.deepEqual(fingerprint(h.root), before); assert.equal(h.calls(), 0);
  });

test('uncertain parent sync preserves the created evidence, returns no success and forbids implicit replacement',
  {skip: process.platform !== 'linux'}, async t => {
    const h = await fixture(t), original = fs.fsyncSync; let calls = 0;
    try {
      fs.fsyncSync = fd => {if (++calls === 2) throw Error('private-parent-sync-error'); return original(fd);};
      syncBuiltinESMExports();
      assert.throws(() => h.issue(), rejected());
    } finally {fs.fsyncSync = original; syncBuiltinESMExports();}
    assert.equal(calls, 2); assert.equal(fs.existsSync(h.input.configuration_path), true);
    const before = fingerprint(h.root); assert.throws(() => h.issue(), rejected());
    assert.deepEqual(fingerprint(h.root), before); assert.equal(h.calls(), 0);
  });

// Open Questions: these disposable Node actors are source/offline evidence,
// not native Codex/DSH, installed collector identity, Windows ACLs or activation.

