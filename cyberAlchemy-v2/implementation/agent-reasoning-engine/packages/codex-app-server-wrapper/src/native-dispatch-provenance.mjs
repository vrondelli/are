import {digestValue,freezeResult} from './canonical.mjs';

export const NATIVE_DISPATCH_PROVENANCE_SCHEMA='are.native-dispatch-provenance/v1';
const inputKeys=['consumer_id','thread_ref','request_key_digest','request_binding_digest','connection_epoch_digest','dispatch_sequence','dispatch_ordinal'];
const keys=[...inputKeys,'schema_version','authority_effect','provenance_digest'];
const digest=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
function closed(value,expected) {
  if(!value || typeof value!=='object' || ![Object.prototype,null].includes(Object.getPrototypeOf(value)))return false;
  const own=Reflect.ownKeys(value);
  return own.length===expected.length && own.every(key=>expected.includes(key)
    && Object.hasOwn(Object.getOwnPropertyDescriptor(value,key),'value'));
}
// Historical journal correlation only. A seal neither authenticates a caller
// nor qualifies a live connection, native acceptance, recovery or redispatch.
export function validNativeDispatchProvenance(value) {
  try {
    if(!closed(value,keys) || value.schema_version!==NATIVE_DISPATCH_PROVENANCE_SCHEMA
      || value.authority_effect!=='none' || value.consumer_id!=='codex:human-chat'
      || typeof value.thread_ref!=='string' || !/^backend-thread:[a-f0-9]{64}$/.test(value.thread_ref)
      || !['request_key_digest','request_binding_digest','connection_epoch_digest','provenance_digest'].every(key=>digest(value[key]))
      || !Number.isSafeInteger(value.dispatch_sequence) || value.dispatch_sequence<1
      || !Number.isSafeInteger(value.dispatch_ordinal) || value.dispatch_ordinal<1
      || Buffer.byteLength(JSON.stringify(value))>2048)return false;
    const {provenance_digest,...material}=value;
    return digestValue(material)===provenance_digest;
  }catch{return false;}
}
export function materializeNativeDispatchProvenance(input) {
  if(!closed(input,inputKeys))throw TypeError('gateway.native-dispatch-provenance-invalid');
  const material={...input,schema_version:NATIVE_DISPATCH_PROVENANCE_SCHEMA,authority_effect:'none'};
  const candidate={...material,provenance_digest:digestValue(material)};
  if(!validNativeDispatchProvenance(candidate))throw TypeError('gateway.native-dispatch-provenance-invalid');
  return freezeResult(candidate);
}
export function nativeDispatchProvenanceMatches(value,request,consumerId,backendAdapterId,lane) {
  try {
    if(!request || typeof request!=='object' || ![Object.prototype,null].includes(Object.getPrototypeOf(request))
      || !['method','request_key','binding_digest','thread_ref'].every(key=>{
        const descriptor=Object.getOwnPropertyDescriptor(request,key);return descriptor && Object.hasOwn(descriptor,'value');
      }) || typeof request.request_key!=='string' || !request.request_key || request.request_key!==request.request_key.trim()
      || Buffer.byteLength(request.request_key)>256)return false;
    return validNativeDispatchProvenance(value) && consumerId==='codex:human-chat'
    && backendAdapterId==='codex-app-server/v1' && lane==='interaction-bound' && request?.method==='turn/start'
    && value.consumer_id===consumerId && value.thread_ref===request.thread_ref
    && value.request_key_digest===digestValue(request.request_key)
    && value.request_binding_digest===request.binding_digest;
  }catch{return false;}
}
