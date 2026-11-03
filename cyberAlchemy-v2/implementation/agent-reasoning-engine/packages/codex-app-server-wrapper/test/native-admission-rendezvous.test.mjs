import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {createWindowsClientRecoveryState} from '../src/windows-client-recovery-state.mjs';
import {materializeNativeAcknowledgement} from '../src/native-acknowledgement-contract.mjs';
import {digestValue,sha256HexText} from '../src/canonical.mjs';
import {GATEWAY_CONNECTED_SCHEMA} from '../src/gateway.mjs';
import {decide} from '../../../src/decision-cli.mjs';
import {stagedContinuationPacket,retainedContinuationBinding} from '../src/client-continuation-state.mjs';
import {materializeStandaloneDistribution} from '../../../src/distribution.mjs';

const hash=char=>char.repeat(64),epoch=hash('1');
const gateway=resumed=>({schema_version:GATEWAY_CONNECTED_SCHEMA,ok:true,consumer_id:'codex:human-chat',resumed,
  continuity:{resume_token:'window-fixture',resume_token_digest:digestValue('window-fixture')}});
function fixture(t,{deferred=false,selected=true,clock=null,observer=null}={}) {
  const directory=mkdtempSync(join(tmpdir(),'are-native-admission-window-')),path=join(directory,'state.json'),states=[];
  let current=true;
  const options={path,consumer_id:'codex:human-chat',acknowledgement_phase:true,
    require_admission_rendezvous:selected,...(clock?{admission_clock:clock}:{}),...(observer?{persistence_observer:observer}:{}),
    ...(deferred?{defer_connection_binding:true}
      :{connection_epoch_digest:epoch,assert_connection_current:()=>current})};
  const state=createWindowsClientRecoveryState(options);states.push(state);
  t.after(()=>{for(const owner of states)owner.close();rmSync(directory,{recursive:true,force:true});});
  if(deferred)state.bind_native_connection(epoch,()=>current);
  state.bind_gateway(gateway(false));state.record_thread('thread-a');
  const intent={schema_version:'are.codex-client-pending-turn/v3',thread_id:'thread-a',request_key:'first',
    text_digest:hash('a'),request_binding_digest:hash('b'),cwd:directory,created_at:'2026-10-12T00:00:00Z',prompt_admission:null};
  const material={schema_version:'are.codex-model-entry-receipt/v1',source:'direct',thread_ref:`backend-thread:${digestValue(intent.thread_id)}`,
    request_binding_digest:intent.request_binding_digest,route_id:'CA2-ROUTE-IMPLEMENT',plan_context_digest:null,authority_effect:'none'};
  for(const key of ['forwarded_message_digest','objective_resolution_digest','objective_state_digest','objective_id_digest',
    'requirement_continuity_digest','route_decision_digest','context_envelope_digest','semantic_state_digest','reasoning_checkpoint_digest'])material[key]=hash('e');
  const receipt={...material,receipt_digest:digestValue(material)},nativeId='native-first';
  const observation={kind:'turn-start-accepted',thread_ref:receipt.thread_ref,turn_ref:digestValue(nativeId),
    request_key_digest:digestValue(intent.request_key),request_digest:intent.request_binding_digest,response_digest:hash('f')};
  const proof=materializeNativeAcknowledgement({thread_id:intent.thread_id,request_key:intent.request_key,native_turn_id:nativeId,
    request_binding_digest:intent.request_binding_digest,prompt_sha256:intent.text_digest,connection_epoch_digest:epoch,
    host_observation:{...observation,observation_digest:digestValue(observation)},model_entry_receipt:receipt});
  const admission={native_turn_id:nativeId,event_digest:hash('c'),prepared_evidence_digest:hash('d'),
    model_entry_receipt_digest:receipt.receipt_digest,status:'consumed'};
  return {directory,path,state,options,intent,proof,admission,nativeId,
    loseConnection:()=>{current=false;},track:owner=>states.push(owner)};
}
function continuedFixture(t,options={}) {
  const f=fixture(t,options),scope={objective_kind:'implement',requested_effects:['implementation'],target_refs:['bounded-tests'],constraints:['Offline fixtures only']};
  const source={schema_version:'are.cli-request/v1',session_id:'window-source',request_id:'window-request',request:{raw_request:'Implement bounded tests',...scope,
    field_postures:{request_id:'inferred',raw_request:'explicit',objective_kind:'explicit',requested_effects:'inferred',target_refs:'inferred',constraints:'inferred',evidence_refs:'absent'}}};
  const route=decide('route',source);assert.equal(route.kind,'direct');
  const issue=action=>decide('continue',{...source,previous_receipt:route.receipt,continuation:{completion:{completion_id:'window-step',status:'completed',continuation_required:true,evidence_refs:['fixture']},
    options:[{option_id:action,route_id:'CA2-ROUTE-IMPLEMENT',effect_classes:['implementation'],reversible:true,owner_gate_ref:'user:offline-fixture'}],
    next_action:{objective_id:'window-objective',action_id:action,description:'Continue bounded tests',scope,authorization_ref:'user:offline-fixture'}}}).result.handoff;
  const handoff=issue('next');assert.ok(handoff);f.state.retain_continuation('thread-a',handoff);
  const raw_reply='continue',reply_request_id='window-reply';f.state.stage_continuation_reply('thread-a',handoff.handoff_digest,
    {cwd:f.directory,raw_reply,reply_request_id,continuation_plan:null,semantic_assessment:{schema_version:'are.semantic-continuation-assessment/v1',
      session_id:handoff.session_id,reply_request_id,reply_sha256:sha256HexText(raw_reply),handoff_digest:handoff.handoff_digest,
      decision:'continue',scope_changed:false,assessment_source:'caller-semantic'}});
  const entry=f.state.continuation_entries()[0],packet=stagedContinuationPacket(entry),reference={schema_version:'are.continuation-dispatch-reference/v1',
    input_digest:packet.input_digest,entry_digest:packet.entry_digest,handoff_digest:handoff.handoff_digest,
    semantic_binding_digest:retainedContinuationBinding(entry).binding_digest};
  const {prompt_admission,...original}=f.intent;
  const intent={...original,schema_version:'are.codex-client-pending-turn/v4',text_digest:packet.reply_sha256,continuation_dispatch:reference};
  const {acknowledgement_digest,...proofMaterial}=f.proof;
  const proof=materializeNativeAcknowledgement({...proofMaterial,prompt_sha256:intent.text_digest});
  const admission={native_turn_id:f.nativeId,event_digest:hash('c'),binding_digest:reference.semantic_binding_digest,
    dispatch_proof:{...reference,schema_version:'are.continuation-dispatch-proof/v1',request_binding_digest:intent.request_binding_digest,
      prepared_evidence_digest:hash('d'),model_entry_receipt_digest:proof.model_entry_receipt.receipt_digest}};
  return {...f,intent,proof,admission,handoff,replacement:()=>issue('replacement')};
}
const sourceTest=process.platform==='win32'?test.skip:test;
for(const hookFirst of [false,true])sourceTest(`actual private writer rendezvous admits only after ACK and consumed fsynced hook (${hookFirst?'hook-first':'ACK-first'})`,async t=>{
  const f=fixture(t);f.state.record_turn_intent(f.intent);
  const window=f.state.begin_admission_window(f.intent,{timeout_ms:5000});
  let admitted=false;const ready=window.wait_for_admission().then(value=>{admitted=true;return value;});
  if(hookFirst)f.state.consume_pending_prompt(f.intent,f.admission);else f.state.record_native_acknowledgement(f.intent,f.proof);
  await Promise.resolve();assert.equal(admitted,false,'one durable phase alone is insufficient');
  if(hookFirst)f.state.record_native_acknowledgement(f.intent,f.proof);else f.state.consume_pending_prompt(f.intent,f.admission);
  const observed=await ready;
  assert.deepEqual(observed.acknowledgement,f.proof);assert.deepEqual(observed.admission,f.admission);
  const privateRecord=JSON.parse(readFileSync(f.path));
  assert.deepEqual(privateRecord.pending_acknowledgement.proof,f.proof);assert.equal(privateRecord.pending_turn.prompt_admission.status,'consumed');
  const accepted=f.state.settle_turn_intent(f.intent,f.nativeId,f.intent.request_binding_digest);
  assert.equal(accepted.schema_version,'are.codex-client-accepted-turn/v5');assert.deepEqual(accepted.acknowledgement,f.proof);
  assert.equal(window.inspect().status,'settled');window.close();
  assert.equal(f.state.pending_turn_intent(),null);assert.equal(f.state.accepted_turn_results().length,1);
  assert.throws(()=>f.state.settle_turn_intent(f.intent,f.nativeId,f.intent.request_binding_digest));
});
sourceTest('explicit rendezvous is default-off and cannot be selected without acknowledged mode',t=>{
  const f=fixture(t,{selected:false});f.state.record_turn_intent(f.intent);
  assert.equal(f.state.acknowledgement_mode().rendezvous_required,false);
  assert.throws(()=>f.state.begin_admission_window(f.intent),/window-invalid/);
  assert.throws(()=>createWindowsClientRecoveryState({path:join(f.directory,'invalid.json'),consumer_id:'codex:human-chat',require_admission_rendezvous:true}),/selection-invalid/);
});
sourceTest('explicit deferred binding preserves locked private ownership and binds exactly once before gateway admission',t=>{
  const f=fixture(t,{deferred:true});assert.equal(f.state.acknowledgement_mode().connection_bound,true);
  assert.throws(()=>f.state.bind_native_connection(epoch,()=>true),/binding-invalid/);
  assert.throws(()=>createWindowsClientRecoveryState({...f.options,path:join(f.directory,'invalid.json'),require_admission_rendezvous:false}),/selection-invalid/);
});
sourceTest('deferred owner refuses gateway admission until a valid live connection is bound',t=>{
  const f=fixture(t),state=createWindowsClientRecoveryState({path:join(f.directory,'unbound.json'),consumer_id:'codex:human-chat',
    acknowledgement_phase:true,require_admission_rendezvous:true,defer_connection_binding:true});f.track(state);
  assert.throws(()=>state.bind_gateway(gateway(false)),/binding-required/);
  assert.throws(()=>state.bind_native_connection([epoch],()=>true),/binding-invalid/);
  assert.throws(()=>state.bind_native_connection(epoch,()=>false),/binding-invalid/);
  state.bind_native_connection(epoch,()=>true);state.bind_gateway(gateway(false));
  assert.equal(state.acknowledgement_mode().connection_bound,true);
});
sourceTest('window inputs are closed and refuse unknown fields, oversized intent extras and accessors before cloning',t=>{
  const f=fixture(t);f.state.record_turn_intent(f.intent);
  for(const options of [{timeout_ms:0},{timeout_ms:60001},{timeout_ms:1.5},{timeout_ms:1000,automatic_retry:true},
    Object.create({timeout_ms:1000}),[],null])assert.throws(()=>f.state.begin_admission_window(f.intent,options),/window-invalid/);
  let getters=0;const options={get timeout_ms(){getters++;return 1000;}};
  assert.throws(()=>f.state.begin_admission_window(f.intent,options),/window-invalid/);assert.equal(getters,0);
  assert.throws(()=>f.state.begin_admission_window({...f.intent,extra:'x'.repeat(1000000)}),/window-invalid/);
  const window=f.state.begin_admission_window(f.intent);assert.equal(window.inspect().status,'open');
  assert.throws(()=>f.state.current_admission_window({...f.intent,continuation_dispatch:{deep:['caller-body']}}),/window-required/);
});
sourceTest('registering a waiter after durable phases rereads the predicate; no lost hook wakeup',async t=>{
  const f=fixture(t);f.state.record_turn_intent(f.intent);const window=f.state.begin_admission_window(f.intent);
  f.state.consume_pending_prompt(f.intent,f.admission);f.state.record_native_acknowledgement(f.intent,f.proof);
  assert.deepEqual((await window.wait_for_admission()).acknowledgement,f.proof);
  f.state.settle_turn_intent(f.intent,f.nativeId,f.intent.request_binding_digest);
});
sourceTest('selected consume and settlement require the pre-dispatch window, never a post-ACK reconstruction',t=>{
  const f=fixture(t);f.state.record_turn_intent(f.intent);
  assert.throws(()=>f.state.consume_pending_prompt(f.intent,f.admission),/window-required/);
  f.state.record_native_acknowledgement(f.intent,f.proof);
  assert.throws(()=>f.state.begin_admission_window(f.intent),/window-invalid/);
  assert.throws(()=>f.state.settle_turn_intent(f.intent,f.nativeId,f.intent.request_binding_digest),/window-required/);
  assert.equal(f.state.accepted_turn_results().length,0);
});
for(const reason of ['http-disconnected','terminal-before-settlement','native-failed','native-interrupted','rpc-failed','proof-unavailable'])
sourceTest(`held ${reason} retains exact private ACK/intent and refuses late consumption or replacement window`,async t=>{
  const f=fixture(t);f.state.record_turn_intent(f.intent);const window=f.state.begin_admission_window(f.intent);
  f.state.record_native_acknowledgement(f.intent,f.proof);const before=readFileSync(f.path,'utf8');
  const ready=window.wait_for_admission();window.hold(reason);
  await assert.rejects(ready,new RegExp(reason));
  assert.throws(()=>f.state.consume_pending_prompt(f.intent,f.admission),/admission-|held/);
  assert.throws(()=>f.state.settle_turn_intent(f.intent,f.nativeId,f.intent.request_binding_digest),/held/);
  assert.throws(()=>f.state.begin_admission_window(f.intent),/held/);
  assert.equal(readFileSync(f.path,'utf8'),before);assert.equal(f.state.accepted_turn_results().length,0);
});
sourceTest('one cumulative deadline covers ACK wait and admission; ACK does not restart the timer',async t=>{
  const f=fixture(t);f.state.record_turn_intent(f.intent);const window=f.state.begin_admission_window(f.intent,{timeout_ms:50});
  const never=new Promise(()=>{});const pending=window.wait_for(never);
  f.state.record_native_acknowledgement(f.intent,f.proof);
  await assert.rejects(pending,/admission-timeout/);
  assert.equal(window.inspect().deadline_expired,true);
  await assert.rejects(window.wait_for_admission(),/admission-timeout/);
  assert.throws(()=>f.state.consume_pending_prompt(f.intent,f.admission),/admission-timeout/);
  assert.equal(f.state.pending_turn_intent().prompt_admission,null);
});
sourceTest('an early timer callback waits only the remainder of the original monotonic deadline',t=>{
  const originalSet=globalThis.setTimeout,originalClear=globalThis.clearTimeout,scheduled=[];let time=0,window;
  globalThis.setTimeout=(callback,delay)=>{const timer={callback,delay,cleared:false};scheduled.push(timer);return timer;};
  globalThis.clearTimeout=timer=>{if(timer)timer.cleared=true;};
  try {
    const f=fixture(t,{clock:()=>time});f.state.record_turn_intent(f.intent);
    window=f.state.begin_admission_window(f.intent,{timeout_ms:50});assert.equal(scheduled[0].delay,50);
    time=49.25;scheduled[0].callback();assert.equal(window.inspect().status,'open');
    assert.equal(window.inspect().deadline_expired,false);assert.equal(scheduled[1].delay,1);
    f.state.record_native_acknowledgement(f.intent,f.proof);
    assert.equal(scheduled.length,2,'ACK never creates a new deadline or restarts the timer');
    time=50;scheduled[1].callback();assert.equal(window.inspect().status,'held');
    assert.equal(window.inspect().reason,'timeout');assert.equal(window.inspect().deadline_expired,true);
    assert.throws(()=>f.state.consume_pending_prompt(f.intent,f.admission),/admission-timeout/);
  }finally{window?.close();globalThis.setTimeout=originalSet;globalThis.clearTimeout=originalClear;}
});
sourceTest('a throwing deadline clock holds and rejects pending waiters instead of silently disabling the timer',async t=>{
  const originalSet=globalThis.setTimeout,originalClear=globalThis.clearTimeout;let callback,failed=false,window,pending;
  globalThis.setTimeout=cb=>{callback=cb;return {};};globalThis.clearTimeout=()=>{};
  try {
    const f=fixture(t,{clock:()=>{if(failed)throw Error('private clock details');return 0;}});
    f.state.record_turn_intent(f.intent);window=f.state.begin_admission_window(f.intent,{timeout_ms:50});
    pending=window.wait_for(new Promise(()=>{}));failed=true;callback();
    assert.equal(window.inspect().status,'held');assert.equal(window.inspect().reason,'clock-invalid');
  }finally{window?.close();globalThis.setTimeout=originalSet;globalThis.clearTimeout=originalClear;}
  await assert.rejects(pending,/admission-clock-invalid/);
});
sourceTest('HTTP AbortSignal holds instead of silently accepting a late callback',async t=>{
  const f=fixture(t);f.state.record_turn_intent(f.intent);const signal=new AbortController();
  const window=f.state.begin_admission_window(f.intent,{signal:signal.signal});const ready=window.wait_for_acknowledgement();
  signal.abort();await assert.rejects(ready,/http-disconnected/);
  assert.throws(()=>f.state.consume_pending_prompt(f.intent,f.admission),/http-disconnected/);
});
sourceTest('rejected awaited RPC phase holds before any late hook can consume',async t=>{
  const f=fixture(t);f.state.record_turn_intent(f.intent);const window=f.state.begin_admission_window(f.intent);
  await assert.rejects(window.wait_for(Promise.reject(Error('offline-rpc-failed'))),/offline-rpc-failed/);
  assert.equal(window.inspect().reason,'rpc-failed');assert.throws(()=>f.state.consume_pending_prompt(f.intent,f.admission),/rpc-failed/);
});
for(const stage of ['before-commit','after-commit'])sourceTest(`deterministic deadline crossing at ${stage} cannot publish consumed admission`,t=>{
  let now=0,delayed=false;
  const f=fixture(t,{clock:()=>now,observer:phase=>{if(delayed && phase===stage)now=1001;}});
  f.state.record_turn_intent(f.intent);const window=f.state.begin_admission_window(f.intent,{timeout_ms:1000});
  f.state.record_native_acknowledgement(f.intent,f.proof);delayed=true;
  assert.throws(()=>f.state.consume_pending_prompt(f.intent,f.admission),/admission-timeout/);
  assert.equal(window.inspect().reason,'timeout');assert.equal(f.state.accepted_turn_results().length,0);
  const record=JSON.parse(readFileSync(f.path));assert.deepEqual(record.pending_acknowledgement.proof,f.proof);
  assert.equal(record.pending_turn.prompt_admission?.status??null,stage==='before-commit'?null:'invalidated',
    'A committed-but-late consumption is tombstoned by the same private writer, never reported as success.');
});
sourceTest('late durability after settlement retains exact commit evidence but tombstones it instead of returning acceptance',t=>{
  let now=0,delayed=false;
  const f=fixture(t,{clock:()=>now,observer:phase=>{if(delayed && phase==='after-commit')now=1001;}});
  f.state.record_turn_intent(f.intent);const window=f.state.begin_admission_window(f.intent,{timeout_ms:1000});
  f.state.record_native_acknowledgement(f.intent,f.proof);f.state.consume_pending_prompt(f.intent,f.admission);delayed=true;
  assert.throws(()=>f.state.settle_turn_intent(f.intent,f.nativeId,f.intent.request_binding_digest),/admission-timeout/);
  assert.equal(window.inspect().status,'held');const record=JSON.parse(readFileSync(f.path));
  assert.equal(record.accepted_turns.length,1,'Do not fabricate rollback of an observed rename.');
  assert.equal(record.accepted_turns[0].prompt_admission.status,'invalidated');
  assert.deepEqual(record.accepted_turns[0].acknowledgement,f.proof);
  assert.throws(()=>f.state.record_turn_intent({...f.intent,request_key:'retry'}),/held/);
});
sourceTest('failed post-commit tombstone retains exact evidence and also holds a restarted rendezvous owner',t=>{
  let now=0,delayed=false;
  const f=fixture(t,{clock:()=>now,observer:phase=>{
    if(delayed && phase==='after-commit')now=1001;
    if(delayed && phase==='uncertainty-cleanup')throw Error('offline cleanup fault');
  }});
  f.state.record_turn_intent(f.intent);f.state.begin_admission_window(f.intent,{timeout_ms:1000});
  f.state.record_native_acknowledgement(f.intent,f.proof);f.state.consume_pending_prompt(f.intent,f.admission);delayed=true;
  assert.throws(()=>f.state.settle_turn_intent(f.intent,f.nativeId,f.intent.request_binding_digest),/admission-timeout/);
  const record=JSON.parse(readFileSync(f.path));assert.deepEqual(record.accepted_turns[0].acknowledgement,f.proof);
  f.state.close();const next=createWindowsClientRecoveryState(f.options);f.track(next);next.bind_gateway(gateway(true));
  assert.equal(next.acknowledgement_mode().restored_history_held,true);
  assert.throws(()=>next.record_turn_intent({...f.intent,request_key:'retry'}),/held/);
  assert.throws(()=>next.begin_admission_window(f.intent),/held/);
});
for(const value of [NaN,Infinity,-1,'0'])sourceTest(`invalid monotonic clock ${String(value)} refuses a new admission window`,t=>{
  const f=fixture(t,{clock:()=>value});f.state.record_turn_intent(f.intent);
  assert.throws(()=>f.state.begin_admission_window(f.intent),/clock-invalid/);
  assert.throws(()=>f.state.record_turn_intent({...f.intent,request_key:'retry'}),/held/);
});
sourceTest('a backward clock after registration holds and remains inspectable without granting admission',t=>{
  let now=5;const f=fixture(t,{clock:()=>now});f.state.record_turn_intent(f.intent);const window=f.state.begin_admission_window(f.intent);
  now=4;assert.throws(()=>f.state.consume_pending_prompt(f.intent,f.admission),/clock-invalid/);
  assert.deepEqual(window.inspect(),{status:'held',reason:'clock-invalid',deadline_expired:null,authority_effect:'none'});
});
sourceTest('failed CAS retains uncertainty and rejects every live waiter before any acceptance',async t=>{
  const f=fixture(t);f.state.record_turn_intent(f.intent);const window=f.state.begin_admission_window(f.intent);
  const ready=window.wait_for_admission(),original=readFileSync(f.path,'utf8');writeFileSync(f.path,'{}',{mode:0o600});
  assert.throws(()=>f.state.record_native_acknowledgement(f.intent,f.proof));await assert.rejects(ready,/retention-failed/);
  writeFileSync(f.path,original,{mode:0o600});assert.throws(()=>f.state.consume_pending_prompt(f.intent,f.admission),/retention-failed/);
});
sourceTest('revisions invalidate a previously ready predicate before settlement',async t=>{
  const f=fixture(t);f.state.record_turn_intent(f.intent);const window=f.state.begin_admission_window(f.intent);
  f.state.record_native_acknowledgement(f.intent,f.proof);f.state.consume_pending_prompt(f.intent,f.admission);
  await window.wait_for_admission();f.state.invalidate_pending_prompt(f.intent.thread_id,f.nativeId);
  assert.equal(window.inspect().status,'held');assert.throws(()=>f.state.settle_turn_intent(f.intent,f.nativeId,f.intent.request_binding_digest),/held/);
  assert.equal(f.state.pending_turn_intent().prompt_admission.status,'invalidated');
});
sourceTest('disconnect detected at the final durable boundary blocks ready-state settlement',async t=>{
  const f=fixture(t);f.state.record_turn_intent(f.intent);const window=f.state.begin_admission_window(f.intent);
  f.state.record_native_acknowledgement(f.intent,f.proof);f.state.consume_pending_prompt(f.intent,f.admission);await window.wait_for_admission();
  f.loseConnection();assert.throws(()=>f.state.settle_turn_intent(f.intent,f.nativeId,f.intent.request_binding_digest),/held/);
  assert.equal(window.inspect().status,'held');assert.equal(f.state.accepted_turn_results().length,0);
});
sourceTest('restart after ACK or consumed state cannot reconstruct the lost window or issue another turn',t=>{
  const f=fixture(t);f.state.record_turn_intent(f.intent);f.state.begin_admission_window(f.intent);
  f.state.record_native_acknowledgement(f.intent,f.proof);f.state.consume_pending_prompt(f.intent,f.admission);f.state.close();
  const next=createWindowsClientRecoveryState(f.options);f.track(next);next.bind_gateway(gateway(true));
  assert.throws(()=>next.begin_admission_window(f.intent),/held/);
  assert.throws(()=>next.settle_turn_intent(f.intent,f.nativeId,f.intent.request_binding_digest),/held/);
  assert.equal(next.accepted_turn_results().length,0);assert.ok(next.pending_turn_intent());
});
for(const hookFirst of [false,true])sourceTest(`continued actual staged-row rendezvous preserves v6 admission/ACK (${hookFirst?'hook-first':'ACK-first'})`,async t=>{
  const f=continuedFixture(t);f.state.record_turn_intent(f.intent);const window=f.state.begin_admission_window(f.intent);
  const consume=()=>f.state.consume_continuation(f.intent.thread_id,f.handoff.handoff_digest,f.admission);
  if(hookFirst)consume();else f.state.record_native_acknowledgement(f.intent,f.proof);
  if(hookFirst)f.state.record_native_acknowledgement(f.intent,f.proof);else consume();
  assert.deepEqual((await window.wait_for_admission()).admission,f.admission);
  const accepted=f.state.settle_turn_intent(f.intent,f.nativeId,f.intent.request_binding_digest);
  assert.equal(accepted.schema_version,'are.codex-client-accepted-turn/v6');
  assert.equal(accepted.continuation_admission_digest,digestValue(f.admission));
  assert.deepEqual(accepted.acknowledgement,f.proof);assert.equal(window.inspect().status,'settled');
});
sourceTest('replaced staged row before consumption immediately holds the waiter without waiting for expiry',async t=>{
  const f=continuedFixture(t);f.state.record_turn_intent(f.intent);const window=f.state.begin_admission_window(f.intent);
  const ready=window.wait_for_admission();f.state.retain_continuation(f.intent.thread_id,f.replacement());
  await assert.rejects(ready,/admission-invalidated/);assert.equal(window.inspect().status,'held');
  assert.equal(f.state.continuation_entries().find(row=>row.handoff.handoff_digest===f.handoff.handoff_digest).status,'replaced');
  assert.throws(()=>f.state.consume_continuation(f.intent.thread_id,f.handoff.handoff_digest,f.admission));
});
sourceTest('late continued settlement retains ACK evidence but replaces its admission row',t=>{
  let now=0,delayed=false;
  const f=continuedFixture(t,{clock:()=>now,observer:phase=>{if(delayed && phase==='after-commit')now=1001;}});
  f.state.record_turn_intent(f.intent);const window=f.state.begin_admission_window(f.intent,{timeout_ms:1000});
  f.state.record_native_acknowledgement(f.intent,f.proof);f.state.consume_continuation(f.intent.thread_id,f.handoff.handoff_digest,f.admission);delayed=true;
  assert.throws(()=>f.state.settle_turn_intent(f.intent,f.nativeId,f.intent.request_binding_digest),/admission-timeout/);
  assert.equal(window.inspect().status,'held');const record=JSON.parse(readFileSync(f.path));
  assert.equal(record.continuation_handoffs[0].status,'replaced');assert.equal(record.continuation_handoffs[0].terminal,null);
  assert.deepEqual(record.accepted_turns[0].acknowledgement,f.proof);
});
sourceTest('copied Core runs the selected single-writer admission window outside the checkout',t=>{
  const f=fixture(t),output=join(f.directory,'source-copy');materializeStandaloneDistribution(output);
  const module=join(output,'cyberAlchemy-v2/implementation/agent-reasoning-engine/packages/codex-app-server-wrapper/src/windows-client-recovery-state.mjs');
  const source=`import {createWindowsClientRecoveryState} from ${JSON.stringify(module)};
    const state=createWindowsClientRecoveryState({path:${JSON.stringify(join(f.directory,'copied-state.json'))},consumer_id:'codex:human-chat',
      acknowledgement_phase:true,require_admission_rendezvous:true,connection_epoch_digest:${JSON.stringify(epoch)},assert_connection_current:()=>true});
    state.bind_gateway(${JSON.stringify(gateway(false))});state.record_thread('thread-a');
    const intent=${JSON.stringify(f.intent)};state.record_turn_intent(intent);const window=state.begin_admission_window(intent);
    state.record_native_acknowledgement(intent,${JSON.stringify(f.proof)});state.consume_pending_prompt(intent,${JSON.stringify(f.admission)});
    await window.wait_for_admission();const accepted=state.settle_turn_intent(intent,${JSON.stringify(f.nativeId)},intent.request_binding_digest);
    console.log(JSON.stringify({schema:accepted.schema_version,status:window.inspect().status,pending:state.pending_turn_intent(),authority:accepted.acknowledgement.authority_effect}));state.close();`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',source],{cwd:f.directory,encoding:'utf8',timeout:15000});
  assert.equal(child.status,0,child.stderr);assert.deepEqual(JSON.parse(child.stdout),
    {schema:'are.codex-client-accepted-turn/v5',status:'settled',pending:null,authority:'none'});
});
// Open Questions: actual host/strict-callback selection, origin/completion,
// managed CLI and selected native acceptance remain separate full-DAG exits.
