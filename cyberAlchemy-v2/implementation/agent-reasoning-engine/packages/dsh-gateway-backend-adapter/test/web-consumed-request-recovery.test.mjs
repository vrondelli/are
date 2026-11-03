import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {digestValue} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {dshNativeAnswerEvidence} from '../src/web-history-projection.mjs';
import {planDshConsumedRequestRecovery} from '../src/web-consumed-request-recovery.mjs';

// Pure evidence tests only. Actual kernel exclusion, fsync, SIGKILL, release
// and normal new work are qualified by web-host-consumed-crash-recovery.test.
function fixture({terminal = true, observed = false, complete = false} = {}) {
  const id = 'session-11111111-1111-1111-1111-111111111111';
  const binding = {binding_id: 'binding-test', backend_thread_ref: digestValue(id)};
  const thread_ref = `backend-thread:${binding.backend_thread_ref}`;
  const request_key = `${id}:rpc-test`, request_digest = digestValue('request');
  const user = {id: 'user-test', role: 'user', source: {kind: 'user', rpcId: 'rpc-test'},
    content: [{type: 'text', text: 'Explain ARE routing'}]};
  const row = (type, data, surfaceOp) => ({type, data, ...(surfaceOp ? {surfaceOp} : {})});
  const events = [
    row('agent/inbox/spliced', {target: 'next-turn', start: 0, inserted: [user]}),
    row('turn/start', {turn: 0}),
    row('agent/inbox/spliced', {target: 'next-turn', start: 0, removedCount: 1, inserted: []}),
    row('user/message', user, 'append'),
    row('request/header', {turn: 0, step: 0}),
    row('assistant/message', {turn: 0, step: 0, message: {id: 'answer-test', role: 'assistant',
      source: {kind: 'model', provider: 'loopback', model: 'test'},
      content: [{type: 'text', text: 'An actual fixture answer'}]}}, 'append'),
    ...(terminal ? [row('turn/end', {turn: 0, reason: {kind: 'completed'}})] : []),
  ].map((event, seq) => ({...event, seq, time: seq}));
  const turn_ref = digestValue({session_id: id, turn: 0});
  const request = {request_key, binding_digest: request_digest, thread_ref,
    method: 'dsh/web-prompt', status: complete ? 'complete' : 'outcome-unknown',
    ...(complete ? {response: {accepted: true}} : {})};
  const observations = [
    {kind: 'dsh-are-preparation-observed', thread_ref,
      request_key_digest: digestValue(request_key), request_digest},
    {kind: 'dsh-model-entry-intent', thread_ref, binding_id_digest: digestValue(binding.binding_id),
      turn_ref, native_event_seq: 4, request_key_digests: [digestValue(request_key)],
      request_digests: [request_digest], preparation_bindings: [{request_key_digest: digestValue(request_key), request_digest}]},
  ];
  if (observed) {
    const material = {kind: 'dsh-turn-terminal-observed', thread_ref, turn_ref,
      request_key_digest: digestValue(request_key), request_digest,
      event_digest: digestValue(events.at(-1)), turn_status: 'completed',
      answer_evidence: dshNativeAnswerEvidence({snapshotEvents: (from, through) => events.slice(from, through)},
        {prompt_seq: 3, native_turn: 0, terminal: events.at(-1)})};
    observations.push({...material, observation_digest: digestValue(material)});
  }
  return {id, binding, events, session: {requests: [request], host_observations: observations}};
}
const plan = f => planDshConsumedRequestRecovery(f.session, f.binding, f.id, f.events);

for (const [options, kinds] of [
  [{}, ['host-observation', 'dispatch-outcome']],
  [{observed: true}, ['dispatch-outcome']],
  [{complete: true}, ['host-observation']],
  [{observed: true, complete: true}, []],
]) test(`pure recovery plans exact receipt repair ${JSON.stringify(options)}`, () => {
  const f = fixture(options), before = structuredClone(f), result = plan(f);
  assert.equal(result.pending, 0); assert.equal(result.matched.length, 1);
  assert.deepEqual(result.actions.map(row => row.event_kind), kinds);
  assert.deepEqual(f, before, 'Planning must not mutate source or grant ownership');
  assert.ok(Object.isFrozen(result));
  const retained = result.actions.find(row => row.event_kind === 'host-observation')?.content.observation
    ?? f.session.host_observations.at(-1);
  const settled = result.actions.find(row => row.event_kind === 'dispatch-outcome');
  if (settled) assert.equal(settled.content.response.recovered_from_terminal_observation_digest, retained.observation_digest);
});

test('pure recovery holds a consumed prompt without completed native terminal', () => {
  const result = plan(fixture({terminal: false}));
  assert.equal(result.pending, 1); assert.deepEqual(result.actions, []);
});

const faults = {
  'missing native admission': f => {f.events[0].data.inserted = [];},
  'changed consumed prompt': f => {f.events[3].data = {...f.events[3].data, content: [{type: 'text', text: 'different'}]};},
  'wrong session': f => {f.session.requests[0].request_key = 'different:rpc-test';},
  'unsupported edit': f => {f.session.requests[0].method = 'dsh/web-edit';},
  'missing preparation': f => {f.session.host_observations.shift();},
  'duplicate preparation': f => {f.session.host_observations.push(f.session.host_observations[0]);},
  'wrong entry binding': f => {f.session.host_observations[1].binding_id_digest = digestValue('wrong');},
  'wrong entry turn': f => {f.session.host_observations[1].turn_ref = digestValue('wrong');},
  'wrong preparation binding': f => {f.session.host_observations[1].preparation_bindings[0].request_digest = digestValue('wrong');},
  'entry beyond terminal': f => {f.session.host_observations[1].native_event_seq = 6;},
  'noncompleted native terminal': f => {f.events[6].data.reason.kind = 'error';},
  'wrong terminal turn': f => {f.events[6].data.turn = 1;},
  'unknown response conflict': f => {f.session.requests[0].response = {accepted: true};},
  'unaccepted complete response': f => {Object.assign(f.session.requests[0], {status: 'complete', response: {accepted: false}});},
  'wrong recovered receipt': f => {Object.assign(f.session.requests[0], {status: 'complete', response: {accepted: true,
    recovered_from_terminal_observation_digest: digestValue('wrong')}});},
  'extra user': f => {f.events.push({...f.events[3], seq: 7, data: {...f.events[3].data, source: {kind: 'user', rpcId: 'extra'}}});},
  'extra turn': f => {f.events.push({seq: 7, type: 'turn/start', data: {turn: 1}});},
  'unreconciled inbox': f => {f.events[2].data.removedCount = 0;},
  'unqualified inbox outcome': f => {f.events[2].data.outcome = {accepted: true};},
  'invalid inbox position': f => {f.events[2].data.start = 2;},
};
for (const [name, mutate] of Object.entries(faults)) test(`pure recovery refuses ${name}`, () => {
  const f = fixture(); mutate(f);
  assert.throws(() => plan(f), /dsh-consumed-recovery\./u);
});
for (const fault of ['duplicate', 'digest', 'answer']) test(`pure recovery refuses ${fault} terminal receipt`, () => {
  const f = fixture({observed: true});
  if (fault === 'duplicate') f.session.host_observations.push(f.session.host_observations.at(-1));
  if (fault === 'digest') f.session.host_observations.at(-1).event_digest = digestValue('different');
  if (fault === 'answer') f.session.host_observations.at(-1).answer_evidence.response_present = false;
  assert.throws(() => plan(f), /dsh-consumed-recovery\.terminal-observation-unverified/u);
});

function queueFixture({edits = 1, remove = false, unknown = true} = {}) {
  const f = fixture({complete: true}), origin = f.session.requests[0];
  const hashContent = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const preparationFields = {route_receipt_digest: digestValue('route'), context_result_digest: digestValue('context'),
    context_envelope_digest: digestValue('envelope'), model_context_digest: digestValue('model')};
  Object.assign(f.session.host_observations[0], preparationFields);
  origin.binding_digest = digestValue({session_id: f.id, request_id: 'rpc-test',
    content_digest: hashContent(f.events[0].data.inserted[0].content), ...preparationFields, binding_id: f.binding.binding_id});
  f.session.host_observations[0].request_digest = origin.binding_digest;
  f.session.host_observations[1].request_digests = [origin.binding_digest];
  let current = structuredClone(f.events[0].data.inserted[0]);
  const mutations = [];
  for (let i = 0; i < edits + Number(remove); i++) {
    const editing = i < edits, request_key = `${f.id}:queue-${editing ? 'edit' : 'remove'}:${i}`;
    const after = {...current, content: [{type: 'text', text: `Edited version ${i}`}]};
    const request = {method: `dsh/web-queue-${editing ? 'edit' : 'remove'}`, request_key,
      binding_digest: editing ? digestValue({binding_id: f.binding.binding_id,
        target_request_key: origin.request_key, target_request_digest: origin.binding_digest,
        item_id_digest: digestValue(current.id), request_key, content_digest: hashContent(after.content), ...preparationFields})
        : digestValue({binding_id: f.binding.binding_id,
          target_request_key: origin.request_key, target_request_digest: origin.binding_digest,
          item_id_digest: digestValue(current.id), request_key}), thread_ref: origin.thread_ref, item_id: current.id,
      target_request_key: origin.request_key, target_request_digest: origin.binding_digest,
      ...(editing ? {content_digest: hashContent(after.content)} : {}),
      status: unknown ? 'outcome-unknown' : 'complete', ...(unknown ? {} : {response: {accepted: true}})};
    f.session.requests.push(request);
    const event = {type: 'agent/inbox/spliced', seq: i + 1, time: i + 1,
      data: {target: 'next-turn', start: 0, removedCount: 1, outcome: 'canceled', inserted: editing ? [after] : []}};
    mutations.push(event);
    const material = {kind: `dsh-queue-${editing ? 'edit' : 'remove'}-observed`, thread_ref: origin.thread_ref,
      turn_ref: null, request_key_digest: digestValue(request_key), request_digest: request.binding_digest,
      target_request_key_digest: digestValue(origin.request_key), target_request_digest: origin.binding_digest,
      item_id_digest: digestValue(current.id), ...(editing ? {content_digest: request.content_digest} : {}),
      event_digest: digestValue(event), native_event_seq: event.seq};
    f.session.host_observations.push({...material, observation_digest: digestValue(material)});
    if (editing) {
      f.session.host_observations.push({kind: 'dsh-are-preparation-observed', thread_ref: origin.thread_ref,
        request_key_digest: digestValue(request_key), request_digest: request.binding_digest,
        ...preparationFields});
      current = after;
    }
  }
  if (remove) {
    f.events = [f.events[0], ...mutations];
    f.session.host_observations = f.session.host_observations.filter(row => row.kind !== 'dsh-model-entry-intent');
  } else {
    f.events[3].data = current;
    f.events = [f.events[0], ...mutations, ...f.events.slice(1)].map((row, seq) => ({...row, seq, time: seq}));
    const entry = f.session.host_observations[1], latest = f.session.requests.at(-1);
    entry.native_event_seq += edits;
    entry.preparation_bindings = [{request_key_digest: digestValue(latest.request_key), request_digest: latest.binding_digest}];
  }
  return f;
}

for (const options of [{unknown: false}, {}, {edits: 2}, {edits: 0, remove: true}, {edits: 2, remove: true}])
test(`pure recovery joins exact chronological queue history ${JSON.stringify(options)}`, () => {
  const f = queueFixture(options), before = structuredClone(f), result = plan(f);
  const mutations = (options.edits ?? 1) + Number(options.remove ?? false);
  assert.equal(result.pending, 0); assert.equal(result.matched.length, 1);
  assert.equal(result.mutation_observation_digests.length, mutations);
  assert.equal(result.actions.filter(row => row.event_kind === 'dispatch-outcome').length, options.unknown === false ? 0 : mutations);
  assert.equal(result.actions.filter(row => row.event_kind === 'host-observation').length, options.remove ? 0 : 1);
  for (const action of result.actions.filter(row => row.event_kind === 'dispatch-outcome')) {
    const request = f.session.requests.find(row => row.request_key === action.content.request_key);
    const observed = f.session.host_observations.find(row => row.request_key_digest === digestValue(request.request_key)
      && row.kind.startsWith('dsh-queue-'));
    assert.equal(action.content.response.recovered_from_queue_observation_digest, observed.observation_digest);
  }
  assert.deepEqual(f, before);
});

const queueFaults = {
  'wrong target digest': f => {f.session.requests[1].target_request_digest = digestValue('wrong');},
  'wrong item': f => {f.session.requests[1].item_id = 'different';},
  'wrong content digest': f => {f.session.requests[1].content_digest = digestValue('wrong');},
  'complete outcome without mutation receipt': f => {
    f.session.host_observations = f.session.host_observations.filter(row => !row.kind.startsWith('dsh-queue-'));
    Object.assign(f.session.requests[1], {status: 'complete', response: {accepted: true}});
  },
  'duplicate receipt': f => {f.session.host_observations.push(f.session.host_observations.find(row => row.kind.startsWith('dsh-queue-')));},
  'wrong native receipt digest': f => {f.session.host_observations.find(row => row.kind.startsWith('dsh-queue-')).event_digest = digestValue('wrong');},
  'wrong native receipt sequence': f => {f.session.host_observations.find(row => row.kind.startsWith('dsh-queue-')).native_event_seq = 99;},
  'changed identity during edit': f => {f.events[1].data.inserted[0].id = 'changed';},
  'missing edited preparation': f => {f.session.host_observations.pop();},
  'changed edited route receipt': f => {f.session.host_observations.at(-1).route_receipt_digest = digestValue('wrong');},
  'changed original context envelope': f => {f.session.host_observations[0].context_envelope_digest = digestValue('wrong');},
  'changed edited model context': f => {f.session.host_observations.at(-1).model_context_digest = digestValue('wrong');},
  'missing original preparation material': f => {delete f.session.host_observations[0].context_result_digest;},
  'original preparation at edited entry': f => {f.session.host_observations[1].preparation_bindings =
    [{request_key_digest: digestValue(f.session.requests[0].request_key), request_digest: f.session.requests[0].binding_digest}];},
  'conflicting unknown mutation response': f => {f.session.requests[1].response = {accepted: true};},
  'unaccepted mutation outcome': f => {Object.assign(f.session.requests[1], {status: 'complete', response: {accepted: false}});},
  'wrong recovered mutation receipt': f => {Object.assign(f.session.requests[1], {status: 'complete', response: {accepted: true,
    recovered_from_queue_observation_digest: digestValue('wrong')}});},
  'changed initial prepared text': f => {f.events[0].data.inserted[0].content = [{type: 'text', text: 'Changed original'}];},
  'unmatched mutation intent': f => {f.session.requests.push({...f.session.requests[1], request_key: `${f.id}:unmatched`});},
};
for (const [name, mutate] of Object.entries(queueFaults)) test(`pure queue recovery refuses ${name}`, () => {
  const f = queueFixture(); mutate(f); assert.throws(() => plan(f), /dsh-consumed-recovery\./u);
});

test('a completed edited prompt plus an unconsumed prompt remains pending, not a release permit', () => {
  const f = queueFixture(), request_key = `${f.id}:pending`;
  f.session.requests.push({...f.session.requests[0], request_key, binding_digest: digestValue('pending')});
  f.session.host_observations.push({kind: 'dsh-are-preparation-observed', thread_ref: f.session.requests[0].thread_ref,
    request_key_digest: digestValue(request_key), request_digest: digestValue('pending')});
  f.events.push({seq: f.events.length, type: 'agent/inbox/spliced', data: {target: 'next-turn', start: 0,
    inserted: [{...f.events[0].data.inserted[0], id: 'pending', source: {kind: 'user', rpcId: 'pending'}}]}});
  const result = plan(f); assert.equal(result.pending, 1);
  assert.ok(result.actions.length > 0, 'Owner must refuse all planned writes when pending is nonzero');
});

const withoutQueueReceipts = f => {
  f.session.host_observations = f.session.host_observations.filter(row => !row.kind.startsWith('dsh-queue-'));
  return f;
};

for (const options of [{}, {edits: 2}, {edits: 0, remove: true}, {edits: 2, remove: true}])
test(`pure planner reconstructs unique missing queue receipts ${JSON.stringify(options)}`, () => {
  const f = queueFixture(options), expected = f.session.host_observations.filter(row => row.kind.startsWith('dsh-queue-'));
  withoutQueueReceipts(f); const before = structuredClone(f), result = plan(f);
  const actions = result.actions.filter(row => row.event_kind === 'host-observation' && row.content.observation.kind.startsWith('dsh-queue-'));
  assert.deepEqual(actions.map(row => row.content.observation), expected);
  assert.equal(result.pending, 0);
  assert.deepEqual(result.mutation_observation_digests, expected.map(row => row.observation_digest));
  assert.ok(result.actions.slice(0, expected.length).every(row => row.event_kind === 'host-observation'),
    'Receipts must be retained before any mutation outcome can settle');
  assert.deepEqual(f, before, 'Pure planning must not manufacture retained records or grant ownership');
  for (const action of result.actions) {
    if (action.event_kind === 'host-observation') f.session.host_observations.push(action.content.observation);
    else Object.assign(f.session.requests.find(row => row.request_key === action.content.request_key),
      {status: 'complete', response: action.content.response});
  }
  assert.deepEqual(plan(f).actions, [], 'An independently reconstructed retry plans no duplicate records');
});

test('pure planner keeps retained and missing chronological edit receipts distinct', () => {
  const f = queueFixture({edits: 2}), retained = f.session.host_observations.find(row => row.kind === 'dsh-queue-edit-observed');
  f.session.host_observations = f.session.host_observations.filter(row => row !== retained);
  const actions = plan(f).actions.filter(row => row.event_kind === 'host-observation' && row.content.observation.kind.startsWith('dsh-queue-'));
  assert.deepEqual(actions.map(row => row.content.observation), [retained]);
});

for (const remove of [false, true]) test(`missing ${remove ? 'remove' : 'edit'} receipt refuses two indistinguishable valid intents`, () => {
  const f = withoutQueueReceipts(queueFixture({edits: remove ? 0 : 1, remove}));
  const old = f.session.requests[1], request_key = `${f.id}:queue-${remove ? 'remove' : 'edit'}:another`;
  const prepared = f.session.host_observations.find(row => row.request_key_digest === digestValue(old.request_key));
  const fields = prepared ? Object.fromEntries(['route_receipt_digest', 'context_result_digest',
    'context_envelope_digest', 'model_context_digest'].map(key => [key, prepared[key]])) : {};
  const binding_digest = digestValue({binding_id: f.binding.binding_id,
    target_request_key: old.target_request_key, target_request_digest: old.target_request_digest,
    item_id_digest: digestValue(old.item_id), request_key,
    ...(!remove ? {content_digest: old.content_digest, ...fields} : {})});
  f.session.requests.push({...old, request_key, binding_digest});
  if (prepared) f.session.host_observations.push({...prepared, request_key_digest: digestValue(request_key), request_digest: binding_digest});
  assert.throws(() => plan(f), /dsh-consumed-recovery\.mutation-intent-ambiguous/u);
});

for (const fault of ['binding', 'target', 'unknown-response', 'original-preparation', 'native-identity', 'extra-receipt'])
test(`missing removal receipt refuses ${fault}`, () => {
  const f = withoutQueueReceipts(queueFixture({edits: 0, remove: true}));
  if (fault === 'binding') f.session.requests[1].binding_digest = digestValue('wrong');
  if (fault === 'target') f.session.requests[1].target_request_digest = digestValue('wrong');
  if (fault === 'unknown-response') f.session.requests[1].response = {accepted: true};
  if (fault === 'original-preparation') delete f.session.host_observations[0].model_context_digest;
  if (fault === 'native-identity') f.events[0].data.inserted[0].source.rpcId = 'wrong';
  if (fault === 'extra-receipt') f.session.host_observations.push({kind: 'dsh-queue-remove-observed',
    thread_ref: f.session.requests[0].thread_ref, native_event_seq: 99});
  assert.throws(() => plan(f), /dsh-consumed-recovery\./u);
});

test('missing edit receipt with an unfinished native turn remains pending', () => {
  const f = withoutQueueReceipts(queueFixture()); f.events.pop();
  const result = plan(f); assert.equal(result.pending, 1);
  assert.equal(result.actions.length, 2, 'Owner must refuse every receipt/outcome repair until no work is pending');
});

for (const fault of ['wrong content digest', 'changed identity during edit', 'missing edited preparation',
  'changed edited route receipt', 'changed edited model context', 'missing original preparation material'])
test(`missing edit receipt preserves ${fault} refusal`, () => {
  const f = withoutQueueReceipts(queueFixture()); queueFaults[fault](f);
  assert.throws(() => plan(f), /dsh-consumed-recovery\./u);
});
