// DEFAULT-OFF fixture. Only the driver that just created the fault may launch
// it again with its exact original argv/environment. No saved-archive CLI.
import assert from 'node:assert/strict';
import {readFileSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {digestValue} from '../src/canonical.mjs';
import {verifyQualifiedHistoryRecoveryRecord} from '../src/windows-client-recovery-state.mjs';
import {PREPARED_COLD_FAULT_CASES} from './prepared-hook-faults.mjs';
import {preparedCanaryCleanupObservation,closePreparedCanaryManager} from './prepared-hooks-cli-journey.mjs';

function boundedPrivate(path,max){const stat=lstatSync(path);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.uid===process.getuid() && stat.nlink===1
    && (stat.mode&0o077)===0 && stat.size>0 && stat.size<=max,'cold-fault.private-file-required');
  return readFileSync(path,'utf8');}
function records(text){return text.trim().split('\n').filter(Boolean).map(JSON.parse);}
function journalValid(events){let previous=null;const store=events[0]?.store_id;
  for(const [index,event] of events.entries()){const {event_digest,...material}=event;
    assert.ok(event.schema_version==='are.gateway-session-event/v1' && event.store_id===store
      && event.consumer_id==='codex:human-chat' && event.sequence===index+1
      && event.previous_event_digest===previous && event_digest===digestValue(material)
      && event.authority_effect==='none','cold-fault.journal-integrity-required');previous=event_digest;}}
export function qualifyPreparedColdFault({case_name,before,after,stdout,stderr,provider_requests,closure}={}){
  assert.ok(PREPARED_COLD_FAULT_CASES.includes(case_name),'cold-fault.exact-case-required');
  assert.equal(provider_requests,0,'cold-fault.provider-entry-forbidden');
  assert.ok(verifyQualifiedHistoryRecoveryRecord(before?.private_record)
    && verifyQualifiedHistoryRecoveryRecord(after?.private_record),'cold-fault.actual-private-record-required');
  assert.ok(before.private_record.pending_turn?.schema_version==='are.codex-client-pending-turn/v3'
    && before.private_record.pending_turn.prompt_admission===null,'cold-fault.unconsumed-intent-required');
  assert.equal(digestValue(after.private_record),digestValue(before.private_record),'cold-fault.private-intent-or-history-changed');
  assert.ok(before.events?.length>0 && after.events?.length>=before.events.length,'cold-fault.journal-prefix-required');
  journalValid(before.events);journalValid(after.events);
  assert.deepEqual(after.events.slice(0,before.events.length),before.events,'cold-fault.journal-prefix-changed');
  const newEvents=after.events.slice(before.events.length);
  assert.ok(!newEvents.some(row=>row.event_kind==='model-entry-verified'
    || ['thread/start','thread/resume','turn/start','turn/steer'].includes(row.content?.method)
    || ['thread/start','thread/resume','turn/start','turn/steer'].includes(row.content?.request?.method)),
    'cold-fault.prompt-replay-forbidden');
  assert.ok(typeof stdout==='string' && Buffer.byteLength(stdout)<=8192
    && typeof stderr==='string' && Buffer.byteLength(stderr)<=16384,'cold-fault.bounded-diagnostics-required');
  const output=records(stdout),diagnostics=stderr.split('\n').filter(Boolean).flatMap(line=>{try{return [JSON.parse(line)];}catch{return [];}});
  assert.ok(!output.some(row=>row.schema_version==='are.managed-session-ready/v1'),'cold-fault.readiness-must-be-withheld');
  // No generic failure/timeout/lock collision can substitute for the actual
  // unresolved-history/intent fence. Native runs must supply a typed diagnostic.
  const refusal=diagnostics.find(row=>row.schema_version==='are.owned-worker-start-failure/v1'
    && ['windows-client.acknowledgement-held','held-history.original-history-unverified','gateway.session-outcome-unknown'].includes(row.reason)
    || row.schema_version==='are.managed-session-start-failure/v1' && row.ok===false && row.authority_effect==='none'
      && row.reason==='windows-client.startup-refused: windows-client.acknowledgement-held');
  assert.ok(refusal,'cold-fault.exact-unresolved-intent-refusal-required');
  assert.ok(closure?.root_birth_observed===true && closure.observation_failed===false
    && closure.manager_exit_observed===true && closure.manager_exit_code===1 && closure.manager_exit_signal===null
    && closure.observed_owned_processes_closed===true && closure.complete_process_tree_qualified===false,
    'cold-fault.failed-start-observed-closure-required');
  return {schema_version:'are.prepared-native-cold-fault/v1',ok:true,case_name,manager_exit_code:1,
    expected_startup_refusal:refusal.reason,readiness_withheld:true,unconsumed_intent_preserved:true,
    private_record_digest:after.private_record.record_digest,pending_intent_digest:digestValue(after.private_record.pending_turn),
    pending_acknowledgement_digest:after.private_record.pending_acknowledgement?digestValue(after.private_record.pending_acknowledgement):null,
    original_journal_events:before.events.length,final_journal_events:after.events.length,
    no_prompt_replay:true,no_private_reset:true,no_new_semantic_intent:true,local_fixture_provider_requests:0,
    external_model_calls:0,process_closure_observation:closure,failed_private_state_retained:true,
    ordinary_successful_shutdown:false,unknown_outcome_settlement_qualified:false,complete_product_qualified:false,authority_effect:'none'};
}

export async function runPreparedColdFaultReinspection({case_name,scratch,before,provider_requests,launch}={}){
  assert.ok(PREPARED_COLD_FAULT_CASES.includes(case_name) && typeof launch==='function','cold-fault.exact-case-required');
  // A snapshot supplied by the immediately preceding actual fault must still
  // match the physical state BEFORE starting the exact same managed command.
  const read=()=>({private_record:JSON.parse(boundedPrivate(join(scratch,'client-state.json'),262144)),
    events:records(boundedPrivate(join(scratch,'sessions.jsonl'),8*1024*1024))});
  assert.deepEqual(read(),{private_record:before.private_record,events:before.events},'cold-fault.prior-state-drift');
  assert.equal(provider_requests(),0,'cold-fault.provider-entry-forbidden');
  const manager=launch(),deadline=Date.now()+45000;let stdout='',stderr='';
  manager.stdout.on('data',chunk=>{if(Buffer.byteLength(stdout)<=8192)stdout=(stdout+chunk).slice(0,8193);});
  manager.stderr.on('data',chunk=>{if(Buffer.byteLength(stderr)<=16384)stderr=(stderr+chunk).slice(0,16385);});
  await new Promise((done,fail)=>{
    const timer=setTimeout(()=>fail(Error('cold-fault.native-observation-deadline')),45000);
    manager.once('close',()=>{clearTimeout(timer);done();});
    manager.once('error',()=>{clearTimeout(timer);fail(Error('cold-fault.native-spawn-failed'));});
  });
  await assert.rejects(closePreparedCanaryManager(manager),/manager-stop-unconfirmed/);
  let closure=preparedCanaryCleanupObservation(manager);
  while(closure.observed_owned_processes_closed!==true && !closure.observation_failed && Date.now()<deadline){
    await new Promise(done=>setTimeout(done,25));closure=preparedCanaryCleanupObservation(manager);}
  return qualifyPreparedColdFault({case_name,before,after:read(),stdout,stderr,provider_requests:provider_requests(),closure});
}
// Open Questions: this proves conservative startup refusal only. Authorized
// reconciliation/settlement and whole-product/native OS qualification are separate.
