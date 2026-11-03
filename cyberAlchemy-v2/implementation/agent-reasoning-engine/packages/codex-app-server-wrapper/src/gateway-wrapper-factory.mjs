import {createCodexAppServerWrapper} from './wrapper.mjs';
import {deriveGatewayReasoningStateProfile} from './gateway-reasoning-state.mjs';
import {selectHostedFeedbackCueProvider} from './hosted-feedback-cues.mjs';
import {digestValue, freezeResult} from './canonical.mjs';

const PROVIDERS = new Set(['intent_provider', 'correction_provider', 'semantic_input_provider',
  'objective_provider', 'requirement_seed_provider']);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function bindingObservation(profile, backend, clients, bindings) {
  const base = {schema_version: 'are.gateway-provider-bindings/v1', source: 'factory-captured-configuration',
    backend_agent: backend, profile_features: {
      intent_compilation_enabled: profile.intent_compilation?.enabled === true,
      semantic_evaluation_enabled: profile.semantic_evaluation?.enabled === true,
      objective_resolution_enabled: profile.objective_resolution?.enabled === true,
      requirement_tracking_enabled: profile.objective_resolution?.requirement_tracking === true},
    invocation_posture: 'not-observed', qualification: 'unqualified', authority_effect: 'none'};
  const unavailable = () => ({...base, status: 'unavailable', consumer_count: null, consumers: null,
    reason_codes: ['gateway.provider-observation-budget-exceeded']});
  let value;
  if (clients.size > 128 || [...clients.keys()].some(id => id.length > 256)) value = unavailable();
  else {
    const consumers = [...clients].map(([consumer_id, client]) => ({consumer_id, lane: client.lane,
      explicit_providers: Object.keys(bindings.get(consumer_id) ?? {}).sort()}))
      .sort((a, b) => a.consumer_id < b.consumer_id ? -1 : a.consumer_id > b.consumer_id ? 1 : 0);
    value = {...base, status: consumers.some(row => row.explicit_providers.length > 0)
      ? 'explicit-bindings-present' : 'none-bound', consumer_count: clients.size, consumers, reason_codes: []};
    if (Buffer.byteLength(JSON.stringify(value)) > 128 * 1024) value = unavailable();
  }
  return freezeResult({...value, observation_digest: digestValue(value)});
}

function captureBindings(bindings, clients) {
  const captured = new Map();
  if (bindings === undefined) return captured;
  const invalid = () => {throw new TypeError('gateway.provider-binding-invalid');};
  if (!(bindings instanceof Map)) invalid();
  for (const [consumer, binding] of bindings) {
    if (!clients.has(consumer) || !record(binding)
      || Reflect.ownKeys(binding).some(key => key !== 'lane' && key !== 'providers')
      || binding.lane !== clients.get(consumer).lane || !record(binding.providers)) invalid();
    const providers = {};
    for (const key of Reflect.ownKeys(binding.providers)) {
      if (!PROVIDERS.has(key) || typeof binding.providers[key] !== 'function') invalid();
      providers[key] = binding.providers[key];
    }
    captured.set(consumer, Object.freeze(providers));
  }
  return captured;
}

// Trusted in-process host seam, not a provider loader or an authorization grant.
// Keep owner-loaded profiles by identity; cloning them loses private verification.
export function createGatewayWrapperFactory({loaded, effective_profile, backend_agent,
  module_port, continuity_provider, selected_plan = null, managed_learning_selection = null,
  reasoning_state_directory = null, allow_hosted_effects = false, hosted_effect_root = null, allow_prepared_continuations = false,
  allow_acknowledged_prepared_prompts = false,
  allow_compact_prepared_context = false,
  allow_compact_ordinary_context = false,
  allow_owner_text_context = false,
  evolution_intake_provider = () => null, provider_bindings,
  wrapper_constructor = createCodexAppServerWrapper} = {}) {
  if (!record(loaded) || !record(effective_profile)
    || !Array.isArray(effective_profile.gateway?.allowed_clients)
    || !['codex', 'dsh'].includes(backend_agent)
    || typeof wrapper_constructor !== 'function' || typeof evolution_intake_provider !== 'function'
    || typeof allow_prepared_continuations !== 'boolean' || allow_prepared_continuations && backend_agent !== 'codex'
    || typeof allow_acknowledged_prepared_prompts !== 'boolean'
    || allow_acknowledged_prepared_prompts && (!allow_prepared_continuations || backend_agent !== 'codex')
    || typeof allow_compact_prepared_context !== 'boolean'
    || allow_compact_prepared_context && !allow_acknowledged_prepared_prompts
    || typeof allow_compact_ordinary_context !== 'boolean'
    || allow_compact_ordinary_context && (backend_agent !== 'codex' || allow_prepared_continuations
      || allow_acknowledged_prepared_prompts || allow_compact_prepared_context)
    || typeof allow_owner_text_context !== 'boolean'
    || allow_owner_text_context && (backend_agent !== 'codex' || !allow_compact_prepared_context
      || !allow_prepared_continuations || !allow_acknowledged_prepared_prompts || allow_compact_ordinary_context
      || effective_profile.protocol_binding?.observed_codex_version !== 'codex-cli 0.162.0-alpha.17.2')) {
    throw new TypeError('gateway.wrapper-factory-invalid');
  }
  const profileTemplate = structuredClone(effective_profile);
  const clients = new Map();
  for (const client of profileTemplate.gateway.allowed_clients) {
    if (!record(client) || typeof client.consumer_id !== 'string' || client.consumer_id.length === 0
      || !['interaction-bound', 'plan-bound'].includes(client.lane) || clients.has(client.consumer_id)) {
      throw new TypeError('gateway.wrapper-factory-invalid');
    }
    clients.set(client.consumer_id, client);
  }
  const providers = captureBindings(provider_bindings, clients);
  const ownerInputs = {decision_profile: loaded.decision_profile, definition_catalog: loaded.definition_catalog,
    ontology_snapshot: loaded.ontology_snapshot, source_snapshot: loaded.source_snapshot,
    context_source_provider: loaded.context_source_provider, semantic_profile: loaded.semantic_profile};
  const learning = managed_learning_selection === null ? null : structuredClone(managed_learning_selection);
  const plan = selected_plan ? {plan_context_provider: selected_plan.provider,
    plan_source_observer: selected_plan.observeSources} : {};
  const effectRoot = allow_hosted_effects ? hosted_effect_root?.root : null;

  const factory = ({consumer_id, lane} = {}) => {
    const client = clients.get(consumer_id);
    if (!client || client.lane !== lane) throw new TypeError('gateway.consumer-not-authorized');
    const profile = structuredClone(profileTemplate);
    profile.turn_bindings.default = {...profile.turn_bindings.default, lane, consumer_ref: consumer_id,
      purpose: lane === 'plan-bound' ? 'persistent-plan-client' : 'persistent-human-chat-client',
      ...(lane === 'plan-bound' ? {window_ref: client.window_ref, request_id: client.request_id} : {})};
    profile.reasoning_state = deriveGatewayReasoningStateProfile(profileTemplate, consumer_id, reasoning_state_directory);
    const ownedLearningSelected = learning !== null && consumer_id === learning.consumer_id && lane === learning.lane;
    const preparedContinuations = allow_prepared_continuations && consumer_id === 'codex:human-chat' && lane === 'interaction-bound';
    const compactPrepared = allow_compact_prepared_context && preparedContinuations;
    const compactOrdinary = allow_compact_ordinary_context && consumer_id === 'codex:human-chat' && lane === 'interaction-bound';
    if (compactPrepared || compactOrdinary) profile.context_projection = {...profile.context_projection,
      lossless_delivery_projection: true, native_context_chunks: true};
    if (ownedLearningSelected) profile.interaction_learning = structuredClone(learning.configuration);
    // Intake is initialized after gateway construction by the CLI; do not capture its initial null value.
    const intake = evolution_intake_provider();
    return wrapper_constructor({loaded_profile: profile, ...ownerInputs, ...plan,
      ...(ownedLearningSelected && learning.mode === 'observe' ? {expected_interaction_learning_mode: 'observe'} : {}),
      require_bound_effect_route: true, allow_hosted_effect_tool: allow_hosted_effects,
      allow_prepared_continuations: preparedContinuations,
      allow_acknowledged_prepared_prompts: allow_acknowledged_prepared_prompts && preparedContinuations,
      ...(compactPrepared ? {allow_lossless_symbol_dictionary: true, allow_compact_delivery_evidence: true} : {}),
      ...(allow_owner_text_context && compactPrepared ? {allow_owner_text_context: true} : {}),
      ...(compactOrdinary ? {allow_compact_ordinary_context: true} : {}),
      ...(allow_hosted_effects ? {hosted_effect_repository_root: effectRoot} : {}),
      interaction_input_provider: selectHostedFeedbackCueProvider({consumer_id, lane,
        learning_enabled: backend_agent === 'codex' && profile.interaction_learning?.enabled === true}),
      require_hosted_input_attestation: compactOrdinary || preparedContinuations || backend_agent === 'codex' && profile.interaction_learning?.enabled === true,
      ...(module_port !== undefined ? {module_port} : {}), continuity_binding_provider: continuity_provider,
      ...(intake ? {evolution_signal_provider: intake.signal_provider,
        evolution_signal_factory: intake.signal_factory, evolution_signal_sink: intake.signal_sink,
        interaction_evolution: {feedback_sink: intake.feedback_sink}} : {}),
      ...providers.get(consumer_id),
    });
  };
  // Static membership evidence only: inspection must not construct a wrapper,
  // invoke any provider/intake getter, or infer runtime/interpreter quality.
  const observation = bindingObservation(profileTemplate, backend_agent, clients, providers);
  Object.defineProperty(factory, 'inspectProviderBindings', {value: () => observation});
  return factory;
}

// Open Questions: operational provider selection, joined context-budget admission
// and native backend qualification are owned by the finishing roadmap, not this seam.
