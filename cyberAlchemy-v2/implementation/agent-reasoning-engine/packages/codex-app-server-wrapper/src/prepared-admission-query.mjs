import {GATEWAY_PREPARED_PROMPT_GET} from './gateway.mjs';
import {nativeAcknowledgementMatches} from './native-acknowledgement-contract.mjs';
import {verifyPreparedPromptEvidence} from './prepared-prompt-evidence.mjs';
import {digestValue, freezeResult} from './canonical.mjs';

// Must run in the same synchronous job as the sole private consume call.
// Preparation's async return is not a lock across the ACK phase transition.
export function assertPreparedAdmissionCurrent(state, pending, evidence, nativeTurnId) {
  if (state.acknowledgement_mode?.().selected !== true) return;
  const window = state.current_admission_window(pending);
  window.assert_live();
  const proof = state.pending_native_acknowledgement()?.proof ?? null;
  const acknowledged = ['are.gateway-prepared-prompt/v3','are.gateway-prepared-prompt/v4'].includes(evidence?.schema_version);
  if (Boolean(proof) !== acknowledged || proof && (!nativeAcknowledgementMatches(proof, pending)
    || proof.native_turn_id !== nativeTurnId || evidence.native_turn_ref !== digestValue(nativeTurnId)
    || evidence.acknowledgement_digest !== proof.acknowledgement_digest
    || evidence.connection_epoch_digest !== proof.connection_epoch_digest
    || evidence.host_observation_digest !== proof.host_observation.observation_digest
    || evidence.native_response_digest !== proof.host_observation.response_digest
    || digestValue(evidence.model_entry_receipt) !== digestValue(proof.model_entry_receipt))) {
    window.hold('proof-unavailable');
    throw Error('prepared-admission.phase-changed');
  }
}

// Strict callbacks use the same live RPC and private pre-dispatch window as
// the host. A pending -> acknowledged phase change is not a prompt retry.
export async function readPreparedAdmissionEvidence({state, rpc, pending, native_turn_id, expected}) {
  const mode = state.acknowledgement_mode?.();
  const selected = mode?.selected === true;
  if (selected && (mode.rendezvous_required !== true || mode.connection_bound !== true))
    throw Error('prepared-admission.live-window-required');
  const window = selected ? state.current_admission_window(pending) : null;
  const assertLive = () => window?.assert_live();
  const query = async acknowledgement => {
    assertLive();
    if (acknowledgement && (!nativeAcknowledgementMatches(acknowledgement, pending)
      || acknowledgement.native_turn_id !== native_turn_id
      || acknowledgement.connection_epoch_digest !== mode.connection_epoch_digest))
      throw Error('prepared-admission.acknowledgement-mismatch');
    const bound = {...expected, ...(acknowledgement ? {
      native_turn_id, acknowledgement_digest: acknowledgement.acknowledgement_digest,
      connection_epoch_digest: acknowledgement.connection_epoch_digest} : {})};
    const params = {threadId: bound.thread_id, requestKey: bound.request_key,
      requestBindingDigest: bound.request_binding_digest, promptSha256: bound.prompt_sha256,
      ...(bound.input_digest ? {inputDigest: bound.input_digest, entryDigest: bound.entry_digest,
        handoffDigest: bound.handoff_digest, semanticBindingDigest: bound.semantic_binding_digest} : {}),
      ...(acknowledgement ? {nativeTurnId: native_turn_id, acknowledgementDigest: bound.acknowledgement_digest,
        connectionEpochDigest: bound.connection_epoch_digest} : {})};
    const evidence = await rpc.request(GATEWAY_PREPARED_PROMPT_GET, params);
    assertLive();
    if (!verifyPreparedPromptEvidence(evidence, bound)
      || acknowledgement && (digestValue(evidence.model_entry_receipt) !== digestValue(acknowledgement.model_entry_receipt)
        || evidence.host_observation_digest !== acknowledgement.host_observation.observation_digest
        || evidence.native_response_digest !== acknowledgement.host_observation.response_digest))
      throw Error('prepared-admission.evidence-invalid');
    return evidence;
  };
  if (!selected) return query(null);
  const operation = async () => {
    const acknowledgement = state.pending_native_acknowledgement()?.proof ?? null;
    if (acknowledgement) return query(acknowledgement);
    let pendingEvidence;
    try { pendingEvidence = await query(null); }
    catch (error) {
      // Only this exact same-RPC phase refusal permits waiting for the actual
      // private ACK. Other errors hold immediately; no advisory/hash fallback.
      if (error?.code !== 'rpc.response-error' || error.details?.code !== -32093
        || error.details.message !== 'Gateway prepared prompt is not verified'
        || error.details.data?.authority_effect !== 'none'
        || error.details.data.reason_codes?.length !== 1
        || !['gateway.prepared-prompt-binding-mismatch', 'gateway.prepared-prompt-owner-unverified']
          .includes(error.details.data.reason_codes[0])) throw error;
      return query(await window.wait_for_acknowledgement());
    }
    // ACK may have persisted while the pending proof was in flight. Never
    // publish a stale phase projection after that private transition.
    const current = state.pending_native_acknowledgement()?.proof ?? null;
    return current ? query(current) : pendingEvidence;
  };
  return freezeResult(await window.wait_for(operation()));
}

// Open Questions: actual CLI selection and native acceptance are tracked by
// ARE-FINISHING-REVIEWED-DAG-2026-10-11.md; this reader grants no authority.
