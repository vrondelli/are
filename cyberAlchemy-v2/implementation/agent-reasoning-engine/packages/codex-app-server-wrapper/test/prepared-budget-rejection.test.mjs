import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {preparedBudgetCanaryInput,qualifyPreparedBudgetRejection} from '../scripts/prepared-budget-rejection.mjs';
import {preparedCanaryInitialInput} from '../scripts/prepared-hooks-cli-journey.mjs';
import {digestValue,sha256HexText} from '../src/canonical.mjs';
import {createWindowsClientRecoveryState} from '../src/windows-client-recovery-state.mjs';
import {materializeTurnRejectionProof} from '../src/turn-rejection-proof.mjs';
import {GATEWAY_CONNECTED_SCHEMA} from '../src/gateway.mjs';

const selected=JSON.parse(readFileSync(new URL('../../dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json',import.meta.url),'utf8'));
test('budget fixture preserves full original objective,anchor and literal requirements; data is deterministic and bounded',()=>{
  const original=preparedCanaryInitialInput(selected),value=preparedBudgetCanaryInput(selected);
  assert.deepEqual(value,preparedBudgetCanaryInput(selected));
  assert.ok(value.raw_request.startsWith(original.raw_request+'\n\n'));
  assert.deepEqual(value.semantic_anchor,original.semantic_anchor);assert.deepEqual(value.requirements,original.requirements);
  assert.equal(value.requirements.length,35);assert.ok(Buffer.byteLength(JSON.stringify(value))<16384);
  const short=structuredClone(selected);short.feature_obligations.pop();assert.throws(()=>preparedBudgetCanaryInput(short));
});

// Real private constructor/retirement,with explicitly MOCKED trusted rejection
// reader,journal,plan proof and cleanup. Only the native driver proves the join.
async function facts(t,{codes=['hosted-continuation.physical-wire-budget-exceeded'],residue={budget_bytes:32768,
  forwarded_json_bytes:33000,hook_projection_bytes:2725}}={}) {
  const directory=mkdtempSync(join(tmpdir(),'are-budget-unit-')),path=join(directory,'private.json'),epoch='a'.repeat(64);
  const input=preparedBudgetCanaryInput(selected),reply={id:'offline',error:{code:-32000,message:'ARE refused',data:{reason_codes:codes,residue:[residue]}}};
  const owner=createWindowsClientRecoveryState({path,consumer_id:'codex:human-chat',acknowledgement_phase:true,
    require_admission_rendezvous:true,connection_epoch_digest:epoch,assert_connection_current:()=>true,retirement_phase:true,
    read_turn_rejection:async query=>materializeTurnRejectionProof({consumer_id:'codex:human-chat',thread_id:query.threadId,
      request_key:query.requestKey,request_binding_digest:query.requestBindingDigest,connection_epoch_digest:query.connectionEpochDigest,
      response_digest:digestValue(reply),response_error_digest:query.responseErrorDigest}),origin_association_phase:true,
    read_completed_objective:async()=>null,evaluate_source_route:()=>{throw Error('not used');},history_qualification_phase:true,
    create_history_owner:()=>{throw Error('not used');}});
  t.after(()=>{owner.close();rmSync(directory,{recursive:true,force:true});});
  owner.bind_gateway({schema_version:GATEWAY_CONNECTED_SCHEMA,ok:true,consumer_id:'codex:human-chat',resumed:false,
    continuity:{resume_token:'offline-budget',resume_token_digest:digestValue('offline-budget')}});owner.record_thread('owned');
  const intent={schema_version:'are.codex-client-pending-turn/v3',thread_id:'owned',request_key:'budget',
    text_digest:sha256HexText(input.raw_request),request_binding_digest:'b'.repeat(64),cwd:directory,
    created_at:'2026-10-14T00:00:00Z',prompt_admission:null};
  owner.record_turn_intent(intent);const window=owner.begin_admission_window(intent);
  await assert.rejects(window.wait_for(Promise.reject(Error('mock RPC failure'))));
  const retired=await owner.retire_rejected_turn(intent,digestValue(reply.error));
  return {status:409,response:{ok:false,reason:'windows-client.turn-rejected-before-dispatch',native_dispatched:false,
    retirement_digest:retired.retirement_digest},private_record:JSON.parse(readFileSync(path,'utf8')),
    session:{consumer_id:'codex:human-chat',requests:[{method:'turn/start',request_key:'budget',pre_dispatch_rejection:true,
      status:'complete',binding_digest:intent.request_binding_digest,response:reply}]},
    plan_proof:{plans:1,plan_context_digests:['c'.repeat(64)]},thread_id:'owned',request_key:'budget',raw_request:input.raw_request,
    provider_requests:0,cleanup:{manager_exit_verified:true,observed_owned_processes_closed:true,observed_owned_processes:4}};
}
test('expected budget rejection is not successful native entry or complete product',{skip:process.platform!=='linux'},async t=>{
  const value=qualifyPreparedBudgetRejection(await facts(t));assert.equal(value.ok,true);
  assert.equal(value.rejected_intent_retired,true);assert.equal(value.native_turn_start_dispatched,false);
  assert.equal(value.all_budget_boundaries_qualified,false);assert.equal(value.complete_product_qualified,false);
  assert.equal(value.authority_effect,'none');
});
test('selected-content projection overflow also requires measured unchanged32768 bytes',{skip:process.platform!=='linux'},async t=>{
  const value=await facts(t,{codes:['requirements.shared-context-budget-exceeded'],residue:{projection_failure:['context.delivery-budget-exceeded'],
    max_inline_bytes:32768,inline_bytes:33000}});
  assert.equal(qualifyPreparedBudgetRejection(value).ok,true);
});
for(const fault of ['http-success','wrong-reason','native-dispatched','provider-entry','private-missing','private-pending',
  'foreign-thread','foreign-request','raw-changed','retirement-changed','journal-owner','retry','native-receipt','unproven-rejection',
  'journal-drift','plan-missing','live-child','observer-overflow','manager-unknown'])
test(`rejects missing or contradictory native budget facts: ${fault}`,{skip:process.platform!=='linux'},async t=>{
  const v=await facts(t);
  if(fault==='http-success')v.status=200;if(fault==='wrong-reason')v.response.reason='held';
  if(fault==='native-dispatched')v.response.native_dispatched=true;if(fault==='provider-entry')v.provider_requests=1;
  if(fault==='private-missing')v.private_record=null;if(fault==='private-pending')v.private_record.pending_turn={};
  if(fault==='foreign-thread')v.thread_id='foreign';if(fault==='foreign-request')v.request_key='foreign';
  if(fault==='raw-changed')v.raw_request+='changed';if(fault==='retirement-changed')v.response.retirement_digest='d'.repeat(64);
  if(fault==='journal-owner')v.session.consumer_id='foreign';if(fault==='retry')v.session.requests.push(v.session.requests[0]);
  if(fault==='native-receipt')v.session.requests[0].model_entry_proof={};
  if(fault==='unproven-rejection')v.session.requests[0].pre_dispatch_rejection=false;
  if(fault==='journal-drift')v.session.requests[0].response.error.message='changed';
  if(fault==='plan-missing')v.plan_proof=null;if(fault==='live-child')v.cleanup.observed_owned_processes_closed=false;
  if(fault==='observer-overflow')v.cleanup.observed_owned_processes=129;if(fault==='manager-unknown')v.cleanup.manager_exit_verified=false;
  assert.throws(()=>qualifyPreparedBudgetRejection(v),/budget-fault/);
});
for(const options of [{codes:['unrelated']},{codes:[]},{codes:['hosted-continuation.physical-wire-budget-exceeded','other']},
  {residue:{budget_bytes:32768,forwarded_json_bytes:30000,hook_projection_bytes:1000}},
  {residue:{budget_bytes:65536,forwarded_json_bytes:70000,hook_projection_bytes:1000}},
  {codes:['requirements.shared-context-budget-exceeded'],residue:{projection_failure:['context.delivery-budget-exceeded']}},
  {codes:['requirements.shared-context-budget-exceeded'],residue:{projection_failure:['context.delivery-budget-exceeded'],max_inline_bytes:65536,inline_bytes:70000}}])
test('valid private retirement cannot substitute for actual unchanged-budget overflow '+JSON.stringify(options),
  {skip:process.platform!=='linux'},async t=>{
    const value=await facts(t,options);assert.throws(()=>qualifyPreparedBudgetRejection(value),/budget-fault/);
  });

// Open Questions: real native joins and boundary behavior are not qualified by
// these mocked observations,even though private CAS/retirement uses its owner.
