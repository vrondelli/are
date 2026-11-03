import {digestValue,freezeResult} from './canonical.mjs';
import {plainOriginData} from './private-origin-association.mjs';
import {validRecoveryHistoryReservation} from './recovery-history-reservation.mjs';
import {recoveryHistoryConfirmationMatches} from './recovery-history-confirmation.mjs';
import {privateWriterSuccessMatches} from './private-history-writer-success.mjs';
import {historyFinishMatches,historyFinishAckMatches} from './recovery-history-finish.mjs';
import {historyReleaseMatches,historyReleaseRequestMatches,historyReleaseAckMatches} from './recovery-history-release.mjs';

export const HELD_RECOVERY_JOURNAL_SCHEMA='are.held-recovery-journal/v1';
const fields=['recovery_history_hold','recovery_history_confirmation','recovery_history_writer_success',
  'recovery_history_finish','recovery_history_finish_delivery_digest','recovery_history_finish_acknowledgement',
  'recovery_history_release','recovery_history_release_request','recovery_history_release_delivery_digest',
  'recovery_history_release_acknowledgement'];
const phases=['reserved','physically-confirmed','finish-delivery-unknown','finish-ack-unknown','finish-acknowledged',
  'release-delivery-unknown','release-ack-unknown','release-acknowledged-historical'];
function witnessPhase(w) {
  const present=fields.map(k=>w[k]!==null);
  const prefix=[true,...Array(9).fill(false)];
  const shapes=[prefix.slice()];
  for(const indexes of [[1],[2,3],[4],[5],[6,7],[8],[9]]){for(const i of indexes)prefix[i]=true;shapes.push(prefix.slice());}
  const index=shapes.findIndex(shape=>shape.every((value,i)=>value===present[i]));return phases[index]??null;
}
const hash=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const exact=(v,names)=>Reflect.ownKeys(v).sort().join(',')===[...names].sort().join(',');
const keys=['schema_version','consumer_id','store_id','session_digest','journal_digest','journal_identity_digest',
  'journal_owner_digest','journal_revision','settlement_phase','settlement_digests','connection_epoch_digest',
  'original_private_record_digest','candidate_private_record_digest','unresolved_request_count','unresolved_server_request_count',
  'pending_audit_count','unacknowledged_delivery_count','session_posture','historical','admission','authority_effect','evidence_digest'];
export function validHeldRecoveryJournalEvidence(v) {
  try {
    if(!plainOriginData(v) || !exact(v,keys) || v.schema_version!==HELD_RECOVERY_JOURNAL_SCHEMA
      || ![v.consumer_id,v.store_id].every(s=>typeof s==='string' && s.length>0 && s===s.trim() && Buffer.byteLength(s)<=256)
      || !phases.includes(v.settlement_phase) || !['active','faulted','expired','closed','missing'].includes(v.session_posture)
      || v.historical!==true || v.admission!=='held' || v.authority_effect!=='none'
      || !['session_digest','journal_digest','journal_identity_digest','journal_owner_digest','connection_epoch_digest',
        'original_private_record_digest','candidate_private_record_digest','evidence_digest'].every(k=>hash(v[k]))
      || !['journal_revision','unresolved_request_count','unresolved_server_request_count','pending_audit_count',
        'unacknowledged_delivery_count'].every(k=>Number.isSafeInteger(v[k]) && v[k]>=0)
      || !exact(v.settlement_digests,fields) || !fields.every(k=>v.settlement_digests[k]===null || hash(v.settlement_digests[k]))
      || witnessPhase(v.settlement_digests)!==v.settlement_phase
      || Buffer.byteLength(JSON.stringify(v))>16384)return false;
    const {evidence_digest,...m}=v;return digestValue(m)===evidence_digest;
  }catch{return false;}
}
// Integrity projection only. A caller can copy/reseal this record; only the
// actual file-owner capture authenticates its provenance/currentness in process.
export function materializeHeldRecoveryJournalEvidence(session,identity) {
  const h=session.recovery_history_hold,c=session.recovery_history_confirmation,
    s=session.recovery_history_writer_success,f=session.recovery_history_finish,fa=session.recovery_history_finish_acknowledgement,
    r=session.recovery_history_release,rq=session.recovery_history_release_request,ra=session.recovery_history_release_acknowledgement;
  if(!validRecoveryHistoryReservation(h) || session.backend_adapter_id!=='codex-app-server/v1'
    || c && !recoveryHistoryConfirmationMatches(c,h)
    || (s!==undefined)!==(f!==undefined) || s && (!privateWriterSuccessMatches(s,c,s.private_process_digest) || !historyFinishMatches(f,s))
    || session.recovery_history_finish_delivery_digest && !f || fa && (!historyFinishAckMatches(fa,f) || !session.recovery_history_finish_delivery_digest)
    || (r!==undefined)!==(rq!==undefined) || r && (!historyReleaseMatches(r,rq) || !historyReleaseRequestMatches(rq,s,fa,rq.release_causes))
    || session.recovery_history_release_delivery_digest && !r || ra && (!historyReleaseAckMatches(ra,r) || !session.recovery_history_release_delivery_digest))
    throw Error('gateway.held-recovery-journal-settlement-invalid');
  const phase=ra?'release-acknowledged-historical':r?(session.recovery_history_release_delivery_digest?'release-ack-unknown':'release-delivery-unknown')
    :fa?'finish-acknowledged':f?(session.recovery_history_finish_delivery_digest?'finish-ack-unknown':'finish-delivery-unknown')
      :c?'physically-confirmed':'reserved';
  const material={schema_version:HELD_RECOVERY_JOURNAL_SCHEMA,consumer_id:session.consumer_id,store_id:identity.store_id,
    session_digest:digestValue(session),journal_digest:identity.journal_digest,journal_identity_digest:identity.journal_identity_digest,
    journal_owner_digest:identity.journal_owner_digest,journal_revision:identity.journal_revision,settlement_phase:phase,
    settlement_digests:Object.fromEntries(fields.map(k=>[k,session[k]===undefined?null:digestValue(session[k])])),
    connection_epoch_digest:h.connection_epoch_digest,original_private_record_digest:h.original_private_record_digest,
    candidate_private_record_digest:h.candidate_private_record_digest,
    unresolved_request_count:session.requests.filter(q=>!['complete','recovered'].includes(q.status)).length,
    unresolved_server_request_count:session.server_requests.filter(q=>!['forwarded','resolved-forwarded','resolved-unanswered'].includes(q.status)).length,
    pending_audit_count:session.pending_history_audits.length,unacknowledged_delivery_count:session.deliveries.length,
    session_posture:session.status,historical:true,admission:'held',authority_effect:'none'};
  const value={...material,evidence_digest:digestValue(material)};
  if(!validHeldRecoveryJournalEvidence(value))throw Error('gateway.held-recovery-journal-evidence-invalid');return freezeResult(value);
}
// No retry, backend creation, private root writes, live ACK or release here.
// Open Questions: trusted quarantine bootstrap and fresh private/source/native
// all-owner joins before any reconnect settlement or CLI admission.
