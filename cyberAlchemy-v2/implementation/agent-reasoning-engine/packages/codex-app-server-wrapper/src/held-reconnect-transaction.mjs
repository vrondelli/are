import {digestValue, freezeResult} from './canonical.mjs';
import {validHeldNormalAdmissionIntent, validHeldNormalAdmissionCommit} from './held-normal-admission.mjs';
import {plainOriginData} from './private-origin-association.mjs';
import {validHeldReconnectBasis, completeOriginalHeldSettlement} from './held-reconnect-basis.mjs';
import {validPrivateHistoryQualification} from './private-history-qualification.mjs';
import {materializePrivateRootFrontier} from './private-root-frontier.mjs';
import {MAX_HELD_QUARANTINES} from './held-quarantine-contract.mjs';

const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const exact = (value, keys) => plainOriginData(value)
  && Reflect.ownKeys(value).sort().join(',') === [...keys].sort().join(',');
const common = ['transaction_id', 'quarantine_id', 'process_digest', 'connection_epoch_digest',
  'candidate_private_record_digest', 'qualification_digest'];
const intentKeys = ['schema_version', ...common, 'basis', 'qualification', 'source_session_digest',
  'historical', 'admission', 'authority_effect', 'intent_digest'];
const commitKeys = ['schema_version', ...common, 'intent_digest', 'private_commit_identity_digest',
  'private_process_digest', 'successful_private_cas', 'historical', 'admission', 'authority_effect', 'commit_digest'];
const deliveryKeys = ['schema_version', ...common, 'intent_digest', 'commit_digest', 'delivery_id', 'reply_nonce',
  'channel', 'historical', 'admission', 'authority_effect', 'delivery_digest'];
const requestKeys = ['schema_version', ...common, 'delivery_digest', 'delivery_id', 'reply_nonce', 'received_reply',
  'receipt_authentication', 'historical', 'admission', 'authority_effect', 'request_digest'];
const acknowledgementKeys = ['schema_version', ...common, 'delivery_digest', 'request_digest', 'known_owner_ack',
  'historical', 'admission', 'authority_effect', 'acknowledgement_digest'];
const adoptionIntentKeys = ['schema_version', ...common, 'controller_id', 'acknowledgement_digest',
  'initialization_binding_digest', 'initialization_result_digest', 'clean_io_boundary',
  'historical', 'admission', 'authority_effect', 'adoption_intent_digest'];
const adoptionCommitKeys = ['schema_version', ...common, 'controller_id', 'adoption_intent_digest',
  'io_custody', 'known_controller_transfer', 'backend_spawned', 'initialize_forwarded', 'initialized_forwarded',
  'historical', 'admission', 'authority_effect', 'adoption_commit_digest'];
const originalFields = ['recovery_history_confirmation', 'recovery_history_writer_success', 'recovery_history_finish',
  'recovery_history_finish_delivery_digest', 'recovery_history_finish_acknowledgement', 'recovery_history_release',
  'recovery_history_release_request', 'recovery_history_release_delivery_digest', 'recovery_history_release_acknowledgement'];
function plainSettlementSession(session) {
  if (!session || typeof session !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(session))) return false;
  // Validate only the fields this join reads. Unrelated full request/history
  // collections retain their owning caps; no new whole-session 20k-node limit.
  return ['recovery_history_reconnects', 'private_root_writes'].every(key => {
    const d = Object.getOwnPropertyDescriptor(session, key);
    return !d || Object.hasOwn(d, 'value') && plainOriginData(d.value, 0, {left: 65536});
  }) && [...originalFields, 'recovery_history_hold', 'acknowledged_through', 'recovery_history_quarantines'].every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(session, key);
    return descriptor && Object.hasOwn(descriptor, 'value') && plainOriginData(descriptor.value);
  });
}
function sealed(value, keys, schema, digest) {
  if (!exact(value, keys) || value.schema_version !== schema || value.historical !== true
    || value.admission !== 'held' || value.authority_effect !== 'none'
    || !hash(value[digest]) || Buffer.byteLength(JSON.stringify(value)) > 256 * 1024) return false;
  const {[digest]: ignored, ...material} = value;
  return digestValue(material) === value[digest];
}
export function validHeldReconnectIntent(value) {
  try {
    if (!sealed(value, intentKeys, 'are.held-reconnect-intent/v1', 'intent_digest')) return false;
    const basis = value.basis, qualification = value.qualification;
    return common.every(key => hash(value[key])) && hash(value.source_session_digest)
      && validHeldReconnectBasis(basis) && validPrivateHistoryQualification(qualification)
      && value.quarantine_id === basis.quarantine_id && value.process_digest === basis.process_digest
      && value.connection_epoch_digest === basis.connection_epoch_digest
      && value.source_session_digest === basis.session_digest
      && value.qualification_digest === qualification.qualification_digest
      && qualification.original_private_record_digest === basis.private_record_digest
      && qualification.connection_epoch_digest === basis.connection_epoch_digest
      && qualification.batch_digest === basis.batch_digest
      && value.candidate_private_record_digest !== basis.private_record_digest;
  } catch {return false;}
}
export function materializeHeldReconnectIntent(basis, qualification, candidate, transactionId) {
  const material = {schema_version: 'are.held-reconnect-intent/v1', transaction_id: transactionId,
    quarantine_id: basis.quarantine_id, process_digest: basis.process_digest,
    connection_epoch_digest: basis.connection_epoch_digest, candidate_private_record_digest: candidate,
    qualification_digest: qualification.qualification_digest, basis, qualification,
    source_session_digest: basis.session_digest, historical: true, admission: 'held', authority_effect: 'none'};
  const value = {...material, intent_digest: digestValue(material)};
  if (!validHeldReconnectIntent(value)) throw Error('gateway.held-reconnect-intent-invalid');
  return freezeResult(value);
}
export function validHeldReconnectCommit(value, intent) {
  try {
    return sealed(value, commitKeys, 'are.held-reconnect-commit/v1', 'commit_digest')
      && validHeldReconnectIntent(intent) && common.every(key => value[key] === intent[key])
      && value.intent_digest === intent.intent_digest && value.successful_private_cas === true
      && hash(value.private_commit_identity_digest) && hash(value.private_process_digest);
  } catch {return false;}
}
export function materializeHeldReconnectCommit(intent, physical) {
  const material = {schema_version: 'are.held-reconnect-commit/v1',
    ...Object.fromEntries(common.map(key => [key, intent[key]])), intent_digest: intent.intent_digest,
    private_commit_identity_digest: physical.private_commit_identity_digest,
    private_process_digest: physical.private_process_digest, successful_private_cas: true,
    historical: true, admission: 'held', authority_effect: 'none'};
  const value = {...material, commit_digest: digestValue(material)};
  if (!validHeldReconnectCommit(value, intent)) throw Error('gateway.held-reconnect-commit-invalid');
  return freezeResult(value);
}
export function validHeldReconnectDelivery(value, intent, commit) {
  try {
    return sealed(value, deliveryKeys, 'are.held-reconnect-delivery/v1', 'delivery_digest')
      && validHeldReconnectCommit(commit, intent) && common.every(key => value[key] === commit[key])
      && value.intent_digest === intent.intent_digest && value.commit_digest === commit.commit_digest
      && value.channel === 'owned-private-controller/v1' && hash(value.delivery_id) && hash(value.reply_nonce);
  } catch {return false;}
}
export function materializeHeldReconnectDelivery(intent, commit, deliveryId, replyNonce) {
  const material = {schema_version: 'are.held-reconnect-delivery/v1',
    ...Object.fromEntries(common.map(key => [key, commit[key]])), intent_digest: intent.intent_digest,
    commit_digest: commit.commit_digest, delivery_id: deliveryId, reply_nonce: replyNonce,
    channel: 'owned-private-controller/v1', historical: true, admission: 'held', authority_effect: 'none'};
  const value = {...material, delivery_digest: digestValue(material)};
  if (!validHeldReconnectDelivery(value, intent, commit)) throw Error('gateway.held-reconnect-delivery-invalid');
  return freezeResult(value);
}
export function heldReconnectReceiptMaterial(delivery) {
  // Called only after the owning reader validated a genuine delivery. This
  // projection does not sign anything or establish controller ownership.
  return {schema_version: 'are.held-reconnect-receipt-request/v1',
    ...Object.fromEntries(common.map(key => [key, delivery[key]])), delivery_digest: delivery.delivery_digest,
    delivery_id: delivery.delivery_id, reply_nonce: delivery.reply_nonce, received_reply: true,
    historical: true, admission: 'held', authority_effect: 'none'};
}
export function validHeldReconnectReceiptRequest(value, delivery, intent, commit) {
  try {
    if (!sealed(value, requestKeys, 'are.held-reconnect-receipt-request/v1', 'request_digest')
      || !validHeldReconnectDelivery(delivery, intent, commit) || !hash(value.receipt_authentication)) return false;
    const {request_digest: ignored, receipt_authentication: authentication, ...material} = value;
    return digestValue(material) === digestValue(heldReconnectReceiptMaterial(delivery));
  } catch {return false;}
}
export function validHeldReconnectAcknowledgement(value, request, delivery, intent, commit) {
  try {
    return sealed(value, acknowledgementKeys, 'are.held-reconnect-acknowledgement/v1', 'acknowledgement_digest')
      && validHeldReconnectReceiptRequest(request, delivery, intent, commit)
      && common.every(key => value[key] === commit[key]) && value.delivery_digest === delivery.delivery_digest
      && value.request_digest === request.request_digest && value.known_owner_ack === true;
  } catch {return false;}
}
export function materializeHeldReconnectAcknowledgement(request, delivery, intent, commit) {
  const material = {schema_version: 'are.held-reconnect-acknowledgement/v1',
    ...Object.fromEntries(common.map(key => [key, commit[key]])), delivery_digest: delivery.delivery_digest,
    request_digest: request.request_digest, known_owner_ack: true,
    historical: true, admission: 'held', authority_effect: 'none'};
  const value = {...material, acknowledgement_digest: digestValue(material)};
  if (!validHeldReconnectAcknowledgement(value, request, delivery, intent, commit))
    throw Error('gateway.held-reconnect-acknowledgement-invalid');
  return freezeResult(value);
}
export function validHeldControllerAdoptionIntent(value, row) {
  try {
    return plainOriginData(row) && sealed(value, adoptionIntentKeys, 'are.held-controller-adoption-intent/v1', 'adoption_intent_digest')
      && exact(row.acknowledgement, ['request', 'receipt'])
      && validHeldReconnectAcknowledgement(row.acknowledgement.receipt, row.acknowledgement.request,
        row.delivery, row.intent, row.commit)
      && common.every(key => value[key] === row.commit[key]) && hash(value.controller_id)
      && value.acknowledgement_digest === row.acknowledgement.receipt.acknowledgement_digest
      && value.initialization_binding_digest === row.intent.basis.initialization_binding_digest
      && value.initialization_result_digest === row.intent.basis.initialization_result_digest
      && value.clean_io_boundary === true;
  } catch {return false;}
}
export function materializeHeldControllerAdoptionIntent(row, controllerId) {
  const material = {schema_version: 'are.held-controller-adoption-intent/v1',
    ...Object.fromEntries(common.map(key => [key, row.commit[key]])), controller_id: controllerId,
    acknowledgement_digest: row.acknowledgement.receipt.acknowledgement_digest,
    initialization_binding_digest: row.intent.basis.initialization_binding_digest,
    initialization_result_digest: row.intent.basis.initialization_result_digest, clean_io_boundary: true,
    historical: true, admission: 'held', authority_effect: 'none'};
  const value = {...material, adoption_intent_digest: digestValue(material)};
  if (!validHeldControllerAdoptionIntent(value, row)) throw Error('gateway.held-adoption-intent-invalid');
  return freezeResult(value);
}
export function validHeldControllerAdoptionCommit(value, intent, row) {
  try {
    return sealed(value, adoptionCommitKeys, 'are.held-controller-adoption-commit/v1', 'adoption_commit_digest')
      && validHeldControllerAdoptionIntent(intent, row) && common.every(key => value[key] === intent[key])
      && value.controller_id === intent.controller_id && value.adoption_intent_digest === intent.adoption_intent_digest
      && value.io_custody === 'normal-held-controller/v1' && value.known_controller_transfer === true
      && value.backend_spawned === false && value.initialize_forwarded === false && value.initialized_forwarded === false;
  } catch {return false;}
}
export function materializeHeldControllerAdoptionCommit(intent, row) {
  const material = {schema_version: 'are.held-controller-adoption-commit/v1',
    ...Object.fromEntries(common.map(key => [key, intent[key]])), controller_id: intent.controller_id,
    adoption_intent_digest: intent.adoption_intent_digest, io_custody: 'normal-held-controller/v1',
    known_controller_transfer: true, backend_spawned: false, initialize_forwarded: false, initialized_forwarded: false,
    historical: true, admission: 'held', authority_effect: 'none'};
  const value = {...material, adoption_commit_digest: digestValue(material)};
  if (!validHeldControllerAdoptionCommit(value, intent, row)) throw Error('gateway.held-adoption-commit-invalid');
  return freezeResult(value);
}
function basisRootMatches(basis, session, index) {
  try {
    if (!completeOriginalHeldSettlement(session, session.recovery_history_hold.candidate_private_record_digest)) return false;
    if (basis.schema_version === 'are.held-reconnect-basis/v1')
      return index === 0 && basis.private_record_digest === session.recovery_history_hold.candidate_private_record_digest;
    const f = basis.private_root_frontier;
    return f.completed_cycle_count === index && basis.private_record_digest === f.private_record_digest
      && digestValue(f) === digestValue(materializePrivateRootFrontier(session,
        {cycle_count: index, write_count: f.completed_write_count}));
  } catch {return false;}
}
export function heldReconnectIntentMatchesSession(intent, session) {
  if (!plainSettlementSession(session)) return false;
  const row = session.recovery_history_quarantines?.at(-1);
  const existing = session.recovery_history_reconnects ?? [];
  const index = existing.findIndex(r => r.intent?.intent_digest === intent?.intent_digest);
  return validHeldReconnectIntent(intent) && basisRootMatches(intent.basis, session, index < 0 ? existing.length : index)
    && intent.basis.original_reservation_digest === session.recovery_history_hold.reservation_digest
    && intent.basis.original_settlement_digest === digestValue(Object.fromEntries(originalFields.map(key => [key, session[key]])))
    && row?.intent.quarantine_id === intent.quarantine_id && row.stop === null
    && row.intent.intent_digest === intent.basis.intent_digest
    && row.process?.process_digest === intent.process_digest
    && digestValue(row.process.backend_process_identity) === intent.basis.backend_process_identity_digest
    && row.process?.connection_epoch_digest === intent.connection_epoch_digest;
}
export function validHeldReconnectRows(rows, session) {
  try {
    if (!plainOriginData(rows) || !Array.isArray(rows) || rows.length > MAX_HELD_QUARANTINES) return false;
    if (rows.length === 0) return true;
    return plainSettlementSession(session) && new Set(rows.map(r => r.intent?.transaction_id)).size === rows.length
      && rows.every((row, index) =>
      (exact(row, ['intent', 'commit']) || exact(row, ['intent', 'commit', 'delivery'])
        || exact(row, ['intent', 'commit', 'delivery', 'acknowledgement'])
        || exact(row, ['intent', 'commit', 'delivery', 'acknowledgement', 'adoption'])
        || exact(row, ['intent', 'commit', 'delivery', 'acknowledgement', 'adoption', 'admission']))
      && validHeldReconnectIntent(row.intent)
      && basisRootMatches(row.intent.basis, session, index)
      && (index === 0 || rows[index - 1].admission?.commit
        && session.recovery_history_quarantines.some(q => q.intent.quarantine_id === rows[index - 1].intent.quarantine_id && q.stop))
      && row.intent.basis.original_reservation_digest === session.recovery_history_hold.reservation_digest
      && row.intent.basis.original_settlement_digest === digestValue(Object.fromEntries(originalFields.map(key => [key, session[key]])))
      && session.recovery_history_quarantines?.some(q => q.intent.quarantine_id === row.intent.quarantine_id
        && q.intent.intent_digest === row.intent.basis.intent_digest
        && q.process?.process_digest === row.intent.process_digest
        && digestValue(q.process.backend_process_identity) === row.intent.basis.backend_process_identity_digest
        && q.process?.connection_epoch_digest === row.intent.connection_epoch_digest)
      && (row.commit === null || validHeldReconnectCommit(row.commit, row.intent))
      && (!Object.hasOwn(row, 'delivery') || validHeldReconnectDelivery(row.delivery, row.intent, row.commit))
      && (!Object.hasOwn(row, 'acknowledgement') || exact(row.acknowledgement, ['request', 'receipt'])
        && validHeldReconnectAcknowledgement(row.acknowledgement.receipt, row.acknowledgement.request,
          row.delivery, row.intent, row.commit))
      && (!Object.hasOwn(row, 'adoption') || exact(row.adoption, ['intent', 'commit'])
        && validHeldControllerAdoptionIntent(row.adoption.intent, row)
        && (row.adoption.commit === null || validHeldControllerAdoptionCommit(row.adoption.commit, row.adoption.intent, row)))
      && (!Object.hasOwn(row, 'admission') || exact(row.admission, ['intent', 'commit'])
        && validHeldNormalAdmissionIntent(row.admission.intent, row)
        && (row.admission.commit === null || validHeldNormalAdmissionCommit(row.admission.commit, row.admission.intent, row))));
  } catch {return false;}
}
// Closed integrity projections only; actual q/private constructor capabilities
// establish successful execution. The local controller ACK is NOT CLI wire
// delivery or same-child adoption. Open Questions: managed wire and controller
// adoption. Even a replayed ACK never releases admission or establishes ownership.
