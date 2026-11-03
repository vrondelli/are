import {digestValue,freezeResult} from './canonical.mjs';
import {isOwnedHistoryCoverageCapture,isHistoryQualificationOwnedBy,isOwnedRecoveryState,isHistoryCoverageOwnedBy}
  from './windows-client-recovery-state.mjs';
import {GATEWAY_RECOVERY_HISTORY_BATCH_GET,GATEWAY_RECOVERY_HISTORY_BATCH_CHECK,
  recoveryHistoryBatchMatches,recoveryBatchCheckQuery} from './recovery-history-batch.mjs';
import {GATEWAY_RECOVERY_HISTORY_RESERVE,recoveryHistoryReservationQuery,recoveryHistoryReservationMatches}
  from './recovery-history-reservation.mjs';
import {GATEWAY_RECOVERY_HISTORY_CONFIRM,recoveryHistoryConfirmationQuery,recoveryHistoryConfirmationMatches}
  from './recovery-history-confirmation.mjs';
import {GATEWAY_RECOVERY_HISTORY_FINISH,GATEWAY_RECOVERY_HISTORY_FINISH_ACK_GET,historyFinishMatches,
  historyFinishAckQuery,historyFinishAckMatches} from './recovery-history-finish.mjs';
import {GATEWAY_RECOVERY_HISTORY_RELEASE,GATEWAY_RECOVERY_HISTORY_RELEASE_ACK_GET,historyReleaseMatches,
  historyReleaseAckQuery,historyReleaseAckMatches} from './recovery-history-release.mjs';

const batches=new WeakMap(),reservations=new WeakMap(),historyOwners=new WeakMap();
export const isOwnedHostedHistoryBatch=value=>batches.has(value);
export const isOwnedHostedHistoryReservation=value=>reservations.has(value);
export const isOwnedHostedHistoryOwner=(value,state)=>isOwnedRecoveryState(state) && historyOwners.get(value)===state;
export const historyBatchOwnedBy=(value,state)=>batches.has(value) && batches.get(value).state===state;
export const historyReservationOwnedBy=(value,state,batch)=>reservations.has(value)
  && reservations.get(value).state===state && reservations.get(value).batch===batch;
function registerHostedHistoryBatch(value,state,capture) {
  if(!isOwnedRecoveryState(state) || !isHistoryCoverageOwnedBy(capture,state) || capture.assert_current()!==true
    || !Object.isFrozen(value) || value.coverage!==capture.manifest
    || !recoveryHistoryBatchMatches(value.proof,capture.manifest))throw Error('host-history.owner-binding-invalid');
  batches.set(value,{state,capture});
}
function registerHostedHistoryReservation(value,state,batch,query) {
  if(!historyBatchOwnedBy(batch,state) || !Object.isFrozen(value) || value.proof!==batch.proof || value.coverage!==batch.coverage
    || !recoveryHistoryReservationMatches(value.reservation,batch.proof,query))throw Error('host-history.owner-binding-invalid');
  reservations.set(value,{state,batch});
}
function revokeHostedHistoryCapability(value) {batches.delete(value);reservations.delete(value);}
export function createOwnedHostedHistoryBatchOwner({recovery_state:state,rpc_client:rpc,evaluate_source_route:evaluateSource}={}) {
  if(!isOwnedRecoveryState(state) || typeof state?.capture_history_coverage!=='function' || typeof state?.continuation_entries!=='function'
    || typeof rpc?.request!=='function' || typeof rpc?.inspect!=='function' || typeof evaluateSource!=='function')throw Error('host-history.owner-required');
  if(state.acknowledgement_mode().writer_success_selected && typeof rpc.close!=='function')throw Error('host-history.owned-close-required');
  let active=null,activeReservation=null,busy=false,generation=0,reservationAttempted=false,aborted=false;
  function abortSettlement() {
    if(aborted)return;aborted=true;invalidate();
    try{const pending=rpc.close?.();pending?.catch?.(()=>{});}catch{/* Admission is already revoked; no retry/reenable. */}
  }
  function invalidate() {
    if(active)revokeHostedHistoryCapability(active);
    if(activeReservation)revokeHostedHistoryCapability(activeReservation);
    activeReservation=null;
    active=null;
    generation=Number.isSafeInteger(generation) && generation<Number.MAX_SAFE_INTEGER?generation+1:null;
  }
  function connection() {
    const s=rpc.inspect();
    if(s.closed!==false || s.failure || s.transport?.connected!==true || s.transport.failed || s.transport.closing)
      throw Error('host-history.connection-unavailable');
  }
  function sourcePolicy(capture) {
    connection();
    const entries=state.continuation_entries();
    if(entries.length!==capture.manifest.staged.length)throw Error('host-history.source-unverified');
    for(const entry of entries) {
      const row=capture.manifest.staged.find(r=>r.record_digest===digestValue(entry));
      const h=entry.handoff;
      if(!row || !row.origin_association)throw Error('host-history.source-unverified');
      // Fixed local ARE owner, never an uploaded evaluator or source proof.
      const result=evaluateSource({schema_version:'are.cli-request/v1',session_id:h.source_receipt.session_id,
        request_id:h.source_receipt.request_id,request:h.source_request});
      if(result.ok!==true || result.kind!=='direct' || digestValue(result.receipt)!==digestValue(h.source_receipt)
        || result.receipt.decision_profile_digest!==row.origin_association.decision_profile_digest)
        throw Error('host-history.source-unverified');
    }
  }
  function sourceFence(capture) {
    if(!isOwnedHistoryCoverageCapture(capture) || capture.assert_current()!==true)throw Error('host-history.private-owner-stale');
    sourcePolicy(capture);
    if(capture.assert_current()!==true)throw Error('host-history.private-owner-stale');
  }
  async function captureBatch() {
    if(busy)throw Error('host-history.concurrent-read');
    if(reservationAttempted)throw Error('host-history.reservation-held');
    busy=true;invalidate();const originalGeneration=generation;
    const assertGeneration=()=>{if(generation===null || generation!==originalGeneration)throw Error('host-history.batch-stale');};
    try {
      assertGeneration();const capture=state.capture_history_coverage({complete:true});sourceFence(capture);
      const proof=await rpc.request(GATEWAY_RECOVERY_HISTORY_BATCH_GET,capture.manifest);assertGeneration();sourceFence(capture);
      if(!recoveryHistoryBatchMatches(proof,capture.manifest))throw Error('host-history.batch-unverified');
      const query=recoveryBatchCheckQuery(proof);
      let capability;
      const check=async(initial=false)=>{
        assertGeneration();if(active!==capability || busy && !initial)throw Error('host-history.batch-stale');
        sourceFence(capture);
        const result=await rpc.request(GATEWAY_RECOVERY_HISTORY_BATCH_CHECK,query);assertGeneration();sourceFence(capture);
        if(active!==capability || result?.schema_version!=='are.gateway-recovery-history-batch-check/v1'
          || Object.keys(result).sort().join(',')!=='authority_effect,batch_digest,batch_id,connection_epoch_digest,current,schema_version'
          || result.current!==true || result.authority_effect!=='none' || result.batch_id!==proof.batch_id
          || result.batch_digest!==proof.batch_digest || result.connection_epoch_digest!==proof.connection_epoch_digest)
          throw Error('host-history.batch-stale');
        return true;
      };
      const reserve=async(selection)=>{
        assertGeneration();
        if(active!==capability || busy || reservationAttempted || !isOwnedHostedHistoryBatch(capability))throw Error('host-history.batch-stale');
        const reserveQuery=recoveryHistoryReservationQuery(proof,selection);
        sourceFence(capture);busy=true;reservationAttempted=true;
        try {
          // A lost reply may follow a committed durable hold. Never retry or
          // infer that the writer reopened; this owner remains one-way held.
          const reservation=await rpc.request(GATEWAY_RECOVERY_HISTORY_RESERVE,reserveQuery);
          assertGeneration();sourceFence(capture);
          if(!recoveryHistoryReservationMatches(reservation,proof,reserveQuery))throw Error('host-history.reservation-unverified');
          await check(true);assertGeneration();
          const reserved=Object.freeze({reservation:freezeResult(reservation),proof:capability.proof,coverage:capture.manifest,
            assert_private_current:capability.assert_private_current,check_current:capability.check_current,
            check_commit_current:async(operation)=>{
              try {
                const fence=()=>{assertGeneration();
                  if(active!==capability || activeReservation!==reserved || busy || !isOwnedHostedHistoryReservation(reserved)
                    || !isHistoryQualificationOwnedBy(operation,state))throw Error('host-history.qualification-owner-stale');
                  operation.assert_current();sourcePolicy(capture);operation.assert_current();
                };
                fence();const result=await rpc.request(GATEWAY_RECOVERY_HISTORY_BATCH_CHECK,query);fence();
                if(result?.schema_version!=='are.gateway-recovery-history-batch-check/v1'
                  || Object.keys(result).sort().join(',')!=='authority_effect,batch_digest,batch_id,connection_epoch_digest,current,schema_version'
                  || result.current!==true || result.authority_effect!=='none' || result.batch_id!==proof.batch_id
                  || result.batch_digest!==proof.batch_digest || result.connection_epoch_digest!==proof.connection_epoch_digest)
                  throw Error('host-history.batch-stale');
                return true;
              }catch(error){if(active===capability)invalidate();throw error;}
            },confirm_commit_current:async(operation)=>{
              try {
                const fence=()=>{assertGeneration();
                  if(active!==capability || activeReservation!==reserved || busy || !isOwnedHostedHistoryReservation(reserved)
                    || !isHistoryQualificationOwnedBy(operation,state))throw Error('host-history.qualification-owner-stale');
                  operation.assert_current();sourcePolicy(capture);operation.assert_current();
                };
                fence();const result=await rpc.request(GATEWAY_RECOVERY_HISTORY_CONFIRM,recoveryHistoryConfirmationQuery(reservation));fence();
                if(!recoveryHistoryConfirmationMatches(result,reservation))throw Error('host-history.confirmation-unverified');
                return result;
              }catch(error){if(active===capability)invalidate();throw error;}
            },finish_commit_current:async(operation,success)=>{
              try {
                const fence=()=>{assertGeneration();
                  if(active!==capability || activeReservation!==reserved || busy || !isOwnedHostedHistoryReservation(reserved)
                    || !isHistoryQualificationOwnedBy(operation,state))throw Error('host-history.qualification-owner-stale');
                  operation.assert_current();sourcePolicy(capture);operation.assert_current();
                };
                fence();const finish=await rpc.request(GATEWAY_RECOVERY_HISTORY_FINISH,success);fence();
                if(!historyFinishMatches(finish,success))throw Error('host-history.finish-unverified');
                const ack=await rpc.request(GATEWAY_RECOVERY_HISTORY_FINISH_ACK_GET,historyFinishAckQuery(finish));fence();
                if(!historyFinishAckMatches(ack,finish))throw Error('host-history.finish-ack-unverified');return ack;
              }catch(error){if(active===capability)invalidate();throw error;}
            },release_commit_current:async(operation,request)=>{
              try {
                const fence=()=>{assertGeneration();
                  if(active!==capability || activeReservation!==reserved || busy || aborted || !isOwnedHostedHistoryReservation(reserved)
                    || !isHistoryQualificationOwnedBy(operation,state))throw Error('host-history.qualification-owner-stale');
                  operation.assert_current();sourcePolicy(capture);operation.assert_current();
                };
                fence();const release=await rpc.request(GATEWAY_RECOVERY_HISTORY_RELEASE,request);fence();
                if(!historyReleaseMatches(release,request))throw Error('host-history.release-unverified');
                const ack=await rpc.request(GATEWAY_RECOVERY_HISTORY_RELEASE_ACK_GET,historyReleaseAckQuery(release));fence();
                if(!historyReleaseAckMatches(ack,release))throw Error('host-history.release-ack-unverified');return ack;
              }catch(error){abortSettlement();throw error;}
            }});
          activeReservation=reserved;registerHostedHistoryReservation(reserved,state,capability,reserveQuery);return reserved;
        }catch(error){if(generation===originalGeneration)invalidate();throw error;}finally{busy=false;}
      };
      capability=Object.freeze({proof:freezeResult(proof),coverage:capture.manifest,assert_private_current:()=>{
        assertGeneration();if(active!==capability || busy)throw Error('host-history.batch-stale');sourceFence(capture);return true;
      },check_current:async()=>{try{return await check();}catch(error){if(active===capability)invalidate();throw error;}},reserve});
      active=capability;
      await check(true);assertGeneration();registerHostedHistoryBatch(capability,state,capture);return capability;
    }catch(error){if(generation===originalGeneration)invalidate();throw error;}finally{busy=false;}
  }
  const owner=Object.freeze({capture:captureBatch,invalidate,abort_settlement:abortSettlement});historyOwners.set(owner,state);return owner;
}
// The real source constructor owns its unexported registrars. Its synchronous
// source reader is a trusted constructor binding, never a wire/hook evaluator.
// ARE's adapter supplies the fixed local route owner; private CAS independently
// re-evaluates its own source binding. No default private/legacy owner imports
// the shared CLI, avoiding a reverse layer/runtime dependency.
// Actual branded history join plus explicit one-way gateway reservation. It
// never writes private state, clears holds or releases admission. The candidate
// root digest is an input binding, not evidence that any private CAS occurred.
// Open Questions: R.3 existing private writer/CAS and fenced confirm/finish.
