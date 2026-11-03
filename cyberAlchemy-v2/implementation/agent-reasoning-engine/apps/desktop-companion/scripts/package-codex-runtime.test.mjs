import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {codexRuntimeSelection, CODEX_PACKAGE_BUNDLE_REF, CODEX_PACKAGE_SELECTION_REF,
  inspectCodexRuntimeSource, loadPackagedCodexRuntime, materializeCodexRuntime} from './package-codex-runtime.mjs';
import {loadManagedFinishingInput, loadManagedPackagedInput} from './managed-input-preflight.mjs';
import {preflightManagedPackage} from './run-managed-package.mjs';
import {computeRepositoryRuntimeBundleDigest} from '../../../packages/codex-app-server-wrapper/src/repository-runtime-bundle.mjs';
import {digestValue} from '../../../packages/codex-app-server-wrapper/src/canonical.mjs';
import {materializeStandaloneDistribution} from '../../../src/distribution.mjs';
import {COMPANION_RUNTIME_SOURCE_OPTIONS} from '../../../src/product.mjs';
import {materializeFinishingEvidence} from './package-finishing-evidence.mjs';

const product = fileURLToPath(new URL('../../../', import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const frozenPaths = ['src/finishing-release-selections.candidate.json',
  'packages/codex-app-server-wrapper/profiles/repository-codex-0162.candidate.json',
  'packages/codex-app-server-wrapper/profiles/repository-runtime-v1.json',
  'packages/dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json'];
const frozen = frozenPaths.map(ref => hash(readFileSync(join(product, ref))));
const prepared = inspectCodexRuntimeSource(codexRuntimeSelection({ARE_COMPANION_CODEX_RUNTIME_CANDIDATE: 'installed-alpha17'}));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'are-codex-package221-'));
  t.after(() => {
    assert.deepEqual(frozenPaths.map(ref => hash(readFileSync(join(product, ref)))), frozen);
    rmSync(root, {recursive: true, force: true});
  });
  const bundle = join(root, 'install/are'), workspace = join(root, 'workspace'), state = join(root, 'state');
  for (const path of [bundle, workspace, state]) mkdirSync(path, {recursive: true, mode: 0o700});
  const receipt = materializeCodexRuntime(bundle, prepared);
  const metadata = {schema_version: 'are.companion-runtime-bundle/v1',
    source_closure_digest: 'a'.repeat(64), finishing_evidence: {source_closure_digest: 'a'.repeat(64)},
    codex_runtime_candidate: receipt, qualification: 'unqualified', authority_effect: 'none'};
  const metadataPath = join(dirname(bundle), 'runtime-bundle.json');
  writeFileSync(metadataPath, JSON.stringify(metadata));
  const selectionPath = join(bundle, CODEX_PACKAGE_SELECTION_REF), bundlePath = join(bundle, CODEX_PACKAGE_BUNDLE_REF);
  const options = {bundle_root: bundle, selection_path: selectionPath, runtime_root: state, require_artifact_metadata: true};
  const args = ['--runtime-selection', selectionPath, '--preflight-only',
    '--repository-root', workspace, '--state-dir', state, '--codex-command', process.execPath];
  return {root, bundle, workspace, state, receipt, metadata, metadataPath, selectionPath, bundlePath, options, args};
}

function resealRecord(record) {
  const next = structuredClone(record); delete next.selection_digest;
  return {...next, selection_digest: digestValue(next)};
}

test('successor is explicit opt-in and never replaces the canonical finishing/default profile', () => {
  assert.equal(codexRuntimeSelection({}), null);
  assert.equal(codexRuntimeSelection({ARE_CODEX_SUCCESSOR_NATIVE_NO_MODEL: '1'}), null);
  assert.equal(inspectCodexRuntimeSource(null), null);
  assert.equal(materializeCodexRuntime('/not-read-for-unselected-candidate', null), null);
  for (const value of ['', 'alpha2', 'latest', '../profile', null, true])
    assert.throws(() => codexRuntimeSelection({ARE_COMPANION_CODEX_RUNTIME_CANDIDATE: value}), /candidate-unselected/);
  assert.equal(loadManagedFinishingInput().evidence.expected_codex_version, 'codex-cli 0.162.0-alpha.17.2');
});

test('source compiler binds the complete fixed minimum profile and exposes its feature ceiling', () => {
  assert.equal(prepared.record.expected_codex_version, 'codex-cli 0.162.0-alpha.17.2');
  assert.equal(prepared.record.expected_binary_platform, 'linux');
  assert.equal(prepared.record.frozen_finishing_selection_replaced, false);
  assert.equal(prepared.record.whole_product_qualified, false);
  assert.equal(prepared.record.authority_effect, 'none');
  const bundle = JSON.parse(prepared.bundle_bytes);
  assert.equal(bundle.bundle_digest, computeRepositoryRuntimeBundleDigest(bundle));
  assert.equal(digestValue(bundle.runtime_profile), prepared.record.runtime_profile_sha256);
  for (const key of ['semantic_evaluation', 'intent_compilation', 'evolution_signals', 'interaction_learning'])
    assert.equal(bundle.runtime_profile[key].enabled, false);
  assert.equal(bundle.runtime_profile.gateway.session_store.path, '.runtime/gateway-sessions.jsonl');
  assert.ok(bundle.instructions.length > 0);
  assert.ok(bundle.definition_catalog.definitions.length > 0);
});

test('Linux-only candidate cannot be selected for Windows, macOS or another architecture', () => {
  const selection = codexRuntimeSelection({ARE_COMPANION_CODEX_RUNTIME_CANDIDATE: 'installed-alpha17'});
  for (const platform of ['win32', 'darwin', 'freebsd'])
    assert.throws(() => inspectCodexRuntimeSource(selection, {platform, arch: 'x64'}), /candidate-native-platform-unobserved/);
  assert.throws(() => inspectCodexRuntimeSource(selection, {platform: 'linux', arch: 'arm64'}), /candidate-native-platform-unobserved/);
  assert.throws(() => inspectCodexRuntimeSource({...selection, extra: true}), /candidate-unselected/);
});

test('actual supplement reads with relocated fixed context and the shared explicit preflight', t => {
  const f = fixture(t), loaded = loadPackagedCodexRuntime(f.options);
  assert.equal(loaded.loaded.ok, true);
  assert.equal(loaded.companion_artifact_binding_verified, true);
  assert.equal(loaded.binary_invocation_attempted, false);
  assert.equal(loaded.loaded.value.gateway.session_store.path, join(f.state, '.runtime/gateway-sessions.jsonl'));
  assert.equal(loaded.loaded.context_source_provider().ok, true);
  assert.equal(loadManagedPackagedInput(f.options).runtime_bundle_path, f.bundlePath);
  assert.deepEqual(readdirSync(f.state), []);
  assert.deepEqual(readdirSync(f.workspace), []);
});

test('selection changes, unknown fields and authority/qualification claims refuse even after resealing', t => {
  const f = fixture(t);
  for (const change of [{candidate_id: 'latest'}, {expected_binary_platform: 'win32'},
    {expected_binary_sha256: 'a'.repeat(64)}, {expected_codex_version: 'codex-cli 0.162.0-alpha.2'},
    {runtime_bundle_ref: '../private'}, {qualification: 'qualified'}, {authority_effect: 'activate'},
    {whole_product_qualified: true}, {installed_qualification: true}, {unknown: 'extension'}]) {
    writeFileSync(f.selectionPath, JSON.stringify(resealRecord({...prepared.record, ...change})));
    assert.throws(() => loadPackagedCodexRuntime(f.options), /package-selection-mismatch/);
  }
});

test('modified profile cannot enable features by recomputing bundle and selection digests', t => {
  const f = fixture(t), bundle = JSON.parse(prepared.bundle_bytes);
  bundle.runtime_profile.intent_compilation.enabled = true;
  bundle.bundle_digest = computeRepositoryRuntimeBundleDigest(bundle);
  const bytes = Buffer.from(JSON.stringify(bundle));
  writeFileSync(f.bundlePath, bytes);
  writeFileSync(f.selectionPath, JSON.stringify(resealRecord({...prepared.record,
    runtime_bundle_sha256: hash(bytes), runtime_bundle_digest: bundle.bundle_digest,
    runtime_profile_sha256: digestValue(bundle.runtime_profile)})));
  assert.throws(() => loadPackagedCodexRuntime(f.options), /runtime-profile-unreviewed/);
});

test('raw repository profile, corrupt compiled bundle and malformed JSON have no source fallback', t => {
  const f = fixture(t);
  for (const bytes of [readFileSync(join(product, 'packages/codex-app-server-wrapper/profiles/repository-codex-0162-alpha17.candidate.json')),
    Buffer.from('private-not-json'), Buffer.from('null')]) {
    writeFileSync(f.bundlePath, bytes);
    assert.throws(() => loadPackagedCodexRuntime(f.options), /runtime-profile-unreviewed|package-json-invalid/);
  }
  const bundle = JSON.parse(prepared.bundle_bytes); bundle.bundle_digest = '0'.repeat(64);
  const bytes = Buffer.from(JSON.stringify(bundle)); writeFileSync(f.bundlePath, bytes);
  writeFileSync(f.selectionPath, JSON.stringify(resealRecord({...prepared.record,
    runtime_bundle_sha256: hash(bytes), runtime_bundle_digest: bundle.bundle_digest})));
  assert.throws(() => loadPackagedCodexRuntime({...f.options, require_artifact_metadata: false}), /package-bundle-unverified/);
  assert.deepEqual(readdirSync(f.state), []);
});

test('adjacent installer metadata must select these exact bytes and preserve the finishing source join', t => {
  const f = fixture(t);
  for (const change of [{codex_runtime_candidate: null},
    {codex_runtime_candidate: {...f.receipt, selection_sha256: '0'.repeat(64)}},
    {codex_runtime_candidate: {...f.receipt, runtime_bundle_digest: '0'.repeat(64)}},
    {qualification: 'qualified'}, {authority_effect: 'activate'}, {source_closure_digest: 'b'.repeat(64)}]) {
    writeFileSync(f.metadataPath, JSON.stringify({...f.metadata, ...change}));
    assert.throws(() => loadPackagedCodexRuntime(f.options), /artifact-selection-mismatch/);
  }
  rmSync(f.metadataPath);
  assert.throws(() => loadManagedPackagedInput(f.options), /artifact-metadata-unavailable/);
  const missing = {...f.metadata}; delete missing.codex_runtime_candidate;
  writeFileSync(f.metadataPath, JSON.stringify(missing));
  assert.throws(() => loadPackagedCodexRuntime(f.options), /artifact-selection-mismatch/);
});

test('copied launcher or preflight module drift refuses without repairing caller bytes', t => {
  const f = fixture(t);
  const row = prepared.record.runtime_modules.at(-1);
  const target = join(f.bundle, row.path);
  writeFileSync(target, 'caller-owned-drift');
  assert.throws(() => loadPackagedCodexRuntime(f.options), /runtime-module-drift/);
  assert.equal(readFileSync(target, 'utf8'), 'caller-owned-drift');
  assert.deepEqual(readdirSync(f.state), []);
});

test('redirected roots, selection paths and oversized package bytes refuse before any native invocation', t => {
  const f = fixture(t);
  assert.throws(() => loadPackagedCodexRuntime({...f.options, selection_path: '/elsewhere/selection.json'}), /package-selection-path-invalid/);
  assert.throws(() => loadPackagedCodexRuntime({...f.options, runtime_root: 'relative'}), /package-selection-path-invalid/);
  writeFileSync(f.bundlePath, Buffer.alloc(16 * 1024 * 1024 + 1));
  assert.throws(() => loadPackagedCodexRuntime(f.options), /source-limit/);
  if (process.platform !== 'win32') {
    rmSync(f.bundlePath); symlinkSync(join(product, 'product.json'), f.bundlePath);
    assert.throws(() => loadPackagedCodexRuntime(f.options), /source-redirected/);
    const alias = join(f.root, 'alias'); symlinkSync(f.bundle, alias, 'dir');
    assert.throws(() => loadPackagedCodexRuntime({...f.options, bundle_root: alias,
      selection_path: join(alias, CODEX_PACKAGE_SELECTION_REF)}), /root-invalid/);
  }
});

test('copy refuses collisions/source overlap and rolls back only newly-created supplement bytes', t => {
  const f = fixture(t), before = readFileSync(f.bundlePath);
  assert.throws(() => materializeCodexRuntime(f.bundle, prepared), /output-exists/);
  assert.deepEqual(readFileSync(f.bundlePath), before);
  assert.throws(() => materializeCodexRuntime(resolve(product), prepared), /output-invalid/);
  const target = join(f.root, 'rollback'); mkdirSync(target);
  mkdirSync(join(target, 'managed-runtime')); writeFileSync(join(target, 'managed-runtime/keep'), 'caller-owned');
  const bundle = JSON.parse(prepared.bundle_bytes); bundle.policy_bundle_digest = '0'.repeat(64);
  bundle.bundle_digest = computeRepositoryRuntimeBundleDigest(bundle);
  const bytes = Buffer.from(JSON.stringify(bundle));
  const record = resealRecord({...prepared.record, runtime_bundle_sha256: hash(bytes),
    runtime_bundle_digest: bundle.bundle_digest, policy_bundle_digest: bundle.policy_bundle_digest});
  assert.throws(() => materializeCodexRuntime(target, {record, bundle_bytes: bytes}), /package-bundle-unverified/);
  assert.deepEqual(readdirSync(join(target, 'managed-runtime')), ['keep']);
  assert.equal(readFileSync(join(target, 'managed-runtime/keep'), 'utf8'), 'caller-owned');
});

test('package launcher refuses alternate sources and wrong executable bytes before any process', t => {
  const f = fixture(t);
  for (const extra of [['--config', f.bundlePath], ['--runtime-bundle', f.bundlePath],
    ['--runtime-selection', f.selectionPath], ['--preflight-only']])
    assert.throws(() => preflightManagedPackage([...f.args, ...extra]), /source-override-forbidden/);
  assert.throws(() => preflightManagedPackage(f.args), /host.successor-binary-digest-drift/);
  assert.deepEqual(readdirSync(f.state), []);
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./run-managed-package.mjs', import.meta.url)), ...f.args],
    {encoding: 'utf8', timeout: 15000, env: {PATH: '/usr/bin:/bin'}});
  assert.equal(result.status, 2, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.reason, 'host.successor-binary-digest-drift');
  assert.equal(report.native_process_started, false);
});

test('package launcher rejects incompatible Evolution selection before even inspecting executable bytes', t => {
  const f = fixture(t), args = [...f.args, '--evolution-signal-log', join(f.state, 'signals.jsonl')];
  // Node is deliberately not the pinned Codex binary. Feature compatibility
  // must refuse first, not reach the independent executable-byte guard.
  assert.throws(() => preflightManagedPackage(args), /managed-session.evolution-signals-disabled/);
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./run-managed-package.mjs', import.meta.url)), ...args],
    {encoding: 'utf8', timeout: 15000, env: {PATH: '/usr/bin:/bin'}});
  assert.equal(result.status, 2, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.reason, 'managed-session.evolution-signals-disabled');
  assert.equal(report.native_process_started, false);
  assert.deepEqual(readdirSync(f.state), []);
  assert.deepEqual(readdirSync(f.workspace), []);
});

test('actual package entry reports owner-origin read diagnostics without native startup or private content',
  {skip: process.platform !== 'linux'}, t => {
    const f = fixture(t), entry = fileURLToPath(new URL('./run-managed-package.mjs', import.meta.url));
    const script = `
      import fs from 'node:fs';
      import {syncBuiltinESMExports} from 'node:module';
      import {pathToFileURL} from 'node:url';
      const original=fs.readSync;
      fs.readSync=(fd,...args)=>{
        if(fs.readlinkSync('/proc/self/fd/'+fd)===process.execPath)
          throw Object.assign(new Error('private /secret/host/source'),{code:'EAGAIN'});
        return original(fd,...args);
      };
      syncBuiltinESMExports();
      process.argv=[process.execPath,${JSON.stringify(entry)},...${JSON.stringify(f.args)}];
      await import(pathToFileURL(${JSON.stringify(entry)}).href);
    `;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script],
      {encoding: 'utf8', timeout: 15000, env: {PATH: '/usr/bin:/bin'}});
    assert.equal(result.status, 2, result.stderr || result.stdout);
    const report = JSON.parse(result.stdout);
    assert.equal(report.reason, 'host.successor-binary-unreadable');
    assert.equal(report.native_process_started, false);
    assert.deepEqual(report.executable_read_failure, {schema_version: 'are.executable-read-failure/v1',
      stage: 'read', os_code: 'EAGAIN', bytes_read: 0, binary_invocation_attempted: false, authority_effect: 'none'});
    assert.doesNotMatch(result.stdout + result.stderr, /private|\/secret|host\/source/);
    assert.deepEqual(readdirSync(f.state), []);
    assert.deepEqual(readdirSync(f.workspace), []);
  });

test('managed package state must be outside the entire immutable installation, not only its bundle leaf', t => {
  const f = fixture(t), inside = join(f.bundle, 'private-state'); mkdirSync(inside, {mode: 0o700});
  const args = f.args.slice(); args[args.indexOf('--state-dir') + 1] = inside;
  assert.throws(() => preflightManagedPackage(args), /managed-package.state-package-overlap/);
  assert.deepEqual(readdirSync(inside), []);
  const ancestor = f.args.slice(); ancestor[ancestor.indexOf('--state-dir') + 1] = f.root;
  assert.throws(() => preflightManagedPackage(ancestor), /managed-package.state-package-overlap/);
});

test('measured successor package preflight hashes real Codex bytes without invoking it', {
  skip: process.platform !== 'linux', timeout: 60000,
}, t => {
  const f = fixture(t);
  // Reuse the owned-client fixture input, not a runtime/default selection.
  // The production guard still hashes the supplied bytes against the fixed pin.
  const executable = process.env.ARE_TEST_OWNED_CODEX_BINARY
    ?? '/mnt/c/Users/vlad_/.codex/bin/wsl/d04c9d9044dd4815/codex';
  const args = f.args.slice(); args[args.indexOf('--codex-command') + 1] = executable;
  args.push('--learning-mode', 'observe');
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./run-managed-package.mjs', import.meta.url)), ...args],
    {encoding: 'utf8', timeout: 45000, env: {PATH: '/usr/bin:/bin'}});
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.binary_invocation_attempted, false);
  assert.equal(report.native_process_started, false);
  assert.equal(report.companion_artifact_binding_verified, true);
  assert.equal(report.dsh_dependencies_verified, false);
  assert.equal(report.learning_mode, 'observe');
  assert.equal(report.whole_product_qualified, false);
  assert.deepEqual(readdirSync(f.state), []);
  assert.deepEqual(readdirSync(f.workspace), []);
});

test('real standalone source copy loads candidate and frozen finishing baseline in isolated Node', {timeout: 60000}, t => {
  const f = fixture(t), copied = join(f.root, 'physical/are'); mkdirSync(copied, {recursive: true});
  const closure = materializeStandaloneDistribution(copied, COMPANION_RUNTIME_SOURCE_OPTIONS);
  const finishing = materializeFinishingEvidence(copied);
  const candidate = materializeCodexRuntime(copied, prepared);
  const metadata = {...f.metadata, source_closure_digest: closure.closure_digest,
    finishing_evidence: finishing, codex_runtime_candidate: candidate};
  writeFileSync(join(dirname(copied), 'runtime-bundle.json'), JSON.stringify(metadata));
  const copyProduct = join(copied, 'cyberAlchemy-v2/implementation/agent-reasoning-engine');
  const script = `
    import assert from 'node:assert/strict';
    import {existsSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
    import {loadPackagedCodexRuntime} from ${JSON.stringify(join(copyProduct, 'apps/desktop-companion/scripts/package-codex-runtime.mjs'))};
    import {loadManagedFinishingInput} from ${JSON.stringify(join(copyProduct, 'apps/desktop-companion/scripts/managed-input-preflight.mjs'))};
    import {preflightManagedPackage} from ${JSON.stringify(join(copyProduct, 'apps/desktop-companion/scripts/run-managed-package.mjs'))};
    import {inspectFinishingBaseline,readFinishingSource} from ${JSON.stringify(join(copyProduct, 'src/finishing-baseline.mjs'))};
    const loaded=loadPackagedCodexRuntime(${JSON.stringify({bundle_root: copied, selection_path: join(copied, CODEX_PACKAGE_SELECTION_REF), runtime_root: f.state, require_artifact_metadata: true})});
    assert.equal(loaded.loaded.ok,true);
    assert.equal(loaded.loaded.context_source_provider().ok,true);
    assert.equal(existsSync(${JSON.stringify(join(copyProduct, 'packages/codex-app-server-wrapper/evidence/codex-app-server-protocol-observation.alpha17.candidate.json'))}),true);
    const roots={product_root:${JSON.stringify(copyProduct)},repository_root:${JSON.stringify(join(copied, 'cyberAlchemy-v2'))}};
    assert.equal(loadManagedFinishingInput(roots).evidence.expected_codex_version,'codex-cli 0.162.0-alpha.17.2');
    const protocolPath=${JSON.stringify(join(copyProduct, 'packages/codex-app-server-wrapper/evidence/codex-app-server-protocol-observation.alpha17.candidate.json'))};
    const protocolBytes=readFileSync(protocolPath);
    writeFileSync(protocolPath,Buffer.concat([protocolBytes,Buffer.from(' ')]));
    assert.throws(()=>loadManagedFinishingInput(roots),/managed-input.protocol-binding/);
    rmSync(protocolPath);
    assert.throws(()=>loadManagedFinishingInput(roots),/managed-input.protocol-unavailable/);
    writeFileSync(protocolPath,protocolBytes);
    assert.equal(loadManagedFinishingInput(roots).evidence.installed_qualification,false);
    const baseline=inspectFinishingBaseline({read_source:(ref,options={})=>readFinishingSource(ref,{...options,...roots})});
    assert.equal(baseline.status,'PASS');assert.equal(baseline.obligations.length,35);assert.equal(baseline.decisions.length,11);
    assert.ok(baseline.milestones.every(row=>row.status==='open'));assert.equal(baseline.product_qualified,false);
    assert.throws(()=>preflightManagedPackage(${JSON.stringify(['--runtime-selection', join(copied, CODEX_PACKAGE_SELECTION_REF), '--preflight-only', '--repository-root', f.workspace, '--state-dir', f.state, '--codex-command', process.execPath])}),/host.successor-binary-digest-drift/);
    assert.throws(()=>preflightManagedPackage(${JSON.stringify(['--runtime-selection', join(copied, CODEX_PACKAGE_SELECTION_REF), '--preflight-only', '--repository-root', f.workspace, '--state-dir', f.state, '--codex-command', process.execPath, '--evolution-signal-log', join(f.state, 'signals.jsonl')])}),/managed-session.evolution-signals-disabled/);
    assert.deepEqual(readdirSync(${JSON.stringify(f.state)}),[]);
    console.log(JSON.stringify({ok:true,closure_digest:${JSON.stringify(closure.closure_digest)},files:${closure.file_count},bundle_digest:loaded.loaded.bundle_digest,obligations:35,decisions:11,milestones_open:5}));
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script],
    {encoding: 'utf8', timeout: 30000, cwd: f.workspace, env: {PATH: '/usr/bin:/bin', HOME: f.workspace, NODE_OPTIONS: '', NODE_PATH: ''}});
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout); assert.equal(report.ok, true);
  console.log(JSON.stringify({standalone_candidate_copy: report}));
});

test('both installer builders preflight explicit candidate before compilation and record materialized receipt', () => {
  for (const name of ['build-linux.mjs', 'build-windows.mjs']) {
    const source = readFileSync(new URL(name, import.meta.url), 'utf8');
    assert.match(source, /inspectCodexRuntimeSource\(codexRuntimeSelection\(\)\)/);
    assert.match(source, /materializeCodexRuntime\(/);
    assert.match(source, /codex_runtime_candidate: codexRuntime/);
    const compile = name.includes('linux') ? source.indexOf('run(toolchain, ["cargo"') : source.indexOf('const stage = mkdtempSync');
    assert.ok(source.indexOf('inspectCodexRuntimeSource(codexRuntimeSelection())') < compile);
  }
});

// Open Questions: no native launch/GUI/install/model acceptance is performed.
// This suite covers construction, relocation, identities and refusal behavior.
