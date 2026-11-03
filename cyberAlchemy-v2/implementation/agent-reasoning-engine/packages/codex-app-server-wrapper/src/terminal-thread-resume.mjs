import {digestValue,isRecord,nonEmptyString} from './canonical.mjs';
import {plainOriginData} from './private-origin-association.mjs';
import {verifyCodexModelEntryReceipt} from './model-entry-receipt.mjs';
import {nativeDispatchProvenanceMatches} from './native-dispatch-provenance.mjs';
import {verifyAcceptedTurnInHostHistory,knownTerminalAgreesWithNativeHistory} from './host-turn-reconciliation.mjs';

export function validTerminalThreadResumeParams(p){
  return plainOriginData(p) && isRecord(p) && Object.keys(p).sort().join(',')==='approvalPolicy,excludeTurns,sandbox,threadId'
    && nonEmptyString(p.threadId) && p.threadId===p.threadId.trim() && Buffer.byteLength(p.threadId)<=256
    && ['on-request','never'].includes(p.approvalPolicy) && p.sandbox==='read-only' && p.excludeTurns===true;
}
// Pure original-history integrity join, NOT an owner or permission issuer.
export function isKnownTerminalThreadResume(row,requests,observations){
  try{
    if(!plainOriginData(row,0,{left:65536}) || !Array.isArray(requests) || !Array.isArray(observations)
      || row.method!=='thread/resume' || row.status!=='complete' || row.generated || row.response?.error
      || row.response_digest!==digestValue(row.response))return false;
    const thread=row.response?.result?.thread;
    if(!isRecord(thread) || !nonEmptyString(thread.id) || row.thread_ref!=='backend-thread:'+digestValue(thread.id)
      || thread.turns!==undefined && (!Array.isArray(thread.turns) || thread.turns.length)
      || !['on-request','never'].some(approvalPolicy=>row.binding_digest===digestValue({method:'thread/resume',
        params:{threadId:thread.id,approvalPolicy,sandbox:'read-only',excludeTurns:true}})))return false;
    const creations=requests.filter(r=>r.method==='thread/start' && r.status==='complete' && !r.generated
      && r.creation_acceptance?.thread_id===thread.id);
    if(creations.length!==1)return false;
    const c=creations[0],a=c.creation_acceptance,{acceptance_digest,...material}=a;
    if(acceptance_digest!==digestValue(material) || a.request_key!==c.request_key || a.request_digest!==c.binding_digest
      || c.response_digest!==digestValue(c.response) || c.response?.error || c.response?.result?.thread?.id!==thread.id)return false;
    return requests.some(r=>r.method==='turn/start' && r.thread_ref===row.thread_ref && r.status==='complete'
      && !r.generated && !r.pre_dispatch_rejection && r.response_digest===digestValue(r.response) && !r.response?.error
      && verifyCodexModelEntryReceipt(r.model_entry_proof?.receipt,{request_binding_digest:r.binding_digest})
      && observations.some(o=>o.kind==='turn-start-accepted' && o.thread_ref===r.thread_ref
        && o.observation_digest===digestValue(Object.fromEntries(Object.entries(o).filter(([k])=>k!=='observation_digest')))
        && o.request_key_digest===digestValue(r.request_key) && o.request_digest===r.binding_digest
        && o.turn_ref===digestValue(r.response?.result?.turn?.id)
        && observations.some(t=>['turn-completion-observed','turn-history-verified'].includes(t.kind)
          && t.thread_ref===o.thread_ref && t.turn_ref===o.turn_ref && t.request_key_digest===o.request_key_digest
          && t.request_digest===o.request_digest && ['completed','failed','interrupted'].includes(t.turn_status)
          && t.observation_digest===digestValue(Object.fromEntries(Object.entries(t).filter(([k])=>k!=='observation_digest'))))));
  }catch{return false;}
}
// Actual current full native read must cover EVERY original accepted turn.
// Metadata-only Resume responses never stand in for this history.
export function verifyTerminalResumeHistory(session,threadId,history,wrapper){
  try{
    if(!plainOriginData(session,0,{left:131072}) || !plainOriginData(history,0,{left:131072}))return false;
    const threadRef='backend-thread:'+digestValue(threadId),rows=session.requests.filter(r=>r.method==='turn/start' && r.thread_ref===threadRef);
    const accepted=session.host_observations.filter(o=>o.kind==='turn-start-accepted' && o.thread_ref===threadRef);
    if(session.status!=='active' || session.fault!==null || session.pending_history_audits.length || !rows.length
      || rows.length!==accepted.length || history.thread?.id!==threadId || !Array.isArray(history.thread.turns)
      || history.thread.turns.length!==accepted.length
      || !['idle','notLoaded'].includes(history.thread.status?.type))return false;
    const ids=history.thread.turns.map(t=>t?.id);if(new Set(ids).size!==ids.length)return false;
    return rows.every(r=>{
      const receipt=r.model_entry_proof?.receipt,os=accepted.filter(o=>o.request_key_digest===digestValue(r.request_key));
      if(r.status!=='complete' || r.generated || r.pre_dispatch_rejection || r.response?.error
        || r.response_digest!==digestValue(r.response) || os.length!==1 || os[0].request_digest!==r.binding_digest
        || os[0].observation_digest!==digestValue(Object.fromEntries(Object.entries(os[0]).filter(([k])=>k!=='observation_digest')))
        || os[0].turn_ref!==digestValue(r.response?.result?.turn?.id)
        || !nativeDispatchProvenanceMatches(r.native_dispatch_provenance,r,session.consumer_id,session.backend_adapter_id,session.lane)
        || !verifyCodexModelEntryReceipt(receipt,{request_binding_digest:r.binding_digest}) || receipt.source!=='direct'
        || receipt.thread_ref!==threadRef)return false;
      const reconciled=verifyAcceptedTurnInHostHistory({request:r,acceptance:os[0],response:{result:history}});
      const checkpoint=wrapper.historicalOwnedTurnCheckpoint({thread_id:threadId,turn_id:r.response.result.turn.id,
        request_binding_digest:r.binding_digest,receipt});
      return reconciled.ok && reconciled.disposition==='host-terminal' && checkpoint?.schema_version==='are.codex-historical-turn-checkpoint/v1'
        && checkpoint.thread_id===threadId && checkpoint.turn_id===r.response.result.turn.id
        && checkpoint.request_binding_digest===r.binding_digest && checkpoint.model_entry_receipt_digest===receipt.receipt_digest
        && checkpoint.historical===true && checkpoint.authority_effect==='none'
        && checkpoint.checkpoint_digest===digestValue(Object.fromEntries(Object.entries(checkpoint).filter(([k])=>k!=='checkpoint_digest')))
        && knownTerminalAgreesWithNativeHistory(session.host_observations,os[0],reconciled.observation);
    });
  }catch{return false;}
}
// Open Questions: owner-backed native fault/retirement/ordinary recovery and
// sustained pagination budgets remain in the finishing DAG. No owner registrar.
