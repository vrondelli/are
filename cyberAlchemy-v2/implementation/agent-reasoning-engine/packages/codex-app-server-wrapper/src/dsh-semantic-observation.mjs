import {digestValue, freezeResult, isRecord} from './canonical.mjs';

const FIELDS = ['schema_version', 'source', 'thread_ref', 'binding_digest', 'generation', 'status',
  'checkpoint_digest', 'preparation_event_digest', 'attempt_event_digest', 'completion_event_digest',
  'outcome', 'evaluator_calls', 'authority_effect'];
const DIGESTS = ['checkpoint_digest', 'preparation_event_digest', 'attempt_event_digest', 'completion_event_digest'];
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

// Integrity reference to the current writer generation, not a credential.
export function dshSemanticBindingDigest({thread_ref, binding_id, generation}) {
  return digestValue({thread_ref, binding_id, generation});
}

/** Closed content-free owner read. Retained attempt does not imply running work.
 * Open Questions: ../docs/DSH-SEMANTIC-OBSERVATION-2026-10-10.md.
 */
export function validDshSemanticObservation(value) {
  if (!isRecord(value) || Object.keys(value).sort().join(',') !== [...FIELDS].sort().join(',')
    || value.schema_version !== 'are.dsh-semantic-observation/v1' || value.source !== 'semantic-owner'
    || value.authority_effect !== 'none' || !/^backend-thread:[a-f0-9]{64}$/.test(value.thread_ref ?? '')
    || !digest(value.binding_digest) || !Number.isSafeInteger(value.generation) || value.generation < 1) return false;
  if (['disabled', 'not-retained', 'unavailable'].includes(value.status)) {
    return DIGESTS.every(key => value[key] === null) && value.outcome === null && value.evaluator_calls === null;
  }
  if (!['preparation-retained', 'attempt-retained', 'result-retained'].includes(value.status)
    || !digest(value.checkpoint_digest) || !digest(value.preparation_event_digest)) return false;
  if (value.status === 'preparation-retained') return value.attempt_event_digest === null
    && value.completion_event_digest === null && value.outcome === null && value.evaluator_calls === null;
  if (!digest(value.attempt_event_digest)) return false;
  if (value.status === 'attempt-retained') return value.completion_event_digest === null
    && value.outcome === null && value.evaluator_calls === null;
  return digest(value.completion_event_digest) && ['evaluated', 'block', 'not-applicable'].includes(value.outcome)
    && [0, 1].includes(value.evaluator_calls) && (value.outcome !== 'evaluated' || value.evaluator_calls === 1)
    && (value.outcome !== 'not-applicable' || value.evaluator_calls === 0);
}

export function emptyDshSemanticObservation(identity, status) {
  const value = {schema_version: 'are.dsh-semantic-observation/v1', source: 'semantic-owner',
    thread_ref: identity.thread_ref, binding_digest: dshSemanticBindingDigest(identity), generation: identity.generation,
    status, checkpoint_digest: null, preparation_event_digest: null, attempt_event_digest: null,
    completion_event_digest: null, outcome: null, evaluator_calls: null, authority_effect: 'none'};
  if (!validDshSemanticObservation(value)) throw new TypeError('dsh-semantic.observation-invalid');
  return freezeResult(value);
}
