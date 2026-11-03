import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync,
  symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {createGatewayProviderEndpointService, createGatewayProviderEndpointClient,
  loadGatewayProviderSelection} from '../index.mjs';
import {canonicalJson, digestValue} from '../src/canonical.mjs';

const token = 'c'.repeat(64), binding_digest = 'b'.repeat(64);
const kinds = ['intent_provider', 'correction_provider', 'semantic_input_provider', 'objective_provider'];
const code = suffix => error => error.code === 'gateway.provider-' + suffix;
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
async function until(predicate) {for (let n = 0; n < 400; n++) {if (predicate()) return; await tick();} assert.fail('fixture wait exceeded');}
function fixture(t, backend = 'codex', limits = {}) {
  const root = mkdtempSync(join(tmpdir(), 'are-durable251-')); chmodSync(root, 0o700);
  const state_dir = join(root, 'state'); mkdirSync(state_dir, {mode: 0o700});
  const consumer = backend === 'codex' ? 'codex:human-chat' : 'dsh:web-host';
  const socket_path = process.platform === 'win32' ? '\\\\.\\pipe\\are-durable-' + createHash('sha256').update(root).digest('hex').slice(0, 20)
    : join(root, 'service.sock');
  const path = join(root, 'selection.json');
  const value = {schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: backend, socket_path,
    bindings: [{consumer_id: consumer, lane: 'interaction-bound', providers: kinds, requirement_seed: 'none'}],
    limits: {timeout_ms: 3000, max_frame_bytes: 8192, max_in_flight: 2, ...limits}};
  writeFileSync(path, JSON.stringify(value), {mode: 0o600});
  const selected = loadGatewayProviderSelection({selection_path: path,
    selection_sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
    loaded_profile: {gateway: {allowed_clients: [{consumer_id: consumer, lane: 'interaction-bound'}]}}, backend_agent: backend});
  const calls = [], clients = [], services = [], children = [];
  const durable_state = {state_dir, binding_digest};
  const service = (handler = (input, kind) => ({fixture: true, kind, input}), state = durable_state) => {
    const provider_bindings = new Map([[consumer, {lane: 'interaction-bound', providers: Object.fromEntries(kinds.map(kind => [kind,
      (input, options) => {calls.push({kind, options}); return handler(input, kind, options);}]))}]]);
    const result = createGatewayProviderEndpointService({selected, token, provider_bindings, durable_state: state});
    services.push(result); return result;
  };
  const client = () => {const result = createGatewayProviderEndpointClient({selected, token}); clients.push(result);
    return result.bindings().get(consumer).providers;};
  const child = async mode => {
    const process = fork(fileURLToPath(new URL('./fixtures/provider-durable-service.mjs', import.meta.url)),
      [path, state_dir, mode], {stdio: ['ignore', 'ignore', 'pipe', 'ipc']}); children.push(process);
    const messages = []; process.on('message', message => messages.push(message));
    let error = ''; process.stderr.on('data', data => {error += data;});
    await until(() => messages.some(row => row.kind === 'ready') || process.exitCode !== null);
    assert.ok(messages.some(row => row.kind === 'ready'), error); return {process, messages};
  };
  t.after(async () => {
    for (const process of children) if (process.exitCode === null && process.signalCode === null) {
      const exited = once(process, 'exit'); process.kill('SIGKILL'); await exited;
    }
    for (const value of clients) value.close(); for (const value of services) await value.close();
    rmSync(root, {recursive: true, force: true});
  });
  return {root, path, socket_path, state_dir, consumer, selected, durable_state, calls, service, client, child,
    journal: join(state_dir, 'provider-requests.jsonl'), lock: join(state_dir, 'provider-writer.lock')};
}
function records(h) {return readFileSync(h.journal, 'utf8').trim().split('\n').map(line => JSON.parse(line));}
function rechain(h, rows) {
  let previous_digest = null;
  writeFileSync(h.journal, rows.map((row, i) => {
    const material = {schema_version: row.schema_version, sequence: i + 1, previous_digest, event: row.event};
    const record_digest = digestValue(material); previous_digest = record_digest;
    return canonicalJson({...material, record_digest});
  }).join('\n') + '\n');
}

for (const backend of ['codex', 'dsh']) test('durable service replays all four exact owner results after restart for ' + backend, async t => {
  const h = fixture(t, backend), first = h.service();
  assert.equal(first.inspect().durability.status, 'selected-unopened'); assert.equal(existsSync(h.journal), false);
  await first.start();
  const input = {request: 'fixture Unicode 🦉 日本語', turn_ref: 'exact-one'};
  for (const kind of kinds) assert.deepEqual(await h.client()[kind](input), {fixture: true, kind, input});
  await first.close(); assert.equal(existsSync(h.lock), false); assert.equal(h.calls.length, 4);
  const next = h.service(() => assert.fail('completed replay must not call a handler')); await next.start();
  for (const kind of kinds) assert.deepEqual(await h.client()[kind](input), {fixture: true, kind, input});
  assert.equal(h.calls.length, 4); const observed = next.inspect();
  assert.equal(observed.request_record_count, 4); assert.equal(observed.durability.record_count, 4);
  assert.equal(observed.replay_scope, 'owner-bound-durable'); assert.equal(observed.qualification, 'unqualified');
  assert.equal(observed.authority_effect, 'none'); assert.ok(!JSON.stringify(observed).includes(h.root));
  assert.ok(!JSON.stringify(observed).includes(token)); assert.ok(!JSON.stringify(observed).includes('fixture Unicode'));
  if (process.platform !== 'win32') assert.equal(statSync(h.journal).mode & 0o777, 0o600);
});

test('started witness is durable before handler and completed witness before response', async t => {
  const h = fixture(t), service = h.service((input, kind, options) => {
    const row = records(h).at(-1); assert.equal(row.event.status, 'started');
    assert.equal(row.event.request.request_id, options.request_id);
    assert.ok(!JSON.stringify(row).includes('not stored input')); return {answer: 'stored privately'};
  });
  await service.start(); assert.deepEqual(await h.client().intent_provider({request: 'not stored input'}), {answer: 'stored privately'});
  const rows = records(h); assert.equal(rows.length, 3); assert.equal(rows.at(-1).event.status, 'completed');
  assert.deepEqual(rows.at(-1).event.result, {answer: 'stored privately'});
});

test('second writer and invalid durable identity refuse without path takeover or callbacks', async t => {
  const h = fixture(t), first = h.service(); await first.start();
  const lock = readFileSync(h.lock); const second = h.service();
  await assert.rejects(second.start(), code('journal-writer-held')); assert.deepEqual(readFileSync(h.lock), lock);
  assert.equal(h.calls.length, 0); await first.close();
  assert.throws(() => h.service(undefined, {state_dir: h.state_dir, binding_digest: 'not-a-digest'}), code('journal-selection-invalid'));
  assert.throws(() => h.service(undefined, {...h.durable_state, allow_retry: true}), code('journal-selection-invalid'));
});

test('changed declared interpreter or selection identity cannot reuse durable results', async t => {
  const h = fixture(t), first = h.service(); await first.start(); await h.client().intent_provider({id: 'one'}); await first.close();
  const original = readFileSync(h.journal);
  const changed = h.service(undefined, {...h.durable_state, binding_digest: 'd'.repeat(64)});
  await assert.rejects(changed.start(), code('journal-binding-mismatch')); assert.deepEqual(readFileSync(h.journal), original);
  const rows = records(h); rows[0].event.selection_digest = 'e'.repeat(64); rechain(h, rows);
  const selectionChanged = h.service(); await assert.rejects(selectionChanged.start(), code('journal-binding-mismatch'));
  assert.equal(h.calls.length, 1);
});

test('unfinished shutdown quarantines restart and never redispatches or accepts late result', async t => {
  const h = fixture(t); let release;
  const first = h.service(() => new Promise(resolve => {release = resolve;})); await first.start();
  const request = h.client().intent_provider({id: 'uncertain'}); const rejected = assert.rejects(request, code('delivery-unconfirmed'));
  await until(() => h.calls.length === 1); await first.close(); await rejected;
  const next = h.service(() => assert.fail('uncertain request must never retry'));
  await assert.rejects(next.start(), code('service-reconciliation-required'));
  assert.equal(next.inspect().uncertain_request_count, 1); assert.equal(next.inspect().reconciliation_required, true);
  release({late: true}); await until(() => first.inspect().active_request_count === 0);
  assert.equal(records(h).length, 2); assert.equal(h.calls.length, 1);
});

test('partial tail and corrupt chain are preserved and refuse before callbacks', async t => {
  const h = fixture(t), first = h.service(); await first.start(); await h.client().intent_provider({id: 'one'}); await first.close();
  const bytes = readFileSync(h.journal);
  writeFileSync(h.journal, bytes.subarray(0, bytes.length - 1));
  await assert.rejects(h.service().start(), code('journal-incomplete'));
  assert.deepEqual(readFileSync(h.journal), bytes.subarray(0, bytes.length - 1));
  const rows = bytes.toString().trim().split('\n').map(JSON.parse); rows.at(-1).event.result = {substituted: true};
  writeFileSync(h.journal, rows.map(canonicalJson).join('\n') + '\n');
  await assert.rejects(h.service().start(), code('journal-corrupt')); assert.equal(h.calls.length, 1);
});

test('rehashed wrong request joins still refuse; integrity hashes are not authority', async t => {
  const h = fixture(t), first = h.service(); await first.start(); await h.client().intent_provider({id: 'one'}); await first.close();
  const rows = records(h); rows[1].event.request.consumer_id = 'foreign'; rechain(h, rows);
  await assert.rejects(h.service().start(), code('journal-corrupt')); assert.equal(h.calls.length, 1);
});

test('symlink, nonprivate and oversized journals refuse without rewriting', async t => {
  const h = fixture(t);
  writeFileSync(h.journal, 'preserve invalid file', {mode: 0o600}); chmodSync(h.journal, 0o644);
  if (process.platform !== 'win32') await assert.rejects(h.service().start(), code('journal-file-invalid'));
  assert.equal(readFileSync(h.journal, 'utf8'), 'preserve invalid file');
  chmodSync(h.journal, 0o600); writeFileSync(h.journal, Buffer.alloc(8 * 1024 * 1024 + 1));
  await assert.rejects(h.service().start(), code('journal-file-invalid'));
  const target = join(h.root, 'keep-target'); writeFileSync(target, 'keep', {mode: 0o600});
  rmSync(h.journal); symlinkSync(target, h.journal);
  await assert.rejects(h.service().start(), code('journal-file-invalid')); assert.equal(readFileSync(target, 'utf8'), 'keep');
});

test('journal owner mutation during callback withholds response and leaves started witness', async t => {
  const h = fixture(t), first = h.service(() => {chmodSync(h.journal, 0o644); return {not_acknowledged: true};});
  if (process.platform === 'win32') {t.skip('POSIX permission mutation fixture'); return;}
  await first.start(); await assert.rejects(h.client().intent_provider({id: 'changed'}), code('delivery-unconfirmed'));
  assert.equal(first.inspect().reconciliation_required, true); assert.equal(records(h).length, 2);
  chmodSync(h.journal, 0o600); await first.close();
  await assert.rejects(h.service().start(), code('service-reconciliation-required'));
});

test('128 durable request witnesses survive restart; history is not evicted for new admission', async t => {
  const h = fixture(t), first = h.service(); await first.start();
  for (let n = 0; n < 128; n++) await h.client().intent_provider({id: n});
  await first.close(); const next = h.service(() => assert.fail('no additional calls')); await next.start();
  assert.equal(next.inspect().request_record_count, 128);
  assert.deepEqual(await h.client().intent_provider({id: 0}), {fixture: true, kind: 'intent_provider', input: {id: 0}});
  await assert.rejects(h.client().intent_provider({id: 128}), code('delivery-unconfirmed'));
  assert.equal(h.calls.length, 128); assert.equal(records(h).length, 257);
});

test('four-MiB retained-result capacity is restored, reserved and not reset by restart', async t => {
  const h = fixture(t, 'codex', {max_frame_bytes: 1048576, timeout_ms: 10000});
  const first = h.service(() => ({payload: 'x'.repeat(900000)})); await first.start();
  for (let n = 0; n < 4; n++) assert.equal((await h.client().intent_provider({id: n})).payload.length, 900000);
  await first.close(); const next = h.service(() => assert.fail('restored capacity must refuse new work')); await next.start();
  assert.ok(next.inspect().retained_result_bytes > 3600000);
  assert.equal(next.inspect().retained_result_bytes, next.inspect().durability.retained_result_bytes);
  assert.equal((await h.client().intent_provider({id: 0})).payload.length, 900000);
  await assert.rejects(h.client().intent_provider({id: 4}), code('delivery-unconfirmed'));
  assert.equal(h.calls.length, 4); assert.equal(records(h).length, 9);
});

test('live journal replacement is detected even on a completed replay', async t => {
  const h = fixture(t), first = h.service(); await first.start(); await h.client().intent_provider({id: 'one'});
  const bytes = readFileSync(h.journal); rmSync(h.journal); writeFileSync(h.journal, bytes, {mode: 0o600});
  await assert.rejects(h.client().intent_provider({id: 'one'}), code('delivery-unconfirmed'));
  assert.equal(first.inspect().reconciliation_required, true); assert.equal(first.inspect().durability.status, 'faulted');
  assert.equal(h.calls.length, 1); assert.deepEqual(readFileSync(h.journal), bytes);
});

test('synchronous handler overrun cannot bypass the cumulative deadline or become a durable completion', async t => {
  const h = fixture(t, 'codex', {timeout_ms: 200});
  const first = h.service(() => {
    // Deliberately block only this disposable test process: timer callbacks
    // cannot run during synchronous work, so the service must check elapsed time.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 350);
    return {too_late: true};
  });
  await first.start(); await assert.rejects(h.client().intent_provider({id: 'blocked-loop'}), code('delivery-unconfirmed'));
  assert.equal(first.inspect().reconciliation_required, true); assert.equal(records(h).length, 2);
  await first.close(); await assert.rejects(h.service().start(), code('service-reconciliation-required'));
  assert.equal(h.calls.length, 1);
});

test('completed witness survives an independent Node service process and replay does not invoke its successor', async t => {
  const h = fixture(t), first = await h.child('complete');
  const input = {id: 'fresh-process'}; const result = await h.client().intent_provider(input);
  assert.deepEqual(result, {fixture: true, kind: 'intent_provider', input});
  const exited = once(first.process, 'exit'); first.process.send('close'); await exited;
  const next = await h.child('complete'); assert.deepEqual(await h.client().intent_provider(input), result);
  assert.equal(next.messages.filter(row => row.kind === 'called').length, 0);
  const closed = once(next.process, 'exit'); next.process.send('close'); await closed;
});

for (const mode of ['complete', 'pending']) test('process crash retains lock; explicit fixture-only lock clearance preserves ' + mode + ' evidence', async t => {
  const h = fixture(t), peer = await h.child(mode), input = {id: 'crash-' + mode};
  let result;
  const request = h.client().intent_provider(input);
  const pending = mode === 'pending' ? assert.rejects(request, code('delivery-unconfirmed')) : null;
  await until(() => peer.messages.some(row => row.kind === 'called'));
  if (mode === 'complete') result = await request;
  const exited = once(peer.process, 'exit'); peer.process.kill('SIGKILL'); await exited;
  if (pending) await pending;
  assert.ok(existsSync(h.lock)); const bytes = readFileSync(h.journal);
  await assert.rejects(h.service().start(), code('journal-writer-held'));
  assert.deepEqual(readFileSync(h.journal), bytes);
  // Exact disposable fixture files only, after the child has definitively exited.
  // The production API deliberately has no automatic stale-writer takeover.
  const socketWitness = join(h.state_dir, 'provider-socket-owner.json');
  if (existsSync(socketWitness)) renameSync(socketWitness, join(h.root, 'retained-fixture-socket-owner.json'));
  rmSync(h.lock); if (process.platform !== 'win32' && existsSync(h.socket_path)) rmSync(h.socket_path);
  const next = h.service(() => assert.fail('crashed work must not redispatch'));
  if (mode === 'pending') await assert.rejects(next.start(), code('service-reconciliation-required'));
  else {await next.start(); assert.deepEqual(await h.client().intent_provider(input), result);}
  assert.equal(h.calls.length, 0);
});
