import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {createCodexAppServerWrapper, createReasoningStateLedger, loadRepositoryProfile} from '../../codex-app-server-wrapper/index.mjs';
import {createInteractionLearningLifecycle} from '../../codex-app-server-wrapper/src/interaction-learning-lifecycle.mjs';
import {recoverReasoningStateLedger, verifyReasoningStateLog} from '../../reasoning-state-runtime/index.mjs';
import {digestValue} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {createGatewayEvolutionSignalIntake} from '../src/gateway-signal-intake.mjs';
import {observeGatewayEvolutionSignals} from '../src/gateway-signal-observer.mjs';
import {createImprovementSignal} from '../index.mjs';
import {validGatewayCompletionSignal, validGatewayFeedbackSignal, validLearningFeedbackReceipt} from '../src/gateway-signal-record.mjs';
import {materializeIntentContract} from '../../request-intent-runtime/index.mjs';

const configuration = {enabled: true, participant_ref: 'private:user', product_ref: 'private:product', policy: {mode: 'observe'}};
const note = {thread_id: 'private:thread', feedback_id: 'private:note', text: 'private feedback: keep the complete objective'};

function fixture({sink, maximum_log_bytes} = {}) {
  const directory = mkdtempSync(resolve(tmpdir(), 'are-feedback-inbox-'));
  const sourcePath = resolve(directory, 'source.jsonl'), logPath = resolve(directory, 'inbox.jsonl');
  let ledger, intake, life;
  function open() {
    ledger = recoverReasoningStateLedger({path: sourcePath, ledger_id: 'feedback-owner-test'}).ledger;
    intake = createGatewayEvolutionSignalIntake({log_path: logPath, maximum_log_bytes});
    life = createInteractionLearningLifecycle({ledger, configuration, input_provider: () => ({}),
      evolution: {feedback_sink: sink ? receipt => sink(receipt, intake) : receipt => intake.feedback_sink(receipt)}});
    life.reconcileEvolutionFeedback();
  }
  try { open(); } catch (error) {ledger?.close(); intake?.close(); rmSync(directory, {recursive: true, force: true}); throw error;}
  return {directory, sourcePath, logPath, get ledger() {return ledger;}, get intake() {return intake;}, get life() {return life;},
    restart() {ledger.close(); intake.close(); open();},
    close() {ledger.close(); intake.close(); rmSync(directory, {recursive: true, force: true});}};
}

test('Observe feedback reaches the checkpointed Evolution inbox without a lesson, verdict or cycle', async () => {
  const f = fixture();
  try {
    assert.equal(f.life.submitFeedback(note).disposition, 'pending');
    assert.equal(f.intake.inspect().record_count, 1);
    const beforeRead = readFileSync(f.logPath);
    const observed = observeGatewayEvolutionSignals({log_path: f.logPath});
    assert.deepEqual(readFileSync(f.logPath), beforeRead);
    assert.equal(observed.evidence_status, 'verified');
    assert.equal(observed.candidates[0].kind, 'interaction-feedback-pending');
    const events = verifyReasoningStateLog(f.logPath).value.records.filter(row => row.record_kind === 'reasoning-state-event');
    const signal = events[0].value.content;
    assert.equal(signal.expected_value, null); assert.equal(signal.confidence, null);
    assert.equal(signal.metric, 'feedback_transition_count');
    assert.match(signal.source_result_ref, /^learning-feedback-event:[a-f0-9]{64}$/);
    assert.equal(signal.provenance_refs.length, 5);
    assert.doesNotMatch(readFileSync(f.logPath, 'utf8'), /private|complete objective|learning:\[|attributed-failure|evolution-cycle/);
    const state = f.life.inspect({detail: true});
    assert.equal(Object.keys(state.lessons).length, 0); assert.equal(state.applications.length, 0);
    assert.equal(Object.keys(state.evolution).length, 0);
    assert.equal((await f.life.runEvolution()).disposition, 'observe');
  } finally {f.close();}
});

test('owner and inbox restart deduplicate; dismissal and retraction retain distinct source transitions', () => {
  const f = fixture();
  try {
    f.life.submitFeedback(note);
    const source = readFileSync(f.sourcePath), inbox = readFileSync(f.logPath);
    f.restart();
    assert.deepEqual(readFileSync(f.sourcePath), source); assert.deepEqual(readFileSync(f.logPath), inbox);
    assert.equal(f.life.submitFeedback(note).replayed, true); assert.equal(f.intake.inspect().record_count, 1);
    assert.equal(f.life.dismissPendingFeedback(note).disposition, 'dismissed');
    const next = {...note, feedback_id: 'private:next'};
    f.life.submitFeedback(next);
    assert.equal(f.life.retirePendingFeedback({thread_id: next.thread_id, feedback_id: next.feedback_id,
      text_digest: digestValue(next.text), source_digest: 'b'.repeat(64), disposition: 'retracted'}).ok, true);
    assert.equal(f.intake.inspect().record_count, 4);
    assert.deepEqual(observeGatewayEvolutionSignals({log_path: f.logPath}).candidates.map(row => row.kind),
      ['interaction-feedback-retracted', 'interaction-feedback-pending', 'interaction-feedback-dismissed', 'interaction-feedback-pending']);
    const final = readFileSync(f.logPath); f.restart(); assert.deepEqual(readFileSync(f.logPath), final);
  } finally {f.close();}
});

test('failed sink does not roll back committed feedback; restart repairs the missing projection only', () => {
  let available = false;
  const f = fixture({sink: (receipt, intake) => available ? intake.feedback_sink(receipt) : {ok: false}});
  try {
    assert.equal(f.life.submitFeedback(note).ok, true);
    assert.equal(f.life.inspect().evolution_feedback.status, 'unavailable');
    assert.equal(f.intake.inspect().record_count, 0);
    const source = readFileSync(f.sourcePath); available = true; f.restart();
    assert.deepEqual(readFileSync(f.sourcePath), source); assert.equal(f.intake.inspect().record_count, 1);
    assert.equal(f.life.inspect().evolution_feedback.status, 'current');
  } finally {f.close();}
});

test('owner feedback exposes independent candidate projection without writes or per-thread totals', () => {
  let available = false, calls = 0;
  const f = fixture({sink: (receipt, intake) => {calls++; return available ? intake.feedback_sink(receipt) : {ok: false};}});
  try {
    f.life.submitFeedback(note);
    const source = readFileSync(f.sourcePath), inbox = readFileSync(f.logPath), beforeCalls = calls;
    const value = f.life.observeFeedback({thread_id: note.thread_id});
    assert.equal(value.status, 'observed'); assert.equal(value.pending_feedback_count, 1);
    assert.deepEqual(value.evolution_projection, {schema_version: 'are.learning-evolution-projection/v1',
      source: 'learning-owner', scope: 'owner-feedback-transitions', status: 'unavailable', projected_count: null,
      reason_codes: ['learning.feedback-evolution-sink-unavailable'], authority_effect: 'none'});
    assert.deepEqual(readFileSync(f.sourcePath), source); assert.deepEqual(readFileSync(f.logPath), inbox);
    assert.equal(calls, beforeCalls, 'Reading a failed projection must not retry its sink.');
    available = true; f.restart();
    const restored = f.life.observeFeedback({thread_id: note.thread_id});
    assert.equal(restored.evolution_projection.status, 'current');
    assert.equal(restored.evolution_projection.projected_count, 1);
    f.life.submitFeedback({...note, thread_id: 'private:other', feedback_id: 'private:other-note'});
    const observed = f.life.observeFeedback({thread_id: note.thread_id});
    assert.equal(observed.pending_feedback_count, 1);
    assert.equal(observed.evolution_projection.projected_count, 2);
    assert.equal(observed.evolution_projection.scope, 'owner-feedback-transitions');
    assert.doesNotMatch(JSON.stringify(observed), /private:|keep the complete objective/);
  } finally {f.close();}
});

test('real wrapper feedback operation joins the optional inbox and remains wrapper-only across restart', async () => {
  const f = fixture(); let wrapper;
  const packageRoot = resolve(import.meta.dirname, '../../codex-app-server-wrapper');
  const loaded = loadRepositoryProfile(resolve(packageRoot, 'profiles/repository-v1.json'), resolve(packageRoot, '../../../../..'));
  assert.equal(loaded.ok, true);
  const path = resolve(f.directory, 'wrapper.jsonl');
  const create = () => createCodexAppServerWrapper({loaded_profile: {...loaded.value,
    interaction_learning: configuration, reasoning_state: {...loaded.value.reasoning_state, ledger_id: 'feedback-wrapper-test',
      storage_mode: 'append-only-file-fsync', log_path: path, single_writer: true}},
    decision_profile: loaded.decision_profile, definition_catalog: loaded.definition_catalog,
    ontology_snapshot: loaded.ontology_snapshot, source_snapshot: loaded.source_snapshot,
    expected_interaction_learning_mode: 'observe', interaction_input_provider: () => ({}),
    interaction_evolution: {feedback_sink: receipt => f.intake.feedback_sink(receipt)}});
  try {
    wrapper = create();
    const message = {jsonrpc: '2.0', id: 'feedback-operation', method: 'cyberalchemy/learning/submitFeedback',
      params: {threadId: note.thread_id, feedbackId: note.feedback_id, text: note.text}};
    const result = await wrapper.processClientMessage(message);
    assert.equal(result.to_server.length, 0); assert.equal(result.to_client[0].result.disposition, 'pending');
    assert.equal(f.intake.inspect().record_count, 1);
    assert.equal(wrapper.inspectLearningState().evolution_feedback.status, 'current');
    const before = readFileSync(f.logPath); wrapper.close(); wrapper = create();
    assert.deepEqual(readFileSync(f.logPath), before);
    assert.equal((await wrapper.processClientMessage(message)).to_client[0].result.replayed, true);
    assert.equal(f.intake.inspect().record_count, 1);
    assert.equal(Object.keys(wrapper.inspectLearningState({detail: true}).lessons).length, 0);
    wrapper.controlLearning({action: 'set-mode', control_id: 'test-mode-change', mode: 'apply-scoped'});
    wrapper.close(); wrapper = null;
    const beforeConflict = readFileSync(f.logPath);
    assert.throws(create, /learning.owner-mode-conflict/);
    assert.deepEqual(readFileSync(f.logPath), beforeConflict);
  } finally {wrapper?.close(); f.close();}
});

test('inbox byte bound keeps committed feedback and reports projection unavailable without truncation', () => {
  const f = fixture({maximum_log_bytes: 16 * 1024});
  try {
    f.life.submitFeedback(note); assert.equal(f.intake.inspect().record_count, 1);
    const before = readFileSync(f.logPath);
    assert.equal(f.life.submitFeedback({...note, feedback_id: 'second-note'}).ok, true);
    assert.equal(f.life.inspect().pending_feedback_count, 2);
    assert.equal(f.life.inspect().evolution_feedback.status, 'unavailable');
    assert.equal(f.intake.inspect().record_count, 1); assert.deepEqual(readFileSync(f.logPath), before);
    assert.equal(observeGatewayEvolutionSignals({log_path: f.logPath}).evidence_status, 'verified');
  } finally {f.close();}
});

test('feedback source checkpoint absence refuses all projection before the sink', () => {
  const f = fixture();
  try {
    f.life.submitFeedback(note);
    const before = readFileSync(f.logPath); let calls = 0;
    const broken = createInteractionLearningLifecycle({ledger: {...f.ledger, checkpoints: () => []}, configuration,
      input_provider: () => ({}), evolution: {feedback_sink: () => {calls++; throw Error('should not run');}}});
    assert.equal(broken.reconcileEvolutionFeedback().status, 'unavailable');
    assert.equal(calls, 0); assert.deepEqual(readFileSync(f.logPath), before);
  } finally {f.close();}
});

test('disabled/off learning and missing opt-in sink perform no candidate write', () => {
  const f = fixture();
  try {
    const before = readFileSync(f.logPath); let calls = 0;
    for (const config of [{enabled: false}, {...configuration, policy: {mode: 'off'}}]) {
      const life = createInteractionLearningLifecycle({ledger: f.ledger, configuration: config,
        input_provider: () => ({}), evolution: {feedback_sink: () => {calls++;}}});
      assert.equal(life.reconcileEvolutionFeedback().status, 'disabled'); assert.equal(life.submitFeedback(note).ok, false);
      const observation = life.observeFeedback({thread_id: note.thread_id});
      assert.equal(observation.evolution_projection.status, 'disabled');
      assert.equal(observation.evolution_projection.projected_count, null);
    }
    assert.equal(calls, 0); assert.deepEqual(readFileSync(f.logPath), before);
    const ordinary = createInteractionLearningLifecycle({ledger: createReasoningStateLedger(), configuration, input_provider: () => ({})});
    ordinary.submitFeedback(note); assert.deepEqual(readFileSync(f.logPath), before);
    assert.equal(ordinary.inspect().pending_feedback_count, 1);
  } finally {f.close();}
});

test('no checkpoint acknowledgement or an asynchronous sink never claims current projection', async () => {
  for (const sink of [() => undefined, () => ({ok: true}),
    () => ({ok: true, disposition: 'checkpointed-candidate', record_id: `improvement-signal:${'a'.repeat(64)}`}),
    () => Promise.reject(Error('private provider error'))]) {
    const f = fixture({sink});
    try {assert.equal(f.life.submitFeedback(note).ok, true);
      assert.equal(f.life.inspect().evolution_feedback.status, 'unavailable'); assert.equal(f.intake.inspect().record_count, 0);
      await new Promise(done => setImmediate(done));
    } finally {f.close();}
  }
});

test('feedback receipt and signal meaning remain closed and distinct from semantic-completion failures', () => {
  let receipt;
  const f = fixture({sink: (input, intake) => {receipt = input; return intake.feedback_sink(input);}});
  try {
    f.life.submitFeedback(note); assert.equal(validLearningFeedbackReceipt(receipt), true);
    const before = readFileSync(f.logPath);
    for (const override of [{private_text: note.text}, {disposition: 'attributed-failure'}, {checkpoint_digest: 'A'.repeat(64)},
      {schema_version: 'other'}, {authority_effect: 'activate'}]) {
      const {receipt_digest, ...material} = {...receipt, ...override};
      const altered = {...material, receipt_digest: digestValue(material)};
      assert.equal(f.intake.feedback_sink(altered).ok, false); assert.deepEqual(readFileSync(f.logPath), before);
    }
    const event = verifyReasoningStateLog(f.logPath).value.records.find(row => row.record_kind === 'reasoning-state-event');
    const signal = event.value.content;
    assert.equal(validGatewayFeedbackSignal(signal), true); assert.equal(validGatewayCompletionSignal(signal), false);
    for (const override of [{expected_value: 0}, {observed_value: 2}, {kind: 'interaction-feedback-attributed-failure'},
      {scope: 'private'}, {metric: 'episode_success_rate'}, {confidence: 1}, {occurred_at: 'private'},
      {source_result_ref: 'private'}, {provenance_refs: signal.provenance_refs.slice(1)},
      {provenance_refs: signal.provenance_refs.map(ref => ref.startsWith('learning-feedback-event:') ? `learning-feedback-event:${'e'.repeat(64)}` : ref)}]) {
      const altered = createImprovementSignal({...signal, ...override});
      assert.equal(validGatewayFeedbackSignal(altered), false); assert.equal(f.intake.signal_sink(altered).ok, false);
      assert.deepEqual(readFileSync(f.logPath), before);
    }
  } finally {f.close();}
});

test('explicit local review and supersession project their own checkpoints; Observe itself never applies', () => {
  const f = fixture();
  try {
    const text = 'private original objective';
    const prepared = f.life.prepare({jsonrpc: '2.0', id: 'episode', method: 'turn/start',
      params: {threadId: note.thread_id, input: [{type: 'text', text}]}});
    const contract = materializeIntentContract({request_ref: prepared.request.request_ref, request_digest: digestValue(text),
      objective: text, target: 'response', disposition: 'act'});
    assert.equal(f.life.dispatch(prepared, digestValue('dispatch'), digestValue('context'), contract).ok, true);
    assert.equal(f.life.bind('episode', note.thread_id, 'native-turn').ok, true);
    assert.equal(f.life.completeObservedTurn({request_ref: prepared.request.request_ref, thread_id: note.thread_id,
      turn_id: 'native-turn', source_digest: digestValue('native-source'), completion_status: 'completed',
      output: 'private answer', evidence_ref: 'fixture:verified-native-slice'}).ok, true);
    f.life.submitFeedback(note); assert.equal(Object.keys(f.life.inspect({detail: true}).lessons).length, 0);
    const review = {...note, episode_ref: prepared.request.request_ref, quote: 'keep the complete objective', instruction: 'keep the complete objective'};
    assert.equal(f.life.applyPendingFeedback(review).ok, false);
    assert.equal(f.life.control({action: 'set-mode', control_id: 'local-test-review', mode: 'apply-scoped'}).ok, true);
    assert.equal(f.life.applyPendingFeedback(review).ok, true);
    assert.equal(observeGatewayEvolutionSignals({log_path: f.logPath}).candidates[0].kind, 'interaction-feedback-applied');
    const other = {...note, feedback_id: 'private:superseded'};
    f.life.submitFeedback(other);
    assert.equal(f.life.retirePendingFeedback({thread_id: other.thread_id, feedback_id: other.feedback_id,
      text_digest: digestValue(other.text), source_digest: 'c'.repeat(64), disposition: 'superseded'}).ok, true);
    assert.equal(observeGatewayEvolutionSignals({log_path: f.logPath}).candidates[0].kind, 'interaction-feedback-superseded');
    assert.equal(f.life.control({action: 'set-mode', control_id: 'local-test-off', mode: 'off'}).ok, true);
    assert.equal(f.life.inspect().evolution_feedback.status, 'disabled');
    assert.doesNotMatch(readFileSync(f.logPath, 'utf8'), /private|complete objective|native-turn/);
    const bytes = readFileSync(f.logPath); f.restart(); assert.deepEqual(readFileSync(f.logPath), bytes);
  } finally {f.close();}
});
