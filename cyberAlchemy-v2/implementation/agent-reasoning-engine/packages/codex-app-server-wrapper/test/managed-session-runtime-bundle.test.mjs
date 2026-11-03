import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {managedGatewayProfileArgs, parseManagedSessionArgs, preflightManagedSession,
  runManagedSession, verifyManagedGatewayProfileReadiness, managedGatewayProviderArgs} from '../bin/are-managed-session.mjs';
import {compileRepositoryRuntimeBundle, computeRepositoryRuntimeBundleDigest, loadVerifiedRepositoryRuntimeBundle}
  from '../src/repository-runtime-bundle.mjs';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const defaultPath = join(packageRoot, 'profiles/repository-runtime-v1.json');
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const defaultDigest = sha(defaultPath);

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'are-managed-bundle219-'));
  t.after(() => {assert.equal(sha(defaultPath), defaultDigest); rmSync(root, {recursive: true, force: true});});
  const workspace = join(root, 'workspace');
  const state = join(root, 'private-state');
  const distribution = join(root, 'distribution');
  for (const path of [workspace, state, distribution]) mkdirSync(path, {mode: 0o700});
  const compiled = compileRepositoryRuntimeBundle({
    profile_path: join(packageRoot, 'profiles/repository-codex-0162-alpha17.candidate.json'),
    policy_bundle_path: join(packageRoot, '../request-decision-router/profiles/cyberalchemy-route-pack-v1.json'),
    repository_root: resolve(packageRoot, '../../../../..'), bundle_id: 'managed-portable-source-test219'});
  assert.equal(compiled.ok, true, JSON.stringify(compiled.reason_codes));
  const path = join(distribution, 'runtime.json');
  writeFileSync(path, JSON.stringify(compiled.value));
  const args = ['--repository-root', workspace, '--codex-command', process.execPath,
    '--state-dir', state, '--runtime-bundle', path];
  return {root, workspace, state, distribution, path, args, compiled: compiled.value,
    input: parseManagedSessionArgs(args)};
}

// Deliberately selected source fixtures, not a promoted successor profile.
function selectFixtureFeatures(f, patch) {
  const bundle = structuredClone(f.compiled);
  Object.assign(bundle.runtime_profile, patch);
  bundle.bundle_digest = computeRepositoryRuntimeBundleDigest(bundle);
  writeFileSync(f.path, JSON.stringify(bundle));
}

function selectFixturePlan(f) {
  const ref = 'plan.md';
  writeFileSync(join(f.workspace, ref), 'Explicit fixture plan, not release authority.');
  const digest = sha(join(f.workspace, ref));
  const path = join(f.root, 'selected-plan.json');
  writeFileSync(path, JSON.stringify({schema_version: 'are.gateway-plan-selection/v1',
    parent_plan_ref: ref, parent_plan_digest: digest, active_slice_id: 'fixture-feature',
    source_refs: [{source_ref: ref, source_digest: digest}],
    feature_obligations: [{obligation_id: 'fixture-feature', summary: 'Retain this fixture feature', status: 'active'}],
    unresolved_decisions: []}));
  return path;
}

function selectFixtureProviders(f, seed = 'none') {
  const path = join(f.state, 'provider-selection.json');
  writeFileSync(path, JSON.stringify({schema_version: 'are.gateway-provider-endpoint-selection/v1',
    backend_agent: 'codex', socket_path: process.platform === 'win32'
      ? `\\\\.\\pipe\\are-provider-preflight-${process.pid}` : join(f.state, 'provider.sock'),
    bindings: [{consumer_id: 'codex:human-chat', lane: 'interaction-bound',
      providers: ['semantic_input_provider'], requirement_seed: seed}],
    limits: {timeout_ms: 1000, max_frame_bytes: 8192, max_in_flight: 1}}), {mode: 0o600});
  return {provider_endpoint_selection: path, provider_endpoint_selection_sha256: sha(path)};
}

test('managed provider selection is pinned, explicit, portable and passed to the actual gateway argument seam', t => {
  const f = fixture(t), selected = selectFixtureProviders(f);
  const args = [...f.args, '--provider-endpoint-selection', selected.provider_endpoint_selection,
    '--provider-endpoint-selection-sha256', selected.provider_endpoint_selection_sha256];
  const config = preflightManagedSession(parseManagedSessionArgs(args));
  assert.deepEqual(managedGatewayProviderArgs(config), args.slice(-4));
  assert.equal(config.providerSelection.value.bindings[0].providers[0], 'semantic_input_provider');
  assert.equal(Object.hasOwn(config, 'providerToken'), false);
  assert.throws(() => preflightManagedSession({...f.input, ...selected, provider_endpoint_selection_sha256: '0'.repeat(64)}),
    /gateway.provider-selection-pin-mismatch/);
  assert.throws(() => preflightManagedSession({...f.input, provider_endpoint_selection: selected.provider_endpoint_selection}),
    /managed-session.provider-selection-requires-pinned-bundle/);
});

test('managed local requirement seeding requires an explicit compatible selected plan', t => {
  const f = fixture(t), selected = selectFixtureProviders(f, 'selected-plan-obligations');
  assert.throws(() => preflightManagedSession({...f.input, ...selected}), /managed-session.provider-selected-plan-required/);
  const plan = selectFixturePlan(f);
  const config = preflightManagedSession({...f.input, ...selected, plan_selection: plan});
  assert.equal(config.planSelection.readiness.obligation_count, 1);
});

test('missing provider credential refuses before any native backend or model-wire launch', async t => {
  const f = fixture(t), selected = selectFixtureProviders(f);
  const before = process.env.ARE_GATEWAY_PROVIDER_TOKEN;
  delete process.env.ARE_GATEWAY_PROVIDER_TOKEN;
  try {await assert.rejects(runManagedSession({...f.input, ...selected}), /managed-session.provider-token-invalid/);}
  finally {if (before !== undefined) process.env.ARE_GATEWAY_PROVIDER_TOKEN = before;}
});

test('portable feature preflight refuses a signal log while bundled Evolution signals are disabled', t => {
  const f = fixture(t);
  assert.throws(() => preflightManagedSession({...f.input,
    evolution_signal_log: join(f.state, 'signals.jsonl')}), /managed-session.evolution-signals-disabled/);
  assert.deepEqual(readdirSync(f.state), []);
});

test('portable feature preflight requires an explicit signal log for an enabled signal profile', t => {
  const f = fixture(t);
  selectFixtureFeatures(f, {evolution_signals: {enabled: true, trigger: 'turn/completed'}});
  assert.throws(() => preflightManagedSession(f.input), /managed-session.evolution-signal-log-required/);
  assert.deepEqual(readdirSync(f.state), []);
});

for (const [name, objective] of [['disabled objectives', {enabled: false, requirement_tracking: true}],
  ['disabled requirement tracking', {enabled: true, requirement_tracking: false}]]) {
  test(`portable feature preflight refuses a selected plan with ${name}`, t => {
    const f = fixture(t), plan = selectFixturePlan(f);
    selectFixtureFeatures(f, {objective_resolution: objective});
    assert.throws(() => preflightManagedSession({...f.input, plan_selection: plan}),
      /managed-session.plan-requirement-tracking-required/);
    assert.deepEqual(readdirSync(f.state), []);
  });
}

test('portable feature preflight refuses an explicit continuity requirement on disabled objectives', t => {
  const f = fixture(t);
  selectFixtureFeatures(f, {objective_resolution: {enabled: false, requirement_tracking: false}});
  assert.throws(() => preflightManagedSession({...f.input, require_objective_continuity: true}),
    /managed-session.objective-continuity-not-configured/);
  assert.deepEqual(readdirSync(f.state), []);
});

test('portable feature preflight accepts compatible explicit plan, Observe and signal selections without activation', t => {
  const f = fixture(t), plan = selectFixturePlan(f), signal = join(f.state, 'signals.jsonl');
  selectFixtureFeatures(f, {evolution_signals: {enabled: true, trigger: 'turn/completed'}});
  const selected = preflightManagedSession({...f.input, plan_selection: plan,
    require_objective_continuity: true, learning_mode: 'observe', evolution_signal_log: signal});
  assert.equal(selected.planSelection.readiness.status, 'configured');
  assert.equal(selected.planSelection.readiness.obligation_count, 1);
  assert.equal(selected.learningSelection.mode, 'observe');
  assert.equal(selected.learningSelection.lesson_application_enabled, false);
  assert.equal(selected.evolutionSignalLog, signal);
  assert.equal(selected.companionEvolutionRoot, null, 'signal capture does not select a supplied-evidence owner');
  assert.deepEqual(readdirSync(f.state), []);
  assert.deepEqual(readdirSync(f.workspace), ['plan.md']);
});

test('production managed launcher refuses incompatible portable features before backend or client startup', async t => {
  const f = fixture(t), output = [];
  await assert.rejects(runManagedSession({...f.input, evolution_signal_log: join(f.state, 'signals.jsonl')},
    {write: bytes => output.push(bytes)}), /managed-session.evolution-signals-disabled/);
  selectFixtureFeatures(f, {objective_resolution: {enabled: false, requirement_tracking: false}});
  await assert.rejects(runManagedSession({...f.input, require_objective_continuity: true},
    {write: bytes => output.push(bytes)}), /managed-session.objective-continuity-not-configured/);
  assert.deepEqual(output, []);
  assert.deepEqual(readdirSync(f.state), []);
});

test('managed portable source requires exactly one explicit source, never an implicit successor default', t => {
  const f = fixture(t);
  assert.equal(f.input.config, undefined);
  assert.equal(f.input.runtime_bundle, f.path);
  assert.throws(() => parseManagedSessionArgs(f.args.slice(0, -2)), /profile-source-exclusive-required/);
  assert.throws(() => parseManagedSessionArgs([...f.args, '--config', f.path]), /profile-source-exclusive-required/);
  assert.throws(() => parseManagedSessionArgs([...f.args, '--runtime-bundle', f.path]), /argument-invalid/);
  assert.throws(() => preflightManagedSession({...f.input, config: f.path}), /profile-source-exclusive-required/);
  assert.throws(() => preflightManagedSession({...f.input, runtime_bundle: 'runtime.json'}), /runtime_bundle-absolute-required/);
});

test('verified portable preflight works with an empty unrelated workspace and relocates all durable paths', t => {
  const f = fixture(t);
  const selected = preflightManagedSession({...f.input, learning_mode: 'observe', companion_command: process.execPath});
  assert.equal(selected.config, null);
  assert.equal(selected.runtimeBundleDigest, f.compiled.bundle_digest);
  assert.equal(selected.learningSelection.mode, 'observe');
  assert.equal(selected.learningSelection.lesson_application_enabled, false);
  assert.equal(selected.companionCommand, process.execPath);
  assert.deepEqual(readdirSync(f.workspace), []);
  assert.deepEqual(readdirSync(f.state), [], 'preflight must not create a writer, home or session');
  const loaded = loadVerifiedRepositoryRuntimeBundle(selected.runtimeBundle,
    {runtime_root: selected.stateDir, runtime_subdirectory: '.'});
  assert.ok(loaded.value.gateway.session_store.path.startsWith(f.state + '/'));
  assert.ok(loaded.value.gateway.reasoning_state.directory.startsWith(f.state + '/'));
  assert.equal(loaded.value.protocol_binding.observed_codex_version, 'codex-cli 0.162.0-alpha.17.2');
  const args = managedGatewayProfileArgs(selected);
  assert.ok(args.includes('--runtime-bundle'));
  assert.ok(args.includes('--managed-runtime-bundle-digest'));
  assert.ok(args.includes(f.compiled.bundle_digest));
  assert.ok(args.includes('--managed-runtime-root'));
  assert.equal(args.includes('--development-live'), false);
  assert.equal(args.includes('--config'), false);
  const off = preflightManagedSession({...f.input, learning_mode: 'off'});
  assert.equal(off.learningSelection.mode, 'off');
});

test('portable preflight refuses corrupt or raw profiles without a live source fallback', t => {
  const f = fixture(t);
  writeFileSync(f.path, JSON.stringify({...f.compiled, bundle_digest: '0'.repeat(64)}));
  assert.throws(() => preflightManagedSession(f.input), /runtime-bundle-unverified:.*digest-mismatch/);
  writeFileSync(f.path, readFileSync(join(packageRoot, 'profiles/repository-codex-0162-alpha17.candidate.json')));
  assert.throws(() => preflightManagedSession(f.input), /runtime-bundle-unverified/);
  assert.deepEqual(readdirSync(f.state), []);
});

test('portable preflight refuses symlink bundles and state inside the immutable distribution', t => {
  const f = fixture(t);
  const inside = join(f.distribution, 'state');
  mkdirSync(inside, {mode: 0o700});
  assert.throws(() => preflightManagedSession({...f.input, state_dir: inside}), /state-inside-bundle-distribution/);
  if (process.platform !== 'win32') {
    const link = join(f.distribution, 'linked.json');
    symlinkSync(f.path, link);
    assert.throws(() => preflightManagedSession({...f.input, runtime_bundle: link}), /runtime-bundle-file-invalid/);
  }
});

test('portable source readiness rejects drift before client or Companion startup', t => {
  const selected = preflightManagedSession(fixture(t).input);
  const ready = {profile_source_mode: 'product-bundle', runtime_bundle_digest: selected.runtimeBundleDigest,
    observed_backend_version: selected.expectedCodexVersion};
  assert.doesNotThrow(() => verifyManagedGatewayProfileReadiness(selected, ready));
  for (const bad of [{}, {...ready, profile_source_mode: 'development-live'},
    {...ready, runtime_bundle_digest: 'f'.repeat(64)}, {...ready, runtime_bundle_digest: null}]) {
    assert.throws(() => verifyManagedGatewayProfileReadiness(selected, bad), /profile-source-binding-mismatch/);
  }
});

test('actual restricted local lifecycle selects the successor guard before any native startup', async t => {
  const f=fixture(t),home=join(f.state,'codex-home');mkdirSync(home,{mode:0o700});
  writeFileSync(join(home,'config.toml'),'web_search = "disabled"\n',{mode:0o600});
  const input=parseManagedSessionArgs(['--repository-root',resolve(packageRoot,'../../../../..'),
    '--cwd',resolve(packageRoot,'../../../..'),'--codex-command',process.execPath,'--state-dir',f.state,
    '--config',join(packageRoot,'profiles/repository-codex-0162-alpha17.candidate.json'),
    '--require-restricted-host-profile','--codex-home',home]);
  await assert.rejects(runManagedSession(input,{write(){assert.fail('a substituted executable cannot become ready');}}),
    /host\.successor-binary-digest-drift/);
  assert.equal(readdirSync(f.state).includes('gateway.sock'),false);
  assert.equal(readdirSync(f.state).includes('sessions.jsonl'),false);
});

test('legacy live source selection remains explicit and uses the original argument contract', t => {
  const f = fixture(t);
  const live = join(f.root, 'live.json');
  writeFileSync(live, '{}');
  const selected = preflightManagedSession(parseManagedSessionArgs([...f.args.slice(0, -2), '--config', live]));
  assert.equal(selected.runtimeBundle, null);
  assert.equal(selected.runtimeBundleDigest, null);
  assert.deepEqual(managedGatewayProfileArgs(selected),
    ['--development-live', '--config', live, '--repository-root', f.workspace]);
  assert.doesNotThrow(() => verifyManagedGatewayProfileReadiness(selected,
    {profile_source_mode: 'development-live', runtime_bundle_digest: null}));
});

test('successor model-wire preflight retains explicit candidate version for the fixed executable guard', t => {
  const f = fixture(t);
  const home = join(f.state, 'codex-home');
  mkdirSync(home, {mode: 0o700});
  writeFileSync(join(home, 'config.toml'), '', {mode: 0o600});
  const selected = preflightManagedSession({...f.input, require_restricted_host_profile: true,
    codex_home: home, model_wire_upstream: 'http://127.0.0.1:9/v1/responses', model_wire_provider_id: 'fixture'}),
    expected = 'codex-cli 0.162.0-alpha.17.2';
  assert.equal(selected.expectedCodexVersion, expected);
  assert.equal(selected.modelWireProviderId, 'fixture');
});

// Only Node runs, never Codex/DSH. Invalid backend is deliberate: accepted
// bundle arguments reach source verification, then stop before host inspection,
// listeners, stores, wrapper/client creation, credentials or provider requests.
async function probeGateway(args, {managed = false, ipc = true} = {}) {
  return new Promise((done, reject) => {
    const env = {PATH: process.env.PATH ?? '', ...(managed
      ? {ARE_MANAGED_IPC_REQUIRED: 'bound-by-managed-launcher/v1'} : {})};
    const child = spawn(process.execPath, [join(packageRoot, 'bin/are-codex-gateway.mjs'), ...args],
      {env, stdio: ['ignore', 'pipe', 'pipe', ...(ipc ? ['ipc'] : [])]});
    let stderr = '';
    child.stdout.resume();
    child.stderr.on('data', chunk => {stderr += chunk.toString();});
    const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
    child.once('error', error => {clearTimeout(timer); reject(error);});
    child.once('close', (code, signal) => {clearTimeout(timer); done({code, signal, stderr});});
  });
}

test('production gateway admits portable observation and Observe only through the bound managed IPC path', async t => {
  const f = fixture(t);
  const selected = preflightManagedSession(f.input);
  const base = [...managedGatewayProfileArgs(selected), '--listen', join(f.state, 'gateway.sock'),
    '--backend-agent', 'invalid-no-native-probe'];
  for (const observer of [['--development-observation-socket', join(f.state, 'observe.sock')],
    ['--development-observation-tcp-port', '44119']]) {
    const args = [...base, ...observer, '--managed-learning-mode', 'observe', '--managed-learning-owner-dir', f.state];
    const accepted = await probeGateway(args, {managed: true});
    assert.equal(accepted.code, 8, accepted.stderr);
    assert.match(accepted.stderr, /gateway.backend-agent-unsupported/);
    for (const opts of [{}, {managed: true, ipc: false}]) {
      const refused = await probeGateway(args, opts);
      assert.equal(refused.code, 2, refused.stderr);
    }
  }
  assert.deepEqual(readdirSync(f.state), []);
});

test('production gateway refuses a changed bundle identity and contradictory source flags before backend inspection', async t => {
  const f = fixture(t);
  const base = [...managedGatewayProfileArgs(preflightManagedSession(f.input)), '--listen', join(f.state, 'gateway.sock'),
    '--backend-agent', 'invalid-no-native-probe'];
  const drift = base.map(value => value === f.compiled.bundle_digest ? 'f'.repeat(64) : value);
  const refused = await probeGateway(drift, {managed: true});
  assert.equal(refused.code, 3, refused.stderr);
  assert.match(refused.stderr, /gateway.managed-runtime-bundle-digest-mismatch/);
  for (const more of [['--config', f.path], ['--development-live', '--config', f.path],
    ['--managed-runtime-root', f.state]]) {
    const invalid = await probeGateway([...base, ...more], {managed: true});
    assert.equal(invalid.code, 2, invalid.stderr);
  }
  writeFileSync(f.path, '{}');
  const malformed = await probeGateway(base, {managed: true});
  assert.equal(malformed.code, 3, malformed.stderr);
  assert.match(malformed.stderr, /gateway.profile-source-invalid/);
  assert.doesNotMatch(malformed.stderr, /CanonicalJsonError|at file:/);
  assert.deepEqual(readdirSync(f.state), []);
});
