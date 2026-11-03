import {createHash} from 'node:crypto';
import {realpathSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {digestValue, freezeResult, isRecord} from '../packages/codex-app-server-wrapper/src/canonical.mjs';
import {readPreparedAdmissionEvidence, assertPreparedAdmissionCurrent} from '../packages/codex-app-server-wrapper/src/prepared-admission-query.mjs';
import {PREPARED_PENDING_TURN_SCHEMA} from '../packages/codex-app-server-wrapper/src/windows-client-recovery-state.mjs';

const id = value => typeof value === 'string' && value.trim() === value && value.length > 0 && Buffer.byteLength(value) <= 256;
const fail = reason => freezeResult({ok: false, kind: 'block', reason_codes: [`prepared-owner.${reason}`], authority_effect: 'none'});
const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');

// Dependency for the hosted strict callback, not a second router or a hook
// projection. The caller must supply the very RPC used for its turn/start.
// No backend reads, context-body injection, synthetic handoff or tool authority.
export function createHostedPreparedPromptOwner({recovery_state: state, rpc_client: rpc} = {}) {
  if (['pending_turn_intent', 'accepted_turn_results', 'consume_pending_prompt', 'invalidate_pending_prompt', 'continuation_entries']
    .some(name => typeof state?.[name] !== 'function')) throw Error('prepared-owner.durable-owner-required');
  if (typeof rpc?.request !== 'function' || typeof rpc?.inspect !== 'function'
    || typeof rpc?.events?.on !== 'function' || typeof rpc?.events?.off !== 'function') throw Error('prepared-owner.rpc-required');
  // Existing pending work is uncertain, even when its previous admission is null.
  const recovered = state.pending_turn_intent();
  let closed = false, failed = false, busy = false, held = false;
  const unavailable = () => {
    const status = rpc.inspect();
    return closed || failed || status.closed || status.failure || status.transport?.failed
      || status.transport?.closing || status.transport?.connected !== true;
  };
  const onFailure = () => {failed = true;};
  rpc.events.on('failure', onFailure);

  function invalidate(threadId, turnId) {
    held = true;
    try { state.invalidate_pending_prompt(threadId, turnId); }
    catch { return fail('invalidation-retention-failed'); }
    return fail('prompt-revision-conflict');
  }
  async function admit(input) {
    try {
      if (!isRecord(input) || Buffer.byteLength(JSON.stringify(input)) > 96 * 1024) return fail('event-invalid');
      // Snapshot before awaiting the RPC; caller mutation cannot alter admission.
      const event = freezeResult(structuredClone(input));
      if (event.hook_event_name !== 'UserPromptSubmit' || !id(event.session_id) || !id(event.turn_id)) return fail('native-identity-required');
      const pending = state.pending_turn_intent();
      const prior = pending?.thread_id === event.session_id && pending.prompt_admission?.native_turn_id === event.turn_id
        ? pending : state.accepted_turn_results().find(entry => entry.thread_id === event.session_id
          && entry.prompt_admission?.native_turn_id === event.turn_id);
      if (prior) {
        if (prior.prompt_admission.event_digest !== digestValue(event)) return invalidate(event.session_id, event.turn_id);
        return fail('admission-already-consumed');
      }
      if (Object.keys(event).some(key => !['hook_event_name','session_id','turn_id','cwd','prompt','transcript_path','model','permission_mode'].includes(key))
        || ['transcript_path','model','permission_mode'].some(key => event[key] !== undefined && event[key] !== null && typeof event[key] !== 'string')
        || typeof event.prompt !== 'string' || !event.prompt.trim() || event.prompt.length > 65536
        || typeof event.cwd !== 'string' || !isAbsolute(event.cwd)) return fail('event-invalid');
      if (busy) {held = true; return fail('concurrent-admission-held');}
      if (held || unavailable()) return fail('gateway-or-owner-unavailable');
      if (recovered !== null || pending?.schema_version !== PREPARED_PENDING_TURN_SCHEMA || pending.prompt_admission !== null) return fail('fresh-pending-intent-required');
      if (pending.thread_id !== event.session_id || event.cwd !== pending.cwd || realpathSync(pending.cwd) !== pending.cwd
        || sha(event.prompt) !== pending.text_digest) return fail('pending-tuple-mismatch');
      busy = true;
      try {
        const expected = {thread_id: pending.thread_id, request_key: pending.request_key,
          request_binding_digest: pending.request_binding_digest, prompt_sha256: pending.text_digest};
        const evidence = await readPreparedAdmissionEvidence({state, rpc, pending, native_turn_id: event.turn_id, expected});
        if (held || unavailable()) return fail('gateway-or-owner-unavailable');
        const admission = {native_turn_id: event.turn_id, event_digest: digestValue(event),
          prepared_evidence_digest: evidence.evidence_digest,
          model_entry_receipt_digest: evidence.model_entry_receipt.receipt_digest, status: 'consumed'};
        // The existing locked/CAS recovery writer checks the tuple again and
        // fsyncs consumption before any successful digest observation escapes.
        assertPreparedAdmissionCurrent(state, pending, evidence, event.turn_id);
        state.consume_pending_prompt(pending, admission);
        return freezeResult({ok: true, kind: 'prepared', event_digest: admission.event_digest,
          admission_digest: digestValue(admission), evidence, authority_effect: 'none'});
      } finally {busy = false;}
    } catch (error) {held = true; return fail(error.message === 'prepared-admission.evidence-invalid'
      ? 'prepared-evidence-invalid' : 'admission-retention-or-proof-unavailable');}
  }
  return Object.freeze({admit,
    native_turn_held: (thread, turn) => closed || failed || held || state.native_turn_held?.(thread, turn) === true,
    has_continuation: thread => state.continuation_entries().some(entry => entry.thread_id === thread),
    owns_native_turn: (thread, turn) => [state.pending_turn_intent(), ...state.accepted_turn_results()]
      .some(entry => entry?.thread_id === thread && entry.prompt_admission?.native_turn_id === turn),
    close: () => {closed = true; rpc.events.off('failure', onFailure);},
    inspect: () => freezeResult({closed, failed, busy, held, recovered_pending: recovered !== null, authority_effect: 'none'})});
}
