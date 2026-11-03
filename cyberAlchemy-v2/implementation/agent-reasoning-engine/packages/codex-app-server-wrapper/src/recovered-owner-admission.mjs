import {createHmac,timingSafeEqual} from 'node:crypto';
import {canonicalJson,digestValue} from './canonical.mjs';
import {plainOriginData} from './private-origin-association.mjs';
import {validHistorySettlementKey} from './private-history-writer-success.mjs';
import {validHistoryReleaseAck} from './recovery-history-release.mjs';
export const RECOVERED_OWNER_ADMISSION_SCHEMA='are.recovered-owner-admission/v1';
const hash=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const keys=['schema_version','nonce','release_acknowledgement_digest','private_record_digest','private_process_digest',
  'connection_epoch_digest','message_digest','request_key_digest','owner_authentication'];
export function validRecoveredOwnerAdmission(v) {
  try{return plainOriginData(v) && Reflect.ownKeys(v).sort().join(',')===[...keys].sort().join(',')
    && v.schema_version===RECOVERED_OWNER_ADMISSION_SCHEMA && keys.slice(1).every(k=>hash(v[k]))
    && Buffer.byteLength(JSON.stringify(v))<=4096;}catch{return false;}
}
export function verifyRecoveredOwnerAdmission(v,key,message,requestKey,ack,processDigest,rootDigest) {
  if(!validRecoveredOwnerAdmission(v) || !validHistorySettlementKey(key) || !validHistoryReleaseAck(ack)
    || v.release_acknowledgement_digest!==ack.acknowledgement_digest || v.connection_epoch_digest!==ack.connection_epoch_digest
    || v.private_process_digest!==processDigest || v.private_record_digest!==rootDigest
    || v.message_digest!==digestValue(message) || v.request_key_digest!==digestValue(requestKey??null))return false;
  const {owner_authentication,...material}=v;
  return timingSafeEqual(createHmac('sha256',key).update(canonicalJson(material)).digest(),Buffer.from(owner_authentication,'hex'));
}
// No signing export. Actual private owner emits only after known release,
// genuine admission guards and exact current physical/source/connection fences.
// The gateway consumes each nonce once BEFORE semantic/provider/native paths.
// Open Questions: managed controller/CLI sender selection and native acceptance.
