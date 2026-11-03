import {digestValue,freezeResult} from './canonical.mjs';
import {plainOriginData} from './private-origin-association.mjs';
export const MAX_HELD_QUARANTINES=32;
const hash=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const exact=(v,k)=>v!==null && typeof v==='object' && !Array.isArray(v)
  && plainOriginData(v) && Reflect.ownKeys(v).sort().join(',')===[...k].sort().join(',');
export function validQuarantineProcessIdentity(v) {
  return exact(v,['host_name','process_id','birth_ref']) && typeof v.host_name==='string' && v.host_name.length>0
    && Buffer.byteLength(v.host_name)<=256 && Number.isSafeInteger(v.process_id) && v.process_id>0 && hash(v.birth_ref);
}
const intentKeys=['schema_version','quarantine_id','reservation_digest','source_session_digest','source_evidence_digest',
  'previous_backend_process_digest','connection_epoch_digest','historical','admission','authority_effect','intent_digest'];
const processKeys=['schema_version','quarantine_id','intent_digest','connection_epoch_digest','backend_process_identity',
  'historical','admission','authority_effect','process_digest'];
const stopKeys=['schema_version','quarantine_id','intent_digest','process_digest','stop_reason','owned_exit_verified',
  'historical','admission','authority_effect','stop_digest'];
const reasons=['owner-close','gateway-shutdown','deadline','stale-owner','protocol-failure','read-failure','initialization-rejected'];
function sealed(v,keys,schema,digest) {
  if(!exact(v,keys) || v.schema_version!==schema || v.historical!==true || v.admission!=='held' || v.authority_effect!=='none'
    || Buffer.byteLength(JSON.stringify(v))>8192 || !hash(v[digest]))return false;
  const {[digest]:_,...m}=v;return digestValue(m)===v[digest];
}
export function validHeldQuarantineIntent(v) {
  try{return sealed(v,intentKeys,'are.held-quarantine-intent/v1','intent_digest')
    && intentKeys.filter(k=>k.endsWith('_digest') || k==='quarantine_id').every(k=>hash(v[k]));}catch{return false;}
}
export function heldQuarantineIntent(session,evidence,quarantineId,epoch) {
  const m={schema_version:'are.held-quarantine-intent/v1',quarantine_id:quarantineId,
    reservation_digest:session.recovery_history_hold?.reservation_digest,source_session_digest:digestValue(session),
    source_evidence_digest:evidence.evidence_digest,previous_backend_process_digest:digestValue(session.backend_process_identity),
    connection_epoch_digest:epoch,historical:true,admission:'held',authority_effect:'none'};
  const v={...m,intent_digest:digestValue(m)};if(!validHeldQuarantineIntent(v))throw Error('gateway.quarantine-intent-invalid');return freezeResult(v);
}
export function validHeldQuarantineProcess(v,intent) {
  try{return sealed(v,processKeys,'are.held-quarantine-process/v1','process_digest') && validHeldQuarantineIntent(intent)
    && ['quarantine_id','intent_digest','connection_epoch_digest'].every(k=>v[k]===intent[k]) && validQuarantineProcessIdentity(v.backend_process_identity);}catch{return false;}
}
export function heldQuarantineProcess(intent,identity) {
  const m={schema_version:'are.held-quarantine-process/v1',quarantine_id:intent.quarantine_id,intent_digest:intent.intent_digest,
    connection_epoch_digest:intent.connection_epoch_digest,backend_process_identity:identity,historical:true,admission:'held',authority_effect:'none'};
  const v={...m,process_digest:digestValue(m)};if(!validHeldQuarantineProcess(v,intent))throw Error('gateway.quarantine-process-invalid');return freezeResult(v);
}
export function validHeldQuarantineStop(v,process,intent) {
  try{return sealed(v,stopKeys,'are.held-quarantine-stop/v1','stop_digest') && validHeldQuarantineProcess(process,intent)
    && v.quarantine_id===intent.quarantine_id && v.intent_digest===intent.intent_digest && v.process_digest===process.process_digest
    && v.owned_exit_verified===true && reasons.includes(v.stop_reason);}catch{return false;}
}
export function heldQuarantineStop(process,intent,reason) {
  const m={schema_version:'are.held-quarantine-stop/v1',quarantine_id:intent.quarantine_id,intent_digest:intent.intent_digest,
    process_digest:process.process_digest,stop_reason:reason,owned_exit_verified:true,historical:true,admission:'held',authority_effect:'none'};
  const v={...m,stop_digest:digestValue(m)};if(!validHeldQuarantineStop(v,process,intent))throw Error('gateway.quarantine-stop-invalid');return freezeResult(v);
}
export function validHeldQuarantines(rows,hold) {
  try{return Array.isArray(rows) && rows.length<=MAX_HELD_QUARANTINES && new Set(rows.map(r=>r.intent?.quarantine_id)).size===rows.length
    && new Set(rows.map(r=>r.intent?.connection_epoch_digest)).size===rows.length
    && rows.every((r,i)=>exact(r,['intent','process','stop']) && validHeldQuarantineIntent(r.intent)
      && r.intent.reservation_digest===hold?.reservation_digest && r.intent.connection_epoch_digest!==hold?.connection_epoch_digest
      && (r.process===null || validHeldQuarantineProcess(r.process,r.intent))
      && (r.stop===null || validHeldQuarantineStop(r.stop,r.process,r.intent)) && (i===rows.length-1 || r.stop!==null));}catch{return false;}
}
// Integrity records only. Actual gateway checks old/new process births, same
// file-owner capability and owned exit. Intent alone is an unknown launch, and
// even a complete stop cannot release private/gateway admission or replay work.
// Open Questions: fresh private/source/native joins and durable owner handoff.
