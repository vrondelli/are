import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {digestValue} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {createFileGatewaySessionStore} from '../../codex-app-server-wrapper/src/gateway-session-store.mjs';
import {createGatewayBackedConversationBindingContract} from '../../codex-app-server-wrapper/src/conversation-binding-contract.mjs';
import {recoverReasoningStateLedger, verifyReasoningStateLog} from '../../reasoning-state-runtime/index.mjs';
import {compileSemanticInputCapsule, loadSemanticInputProfile} from '../../semantic-input-runtime/index.mjs';
import {createDshOwnedPreparationRuntime} from '../src/web-owned-preparation.mjs';
import {dshNativeAnswerEvidence} from '../src/web-history-projection.mjs';
import {buildDshWebHostLearningConfiguration} from '../bin/are-dsh-web-host.mjs';
import {createDshOwnedSemanticRuntime} from '../src/web-owned-semantic.mjs';
import {captureDshOwnedProviderBindings} from '../src/web-owned-provider-bindings.mjs';

const root = fileURLToPath(new URL('../../../../../../', import.meta.url));
const loaded = loadSemanticInputProfile(fileURLToPath(new URL('../../codex-app-server-wrapper/test/fixtures/semantic/profile.json', import.meta.url)), root);
assert.equal(loaded.ok, true);
const compiled = compileSemanticInputCapsule(loaded.value); assert.equal(compiled.ok, true);
const capsule = compiled.value;
const configuration = {enabled: true, trigger: 'turn/end', provider_timeout_ms: 2000};
const clone = v => JSON.parse(JSON.stringify(v));
function supplied() {
  const value = {purchase_age_days: 12, purchase_amount: 75, receipt_present: true, fraud_hold: false, final_sale: false};
  const source_digest = digestValue(value);
  return {owner_ref: 'commerce-policy-owner@local', created_at: '2026-07-23T12:00:00.000Z', as_of: '2026-07-23T12:05:00.000Z',
    observation_sources: [{source_ref: 'fixture://wrapper/refund-case', value, digest: source_digest}],
    observation_candidates: Object.entries(value).map(([field, v], index) => ({schema_version: 'are.observation-candidate/v1',
      candidate_id: `wrapper:candidate:${index}`, field, value: v, issuer_ref: 'commerce-policy-owner@local',
      source_ref: 'fixture://wrapper/refund-case', source_digest, validator_ref: 'wrapper-fixture-validator@1',
      temporal_scope: {observed_at: '2026-07-23T12:05:00.000Z'}, proposed_posture: 'admitted'})),
    challenge_state: {required_lanes: [{lane_id: 'owner-policy-challenge', status: 'closed', attempt_count: 1}]}};
}
async function fixture(t, callback = supplied) {
  const home = mkdtempSync(join(tmpdir(), 'are-dsh-semantic-owner-'));
  const path = join(home, 'reasoning.jsonl'), id = 'semantic-owner-fixture';
  const store = createFileGatewaySessionStore({path: join(home, 'gateway.jsonl'), store_id: id});
  const recover = () => {const r = recoverReasoningStateLedger({path, ledger_id: id}); assert.equal(r.ok, true); return r.ledger;};
  let ledger = recover();
  t.after(() => {try {ledger.close(); store.close();} finally {rmSync(home, {recursive: true, force: true});}});
  const adapter = 'deepseek-harness-web/are-v1', session_id = 'semantic-session', consumer_id = 'queue-owner', host = {};
  const assertion = {backend_adapter_id: adapter, backend_thread_ref: digestValue({adapter, session_id}),
    principal_kind: 'local-host', principal_ref: digestValue({adapter, workspace: home, preset_id: 'are-read-only'}),
    workspace_ref: digestValue({workspace: home, preset_id: 'are-read-only'}), host_instance_ref: digestValue('host'),
    client_instance_ref: digestValue('client'), writer_ref: digestValue('writer'), creation_receipt_digest: digestValue('creation')};
  store.append({event_kind: 'session-started', consumer_id, content: {lane: 'interaction-bound', backend_adapter_id: adapter,
    resume_token_digest: digestValue('capability')}});
  const thread_ref = `backend-thread:${assertion.backend_thread_ref}`;
  store.append({event_kind: 'thread-bound', consumer_id, content: {thread_ref}});
  const bindings = createGatewayBackedConversationBindingContract({session_store: store, consumer_id,
    verify_host_context: ctx => ctx === host ? assertion : null, verify_release: () => null});
  const bound = await bindings.bindNewThread({host_context: host, ttl_ms: 60000});
  await bindings.activate({binding_id: bound.binding_id, host_context: host});
  const owner = buildDshWebHostLearningConfiguration({workspace: home, mode: 'observe'}).participant_ref;
  const seen = [];
  const callbacks = {objective_provider: input => ({transition: 'new', objective: {description: 'Research refund eligibility'},
    evidence_span: {start: 0, end: input.request.length}}), semantic_input_provider: (input, options) => {
      seen.push({input, options}); return callback(input, options);}};
  const input = (request_id = 'semantic-prompt', text = 'Research refund eligibility.') => ({session_id, request_id,
    content: [{type: 'text', text}], owned_binding: {consumer_id, binding_id: bound.binding_id, generation: 1, writer_ref: assertion.writer_ref}});
  const runtime = (options = {}) => createDshOwnedPreparationRuntime({session_store: store, ledger,
    provider_bindings: new Map([[owner, {lane: 'interaction-bound', providers: callbacks}]]),
    semantic_configuration: configuration, semantic_capsule: capsule, ...options});
  const append = (event_kind, content) => {
    const r = store.append({event_kind, consumer_id, content}); assert.equal(r.ok, true, JSON.stringify(r));
  };
  const observe = material => append('host-observation', {observation: {...material, observation_digest: digestValue(material)}});
  async function prepared(options = {}, request = input()) {
    const r = runtime(options), p = await r.prepare(request);
    const session_id = request.session_id, thread_ref = `backend-thread:${digestValue({adapter, session_id})}`;
    const append = (event_kind, content) => {
      const row = store.append({event_kind, consumer_id: request.owned_binding.consumer_id, content});
      assert.equal(row.ok, true, JSON.stringify(row));
    };
    const observe = material => append('host-observation', {observation: {...material, observation_digest: digestValue(material)}});
    const request_key = `${session_id}:${request.request_id}`;
    const binding_digest = digestValue({session_id, request_id: request.request_id,
      ...Object.fromEntries(['content_digest', 'route_receipt_digest', 'context_result_digest', 'context_envelope_digest',
        'model_context_digest'].map(k => [k, p[k]])), binding_id: request.owned_binding.binding_id});
    append('dispatch-intent', {request_key, method: 'dsh/web-prompt', thread_ref, binding_digest});
    observe({kind: 'dsh-are-preparation-observed', thread_ref, turn_ref: null, request_key_digest: digestValue(request_key),
      request_digest: binding_digest, route_id: p.route_id, route_receipt_digest: p.route_receipt_digest,
      context_result_digest: p.context_result_digest, context_envelope_digest: p.context_envelope_digest,
      model_context_digest: p.model_context_digest, authority_effect: 'none'});
    return {r, p, request, request_key, binding_digest};
  }
  function completion(f, {terminalKind = 'completed', model = true, terminal = true, from = 1, selected = null} = {}) {
    const session_id = f.request.session_id, thread_ref = `backend-thread:${digestValue({adapter, session_id})}`;
    const observe = material => {
      const row = store.append({event_kind: 'host-observation', consumer_id: f.request.owned_binding.consumer_id,
        content: {observation: {...material, observation_digest: digestValue(material)}}});
      assert.equal(row.ok, true, JSON.stringify(row));
    };
    const events = [{seq: from, type: 'user/message', surfaceOp: 'append', data: {id: 'prompt', role: 'user', content: f.request.content,
      source: {kind: 'user', rpcId: f.request.request_id}}},
    {seq: from + 1, type: 'assistant/message', surfaceOp: 'append', data: {turn: 1, step: 1, message: {id: 'answer', role: 'assistant',
      source: {kind: 'model', provider: 'fixture', model: 'fixture'}, content: [{type: 'reasoning', text: 'private hidden reasoning'},
        {type: 'text', text: 'public supplied answer'}]}}},
    {seq: from + 2, type: 'turn/end', data: {turn: 1, reason: {kind: terminalKind}}}];
    const turn_ref = digestValue({session_id, turn: 1});
    if (model) observe({kind: 'dsh-model-entry-intent', thread_ref, turn_ref, binding_id_digest: digestValue(f.request.owned_binding.binding_id),
      context_digest: f.p?.model_context_digest ?? digestValue('missing'),
      model_messages_digest: digestValue('supplied native model-entry'), native_event_seq: from,
      request_key_digests: [digestValue(f.request_key)], request_digests: [f.binding_digest],
      preparation_bindings: [selected ?? {request_key_digest: digestValue(f.request_key), request_digest: f.binding_digest}]});
    if (terminal) observe({kind: 'dsh-turn-terminal-observed', thread_ref, turn_ref,
      request_key_digest: digestValue(f.request_key), request_digest: f.binding_digest, event_digest: digestValue(events.at(-1)),
      turn_status: terminalKind === 'completed' ? 'completed' : terminalKind === 'aborted' ? 'interrupted' : 'failed',
      answer_evidence: dshNativeAnswerEvidence({snapshotEvents: () => events}, {prompt_seq: from, native_turn: 1, terminal: events.at(-1)})});
    return {session_id, request_id: f.request.request_id, owned_binding: f.request.owned_binding, events};
  }
  async function anotherThread() {
    const otherSession = 'semantic-second-session', otherConsumer = 'semantic-second-consumer', otherHost = {};
    const otherAssertion = {...assertion, backend_thread_ref: digestValue({adapter, session_id: otherSession}),
      client_instance_ref: digestValue('second-client'), writer_ref: digestValue('second-writer')};
    assert.equal(store.append({event_kind: 'session-started', consumer_id: otherConsumer,
      content: {lane: 'interaction-bound', backend_adapter_id: adapter, resume_token_digest: digestValue('other-capability')}}).ok, true);
    assert.equal(store.append({event_kind: 'thread-bound', consumer_id: otherConsumer,
      content: {thread_ref: `backend-thread:${otherAssertion.backend_thread_ref}`}}).ok, true);
    const otherBindings = createGatewayBackedConversationBindingContract({session_store: store, consumer_id: otherConsumer,
      verify_host_context: ctx => ctx === otherHost ? otherAssertion : null, verify_release: () => null});
    const otherBound = await otherBindings.bindNewThread({host_context: otherHost, ttl_ms: 60000});
    await otherBindings.activate({binding_id: otherBound.binding_id, host_context: otherHost});
    return {session_id: otherSession, request_id: 'second-thread-prompt', content: [{type: 'text', text: 'Research refund eligibility.'}],
      owned_binding: {consumer_id: otherConsumer, binding_id: otherBound.binding_id, generation: 1, writer_ref: otherAssertion.writer_ref}};
  }
  return {path, store, bindings, bound, host, owner, callbacks, seen, input, runtime, prepared, completion, append, observe, thread_ref, anotherThread,
    get ledger() {return ledger;}, restart() {ledger.close(); ledger = recover();}};
}
const semanticRows = h => h.ledger.snapshot().filter(row => row.event_kind.startsWith('dsh-semantic-'));

test('learning-off native DSH completion evaluates once, checkpoints and replays after fsync restart', async t => {
  const h = await fixture(t), f = await h.prepared(), input = h.completion(f);
  assert.equal(f.p.route_id, 'CA2-ROUTE-RESEARCH');
  const result = await f.r.completeSemanticTurn(input);
  assert.equal(result.ok, true, JSON.stringify(result)); assert.equal(result.disposition, 'evaluated');
  assert.equal(result.evaluator_calls, 1); assert.equal(h.seen.length, 1);
  assert.equal(h.seen[0].input.completion_message.type, 'turn/end');
  assert.equal(Object.hasOwn(h.seen[0].input.completion_message, 'jsonrpc'), false);
  assert.equal(h.seen[0].input.turn_state.native_completion.request_ref.startsWith('semantic:'), true);
  assert.equal(h.seen[0].options.signal.aborted, true);
  assert.doesNotMatch(JSON.stringify(semanticRows(h)), /private hidden reasoning/);
  assert.equal(h.ledger.snapshot().some(row => /learning|lesson/.test(row.event_kind)), false);
  const attempt = semanticRows(h).find(row => row.event_kind === 'dsh-semantic-attempt');
  assert.equal(result.result.runtime_journal_source_cut_digest, attempt.content.runtime_journal_cut.cut_digest);
  assert.equal(verifyReasoningStateLog(h.path).ok, true);
  h.restart(); const replay = await h.runtime().completeSemanticTurn(input);
  assert.equal(replay.disposition, 'replayed'); assert.equal(replay.evaluator_calls, 0);
  assert.deepEqual(replay.result, result.result); assert.equal(h.seen.length, 1);
  assert.equal(semanticRows(h).length, 3);
});

for (const absent of ['model', 'terminal']) test(`missing native ${absent} observation prevents provider and attempt`, async t => {
  const h = await fixture(t), f = await h.prepared(), input = h.completion(f, {[absent]: false});
  const r = await f.r.completeSemanticTurn(input); assert.equal(r.ok, false);
  assert.equal(h.seen.length, 0); assert.equal(semanticRows(h).length, 1);
});
test('unadmitted preparation does not become a completion source', async t => {
  const h = await fixture(t), r = h.runtime(), request = h.input(); await r.prepare(request);
  const input = h.completion({request, request_key: 'missing', binding_digest: digestValue('missing')}, {model: false, terminal: false});
  const result = await r.completeSemanticTurn(input); assert.equal(result.ok, false);
  assert.match(result.reason_codes.join(','), /dispatch-unverified/); assert.equal(h.seen.length, 0);
});
for (const terminalKind of ['aborted', 'error', 'blocked']) test(`${terminalKind} is retained without semantic provider or evaluation`, async t => {
  const h = await fixture(t), f = await h.prepared(), input = h.completion(f, {terminalKind, model: false});
  const result = await f.r.completeSemanticTurn(input);
  assert.equal(result.disposition, 'not-applicable'); assert.equal(result.evaluator_calls, 0); assert.equal(h.seen.length, 0);
  h.restart(); assert.equal((await h.runtime().completeSemanticTurn(input)).disposition, 'replayed');
});
for (const [name, callback] of [
  ['foreign owner', () => ({...supplied(), owner_ref: 'foreign'})],
  ['injected runtime cut', () => ({...supplied(), runtime_journal_cut: {}})],
  ['null result', () => null],
  ['provider exception', () => {throw Error('private-provider-detail');}],
]) test(`${name} is durably blocked, not retried or projected as a lesson`, async t => {
  const h = await fixture(t, callback), f = await h.prepared(), input = h.completion(f);
  const result = await f.r.completeSemanticTurn(input); assert.equal(result.disposition, 'block');
  assert.equal(result.evaluator_calls, 0); assert.equal(h.seen.length, 1);
  assert.doesNotMatch(JSON.stringify(result), /private-provider-detail/);
  h.restart(); assert.equal((await h.runtime().completeSemanticTurn(input)).disposition, 'replayed'); assert.equal(h.seen.length, 1);
});
test('bounded callback deadline retains unresolved delivery across restart without another provider call', async t => {
  const h = await fixture(t, () => new Promise(() => {}));
  const f = await h.prepared({semantic_configuration: {...configuration, provider_timeout_ms: 15}}), input = h.completion(f);
  const result = await f.r.completeSemanticTurn(input);
  assert.equal(result.disposition, 'pending'); assert.match(result.reason_codes.join(','), /delivery-unresolved/);
  assert.equal(h.ledger.snapshot().filter(row => row.event_kind === 'dsh-semantic-completion').length, 0);
  const observed = f.r.readSemanticObservation({session_id: f.request.session_id, owned_binding: f.request.owned_binding});
  assert.equal(observed.status, 'attempt-retained'); assert.equal(observed.outcome, null);
  assert.equal(h.seen[0].options.signal.aborted, true);
  h.restart(); assert.equal((await h.runtime().completeSemanticTurn(input)).disposition, 'pending'); assert.equal(h.seen.length, 1);
  await assert.rejects(h.runtime().prepare(h.input('deadline-successor')), /delivery-unresolved/);
});
test('unresolved delivery cannot be bypassed through another Agent thread under the same Host participant', async t => {
  const h = await fixture(t, () => new Promise(() => {}));
  const f = await h.prepared({semantic_configuration: {...configuration, provider_timeout_ms: 10}});
  const result = await f.r.completeSemanticTurn(h.completion(f)); assert.equal(result.disposition, 'pending');
  const other = await h.anotherThread();
  for (const restart of [false, true]) {
    if (restart) h.restart();
    let sourceReads = 0;
    const before = h.ledger.snapshot().length;
    const owner = h.runtime({load_sources: () => {sourceReads++; throw Error('preflight must stop before source reads');}});
    await assert.rejects(owner.prepare(other), /delivery-unresolved/);
    assert.equal(sourceReads, 0); assert.equal(h.seen.length, 1); assert.equal(h.ledger.snapshot().length, before);
    const semantic = createDshOwnedSemanticRuntime({ledger: h.ledger, session_store: h.store,
      read_binding: () => {throw Error('read-only readiness must not inspect another binding');},
      providers: captureDshOwnedProviderBindings(new Map([[h.owner, {lane: 'interaction-bound', providers: h.callbacks}]]),
        {semantic_evaluation: true, requirement_tracking: false}), configuration, capsule});
    assert.throws(() => semantic.assertReady('different-thread', h.owner), /delivery-unresolved/);
    assert.doesNotThrow(() => semantic.assertReady('different-thread', 'independent-participant'));
  }
});

test('already admitted second Agent cannot deliver semantic work after the same participant becomes unresolved', async t => {
  const h = await fixture(t, () => new Promise(() => {}));
  const first = await h.prepared({semantic_configuration: {...configuration, provider_timeout_ms: 10}});
  const second = await h.prepared({}, await h.anotherThread());
  const firstInput = h.completion(first), secondInput = h.completion(second);
  assert.equal((await first.r.completeSemanticTurn(firstInput)).disposition, 'pending');
  for (const restart of [false, true]) {
    if (restart) h.restart();
    const before = h.ledger.snapshot().length;
    await assert.rejects(h.runtime().completeSemanticTurn(secondInput), /delivery-unresolved/);
    assert.equal(h.ledger.snapshot().length, before); assert.equal(h.seen.length, 1);
    assert.equal(semanticRows(h).filter(row => row.event_kind === 'dsh-semantic-attempt').length, 1);
  }
});

test('late provider settlement cannot turn a retained deadline into a completion result', async t => {
  let finish;
  const h = await fixture(t, () => new Promise(resolve => {finish = resolve;}));
  const f = await h.prepared({semantic_configuration: {...configuration, provider_timeout_ms: 10}}), input = h.completion(f);
  assert.equal((await f.r.completeSemanticTurn(input)).disposition, 'pending');
  const before = h.ledger.snapshot().length;
  finish(supplied()); await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.ledger.snapshot().length, before);
  assert.equal(semanticRows(h).filter(row => row.event_kind === 'dsh-semantic-completion').length, 0);
  assert.equal((await f.r.completeSemanticTurn(input)).disposition, 'pending');
  assert.equal(h.seen.length, 1);
});

test('a concurrent completion cannot call the provider twice', async t => {
  let release; const h = await fixture(t, () => new Promise(resolve => {release = resolve;}));
  const f = await h.prepared(), input = h.completion(f), first = f.r.completeSemanticTurn(input);
  await new Promise(resolve => setImmediate(resolve));
  const second = await f.r.completeSemanticTurn(input);
  assert.match(second.reason_codes.join(','), /delivery-unresolved/); assert.equal(h.seen.length, 1);
  release(supplied()); assert.equal((await first).ok, true);
});
test('unresolved delivery survives restart and blocks another preparation before source/provider work', async t => {
  const h = await fixture(t);
  const ledger = {...h.ledger, append(input) {
    if (input.event_kind === 'dsh-semantic-completion') throw Error('fixture append failure');
    return h.ledger.append(input);
  }};
  const f = await h.prepared({ledger}), input = h.completion(f);
  await assert.rejects(f.r.completeSemanticTurn(input), /checkpoint-failed/);
  assert.equal(h.seen.length, 1);
  await assert.rejects(f.r.completeSemanticTurn(input), /ledger-faulted/);
  h.restart(); const restarted = h.runtime();
  const retry = await restarted.completeSemanticTurn(input);
  assert.match(retry.reason_codes.join(','), /delivery-unresolved/); assert.equal(h.seen.length, 1);
  let reads = 0;
  const before = h.ledger.snapshot().length;
  const next = h.runtime({load_sources: () => {reads++; throw Error('must not run');}});
  await assert.rejects(next.prepare(h.input('successor')), /delivery-unresolved/);
  assert.equal(reads, 0); assert.equal(h.ledger.snapshot().length, before);
});

test('retained semantic state requires the same enabled capsule and explicit callback profile', async t => {
  const h = await fixture(t); await h.prepared(); h.restart();
  assert.throws(() => h.runtime({semantic_configuration: {enabled: false}, semantic_capsule: null}), /bindings-invalid|retained-configuration/);
  delete h.callbacks.semantic_input_provider;
  assert.throws(() => h.runtime(), /profile-or-provider-invalid/);
});
test('tampered capsule is refused before source callbacks or objective records', async t => {
  const h = await fixture(t), changed = clone(capsule); changed.capsule_digest = '0'.repeat(64);
  assert.throws(() => h.runtime({semantic_capsule: changed}), /profile-or-provider-invalid/);
  assert.equal(h.ledger.snapshot().length, 0); assert.equal(h.seen.length, 0);
});

test('nonmatching route is not an invitation to call a semantic provider', async t => {
  const h = await fixture(t);
  h.callbacks.objective_provider = input => ({transition: 'new', objective: {description: 'explain ARE routing architecture'},
    evidence_span: {start: 0, end: input.request.length}});
  const f = await h.prepared({}, h.input('semantic-prompt', 'Explain ARE routing architecture.'));
  const result = await f.r.completeSemanticTurn(h.completion(f));
  assert.equal(result.disposition, 'not-applicable'); assert.equal(h.seen.length, 0); assert.equal(result.evaluator_calls, 0);
});
test('mutating caller events during the callback cannot replace the captured native completion', async t => {
  let release; const h = await fixture(t, () => new Promise(resolve => {release = resolve;}));
  const f = await h.prepared(), input = h.completion(f), result = f.r.completeSemanticTurn(input);
  await new Promise(resolve => setImmediate(resolve));
  input.events[0].data.content[0].text = 'foreign'; input.events.at(-1).data.turn = 999;
  release(supplied()); assert.equal((await result).ok, true);
  assert.equal(h.seen[0].input.completion_message.data.turn, 1);
});
test('withdrawing the writer during provider work leaves an unresolved attempt and no evaluation receipt', async t => {
  let h; h = await fixture(t, async () => {
    await h.bindings.drain({binding_id: h.bound.binding_id, host_context: h.host}); return supplied();
  });
  const f = await h.prepared(), input = h.completion(f);
  await assert.rejects(f.r.completeSemanticTurn(input), /binding-not-current/);
  assert.equal(h.seen.length, 1); assert.equal(semanticRows(h).length, 2);
  assert.equal(semanticRows(h).some(row => row.event_kind === 'dsh-semantic-completion'), false);
});
test('a partial attempt checkpoint faults the owner before any semantic callback', async t => {
  const h = await fixture(t), actual = h.ledger;
  const wrapped = {...actual, checkpoint(input) {
    const epoch = actual.getEpoch(input.epoch.epoch_digest);
    if (actual.snapshot().some(row => row.event_kind === 'dsh-semantic-attempt'
      && epoch.event_digests.includes(row.event_digest))) return {ok: false};
    return actual.checkpoint(input);
  }};
  const f = await h.prepared({ledger: wrapped}), input = h.completion(f);
  await assert.rejects(f.r.completeSemanticTurn(input), /checkpoint-failed/);
  await assert.rejects(f.r.completeSemanticTurn(input), /ledger-faulted/);
  assert.equal(h.seen.length, 0); assert.throws(() => h.runtime(), /retained-record-unverified/);
});
test('self-sealed retained attempt with conflicting inner journal identity is refused', async t => {
  const h = await fixture(t), f = await h.prepared();
  assert.equal((await f.r.completeSemanticTurn(h.completion(f))).ok, true);
  const prior = semanticRows(h).find(row => row.event_kind === 'dsh-semantic-attempt');
  const {record_digest: old, ...material} = clone(prior.content), cut = material.runtime_journal_cut;
  const turn = digestValue('forged turn'); material.evidence.completion.turn_id = turn;
  const {evidence_digest: oldEvidence, ...evidenceMaterial} = material.evidence;
  material.evidence.evidence_digest = digestValue(evidenceMaterial);
  const key = `dsh-semantic-turn:${digestValue([material.evidence.completion.thread_id, turn])}`;
  cut.journal_id = key;
  for (const event of cut.events) {
    event.journal_id = key; event.turn_id = turn; event.content.turn_id = turn;
    if (event === cut.events[0]) event.content.thread_id = 'conflicting inner thread';
    if (event === cut.events.at(-1)) event.content.native_evidence_digest = material.evidence.evidence_digest;
    event.content_digest = digestValue(event.content);
    const {event_digest: oldEvent, ...eventMaterial} = event; event.event_digest = digestValue(eventMaterial);
  }
  cut.event_set_digest = digestValue(cut.events.map(event => event.event_digest));
  const {cut_digest: oldCut, ...cutMaterial} = cut; cut.cut_digest = digestValue(cutMaterial);
  const content = {...material, record_digest: digestValue(material)};
  const row = h.ledger.append({event_kind: 'dsh-semantic-attempt', idempotency_key: key, content}); assert.equal(row.ok, true);
  const epoch = h.ledger.seal({event_digests: [row.event.event_digest], consumer_ref: h.owner, request_ref: key});
  assert.equal(h.ledger.checkpoint({checkpoint_kind: 'manual', epoch: epoch.value, subject_digest: digestValue(content)}).ok, true);
  assert.throws(() => h.runtime(), /retained-attempt-unverified/); assert.equal(h.seen.length, 1);
});
test('an uncheckpointed semantic tail is refused, never silently dropped', async t => {
  const h = await fixture(t); await h.prepared();
  const prior = semanticRows(h)[0];
  assert.equal(h.ledger.append({event_kind: 'dsh-semantic-preparation', idempotency_key: 'uncheckpointed-tail', content: prior.content}).ok, true);
  assert.throws(() => h.runtime(), /retained-record-unverified/); assert.equal(h.seen.length, 0);
});
test('semantic-off construction rejects callbacks rather than displaying a false enabled capability', async t => {
  const h = await fixture(t);
  assert.throws(() => h.runtime({semantic_configuration: {enabled: false}, semantic_capsule: null}), /bindings-invalid/);
  delete h.callbacks.semantic_input_provider;
  const runtime = h.runtime({semantic_configuration: {enabled: false}, semantic_capsule: null});
  assert.equal(runtime.inspectProviderBindings().profile_features.semantic_evaluation_enabled, false);
  await runtime.prepare(h.input()); assert.equal(semanticRows(h).length, 0);
});
test('native queue edit evaluates the actual edited context while retaining the origin transport ID across restart', async t => {
  const h = await fixture(t), f = await h.prepared();
  h.append('dispatch-outcome', {request_key: f.request_key, response: {accepted: true}});
  const key = `${f.request.session_id}:queue-edit:z`, item = 'native-item';
  const content = [{type: 'text', text: 'Research the edited refund eligibility.'}];
  const prepared = await f.r.prepare({...f.request, request_id: key, content});
  const binding_digest = digestValue({binding_id: f.request.owned_binding.binding_id,
    target_request_key: f.request_key, target_request_digest: f.binding_digest, item_id_digest: digestValue(item), request_key: key,
    ...Object.fromEntries(['content_digest', 'route_receipt_digest', 'context_result_digest', 'context_envelope_digest',
      'model_context_digest'].map(k => [k, prepared[k]]))});
  h.append('dispatch-intent', {request_key: key, method: 'dsh/web-queue-edit', thread_ref: h.thread_ref,
    item_id: item, target_request_key: f.request_key, target_request_digest: f.binding_digest,
    content_digest: prepared.content_digest, binding_digest});
  h.observe({kind: 'dsh-are-preparation-observed', thread_ref: h.thread_ref, turn_ref: null,
    request_key_digest: digestValue(key), request_digest: binding_digest, route_id: prepared.route_id,
    route_receipt_digest: prepared.route_receipt_digest, context_result_digest: prepared.context_result_digest,
    context_envelope_digest: prepared.context_envelope_digest, model_context_digest: prepared.model_context_digest, authority_effect: 'none'});
  h.observe({kind: 'dsh-queue-edit-observed', thread_ref: h.thread_ref, turn_ref: null,
    request_key_digest: digestValue(key), request_digest: binding_digest,
    target_request_key_digest: digestValue(f.request_key), target_request_digest: f.binding_digest,
    item_id_digest: digestValue(item), content_digest: prepared.content_digest, event_digest: digestValue('supplied native queue edit'), native_event_seq: 1});
  h.append('dispatch-outcome', {request_key: key, response: {accepted: true}});
  const input = h.completion({...f, p: prepared, request: {...f.request, content}}, {from: 2,
    selected: {request_key_digest: digestValue(key), request_digest: binding_digest}});
  const result = await f.r.completeSemanticTurn(input); assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(h.seen[0].input.turn_state.context_envelope_digest, prepared.context_envelope_digest);
  assert.equal(h.seen[0].input.turn_state.native_completion.request_ref, `semantic:${JSON.stringify([h.thread_ref, key])}`);
  assert.notEqual(prepared.context_envelope_digest, f.p.context_envelope_digest);
  h.restart(); assert.equal((await h.runtime().completeSemanticTurn(input)).disposition, 'replayed'); assert.equal(h.seen.length, 1);
});
