// Integrity/correlation only. The existing gateway and private owner must
// establish live same-connection provenance; an uploaded seal grants nothing.
import {digestValue,freezeResult,isRecord} from './canonical.mjs';
import {verifyCodexModelEntryReceipt} from './model-entry-receipt.mjs';
export const ACKNOWLEDGED_RECOVERY_SCHEMA='are.codex-windows-client-recovery/v9';
export const ACK_PREPARED_ACCEPTED_TURN_SCHEMA='are.codex-client-accepted-turn/v5';
export const ACK_CONTINUATION_ACCEPTED_TURN_SCHEMA='are.codex-client-accepted-turn/v6';
export const ACKNOWLEDGED_PREPARED_DIGEST_KEYS=Object.freeze(['native_turn_ref','acknowledgement_digest','connection_epoch_digest',
  'host_observation_digest','native_response_digest','binding_checkpoint_digest']);
const exact=(value,keys)=>isRecord(value) && Object.keys(value).sort().join(',')===[...keys].sort().join(',');
const id=v=>typeof v==='string' && v.length>0 && v===v.trim() && Buffer.byteLength(v)<=256;
const hash=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const keys=['schema_version','thread_id','request_key','native_turn_id','prompt_sha256','request_binding_digest',
  'host_observation','model_entry_receipt','connection_epoch_digest','authority_effect','acknowledgement_digest'];
export function validNativeAcknowledgement(value) {
  try {
    if(!exact(value,keys) || value.schema_version!=='are.codex-native-acknowledgement/v1' || value.authority_effect!=='none'
      || Buffer.byteLength(JSON.stringify(value))>8192 || ![value.thread_id,value.request_key,value.native_turn_id].every(id)
      || ![value.prompt_sha256,value.request_binding_digest,value.connection_epoch_digest,value.acknowledgement_digest].every(hash)
      || !verifyCodexModelEntryReceipt(value.model_entry_receipt,{request_binding_digest:value.request_binding_digest})
      || !Object.entries(value.model_entry_receipt).every(([key,item])=>!key.endsWith('_digest')
        || key==='plan_context_digest' && item===null || hash(item))
      || value.model_entry_receipt.source!=='direct'
      || value.model_entry_receipt.thread_ref!==`backend-thread:${digestValue(value.thread_id)}`)return false;
    const row=value.host_observation;
    if(!exact(row,['kind','thread_ref','turn_ref','request_key_digest','request_digest','response_digest','observation_digest'])
      || row.kind!=='turn-start-accepted' || row.thread_ref!==value.model_entry_receipt.thread_ref
      || row.turn_ref!==digestValue(value.native_turn_id) || row.request_key_digest!==digestValue(value.request_key)
      || row.request_digest!==value.request_binding_digest || ![row.response_digest,row.observation_digest].every(hash))return false;
    const {observation_digest,...observation}=row;
    const {acknowledgement_digest,...material}=value;
    return digestValue(observation)===observation_digest && digestValue(material)===acknowledgement_digest;
  }catch{return false;}
}
export function materializeNativeAcknowledgement(fields) {
  const material={schema_version:'are.codex-native-acknowledgement/v1',...fields,authority_effect:'none'};
  const value=freezeResult({...material,acknowledgement_digest:digestValue(material)});
  if(!validNativeAcknowledgement(value))throw Error('native-acknowledgement.invalid');
  return value;
}
export function nativeAcknowledgementMatches(value,intent) {
  return validNativeAcknowledgement(value) && value.thread_id===intent?.thread_id && value.request_key===intent.request_key
    && value.request_binding_digest===intent.request_binding_digest && value.prompt_sha256===intent.text_digest;
}
export function validPendingAcknowledgement(value,intent) {
  return exact(value,['schema_version','proof','status','hold_reason']) && value.schema_version==='are.codex-pending-acknowledgement/v1'
    && nativeAcknowledgementMatches(value.proof,intent) && (value.status==='awaiting-admission' && value.hold_reason===null
      || value.status==='held' && ['conflicting-acknowledgement','acknowledgement-admission-mismatch'].includes(value.hold_reason));
}
// Open Questions: A2 live checkpoint proof, A3 rendezvous and physical native
// qualification are owned by ARE-FINISHING-REVIEWED-DAG-2026-10-11.md.
