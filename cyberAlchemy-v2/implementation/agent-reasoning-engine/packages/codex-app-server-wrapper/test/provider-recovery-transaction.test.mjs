import assert from 'node:assert/strict';
import {fork, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {createGatewayProviderEndpointClient, createGatewayProviderEndpointService,
  inspectGatewayProviderEndpointRecoveryTransaction, loadGatewayProviderSelection,
  resumeGatewayProviderEndpointRecoveryTransaction} from '../index.mjs';
import {canonicalJson, digestValue} from '../src/canonical.mjs';

const token = 'c'.repeat(64), binding_digest = 'b'.repeat(64), kinds =
  ['intent_provider', 'correction_provider', 'semantic_input_provider', 'objective_provider'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const code = suffix => e => e.code === 'gateway.provider-' + suffix;
async function until(f) {for (let n = 0; n < 400; n++) {if (f()) return; await new Promise(r => setTimeout(r, 10));} assert.fail('fixture wait exceeded');}
function fixture(t, backend = 'codex') {
  const root = fs.mkdtempSync(join(tmpdir(), 'are-txn259-')); fs.chmodSync(root, 0o700);
  const state_dir = join(root, 'state'); fs.mkdirSync(state_dir, {mode: 0o700});
  const path = join(root, 'selection.json'), socket_path = join(root, 'service.sock'), consumer = backend === 'codex' ? 'codex:human-chat' : 'dsh:web-host';
  fs.writeFileSync(path, JSON.stringify({schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: backend,
    socket_path, bindings: [{consumer_id: consumer, lane: 'interaction-bound', providers: kinds, requirement_seed: 'none'}],
    limits: {timeout_ms: 3000, max_frame_bytes: 8192, max_in_flight: 2}}), {mode: 0o600});
  const selected = loadGatewayProviderSelection({selection_path: path, selection_sha256: sha(fs.readFileSync(path)),
    loaded_profile: {gateway: {allowed_clients: [{consumer_id: consumer, lane: 'interaction-bound'}]}}, backend_agent: backend});
  const options = {selected, token, durable_state: {state_dir, binding_digest}}, children = [], clients = [], services = [], calls = [];
  const client = () => {const v = createGatewayProviderEndpointClient({selected, token}); clients.push(v); return v.bindings().get(consumer).providers;};
  const journal = join(state_dir, 'provider-requests.jsonl'), lock = join(state_dir, 'provider-writer.lock'), witness = join(state_dir, 'provider-socket-owner.json');
  const actor = async (mode, archive_id) => {
    const value = fork(fileURLToPath(new URL('./fixtures/provider-recovery-transaction.mjs', import.meta.url)),
      [path, state_dir, mode, ...(archive_id ? [archive_id] : [])], {stdio: ['ignore', 'pipe', 'pipe', 'ipc']}); children.push(value);
    let output = '', error = ''; value.stdout.on('data', b => {output += b;}); value.stderr.on('data', b => {error += b;});
    const [status, signal] = await once(value, 'exit'); return {status, signal, output, error};
  };
  const crash = async (mode = 'before-copy') => {
    const child = fork(fileURLToPath(new URL('./fixtures/provider-durable-service.mjs', import.meta.url)),
      [path, state_dir, 'complete'], {stdio: ['ignore', 'ignore', 'pipe', 'ipc']}); children.push(child);
    let ready = false, errors = ''; child.on('message', m => {if (m.kind === 'ready') ready = true;}); child.stderr.on('data', b => {errors += b;});
    await until(() => ready || child.exitCode !== null); assert.ok(ready, errors);
    const input = {private_fixture: 'retained 🦉 日本語'}, results = {};
    for (const kind of kinds) results[kind] = await client()[kind](input);
    const ended = once(child, 'exit'); child.kill('SIGKILL'); await ended;
    const before = evidence(journal); const recovered = await actor(mode);
    assert.equal(recovered.signal, 'SIGKILL', recovered.error + recovered.output);
    const names = fs.readdirSync(state_dir).filter(n => n.startsWith('provider-recovery-')); assert.equal(names.length, 1);
    const archive_id = names[0].slice('provider-recovery-'.length);
    return {archive_id, archive: join(state_dir, names[0]), input, results, before};
  };
  const service = () => {
    const v = createGatewayProviderEndpointService({...options, provider_bindings: new Map([[consumer, {lane: 'interaction-bound',
      providers: Object.fromEntries(kinds.map(kind => [kind, input => {calls.push(kind); return {kind, input};}]))}]])});
    services.push(v); return v;
  };
  const inspect = (archive_id, overrides = {}) => inspectGatewayProviderEndpointRecoveryTransaction({...options, archive_id, ...overrides});
  const resume = (archive_id, expected_snapshot = inspect(archive_id), overrides = {}) =>
    resumeGatewayProviderEndpointRecoveryTransaction({...options, archive_id, expected_snapshot, ...overrides});
  t.after(async () => {
    for (const c of children) if (c.exitCode === null && c.signalCode === null) {const ended = once(c, 'exit'); c.kill('SIGKILL'); await ended;}
    for (const c of clients) c.close(); for (const s of services) await s.close(); fs.rmSync(root, {recursive: true, force: true});
  });
  return {root, state_dir, path, socket_path, journal, lock, witness, options, crash, actor, service, client, calls, inspect, resume};
}
function evidence(path) {
  const i = fs.lstatSync(path, {throwIfNoEntry: false});
  return i ? {dev: i.dev, ino: i.ino, mode: i.mode, size: i.size, mtime: i.mtimeMs, ctime: i.ctimeMs, nlink: i.nlink,
    sha256: i.isFile() ? sha(fs.readFileSync(path)) : null} : null;
}
function tree(root) {return fs.readdirSync(root).sort().map(name => {const path = join(root, name), i = fs.lstatSync(path);
  return {name, evidence: evidence(path), ...(i.isDirectory() ? {entries: tree(path)} : {})};});}
function patchFs(t, name, make) {const original = fs[name]; fs[name] = make(original); syncBuiltinESMExports();
  t.after(() => {fs[name] = original; syncBuiltinESMExports();});}

for (const mode of ['before-copy', 'before-writer-link', 'before-socket-link', 'before-socket-unlink', 'after-socket-unlink',
  'after-writer-unlink', 'after-witness-unlink', 'before-result', 'after-state-release', 'after-socket-release'])
  test('explicit continuation survives a killed recovery actor at ' + mode, {skip: process.platform !== 'linux'}, async t => {
    const h = fixture(t), c = await h.crash(mode), beforeTree = tree(h.state_dir), before = h.inspect(c.archive_id);
    assert.equal(before.eligible_for_explicit_resume, true); assert.equal(before.original_writer_state, 'dead-at-inspection');
    assert.equal(before.provider_redispatch_allowed, false); assert.equal(before.automatic_recovery_allowed, false);
    assert.deepEqual(tree(h.state_dir), beforeTree); assert.ok(Object.isFrozen(before));
    const result = await h.resume(c.archive_id, before);
    assert.equal(result.status, 'resumed'); assert.equal(result.record_count, 4); assert.equal(result.qualification, 'unqualified');
    assert.equal(result.authority_effect, 'none'); assert.equal(result.provider_redispatch_allowed, false);
    assert.deepEqual(evidence(h.journal), c.before); assert.equal(h.calls.length, 0);
    for (const p of [h.lock, h.witness, h.socket_path, join(h.state_dir, 'provider-recovery.lock'), h.socket_path + '.recovery.lock'])
      assert.equal(fs.existsSync(p), false);
    assert.equal(JSON.parse(fs.readFileSync(join(c.archive, 'result.json'))).status, 'archived');
    for (const name of ['transaction.json', 'provider-requests.jsonl', 'provider-socket-owner.json', 'inspection.json', 'provider-writer.lock', 'provider.sock', 'result.json'])
      assert.equal(fs.lstatSync(join(c.archive, name)).mode & 0o077, 0);
    assert.equal(sha(fs.readFileSync(join(c.archive, 'provider-requests.jsonl'))), c.before.sha256);
    const encoded = JSON.stringify({before, result});
    for (const privateValue of [h.root, token, 'retained 🦉', 'private_fixture']) assert.ok(!encoded.includes(privateValue));
    await h.service().start(); for (const kind of kinds) assert.deepEqual(await h.client()[kind](c.input), c.results[kind]);
    assert.equal(h.calls.length, 0);
  });

test('DSH uses the same actual interrupted transaction and all-four-result replay', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t, 'dsh'), c = await h.crash('after-writer-unlink');
  assert.equal((await h.resume(c.archive_id)).status, 'resumed'); await h.service().start();
  for (const kind of kinds) assert.deepEqual(await h.client()[kind](c.input), c.results[kind]); assert.equal(h.calls.length, 0);
});
test('a second killed recovery actor releases its kernel claim without another stale file lock', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), c = await h.crash(); const again = await h.actor('resume-interrupt', c.archive_id);
  assert.equal(again.signal, 'SIGKILL', again.error + again.output); assert.equal((await h.resume(c.archive_id)).status, 'resumed');
  assert.deepEqual(evidence(h.journal), c.before); assert.equal(h.calls.length, 0);
  assert.equal(fs.readdirSync(c.archive).some(n => /claim|resume|lock/.test(n) && n !== 'provider-writer.lock'), false);
});
test('a competing independent recovery actor is excluded by the same namespace kernel claim', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), c = await h.crash(); let competed = false;
  patchFs(t, 'linkSync', original => (...args) => {
    if (!competed) {
      competed = true; const result = spawnSync(process.execPath,
        [fileURLToPath(new URL('./fixtures/provider-recovery-transaction.mjs', import.meta.url)), h.path, h.state_dir, 'resume', c.archive_id],
        {encoding: 'utf8', timeout: 15000});
      assert.equal(result.status, 1, result.stderr); assert.equal(JSON.parse(result.stdout).code, 'gateway.provider-journal-recovery-transaction-claim-held');
    }
    return original(...args);
  });
  assert.equal((await h.resume(c.archive_id)).status, 'resumed'); assert.equal(competed, true); assert.equal(h.calls.length, 0);
});

for (const mode of ['before-metadata', 'partial-copy']) test('missing metadata or partial retained bytes are never invented or overwritten: ' + mode,
  {skip: process.platform !== 'linux'}, async t => {
    const h = fixture(t), c = await h.crash(mode), before = tree(h.state_dir);
    assert.throws(() => h.inspect(c.archive_id), code('journal-recovery-transaction-' + (mode === 'before-metadata' ? 'metadata-missing' : 'archive-copy-invalid')));
    assert.deepEqual(tree(h.state_dir), before); assert.deepEqual(evidence(h.journal), c.before); assert.equal(h.calls.length, 0);
  });

for (const [name, alter, suffix] of [
  ['guard legacy format', (h, c) => fs.writeFileSync(join(h.state_dir, 'provider-recovery.lock'), canonicalJson({schema_version: 'are.provider-recovery-fence/v1', nonce: 'a'.repeat(64)}) + '\n'), 'fence-unverifiable'],
  ['guard binding', (h, c) => {const p = join(h.state_dir, 'provider-recovery.lock'), v = JSON.parse(fs.readFileSync(p)); v.transaction_sha256 = 'e'.repeat(64); fs.writeFileSync(p, canonicalJson(v) + '\n');}, 'fence-unverifiable'],
  ['journal changed', h => fs.writeFileSync(h.journal, fs.readFileSync(h.journal)), 'journal-changed'],
  ['writer replaced', h => {const b = fs.readFileSync(h.lock); fs.renameSync(h.lock, join(h.root, 'keep-writer')); fs.writeFileSync(h.lock, b, {mode: 0o600});}, 'writer-changed'],
  ['witness replaced', h => {const b = fs.readFileSync(h.witness); fs.renameSync(h.witness, join(h.root, 'keep-witness')); fs.writeFileSync(h.witness, b, {mode: 0o600});}, 'witness-changed'],
  ['archive symlink', (h, c) => {fs.renameSync(c.archive, c.archive + '-retained'); fs.symlinkSync(c.archive + '-retained', c.archive);}, 'directory-changed'],
  ['unbound archive entry', (h, c) => fs.writeFileSync(join(c.archive, 'extra.json'), '{}', {mode: 0o600}), 'archive-entry-invalid'],
  ['non-private metadata', (h, c) => fs.chmodSync(join(c.archive, 'transaction.json'), 0o644), null],
  ['missing socket evidence', h => fs.renameSync(h.socket_path, join(h.root, 'retained.sock')), 'socket-evidence-missing'],
]) test('interrupted recovery refuses without repair: ' + name, {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), c = await h.crash(); alter(h, c);
  const paths = [h.journal, h.lock, h.witness, h.socket_path], before = paths.map(evidence);
  assert.throws(() => h.inspect(c.archive_id), suffix ? code('journal-recovery-transaction-' + suffix) : code('journal-socket-file-invalid'));
  assert.deepEqual(paths.map(evidence), before); assert.equal(h.calls.length, 0);
});

test('live recovery owner, stale snapshot, wrong owner/token/binding/source and path input all refuse', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), c = await h.crash(), snapshot = h.inspect(c.archive_id), before = tree(h.state_dir);
  await assert.rejects(h.resume(c.archive_id, {...snapshot, snapshot_digest: 'e'.repeat(64)}), code('journal-recovery-transaction-snapshot-mismatch'));
  await assert.rejects(h.resume(c.archive_id, snapshot, {selected: {...h.options.selected}}), code('selection-owner-verification-required'));
  await assert.rejects(h.resume(c.archive_id, snapshot, {token: 'wrong'}), code('token-invalid'));
  await assert.rejects(h.resume('../outside', snapshot), code('journal-recovery-transaction-selection-invalid'));
  await assert.rejects(h.resume(c.archive_id, {large: 'x'.repeat(32769)}), code('frame-budget-exceeded'));
  await assert.rejects(h.resume(c.archive_id, snapshot, {durable_state: {...h.options.durable_state, binding_digest: 'e'.repeat(64)}}), code('journal-recovery-transaction-metadata-invalid'));
  assert.deepEqual(tree(h.state_dir), before);
  const guardPath = join(h.state_dir, 'provider-recovery.lock'), guard = JSON.parse(fs.readFileSync(guardPath));
  const marker = JSON.parse(fs.readFileSync(h.lock));
  // A real current-process identity, not a claim that the crashed actor is alive.
  const {createProviderWriterMarker} = await import('../src/provider-writer-identity.mjs');
  guard.marker = createProviderWriterMarker({binding: marker.journal_binding, nonce: guard.nonce});
  fs.writeFileSync(guardPath, canonicalJson(guard) + '\n'); const live = h.inspect(c.archive_id), liveTree = tree(h.state_dir);
  assert.equal(live.state_guard_owner, 'alive-at-inspection'); assert.equal(live.eligible_for_explicit_resume, false);
  await assert.rejects(h.resume(c.archive_id, live), code('journal-recovery-transaction-ineligible'));
  assert.deepEqual(tree(h.state_dir), liveTree); fs.writeFileSync(h.path, fs.readFileSync(h.path, 'utf8') + '\n');
  assert.throws(() => h.inspect(c.archive_id), code('selection-pin-mismatch')); assert.equal(h.calls.length, 0);
});

test('foreign network namespace evidence refuses before taking a kernel claim', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), c = await h.crash(), before = tree(h.state_dir);
  patchFs(t, 'readlinkSync', original => (...args) => args[0] === '/proc/self/ns/net' ? 'net:[1]' : original(...args));
  assert.throws(() => h.inspect(c.archive_id), code('journal-recovery-transaction-namespace-mismatch'));
  assert.deepEqual(tree(h.state_dir), before); assert.equal(h.calls.length, 0);
});

test('rewritten integrity metadata cannot classify actual uncertain history as completed', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), c = await h.crash(), rows = fs.readFileSync(h.journal, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(rows.pop().event.status, 'completed'); let previous_digest = null;
  const bytes = rows.map((r, i) => {const material = {schema_version: r.schema_version, sequence: i + 1, previous_digest, event: r.event};
    const record_digest = digestValue(material); previous_digest = record_digest; return canonicalJson({...material, record_digest});}).join('\n') + '\n';
  fs.writeFileSync(h.journal, bytes); const p = join(c.archive, 'transaction.json'), plan = JSON.parse(fs.readFileSync(p)), info = fs.statSync(h.journal);
  plan.journal_identity = {dev: info.dev, ino: info.ino, size: info.size, mtime_ms: info.mtimeMs, ctime_ms: info.ctimeMs};
  plan.initial.journal_sha256 = sha(bytes); plan.initial.journal_bytes = Buffer.byteLength(bytes);
  plan.initial.retained_result_bytes = rows.filter(r => r.event.status === 'completed').reduce((n, r) => n + Buffer.byteLength(canonicalJson(r.event.result)), 0);
  fs.writeFileSync(p, canonicalJson(plan) + '\n');
  for (const path of [join(h.state_dir, 'provider-recovery.lock'), h.socket_path + '.recovery.lock']) {
    const guard = JSON.parse(fs.readFileSync(path)); guard.transaction_sha256 = digestValue(plan); fs.writeFileSync(path, canonicalJson(guard) + '\n');
  }
  const before = tree(h.state_dir); assert.throws(() => h.inspect(c.archive_id), code('journal-recovery-transaction-outcome-unverified'));
  assert.deepEqual(tree(h.state_dir), before); assert.equal(h.calls.length, 0);
});
test('a newly started live writer is never removed by repeating an old recovery snapshot', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), c = await h.crash(); await h.resume(c.archive_id); const old = h.inspect(c.archive_id);
  const service = h.service(); await service.start(); const before = tree(h.state_dir), socket = evidence(h.socket_path);
  await assert.rejects(h.resume(c.archive_id, old), code('journal-recovery-transaction-writer-changed'));
  assert.deepEqual(tree(h.state_dir), before); assert.deepEqual(evidence(h.socket_path), socket);
  assert.equal(service.inspect().status, 'listening'); assert.equal(h.calls.length, 0);
});
test('resume link failure retains evidence, releases its kernel claim and permits a fresh explicit continuation', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), c = await h.crash(); let injected = false;
  patchFs(t, 'linkSync', original => (...args) => {
    if (!injected && args[0] === h.socket_path) {injected = true; throw new Error('fixture resume link failure');}
    return original(...args);
  });
  await assert.rejects(h.resume(c.archive_id), code('journal-recovery-transaction-uncertain'));
  assert.equal(injected, true); assert.deepEqual(evidence(h.journal), c.before);
  assert.equal(fs.existsSync(join(h.state_dir, 'provider-recovery.lock')), true); assert.equal(fs.existsSync(h.socket_path + '.recovery.lock'), true);
  assert.equal((await h.resume(c.archive_id)).status, 'resumed'); assert.equal(h.calls.length, 0);
});
test('uncertain final guard sync needs a fresh explicit snapshot, never an automatic retry or success', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), c = await h.crash(), old = h.inspect(c.archive_id); let removed = false, injected = false;
  patchFs(t, 'unlinkSync', original => (...args) => {const result = original(...args);
    if (args[0] === h.socket_path + '.recovery.lock') removed = true; return result;});
  patchFs(t, 'fsyncSync', original => (...args) => {
    if (removed && !injected && fs.readlinkSync('/proc/self/fd/' + args[0]) === h.root) {injected = true; throw new Error('fixture resumed guard sync failure');}
    return original(...args);
  });
  await assert.rejects(h.resume(c.archive_id, old), code('journal-recovery-transaction-uncertain'));
  assert.equal(injected, true); assert.deepEqual(evidence(h.journal), c.before);
  assert.equal(JSON.parse(fs.readFileSync(join(c.archive, 'result.json'))).status, 'archived');
  await assert.rejects(h.resume(c.archive_id, old), code('journal-recovery-transaction-snapshot-mismatch'));
  const fresh = h.inspect(c.archive_id); assert.equal(fresh.state_guard_owner, 'absent-at-inspection');
  assert.equal(fresh.socket_guard_owner, 'absent-at-inspection'); assert.equal(fresh.eligible_for_explicit_resume, true);
  assert.equal((await h.resume(c.archive_id, fresh)).status, 'resumed'); assert.equal(h.calls.length, 0);
});

// Open Questions: legacy metadata, partial/corrupt evidence, hostile same-user
// pathname races, Windows/macOS and native/installed qualification stay open.
