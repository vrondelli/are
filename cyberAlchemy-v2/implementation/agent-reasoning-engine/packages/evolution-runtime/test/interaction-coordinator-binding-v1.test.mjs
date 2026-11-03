import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {DatabaseSync} from "node:sqlite";
import test from "node:test";
import {createDurableEvolutionKernel, createEvolutionCoordinator, evolutionProtocolDigest,
  loadCandidateCycleDefinitionRegistry, observeDurableEvolution} from "../index.mjs";
import {canonicalJson} from "../../intent-route-resolver/index.mjs";
import {materializeInteractionLearningPackage, materializeInteractionLiveValidation,
  materializeInteractionOwnerDecision} from "../src/interaction-learning-cycle-v1.mjs";
import {openSqliteEvolutionLedgerStore} from "../src/sqlite-ledger-store-v1.mjs";

const registry = loadCandidateCycleDefinitionRegistry();
const definition = registry.definitions.find(d => d.cycle_kind === "interaction-learning");
const actor = {actor_id: "agent:domain-binding-test", actor_kind: "agent"};
const cli = fileURLToPath(new URL("../bin/coordinate.mjs", import.meta.url));
const clock = "2026-10-08T12:00:00.000Z";
const canonicalBytes = value => Buffer.from(`${canonicalJson(value)}\n`);
function tree(root) {
  return Object.fromEntries(readdirSync(root, {recursive: true, withFileTypes: true}).filter(entry => entry.isFile()).map(entry => {
    const path = join(entry.parentPath, entry.name);
    return [path.slice(root.length), createHash("sha256").update(readFileSync(path)).digest("hex")];
  }));
}
function artifacts(revision = 4) {
  const dir = new URL("../evidence/interaction-learning-objective-cycle-v1/runtime/cycles/interaction-learning-objective-cycle-v1/", import.meta.url);
  const read = name => JSON.parse(readFileSync(new URL(name, dir)));
  const suffix = revision === 1 ? '' : `-v${revision}`;
  const v = {baseline: read("baseline.json"), hypothesis: read(`hypothesis${suffix}.json`),
    offline_screen: read(`offline-screen${suffix}.json`), run_manifest: read(`live-run${suffix}.json`), validation: read(`validation${suffix}.json`)};
  const learning_package = materializeInteractionLearningPackage(v);
  const decision_ref = read("owner-decision.json").decision_ref;
  return {...v, learning_package, decision_ref, owner_decision: v.validation.disposition === 'candidate-supported'
    ? materializeInteractionOwnerDecision({learning_package, evidence: v, decision_ref}) : null};
}
function envelope(cycle_ref) {
  return {schema_version: "are.evolution-effect-envelope/v1", envelope_ref: "envelope:domain-binding-test",
    cycle_ref, cycle_definition_digest: definition.definition_digest, authorization_ref: "fixture:construction-only",
    allowed_effect_classes: ["repository-read"], resource_limits: {maximum_attempts: 1, maximum_concurrency: 1,
      maximum_tokens: 0, maximum_cost: 0, maximum_elapsed_seconds: 120}, expires_at: "2030-01-01T00:00:00.000Z", enabled: true, authority_effect: "none"};
}
function base(cycle_ref, revision, key) {
  return {cycle_ref, cycle_definition_ref: definition.definition_ref, cycle_definition_digest: definition.definition_digest,
    expected_event_revision: revision, idempotency_key: key, actor, worker_ref: null};
}
function invoke(root, operation, input, {binding = null, construction = true, profile = null} = {}) {
  const args = [cli, "--root", root, ...(construction ? ["--construction-disabled-definitions"] : []),
    ...(binding ? ["--interaction-evidence-binding", binding] : []), ...(profile ? ['--profile', profile] : [])];
  const out = spawnSync(process.execPath, args, {input: JSON.stringify({schema_version: "are.evolution-coordination-cli-request/v1", operation, input}), encoding: "utf8"});
  return {status: out.status, result: JSON.parse(out.stdout)};
}
function suppliedInput(revision = 4) {
  const v = artifacts(revision);
  return Object.fromEntries(['baseline', 'hypothesis', 'offline_screen', 'run_manifest', 'decision_ref'].map(k => [k, v[k]])
    .concat([['verdicts', v.validation.verdicts]]));
}
test('supplied-evidence preparation registers input only and returns a profile-bound binding and plan', async () => {
  const root = mkdtempSync(join(tmpdir(), 'are-supplied-input-'));
  try {
    const {prepareInteractionCoordinatorEvidence} = await import('../src/interaction-coordinator-binding-v1.mjs');
    assert.equal(typeof prepareInteractionCoordinatorEvidence, 'function');
    const kernel = createDurableEvolutionKernel({root, require_enabled: false});
    const out = prepareInteractionCoordinatorEvidence({kernel, input: suppliedInput(), require_enabled: false,
      execution_profile: 'are.evolution.supplied-evidence-v1'});
    assert.equal(out.ok, true, JSON.stringify(out)); assert.equal(out.status, 'binding-prepared');
    assert.equal(out.plan.execution_profile.profile_ref, 'are.evolution.supplied-evidence-v1');
    assert.equal(out.source_artifact_refs.length, 5);
    assert.equal(kernel.readArtifact({artifact_ref: out.planned_output_refs.validation}).ok, false);
    assert.equal(kernel.readArtifact({artifact_ref: out.planned_output_refs.learning_package}).ok, false);
    assert.equal(kernel.inspect().value.commit_count, 0);
    assert.equal(kernel.inspect().value.coordination, undefined);
    const bytes = tree(root);
    assert.deepEqual(prepareInteractionCoordinatorEvidence({kernel, input: suppliedInput(), require_enabled: false,
      execution_profile: 'are.evolution.supplied-evidence-v1'}), out);
    assert.deepEqual(tree(root), bytes);
  } finally {rmSync(root, {recursive: true, force: true});}
});

test('supplied-evidence preparation CLI completes zero-root-to-settlement without caller output or binding fabrication', () => {
  const root = mkdtempSync(join(tmpdir(), 'are-supplied-cli-')), profile = 'are.evolution.supplied-evidence-v1';
  try {
    const prepared = invoke(root, 'prepare-interaction-evidence', suppliedInput(), {profile});
    assert.equal(prepared.status, 0, JSON.stringify(prepared));
    const p = prepared.result, kernel = createDurableEvolutionKernel({root, require_enabled: false});
    assert.equal(kernel.inspect().value.commit_count, 0);
    const observe = expected => {
      const before = tree(root), out = observeDurableEvolution({root});
      assert.equal(out.evidence_status, 'verified');
      assert.equal(out.supplied_evidence.binding_count, 1);
      assert.equal(out.supplied_evidence.bindings[0].status, expected, JSON.stringify(out.supplied_evidence));
      assert.equal(out.supplied_evidence.bindings[0].execution_profile.profile_ref, profile);
      assert.equal(out.supplied_evidence.worker_liveness, 'not-observed');
      assert.deepEqual(tree(root), before, 'Owning observation must not register, admit or repair.');
      return out;
    };
    assert.equal(observe('prepared').cycle_count, 0);
    const bytes = tree(root);
    assert.deepEqual(invoke(root, 'prepare-interaction-evidence', suppliedInput(), {profile}).result, p);
    assert.deepEqual(tree(root), bytes);
    const opts = {profile, binding: p.binding_ref};
    assert.equal(invoke(root, 'admit-phase', {...base(p.cycle_ref, 0, 'prepared:admit'), phase: 'interaction-evidence',
      plan: p.plan, envelope: envelope(p.cycle_ref), prerequisite_receipt_refs: []}, opts).result.disposition, 'accepted');
    observe('admitted');
    for (const [i, task] of p.plan.tasks.entries()) {
      assert.equal(invoke(root, 'lease-work', {...base(p.cycle_ref, 1 + i * 2, `prepared:lease:${i}`), phase: 'interaction-evidence',
        task_ref: task.task_id, worker_ref: 'worker:local-evidence', rationale: 'explicit supplied evidence only', effect_class: 'repository-read',
        resource_request: {tokens: 0, cost: 0, elapsed_seconds: 1}, lease_seconds: 30}, opts).result.disposition, 'accepted');
      observe('leased');
      const active = kernel.inspect().value.coordination.phases[0].work_items[i].active_lease;
      const done = invoke(root, 'execute-interaction-work', {...base(p.cycle_ref, 2 + i * 2, `prepared:execute:${i}`), phase: 'interaction-evidence',
        task_ref: task.task_id, worker_ref: 'worker:local-evidence', lease_ref: active.lease_ref, fencing_token: active.fencing_token}, opts);
      assert.equal(done.status, 0, JSON.stringify(done)); assert.equal(done.result.execution.status, 'verified-settled');
      observe(i === 2 ? 'settled' : 'partially-settled');
    }
    const actual = kernel.inspect().value;
    assert.deepEqual(actual.coordination.phases[0].work_items.map(t => t.state), ['completed', 'completed', 'completed']);
    assert.deepEqual(createDurableEvolutionKernel({root, require_enabled: false}).inspect().value, actual);
    assert.deepEqual(kernel.recover().value, actual);
    assert.equal(observe('settled').supplied_evidence.bindings[0].work_state_counts.completed, 3);
  } finally {rmSync(root, {recursive: true, force: true});}
});

test('supplied evidence observation preserves incomplete input, legacy profile and bounded binding states', async () => {
  const root = mkdtempSync(join(tmpdir(), 'are-supplied-observation-'));
  try {
    const {prepareInteractionCoordinatorEvidence, observeInteractionEvidenceBindings} = await import('../src/interaction-coordinator-binding-v1.mjs');
    const kernel = createDurableEvolutionKernel({root, require_enabled: false});
    const p = prepareInteractionCoordinatorEvidence({kernel, input: suppliedInput(), require_enabled: false,
      execution_profile: 'are.evolution.supplied-evidence-v1'});
    assert.equal(p.ok, true);
    const binding = kernel.readArtifact({artifact_ref: p.binding_ref}).value;
    const manifest = JSON.parse(Buffer.from(binding.bytes_base64, 'base64'));
    const put = value => kernel.putArtifact({bytes: canonicalBytes(value), media_type: 'application/json', semantic_binding: binding.identity.semantic_binding}).value;
    const {execution_profile, ...legacy} = manifest;
    put(legacy);
    let out = observeDurableEvolution({root}).supplied_evidence;
    assert.deepEqual(out.bindings.map(row => row.status).sort(), ['prepared', 'profile-not-recorded']);
    const reader = {readArtifact(input) {return input.artifact_ref === p.source_artifact_refs[0] ? {ok: false} : kernel.readArtifact(input);}};
    const missing = observeInteractionEvidenceBindings({kernel: reader, artifacts: [binding.identity]});
    assert.equal(missing.bindings[0].status, 'inputs-unconfirmed');
    assert.equal(missing.bindings[0].work_state_counts, null);
    const invalid = put({...manifest, execution_profile: {...execution_profile, profile_digest: 'a'.repeat(64)}});
    out = observeDurableEvolution({root}).supplied_evidence;
    assert.equal(out.bindings.find(row => row.binding_ref === invalid.artifact_id).status, 'binding-unconfirmed');
    for (const invalidValue of [null, 'untyped source']) {
      const bad = put(invalidValue);
      const projected = observeDurableEvolution({root});
      assert.equal(projected.evidence_status, 'verified');
      assert.equal(projected.supplied_evidence.bindings.find(row => row.binding_ref === bad.artifact_id).status, 'binding-unconfirmed');
    }
    for (let i = 0; i < 5; i++) {
      const next = structuredClone(manifest); next.tasks[2].decision_ref = `decision:bounded:${i}`; put(next);
    }
    const before = tree(root); out = observeDurableEvolution({root}).supplied_evidence;
    assert.equal(out.binding_count, 10); assert.equal(out.bindings.length, 8); assert.equal(out.bindings_truncated, true);
    assert.deepEqual(out.bindings.map(row => row.binding_ref), [...out.bindings.map(row => row.binding_ref)].sort());
    assert.deepEqual(tree(root), before);
    assert.doesNotMatch(JSON.stringify(out), /verdicts|response_digest|baseline_digest|worker:|decision:bounded/);
  } finally {rmSync(root, {recursive: true, force: true});}
});

test('supplied evidence observation refuses a mismatched admitted profile plan without repair', () => {
  const root = mkdtempSync(join(tmpdir(), 'are-supplied-plan-observation-')), profile = 'are.evolution.supplied-evidence-v1';
  try {
    const p = invoke(root, 'prepare-interaction-evidence', suppliedInput(), {profile}).result;
    assert.equal(invoke(root, 'admit-phase', {...base(p.cycle_ref, 0, 'observation:conflict'), phase: 'interaction-evidence',
      plan: p.plan, envelope: envelope(p.cycle_ref), prerequisite_receipt_refs: []}, {profile, binding: p.binding_ref}).result.disposition, 'accepted');
    const kernel = createDurableEvolutionKernel({root, require_enabled: false});
    const original = kernel.readArtifact({artifact_ref: p.binding_ref}).value;
    const other = JSON.parse(Buffer.from(original.bytes_base64, 'base64'));
    other.tasks[2].decision_ref = 'decision:different-preparation';
    const identity = kernel.putArtifact({bytes: canonicalBytes(other), media_type: 'application/json',
      semantic_binding: original.identity.semantic_binding}).value;
    const before = tree(root), out = observeDurableEvolution({root});
    const conflict = out.supplied_evidence.bindings.find(row => row.binding_ref === identity.artifact_id);
    assert.equal(out.evidence_status, 'verified'); assert.equal(conflict.status, 'plan-conflict');
    assert.equal(conflict.work_state_counts, null); assert.deepEqual(tree(root), before);
  } finally {rmSync(root, {recursive: true, force: true});}
});

for (const revision of [1, 2, 3, 4]) test(`supplied-evidence preparation revision${revision} computes exact planned hashes and preserves counterevidence`, async () => {
  const root = mkdtempSync(join(tmpdir(), 'are-supplied-revision-'));
  try {
    const {prepareInteractionCoordinatorEvidence} = await import('../src/interaction-coordinator-binding-v1.mjs');
    const kernel = createDurableEvolutionKernel({root, require_enabled: false}), v = artifacts(revision);
    const out = prepareInteractionCoordinatorEvidence({kernel, input: suppliedInput(revision), require_enabled: false,
      execution_profile: 'are.evolution.supplied-evidence-v1'});
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.equal(out.planned_output_refs.validation, `sha256:${createHash('sha256').update(canonicalBytes(v.validation)).digest('hex')}`);
    assert.equal(out.planned_output_refs.learning_package, `sha256:${createHash('sha256').update(canonicalBytes(v.learning_package)).digest('hex')}`);
    assert.equal(out.admission, 'not-requested'); assert.equal(out.execution, 'not-started');
    assert.equal(kernel.inspect().value.commit_count, 0);
  } finally {rmSync(root, {recursive: true, force: true});}
});

for (const [name, mutate] of [
  ['caller output', v => {v.validation = {}; }],
  ['caller path', v => {v.baseline_path = '/not-allowed';}],
  ['nested private field', v => {v.run_manifest.scenarios[0].structural.private_prompt = 'DO_NOT_REGISTER';}],
  ['unknown nested vector', v => {v.baseline.partitions.discovery.episode_refs = [{private_prompt: 'DO_NOT_REGISTER'}];}],
  ['foreign hypothesis run', v => {v.run_manifest.hypothesis_digest = 'f'.repeat(64); const{run_digest,...m}=v.run_manifest; v.run_manifest.run_digest=evolutionProtocolDigest(m);}],
  ['foreign cycle', v => {v.run_manifest.cycle_id = 'cycle:foreign'; const{run_digest,...m}=v.run_manifest; v.run_manifest.run_digest=evolutionProtocolDigest(m);}],
  ['corrupt baseline', v => {v.baseline.baseline_digest = 'f'.repeat(64);}],
  ['missing verdict', v => {v.verdicts.pop();}],
  ['unknown verdict field', v => {v.verdicts[0].private_prompt = 'DO_NOT_REGISTER';}],
  ['invalid decision reference', v => {v.decision_ref = '/not/an/owner/decision';}],
]) test(`supplied-evidence preparation refuses ${name} before registration`, async () => {
  const root = mkdtempSync(join(tmpdir(), 'are-supplied-refusal-'));
  try {
    const {prepareInteractionCoordinatorEvidence} = await import('../src/interaction-coordinator-binding-v1.mjs');
    const kernel = createDurableEvolutionKernel({root, require_enabled: false}), input = suppliedInput(); mutate(input);
    const bytes = tree(root), out = prepareInteractionCoordinatorEvidence({kernel, input, require_enabled: false,
      execution_profile: 'are.evolution.supplied-evidence-v1'});
    assert.equal(out.ok, false, JSON.stringify(out)); assert.deepEqual(tree(root), bytes);
    assert.equal(JSON.stringify(out).includes('DO_NOT_REGISTER'), false);
  } finally {rmSync(root, {recursive: true, force: true});}
});

test('supplied-evidence preparation defaults and malformed or oversized CLI input cannot write', async () => {
  const root = mkdtempSync(join(tmpdir(), 'are-supplied-bounds-')), profile = 'are.evolution.supplied-evidence-v1';
  try {
    const {prepareInteractionCoordinatorEvidence} = await import('../src/interaction-coordinator-binding-v1.mjs');
    const kernel = createDurableEvolutionKernel({root, require_enabled: false}), bytes = tree(root);
    const out = prepareInteractionCoordinatorEvidence({kernel, input: suppliedInput(), execution_profile: profile});
    assert.equal(out.ok, false); assert.ok(out.reason_codes.includes('command.definition-not-enabled'));
    for (const opts of [{profile, construction: false}, {}, {profile, binding: 'sha256:'+'f'.repeat(64)}]) {
      assert.equal(invoke(root, 'prepare-interaction-evidence', suppliedInput(), opts).status, 2); assert.deepEqual(tree(root), bytes);
    }
    const input = suppliedInput(); input.hypothesis.statement = 'x'.repeat(1024 * 1024);
    assert.equal(prepareInteractionCoordinatorEvidence({kernel, input, execution_profile: profile, require_enabled: false}).reason_codes[0], 'interaction.preparation-input-limit-exceeded');
    const oversized = invoke(root, 'prepare-interaction-evidence', input, {profile});
    assert.equal(oversized.status, 2); assert.equal(oversized.result.reason_codes[0], 'coordination.request-limit-exceeded');
    assert.deepEqual(tree(root), bytes);
  } finally {rmSync(root, {recursive: true, force: true});}
});

test('supplied-evidence preparation rejects registered metadata collision and conflicting admitted plan before writes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'are-supplied-conflict-')), profile = 'are.evolution.supplied-evidence-v1';
  try {
    const {prepareInteractionCoordinatorEvidence} = await import('../src/interaction-coordinator-binding-v1.mjs');
    const kernel = createDurableEvolutionKernel({root, require_enabled: false}), input = suppliedInput();
    const first = prepareInteractionCoordinatorEvidence({kernel, input, execution_profile: profile, require_enabled: false}); assert.equal(first.ok, true);
    assert.equal(invoke(root, 'admit-phase', {...base(first.cycle_ref, 0, 'prepared:admit'), phase: 'interaction-evidence', plan: first.plan,
      envelope: envelope(first.cycle_ref), prerequisite_receipt_refs: []}, {profile, binding: first.binding_ref}).result.disposition, 'accepted');
    const bytes = tree(root); input.decision_ref = 'decision:different';
    const conflict = prepareInteractionCoordinatorEvidence({kernel, input, execution_profile: profile, require_enabled: false});
    assert.equal(conflict.ok, false); assert.ok(conflict.reason_codes.includes('interaction.preparation-phase-conflict')); assert.deepEqual(tree(root), bytes);
  } finally {rmSync(root, {recursive: true, force: true});}
  const other = mkdtempSync(join(tmpdir(), 'are-supplied-metadata-'));
  try {
    const {prepareInteractionCoordinatorEvidence} = await import('../src/interaction-coordinator-binding-v1.mjs');
    const kernel = createDurableEvolutionKernel({root: other, require_enabled: false}), input = suppliedInput();
    assert.equal(kernel.putArtifact({bytes: canonicalBytes(input.baseline), media_type: 'application/json', semantic_binding: {
      cycle_ref: 'cycle:foreign', cycle_definition_digest: definition.definition_digest, role: 'baseline', provenance_refs: ['fixture:foreign'], claim_ceiling: 'test-only'}}).ok, true);
    const bytes = tree(other), out = prepareInteractionCoordinatorEvidence({kernel, input, execution_profile: profile, require_enabled: false});
    assert.equal(out.ok, false); assert.ok(out.reason_codes.includes('interaction.preparation-artifact-conflict')); assert.deepEqual(tree(other), bytes);
  } finally {rmSync(other, {recursive: true, force: true});}
});

test('supplied-evidence preparation lost registration acknowledgement preserves verified prefix and fresh retry deduplicates', async () => {
  const root = mkdtempSync(join(tmpdir(), 'are-supplied-partial-')), profile = 'are.evolution.supplied-evidence-v1';
  try {
    const {prepareInteractionCoordinatorEvidence} = await import('../src/interaction-coordinator-binding-v1.mjs');
    const kernel = createDurableEvolutionKernel({root, require_enabled: false}); let calls = 0;
    const interrupted = {...kernel, putArtifact(input) {const r = kernel.putArtifact(input); if (++calls === 2) throw Error('PRIVATE_INJECTED_DETAIL'); return r;}};
    const failure = prepareInteractionCoordinatorEvidence({kernel: interrupted, input: suppliedInput(), execution_profile: profile, require_enabled: false});
    assert.equal(failure.ok, false); assert.equal(failure.preparation.status, 'registration-unconfirmed');
    assert.equal(failure.preparation.verified_artifact_refs.length, 1); assert.equal(JSON.stringify(failure).includes('PRIVATE_INJECTED_DETAIL'), false);
    const prefix = tree(root), fresh = createDurableEvolutionKernel({root, require_enabled: false});
    const out = prepareInteractionCoordinatorEvidence({kernel: fresh, input: suppliedInput(), execution_profile: profile, require_enabled: false});
    assert.equal(out.ok, true); const after = tree(root);
    for (const[p,h]of Object.entries(prefix))assert.equal(after[p],h);
    assert.equal(fresh.inspect().value.commit_count, 0);
    assert.deepEqual(prepareInteractionCoordinatorEvidence({kernel: fresh, input: suppliedInput(), execution_profile: profile, require_enabled: false}),out);
    assert.deepEqual(tree(root), after);
  } finally {rmSync(root, {recursive: true, force: true});}
});

test('supplied-evidence preparation refuses a corrupt registered owner before repair or registration', async () => {
  const root = mkdtempSync(join(tmpdir(), 'are-supplied-corrupt-')), profile = 'are.evolution.supplied-evidence-v1';
  try {
    const {prepareInteractionCoordinatorEvidence} = await import('../src/interaction-coordinator-binding-v1.mjs');
    const kernel = createDurableEvolutionKernel({root, require_enabled: false});
    const first = prepareInteractionCoordinatorEvidence({kernel, input: suppliedInput(), execution_profile: profile, require_enabled: false}); assert.equal(first.ok, true);
    const hash = first.source_artifact_refs[0].slice(7);
    writeFileSync(join(root, 'objects', 'sha256', hash.slice(0, 2), hash.slice(2)), 'corrupt source');
    const before = tree(root), out = prepareInteractionCoordinatorEvidence({kernel, input: suppliedInput(), execution_profile: profile, require_enabled: false});
    assert.equal(out.ok, false); assert.ok(out.reason_codes.includes('interaction.preparation-owner-unavailable'));
    assert.deepEqual(tree(root), before);
  } finally {rmSync(root, {recursive: true, force: true});}
});

test('supplied-evidence preparation cannot turn a storage acknowledgement without owning bytes into prepared evidence', async () => {
  const root = mkdtempSync(join(tmpdir(), 'are-supplied-false-ack-')), profile = 'are.evolution.supplied-evidence-v1';
  try {
    const {prepareInteractionCoordinatorEvidence} = await import('../src/interaction-coordinator-binding-v1.mjs');
    const kernel = createDurableEvolutionKernel({root, require_enabled: false}), before = tree(root);
    const out = prepareInteractionCoordinatorEvidence({kernel: {...kernel, putArtifact() {return {ok: true};}}, input: suppliedInput(), execution_profile: profile, require_enabled: false});
    assert.equal(out.ok, false); assert.equal(out.preparation.status, 'registration-unconfirmed');
    assert.deepEqual(out.preparation.verified_artifact_refs, []); assert.deepEqual(tree(root), before);
  } finally {rmSync(root, {recursive: true, force: true});}
});

test("CLI no longer admits a hash-only generic interaction plan without a domain binding", () => {
  const root = mkdtempSync(join(tmpdir(), "are-generic-domain-negative-"));
  try {
    const material = {schema_version: "are.research-work-plan/v1", tasks: [{task_id: "task:generic", title: "Fake verification",
      owner: "agent", lane: "product-construction", stage: "validation", question_ref: "question:generic", depends_on: [],
      completion_criteria: ["criterion:fake"], validator_ref: "are.evolution.evidence-binding/v1"}],
      topological_order: ["task:generic"], authority_effect: "none"};
    const plan = {...material, plan_digest: evolutionProtocolDigest(material)};
    const out = invoke(root, "admit-phase", {...base("cycle:generic", 0, "generic:admit"), phase: "validation", plan,
      envelope: envelope("cycle:generic"), prerequisite_receipt_refs: []});
    assert.equal(out.status, 2);
    assert.ok(out.result.reason_codes.includes("coordination.cycle-validator-missing:interaction-learning"));
    assert.equal(createDurableEvolutionKernel({root, require_enabled: false}).inspect().value.commit_count, 0);
  } finally {rmSync(root, {recursive: true, force: true});}
});

async function harness({production = false, register_outputs = true, modify_source = null, revision = 4, execution_profile = null} = {}) {
  const {createInteractionCoordinatorBinding} = await import("../src/interaction-coordinator-binding-v1.mjs");
  const root = mkdtempSync(join(tmpdir(), "are-domain-coordinator-"));
  try {
  const kernel = createDurableEvolutionKernel({root, require_enabled: !production ? false : true});
  const v = artifacts(revision), cycle_ref = v.hypothesis.cycle_id;
  if (modify_source) modify_source(v);
  const put = (role, value) => {
    const out = kernel.putArtifact({bytes: canonicalBytes(value), media_type: "application/json", semantic_binding: {
      cycle_ref, cycle_definition_digest: definition.definition_digest, role, provenance_refs: ["fixture:retained-artifact"], claim_ceiling: "construction-only, non-activating"}});
    assert.equal(out.ok, true, JSON.stringify(out)); return out.value;
  };
  const ids = Object.fromEntries(["baseline", "hypothesis", "offline_screen", "run_manifest", "validation", "learning_package"].map(role => [role,
    !register_outputs && ["validation", "learning_package"].includes(role)
      ? {artifact_id: `sha256:${createHash("sha256").update(canonicalBytes(v[role])).digest("hex")}`} : put(role, v[role])]));
  const verdicts = put("verdicts", {schema_version: "are.interaction-cycle-verdict-input/v1", cycle_ref,
    hypothesis_digest: v.hypothesis.hypothesis_digest, run_digest: v.run_manifest.run_digest, verdicts: v.validation.verdicts, authority_effect: "none"});
  const tasks = [
    {task_id: "task:assess", stage: "assess", input_artifacts: {hypothesis: ids.hypothesis.artifact_id, run_manifest: ids.run_manifest.artifact_id, verdicts: verdicts.artifact_id}, decision_ref: null},
    {task_id: "task:package", stage: "package", input_artifacts: Object.fromEntries(["baseline", "hypothesis", "offline_screen", "run_manifest", "validation"].map(role => [role, ids[role].artifact_id])), decision_ref: null},
    {task_id: "task:retain", stage: "retain", input_artifacts: Object.fromEntries(Object.entries(ids).map(([role, id]) => [role, id.artifact_id])), decision_ref: v.decision_ref},
  ];
  const binding = put("interaction_coordinator_binding", {schema_version: "are.interaction-coordinator-binding/v1", cycle_ref,
    cycle_definition_digest: definition.definition_digest, tasks, authority_effect: "none"});
  const configured = createInteractionCoordinatorBinding({kernel, binding_ref: binding.artifact_id, require_enabled: production, execution_profile});
  assert.equal(configured.ok, true, JSON.stringify(configured));
  const planMaterial = {schema_version: "are.research-work-plan/v1", tasks: tasks.map((t, i) => ({task_id: t.task_id, title: `Verify ${t.stage}`,
    owner: "agent", lane: "product-construction", stage: t.stage, question_ref: "question:interaction-evidence",
    depends_on: i === 0 ? [] : [tasks[i - 1].task_id], completion_criteria: [`interaction.${t.stage}.verified`], validator_ref: configured.validator_ref})),
    topological_order: tasks.map(t => t.task_id), authority_effect: "none",
    ...(configured.execution_profile ? {execution_profile: configured.execution_profile} : {})};
  const plan = {...planMaterial, plan_digest: evolutionProtocolDigest(planMaterial)};
  const coordinator = createEvolutionCoordinator({kernel, registry, validators: configured.validators, cycle_validators: configured.cycle_validators,
    verify_plan: p => {const {plan_digest, ...material} = p; return plan_digest === evolutionProtocolDigest(material);}, now: () => clock});
  return {root, kernel, coordinator, configured, binding, tasks, plan, cycle_ref, v, ids, put,
    close: () => rmSync(root, {recursive: true, force: true})};
  } catch (error) {rmSync(root, {recursive: true, force: true}); throw error;}
}
function admit(h, plan = h.plan) {
  return h.coordinator.admitPhase({...base(h.cycle_ref, 0, "domain:admit"), phase: "interaction-evidence", plan,
    envelope: envelope(h.cycle_ref), prerequisite_receipt_refs: []});
}
function lease(h, index, revision) {
  const task_ref = h.tasks[index].task_id;
  const out = h.coordinator.leaseWork({...base(h.cycle_ref, revision, `domain:lease:${index}`), phase: "interaction-evidence", task_ref,
    worker_ref: "worker:local-evidence", rationale: "verify exact current-source evidence, no provider", effect_class: "repository-read",
    resource_request: {tokens: 0, cost: 0, elapsed_seconds: 1}, lease_seconds: 30});
  assert.equal(out.disposition, "accepted", JSON.stringify(out));
  return h.coordinator.inspect().value.phases[0].work_items[index].active_lease;
}
function settle(h, index, revision, active, identity) {
  return h.coordinator.settleWork({...base(h.cycle_ref, revision, `domain:settle:${index}`), phase: "interaction-evidence", task_ref: h.tasks[index].task_id,
    lease_ref: active.lease_ref, fencing_token: active.fencing_token, outcome: "succeeded",
    evidence: [{criterion_id: `interaction.${h.tasks[index].stage}.verified`, artifact_ref: identity.artifact_id, artifact_digest: identity.sha256}],
    accounting: {tokens: 0, cost: 0, elapsed_seconds: 1}});
}

function executeInput(h, index, revision, active) {
  return {...base(h.cycle_ref, revision, `domain:execute:${index}`), actor: {...actor}, worker_ref: 'worker:local-evidence',
    phase: 'interaction-evidence', task_ref: h.tasks[index].task_id,
    lease_ref: active.lease_ref, fencing_token: active.fencing_token};
}

test('supplied-evidence profile has a durable plan and distinct validator identity, without enabling definitions', async () => {
  const h = await harness({register_outputs: false, execution_profile: 'are.evolution.supplied-evidence-v1'});
  try {
    assert.equal(h.configured.execution_profile?.profile_ref, 'are.evolution.supplied-evidence-v1');
    assert.match(h.configured.execution_profile.profile_digest, /^[a-f0-9]{64}$/);
    assert.ok(h.configured.validator_ref.endsWith(`:profile:${h.configured.execution_profile.profile_digest}`));
    assert.equal(admit(h).ok, true);
    assert.deepEqual(h.kernel.inspect().value.coordination.phases[0].plan.execution_profile, h.configured.execution_profile);
    assert.equal(loadCandidateCycleDefinitionRegistry().definitions.every(d => !d.admission.admitted && !d.admission.enabled), true);
    const before = tree(h.root);
    assert.equal(invoke(h.root, 'inspect', {}, {binding: h.binding.artifact_id, profile: 'are.evolution.supplied-evidence-v1'}).result.ok, true);
    assert.deepEqual(tree(h.root), before);
  } finally {h.close();}
});

test('supplied-evidence profile executes actual CLI stages, survives reopen, and refuses missing selection', async () => {
  const profile = 'are.evolution.supplied-evidence-v1';
  const h = await harness({register_outputs: false, execution_profile: profile});
  const opts = {binding: h.binding.artifact_id, profile};
  try {
    const admission = {...base(h.cycle_ref, 0, 'profile:admit'), phase: 'interaction-evidence', plan: h.plan,
      envelope: envelope(h.cycle_ref), prerequisite_receipt_refs: []};
    const before = tree(h.root);
    const disabled = invoke(h.root, 'admit-phase', admission, {...opts, construction: false});
    assert.equal(disabled.status, 2); assert.ok(disabled.result.reason_codes.includes('command.definition-not-enabled'));
    assert.deepEqual(tree(h.root), before);
    assert.equal(invoke(h.root, 'admit-phase', admission, opts).result.ok, true);
    for (const [i, role] of ['validation', 'learning_package', 'owner_decision'].entries()) {
      const input = {...base(h.cycle_ref, 1 + i * 2, `profile:lease:${i}`), phase: 'interaction-evidence', task_ref: h.tasks[i].task_id,
        worker_ref: 'worker:local-evidence', rationale: 'supplied source validation only', effect_class: 'repository-read',
        resource_request: {tokens: 0, cost: 0, elapsed_seconds: 1}, lease_seconds: 30};
      const bytes = tree(h.root);
      const omitted = invoke(h.root, 'lease-work', input, {binding: h.binding.artifact_id});
      assert.equal(omitted.status, 2); assert.ok(omitted.result.reason_codes.includes('interaction.profile-selection-required'));
      assert.deepEqual(tree(h.root), bytes);
      const unbound = invoke(h.root, 'lease-work', input);
      assert.equal(unbound.status, 2); assert.ok(unbound.result.reason_codes.includes('interaction.profile-binding-required'));
      assert.deepEqual(tree(h.root), bytes);
      assert.equal(invoke(h.root, 'lease-work', input, opts).result.ok, true);
      const active = h.coordinator.inspect().value.phases[0].work_items[i].active_lease;
      const result = invoke(h.root, 'execute-interaction-work', executeInput(h, i, 2 + i * 2, active), opts);
      assert.equal(result.status, 0, JSON.stringify(result)); assert.equal(result.result.execution.role, role);
      assert.equal(result.result.execution.status, 'verified-settled');
    }
    const result = h.kernel.inspect().value;
    assert.deepEqual(result.coordination.phases[0].work_items.map(t => t.state), ['completed', 'completed', 'completed']);
    assert.deepEqual(result.coordination.phases[0].plan.execution_profile, h.configured.execution_profile);
    assert.equal(result.coordination.phases[0].accounting.tokens, 0);
    assert.equal(result.coordination.phases[0].accounting.cost, 0);
    assert.deepEqual(createDurableEvolutionKernel({root: h.root, require_enabled: false}).inspect().value, result);
    rmSync(join(h.root, 'index', 'evolution.sqlite'), {force: true});
    assert.deepEqual(h.kernel.recover().value, result);
  } finally {h.close();}
});

for (const [name, mutate] of [
  ['missing profile identity', p => {delete p.execution_profile;}],
  ['foreign profile digest', p => {p.execution_profile.profile_digest = 'f'.repeat(64);}],
  ['weakened validator', p => {p.tasks[0].validator_ref = p.tasks[0].validator_ref.split(':profile:')[0];}],
  ['foreign phase semantics', p => {p.tasks[0].stage = 'experiment';}],
  ['hidden plan callback', p => {p.research_callback = 'NOT_ALLOWED';}],
  ['private task field', p => {p.tasks[0].private_prompt = 'NOT_ALLOWED';}],
]) test(`supplied-evidence admission refuses ${name} without mutation`, async () => {
  const h = await harness({execution_profile: 'are.evolution.supplied-evidence-v1'});
  try {
    const plan = structuredClone(h.plan); mutate(plan); const {plan_digest, ...material} = plan;
    plan.plan_digest = evolutionProtocolDigest(material); const bytes = tree(h.root);
    assert.equal(admit(h, plan).ok, false); assert.deepEqual(tree(h.root), bytes);
  } finally {h.close();}
});

for (const [name, mutate] of [
  ['provider token spend', e => {e.resource_limits.maximum_tokens = 1;}],
  ['provider cost', e => {e.resource_limits.maximum_cost = 1;}],
  ['unbounded elapsed', e => {e.resource_limits.maximum_elapsed_seconds = null;}],
  ['extra attempts', e => {e.resource_limits.maximum_attempts = 2;}],
  ['parallel work', e => {e.resource_limits.maximum_concurrency = 2;}],
  ['new research effects', e => {e.allowed_effect_classes.push('external-dispatch');}],
]) test(`supplied-evidence envelope refuses ${name} without mutation`, async () => {
  const h = await harness({execution_profile: 'are.evolution.supplied-evidence-v1'});
  try {
    const e = envelope(h.cycle_ref); mutate(e); const bytes = tree(h.root);
    const out = h.coordinator.admitPhase({...base(h.cycle_ref, 0, 'profile:bad-envelope'), phase: 'interaction-evidence',
      plan: h.plan, envelope: e, prerequisite_receipt_refs: []});
    assert.equal(out.ok, false); assert.deepEqual(tree(h.root), bytes);
  } finally {h.close();}
});

test('supplied-evidence CLI refuses handoffs, caller success and resource/foreign-scope widening without writes', async () => {
  const profile = 'are.evolution.supplied-evidence-v1', h = await harness({execution_profile: profile});
  const opts = {binding: h.binding.artifact_id, profile};
  try {
    assert.equal(admit(h).ok, true);
    const leased = invoke(h.root, 'lease-work', {...base(h.cycle_ref, 1, 'profile:live-negative-lease'), phase: 'interaction-evidence',
      task_ref: h.tasks[0].task_id, worker_ref: 'worker:local-evidence', rationale: 'current clock negative checks', effect_class: 'repository-read',
      resource_request: {tokens: 0, cost: 0, elapsed_seconds: 1}, lease_seconds: 30}, opts);
    assert.equal(leased.result.ok, true, JSON.stringify(leased));
    const active = h.coordinator.inspect().value.phases[0].work_items[0].active_lease;
    const common = executeInput(h, 0, 2, active);
    const samples = [
      ['offer-handoff', {...base(h.cycle_ref, 2, 'profile:handoff'), handoff_ref: 'handoff:any', handoff_type: 'evidence-export', target_cycle_kind: 'research-learning', artifact_refs: [], claim_refs: []}, 'interaction.profile-operation-refused'],
      ['accept-handoff', {...base(h.cycle_ref, 2, 'profile:accept'), handoff_ref: 'handoff:any', offer_digest: 'f'.repeat(64), accepted_artifact_refs: [], accepted_claim_refs: []}, 'interaction.profile-operation-refused'],
      ['settle-work', {...common, outcome: 'succeeded', evidence: [], accounting: {tokens: 0, cost: 0, elapsed_seconds: 1}}, 'interaction.profile-settlement-refused'],
      ['settle-work', {...common, outcome: 'cancelled', evidence: [], accounting: {tokens: 1, cost: 0, elapsed_seconds: 1}}, 'interaction.profile-settlement-refused'],
      ['execute-interaction-work', {...common, cycle_ref: 'cycle:foreign'}, 'interaction.profile-scope-invalid'],
      ['execute-interaction-work', {...common, cycle_definition_ref: 'research-learning/v1'}, 'interaction.profile-scope-invalid'],
      ['lease-work', {...base(h.cycle_ref, 2, 'profile:resources'), phase: 'interaction-evidence', task_ref: h.tasks[1].task_id, worker_ref: 'worker:local-evidence', rationale: 'negative', effect_class: 'repository-read', resource_request: {tokens: 1, cost: 0, elapsed_seconds: 1}, lease_seconds: 30}, 'interaction.profile-resource-refused'],
    ];
    const bytes = tree(h.root);
    for (const [operation, input, reason] of samples) {
      const out = invoke(h.root, operation, input, opts);
      assert.equal(out.status, 2); assert.ok(out.result.reason_codes.includes(reason), JSON.stringify(out));
      assert.deepEqual(tree(h.root), bytes);
    }
    const cancelled = invoke(h.root, 'settle-work', {...common, outcome: 'cancelled', evidence: [],
      accounting: {tokens: 0, cost: 0, elapsed_seconds: 0}}, opts);
    assert.equal(cancelled.result.ok, true, JSON.stringify(cancelled));
    const stopped = h.coordinator.inspect().value.phases[0].work_items[0];
    assert.equal(stopped.state, 'blocked');
    assert.equal(stopped.active_lease, null);
    assert.equal(stopped.settlements.at(-1).outcome, 'cancelled');
  } finally {h.close();}
});

test('supplied-evidence profile selection rejects arbitrary objects, identities and malformed CLI flags', async () => {
  const h = await harness();
  try {
    const {createInteractionCoordinatorBinding, loadInteractionSuppliedEvidenceProfile} = await import('../src/interaction-coordinator-binding-v1.mjs');
    const p = loadInteractionSuppliedEvidenceProfile();
    assert.equal(Object.isFrozen(p), true); assert.equal(Object.isFrozen(p.resources), true);
    assert.equal(p.research.enabled, false); assert.equal(p.upgrade.enabled, false); assert.equal(p.learning.apply, false);
    for (const execution_profile of [p, {}, 'other', true]) {
      const out = createInteractionCoordinatorBinding({kernel: h.kernel, binding_ref: h.binding.artifact_id, execution_profile});
      assert.equal(out.ok, false); assert.ok(out.reason_codes.includes('interaction.execution-profile-invalid'));
    }
    const bytes = tree(h.root);
    for (const opts of [{profile: 'other', binding: h.binding.artifact_id}, {profile: p.profile_id}, {profile: '--root', binding: h.binding.artifact_id}]) {
      const out = invoke(h.root, 'inspect', {}, opts); assert.equal(out.status, 2); assert.deepEqual(tree(h.root), bytes);
    }
  } finally {h.close();}
});

test('supplied-evidence recovery records expiry but does not silently acquire another attempt', async () => {
  const profile = 'are.evolution.supplied-evidence-v1', h = await harness({register_outputs: false, execution_profile: profile});
  try {
    assert.equal(admit(h).ok, true); const active = lease(h, 0, 1), before = tree(h.root);
    const refused = invoke(h.root, 'execute-interaction-work', executeInput(h, 0, 2, active), {binding: h.binding.artifact_id, profile});
    assert.equal(refused.status, 2); assert.ok(refused.result.reason_codes.includes('interaction.execution-recovery-required'));
    assert.deepEqual(tree(h.root), before);
    const recovered = invoke(h.root, 'recover', {...base(h.cycle_ref, 2, 'profile:recover'), phase: 'interaction-evidence'}, {binding: h.binding.artifact_id, profile});
    assert.equal(recovered.result.disposition, 'accepted', JSON.stringify(recovered));
    assert.equal(h.coordinator.inspect().value.phases[0].work_items[0].active_lease, null);
    const bytes = tree(h.root);
    const retry = invoke(h.root, 'lease-work', {...base(h.cycle_ref, 3, 'profile:spent-attempt'), phase: 'interaction-evidence',
      task_ref: h.tasks[0].task_id, worker_ref: 'worker:local-evidence', rationale: 'must not automatically redispatch',
      effect_class: 'repository-read', resource_request: {tokens: 0, cost: 0, elapsed_seconds: 1}, lease_seconds: 30}, {binding: h.binding.artifact_id, profile});
    assert.equal(retry.status, 2); assert.ok(retry.result.reason_codes.includes('coordination.attempt-budget-exhausted'));
    assert.deepEqual(tree(h.root), bytes);
  } finally {h.close();}
});

for (const revision of [1, 2, 3, 4]) test(`supplied-evidence profile preserves exact revision${revision} assessment and retention semantics`, async () => {
  const h = await harness({register_outputs: false, revision, execution_profile: 'are.evolution.supplied-evidence-v1'});
  try {
    assert.equal(admit(h).ok, true);
    for (const [i, role] of ['validation', 'learning_package', 'owner_decision'].entries()) {
      const active = lease(h, i, 1 + i * 2), before = tree(h.root);
      const result = h.configured.executeWork({coordinator: h.coordinator, input: executeInput(h, i, 2 + i * 2, active), now: () => clock});
      if (i === 2 && revision < 4) {
        assert.equal(result.ok, false); assert.ok(result.reason_codes.includes('interaction.execution-retention-ineligible'));
        assert.deepEqual(tree(h.root), before); continue;
      }
      assert.equal(result.ok, true, JSON.stringify(result));
      const stored = h.kernel.readArtifact({artifact_ref: result.execution.artifact_ref});
      assert.deepEqual(JSON.parse(Buffer.from(stored.value.bytes_base64, 'base64')), h.v[role]);
    }
  } finally {h.close();}
});

test('leased source execution derives and settles all three outputs without precomputed registered results', async () => {
  const h = await harness({register_outputs: false});
  try {
    assert.equal(h.kernel.readArtifact({artifact_ref: h.ids.validation.artifact_id}).ok, false);
    assert.equal(h.kernel.readArtifact({artifact_ref: h.ids.learning_package.artifact_id}).ok, false);
    assert.equal(admit(h).disposition, 'accepted');
    for (const [i, role] of ['validation', 'learning_package', 'owner_decision'].entries()) {
      const active = lease(h, i, 1 + i * 2);
      const result = h.configured.executeWork({coordinator: h.coordinator, input: executeInput(h, i, 2 + i * 2, active), now: () => clock});
      assert.equal(result.ok, true, JSON.stringify(result)); assert.equal(result.disposition, 'accepted');
      assert.equal(result.execution.role, role);
      assert.equal(result.execution.status, 'verified-settled');
      const stored = h.kernel.readArtifact({artifact_ref: result.execution.artifact_ref});
      assert.equal(stored.ok, true);
      assert.deepEqual(JSON.parse(Buffer.from(stored.value.bytes_base64, 'base64')), h.v[role]);
    }
    const before = h.kernel.inspect().value;
    assert.deepEqual(before.coordination.phases[0].work_items.map(t => t.state), ['completed', 'completed', 'completed']);
    assert.equal(before.coordination.phases[0].accounting.tokens, 0);
    assert.equal(before.coordination.phases[0].accounting.cost, 0);
    assert.deepEqual(createDurableEvolutionKernel({root: h.root, require_enabled: false}).inspect().value, before);
    rmSync(join(h.root, 'index', 'evolution.sqlite'), {force: true});
    assert.deepEqual(h.kernel.recover().value, before);
  } finally {h.close();}
});

for (const [name, mutate, reason] of [
  ['stale revision', v => {v.expected_event_revision = 1;}, 'command.stale-revision'],
  ['foreign definition', v => {v.cycle_definition_digest = 'f'.repeat(64);}, 'command.definition-substitution'],
  ['foreign worker', v => {v.worker_ref = 'worker:other';}, 'interaction.execution-lease-binding-invalid'],
  ['wrong fence', v => {v.fencing_token = 'other-fence';}, 'interaction.execution-lease-binding-invalid'],
  ['foreign cycle', v => {v.cycle_ref = 'cycle:other'; v.expected_event_revision = 0;}, 'interaction.execution-phase-binding-invalid'],
  ['wrong phase', v => {v.phase = 'other-phase';}, 'interaction.execution-phase-binding-invalid'],
  ['unknown private field', v => {v.private_prompt = 'NEVER_RETAIN';}, 'interaction.execution-input-invalid'],
  ['caller evidence', v => {v.evidence = [];}, 'interaction.execution-input-invalid'],
  ['caller accounting', v => {v.accounting = {cost: 0};}, 'interaction.execution-input-invalid'],
  ['invalid actor', v => {v.actor.actor_kind = 'forged';}, 'interaction.execution-input-invalid'],
]) test(`source execution refuses ${name} before output registration or settlement`, async () => {
  const h = await harness({register_outputs: false});
  try {
    admit(h); const active = lease(h, 0, 1), input = executeInput(h, 0, 2, active);
    mutate(input); const before = tree(h.root);
    const out = h.configured.executeWork({coordinator: h.coordinator, input, now: () => clock});
    assert.equal(out.ok, false); assert.ok(out.reason_codes.includes(reason), JSON.stringify(out));
    assert.deepEqual(tree(h.root), before);
    assert.equal(h.kernel.readArtifact({artifact_ref: h.ids.validation.artifact_id}).ok, false);
  } finally {h.close();}
});

test('source execution requires a fresh lease and refuses expired lease or envelope without writes', async () => {
  const h = await harness({register_outputs: false});
  try {
    admit(h); const active = lease(h, 0, 1), input = executeInput(h, 0, 2, active), before = tree(h.root);
    for (const date of ['invalid', '2026-10-08T12:00:31.000Z', '2030-01-02T00:00:00.000Z']) {
      const out = h.configured.executeWork({coordinator: h.coordinator, input, now: () => date});
      assert.equal(out.ok, false); assert.ok(out.reason_codes.includes('interaction.execution-recovery-required'));
      assert.deepEqual(tree(h.root), before);
    }
  } finally {h.close();}
});

test('default execution cannot enable a construction-admitted disabled definition', async () => {
  const h = await harness({register_outputs: false});
  try {
    admit(h); const active = lease(h, 0, 1), before = tree(h.root);
    const {createInteractionCoordinatorBinding} = await import('../src/interaction-coordinator-binding-v1.mjs');
    const selected = createInteractionCoordinatorBinding({kernel: h.kernel, binding_ref: h.binding.artifact_id});
    const out = selected.executeWork({coordinator: h.coordinator, input: executeInput(h, 0, 2, active), now: () => clock});
    assert.equal(out.ok, false); assert.ok(out.reason_codes.includes('command.definition-not-enabled'));
    assert.deepEqual(tree(h.root), before);
  } finally {h.close();}
});

test('an exhausted elapsed budget refuses source execution before creating a new artifact', async () => {
  const h = await harness({register_outputs: false});
  try {
    const e = envelope(h.cycle_ref); e.resource_limits.maximum_elapsed_seconds = 1;
    const admitted = h.coordinator.admitPhase({...base(h.cycle_ref, 0, 'domain:admit'), phase: 'interaction-evidence', plan: h.plan,
      envelope: e, prerequisite_receipt_refs: []}); assert.equal(admitted.ok, true);
    const first = lease(h, 0, 1);
    assert.equal(h.configured.executeWork({coordinator: h.coordinator, input: executeInput(h, 0, 2, first), now: () => clock}).ok, true);
    const result = h.coordinator.leaseWork({...base(h.cycle_ref, 3, 'zero-budget:lease'), phase: 'interaction-evidence', task_ref: h.tasks[1].task_id,
      worker_ref: 'worker:local-evidence', rationale: 'zero reservation is not execution budget', effect_class: 'repository-read',
      resource_request: {tokens: 0, cost: 0, elapsed_seconds: 0}, lease_seconds: 30}); assert.equal(result.ok, true);
    const active = h.coordinator.inspect().value.phases[0].work_items[1].active_lease, before = tree(h.root);
    const out = h.configured.executeWork({coordinator: h.coordinator, input: executeInput(h, 1, 4, active), now: () => clock});
    assert.equal(out.ok, false); assert.ok(out.reason_codes.includes('interaction.execution-budget-exceeded'));
    assert.deepEqual(tree(h.root), before);
    assert.equal(h.kernel.readArtifact({artifact_ref: h.ids.learning_package.artifact_id}).ok, false);
  } finally {h.close();}
});

test('corrupted registered source refuses execution without output, settlement or lease change', async () => {
  const h = await harness({register_outputs: false});
  try {
    admit(h); const active = lease(h, 0, 1), hash = h.ids.run_manifest.artifact_id.slice(7);
    writeFileSync(join(h.root, 'objects', 'sha256', hash.slice(0, 2), hash.slice(2)), 'corrupted source');
    const before = tree(h.root);
    const out = h.configured.executeWork({coordinator: h.coordinator, input: executeInput(h, 0, 2, active), now: () => clock});
    assert.equal(out.ok, false); assert.ok(out.reason_codes.includes('interaction.execution-owner-unavailable'), JSON.stringify(out));
    assert.deepEqual(tree(h.root), before);
  } finally {h.close();}
});

test('valid registered bytes with a foreign hypothesis cannot execute a domain assessment', async () => {
  const h = await harness({register_outputs: false, modify_source: v => {
    const {run_digest, ...material} = v.run_manifest;
    material.hypothesis_digest = 'f'.repeat(64);
    v.run_manifest = {...material, run_digest: createHash('sha256').update(canonicalJson(material)).digest('hex')};
  }});
  try {
    admit(h); const active = lease(h, 0, 1), before = tree(h.root);
    const out = h.configured.executeWork({coordinator: h.coordinator, input: executeInput(h, 0, 2, active), now: () => clock});
    assert.equal(out.ok, false); assert.ok(out.reason_codes.includes('interaction.execution-source-invalid'), JSON.stringify(out));
    assert.deepEqual(tree(h.root), before);
  } finally {h.close();}
});

test('a lost settlement acknowledgement cannot redispatch already committed source work after restart', async () => {
  const h = await harness({register_outputs: false});
  try {
    admit(h); const active = lease(h, 0, 1), input = executeInput(h, 0, 2, active);
    const out = h.configured.executeWork({coordinator: {settleWork(value) {
      const result = h.coordinator.settleWork(value); assert.equal(result.ok, true); throw Error('lost acknowledgement');
    }}, input, now: () => clock});
    assert.equal(out.ok, false); assert.equal(out.execution.status, 'artifact-registered');
    const kernel = createDurableEvolutionKernel({root: h.root, require_enabled: false});
    const {createInteractionCoordinatorBinding} = await import('../src/interaction-coordinator-binding-v1.mjs');
    const configured = createInteractionCoordinatorBinding({kernel, binding_ref: h.binding.artifact_id, require_enabled: false});
    const coordinator = createEvolutionCoordinator({kernel, validators: configured.validators, cycle_validators: configured.cycle_validators, now: () => clock});
    assert.equal(coordinator.inspect().value.phases[0].work_items[0].state, 'completed');
    const before = tree(h.root);
    const replay = configured.executeWork({coordinator, input, now: () => clock});
    assert.equal(replay.ok, false); assert.ok(replay.reason_codes.includes('command.stale-revision'));
    assert.deepEqual(tree(h.root), before);
  } finally {h.close();}
});

test('artifact storage followed by interrupted settlement stays leased and resumes only the local deterministic stage', async () => {
  const h = await harness({register_outputs: false});
  try {
    admit(h); const active = lease(h, 0, 1), input = executeInput(h, 0, 2, active);
    const failed = h.configured.executeWork({coordinator: {settleWork() {throw Error('PRIVATE_FAILURE');}}, input, now: () => clock});
    assert.equal(failed.ok, false); assert.equal(failed.execution.status, 'artifact-registered');
    assert.doesNotMatch(JSON.stringify(failed), /PRIVATE_FAILURE/);
    assert.equal(h.kernel.inspect().value.commit_count, 2);
    const kernel = createDurableEvolutionKernel({root: h.root, require_enabled: false});
    const {createInteractionCoordinatorBinding} = await import('../src/interaction-coordinator-binding-v1.mjs');
    const configured = createInteractionCoordinatorBinding({kernel, binding_ref: h.binding.artifact_id, require_enabled: false});
    const coordinator = createEvolutionCoordinator({kernel, validators: configured.validators, cycle_validators: configured.cycle_validators, now: () => clock});
    const complete = configured.executeWork({coordinator, input, now: () => clock});
    assert.equal(complete.ok, true, JSON.stringify(complete)); assert.equal(complete.execution.status, 'verified-settled');
    const before = tree(h.root);
    assert.equal(configured.executeWork({coordinator, input, now: () => clock}).ok, false, 'Completed old request cannot execute again.');
    assert.deepEqual(tree(h.root), before);
  } finally {h.close();}
});

test('an executor cannot substitute an acknowledgement for actual owning settlement', async () => {
  const h = await harness({register_outputs: false});
  try {
    admit(h); const active = lease(h, 0, 1);
    const out = h.configured.executeWork({coordinator: {settleWork() {return {ok: true, disposition: 'accepted'};}},
      input: executeInput(h, 0, 2, active), now: () => clock});
    assert.equal(out.ok, false); assert.equal(out.execution.status, 'artifact-registered');
    assert.ok(out.reason_codes.includes('interaction.execution-settlement-unverified'));
    assert.equal(h.kernel.inspect().value.commit_count, 2);
  } finally {h.close();}
});

test('production CLI performs leased source computation and actual settlement across separate processes', async () => {
  const h = await harness({register_outputs: false});
  try {
    assert.equal(invoke(h.root, 'admit-phase', {...base(h.cycle_ref, 0, 'cli:source:admit'), phase: 'interaction-evidence', plan: h.plan,
      envelope: envelope(h.cycle_ref), prerequisite_receipt_refs: []}, {binding: h.binding.artifact_id}).result.ok, true);
    for (const [i, role] of ['validation', 'learning_package', 'owner_decision'].entries()) {
      const issued = invoke(h.root, 'lease-work', {...base(h.cycle_ref, 1 + i * 2, `cli:source:lease:${i}`), phase: 'interaction-evidence', task_ref: h.tasks[i].task_id,
        worker_ref: 'worker:local-evidence', rationale: 'registered source computation', effect_class: 'repository-read',
        resource_request: {tokens: 0, cost: 0, elapsed_seconds: 1}, lease_seconds: 30}, {binding: h.binding.artifact_id});
      assert.equal(issued.result.ok, true, JSON.stringify(issued));
      const active = h.coordinator.inspect().value.phases[0].work_items[i].active_lease;
      const request = executeInput(h, i, 2 + i * 2, active), before = tree(h.root);
      const disabled = invoke(h.root, 'execute-interaction-work', request, {binding: h.binding.artifact_id, construction: false});
      assert.equal(disabled.status, 2); assert.ok(disabled.result.reason_codes.includes('command.definition-not-enabled'));
      assert.deepEqual(tree(h.root), before);
      const result = invoke(h.root, 'execute-interaction-work', request, {binding: h.binding.artifact_id});
      assert.equal(result.status, 0, JSON.stringify(result)); assert.equal(result.result.execution.role, role);
      assert.equal(result.result.execution.status, 'verified-settled');
    }
    const before = h.kernel.inspect().value;
    assert.deepEqual(before.coordination.phases[0].work_items.map(t => t.state), ['completed', 'completed', 'completed']);
    assert.deepEqual(createDurableEvolutionKernel({root: h.root, require_enabled: false}).inspect().value, before);
    assert.equal(observeDurableEvolution({root: h.root}).evidence_status, 'verified');
  } finally {h.close();}
});

for (const revision of [1, 2, 3, 4]) test(`source worker revision${revision} derives the exact retained domain result without upgrading counterevidence`, async () => {
  const h = await harness({register_outputs: false, revision});
  try {
    admit(h);
    for (const [i, role] of ['validation', 'learning_package', 'owner_decision'].entries()) {
      const active = lease(h, i, 1 + i * 2);
      const before = tree(h.root);
      const out = h.configured.executeWork({coordinator: h.coordinator, input: executeInput(h, i, 2 + i * 2, active), now: () => clock});
      if (i === 2 && revision < 4) {
        assert.equal(out.ok, false); assert.ok(out.reason_codes.includes('interaction.execution-retention-ineligible'), JSON.stringify(out));
        assert.deepEqual(tree(h.root), before);
        assert.equal(h.coordinator.inspect().value.phases[0].work_items[2].state, 'leased');
        continue;
      }
      assert.equal(out.ok, true, JSON.stringify(out));
      const read = h.kernel.readArtifact({artifact_ref: out.execution.artifact_ref});
      assert.deepEqual(JSON.parse(Buffer.from(read.value.bytes_base64, 'base64')), h.v[role]);
    }
    assert.equal(h.v.validation.disposition, revision === 4 ? 'candidate-supported' : 'candidate-rejected');
    if (revision === 4) assert.equal(h.v.owner_decision.authority_effect, 'none');
    else {assert.equal(h.v.owner_decision, null); assert.equal(h.v.learning_package.decision, 'preserve-negative-result');}
  } finally {h.close();}
});

test('execute CLI refuses missing binding, missing input and caller-supplied result fields without writes', async () => {
  const h = await harness({register_outputs: false});
  try {
    admit(h); const active = lease(h, 0, 1), input = executeInput(h, 0, 2, active);
    const before = tree(h.root);
    for (const [request, binding, expected] of [[input, null, 'interaction.execution-binding-required'],
      [{}, h.binding.artifact_id, 'interaction.execution-input-invalid'],
      [{...input, evidence: []}, h.binding.artifact_id, 'coordination.request-invalid']]) {
      const out = invoke(h.root, 'execute-interaction-work', request, {binding});
      assert.equal(out.status, 2); assert.ok(out.result.reason_codes.includes(expected), JSON.stringify(out));
      assert.deepEqual(tree(h.root), before);
    }
  } finally {h.close();}
});

test("real domain evidence settles dependency-ordered work and survives restart and index rebuild", async () => {
  const h = await harness();
  try {
    assert.equal(admit(h).disposition, "accepted");
    for (const [i, role] of ["validation", "learning_package", "owner_decision"].entries()) {
      const active = lease(h, i, 1 + i * 2), output = h.put(role, h.v[role]);
      assert.equal(settle(h, i, 2 + i * 2, active, output).disposition, "accepted");
    }
    const before = h.kernel.inspect().value;
    assert.deepEqual(before.coordination.phases[0].work_items.map(t => t.state), ["completed", "completed", "completed"]);
    assert.deepEqual(before.coordination.phases[0].accounting, {attempts: 3, tokens: 0, cost: 0, elapsed_seconds: 3});
    assert.deepEqual(createDurableEvolutionKernel({root: h.root, require_enabled: false}).inspect().value, before);
    rmSync(join(h.root, "index", "evolution.sqlite"), {force: true});
    assert.deepEqual(h.kernel.recover().value, before);
    assert.equal(observeDurableEvolution({root: h.root}).evidence_status, "verified");
  } finally {h.close();}
});

test("real domain binding rejects invented support evidence without settling or changing the lease", async () => {
  const h = await harness();
  try {
    admit(h); const active = lease(h, 0, 1), before = h.kernel.inspect().value;
    const fake = h.put("validation", {...h.v.validation, disposition: "candidate-supported", counts: {...h.v.validation.counts, success: 21}});
    const out = settle(h, 0, 2, active, fake);
    assert.equal(out.ok, false); assert.ok(out.reason_codes.includes("interaction.coordinator-output-mismatch"));
    assert.deepEqual(h.kernel.inspect().value, before);
    const valid = h.put("validation", materializeInteractionLiveValidation({...h.v, verdicts: h.v.validation.verdicts}));
    assert.equal(settle(h, 0, 2, active, valid).disposition, "accepted");
  } finally {h.close();}
});

test("domain-bound plan cannot weaken ordering, criteria or select another cycle/profile", async () => {
  const h = await harness();
  try {
    for (const mutate of [p => {p.tasks[1].depends_on = [];}, p => {p.tasks[0].completion_criteria = ["criterion:fake"];},
      p => {p.tasks[0].validator_ref = "are.evolution.evidence-binding/v1";}, p => {p.tasks[0].stage = "anything";}]) {
      const p = structuredClone(h.plan); mutate(p); const {plan_digest, ...material} = p; p.plan_digest = evolutionProtocolDigest(material);
      assert.equal(admit(h, p).ok, false); assert.equal(h.kernel.inspect().value.commit_count, 0);
    }
    const e = envelope(h.cycle_ref); e.allowed_effect_classes.push("external-dispatch");
    assert.equal(h.coordinator.admitPhase({...base(h.cycle_ref, 0, "domain:bad-envelope"), phase: "interaction-evidence", plan: h.plan, envelope: e}).ok, false);
  } finally {h.close();}
});

test("domain validators do not enable the candidate definition under production defaults", async () => {
  const h = await harness({production: true});
  try {const out = admit(h); assert.equal(out.disposition, "rejected"); assert.deepEqual(out.value.receipt.reason_codes, ["command.definition-not-enabled"]);
    assert.deepEqual(h.coordinator.inspect().value.phases, []);
  } finally {h.close();}
});

test("owning artifact read is bounded, digest-bound and does not alter the journal", async () => {
  const h = await harness();
  try {
    const before = h.kernel.inspect().value;
    const bytesBefore = tree(h.root);
    const read = h.kernel.readArtifact({artifact_ref: h.ids.hypothesis.artifact_id, maximum_bytes: 65536});
    assert.equal(read.ok, true); assert.deepEqual(JSON.parse(Buffer.from(read.value.bytes_base64, "base64")), h.v.hypothesis);
    for (const input of [{artifact_ref: "../../private"}, {artifact_ref: "sha256:" + "a".repeat(64)},
      {artifact_ref: h.ids.hypothesis.artifact_id, maximum_bytes: 1}, {artifact_ref: h.ids.hypothesis.artifact_id, maximum_bytes: Infinity}])
      assert.equal(h.kernel.readArtifact(input).ok, false);
    const bytesAfter = tree(h.root);
    if (existsSync(join(h.root, "evolution-ledger.sqlite"))) {
      for (const [key, digest] of Object.entries(bytesBefore)) if (!key.endsWith("-shm")) assert.equal(bytesAfter[key], digest);
      assert.ok(Object.keys(bytesAfter).filter(key => !(key in bytesBefore)).every(key => ["/evolution-ledger.sqlite-shm", "/evolution-ledger.sqlite-wal"].includes(key)));
    } else assert.deepEqual(bytesAfter, bytesBefore);
    assert.deepEqual(h.kernel.inspect().value, before);
    if (existsSync(join(h.root, "evolution-ledger.sqlite"))) {
      const db = new DatabaseSync(join(h.root, "evolution-ledger.sqlite"));
      try {db.prepare("UPDATE ledger_entries SET content=? WHERE entry_key=?").run(Buffer.from("corrupted"),
        `objects/sha256/${h.ids.hypothesis.sha256.slice(0, 2)}/${h.ids.hypothesis.sha256.slice(2)}`);} finally {db.close();}
    } else writeFileSync(join(h.root, "objects", "sha256", h.ids.hypothesis.sha256.slice(0, 2), h.ids.hypothesis.sha256.slice(2)), "corrupted", {mode: 0o600});
    assert.equal(h.kernel.readArtifact({artifact_ref: h.ids.hypothesis.artifact_id}).ok, false);
  } finally {h.close();}
});

test("production CLI uses the exact binding for real settlement and restart, without activating definitions", async () => {
  const h = await harness();
  try {
    const bound = {binding: h.binding.artifact_id};
    const admission = invoke(h.root, "admit-phase", {...base(h.cycle_ref, 0, "cli:domain-admit"), phase: "interaction-evidence",
      plan: h.plan, envelope: envelope(h.cycle_ref), prerequisite_receipt_refs: []}, bound);
    assert.equal(admission.status, 0, JSON.stringify(admission.result));
    const leased = invoke(h.root, "lease-work", {...base(h.cycle_ref, 1, "cli:domain-lease"), phase: "interaction-evidence", task_ref: "task:assess",
      worker_ref: "worker:local-evidence", rationale: "exact stored domain evidence", effect_class: "repository-read", resource_request: {}, lease_seconds: 60}, bound);
    assert.equal(leased.status, 0, JSON.stringify(leased.result));
    const active = h.coordinator.inspect().value.phases[0].work_items[0].active_lease, id = h.ids.validation;
    const result = invoke(h.root, "settle-work", {...base(h.cycle_ref, 2, "cli:domain-settle"), phase: "interaction-evidence", task_ref: "task:assess",
      lease_ref: active.lease_ref, fencing_token: active.fencing_token, outcome: "succeeded",
      evidence: [{criterion_id: "interaction.assess.verified", artifact_ref: id.artifact_id, artifact_digest: id.sha256}], accounting: {}}, bound);
    assert.equal(result.status, 0, JSON.stringify(result.result));
    assert.equal(invoke(h.root, "inspect", {}, bound).result.value.phases[0].work_items[0].state, "completed");
    for (const index of [1, 2]) {
      const task_ref = h.tasks[index].task_id;
      const leasedNext = invoke(h.root, "lease-work", {...base(h.cycle_ref, 1 + index * 2, `cli:domain-lease:${index}`),
        phase: "interaction-evidence", task_ref, worker_ref: "worker:local-evidence", rationale: "exact source-bound verification",
        effect_class: "repository-read", resource_request: {}, lease_seconds: 60}, bound);
      assert.equal(leasedNext.status, 0, JSON.stringify(leasedNext.result));
      const next = h.coordinator.inspect().value.phases[0].work_items[index].active_lease;
      const role = index === 1 ? "learning_package" : "owner_decision", output = h.put(role, h.v[role]);
      const done = invoke(h.root, "settle-work", {...base(h.cycle_ref, 2 + index * 2, `cli:domain-settle:${index}`), phase: "interaction-evidence",
        task_ref, lease_ref: next.lease_ref, fencing_token: next.fencing_token, outcome: "succeeded",
        evidence: [{criterion_id: `interaction.${h.tasks[index].stage}.verified`, artifact_ref: output.artifact_id, artifact_digest: output.sha256}], accounting: {}}, bound);
      assert.equal(done.status, 0, JSON.stringify(done.result));
    }
    assert.deepEqual(invoke(h.root, "inspect", {}, bound).result.value.phases[0].work_items.map(t => t.state), ["completed", "completed", "completed"]);
    assert.equal(invoke(h.root, "inspect", {}, {binding: "sha256:" + "a".repeat(64)}).status, 2);
  } finally {h.close();}
});

for (const [name, mutate] of [
  ["unknown field", b => {b.raw_content = "unsupported";}],
  ["foreign cycle", b => {b.cycle_ref = "cycle:foreign";}],
  ["duplicate task", b => {b.tasks[1].task_id = b.tasks[0].task_id;}],
  ["wrong stage", b => {b.tasks[0].stage = "anything";}],
  ["path input", b => {b.tasks[0].input_artifacts.hypothesis = "../../private";}],
  ["cross-task hypothesis", b => {b.tasks[1].input_artifacts.hypothesis = "sha256:" + "a".repeat(64);}],
  ["cross-task validation", b => {b.tasks[2].input_artifacts.validation = "sha256:" + "a".repeat(64);}],
]) test(`explicit binding refuses ${name} without journal mutation`, async () => {
  const h = await harness();
  try {
    const {createInteractionCoordinatorBinding} = await import("../src/interaction-coordinator-binding-v1.mjs");
    const bytes = h.kernel.readArtifact({artifact_ref: h.binding.artifact_id}).value.bytes_base64;
    const value = JSON.parse(Buffer.from(bytes, "base64")); mutate(value);
    const bad = h.put("interaction_coordinator_binding", value), before = h.kernel.inspect().value;
    assert.equal(createInteractionCoordinatorBinding({kernel: h.kernel, binding_ref: bad.artifact_id}).ok, false);
    assert.deepEqual(h.kernel.inspect().value, before);
  } finally {h.close();}
});

test("valid input evidence may preserve a rejected candidate but cannot manufacture a retention", async () => {
  const h = await harness();
  try {
    const {createInteractionCoordinatorBinding} = await import("../src/interaction-coordinator-binding-v1.mjs");
    const manifest = JSON.parse(Buffer.from(h.kernel.readArtifact({artifact_ref: h.binding.artifact_id}).value.bytes_base64, "base64"));
    const verdicts = h.v.validation.verdicts.map(v => ({...v, outcome: "failure", primary_category: "scope_transition"}));
    const validation = materializeInteractionLiveValidation({...h.v, verdicts});
    assert.equal(validation.disposition, "candidate-rejected");
    const input = {...h.v, validation}, learning_package = materializeInteractionLearningPackage(input);
    const verdictRef = h.put("verdicts", {schema_version: "are.interaction-cycle-verdict-input/v1", cycle_ref: h.cycle_ref,
      hypothesis_digest: h.v.hypothesis.hypothesis_digest, run_digest: h.v.run_manifest.run_digest, verdicts, authority_effect: "none"});
    const validationRef = h.put("validation", validation), packageRef = h.put("learning_package", learning_package);
    manifest.tasks[0].input_artifacts.verdicts = verdictRef.artifact_id;
    for (const i of [1, 2]) manifest.tasks[i].input_artifacts.validation = validationRef.artifact_id;
    manifest.tasks[2].input_artifacts.learning_package = packageRef.artifact_id;
    const binding = h.put("interaction_coordinator_binding", manifest);
    const configured = createInteractionCoordinatorBinding({kernel: h.kernel, binding_ref: binding.artifact_id});
    assert.equal(configured.ok, true);
    for (const [i, result] of [[0, validationRef], [1, packageRef]]) {
      const task = {...h.plan.tasks[i], validator_ref: configured.validator_ref};
      assert.equal(configured.validators[configured.validator_ref]({task, evidence: [{criterion_id: `interaction.${task.stage}.verified`,
        artifact_ref: result.artifact_id, artifact_digest: result.sha256}], lease: {cycle_ref: h.cycle_ref, phase: "interaction-evidence"}}).ok, true);
    }
    const task = {...h.plan.tasks[2], validator_ref: configured.validator_ref};
    const fake = h.put("owner_decision", h.v.owner_decision);
    assert.equal(configured.validators[configured.validator_ref]({task, evidence: [{criterion_id: "interaction.retain.verified",
      artifact_ref: fake.artifact_id, artifact_digest: fake.sha256}], lease: {cycle_ref: h.cycle_ref, phase: "interaction-evidence"}}).ok, false);
  } finally {h.close();}
});

test("registered artifact reads use the SQLite owner read-only and reject corrupted entries", () => {
  const root = mkdtempSync(join(tmpdir(), "are-domain-sqlite-read-")), path = join(root, "evolution-ledger.sqlite");
  try {
    openSqliteEvolutionLedgerStore({path}).close();
    const kernel = createDurableEvolutionKernel({root, require_enabled: false});
    const stored = kernel.putArtifact({bytes: canonicalBytes({fixture: "bounded"}), media_type: "application/json", semantic_binding: {
      cycle_ref: "cycle:sqlite-read", cycle_definition_digest: definition.definition_digest, role: "fixture",
      provenance_refs: ["fixture:sqlite-read"], claim_ceiling: "construction-only"}});
    assert.equal(stored.ok, true);
    const before = tree(root), ref = stored.value.artifact_id;
    assert.equal(kernel.readArtifact({artifact_ref: ref}).ok, true);
    assert.equal(kernel.readArtifact({artifact_ref: ref, maximum_bytes: 1}).ok, false);
    const after = tree(root);
    for (const [key, digest] of Object.entries(before)) assert.equal(after[key], digest);
    // SQLite's read-only WAL connections may create coordination sidecars.
    // Keep the authoritative DB unchanged and require zero newly written frames.
    assert.ok(Object.keys(after).filter(key => !(key in before)).every(key => ["/evolution-ledger.sqlite-shm", "/evolution-ledger.sqlite-wal"].includes(key)));
    if (Object.keys(after).includes("/evolution-ledger.sqlite-wal")) assert.equal(readFileSync(`${path}-wal`).byteLength, 0);
    const db = new DatabaseSync(path);
    try {db.prepare("UPDATE ledger_entries SET content=? WHERE entry_key=?").run(Buffer.from("corrupt"),
      `objects/sha256/${stored.value.sha256.slice(0, 2)}/${stored.value.sha256.slice(2)}`);} finally {db.close();}
    assert.equal(kernel.readArtifact({artifact_ref: ref}).ok, false);
  } finally {rmSync(root, {recursive: true, force: true});}
});

test("read-only artifact lookup sees committed live-WAL data without ignoring or changing its frames", () => {
  const root = mkdtempSync(join(tmpdir(), "are-domain-live-wal-")), path = join(root, "evolution-ledger.sqlite");
  let writer;
  try {
    writer = openSqliteEvolutionLedgerStore({path});
    const kernel = createDurableEvolutionKernel({root, require_enabled: false});
    const value = {fixture: "live-WAL-committed"};
    const stored = kernel.putArtifact({bytes: canonicalBytes(value), media_type: "application/json", semantic_binding: {
      cycle_ref: "cycle:live-wal", cycle_definition_digest: definition.definition_digest, role: "fixture",
      provenance_refs: ["fixture:live-wal"], claim_ceiling: "construction-only"}});
    assert.equal(stored.ok, true);
    const walBefore = readFileSync(`${path}-wal`); assert.ok(walBefore.byteLength > 0);
    const dbBefore = readFileSync(path), read = kernel.readArtifact({artifact_ref: stored.value.artifact_id});
    assert.equal(read.ok, true); assert.deepEqual(JSON.parse(Buffer.from(read.value.bytes_base64, "base64")), value);
    assert.deepEqual(readFileSync(`${path}-wal`), walBefore); assert.deepEqual(readFileSync(path), dbBefore);
  } finally {writer?.close(); rmSync(root, {recursive: true, force: true});}
});

test("SQL bounds refuse an oversized blob before returning its content and preserve default reads", () => {
  const root = mkdtempSync(join(tmpdir(), "are-domain-sql-bound-")), path = join(root, "evolution-ledger.sqlite");
  let writer, reader;
  try {
    writer = openSqliteEvolutionLedgerStore({path});
    const bytes = Buffer.alloc(128 * 1024, 97), hash = createHash("sha256").update(bytes).digest("hex");
    const key = `objects/sha256/${hash.slice(0, 2)}/${hash.slice(2)}`;
    writer.writeBatch([{key, bytes}]);
    reader = openSqliteEvolutionLedgerStore({path, read_only: true});
    assert.throws(() => reader.read(key, {maximum_bytes: bytes.byteLength - 1}), /READ_LIMIT_EXCEEDED/);
    assert.deepEqual(reader.read(key, {maximum_bytes: bytes.byteLength}), bytes);
    assert.deepEqual(reader.read(key), bytes);
    assert.throws(() => reader.read(key, {maximum_bytes: Infinity}), /READ_LIMIT_INVALID/);
  } finally {reader?.close(); writer?.close(); rmSync(root, {recursive: true, force: true});}
});
