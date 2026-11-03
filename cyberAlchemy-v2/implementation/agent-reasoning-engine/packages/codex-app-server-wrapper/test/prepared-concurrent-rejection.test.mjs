import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createWindowsClientRecoveryState} from '../src/windows-client-recovery-state.mjs';
import {GATEWAY_CONNECTED_SCHEMA} from '../src/gateway.mjs';
import {digestValue} from '../src/canonical.mjs';
import {materializeNativeAcknowledgement} from '../src/native-acknowledgement-contract.mjs';
import {LinuxResourceTracker} from '../../../src/linux-resource-observation.mjs';
import {preparedHookFaultCase,PREPARED_HOOK_FAULT_CASES} from '../scripts/prepared-hook-faults.mjs';
import {qualifyPreparedConcurrentRejection,runPreparedConcurrentRejection,PREPARED_CONCURRENT_REQUESTS} from '../scripts/prepared-concurrent-rejection.mjs';

test('exact concurrent selector is opt-in,Linux-only and cannot combine/widen fault modes',()=>{
  const args=['--prepared-hook-fault=http-disconnected-pending','--origin-associations','--history-recovery','--concurrent-rejection'];
  assert.equal(preparedHookFaultCase(args,'linux'),'http-disconnected-pending');
  assert.throws(()=>preparedHookFaultCase(args,'win32'));
  for(const name of PREPARED_HOOK_FAULT_CASES.filter(value=>value!=='http-disconnected-pending'))
    assert.throws(()=>preparedHookFaultCase(['--prepared-hook-fault='+name,...args.slice(1)],'linux'));
  for(const suffix of [['--cold-reinspect'],['--concurrent-rejection'],['--profile-owned-worker']])
    assert.throws(()=>preparedHookFaultCase([...args,...suffix],'linux'));
});
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'are-concurrent-unit-')),path=join(root,'state.json'),epoch='a'.repeat(64);
  const owner=createWindowsClientRecoveryState({path,consumer_id:'codex:human-chat',acknowledgement_phase:true,
    require_admission_rendezvous:true,connection_epoch_digest:epoch,assert_connection_current:()=>true,retirement_phase:true,
    read_turn_rejection:async()=>null,origin_association_phase:true,read_completed_objective:async()=>null,
    evaluate_source_route:()=>{throw Error('not used');},history_qualification_phase:true,create_history_owner:()=>{throw Error('not used');}});
  t.after(()=>{owner.close();rmSync(root,{recursive:true,force:true});});
  owner.bind_gateway({schema_version:GATEWAY_CONNECTED_SCHEMA,ok:true,consumer_id:'codex:human-chat',resumed:false,
    continuity:{resume_token:'offline-concurrent',resume_token_digest:digestValue('offline-concurrent')}});owner.record_thread('owned');
  const intent={schema_version:'are.codex-client-pending-turn/v3',thread_id:'owned',request_key:'primary',
    text_digest:'b'.repeat(64),request_binding_digest:'c'.repeat(64),cwd:root,created_at:'2026-10-14T00:00:00Z',prompt_admission:null};
  owner.record_turn_intent(intent);owner.begin_admission_window(intent);
  const material={schema_version:'are.codex-model-entry-receipt/v1',source:'direct',thread_ref:`backend-thread:${digestValue('owned')}`,
    request_binding_digest:intent.request_binding_digest,route_id:'CA2-ROUTE-IMPLEMENT',plan_context_digest:null,authority_effect:'none'};
  for(const key of ['forwarded_message_digest','objective_resolution_digest','objective_state_digest','objective_id_digest',
    'requirement_continuity_digest','route_decision_digest','context_envelope_digest','semantic_state_digest','reasoning_checkpoint_digest'])material[key]='d'.repeat(64);
  const receipt={...material,receipt_digest:digestValue(material)},observation={kind:'turn-start-accepted',thread_ref:receipt.thread_ref,
    turn_ref:digestValue('native-one'),request_key_digest:digestValue('primary'),request_digest:intent.request_binding_digest,response_digest:'e'.repeat(64)};
  const ack=materializeNativeAcknowledgement({thread_id:'owned',request_key:'primary',native_turn_id:'native-one',prompt_sha256:intent.text_digest,
    request_binding_digest:intent.request_binding_digest,model_entry_receipt:receipt,host_observation:{...observation,observation_digest:digestValue(observation)},connection_epoch_digest:epoch});
  owner.record_native_acknowledgement(intent,ack);
  const event={schema_version:'are.gateway-session-event/v1',consumer_id:'codex:human-chat',store_id:'offline-store',sequence:1,
    previous_event_digest:null,event_kind:'dispatch-intent',content:{method:'turn/start',request_key:'primary'},authority_effect:'none'};
  // Actual private owner; process,journal,response observations are explicit
  // OFFLINE data,not evidence that native execution took place.
  const before={private_record:JSON.parse(readFileSync(path,'utf8')),events:[{...event,event_digest:digestValue(event)}]};
  const tracker=new LinuxResourceTracker({roots:[{role:'supervisor',pid:10,exe:'/fixture/node'}],clock_ticks:100,page_size:4096});
  for(let i=0;i<3;i++)tracker.observe({rows:[{pid:10,ppid:1,start_ticks:'100',cpu_ticks:10+i,rss_pages:2+i,exe:'/fixture/node'}],
    at_ns:BigInt(i+1)*100000000n});
  return {before,after:JSON.parse(JSON.stringify(before)),responses:Array.from({length:PREPARED_CONCURRENT_REQUESTS},(_,index)=>({index,status:409,
    response:{ok:false,reason:'windows-client.pending-turn-recovery-required'}})),thread_id:'owned',request_key:'primary',
    provider_requests:0,resource_observation:tracker.report(),elapsed_ms:250};
}
test('offline joint qualifier preserves actual private ACK/intent without claiming budgets or peak heap',{skip:process.platform!=='linux'},t=>{
  const v=fixture(t),result=qualifyPreparedConcurrentRejection(v);
  assert.equal(result.fixture_requests,8);assert.equal(result.native_turn_start_dispatches,1);
  assert.equal(result.acknowledgement_digest,v.before.private_record.pending_acknowledgement.proof.acknowledgement_digest);
  assert.equal(result.sampled_peak_summed_rss_bytes,4*4096);assert.equal(result.resource_budget_verdict,'not-evaluated');
  assert.equal(result.true_peak_heap_measured,false);assert.equal(result.sustained_load_qualified,false);
});
for(const fault of ['private','changed-intent','missing-ack','provider','short-burst','duplicate-index','accepted-request','wrong-reason',
  'journal-integrity','prefix','redispatch','new-thread','new-model-entry','elapsed','resource-missing','resource-too-short','nan-memory','budget-claim'])
test('offline joint qualifier rejects '+fault,{skip:process.platform!=='linux'},t=>{
  const v=fixture(t);
  if(fault==='private')v.after.private_record=null;
  if(['changed-intent','missing-ack'].includes(fault)){
    const target=fault==='missing-ack'?v.before:v.after,{record_digest,...material}=target.private_record;
    if(fault==='missing-ack')material.pending_acknowledgement=null;else material.pending_turn.request_key='other';
    target.private_record={...material,record_digest:digestValue(material)};
  }
  if(fault==='provider')v.provider_requests=1;if(fault==='short-burst')v.responses.pop();
  if(fault==='duplicate-index')v.responses[1].index=0;if(fault==='accepted-request')v.responses[0].status=202;
  if(fault==='wrong-reason')v.responses[0].response.reason='windows-client.turn-not-current';
  if(fault==='journal-integrity')v.after.events[0].event_digest='0'.repeat(64);if(fault==='prefix')v.after.events=[];
  if(['redispatch','new-thread','new-model-entry'].includes(fault)){
    const material={...v.after.events[0],sequence:2,previous_event_digest:v.after.events[0].event_digest,
      event_kind:fault==='new-model-entry'?'model-entry-verified':'dispatch-intent',content:{method:fault==='new-thread'?'thread/start':'turn/start',request_key:'other'}};
    delete material.event_digest;v.after.events.push({...material,event_digest:digestValue(material)});
  }
  if(fault==='elapsed')v.elapsed_ms=NaN;if(fault==='resource-missing')v.resource_observation=null;
  if(fault==='resource-too-short')v.resource_observation.samples.pop();if(fault==='nan-memory')v.resource_observation.samples[0].summed_rss_bytes=NaN;
  if(fault==='budget-claim')v.resource_observation.budget_verdict='pass';
  assert.throws(()=>qualifyPreparedConcurrentRejection(v),/concurrent/);
});
test('uploaded manager labels cannot start a native concurrency probe',async()=>{
  await assert.rejects(runPreparedConcurrentRejection({manager:{pid:process.pid,exitCode:null,signalCode:null},
    request_turn:()=>{throw Error('must not request');},provider_requests:()=>0}),/actual-owned-manager/);
});
// Open Questions: actual pinned native joint run,full load/heap/budget and
// whole-product acceptance are not supplied by these offline fixtures.
