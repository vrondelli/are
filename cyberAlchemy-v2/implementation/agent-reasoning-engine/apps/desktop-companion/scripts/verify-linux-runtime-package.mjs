#!/usr/bin/env node
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

import {COMPANION_RUNTIME_SOURCE_OPTIONS, materializeProductClosure} from '../../../src/product.mjs';
import {inspectPackagedDshRuntime} from './package-dsh-runtime.mjs';
import {verifyFinishingEvidence} from './package-finishing-evidence.mjs';
import {verifyPackagedSuppliedEvidence} from './verify-packaged-supplied-evidence.mjs';
import {inspectLinuxRuntimeRequirements, assertLinuxRuntimeHost, assertDebianRuntimeDependencies} from './linux-runtime-requirements.mjs';

async function digest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

function regular(path) {
  assert.ok(lstatSync(path).isFile(), `package.not-regular:${path}`);
  return path;
}

/** Caller-supplied build evidence, never inferred from an archive receipt. */
export function assertNativeBinaryIdentities(expected) {
  assert.ok(expected && typeof expected === 'object' && !Array.isArray(expected),
    'package.native-identities-invalid');
  assert.deepEqual(Object.keys(expected).sort(), ['companion', 'orb'], 'package.native-identities-invalid');
  const declared = {};
  for (const key of ['companion', 'orb']) {
    const row = expected[key];
    assert.ok(row && typeof row === 'object' && !Array.isArray(row), 'package.native-identities-invalid');
    assert.deepEqual(Object.keys(row).sort(), ['bytes', 'sha256'], 'package.native-identities-invalid');
    assert.ok(Number.isSafeInteger(row.bytes) && row.bytes > 0 && row.bytes <= 256 * 1024 * 1024,
      'package.native-identities-invalid');
    assert.equal(typeof row.sha256, 'string', 'package.native-identities-invalid');
    assert.match(row.sha256, /^[a-f0-9]{64}$/u, 'package.native-identities-invalid');
    declared[key] = Object.freeze({bytes: row.bytes, sha256: row.sha256});
  }
  return Object.freeze(declared);
}

/** Reads native bytes only; does not invoke either application entry point. */
export async function verifyPackagedNativeBinaryIdentities(paths, expected) {
  if (expected !== undefined) expected = assertNativeBinaryIdentities(expected);
  const binaries = {};
  for (const key of ['companion', 'orb']) {
    const path = regular(paths[key]);
    const bytes = lstatSync(path).size;
    assert.ok(bytes > 0 && bytes <= 256 * 1024 * 1024, `package.native-binary-size-invalid:${key}`);
    if (expected !== undefined) assert.equal(bytes, expected[key].bytes, `package.native-binary-size:${key}`);
    const sha256 = await digest(path);
    if (expected !== undefined) assert.equal(sha256, expected[key].sha256, `package.native-binary-digest:${key}`);
    binaries[key] = Object.freeze({bytes, sha256});
  }
  return Object.freeze({posture: expected === undefined ? 'reported-not-independently-bound' : 'independently-bound',
    binaries: Object.freeze(binaries), native_gui: 'not-launched', qualification: 'unqualified', authority_effect: 'none'});
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {encoding: 'utf8', timeout: 180_000,
    maxBuffer: 4 * 1024 * 1024, ...options});
  let diagnostic = result.error?.code || result.stderr?.trim();
  if (!diagnostic && result.status !== 0) {
    try { const report = JSON.parse(result.stdout); diagnostic = (report.reason_codes ?? report.gaps ?? []).join(','); }
    catch { /* Unstructured child output is not trusted diagnostic prose. */ }
  }
  assert.equal(result.status, 0, `package.command-failed:${diagnostic || command}`);
  return result.stdout;
}

/** Read-only archive, exact disposable extraction; never installs or launches GUI. */
export async function verifyLinuxRuntimePackage(archivePath, {source_digest, dependency_digest,
  supplied_evidence_fixture_root, on_evolution_observation, require_linux_runtime_requirements = false,
  require_debian_library_dependencies = false, native_binary_identities} = {}) {
  assert.equal(process.platform, 'linux', 'package.linux-required');
  assert.equal(typeof require_linux_runtime_requirements, 'boolean', 'package.abi-selection-invalid');
  assert.equal(typeof require_debian_library_dependencies, 'boolean', 'package.debian-selection-invalid');
  for (const value of [source_digest, dependency_digest]) {
    assert.match(value ?? '', /^[a-f0-9]{64}$/u, 'package.independent-digests-required');
  }
  if (native_binary_identities !== undefined) native_binary_identities = assertNativeBinaryIdentities(native_binary_identities);
  const archive = regular(resolve(archivePath));
  const current = materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS);
  assert.equal(current.closure_digest, source_digest, 'package.current-source-mismatch');
  const originalArchiveDigest = await digest(archive);
  const home = mkdtempSync(join(tmpdir(), 'are-linux-package-verify-'));
  try {
    const extraction = join(home, 'extraction');
    run('dpkg-deb', ['--extract', archive, extraction]);
    const installRoot = join(extraction, 'opt/are-companion');
    const sourceRoot = join(installRoot, 'are');
    const are = join(sourceRoot, 'cyberAlchemy-v2/implementation/agent-reasoning-engine');
    // Verify against independent current source before executing ANY archived JS.
    for (const file of current.files) {
      assert.equal(file.kind, undefined, 'package.source-symlink-not-qualified');
      let target;
      try {target = regular(join(sourceRoot, file.path));}
      catch (cause) {
        if (cause.code !== 'ENOENT') throw cause;
        throw Object.assign(new Error(`package.source-unavailable:${file.path}`, {cause}),
          {code: 'package.source-unavailable', source_path: file.path,
            expected_bytes: file.bytes, expected_sha256: file.sha256});
      }
      assert.equal(lstatSync(target).size, file.bytes, `package.source-size:${file.path}`);
      assert.equal(await digest(target), file.sha256, `package.source-digest:${file.path}`);
    }
    let finishingEvidence;
    try {finishingEvidence = verifyFinishingEvidence(sourceRoot);}
    catch (cause) {throw Object.assign(new Error('package.finishing-evidence-incomplete', {cause}),
      {code: 'package.finishing-evidence-incomplete'});}
    const node = regular(join(installRoot, 'node/bin/node'));
    const shell = regular(join(installRoot, 'bin/are-companion'));
    const orb = regular(join(installRoot, 'bin/native-orb/are-native-orb'));
    // Fail before any archived JS, loader inspection or backend canary runs.
    const nativeBinding = await verifyPackagedNativeBinaryIdentities({companion: shell, orb}, native_binary_identities);
    assert.equal(await digest(node), await digest(realpathSync(process.execPath)), 'package.node-binary-mismatch');
    const receipt = JSON.parse(readFileSync(regular(join(installRoot, 'runtime-bundle.json')), 'utf8'));
    assert.equal(receipt.schema_version, 'are.companion-runtime-bundle/v1');
    assert.equal(receipt.source_closure_digest, source_digest);
    assert.deepEqual(receipt.source_selection, current.selection);
    assert.equal(receipt.qualification, 'unqualified');
    assert.equal(receipt.authority_effect, 'none');
    assert.deepEqual(receipt.finishing_evidence, finishingEvidence, 'package.finishing-evidence-receipt-mismatch');
    let linuxRequirements = null;
    if (require_debian_library_dependencies
      && receipt.linux_runtime_requirements?.schema_version !== 'are.companion-linux-runtime-requirements/v2') {
      throw Object.assign(new Error('package.debian-requirements-missing'), {code: 'package.debian-requirements-missing'});
    }
    if (receipt.linux_runtime_requirements !== undefined) {
      // Historical v1 archives stay verifiable as v1; never relabel their
      // weaker dependency coverage as current v2 proof.
      linuxRequirements = await inspectLinuxRuntimeRequirements(installRoot,
        {schema_version: receipt.linux_runtime_requirements.schema_version});
      assert.deepEqual(receipt.linux_runtime_requirements, linuxRequirements, 'package.linux-requirements-mismatch');
      assertLinuxRuntimeHost(linuxRequirements);
      assertDebianRuntimeDependencies(run('dpkg-deb', ['--field', archive]), linuxRequirements);
    } else if (require_linux_runtime_requirements) {
      throw Object.assign(new Error('package.linux-requirements-missing'), {code: 'package.linux-requirements-missing'});
    }
    const adapter = join(are, 'packages/dsh-gateway-backend-adapter');
    const dsh = await inspectPackagedDshRuntime({adapter_root: adapter,
      bundle_root: installRoot, dependency_receipt: receipt.dsh_dependencies});
    assert.equal(dsh.verified.package_set_sha256, dependency_digest, 'package.dependency-digest-mismatch');
    assert.equal(receipt.dsh_dependencies.package_set_sha256, dependency_digest);
    assert.equal(receipt.dsh_dependencies.manifest_digest, dsh.manifest.material_digest);
    assert.deepEqual(receipt.dsh_dependencies.runtime, dsh.verified.runtime);
    assert.equal(receipt.dsh_dependencies.implicit_download, false);
    assert.equal(receipt.dsh_dependencies.qualification, 'unqualified');
    assert.equal(receipt.dsh_dependencies.authority_effect, 'none');
    const env = {...process.env};
    for (const key of ['NODE_TEST_CONTEXT','NODE_OPTIONS','NODE_PATH','ARE_DSH_ENTRY']) delete env[key];
    const doctor = JSON.parse(run(node, [join(are, 'bin/are.mjs'), 'doctor', '--json'], {env}));
    assert.equal(doctor.status, 'PASS');
    assert.equal(doctor.node.exact_match, true);
    const viewClosure = JSON.parse(run(node, ['--input-type=module', '-e',
      `import {materializeProductClosure,COMPANION_RUNTIME_SOURCE_OPTIONS} from './src/product.mjs';
       const r=materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS);
       process.stdout.write(JSON.stringify({digest:r.closure_digest,files:r.files.length}));`], {cwd: are, env}));
    assert.equal(viewClosure.digest, source_digest);
    assert.equal(viewClosure.files, current.files.length);
    const patch = JSON.parse(run(node, [join(adapter, 'scripts/apply-private-dsh-session-patch.mjs'), '--check'], {cwd: adapter, env}));
    assert.equal(patch.mode, 'check');
    assert.equal(patch.files.length, 12);
    assert.ok(patch.files.every(file => file.previous_state === 'patched'));
    const observer = JSON.parse(run(node, [join(are, 'packages/evolution-runtime/bin/observe.mjs'), '--json', '--registry-only'], {env}));
    assert.equal(observer.source, 'candidate-registry-only');
    assert.equal(observer.cycle_count, 0);
    assert.ok(observer.definitions.every(definition => definition.enabled === false && definition.admitted === false));
    const finish = JSON.parse(run(node, [join(are, 'bin/are-finish-inspect.mjs'), '--json'], {env}));
    assert.equal(finish.status, 'PASS');
    assert.equal(finish.source_identities.length, finishingEvidence.inspection_source_count);
    assert.equal(finish.declared_source_digest, finishingEvidence.inspection_source_digest);
    assert.equal(finish.obligations.length, 35);
    assert.equal(finish.decisions.length, 11);
    assert.ok(finish.milestones.every(milestone => milestone.status === 'open'));
    assert.equal(finish.evolution_selection.selected_mode, 'validate-supplied-evidence');
    const suppliedEvidence = supplied_evidence_fixture_root === undefined ? null
      : await verifyPackagedSuppliedEvidence({node, are, fixture_root: supplied_evidence_fixture_root,
        on_observation: on_evolution_observation});
    const canary = JSON.parse(run(node, [join(adapter, 'scripts/canary.mjs')], {cwd: adapter, env}));
    assert.equal(canary.ok, true);
    assert.equal(canary.provider_requests, 1);
    assert.equal(canary.tools_advertised, 0);
    assert.equal(await digest(archive), originalArchiveDigest, 'package.archive-changed');
    return Object.freeze({schema_version: 'are.companion-linux-runtime-package-check/v1', ok: true,
      archive_sha256: originalArchiveDigest, source_closure_digest: source_digest,
      source_file_count: current.files.length, dependency_package_set_sha256: dependency_digest,
      finishing_evidence_digest: finishingEvidence.supplemental_digest,
      finishing_evidence_files: finishingEvidence.source_file_count,
      finishing_inspection_reads: finish.source_identities.length,
      dependency_package_instances: dsh.verified.package_instances,
      dependency_file_count: dsh.verified.file_count, private_patch_files: patch.files.length,
      binaries: {node_sha256: await digest(node), companion_sha256: nativeBinding.binaries.companion.sha256,
        orb_sha256: nativeBinding.binaries.orb.sha256}, native_binary_binding: nativeBinding,
      product_version: doctor.product_version, local_canary: canary, external_provider_requests: 0,
      supplied_evidence: suppliedEvidence,
      linux_runtime_requirements: linuxRequirements,
      installation_posture: 'extracted-not-installed', native_gui: 'not-launched',
      qualification: 'unqualified', authority_effect: 'none'});
  } finally { rmSync(home, {recursive: true, force: true}); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [archive, sourceDigest, dependencyDigest, ...extra] = process.argv.slice(2);
    assert.ok(archive && sourceDigest && dependencyDigest && (extra.length === 0
      || (extra.length === 2 && extra[0] === '--native-identities' && extra[1])),
      'Usage: node verify-linux-runtime-package.mjs <package.deb> <independent-source-digest> <independent-dependency-digest> [--native-identities <independent-build-identities.json>]');
    let nativeIdentities;
    if (extra.length) {
      const identityFile = regular(resolve(extra[1]));
      assert.ok(lstatSync(identityFile).size <= 16 * 1024, 'package.native-identities-input-limit');
      nativeIdentities = JSON.parse(readFileSync(identityFile, 'utf8'));
      assertNativeBinaryIdentities(nativeIdentities);
    }
    process.stdout.write(JSON.stringify(await verifyLinuxRuntimePackage(archive,
      {source_digest: sourceDigest, dependency_digest: dependencyDigest,
        native_binary_identities: nativeIdentities}), null, 2) + '\n');
  } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 2; }
}
