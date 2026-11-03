import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {compileRepositoryRuntimeBundle, loadVerifiedRepositoryRuntimeBundle,
  createCodexAppServerWrapper, REQUEST_CONTEXT_KEY} from '../index.mjs';
import {createManagedPlanContextProvider} from '../src/managed-plan-context.mjs';
import {createManagedLearningSelection} from '../src/managed-learning-selection.mjs';
import {digestValue} from '../src/canonical.mjs';
import {restoreNativeContextMessage, expandPlanRequirementFragment} from '../src/plan-requirement-projection.mjs';
import {restorePackedContextMessage} from '../src/packed-context-message.mjs';
import {verifyCodexModelEntryReceipt} from '../src/model-entry-receipt.mjs';
import {createGatewayEvolutionSignalIntake} from '../../evolution-runtime/src/gateway-signal-intake.mjs';
import {validGatewayEvolutionSignal} from '../../evolution-runtime/src/gateway-signal-record.mjs';
import {materializeRequirementSnapshot} from '../../request-intent-runtime/index.mjs';
import {getRequirementContinuitySnapshots} from '../src/objective-requirements.mjs';
import {verifyReasoningStateLog} from '../../reasoning-state-runtime/index.mjs';

const root = resolve(import.meta.dirname, '..');
const selectionPath = resolve(root, '../dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json');
const initial = 'Define a bounded reasoning epoch.';
const correction = 'do next; not what I meant: use plain language.';
const side = 'Before that, explain routing.';

function evidence() {
  const owner = 'cyberalchemy-definition-owner@local', sourceRef = 'fixture://whole249/supplied-definition';
  const value = {definition_present: true, canonical_source_bound: true, term_unambiguous: true,
    downstream_impact_declared: true, selected_source_drift: false}, digest = digestValue(value);
  return {owner_ref: owner, created_at: '2026-09-03T10:00:00.000Z', as_of: '2026-09-03T10:00:01.000Z',
    observation_sources: [{source_ref: sourceRef, value, digest}],
    observation_candidates: Object.entries(value).map(([field, fieldValue], n) => ({
      schema_version: 'are.observation-candidate/v1', candidate_id: `whole249:${n}`, field, value: fieldValue,
      issuer_ref: owner, source_ref: sourceRef, source_digest: digest,
      validator_ref: 'definition-readiness-structural-validator@1',
      temporal_scope: {observed_at: '2026-09-03T10:00:01.000Z'}, proposed_posture: 'admitted'})),
    challenge_state: {required_lanes: []}};
}

// Explicit offline assessments/evidence only: not interpreter qualification,
// provider requests, a promoted profile or a launched native/model backend.
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'are-whole249-'));
  const workspace = join(dir, 'workspace'), stateDir = join(dir, 'state');
  mkdirSync(workspace, {mode: 0o700}); mkdirSync(stateDir, {mode: 0o700});
  const profile = JSON.parse(readFileSync(join(root, 'profiles/repository-codex-0162-alpha17.candidate.json')));
  profile.semantic_evaluation.enabled = true; profile.intent_compilation.enabled = true; profile.evolution_signals.enabled = true;
  profile.context_projection = {...profile.context_projection, lossless_delivery_projection: true,
    shared_plan_requirement_projection: true, native_context_chunks: true};
  const profilePath = join(dir, 'fixture-profile.json'), bundlePath = join(dir, 'fixture-runtime.json');
  writeFileSync(profilePath, JSON.stringify(profile));
  const compiled = compileRepositoryRuntimeBundle({profile_path: profilePath,
    policy_bundle_path: resolve(root, '../request-decision-router/profiles/cyberalchemy-route-pack-v1.json'),
    repository_root: resolve(root, '../../../../..'), bundle_id: 'explicit-whole249'});
  assert.equal(compiled.ok, true, JSON.stringify(compiled.reason_codes));
  writeFileSync(bundlePath, JSON.stringify(compiled.value));
  const loaded = loadVerifiedRepositoryRuntimeBundle(bundlePath, {runtime_root: stateDir, runtime_subdirectory: '.'});
  assert.equal(loaded.ok, true, JSON.stringify(loaded.reason_codes));
  const selected = JSON.parse(readFileSync(selectionPath));
  const plan = createManagedPlanContextProvider({workspace: resolve(root, '../../../..'), selection_path: selectionPath});
  assert.equal(plan.readiness.obligation_count, 35); assert.equal(plan.readiness.decision_count, 11);
  assert.equal(plan.readiness.source_count, 12);
  const learning = createManagedLearningSelection({mode: 'observe', repository_root: workspace, owner_state_dir: stateDir});
  const log = join(stateDir, 'reasoning.jsonl'), signalLog = join(stateDir, 'signals.jsonl');
  const runtime = {...loaded.value, interaction_learning: learning.configuration,
    reasoning_state: {...loaded.value.reasoning_state, storage_mode: 'append-only-file-fsync', log_path: log, single_writer: true}};
  let wrapper, intake, semanticCalls = 0, supplied = evidence();
  const create = () => {
    intake = createGatewayEvolutionSignalIntake({log_path: signalLog});
    wrapper = createCodexAppServerWrapper({loaded_profile: runtime,
      decision_profile: loaded.decision_profile, definition_catalog: loaded.definition_catalog,
      ontology_snapshot: loaded.ontology_snapshot, source_snapshot: loaded.source_snapshot,
      context_source_provider: loaded.context_source_provider, semantic_profile: loaded.semantic_profile,
      plan_context_provider: plan.provider, plan_source_observer: plan.observeSources,
      requirement_seed_provider: input => materializeRequirementSnapshot({consumer_ref: input.state.consumer_ref,
        scope_ref: input.state.scope_ref, objective_id: input.state.active_objective.objective_id,
        objective_state_digest: input.state.state_digest,
        requirements: input.request === side ? ['plain language'] : selected.feature_obligations.map(row => row.summary),
        source_refs: [input.request_ref, 'fixture:whole249-seed']}),
      objective_provider: input => input.request === correction ? {transition: 'refine', objective: {description: initial},
        requirement_delta: {retained: input.requirement_snapshot.requirements, added: ['plain language'], removed: []},
        evidence_span: {start: 0, end: input.request.length}}
        : input.request === side ? {transition: 'interrupt', objective: {description: side},
        evidence_span: {start: 0, end: input.request.length}}
        : [correction, 'do next', 'Resume previous task'].includes(input.request) ? {transition: 'continue',
          ...(input.requirement_snapshot ? {requirement_delta: {retained: input.requirement_snapshot.requirements, added: [], removed: []}} : {}),
          referent_objective_id: input.request === 'Resume previous task'
            ? input.state.suspended_objectives.find(row => row.description === initial).objective_id
            : input.state.active_objective.objective_id, evidence_span: {start: 0, end: input.request.length}} : null,
      expected_interaction_learning_mode: 'observe', interaction_input_provider: () => ({}),
      intent_provider: input => ({objective: input.objective_hint ?? input.request, target: 'response', disposition: 'act'}),
      correction_provider: () => null,
      semantic_input_provider: () => {semanticCalls++; return supplied;},
      evolution_signal_provider: intake.signal_provider, evolution_signal_factory: intake.signal_factory,
      evolution_signal_sink: intake.signal_sink, interaction_evolution: {feedback_sink: intake.feedback_sink}});
  };
  const close = () => {wrapper?.close(); wrapper = null; intake?.close(); intake = null;};
  t.after(() => {close(); rmSync(dir, {recursive: true, force: true});});
  const records = () => readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse)
    .filter(row => row.record_kind === 'reasoning-state-event');
  const signals = () => readFileSync(signalLog, 'utf8').trim().split('\n').map(JSON.parse)
    .filter(row => row.record_kind === 'reasoning-state-event').map(row => row.value.content);
  const local = async (method, params, id = method) => {
    const response = (await wrapper.processClientMessage({jsonrpc: '2.0', id, method, params})).to_client[0];
    return response.result ?? response.error?.data;
  };
  const start = async (id, text, kind = 'define') => {
    const action = await wrapper.processClientMessage({jsonrpc: '2.0', id, method: 'turn/start', params: {
      threadId: 'whole249', input: [{type: 'text', text}], approvalPolicy: 'on-request', sandboxPolicy: {type: 'readOnly'},
      additionalContext: {[REQUEST_CONTEXT_KEY]: {kind: 'application', value: JSON.stringify({
        schema_version: 'are.request-context-hint/v1', raw_request: text, objective_kind: kind})}}}});
    assert.equal(action.to_server.length, 1, JSON.stringify(action.to_client));
    assert.equal(verifyCodexModelEntryReceipt(action.model_entry_receipts[0], {forwarded_message: action.to_server[0]}), true);
    const state = records().filter(row => row.value.event_kind === 'semantic-turn-state-prepared').at(-1).value.content.state;
    const native = restoreNativeContextMessage(action.to_server[0]);
    const restored = restorePackedContextMessage(native, state.context_delivery_binding, state.context_envelope, state.plan_context_digest);
    assert.deepEqual(restored.plan.feature_obligations, selected.feature_obligations);
    assert.deepEqual(restored.plan.unresolved_decisions, selected.unresolved_decisions);
    assert.deepEqual(restored.plan.source_refs, selected.source_refs);
    assert.deepEqual(restored.payload.selected_context_items, state.context_envelope.value.included_items);
    assert.ok(state.context_delivery_binding.inline_bytes <= 32768);
    const objective = expandPlanRequirementFragment(JSON.parse(restored.message.params.additionalContext['cyberalchemy.are.objective'].value), restored.plan, 'whole249');
    const intent = JSON.parse(restored.message.params.additionalContext['cyberalchemy.are.request-intent'].value);
    await wrapper.processServerMessage({jsonrpc: '2.0', id, result: {turn: {id: 'turn:' + id}}});
    return {action, state, native, restored, objective, intent};
  };
  const complete = id => wrapper.processServerMessage({jsonrpc: '2.0', method: 'turn/completed', params: {
    threadId: 'whole249', turn: {id: 'turn:' + id, status: 'completed', items: [{type: 'agentMessage', text: 'plain supplied fixture answer'}]}}});
  create();
  return {start, complete, local, records, signals, selected, runtime,
    restart: () => {close(); create();}, setEvidence: value => {supplied = value;},
    get wrapper() {return wrapper;}, get intake() {return intake;}, get semanticCalls() {return semanticCalls;}};
}

test('actual packed whole35 correction and side question restore intent and suspended requirements across fsync restart', async t => {
  const h = fixture(t);
  const first = await h.start(1, initial); await h.complete(1);
  const corrected = await h.start(2, correction);
  assert.equal(corrected.intent.reflection.correction_kind, 'misinterpretation');
  assert.equal(corrected.intent.intent_contract.predecessor_contract_digest, first.intent.intent_contract.intent_contract_digest);
  assert.deepEqual(corrected.objective.requirement_snapshot.requirements,
    [...first.objective.requirement_snapshot.requirements, 'plain language'].sort());
  assert.equal(corrected.objective.active_objective.objective_id, first.objective.active_objective.objective_id);
  assert.throws(() => restorePackedContextMessage(corrected.native, first.state.context_delivery_binding,
    first.state.context_envelope, first.state.plan_context_digest));
  await h.complete(2);
  const question = await h.start(3, side, 'understand');
  assert.equal(question.objective.transition, 'interrupt');
  assert.deepEqual(question.objective.requirement_snapshot.requirements, ['plain language']);
  const continuity = h.records().filter(row => row.value.event_kind === 'objective-transition-resolved').at(-1).value.content.requirement_continuity;
  const original = getRequirementContinuitySnapshots(continuity).find(row => row.objective_id === first.objective.active_objective.objective_id);
  assert.deepEqual(original.requirements, corrected.objective.requirement_snapshot.requirements);
  h.restart(); await h.complete(3);
  const resumed = await h.start(4, 'Resume previous task');
  assert.equal(resumed.objective.transition, 'continue');
  assert.equal(resumed.objective.active_objective.objective_id, first.objective.active_objective.objective_id);
  assert.deepEqual(resumed.objective.requirement_snapshot.requirements, corrected.objective.requirement_snapshot.requirements);
  await h.complete(4);
  // The routing side-question is understand, not a definition evaluation.
  assert.equal(h.semanticCalls, 3); assert.equal(h.intake.inspect().record_count, 0);
  assert.equal(verifyReasoningStateLog(h.runtime.reasoning_state.log_path,
    {expected_ledger_id: h.runtime.reasoning_state.ledger_id}).ok, true);
  console.log(JSON.stringify({journey: 'whole35-correction-side-resume', charged_bytes: [first, corrected, question, resumed]
    .map(row => row.state.context_delivery_binding.inline_bytes), retained_obligations: 35, decisions: 11, sources: 12, actual_model_calls: 0}));
});

test('actual packed whole35 Observe feedback and supplied-evidence failure reach owner-verified Evolution candidates without application', async t => {
  const h = fixture(t);
  await h.start(1, initial); await h.complete(1);
  const note = {threadId: 'whole249', feedbackId: 'observed-note', text: 'Use plain language'};
  const pending = await h.local('cyberalchemy/learning/submitFeedback', note);
  assert.equal(pending.disposition, 'pending'); assert.equal(h.intake.inspect().record_count, 1);
  const applied = await h.local('cyberalchemy/learning/applyPendingFeedback', {...note,
    episodeRef: 'learning:["whole249",1]', quote: note.text, instruction: note.text});
  assert.equal(applied.ok, false); assert.ok(applied.reason_codes.includes('learning.feedback-policy-not-applying'));
  assert.equal(h.intake.inspect().record_count, 1);
  const dismissed = await h.local('cyberalchemy/learning/dismissPendingFeedback', note);
  assert.equal(dismissed.disposition, 'dismissed'); assert.equal(h.intake.inspect().record_count, 2);
  const edited = {...note, feedbackId: 'observed-edit', text: 'An obsolete supplied note'};
  await h.local('cyberalchemy/learning/submitFeedback', edited);
  const retirement = {thread_id: edited.threadId, feedback_id: edited.feedbackId, text_digest: digestValue(edited.text),
    source_digest: digestValue('fixture:committed-native-edit249'), disposition: 'retracted'};
  assert.equal(typeof h.wrapper.retireLearningFeedback, 'function');
  assert.equal(h.wrapper.retireLearningFeedback({...retirement, thread_id: 'other'}).ok, false);
  assert.equal(h.wrapper.retireLearningFeedback({...retirement, text_digest: '0'.repeat(64)}).ok, false);
  assert.equal(h.intake.inspect().record_count, 3, 'Rejected retirement has no Evolution effect.');
  assert.equal(h.wrapper.retireLearningFeedback(retirement).disposition, 'retracted');
  assert.equal(h.intake.inspect().record_count, 4);
  const expectedSignals = h.signals(); assert.equal(expectedSignals.every(validGatewayEvolutionSignal), true);
  h.restart(); assert.equal(h.intake.inspect().record_count, 4);
  assert.equal(h.wrapper.retireLearningFeedback(retirement).replayed, true);
  assert.equal(h.wrapper.retireLearningFeedback({...retirement, source_digest: '0'.repeat(64)}).ok, false);
  assert.equal(h.intake.inspect().record_count, 4);
  const follow = await h.start(2, 'do next');
  const learning = JSON.parse(follow.restored.message.params.additionalContext['cyberalchemy.are.interaction-learning'].value);
  assert.deepEqual(learning.items, [], 'Observe records feedback but never injects/apply lessons.');
  h.setEvidence({...evidence(), runtime_journal: []});
  const failed = await h.complete(2);
  assert.equal(failed.to_client.find(row => row.method === 'cyberalchemy/semantic').params.disposition, 'block');
  assert.ok(failed.to_client.find(row => row.method === 'cyberalchemy/semantic').params.reason_codes
    .includes('semantic.runtime-journal-provider-injection-forbidden'));
  assert.equal(h.intake.inspect().record_count, 5);
  const signals = h.signals(); assert.equal(signals.every(validGatewayEvolutionSignal), true);
  assert.equal(signals.at(-1).kind, 'semantic-evaluation-blocked');
  assert.ok(signals.at(-1).provenance_refs.includes('context-envelope:' + follow.state.context_envelope_digest));
  await h.complete(2); assert.equal(h.intake.inspect().record_count, 5); assert.equal(h.semanticCalls, 2);
  h.restart(); assert.deepEqual(h.signals(), signals); assert.equal(h.intake.inspect().record_count, 5);
  const status = await h.local('cyberalchemy/learning/status', {});
  assert.equal(status.mode, 'observe'); assert.equal(status.lesson_application_enabled, false);
  assert.equal(h.wrapper.inspectLearningState().lesson_count, 0);
  console.log(JSON.stringify({journey: 'whole35-observe-feedback-evolution', candidate_records: 5,
    lesson_application: false, research_calls: 0, actual_model_calls: 0, qualification: 'unqualified'}));
});
