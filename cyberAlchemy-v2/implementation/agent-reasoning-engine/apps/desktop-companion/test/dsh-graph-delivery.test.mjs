import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync,
  symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

import {materializeStandaloneDistribution} from '../../../src/distribution.mjs';
import {COMPANION_RUNTIME_SOURCE_OPTIONS} from '../../../src/product.mjs';
import {canonicalJson, materialDigest, sha256} from '../../../packages/dsh-gateway-backend-adapter/src/dsh-graph-manifest.mjs';
import {deriveReviewedDshGraphSuccessor} from '../../../packages/dsh-gateway-backend-adapter/scripts/prepare-graph-successor.mjs';
import {parseDshWebHostArgs} from '../../../packages/dsh-gateway-backend-adapter/bin/are-dsh-web-host.mjs';
import {dshPackageBundleRoot, LEGACY_DSH_GRAPH_REF, PACKAGED_DSH_GRAPH_REF, readDshPackageFile,
  selectDshRuntimeBundleGraph, selectPackagedDshGraph} from '../../../packages/dsh-gateway-backend-adapter/src/packaged-graph-selection.mjs';
import {DEFAULT_DSH_DEPENDENCY_ROOT, dshDependencySelection, inspectDshRuntimeSource,
  inspectPackagedDshRuntime, materializeDshRuntimeDependencies} from '../scripts/package-dsh-runtime.mjs';

const reviewRef = 'config/dsh-host-owned-successor-review-2026-10-10-lifecycle.candidate.json';
const reviewed = dshDependencySelection({ARE_COMPANION_DSH_SOURCE_REVIEW: join(DEFAULT_DSH_DEPENDENCY_ROOT, reviewRef)});
const parentBytes = readFileSync(reviewed.manifest_path);
const reviewBytes = readFileSync(reviewed.review_path);
const candidate = deriveReviewedDshGraphSuccessor(parentBytes, reviewBytes).manifest;
const graphBytes = Buffer.from(`${canonicalJson(candidate)}\n`);
const clone = value => JSON.parse(JSON.stringify(value));
const adapterIn = root => join(root, 'are/cyberAlchemy-v2/implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter');
const fresh = () => mkdtempSync(join(tmpdir(), 'are-dsh-delivery-'));

function fixture() {
  const root = fresh();
  const adapter = adapterIn(root);
  mkdirSync(join(adapter, 'config'), {recursive: true});
  copyFileSync(reviewed.manifest_path, join(adapter, LEGACY_DSH_GRAPH_REF));
  copyFileSync(reviewed.review_path, join(adapter, reviewRef));
  writeFileSync(join(root, PACKAGED_DSH_GRAPH_REF), graphBytes);
  // Delivery-only fixture. Complete dependency/source verification is exercised
  // by the physical extraction test below, not inferred from these JSON fields.
  const receipt = {schema_version: 'are.companion-dsh-dependency-bundle/v2',
    graph_ref: PACKAGED_DSH_GRAPH_REF, graph_file_sha256: sha256(graphBytes),
    manifest_id: candidate.manifest_id, manifest_digest: candidate.material_digest,
    source_provenance: {kind: 'reviewed-successor', parent_ref: LEGACY_DSH_GRAPH_REF,
      parent_file_sha256: sha256(parentBytes), review_ref: reviewRef,
      review_file_sha256: sha256(reviewBytes)}, qualification: 'unqualified', authority_effect: 'none'};
  const bundle = {schema_version: 'are.companion-runtime-bundle/v1',
    source_closure_digest: 'a'.repeat(64), source_selection: ['dsh-gateway-backend-adapter'],
    dsh_dependencies: receipt, qualification: 'unqualified', authority_effect: 'none'};
  const path = join(root, 'runtime-bundle.json');
  writeFileSync(path, JSON.stringify(bundle));
  return {root, adapter, receipt, bundle, path};
}
function selected(f, receipt = f.receipt) {
  return selectPackagedDshGraph({adapter_root: f.adapter, bundle_root: f.root, dependency_receipt: receipt});
}

test('fixed delivered graph independently reconstructs the reviewed successor and preserves its ancestor', () => {
  const f = fixture();
  try {
    assert.equal(dshPackageBundleRoot(f.adapter), f.root);
    assert.deepEqual(selected(f).manifest, candidate);
    assert.equal(selected(f).delivery, 'receipt-bound-graph');
    assert.equal(selectDshRuntimeBundleGraph({adapter_root: f.adapter, runtime_bundle_path: f.path}).manifest_path,
      join(f.root, PACKAGED_DSH_GRAPH_REF));
    assert.deepEqual(readFileSync(join(f.adapter, LEGACY_DSH_GRAPH_REF)), parentBytes);
  } finally {rmSync(f.root, {recursive: true, force: true});}
});

const invalidReceipts = [
  ['unknown schema', r => {r.schema_version = 'future';}, 'receipt-invalid'],
  ['authority promotion', r => {r.authority_effect = 'approved';}, 'receipt-invalid'],
  ['qualification promotion', r => {r.qualification = 'qualified';}, 'receipt-invalid'],
  ['arbitrary graph path', r => {r.graph_ref = '../other.json';}, 'receipt-invalid'],
  ['file digest', r => {r.graph_file_sha256 = '0'.repeat(64);}, 'graph-file-mismatch'],
  ['material digest', r => {r.manifest_digest = '0'.repeat(64);}, 'graph-identity-mismatch'],
  ['manifest name', r => {r.manifest_id += '-wrong';}, 'graph-identity-mismatch'],
  ['unknown provenance', r => {r.source_provenance.kind = 'accept-current';}, 'provenance-invalid'],
  ['extra provenance key', r => {r.source_provenance.ignore = true;}, 'provenance-invalid'],
  ['changed parent binding', r => {r.source_provenance.parent_file_sha256 = '0'.repeat(64);}, 'provenance-file-mismatch'],
  ['changed review binding', r => {r.source_provenance.review_file_sha256 = '0'.repeat(64);}, 'provenance-file-mismatch'],
  ['escaping source reference', r => {r.source_provenance.review_ref = '../../runtime-bundle.json';}, 'source-reference-invalid'],
  ['receipt downgrade', r => {r.schema_version = 'are.companion-dsh-dependency-bundle/v1';}, 'receipt-downgrade'],
];
for (const [name, change, reason] of invalidReceipts) test(`delivered selection refuses ${name}`, () => {
  const f = fixture();
  try {
    const r = clone(f.receipt); change(r);
    assert.throws(() => selected(f, r), new RegExp(`dsh-package\\.${reason}`, 'u'));
    assert.deepEqual(readFileSync(join(f.adapter, LEGACY_DSH_GRAPH_REF)), parentBytes);
  } finally {rmSync(f.root, {recursive: true, force: true});}
});

test('self-consistent edited graph still refuses when it differs from the independently derived review', () => {
  const f = fixture();
  try {
    const changed = clone(candidate); changed.manifest_id += '-edited';
    changed.material_digest = materialDigest(changed);
    const bytes = Buffer.from(`${canonicalJson(changed)}\n`);
    writeFileSync(join(f.root, PACKAGED_DSH_GRAPH_REF), bytes);
    const r = {...f.receipt, graph_file_sha256: sha256(bytes), manifest_id: changed.manifest_id,
      manifest_digest: changed.material_digest};
    assert.throws(() => selected(f, r), /dsh-package\.derived-graph-mismatch/u);
  } finally {rmSync(f.root, {recursive: true, force: true});}
});

test('bounded input refuses directories, oversized files and redirected graph bytes', () => {
  const f = fixture();
  try {
    assert.throws(() => readDshPackageFile(f.root), /dsh-package\.input-invalid/u);
    const oversized = join(f.root, 'oversized.json'); writeFileSync(oversized, 'x'.repeat(65537));
    assert.throws(() => readDshPackageFile(oversized, 65536), /dsh-package\.input-invalid/u);
    const alias = join(f.root, 'alias.json'); symlinkSync(join(f.root, PACKAGED_DSH_GRAPH_REF), alias);
    assert.throws(() => readDshPackageFile(alias), /dsh-package\.input-invalid/u);
    const graph = join(f.root, PACKAGED_DSH_GRAPH_REF); rmSync(graph); symlinkSync(oversized, graph);
    assert.throws(() => selected(f), /dsh-package\.input-invalid/u);
  } finally {rmSync(f.root, {recursive: true, force: true});}
});

test('legacy ancestor remains a separately labeled path and cannot launch the reviewed packaged profile', () => {
  const f = fixture();
  try {
    const legacy = {schema_version: 'are.companion-dsh-dependency-bundle/v1',
      qualification: 'unqualified', authority_effect: 'none'};
    assert.equal(selected(f, legacy).delivery, 'legacy-ancestor');
    assert.equal(selected(f, legacy).manifest_path, join(f.adapter, LEGACY_DSH_GRAPH_REF));
    f.bundle.dsh_dependencies = legacy; writeFileSync(f.path, JSON.stringify(f.bundle));
    assert.throws(() => selectDshRuntimeBundleGraph({adapter_root: f.adapter, runtime_bundle_path: f.path}),
      /dsh-package\.reviewed-successor-required/u);
  } finally {rmSync(f.root, {recursive: true, force: true});}
});

test('runtime bundle refuses relative/alternate paths, claimed authority and invalid source identity', () => {
  const f = fixture();
  try {
    const select = path => selectDshRuntimeBundleGraph({adapter_root: f.adapter, runtime_bundle_path: path});
    assert.throws(() => select('runtime-bundle.json'), /dsh-package\.bundle-path-invalid/u);
    const other = join(f.root, 'other.json'); writeFileSync(other, JSON.stringify(f.bundle));
    assert.throws(() => select(other), /dsh-package\.bundle-path-invalid/u);
    for (const mutate of [b => {b.authority_effect = 'approved';}, b => {b.source_closure_digest = 'wrong';},
      b => {b.source_selection = [1];}]) {
      const b = clone(f.bundle); mutate(b); writeFileSync(f.path, JSON.stringify(b));
      assert.throws(() => select(f.path), /dsh-package\.bundle-invalid/u);
    }
  } finally {rmSync(f.root, {recursive: true, force: true});}
});

test('review selection is opt-in and invalid empty selections refuse without changing the default', () => {
  assert.equal(Object.hasOwn(dshDependencySelection({}), 'review_path'), false);
  for (const value of ['', null, 4]) assert.throws(() => dshDependencySelection({ARE_COMPANION_DSH_SOURCE_REVIEW: value}),
    /companion.dsh-review-selection-invalid/u);
  assert.equal(reviewed.review_path, join(DEFAULT_DSH_DEPENDENCY_ROOT, reviewRef));
});

test('production argument contract requires one explicit packaged path, never an alternate manifest override', () => {
  const args = ['--home', '/private-home', '--workspace', '/workspace'];
  assert.equal(parseDshWebHostArgs(args).runtime_bundle, null);
  assert.equal(parseDshWebHostArgs([...args, '--runtime-bundle', '/bundle/runtime-bundle.json']).runtime_bundle,
    '/bundle/runtime-bundle.json');
  for (const tail of [['--runtime-bundle', '/a', '--runtime-bundle', '/b'],
    ['--runtime-bundle'], ['--runtime-bundle', '/a', '--manifest', '/b']]) {
    assert.throws(() => parseDshWebHostArgs([...args, ...tail]), /dsh-web-host\.arguments-invalid/u);
  }
});

test('invalid packaged launch fails with a content-free diagnostic before gateway or native service creation', () => {
  const home = fresh();
  try {
    const secretPath = join(home, 'private-marker-not-for-diagnostics.json'); writeFileSync(secretPath, '{');
    const env = {...process.env}; delete env.NODE_TEST_CONTEXT; delete env.NODE_OPTIONS; delete env.NODE_PATH;
    const result = spawnSync(process.execPath, [join(DEFAULT_DSH_DEPENDENCY_ROOT, 'bin/are-dsh-web-host.mjs'),
      '--home', home, '--workspace', home, '--runtime-bundle', secretPath],
    {env, encoding: 'utf8', timeout: 10_000});
    assert.equal(result.status, 1);
    const failure = result.stderr.split('\n').flatMap(line => {
      try {return [JSON.parse(line)];} catch {return [];}
    }).find(record => record.schema_version === 'are.dsh-web-host-start-failure/v1');
    assert.ok(failure, 'delivery-test.startup-diagnostic-missing');
    assert.equal(failure.schema_version, 'are.dsh-web-host-start-failure/v1');
    assert.equal(failure.reason, 'dsh-web-host.packaged-graph-invalid');
    assert.equal(result.stderr.includes(secretPath), false);
    assert.equal(result.stdout.includes('are.dsh-web-host-ready'), false);
    assert.equal(existsSync(join(home, 'are-web-gateway.jsonl')), false);
  } finally {rmSync(home, {recursive: true, force: true});}
});

test('existing generated graph bytes and symlinks are preserved before dependency inspection', async () => {
  const f = fixture();
  try {
    await assert.rejects(() => materializeDshRuntimeDependencies(f.adapter,
      {adapter_root: '/absent-source', manifest_path: '/absent-manifest'}), /companion.dsh-graph-output-exists/u);
    assert.deepEqual(readFileSync(join(f.root, PACKAGED_DSH_GRAPH_REF)), graphBytes);
    assert.equal(existsSync(join(f.adapter, 'node_modules')), false);
    rmSync(join(f.root, PACKAGED_DSH_GRAPH_REF)); symlinkSync(f.path, join(f.root, PACKAGED_DSH_GRAPH_REF));
    await assert.rejects(() => materializeDshRuntimeDependencies(f.adapter), /companion.dsh-graph-output-exists/u);
    assert.deepEqual(JSON.parse(readFileSync(f.path)), f.bundle);
  } finally {rmSync(f.root, {recursive: true, force: true});}
});

async function until(predicate, milliseconds) {
  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline) {if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 50));}
  throw new Error('delivery-test.native-deadline');
}
async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, 'close');
  const group = signal => {try {process.kill(-child.pid, signal);} catch (error) {if (error.code !== 'ESRCH') throw error;}};
  // Give the production owner its normal shutdown signal. Signaling the entire
  // group first also kills its journal worker, testing gateway loss instead of
  // an orderly owner release. Group kill is reserved for timeout cleanup.
  child.kill('SIGTERM');
  const timer = setTimeout(() => group('SIGKILL'), 30_000); timer.unref();
  try {await closed;} finally {clearTimeout(timer);}
}

test('physical offline extraction selects v2 receipt and production DSH Web serves and releases two sessions', {
  skip: process.env.ARE_DSH_DELIVERY_NATIVE_TESTS !== '1' ? 'Separate owner-authorized copy/native test opt-in required'
    : process.platform !== 'linux' ? 'candidate native graph is Linux-only' : false, timeout: 300_000,
}, async () => {
  const root = fresh(); let child;
  try {
    const source = materializeStandaloneDistribution(join(root, 'are'), COMPANION_RUNTIME_SOURCE_OPTIONS);
    const adapter = adapterIn(root);
    const receipt = await materializeDshRuntimeDependencies(adapter, reviewed);
    assert.equal(receipt.schema_version, 'are.companion-dsh-dependency-bundle/v2');
    const verified = await inspectPackagedDshRuntime({adapter_root: adapter, bundle_root: root, dependency_receipt: receipt});
    assert.equal(verified.manifest.source_pins.length, 395);
    assert.equal(verified.verified.package_instances, 523);
    assert.equal(verified.verified.file_count, 25509);
    assert.equal(verified.verified.byte_count, 224470900);
    assert.equal(verified.verified.native_file_count, 14);
    assert.deepEqual(readFileSync(join(adapter, LEGACY_DSH_GRAPH_REF)), parentBytes);
    const runtimeBundle = join(root, 'runtime-bundle.json');
    writeFileSync(runtimeBundle, JSON.stringify({schema_version: 'are.companion-runtime-bundle/v1',
      source_closure_digest: source.closure_digest, source_selection: source.selection,
      dsh_dependencies: receipt, qualification: 'unqualified', authority_effect: 'none'}));
    assert.equal(selectDshRuntimeBundleGraph({adapter_root: adapter, runtime_bundle_path: runtimeBundle}).manifest.material_digest,
      candidate.material_digest);
    const nativeHome = join(root, 'native-home'); mkdirSync(nativeHome, {mode: 0o700});
    const env = {...process.env, DSH_TELEMETRY_DISABLED: '1', NO_COLOR: '1'};
    for (const key of ['NODE_TEST_CONTEXT', 'NODE_OPTIONS', 'NODE_PATH', 'ARE_DSH_ENTRY']) delete env[key];
    const closure = spawnSync(process.execPath, ['--input-type=module', '-e',
      "import {materializeProductClosure,COMPANION_RUNTIME_SOURCE_OPTIONS} from './src/product.mjs';console.log(materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS).closure_digest);"],
    {cwd: join(adapter, '../..'), env, encoding: 'utf8', timeout: 30_000});
    assert.equal(closure.status, 0, 'delivery-test.extracted-source-closure-failed');
    assert.equal(closure.stdout.trim(), source.closure_digest,
      'generated graph and receipt must not change the extracted source closure');
    child = spawn(process.execPath, [join(adapter, 'bin/are-dsh-web-host.mjs'), '--home', nativeHome,
      '--workspace', nativeHome, '--runtime-bundle', runtimeBundle], {env, detached: true, stdio: ['ignore', 'pipe', 'pipe']});
    let pending = ''; let launched; let ready; let stopped; let failure;
    const recordLine = line => {
      const url = line.match(/dsh web: (http:\/\/[^\s]+)/u)?.[1]; if (url) launched = url;
      try {
        const record = JSON.parse(line);
        if (record.schema_version === 'are.dsh-web-host-ready/v1') ready = record;
        if (record.schema_version === 'are.dsh-web-host-stopped/v1') stopped = record;
        if (['are.dsh-web-host-start-failure/v1', 'are.dsh-web-host-start-interrupted/v1'].includes(record.schema_version)) failure = record;
      } catch { /* Human output is not diagnostic evidence. */ }
    };
    child.stdout.on('data', bytes => {
      pending += bytes.toString('utf8'); let newline;
      while ((newline = pending.indexOf('\n')) >= 0) {recordLine(pending.slice(0, newline)); pending = pending.slice(newline + 1);}
      pending = pending.slice(-32768);
    });
    child.stderr.on('data', bytes => {for (const line of bytes.toString('utf8').split('\n')) recordLine(line);});
    await until(() => ready && launched || child.exitCode !== null || child.signalCode !== null, 180_000);
    assert.equal(ready?.ok, true, failure?.reason ?? 'delivery-test.native-ready-missing');
    assert.equal(ready.graph_state, 'qualified');
    assert.equal(ready.current_desktop_task_control, false);
    assert.equal(ready.evolution_candidates, 'disabled');
    const url = new URL(launched);
    const login = await fetch(url, {redirect: 'manual', signal: AbortSignal.timeout(10_000)});
    const cookie = login.headers.get('set-cookie')?.split(';', 1)[0]; assert.ok(cookie);
    for (const rpcId of ['delivery-session-one', 'delivery-session-two']) {
      const response = await fetch(new URL('/api/session/create', url), {method: 'POST',
        signal: AbortSignal.timeout(15_000), headers: {'content-type': 'application/json', cookie, origin: url.origin},
        body: JSON.stringify({type: 'client-request', rpcId, method: 'session/create',
          payload: {args: {request: {workspaceId: ready.workspace_id}}}})});
      assert.equal(response.status, 200); assert.equal((await response.json()).result?.ok, true);
    }
    await stopChild(child);
    assert.equal(child.exitCode, 0);
    assert.equal(stopped?.ok, true);
    assert.equal(stopped.release_index_checkpointed, true);
    assert.equal(stopped.released_session_ids.length, 2);
    const release = JSON.parse(readFileSync(join(nativeHome, 'are-web-released-sessions.json')));
    assert.equal(release.manifest_id, candidate.manifest_id);
    // Same receipt cannot mask different counts after physical verification.
    await assert.rejects(() => inspectPackagedDshRuntime({adapter_root: adapter, bundle_root: root,
      dependency_receipt: {...receipt, file_count: receipt.file_count + 1}}), /companion.dsh-dependency-receipt-mismatch/u);
    console.log(JSON.stringify({schema_version: 'are.dsh-delivered-production-launch-test/v1',
      manifest_id: candidate.manifest_id, manifest_digest: candidate.material_digest,
      source_closure_digest: source.closure_digest, graph_file_sha256: receipt.graph_file_sha256,
      source_pin_count: verified.verified.source_pin_count, static_module_count: verified.verified.static_import_module_count,
      package_instances: receipt.package_instances, released_sessions: 2, model_requests: 0,
      external_provider_requests: 0, qualification: 'unqualified', authority_effect: 'none'}));
  } finally {await stopChild(child); rmSync(root, {recursive: true, force: true});}
});

test('current default ancestor still refuses; explicit review is not an automatic re-pin', {
  skip: process.platform !== 'linux' ? 'default graph is Linux-only' : false,
}, async () => {
  await assert.rejects(() => inspectDshRuntimeSource(dshDependencySelection({})), /companion.dsh-source-unverified/u);
  assert.deepEqual(readFileSync(reviewed.manifest_path), parentBytes);
});
