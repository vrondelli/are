import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {compileRepositoryRuntimeBundle, computeRepositoryRuntimeBundleDigest}
  from '../../codex-app-server-wrapper/src/repository-runtime-bundle.mjs';
import {sha256} from '../src/dsh-graph-manifest.mjs';
import {materializeStandaloneDistribution} from '../../../src/distribution.mjs';
import {COMPANION_RUNTIME_SOURCE_OPTIONS} from '../../../src/product.mjs';
import {inspectPackagedDshRuntime, materializeDshRuntimeDependencies}
  from '../../../apps/desktop-companion/scripts/package-dsh-runtime.mjs';
import {loadDshSuccessorTestSelection} from './fixtures/source-successor-selection.mjs';

// This suite never imports the native Host/canary fixtures. Offline copying has
// its own cost opt-in; it does not set or consume native test authorization.
const adapterRoot = fileURLToPath(new URL('../', import.meta.url));
const wrapperRoot = resolve(adapterRoot, '../codex-app-server-wrapper');
const profilePath = join(wrapperRoot, 'profiles/repository-codex-0162-alpha17.candidate.json');
const profileSha256 = '6484e502714ed1eaec7da10b9404b2e1f7124381b47884c737436381a11a3896';
const version = 'codex-cli 0.162.0-alpha.17.2';
const sourceSelection = loadDshSuccessorTestSelection('test-effects409');
const materialDigest = 'fc0dcdda2bd026f46dd3c584121a66c1da8593d874a410e1df3e786af9d42882';
const compile = () => compileRepositoryRuntimeBundle({profile_path: profilePath,
  policy_bundle_path: join(wrapperRoot, '../request-decision-router/profiles/cyberalchemy-route-pack-v1.json'),
  repository_root: resolve(wrapperRoot, '../../../../..'),
  bundle_id: 'are-owned-codex-alpha17-offline-test218'});

test('explicit successor compiles to a portable candidate without changing the retained default', () => {
  const defaultPath = join(wrapperRoot, 'profiles/repository-runtime-v1.json');
  const before = sha256(readFileSync(defaultPath));
  assert.equal(sha256(readFileSync(profilePath)), profileSha256);
  const compiled = compile();
  assert.equal(compiled.ok, true, JSON.stringify(compiled.reason_codes));
  assert.equal(compiled.value.bundle_digest, computeRepositoryRuntimeBundleDigest(compiled.value));
  assert.equal(compiled.value.runtime_profile.protocol_binding.observed_codex_version, version);
  assert.equal(compiled.value.runtime_profile.semantic_evaluation.enabled, false);
  assert.equal(compiled.value.runtime_profile.evolution_signals.enabled, false);
  assert.equal(compiled.value.runtime_profile.intent_compilation.enabled, false);
  assert.equal(compiled.value.authority_effect, 'none');
  assert.equal(compiled.value.runtime_profile.reasoning_state.log_path, null);
  for (const path of [compiled.value.runtime_profile.gateway.reasoning_state.directory,
    compiled.value.runtime_profile.gateway.session_store.path]) {
    assert.ok(path.startsWith('.runtime/'), path);
  }
  assert.equal(sha256(readFileSync(defaultPath)), before);
});

// The only subprocess in this test is Node loading the copied policy, bundle
// and memory-only wrapper. No gateway listener, backend, Host, canary or turn.
const isolatedProbe = String.raw`
  import assert from 'node:assert/strict';
  import {existsSync, readFileSync, writeFileSync} from 'node:fs';
  import {join, resolve} from 'node:path';
  import {pathToFileURL} from 'node:url';
  const [root, bundlePath, home] = process.argv.slice(1);
  const from = relative => import(pathToFileURL(join(root, relative)).href);
  const {loadRepositoryProfile} = await from('src/config.mjs');
  const {loadVerifiedRepositoryRuntimeBundle} = await from('src/repository-runtime-bundle.mjs');
  const {createCodexAppServerWrapper} = await from('src/wrapper.mjs');
  const {createCodexHostMethodPolicy} = await from('src/host-method-policy.mjs');
  const {semanticModulePort} = await from('test/semantic-module-fixture.mjs');
  const version = 'codex-cli 0.162.0-alpha.17.2';
  assert.equal(existsSync(join(root, 'evidence/codex-app-server-protocol-observation.alpha17.candidate.json')), false);
  assert.equal(existsSync(join(root, 'evidence/installed-codex-0162-alpha17-successor.candidate.json')), false);
  // Repository profiles and compiled bundles are deliberately different paths.
  const raw = loadRepositoryProfile(join(root, 'profiles/repository-codex-0162-alpha17.candidate.json'),
    resolve(root, '../../../../..'));
  assert.equal(raw.ok, false, 'Raw repository profile must not borrow missing checkout sources');
  const loaded = loadVerifiedRepositoryRuntimeBundle(bundlePath, {runtime_root: home, runtime_subdirectory: '.'});
  assert.equal(loaded.ok, true, JSON.stringify(loaded.reason_codes));
  assert.equal(loaded.source_mode, 'product-bundle');
  assert.equal(loaded.value.protocol_binding.observed_codex_version, version);
  assert.ok(loaded.value.gateway.session_store.path.startsWith(home + '/'));
  assert.equal(loaded.context_source_provider().decision_profile, loaded.decision_profile);
  const policy = createCodexHostMethodPolicy({observed_codex_version: version});
  assert.equal(policy.known_request_count, 170);
  assert.equal(policy.admitted_request_count, 19);
  assert.equal(policy.gatewayClientMethodPosture({id: 1, method: 'process/spawn', params: {}}).kind, 'rejected');
  assert.equal(createCodexHostMethodPolicy().hostMethodCatalogBindingCheck(version), false);
  const profile = structuredClone(loaded.value);
  profile.reasoning_state = {...profile.reasoning_state, storage_mode: 'memory', single_writer: false};
  const wrapper = createCodexAppServerWrapper({loaded_profile: profile, decision_profile: loaded.decision_profile,
    definition_catalog: loaded.definition_catalog, ontology_snapshot: loaded.ontology_snapshot,
    source_snapshot: loaded.source_snapshot, context_source_provider: loaded.context_source_provider,
    module_port: semanticModulePort()});
  try { assert.ok(wrapper.inspectState()); } finally { wrapper.close(); }
  assert.equal(existsSync(join(home, '.runtime')), false);
  const tampered = JSON.parse(readFileSync(bundlePath, 'utf8'));
  tampered.runtime_profile.protocol_binding.observed_codex_version = 'codex-cli 0.162.0-alpha.2';
  const tamperedPath = join(home, 'tampered-runtime.json');
  writeFileSync(tamperedPath, JSON.stringify(tampered));
  const rejected = loadVerifiedRepositoryRuntimeBundle(tamperedPath);
  assert.equal(rejected.ok, false);
  assert.ok(rejected.reason_codes.includes('runtime-bundle.digest-mismatch'));
  console.log(JSON.stringify({schema_version: 'are.successor-isolated-bundle-probe/v1',
    source_mode: loaded.source_mode, observed_codex_version: version,
    known_requests: policy.known_request_count, admitted_requests: policy.admitted_request_count,
    missing_checkout_profile_refused: true, corrupted_bundle_refused: true,
    native_host_started: false, model_requests: 0, native_behavior_qualified: false, authority_effect: 'none'}));
`;

test('explicit runtime successor copies and verifies offline with an isolated Codex bundle; no Host', {
  skip: process.env.ARE_DSH_SUCCESSOR_OFFLINE_TESTS !== '1' ? 'Offline copy cost opt-in required'
    : process.platform !== 'linux' ? 'Recorded dependency graph is Linux only' : false,
  timeout: 240000,
}, async () => {
  const home = mkdtempSync(join(tmpdir(), 'are-successor-offline218-'));
  try {
    const compiled = compile();
    assert.equal(compiled.ok, true, JSON.stringify(compiled.reason_codes));
    // Native packages place the source under <bundle>/are and their generated
    // dependency graph beside that directory, not inside the source closure.
    const distribution = materializeStandaloneDistribution(join(home, 'are'), COMPANION_RUNTIME_SOURCE_OPTIONS);
    const copiedAre = join(distribution.output_root, 'cyberAlchemy-v2/implementation/agent-reasoning-engine');
    const target = join(copiedAre, 'packages/dsh-gateway-backend-adapter');
    const copiedWrapper = join(copiedAre, 'packages/codex-app-server-wrapper');
    assert.equal(existsSync(join(target, 'test/fixtures/source-successor-selection.mjs')), false);
    assert.equal(existsSync(join(target, 'test/source-successor-selection.test.mjs')), false);
    const defaultPath = join(copiedWrapper, 'profiles/repository-runtime-v1.json');
    const defaultBefore = sha256(readFileSync(defaultPath));
    const receipt = await materializeDshRuntimeDependencies(target,
      sourceSelection.runtime_selection);
    assert.equal(receipt.manifest_digest, materialDigest);
    assert.equal(receipt.source_provenance.kind, 'reviewed-successor');
    assert.equal(receipt.package_instances, 523);
    assert.equal(receipt.file_count, 25509);
    assert.equal(receipt.byte_count, 224470900);
    assert.equal(receipt.private_patch_file_count, 12);
    assert.equal(receipt.implicit_download, false);
    assert.equal(receipt.qualification, 'unqualified');
    const extracted = await inspectPackagedDshRuntime({adapter_root: target,
      bundle_root: home, dependency_receipt: receipt});
    assert.equal(extracted.verified.ok, true);
    assert.equal(extracted.verified.source_pin_count, 505);
    assert.equal(extracted.verified.static_import_module_count, 331);
    assert.equal(existsSync(join(target, 'node_modules/.bin')), false);
    // Candidate-only test artifact; never overwrite/select the packaged default.
    const bundlePath = join(copiedWrapper, 'profiles/repository-runtime-alpha17.offline-test.json');
    writeFileSync(bundlePath, JSON.stringify(compiled.value), {flag: 'wx', mode: 0o600});
    const env = {...process.env};
    for (const key of Object.keys(env)) {
      if (key.startsWith('ARE_') || ['NODE_OPTIONS', 'NODE_PATH', 'NODE_TEST_CONTEXT'].includes(key)) delete env[key];
    }
    const probe = spawnSync(process.execPath, ['--input-type=module', '--eval', isolatedProbe,
      copiedWrapper, bundlePath, home], {cwd: home, env, encoding: 'utf8', timeout: 30000, maxBuffer: 1024 * 1024});
    assert.equal(probe.status, 0, `${probe.error?.code ?? ''}\n${probe.stdout}\n${probe.stderr}`);
    const isolated = JSON.parse(probe.stdout);
    assert.equal(isolated.native_host_started, false);
    assert.equal(isolated.model_requests, 0);
    assert.equal(sha256(readFileSync(defaultPath)), defaultBefore);
    // Actual copied source corruption must fail the retained graph, not refresh it.
    const bindingPath = join(copiedWrapper, 'src/installed-successor-binding.mjs');
    writeFileSync(bindingPath, `${readFileSync(bindingPath, 'utf8')}\n`);
    await assert.rejects(() => inspectPackagedDshRuntime({adapter_root: target,
      bundle_root: home, dependency_receipt: receipt}), /companion.dsh-copy-unverified:source.pin-mismatch/u);
    console.log(JSON.stringify({schema_version: 'are.successor-offline-package-test/v1',
      source_closure_digest: distribution.closure_digest, source_file_count: distribution.file_count,
      dsh_dependencies: receipt, copied_source_pins: extracted.verified.source_pin_count,
      compiled_bundle_digest: compiled.value.bundle_digest, isolated_probe: isolated,
      copied_source_corruption_refused: true, native_behavior_qualified: false,
      installed_qualification: false, whole_product_qualified: false, authority_effect: 'none'}));
  } finally {
    // Only this test's mkdtemp-owned distribution, dependencies and probe files.
    rmSync(home, {recursive: true, force: true});
  }
});

// Open Questions: detailed wire contracts, native behavior, current installers
// and full-product qualification belong to the finishing ledger and report.
