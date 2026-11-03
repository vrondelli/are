import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute, join, sep} from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {COMPANION_RUNTIME_SOURCE_OPTIONS, materializeProductClosure} from '../../../src/product.mjs';
import {assertNativeBinaryIdentities, verifyLinuxRuntimePackage, verifyPackagedNativeBinaryIdentities}
  from '../scripts/verify-linux-runtime-package.mjs';

const identity = bytes => ({bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex')});
function independentlySelectedNativeIdentities() {
  assert.ok(process.env.ARE_TEST_COMPANION_NATIVE_IDENTITIES,
    'Actual package join requires explicitly supplied independent native build identities.');
  const expected = JSON.parse(readFileSync(process.env.ARE_TEST_COMPANION_NATIVE_IDENTITIES, 'utf8'));
  assertNativeBinaryIdentities(expected);
  return expected;
}

test('native build binding is a closed bounded pair, not an archive-supplied path or metadata', () => {
  const good = {companion: identity(Buffer.from('dashboard')), orb: identity(Buffer.from('orb'))};
  assert.doesNotThrow(() => assertNativeBinaryIdentities(good));
  const invalid = [undefined, null, [], {}, {companion: good.companion}, {...good, node: good.orb},
    {...good, companion: null}, {...good, orb: []}];
  for (const key of ['companion', 'orb']) {
    for (const bytes of [0, -1, 1.1, '3', null, Infinity, 256 * 1024 * 1024 + 1])
      invalid.push({...good, [key]: {...good[key], bytes}});
    for (const sha256 of ['', '1'.repeat(63), 'G'.repeat(64), good[key].sha256.toUpperCase(), null, 123])
      invalid.push({...good, [key]: {...good[key], sha256}});
    invalid.push({...good, [key]: {...good[key], path: '/archive-controlled'}},
      {...good, [key]: {sha256: good[key].sha256}}, {...good, [key]: {bytes: good[key].bytes}});
  }
  for (const value of invalid) assert.throws(() => assertNativeBinaryIdentities(value), /native-identities-invalid/u);
});

test('native binding compares independently declared bytes and digests without executing files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'are-native-binding-'));
  try {
    const original = {companion: Buffer.from('not an executable dashboard'), orb: Buffer.from('not an executable orb')};
    const paths = {companion: join(root, 'dashboard'), orb: join(root, 'orb')};
    for (const key of Object.keys(paths)) writeFileSync(paths[key], original[key]);
    const expected = {companion: identity(original.companion), orb: identity(original.orb)};
    const bound = await verifyPackagedNativeBinaryIdentities(paths, expected);
    assert.equal(bound.posture, 'independently-bound'); assert.deepEqual(bound.binaries, expected);
    assert.equal(bound.native_gui, 'not-launched'); assert.equal(bound.qualification, 'unqualified');
    assert.equal(bound.authority_effect, 'none');
    const mutable = structuredClone(expected);
    const checking = verifyPackagedNativeBinaryIdentities(paths, mutable);
    mutable.companion.sha256 = '0'.repeat(64); mutable.orb.bytes++;
    assert.deepEqual((await checking).binaries, expected, 'A later caller mutation cannot replace the entry declaration.');
    const unbound = await verifyPackagedNativeBinaryIdentities(paths);
    assert.equal(unbound.posture, 'reported-not-independently-bound'); assert.deepEqual(unbound.binaries, expected);
    for (const key of Object.keys(paths)) {
      await assert.rejects(() => verifyPackagedNativeBinaryIdentities(paths,
        {...expected, [key]: {...expected[key], bytes: expected[key].bytes + 1}}), new RegExp(`native-binary-size:${key}`, 'u'));
      await assert.rejects(() => verifyPackagedNativeBinaryIdentities(paths,
        {...expected, [key]: {...expected[key], sha256: '0'.repeat(64)}}), new RegExp(`native-binary-digest:${key}`, 'u'));
      assert.deepEqual(readFileSync(paths[key]), original[key]);
    }
    const redirected = join(root, 'redirected'); symlinkSync(paths.orb, redirected);
    await assert.rejects(() => verifyPackagedNativeBinaryIdentities({...paths, orb: redirected}, expected), /not-regular/u);
  } finally {rmSync(root, {recursive: true, force: true});}
});

test('malformed native expectations and bounded CLI inputs refuse before an archive is read', async () => {
  const source = materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS);
  await assert.rejects(() => verifyLinuxRuntimePackage('/archive-must-not-be-read.deb',
    {source_digest: source.closure_digest, dependency_digest: '1'.repeat(64), native_binary_identities: {}}),
  /native-identities-invalid/u);
  const root = mkdtempSync(join(tmpdir(), 'are-native-binding-cli-'));
  try {
    const file = join(root, 'identities.json');
    const command = extra => spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/verify-linux-runtime-package.mjs', import.meta.url)),
      '/archive-must-not-be-read.deb', source.closure_digest, '1'.repeat(64), ...extra],
    {encoding: 'utf8', timeout: 10_000});
    writeFileSync(file, '{}');
    let out = command(['--native-identities', file]); assert.equal(out.status, 2); assert.equal(out.stdout, '');
    assert.match(out.stderr, /native-identities-invalid/u); assert.doesNotMatch(out.stderr, /ENOENT/u);
    writeFileSync(file, ' '.repeat(16 * 1024 + 1));
    out = command(['--native-identities', file]); assert.equal(out.status, 2); assert.match(out.stderr, /native-identities-input-limit/u);
    out = command(['--unknown', file]); assert.equal(out.status, 2); assert.match(out.stderr, /Usage:/u);
  } finally {rmSync(root, {recursive: true, force: true});}
});

// Source-first refusal is about independently declared bytes, not which
// historical mismatch happens to occur first as the selected closure evolves.
function isCurrentSourceRefusal(error, source) {
  if (error?.code === 'package.source-unavailable') {
    const file = source.files.find(row => row.path === error.source_path);
    return Boolean(file && file.kind === undefined && error.expected_bytes === file.bytes
      && error.expected_sha256 === file.sha256 && error.message === `package.source-unavailable:${file.path}`
      && error.cause?.code === 'ENOENT' && error.cause.syscall === 'lstat'
      && typeof error.cause.path === 'string' && isAbsolute(error.cause.path)
      && error.cause.path.endsWith(sep + join('extraction', 'opt', 'are-companion', 'are', file.path)));
  }
  if (error?.code !== 'ERR_ASSERTION' || error.operator !== 'strictEqual'
    || typeof error.message !== 'string') return false;
  const match = /^package\.source-(size|digest):([^\r\n]+)(?:\r?\n|$)/u.exec(error.message);
  const file = match && source.files.find(row => row.path === match[2]);
  if (!file || file.kind !== undefined || error.actual === error.expected) return false;
  return match[1] === 'size'
    ? Number.isSafeInteger(error.actual) && error.actual >= 0 && error.expected === file.bytes
    : typeof error.actual === 'string' && /^[a-f0-9]{64}$/u.test(error.actual) && error.expected === file.sha256;
}

test('source-refusal guard requires an exact declared file, independent expected identity and actual mismatch', () => {
  const file = {path: 'fixture/source.mjs', bytes: 10, sha256: '1'.repeat(64)};
  const source = {files: [file]};
  const error = (kind, actual, expected, path = file.path) => ({code: 'ERR_ASSERTION',
    operator: 'strictEqual', message: `package.source-${kind}:${path}\n+ actual - expected`, actual, expected});
  assert.equal(isCurrentSourceRefusal(error('size', 9, 10), source), true);
  assert.equal(isCurrentSourceRefusal(error('digest', '2'.repeat(64), file.sha256), source), true);
  for (const invalid of [null, {code: 'ENOENT'}, {code: 'ERR_ASSERTION', message: 'package.finishing-evidence-incomplete'},
    error('size', 9, 11), error('size', 10, 10), error('size', -1, 10), error('size', '9', 10),
    error('size', 9, 10, 'undeclared/source.mjs'), error('digest', 'invalid', file.sha256),
    error('digest', '2'.repeat(64), '3'.repeat(64)), error('digest', file.sha256, file.sha256),
    error('digest', {toString: () => '2'.repeat(64)}, file.sha256),
    {...error('size', 9, 10), code: 'ERR_OTHER'}, {...error('size', 9, 10), operator: 'rejects'},
    {...error('size', 9, 10), message: `unrelated\npackage.source-size:${file.path}`}])
    assert.equal(isCurrentSourceRefusal(invalid, source), false);
  assert.equal(isCurrentSourceRefusal(error('size', 9, 10), {files: [{...file, kind: 'symlink'}]}), false);
  const missing = {code: 'package.source-unavailable', source_path: file.path,
    expected_bytes: file.bytes, expected_sha256: file.sha256, message: `package.source-unavailable:${file.path}`,
    cause: {code: 'ENOENT', syscall: 'lstat', path: join(tmpdir(), 'fixture', 'extraction', 'opt', 'are-companion', 'are', file.path)}};
  assert.equal(isCurrentSourceRefusal(missing, source), true);
  for (const bad of [{...missing, expected_bytes: 11}, {...missing, expected_sha256: '2'.repeat(64)},
    {...missing, source_path: 'undeclared/source.mjs'}, {...missing, message: 'package.finishing-evidence-incomplete'},
    {...missing, cause: {code: 'EACCES', syscall: 'lstat', path: missing.cause.path}},
    {...missing, cause: {...missing.cause, syscall: 'open'}}, {...missing, cause: {...missing.cause, path: '/missing/archive.deb'}},
    {...missing, cause: {...missing.cause, path: 'relative/source.mjs'}}, {...missing, cause: null}, {code: 'ENOENT'}])
    assert.equal(isCurrentSourceRefusal(bad, source), false);
  assert.equal(isCurrentSourceRefusal(missing, {files: [{...file, kind: 'symlink'}]}), false);
});

test('package verifier requires independent digests before reading or running an archive', async () => {
  await assert.rejects(() => verifyLinuxRuntimePackage('/not-supplied.deb'), /independent-digests-required/u);
});

test('different source identity refuses before package extraction and preserves supplied bytes', async () => {
  const home = mkdtempSync(join(tmpdir(), 'are-linux-package-negative-'));
  try {
    const archive = join(home, 'fixture.deb');writeFileSync(archive, 'not executable package data');
    await assert.rejects(() => verifyLinuxRuntimePackage(archive,
      {source_digest: '0'.repeat(64), dependency_digest: '1'.repeat(64)}), /current-source-mismatch/u);
    assert.equal(readFileSync(archive, 'utf8'), 'not executable package data');
  } finally { rmSync(home, {recursive: true, force: true}); }
});

test('floating-only Linux build uses the pinned offline toolchain and not an unused tray dependency', () => {
  const source = readFileSync(new URL('../scripts/build-linux.mjs', import.meta.url), 'utf8');
  assert.match(source, /"--locked", "--offline", "--release"/u);
  assert.doesNotMatch(source, /"ayatana-appindicator3-0.1"/u);
  assert.match(source, /tools\/toolchain\/run/u);
  assert.match(source, /run\("dpkg-deb", \["--build", "--root-owner-group", packageRoot, stagedArchive\]\)/u);
  assert.match(source, /import \{publishInstaller\} from '\.\/publish-installer\.mjs'/u);
  assert.match(source, /publishInstaller\(stagedArchive, output\)/u);
  const publisher = readFileSync(new URL('../scripts/publish-installer.mjs', import.meta.url), 'utf8');
  assert.match(publisher, /fs\.copyFileSync\(source, complete, fs\.constants\.COPYFILE_EXCL\)/u);
  assert.match(publisher, /fs\.linkSync\(complete, output\)/u);
  assert.doesNotMatch(source, /packageRoot, output\]/u);
  assert.match(source, /system_dependencies: linuxRequirements\.debian_dependencies/u);
});

test('an absent archive cannot masquerade as a finishing-evidence-stage refusal', async () => {
  const home = mkdtempSync(join(tmpdir(), 'are-linux-missing-archive-'));
  try {
    const source = materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS);
    await assert.rejects(() => verifyLinuxRuntimePackage(join(home, 'never-created.deb'),
      {source_digest: source.closure_digest, dependency_digest: '1'.repeat(64)}),
    error => error.code === 'ENOENT' && error.code !== 'package.finishing-evidence-incomplete');
  } finally {rmSync(home, {recursive: true, force: true});}
});

test('retained failed native archive refuses at current source before finishing-evidence qualification', {
  skip: !process.env.ARE_TEST_LINUX_FAILED_PACKAGE ? 'exact retained failed archive must be explicitly supplied' : false,
  timeout: 90_000,
}, async () => {
  const bytes = readFileSync(process.env.ARE_TEST_LINUX_FAILED_PACKAGE);
  assert.equal(bytes.length, 77306350, 'Expected retained snapshot157 archive, not a missing path.');
  assert.equal(createHash('sha256').update(bytes).digest('hex'),
    '100e82ec16489533f74d7e3143466d2d364d833aa87ac3e0aa1975888afd3016');
  const source = materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS);
  const manifest = JSON.parse(readFileSync(new URL('../../../packages/dsh-gateway-backend-adapter/config/dsh-web-are-host-owned-graph-manifest.v1.json', import.meta.url), 'utf8'));
  await assert.rejects(() => verifyLinuxRuntimePackage(process.env.ARE_TEST_LINUX_FAILED_PACKAGE,
    {source_digest: source.closure_digest, dependency_digest: manifest.installed_package_set.package_set_sha256}),
  // These immutable archives predate the canonical storage export and the
  // explicit source-view seed. Current-source verification runs FIRST, so a
  // later-stage refusal cannot be claimed with obsolete package bytes.
  error => isCurrentSourceRefusal(error, source));
});

test('retained evidence-complete archive refuses at current source before newer ABI qualification', {
  skip: !process.env.ARE_TEST_LINUX_PRE_ABI_PACKAGE ? 'exact retained pre-ABI archive must be explicitly supplied' : false,
  timeout: 90_000,
}, async () => {
  const bytes = readFileSync(process.env.ARE_TEST_LINUX_PRE_ABI_PACKAGE);
  assert.equal(bytes.length, 77428294);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '636a10c5373d3afe3545fedf8b2c82b75eb8515d25c6360ac088be67027cf295');
  const source = materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS);
  const manifest = JSON.parse(readFileSync(new URL('../../../packages/dsh-gateway-backend-adapter/config/dsh-web-are-host-owned-graph-manifest.v1.json', import.meta.url), 'utf8'));
  await assert.rejects(() => verifyLinuxRuntimePackage(process.env.ARE_TEST_LINUX_PRE_ABI_PACKAGE,
    {source_digest: source.closure_digest, dependency_digest: manifest.installed_package_set.package_set_sha256,
      require_linux_runtime_requirements: true}), error => isCurrentSourceRefusal(error, source));
});

test('current native Linux artifact independently verifies and executes bundled backend without installation', {
  skip: !process.env.ARE_TEST_LINUX_PACKAGE ? 'an exact current build must be explicitly supplied' : false,
  timeout: 300_000,
}, async () => {
  const probe = process.env.ARE_TEST_COMPANION_PROJECTION_BINARY;
  assert.ok(probe, 'Actual package join requires an explicitly compiled production Rust probe.');
  const rendering = vm.createContext({setTimeout, clearTimeout,
    document: {documentElement: {dataset: {page: 'test'}}}, globalThis: {}});
  vm.runInContext(readFileSync(new URL('../ui/app.js', import.meta.url), 'utf8'), rendering);
  const labels = {prepared: 'Prepared · not admitted', admitted: 'Admitted · no lease recorded',
    leased: 'Lease recorded · worker unknown', 'partially-settled': 'Partially settled · history', settled: 'Settled · verified history'};
  let projections = 0;
  let projectionRefusals = 0;
  const project = snapshot => {
    const child = spawnSync(probe, ['--ignored', '--exact', 'product_evolution_projection_tests::read_projection_probe',
      '--nocapture', '--test-threads=1'], {input: JSON.stringify({schema_version: 'are.companion-product-evolution-probe/v1',
        kind: 'evolution', snapshot, root_configured: true}), encoding: 'utf8', timeout: 30_000, maxBuffer: 64 * 1024});
    assert.equal(child.status, 0, child.error?.code ?? child.stderr);
    const marker = 'ARE_PRODUCT_EVOLUTION_PROBE:';
    const lines = child.stdout.split('\n').filter(line => line.includes(marker)); assert.equal(lines.length, 1);
    return JSON.parse(lines[0].split(marker)[1]);
  };
  const on_evolution_observation = ({snapshot, expected_status}) => {
    const result = project(snapshot); assert.equal(result.ok, true, result.reason);
    assert.equal(rendering.compatibleEvolutionSnapshot(result.snapshot), true);
    const view = result.snapshot.suppliedEvidence;
    assert.equal(view.bindings[0].status, expected_status); assert.equal(view.workerLiveness, 'not-observed');
    assert.equal(rendering.compatibleSuppliedEvidence(view, true), true);
    let rows; rendering.paintEvolutionRows = (id, value) => {assert.equal(id, 'evolution-supplied-evidence'); rows = value;};
    rendering.paintSuppliedEvidence(view, true); assert.equal(rows[0][0], labels[expected_status]);
    assert.doesNotMatch(JSON.stringify(rows), /baseline_digest|response_digest|verdicts|worker:packaged/u);
    projections++;
    if (expected_status === 'prepared') {
      for (const [key, value] of [['worker_liveness', 'running'], ['authority_effect', 'apply']]) {
        const invalid = structuredClone(snapshot); invalid.supplied_evidence[key] = value;
        assert.deepEqual(project(invalid), {ok: false, reason: 'evolution.observation-incompatible'});
        projectionRefusals++;
      }
    }
  };
  const source = materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS);
  const manifest = JSON.parse(readFileSync(new URL('../../../packages/dsh-gateway-backend-adapter/config/dsh-web-are-host-owned-graph-manifest.v1.json', import.meta.url), 'utf8'));
  const nativeIdentities = independentlySelectedNativeIdentities();
  const result = await verifyLinuxRuntimePackage(process.env.ARE_TEST_LINUX_PACKAGE,
    {source_digest: source.closure_digest, dependency_digest: manifest.installed_package_set.package_set_sha256,
      native_binary_identities: nativeIdentities,
      supplied_evidence_fixture_root: fileURLToPath(new URL('../../../packages/evolution-runtime/evidence/interaction-learning-objective-cycle-v1/runtime/cycles/interaction-learning-objective-cycle-v1/', import.meta.url)),
      on_evolution_observation, require_linux_runtime_requirements: process.env.ARE_TEST_REQUIRE_LINUX_ABI === '1',
      require_debian_library_dependencies: process.env.ARE_TEST_REQUIRE_LINUX_DEBIAN === '1'});
  assert.equal(result.ok, true);
  assert.equal(result.installation_posture, 'extracted-not-installed');
  assert.equal(result.native_gui, 'not-launched');
  assert.equal(result.qualification, 'unqualified');
  assert.equal(result.native_binary_binding.posture, 'independently-bound');
  assert.deepEqual(result.native_binary_binding.binaries, nativeIdentities);
  assert.equal(result.finishing_evidence_files, 18);
  assert.equal(result.finishing_inspection_reads, 40);
  assert.equal(result.supplied_evidence.ok, true); assert.equal(projections, 18);
  assert.equal(projectionRefusals, 4);
  if (process.env.ARE_TEST_REQUIRE_LINUX_ABI === '1') {
    assert.equal(result.linux_runtime_requirements.glibc_minimum, '2.43');
    assert.ok(result.linux_runtime_requirements.elf_files.some(row => row.path.endsWith('libvips-cpp.so.8.18.6')));
    assert.ok(result.linux_runtime_requirements.elf_files.some(row => row.path.endsWith('/bin/landlock-run')));
    assert.equal(result.linux_runtime_requirements.qualification, 'unqualified');
  }
  if (process.env.ARE_TEST_REQUIRE_LINUX_DEBIAN === '1') {
    const r = result.linux_runtime_requirements;
    assert.equal(r.schema_version, 'are.companion-linux-runtime-requirements/v2');
    assert.equal(r.abi_version_needs.LIBATOMIC, '1.0');
    assert.equal(r.system_library_dependencies.length, r.required_system_sonames.length);
    assert.ok(r.debian_dependencies.some(value => value.startsWith('libatomic1 (>= ')));
  }
  console.log(JSON.stringify(result));
});

test('current physical archive refuses independently wrong dashboard or orb identity before backend qualification', {
  skip: !process.env.ARE_TEST_LINUX_PACKAGE ? 'an exact current build must be explicitly supplied' : false,
  timeout: 180_000,
}, async () => {
  const archive = process.env.ARE_TEST_LINUX_PACKAGE;
  const before = createHash('sha256').update(readFileSync(archive)).digest('hex');
  const source = materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS);
  const manifest = JSON.parse(readFileSync(new URL('../../../packages/dsh-gateway-backend-adapter/config/dsh-web-are-host-owned-graph-manifest.v1.json', import.meta.url), 'utf8'));
  const native = independentlySelectedNativeIdentities();
  for (const key of ['companion', 'orb']) {
    await assert.rejects(() => verifyLinuxRuntimePackage(archive, {source_digest: source.closure_digest,
      dependency_digest: manifest.installed_package_set.package_set_sha256,
      native_binary_identities: {...native, [key]: {...native[key], sha256: '0'.repeat(64)}},
      on_evolution_observation: () => assert.fail('Native mismatch must precede backend/Evolution execution.')}),
    error => error.code === 'ERR_ASSERTION' && error.operator === 'strictEqual'
      && error.message.startsWith(`package.native-binary-digest:${key}`)
      && error.actual === native[key].sha256 && error.expected === '0'.repeat(64));
  }
  assert.equal(createHash('sha256').update(readFileSync(archive)).digest('hex'), before);
});

test('retained v1 ABI archive refuses at current source before Debian dependency qualification', {
  skip: !process.env.ARE_TEST_LINUX_V1_ABI_PACKAGE ? 'exact retained v1 ABI archive required' : false,
  timeout: 90_000,
}, async () => {
  const bytes = readFileSync(process.env.ARE_TEST_LINUX_V1_ABI_PACKAGE);
  assert.equal(bytes.length, 77420830);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '487fba7141834d98f9accb6a3768cf2bd96cd6fb34903577f39d62e95aacd63b');
  const source = materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS);
  const manifest = JSON.parse(readFileSync(new URL('../../../packages/dsh-gateway-backend-adapter/config/dsh-web-are-host-owned-graph-manifest.v1.json', import.meta.url), 'utf8'));
  await assert.rejects(() => verifyLinuxRuntimePackage(process.env.ARE_TEST_LINUX_V1_ABI_PACKAGE,
    {source_digest: source.closure_digest, dependency_digest: manifest.installed_package_set.package_set_sha256,
      require_debian_library_dependencies: true}), error => isCurrentSourceRefusal(error, source));
});
