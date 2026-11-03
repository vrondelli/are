import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {spawn, spawnSync} from 'node:child_process';
import {EventEmitter, once} from 'node:events';
import {createServer} from 'node:net';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {decide} from '../src/decision-cli.mjs';
import {checkoutRoot} from '../src/prompt-hook.mjs';
import {createHookEventSession} from '../src/hook-event-session.mjs';
import {createHostedContinuationOwner} from '../src/hosted-continuation-owner.mjs';
import {createWindowsClientRecoveryState} from '../packages/codex-app-server-wrapper/src/windows-client-recovery-state.mjs';
import {MAX_CLIENT_CONTINUATION_HANDOFFS} from '../packages/codex-app-server-wrapper/src/client-continuation-state.mjs';
import {digestValue} from '../packages/codex-app-server-wrapper/src/canonical.mjs';
import {GATEWAY_CONNECTED_SCHEMA, GATEWAY_DELIVERY_SCHEMA, GATEWAY_PREPARED_PROMPT_GET} from '../packages/codex-app-server-wrapper/src/gateway.mjs';
import {CONTINUATION_PENDING_TURN_SCHEMA, CONTINUATION_ACCEPTED_TURN_SCHEMA, continuationDispatchProof} from '../packages/codex-app-server-wrapper/src/prepared-continuation-contract.mjs';
import {materializePreparedPromptEvidence} from '../packages/codex-app-server-wrapper/src/prepared-prompt-evidence.mjs';
import {continuationPromptProjection, isBoundPromptProjection} from '../src/hook-projection.mjs';
import {validClientContinuationEntry, sealContinuationEntry} from '../packages/codex-app-server-wrapper/src/client-continuation-state.mjs';
import {startHostedHookControl} from '../src/hosted-hook-control.mjs';
import {materializeNativeAcknowledgement} from '../packages/codex-app-server-wrapper/src/native-acknowledgement-contract.mjs';
import {hostedMcpHookProfile} from '../packages/codex-app-server-wrapper/src/hosted-hook-profile.mjs';

function preparedEvidence(expected) {
  const material = {schema_version: 'are.codex-model-entry-receipt/v1', source: 'direct',
    thread_ref: `backend-thread:${digestValue(expected.thread_id)}`, request_binding_digest: expected.request_binding_digest,
    route_id: 'CA2-ROUTE-IMPLEMENT', plan_context_digest: null, authority_effect: 'none'};
  for (const key of ['forwarded_message_digest','objective_resolution_digest','objective_state_digest','objective_id_digest',
    'requirement_continuity_digest','route_decision_digest','context_envelope_digest','semantic_state_digest','reasoning_checkpoint_digest']) material[key] = 'b'.repeat(64);
  return materializePreparedPromptEvidence(expected, {...material, receipt_digest: digestValue(material)});
}

const sha = value => createHash('sha256').update(value).digest('hex');
const seal = (value, key) => {const {[key]: ignored, ...material} = value; value[key] = digestValue(material); return value;};
function handoff(action = 'test-next') {
  const scope = {objective_kind: 'implement', requested_effects: ['implementation'], target_refs: ['bounded-tests'], constraints: ['Source and offline tests only']};
  const source = {schema_version: 'are.cli-request/v1', session_id: 'cli-existing-session', request_id: 'explicit-source-request',
    request: {raw_request: 'Implement the bounded tests', ...scope,
      field_postures: {request_id: 'inferred', raw_request: 'explicit', objective_kind: 'explicit', requested_effects: 'inferred',
        target_refs: 'inferred', constraints: 'inferred', evidence_refs: 'absent'}}};
  const route = decide('route', source); assert.equal(route.kind, 'direct');
  const plan = {options: [{option_id: action, route_id: 'CA2-ROUTE-IMPLEMENT', effect_classes: scope.requested_effects,
    reversible: true, owner_gate_ref: 'Existing user implementation scope'}],
  next_action: {objective_id: 'bounded-objective', action_id: action, description: 'Run the next bounded offline test',
    scope, authorization_ref: 'user:explicit-source-request'}};
  const result = decide('continue', {...source, previous_receipt: route.receipt, continuation: {
    completion: {completion_id: 'source-step', status: 'completed', continuation_required: true, evidence_refs: ['offline-fixture']}, ...plan}});
  assert.ok(result.result.handoff);
  return {handoff: structuredClone(result.result.handoff), plan};
}
function fixture(t, acknowledged = false) {
  const directory = mkdtempSync(join(tmpdir(), 'are-durable-continuation-')), path = join(directory, 'state.json');
  let state = createWindowsClientRecoveryState({path, consumer_id: 'codex:human-chat', ...(acknowledged ? {
    acknowledgement_phase: true, require_admission_rendezvous: true, connection_epoch_digest: '9'.repeat(64),
    assert_connection_current: () => true} : {})});
  t.after(() => {state.close(); rmSync(directory, {recursive: true, force: true});});
  const receipt = resumed => ({schema_version: GATEWAY_CONNECTED_SCHEMA, ok: true, consumer_id: 'codex:human-chat',
    resumed, continuity: {resume_token: 'fixture-private-token', resume_token_digest: digestValue('fixture-private-token')}});
  state.bind_gateway(receipt(false)); state.record_thread('native-thread'); state.record_thread('other-thread');
  let owner = createHostedContinuationOwner({recovery_state: state});
  return {path, directory, receipt, get state() {return state;}, get owner() {return owner;}, restart() {
    state.close(); state = createWindowsClientRecoveryState({path, consumer_id: 'codex:human-chat'});
    state.bind_gateway(receipt(true)); owner = createHostedContinuationOwner({recovery_state: state});
  }};
}
function reply(h, text = 'continue', plan = null) {
  return {thread_id: 'native-thread', handoff_digest: h.handoff_digest, cwd: checkoutRoot, raw_reply: text,
    reply_request_id: 'reply-1', semantic_assessment: {schema_version: 'are.semantic-continuation-assessment/v1',
      session_id: h.session_id, reply_request_id: 'reply-1', reply_sha256: sha(text), handoff_digest: h.handoff_digest,
      decision: 'continue', scope_changed: false, assessment_source: 'caller-semantic'}, continuation_plan: plan};
}
const prompt = (text = 'continue', turn = 'actual-native-turn') => ({hook_event_name: 'UserPromptSubmit', session_id: 'native-thread',
  turn_id: turn, cwd: checkoutRoot, prompt: text});
const terminal = status => ({method: 'turn/completed', params: {threadId: 'native-thread', turn: {id: 'actual-native-turn', status}}});
const session = owner => createHookEventSession({...owner, enforce_supported_tool_blocks: true});

function strictFixture(t, modifyEvidence = value => value, beforeEvidence = async () => {}, acknowledged = false) {
  const f = fixture(t, acknowledged), events = new EventEmitter(), calls = [];
  let connected = true;
  const rpc = {events, inspect: () => ({closed: false, transport: {connected}}), request: async (method, params) => {
    calls.push({method, params}); await beforeEvidence(f);
    const expected = {thread_id: params.threadId, request_key: params.requestKey,
      request_binding_digest: params.requestBindingDigest, prompt_sha256: params.promptSha256,
      input_digest: params.inputDigest, entry_digest: params.entryDigest,
      handoff_digest: params.handoffDigest, semantic_binding_digest: params.semanticBindingDigest};
    const packet = preparedEvidence(expected), proof = f.state.pending_native_acknowledgement()?.proof;
    const evidence = params.nativeTurnId ? materializePreparedPromptEvidence({...expected, native_turn_id: params.nativeTurnId,
      acknowledgement_digest: params.acknowledgementDigest, connection_epoch_digest: params.connectionEpochDigest}, packet.model_entry_receipt,
      {acknowledgement: proof, binding_checkpoint_digest: '7'.repeat(64)}) : packet;
    return modifyEvidence(evidence, expected);
  }};
  const owner = createHostedContinuationOwner({recovery_state: f.state, require_prepared_dispatch: true, rpc_client: rpc});
  t.after(() => owner.close());
  const {handoff: h, plan} = handoff('prepared-continuation'), raw = '  继续 café 🌿\n ';
  owner.retain({thread_id: 'native-thread', handoff: h}); owner.stage_reply(reply(h, raw, plan));
  const packet = owner.dispatch_input({thread_id: 'native-thread', raw_reply: raw});
  const reference = owner.dispatch_reference(packet);
  const intent = {schema_version: CONTINUATION_PENDING_TURN_SCHEMA, thread_id: 'native-thread',
    request_key: 'prepared-reply-key', text_digest: sha(raw), request_binding_digest: 'a'.repeat(64),
    created_at: '2026-10-12T00:00:00.000Z', cwd: checkoutRoot, continuation_dispatch: reference};
  f.state.record_turn_intent(intent);
  const window = acknowledged ? f.state.begin_admission_window(intent) : null;
  return {...f, owner, rpc, calls, h, intent, reference, event: prompt(raw), hooks: session(owner),
    window,
    disconnect() {connected = false; events.emit('failure');}};
}

function acknowledgeStrict(f) {
  const intent = f.state.pending_turn_intent(), expected = {thread_id: intent.thread_id, request_key: intent.request_key,
    request_binding_digest: intent.request_binding_digest, prompt_sha256: intent.text_digest,
    ...Object.fromEntries(['input_digest','entry_digest','handoff_digest','semantic_binding_digest'].map(key => [key, intent.continuation_dispatch[key]]))};
  const receipt = preparedEvidence(expected).model_entry_receipt, native = 'actual-native-turn';
  const row = {kind: 'turn-start-accepted', thread_ref: receipt.thread_ref, turn_ref: digestValue(native),
    request_key_digest: digestValue(intent.request_key), request_digest: intent.request_binding_digest, response_digest: '8'.repeat(64)};
  return f.state.record_native_acknowledgement(intent, materializeNativeAcknowledgement({thread_id: intent.thread_id,
    request_key: intent.request_key, native_turn_id: native, request_binding_digest: intent.request_binding_digest,
    prompt_sha256: intent.text_digest, connection_epoch_digest: '9'.repeat(64), model_entry_receipt: receipt,
    host_observation: {...row, observation_digest: digestValue(row)}}));
}

for (const phase of ['hook-first','ACK-first','ACK-in-flight'])
test(`strict continued callback joins current private ${phase} phase and v6 acceptance`, async t => {
  const f = strictFixture(t, value => value, async f => {if (phase === 'ACK-in-flight') acknowledgeStrict(f);}, true);
  if (phase === 'ACK-first') acknowledgeStrict(f);
  assert.equal((await f.owner.prepare_prompt_admission(f.event)).ok, true);
  const admitted = f.hooks.observe(f.event); assert.equal(admitted.ok, true);
  const observation = f.owner.prepared_prompt_observation(f.event, admitted); assert.equal(observation.ok, true);
  assert.equal(observation.evidence.schema_version, phase === 'hook-first' ? 'are.gateway-prepared-prompt/v2' : 'are.gateway-prepared-prompt/v4');
  if (phase === 'hook-first') acknowledgeStrict(f);
  await f.window.wait_for_admission(); assert.equal(f.owner.native_turn_held(f.event.session_id, f.event.turn_id), true,
    'consumption alone does not authorize tools before durable native acceptance');
  assert.equal(f.state.settle_turn_intent(f.intent, f.event.turn_id, f.intent.request_binding_digest).schema_version, 'are.codex-client-accepted-turn/v6');
  assert.equal(f.owner.native_turn_held(f.event.session_id, f.event.turn_id), false);
  assert.equal(f.owner.observe_terminal(terminal('completed')).ok, true);
  assert.equal(f.state.continuation_entries().length, 2);
});
test('ACK between continuation preparation and sole synchronous consume holds stale v2 proof', async t => {
  const f = strictFixture(t, value => value, async () => {}, true);
  assert.equal((await f.owner.prepare_prompt_admission(f.event)).ok, true); acknowledgeStrict(f);
  assert.equal(f.hooks.observe(f.event).ok, false);
  assert.equal(f.state.continuation_entries()[0].status, 'active'); assert.equal(f.window.inspect().reason, 'proof-unavailable');
  assert.equal(f.state.accepted_turn_results().length, 0);
});
for (const reason of ['http-disconnected','timeout','terminal-before-settlement'])
test(`actual hosted continuation callbacks honor private ${reason} hold before tool assessment or Stop`, async t => {
  const f = strictFixture(t, value => value, async () => {}, true), path = join(f.directory, 'callback.json'); let assessments = 0;
  const owner = {...f.owner, tool_effect_for_event: () => {assessments++; throw Error('must not assess');}};
  const control = await startHostedHookControl({rpc_client: f.rpc, connection_path: path,
    owns_session: thread => thread === 'native-thread', continuation_owner: owner});
  try {
    const connection = JSON.parse(readFileSync(path, 'utf8'));
    const callback = async event => (await fetch(connection.url, {method: 'POST', headers: {authorization: `Bearer ${connection.token}`,
      'content-type': 'application/json'}, body: JSON.stringify(event)})).json();
    acknowledgeStrict(f); assert.equal((await callback(f.event)).ok, true); f.window.hold(reason);
    assert.equal(f.state.continuation_entries()[0].status, 'consumed');
    for (const event of [{hook_event_name: 'PreToolUse', tool_name: 'exec_command', tool_use_id: 'held-tool', tool_input: {cmd: 'never executed'}},
      {hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'done'}]) {
      const result = await callback({...event, session_id: f.event.session_id, turn_id: f.event.turn_id, cwd: checkoutRoot});
      assert.equal(result.ok, false); assert.deepEqual(result.reason_codes, ['hosted-hooks.continuation-native-turn-held']);
    }
    assert.equal(assessments, 0); assert.equal(f.owner.observe_terminal(terminal('completed')).ok, false);
    assert.equal(f.state.continuation_entries().length, 1); assert.equal(f.state.continuation_entries()[0].terminal, null);
    assert.equal(f.state.accepted_turn_results().length, 0);
  } finally {await control.close();}
});

test('strict continuation binds actual prepared proof, sole consumption and durable exact native acceptance before successor', async t => {
  const f = strictFixture(t), before = readFileSync(f.path, 'utf8');
  assert.throws(() => f.state.settle_turn_intent(f.intent, f.event.turn_id, f.intent.request_binding_digest), /continuation-acceptance-mismatch/);
  assert.equal(readFileSync(f.path, 'utf8'), before);
  assert.equal((await f.owner.prepare_prompt_admission(f.event)).ok, true);
  assert.equal(f.state.continuation_entries()[0].status, 'active', 'RPC proof alone does not consume');
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0].method, GATEWAY_PREPARED_PROMPT_GET);
  const admitted = f.hooks.observe(f.event); assert.equal(admitted.ok, true);
  const observation = f.owner.prepared_prompt_observation(f.event, admitted);
  const projection = continuationPromptProjection(observation, f.event); assert.equal(isBoundPromptProjection(projection, f.event), true);
  const entry = f.state.continuation_entries()[0];
  assert.equal(entry.schema_version, 'are.client-continuation-entry/v2');
  assert.equal(entry.admission.dispatch_proof.input_digest, f.reference.input_digest);
  assert.equal(f.state.pending_turn_intent().prompt_admission, undefined, 'no parallel initial consumption');
  assert.deepEqual(f.owner.observe_terminal(terminal('completed')).reason_codes, ['host-continuation.durable-native-acceptance-required']);
  assert.throws(() => f.state.settle_continuation_terminal('native-thread', f.h.handoff_digest,
    {event_digest: sha('terminal'), status: 'completed', decision_digest: sha('decision'), successor_handoff_digest: null}, null), /acceptance-required/);
  assert.equal(f.state.continuation_entries().length, 1);
  for (const [turn, digest] of [['foreign-turn', f.intent.request_binding_digest], [f.event.turn_id, null]])
    assert.throws(() => f.state.settle_turn_intent(f.intent, turn, digest), /continuation-acceptance-mismatch/);
  const accepted = f.state.settle_turn_intent(f.intent, f.event.turn_id, f.intent.request_binding_digest);
  assert.equal(accepted.schema_version, CONTINUATION_ACCEPTED_TURN_SCHEMA);
  assert.equal(accepted.continuation_admission_digest, digestValue(entry.admission));
  assert.deepEqual(accepted.continuation_dispatch, f.reference);
  assert.equal(f.owner.observe_terminal(terminal('completed')).ok, true);
  assert.equal(f.state.continuation_entries().length, 2);
  assert.equal(f.owner.observe_terminal(terminal('completed')).replayed, true);
  assert.equal((await f.owner.prepare_prompt_admission(f.event)).ok, false);
  assert.equal(f.calls.length, 1, 'consumption is never used as fresh admission');
});

test('prepared v4 cannot downgrade to legacy consumption, bypass staging or accept a foreign request/packet proof', t => {
  const f = strictFixture(t), legacy = {native_turn_id: f.event.turn_id, event_digest: digestValue(f.event), binding_digest: sha('hook')};
  const before = readFileSync(f.path, 'utf8');
  assert.throws(() => f.state.consume_continuation('native-thread', f.h.handoff_digest, legacy), /dispatch-mismatch/);
  const expected = {thread_id: 'native-thread', request_key: f.intent.request_key,
    request_binding_digest: f.intent.request_binding_digest, prompt_sha256: f.intent.text_digest,
    input_digest: f.reference.input_digest, entry_digest: f.reference.entry_digest,
    handoff_digest: f.reference.handoff_digest, semantic_binding_digest: f.reference.semantic_binding_digest};
  const proof = continuationDispatchProof(f.reference, preparedEvidence(expected));
  for (const key of ['input_digest','entry_digest','handoff_digest','semantic_binding_digest','request_binding_digest'])
    assert.throws(() => f.state.consume_continuation('native-thread', f.h.handoff_digest,
      {...legacy, dispatch_proof: {...proof, [key]: 'f'.repeat(64)}}), /dispatch-mismatch/);
  assert.equal(readFileSync(f.path, 'utf8'), before);
});

for (const key of ['input_digest','entry_digest','handoff_digest','semantic_binding_digest','request_key','request_binding_digest','prompt_sha256'])
  test(`strict callback refuses a resealed prepared proof for changed ${key}`, async t => {
    const f = strictFixture(t, (evidence, expected) => preparedEvidence({...expected,
      [key]: key === 'request_key' ? 'foreign-key' : 'f'.repeat(64)}));
    const before = readFileSync(f.path, 'utf8');
    assert.equal((await f.owner.prepare_prompt_admission(f.event)).ok, false);
    assert.equal(readFileSync(f.path, 'utf8'), before); assert.equal(f.hooks.size(), 0);
  });

test('strict callback refuses v1 evidence, concurrent query and unavailable same-RPC owner without consumption', async t => {
  const downgraded = strictFixture(t, (evidence, expected) => {
    const {input_digest, entry_digest, handoff_digest, semantic_binding_digest, ...initial} = expected;
    return preparedEvidence(initial);
  });
  assert.equal((await downgraded.owner.prepare_prompt_admission(downgraded.event)).ok, false);
  assert.equal(downgraded.state.continuation_entries()[0].status, 'active');
  let release;
  const waiting = new Promise(resolve => {release = resolve;});
  const f = strictFixture(t, value => value, () => waiting);
  const first = f.owner.prepare_prompt_admission(f.event);
  assert.deepEqual((await f.owner.prepare_prompt_admission(f.event)).reason_codes, ['host-continuation.concurrent-admission-held']);
  release(); assert.equal((await first).ok, false);
  assert.equal(f.state.continuation_entries()[0].status, 'active');
  const disconnected = strictFixture(t); disconnected.disconnect();
  assert.equal((await disconnected.owner.prepare_prompt_admission(disconnected.event)).ok, false);
  assert.equal(disconnected.calls.length, 0);
});

test('pending dispatch and exact staged row are rechecked after awaited proof; caller event mutation is not admitted', async t => {
  const replaced = strictFixture(t, value => value, f => f.owner.retain({thread_id: 'native-thread', handoff: handoff('replacement-during-rpc').handoff}));
  assert.equal((await replaced.owner.prepare_prompt_admission(replaced.event)).ok, false);
  assert.equal(replaced.state.continuation_entries()[0].status, 'replaced');
  let release;
  const waiting = new Promise(resolve => {release = resolve;});
  const f = strictFixture(t, value => value, () => waiting), mutable = structuredClone(f.event);
  const preparation = f.owner.prepare_prompt_admission(mutable); mutable.prompt += ' changed'; release();
  assert.equal((await preparation).ok, true);
  assert.equal(f.hooks.observe(mutable).ok, false);
  assert.equal(f.state.continuation_entries()[0].status, 'active');
});

test('changed prompt tombstones the sole strict admission after consumption and blocks acceptance/completion', async t => {
  const f = strictFixture(t); assert.equal((await f.owner.prepare_prompt_admission(f.event)).ok, true);
  const admitted = f.hooks.observe(f.event); assert.equal(admitted.ok, true);
  f.owner.prepared_prompt_observation(f.event, admitted);
  assert.deepEqual((await f.owner.prepare_prompt_admission({...f.event, prompt: f.event.prompt.trim()})).reason_codes,
    ['host-continuation.prompt-revision-conflict']);
  assert.equal(f.state.continuation_entries()[0].status, 'replaced');
  assert.throws(() => f.state.settle_turn_intent(f.intent, f.event.turn_id, f.intent.request_binding_digest), /continuation-acceptance-mismatch/);
  assert.equal(f.owner.observe_terminal(terminal('completed')).ok, false);
});

test('strict admission, v4 acceptance and original staged row integrity survive reopening; unresolved v4 remains held', async t => {
  for (const consumed of [false, true]) {
    const f = strictFixture(t);
    if (consumed) {
      assert.equal((await f.owner.prepare_prompt_admission(f.event)).ok, true);
      const admitted = f.hooks.observe(f.event); f.owner.prepared_prompt_observation(f.event, admitted);
    }
    f.owner.close(); f.state.close();
    const recovered = createWindowsClientRecoveryState({path: f.path, consumer_id: 'codex:human-chat'});
    t.after(() => recovered.close()); recovered.bind_gateway(f.receipt(true));
    assert.throws(() => recovered.assert_pending_continuation(f.intent), /dispatch-mismatch/);
    assert.throws(() => recovered.reject_turn_intent(f.intent, 'reasoning.preflight-failed'), /rejection-unbound/);
    assert.throws(() => recovered.settle_turn_intent(f.intent, f.event.turn_id, f.intent.request_binding_digest), /continuation-acceptance-mismatch/);
    recovered.close();
  }
  const f = strictFixture(t); await f.owner.prepare_prompt_admission(f.event);
  const admitted = f.hooks.observe(f.event); f.owner.prepared_prompt_observation(f.event, admitted);
  f.state.settle_turn_intent(f.intent, f.event.turn_id, f.intent.request_binding_digest);
  const saved = JSON.parse(readFileSync(f.path, 'utf8')), row = saved.continuation_handoffs[0];
  for (const change of [entry => {entry.admission.dispatch_proof.handoff_digest = 'f'.repeat(64);},
    entry => {entry.admission.dispatch_proof.entry_digest = 'f'.repeat(64);},
    entry => {entry.admission.dispatch_proof.semantic_binding_digest = 'f'.repeat(64);},
    entry => {entry.reply.raw_reply += 'changed';}, entry => {entry.reply.reply_request_id = 'foreign';}]) {
    const altered = structuredClone(row); change(altered); const {entry_digest, ...material} = altered;
    assert.equal(validClientContinuationEntry(sealContinuationEntry(material), ['native-thread']), false);
  }
  f.owner.close(); f.state.close();
  for (const change of [record => {record.accepted_turns[0].continuation_admission_digest = 'f'.repeat(64); record.last_turn_result = record.accepted_turns[0];},
    record => {record.accepted_turns[0].continuation_dispatch.semantic_binding_digest = 'f'.repeat(64); record.last_turn_result = record.accepted_turns[0];},
    record => {
      const entry = record.continuation_handoffs[0]; entry.admission.dispatch_proof.semantic_binding_digest = 'f'.repeat(64);
      seal(entry, 'entry_digest'); record.accepted_turns[0].continuation_dispatch.semantic_binding_digest = 'f'.repeat(64);
      record.accepted_turns[0].continuation_admission_digest = digestValue(entry.admission); record.last_turn_result = record.accepted_turns[0];
    },
    record => {record.continuation_handoffs = [];}, record => {record.schema_version = 'are.codex-windows-client-recovery/v7';}]) {
    const altered = structuredClone(saved); change(altered); seal(altered, 'record_digest');
    writeFileSync(f.path, JSON.stringify(altered), {mode: 0o600});
    assert.throws(() => createWindowsClientRecoveryState({path: f.path, consumer_id: 'codex:human-chat'}), /continuation-|state-invalid/);
  }
  writeFileSync(f.path, JSON.stringify(saved), {mode: 0o600});
  const recovered = createWindowsClientRecoveryState({path: f.path, consumer_id: 'codex:human-chat'});
  t.after(() => recovered.close()); recovered.bind_gateway(f.receipt(true));
  assert.deepEqual(recovered.accepted_turn_results(), saved.accepted_turns);
  recovered.invalidate_continuation_admission('native-thread', f.event.turn_id);
  assert.equal(recovered.continuation_entries()[0].status, 'replaced', 'historical acceptance remains readable after invalidation');
  recovered.close();
});

test('v7 migration retains original handoff history and outstanding steer state instead of resetting it', t => {
  const f = fixture(t), h = handoff().handoff; f.owner.retain({thread_id: 'native-thread', handoff: h}); f.owner.stage_reply(reply(h));
  const intent = {schema_version: 'are.codex-client-pending-turn/v2', thread_id: 'native-thread', request_key: 'before-migration',
    text_digest: sha('old'), request_binding_digest: sha('old-request'), created_at: '2026-10-12T00:00:00.000Z'};
  f.state.record_turn_intent(intent); f.state.settle_turn_intent(intent, 'old-native');
  const steer = {schema_version: 'are.codex-client-pending-steer/v1', thread_id: 'native-thread', turn_id: 'old-native',
    request_key: `steer:${randomUUID()}`, text_digest: sha('steer'), created_at: intent.created_at}; f.state.record_steer_intent(steer);
  const previous = JSON.parse(readFileSync(f.path, 'utf8')); previous.schema_version = 'are.codex-windows-client-recovery/v7'; seal(previous, 'record_digest');
  f.state.close(); writeFileSync(f.path, JSON.stringify(previous), {mode: 0o600});
  f.restart(); assert.deepEqual(f.state.continuation_entries(), previous.continuation_handoffs);
  assert.deepEqual(f.state.pending_steer_intent(), steer); assert.deepEqual(f.state.accepted_turn_results(), previous.accepted_turns);
});

test('actual hosted controller retires Stop/native completion once, without a second continuation writer or retained tools', async t => {
  const f = strictFixture(t), path = join(f.directory, 'callback.json');
  const control = await startHostedHookControl({rpc_client: f.rpc, connection_path: path,
    owns_session: thread => thread === 'native-thread', continuation_owner: f.owner});
  try {
    const connection = JSON.parse(readFileSync(path, 'utf8'));
    const callback = async event => (await fetch(connection.url, {method: 'POST', headers: {
      authorization: `Bearer ${connection.token}`, 'content-type': 'application/json'}, body: JSON.stringify(event)})).json();
    assert.equal((await callback(f.event)).ok, true);
    assert.equal(control.inspect().retained_turns, 1);
    assert.equal((await callback({hook_event_name: 'Stop', session_id: f.event.session_id, turn_id: f.event.turn_id,
      cwd: checkoutRoot, stop_hook_active: false, last_assistant_message: 'done'})).ok, true);
    const notifications = []; control.events.on('hook-observation', value => notifications.push(value));
    f.rpc.events.emit('notification', terminal('completed'));
    assert.equal(notifications.at(-1).ok, false); assert.equal(control.inspect().retained_turns, 1);
    f.state.settle_turn_intent(f.intent, f.event.turn_id, f.intent.request_binding_digest);
    f.rpc.events.emit('notification', terminal('completed'));
    assert.equal(notifications.at(-1).ok, true); assert.equal(control.inspect().retained_turns, 0);
    assert.equal(f.state.continuation_entries().length, 2);
    const bytes = readFileSync(f.path, 'utf8'); f.rpc.events.emit('notification', terminal('completed'));
    assert.equal(control.inspect().retained_turns, 0); assert.equal(readFileSync(f.path, 'utf8'), bytes);
    const oldTool = await callback({hook_event_name: 'PreToolUse', session_id: f.event.session_id, turn_id: f.event.turn_id,
      cwd: checkoutRoot, tool_name: 'exec_command', tool_use_id: 'after-terminal', tool_input: {cmd: 'never executed'}});
    assert.equal(oldTool.ok, false); assert.equal(oldTool.stdout.hookSpecificOutput, undefined);
  } finally {await control.close();}
  assert.equal(f.rpc.events.listenerCount('notification'), 0); assert.equal(f.rpc.events.listenerCount('failure'), 0);
});

test('failed durable acceptance write cannot issue a successor; exact source retention remains unresolved', async t => {
  const f = strictFixture(t); await f.owner.prepare_prompt_admission(f.event);
  const admitted = f.hooks.observe(f.event); f.owner.prepared_prompt_observation(f.event, admitted);
  const bytes = readFileSync(f.path, 'utf8'); writeFileSync(f.path, '{}', {mode: 0o600});
  assert.throws(() => f.state.settle_turn_intent(f.intent, f.event.turn_id, f.intent.request_binding_digest), /recovery-state-invalid/);
  assert.deepEqual(f.owner.observe_terminal(terminal('completed')).reason_codes, ['host-continuation.durable-native-acceptance-required']);
  assert.equal(f.hooks.observe(terminal('completed')).ok, false, 'direct in-memory completion cannot bypass durable acceptance');
  assert.equal(f.state.continuation_entries().length, 1); assert.equal(f.state.accepted_turn_results().length, 0);
  writeFileSync(f.path, bytes, {mode: 0o600}); assert.ok(f.state.pending_turn_intent());
});

for (const failRetention of [false, true]) test(`strict changed prompt holds old tools/stops before proposal assessment${failRetention ? ' even when invalidation persistence fails' : ''}`, async t => {
  const f = strictFixture(t), path = join(f.directory, 'callback.json'); let assessments = 0;
  const owner = Object.freeze({...f.owner, tool_effect_for_event: () => {assessments++; throw Error('must not assess');}});
  const control = await startHostedHookControl({rpc_client: f.rpc, connection_path: path,
    owns_session: thread => thread === 'native-thread', continuation_owner: owner});
  const bytes = () => readFileSync(f.path, 'utf8'); let retained;
  try {
    const connection = JSON.parse(readFileSync(path, 'utf8'));
    const callback = async event => (await fetch(connection.url, {method: 'POST', headers: {
      authorization: `Bearer ${connection.token}`, 'content-type': 'application/json'}, body: JSON.stringify(event)})).json();
    assert.equal((await callback(f.event)).ok, true);
    if (failRetention) {retained = bytes(); writeFileSync(f.path, '{}', {mode: 0o600});}
    assert.equal((await callback({...f.event, prompt: f.event.prompt.trim()})).ok, false);
    for (const event of [{hook_event_name: 'PreToolUse', tool_name: 'exec_command', tool_use_id: 'stale-tool', tool_input: {cmd: 'never executed'}},
      {hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'done'}]) {
      const result = await callback({...event, session_id: f.event.session_id, turn_id: f.event.turn_id, cwd: checkoutRoot});
      assert.equal(result.ok, false); assert.deepEqual(result.reason_codes, ['hosted-hooks.continuation-native-turn-held']);
    }
    assert.equal(assessments, 0);
  } finally {if (retained) writeFileSync(f.path, retained, {mode: 0o600}); await control.close();}
});

test('private dispatch selector preserves exact staged data, rechecks changes and never consumes before callback', t => {
  const f = fixture(t), {handoff: h} = handoff(), raw = '  继续 café 🌿\n ';
  assert.equal(f.owner.dispatch_input({thread_id: 'native-thread', raw_reply: raw}), null);
  f.owner.retain({thread_id: 'native-thread', handoff: h});
  assert.throws(() => f.owner.dispatch_input({thread_id: 'native-thread', raw_reply: raw}), /active-reply-required/);
  f.owner.stage_reply(reply(h, raw));
  const before = readFileSync(f.path, 'utf8'), packet = f.owner.dispatch_input({thread_id: 'native-thread', raw_reply: raw});
  assert.deepEqual(packet.continuation_context.handoff, h); assert.equal(packet.cwd, checkoutRoot);
  assert.equal(f.owner.assert_dispatch_current(packet).ok, true); assert.equal(readFileSync(f.path, 'utf8'), before);
  assert.throws(() => f.owner.dispatch_input({thread_id: 'native-thread', raw_reply: raw.trim()}), /reply-mismatch/);
  assert.throws(() => f.owner.dispatch_input({thread_id: 'native-thread', raw_reply: raw, cli_session_id: 'override'}), /selector-invalid/);
  f.restart(); assert.deepEqual(f.owner.dispatch_input({thread_id: 'native-thread', raw_reply: raw}), packet);
  const revised = reply(h, raw); revised.reply_request_id = 'new-reply'; revised.semantic_assessment.reply_request_id = 'new-reply';
  assert.throws(() => f.owner.stage_reply(revised), /reply-conflict/);
  const replaced = handoff('replacement-dispatch').handoff;
  f.owner.retain({thread_id: 'native-thread', handoff: replaced});
  f.owner.stage_reply(reply(replaced, raw)); assert.throws(() => f.owner.assert_dispatch_current(packet), /row-changed/);
  assert.equal(session(f.owner).observe(prompt(raw)).ok, true);
  assert.throws(() => f.owner.dispatch_input({thread_id: 'native-thread', raw_reply: raw}), /active-reply-required/);
});

test('existing private owner retains, stages, restarts and consumes before returning hook context', t => {
  const f = fixture(t), {handoff: h} = handoff();
  f.owner.retain({thread_id: 'native-thread', handoff: h}); f.owner.stage_reply(reply(h));
  f.restart(); const hooks = session(f.owner);
  const admitted = hooks.observe(prompt()); assert.equal(admitted.ok, true);
  assert.equal(f.state.continuation_entries()[0].status, 'consumed');
  const persisted = JSON.parse(readFileSync(f.path, 'utf8'));
  assert.equal(persisted.continuation_handoffs[0].admission.native_turn_id, 'actual-native-turn');
  assert.equal(hooks.observe(prompt()).replayed, true);
  f.restart();
  const stale = session(f.owner).observe(prompt()); assert.equal(stale.ok, false); assert.equal(stale.stdout.decision, 'block');
  assert.throws(() => f.owner.retain({thread_id: 'native-thread', handoff: h}), /handoff-reused/);
});

test('successful same-turn completion issues and durably retains a monotonic next handoff; Stop cannot issue it', t => {
  const f = fixture(t), {handoff: h, plan} = handoff(); plan.options[0].option_id = 'test-after-native';
  plan.next_action.action_id = 'test-after-native';
  f.owner.retain({thread_id: 'native-thread', handoff: h}); f.owner.stage_reply(reply(h, '继续', plan));
  const hooks = session(f.owner); assert.equal(hooks.observe(prompt('继续')).ok, true);
  hooks.observe({hook_event_name: 'Stop', session_id: 'native-thread', turn_id: 'actual-native-turn', cwd: checkoutRoot,
    stop_hook_active: false, last_assistant_message: 'done'});
  assert.equal(f.state.continuation_entries().length, 1);
  const completed = hooks.observe(terminal('completed')); assert.equal(completed.ok, true);
  assert.equal(completed.completion_scope, 'native-turn-only');
  assert.equal(f.state.continuation_entries().length, 2);
  const next = f.state.continuation_entries()[1];
  assert.equal(next.status, 'active'); assert.equal(next.handoff.issued_request_id, 'reply-1');
  assert.equal(next.handoff.next_action.authorization_ref, h.next_action.authorization_ref);
  assert.deepEqual(next.handoff.source_request, h.source_request);
  assert.equal(hooks.observe(terminal('completed')).replayed, true);
  assert.equal(f.state.continuation_entries().length, 2); f.restart();
  assert.equal(f.owner.inspect().entries[1].status, 'active');
});

for (const status of ['failed','interrupted']) test(`native ${status} does not issue a new actionable handoff`, t => {
  const f = fixture(t), {handoff: h, plan} = handoff();
  f.owner.retain({thread_id: 'native-thread', handoff: h}); f.owner.stage_reply(reply(h, 'continue', plan));
  const hooks = session(f.owner); hooks.observe(prompt()); hooks.observe(terminal(status));
  assert.equal(f.state.continuation_entries().length, 1); assert.equal(f.state.continuation_entries()[0].status, 'consumed');
});

test('replacement persists its tombstone and cannot resurrect the old action or mix native sessions', t => {
  const f = fixture(t), first = handoff('first').handoff, second = handoff('second').handoff;
  f.owner.retain({thread_id: 'native-thread', handoff: first}); f.owner.retain({thread_id: 'native-thread', handoff: second});
  assert.equal(f.state.continuation_entries()[0].status, 'replaced'); f.restart();
  assert.throws(() => f.owner.stage_reply(reply(first)), /active-handoff-mismatch/);
  assert.throws(() => f.owner.retain({thread_id: 'native-thread', handoff: first}), /handoff-reused/);
  f.owner.stage_reply(reply(second));
  assert.equal(session(f.owner).observe({...prompt(), session_id: 'other-thread'}).ok, false);
  assert.equal(f.state.continuation_entries()[1].status, 'active');
});

test('staging rejects changed scope, uncertain or stopped semantics, source drift and reply edits before persistence', t => {
  const f = fixture(t), {handoff: h} = handoff(); f.owner.retain({thread_id: 'native-thread', handoff: h});
  for (const decision of ['stop','uncertain','change','unrelated']) {
    const input = reply(h); input.semantic_assessment.decision = decision;
    assert.throws(() => f.owner.stage_reply(input), /reply-routing-refused/);
  }
  const changed = reply(h); changed.raw_reply = 'other request';
  assert.throws(() => f.owner.stage_reply(changed), /reply-routing-refused/);
  assert.equal(f.state.continuation_entries()[0].reply, null);
  f.owner.stage_reply(reply(h));
  assert.equal(session(f.owner).observe(prompt('different text')).ok, false);
  assert.equal(f.state.continuation_entries()[0].status, 'active');
  const drifted = handoff('drift').handoff; drifted.decision_profile_digest = '0'.repeat(64); seal(drifted, 'handoff_digest');
  f.owner.retain({thread_id: 'native-thread', handoff: drifted});
  assert.throws(() => f.owner.stage_reply(reply(drifted)), /reply-routing-refused/);
});

test('persistence failure withholds prompt context and creates no usable hook turn', t => {
  const f = fixture(t), {handoff: h} = handoff(); f.owner.retain({thread_id: 'native-thread', handoff: h});
  f.owner.stage_reply(reply(h));
  const bytes = readFileSync(f.path, 'utf8'); writeFileSync(f.path, '{}', {mode: 0o600});
  const hooks = session(f.owner), result = hooks.observe(prompt());
  assert.equal(result.ok, false); assert.equal(result.stdout.decision, 'block'); assert.equal(hooks.size(), 0);
  assert.equal(result.stdout.hookSpecificOutput, undefined);
  writeFileSync(f.path, bytes, {mode: 0o600});
});

test('handoff history stops at its finite budget without silent eviction', t => {
  const f = fixture(t), {handoff: base} = handoff();
  for (let index = 0; index < MAX_CLIENT_CONTINUATION_HANDOFFS; index++) {
    const h = structuredClone(base); h.next_action.action_id = `history-${index}`; seal(h, 'handoff_digest');
    f.owner.retain({thread_id: 'native-thread', handoff: h});
  }
  const before = readFileSync(f.path, 'utf8');
  assert.throws(() => f.owner.retain({thread_id: 'native-thread', handoff: base}), /history-limit/);
  assert.equal(readFileSync(f.path, 'utf8'), before); f.restart();
  assert.equal(f.state.continuation_entries().length, MAX_CLIENT_CONTINUATION_HANDOFFS);
});

test('v5/v6 migration preserves accepted turn receipts, thread bindings and unresolved steer state', t => {
  for (const version of [5,6]) {
    const f = fixture(t);
    const intent = {schema_version: 'are.codex-client-pending-turn/v1', thread_id: 'native-thread', request_key: 'existing-key',
      text_digest: sha('existing prompt'), created_at: new Date().toISOString()};
    f.state.record_turn_intent(intent); f.state.settle_turn_intent(intent, 'existing-turn');
    if (version === 6) f.state.record_steer_intent({schema_version: 'are.codex-client-pending-steer/v1', thread_id: 'native-thread',
      turn_id: 'existing-turn', request_key: `steer:${randomUUID()}`, text_digest: sha('steer'), created_at: new Date().toISOString()});
    const saved = JSON.parse(readFileSync(f.path, 'utf8')); delete saved.continuation_handoffs;
    if (version === 5) delete saved.pending_steer;
    saved.schema_version = `are.codex-windows-client-recovery/v${version}`; seal(saved, 'record_digest');
    f.state.close(); writeFileSync(f.path, JSON.stringify(saved), {mode: 0o600}); f.restart();
    assert.deepEqual(f.state.accepted_turn_results(), saved.accepted_turns);
    assert.deepEqual(f.state.pending_steer_intent(), saved.pending_steer ?? null);
    assert.deepEqual(f.state.continuation_entries(), []);
  }
});

test('a genuinely fresh Node process restores the same private handoff data, without a second live writer', t => {
  const f = fixture(t), {handoff: h} = handoff(); f.owner.retain({thread_id: 'native-thread', handoff: h});
  f.owner.stage_reply(reply(h));
  const module = new URL('../packages/codex-app-server-wrapper/src/windows-client-recovery-state.mjs', import.meta.url).href;
  const source = `import {createWindowsClientRecoveryState} from ${JSON.stringify(module)};
    const state=createWindowsClientRecoveryState({path:process.argv[1],consumer_id:'codex:human-chat'});
    state.bind_gateway(JSON.parse(process.argv[2])); console.log(JSON.stringify(state.continuation_entries().map(e=>e.status))); state.close();`;
  const live = spawnSync(process.execPath, ['--input-type=module','-e',source,f.path,JSON.stringify(f.receipt(true))], {encoding:'utf8'});
  assert.notEqual(live.status, 0); assert.match(live.stderr, /recovery-lock-held/);
  f.state.close();
  const recovered = spawnSync(process.execPath, ['--input-type=module','-e',source,f.path,JSON.stringify(f.receipt(true))], {encoding:'utf8'});
  assert.equal(recovered.status, 0, recovered.stderr); assert.deepEqual(JSON.parse(recovered.stdout), ['active']);
});

test('restart holds an unsettled admission; committed terminal/successor replay stays exact and idempotent', t => {
  const f=fixture(t),{handoff:h,plan}=handoff();plan.options[0].option_id='after-restart';plan.next_action.action_id='after-restart';
  f.owner.retain({thread_id:'native-thread',handoff:h});f.owner.stage_reply(reply(h,'continue',plan));
  assert.equal(session(f.owner).observe(prompt()).ok,true);f.restart();
  const heldBytes=readFileSync(f.path,'utf8');
  assert.equal(f.owner.observe_terminal(terminal('completed')).reason_codes[0],'host-continuation.restart-reconciliation-required');
  assert.equal(readFileSync(f.path,'utf8'),heldBytes);
  assert.equal(f.owner.inspect('native-thread').entries[0].hold_reason,'host-continuation.restart-reconciliation-required');
  const next=handoff('explicit-new-step').handoff;f.owner.retain({thread_id:'native-thread',handoff:next});
  f.owner.stage_reply(reply(next,'continue',null));
  const hooks=session(f.owner);assert.equal(hooks.observe(prompt('continue','fresh-turn')).ok,true);
  const fresh={method:'turn/completed',params:{threadId:'native-thread',turn:{id:'fresh-turn',status:'completed'}}};
  assert.equal(f.owner.observe_terminal(fresh).ok,true);
  assert.equal(f.state.continuation_entries().length,2);
  assert.equal(f.state.continuation_entries()[0].terminal,null);
  assert.equal(f.state.continuation_entries()[1].terminal.status,'completed');
  const bytes=readFileSync(f.path,'utf8');f.restart();
  assert.equal(f.owner.observe_terminal(fresh).replayed,true);
  assert.equal(readFileSync(f.path,'utf8'),bytes);
  assert.equal(f.owner.inspect('native-thread').entries[0].hold_reason,'host-continuation.restart-reconciliation-required');
  const conflict=f.owner.observe_terminal({...fresh,params:{...fresh.params,turn:{id:'fresh-turn',status:'failed'}}});assert.equal(conflict.ok,false);
  assert.equal(f.owner.inspect('native-thread').entries[1].hold_reason,'host-continuation.terminal-conflict');
  assert.equal(f.owner.observe_terminal(fresh).ok,true);
  assert.equal(f.owner.inspect('native-thread').entries[1].hold_reason,null);
  assert.equal(f.owner.inspect('native-thread').entries[0].hold_reason,'host-continuation.restart-reconciliation-required');
});

test('invalid prospective scope/action/authorization plans are refused at staging, without fake completion', t => {
  const f=fixture(t),{handoff:h,plan}=handoff();f.owner.retain({thread_id:'native-thread',handoff:h});
  for(const change of [p=>{p.next_action.scope.target_refs=['unapproved'];},p=>{p.next_action.authorization_ref='new-auth';},
    p=>{p.next_action.objective_id='new-objective';},p=>{p.next_action.scope.constraints=[];},p=>{p.options[0].option_id='other';},
    p=>{p.next_action.scope.requested_effects=['publication'];p.options[0].effect_classes=['publication'];}]){
    const candidate=structuredClone(plan);change(candidate);
    assert.throws(()=>f.owner.stage_reply(reply(h,'continue',candidate)),/continuation-plan-scope-invalid/);
    assert.equal(f.state.continuation_entries()[0].reply,null);
  }
});

test('successor persistence failure is held visibly, never half-issued, and an exact terminal retry can settle', t => {
  const f=fixture(t),{handoff:h,plan}=handoff();plan.options[0].option_id='after-held';plan.next_action.action_id='after-held';
  f.owner.retain({thread_id:'native-thread',handoff:h});f.owner.stage_reply(reply(h,'continue',plan));session(f.owner).observe(prompt());
  const bytes=readFileSync(f.path,'utf8');writeFileSync(f.path,'{}',{mode:0o600});
  const blocked=f.owner.observe_terminal(terminal('completed'));assert.equal(blocked.ok,false);
  assert.equal(f.state.continuation_entries().length,1);assert.equal(f.state.continuation_entries()[0].terminal,null);
  assert.equal(f.owner.inspect().entries[0].hold_reason,'host-continuation.terminal-unavailable');
  writeFileSync(f.path,bytes,{mode:0o600});assert.equal(f.owner.observe_terminal(terminal('completed')).ok,true);
  assert.equal(f.state.continuation_entries().length,2);assert.equal(f.owner.inspect().entries[0].hold_reason,null);
});

test('durable settlement refuses source drift and native-turn reuse, without readmitting a consumed prompt', t => {
  const f=fixture(t),{handoff:h}=handoff();f.owner.retain({thread_id:'native-thread',handoff:h});f.owner.stage_reply(reply(h));
  session(f.owner).observe(prompt());
  // Construct before admission so this tests drift, not the startup hold.
  const next=handoff('new-active').handoff;
  f.owner.retain({thread_id:'native-thread',handoff:next});f.owner.stage_reply(reply(next));
  const drifted=createHostedContinuationOwner({recovery_state:f.state,decide:()=>({ok:false,kind:'block'})});
  session(f.owner).observe(prompt('continue','drift-turn'));
  assert.equal(drifted.observe_terminal({method:'turn/completed',params:{threadId:'native-thread',turn:{id:'drift-turn',status:'completed'}}}).ok,false);
  assert.equal(drifted.inspect().entries[0].hold_reason,'host-continuation.restart-reconciliation-required');
  assert.equal(drifted.inspect().entries[1].hold_reason,'host-continuation.admitted-source-drift');
  const final=handoff('final-active').handoff;f.owner.retain({thread_id:'native-thread',handoff:final});f.owner.stage_reply(reply(final));
  const repeated=session(f.owner).observe(prompt());assert.equal(repeated.ok,false);assert.equal(repeated.stdout.decision,'block');
  assert.equal(f.state.continuation_entries()[2].status,'active');
});

for (const kind of ['prompt','tool','unbound-first-tool']) test(`durable ${kind} revision conflict cannot settle after owner restart`, t => {
  const f=fixture(t),{handoff:h,plan}=handoff();
  f.owner.retain({thread_id:'native-thread',handoff:h});f.owner.stage_reply(reply(h,'continue',plan));
  const hooks=createHookEventSession({...f.owner,enforce_supported_tool_blocks:true,
    ...(kind==='unbound-first-tool'?{tool_effect_for_event:()=>{throw Error('unbound');}}:{})});
  assert.equal(hooks.observe(prompt()).ok,true);
  let revised;
  if(kind==='prompt')revised=hooks.observe(prompt('changed'));
  else {
    const tool={hook_event_name:'PreToolUse',session_id:'native-thread',turn_id:'actual-native-turn',cwd:checkoutRoot,
      tool_name:'exec_command',tool_use_id:'same-attempt',tool_input:{command:'first'}};
    const first=hooks.observe(tool);
    if(kind==='unbound-first-tool')assert.equal(first.reason_codes[0],'events.tool-proposal-unverified');
    revised=hooks.observe({...tool,tool_input:{command:'changed'}});
  }
  assert.equal(revised.reason_codes[0],kind==='prompt'?'events.prompt-revision-conflict':'events.tool-revision-conflict');
  assert.equal(f.state.continuation_entries()[0].status,'replaced');
  assert.equal(f.owner.observe_terminal(terminal('completed')).ok,false);
  f.restart();assert.equal(f.owner.observe_terminal(terminal('completed')).ok,false);
  assert.equal(f.state.continuation_entries().length,1);assert.equal(f.state.continuation_entries()[0].terminal,null);
  assert.equal(session(f.owner).observe(prompt()).ok,false);
  assert.throws(()=>f.state.settle_continuation_terminal('native-thread',h.handoff_digest,{},null),/admission-missing/);
  assert.equal(f.state.invalidate_continuation_admission('native-thread','actual-native-turn').status,'replaced');
});

test('invalidation persistence failure still withholds in-memory tools and durable-owner terminal settlement', t=>{
  const f=fixture(t),{handoff:h,plan}=handoff();
  f.owner.retain({thread_id:'native-thread',handoff:h});f.owner.stage_reply(reply(h,'continue',plan));
  const hooks=session(f.owner);assert.equal(hooks.observe(prompt()).ok,true);
  const bytes=readFileSync(f.path,'utf8');writeFileSync(f.path,'{}',{mode:0o600});
  assert.equal(hooks.observe(prompt('changed')).reason_codes[0],'events.invalidation-retention-failed');
  assert.equal(hooks.observe(prompt()).ok,false);
  writeFileSync(f.path,bytes,{mode:0o600});
  assert.equal(f.owner.observe_terminal(terminal('completed')).reason_codes[0],'host-continuation.admission-invalidated');
  assert.equal(f.state.continuation_entries().length,1);
  f.restart();const before=readFileSync(f.path,'utf8');
  assert.equal(f.owner.observe_terminal(terminal('completed')).reason_codes[0],'host-continuation.restart-reconciliation-required');
  assert.equal(readFileSync(f.path,'utf8'),before);assert.equal(f.state.continuation_entries()[0].terminal,null);
});

const abandonment = entry => ({thread_id:entry.thread_id,handoff_digest:entry.handoff.handoff_digest,
  admission_digest:digestValue(entry.admission),disposition:'abandon'});

test('exact startup reconciliation persists abandonment before clearing its hold; retries cannot resume or issue',t=>{
  const f=fixture(t),{handoff:h,plan}=handoff();
  f.owner.retain({thread_id:'native-thread',handoff:h});f.owner.stage_reply(reply(h,'continue',plan));
  session(f.owner).observe(prompt());f.restart();
  const entry=f.state.continuation_entries()[0],body=abandonment(entry);
  const result=f.owner.reconcile(body);assert.equal(result.kind,'abandoned');assert.equal(result.already_non_actionable,false);
  assert.equal(result.native_turn_interrupted,false);assert.equal(result.successor_issued,false);
  assert.equal(f.state.continuation_entries().length,1);assert.equal(f.state.continuation_entries()[0].status,'replaced');
  assert.equal(f.state.continuation_entries()[0].terminal,null);assert.equal(f.owner.inspect().entries[0].hold_reason,null);
  const bytes=readFileSync(f.path,'utf8');assert.equal(f.owner.reconcile(body).already_non_actionable,true);assert.equal(readFileSync(f.path,'utf8'),bytes);
  f.restart();assert.equal(f.owner.reconcile(body).already_non_actionable,true);assert.equal(readFileSync(f.path,'utf8'),bytes);
  assert.equal(f.owner.observe_terminal(terminal('completed')).ok,false);assert.equal(session(f.owner).observe(prompt()).ok,false);
  assert.throws(()=>f.owner.retain({thread_id:'native-thread',handoff:h}),/handoff-reused/);
  const next=handoff('explicit-after-abandon').handoff;f.owner.retain({thread_id:'native-thread',handoff:next});
  f.owner.stage_reply(reply(next));assert.equal(session(f.owner).observe(prompt('continue','new-native-turn')).ok,true);
});

test('reconciliation rejects stale/cross-thread identities, hidden fields, resume and unheld/settled admissions',t=>{
  const f=fixture(t),{handoff:h}=handoff();f.owner.retain({thread_id:'native-thread',handoff:h});f.owner.stage_reply(reply(h));
  const hooks=session(f.owner);hooks.observe(prompt());const entry=f.state.continuation_entries()[0],body=abandonment(entry);
  assert.throws(()=>f.owner.reconcile(body),/hold-required/);f.restart();
  const bytes=readFileSync(f.path,'utf8');
  for(const candidate of [{...body,thread_id:'other-thread'},{...body,handoff_digest:'0'.repeat(64)},
    {...body,admission_digest:'0'.repeat(64)},{...body,disposition:'resume'},{...body,terminal:terminal('completed')},
    {...body,successor:handoff('forged').handoff}])assert.throws(()=>f.owner.reconcile(candidate),/reconciliation/);
  assert.equal(readFileSync(f.path,'utf8'),bytes);assert.equal(f.owner.inspect().entries[0].hold_reason,'host-continuation.restart-reconciliation-required');
  assert.throws(()=>f.state.abandon_continuation_admission('native-thread',h.handoff_digest,'0'.repeat(64)),/reconciliation-mismatch/);
  f.owner.reconcile(body);
  const next=handoff('already-settled').handoff;f.owner.retain({thread_id:'native-thread',handoff:next});f.owner.stage_reply(reply(next));
  const fresh=session(f.owner);fresh.observe(prompt('continue','settled-turn'));
  fresh.observe({method:'turn/completed',params:{threadId:'native-thread',turn:{id:'settled-turn',status:'completed'}}});
  assert.throws(()=>f.owner.reconcile(abandonment(f.state.continuation_entries()[1])),/admission-mismatch/);
});

test('failed reconciliation persistence retains the hold; exact retry and failed-invalidation recovery stay safe',t=>{
  const f=fixture(t),{handoff:h}=handoff();f.owner.retain({thread_id:'native-thread',handoff:h});f.owner.stage_reply(reply(h));
  const hooks=session(f.owner);hooks.observe(prompt());const body=abandonment(f.state.continuation_entries()[0]);
  const original=readFileSync(f.path,'utf8');writeFileSync(f.path,'{}',{mode:0o600});
  assert.equal(hooks.observe(prompt('changed')).reason_codes[0],'events.invalidation-retention-failed');
  assert.throws(()=>f.owner.reconcile(body));assert.equal(f.owner.observe_terminal(terminal('completed')).ok,false);
  writeFileSync(f.path,original,{mode:0o600});f.restart();
  assert.equal(f.owner.observe_terminal(terminal('completed')).ok,false);
  writeFileSync(f.path,'{}',{mode:0o600});assert.throws(()=>f.owner.reconcile(body));
  assert.equal(f.owner.inspect().entries[0].hold_reason,'host-continuation.restart-reconciliation-required');
  writeFileSync(f.path,original,{mode:0o600});assert.equal(f.owner.reconcile(body).kind,'abandoned');
  assert.equal(f.state.continuation_entries()[0].status,'replaced');f.restart();assert.equal(f.owner.reconcile(body).already_non_actionable,true);
});

test('reconciling one admission preserves another held tuple on the same thread',t=>{
  const f=fixture(t),first=handoff('first-held').handoff,second=handoff('second-held').handoff;
  f.owner.retain({thread_id:'native-thread',handoff:first});f.owner.stage_reply(reply(first));session(f.owner).observe(prompt());
  f.owner.retain({thread_id:'native-thread',handoff:second});f.owner.stage_reply(reply(second));
  session(f.owner).observe(prompt('continue','second-native-turn'));f.restart();
  const bodies=f.state.continuation_entries().map(abandonment);
  f.owner.reconcile(bodies[0]);assert.equal(f.state.continuation_entries()[0].status,'replaced');
  assert.equal(f.state.continuation_entries()[1].status,'consumed');
  assert.equal(f.owner.inspect().entries[1].hold_reason,'host-continuation.restart-reconciliation-required');
  const secondTerminal={method:'turn/completed',params:{threadId:'native-thread',turn:{id:'second-native-turn',status:'completed'}}};
  assert.equal(f.owner.observe_terminal(secondTerminal).ok,false);f.restart();
  assert.equal(f.owner.inspect().entries[1].hold_reason,'host-continuation.restart-reconciliation-required');
  assert.equal(f.owner.observe_terminal(secondTerminal).ok,false);
});

test('recovery refuses duplicate admitted native turns and missing successor graph references even with resealed records', t => {
  for (const kind of ['duplicate-turn','missing-successor']) {
    const f=fixture(t),{handoff:h,plan}=handoff();plan.options[0].option_id='valid-successor';plan.next_action.action_id='valid-successor';
    f.owner.retain({thread_id:'native-thread',handoff:h});f.owner.stage_reply(reply(h,'continue',plan));session(f.owner).observe(prompt());
    assert.equal(f.owner.observe_terminal(terminal('completed')).ok,true);
    const record=JSON.parse(readFileSync(f.path,'utf8'));
    if(kind==='missing-successor')record.continuation_handoffs.pop();
    else {
      const duplicate=structuredClone(record.continuation_handoffs[0]);duplicate.handoff.next_action.action_id='forged-action';
      seal(duplicate.handoff,'handoff_digest');duplicate.terminal=null;seal(duplicate,'entry_digest');record.continuation_handoffs.push(duplicate);
    }
    seal(record,'record_digest');f.state.close();writeFileSync(f.path,JSON.stringify(record),{mode:0o600});
    assert.throws(()=>createWindowsClientRecoveryState({path:f.path,consumer_id:'codex:human-chat'}),/recovery-state-invalid/);
  }
});

for (const phase of ['valid','malformed','disconnected']) test(`actual acknowledged CLI initializes once before private epoch binding (${phase} offline gateway)`, async t => {
  const validEpoch = phase !== 'malformed';
  const directory = mkdtempSync(join(tmpdir(), 'are-ack-cli-')), statePath = join(directory, 'state.json');
  const socketPath = join(directory, 'gateway.sock'), connectionPath = join(directory, 'callback.json'), methods = [];
  writeFileSync(join(directory, 'hooks.json'), JSON.stringify(hostedMcpHookProfile()), {mode: 0o600});
  let peer, child, sequence = 0;
  const server = createServer(socket => {
    peer = socket; let buffer = '', connected = false;
    socket.on('data', bytes => {
      buffer += String(bytes);
      for (let end; (end = buffer.indexOf('\n')) >= 0;) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1); if (!line) continue;
        const message = JSON.parse(line);
        if (!connected) {
          connected = true; socket.write(JSON.stringify({schema_version: GATEWAY_CONNECTED_SCHEMA, ok: true, consumer_id: 'codex:human-chat',
            lane: 'interaction-bound', backend_adapter_id: 'codex-app-server/v1', resumed: false,
            continuity: {resume_token: 'offline-ack-cli', resume_token_digest: digestValue('offline-ack-cli'), acknowledged_through: 0}, authority_effect: 'none'}) + '\n');
          continue;
        }
        if (message.schema_version) continue;
        methods.push(message.method); if (!Object.hasOwn(message, 'id')) continue;
        if (phase === 'disconnected' && message.method === 'cyberalchemy/learning/status') {socket.destroy(); continue;}
        let result = {};
        if (message.method === 'initialize') result = {platformFamily: 'unix', userAgent: 'offline-fixture'};
        if (message.method === 'cyberalchemy/gateway/connectionEpoch/get') result = {
          schema_version: 'are.gateway-connection-epoch/v1', connection_epoch_digest: '9'.repeat(64), authority_effect: 'none',
          ...(validEpoch ? {} : {extra: 'refuse'})};
        if (message.method === 'cyberalchemy/learning/status') result = {available: false, mode: 'off', lesson_application_enabled: false, authority_effect: 'none'};
        socket.write(JSON.stringify({schema_version: GATEWAY_DELIVERY_SCHEMA, sequence: ++sequence,
          message: {jsonrpc: '2.0', id: message.id, result}}) + '\n');
      }
    });
  });
  await new Promise(done => server.listen(socketPath, done));
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited;}
    peer?.destroy(); await new Promise(done => server.close(done)); rmSync(directory, {recursive: true, force: true});
  });
  const client = new URL('../packages/codex-app-server-wrapper/bin/are-codex-windows-client.mjs', import.meta.url).pathname;
  child = spawn(process.execPath, [client, '--socket', socketPath, '--repository-root', checkoutRoot, '--state-file', statePath,
    '--hook-connection-file', connectionPath, '--hook-continuation-state', '--hook-prepared-prompts', '--hook-acknowledged-prompts',
    '--require-mcp-hook-relay', '--require-restricted-mcp-catalog', '--port', '0', '--token', 'offline-auth'],
    {env: {...process.env, CODEX_HOME: directory}, stdio: ['ignore', 'ignore', 'pipe']});
  const record = await new Promise((resolve, reject) => {
    let buffer = ''; const timer = setTimeout(() => reject(Error('offline acknowledged CLI startup timeout')), 10000);
    child.once('error', error => {clearTimeout(timer); reject(error);});
    child.once('exit', code => {clearTimeout(timer); if (!buffer.includes('\n')) reject(Error(`CLI exited ${code}: ${buffer}`));});
    child.stderr.on('data', bytes => {buffer += String(bytes); const end = buffer.indexOf('\n'); if (end < 0) return;
      clearTimeout(timer); try {resolve(JSON.parse(buffer.slice(0, end)));} catch (error) {reject(error);}});
  });
  assert.deepEqual(methods.slice(0, 3), ['initialize', 'initialized', 'cyberalchemy/gateway/connectionEpoch/get']);
  assert.equal(methods.filter(method => method === 'initialize').length, 1);
  assert.equal(methods.filter(method => method === 'initialized').length, 1);
  assert.equal(methods.includes('turn/start'), false);
  if (phase === 'valid') {
    assert.equal(record.schema_version, 'are.codex-windows-client-ready/v1', JSON.stringify(record));
    const privateRecord = JSON.parse(readFileSync(statePath, 'utf8'));
    assert.equal(privateRecord.schema_version, 'are.codex-windows-client-recovery/v9');
    assert.equal(privateRecord.pending_turn, null); assert.equal(privateRecord.pending_acknowledgement, null);
    assert.deepEqual(record.prepared_admission, {require_prepared_prompts: true, require_acknowledged_prepared_prompts: true,
      rendezvous_required: true, connection_bound: true, authority_effect: 'none'});
    assert.equal((await fetch(`${record.url}healthz`)).status, 200);
  } else assert.equal(record.schema_version, 'are.codex-windows-client-start-failure/v1', JSON.stringify(record));
});

test('actual owned CLI connects authenticated durable staging, hook consumption and same-RPC successor retention with no model turn', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'are-durable-cli-')), statePath = join(directory, 'state.json');
  const socketPath = join(directory, 'gateway.sock'), connectionPath = join(directory, 'hooks.json');
  let peer = null, child = null, sequence = 0; const methods = [];
  const server = createServer(socket => {
    peer = socket; let buffer = '', connected = false;
    socket.on('data', bytes => {
      buffer += String(bytes);
      for (let end; (end = buffer.indexOf('\n')) >= 0;) {
        const line = buffer.slice(0,end); buffer = buffer.slice(end+1); if (!line) continue;
        const message = JSON.parse(line);
        if (!connected) {
          connected = true;
          socket.write(JSON.stringify({schema_version: GATEWAY_CONNECTED_SCHEMA, ok: true, consumer_id: 'codex:human-chat',
            lane: 'interaction-bound', backend_adapter_id: 'codex-app-server/v1', resumed: false,
            continuity: {resume_token: 'fixture-cli-token', resume_token_digest: digestValue('fixture-cli-token'), acknowledged_through: 0}, authority_effect: 'none'})+'\n');
          continue;
        }
        if (message.schema_version) continue;
        methods.push(message.method);
        if (['initialize','cyberalchemy/learning/status','thread/start'].includes(message.method)) {
          const result = message.method === 'initialize' ? {platformFamily:'unix',userAgent:'fixture'}
            : message.method === 'thread/start' ? {thread:{id:'native-thread'},instructionSources:[]} : {available:false};
          socket.write(JSON.stringify({schema_version:GATEWAY_DELIVERY_SCHEMA,sequence:++sequence,
            message:{jsonrpc:'2.0',id:message.id,result}})+'\n');
        }
      }
    });
  });
  await new Promise(done => server.listen(socketPath,done));
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {const exited = once(child,'exit'); child.kill('SIGTERM'); await exited;}
    peer?.destroy(); await new Promise(done => server.close(done)); rmSync(directory,{recursive:true,force:true});
  });
  const client = new URL('../packages/codex-app-server-wrapper/bin/are-codex-windows-client.mjs',import.meta.url).pathname;
  child = spawn(process.execPath,[client,'--socket',socketPath,'--repository-root',checkoutRoot,'--state-file',statePath,
    '--hook-connection-file',connectionPath,'--hook-continuation-state','--port','0','--token','fixture-auth'],{stdio:['ignore','ignore','pipe']});
  const ready = await new Promise((resolve,reject) => {
    let buffer = ''; const timer = setTimeout(() => reject(new Error('fixture CLI startup timeout')),5000);
    child.once('error',error => {clearTimeout(timer);reject(error);});
    child.once('exit',code => {clearTimeout(timer);reject(new Error(`fixture CLI startup ${code}: ${buffer}`));});
    child.stderr.on('data',bytes => {buffer+=String(bytes);const end=buffer.indexOf('\n');if(end<0)return;
      clearTimeout(timer);try{resolve(JSON.parse(buffer.slice(0,end)));}catch(error){reject(error);}});
  });
  const post = async (path, body, authenticated = true) => {
    const response = await fetch(`${ready.url}${path}`,{method:'POST',headers:{'content-type':'application/json',
      ...(authenticated?{authorization:'Bearer fixture-auth'}:{})},body:JSON.stringify(body)});
    return {status:response.status,value:await response.json()};
  };
  assert.equal((await post('api/threads',{cwd:checkoutRoot,requestKey:'thread:durable-fixture'})).status,201);
  const {handoff:h,plan} = handoff(); plan.options[0].option_id = 'after-cli'; plan.next_action.action_id = 'after-cli';
  assert.equal((await post('api/continuation/handoff',{thread_id:'native-thread',handoff:h},false)).status,401);
  assert.equal((await post('api/continuation/handoff',{thread_id:'native-thread',handoff:h})).status,200);
  assert.equal((await post('api/continuation/reply',reply(h,'continue',plan))).status,200);
  const callback = new URL('../bin/are-hook-callback.mjs',import.meta.url).pathname;
  const hook = spawn(process.execPath,[callback,connectionPath,'--fail-closed-tools','--fail-closed-bound-prompts'],{stdio:['pipe','pipe','pipe']});
  let output='',error='';hook.stdout.on('data',bytes=>output+=String(bytes));hook.stderr.on('data',bytes=>error+=String(bytes));
  hook.stdin.end(JSON.stringify(prompt()));const [code]=await once(hook,'exit');assert.equal(code,0,error);
  assert.equal(JSON.parse(output).hookSpecificOutput.hookEventName,'UserPromptSubmit');
  assert.equal(JSON.parse(readFileSync(statePath,'utf8')).continuation_handoffs[0].status,'consumed');
  peer.write(JSON.stringify({schema_version:GATEWAY_DELIVERY_SCHEMA,sequence:++sequence,message:terminal('completed')})+'\n');
  let rows=[];
  for(let attempt=0;attempt<100;attempt++){
    rows=JSON.parse(readFileSync(statePath,'utf8')).continuation_handoffs;if(rows.length===2)break;
    await new Promise(done=>setTimeout(done,20));
  }
  assert.equal(rows.length,2);assert.equal(rows[1].status,'active');
  const inspected=await post('api/continuation/status',{thread_id:'native-thread'});
  assert.equal(inspected.status,200);assert.equal(inspected.value.value.entries.length,2);
  assert.equal(JSON.stringify(inspected.value).includes(h.source_request.raw_request),false);
  // Exercise the actual authenticated endpoint after a local revision hold.
  const successor=rows[1].handoff,staged=reply(successor);
  staged.reply_request_id='cli-second-reply';staged.semantic_assessment.reply_request_id='cli-second-reply';
  assert.equal((await post('api/continuation/reply',staged)).status,200);
  const runHook=async event=>{
    const command=spawn(process.execPath,[callback,connectionPath,'--fail-closed-tools','--fail-closed-bound-prompts'],{stdio:['pipe','pipe','pipe']});
    let stdout='',stderr='';command.stdout.on('data',bytes=>stdout+=String(bytes));command.stderr.on('data',bytes=>stderr+=String(bytes));
    command.stdin.end(JSON.stringify(event));const [status]=await once(command,'exit');return {status,stdout,stderr};
  };
  const secondPrompt=prompt('continue','cli-second-turn');assert.equal((await runHook(secondPrompt)).status,0);
  assert.equal((await runHook({...secondPrompt,prompt:'changed proposal'})).status,2);
  const held=JSON.parse(readFileSync(statePath,'utf8')).continuation_handoffs[1],abandon=abandonment(held);
  assert.equal((await post('api/continuation/reconcile',abandon,false)).status,401);
  assert.equal((await post('api/continuation/reconcile',{...abandon,thread_id:'unloaded'})).status,409);
  assert.equal((await post('api/continuation/reconcile',{...abandon,admission_digest:'0'.repeat(64)})).status,409);
  const reconciled=await post('api/continuation/reconcile',abandon);assert.equal(reconciled.status,200);
  assert.equal(reconciled.value.value.kind,'abandoned');assert.equal(reconciled.value.value.already_non_actionable,true);
  assert.equal(reconciled.value.value.successor_issued,false);
  assert.equal((await post('api/continuation/reconcile',abandon)).status,200);
  assert.equal((await post('api/continuation/status',{thread_id:'native-thread'})).value.value.entries[1].hold_reason,null);
  assert.equal(JSON.parse(readFileSync(statePath,'utf8')).continuation_handoffs[1].terminal,null);
  assert.equal(methods.filter(method=>method==='initialize').length,1);assert.equal(methods.filter(method=>method==='turn/start').length,0);
  assert.equal(methods.filter(method=>method==='turn/interrupt').length,0);
});
