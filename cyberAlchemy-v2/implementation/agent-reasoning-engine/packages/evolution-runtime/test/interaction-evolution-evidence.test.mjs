import assert from 'node:assert/strict';
import test from 'node:test';
import {materializeLearningPolicy, verifyLearningRecord} from '../../request-intent-runtime/src/learning-loop.mjs';
import {sealed, digest} from '../../request-intent-runtime/src/canonical.mjs';
import {verifyEvolutionRecord} from '../index.mjs';
import {createInteractionEvolutionAdapter, projectInteractionLearningToHypothesis} from '../src/interaction-learning.mjs';

const binding = {path: 'private/construction-fixture.mjs', sha256: 'a'.repeat(64)};
const policy = materializeLearningPolicy({mode: 'apply-scoped'});
function progress(overrides = {}) {
  return sealed('are.interaction-learning-progress/v1', {participant_ref: 'fixture:participant', product_ref: 'fixture:product',
    cohort_refs: ['episode:1', 'episode:2', 'episode:3'], evaluated_count: 3, inconclusive_count: 0, supported_count: 0,
    failure_refs: ['episode:1', 'episode:2', 'episode:3'], metric: 'episode_success_rate',
    evaluator_id: 'are.literal-output-checks/v1', baseline_ref: 'V0', policy_digest: policy.record_digest,
    trigger_id: `interaction-target:${digest(['fixture:participant', 'fixture:product', 'attributed-interaction-failure'])}`,
    disposition: 'research-required', ...overrides}, 'record_digest');
}
const measured = ({experiment, attempt}, overrides = {}) => ({experiment_ref: experiment.record_id,
  variant_ref: `variant:${attempt}`, manifest_ref: 'fixture:frozen48', environment_ref: 'fixture:node',
  baseline_metrics: {episode_success_rate: 0.5, scope_safety: 1, latency_ms: 100},
  candidate_metrics: {episode_success_rate: 0.6, scope_safety: 1, latency_ms: 100},
  safety_passed: true, determinism_passed: true, holdout_passed: true,
  run_refs: [`fixture:${attempt}:a`, `fixture:${attempt}:b`], ...overrides});
function adapter(options = {}) {
  const counts = {search: 0, experiment: 0, result: 0};
  const instance = createInteractionEvolutionAdapter({implementation_binding: binding,
    research_providers: [{id: 'local-fixture', search: async () => {counts.search++; return [];}}],
    run_experiment: async input => {counts.experiment++; return measured(input);},
    on_result: () => {counts.result++;}, ...options});
  return {instance, counts};
}

test('comparison observation binds its real record digest and the exact issued experiment', async () => {
  const {instance, counts} = adapter();
  const run = await instance.run(progress(), policy);
  assert.equal(run.result.disposition, 'candidate-supported');
  const attempt = run.result.attempts[0];
  assert.equal(attempt.observation.source_result_ref, attempt.comparison.record_id);
  assert.equal(attempt.observation.source_result_digest, attempt.comparison.record_digest);
  assert.ok(attempt.observation.evidence_refs.includes(attempt.experiment.record_id));
  assert.equal(attempt.experiment.required_repetitions, 2);
  assert.equal(run.result.records.every(row => verifyEvolutionRecord(row).ok), true);
  assert.ok(Object.isFrozen(run.result) && Object.isFrozen(run.result.attempts));
  assert.deepEqual(counts, {search: 1, experiment: 1, result: 1});
  assert.equal((await instance.run(progress(), policy)).disposition, 'replayed');
  assert.deepEqual(counts, {search: 1, experiment: 1, result: 1});
});

for (const [name, change] of [
  ['unknown progress field', {private_text: 'must not reach providers'}],
  ['wrong metric', {metric: 'other'}], ['wrong evaluator', {evaluator_id: 'invented'}],
  ['cross-policy identity', {policy_digest: 'f'.repeat(64)}],
  ['wrong trigger identity', {trigger_id: 'other-trigger'}],
  ['count mismatch', {evaluated_count: 4}], ['failure outside cohort', {failure_refs: ['other:episode']}],
  ['duplicate failures', {failure_refs: ['episode:1', 'episode:1', 'episode:2']}],
  ['unsupported baseline', {baseline_ref: 'other'}],
]) test(`preflight refuses ${name} before any callback`, async () => {
  const {instance, counts} = adapter();
  await assert.rejects(instance.run(progress(change), policy), /learning\.(progress|policy)/);
  assert.deepEqual(counts, {search: 0, experiment: 0, result: 0});
});

test('projection refuses a sealed but structurally incomplete progress record', () => {
  const input = sealed('are.interaction-learning-progress/v1', {disposition: 'research-required'}, 'record_digest');
  assert.throws(() => projectInteractionLearningToHypothesis(input, binding), /learning.progress/);
});

test('off or rematerialized policy mismatch is refused without executing research', async () => {
  const {record_digest, ...material} = policy;
  const forged = sealed('are.interaction-learning-policy/v1', {...material, max_attempts: 100}, 'record_digest');
  assert.equal(verifyLearningRecord(forged, 'interaction-learning-policy'), true);
  for (const selected of [materializeLearningPolicy({mode: 'off'}),
    forged]) {
    const {instance, counts} = adapter();
    await assert.rejects(instance.run(progress({policy_digest: selected.record_digest}), selected), /learning.policy/);
    assert.deepEqual(counts, {search: 0, experiment: 0, result: 0});
  }
});

for (const [name, overrides, reason] of [
  ['missing experiment', {experiment_ref: undefined}, 'learning.experiment-binding-invalid'],
  ['crossed experiment', {experiment_ref: 'experiment:other'}, 'learning.experiment-binding-invalid'],
  ['no runs', {run_refs: []}, 'learning.experiment-repetition-evidence-invalid'],
  ['one run', {run_refs: ['fixture:one']}, 'learning.experiment-repetition-evidence-invalid'],
  ['duplicate runs', {run_refs: ['fixture:one', ' fixture:one ']}, 'learning.experiment-repetition-evidence-invalid'],
  ['non-string run', {run_refs: ['fixture:one', 4]}, 'learning.experiment-repetition-evidence-invalid'],
  ['foreign private field', {private_prompt: 'NEVER_RETAIN_THIS'}, 'learning.experiment-result-invalid'],
  ['foreign authority', {authority_effect: 'granted'}, 'learning.experiment-result-invalid'],
  ['contradictory baseline', {baseline_ref: 'OTHER_BASELINE'}, 'learning.experiment-binding-invalid'],
  ['contradictory treatment', {treatment_ref: 'OTHER_TREATMENT'}, 'learning.experiment-binding-invalid'],
  ['impossible success rate', {candidate_metrics: {episode_success_rate: 2, scope_safety: 1, latency_ms: 100}}, 'learning.experiment-result-invalid'],
]) test(`invalid measurement ${name} is terminal, retained and never supported or re-executed`, async () => {
  let calls = 0;
  const {instance} = adapter({run_experiment: async input => {calls++; return measured(input, overrides);}});
  const run = await instance.run(progress(), policy);
  assert.equal(run.result.disposition, 'failed'); assert.equal(run.result.reason, reason);
  assert.equal(run.result.ok, false); assert.equal(run.result.attempts.length, 0);
  assert.equal(run.result.records.some(row => row.schema_version === 'are.research-experiment/v1'), true);
  assert.equal(run.result.records.some(row => row.outcome === 'KEEP'), false);
  assert.doesNotMatch(JSON.stringify(run), /NEVER_RETAIN_THIS/);
  assert.equal((await instance.run(progress(), policy)).disposition, 'replayed'); assert.equal(calls, 1);
});

test('reusing old run references in a new variant is not a distinct experiment', async () => {
  let calls = 0;
  const {instance} = adapter({run_experiment: async input => {calls++;
    return measured(input, {run_refs: ['fixture:old-a', 'fixture:old-b'],
      candidate_metrics: {episode_success_rate: 0.5, scope_safety: 1, latency_ms: 100}});}});
  const run = await instance.run(progress(), policy);
  assert.equal(run.result.disposition, 'failed'); assert.equal(run.result.reason, 'learning.experiment-evidence-reused');
  assert.equal(run.result.attempts.length, 1); assert.equal(run.result.attempts[0].comparison.outcome, 'REJECT');
  assert.equal((await instance.run(progress(), policy)).disposition, 'replayed'); assert.equal(calls, 2);
});

test('asynchronous result observer remains bounded and cannot leave a supported/retryable result', async () => {
  let calls = 0, aborted = false;
  const {instance} = adapter({callback_timeout_ms: 15, on_result: ({signal}) => {calls++;
    signal?.addEventListener('abort', () => {aborted = true;}); return new Promise(() => {});}});
  const run = await instance.run(progress(), policy);
  assert.equal(run.result.disposition, 'failed'); assert.equal(run.result.reason, 'learning.callback-timeout');
  assert.equal(run.result.attempts.length, 1); assert.equal(aborted, true);
  assert.equal((await instance.run(progress(), policy)).disposition, 'replayed'); assert.equal(calls, 1);
});

test('callback exception is content-free and cached after an attempted experiment', async () => {
  let calls = 0;
  const {instance} = adapter({run_experiment: () => {calls++; throw Error('PRIVATE_PATH_AND_PROMPT');}});
  const run = await instance.run(progress(), policy);
  assert.equal(run.result.disposition, 'failed'); assert.equal(run.result.reason, 'learning.experiment-callback-failed');
  assert.doesNotMatch(JSON.stringify(run), /PRIVATE_PATH_AND_PROMPT/);
  assert.equal((await instance.run(progress(), policy)).disposition, 'replayed'); assert.equal(calls, 1);
});

test('validated mutable caller inputs are snapshotted before asynchronous callbacks', async () => {
  const input = JSON.parse(JSON.stringify(progress())), selected = JSON.parse(JSON.stringify(policy));
  const {instance} = adapter();
  const pending = instance.run(input, selected);
  selected.max_attempts = 0; input.metric = 'mutated-after-validation';
  const run = await pending;
  assert.equal(run.result.disposition, 'candidate-supported');
  assert.equal(run.result.attempts[0].comparison.fitness.target_metric, 'episode_success_rate');
});

test('timeout prevents redispatch but cannot prove an uncooperative callback stopped', async () => {
  let calls = 0, late = false, finishLate;
  const completedLate = new Promise(done => {finishLate = done;});
  const {instance} = adapter({callback_timeout_ms: 10, run_experiment: async input => {
    calls++; await new Promise(done => setTimeout(done, 40));
    late = true; finishLate(); return measured(input);
  }});
  const run = await instance.run(progress(), policy);
  assert.equal(run.result.disposition, 'failed'); assert.equal(run.result.reason, 'learning.callback-timeout');
  assert.equal((await instance.run(progress(), policy)).disposition, 'replayed'); assert.equal(calls, 1);
  await completedLate; assert.equal(late, true);
  assert.equal(run.result.attempts.length, 0, 'Late result is never adopted after the timeout.');
});

test('provider identity and budget checks happen before searching', async () => {
  assert.throws(() => adapter({research_providers: [{id: 'duplicate', search() {}}, {id: 'duplicate', search() {}}]}), /provider-invalid/);
  let calls = 0;
  const {instance} = adapter({research_providers: [1, 2, 3].map(i => ({id: `fixture:${i}`, search: () => {calls++; return [];}}))});
  await assert.rejects(instance.run(progress(), policy), /provider-budget-exceeded/); assert.equal(calls, 0);
});

test('result observer rejection retains evidence without leaking its error or redispatching', async () => {
  let calls = 0;
  const {instance} = adapter({on_result: async () => {calls++; throw Error('PRIVATE_OBSERVER_ERROR');}});
  const run = await instance.run(progress(), policy);
  assert.equal(run.result.disposition, 'failed'); assert.equal(run.result.reason, 'learning.result-callback-failed');
  assert.equal(run.result.attempts.length, 1); assert.doesNotMatch(JSON.stringify(run), /PRIVATE_OBSERVER_ERROR/);
  assert.equal((await instance.run(progress(), policy)).disposition, 'replayed'); assert.equal(calls, 1);
});

test('a callable decorated with measurement fields is not an experiment result record', async () => {
  const {instance} = adapter({run_experiment: input => Object.assign(() => {}, measured(input))});
  const run = await instance.run(progress(), policy);
  assert.equal(run.result.disposition, 'failed');
  assert.equal(run.result.reason, 'learning.experiment-result-invalid');
  assert.equal(run.result.attempts.length, 0);
});

test('whitespace does not turn the same variant into a distinct retry', async () => {
  const {instance} = adapter({run_experiment: input => measured(input, {variant_ref: input.attempt === 1 ? 'variant:one' : ' variant:one ',
    candidate_metrics: {episode_success_rate: 0.5, scope_safety: 1, latency_ms: 100}})});
  const run = await instance.run(progress(), policy);
  assert.equal(run.result.disposition, 'failed');
  assert.equal(run.result.reason, 'learning.identical-experiment-retry');
  assert.equal(run.result.attempts.length, 1);
});

test('private nested measurement fields cannot be retained as comparison evidence', async () => {
  const {instance} = adapter({run_experiment: input => measured(input, {
    candidate_metrics: {episode_success_rate: 0.6, scope_safety: 1, latency_ms: 100, private_prompt: 'PRIVATE_NESTED_CONTENT'}})});
  const run = await instance.run(progress(), policy);
  assert.equal(run.result.disposition, 'failed');
  assert.equal(run.result.reason, 'learning.experiment-result-invalid');
  assert.doesNotMatch(JSON.stringify(run), /PRIVATE_NESTED_CONTENT/);
});
