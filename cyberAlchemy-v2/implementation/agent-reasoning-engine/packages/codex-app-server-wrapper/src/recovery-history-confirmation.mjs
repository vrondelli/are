import {digestValue,freezeResult} from './canonical.mjs';
import {plainOriginData} from './private-origin-association.mjs';
import {validRecoveryHistoryReservation} from './recovery-history-reservation.mjs';
export const GATEWAY_RECOVERY_HISTORY_CONFIRM='cyberalchemy/gateway/recoveryHistoryBatch/confirm';
export const RECOVERY_HISTORY_CONFIRMATION_SCHEMA='are.gateway-private-history-confirmation/v1';
const hash=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const queryKeys=['reservation_id','reservation_digest','qualification_id','private_record_digest','connection_epoch_digest'];
const keys=['schema_version',...queryKeys,'qualification_digest','batch_digest','private_owner_digest',
  'private_commit_identity_digest','physical_observation','historical','admission','authority_effect','confirmation_digest'];
const exact=(v,k)=>plainOriginData(v) && Reflect.ownKeys(v).sort().join(',')===[...k].sort().join(',');
export function validRecoveryHistoryConfirmationQuery(v) {
  try{return exact(v,queryKeys) && queryKeys.every(k=>hash(v[k]));}catch{return false;}
}
export function recoveryHistoryConfirmationQuery(reservation) {
  if(!validRecoveryHistoryReservation(reservation))throw Error('recovery-history.confirmation-input-invalid');
  return freezeResult(Object.fromEntries(queryKeys.map(k=>[k,k==='private_record_digest'
    ?reservation.candidate_private_record_digest:reservation[k]])));
}
export function validRecoveryHistoryConfirmation(v) {
  try {
    if(!exact(v,keys) || v.schema_version!==RECOVERY_HISTORY_CONFIRMATION_SCHEMA || v.physical_observation!==true
      || v.historical!==true || v.admission!=='held' || v.authority_effect!=='none' || Buffer.byteLength(JSON.stringify(v))>4096
      || !keys.filter(k=>k.endsWith('_id') || k.endsWith('_digest')).every(k=>hash(v[k])))return false;
    const {confirmation_digest,...material}=v;return digestValue(material)===confirmation_digest;
  }catch{return false;}
}
export function recoveryHistoryConfirmationMatches(v,reservation) {
  return validRecoveryHistoryConfirmation(v) && validRecoveryHistoryReservation(reservation)
    && queryKeys.every(k=>v[k]===(k==='private_record_digest'?reservation.candidate_private_record_digest:reservation[k]))
    && v.batch_digest===reservation.batch_digest;
}
export function materializeRecoveryHistoryConfirmation(reservation,observation) {
  if(!validRecoveryHistoryReservation(reservation)
    || !exact(observation,['private_owner_digest','private_commit_identity_digest','qualification_digest'])
    || !Object.values(observation).every(hash))throw Error('recovery-history.confirmation-unverified');
  const material={schema_version:RECOVERY_HISTORY_CONFIRMATION_SCHEMA,...recoveryHistoryConfirmationQuery(reservation),
    ...observation,batch_digest:reservation.batch_digest,physical_observation:true,historical:true,admission:'held',authority_effect:'none'};
  return freezeResult({...material,confirmation_digest:digestValue(material)});
}
// Integrity-only physical observation. No checksum or receipt releases HOLD.
// Open Questions: successful private CAS capability, FINISH/ACK, held reconnect.
