import {digestValue, freezeResult} from '../../codex-app-server-wrapper/src/canonical.mjs';
// Trusted in-process composition seam, not a provider loader or browser input.
// Open Questions: docs/DSH-OWNED-PROVIDER-SEAMS-2026-10-10.md (wrapper package).
const invalid = () => {throw new TypeError('dsh-web.owned-provider-bindings-invalid');};
const descriptors = value => {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid();
  const result = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(result).some(key => typeof key !== 'string'
    || !Object.hasOwn(result[key], 'value'))) invalid();
  return result;
};

/** Capture callbacks once; route only by the normalized journal-owned identity.
 * Unsupported callbacks fail at construction, never silently disappear.
 * The objective owner retains validation, deadlines, AbortSignal and replay.
 */
export function captureDshOwnedProviderBindings(bindings = null, {requirement_tracking = false, semantic_evaluation = false} = {}) {
  if (typeof semantic_evaluation !== 'boolean') invalid();
  if (bindings === null) return null;
  const captured = new Map();
  try {
    Map.prototype.forEach.call(bindings, (binding, consumer) => {
      if (captured.size >= 128 || typeof consumer !== 'string' || !consumer
        || consumer !== consumer.trim() || Buffer.byteLength(consumer) > 256) invalid();
      const row = descriptors(binding);
      if (Object.keys(row).sort().join(',') !== 'lane,providers'
        || row.lane.value !== 'interaction-bound') invalid();
      const providers = descriptors(row.providers.value);
      const names = Object.keys(providers).sort();
      const preflightNames = names.filter(name => name !== 'semantic_input_provider');
      if (names.includes('semantic_input_provider') && !semantic_evaluation
        || !['objective_provider', 'correction_provider,intent_provider,objective_provider'].includes(preflightNames.join(','))
        || names.some(name => typeof providers[name].value !== 'function')) invalid();
      captured.set(consumer, Object.freeze(Object.fromEntries(names.map(name => [name, providers[name].value]))));
    });
  } catch {invalid();}
  if (captured.size === 0) invalid();
  if (typeof requirement_tracking !== 'boolean') invalid();
  const material = {schema_version: 'are.gateway-provider-bindings/v1',
    source: 'owned-preparation-captured-configuration', backend_agent: 'dsh',
    profile_features: {intent_compilation_enabled: [...captured.values()].some(row => !!row.intent_provider),
      semantic_evaluation_enabled: semantic_evaluation && [...captured.values()].some(row => !!row.semantic_input_provider),
      objective_resolution_enabled: true, requirement_tracking_enabled: requirement_tracking},
    invocation_posture: 'not-observed', qualification: 'unqualified', authority_effect: 'none',
    status: 'explicit-bindings-present', consumer_count: captured.size,
    consumers: [...captured.keys()].sort().map(consumer_id => ({consumer_id, lane: 'interaction-bound',
      explicit_providers: Object.keys(captured.get(consumer_id))})), reason_codes: []};
  const inspection = freezeResult({...material, observation_digest: digestValue(material)});
  return Object.freeze({
    inspect: () => inspection,
    requireConsumer(consumer) {
      if (!captured.has(consumer)) throw new Error('dsh-web.owned-provider-consumer-unbound');
    },
    intentProviders(consumer) {
      const row = captured.get(consumer);
      return row?.intent_provider ? Object.freeze({intent_provider: row.intent_provider,
        correction_provider: row.correction_provider}) : null;
    },
    semanticProvider: consumer => captured.get(consumer)?.semantic_input_provider ?? null,
    objectiveProvider(input, options) {
      // This state is materialized by the actual objective owner, not a caller
      // label or the gateway journal's separate queue-consumer identifier.
      const provider = captured.get(input?.state?.consumer_ref)?.objective_provider;
      if (!provider) throw new Error('dsh-web.owned-provider-consumer-unbound');
      return provider(input, options);
    },
  });
}
