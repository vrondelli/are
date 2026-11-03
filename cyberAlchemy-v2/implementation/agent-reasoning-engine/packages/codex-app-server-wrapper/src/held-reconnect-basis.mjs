import {digestValue, freezeResult} from './canonical.mjs';
import {plainOriginData} from './private-origin-association.mjs';
import {recoveryHistoryConfirmationMatches} from './recovery-history-confirmation.mjs';
import {privateWriterSuccessMatches} from './private-history-writer-success.mjs';
import {historyFinishMatches, historyFinishAckMatches} from './recovery-history-finish.mjs';
import {historyReleaseMatches, historyReleaseRequestMatches, historyReleaseAckMatches} from './recovery-history-release.mjs';
import {validPrivateRootFrontier} from './private-root-frontier.mjs';

export function completeOriginalHeldSettlement(session, privateRecordDigest) {
  try {
    const hold = session.recovery_history_hold, confirmation = session.recovery_history_confirmation,
      success = session.recovery_history_writer_success, finish = session.recovery_history_finish,
      finishAck = session.recovery_history_finish_acknowledgement,
      release = session.recovery_history_release, request = session.recovery_history_release_request,
      releaseAck = session.recovery_history_release_acknowledgement;
    return recoveryHistoryConfirmationMatches(confirmation, hold)
      && privateWriterSuccessMatches(success, confirmation, success?.private_process_digest)
      && historyFinishMatches(finish, success) && historyFinishAckMatches(finishAck, finish)
      && historyReleaseRequestMatches(request, success, finishAck, request?.release_causes)
      && historyReleaseMatches(release, request) && historyReleaseAckMatches(releaseAck, release)
      && ['recovery_history_finish_delivery_digest', 'recovery_history_release_delivery_digest']
        .every(key => /^[a-f0-9]{64}$/.test(session[key] ?? ''))
      && Number.isSafeInteger(session.acknowledged_through)
      && finishAck.acknowledged_through <= session.acknowledged_through
      && releaseAck.acknowledged_through <= session.acknowledged_through
      && hold.candidate_private_record_digest === privateRecordDigest
      && releaseAck.private_record_digest === privateRecordDigest;
  } catch {return false;}
}

const hashes = ['basis_id', 'quarantine_id', 'intent_digest', 'process_digest',
  'backend_process_identity_digest', 'connection_epoch_digest', 'original_reservation_digest',
  'original_settlement_digest', 'journal_evidence_digest', 'session_digest',
  'private_record_digest', 'coverage_digest', 'batch_digest', 'decision_profile_digest',
  'source_epoch_digest', 'source_snapshot_digest', 'ledger_basis_digest',
  'initialization_binding_digest', 'initialization_result_digest'];
const keys = [...hashes, 'schema_version', 'initialized_notification_completed',
  'clean_io_boundary', 'historical', 'admission', 'authority_effect', 'basis_digest'];

// Integrity only: a copied or correctly rehashed document is not an owned
// reconnect capability and cannot authorize a writer, process, or admission.
export function validHeldReconnectBasis(value) {
  try {
    if (!plainOriginData(value)) return false;
    const advanced = value?.schema_version === 'are.held-reconnect-basis/v2';
    if (!plainOriginData(value) || Reflect.ownKeys(value).sort().join(',') !== [...keys, ...(advanced ? ['private_root_frontier'] : [])].sort().join(',')
      || !['are.held-reconnect-basis/v1', 'are.held-reconnect-basis/v2'].includes(value.schema_version)
      || advanced && (!validPrivateRootFrontier(value.private_root_frontier)
        || value.private_root_frontier.private_record_digest !== value.private_record_digest
        || value.private_root_frontier.original_reservation_digest !== value.original_reservation_digest)
      || value.initialized_notification_completed !== true || value.clean_io_boundary !== true
      || value.historical !== true || value.admission !== 'held' || value.authority_effect !== 'none'
      || [...hashes, 'basis_digest'].some(key => !/^[a-f0-9]{64}$/.test(value[key] ?? ''))
      || Buffer.byteLength(JSON.stringify(value)) > 8192) return false;
    const {basis_digest, ...material} = value;
    return digestValue(material) === basis_digest;
  } catch {return false;}
}

export function materializeHeldReconnectBasis(material) {
  const basis = {...material, basis_digest: digestValue(material)};
  if (!validHeldReconnectBasis(basis)) throw Error('gateway.held-reconnect-basis-invalid');
  return freezeResult(basis);
}

// Open Questions: same-private-writer CAS, append-only journal settlement,
// known reply/delivery ACK, and actual same-child controller adoption. This
// projection deliberately supplies no release permission or backend handle.
