import {createHash} from 'node:crypto';
import {closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync,
  realpathSync, rmSync, rmdirSync, writeFileSync} from 'node:fs';
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileRepositoryRuntimeBundle, loadVerifiedRepositoryRuntimeBundle}
  from '../../../packages/codex-app-server-wrapper/src/repository-runtime-bundle.mjs';
import {digestValue, deepFreeze} from '../../../packages/codex-app-server-wrapper/src/canonical.mjs';
import {installedSuccessorBinaryExpectation}
  from '../../../packages/codex-app-server-wrapper/src/installed-successor-binding.mjs';

const PRODUCT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const CODEX_PACKAGE_CANDIDATE = 'installed-alpha17';
export const CODEX_PACKAGE_PROFILE_REF = 'packages/codex-app-server-wrapper/profiles/repository-codex-0162-alpha17.candidate.json';
export const CODEX_PACKAGE_SELECTION_REF = 'managed-runtime/codex-0162-alpha17.selection.json';
export const CODEX_PACKAGE_BUNDLE_REF = 'managed-runtime/codex-0162-alpha17.runtime.json';
const PROFILE_SHA = '6484e502714ed1eaec7da10b9404b2e1f7124381b47884c737436381a11a3896';
// Exact normalized profile, including disabled features and durable path projection.
// A changed source/default requires a reviewed successor, not an automatic repin.
const RUNTIME_PROFILE_SHA = 'ff3b75a9a2800d19cfa069790129570f584be2334e5fb0e2396ce5aaccd70624';
const BUNDLE_ID = 'are.companion-codex-0162-alpha17-candidate/v1';
const SCHEMA = 'are.companion-codex-runtime-selection/v1';
const RUNTIME_MODULE_REFS = ['managed-input-preflight.mjs', 'package-codex-runtime.mjs', 'run-managed-package.mjs']
  .map(name => 'apps/desktop-companion/scripts/' + name);
const LOGICAL_PRODUCT = 'cyberAlchemy-v2/implementation/agent-reasoning-engine/';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = reason => {throw new Error('companion.codex-' + reason);};
const within = (root, path) => {
  const rest = relative(root, path);
  return rest === '' || (!isAbsolute(rest) && rest !== '..' && !rest.startsWith('..' + sep));
};
const same = (a, b) => ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs', 'mode'].every(key => a[key] === b[key]);

// Bounded descriptor reads; no executable, provider, listener or user home access.
function readBounded(root, reference, maximum) {
  let fd;
  try {
    if (!isAbsolute(root) || realpathSync(root) !== root || !lstatSync(root).isDirectory()) fail('root-invalid');
    let target = root;
    for (const part of reference.split('/')) {
      target = join(target, part);
      if (lstatSync(target).isSymbolicLink()) fail('source-redirected');
    }
    fd = openSync(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const before = fstatSync(fd);
    if (!before.isFile() || before.size < 1 || before.size > maximum) fail('source-limit');
    const bytes = Buffer.alloc(before.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const n = readSync(fd, bytes, count, bytes.length - count, null);
      if (!n) break;
      count += n;
    }
    if (count !== before.size || !same(before, fstatSync(fd)) || !same(before, lstatSync(target))) fail('source-changed');
    return bytes.subarray(0, count);
  } catch (error) {
    if (error.message?.startsWith('companion.codex-')) throw error;
    fail('source-unavailable');
  } finally {if (fd !== undefined) closeSync(fd);}
}

/** Build-time opt-in only. Runtime readers never consult environment selection. */
export function codexRuntimeSelection(environment = process.env) {
  const value = environment.ARE_COMPANION_CODEX_RUNTIME_CANDIDATE;
  if (value === undefined) return null;
  if (value !== CODEX_PACKAGE_CANDIDATE) fail('candidate-unselected');
  return Object.freeze({candidate_id: value});
}

function selected(value) {
  if (!value || Object.keys(value).length !== 1 || value.candidate_id !== CODEX_PACKAGE_CANDIDATE)
    fail('candidate-unselected');
}

function selectionMaterial(bundle, bytes, runtimeModules) {
  if (bundle?.bundle_id !== BUNDLE_ID || digestValue(bundle?.runtime_profile) !== RUNTIME_PROFILE_SHA
    || bundle.authority_effect !== 'none') fail('runtime-profile-unreviewed');
  if (!Array.isArray(runtimeModules) || runtimeModules.length !== RUNTIME_MODULE_REFS.length
    || runtimeModules.some((row, index) => !row || Object.keys(row).sort().join(',') !== 'bytes,path,sha256'
      || row.path !== LOGICAL_PRODUCT + RUNTIME_MODULE_REFS[index]
      || !Number.isSafeInteger(row.bytes) || row.bytes < 1 || row.bytes > 128 * 1024
      || !/^[0-9a-f]{64}$/u.test(row.sha256 ?? ''))) fail('runtime-modules-invalid');
  return {
    schema_version: SCHEMA, candidate_id: CODEX_PACKAGE_CANDIDATE,
    selected_client: 'are-owned-controlled-client', profile_id: 'are-owned-codex-0162-alpha17-candidate',
    profile_source_ref: 'are:' + CODEX_PACKAGE_PROFILE_REF, source_profile_sha256: PROFILE_SHA,
    runtime_profile_sha256: RUNTIME_PROFILE_SHA, runtime_bundle_ref: CODEX_PACKAGE_BUNDLE_REF,
    runtime_bundle_sha256: hash(bytes), runtime_bundle_digest: bundle.bundle_digest,
    decision_profile_digest: bundle.decision_profile_digest, policy_bundle_digest: bundle.policy_bundle_digest,
    source_epoch_digest: bundle.source_epoch_digest,
    expected_codex_version: installedSuccessorBinaryExpectation.version,
    expected_binary_platform: installedSuccessorBinaryExpectation.platform,
    expected_binary_sha256: installedSuccessorBinaryExpectation.sha256,
    feature_posture: 'minimum-candidate-semantic-intent-evolution-disabled',
    runtime_modules: runtimeModules,
    frozen_finishing_selection_replaced: false, native_process_started: false,
    installed_qualification: false, whole_product_qualified: false,
    qualification: 'unqualified', authority_effect: 'none',
  };
}

/** Source construction compiles once from verified repository sources. */
export function inspectCodexRuntimeSource(selection, {platform = process.platform, arch = process.arch} = {}) {
  if (selection === null) return null;
  selected(selection);
  if (platform !== 'linux' || arch !== 'x64') fail('candidate-native-platform-unobserved');
  const profileBytes = readBounded(PRODUCT_ROOT, CODEX_PACKAGE_PROFILE_REF, 65536);
  if (hash(profileBytes) !== PROFILE_SHA) fail('candidate-profile-drift');
  const compiled = compileRepositoryRuntimeBundle({profile_path: join(PRODUCT_ROOT, CODEX_PACKAGE_PROFILE_REF),
    policy_bundle_path: join(PRODUCT_ROOT, 'packages/request-decision-router/profiles/cyberalchemy-route-pack-v1.json'),
    repository_root: resolve(PRODUCT_ROOT, '../../..'), bundle_id: BUNDLE_ID});
  if (!compiled.ok) fail('candidate-context-unverified');
  const bundle_bytes = Buffer.from(JSON.stringify(compiled.value, null, 2) + '\n');
  const runtimeModules = RUNTIME_MODULE_REFS.map(ref => {
    const bytes = readBounded(PRODUCT_ROOT, ref, 128 * 1024);
    return {path: LOGICAL_PRODUCT + ref, bytes: bytes.length, sha256: hash(bytes)};
  });
  const material = selectionMaterial(compiled.value, bundle_bytes, runtimeModules);
  const record = deepFreeze({...material, selection_digest: digestValue(material)});
  return {record, bundle_bytes};
}

/** Independent closed package read; no source compiler or checkout fallback. */
export function loadPackagedCodexRuntime({bundle_root, selection_path, runtime_root,
  require_artifact_metadata = false} = {}) {
  if (typeof bundle_root !== 'string' || !isAbsolute(bundle_root)
    || selection_path !== join(bundle_root, CODEX_PACKAGE_SELECTION_REF)
    || typeof runtime_root !== 'string' || !isAbsolute(runtime_root)) fail('package-selection-path-invalid');
  const selectionBytes = readBounded(bundle_root, CODEX_PACKAGE_SELECTION_REF, 65536);
  const bundleBytes = readBounded(bundle_root, CODEX_PACKAGE_BUNDLE_REF, 16 * 1024 * 1024);
  let record, bundle;
  try {record = JSON.parse(selectionBytes); bundle = JSON.parse(bundleBytes);}
  catch {fail('package-json-invalid');}
  let material;
  try {material = selectionMaterial(bundle, bundleBytes, record?.runtime_modules);}
  catch {fail('runtime-profile-unreviewed');}
  const expected = {...material, selection_digest: digestValue(material)};
  // Exact equality rejects unknown fields, changed pins, paths, mode and claims,
  // even when the archive recomputes its own unsigned digest.
  if (digestValue(record) !== digestValue(expected)) fail('package-selection-mismatch');
  for (const row of record.runtime_modules) {
    const bytes = readBounded(bundle_root, row.path, 128 * 1024);
    if (bytes.length !== row.bytes || hash(bytes) !== row.sha256) fail('runtime-module-drift');
  }
  if (require_artifact_metadata) {
    let metadata;
    try {metadata = JSON.parse(readBounded(dirname(bundle_root), 'runtime-bundle.json', 1024 * 1024));}
    catch {fail('artifact-metadata-unavailable');}
    if (metadata?.schema_version !== 'are.companion-runtime-bundle/v1'
      || metadata.authority_effect !== 'none' || metadata.qualification !== 'unqualified'
      || !Object.hasOwn(metadata, 'codex_runtime_candidate')
      || digestValue(metadata.codex_runtime_candidate) !== digestValue(artifactReceipt(record, selectionBytes))
      || !/^[0-9a-f]{64}$/u.test(metadata.source_closure_digest ?? '')
      || metadata.finishing_evidence?.source_closure_digest !== metadata.source_closure_digest)
      fail('artifact-selection-mismatch');
  }
  const runtimeBundlePath = join(bundle_root, CODEX_PACKAGE_BUNDLE_REF);
  let loaded;
  try {loaded = loadVerifiedRepositoryRuntimeBundle(runtimeBundlePath,
    {runtime_root, runtime_subdirectory: '.'});}
  catch {fail('package-bundle-unverified');}
  if (!loaded.ok || loaded.bundle_digest !== record.runtime_bundle_digest) fail('package-bundle-unverified');
  if (hash(readBounded(bundle_root, CODEX_PACKAGE_BUNDLE_REF, 16 * 1024 * 1024)) !== record.runtime_bundle_sha256
    || hash(readBounded(bundle_root, CODEX_PACKAGE_SELECTION_REF, 65536)) !== hash(selectionBytes)) fail('source-changed');
  return Object.freeze({record: deepFreeze(record), loaded, runtime_bundle_path: runtimeBundlePath,
    selection_path, companion_artifact_binding_verified: require_artifact_metadata,
    binary_invocation_attempted: false, authority_effect: 'none'});
}

function artifactReceipt(record, selectionBytes) {
  return {schema_version: 'are.companion-codex-runtime-artifact/v1',
    selection_ref: CODEX_PACKAGE_SELECTION_REF, selection_sha256: hash(selectionBytes),
    runtime_bundle_ref: CODEX_PACKAGE_BUNDLE_REF, candidate_id: record.candidate_id,
    runtime_modules_digest: digestValue(record.runtime_modules),
    runtime_bundle_digest: record.runtime_bundle_digest, expected_codex_version: record.expected_codex_version,
    qualification: 'unqualified', authority_effect: 'none'};
}

/** Exclusive supplement to <installer>/are. Leaves the canonical finishing
 * supplement untouched. Only this call's files/directories may be rolled back.
 */
export function materializeCodexRuntime(directory, prepared) {
  if (prepared === null) return null;
  const root = resolve(directory);
  if (root !== directory || realpathSync(root) !== root || !lstatSync(root).isDirectory()
    || within(PRODUCT_ROOT, root) || within(root, PRODUCT_ROOT)) fail('output-invalid');
  if (!Buffer.isBuffer(prepared?.bundle_bytes) || prepared.bundle_bytes.length > 16 * 1024 * 1024) fail('prepared-invalid');
  let material;
  try {material = selectionMaterial(JSON.parse(prepared.bundle_bytes), prepared.bundle_bytes, prepared.record?.runtime_modules);}
  catch {fail('prepared-invalid');}
  if (digestValue(prepared.record) !== digestValue({...material, selection_digest: digestValue(material)})) fail('prepared-invalid');
  const targets = [CODEX_PACKAGE_BUNDLE_REF, CODEX_PACKAGE_SELECTION_REF].map(ref => join(root, ref));
  const directories = [];
  function parents(path, create = false) {
    let current = root;
    for (const part of relative(root, dirname(path)).split(sep).filter(Boolean)) {
      current = join(current, part);
      let stat;
      try {stat = lstatSync(current);}
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        if (!create) continue;
        mkdirSync(current); directories.push(current); stat = lstatSync(current);
      }
      if (!stat.isDirectory() || stat.isSymbolicLink()) fail('output-redirected');
    }
  }
  for (const path of targets) {
    parents(path);
    try {lstatSync(path); fail('output-exists');}
    catch (error) {if (error.code !== 'ENOENT') throw error;}
  }
  const modules = prepared.record.runtime_modules.map((row, index) => {
    const bytes = readBounded(PRODUCT_ROOT, RUNTIME_MODULE_REFS[index], 128 * 1024);
    if (bytes.length !== row.bytes || hash(bytes) !== row.sha256) fail('runtime-source-changed');
    const path = join(root, row.path);
    parents(path);
    let existing = false;
    try {
      lstatSync(path); existing = true;
      const copied = readBounded(root, row.path, 128 * 1024);
      if (hash(copied) !== row.sha256 || copied.length !== row.bytes) fail('output-exists');
    } catch (error) {if (error.code !== 'ENOENT') throw error;}
    return {path, bytes, existing};
  });
  const created = [];
  try {
    const values = [prepared.bundle_bytes, Buffer.from(JSON.stringify(prepared.record, null, 2) + '\n')];
    const writes = targets.map((path, i) => ({path, bytes: values[i]}))
      .concat(modules.filter(row => !row.existing));
    for (const {path, bytes} of writes) {
      parents(path, true);
      const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o644);
      created.push(path);
      try {writeFileSync(fd, bytes);} finally {closeSync(fd);}
    }
    const verified = loadPackagedCodexRuntime({bundle_root: root,
      selection_path: targets[1], runtime_root: resolve(root, '../candidate-verification-state')});
    return Object.freeze(artifactReceipt(verified.record, values[1]));
  } catch (error) {
    for (const path of created.reverse()) rmSync(path, {force: true});
    for (const path of directories.reverse()) {try {rmdirSync(path);} catch { /* Preserve unrelated concurrent contents. */ }}
    throw error;
  }
}

// Open Questions: docs/MANAGED-SUCCESSOR-PACKAGE-2026-10-10.md owns native
// Windows selection, full-feature successor composition and installed acceptance.
