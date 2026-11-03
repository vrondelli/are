import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {fork} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {nativeTest as test, deferNativeDshModule} from './fixtures/native-test-policy.mjs';
import {digestValue} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {createGatewayBackedConversationBindingContract} from '../../codex-app-server-wrapper/src/conversation-binding-contract.mjs';
import {createInteractionLearningLifecycle} from '../../codex-app-server-wrapper/src/interaction-learning-lifecycle.mjs';
import {recoverReasoningStateLedger} from '../../reasoning-state-runtime/index.mjs';
import {observeGatewayEvolutionSignals} from '../../evolution-runtime/src/gateway-signal-observer.mjs';
import {createGatewayEvolutionSignalIntake} from '../../evolution-runtime/src/gateway-signal-intake.mjs';
import {createDshWebGatewayJournalWorker} from '../src/web-gateway-journal-worker.mjs';
import {parseDshWebHostArgs, preflightDshWebHost} from '../bin/are-dsh-web-host.mjs';

const require = createRequire(import.meta.url);
const dshRequire = createRequire(require.resolve('@deepseek-ai/dsh/package.json'));
const {Session} = await deferNativeDshModule(() => import(pathToFileURL(dshRequire.resolve('@deepseek-ai/dsh-session')).href));
const adapter = 'deepseek-harness-web/are-v1';
const configuration = {enabled: true, product_ref: 'ARE', policy: {mode: 'observe'},
  participant_ref: `dsh-host:${digestValue([adapter, digestValue('principal'), digestValue('workspace')])}`};

async function fixture({inbox = true, learning = configuration} = {}) {
  const home = mkdtempSync(join(tmpdir(), 'are-dsh-feedback-inbox-'));
  const path = join(home, 'gateway.jsonl');
  const signalPath = join(home, 'evolution.jsonl');
  let worker;
  let fatalResolve;
  const fatal = new Promise(resolve => {fatalResolve = resolve;});
  const open = (selected = inbox, mode = learning) => createDshWebGatewayJournalWorker({path,
    store_id: 'feedback-inbox-test', learning_configuration: mode,
    on_fatal: fatalResolve,
    evolution_signal_log: selected ? signalPath : null});
  try {
    worker = await open();
    const owner = {};
    const sessionId = 'native-feedback-session';
    const assertion = {backend_adapter_id: adapter, backend_thread_ref: digestValue({adapter, session_id: sessionId}),
      principal_kind: 'local-host', principal_ref: digestValue('principal'), workspace_ref: digestValue('workspace'),
      host_instance_ref: digestValue('host'), client_instance_ref: digestValue('client'), writer_ref: digestValue('writer'),
      creation_receipt_digest: digestValue('native-create')};
    assert.equal(worker.append({event_kind: 'session-started', consumer_id: 'host:test',
      content: {lane: 'interaction-bound', backend_adapter_id: adapter, resume_token_digest: digestValue('capability')}}).ok, true);
    assert.equal(worker.append({event_kind: 'thread-bound', consumer_id: 'host:test',
      content: {thread_ref: `backend-thread:${assertion.backend_thread_ref}`}}).ok, true);
    const bindings = createGatewayBackedConversationBindingContract({session_store: worker, consumer_id: 'host:test',
      verify_host_context: context => context === owner ? assertion : null, verify_release: () => null});
    const bound = await bindings.bindNewThread({host_context: owner, ttl_ms: 60_000});
    await bindings.activate({binding_id: bound.binding_id, host_context: owner});
    const input = {session_id: sessionId, owned_binding: {consumer_id: 'host:test', binding_id: bound.binding_id,
      generation: 1, writer_ref: assertion.writer_ref}};
    const session = Session.create(sessionId);
    const event = (type, data) => session.append(type, {sessionId, ...data});
    const attest = (native, kinds = ['dsh-message-feedback-admitted', 'dsh-message-feedback-committed']) => {
      for (const kind of kinds) {
        const material = {kind, thread_ref: `backend-thread:${assertion.backend_thread_ref}`, turn_ref: null,
          binding_id_digest: digestValue(bound.binding_id), generation: 1, native_event_seq: native.seq,
          event_digest: digestValue(native)};
        assert.equal(worker.append({event_kind: 'host-observation', consumer_id: 'host:test',
          content: {observation: {...material, observation_digest: digestValue(material)}}}).ok, true);
      }
      return native;
    };
    const put = (version, note = 'private native note') => attest(event('feedback/message-put', {
      item: {messageId: 'answer', version, createdAt: 1, updatedAt: 2, rating: 'negative', note}}));
    return {home, path, signalPath, input, event, attest, put, open, fatal,
      worker: () => worker,
      reopen: async (selected = inbox) => {await worker.close(); worker = await open(selected);},
      close: async () => {try {await worker?.close();} finally {rmSync(home, {recursive: true, force: true});}}};
  } catch (error) {
    try {await worker?.close();} finally {rmSync(home, {recursive: true, force: true});}
    throw error;
  }
}

test('native DSH feedback creates checkpointed non-attributed candidates through the private process', async () => {
  const h = await fixture();
  try {
    const initial = h.put('v1');
    assert.equal(h.worker().ingestLearningFeedback({...h.input, event: initial}).disposition, 'pending');
    const observation = observeGatewayEvolutionSignals({log_path: h.signalPath});
    assert.equal(observation.evidence_status, 'verified');
    assert.equal(observation.candidate_count, 1);
    assert.equal(observation.candidates[0].kind, 'interaction-feedback-pending');
    assert.equal(h.worker().readLearningEvolutionFeedback(h.input).status, 'current');
    const summary = h.worker().readLearningFeedback(h.input);
    assert.equal(summary.evolution_projection.status, 'current');
    assert.equal(summary.evolution_projection.projected_count, 1);
    assert.equal(summary.mode, 'observe'); assert.equal(summary.pending_feedback_count, 1);
    assert.equal(summary.retained_lesson_count, 0); assert.equal(summary.dispatched_application_count, 0);
    const inboxBytes = readFileSync(h.signalPath);
    const sourceBytes = readFileSync(`${h.path}.objectives.jsonl`);
    assert.doesNotMatch(inboxBytes.toString(), /private native note|native-feedback-session|native answer|attributed-failure/u);
    h.worker().readLearningFeedback(h.input); h.worker().readLearningEvolutionFeedback(h.input);
    assert.deepEqual(readFileSync(h.signalPath), inboxBytes); assert.deepEqual(readFileSync(`${h.path}.objectives.jsonl`), sourceBytes);
    await h.reopen();
    assert.equal(h.worker().readLearningEvolutionFeedback(h.input).projected_count, 1);
    assert.equal(h.worker().ingestLearningFeedback({...h.input, event: initial}).ok, true);
    assert.deepEqual(readFileSync(h.signalPath), inboxBytes);
  } finally {await h.close();}
});

test('DSH candidate capacity fault withdraws projection only; private restart repairs committed feedback', async () => {
  const h = await fixture();
  try {
    h.worker().ingestLearningFeedback({...h.input, event: h.put('v1')});
    const goodPrefix = readFileSync(h.signalPath);
    // Disposable sparse extension is capacity-fault injection, not a valid
    // populated ledger or a modification of any live/private user state.
    truncateSync(h.signalPath, 16 * 1024 * 1024);
    h.worker().ingestLearningFeedback({...h.input, event: h.put('v2', 'private capacity-fault correction')});
    const value = h.worker().readLearningFeedback(h.input);
    assert.equal(value.status, 'observed'); assert.equal(value.pending_feedback_count, 1);
    assert.equal(value.evolution_projection.status, 'unavailable');
    assert.equal(value.evolution_projection.projected_count, null);
    const source = readFileSync(`${h.path}.objectives.jsonl`), inbox = readFileSync(h.signalPath);
    h.worker().readLearningFeedback(h.input);
    assert.deepEqual(readFileSync(`${h.path}.objectives.jsonl`), source);
    assert.deepEqual(readFileSync(h.signalPath), inbox);
    truncateSync(h.signalPath, goodPrefix.length);
    assert.deepEqual(readFileSync(h.signalPath), goodPrefix);
    await h.reopen();
    const restored = h.worker().readLearningFeedback(h.input);
    assert.equal(restored.pending_feedback_count, 1);
    assert.equal(restored.evolution_projection.status, 'current');
    assert.equal(restored.evolution_projection.projected_count, 3);
    assert.equal(observeGatewayEvolutionSignals({log_path: h.signalPath}).candidate_count, 3);
    assert.deepEqual(readFileSync(`${h.path}.objectives.jsonl`), source);
  } finally {await h.close();}
});

test('native edits and deletion retain distinct history, deduplicate replay, and never become active lessons', async () => {
  const h = await fixture();
  try {
    const first = h.put('v1'); h.worker().ingestLearningFeedback({...h.input, event: first});
    const edit = h.put('v2', 'private edited note');
    await h.reopen();
    assert.equal(h.worker().readLearningFeedback(h.input).status, 'unavailable');
    h.worker().ingestLearningFeedback({...h.input, event: edit});
    const deletion = h.attest(h.event('feedback/message-delete', {messageId: 'answer'}));
    assert.equal(h.worker().ingestLearningFeedback({...h.input, event: deletion}).disposition, 'rating-retracted');
    const observed = observeGatewayEvolutionSignals({log_path: h.signalPath});
    assert.equal(observed.candidate_count, 4);
    assert.deepEqual(observed.candidates.map(row => row.kind), ['interaction-feedback-retracted',
      'interaction-feedback-pending', 'interaction-feedback-superseded', 'interaction-feedback-pending']);
    const bytes = readFileSync(h.signalPath);
    h.worker().ingestLearningFeedback({...h.input, event: first});
    await h.reopen();
    assert.deepEqual(readFileSync(h.signalPath), bytes);
    const summary = h.worker().readLearningFeedback(h.input);
    assert.equal(summary.pending_feedback_count, 0); assert.equal(summary.retained_lesson_count, 0);
    assert.equal(summary.evaluated_application_count, 0);
  } finally {await h.close();}
});

test('native commit and owner-binding refusals leave source and inbox bytes unchanged', async () => {
  const h = await fixture();
  try {
    const native = h.event('feedback/message-put', {item: {messageId: 'answer', version: 'v1', createdAt: 1,
      updatedAt: 2, rating: 'negative', note: 'private uncommitted note'}});
    const before = readFileSync(`${h.path}.objectives.jsonl`);
    const inbox = existsSync(h.signalPath) ? readFileSync(h.signalPath) : null;
    assert.equal(h.worker().readLearningEvolutionFeedback(h.input).status, 'current');
    assert.throws(() => h.worker().ingestLearningFeedback({...h.input, event: native}), /feedback.*unverified/u);
    h.attest(native, ['dsh-message-feedback-admitted']);
    assert.throws(() => h.worker().ingestLearningFeedback({...h.input, event: native}), /feedback.*unverified/u);
    assert.throws(() => h.worker().readLearningEvolutionFeedback({...h.input,
      owned_binding: {...h.input.owned_binding, generation: 2}}));
    assert.deepEqual(readFileSync(`${h.path}.objectives.jsonl`), before);
    assert.deepEqual(existsSync(h.signalPath) ? readFileSync(h.signalPath) : null, inbox);
  } finally {await h.close();}
});

test('no opt-in writes no inbox; explicit restart repairs missing candidates without chat replay', async () => {
  const h = await fixture({inbox: false});
  try {
    h.worker().ingestLearningFeedback({...h.input, event: h.put('v1')});
    assert.equal(existsSync(h.signalPath), false);
    assert.equal(h.worker().readLearningEvolutionFeedback(h.input).status, 'disabled');
    const source = readFileSync(`${h.path}.objectives.jsonl`);
    await h.reopen(true);
    assert.equal(observeGatewayEvolutionSignals({log_path: h.signalPath}).candidate_count, 1);
    assert.deepEqual(readFileSync(`${h.path}.objectives.jsonl`), source);
    assert.equal(h.worker().readLearningFeedback(h.input).retained_lesson_count, 0);
  } finally {await h.close();}
});

test('retained mode conflict refuses before creating an inbox and releases source locks', async () => {
  const h = await fixture({inbox: false});
  try {
    await h.worker().close();
    const recovered = recoverReasoningStateLedger({path: `${h.path}.objectives.jsonl`, ledger_id: 'dsh-objectives:feedback-inbox-test'});
    assert.equal(recovered.ok, true);
    const life = createInteractionLearningLifecycle({ledger: recovered.ledger, configuration, input_provider: () => ({})});
    assert.equal(life.control({action: 'set-mode', control_id: 'disposable-mode-conflict', mode: 'off'}).ok, true); recovered.ledger.close();
    const source = readFileSync(`${h.path}.objectives.jsonl`);
    await assert.rejects(h.open(true), /owner-mode-conflict/u);
    assert.equal(existsSync(h.signalPath), false);
    assert.deepEqual(readFileSync(`${h.path}.objectives.jsonl`), source);
    assert.equal(existsSync(`${h.path}.writer.lock`), false);
    assert.equal(existsSync(`${h.path}.objectives.jsonl.writer.lock`), false);
  } finally {await h.close();}
});

test('inbox startup failure releases source locks; graceful close releases the inbox writer', async () => {
  const h = await fixture({inbox: false});
  try {
    await h.worker().close();
    const held = createGatewayEvolutionSignalIntake({log_path: h.signalPath});
    try {await assert.rejects(h.open(true).then(async worker => {await worker.close();}), /evolution.*startup-failed/u);}
    finally {held.close();}
    assert.equal(existsSync(`${h.path}.writer.lock`), false);
    assert.equal(existsSync(`${h.path}.objectives.jsonl.writer.lock`), false);
    const worker = await h.open(true); await worker.close();
    assert.equal(existsSync(`${h.signalPath}.writer.lock`), false);
  } finally {await h.close();}
});

test('Host opt-in parsing/preflight preserves disabled defaults and rejects unsafe or conflicting paths', async () => {
  const home = mkdtempSync(join(tmpdir(), 'are-dsh-inbox-options-'));
  try {
    const args = ['--home', home, '--workspace', home];
    const defaults = parseDshWebHostArgs(args);
    assert.equal(defaults.learning_mode, 'off'); assert.equal(defaults.evolution_signal_log, null);
    const path = join(home, 'signals.jsonl');
    const selected = parseDshWebHostArgs([...args, '--learning-mode', 'observe', '--evolution-signal-log', path]);
    assert.equal(preflightDshWebHost(selected).evolutionSignalLog, path);
    assert.throws(() => preflightDshWebHost({...defaults, evolution_signal_log: path}), /evolution-observe-required/u);
    for (const invalid of ['relative.jsonl', join(home, '..', 'outside.jsonl'), join(home, 'are-web-gateway.jsonl'),
      join(home, 'are-web-gateway.jsonl.objectives.jsonl'), join(home, 'signals.jsonl.writer.lock')]) {
      assert.throws(() => preflightDshWebHost({...selected, evolution_signal_log: invalid}), /evolution-signal-log-invalid/u);
      await assert.rejects(createDshWebGatewayJournalWorker({path: join(home, 'are-web-gateway.jsonl'),
        store_id: 'unsafe-path', learning_configuration: configuration, evolution_signal_log: invalid}), /evolution-signal-log-invalid/u);
    }
    symlinkSync(join(home, 'absent.jsonl'), path);
    assert.throws(() => preflightDshWebHost(selected), /evolution-signal-log-invalid/u);
    await assert.rejects(createDshWebGatewayJournalWorker({path: join(home, 'gateway.jsonl'), store_id: 'unsafe',
      learning_configuration: {enabled: false}, evolution_signal_log: join(home, 'other.jsonl')}), /evolution-observe-required/u);
    assert.equal(existsSync(join(home, 'gateway.jsonl')), false);
    assert.throws(() => parseDshWebHostArgs([...args, '--evolution-signal-log', path,
      '--evolution-signal-log', path]), /arguments-invalid/u);
    await assert.rejects(createDshWebGatewayJournalWorker({path: join(home, 'gateway.jsonl'), store_id: 'off',
      learning_configuration: {...configuration, policy: {mode: 'off'}}, evolution_signal_log: join(home, 'off.jsonl')}), /evolution-observe-required/u);
  } finally {rmSync(home, {recursive: true, force: true});}
});

test('disabled learning without an inbox preserves the ordinary installation default', async () => {
  const h = await fixture({inbox: false, learning: {enabled: false}});
  try {
    assert.equal(h.worker().ingestLearningFeedback({...h.input, event: h.put('v1')}).disposition, 'disabled');
    assert.equal(h.worker().readLearningEvolutionFeedback(h.input).status, 'disabled');
    assert.equal(h.worker().readLearningFeedback(h.input).status, 'disabled');
    assert.equal(existsSync(h.signalPath), false);
    await h.reopen();
    assert.equal(existsSync(h.signalPath), false);
  } finally {await h.close();}
});

test('the private writer revalidates its argv path before opening source or inbox files', async () => {
  const home = mkdtempSync(join(tmpdir(), 'are-dsh-inbox-process-path-'));
  const path = join(home, 'gateway.jsonl');
  const child = fork(fileURLToPath(new URL('../src/web-are-gateway-process.mjs', import.meta.url)),
    ['--are-dsh-web-gateway-process', path, 'unsafe-process', 'null', 'null', JSON.stringify(configuration), JSON.stringify(path)],
    {execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc']});
  try {
    const result = await new Promise((resolve, reject) => {
      let message;
      const timer = setTimeout(() => {child.kill('SIGTERM'); reject(new Error('disposable argv refusal timed out'));}, 10_000);
      child.on('message', value => {message = value;});
      child.once('error', error => {clearTimeout(timer); reject(error);});
      child.once('exit', code => {clearTimeout(timer); resolve({message, code});});
    });
    assert.equal(result.code, 1);
    assert.equal(result.message.kind, 'startup-failed');
    assert.equal(result.message.reason, 'dsh-web.evolution-signal-log-invalid');
    assert.equal(existsSync(path), false); assert.equal(existsSync(`${path}.objectives.jsonl`), false);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    rmSync(home, {recursive: true, force: true});
  }
});

test('abrupt private writer loss recovers source and inbox without another candidate or model call', async () => {
  const h = await fixture();
  try {
    h.worker().ingestLearningFeedback({...h.input, event: h.put('v1')});
    const bytes = readFileSync(h.signalPath);
    process.kill(h.worker().gateway_process_id, 'SIGKILL');
    let timer;
    try {assert.match(await Promise.race([h.fatal, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('disposable writer loss not observed')), 10_000);
    })]), /gateway-process-exited/u);} finally {clearTimeout(timer);}
    assert.throws(() => h.worker().readLearningEvolutionFeedback(h.input), /gateway-process-exited/u);
    await h.reopen();
    assert.deepEqual(readFileSync(h.signalPath), bytes);
    assert.equal(h.worker().readLearningEvolutionFeedback(h.input).projected_count, 1);
    assert.equal(h.worker().readLearningFeedback(h.input).pending_feedback_count, 1);
  } finally {await h.close();}
});
