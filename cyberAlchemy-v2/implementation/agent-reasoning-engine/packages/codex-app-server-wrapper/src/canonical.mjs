import {createHash} from "node:crypto";

import {
  canonicalJson,
  canonicalizeJson,
  deepFreeze,
} from "../../intent-route-resolver/index.mjs";
// This wrapper already imports Node crypto. Use the existing exact-parity
// Node text utility; it preserves the portable lone-surrogate convention.
import {nativeSha256HexText as sha256HexText} from '../../intent-route-resolver/src/native-sha256.mjs';

export {canonicalJson, canonicalizeJson, deepFreeze, sha256HexText};

export function digestValue(value) {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

// Pure Node-side working-space optimization, NOT an ownership/proof issuer.
// Session owners use this only on their complete immutable JSON projection.
// No complete normalized clone or complete encoded session is allocated.
export const FROZEN_JSON_DIGEST_WORKING_BYTES = 128 * 1024;
const fixedJsonStringify=JSON.stringify;
function assertFrozenJsonEncoder(){
  if(JSON.stringify!==fixedJsonStringify || Object.hasOwn(Object.prototype,'toJSON')
    || Object.hasOwn(Array.prototype,'toJSON'))throw Error('canonical.frozen-json-encoder-drift');
}
export function digestFrozenJsonValue(value) {
  assertFrozenJsonEncoder();
  const hash=createHash('sha256'),ancestors=new Set();let keyBytes=0,encodedBytes=0;
  // Batch small punctuation/key updates within the EXISTING working-space
  // reservation. No complete encoding, memoized digest or currentness result
  // is retained: every call still visits and hashes the entire immutable value.
  const pending=Buffer.allocUnsafe(32768);let pendingBytes=0;
  const flush=()=>{if(pendingBytes){hash.update(pending.subarray(0,pendingBytes));pendingBytes=0;}};
  const emit=text=>{
    const bytes=Buffer.byteLength(text);
    if(bytes>pending.length)throw Error('canonical.frozen-json-workspace-limit');
    if(pendingBytes+bytes>pending.length)flush();
    if(pending.write(text,pendingBytes,bytes,'utf8')!==bytes)throw Error('canonical.frozen-json-data-required');
    pendingBytes+=bytes;encodedBytes+=bytes;
  };
  function string(text){
    if(text.length<=2048){emit(fixedJsonStringify(text));return;}
    emit('"');
    for(let start=0;start<text.length;){
      let end=Math.min(start+2048,text.length);
      if(end<text.length && text.charCodeAt(end-1)>=0xd800 && text.charCodeAt(end-1)<=0xdbff
        && text.charCodeAt(end)>=0xdc00 && text.charCodeAt(end)<=0xdfff)end--;
      emit(fixedJsonStringify(text.slice(start,end)).slice(1,-1));start=end;
    }
    emit('"');
  }
  const data=(node,key)=>{
    const d=Object.getOwnPropertyDescriptor(node,key);
    if(!d || !Object.hasOwn(d,'value'))throw Error('canonical.frozen-json-data-required');
    return d.value;
  };
  const indexKey=key=>/^(0|[1-9][0-9]*)$/.test(key) && Number(key)<4294967295
    && String(Number(key))===key;
  function visit(node,depth){
    if(node===null){emit('null');return;}
    if(typeof node==='string'){string(node);return;}
    if(typeof node==='boolean'){emit(node?'true':'false');return;}
    if(typeof node==='number' && Number.isFinite(node)){emit(fixedJsonStringify(node));return;}
    if(typeof node!=='object' || depth>64 || !Object.isFrozen(node) || ancestors.has(node)
      || Object.getOwnPropertySymbols(node).length)throw Error('canonical.frozen-json-data-required');
    ancestors.add(node);
    if(Array.isArray(node)){
      if(Object.getPrototypeOf(node)!==Array.prototype)throw Error('canonical.frozen-json-data-required');
      emit('[');for(let i=0;i<node.length;i++){if(i)emit(',');visit(data(node,String(i)),depth+1);}emit(']');
    }else{
      const proto=Object.getPrototypeOf(node);
      if(proto!==Object.prototype && proto!==null)throw Error('canonical.frozen-json-data-required');
      const keys=[];let charge=0;
      for(const key in node){
        if(!Object.hasOwn(node,key))continue;
        if(key==='__proto__')throw Error('canonical.frozen-json-data-required');
        charge+=24+2*Buffer.byteLength(key);
        if(keyBytes+charge>32768)throw Error('canonical.frozen-json-workspace-limit');
        keys.push(key);
      }
      keyBytes+=charge;
      // Match JSON.stringify(canonicalizeJson): array-index properties retain
      // numeric enumeration order even though other keys are sorted lexically.
      keys.sort((a,b)=>indexKey(a)?indexKey(b)?Number(a)-Number(b):-1
        :indexKey(b)?1:a<b?-1:a>b?1:0);
      emit('{');for(let i=0;i<keys.length;i++){
        if(i)emit(',');string(keys[i]);emit(':');visit(data(node,keys[i]),depth+1);
      }emit('}');keyBytes-=charge;
    }
    ancestors.delete(node);
  }
  visit(value,0);
  flush();
  return Object.freeze({digest:hash.digest('hex'),encoded_bytes:encodedBytes,
    working_bytes:FROZEN_JSON_DIGEST_WORKING_BYTES});
}

// Pure immutable-value calculation only. No journal/source/currentness result
// is cached, and the weak slot cannot keep an obsolete session graph alive.
export const FROZEN_JSON_DIGEST_MEMO_BYTES=1024;
export function createFrozenJsonDigestMemo(){
  let previous=null,result=null;
  return Object.freeze({
    digest(value){
      assertFrozenJsonEncoder();
      if(previous!==null && previous.deref()===value)return result;
      const next=digestFrozenJsonValue(value);
      previous=value!==null && typeof value==='object'?new WeakRef(value):null;
      result=next;return next;
    },
    clear(){previous=null;result=null;}
  });
}

export function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function nonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

export function uniqueStrings(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(nonEmptyString).map((item) => item.trim()))].sort();
}

export function freezeResult(value) {
  return deepFreeze(canonicalizeJson(value));
}

export function fail(stage, reasonCodes, residue = []) {
  return freezeResult({
    schema_version: "are.codex-wrapper-failure/v1",
    ok: false,
    stage,
    reason_codes: [...new Set(reasonCodes)].sort(),
    residue,
    authority_effect: "none",
  });
}
