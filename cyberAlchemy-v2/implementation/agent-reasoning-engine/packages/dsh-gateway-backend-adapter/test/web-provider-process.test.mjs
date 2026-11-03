import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {digestValue} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {createGatewayBackedConversationBindingContract} from '../../codex-app-server-wrapper/src/conversation-binding-contract.mjs';
import {verifyReasoningStateLog} from '../../reasoning-state-runtime/index.mjs';
import {validProviderHandoffObservation} from '../../codex-app-server-wrapper/src/provider-handoff-observation.mjs';
import {validPreparationFor} from '../src/web-prompt-permit.mjs';
import {createDshWebGatewayJournalWorker} from '../src/web-gateway-journal-worker.mjs';
import {dshOwnedProviderConsumer, loadDshOwnedProviderSelection, takeDshProviderToken,
  rejectDshReintroducedProviderToken} from '../src/web-provider-selection.mjs';
import {parseDshWebHostArgs, preflightDshWebHost, buildDshWebHostLearningConfiguration}
  from '../bin/are-dsh-web-host.mjs';

const adapter = 'deepseek-harness-web/are-v1', token = 'c'.repeat(64);
const pin = path => createHash('sha256').update(readFileSync(path)).digest('hex');
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'are-dsh-provider-process-'));
  const cleanups = [];
  t.after(async () => {
    try {for (const cleanup of cleanups.reverse()) await cleanup();}
    finally {rmSync(home, {recursive: true, force: true});}
  });
  const owner = dshOwnedProviderConsumer(home), selection_path = join(home, 'selection.json');
  const selection = {schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: 'dsh',
    socket_path: process.platform === 'win32' ? `\\\\.\\pipe\\are-dsh-p239-${digestValue(home).slice(0, 20)}` : join(home, 'p.sock'),
    bindings: [{consumer_id: owner, lane: 'interaction-bound', providers: ['objective_provider'], requirement_seed: 'none'}],
    limits: {timeout_ms: 1000, max_frame_bytes: 16384, max_in_flight: 1}};
  const write = value => {writeFileSync(selection_path, JSON.stringify(value), {mode: 0o600}); return pin(selection_path);};
  const descriptor = {workspace: home, selection_path, selection_sha256: write(selection)};
  const messages = [];
  async function peer(behavior) {
    const verified = loadDshOwnedProviderSelection(descriptor);
    const child = fork(new URL('../../codex-app-server-wrapper/test/fixtures/provider-endpoint-peer.mjs', import.meta.url), [],
      {execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: {PATH: process.env.PATH}});
    cleanups.push(async () => {
      if (child.exitCode === null && child.signalCode === null) {const exited = once(child, 'exit'); child.kill(); await exited;}
    });
    const ready = new Promise((accept, reject) => {
      const timer = setTimeout(() => reject(new Error('disposable-peer-timeout')), 5000);
      child.on('message', message => {messages.push(message); if (message.kind === 'ready') {clearTimeout(timer); accept();}});
      child.once('error', error => {clearTimeout(timer); reject(error);});
      child.once('exit', () => {clearTimeout(timer); reject(new Error('disposable-peer-exited'));});
    });
    child.send({socket_path: selection.socket_path, token, selection_digest: verified.selected.selection_digest,
      row: selection.bindings[0], behavior}); await ready;
  }
  async function worker() {
    const path = join(home, 'gateway.jsonl');
    const worker = await createDshWebGatewayJournalWorker({path, store_id: 'provider-process-fixture',
      provider_selection: descriptor, provider_token: token});
    cleanups.push(() => worker.close());
    const session_id = 'native-session-a', consumer_id = 'queue-owner', host = {};
    const assertion = {backend_adapter_id: adapter, backend_thread_ref: digestValue({adapter, session_id}),
      principal_kind: 'local-host', principal_ref: digestValue({adapter, workspace: home, preset_id: 'are-read-only'}),
      workspace_ref: digestValue({workspace: home, preset_id: 'are-read-only'}), host_instance_ref: digestValue('host'),
      client_instance_ref: digestValue('client'), writer_ref: digestValue('writer'), creation_receipt_digest: digestValue('creation')};
    assert.equal(worker.append({event_kind: 'session-started', consumer_id, content: {lane: 'interaction-bound',
      backend_adapter_id: adapter, resume_token_digest: digestValue('private-capability')}}).ok, true);
    assert.equal(worker.append({event_kind: 'thread-bound', consumer_id,
      content: {thread_ref: `backend-thread:${assertion.backend_thread_ref}`}}).ok, true);
    const bindings = createGatewayBackedConversationBindingContract({session_store: worker, consumer_id,
      verify_host_context: context => context === host ? assertion : null, verify_release: () => null});
    const bound = await bindings.bindNewThread({host_context: host, ttl_ms: 60_000});
    await bindings.activate({binding_id: bound.binding_id, host_context: host});
    const input = id => ({session_id, request_id: id, content: [{type: 'text', text: 'Could you explain ARE routing architecture?'}],
      owned_binding: {consumer_id, binding_id: bound.binding_id, generation: 1, writer_ref: assertion.writer_ref}});
    return {worker, input, path};
  }
  return {home, owner, descriptor, selection, write, messages, peer, worker, cleanups};
}

test('Host argument pairing and selection preflight are opt-in, owner-bound and secret-free', t => {
  const h = fixture(t), base = ['--home', h.home, '--workspace', h.home];
  const parsed = parseDshWebHostArgs(base);
  assert.equal(preflightDshWebHost(parsed).providerSelection, null);
  assert.equal(buildDshWebHostLearningConfiguration({workspace: h.home, mode: 'observe'}).participant_ref, h.owner);
  for (const args of [base.concat('--provider-endpoint-selection', h.descriptor.selection_path),
    base.concat('--provider-endpoint-selection-sha256', h.descriptor.selection_sha256)]) {
    assert.throws(() => parseDshWebHostArgs(args), /arguments-invalid/u);
  }
  const selected = parseDshWebHostArgs(base.concat('--provider-endpoint-selection', h.descriptor.selection_path,
    '--provider-endpoint-selection-sha256', h.descriptor.selection_sha256));
  assert.throws(() => preflightDshWebHost(selected, {provider_token: null}), /provider-credentials-invalid/u);
  assert.deepEqual(preflightDshWebHost(selected, {provider_token: token}).providerSelection, h.descriptor);
  assert.doesNotMatch(JSON.stringify(preflightDshWebHost(selected, {provider_token: token})), new RegExp(token));
  assert.equal(h.messages.length, 0);
});

test('private token is consumed before native imports and restored/ambiguous env tokens are removed and rejected', () => {
  for (const key of ['ARE_GATEWAY_PROVIDER_TOKEN', 'are_gateway_provider_token']) {
    const env = {[key]: token, DEEPSEEK_API_KEY: 'fixture-model-key'};
    assert.equal(takeDshProviderToken(env), token);
    assert.deepEqual(env, {DEEPSEEK_API_KEY: 'fixture-model-key'});
    env[key] = token;
    assert.throws(() => rejectDshReintroducedProviderToken(env), /native-environment-rejected/u);
    assert.equal(Object.hasOwn(env, key), false);
  }
  const ambiguous = {ARE_GATEWAY_PROVIDER_TOKEN: token, are_gateway_provider_token: 'd'.repeat(64)};
  assert.throws(() => takeDshProviderToken(ambiguous), /credentials-invalid/u); assert.deepEqual(ambiguous, {});
  const source = readFileSync(new URL('../bin/are-dsh-web-host.mjs', import.meta.url), 'utf8');
  const life = source.slice(source.indexOf('async function runDshWebHostLifecycle'));
  assert.ok(life.indexOf('takeDshProviderToken(process.env)') < life.indexOf("startup.enter('loading-native-runtime')"));
  assert.ok(life.indexOf('rejectDshReintroducedProviderToken(process.env)') > life.indexOf("loadLayeredEnv('dsh')"));
  assert.ok(life.indexOf('rejectDshReintroducedProviderToken(process.env)') < life.indexOf('host = await runProfile'));
});

test('selection rejects unsupported callback owners, callback kinds and remote seeding before journals exist', async t => {
  const h = fixture(t), path = join(h.home, 'gateway.jsonl'), first = h.selection.bindings[0];
  for (const change of [{consumer_id: 'queue-owner'}, {lane: 'plan-bound'},
    {providers: ['intent_provider']}, {providers: ['correction_provider']}, {providers: ['semantic_input_provider']},
    {providers: ['objective_provider', 'intent_provider']}, {requirement_seed: 'selected-plan-obligations'}]) {
    const selection_sha256 = h.write({...h.selection, bindings: [{...first, ...change}]});
    await assert.rejects(createDshWebGatewayJournalWorker({path, store_id: 'denied', provider_token: token,
      provider_selection: {...h.descriptor, selection_sha256}}), /provider-(selection-|selection-binding-)?invalid/u);
    assert.equal(existsSync(path), false);
  }
  await assert.rejects(createDshWebGatewayJournalWorker({path, store_id: 'denied', provider_token: token}), /credentials-invalid/u);
});

test('dedicated process independently verifies selection and credentials before acquiring journals', async t => {
  const h = fixture(t);
  for (const [label, descriptor, credential] of [
    ['changed-pin', {...h.descriptor, selection_sha256: '0'.repeat(64)}, token],
    ['missing-token', h.descriptor, null],
    ['unselected-token', null, token],
  ]) {
    const path = join(h.home, `${label}.jsonl`), messages = [];
    const child = fork(new URL('../src/web-are-gateway-process.mjs', import.meta.url),
      ['--are-dsh-web-gateway-process', path, label, 'null', 'null', '{"enabled":false}', 'null', JSON.stringify(descriptor)],
      {execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        env: {PATH: process.env.PATH, ...(credential === null ? {} : {ARE_GATEWAY_PROVIDER_TOKEN: credential})}});
    const exited = once(child, 'exit');
    const timer = setTimeout(() => child.kill(), 5000);
    child.on('message', message => messages.push(message));
    try {assert.equal((await exited)[0], 1);} finally {clearTimeout(timer);}
    assert.deepEqual(messages.map(message => [message.kind, message.reason]), [['startup-failed', 'dsh-web.provider-startup-denied']]);
    assert.doesNotMatch(JSON.stringify(messages), new RegExp(token));
    for (const suffix of ['', '.writer.lock', '.objectives.jsonl', '.objectives.jsonl.writer.lock']) {
      assert.equal(existsSync(path + suffix), false);
    }
  }
});

test('actual sidecar constructs captured provider before readiness without connecting and invokes only owned preparation', async t => {
  const h = fixture(t); await h.peer('objective-candidate'); const {worker, input, path} = await h.worker();
  const before = worker.inspect().head_event_digest;
  const startup = worker.inspectProviderHandoff();
  assert.equal(validProviderHandoffObservation(startup), true);
  assert.equal(startup.endpoint_status, 'selected-unprobed'); assert.equal(startup.explicit_callback_count, 1);
  assert.deepEqual(startup.features, {intent_compilation_enabled: false, semantic_evaluation_enabled: false,
    objective_resolution_enabled: true, requirement_tracking_enabled: false});
  assert.equal(h.messages.some(message => message.kind === 'connection'), false);
  assert.equal(worker.inspect().head_event_digest, before);
  const prepared = await worker.prepare(input('sidecar-first'));
  const report = worker.inspectProviderHandoff();
  assert.equal(report.endpoint_status, 'selected-transport-observed');
  assert.equal(report.transport_observation, 'reply-verified-at-call'); assert.equal(report.active_request_count, 0);
  assert.equal(report.qualification, 'unqualified');
  assert.doesNotMatch(JSON.stringify(report), /selection_|consumer_|socket|token|request:|gateway.jsonl/);
  const requests = h.messages.filter(message => message.kind === 'request');
  assert.equal(requests.length, 1); assert.equal(requests[0].input.state.consumer_ref, h.owner);
  assert.equal(requests[0].token_on_wire, false);
  assert.ok(h.messages.filter(message => message.kind === 'hello').every(message => !message.has_input && !message.token_on_wire));
  assert.equal(JSON.parse(prepared.model_context).objective.active_objective.description, 'explain ARE routing architecture');
  const log = verifyReasoningStateLog(`${path}.objectives.jsonl`); assert.equal(log.ok, true);
  assert.equal(log.value.records.filter(row => row.value?.event_kind === 'objective-transition-resolved').length, 1);
  await assert.rejects(worker.prepare(input('sidecar-first')), /preparation-denied/u);
  assert.equal(h.messages.filter(message => message.kind === 'request').length, 1);
});

for (const behavior of ['bad-auth', 'wrong-input']) test(`actual sidecar ${behavior} blocks context/state or retries without promoting readiness`, async t => {
  const h = fixture(t); await h.peer(behavior); const {worker, input, path} = await h.worker();
  await assert.rejects(worker.prepare(input('failure-first')), /preparation-denied/u);
  const first = worker.inspectProviderHandoff(); assert.equal(first.qualification, 'unqualified');
  const requests = () => h.messages.filter(message => message.kind === 'request');
  if (behavior === 'bad-auth') {assert.equal(requests().length, 0); assert.equal(first.endpoint_status, 'selected-unprobed');}
  else {
    assert.equal(first.endpoint_status, 'reconciliation-required'); assert.equal(requests().length, 1);
    await assert.rejects(worker.prepare(input('failure-successor')), /preparation-denied/u);
    assert.equal(requests().length, 1);
  }
  assert.equal(verifyReasoningStateLog(`${path}.objectives.jsonl`).value.records.length, 0);
  assert.equal(worker.getSession('queue-owner').host_observations.length, 0);
});

test('actual sidecar rechecks selection drift at invocation and sends no context or state', async t => {
  const h = fixture(t); await h.peer('objective-candidate'); const {worker, input, path} = await h.worker();
  h.write({...h.selection, limits: {...h.selection.limits, timeout_ms: 999}});
  await assert.rejects(worker.prepare(input('drift-refused')), /preparation-denied/u);
  assert.equal(h.messages.some(message => message.kind === 'connection'), false);
  assert.equal(verifyReasoningStateLog(`${path}.objectives.jsonl`).value.records.length, 0);
});

test('real three-callback endpoint crosses actual private process and recovers exact intent/correction state after restart', async t => {
  const h = fixture(t);
  h.selection.bindings[0].providers = ['objective_provider', 'intent_provider', 'correction_provider'];
  h.descriptor.selection_sha256 = h.write(h.selection);
  await h.peer('dsh-intent-candidate');
  const {worker, input, path} = await h.worker();
  assert.equal(worker.inspectProviderHandoff().explicit_callback_count, 3);
  assert.equal(worker.inspectProviderHandoff().features.intent_compilation_enabled, true);
  const firstInput = input('process-intent-first'), first = await worker.prepare(firstInput);
  assert.equal(validPreparationFor(first, firstInput.session_id, firstInput.request_id, firstInput.content), true);
  const contract = JSON.parse(first.model_context).objective.intent_context.record.intent_contract;
  await worker.close();
  const reopened = await createDshWebGatewayJournalWorker({path, store_id: 'provider-process-fixture',
    provider_selection: h.descriptor, provider_token: token});
  h.cleanups.push(() => reopened.close());
  const secondInput = input('process-intent-second'); secondInput.content = [{type: 'text', text: 'Please clarify the routing boundary.'}];
  const second = await reopened.prepare(secondInput);
  assert.equal(validPreparationFor(second, secondInput.session_id, secondInput.request_id, secondInput.content), true);
  const corrected = JSON.parse(second.model_context).objective.intent_context.record;
  assert.equal(corrected.intent_contract.predecessor_contract_digest, contract.intent_contract_digest);
  assert.equal(corrected.reflection.correction_kind, 'omitted-constraint');
  const requests = h.messages.filter(message => message.kind === 'request');
  assert.deepEqual(requests.map(message => message.provider_kind),
    ['objective_provider', 'intent_provider', 'objective_provider', 'correction_provider', 'intent_provider']);
  assert.equal(requests.some(message => message.token_on_wire), false);
  assert.equal(requests[3].input.previous_contract.intent_contract_digest, contract.intent_contract_digest);
  assert.equal(reopened.inspectProviderHandoff().qualification, 'unqualified');
});

test('closing the actual sidecar cancels a delivered callback locally, cleans journals and does not claim peer quiescence', async t => {
  const h = fixture(t); await h.peer('stall-response'); const {worker, input, path} = await h.worker();
  const preparing = worker.prepare(input('closing-delivered'));
  const denied = assert.rejects(preparing, /preparation-denied/u);
  for (let i = 0; i < 100 && !h.messages.some(message => message.kind === 'request'); i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(h.messages.some(message => message.kind === 'request'), true);
  await worker.close(); await denied;
  assert.equal(verifyReasoningStateLog(`${path}.objectives.jsonl`).value.records.length, 0);
  const reopened = await createDshWebGatewayJournalWorker({path, store_id: 'provider-process-fixture'});
  await reopened.close();
});
