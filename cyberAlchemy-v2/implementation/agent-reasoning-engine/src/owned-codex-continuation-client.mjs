// Thin operator client for the existing owned host. No session discovery,
// route/meaning inference, uploaded owner proof, model turn, approval or retry.
import {STDIN_MAX_BYTES} from './bounded-stdin.mjs';
import {digestValue} from '../packages/codex-app-server-wrapper/src/canonical.mjs';
import {validInitialSemanticAnchor,validOriginatingSourceContext} from '../packages/codex-app-server-wrapper/src/completed-objective-origin.mjs';
const schema='are.owned-codex-continuation-request/v1';
export const ownedContinuationOperations=Object.freeze(['status','originate','stage-reply','abandon']);
const paths={status:'api/continuation/status',originate:'api/continuation/originate','stage-reply':'api/continuation/reply',abandon:'api/continuation/reconcile'};
const record=v=>v!==null && typeof v==='object' && !Array.isArray(v);
const exact=(v,keys)=>record(v) && Object.keys(v).sort().join(',')===[...keys].sort().join(',');
const id=v=>typeof v==='string' && v.trim()===v && v.length>0 && Buffer.byteLength(v)<=256;
const hash=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const action=v=>id(v.action_id) && typeof v.description==='string' && v.description.trim().length>0
  && Buffer.byteLength(v.description)<=2048 && id(v.authorization_ref) && validInitialSemanticAnchor(v.scope);
const hold=(operation,reason,outcome='not-sent')=>({schema_version:'are.owned-codex-continuation-result/v1',ok:false,
  operation:ownedContinuationOperations.includes(operation)?operation:null,kind:'held',reason_codes:[`owned-codex-continuation.${reason}`],
  outcome,inspect_required:outcome==='unknown',authority_effect:'none'});
export function ownedContinuationFailure(operation,reason) {return hold(operation,reason);}

function validInput(operation,input) {
  if(!ownedContinuationOperations.includes(operation) || !exact(input,['schema_version','connection','body'])
    || input.schema_version!==schema || Buffer.byteLength(JSON.stringify(input))>STDIN_MAX_BYTES
    || !exact(input.connection,['url','token']) || typeof input.connection.url!=='string'
    || typeof input.connection.token!=='string' || !/^[A-Za-z0-9_-]{8,128}$/.test(input.connection.token)
    || !record(input.body) || !id(input.body.thread_id))return false;
  let url;
  try {url=new URL(input.connection.url);}catch{return false;}
  if(url.protocol!=='http:' || !['127.0.0.1','[::1]'].includes(url.hostname) || !url.port || Number(url.port)<1
    || url.username || url.password || url.pathname!=='/' || url.search || url.hash || input.connection.url!==url.href)return false;
  if(operation==='status')return exact(input.body,['thread_id']);
  if(operation==='abandon')return exact(input.body,['thread_id','handoff_digest','admission_digest','disposition'])
    && hash(input.body.handoff_digest) && hash(input.body.admission_digest) && input.body.disposition==='abandon';
  if(operation==='originate')return exact(input.body,['thread_id','request_key','plan']) && id(input.body.request_key)
    && exact(input.body.plan,['options','next_action']) && Array.isArray(input.body.plan.options) && input.body.plan.options.length===1
    && exact(input.body.plan.next_action,['action_id','description','scope','authorization_ref']) && action(input.body.plan.next_action);
  return exact(input.body,['thread_id','handoff_digest','cwd','raw_reply','reply_request_id','semantic_assessment','continuation_plan']);
}

// Closed transport/integrity checks only. The real host still owns current
// routing, private durability and intent; this client does not become a router.
function validValue(operation,value,body) {
  if(operation==='status')return exact(value,['authority_effect','entries']) && Array.isArray(value.entries) && value.entries.length<=32
    && value.entries.every(row=>exact(row,['thread_id','handoff_digest','status','reply_staged','admission_digest','terminal_status','hold_reason'])
      && row.thread_id===body.thread_id && hash(row.handoff_digest) && ['active','consumed','replaced'].includes(row.status)
      && typeof row.reply_staged==='boolean' && (row.admission_digest===null || hash(row.admission_digest))
      && [null,'completed','failed','interrupted'].includes(row.terminal_status)
      && (row.hold_reason===null || typeof row.hold_reason==='string' && row.hold_reason.length<=256))
    && new Set(value.entries.map(row=>row.handoff_digest)).size===value.entries.length;
  if(operation==='stage-reply')return exact(value,['kind','handoff_digest','authority_effect']) && value.kind==='staged'
    && hash(value.handoff_digest) && value.handoff_digest===body.handoff_digest;
  if(operation==='abandon')return exact(value,['kind','handoff_digest','admission_digest','native_turn_interrupted',
    'successor_issued','already_non_actionable','authority_effect']) && value.kind==='abandoned'
    && value.handoff_digest===body.handoff_digest && value.admission_digest===body.admission_digest
    && value.native_turn_interrupted===false && value.successor_issued===false && typeof value.already_non_actionable==='boolean';
  if(!exact(value,['ok','kind','handoff','origin_digest','decision_kind','completion_scope','authority_effect'])
    || value.ok!==true || value.kind!=='originated' || !hash(value.origin_digest)
    || !['direct','gate'].includes(value.decision_kind) || value.completion_scope!=='native-turn-only')return false;
  const h=value.handoff;
  if(!exact(h,['schema_version','session_id','issued_request_id','source_request','source_receipt','next_action',
    'decision_profile_digest','handoff_digest','authority_effect']) || h.schema_version!=='are.cli-continuation-handoff/v1'
    || h.authority_effect!=='none' || !id(h.session_id) || !id(h.issued_request_id) || !hash(h.decision_profile_digest) || !hash(h.handoff_digest)
    || !exact(h.source_request,['raw_request','objective_kind','requested_effects','target_refs','constraints','evidence_refs','field_postures'])
    || !exact(h.source_receipt,['schema_version','session_id','request_id','request_digest','decision_profile_digest',
      'route_decision_digest','authority_effect','receipt_digest'])
    || h.source_receipt.schema_version!=='are.cli-route-receipt/v1' || h.source_receipt.authority_effect!=='none'
    || h.source_receipt.session_id!==h.session_id || h.source_receipt.request_id!==h.issued_request_id
    || h.source_receipt.decision_profile_digest!==h.decision_profile_digest
    || !['request_digest','decision_profile_digest','route_decision_digest','receipt_digest'].every(key=>hash(h.source_receipt[key]))
    || !validOriginatingSourceContext({schema_version:'are.request-context/v1',request_id:h.issued_request_id,...h.source_request})
    || h.source_receipt.request_digest!==digestValue(h.source_request)
    || !exact(h.next_action,['objective_id','action_id','description','scope','authorization_ref']) || !id(h.next_action.objective_id) || !action(h.next_action)
    || h.next_action.action_id!==body.plan.next_action.action_id
    || h.next_action.description!==body.plan.next_action.description
    || digestValue(h.next_action.scope)!==digestValue(body.plan.next_action.scope)
    || h.next_action.authorization_ref!==body.plan.next_action.authorization_ref)return false;
  const {handoff_digest,...material}=h;
  const {receipt_digest,...receipt}=h.source_receipt;
  return digestValue(material)===handoff_digest && digestValue(receipt)===receipt_digest;
}

export async function callOwnedCodexContinuation(operation,input,{fetch:request=globalThis.fetch,timeout_ms=10000}={}) {
  try {
    if(!validInput(operation,input) || typeof request!=='function' || !Number.isSafeInteger(timeout_ms) || timeout_ms<1 || timeout_ms>30000)
      return hold(operation,'input-invalid');
  }catch{return hold(operation,'input-invalid');}
  const selected=structuredClone(input);
  let response, bytes;
  try {
    response=await request(new URL(paths[operation],selected.connection.url),{method:'POST',redirect:'error',
      headers:{authorization:`Bearer ${selected.connection.token}`,'content-type':'application/json'},
      body:JSON.stringify(selected.body),signal:AbortSignal.timeout(timeout_ms)});
    if(!response.body)throw Error('body-missing');
    const reader=response.body.getReader(),chunks=[]; let total=0;
    try {
      for(;;){const {value,done}=await reader.read();if(done)break;total+=value.byteLength;
        if(total>STDIN_MAX_BYTES)throw Error('body-limit');chunks.push(Buffer.from(value));}
      bytes=Buffer.concat(chunks,total);
    }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  }catch{return hold(operation,'transport-unavailable',operation==='status'?'read-unavailable':'unknown');}
  let result;
  try {result=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
  catch{return hold(operation,'response-invalid',operation==='status'?'read-unavailable':'unknown');}
  try {
  // Withhold rather than edit a protected handoff or echo a reflected bearer.
  if(JSON.stringify(result).includes(selected.connection.token))
    return hold(operation,'response-invalid',operation==='status'?'read-unavailable':'unknown');
  if(response.status!==200 || !exact(result,['ok','value']) || result.ok!==true || !record(result.value)
    || result.value.authority_effect!=='none' || !validValue(operation,result.value,selected.body)) {
    if(result?.ok===false && typeof result.reason==='string' && result.reason.length<=128
      && /^(?:host-continuation|windows-client|gateway)\.[A-Za-z0-9.:-]+$/.test(result.reason)
      && !result.reason.includes(selected.connection.token))
      // Even a refusal can follow a durable rename with an uncertain fsync.
      // Never infer no mutation or offer automatic replay from HTTP status.
      return {...hold(operation,'owner-refused',operation==='status'?'held':'unknown'),owner_reason:result.reason};
    return hold(operation,'response-invalid',operation==='status'?'read-unavailable':'unknown');
  }
  return {schema_version:'are.owned-codex-continuation-result/v1',ok:true,operation,value:result.value,
    authority_effect:'none',model_turn_started:false};
  }catch{return hold(operation,'response-invalid',operation==='status'?'read-unavailable':'unknown');}
}
// Open Questions: native/installed qualification, operational semantic producer,
// alternate authenticated transport and complete-product acceptance remain in the finishing DAG.
