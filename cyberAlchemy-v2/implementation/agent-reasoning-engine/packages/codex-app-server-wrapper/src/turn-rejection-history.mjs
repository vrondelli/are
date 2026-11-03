import {digestValue,freezeResult} from './canonical.mjs';
import {validTurnRejectionQuery,validTurnRejectionProof,turnRejectionMatches} from './turn-rejection-proof.mjs';
import {validNativeDispatchProvenance} from './native-dispatch-provenance.mjs';

export const GATEWAY_TURN_REJECTION_HISTORY_GET='cyberalchemy/gateway/turnRejectionHistory/get';
export const TURN_REJECTION_HISTORY_SCHEMA='are.gateway-turn-rejection-history/v1';
const queryKeys=['threadId','requestKey','requestBindingDigest','connectionEpochDigest','responseErrorDigest',
  'currentConnectionEpochDigest','rejectionDigest'];
const fields=['original_rejection','dispatch_provenance','current_connection_epoch_digest','session_snapshot_digest',
  'latest_thread_dispatch_ordinal'];
const keys=[...fields,'schema_version','snapshot_phase','historical','native_dispatched','authority_effect','history_digest'];
const hash=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
function data(value,names) {
  if(!value || typeof value!=='object' || ![Object.prototype,null].includes(Object.getPrototypeOf(value)))return null;
  const own=Reflect.ownKeys(value);if(own.length!==names.length || own.some(key=>!names.includes(key)))return null;
  const result={};for(const key of names){const descriptor=Object.getOwnPropertyDescriptor(value,key);
    if(!descriptor || !Object.hasOwn(descriptor,'value'))return null;result[key]=descriptor.value;}
  return result;
}
export function validTurnRejectionHistoryQuery(value) {
  try {const q=data(value,queryKeys);if(!q)return false;
    const {currentConnectionEpochDigest,rejectionDigest,...original}=q;
    return hash(currentConnectionEpochDigest) && hash(rejectionDigest) && validTurnRejectionQuery(original);
  }catch{return false;}
}
// Historical outcome evidence only: not live admission, requalification,
// confirmation, native acceptance, or permission to clear/reissue any work.
export function validTurnRejectionHistory(value) {
  try {
    const p=data(value,keys);if(!p || p.schema_version!==TURN_REJECTION_HISTORY_SCHEMA || p.historical!==true
      || p.snapshot_phase!=='pre-response-history'
      || p.native_dispatched!==false || p.authority_effect!=='none' || !hash(p.history_digest)
      || !hash(p.current_connection_epoch_digest) || !hash(p.session_snapshot_digest)
      || !validTurnRejectionProof(p.original_rejection) || !validNativeDispatchProvenance(p.dispatch_provenance)
      || !Number.isSafeInteger(p.latest_thread_dispatch_ordinal)
      || p.latest_thread_dispatch_ordinal<p.dispatch_provenance.dispatch_ordinal)return false;
    const r=p.original_rejection,d=p.dispatch_provenance;
    if(r.consumer_id!==d.consumer_id || d.thread_ref!==`backend-thread:${digestValue(r.thread_id)}`
      || d.request_key_digest!==digestValue(r.request_key) || d.request_binding_digest!==r.request_binding_digest
      || d.connection_epoch_digest!==r.connection_epoch_digest || Buffer.byteLength(JSON.stringify(p))>8192)return false;
    const {history_digest,...material}=p;return digestValue(material)===history_digest;
  }catch{return false;}
}
export function materializeTurnRejectionHistory(input) {
  const selected=data(input,fields);if(!selected)throw Error('turn-rejection-history.invalid');
  if(!validTurnRejectionProof(selected.original_rejection) || !validNativeDispatchProvenance(selected.dispatch_provenance))
    throw Error('turn-rejection-history.invalid');
  const material={...selected,schema_version:TURN_REJECTION_HISTORY_SCHEMA,snapshot_phase:'pre-response-history',
    historical:true,native_dispatched:false,authority_effect:'none'};
  const result={...material,history_digest:digestValue(material)};
  if(!validTurnRejectionHistory(result))throw Error('turn-rejection-history.invalid');
  return freezeResult(result);
}
export function turnRejectionHistoryMatches(proof,query) {
  try {
    if(!validTurnRejectionHistory(proof) || !validTurnRejectionHistoryQuery(query))return false;
    const {currentConnectionEpochDigest,rejectionDigest,...original}=query;
    return turnRejectionMatches(proof.original_rejection,original)
      && proof.original_rejection.rejection_digest===rejectionDigest
      && proof.current_connection_epoch_digest===currentConnectionEpochDigest;
  }catch{return false;}
}
export function createGatewayTurnRejectionHistoryReader({rpc_client,current_connection_epoch_digest}={}) {
  if(!hash(current_connection_epoch_digest) || typeof rpc_client?.request!=='function' || typeof rpc_client?.inspect!=='function')
    throw Error('windows-client.history-reader-invalid');
  const assertCurrent=()=>{
    const state=rpc_client.inspect();if(state.closed!==false || state.failure || state.transport?.connected!==true
      || state.transport.failed || state.transport.closing)throw Error('windows-client.history-reader-unavailable');
  };
  return async query=>{
    if(!validTurnRejectionHistoryQuery(query) || query.currentConnectionEpochDigest!==current_connection_epoch_digest)
      throw Error('windows-client.history-reader-unverified');
    const expected=freezeResult(query);assertCurrent();
    const proof=await rpc_client.request(GATEWAY_TURN_REJECTION_HISTORY_GET,expected);assertCurrent();
    if(!turnRejectionHistoryMatches(proof,expected))throw Error('windows-client.history-reader-unverified');
    return freezeResult(proof);
  };
}
// Open Questions: accepted/native/staged history correlation and same-writer
// private requalification remain R.2/R.3 in the reviewed finishing DAG.
