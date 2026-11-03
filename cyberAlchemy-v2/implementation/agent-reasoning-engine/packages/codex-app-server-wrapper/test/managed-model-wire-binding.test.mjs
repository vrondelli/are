import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createManagedModelWireLaunchBinding as createBinding, managedModelWirePrefixArgs as argsFor,
  validateManagedModelWireLaunchBinding as validate, verifyManagedModelWirePrefixArgs as verifyPrefix}
  from '../src/managed-model-wire-binding.mjs';
import {verifyInstalledSuccessorExecutable} from '../src/installed-successor-executable.mjs';
import {INSTALLED_SUCCESSOR_VERSION as VERSION} from '../src/installed-successor-binding.mjs';
import {spawnCodexBackend} from '../src/backend.mjs';
import {createPersistentGateway} from '../src/gateway.mjs';
import {verifyHostMethodCatalog} from '../src/host-catalog-verification.mjs';
import {restrictedHostConfigDigest, verifyRestrictedHostProfile} from '../src/restricted-host-profile.mjs';

const binding = createBinding({provider_id: 'are_fixture', base_url: 'http://127.0.0.1:55431/v1'});
const prefix = argsFor(binding);
const packageRoot = new URL('../', import.meta.url).pathname;
const measured = JSON.parse(readFileSync(join(packageRoot,
  'evidence/installed-codex-0162-alpha17-successor.candidate.json'))).binary.path;
const scratch = t => {
  const root = mkdtempSync(join(tmpdir(), 'are-model-wire-binding220-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  return root;
};

test('model-wire binding is fixed unsigned data for two exact generated overrides, never a token or launch', () => {
  assert.equal(validate(binding).binding_digest, binding.binding_digest);
  assert.equal(binding.authority_effect, 'none');
  assert.ok(Object.isFrozen(binding));
  assert.deepEqual(prefix, ['-c', 'model_providers.are_fixture.base_url="http://127.0.0.1:55431/v1"',
    '-c', 'model_providers.are_fixture.env_http_headers={"X-ARE-Guard-Token"="ARE_MODEL_WIRE_CLIENT_TOKEN"}']);
  assert.equal(verifyPrefix(prefix, binding).binding_digest, binding.binding_digest);
});

test('model-wire binding rejects alternate schemes/hosts/paths/ports/credentials/queries and provider injection', () => {
  for (const base_url of ['https://127.0.0.1:55431/v1', 'http://localhost:55431/v1',
    'http://127.0.0.2:55431/v1', 'http://[::1]:55431/v1', 'http://127.0.0.1:0/v1',
    'http://127.0.0.1:65536/v1', 'http://127.0.0.1:055431/v1', 'http://127.0.0.1:55431/v1/',
    'http://127.0.0.1:55431/v1?key=x', 'http://u:p@127.0.0.1:55431/v1',
    'http://127.0.0.1:55431/v1#fragment', 'http://127.0.0.1:55431/%76%31']) {
    assert.throws(() => createBinding({provider_id: 'are_fixture', base_url}), /loopback-url-required/);
  }
  for (const provider_id of ['a.b', 'a"', 'a=b', 'a b', '1a', '', 'a'.repeat(65)])
    assert.throws(() => createBinding({provider_id, base_url: binding.base_url}), /provider-invalid/);
});

test('binding rejects unreviewed fields, changed authority/header/identity and any extra or substituted argv', () => {
  for (const bad of [null, {...binding, extra: true}, {...binding, authority_effect: 'approved'},
    {...binding, env_header_var: 'OPENAI_API_KEY'}, {...binding, binding_digest: '0'.repeat(64)},
    {...binding, base_url: 'http://127.0.0.1:55432/v1'}])
    assert.throws(() => validate(bad), /managed-model-wire\./);
  for (const args of [null, [], prefix.slice(1), [...prefix, '-c', 'features.shell_tool=true'],
    ['shim', ...prefix], [...prefix.slice(0, 2), '--config', prefix[3]],
    prefix.map(arg => arg.replace('55431', '55432')), prefix.map(arg => arg.replace('are_fixture', 'other')),
    prefix.map(arg => arg.replace('ARE_MODEL_WIRE_CLIENT_TOKEN', 'OPENAI_API_KEY'))])
    assert.throws(() => verifyPrefix(args, binding), /prefix-binding-mismatch/);
});

test('fixed executable guard still refuses arbitrary wrappers and alternate app-server arguments', () => {
  assert.equal(verifyInstalledSuccessorExecutable({expected_codex_version: 'codex-cli 0.162.0-alpha.2',
    command_prefix_args: prefix, managed_model_wire_binding: binding}), null);
  assert.throws(() => verifyInstalledSuccessorExecutable({expected_codex_version: 'codex-cli 0.162.0-alpha.2',
    command_prefix_args: [...prefix, 'shim'], managed_model_wire_binding: binding}), /prefix-binding-mismatch/);
  assert.throws(() => verifyInstalledSuccessorExecutable({expected_codex_version: VERSION,
    command: '/absent', command_prefix_args: prefix}), /direct-executable-required/);
  assert.throws(() => verifyInstalledSuccessorExecutable({expected_codex_version: VERSION,
    command: '/absent', command_prefix_args: [...prefix, 'shim'], managed_model_wire_binding: binding}),
  /prefix-binding-mismatch/);
  assert.throws(() => verifyInstalledSuccessorExecutable({expected_codex_version: VERSION,
    command: '/absent', command_prefix_args: prefix, managed_model_wire_binding: binding,
    command_app_server_args: ['-c', 'features.shell_tool=true']}), /direct-executable-required/);
});

test('accepted binding never bypasses executable hash in backend, catalog or restricted native preflight', async t => {
  const root = scratch(t), command = join(root, 'wrong-binary');
  writeFileSync(command, 'not a native executable');
  let spawns = 0;
  const backend = {command, expected_codex_version: VERSION, command_prefix_args: prefix,
    managed_model_wire_binding: binding};
  assert.throws(() => spawnCodexBackend(backend, () => {spawns++;}), /digest-drift/);
  const result = verifyHostMethodCatalog({command, expected_version: VERSION,
    prefix_args: prefix, managed_model_wire_binding: binding});
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'host.successor-binary-digest-drift');
  assert.equal(result.observed_codex_version, null);
  await assert.rejects(() => verifyRestrictedHostProfile({codexCommand: command, expectedCodexVersion: VERSION,
    codexPrefixArgs: prefix, managedModelWireBinding: binding, expectedModelWire: {
      provider_id: binding.provider_id, base_url: binding.base_url, env_header_var: binding.env_header_var}}), /digest-drift/);
  await assert.rejects(() => verifyRestrictedHostProfile({codexCommand: command, expectedCodexVersion: VERSION,
    codexPrefixArgs: prefix, managedModelWireBinding: binding, expectedModelWire: null}), /preflight-binding-mismatch/);
  assert.equal(spawns, 0);
  assert.deepEqual(readdirSync(root), ['wrong-binary']);
});

test('gateway requires both guard expectation and restricted configuration before bound successor construction', async t => {
  const root = scratch(t), home = join(root, 'codex-home'); mkdirSync(home, {mode: 0o700});
  writeFileSync(join(home, 'config.toml'), 'web_search="disabled"\n', {mode: 0o600});
  const config = {codex_home: home, sha256: restrictedHostConfigDigest(home)};
  const options = {listen_path: join(root, 'gateway.sock'), expected_codex_version: VERSION,
    backend: {command: measured, command_prefix_args: prefix, managed_model_wire_binding: binding},
    wrapper_factory: () => {throw new Error('Must not construct a wrapper');}};
  for (const delta of [{}, {managed_model_wire_guard_expected: true}, {require_restricted_mcp_catalog: true,
    restricted_host_config: config}]) {
    assert.throws(() => createPersistentGateway({...options, ...delta}), /binding-requires-guarded-restricted-host/);
  }
  const gateway = createPersistentGateway({...options, managed_model_wire_guard_expected: true,
    require_restricted_mcp_catalog: true, restricted_host_config: config});
  try {assert.equal(gateway.observeAdapters().host_method_policy.codex_version, VERSION);}
  finally {await gateway.close();}
  assert.deepEqual(readdirSync(root), ['codex-home']);
});

// Real measured bytes are hashed; spawn is a recorder only, twice, to exercise
// repeated production launch checks. No native process or model request runs.
test('production spawn recorder receives only measured executable and exact bound launch args on every invocation', () => {
  const options = {command: measured, expected_codex_version: VERSION, command_prefix_args: prefix,
    managed_model_wire_binding: binding};
  let spawns = 0;
  const recorder = (command, args) => {
    spawns++; assert.equal(command, measured);
    assert.deepEqual(args, [...prefix, 'app-server', '--listen', 'stdio://']); return {recorded: true};
  };
  for (let i = 0; i < 2; i++) assert.equal(spawnCodexBackend(options, recorder).recorded, true);
  assert.throws(() => spawnCodexBackend({...options, command_prefix_args: [...prefix, '-c', 'notify=["bad"]']}, recorder),
    /prefix-binding-mismatch/);
  assert.equal(spawns, 2);
});

async function probe(args, {managed = true, ipc = true, token = true} = {}) {
  return new Promise((done, reject) => {
    const child = spawn(process.execPath, [join(packageRoot, 'bin/are-codex-gateway.mjs'), ...args],
      {env: {PATH: process.env.PATH ?? '', CODEX_HOME: '/unused-node-only-fixture',
        ...(managed ? {ARE_MANAGED_IPC_REQUIRED: 'bound-by-managed-launcher/v1'} : {}),
        ...(token ? {ARE_MODEL_WIRE_CLIENT_TOKEN: 'node-only-nonsecret-fixture-token-000000'} : {})},
      stdio: ['ignore', 'pipe', 'pipe', ...(ipc ? ['ipc'] : [])]});
    let stderr = ''; child.stdout.resume(); child.stderr.on('data', x => {stderr += x;});
    const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
    child.once('error', err => {clearTimeout(timer); reject(err);});
    child.once('close', (code, signal) => {clearTimeout(timer); done({code, signal, stderr});});
  });
}

test('production CLI accepts the exact managed binding and refuses unbound/remote/extra overrides before native inspection', async t => {
  const root = scratch(t);
  const args = ['--listen', join(root, 'gateway.sock'), '--backend-agent', 'invalid-no-native-probe',
    '--managed-model-wire-guard-expected', '--require-restricted-mcp-catalog',
    '--restricted-host-config-sha256', 'a'.repeat(64),
    '--managed-model-wire-provider-id', binding.provider_id, '--managed-model-wire-base-url', binding.base_url,
    ...prefix.flatMap(x => ['--codex-prefix-arg', x])];
  const ok = await probe(args);
  assert.equal(ok.code, 8, ok.stderr);
  assert.match(ok.stderr, /backend-agent-unsupported/);
  for (const opts of [{managed: false}, {ipc: false}, {token: false}]) {
    const result = await probe(args, opts); assert.equal(result.code, 2, result.stderr);
  }
  for (const bad of [args.map(x => x === binding.base_url ? 'https://api.example.invalid/v1' : x),
    [...args, '--codex-prefix-arg', '-c', '--codex-prefix-arg', 'features.shell_tool=true'],
    [...args, '--managed-model-wire-provider-id', 'other']]) {
    const result = await probe(bad); assert.equal(result.code, 2, result.stderr);
  }
  assert.deepEqual(readdirSync(root), []);
});
