import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

import {materializeStandaloneDistribution} from '../../../src/distribution.mjs';
import {COMPANION_RUNTIME_SOURCE_OPTIONS} from '../../../src/product.mjs';
import {currentRuntimeTuple, materialDigest} from '../../../packages/dsh-gateway-backend-adapter/src/dsh-graph-manifest.mjs';
import {DEFAULT_DSH_DEPENDENCY_ROOT, dshDependencySelection, inspectDshRuntimeSource, inspectPackagedDshRuntime,
  materializeDshRuntimeDependencies} from '../scripts/package-dsh-runtime.mjs';
import {loadDshSuccessorTestSelection} from '../../../packages/dsh-gateway-backend-adapter/test/fixtures/source-successor-selection.mjs';

const selection = dshDependencySelection({});
const originalManifest = JSON.parse(readFileSync(selection.manifest_path, 'utf8'));
const reviewedSelection = loadDshSuccessorTestSelection('test-effects409').runtime_selection;
const fixture = () => mkdtempSync(join(tmpdir(), 'are-offline-dsh-bundle-'));
const nativeCanarySelected = env => env.ARE_DSH_SUCCESSOR_NATIVE_TESTS === '1';
function packageCanaryDiagnostics(source) {
  const assertion='assert.equal(result.completed.turn.status, "completed");';
  assert.equal(source.split(assertion).length,2,'package-canary.exact-assertion-required');
  return source.replace(assertion,`assert.equal(result.completed.turn.status, "completed", JSON.stringify({
    schema_version:"are.companion-package-canary-failure/v1",
    turn_status:["completed","failed","interrupted"].includes(result.completed.turn.status)
      ? result.completed.turn.status : "unrecognized", authority_effect:"none"}));`);
}

test('native package canary requires its own opt-in, not offline-copy selection or a truthy label',()=>{
  assert.equal(nativeCanarySelected({}),false);
  assert.equal(nativeCanarySelected({ARE_DSH_SUCCESSOR_OFFLINE_TESTS:'1'}),false);
  for(const value of [true,1,'true','0',null])assert.equal(nativeCanarySelected({ARE_DSH_SUCCESSOR_NATIVE_TESTS:value}),false);
  assert.equal(nativeCanarySelected({ARE_DSH_SUCCESSOR_NATIVE_TESTS:'1'}),true);
  assert.match(reviewedSelection.review_path,/dsh-test-effects409-runtime\.review\.candidate\.json$/);
});

test('package-canary failure diagnostics keep the original assertion and cannot start another turn',()=>{
  const source='prefix; assert.equal(result.completed.turn.status, "completed"); suffix;';
  const diagnosed=packageCanaryDiagnostics(source);
  assert.match(diagnosed,/assert\.equal\(result\.completed\.turn\.status, "completed",/);
  assert.match(diagnosed,/are\.companion-package-canary-failure\/v1/);
  assert.doesNotMatch(diagnosed,/createDshRunner|runner\.run|await |private_prompt|token_file/);
  assert.ok(diagnosed.startsWith('prefix; ') && diagnosed.endsWith(' suffix;'));
  for(const changed of ['',source+source])assert.throws(()=>packageCanaryDiagnostics(changed),/exact-assertion-required/);
});

test('dependency selection is explicit and defaults to the existing pinned local graph', () => {
  assert.equal(selection.adapter_root, DEFAULT_DSH_DEPENDENCY_ROOT.replace(/[\\/]$/u, ''));
  assert.equal(dshDependencySelection({ARE_COMPANION_DSH_DEPENDENCY_ROOT: join(tmpdir(), 'selected-dsh')})
    .adapter_root, join(tmpdir(), 'selected-dsh'));
});

test('foreign native tuple refuses before dependency traversal or output creation', async () => {
  const home = fixture();
  try {
    const manifest = {...originalManifest, runtime: {...currentRuntimeTuple(), platform: 'foreign-test-os'}};
    manifest.material_digest = materialDigest(manifest);
    const path = join(home, 'foreign-manifest.json');
    writeFileSync(path, JSON.stringify(manifest));
    const absent = join(home, 'absent-adapter');
    await assert.rejects(() => inspectDshRuntimeSource({adapter_root: absent, manifest_path: path}),
      /companion.dsh-runtime-mismatch/u);
    assert.equal(existsSync(absent), false);
  } finally { rmSync(home, {recursive: true, force: true}); }
});

test('existing dependency output is never overwritten, even when empty or a symlink', async () => {
  const home = fixture();
  try {
    const adapter = join(home, 'adapter'); mkdirSync(adapter);
    const output = join(adapter, 'node_modules'); mkdirSync(output);
    await assert.rejects(() => materializeDshRuntimeDependencies(adapter), /companion.dsh-output-exists/u);
    writeFileSync(join(output, 'sentinel'), 'preserve existing bytes');
    await assert.rejects(() => materializeDshRuntimeDependencies(adapter), /companion.dsh-output-exists/u);
    assert.equal(readFileSync(join(output, 'sentinel'), 'utf8'), 'preserve existing bytes');
    const linked = join(home, 'linked'); mkdirSync(linked);
    symlinkSync(output, join(linked, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(() => materializeDshRuntimeDependencies(linked), /companion.dsh-output-exists/u);
    assert.equal(readFileSync(join(output, 'sentinel'), 'utf8'), 'preserve existing bytes');
  } finally { rmSync(home, {recursive: true, force: true}); }
});

test('Linux dependency evidence is not silently relabeled as a Windows package', {
  skip: process.platform !== 'win32' ? 'native Windows refusal is checked separately' : false,
}, async () => {
  await assert.rejects(() => inspectDshRuntimeSource(selection), /companion.dsh-runtime-mismatch/u);
});

test('complete offline extracted Linux dependency tree runs the existing local-only DSH canary', {
  skip: !nativeCanarySelected(process.env) ? 'Explicit native DSH canary authority and opt-in required'
    : process.platform !== 'linux' ? 'the selected manifest qualifies Linux only' : false,
  timeout: 240_000,
}, async () => {
  const home = fixture();
  try {
    const source = materializeStandaloneDistribution(join(home, 'distribution'), COMPANION_RUNTIME_SOURCE_OPTIONS);
    const are = join(home, 'distribution/cyberAlchemy-v2/implementation/agent-reasoning-engine');
    const adapter = join(are, 'packages/dsh-gateway-backend-adapter');
    assert.equal(existsSync(join(adapter, 'node_modules')), false);
    const receipt = await materializeDshRuntimeDependencies(adapter, reviewedSelection);
    assert.equal(receipt.manifest_digest,'fc0dcdda2bd026f46dd3c584121a66c1da8593d874a410e1df3e786af9d42882');
    assert.equal(receipt.package_set_sha256, originalManifest.installed_package_set.package_set_sha256);
    assert.equal(receipt.package_instances, 523);
    assert.equal(receipt.file_count, 25509);
    assert.equal(receipt.byte_count, 224470900);
    assert.equal(receipt.native_file_count, 14);
    assert.equal(receipt.private_patch_file_count, 12);
    assert.equal(receipt.implicit_download, false);
    assert.equal(receipt.qualification, 'unqualified');
    assert.equal(receipt.callback_origin, 'unproved');
    assert.equal(receipt.serving_graph_lock, 'not-established');
    assert.equal(existsSync(join(adapter, 'node_modules/.bin')), false);
    assert.equal(existsSync(join(adapter, 'node_modules/.package-lock.json')), false);
    assert.ok(source.selection.includes('evolution-supplied-evidence-source'));
    assert.equal(existsSync(join(are, 'packages/evolution-runtime/bin/research-dag.mjs')), false);
    const env = {...process.env}; delete env.NODE_TEST_CONTEXT;
    delete env.ARE_DSH_ENTRY; delete env.NODE_PATH;
    const privatePatch = spawnSync(process.execPath, ['--test', 'test/private-dsh-session-patch.test.mjs'], {
      cwd: adapter, env, encoding: 'utf8', timeout: 60_000, maxBuffer: 4 * 1024 * 1024,
    });
    assert.equal(privatePatch.status, 0, `${privatePatch.error?.code ?? ''}\n${privatePatch.stdout}\n${privatePatch.stderr}`);
    // Diagnose the same observed result. Never start a second native/model turn
    // just because the first outcome failed or was uncertain.
    const diagnosticCanary = packageCanaryDiagnostics(readFileSync(join(adapter, 'scripts/canary.mjs'), 'utf8'));
    const diagnosticPath = join(adapter, 'scripts/packaging-canary-fixture.mjs');
    writeFileSync(diagnosticPath, diagnosticCanary);
    const canary = spawnSync(process.execPath, [diagnosticPath], {
      cwd: adapter, env, encoding: 'utf8', timeout: 150_000, maxBuffer: 4 * 1024 * 1024,
    });
    assert.equal(canary.status, 0, `${canary.error?.code ?? ''}\n${canary.stdout}\n${canary.stderr}`);
    const result = JSON.parse(canary.stdout.trim());
    assert.equal(result.ok, true);
    assert.equal(result.provider_requests, 1);
    assert.equal(result.tools_advertised, 0);
    assert.equal(result.authority_effect, 'none');
    // Verify copied bytes again after real execution, then corrupt only this
    // disposable projection and prove a fresh manifest check refuses it.
    await inspectPackagedDshRuntime({adapter_root: adapter, bundle_root: home, dependency_receipt: receipt});
    const changed = join(adapter, 'node_modules/@deepseek-ai/dsh/package.json');
    writeFileSync(changed, `${readFileSync(changed, 'utf8')}\n`);
    await assert.rejects(() => inspectPackagedDshRuntime({adapter_root: adapter,
      bundle_root: home, dependency_receipt: receipt}), /companion.dsh-copy-unverified/u);
    console.log(JSON.stringify({schema_version: 'are.offline-dsh-bundle-test/v1',
      source_closure_digest: source.closure_digest, dsh_dependencies: receipt,
      local_canary: result, external_provider_requests: 0}));
  } finally { rmSync(home, {recursive: true, force: true}); }
});
