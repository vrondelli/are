import {closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync} from 'node:fs';
import {isAbsolute, join, relative, resolve, sep} from 'node:path';
import {canonicalJson, MAX_MANIFEST_BYTES, parseDshGraphManifest, sha256} from './dsh-graph-manifest.mjs';
import {deriveReviewedDshGraphSuccessor} from '../scripts/prepare-graph-successor.mjs';

export const PACKAGED_DSH_GRAPH_REF = 'dsh-dependency-graph.v1.json';
export const LEGACY_DSH_GRAPH_REF = 'config/dsh-web-are-host-owned-graph-manifest.v1.json';
const fail = reason => {throw new Error(`dsh-package.${reason}`);};
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const keys = (value, expected) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join(',') === [...expected].sort().join(',');

export function readDshPackageFile(path, maximum = MAX_MANIFEST_BYTES) {
  const before = lstatSync(path);
  if (!before.isFile() || before.size > maximum) fail('input-invalid');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > maximum || stat.dev !== before.dev || stat.ino !== before.ino) fail('input-invalid');
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (count === 0) break;
      offset += count;
    }
    if (offset !== stat.size) fail('input-changed');
    return bytes.subarray(0, offset);
  } finally {closeSync(fd);}
}

export function dshPackageBundleRoot(adapterRoot) {
  const adapter = resolve(adapterRoot);
  const suffix = join('cyberAlchemy-v2', 'implementation', 'agent-reasoning-engine',
    'packages', 'dsh-gateway-backend-adapter');
  if (!adapter.endsWith(`${sep}${suffix}`)) fail('layout-invalid');
  const root = resolve(adapter, '../../../../../..');
  if (root === resolve(root, '..')) fail('layout-invalid');
  return root;
}

export function dshPackageSourceRef(adapterRoot, path) {
  const ref = relative(realpathSync(adapterRoot), realpathSync(path)).split(sep).join('/');
  if (!/^config\/[A-Za-z0-9._/-]+\.json$/u.test(ref)
    || ref.split('/').some(part => !part || part === '.' || part === '..')) fail('source-reference-invalid');
  return ref;
}

function sourcePath(adapterRoot, ref) {
  // Validate the lexical contract before resolving any caller-selected path.
  if (typeof ref !== 'string' || !/^config\/[A-Za-z0-9._/-]+\.json$/u.test(ref)
    || ref.split('/').some(part => !part || part === '.' || part === '..')) fail('source-reference-invalid');
  const path = join(adapterRoot, ref);
  if (dshPackageSourceRef(adapterRoot, path) !== ref) fail('source-reference-invalid');
  return path;
}

// Resolves and proves delivery identity, not runtime/package verification or
// permission. Native Host still performs its complete existing graph checks.
export function selectPackagedDshGraph({adapter_root, bundle_root = dshPackageBundleRoot(adapter_root), dependency_receipt}) {
  const r = dependency_receipt;
  if (!r || r.authority_effect !== 'none' || r.qualification !== 'unqualified') fail('receipt-invalid');
  if (r.schema_version === 'are.companion-dsh-dependency-bundle/v1') {
    if (['graph_ref', 'graph_file_sha256', 'source_provenance'].some(key => Object.hasOwn(r, key))) fail('receipt-downgrade');
    return {manifest_path: join(adapter_root, LEGACY_DSH_GRAPH_REF), delivery: 'legacy-ancestor', source_provenance: null};
  }
  if (r.schema_version !== 'are.companion-dsh-dependency-bundle/v2'
    || r.graph_ref !== PACKAGED_DSH_GRAPH_REF || !digest(r.graph_file_sha256)
    || !digest(r.manifest_digest) || typeof r.manifest_id !== 'string') fail('receipt-invalid');
  const root = realpathSync(bundle_root);
  if (root !== resolve(bundle_root) || !lstatSync(root).isDirectory()) fail('bundle-root-invalid');
  const manifest_path = join(root, PACKAGED_DSH_GRAPH_REF);
  const bytes = readDshPackageFile(manifest_path);
  if (sha256(bytes) !== r.graph_file_sha256) fail('graph-file-mismatch');
  const manifest = parseDshGraphManifest(bytes);
  if (manifest.manifest_id !== r.manifest_id || manifest.material_digest !== r.manifest_digest) fail('graph-identity-mismatch');
  const p = r.source_provenance;
  let expected;
  if (p?.kind === 'reviewed-successor') {
    if (!keys(p, ['kind', 'parent_ref', 'parent_file_sha256', 'review_ref', 'review_file_sha256'])
      || !digest(p.parent_file_sha256) || !digest(p.review_file_sha256)) fail('provenance-invalid');
    const parent = readDshPackageFile(sourcePath(adapter_root, p.parent_ref));
    const review = readDshPackageFile(sourcePath(adapter_root, p.review_ref), 64 * 1024);
    if (sha256(parent) !== p.parent_file_sha256 || sha256(review) !== p.review_file_sha256) fail('provenance-file-mismatch');
    expected = deriveReviewedDshGraphSuccessor(parent, review).manifest;
  } else if (p?.kind === 'pinned-manifest') {
    if (!keys(p, ['kind', 'manifest_ref', 'manifest_file_sha256']) || !digest(p.manifest_file_sha256)) fail('provenance-invalid');
    const original = readDshPackageFile(sourcePath(adapter_root, p.manifest_ref));
    if (sha256(original) !== p.manifest_file_sha256) fail('provenance-file-mismatch');
    expected = parseDshGraphManifest(original);
  } else fail('provenance-invalid');
  if (canonicalJson(manifest) !== canonicalJson(expected)) fail('derived-graph-mismatch');
  return {manifest_path, manifest, delivery: 'receipt-bound-graph', source_provenance: p};
}

export function selectDshRuntimeBundleGraph({adapter_root, runtime_bundle_path}) {
  if (typeof runtime_bundle_path !== 'string' || !isAbsolute(runtime_bundle_path)) fail('bundle-path-invalid');
  const bundle = JSON.parse(readDshPackageFile(runtime_bundle_path));
  if (bundle.schema_version !== 'are.companion-runtime-bundle/v1' || bundle.authority_effect !== 'none'
    || bundle.qualification !== 'unqualified' || !digest(bundle.source_closure_digest)
    || !Array.isArray(bundle.source_selection) || bundle.source_selection.some(value => typeof value !== 'string')) fail('bundle-invalid');
  const root = dshPackageBundleRoot(adapter_root);
  if (realpathSync(runtime_bundle_path) !== join(root, 'runtime-bundle.json')) fail('bundle-path-invalid');
  const selected = selectPackagedDshGraph({adapter_root, bundle_root: root, dependency_receipt: bundle.dsh_dependencies});
  if (selected.source_provenance?.kind !== 'reviewed-successor') fail('reviewed-successor-required');
  return selected;
}
