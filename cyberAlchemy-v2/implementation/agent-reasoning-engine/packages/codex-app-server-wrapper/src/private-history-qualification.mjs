import {digestValue,freezeResult} from './canonical.mjs';
import {plainOriginData} from './private-origin-association.mjs';
import {recoveryHistoryBatchMatches} from './recovery-history-batch.mjs';
export const QUALIFIED_HISTORY_RECOVERY_SCHEMA='are.codex-windows-client-recovery/v12';
export const PRIVATE_HISTORY_QUALIFICATION_SCHEMA='are.private-history-qualification/v1';
export const MAX_HISTORY_QUALIFICATIONS=32;
const hash=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const keys=['schema_version','qualification_id','previous_qualification_digest','original_private_record_digest',
  'coverage_digest','batch_id','batch_digest','connection_epoch_digest','gateway_core_digest','gateway_revision',
  'basis_history_digest','thread_refs','accepted_digests','retired_digests','handoff_digests','origin_digests',
  'source_profiles_digest','historical','admission','authority_effect','qualification_digest'];
const listKeys=['thread_refs','accepted_digests','retired_digests','handoff_digests','origin_digests'];
const originalAccepted=row=>row.prompt_admission?.status==='invalidated'
  ? {...row,prompt_admission:{...row.prompt_admission,status:'consumed'}}:row;
export function validPrivateHistoryQualification(v) {
  try {
    if(!plainOriginData(v) || Reflect.ownKeys(v).sort().join(',')!==[...keys].sort().join(',')
      || v.schema_version!==PRIVATE_HISTORY_QUALIFICATION_SCHEMA || v.admission!=='held' || v.historical!==true
      || v.authority_effect!=='none' || !Number.isSafeInteger(v.gateway_revision) || v.gateway_revision<1
      || Buffer.byteLength(JSON.stringify(v))>131072 || !keys.filter(k=>k.endsWith('_digest') || k.endsWith('_id'))
        .filter(k=>k!=='previous_qualification_digest').every(k=>hash(v[k]))
      || v.previous_qualification_digest!==null && !hash(v.previous_qualification_digest))return false;
    for(const k of listKeys)if(!Array.isArray(v[k]) || v[k].length>(k==='thread_refs'?1024:k==='accepted_digests' || k==='retired_digests'?256:32)
      || v[k].some(x=>k==='thread_refs'?!/^backend-thread:[a-f0-9]{64}$/.test(x):!hash(x))
      || new Set(v[k]).size!==v[k].length || v[k].some((x,i)=>i>0 && v[k][i-1]>=x))return false;
    if(v.accepted_digests.length+v.retired_digests.length===0)return false;
    const {qualification_digest,...material}=v;return digestValue(material)===qualification_digest;
  }catch{return false;}
}
export function validPrivateHistoryQualifications(record) {
  try {
    const history=record.history_qualifications;
    if(!Array.isArray(history) || history.length>MAX_HISTORY_QUALIFICATIONS
      || history.some((v,i)=>!validPrivateHistoryQualification(v)
        || v.previous_qualification_digest!==(i?history[i-1].qualification_digest:null))
      || new Set(history.map(v=>v.qualification_id)).size!==history.length)return false;
    const accepted=new Set(record.accepted_turns.map(row=>digestValue(originalAccepted(row)))),retired=new Set(record.retired_turns.map(digestValue)),
      handoffs=new Set(record.continuation_handoffs.map(row=>row.handoff.handoff_digest)),origins=new Set(record.source_origins.map(digestValue)),
      threads=new Set(record.thread_ids.map(t=>`backend-thread:${digestValue(t)}`));
    return history.every(v=>v.accepted_digests.every(x=>accepted.has(x)) && v.retired_digests.every(x=>retired.has(x))
      && v.handoff_digests.every(x=>handoffs.has(x)) && v.origin_digests.every(x=>origins.has(x)) && v.thread_refs.every(x=>threads.has(x)));
  }catch{return false;}
}
export function materializePrivateHistoryQualification(record,coverage,proof,qualification_id) {
  if(!plainOriginData(record) || !recoveryHistoryBatchMatches(proof,coverage) || coverage.private_record_digest!==record.record_digest
    || record.schema_version!==QUALIFIED_HISTORY_RECOVERY_SCHEMA || !hash(qualification_id)
    || !validPrivateHistoryQualifications(record) || record.history_qualifications.length>=MAX_HISTORY_QUALIFICATIONS)
    throw Error('windows-client.history-qualification-unverified');
  const sort=list=>list.sort(),material={schema_version:PRIVATE_HISTORY_QUALIFICATION_SCHEMA,qualification_id,
    previous_qualification_digest:record.history_qualifications.at(-1)?.qualification_digest??null,
    original_private_record_digest:record.record_digest,coverage_digest:coverage.coverage_digest,batch_id:proof.batch_id,batch_digest:proof.batch_digest,
    connection_epoch_digest:proof.connection_epoch_digest,gateway_core_digest:proof.gateway_core_digest,gateway_revision:proof.revision,
    basis_history_digest:digestValue({threads:record.thread_ids,accepted:record.accepted_turns,retired:record.retired_turns,
      staged:record.continuation_handoffs,origins:record.source_origins,pending:record.pending_turn,ack:record.pending_acknowledgement,steer:record.pending_steer}),
    thread_refs:sort(record.thread_ids.map(t=>`backend-thread:${digestValue(t)}`)),accepted_digests:sort(record.accepted_turns.map(digestValue)),
    retired_digests:sort(record.retired_turns.map(digestValue)),handoff_digests:sort(record.continuation_handoffs.map(row=>row.handoff.handoff_digest)),
    origin_digests:sort(record.source_origins.map(digestValue)),source_profiles_digest:digestValue(record.source_origins.map(row=>({
      handoff_digest:row.handoff_digest,profile:row.decision_profile_digest,receipt:row.source_receipt_digest,request:row.source_request_digest}))),
    historical:true,admission:'held',authority_effect:'none'};
  const value={...material,qualification_digest:digestValue(material)};
  if(!validPrivateHistoryQualification(value))throw Error('windows-client.history-qualification-unverified');return freezeResult(value);
}
// Integrity-only immutable, bounded historical chain. Reopen always remains
// held; tombstones preserve original association, never live eligibility.
// Open Questions: R.3c actual settlement and installed/native qualification.
