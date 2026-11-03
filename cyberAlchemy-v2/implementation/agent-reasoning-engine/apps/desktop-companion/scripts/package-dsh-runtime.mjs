import {spawnSync} from 'node:child_process';
import {chmodSync, closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync,
  realpathSync, rmSync, unlinkSync, writeFileSync} from 'node:fs';
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';

import {canonicalJson, currentRuntimeTuple, inventoryInstalledPackageSet, loadDshGraphManifest, sha256,
  verifyDshGraphManifest, verifyRuntimeTuple} from '../../../packages/dsh-gateway-backend-adapter/src/dsh-graph-manifest.mjs';
import {prepareDshGraphSuccessor} from '../../../packages/dsh-gateway-backend-adapter/scripts/prepare-graph-successor.mjs';
import {dshPackageBundleRoot, dshPackageSourceRef, PACKAGED_DSH_GRAPH_REF, readDshPackageFile,
  selectPackagedDshGraph} from '../../../packages/dsh-gateway-backend-adapter/src/packaged-graph-selection.mjs';

export const DEFAULT_DSH_DEPENDENCY_ROOT = fileURLToPath(new URL(
  '../../../packages/dsh-gateway-backend-adapter/', import.meta.url));
const MANIFEST = 'config/dsh-web-are-host-owned-graph-manifest.v1.json';
const within = (root, candidate) => {
  const path = relative(root, candidate);
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`));
};
const roots = (adapter, nodeModules = join(adapter, 'node_modules')) => ({
  adapter_root: adapter, node_modules_root: nodeModules,
  dsh_package_json: join(nodeModules, '@deepseek-ai/dsh/package.json'),
});

// Explicit child-process configuration only. Neither selection installs npm
// packages nor authorizes host activation. A foreign OS/ABI/libc graph refuses.
export function dshDependencySelection(environment = process.env) {
  const adapter_root = resolve(environment.ARE_COMPANION_DSH_DEPENDENCY_ROOT ?? DEFAULT_DSH_DEPENDENCY_ROOT);
  const review = environment.ARE_COMPANION_DSH_SOURCE_REVIEW;
  if (review !== undefined && (typeof review !== 'string' || !review)) throw new Error('companion.dsh-review-selection-invalid');
  return {adapter_root, manifest_path: resolve(environment.ARE_COMPANION_DSH_DEPENDENCY_MANIFEST
    ?? join(adapter_root, MANIFEST)), ...(review === undefined ? {} : {review_path: resolve(review)})};
}

export async function inspectDshRuntimeSource(selection = dshDependencySelection()) {
  let manifest = await loadDshGraphManifest(selection.manifest_path);
  if (!verifyRuntimeTuple(manifest.runtime).ok) {
    throw new Error('companion.dsh-runtime-mismatch: select an independently verified dependency root and manifest for this native Node/OS/ABI/libc; no download or repinning was attempted');
  }
  const adapter = realpathSync(selection.adapter_root);
  if (!lstatSync(join(adapter, 'node_modules')).isDirectory()) throw new Error('companion.dsh-dependency-root-invalid');
  let verified;
  let source_provenance;
  const parent_ref = dshPackageSourceRef(adapter, selection.manifest_path);
  if (Object.hasOwn(selection, 'review_path')) {
    const review_ref = dshPackageSourceRef(adapter, selection.review_path);
    const prepared = await prepareDshGraphSuccessor({parent_path: selection.manifest_path,
      review_path: selection.review_path, roots: roots(adapter)});
    manifest = prepared.manifest; verified = prepared.receipt.verification;
    source_provenance = {kind: 'reviewed-successor', parent_ref,
      parent_file_sha256: prepared.receipt.parent_file_sha256, review_ref,
      review_file_sha256: prepared.receipt.review_sha256};
  } else {
    verified = await verifyDshGraphManifest(manifest, {roots: roots(adapter)});
    source_provenance = {kind: 'pinned-manifest', manifest_ref: parent_ref,
      manifest_file_sha256: sha256(readDshPackageFile(selection.manifest_path))};
  }
  if (!verified.ok) throw new Error(`companion.dsh-source-unverified:${verified.reason_codes.join(',')}`);
  return {adapter_root: adapter, manifest, verified, source_provenance};
}

export async function inspectPackagedDshRuntime({adapter_root, bundle_root, dependency_receipt}) {
  const selected = selectPackagedDshGraph({adapter_root, bundle_root, dependency_receipt});
  // Artifact selection is a distinct schema boundary, not a retry/fallback
  // through source-build selection or current checkout environment variables.
  const manifest = await loadDshGraphManifest(selected.manifest_path);
  const verified = await verifyDshGraphManifest(manifest, {roots: roots(adapter_root)});
  if (!verified.ok) throw new Error(`companion.dsh-copy-unverified:${verified.reason_codes.join(',')}`);
  const r = dependency_receipt;
  if (r.manifest_id !== manifest.manifest_id || r.manifest_digest !== manifest.material_digest
    || canonicalJson(r.runtime) !== canonicalJson(verified.runtime)
    || ['package_set_sha256', 'package_instances', 'file_count', 'byte_count', 'native_file_count'].some(key => r[key] !== verified[key])
    || r.private_patch_file_count !== 12 || r.implicit_download !== false
    || r.callback_origin !== 'unproved' || r.serving_graph_lock !== 'not-established') {
    throw new Error('companion.dsh-dependency-receipt-mismatch');
  }
  return {adapter_root, manifest, verified, selected};
}

export async function materializeDshRuntimeDependencies(targetAdapter, selection = dshDependencySelection()) {
  const target = resolve(targetAdapter);
  // Distribution construction supplies this existing, isolated adapter root.
  // Refuse redirected output and any existing dependency tree before hashing.
  if (!lstatSync(target).isDirectory() || realpathSync(target) !== target) {
    throw new Error('companion.dsh-output-invalid');
  }
  const destination = join(target, 'node_modules');
  try { lstatSync(destination); throw new Error('companion.dsh-output-exists'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const bundleRoot = dshPackageBundleRoot(target);
  if (realpathSync(bundleRoot) !== bundleRoot) throw new Error('companion.dsh-output-invalid');
  const graphPath = join(bundleRoot, PACKAGED_DSH_GRAPH_REF);
  try {lstatSync(graphPath); throw new Error('companion.dsh-graph-output-exists');}
  catch (error) {if (error.code !== 'ENOENT') throw error;}
  const inspected = await inspectDshRuntimeSource(selection);
  if (within(inspected.adapter_root, target) || within(target, inspected.adapter_root)) {
    throw new Error('companion.dsh-output-source-overlap');
  }
  const inventory = await inventoryInstalledPackageSet(join(inspected.adapter_root, 'node_modules'));
  // Exclusive creation, not rename-over-existing publication. The complete
  // native artifact is built only after this generated tree verifies.
  mkdirSync(destination);
  let graphCreated = false;
  try {
    for (const row of inventory.rows) {
      const packageTarget = resolve(destination, row.locator);
      if (!within(destination, packageTarget)) throw new Error('companion.dsh-package-path-invalid');
      mkdirSync(packageTarget, {recursive: true});
      for (const entry of inventory.trees.get(row.locator).entries) {
        const output = resolve(packageTarget, entry.path);
        if (!within(packageTarget, output)) throw new Error('companion.dsh-file-path-invalid');
        if (entry.kind === 'directory') mkdirSync(output, {recursive: true});
        else {
          const before = lstatSync(entry.absolute);
          if (!before.isFile() || before.size !== entry.size) throw new Error('companion.dsh-source-changed');
          mkdirSync(dirname(output), {recursive: true});
          copyFileSync(entry.absolute, output);
          chmodSync(output, before.mode & 0o777);
        }
      }
    }
    const verified = await verifyDshGraphManifest(inspected.manifest, {roots: roots(target)});
    if (!verified.ok) throw new Error(`companion.dsh-copy-unverified:${verified.reason_codes.join(',')}`);
    const script = join(target, 'scripts/apply-private-dsh-session-patch.mjs');
    if (!existsSync(script)) throw new Error('companion.dsh-patch-verifier-missing');
    const checked = spawnSync(process.execPath, [script, '--check'], {
      cwd: target, encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024, windowsHide: true,
    });
    if (checked.error || checked.status !== 0) throw new Error('companion.dsh-copied-private-patch-unverified');
    const patch = JSON.parse(checked.stdout);
    if (patch.schema_version !== 'are.private-dsh-graph-patch/v2' || patch.mode !== 'check'
      || patch.files.length !== 12 || patch.files.some(file => file.previous_state !== 'patched')) {
      throw new Error('companion.dsh-copied-private-patch-invalid');
    }
    const graphBytes = Buffer.from(`${canonicalJson(inspected.manifest)}\n`);
    const fd = openSync(graphPath, 'wx', 0o644);
    graphCreated = true;
    try {writeFileSync(fd, graphBytes);} finally {closeSync(fd);}
    const receipt = Object.freeze({schema_version: 'are.companion-dsh-dependency-bundle/v2',
      manifest_id: inspected.manifest.manifest_id, manifest_digest: inspected.manifest.material_digest,
      graph_ref: PACKAGED_DSH_GRAPH_REF, graph_file_sha256: sha256(graphBytes),
      source_provenance: inspected.source_provenance,
      runtime: currentRuntimeTuple(), package_set_sha256: verified.package_set_sha256,
      package_instances: verified.package_instances, file_count: verified.file_count,
      byte_count: verified.byte_count, native_file_count: verified.native_file_count,
      private_patch_file_count: patch.files.length,
      lockfile_sha256: patch.dependency.package_lock_sha256,
      dependency_delivery: 'offline-manifest-verified-copy',
      excluded_npm_metadata: ['node_modules/.bin', 'node_modules/.package-lock.json'],
      implicit_download: false, qualification: 'unqualified',
      callback_origin: verified.callback_origin, serving_graph_lock: verified.serving_graph_lock,
      authority_effect: 'none'});
    selectPackagedDshGraph({adapter_root: target, bundle_root: bundleRoot, dependency_receipt: receipt});
    return receipt;
  } catch (error) {
    // This call exclusively created this exact generated tree. Never remove
    // the selected source root, a pre-existing target, or private state.
    rmSync(destination, {recursive: true, force: true});
    if (graphCreated) unlinkSync(graphPath);
    throw error;
  }
}
