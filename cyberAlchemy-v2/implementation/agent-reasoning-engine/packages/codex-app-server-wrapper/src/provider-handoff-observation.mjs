import {digestValue, freezeResult, isRecord} from './canonical.mjs';

const FEATURES = ['intent_compilation_enabled', 'semantic_evaluation_enabled', 'objective_resolution_enabled', 'requirement_tracking_enabled'];
const CALLBACKS = new Set(['intent_provider', 'correction_provider', 'semantic_input_provider', 'objective_provider', 'requirement_seed_provider']);
const STATES = new Set(['disabled', 'selected-unprobed', 'selected-transport-observed', 'reconciliation-required', 'closed', 'unavailable']);
const TRANSPORT = new Set(['not-observed', 'peer-authenticated-at-call', 'reply-verified-at-call', 'unavailable']);
const COUNT = value => Number.isSafeInteger(value) && value >= 0;
const closed = (value, keys) => isRecord(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const featureShape = value => closed(value, FEATURES) && FEATURES.every(key => typeof value[key] === 'boolean');

export function validProviderHandoffObservation(value) {
  if (!closed(value, ['schema_version', 'endpoint_status', 'transport_observation', 'active_request_count',
    'binding_status', 'explicit_callback_count', 'features', 'qualification', 'authority_effect'])
    || value.schema_version !== 'are.gateway-provider-observation/v1' || value.qualification !== 'unqualified'
    || value.authority_effect !== 'none' || !STATES.has(value.endpoint_status) || !TRANSPORT.has(value.transport_observation)
    || !['none-bound', 'explicit-bindings-present', 'unavailable'].includes(value.binding_status)
    || !(value.features === null || featureShape(value.features))) return false;
  if (value.binding_status === 'unavailable' ? value.explicit_callback_count !== null
    : !COUNT(value.explicit_callback_count) || value.explicit_callback_count > 640 || value.features === null
      || (value.binding_status === 'none-bound') !== (value.explicit_callback_count === 0)) return false;
  if (value.endpoint_status === 'unavailable') return value.active_request_count === null && value.transport_observation === 'unavailable';
  if (!COUNT(value.active_request_count) || value.active_request_count > 16 || value.transport_observation === 'unavailable') return false;
  if (value.endpoint_status === 'disabled') return value.active_request_count === 0 && value.transport_observation === 'not-observed';
  if (value.endpoint_status === 'closed' && value.active_request_count !== 0) return false;
  if (value.endpoint_status === 'selected-unprobed' && value.transport_observation !== 'not-observed') return false;
  if (value.endpoint_status === 'selected-transport-observed' && value.transport_observation === 'not-observed') return false;
  if (value.endpoint_status === 'reconciliation-required' && value.transport_observation === 'not-observed') return false;
  return true;
}

function bindingSummary(value) {
  const unavailable = {binding_status: 'unavailable', explicit_callback_count: null, features: null};
  try {
    if (!closed(value, ['schema_version', 'source', 'backend_agent', 'profile_features', 'invocation_posture',
      'qualification', 'authority_effect', 'status', 'consumer_count', 'consumers', 'reason_codes', 'observation_digest'])
      || value.schema_version !== 'are.gateway-provider-bindings/v1'
      || !['factory-captured-configuration', 'owned-preparation-captured-configuration'].includes(value.source)
      || value.source === 'owned-preparation-captured-configuration' && value.backend_agent !== 'dsh'
      || !['codex', 'dsh'].includes(value.backend_agent) || !featureShape(value.profile_features)
      || value.invocation_posture !== 'not-observed' || value.qualification !== 'unqualified' || value.authority_effect !== 'none'
      || !Array.isArray(value.reason_codes) || value.reason_codes.length > 16
      || value.reason_codes.some(key => typeof key !== 'string' || key.length > 128)) return unavailable;
    if (value.status === 'unavailable') {
      if (value.consumer_count !== null || value.consumers !== null) return unavailable;
    } else if (!['none-bound', 'explicit-bindings-present'].includes(value.status)
      || !COUNT(value.consumer_count) || value.consumer_count > 128 || !Array.isArray(value.consumers)
      || value.consumers.length !== value.consumer_count || value.consumers.some(row =>
        !closed(row, ['consumer_id', 'lane', 'explicit_providers']) || typeof row.consumer_id !== 'string'
        || row.consumer_id.length < 1 || row.consumer_id.length > 256 || !['interaction-bound', 'plan-bound'].includes(row.lane)
        || !Array.isArray(row.explicit_providers) || row.explicit_providers.length > 5
        || row.explicit_providers.some(key => !CALLBACKS.has(key))
        || new Set(row.explicit_providers).size !== row.explicit_providers.length)
      || new Set(value.consumers.map(row => row.consumer_id)).size !== value.consumer_count) return unavailable;
    const {observation_digest, ...material} = value;
    if (digestValue(material) !== observation_digest) return unavailable;
    const count = value.consumers?.reduce((sum, row) => sum + row.explicit_providers.length, 0) ?? null;
    if (value.status !== 'unavailable' && (value.status === 'none-bound') !== (count === 0)) return unavailable;
    return {binding_status: value.status, explicit_callback_count: count, features: value.profile_features};
  } catch {return unavailable;}
}
function endpointSummary(value) {
  const unavailable = {endpoint_status: 'unavailable', transport_observation: 'unavailable', active_request_count: null};
  if (value === null) return {endpoint_status: 'disabled', transport_observation: 'not-observed', active_request_count: 0};
  if (!closed(value, ['schema_version', 'status', 'selection_digest', 'selection_sha256', 'backend_agent',
    'active_request_count', 'limits', 'transport_observation', 'qualification', 'authority_effect'])
    || value.schema_version !== 'are.gateway-provider-endpoint/v1' || value.qualification !== 'unqualified'
    || value.authority_effect !== 'none' || !['codex', 'dsh'].includes(value.backend_agent)
    || !/^[a-f0-9]{64}$/.test(value.selection_digest ?? '') || !/^[a-f0-9]{64}$/.test(value.selection_sha256 ?? '')
    || !closed(value.limits, ['timeout_ms', 'max_frame_bytes', 'max_in_flight'])
    || !COUNT(value.limits.timeout_ms) || value.limits.timeout_ms < 1 || value.limits.timeout_ms > 30000
    || !COUNT(value.limits.max_frame_bytes) || value.limits.max_frame_bytes < 1024 || value.limits.max_frame_bytes > 1048576
    || !COUNT(value.limits.max_in_flight) || value.limits.max_in_flight < 1 || value.limits.max_in_flight > 16
    || !COUNT(value.active_request_count) || value.active_request_count > value.limits.max_in_flight
    || !STATES.has(value.status) || ['disabled', 'unavailable'].includes(value.status)) return unavailable;
  return {endpoint_status: value.status, transport_observation: value.transport_observation, active_request_count: value.active_request_count};
}

// Trusted synchronous inspection only; never construct a wrapper, invoke a
// reasoning callback or persist any identifier/token/path/input/output. Absent
// factory inspection is unknown, not evidence of zero callbacks/defaults.
export function readProviderHandoffObservation({factory, owned_binding_inspector = null, endpoint_inspector = null} = {}) {
  const read = fn => {
    try {
      const result = fn();
      if (result && typeof result.then === 'function') {Promise.resolve(result).catch(() => {}); return undefined;}
      return result;
    } catch {return undefined;}
  };
  let descriptor = null;
  try {descriptor = typeof factory === 'function' ? Object.getOwnPropertyDescriptor(factory, 'inspectProviderBindings') : null;}
  catch {/* An opaque host factory is unavailable, not proof of zero bindings. */}
  // A DSH preparation owner exposes its own captured configuration; do not
  // construct a Codex factory or label this evidence as factory-owned.
  const bindings = bindingSummary(typeof owned_binding_inspector === 'function' ? read(owned_binding_inspector)
    : typeof descriptor?.value === 'function' ? read(descriptor.value) : undefined);
  let endpoint = endpointSummary(endpoint_inspector === null ? null : read(endpoint_inspector));
  const seal = projection => freezeResult({schema_version: 'are.gateway-provider-observation/v1', ...projection,
    ...bindings, qualification: 'unqualified', authority_effect: 'none'});
  let result = seal(endpoint);
  if (!validProviderHandoffObservation(result)) {
    endpoint = {endpoint_status: 'unavailable', transport_observation: 'unavailable', active_request_count: null};
    result = seal(endpoint);
  }
  return result;
}

// Open Questions: actual interpreter/domain qualification and persistent peer
// reconciliation remain on the finishing roadmap. This is client-state evidence.
