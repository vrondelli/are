// Gateway inbox meaning, not the generic Evolution record schema or evidence
// that a digest names an authenticated native completion. No I/O or effects.
import {IMPROVEMENT_SIGNAL_SCHEMA, verifyEvolutionRecord} from "../index.mjs";
import {digestValue} from '../../codex-app-server-wrapper/src/canonical.mjs';

export const MAX_GATEWAY_COMPLETION_SIGNAL_BYTES = 2048;
const KEYS = ["authority_effect", "confidence", "expected_value", "kind", "metric", "observed_value",
  "occurred_at", "provenance_refs", "record_digest", "record_id", "schema_version", "scope", "source_result_ref"]
  .sort().join(",");
const SOURCE = /^codex-turn-completed:([a-f0-9]{64})$/;
const PROVENANCE = /^(codex-completion|semantic-summary|context-envelope|reasoning-receipt|continuation-decision):([a-f0-9]{64})$/;
const FEEDBACK_DISPOSITIONS = ['pending', 'applied', 'dismissed', 'superseded', 'retracted'];
const FEEDBACK_REFS = ['learning-feedback-event', 'learning-checkpoint', 'learning-subject', 'learning-binding', 'learning-feedback'];

export function validLearningFeedbackReceipt(receipt) {
  try {
    if (!receipt || Object.keys(receipt).sort().join(',') !== 'authority_effect,binding_digest,checkpoint_digest,disposition,event_digest,feedback_digest,receipt_digest,schema_version,subject_digest'
      || Reflect.ownKeys(receipt).length !== Object.keys(receipt).length
      || receipt.schema_version !== 'are.learning-feedback-evolution-receipt/v1'
      || receipt.authority_effect !== 'none' || !FEEDBACK_DISPOSITIONS.includes(receipt.disposition)
      || !['binding_digest', 'checkpoint_digest', 'event_digest', 'feedback_digest', 'subject_digest', 'receipt_digest']
        .every(key => typeof receipt[key] === 'string' && /^[a-f0-9]{64}$/.test(receipt[key]))) return false;
    const {receipt_digest, ...material} = receipt;
    return digestValue(material) === receipt_digest;
  } catch {return false;}
}

export function validGatewayFeedbackSignal(signal) {
  try {
    if (!signal || Object.keys(signal).sort().join(',') !== KEYS
      || Reflect.ownKeys(signal).length !== Object.keys(signal).length
      || Buffer.byteLength(JSON.stringify(signal)) > MAX_GATEWAY_COMPLETION_SIGNAL_BYTES
      || !FEEDBACK_DISPOSITIONS.some(value => signal.kind === `interaction-feedback-${value}`)
      || signal.scope !== 'are.learning-owner.feedback-transitions'
      || signal.metric !== 'feedback_transition_count' || signal.observed_value !== 1
      || signal.expected_value !== null || signal.confidence !== null || signal.occurred_at !== null
      || !/^learning-feedback-event:[a-f0-9]{64}$/.test(signal.source_result_ref ?? '')
      || !Array.isArray(signal.provenance_refs) || signal.provenance_refs.length !== FEEDBACK_REFS.length) return false;
    return FEEDBACK_REFS.every(kind => signal.provenance_refs.filter(ref => typeof ref === 'string'
      && new RegExp(`^${kind}:[a-f0-9]{64}$`).test(ref)).length === 1)
      && signal.provenance_refs.includes(signal.source_result_ref)
      && verifyEvolutionRecord(signal, IMPROVEMENT_SIGNAL_SCHEMA).ok;
  } catch {return false;}
}

export const validGatewayEvolutionSignal = signal => validGatewayCompletionSignal(signal) || validGatewayFeedbackSignal(signal);

export function validGatewayCompletionSignal(signal) {
  try {
    if (!signal || typeof signal !== "object" || Array.isArray(signal)
      || Object.keys(signal).sort().join(",") !== KEYS
      || Reflect.ownKeys(signal).length !== Object.keys(signal).length
      || Buffer.byteLength(JSON.stringify(signal)) > MAX_GATEWAY_COMPLETION_SIGNAL_BYTES
      || signal.kind !== "semantic-evaluation-blocked"
      || signal.scope !== "are.codex-wrapper.semantic-completion"
      || signal.observed_value !== 1 || signal.expected_value !== 0
      || signal.metric !== "blocked_completion_count"
      || signal.occurred_at !== null || signal.confidence !== null
      || typeof signal.source_result_ref !== "string") return false;
    const source = SOURCE.exec(signal.source_result_ref);
    if (!source || !Array.isArray(signal.provenance_refs)
      || signal.provenance_refs.length < 2 || signal.provenance_refs.length > 5) return false;
    const kinds = new Set();
    for (const ref of signal.provenance_refs) {
      const match = typeof ref === "string" ? PROVENANCE.exec(ref) : null;
      if (!match || kinds.has(match[1])
        || match[1] === "codex-completion" && match[2] !== source[1]) return false;
      kinds.add(match[1]);
    }
    return kinds.has("codex-completion") && kinds.has("semantic-summary")
      && verifyEvolutionRecord(signal, IMPROVEMENT_SIGNAL_SCHEMA).ok;
  } catch { return false; }
}
