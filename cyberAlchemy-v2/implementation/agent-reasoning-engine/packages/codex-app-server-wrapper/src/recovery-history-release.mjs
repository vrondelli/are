import {createHmac,timingSafeEqual} from 'node:crypto';
import {canonicalJson,digestValue,freezeResult} from './canonical.mjs';
import {plainOriginData} from './private-origin-association.mjs';
import {validHistorySettlementKey,validPrivateHistoryWriterSuccess} from './private-history-writer-success.mjs';
import {validHistoryFinishAck} from './recovery-history-finish.mjs';
export const GATEWAY_RECOVERY_HISTORY_RELEASE='cyberalchemy/gateway/recoveryHistoryBatch/release';
export const GATEWAY_RECOVERY_HISTORY_RELEASE_ACK_GET='cyberalchemy/gateway/recoveryHistoryBatch/releaseAck/get';
export const HISTORY_RELEASE_REQUEST_SCHEMA='are.private-history-release-request/v1';
const hash=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const exact=(v,keys)=>plainOriginData(v) && Reflect.ownKeys(v).sort().join(',')===[...keys].sort().join(',');
const allowed=['qualification-in-flight','restored-accepted-history','restored-qualified-history','restored-retired-history'];
const causes=v=>Array.isArray(v) && v.length>=2 && v.length<=4 && v.includes('qualification-in-flight')
  && v.every((k,i)=>allowed.includes(k) && (!i || v[i-1]<k));
const common=['release_id','finish_id','finish_receipt_digest','finish_acknowledgement_digest','reservation_digest',
  'confirmation_digest','qualification_id','qualification_digest','private_record_digest','private_commit_identity_digest',
  'private_process_digest','batch_digest','connection_epoch_digest'];
const requestKeys=['schema_version',...common,'writer_success_digest','release_causes','historical','admission','authority_effect','release_authentication'];
const receiptKeys=['schema_version',...common,'release_request_digest','release_causes','delivery_sequence','historical','admission','authority_effect','release_digest'];
const ackKeys=['schema_version','release_id','release_digest','private_record_digest','connection_epoch_digest','release_causes',
  'delivery_sequence','acknowledged_through','released','release_scope','historical','admission','authority_effect','acknowledgement_digest'];
const queryKeys=['release_id','release_digest','connection_epoch_digest'];
export function validHistoryReleaseRequest(v) {
  try{return exact(v,requestKeys) && v.schema_version===HISTORY_RELEASE_REQUEST_SCHEMA && v.admission==='release-pending'
    && v.historical===true && v.authority_effect==='none' && causes(v.release_causes)
    && [...common,'writer_success_digest','release_authentication'].every(k=>hash(v[k])) && Buffer.byteLength(JSON.stringify(v))<=4096;}catch{return false;}
}
export function historyReleaseRequestMatches(v,success,ack,expectedCauses) {
  return validHistoryReleaseRequest(v) && validPrivateHistoryWriterSuccess(success) && validHistoryFinishAck(ack)
    && common.filter(k=>!['release_id','finish_receipt_digest','finish_acknowledgement_digest'].includes(k)).every(k=>v[k]===success[k])
    && v.writer_success_digest===digestValue(success) && v.finish_id===ack.finish_id && v.finish_receipt_digest===ack.finish_receipt_digest
    && v.finish_acknowledgement_digest===ack.acknowledgement_digest && v.connection_epoch_digest===ack.connection_epoch_digest
    && causes(expectedCauses) && canonicalJson(v.release_causes)===canonicalJson(expectedCauses);
}
export function verifyHistoryReleaseRequest(v,key,success,ack,expectedCauses) {
  if(!validHistorySettlementKey(key) || !historyReleaseRequestMatches(v,success,ack,expectedCauses))return false;
  const {release_authentication,...m}=v;
  return timingSafeEqual(createHmac('sha256',key).update(canonicalJson(m)).digest(),Buffer.from(release_authentication,'hex'));
}
export function validHistoryReleaseReceipt(v) {
  try {
    if(!exact(v,receiptKeys) || v.schema_version!=='are.gateway-history-release/v1' || v.admission!=='held' || v.historical!==true
      || v.authority_effect!=='none' || !causes(v.release_causes) || !Number.isSafeInteger(v.delivery_sequence) || v.delivery_sequence<1
      || [...common,'release_request_digest','release_digest'].some(k=>!hash(v[k])) || Buffer.byteLength(JSON.stringify(v))>4096)return false;
    const {release_digest,...m}=v;return digestValue(m)===release_digest;
  }catch{return false;}
}
export function historyReleaseMatches(v,request) {
  return validHistoryReleaseReceipt(v) && validHistoryReleaseRequest(request) && common.every(k=>v[k]===request[k])
    && v.release_request_digest===digestValue(request) && canonicalJson(v.release_causes)===canonicalJson(request.release_causes);
}
export function materializeHistoryRelease(request,sequence) {
  if(!validHistoryReleaseRequest(request) || !Number.isSafeInteger(sequence) || sequence<1)throw Error('history-release.unverified');
  const m={schema_version:'are.gateway-history-release/v1',...Object.fromEntries(common.map(k=>[k,request[k]])),release_request_digest:digestValue(request),
    release_causes:request.release_causes,delivery_sequence:sequence,historical:true,admission:'held',authority_effect:'none'};
  return freezeResult({...m,release_digest:digestValue(m)});
}
export function historyReleaseAckQuery(receipt) {
  if(!validHistoryReleaseReceipt(receipt))throw Error('history-release.query-invalid');
  return freezeResult(Object.fromEntries(queryKeys.map(k=>[k,receipt[k]])));
}
export function validHistoryReleaseAckQuery(v) {
  try{return exact(v,queryKeys) && Object.values(v).every(hash);}catch{return false;}
}
export function validHistoryReleaseAck(v) {
  try {
    if(!exact(v,ackKeys) || v.schema_version!=='are.gateway-history-release-ack/v1' || v.released!==true
      || v.release_scope!=='recovered-history-only' || v.historical!==true || v.admission!=='released' || v.authority_effect!=='none'
      || !causes(v.release_causes) || !Number.isSafeInteger(v.delivery_sequence) || v.delivery_sequence<1
      || !Number.isSafeInteger(v.acknowledged_through) || v.acknowledged_through<v.delivery_sequence
      || [...queryKeys,'private_record_digest','acknowledgement_digest'].some(k=>!hash(v[k])) || Buffer.byteLength(JSON.stringify(v))>4096)return false;
    const {acknowledgement_digest,...m}=v;return digestValue(m)===acknowledgement_digest;
  }catch{return false;}
}
export function historyReleaseAckMatches(v,receipt) {
  return validHistoryReleaseAck(v) && validHistoryReleaseReceipt(receipt) && [...queryKeys,'private_record_digest','delivery_sequence'].every(k=>v[k]===receipt[k])
    && canonicalJson(v.release_causes)===canonicalJson(receipt.release_causes);
}
export function materializeHistoryReleaseAck(receipt,through) {
  if(!validHistoryReleaseReceipt(receipt) || !Number.isSafeInteger(through) || through<receipt.delivery_sequence)throw Error('history-release.ack-unverified');
  const m={schema_version:'are.gateway-history-release-ack/v1',...historyReleaseAckQuery(receipt),private_record_digest:receipt.private_record_digest,
    release_causes:receipt.release_causes,delivery_sequence:receipt.delivery_sequence,acknowledged_through:through,released:true,
    release_scope:'recovered-history-only',historical:true,admission:'released',authority_effect:'none'};
  return freezeResult({...m,acknowledgement_digest:digestValue(m)});
}
// Closed integrity projections are NOT authenticated ownership or approval.
// Signing remains inside the actual private successful commit constructor.
// Release applies only to verified restored-history causes in the same live
// connection. Durable original hold remains the separate restart fence.
// Open Questions: held reconnect qualification, trusted managed provisioning.
