import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import test from 'node:test';
import {materializeStandaloneDistribution} from '../../../src/distribution.mjs';
import {COMPANION_RUNTIME_SOURCE_OPTIONS, materializeProductClosure, projectRoot} from '../../../src/product.mjs';
import {FINISHING_SOURCES, FINISHING_PLAN_SOURCE_REFS, readFinishingSource} from '../../../src/finishing-baseline.mjs';
import {inspectFinishingEvidence, materializeFinishingEvidence, verifyFinishingEvidence} from '../scripts/package-finishing-evidence.mjs';
import {MANAGED_PROTOCOL_SOURCE_REF, readManagedFinishingProtocol} from '../scripts/managed-input-preflight.mjs';

test('native supplement derives only missing owner-allowlisted files without research admission', () => {
  const evidence = inspectFinishingEvidence();
  assert.equal(evidence.source_file_count, 18);
  assert.equal(evidence.inspection_source_count, 40);
  // Independent owner allowlist minus the generic closure, not a historical byte
  // total or the supplement's own rows as the expected source selection.
  const source = materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS);
  const selected = new Set(source.files.map(row => row.path));
  const logicalPath = ref => 'cyberAlchemy-v2/' + (ref.startsWith('are:')
    ? 'implementation/agent-reasoning-engine/' + ref.slice(4) : ref.slice(5));
  const expected = [...Object.values(FINISHING_SOURCES), ...FINISHING_PLAN_SOURCE_REFS.map(ref => 'repo:' + ref), MANAGED_PROTOCOL_SOURCE_REF]
    .filter(ref => !selected.has(logicalPath(ref))).sort();
  assert.deepEqual(evidence.files.map(row => row.source_ref).sort(), expected);
  let bytes = 0;
  for (const ref of expected) {
    const actual = ref === MANAGED_PROTOCOL_SOURCE_REF ? readManagedFinishingProtocol() : readFinishingSource(ref);
    const row = evidence.files.find(row => row.source_ref === ref);
    assert.equal(row.path, logicalPath(ref));
    assert.equal(row.bytes, actual.length);
    assert.equal(row.sha256, createHash('sha256').update(actual).digest('hex'));
    bytes += actual.length;
  }
  assert.equal(evidence.byte_count, bytes);
  assert.equal(evidence.qualification, 'unqualified');
  assert.equal(evidence.authority_effect, 'none');
  assert.equal(evidence.files.filter(row => row.source_ref.startsWith('repo:')).length, 12);
  assert.ok(evidence.files.every(row => !/\/bin\/research|node_modules|completion-ledger/iu.test(row.path)));
  assert.equal(materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS).selection.includes('evolution-runtime'), false);
});

test('source project and redirected supplemental outputs refuse before writes', () => {
  assert.throws(() => materializeFinishingEvidence(projectRoot), /source-overlap/u);
  const home = mkdtempSync(join(tmpdir(), 'are-finishing-evidence-negative-'));
  try {
    mkdirSync(join(home, 'actual')); symlinkSync(join(home, 'actual'), join(home, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => materializeFinishingEvidence(join(home, 'alias')), /output-invalid/u);
    const root = join(home, 'root');mkdirSync(root);
    symlinkSync(join(home, 'actual'), join(root, 'cyberAlchemy-v2'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => materializeFinishingEvidence(root), /output-redirected/u);
    assert.equal(existsSync(join(home, 'actual/implementation')), false);
  } finally { rmSync(home, {recursive: true, force: true}); }
});

test('any pre-existing supplemental file refuses the whole copy and preserves caller bytes', () => {
  const home = mkdtempSync(join(tmpdir(), 'are-finishing-evidence-collision-'));
  try {
    const plan = inspectFinishingEvidence(), last = plan.files.at(-1), path = join(home, last.path);
    mkdirSync(dirname(path), {recursive: true});writeFileSync(path, 'caller-owned');
    assert.throws(() => materializeFinishingEvidence(home), /output-exists/u);
    assert.equal(readFileSync(path, 'utf8'), 'caller-owned');
    assert.equal(existsSync(join(home, plan.files[0].path)), false);
  } finally { rmSync(home, {recursive: true, force: true}); }
});

test('physical native source bundle executes full finishing inspection and preserves generic source identity', () => {
  const home = mkdtempSync(join(tmpdir(), 'are-finishing-evidence-bundle-'));
  try {
    const source = materializeStandaloneDistribution(home, COMPANION_RUNTIME_SOURCE_OPTIONS);
    const evidence = materializeFinishingEvidence(home);
    assert.equal(evidence.source_closure_digest, source.closure_digest);
    assert.deepEqual(verifyFinishingEvidence(home), evidence);
    const root = join(home, 'cyberAlchemy-v2/implementation/agent-reasoning-engine');
    const env = {...process.env, NODE_OPTIONS: '', NODE_PATH: ''};delete env.NODE_TEST_CONTEXT;
    const result = spawnSync(process.execPath, [join(root, 'bin/are-finish-inspect.mjs'), '--json'], {encoding:'utf8',env,maxBuffer:4*1024*1024,timeout:30_000});
    assert.equal(result.status, 0, result.stdout);const report = JSON.parse(result.stdout);
    assert.equal(report.status, 'PASS');assert.equal(report.source_identities.length, 40);
    assert.equal(report.obligations.length, 35);assert.equal(report.decisions.length, 11);
    assert.ok(report.milestones.every(row => row.status === 'open'));
    assert.equal(report.product_qualified, false);
    assert.equal(report.evolution_selection.selected_mode, 'validate-supplied-evidence');
    const closure = spawnSync(process.execPath, ['--input-type=module','-e',
      "import {materializeProductClosure,COMPANION_RUNTIME_SOURCE_OPTIONS} from './src/product.mjs';console.log(materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS).closure_digest)"], {cwd:root,env,encoding:'utf8',timeout:30_000});
    assert.equal(closure.status, 0, closure.stderr);assert.equal(closure.stdout.trim(), source.closure_digest);
    // The generic native source closure does not select the optional managed
    // launcher scripts. Their execution belongs to package-codex-runtime's
    // explicit candidate test, not an implicit default promotion here.
    const protocolPath = join(root, MANAGED_PROTOCOL_SOURCE_REF.slice(4)), protocolBytes = readFileSync(protocolPath);
    assert.deepEqual(protocolBytes, readManagedFinishingProtocol());
    writeFileSync(protocolPath, Buffer.concat([protocolBytes, Buffer.from(' ')]));
    assert.throws(() => verifyFinishingEvidence(home), /evidence-size|evidence-digest/);
    writeFileSync(protocolPath, protocolBytes);
    assert.deepEqual(verifyFinishingEvidence(home), evidence);
    // Tamper only the disposable copy. Independent owners must reject it without repair.
    const corrupted = join(home, evidence.files[0].path);writeFileSync(corrupted, 'copied corruption');
    assert.throws(() => verifyFinishingEvidence(home), /evidence-size|evidence-digest/u);
    assert.equal(readFileSync(corrupted,'utf8'), 'copied corruption');
    const sameSize = Buffer.alloc(evidence.files[0].bytes, 0x30);writeFileSync(corrupted, sameSize);
    assert.throws(() => verifyFinishingEvidence(home), /evidence-digest/u);
    assert.deepEqual(readFileSync(corrupted), sameSize);
    assert.throws(() => materializeFinishingEvidence(home), /output-exists/u);
  } finally { rmSync(home, {recursive: true, force: true}); }
});
