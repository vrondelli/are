import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {EventEmitter} from 'node:events';
import {mkdtempSync, readFileSync, rmSync, writeFileSync,renameSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {decide} from '../src/decision-cli.mjs';
import {checkoutRoot} from '../src/prompt-hook.mjs';
import {createHostedContinuationOwner} from '../src/hosted-continuation-owner.mjs';
import {createHostedPreparedPromptOwner} from '../src/hosted-prepared-prompt-owner.mjs';
import {createWindowsClientRecoveryState,verifyOriginAssociatedRecoveryRecord} from '../packages/codex-app-server-wrapper/src/windows-client-recovery-state.mjs';
import {materializeNativeAcknowledgement} from '../packages/codex-app-server-wrapper/src/native-acknowledgement-contract.mjs';
import {validPrivateOriginAssociation} from '../packages/codex-app-server-wrapper/src/private-origin-association.mjs';
import {validPrivateHistoryCoverage} from '../packages/codex-app-server-wrapper/src/private-history-coverage.mjs';
import {stagedContinuationPacket,retainedContinuationBinding} from '../packages/codex-app-server-wrapper/src/client-continuation-state.mjs';
import {hostedContinuationRequest} from '../packages/codex-app-server-wrapper/src/hosted-continuation-input.mjs';
import {materializeTurnRejectionProof} from '../packages/codex-app-server-wrapper/src/turn-rejection-proof.mjs';
import {digestValue} from '../packages/codex-app-server-wrapper/src/canonical.mjs';
import {GATEWAY_CONNECTED_SCHEMA} from '../packages/codex-app-server-wrapper/src/gateway.mjs';
import {GATEWAY_COMPLETED_OBJECTIVE_GET, materializeCompletedObjectiveOrigin} from '../packages/codex-app-server-wrapper/src/completed-objective-origin.mjs';

const sha = text => createHash('sha256').update(text).digest('hex');
const scope = {objective_kind: 'implement', requested_effects: ['implementation'], target_refs: ['bounded-tests'], constraints: ['Offline fixtures only']};
const plan = () => ({options: [{option_id: 'next-source', route_id: 'CA2-ROUTE-IMPLEMENT', effect_classes: ['implementation'],
  reversible: true, owner_gate_ref: 'Existing owner scope'}], next_action: {action_id: 'next-source', description: 'Continue bounded offline tests',
  scope: structuredClone(scope), authorization_ref: 'user:existing-source-request'}});
function fixture(t, {readHook = () => {}, persistHook = null, failInvalidation = false,originSelected=false,
  transportRaw=null,persistenceObserver=null} = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'are-originating-source-')), path = join(directory, 'state.json');
  let rpc;
  const epoch=sha('origin-epoch'),options={path,consumer_id:'codex:human-chat',...(originSelected?{
    acknowledgement_phase:true,require_admission_rendezvous:true,connection_epoch_digest:epoch,
    assert_connection_current:()=>rpc?.inspect().transport.connected===true,retirement_phase:true,
    read_turn_rejection:async q=>materializeTurnRejectionProof({consumer_id:'codex:human-chat',thread_id:q.threadId,request_key:q.requestKey,
      request_binding_digest:q.requestBindingDigest,connection_epoch_digest:q.connectionEpochDigest,response_digest:sha('fixture-rejection'),
      response_error_digest:q.responseErrorDigest}),origin_association_phase:true,
    read_completed_objective:q=>rpc.request(GATEWAY_COMPLETED_OBJECTIVE_GET,q),evaluate_source_route:source=>decide('route',source),
    persistence_observer:persistenceObserver}: {})};
  const state = createWindowsClientRecoveryState(options);
  const ownedStates=[state];
  state.bind_gateway({schema_version: GATEWAY_CONNECTED_SCHEMA, ok: true, consumer_id: 'codex:human-chat', resumed: false,
    continuity: {resume_token: 'private-source-fixture', resume_token_digest: digestValue('private-source-fixture')}});
  state.record_thread('native-thread');
  const raw = 'Implement bounded offline tests', nativeId = 'actual-source-native-objective';
  const receiptMaterial = {schema_version: 'are.codex-model-entry-receipt/v1', source: 'direct', thread_ref: `backend-thread:${digestValue('native-thread')}`,
    request_binding_digest: sha('actual-source-params'), route_id: 'CA2-ROUTE-IMPLEMENT', plan_context_digest: null, authority_effect: 'none'};
  for (const key of ['forwarded_message_digest','objective_resolution_digest','objective_state_digest','objective_id_digest','requirement_continuity_digest',
    'route_decision_digest','context_envelope_digest','semantic_state_digest','reasoning_checkpoint_digest']) receiptMaterial[key] = sha(key);
  receiptMaterial.objective_id_digest = digestValue(nativeId);
  const receipt = {...receiptMaterial, receipt_digest: digestValue(receiptMaterial)};
  const sourceContext = {schema_version: 'are.request-context/v1', request_id: 'original-native-request', raw_request: raw, ...structuredClone(scope),
    evidence_refs: ['fixture:original-signed-context'], field_postures: {request_id: 'inferred', raw_request: 'explicit', objective_kind: 'explicit',
      requested_effects: 'explicit', target_refs: 'explicit', constraints: 'explicit', evidence_refs: 'inferred'}};
  const profile = decide('route', {schema_version: 'are.cli-request/v1', session_id: 'profile-query', request_id: 'profile-query',
    request: {raw_request: raw, ...scope, field_postures: sourceContext.field_postures}}).receipt.decision_profile_digest;
  let calls = 0, disconnected = false, owner;
  rpc = {events: new EventEmitter(), inspect: () => ({closed: false, transport: {connected: !disconnected}}), request: async (method, query) => {
    assert.equal(method, GATEWAY_COMPLETED_OBJECTIVE_GET); calls++;
    const expected = {thread_id: query.threadId, request_key: query.requestKey, request_binding_digest: query.requestBindingDigest,
      prompt_sha256: query.promptSha256, turn_id: query.turnId};
    // Explicit mock evidence: actual wrapper association is tested separately
    // through the real gateway/fake-child test, never inferred from this fixture.
    const proof = materializeCompletedObjectiveOrigin({...expected, native_objective_id: nativeId, source_context: sourceContext,
      model_entry_receipt: receipt, completion_frontier_digest: sha('actual-native-frontier'), completion_checkpoint_digest: sha('actual-completion-checkpoint'),
      completion_message_digest: sha('actual-native-completion'), decision_profile_digest: profile});
    return await readHook({state, owner, expected, proof, count: calls}) ?? proof;
  }};
  const selectedState = persistHook ? {...state, retain_originating_continuation: (...args) => persistHook(state, args)} : state;
  const initialOwner = createHostedPreparedPromptOwner({recovery_state: failInvalidation ? {...state,
    invalidate_pending_prompt: () => {throw Error('fixture-invalidation-fsync-failed');}} : state, rpc_client: rpc});
  owner = createHostedContinuationOwner({recovery_state: selectedState, require_prepared_dispatch: true, rpc_client: rpc,
    initial_prompt_owner: initialOwner});
  const pending = {schema_version: 'are.codex-client-pending-turn/v3', thread_id: 'native-thread', request_key: 'initial-source',
    text_digest: sha(transportRaw??raw), request_binding_digest: receipt.request_binding_digest, created_at: '2026-10-12T00:00:00Z', cwd: checkoutRoot, prompt_admission: null};
  state.record_turn_intent(pending);
  const window=originSelected?state.begin_admission_window(pending):null;
  const initialEvent = {hook_event_name: 'UserPromptSubmit', session_id: pending.thread_id, turn_id: 'actual-native-turn', cwd: checkoutRoot, prompt: transportRaw??raw};
  if(originSelected) {
    const observation={kind:'turn-start-accepted',thread_ref:receipt.thread_ref,turn_ref:digestValue(initialEvent.turn_id),
      request_key_digest:digestValue(pending.request_key),request_digest:pending.request_binding_digest,response_digest:sha('origin-response')};
    state.record_native_acknowledgement(pending,materializeNativeAcknowledgement({thread_id:pending.thread_id,request_key:pending.request_key,
      native_turn_id:initialEvent.turn_id,prompt_sha256:pending.text_digest,request_binding_digest:pending.request_binding_digest,
      connection_epoch_digest:epoch,model_entry_receipt:receipt,host_observation:{...observation,observation_digest:digestValue(observation)}}));
  }
  state.consume_pending_prompt(pending, {native_turn_id: 'actual-native-turn', event_digest: digestValue(initialEvent),
    prepared_evidence_digest: sha('actual-prepared-proof'), model_entry_receipt_digest: receipt.receipt_digest, status: 'consumed'});
  const accepted = state.settle_turn_intent(state.pending_turn_intent(), 'actual-native-turn', pending.request_binding_digest);
  t.after(() => {owner.close(); initialOwner.close(); for(const s of ownedStates)s.close(); rmSync(directory, {recursive: true, force: true});});
  window?.close();
  return {state, owner, initialOwner, initialEvent, accepted, path, receipt, sourceContext,options,track:s=>ownedStates.push(s), input: () => ({thread_id: 'native-thread', request_key: 'initial-source', plan: plan()}),
    get calls() {return calls;}, disconnect() {disconnected = true; rpc.events.emit('failure');}};
}
const reseal = value => {const {origin_digest, ...material} = value; return {...material, origin_digest: digestValue(material)};};

test('first handoff derives actual native identity/original scope through own RPC and fsyncs before publication', async t => {
  const f = fixture(t), result = await f.owner.originate(f.input());
  assert.equal(result.kind, 'originated'); assert.equal(f.calls, 2); assert.equal(result.completion_scope, 'native-turn-only');
  assert.equal(result.handoff.next_action.objective_id, 'actual-source-native-objective');
  const {schema_version, request_id, ...request} = f.sourceContext;
  assert.deepEqual(result.handoff.source_request, request);
  assert.deepEqual(result.handoff.next_action.scope, scope); assert.equal(result.handoff.source_receipt.request_id, request_id);
  assert.deepEqual(JSON.parse(readFileSync(f.path)).continuation_handoffs[0].handoff, result.handoff);
  await assert.rejects(f.owner.originate(f.input()), /originating-state-changed/);
  const row = f.state.continuation_entries()[0];
  f.owner.stage_reply({thread_id: row.thread_id, handoff_digest: row.handoff.handoff_digest, cwd: checkoutRoot, raw_reply: 'continue',
    reply_request_id: 'reply-to-origin', continuation_plan: null, semantic_assessment: {schema_version: 'are.semantic-continuation-assessment/v1',
      session_id: row.handoff.session_id, reply_request_id: 'reply-to-origin', reply_sha256: sha('continue'), handoff_digest: row.handoff.handoff_digest,
      decision: 'continue', scope_changed: false, assessment_source: 'caller-semantic'}});
  assert.equal(f.owner.dispatch_input({thread_id: row.thread_id, raw_reply: 'continue'}).continuation_context.handoff.handoff_digest, result.handoff.handoff_digest);
});

for (const change of ['caller-id','uploaded-proof','scope-widen','option-change','profile-change','receipt-change','proof-change'])
  test(`originating refuses ${change} without publishing or replacing history`, async t => {
    const f = fixture(t, {readHook: ({proof, count}) => {
      if (change === 'profile-change') return reseal({...proof, decision_profile_digest: sha('other-profile')});
      if (change === 'proof-change' && count === 2) return reseal({...proof, completion_message_digest: sha('other-completion')});
      if (change === 'receipt-change') {
        const {receipt_digest, ...material} = proof.model_entry_receipt;
        material.forwarded_message_digest = sha('other-forward');
        return reseal({...proof, model_entry_receipt: {...material, receipt_digest: digestValue(material)}});
      }
    }}), input = f.input(), before = readFileSync(f.path, 'utf8');
    if (change === 'caller-id') input.plan.next_action.objective_id = 'caller-alias';
    if (change === 'uploaded-proof') input.proof = {};
    if (change === 'scope-widen') input.plan.next_action.scope.target_refs.push('other-target');
    if (change === 'option-change') input.plan.options[0].option_id = 'different-action';
    await assert.rejects(f.owner.originate(input), /host-continuation.originating-/);
    assert.equal(readFileSync(f.path, 'utf8'), before); assert.deepEqual(f.state.continuation_entries(), []);
  });

test('origination freezes proposed action and fences concurrency; changed private state aborts after await', async t => {
  let release, entered;
  const gate = new Promise(resolve => {release = resolve;}), seen = new Promise(resolve => {entered = resolve;});
  const f = fixture(t, {readHook: async ({count}) => {if (count === 1) {entered(); await gate;}}}), input = f.input();
  const pending = f.owner.originate(input); await seen;
  input.plan.next_action.description = 'Mutable caller rewrite'; input.plan.next_action.scope.target_refs.push('outside');
  await assert.rejects(f.owner.originate(f.input()), /originating-in-progress/);
  assert.throws(() => f.owner.retain({thread_id: 'native-thread', handoff: {}}), /originating-in-progress/);
  release(); const result = await pending; assert.equal(result.handoff.next_action.description, 'Continue bounded offline tests');
  const changed = fixture(t, {readHook: ({state, count}) => {if (count === 1) state.record_thread('new-private-thread');}});
  await assert.rejects(changed.owner.originate(changed.input()), /originating-state-changed/);
  assert.deepEqual(changed.state.continuation_entries(), []);
});

test('failed persistence, failed transport, recovered acceptance and independent writer CAS remain held', async t => {
  const failed = fixture(t, {persistHook: () => {throw Error('fixture-required-fsync-failed');}});
  await assert.rejects(failed.owner.originate(failed.input()), /required-fsync-failed/); assert.deepEqual(failed.state.continuation_entries(), []);
  const gone = fixture(t); gone.disconnect(); await assert.rejects(gone.owner.originate(gone.input()), /originating-initial-owner-held/);
  const f = fixture(t), recoveredOwner = createHostedContinuationOwner({recovery_state: f.state, require_prepared_dispatch: true,
    initial_prompt_owner: f.initialOwner,
    rpc_client: {events: new EventEmitter(), inspect: () => ({transport: {connected: true}}), request: async () => {throw Error('must not read');}}});
  t.after(() => recoveredOwner.close());
  await assert.rejects(recoveredOwner.originate(f.input()), /fresh-initial-acceptance-required/);
  const selected = f.state.originating_state(); f.state.record_thread('another-thread');
  assert.throws(() => f.state.retain_originating_continuation('native-thread', {}, {record_digest: selected.record_digest,
    accepted_turn_digest: digestValue(f.accepted), request_key: f.accepted.request_key}), /origin-state-mismatch/);
});

for (const failInvalidation of [false, true]) test(`initial prompt revision holds origination even when invalidation persistence ${failInvalidation ? 'fails' : 'succeeds'}`, async t => {
  const f = fixture(t, {failInvalidation}), before = readFileSync(f.path, 'utf8');
  const refused = await f.initialOwner.admit({...f.initialEvent, prompt: 'Changed initial prompt'});
  assert.deepEqual(refused.reason_codes, [failInvalidation ? 'prepared-owner.invalidation-retention-failed' : 'prepared-owner.prompt-revision-conflict']);
  assert.equal(f.initialOwner.inspect().held, true);
  if (failInvalidation) assert.equal(readFileSync(f.path, 'utf8'), before, 'consumed row survives failed write, but cannot issue a handoff');
  await assert.rejects(f.owner.originate(f.input()), /originating-(initial-owner-held|fresh-initial-acceptance-required)/);
  assert.equal(f.calls, 0); assert.deepEqual(f.state.continuation_entries(), []);
});

test('exact initial callback replay is refused without invalidating origination; closed owner cannot issue', async t => {
  const f = fixture(t);
  assert.deepEqual((await f.initialOwner.admit(f.initialEvent)).reason_codes, ['prepared-owner.admission-already-consumed']);
  assert.equal(f.initialOwner.inspect().held, false);
  assert.equal((await f.owner.originate(f.input())).kind, 'originated');
  const closed = fixture(t); closed.initialOwner.close();
  await assert.rejects(closed.owner.originate(closed.input()), /originating-initial-owner-held/);
  assert.equal(closed.calls, 0); assert.deepEqual(closed.state.continuation_entries(), []);
});

test('unsaved initial revision arriving during either origin read is fenced at owner boundary', async t => {
  for (const readNumber of [1, 2]) {
    let initialOwner, initialEvent;
    const f = fixture(t, {failInvalidation: true, readHook: async ({count}) => {
      if (count === readNumber) await initialOwner.admit({...initialEvent, prompt: 'Changed during read'});
    }});
    ({initialOwner, initialEvent} = f);
    await assert.rejects(f.owner.originate(f.input()), /originating-initial-owner-held/);
    assert.equal(f.calls, readNumber); assert.deepEqual(f.state.continuation_entries(), []);
  }
});

test('selected actual private writer retains original ACK and interpreted source separately in one commit',async t=>{
  const transport='Please implement the bounded offline tests for me',f=fixture(t,{originSelected:true,transportRaw:transport});
  const result=await f.owner.originate(f.input()),root=JSON.parse(readFileSync(f.path));
  assert.equal(f.calls,3,'writer independently reads its fixed RPC after controller double-read');
  assert.equal(root.schema_version,'are.codex-windows-client-recovery/v11');
  assert.equal(verifyOriginAssociatedRecoveryRecord(root),true);assert.equal(root.source_origins.length,1);
  const association=root.source_origins[0];assert.equal(validPrivateOriginAssociation(association),true);
  assert.equal(association.transport_prompt_sha256,sha(transport));
  assert.equal(association.semantic_source_sha256,sha(f.sourceContext.raw_request));
  assert.notEqual(association.transport_prompt_sha256,association.semantic_source_sha256);
  assert.equal(association.accepted_turn_digest,digestValue(f.accepted));
  assert.equal(association.handoff_digest,result.handoff.handoff_digest);
  assert.equal(association.source_receipt_digest,digestValue(result.handoff.source_receipt));
  assert.equal(association.semantic_state_digest,f.receipt.semantic_state_digest);
  assert.equal(JSON.stringify(association).includes(transport),false);
  const coverage=f.state.capture_history_coverage();assert.equal(coverage.manifest.schema_version,'are.private-history-coverage/v2');
  assert.equal(validPrivateHistoryCoverage(coverage.manifest),true);assert.equal(coverage.manifest.staged[0].missing_qualification,null);
  assert.deepEqual(coverage.manifest.staged[0].origin_association,association);assert.equal(coverage.assert_current(),true);
});

test('selected writer third read refuses stale root, stale connection and changed original proof',async t=>{
  for(const fault of ['root','connection','proof','initial-owner']) {
    let f;
    f=fixture(t,{originSelected:true,readHook:async ({state,count,proof})=>{
      if(count!==3)return;
      if(fault==='root')state.record_thread('other-owner-write');
      if(fault==='connection')f.disconnect();
      if(fault==='proof')return reseal({...proof,completion_message_digest:sha('different-third-read')});
      if(fault==='initial-owner')f.initialOwner.close();
    }});
    await assert.rejects(f.owner.originate(f.input()),/originating-|continuation-origin-|acknowledgement-held/);
    const root=JSON.parse(readFileSync(f.path));assert.deepEqual(root.source_origins,[]);assert.deepEqual(root.continuation_handoffs,[]);
  }
});

test('selected writer refuses third-read accessors without evaluating them',async t=>{
  let invoked=0;
  const f=fixture(t,{originSelected:true,readHook:({count,proof})=>{
    if(count!==3)return;
    const value={...proof};Object.defineProperty(value,'source_context',{get(){invoked++;return proof.source_context;}});return value;
  }});
  await assert.rejects(f.owner.originate(f.input()),/continuation-origin-proof-changed/);
  assert.equal(invoked,0);assert.deepEqual(JSON.parse(readFileSync(f.path)).source_origins,[]);
});

test('selected root reader rejects resealed foreign bindings, duplicate origins and schema downgrade',async t=>{
  const f=fixture(t,{originSelected:true});await f.owner.originate(f.input());const root=JSON.parse(readFileSync(f.path));
  for(const field of ['accepted_turn_digest','handoff_digest','acknowledgement_digest','semantic_state_digest','source_receipt_digest','session_id_digest',
    'semantic_source_sha256','source_context_digest','completion_frontier_digest','origin_digest']) {
    const copy=structuredClone(root),{association_digest,...row}=copy.source_origins[0];row[field]=sha(`foreign-${field}`);
    copy.source_origins[0]={...row,association_digest:digestValue(row)};const {record_digest,...material}=copy;
    assert.equal(verifyOriginAssociatedRecoveryRecord({...material,record_digest:digestValue(material)}),false,field);
  }
  const {record_digest,...material}=root,copy={...material,source_origins:[...root.source_origins,...root.source_origins]};
  assert.equal(verifyOriginAssociatedRecoveryRecord({...copy,record_digest:digestValue(copy)}),false);
  f.state.close();assert.throws(()=>createWindowsClientRecoveryState({...f.options,origin_association_phase:false,
    read_completed_objective:null,evaluate_source_route:null}),/selection-required/);
});

test('selected root restarts with association intact but private history remains held',async t=>{
  const f=fixture(t,{originSelected:true});await f.owner.originate(f.input());const before=readFileSync(f.path,'utf8');f.state.close();
  const restored=createWindowsClientRecoveryState(f.options);f.track(restored);
  restored.bind_gateway({schema_version:GATEWAY_CONNECTED_SCHEMA,ok:true,consumer_id:'codex:human-chat',resumed:true,
    continuity:{resume_token:'private-source-fixture',resume_token_digest:digestValue('private-source-fixture')}});
  assert.equal(readFileSync(f.path,'utf8'),before);assert.throws(()=>restored.assert_native_connection(),/held/);
  const cap=restored.capture_history_coverage();assert.equal(cap.manifest.staged[0].missing_qualification,null);
  assert.equal(cap.manifest.owner_posture.restored_accepted_history,true);assert.equal(cap.assert_current(),true);
});

test('v10 migration preserves all prior history and does not invent missing legacy origins',async t=>{
  const f=fixture(t,{originSelected:true});await f.owner.originate(f.input());
  const intent={schema_version:'are.codex-client-pending-turn/v3',thread_id:'native-thread',request_key:'later-rejected',text_digest:sha('later'),
    request_binding_digest:sha('later-binding'),created_at:'2026-10-12T00:00:00Z',cwd:checkoutRoot,prompt_admission:null};
  f.state.record_turn_intent(intent);const window=f.state.begin_admission_window(intent);
  await assert.rejects(window.wait_for(Promise.reject(Error('fixture-refused'))),/fixture-refused/);
  await f.state.retire_rejected_turn(intent,sha('fixture-error'));window.close();
  const root=JSON.parse(readFileSync(f.path));assert.equal(root.retired_turns.length,1);f.state.close();
  const {record_digest,source_origins,...material}=root,old={...material,schema_version:'are.codex-windows-client-recovery/v10'};
  writeFileSync(f.path,JSON.stringify({...old,record_digest:digestValue(old)})+'\n',{mode:0o600});
  const restored=createWindowsClientRecoveryState(f.options);f.track(restored);
  restored.bind_gateway({schema_version:GATEWAY_CONNECTED_SCHEMA,ok:true,consumer_id:'codex:human-chat',resumed:true,
    continuity:{resume_token:'private-source-fixture',resume_token_digest:digestValue('private-source-fixture')}});
  const migrated=JSON.parse(readFileSync(f.path));assert.deepEqual(migrated.source_origins,[]);
  for(const key of ['accepted_turns','continuation_handoffs','retired_turns','pending_steer','pending_acknowledgement'])assert.deepEqual(migrated[key],root[key]);
  assert.equal(restored.capture_history_coverage().manifest.staged[0].missing_qualification,'durable-origin-association');
});

test('uncertain originating commit retains exact historical link while refusing publication and admission',async t=>{
  let armed=false;
  const f=fixture(t,{originSelected:true,persistenceObserver:phase=>{if(armed && phase==='after-rename')throw Error('fixture-origin-fsync-uncertain');}});
  armed=true;await assert.rejects(f.owner.originate(f.input()),/origin-fsync-uncertain/);
  const root=JSON.parse(readFileSync(f.path));assert.equal(root.source_origins.length,1);assert.equal(root.continuation_handoffs.length,1);
  assert.equal(verifyOriginAssociatedRecoveryRecord(root),true);assert.throws(()=>f.state.assert_native_connection(),/held/);
});

test('successful actual consumed-v2 and ACK-v6 settlement atomically inherits the original source association',async t=>{
  const f=fixture(t,{originSelected:true}),h=(await f.owner.originate(f.input())).handoff,raw='continue',replyId='real-continued-reply';
  f.state.stage_continuation_reply('native-thread',h.handoff_digest,{cwd:checkoutRoot,raw_reply:raw,reply_request_id:replyId,continuation_plan:null,
    semantic_assessment:{schema_version:'are.semantic-continuation-assessment/v1',session_id:h.session_id,reply_request_id:replyId,
      reply_sha256:sha(raw),handoff_digest:h.handoff_digest,decision:'continue',scope_changed:false,assessment_source:'caller-semantic'}});
  const entry=f.state.continuation_entries()[0],packet=stagedContinuationPacket(entry),binding=retainedContinuationBinding(entry);
  const reference={schema_version:'are.continuation-dispatch-reference/v1',input_digest:packet.input_digest,entry_digest:packet.entry_digest,
    handoff_digest:h.handoff_digest,semantic_binding_digest:binding.binding_digest};
  const intent={schema_version:'are.codex-client-pending-turn/v4',thread_id:entry.thread_id,request_key:'continued-source',text_digest:sha(raw),
    request_binding_digest:sha('continued-params'),cwd:checkoutRoot,created_at:'2026-10-12T00:00:00Z',continuation_dispatch:reference};
  const {receipt_digest,...oldReceipt}=f.receipt,receiptMaterial={...oldReceipt,request_binding_digest:intent.request_binding_digest};
  const receipt={...receiptMaterial,receipt_digest:digestValue(receiptMaterial)},native='continued-native-turn';
  const observation={kind:'turn-start-accepted',thread_ref:receipt.thread_ref,turn_ref:digestValue(native),request_key_digest:digestValue(intent.request_key),
    request_digest:intent.request_binding_digest,response_digest:sha('continued-response')};
  const ack=materializeNativeAcknowledgement({thread_id:intent.thread_id,request_key:intent.request_key,native_turn_id:native,prompt_sha256:intent.text_digest,
    request_binding_digest:intent.request_binding_digest,connection_epoch_digest:sha('origin-epoch'),model_entry_receipt:receipt,
    host_observation:{...observation,observation_digest:digestValue(observation)}});
  const admission={native_turn_id:native,event_digest:sha('continued-hook-event'),binding_digest:binding.binding_digest,
    dispatch_proof:{...reference,schema_version:'are.continuation-dispatch-proof/v1',request_binding_digest:intent.request_binding_digest,
      prepared_evidence_digest:sha('continued-prepared'),model_entry_receipt_digest:receipt.receipt_digest}};
  f.state.record_turn_intent(intent);const window=f.state.begin_admission_window(intent);
  f.state.record_native_acknowledgement(intent,ack);f.state.consume_continuation(entry.thread_id,h.handoff_digest,admission);
  const accepted=f.state.settle_turn_intent(intent,native,intent.request_binding_digest);window.close();
  assert.equal(accepted.schema_version,'are.codex-client-accepted-turn/v6');assert.equal(Object.hasOwn(accepted,'prompt_admission'),false);
  const {schema_version,session_id,request_id,...continuedRequest}=hostedContinuationRequest(packet,raw);
  const request={schema_version:'are.cli-request/v1',session_id,request_id,request:continuedRequest};
  const route=decide('route',request);assert.equal(route.kind,'direct');
  const p=plan(),decision=decide('continue',{...request,previous_receipt:route.receipt,continuation:{
    completion:{completion_id:'continued-complete',status:'completed',continuation_required:true,evidence_refs:['offline native fixture']},
    options:p.options,next_action:{...p.next_action,objective_id:h.next_action.objective_id}}});
  const successor=decision.result.handoff;assert.ok(successor);
  const terminal={event_digest:sha('continued-terminal'),status:'completed',decision_digest:decision.result.decision_digest,successor_handoff_digest:successor.handoff_digest};
  f.state.settle_continuation_terminal(entry.thread_id,h.handoff_digest,terminal,successor);
  const root=JSON.parse(readFileSync(f.path));assert.equal(verifyOriginAssociatedRecoveryRecord(root),true);assert.equal(root.source_origins.length,2);
  const child=root.source_origins[1];assert.equal(child.parent_accepted_turn_digest,digestValue(accepted));assert.equal(child.parent_terminal_digest,digestValue(terminal));
  assert.equal(child.origin_digest,root.source_origins[0].origin_digest);assert.equal(child.issued_request_id_digest,digestValue(replyId));
  const {record_digest,...material}=root,bad={...material,source_origins:[...root.source_origins].reverse()};
  assert.equal(verifyOriginAssociatedRecoveryRecord({...bad,record_digest:digestValue(bad)}),false);
});

test('origin commit refuses identical-copy root or lock replacement before or after rename',async t=>{
  for(const phase of ['before-commit','after-rename'])for(const target of ['root','lock']) {
    let armed=false,f;
    f=fixture(t,{originSelected:true,persistenceObserver:current=>{
      if(!armed || current!==phase)return;
      const path=target==='root'?f.path:`${f.path}.writer.lock`,bytes=readFileSync(path);
      writeFileSync(`${path}.replacement`,bytes,{mode:0o600});renameSync(`${path}.replacement`,path);
    }});armed=true;
    await assert.rejects(f.owner.originate(f.input()),/origin-owner-drift/);assert.throws(()=>f.state.assert_native_connection(),/held/);
    const root=JSON.parse(readFileSync(f.path));assert.equal(root.source_origins.length,phase==='after-rename'?1:0);
  }
});

test('retained original association survives admission tombstone but never restores eligibility',async t=>{
  const f=fixture(t,{originSelected:true});await f.owner.originate(f.input());const before=JSON.parse(readFileSync(f.path)).source_origins;
  const refused=await f.initialOwner.admit({...f.initialEvent,prompt:'Changed after original completion'});
  assert.equal(refused.ok,false);assert.equal(f.initialOwner.inspect().held,true);
  const root=JSON.parse(readFileSync(f.path));assert.deepEqual(root.source_origins,before);
  assert.equal(root.accepted_turns[0].prompt_admission.status,'invalidated');assert.equal(verifyOriginAssociatedRecoveryRecord(root),true);
  await assert.rejects(f.owner.originate(f.input()),/originating-fresh-initial-acceptance-required/);
});

test('CLI origin-association selection refuses missing prerequisite flags before any connection',()=>{
  const client=new URL('../packages/codex-app-server-wrapper/bin/are-codex-windows-client.mjs',import.meta.url);
  const child=spawnSync(process.execPath,[client.pathname,'--socket','/not-used/are.sock','--repository-root',checkoutRoot,'--hook-origin-associations'],
    {encoding:'utf8',timeout:10000});
  assert.equal(child.status,2);assert.match(child.stderr,/Origin associations require POSIX/);assert.equal(child.stdout,'');
});
