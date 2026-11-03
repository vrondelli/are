import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,readFileSync,rmSync,renameSync,writeFileSync,chmodSync,unlinkSync,openSync,closeSync,constants,symlinkSync,linkSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {tmpdir,hostname} from 'node:os';
import {join} from 'node:path';
import {digestValue} from '../src/canonical.mjs';
import {createWindowsClientRecoveryState,verifyQualifiedHistoryRecoveryRecord,isOwnedHistoryQualificationCommit,
  isHistoryQualificationCommitOwnedBy} from '../src/windows-client-recovery-state.mjs';
import {materializeNativeAcknowledgement} from '../src/native-acknowledgement-contract.mjs';
import {GATEWAY_CONNECTED_SCHEMA} from '../src/gateway.mjs';
import {materializeRecoveryHistoryBatch,GATEWAY_RECOVERY_HISTORY_BATCH_GET,GATEWAY_RECOVERY_HISTORY_BATCH_CHECK} from '../src/recovery-history-batch.mjs';
import {GATEWAY_RECOVERY_HISTORY_RESERVE,materializeRecoveryHistoryReservation} from '../src/recovery-history-reservation.mjs';
import {createHostedHistoryBatchOwner} from '../../../src/hosted-history-batch-owner.mjs';
import {decide} from '../../../src/decision-cli.mjs';
import {validPrivateHistoryQualification,MAX_HISTORY_QUALIFICATIONS} from '../src/private-history-qualification.mjs';
import * as ownerCapabilities from '../src/hosted-history-owner-capability.mjs';
import {createPrivateHistoryCommitObserver,isPrivateHistoryCommitObserver,isPrivateHistoryCommitCapture} from '../src/private-history-commit-observer.mjs';
import {backendProcessBirthRef} from '../src/backend-process-birth.mjs';
import {GATEWAY_RECOVERY_HISTORY_CONFIRM,materializeRecoveryHistoryConfirmation,recoveryHistoryConfirmationMatches}
  from '../src/recovery-history-confirmation.mjs';
import {validPrivateHistoryWriterSuccess,verifyPrivateWriterSuccess} from '../src/private-history-writer-success.mjs';
import {GATEWAY_RECOVERY_HISTORY_FINISH,GATEWAY_RECOVERY_HISTORY_FINISH_ACK_GET,materializeHistoryFinish,
  materializeHistoryFinishAck,historyFinishAckMatches,historyFinishAckQuery} from '../src/recovery-history-finish.mjs';
import {GATEWAY_RECOVERY_HISTORY_RELEASE,GATEWAY_RECOVERY_HISTORY_RELEASE_ACK_GET,materializeHistoryRelease,
  materializeHistoryReleaseAck,historyReleaseAckQuery,historyReleaseAckMatches} from '../src/recovery-history-release.mjs';
const hash=c=>c.repeat(64),epoch=hash('1');
function fixture(t,{fault=null,observer=null,physical=false,ownerChanges={},settlement=false,emptyThread=false}={}) {
  const dir=mkdtempSync(join(tmpdir(),'are-private-qualification-')),path=join(dir,'state.json'),owners=[];
  let connected=true,proof,held=null,calls=0,state,blocked,release,clock=0,coverage,physicalCapture,confirmation,finish,finishAck,releaseReceipt,stateFixtureSuccess;
  let physicalClockOverrun=null;
  const settlementKey=settlement?randomBytes(32):null;
  const physicalObserver=physical?createPrivateHistoryCommitObserver({path,
    private_owner:{host_name:hostname(),process_id:process.pid,birth_ref:backendProcessBirthRef(process.pid),...ownerChanges},
    evaluate_source_route:s=>decide('route',s),clock:()=>{if(physicalClockOverrun!==null && --physicalClockOverrun===0){clock+=30001;physicalClockOverrun=null;}return clock;},history_settlement_key:settlementKey}):null;
  const ready=new Promise(resolve=>{blocked=resolve;}),wait=new Promise(resolve=>{release=resolve;});
  const receipt=resumed=>({schema_version:GATEWAY_CONNECTED_SCHEMA,ok:true,consumer_id:'codex:human-chat',resumed,
    continuity:{resume_token:'qualification-private-token',resume_token_digest:digestValue('qualification-private-token')}});
  const base={path,consumer_id:'codex:human-chat',acknowledgement_phase:true,connection_epoch_digest:epoch,assert_connection_current:()=>connected};
  let original=createWindowsClientRecoveryState(base);owners.push(original);original.bind_gateway(receipt(false));original.record_thread('thread-a');
  const i={schema_version:'are.codex-client-pending-turn/v3',thread_id:'thread-a',request_key:'original',text_digest:hash('a'),
    request_binding_digest:hash('b'),cwd:dir,prompt_admission:null,created_at:'2026-10-13T00:00:00Z'};
  const material={schema_version:'are.codex-model-entry-receipt/v1',source:'direct',thread_ref:`backend-thread:${digestValue('thread-a')}`,
    request_binding_digest:i.request_binding_digest,route_id:'CA2-ROUTE-IMPLEMENT',plan_context_digest:null,authority_effect:'none'};
  for(const k of ['forwarded_message_digest','objective_resolution_digest','objective_state_digest','objective_id_digest','requirement_continuity_digest',
    'route_decision_digest','context_envelope_digest','semantic_state_digest','reasoning_checkpoint_digest'])material[k]=hash('e');
  const model={...material,receipt_digest:digestValue(material)},o={kind:'turn-start-accepted',thread_ref:material.thread_ref,turn_ref:digestValue('native-a'),
    request_key_digest:digestValue(i.request_key),request_digest:i.request_binding_digest,response_digest:hash('f')};
  const ack=materializeNativeAcknowledgement({thread_id:i.thread_id,request_key:i.request_key,native_turn_id:'native-a',prompt_sha256:i.text_digest,
    request_binding_digest:i.request_binding_digest,host_observation:{...o,observation_digest:digestValue(o)},model_entry_receipt:model,connection_epoch_digest:epoch});
  original.record_turn_intent(i);original.record_native_acknowledgement(i,ack);
  original.consume_pending_prompt(i,{native_turn_id:'native-a',event_digest:hash('c'),prepared_evidence_digest:hash('d'),
    model_entry_receipt_digest:model.receipt_digest,status:'consumed'});original.settle_turn_intent(i,'native-a',i.request_binding_digest);
  if(emptyThread)original.record_thread('thread-empty');original.close();
  const rpc={close:()=>{connected=false;},inspect:()=>({closed:!connected,failure:null,transport:{connected,failed:false,closing:false}}),request:async(method,q)=>{
    calls++;
    if(method===GATEWAY_RECOVERY_HISTORY_BATCH_GET) {
      coverage=q;
      proof=materializeRecoveryHistoryBatch({batch_id:hash('2'),coverage_digest:q.coverage_digest,private_record_digest:q.private_record_digest,
        connection_epoch_digest:q.current_connection_epoch_digest,gateway_core_digest:hash('3'),revision:1,
        thread_histories:q.thread_ids.map(t=>({thread_ref:`backend-thread:${digestValue(t)}`,response_digest:hash('4')})),
        accepted:q.accepted.map(r=>({record_digest:r.record_digest,request_key:r.request_key,history_digest:hash('5'),semantic_checkpoint_digest:hash('6'),terminal_status:'completed'})),retired:[],staged:[]});
      if(fault==='during-get'){blocked();await wait;}
      return proof;
    }
    if(method===GATEWAY_RECOVERY_HISTORY_RESERVE) {
      held=materializeRecoveryHistoryReservation(proof,q,hash('9'));
      if(physicalObserver)physicalCapture=physicalObserver.capture({coverage,proof,reservation:held,
        resume_token_digest:digestValue('qualification-private-token')});
      if(fault==='lost-reserve')throw Error('fixture reply lost AFTER hold');
      if(fault==='during-reserve'){blocked();await wait;}
      return held;
    }
    if(method===GATEWAY_RECOVERY_HISTORY_BATCH_CHECK) {
      if(fault==='postcommit-check' && JSON.parse(readFileSync(path)).history_qualifications?.length)throw Error('fixture postcommit check stale');
      return {schema_version:'are.gateway-recovery-history-batch-check/v1',...q,current:true,authority_effect:'none'};
    }
    if(method===GATEWAY_RECOVERY_HISTORY_CONFIRM) {
      if(fault==='lost-confirmation')throw Error('fixture reply lost AFTER held physical confirmation');
      confirmation=materializeRecoveryHistoryConfirmation(held,physicalCapture.verify_committed());return confirmation;
    }
    if(method===GATEWAY_RECOVERY_HISTORY_FINISH) {
      physicalCapture.verify_writer_success(q,confirmation);stateFixtureSuccess=q;finish=materializeHistoryFinish(q,1);
      if(fault==='lost-finish')throw Error('offline finish reply lost');return finish;
    }
    if(method===GATEWAY_RECOVERY_HISTORY_FINISH_ACK_GET) {
      if(fault==='missing-finish-ack')throw Error('offline exact finish delivery was not acknowledged');
      assert.deepEqual(q,historyFinishAckQuery(finish));finishAck=materializeHistoryFinishAck(finish,1);return finishAck;
    }
    if(method===GATEWAY_RECOVERY_HISTORY_RELEASE) {
      physicalCapture.verify_release(q,stateFixtureSuccess,finishAck);
      releaseReceipt=materializeHistoryRelease(q,2);if(fault==='lost-release')throw Error('offline release reply lost');return releaseReceipt;
    }
    if(method===GATEWAY_RECOVERY_HISTORY_RELEASE_ACK_GET) {
      if(fault==='missing-release-ack')throw Error('offline release response not acknowledged');
      assert.deepEqual(q,historyReleaseAckQuery(releaseReceipt));return materializeHistoryReleaseAck(releaseReceipt,2);
    }
    throw Error('unexpected fixture RPC');
  }};
  const options={...base,retirement_phase:true,require_admission_rendezvous:true,read_turn_rejection:async()=>{throw Error('not requested');},
    origin_association_phase:true,read_completed_objective:async()=>{throw Error('not requested');},evaluate_source_route:s=>decide('route',s),
    history_qualification_phase:true,history_settlement_key:settlementKey,
    create_history_owner:own=>createHostedHistoryBatchOwner({recovery_state:own,rpc_client:rpc}),
    persistence_observer:observer,admission_clock:()=>clock};
  state=createWindowsClientRecoveryState(options);owners.push(state);state.bind_gateway(receipt(true));
  t.after(()=>{physicalObserver?.close();for(const o of owners)o.close();rmSync(dir,{recursive:true,force:true});});
  return {dir,path,options,rpc,physicalObserver,settlementKey,get confirmation(){return confirmation;},get finish(){return finish;},
    get physicalCapture(){return physicalCapture;},get proof(){return proof;},get coverage(){return coverage;},get state(){return state;},ready,release,
    advance:value=>{clock=value;},overrunPhysical:()=>{physicalClockOverrun=2;},lose:()=>{connected=false;},get held(){return held;},get calls(){return calls;},
    reopen:()=>{state.close();connected=true;state=createWindowsClientRecoveryState(options);owners.push(state);state.bind_gateway(receipt(true));return state;}};
}
test('explicit v12 migration retains original history and old defaults require selection',t=>{
  const f=fixture(t),root=JSON.parse(readFileSync(f.path));assert.equal(root.schema_version,'are.codex-windows-client-recovery/v12');
  assert.equal(root.accepted_turns.length,1);assert.equal(root.accepted_turns[0].schema_version,'are.codex-client-accepted-turn/v5');
  assert.deepEqual(root.history_qualifications,[]);assert.equal(verifyQualifiedHistoryRecoveryRecord(root),true);
  assert.throws(()=>f.state.assert_native_connection(),/held/);
  f.state.close();const {history_qualification_phase,create_history_owner,...old}=f.options;
  assert.throws(()=>createWindowsClientRecoveryState(old),/selection-required/);
});
test('actual existing private CAS commits a historical witness while ALL restored/in-flight admission remains held',async t=>{
  const f=fixture(t),old=JSON.parse(readFileSync(f.path)),cap=await f.state.qualify_history();
  const root=JSON.parse(readFileSync(f.path));assert.equal(verifyQualifiedHistoryRecoveryRecord(root),true);
  assert.equal(root.history_qualifications.length,1);assert.equal(validPrivateHistoryQualification(root.history_qualifications[0]),true);
  assert.equal(isOwnedHistoryQualificationCommit(cap),true);assert.equal(isHistoryQualificationCommitOwnedBy(cap,f.state),true);
  assert.equal(isOwnedHistoryQualificationCommit({...cap}),false);assert.equal(cap.assert_current(),true);
  assert.equal(cap.reservation.candidate_private_record_digest,root.record_digest);assert.equal(cap.qualification.original_private_record_digest,old.record_digest);
  for(const key of ['accepted_turns','retired_turns','continuation_handoffs','source_origins','pending_turn','pending_acknowledgement','pending_steer','thread_ids'])
    assert.deepEqual(root[key],old[key],key);
  assert.throws(()=>f.state.assert_native_connection(),/held/);assert.equal(f.state.native_turn_held('thread-a','native-a'),true);
  await assert.rejects(f.state.qualify_history(),/unavailable/);
  const before=readFileSync(f.path,'utf8');assert.throws(()=>f.state.record_thread('another'),/held/);
  assert.equal(readFileSync(f.path,'utf8'),before);assert.equal(isOwnedHistoryQualificationCommit(cap),false);
  f.reopen();assert.equal(f.state.acknowledgement_mode().restored_history_held,true);
  assert.throws(()=>f.state.assert_native_connection(),/held/);
});
for(const fault of ['lost-reserve','postcommit-check'])test(`private qualification uncertainty stays held and retains only actual committed evidence: ${fault}`,async t=>{
  const f=fixture(t,{fault}),before=JSON.parse(readFileSync(f.path));await assert.rejects(f.state.qualify_history());
  const root=JSON.parse(readFileSync(f.path));assert.equal(Boolean(f.held),true);
  assert.equal(root.history_qualifications.length,fault==='postcommit-check'?1:0);
  assert.deepEqual(root.accepted_turns,before.accepted_turns);assert.throws(()=>f.state.assert_native_connection(),/held/);
  await assert.rejects(f.state.qualify_history(),/unavailable/);
});
for(const boundary of ['during-get','during-reserve'])test(`qualification is exclusive and ordinary private writes cannot race ${boundary}`,async t=>{
  const f=fixture(t,{fault:boundary}),before=readFileSync(f.path,'utf8'),pending=f.state.qualify_history();void pending.catch(()=>null);
  await f.ready;await assert.rejects(f.state.qualify_history(),/unavailable/);
  assert.throws(()=>f.state.record_thread('race'),/held/);f.release();await assert.rejects(pending);
  assert.equal(readFileSync(f.path,'utf8'),before);assert.throws(()=>f.state.assert_native_connection(),/held/);
});
for(const phase of ['before-commit','after-rename','after-commit'])test(`phase-aware existing writer failure retains historical evidence without false success: ${phase}`,async t=>{
  let selected=false;const f=fixture(t,{observer:p=>{if(selected && p===phase)throw Error('fixture writer phase failed');}});
  selected=true;await assert.rejects(f.state.qualify_history());const root=JSON.parse(readFileSync(f.path));
  assert.equal(root.history_qualifications.length,phase==='before-commit'?0:1);assert.equal(verifyQualifiedHistoryRecoveryRecord(root),true);
  assert.throws(()=>f.state.assert_native_connection(),/held/);f.reopen();assert.throws(()=>f.state.assert_native_connection(),/held/);
});
test('phase-aware guard refuses an identical replacement inode AFTER rename rather than trusting its checksum',async t=>{
  let selected=false,f;f=fixture(t,{observer:p=>{if(selected && p==='after-rename'){
    const bytes=readFileSync(f.path);renameSync(f.path,join(f.dir,'original-committed.json'));writeFileSync(f.path,bytes,{mode:0o600});
  }}});selected=true;await assert.rejects(f.state.qualify_history(),/owner-drift/);
  const root=JSON.parse(readFileSync(f.path));assert.equal(root.history_qualifications.length,1);assert.throws(()=>f.state.assert_native_connection(),/held/);
});
test('qualification witness validators reject getters/resealed admission changes and detached history anchors',async t=>{
  const f=fixture(t);await f.state.qualify_history();const root=JSON.parse(readFileSync(f.path)),v=root.history_qualifications[0];
  let getters=0;const bad={...v};Object.defineProperty(bad,'qualification_id',{get(){getters++;return v.qualification_id;}});
  assert.equal(validPrivateHistoryQualification(bad),false);assert.equal(getters,0);
  for(const changes of [{admission:'released'},{authority_effect:'approve'},{historical:false},{extra:true},{previous_qualification_digest:hash('a')}]) {
    const {qualification_digest,...old}=v,m={...old,...changes},changed={...root,history_qualifications:[{...m,qualification_digest:digestValue(m)}]};
    const {record_digest,...material}=changed;assert.equal(verifyQualifiedHistoryRecoveryRecord({...material,record_digest:digestValue(material)}),false);
  }
  const {record_digest,...without}=root;without.accepted_turns=[];without.last_turn_result=null;
  assert.equal(verifyQualifiedHistoryRecoveryRecord({...without,record_digest:digestValue(without)}),false);
});
test('a factory with real state/capture cannot register fabricated batch evidence or bypass the real bridge constructor',async t=>{
  const f=fixture(t);let called=0;
  assert.equal(ownerCapabilities.registerHostedHistoryBatch,undefined);assert.equal(ownerCapabilities.registerHostedHistoryReservation,undefined);
  f.options.create_history_owner=own=>{
    assert.equal(own,f.state);const capture=own.capture_history_coverage({complete:true});assert.equal(capture.assert_current(),true);
    return {capture:async()=>{called++;return {coverage:capture.manifest,proof:{uploaded:'not owned'},reserve:async()=>({check_commit_current:async()=>true})};}};
  };
  f.reopen();const before=readFileSync(f.path,'utf8');await assert.rejects(f.state.qualify_history(),/owner-mismatch/);
  assert.equal(called,0);assert.equal(f.held,null);assert.equal(readFileSync(f.path,'utf8'),before);
});
test('a genuine bridge and capabilities from another actual private owner cannot qualify this writer',async t=>{
  const f=fixture(t),other=fixture(t);
  f.options.create_history_owner=()=>createHostedHistoryBatchOwner({recovery_state:other.state,rpc_client:other.rpc});
  f.reopen();const before=readFileSync(f.path,'utf8');await assert.rejects(f.state.qualify_history(),/owner-mismatch/);
  assert.equal(f.held,null);assert.equal(other.held,null);assert.equal(readFileSync(f.path,'utf8'),before);
});
for(const phase of ['before-commit','after-directory-fsync'])
test(`absolute monotonic qualification deadline catches synchronous work before timer callback: ${phase}`,async t=>{
  let selected=false,f;f=fixture(t,{observer:p=>{if(selected && p===phase)f.advance(30001);}});
  selected=true;await assert.rejects(f.state.qualify_history(),/timeout/);
  const root=JSON.parse(readFileSync(f.path));assert.equal(root.history_qualifications.length,phase==='before-commit'?0:1);
  assert.throws(()=>f.state.assert_native_connection(),/held/);assert.equal(f.state.acknowledgement_mode().history_qualification_faulted,true);
});
test('qualification history is immutable, bounded and never silently dropped or replaced at capacity',async t=>{
  const f=fixture(t);await f.state.qualify_history();const root=JSON.parse(readFileSync(f.path)),seed=root.history_qualifications[0];
  let previous=null;
  root.history_qualifications=Array.from({length:MAX_HISTORY_QUALIFICATIONS},(_,i)=>{
    const {qualification_digest,...old}=seed,material={...old,qualification_id:digestValue(`offline-history-${i}`),previous_qualification_digest:previous};
    const row={...material,qualification_digest:digestValue(material)};previous=row.qualification_digest;return row;
  });
  const {record_digest,...material}=root,seeded={...material,record_digest:digestValue(material)};
  assert.equal(verifyQualifiedHistoryRecoveryRecord(seeded),true);f.state.close();
  // Bounded synthetic history fixture only; actual writer must retain all rows.
  writeFileSync(f.path,JSON.stringify(seeded)+'\n',{mode:0o600});f.reopen();const before=readFileSync(f.path,'utf8'),oldHold=f.held;
  await assert.rejects(f.state.qualify_history(),/unverified/);
  assert.deepEqual(f.held,oldHold,'capacity refuses BEFORE any new gateway reservation');assert.equal(readFileSync(f.path,'utf8'),before);
  assert.equal(JSON.parse(before).history_qualifications.length,MAX_HISTORY_QUALIFICATIONS);
});
test('complete qualification refuses a candidate beyond unchanged256KiB root cap before gateway reservation',async t=>{
  const f=fixture(t),root=JSON.parse(readFileSync(f.path));
  root.thread_ids=[...root.thread_ids,...Array.from({length:1023},(_,i)=>'x'.repeat(210)+String(i).padStart(5,'0'))];
  const {record_digest,...material}=root,large={...material,record_digest:digestValue(material)};
  const bytes=JSON.stringify(large)+'\n';assert.ok(Buffer.byteLength(bytes)<262144);assert.equal(verifyQualifiedHistoryRecoveryRecord(large),true);
  f.state.close();writeFileSync(f.path,bytes,{mode:0o600});f.reopen();const before=readFileSync(f.path,'utf8');
  await assert.rejects(f.state.qualify_history(),/byte-limit/);assert.equal(f.held,null);
  assert.equal(readFileSync(f.path,'utf8'),before);assert.equal(f.state.thread_ids().length,1024);
});
// Actual physical private writer/lock/phase fences, fixed offline RPC seam only.
test('physical observer verifies actual old/new root, managed process birth and private writer FD; confirmation remains held',async t=>{
  const f=fixture(t,{physical:true}),committed=await f.state.qualify_history();
  assert.equal(isPrivateHistoryCommitObserver(f.physicalObserver),true);
  assert.equal(isPrivateHistoryCommitObserver({...f.physicalObserver}),false);
  assert.equal(isPrivateHistoryCommitCapture(f.physicalCapture),true);
  assert.equal(isPrivateHistoryCommitCapture({...f.physicalCapture}),false);
  assert.throws(()=>f.physicalObserver.capture({}),/busy/);
  const confirmation=await committed.confirm_physical();assert.equal(recoveryHistoryConfirmationMatches(confirmation,committed.reservation),true);
  assert.equal(confirmation.qualification_digest,committed.qualification.qualification_digest);assert.equal(confirmation.admission,'held');
  assert.equal(f.physicalCapture.assert_committed(),true);assert.equal(committed.assert_current(),true);
  assert.throws(()=>f.state.assert_native_connection(),/held/);
  assert.equal(f.state.acknowledgement_mode().history_qualification_in_flight,true);
  const before=readFileSync(f.path,'utf8');f.physicalObserver.close();assert.equal(isPrivateHistoryCommitCapture(f.physicalCapture),false);
  assert.equal(readFileSync(f.path,'utf8'),before);
});
for(const drift of ['identical-root','identical-lock','root-symlink','root-hardlink','root-mode','parent-mode','owner-exited','deadline'])
test(`physical confirmation refuses ${drift} and cannot reopen private admission`,async t=>{
  const f=fixture(t,{physical:true}),committed=await f.state.qualify_history(),lock=f.path+'.writer.lock';
  if(drift==='identical-root')f.physicalCapture.verify_committed(); // Pin the observed new inode before replacement.
  if(drift==='identical-root' || drift==='identical-lock'){
    const target=drift==='identical-root'?f.path:lock,bytes=readFileSync(target);renameSync(target,target+'.old');writeFileSync(target,bytes,{mode:0o600});
  }else if(drift==='root-symlink') {renameSync(f.path,f.path+'.old');symlinkSync(f.path+'.old',f.path);}
  else if(drift==='root-hardlink')linkSync(f.path,f.path+'.linked');
  else if(drift==='root-mode')chmodSync(f.path,0o644);
  else if(drift==='parent-mode')chmodSync(f.dir,0o755);
  else if(drift==='owner-exited')f.state.close();
  else f.advance(30001);
  assert.throws(()=>f.physicalCapture.verify_committed());assert.equal(isPrivateHistoryCommitCapture(f.physicalCapture),false);
  await assert.rejects(committed.confirm_physical());assert.equal(f.state.acknowledgement_mode().history_qualification_in_flight,true);
});
test('incorrect pinned private process birth refuses before actual CAS',async t=>{
  const f=fixture(t,{physical:true,ownerChanges:{birth_ref:hash('f')}}),before=readFileSync(f.path,'utf8');
  await assert.rejects(f.state.qualify_history(),/process-unverified/);assert.equal(readFileSync(f.path,'utf8'),before);
  assert.throws(()=>f.state.assert_native_connection(),/held/);
});
test('first physical observation alone cannot prove successful CAS; copied candidate bytes remain only HELD evidence',async t=>{
  const f=fixture(t,{physical:true}),committed=await f.state.qualify_history(),bytes=readFileSync(f.path);
  renameSync(f.path,f.path+'.writer-committed');writeFileSync(f.path,bytes,{mode:0o600});
  const observation=f.physicalCapture.verify_committed();assert.equal(observation.qualification_digest,committed.qualification.qualification_digest);
  const held=materializeRecoveryHistoryConfirmation(committed.reservation,observation);assert.equal(held.admission,'held');
  assert.throws(()=>committed.assert_current(),/owner-drift/);await assert.rejects(committed.confirm_physical());
  assert.throws(()=>f.state.assert_native_connection(),/held/);
});
test('lock reader alone cannot impersonate the original private writer descriptor',async t=>{
  const f=fixture(t,{physical:true,fault:'during-reserve'}),pending=f.state.qualify_history();void pending.catch(()=>null);await f.ready;
  const old=readFileSync(f.path),lockBytes=readFileSync(f.path+'.writer.lock');f.physicalObserver.close();f.state.close();
  writeFileSync(f.path+'.writer.lock',lockBytes,{mode:0o600});const reader=openSync(f.path+'.writer.lock',constants.O_RDONLY);
  const second=createPrivateHistoryCommitObserver({path:f.path,private_owner:{host_name:hostname(),process_id:process.pid,
    birth_ref:backendProcessBirthRef(process.pid)},evaluate_source_route:s=>decide('route',s)});
  try {assert.throws(()=>second.capture({coverage:f.coverage,proof:f.proof,reservation:f.held,
    resume_token_digest:digestValue('qualification-private-token')}),/writer-unverified/);assert.equal(readFileSync(f.path).equals(old),true);}
  finally{closeSync(reader);unlinkSync(f.path+'.writer.lock');}
  second.close();f.release();await assert.rejects(pending);
});
test('a second writable descriptor is not treated as exclusive private writer ownership',async t=>{
  const f=fixture(t,{physical:true}),writer=openSync(f.path+'.writer.lock',constants.O_WRONLY);
  try {await assert.rejects(f.state.qualify_history(),/writer-unverified/);}
  finally{closeSync(writer);}
  assert.throws(()=>f.state.assert_native_connection(),/held/);
});
test('lost physical confirmation reply and synchronous expired confirmation keep the actual committed root held',async t=>{
  const f=fixture(t,{physical:true,fault:'lost-confirmation'}),committed=await f.state.qualify_history(),before=readFileSync(f.path,'utf8');
  await assert.rejects(committed.confirm_physical());assert.equal(readFileSync(f.path,'utf8'),before);
  assert.throws(()=>f.state.assert_native_connection(),/held/);await assert.rejects(committed.confirm_physical());
});
test('physical observer construction refuses wire-like owners, alternate OS assumptions and arbitrary fields',()=>{
  const config={path:'/tmp/not-opened.json',private_owner:{host_name:hostname(),process_id:process.pid,birth_ref:backendProcessBirthRef(process.pid)},
    evaluate_source_route:()=>null};
  for(const value of [{...config,path:'relative.json'},{...config,private_owner:{...config.private_owner,extra:true}},
    {...config,private_owner:{...config.private_owner,birth_ref:null}},{...config,evaluate_source_route:null}])
    assert.throws(()=>createPrivateHistoryCommitObserver(value),/config-invalid/);
});
// These fixtures do NOT qualify installed native or actual gateway history.
test('restored-history inspection never manufactures a fault cause, while actual qualification stays exclusively held',async t=>{
  const f=fixture(t);assert.deepEqual(f.state.acknowledgement_mode().hold_causes,['restored-accepted-history']);
  for(let i=0;i<3;i++)assert.throws(()=>f.state.assert_native_connection(),/held/);
  assert.deepEqual(f.state.acknowledgement_mode().hold_causes,['restored-accepted-history']);
  await f.state.qualify_history();assert.deepEqual(f.state.acknowledgement_mode().hold_causes,['qualification-in-flight','restored-accepted-history']);
});
test('actual CAS+confirmation mint one constructor-key authenticated writer success, never a key in private or wire evidence',async t=>{
  const f=fixture(t,{physical:true,settlement:true}),committed=await f.state.qualify_history();
  await committed.confirm_physical();const success=committed.prepare_writer_success();assert.equal(validPrivateHistoryWriterSuccess(success),true);
  assert.equal(committed.prepare_writer_success(),success);assert.equal(f.physicalCapture.verify_writer_success(success,f.confirmation),true);
  assert.equal(verifyPrivateWriterSuccess(success,f.settlementKey,f.confirmation,success.private_process_digest),true);
  assert.equal(JSON.stringify(success).includes(f.settlementKey.toString('hex')),false);
  assert.equal(readFileSync(f.path,'utf8').includes(f.settlementKey.toString('hex')),false);
  const ack=await committed.finish_acknowledged();assert.equal(historyFinishAckMatches(ack,f.finish),true);
  assert.equal(ack.admission,'held');assert.throws(()=>f.state.assert_native_connection(),/held/);
  assert.deepEqual(f.state.acknowledgement_mode().hold_causes,['qualification-in-flight','restored-accepted-history']);
});
for(const fault of ['lost-finish','missing-finish-ack'])test(`authenticated finish ${fault} preserves all fault/restored/in-flight causes and never retries`,async t=>{
  const f=fixture(t,{physical:true,settlement:true,fault}),committed=await f.state.qualify_history();await committed.confirm_physical();
  const before=readFileSync(f.path,'utf8');await assert.rejects(committed.finish_acknowledged());
  assert.equal(readFileSync(f.path,'utf8'),before);assert.ok(f.state.acknowledgement_mode().hold_causes.includes('history-qualification-failed'));
  await assert.rejects(committed.finish_acknowledged());assert.throws(()=>f.state.assert_native_connection(),/held/);
});
for(const changed of ['writer_authentication','private_process_digest','confirmation_digest','finish_id'])
test(`physical owner refuses forged writer-success ${changed} rather than trusting a successful-CAS label`,async t=>{
  const f=fixture(t,{physical:true,settlement:true}),committed=await f.state.qualify_history();await committed.confirm_physical();
  const success=committed.prepare_writer_success(),bad={...success,[changed]:hash('f')};
  assert.equal(validPrivateHistoryWriterSuccess(bad),true);assert.equal(verifyPrivateWriterSuccess(bad,f.settlementKey,f.confirmation,success.private_process_digest),false);
  assert.throws(()=>f.physicalCapture.verify_writer_success(bad,f.confirmation),/unverified/);assert.throws(()=>f.state.assert_native_connection(),/held/);
});
test('writer-success is explicitly key-selected and cannot be minted from a late/failed CAS or default phase',async t=>{
  const f=fixture(t,{physical:true}),committed=await f.state.qualify_history();await committed.confirm_physical();
  assert.throws(()=>committed.prepare_writer_success(),/unavailable/);
  assert.throws(()=>createWindowsClientRecoveryState({...f.options,path:join(f.dir,'unopened.json'),history_settlement_key:Buffer.alloc(31)}),/selection-invalid/);
});
test('actual verified release clears only restored causes/in-flight; historical native ACK remains held and future messages need owner proof',async t=>{
  const f=fixture(t,{physical:true,settlement:true}),committed=await f.state.qualify_history();await committed.confirm_physical();await committed.finish_acknowledged();
  const before=readFileSync(f.path,'utf8'),ack=await committed.release_recovery();assert.equal(ack.admission,'released');
  assert.equal(f.state.assert_native_connection(),true);assert.deepEqual(f.state.acknowledgement_mode().hold_causes,[]);
  assert.equal(f.state.acknowledgement_mode().recovery_released,true);assert.equal(isOwnedHistoryQualificationCommit(committed),false);
  assert.equal(f.state.native_turn_held('thread-a','native-a'),true,'historical ACK never becomes live eligibility');
  assert.equal(readFileSync(f.path,'utf8'),before,'release does not reset/rewrite private historical rows');
  f.advance(60000);f.state.record_thread('new-owned-thread');const message={jsonrpc:'2.0',id:'post-release',method:'thread/read',params:{threadId:'thread-a'}};
  const proof=f.state.sign_recovered_request(message),admission=f.physicalCapture.capture_live_admission(proof,message,null,ack);
  assert.equal(admission.assert_current(),true);admission.close();assert.throws(admission.assert_current,/stale/);
  f.reopen();assert.equal(f.state.acknowledgement_mode().restored_history_held,true);assert.throws(()=>f.state.assert_native_connection(),/held/);
});
for(const fault of ['lost-release','missing-release-ack'])test(`release ${fault} retains actual private restored/fault causes and closes owner RPC`,async t=>{
  const f=fixture(t,{physical:true,settlement:true,fault}),committed=await f.state.qualify_history();await committed.confirm_physical();await committed.finish_acknowledged();
  const before=readFileSync(f.path,'utf8');await assert.rejects(committed.release_recovery());assert.equal(f.rpc.inspect().closed,true);
  assert.equal(readFileSync(f.path,'utf8'),before);assert.ok(f.state.acknowledgement_mode().hold_causes.includes('restored-accepted-history'));
  assert.ok(f.state.acknowledgement_mode().hold_causes.includes('history-qualification-failed'));await assert.rejects(committed.release_recovery());
});
test('release cannot sign away an intervening private clock/fault cause or mint new admission while qualification is held',async t=>{
  const f=fixture(t,{physical:true,settlement:true}),committed=await f.state.qualify_history();await committed.confirm_physical();await committed.finish_acknowledged();
  const before=readFileSync(f.path,'utf8');f.advance(-1);await assert.rejects(committed.release_recovery(),/clock-invalid/);
  assert.equal(readFileSync(f.path,'utf8'),before);assert.ok(f.state.acknowledgement_mode().hold_causes.includes('clock-invalid'));
  assert.throws(()=>f.state.sign_recovered_request({jsonrpc:'2.0',id:'bad',method:'turn/start',params:{threadId:'thread-a'}}));
});
for(const fault of ['root-replacement','root-revision','request-revision','deadline','owner-close'])
test(`owned live admission capture rejects ${fault} across asynchronous work`,async t=>{
  const f=fixture(t,{physical:true,settlement:true}),commit=await f.state.qualify_history();
  await commit.confirm_physical();await commit.finish_acknowledged();const ack=await commit.release_recovery();
  const message={jsonrpc:'2.0',id:'live',method:'thread/read',params:{threadId:'thread-a'}};
  const proof=f.state.sign_recovered_request(message),cap=f.physicalCapture.capture_live_admission(proof,message,null,ack);
  assert.equal(cap.assert_current(),true);
  if(fault==='root-replacement'){writeFileSync(f.path+'.copy',readFileSync(f.path),{mode:0o600});renameSync(f.path+'.copy',f.path);}
  if(fault==='root-revision')f.state.record_thread('new-thread');
  if(fault==='request-revision')message.params.threadId='changed';
  if(fault==='deadline')f.advance(30000);
  if(fault==='owner-close')f.state.close();
  assert.throws(cap.assert_current);cap.close();
});
test('actual recovered private signer allows only exact owned empty Resume, not a general lifecycle opening',async t=>{
  const f=fixture(t,{physical:true,settlement:true,emptyThread:true}),commit=await f.state.qualify_history();
  await commit.confirm_physical();await commit.finish_acknowledged();await commit.release_recovery();
  const proof=f.state.sign_recovered_request({jsonrpc:'2.0',id:'empty-resume',method:'thread/resume',
    params:{threadId:'thread-empty',approvalPolicy:'on-request',sandbox:'read-only'}},'empty-resume-key');
  assert.match(proof.owner_authentication,/^[a-f0-9]{64}$/);
  assert.equal(f.state.native_turn_held('thread-a','native-a'),true);
});
test('actual recovered signer vouches for closed owned terminal intake, never terminal completion or model permission',async t=>{
  const f=fixture(t,{physical:true,settlement:true}),commit=await f.state.qualify_history();
  await commit.confirm_physical();await commit.finish_acknowledged();await commit.release_recovery();
  const proof=f.state.sign_recovered_request({jsonrpc:'2.0',id:'terminal-resume',method:'thread/resume',
    params:{threadId:'thread-a',approvalPolicy:'on-request',sandbox:'read-only',excludeTurns:true}},'terminal-resume-key');
  assert.match(proof.owner_authentication,/^[a-f0-9]{64}$/);
  assert.equal(f.state.native_turn_held('thread-a','native-a'),true,'old native ACK is not live turn authority');
});
for(const params of [{threadId:'thread-a',approvalPolicy:'on-request',sandbox:'read-only'},
  {threadId:'foreign',approvalPolicy:'on-request',sandbox:'read-only'},
  {threadId:'thread-empty',approvalPolicy:'on-request',sandbox:'workspace-write'},
  {threadId:'thread-empty',approvalPolicy:'on-request',sandbox:'read-only',extra:true}])
test('actual recovered signer refuses unsafe/nonempty/foreign Resume '+JSON.stringify(params),async t=>{
  const f=fixture(t,{physical:true,settlement:true,emptyThread:true}),commit=await f.state.qualify_history();
  await commit.confirm_physical();await commit.finish_acknowledged();await commit.release_recovery();
  assert.throws(()=>f.state.sign_recovered_request({jsonrpc:'2.0',id:'bad-resume',method:'thread/resume',params},'key'),/method-unqualified/);
  assert.equal(f.rpc.inspect().closed,true);
});
for(const method of ['turn/interrupt','cyberalchemy/hostedEffect/assess'])
test(`recovered owner cannot authorize ${method} against an original historical turn ID`,async t=>{
  const f=fixture(t,{physical:true,settlement:true}),commit=await f.state.qualify_history();
  await commit.confirm_physical();await commit.finish_acknowledged();await commit.release_recovery();
  assert.throws(()=>f.state.sign_recovered_request({jsonrpc:'2.0',id:'historical',method,
    params:{threadId:'thread-a',turnId:'native-a'}}),/historical-turn-held/);
  assert.equal(f.rpc.inspect().closed,true);
});
test('live request deadline includes initial physical verification, not only subsequent capture assertions',async t=>{
  const f=fixture(t,{physical:true,settlement:true}),commit=await f.state.qualify_history();
  await commit.confirm_physical();await commit.finish_acknowledged();const ack=await commit.release_recovery();
  const message={jsonrpc:'2.0',id:'live-overrun',method:'thread/read',params:{threadId:'thread-a'}},proof=f.state.sign_recovered_request(message);
  f.overrunPhysical();assert.throws(()=>f.physicalCapture.capture_live_admission(proof,message,null,ack),/deadline/);
});
