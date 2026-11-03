import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createHostedPreparedPromptOwner} from '../src/hosted-prepared-prompt-owner.mjs';
import {decide} from '../src/decision-cli.mjs';
import {sealContinuationEntry} from '../packages/codex-app-server-wrapper/src/client-continuation-state.mjs';
import {createWindowsClientRecoveryState} from '../packages/codex-app-server-wrapper/src/windows-client-recovery-state.mjs';
import {digestValue} from '../packages/codex-app-server-wrapper/src/canonical.mjs';
import {GATEWAY_CONNECTED_SCHEMA, GATEWAY_PREPARED_PROMPT_GET} from '../packages/codex-app-server-wrapper/src/gateway.mjs';
import {materializePreparedPromptEvidence} from '../packages/codex-app-server-wrapper/src/prepared-prompt-evidence.mjs';
import {materializeNativeAcknowledgement} from '../packages/codex-app-server-wrapper/src/native-acknowledgement-contract.mjs';

const sourceTest = process.platform === 'win32' ? test.skip : test;
const sha = value => createHash('sha256').update(value).digest('hex');
const seal = material => ({...material, receipt_digest: digestValue(material)});
function fixture(t, acknowledged = false) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'are-prepared-owner-'))), path = join(directory, 'state.json');
  const epoch = '9'.repeat(64);
  let state = createWindowsClientRecoveryState({path, consumer_id: 'codex:human-chat', ...(acknowledged ? {
    acknowledgement_phase: true, require_admission_rendezvous: true, connection_epoch_digest: epoch,
    assert_connection_current: () => true} : {})}), owner;
  t.after(() => {owner?.close(); state.close(); rmSync(directory, {recursive: true, force: true});});
  const gatewayReceipt = resumed => ({schema_version: GATEWAY_CONNECTED_SCHEMA, ok: true,
    consumer_id: 'codex:human-chat', resumed, continuity: {resume_token: 'private-token', resume_token_digest: digestValue('private-token')}});
  state.bind_gateway(gatewayReceipt(false)); state.record_thread('native-thread');
  const event = {hook_event_name: 'UserPromptSubmit', session_id: 'native-thread', turn_id: 'native-turn',
    cwd: directory, prompt: '  exact original prompt ç\n'};
  const intent = {schema_version: 'are.codex-client-pending-turn/v3', thread_id: event.session_id,
    request_key: 'private-initial-key', text_digest: sha(event.prompt), request_binding_digest: 'a'.repeat(64),
    cwd: directory, created_at: '2026-10-11T00:00:00.000Z', prompt_admission: null};
  const expected = {thread_id: intent.thread_id, request_key: intent.request_key,
    request_binding_digest: intent.request_binding_digest, prompt_sha256: intent.text_digest};
  // Integrity-only offline fixture. Real proof ownership is tested by the
  // gateway/real-wrapper reader tests, not inferred from this resealed receipt.
  const receipt = seal({schema_version: 'are.codex-model-entry-receipt/v1', source: 'direct',
    thread_ref: `backend-thread:${digestValue(intent.thread_id)}`, request_binding_digest: intent.request_binding_digest,
    forwarded_message_digest: 'b'.repeat(64), objective_resolution_digest: 'c'.repeat(64), objective_state_digest: 'd'.repeat(64),
    objective_id_digest: 'e'.repeat(64), requirement_continuity_digest: 'f'.repeat(64), route_id: 'CA2-ROUTE-IMPLEMENT',
    route_decision_digest: '1'.repeat(64), context_envelope_digest: '2'.repeat(64), plan_context_digest: null,
    semantic_state_digest: '3'.repeat(64), reasoning_checkpoint_digest: '4'.repeat(64), authority_effect: 'none'});
  const packet = materializePreparedPromptEvidence(expected, receipt), calls = [], events = new EventEmitter();
  let handler = async () => packet, failed = false;
  const rpc = {events, inspect: () => ({closed: false, failure: failed, transport: {connected: !failed, failed}}),
    request: async (method, params) => {calls.push({method, params}); return handler(params);}};
  owner = createHostedPreparedPromptOwner({recovery_state: state, rpc_client: rpc});
  return {path, directory, event, intent, packet, calls, rpc, epoch, receipt,
    get owner() {return owner;}, get state() {return state;}, record() {state.record_turn_intent(intent);},
    setHandler(value) {handler = value;}, fail() {failed = true; events.emit('failure', Error('offline-transport-fault'));},
    restart() {owner.close(); state.close(); state = createWindowsClientRecoveryState({path, consumer_id: 'codex:human-chat'});
      state.bind_gateway(gatewayReceipt(true)); owner = createHostedPreparedPromptOwner({recovery_state: state, rpc_client: rpc});}};
}

function nativeAcknowledgement(f) {
  const observation = {kind: 'turn-start-accepted', thread_ref: f.receipt.thread_ref, turn_ref: digestValue(f.event.turn_id),
    request_key_digest: digestValue(f.intent.request_key), request_digest: f.intent.request_binding_digest, response_digest: '8'.repeat(64)};
  return materializeNativeAcknowledgement({thread_id: f.intent.thread_id, request_key: f.intent.request_key,
    native_turn_id: f.event.turn_id, request_binding_digest: f.intent.request_binding_digest, prompt_sha256: f.intent.text_digest,
    connection_epoch_digest: f.epoch, model_entry_receipt: f.receipt,
    host_observation: {...observation, observation_digest: digestValue(observation)}});
}
const phaseError = () => Object.assign(Error('phase changed'), {code: 'rpc.response-error', details: {
  code: -32093, message: 'Gateway prepared prompt is not verified', data: {authority_effect: 'none',
    reason_codes: ['gateway.prepared-prompt-binding-mismatch']}}});
for (const phase of ['hook-first', 'ACK-first', 'ACK-in-flight', 'native-ACK-before-private'])
sourceTest(`strict initial callback uses real private window through ${phase}`, async t => {
  const f = fixture(t, true); f.record(); const window = f.state.begin_admission_window(f.intent), proof = nativeAcknowledgement(f);
  const acknowledgedPacket = materializePreparedPromptEvidence({thread_id: f.intent.thread_id,
    request_key: f.intent.request_key, request_binding_digest: f.intent.request_binding_digest, prompt_sha256: f.intent.text_digest,
    native_turn_id: f.event.turn_id, acknowledgement_digest: proof.acknowledgement_digest, connection_epoch_digest: f.epoch}, f.receipt,
    {acknowledgement: proof, binding_checkpoint_digest: '7'.repeat(64)});
  if (phase === 'ACK-first') f.state.record_native_acknowledgement(f.intent, proof);
  let calls = 0;
  f.setHandler(params => {
    calls++;
    if (params.nativeTurnId) return acknowledgedPacket;
    if (phase === 'ACK-in-flight') f.state.record_native_acknowledgement(f.intent, proof);
    if (phase === 'native-ACK-before-private') {
      setImmediate(() => f.state.record_native_acknowledgement(f.intent, proof)); throw phaseError();
    }
    return f.packet;
  });
  const admitted = await f.owner.admit(f.event); assert.equal(admitted.ok, true, JSON.stringify(admitted));
  assert.equal(admitted.evidence.schema_version, phase === 'hook-first' ? 'are.gateway-prepared-prompt/v1' : 'are.gateway-prepared-prompt/v3');
  assert.equal(calls, ['ACK-in-flight', 'native-ACK-before-private'].includes(phase) ? 2 : 1);
  if (phase === 'hook-first') f.state.record_native_acknowledgement(f.intent, proof);
  await window.wait_for_admission();
  assert.equal(f.state.settle_turn_intent(f.intent, f.event.turn_id, f.intent.request_binding_digest).schema_version, 'are.codex-client-accepted-turn/v5');
  assert.equal(window.inspect().status, 'settled');
});
sourceTest('phase refusal never invents ACK and times out without consuming', async t => {
  const f = fixture(t, true); f.record(); const window = f.state.begin_admission_window(f.intent, {timeout_ms: 50});
  f.setHandler(() => {throw phaseError();});
  assert.equal((await f.owner.admit(f.event)).ok, false);
  assert.equal(window.inspect().reason, 'timeout'); assert.equal(f.calls.length, 1);
  assert.equal(f.state.pending_turn_intent().prompt_admission, null); assert.equal(f.state.accepted_turn_results().length, 0);
});
sourceTest('ACK in helper return microtask cannot consume a stale initial v1 proof', async t => {
  const f = fixture(t, true); f.owner.close();
  let reads = 0;
  const owner = createHostedPreparedPromptOwner({rpc_client: f.rpc, recovery_state: {...f.state,
    pending_native_acknowledgement: () => {
      const value = f.state.pending_native_acknowledgement();
      if (++reads === 2) queueMicrotask(() => f.state.record_native_acknowledgement(f.intent, nativeAcknowledgement(f)));
      return value;
    }}});
  t.after(() => owner.close());
  f.record(); const window = f.state.begin_admission_window(f.intent);
  assert.equal((await owner.admit(f.event)).ok, false); assert.equal(window.inspect().reason, 'proof-unavailable');
  assert.equal(f.state.pending_turn_intent().prompt_admission, null); assert.equal(f.state.accepted_turn_results().length, 0);
});
sourceTest('other RPC errors hold immediately instead of waiting for a phase retry', async t => {
  const f = fixture(t, true); f.record(); const window = f.state.begin_admission_window(f.intent);
  f.setHandler(() => {const error = phaseError(); error.details.data.reason_codes = ['gateway.prepared-prompt-unavailable']; throw error;});
  assert.equal((await f.owner.admit(f.event)).ok, false); assert.equal(window.inspect().reason, 'rpc-failed');
  assert.equal(f.calls.length, 1); assert.equal(f.state.pending_turn_intent().prompt_admission, null);
});

function stageContinuation(f) {
  const scope = {objective_kind: 'implement', requested_effects: ['implementation'], target_refs: ['bounded-tests'], constraints: ['Offline fixtures only']};
  const request = {schema_version: 'are.cli-request/v1', session_id: 'fixture-cli-session', request_id: 'fixture-source-request',
    request: {raw_request: 'Implement bounded tests', ...scope, field_postures: {request_id: 'inferred', raw_request: 'explicit',
      objective_kind: 'explicit', requested_effects: 'inferred', target_refs: 'inferred', constraints: 'inferred', evidence_refs: 'absent'}}};
  const routed = decide('route', request); assert.equal(routed.kind, 'direct');
  const continued = decide('continue', {...request, previous_receipt: routed.receipt, continuation: {
    completion: {completion_id: 'fixture-step', status: 'completed', continuation_required: true, evidence_refs: ['offline-fixture']},
    options: [{option_id: 'fixture-next', route_id: 'CA2-ROUTE-IMPLEMENT', effect_classes: ['implementation'], reversible: true, owner_gate_ref: 'Fixture-only source scope'}],
    next_action: {objective_id: 'fixture-objective', action_id: 'fixture-next', description: 'Next offline test', scope, authorization_ref: 'user:fixture-source'}}});
  const handoff = continued.result.handoff; assert.ok(handoff);
  f.state.retain_continuation(f.intent.thread_id, handoff);
  f.state.stage_continuation_reply(f.intent.thread_id, handoff.handoff_digest, {cwd: f.directory, raw_reply: 'continue',
    reply_request_id: 'fixture-reply', semantic_assessment: {}, continuation_plan: null});
  return handoff;
}

for (const accepted of [false, true]) sourceTest(`continuation cannot consume a ${accepted ? 'accepted' : 'pending'} initial native tuple`, async t => {
  const f = fixture(t); f.record(); assert.equal((await f.owner.admit(f.event)).ok, true);
  if (accepted) f.state.settle_turn_intent(f.intent, f.event.turn_id, f.intent.request_binding_digest);
  const h = stageContinuation(f);
  assert.throws(() => f.state.consume_continuation(f.intent.thread_id, h.handoff_digest,
    {native_turn_id: f.event.turn_id, event_digest: '5'.repeat(64), binding_digest: '6'.repeat(64)}), /native-turn-reused/);
  assert.equal(f.state.continuation_entries()[0].admission, null);
});

sourceTest('initial owner cannot consume a continuation native tuple, even after its abandonment tombstone', async t => {
  const f = fixture(t), h = stageContinuation(f);
  const admission = {native_turn_id: f.event.turn_id, event_digest: '5'.repeat(64), binding_digest: '6'.repeat(64)};
  f.state.consume_continuation(f.intent.thread_id, h.handoff_digest, admission);
  f.state.abandon_continuation_admission(f.intent.thread_id, h.handoff_digest, digestValue(admission)); f.record();
  assert.equal((await f.owner.admit(f.event)).ok, false); assert.equal(f.state.pending_turn_intent().prompt_admission, null);
});

for (const accepted of [false, true]) sourceTest(`resealed recovery cannot load dual owners for a ${accepted ? 'accepted' : 'pending'} native tuple`, async t => {
  const f = fixture(t); f.record(); assert.equal((await f.owner.admit(f.event)).ok, true);
  if (accepted) f.state.settle_turn_intent(f.intent, f.event.turn_id, f.intent.request_binding_digest);
  stageContinuation(f);
  const record = JSON.parse(readFileSync(f.path, 'utf8')), {record_digest, ...material} = record;
  const {entry_digest, ...entry} = material.continuation_handoffs[0];
  material.continuation_handoffs[0] = sealContinuationEntry({...entry, status: 'consumed',
    admission: {native_turn_id: f.event.turn_id, event_digest: '5'.repeat(64), binding_digest: '6'.repeat(64)}});
  f.owner.close(); f.state.close(); writeFileSync(f.path, JSON.stringify({...material, record_digest: digestValue(material)}), {mode: 0o600});
  assert.throws(() => createWindowsClientRecoveryState({path: f.path, consumer_id: 'codex:human-chat'}), /native-owner-collision/);
});

sourceTest('same RPC prepared evidence is consumed durably before digest-only observation and exact acceptance', async t => {
  const f = fixture(t); f.record(); const result = await f.owner.admit(f.event);
  assert.equal(result.ok, true); assert.equal(result.kind, 'prepared'); assert.equal(result.authority_effect, 'none');
  assert.deepEqual(f.calls, [{method: GATEWAY_PREPARED_PROMPT_GET, params: {threadId: f.intent.thread_id,
    requestKey: f.intent.request_key, requestBindingDigest: f.intent.request_binding_digest, promptSha256: f.intent.text_digest}}]);
  const disk = JSON.parse(readFileSync(f.path, 'utf8')); assert.equal(disk.pending_turn.prompt_admission.status, 'consumed');
  assert.equal(digestValue(disk.pending_turn.prompt_admission), result.admission_digest);
  for (const privateValue of [f.event.prompt, f.intent.request_key, f.intent.thread_id, f.directory]) {
    assert.equal(JSON.stringify(result).includes(privateValue), false);
  }
  assert.equal(readFileSync(f.path, 'utf8').includes(f.event.prompt), false);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < 4096);
  assert.equal((await f.owner.admit(f.event)).ok, false); assert.equal(f.calls.length, 1);
  const accepted = f.state.settle_turn_intent(f.intent, f.event.turn_id, f.intent.request_binding_digest);
  assert.equal(accepted.prompt_admission.native_turn_id, f.event.turn_id);
  assert.equal((await f.owner.admit(f.event)).ok, false); assert.equal(f.calls.length, 1);
});

for (const accepted of [false, true]) sourceTest(`changed native callback invalidates ${accepted ? 'accepted' : 'pending'} admission durably`, async t => {
  const f = fixture(t); f.record(); assert.equal((await f.owner.admit(f.event)).ok, true);
  if (accepted) f.state.settle_turn_intent(f.intent, f.event.turn_id, f.intent.request_binding_digest);
  const changed = await f.owner.admit({...f.event, prompt: 'different request'}); assert.equal(changed.ok, false);
  assert.match(changed.reason_codes[0], /revision-conflict/);
  const entry = accepted ? f.state.last_turn_result() : f.state.pending_turn_intent();
  assert.equal(entry.prompt_admission.status, 'invalidated'); f.restart();
  assert.equal((await f.owner.admit(f.event)).ok, false);
});

sourceTest('wrong native thread, literal whitespace, cwd, metadata and expanded events never query the proof reader', async t => {
  const f = fixture(t); f.record();
  for (const changes of [{session_id: 'foreign'}, {turn_id: ' '}, {prompt: f.event.prompt.trim()}, {cwd: tmpdir()},
    {cwd: 'relative'}, {extra: true}, {model: []}, {prompt: ''}, {prompt: 'x'.repeat(65537)}]) {
    assert.equal((await f.owner.admit({...f.event, ...changes})).ok, false);
  }
  assert.equal(f.calls.length, 0); assert.equal(f.state.pending_turn_intent().prompt_admission, null);
});

sourceTest('cwd alias is refused before any callback path is resolved; canonical path drift stays held', async t => {
  const f = fixture(t); f.record(); const alias = join(f.directory, 'alias'); symlinkSync(f.directory, alias);
  assert.equal((await f.owner.admit({...f.event, cwd: alias})).ok, false);
  assert.equal(f.calls.length, 0); assert.equal(f.state.pending_turn_intent().prompt_admission, null);
});

for (const consumed of [false, true]) sourceTest(`restart never reconstructs ${consumed ? 'consumed' : 'unconsumed'} prompt authority`, async t => {
  const f = fixture(t); f.record(); if (consumed) assert.equal((await f.owner.admit(f.event)).ok, true);
  f.restart(); const before = f.calls.length; assert.equal((await f.owner.admit(f.event)).ok, false);
  assert.equal(f.calls.length, before); assert.equal(f.owner.inspect().recovered_pending, true);
});

sourceTest('acceptance before hook is held, not inferred to have preceded model execution', async t => {
  const f = fixture(t); f.record();
  assert.throws(() => f.state.settle_turn_intent(f.intent, f.event.turn_id, f.intent.request_binding_digest), /prompt-acceptance-mismatch/);
  f.setHandler(async () => {throw Error('prepared entry no longer pending');});
  assert.equal((await f.owner.admit(f.event)).ok, false); assert.ok(f.state.pending_turn_intent());
  assert.equal(f.state.pending_turn_intent().prompt_admission, null);
});

sourceTest('missing, tampered or expanded prepared proof cannot consume the pending owner', async t => {
  for (const invalid of [null, {}, {authority_effect: 'approved'}, 'invalid']) {
    const f = fixture(t); f.record(); f.setHandler(async () => invalid);
    assert.equal((await f.owner.admit(f.event)).ok, false); assert.equal(f.state.pending_turn_intent().prompt_admission, null);
    assert.equal((await f.owner.admit(f.event)).ok, false); assert.equal(f.calls.length, 1);
  }
});

sourceTest('transport failure and owner close during proof await prevent consumption', async t => {
  for (const action of ['fail', 'close']) {
    const f = fixture(t); f.record(); let release;
    f.setHandler(() => new Promise(resolve => {release = resolve;}));
    const admission = f.owner.admit(f.event);
    if (action === 'fail') f.fail(); else f.owner.close(); release(f.packet);
    assert.equal((await admission).ok, false); assert.equal(f.state.pending_turn_intent().prompt_admission, null);
  }
});

sourceTest('concurrent callbacks hold the in-flight association; mutation of caller object cannot change its snapshot', async t => {
  const f = fixture(t); f.record(); let release;
  f.setHandler(() => new Promise(resolve => {release = resolve;}));
  const event = {...f.event}, first = f.owner.admit(event); event.prompt = 'caller mutation';
  assert.equal((await f.owner.admit(f.event)).ok, false); release(f.packet);
  assert.equal((await first).ok, false); assert.equal(f.state.pending_turn_intent().prompt_admission, null);
  assert.equal(f.calls[0].params.promptSha256, f.intent.text_digest);
});

sourceTest('caller mutation during await cannot change the consumed original event digest', async t => {
  const f = fixture(t); f.record(); let release;
  f.setHandler(() => new Promise(resolve => {release = resolve;}));
  const original = {...f.event}, first = f.owner.admit(original); original.prompt = 'mutated'; release(f.packet);
  assert.equal((await first).ok, true); assert.equal(f.state.pending_turn_intent().prompt_admission.event_digest, digestValue(f.event));
});

sourceTest('the private writer rechecks pending identity after proof retrieval rather than trusting a stale snapshot', async t => {
  const f = fixture(t); f.record(); f.setHandler(async () => {
    f.state.reject_turn_intent(f.intent, 'reasoning.preflight-failed');
    f.state.record_turn_intent({...f.intent, request_key: 'replacement-key'}); return f.packet;
  });
  assert.equal((await f.owner.admit(f.event)).ok, false);
  assert.equal(f.state.pending_turn_intent().request_key, 'replacement-key');
  assert.equal(f.state.pending_turn_intent().prompt_admission, null);
});

sourceTest('changed private pending tuple and recovery CAS failure refuse successful evidence projection', async t => {
  const f = fixture(t); f.record();
  f.setHandler(async () => {
    const record = JSON.parse(readFileSync(f.path, 'utf8')), {record_digest, ...material} = record;
    material.pending_turn.request_key = 'foreign-written-key';
    writeFileSync(f.path, JSON.stringify({...material, record_digest: digestValue(material)}), {mode: 0o600});
    return f.packet;
  });
  assert.equal((await f.owner.admit(f.event)).ok, false);
  assert.equal(f.state.pending_turn_intent().prompt_admission, null);
  assert.equal(JSON.parse(readFileSync(f.path, 'utf8')).pending_turn.prompt_admission, null);
});

sourceTest('legacy v2 pending and missing live intent cannot fall back to routing or synthetic continuation', async t => {
  const f = fixture(t); assert.equal((await f.owner.admit(f.event)).ok, false);
  const {cwd, prompt_admission, ...legacy} = f.intent;
  f.state.record_turn_intent({...legacy, schema_version: 'are.codex-client-pending-turn/v2'});
  assert.equal((await f.owner.admit(f.event)).ok, false); assert.equal(f.calls.length, 0);
});
