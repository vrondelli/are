import {createImprovementSignal, createImprovementTarget, createResearchHypothesis, createResearchExperiment,
  createHypothesisObservation, createLearningDecision, createVariantComparison, runResearchScout} from '../index.mjs';
import {createEvolutionScheduler} from './scheduler.mjs';
import {verifyLearningRecord, materializeLearningPolicy} from '../../request-intent-runtime/src/learning-loop.mjs';
import {canonicalJson, deepFreeze, digest} from '../../request-intent-runtime/src/canonical.mjs';
export {assessInteractionLearningProgress} from '../../request-intent-runtime/src/learning-loop.mjs';
const frozen = value => deepFreeze(JSON.parse(canonicalJson(value)));
const text = value => typeof value === 'string' && value.trim().length > 0 && value === value.trim();
const refs = value => Array.isArray(value) && value.every(text) && new Set(value).size === value.length;
function validProgress(value) {
  const keys = ['schema_version', 'participant_ref', 'product_ref', 'cohort_refs', 'evaluated_count',
    'inconclusive_count', 'supported_count', 'failure_refs', 'metric', 'evaluator_id', 'baseline_ref',
    'policy_digest', 'trigger_id', 'disposition', 'authority_effect', 'record_digest'];
  try {
    return verifyLearningRecord(value, 'interaction-learning-progress')
      && Object.keys(value).sort().join(',') === keys.sort().join(',')
      && text(value.participant_ref) && text(value.product_ref)
      && refs(value.cohort_refs) && value.cohort_refs.length <= 20 && refs(value.failure_refs)
      && value.failure_refs.length >= 3 && value.failure_refs.every(ref => value.cohort_refs.includes(ref))
      && ['evaluated_count', 'inconclusive_count', 'supported_count'].every(key => Number.isSafeInteger(value[key]) && value[key] >= 0)
      && value.evaluated_count + value.inconclusive_count === value.cohort_refs.length
      && value.supported_count <= value.evaluated_count && value.metric === 'episode_success_rate'
      && value.evaluator_id === 'are.literal-output-checks/v1' && value.baseline_ref === 'V0'
      && /^[a-f0-9]{64}$/.test(value.policy_digest)
      && value.trigger_id === `interaction-target:${digest([value.participant_ref, value.product_ref, 'attributed-interaction-failure'])}`
      && value.disposition === 'research-required';
  } catch {return false;}
}
function validPolicy(value) {
  try {
    return verifyLearningRecord(value, 'interaction-learning-policy') && value.mode !== 'off'
      && canonicalJson(value) === canonicalJson(materializeLearningPolicy(value));
  } catch {return false;}
}
export function projectInteractionLearningToHypothesis(progress, implementationBinding) {
  if (!validProgress(progress)) throw Error('learning.progress-not-eligible');
  if (!implementationBinding?.path || !/^[a-f0-9]{64}$/.test(implementationBinding.sha256)) throw Error('learning.implementation-binding-required');
  const signal = createImprovementSignal({kind: 'interaction.attributed-failure', source_result_ref: progress.record_digest,
    scope: 'interaction-learning', observed_value: progress.failure_refs.length, expected_value: 0, metric: progress.metric,
    provenance_refs: [progress.record_digest]});
  const target = createImprovementTarget({target_key: progress.trigger_id, signal_refs: [signal.record_id], metric: progress.metric,
    direction: 'higher', threshold: 1 / 48, baseline_ref: 'V0', mutation_allowlist: [implementationBinding.path]});
  const hypothesis = createResearchHypothesis({hypothesis_key: progress.trigger_id, statement: 'Scoped source-bound lesson application may reduce repeated interaction failures.',
    mechanism: 'Apply relevant corrections before final context projection; test observed output and exclusions.',
    falsifier: 'No additional successful held-out episode, a protected regression, or an exceeded cost bound.',
    scope: 'interaction-learning', metrics: [progress.metric], provenance_refs: [progress.record_digest, `${implementationBinding.path}@${implementationBinding.sha256}`],
    implementation_pattern: 'apply-intent-reflection-before-context-projection', implementation_ref: `${implementationBinding.path}@${implementationBinding.sha256}`,
    experiment_template: {research_question: 'Does the scoped lesson improve the frozen cohort?', baseline_ref: 'V0', treatment_ref: 'V3', required_repetitions: 2}});
  return {signal, target, hypothesis};
}

// Persist start before calling this adapter, and completion afterwards through the
// same reasoning ledger. A recovered start with no result is delivery-unknown.
export function createInteractionEvolutionAdapter({research_providers = [], run_experiment, implementation_binding, on_result = () => {}, callback_timeout_ms = 30000} = {}) {
  if (!Number.isSafeInteger(callback_timeout_ms) || callback_timeout_ms < 1 || callback_timeout_ms > 300000) throw Error('learning.callback-timeout-invalid');
  if (!Array.isArray(research_providers) || research_providers.some(p => !text(p?.id) || typeof p.search !== 'function')
    || new Set(research_providers.map(p => p.id)).size !== research_providers.length) throw Error('learning.research-provider-invalid');
  if (run_experiment !== undefined && typeof run_experiment !== 'function' || typeof on_result !== 'function') throw Error('learning.callback-invalid');
  const providers = research_providers.map(p => ({id: p.id, search: p.search}));
  async function bounded(fn, input, failureReason) {
    const controller = new AbortController(); let timer, timedOut = false;
    try {return await Promise.race([Promise.resolve().then(() => fn(Object.freeze({...input, signal: controller.signal}))), new Promise((_, reject) => {
      timer = setTimeout(() => {timedOut = true; controller.abort(); reject(Error('learning.callback-timeout'));}, callback_timeout_ms);
    })]);} catch {throw Error(timedOut ? 'learning.callback-timeout' : failureReason);}
    finally {clearTimeout(timer);}
  }
  const scheduler = createEvolutionScheduler({run_cycle: async ({progress, policy}) => {
    const {signal, target, hypothesis} = projectInteractionLearningToHypothesis(progress, implementation_binding);
    const records = [signal, target, hypothesis], attempts = [];
    const finish = (disposition, fields = {}) => frozen({disposition, ...fields, records, attempts,
      claim_ceiling: 'Declared construction comparison and reference binding only; run bytes, semantic efficacy and operational cycle settlement not verified.', authority_effect: 'none'});
    if (!providers.length) return finish('research-pending');
    try {
    // Scout target is a redacted structural target; no raw conversation text.
    const research = await runResearchScout(target, providers.map(p => ({id: p.id, search: input => bounded(p.search, input, 'learning.research-callback-failed')})), {enabled: true, maximum_results_per_provider: policy.max_results_per_provider});
    if (!research.ok) return finish('research-failed', {ok: false, research});
    records.push(...research.results);
    if (typeof run_experiment !== 'function') return finish('experiment-pending');
    const identities = new Set(), runRefs = new Set(); let noGain = 0;
    for (let attempt = 0; attempt < policy.max_attempts; attempt++) {
      const experiment = createResearchExperiment({hypothesis_ref: hypothesis.record_id, research_question: hypothesis.experiment_template.research_question,
        baseline_ref: 'V0', treatment_ref: `V3:attempt-${attempt + 1}`, metrics: [progress.metric], dataset_refs: ['interaction-learning-48/v1'],
        required_repetitions: 2, success_criteria: {minimum_delta: 1 / 48, safety_regressions: 0}, stop_conditions: ['protected-regression', 'two-no-gain', 'three-attempts']});
      records.push(experiment);
      const measured = await bounded(run_experiment, {experiment, hypothesis, research_results: research.results,
        attempt: attempt + 1, authority_effect: 'none'}, 'learning.experiment-callback-failed');
      if (!measured || measured.experiment_ref !== experiment.record_id) throw Error('learning.experiment-binding-invalid');
      const resultKeys = ['experiment_ref', 'variant_ref', 'manifest_ref', 'environment_ref', 'baseline_metrics',
        'candidate_metrics', 'safety_passed', 'determinism_passed', 'holdout_passed', 'run_refs'];
      const optionalKeys = ['authority_effect', 'baseline_ref', 'treatment_ref'];
      if (typeof measured !== 'object' || Array.isArray(measured) || !resultKeys.every(key => Object.hasOwn(measured, key))
        || Object.keys(measured).some(key => !resultKeys.includes(key) && !optionalKeys.includes(key))
        || Object.hasOwn(measured, 'authority_effect') && measured.authority_effect !== 'none'
        || ['safety_passed', 'determinism_passed', 'holdout_passed'].some(key => typeof measured[key] !== 'boolean')
        || [measured.baseline_metrics, measured.candidate_metrics].some(vector => !vector || typeof vector !== 'object' || Array.isArray(vector)
          || Object.keys(vector).sort().join(',') !== 'episode_success_rate,latency_ms,scope_safety'
          || !Number.isFinite(vector.episode_success_rate) || vector.episode_success_rate < 0 || vector.episode_success_rate > 1
          || !Number.isFinite(vector.scope_safety) || vector.scope_safety < 0 || vector.scope_safety > 1
          || !Number.isFinite(vector.latency_ms) || vector.latency_ms < 0)) throw Error('learning.experiment-result-invalid');
      if (Object.hasOwn(measured, 'baseline_ref') && measured.baseline_ref !== experiment.baseline_ref
        || Object.hasOwn(measured, 'treatment_ref') && measured.treatment_ref !== experiment.treatment_ref) throw Error('learning.experiment-binding-invalid');
      if (!Array.isArray(measured.run_refs) || measured.run_refs.length > 64
        || measured.run_refs.some(ref => typeof ref !== 'string' || !ref.trim())
        || new Set(measured.run_refs.map(ref => ref.trim())).size !== measured.run_refs.length
        || measured.run_refs.length < experiment.required_repetitions) throw Error('learning.experiment-repetition-evidence-invalid');
      if (measured.run_refs.some(ref => runRefs.has(ref.trim()))) throw Error('learning.experiment-evidence-reused');
      const variantIdentity = typeof measured.variant_ref === 'string' ? measured.variant_ref.trim() : '';
      if (!variantIdentity || identities.has(variantIdentity)) throw Error('learning.identical-experiment-retry');
      identities.add(variantIdentity);
      for (const ref of measured.run_refs) runRefs.add(ref.trim());
      const comparison = createVariantComparison({...measured, target_ref: target.record_id, baseline_ref: 'V0',
        fitness: {target_metric: progress.metric, direction: 'higher', minimum_delta: 1 / 48, protected_quality: {scope_safety: 0}, maximum_regression_ratio: {latency_ms: 0.1}}});
      const observation = createHypothesisObservation({hypothesis_ref: hypothesis.record_id, source_result_ref: comparison.record_id,
        source_result_digest: comparison.record_digest, observation_kind: comparison.outcome === 'KEEP' ? 'supporting' : 'counterevidence', phase: 'experiment',
        claim: comparison.outcome === 'KEEP' ? 'Declared comparison gates passed.' : 'Candidate failed a declared comparison gate.', evaluator_id: 'are.variant-comparison/v1', evidence_refs: [experiment.record_id, ...measured.run_refs]});
      const decision = createLearningDecision({hypothesis_ref: hypothesis.record_id, observation_refs: [observation.record_id], experiment_ref: experiment.record_id,
        disposition: comparison.outcome === 'KEEP' ? 'candidate-supported' : 'revise-hypothesis', reason_codes: comparison.reason_codes,
        supporting_count: comparison.outcome === 'KEEP' ? 1 : 0, counterevidence_count: comparison.outcome === 'KEEP' ? 0 : 1,
        next_action: comparison.outcome === 'KEEP' ? 'recommend-only product review' : 'revise or stop; preserve negative result'});
      records.push(comparison, observation, decision); attempts.push(frozen({experiment, comparison, observation, decision}));
      await bounded(on_result, attempts.at(-1), 'learning.result-callback-failed');
      if (comparison.outcome === 'KEEP') return finish('candidate-supported');
      if (comparison.reason_codes.some(code => code !== 'fitness.target-not-improved')) return finish('treatment-rejected');
      if (++noGain >= policy.no_gain_limit) return finish('stopped-no-gain');
    }
    return finish('budget-exhausted');
    } catch (error) {
      const reasons = ['learning.callback-timeout', 'learning.experiment-callback-failed', 'learning.result-callback-failed',
        'learning.experiment-binding-invalid', 'learning.experiment-repetition-evidence-invalid',
        'learning.experiment-evidence-reused', 'learning.identical-experiment-retry'];
      const reason = reasons.includes(error?.message) ? error.message : 'learning.experiment-result-invalid';
      return finish('failed', {ok: false, reason, reason_codes: [reason]});
    }
  }});
  return Object.freeze({run: async (progress, policy) => {
    if (!validPolicy(policy)) throw Error('learning.policy-invalid');
    if (!validProgress(progress)) throw Error('learning.progress-not-eligible');
    if (progress.policy_digest !== policy.record_digest) throw Error('learning.policy-progress-mismatch');
    if (providers.length > policy.max_providers) throw Error('learning.research-provider-budget-exceeded');
    return scheduler.runOnce({trigger_id: progress.trigger_id, progress: frozen(progress), policy: frozen(policy)});
  }});
}
