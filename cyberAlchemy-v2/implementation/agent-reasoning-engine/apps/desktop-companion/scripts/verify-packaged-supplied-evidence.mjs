// Offline check using ordinary explicit selection in newly created private roots.
// Verify packaged JS independently first. No installed root is selected/activated.
// Inputs are explicitly supplied retained fixtures, never read from the archive.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute, join} from 'node:path';
import {canonicalJson} from '../../../packages/intent-route-resolver/index.mjs';
import {materializeInteractionLearningPackage, materializeInteractionOwnerDecision}
  from '../../../packages/evolution-runtime/src/interaction-learning-cycle-v1.mjs';

const PROFILE = 'are.evolution.supplied-evidence-v1';
// The selected package's APIs derive identity/profile/definition bindings.
// This dummy decision describes a disposable fixture, not authenticated approval.
const selectionProgram = `
import {pathToFileURL} from 'node:url';
const [managed, selectionOwner, profileOwner, protocolOwner, workspace, state, root, cycle] = process.argv.slice(1);
const {preflightManagedEvidence} = await import(pathToFileURL(managed));
const {sealOperationalSelection, operationalRootDigest} = await import(pathToFileURL(selectionOwner));
const {loadInteractionSuppliedEvidenceProfile} = await import(pathToFileURL(profileOwner));
const {evolutionProtocolDigest, loadCandidateCycleDefinitionRegistry} = await import(pathToFileURL(protocolOwner));
const profile = loadInteractionSuppliedEvidenceProfile();
const owner = preflightManagedEvidence({repository_root: workspace, state_dir: state,
  evolution_root: root, profile: profile.profile_id, construction: false}).selection;
const definition = loadCandidateCycleDefinitionRegistry().definitions.find(d => d.definition_ref === 'interaction-learning/v1');
const selection = sealOperationalSelection({schema_version: 'are.evolution-operational-selection/v1',
  owner_digest: owner.owner_digest, root_digest: operationalRootDigest(root), cycle_ref: cycle,
  cycle_definition_ref: definition.definition_ref, cycle_definition_digest: definition.definition_digest,
  execution_profile: {profile_ref: profile.profile_id, profile_digest: evolutionProtocolDigest(profile)},
  user_decision: {actor_id: 'user:packaged-evidence-fixture', actor_kind: 'user', decision_ref: 'fixture:selection-only'},
  enabled: true, authority_effect: 'none'});
process.stdout.write(JSON.stringify({schema_version: 'are.packaged-evidence-selection-fixture/v1', selection, authority_effect: 'none'}));
`;
// Command description only. Both fixture drivers execute the selected package's
// real owner APIs; this helper does not create a selection or grant authority.
export function suppliedEvidenceSelectionRequest({are, workspace, state, root, cycle_ref} = {}) {
  for (const path of [are, workspace, state, root])
    assert.ok(typeof path === 'string' && isAbsolute(path), 'package.evidence-selection-path-required');
  assert.ok(typeof cycle_ref === 'string' && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/u.test(cycle_ref),
    'package.evidence-selection-cycle-required');
  return Object.freeze({entry: Object.freeze(['--input-type=module', '-e', selectionProgram]),
    args: Object.freeze([
      join(are, 'packages/codex-app-server-wrapper/src/managed-supplied-evidence.mjs'),
      join(are, 'packages/evolution-runtime/src/operational-selection-v1.mjs'),
      join(are, 'packages/evolution-runtime/src/interaction-coordinator-binding-v1.mjs'),
      join(are, 'packages/evolution-runtime/src/protocol-v1.mjs'), workspace, state, root, cycle_ref])});
}
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const reference = value => `sha256:${hash(Buffer.from(`${canonicalJson(value)}\n`))}`;
function tree(root) {
  return Object.fromEntries(readdirSync(root, {recursive: true, withFileTypes: true})
    .filter(e => e.isFile()).map(e => {
      const path = join(e.parentPath, e.name);
      return [path.slice(root.length), hash(readFileSync(path))];
    }).sort(([a], [b]) => a.localeCompare(b)));
}

export function loadSuppliedEvidenceFixture(fixtureRoot, revision = 4) {
  assert.ok(typeof fixtureRoot === 'string' && isAbsolute(fixtureRoot), 'package.evidence-fixture-required');
  assert.ok([1, 4].includes(revision), 'package.evidence-fixture-revision');
  const identities = [];
  const read = name => {
    const path = join(fixtureRoot, name);
    assert.ok(lstatSync(path).isFile() && !lstatSync(path).isSymbolicLink(), 'package.evidence-fixture-not-regular');
    const bytes = readFileSync(path);
    assert.ok(bytes.length <= 512 * 1024, 'package.evidence-fixture-limit');
    identities.push({name, bytes: bytes.length, sha256: hash(bytes)});
    return JSON.parse(bytes);
  };
  const suffix = revision === 1 ? '' : `-v${revision}`;
  const evidence = {baseline: read('baseline.json'), hypothesis: read(`hypothesis${suffix}.json`),
    offline_screen: read(`offline-screen${suffix}.json`), run_manifest: read(`live-run${suffix}.json`),
    validation: read(`validation${suffix}.json`)};
  const decision_ref = read('owner-decision.json').decision_ref;
  const learning_package = materializeInteractionLearningPackage(evidence);
  const owner_decision = revision === 4
    ? materializeInteractionOwnerDecision({learning_package, evidence, decision_ref}) : null;
  return {input: {baseline: evidence.baseline, hypothesis: evidence.hypothesis,
    offline_screen: evidence.offline_screen, run_manifest: evidence.run_manifest,
    verdicts: evidence.validation.verdicts, decision_ref},
  expected: {validation: evidence.validation, learning_package, owner_decision}, identities};
}

/** Actual packaged CLIs; only this function's new private scratch tree is written. */
export async function verifyPackagedSuppliedEvidence({node, are, fixture_root, on_observation} = {}) {
  for (const path of [node, are]) assert.ok(typeof path === 'string' && isAbsolute(path), 'package.evidence-runtime-required');
  assert.ok(on_observation === undefined || typeof on_observation === 'function', 'package.evidence-observer-invalid');
  // Validate supplied files before creating any owner layout or launching code.
  const fixtures = [4, 1].map(revision => ({revision, ...loadSuppliedEvidenceFixture(fixture_root, revision)}));
  const home = mkdtempSync(join(tmpdir(), 'are-packaged-evidence-'));
  const env = {...process.env};
  for (const key of Object.keys(env)) if (/^(ARE_|NODE_OPTIONS$|NODE_PATH$|NODE_TEST_CONTEXT$)/u.test(key)) delete env[key];
  const run = (entry, args, input, status = 0) => {
    if (status === 0) assert.equal(args.includes('--construction-disabled-definitions'), false,
      'package.evidence-construction-positive-forbidden');
    const out = spawnSync(node, [...(Array.isArray(entry) ? entry : [join(are, entry)]), ...args], {input: input === undefined ? undefined : JSON.stringify(input),
      cwd: are, encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024,
      env: {...env, ARE_INTEGRATION_TEST_MODE: '0'}, windowsHide: true});
    assert.equal(out.error, undefined, 'package.evidence-child-error');
    assert.equal(out.signal, null, 'package.evidence-child-signal');
    let result;
    try {result = JSON.parse(out.stdout);} catch {assert.fail('package.evidence-child-output-invalid');}
    assert.equal(out.status, status, `package.evidence-child-status:${(result.reason_codes ?? []).join(',')}`);
    assert.equal(result.authority_effect, 'none');
    return result;
  };
  const cases = [];
  try {
    const workspace = join(home, 'workspace'); mkdirSync(workspace, {mode: 0o700});
    for (const fixture of fixtures) {
      const state = join(home, `private-r${fixture.revision}`), root = join(state, 'evolution');
      mkdirSync(state, {mode: 0o700}); mkdirSync(root, {mode: 0o700});
      const intakeArgs = ['managed-session', 'prepare-supplied-evidence', '--repository-root', workspace,
        '--state-dir', state, '--evolution-root', root, '--profile', PROFILE];
      const refused = (entry, args, input, code) => {
        const before = tree(state), result = run(entry, args, input, 2);
        assert.equal(result.ok, false); assert.ok(result.reason_codes.includes(code), `package.evidence-refusal:${code}`);
        assert.deepEqual(tree(state), before, 'package.evidence-refusal-mutated-owner');
        return result;
      };
      refused('bin/are.mjs', intakeArgs, fixture.input, 'command.definition-not-enabled');
      assert.deepEqual(readdirSync(root), []);
      const constructionIntake = [...intakeArgs, '--construction-disabled-definitions'];
      refused('bin/are.mjs', constructionIntake, fixture.input, 'managed-evidence.construction-test-only');
      const selectionRequest = suppliedEvidenceSelectionRequest({are, workspace, state, root,
        cycle_ref: fixture.input.hypothesis.cycle_id});
      const built = run(selectionRequest.entry, selectionRequest.args);
      assert.equal(built.schema_version, 'are.packaged-evidence-selection-fixture/v1');
      const selection = built.selection, selectionPath = join(state, 'supplied-evidence-selection.json');
      writeFileSync(selectionPath, `${canonicalJson(selection)}\n`, {mode: 0o600, flag: 'wx'});
      assert.deepEqual(readdirSync(root), [], 'package.evidence-selection-initialized-ledger');
      const selectedIntake = [...intakeArgs, '--operational-selection', selectionPath];
      refused('bin/are.mjs', [...selectedIntake, '--construction-disabled-definitions'], fixture.input, 'managed-evidence.selection-invalid');
      const selected = run('bin/are.mjs', selectedIntake, fixture.input), preparation = selected.preparation;
      assert.equal(selected.selection.definition_posture, 'explicit-operational-selection');
      assert.equal(selected.selection.operational_selection_digest, selection.selection_digest);
      assert.equal(preparation.plan.operational_selection_digest, selection.selection_digest);
      assert.equal(preparation.status, 'binding-prepared'); assert.equal(preparation.admission, 'not-requested');
      assert.equal(preparation.execution, 'not-started'); assert.equal(preparation.source_artifact_refs.length, 5);
      assert.equal(preparation.execution_profile.profile_ref, PROFILE);
      for (const role of ['validation', 'learning_package'])
        assert.equal(preparation.planned_output_refs[role], reference(fixture.expected[role]), `package.evidence-planned:${role}`);
      const retriedBefore = tree(state);
      assert.deepEqual(run('bin/are.mjs', selectedIntake, fixture.input).preparation, preparation);
      assert.deepEqual(tree(state), retriedBefore, 'package.evidence-input-retry-mutated-owner');
      const inspect = () => run('packages/evolution-runtime/bin/kernel.mjs', ['--root', root],
        {schema_version: 'are.evolution-kernel-request/v1', operation: 'inspect'}).value;
      const readArtifact = artifactRef => run(['--input-type=module', '-e',
        "import {pathToFileURL} from 'node:url';const {createDurableEvolutionKernel}=await import(pathToFileURL(process.argv[1]));const kernel=createDurableEvolutionKernel({root:process.argv[2]});process.stdout.write(JSON.stringify(kernel.readArtifact({artifact_ref:process.argv[3]})));"],
      [join(are, 'packages/evolution-runtime/src/durable-kernel-v1.mjs'), root, artifactRef]);
      assert.equal(inspect().commit_count, 0);
      const beforeAbsentReads = tree(state);
      for (const ref of Object.values(preparation.planned_output_refs)) assert.equal(readArtifact(ref).ok, false);
      assert.deepEqual(tree(state), beforeAbsentReads, 'package.evidence-absent-output-read-mutated-owner');
      const history = [];
      const observe = async expected => {
        const before = tree(state);
        const report = run('packages/evolution-runtime/bin/observe.mjs', ['--json', '--root', root]);
        assert.equal(report.evidence_status, 'verified'); assert.equal(report.supplied_evidence.binding_count, 1);
        const binding = report.supplied_evidence.bindings[0];
        assert.equal(binding.status, expected); assert.equal(binding.binding_ref, preparation.binding_ref);
        assert.equal(binding.execution_profile.profile_ref, PROFILE);
        assert.equal(binding.worker_liveness, 'not-observed'); assert.equal(report.supplied_evidence.worker_liveness, 'not-observed');
        assert.ok(report.definitions.every(d => !d.enabled && !d.admitted));
        assert.doesNotMatch(JSON.stringify(report.supplied_evidence), /verdicts|response_digest|baseline_digest|worker:/u);
        await on_observation?.({snapshot: report, expected_status: expected, revision: fixture.revision,
          selection_mode: 'ordinary-explicit-disposable-owner'});
        assert.deepEqual(tree(state), before, 'package.evidence-read-mutated-owner');
        history.push(expected); return report;
      };
      assert.equal((await observe('prepared')).cycle_count, 0);
      const common = (revision, key) => ({cycle_ref: preparation.cycle_ref, cycle_definition_ref: preparation.cycle_definition_ref,
        cycle_definition_digest: preparation.cycle_definition_digest, expected_event_revision: revision, idempotency_key: key,
        actor: {actor_id: 'agent:packaged-evidence-fixture', actor_kind: 'agent'}, worker_ref: null});
      const unselectedCoordinatorArgs = ['--root', root, '--profile', PROFILE,
        '--interaction-evidence-binding', preparation.binding_ref];
      const coordinatorArgs = [...unselectedCoordinatorArgs, '--operational-selection', selectionPath,
        '--owner-digest', selection.owner_digest, '--selection-digest', selection.selection_digest];
      const request = (operation, input) => ({schema_version: 'are.evolution-coordination-cli-request/v1', operation, input});
      const coordinate = (operation, input) => run('packages/evolution-runtime/bin/coordinate.mjs', coordinatorArgs, request(operation, input));
      const admitInput = {...common(0, 'package:admit'), phase: 'interaction-evidence', plan: preparation.plan,
        envelope: {schema_version: 'are.evolution-effect-envelope/v1', envelope_ref: 'envelope:packaged-evidence', cycle_ref: preparation.cycle_ref,
          cycle_definition_digest: preparation.cycle_definition_digest, authorization_ref: 'fixture:explicit-supplied-evidence-only',
          allowed_effect_classes: ['repository-read'], resource_limits: {maximum_attempts: 1, maximum_concurrency: 1,
            maximum_tokens: 0, maximum_cost: 0, maximum_elapsed_seconds: 120},
          expires_at: new Date(Date.now() + 300_000).toISOString(), enabled: true, authority_effect: 'none'}, prerequisite_receipt_refs: []};
      refused('packages/evolution-runtime/bin/coordinate.mjs', coordinatorArgs.map(arg => arg === PROFILE ? 'foreign-profile' : arg),
        request('admit-phase', admitInput), 'coordination.request-invalid');
      refused('packages/evolution-runtime/bin/coordinate.mjs', unselectedCoordinatorArgs,
        request('admit-phase', admitInput), 'selection.binding-mismatch');
      refused('packages/evolution-runtime/bin/coordinate.mjs', [...coordinatorArgs, '--construction-disabled-definitions'],
        request('admit-phase', admitInput), 'coordination.request-invalid');
      assert.equal(coordinate('admit-phase', admitInput).disposition, 'accepted');
      await observe('admitted');
      const outputs = [];
      for (const [i, task] of preparation.plan.tasks.entries()) {
        const leaseInput = {...common(1 + i * 2, `package:lease:${i}`), phase: 'interaction-evidence', task_ref: task.task_id,
          worker_ref: 'worker:packaged-local-evidence', rationale: 'explicit supplied evidence validation only', effect_class: 'repository-read',
          resource_request: {tokens: 0, cost: 0, elapsed_seconds: 1}, lease_seconds: 120};
        refused('packages/evolution-runtime/bin/coordinate.mjs', coordinatorArgs,
          request('lease-work', {...leaseInput, resource_request: {tokens: 1, cost: 0, elapsed_seconds: 1}}), 'interaction.profile-resource-refused');
        assert.equal(coordinate('lease-work', leaseInput).disposition, 'accepted'); await observe('leased');
        const active = inspect().coordination.phases[0].work_items[i].active_lease;
        const input = {...common(2 + i * 2, `package:execute:${i}`), phase: 'interaction-evidence', task_ref: task.task_id,
          worker_ref: 'worker:packaged-local-evidence', lease_ref: active.lease_ref, fencing_token: active.fencing_token};
        refused('packages/evolution-runtime/bin/coordinate.mjs', coordinatorArgs,
          request('execute-interaction-work', {...input, outcome: 'succeeded'}), 'coordination.request-invalid');
        if (i === 2 && fixture.revision === 1) {
          refused('packages/evolution-runtime/bin/coordinate.mjs', coordinatorArgs, request('execute-interaction-work', input),
            'interaction.execution-retention-ineligible');
          await observe('leased'); break;
        }
        const output = coordinate('execute-interaction-work', input);
        assert.equal(output.execution.status, 'verified-settled');
        const role = ['validation', 'learning_package', 'owner_decision'][i];
        assert.equal(output.execution.role, role); assert.equal(output.execution.artifact_ref, reference(fixture.expected[role]));
        // Fresh bundled process reads the actual owned artifact, not caller success.
        const stored = readArtifact(output.execution.artifact_ref);
        assert.equal(stored.ok, true);
        assert.deepEqual(JSON.parse(Buffer.from(stored.value.bytes_base64, 'base64')), fixture.expected[role]);
        outputs.push({role, artifact_ref: output.execution.artifact_ref});
        const before = tree(state), duplicate = run('packages/evolution-runtime/bin/coordinate.mjs', coordinatorArgs,
          request('execute-interaction-work', input), 2);
        assert.equal(duplicate.ok, false); // Settled work cannot redispatch after acknowledgement loss.
        assert.ok(duplicate.reason_codes.includes('command.stale-revision'));
        assert.deepEqual(tree(state), before, 'package.evidence-settled-redispatch-mutated-owner');
        await observe(i === 2 ? 'settled' : 'partially-settled');
      }
      const final = inspect(), beforeReopen = tree(state), reopened = inspect();
      assert.deepEqual(reopened, final); assert.deepEqual(tree(state), beforeReopen);
      assert.deepEqual(final.coordination.phases[0].work_items.map(t => t.state),
        fixture.revision === 4 ? ['completed', 'completed', 'completed'] : ['completed', 'completed', 'leased']);
      assert.equal(final.coordination.phases[0].accounting.tokens, 0); assert.equal(final.coordination.phases[0].accounting.cost, 0);
      const recovered = run('packages/evolution-runtime/bin/kernel.mjs', ['--root', root],
        {schema_version: 'are.evolution-kernel-request/v1', operation: 'recover'});
      assert.deepEqual(recovered.value, final);
      await observe(fixture.revision === 4 ? 'settled' : 'leased');
      cases.push({revision: fixture.revision, input_identities: fixture.identities, history, outputs,
        selection_mode: 'ordinary-explicit-disposable-owner', selection_digest: selection.selection_digest,
        intake_posture: selected.selection.definition_posture,
        final_work_states: final.coordination.phases[0].work_items.map(t => t.state),
        counters: {tokens: 0, cost: 0}, retention: fixture.revision === 4 ? 'candidate-materialized-not-applied' : 'refused-ineligible'});
    }
    return {schema_version: 'are.packaged-supplied-evidence-check/v1', ok: true, cases,
      selection_mode: 'ordinary-explicit-disposable-owner', ordinary_selection_exercised: true,
      construction_positive_used: false, installed_activation: false,
      supplied_inputs: 'explicit-retained-construction-fixtures', worker_liveness: 'not-observed',
      read_bytes_unchanged: true, production_disabled: true, external_provider_requests: 0,
      new_research: false, lessons_applied: false, operational_activation: false, authority_effect: 'none'};
  } finally {rmSync(home, {recursive: true, force: true});}
}
