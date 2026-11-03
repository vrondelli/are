import assert from 'node:assert/strict';
import {fork, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {createGatewayProviderEndpointClient, createGatewayProviderEndpointService, loadGatewayProviderSelection,
  readProviderHistoryObservation, validProviderHistoryObservation} from '../index.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex'), token = 'c'.repeat(64);
const code = expected => error => error.code === 'gateway.provider-' + expected;
async function until(predicate) {for (let n = 0; n < 400; n++) {if (predicate()) return; await new Promise(r => setTimeout(r, 10));}
  assert.fail('offline history actor readiness timeout');}
function fixture(t, backend = 'codex') {
  const root = fs.mkdtempSync(join(tmpdir(), 'are-provider-history264-')), children = [], services = [], clients = [];
  t.after(async () => {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) {const end = once(child, 'exit'); child.kill('SIGKILL'); await end;}
    for (const client of clients) client.close(); for (const service of services) await service.close();
    fs.rmSync(root, {recursive: true, force: true});
  });
  fs.chmodSync(root, 0o700); const state_dir = join(root, 'state'); fs.mkdirSync(state_dir, {mode: 0o700});
  const selection_path = join(root, 'selection.json'), consumer = backend === 'codex' ? 'codex:human-chat' : 'dsh:web-host';
  fs.writeFileSync(selection_path, JSON.stringify({schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: backend,
    socket_path: join(root, 'provider.sock'), bindings: [{consumer_id: consumer, lane: 'interaction-bound', providers: ['intent_provider'], requirement_seed: 'none'}],
    limits: {timeout_ms: 1500, max_frame_bytes: 8192, max_in_flight: 2}}), {mode: 0o600});
  const load = () => loadGatewayProviderSelection({selection_path, selection_sha256: sha(fs.readFileSync(selection_path)), backend_agent: backend,
    loaded_profile: {gateway: {allowed_clients: [{consumer_id: consumer, lane: 'interaction-bound'}]}}});
  const options = {selected: load(), token, durable_state: {state_dir, binding_digest: 'b'.repeat(64)}}; let calls = 0;
  const service = () => {const value = createGatewayProviderEndpointService({...options, provider_bindings: new Map([[consumer,
    {lane: 'interaction-bound', providers: {intent_provider: input => {calls++; return {private_return: 'not for UI', input};}}}]])});
    services.push(value); return value;};
  const client = () => {const value = createGatewayProviderEndpointClient({selected: options.selected, token}); clients.push(value);
    return value.bindings().get(consumer).providers.intent_provider;};
  const actor = async mode => {const child = fork(fileURLToPath(new URL('./fixtures/provider-outcome-witness.mjs', import.meta.url)),
    [selection_path, state_dir, mode], {stdio: ['ignore', 'ignore', 'ignore', 'ipc']}); children.push(child);
    let ready = false, called = 0; child.on('message', value => {if (value.kind === 'ready') ready = true; if (value.kind === 'called') called++;});
    await until(() => ready || child.exitCode !== null || child.signalCode !== null); assert.equal(ready, true);
    return {child, calls: () => called};};
  const read = () => readProviderHistoryObservation(options);
  const fresh = () => {
    const module = new URL('../index.mjs', import.meta.url).href;
    const script = `import fs from 'node:fs';import {createHash} from 'node:crypto';
      import {loadGatewayProviderSelection,readProviderHistoryObservation} from ${JSON.stringify(module)};
      const selection_path=${JSON.stringify(selection_path)},selected=loadGatewayProviderSelection({selection_path,
        selection_sha256:createHash('sha256').update(fs.readFileSync(selection_path)).digest('hex'),backend_agent:${JSON.stringify(backend)},
        loaded_profile:{gateway:{allowed_clients:[{consumer_id:${JSON.stringify(consumer)},lane:'interaction-bound'}]}}});
      console.log(JSON.stringify(readProviderHistoryObservation({selected,token:${JSON.stringify(token)},durable_state:${JSON.stringify(options.durable_state)}})));`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {encoding: 'utf8', timeout: 5000, maxBuffer: 32768});
    assert.equal(result.status, 0, result.stderr); return JSON.parse(result.stdout);
  };
  return {root, state_dir, selection_path, options, service, client, actor, read, fresh, calls: () => calls,
    outcomes: join(state_dir, 'provider-outcomes'), journal: join(state_dir, 'provider-requests.jsonl')};
}
function tree(root) {return fs.readdirSync(root).sort().map(name => {const path = join(root, name), info = fs.lstatSync(path);
  return {name, ino: info.ino, dev: info.dev, mode: info.mode, size: info.size, mtime: info.mtimeMs, ctime: info.ctimeMs,
    ...(info.isDirectory() ? {children: tree(path)} : info.isFile() ? {sha256: sha(fs.readFileSync(path))} : {})};});}

for (const backend of ['codex', 'dsh']) {
  test('fresh historical projection verifies completed private returns without contents or writes: ' + backend,
    {skip: process.platform !== 'linux'}, async t => {
      const h = fixture(t, backend), service = h.service(); await service.start(); await h.client()({private_prompt: 'history input'}); await service.close();
      const before = tree(h.root), first = h.read(), fresh = h.fresh(); assert.deepEqual(tree(h.root), before);
      assert.equal(first.status, 'observed'); assert.equal(first.backend_agent, backend); assert.equal(first.record_count, 1);
      assert.equal(first.retained_output_count, 1); assert.equal(first.unfinished_with_output_count, 0); assert.equal(first.unfinished_without_output_count, 0);
      assert.equal(fresh.source_digest, first.source_digest); assert.equal(fresh.snapshot_digest, first.snapshot_digest);
      assert.equal(validProviderHistoryObservation(first), true); assert.equal(validProviderHistoryObservation(fresh), true); assert.ok(Object.isFrozen(first));
      assert.equal(h.calls(), 1); assert.ok(Buffer.byteLength(JSON.stringify(first)) < 32768);
      for (const privateText of [h.root, token, 'private_prompt', 'history input', 'private_return', 'not for UI', 'writer_marker', 'request_id'])
        assert.ok(!JSON.stringify(first).includes(privateText), privateText);
    });
  for (const [mode, retained, without] of [['after-directory-sync', 1, 0], ['before-witness', 0, 1]])
    test('fresh process verifies retained versus missing returns after actual owner SIGKILL without retry: ' + backend + '/' + mode,
      {skip: process.platform !== 'linux'}, async t => {
        const h = fixture(t, backend), actor = await h.actor(mode), end = once(actor.child, 'exit');
        const pending = assert.rejects(h.client()({private_prompt: 'crash history'}), code('delivery-unconfirmed'));
        const [, signal] = await end; await pending; assert.equal(signal, 'SIGKILL'); assert.equal(actor.calls(), 1);
        const before = tree(h.root), first = h.fresh(), second = h.fresh(); assert.deepEqual(tree(h.root), before);
        assert.equal(first.retained_output_count, retained); assert.equal(first.unfinished_with_output_count, retained);
        assert.equal(first.unfinished_without_output_count, without); assert.equal(first.record_count, 1);
        assert.equal(first.snapshot_digest, second.snapshot_digest); assert.equal(first.source_digest, second.source_digest);
        assert.equal(first.provider_redispatch_allowed, false); assert.equal(first.automatic_recovery_allowed, false); assert.equal(first.outcome_adoption_allowed, false);
        assert.equal(first.qualification, 'unqualified'); assert.equal(first.authority_effect, 'none'); assert.equal(h.calls(), 0);
        assert.doesNotMatch(JSON.stringify(first), /alive|dead|ready|running|completed_request|selected_request|result_digest/);
      });
}

test('verified empty private state has explicit zero counts and no created journal or witness', {skip: process.platform !== 'linux'}, t => {
  const h = fixture(t), before = tree(h.root), value = h.read(); assert.equal(value.record_count, 0); assert.equal(value.retained_output_count, 0);
  assert.equal(value.unfinished_with_output_count, 0); assert.equal(value.unfinished_without_output_count, 0); assert.deepEqual(tree(h.root), before);
});

test('partial retained witness after actual crash refuses observation without repair or fabricated zero', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), actor = await h.actor('partial-witness'), end = once(actor.child, 'exit');
  const pending = assert.rejects(h.client()({private: 'partial'}), code('delivery-unconfirmed')); await end; await pending;
  const before = tree(h.root); assert.throws(h.read, code('journal-outcome-invalid-or-changed')); assert.deepEqual(tree(h.root), before); assert.equal(actor.calls(), 1);
});

for (const [name, change] of [
  ['journal corruption', h => fs.appendFileSync(h.journal, 'partial')],
  ['changed output', h => fs.appendFileSync(join(h.outcomes, fs.readdirSync(h.outcomes)[0]), 'changed')],
  ['unknown evidence entry', h => fs.writeFileSync(join(h.outcomes, 'extra.json'), '{}', {mode: 0o600})],
  ['non-private evidence', h => fs.chmodSync(join(h.outcomes, fs.readdirSync(h.outcomes)[0]), 0o644)],
  ['selection drift', h => fs.appendFileSync(h.selection_path, ' ')],
]) test('changed historical evidence refuses without mutating it: ' + name, {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), service = h.service(); await service.start(); await h.client()({private: 'original'}); await service.close(); change(h);
  const before = tree(h.root); assert.throws(h.read, error => error.code?.startsWith('gateway.provider-')); assert.deepEqual(tree(h.root), before); assert.equal(h.calls(), 1);
});

test('history read requires real issued owner, token, exact private binding and closed data-only options', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), service = h.service(); await service.start(); await h.client()({private: 'original'}); await service.close(); const before = tree(h.root);
  assert.throws(() => readProviderHistoryObservation({...h.options, selected: JSON.parse(JSON.stringify(h.options.selected))}), code('selection-owner-verification-required'));
  assert.throws(() => readProviderHistoryObservation({...h.options, token: ''}), code('token-invalid'));
  assert.throws(() => readProviderHistoryObservation({...h.options, request_id: 'a'.repeat(64)}), code('history-options-invalid'));
  assert.throws(() => readProviderHistoryObservation({...h.options, durable_state: {...h.options.durable_state, binding_digest: 'e'.repeat(64)}}),
    error => error.code?.startsWith('gateway.provider-journal-'));
  for (const field of ['selected', 'token', 'durable_state']) {const value = {...h.options}; Object.defineProperty(value, field, {get() {assert.fail('getter must not execute');}});
    assert.throws(() => readProviderHistoryObservation(value), code('history-options-invalid'));}
  const state = {...h.options.durable_state}; Object.defineProperty(state, 'state_dir', {get() {assert.fail('private path getter must not execute');}});
  assert.throws(() => readProviderHistoryObservation({...h.options, durable_state: state}), code('history-options-invalid'));
  assert.deepEqual(tree(h.root), before); assert.equal(h.calls(), 1);
});

test('closed projection schema refuses live, authority, private-content, invalid-count and unsupported-zero claims', {skip: process.platform !== 'linux'}, t => {
  const h = fixture(t), value = h.read();
  for (const patch of [{status: 'ready'}, {status: 'unavailable'}, {private_output: 'secret'}, {provider_redispatch_allowed: true},
    {automatic_recovery_allowed: true}, {outcome_adoption_allowed: true}, {authority_effect: 'granted'}, {qualification: 'qualified'},
    {record_count: 129}, {retained_output_count: 1}, {unfinished_without_output_count: 1}, {unfinished_with_output_count: -1},
    {observed_at_unix_ms: 0}, {source_digest: 'invalid'}, {snapshot_digest: null}, {evidence_basis: 'owner-dead'}, {status: 'unsupported'}])
    assert.equal(validProviderHistoryObservation({...value, ...patch}), false, JSON.stringify(patch));
  const unsupported = {...value, status: 'unsupported', evidence_basis: null, record_count: null, retained_output_count: null,
    unfinished_with_output_count: null, unfinished_without_output_count: null};
  assert.equal(validProviderHistoryObservation(unsupported), true);
  const getter = {...value}; Object.defineProperty(getter, 'status', {get() {assert.fail('projection getter must not execute');}});
  assert.equal(validProviderHistoryObservation(getter), false);
  assert.equal(validProviderHistoryObservation({...value, [Symbol('hidden')]: 'private'}), false);
});

// Open Questions: native transport/UI binding, actual Windows retention support,
// external outcomes and installed/power-loss qualification are not proved here.
