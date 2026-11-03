import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {canonicalJson, digestValue} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {verifyDshCompletionEvidence} from '../src/web-completion-evidence.mjs';
import {dshNativeAnswerEvidence} from '../src/web-history-projection.mjs';

const clone = value => JSON.parse(JSON.stringify(value));
const wireDigest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function fixture({edited = false, terminalKind = 'completed'} = {}) {
  const session_id = 'completion-fixture', request_id = 'prompt-origin', binding_id = 'owned-binding';
  const thread_ref = `backend-thread:${digestValue({adapter: 'deepseek-harness-web/are-v1', session_id})}`;
  const content = [{type: 'text', text: edited ? 'edited prompt' : 'original prompt'}];
  const events = [{seq: 1, type: 'user/message', surfaceOp: 'append', data: {
    id: 'prompt', role: 'user', content, source: {kind: 'user', rpcId: request_id}}},
  {seq: 2, type: 'assistant/message', surfaceOp: 'append', data: {turn: 1, step: 1,
    message: {id: 'answer', role: 'assistant', source: {kind: 'model', provider: 'fixture', model: 'fixture'},
      content: [{type: 'reasoning', text: 'private hidden reasoning'}, {type: 'text', text: 'public supplied answer'}]}}},
  {seq: 3, type: 'turn/end', data: {turn: 1, reason: {kind: terminalKind}}}];
  const request_key = `${session_id}:${request_id}`;
  const originRequest = {request_key, binding_digest: digestValue('origin-admission'), thread_ref};
  const preparation_request_id = edited ? 'private-queue-edit' : request_id;
  const selectedRequest = edited ? {request_key: preparation_request_id,
    binding_digest: digestValue('edited-admission'), thread_ref} : originRequest;
  const source = {binding_id, thread_ref, session_id, request_id: preparation_request_id,
    request_ref: `learning:${canonicalJson([thread_ref, preparation_request_id])}`, preparation: {
      content_digest: wireDigest(content), context_envelope_digest: digestValue('verified-envelope'),
      model_context_digest: digestValue('verified-model-context')}};
  const turn_ref = digestValue({session_id, turn: 1});
  const material = {kind: 'dsh-turn-terminal-observed', thread_ref, turn_ref,
    request_key_digest: digestValue(request_key), request_digest: originRequest.binding_digest,
    event_digest: digestValue(events.at(-1)), turn_status: terminalKind === 'completed' ? 'completed'
      : terminalKind === 'aborted' ? 'interrupted' : 'failed',
    answer_evidence: dshNativeAnswerEvidence({snapshotEvents: () => events}, {
      prompt_seq: 1, native_turn: 1, terminal: events.at(-1)})};
  const observations = [{...material, observation_digest: digestValue(material)},
    {kind: 'dsh-model-entry-intent', thread_ref, turn_ref, binding_id_digest: digestValue(binding_id),
      model_messages_digest: digestValue('fixture supplied model-entry'), native_event_seq: 1,
      preparation_bindings: [{request_key_digest: digestValue(selectedRequest.request_key), request_digest: selectedRequest.binding_digest}]}];
  return {input: {session_id, request_id, events, owned_binding: {binding_id}}, identity: {thread_ref},
    origin: {request: originRequest}, selected: {source, request: selectedRequest, journal: {host_observations: observations}}};
}

for (const edited of [false, true]) test(`native completion evidence joins origin and actual selected preparation (edited=${edited})`, () => {
  const f = fixture({edited}), r = verifyDshCompletionEvidence(f);
  assert.equal(r.ok, true, r.reason_codes?.join(','));
  assert.equal(r.evidence.completion.output, 'public supplied answer');
  assert.equal(r.evidence.dispatch_digest, f.selected.request.binding_digest);
  assert.equal(r.evidence.preparation_request_id, f.selected.source.request_id);
  assert.equal(r.evidence.completion.turn_id, digestValue({session_id: f.input.session_id, turn: 1}));
  assert.equal(r.evidence.answer_event_digest, digestValue(f.input.events[1]));
  assert.doesNotMatch(JSON.stringify(r), /private hidden reasoning/);
  assert.deepEqual(verifyDshCompletionEvidence(f), r);
  // Pure decoder has no learning configuration and cannot write a lesson or
  // enable a provider. Its source-selection/ownership caller is still needed.
  assert.equal(Object.hasOwn(r, 'learning'), false);
});

for (const [name, mutate, reason] of [
  ['missing terminal observation', f => {f.selected.journal.host_observations.shift();}, 'native-terminal-unverified'],
  ['missing model entry', f => {f.selected.journal.host_observations.pop();}, 'native-model-entry-unverified'],
  ['foreign current binding', f => {f.input.owned_binding.binding_id = 'replacement';}, 'native-preparation-binding-mismatch'],
  ['foreign session', f => {f.input.session_id = 'replacement';}, 'native-preparation-binding-mismatch'],
  ['foreign selected request thread', f => {f.selected.request.thread_ref = 'replacement';}, 'native-preparation-binding-mismatch'],
  ['wrong terminal turn attribution', f => {f.selected.journal.host_observations[0].turn_ref = digestValue('foreign');}, 'native-terminal-evidence-mismatch'],
  ['wrong terminal status attribution', f => {f.selected.journal.host_observations[0].turn_status = 'failed';}, 'native-terminal-evidence-mismatch'],
  ['wrong prompt range attribution', f => {f.selected.journal.host_observations[0].answer_evidence.native_prompt_event_seq = 0;}, 'native-terminal-evidence-mismatch'],
  ['wrong declared answer presence', f => {f.selected.journal.host_observations[0].answer_evidence.response_present = false;}, 'native-terminal-evidence-mismatch'],
  ['wrong selected model-entry preparation', f => {f.selected.journal.host_observations[1].preparation_bindings[0].request_digest = digestValue('wrong');}, 'native-model-entry-unverified'],
  ['unverified model messages', f => {delete f.selected.journal.host_observations[1].model_messages_digest;}, 'native-model-entry-unverified'],
  ['model entry after answer', f => {f.selected.journal.host_observations[1].native_event_seq = 2;}, 'native-model-entry-unverified'],
  ['conflicting terminal observations', f => {f.selected.journal.host_observations.push(clone(f.selected.journal.host_observations[0]));}, 'native-terminal-unverified'],
  ['changed prompt content', f => {f.input.events[0].data.content[0].text = 'changed';}, 'native-terminal-unverified'],
]) test(`${name} cannot become completion evidence`, () => {
  const f = fixture(); mutate(f); const r = verifyDshCompletionEvidence(f);
  assert.equal(r.ok, false); assert.ok(r.reason_codes.some(code => code.endsWith(reason)), r.reason_codes.join(','));
});

test('an edited preparation cannot substitute the original model-entry binding', () => {
  const f = fixture({edited: true});
  f.selected.journal.host_observations[1].preparation_bindings = [{request_key_digest: digestValue(f.origin.request.request_key),
    request_digest: f.origin.request.binding_digest}];
  assert.equal(verifyDshCompletionEvidence(f).ok, false);
});
for (const terminalKind of ['aborted', 'blocked', 'error']) test(`${terminalKind} native terminal is not recast as a completed answer`, () => {
  const f = fixture({terminalKind}); const r = verifyDshCompletionEvidence(f);
  assert.equal(r.ok, true, r.reason_codes?.join(',')); assert.equal(r.evidence.completion.output, null);
  assert.equal(r.evidence.completion.completion_status, 'noncompleted');
});
test('unknown and oversized native slices remain pending', () => {
  for (const events of [[], [{data: {content: 'x'.repeat(600000)}}], new Array(8194).fill({})]) {
    const f = fixture(); f.input.events = events; const r = verifyDshCompletionEvidence(f);
    assert.equal(r.ok, false); assert.equal(r.disposition, 'pending');
  }
});
