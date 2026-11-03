import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {createGatewayProviderEndpointClient, createGatewayProviderEndpointService,
  GATEWAY_PROVIDER_SERVICE_LIMITS, inspectGatewayProviderEndpointRecovery, loadGatewayProviderSelection} from '../index.mjs';
import {canonicalJson, digestValue} from '../src/canonical.mjs';
import {inspectGatewayProviderJournalRecovery} from '../src/gateway-provider-journal.mjs';

const token = 'c'.repeat(64), binding_digest = 'b'.repeat(64);
const kinds = ['intent_provider', 'correction_provider', 'semantic_input_provider', 'objective_provider'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const code = suffix => error => error.code === 'gateway.provider-' + suffix;
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
async function until(predicate) {
  for (let n = 0; n < 400; n++) {if (predicate()) return; await tick();}
  assert.fail('fixture wait exceeded');
}
function fixture(t, backend = 'codex') {
  const root = mkdtempSync(join(tmpdir(), 'are-recovery256-')); chmodSync(root, 0o700);
  const state_dir = join(root, 'state'); mkdirSync(state_dir, {mode: 0o700});
  const path = join(root, 'selection.json'), consumer = backend === 'codex' ? 'codex:human-chat' : 'dsh:web-host';
  const socket_path = process.platform === 'win32' ? '\\\\.\\pipe\\are-recovery-' + sha(root).slice(0, 20) : join(root, 'service.sock');
  writeFileSync(path, JSON.stringify({schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: backend,
    socket_path, bindings: [{consumer_id: consumer, lane: 'interaction-bound', providers: kinds, requirement_seed: 'none'}],
    limits: {timeout_ms: 3000, max_frame_bytes: 8192, max_in_flight: 2}}), {mode: 0o600});
  const selected = loadGatewayProviderSelection({selection_path: path, selection_sha256: sha(readFileSync(path)),
    loaded_profile: {gateway: {allowed_clients: [{consumer_id: consumer, lane: 'interaction-bound'}]}}, backend_agent: backend});
  const durable_state = {state_dir, binding_digest}, calls = [], services = [], clients = [], children = [];
  const service = (handler = input => ({private_result: input}), state = durable_state) => {
    const provider_bindings = new Map([[consumer, {lane: 'interaction-bound',
      providers: Object.fromEntries(kinds.map(kind => [kind, input => {calls.push(kind); return handler(input);}]))}]]);
    const value = createGatewayProviderEndpointService({selected, token, provider_bindings, durable_state: state});
    services.push(value); return value;
  };
  const client = () => {
    const value = createGatewayProviderEndpointClient({selected, token}); clients.push(value);
    return value.bindings().get(consumer).providers;
  };
  const inspect = overrides => inspectGatewayProviderEndpointRecovery({selected, token, durable_state, ...overrides});
  const journal = join(state_dir, 'provider-requests.jsonl'), lock = join(state_dir, 'provider-writer.lock');
  const preserveTree = directory => readdirSync(directory).sort().map(name => {
    const p = join(directory, name), info = statSync(p);
    return {name, ...(info.isDirectory() ? {entries: preserveTree(p)} : {sha: sha(readFileSync(p))}),
      ino: info.ino, size: info.size, mtime: info.mtimeMs, ctime: info.ctimeMs};
  });
  const preserved = () => preserveTree(state_dir);
  t.after(async () => {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;
    }
    for (const value of clients) value.close();
    for (const value of services) await value.close();
    rmSync(root, {recursive: true, force: true});
  });
  return {root, state_dir, path, selected, durable_state, calls, service, client, inspect, journal, lock, preserved, children};
}
function rechain(h, rows) {
  let previous_digest = null;
  writeFileSync(h.journal, rows.map((row, i) => {
    const material = {schema_version: row.schema_version, sequence: i + 1, previous_digest, event: row.event};
    const record_digest = digestValue(material); previous_digest = record_digest;
    return canonicalJson({...material, record_digest});
  }).join('\n') + '\n');
}

test('explicit recovery inspection of absent and empty history creates nothing and grants no retry', t => {
  const h = fixture(t), first = h.inspect();
  assert.equal(first.journal_status, 'absent'); assert.equal(first.writer_status, 'absent-at-inspection');
  assert.equal(first.journal_sha256, null); assert.equal(first.uncertain_request_count, 0);
  assert.equal(first.automatic_recovery_allowed, false); assert.equal(first.provider_redispatch_allowed, false);
  assert.deepEqual(readdirSync(h.state_dir), []); assert.equal(existsSync(h.journal), false);
  writeFileSync(h.journal, '', {mode: 0o600}); const before = h.preserved(), empty = h.inspect();
  assert.equal(empty.journal_status, 'empty'); assert.equal(empty.journal_sha256, sha(''));
  assert.deepEqual(h.preserved(), before); assert.equal(empty.authority_effect, 'none'); assert.ok(Object.isFrozen(empty));
});

for (const backend of ['codex', 'dsh']) test('owner-bound completed history is inspected without callbacks or payload disclosure for ' + backend, async t => {
  const h = fixture(t, backend), first = h.service(); await first.start();
  for (const kind of kinds) await h.client()[kind]({private_input: 'secret fixture 🦉', kind});
  const liveBefore = h.preserved(), live = first.inspectRecovery();
  assert.equal(live.writer_status, 'present-unverified'); assert.equal(live.completed_request_count, 4);
  assert.equal(live.schema_version, 'are.gateway-provider-recovery-inspection/v2');
  assert.equal(live.writer_owner_state, process.platform === 'linux' ? 'alive-at-inspection' : 'unavailable');
  assert.deepEqual(h.preserved(), liveBefore); await first.close();
  const before = h.preserved(), recovery = h.inspect();
  assert.equal(recovery.backend_agent, backend); assert.equal(recovery.journal_status, 'completed-only');
  assert.equal(recovery.record_count, 4); assert.equal(recovery.uncertain_request_count, 0);
  assert.equal(recovery.journal_sha256, sha(readFileSync(h.journal))); assert.deepEqual(h.preserved(), before);
  const encoded = JSON.stringify(recovery);
  for (const privateValue of [h.root, token, 'secret fixture', 'private_input', 'private_result', h.selected.value.bindings[0].consumer_id]) {
    assert.ok(!encoded.includes(privateValue));
  }
  const next = h.service(() => assert.fail('inspection/replay cannot redispatch')); await next.start();
  for (const kind of kinds) assert.deepEqual(await h.client()[kind]({private_input: 'secret fixture 🦉', kind}),
    {private_result: {private_input: 'secret fixture 🦉', kind}});
  assert.equal(h.calls.length, 4);
});

test('unknown outcomes remain unknown after inspection and refuse service restart', async t => {
  const h = fixture(t); let settle;
  const first = h.service(() => new Promise(resolve => {settle = resolve;})); await first.start();
  const request = h.client().intent_provider({private_input: 'uncertain'});
  const rejected = assert.rejects(request, code('delivery-unconfirmed')); await until(() => h.calls.length === 1);
  await first.close(); await rejected;
  const before = h.preserved(), recovery = h.inspect();
  assert.equal(recovery.journal_status, 'reconciliation-required'); assert.equal(recovery.uncertain_request_count, 1);
  assert.equal(recovery.completed_request_count, 0); assert.equal(recovery.uncertain_requests.length, 1);
  const started = JSON.parse(readFileSync(h.journal, 'utf8').trim().split('\n').at(-1)).event.request;
  assert.deepEqual(recovery.uncertain_requests, [{request_id: started.request_id, input_digest: started.input_digest}]);
  assert.deepEqual(h.preserved(), before); assert.equal(recovery.provider_redispatch_allowed, false);
  await assert.rejects(h.service(() => assert.fail('unknown cannot retry')).start(), code('service-reconciliation-required'));
  settle({private_result: 'late'}); await until(() => first.inspect().active_request_count === 0);
  assert.deepEqual(h.preserved(), before); assert.equal(h.calls.length, 1);
});

for (const mode of ['completed', 'pending']) test('crashed disposable Node writer lifecycle is inspected but never cleared: ' + mode, async t => {
  const h = fixture(t);
  const child = fork(fileURLToPath(new URL('./fixtures/provider-durable-service.mjs', import.meta.url)),
    [h.path, h.state_dir, mode], {stdio: ['ignore', 'ignore', 'pipe', 'ipc']}); h.children.push(child);
  const messages = []; child.on('message', message => messages.push(message));
  await until(() => messages.some(row => row.kind === 'ready') || child.exitCode !== null);
  assert.ok(messages.some(row => row.kind === 'ready'));
  if (mode === 'completed') await h.client().intent_provider({fixture: 'complete'});
  else {
    const pending = h.client().intent_provider({fixture: 'pending'}); const rejected = assert.rejects(pending, code('delivery-unconfirmed'));
    await until(() => messages.some(row => row.kind === 'called'));
    const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited; await rejected;
  }
  if (mode === 'completed') {const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;}
  const before = h.preserved(), recovered = h.inspect();
  assert.equal(recovered.writer_owner_state, process.platform === 'linux' ? 'dead-at-inspection' : 'unavailable');
  assert.equal(recovered.writer_status, 'present-unverified'); assert.equal(recovered.writer_sha256, sha(readFileSync(h.lock)));
  assert.equal(recovered.journal_status, mode === 'completed' ? 'completed-only' : 'reconciliation-required');
  assert.equal(recovered.uncertain_request_count, mode === 'pending' ? 1 : 0);
  assert.deepEqual(h.preserved(), before); assert.equal(h.calls.length, 0);
  await assert.rejects(h.service().start(), code('journal-writer-held'));
  assert.deepEqual(h.preserved(), before);
});

test('copied selection, invalid token, source drift and changed binding refuse without mutation', async t => {
  const h = fixture(t), service = h.service(); await service.start(); await h.client().intent_provider({id: 1}); await service.close();
  const before = h.preserved();
  assert.throws(() => h.inspect({selected: {...h.selected}}), code('selection-owner-verification-required'));
  assert.throws(() => h.inspect({token: 'wrong'}), code('token-invalid'));
  assert.throws(() => h.inspect({durable_state: {...h.durable_state, binding_digest: 'e'.repeat(64)}}), code('journal-binding-mismatch'));
  writeFileSync(h.path, readFileSync(h.path, 'utf8') + '\n');
  assert.throws(() => h.inspect(), code('selection-pin-mismatch')); assert.deepEqual(h.preserved(), before);
});

for (const [name, change, refusal] of [
  ['partial tail', h => writeFileSync(h.journal, readFileSync(h.journal).subarray(0, -1)), 'journal-incomplete'],
  ['broken chain', h => {const bytes = readFileSync(h.journal, 'utf8'); writeFileSync(h.journal, bytes.replace('private_result', 'replaced_value'));}, 'journal-corrupt'],
  ['foreign binding', h => {const rows = readFileSync(h.journal, 'utf8').trim().split('\n').map(JSON.parse); rows[0].event.selection_digest = 'e'.repeat(64); rechain(h, rows);}, 'journal-binding-mismatch'],
  ['foreign request', h => {const rows = readFileSync(h.journal, 'utf8').trim().split('\n').map(JSON.parse); rows[1].event.request.consumer_id = 'foreign'; rechain(h, rows);}, 'journal-corrupt'],
  ['result exceeds exact response frame', h => {const rows = readFileSync(h.journal, 'utf8').trim().split('\n').map(JSON.parse);
    rows.at(-1).event.result = {oversized: 'x'.repeat(8000)}; rechain(h, rows);}, 'journal-corrupt'],
  ['malformed marker', h => writeFileSync(h.lock, '{bad', {mode: 0o600}), 'journal-corrupt'],
  ['oversized marker', h => writeFileSync(h.lock, Buffer.alloc(4097), {mode: 0o600}), 'journal-file-invalid'],
  ['oversized journal', h => writeFileSync(h.journal, Buffer.alloc(8 * 1024 * 1024 + 1)), 'journal-file-invalid'],
  ['hardlinked journal', h => linkSync(h.journal, join(h.root, 'preserved-hardlink')), 'journal-file-invalid'],
]) test('recovery inspection preserves and refuses ' + name, async t => {
  const h = fixture(t), service = h.service(); await service.start(); await h.client().intent_provider({id: 1}); await service.close();
  change(h); const before = h.preserved(); assert.throws(() => h.inspect(), code(refusal)); assert.deepEqual(h.preserved(), before);
  if (name === 'result exceeds exact response frame') {
    await assert.rejects(h.service(() => assert.fail('invalid retained result cannot dispatch')).start(), code(refusal));
    assert.deepEqual(h.preserved(), before);
  }
});

test('nonprivate and symlinked evidence, missing and substituted directories refuse without repair', async t => {
  const h = fixture(t), service = h.service(); await service.start(); await service.close();
  if (process.platform !== 'win32') {
    chmodSync(h.journal, 0o644); assert.throws(() => h.inspect(), code('journal-file-invalid')); chmodSync(h.journal, 0o600);
  }
  const original = readFileSync(h.journal), target = join(h.root, 'keep'); writeFileSync(target, original, {mode: 0o600});
  rmSync(h.journal); symlinkSync(target, h.journal); assert.throws(() => h.inspect(), code('journal-file-invalid'));
  assert.deepEqual(readFileSync(target), original);
  assert.throws(() => h.inspect({durable_state: {...h.durable_state, state_dir: join(h.root, 'missing')}}), code('journal-corrupt'));
  assert.equal(existsSync(join(h.root, 'missing')), false);
  const alias = join(h.root, 'alias'); symlinkSync(h.state_dir, alias);
  assert.throws(() => h.inspect({durable_state: {...h.durable_state, state_dir: alias}}), code('journal-directory-invalid'));
});

test('evidence mutation during shared result validation refuses the snapshot', async t => {
  const h = fixture(t), service = h.service(); await service.start(); await h.client().intent_provider({id: 1}); await service.close();
  assert.throws(() => inspectGatewayProviderJournalRecovery({selected: h.selected, durable_state: h.durable_state,
    limits: GATEWAY_PROVIDER_SERVICE_LIMITS, validate_result() {writeFileSync(h.journal, readFileSync(h.journal));}}),
    /gateway\.provider-journal-owner-changed/);
  assert.equal(h.calls.length, 1);
});

test('non-durable service cannot invent recovery state', t => {
  const h = fixture(t), service = h.service(undefined, null);
  assert.throws(() => service.inspectRecovery(), code('journal-selection-required'));
  assert.deepEqual(readdirSync(h.state_dir), []);
});

test('a valid lock without history remains unverified rather than an empty recoverable service', t => {
  const h = fixture(t);
  writeFileSync(h.lock, canonicalJson({schema_version: 'are.gateway-provider-writer/v1', nonce: 'a'.repeat(64)}) + '\n', {mode: 0o600});
  const before = h.preserved(), result = h.inspect();
  assert.equal(result.writer_status, 'present-unverified'); assert.equal(result.journal_status, 'absent');
  assert.equal(result.writer_owner_state, 'legacy-unverifiable');
  assert.equal(result.automatic_recovery_allowed, false); assert.deepEqual(h.preserved(), before);
});

test('actual owner inspection distinguishes copied foreign and reused PID evidence without clearance', async t => {
  const h = fixture(t), service = h.service(); await service.start();
  const marker = JSON.parse(readFileSync(h.lock)); await service.close();
  if (!marker.owner) {assert.equal(process.platform === 'linux', false); return;}
  const copied = JSON.parse(JSON.stringify(marker));
  copied.owner.birth_ref = copied.owner.birth_ref === 'f'.repeat(64) ? 'e'.repeat(64) : 'f'.repeat(64);
  writeFileSync(h.lock, canonicalJson(copied) + '\n', {mode: 0o600});
  const before = h.preserved(); assert.equal(h.inspect().writer_owner_state, 'pid-reused');
  assert.equal(h.inspect().automatic_recovery_allowed, false); assert.deepEqual(h.preserved(), before);
  copied.owner.boot_id = '00000000-0000-0000-0000-000000000000';
  writeFileSync(h.lock, canonicalJson(copied) + '\n');
  const foreign = h.preserved(); assert.equal(h.inspect().writer_owner_state, 'foreign-context');
  assert.deepEqual(h.preserved(), foreign); assert.equal(h.calls.length, 0);
});

test('actual inspection rejects a v2 marker bound to a foreign journal or coerced identity', async t => {
  const h = fixture(t), service = h.service(); await service.start();
  const marker = JSON.parse(readFileSync(h.lock)); await service.close();
  const copied = JSON.parse(JSON.stringify(marker)); copied.journal_binding.binding_digest = 'e'.repeat(64);
  writeFileSync(h.lock, canonicalJson(copied) + '\n', {mode: 0o600});
  const before = h.preserved(); assert.throws(() => h.inspect(), code('journal-binding-mismatch'));
  assert.deepEqual(h.preserved(), before);
  if (marker.owner) {
    marker.owner.birth_ref = [marker.owner.birth_ref]; writeFileSync(h.lock, canonicalJson(marker) + '\n');
    const malformed = h.preserved(); assert.throws(() => h.inspect(), code('journal-lock-invalid'));
    assert.deepEqual(h.preserved(), malformed);
  }
});

// Open Questions: verified dead-owner reclamation and independent settlement of
// uncertain requests remain distinct future effects, never a fixture lock clear.
