// DEFAULT-OFF acceptance fixture,not a new production scheduler/resource policy.
import assert from 'node:assert/strict';
import {ChildProcess} from 'node:child_process';
import {readFileSync,lstatSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {digestValue} from '../src/canonical.mjs';
import {verifyQualifiedHistoryRecoveryRecord} from '../src/windows-client-recovery-state.mjs';
import {preparedCanaryCleanupObservation} from './prepared-hooks-cli-journey.mjs';
import {measureLinuxResources,inspectLinuxObservedProcessExit} from '../../../src/linux-resource-observation.mjs';

// Fixture width only. Never exported as a product concurrency allowance.
export const PREPARED_CONCURRENT_REQUESTS=8;
function readPrivate(path,max){const s=lstatSync(path);
  assert.ok(s.isFile() && !s.isSymbolicLink() && s.uid===process.getuid() && s.nlink===1
    && (s.mode&0o077)===0 && s.size>0 && s.size<=max,'concurrent.private-file-required');return readFileSync(path,'utf8');}
export function readPreparedConcurrentState(scratch){return {
  private_record:JSON.parse(readPrivate(join(scratch,'client-state.json'),262144)),
  events:readPrivate(join(scratch,'sessions.jsonl'),8*1024*1024).trim().split('\n').map(JSON.parse)};}
function journal(events){assert.ok(Array.isArray(events) && events.length>0,'concurrent.journal-required');
  let previous=null;const store=events[0].store_id;
  for(const [i,row]of events.entries()){const {event_digest,...material}=row;
    assert.ok(row.schema_version==='are.gateway-session-event/v1' && row.store_id===store
      && row.consumer_id==='codex:human-chat' && row.sequence===i+1 && row.previous_event_digest===previous
      && row.authority_effect==='none' && event_digest===digestValue(material),'concurrent.journal-integrity-required');previous=event_digest;}}
export function qualifyPreparedConcurrentRejection({before,after,responses,request_key,thread_id,provider_requests,
  resource_observation,elapsed_ms}={}){
  assert.ok(verifyQualifiedHistoryRecoveryRecord(before?.private_record)
    && verifyQualifiedHistoryRecoveryRecord(after?.private_record),'concurrent.actual-private-record-required');
  const intent=before.private_record.pending_turn;
  assert.ok(intent?.schema_version==='are.codex-client-pending-turn/v3' && intent.thread_id===thread_id
    && intent.request_key===request_key && intent.prompt_admission===null
    && before.private_record.pending_acknowledgement?.status==='awaiting-admission','concurrent.actual-unconsumed-acknowledged-intent-required');
  assert.equal(digestValue(before.private_record),digestValue(after.private_record),'concurrent.private-state-changed');
  assert.equal(provider_requests,0,'concurrent.provider-entry-forbidden');
  assert.ok(Array.isArray(responses) && responses.length===PREPARED_CONCURRENT_REQUESTS
    && responses.every((row,i)=>row.index===i && row.status===409 && row.response?.ok===false
      && row.response.reason==='windows-client.pending-turn-recovery-required'),'concurrent.exact-burst-refusal-required');
  journal(before.events);journal(after.events);
  assert.deepEqual(after.events.slice(0,before.events.length),before.events,'concurrent.original-journal-prefix-required');
  const starts=events=>events.filter(row=>row.event_kind==='dispatch-intent' && row.content?.method==='turn/start');
  assert.ok(starts(before.events).length===1 && starts(before.events)[0].content.request_key===request_key
    && starts(after.events).length===1,'concurrent.single-native-turn-required');
  assert.ok(!after.events.slice(before.events.length).some(row=>row.event_kind==='dispatch-intent'
    || row.event_kind==='model-entry-verified'),'concurrent.new-dispatch-forbidden');
  assert.ok(Number.isFinite(elapsed_ms) && elapsed_ms>=0,'concurrent.monotonic-observation-required');
  assert.ok(resource_observation?.schema_version==='are.linux-resource-observation/v1' && resource_observation.ok===true
    && resource_observation.samples?.length===3 && resource_observation.roots?.length===1
    && resource_observation.roots[0].role==='supervisor' && resource_observation.budget_verdict==='not-evaluated'
    && resource_observation.samples.every(row=>Number.isSafeInteger(row.summed_rss_bytes) && row.summed_rss_bytes>=0
      && Number.isSafeInteger(row.process_count) && row.process_count>0)
    && resource_observation.whole_product_qualified===false,'concurrent.actual-resource-observation-required');
  return {schema_version:'are.prepared-concurrent-rejection/v1',ok:true,fixture_requests:PREPARED_CONCURRENT_REQUESTS,
    requests_submitted_concurrently:true,rejections:responses.map(row=>({index:row.index,status:row.status,reason:row.response.reason})),
    original_intent_preserved:true,native_turn_start_dispatches:1,no_additional_dispatch:true,
    private_record_digest:after.private_record.record_digest,pending_intent_digest:digestValue(intent),
    acknowledgement_digest:after.private_record.pending_acknowledgement.proof.acknowledgement_digest,
    original_journal_events:before.events.length,final_journal_events:after.events.length,elapsed_ms,
    resource_observation,sampled_peak_summed_rss_bytes:Math.max(...resource_observation.samples.map(row=>row.summed_rss_bytes)),
    resource_budget_verdict:'not-evaluated',true_peak_heap_measured:false,sustained_load_qualified:false,
    whole_product_qualified:false,complete_process_tree_qualified:false,external_model_calls:0,authority_effect:'none'};
}

export async function runPreparedConcurrentRejection({manager,scratch,thread_id,request_key,request_turn,provider_requests}={}){
  assert.ok(process.platform==='linux' && manager instanceof ChildProcess && manager.exitCode===null
    && manager.signalCode===null && typeof request_turn==='function' && typeof provider_requests==='function',
    'concurrent.actual-owned-manager-required');
  const owned=preparedCanaryCleanupObservation(manager);
  assert.ok(owned?.root_birth_observed && !owned.observation_failed,'concurrent.observed-manager-required');
  const end=Date.now()+5000;let before;
  do{before=readPreparedConcurrentState(scratch);
    if(before.private_record.pending_acknowledgement!==null)break;
    await new Promise(done=>setTimeout(done,25));
  }while(Date.now()<end);
  assert.ok(before.private_record.pending_acknowledgement!==null,'concurrent.actual-acknowledgement-unobserved');
  const started=process.hrtime.bigint();
  // Same existing sampler,without fabricating a UI readiness claim. Keep its
  // incomplete CPU/accounting diagnostics and missing-component labels intact.
  const sampling=measureLinuxResources({roots:[{role:'supervisor',pid:manager.pid,exe:realpathSync(manager.spawnfile)}],samples:3,interval_ms:100});
  const burst=Promise.all(Array.from({length:PREPARED_CONCURRENT_REQUESTS},(_,index)=>request_turn(index,
    index<2?request_key:request_key+':burst:'+index).then(value=>({index,...value}))));
  // allSettled drains both tasks even if one fails; no unhandled sampler or
  // orphan request can survive merely because Promise.all rejected early.
  const outcomes=await Promise.allSettled([sampling,burst]);
  const failed=outcomes.find(row=>row.status==='rejected');if(failed)throw failed.reason;
  const after=readPreparedConcurrentState(scratch),observation=outcomes[0].value;
  assert.equal(observation.roots[0].start_ticks,owned.processes.find(row=>row.pid===manager.pid).start_time,
    'concurrent.same-manager-birth-required');
  return qualifyPreparedConcurrentRejection({before,after,responses:outcomes[1].value,request_key,thread_id,
    provider_requests:provider_requests(),resource_observation:observation,elapsed_ms:Number(process.hrtime.bigint()-started)/1e6});
}
export function verifyPreparedConcurrentShutdown(probe){
  const observation=inspectLinuxObservedProcessExit(probe.resource_observation);
  assert.equal(observation.cleanup_confirmed,true,'concurrent.sampled-process-closure-unverified');
  return {...probe,sampled_process_exit_observation:observation};
}
// Open Questions: numeric product budgets,full-composition GUI/OS accounting,
// true peak heap,sustained load and causal runtime/test artifact manifests.
