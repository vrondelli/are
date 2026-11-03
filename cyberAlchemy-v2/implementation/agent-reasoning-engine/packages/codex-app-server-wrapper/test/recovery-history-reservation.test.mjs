import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {digestValue} from '../src/canonical.mjs';
import {createFileGatewaySessionStore,createMemoryGatewaySessionStore,isOpenDurableHistoryJournal} from '../src/gateway-session-store.mjs';
import {materializeRecoveryHistoryBatch} from '../src/recovery-history-batch.mjs';
import {materializeRecoveryHistoryReservation,recoveryHistoryReservationQuery,
  validRecoveryHistoryReservation,validRecoveryHistoryReservationQuery,recoveryHistoryReservationMatches}
  from '../src/recovery-history-reservation.mjs';
const hash=c=>c.repeat(64),consumer='codex:human-chat';
import {materializeRecoveryHistoryConfirmation,validRecoveryHistoryConfirmation,recoveryHistoryConfirmationMatches,
  validRecoveryHistoryConfirmationQuery,recoveryHistoryConfirmationQuery} from '../src/recovery-history-confirmation.mjs';
import {materializeHistoryFinish,materializeHistoryFinishAck,historyFinishMatches,historyFinishAckMatches,
  validHistoryFinishReceipt,validHistoryFinishAck} from '../src/recovery-history-finish.mjs';
import {PRIVATE_HISTORY_WRITER_SUCCESS_SCHEMA} from '../src/private-history-writer-success.mjs';
import {HISTORY_RELEASE_REQUEST_SCHEMA,validHistoryReleaseRequest,materializeHistoryRelease,materializeHistoryReleaseAck,
  historyReleaseAckMatches,validHistoryReleaseReceipt,validHistoryReleaseAck} from '../src/recovery-history-release.mjs';
function material() {
  // Pure wire/store seam only; not an actual owned/native qualification batch.
  const proof=materializeRecoveryHistoryBatch({batch_id:hash('1'),coverage_digest:hash('2'),private_record_digest:hash('3'),
    connection_epoch_digest:hash('4'),gateway_core_digest:hash('5'),revision:1,thread_histories:[],accepted:[],retired:[],staged:[]});
  const query=recoveryHistoryReservationQuery(proof,{candidate_private_record_digest:hash('6'),qualification_id:hash('7')});
  return {proof,query,hold:materializeRecoveryHistoryReservation(proof,query,hash('8'))};
}
function start(store) {
  const append=(event_kind,content)=>store.append({event_kind,consumer_id:consumer,content});
  assert.equal(append('session-started',{lane:'interaction-bound',backend_adapter_id:'codex-app-server/v1',resume_token_digest:hash('9')}).ok,true);
  assert.equal(append('dispatch-intent',{request_key:'original',method:'turn/start',binding_digest:hash('a')}).ok,true);
  assert.equal(append('dispatch-outcome',{request_key:'original',response:{result:{}},response_digest:hash('b')}).ok,true);
  return append;
}
function finishMaterial() {
  const {hold}=material(),confirmation=materializeRecoveryHistoryConfirmation(hold,{private_owner_digest:hash('a'),
    private_commit_identity_digest:hash('b'),qualification_digest:hash('c')}),success={schema_version:PRIVATE_HISTORY_WRITER_SUCCESS_SCHEMA,
    finish_id:hash('d'),...Object.fromEntries(['reservation_id','reservation_digest','qualification_id','qualification_digest','private_record_digest',
      'confirmation_digest','connection_epoch_digest','private_commit_identity_digest','batch_digest'].map(k=>[k,confirmation[k]])),
    private_process_digest:hash('e'),successful_private_cas:true,historical:true,admission:'held',authority_effect:'none',writer_authentication:hash('f')};
  // Pure store integrity seam, NOT authenticated writer success.
  const finish=materializeHistoryFinish(success,1),ack=materializeHistoryFinishAck(finish,1);return {hold,confirmation,success,finish,ack};
}
function releaseMaterial() {
  const f=finishMaterial(),request={schema_version:HISTORY_RELEASE_REQUEST_SCHEMA,release_id:hash('1'),
    ...Object.fromEntries(['finish_id','reservation_digest','confirmation_digest','qualification_id','qualification_digest','private_record_digest',
      'private_commit_identity_digest','private_process_digest','batch_digest','connection_epoch_digest'].map(k=>[k,f.success[k]])),
    writer_success_digest:digestValue(f.success),finish_receipt_digest:f.finish.finish_receipt_digest,finish_acknowledgement_digest:f.ack.acknowledgement_digest,
    release_causes:['qualification-in-flight','restored-accepted-history'],historical:true,admission:'release-pending',authority_effect:'none',release_authentication:hash('2')};
  const release=materializeHistoryRelease(request,2),ack=materializeHistoryReleaseAck(release,2);return {...f,request,release,releaseAck:ack};
}
test('release schemas admit ONLY exact recovered causes; integrity seals cannot approve another owner or clear faults',()=>{
  const {request,release,releaseAck}=releaseMaterial();assert.equal(validHistoryReleaseRequest(request),true);assert.equal(historyReleaseAckMatches(releaseAck,release),true);
  for(const release_causes of [['qualification-in-flight','clock-invalid'],['qualification-in-flight'],
    ['qualification-in-flight','restored-accepted-history','restored-accepted-history'],['restored-accepted-history','qualification-in-flight']])
    assert.equal(validHistoryReleaseRequest({...request,release_causes}),false);
  for(const [row,digest,validator] of [[release,'release_digest',validHistoryReleaseReceipt],[releaseAck,'acknowledgement_digest',validHistoryReleaseAck]]) {
    const m={...row,authority_effect:'approve'};delete m[digest];assert.equal(validator({...m,[digest]:digestValue(m)}),false);
  }
});
test('same journal releases its live phase ONLY after exact release response ACK, preserving the immutable restart fence',t=>{
  const dir=mkdtempSync(join(tmpdir(),'are-release-journal-')),path=join(dir,'journal.jsonl'),f=releaseMaterial();
  let store=createFileGatewaySessionStore({path});t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});const append=start(store);
  for(const [kind,content] of [['recovery-history-reserved',{reservation:f.hold}],['recovery-history-confirmed',{confirmation:f.confirmation}],
    ['recovery-history-finish',{finish:f.finish,writer_success:f.success}],['delivery-enqueued',{delivery:{sequence:1,message:{jsonrpc:'2.0',id:'finish',result:f.finish}}}],
    ['delivery-acknowledged',{through_sequence:1}],['recovery-history-finish-acknowledged',{acknowledgement:f.ack}],
    ['recovery-history-release',{release:f.release,request:f.request}]])assert.equal(append(kind,content).ok,true,kind);
  assert.equal(append('recovery-history-release-acknowledged',{acknowledgement:f.releaseAck}).ok,false);
  assert.equal(append('dispatch-intent',{request_key:'premature',method:'thread/read',binding_digest:hash('3')}).ok,false);
  assert.equal(append('delivery-enqueued',{delivery:{sequence:2,message:{jsonrpc:'2.0',id:'wrong',result:f.finish}}}).ok,false);
  assert.equal(append('delivery-enqueued',{delivery:{sequence:2,message:{jsonrpc:'2.0',id:'release',result:f.release}}}).ok,true);
  assert.equal(append('delivery-acknowledged',{through_sequence:2}).ok,true);
  assert.equal(append('recovery-history-release-acknowledged',{acknowledgement:f.releaseAck}).ok,true);
  const before=store.getSession(consumer),{recovery_history_release_acknowledgement,...without}=before;
  assert.equal(append('session-checkpoint',{session:without}).ok,false);assert.equal(append('recovery-history-release',{release:f.release,request:f.request}).ok,false);
  assert.equal(append('dispatch-intent',{request_key:'next',method:'thread/read',binding_digest:hash('3')}).ok,true);
  assert.equal(store.compact().ok,true);store.close();store=createFileGatewaySessionStore({path});
  assert.deepEqual(store.getSession(consumer).recovery_history_release_acknowledgement,f.releaseAck);
  assert.deepEqual(store.getSession(consumer).recovery_history_hold,f.hold);assert.equal(store.hasRecoveryHistoryHold(),true);
});
for(const kind of ['recovery-history-release','recovery-history-release-acknowledged'])
test(`uncertain ${kind} physical append retains immutable evidence but never authorizes a new runtime`,t=>{
  const dir=mkdtempSync(join(tmpdir(),'are-release-uncertain-')),path=join(dir,'journal.jsonl'),f=releaseMaterial();
  let selected=false,store=createFileGatewaySessionStore({path,write_observer:e=>{
    if(selected && e.phase==='after-append' && e.event_kind===kind)throw Error('offline uncertainty');
  }});t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});const append=start(store);
  for(const [k,content] of [['recovery-history-reserved',{reservation:f.hold}],['recovery-history-confirmed',{confirmation:f.confirmation}],
    ['recovery-history-finish',{finish:f.finish,writer_success:f.success}],['delivery-enqueued',{delivery:{sequence:1,message:{jsonrpc:'2.0',id:'finish',result:f.finish}}}],
    ['delivery-acknowledged',{through_sequence:1}],['recovery-history-finish-acknowledged',{acknowledgement:f.ack}]])assert.equal(append(k,content).ok,true);
  if(kind.endsWith('acknowledged')) {
    assert.equal(append('recovery-history-release',{release:f.release,request:f.request}).ok,true);
    assert.equal(append('delivery-enqueued',{delivery:{sequence:2,message:{jsonrpc:'2.0',id:'release',result:f.release}}}).ok,true);
    assert.equal(append('delivery-acknowledged',{through_sequence:2}).ok,true);
  }
  selected=true;assert.equal(append(kind,kind.endsWith('acknowledged')?{acknowledgement:f.releaseAck}:{release:f.release,request:f.request}).ok,false);
  assert.equal(store.compact().ok,false);store.close();store=createFileGatewaySessionStore({path});
  assert.deepEqual(store.getSession(consumer).recovery_history_release,f.release);assert.equal(store.hasRecoveryHistoryHold(),true);
  if(kind.endsWith('acknowledged'))assert.deepEqual(store.getSession(consumer).recovery_history_release_acknowledgement,f.releaseAck);
});
test('finish and ACK are closed held bindings, never resealed release or an uploaded actual writer capability',()=>{
  const {success,finish,ack}=finishMaterial();assert.equal(historyFinishMatches(finish,success),true);assert.equal(historyFinishAckMatches(ack,finish),true);
  let getters=0;const bad={...finish};Object.defineProperty(bad,'finish_id',{get(){getters++;return finish.finish_id;}});
  assert.equal(validHistoryFinishReceipt(bad),false);assert.equal(getters,0);
  for(const [row,digest,validator] of [[finish,'finish_receipt_digest',validHistoryFinishReceipt],[ack,'acknowledgement_digest',validHistoryFinishAck]])
    for(const changes of [{admission:'released'},{authority_effect:'approve'},{historical:false},{extra:true}]) {
      const material={...row,...changes};delete material[digest];assert.equal(validator({...material,[digest]:digestValue(material)}),false);
    }
});
test('exact durable FINISH delivery and acknowledged sequence are required; held chain survives compaction/reopen',t=>{
  const dir=mkdtempSync(join(tmpdir(),'are-finish-journal-')),path=join(dir,'journal.jsonl'),{hold,confirmation,success,finish,ack}=finishMaterial();
  let store=createFileGatewaySessionStore({path});t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});const append=start(store);
  assert.equal(append('recovery-history-reserved',{reservation:hold}).ok,true);assert.equal(append('recovery-history-confirmed',{confirmation}).ok,true);
  assert.equal(append('recovery-history-finish',{finish,writer_success:success}).ok,true);
  assert.equal(append('recovery-history-finish-acknowledged',{acknowledgement:ack}).ok,false);
  assert.equal(append('delivery-enqueued',{delivery:{sequence:1,message:{id:'other',result:{unrelated:true}}}}).ok,false);
  assert.equal(append('delivery-enqueued',{delivery:{sequence:1,message:{jsonrpc:'2.0',id:'finish',result:finish}}}).ok,true);
  assert.equal(append('recovery-history-finish-acknowledged',{acknowledgement:ack}).ok,false);
  assert.equal(append('delivery-acknowledged',{through_sequence:1}).ok,true);
  assert.equal(append('recovery-history-finish-acknowledged',{acknowledgement:ack}).ok,true);
  const before=store.getSession(consumer),{recovery_history_finish_acknowledgement,...without}=before;
  assert.equal(append('session-checkpoint',{session:without}).ok,false);
  assert.equal(append('recovery-history-finish-acknowledged',{acknowledgement:ack}).ok,false);
  assert.equal(store.hasRecoveryHistoryHold(),true);assert.equal(store.compact().ok,true);store.close();store=createFileGatewaySessionStore({path});
  assert.deepEqual(store.getSession(consumer).recovery_history_finish_acknowledgement,ack);assert.deepEqual(store.getSession(consumer).recovery_history_writer_success,success);
  assert.ok(store.getSession(consumer).recovery_history_finish_delivery_digest);assert.equal(store.hasRecoveryHistoryHold(),true);
});
for(const event_kind of ['recovery-history-finish','recovery-history-finish-acknowledged'])
test(`physical ${event_kind} append uncertainty retains exact evidence after reopen without releasing`,t=>{
  const dir=mkdtempSync(join(tmpdir(),'are-finish-uncertain-')),path=join(dir,'journal.jsonl'),{hold,confirmation,success,finish,ack}=finishMaterial();
  let selected=false,store=createFileGatewaySessionStore({path,write_observer:e=>{
    if(selected && e.phase==='after-append' && e.event_kind===event_kind)throw Error('offline writer uncertainty');
  }});t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});const append=start(store);
  assert.equal(append('recovery-history-reserved',{reservation:hold}).ok,true);assert.equal(append('recovery-history-confirmed',{confirmation}).ok,true);
  if(event_kind.endsWith('acknowledged')) {
    assert.equal(append('recovery-history-finish',{finish,writer_success:success}).ok,true);
    assert.equal(append('delivery-enqueued',{delivery:{sequence:1,message:{jsonrpc:'2.0',id:'finish',result:finish}}}).ok,true);
    assert.equal(append('delivery-acknowledged',{through_sequence:1}).ok,true);
  }
  selected=true;assert.equal(append(event_kind,event_kind.endsWith('acknowledged')?{acknowledgement:ack}:{finish,writer_success:success}).ok,false);
  assert.equal(store.compact().ok,false);store.close();store=createFileGatewaySessionStore({path});assert.equal(store.hasRecoveryHistoryHold(),true);
  assert.deepEqual(store.getSession(consumer).recovery_history_finish,finish);
  if(event_kind.endsWith('acknowledged'))assert.deepEqual(store.getSession(consumer).recovery_history_finish_acknowledgement,ack);
});
test('physical confirmation is closed HELD integrity evidence; getters, unrelated bindings and release refuse',()=>{
  const {hold}=material(),observation={private_owner_digest:hash('a'),private_commit_identity_digest:hash('b'),qualification_digest:hash('c')},
    confirmation=materializeRecoveryHistoryConfirmation(hold,observation),q=recoveryHistoryConfirmationQuery(hold);
  assert.equal(recoveryHistoryConfirmationMatches(confirmation,hold),true);assert.equal(validRecoveryHistoryConfirmationQuery(q),true);
  let reads=0;const bad={...confirmation};Object.defineProperty(bad,'qualification_id',{get(){reads++;return confirmation.qualification_id;}});
  assert.equal(validRecoveryHistoryConfirmation(bad),false);assert.equal(reads,0);
  for(const changes of [{admission:'released'},{physical_observation:false},{historical:false},{authority_effect:'approve'},{extra:true}]) {
    const {confirmation_digest,...old}=confirmation,m={...old,...changes};assert.equal(validRecoveryHistoryConfirmation({...m,confirmation_digest:digestValue(m)}),false);
  }
  const other={...hold,qualification_id:hash('d')};assert.equal(recoveryHistoryConfirmationMatches(confirmation,other),false);
});
test('durable confirmation retains the original hold through ACK, compaction and reopen; checkpoint cannot synthesize or drop it',t=>{
  const dir=mkdtempSync(join(tmpdir(),'are-confirmation-journal-')),path=join(dir,'journal.jsonl'),{hold}=material();
  let store=createFileGatewaySessionStore({path});t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const append=start(store),confirmation=materializeRecoveryHistoryConfirmation(hold,{private_owner_digest:hash('a'),
    private_commit_identity_digest:hash('b'),qualification_digest:hash('c')});
  assert.equal(append('recovery-history-reserved',{reservation:hold}).ok,true);
  assert.equal(append('session-checkpoint',{session:{...store.getSession(consumer),recovery_history_confirmation:confirmation}}).ok,false);
  assert.equal(append('recovery-history-confirmed',{confirmation}).ok,true);
  assert.equal(append('recovery-history-confirmed',{confirmation}).ok,false);
  const prior=store.getSession(consumer),{recovery_history_confirmation,...without}=prior;
  assert.equal(append('session-checkpoint',{session:without}).ok,false);
  assert.equal(append('delivery-enqueued',{delivery:{sequence:1,message:{id:'confirmation',result:confirmation}}}).ok,true);
  assert.equal(append('delivery-acknowledged',{through_sequence:1}).ok,true);assert.equal(store.hasRecoveryHistoryHold(),true);
  assert.equal(store.compact().ok,true);store.close();store=createFileGatewaySessionStore({path});
  assert.deepEqual(store.getSession(consumer).recovery_history_hold,hold);
  assert.deepEqual(store.getSession(consumer).recovery_history_confirmation,confirmation);
  assert.equal(store.hasRecoveryHistoryHold(),true);assert.equal(store.compact().ok,true);
});
for(const phase of ['after-append','after-rename'])
test(`uncertain physical confirmation ${phase} cannot erase evidence or reopen admission`,t=>{
  const dir=mkdtempSync(join(tmpdir(),'are-confirmation-uncertain-')),path=join(dir,'journal.jsonl'),{hold}=material();
  let selected=false,store=createFileGatewaySessionStore({path,write_observer:event=>{
    if(selected && event.phase===phase && (phase==='after-rename' || event.event_kind==='recovery-history-confirmed'))throw Error('offline uncertainty');
  }});t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const append=start(store),confirmation=materializeRecoveryHistoryConfirmation(hold,{private_owner_digest:hash('a'),
    private_commit_identity_digest:hash('b'),qualification_digest:hash('c')});
  assert.equal(append('recovery-history-reserved',{reservation:hold}).ok,true);
  if(phase==='after-rename')assert.equal(append('recovery-history-confirmed',{confirmation}).ok,true);
  selected=true;assert.equal((phase==='after-append'?append('recovery-history-confirmed',{confirmation}):store.compact()).ok,false);
  assert.equal(isOpenDurableHistoryJournal(store),false);assert.equal(store.compact().ok,false);
  store.close();store=createFileGatewaySessionStore({path});
  assert.deepEqual(store.getSession(consumer).recovery_history_hold,hold);assert.deepEqual(store.getSession(consumer).recovery_history_confirmation,confirmation);
  assert.equal(store.hasRecoveryHistoryHold(),true);
});
test('reservation has closed integrity-only bindings; getters, extra fields and release postures refuse',()=>{
  const {proof,query,hold}=material();
  assert.equal(validRecoveryHistoryReservationQuery(query),true);assert.equal(recoveryHistoryReservationMatches(hold,proof,query),true);
  let getters=0;const bad={...query};Object.defineProperty(bad,'qualification_id',{get(){getters++;return query.qualification_id;}});
  assert.equal(validRecoveryHistoryReservationQuery(bad),false);assert.equal(getters,0);
  for(const changes of [{admission:'released'},{historical:false},{authority_effect:'approve'},{extra:true},{revision:0},
    {candidate_private_record_digest:proof.private_record_digest}]) {
    const {reservation_digest,...old}=hold,m={...old,...changes};
    assert.equal(validRecoveryHistoryReservation({...m,reservation_digest:digestValue(m)}),false);
  }
  const other={...query,candidate_private_record_digest:hash('c')};
  assert.equal(recoveryHistoryReservationMatches(hold,proof,other),false);
  assert.throws(()=>recoveryHistoryReservationQuery(proof,{candidate_private_record_digest:proof.private_record_digest,qualification_id:hash('7')}));
});
test('existing journal holds its writer across ACK, close, expiration, compaction and physical reopen',t=>{
  const dir=mkdtempSync(join(tmpdir(),'are-reservation-journal-')),path=join(dir,'journal.jsonl'),{hold}=material();
  let store=createFileGatewaySessionStore({path});t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const append=start(store);
  assert.equal(append('recovery-history-reserved',{reservation:hold}).ok,true);
  assert.equal(store.hasRecoveryHistoryHold(),true);
  for(const [kind,content] of [['recovery-history-reserved',{reservation:hold}],['session-started',{lane:'interaction-bound'}],
    ['dispatch-intent',{request_key:'new',method:'turn/start',binding_digest:hash('c')}],['thread-bound',{thread_ref:`backend-thread:${hash('d')}`}],
    ['server-response-forwarded',{request_id:'unknown'}]])
    assert.deepEqual(append(kind,content).reason_codes,['gateway.session-store-recovery-history-held']);
  assert.equal(append('delivery-enqueued',{delivery:{sequence:1,message:{id:'reservation',result:hold}}}).ok,true);
  assert.equal(append('delivery-acknowledged',{through_sequence:1}).ok,true);
  assert.equal(append('session-expired',{expiration:{reason:'fixture-only'}}).ok,true);
  assert.equal(append('session-closed',{}).ok,true);
  assert.equal(store.compact().ok,true);const checkpoint=JSON.parse(readFileSync(path,'utf8').trim()).content.session;
  assert.deepEqual(checkpoint.recovery_history_hold,hold);
  store.close();store=createFileGatewaySessionStore({path});
  assert.deepEqual(store.getSession(consumer).recovery_history_hold,hold);assert.equal(store.hasRecoveryHistoryHold(),true);
  assert.equal(store.compact().ok,true);
});
test('checkpoint cannot remove, replace or corrupt a prior durable reservation',()=>{
  const store=createMemoryGatewaySessionStore(),append=start(store),{hold}=material();
  assert.equal(append('recovery-history-reserved',{reservation:hold}).ok,true);
  const original=store.getSession(consumer),{recovery_history_hold,...without}=original;
  const {reservation_digest,...old}=hold,changed={...old,qualification_id:hash('e')};
  for(const checkpoint of [without,{...original,recovery_history_hold:{...changed,reservation_digest:digestValue(changed)}},
    {...original,recovery_history_hold:{...hold,admission:'released'}}]) {
    assert.deepEqual(append('session-checkpoint',{session:checkpoint}).reason_codes,['gateway.session-store-recovery-history-checkpoint-invalid']);
    assert.deepEqual(store.getSession(consumer).recovery_history_hold,hold);
  }
  assert.equal(append('session-checkpoint',{session:original}).ok,true);
  assert.equal(store.compact().ok,true);store.close();
});
test('reservation journal event refuses a missing, unfinished or foreign session',()=>{
  const store=createMemoryGatewaySessionStore(),{hold}=material();
  assert.equal(store.append({event_kind:'recovery-history-reserved',consumer_id:consumer,content:{reservation:hold}}).ok,false);
  assert.equal(store.hasRecoveryHistoryHold(),false);
  const append=start(store);
  assert.equal(append('dispatch-intent',{request_key:'unknown',method:'turn/start',binding_digest:hash('c')}).ok,true);
  assert.deepEqual(append('recovery-history-reserved',{reservation:hold}).reason_codes,['gateway.session-store-recovery-history-reservation-invalid']);
  assert.equal(store.hasRecoveryHistoryHold(),false);store.close();
});
for(const phase of ['after-append','after-rename'])
test(`uncertain physical write is absorbing until verified reopen and cannot erase a reservation: ${phase}`,t=>{
  const dir=mkdtempSync(join(tmpdir(),'are-reservation-uncertain-')),path=join(dir,'journal.jsonl'),{hold}=material();
  let selected=false,store=createFileGatewaySessionStore({path,write_observer:event=>{
    if(selected && event.phase===phase && (phase==='after-rename' || event.event_kind==='recovery-history-reserved'))
      throw Error('fixture physical bytes committed before flush failed');
  }});
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const append=start(store);
  if(phase==='after-rename')assert.equal(append('recovery-history-reserved',{reservation:hold}).ok,true);
  selected=true;
  assert.equal((phase==='after-append'?append('recovery-history-reserved',{reservation:hold}):store.compact()).ok,false);
  const disk=readFileSync(path,'utf8');
  assert.ok(disk.includes(hold.reservation_digest),'actual complete physical bytes retain the reservation');
  assert.equal(store.hasWriteUncertainty(),true);assert.equal(isOpenDurableHistoryJournal(store),false);
  assert.equal(store.inspect().write_uncertain,true);
  if(phase==='after-append')assert.equal(store.getSession(consumer).recovery_history_hold,undefined,'uncertain write is not falsely published as known');
  assert.deepEqual(store.compact().reason_codes,['gateway.session-store-write-uncertain']);
  assert.deepEqual(append('session-closed',{}).reason_codes,['gateway.session-store-write-uncertain']);
  assert.equal(readFileSync(path,'utf8'),disk,'neither compaction nor another append may overwrite the physical hold');
  store.close();store=createFileGatewaySessionStore({path});
  assert.equal(store.hasWriteUncertainty(),false);assert.equal(isOpenDurableHistoryJournal(store),true);
  assert.deepEqual(store.getSession(consumer).recovery_history_hold,hold);
  assert.equal(store.compact().ok,true);assert.deepEqual(store.getSession(consumer).recovery_history_hold,hold);
});
