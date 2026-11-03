import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {digestValue} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {createFileGatewaySessionStore} from '../../codex-app-server-wrapper/src/gateway-session-store.mjs';
import {createGatewayBackedConversationBindingContract} from '../../codex-app-server-wrapper/src/conversation-binding-contract.mjs';
import {recoverReasoningStateLedger, verifyReasoningStateLog} from '../../reasoning-state-runtime/index.mjs';
import {createDshOwnedPreparationRuntime} from '../src/web-owned-preparation.mjs';
import {validPreparationFor} from '../src/web-prompt-permit.mjs';
import {validDshIntentRecord} from '../src/web-owned-intent.mjs';
import {captureDshOwnedProviderBindings} from '../src/web-owned-provider-bindings.mjs';
import {buildDshWebHostLearningConfiguration} from '../bin/are-dsh-web-host.mjs';
import {materializeIntentContract, projectIntentInspection, materializeUserControlProfile} from '../../request-intent-runtime/index.mjs';
import {loadVerifiedRepositoryRuntimeBundle} from '../../codex-app-server-wrapper/src/repository-runtime-bundle.mjs';
import {fileURLToPath} from 'node:url';

const adapter = 'deepseek-harness-web/are-v1';
async function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'are-dsh-intent-owner-'));
  const path = join(home, 'objectives.jsonl'), id = 'intent-owner-fixture';
  const store = createFileGatewaySessionStore({path: join(home, 'gateway.jsonl'), store_id: id});
  let ledger;
  const recover = () => {const r = recoverReasoningStateLedger({path, ledger_id: id}); assert.equal(r.ok, true); return r.ledger;};
  ledger = recover();
  t.after(() => {try {ledger.close();store.close();} finally {rmSync(home, {recursive: true, force: true});}});
  const host = {}, session_id = 'native-session-a', consumer_id = 'queue-owner';
  const assertion = {backend_adapter_id: adapter, backend_thread_ref: digestValue({adapter, session_id}),
    principal_kind: 'local-host', principal_ref: digestValue({adapter, workspace: home, preset_id: 'are-read-only'}),
    workspace_ref: digestValue({workspace: home, preset_id: 'are-read-only'}), host_instance_ref: digestValue('host'),
    client_instance_ref: digestValue('client'), writer_ref: digestValue('writer'), creation_receipt_digest: digestValue('creation')};
  store.append({event_kind: 'session-started', consumer_id, content: {lane: 'interaction-bound',
    backend_adapter_id: adapter, resume_token_digest: digestValue('capability')}});
  store.append({event_kind: 'thread-bound', consumer_id, content: {thread_ref: `backend-thread:${assertion.backend_thread_ref}`}});
  const bindings = createGatewayBackedConversationBindingContract({session_store: store, consumer_id,
    verify_host_context: ctx => ctx === host ? assertion : null, verify_release: () => null});
  const bound = await bindings.bindNewThread({host_context: host, ttl_ms: 60000});
  await bindings.activate({binding_id: bound.binding_id, host_context: host});
  const owner = buildDshWebHostLearningConfiguration({workspace: home, mode: 'observe'}).participant_ref;
  const seen = [];
  const callbacks = {
    objective_provider: input => ({transition: 'new', objective: {description: 'explain ARE routing architecture'},
      evidence_span: {start: 0, end: input.request.length}}),
    intent_provider: (input, options) => {seen.push({kind: 'intent', input, options}); return {
      objective: input.objective_hint, target: 'routing explanation', disposition: 'act',
      construction_directives: [{instruction: 'keep the ownership distinction explicit', posture: 'structural', render_verbatim: false}],
      surface_requirements: ['explain the gateway boundary'], assumptions: [], unresolved_questions: []};},
    correction_provider: (input, options) => {seen.push({kind: 'correction', input, options}); return 'omitted-constraint';},
  };
  const provider_bindings = () => new Map([[owner, {lane: 'interaction-bound', providers: callbacks}]]);
  const input = (request_id, text = 'Could you explain ARE routing architecture?') => ({session_id, request_id,
    content: [{type: 'text', text}], owned_binding: {consumer_id, binding_id: bound.binding_id, generation: 1, writer_ref: assertion.writer_ref}});
  return {home, path, store, callbacks, seen, input, bindings, bound, host, owner, get ledger() {return ledger;},
    runtime: options => createDshOwnedPreparationRuntime({session_store: store, ledger, provider_bindings: provider_bindings(), ...options}),
    restart() {ledger.close();ledger = recover();}, provider_bindings};
}
const records = h => h.ledger.snapshot().filter(row => row.event_kind === 'dsh-owned-intent-recorded');

test('real DSH intent is checkpointed, bound into admission and recovered as the exact correction predecessor', async t => {
  const h = await fixture(t), runtime = h.runtime();
  const first = await runtime.prepare(h.input('intent-first'));
  assert.equal(validPreparationFor(first, 'native-session-a', 'intent-first', h.input('intent-first').content), true);
  const initial = records(h)[0], view = JSON.parse(first.model_context).objective.intent_context;
  assert.equal(validDshIntentRecord(view.record), true);
  assert.equal(view.event_digest, initial.event_digest);
  assert.equal(view.record.previous_event_digest, null);
  assert.equal(h.seen.length, 1); assert.equal(h.seen[0].options.signal instanceof AbortSignal, true);
  assert.equal(h.seen[0].input.request, h.input('intent-first').content[0].text);
  assert.equal(h.seen[0].input.route_candidate, first.route_id);
  h.restart();
  const secondInput = h.input('intent-second', 'Please clarify the routing boundary.');
  const second = await h.runtime().prepare(secondInput), successor = records(h)[1];
  assert.equal(validPreparationFor(second, secondInput.session_id, secondInput.request_id, secondInput.content), true);
  assert.equal(successor.content.previous_event_digest, initial.event_digest);
  assert.equal(successor.content.reflection.correction_kind, 'omitted-constraint');
  assert.equal(successor.content.intent_contract.predecessor_contract_digest, initial.content.intent_contract.intent_contract_digest);
  assert.equal(h.seen[1].kind, 'correction');
  assert.equal(h.seen[1].input.previous_contract.intent_contract_digest, initial.content.intent_contract.intent_contract_digest);
  assert.equal(h.seen[2].input.reasoning_epoch_digest,
    h.ledger.checkpoints().find(cp => cp.checkpoint_digest === view.checkpoint_digest).epoch_digest);
  const before = h.seen.length;
  await assert.rejects(h.runtime().prepare(secondInput), /preparation-denied/);
  assert.equal(h.seen.length, before);
  assert.equal(verifyReasoningStateLog(h.path).ok, true);
  const inspection = runtime.inspectProviderBindings();
  assert.equal(inspection.profile_features.intent_compilation_enabled, true);
  assert.equal(inspection.consumers[0].explicit_providers.length, 3);
});

test('closed admission refuses resealed mismatched intent, request, objective, scope and missing projection joins', async t => {
  const h = await fixture(t), request = h.input('intent-closed'), prepared = await h.runtime().prepare(request);
  for (const mutate of [
    c => {c.objective.intent_context.record.intent_contract.target = 'unverified';},
    c => {c.objective.intent_context.record.request_ref += '-wrong';},
    c => {c.objective.intent_context.record.identity.scope_ref = 'other-scope';},
    c => {c.objective.intent_context.record.intent_contract.objective = 'unrelated';},
    c => {delete c.objective.intent_context;},
  ]) {
    const changed = JSON.parse(JSON.stringify(prepared)), context = JSON.parse(changed.model_context); mutate(context);
    changed.model_context = JSON.stringify(context);
    // Recompute transport digest: structural/request/objective joins must still refuse.
    const {createHash} = await import('node:crypto');
    changed.model_context_digest = createHash('sha256').update(JSON.stringify(changed.model_context)).digest('hex');
    assert.equal(validPreparationFor(changed, request.session_id, request.request_id, request.content), false);
  }
});

test('retained intent cannot disappear into an objective-only or absent provider profile after restart', async t => {
  const h = await fixture(t); await h.runtime().prepare(h.input('retain-profile')); h.restart();
  for (const provider_bindings of [null, new Map([[h.owner, {lane: 'interaction-bound',
    providers: {objective_provider: h.callbacks.objective_provider}}]])]) {
    assert.throws(() => h.runtime({provider_bindings}), /retained-configuration-required/);
  }
});

test('an uncheckpointed latest intent tail is refused without adopting an older valid predecessor', async t => {
  const h = await fixture(t); await h.runtime().prepare(h.input('tail-first'));
  const prior = records(h)[0], {record_digest: ignored, ...material} = prior.content;
  const pair = JSON.parse(prior.content.request_ref.slice('dsh-objective:'.length)); pair[1] = 'tail-unsealed';
  const request_ref = 'dsh-objective:' + JSON.stringify(pair);
  const intent_contract = materializeIntentContract({...material.intent_contract, request_ref});
  const inspection = projectIntentInspection({contract: intent_contract, control_profile: materializeUserControlProfile({}), reflection: null}).value;
  const bad = {...material, previous_event_digest: prior.event_digest, request_ref, intent_contract, inspection};
  const record = {...bad, record_digest: digestValue(bad)};
  assert.equal(validDshIntentRecord(record), true);
  const result = h.ledger.append({event_kind: 'dsh-owned-intent-recorded', content: record});
  assert.equal(result.ok, true);
  assert.throws(() => h.runtime(), /tail-uncheckpointed/);
  h.ledger.close();
  const recovered = recoverReasoningStateLedger({path: h.path, ledger_id: 'intent-owner-fixture'});
  assert.equal(recovered.ok, false); // Underlying fsync owner refuses the tail before DSH too.
});

for (const [name, provider] of [
  ['throwing provider', () => {throw Error('private-detail');}],
  ['wrong objective', () => ({objective: 'unrelated task', target: 'response', disposition: 'act'})],
  ['ask disposition', input => ({objective: input.objective_hint, target: 'response', disposition: 'ask', unresolved_questions: ['Which target?']})],
  ['oversized intent', input => ({objective: input.objective_hint, target: 'x'.repeat(17000), disposition: 'act'})],
]) test(`${name} blocks preparation without an intent checkpoint or fallback`, async t => {
  const h = await fixture(t); h.callbacks.intent_provider = provider;
  await assert.rejects(h.runtime().prepare(h.input('intent-denied')), /intent-/);
  assert.equal(records(h).length, 0);
});

test('one bounded intent/correction deadline aborts the callback and leaves no successor intent', async t => {
  const h = await fixture(t); let signal;
  h.callbacks.intent_provider = (input, options) => {signal = options.signal; return new Promise(() => {});};
  await assert.rejects(h.runtime({provider_timeout_ms: 20}).prepare(h.input('intent-deadline')), /intent-deadline/);
  assert.equal(signal.aborted, true); assert.equal(records(h).length, 0);
});

test('withdrawing the writer during intent interpretation returns no preparation or intent record', async t => {
  const h = await fixture(t), original = h.callbacks.intent_provider;
  h.callbacks.intent_provider = async (input, options) => {
    await h.bindings.drain({binding_id: h.bound.binding_id, host_context: h.host}); return original(input, options);
  };
  await assert.rejects(h.runtime().prepare(h.input('intent-drain')), /binding-not-current/);
  assert.equal(records(h).length, 0);
});

test('partial intent checkpoint failure faults successors before sources or any repeated callback', async t => {
  const h = await fixture(t);
  const actual = h.ledger, wrapped = {...actual, checkpoint(input) {
    const epoch = actual.getEpoch(input.epoch.epoch_digest);
    if (actual.snapshot().some(row => row.event_kind === 'dsh-owned-intent-recorded'
      && epoch.event_digests.includes(row.event_digest))) return {ok: false};
    return actual.checkpoint(input);
  }};
  const runtime = h.runtime({ledger: wrapped});
  await assert.rejects(runtime.prepare(h.input('checkpoint-fault')), /intent-checkpoint-failed/);
  assert.equal(records(h).length, 1); const count = h.ledger.snapshot().length, calls = h.seen.length;
  await assert.rejects(runtime.prepare(h.input('checkpoint-successor')), /intent-ledger-faulted/);
  assert.equal(h.seen.length, calls); assert.equal(h.ledger.snapshot().length, count);
});

test('a valid checkpoint cannot hide a foreign retained intent predecessor', async t => {
  const h = await fixture(t); await h.runtime().prepare(h.input('chain-first'));
  const prior = records(h)[0], {record_digest: ignored, ...material} = prior.content;
  const pair = JSON.parse(material.request_ref.slice('dsh-objective:'.length)); pair[1] = 'chain-forged';
  const request_ref = 'dsh-objective:' + JSON.stringify(pair);
  const intent_contract = materializeIntentContract({...material.intent_contract, request_ref});
  const inspection = projectIntentInspection({contract: intent_contract, control_profile: materializeUserControlProfile({}), reflection: null}).value;
  const fields = {...material, request_ref, intent_contract, inspection, previous_event_digest: '0'.repeat(64)};
  const record = {...fields, record_digest: digestValue(fields)};
  assert.equal(validDshIntentRecord(record), true);
  const event = h.ledger.append({event_kind: 'dsh-owned-intent-recorded', content: record}).event;
  const epoch = h.ledger.seal({event_digests: [event.event_digest], consumer_ref: record.identity.consumer_ref, request_ref});
  assert.equal(h.ledger.checkpoint({checkpoint_kind: 'manual', epoch: epoch.value, subject_digest: digestValue(record)}).ok, true);
  h.restart(); assert.throws(() => h.runtime(), /retained-predecessor-invalid/);
});

test('source verification is checked again after the intent callback, even when the snapshot digest is unchanged', async t => {
  const h = await fixture(t), original = h.callbacks.intent_provider;
  let invalid = false;
  h.callbacks.intent_provider = (input, options) => {invalid = true; return original(input, options);};
  const load_sources = () => {
    const loaded = loadVerifiedRepositoryRuntimeBundle(fileURLToPath(new URL('../../codex-app-server-wrapper/profiles/repository-runtime-v1.json', import.meta.url)));
    return invalid ? {...loaded, ok: false} : loaded;
  };
  await assert.rejects(h.runtime({load_sources}).prepare(h.input('source-withdrawn')), /sources-changed/);
  assert.equal(records(h).length, 0);
});

test('captured three-callback profile is mutation-isolated and semantic completion remains unsupported', async t => {
  const h = await fixture(t), map = h.provider_bindings(), capture = captureDshOwnedProviderBindings(map);
  const original = h.callbacks.intent_provider; h.callbacks.intent_provider = () => {throw Error('mutated');}; map.clear();
  assert.equal(capture.intentProviders(h.owner).intent_provider, original);
  assert.equal(capture.intentProviders('other'), null);
  assert.throws(() => captureDshOwnedProviderBindings(new Map([[h.owner, {lane: 'interaction-bound',
    providers: {...h.callbacks, semantic_input_provider: () => ({})}}]])), /bindings-invalid/);
});

test('Observe preparation retains the actual compiled contract instead of the objective-only learning substitute', async t => {
  const h = await fixture(t), learning_configuration = buildDshWebHostLearningConfiguration({workspace: h.home, mode: 'observe'});
  const prepared = await h.runtime({learning_configuration}).prepare(h.input('intent-observe'));
  const record = records(h)[0].content;
  const learning = h.ledger.snapshot().find(row => row.event_kind === 'dsh-learning-preparation').content;
  assert.equal(learning.intent_contract.intent_contract_digest, record.intent_contract.intent_contract_digest);
  assert.equal(learning.intent_contract.construction_directives.length, 1);
  assert.equal(prepared.authority_effect, 'none');
});
