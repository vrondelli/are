import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir,hostname} from 'node:os';
import {join} from 'node:path';
import {digestValue} from '../src/canonical.mjs';
import {createWindowsClientRecoveryState} from '../src/windows-client-recovery-state.mjs';
import {GATEWAY_CONNECTED_SCHEMA} from '../src/gateway.mjs';
import {CONTROLLED_HOST_INITIALIZE_PARAMS} from '../src/host-backend-identity.mjs';
import {PREPARED_STARTUP_COLLISION_BYTES,qualifyPreparedStartupCollision} from '../scripts/prepared-startup-failure.mjs';

function facts(t){
  const dir=mkdtempSync(join(tmpdir(),'are-startup-fault-unit-')),path=join(dir,'private.json');
  const state=createWindowsClientRecoveryState({path,consumer_id:'codex:human-chat',acknowledgement_phase:true,
    require_admission_rendezvous:true,connection_epoch_digest:'a'.repeat(64),assert_connection_current:()=>true,
    retirement_phase:true,read_turn_rejection:async()=>null,origin_association_phase:true,
    read_completed_objective:async()=>null,evaluate_source_route:()=>{throw Error('not called');},
    history_qualification_phase:true,create_history_owner:()=>{throw Error('not called');}});
  t.after(()=>{state.close();rmSync(dir,{recursive:true,force:true});});
  state.bind_gateway({schema_version:GATEWAY_CONNECTED_SCHEMA,ok:true,consumer_id:'codex:human-chat',resumed:false,
    continuity:{resume_token:'fixture-private',resume_token_digest:digestValue('fixture-private')}});
  const boot_id='11111111-1111-1111-1111-111111111111',processes=Array.from({length:4},(_,i)=>({pid:100+i,
    parent_pid:i?99+i:99,start_time:String(1000+i),alive_now:false})),events=[];
  const add=(event_kind,content)=>{const material={schema_version:'are.gateway-session-event/v1',
    store_id:'unit-fixture',sequence:events.length+1,previous_event_digest:events.at(-1)?.event_digest??null,
    event_kind,consumer_id:'codex:human-chat',content,authority_effect:'none'};
    events.push({...material,event_digest:digestValue(material)});};
  add('session-started',{backend_adapter_id:'codex-app-server/v1',backend_process_identity:{host_name:hostname(),
    process_id:103,birth_ref:digestValue({platform:'linux',boot_id,process_start_ticks:'1003'})}});
  add('delivery-enqueued',{delivery:{message:{id:1,result:{userAgent:CONTROLLED_HOST_INITIALIZE_PARAMS.clientInfo.name
    +'/0.162.0-alpha.17.2 (fixture)'}}}});
  const value={stdout:'',stderr:JSON.stringify({schema_version:'are.managed-session-start-failure/v1',ok:false,
    reason:'managed-session.hook-connection-not-reclaimed'}),exit_code:1,signal:null,provider_requests:0,
    closure:{schema_version:'are.prepared-canary-process-closure/v1',manager_exit_observed:true,manager_exit_code:1,
      manager_exit_signal:null,root_birth_observed:true,observation_failed:false,observed_owned_processes:4,
      processes,observed_owned_processes_closed:true,complete_process_tree_qualified:false,authority_effect:'none'},
    manager_pid:100,events,private_record:JSON.parse(readFileSync(path,'utf8')),boot_id,expected_version:'codex-cli 0.162.0-alpha.17.2',
    hook_before:{dev:'1',ino:'2'},hook_after:{dev:'1',ino:'2'},hook_bytes:PREPARED_STARTUP_COLLISION_BYTES,
    selected_plan:{feature_obligations:Array(35).fill({}),unresolved_decisions:Array(11).fill({}),source_refs:Array(12).fill({})}};
  return {value,add};
}
test('startup collision qualifier labels an expected failed start, never successful shutdown/product/plan completion',{skip:process.platform!=='linux'},t=>{
  const {value}=facts(t),result=qualifyPreparedStartupCollision(value);
  assert.equal(result.ok,true);assert.equal(result.manager_start_succeeded,false);assert.equal(result.manager_exit_code,1);
  assert.equal(result.ordinary_successful_shutdown,false);assert.equal(result.complete_product_qualified,false);
  assert.equal(result.checkpointed_plan_verified,false);assert.equal(result.authority_effect,'none');
});
for(const fault of ['success-exit','signal','ready','provider-entry','missing-diagnostic','foreign-bytes','foreign-identity',
  'live-child','unknown-observer','missing-root','missing-native','wrong-birth','wrong-version','bad-journal',
  'missing-private','short-plan','native-dispatch','duplicate-process','foreign-manager','broken-ancestry','mixed-store','foreign-host'])test(`startup collision qualifier refuses ${fault}`,{skip:process.platform!=='linux'},t=>{
  const {value:v,add}=facts(t);
  if(fault==='success-exit')v.exit_code=0;
  if(fault==='signal')v.signal='SIGTERM';
  if(fault==='ready')v.stdout=JSON.stringify({schema_version:'are.managed-session-ready/v1'})+'\n';
  if(fault==='provider-entry')v.provider_requests=1;
  if(fault==='missing-diagnostic')v.stderr='';
  if(fault==='foreign-bytes')v.hook_bytes='changed';
  if(fault==='foreign-identity')v.hook_after.ino='replacement';
  if(fault==='live-child')v.closure.processes[3].alive_now=true;
  if(fault==='unknown-observer')v.closure.observation_failed=true;
  if(fault==='missing-root')v.closure.root_birth_observed=false;
  if(fault==='missing-native')v.events.pop();
  if(fault==='wrong-birth')v.closure.processes[3].start_time='different';
  if(fault==='wrong-version')v.expected_version='codex-cli other';
  if(fault==='bad-journal')v.events[0].content.extra='changed';
  if(fault==='missing-private')v.private_record=null;
  if(fault==='short-plan')v.selected_plan.feature_obligations.pop();
  if(fault==='native-dispatch')add('model-entry-verified',{});
  if(fault==='duplicate-process')v.closure.processes[2]={...v.closure.processes[3]};
  if(fault==='foreign-manager')v.manager_pid=999;
  if(fault==='broken-ancestry')v.closure.processes[3].parent_pid=999;
  if(fault==='mixed-store'){v.events[1].store_id='foreign';const {event_digest,...material}=v.events[1];v.events[1].event_digest=digestValue(material);}
  if(fault==='foreign-host'){v.events[0].content.backend_process_identity.host_name='foreign';
    for(let i=0;i<v.events.length;i++){v.events[i].previous_event_digest=v.events[i-1]?.event_digest??null;
      const {event_digest,...material}=v.events[i];v.events[i].event_digest=digestValue(material);}}
  assert.throws(()=>qualifyPreparedStartupCollision(v),/startup-fault/);
});

// Open Questions: all facts here are OFFLINE fixtures. Only the pinned native
// runner can qualify actual failed startup/closure; N1/N2/N3 remain separate.
