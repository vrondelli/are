import assert from 'node:assert/strict';
import test from 'node:test';
import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,existsSync,lstatSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {PREPARED_HOOK_FAULT_CASES,preparedHookFaultCase,retainPreparedFaultFile,signalOwnedPreparedFaultProcess,
  qualifyPreparedHookFault,selectPreparedActiveNative} from '../scripts/prepared-hook-faults.mjs';
import {realpathSync} from 'node:fs';
import {digestValue,sha256HexText} from '../src/canonical.mjs';
import {createWindowsClientRecoveryState} from '../src/windows-client-recovery-state.mjs';
import {GATEWAY_CONNECTED_SCHEMA} from '../src/gateway.mjs';
import {trackPreparedCanaryManager,preparedCanaryCleanupObservation,closePreparedCanaryManager} from '../scripts/prepared-hooks-cli-journey.mjs';
import {qualifyPreparedColdFault,runPreparedColdFaultReinspection} from '../scripts/prepared-cold-fault-reinspection.mjs';

test('closed exact Linux fault selections do not widen legacy/default modes',()=>{
  for(const name of PREPARED_HOOK_FAULT_CASES)assert.equal(preparedHookFaultCase([
    '--prepared-hook-fault='+name,'--origin-associations','--history-recovery'],'linux'),name);
  assert.equal(preparedHookFaultCase(['--prepared-hooks-cli'],'linux'),null);
  for(const args of [['--prepared-hook-fault=unknown','--origin-associations','--history-recovery'],
    ['--prepared-hook-fault=callback-missing'],['--prepared-hook-fault=callback-missing','--history-recovery','--origin-associations'],
    ['--prepared-hook-fault=callback-missing','--origin-associations','--history-recovery','--restart-recovery']])
    assert.throws(()=>preparedHookFaultCase(args,'linux'),/exact-selection/);
  assert.throws(()=>preparedHookFaultCase(['--prepared-hook-fault=callback-missing','--origin-associations','--history-recovery'],'win32'));
  for(const name of ['callback-timeout','owner-terminated-pending'])assert.equal(preparedHookFaultCase([
    '--prepared-hook-fault='+name,'--origin-associations','--history-recovery','--cold-reinspect'],'linux'),name);
  for(const name of PREPARED_HOOK_FAULT_CASES.filter(value=>!['callback-timeout','owner-terminated-pending'].includes(value)))
    assert.throws(()=>preparedHookFaultCase(['--prepared-hook-fault='+name,'--origin-associations','--history-recovery','--cold-reinspect'],'linux'));
});
test('private fault file move preserves bytes/identity,never overwrites a retained target',{skip:process.platform!=='linux'},t=>{
  const root=mkdtempSync(join(tmpdir(),'are-fault-file-unit-')),path=join(root,'hook.json');t.after(()=>rmSync(root,{recursive:true,force:true}));
  writeFileSync(path,'private fixture bytes',{mode:0o600});const ino=lstatSync(path).ino;
  const observed=retainPreparedFaultFile(path);assert.equal(existsSync(path),false);
  assert.equal(readFileSync(observed.retained_path,'utf8'),'private fixture bytes');assert.equal(lstatSync(observed.retained_path).ino,ino);
  writeFileSync(path,'new original',{mode:0o600});assert.throws(()=>retainPreparedFaultFile(path),/target-exists/);
  assert.equal(readFileSync(path,'utf8'),'new original');assert.equal(readFileSync(observed.retained_path,'utf8'),'private fixture bytes');
});

// Real private record owner; journal/native/callback/closure facts below are
// explicit OFFLINE mocks. They never qualify actual execution or a native pass.
function facts(t,name='callback-missing'){
  const root=mkdtempSync(join(tmpdir(),'are-hook-fault-unit-')),path=join(root,'private.json'),epoch='a'.repeat(64);
  const owner=createWindowsClientRecoveryState({path,consumer_id:'codex:human-chat',acknowledgement_phase:true,
    require_admission_rendezvous:true,connection_epoch_digest:epoch,assert_connection_current:()=>true,retirement_phase:true,
    read_turn_rejection:async()=>null,origin_association_phase:true,read_completed_objective:async()=>null,
    evaluate_source_route:()=>{throw Error('not used');},history_qualification_phase:true,create_history_owner:()=>{throw Error('not used');}});
  t.after(()=>{owner.close();rmSync(root,{recursive:true,force:true});});
  owner.bind_gateway({schema_version:GATEWAY_CONNECTED_SCHEMA,ok:true,consumer_id:'codex:human-chat',resumed:false,
    continuity:{resume_token:'offline-native-fault',resume_token_digest:digestValue('offline-native-fault')}});owner.record_thread('owned');
  const early=['hooks-omitted','relay-terminated'].includes(name),crash=name.includes('terminated-pending'),raw='Implement complete fixture scope';
  const intent={schema_version:'are.codex-client-pending-turn/v3',thread_id:'owned',request_key:'fault',
    text_digest:sha256HexText(raw),request_binding_digest:'b'.repeat(64),cwd:root,created_at:'2026-10-14T00:00:00Z',prompt_admission:null};
  if(!early)owner.record_turn_intent(intent);
  const material={schema_version:'are.codex-model-entry-receipt/v1',source:'direct',thread_ref:`backend-thread:${digestValue('owned')}`,
    request_binding_digest:intent.request_binding_digest,route_id:'CA2-ROUTE-IMPLEMENT',plan_context_digest:'c'.repeat(64),authority_effect:'none'};
  for(const key of ['forwarded_message_digest','objective_resolution_digest','objective_state_digest','objective_id_digest',
    'requirement_continuity_digest','route_decision_digest','context_envelope_digest','semantic_state_digest','reasoning_checkpoint_digest'])material[key]='d'.repeat(64);
  const receipt={...material,receipt_digest:digestValue(material)};
  return {case_name:name,status:409,response:{ok:false,reason:early?name==='hooks-omitted'?'windows-client.mcp-hook-trust-unavailable'
    :'windows-client.restricted-mcp-catalog-unavailable':'windows-client.native-admission-held'},
    transport_failure:name==='http-disconnected-pending'?'caller-aborted':null,private_record:JSON.parse(readFileSync(path,'utf8')),
    session:{consumer_id:'codex:human-chat',requests:early?[]:[{method:'turn/start',request_key:'fault',binding_digest:intent.request_binding_digest,
      model_entry_proof:{receipt}}]},events:early?[]:[{event_kind:'delivery-enqueued',content:{delivery:{message:{method:'hook/completed',
        params:{threadId:'owned',turnId:'native-fixture',run:{eventName:'userPromptSubmit',status:'blocked'}}}}}}],
    thread_id:'owned',request_key:'fault',raw_request:raw,provider_requests:0,callback_attempts:early || name==='callback-missing'?0:1,
    signal_observation:crash || name==='relay-terminated'?{signal_sent:true,signal:'SIGKILL'}:null,
    closure:{root_birth_observed:true,observation_failed:false,manager_exit_observed:true,manager_exit_signal:null,
      observed_owned_processes_closed:true,manager_exit_code:name==='owner-terminated-pending'?1:0},plan_proof:early?null:{plans:1,plan_context_digests:['c'.repeat(64)]}};
}
for(const name of PREPARED_HOOK_FAULT_CASES)test('offline qualifier keeps distinct failure class '+name,{skip:process.platform!=='linux'},t=>{
  const input=facts(t,name);if(name==='backend-terminated-pending')input.response.admission_diagnostic={rpc_failure:'rpc.transport-closed'};
  const value=qualifyPreparedHookFault(input);assert.equal(value.ok,true);assert.equal(value.complete_product_qualified,false);
  assert.equal(value.omission_crash_restart_verified,false);assert.equal(value.external_model_calls,0);
  assert.equal(value.ordinary_successful_shutdown,name!=='owner-terminated-pending');
  assert.equal(value.native_dispatch_outcome,['hooks-omitted','relay-terminated'].includes(name)?'not-requested':'not-certified-as-undispatched');
});
test('stable controller identity cannot replace the unique current owner native child',()=>{
  const binary=realpathSync(process.execPath),rows=[{pid:10,parent_pid:1,alive_now:true},{pid:20,parent_pid:2,alive_now:true},
    {pid:30,parent_pid:2,alive_now:true}];
  assert.equal(selectPreparedActiveNative({processes:rows},2,binary,pid=>pid===30?'/other/executable':binary).pid,20);
  assert.throws(()=>selectPreparedActiveNative({processes:rows},2,binary,()=>binary),/unique-active-native/);
  assert.throws(()=>selectPreparedActiveNative({processes:rows},99,binary,()=>binary),/unique-active-native/);
});
test('backend crash needs actual native transport fence,not merely an uncertain old intent',{skip:process.platform!=='linux'},t=>{
  assert.throws(()=>qualifyPreparedHookFault(facts(t,'backend-terminated-pending')),/native-transport-fence/);
});
for(const fault of ['provider','private','accepted','retired','consumer','intent-text','thread','request','retry','receipt',
  'plan','hook-missing','hook-not-blocked','live-child','unknown-observation','manager-signal','wrong-exit'])
test('offline fault qualifier refuses '+fault,{skip:process.platform!=='linux'},t=>{
  const v=facts(t);
  if(fault==='provider')v.provider_requests=1;if(fault==='private')v.private_record=null;
  if(fault==='accepted')v.private_record.accepted_turns.push({});if(fault==='retired')v.private_record.retired_turns.push({});
  if(fault==='consumer')v.session.consumer_id='foreign';if(fault==='intent-text')v.raw_request+='changed';
  if(fault==='thread')v.thread_id='foreign';if(fault==='request')v.request_key='foreign';
  if(fault==='retry')v.session.requests.push(v.session.requests[0]);if(fault==='receipt')v.session.requests[0].model_entry_proof.receipt={};
  if(fault==='plan')v.plan_proof=null;if(fault==='hook-missing')v.events=[];
  if(fault==='hook-not-blocked')v.events[0].content.delivery.message.params.run.status='completed';
  if(fault==='live-child')v.closure.observed_owned_processes_closed=false;if(fault==='unknown-observation')v.closure.observation_failed=true;
  if(fault==='manager-signal')v.closure.manager_exit_signal='SIGTERM';if(fault==='wrong-exit')v.closure.manager_exit_code=1;
  assert.throws(()=>qualifyPreparedHookFault(v),/prepared-fault/);
});
test('early refusal cannot substitute for a held dispatched intent,or vice versa',{skip:process.platform!=='linux'},t=>{
  const early=facts(t,'relay-terminated');early.response.reason='windows-client.native-admission-held';
  assert.throws(()=>qualifyPreparedHookFault(early),/early-refusal/);
  const pending=facts(t,'http-disconnected-pending');pending.transport_failure='fetch-failed';
  assert.throws(()=>qualifyPreparedHookFault(pending),/actual-disconnect/);
  const crash=facts(t,'owner-terminated-pending');crash.signal_observation=null;
  assert.throws(()=>qualifyPreparedHookFault(crash),/actual-owned-signal/);
});
test('PIDFD signalling rejects unobserved roots before any effect',()=>{
  assert.throws(()=>signalOwnedPreparedFaultProcess({pid:process.pid,exitCode:null,signalCode:null},process.pid,process.execPath),/live-owner/);
});
test('actual disposable owned descendant is signalled through pidfd; mismatched executable stays live',{skip:process.platform!=='linux'},async t=>{
  const program=`const{spawn}=require('node:child_process');const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
    console.log(c.pid);process.on('SIGTERM',()=>{c.kill('SIGTERM');process.exit(0)});setInterval(()=>{},1000);`;
  const root=spawn(process.execPath,['-e',program],{stdio:['ignore','pipe','ignore']});trackPreparedCanaryManager(root);
  t.after(async()=>{await closePreparedCanaryManager(root);});
  const pid=await new Promise(done=>root.stdout.once('data',bytes=>done(Number(bytes.toString().trim()))));
  for(let i=0;i<100 && !preparedCanaryCleanupObservation(root).processes.some(row=>row.pid===pid);i++)await new Promise(done=>setTimeout(done,10));
  assert.throws(()=>signalOwnedPreparedFaultProcess(root,pid,'/usr/bin/false'),/executable-mismatch/);process.kill(pid,0);
  const observed=signalOwnedPreparedFaultProcess(root,pid,process.execPath);assert.equal(observed.signal_sent,true);
  assert.equal(observed.complete_process_closure_verified,false);
  for(let i=0;i<100 && existsSync(`/proc/${pid}`);i++)await new Promise(done=>setTimeout(done,10));
  assert.equal(existsSync(`/proc/${pid}`),false);
});

function coldFacts(t,name='callback-timeout'){
  const input=facts(t,name),material={schema_version:'are.gateway-session-event/v1',store_id:'offline-cold-test',consumer_id:'codex:human-chat',
    sequence:1,previous_event_digest:null,event_kind:'session-started',content:{},authority_effect:'none'};
  // Journal/diagnostic/process observations are deliberately OFFLINE mocks.
  const before={private_record:input.private_record,events:[{...material,event_digest:digestValue(material)}]};
  return {case_name:name,before,after:JSON.parse(JSON.stringify(before)),stdout:'',provider_requests:0,
    stderr:JSON.stringify({schema_version:'are.owned-worker-start-failure/v1',reason:'windows-client.acknowledgement-held'}),
    closure:{...input.closure,manager_exit_code:1,complete_process_tree_qualified:false}};
}
for(const name of ['callback-timeout','owner-terminated-pending'])test('offline cold fixture requires conservative refusal for '+name,{skip:process.platform!=='linux'},t=>{
  const result=qualifyPreparedColdFault(coldFacts(t,name));assert.equal(result.no_prompt_replay,true);
  assert.equal(result.unconsumed_intent_preserved,true);assert.equal(result.unknown_outcome_settlement_qualified,false);
  assert.equal(result.ordinary_successful_shutdown,false);assert.equal(result.complete_product_qualified,false);
});
test('offline qualifier accepts the exact CLI-wrapped acknowledgement refusal,not arbitrary wrapped errors',{skip:process.platform!=='linux'},t=>{
  const v=coldFacts(t),record={schema_version:'are.managed-session-start-failure/v1',ok:false,
    reason:'windows-client.startup-refused: windows-client.acknowledgement-held',authority_effect:'none'};
  v.stderr=JSON.stringify(record);assert.equal(qualifyPreparedColdFault(v).expected_startup_refusal,record.reason);
  for(const reason of ['windows-client.startup-refused','windows-client.startup-refused: gateway.session-store-writer-lock-held',
    record.reason+' trailing']){v.stderr=JSON.stringify({...record,reason});assert.throws(()=>qualifyPreparedColdFault(v),/exact-unresolved-intent/);}
});
for(const fault of ['case','provider','private','reset','changed-intent','prefix','journal-integrity','new-turn','new-thread','model-entry',
  'ready','generic-failure','lock-failure','oversized-output','unknown-closure','exit-zero','live-child'])
test('offline cold qualifier refuses '+fault,{skip:process.platform!=='linux'},t=>{
  const v=coldFacts(t);if(fault==='case')v.case_name='callback-missing';if(fault==='provider')v.provider_requests=1;
  if(fault==='private')v.after.private_record={};
  if(['reset','changed-intent'].includes(fault)){
    const {record_digest,...material}=v.after.private_record;
    if(fault==='reset')material.pending_turn=null;else material.pending_turn.request_key='other-intent';
    v.after.private_record={...material,record_digest:digestValue(material)};
  }
  if(fault==='prefix')v.after.events=[];
  if(fault==='journal-integrity')v.after.events[0].content.changed=true;
  if(['new-turn','new-thread','model-entry'].includes(fault)){
    const material={...v.after.events[0],event_digest:undefined,sequence:2,previous_event_digest:v.after.events[0].event_digest,
      event_kind:fault==='model-entry'?'model-entry-verified':'dispatch-intent',content:{method:fault==='new-turn'?'turn/start':'thread/start'}};
    delete material.event_digest;v.after.events.push({...material,event_digest:digestValue(material)});
  }
  if(fault==='ready')v.stdout=JSON.stringify({schema_version:'are.managed-session-ready/v1'});
  if(['generic-failure','lock-failure'].includes(fault))v.stderr=JSON.stringify({schema_version:'are.owned-worker-start-failure/v1',
    reason:fault==='lock-failure'?'gateway.session-store-writer-lock-held':'owned-worker.bootstrap-invalid'});
  if(fault==='oversized-output')v.stderr='x'.repeat(16385);
  if(fault==='unknown-closure')v.closure.observation_failed=true;if(fault==='exit-zero')v.closure.manager_exit_code=0;
  if(fault==='live-child')v.closure.observed_owned_processes_closed=false;
  assert.throws(()=>qualifyPreparedColdFault(v),/cold-fault/);
});
test('cold fixture refuses physical state drift before invoking a launcher',{skip:process.platform!=='linux'},async t=>{
  const root=mkdtempSync(join(tmpdir(),'are-cold-drift-unit-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const v=coldFacts(t);writeFileSync(join(root,'client-state.json'),JSON.stringify(v.before.private_record),{mode:0o600});
  writeFileSync(join(root,'sessions.jsonl'),v.before.events.map(JSON.stringify).join('\n')+'\n',{mode:0o600});
  const changed=JSON.parse(JSON.stringify(v.before));changed.private_record.pending_turn.request_key='drift';let launches=0;
  await assert.rejects(runPreparedColdFaultReinspection({case_name:v.case_name,scratch:root,before:changed,provider_requests:()=>0,
    launch:()=>{launches++;throw Error('must not launch');}}),/prior-state-drift/);assert.equal(launches,0);
});
// Open Questions: native fault matrix,actual cold restart/load and complete
// product scope require native/current-source evidence,not these offline mocks.
