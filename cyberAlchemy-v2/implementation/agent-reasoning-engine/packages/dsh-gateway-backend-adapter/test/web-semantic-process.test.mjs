import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {digestValue} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {createGatewayBackedConversationBindingContract} from '../../codex-app-server-wrapper/src/conversation-binding-contract.mjs';
import {verifyReasoningStateLog} from '../../reasoning-state-runtime/index.mjs';
import {compileSemanticInputCapsule, loadSemanticInputProfile} from '../../semantic-input-runtime/index.mjs';
import {createDshWebGatewayJournalWorker} from '../src/web-gateway-journal-worker.mjs';
import {dshOwnedProviderConsumer, loadDshOwnedProviderSelection, loadDshOwnedSemanticSelection} from '../src/web-provider-selection.mjs';
import {dshNativeAnswerEvidence} from '../src/web-history-projection.mjs';
import {parseDshWebHostArgs, preflightDshWebHost} from '../bin/are-dsh-web-host.mjs';

const root = fileURLToPath(new URL('../../../../../../', import.meta.url));
const loaded = loadSemanticInputProfile(fileURLToPath(new URL('../../codex-app-server-wrapper/test/fixtures/semantic/profile.json', import.meta.url)), root);
assert.equal(loaded.ok, true); const compiled = compileSemanticInputCapsule(loaded.value); assert.equal(compiled.ok, true);
const capsule = compiled.value, token = 'd'.repeat(64), adapter = 'deepseek-harness-web/are-v1';
const pin = path => createHash('sha256').update(readFileSync(path)).digest('hex');
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'are-dsh-semantic-process-')), path = join(home, 'gateway.jsonl');
  const capsule_path = join(home, 'capsule.json'); writeFileSync(capsule_path, JSON.stringify(capsule), {mode: 0o600});
  const semantic = {workspace: home, capsule_path, capsule_sha256: pin(capsule_path)};
  const owner = dshOwnedProviderConsumer(home), selection_path = join(home, 'selection.json');
  const selection = {schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: 'dsh',
    socket_path: process.platform === 'win32' ? `\\\\.\\pipe\\are-dsh-semantic-${digestValue(home).slice(0, 16)}` : join(home, 's.sock'),
    bindings: [{consumer_id: owner, lane: 'interaction-bound', providers: ['objective_provider', 'semantic_input_provider'], requirement_seed: 'none'}],
    limits: {timeout_ms: 1000, max_frame_bytes: 524288, max_in_flight: 1}};
  const descriptor = {workspace: home, selection_path, selection_sha256: ''};
  const rewrite = () => {writeFileSync(selection_path, JSON.stringify(selection), {mode: 0o600}); descriptor.selection_sha256 = pin(selection_path);};
  rewrite(); const cleanups = [], messages = []; let current;
  t.after(async () => {try {for (const cleanup of cleanups.reverse()) await cleanup();} finally {rmSync(home, {recursive: true, force: true});}});
  async function peer(behavior = 'dsh-semantic-candidate') {
    const verified = loadDshOwnedProviderSelection(descriptor, {semantic_selection: semantic});
    const child = fork(new URL('../../codex-app-server-wrapper/test/fixtures/provider-endpoint-peer.mjs', import.meta.url), [],
      {execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: {PATH: process.env.PATH}});
    cleanups.push(async () => {if (child.exitCode === null && child.signalCode === null) {const exit = once(child, 'exit'); child.kill(); await exit;}});
    const ready = new Promise((accept, reject) => {
      const timer = setTimeout(() => reject(Error('fixture peer timeout')), 5000);
      child.on('message', message => {messages.push(message); if (message.kind === 'ready') {clearTimeout(timer); accept();}});
      child.once('error', error => {clearTimeout(timer); reject(error);}); child.once('exit', () => {clearTimeout(timer); reject(Error('fixture peer exited'));});
    });
    child.send({socket_path: selection.socket_path, token, selection_digest: verified.selected.selection_digest, row: selection.bindings[0], behavior});
    await ready;
  }
  async function start(options = {}) {
    current = await createDshWebGatewayJournalWorker({path, store_id: 'semantic-process-fixture', timeout_ms: 10000,
      provider_selection: descriptor, provider_token: token, semantic_selection: semantic, ...options});
    const instance = current; cleanups.push(() => instance.close()); return instance;
  }
  async function prepare() {
    await start();
    const consumer_id = 'queue-owner', session_id = 'semantic-native-session', host = {};
    const assertion = {backend_adapter_id: adapter, backend_thread_ref: digestValue({adapter, session_id}),
      principal_kind: 'local-host', principal_ref: digestValue({adapter, workspace: home, preset_id: 'are-read-only'}),
      workspace_ref: digestValue({workspace: home, preset_id: 'are-read-only'}), host_instance_ref: digestValue('host'),
      client_instance_ref: digestValue('client'), writer_ref: digestValue('writer'), creation_receipt_digest: digestValue('creation')};
    const thread_ref = `backend-thread:${assertion.backend_thread_ref}`;
    assert.equal(current.append({event_kind: 'session-started', consumer_id, content: {lane: 'interaction-bound', backend_adapter_id: adapter,
      resume_token_digest: digestValue('private capability')}}).ok, true);
    assert.equal(current.append({event_kind: 'thread-bound', consumer_id, content: {thread_ref}}).ok, true);
    const bindings = createGatewayBackedConversationBindingContract({session_store: current, consumer_id,
      verify_host_context: ctx => ctx === host ? assertion : null, verify_release: () => null});
    const bound = await bindings.bindNewThread({host_context: host, ttl_ms: 60000}); await bindings.activate({binding_id: bound.binding_id, host_context: host});
    const request = {session_id, request_id: 'semantic-request', content: [{type: 'text', text: 'Research refund eligibility.'}],
      owned_binding: {consumer_id, binding_id: bound.binding_id, generation: 1, writer_ref: assertion.writer_ref}};
    const beforePreparation = current.readSemanticObservation({session_id, owned_binding: request.owned_binding});
    assert.equal(beforePreparation.status, 'not-retained'); assert.equal(beforePreparation.evaluator_calls, null);
    const prepared = await current.prepare(request), request_key = `${session_id}:${request.request_id}`;
    const binding_digest = digestValue({session_id, request_id: request.request_id,
      ...Object.fromEntries(['content_digest', 'route_receipt_digest', 'context_result_digest', 'context_envelope_digest',
        'model_context_digest'].map(k => [k, prepared[k]])), binding_id: bound.binding_id});
    const append = (event_kind, content) => {const r = current.append({event_kind, consumer_id, content}); assert.equal(r.ok, true, JSON.stringify(r));};
    const observe = material => append('host-observation', {observation: {...material, observation_digest: digestValue(material)}});
    append('dispatch-intent', {request_key, method: 'dsh/web-prompt', thread_ref, binding_digest});
    observe({kind: 'dsh-are-preparation-observed', thread_ref, turn_ref: null, request_key_digest: digestValue(request_key), request_digest: binding_digest,
      route_id: prepared.route_id, route_receipt_digest: prepared.route_receipt_digest, context_result_digest: prepared.context_result_digest,
      context_envelope_digest: prepared.context_envelope_digest, model_context_digest: prepared.model_context_digest, authority_effect: 'none'});
    append('dispatch-outcome', {request_key, response: {accepted: true}});
    const events = [{seq: 1, type: 'user/message', surfaceOp: 'append', data: {id: 'prompt', role: 'user', content: request.content,
      source: {kind: 'user', rpcId: request.request_id}}}, {seq: 2, type: 'assistant/message', surfaceOp: 'append', data: {
      turn: 1, step: 1, message: {id: 'answer', role: 'assistant', source: {kind: 'model', provider: 'fixture', model: 'fixture'},
        content: [{type: 'reasoning', text: 'private hidden reasoning'}, {type: 'text', text: 'supplied public answer'}]}}},
    {seq: 3, type: 'turn/end', data: {turn: 1, reason: {kind: 'completed'}}}];
    const turn_ref = digestValue({session_id, turn: 1});
    observe({kind: 'dsh-model-entry-intent', thread_ref, turn_ref, binding_id_digest: digestValue(bound.binding_id),
      context_digest: prepared.model_context_digest, model_messages_digest: digestValue('supplied model entry'), native_event_seq: 1,
      request_key_digests: [digestValue(request_key)], request_digests: [binding_digest],
      preparation_bindings: [{request_key_digest: digestValue(request_key), request_digest: binding_digest}]});
    observe({kind: 'dsh-turn-terminal-observed', thread_ref, turn_ref, request_key_digest: digestValue(request_key), request_digest: binding_digest,
      event_digest: digestValue(events.at(-1)), turn_status: 'completed', answer_evidence: dshNativeAnswerEvidence({snapshotEvents: () => events},
        {prompt_seq: 1, native_turn: 1, terminal: events.at(-1)})});
    return {request, prepared, input: {session_id, request_id: request.request_id, owned_binding: request.owned_binding, events}, bindings, bound, host};
  }
  return {home, path, semantic, selection, descriptor, rewrite, messages, peer, start, prepare, get worker() {return current;}};
}
test('semantic selection requires paired pinned capsule and actual callback before journals or connections', async t => {
  const h = fixture(t);
  assert.equal(loadDshOwnedSemanticSelection(h.semantic).capsule.capsule_digest, capsule.capsule_digest);
  assert.throws(() => loadDshOwnedProviderSelection(h.descriptor), /provider-selection-invalid/);
  assert.equal(loadDshOwnedProviderSelection(h.descriptor, {semantic_selection: h.semantic}).selected.value.bindings[0].providers.includes('semantic_input_provider'), true);
  const base = ['--home', h.home, '--workspace', h.home, '--provider-endpoint-selection', h.descriptor.selection_path,
    '--provider-endpoint-selection-sha256', h.descriptor.selection_sha256];
  assert.throws(() => parseDshWebHostArgs([...base, '--semantic-capsule', h.semantic.capsule_path]), /arguments-invalid/);
  const parsed = parseDshWebHostArgs([...base, '--semantic-capsule', h.semantic.capsule_path, '--semantic-capsule-sha256', h.semantic.capsule_sha256]);
  assert.deepEqual(preflightDshWebHost(parsed, {provider_token: token}).semanticSelection, h.semantic);
  await assert.rejects(h.start({semantic_selection: null}), /provider-selection-invalid/);
  assert.equal(existsSync(h.path), false); assert.equal(h.messages.length, 0);
});
for (const change of ['bad-pin', 'extra-key', 'unsafe-mode', 'symlink', 'oversize', 'tampered']) test(`capsule ${change} refuses before journals`, async t => {
  const h = fixture(t), changed = {...h.semantic};
  if (change === 'bad-pin') changed.capsule_sha256 = '0'.repeat(64);
  if (change === 'extra-key') changed.extra = true;
  if (change === 'unsafe-mode') {if (process.platform === 'win32') return; chmodSync(changed.capsule_path, 0o644);}
  if (change === 'symlink') {const p = join(h.home, 'redirect.json'); symlinkSync(changed.capsule_path, p); changed.capsule_path = p;}
  if (change === 'oversize') writeFileSync(changed.capsule_path, Buffer.alloc(6291457), {mode: 0o600});
  if (change === 'tampered') {writeFileSync(changed.capsule_path, JSON.stringify({...capsule, capsule_digest: '0'.repeat(64)})); changed.capsule_sha256 = pin(changed.capsule_path);}
  await assert.rejects(h.start({semantic_selection: changed}), /semantic-selection-invalid/); assert.equal(existsSync(h.path), false);
});
test('actual async private completion evaluates supplied evidence with learning off and replays across fsync restart', async t => {
  const h = fixture(t); await h.peer(); const f = await h.prepare();
  assert.equal(h.worker.semantic_observation_enabled, true); assert.equal(h.worker.learning_observation_enabled, false);
  const readInput = {session_id: f.request.session_id, owned_binding: f.request.owned_binding};
  const beforeRead = h.worker.inspect();
  const preparedObservation = h.worker.readSemanticObservation(readInput);
  assert.equal(preparedObservation.status, 'preparation-retained'); assert.equal(preparedObservation.evaluator_calls, null);
  assert.deepEqual(h.worker.inspect(), beforeRead, 'Read does not mutate journals.');
  assert.throws(() => h.worker.readSemanticObservation({...readInput, request_id: 'extra'}), /owned-input-required/);
  assert.throws(() => h.worker.readSemanticObservation({...readInput, owned_binding: {...readInput.owned_binding, writer_ref: 'foreign'}}));
  assert.equal(h.worker.inspectProviderHandoff().features.semantic_evaluation_enabled, true);
  const first = await h.worker.completeSemanticTurn(f.input); assert.equal(first.ok, true, JSON.stringify(first)); assert.equal(first.evaluator_calls, 1);
  const observed = h.worker.readSemanticObservation(readInput);
  assert.equal(observed.status, 'result-retained'); assert.equal(observed.outcome, 'evaluated'); assert.equal(observed.evaluator_calls, 1);
  assert.equal(observed.completion_event_digest, first.completion_event_digest);
  assert.doesNotMatch(JSON.stringify(observed), /private hidden reasoning|supplied public answer|Research refund|capsule|writer_ref|private capability/);
  await h.worker.close(); await h.start(); const replay = await h.worker.completeSemanticTurn(f.input);
  assert.equal(replay.disposition, 'replayed'); assert.deepEqual(replay.result, first.result); assert.equal(replay.evaluator_calls, 0);
  assert.deepEqual(h.worker.readSemanticObservation(readInput), observed, 'Actual fsync restart retains exact checkpoint without provider calls.');
  const requests = h.messages.filter(m => m.kind === 'request' && m.provider_kind === 'semantic_input_provider');
  assert.equal(requests.length, 1); assert.equal(requests[0].input.completion_message.type, 'turn/end');
  assert.equal(requests[0].input.turn_state.native_completion.request_ref.startsWith('semantic:'), true);
  assert.doesNotMatch(JSON.stringify(requests), /private hidden reasoning/); assert.equal(h.messages.some(m => m.token_on_wire === true), false);
  const log = readFileSync(h.path + '.objectives.jsonl', 'utf8'); assert.doesNotMatch(log, /interaction-learning-transition/);
  assert.equal(verifyReasoningStateLog(h.path + '.objectives.jsonl').ok, true);
  await h.worker.prepare({...f.request, request_id: 'next-semantic-request'});
  const next = h.worker.readSemanticObservation(readInput);
  assert.equal(next.status, 'preparation-retained'); assert.equal(next.completion_event_digest, null);
  assert.notEqual(next.preparation_event_digest, observed.preparation_event_digest,
    'A newer preparation must not inherit the previous result as current work.');
});
for (const behavior of ['dsh-semantic-foreign', 'dsh-semantic-bad-auth', 'dsh-semantic-stall']) test(`${behavior} retains definitive refusal or unresolved delivery without another call after restart`, async t => {
  const h = fixture(t); if (behavior === 'dsh-semantic-stall') {h.selection.limits.timeout_ms = 100; h.rewrite();}
  await h.peer(behavior); const f = await h.prepare(); const first = await h.worker.completeSemanticTurn(f.input);
  const unresolved = behavior === 'dsh-semantic-stall';
  assert.equal(first.disposition, unresolved ? 'pending' : 'block'); assert.equal(first.evaluator_calls, 0);
  const observed = h.worker.readSemanticObservation({session_id: f.request.session_id, owned_binding: f.request.owned_binding});
  assert.equal(observed.status, unresolved ? 'attempt-retained' : 'result-retained');
  assert.equal(observed.outcome, unresolved ? null : 'block');
  const count = h.messages.filter(m => m.kind === 'connection').length;
  await h.worker.close(); await h.start(); assert.equal((await h.worker.completeSemanticTurn(f.input)).disposition, unresolved ? 'pending' : 'replayed');
  if (unresolved) await assert.rejects(h.worker.prepare({...f.request, request_id: 'stall-successor'}), /preparation-denied/);
  assert.equal(h.messages.filter(m => m.kind === 'connection').length, count);
});
test('async completion permits Host event-loop work and bounded concurrent retries evaluate only once', async t => {
  const h = fixture(t); await h.peer(); const f = await h.prepare();
  let tick = false; const work = h.worker.completeSemanticTurn(f.input); setImmediate(() => {tick = true;});
  const retry = h.worker.completeSemanticTurn(f.input);
  assert.equal((await work).ok, true); assert.equal(tick, true); assert.equal((await retry).disposition, 'replayed');
  assert.equal(h.messages.filter(m => m.kind === 'request' && m.provider_kind === 'semantic_input_provider').length, 1);
  await assert.rejects(h.worker.completeSemanticTurn({...f.input, events: [{text: 'x'.repeat(600000)}]}), /input-too-large/);
});
test('private process independently denies bad capsule before journal ownership', async t => {
  const h = fixture(t), bad = {...h.semantic, capsule_sha256: '0'.repeat(64)};
  const child = fork(new URL('../src/web-are-gateway-process.mjs', import.meta.url), ['--are-dsh-web-gateway-process', h.path,
    'semantic-process-fixture', 'null', 'null', '{"enabled":false}', 'null', JSON.stringify(h.descriptor), JSON.stringify(bad)],
  {execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: {PATH: process.env.PATH, ARE_GATEWAY_PROVIDER_TOKEN: token}});
  const messages = []; child.on('message', m => messages.push(m)); const [code] = await once(child, 'exit');
  assert.equal(code, 1); assert.equal(messages[0].kind, 'startup-failed'); assert.equal(existsSync(h.path), false);
  assert.doesNotMatch(JSON.stringify(messages), new RegExp(token));
});
test('orderly close cancels only local work and retains unresolved delivery across restart without claiming peer quiescence', async t => {
  const h = fixture(t); h.selection.limits.timeout_ms = 5000; h.rewrite(); await h.peer('dsh-semantic-stall'); const f = await h.prepare();
  const work = h.worker.completeSemanticTurn(f.input), deadline = Date.now() + 5000;
  while (!h.messages.some(m => m.kind === 'request' && m.provider_kind === 'semantic_input_provider') && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.equal(h.messages.some(m => m.kind === 'request' && m.provider_kind === 'semantic_input_provider'), true);
  const pendingRead = h.worker.readSemanticObservation({session_id: f.request.session_id, owned_binding: f.request.owned_binding});
  assert.equal(pendingRead.status, 'attempt-retained'); assert.equal(pendingRead.evaluator_calls, null);
  assert.equal(pendingRead.outcome, null, 'Delivered attempt does not claim outcome or currently running provider.');
  await h.worker.close(); const result = await work; assert.equal(result.disposition, 'pending'); assert.equal(result.evaluator_calls, 0);
  const delivered = h.messages.filter(m => m.kind === 'connection').length;
  await h.start(); assert.equal((await h.worker.completeSemanticTurn(f.input)).disposition, 'pending');
  const recovered = h.worker.readSemanticObservation({session_id: f.request.session_id, owned_binding: f.request.owned_binding});
  assert.equal(recovered.status, 'attempt-retained'); assert.equal(recovered.outcome, null);
  assert.equal(recovered.evaluator_calls, null);
  await assert.rejects(h.worker.prepare({...f.request, request_id: 'close-successor'}), /preparation-denied/);
  assert.equal(h.messages.filter(m => m.kind === 'connection').length, delivered);
});
