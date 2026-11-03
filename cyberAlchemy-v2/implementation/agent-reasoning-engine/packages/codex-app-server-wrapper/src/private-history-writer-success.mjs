import {createHmac,timingSafeEqual} from 'node:crypto';
import {canonicalJson} from './canonical.mjs';
import {plainOriginData} from './private-origin-association.mjs';
import {validRecoveryHistoryConfirmation} from './recovery-history-confirmation.mjs';
export const PRIVATE_HISTORY_WRITER_SUCCESS_SCHEMA='are.private-history-writer-success/v1';
const hash=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const keys=['schema_version','finish_id','reservation_id','reservation_digest','qualification_id','qualification_digest',
  'private_record_digest','confirmation_digest','connection_epoch_digest','private_commit_identity_digest',
  'private_process_digest','batch_digest','successful_private_cas','historical','admission','authority_effect','writer_authentication'];
export const validHistorySettlementKey=v=>Buffer.isBuffer(v) && v.length===32;
export function validPrivateHistoryWriterSuccess(v) {
  try{return plainOriginData(v) && Reflect.ownKeys(v).sort().join(',')===[...keys].sort().join(',')
    && v.schema_version===PRIVATE_HISTORY_WRITER_SUCCESS_SCHEMA && v.successful_private_cas===true
    && v.historical===true && v.admission==='held' && v.authority_effect==='none'
    && keys.filter(k=>k.endsWith('_id') || k.endsWith('_digest') || k==='writer_authentication').every(k=>hash(v[k]))
    && Buffer.byteLength(JSON.stringify(v))<=4096;}catch{return false;}
}
export function privateWriterSuccessMatches(v,confirmation,processDigest) {
  return validPrivateHistoryWriterSuccess(v) && validRecoveryHistoryConfirmation(confirmation)
    && ['reservation_id','reservation_digest','qualification_id','qualification_digest','private_record_digest',
      'confirmation_digest','connection_epoch_digest','private_commit_identity_digest','batch_digest'].every(k=>v[k]===confirmation[k])
    && v.private_process_digest===processDigest;
}
export function verifyPrivateWriterSuccess(v,key,confirmation,processDigest) {
  if(!validHistorySettlementKey(key) || !privateWriterSuccessMatches(v,confirmation,processDigest))return false;
  const {writer_authentication,...material}=v,expected=createHmac('sha256',key).update(canonicalJson(material)).digest();
  return timingSafeEqual(expected,Buffer.from(writer_authentication,'hex'));
}
// No signing/materializing export. ONLY the actual private constructor mints
// writer-success evidence AFTER its successful original CAS and known physical
// confirmation. The separately provisioned 32-byte constructor key is NOT the
// resume token, RPC input, provider context, approval or an admission release.
// Open Questions: actual gateway FINISH/ACK/release, managed provisioning.
