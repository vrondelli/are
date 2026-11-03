import {digestValue,freezeResult} from './canonical.mjs';
import {plainOriginData} from './private-origin-association.mjs';
import {validPrivateHistoryWriterSuccess} from './private-history-writer-success.mjs';
export const GATEWAY_RECOVERY_HISTORY_FINISH='cyberalchemy/gateway/recoveryHistoryBatch/finish';
export const GATEWAY_RECOVERY_HISTORY_FINISH_ACK_GET='cyberalchemy/gateway/recoveryHistoryBatch/finishAck/get';
const hash=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const exact=(v,keys)=>plainOriginData(v) && Reflect.ownKeys(v).sort().join(',')===[...keys].sort().join(',');
const finishKeys=['schema_version','finish_id','writer_success_digest','confirmation_digest','reservation_digest',
  'private_record_digest','connection_epoch_digest','delivery_sequence','historical','admission','authority_effect','finish_receipt_digest'];
const ackKeys=['schema_version','finish_id','finish_receipt_digest','connection_epoch_digest','delivery_sequence',
  'acknowledged_through','acknowledged','historical','admission','authority_effect','acknowledgement_digest'];
const queryKeys=['finish_id','finish_receipt_digest','connection_epoch_digest'];
export function validHistoryFinishReceipt(v) {
  try {
    if(!exact(v,finishKeys) || v.schema_version!=='are.gateway-history-finish/v1' || v.historical!==true || v.admission!=='held'
      || v.authority_effect!=='none' || !Number.isSafeInteger(v.delivery_sequence) || v.delivery_sequence<1
      || !finishKeys.filter(k=>k.endsWith('_digest') || k.endsWith('_id')).every(k=>hash(v[k]))
      || Buffer.byteLength(JSON.stringify(v))>4096)return false;
    const {finish_receipt_digest,...m}=v;return digestValue(m)===finish_receipt_digest;
  }catch{return false;}
}
export function historyFinishMatches(v,success) {
  return validHistoryFinishReceipt(v) && validPrivateHistoryWriterSuccess(success)
    && ['finish_id','confirmation_digest','reservation_digest','private_record_digest','connection_epoch_digest'].every(k=>v[k]===success[k])
    && v.writer_success_digest===digestValue(success);
}
export function materializeHistoryFinish(success,sequence) {
  if(!validPrivateHistoryWriterSuccess(success) || !Number.isSafeInteger(sequence) || sequence<1)throw Error('history-finish.unverified');
  const m={schema_version:'are.gateway-history-finish/v1',finish_id:success.finish_id,writer_success_digest:digestValue(success),
    confirmation_digest:success.confirmation_digest,reservation_digest:success.reservation_digest,private_record_digest:success.private_record_digest,
    connection_epoch_digest:success.connection_epoch_digest,delivery_sequence:sequence,historical:true,admission:'held',authority_effect:'none'};
  return freezeResult({...m,finish_receipt_digest:digestValue(m)});
}
export function historyFinishAckQuery(finish) {
  if(!validHistoryFinishReceipt(finish))throw Error('history-finish.query-invalid');
  return freezeResult(Object.fromEntries(queryKeys.map(k=>[k,finish[k]])));
}
export function validHistoryFinishAckQuery(v) {
  try{return exact(v,queryKeys) && Object.values(v).every(hash);}catch{return false;}
}
export function validHistoryFinishAck(v) {
  try {
    if(!exact(v,ackKeys) || v.schema_version!=='are.gateway-history-finish-ack/v1' || v.acknowledged!==true || v.historical!==true
      || v.admission!=='held' || v.authority_effect!=='none' || !Number.isSafeInteger(v.delivery_sequence) || v.delivery_sequence<1
      || !Number.isSafeInteger(v.acknowledged_through) || v.acknowledged_through<v.delivery_sequence
      || !ackKeys.filter(k=>k.endsWith('_digest') || k.endsWith('_id')).every(k=>hash(v[k]))
      || Buffer.byteLength(JSON.stringify(v))>4096)return false;
    const {acknowledgement_digest,...m}=v;return digestValue(m)===acknowledgement_digest;
  }catch{return false;}
}
export function historyFinishAckMatches(v,finish) {
  return validHistoryFinishAck(v) && validHistoryFinishReceipt(finish)
    && [...queryKeys,'delivery_sequence'].every(k=>v[k]===finish[k]);
}
export function materializeHistoryFinishAck(finish,through) {
  if(!validHistoryFinishReceipt(finish) || !Number.isSafeInteger(through) || through<finish.delivery_sequence)throw Error('history-finish.ack-unverified');
  const m={schema_version:'are.gateway-history-finish-ack/v1',...historyFinishAckQuery(finish),delivery_sequence:finish.delivery_sequence,
    acknowledged_through:through,acknowledged:true,historical:true,admission:'held',authority_effect:'none'};
  return freezeResult({...m,acknowledgement_digest:digestValue(m)});
}
// Integrity-only wire joins. Success authentication, physical/source fences,
// durable exact delivery and ACK remain the actual gateway's responsibility.
// Open Questions: verified owner release and separately held reconnect.
