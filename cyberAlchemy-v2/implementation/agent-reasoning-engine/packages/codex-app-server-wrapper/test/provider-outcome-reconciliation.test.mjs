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
import {createGatewayProviderEndpointClient, createGatewayProviderEndpointService, loadGatewayProviderSelection,
  inspectGatewayProviderEndpointRecovery, inspectGatewayProviderEndpointOutcomeReconciliation, reconcileGatewayProviderEndpointOutcomes,
  resumeGatewayProviderEndpointOutcomeReconciliation, reclaimGatewayProviderEndpointWriter} from '../index.mjs';
import {canonicalJson} from '../src/canonical.mjs';
const kinds = ['intent_provider', 'correction_provider', 'semantic_input_provider', 'objective_provider'];
const token = 'c'.repeat(64), sha = b => createHash('sha256').update(b).digest('hex'), code = suffix => e => e.code === 'gateway.provider-' + suffix;
async function until(f) {for (let n = 0; n < 400; n++) {if (f()) return; await new Promise(r => setTimeout(r, 10));} assert.fail('fixture wait exceeded');}
function fixture(t, backend = 'codex', limits = {}) {
  const root = fs.mkdtempSync(join(tmpdir(), 'are-reconcile261-')); fs.chmodSync(root, 0o700);
  const state_dir = join(root, 'state'); fs.mkdirSync(state_dir, {mode: 0o700});
  const path = join(root, 'selection.json'), socket_path = join(root, 'service.sock'), consumer = backend === 'codex' ? 'codex:human-chat' : 'dsh:web-host';
  fs.writeFileSync(path, JSON.stringify({schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: backend,
    socket_path, bindings: [{consumer_id: consumer, lane: 'interaction-bound', providers: kinds, requirement_seed: 'none'}],
    limits: {timeout_ms: 3000, max_frame_bytes: 8192, max_in_flight: 2, ...limits}}), {mode: 0o600});
  const selected = loadGatewayProviderSelection({selection_path: path, selection_sha256: sha(fs.readFileSync(path)),
    loaded_profile: {gateway: {allowed_clients: [{consumer_id: consumer, lane: 'interaction-bound'}]}}, backend_agent: backend});
  const options = {selected, token, durable_state: {state_dir, binding_digest: 'b'.repeat(64)}};
  const journal = join(state_dir, 'provider-requests.jsonl'), lock = join(state_dir, 'provider-writer.lock');
  const clients = [], children = [], services = [], calls = [];
  const client = () => {const c = createGatewayProviderEndpointClient({selected, token}); clients.push(c); return c.bindings().get(consumer).providers;};
  const inspect = (archive_id = null, overrides = {}) => inspectGatewayProviderEndpointOutcomeReconciliation({...options, ...(archive_id ? {archive_id} : {}), ...overrides});
  const reconcile = (expected_snapshot = inspect(), overrides = {}) => reconcileGatewayProviderEndpointOutcomes({...options, expected_snapshot, ...overrides});
  const resume = (archive_id, expected_snapshot = inspect(archive_id), overrides = {}) => resumeGatewayProviderEndpointOutcomeReconciliation({...options, archive_id, expected_snapshot, ...overrides});
  const service = () => {const s = createGatewayProviderEndpointService({...options, provider_bindings: new Map([[consumer, {lane: 'interaction-bound',
    providers: Object.fromEntries(kinds.map(kind => [kind, input => {calls.push(kind); return {unexpected: input};}]))}]])}); services.push(s); return s;};
  const crash = async (kind = 'intent_provider', mode = 'before-completion') => {
    const p = fork(fileURLToPath(new URL('./fixtures/provider-outcome-witness.mjs', import.meta.url)), [path, state_dir, mode],
      {stdio: ['ignore', 'ignore', 'pipe', 'ipc']}); children.push(p); let ready = false, called = false, error = '';
    p.on('message', m => {if (m.kind === 'ready') ready = true; if (m.kind === 'called') called = true;}); p.stderr.on('data', b => {error += b;});
    await until(() => ready || p.exitCode !== null || p.signalCode !== null); assert.ok(ready, error);
    const input = {private_result_input: 'exact 🦉 日本語 ' + kind}, ended = once(p, 'exit');
    const request = assert.rejects(client()[kind](input), code('delivery-unconfirmed'));
    if (mode === 'pending') {await until(() => called); p.kill('SIGKILL');}
    const [, signal] = await ended; await request; assert.equal(signal, 'SIGKILL');
    return {input, kind, original: fs.readFileSync(journal), original_inode: fs.lstatSync(journal).ino,
      marker: fs.readFileSync(lock), result: {fixture: true, kind, input}};
  };
  const actor = async (mode, archive_id) => {
    const p = fork(fileURLToPath(new URL('./fixtures/provider-outcome-reconciliation.mjs', import.meta.url)),
      [path, state_dir, mode, ...(archive_id ? [archive_id] : [])], {stdio: ['ignore', 'pipe', 'pipe', 'ipc']}); children.push(p);
    let output = '', error = ''; p.stdout.on('data', b => {output += b;}); p.stderr.on('data', b => {error += b;});
    const [status, signal] = await once(p, 'exit'); return {status, signal, output, error};
  };
  const archives = () => fs.readdirSync(state_dir).filter(n => n.startsWith('provider-reconciliation-')).map(n => n.slice('provider-reconciliation-'.length));
  t.after(async () => {
    for (const p of children) if (p.exitCode === null && p.signalCode === null) {const ended = once(p, 'exit'); p.kill('SIGKILL'); await ended;}
    for (const c of clients) c.close(); for (const s of services) await s.close(); fs.rmSync(root, {recursive: true, force: true});
  });
  return {root, path, state_dir, socket_path, options, journal, lock, inspect, reconcile, resume, service, client, calls, crash, actor, archives};
}
function tree(root) {return fs.readdirSync(root).sort().map(name => {const path = join(root, name), i = fs.lstatSync(path);
  return {name, ino: i.ino, size: i.size, mode: i.mode, mtime: i.mtimeMs, ctime: i.ctimeMs,
    ...(i.isDirectory() ? {entries: tree(path)} : i.isFile() ? {sha: sha(fs.readFileSync(path))} : {})};});}
function patch(t, name, make) {const old = fs[name]; fs[name] = make(old); syncBuiltinESMExports(); t.after(() => {fs[name] = old; syncBuiltinESMExports();});}
async function replay(h, c) {
  assert.equal(h.calls.length, 0); assert.deepEqual(fs.readFileSync(h.lock), c.marker); assert.equal(fs.lstatSync(h.journal).ino, c.original_inode);
  const recovered = reclaimGatewayProviderEndpointWriter({...h.options, expected_inspection: inspectGatewayProviderEndpointRecovery(h.options)});
  assert.equal(recovered.status, 'reclaimed'); await h.service().start(); assert.deepEqual(await h.client()[c.kind](c.input), c.result); assert.equal(h.calls.length, 0);
}

for (const backend of ['codex', 'dsh']) for (const kind of kinds) test('explicit original-owner reconciliation and replay without a second callback: ' + backend + '/' + kind,
  {skip: process.platform !== 'linux'}, async t => {
    const h = fixture(t, backend), c = await h.crash(kind), before = tree(h.state_dir), snapshot = h.inspect();
    assert.equal(snapshot.eligible_for_explicit_reconciliation, true); assert.equal(snapshot.original_writer_state, 'dead-at-inspection');
    assert.equal(snapshot.uncertain_request_count, 1); assert.equal(snapshot.matched_outcome_count, 1);
    assert.equal(snapshot.automatic_recovery_allowed, false); assert.deepEqual(tree(h.state_dir), before);
    const result = await h.reconcile(snapshot); assert.equal(result.status, 'reconciled'); assert.equal(result.reconciled_request_count, 1);
    assert.equal(result.original_writer_retained, true); assert.equal(result.explicit_writer_reclamation_required, true);
    assert.equal(result.completion_basis, 'retained-local-callback-output');
    const archive = join(h.state_dir, 'provider-reconciliation-' + result.archive_id);
    assert.deepEqual(fs.readFileSync(join(archive, 'original.jsonl')), c.original);
    assert.deepEqual(fs.readFileSync(join(archive, 'writer.json')), c.marker);
    assert.equal(sha(fs.readFileSync(h.journal)), result.reconciled_journal_sha256);
    assert.equal(JSON.parse(fs.readFileSync(join(archive, 'result.json'))).status, 'journal-reconciled');
    assert.equal(h.inspect(result.archive_id).journal_state, 'intended-complete');
    const encoded = JSON.stringify({snapshot, result}); for (const secret of [h.root, token, 'private_result_input', 'exact 🦉']) assert.ok(!encoded.includes(secret));
    assert.ok(Object.isFrozen(result)); await replay(h, c);
  });

for (const mode of ['after-metadata', 'before-journal', 'partial-journal', 'after-journal-write', 'after-journal-sync', 'before-result', 'after-state-release', 'after-socket-release'])
  test('explicit resume after killed reconciliation actor retains original and exact intended prefix: ' + mode, {skip: process.platform !== 'linux'}, async t => {
    const h = fixture(t), c = await h.crash(), r = await h.actor(mode); assert.equal(r.signal, 'SIGKILL', r.output + r.error);
    const id = h.archives()[0], snapshot = h.inspect(id); assert.equal(snapshot.eligible_for_explicit_reconciliation, true);
    if (mode === 'partial-journal') assert.equal(snapshot.journal_state, 'intended-prefix');
    const result = await h.resume(id, snapshot); assert.equal(result.status, 'reconciled');
    assert.deepEqual(fs.readFileSync(join(h.state_dir, 'provider-reconciliation-' + id, 'original.jsonl')), c.original);
    assert.equal(fs.existsSync(join(h.state_dir, 'provider-recovery.lock')), false); assert.equal(fs.existsSync(h.socket_path + '.recovery.lock'), false);
    await replay(h, c);
  });

test('a second killed resumer releases the same journal kernel claim and never repeats callback', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), c = await h.crash(); assert.equal((await h.actor('partial-journal')).signal, 'SIGKILL'); const id = h.archives()[0];
  assert.equal((await h.actor('resume-partial', id)).signal, 'SIGKILL'); assert.equal((await h.resume(id)).status, 'reconciled'); await replay(h, c);
});

test('independent competing reconciliation is excluded by the shared journal claim', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), c = await h.crash(); let competed = false;
  patch(t, 'fsyncSync', old => (...args) => {
    const value = old(...args);
    if (!competed && fs.readlinkSync('/proc/self/fd/' + args[0]).endsWith('/transaction.json')) {
      competed = true; const r = spawnSync(process.execPath, [fileURLToPath(new URL('./fixtures/provider-outcome-reconciliation.mjs', import.meta.url)),
        h.path, h.state_dir, 'resume', h.archives()[0]], {encoding: 'utf8', timeout: 15000});
      assert.equal(r.status, 1, r.stderr); assert.equal(JSON.parse(r.stdout).code, 'gateway.provider-journal-recovery-transaction-claim-held');
    } return value;
  });
  assert.equal((await h.reconcile()).status, 'reconciled'); assert.equal(competed, true); await replay(h, c);
});

test('callback that never returned remains ineligible; no metadata or result invented', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t); await h.crash('intent_provider', 'pending'); const before = tree(h.state_dir), snapshot = h.inspect();
  assert.equal(snapshot.eligible_for_explicit_reconciliation, false); assert.equal(snapshot.matched_outcome_count, 0);
  await assert.rejects(h.reconcile(snapshot), code('journal-reconciliation-ineligible')); assert.deepEqual(tree(h.state_dir), before);
});

test('uncommitted metadata is retained and refuses resume without touching original journal', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), c = await h.crash(); assert.equal((await h.actor('before-metadata')).signal, 'SIGKILL'); const id = h.archives()[0];
  assert.throws(() => h.inspect(id), code('journal-reconciliation-metadata-missing'));
  assert.deepEqual(fs.readFileSync(h.journal), c.original); assert.equal(fs.existsSync(join(h.state_dir, 'provider-recovery.lock')), false);
});

for (const [name, alter, reason] of [
  ['journal bytes', (h, id) => fs.appendFileSync(h.journal, 'foreign'), 'journal-prefix-mismatch'],
  ['intended bytes', (h, id) => fs.appendFileSync(join(h.state_dir, 'provider-reconciliation-' + id, 'intended.jsonl'), 'foreign'), 'metadata-or-intent-mismatch'],
  ['plan extra field', (h, id) => {const p = join(h.state_dir, 'provider-reconciliation-' + id, 'transaction.json'), v = JSON.parse(fs.readFileSync(p)); v.guess = true; fs.writeFileSync(p, canonicalJson(v) + '\n');}, 'metadata-or-intent-mismatch'],
  ['legacy guard', h => fs.writeFileSync(join(h.state_dir, 'provider-recovery.lock'), canonicalJson({schema_version: 'are.provider-recovery-fence/v1', nonce: 'e'.repeat(64)}) + '\n'), 'guard-unverifiable'],
  ['original journal inode', h => {const bytes = fs.readFileSync(h.journal); fs.renameSync(h.journal, join(h.root, 'keep-journal')); fs.writeFileSync(h.journal, bytes, {mode: 0o600});}, 'outcome-binding-invalid'],
]) test('changed transaction evidence refuses without rollback or erasure: ' + name, {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t); await h.crash(); assert.equal((await h.actor('before-journal')).signal, 'SIGKILL'); const id = h.archives()[0]; alter(h, id);
  const before = tree(h.state_dir); const expected = reason.startsWith('outcome-') ? 'journal-' + reason : 'journal-reconciliation-' + reason;
  assert.throws(() => h.inspect(id), code(expected)); assert.deepEqual(tree(h.state_dir), before); assert.equal(h.calls.length, 0);
});

test('copied owner, wrong token/source/binding, invalid archive, stale or oversized snapshot refuse', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t); await h.crash(); const snapshot = h.inspect(), before = tree(h.state_dir);
  await assert.rejects(h.reconcile(snapshot, {selected: {...h.options.selected}}), code('selection-owner-verification-required'));
  await assert.rejects(h.reconcile(snapshot, {token: 'wrong'}), code('token-invalid'));
  await assert.rejects(h.reconcile(snapshot, {durable_state: {...h.options.durable_state, binding_digest: 'd'.repeat(64)}}),
    code('journal-reconciliation-writer-or-socket-unverified'));
  await assert.rejects(h.reconcile({...snapshot, snapshot_digest: 'e'.repeat(64)}), code('journal-reconciliation-snapshot-mismatch'));
  await assert.rejects(h.reconcile({large: 'x'.repeat(32769)}), code('frame-budget-exceeded'));
  assert.throws(() => h.inspect('../outside'), code('journal-reconciliation-selection-invalid'));
  assert.deepEqual(tree(h.state_dir), before); fs.writeFileSync(h.path, fs.readFileSync(h.path, 'utf8') + '\n');
  await assert.rejects(h.reconcile(snapshot), code('selection-pin-mismatch')); assert.equal(h.calls.length, 0);
});

test('all four uncertain callback outputs reconcile together under the unchanged result budget', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t, 'dsh', {max_in_flight: 8}); const seeded = await h.actor('seed-many');
  assert.equal(seeded.signal, 'SIGKILL', seeded.error); assert.equal(JSON.parse(seeded.output).callbacks, 4);
  const original = fs.readFileSync(h.journal), snapshot = h.inspect(); assert.equal(snapshot.uncertain_request_count, 4);
  assert.equal(snapshot.matched_outcome_count, 4); const result = await h.reconcile(snapshot); assert.equal(result.reconciled_request_count, 4);
  assert.deepEqual(fs.readFileSync(join(h.state_dir, 'provider-reconciliation-' + result.archive_id, 'original.jsonl')), original);
  reclaimGatewayProviderEndpointWriter({...h.options, expected_inspection: inspectGatewayProviderEndpointRecovery(h.options)});
  await h.service().start(); for (const kind of kinds) {
    const input = {private_seed: 'many', kind}; assert.deepEqual(await h.client()[kind](input), {fixture: true, kind, input});
  } assert.equal(h.calls.length, 0);
});

test('live original writer with retained output is ineligible and unchanged', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), s = h.service(); await s.start(); let failed = false;
  patch(t, 'writeSync', old => (...args) => {
    if (!failed && fs.readlinkSync('/proc/self/fd/' + args[0]) === h.journal && args[1].toString().includes('"status":"completed"')) {
      failed = true; throw new Error('fixture completion failure');
    } return old(...args);
  });
  await assert.rejects(h.client().intent_provider({id: 'live'}), code('delivery-unconfirmed')); const snapshot = h.inspect(), before = tree(h.state_dir);
  assert.equal(snapshot.original_writer_state, 'alive-at-inspection'); assert.equal(snapshot.matched_outcome_count, 1);
  assert.equal(snapshot.eligible_for_explicit_reconciliation, false);
  await assert.rejects(h.reconcile(snapshot), code('journal-reconciliation-ineligible')); assert.deepEqual(tree(h.state_dir), before);
});

test('new live reconciliation actor cannot be stolen; its death releases the kernel claim', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), c = await h.crash(); const p = fork(fileURLToPath(new URL('./fixtures/provider-outcome-reconciliation.mjs', import.meta.url)),
    [h.path, h.state_dir, 'hold-journal'], {stdio: ['ignore', 'pipe', 'pipe', 'ipc']}); let holding = false;
  p.on('message', m => {if (m.kind === 'holding') holding = true;});
  try {
    await until(() => holding || p.exitCode !== null); assert.equal(holding, true);
    const id = h.archives()[0], snapshot = h.inspect(id), before = tree(h.state_dir);
    assert.equal(snapshot.state_guard_owner, 'alive-at-inspection'); assert.equal(snapshot.eligible_for_explicit_reconciliation, false);
    await assert.rejects(h.resume(id, snapshot), code('journal-reconciliation-ineligible')); assert.deepEqual(tree(h.state_dir), before);
    const ended = once(p, 'exit'); p.kill('SIGKILL'); await ended; assert.equal((await h.resume(id)).status, 'reconciled'); await replay(h, c);
  } finally {if (p.exitCode === null && p.signalCode === null) {const ended = once(p, 'exit'); p.kill('SIGKILL'); await ended;}}
});

test('final guard sync uncertainty requires fresh explicit inspection and never re-appends results', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), c = await h.crash(); let released = false, failed = false;
  patch(t, 'unlinkSync', old => (...args) => {const value = old(...args); if (args[0] === h.socket_path + '.recovery.lock') released = true; return value;});
  patch(t, 'fsyncSync', old => (...args) => {
    if (released && !failed && fs.readlinkSync('/proc/self/fd/' + args[0]) === h.root) {failed = true; throw new Error('fixture final sync failure');}
    return old(...args);
  });
  await assert.rejects(h.reconcile(), code('journal-reconciliation-uncertain')); assert.equal(failed, true);
  const id = h.archives()[0], before = fs.readFileSync(h.journal); assert.equal((await h.resume(id)).status, 'reconciled');
  assert.deepEqual(fs.readFileSync(h.journal), before); await replay(h, c);
});
