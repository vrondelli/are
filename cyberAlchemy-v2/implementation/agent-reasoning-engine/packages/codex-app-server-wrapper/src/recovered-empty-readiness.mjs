import {digestValue,freezeResult} from './canonical.mjs';
import {plainOriginData} from './private-origin-association.mjs';
export const RECOVERED_EMPTY_READINESS_SCHEMA='are.gateway-owned-empty-recovery-runtime/v1';
const hashes=['creation_acceptance_digest','retention_binding_digest','native_history_digest',
  'connection_epoch_digest','session_snapshot_digest','recovered_admission_digest','proof_digest'];
const keys=['schema_version','thread_id','disposition','native_turn_count','historical','authority_effect',...hashes];
export function validRecoveredEmptyReadiness(v,threadId){
  try{return plainOriginData(v) && v!==null && !Array.isArray(v)
    && Reflect.ownKeys(v).length===keys.length && keys.every(k=>Object.hasOwn(v,k))
    && v.schema_version===RECOVERED_EMPTY_READINESS_SCHEMA && v.thread_id===threadId
    && typeof v.thread_id==='string' && v.thread_id.length>0 && v.thread_id===v.thread_id.trim()
    && Buffer.byteLength(v.thread_id)<=256 && v.disposition==='recovery-first-turn-ready'
    && v.native_turn_count===0 && v.historical===true && v.authority_effect==='none'
    && hashes.every(k=>/^[a-f0-9]{64}$/.test(v[k]??''))
    && digestValue(Object.fromEntries(Object.entries(v).filter(([k])=>k!=='proof_digest')))===v.proof_digest;
  }catch{return false;}
}
export function materializeRecoveredEmptyReadiness(fields){
  const m={schema_version:RECOVERED_EMPTY_READINESS_SCHEMA,...fields,disposition:'recovery-first-turn-ready',
    native_turn_count:0,historical:true,authority_effect:'none'};
  const v=freezeResult({...m,proof_digest:digestValue(m)});
  if(!validRecoveredEmptyReadiness(v,v.thread_id))throw Error('gateway.empty-recovery-proof-invalid');return v;
}
// Integrity-only projection from the actual owned native reader. A copy/seal
// cannot establish source ownership, authorize resume or qualify a model turn.
// Open Questions: subsequent resume/first-turn history and installed fault matrix
// remain in the finishing DAG.
