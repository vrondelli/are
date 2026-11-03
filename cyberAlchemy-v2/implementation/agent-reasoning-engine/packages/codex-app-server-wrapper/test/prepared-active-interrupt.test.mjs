import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from 'node:http';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {preparedActiveInterruptSelection,holdPreparedProviderResponse,qualifyPreparedActiveInterrupt} from '../scripts/prepared-active-interrupt.mjs';
import {createWindowsClientRecoveryState} from '../src/windows-client-recovery-state.mjs';
import {GATEWAY_CONNECTED_SCHEMA} from '../src/gateway.mjs';
import {digestValue} from '../src/canonical.mjs';
import {materializeNativeAcknowledgement} from '../src/native-acknowledgement-contract.mjs';

test('active interrupt selection is exact Linux-only and default-off',()=>{
  const args=['--prepared-active-interrupt','--origin-associations','--history-recovery'];
  assert.equal(preparedActiveInterruptSelection(args,'linux'),true);assert.equal(preparedActiveInterruptSelection(['--prepared-hooks-cli'],'linux'),false);
  assert.equal(preparedActiveInterruptSelection([...args,'--restart-recovery'],'linux'),true);
  assert.throws(()=>preparedActiveInterruptSelection(args,'win32'));
  for(const bad of [args.slice(0,1),[...args,'--repeat-recovery'],[...args,'--restart-recovery','--post-recovery-prompts'],[args[0],args[2],args[1]]])
    assert.throws(()=>preparedActiveInterruptSelection(bad,'linux'),/exact-selection/);
});
test('held local HTTP stream sends no completed response and observes actual client abort',async t=>{
  assert.throws(()=>holdPreparedProviderResponse({headersSent:false,destroyed:false}),/actual-provider-response/);
  let held;const server=createServer((request,response)=>{held=holdPreparedProviderResponse(response);});
  await new Promise(done=>server.listen(0,'127.0.0.1',done));const controller=new AbortController();
  t.after(async()=>{controller.abort();server.closeAllConnections();await new Promise(done=>server.close(done));});
  const response=await fetch('http://127.0.0.1:'+server.address().port,{signal:controller.signal}),reader=response.body.getReader();
  const first=await reader.read();assert.match(Buffer.from(first.value).toString(),/response.created/);
  assert.doesNotMatch(Buffer.from(first.value).toString(),/response.completed/);assert.equal(held.inspect().peer_closed,false);
  controller.abort();for(let i=0;i<100 && !held.inspect().peer_closed;i++)await new Promise(done=>setTimeout(done,10));
  assert.equal(held.inspect().peer_closed,true);assert.equal(held.inspect().finished,false);assert.equal(held.inspect().completion_sent,false);
});
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'are-interrupt-unit-')),path=join(root,'state.json'),epoch='a'.repeat(64);
  const owner=createWindowsClientRecoveryState({path,consumer_id:'codex:human-chat',acknowledgement_phase:true,
    require_admission_rendezvous:true,connection_epoch_digest:epoch,assert_connection_current:()=>true,retirement_phase:true,
    read_turn_rejection:async()=>null,origin_association_phase:true,read_completed_objective:async()=>null,
    evaluate_source_route:()=>{throw Error('not used');},history_qualification_phase:true,create_history_owner:()=>{throw Error('not used');}});
  t.after(()=>{owner.close();rmSync(root,{recursive:true,force:true});});
  owner.bind_gateway({schema_version:GATEWAY_CONNECTED_SCHEMA,ok:true,consumer_id:'codex:human-chat',resumed:false,
    continuity:{resume_token:'offline-interrupt',resume_token_digest:digestValue('offline-interrupt')}});owner.record_thread('owned');
  const intent={schema_version:'are.codex-client-pending-turn/v3',thread_id:'owned',request_key:'primary',
    text_digest:'b'.repeat(64),request_binding_digest:'c'.repeat(64),cwd:root,created_at:'2026-10-14T00:00:00Z',prompt_admission:null};
  owner.record_turn_intent(intent);const window=owner.begin_admission_window(intent);
  const material={schema_version:'are.codex-model-entry-receipt/v1',source:'direct',thread_ref:'backend-thread:'+digestValue('owned'),
    request_binding_digest:intent.request_binding_digest,route_id:'CA2-ROUTE-IMPLEMENT',plan_context_digest:null,authority_effect:'none'};
  for(const key of ['forwarded_message_digest','objective_resolution_digest','objective_state_digest','objective_id_digest',
    'requirement_continuity_digest','route_decision_digest','context_envelope_digest','semantic_state_digest','reasoning_checkpoint_digest'])material[key]='d'.repeat(64);
  const receipt={...material,receipt_digest:digestValue(material)},host={kind:'turn-start-accepted',thread_ref:receipt.thread_ref,
    turn_ref:digestValue('native'),request_key_digest:digestValue('primary'),request_digest:intent.request_binding_digest,response_digest:'e'.repeat(64)};
  const ack=materializeNativeAcknowledgement({thread_id:'owned',request_key:'primary',native_turn_id:'native',prompt_sha256:intent.text_digest,
    request_binding_digest:intent.request_binding_digest,model_entry_receipt:receipt,host_observation:{...host,observation_digest:digestValue(host)},connection_epoch_digest:epoch});
  owner.record_native_acknowledgement(intent,ack);owner.consume_pending_prompt(intent,{native_turn_id:'native',event_digest:'f'.repeat(64),
    prepared_evidence_digest:'0'.repeat(64),model_entry_receipt_digest:receipt.receipt_digest,status:'consumed'});
  window.assert_live();owner.settle_turn_intent(intent,'native',intent.request_binding_digest);
  // Real private owner,but all runtime,journal,frame and process facts below
  // are explicit OFFLINE mocks. They do not establish native execution.
  return {observation:{thread_id:'owned',request_key:'primary',native_id:'native',active_runtime:{disposition:'active',thread_id:'owned',turn_id:'native'},
    idle_runtime:{disposition:'idle'},completion:{turn_status:'interrupted'},provider:{headers_sent:true,peer_closed:true,finished:false,completion_sent:false},
    wrong_thread:{status:409,response:{reason:'windows-client.thread-not-loaded'}},wrong_turn:{status:409,response:{reason:'windows-client.turn-not-current'}},
    interrupt_response:{status:202,response:{ok:true}}},private_record:JSON.parse(readFileSync(path,'utf8')),
    session:{consumer_id:'codex:human-chat',requests:[{method:'turn/start',request_key:'primary'},
      {method:'turn/interrupt',request_key:'turn-interrupt:'+digestValue({method:'turn/interrupt',params:{threadId:'owned',turnId:'native'}}),status:'complete',response:{result:{}}}]},
    events:[{event_kind:'host-observation',content:{observation:{kind:'turn-completion-observed',thread_ref:receipt.thread_ref,
      turn_ref:digestValue('native'),turn_status:'interrupted'}}}],plan_proof:{plans:1},provider_requests:1,
    provider_entries:[{private_consumption_observed:true}],provider_frames:[{}],
    closure:{root_birth_observed:true,observation_failed:false,manager_exit_code:0,manager_exit_signal:null,observed_owned_processes_closed:true}};
}
test('offline interrupted result is neither model success nor automatic goal advancement',{skip:process.platform!=='linux'},t=>{
  const result=qualifyPreparedActiveInterrupt(fixture(t));assert.equal(result.native_terminal_status,'interrupted');
  assert.equal(result.semantic_objective_success,false);assert.equal(result.complete_product_qualified,false);
});
for(const kind of ['private','active','idle','completed-not-interrupted','provider-live','provider-finished','provider-completed','wrong-scope',
  'count','no-consumption','no-frames','extra-dispatch','wrong-interrupt-key','interrupt-error','missing-terminal','wrong-terminal','plan','closure'])
test('offline interrupt qualifier rejects '+kind,{skip:process.platform!=='linux'},t=>{
  const v=fixture(t);
  if(kind==='private')v.private_record=null;if(kind==='active')v.observation.active_runtime.turn_id='other';
  if(kind==='idle')v.observation.idle_runtime.disposition='active';if(kind==='completed-not-interrupted')v.observation.completion.turn_status='completed';
  if(kind==='provider-live')v.observation.provider.peer_closed=false;if(kind==='provider-finished')v.observation.provider.finished=true;
  if(kind==='provider-completed')v.observation.provider.completion_sent=true;if(kind==='wrong-scope')v.observation.wrong_turn.status=202;
  if(kind==='count')v.provider_requests=2;if(kind==='no-consumption')v.provider_entries[0].private_consumption_observed=false;
  if(kind==='no-frames')v.provider_frames=[];if(kind==='extra-dispatch')v.session.requests.push(v.session.requests[0]);
  if(kind==='wrong-interrupt-key')v.session.requests[1].request_key='foreign';if(kind==='interrupt-error')v.session.requests[1].response.error={code:-1};
  if(kind==='missing-terminal')v.events=[];if(kind==='wrong-terminal')v.events[0].content.observation.turn_status='completed';
  if(kind==='plan')v.plan_proof=null;if(kind==='closure')v.closure.observed_owned_processes_closed=false;
  assert.throws(()=>qualifyPreparedActiveInterrupt(v),/active-interrupt/);
});
// Open Questions: actual pinned native cancellation and full cold/resource/OS
// qualification require actual receipts,not this source-only mock matrix.
