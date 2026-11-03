import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import {loadSuppliedEvidenceFixture, verifyPackagedSuppliedEvidence, suppliedEvidenceSelectionRequest}
  from '../scripts/verify-packaged-supplied-evidence.mjs';
import {materializeStandaloneDistribution} from '../../../src/distribution.mjs';
import {COMPANION_RUNTIME_SOURCE_OPTIONS} from '../../../src/product.mjs';

const are = fileURLToPath(new URL('../../../', import.meta.url));
const fixture = fileURLToPath(new URL('../../../packages/evolution-runtime/evidence/interaction-learning-objective-cycle-v1/runtime/cycles/interaction-learning-objective-cycle-v1/', import.meta.url));

test('shared selection request names only the selected package owners and has no effects', () => {
  const selected = {are: '/selected-are', workspace: '/private-workspace', state: '/private-state',
    root: '/private-state/evolution', cycle_ref: 'cycle:source-fixture'};
  const request = suppliedEvidenceSelectionRequest(selected);
  assert.ok(Object.isFrozen(request) && Object.isFrozen(request.entry) && Object.isFrozen(request.args));
  assert.deepEqual(request.args.slice(0, 4), [
    '/selected-are/packages/codex-app-server-wrapper/src/managed-supplied-evidence.mjs',
    '/selected-are/packages/evolution-runtime/src/operational-selection-v1.mjs',
    '/selected-are/packages/evolution-runtime/src/interaction-coordinator-binding-v1.mjs',
    '/selected-are/packages/evolution-runtime/src/protocol-v1.mjs']);
  assert.deepEqual(request.args.slice(4), [selected.workspace, selected.state, selected.root, selected.cycle_ref]);
  for (const key of ['are', 'workspace', 'state', 'root'])
    assert.throws(() => suppliedEvidenceSelectionRequest({...selected, [key]: 'relative'}), /selection-path-required/u);
  for (const cycle_ref of [null, '', '../cycle', 'x'.repeat(257)])
    assert.throws(() => suppliedEvidenceSelectionRequest({...selected, cycle_ref}), /selection-cycle-required/u);
});

test('packaged evidence verification requires explicit retained inputs before launching runtime code', async () => {
  await assert.rejects(() => verifyPackagedSuppliedEvidence({node: '/does-not-exist/node', are}), /evidence-fixture-required/u);
  assert.throws(() => loadSuppliedEvidenceFixture('relative'), /evidence-fixture-required/u);
  assert.throws(() => loadSuppliedEvidenceFixture(fixture, 2), /evidence-fixture-revision/u);
});

test('retained supplied fixtures preserve both supported and negative owning assessments', () => {
  const positive = loadSuppliedEvidenceFixture(fixture, 4), negative = loadSuppliedEvidenceFixture(fixture, 1);
  assert.equal(positive.identities.length, 6); assert.equal(negative.identities.length, 6);
  assert.equal(positive.expected.validation.disposition, 'candidate-supported');
  assert.notEqual(negative.expected.validation.disposition, 'candidate-supported');
  assert.equal(negative.expected.owner_decision, null);
  assert.equal(positive.expected.owner_decision.authority_effect, 'none');
});

test('shared verifier exercises source CLIs without admitting or applying lessons', {timeout: 120_000}, async () => {
  const statuses = [];
  const ui = vm.createContext({setTimeout, clearTimeout, TextEncoder,
    document: {documentElement: {dataset: {page: 'test'}}}});
  vm.runInContext(readFileSync(new URL('../ui/app.js', import.meta.url), 'utf8'), ui);
  let painted;
  ui.paintEvolutionRows = (id, rows) => {assert.equal(id, 'evolution-supplied-evidence'); painted = rows;};
  // Test-only casing adapter for the closed supplied-evidence projection.
  // Native IPC/Rust projection execution is explicitly not claimed by this test.
  const camel = value => Array.isArray(value) ? value.map(camel)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value)
      .map(([key, child]) => [key.replace(/_([a-z])/gu, (_, letter) => letter.toUpperCase()), camel(child)])) : value;
  const out = await verifyPackagedSuppliedEvidence({node: process.execPath, are, fixture_root: fixture,
    on_observation({snapshot, expected_status, revision, selection_mode}) {
      assert.equal(selection_mode, 'ordinary-explicit-disposable-owner');
      statuses.push([revision, expected_status]);
      const supplied = camel(snapshot.supplied_evidence);
      assert.equal(ui.compatibleSuppliedEvidence(supplied, true), true);
      const cycles = snapshot.cycles.map(row => ({cycleRef: row.cycle_ref, derivedDisposition: row.derived_disposition}));
      ui.paintSuppliedEvidence(supplied, true, cycles);
      const binding = supplied.bindings[0], cycle = cycles.find(row => row.cycleRef === binding.cycleRef);
      assert.ok(painted[0][1].includes(binding.cycleRef));
      if (cycle) {
        assert.ok(painted[0][1].includes(`Recorded cycle disposition: ${cycle.derivedDisposition ?? 'undetermined'}`));
        assert.equal(painted[0][3].label, 'View recorded cycle');
      } else {
        assert.match(painted[0][1], /outside this bounded reading/); assert.equal(painted[0][3], undefined);
      }
      if (binding.workStateCounts) assert.ok(painted[0][1].includes(`Completed ${binding.workStateCounts.completed}/3`));
    }});
  assert.equal(out.ok, true); assert.equal(out.production_disabled, true);
  assert.equal(out.ordinary_selection_exercised, true); assert.equal(out.construction_positive_used, false);
  assert.equal(out.selection_mode, 'ordinary-explicit-disposable-owner'); assert.equal(out.installed_activation, false);
  for (const row of out.cases) {
    assert.equal(row.intake_posture, 'explicit-operational-selection');
    assert.equal(row.selection_mode, 'ordinary-explicit-disposable-owner');
    assert.match(row.selection_digest, /^[a-f0-9]{64}$/u);
  }
  assert.notEqual(out.cases[0].selection_digest, out.cases[1].selection_digest);
  assert.equal(out.lessons_applied, false); assert.equal(out.operational_activation, false);
  assert.equal(out.new_research, false); assert.equal(out.external_provider_requests, 0);
  assert.equal(out.cases[0].retention, 'candidate-materialized-not-applied');
  assert.equal(out.cases[1].retention, 'refused-ineligible');
  assert.equal(statuses.length, 18);
});

test('ordinary selected journey uses copied owner APIs and CLIs outside the source checkout', {timeout: 120_000}, async () => {
  const temporary = mkdtempSync(join(tmpdir(), 'are-selected-evidence-copy-'));
  try {
    const copied = materializeStandaloneDistribution(join(temporary, 'source'), COMPANION_RUNTIME_SOURCE_OPTIONS);
    const copiedAre = join(copied.output_root, 'cyberAlchemy-v2/implementation/agent-reasoning-engine');
    assert.equal(existsSync(join(copiedAre, 'packages/evolution-runtime/src/operational-selection-v1.mjs')), true);
    const seen = [];
    const out = await verifyPackagedSuppliedEvidence({node: process.execPath, are: copiedAre, fixture_root: fixture,
      on_observation({snapshot, selection_mode}) {
        assert.equal(selection_mode, 'ordinary-explicit-disposable-owner');
        assert.equal(snapshot.evidence_status, 'verified'); seen.push(snapshot.supplied_evidence.bindings[0].status);
      }});
    assert.equal(out.ordinary_selection_exercised, true); assert.equal(out.construction_positive_used, false);
    assert.equal(out.production_disabled, true); assert.equal(out.installed_activation, false);
    assert.equal(out.external_provider_requests, 0); assert.equal(seen.length, 18);
    assert.deepEqual(out.cases.map(row => row.final_work_states),
      [['completed', 'completed', 'completed'], ['completed', 'completed', 'leased']]);
    // Prove this driver uses the copied selector owner, not its checkout copy.
    const copiedOwner = join(copiedAre, 'packages/evolution-runtime/src/operational-selection-v1.mjs');
    writeFileSync(copiedOwner, `${readFileSync(copiedOwner, 'utf8')}\nthrow Error('test.copied-owner-corrupt');\n`);
    await assert.rejects(() => verifyPackagedSuppliedEvidence({node: process.execPath, are: copiedAre, fixture_root: fixture}),
      /package.evidence-child-(output-invalid|status)/u);
  } finally {rmSync(temporary, {recursive: true, force: true});}
  assert.equal(existsSync(temporary), false);
});
