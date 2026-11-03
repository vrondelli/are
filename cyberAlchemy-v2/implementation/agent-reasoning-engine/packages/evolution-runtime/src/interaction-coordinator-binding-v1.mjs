import {createHash} from "node:crypto";
import suppliedEvidenceProfile from "../profiles/supplied-evidence-v1.json" with {type: "json"};
import {canonicalJson, deepFreeze} from "../../intent-route-resolver/index.mjs";
import {evolutionProtocolDigest, loadCandidateCycleDefinitionRegistry} from "./protocol-v1.mjs";
import {materializeCoordinationCommand, verifyCoordinationCommand} from "./coordination-protocol-v1.mjs";
import {qualifyOperationalCommandAdmission, verifyOperationalSelection} from './operational-selection-v1.mjs';
import {materializeInteractionLiveValidation, materializeInteractionLearningPackage,
  materializeInteractionOwnerDecision} from "./interaction-learning-cycle-v1.mjs";

const REF = /^sha256:[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/;
const STAGES = ["assess", "package", "retain"];
const ROLES = {
  assess: ["hypothesis", "run_manifest", "verdicts"],
  package: ["baseline", "hypothesis", "offline_screen", "run_manifest", "validation"],
  retain: ["baseline", "hypothesis", "offline_screen", "run_manifest", "validation", "learning_package"],
};
const OUTPUT = {assess: "validation", package: "learning_package", retain: "owner_decision"};
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const exact = (v, keys) => object(v) && Object.keys(v).sort().join(",") === [...keys].sort().join(",");
const failure = code => Object.freeze({ok: false, reason_codes: [code], authority_effect: "none"});
export const INTERACTION_SUPPLIED_EVIDENCE_PROFILE_ID = 'are.evolution.supplied-evidence-v1';
export function loadInteractionSuppliedEvidenceProfile() {
  const p = suppliedEvidenceProfile;
  if (!exact(p, ['schema_version', 'profile_id', 'status', 'mode', 'domain', 'phase', 'stages', 'operations',
    'evidence_ingress', 'successful_settlement', 'retention', 'research', 'upgrade', 'learning', 'resources',
    'open_questions_ref', 'authority_effect']) || p.schema_version !== 'are.evolution-execution-profile/v1'
    || p.profile_id !== INTERACTION_SUPPLIED_EVIDENCE_PROFILE_ID || p.status !== 'candidate'
    || p.mode !== 'validate-supplied-evidence' || p.domain !== 'interaction-learning' || p.phase !== 'interaction-evidence'
    || canonicalJson(p.stages) !== canonicalJson(STAGES)
    || canonicalJson(p.operations) !== canonicalJson(['inspect', 'admit-phase', 'lease-work', 'execute-interaction-work', 'settle-work', 'recover'])
    || p.evidence_ingress !== 'registered-bound-artifacts' || p.successful_settlement !== 'source-derived-only'
    || p.retention !== 'candidate-only' || canonicalJson(p.research) !== '{"enabled":false}'
    || canonicalJson(p.upgrade) !== '{"enabled":false}' || canonicalJson(p.learning) !== '{"apply":false,"mode":"observe"}'
    || canonicalJson(p.resources) !== canonicalJson({maximum_tokens: 0, maximum_cost: 0, maximum_attempts: 1,
      maximum_concurrency: 1, elapsed_budget: 'explicit-envelope'})
    || p.open_questions_ref !== '../evidence/SUPPLIED-EVIDENCE-PROFILE-2026-10-08.md#open-questions'
    || p.authority_effect !== 'none') throw Error('interaction.execution-profile-invalid');
  return deepFreeze(structuredClone(p));
}

// Explicit supplied JSON only. Close each object before registering it; the
// existing domain materializers still own numerical and evidence semantics.
function closedSuppliedEvidence(v) {
  const record = (x, fields, required = fields) => object(x) && Object.keys(x).every(k => fields.split(',').includes(k))
    && required.split(',').every(k => Object.hasOwn(x, k));
  const leaf = x => x === null || ['string', 'number', 'boolean'].includes(typeof x)
    || Array.isArray(x) && x.every(y => y === null || ['string', 'number', 'boolean'].includes(typeof y));
  const leaves = (x, nested = []) => Object.entries(x).every(([k, y]) => nested.includes(k) || leaf(y));
  const partition = 'discovery,holdout,validation';
  const b = v.baseline, h = v.hypothesis, s = v.offline_screen, r = v.run_manifest;
  if (!record(b, 'authority_effect,baseline_digest,claim_limit,diagnostic_counts,empirical_parameters,evaluator_ids,ingestion_manifest_digest,overall,partition_policy,partitions,schema_version,status,unlabeled_turn_candidate_count')
    || !leaves(b, ['diagnostic_counts', 'empirical_parameters', 'overall', 'partition_policy', 'partitions'])
    || !record(b.diagnostic_counts, 'environment_recovery,evidence_completion,execution_error,language_clarity,ordering_coordination,scope_transition,state_continuity') || !leaves(b.diagnostic_counts)
    || !record(b.empirical_parameters, 'minimum_live_sample,numeric_completion_target') || !leaves(b.empirical_parameters)
    || !record(b.overall, 'eligible_count,episode_success_rate,failure_count,indeterminate_count,success_count') || !leaves(b.overall)
    || !record(b.partition_policy, partition) || !leaves(b.partition_policy) || !record(b.partitions, partition)
    || Object.values(b.partitions).some(p => !record(p, 'eligible_count,episode_refs,episode_success_rate,failure_count,indeterminate_count,success_count') || !leaves(p))
    || !record(h, 'authority_effect,candidate,cycle_id,diagnosis,experiment,falsifier,hypothesis_digest,hypothesis_id,mechanism,prior_counterevidence,schema_version,statement',
      'authority_effect,candidate,cycle_id,diagnosis,experiment,falsifier,hypothesis_digest,hypothesis_id,mechanism,schema_version,statement')
    || !leaves(h, ['candidate', 'diagnosis', 'experiment', 'prior_counterevidence'])
    || !record(h.candidate, 'activation,candidate_ref,guardrails,mutation_surfaces,required_fields,rollback,transition_values') || !leaves(h.candidate)
    || !record(h.diagnosis, 'baseline_digest,baseline_episode_success_rate,dominant_failure_category,dominant_failure_count') || !leaves(h.diagnosis)
    || !record(h.experiment, 'control_arm,critical_regression_limit,historical_partition_policy,independent_evaluator_required,minimum_live_sample,numeric_completion_target,prospective_scenario_count,uncertainty_rule')
    || !leaves(h.experiment, ['historical_partition_policy']) || !record(h.experiment.historical_partition_policy, partition) || !leaves(h.experiment.historical_partition_policy)
    || (h.prior_counterevidence !== undefined && (!record(h.prior_counterevidence, 'hypothesis_id,reason_codes,validation_digest') || !leaves(h.prior_counterevidence)))
    || !record(s, 'authority_effect,baseline_digest,checks,claim_limit,cycle_id,disposition,eligible_count,episode_count,failure_count,hypothesis_digest,mechanism_targeted_failure_count,partition,reason_codes,schema_version,screen_digest')
    || !leaves(s, ['checks']) || !record(s.checks, 'automatic_activation_absent,prohibited_surfaces_absent,raw_content_required,reversible') || !leaves(s.checks)
    || !record(r, 'authority_effect,cycle_id,hypothesis_digest,model,provider_binding,raw_response_retention,run_digest,scenario_count,scenarios,schema_version') || !leaves(r, ['scenarios'])
    || !Array.isArray(r.scenarios) || r.scenarios.some(t => !record(t, 'clarification_expected,elapsed_ms,expected_transition,input_digest,provider_status,response_digest,scenario_id,structural,usage')
      || !leaves(t, ['structural', 'usage']) || !record(t.structural, 'active_cycle,active_objective,clarification_needed,evidence_status,model_response_valid,next_action,relationship_code,response_language,transition,valid', 'valid') || !leaves(t.structural)
      || !record(t.usage, 'completion_tokens,completion_tokens_details,prompt_tokens,prompt_tokens_details,total_tokens', 'completion_tokens,prompt_tokens,total_tokens')
      || !leaves(t.usage, ['completion_tokens_details', 'prompt_tokens_details'])
      || (t.usage.completion_tokens_details !== undefined && (!record(t.usage.completion_tokens_details, 'reasoning_tokens') || !leaves(t.usage.completion_tokens_details)))
      || (t.usage.prompt_tokens_details !== undefined && (!record(t.usage.prompt_tokens_details, 'cached_tokens') || !leaves(t.usage.prompt_tokens_details))))
    || [b, h, s, r].some(x => x.authority_effect !== 'none')) return false;
  return true;
}

export function prepareInteractionCoordinatorEvidence({kernel, input, execution_profile = null, require_enabled = true} = {}) {
  if (execution_profile !== INTERACTION_SUPPLIED_EVIDENCE_PROFILE_ID || typeof require_enabled !== 'boolean'
    || typeof kernel?.inspect !== 'function' || typeof kernel?.readArtifact !== 'function' || typeof kernel?.putArtifact !== 'function')
    return failure('interaction.preparation-configuration-invalid');
  let documents, plan, bindingRef, profileBinding, definition, cycle_ref, plannedOutputRefs;
  const canonicalBytes = value => Buffer.from(`${canonicalJson(value)}\n`);
  const ref = bytes => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
  try {
    const profile = loadInteractionSuppliedEvidenceProfile();
    definition = loadCandidateCycleDefinitionRegistry().definitions.find(d => d.definition_ref === 'interaction-learning/v1');
    if (!definition) return failure('command.definition-not-enabled');
    const selection = kernel.operational_selection ?? null;
    if (selection !== null) {
      const checked = verifyOperationalSelection(selection, {root: kernel.paths?.root, cycle_ref: input?.hypothesis?.cycle_id});
      if (!checked.ok) return checked;
    } else if (require_enabled && (!definition.admission.admitted || !definition.admission.enabled)) return failure('command.definition-not-enabled');
    if (!exact(input, ['baseline', 'hypothesis', 'offline_screen', 'run_manifest', 'verdicts', 'decision_ref'])) return failure('interaction.preparation-input-invalid');
    const inputBytes = canonicalBytes(input);
    if (inputBytes.length > 1024 * 1024) return failure('interaction.preparation-input-limit-exceeded');
    const v = deepFreeze(JSON.parse(inputBytes));
    if (!closedSuppliedEvidence(v) || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(v.decision_ref ?? '')
      || !ID.test(v.hypothesis.cycle_id ?? '')) return failure('interaction.preparation-input-invalid');
    cycle_ref = v.hypothesis.cycle_id;
    const validation = materializeInteractionLiveValidation(v);
    const learning_package = materializeInteractionLearningPackage({...v, validation});
    const values = {baseline: v.baseline, hypothesis: v.hypothesis, offline_screen: v.offline_screen, run_manifest: v.run_manifest,
      verdicts: {schema_version: 'are.interaction-cycle-verdict-input/v1', cycle_ref, hypothesis_digest: v.hypothesis.hypothesis_digest,
        run_digest: v.run_manifest.run_digest, verdicts: v.verdicts, authority_effect: 'none'}};
    documents = Object.entries(values).map(([role, value]) => ({role, bytes: canonicalBytes(value)}));
    if (documents.some(d => d.bytes.length > 512 * 1024)) return failure('interaction.preparation-input-limit-exceeded');
    const refs = Object.fromEntries(documents.map(d => [d.role, ref(d.bytes)]));
    refs.validation = ref(canonicalBytes(validation)); refs.learning_package = ref(canonicalBytes(learning_package));
    plannedOutputRefs = {validation: refs.validation, learning_package: refs.learning_package};
    const tasks = STAGES.map((stage, i) => ({task_id: `task:${stage}`, stage,
      input_artifacts: Object.fromEntries(ROLES[stage].map(role => [role, refs[role]])), decision_ref: i === 2 ? v.decision_ref : null}));
    profileBinding = {profile_ref: profile.profile_id, profile_digest: evolutionProtocolDigest(profile)};
    const manifest = {schema_version: 'are.interaction-coordinator-binding/v1', cycle_ref,
      execution_profile: profileBinding,
      ...(selection ? {operational_selection: selection} : {}),
      cycle_definition_digest: definition.definition_digest, tasks, authority_effect: 'none'};
    const bindingBytes = canonicalBytes(manifest); bindingRef = ref(bindingBytes);
    documents.push({role: 'interaction_coordinator_binding', bytes: bindingBytes});
    const validator_ref = `are.interaction-cycle-evidence:${bindingRef.slice(7)}:profile:${profileBinding.profile_digest}`;
    const material = {schema_version: 'are.research-work-plan/v1', tasks: tasks.map((t, i) => ({task_id: t.task_id, title: `Verify supplied ${t.stage}`,
      owner: 'agent', lane: 'product-construction', stage: t.stage, question_ref: 'question:interaction-evidence',
      depends_on: i ? [tasks[i - 1].task_id] : [], completion_criteria: [`interaction.${t.stage}.verified`], validator_ref})),
      topological_order: tasks.map(t => t.task_id), execution_profile: profileBinding,
      ...(selection ? {operational_selection_digest: selection.selection_digest} : {}), authority_effect: 'none'};
    plan = {...material, plan_digest: evolutionProtocolDigest(material)};
    const snapshot = kernel.inspect();
    if (!snapshot.ok) return failure('interaction.preparation-owner-unavailable');
    const phase = snapshot.value.coordination?.phases.find(p => p.cycle_ref === cycle_ref && p.phase === 'interaction-evidence');
    if (phase && phase.plan.plan_digest !== plan.plan_digest) return failure('interaction.preparation-phase-conflict');
    // Check all existing identities before the first new registration. Reuse
    // compatible metadata without rewriting it, including earlier preparation.
    for (const d of documents) {
      d.artifact_ref = ref(d.bytes);
      const existing = kernel.readArtifact({artifact_ref: d.artifact_ref});
      if (existing.ok) {
        const s = existing.value.identity.semantic_binding;
        if (existing.value.identity.media_type !== 'application/json' || s.role !== d.role || s.cycle_ref !== cycle_ref
          || s.cycle_definition_digest !== definition.definition_digest
          || !Buffer.from(existing.value.bytes_base64, 'base64').equals(d.bytes)) return failure('interaction.preparation-artifact-conflict');
        d.existing = true;
      }
    }
    plan = deepFreeze(plan);
  } catch {return failure('interaction.preparation-source-invalid');}
  const registered = [];
  try {
    for (const d of documents) {
      if (!d.existing) {
        const stored = kernel.putArtifact({bytes: d.bytes, media_type: 'application/json', semantic_binding: {
          cycle_ref, cycle_definition_digest: definition.definition_digest, role: d.role,
          provenance_refs: [`source:${d.artifact_ref.slice(7)}`],
          claim_ceiling: 'Explicit supplied interaction evidence only; no experiment, authenticated reviewer approval or activation.'}});
        if (!stored.ok) throw Error('storage-failed');
      }
      const verified = kernel.readArtifact({artifact_ref: d.artifact_ref});
      const scope = verified.ok && verified.value.identity.semantic_binding;
      if (!verified.ok || verified.value.identity.media_type !== 'application/json' || scope.role !== d.role
        || scope.cycle_ref !== cycle_ref || scope.cycle_definition_digest !== definition.definition_digest
        || !Buffer.from(verified.value.bytes_base64, 'base64').equals(d.bytes)) throw Error('storage-unverified');
      registered.push(d.artifact_ref);
    }
    const bound = createInteractionCoordinatorBinding({kernel, binding_ref: bindingRef, require_enabled, execution_profile});
    if (!bound.ok) throw Error('binding-unavailable');
  } catch {return deepFreeze({...failure('interaction.preparation-artifact-store-failed'), preparation: {
    status: 'registration-unconfirmed', verified_artifact_refs: registered, authority_effect: 'none'}});}
  return deepFreeze({ok: true, schema_version: 'are.interaction-evidence-preparation/v1', status: 'binding-prepared',
    cycle_ref, cycle_definition_ref: definition.definition_ref, cycle_definition_digest: definition.definition_digest,
    binding_ref: bindingRef, execution_profile: profileBinding, plan,
    source_artifact_refs: registered.slice(0, 5), planned_output_refs: plannedOutputRefs,
    admission: 'not-requested', execution: 'not-started', authority_effect: 'none'});
}

// An explicit domain evidence binding, not permission or a substitute evaluator.
// Ordinary selected runs and construction fixtures share the existing P2/P3 owners.
export function createInteractionCoordinatorBinding({kernel, binding_ref, require_enabled = true, execution_profile = null} = {}) {
  if (typeof kernel?.readArtifact !== "function" || !REF.test(binding_ref ?? "") || typeof require_enabled !== 'boolean') return failure("interaction.coordinator-binding-invalid");
  let profile = null, profileBinding = null;
  try {
    if (execution_profile !== null) {
      if (execution_profile !== INTERACTION_SUPPLIED_EVIDENCE_PROFILE_ID) return failure('interaction.execution-profile-invalid');
      profile = loadInteractionSuppliedEvidenceProfile();
      profileBinding = deepFreeze({profile_ref: profile.profile_id, profile_digest: evolutionProtocolDigest(profile)});
    }
  } catch {return failure('interaction.execution-profile-invalid');}
  let binding;
  function read(ref, role, maximum_bytes = 512 * 1024) {
    const result = kernel.readArtifact({artifact_ref: ref, maximum_bytes});
    if (!result.ok) throw Error("input-unavailable");
    const identity = result.value.identity, scope = identity.semantic_binding;
    if (identity.media_type !== "application/json" || scope.role !== role
      || (binding && (scope.cycle_ref !== binding.cycle_ref || scope.cycle_definition_digest !== binding.cycle_definition_digest))) throw Error("input-binding-invalid");
    const bytes = Buffer.from(result.value.bytes_base64, "base64"), value = JSON.parse(bytes.toString("utf8"));
    if (!Buffer.from(`${canonicalJson(value)}\n`).equals(bytes)) throw Error("input-noncanonical");
    if (value.cycle_id !== undefined && binding && value.cycle_id !== binding.cycle_ref) throw Error("input-cycle-mismatch");
    return value;
  }
  try {
    binding = read(binding_ref, "interaction_coordinator_binding", 32 * 1024);
    if (!exact(binding, ["schema_version", "cycle_ref", "cycle_definition_digest", "tasks", "authority_effect",
      ...(Object.hasOwn(binding, 'execution_profile') ? ['execution_profile'] : []),
      ...(Object.hasOwn(binding, 'operational_selection') ? ['operational_selection'] : [])])
      || (Object.hasOwn(binding, 'execution_profile') && (!profileBinding
        || canonicalJson(binding.execution_profile) !== canonicalJson(profileBinding)))
      || binding.schema_version !== "are.interaction-coordinator-binding/v1" || binding.authority_effect !== "none"
      || !ID.test(binding.cycle_ref ?? "") || !/^[a-f0-9]{64}$/.test(binding.cycle_definition_digest ?? "")
      || !Array.isArray(binding.tasks) || binding.tasks.length !== 3
      || new Set(binding.tasks.map(t => t?.task_id)).size !== 3) throw Error("binding-invalid");
    if (Object.hasOwn(binding, 'operational_selection')) {
      const checked = verifyOperationalSelection(binding.operational_selection, {cycle_ref: binding.cycle_ref});
      if (!profileBinding || !checked.ok || binding.operational_selection.cycle_definition_digest !== binding.cycle_definition_digest)
        throw Error('binding-selection-invalid');
      if (require_enabled && binding.operational_selection.selection_digest !== kernel.operational_selection?.selection_digest)
        return failure('selection.binding-mismatch');
    } else if (kernel.operational_selection) return failure('selection.binding-mismatch');
    // Verify the manifest's own semantic identity against its declared scope.
    read(binding_ref, "interaction_coordinator_binding", 32 * 1024);
    for (const [i, task] of binding.tasks.entries()) {
      if (!exact(task, ["task_id", "stage", "input_artifacts", "decision_ref"]) || !ID.test(task.task_id ?? "")
        || task.stage !== STAGES[i] || !exact(task.input_artifacts, ROLES[task.stage])
        || Object.values(task.input_artifacts).some(ref => !REF.test(ref ?? ""))
        || (i < 2 ? task.decision_ref !== null : !ID.test(task.decision_ref ?? ""))) throw Error("task-binding-invalid");
    }
    for (const role of ["hypothesis", "run_manifest"]) if (binding.tasks.some(t => t.input_artifacts[role] !== binding.tasks[0].input_artifacts[role])) throw Error("cross-task-input-substitution");
    for (const role of ["baseline", "offline_screen", "validation"]) if (binding.tasks[1].input_artifacts[role] !== binding.tasks[2].input_artifacts[role]) throw Error("cross-task-input-substitution");
  } catch {return failure("interaction.coordinator-binding-invalid");}
  const binding_digest = binding_ref.slice(7), validator_ref = `are.interaction-cycle-evidence:${binding_digest}`
    + (profileBinding ? `:profile:${profileBinding.profile_digest}` : '');
  function matchesTask(task, index) {
    return task?.task_id === binding.tasks[index].task_id && task.stage === STAGES[index]
      && task.validator_ref === validator_ref && task.lane === "product-construction"
      && canonicalJson(task.completion_criteria) === canonicalJson([`interaction.${task.stage}.verified`])
      && canonicalJson(task.depends_on) === canonicalJson(index === 0 ? [] : [binding.tasks[index - 1].task_id]);
  }
  function cycleValidator({phase, definition, plan, envelope}) {
    const {plan_digest, ...material} = plan ?? {};
    const limits = envelope?.resource_limits;
    return phase === "interaction-evidence" && definition?.cycle_kind === "interaction-learning"
      && definition.definition_digest === binding.cycle_definition_digest && envelope?.cycle_ref === binding.cycle_ref
      && plan?.authority_effect === "none" && plan.schema_version === "are.research-work-plan/v1"
      && evolutionProtocolDigest(material) === plan_digest && Array.isArray(plan.tasks) && plan.tasks.length === 3
      && plan.tasks.every((t, i) => matchesTask(t, i)
        && (!profile || exact(t, ['task_id', 'title', 'owner', 'lane', 'stage', 'question_ref', 'depends_on', 'completion_criteria', 'validator_ref'])))
      && (profileBinding ? canonicalJson(plan.execution_profile ?? null) === canonicalJson(profileBinding)
        && exact(plan, ['schema_version', 'tasks', 'topological_order', 'authority_effect', 'execution_profile', 'plan_digest',
          ...(binding.operational_selection ? ['operational_selection_digest'] : [])])
        && (plan.operational_selection_digest ?? null) === (binding.operational_selection?.selection_digest ?? null)
        && limits?.maximum_attempts === 1 && limits?.maximum_concurrency === 1 : plan.execution_profile === undefined)
      && canonicalJson(plan.topological_order) === canonicalJson(binding.tasks.map(t => t.task_id))
      && canonicalJson(envelope.allowed_effect_classes) === canonicalJson(["repository-read"])
      && limits?.maximum_tokens === 0 && limits.maximum_cost === 0
      && Number.isSafeInteger(limits.maximum_elapsed_seconds) && limits.maximum_elapsed_seconds > 0
      ? {ok: true, authority_effect: "none"} : failure("interaction.coordinator-plan-binding-invalid");
  }
  function validateOperation({operation, input} = {}) {
    if (!profile) {
      if (operation !== 'inspect' && typeof kernel.inspect === 'function') {
        const inspected = kernel.inspect();
        if (!inspected.ok) return failure('interaction.execution-owner-unavailable');
        const selected = inspected.value.coordination?.phases.find(p => p.cycle_ref === input?.cycle_ref && p.phase === input?.phase);
        if (input?.plan?.execution_profile !== undefined || selected?.plan.execution_profile !== undefined)
          return failure('interaction.profile-selection-required');
      }
      return {ok: true, authority_effect: 'none'};
    }
    if (!profile.operations.includes(operation)) return failure('interaction.profile-operation-refused');
    if (!object(input)) return failure('interaction.profile-input-invalid');
    if (operation === 'inspect') return exact(input, []) ? {ok: true, authority_effect: 'none'} : failure('interaction.profile-input-invalid');
    if (input.cycle_ref !== binding.cycle_ref || input.cycle_definition_digest !== binding.cycle_definition_digest
      || input.cycle_definition_ref !== 'interaction-learning/v1' || input.phase !== profile.phase)
      return failure('interaction.profile-scope-invalid');
    if (require_enabled) {
      const definition = loadCandidateCycleDefinitionRegistry().definitions.find(d => d.definition_ref === input.cycle_definition_ref
        && d.definition_digest === input.cycle_definition_digest);
      if (kernel.operational_selection) {
        const checked = verifyOperationalSelection(kernel.operational_selection, {root: kernel.paths?.root, cycle_ref: input.cycle_ref});
        if (!checked.ok) return checked;
        if (binding.operational_selection?.selection_digest !== kernel.operational_selection.selection_digest)
          return failure('selection.binding-mismatch');
      } else if (!definition?.admission.admitted || !definition.admission.enabled) return failure('command.definition-not-enabled');
    }
    if (operation === 'settle-work' && (input.outcome === 'succeeded' || !['retryable-failure', 'failed', 'cancelled'].includes(input.outcome)
      || !Array.isArray(input.evidence) || input.evidence.length !== 0 || !exact(input.accounting, ['tokens', 'cost', 'elapsed_seconds'])
      || input.accounting.tokens !== 0 || input.accounting.cost !== 0
      || !Number.isSafeInteger(input.accounting.elapsed_seconds) || input.accounting.elapsed_seconds < 0))
      return failure('interaction.profile-settlement-refused');
    if (operation === 'lease-work' && (input.effect_class !== 'repository-read'
      || !exact(input.resource_request, ['tokens', 'cost', 'elapsed_seconds']) || input.resource_request.tokens !== 0
      || input.resource_request.cost !== 0 || !Number.isSafeInteger(input.resource_request.elapsed_seconds)
      || input.resource_request.elapsed_seconds < 1)) return failure('interaction.profile-resource-refused');
    if (operation === 'admit-phase') return cycleValidator({phase: input.phase,
      definition: {cycle_kind: profile.domain, definition_digest: binding.cycle_definition_digest}, plan: input.plan, envelope: input.envelope});
    const inspected = kernel.inspect();
    if (!inspected.ok) return failure('interaction.execution-owner-unavailable');
    const phase = inspected.value.coordination?.phases.find(p => p.cycle_ref === binding.cycle_ref && p.phase === profile.phase);
    if (!phase || !cycleValidator({phase: profile.phase,
      definition: {cycle_kind: profile.domain, definition_digest: binding.cycle_definition_digest}, plan: phase.plan, envelope: phase.envelope}).ok
      || (operation !== 'recover' && !binding.tasks.some(t => t.task_id === input.task_ref)))
      return failure('interaction.profile-plan-binding-invalid');
    return {ok: true, authority_effect: 'none'};
  }
  function derive(selected) {
    const input = Object.fromEntries(Object.entries(selected.input_artifacts).map(([role, ref]) => [role, read(ref, role)]));
    if (selected.stage === "assess") {
      const verdict = input.verdicts;
      if (!exact(verdict, ["schema_version", "cycle_ref", "hypothesis_digest", "run_digest", "verdicts", "authority_effect"])
        || verdict.schema_version !== "are.interaction-cycle-verdict-input/v1" || verdict.authority_effect !== "none"
        || verdict.cycle_ref !== binding.cycle_ref || verdict.hypothesis_digest !== input.hypothesis.hypothesis_digest
        || verdict.run_digest !== input.run_manifest.run_digest) throw Error("verdict-binding-invalid");
      return materializeInteractionLiveValidation({...input, verdicts: verdict.verdicts});
    }
    if (selected.stage === "package") return materializeInteractionLearningPackage(input);
    return materializeInteractionOwnerDecision({learning_package: input.learning_package, evidence: input, decision_ref: selected.decision_ref});
  }
  function validate({task, evidence, lease}) {
    const index = binding.tasks.findIndex(t => t.task_id === task?.task_id), selected = binding.tasks[index];
    if (index < 0 || !matchesTask(task, index) || lease?.cycle_ref !== binding.cycle_ref
      || lease.phase !== "interaction-evidence" || evidence?.length !== 1
      || evidence[0].criterion_id !== `interaction.${selected.stage}.verified`
      || evidence[0].artifact_ref !== `sha256:${evidence[0].artifact_digest}`) return failure("interaction.coordinator-evidence-binding-invalid");
    try {
      const expected = derive(selected);
      const actual = read(evidence[0].artifact_ref, OUTPUT[selected.stage]);
      return canonicalJson(actual) === canonicalJson(expected) ? {ok: true, authority_effect: "none"}
        : failure("interaction.coordinator-output-mismatch");
    } catch {return failure("interaction.coordinator-input-or-output-invalid");}
  }
  // Read-only verification of the five supplied inputs. Planned outputs are
  // recomputed, never registered or confused with settled output artifacts.
  function inspectSuppliedInputs() {
    try {
      const refs = {...binding.tasks[0].input_artifacts, ...binding.tasks[1].input_artifacts};
      const v = Object.fromEntries(['baseline', 'hypothesis', 'offline_screen', 'run_manifest', 'verdicts']
        .map(role => [role, read(refs[role], role)]));
      const verdict = v.verdicts;
      if (!exact(verdict, ['schema_version', 'cycle_ref', 'hypothesis_digest', 'run_digest', 'verdicts', 'authority_effect'])
        || verdict.schema_version !== 'are.interaction-cycle-verdict-input/v1' || verdict.authority_effect !== 'none'
        || verdict.cycle_ref !== binding.cycle_ref || verdict.hypothesis_digest !== v.hypothesis.hypothesis_digest
        || verdict.run_digest !== v.run_manifest.run_digest || !closedSuppliedEvidence(v)) throw Error('input-invalid');
      const validation = materializeInteractionLiveValidation({...v, verdicts: verdict.verdicts});
      const learning_package = materializeInteractionLearningPackage({...v, validation});
      const ref = x => `sha256:${createHash('sha256').update(`${canonicalJson(x)}\n`).digest('hex')}`;
      if (ref(validation) !== binding.tasks[1].input_artifacts.validation
        || ref(learning_package) !== binding.tasks[2].input_artifacts.learning_package) throw Error('planned-output-invalid');
      return {ok: true, authority_effect: 'none'};
    } catch {return failure('interaction.observation-inputs-unconfirmed');}
  }
  function executeWork({coordinator, input, now = () => new Date().toISOString()} = {}) {
    const keys = ['idempotency_key', 'expected_event_revision', 'actor', 'worker_ref', 'cycle_ref',
      'cycle_definition_ref', 'cycle_definition_digest', 'phase', 'task_ref', 'lease_ref', 'fencing_token'];
    if (!exact(input, keys) || typeof coordinator?.settleWork !== 'function' || typeof now !== 'function'
      || typeof kernel.inspect !== 'function' || typeof kernel.putArtifact !== 'function') return failure('interaction.execution-input-invalid');
    const selectedOperation = validateOperation({operation: 'execute-interaction-work', input});
    if (!selectedOperation.ok) return selectedOperation;
    const snapshot = kernel.inspect();
    if (!snapshot.ok) return failure('interaction.execution-owner-unavailable');
    const index = binding.tasks.findIndex(t => t.task_id === input.task_ref), selected = binding.tasks[index];
    const phase = snapshot.value.coordination?.phases.find(p => p.cycle_ref === input.cycle_ref && p.phase === input.phase);
    const task = phase?.work_items.find(t => t.task_id === input.task_ref), lease = task?.active_lease;
    try {
      const registry = loadCandidateCycleDefinitionRegistry();
      const command = materializeCoordinationCommand({...input, operation: 'work.settle',
        target: {record_kind: 'work', record_ref: input.task_ref}, payload: {phase: input.phase}});
      const revision = snapshot.value.aggregate_cycles.find(c => c.cycle_ref === input.cycle_ref)?.event_revision ?? 0;
      // This is a pre-execution shape check, before the coordinator creates the
      // real settlement payload. Keep its phase bound to the selected profile.
      const checked = qualifyOperationalCommandAdmission(
        verifyCoordinationCommand(command, {registry, current_event_revision: revision, require_enabled}),
        {command, selection: kernel.operational_selection,
          root: kernel.paths?.root, owner_digest: kernel.operational_selection?.owner_digest, registry});
      if (!checked.ok) return deepFreeze({ok: false, reason_codes: checked.reason_codes, authority_effect: 'none'});
      const definition = registry.definitions.find(d => d.definition_ref === input.cycle_definition_ref);
      if (index < 0 || input.cycle_ref !== binding.cycle_ref || input.phase !== 'interaction-evidence'
        || !phase || phase.admission.disposition !== 'admitted' || phase.envelope.enabled !== true
        || !matchesTask(task, index) || !cycleValidator({phase: input.phase, definition,
          plan: phase.plan, envelope: phase.envelope}).ok) return failure('interaction.execution-phase-binding-invalid');
      if (!lease || task.state !== 'leased' || lease.lease_ref !== input.lease_ref || lease.fencing_token !== input.fencing_token
        || lease.worker_ref !== input.worker_ref || lease.effect_class !== 'repository-read'
        || lease.plan_digest !== phase.plan.plan_digest || lease.admission_ref !== phase.admission.admission_ref)
        return failure('interaction.execution-lease-binding-invalid');
      const instant = Date.parse(now());
      if (!Number.isFinite(instant) || Date.parse(lease.expires_at) <= instant || Date.parse(phase.envelope.expires_at) <= instant)
        return failure('interaction.execution-recovery-required');
      if (phase.accounting.elapsed_seconds + 1 > phase.envelope.resource_limits.maximum_elapsed_seconds)
        return failure('interaction.execution-budget-exceeded');
    } catch {return failure('interaction.execution-input-invalid');}
    const started = performance.now(); let value, bytes;
    try {value = derive(selected); bytes = Buffer.from(`${canonicalJson(value)}\n`);
      if (bytes.length > 512 * 1024) return failure('interaction.execution-output-limit-exceeded');
    } catch (error) {return failure(error?.message === 'interaction-owner-decision.package-not-retainable'
      ? 'interaction.execution-retention-ineligible' : 'interaction.execution-source-invalid');}
    const artifact_ref = `sha256:${createHash('sha256').update(bytes).digest('hex')}`, role = OUTPUT[selected.stage];
    let registered;
    try {
      const existing = kernel.readArtifact({artifact_ref});
      if (existing.ok) {
        read(artifact_ref, role); // Preserve existing registered metadata, never rewrite it.
        registered = existing.value.identity;
      } else {
        const stored = kernel.putArtifact({bytes, media_type: 'application/json', semantic_binding: {
          cycle_ref: binding.cycle_ref, cycle_definition_digest: binding.cycle_definition_digest, role,
          provenance_refs: [binding_ref, ...Object.values(selected.input_artifacts)],
          claim_ceiling: 'Source-derived interaction evidence only; no provider execution, owner approval or activation.'}});
        if (!stored.ok) return failure('interaction.execution-artifact-store-failed');
        registered = stored.value;
      }
    } catch {return failure('interaction.execution-artifact-store-failed');}
    const execution = {status: 'artifact-registered', role, artifact_ref,
      source_artifact_refs: Object.values(selected.input_artifacts), authority_effect: 'none'};
    let result;
    try {result = coordinator.settleWork({...input, outcome: 'succeeded',
      evidence: [{criterion_id: `interaction.${selected.stage}.verified`, artifact_ref, artifact_digest: registered.sha256}],
      accounting: {tokens: 0, cost: 0, elapsed_seconds: Math.max(1, Math.ceil((performance.now() - started) / 1000))}});
    } catch {return deepFreeze({...failure('interaction.execution-settlement-failed'), execution});}
    if (!result.ok) return deepFreeze({...result, execution});
    const after = kernel.inspect();
    const settlement = after.ok && after.value.coordination?.phases.find(p => p.cycle_ref === input.cycle_ref && p.phase === input.phase)
      ?.work_items.find(t => t.task_id === input.task_ref)?.settlements.at(-1);
    if (!settlement || settlement.outcome !== 'succeeded' || settlement.lease_ref !== input.lease_ref
      || settlement.fencing_token !== input.fencing_token || settlement.evidence?.[0]?.artifact_ref !== artifact_ref)
      return deepFreeze({...failure('interaction.execution-settlement-unverified'), execution});
    return deepFreeze({...result, execution: {...execution, status: 'verified-settled'}});
  }
  return Object.freeze({ok: true, binding_digest, validator_ref, executeWork, validateOperation, inspectSuppliedInputs,
    ...(profileBinding ? {execution_profile: profileBinding} : {}),
    validators: Object.freeze({[validator_ref]: validate}),
    cycle_validators: Object.freeze({"interaction-learning": cycleValidator}), authority_effect: "none"});
}

// Trusted owning-reader projection only: no writes, coordinator construction,
// worker probing, private input bodies, reviewer identity or activation claim.
export function observeInteractionEvidenceBindings({kernel, artifacts, phases = []} = {}) {
  const identities = artifacts.filter(a => a.semantic_binding.role === 'interaction_coordinator_binding')
    .sort((a, b) => a.artifact_id.localeCompare(b.artifact_id));
  const bindings = identities.slice(0, 8).map(identity => {
    const row = {binding_ref: identity.artifact_id, cycle_ref: identity.semantic_binding.cycle_ref,
      execution_profile: null, status: 'profile-not-recorded', work_state_counts: null,
      worker_liveness: 'not-observed', authority_effect: 'none'};
    const raw = kernel.readArtifact({artifact_ref: identity.artifact_id, maximum_bytes: 32 * 1024});
    if (!raw.ok) return {...row, status: 'binding-unconfirmed'};
    let value;
    try {value = JSON.parse(Buffer.from(raw.value.bytes_base64, 'base64'));} catch {return {...row, status: 'binding-unconfirmed'};}
    if (!object(value)) return {...row, status: 'binding-unconfirmed'};
    if (!Object.hasOwn(value, 'execution_profile')) return createInteractionCoordinatorBinding({kernel,
      binding_ref: identity.artifact_id, require_enabled: false}).ok ? row : {...row, status: 'binding-unconfirmed'};
    const configured = createInteractionCoordinatorBinding({kernel, binding_ref: identity.artifact_id,
      execution_profile: INTERACTION_SUPPLIED_EVIDENCE_PROFILE_ID, require_enabled: false});
    if (!configured.ok) return {...row, status: 'binding-unconfirmed'};
    row.execution_profile = configured.execution_profile;
    if (!configured.inspectSuppliedInputs().ok) return {...row, status: 'inputs-unconfirmed'};
    const phase = phases.find(p => p.cycle_ref === row.cycle_ref && p.phase === 'interaction-evidence');
    if (!phase) return {...row, status: 'prepared'};
    if (!configured.cycle_validators['interaction-learning']({phase: phase.phase,
      definition: {cycle_kind: 'interaction-learning', definition_digest: value.cycle_definition_digest},
      plan: phase.plan, envelope: phase.envelope}).ok) return {...row, status: 'plan-conflict'};
    const counts = {planned: 0, ready: 0, leased: 0, completed: 0, blocked: 0};
    for (const work of phase.work_items) {
      counts[work.state] += 1;
      if (work.state === 'completed') {
        const settled = work.settlements.at(-1);
        if (settled?.outcome !== 'succeeded' || !configured.validators[configured.validator_ref]({
          task: phase.plan.tasks.find(t => t.task_id === work.task_id), evidence: settled.evidence,
          lease: {cycle_ref: row.cycle_ref, phase: phase.phase}}).ok) return {...row, status: 'settlement-unconfirmed'};
      }
    }
    return {...row, work_state_counts: counts, status: counts.blocked ? 'blocked'
      : counts.completed === 3 ? 'settled' : counts.leased ? 'leased' : counts.completed ? 'partially-settled' : 'admitted'};
  });
  return deepFreeze({status: 'verified', binding_count: identities.length, bindings_truncated: identities.length > 8,
    bindings, worker_liveness: 'not-observed', authority_effect: 'none'});
}
