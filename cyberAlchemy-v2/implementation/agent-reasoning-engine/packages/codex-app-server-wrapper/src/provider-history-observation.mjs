import {assertGatewayProviderServiceOwner, inspectGatewayProviderEndpointOutcomes, GatewayProviderError} from './gateway-provider-endpoint.mjs';
import {digestValue, freezeResult} from './canonical.mjs';

const fields = ['schema_version', 'status', 'backend_agent', 'source_digest', 'snapshot_digest', 'observed_at_unix_ms',
  'record_count', 'retained_output_count', 'unfinished_with_output_count', 'unfinished_without_output_count',
  'evidence_basis', 'automatic_recovery_allowed', 'provider_redispatch_allowed', 'outcome_adoption_allowed', 'qualification', 'authority_effect'];
const closed = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) && Reflect.ownKeys(v).length === keys.length
  && keys.every(k => Object.hasOwn(Object.getOwnPropertyDescriptor(v, k) ?? {}, 'value'));
const hash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const count = v => Number.isSafeInteger(v) && v >= 0 && v <= 128;

export function validProviderHistoryObservation(v) {
  if (!closed(v, fields) || v.schema_version !== 'are.provider-history-observation/v1'
    || !['codex', 'dsh'].includes(v.backend_agent) || !hash(v.source_digest) || !hash(v.snapshot_digest)
    || !Number.isSafeInteger(v.observed_at_unix_ms) || v.observed_at_unix_ms < 1
    || v.automatic_recovery_allowed !== false || v.provider_redispatch_allowed !== false || v.outcome_adoption_allowed !== false
    || v.qualification !== 'unqualified' || v.authority_effect !== 'none') return false;
  if (v.status === 'unsupported') return v.evidence_basis === null
    && [v.record_count, v.retained_output_count, v.unfinished_with_output_count, v.unfinished_without_output_count].every(n => n === null);
  return v.status === 'observed' && v.evidence_basis === 'verified-private-journal-and-output-witnesses'
    && [v.record_count, v.retained_output_count, v.unfinished_with_output_count, v.unfinished_without_output_count].every(count)
    && v.unfinished_with_output_count <= v.retained_output_count
    && v.unfinished_with_output_count + v.unfinished_without_output_count <= v.record_count
    && v.retained_output_count - v.unfinished_with_output_count
      <= v.record_count - v.unfinished_with_output_count - v.unfinished_without_output_count;
}

// Explicit owning-runtime read, not a provider/service factory or renderer read.
// Full evidence verification is bounded but can be costly; never auto-poll it.
export function readProviderHistoryObservation(options) {
  if (!closed(options, ['selected', 'token', 'durable_state'])
    || !closed(options.durable_state, ['state_dir', 'binding_digest'])) throw new GatewayProviderError('gateway.provider-history-options-invalid');
  assertGatewayProviderServiceOwner(options.selected, options.token);
  const inspected = inspectGatewayProviderEndpointOutcomes(options);
  const supported = inspected.retention_support === 'linux-private-files';
  const result = {schema_version: 'are.provider-history-observation/v1', status: supported ? 'observed' : 'unsupported',
    backend_agent: inspected.backend_agent,
    source_digest: digestValue({selection_digest: inspected.selection_digest, selection_sha256: inspected.selection_sha256,
      binding_digest: inspected.binding_digest}), snapshot_digest: inspected.snapshot_digest, observed_at_unix_ms: Date.now(),
    record_count: supported ? inspected.record_count : null,
    retained_output_count: supported ? inspected.completed_with_witness_count + inspected.uncertain_with_witness_count : null,
    unfinished_with_output_count: supported ? inspected.uncertain_with_witness_count : null,
    unfinished_without_output_count: supported ? inspected.uncertain_without_witness_count : null,
    evidence_basis: supported ? 'verified-private-journal-and-output-witnesses' : null,
    automatic_recovery_allowed: false, provider_redispatch_allowed: false, outcome_adoption_allowed: false,
    qualification: 'unqualified', authority_effect: 'none'};
  if (!validProviderHistoryObservation(result)) throw new GatewayProviderError('gateway.provider-history-projection-invalid');
  return freezeResult(result);
}

// Open Questions: a fresh verified local history read proves neither power-loss
// durability, original-owner death, external effects nor recovery permission.
// Native/installed transport and UI history binding remain separate acceptance.
