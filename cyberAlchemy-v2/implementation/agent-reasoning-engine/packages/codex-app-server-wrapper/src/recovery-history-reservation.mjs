import {digestValue,freezeResult} from './canonical.mjs';
import {plainOriginData} from './private-origin-association.mjs';
import {validRecoveryHistoryBatch,recoveryBatchCheckQuery} from './recovery-history-batch.mjs';

export const GATEWAY_RECOVERY_HISTORY_RESERVE='cyberalchemy/gateway/recoveryHistoryBatch/reserve';
export const RECOVERY_HISTORY_RESERVATION_SCHEMA='are.gateway-recovery-history-reservation/v1';
const hash=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const exact=(v,keys)=>v && typeof v==='object' && Reflect.ownKeys(v).sort().join(',')===[...keys].sort().join(',');
const queryKeys=['batch_id','batch_digest','connection_epoch_digest','candidate_private_record_digest','qualification_id'];
const keys=['schema_version','qualification_id','reservation_id','batch_id','batch_digest','coverage_digest',
  'original_private_record_digest','candidate_private_record_digest','connection_epoch_digest','gateway_core_digest',
  'revision','historical','admission','authority_effect','reservation_digest'];
export function validRecoveryHistoryReservationQuery(v) {
  try{return plainOriginData(v) && exact(v,queryKeys) && Object.values(v).every(hash);}catch{return false;}
}
export function recoveryHistoryReservationQuery(proof,selection) {
  if(!plainOriginData(selection) || !exact(selection,['candidate_private_record_digest','qualification_id']))
    throw Error('recovery-history.reservation-input-invalid');
  const {candidate_private_record_digest,qualification_id}=selection;
  const query={...recoveryBatchCheckQuery(proof),candidate_private_record_digest,qualification_id};
  if(!validRecoveryHistoryReservationQuery(query) || candidate_private_record_digest===proof.private_record_digest)
    throw Error('recovery-history.reservation-input-invalid');
  return freezeResult(query);
}
export function validRecoveryHistoryReservation(v) {
  try {
    if(!plainOriginData(v) || !exact(v,keys) || v.schema_version!==RECOVERY_HISTORY_RESERVATION_SCHEMA
      || v.historical!==true || v.admission!=='held' || v.authority_effect!=='none'
      || !Number.isSafeInteger(v.revision) || v.revision<1 || Buffer.byteLength(JSON.stringify(v))>4096
      || !keys.filter(k=>k.endsWith('_digest') || k.endsWith('_id')).every(k=>hash(v[k]))
      || v.original_private_record_digest===v.candidate_private_record_digest)return false;
    const {reservation_digest,...material}=v;return digestValue(material)===reservation_digest;
  }catch{return false;}
}
export function materializeRecoveryHistoryReservation(proof,query,reservation_id) {
  if(!validRecoveryHistoryBatch(proof) || !validRecoveryHistoryReservationQuery(query)
    || query.batch_id!==proof.batch_id || query.batch_digest!==proof.batch_digest
    || query.connection_epoch_digest!==proof.connection_epoch_digest)throw Error('recovery-history.reservation-unverified');
  const material={schema_version:RECOVERY_HISTORY_RESERVATION_SCHEMA,qualification_id:query.qualification_id,reservation_id,
    batch_id:proof.batch_id,batch_digest:proof.batch_digest,coverage_digest:proof.coverage_digest,
    original_private_record_digest:proof.private_record_digest,candidate_private_record_digest:query.candidate_private_record_digest,
    connection_epoch_digest:proof.connection_epoch_digest,gateway_core_digest:proof.gateway_core_digest,revision:proof.revision,
    historical:true,admission:'held',authority_effect:'none'};
  const result={...material,reservation_digest:digestValue(material)};
  if(!validRecoveryHistoryReservation(result))throw Error('recovery-history.reservation-unverified');
  return freezeResult(result);
}
export function recoveryHistoryReservationMatches(value,proof,query) {
  return validRecoveryHistoryReservation(value) && validRecoveryHistoryBatch(proof)
    && validRecoveryHistoryReservationQuery(query)
    && query.batch_id===proof.batch_id && query.batch_digest===proof.batch_digest
    && query.connection_epoch_digest===proof.connection_epoch_digest
    && ['batch_id','batch_digest','connection_epoch_digest','candidate_private_record_digest','qualification_id']
      .every(k=>value[k]===query[k])
    && value.original_private_record_digest===proof.private_record_digest && value.coverage_digest===proof.coverage_digest
    && value.gateway_core_digest===proof.gateway_core_digest && value.revision===proof.revision;
}
// Integrity-only durable HOLD. No checksum, timeout, ACK, reopen or uploaded
// candidate digest releases admission. This phase has no finish/release API.
// Open Questions: existing private writer/CAS v12 and fenced confirm/finish.
