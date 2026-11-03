import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {PassThrough} from 'node:stream';
import {DatabaseSync} from 'node:sqlite';
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {isAbsolute, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import test from 'node:test';
import {parseManagedEvidenceArgs, preflightManagedEvidence, readManagedEvidenceInput} from '../src/managed-supplied-evidence.mjs';
import {materializeStandaloneDistribution} from '../../../src/distribution.mjs';

const managed = fileURLToPath(new URL('../bin/are-managed-session.mjs', import.meta.url));
const profile = 'are.evolution.supplied-evidence-v1';
const evolutionRoot = resolve(import.meta.dirname, '../../evolution-runtime');
// Retained construction inputs are deliberately excluded from distributions.
// A portable qualification run can explicitly supply the real fixture outside
// the extracted package; this test selector never changes operational intake.
const suppliedFixture = process.env.ARE_TEST_SUPPLIED_EVIDENCE_FIXTURE_ROOT;
const fixtureRoot = suppliedFixture ?? join(evolutionRoot, 'evidence/interaction-learning-objective-cycle-v1/runtime/cycles/interaction-learning-objective-cycle-v1');
const fixtureNames = ['baseline.json', 'hypothesis-v4.json', 'offline-screen-v4.json', 'live-run-v4.json', 'validation-v4.json', 'owner-decision.json'];
if (suppliedFixture !== undefined && (!isAbsolute(suppliedFixture) || fixtureNames.some(name => !existsSync(join(suppliedFixture, name)))))
  throw Error('Explicit supplied-evidence test fixture must be absolute and complete.');
const evidenceSkip = !existsSync(join(evolutionRoot, 'bin/coordinate.mjs')) || !existsSync(join(fixtureRoot, 'validation-v4.json'))
  ? 'Explicit Evolution component or supplied construction fixture unavailable' : false;
function observeDurableEvolution({root}) {
  const out = spawnSync(process.execPath, [join(evolutionRoot, 'bin/observe.mjs'), '--json', '--root', root], {
    encoding: 'utf8', timeout: 30_000,
  });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}
function supplied() {
  const read = name => JSON.parse(readFileSync(join(fixtureRoot, name)));
  return {baseline: read('baseline.json'), hypothesis: read('hypothesis-v4.json'), offline_screen: read('offline-screen-v4.json'),
    run_manifest: read('live-run-v4.json'), verdicts: read('validation-v4.json').verdicts, decision_ref: read('owner-decision.json').decision_ref};
}
function setup(t) {
  const temporary = mkdtempSync(join(tmpdir(), 'are-owned-evidence-'));
  t.after(() => rmSync(temporary, {recursive: true, force: true}));
  const workspace = join(temporary, 'workspace'), state = join(temporary, 'private'), root = join(state, 'evolution');
  for (const path of [workspace, state, root]) mkdirSync(path, {mode: 0o700});
  const args = ['prepare-supplied-evidence', '--repository-root', workspace, '--state-dir', state, '--evolution-root', root, '--profile', profile];
  return {temporary, workspace, state, root, args};
}
function tree(root) {
  return Object.fromEntries(readdirSync(root, {recursive: true, withFileTypes: true}).filter(e => e.isFile()).map(e => {
    const path = join(e.parentPath, e.name);
    return [path.slice(root.length), createHash('sha256').update(readFileSync(path)).digest('hex')];
  }));
}
function invoke(args, input = supplied(), {construction = false, testMode = false, entry = managed} = {}) {
  const out = spawnSync(process.execPath, [entry, ...args, ...(construction ? ['--construction-disabled-definitions'] : [])], {
    input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', timeout: 30_000,
    env: {...process.env, ARE_INTEGRATION_TEST_MODE: testMode ? '1' : '0', ARE_COMPANION_EVOLUTION_ROOT: '/ambient-wrong-root'},
  });
  assert.equal(out.signal, null, out.stderr);
  assert.equal(out.stderr.includes('baseline_digest'), false);
  return {status: out.status, result: JSON.parse(out.stdout)};
}

test('owned evidence selection is explicit, closed and cannot reuse launch switches', t => {
  const {args} = setup(t), parsed = parseManagedEvidenceArgs(args.slice(1));
  assert.equal(parsed.profile, profile);
  for (const extra of [['--profile', profile], ['--codex-command', '/bin/false'], ['--learning-mode', 'observe'], ['--unknown']]) {
    assert.throws(() => parseManagedEvidenceArgs([...args.slice(1), ...extra]), /managed-evidence.argument-invalid/);
  }
  assert.throws(() => parseManagedEvidenceArgs(args.slice(1, -2)), /managed-evidence.required-argument-missing/);
  assert.throws(() => parseManagedEvidenceArgs([...args.slice(1, -1)]), /managed-evidence.argument-value-required/);
});

test('owned evidence root belongs to the explicit private local owner, not ambient settings', t => {
  const {args, root, state, workspace, temporary} = setup(t), input = parseManagedEvidenceArgs(args.slice(1));
  const a = preflightManagedEvidence(input), b = preflightManagedEvidence(input);
  assert.deepEqual(a, b); assert.equal(a.evolution_root, root);
  assert.equal(a.selection.owner_kind, 'single-local-owned-host'); assert.equal(a.selection.authority_effect, 'none');
  assert.throws(() => preflightManagedEvidence({...input, evolution_root: workspace}), /managed-evidence.root-outside-private-state/);
  assert.throws(() => preflightManagedEvidence({...input, state_dir: workspace}), /managed-evidence.state-inside-repository/);
  assert.throws(() => preflightManagedEvidence({...input, evolution_root: state}), /managed-evidence.root-outside-private-state/);
  assert.throws(() => preflightManagedEvidence({...input, profile: 'foreign-profile'}), /managed-evidence.profile-invalid/);
  assert.throws(() => preflightManagedEvidence({...input, evolution_root: 'relative'}), /managed-evidence.absolute-path-required/);
  const nestedWorkspace = join(root, 'workspace'); mkdirSync(nestedWorkspace, {mode: 0o700});
  assert.throws(() => preflightManagedEvidence({...input, repository_root: nestedWorkspace}), /managed-evidence.root-overlaps-repository/);
  const nestedRoot = join(workspace, 'private-evolution'); mkdirSync(nestedRoot, {mode: 0o700});
  assert.throws(() => preflightManagedEvidence({...input, state_dir: temporary, evolution_root: nestedRoot}), /managed-evidence.root-overlaps-repository/);
  if (process.platform !== 'win32') {
    const link = join(state, 'linked'); symlinkSync(root, link);
    assert.throws(() => preflightManagedEvidence({...input, evolution_root: link}), /managed-evidence.directory-invalid/);
    chmodSync(root, 0o755);
    assert.throws(() => preflightManagedEvidence(input), /managed-evidence.directory-not-private/); chmodSync(root, 0o700);
    const elsewhere = join(temporary, 'elsewhere'); mkdirSync(elsewhere, {mode: 0o700});
    const child = join(elsewhere, 'child'); mkdirSync(child, {mode: 0o700});
    const parent = join(state, 'escape'); symlinkSync(elsewhere, parent);
    assert.throws(() => preflightManagedEvidence({...input, evolution_root: join(parent, 'child')}), /managed-evidence.root-outside-private-state/);
  }
});

test('production disabled evidence intake refuses before initializing any owner bytes', {skip: evidenceSkip}, t => {
  const {args, root, state} = setup(t), before = tree(state);
  const out = invoke(args);
  assert.equal(out.status, 2); assert.equal(out.result.ok, false);
  assert.deepEqual(out.result.reason_codes, ['command.definition-not-enabled']);
  assert.deepEqual(tree(state), before); assert.deepEqual(readdirSync(root), []);
  assert.equal(out.result.selection.profile_ref, profile);
});

async function operationalFixture(h, patch = {}) {
  // Loaded only when the optional component is available. Minimum Core startup
  // and tests must not acquire a static dependency on an unselected component.
  const {sealOperationalSelection, operationalRootDigest} = await import(pathToFileURL(join(evolutionRoot, 'src/operational-selection-v1.mjs')).href);
  const {evolutionProtocolDigest, loadCandidateCycleDefinitionRegistry} = await import(pathToFileURL(join(evolutionRoot, 'src/protocol-v1.mjs')).href);
  const {loadInteractionSuppliedEvidenceProfile} = await import(pathToFileURL(join(evolutionRoot, 'src/interaction-coordinator-binding-v1.mjs')).href);
  const definition = loadCandidateCycleDefinitionRegistry().definitions.find(d => d.definition_ref === 'interaction-learning/v1');
  const selectedOwner = preflightManagedEvidence(parseManagedEvidenceArgs(h.args.slice(1)));
  const selection = sealOperationalSelection({schema_version: 'are.evolution-operational-selection/v1',
    owner_digest: selectedOwner.selection.owner_digest, root_digest: operationalRootDigest(h.root),
    cycle_ref: supplied().hypothesis.cycle_id, cycle_definition_ref: definition.definition_ref,
    cycle_definition_digest: definition.definition_digest,
    execution_profile: {profile_ref: profile, profile_digest: evolutionProtocolDigest(loadInteractionSuppliedEvidenceProfile())},
    user_decision: {actor_id: 'user:offline-fixture', actor_kind: 'user', decision_ref: 'fixture:selection'},
    enabled: true, authority_effect: 'none', ...patch});
  const path = join(h.temporary, 'selection.json'); writeFileSync(path, JSON.stringify(selection), {mode: 0o600});
  return {selection, args: [...h.args, '--operational-selection', path]};
}

test('ordinary managed intake accepts explicit owner selection without a construction flag or default change', {skip: evidenceSkip}, async t => {
  const h = setup(t), {args, selection} = await operationalFixture(h);
  const out = invoke(args);
  assert.equal(out.status, 0, JSON.stringify(out)); assert.equal(out.result.ok, true);
  assert.equal(out.result.selection.definition_posture, 'explicit-operational-selection');
  assert.equal(out.result.selection.operational_selection_digest, selection.selection_digest);
  assert.equal(out.result.preparation.plan.operational_selection_digest, selection.selection_digest);
  assert.equal(out.result.preparation.admission, 'not-requested'); assert.equal(out.result.preparation.execution, 'not-started');
  const before = tree(h.root);
  assert.deepEqual(invoke(args), out); assert.deepEqual(tree(h.root), before);
  const observed = observeDurableEvolution({root: h.root});
  assert.equal(observed.evidence_status, 'verified'); assert.equal(observed.supplied_evidence.bindings[0].status, 'prepared');
  const unselected = invoke(h.args); assert.equal(unselected.status, 2);
  assert.deepEqual(unselected.result.reason_codes, ['command.definition-not-enabled']);
  assert.deepEqual(tree(h.root), before);
});

for (const [field, patch, code] of [
  ['owner', {owner_digest: '0'.repeat(64)}, 'managed-evidence.selection.owner-mismatch'],
  ['root', {root_digest: '0'.repeat(64)}, 'managed-evidence.selection.root-mismatch'],
  ['cycle', {cycle_ref: 'cycle:foreign'}, 'managed-evidence.selection.cycle-mismatch'],
]) test(`ordinary managed intake refuses ${field} substitution before owner initialization`, {skip: evidenceSkip}, async t => {
  const h = setup(t), {args} = await operationalFixture(h, patch), before = tree(h.state);
  const out = invoke(args);
  assert.equal(out.status, 2); assert.deepEqual(out.result.reason_codes, [code]);
  assert.deepEqual(tree(h.state), before); assert.deepEqual(readdirSync(h.root), []);
});

test('construction override requires both explicit selection and the integration-test boundary', {skip: evidenceSkip}, t => {
  const {args, state} = setup(t), before = tree(state);
  const out = invoke(args, supplied(), {construction: true});
  assert.equal(out.status, 2); assert.deepEqual(out.result.reason_codes, ['managed-evidence.construction-test-only']);
  assert.deepEqual(tree(state), before);
});

test('owned command prepares actual bound evidence only; identical retry and read observation are byte invariant', {skip: evidenceSkip}, t => {
  const {args, root} = setup(t), opts = {construction: true, testMode: true};
  const out = invoke(args, supplied(), opts);
  assert.equal(out.status, 0, JSON.stringify(out)); assert.equal(out.result.ok, true);
  const p = out.result.preparation;
  assert.equal(p.status, 'binding-prepared'); assert.equal(p.admission, 'not-requested'); assert.equal(p.execution, 'not-started');
  assert.equal(out.result.selection.definition_posture, 'construction-disabled');
  assert.equal(p.source_artifact_refs.length, 5); assert.equal(p.execution_profile.profile_ref, profile);
  const before = tree(root), observation = observeDurableEvolution({root});
  assert.equal(observation.evidence_status, 'verified'); assert.equal(observation.supplied_evidence.bindings[0].binding_ref, p.binding_ref);
  assert.equal(observation.supplied_evidence.bindings[0].status, 'prepared'); assert.equal(observation.cycle_count, 0);
  assert.deepEqual(tree(root), before); assert.deepEqual(invoke(args, supplied(), opts), out); assert.deepEqual(tree(root), before);
  assert.equal(JSON.stringify(out).includes('baseline_digest'), false);
  assert.equal(existsSync(join(root, 'gateway.sock')), false);
});

test('owned evidence input refuses oversized, malformed and non-domain requests without raw diagnostics', {skip: evidenceSkip}, t => {
  const {args} = setup(t), opts = {construction: true, testMode: true};
  for (const [input, code] of [['{"private":"do not echo', 'managed-evidence.input-invalid'], [' '.repeat(1024 * 1024 + 1), 'managed-evidence.input-limit-exceeded'],
    [{...supplied(), raw_private_turn: 'do not echo'}, 'interaction.preparation-input-invalid'],
    [{schema_version: 'are.gateway-improvement-candidate/v1', signal_digest: 'a'.repeat(64)}, 'interaction.preparation-input-invalid']]) {
    const out = invoke(args, input, opts);
    assert.equal(out.status, 2); assert.deepEqual(out.result.reason_codes, [code]);
    assert.equal(JSON.stringify(out).includes('do not echo'), false);
  }
});

test('standalone owned-client package prepares evidence with the bundled owner outside its source checkout', {skip: evidenceSkip}, async t => {
  const {temporary, args, root} = setup(t), output = join(temporary, 'distribution');
  const receipt = materializeStandaloneDistribution(output, {include: ['evolution-runtime', 'are-mcp-server'], development: true});
  assert.equal(receipt.selection.includes('evolution-runtime'), true);
  const product = resolve(output, 'cyberAlchemy-v2/implementation/agent-reasoning-engine');
  const entry = join(product, 'bin/are.mjs');
  const out = invoke(['managed-session', ...args], supplied(), {entry, construction: true, testMode: true});
  assert.equal(out.status, 0, JSON.stringify(out)); assert.equal(out.result.preparation.status, 'binding-prepared');
  assert.equal(observeDurableEvolution({root}).supplied_evidence.bindings[0].status, 'prepared');
  assert.equal(existsSync(join(output, 'domainspec-core')), false);
  const operational = setup(t), selected = await operationalFixture(operational);
  const selectedOut = invoke(['managed-session', ...selected.args], supplied(), {entry});
  assert.equal(selectedOut.status, 0, JSON.stringify(selectedOut));
  assert.equal(selectedOut.result.selection.definition_posture, 'explicit-operational-selection');
  assert.equal(selectedOut.result.preparation.plan.operational_selection_digest, selected.selection.selection_digest);
  assert.equal(observeDurableEvolution({root: operational.root}).supplied_evidence.bindings[0].status, 'prepared');
  const before = tree(root);
  assert.deepEqual(invoke(['managed-session', ...args], supplied(), {entry, construction: true, testMode: true}), out);
  assert.deepEqual(tree(root), before);
  const hash = out.result.preparation.source_artifact_refs[0].slice(7);
  if (existsSync(join(root, 'evolution-ledger.sqlite'))) {
    const db = new DatabaseSync(join(root, 'evolution-ledger.sqlite'));
    try {
      const change = db.prepare('UPDATE ledger_entries SET content=? WHERE entry_key=?').run(Buffer.from('corrupt supplied source'),
        `objects/sha256/${hash.slice(0, 2)}/${hash.slice(2)}`);
      assert.equal(change.changes, 1); // Corrupt the actual owning row, not a parallel file.
    } finally {db.close();}
  } else writeFileSync(join(root, 'objects', 'sha256', hash.slice(0, 2), hash.slice(2)), 'corrupt supplied source');
  const corrupt = tree(root);
  const refusal = invoke(['managed-session', ...args], supplied(), {entry, construction: true, testMode: true});
  assert.equal(refusal.status, 2); assert.deepEqual(refusal.result.reason_codes, ['interaction.preparation-owner-unavailable']);
  assert.deepEqual(tree(root), corrupt); // Read/refusal is not a repair or rollback.
});

test('minimum Core keeps Evolution execution optional and refuses missing runtime without ledger writes', t => {
  const {temporary, args, state} = setup(t), output = join(temporary, 'minimum-core');
  const before = tree(state);
  materializeStandaloneDistribution(output);
  const product = resolve(output, 'cyberAlchemy-v2/implementation/agent-reasoning-engine');
  assert.equal(existsSync(join(product, 'packages/evolution-runtime')), false);
  assert.equal(existsSync(join(product, 'packages/evolution-runtime/bin/coordinate.mjs')), false);
  assert.equal(existsSync(join(product, 'packages/evolution-runtime/index.mjs')), false);
  const input = Object.fromEntries(['baseline', 'hypothesis', 'offline_screen', 'run_manifest', 'verdicts', 'decision_ref'].map(key => [key, null]));
  const out = invoke(['managed-session', ...args], input, {entry: join(product, 'bin/are.mjs')});
  assert.equal(out.status, 2); assert.deepEqual(out.result.reason_codes, ['managed-evidence.runtime-not-packaged']);
  assert.deepEqual(tree(state), before);
});

test('bounded evidence stream preserves split UTF-8 bytes and accepts exactly 1MiB', async () => {
  const input = new PassThrough(), expected = Buffer.from('ação 🧪');
  const read = readManagedEvidenceInput(input);
  for (const byte of expected) input.write(Buffer.from([byte]));
  input.end(); assert.deepEqual(await read, expected);
  const boundary = new PassThrough(), bytes = Buffer.alloc(1024 * 1024, 32);
  const complete = readManagedEvidenceInput(boundary); boundary.end(bytes);
  assert.deepEqual(await complete, bytes);
  for (const event of ['data', 'end', 'error', 'close']) assert.equal(input.listenerCount(event), 0);
});

test('evidence stream refuses an oversized cumulative body immediately without waiting for EOF', async () => {
  const input = new PassThrough(), read = readManagedEvidenceInput(input);
  const refusal = assert.rejects(read, /managed-evidence.input-limit-exceeded/);
  input.write(Buffer.alloc(1024 * 1024)); input.write(Buffer.from('x'));
  await refusal; assert.equal(input.destroyed, true);
});

test('open or slowly dripping evidence has one cumulative deadline and releases its pipe', async () => {
  for (const drip of [false, true]) {
    const input = new PassThrough(), read = readManagedEvidenceInput(input, {timeout_ms: 40});
    const refusal = assert.rejects(read, /managed-evidence.input-timeout/);
    const timer = drip ? setInterval(() => input.write(' '), 5) : null;
    try {await refusal;} finally {clearInterval(timer);}
    assert.equal(input.destroyed, true);
    for (const event of ['data', 'end', 'error', 'close']) assert.equal(input.listenerCount(event), 0);
  }
});

test('interrupted evidence refuses instead of interpreting a partial prefix or leaking source errors', async () => {
  for (const withError of [false, true]) {
    const input = new PassThrough(), read = readManagedEvidenceInput(input);
    const refusal = assert.rejects(read, error => error.message === 'managed-evidence.input-interrupted');
    input.write('{"private":"not a full request');
    input.destroy(withError ? Error('private source error') : undefined);
    await refusal;
  }
  const closed = new PassThrough(); closed.destroy();
  await assert.rejects(readManagedEvidenceInput(closed), /managed-evidence.input-interrupted/);
});

test('test deadline can only tighten the production bound, never disable or expand it', async () => {
  for (const timeout_ms of [0, -1, 30_001, NaN, Infinity, '10']) {
    const input = new PassThrough();
    await assert.rejects(readManagedEvidenceInput(input, {timeout_ms}), /managed-evidence.input-deadline-invalid/);
    assert.equal(input.listenerCount('data'), 0); input.destroy();
  }
});

test('lost operator result does not remove committed evidence; explicit fresh resupply deduplicates', {skip: evidenceSkip}, t => {
  const {args, root} = setup(t), input = supplied();
  const lost = spawnSync(process.execPath, [managed, ...args, '--construction-disabled-definitions'], {
    input: JSON.stringify(input), stdio: ['pipe', 'ignore', 'pipe'], encoding: 'utf8', timeout: 30_000,
    env: {...process.env, ARE_INTEGRATION_TEST_MODE: '1'}, windowsHide: true,
  });
  assert.equal(lost.status, 0, lost.stderr); assert.equal(lost.signal, null);
  assert.equal(lost.stdout, null); // Actual child response was not delivered to the caller.
  const before = tree(root), observation = observeDurableEvolution({root});
  assert.equal(observation.supplied_evidence.bindings[0].status, 'prepared');
  assert.equal(observation.cycle_count, 0); assert.deepEqual(tree(root), before);
  const retry = invoke(args, input, {construction: true, testMode: true});
  assert.equal(retry.status, 0); assert.equal(retry.result.preparation.binding_ref, observation.supplied_evidence.bindings[0].binding_ref);
  assert.deepEqual(tree(root), before);
});

test('real operator process times out an unfinished pipe before any owner writes or delegation', {timeout: 40_000}, async t => {
  const {args, root, state} = setup(t), before = tree(state);
  const child = spawn(process.execPath, [managed, ...args], {stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true});
  t.after(() => {if (child.exitCode === null && child.signalCode === null) child.kill();});
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => {stdout += chunk;}); child.stderr.on('data', chunk => {stderr += chunk;});
  child.stdin.on('error', () => {});
  const closed = once(child, 'close');
  child.stdin.write('{"private":"unfinished intake');
  const [status, signal] = await closed;
  assert.equal(signal, null); assert.equal(status, 2, stderr);
  const result = JSON.parse(stdout);
  assert.deepEqual(result.reason_codes, ['managed-evidence.input-timeout']);
  assert.equal(result.preparation, null); assert.equal(result.authority_effect, 'none');
  assert.equal(stdout.includes('unfinished intake'), false); assert.equal(stderr, '');
  assert.deepEqual(tree(state), before); assert.deepEqual(readdirSync(root), []);
});
