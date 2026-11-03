import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {createCodexAppServerWrapper, loadRepositoryProfile} from '../index.mjs';
import {digestValue} from '../src/canonical.mjs';
import {createEvidenceLedger} from '../src/evidence-ledger.mjs';
import {evaluateSemanticCompletion} from '../src/semantic-completion.mjs';
import {compileSemanticInputCapsule, loadSemanticInputCapsule, loadSemanticInputProfile,
  composeSemanticLifecycle} from '../../semantic-input-runtime/index.mjs';

const root = fileURLToPath(new URL('../../../../../../', import.meta.url));
const loaded = loadRepositoryProfile(fileURLToPath(new URL('../profiles/repository-v1.json', import.meta.url)), root);
assert.equal(loaded.ok, true);
const semantic = loadSemanticInputProfile(fileURLToPath(new URL('./fixtures/semantic/profile.json', import.meta.url)), root);
assert.equal(semantic.ok, true);
const capsule = compileSemanticInputCapsule(semantic.value); assert.equal(capsule.ok, true);
const portable = loadSemanticInputCapsule(capsule.value); assert.equal(portable.ok, true);
const clone = value => JSON.parse(JSON.stringify(value));
const supplied = () => {
  const value = {purchase_age_days: 12, purchase_amount: 75, receipt_present: true, fraud_hold: false, final_sale: false};
  const source_digest = digestValue(value);
  return {owner_ref: 'commerce-policy-owner@local', created_at: '2026-07-23T12:00:00.000Z',
    as_of: '2026-07-23T12:05:00.000Z', observation_sources: [{source_ref: 'fixture://wrapper/refund-case', value, digest: source_digest}],
    observation_candidates: Object.entries(value).map(([field, v], index) => ({schema_version: 'are.observation-candidate/v1',
      candidate_id: `wrapper:candidate:${index}`, field, value: v, issuer_ref: 'commerce-policy-owner@local',
      source_ref: 'fixture://wrapper/refund-case', source_digest, validator_ref: 'wrapper-fixture-validator@1',
      temporal_scope: {observed_at: '2026-07-23T12:05:00.000Z'}, proposed_posture: 'admitted'})),
    challenge_state: {required_lanes: [{lane_id: 'owner-policy-challenge', status: 'closed', attempt_count: 1}]}};
};
let basePromise;
async function base() {
  return basePromise ??= (async () => {
    let state;
    const profile = {...loaded.value, semantic_evaluation: {enabled: true, trigger: 'turn/completed'}};
    const wrapper = createCodexAppServerWrapper({...loaded, loaded_profile: profile, semantic_profile: portable.value,
      semantic_input_provider: input => {state = input.turn_state; return supplied();}});
    const start = {jsonrpc: '2.0', id: 241, method: 'turn/start', params: {threadId: 'completion-241',
      input: [{type: 'text', text: 'Research refund eligibility.'}]}};
    assert.equal((await wrapper.processClientMessage(start)).to_server.length, 1);
    await wrapper.processServerMessage({jsonrpc: '2.0', id: 241, result: {turn: {id: 'turn-241'}}});
    const message = {jsonrpc: '2.0', method: 'turn/completed', params: {threadId: 'completion-241', turn: {id: 'turn-241', status: 'completed', items: []}}};
    const result = await wrapper.processServerMessage(message);
    assert.ok(state);
    assert.equal(result.to_client.find(item => item.method === 'cyberalchemy/semantic')?.params.ok, true);
    wrapper.close?.();
    return {state, message};
  })();
}
function cut(state, message, {binding = {}, completion = {}, noCompletion = false, duplicateBinding = false,
  duplicateCompletion = false, reverse = false} = {}) {
  const ledger = createEvidenceLedger();
  const bound = () => ledger.record({event_kind: 'turn-state-bound', thread_id: state.thread_id, turn_id: state.turn_id,
    rpc_id: state.rpc_id, context_epoch_id: state.context_epoch_id, context_envelope_digest: state.context_envelope_digest,
    decision_digest: state.preflight_decision_digest, ...binding});
  const ended = () => ledger.record({event_kind: 'turn-completed-observed', thread_id: state.thread_id, turn_id: state.turn_id,
    method: 'turn/completed', message_digest: digestValue(message), ...completion});
  if (reverse) ended(); bound();
  if (duplicateBinding) bound(); // Identical idempotent events are deduplicated.
  if (duplicateBinding) ledger.record({event_kind: 'turn-state-bound', thread_id: state.thread_id, turn_id: state.turn_id,
    rpc_id: 'another-rpc', context_epoch_id: state.context_epoch_id, context_envelope_digest: state.context_envelope_digest});
  if (!noCompletion && !reverse) ended();
  if (duplicateCompletion) ledger.record({event_kind: 'turn-completed-observed', thread_id: state.thread_id,
    turn_id: state.turn_id, method: 'turn/completed', message_digest: digestValue('conflicting-completion')});
  return ledger.cut({thread_id: state.thread_id, turn_id: state.turn_id}).value;
}
async function input() {
  const {state, message} = await base();
  return {configuration: {enabled: true, trigger: 'turn/completed'}, semantic_profile: portable.value,
    turn_state: clone(state), completion_message: clone(message), runtime_journal_cut: cut(state, message),
    semantic_input_provider: supplied};
}

test('actual portable completion evaluates once and binds the exact runtime journal cut', async () => {
  const i = await input(), result = await evaluateSemanticCompletion(i);
  assert.equal(result.ok, true, result.reason_codes?.join(',')); assert.equal(result.evaluator_calls, 1);
  assert.equal(result.reasoning_receipt_binding.runtime_journal_cut_digest, i.runtime_journal_cut.cut_digest);
});
for (const [name, mutate, reason] of [
  ['missing turn identity', i => {delete i.turn_state.turn_id;}, 'semantic.turn-state-identity-invalid'],
  ['forged context epoch', i => {i.turn_state.context_epoch_id = 'foreign-epoch';}, 'semantic.turn-state-context-mismatch'],
  ['forged context digest', i => {i.turn_state.context_envelope_digest = '0'.repeat(64);}, 'semantic.turn-state-context-mismatch'],
  ['replaced request', i => {i.turn_state.request_context.raw_request = 'unrelated';}, 'semantic.turn-state-request-mismatch'],
  ['wrong completion identity', i => {i.completion_message.params.turn.id = 'foreign';}, 'semantic.completion-message-turn-mismatch'],
  ['completion RPC request', i => {i.completion_message.id = 1;}, 'semantic.completion-message-turn-mismatch'],
  ['wrong bound RPC', i => {i.runtime_journal_cut = cut(i.turn_state, i.completion_message, {binding: {rpc_id: 'wrong'}});}, 'semantic.runtime-journal-cut-context-mismatch'],
  ['wrong bound epoch', i => {i.runtime_journal_cut = cut(i.turn_state, i.completion_message, {binding: {context_epoch_id: 'wrong'}});}, 'semantic.runtime-journal-cut-context-mismatch'],
  ['wrong preflight decision', i => {i.runtime_journal_cut = cut(i.turn_state, i.completion_message, {binding: {decision_digest: '0'.repeat(64)}});}, 'semantic.runtime-journal-cut-context-mismatch'],
  ['missing completion evidence', i => {i.runtime_journal_cut = cut(i.turn_state, i.completion_message, {noCompletion: true});}, 'semantic.runtime-journal-completion-unverified'],
  ['replaced completion payload', i => {i.completion_message.params.turn.status = 'failed';}, 'semantic.runtime-journal-completion-unverified'],
  ['wrong completion event method', i => {i.runtime_journal_cut = cut(i.turn_state, i.completion_message, {completion: {method: 'turn/started'}});}, 'semantic.runtime-journal-completion-unverified'],
  ['completion before context binding', i => {i.runtime_journal_cut = cut(i.turn_state, i.completion_message, {reverse: true});}, 'semantic.runtime-journal-completion-unverified'],
  ['conflicting context bindings', i => {i.runtime_journal_cut = cut(i.turn_state, i.completion_message, {duplicateBinding: true});}, 'semantic.runtime-journal-cut-context-mismatch'],
  ['conflicting completions', i => {i.runtime_journal_cut = cut(i.turn_state, i.completion_message, {duplicateCompletion: true});}, 'semantic.runtime-journal-completion-unverified'],
]) test(`${name} is refused before provider or evaluator`, async () => {
  const i = await input(); let calls = 0; i.semantic_input_provider = () => {calls++; return supplied();}; mutate(i);
  const result = await evaluateSemanticCompletion(i); assert.equal(result.ok, false);
  assert.ok(result.reason_codes.includes(reason), result.reason_codes.join(','));
  assert.equal(calls, 0); assert.equal(result.evaluator_calls, 0);
});
test('self-consistent cut with conflicting inner identity is refused before provider', async () => {
  const i = await input(), c = clone(i.runtime_journal_cut); let calls = 0;
  c.events[0].content.thread_id = 'foreign-inner-thread';
  c.events[0].content_digest = digestValue(c.events[0].content);
  const {event_digest: oldEvent, ...eventMaterial} = c.events[0]; c.events[0].event_digest = digestValue(eventMaterial);
  c.event_set_digest = digestValue(c.events.map(e => e.event_digest));
  const {cut_digest: oldCut, ...cutMaterial} = c; c.cut_digest = digestValue(cutMaterial);
  i.runtime_journal_cut = c; i.semantic_input_provider = () => {calls++; return supplied();};
  const r = await evaluateSemanticCompletion(i);
  assert.equal(r.ok, false); assert.ok(r.reason_codes.includes('semantic.runtime-journal-cut-inner-identity-mismatch'));
  assert.equal(calls, 0);
});
test('a real evaluated receipt with another runtime cut is refused without hiding the evaluator call', async () => {
  const i = await input(); i.semantic_lifecycle = value => {
    const r = composeSemanticLifecycle(value); assert.equal(r.ok, true);
    return {...r, runtime_journal_source_cut_digest: '0'.repeat(64)};
  };
  const r = await evaluateSemanticCompletion(i);
  assert.equal(r.ok, false); assert.equal(r.evaluator_calls, 1);
  assert.ok(r.reason_codes.includes('semantic.reasoning-receipt-runtime-cut-mismatch'));
});
test('a hash-valid event with non-record inner content blocks instead of throwing', async () => {
  const i = await input(), c = clone(i.runtime_journal_cut);
  c.events[0].content = null; c.events[0].content_digest = digestValue(null);
  const {event_digest: ignored, ...material} = c.events[0]; c.events[0].event_digest = digestValue(material);
  c.event_set_digest = digestValue(c.events.map(e => e.event_digest));
  const {cut_digest: old, ...cutMaterial} = c; c.cut_digest = digestValue(cutMaterial);
  i.runtime_journal_cut = c;
  const r = await evaluateSemanticCompletion(i);
  assert.equal(r.ok, false); assert.ok(r.reason_codes.includes('semantic.runtime-journal-cut-inner-identity-mismatch'));
});
test('provider cannot change the checked caller-owned turn, completion, profile or journal after admission', async () => {
  const i = await input(), expected = {thread: i.turn_state.thread_id, turn: i.turn_state.turn_id, cut: i.runtime_journal_cut.cut_digest};
  i.semantic_input_provider = async captured => {
    assert.notEqual(captured.turn_state, i.turn_state); assert.equal(Object.isFrozen(captured.turn_state), true);
    assert.equal(Object.isFrozen(captured.completion_message), true);
    i.turn_state.thread_id = 'changed-by-caller'; i.completion_message.params.turn.id = 'changed';
    i.semantic_profile = {}; i.runtime_journal_cut = {};
    await Promise.resolve(); return supplied();
  };
  const r = await evaluateSemanticCompletion(i);
  assert.equal(r.ok, true, r.reason_codes?.join(',')); assert.equal(r.evaluator_calls, 1);
  assert.equal(r.reasoning_receipt_binding.thread_id, expected.thread);
  assert.equal(r.reasoning_receipt_binding.turn_id, expected.turn);
  assert.equal(r.reasoning_receipt_binding.runtime_journal_cut_digest, expected.cut);
});
test('restored portable capsule evaluates the bound completion from outside the checkout', async t => {
  const i = await input(), home = mkdtempSync(join(tmpdir(), 'are-semantic-completion-'));
  t.after(() => rmSync(home, {recursive: true, force: true}));
  const script = `import {loadSemanticInputCapsule} from ${JSON.stringify(new URL('../../semantic-input-runtime/index.mjs', import.meta.url).href)};
    import {evaluateSemanticCompletion} from ${JSON.stringify(new URL('../src/semantic-completion.mjs', import.meta.url).href)};
    let bytes=''; for await (const chunk of process.stdin) bytes+=chunk;
    const {capsule, input, supplied}=JSON.parse(bytes); const p=loadSemanticInputCapsule(capsule);
    if(!p.ok) throw Error('portable-profile'); input.semantic_profile=p.value;
    input.semantic_input_provider=()=>supplied; const r=await evaluateSemanticCompletion(input);
    console.log(JSON.stringify({ok:r.ok,calls:r.evaluator_calls,cut:r.reasoning_receipt_binding?.runtime_journal_cut_digest,reasons:r.reason_codes}));`;
  const {semantic_profile, semantic_input_provider, ...wire} = i;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {cwd: home,
    input: JSON.stringify({capsule: capsule.value, input: wire, supplied: supplied()}), encoding: 'utf8', timeout: 10000});
  assert.equal(r.status, 0, r.stderr); const out = JSON.parse(r.stdout);
  assert.equal(out.ok, true, JSON.stringify(out)); assert.equal(out.calls, 1); assert.equal(out.cut, i.runtime_journal_cut.cut_digest);
});
