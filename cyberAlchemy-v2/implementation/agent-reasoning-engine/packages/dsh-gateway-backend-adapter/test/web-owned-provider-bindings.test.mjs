import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {fork} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {digestValue} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {getRequirementContinuitySnapshots} from '../../codex-app-server-wrapper/src/objective-requirements.mjs';
import {createFileGatewaySessionStore} from '../../codex-app-server-wrapper/src/gateway-session-store.mjs';
import {createGatewayBackedConversationBindingContract} from '../../codex-app-server-wrapper/src/conversation-binding-contract.mjs';
import {recoverReasoningStateLedger, verifyReasoningStateLog} from '../../reasoning-state-runtime/index.mjs';
import {createDshOwnedPreparationRuntime} from '../src/web-owned-preparation.mjs';
import {captureDshOwnedProviderBindings} from '../src/web-owned-provider-bindings.mjs';
import {loadGatewayProviderSelection, createGatewayProviderEndpointClient}
  from '../../codex-app-server-wrapper/src/gateway-provider-endpoint.mjs';
import {finishingHostPlanFixture} from './fixtures/host-plan-selection.mjs';

const adapter = 'deepseek-harness-web/are-v1';
const row = provider => ({lane: 'interaction-bound', providers: {objective_provider: provider}});
const proposal = input => ({transition: 'new', objective: {description: 'explain ARE routing architecture'},
  evidence_span: {start: 0, end: input.request.length}});

async function fixture(t, selectPlan = null) {
  const home = mkdtempSync(join(tmpdir(), 'are-dsh-owned-provider-'));
  let store, ledger;
  const cleanups = [];
  t.after(async () => {
    try {for (const cleanup of cleanups.reverse()) await cleanup();}
    finally {try {ledger?.close(); store?.close();} finally {rmSync(home, {recursive: true, force: true});}}
  });
  store = createFileGatewaySessionStore({path: join(home, 'gateway.jsonl'), store_id: 'provider-fixture'});
  const path = join(home, 'objectives.jsonl');
  const plan = selectPlan?.(home) ?? null;
  const recovered = recoverReasoningStateLedger({path, ledger_id: 'owned-provider-fixture'});
  assert.equal(recovered.ok, true); ledger = recovered.ledger;
  const session_id = 'native-session-a', consumer_id = 'queue-owner', host = {};
  const assertion = {backend_adapter_id: adapter, backend_thread_ref: digestValue({adapter, session_id}),
    principal_kind: 'local-host', principal_ref: digestValue('provider-fixture-principal'),
    workspace_ref: plan?.binding_workspace_ref ?? (plan ? digestValue({workspace: home, preset_id: 'are-read-only'})
      : digestValue('provider-fixture-workspace')), host_instance_ref: digestValue('host'),
    client_instance_ref: digestValue('client'), writer_ref: digestValue('writer'),
    creation_receipt_digest: digestValue('creation')};
  assert.equal(store.append({event_kind: 'session-started', consumer_id, content: {lane: 'interaction-bound',
    backend_adapter_id: adapter, resume_token_digest: digestValue('private-capability')}}).ok, true);
  assert.equal(store.append({event_kind: 'thread-bound', consumer_id,
    content: {thread_ref: `backend-thread:${assertion.backend_thread_ref}`}}).ok, true);
  const bindings = createGatewayBackedConversationBindingContract({session_store: store, consumer_id,
    verify_host_context: context => context === host ? assertion : null, verify_release: () => null});
  const bound = await bindings.bindNewThread({host_context: host, ttl_ms: 60_000});
  await bindings.activate({binding_id: bound.binding_id, host_context: host});
  const owner = `dsh-host:${digestValue([adapter, assertion.principal_ref, assertion.workspace_ref])}`;
  const input = (id, text = 'Could you explain ARE routing architecture?') => ({session_id, request_id: id,
    content: [{type: 'text', text}], owned_binding: {consumer_id, binding_id: bound.binding_id,
      generation: 1, writer_ref: assertion.writer_ref}});
  return {home, store, get ledger() {return ledger;}, path, plan, owner, input, bindings, bound, host, cleanups,
    reopenLedger() {
      ledger.close(); const replay = recoverReasoningStateLedger({path, ledger_id: 'owned-provider-fixture'});
      assert.equal(replay.ok, true); ledger = replay.ledger;
    },
    runtime: options => createDshOwnedPreparationRuntime({session_store: store, ledger,
      plan_selection: plan?.descriptor ?? null, ...options})};
}

async function endpointFixture(t, h, behavior) {
  const token = 'b'.repeat(64), path = join(h.home, 'selection.json');
  const selection = {schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: 'dsh',
    socket_path: process.platform === 'win32' ? `\\\\.\\pipe\\are-dsh-owned-${digestValue(h.home).slice(0, 20)}` : join(h.home, 'p.sock'),
    bindings: [{consumer_id: h.owner, lane: 'interaction-bound', providers: ['objective_provider'], requirement_seed: 'none'}],
    limits: {timeout_ms: 2000, max_frame_bytes: 16_384, max_in_flight: 1}};
  writeFileSync(path, JSON.stringify(selection), {mode: 0o600});
  const selected = loadGatewayProviderSelection({selection_path: path,
    selection_sha256: createHash('sha256').update(readFileSync(path)).digest('hex'), backend_agent: 'dsh',
    loaded_profile: {gateway: {allowed_clients: [{consumer_id: h.owner, lane: 'interaction-bound'}]}}});
  const client = createGatewayProviderEndpointClient({selected, token});
  const child = fork(new URL('../../codex-app-server-wrapper/test/fixtures/provider-endpoint-peer.mjs', import.meta.url), [],
    {stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: {PATH: process.env.PATH}});
  h.cleanups.push(async () => {
    client.close();
    if (child.exitCode === null && child.signalCode === null) {const exited = once(child, 'exit'); child.kill(); await exited;}
  });
  const messages = [];
  const ready = new Promise((accept, reject) => {
    const timer = setTimeout(() => reject(new Error('disposable-peer-timeout')), 5000);
    child.on('message', message => {messages.push(message); if (message.kind === 'ready') {clearTimeout(timer); accept();}});
    child.once('error', error => {clearTimeout(timer); reject(error);});
    child.once('exit', () => {clearTimeout(timer); reject(new Error('disposable-peer-exited'));});
  });
  child.send({socket_path: selection.socket_path, token, selection_digest: selected.selection_digest,
    row: selection.bindings[0], behavior});
  await ready;
  return {client, messages, provider_bindings: client.bindings()};
}

test('captured binding dispatch preserves callback ABI and cannot be changed by later Map/row mutation', async () => {
  const original = (input, options) => ({input, options});
  const binding = row(original), bindings = new Map([['owner', binding]]);
  const captured = captureDshOwnedProviderBindings(bindings);
  binding.providers.objective_provider = () => {throw new Error('mutated');};
  bindings.clear();
  const input = {state: {consumer_ref: 'owner'}}, options = {signal: new AbortController().signal};
  assert.deepEqual(await captured.objectiveProvider(input, options), {input, options});
  assert.throws(() => captured.requireConsumer('queue-label'), /consumer-unbound/u);
  assert.throws(() => captured.objectiveProvider({consumer_ref: 'owner'}, options), /consumer-unbound/u);
  assert.equal(captureDshOwnedProviderBindings(), null);
});

test('unsupported provider kinds, consumer/lane ambiguity, getters and over-budget maps refuse without invoking code', () => {
  let calls = 0;
  const callback = () => {calls++;};
  const accessor = Object.defineProperty({}, 'objective_provider', {enumerable: true, get: callback});
  const inherited = Object.create({objective_provider: callback});
  const symbol = {...row(callback), [Symbol('claim')]: true};
  const invalid = [undefined, {}, [], new Map(), new Map([[' owner ', row(callback)]]),
    new Map([['x'.repeat(257), row(callback)]]), new Map([[1, row(callback)]]),
    new Map([['owner', {...row(callback), lane: 'plan-bound'}]]),
    new Map([['owner', {...row(callback), providers: accessor}]]),
    new Map([['owner', {...row(callback), providers: inherited}]]), new Map([['owner', symbol]]),
    new Map([['owner', row(null)]]), new Map(Array.from({length: 129}, (_, i) => [`owner-${i}`, row(callback)]))];
  for (const kind of ['intent_provider', 'correction_provider', 'semantic_input_provider', 'requirement_seed_provider']) {
    invalid.push(new Map([['owner', {lane: 'interaction-bound', providers: {[kind]: callback}}]]));
    invalid.push(new Map([['owner', {lane: 'interaction-bound', providers: {objective_provider: callback, [kind]: callback}}]]));
  }
  // Explicit undefined defaults to null; malformed supplied values do not.
  for (const value of invalid.slice(1)) assert.throws(() => captureDshOwnedProviderBindings(value), /bindings-invalid/u);
  assert.equal(calls, 0);
});

test('actual DSH preparation consumes the selected callback through its durable objective owner and refuses replay', async t => {
  const h = await fixture(t); let calls = 0, seen;
  const callback = (input, options) => {calls++; seen = {input, options}; return proposal(input);};
  const bindings = new Map([[h.owner, row(callback)]]);
  const runtime = h.runtime({provider_bindings: bindings});
  bindings.clear();
  const prepared = await runtime.prepare(h.input('provider-first'));
  assert.equal(calls, 1);
  assert.equal(seen.input.state.consumer_ref, h.owner);
  assert.equal(seen.input.request, h.input('provider-first').content[0].text);
  assert.equal(seen.input.authority_effect, 'none');
  assert.equal(seen.options.signal instanceof AbortSignal, true);
  assert.equal(Object.isFrozen(seen.input), true);
  const objective = JSON.parse(prepared.model_context).objective;
  const resolution = h.ledger.snapshot().find(event => event.event_kind === 'objective-transition-resolved').content.resolution;
  assert.equal(resolution.classification_basis, 'provider-proposal');
  assert.equal(resolution.provider_calls, 1);
  assert.equal(resolution.next_state.consumer_ref, h.owner);
  assert.equal(objective.resolution_digest, resolution.resolution_digest);
  assert.equal(objective.state_digest, resolution.next_state.state_digest);
  assert.equal(h.store.getSession('queue-owner').host_observations.length, 1);
  assert.equal(verifyReasoningStateLog(h.path).ok, true);
  const before = h.ledger.inspect().event_count;
  const restored = h.runtime({provider_bindings: new Map([[h.owner, row(callback)]])});
  await assert.rejects(restored.prepare(h.input('provider-first')), /request-already-recorded-dispatch-not-retried/u);
  assert.equal(calls, 1); assert.equal(h.ledger.inspect().event_count, before);
});

test('journal owner mismatch and browser-supplied provider identity are denied before source loads or durable writes', async t => {
  const h = await fixture(t); let calls = 0, loads = 0;
  const runtime = h.runtime({provider_bindings: new Map([['queue-owner', row(() => {calls++;})]]),
    load_sources: () => {loads++; throw new Error('must-not-load');}});
  await assert.rejects(runtime.prepare(h.input('missing-owner')), /consumer-unbound/u);
  const forged = h.input('browser-claim'); forged.owned_binding.provider_owner = h.owner;
  await assert.rejects(runtime.prepare(forged), /owned-input-required/u);
  assert.equal(calls, 0); assert.equal(loads, 0);
  assert.equal(h.ledger.inspect().event_count, 0);
  assert.equal(h.store.getSession('queue-owner').host_observations.length, 0);
});

test('unsupported callbacks are rejected by actual DSH construction without source loads or ledger effects', async t => {
  const h = await fixture(t); let calls = 0, loads = 0;
  for (const key of ['intent_provider', 'correction_provider', 'semantic_input_provider', 'requirement_seed_provider']) {
    assert.throws(() => h.runtime({provider_bindings: new Map([[h.owner, {
      lane: 'interaction-bound', providers: {[key]: () => {calls++;}},
    }]]), load_sources: () => {loads++;}}), /bindings-invalid/u);
  }
  assert.equal(calls, 0); assert.equal(loads, 0);
  assert.equal(h.ledger.inspect().event_count, 0);
});

for (const withdrawal of ['drain', 'quarantine']) test(`writer ${withdrawal} during callback cannot publish interpretation, checkpoint or admission`, async t => {
  const h = await fixture(t); let calls = 0;
  const callback = async input => {
    calls++;
    await h.bindings[withdrawal]({binding_id: h.bound.binding_id, host_context: h.host,
      ...(withdrawal === 'quarantine' ? {reason_code: 'fixture-owner-withdrawal'} : {})});
    return proposal(input);
  };
  const runtime = h.runtime({provider_bindings: new Map([[h.owner, row(callback)]])});
  const before = readFileSync(h.path);
  // The existing shared objective owner must recheck the ACTUAL binding before
  // publishing a proposal returned after that writer was withdrawn.
  await assert.rejects(runtime.prepare(h.input('withdrawn-writer')), /binding-not-current/u);
  assert.equal(calls, 1);
  assert.deepEqual(readFileSync(h.path), before);
  assert.equal(h.ledger.snapshot().filter(event => event.event_kind === 'objective-transition-resolved').length, 0);
  assert.equal(h.ledger.checkpoints().length, 0);
  assert.equal(h.store.getSession('queue-owner').host_observations.length, 0);
  assert.equal(h.ledger.snapshot().some(event => event.event_kind === 'dsh-owned-preflight-prepared'), false);
  assert.equal(verifyReasoningStateLog(h.path).ok, true);
  await assert.rejects(runtime.prepare(h.input('withdrawn-writer')), /binding-not-current/u);
  assert.equal(calls, 1);
  const reopened = h.runtime({provider_bindings: new Map([[h.owner, row(callback)]])});
  await assert.rejects(reopened.prepare(h.input('withdrawn-writer')), /binding-not-current/u);
  assert.deepEqual(readFileSync(h.path), before);
  assert.equal(calls, 1);
});

test('withdrawn provider cannot replace a retained full35 requirement objective or its checkpoints', async t => {
  const h = await fixture(t, finishingHostPlanFixture); let calls = 0;
  assert.equal(h.plan.selection.feature_obligations.length, 35);
  const callback = async input => {
    calls++;
    await h.bindings.drain({binding_id: h.bound.binding_id, host_context: h.host});
    return proposal(input);
  };
  const options = {provider_bindings: new Map([[h.owner, row(callback)]])};
  const runtime = h.runtime(options);
  const first = await runtime.prepare(h.input('original35', 'explain ARE routing architecture'));
  assert.equal(first.plan_progress.obligation_count, 35);
  assert.equal(calls, 0);
  const before = readFileSync(h.path), events = h.ledger.snapshot(), checkpoints = h.ledger.checkpoints();
  const original = events.find(event => event.event_kind === 'objective-transition-resolved');
  assert.deepEqual(getRequirementContinuitySnapshots(original.content.requirement_continuity)[0].requirements,
    h.plan.selection.feature_obligations.map(item => item.summary).sort());
  const observations = h.store.getSession('queue-owner').host_observations;
  await assert.rejects(runtime.prepare(h.input('late-refinement')), /binding-not-current/u);
  assert.equal(calls, 1);
  assert.deepEqual(readFileSync(h.path), before);
  assert.deepEqual(h.ledger.snapshot(), events);
  assert.deepEqual(h.ledger.checkpoints(), checkpoints);
  assert.deepEqual(h.store.getSession('queue-owner').host_observations, observations);
  h.reopenLedger();
  const reopened = h.runtime(options);
  assert.deepEqual(h.ledger.snapshot(), events);
  await assert.rejects(reopened.prepare(h.input('late-refinement')), /binding-not-current/u);
  assert.equal(calls, 1);
  assert.deepEqual(readFileSync(h.path), before);
});

for (const [name, provider, reason] of [
  ['invalid proposal', () => ({transition: 'new', objective: {description: 'fabricated'}, evidence_span: {start: -1, end: 1}}), 'candidate-invalid'],
  ['throwing provider', () => {throw new Error('private-provider-error');}, 'provider-failed'],
]) test(`actual objective owner blocks ${name} without checkpoint, admission or model entry`, async t => {
  const h = await fixture(t);
  const runtime = h.runtime({provider_bindings: new Map([[h.owner, row(provider)]])});
  await assert.rejects(runtime.prepare(h.input(name)), new RegExp(reason, 'u'));
  assert.equal(h.ledger.inspect().event_count, 0);
  assert.equal(h.ledger.checkpoints().length, 0);
  assert.equal(h.store.getSession('queue-owner').host_observations.length, 0);
});

test('actual objective deadline aborts its selected callback; invalid timeout is rejected at construction', async t => {
  const h = await fixture(t); let signal;
  const runtime = h.runtime({provider_timeout_ms: 15,
    provider_bindings: new Map([[h.owner, row((_input, options) => {signal = options.signal; return new Promise(() => {});})]])});
  await assert.rejects(runtime.prepare(h.input('deadline')), /objective.provider-timeout/u);
  assert.equal(signal.aborted, true); assert.equal(h.ledger.inspect().event_count, 0);
  for (const provider_timeout_ms of [0, 30_001, 1.5, '1000']) {
    assert.throws(() => h.runtime({provider_timeout_ms}), /timeout-invalid/u);
  }
});

test('a selected callback does not replace supported deterministic cues or the existing default path', async t => {
  const h = await fixture(t); let calls = 0;
  const runtime = h.runtime({provider_bindings: new Map([[h.owner, row(() => {calls++; throw new Error('not-needed');})]])});
  const prepared = await runtime.prepare(h.input('local-cue', 'explain ARE routing architecture'));
  assert.equal(calls, 0);
  const resolution = h.ledger.snapshot().find(event => event.event_kind === 'objective-transition-resolved').content.resolution;
  assert.equal(resolution.provider_calls, 0);
  assert.equal(JSON.parse(prepared.model_context).objective.resolution_digest, resolution.resolution_digest);
});

test('actual DSH owner consumes the pinned authenticated endpoint callback over disposable Node IPC', async t => {
  const h = await fixture(t), endpoint = await endpointFixture(t, h, 'objective-candidate');
  assert.equal(endpoint.client.inspect().status, 'selected-unprobed');
  const prepared = await h.runtime({provider_bindings: endpoint.provider_bindings, provider_timeout_ms: 2500})
    .prepare(h.input('ipc-objective'));
  assert.equal(prepared.authority_effect, 'none');
  const requests = endpoint.messages.filter(message => message.kind === 'request');
  assert.equal(requests.length, 1); assert.equal(requests[0].provider_kind, 'objective_provider');
  assert.equal(requests[0].input.state.consumer_ref, h.owner);
  assert.equal(requests[0].input.request, h.input('ipc-objective').content[0].text);
  assert.ok(endpoint.messages.filter(message => message.kind === 'hello').every(message => !message.has_input && !message.token_on_wire));
  assert.equal(requests[0].token_on_wire, false);
  assert.equal(endpoint.client.inspect().transport_observation, 'reply-verified-at-call');
  assert.equal(endpoint.client.inspect().active_request_count, 0);
  assert.equal(endpoint.client.inspect().qualification, 'unqualified');
  assert.equal(verifyReasoningStateLog(h.path).ok, true);
});

test('failed endpoint authentication cannot deliver DSH context or record objective state', async t => {
  const h = await fixture(t), endpoint = await endpointFixture(t, h, 'bad-auth');
  await assert.rejects(h.runtime({provider_bindings: endpoint.provider_bindings, provider_timeout_ms: 2500})
    .prepare(h.input('ipc-auth-refused')), /objective.provider-failed/u);
  assert.equal(endpoint.messages.some(message => message.kind === 'request'), false);
  assert.equal(h.ledger.inspect().event_count, 0);
  assert.equal(h.store.getSession('queue-owner').host_observations.length, 0);
});

test('uncertain endpoint delivery blocks DSH preparation and a successor request does not retry transport', async t => {
  const h = await fixture(t), endpoint = await endpointFixture(t, h, 'wrong-input');
  const runtime = h.runtime({provider_bindings: endpoint.provider_bindings, provider_timeout_ms: 2500});
  await assert.rejects(runtime.prepare(h.input('ipc-uncertain')), /objective.provider-failed/u);
  await assert.rejects(runtime.prepare(h.input('ipc-successor')), /objective.provider-failed/u);
  assert.equal(endpoint.messages.filter(message => message.kind === 'request').length, 1);
  assert.equal(endpoint.client.inspect().active_request_count, 0);
  assert.equal(h.ledger.inspect().event_count, 0);
  assert.equal(h.ledger.checkpoints().length, 0);
});
