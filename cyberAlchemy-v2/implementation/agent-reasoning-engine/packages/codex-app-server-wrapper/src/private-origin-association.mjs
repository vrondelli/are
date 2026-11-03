import {digestValue,freezeResult,sha256HexText} from './canonical.mjs';
import {verifyCompletedObjectiveOrigin,materializeCompletedObjectiveOrigin} from './completed-objective-origin.mjs';
import {continuationProofMatches} from './prepared-continuation-contract.mjs';
import {ACK_PREPARED_ACCEPTED_TURN_SCHEMA,ACK_CONTINUATION_ACCEPTED_TURN_SCHEMA,nativeAcknowledgementMatches} from './native-acknowledgement-contract.mjs';

export const ORIGIN_ASSOCIATED_RECOVERY_SCHEMA='are.codex-windows-client-recovery/v11';
export const PRIVATE_ORIGIN_ASSOCIATION_SCHEMA='are.private-origin-association/v1';
const hash=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const digestKeys=['handoff_digest','accepted_turn_digest','acknowledgement_digest','connection_epoch_digest',
  'request_binding_digest','transport_prompt_sha256','semantic_source_sha256','source_context_digest',
  'source_request_digest','source_receipt_digest','session_id_digest','issued_request_id_digest',
  'model_entry_receipt_digest','semantic_state_digest','origin_digest','native_objective_id_digest',
  'completion_frontier_digest','completion_checkpoint_digest','completion_message_digest','decision_profile_digest'];
const parentKeys=['parent_handoff_digest','parent_terminal_digest','parent_accepted_turn_digest'];
const keys=['schema_version','thread_ref','request_key_digest','native_turn_ref',...digestKeys,...parentKeys,'historical','authority_effect','association_digest'];
// Check own data BEFORE serialization or legacy leaf validators. No getters,
// symbols, boxed values, sparse arrays, or unbounded recursion are evaluated.
export function plainOriginData(v,depth=0,budget={left:20000}) {
  if(--budget.left<0 || depth>24)return false;
  if(v===null || ['string','boolean'].includes(typeof v))return true;
  if(typeof v==='number')return Number.isFinite(v);
  if(!v || typeof v!=='object' || ![Object.prototype,null,Array.prototype].includes(Object.getPrototypeOf(v)))return false;
  const own=Reflect.ownKeys(v),array=Array.isArray(v);
  if(own.length>(array?1025:128) || array && (own.length!==v.length+1 || own.some(k=>k!=='length'
    && (typeof k!=='string' || !/^(0|[1-9][0-9]*)$/.test(k) || Number(k)>=v.length))))return false;
  return own.every(k=>{if(typeof k!=='string')return false;const d=Object.getOwnPropertyDescriptor(v,k);
    return d && Object.hasOwn(d,'value') && plainOriginData(d.value,depth+1,budget);});
}
export function validPrivateOriginAssociation(v) {
  try {
    if(!plainOriginData(v) || Reflect.ownKeys(v).sort().join(',')!==[...keys].sort().join(',')
      || v.schema_version!==PRIVATE_ORIGIN_ASSOCIATION_SCHEMA || v.historical!==true || v.authority_effect!=='none'
      || ![...digestKeys,'request_key_digest','native_turn_ref','association_digest'].every(k=>hash(v[k]))
      || typeof v.thread_ref!=='string' || !/^backend-thread:[a-f0-9]{64}$/.test(v.thread_ref)
      || !parentKeys.every(k=>v[k]===null || hash(v[k]))
      || parentKeys.some(k=>(v[k]===null)!==(v.parent_handoff_digest===null))
      || Buffer.byteLength(JSON.stringify(v))>4096)return false;
    const {association_digest,...material}=v;return digestValue(material)===association_digest;
  }catch{return false;}
}
function seal(material) {
  const v={...material,association_digest:digestValue(material)};
  if(!validPrivateOriginAssociation(v))throw Error('windows-client.origin-association-invalid');return freezeResult(v);
}
// Integrity materialization only. The actual private writer must use its fixed
// RPC reader, recompute ARE's source route, and fence the live originating owner.
export function materializePrivateOriginAssociation(input) {
  if(!plainOriginData(input))throw Error('windows-client.origin-association-unverified');
  const {accepted,origin,handoff,source,route}=input;
  if(accepted.schema_version!==ACK_PREPARED_ACCEPTED_TURN_SCHEMA
    || !nativeAcknowledgementMatches(accepted.acknowledgement,accepted) || accepted.prompt_admission?.status!=='consumed')
    throw Error('windows-client.origin-association-unverified');
  const query={thread_id:accepted.thread_id,request_key:accepted.request_key,turn_id:accepted.turn_id,
    request_binding_digest:accepted.request_binding_digest,prompt_sha256:accepted.text_digest};
  const {schema_version,request_id,...request}=origin.source_context;
  if(!verifyCompletedObjectiveOrigin(origin,query) || route.ok!==true || route.kind!=='direct'
    || route.route_contract?.route_id!==origin.model_entry_receipt.route_id
    || route.receipt.decision_profile_digest!==origin.decision_profile_digest
    || origin.model_entry_receipt.receipt_digest!==accepted.prompt_admission.model_entry_receipt_digest
    || origin.model_entry_receipt.receipt_digest!==accepted.acknowledgement.model_entry_receipt.receipt_digest
    || source.schema_version!=='are.cli-request/v1' || source.request_id!==request_id || digestValue(source.request)!==digestValue(request)
    || digestValue(handoff.source_request)!==digestValue(request) || digestValue(handoff.source_receipt)!==digestValue(route.receipt)
    || handoff.session_id!==source.session_id || handoff.issued_request_id!==request_id
    || handoff.next_action.objective_id!==origin.native_objective_id)
    throw Error('windows-client.origin-association-unverified');
  return seal({schema_version:PRIVATE_ORIGIN_ASSOCIATION_SCHEMA,thread_ref:`backend-thread:${digestValue(accepted.thread_id)}`,
    request_key_digest:digestValue(accepted.request_key),native_turn_ref:digestValue(accepted.turn_id),handoff_digest:handoff.handoff_digest,
    accepted_turn_digest:digestValue(accepted),acknowledgement_digest:accepted.acknowledgement.acknowledgement_digest,
    connection_epoch_digest:accepted.acknowledgement.connection_epoch_digest,request_binding_digest:accepted.request_binding_digest,
    transport_prompt_sha256:accepted.text_digest,semantic_source_sha256:sha256HexText(origin.source_context.raw_request),
    source_context_digest:digestValue(origin.source_context),source_request_digest:digestValue(request),source_receipt_digest:digestValue(route.receipt),
    session_id_digest:digestValue(source.session_id),issued_request_id_digest:digestValue(handoff.issued_request_id),
    model_entry_receipt_digest:origin.model_entry_receipt.receipt_digest,semantic_state_digest:origin.model_entry_receipt.semantic_state_digest,
    origin_digest:origin.origin_digest,native_objective_id_digest:digestValue(origin.native_objective_id),
    completion_frontier_digest:origin.completion_frontier_digest,completion_checkpoint_digest:origin.completion_checkpoint_digest,
    completion_message_digest:origin.completion_message_digest,decision_profile_digest:origin.decision_profile_digest,
    parent_handoff_digest:null,parent_terminal_digest:null,parent_accepted_turn_digest:null,historical:true,authority_effect:'none'});
}
export function inheritPrivateOriginAssociation(parent,settled,accepted,successor) {
  if(!plainOriginData({parent,settled,accepted,successor}) || !validPrivateOriginAssociation(parent) || settled.schema_version!=='are.client-continuation-entry/v2'
    || settled.status!=='consumed' || settled.terminal?.status!=='completed'
    || settled.terminal.successor_handoff_digest!==successor.handoff_digest
    || settled.handoff.handoff_digest!==parent.handoff_digest || accepted?.schema_version!==ACK_CONTINUATION_ACCEPTED_TURN_SCHEMA
    || !nativeAcknowledgementMatches(accepted.acknowledgement,accepted)
    || accepted.thread_id!==settled.thread_id || accepted.turn_id!==settled.admission.native_turn_id
    || accepted.acknowledgement.native_turn_id!==accepted.turn_id || accepted.cwd!==settled.reply.cwd
    || accepted.text_digest!==sha256HexText(settled.reply.raw_reply)
    || accepted.acknowledgement.model_entry_receipt.receipt_digest!==settled.admission.dispatch_proof?.model_entry_receipt_digest
    || !continuationProofMatches(accepted.continuation_dispatch,settled.admission.dispatch_proof,accepted.request_binding_digest)
    || accepted.continuation_admission_digest!==digestValue(settled.admission)
    || digestValue(successor.source_request)!==parent.source_request_digest || digestValue(successor.source_receipt)!==parent.source_receipt_digest
    || digestValue(successor.session_id)!==parent.session_id_digest || digestValue(successor.next_action.objective_id)!==parent.native_objective_id_digest)
    throw Error('windows-client.origin-successor-unverified');
  const {association_digest,...material}=parent;
  return seal({...material,handoff_digest:successor.handoff_digest,issued_request_id_digest:digestValue(successor.issued_request_id),
    parent_handoff_digest:parent.handoff_digest,parent_terminal_digest:digestValue(settled.terminal),parent_accepted_turn_digest:digestValue(accepted)});
}
function originalAcceptedDigest(row) {
  // Tombstoning changes eligibility, not the original historical association.
  return digestValue(row.prompt_admission?.status==='invalidated'
    ? {...row,prompt_admission:{...row.prompt_admission,status:'consumed'}} : row);
}
export function validPrivateOriginAssociations(record) {
  try {
    const rows=record.source_origins;
    if(!Array.isArray(rows) || rows.length>32 || rows.some(row=>!validPrivateOriginAssociation(row))
      || new Set(rows.map(r=>r.handoff_digest)).size!==rows.length)return false;
    const seen=new Map();
    for(const row of rows) {
      const entry=record.continuation_handoffs.find(e=>e.handoff.handoff_digest===row.handoff_digest);
      const accepted=record.accepted_turns.find(a=>a.schema_version===ACK_PREPARED_ACCEPTED_TURN_SCHEMA
        && originalAcceptedDigest(a)===row.accepted_turn_digest);
      if(!entry || !accepted || row.thread_ref!==`backend-thread:${digestValue(entry.thread_id)}` || entry.thread_id!==accepted.thread_id
        || row.request_key_digest!==digestValue(accepted.request_key) || row.native_turn_ref!==digestValue(accepted.turn_id)
        || row.request_binding_digest!==accepted.request_binding_digest || row.transport_prompt_sha256!==accepted.text_digest
        || row.connection_epoch_digest!==accepted.acknowledgement.connection_epoch_digest
        || row.acknowledgement_digest!==accepted.acknowledgement.acknowledgement_digest
        || row.model_entry_receipt_digest!==accepted.acknowledgement.model_entry_receipt.receipt_digest
        || row.semantic_state_digest!==accepted.acknowledgement.model_entry_receipt.semantic_state_digest
        || row.source_request_digest!==digestValue(entry.handoff.source_request) || row.source_receipt_digest!==digestValue(entry.handoff.source_receipt)
        || row.semantic_source_sha256!==sha256HexText(entry.handoff.source_request.raw_request)
        || row.source_context_digest!==digestValue({schema_version:'are.request-context/v1',request_id:entry.handoff.source_receipt.request_id,...entry.handoff.source_request})
        || entry.handoff.session_id!==`codex-origin:${digestValue({consumer_id:record.consumer_id,thread_id:accepted.thread_id,
          request_key:accepted.request_key,request_binding_digest:accepted.request_binding_digest})}`
        || row.parent_handoff_digest===null && entry.handoff.issued_request_id!==entry.handoff.source_receipt.request_id
        || row.session_id_digest!==digestValue(entry.handoff.session_id) || row.issued_request_id_digest!==digestValue(entry.handoff.issued_request_id)
        || row.native_objective_id_digest!==digestValue(entry.handoff.next_action.objective_id)
        || row.decision_profile_digest!==entry.handoff.decision_profile_digest)return false;
      const original=materializeCompletedObjectiveOrigin({thread_id:accepted.thread_id,request_key:accepted.request_key,
        turn_id:accepted.turn_id,request_binding_digest:accepted.request_binding_digest,prompt_sha256:accepted.text_digest,
        native_objective_id:entry.handoff.next_action.objective_id,
        source_context:{schema_version:'are.request-context/v1',request_id:entry.handoff.source_receipt.request_id,...entry.handoff.source_request},
        model_entry_receipt:accepted.acknowledgement.model_entry_receipt,completion_frontier_digest:row.completion_frontier_digest,
        completion_checkpoint_digest:row.completion_checkpoint_digest,completion_message_digest:row.completion_message_digest,
        decision_profile_digest:row.decision_profile_digest});
      if(original.origin_digest!==row.origin_digest)return false;
      if(row.parent_handoff_digest!==null) {
        const parent=seen.get(row.parent_handoff_digest),prior=record.continuation_handoffs.find(e=>e.handoff.handoff_digest===row.parent_handoff_digest);
        const previous=record.accepted_turns.find(a=>originalAcceptedDigest(a)===row.parent_accepted_turn_digest);
        if(!parent || !prior || !previous || prior.thread_id!==entry.thread_id || previous.thread_id!==entry.thread_id
          || prior.terminal?.successor_handoff_digest!==row.handoff_digest || digestValue(prior.terminal)!==row.parent_terminal_digest)return false;
        const normalized=previous.prompt_admission?.status==='invalidated'?{...previous,prompt_admission:{...previous.prompt_admission,status:'consumed'}}:previous;
        if(digestValue(inheritPrivateOriginAssociation(parent,prior,normalized,entry.handoff))!==digestValue(row))return false;
      }
      seen.set(row.handoff_digest,row); // Parent-before-child also excludes cycles.
    }
    return true;
  }catch{return false;}
}
// Open Questions: full current gateway/native batch and recovery admission.
// These records prove historical linkage, never fresh eligibility or authority.
