import assert from 'node:assert/strict';
import {fork, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {createGatewayProviderEndpointClient, createGatewayProviderEndpointService,
  inspectGatewayProviderEndpointRecovery, loadGatewayProviderSelection,
  reclaimGatewayProviderEndpointWriter} from '../index.mjs';
import {canonicalJson} from '../src/canonical.mjs';

const token = 'c'.repeat(64), binding_digest = 'b'.repeat(64);
const kinds = ['intent_provider', 'correction_provider', 'semantic_input_provider', 'objective_provider'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const code = suffix => error => error.code === 'gateway.provider-' + suffix;
async function until(predicate) {
  for (let n = 0; n < 400; n++) {if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 10));}
  assert.fail('disposable Node fixture wait exceeded');
}
function fixture(t, backend = 'codex') {
  const root = fs.mkdtempSync(join(tmpdir(), 'are-reclaim258-')); fs.chmodSync(root, 0o700);
  const state_dir = join(root, 'state'); fs.mkdirSync(state_dir, {mode: 0o700});
  const path = join(root, 'selection.json'), socket_path = join(root, 'service.sock');
  const consumer = backend === 'codex' ? 'codex:human-chat' : 'dsh:web-host';
  fs.writeFileSync(path, JSON.stringify({schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: backend,
    socket_path, bindings: [{consumer_id: consumer, lane: 'interaction-bound', providers: kinds, requirement_seed: 'none'}],
    limits: {timeout_ms: 3000, max_frame_bytes: 8192, max_in_flight: 2}}), {mode: 0o600});
  const selected = loadGatewayProviderSelection({selection_path: path, selection_sha256: sha(fs.readFileSync(path)),
    loaded_profile: {gateway: {allowed_clients: [{consumer_id: consumer, lane: 'interaction-bound'}]}}, backend_agent: backend});
  const durable_state = {state_dir, binding_digest}, calls = [], services = [], clients = [], children = [], servers = [];
  const service = (state = durable_state) => {
    const value = createGatewayProviderEndpointService({selected, token, durable_state: state,
      provider_bindings: new Map([[consumer, {lane: 'interaction-bound', providers: Object.fromEntries(kinds.map(kind =>
        [kind, input => {calls.push(kind); return {fixture: true, kind, input};}]))}]])});
    services.push(value); return value;
  };
  const client = () => {const value = createGatewayProviderEndpointClient({selected, token}); clients.push(value);
    return value.bindings().get(consumer).providers;};
  const inspect = overrides => inspectGatewayProviderEndpointRecovery({selected, token, durable_state, ...overrides});
  const reclaim = (expected_inspection = inspect(), overrides = {}) =>
    reclaimGatewayProviderEndpointWriter({selected, token, durable_state, expected_inspection, ...overrides});
  const journal = join(state_dir, 'provider-requests.jsonl'), lock = join(state_dir, 'provider-writer.lock');
  const witness = join(state_dir, 'provider-socket-owner.json');
  const evidence = () => [journal, lock, witness, socket_path].map(p => {
    const info = fs.lstatSync(p, {throwIfNoEntry: false});
    return info ? {path: p, ino: info.ino, dev: info.dev, mode: info.mode, size: info.size,
      mtime: info.mtimeMs, ctime: info.ctimeMs, nlink: info.nlink, sha: info.isFile() ? sha(fs.readFileSync(p)) : null} : null;
  });
  const archives = () => fs.readdirSync(state_dir).filter(name => name.startsWith('provider-recovery-'));
  const child = async (mode = 'complete') => {
    const value = fork(fileURLToPath(new URL('./fixtures/provider-durable-service.mjs', import.meta.url)),
      [path, state_dir, mode], {stdio: ['ignore', 'ignore', 'pipe', 'ipc']}); children.push(value);
    const messages = []; let errors = ''; value.on('message', m => messages.push(m)); value.stderr.on('data', d => {errors += d;});
    await until(() => messages.some(m => m.kind === 'ready') || value.exitCode !== null);
    assert.ok(messages.some(m => m.kind === 'ready'), errors);
    return {value, messages};
  };
  const kill = async value => {const exited = once(value, 'exit'); value.kill('SIGKILL'); await exited;};
  const dead = async () => {const peer = await child(); await client().intent_provider({id: 'retained'}); await kill(peer.value);};
  t.after(async () => {
    for (const value of children) if (value.exitCode === null && value.signalCode === null) await kill(value);
    for (const value of clients) value.close(); for (const value of services) await value.close();
    for (const value of servers) if (value.listening) await new Promise(resolve => value.close(resolve));
    fs.rmSync(root, {recursive: true, force: true});
  });
  return {root, state_dir, path, selected, socket_path, durable_state, journal, lock, witness, calls,
    service, client, inspect, reclaim, evidence, archives, child, kill, dead, servers};
}
function patchFs(t, name, replacement) {
  const original = fs[name]; fs[name] = replacement(original); syncBuiltinESMExports();
  t.after(() => {fs[name] = original; syncBuiltinESMExports();});
}

for (const backend of ['codex', 'dsh']) test('explicit dead completed writer reclamation preserves all evidence and four exact replays: ' + backend,
  {skip: process.platform !== 'linux'}, async t => {
    const h = fixture(t, backend), peer = await h.child(), input = {private_fixture: 'Unicode 🦉 日本語'};
    const results = {};
    for (const kind of kinds) results[kind] = await h.client()[kind](input);
    const live = h.inspect(); assert.equal(live.writer_owner_state, 'alive-at-inspection');
    const witness = JSON.parse(fs.readFileSync(h.witness));
    assert.equal(witness.writer_sha256, live.writer_sha256);
    assert.equal(witness.socket.ino, fs.lstatSync(h.socket_path).ino);
    assert.equal(witness.recovery_protocol, 'exclusive-state-and-socket/v1');
    await h.kill(peer.value); const inspection = h.inspect(), before = h.evidence();
    assert.equal(inspection.writer_owner_state, 'dead-at-inspection');
    const result = h.reclaim(inspection), archive = join(h.state_dir, 'provider-recovery-' + result.archive_id);
    assert.equal(result.status, 'reclaimed'); assert.equal(result.record_count, 4);
    assert.equal(result.provider_redispatch_allowed, false); assert.equal(result.qualification, 'unqualified');
    assert.equal(result.authority_effect, 'none'); assert.ok(Object.isFrozen(result));
    assert.deepEqual(h.evidence()[0], before[0]);
    for (const [name, index] of [['provider-requests.jsonl', 0], ['provider-writer.lock', 1], ['provider-socket-owner.json', 2]]) {
      assert.equal(sha(fs.readFileSync(join(archive, name))), before[index].sha);
      assert.equal(fs.statSync(join(archive, name)).mode & 0o077, 0);
    }
    assert.equal(fs.lstatSync(join(archive, 'provider.sock')).ino, before[3].ino);
    assert.deepEqual(JSON.parse(fs.readFileSync(join(archive, 'inspection.json'))), inspection);
    assert.equal(JSON.parse(fs.readFileSync(join(archive, 'result.json'))).status, 'archived');
    assert.equal(fs.statSync(archive).mode & 0o077, 0);
    for (const p of [h.lock, h.witness, h.socket_path, join(h.state_dir, 'provider-recovery.lock'), h.socket_path + '.recovery.lock'])
      assert.equal(fs.existsSync(p), false);
    assert.equal(h.calls.length, 0); assert.equal(h.inspect().writer_owner_state, 'absent-at-inspection');
    const encoded = JSON.stringify(result);
    for (const text of [h.root, token, 'private_fixture', 'Unicode', h.selected.value.bindings[0].consumer_id]) assert.ok(!encoded.includes(text));
    await h.service().start();
    for (const kind of kinds) assert.deepEqual(await h.client()[kind](input), results[kind]);
    assert.equal(h.calls.length, 0); assert.equal(h.archives().length, 1);
    assert.deepEqual(await h.client().intent_provider({id: 'new-explicit-request'}),
      {fixture: true, kind: 'intent_provider', input: {id: 'new-explicit-request'}});
    assert.equal(h.calls.length, 1);
  });

test('live and unknown writers cannot be reclaimed or redispatched', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), peer = await h.child('pending');
  const pending = h.client().intent_provider({id: 'uncertain'}), rejected = assert.rejects(pending, code('delivery-unconfirmed'));
  await until(() => peer.messages.some(m => m.kind === 'called'));
  let before = h.evidence(); assert.throws(() => h.reclaim(), code('journal-recovery-ineligible'));
  assert.deepEqual(h.evidence(), before); await h.kill(peer.value); await rejected;
  before = h.evidence(); const inspection = h.inspect();
  assert.equal(inspection.writer_owner_state, 'dead-at-inspection'); assert.equal(inspection.uncertain_request_count, 1);
  assert.throws(() => h.reclaim(inspection), code('journal-recovery-ineligible'));
  assert.deepEqual(h.evidence(), before); assert.deepEqual(h.archives(), []); assert.equal(h.calls.length, 0);
});
test('live completed writer is refused without fencing', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t); await h.child(); await h.client().intent_provider({id: 'live'});
  const before = h.evidence(); assert.throws(() => h.reclaim(), code('journal-recovery-ineligible'));
  assert.deepEqual(h.evidence(), before); assert.deepEqual(h.archives(), []);
});

for (const [name, change, refusal] of [
  ['legacy marker', h => fs.writeFileSync(h.lock, canonicalJson({schema_version: 'are.gateway-provider-writer/v1', nonce: 'a'.repeat(64)}) + '\n'), 'journal-recovery-ineligible'],
  ['foreign process namespace', h => {const m = JSON.parse(fs.readFileSync(h.lock)); m.owner.pid_namespace = 'pid:[1]'; fs.writeFileSync(h.lock, canonicalJson(m) + '\n');}, 'journal-recovery-ineligible'],
  ['reused process id', h => {const m = JSON.parse(fs.readFileSync(h.lock)); m.owner.pid = process.pid; m.owner.birth_ref = 'e'.repeat(64); fs.writeFileSync(h.lock, canonicalJson(m) + '\n');}, 'journal-recovery-ineligible'],
  ['missing socket witness', h => fs.renameSync(h.witness, join(h.root, 'retained-witness')), 'journal-recovery-refused'],
  ['wrong marker hash', h => {const w = JSON.parse(fs.readFileSync(h.witness)); w.writer_sha256 = 'e'.repeat(64); fs.writeFileSync(h.witness, canonicalJson(w) + '\n');}, 'journal-recovery-witness-mismatch'],
  ['wrong socket identity', h => {const w = JSON.parse(fs.readFileSync(h.witness)); w.socket.ino++; fs.writeFileSync(h.witness, canonicalJson(w) + '\n');}, 'journal-recovery-witness-mismatch'],
  ['wrong witness binding', h => {const w = JSON.parse(fs.readFileSync(h.witness)); w.binding_digest = 'e'.repeat(64); fs.writeFileSync(h.witness, canonicalJson(w) + '\n');}, 'journal-recovery-witness-mismatch'],
  ['malformed witness', h => fs.writeFileSync(h.witness, '{bad'), 'journal-recovery-refused'],
  ['oversized witness', h => fs.writeFileSync(h.witness, Buffer.alloc(4097)), 'journal-socket-file-invalid'],
  ['non-private witness', h => fs.chmodSync(h.witness, 0o644), 'journal-socket-file-invalid'],
  ['hardlinked witness', h => fs.linkSync(h.witness, join(h.root, 'keep-witness')), 'journal-socket-file-invalid'],
  ['malformed writer', h => fs.writeFileSync(h.lock, '{bad'), 'journal-corrupt'],
  ['incomplete journal', h => fs.writeFileSync(h.journal, fs.readFileSync(h.journal).subarray(0, -1)), 'journal-incomplete'],
  ['hardlinked journal', h => fs.linkSync(h.journal, join(h.root, 'keep-journal')), 'journal-file-invalid'],
]) test('reclamation refuses and preserves ' + name, {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t); await h.dead(); change(h); const before = h.evidence();
  assert.throws(() => h.reclaim(), code(refusal)); assert.deepEqual(h.evidence(), before);
  assert.deepEqual(h.archives(), []); assert.equal(h.calls.length, 0);
});

test('a substituted live socket is not owned by the dead journal writer', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t); await h.dead(); fs.renameSync(h.socket_path, join(h.root, 'retained-original.sock'));
  const server = createServer(); h.servers.push(server); await new Promise(resolve => server.listen(h.socket_path, resolve));
  fs.chmodSync(h.socket_path, 0o600); const before = h.evidence();
  assert.throws(() => h.reclaim(), code('journal-recovery-witness-mismatch'));
  assert.deepEqual(h.evidence(), before); assert.ok(server.listening); assert.deepEqual(h.archives(), []);
});

test('owner, token, input, binding and selection checks precede any archive effect', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t); await h.dead(); const expected = h.inspect(), before = h.evidence();
  assert.throws(() => h.reclaim(expected, {selected: {...h.selected}}), code('selection-owner-verification-required'));
  assert.throws(() => h.reclaim(expected, {token: 'wrong'}), code('token-invalid'));
  assert.throws(() => h.reclaim({...expected, record_count: 8}), code('journal-recovery-snapshot-mismatch'));
  assert.throws(() => h.reclaim(expected, {durable_state: {...h.durable_state, binding_digest: 'e'.repeat(64)}}), code('journal-binding-mismatch'));
  assert.throws(() => h.reclaim({oversized: 'x'.repeat(32769)}), code('frame-budget-exceeded'));
  fs.writeFileSync(h.path, fs.readFileSync(h.path, 'utf8') + '\n');
  assert.throws(() => h.reclaim(expected), code('selection-pin-mismatch'));
  assert.deepEqual(h.evidence(), before); assert.deepEqual(h.archives(), []);
});

for (const held of ['state', 'socket']) test('held ' + held + ' fence preserves evidence and rejects new writers before callbacks',
  {skip: process.platform !== 'linux'}, async t => {
    const h = fixture(t), fence = held === 'state' ? join(h.state_dir, 'provider-recovery.lock') : h.socket_path + '.recovery.lock';
    fs.writeFileSync(fence, 'held fixture\n', {mode: 0o600});
    await assert.rejects(h.service().start(), code('journal-recovery-held'));
    if (held === 'socket') await assert.rejects(h.service(null).start(), code('journal-recovery-held'));
    assert.equal(fs.existsSync(h.journal), false); assert.equal(h.calls.length, 0);
    assert.equal(fs.readFileSync(fence, 'utf8'), 'held fixture\n');
  });
for (const held of ['state', 'socket']) test('reclamation never takes over a held ' + held + ' fence',
  {skip: process.platform !== 'linux'}, async t => {
    const h = fixture(t); await h.dead(); const expected = h.inspect();
    const fence = held === 'state' ? join(h.state_dir, 'provider-recovery.lock') : h.socket_path + '.recovery.lock';
    fs.writeFileSync(fence, 'held fixture\n', {mode: 0o600}); const before = h.evidence();
    assert.throws(() => h.reclaim(expected), code('journal-recovery-held'));
    assert.deepEqual(h.evidence(), before); assert.deepEqual(h.archives(), []);
    assert.equal(fs.readFileSync(fence, 'utf8'), 'held fixture\n');
    if (held === 'socket') assert.equal(fs.existsSync(join(h.state_dir, 'provider-recovery.lock')), false);
  });

for (const budget of ['archives', 'entries']) test('bounded archive storage refuses ' + budget + ' exhaustion',
  {skip: process.platform !== 'linux'}, async t => {
    const h = fixture(t); await h.dead();
    for (let n = 0; n < (budget === 'archives' ? 16 : 129); n++)
      fs.mkdirSync(join(h.state_dir, (budget === 'archives' ? 'provider-recovery-' : 'retained-') + n), {mode: 0o700});
    const before = h.evidence(), names = fs.readdirSync(h.state_dir);
    assert.throws(() => h.reclaim(), code('journal-recovery-capacity-exceeded'));
    assert.deepEqual(h.evidence(), before); assert.deepEqual(fs.readdirSync(h.state_dir), names);
  });

test('cooperating disposable Node writer is excluded throughout archival', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t); await h.dead(); let attempted = false;
  patchFs(t, 'linkSync', original => (...args) => {
    if (!attempted) {
      attempted = true;
      const result = spawnSync(process.execPath, [fileURLToPath(new URL('./fixtures/provider-durable-service.mjs', import.meta.url)),
        h.path, h.state_dir, 'complete'], {encoding: 'utf8', timeout: 10000});
      assert.equal(result.status, 1); assert.match(result.stderr, /gateway\.provider-journal-recovery-held/);
    }
    return original(...args);
  });
  assert.equal(h.reclaim().status, 'reclaimed'); assert.equal(attempted, true); assert.equal(h.calls.length, 0);
});

for (const point of ['copy', 'second-link', 'socket-unlink', 'fence-release']) test('archival failure at ' + point + ' retains fences and available evidence',
  {skip: process.platform !== 'linux'}, async t => {
    const h = fixture(t); await h.dead(); const expected = h.inspect(), journal = fs.readFileSync(h.journal), writer = fs.readFileSync(h.lock);
    if (point === 'copy') patchFs(t, 'writeSync', original => (...args) => {
      if (fs.readlinkSync('/proc/self/fd/' + args[0]).includes('/provider-recovery-')) throw new Error('fixture copy failure');
      return original(...args);
    });
    if (point === 'second-link') patchFs(t, 'linkSync', original => (...args) => {
      if (args[0] === h.socket_path) throw new Error('fixture socket archive failure'); return original(...args);
    });
    if (point === 'socket-unlink' || point === 'fence-release') patchFs(t, 'unlinkSync', original => (...args) => {
      if (args[0] === (point === 'socket-unlink' ? h.socket_path : join(h.state_dir, 'provider-recovery.lock')))
        throw new Error('fixture unlink failure'); return original(...args);
    });
    assert.throws(() => h.reclaim(expected), code('journal-recovery-uncertain'));
    assert.deepEqual(fs.readFileSync(h.journal), journal); assert.equal(h.archives().length, 1);
    assert.equal(fs.existsSync(join(h.state_dir, 'provider-recovery.lock')), true);
    assert.equal(fs.existsSync(h.socket_path + '.recovery.lock'), true);
    const archive = join(h.state_dir, h.archives()[0]);
    assert.deepEqual(fs.readFileSync(fs.existsSync(h.lock) ? h.lock : join(archive, 'provider-writer.lock')), writer);
    await assert.rejects(h.service().start(), code('journal-recovery-held')); assert.equal(h.calls.length, 0);
    if (point === 'fence-release') assert.equal(JSON.parse(fs.readFileSync(join(archive, 'result.json'))).status, 'archived');
  });

test('normal close removes only its own socket witness; replacement is retained', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), first = h.service(); await first.start(); assert.ok(fs.existsSync(h.witness));
  await first.close(); assert.equal(fs.existsSync(h.witness), false);
  const second = h.service(); await second.start(); fs.renameSync(h.witness, join(h.root, 'retained-owned-witness'));
  fs.writeFileSync(h.witness, 'replacement must remain\n', {mode: 0o600}); await second.close();
  assert.equal(fs.readFileSync(h.witness, 'utf8'), 'replacement must remain\n');
});

test('fence acquired between writer creation and journal opening prevents a write', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), fence = join(h.state_dir, 'provider-recovery.lock'); let installed = false;
  patchFs(t, 'openSync', original => (...args) => {
    const fd = original(...args);
    if (args[0] === h.lock && !installed) {installed = true; fs.writeFileSync(fence, 'held fixture\n', {mode: 0o600});}
    return fd;
  });
  await assert.rejects(h.service().start(), code('journal-recovery-held'));
  assert.equal(installed, true); assert.equal(fs.existsSync(h.journal), false);
  assert.equal(fs.existsSync(h.lock), false); assert.equal(h.calls.length, 0);
});
test('fence acquired after listen prevents readiness for a non-durable service', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), fence = h.socket_path + '.recovery.lock';
  patchFs(t, 'chmodSync', original => (...args) => {
    const result = original(...args);
    if (args[0] === h.socket_path) fs.writeFileSync(fence, 'held fixture\n', {mode: 0o600});
    return result;
  });
  const service = h.service(null); await assert.rejects(service.start(), code('journal-recovery-held'));
  assert.equal(service.inspect().status, 'faulted'); assert.equal(fs.existsSync(h.socket_path), false);
  assert.equal(fs.existsSync(h.journal), false); assert.equal(h.calls.length, 0); assert.ok(fs.existsSync(fence));
});
test('unconfirmed socket witness sync prevents readiness and preserves partial evidence', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t);
  patchFs(t, 'fsyncSync', original => (...args) => {
    if (fs.readlinkSync('/proc/self/fd/' + args[0]) === h.witness) throw new Error('fixture witness sync failure');
    return original(...args);
  });
  const service = h.service(); await assert.rejects(service.start(), code('journal-socket-unavailable'));
  assert.equal(service.inspect().status, 'faulted'); assert.equal(fs.existsSync(h.socket_path), false);
  assert.equal(fs.existsSync(h.lock), false); assert.ok(fs.existsSync(h.witness)); assert.equal(h.calls.length, 0);
});

test('last-fence directory sync failure retains archive but cannot claim held guards or completion', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t); await h.dead(); const expected = h.inspect(), journal = fs.readFileSync(h.journal);
  let lastRemoved = false, injected = false;
  patchFs(t, 'unlinkSync', original => (...args) => {
    const result = original(...args); if (args[0] === h.socket_path + '.recovery.lock') lastRemoved = true;
    return result;
  });
  patchFs(t, 'fsyncSync', original => (...args) => {
    if (lastRemoved && !injected && fs.readlinkSync('/proc/self/fd/' + args[0]) === h.root) {
      injected = true; throw new Error('fixture final fence-directory sync failure');
    }
    return original(...args);
  });
  assert.throws(() => h.reclaim(expected), code('journal-recovery-uncertain')); assert.equal(injected, true);
  assert.deepEqual(fs.readFileSync(h.journal), journal); assert.equal(h.archives().length, 1);
  assert.equal(fs.existsSync(join(h.state_dir, 'provider-recovery.lock')), false);
  assert.equal(fs.existsSync(h.socket_path + '.recovery.lock'), false);
  const archived = JSON.parse(fs.readFileSync(join(h.state_dir, h.archives()[0], 'result.json')));
  assert.equal(archived.status, 'archived'); assert.equal(archived.provider_redispatch_allowed, false);
  assert.throws(() => h.reclaim(expected), code('journal-recovery-ineligible')); assert.equal(h.calls.length, 0);
});

// Open Questions: Windows, hostile same-user races, legacy unfenced writers,
// interrupted-fence reconciliation, native qualification and unknown outcomes.
