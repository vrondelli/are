import assert from 'node:assert/strict';
import {after} from 'node:test';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

import {materializeStandaloneDistribution} from '../../../../src/distribution.mjs';
import {COMPANION_RUNTIME_SOURCE_OPTIONS} from '../../../../src/product.mjs';
import {materializeFinishingEvidence} from '../../../../apps/desktop-companion/scripts/package-finishing-evidence.mjs';
import {inspectPackagedDshRuntime, materializeDshRuntimeDependencies}
  from '../../../../apps/desktop-companion/scripts/package-dsh-runtime.mjs';
import {loadDshSuccessorTestSelection} from './source-successor-selection.mjs';
import {requireNativeDshTests} from './native-test-policy.mjs';

const adapterRoot = fileURLToPath(new URL('../../', import.meta.url));
const sourceSelection = loadDshSuccessorTestSelection('test-effects409');
let fixturePromise;

// Test-process-local reuse only, not discovery of a retained/live artifact.
// Every Node test process constructs its own physically verified extraction.
export function packagedDshHostFixture() {
  return fixturePromise ??= construct();
}

async function construct() {
  const root = mkdtempSync(join(tmpdir(), 'are-packaged-web-host-'));
  try {
    const sourceRoot = join(root, 'are');
    const source = materializeStandaloneDistribution(sourceRoot, COMPANION_RUNTIME_SOURCE_OPTIONS);
    const finishing = materializeFinishingEvidence(sourceRoot);
    const adapter = join(sourceRoot, 'cyberAlchemy-v2/implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter');
    const dependencies = await materializeDshRuntimeDependencies(adapter,
      sourceSelection.runtime_selection);
    const runtimeBundle = join(root, 'runtime-bundle.json');
    writeFileSync(runtimeBundle, JSON.stringify({schema_version: 'are.companion-runtime-bundle/v1',
      source_closure_digest: source.closure_digest, source_selection: source.selection,
      dsh_dependencies: dependencies, finishing_evidence: finishing,
      qualification: 'unqualified', authority_effect: 'none'}));
    const inspected = await inspectPackagedDshRuntime({adapter_root: adapter,
      bundle_root: root, dependency_receipt: dependencies});
    assert.equal(inspected.selected.delivery, 'receipt-bound-graph');
    assert.equal(dependencies.source_provenance.kind, 'reviewed-successor');
    assert.equal(dependencies.manifest_digest, 'fc0dcdda2bd026f46dd3c584121a66c1da8593d874a410e1df3e786af9d42882');
    assert.equal(inspected.verified.ok, true);
    assert.equal(inspected.verified.source_pin_count, 505);
    assert.equal(inspected.verified.package_instances, 523);
    assert.equal(inspected.verified.file_count, 25509);
    assert.deepEqual(readFileSync(join(adapter, 'config/dsh-web-are-host-owned-graph-manifest.v1.json')),
      readFileSync(join(adapterRoot, 'config/dsh-web-are-host-owned-graph-manifest.v1.json')));
    const fixture = Object.freeze({root, sourceRoot, adapter,
      cli: join(adapter, 'bin/are-dsh-web-host.mjs'), runtimeBundle,
      source, finishing, dependencies, manifest: inspected.manifest});
    console.log(JSON.stringify({schema_version: 'are.packaged-web-host-fixture/v1',
      source_closure_digest: source.closure_digest, source_files: source.file_count,
      supplemental_files: finishing.source_file_count,
      manifest_id: inspected.manifest.manifest_id, manifest_digest: inspected.manifest.material_digest,
      graph_file_sha256: dependencies.graph_file_sha256,
      source_pin_count: inspected.verified.source_pin_count,
      private_patch_file_count: dependencies.private_patch_file_count,
      package_instances: dependencies.package_instances,
      implicit_download: false, qualification: 'unqualified', authority_effect: 'none'}));
    return fixture;
  } catch (error) {
    rmSync(root, {recursive: true, force: true});
    throw error;
  }
}

after(async () => {
  if (!fixturePromise) return;
  let fixture;
  try {fixture = await fixturePromise;} catch {return; /* Failed construction already cleaned its own root. */}
  rmSync(fixture.root, {recursive: true, force: true});
});

export function spawnPackagedDshHost(fixture, args, overrides = {}) {
  requireNativeDshTests();
  const env = {...process.env, DSH_TELEMETRY_DISABLED: '1', NO_COLOR: '1', ...overrides};
  for (const name of ['NODE_TEST_CONTEXT', 'NODE_OPTIONS', 'NODE_PATH', 'ARE_DSH_ENTRY',
    'ARE_DSH_HOST_MANIFEST', 'ARE_DSH_MOCK_BASE_URL', 'ARE_DSH_MOCK_API_KEY']) delete env[name];
  return spawn(process.execPath, [fixture.cli, '--runtime-bundle', fixture.runtimeBundle, ...args],
    {env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe']});
}

export async function stopPackagedDshHost(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, 'close');
  child.kill('SIGTERM');
  const timer = setTimeout(() => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    try {
      if (process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
      else child.kill('SIGKILL');
    } catch (error) {if (error.code !== 'ESRCH') throw error;}
  }, 30_000);
  timer.unref();
  try {await closed;} finally {clearTimeout(timer);}
}
