import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createWindowsClientRecoveryState,isOwnedHistoryCoverageCapture} from '../src/windows-client-recovery-state.mjs';
import {GATEWAY_CONNECTED_SCHEMA} from '../src/gateway.mjs';
import {digestValue} from '../src/canonical.mjs';
import {validPrivateHistoryCoverage} from '../src/private-history-coverage.mjs';
import {materializeRecoveryHistoryBatch,validRecoveryHistoryBatch,recoveryHistoryBatchMatches,
  GATEWAY_RECOVERY_HISTORY_BATCH_GET,GATEWAY_RECOVERY_HISTORY_BATCH_CHECK} from '../src/recovery-history-batch.mjs';
import {createHostedHistoryBatchOwner,isOwnedHostedHistoryBatch,isOwnedHostedHistoryReservation} from '../../../src/hosted-history-batch-owner.mjs';
import {GATEWAY_RECOVERY_HISTORY_RESERVE,materializeRecoveryHistoryReservation}
  from '../src/recovery-history-reservation.mjs';
import {decide} from '../../../src/decision-cli.mjs';
const hash=c=>c.repeat(64);
function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'are-history-batch-owner-')),path=join(dir,'state.json');
  const state=createWindowsClientRecoveryState({path,consumer_id:'codex:human-chat',acknowledgement_phase:true,
    require_admission_rendezvous:true,retirement_phase:true,read_turn_rejection:async()=>{throw Error('not requested');},
    origin_association_phase:true,read_completed_objective:async()=>{throw Error('not requested');},evaluate_source_route:source=>decide('route',source),
    connection_epoch_digest:hash('1'),assert_connection_current:()=>true});
  t.after(()=>{state.close();rmSync(dir,{recursive:true,force:true});});
  state.bind_gateway({schema_version:GATEWAY_CONNECTED_SCHEMA,ok:true,consumer_id:'codex:human-chat',resumed:false,
    continuity:{resume_token:'private-fixture-token',resume_token_digest:digestValue('private-fixture-token')}});
  return {state,path};
}
function proofFor(coverage) {
  // Offline fixed-RPC seam only. The actual gateway rejects an empty batch;
  // these tests isolate private fencing, not native/gateway qualification.
  return materializeRecoveryHistoryBatch({batch_id:hash('2'),coverage_digest:coverage.coverage_digest,
    private_record_digest:coverage.private_record_digest,connection_epoch_digest:coverage.current_connection_epoch_digest,
    gateway_core_digest:hash('3'),revision:1,thread_histories:[],accepted:[],retired:[],staged:[]});
}
const checkFor=q=>({schema_version:'are.gateway-recovery-history-batch-check/v1',...q,current:true,authority_effect:'none'});
const inspect=()=>({closed:false,failure:null,transport:{connected:true,failed:false,closing:false}});
test('explicit complete coverage preserves old defaults and is actual branded private read-only evidence',t=>{
  const f=fixture(t),before=readFileSync(f.path,'utf8'),legacy=f.state.capture_history_coverage();
  assert.equal(legacy.manifest.schema_version,'are.private-history-coverage/v2');
  const capture=f.state.capture_history_coverage({complete:true});assert.equal(capture.manifest.schema_version,'are.private-history-coverage/v3');
  assert.equal(isOwnedHistoryCoverageCapture(capture),true);assert.equal(validPrivateHistoryCoverage(capture.manifest),true);
  assert.deepEqual(capture.manifest.thread_ids,[]);assert.equal(readFileSync(f.path,'utf8'),before);
  let calls=0;const selection={};Object.defineProperty(selection,'complete',{get(){calls++;return true;}});
  assert.throws(()=>f.state.capture_history_coverage(selection));assert.equal(calls,0);
  assert.throws(()=>f.state.capture_history_coverage({complete:false}));
});
test('batch wire integrity refuses accessor/authority/extra/duplicate changes without conferring private ownership',t=>{
  const f=fixture(t),coverage=f.state.capture_history_coverage({complete:true}).manifest,p=proofFor(coverage);
  assert.equal(validRecoveryHistoryBatch(p),true);assert.equal(recoveryHistoryBatchMatches(p,coverage),true);
  assert.equal(isOwnedHostedHistoryBatch(p),false);
  for(const change of [{authority_effect:'approve'},{historical:false},{extra:true},{revision:0},
    {thread_histories:[{thread_ref:`backend-thread:${hash('a')}`,response_digest:hash('b')},{thread_ref:`backend-thread:${hash('a')}`,response_digest:hash('b')}]}]) {
    const {batch_digest,...material}=p,next={...material,...change};
    assert.equal(validRecoveryHistoryBatch({...next,batch_digest:digestValue(next)}),false);
  }
  let calls=0;const v={...p};Object.defineProperty(v,'batch_digest',{get(){calls++;return p.batch_digest;}});
  assert.equal(validRecoveryHistoryBatch(v),false);assert.equal(calls,0);
});
test('complete coverage retains the private owner full1024-thread ceiling under the same256KiB physical cap',t=>{
  const f=fixture(t),{coverage_digest,...material}=structuredClone(f.state.capture_history_coverage({complete:true}).manifest);
  material.thread_ids=Array.from({length:1024},(_,i)=>`owned-thread-${i}`);
  const coverage={...material,coverage_digest:digestValue(material)};assert.equal(validPrivateHistoryCoverage(coverage),true);
  const proof=materializeRecoveryHistoryBatch({batch_id:hash('2'),coverage_digest:coverage.coverage_digest,
    private_record_digest:coverage.private_record_digest,connection_epoch_digest:coverage.current_connection_epoch_digest,
    gateway_core_digest:hash('3'),revision:1,accepted:[],retired:[],staged:[],
    thread_histories:coverage.thread_ids.map(t=>({thread_ref:`backend-thread:${digestValue(t)}`,response_digest:hash('4')}))});
  assert.equal(recoveryHistoryBatchMatches(proof,coverage),true);
  const oversized={...material,thread_ids:[...material.thread_ids,'one-too-many']};
  assert.equal(validPrivateHistoryCoverage({...oversized,coverage_digest:digestValue(oversized)}),false);
});
test('fixed private bridge checks actual capability/source across get and post-response check without a private write',async t=>{
  const f=fixture(t),before=readFileSync(f.path,'utf8'),methods=[];
  const rpc={inspect,request:async(method,q)=>{methods.push(method);return method===GATEWAY_RECOVERY_HISTORY_BATCH_GET?proofFor(q):checkFor(q);}};
  const owner=createHostedHistoryBatchOwner({recovery_state:f.state,rpc_client:rpc}),cap=await owner.capture();
  assert.equal(isOwnedHostedHistoryBatch(cap),true);assert.equal(cap.assert_private_current(),true);assert.equal(await cap.check_current(),true);
  assert.deepEqual(methods,[GATEWAY_RECOVERY_HISTORY_BATCH_GET,GATEWAY_RECOVERY_HISTORY_BATCH_CHECK,GATEWAY_RECOVERY_HISTORY_BATCH_CHECK]);
  assert.equal(readFileSync(f.path,'utf8'),before);owner.invalidate();assert.equal(isOwnedHostedHistoryBatch(cap),false);
  assert.throws(cap.assert_private_current,/stale/);
});
for(const boundary of ['get','check'])test(`private bridge invalidation during ${boundary} cannot publish and initial capture remains exclusive`,async t=>{
  const f=fixture(t);let release,reached;const ready=new Promise(resolve=>{reached=resolve;});
  const blocked=new Promise(resolve=>{release=resolve;});
  const rpc={inspect,request:async(method,q)=>{
    if(method===(boundary==='get'?GATEWAY_RECOVERY_HISTORY_BATCH_GET:GATEWAY_RECOVERY_HISTORY_BATCH_CHECK)){reached();await blocked;}
    return method===GATEWAY_RECOVERY_HISTORY_BATCH_GET?proofFor(q):checkFor(q);
  }};
  const owner=createHostedHistoryBatchOwner({recovery_state:f.state,rpc_client:rpc}),pending=owner.capture();void pending.catch(()=>null);
  await ready;await assert.rejects(owner.capture(),/concurrent/);owner.invalidate();
  await assert.rejects(owner.capture(),/concurrent/);release();await assert.rejects(pending,/stale/);
  const next=await owner.capture();assert.equal(isOwnedHostedHistoryBatch(next),true);
});
for(const boundary of ['get','check'])test(`private write during ${boundary} invalidates the exact locked capture`,async t=>{
  const f=fixture(t);
  const rpc={inspect,request:async(method,q)=>{
    if(method===(boundary==='get'?GATEWAY_RECOVERY_HISTORY_BATCH_GET:GATEWAY_RECOVERY_HISTORY_BATCH_CHECK))f.state.record_thread('new-private-thread');
    return method===GATEWAY_RECOVERY_HISTORY_BATCH_GET?proofFor(q):checkFor(q);
  }};
  const owner=createHostedHistoryBatchOwner({recovery_state:f.state,rpc_client:rpc});await assert.rejects(owner.capture(),/stale/);
});

test('fixed bridge reserves only its current branded batch and never writes/releases private state',async t=>{
  const f=fixture(t),before=readFileSync(f.path,'utf8');let proof,calls=0;
  const rpc={inspect,request:async(method,q)=>{
    if(method===GATEWAY_RECOVERY_HISTORY_BATCH_GET)return proof=proofFor(q);
    if(method===GATEWAY_RECOVERY_HISTORY_RESERVE){calls++;return materializeRecoveryHistoryReservation(proof,q,hash('9'));}
    return checkFor(q);
  }};
  const owner=createHostedHistoryBatchOwner({recovery_state:f.state,rpc_client:rpc}),cap=await owner.capture();
  let getters=0;const bad={qualification_id:hash('5')};Object.defineProperty(bad,'candidate_private_record_digest',{get(){getters++;return hash('6');}});
  await assert.rejects(cap.reserve(bad));assert.equal(getters,0);assert.equal(calls,0);
  const reserved=await cap.reserve({candidate_private_record_digest:hash('6'),qualification_id:hash('5')});
  assert.equal(isOwnedHostedHistoryReservation(reserved),true);assert.equal(isOwnedHostedHistoryReservation(reserved.reservation),false);
  assert.equal(reserved.assert_private_current(),true);assert.equal(await reserved.check_current(),true);
  assert.equal(readFileSync(f.path,'utf8'),before);
  await assert.rejects(cap.reserve({candidate_private_record_digest:hash('6'),qualification_id:hash('5')}),/stale/);
  await assert.rejects(owner.capture(),/held/);assert.equal(calls,1);
  owner.invalidate();assert.equal(isOwnedHostedHistoryReservation(reserved),false);
  await assert.rejects(owner.capture(),/held/);
});
for(const fault of ['lost-reply','private-write','invalidation','wrong-candidate','stale-check'])
test(`private bridge reservation uncertainty cannot publish, retry or infer release: ${fault}`,async t=>{
  const f=fixture(t);let proof,calls=0,owner;
  const rpc={inspect,request:async(method,q)=>{
    if(method===GATEWAY_RECOVERY_HISTORY_BATCH_GET)return proof=proofFor(q);
    if(method===GATEWAY_RECOVERY_HISTORY_RESERVE){
      calls++;
      await assert.rejects(owner.capture(),/concurrent/);
      if(fault==='lost-reply')throw Error('fixture durable hold reply lost');
      if(fault==='private-write')f.state.record_thread('private-changed');
      if(fault==='invalidation')owner.invalidate();
      return materializeRecoveryHistoryReservation(proof,fault==='wrong-candidate'?{...q,candidate_private_record_digest:hash('7')}:q,hash('9'));
    }
    if(calls && fault==='stale-check')throw Error('fixture check stale');
    return checkFor(q);
  }};
  owner=createHostedHistoryBatchOwner({recovery_state:f.state,rpc_client:rpc});const cap=await owner.capture();
  await assert.rejects(cap.reserve({candidate_private_record_digest:hash('6'),qualification_id:hash('5')}));
  assert.equal(isOwnedHostedHistoryBatch(cap),false);await assert.rejects(owner.capture(),/held/);
  await assert.rejects(cap.reserve({candidate_private_record_digest:hash('6'),qualification_id:hash('5')}));assert.equal(calls,1);
});
