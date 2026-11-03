import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {digestValue,sha256HexText} from '../src/canonical.mjs';
import {GATEWAY_CONNECTED_SCHEMA} from '../src/gateway.mjs';
import {createWindowsClientRecoveryState,WINDOWS_CLIENT_RECOVERY_SCHEMA,MAX_ACCEPTED_TURN_RECEIPTS} from '../src/windows-client-recovery-state.mjs';
import {materializeNativeAcknowledgement,validNativeAcknowledgement,ACKNOWLEDGED_RECOVERY_SCHEMA} from '../src/native-acknowledgement-contract.mjs';
import {decide} from '../../../src/decision-cli.mjs';
import {stagedContinuationPacket,retainedContinuationBinding} from '../src/client-continuation-state.mjs';
import {materializeStandaloneDistribution} from '../../../src/distribution.mjs';
const sourceTest=process.platform==='win32'?test.skip:test;
const hash=c=>c.repeat(64),epoch=hash('1');
const gateway=resumed=>({schema_version:GATEWAY_CONNECTED_SCHEMA,ok:true,consumer_id:'codex:human-chat',resumed,
  continuity:{resume_token:'fixture-private-token',resume_token_digest:digestValue('fixture-private-token')}});
function receipt(intent) {
  const material={schema_version:'are.codex-model-entry-receipt/v1',source:'direct',thread_ref:`backend-thread:${digestValue(intent.thread_id)}`,
    request_binding_digest:intent.request_binding_digest,route_id:'CA2-ROUTE-IMPLEMENT',plan_context_digest:null,authority_effect:'none'};
  for(const key of ['forwarded_message_digest','objective_resolution_digest','objective_state_digest','objective_id_digest','requirement_continuity_digest',
    'route_decision_digest','context_envelope_digest','semantic_state_digest','reasoning_checkpoint_digest'])material[key]=hash('e');
  return {...material,receipt_digest:digestValue(material)};
}
function acknowledgement(intent,{native_turn_id='native-turn',connection_epoch_digest=epoch,response_digest=hash('f')}={}) {
  const row={kind:'turn-start-accepted',thread_ref:`backend-thread:${digestValue(intent.thread_id)}`,turn_ref:digestValue(native_turn_id),
    request_key_digest:digestValue(intent.request_key),request_digest:intent.request_binding_digest,response_digest};
  return materializeNativeAcknowledgement({thread_id:intent.thread_id,request_key:intent.request_key,native_turn_id,
    request_binding_digest:intent.request_binding_digest,prompt_sha256:intent.text_digest,connection_epoch_digest,
    host_observation:{...row,observation_digest:digestValue(row)},model_entry_receipt:receipt(intent)});
}
function fixture(t,{selected=true}={}) {
  const dir=mkdtempSync(join(tmpdir(),'are-native-ack-source-')),path=join(dir,'state.json'),states=[];
  let current=true;
  const options={path,consumer_id:'codex:human-chat',...(selected?{acknowledgement_phase:true,connection_epoch_digest:epoch,assert_connection_current:()=>current}:{})};
  const state=createWindowsClientRecoveryState(options);states.push(state);
  t.after(()=>{for(const owner of states)owner.close();rmSync(dir,{recursive:true,force:true});});
  state.bind_gateway(gateway(false));state.record_thread('thread-a');
  const intent={schema_version:'are.codex-client-pending-turn/v3',thread_id:'thread-a',request_key:'original',
    text_digest:hash('a'),request_binding_digest:hash('b'),cwd:dir,created_at:'2026-10-12T00:00:00.000Z',prompt_admission:null};
  const proof=acknowledgement(intent),admission={native_turn_id:proof.native_turn_id,event_digest:hash('c'),prepared_evidence_digest:hash('d'),
    model_entry_receipt_digest:proof.model_entry_receipt.receipt_digest,status:'consumed'};
  return {path,dir,state,options,intent,proof,admission,track:next=>states.push(next),loseConnection:()=>{current=false;}};
}
sourceTest('closed ACK seal binds exact native observation and direct original model receipt; never supplies authority',()=>{
  const intent={thread_id:'t',request_key:'r',request_binding_digest:hash('a'),text_digest:hash('b')},value=acknowledgement(intent);
  assert.equal(validNativeAcknowledgement(value),true);assert.equal(Object.isFrozen(value),true);assert.equal(value.authority_effect,'none');
  for(const change of [v=>v.authority_effect='approved',v=>v.extra=true,v=>v.host_observation.turn_ref=hash('c'),
    v=>v.host_observation.request_key_digest=hash('d'),v=>v.model_entry_receipt.source='generated',v=>v.prompt_sha256=[hash('b')],
    v=>v.schema_version='are.codex-native-acknowledgement/v2',v=>v.model_entry_receipt.extra=true]) {
    const edited=structuredClone(value);change(edited);const {acknowledgement_digest,...material}=edited;
    edited.acknowledgement_digest=digestValue(material);assert.equal(validNativeAcknowledgement(edited),false);
  }
  for(const key of Object.keys(value.model_entry_receipt).filter(key=>key.endsWith('_digest'))) {
    const edited=structuredClone(value),r=edited.model_entry_receipt;r[key]=[r[key]??hash('f')];
    if(key!=='receipt_digest'){const {receipt_digest,...material}=r;r.receipt_digest=digestValue(material);}
    const {acknowledgement_digest,...material}=edited;edited.acknowledgement_digest=digestValue(material);
    assert.equal(validNativeAcknowledgement(edited),false,`primitive receipt digest required: ${key}`);
  }
});
for(const hookFirst of [false,true])sourceTest(`explicit ACK phase persists separately and settles only after exact consumption (${hookFirst?'hook-first':'ACK-first'})`,t=>{
  const f=fixture(t);f.state.record_turn_intent(f.intent);
  if(hookFirst)f.state.consume_pending_prompt(f.intent,f.admission);
  assert.throws(()=>f.state.settle_turn_intent(f.intent,'native-turn',f.intent.request_binding_digest));
  const row=f.state.record_native_acknowledgement(f.intent,f.proof);
  assert.equal(row.status,'awaiting-admission');
  const saved=JSON.parse(readFileSync(f.path));assert.equal(saved.schema_version,ACKNOWLEDGED_RECOVERY_SCHEMA);
  assert.deepEqual(saved.pending_acknowledgement.proof,f.proof);assert.equal(saved.accepted_turns.length,0);
  assert.equal(saved.pending_turn.prompt_admission?.status??null,hookFirst?'consumed':null);
  const before=readFileSync(f.path,'utf8');assert.deepEqual(f.state.record_native_acknowledgement(f.intent,f.proof),row);
  assert.equal(readFileSync(f.path,'utf8'),before);
  assert.throws(()=>f.state.reject_turn_intent(f.intent,'reasoning.preflight-failed'),/rejection-unbound/);
  if(!hookFirst){assert.throws(()=>f.state.settle_turn_intent(f.intent,'native-turn',f.intent.request_binding_digest));f.state.consume_pending_prompt(f.intent,f.admission);}
  const accepted=f.state.settle_turn_intent(f.intent,'native-turn',f.intent.request_binding_digest);
  assert.equal(accepted.schema_version,'are.codex-client-accepted-turn/v5');assert.deepEqual(accepted.acknowledgement,f.proof);
  assert.equal(f.state.pending_native_acknowledgement(),null);assert.equal(f.state.pending_turn_intent(),null);
});
sourceTest('ACK mode is explicit, preserves v8 default and refuses implicit root-v9 downgrade',t=>{
  const f=fixture(t,{selected:false});f.state.record_turn_intent(f.intent);
  assert.equal(JSON.parse(readFileSync(f.path)).schema_version,WINDOWS_CLIENT_RECOVERY_SCHEMA);
  assert.throws(()=>f.state.record_native_acknowledgement(f.intent,f.proof),/not-selected/);f.state.close();
  const selected=createWindowsClientRecoveryState({path:f.path,consumer_id:'codex:human-chat',acknowledgement_phase:true,
    connection_epoch_digest:epoch,assert_connection_current:()=>true});f.track(selected);selected.bind_gateway(gateway(true));
  assert.deepEqual(selected.pending_turn_intent(),f.intent,'migration cannot reinterpret the old pending intent');
  assert.throws(()=>selected.record_native_acknowledgement(f.intent,f.proof),/held/);selected.close();
  assert.throws(()=>createWindowsClientRecoveryState({path:f.path,consumer_id:'codex:human-chat'}),/selection-required/);
});
sourceTest('foreign tuple/epoch/receipt ACK refuses without changing private bytes',t=>{
  const f=fixture(t);f.state.record_turn_intent(f.intent);const before=readFileSync(f.path,'utf8');
  for(const candidate of [acknowledgement({...f.intent,thread_id:'foreign'}),acknowledgement({...f.intent,request_key:'foreign'}),
    acknowledgement({...f.intent,text_digest:hash('c')}),acknowledgement({...f.intent,request_binding_digest:hash('d')}),
    acknowledgement(f.intent,{connection_epoch_digest:hash('2')})]) {
    assert.throws(()=>f.state.record_native_acknowledgement(f.intent,candidate),/binding-mismatch/);assert.equal(readFileSync(f.path,'utf8'),before);
  }
  f.state.record_native_acknowledgement(f.intent,f.proof);
  assert.throws(()=>f.state.consume_pending_prompt(f.intent,{...f.admission,native_turn_id:'foreign'}),/acknowledgement-admission-mismatch/);
  assert.throws(()=>f.state.consume_pending_prompt(f.intent,{...f.admission,model_entry_receipt_digest:hash('f')}),/acknowledgement-admission-mismatch/);
  assert.equal(f.state.pending_turn_intent().prompt_admission,null);
});
sourceTest('conflicting ACK persists held original identity, never overwrite/resume/consume',t=>{
  const f=fixture(t);f.state.record_turn_intent(f.intent);f.state.record_native_acknowledgement(f.intent,f.proof);
  assert.throws(()=>f.state.record_native_acknowledgement(f.intent,acknowledgement(f.intent,{native_turn_id:'conflicting-native'})),/conflicting-acknowledgement/);
  const saved=JSON.parse(readFileSync(f.path));assert.equal(saved.pending_acknowledgement.status,'held');
  assert.deepEqual(saved.pending_acknowledgement.proof,f.proof);
  assert.throws(()=>f.state.record_native_acknowledgement(f.intent,f.proof),/held/);
  assert.throws(()=>f.state.consume_pending_prompt(f.intent,f.admission),/held/);
  assert.throws(()=>f.state.reject_turn_intent(f.intent,'reasoning.preflight-failed'),/held/);
});
for(const consumed of [false,true])sourceTest(`fresh Node restart holds retained ACK (${consumed?'consumed':'unconsumed'}); no reconstructed acceptance`,t=>{
  const f=fixture(t);f.state.record_turn_intent(f.intent);f.state.record_native_acknowledgement(f.intent,f.proof);
  if(consumed)f.state.consume_pending_prompt(f.intent,f.admission);f.state.close();
  const module=fileURLToPath(new URL('../src/windows-client-recovery-state.mjs',import.meta.url));
  const code=`import {createWindowsClientRecoveryState} from ${JSON.stringify(module)};const s=createWindowsClientRecoveryState({path:${JSON.stringify(f.path)},consumer_id:'codex:human-chat',acknowledgement_phase:true,connection_epoch_digest:${JSON.stringify(epoch)},assert_connection_current:()=>true});s.bind_gateway(${JSON.stringify(gateway(true))});let held=false;try{s.record_native_acknowledgement(s.pending_turn_intent(),s.pending_native_acknowledgement().proof);}catch{held=true;}console.log(JSON.stringify({held,pending:s.has_unresolved_turn_intent(),accepted:s.accepted_turn_results().length}));s.close();`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8',timeout:10000});
  assert.equal(child.status,0,child.stderr);assert.deepEqual(JSON.parse(child.stdout),{held:true,pending:true,accepted:0});
  const next=createWindowsClientRecoveryState(f.options);f.track(next);next.bind_gateway(gateway(true));
  assert.throws(()=>next.consume_pending_prompt(f.intent,f.admission),/admission-mismatch|held/);
  assert.throws(()=>next.settle_turn_intent(f.intent,'native-turn',f.intent.request_binding_digest),/acceptance-mismatch|held/);
});
sourceTest('failed ACK CAS write holds current owner even after file restoration; connection loss cannot resume',t=>{
  const f=fixture(t);f.state.record_turn_intent(f.intent);const original=readFileSync(f.path,'utf8');
  writeFileSync(f.path,'{}',{mode:0o600});assert.throws(()=>f.state.record_native_acknowledgement(f.intent,f.proof));
  writeFileSync(f.path,original,{mode:0o600});assert.equal(f.state.pending_native_acknowledgement(),null);
  assert.throws(()=>f.state.consume_pending_prompt(f.intent,f.admission),/held/);
  assert.throws(()=>f.state.record_native_acknowledgement(f.intent,f.proof),/held/);
  const other=fixture(t);other.state.record_turn_intent(other.intent);other.state.record_native_acknowledgement(other.intent,other.proof);
  other.loseConnection();assert.throws(()=>other.state.consume_pending_prompt(other.intent,other.admission),/held/);
  assert.ok(other.state.pending_native_acknowledgement());
});
sourceTest('migration preserves full accepted receipt cap and never evicts history to make ACK room',t=>{
  const f=fixture(t,{selected:false});f.state.close();const record=JSON.parse(readFileSync(f.path));
  record.accepted_turns=Array.from({length:MAX_ACCEPTED_TURN_RECEIPTS},(_,i)=>({schema_version:'are.codex-client-accepted-turn/v2',
    thread_id:'thread-a',request_key:`older-${i}`,text_digest:hash('a'),request_binding_digest:hash('b'),turn_id:`older-native-${i}`,accepted_at:'2026-10-12T00:00:00Z'}));
  record.last_turn_result=record.accepted_turns.at(-1);delete record.record_digest;record.record_digest=digestValue(record);
  writeFileSync(f.path,JSON.stringify(record),{mode:0o600});const next=createWindowsClientRecoveryState({...f.options,
    acknowledgement_phase:true,connection_epoch_digest:epoch,assert_connection_current:()=>true});f.track(next);next.bind_gateway(gateway(true));
  assert.equal(next.accepted_turn_results().length,MAX_ACCEPTED_TURN_RECEIPTS);
  assert.throws(()=>next.record_turn_intent(f.intent),/receipt-limit/);
});
function continuedFixture(t) {
  const f=fixture(t),scope={objective_kind:'implement',requested_effects:['implementation'],target_refs:['bounded-tests'],constraints:['Offline fixtures only']};
  const source={schema_version:'are.cli-request/v1',session_id:'source-session',request_id:'source-request',request:{raw_request:'Implement the bounded tests',...scope,
    field_postures:{request_id:'inferred',raw_request:'explicit',objective_kind:'explicit',requested_effects:'inferred',target_refs:'inferred',constraints:'inferred',evidence_refs:'absent'}}};
  const route=decide('route',source);assert.equal(route.kind,'direct');
  const issued=decide('continue',{...source,previous_receipt:route.receipt,continuation:{completion:{completion_id:'source-step',status:'completed',continuation_required:true,evidence_refs:['fixture']},
    options:[{option_id:'next',route_id:'CA2-ROUTE-IMPLEMENT',effect_classes:['implementation'],reversible:true,owner_gate_ref:'user:fixture'}],
    next_action:{objective_id:'mock-objective',action_id:'next',description:'Continue the exact bounded tests',scope,authorization_ref:'user:fixture'}}});
  const h=issued.result.handoff;assert.ok(h);f.state.retain_continuation('thread-a',h);
  const raw_reply='continue',reply_request_id='reply-source';f.state.stage_continuation_reply('thread-a',h.handoff_digest,{cwd:f.dir,raw_reply,reply_request_id,continuation_plan:null,
    semantic_assessment:{schema_version:'are.semantic-continuation-assessment/v1',session_id:h.session_id,reply_request_id,reply_sha256:sha256HexText(raw_reply),
      handoff_digest:h.handoff_digest,decision:'continue',scope_changed:false,assessment_source:'caller-semantic'}});
  const entry=f.state.continuation_entries()[0],packet=stagedContinuationPacket(entry);
  const reference={schema_version:'are.continuation-dispatch-reference/v1',input_digest:packet.input_digest,entry_digest:packet.entry_digest,
    handoff_digest:h.handoff_digest,semantic_binding_digest:retainedContinuationBinding(entry).binding_digest};
  const {prompt_admission,...original}=f.intent;
  const intent={...original,schema_version:'are.codex-client-pending-turn/v4',text_digest:packet.reply_sha256,continuation_dispatch:reference};
  const proof=acknowledgement(intent),admission={native_turn_id:proof.native_turn_id,event_digest:hash('c'),binding_digest:reference.semantic_binding_digest,
    dispatch_proof:{...reference,schema_version:'are.continuation-dispatch-proof/v1',request_binding_digest:intent.request_binding_digest,
      prepared_evidence_digest:hash('d'),model_entry_receipt_digest:proof.model_entry_receipt.receipt_digest}};
  return {...f,intent,proof,admission,h};
}
for(const hookFirst of [false,true])sourceTest(`continued ACK association uses actual staged/private dispatch proof (${hookFirst?'hook-first':'ACK-first'})`,t=>{
  const f=continuedFixture(t);f.state.record_turn_intent(f.intent);
  const consume=()=>f.state.consume_continuation('thread-a',f.h.handoff_digest,f.admission);
  if(hookFirst)consume();f.state.record_native_acknowledgement(f.intent,f.proof);
  if(!hookFirst){assert.throws(()=>f.state.settle_turn_intent(f.intent,'native-turn',f.intent.request_binding_digest));consume();}
  const accepted=f.state.settle_turn_intent(f.intent,'native-turn',f.intent.request_binding_digest);
  assert.equal(accepted.schema_version,'are.codex-client-accepted-turn/v6');assert.equal(accepted.continuation_admission_digest,digestValue(f.admission));
  assert.deepEqual(accepted.acknowledgement,f.proof);assert.equal(f.state.pending_native_acknowledgement(),null);
  f.state.close();const next=createWindowsClientRecoveryState(f.options);f.track(next);next.bind_gateway(gateway(true));
  assert.equal(next.accepted_turn_results()[0].schema_version,'are.codex-client-accepted-turn/v6');
  assert.equal(next.continuation_entries()[0].status,'consumed');assert.equal(next.continuation_entries()[0].terminal,null);
});
sourceTest('closed private ACK and accepted versions reject resealed downgrade or foreign receipt association',t=>{
  const f=continuedFixture(t);f.state.record_turn_intent(f.intent);f.state.record_native_acknowledgement(f.intent,f.proof);
  f.state.consume_continuation('thread-a',f.h.handoff_digest,f.admission);f.state.settle_turn_intent(f.intent,'native-turn',f.intent.request_binding_digest);f.state.close();
  const original=readFileSync(f.path,'utf8');
  for(const change of [r=>{r.schema_version=WINDOWS_CLIENT_RECOVERY_SCHEMA;delete r.pending_acknowledgement;},
    r=>{r.pending_acknowledgement={schema_version:'unsupported'};},r=>{r.accepted_turns[0].schema_version='are.codex-client-accepted-turn/v7';r.last_turn_result=r.accepted_turns[0];},
    r=>{const intent={...f.intent};const changed=structuredClone(f.proof.model_entry_receipt);changed.context_envelope_digest=hash('7');
      const {receipt_digest,...material}=changed;changed.receipt_digest=digestValue(material);
      const {acknowledgement_digest,...ack}=f.proof;const proof=materializeNativeAcknowledgement({...ack,model_entry_receipt:changed});
      r.accepted_turns[0].acknowledgement=proof;r.last_turn_result=r.accepted_turns[0];}]) {
    const edited=JSON.parse(original);change(edited);delete edited.record_digest;edited.record_digest=digestValue(edited);
    writeFileSync(f.path,JSON.stringify(edited),{mode:0o600});assert.throws(()=>createWindowsClientRecoveryState(f.options));
  }
  writeFileSync(f.path,original,{mode:0o600});
});
sourceTest('selected v9 migration holds legacy v2 pending work instead of settling, rejecting or reissuing it',t=>{
  const f=fixture(t,{selected:false});const {cwd,prompt_admission,...original}=f.intent;
  const legacy={...original,schema_version:'are.codex-client-pending-turn/v2'};f.state.record_turn_intent(legacy);f.state.close();
  const next=createWindowsClientRecoveryState({...f.options,acknowledgement_phase:true,connection_epoch_digest:epoch,assert_connection_current:()=>true});
  f.track(next);next.bind_gateway(gateway(true));const before=readFileSync(f.path,'utf8');
  assert.deepEqual(next.pending_turn_intent(),legacy);
  assert.throws(()=>next.settle_turn_intent(legacy,'native-turn',legacy.request_binding_digest),/held/);
  assert.throws(()=>next.settle_recovered_turn_intent(legacy,{}),/held/);
  assert.throws(()=>next.reject_turn_intent(legacy,'reasoning.preflight-failed'),/held/);
  assert.throws(()=>next.record_turn_intent(f.intent),/held/);assert.equal(readFileSync(f.path,'utf8'),before);
  const fresh=fixture(t);assert.throws(()=>fresh.state.record_turn_intent({...legacy,cwd:undefined}),/Invalid pending/);
  assert.throws(()=>fresh.state.record_turn_intent(legacy),/intent-version-unverified/);
});
sourceTest('selected continuation terminal cannot cross a lost connection or an old ACK epoch',t=>{
  const f=continuedFixture(t);f.state.record_turn_intent(f.intent);f.state.record_native_acknowledgement(f.intent,f.proof);
  f.state.consume_continuation('thread-a',f.h.handoff_digest,f.admission);f.state.settle_turn_intent(f.intent,'native-turn',f.intent.request_binding_digest);
  const terminal={event_digest:hash('4'),status:'completed',decision_digest:hash('5'),successor_handoff_digest:null};
  f.loseConnection();assert.throws(()=>f.state.settle_continuation_terminal('thread-a',f.h.handoff_digest,terminal,null),/held/);
  f.state.close();const next=createWindowsClientRecoveryState({...f.options,connection_epoch_digest:hash('2'),assert_connection_current:()=>true});
  f.track(next);next.bind_gateway(gateway(true));
  assert.throws(()=>next.settle_continuation_terminal('thread-a',f.h.handoff_digest,terminal,null),/terminal-epoch-unverified/);
  assert.equal(next.continuation_entries()[0].terminal,null);
});
sourceTest('copied Core source contains ACK contract and private writer, usable outside original checkout',t=>{
  const f=fixture(t),output=join(f.dir,'source-copy');materializeStandaloneDistribution(output);
  const module=join(output,'cyberAlchemy-v2/implementation/agent-reasoning-engine/packages/codex-app-server-wrapper/src/windows-client-recovery-state.mjs');
  const copiedPath=join(f.dir,'copied-state.json');
  const code=`import {createWindowsClientRecoveryState} from ${JSON.stringify(module)};const s=createWindowsClientRecoveryState({path:${JSON.stringify(copiedPath)},consumer_id:'codex:human-chat',acknowledgement_phase:true,connection_epoch_digest:${JSON.stringify(epoch)},assert_connection_current:()=>true});s.bind_gateway(${JSON.stringify(gateway(false))});s.record_thread('thread-a');const intent=${JSON.stringify(f.intent)};s.record_turn_intent(intent);s.record_native_acknowledgement(intent,${JSON.stringify(f.proof)});console.log(JSON.stringify({held:s.has_unresolved_turn_intent(),status:s.pending_native_acknowledgement().status,accepted:s.accepted_turn_results().length}));s.close();`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',code],{cwd:f.dir,encoding:'utf8',timeout:10000});
  assert.equal(child.status,0,child.stderr);assert.deepEqual(JSON.parse(child.stdout),{held:true,status:'awaiting-admission',accepted:0});
});
// Open Questions: same-RPC provenance, live reader/rendezvous and native journey
// are still A2..A6. These are source integrity/real private writer tests only.
