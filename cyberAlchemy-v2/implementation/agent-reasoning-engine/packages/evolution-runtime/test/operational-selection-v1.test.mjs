import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {evolutionProtocolDigest, loadCandidateCycleDefinitionRegistry, verifyCycleDefinitionRegistry} from '../src/protocol-v1.mjs';
import {createDurableEvolutionKernel} from '../src/durable-kernel-v1.mjs';
import {materializeCoordinationCommand, verifyCoordinationCommand} from '../src/coordination-protocol-v1.mjs';
import {loadInteractionSuppliedEvidenceProfile} from '../src/interaction-coordinator-binding-v1.mjs';
import {OPERATIONAL_SELECTION_SCHEMA, operationalRootDigest, sealOperationalSelection,
  verifyOperationalSelection, readOperationalSelection, qualifyOperationalCommandAdmission} from '../src/operational-selection-v1.mjs';

const registry = loadCandidateCycleDefinitionRegistry();
const definition = registry.definitions.find(d => d.definition_ref === 'interaction-learning/v1');
const profile = loadInteractionSuppliedEvidenceProfile();
const cli = fileURLToPath(new URL('../bin/coordinate.mjs', import.meta.url));
const owner = 'a'.repeat(64);
const cycle = 'interaction-learning-objective-cycle-v1';
const tree = root => Object.fromEntries(readdirSync(root, {recursive: true, withFileTypes: true})
  .filter(e => e.isFile()).map(e => {
    const path = join(e.parentPath, e.name);
    return [path.slice(root.length), createHash('sha256').update(readFileSync(path)).digest('hex')];
  }));
function setup(t) {
  const temporary = mkdtempSync(join(tmpdir(), 'are-operational-selection-'));
  t.after(() => rmSync(temporary, {recursive: true, force: true}));
  const root = join(temporary, 'evolution'); mkdirSync(root, {mode: 0o700});
  const selection = sealOperationalSelection({schema_version: OPERATIONAL_SELECTION_SCHEMA,
    owner_digest: owner, root_digest: operationalRootDigest(root), cycle_ref: cycle,
    cycle_definition_ref: definition.definition_ref, cycle_definition_digest: definition.definition_digest,
    execution_profile: {profile_ref: profile.profile_id, profile_digest: evolutionProtocolDigest(profile)},
    user_decision: {actor_id: 'user:offline-fixture', actor_kind: 'user', decision_ref: 'fixture:selection-only'},
    enabled: true, authority_effect: 'none'});
  const path = join(temporary, 'selection.json');
  writeFileSync(path, JSON.stringify(selection), {mode: 0o600});
  return {temporary, root, selection, path};
}
function supplied() {
  const dir = process.env.ARE_TEST_SUPPLIED_EVIDENCE_FIXTURE_ROOT
    ?? fileURLToPath(new URL('../evidence/interaction-learning-objective-cycle-v1/runtime/cycles/interaction-learning-objective-cycle-v1/', import.meta.url));
  const read = name => JSON.parse(readFileSync(join(dir, name)));
  return {baseline: read('baseline.json'), hypothesis: read('hypothesis-v4.json'), offline_screen: read('offline-screen-v4.json'),
    run_manifest: read('live-run-v4.json'), verdicts: read('validation-v4.json').verdicts, decision_ref: read('owner-decision.json').decision_ref};
}
function invoke(h, operation, input, {binding = null, selected = true, extra = []} = {}) {
  const out = spawnSync(process.execPath, [cli, '--root', h.root, '--profile', profile.profile_id,
    ...(selected ? ['--operational-selection', h.path, '--owner-digest', owner] : []),
    ...(binding ? ['--interaction-evidence-binding', binding] : []), ...extra], {
    input: JSON.stringify({schema_version: 'are.evolution-coordination-cli-request/v1', operation, input}),
    encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024,
    env: {...process.env, ARE_INTEGRATION_TEST_MODE: '0'},
  });
  assert.equal(out.signal, null, out.stderr); assert.equal(out.error, undefined, out.error?.message);
  return {status: out.status, result: JSON.parse(out.stdout)};
}
const base = (revision, key) => ({cycle_ref: cycle, cycle_definition_ref: definition.definition_ref,
  cycle_definition_digest: definition.definition_digest, expected_event_revision: revision, idempotency_key: key,
  actor: {actor_id: 'user:offline-fixture', actor_kind: 'user'}, worker_ref: 'worker:supplied', phase: 'interaction-evidence'});
function envelope() {
  return {schema_version: 'are.evolution-effect-envelope/v1', envelope_ref: 'envelope:offline-fixture',
    cycle_ref: cycle, cycle_definition_digest: definition.definition_digest, authorization_ref: 'fixture:phase-only',
    allowed_effect_classes: ['repository-read'], resource_limits: {maximum_attempts: 1, maximum_concurrency: 1,
      maximum_tokens: 0, maximum_cost: 0, maximum_elapsed_seconds: 120}, expires_at: '2030-01-01T00:00:00.000Z',
    enabled: true, authority_effect: 'none'};
}

test('explicit selection preserves all canonical disabled definitions and requires a user decision', t => {
  const h = setup(t);
  assert.equal(verifyOperationalSelection(h.selection, {root: h.root, owner_digest: owner}).ok, true);
  assert.equal(verifyCycleDefinitionRegistry().ok, true);
  assert.ok(registry.definitions.every(d => !d.admission.enabled && !d.admission.admitted && d.admission.user_decision_ref === null));
  for (const patch of [{enabled: false}, {authority_effect: 'approve'}, {extra: true},
    {user_decision: {...h.selection.user_decision, actor_kind: 'agent'}},
    {user_decision: {...h.selection.user_decision, decision_ref: ''}}])
    assert.equal(verifyOperationalSelection(sealOperationalSelection({...h.selection, ...patch})).ok, false);
  assert.equal(verifyOperationalSelection({...h.selection, owner_digest: 'b'.repeat(64)}).ok, false);
});

test('selection binds exact root, expected owner, cycle, definition and profile', t => {
  const h = setup(t), elsewhere = join(h.temporary, 'other'); mkdirSync(elsewhere);
  for (const [options, code] of [[{root: elsewhere}, 'selection.root-mismatch'],
    [{owner_digest: 'b'.repeat(64)}, 'selection.owner-mismatch'], [{cycle_ref: 'cycle:foreign'}, 'selection.cycle-mismatch']])
    assert.deepEqual(verifyOperationalSelection(h.selection, options).reason_codes, [code]);
  for (const patch of [{cycle_definition_ref: 'controlled-upgrade/v1'}, {cycle_definition_digest: '0'.repeat(64)},
    {execution_profile: {...h.selection.execution_profile, profile_digest: '0'.repeat(64)}}])
    assert.equal(verifyOperationalSelection(sealOperationalSelection({...h.selection, ...patch})).ok, false);
  assert.throws(() => createDurableEvolutionKernel({root: h.root, operational_selection: h.selection}), /selection.configuration-invalid/);
  assert.throws(() => createDurableEvolutionKernel({root: h.root, operational_selection: h.selection, owner_digest: owner, require_enabled: false}), /selection.configuration-invalid/);
  assert.deepEqual(readdirSync(h.root), []);
});

test('selection files are explicit, bounded and private; failures initialize no owner', t => {
  const h = setup(t);
  assert.equal(readOperationalSelection(h.path, {root: h.root, owner_digest: owner}).ok, true);
  assert.equal(readOperationalSelection('relative.json').ok, false);
  if (process.platform !== 'win32') {
    const link = join(h.temporary, 'selection-link.json'); symlinkSync(h.path, link);
    assert.equal(readOperationalSelection(link).ok, false);
    chmodSync(h.path, 0o644); assert.equal(readOperationalSelection(h.path).ok, false); chmodSync(h.path, 0o600);
  }
  writeFileSync(h.path, ' '.repeat(16 * 1024 + 1));
  assert.equal(readOperationalSelection(h.path).ok, false);
  const result = invoke(h, 'prepare-interaction-evidence', supplied());
  assert.equal(result.status, 2); assert.deepEqual(readdirSync(h.root), []);
});

test('additive admission never masks v1 structural, stale-revision or digest failures', t => {
  const h = setup(t);
  const command = materializeCoordinationCommand({...base(0, 'fixture:command'), operation: 'work.lease',
    target: {record_kind: 'work', record_ref: 'task:assess'}, payload: {phase: 'interaction-evidence'}});
  const qualify = value => qualifyOperationalCommandAdmission(value, {command, selection: h.selection,
    root: h.root, owner_digest: owner, registry});
  const original = verifyCoordinationCommand(command, {registry, require_enabled: true});
  assert.deepEqual(original.reason_codes, ['command.definition-not-enabled']); assert.equal(qualify(original).ok, true);
  const stale = verifyCoordinationCommand(command, {registry, require_enabled: true, current_event_revision: 1});
  assert.deepEqual(qualify(stale), stale);
  const tampered = {...command, payload_digest: '0'.repeat(64)};
  const checked = verifyCoordinationCommand(tampered, {registry, require_enabled: true});
  assert.equal(qualifyOperationalCommandAdmission(checked, {command: tampered, selection: h.selection, root: h.root, owner_digest: owner, registry}).ok, false);
});

test('ordinary selected CLI prepares, admits, leases and source-settles all three stages across process restarts', t => {
  const h = setup(t);
  const prepared = invoke(h, 'prepare-interaction-evidence', supplied());
  assert.equal(prepared.status, 0, JSON.stringify(prepared));
  assert.equal(prepared.result.admission, 'not-requested'); assert.equal(prepared.result.execution, 'not-started');
  const {binding_ref: binding, plan} = prepared.result;
  assert.equal(plan.operational_selection_digest, h.selection.selection_digest);
  const bytes = tree(h.root);
  assert.deepEqual(invoke(h, 'prepare-interaction-evidence', supplied()), prepared); assert.deepEqual(tree(h.root), bytes);
  const admission = {...base(0, 'fixture:admit'), plan, envelope: envelope(), prerequisite_receipt_refs: []};
  const denied = invoke(h, 'admit-phase', admission, {binding, selected: false});
  assert.equal(denied.status, 2); assert.deepEqual(tree(h.root), bytes);
  const admitted = invoke(h, 'admit-phase', admission, {binding}); assert.equal(admitted.status, 0, JSON.stringify(admitted));
  const admittedBytes = tree(h.root);
  // The owning coordinator deliberately refuses duplicate phase admission.
  // Recover an unconfirmed acknowledgement by inspection, not by re-admitting.
  const duplicate = invoke(h, 'admit-phase', admission, {binding});
  assert.equal(duplicate.status, 2); assert.ok(duplicate.result.reason_codes.includes('coordination.phase-already-admitted'));
  assert.deepEqual(tree(h.root), admittedBytes);
  for (const [i, role] of ['validation', 'learning_package', 'owner_decision'].entries()) {
    const task_ref = `task:${profile.stages[i]}`;
    const leased = invoke(h, 'lease-work', {...base(1 + i * 2, `fixture:lease:${i}`), task_ref,
      rationale: 'supplied evidence only', effect_class: 'repository-read', resource_request: {tokens: 0, cost: 0, elapsed_seconds: 1}, lease_seconds: 30}, {binding});
    assert.equal(leased.status, 0, JSON.stringify(leased));
    const kernel = createDurableEvolutionKernel({root: h.root, operational_selection: h.selection, owner_digest: owner});
    const active = kernel.inspect().value.coordination.phases[0].work_items[i].active_lease;
    const done = invoke(h, 'execute-interaction-work', {...base(2 + i * 2, `fixture:execute:${i}`), task_ref,
      lease_ref: active.lease_ref, fencing_token: active.fencing_token}, {binding});
    assert.equal(done.status, 0, JSON.stringify(done)); assert.equal(done.result.execution.role, role);
    assert.equal(done.result.execution.status, 'verified-settled');
  }
  const result = createDurableEvolutionKernel({root: h.root}).inspect();
  assert.equal(result.ok, true);
  assert.deepEqual(result.value.coordination.phases[0].work_items.map(x => x.state), ['completed', 'completed', 'completed']);
  assert.equal(result.value.coordination.phases[0].accounting.tokens, 0);
  assert.equal(result.value.coordination.phases[0].accounting.cost, 0);
  const observation = spawnSync(process.execPath, [fileURLToPath(new URL('../bin/observe.mjs', import.meta.url)), '--json', '--root', h.root],
    {encoding: 'utf8', timeout: 30_000});
  assert.equal(observation.status, 0, observation.stderr);
  const observed = JSON.parse(observation.stdout);
  assert.equal(observed.evidence_status, 'verified');
  assert.equal(observed.supplied_evidence.bindings[0].status, 'settled');
  assert.equal(observed.supplied_evidence.bindings[0].work_state_counts.completed, 3);
  const index = join(h.root, 'index', 'evolution.sqlite');
  if (existsSync(index)) {
    rmSync(index);
    const reopened = createDurableEvolutionKernel({root: h.root, operational_selection: h.selection, owner_digest: owner});
    assert.equal(reopened.recover().ok, true);
    assert.equal(reopened.inspect().value.projection_digest, result.value.projection_digest);
  }
  assert.equal(verifyCycleDefinitionRegistry().ok, true);
});

test('ordinary selection refuses construction mixing and foreign-cycle preparation before owner writes', t => {
  const h = setup(t);
  assert.equal(invoke(h, 'prepare-interaction-evidence', supplied(), {extra: ['--construction-disabled-definitions']}).status, 2);
  const changedDigest = invoke(h, 'prepare-interaction-evidence', supplied(), {extra: ['--selection-digest', '0'.repeat(64)]});
  assert.equal(changedDigest.status, 2); assert.deepEqual(changedDigest.result.reason_codes, ['selection.digest-mismatch']);
  const input = supplied(); input.hypothesis.cycle_id = 'cycle:foreign';
  const refused = invoke(h, 'prepare-interaction-evidence', input);
  assert.equal(refused.status, 2); assert.deepEqual(refused.result.reason_codes, ['selection.cycle-mismatch']);
  assert.deepEqual(readdirSync(h.root), []);
});

test('selected lifecycle refuses caller success, external resources, handoffs and changed selection without writes', t => {
  const h = setup(t), prepared = invoke(h, 'prepare-interaction-evidence', supplied());
  assert.equal(prepared.status, 0, JSON.stringify(prepared));
  const binding = prepared.result.binding_ref, bytes = tree(h.root);
  const cases = [
    ['admit-phase', {...base(0, 'fixture:widen-envelope'), plan: prepared.result.plan,
      envelope: {...envelope(), resource_limits: {...envelope().resource_limits, maximum_tokens: 1}}, prerequisite_receipt_refs: []},
    'interaction.coordinator-plan-binding-invalid'],
    ['settle-work', {...base(0, 'fixture:invent-success'), task_ref: 'task:assess', lease_ref: 'lease:invented',
      fencing_token: '0'.repeat(64), outcome: 'succeeded', evidence: [], accounting: {tokens: 0, cost: 0, elapsed_seconds: 1}},
    'interaction.profile-settlement-refused'],
    ['lease-work', {...base(0, 'fixture:external'), task_ref: 'task:assess', rationale: 'forbidden', effect_class: 'external-dispatch',
      resource_request: {tokens: 1, cost: 1, elapsed_seconds: 1}, lease_seconds: 30}, 'interaction.profile-resource-refused'],
    ['offer-handoff', {}, 'interaction.profile-operation-refused'],
  ];
  for (const [operation, input, code] of cases) {
    const refused = invoke(h, operation, input, {binding});
    assert.equal(refused.status, 2); assert.deepEqual(refused.result.reason_codes, [code]); assert.deepEqual(tree(h.root), bytes);
  }
  const changed = sealOperationalSelection({...h.selection,
    user_decision: {...h.selection.user_decision, decision_ref: 'fixture:different-selection'}});
  writeFileSync(h.path, JSON.stringify(changed));
  const switched = invoke(h, 'admit-phase', {...base(0, 'fixture:switch'), plan: prepared.result.plan,
    envelope: envelope(), prerequisite_receipt_refs: []}, {binding});
  assert.equal(switched.status, 2); assert.deepEqual(switched.result.reason_codes, ['selection.binding-mismatch']);
  assert.deepEqual(tree(h.root), bytes);
});

test('selected kernel refuses foreign cycle and raw domain writes before mutation', t => {
  const h = setup(t), kernel = createDurableEvolutionKernel({root: h.root, operational_selection: h.selection, owner_digest: owner});
  const before = tree(h.root);
  const command = materializeCoordinationCommand({...base(0, 'fixture:foreign'), cycle_ref: 'cycle:foreign', operation: 'work.lease',
    target: {record_kind: 'work', record_ref: 'task:assess'}, payload: {phase: 'interaction-evidence'}});
  assert.deepEqual(kernel.processCoordination(command).reason_codes, ['selection.cycle-mismatch']);
  assert.deepEqual(kernel.process({}).reason_codes, ['selection.command-scope-invalid']);
  assert.deepEqual(tree(h.root), before);
});
