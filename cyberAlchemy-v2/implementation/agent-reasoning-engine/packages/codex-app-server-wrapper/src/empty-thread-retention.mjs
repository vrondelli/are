import {digestValue, isRecord, nonEmptyString} from './canonical.mjs';
import {plainOriginData} from './private-origin-association.mjs';

// Supported native naming persists the initial rollout without a model turn.
// One exact metadata write belongs to its original owned creation, not a new
// writer, a fabricated turn, or permission to resume missing native history.
export const EMPTY_THREAD_NAME = 'New ARE conversation';
export const emptyThreadRetentionKey = creationKey => 'are-empty-thread:' + digestValue(creationKey);
export const emptyThreadRetentionParams = threadId => ({threadId, name:EMPTY_THREAD_NAME});
export function validEmptyThreadResumeParams(params) {
  return plainOriginData(params) && isRecord(params)
    && Object.keys(params).sort().join(',')==='approvalPolicy,sandbox,threadId'
    && nonEmptyString(params.threadId) && params.threadId===params.threadId.trim()
    && Buffer.byteLength(params.threadId)<=256
    && ['on-request','never'].includes(params.approvalPolicy) && params.sandbox==='read-only';
}
export function isKnownEmptyThreadResume(row,requests) {
  try {
    if(!plainOriginData(row,0,{left:65536}) || !Array.isArray(requests)
      || row.method!=='thread/resume' || row.status!=='complete' || row.generated
      || row.response?.error || row.response_digest!==digestValue(row.response))return false;
    const thread=row.response?.result?.thread;
    if(!isRecord(thread) || thread.name!==EMPTY_THREAD_NAME || !Array.isArray(thread.turns) || thread.turns.length
      || row.thread_ref!=='backend-thread:'+digestValue(thread.id))return false;
    const names=requests.filter(r=>r.thread_ref===row.thread_ref && isKnownEmptyThreadRetention(r,requests));
    return names.length===1 && ['on-request','never'].some(approvalPolicy=>
      row.binding_digest===digestValue({method:'thread/resume',params:{threadId:thread.id,approvalPolicy,sandbox:'read-only'}}));
  }catch{return false;}
}
export function isKnownEmptyThreadRetention(row, requests) {
  try {
    if (!plainOriginData(row,0,{left:65536}) || !Array.isArray(requests)
      || row.method !== 'thread/name/set' || row.status !== 'complete' || row.generated
      || row.response?.error || !isRecord(row.response?.result) || Object.keys(row.response.result).length
      || row.response_digest !== digestValue(row.response)) return false;
    const creations = requests.filter(r => r.method === 'thread/start'
      && r.status === 'complete' && !r.generated && r.creation_acceptance
      && emptyThreadRetentionKey(r.request_key) === row.request_key);
    if (creations.length !== 1) return false;
    const creation = creations[0], acceptance = creation.creation_acceptance;
    if (!plainOriginData(acceptance) || !nonEmptyString(acceptance.thread_id)
      || creation.response?.error || creation.response?.result?.thread?.id !== acceptance.thread_id
      || creation.response_digest !== digestValue(creation.response)
      || acceptance.request_key !== creation.request_key || acceptance.request_digest !== creation.binding_digest
      // Native acceptance and client delivery have different RPC IDs; their
      // independently sealed response digests must not be falsely equated.
      || row.thread_ref !== 'backend-thread:' + digestValue(acceptance.thread_id)
      || row.binding_digest !== digestValue({method:'thread/name/set',params:emptyThreadRetentionParams(acceptance.thread_id)})) return false;
    const {acceptance_digest,...material}=acceptance;
    return acceptance_digest === digestValue(material);
  } catch {return false;}
}
// Open Questions: installed failure/load and other history consumers belong to
// the finishing DAG. This historical integrity join never grants admission.
