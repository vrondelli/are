import {digestValue, freezeResult, isRecord} from './canonical.mjs';

export const CODEX_SEMANTIC_OBSERVATION_SCHEMA = 'are.codex-semantic-observation/v1';
const keys = ['schema_version', 'source', 'thread_ref', 'status', 'checkpoint_digest',
  'event_digest', 'result_digest', 'disposition', 'evaluator_calls', 'authority_effect'];
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

export function emptyCodexSemanticObservation(thread_ref, status = 'not-retained') {
  return freezeResult({schema_version: CODEX_SEMANTIC_OBSERVATION_SCHEMA, source: 'codex-semantic-owner',
    thread_ref, status, checkpoint_digest: null, event_digest: null, result_digest: null,
    disposition: null, evaluator_calls: null, authority_effect: 'none'});
}

export function validCodexSemanticObservation(value, thread_ref = value?.thread_ref) {
  if (value === undefined || value === null) return true; // Older read peers remain compatible.
  if (!isRecord(value) || Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))
    || value.schema_version !== CODEX_SEMANTIC_OBSERVATION_SCHEMA || value.source !== 'codex-semantic-owner'
    || value.authority_effect !== 'none' || !/^backend-thread:[0-9a-f]{64}$/.test(value.thread_ref ?? '')
    || value.thread_ref !== thread_ref) return false;
  const noResult = value.result_digest === null && value.disposition === null && value.evaluator_calls === null;
  if (['disabled', 'not-retained', 'unavailable'].includes(value.status)) {
    return value.checkpoint_digest === null && value.event_digest === null && noResult;
  }
  if (!digest(value.checkpoint_digest) || !digest(value.event_digest)) return false;
  if (value.status === 'preparation-retained') return noResult;
  return value.status === 'result-retained' && digest(value.result_digest)
    && ['disabled', 'block', 'not-applicable', 'evaluated'].includes(value.disposition)
    && [0, 1].includes(value.evaluator_calls)
    && (value.disposition !== 'evaluated' || value.evaluator_calls === 1)
    && (!['disabled', 'not-applicable'].includes(value.disposition) || value.evaluator_calls === 0);
}

// Only the wrapper owner supplies its verified ledger. Reads do not evaluate,
// append, seal, checkpoint, or consult provider callbacks. No "running" claim:
// Codex does not retain a separate semantic-attempt checkpoint today.
export function observeCodexSemanticCheckpoints({ledger, enabled, thread_id, thread} = {}) {
  const threadRef = `backend-thread:${digestValue(thread_id)}`;
  const empty = status => emptyCodexSemanticObservation(threadRef, status);
  if (thread?.thread_ref !== threadRef) return empty('unavailable');
  if (!enabled) return empty('disabled');
  try {
    if (thread.phase === 'turn-completed') {
      const entries = ledger.frontiers().filter(entry => entry.frontier?.frontier_digest === thread.latest_frontier_digest
        && entry.checkpoint?.checkpoint_digest === thread.checkpoint_digest
        && entry.frontier?.state?.schema_version === 'are.codex-completion-frontier-state/v1'
        && entry.frontier.state.thread_id === thread_id);
      if (entries.length !== 1) return empty('unavailable');
      const entry = entries[0], result = entry.frontier.state.semantic_completion;
      if (!isRecord(result) || result.schema_version !== 'are.codex-semantic-completion/v1'
        || result.authority_effect !== 'none') return empty('unavailable');
      const material = {...result}; delete material.summary_digest;
      if (result.disposition !== 'disabled' && result.summary_digest !== digestValue(material)) return empty('unavailable');
      const value = {...empty('result-retained'), checkpoint_digest: entry.checkpoint.checkpoint_digest,
        event_digest: entry.event?.event_digest, result_digest: digestValue(result),
        disposition: result.disposition, evaluator_calls: result.evaluator_calls};
      return validCodexSemanticObservation(value, threadRef) ? freezeResult(value) : empty('unavailable');
    }
    if (!['dispatch-pending', 'turn-active', 'recovery-unverified'].includes(thread.phase)) return empty('not-retained');
    const events = ledger.snapshot().filter(event => event.event_kind === 'semantic-turn-state-prepared'
      && event.content?.state?.thread_id === thread_id
      && event.content.state.reasoning_checkpoint_digest === thread.checkpoint_digest);
    const proofs = events.flatMap(event => {
      const state = event.content.state, stateDigest = digestValue(state);
      if (state.schema_version !== 'are.codex-semantic-turn-state/v1' || event.content.state_digest !== stateDigest) return [];
      return ledger.checkpoints().filter(checkpoint => checkpoint.checkpoint_kind === 'before-model-request'
        && checkpoint.subject_digest === stateDigest
        && ledger.getEpoch(checkpoint.epoch_digest)?.event_digests?.includes(event.event_digest))
        .map(checkpoint => ({event, checkpoint}));
    });
    if (proofs.length !== 1) return empty(proofs.length ? 'unavailable' : 'not-retained');
    const value = {...empty('preparation-retained'), checkpoint_digest: proofs[0].checkpoint.checkpoint_digest,
      event_digest: proofs[0].event.event_digest};
    return validCodexSemanticObservation(value, threadRef) ? freezeResult(value) : empty('unavailable');
  } catch { return empty('unavailable'); }
}
