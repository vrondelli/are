import {digestValue,freezeResult} from './canonical.mjs';
import {stagedContinuationPacket,retainedContinuationBinding} from './client-continuation-state.mjs';
import {validNativeTurnHistoryQuery} from './native-turn-history.mjs';
import {validTurnRejectionHistoryQuery} from './turn-rejection-history.mjs';
import {ORIGIN_ASSOCIATED_RECOVERY_SCHEMA,validPrivateOriginAssociation} from './private-origin-association.mjs';
import {QUALIFIED_HISTORY_RECOVERY_SCHEMA} from './private-history-qualification.mjs';
import {continuationDispatchReference,validContinuationDispatchReference} from './prepared-continuation-contract.mjs';

export const PRIVATE_HISTORY_COVERAGE_SCHEMA='are.private-history-coverage/v1';
export const ORIGIN_HISTORY_COVERAGE_SCHEMA='are.private-history-coverage/v2';
export const COMPLETE_HISTORY_COVERAGE_SCHEMA='are.private-history-coverage/v3';
const hash=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string' && v.length>0 && v===v.trim() && Buffer.byteLength(v)<=256;
const optional=v=>v===null || hash(v);
const digest=v=>v===null || v===undefined?null:digestValue(v);
const keys=['schema_version','private_record_digest','current_connection_epoch_digest','accepted','retired','staged',
  'unsettled','owner_posture','owner_revision','historical','authority_effect','coverage_digest'];
function data(v,names) {
  if(!v || typeof v!=='object' || ![Object.prototype,null].includes(Object.getPrototypeOf(v)))return false;
  const own=Reflect.ownKeys(v);return own.length===names.length && own.every(key=>names.includes(key)
    && Object.hasOwn(Object.getOwnPropertyDescriptor(v,key),'value'));
}
function plainDataTree(v,depth=0,budget={left:10000}) {
  if(--budget.left<0 || depth>8)return false;
  if(v===null || ['string','number','boolean'].includes(typeof v))return true;
  if(!v || typeof v!=='object' || ![Object.prototype,null,Array.prototype].includes(Object.getPrototypeOf(v)))return false;
  const keys=Reflect.ownKeys(v);if(keys.length>(Array.isArray(v)?1025:32))return false;
  if(Array.isArray(v) && (keys.length!==v.length+1 || keys.some(key=>key!=='length'
    && (typeof key!=='string' || !/^(0|[1-9][0-9]*)$/.test(key) || Number(key)>=v.length))))return false;
  return keys.every(key=>{if(typeof key!=='string')return false;const d=Object.getOwnPropertyDescriptor(v,key);
    return d && Object.hasOwn(d,'value') && plainDataTree(d.value,depth+1,budget);});
}
// Projection from an ALREADY validated private owner root. This function and
// its seal alone cannot authenticate an uploaded root or manufacture capability.
export function materializePrivateHistoryCoverage(record,epoch,posture,revision,{complete=false}={}) {
  const associated=[ORIGIN_ASSOCIATED_RECOVERY_SCHEMA,QUALIFIED_HISTORY_RECOVERY_SCHEMA].includes(record.schema_version);
  if(typeof complete!=='boolean' || complete && !associated)throw Error('windows-client.complete-history-selection-invalid');
  const accepted=record.accepted_turns.map(row=>({record_digest:digestValue(row),thread_id:row.thread_id,request_key:row.request_key,query:row.acknowledgement?{
    threadId:row.thread_id,requestKey:row.request_key,nativeTurnId:row.turn_id,requestBindingDigest:row.request_binding_digest,
    promptSha256:row.text_digest,connectionEpochDigest:row.acknowledgement.connection_epoch_digest,
    acknowledgementDigest:row.acknowledgement.acknowledgement_digest,currentConnectionEpochDigest:epoch}:null,
    ...(complete?{admission_status:row.prompt_admission?.status??(row.continuation_dispatch?'consumed':'unqualified')}:{}),
    missing_qualification:row.acknowledgement?null:'original-acknowledgement'}));
  const retired=(record.retired_turns??[]).map(row=>({record_digest:digestValue(row),thread_id:row.intent.thread_id,request_key:row.intent.request_key,query:{threadId:row.intent.thread_id,
    requestKey:row.intent.request_key,requestBindingDigest:row.intent.request_binding_digest,
    connectionEpochDigest:row.proof.connection_epoch_digest,responseErrorDigest:row.proof.response_error_digest,
    rejectionDigest:row.proof.rejection_digest,currentConnectionEpochDigest:epoch},missing_qualification:null}));
  const staged=record.continuation_handoffs.map(row=>{
    let packet=null,binding=null;
    if(row.reply){packet=stagedContinuationPacket(row);binding=retainedContinuationBinding(row);}
    const origin=associated?record.source_origins.find(item=>item.handoff_digest===row.handoff.handoff_digest)??null:null;
    return {record_digest:digestValue(row),thread_id:row.thread_id,handoff_digest:row.handoff.handoff_digest,
      source_request_digest:digestValue(row.handoff.source_request),source_receipt_digest:digestValue(row.handoff.source_receipt),
      reply_digest:digest(row.reply),packet_digest:packet?.input_digest??null,semantic_binding_digest:binding?.binding_digest??null,
      admission_digest:digest(row.admission),terminal_digest:digest(row.terminal),
      ...(complete?{status:row.status,native_turn_ref:row.admission?digestValue(row.admission.native_turn_id):null,
        terminal_status:row.terminal?.status??null,reply_transport_sha256:row.reply?.semantic_assessment?.reply_sha256??null,
        dispatch_reference:packet?continuationDispatchReference(packet,binding.binding_digest):null}:{}),
      ...(associated?{origin_association:origin}:{}),missing_qualification:origin?null:'durable-origin-association'};
  });
  const material={schema_version:complete?COMPLETE_HISTORY_COVERAGE_SCHEMA:associated?ORIGIN_HISTORY_COVERAGE_SCHEMA:PRIVATE_HISTORY_COVERAGE_SCHEMA,private_record_digest:record.record_digest,
    current_connection_epoch_digest:epoch,accepted,retired,staged,...(complete?{thread_ids:record.thread_ids}:{}),
    unsettled:{pending_turn_digest:digest(record.pending_turn),pending_acknowledgement_digest:digest(record.pending_acknowledgement),
      pending_steer_digest:digest(record.pending_steer),last_turn_result_digest:digest(record.last_turn_result)},
    owner_posture:posture,owner_revision:revision,historical:true,authority_effect:'none'};
  const result={...material,coverage_digest:digestValue(material)};
  if(!validPrivateHistoryCoverage(result))throw Error('windows-client.history-coverage-invalid');return freezeResult(result);
}
export function validPrivateHistoryCoverage(v) {
  try {
    if(!plainDataTree(v))return false;
    const complete=v?.schema_version===COMPLETE_HISTORY_COVERAGE_SCHEMA;
    const associated=complete || v?.schema_version===ORIGIN_HISTORY_COVERAGE_SCHEMA;
    if(!data(v,[...keys,...(complete?['thread_ids']:[])]) || (!associated && v.schema_version!==PRIVATE_HISTORY_COVERAGE_SCHEMA) || v.historical!==true || v.authority_effect!=='none'
      || ![v.private_record_digest,v.current_connection_epoch_digest,v.coverage_digest].every(hash)
      || !Number.isSafeInteger(v.owner_revision) || v.owner_revision<1)return false;
    for(const [name,validator] of [['accepted',validNativeTurnHistoryQuery],['retired',validTurnRejectionHistoryQuery]]){
      if(!Array.isArray(v[name]) || v[name].length>256 || v[name].some(row=>!data(row,['record_digest','thread_id','request_key','query','missing_qualification',
        ...(complete && name==='accepted'?['admission_status']:[])])
        || complete && name==='accepted' && !['consumed','invalidated','unqualified'].includes(row.admission_status)
        || !hash(row.record_digest) || !id(row.thread_id) || !id(row.request_key) || (row.query===null?name!=='accepted' || row.missing_qualification!=='original-acknowledgement'
          :!validator(row.query) || row.query.threadId!==row.thread_id || row.query.requestKey!==row.request_key
            || row.query.currentConnectionEpochDigest!==v.current_connection_epoch_digest || row.missing_qualification!==null)))return false;
    }
    if(!Array.isArray(v.staged) || v.staged.length>32 || v.staged.some(row=>!data(row,['record_digest','thread_id','handoff_digest',
      'source_request_digest','source_receipt_digest','reply_digest','packet_digest','semantic_binding_digest',
      'admission_digest','terminal_digest','missing_qualification',...(associated?['origin_association']:[]),
      ...(complete?['status','native_turn_ref','terminal_status','reply_transport_sha256','dispatch_reference']:[])]) || !id(row.thread_id)
      || complete && (!['active','consumed','replaced'].includes(row.status) || !optional(row.native_turn_ref)
        || !optional(row.reply_transport_sha256) || ![null,'completed','failed','interrupted'].includes(row.terminal_status)
        || (row.dispatch_reference===null)!==(row.packet_digest===null)
        || row.dispatch_reference!==null && (!validContinuationDispatchReference(row.dispatch_reference)
          || row.dispatch_reference.input_digest!==row.packet_digest || row.dispatch_reference.handoff_digest!==row.handoff_digest
          || row.dispatch_reference.semantic_binding_digest!==row.semantic_binding_digest)
        || (row.terminal_status===null)!==(row.terminal_digest===null) || (row.native_turn_ref===null)!==(row.admission_digest===null))
      || (associated && row.origin_association!==null? !validPrivateOriginAssociation(row.origin_association)
        || row.origin_association.handoff_digest!==row.handoff_digest || row.origin_association.thread_ref!==`backend-thread:${digestValue(row.thread_id)}`
        || row.origin_association.source_request_digest!==row.source_request_digest || row.origin_association.source_receipt_digest!==row.source_receipt_digest
        || row.missing_qualification!==null : row.missing_qualification!=='durable-origin-association')
      || !['record_digest','handoff_digest','source_request_digest','source_receipt_digest'].every(key=>hash(row[key]))
      || !['reply_digest','packet_digest','semantic_binding_digest','admission_digest','terminal_digest'].every(key=>optional(row[key]))
      || (row.reply_digest===null)!==(row.packet_digest===null) || (row.packet_digest===null)!==(row.semantic_binding_digest===null)))return false;
    if(!data(v.unsettled,['pending_turn_digest','pending_acknowledgement_digest','pending_steer_digest','last_turn_result_digest'])
      || !Object.values(v.unsettled).every(optional)
      || !data(v.owner_posture,['acknowledgement_held','retirement_faulted','restored_acknowledgement_intent',
        'restored_prepared_intent','restored_accepted_history','restored_retired_history','retirement_in_flight','admission_window_present'])
      || !Object.values(v.owner_posture).every(value=>typeof value==='boolean') || Buffer.byteLength(JSON.stringify(v))>262144)return false;
    const rows=[...v.accepted,...v.retired];
    if(complete && (!Array.isArray(v.thread_ids) || v.thread_ids.length>1024 || v.thread_ids.some(t=>!id(t))
      || new Set(v.thread_ids).size!==v.thread_ids.length || [...rows,...v.staged].some(r=>!v.thread_ids.includes(r.thread_id))))return false;
    if(new Set(rows.map(r=>r.record_digest)).size!==rows.length || new Set(rows.map(r=>r.request_key)).size!==rows.length
      || new Set(v.staged.map(r=>r.handoff_digest)).size!==v.staged.length)return false;
    const {coverage_digest,...material}=v;return digestValue(material)===coverage_digest;
  }catch{return false;}
}
// Open Questions: actual gateway/native batch correlation, durable staged
// origin links and R.3 same-writer requalification. This is NOT eligibility.
