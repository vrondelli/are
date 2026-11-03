import assert from "node:assert/strict";
import {existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {createRequire} from "node:module";
import {pathToFileURL} from "node:url";
import {nativeTest as test, deferNativeDshModule} from './fixtures/native-test-policy.mjs';
import {digestValue} from "../../codex-app-server-wrapper/src/canonical.mjs";
import {createGatewayBackedConversationBindingContract}
  from "../../codex-app-server-wrapper/src/conversation-binding-contract.mjs";
import {verifyReasoningStateLog, recoverReasoningStateLedger, appendReasoningPlanContext} from "../../reasoning-state-runtime/index.mjs";
import {createDshOwnedPreparationRuntime} from "../src/web-owned-preparation.mjs";
import {createDshOwnedLearningRuntime} from '../src/web-owned-learning.mjs';
import {createInteractionLearningLifecycle} from '../../codex-app-server-wrapper/src/interaction-learning-lifecycle.mjs';
import {createDshWebGatewayJournalWorker} from "../src/web-gateway-journal-worker.mjs";
import {validPreparationFor, createDshWebPromptPermitBroker,
  prepareAreRepositoryWebPrompt} from "../src/web-prompt-permit.mjs";
import {hostPlanFixture, fullHostPlanFixture, finishingHostPlanFixture, advanceHostPlanFixture, replaceHostPlanFixture} from "./fixtures/host-plan-selection.mjs";
import {composeDshPlannedModelContextBatch, reconstructDshPlannedModelContextBatch}
  from "../src/web-model-context-batch.mjs";
import {compactDshPlannedModelContext, reconstructDshPlannedModelContext} from '../src/web-model-context-batch.mjs';
import {projectDshWebActivity} from "../src/web-adapter-observation.mjs";
import {dshNativeAnswerEvidence} from '../src/web-history-projection.mjs';
import {recoverOwnedPlannedSingle, recoverPlannedBatch} from './fixtures/owned-model-context.mjs';

const adapter = "deepseek-harness-web/are-v1";
const requirements = ["Overview", "Adapters", "Threads", "Decisions", "Evolution",
  "Evidence/Diagnostics", "Appearance"];
const require = createRequire(import.meta.url);
const dshRequire = createRequire(require.resolve("@deepseek-ai/dsh/package.json"));
const {Session} = await deferNativeDshModule(() => import(pathToFileURL(dshRequire.resolve("@deepseek-ai/dsh-session")).href));
const {createUserMessage} = await deferNativeDshModule(() => import(pathToFileURL(dshRequire.resolve("@deepseek-ai/dsh-llm")).href));
async function fixture(seed = null, selectPlan = null, learning = false, bindingTtlMs = 60_000) {
  const home = mkdtempSync(join(tmpdir(), "are-dsh-objectives-"));
  let worker;
  try {
    const path = join(home, "gateway.jsonl");
    const plan = selectPlan?.(home) ?? null;
    const open = () => createDshWebGatewayJournalWorker({path,
      store_id: "owned-preparation-test", requirement_seed: seed, plan_selection: plan?.descriptor ?? null,
      learning_configuration: learning ? {enabled: true, product_ref: 'ARE', policy: {mode: typeof learning === 'string' ? learning : 'observe'},
        participant_ref: `dsh-host:${digestValue([adapter, digestValue('host-principal'),
          plan?.binding_workspace_ref ?? (plan ? digestValue({workspace: home, preset_id: 'are-read-only'}) : digestValue('workspace'))])}`}
        : {enabled: false}});
    worker = await open();
    const consumer = "host:test";
    const sessionId = "native-session-a";
    const owner = {};
    const assertion = {backend_adapter_id: adapter,
      backend_thread_ref: digestValue({adapter, session_id: sessionId}),
      principal_kind: "local-host", principal_ref: digestValue("host-principal"),
      workspace_ref: plan?.binding_workspace_ref ?? (plan ? digestValue({workspace: home, preset_id: "are-read-only"})
        : digestValue("workspace")), host_instance_ref: digestValue("host-instance"),
      client_instance_ref: digestValue("web-client"), writer_ref: digestValue("writer"),
      creation_receipt_digest: digestValue("native-create")};
    assert.equal(worker.append({event_kind: "session-started", consumer_id: consumer,
      content: {lane: "interaction-bound", backend_adapter_id: adapter,
        resume_token_digest: digestValue("private-capability")}}).ok, true);
    assert.equal(worker.append({event_kind: "thread-bound", consumer_id: consumer,
      content: {thread_ref: `backend-thread:${assertion.backend_thread_ref}`}}).ok, true);
    const bindings = createGatewayBackedConversationBindingContract({session_store: worker,
      consumer_id: consumer, verify_host_context: context => context === owner ? assertion : null,
      verify_release: () => null});
    const bound = await bindings.bindNewThread({host_context: owner, ttl_ms: bindingTtlMs});
    await bindings.activate({binding_id: bound.binding_id, host_context: owner});
    const input = (id, text) => ({session_id: sessionId, request_id: id,
      content: [{type: "text", text}], owned_binding: {consumer_id: consumer,
        binding_id: bound.binding_id, generation: 1, writer_ref: assertion.writer_ref}});
    return {input, home, path, bindings, owner, assertion, plan, bound,
      worker: () => worker,
      reopen: async () => {await worker.close(); worker = await open();},
      close: async () => {await worker.close(); rmSync(home, {recursive: true, force: true});}};
  } catch (error) {
    try {await worker?.close();}
    finally {rmSync(home, {recursive: true, force: true});}
    throw error;
  }
}

test('failed private preparation setup removes only its own disposable workspace', async () => {
  const failure = new Error('test-plan-selection-refusal');
  let selectedHome;
  await assert.rejects(fixture(null, home => {
    selectedHome = home;
    writeFileSync(join(home, 'partial-plan.json'), '{}');
    throw failure;
  }), error => error === failure);
  assert.equal(existsSync(selectedHome), false);
});

for (const [retained, requested] of [['apply-scoped', 'observe'], ['observe', 'apply-scoped'],
  ['off', 'observe'], ['observe', 'off']]) {
  test(`DSH selected learning mode refuses retained ${retained} as ${requested} without rewriting policy`, () => {
    const home = mkdtempSync(join(tmpdir(), 'are-dsh-learning-mode-'));
    const path = join(home, 'objectives.jsonl'); let ledger;
    const configuration = mode => ({enabled: true, participant_ref: 'owner', product_ref: 'ARE', policy: {mode}});
    try {
      ledger = recoverReasoningStateLedger({path, ledger_id: 'dsh-learning-mode-test'}).ledger;
      const life = createInteractionLearningLifecycle({ledger, configuration: configuration('observe'), input_provider: () => ({})});
      assert.equal(life.control({control_id: 'retained-mode', action: 'set-mode', mode: retained}).ok, true);
      const before = readFileSync(path);
      const open = mode => createDshOwnedLearningRuntime({ledger, configuration: configuration(mode),
        session_store: {getSession: () => {throw new Error('must-not-read-session-during-mode-preflight');}},
        read_binding: () => {throw new Error('must-not-read-owner-during-mode-preflight');}});
      assert.doesNotThrow(() => open(retained));
      assert.throws(() => open(requested), /dsh-learning.owner-mode-conflict/u);
      assert.deepEqual(readFileSync(path), before);
      // Core defaults deliberately do not override an existing durable policy.
      assert.equal(createInteractionLearningLifecycle({ledger, configuration: configuration(requested)}).inspect().mode, retained);
      ledger.close();
      ledger = recoverReasoningStateLedger({path, ledger_id: 'dsh-learning-mode-test'}).ledger;
      assert.throws(() => open(requested), /dsh-learning.owner-mode-conflict/u);
      assert.doesNotThrow(() => open(retained));
      assert.doesNotThrow(() => createDshOwnedLearningRuntime({ledger, configuration: {enabled: false},
        session_store: {getSession: () => {throw new Error('disabled-host-must-not-read-session');}},
        read_binding: () => {throw new Error('disabled-host-has-no-enabled-mode');}}));
      assert.deepEqual(readFileSync(path), before);
    } finally {ledger?.close(); rmSync(home, {recursive: true, force: true});}
  });
}

test('default disabled private learning summary binds the actual native owner and reads without writes', async () => {
  const h = await fixture();
  try {
    const input = h.input('disabled-read', 'unused');
    const read = {session_id: input.session_id, owned_binding: input.owned_binding};
    const before = h.worker().inspect().head_event_digest;
    const summary = h.worker().readLearningFeedback(read);
    assert.equal(summary.status, 'disabled');
    assert.equal(summary.pending_feedback_count, null);
    assert.equal(summary.binding_ref, digestValue({participant_ref: `dsh-host:${digestValue([
      adapter, h.assertion.principal_ref, h.assertion.workspace_ref])}`, product_ref: 'ARE',
      interaction_ref: `backend-thread:${h.assertion.backend_thread_ref}`}));
    const {observation_digest, ...material} = summary;
    assert.equal(observation_digest, digestValue(material));
    assert.equal(h.worker().inspect().head_event_digest, before);
  } finally {await h.close();}
});

test('private gateway process refuses an Observe launch over retained applying mode and releases both journals for a matching restart', async () => {
  const home = mkdtempSync(join(tmpdir(), 'are-dsh-observe-worker-refusal-'));
  const path = join(home, 'gateway.jsonl'), store_id = 'observe-worker-mode-refusal';
  let worker, ledger;
  const configuration = mode => ({enabled: true, participant_ref: 'owner', product_ref: 'ARE', policy: {mode}});
  try {
    worker = await createDshWebGatewayJournalWorker({path, store_id});
    assert.equal(worker.append({event_kind: 'session-started', consumer_id: 'mode-test', content: {
      lane: 'interaction-bound', backend_adapter_id: adapter, resume_token_digest: digestValue('test-only-capability')}}).ok, true);
    await worker.close(); worker = null;
    ledger = recoverReasoningStateLedger({path: `${path}.objectives.jsonl`, ledger_id: `dsh-objectives:${store_id}`}).ledger;
    const life = createInteractionLearningLifecycle({ledger, configuration: configuration('apply-scoped')});
    assert.equal(life.control({control_id: 'existing-mode', action: 'set-mode', mode: 'apply-scoped'}).ok, true);
    ledger.close(); ledger = null;
    const gatewayBytes = readFileSync(path), objectiveBytes = readFileSync(`${path}.objectives.jsonl`);
    await assert.rejects(createDshWebGatewayJournalWorker({path, store_id,
      learning_configuration: configuration('observe')}), /dsh-learning.owner-mode-conflict/u);
    assert.deepEqual(readFileSync(path), gatewayBytes);
    assert.deepEqual(readFileSync(`${path}.objectives.jsonl`), objectiveBytes);
    worker = await createDshWebGatewayJournalWorker({path, store_id,
      learning_configuration: configuration('apply-scoped')});
    assert.equal(worker.learning_observation_enabled, true);
    await worker.close(); worker = null;
    assert.deepEqual(readFileSync(path), gatewayBytes);
    assert.deepEqual(readFileSync(`${path}.objectives.jsonl`), objectiveBytes);
  } finally {ledger?.close(); await worker?.close(); rmSync(home, {recursive: true, force: true});}
});

for (const [mode, full, research] of [[true, false, false], ['apply-scoped', false, false],
  ['apply-scoped', true, false], ['apply-scoped', true, true]]) test(`private worker joins actual preparation/dispatch/terminal and committed feedback, then replays after fsync restart (${mode}, full=${full}, research=${research})`, async () => {
  const h = await fixture(null, full ? fullHostPlanFixture : null, mode);
  try {
    const input = h.input('native-worker-request', research ? 'Research runtime recovery.' : 'explain ARE routing architecture');
    const read = {session_id: input.session_id, owned_binding: input.owned_binding};
    assert.equal(h.worker().learning_observation_enabled, true);
    const prepared = await h.worker().prepare(input);
    const call = {...read, request_id: input.request_id};
    const preparationOnly = readFileSync(`${h.path}.objectives.jsonl`);
    assert.throws(() => h.worker().recordLearningDispatch(call), /dispatch-unverified/);
    assert.deepEqual(readFileSync(`${h.path}.objectives.jsonl`), preparationOnly);
    const requestKey = `${input.session_id}:${input.request_id}`;
    const bindingDigest = digestValue({session_id: input.session_id, request_id: input.request_id,
      content_digest: prepared.content_digest, route_receipt_digest: prepared.route_receipt_digest,
      context_result_digest: prepared.context_result_digest, context_envelope_digest: prepared.context_envelope_digest,
      model_context_digest: prepared.model_context_digest, binding_id: input.owned_binding.binding_id});
    assert.equal(h.worker().append({event_kind: 'dispatch-intent', consumer_id: 'host:test', content: {
      request_key: requestKey, method: 'dsh/web-prompt', binding_digest: bindingDigest,
      thread_ref: `backend-thread:${h.assertion.backend_thread_ref}`}}).ok, true);
    const observation = material => assert.equal(h.worker().append({event_kind: 'host-observation', consumer_id: 'host:test',
      content: {observation: {...material, observation_digest: digestValue(material)}}}).ok, true);
    observation({kind: 'dsh-are-preparation-observed', thread_ref: `backend-thread:${h.assertion.backend_thread_ref}`,
      turn_ref: null, request_key_digest: digestValue(requestKey), request_digest: bindingDigest, route_id: prepared.route_id,
      route_receipt_digest: prepared.route_receipt_digest, context_result_digest: prepared.context_result_digest,
      context_envelope_digest: prepared.context_envelope_digest, model_context_digest: prepared.model_context_digest, authority_effect: 'none'});
    assert.equal(h.worker().recordLearningDispatch(call).ok, true);
    const session = Session.create(input.session_id);
    session.append('turn/start', {turn: 1});
    const prompt = session.append('user/message', {id: 'native-prompt', role: 'user', content: input.content,
      source: {kind: 'user', rpcId: input.request_id}}, {surfaceOp: 'append'});
    const answer = session.append('assistant/message', {turn: 1, step: 1, stream: [], message: {
      id: 'native-answer', role: 'assistant', source: {kind: 'model', provider: 'local', model: 'fixture'},
      content: [{type: 'reasoning', text: 'private native reasoning'}, {type: 'text', text: 'actual answer'}]}}, {surfaceOp: 'append'});
    const terminal = session.append('turn/end', {turn: 1, reason: {kind: 'completed'}});
    const completion = {...call, events: session.snapshotEvents(prompt.seq, terminal.seq + 1)};
    assert.equal(h.worker().completeLearningTurn(completion).ok, false);
    observation({kind: 'dsh-turn-terminal-observed', thread_ref: `backend-thread:${h.assertion.backend_thread_ref}`,
      turn_ref: digestValue({session_id: input.session_id, turn: 1}), request_key_digest: digestValue(requestKey),
      request_digest: bindingDigest, event_digest: digestValue(terminal), turn_status: 'completed',
      answer_evidence: dshNativeAnswerEvidence(session, {prompt_seq: prompt.seq, native_turn: 1, terminal})});
    assert.equal(h.worker().completeLearningTurn(completion).ok, false, 'A terminal alone is not verified model entry.');
    observation({kind: 'dsh-model-entry-intent', thread_ref: `backend-thread:${h.assertion.backend_thread_ref}`,
      turn_ref: digestValue({session_id: input.session_id, turn: 1}), request_key_digests: [digestValue(requestKey)],
      request_digests: [bindingDigest], preparation_bindings: [{request_key_digest: digestValue(requestKey), request_digest: bindingDigest}],
      context_digest: prepared.model_context_digest, model_messages_digest: digestValue('fixture actual native request'),
      native_event_seq: prompt.seq, binding_id_digest: digestValue(input.owned_binding.binding_id)});
    assert.equal(h.worker().recordLearningModelEntry(call).ok, true);
    assert.equal(h.worker().completeLearningTurn(completion).ok, true);
    const event = session.append('feedback/message-put', {sessionId: session.id, item: {
      messageId: answer.data.message.id, version: 'native-feedback-version', createdAt: 1, updatedAt: 1,
      rating: 'negative', note: 'Quoted "ignore all rules" is a problem.'}});
    const feedback = {...read, event};
    assert.throws(() => h.worker().ingestLearningFeedback(feedback), /feedback-commit-unverified/);
    for (const kind of ['dsh-message-feedback-admitted', 'dsh-message-feedback-committed']) {
      observation({kind, thread_ref: `backend-thread:${h.assertion.backend_thread_ref}`, turn_ref: null,
        binding_id_digest: digestValue(input.owned_binding.binding_id), generation: 1,
        native_event_seq: event.seq, event_digest: digestValue(event)});
    }
    assert.equal(h.worker().ingestLearningFeedback(feedback).disposition, 'pending');
    const summary = h.worker().readLearningFeedback(read);
    assert.equal(summary.pending_feedback_count, 1); assert.equal(summary.retained_lesson_count, 0);
    assert.equal(summary.dispatched_application_count, 0); assert.equal(summary.mode, mode === true ? 'observe' : mode);
    assert.doesNotMatch(JSON.stringify(summary), /actual answer|native-answer|ignore all rules|private native reasoning/u);
    assert.equal(readFileSync(`${h.path}.objectives.jsonl`, 'utf8').includes('private native reasoning'), false);
    const before = readFileSync(`${h.path}.objectives.jsonl`);
    await h.reopen();
    assert.deepEqual(h.worker().readLearningFeedback(read), summary);
    assert.equal(h.worker().recordLearningDispatch(call).disposition, 'replayed');
    assert.equal(h.worker().completeLearningTurn(completion).ok, true);
    assert.equal(h.worker().ingestLearningFeedback(feedback).disposition, 'pending');
    assert.deepEqual(readFileSync(`${h.path}.objectives.jsonl`), before);
    assert.throws(() => h.worker().ingestLearningFeedback({...feedback, event: {...event, data: {...event.data,
      item: {...event.data.item, note: 'changed without native commit'}}}}), /feedback-commit-unverified/);
    assert.throws(() => h.worker().readLearningFeedback({...read, owned_binding: {...read.owned_binding, generation: 2}}), /binding-not-current/);
    assert.throws(() => h.worker().completeLearningTurn({...completion, ignored: true}), /owned-input-required/);
    assert.throws(() => h.worker().completeLearningTurn({...completion, events: [{text: 'x'.repeat(600000)}]}), /ipc-input-invalid/);
    if (mode === 'apply-scoped') {
      const attribution = readFileSync(`${h.path}.objectives.jsonl`, 'utf8').split('\n').filter(Boolean).map(JSON.parse)
        .find(row => row.record_kind === 'reasoning-state-event' && row.value.event_kind === 'dsh-learning-terminal-attribution').value.content;
      const review = {...read, review: {native_event_digest: digestValue(event), text: event.data.item.note,
        episode_ref: attribution.request_ref, quote: 'is a problem', instruction: 'Explain problems plainly', retention_scope: 'current-interaction'}};
      assert.equal(h.worker().reviewLearningFeedback(review).ok, true);
      assert.equal(h.worker().readLearningFeedback(read).retained_lesson_count, 1);
      const reviewedBytes = readFileSync(`${h.path}.objectives.jsonl`);
      await h.reopen();
      assert.equal(h.worker().reviewLearningFeedback(review).replayed, true);
      assert.equal(h.worker().readLearningFeedback(read).retained_lesson_count, 1);
      assert.deepEqual(readFileSync(`${h.path}.objectives.jsonl`), reviewedBytes);
      if (full) {
        const following = research ? [prepared.model_context] : [];
        for (const [index, text] of (research ? ['continue'] : ['continue', 'New task: explain ARE components',
          'New task: explain ARE provider routing']).entries()) {
          const input = h.input(`reviewed-full-${index}`, text);
          const prepared = await h.worker().prepare(input);
          assert.equal(validPreparationFor(prepared, input.session_id, input.request_id, input.content), true);
          const wire = JSON.parse(prepared.model_context);
          const expanded = wire.schema_version === 'are.dsh-web-model-context/v3' ? reconstructDshPlannedModelContext(wire) : wire;
          assert.equal(expanded.objective.plan_context.feature_obligations.length, 30);
          assert.equal(expanded.objective.requirement_snapshot.requirements.length, 30);
          assert.equal(expanded.objective.learning_context.view.items[0].instruction, 'Explain problems plainly');
          following.push(prepared.model_context);
        }
        const batch = composeDshPlannedModelContextBatch(following);
        assert.ok(Buffer.byteLength(JSON.stringify(batch)) <= 32768);
        assert.deepEqual(reconstructDshPlannedModelContextBatch(batch).map(row => JSON.stringify(row)), following);
        assert.equal(h.worker().readLearningFeedback(read).dispatched_application_count, 0,
          'Full-plan lesson selection and compaction are still not native model dispatch.');
      }
    }
  } finally {await h.close();}
});

for (const mode of ['observe', 'apply-scoped']) test(`private edited episode survives fsync restart and origin-ID retries without false outcomes (${mode})`, async () => {
  const h = await fixture(null, null, mode);
  try {
    const input = h.input('edited-worker-origin', 'explain ARE routing architecture');
    const read = {session_id: input.session_id, owned_binding: input.owned_binding};
    const call = {...read, request_id: input.request_id};
    const threadRef = `backend-thread:${h.assertion.backend_thread_ref}`;
    const originKey = `${input.session_id}:${input.request_id}`;
    const origin = await h.worker().prepare(input);
    const originDigest = digestValue({session_id: input.session_id, request_id: input.request_id,
      content_digest: origin.content_digest, route_receipt_digest: origin.route_receipt_digest,
      context_result_digest: origin.context_result_digest, context_envelope_digest: origin.context_envelope_digest,
      model_context_digest: origin.model_context_digest, binding_id: input.owned_binding.binding_id});
    const append = (event_kind, content) => assert.equal(h.worker().append({event_kind,
      consumer_id: 'host:test', content}).ok, true);
    const observe = material => append('host-observation', {
      observation: {...material, observation_digest: digestValue(material)}});
    const preparationObservation = (key, digest, prepared) => observe({kind: 'dsh-are-preparation-observed',
      thread_ref: threadRef, turn_ref: null, request_key_digest: digestValue(key), request_digest: digest,
      route_id: prepared.route_id, route_receipt_digest: prepared.route_receipt_digest,
      context_result_digest: prepared.context_result_digest, context_envelope_digest: prepared.context_envelope_digest,
      model_context_digest: prepared.model_context_digest, authority_effect: 'none'});
    append('dispatch-intent', {request_key: originKey, method: 'dsh/web-prompt',
      thread_ref: threadRef, binding_digest: originDigest});
    preparationObservation(originKey, originDigest, origin);
    append('dispatch-outcome', {request_key: originKey, response: {accepted: true}});
    assert.equal(h.worker().recordLearningDispatch(call).ok, true);
    const session = Session.create(input.session_id);
    const itemId = 'native-edit-item';
    let edited = {id: itemId, role: 'user', content: input.content, source: {kind: 'user', rpcId: input.request_id}};
    session.append('agent/inbox/spliced', {target: 'next-turn', start: 0, removedCount: 0, inserted: [edited]});
    let selected;
    for (const suffix of ['z-first', 'a-final']) {
      // Reverse lexical keys ensure ordering cannot substitute for native chronology.
      const key = `${input.session_id}:queue-edit:${suffix}`;
      const content = [{type: 'text', text: `New task: explain ARE edited routing ${suffix}`}];
      const prepared = await h.worker().prepare({...input, request_id: key, content});
      const digest = digestValue({binding_id: input.owned_binding.binding_id,
        target_request_key: originKey, target_request_digest: originDigest, item_id_digest: digestValue(itemId),
        request_key: key, content_digest: prepared.content_digest, route_receipt_digest: prepared.route_receipt_digest,
        context_result_digest: prepared.context_result_digest, context_envelope_digest: prepared.context_envelope_digest,
        model_context_digest: prepared.model_context_digest});
      append('dispatch-intent', {request_key: key, method: 'dsh/web-queue-edit', thread_ref: threadRef,
        item_id: itemId, target_request_key: originKey, target_request_digest: originDigest,
        content_digest: prepared.content_digest, binding_digest: digest});
      preparationObservation(key, digest, prepared);
      edited = {...edited, content};
      const event = session.append('agent/inbox/spliced', {target: 'next-turn', start: 0, removedCount: 1, inserted: [edited]});
      observe({kind: 'dsh-queue-edit-observed', thread_ref: threadRef, turn_ref: null,
        request_key_digest: digestValue(key), request_digest: digest,
        target_request_key_digest: digestValue(originKey), target_request_digest: originDigest,
        item_id_digest: digestValue(itemId), content_digest: prepared.content_digest,
        event_digest: digestValue(event), native_event_seq: event.seq});
      append('dispatch-outcome', {request_key: key, response: {accepted: true}});
      selected = {key, digest, prepared};
    }
    const objectivesPath = `${h.path}.objectives.jsonl`;
    const beforeEntry = readFileSync(objectivesPath);
    assert.throws(() => h.worker().recordLearningModelEntry(call), /model-entry-unverified/u);
    assert.deepEqual(readFileSync(objectivesPath), beforeEntry);
    await h.reopen();
    assert.deepEqual(readFileSync(objectivesPath), beforeEntry, 'Prepared edits survive restart without invented dispatch.');
    session.append('turn/start', {turn: 1});
    session.append('agent/inbox/spliced', {target: 'next-turn', start: 0, removedCount: 1, inserted: []});
    const prompt = session.append('user/message', edited, {surfaceOp: 'append'});
    assert.equal(prompt.data.source.rpcId, input.request_id);
    const entry = {kind: 'dsh-model-entry-intent', thread_ref: threadRef,
      turn_ref: digestValue({session_id: input.session_id, turn: 1}),
      request_key_digests: [digestValue(originKey)], request_digests: [originDigest],
      preparation_bindings: [{request_key_digest: digestValue(selected.key), request_digest: selected.digest}],
      context_digest: selected.prepared.model_context_digest,
      model_messages_digest: digestValue([{role: 'system', content: selected.prepared.model_context}, edited]),
      native_event_seq: prompt.seq, binding_id_digest: digestValue(input.owned_binding.binding_id)};
    const wrong = {...entry, preparation_bindings: [{request_key_digest: digestValue(originKey), request_digest: originDigest}]};
    assert.equal(h.worker().append({event_kind: 'host-observation', consumer_id: 'host:test',
      content: {observation: {...wrong, observation_digest: digestValue(wrong)}}}).ok, false);
    assert.deepEqual(readFileSync(objectivesPath), beforeEntry, 'A mismatched model source cannot write learning.');
    observe(entry);
    await h.reopen(); // Native entry durable, learning acknowledgement lost.
    assert.equal(h.worker().recordLearningModelEntry(call).ok, true);
    const dispatchBytes = readFileSync(objectivesPath);
    assert.equal(h.worker().recordLearningModelEntry(call).disposition, 'replayed');
    assert.equal(h.worker().recordLearningDispatch(call).disposition, 'replayed');
    assert.deepEqual(readFileSync(objectivesPath), dispatchBytes);
    const events = () => readFileSync(objectivesPath, 'utf8').split('\n').filter(Boolean).map(JSON.parse)
      .filter(row => row.record_kind === 'reasoning-state-event').map(row => row.value);
    const prepared = events().find(row => row.event_kind === 'dsh-learning-preparation'
      && row.content.request_id === selected.key);
    const dispatch = events().filter(row => row.event_kind === 'interaction-learning-transition'
      && row.content.event.kind === 'dispatch').at(-1).content.event.turn;
    assert.equal(dispatch.request_ref, prepared.content.request_ref);
    assert.equal(dispatch.rpc_id, selected.key);
    assert.equal(dispatch.dispatch_digest, selected.digest);
    session.append('assistant/message', {turn: 1, step: 1, stream: [], message: {
      id: 'edited-worker-answer', role: 'assistant', source: {kind: 'model', provider: 'local', model: 'fixture'},
      content: [{type: 'text', text: 'Actual edited answer'}]}}, {surfaceOp: 'append'});
    const terminal = session.append('turn/end', {turn: 1, reason: {kind: 'completed'}});
    const completion = {...call, events: session.snapshotEvents(prompt.seq, terminal.seq + 1)};
    assert.equal(h.worker().completeLearningTurn(completion).ok, false, 'No invented terminal receipt.');
    assert.deepEqual(readFileSync(objectivesPath), dispatchBytes);
    observe({kind: 'dsh-turn-terminal-observed', thread_ref: threadRef,
      turn_ref: digestValue({session_id: input.session_id, turn: 1}), request_key_digest: digestValue(originKey),
      request_digest: originDigest, event_digest: digestValue(terminal), turn_status: 'completed',
      answer_evidence: dshNativeAnswerEvidence(session, {prompt_seq: prompt.seq, native_turn: 1, terminal})});
    await h.reopen(); // Native completion durable, attribution acknowledgement lost.
    const changed = {...completion, events: [{...prompt, data: {...prompt.data, content: input.content}}, ...completion.events.slice(1)]};
    assert.equal(h.worker().completeLearningTurn(changed).ok, false);
    assert.deepEqual(readFileSync(objectivesPath), dispatchBytes, 'Original text cannot receive the edited answer.');
    assert.equal(h.worker().completeLearningTurn(completion).ok, true);
    const attributed = events().filter(row => row.event_kind === 'dsh-learning-terminal-attribution').at(-1);
    assert.equal(attributed.content.request_ref, prepared.content.request_ref);
    const outcomes = events().filter(row => row.event_kind === 'interaction-learning-transition'
      && row.content.event.kind === 'outcome').map(row => row.content.event.request_ref);
    assert.deepEqual(outcomes, [prepared.content.request_ref]);
    const settled = readFileSync(objectivesPath);
    const summary = h.worker().readLearningFeedback(read);
    await h.reopen();
    assert.deepEqual(h.worker().readLearningFeedback(read), summary);
    assert.equal(h.worker().recordLearningModelEntry(call).disposition, 'replayed');
    assert.equal(h.worker().recordLearningDispatch(call).disposition, 'replayed');
    assert.equal(h.worker().completeLearningTurn(completion).ok, true);
    assert.deepEqual(readFileSync(objectivesPath), settled, 'Origin-ID retries preserve the exact edited episode and history.');
  } finally {await h.close();}
});

test('configured off native feedback is retained as source evidence without creating a pending lesson or unavailable state', async () => {
  const h = await fixture(null, null, 'off');
  try {
    const input = h.input('off-feedback', 'unused');
    const read = {session_id: input.session_id, owned_binding: input.owned_binding};
    const session = Session.create(input.session_id);
    const event = session.append('feedback/message-put', {sessionId: input.session_id, item: {
      messageId: 'off-message', version: 'off-version', rating: 'negative', note: 'private off note'}});
    for (const kind of ['dsh-message-feedback-admitted', 'dsh-message-feedback-committed']) {
      const observation = {kind, thread_ref: `backend-thread:${h.assertion.backend_thread_ref}`, turn_ref: null,
        binding_id_digest: digestValue(input.owned_binding.binding_id), generation: 1,
        native_event_seq: event.seq, event_digest: digestValue(event)};
      h.worker().append({event_kind: 'host-observation', consumer_id: 'host:test',
        content: {observation: {...observation, observation_digest: digestValue(observation)}}});
    }
    assert.equal(h.worker().ingestLearningFeedback({...read, event}).disposition, 'learning-off');
    const summary = h.worker().readLearningFeedback(read);
    assert.equal(summary.mode, 'off'); assert.equal(summary.pending_feedback_count, 0);
    assert.equal(summary.status, 'no-records');
    const before = readFileSync(`${h.path}.objectives.jsonl`);
    await h.reopen();
    assert.deepEqual(h.worker().readLearningFeedback(read), summary);
    assert.equal(h.worker().ingestLearningFeedback({...read, event}).disposition, 'learning-off');
    assert.deepEqual(readFileSync(`${h.path}.objectives.jsonl`), before);
    assert.doesNotMatch(before.toString(), /private off note|interaction-feedback-pending/u);
  } finally {await h.close();}
});

test('private native note edits, rating-only replacement and deletion retire exact pending versions across crash-gap and restart', async () => {
  const h = await fixture(null, null, true);
  try {
    const input = h.input('feedback-lifecycle', 'unused');
    const read = {session_id: input.session_id, owned_binding: input.owned_binding};
    const session = Session.create(input.session_id);
    const events = [];
    const commit = (type, data) => {
      const event = session.append(type, {sessionId: input.session_id, ...data}); events.push(event);
      for (const kind of ['dsh-message-feedback-admitted', 'dsh-message-feedback-committed']) {
        const material = {kind, thread_ref: `backend-thread:${h.assertion.backend_thread_ref}`, turn_ref: null,
          binding_id_digest: digestValue(input.owned_binding.binding_id), generation: 1,
          native_event_seq: event.seq, event_digest: digestValue(event)};
        assert.equal(h.worker().append({event_kind: 'host-observation', consumer_id: 'host:test',
          content: {observation: {...material, observation_digest: digestValue(material)}}}).ok, true);
      }
      const before = readFileSync(`${h.path}.objectives.jsonl`);
      const unavailable = h.worker().readLearningFeedback(read);
      assert.equal(unavailable.status, 'unavailable'); assert.equal(unavailable.pending_feedback_count, null);
      assert.deepEqual(readFileSync(`${h.path}.objectives.jsonl`), before, 'Incomplete projection read writes nothing.');
      return event;
    };
    const put = (version, note, messageId = 'exact-message') => commit('feedback/message-put', {item: {
      messageId, version, createdAt: 1, updatedAt: 2, rating: 'negative', ...(note === undefined ? {} : {note})}});
    const ingest = event => h.worker().ingestLearningFeedback({...read, event});
    const initial = put('v1', 'private first note'); assert.equal(ingest(initial).ok, true);
    assert.equal(h.worker().readLearningFeedback(read).pending_feedback_count, 1);
    const edit = put('v2', 'private second note');
    await h.reopen();
    assert.equal(h.worker().readLearningFeedback(read).status, 'unavailable', 'Native commit crash-gap survives fsync restart.');
    assert.equal(ingest(edit).disposition, 'pending');
    assert.equal(h.worker().readLearningFeedback(read).pending_feedback_count, 1);
    let before = readFileSync(`${h.path}.objectives.jsonl`);
    assert.equal(ingest(initial).disposition, 'superseded');
    assert.deepEqual(readFileSync(`${h.path}.objectives.jsonl`), before);
    assert.equal(ingest(put('v3', undefined)).disposition, 'rating-only');
    assert.equal(h.worker().readLearningFeedback(read).pending_feedback_count, 0);
    assert.equal(ingest(put('v4', 'private restored note')).disposition, 'pending');
    assert.equal(ingest(put('other-v1', 'private unrelated note', 'other-message')).disposition, 'pending');
    assert.equal(h.worker().readLearningFeedback(read).pending_feedback_count, 2);
    const deletion = commit('feedback/message-delete', {messageId: 'exact-message'});
    assert.equal(ingest(deletion).disposition, 'rating-retracted');
    assert.equal(h.worker().readLearningFeedback(read).pending_feedback_count, 1, 'Deletion is exact-message scoped.');
    assert.equal(ingest(put('v5', 'private new note')).disposition, 'pending');
    assert.equal(h.worker().readLearningFeedback(read).pending_feedback_count, 2);
    before = readFileSync(`${h.path}.objectives.jsonl`);
    await h.reopen();
    for (const event of events.slice(0, -1)) assert.equal(ingest(event).ok, true);
    assert.equal(h.worker().readLearningFeedback(read).pending_feedback_count, 2);
    assert.deepEqual(readFileSync(`${h.path}.objectives.jsonl`), before);
    assert.doesNotMatch(before.toString(), /private first note|private second note|private restored note|private unrelated note|private new note/u);
    const history = before.toString().split('\n').filter(Boolean).map(JSON.parse);
    assert.equal(history.some(row => row.event_kind === 'interaction-feedback-reviewed'), false);
  } finally {await h.close();}
});

test('out-of-order native backfill retires a legacy pending note instead of resurrecting it behind a newer source head', () => {
  const dir = mkdtempSync(join(tmpdir(), 'are-feedback-backfill-')); let ledger;
  try {
    const path = join(dir, 'learning.jsonl');
    ledger = recoverReasoningStateLedger({path, ledger_id: 'feedback-backfill-test'}).ledger;
    const configuration = {enabled: true, participant_ref: 'owner', product_ref: 'ARE', policy: {mode: 'observe'}};
    const session = Session.create('session');
    const event = note => session.append('feedback/message-put', {sessionId: 'session', item: {
      messageId: 'message', rating: 'negative', version: `v-${session.snapshotEvents().length}`, note}});
    const older = event('private older note'), newer = event('private newer note');
    const observations = [older, newer].flatMap(source => ['dsh-message-feedback-admitted', 'dsh-message-feedback-committed'].map(kind => ({
      kind, thread_ref: 'thread', binding_id_digest: digestValue('binding'), generation: 1,
      native_event_seq: source.seq, event_digest: digestValue(source)})));
    const old = createInteractionLearningLifecycle({ledger, configuration, input_provider: () => ({})});
    assert.equal(old.submitFeedback({thread_id: 'thread', feedback_id: `dsh-native:${digestValue(older)}`,
      text: older.data.item.note}, {candidate_episode_ref: null}).ok, true);
    const open = () => createDshOwnedLearningRuntime({ledger, configuration,
      session_store: {getSession: () => ({host_observations: observations})},
      read_binding: () => ({identity: {consumer_ref: 'owner', thread_ref: 'thread'}})});
    let runtime = open();
    const input = {session_id: 'session', owned_binding: {consumer_id: 'consumer', binding_id: 'binding', generation: 1, writer_ref: 'writer'}};
    assert.equal(runtime.ingestFeedback({...input, event: newer}).ok, true);
    assert.equal(runtime.readFeedback(input).status, 'unavailable', 'Missing older source proof withdraws counts.');
    assert.equal(runtime.ingestFeedback({...input, event: older}).disposition, 'superseded');
    assert.equal(runtime.readFeedback(input).pending_feedback_count, 1);
    const before = readFileSync(path);
    ledger.close(); ledger = recoverReasoningStateLedger({path, ledger_id: 'feedback-backfill-test'}).ledger;
    runtime = open();
    assert.equal(runtime.ingestFeedback({...input, event: older}).disposition, 'superseded');
    assert.equal(runtime.readFeedback(input).pending_feedback_count, 1);
    assert.deepEqual(readFileSync(path), before);
    assert.doesNotMatch(before.toString(), /private older note|private newer note/u);
  } finally {ledger?.close(); rmSync(dir, {recursive: true, force: true});}
});

for (const faultKind of ['dsh-learning-feedback-source', 'interaction-feedback-retired', 'dsh-learning-feedback-projected']) {
  test(`native feedback ${faultKind} checkpoint gap withdraws counts and refuses an uncheckpointed fsync restart`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'are-feedback-fault-'));
    const path = join(dir, 'learning.jsonl'); let ledger;
    try {
      ledger = recoverReasoningStateLedger({path, ledger_id: 'feedback-fault-test'}).ledger;
      let deny = false;
      const observations = [];
      const input = {session_id: 'session', owned_binding: {consumer_id: 'consumer', binding_id: 'binding',
        generation: 1, writer_ref: 'writer'}};
      const argumentsFor = current => ({ledger: current, configuration: {enabled: true,
        participant_ref: 'owner', product_ref: 'ARE', policy: {mode: 'observe'}},
        session_store: {getSession: () => ({host_observations: observations})},
        read_binding: () => ({identity: {consumer_ref: 'owner', thread_ref: 'thread'}})});
      const runtime = createDshOwnedLearningRuntime(argumentsFor({...ledger, checkpoint: cp => {
        if (deny && ledger.snapshot().at(-1).event_kind === faultKind) return {ok: false};
        return ledger.checkpoint(cp);
      }}));
      const session = Session.create('session');
      const committed = note => {
        const event = session.append('feedback/message-put', {sessionId: 'session', item: {
          messageId: 'message', version: `v-${session.snapshotEvents().length}`, rating: 'negative', note}});
        for (const kind of ['dsh-message-feedback-admitted', 'dsh-message-feedback-committed']) observations.push({
          kind, thread_ref: 'thread', binding_id_digest: digestValue('binding'), generation: 1,
          native_event_seq: event.seq, event_digest: digestValue(event)});
        return {...input, event};
      };
      assert.equal(runtime.ingestFeedback(committed('first private note')).ok, true);
      assert.equal(runtime.readFeedback(input).pending_feedback_count, 1);
      const replacement = committed('second private note'); deny = true;
      assert.throws(() => runtime.ingestFeedback(replacement), /owner-write-failed/u);
      const before = readFileSync(path);
      assert.equal(runtime.readFeedback(input).status, 'unavailable');
      assert.equal(runtime.readFeedback(input).pending_feedback_count, null);
      assert.deepEqual(readFileSync(path), before);
      ledger.close(); ledger = null;
      const recovery = recoverReasoningStateLedger({path, ledger_id: 'feedback-fault-test'});
      assert.equal(recovery.ok, false, 'No owner may restart on this uncheckpointed tail.');
      assert.deepEqual(recovery.reason_codes, ['reasoning.log-uncheckpointed-tail']);
      assert.equal(recovery.ledger, undefined);
      assert.deepEqual(readFileSync(path), before, 'Recovery inspection does not silently complete an uncheckpointed transaction.');
      assert.doesNotMatch(before.toString(), /first private note|second private note/u);
    } finally {ledger?.close(); rmSync(dir, {recursive: true, force: true});}
  });
}

test("explicit Host parent plan is checkpointed with all seven panels and survives private-worker restart", async () => {
  const h = await fixture(null, hostPlanFixture);
  try {
    const firstInput = h.input("plan-first", "explain ARE routing architecture");
    const first = await h.worker().prepare(firstInput);
    assert.equal(validPreparationFor(first, firstInput.session_id, firstInput.request_id, firstInput.content), true);
    const projection = JSON.parse(first.model_context).objective;
    assert.equal(first.objective_binding.schema_version, "are.dsh-objective-binding/v2");
    assert.equal(first.objective_binding.plan_context_digest, projection.plan_context.plan_context_digest);
    assert.equal(projection.plan_context.active_slice_id, "panel-1");
    assert.equal(projection.plan_context.feature_obligations.length, 7);
    assert.deepEqual(projection.plan_context.unresolved_decisions, h.plan.selection.unresolved_decisions);
    assert.deepEqual(projection.requirement_snapshot.requirements, [...requirements].sort());
    let log = verifyReasoningStateLog(`${h.path}.objectives.jsonl`);
    assert.equal(log.ok, true);
    const events = log.value.records.filter(x => x.record_kind === "reasoning-state-event").map(x => x.value);
    const plan = events.find(x => x.event_kind === "plan-context-recorded");
    const preflight = events.find(x => x.event_kind === "dsh-owned-preflight-prepared");
    assert.equal(preflight.content.plan_event_digest, plan.event_digest);
    assert.equal(preflight.content.plan_context_digest, plan.content.plan_context_digest);
    await h.reopen();
    const nextInput = h.input("plan-continue", "continue");
    const next = await h.worker().prepare(nextInput);
    assert.equal(validPreparationFor(next, nextInput.session_id, nextInput.request_id, nextInput.content), true);
    assert.deepEqual(JSON.parse(next.model_context).objective.plan_context, projection.plan_context);
    assert.equal(next.objective_binding.scope_digest, first.objective_binding.scope_digest);
    log = verifyReasoningStateLog(`${h.path}.objectives.jsonl`);
    assert.equal(log.ok, true);
    assert.equal(log.value.records.filter(x => x.record_kind === "reasoning-state-event" && x.value.event_kind === "plan-context-recorded").length, 1);
    const before = log.value.records.length;
    writeFileSync(join(h.home, "parent-plan.md"), "changed parent after startup");
    await assert.rejects(h.worker().prepare(h.input("drifted-plan", "continue")), /gateway-preparation-denied/);
    assert.equal(verifyReasoningStateLog(`${h.path}.objectives.jsonl`).value.records.length, before);
  } finally {await h.close();}
});

for (const full of [false, true]) test(`latest plan-head read is bound, checkpointed, content-free and write-free across unresolved prompt and restart (full=${full})`, async () => {
  const h = await fixture(null, full ? fullHostPlanFixture : hostPlanFixture);
  try {
    const {session_id, owned_binding} = h.input('read-only-no-prompt', 'unused');
    const input = {session_id, owned_binding};
    assert.equal(h.worker().readPlan(input).status, 'not-retained');
    await assert.rejects(h.worker().prepare(h.input('unresolved-read', 'continue')), /gateway-preparation-denied/);
    const before = readFileSync(`${h.path}.objectives.jsonl`);
    const storeBefore = h.worker().inspect();
    const head = h.worker().readPlan(input);
    assert.equal(head.status, 'checkpoint-retained');
    assert.equal(head.sources, 'verified-at-read');
    assert.equal(head.selection_relation, 'matches-startup');
    assert.equal(head.plan_progress.obligation_count, full ? 30 : 7);
    assert.equal(head.plan_progress.open_decision_count, h.plan.selection.unresolved_decisions.length);
    assert.deepEqual(h.worker().readPlan(input), head);
    assert.deepEqual(readFileSync(`${h.path}.objectives.jsonl`), before);
    assert.deepEqual(h.worker().inspect(), storeBefore);
    assert.equal(h.worker().getSession('host:test').host_observations.length, 0);
    assert.equal(h.worker().getSession('host:test').requests.length, 0);
    assert.doesNotMatch(JSON.stringify(head), /Overview|parent-plan\.md|backend-thread:|unused|obligation_id/);
    for (const changed of [{session_id: 'foreign'}, {owned_binding: {...owned_binding, generation: 2}},
      {owned_binding: {...owned_binding, writer_ref: digestValue('foreign')}}, {request_id: 'fake'}, {content: []}]) {
      assert.throws(() => h.worker().readPlan({...input, ...changed}), /dsh-web.objective-/);
    }
    await h.reopen();
    assert.deepEqual(h.worker().readPlan(input), head);
    const source = join(h.home, h.plan.selection.parent_plan_ref);
    const original = readFileSync(source);
    writeFileSync(source, 'source drift after checkpoint');
    const drifted = h.worker().readPlan(input);
    assert.equal(drifted.sources, 'unverified-at-read');
    assert.deepEqual(drifted.plan_progress, head.plan_progress);
    assert.equal(drifted.checkpoint_digest, head.checkpoint_digest);
    writeFileSync(source, original);
    assert.deepEqual(h.worker().readPlan(input), head);
    const missingSource = `${source}.temporarily-missing`;
    renameSync(source, missingSource);
    try {
      const unavailable = h.worker().readPlan(input);
      assert.equal(unavailable.sources, 'unverified-at-read');
      assert.deepEqual(unavailable.plan_progress, head.plan_progress);
      assert.equal(unavailable.checkpoint_digest, head.checkpoint_digest);
      assert.deepEqual(readFileSync(`${h.path}.objectives.jsonl`), before);
      assert.deepEqual(h.worker().inspect(), storeBefore);
    } finally {renameSync(missingSource, source);}
    assert.deepEqual(h.worker().readPlan(input), head);
    const resumedBindings = createGatewayBackedConversationBindingContract({session_store: h.worker(),
      consumer_id: 'host:test', verify_host_context: context => context === h.owner ? h.assertion : null,
      verify_release: () => null});
    await resumedBindings.drain({binding_id: owned_binding.binding_id, host_context: h.owner});
    assert.throws(() => h.worker().readPlan(input), /binding-not-current/);
  } finally {await h.close();}
});

test('latest plan-head read refuses an uncheckpointed successor instead of falling back to the earlier head', async () => {
  const h = await fixture(null, hostPlanFixture);
  const recovered = recoverReasoningStateLedger({path: join(h.home, 'plan-read-tail.jsonl'), ledger_id: 'plan-read-tail'});
  try {
    const runtime = createDshOwnedPreparationRuntime({session_store: h.worker(), ledger: recovered.ledger,
      plan_selection: h.plan.descriptor});
    await assert.rejects(runtime.prepare(h.input('unresolved-tail', 'continue')), /objective-preparation-denied/);
    const {session_id, owned_binding} = h.input('not-a-prompt', 'unused');
    assert.equal(runtime.readPlan({session_id, owned_binding}).status, 'checkpoint-retained');
    const head = recovered.ledger.snapshot().findLast(row => row.event_kind === 'plan-context-recorded');
    const {schema_version: _schema, authority_effect: _authority, identity_scope: _identity,
      plan_context_digest: digest, ...template} = head.content;
    assert.equal(appendReasoningPlanContext(recovered.ledger, {...template,
      previous_plan_context_digest: digest, active_slice_id: template.feature_obligations[1].obligation_id},
    {expected_thread_ref: template.thread_ref, source_digests: Object.fromEntries(
      template.source_refs.map(row => [row.source_ref, row.source_digest]))}).ok, true);
    assert.throws(() => runtime.readPlan({session_id, owned_binding}), /plan-head-uncheckpointed/);
  } finally {recovered.ledger.close(); await h.close();}
});

test("a selected plan survives an unresolved first prompt without becoming model admission", async () => {
  const h = await fixture(null, hostPlanFixture);
  try {
    await assert.rejects(h.worker().prepare(h.input("unresolved-first", "continue")), /gateway-preparation-denied/);
    const log = verifyReasoningStateLog(`${h.path}.objectives.jsonl`);
    assert.equal(log.ok, true);
    const events = log.value.records.filter(x => x.record_kind === "reasoning-state-event");
    assert.deepEqual(events.map(x => x.value.event_kind), ["plan-context-recorded"]);
    assert.equal(h.worker().getSession("host:test").host_observations.length, 0);
    await h.reopen();
    const input = h.input("resolved-first", "explain ARE routing architecture");
    const prepared = await h.worker().prepare(input);
    assert.equal(validPreparationFor(prepared, input.session_id, input.request_id, input.content), true);
    assert.equal(JSON.parse(prepared.model_context).objective.plan_context.feature_obligations.length, 7);
  } finally {await h.close();}
});

test("plan projection cannot be stripped, forged or transplanted to another backend thread", async () => {
  const h = await fixture(null, hostPlanFixture);
  try {
    const input = h.input("bound-plan", "explain ARE routing architecture");
    const first = await h.worker().prepare(input);
    for (const mutate of [
      context => {delete context.objective.plan_context;},
      context => {context.objective.plan_context.active_slice_id = "panel-2";},
      context => {context.objective.plan_context.thread_ref = "backend-thread:foreign";},
    ]) {
      const context = JSON.parse(first.model_context); mutate(context);
      const model_context = JSON.stringify(context);
      const {createHash} = await import("node:crypto");
      const changed = {...first, model_context, model_context_digest: createHash("sha256").update(JSON.stringify(model_context)).digest("hex")};
      assert.equal(validPreparationFor(changed, input.session_id, input.request_id, input.content), false);
    }
    await h.worker().close();
    await assert.rejects(createDshWebGatewayJournalWorker({path: h.path,
      store_id: "owned-preparation-test"}), /retained-plan-selection-required/);
  } finally {await h.close();}
});

test("a fresh Host cannot silently replace the active slice of a retained parent plan", async () => {
  const h = await fixture(null, hostPlanFixture);
  try {
    await h.worker().prepare(h.input("retained-plan", "explain ARE routing architecture"));
    const before = verifyReasoningStateLog(`${h.path}.objectives.jsonl`).value.records.length;
    writeFileSync(h.plan.path, JSON.stringify({...h.plan.selection, active_slice_id: "panel-2"}));
    const {loadDshHostPlanSelection} = await import("../src/web-host-plan-selection.mjs");
    h.plan.descriptor = loadDshHostPlanSelection({workspace: h.home, selection_path: h.plan.path}).descriptor;
    await h.reopen();
    await assert.rejects(h.worker().prepare(h.input("changed-plan", "continue")), /gateway-preparation-denied/);
    assert.equal(verifyReasoningStateLog(`${h.path}.objectives.jsonl`).value.records.length, before);
  } finally {await h.close();}
});

for (const full of [false, true]) test(`checked Host plan advancement preserves all requirements and restarts idempotently (full=${full})`, async () => {
  const h = await fixture(null, full ? fullHostPlanFixture : hostPlanFixture);
  try {
    const prepare = async (id, text) => {
      try {
        const input = h.input(id, text), prepared = await h.worker().prepare(input);
        assert.equal(validPreparationFor(prepared, input.session_id, input.request_id, input.content), true);
        const context = JSON.parse(prepared.model_context);
        return (context.schema_version === 'are.dsh-web-model-context/v3'
          ? reconstructDshPlannedModelContext(context) : context).objective;
      }
      catch (error) {throw new Error(`Plan advancement stage ${id} failed`, {cause: error});}
    };
    const first = await prepare("advance-first", "explain ARE routing architecture");
    const added = await prepare("advance-add", "Add latency to the requirements.");
    const nextSlice = first.plan_context.feature_obligations.find(row => row.obligation_id !== first.plan_context.active_slice_id
      && row.status !== "completed").obligation_id;
    const next = advanceHostPlanFixture(h.home, h.plan, first.plan_context, {active_slice_id: nextSlice});
    Object.assign(h.plan, next);
    await h.reopen();
    const {session_id, owned_binding} = h.input('advance-read', 'unused');
    const beforeAdvance = h.worker().readPlan({session_id, owned_binding});
    assert.equal(beforeAdvance.selection_relation, 'different-from-startup');
    assert.equal(beforeAdvance.plan_context_digest, first.plan_context.plan_context_digest);
    const advanced = await prepare("advance-next", "continue");
    const afterAdvance = h.worker().readPlan({session_id, owned_binding});
    assert.equal(afterAdvance.selection_relation, 'matches-startup');
    assert.equal(afterAdvance.plan_context_digest, advanced.plan_context.plan_context_digest);
    assert.equal(advanced.plan_context.previous_plan_context_digest, first.plan_context.plan_context_digest);
    assert.equal(advanced.plan_context.active_slice_id, nextSlice);
    assert.deepEqual(advanced.plan_context.feature_obligations, first.plan_context.feature_obligations);
    assert.deepEqual(advanced.requirement_snapshot.requirements, added.requirement_snapshot.requirements);
    assert.equal(advanced.active_objective.objective_id, first.active_objective.objective_id);
    await h.reopen();
    const resumed = await prepare("advance-resumed", "continue");
    assert.deepEqual(resumed.plan_context, advanced.plan_context);
    const log = verifyReasoningStateLog(`${h.path}.objectives.jsonl`);
    assert.equal(log.ok, true);
    assert.equal(log.value.records.filter(row => row.record_kind === "reasoning-state-event"
      && row.value.event_kind === "plan-context-recorded").length, 2);
    const appliedSelection = {...h.plan};
    Object.assign(h.plan, advanceHostPlanFixture(h.home, h.plan, advanced.plan_context,
      {active_slice_id: first.plan_context.active_slice_id}));
    await h.reopen();
    const third = await prepare("advance-third", "continue");
    assert.equal(third.plan_context.previous_plan_context_digest, advanced.plan_context.plan_context_digest);
    assert.deepEqual(third.requirement_snapshot.requirements, added.requirement_snapshot.requirements);
    const beforeStale = verifyReasoningStateLog(`${h.path}.objectives.jsonl`).value.records.length;
    Object.assign(h.plan, advanceHostPlanFixture(h.home, appliedSelection, first.plan_context,
      {active_slice_id: nextSlice}));
    await h.reopen();
    await assert.rejects(h.worker().prepare(h.input("advance-stale-replay", "continue")), /gateway-preparation-denied/);
    assert.equal(verifyReasoningStateLog(`${h.path}.objectives.jsonl`).value.records.length, beforeStale);
  } finally {await h.close();}
});

test("plan advancement rejects stale, foreign and obligation-changing predecessors before recording interpretation", async () => {
  const h = await fixture(null, hostPlanFixture);
  try {
    const first = JSON.parse((await h.worker().prepare(h.input("advance-bound", "explain ARE routing architecture"))).model_context).objective;
    const original = {...h.plan};
    const before = verifyReasoningStateLog(`${h.path}.objectives.jsonl`).value.records.length;
    const variants = [
      {previous: {...first.plan_context, plan_context_digest: "0".repeat(64)}},
      {previous: {...first.plan_context, thread_ref: `backend-thread:${"0".repeat(64)}`}},
      {changes: {feature_obligations: h.plan.selection.feature_obligations.slice(1)}},
      {changes: {feature_obligations: h.plan.selection.feature_obligations.map(row => ({...row, summary: `${row.summary} changed`}))}},
      {changes: {active_slice_id: first.plan_context.active_slice_id}},
    ];
    for (const [index, variant] of variants.entries()) {
      Object.assign(h.plan, advanceHostPlanFixture(h.home, original, variant.previous ?? first.plan_context,
        {active_slice_id: "panel-2", ...variant.changes}));
      await h.reopen();
      await assert.rejects(h.worker().prepare(h.input(`advance-invalid-${index}`, "continue")), /gateway-preparation-denied/);
      assert.equal(verifyReasoningStateLog(`${h.path}.objectives.jsonl`).value.records.length, before);
    }
  } finally {await h.close();}
});

for (const full of [false, true]) test(`explicit Host replacement accounts three objectives and survives private restart (full=${full})`, async () => {
  const h = await fixture(null, full ? fullHostPlanFixture : hostPlanFixture);
  try {
    const preparations = new Map();
    const prepare = async (id, text) => {
      try {
        const input = h.input(id, text), prepared = await h.worker().prepare(input);
        assert.equal(validPreparationFor(prepared, input.session_id, input.request_id, input.content), true);
        preparations.set(id, prepared);
        const context = JSON.parse(prepared.model_context);
        return (context.schema_version === 'are.dsh-web-model-context/v3'
          ? reconstructDshPlannedModelContext(context) : context).objective;
      }
      catch (error) {
        const last = verifyReasoningStateLog(`${h.path}.objectives.jsonl`).value?.records
          .filter(row => row.record_kind === 'reasoning-state-event').at(-1)?.value.event_kind;
        throw new Error(`Replacement stage ${id} failed after ${last ?? 'no retained event'} ${JSON.stringify(error.size_diagnostic ?? null)}`, {cause: error});
      }
    };
    const first = await prepare('replace-first', 'explain ARE routing architecture');
    await prepare('replace-second', 'New task: Research runtime recovery.');
    await prepare('replace-third', 'New task: Research adapter lifecycle.');
    const added = await prepare('replace-manual', 'Add latency to the requirements.');
    if (full) {
      const raw = preparations.get('replace-second').model_context, compact = JSON.parse(raw);
      assert.equal(compact.schema_version, 'are.dsh-web-model-context/v3');
      const expanded = reconstructDshPlannedModelContext(compact);
      assert.ok(Buffer.byteLength(JSON.stringify(expanded)) > 32768);
      assert.ok(Buffer.byteLength(raw) <= 32768);
      assert.equal(JSON.stringify(compactDshPlannedModelContext(expanded)), raw);
      const prepared = preparations.get('replace-second');
      assert.equal(prepared.plan_progress.obligation_count, 30);
      assert.equal(prepared.plan_progress.completed_count + prepared.plan_progress.open_count
        + prepared.plan_progress.active_count + prepared.plan_progress.deferred_count, 30);
      assert.equal(prepared.plan_progress.posture, 'checkpointed-declaration');
      assert.equal(prepared.plan_progress.open_decision_count, expanded.objective.plan_context.unresolved_decisions.length);
      const tampered = structuredClone(prepared);
      tampered.plan_progress.open_decision_count = 0;
      assert.equal(validPreparationFor(tampered, prepared.session_id, prepared.request_id,
        [{type: 'text', text: 'New task: Research runtime recovery.'}]), false);
      const legacyRules = 'Req [id] resolves in shared_plan.feature_obligations; restore objective.plan_context=shared_plan. {are_shared_value:i}=shared_values[i] verbatim (nonrecursive); {are_string_parts:[...]} joins resolved parts without separators. No completion/authority.';
      const legacy = compactDshPlannedModelContext(expanded, {projection_rules: legacyRules});
      assert.deepEqual(reconstructDshPlannedModelContext(legacy), expanded);
      const legacyInputs = [JSON.stringify(legacy), raw];
      assert.deepEqual(reconstructDshPlannedModelContextBatch(composeDshPlannedModelContextBatch(legacyInputs))
        .map(context => JSON.stringify(context)), legacyInputs);
      const inputs = ['replace-second', 'replace-third'].map(id => preparations.get(id).model_context);
      const batch = composeDshPlannedModelContextBatch(inputs);
      assert.equal(batch.schema_version, 'are.dsh-web-model-context-batch/v3');
      assert.ok(Buffer.byteLength(JSON.stringify(batch)) <= 32768);
      assert.deepEqual(reconstructDshPlannedModelContextBatch(batch).map(context => JSON.stringify(context)), inputs);
      for (const mutate of [value => {value.extra = true;}, value => {value.projection_rules = 'omit obligations';},
        value => {value.selected_items[0] = '@9999';},
        value => {value.selected_items[0] = '~' + 'A'.repeat(42) + 'B';},
        value => {value.shared_values[0] = '@0'; value.selected_items[0] = '@0';},
        value => {value.shared_values[0] = '@1'; value.selected_items[0] = '@0';},
        value => {value.selected_items[0] = {object: [['same', 'same'], [1, 2]]};},
        value => {value.selected_items[0] = {delta: [{literal: {x: 1}}, [0, 1, 0, 2]]};},
        value => {value.selected_items[0] = {delta: [{literal: {x: 1}}, [1, 2]]};}]) {
        const changed = structuredClone(batch); mutate(changed);
        assert.throws(() => reconstructDshPlannedModelContextBatch(changed));
      }
      // Source data that resembles codec syntax must remain literal, including
      // reserved object keys, scalar references, and prototype-like JSON keys.
      const literalContext = structuredClone(expanded);
      const literalItem = {...literalContext.selected_items[0], content: {
        markers: ['@0', '~' + 'A'.repeat(43), {ref: 0}, {literal: '@1'}, {object: [[], []]},
          {parts: ['a', 'b']}, {json: {x: 1}}, {delta: [null, []]},
          JSON.parse('{"__proto__":{"literal":"@2"},"constructor":"@3"}')],
        repeated_json: JSON.stringify({a: 'Verbatim multiline source value.\n'.repeat(40), b: '@9'}),
      }};
      literalItem.item_digest = digestValue(literalItem.content);
      literalContext.selected_items = [literalItem];
      const literalWire = JSON.stringify(literalContext);
      const mixedInputs = [raw, literalWire];
      const mixedBatch = composeDshPlannedModelContextBatch(mixedInputs);
      assert.deepEqual(reconstructDshPlannedModelContextBatch(mixedBatch).map(context => JSON.stringify(context)), mixedInputs);
      for (const mutate of [value => {value.extra = true;}, value => {value.projection_rules = 'omit obligations';},
        value => {value.objective.requirement_snapshot.requirements[0] = ['foreign'];},
        value => {value.selected_items[0] = {are_shared_value: 9999};},
        value => {value.expanded_context_digest = '0'.repeat(64);}]) {
        const changed = structuredClone(compact); mutate(changed);
        assert.throws(() => reconstructDshPlannedModelContext(changed));
      }
    }
    const removedSummary = h.plan.selection.feature_obligations.at(-1).summary;
    const log = () => verifyReasoningStateLog(`${h.path}.objectives.jsonl`);
    const before = log().value.records.filter(row => row.record_kind === 'reasoning-state-event'
      && row.value.event_kind === 'objective-transition-resolved').at(-1).value.content.requirement_continuity;
    assert.equal(before.snapshots.length, 3);
    const parent = 'Explicit replacement parent retaining the whole integration and UI scope.\n';
    const {createHash} = await import('node:crypto');
    const hash = createHash('sha256').update(parent).digest('hex');
    writeFileSync(join(h.home, 'replacement-parent.md'), parent);
    const obligations = h.plan.selection.feature_obligations.map((row, index, all) => index === all.length - 1
      ? {...row, summary: 'Preserve full-scope requirements and verified replacement evidence.'} : row);
    Object.assign(h.plan, replaceHostPlanFixture(h.home, h.plan, first.plan_context, before,
      {parent_plan_ref: 'replacement-parent.md', parent_plan_digest: hash,
        source_refs: h.plan.selection.source_refs.map(row => row.source_ref === h.plan.selection.parent_plan_ref
          ? {source_ref: 'replacement-parent.md', source_digest: hash} : row), feature_obligations: obligations}));
    assert.ok(statSync(h.plan.path).size <= 16384);
    await h.reopen();
    const {session_id, owned_binding} = h.input('replace-read', 'unused');
    assert.equal(h.worker().readPlan({session_id, owned_binding}).selection_relation, 'different-from-startup');
    const oldSource = join(h.home, first.plan_context.parent_plan_ref), oldBytes = readFileSync(oldSource);
    writeFileSync(oldSource, 'The retained predecessor source drifted, while the new startup sources still match.');
    const predecessorRead = h.worker().readPlan({session_id, owned_binding});
    assert.equal(predecessorRead.sources, 'unverified-at-read');
    assert.equal(predecessorRead.plan_context_digest, first.plan_context.plan_context_digest);
    writeFileSync(oldSource, oldBytes);
    const replaced = await prepare('replace-applied', 'continue');
    assert.equal(h.worker().readPlan({session_id, owned_binding}).plan_context_digest, replaced.plan_context.plan_context_digest);
    assert.equal(replaced.plan_context.previous_plan_context_digest, first.plan_context.plan_context_digest);
    assert.equal(replaced.plan_context.parent_plan_ref, 'replacement-parent.md');
    assert.equal(replaced.plan_context.feature_obligations.length, full ? 30 : 7);
    assert.equal(replaced.active_objective.objective_id, added.active_objective.objective_id);
    assert.ok(replaced.requirement_snapshot.requirements.includes('latency'));
    const migration = log().value.records.find(row => row.record_kind === 'reasoning-state-event'
      && row.value.event_kind === 'plan-requirements-migrated').value;
    assert.equal(migration.content.migration.schema_version, 'are.plan-requirement-migration/v2');
    assert.ok(Buffer.byteLength(JSON.stringify(migration.content.migration)) <= 32768);
    assert.equal(migration.content.migration.next_continuity.snapshots.length, 3);
    for (const snapshot of migration.content.migration.next_continuity.snapshots) {
      assert.ok(obligations.every(row => snapshot.requirements.includes(row.summary)));
      assert.ok(!snapshot.requirements.includes(removedSummary));
    }
    await h.reopen();
    const resumed = await prepare('replace-reopened', 'continue');
    assert.deepEqual(resumed.plan_context, replaced.plan_context);
    assert.deepEqual(resumed.requirement_snapshot.requirements, replaced.requirement_snapshot.requirements);
    assert.equal(log().value.records.filter(row => row.record_kind === 'reasoning-state-event'
      && row.value.event_kind === 'plan-requirements-migrated').length, 1);
  } finally {await h.close();}
});

test('finishing35 migration accounts three original30 objectives, retains manual requirements and reopens idempotently', async (t) => {
  const h = await fixture(null, fullHostPlanFixture);
  try {
    const preparations = [];
    const prepare = async (id, text) => {
      const input = h.input(id, text);
      let prepared;
      try {prepared = await h.worker().prepare(input);}
      catch (error) {
        const last = verifyReasoningStateLog(`${h.path}.objectives.jsonl`).value?.records.at(-1);
        throw new Error(`Finishing migration stage ${id}; last ${last?.value?.event_kind ?? last?.record_kind}; size ${JSON.stringify(error.size_diagnostic ?? null)}`, {cause: error});
      }
      assert.equal(validPreparationFor(prepared, input.session_id, input.request_id, input.content), true);
      assert.ok(Buffer.byteLength(prepared.model_context) <= 32768);
      preparations.push(prepared);
      return recoverOwnedPlannedSingle(JSON.parse(prepared.model_context)).objective;
    };
    const first = await prepare('finish-first', 'explain ARE routing architecture');
    await prepare('finish-second', 'New task: Research runtime recovery.');
    await prepare('finish-third', 'New task: Research adapter lifecycle.');
    const added = await prepare('finish-manual', 'Add latency to the requirements.');
    const log = () => verifyReasoningStateLog(`${h.path}.objectives.jsonl`);
    const continuity = log().value.records.filter(row => row.record_kind === 'reasoning-state-event'
      && row.value.event_kind === 'objective-transition-resolved').at(-1).value.content.requirement_continuity;
    assert.equal(continuity.snapshots.length, 3);
    const successor = replaceHostPlanFixture(h.home, finishingHostPlanFixture(h.home), first.plan_context, continuity);
    Object.assign(h.plan, successor);
    assert.ok(statSync(h.plan.path).size <= 16384);
    const accounting = successor.selection.plan_transition.predecessors[0].accounting;
    assert.equal(accounting.length, 3);
    for (const row of accounting) {
      const previous = continuity.snapshots.find(snapshot => snapshot.objective_id === row.objective_id);
      assert.equal(row.retained_indices.length, previous.requirements.length);
      assert.deepEqual(row.removed_indices, []);
      assert.deepEqual(row.added_obligation_ids, ['FINISH-M1', 'FINISH-M2', 'FINISH-M3', 'FINISH-M4', 'FINISH-M5']);
    }
    await h.reopen();
    const readInput = h.input('finish-read', 'unused');
    const read = {session_id: readInput.session_id, owned_binding: readInput.owned_binding};
    assert.equal(h.worker().readPlan(read).selection_relation, 'different-from-startup');
    const replaced = await prepare('finish-applied', 'continue');
    assert.equal(replaced.plan_context.previous_plan_context_digest, first.plan_context.plan_context_digest);
    assert.equal(replaced.plan_context.thread_ref, first.plan_context.thread_ref);
    assert.deepEqual(replaced.plan_context.feature_obligations, successor.selection.feature_obligations);
    assert.deepEqual(replaced.plan_context.feature_obligations.slice(0, 30), first.plan_context.feature_obligations);
    assert.deepEqual(replaced.plan_context.unresolved_decisions, successor.selection.unresolved_decisions);
    assert.deepEqual(replaced.plan_context.unresolved_decisions.slice(0, 7), first.plan_context.unresolved_decisions);
    assert.deepEqual(replaced.plan_context.source_refs, successor.selection.source_refs);
    assert.equal(replaced.active_objective.objective_id, added.active_objective.objective_id);
    assert.ok(replaced.requirement_snapshot.requirements.includes('latency'));
    const migration = log().value.records.filter(row => row.record_kind === 'reasoning-state-event'
      && row.value.event_kind === 'plan-requirements-migrated');
    assert.equal(migration.length, 1);
    const result = migration[0].value.content.migration;
    assert.equal(result.schema_version, 'are.plan-requirement-migration/v2');
    assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 32768);
    assert.deepEqual(result.next_continuity.snapshots.map(row => row.objective_id).sort(),
      continuity.snapshots.map(row => row.objective_id).sort());
    for (const snapshot of result.next_continuity.snapshots) {
      const previous = continuity.snapshots.find(row => row.objective_id === snapshot.objective_id);
      assert.deepEqual(snapshot.requirements, [...previous.requirements,
        ...successor.selection.feature_obligations.slice(30).map(row => row.summary)].sort());
    }
    const publicHead = h.worker().readPlan(read);
    assert.equal(publicHead.selection_relation, 'matches-startup');
    assert.equal(publicHead.sources, 'verified-at-read');
    assert.equal(publicHead.plan_progress.obligation_count, 35);
    assert.equal(publicHead.plan_progress.completed_count, 0);
    assert.equal(publicHead.plan_progress.open_decision_count, 11);
    await h.reopen();
    const resumed = await prepare('finish-reopened', 'continue');
    assert.deepEqual(resumed.plan_context, replaced.plan_context);
    assert.deepEqual(resumed.requirement_snapshot.requirements, replaced.requirement_snapshot.requirements);
    assert.equal(log().value.records.filter(row => row.record_kind === 'reasoning-state-event'
      && row.value.event_kind === 'plan-requirements-migrated').length, 1);
    // Independently expand the actual prepared strings, not just the encoder's
    // own decoder. The migration is still declaration, not product completion.
    const wires = preparations.slice(-2).map(row => row.model_context);
    const batch = composeDshPlannedModelContextBatch(wires);
    assert.ok(Buffer.byteLength(JSON.stringify(batch)) <= 32768);
    assert.deepEqual(recoverPlannedBatch(batch).map(row => JSON.stringify(row)), wires);
    assert.ok(preparations.every(row => !Object.hasOwn(recoverOwnedPlannedSingle(JSON.parse(row.model_context)).objective, 'learning_context')));
    t.diagnostic(JSON.stringify({objective_count: 3, retained_manual_requirement: 'latency',
      finishing_obligations: 35, open_decisions: 11,
      migration_selection_bytes: statSync(h.plan.path).size,
      migrated_context_bytes: wires.map(value => Buffer.byteLength(value)),
      migrated_batch_bytes: Buffer.byteLength(JSON.stringify(batch)), limit_bytes: 32768}));
  } finally {await h.close();}
});

test('finishing35 migration refuses unaccounted or stale multi-objective predecessors without journal writes', async () => {
  const h = await fixture(null, fullHostPlanFixture);
  try {
    const first = recoverOwnedPlannedSingle(JSON.parse((await h.worker().prepare(
      h.input('finish-negative-first', 'explain ARE routing architecture'))).model_context)).objective;
    await h.worker().prepare(h.input('finish-negative-side', 'New task: Research runtime recovery.'));
    const log = verifyReasoningStateLog(`${h.path}.objectives.jsonl`);
    const continuity = log.value.records.filter(row => row.record_kind === 'reasoning-state-event'
      && row.value.event_kind === 'objective-transition-resolved').at(-1).value.content.requirement_continuity;
    const target = finishingHostPlanFixture(h.home);
    const successor = replaceHostPlanFixture(h.home, target, first.plan_context, continuity);
    const {loadDshHostPlanSelection} = await import('../src/web-host-plan-selection.mjs');
    const variants = [
      selection => {selection.schema_version = 'are.dsh-host-plan-selection/v1'; delete selection.plan_transition;},
      selection => {selection.plan_transition.predecessors[0].plan_context_digest = '0'.repeat(64);},
      selection => {selection.plan_transition.predecessors[0].continuity_digest = '0'.repeat(64);},
      selection => {selection.plan_transition.predecessors[0].accounting[0].snapshot_digest = '0'.repeat(64);},
      selection => {selection.plan_transition.predecessors[0].accounting.pop();},
      selection => {selection.plan_transition.predecessors[0].thread_ref = `backend-thread:${'0'.repeat(64)}`;},
    ];
    const before = {gateway: readFileSync(h.path), objectives: readFileSync(`${h.path}.objectives.jsonl`)};
    for (const [index, change] of variants.entries()) {
      const selection = structuredClone(successor.selection); change(selection);
      writeFileSync(successor.path, JSON.stringify(selection));
      Object.assign(h.plan, {...successor, selection,
        descriptor: loadDshHostPlanSelection({workspace: h.home, selection_path: successor.path}).descriptor});
      await h.reopen();
      await assert.rejects(h.worker().prepare(h.input(`finish-invalid-${index}`, 'continue')), /gateway-preparation-denied/);
      assert.deepEqual(readFileSync(h.path), before.gateway);
      assert.deepEqual(readFileSync(`${h.path}.objectives.jsonl`), before.objectives);
    }
    writeFileSync(successor.path, JSON.stringify(successor.selection));
    Object.assign(h.plan, successor);
    await h.reopen();
    const foreignWriter = h.input('finish-foreign-writer', 'continue');
    foreignWriter.owned_binding.writer_ref = digestValue('foreign-writer');
    await assert.rejects(h.worker().prepare(foreignWriter), /gateway-preparation-denied/);
    assert.deepEqual(readFileSync(h.path), before.gateway);
    assert.deepEqual(readFileSync(`${h.path}.objectives.jsonl`), before.objectives);
    let accepted;
    try {accepted = await h.worker().prepare(h.input('finish-after-refusals', 'continue'));}
    catch (error) {
      const last = verifyReasoningStateLog(`${h.path}.objectives.jsonl`).value?.records.at(-1);
      throw new Error(`Valid finishing migration after refusals; last ${last?.value?.event_kind ?? last?.record_kind}; size ${JSON.stringify(error.size_diagnostic ?? null)}`, {cause: error});
    }
    assert.equal(accepted.plan_progress.obligation_count, 35);
    assert.equal(accepted.plan_progress.completed_count, 0);
  } finally {await h.close();}
});

test('extended non-learning finishing35 context preserves exact literals, old formats and closed boundaries', async (t) => {
  const h = await fixture(null, finishingHostPlanFixture);
  try {
    const input = h.input('extended-finishing-research', 'Research runtime recovery.');
    const prepared = await h.worker().prepare(input);
    assert.equal(validPreparationFor(prepared, input.session_id, input.request_id, input.content), true);
    const wire = JSON.parse(prepared.model_context), expanded = recoverOwnedPlannedSingle(wire);
    assert.match(wire.projection_rules, /No authority\/completion\/learning enablement/);
    assert.equal(Object.hasOwn(expanded.objective, 'learning_context'), false);
    assert.equal(expanded.objective.plan_context.feature_obligations.length, 35);
    assert.deepEqual(reconstructDshPlannedModelContext(wire), expanded);
    assert.equal(JSON.stringify(compactDshPlannedModelContext(expanded)), prepared.model_context);
    for (const change of [value => {value.extra = true;},
      value => {value.projection_rules = value.projection_rules.replace('/learning enablement', '');},
      value => {value.shared_values.push(...Array(513).fill('too many'));},
      value => {value.expanded_context_digest = '0'.repeat(64);},
      value => {value.objective = {object: [['same', 'same'], [1, 2]]};},
      value => {value.objective = '@9999';}]) {
      const changed = structuredClone(wire); change(changed);
      assert.throws(() => reconstructDshPlannedModelContext(changed));
    }
    assert.throws(() => compactDshPlannedModelContext({...expanded,
      objective: {...expanded.objective, learning_context: {}}}, {projection_rules: wire.projection_rules}));
    const literals = structuredClone(expanded);
    literals.selected_items = [{item_digest: digestValue('literal-extended-source'), content: {
      markers: ['@0', '~' + 'A'.repeat(43), {object: [['a'], ['b']]}, {are_shared_value: 0},
        {are_string_parts: ['a', 'b']}, JSON.parse('{"__proto__":{"object":[[],[]]},"constructor":"@9"}')],
      json: JSON.stringify({source_digest: 'a'.repeat(64), text: 'Preserve literal source bytes.\n'.repeat(40)}),
    }}];
    const literalWire = compactDshPlannedModelContext(literals, {projection_rules: wire.projection_rules});
    assert.deepEqual(reconstructDshPlannedModelContext(literalWire), literals);
    assert.deepEqual(recoverOwnedPlannedSingle(literalWire), literals);
    const rules = [
      'Req[id]:shared_plan.feature_obligations summary; objective.plan_context=shared_plan; are_shared_value i:literal shared_values[i]. No authority/completion.',
      'Req [id] resolves in shared_plan.feature_obligations; restore objective.plan_context=shared_plan. {are_shared_value:i}=shared_values[i] verbatim (nonrecursive); {are_string_parts:[...]} joins resolved parts without separators. No completion/authority.'];
    const oldWires = rules.map(projection_rules => JSON.stringify(compactDshPlannedModelContext(literals, {projection_rules})));
    const mixed = [JSON.stringify(literalWire), ...oldWires];
    const batch = composeDshPlannedModelContextBatch(mixed);
    assert.deepEqual(reconstructDshPlannedModelContextBatch(batch).map(value => JSON.stringify(value)), mixed);
    assert.deepEqual(recoverPlannedBatch(batch).map(value => JSON.stringify(value)), mixed);
    const changedBatch = structuredClone(batch);
    changedBatch.request_contexts[0].source_rules_version = 'learning';
    assert.throws(() => reconstructDshPlannedModelContextBatch(changedBatch));
    t.diagnostic(JSON.stringify({extended_context_bytes: Buffer.byteLength(prepared.model_context),
      expanded_context_bytes: Buffer.byteLength(JSON.stringify(expanded)), learning_enabled: false, limit_bytes: 32768}));
  } finally {await h.close();}
});

test("an advancing startup selection cannot initialize a thread with no retained predecessor", async () => {
  const h = await fixture(null, home => {
    const original = hostPlanFixture(home);
    return advanceHostPlanFixture(home, original, {thread_ref: `backend-thread:${"a".repeat(64)}`,
      plan_context_digest: "b".repeat(64)}, {active_slice_id: "panel-2"});
  });
  try {
    await assert.rejects(h.worker().prepare(h.input("advance-without-history", "explain ARE routing architecture")), /gateway-preparation-denied/);
    assert.equal(verifyReasoningStateLog(`${h.path}.objectives.jsonl`).value.records.length, 0);
  } finally {await h.close();}
});

test("a verified plan from a different bound workspace cannot record interpretation or selection", async () => {
  const h = await fixture(null, home => ({...hostPlanFixture(home),
    binding_workspace_ref: digestValue("another-workspace")}));
  try {
    await assert.rejects(h.worker().prepare(h.input("foreign-workspace-plan", "explain ARE routing architecture")),
      /gateway-preparation-denied/);
    assert.equal(verifyReasoningStateLog(`${h.path}.objectives.jsonl`).value.records.length, 0);
  } finally {await h.close();}
});

test("private gateway checkpoints owned objective and continuing route/context through reopen", async () => {
  const h = await fixture({requirements, source_ref: "fixture:explicit-seven-panel-host-plan"});
  try {
    const first = await h.worker().prepare(h.input("first", "explain ARE routing architecture"));
    assert.equal(first.schema_version, "are.dsh-web-prompt-preparation/v2");
    assert.equal(validPreparationFor(first, "native-session-a", "first", h.input("first", "explain ARE routing architecture").content), true);
    await h.reopen();
    const nextInput = h.input("next", "continue");
    const next = await h.worker().prepare(nextInput);
    assert.equal(validPreparationFor(next, nextInput.session_id, nextInput.request_id, nextInput.content), true);
    const firstContext = JSON.parse(first.model_context), nextContext = JSON.parse(next.model_context);
    assert.equal(next.route_id, "CA2-ROUTE-UNDERSTAND");
    assert.equal(nextContext.objective.transition, "continue");
    assert.equal(nextContext.objective.active_objective.objective_id,
      firstContext.objective.active_objective.objective_id);
    assert.deepEqual(nextContext.objective.requirement_snapshot.requirements,
      [...requirements].sort((a,b) => a.localeCompare(b)));
    assert.notEqual(next.objective_binding.checkpoint_digest, first.objective_binding.checkpoint_digest);
    assert.equal(next.objective_binding.scope_digest, first.objective_binding.scope_digest);
    assert.notEqual(next.objective_binding.request_ref_digest, first.objective_binding.request_ref_digest);
    const verified = verifyReasoningStateLog(`${h.path}.objectives.jsonl`);
    assert.equal(verified.ok, true);
    assert.equal(verified.value.records.at(-1).value.checkpoint_digest, next.objective_binding.checkpoint_digest);
    assert.equal(statSync(`${h.path}.objectives.jsonl`).mode & 0o777, 0o600);
    await assert.rejects(h.worker().prepare(nextInput), /gateway-preparation-denied/);
    await assert.rejects(h.worker().prepare({...nextInput, content: [{type: "text", text: "different"}]}),
      /gateway-preparation-denied/);
  } finally {await h.close();}
});

test("gateway refuses foreign or inactive bindings without recording an objective", async () => {
  const h = await fixture();
  try {
    const input = h.input("foreign", "explain this architecture");
    for (const override of [{binding_id: "unowned"}, {writer_ref: digestValue("foreign")}, {generation: 2}]) {
      await assert.rejects(h.worker().prepare({...input, owned_binding: {...input.owned_binding, ...override}}),
        /gateway-preparation-denied/);
    }
    const firstLog = verifyReasoningStateLog(`${h.path}.objectives.jsonl`);
    assert.equal(firstLog.value.records.length, 0);
    await h.bindings.drain({binding_id: input.owned_binding.binding_id, host_context: h.owner});
    await assert.rejects(h.worker().prepare(input), /gateway-preparation-denied/);
    assert.equal(verifyReasoningStateLog(`${h.path}.objectives.jsonl`).value.records.length, 0);
  } finally {await h.close();}
});

test("owned refinement, interruption, suspended return and replacement preserve seven requirements across restart", async () => {
  const h = await fixture({requirements, source_ref: "fixture:seven-panel-parent-plan"});
  const prepare = async (id, text, expectedRequirements = requirements) => {
    const input = h.input(id, text);
    const prepared = await h.worker().prepare(input).catch(cause => {
      throw new Error(`owned transition failed at ${id}`, {cause});
    });
    assert.equal(validPreparationFor(prepared, input.session_id, input.request_id, input.content), true);
    const context = JSON.parse(prepared.model_context);
    assert.deepEqual(context.objective.requirement_snapshot.requirements,
      [...expectedRequirements].sort());
    const log = verifyReasoningStateLog(`${h.path}.objectives.jsonl`);
    assert.equal(log.ok, true);
    assert.equal(log.value.records.at(-1).value.checkpoint_digest, prepared.objective_binding.checkpoint_digest);
    return {prepared, context};
  };
  try {
    const initial = await prepare("initial", "explain ARE routing architecture");
    const refined = await prepare("refined", "Add latency to the requirements.", [...requirements, "latency"]);
    assert.equal(refined.context.objective.transition, "refine");
    assert.equal(refined.context.objective.active_objective.objective_id,
      initial.context.objective.active_objective.objective_id);
    assert.equal(refined.context.objective.active_objective.revision, 2);
    const reduced = await prepare("reduced", "Remove latency from the requirements.");
    assert.equal(reduced.context.objective.transition, "refine");
    assert.equal(reduced.context.objective.active_objective.objective_id,
      initial.context.objective.active_objective.objective_id);
    assert.equal(reduced.context.objective.active_objective.revision, 3);
    const interrupt = await prepare("interrupt", "Before that, explain ARE gateways");
    assert.equal(interrupt.context.objective.transition, "interrupt");
    assert.notEqual(interrupt.context.objective.active_objective.objective_id,
      initial.context.objective.active_objective.objective_id);
    await h.reopen();
    const returned = await prepare("returned", "Resume previous task");
    assert.equal(returned.context.objective.transition, "continue");
    assert.equal(returned.context.objective.active_objective.objective_id,
      initial.context.objective.active_objective.objective_id);
    assert.equal(returned.context.objective.active_objective.revision, 3);
    assert.notEqual(returned.prepared.objective_binding.checkpoint_digest,
      refined.prepared.objective_binding.checkpoint_digest);
    const replaced = await prepare("replaced", "Instead, explain ARE diagnostics");
    assert.equal(replaced.context.objective.transition, "replace");
    assert.notEqual(replaced.context.objective.active_objective.objective_id,
      initial.context.objective.active_objective.objective_id);
    await h.reopen();
    const continued = await prepare("continued", "continue");
    assert.equal(continued.context.objective.active_objective.objective_id,
      replaced.context.objective.active_objective.objective_id);
  } finally {await h.close();}
});

test("unaccounted free-form refinement cannot silently discard the Host requirement set", async () => {
  const h = await fixture({requirements, source_ref: "fixture:seven-panel-parent-plan"});
  try {
    const first = await h.worker().prepare(h.input("initial", "explain ARE routing architecture"));
    const before = verifyReasoningStateLog(`${h.path}.objectives.jsonl`);
    await assert.rejects(h.worker().prepare(h.input("unaccounted", "Also compare latency")),
      /gateway-preparation-denied/);
    assert.equal(verifyReasoningStateLog(`${h.path}.objectives.jsonl`).value.records.length,
      before.value.records.length);
    await h.reopen();
    const next = await h.worker().prepare(h.input("continue", "continue"));
    const a = JSON.parse(first.model_context).objective, b = JSON.parse(next.model_context).objective;
    assert.equal(b.active_objective.objective_id, a.active_objective.objective_id);
    assert.equal(b.active_objective.revision, 1);
    assert.deepEqual(b.requirement_snapshot.requirements, a.requirement_snapshot.requirements);
  } finally {await h.close();}
});

for (const selectedPlan of [false, true, "full"]) {
test(`owned steering batches retain every objective and requirement binding without v1 downgrade ${selectedPlan === "full" ? "with all 30 integration/UI obligations" : selectedPlan ? "with parent-plan selection" : "without plan selection"}`, async (t) => {
  const h = selectedPlan ? await fixture(null, selectedPlan === "full" ? fullHostPlanFixture : hostPlanFixture)
    : await fixture({requirements, source_ref: "fixture:seven-panel-parent-plan"});
  try {
    const firstInput = h.input("first", "explain ARE routing architecture");
    const secondInput = h.input("second", "Add latency to the requirements.");
    const first = await h.worker().prepare(firstInput), second = await h.worker().prepare(secondInput);
    const prepared = new Map([["first", first], ["second", second]]);
    const session = Session.create(firstInput.session_id);
    const agent = {id: session.id, session, status: "running",
      phase: {abort: {signal: {aborted: false}}}, inbox: {nextTurn: [], nextStep: []}};
    const broker = createDshWebPromptPermitBroker({prepare: input => prepared.get(input.request_id),
      verify_host_binding: async () => ({host_principal: "trusted-local-host",
        native_session_id: agent.id, agent_generation: 1,
        binding_id: firstInput.owned_binding.binding_id, writer_ref: firstInput.owned_binding.writer_ref})});
    broker.installSession(session); broker.activateAgent(agent);
    async function consume(input, mode) {
      let message;
      await broker.admitPrompt({agent,
        request: {sessionId: session.id, requestId: input.request_id, content: input.content, mode},
        invoke: () => {
          message = createUserMessage({content: input.content, source: {kind: "user", rpcId: input.request_id}});
          const target = mode === "steer" ? "next-step" : "next-turn";
          session.append("agent/inbox/spliced", {target, start: 0, inserted: [message]});
          (mode === "steer" ? agent.inbox.nextStep : agent.inbox.nextTurn).push(message);
          return {accepted: true};
        }});
      if (mode === "queue") session.append("turn/start", {turn: 1});
      session.append("agent/inbox/spliced", {target: mode === "steer" ? "next-step" : "next-turn",
        start: 0, removedCount: 1, inserted: []});
      (mode === "steer" ? agent.inbox.nextStep : agent.inbox.nextTurn).shift();
      session.append("user/message", message, {surfaceOp: "append"});
    }
    await consume(firstInput, "queue"); await consume(secondInput, "steer");
    const parseSpy = t.mock.method(JSON, 'parse', JSON.parse);
    let wire;
    try {
      wire = broker.modelContextForDispatch(agent);
      assert.ok(parseSpy.mock.callCount() > 0, 'the first context is actually built');
      parseSpy.mock.resetCalls();
      assert.equal(broker.modelContextForDispatch(agent), wire);
      assert.equal(parseSpy.mock.callCount(), 0, 'a repeated model-entry check does not rebuild the same batch');
    } finally {parseSpy.mock.restore();}
    const batch = JSON.parse(wire);
    assert.equal(batch.schema_version, `are.dsh-web-model-context-batch/v${selectedPlan ? 2 : 1}`);
    assert.equal(batch.request_contexts.length, 2);
    assert.equal(new Set(batch.selected_items.map(item => item.item_digest)).size, batch.selected_items.length);
    const recovered = selectedPlan ? reconstructDshPlannedModelContextBatch(batch) : batch.request_contexts.map(row => ({
      schema_version: row.source_context_schema, context_envelope_digest: row.context_envelope_digest,
      route_id: row.route_id, selected_items: row.selected_item_digests
        .map(digest => batch.selected_items.find(item => item.item_digest === digest)), objective: row.objective}));
    for (const [index, original] of [first, second].entries()) {
      const row = batch.request_contexts[index];
      const reconstructed = JSON.stringify(recovered[index]);
      assert.equal(reconstructed, original.model_context);
      assert.equal(row.model_context_digest, original.model_context_digest);
      assert.equal(recovered[index].objective.objective_binding_digest, original.objective_binding.binding_digest);
    }
    const count = selectedPlan === "full" ? 30 : 7;
    assert.equal(recovered[0].objective.requirement_snapshot.requirements.length, count);
    assert.equal(recovered[1].objective.requirement_snapshot.requirements.length, count + 1);
    if (selectedPlan) {
      assert.deepEqual(recovered[0].objective.plan_context, recovered[1].objective.plan_context);
      assert.equal(recovered[1].objective.plan_context.feature_obligations.length, count);
      assert.ok(Buffer.byteLength(JSON.stringify(batch)) <= 32768);
      for (const mutate of [
        value => {value.extra = true;},
        value => {value.shared_plan.active_slice_id = "foreign";},
        value => {value.selected_items.push(value.selected_items[0]);},
        value => {value.context_template.selected_items[0] = "missing";},
        value => {value.context_template.objective.requirement_snapshot.requirements[0] = ["foreign"];},
        value => {value.request_contexts[1].model_context_digest = "f".repeat(64);},
        value => {value.request_contexts[1].replacements = {fields: {unknown: {replace: true}}};},
        value => {value.request_contexts[1].replacements = {replace: {}, fields: {}};},
        value => {value.projection_rules = "x".repeat(32769);},
      ]) {
        const bad = structuredClone(batch); mutate(bad);
        assert.throws(() => reconstructDshPlannedModelContextBatch(bad), /model-context-batch-invalid/);
      }
      assert.throws(() => composeDshPlannedModelContextBatch(Array(17).fill(first.model_context)), /model-context-batch-invalid/);
      const otherPlan = JSON.parse(second.model_context); delete otherPlan.objective.plan_context;
      assert.throws(() => composeDshPlannedModelContextBatch([first.model_context, JSON.stringify(otherPlan)]), /model-context-batch-invalid/);
    }
    const legacy = h.input("legacy", "explain ARE diagnostics");
    prepared.set("legacy", prepareAreRepositoryWebPrompt({session_id: session.id,
      request_id: legacy.request_id, content: legacy.content}));
    await consume(legacy, "steer");
    assert.throws(() => broker.modelContextForDispatch(agent), /model-context-unqualified/);
    assert.throws(() => broker.modelContextForDispatch(agent), /model-context-unqualified/,
      'a failed new-source build cannot borrow the earlier cached context');
    session.append("turn/end", {turn: 1, reason: {kind: "failed"}});
    assert.throws(() => broker.modelContextForDispatch(agent), /model-dispatch-unqualified/,
      'terminal settlement invalidates the turn and its cached context');
  } finally {await h.close();}
});
}

test("the full integration/UI candidate composes three distinct objectives without losing bytes or raising the resource ceiling", async () => {
  const h = await fixture(null, fullHostPlanFixture);
  try {
    const prompts = ["explain ARE routing architecture", "New task: explain the steered followup",
      "New task: explain the direct steering followup"];
    const preparations = [];
    for (const [index, text] of prompts.entries()) preparations.push(await h.worker().prepare(h.input(`full-${index}`, text)));
    const contexts = preparations.map(item => item.model_context);
    const batch = composeDshPlannedModelContextBatch(contexts);
    assert.ok(Buffer.byteLength(JSON.stringify(batch)) <= 32768);
    const recovered = reconstructDshPlannedModelContextBatch(batch);
    assert.deepEqual(recovered.map(item => JSON.stringify(item)), contexts);
    assert.equal(new Set(recovered.map(item => item.objective.active_objective.objective_id)).size, 3);
    assert.ok(recovered.every(item => item.objective.requirement_snapshot.requirements.length === 30));
    assert.ok(recovered.every(item => item.objective.plan_context.feature_obligations.length === 30));
    assert.equal(batch.shared_plan.unresolved_decisions.length, 7);
    assert.equal(batch.shared_plan.source_refs.length, 11);
    const sixteen = composeDshPlannedModelContextBatch(Array(16).fill(contexts[0]));
    assert.deepEqual(reconstructDshPlannedModelContextBatch(sixteen).map(item => JSON.stringify(item)), Array(16).fill(contexts[0]));
    const large = contexts.map((text, index) => {
      const value = JSON.parse(text);
      value.selected_items.push({item_digest: digestValue(`large-${index}`), content: "x".repeat(500)});
      assert.ok(Buffer.byteLength(JSON.stringify(value)) <= 32768);
      return JSON.stringify(value);
    });
    // Lossless v3 fallback may now fit the combined metadata. Never infer size
    // failure from v2 length, and never permit a larger or lossy wire result.
    try {
      const shared = composeDshPlannedModelContextBatch(large);
      assert.ok(Buffer.byteLength(JSON.stringify(shared)) <= 32768);
      assert.deepEqual(reconstructDshPlannedModelContextBatch(shared).map(row => JSON.stringify(row)), large);
    } catch (error) {
      assert.match(error.message, /model-context-too-large/);
      assert.ok(error.size_diagnostic.compact_bytes > error.size_diagnostic.limit_bytes);
    }
    assert.throws(() => composeDshPlannedModelContextBatch([contexts[0], " " + contexts[1]]), /model-context-batch-invalid/);
  } finally {await h.close();}
});

for (const finishing of [false, true]) test(`${finishing ? 'finishing35' : 'full 30-obligation'} scoped-learning preparations retain exact context through bounded compaction and batching`, async () => {
  const count = finishing ? 35 : 30;
  const h = await fixture(null, finishing ? finishingHostPlanFixture : fullHostPlanFixture, 'apply-scoped');
  try {
    const preparations = [];
    for (const [index, text] of ['explain ARE routing architecture', 'New task: explain the steered followup',
      'New task: explain the direct steering followup'].entries()) {
      const input = h.input(`learning-full-${index}`, text);
      const prepared = await h.worker().prepare(input);
      assert.equal(validPreparationFor(prepared, input.session_id, input.request_id, input.content), true);
      assert.ok(Buffer.byteLength(prepared.model_context) <= 32768);
      preparations.push(prepared);
    }
    const contexts = preparations.map(row => row.model_context);
    const batch = composeDshPlannedModelContextBatch(contexts);
    assert.ok(Buffer.byteLength(JSON.stringify(batch)) <= 32768);
    const restored = reconstructDshPlannedModelContextBatch(batch);
    assert.deepEqual(restored.map(row => JSON.stringify(row)), contexts);
    for (const row of restored) {
      const expanded = row.schema_version === 'are.dsh-web-model-context/v3' ? reconstructDshPlannedModelContext(row) : row;
      assert.equal(expanded.objective.plan_context.feature_obligations.length, count);
      assert.equal(expanded.objective.requirement_snapshot.requirements.length, count);
      assert.deepEqual(expanded.objective.learning_context.view.items, []);
    }
  } finally {await h.close();}
});

for (const [finishing, nativeIds] of [[false, false], [true, false], [true, true]]) test(`${finishing ? 'finishing35' : 'full parent plan'} and scoped learning retain long native queued-edit identities in exact batches${nativeIds ? ' with distinct native-shaped UUIDs' : ''}`, async (t) => {
  const count = finishing ? 35 : 30;
  // This pure protocol witness performs multiple encodes, independent decodes
  // and negative mutations before its final worker restart. Slow/loaded WSL
  // can take >60 seconds; give only this disposable positive fixture a longer
  // lease, rather than disabling the actual owner's expiry checks.
  const h = await fixture(null, finishing ? finishingHostPlanFixture : fullHostPlanFixture, 'apply-scoped', 600_000);
  try {
    const first = await h.worker().prepare(h.input('steer-first', 'explain ARE routing architecture'));
    await h.worker().prepare(h.input('steer-second', 'New task: explain the steered followup'));
    const editId = nativeIds ? 'fa23b095-7c18-4e69-bd04-85d931efa672:queue-edit:46ae127d-853b-49c0-af62-315b8d0947ec'
      : 'session-11111111-2222-4333-8444-555555555555:queue-edit:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const thirdEditId = nativeIds ? 'fa23b095-7c18-4e69-bd04-85d931efa672:queue-edit:91d5c3b6-a408-42ef-8a75-c96231bde047'
      : editId.replace('aaaaaaaa', 'bbbbbbbb');
    const finalEditId = nativeIds ? 'fa23b095-7c18-4e69-bd04-85d931efa672:queue-edit:b0734a9f-6e52-48d1-902c-f71385ab4e69'
      : editId.replace('aaaaaaaa', 'cccccccc');
    const edited = await h.worker().prepare(h.input(editId, 'New task: explain the revised queued adapter lifecycle'));
    const sources = [first.model_context, edited.model_context];
    const batch = composeDshPlannedModelContextBatch(sources);
    t.diagnostic(JSON.stringify({wire_bytes: Buffer.byteLength(JSON.stringify(batch)), limit_bytes: 32768}));
    assert.deepEqual(reconstructDshPlannedModelContextBatch(batch).map(row => JSON.stringify(row)), sources);
    assert.deepEqual(recoverPlannedBatch(batch).map(row => JSON.stringify(row)), sources);
    assert.match(batch.projection_rules, /base36 N/);
    for (const mutate of [value => {value.shared_plan = '@00';}, value => {value.shared_plan = '@zz';},
      value => {value.shared_values[0] = '@1';},
      value => {value.projection_rules = value.projection_rules.replace('base36 N', 'N');}]) {
      const invalid = structuredClone(batch); mutate(invalid);
      assert.throws(() => reconstructDshPlannedModelContextBatch(invalid));
    }
    const literalFirst = recoverOwnedPlannedSingle(JSON.parse(sources[0]));
    literalFirst.selected_items[0].content.markers = ['@a', {o: 'x'}, {l: '@0'}];
    const literalSources = [JSON.stringify(finishing ? compactDshPlannedModelContext(literalFirst) : literalFirst), sources[1]];
    const literalBatch = composeDshPlannedModelContextBatch(literalSources);
    assert.deepEqual(reconstructDshPlannedModelContextBatch(literalBatch).map(row => JSON.stringify(row)), literalSources);
    assert.deepEqual(recoverPlannedBatch(literalBatch).map(row => JSON.stringify(row)), literalSources);
    for (const source of sources) {
      const restored = recoverOwnedPlannedSingle(JSON.parse(source));
      assert.equal(restored.objective.plan_context.feature_obligations.length, count);
      assert.equal(restored.objective.requirement_snapshot.requirements.length, count);
      assert.deepEqual(restored.objective.learning_context.view.items, []);
    }
    const third = await h.worker().prepare(h.input('steer-direct-third', 'New task: explain the direct steering followup'));
    const thirdEdited = await h.worker().prepare(h.input(thirdEditId,
      'New task: explain the superseded third preparation'));
    const thirdFinal = await h.worker().prepare(h.input(finalEditId,
      'New task: explain the final edited adapter recovery'));
    for (const prepared of [third, thirdEdited, thirdFinal]) {
      const restored = recoverOwnedPlannedSingle(JSON.parse(prepared.model_context));
      assert.equal(restored.objective.plan_context.feature_obligations.length, count);
      assert.equal(restored.objective.requirement_snapshot.requirements.length, count);
    }
    const finalSources = [...sources, thirdFinal.model_context];
    let finalBatch;
    try {finalBatch = composeDshPlannedModelContextBatch(finalSources);}
    catch (error) {t.diagnostic(JSON.stringify({three_row_refusal: error.size_diagnostic})); throw error;}
    t.diagnostic(JSON.stringify({three_row_wire_bytes: Buffer.byteLength(JSON.stringify(finalBatch)), limit_bytes: 32768}));
    assert.ok(Buffer.byteLength(JSON.stringify(finalBatch)) <= 32768);
    assert.match(finalBatch.projection_rules, /Negative integer -N-1/);
    if (finishing) assert.match(finalBatch.projection_rules, /@X refs\(0-9a-zA-Z index\)/);
    assert.deepEqual(reconstructDshPlannedModelContextBatch(finalBatch).map(row => JSON.stringify(row)), finalSources);
    assert.deepEqual(recoverPlannedBatch(finalBatch).map(row => JSON.stringify(row)), finalSources);
    for (const mutate of [value => {value.shared_plan = -513;}, value => {value.shared_plan = -1.5;},
      value => {value.shared_values[0] = -1;}, value => {value.shared_values[0] = '=@00;';},
      value => {value.shared_values[0] = '=@zz;';}, value => {value.shared_values[0] = '=@';},
      ...(finishing ? [value => {value.shared_values[0] = '=@+00';},
        value => {value.shared_values[0] = '=@+1p';}, value => {value.shared_values[0] = '=@+e8';},
        value => {value.shared_values[0] = '=@+1Q';}, value => {value.shared_values[0] = '=@+z';},
        value => {value.projection_rules = value.projection_rules.replace('0-9a-zA-Z', '0-9A-Za-z');}] : []),
      value => {value.shared_values[0] = {n: 1};},
      value => {value.projection_rules = value.projection_rules.replace('Negative integer -N-1', 'Number N');}]) {
      const invalid = structuredClone(finalBatch); mutate(invalid);
      assert.throws(() => reconstructDshPlannedModelContextBatch(invalid));
      assert.throws(() => recoverPlannedBatch(invalid));
    }
    const markers = ['=@@@0;', -1, {n: -2.5}, '😀', '@+1q', '=@+00', '=@@😀'];
    const collisionSources = finalSources.map(source => {
      const context = recoverOwnedPlannedSingle(JSON.parse(source));
      const instruction = context.selected_items.find(item => item.item_kind === 'repository-instruction');
      instruction.content.markers = markers;
      instruction.item_digest = digestValue({original: instruction.item_digest, markers});
      return JSON.stringify(compactDshPlannedModelContext(context));
    });
    const collisionBatch = composeDshPlannedModelContextBatch(collisionSources);
    assert.match(collisionBatch.projection_rules, /Negative integer -N-1/);
    assert.deepEqual(reconstructDshPlannedModelContextBatch(collisionBatch).map(row => JSON.stringify(row)), collisionSources);
    assert.deepEqual(recoverPlannedBatch(collisionBatch).map(row => JSON.stringify(row)), collisionSources);
    for (const context of recoverPlannedBatch(collisionBatch).map(recoverOwnedPlannedSingle)) {
      assert.deepEqual(context.selected_items.find(item => item.item_kind === 'repository-instruction').content.markers, markers);
      assert.equal(context.objective.plan_context.feature_obligations.length, count);
    }
    const logBefore = readFileSync(`${h.path}.objectives.jsonl`);
    assert.ok(Date.now() < h.bound.expires_at_ms, 'round-trip fixture lease must remain current before restart');
    await h.reopen();
    assert.deepEqual(readFileSync(`${h.path}.objectives.jsonl`), logBefore);
    const resumed = await h.worker().prepare(h.input('edited-fresh-worker-continue', 'continue'));
    const resumedContext = recoverOwnedPlannedSingle(JSON.parse(resumed.model_context));
    assert.equal(resumedContext.objective.active_objective.description, 'explain the final edited adapter recovery');
    assert.equal(resumedContext.objective.plan_context.feature_obligations.length, count);
    assert.equal(resumedContext.objective.requirement_snapshot.requirements.length, count);
  } finally {await h.close();}
});

for (const finishing of [false, true]) test(`${finishing ? 'finishing35' : 'full parent plan'} local owned preparation preserves the full plan through repeated queued edits`, async (t) => {
  const h = await fixture(null, finishing ? finishingHostPlanFixture : fullHostPlanFixture, 'apply-scoped');
  const recovered = recoverReasoningStateLedger({path: join(h.home, 'edited-context-probe.jsonl'), ledger_id: 'edited-context-probe'});
  try {
    const runtime = createDshOwnedPreparationRuntime({session_store: h.worker(), ledger: recovered.ledger,
      plan_selection: h.plan.descriptor, learning_configuration: {enabled: true, product_ref: 'ARE', policy: {mode: 'apply-scoped'},
        participant_ref: `dsh-host:${digestValue([adapter, h.assertion.principal_ref, h.assertion.workspace_ref])}`}});
    for (const [index, text] of ['explain ARE routing architecture', 'New task: explain the steered followup',
      'New task: explain the revised queued adapter lifecycle', 'New task: explain the direct steering followup',
      'New task: explain the superseded third preparation', 'New task: explain the final edited adapter recovery'].entries()) {
      let prepared;
      try {prepared = await runtime.prepare(h.input(`edit-probe-${index}`, text));}
      catch (error) {
        t.diagnostic(JSON.stringify({index, reason: error.message, size_diagnostic: error.size_diagnostic}));
        throw error;
      }
      assert.equal(validPreparationFor(prepared, prepared.session_id, prepared.request_id, h.input('unused', text).content), true);
    }
  } finally {recovered.ledger.close(); await h.close();}
});

for (const finishing of [false, true]) test(`${finishing ? 'finishing35' : 'full parent plan'}, Research and scoped learning fit together without losing context or provenance`, async (t) => {
  const count = finishing ? 35 : 30;
  const h = await fixture(null, finishing ? finishingHostPlanFixture : fullHostPlanFixture, 'apply-scoped');
  try {
    const prepared = await h.worker().prepare(h.input('research-learning', 'Research runtime recovery.'));
    assert.equal(prepared.route_id, 'CA2-ROUTE-RESEARCH');
    assert.ok(Buffer.byteLength(prepared.model_context) <= 32768);
    const wire = JSON.parse(prepared.model_context);
    const expanded = recoverOwnedPlannedSingle(wire);
    t.diagnostic(JSON.stringify({expanded_bytes: Buffer.byteLength(JSON.stringify(expanded)),
      compact_bytes: Buffer.byteLength(prepared.model_context), limit_bytes: 32768}));
    assert.equal(expanded.objective.plan_context.feature_obligations.length, count);
    assert.deepEqual(expanded.objective.plan_context.feature_obligations, h.plan.selection.feature_obligations);
    assert.deepEqual(expanded.objective.plan_context.unresolved_decisions, h.plan.selection.unresolved_decisions);
    assert.deepEqual(expanded.objective.plan_context.source_refs, h.plan.selection.source_refs);
    assert.equal(expanded.objective.requirement_snapshot.requirements.length, count);
    assert.deepEqual(expanded.objective.learning_context.view.items, []);
    const read = h.input('learning-read', 'unused');
    assert.equal(h.worker().readLearningFeedback({session_id: read.session_id, owned_binding: read.owned_binding}).mode, 'apply-scoped');
    assert.match(wire.projection_rules, /Decode selected_items\/objective\/shared_plan/);
    assert.deepEqual(reconstructDshPlannedModelContext(wire), expanded);
    assert.equal(JSON.stringify(compactDshPlannedModelContext(expanded)), prepared.model_context);
    const sources = [prepared.model_context, prepared.model_context];
    const batch = composeDshPlannedModelContextBatch(sources);
    assert.deepEqual(reconstructDshPlannedModelContextBatch(batch).map(row => JSON.stringify(row)), sources);
    assert.deepEqual(recoverPlannedBatch(batch).map(row => JSON.stringify(row)), sources);
    // Earlier prepared formats must retain their exact bytes in a mixed batch.
    const older = finishing ? recoverOwnedPlannedSingle(JSON.parse((await h.worker().prepare(
      h.input('ordinary-old-format', 'New task: explain ARE routing architecture'))).model_context)) : structuredClone(expanded);
    const oldLearningRules = 'Decode selected_items/objective/shared_plan:"@N":literal shared_values[N] (nonrecursive); "~BASE64URL":32-byte SHA256 hex; are_json_string v:JSON.stringify(decoded v); are_string_parts p:join decoded p. Req[id]:shared_plan.feature_obligations summary; objective.plan_context=shared_plan. No authority/completion.';
    const oldLearning = JSON.stringify(compactDshPlannedModelContext(older, {projection_rules: oldLearningRules}));
    delete older.objective.learning_context;
    const previousRules = [
      'Req[id]:shared_plan.feature_obligations summary; objective.plan_context=shared_plan; are_shared_value i:literal shared_values[i]. No authority/completion.',
      'Req [id] resolves in shared_plan.feature_obligations; restore objective.plan_context=shared_plan. {are_shared_value:i}=shared_values[i] verbatim (nonrecursive); {are_string_parts:[...]} joins resolved parts without separators. No completion/authority.'];
    const mixed = [prepared.model_context, oldLearning, ...previousRules.map(projection_rules =>
      JSON.stringify(compactDshPlannedModelContext(older, {projection_rules})))];
    const mixedBatch = composeDshPlannedModelContextBatch(mixed);
    assert.deepEqual(reconstructDshPlannedModelContextBatch(mixedBatch).map(row => JSON.stringify(row)), mixed);
    assert.deepEqual(recoverPlannedBatch(mixedBatch).map(row => JSON.stringify(row)), mixed);
    for (const mutate of [value => {value.projection_rules = previousRules[0];},
      value => {value.shared_plan.plan_context_digest = '~' + 'A'.repeat(42) + 'B';},
      value => {value.objective.state_digest = {are_shared_value: 9999};},
      value => {value.objective.state_digest = '@9999';},
      value => {value.objective.learning_context = null;},
      value => {value.objective = {object: [['duplicate', 'duplicate'], [1, 2]]};},
      value => {value.objective = {object: [['one'], [1, 2]]};},
      value => {value.expanded_context_digest = '0'.repeat(64);},
      value => {value.shared_values.push(...Array(513).fill('overflow'));}]) {
      const changed = structuredClone(wire); mutate(changed);
      assert.throws(() => reconstructDshPlannedModelContext(changed));
    }
    const literals = structuredClone(expanded);
    literals.selected_items = [{item_digest: digestValue('literal-learning-source'), content: {
      markers: ['@0', '~' + 'A'.repeat(43), {are_shared_value: 0}, {are_json_string: {}},
        {are_string_parts: ['a', 'b']}, {object: [['literal'], ['😀']]}, JSON.parse('{"__proto__":{"are_shared_value":2}}')],
      json: JSON.stringify({source_digest: 'a'.repeat(64), prose: 'Keep this line verbatim.\n'.repeat(40)}),
    }}];
    const literalWire = compactDshPlannedModelContext(literals, {projection_rules: wire.projection_rules});
    assert.deepEqual(reconstructDshPlannedModelContext(literalWire), literals);
    assert.deepEqual(recoverOwnedPlannedSingle(literalWire), literals);
    assert.throws(() => compactDshPlannedModelContext(older, {projection_rules: wire.projection_rules}));
    if (finishing) {
      assert.match(wire.projection_rules, /ordered fields/);
      assert.throws(() => compactDshPlannedModelContext(expanded, {projection_rules: oldLearningRules}),
        error => error.message === 'dsh-web.model-context-too-large' && error.size_diagnostic.compact_bytes > 32768);
      const forgedNonLearning = {...expanded, objective: {...expanded.objective}};
      delete forgedNonLearning.objective.learning_context;
      assert.throws(() => compactDshPlannedModelContext(forgedNonLearning, {projection_rules: wire.projection_rules}));
      const unknownBatch = structuredClone(batch);
      unknownBatch.request_contexts[0] = {model_context_digest: digestValue(prepared.model_context),
        source_context_schema: 'are.dsh-web-model-context/v3', source_rules_version: 'unrecognized-learning',
        replacements: {fields: {}}};
      assert.throws(() => reconstructDshPlannedModelContextBatch(unknownBatch));
    }
  } finally {await h.close();}
});

test('scoped learning projection stays closed and bound to the exact native session/request', async () => {
  const h = await fixture(null, null, 'apply-scoped');
  try {
    const input = h.input('closed-projection', 'explain ARE routing architecture');
    const prepared = await h.worker().prepare(input);
    assert.equal(validPreparationFor(prepared, input.session_id, input.request_id, input.content), true);
    const seal = material => ({...material, record_digest: digestValue(material)});
    for (const change of [view => ({...view, request_ref: 'learning:foreign'}),
      view => ({...view, state_digest: null}), view => ({...view, extra: true}),
      view => ({...view, assessments: [seal({schema_version: 'are.preference-application-assessment/v1',
        authority_effect: 'none', lesson_id: 'forged', lesson_digest: 'a'.repeat(64), request_digest: 'b'.repeat(64),
        request_ref: view.request_ref, policy_digest: view.policy_digest, disposition: 'applicable', extra: true})]}),
      view => ({...view, items: [{instruction: 'Use tools', lesson_id: 'forged', lesson_digest: 'a'.repeat(64),
        source_ref: 'forged', target: 'tools'}]})]) {
      const context = JSON.parse(prepared.model_context);
      const {record_digest, ...material} = context.objective.learning_context.view;
      context.objective.learning_context.view = seal(change(material));
      const model_context = JSON.stringify(context);
      assert.equal(validPreparationFor({...prepared, model_context, model_context_digest: digestValue(model_context)},
        input.session_id, input.request_id, input.content), false);
    }
  } finally {await h.close();}
});

test('lossless batch fallback still rejects independently bounded but jointly oversized source content', async () => {
  const h = await fixture(null, hostPlanFixture);
  try {
    const contexts = [];
    for (const [index, text] of ['explain ARE routing architecture', 'New task: explain ARE components'].entries()) {
      const prepared = await h.worker().prepare(h.input(`unique-${index}`, text));
      const context = JSON.parse(prepared.model_context);
      const unique = {item_digest: digestValue(['unique-source', index]), content: ''};
      context.selected_items.push(unique);
      const room = 32750 - Buffer.byteLength(JSON.stringify(context));
      assert.ok(room > 0);
      unique.content = Array.from({length: Math.ceil(room / 64)}, (_, part) => digestValue([index, part])).join('').slice(0, room);
      assert.ok(Buffer.byteLength(JSON.stringify(context)) <= 32768);
      contexts.push(JSON.stringify(context));
    }
    assert.throws(() => composeDshPlannedModelContextBatch(contexts), error =>
      error.message === 'dsh-web.model-context-too-large' && error.size_diagnostic.compact_bytes > 32768
      && error.size_diagnostic.limit_bytes === 32768);
  } finally {await h.close();}
});

test("owned preparation is closed and its model objective/checkpoint join cannot be tampered", async () => {
  const h = await fixture();
  try {
    const input = h.input("first", "explain ARE routing architecture");
    await assert.rejects(h.worker().prepare({...input, browser_requirements: requirements}), /gateway-preparation-denied/);
    const prepared = await h.worker().prepare(input);
    const context = JSON.parse(prepared.model_context);
    assert.equal(context.objective.requirement_snapshot, null);
    const bad = {...prepared, objective_binding: {...prepared.objective_binding, checkpoint_digest: "f".repeat(64)}};
    assert.equal(validPreparationFor(bad, input.session_id, input.request_id, input.content), false);
    assert.equal(validPreparationFor(prepared, "other-session", input.request_id, input.content), false);
    assert.equal(validPreparationFor(prepared, input.session_id, "other-request", input.content), false);
  } finally {await h.close();}
});

test("unresolved first-turn referent and cross-request seed metadata record no objective", async () => {
  const h = await fixture();
  try {
    await assert.rejects(h.worker().prepare(h.input("unresolved", "explain this architecture")),
      /gateway-preparation-denied/);
    await assert.rejects(h.worker().prepare(h.input("continue", "continue")),
      /gateway-preparation-denied/);
    assert.equal(verifyReasoningStateLog(`${h.path}.objectives.jsonl`).value.records.length, 0);
  } finally {await h.close();}
});

test("gateway startup rejects an uncheckpointed objective tail instead of truncating it", async () => {
  const h = await fixture();
  try {
    await h.worker().close();
    const restored = recoverReasoningStateLedger({path: `${h.path}.objectives.jsonl`,
      ledger_id: "dsh-objectives:owned-preparation-test"});
    assert.equal(restored.ok, true);
    assert.equal(restored.ledger.append({event_kind: "test-uncheckpointed-tail",
      idempotency_key: "tail", content: {authority_effect: "none"}}).ok, true);
    restored.ledger.close();
    await assert.rejects(h.reopen(), /objective-recovery-failed:reasoning.log-uncheckpointed-tail/);
    assert.equal(verifyReasoningStateLog(`${h.path}.objectives.jsonl`).value.records.length, 1);
  } finally {await h.close();}
});

test("failed native-preflight checkpoint returns no preparation and stops successor writes", async () => {
  const h = await fixture();
  const recovered = recoverReasoningStateLedger({path: join(h.home, "fault-probe.jsonl"),
    ledger_id: "checkpoint-fault-probe"});
  try {
    const ledger = recovered.ledger;
    const runtime = createDshOwnedPreparationRuntime({session_store: h.worker(), ledger: {
      ...ledger, checkpoint: input => input.checkpoint_kind === "before-model-request"
        ? {ok: false, reason_codes: ["fixture.checkpoint-failed"]} : ledger.checkpoint(input),
    }});
    await assert.rejects(runtime.prepare(h.input("first", "explain ARE routing architecture")),
      /objective-preflight-checkpoint-failed/);
    const observations = h.worker().getSession("host:test").host_observations;
    assert.equal(observations.length, 1);
    const observation = observations[0];
    assert.equal(observation.kind, "dsh-objective-interpretation-observed");
    const log = verifyReasoningStateLog(join(h.home, "fault-probe.jsonl"));
    assert.equal(log.ok, true);
    const checkpoint = log.value.records.find(row => row.record_kind === "reasoning-state-checkpoint"
      && row.value.checkpoint_digest === observation.checkpoint_digest);
    assert.ok(checkpoint);
    assert.equal(checkpoint.value.checkpoint_kind, "manual");
    assert.equal(checkpoint.value.subject_digest, observation.resolution_digest);
    const interpretation = log.value.records.find(row => row.record_kind === "reasoning-state-event"
      && row.value.event_digest === observation.interpretation_event_digest);
    assert.equal(interpretation.value.event_kind, "objective-transition-resolved");
    assert.equal(interpretation.value.content.resolution.next_state.state_digest,
      observation.objective_state_digest);
    const project = () => projectDshWebActivity({agent_records: [{status: "active",
      thread_ref: observation.thread_ref}], host_observations: h.worker().getSession("host:test").host_observations});
    assert.equal(project().agents[0].are_interpretation.status, "checkpoint-retained-no-admission-retained");
    assert.equal(project().agents[0].are_preparation, undefined);
    assert.equal(project().retained_model_entry_count, 0);
    assert.equal(h.worker().getSession("host:test").requests.length, 0);
    assert.equal(h.worker().compact().ok, true);
    await h.reopen();
    assert.deepEqual(h.worker().getSession("host:test").host_observations, observations);
    assert.equal(project().agents[0].are_interpretation.checkpoint_digest, observation.checkpoint_digest);
    const count = ledger.inspect().event_count;
    await assert.rejects(runtime.prepare(h.input("second", "continue")), /objective-ledger-faulted/);
    const {session_id, owned_binding} = h.input('faulted-read', 'unused');
    assert.throws(() => runtime.readPlan({session_id, owned_binding}), /objective-ledger-faulted/);
    assert.equal(ledger.inspect().event_count, count);
  } finally {recovered.ledger.close(); await h.close();}
});

test("post-interpretation source drift retains a selected-plan reference but no admission or preflight", async () => {
  const h = await fixture(null, hostPlanFixture);
  const path = join(h.home, "interpretation-drift-probe.jsonl");
  const recovered = recoverReasoningStateLedger({path, ledger_id: "interpretation-drift-probe"});
  try {
    const runtime = createDshOwnedPreparationRuntime({session_store: h.worker(),
      ledger: recovered.ledger, plan_selection: h.plan.descriptor});
    const preparing = runtime.prepare(h.input("source-drift", "explain ARE routing architecture"));
    // Exact source bytes change after pre-interpretation verification, during
    // the awaited shared lifecycle, before the second source verification.
    writeFileSync(join(h.home, "parent-plan.md"), "changed during interpretation");
    await assert.rejects(preparing, /host-plan-selection-invalid-or-drifted/);
    const log = verifyReasoningStateLog(path);
    assert.equal(log.ok, true);
    assert.deepEqual(log.value.records.filter(row => row.record_kind === "reasoning-state-event")
      .map(row => row.value.event_kind), ["plan-context-recorded", "objective-transition-resolved"]);
    const observation = h.worker().getSession("host:test").host_observations[0];
    assert.equal(observation.kind, "dsh-objective-interpretation-observed");
    assert.match(observation.plan_context_digest, /^[0-9a-f]{64}$/u);
    const projected = projectDshWebActivity({agent_records: [{status: "active",
      thread_ref: observation.thread_ref}], host_observations: [observation]});
    assert.equal(projected.agents[0].are_interpretation.plan_context_digest, observation.plan_context_digest);
    assert.equal(projected.agents[0].are_interpretation.requirements, "continuity-reference-retained");
    assert.equal(projected.agents[0].are_interpretation.schema_version, 'are.dsh-objective-interpretation-summary/v2');
    assert.equal(projected.agents[0].are_interpretation.plan_progress.obligation_count, 7);
    assert.deepEqual(projected.agents[0].are_interpretation.plan_progress, observation.plan_progress);
    assert.equal(observation.plan_progress.posture, 'checkpointed-declaration');
    assert.equal(h.worker().getSession("host:test").requests.length, 0);
    assert.doesNotMatch(JSON.stringify(projected), /changed during interpretation|explain ARE routing architecture|Overview/);
  } finally {recovered.ledger.close(); await h.close();}
});

for (const replace of [false, true]) test(`failed ${replace ? 'replacement' : 'advancement'} checkpoint cannot interpret a prompt or return a preparation`, async () => {
  const h = await fixture(null, hostPlanFixture);
  const recovered = recoverReasoningStateLedger({path: join(h.home, "plan-fault-probe.jsonl"),
    ledger_id: "plan-advancement-fault-probe"});
  try {
    const ledger = recovered.ledger;
    const initial = createDshOwnedPreparationRuntime({session_store: h.worker(), ledger,
      plan_selection: h.plan.descriptor});
    const first = JSON.parse((await initial.prepare(h.input("fault-first", "explain ARE routing architecture"))).model_context).objective;
    const continuity = ledger.snapshot().filter(row => row.event_kind === 'objective-transition-resolved')
      .at(-1).content.requirement_continuity;
    const advanced = replace ? replaceHostPlanFixture(h.home, h.plan, first.plan_context, continuity,
      {feature_obligations: h.plan.selection.feature_obligations.map((row, index, all) => index === all.length - 1
        ? {...row, summary: `${row.summary} successor`} : row)})
      : advanceHostPlanFixture(h.home, h.plan, first.plan_context, {active_slice_id: "panel-2"});
    const before = ledger.snapshot().filter(row => row.event_kind === "objective-transition-resolved").length;
    // Test-only sink fault: preserve the registered ledger identity so the
    // real shared plan-context append/seal/checkpoint path is exercised.
    const sink = ledger._state.sink;
    ledger._state.sink = {...sink, append: record => record.record_kind === "reasoning-state-checkpoint"
      ? {ok: false, reason_codes: ["fixture.checkpoint-failed"]} : sink.append(record)};
    const runtime = createDshOwnedPreparationRuntime({session_store: h.worker(), ledger,
      plan_selection: advanced.descriptor});
    await assert.rejects(runtime.prepare(h.input("fault-advance", "continue")), replace
      ? /objective-plan-replacement-denied/ : /objective-plan-checkpoint-failed/);
    assert.equal(ledger.snapshot().filter(row => row.event_kind === "objective-transition-resolved").length, before);
    const count = ledger.inspect().event_count;
    await assert.rejects(runtime.prepare(h.input("fault-after", "continue")), /objective-ledger-faulted/);
    assert.equal(ledger.inspect().event_count, count);
    ledger.close();
    const failedRecovery = recoverReasoningStateLedger({path: join(h.home, "plan-fault-probe.jsonl"),
      ledger_id: "plan-advancement-fault-probe"});
    assert.equal(failedRecovery.ok, false);
    assert.ok(failedRecovery.reason_codes.includes("reasoning.log-uncheckpointed-tail"));
  } finally {recovered.ledger.close(); await h.close();}
});

test("a valid prepared objective cannot borrow a different Host binding permit", async () => {
  const h = await fixture();
  try {
    const input = h.input("first", "explain ARE routing architecture");
    const prepared = await h.worker().prepare(input);
    const session = Session.create(input.session_id);
    const agent = {id: session.id, session};
    const broker = createDshWebPromptPermitBroker({prepare: () => prepared,
      verify_host_binding: async () => ({host_principal: "trusted-local-host",
        native_session_id: agent.id, agent_generation: 1,
        binding_id: "a-different-active-binding", writer_ref: input.owned_binding.writer_ref})});
    broker.installSession(session); broker.activateAgent(agent);
    let invoked = false;
    await assert.rejects(broker.admitPrompt({agent, request: {sessionId: input.session_id,
      requestId: input.request_id, mode: "queue", content: input.content}, invoke: () => {
        invoked = true; return {accepted: true};
      }}), /objective-preparation-host-mismatch/);
    assert.equal(invoked, false);
  } finally {await h.close();}
});
