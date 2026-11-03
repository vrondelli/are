import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve, join} from 'node:path';
import test from 'node:test';
import {createCodexAppServerWrapper, loadRepositoryProfile, verifyReasoningStateLog,
  CACHE_AFFINITY_KEY} from '../index.mjs';
import {createManagedPlanContextProvider} from '../src/managed-plan-context.mjs';
import {semanticModulePort} from './semantic-module-fixture.mjs';
import {expandPlanRequirementFragment, restoreNativeContextMessage, projectNativeContextMessage,
  NATIVE_CONTEXT_CHUNK_PREFIX} from '../src/plan-requirement-projection.mjs';
import {createCodexHostMethodPolicy} from '../src/host-method-policy.mjs';

const root = resolve(import.meta.dirname, '..');
const repository = resolve(root, '../../../../..');
const candidatePath = resolve(root, 'profiles/repository-codex-0162.candidate.json');
const selectionPath = resolve(root, '../dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json');
const loaded = loadRepositoryProfile(candidatePath, repository);
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');

test('owned Codex successor has independent exact source bindings and leaves defaults unchanged', () => {
  assert.equal(loaded.ok, true, JSON.stringify(loaded.reason_codes));
  assert.equal(loaded.value.profile_id, 'are-owned-codex-0162-candidate');
  assert.equal(loaded.value.protocol_binding.observed_codex_version, 'codex-cli 0.162.0-alpha.2');
  assert.equal(loaded.value.objective_resolution.requirement_tracking, true);
  assert.equal(loaded.value.context_projection.max_inline_bytes, 32768);
  assert.equal(sha(resolve(root, 'profiles/repository-v1.json')),
    '1d995f0d916a07978efe700b5ad5a2c0eb33b9be78bd03b7fd7e0a60f3262fee');
  assert.equal(sha(resolve(root, 'src/host-client-method-catalog.v1.json')),
    'bff9c8f216fdcded4b12e63557d4ea7d639d7b3a8e58fcc19be39c62db046fb5');
  const legacy = loadRepositoryProfile(resolve(root, 'profiles/repository-v1.json'), repository);
  assert.equal(legacy.ok, true);
  assert.equal(legacy.value.protocol_binding.observed_codex_version, 'codex-cli 0.155.0-alpha.16.4');
  for (const field of ['interface', 'decision_profile', 'continuation_selection', 'context_basis_receipt']) {
    assert.deepEqual(JSON.parse(readFileSync(candidatePath)).sources[field],
      JSON.parse(readFileSync(resolve(root, 'profiles/repository-v1.json'))).sources[field]);
  }
});

test('a candidate profile cannot borrow historical version or projection evidence', () => {
  const directory = mkdtempSync(join(tmpdir(), 'are-candidate-profile-'));
  try {
    const document = JSON.parse(readFileSync(candidatePath, 'utf8'));
    for (const [field, value, reason] of [
      ['observed_codex_version', 'codex-cli 0.155.0-alpha.16.4', 'config.protocol-observed-version-drift'],
      ['selected_projection_sha256', '0'.repeat(64), 'config.protocol-selected-projection-drift'],
      ['observation_sha256', '0'.repeat(64), 'config.protocol-observation-binding-drift'],
    ]) {
      const changed = structuredClone(document);
      changed.protocol_binding[field] = value;
      const path = join(directory, 'profile.json');
      writeFileSync(path, JSON.stringify(changed), {mode: 0o600});
      const rejected = loadRepositoryProfile(path, repository);
      assert.equal(rejected.ok, false);
      assert.ok(rejected.reason_codes.includes(reason), JSON.stringify(rejected.reason_codes));
    }
  } finally {rmSync(directory, {recursive: true, force: true});}
});

function wrapper(profile, provider, sourceObserver) {
  return createCodexAppServerWrapper({loaded_profile: profile, decision_profile: loaded.decision_profile,
    definition_catalog: loaded.definition_catalog, ontology_snapshot: loaded.ontology_snapshot,
    source_snapshot: loaded.source_snapshot, context_source_provider: loaded.context_source_provider,
    module_port: semanticModulePort(), plan_context_provider: provider,
    ...(sourceObserver ? {plan_source_observer: sourceObserver} : {})});
}
function message(id, text, requirements) {
  return {jsonrpc: '2.0', id, method: 'turn/start', params: {threadId: 'candidate-finishing35',
    input: [{type: 'text', text}], ...(requirements ? {additionalContext: {
      'cyberalchemy.request-context': {kind: 'application', value: JSON.stringify({
        schema_version: 'are.request-context-hint/v1', raw_request: text, requirement_seed: requirements,
      })},
    }} : {})}};
}

test('successor checkpoints the full35 plan and explicit35 requirements across a file-backed restart',
  {skip: !existsSync(selectionPath) ? 'Optional checkout-specific finishing selection unavailable' : false}, async () => {
  const selected = JSON.parse(readFileSync(selectionPath, 'utf8'));
  const requirements = selected.feature_obligations.map(row => row.summary).sort();
  const provider = createManagedPlanContextProvider({workspace: resolve(root, '../../../..'), selection_path: selectionPath});
  const directory = mkdtempSync(join(tmpdir(), 'are-candidate-finishing35-'));
  const profile = structuredClone(loaded.value);
  profile.reasoning_state = {...profile.reasoning_state, storage_mode: 'append-only-file-fsync',
    log_path: join(directory, 'reasoning.jsonl'), single_writer: true};
  let digest;
  try {
    for (let iteration = 0; iteration < 2; iteration++) {
      const instance = wrapper(profile, provider.provider, provider.observeSources);
      try {
        const id = 9100 + iteration;
        const action = await instance.processClientMessage(message(id,
          iteration ? 'do next' : 'Research ARE finishing obligations. Do not use tools.',
          iteration ? undefined : requirements), {hosted_input_verified: true});
        assert.equal(action.to_server.length, 1, JSON.stringify(action.to_client));
        const context = restoreNativeContextMessage(action.to_server[0]).params.additionalContext;
        const plan = context[CACHE_AFFINITY_KEY].value.split('\n').map(JSON.parse)[1].plan_context;
        for (const field of ['feature_obligations', 'unresolved_decisions', 'source_refs']) {
          assert.deepEqual(plan[field], selected[field]);
        }
        const shared = JSON.parse(context['cyberalchemy.are.objective'].value);
        assert.equal(shared.schema_version, 'are.codex-objective-fragment/v3');
        assert.deepEqual(expandPlanRequirementFragment(shared, plan, 'candidate-finishing35')
          .requirement_snapshot.requirements, requirements);
        for (const changed of [
          {...shared, requirement_encoding: {...shared.requirement_encoding, plan_context_digest: '0'.repeat(64)}},
          {...shared, requirement_snapshot: {...shared.requirement_snapshot, requirements: [99]}},
          {...shared, requirement_snapshot: {...shared.requirement_snapshot, requirements: [0, 0]}},
          {...shared, requirement_snapshot: {...shared.requirement_snapshot, snapshot_digest: '0'.repeat(64)}},
        ]) assert.throws(() => expandPlanRequirementFragment(changed, plan, 'candidate-finishing35'),
          /model-entry.shared-requirement-projection-invalid/);
        assert.throws(() => expandPlanRequirementFragment(shared, plan, 'foreign-thread'),
          /model-entry.shared-requirement-projection-invalid/);
        if (iteration) assert.equal(plan.plan_context_digest, digest);
        else digest = plan.plan_context_digest;
        const observation = instance.observeReasoningThreads()[0];
        assert.equal(observation.plan_sources.status, 'verified-at-read');
        assert.equal(observation.plan_sources.plan_context_digest, plan.plan_context_digest);
        assert.equal(observation.plan_sources.source_count, 12);
        assert.equal(observation.plan_sources.selection_digest, provider.readiness.selection_digest);
        assert.equal(observation.plan_obligation_count, 35);
        assert.equal(observation.plan_completed_count, 0);
        const turnId = 'candidate-turn-' + iteration;
        await instance.processServerMessage({jsonrpc: '2.0', id, result: {turn: {id: turnId}}});
        await instance.processServerMessage({jsonrpc: '2.0', method: 'turn/completed',
          params: {threadId: 'candidate-finishing35', turn: {id: turnId, items: [], status: 'completed'}}});
      } finally {instance.close();}
    }
    const events = readFileSync(profile.reasoning_state.log_path, 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(events.filter(row => row.record_kind === 'reasoning-state-event'
      && row.value.event_kind === 'plan-context-recorded').length, 1);
    assert.equal(verifyReasoningStateLog(profile.reasoning_state.log_path,
      {expected_ledger_id: profile.reasoning_state.ledger_id}).ok, true);
  } finally {rmSync(directory, {recursive: true, force: true});}
});

test('full35 plus an oversized generic context refuses dispatch without raising the cap',
  {skip: !existsSync(selectionPath) ? 'Optional checkout-specific finishing selection unavailable' : false}, async () => {
  const selected = JSON.parse(readFileSync(selectionPath, 'utf8'));
  const provider = createManagedPlanContextProvider({workspace: resolve(root, '../../../..'), selection_path: selectionPath});
  const directory = mkdtempSync(join(tmpdir(), 'are-candidate-refused-plan-'));
  const profile = structuredClone(loaded.value);
  profile.reasoning_state = {...profile.reasoning_state, storage_mode: 'append-only-file-fsync',
    log_path: join(directory, 'reasoning.jsonl'), single_writer: true};
  let instance = wrapper(profile, provider.provider, provider.observeSources);
  try {
    const action = await instance.processClientMessage(message(9200,
      'Research context management approaches. Do not use tools.',
      selected.feature_obligations.map(row => row.summary).sort()), {hosted_input_verified: true});
    assert.equal(action.to_server.length, 0);
    const error = action.to_client[0].error;
    assert.deepEqual(error.data.reason_codes, ['requirements.shared-context-budget-exceeded']);
    assert.equal(error.data.residue[0].budget_bytes, 32768);
    assert.ok(error.data.residue[0].selected_inline_bytes + error.data.residue[0].plan_context_bytes > 32768);
    const records = readFileSync(profile.reasoning_state.log_path, 'utf8');
    const events = records.trim().split('\n').map(JSON.parse).filter(row => row.record_kind === 'reasoning-state-event').map(row => row.value);
    const plans = events.filter(row => row.event_kind === 'plan-context-recorded');
    assert.equal(plans.length, 1, 'The validated owner plan declaration must survive early context refusal.');
    for (const field of ['feature_obligations', 'unresolved_decisions', 'source_refs']) assert.deepEqual(plans[0].content[field], selected[field]);
    assert.equal(events.some(row => ['dispatch-materialized', 'semantic-turn-admitted'].includes(row.event_kind)), false);
    const before = instance.observeReasoningThreads();
    assert.equal(before.length, 1);
    assert.equal(before[0].phase, 'retained-state');
    assert.equal(before[0].plan_sources.status, 'verified-at-read');
    assert.equal(before[0].plan_sources.source_count, 12);
    assert.equal(before[0].plan_obligation_count, 35);
    assert.equal(before[0].plan_completed_count, 0);
    for (const field of ['reasoning_epoch_digest', 'checkpoint_digest', 'latest_frontier_digest',
      'latest_frontier_event_sequence', 'last_completion_status']) assert.equal(before[0][field], null);
    instance.close(); instance = wrapper(profile, provider.provider, provider.observeSources);
    assert.deepEqual(instance.observeReasoningThreads(), before, 'A fresh wrapper must recover the exact retained declaration without model receipts.');
    assert.equal(readFileSync(profile.reasoning_state.log_path, 'utf8'), records, 'Observation/reopen cannot mutate the refused owner.');
    assert.equal(verifyReasoningStateLog(profile.reasoning_state.log_path,
      {expected_ledger_id: profile.reasoning_state.ledger_id}).ok, true);
  } finally {instance.close(); rmSync(directory, {recursive: true, force: true});}
});

test('native context framing preserves UTF-8 and rejects missing, duplicated and changed frames', () => {
  const value = 'A 😀 quote " backslash \\ newline\n'.repeat(400);
  const source = {jsonrpc: '2.0', id: 1, method: 'turn/start', params: {
    threadId: 'owned', input: [{type: 'text', text: 'Research ARE'}],
    approvalPolicy: 'on-request', sandboxPolicy: {type: 'readOnly'},
    additionalContext: {'cyberalchemy.are.cache-affinity': {kind: 'application', value}},
  }};
  const framed = projectNativeContextMessage(source);
  assert.ok(Object.keys(framed.params.additionalContext).length > 1);
  assert.deepEqual(restoreNativeContextMessage(framed), source);
  for (const entry of Object.values(framed.params.additionalContext)) {
    assert.ok(Buffer.byteLength(entry.value) <= 3000);
  }
  const policy = createCodexHostMethodPolicy({observed_codex_version: 'codex-cli 0.162.0-alpha.2'});
  assert.equal(policy.codexGatewayGeneratedParameterPosture(framed, {allow_objective_context: true}).kind, 'admitted');
  assert.equal(policy.codexGatewayLifecycleParameterPosture(framed).kind, 'rejected', 'caller frames are not admitted');
  assert.equal(createCodexHostMethodPolicy().codexGatewayGeneratedParameterPosture(framed,
    {allow_objective_context: true}).kind, 'rejected', 'historical default cannot activate successor framing');
  const keys = Object.keys(framed.params.additionalContext);
  for (const mutation of ['missing', 'duplicated', 'changed', 'wrong-digest', 'competing-source']) {
    const changed = structuredClone(framed);
    const context = changed.params.additionalContext;
    const row = JSON.parse(context[keys[0]].value);
    if (mutation === 'missing') delete context[keys[0]];
    if (mutation === 'duplicated') context[NATIVE_CONTEXT_CHUNK_PREFIX + '0127'] = context[keys[0]];
    if (mutation === 'changed') row.text += 'injected';
    if (mutation === 'wrong-digest') row.source_value_digest = '0'.repeat(64);
    if (mutation === 'competing-source') context['cyberalchemy.are.cache-affinity'] = {kind: 'application', value};
    if (['changed', 'wrong-digest'].includes(mutation)) context[keys[0]] = {kind: 'application', value: JSON.stringify(row)};
    assert.throws(() => restoreNativeContextMessage(changed), /model-entry.shared-requirement-projection-invalid/, mutation);
    assert.equal(policy.codexGatewayGeneratedParameterPosture(changed, {allow_objective_context: true}).kind,
      'rejected', mutation);
  }
});

// Open Questions: native behavior remains a separate local-provider canary;
// generic oversized contexts and stock Desktop ownership are not qualified here.
