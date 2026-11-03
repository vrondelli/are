import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {createGatewayProviderEndpointClient, createGatewayProviderEndpointService, inspectGatewayProviderEndpointOutcomes,
  inspectGatewayProviderEndpointRecovery, loadGatewayProviderSelection, reclaimGatewayProviderEndpointWriter} from '../index.mjs';
import {canonicalJson, digestValue} from '../src/canonical.mjs';
const kinds = ['intent_provider', 'correction_provider', 'semantic_input_provider', 'objective_provider'];
const token = 'c'.repeat(64), sha = b => createHash('sha256').update(b).digest('hex');
const code = suffix => e => e.code === 'gateway.provider-' + suffix;
async function until(f) {for (let n = 0; n < 400; n++) {if (f()) return; await new Promise(r => setTimeout(r, 10));} assert.fail('fixture wait exceeded');}
function fixture(t, backend = 'codex', overrides = {}) {
  const root = fs.mkdtempSync(join(tmpdir(), 'are-outcome260-')); fs.chmodSync(root, 0o700);
  const state_dir = join(root, 'state'); fs.mkdirSync(state_dir, {mode: 0o700});
  const path = join(root, 'selection.json'), socket_path = join(root, 'service.sock'), consumer = backend === 'codex' ? 'codex:human-chat' : 'dsh:web-host';
  fs.writeFileSync(path, JSON.stringify({schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: backend,
    socket_path, bindings: [{consumer_id: consumer, lane: 'interaction-bound', providers: kinds, requirement_seed: 'none'}],
    limits: {timeout_ms: 3000, max_frame_bytes: 8192, max_in_flight: 2, ...overrides}}), {mode: 0o600});
  const selected = loadGatewayProviderSelection({selection_path: path, selection_sha256: sha(fs.readFileSync(path)),
    loaded_profile: {gateway: {allowed_clients: [{consumer_id: consumer, lane: 'interaction-bound'}]}}, backend_agent: backend});
  const options = {selected, token, durable_state: {state_dir, binding_digest: 'b'.repeat(64)}};
  const children = [], clients = [], services = [], calls = [];
  const journal = join(state_dir, 'provider-requests.jsonl'), outcomes = join(state_dir, 'provider-outcomes'), lock = join(state_dir, 'provider-writer.lock');
  const rows = () => fs.readFileSync(journal, 'utf8').trim().split('\n').map(JSON.parse);
  const service = (handler = (input, kind) => ({fixture: true, kind, input})) => {
    const v = createGatewayProviderEndpointService({...options, provider_bindings: new Map([[consumer, {lane: 'interaction-bound',
      providers: Object.fromEntries(kinds.map(kind => [kind, (input, opts) => {calls.push(kind); return handler(input, kind, opts);}]))}]])});
    services.push(v); return v;
  };
  const client = () => {const v = createGatewayProviderEndpointClient({selected, token}); clients.push(v); return v.bindings().get(consumer).providers;};
  const inspect = (request_id = null, override = {}) => inspectGatewayProviderEndpointOutcomes({...options, request_id, ...override});
  const actor = async mode => {
    const p = fork(fileURLToPath(new URL('./fixtures/provider-outcome-witness.mjs', import.meta.url)), [path, state_dir, mode],
      {stdio: ['ignore', 'ignore', 'pipe', 'ipc']}); children.push(p); const messages = []; let error = '';
    p.on('message', m => messages.push(m)); p.stderr.on('data', b => {error += b;});
    await until(() => messages.some(m => m.kind === 'ready') || p.exitCode !== null || p.signalCode !== null);
    assert.ok(messages.some(m => m.kind === 'ready'), error); return {p, messages, error};
  };
  t.after(async () => {
    for (const p of children) if (p.exitCode === null && p.signalCode === null) {const end = once(p, 'exit'); p.kill('SIGKILL'); await end;}
    for (const c of clients) c.close(); for (const s of services) await s.close(); fs.rmSync(root, {recursive: true, force: true});
  });
  return {root, path, state_dir, outcomes, lock, socket_path, options, journal, rows, service, client, calls, inspect, actor};
}
function tree(root) {return fs.readdirSync(root).sort().map(name => {
  const path = join(root, name), info = fs.lstatSync(path);
  return {name, dev: info.dev, ino: info.ino, mode: info.mode, size: info.size, mtime: info.mtimeMs, ctime: info.ctimeMs,
    ...(info.isDirectory() ? {entries: tree(path)} : info.isFile() ? {sha: sha(fs.readFileSync(path))} : {})};
});}
function patch(t, name, make) {const old = fs[name]; fs[name] = make(old); syncBuiltinESMExports(); t.after(() => {fs[name] = old; syncBuiltinESMExports();});}

for (const backend of ['codex', 'dsh']) test('all four validated outcomes precede journal completion and remain exact across restart: ' + backend,
  {skip: process.platform !== 'linux'}, async t => {
    const h = fixture(t, backend), first = h.service(); await first.start();
    const input = {private_input: 'kept privately 🦉 日本語'};
    for (const kind of kinds) {
      const result = await h.client()[kind](input), request = h.rows().at(-1).event.request;
      const value = JSON.parse(fs.readFileSync(join(h.outcomes, request.request_id + '.json')));
      assert.deepEqual(value.result, result); assert.equal(value.result_digest, digestValue(result));
      assert.equal(value.started_record_digest, h.rows().at(-2).record_digest);
      assert.equal(value.writer_sha256, sha(fs.readFileSync(h.lock)));
      assert.equal(value.journal_identity.ino, fs.lstatSync(h.journal).ino);
      assert.equal(fs.lstatSync(join(h.outcomes, request.request_id + '.json')).mode & 0o077, 0);
      assert.equal(h.inspect(request.request_id).selected_request.witness_state, 'completed-result-matched');
    }
    const before = tree(h.outcomes); await first.close(); await h.service(() => assert.fail('no repeated callback')).start();
    for (const kind of kinds) assert.deepEqual(await h.client()[kind](input), {fixture: true, kind, input});
    assert.deepEqual(tree(h.outcomes), before); assert.equal(h.calls.length, 4); assert.equal(h.inspect().completed_with_witness_count, 4);
    const result = h.inspect(h.rows().at(-1).event.request.request_id); assert.equal(result.outcome_adoption_allowed, false);
    assert.equal(result.automatic_recovery_allowed, false); assert.equal(result.provider_redispatch_allowed, false);
    for (const secret of [h.root, token, 'private_input', 'kept privately', 'result":']) assert.ok(!JSON.stringify(result).includes(secret));
    assert.ok(Object.isFrozen(result)); assert.ok(Object.isFrozen(result.selected_request));
  });

for (const mode of ['before-witness', 'before-witness-sync', 'after-witness-sync', 'after-directory-sync', 'before-completion', 'after-completion-write'])
  test('independent SIGKILL callback window retains evidence without adopting completion: ' + mode, {skip: process.platform !== 'linux'}, async t => {
    const h = fixture(t), peer = await h.actor(mode), end = once(peer.p, 'exit');
    const pending = assert.rejects(h.client().intent_provider({private_input: 'crash-window'}), code('delivery-unconfirmed'));
    const [, signal] = await end; await pending; assert.equal(signal, 'SIGKILL');
    const request_id = h.rows()[1].event.request.request_id, before = tree(h.state_dir), bytes = fs.readFileSync(h.journal);
    const observed = h.inspect(request_id); assert.deepEqual(tree(h.state_dir), before); assert.deepEqual(fs.readFileSync(h.journal), bytes);
    const complete = mode === 'after-completion-write';
    assert.equal(observed.selected_request.journal_state, complete ? 'completed' : 'unknown');
    assert.equal(observed.selected_request.witness_state, mode === 'before-witness' ? 'absent'
      : complete ? 'completed-result-matched' : 'retained-original-writer-matched');
    assert.equal(observed.uncertain_with_witness_count, !complete && mode !== 'before-witness' ? 1 : 0);
    if (mode !== 'before-witness') assert.equal(observed.selected_request.writer_owner_state, 'dead-at-inspection');
    await assert.rejects(h.service().start(), code('journal-writer-held')); assert.equal(h.calls.length, 0);
    if (!complete) assert.throws(() => reclaimGatewayProviderEndpointWriter({...h.options,
      expected_inspection: inspectGatewayProviderEndpointRecovery(h.options)}), code('journal-recovery-ineligible'));
    assert.deepEqual(fs.readFileSync(h.journal), bytes); assert.equal(observed.outcome_adoption_allowed, false);
  });

test('partial witness retained and refused; callback result is not fabricated', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), peer = await h.actor('partial-witness'), end = once(peer.p, 'exit');
  const pending = assert.rejects(h.client().intent_provider({id: 'partial'}), code('delivery-unconfirmed')); await end; await pending;
  const before = tree(h.state_dir); assert.throws(() => h.inspect(), code('journal-outcome-invalid-or-changed'));
  assert.deepEqual(tree(h.state_dir), before); assert.equal(h.rows().length, 2); assert.equal(h.calls.length, 0);
});

test('no callback return and late callback return produce no outcome witness', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t); let release; const s = h.service(() => new Promise(r => {release = r;})); await s.start();
  const pending = assert.rejects(h.client().intent_provider({id: 'unfinished'}), code('delivery-unconfirmed'));
  await until(() => h.calls.length === 1); await s.close(); await pending; release({too_late: true});
  await until(() => s.inspect().active_request_count === 0);
  assert.equal(fs.existsSync(h.outcomes), false); assert.equal(h.inspect().uncertain_without_witness_count, 1);
  assert.equal(h.inspect().uncertain_with_witness_count, 0); assert.equal(h.rows().length, 2);
});

for (const [name, alter, reason] of [
  ['result substituted and rehashed', (h, p, v) => {v.result = {wrong: true}; v.result_digest = digestValue(v.result); const {witness_digest, ...m} = v;
    fs.writeFileSync(p, canonicalJson({...m, witness_digest: digestValue(m)}) + '\n');}, 'result-mismatch'],
  ['wrong started record', (h, p, v) => {v.started_record_digest = 'e'.repeat(64); fs.writeFileSync(p, canonicalJson(v) + '\n');}, 'binding-invalid'],
  ['foreign interpreter', (h, p, v) => {v.journal_binding.binding_digest = 'e'.repeat(64); fs.writeFileSync(p, canonicalJson(v) + '\n');}, 'binding-invalid'],
  ['extra field', (h, p, v) => {v.automatically_adopt = true; fs.writeFileSync(p, canonicalJson(v) + '\n');}, 'binding-invalid'],
  ['partial bytes', (h, p) => fs.writeFileSync(p, '{'), 'invalid-or-changed'],
  ['non-private file', (h, p) => fs.chmodSync(p, 0o644), 'invalid-or-changed'],
  ['hard link', (h, p) => fs.linkSync(p, join(h.root, 'retain-link')), 'invalid-or-changed'],
  ['unknown entry', h => fs.writeFileSync(join(h.outcomes, 'extra.json'), '{}', {mode: 0o600}), 'entry-invalid'],
  ['orphan request', h => fs.writeFileSync(join(h.outcomes, 'f'.repeat(64) + '.json'), '{}', {mode: 0o600}), 'unbound'],
  ['symlink directory', h => {fs.renameSync(h.outcomes, h.outcomes + '-retained'); fs.symlinkSync(h.outcomes + '-retained', h.outcomes);}, 'directory-invalid'],
]) test('read-only inspection and replay refuse changed evidence without erasing it: ' + name, {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), s = h.service(); await s.start(); await h.client().intent_provider({id: 'one'});
  const p = join(h.outcomes, h.rows()[1].event.request.request_id + '.json'), v = JSON.parse(fs.readFileSync(p)); await s.close(); alter(h, p, v);
  const journal = fs.readFileSync(h.journal); assert.throws(() => h.inspect(), code('journal-outcome-' + reason));
  await assert.rejects(h.service().start(), code('journal-outcome-' + reason));
  assert.deepEqual(fs.readFileSync(h.journal), journal); assert.equal(h.calls.length, 1);
});

test('retention write failure withholds response, preserves partial evidence and unknown journal', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), s = h.service(); await s.start(); let hit = false;
  patch(t, 'writeSync', old => (...args) => {
    if (!hit && fs.readlinkSync('/proc/self/fd/' + args[0]).includes('/provider-outcomes/')) {
      hit = true; old(args[0], args[1], 0, 10); throw Object.assign(new Error('fixture disk-full'), {code: 'ENOSPC'});
    } return old(...args);
  });
  await assert.rejects(h.client().intent_provider({id: 'full'}), code('delivery-unconfirmed'));
  assert.equal(hit, true); assert.equal(h.rows().length, 2); assert.equal(s.inspect().reconciliation_required, true);
  assert.equal(fs.readFileSync(join(h.outcomes, h.rows()[1].event.request.request_id + '.json')).length, 10);
  assert.throws(() => h.inspect(), code('journal-outcome-invalid-or-changed')); assert.equal(h.calls.length, 1);
});

test('changed retained evidence is detected on live replay without another callback', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), s = h.service(); await s.start(); await h.client().intent_provider({id: 'live'});
  const p = join(h.outcomes, h.rows()[1].event.request.request_id + '.json'), bytes = fs.readFileSync(p);
  fs.renameSync(p, join(h.root, 'keep-outcome')); fs.writeFileSync(p, bytes, {mode: 0o600});
  await assert.rejects(h.client().intent_provider({id: 'live'}), code('delivery-unconfirmed')); assert.equal(h.calls.length, 1);
  assert.equal(s.inspect().reconciliation_required, true);
});

test('legacy completed journal without sidecars remains usable; inspection cannot fill missing outcomes', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), s = h.service(); await s.start(); await h.client().intent_provider({id: 'legacy'}); await s.close();
  fs.renameSync(h.outcomes, join(h.root, 'retained-fixture-outcomes')); const before = tree(h.state_dir);
  assert.equal(h.inspect().completed_with_witness_count, 0); assert.deepEqual(tree(h.state_dir), before);
  await h.service(() => assert.fail('legacy completed replay')).start(); await h.client().intent_provider({id: 'legacy'});
  assert.equal(fs.existsSync(h.outcomes), false); assert.equal(h.calls.length, 1);
});

test('issued owner, token, source, binding and bounded exact request identity are required', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t); assert.equal(h.inspect().record_count, 0); assert.equal(fs.existsSync(h.journal), false);
  assert.throws(() => h.inspect(null, {selected: {...h.options.selected}}), code('selection-owner-verification-required'));
  assert.throws(() => h.inspect(null, {token: 'wrong'}), code('token-invalid'));
  assert.throws(() => h.inspect('not-an-id'), code('journal-outcome-request-invalid'));
  const s = h.service(); await s.start(); await h.client().intent_provider({id: 'owned'}); await s.close();
  assert.throws(() => h.inspect(null, {durable_state: {...h.options.durable_state, binding_digest: 'e'.repeat(64)}}), code('journal-binding-mismatch'));
  fs.writeFileSync(h.path, fs.readFileSync(h.path, 'utf8') + '\n'); assert.throws(() => h.inspect(), code('selection-pin-mismatch'));
});

test('128 records stay bounded and summary never grows into a result transcript', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), s = h.service(); await s.start(); for (let n = 0; n < 128; n++) await h.client().intent_provider({id: n});
  const before = tree(h.outcomes), summary = h.inspect(); assert.equal(summary.completed_with_witness_count, 128);
  assert.equal(summary.selected_request, null); assert.ok(Buffer.byteLength(JSON.stringify(summary)) < 2048);
  assert.ok(summary.evidence_bytes <= summary.max_evidence_bytes); assert.equal(fs.readdirSync(h.outcomes).length, 128);
  await assert.rejects(h.client().intent_provider({id: 128}), code('delivery-unconfirmed'));
  assert.deepEqual(tree(h.outcomes), before); assert.equal(h.calls.length, 128);
});

test('copied identical journal bytes cannot rebind witnesses to a different original inode', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), s = h.service(); await s.start(); await h.client().intent_provider({id: 'inode'}); await s.close();
  const bytes = fs.readFileSync(h.journal); fs.renameSync(h.journal, join(h.root, 'retained-journal'));
  fs.writeFileSync(h.journal, bytes, {mode: 0o600}); const before = tree(h.outcomes);
  assert.throws(() => h.inspect(), code('journal-outcome-binding-invalid'));
  await assert.rejects(h.service().start(), code('journal-outcome-binding-invalid'));
  assert.deepEqual(tree(h.outcomes), before); assert.equal(h.calls.length, 1);
});

test('failed completion append retains returned evidence but cannot adopt an unknown outcome', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), s = h.service(); await s.start(); let failed = false;
  patch(t, 'writeSync', old => (...args) => {
    if (!failed && fs.readlinkSync('/proc/self/fd/' + args[0]) === h.journal && args[1].toString().includes('"status":"completed"')) {
      failed = true; throw Object.assign(new Error('fixture disk-full'), {code: 'ENOSPC'});
    } return old(...args);
  });
  await assert.rejects(h.client().intent_provider({id: 'append-fault'}), code('delivery-unconfirmed'));
  const id = h.rows()[1].event.request.request_id, observed = h.inspect(id);
  assert.equal(failed, true); assert.equal(h.rows().length, 2);
  assert.equal(observed.selected_request.witness_state, 'retained-original-writer-matched');
  assert.equal(observed.selected_request.writer_owner_state, 'alive-at-inspection');
  assert.equal(observed.outcome_adoption_allowed, false); await s.close();
  assert.equal(h.inspect(id).selected_request.witness_state, 'retained-writer-unlinked');
  await assert.rejects(h.service().start(), code('service-reconciliation-required')); assert.equal(h.calls.length, 1);
});

test('unconfirmed outcome directory sync withholds completion and preserves exact result', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), s = h.service(); await s.start(); let failed = false;
  patch(t, 'fsyncSync', old => (...args) => {
    if (!failed && fs.readlinkSync('/proc/self/fd/' + args[0]) === h.outcomes) {
      failed = true; throw Object.assign(new Error('fixture IO fault'), {code: 'EIO'});
    } return old(...args);
  });
  await assert.rejects(h.client().intent_provider({id: 'sync-fault'}), code('delivery-unconfirmed'));
  assert.equal(failed, true); assert.equal(h.rows().length, 2); assert.equal(h.inspect().uncertain_with_witness_count, 1);
  assert.equal(s.inspect().reconciliation_required, true); assert.equal(h.calls.length, 1);
});

test('witness mutation during read refuses a mixed snapshot without rewriting evidence', {skip: process.platform !== 'linux'}, async t => {
  const h = fixture(t), s = h.service(); await s.start(); await h.client().intent_provider({id: 'read-race'}); await s.close();
  const id = h.rows()[1].event.request.request_id, path = join(h.outcomes, id + '.json'); let changed = false;
  patch(t, 'readSync', old => (...args) => {
    const count = old(...args);
    if (!changed && fs.readlinkSync('/proc/self/fd/' + args[0]) === path) {changed = true; fs.chmodSync(path, 0o644);}
    return count;
  });
  const journal = fs.readFileSync(h.journal); assert.throws(() => h.inspect(id), code('journal-outcome-invalid-or-changed'));
  assert.equal(changed, true); assert.deepEqual(fs.readFileSync(h.journal), journal); assert.equal(h.calls.length, 1);
});
