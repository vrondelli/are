import {digestValue,freezeResult} from './canonical.mjs';
import {COMPLETE_HISTORY_COVERAGE_SCHEMA,validPrivateHistoryCoverage} from './private-history-coverage.mjs';
import {plainOriginData} from './private-origin-association.mjs';

export const GATEWAY_RECOVERY_HISTORY_BATCH_GET='cyberalchemy/gateway/recoveryHistoryBatch/get';
export const GATEWAY_RECOVERY_HISTORY_BATCH_CHECK='cyberalchemy/gateway/recoveryHistoryBatch/check';
export const RECOVERY_HISTORY_BATCH_SCHEMA='are.gateway-recovery-history-batch/v1';
const hash=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const exact=(v,keys)=>v && typeof v==='object' && Reflect.ownKeys(v).sort().join(',')===[...keys].sort().join(',');
const proofKeys=['schema_version','batch_id','coverage_digest','private_record_digest','connection_epoch_digest',
  'gateway_core_digest','revision','thread_histories','accepted','retired','staged','historical','authority_effect','batch_digest'];
export function validRecoveryBatchQuery(v) {
  return validPrivateHistoryCoverage(v) && v.schema_version===COMPLETE_HISTORY_COVERAGE_SCHEMA;
}
export function recoveryBatchCheckQuery(proof) {
  if(!validRecoveryHistoryBatch(proof))throw Error('recovery-history.batch-unverified');
  return freezeResult({batch_id:proof.batch_id,batch_digest:proof.batch_digest,connection_epoch_digest:proof.connection_epoch_digest});
}
export function validRecoveryBatchCheck(v) {
  try{return plainOriginData(v) && exact(v,['batch_id','batch_digest','connection_epoch_digest']) && Object.values(v).every(hash);}catch{return false;}
}
export function validRecoveryHistoryBatch(v) {
  try {
    if(!plainOriginData(v) || !exact(v,proofKeys) || v.schema_version!==RECOVERY_HISTORY_BATCH_SCHEMA
      || v.historical!==true || v.authority_effect!=='none' || !Number.isSafeInteger(v.revision) || v.revision<1
      || !['batch_id','coverage_digest','private_record_digest','connection_epoch_digest','gateway_core_digest','batch_digest'].every(k=>hash(v[k]))
      || Buffer.byteLength(JSON.stringify(v))>262144)return false;
    if(!Array.isArray(v.thread_histories) || v.thread_histories.length>1024 || v.thread_histories.some(r=>
      !exact(r,['thread_ref','response_digest']) || !/^backend-thread:[a-f0-9]{64}$/.test(r.thread_ref??'') || !hash(r.response_digest))
      || new Set(v.thread_histories.map(r=>r.thread_ref)).size!==v.thread_histories.length)return false;
    for(const kind of ['accepted','retired','staged']) {
      const keys=kind==='accepted'?['record_digest','request_key','history_digest','semantic_checkpoint_digest','terminal_status']
        :kind==='retired'?['record_digest','request_key','history_digest']:['record_digest','handoff_digest','origin_checkpoint_digest'];
      if(!Array.isArray(v[kind]) || v[kind].length>(kind==='staged'?32:256) || v[kind].some(row=>!exact(row,keys)
        || keys.filter(k=>k.endsWith('_digest')).some(k=>!hash(row[k]))
        || kind!=='staged' && (typeof row.request_key!=='string' || !row.request_key || Buffer.byteLength(row.request_key)>256)
        || kind==='accepted' && !['completed','failed','interrupted'].includes(row.terminal_status)))return false;
      if(new Set(v[kind].map(row=>row.record_digest)).size!==v[kind].length)return false;
    }
    const {batch_digest,...material}=v;return digestValue(material)===batch_digest;
  }catch{return false;}
}
export function materializeRecoveryHistoryBatch(fields) {
  const material={schema_version:RECOVERY_HISTORY_BATCH_SCHEMA,...fields,historical:true,authority_effect:'none'};
  const v={...material,batch_digest:digestValue(material)};
  if(!validRecoveryHistoryBatch(v))throw Error('recovery-history.batch-unverified');return freezeResult(v);
}
export function recoveryHistoryBatchMatches(proof,coverage) {
  if(!validRecoveryHistoryBatch(proof) || !validRecoveryBatchQuery(coverage)
    || proof.coverage_digest!==coverage.coverage_digest || proof.private_record_digest!==coverage.private_record_digest
    || proof.connection_epoch_digest!==coverage.current_connection_epoch_digest || proof.thread_histories.length!==coverage.thread_ids.length
    || coverage.thread_ids.some(t=>!proof.thread_histories.some(r=>r.thread_ref===`backend-thread:${digestValue(t)}`)))return false;
  return ['accepted','retired','staged'].every(kind=>proof[kind].length===coverage[kind].length
    && coverage[kind].every(row=>proof[kind].filter(p=>p.record_digest===row.record_digest
      && p[kind==='staged'?'handoff_digest':'request_key']===row[kind==='staged'?'handoff_digest':'request_key']).length===1));
}
// Integrity-only wire evidence. Actual private branded capture, fixed source
// verification and live process-local batch/check remain mandatory; no release.
// Open Questions: R.3 exact private writer/CAS recovery and native qualification.
