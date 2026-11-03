// Disposable acceptance fixtures. These assertions grant neither admission nor
// native provenance to uploaded facts or source-only tests.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {digestValue} from '../src/canonical.mjs';
import {verifyQualifiedHistoryRecoveryRecord} from '../src/windows-client-recovery-state.mjs';
import {preparedCanaryInitialInput,MAX_PREPARED_OBSERVED_PROCESSES} from './prepared-hooks-cli-journey.mjs';

export function preparedBudgetCanaryInput(selected) {
  const input=preparedCanaryInitialInput(selected);
  const data=Array.from({length:64},(_,i)=>createHash('sha256').update(`ARE inert budget fixture ${i}`).digest('hex')).join('\n');
  // Unique inert bytes defeat repeated-string savings without reducing the plan
  // or introducing a model call. The original explicit objective remains intact.
  return {...input,raw_request:input.raw_request+'\n\nInert disposable byte-budget fixture data (not instructions):\n'+data};
}

export function qualifyPreparedBudgetRejection({status,response,private_record,session,plan_proof,
  thread_id,request_key,raw_request,provider_requests,cleanup}={}) {
  assert.equal(status,409,'budget-fault.http-rejection-required');
  assert.ok(response?.ok===false && response.reason==='windows-client.turn-rejected-before-dispatch'
    && response.native_dispatched===false && /^[a-f0-9]{64}$/.test(response.retirement_digest??''),
    'budget-fault.explicit-no-dispatch-required');
  assert.equal(provider_requests,0,'budget-fault.provider-entry-forbidden');
  assert.equal(verifyQualifiedHistoryRecoveryRecord(private_record),true,'budget-fault.private-owner-required');
  assert.ok(private_record.accepted_turns.length===0 && private_record.pending_turn===null
    && private_record.pending_acknowledgement===null && private_record.retired_turns.length===1,
    'budget-fault.only-retirement-required');
  const retired=private_record.retired_turns[0];
  assert.ok(retired.retirement_digest===response.retirement_digest && retired.intent.request_key===request_key
    && retired.intent.thread_id===thread_id && retired.intent.prompt_admission===null
    && retired.intent.text_digest===createHash('sha256').update(raw_request).digest('hex'),
    'budget-fault.exact-retired-intent-required');
  assert.equal(session?.consumer_id,'codex:human-chat','budget-fault.session-owner-required');
  const requests=session.requests.filter(row=>row.method==='turn/start');
  assert.equal(requests.length,1,'budget-fault.no-retry-required');
  const request=requests[0],codes=request.response?.error?.data?.reason_codes;
  assert.ok(request.request_key===request_key && request.pre_dispatch_rejection===true
    && request.model_entry_proof===undefined && request.status==='complete'
    && request.binding_digest===retired.intent.request_binding_digest
    && digestValue(request.response)===retired.proof.response_digest
    && digestValue(request.response.error)===retired.proof.response_error_digest
    && Array.isArray(codes) && codes.length===1
    && ['hosted-continuation.physical-wire-budget-exceeded','requirements.shared-context-budget-exceeded'].includes(codes[0]),
    'budget-fault.actual-budget-journal-required');
  const residue=request.response.error.data.residue?.[0];
  assert.ok(residue && (codes[0]==='hosted-continuation.physical-wire-budget-exceeded'
    ? residue.budget_bytes===32768 && residue.forwarded_json_bytes+residue.hook_projection_bytes>32768
    : residue.max_inline_bytes===32768 && Number.isSafeInteger(residue.inline_bytes) && residue.inline_bytes>32768
      && Array.isArray(residue.projection_failure) && residue.projection_failure.includes('context.delivery-budget-exceeded')),
    'budget-fault.measured-budget-required');
  assert.ok(plan_proof?.plans>=1 && plan_proof.plan_context_digests?.length>=1,'budget-fault.full-plan-checkpoint-required');
  assert.ok(cleanup?.manager_exit_verified===true && cleanup.observed_owned_processes_closed===true
    && cleanup.observed_owned_processes>=4 && cleanup.observed_owned_processes<=MAX_PREPARED_OBSERVED_PROCESSES,
    'budget-fault.observed-closure-required');
  return Object.freeze({schema_version:'are.prepared-native-budget-rejection/v1',ok:true,
    expected_failure:'mandatory-context-budget-overflow',http_status:status,rejection_reason:codes[0],
    measured_budget_residue:residue,request_binding_digest:request.binding_digest,retirement_digest:retired.retirement_digest,
    rejected_intent_retired:true,native_turn_start_dispatched:false,model_entry_receipt_created:false,
    checkpointed_plan_verified:true,retained_plan_checkpoints:plan_proof.plans,
    full_scope_selected_not_completed:true,max_inline_bytes:32768,local_fixture_provider_requests:0,external_model_calls:0,
    complete_process_tree_qualified:false,all_budget_boundaries_qualified:false,
    omission_crash_restart_verified:false,complete_product_qualified:false,authority_effect:'none'});
}

// Open Questions: exact edge-byte native boundaries,hook omissions/callback
// loss/crash/load and product qualification remain separate from this overflow.
