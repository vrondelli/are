import {digestValue,freezeResult} from './canonical.mjs';
import {validNativeAcknowledgement} from './native-acknowledgement-contract.mjs';
import {validNativeDispatchProvenance} from './native-dispatch-provenance.mjs';

export const GATEWAY_NATIVE_TURN_HISTORY_GET='cyberalchemy/gateway/nativeTurnHistory/get';
export const NATIVE_TURN_HISTORY_SCHEMA='are.gateway-native-turn-history/v1';
const queryKeys=['threadId','requestKey','nativeTurnId','requestBindingDigest','promptSha256',
  'connectionEpochDigest','acknowledgementDigest','currentConnectionEpochDigest'];
const fields=['original_acknowledgement','dispatch_provenance','current_native_history',
  'current_connection_epoch_digest','session_snapshot_digest','latest_thread_dispatch_ordinal'];
const keys=[...fields,'schema_version','historical','snapshot_phase','authority_effect','history_digest'];
const hash=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string' && v.length>0 && v===v.trim() && Buffer.byteLength(v)<=256;
function data(value,names) {
  if(!value || typeof value!=='object' || ![Object.prototype,null].includes(Object.getPrototypeOf(value)))return null;
  const own=Reflect.ownKeys(value);if(own.length!==names.length || own.some(key=>!names.includes(key)))return null;
  const result={};for(const key of names){const d=Object.getOwnPropertyDescriptor(value,key);
    if(!d || !Object.hasOwn(d,'value'))return null;result[key]=d.value;}return result;
}
// Validate own data before invoking older leaf validators/canonicalization.
function plainTree(value,depth=0) {
  if(value===null || ['string','boolean','number'].includes(typeof value))return true;
  if(depth>4 || !value || typeof value!=='object' || ![Object.prototype,null].includes(Object.getPrototypeOf(value)))return false;
  const keys=Reflect.ownKeys(value);if(keys.length>32)return false;
  return keys.every(key=>{if(typeof key!=='string')return false;const d=Object.getOwnPropertyDescriptor(value,key);
    return d && Object.hasOwn(d,'value') && plainTree(d.value,depth+1);});
}
export function validNativeTurnHistoryQuery(value) {
  try{const q=data(value,queryKeys);return !!q && ['threadId','requestKey','nativeTurnId'].every(key=>id(q[key]))
    && queryKeys.filter(key=>!['threadId','requestKey','nativeTurnId'].includes(key)).every(key=>hash(q[key]));}catch{return false;}
}
export function validNativeTurnHistory(value) {
  try{
    const p=data(value,keys);if(!p || !plainTree(p) || p.schema_version!==NATIVE_TURN_HISTORY_SCHEMA
      || p.historical!==true || p.snapshot_phase!=='pre-response-history' || p.authority_effect!=='none'
      || ![p.history_digest,p.current_connection_epoch_digest,p.session_snapshot_digest].every(hash)
      || !validNativeAcknowledgement(p.original_acknowledgement) || !validNativeDispatchProvenance(p.dispatch_provenance)
      || !Number.isSafeInteger(p.latest_thread_dispatch_ordinal)
      || p.latest_thread_dispatch_ordinal<p.dispatch_provenance.dispatch_ordinal || Buffer.byteLength(JSON.stringify(p))>16384)return false;
    const a=p.original_acknowledgement,d=p.dispatch_provenance;
    if(d.consumer_id!=='codex:human-chat' || d.thread_ref!==a.model_entry_receipt.thread_ref
      || d.request_key_digest!==digestValue(a.request_key) || d.request_binding_digest!==a.request_binding_digest
      || d.connection_epoch_digest!==a.connection_epoch_digest)return false;
    const h=data(p.current_native_history,['kind','thread_ref','turn_ref','request_key_digest','request_digest',
      'history_response_digest','turn_status','observation_digest']);
    if(!h || h.kind!=='turn-history-verified' || h.thread_ref!==d.thread_ref || h.turn_ref!==digestValue(a.native_turn_id)
      || h.request_key_digest!==d.request_key_digest || h.request_digest!==d.request_binding_digest
      || !['completed','failed','interrupted'].includes(h.turn_status)
      || ![h.history_response_digest,h.observation_digest].every(hash))return false;
    const {observation_digest,...observation}=h,{history_digest,...material}=p;
    return digestValue(observation)===observation_digest && digestValue(material)===history_digest;
  }catch{return false;}
}
export function materializeNativeTurnHistory(input) {
  const selected=data(input,fields);if(!selected || !plainTree(selected))throw Error('native-turn-history.invalid');
  const material={...selected,schema_version:NATIVE_TURN_HISTORY_SCHEMA,historical:true,
    snapshot_phase:'pre-response-history',authority_effect:'none'};
  const result={...material,history_digest:digestValue(material)};
  if(!validNativeTurnHistory(result))throw Error('native-turn-history.invalid');return freezeResult(result);
}
export function nativeTurnHistoryMatches(proof,query) {
  if(!validNativeTurnHistory(proof) || !validNativeTurnHistoryQuery(query))return false;
  const a=proof.original_acknowledgement;
  return a.thread_id===query.threadId && a.request_key===query.requestKey && a.native_turn_id===query.nativeTurnId
    && a.request_binding_digest===query.requestBindingDigest && a.prompt_sha256===query.promptSha256
    && a.connection_epoch_digest===query.connectionEpochDigest && a.acknowledgement_digest===query.acknowledgementDigest
    && proof.current_connection_epoch_digest===query.currentConnectionEpochDigest;
}
export function createGatewayNativeTurnHistoryReader({rpc_client,current_connection_epoch_digest}={}) {
  if(!hash(current_connection_epoch_digest) || typeof rpc_client?.request!=='function' || typeof rpc_client?.inspect!=='function')
    throw Error('windows-client.native-history-reader-invalid');
  const assertCurrent=()=>{const s=rpc_client.inspect();if(s.closed!==false || s.failure || s.transport?.connected!==true
    || s.transport.failed || s.transport.closing)throw Error('windows-client.native-history-reader-unavailable');};
  return async query=>{
    if(!validNativeTurnHistoryQuery(query) || query.currentConnectionEpochDigest!==current_connection_epoch_digest)
      throw Error('windows-client.native-history-reader-unverified');
    const expected=freezeResult(query);assertCurrent();
    const result=await rpc_client.request(GATEWAY_NATIVE_TURN_HISTORY_GET,expected);assertCurrent();
    if(!nativeTurnHistoryMatches(result,expected))throw Error('windows-client.native-history-reader-unverified');
    return freezeResult(result);
  };
}
// Historical association with a current native capture, NOT live ACK/admission,
// automatic recovery confirmation, staged/source batch coverage or hold release.
// Open Questions: R.2c full coverage/currentness and R.3 private requalification.
