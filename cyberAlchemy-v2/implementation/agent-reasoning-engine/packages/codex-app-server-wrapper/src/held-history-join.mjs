import {randomUUID} from 'node:crypto';
import {digestValue, freezeResult} from './canonical.mjs';
import {gatewayMethodMutatesBackendThread} from './gateway.mjs';
import {nativeDispatchProvenanceMatches} from './native-dispatch-provenance.mjs';
import {verifyCodexModelEntryReceipt} from './model-entry-receipt.mjs';
import {materializeNativeAcknowledgement} from './native-acknowledgement-contract.mjs';
import {materializeTurnRejectionProof} from './turn-rejection-proof.mjs';
import {materializeTurnRejectionHistory} from './turn-rejection-history.mjs';
import {materializeNativeTurnHistory} from './native-turn-history.mjs';
import {verifyAcceptedTurnInHostHistory, knownTerminalAgreesWithNativeHistory} from './host-turn-reconciliation.mjs';
import {materializeRecoveryHistoryBatch, validRecoveryBatchQuery} from './recovery-history-batch.mjs';
import {createCodexHostMethodPolicy} from './host-method-policy.mjs';
import {isKnownEmptyThreadRetention,isKnownEmptyThreadResume} from './empty-thread-retention.mjs';
import {isKnownTerminalThreadResume} from './terminal-thread-resume.mjs';
import {isKnownTerminalTurnInterrupt} from './terminal-turn-interrupt.mjs';

const ref = thread => 'backend-thread:' + digestValue(thread);
const refuse = () => {throw Error('held-history.original-history-unverified');};

// Pure comparison only. Physical/private/source/wrapper ownership belongs to
// the actual held gateway constructor; this helper cannot mint a capability.
export function createHeldHistoryJoin({session, coverage, wrapper, decision_profile_digest,
  connection_epoch_digest, core_digest, revision}) {
  if (!validRecoveryBatchQuery(coverage) || coverage.current_connection_epoch_digest !== connection_epoch_digest
    || !['active', 'closed'].includes(session.status) || session.fault !== null
    || session.pending_history_audits?.length !== 0
    || session.requests.some(row => row.status !== 'complete')
    || session.server_requests.some(row => !['forwarded', 'resolved-forwarded'].includes(row.status)
      || !session.thread_refs.includes(row.thread_ref)
      || !/^[a-f0-9]{64}$/.test(row.request_digest ?? '') || !/^[a-f0-9]{64}$/.test(row.response_digest ?? '')
      || row.status === 'resolved-forwarded' && !/^[a-f0-9]{64}$/.test(row.resolution_digest ?? ''))
    || coverage.thread_ids.length !== session.thread_refs.length
    || coverage.thread_ids.some(thread => !session.thread_refs.includes(ref(thread)))
    || [coverage.unsettled.pending_turn_digest, coverage.unsettled.pending_acknowledgement_digest,
      coverage.unsettled.pending_steer_digest].some(value => value !== null)
    || coverage.owner_posture.retirement_faulted || coverage.owner_posture.retirement_in_flight
    || coverage.owner_posture.admission_window_present
    || coverage.accepted.some(row => row.admission_status !== 'consumed')
    || coverage.staged.some(row => row.missing_qualification !== null || row.status === 'replaced'
      || row.status === 'consumed' && row.terminal_status === null)) refuse();
  const all = [...coverage.accepted, ...coverage.retired];
  const methodPolicy = createCodexHostMethodPolicy({observed_codex_version: 'codex-cli 0.162.0-alpha.17.2'});
  for (const request of session.server_requests) {
    const matches = coverage.accepted.filter(row => ref(row.thread_id) === request.thread_ref
      && digestValue(row.query.nativeTurnId) === request.turn_ref);
    if (matches.length !== 1 || !(typeof request.request_id === 'string' && request.request_id.trim() === request.request_id
      && request.request_id.length > 0 && Buffer.byteLength(request.request_id) <= 256
      || Number.isSafeInteger(request.request_id))) refuse();
    const owned = matches[0];
    const posture = methodPolicy.gatewayServerMethodPosture({id: request.request_id, method: request.method,
      params: {threadId: owned.thread_id, turnId: owned.query.nativeTurnId}});
    if (posture.kind !== 'scoped') refuse();
  }
  const attempts = session.requests.filter(row => row.method === 'turn/start');
  const provenance = row => nativeDispatchProvenanceMatches(row.native_dispatch_provenance, row,
    session.consumer_id, session.backend_adapter_id, session.lane);
  if (all.length === 0 || all.some(row => row.missing_qualification !== null)
    || new Set(all.map(row => row.request_key)).size !== all.length
    || attempts.length !== all.length || attempts.some(row => row.status !== 'complete' || row.generated
      || !provenance(row) || !all.some(item => item.request_key === row.request_key && ref(item.thread_id) === row.thread_ref))) refuse();
  for (const row of session.requests) {
    if (methodPolicy.gatewayClientMethodPosture({id: 'historical-method', method: row.method}).kind === 'rejected') refuse();
    if (row.method === 'turn/start' || !gatewayMethodMutatesBackendThread(row.method)
      || isKnownEmptyThreadRetention(row,session.requests) || isKnownEmptyThreadResume(row,session.requests)
      || isKnownTerminalThreadResume(row,session.requests,session.host_observations)
      || isKnownTerminalTurnInterrupt(row,session.requests,session.host_observations,coverage.thread_ids)) continue;
    const acceptance = row.creation_acceptance;
    if (row.method !== 'thread/start' || row.status !== 'complete' || row.generated || !acceptance
      || acceptance.request_key !== row.request_key || acceptance.request_digest !== row.binding_digest
      || row.response_digest !== digestValue(row.response) || row.response?.error
      || row.response?.result?.thread?.id !== acceptance.thread_id || !coverage.thread_ids.includes(acceptance.thread_id)) refuse();
    const {acceptance_digest, ...material} = acceptance;
    if (digestValue(material) !== acceptance_digest) refuse();
  }
  const snapshot = digestValue(session), accepted = [], retired = [], staged = [], histories = [];
  const visited = new Set(), verified = new Map();
  const original = item => {
    const query = item.query, rows = attempts.filter(row => row.request_key === item.request_key);
    if (rows.length !== 1) refuse();
    const row = rows[0], receipt = row.model_entry_proof?.receipt;
    if (row.thread_ref !== ref(item.thread_id) || row.binding_digest !== query.requestBindingDigest
      || row.native_dispatch_provenance.connection_epoch_digest !== query.connectionEpochDigest
      || row.pre_dispatch_rejection || !verifyCodexModelEntryReceipt(receipt, {request_binding_digest: row.binding_digest})
      || receipt.source !== 'direct' || receipt.thread_ref !== row.thread_ref
      || !row.response?.result || row.response?.error || row.response.result.turn?.id !== query.nativeTurnId
      || row.response_digest !== digestValue(row.response)) refuse();
    const observations = session.host_observations.filter(observation => observation.kind === 'turn-start-accepted'
      && observation.request_key_digest === digestValue(item.request_key));
    if (observations.length !== 1 || observations[0].thread_ref !== row.thread_ref
      || observations[0].turn_ref !== digestValue(query.nativeTurnId) || observations[0].request_digest !== row.binding_digest) refuse();
    const acknowledgement = materializeNativeAcknowledgement({thread_id: item.thread_id, request_key: item.request_key,
      native_turn_id: query.nativeTurnId, prompt_sha256: query.promptSha256, request_binding_digest: row.binding_digest,
      host_observation: observations[0], model_entry_receipt: receipt,
      connection_epoch_digest: row.native_dispatch_provenance.connection_epoch_digest});
    if (acknowledgement.acknowledgement_digest !== query.acknowledgementDigest) refuse();
    return {row, receipt, acknowledgement, acceptance: observations[0]};
  };
  const semantic = item => {
    const owned = original(item), query = item.query;
    const checkpoint = wrapper.historicalTurnCheckpoint({thread_id: item.thread_id, turn_id: query.nativeTurnId,
      request_binding_digest: query.requestBindingDigest, prompt_sha256: query.promptSha256, receipt: owned.receipt});
    if (!checkpoint || checkpoint.decision_profile_digest !== decision_profile_digest) refuse();
    return {owned, checkpoint};
  };
  const record = (thread, result) => {
    if (visited.has(thread) || !coverage.thread_ids.includes(thread) || result?.thread?.id !== thread
      || !Array.isArray(result.thread.turns)) refuse();
    const expected = coverage.accepted.filter(item => item.thread_id === thread);
    const ids = result.thread.turns.map(turn => turn?.id);
    if (ids.length !== expected.length || new Set(ids).size !== ids.length
      || ids.some(id => !expected.some(item => item.query.nativeTurnId === id))) refuse();
    for (const item of expected) {
      const {owned, checkpoint} = semantic(item);
      const reconciled = verifyAcceptedTurnInHostHistory({request: owned.row, acceptance: owned.acceptance,
        response: {result}});
      if (!reconciled.ok || reconciled.disposition !== 'host-terminal') refuse();
      const observation = reconciled.observation;
      if (!knownTerminalAgreesWithNativeHistory(session.host_observations, owned.acceptance, observation)) refuse();
      const history = materializeNativeTurnHistory({original_acknowledgement: owned.acknowledgement,
        dispatch_provenance: owned.row.native_dispatch_provenance, current_native_history: observation,
        current_connection_epoch_digest: connection_epoch_digest, session_snapshot_digest: snapshot,
        latest_thread_dispatch_ordinal: Math.max(...attempts.filter(row => row.thread_ref === ref(thread))
          .map(row => row.native_dispatch_provenance.dispatch_ordinal))});
      accepted.push({record_digest: item.record_digest, request_key: item.request_key, history_digest: history.history_digest,
        semantic_checkpoint_digest: checkpoint.checkpoint_digest, terminal_status: observation.turn_status});
      verified.set(item.request_key, {checkpoint, terminal_status: observation.turn_status});
    }
    histories.push({thread_ref: ref(thread), response_digest: digestValue(result)}); visited.add(thread);
  };
  const finish = () => {
    if (visited.size !== coverage.thread_ids.length) refuse();
    for (const item of coverage.retired) {
      const query = item.query, row = attempts.find(row => row.request_key === item.request_key);
      if (!row.pre_dispatch_rejection || row.model_entry_proof || row.native_acceptance || !row.response?.error
        || Object.hasOwn(row.response, 'result') || row.response_digest !== digestValue(row.response)
        || row.binding_digest !== query.requestBindingDigest || digestValue(row.response.error) !== query.responseErrorDigest
        || row.native_dispatch_provenance.connection_epoch_digest !== query.connectionEpochDigest
        || session.host_observations.some(observation => observation.kind === 'turn-start-accepted'
          && observation.request_key_digest === digestValue(item.request_key))) refuse();
      const rejection = materializeTurnRejectionProof({consumer_id: session.consumer_id, thread_id: item.thread_id,
        request_key: item.request_key, request_binding_digest: row.binding_digest,
        connection_epoch_digest: query.connectionEpochDigest, response_digest: row.response_digest,
        response_error_digest: query.responseErrorDigest});
      if (rejection.rejection_digest !== query.rejectionDigest) refuse();
      const history = materializeTurnRejectionHistory({original_rejection: rejection, dispatch_provenance: row.native_dispatch_provenance,
        current_connection_epoch_digest: connection_epoch_digest, session_snapshot_digest: snapshot,
        latest_thread_dispatch_ordinal: Math.max(...attempts.filter(row => row.thread_ref === ref(item.thread_id))
          .map(row => row.native_dispatch_provenance.dispatch_ordinal))});
      retired.push({record_digest: item.record_digest, request_key: item.request_key, history_digest: history.history_digest});
    }
    for (const item of coverage.staged) {
      const association = item.origin_association;
      const originalItem = coverage.accepted.find(row => digestValue(row.request_key) === association.request_key_digest
        && digestValue(row.query.nativeTurnId) === association.native_turn_ref);
      if (!originalItem || !verified.has(originalItem.request_key)) refuse();
      const owned = original(originalItem), ack = owned.acknowledgement;
      const checkpoint = wrapper.historicalCompletedObjectiveCheckpoint({thread_id: ack.thread_id, turn_id: ack.native_turn_id,
        request_key: ack.request_key, request_binding_digest: ack.request_binding_digest,
        prompt_sha256: ack.prompt_sha256, receipt: owned.receipt});
      if (!checkpoint || originalItem.record_digest !== association.accepted_turn_digest
        || checkpoint.original_origin_digest !== association.origin_digest
        || checkpoint.completion_checkpoint_digest !== association.completion_checkpoint_digest
        || checkpoint.completion_frontier_digest !== association.completion_frontier_digest
        || checkpoint.completion_message_digest !== association.completion_message_digest) refuse();
      if (item.status === 'consumed') {
        const continued = coverage.accepted.find(row => row.thread_id === item.thread_id
          && digestValue(row.query.nativeTurnId) === item.native_turn_ref);
        const checked = continued && verified.get(continued.request_key);
        if (!checked || digestValue(checked.checkpoint.continuation_reference) !== digestValue(item.dispatch_reference)
          || continued.query.promptSha256 !== item.reply_transport_sha256 || checked.terminal_status !== item.terminal_status) refuse();
      }
      staged.push({record_digest: item.record_digest, handoff_digest: item.handoff_digest, origin_checkpoint_digest: checkpoint.history_digest});
    }
    return materializeRecoveryHistoryBatch({batch_id: digestValue(randomUUID()), coverage_digest: coverage.coverage_digest,
      private_record_digest: coverage.private_record_digest, connection_epoch_digest, gateway_core_digest: core_digest,
      revision, thread_histories: histories, accepted, retired, staged});
  };
  return Object.freeze({record, finish, retained_bytes: () => 2 * Buffer.byteLength(JSON.stringify({accepted, retired, staged, histories}))
    + 2 * Buffer.byteLength(JSON.stringify([...verified]))});
}
// Open Questions: genuine owner/current-source connection and durable settlement
// are checked by the held gateway, not this integrity-only comparison helper.
