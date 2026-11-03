import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,readFileSync,rmSync,renameSync,writeFileSync} from 'node:fs';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createWindowsClientRecoveryState,isOwnedHistoryCoverageCapture} from '../src/windows-client-recovery-state.mjs';
import {validPrivateHistoryCoverage} from '../src/private-history-coverage.mjs';
import {materializeNativeAcknowledgement} from '../src/native-acknowledgement-contract.mjs';
import {materializeTurnRejectionProof} from '../src/turn-rejection-proof.mjs';
import {digestValue,sha256HexText} from '../src/canonical.mjs';
import {decide} from '../../../src/decision-cli.mjs';
import {GATEWAY_CONNECTED_SCHEMA} from '../src/gateway.mjs';
const hash=c=>c.repeat(64),epoch=hash('1');
const sourceTest=process.platform==='win32'?test.skip:test;
function fixture(t,{legacy=false,rendezvous=true,retiring=false}={}) {
  const directory=mkdtempSync(join(tmpdir(),'are-private-coverage-')),path=join(directory,'state.json'),owners=[];
  let current=true;
  const gateway=resumed=>({schema_version:GATEWAY_CONNECTED_SCHEMA,ok:true,consumer_id:'codex:human-chat',resumed,
    continuity:{resume_token:'coverage-private-secret',resume_token_digest:digestValue('coverage-private-secret')}});
  const options={path,consumer_id:'codex:human-chat',acknowledgement_phase:true,require_admission_rendezvous:rendezvous,
    connection_epoch_digest:epoch,assert_connection_current:()=>current,
    ...(retiring?{retirement_phase:true,read_turn_rejection:async q=>materializeTurnRejectionProof({consumer_id:'codex:human-chat',
      thread_id:q.threadId,request_key:q.requestKey,request_binding_digest:q.requestBindingDigest,
      connection_epoch_digest:q.connectionEpochDigest,response_digest:hash('c'),response_error_digest:q.responseErrorDigest})}:{})};
  let state=createWindowsClientRecoveryState(legacy?{path,consumer_id:'codex:human-chat'}:options);owners.push(state);
  t.after(()=>{for(const o of owners)o.close();rmSync(directory,{recursive:true,force:true});});
  state.bind_gateway(gateway(false));state.record_thread('thread-a');
  const intent={schema_version:legacy?'are.codex-client-pending-turn/v1':'are.codex-client-pending-turn/v3',
    thread_id:'thread-a',request_key:'pending-a',text_digest:hash('a'),created_at:'2026-10-12T00:00:00Z',
    ...(legacy?{}:{request_binding_digest:hash('b'),cwd:directory,prompt_admission:null})};
  return {directory,path,intent,get state(){return state;},lose:()=>{current=false;},restoreConnection:()=>{current=true;},reopen:(nextEpoch=epoch)=>{
    state.close();state=createWindowsClientRecoveryState({...options,connection_epoch_digest:nextEpoch,require_admission_rendezvous:true});owners.push(state);
    state.bind_gateway(gateway(true));return state;
  }};
}
sourceTest('actual locked coverage capture is branded, frozen, complete and read-only, not admission',t=>{
  const f=fixture(t),before=readFileSync(f.path,'utf8'),c=f.state.capture_history_coverage();
  assert.equal(isOwnedHistoryCoverageCapture(c),true);assert.equal(validPrivateHistoryCoverage(c.manifest),true);
  assert.equal(c.assert_current(),true);assert.ok(Object.isFrozen(c.manifest.unsettled));
  assert.equal(isOwnedHistoryCoverageCapture({...c}),false);assert.equal(isOwnedHistoryCoverageCapture(JSON.parse(JSON.stringify(c))),false);
  assert.deepEqual(c.manifest.accepted,[]);assert.deepEqual(c.manifest.retired,[]);assert.deepEqual(c.manifest.staged,[]);
  assert.equal(c.manifest.authority_effect,'none');assert.equal(readFileSync(f.path,'utf8'),before);
  assert.equal(JSON.stringify(c.manifest).includes('coverage-private-secret'),false);
  assert.equal(JSON.stringify(c.manifest).includes(f.directory),false);
  f.state.close();assert.equal(isOwnedHistoryCoverageCapture(c),false);assert.throws(c.assert_current,/closed/);
});
sourceTest('sole capture replacement and owner writes invalidate old capability',t=>{
  const f=fixture(t),a=f.state.capture_history_coverage(),b=f.state.capture_history_coverage();
  assert.equal(isOwnedHistoryCoverageCapture(a),false);assert.throws(a.assert_current,/stale/);assert.equal(b.assert_current(),true);
  f.state.record_turn_intent(f.intent);assert.equal(isOwnedHistoryCoverageCapture(b),false);assert.throws(b.assert_current,/stale/);
  const c=f.state.capture_history_coverage();assert.equal(c.manifest.unsettled.pending_turn_digest,digestValue(f.intent));
  assert.equal(f.state.pending_turn_intent().request_key,f.intent.request_key,'inspection does not remove unresolved work');
});
sourceTest('write and reject ABA cannot revive a capture even when logical root returns to its previous digest',t=>{
  const f=fixture(t),c=f.state.capture_history_coverage(),old=c.manifest.private_record_digest;
  f.state.record_turn_intent(f.intent);f.state.reject_turn_intent(f.intent,'reasoning.preflight-failed');
  assert.equal(JSON.parse(readFileSync(f.path)).record_digest,old);
  assert.throws(c.assert_current,/stale/);assert.equal(isOwnedHistoryCoverageCapture(c),false);
});
sourceTest('connection loss and unselected owners cannot offer qualified coverage capability',t=>{
  const f=fixture(t),c=f.state.capture_history_coverage();f.lose();assert.throws(c.assert_current,/unavailable/);
  f.restoreConnection();assert.equal(isOwnedHistoryCoverageCapture(c),false);assert.throws(c.assert_current,/stale/);
  const legacy=fixture(t,{legacy:true});assert.throws(()=>legacy.state.capture_history_coverage(),/unavailable/);
});
sourceTest('retired owner coverage preserves every original no-dispatch tuple and leaves restart held',async t=>{
  const f=fixture(t,{retiring:true});f.state.record_turn_intent(f.intent);const window=f.state.begin_admission_window(f.intent);
  await assert.rejects(window.wait_for(Promise.reject(Error('fixture local refusal'))),/fixture local refusal/);
  const retired=await f.state.retire_rejected_turn(f.intent,hash('d'));window.close();f.reopen(hash('2'));
  const before=readFileSync(f.path,'utf8'),c=f.state.capture_history_coverage(),row=c.manifest.retired[0];
  assert.equal(c.manifest.retired.length,1);assert.equal(row.record_digest,digestValue(retired));
  assert.equal(row.query.connectionEpochDigest,epoch);assert.equal(row.query.currentConnectionEpochDigest,hash('2'));
  assert.equal(row.query.rejectionDigest,retired.proof.rejection_digest);
  assert.equal(c.manifest.owner_posture.restored_retired_history,true);assert.equal(c.assert_current(),true);
  assert.equal(readFileSync(f.path,'utf8'),before);assert.throws(()=>f.state.assert_native_connection(),/held/);
});
sourceTest('coverage structural validator rejects resealed authority, duplicate, field and accessor changes',t=>{
  const f=fixture(t),original=f.state.capture_history_coverage().manifest;
  for(const change of [{historical:false},{authority_effect:'approve'},{owner_revision:0},{extra:true},
    {owner_posture:{...original.owner_posture,restored_accepted_history:1}}]) {
    const {coverage_digest,...material}=original,next={...material,...change};
    assert.equal(validPrivateHistoryCoverage({...next,coverage_digest:digestValue(next)}),false);
  }
  let invoked=0;const v={...original};Object.defineProperty(v,'accepted',{get(){invoked++;return [];}});
  assert.equal(validPrivateHistoryCoverage(v),false);assert.equal(invoked,0);
  const schemaGetter={...original};Object.defineProperty(schemaGetter,'schema_version',{get(){invoked++;throw Error('must not execute');}});
  assert.equal(validPrivateHistoryCoverage(schemaGetter),false);assert.equal(invoked,0);
  const {coverage_digest,...material}=original,sparse={...material,staged:Array(1)};
  assert.equal(validPrivateHistoryCoverage({...sparse,coverage_digest:digestValue(sparse)}),false);
});
sourceTest('identical copied root or lock bytes cannot replace the actual physical owner',t=>{
  for(const target of ['state','lock']){
    const f=fixture(t),c=f.state.capture_history_coverage(),path=target==='state'?f.path:`${f.path}.writer.lock`;
    const bytes=readFileSync(path),original=join(f.directory,`original-${target}`);
    renameSync(path,original);writeFileSync(path,bytes,{mode:0o600});
    assert.throws(c.assert_current,/stale|owner-drift/);assert.equal(readFileSync(path).equals(bytes),true);
    if(target==='lock'){rmSync(path);renameSync(original,path);} // Restore own lock for normal fixture cleanup.
  }
});
sourceTest('descriptor reads reject a pathname replacement during capture without modifying either file',t=>{
  const f=fixture(t),original=fs.readSync,bytes=readFileSync(f.path),moved=join(f.directory,'moved-state');let replaced=false;
  fs.readSync=(fd,buffer,offset,length,position)=>{const n=original(fd,buffer,offset,length,position);
    if(!replaced && buffer.subarray(offset,offset+n).toString().includes('coverage-private-secret')){
      replaced=true;renameSync(f.path,moved);writeFileSync(f.path,bytes,{mode:0o600});}return n;};
  syncBuiltinESMExports();try{assert.throws(()=>f.state.capture_history_coverage(),/file-unverified/);assert.equal(replaced,true);}
  finally{fs.readSync=original;syncBuiltinESMExports();}
  assert.equal(readFileSync(moved).equals(bytes),true);assert.equal(readFileSync(f.path).equals(bytes),true);
});
for(const fault of ['grew','short-read'])sourceTest(`coverage descriptor read refuses ${fault} without reread or truncation`,t=>{
  const f=fixture(t),original=fs.readSync,bytes=readFileSync(f.path);let triggered=false;
  fs.readSync=(fd,buffer,offset,length,position)=>{const n=original(fd,buffer,offset,length,position);
    if(!triggered && buffer.subarray(offset,offset+n).toString().includes('coverage-private-secret')){
      triggered=true;if(fault==='grew')writeFileSync(f.path,Buffer.concat([bytes,Buffer.from(' ')]),{mode:0o600});
      else return 0;
    }return n;};syncBuiltinESMExports();
  try{assert.throws(()=>f.state.capture_history_coverage(),/file-unverified/);assert.equal(triggered,true);}
  finally{fs.readSync=original;syncBuiltinESMExports();}
  assert.equal(readFileSync(f.path).length,bytes.length+(fault==='grew'?1:0),'capture does not repair the tested state');
});
sourceTest('legacy accepted rows stay present and explicitly unqualified after actual selected-owner reopen',t=>{
  const f=fixture(t,{legacy:true});f.state.record_turn_intent(f.intent);f.state.settle_turn_intent(f.intent,'old-native');
  f.reopen();const before=readFileSync(f.path,'utf8'),c=f.state.capture_history_coverage();
  assert.equal(c.manifest.accepted.length,1);assert.equal(c.manifest.accepted[0].query,null);
  assert.equal(c.manifest.accepted[0].request_key,f.intent.request_key);
  assert.equal(c.manifest.accepted[0].missing_qualification,'original-acknowledgement');
  assert.equal(c.manifest.owner_posture.restored_accepted_history,true);
  const {coverage_digest,...material}=c.manifest,duplicated={...material,accepted:[...material.accepted,...material.accepted]};
  assert.equal(validPrivateHistoryCoverage({...duplicated,coverage_digest:digestValue(duplicated)}),false);
  assert.throws(()=>f.state.assert_native_connection(),/held/);assert.equal(readFileSync(f.path,'utf8'),before);
});
sourceTest('actual settled ACK owner retains complete original query while restarted private history remains held',t=>{
  const f=fixture(t,{rendezvous:false}),i=f.intent;
  const receipt={schema_version:'are.codex-model-entry-receipt/v1',source:'direct',thread_ref:`backend-thread:${digestValue(i.thread_id)}`,
    request_binding_digest:i.request_binding_digest,route_id:'CA2-ROUTE-IMPLEMENT',plan_context_digest:null,authority_effect:'none'};
  for(const key of ['forwarded_message_digest','objective_resolution_digest','objective_state_digest','objective_id_digest',
    'requirement_continuity_digest','route_decision_digest','context_envelope_digest','semantic_state_digest','reasoning_checkpoint_digest'])receipt[key]=hash('e');
  const sealed={...receipt,receipt_digest:digestValue(receipt)},o={kind:'turn-start-accepted',thread_ref:receipt.thread_ref,
    turn_ref:digestValue('native-a'),request_key_digest:digestValue(i.request_key),request_digest:i.request_binding_digest,response_digest:hash('f')};
  const a=materializeNativeAcknowledgement({thread_id:i.thread_id,request_key:i.request_key,native_turn_id:'native-a',
    prompt_sha256:i.text_digest,request_binding_digest:i.request_binding_digest,host_observation:{...o,observation_digest:digestValue(o)},
    model_entry_receipt:sealed,connection_epoch_digest:epoch});
  f.state.record_turn_intent(i);f.state.record_native_acknowledgement(i,a);
  f.state.consume_pending_prompt(i,{native_turn_id:'native-a',event_digest:hash('c'),prepared_evidence_digest:hash('d'),
    model_entry_receipt_digest:sealed.receipt_digest,status:'consumed'});
  f.state.settle_turn_intent(i,'native-a',i.request_binding_digest);f.reopen();
  const c=f.state.capture_history_coverage();assert.equal(c.manifest.accepted[0].query.acknowledgementDigest,a.acknowledgement_digest);
  assert.equal(c.manifest.accepted[0].record_digest,digestValue(f.state.accepted_turn_results()[0]));
  assert.equal(c.manifest.owner_posture.restored_accepted_history,true);assert.equal(c.assert_current(),true);
  const {coverage_digest,...material}=c.manifest,row=material.accepted[0];
  const changed={...material,accepted:[{...row,query:{...row.query,requestKey:'foreign'}}]};
  assert.equal(validPrivateHistoryCoverage({...changed,coverage_digest:digestValue(changed)}),false);
});
sourceTest('staged coverage preserves source/reply/packet identities and declares missing durable origin association',t=>{
  const f=fixture(t),scope={objective_kind:'implement',requested_effects:['implementation'],target_refs:['bounded-tests'],constraints:['Offline only']};
  const request={schema_version:'are.cli-request/v1',session_id:'coverage-source',request_id:'original',request:{raw_request:'Private source text',...scope,
    field_postures:{request_id:'inferred',raw_request:'explicit',objective_kind:'explicit',requested_effects:'inferred',target_refs:'inferred',constraints:'inferred',evidence_refs:'absent'}}};
  const route=decide('route',request),handoff=decide('continue',{...request,previous_receipt:route.receipt,continuation:{
    completion:{completion_id:'fixture',status:'completed',continuation_required:true,evidence_refs:['offline']},
    options:[{option_id:'next',route_id:'CA2-ROUTE-IMPLEMENT',effect_classes:['implementation'],reversible:true,owner_gate_ref:'fixture'}],
    next_action:{objective_id:'coverage-fixture',action_id:'next',description:'Continue fixture',scope,authorization_ref:'fixture'}}}).result.handoff;
  assert.ok(handoff);f.state.retain_continuation('thread-a',handoff);
  const raw_reply='Private staged reply',reply_request_id='reply';
  f.state.stage_continuation_reply('thread-a',handoff.handoff_digest,{cwd:f.directory,raw_reply,reply_request_id,continuation_plan:null,
    semantic_assessment:{schema_version:'are.semantic-continuation-assessment/v1',session_id:handoff.session_id,reply_request_id,
      reply_sha256:sha256HexText(raw_reply),handoff_digest:handoff.handoff_digest,decision:'continue',scope_changed:false,assessment_source:'caller-semantic'}});
  const before=readFileSync(f.path,'utf8'),c=f.state.capture_history_coverage(),row=f.state.continuation_entries()[0];
  assert.equal(c.manifest.staged.length,1);assert.equal(c.manifest.staged[0].record_digest,digestValue(row));
  assert.equal(c.manifest.staged[0].source_receipt_digest,digestValue(handoff.source_receipt));
  assert.ok(c.manifest.staged[0].packet_digest);assert.ok(c.manifest.staged[0].semantic_binding_digest);
  assert.equal(c.manifest.staged[0].missing_qualification,'durable-origin-association');
  assert.equal(JSON.stringify(c.manifest).includes(raw_reply),false);assert.equal(JSON.stringify(c.manifest).includes('Private source text'),false);
  assert.equal(readFileSync(f.path,'utf8'),before);
});
// Offline actual private-owner tests; no native history, gateway batch, hold
// release or installed recovery qualification. Open Questions: R.2c/R.3 DAG.
