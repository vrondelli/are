import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import test from 'node:test';
import * as api from '../index.mjs';
import {createManagedPlanContextProvider} from '../src/managed-plan-context.mjs';
import {materializeRequirementSnapshot} from '../../request-intent-runtime/index.mjs';
import {selectSemanticDomain} from '../../semantic-input-runtime/index.mjs';

function fixture() {
  const loaded = {decision_profile: Object.freeze({fixture: 'policy-identity'}),
    semantic_profile: Object.freeze({fixture: 'owner-identity'}), definition_catalog: {}, ontology_snapshot: {},
    source_snapshot: [], context_source_provider: () => ({ok: true})};
  const profile = {profile_id: 'factory-fixture', turn_bindings: {default: {purpose: 'original', lane: 'interaction-bound'}},
    interaction_learning: {enabled: false}, reasoning_state: {ledger_id: 'factory-fixture'},
    gateway: {reasoning_state: {mode: 'process-memory'}, allowed_clients: [
      {consumer_id: 'codex:human-chat', lane: 'interaction-bound'},
      {consumer_id: 'codex:planner', lane: 'plan-bound', window_ref: 'fixture-window', request_id: 'fixture-request'}]}};
  return {loaded, effective_profile: profile, backend_agent: 'codex', module_port: {},
    continuity_provider: () => ({fixture: 'continuity'})};
}

test('owner-text factory explicitly binds only the alpha17 prepared human lane and preserves defaults',()=>{
  const options=fixture();options.effective_profile.protocol_binding={observed_codex_version:'codex-cli 0.162.0-alpha.17.2'};
  const selected={...options,allow_prepared_continuations:true,allow_acknowledged_prepared_prompts:true,
    allow_compact_prepared_context:true,allow_owner_text_context:true,wrapper_constructor:input=>input};
  const factory=api.createGatewayWrapperFactory(selected),human=factory({consumer_id:'codex:human-chat',lane:'interaction-bound'});
  assert.equal(human.allow_owner_text_context,true);assert.equal(human.require_hosted_input_attestation,true);
  assert.equal(human.allow_lossless_symbol_dictionary,true);assert.equal(human.allow_compact_delivery_evidence,true);
  const planner=factory({consumer_id:'codex:planner',lane:'plan-bound'});
  assert.equal(planner.allow_owner_text_context,undefined);
  assert.equal(api.createGatewayWrapperFactory({...selected,allow_owner_text_context:false})
    ({consumer_id:'codex:human-chat',lane:'interaction-bound'}).allow_owner_text_context,undefined);
  for(const change of [{allow_owner_text_context:'true'},{backend_agent:'dsh'},{allow_compact_prepared_context:false},
    {allow_prepared_continuations:false},{allow_acknowledged_prepared_prompts:false},{allow_compact_ordinary_context:true},
    {effective_profile:{...options.effective_profile,protocol_binding:{observed_codex_version:'codex-cli 0.162.0-alpha.2'}}}])
    assert.throws(()=>api.createGatewayWrapperFactory({...selected,...change}));
});

test('public gateway factory is the actual CLI construction seam, not a second inline builder', () => {
  assert.equal(typeof api.createGatewayWrapperFactory, 'function');
  const source = readFileSync(new URL('../bin/are-codex-gateway.mjs', import.meta.url), 'utf8');
  assert.match(source, /const gatewayWrapperFactory = createGatewayWrapperFactory\(/);
  assert.match(source, /wrapper_factory:\s*gatewayWrapperFactory/);
  assert.match(source, /provider_bindings:\s*gatewayWrapperFactory\.inspectProviderBindings\(\)/);
  assert.doesNotMatch(source, /wrapper_factory:\s*\(\{consumer_id, lane\}\)\s*=>/);
});

test('scoped callbacks preserve function and owner-profile identity, with no calls during registration/construction', () => {
  const options = fixture(); let calls = 0, captured;
  const callback = () => {calls++;};
  const bindings = new Map([['codex:human-chat', {lane: 'interaction-bound', providers: {
    intent_provider: callback, correction_provider: callback, semantic_input_provider: callback,
    objective_provider: callback, requirement_seed_provider: callback}}]]);
  const factory = api.createGatewayWrapperFactory({...options, provider_bindings: bindings,
    wrapper_constructor: input => {captured = input; return input;}});
  bindings.get('codex:human-chat').providers.intent_provider = () => {throw Error('late replacement');};
  bindings.clear();
  factory({consumer_id: 'codex:human-chat', lane: 'interaction-bound'});
  for (const key of ['intent_provider', 'correction_provider', 'semantic_input_provider', 'objective_provider', 'requirement_seed_provider']) {
    assert.equal(captured[key], callback);
  }
  assert.equal(captured.semantic_profile, options.loaded.semantic_profile);
  assert.equal(captured.decision_profile, options.loaded.decision_profile);
  assert.equal(captured.context_source_provider, options.loaded.context_source_provider);
  assert.equal(calls, 0);
  const other = factory({consumer_id: 'codex:planner', lane: 'plan-bound'});
  assert.equal(other.intent_provider, undefined);
  assert.equal(other.semantic_input_provider, undefined);
  assert.equal(calls, 0);
});

test('no bindings keeps provider defaults unselected, and lane/state/effect options retain old construction', () => {
  const options = fixture(), original = structuredClone(options.effective_profile);
  const factory = api.createGatewayWrapperFactory({...options, wrapper_constructor: input => input});
  const human = factory({consumer_id: 'codex:human-chat', lane: 'interaction-bound'});
  assert.equal(human.intent_provider, undefined); assert.equal(human.correction_provider, undefined);
  assert.equal(human.semantic_input_provider, undefined);
  assert.equal(human.require_bound_effect_route, true); assert.equal(human.allow_hosted_effect_tool, false);
  assert.equal(human.require_hosted_input_attestation, false);
  assert.equal(human.loaded_profile.turn_bindings.default.consumer_ref, 'codex:human-chat');
  assert.equal(human.loaded_profile.reasoning_state.storage_mode, 'process-memory');
  assert.equal(human.continuity_binding_provider, options.continuity_provider);
  const planner = factory({consumer_id: 'codex:planner', lane: 'plan-bound'});
  assert.equal(planner.loaded_profile.turn_bindings.default.window_ref, 'fixture-window');
  assert.equal(planner.loaded_profile.turn_bindings.default.request_id, 'fixture-request');
  assert.deepEqual(options.effective_profile, original);
});

test('prepared continuations are explicit, signed and confined to the owned Codex human lane', () => {
  const options = fixture(), factory = api.createGatewayWrapperFactory({...options, allow_prepared_continuations: true, wrapper_constructor: input => input});
  const human = factory({consumer_id: 'codex:human-chat', lane: 'interaction-bound'});
  assert.equal(human.allow_prepared_continuations, true); assert.equal(human.require_hosted_input_attestation, true);
  const planner = factory({consumer_id: 'codex:planner', lane: 'plan-bound'}); assert.equal(planner.allow_prepared_continuations, false);
  assert.throws(() => api.createGatewayWrapperFactory({...options, backend_agent: 'dsh', allow_prepared_continuations: true}), /factory-invalid/);
  assert.throws(() => api.createGatewayWrapperFactory({...options, allow_prepared_continuations: 'true'}), /factory-invalid/);
});
test('acknowledged preparation is default-off, requires the signed Codex mode and cannot enter other lanes', () => {
  const options = fixture();
  const defaults = api.createGatewayWrapperFactory({...options, wrapper_constructor: input => input});
  assert.equal(defaults({consumer_id:'codex:human-chat',lane:'interaction-bound'}).allow_acknowledged_prepared_prompts, false);
  const selected = api.createGatewayWrapperFactory({...options, allow_prepared_continuations:true,
    allow_acknowledged_prepared_prompts:true, wrapper_constructor:input=>input});
  const human = selected({consumer_id:'codex:human-chat',lane:'interaction-bound'});
  assert.equal(human.allow_acknowledged_prepared_prompts,true); assert.equal(human.require_hosted_input_attestation,true);
  assert.equal(selected({consumer_id:'codex:planner',lane:'plan-bound'}).allow_acknowledged_prepared_prompts,false);
  for(const changed of [{allow_acknowledged_prepared_prompts:'true'}, {allow_acknowledged_prepared_prompts:true},
    {backend_agent:'dsh',allow_prepared_continuations:true,allow_acknowledged_prepared_prompts:true}])
    assert.throws(()=>api.createGatewayWrapperFactory({...options,...changed}),/factory-invalid/);
});

test('compact prepared context is explicit, ACK-dependent and confined to the owned human factory profile', () => {
  const options = fixture(), original = structuredClone(options.effective_profile);
  const selected = api.createGatewayWrapperFactory({...options, allow_prepared_continuations: true,
    allow_acknowledged_prepared_prompts: true, allow_compact_prepared_context: true, wrapper_constructor: input => input});
  const human = selected({consumer_id: 'codex:human-chat', lane: 'interaction-bound'});
  assert.equal(human.allow_lossless_symbol_dictionary, true); assert.equal(human.allow_compact_delivery_evidence, true);
  assert.deepEqual(human.loaded_profile.context_projection, {lossless_delivery_projection: true, native_context_chunks: true});
  const planner = selected({consumer_id: 'codex:planner', lane: 'plan-bound'});
  assert.equal(planner.allow_compact_delivery_evidence, undefined); assert.equal(planner.loaded_profile.context_projection, undefined);
  assert.deepEqual(options.effective_profile, original);
  const defaults = api.createGatewayWrapperFactory({...options, wrapper_constructor: input => input})({consumer_id: 'codex:human-chat', lane: 'interaction-bound'});
  assert.equal(defaults.loaded_profile.context_projection, undefined); assert.equal(defaults.allow_lossless_symbol_dictionary, undefined);
  for (const change of [{allow_compact_prepared_context: 'true'}, {allow_compact_prepared_context: true},
    {allow_prepared_continuations: true, allow_compact_prepared_context: true}])
    assert.throws(() => api.createGatewayWrapperFactory({...options, ...change}), /factory-invalid/);
});

test('Observe overlay, plan and late Evolution intake remain scoped and do not apply lessons', () => {
  const options = fixture(); let intake = null;
  const plan = {provider: () => ({}), observeSources: () => ({})};
  const selection = {consumer_id: 'codex:human-chat', lane: 'interaction-bound', mode: 'observe',
    configuration: {enabled: true, participant_ref: 'fixture:host', product_ref: 'ARE', policy: {mode: 'observe'}}};
  const factory = api.createGatewayWrapperFactory({...options, selected_plan: plan,
    managed_learning_selection: selection, evolution_intake_provider: () => intake,
    wrapper_constructor: input => input});
  const before = factory({consumer_id: 'codex:human-chat', lane: 'interaction-bound'});
  assert.equal(before.expected_interaction_learning_mode, 'observe');
  assert.equal(before.loaded_profile.interaction_learning.policy.mode, 'observe');
  assert.equal(before.require_hosted_input_attestation, true);
  assert.equal(before.plan_context_provider, plan.provider);
  assert.equal(before.plan_source_observer, plan.observeSources);
  assert.equal(before.evolution_signal_provider, undefined);
  intake = {signal_provider() {}, signal_factory() {}, signal_sink() {}, feedback_sink() {}};
  const after = factory({consumer_id: 'codex:human-chat', lane: 'interaction-bound'});
  assert.equal(after.evolution_signal_provider, intake.signal_provider);
  assert.equal(after.interaction_evolution.feedback_sink, intake.feedback_sink);
  const planner = factory({consumer_id: 'codex:planner', lane: 'plan-bound'});
  assert.equal(planner.expected_interaction_learning_mode, undefined);
  assert.equal(planner.loaded_profile.interaction_learning.enabled, false);
});

test('ordinary compact delivery is explicit and hookless, signed and confined to the owned human lane',()=>{
  const options=fixture(),before=structuredClone(options.effective_profile);
  const factory=api.createGatewayWrapperFactory({...options,allow_compact_ordinary_context:true,wrapper_constructor:input=>input});
  const human=factory({consumer_id:'codex:human-chat',lane:'interaction-bound'});
  assert.equal(human.allow_compact_ordinary_context,true);assert.equal(human.require_hosted_input_attestation,true);
  assert.equal(human.allow_prepared_continuations,false);assert.equal(human.allow_acknowledged_prepared_prompts,false);
  assert.equal(human.allow_lossless_symbol_dictionary,undefined);assert.equal(human.allow_compact_delivery_evidence,undefined);
  assert.equal(human.loaded_profile.context_projection.lossless_delivery_projection,true);
  assert.equal(human.loaded_profile.context_projection.native_context_chunks,true);
  const planner=factory({consumer_id:'codex:planner',lane:'plan-bound'});
  assert.equal(planner.allow_compact_ordinary_context,undefined);assert.equal(planner.require_hosted_input_attestation,false);
  assert.deepEqual(options.effective_profile,before);
  for(const change of [{allow_compact_ordinary_context:'true'},{backend_agent:'dsh'},
    {allow_prepared_continuations:true},{allow_prepared_continuations:true,allow_acknowledged_prepared_prompts:true}])
    assert.throws(()=>api.createGatewayWrapperFactory({...options,allow_compact_ordinary_context:true,...change}),/factory-invalid/);
  assert.equal(api.createGatewayWrapperFactory({...options,wrapper_constructor:input=>input})
    ({consumer_id:'codex:human-chat',lane:'interaction-bound'}).allow_compact_ordinary_context,undefined);
});

test('foreign consumer or lane refuses before constructor/callback effects', () => {
  let constructors = 0;
  const factory = api.createGatewayWrapperFactory({...fixture(), wrapper_constructor: () => {constructors++;}});
  assert.throws(() => factory({consumer_id: 'foreign', lane: 'interaction-bound'}), /consumer-not-authorized/);
  assert.throws(() => factory({consumer_id: 'codex:human-chat', lane: 'plan-bound'}), /consumer-not-authorized/);
  assert.equal(constructors, 0);
});

test('captured host configuration is not retargeted by later input mutation; DSH keeps attestation posture', () => {
  const options = fixture();
  const learning = {consumer_id: 'codex:human-chat', lane: 'interaction-bound', mode: 'observe',
    configuration: {enabled: true, participant_ref: 'fixture:host', product_ref: 'ARE', policy: {mode: 'observe'}}};
  const root = {root: '/fixture/approved-root'};
  const factory = api.createGatewayWrapperFactory({...options, backend_agent: 'dsh',
    managed_learning_selection: learning, allow_hosted_effects: true, hosted_effect_root: root,
    wrapper_constructor: input => input});
  options.effective_profile.gateway.allowed_clients.length = 0;
  learning.consumer_id = 'foreign'; learning.configuration.enabled = false;
  root.root = '/fixture/retargeted-root';
  const first = factory({consumer_id: 'codex:human-chat', lane: 'interaction-bound'});
  assert.equal(first.loaded_profile.interaction_learning.enabled, true);
  assert.equal(first.expected_interaction_learning_mode, 'observe');
  assert.equal(first.require_hosted_input_attestation, false);
  assert.equal(first.allow_hosted_effect_tool, true);
  assert.equal(first.hosted_effect_repository_root, '/fixture/approved-root');
  first.loaded_profile.interaction_learning.enabled = false;
  assert.equal(factory({consumer_id: 'codex:human-chat', lane: 'interaction-bound'})
    .loaded_profile.interaction_learning.enabled, true);
});

test('binding diagnostics distinguish feature switches, explicit callbacks and unproved invocation without calling providers', () => {
  const options = fixture(); let calls = 0;
  options.effective_profile.intent_compilation = {enabled: true};
  options.effective_profile.semantic_evaluation = {enabled: true};
  const callback = () => {calls++; throw Error('private-provider-detail');};
  const bindings = new Map([['codex:human-chat', {lane: 'interaction-bound', providers: {
    semantic_input_provider: callback, intent_provider: callback}}]]);
  const factory = api.createGatewayWrapperFactory({...options, provider_bindings: bindings,
    evolution_intake_provider: callback, wrapper_constructor: callback});
  const report = factory.inspectProviderBindings();
  assert.equal(report.schema_version, 'are.gateway-provider-bindings/v1');
  assert.equal(report.status, 'explicit-bindings-present');
  assert.equal(report.profile_features.semantic_evaluation_enabled, true);
  assert.equal(report.qualification, 'unqualified');
  assert.equal(report.invocation_posture, 'not-observed');
  assert.equal(report.authority_effect, 'none');
  assert.deepEqual(report.consumers[0].explicit_providers, ['intent_provider', 'semantic_input_provider']);
  assert.deepEqual(report.consumers[1].explicit_providers, []);
  bindings.clear(); options.effective_profile.semantic_evaluation.enabled = false;
  assert.deepEqual(factory.inspectProviderBindings(), report);
  assert.equal(Object.isFrozen(report.consumers[0].explicit_providers), true);
  assert.doesNotMatch(JSON.stringify(report), /private-provider-detail|module_port|file:\/\/|fixture:owner/);
  assert.equal(calls, 0);
});

test('unselected default reports none-bound, not qualified or invoked', () => {
  const report = api.createGatewayWrapperFactory(fixture()).inspectProviderBindings();
  assert.equal(report.status, 'none-bound');
  assert.equal(report.consumer_count, 2);
  assert.equal(report.consumers.every(row => row.explicit_providers.length === 0), true);
  assert.equal(report.qualification, 'unqualified');
  assert.equal(report.invocation_posture, 'not-observed');
});

test('feature enablement without callbacks and bound callbacks without enablement remain separate facts', () => {
  const options = fixture(); options.effective_profile.semantic_evaluation = {enabled: true};
  const unbound = api.createGatewayWrapperFactory(options).inspectProviderBindings();
  assert.equal(unbound.profile_features.semantic_evaluation_enabled, true);
  assert.equal(unbound.status, 'none-bound');
  options.effective_profile.semantic_evaluation.enabled = false;
  let calls = 0;
  const factory = api.createGatewayWrapperFactory({...options, wrapper_constructor: input => input,
    provider_bindings: new Map([['codex:human-chat', {lane: 'interaction-bound', providers: {
      semantic_input_provider: () => {calls++; return {};}}}]])});
  const input = factory({consumer_id: 'codex:human-chat', lane: 'interaction-bound'});
  input.semantic_input_provider();
  const bound = factory.inspectProviderBindings();
  assert.equal(calls, 1);
  assert.equal(bound.status, 'explicit-bindings-present');
  assert.equal(bound.profile_features.semantic_evaluation_enabled, false);
  assert.equal(bound.invocation_posture, 'not-observed', 'Metadata cannot assert invocation/evaluation success.');
  assert.equal(bound.qualification, 'unqualified');
});

test('oversized binding observations withhold rows rather than trim them or call callbacks', () => {
  for (const kind of ['count', 'identity', 'bytes']) {
    const options = fixture();
    options.effective_profile.gateway.allowed_clients = kind === 'count'
      ? Array.from({length: 129}, (_, i) => ({consumer_id: `fixture:${i}`, lane: 'interaction-bound'}))
      : kind === 'identity' ? [{consumer_id: 'x'.repeat(257), lane: 'interaction-bound'}]
        : Array.from({length: 128}, (_, i) => ({consumer_id: '\u0000'.repeat(252) + i,
          lane: 'interaction-bound'}));
    const factory = api.createGatewayWrapperFactory(options);
    const report = factory.inspectProviderBindings();
    assert.equal(report.status, 'unavailable');
    assert.equal(report.consumers, null); assert.equal(report.consumer_count, null);
    assert.deepEqual(report.reason_codes, ['gateway.provider-observation-budget-exceeded']);
  }
});

test('closed callback registration rejects ambiguous, non-function and policy-overriding bindings', () => {
  for (const binding of [
    new Map([['foreign', {lane: 'interaction-bound', providers: {intent_provider() {}}}]]),
    new Map([['codex:human-chat', {lane: 'plan-bound', providers: {}}]]),
    new Map([['codex:human-chat', {lane: 'interaction-bound', providers: {semantic_profile: {}}}]]),
    new Map([['codex:human-chat', {lane: 'interaction-bound', providers: {intent_provider: 'module-path'}}]]),
    new Map([['codex:human-chat', {lane: 'interaction-bound', providers: {intent_provider: null}}]]),
    new Map([['codex:human-chat', {lane: 'interaction-bound', providers: {}, authority_effect: 'approved'}]]),
    {global: {intent_provider() {}}},
  ]) assert.throws(() => api.createGatewayWrapperFactory({...fixture(), provider_bindings: binding}), /provider-binding-invalid/);
});

test('actual factory/wrapper retains the whole35 budget refusal with verified semantic identity and explicit intent', async t => {
  const root = mkdtempSync(resolve(tmpdir(), 'are-gateway-factory233-'));
  let instance;
  t.after(() => {instance?.close(); rmSync(root, {recursive: true, force: true});});
  const profile = JSON.parse(readFileSync(new URL('../profiles/repository-codex-0162-alpha17.candidate.json', import.meta.url)));
  profile.semantic_evaluation.enabled = true;
  profile.intent_compilation.enabled = true;
  profile.context_projection = {...profile.context_projection, shared_plan_requirement_projection: true};
  profile.gateway.reasoning_state = {mode: 'process-memory'};
  const profilePath = resolve(root, 'profile.json'), bundlePath = resolve(root, 'bundle.json');
  writeFileSync(profilePath, JSON.stringify(profile));
  const compiled = api.compileRepositoryRuntimeBundle({profile_path: profilePath,
    policy_bundle_path: new URL('../../request-decision-router/profiles/cyberalchemy-route-pack-v1.json', import.meta.url).pathname,
    repository_root: new URL('../../../../../../', import.meta.url).pathname});
  assert.equal(compiled.ok, true, JSON.stringify(compiled.reason_codes));
  writeFileSync(bundlePath, JSON.stringify(compiled.value));
  const loaded = api.loadVerifiedRepositoryRuntimeBundle(bundlePath, {runtime_root: root});
  assert.equal(loaded.ok, true, JSON.stringify(loaded.reason_codes));
  assert.equal(selectSemanticDomain({objective_kind: 'define'},
    {selected: {route_id: 'CA2-ROUTE-DEFINE'}}, loaded.semantic_profile).ok, true);
  const selectionPath = new URL('../../dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json', import.meta.url).pathname;
  const selected = JSON.parse(readFileSync(selectionPath));
  const plan = createManagedPlanContextProvider({workspace: new URL('../../../../../', import.meta.url).pathname,
    selection_path: selectionPath});
  assert.equal(plan.readiness.obligation_count, 35); assert.equal(plan.readiness.decision_count, 11);
  assert.equal(plan.readiness.source_count, 12);
  let intentCalls = 0, semanticCalls = 0;
  const factory = api.createGatewayWrapperFactory({loaded, effective_profile: loaded.value,
    backend_agent: 'codex', selected_plan: plan,
    provider_bindings: new Map([['codex:human-chat', {lane: 'interaction-bound', providers: {
      intent_provider: input => {intentCalls++; return {objective: input.objective_hint ?? input.request,
        target: 'explicit-factory-fixture', disposition: 'act'};},
      semantic_input_provider: () => {semanticCalls++; return {};},
      requirement_seed_provider: input => materializeRequirementSnapshot({consumer_ref: input.state.consumer_ref,
        scope_ref: input.state.scope_ref, objective_id: input.state.active_objective.objective_id,
        objective_state_digest: input.state.state_digest,
        requirements: selected.feature_obligations.map(row => row.summary), source_refs: [input.request_ref]}),
    }}]])});
  instance = factory({consumer_id: 'codex:human-chat', lane: 'interaction-bound'});
  const text = 'Define a bounded reasoning epoch.';
  const start = await instance.processClientMessage({jsonrpc: '2.0', id: 1, method: 'turn/start',
    params: {threadId: 'factory233-thread', input: [{type: 'text', text}], additionalContext: {
      [api.REQUEST_CONTEXT_KEY]: {kind: 'application', value: JSON.stringify({
        schema_version: 'are.request-context-hint/v1', raw_request: text, objective_kind: 'define'})}}}});
  assert.equal(start.to_server.length, 0);
  assert.ok(start.to_client[0].error.data.reason_codes.includes('requirements.shared-context-budget-exceeded'),
    JSON.stringify(start.to_client[0].error.data));
  assert.equal(start.to_client[0].error.data.residue[0].budget_bytes, 32768);
  assert.equal(intentCalls, 1); assert.equal(semanticCalls, 0);
  const observed = instance.observeReasoningThreads()[0];
  assert.equal(observed.plan_obligation_count, 35); assert.equal(observed.plan_open_decision_count, 11);
  assert.equal(observed.reasoning_epoch_digest, null);
});

// Open Questions: actual CLI/process-owner provider selection, copied runtime
// and full-feature dispatch/completion still require separate joined proof.
