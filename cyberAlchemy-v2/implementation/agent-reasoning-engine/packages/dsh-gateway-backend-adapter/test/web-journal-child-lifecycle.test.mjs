import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import * as path from 'node:path';
import * as url from 'node:url';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';
import {MessageChannel, receiveMessageOnPort} from 'node:worker_threads';
import test from 'node:test';
import {createDshJournalChildLifecycle, validDshJournalChildCleanup,
  lostDshJournalChildCleanup} from '../src/web-journal-child-lifecycle.mjs';

// No Worker/fork/backend/native/provider/model launch: evaluate the exact
// existing owning module against fake child, Worker and private descriptors.
const W = 'are.dsh-web-gateway-journal-worker/v2', P = 'are.dsh-web-gateway-process/v1';
const tick = async () => {for (let i = 0; i < 24; i++) await Promise.resolve();};
class Child extends EventEmitter {
  constructor() {super();this.pid = 1234;this.exitCode = null;this.signalCode = null;this.connected = true;this.sent = [];this.signals = [];}
  send(message, callback) {this.sent.push(message);this.onSend?.(message, callback);callback?.();}
  kill(signal) {this.signals.push(signal);if (this.onKill) this.onKill(signal);else this.exit(null, signal);return true;}
  exit(code, signal = null) {this.exitCode = code;this.signalCode = signal;this.connected = false;this.emit('exit', code, signal);}
}
const childOwner = child => createDshJournalChildLifecycle(child, {gracefulTimeoutMs: 8, terminateTimeoutMs: 4, killTimeoutMs: 4});
const confirmed = (checkpoint = 'completed', exit_code = 0) => ({schema_version: 'are.dsh-journal-child-cleanup/v1',
  checkpoint, child_exit_observed: true, spawn_failed: false, exit_code, exit_signal: null,
  stop_status: 'confirmed', reason: 'none', authority_effect: 'none'});

test('checkpoint success does not resolve cleanup until captured child actually exits', async () => {
  const child = new Child(), owner = childOwner(child);let settled = false;
  const closing = owner.close(() => owner.acknowledgeClose(true)).then(value => {settled = true;return value;});
  await tick();assert.equal(settled, false);assert.equal(owner.inspect().checkpoint, 'completed');
  child.exit(0);const result = await closing;
  assert.equal(result.child_exit_observed, true);assert.equal(result.reason, 'none');assert.deepEqual(child.signals, []);
});
test('missing close response with actual exit is checkpoint uncertainty, not clean close', async () => {
  const child = new Child(), owner = childOwner(child);
  const result = await owner.close(() => child.exit(0));
  assert.equal(result.child_exit_observed, true);assert.equal(result.checkpoint, 'unconfirmed');
  assert.equal(result.reason, 'dsh-web.gateway-process-close-timeout');
});
test('failed checkpoint attempts TERM and preserves failure even after exit0', async () => {
  const child = new Child(), owner = childOwner(child);
  const result = await owner.close(() => owner.acknowledgeClose(false));
  assert.deepEqual(child.signals, ['SIGTERM']);assert.equal(result.checkpoint, 'failed');
  assert.equal(result.reason, 'dsh-web.gateway-process-close-failed');
});
test('close-send throw is content-free failure followed by owned cleanup', async () => {
  const child = new Child(), owner = childOwner(child);
  const result = await owner.close(() => {throw Error('private token prompt path');});
  assert.equal(result.reason, 'dsh-web.gateway-process-close-failed');
  assert.doesNotMatch(JSON.stringify(result), /private|token|prompt|path/);
});
test('noncooperative child escalates TERM then KILL and retains unconfirmed exit', async () => {
  const child = new Child(), owner = childOwner(child);child.onKill = () => {};
  const close = owner.close();assert.equal(owner.close(), close);
  const result = await close;assert.deepEqual(child.signals, ['SIGTERM', 'SIGKILL']);
  assert.equal(result.stop_status, 'unconfirmed');assert.equal(result.child_exit_observed, false);
  assert.equal(result.reason, 'dsh-web.gateway-child-stop-unconfirmed');
  child.exit(0);assert.equal(owner.inspect().child_exit_observed, true);
  assert.equal((await close).child_exit_observed, false, 'Later exit does not rewrite the completed attempt.');
});
test('error after spawn is not child exit and KILL still requires an exit witness', async () => {
  const child = new Child(), owner = childOwner(child);child.onKill = signal => {
    child.emit('error', Error('private socket'));if (signal === 'SIGKILL') child.exit(null, signal);
  };
  const result = await owner.close();
  assert.deepEqual(child.signals, ['SIGTERM', 'SIGKILL']);assert.equal(result.child_exit_observed, true);
  assert.equal(result.exit_signal, 'SIGKILL');assert.equal(result.checkpoint, 'not-requested');
});
test('failed spawn is observed separately without signals or fabricated process exit', async () => {
  const child = new Child();child.pid = undefined;const owner = childOwner(child);
  child.emit('error', Error('spawn failed'));const result = await owner.close();
  assert.equal(result.spawn_failed, true);assert.equal(result.child_exit_observed, false);
  assert.equal(result.stop_status, 'confirmed');assert.deepEqual(child.signals, []);
});
test('abort interrupts graceful waiting but never supplies a checkpoint receipt', async () => {
  const child = new Child(), owner = childOwner(child);const closing = owner.close(() => {});
  await tick();owner.abort();const result = await closing;
  assert.equal(result.checkpoint, 'unconfirmed');assert.equal(result.child_exit_observed, true);
});
test('successful checkpoint with failed exit remains failure', async () => {
  const child = new Child(), owner = childOwner(child);
  const result = await owner.close(() => {owner.acknowledgeClose(true);child.exit(1);});
  assert.equal(result.checkpoint, 'completed');assert.equal(result.reason, 'dsh-web.gateway-process-exit-not-clean');
});
test('closed fact validator rejects unknown fields, accessors and fabricated exit consistency', () => {
  assert.equal(validDshJournalChildCleanup(confirmed()), true);
  assert.equal(validDshJournalChildCleanup(lostDshJournalChildCleanup()), true);
  for (const row of [{...confirmed(), private_path: 'secret'}, {...confirmed(), child_exit_observed: false},
    {...confirmed(), spawn_failed: true}, {...confirmed(), stop_status: 'unconfirmed'},
    {...confirmed(), authority_effect: 'kill'}, {...confirmed(), reason: 'private payload'}])
    assert.equal(validDshJournalChildCleanup(row), false);
  let getters = 0;const row = {...confirmed()};
  Object.defineProperty(row, 'checkpoint', {enumerable: true, get() {getters++;return 'completed';}});
  assert.equal(validDshJournalChildCleanup(row), false);assert.equal(getters, 0);
});
test('invalid child deadline refuses without invoking a child', () => {
  for (const n of [0, -1, 120001, NaN, 1.5])
    assert.throws(() => createDshJournalChildLifecycle(new Child(), {gracefulTimeoutMs: n}), /lifecycle-invalid/);
});

async function evaluate({main, child, parent, FakeWorker, timerScale = false}) {
  const context = createContext({URL, Buffer, SharedArrayBuffer, Int32Array, Atomics,
    setTimeout: timerScale ? (fn, ms) => setTimeout(fn, Math.min(ms, 30)) : setTimeout,
    clearTimeout, process: {env: {}}, console});
  const module = new SourceTextModule(readFileSync(new URL('../src/web-gateway-journal-worker.mjs', import.meta.url), 'utf8'), {
    context, initializeImportMeta(meta) {meta.url = new URL('../src/web-gateway-journal-worker.mjs', import.meta.url).href;}
  });
  const sources = {
    'node:child_process': {fork: () => child},
    'node:worker_threads': {MessageChannel, receiveMessageOnPort, Worker: FakeWorker,
      isMainThread: main, parentPort: parent, workerData: {schema_version: W, timeout_ms: 8, provider_selection: null}},
    'node:url': {fileURLToPath: url.fileURLToPath},
    'node:fs': {lstatSync: () => {throw Error('Unexpected FS access');}, realpathSync: () => {throw Error('Unexpected FS access');}},
    'node:path': {basename: path.basename, dirname: path.dirname, isAbsolute: path.isAbsolute, resolve: path.resolve},
    './web-model-context-batch.mjs': {validModelContextSizeDiagnostic: () => false},
    './web-provider-selection.mjs': {loadDshOwnedProviderSelection: () => {throw Error('Unexpected provider selection');},
      loadDshOwnedSemanticSelection: () => {throw Error('Unexpected semantic selection');}, validDshProviderCredentials: () => true},
    './web-journal-child-lifecycle.mjs': {createDshJournalChildLifecycle: c => childOwner(c),
      validDshJournalChildCleanup, lostDshJournalChildCleanup}
  };
  await module.link(specifier => {
    assert.ok(sources[specifier], specifier);const values = sources[specifier], names = Object.keys(values);
    return new SyntheticModule(names, function() {for (const name of names) this.setExport(name, values[name]);}, {context});
  });
  await module.evaluate();return module.namespace;
}
async function workerFixture(options = {}) {
  const child = new Child(), parent = new EventEmitter(), messages = [];
  child.onKill = options.onKill ?? (signal => child.exit(null, signal));
  child.onSend = options.onSend;
  parent.postMessage = value => {messages.push(value);parent.emit('sent', value);};
  await evaluate({main: false, child, parent});
  const waitCleanup = () => {
    const previous = messages.find(m => m.kind === 'cleanup');if (previous) return Promise.resolve(previous.facts);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Fake cleanup missing')), 1000);
      const listener = value => {if (value.kind === 'cleanup') {clearTimeout(timer);parent.off('sent', listener);resolve(value.facts);}};
      parent.on('sent', listener);
    });
  };
  return {child, parent, messages, waitCleanup,
    ready() {child.emit('message', {schema_version: P, kind: 'ready', process_id: child.pid});},
    close() {parent.emit('message', {schema_version: W, kind: 'close', args: []});},
    reply(ok = true) {const sent = child.sent.at(-1);child.emit('message', {schema_version: P, kind: 'response', id: sent.id, ok, value: null});}};
}
test('actual Worker owner requires close ACK and exit, never posts closed from reply alone', async () => {
  const f = await workerFixture();f.ready();f.close();await tick();f.reply();await tick();
  assert.equal(f.messages.some(m => m.kind === 'cleanup'), false);
  f.child.exit(0);const facts = await f.waitCleanup();
  assert.equal(facts.checkpoint, 'completed');assert.equal(facts.child_exit_observed, true);
  assert.equal(f.messages.some(m => m.kind === 'closed'), false);assert.deepEqual(f.child.signals, []);
});
test('actual Worker abort before readiness keeps ownership through child cleanup', async () => {
  const f = await workerFixture();f.parent.emit('message', {schema_version: W, kind: 'abort'});
  const facts = await f.waitCleanup();assert.equal(facts.child_exit_observed, true);
  assert.equal(facts.checkpoint, 'not-requested');assert.deepEqual(f.child.signals, ['SIGTERM']);
});
test('actual Worker IPC failure preserves failure and bounded KILL exit facts', async () => {
  const f = await workerFixture({onKill(signal) {if (signal === 'SIGKILL') this.exit(null, signal);}});
  f.ready();f.child.emit('message', {schema_version: 'bad'});
  const facts = await f.waitCleanup();
  assert.equal(f.messages.find(m => m.kind === 'fatal').reason, 'dsh-web.gateway-process-protocol-invalid');
  assert.deepEqual(f.child.signals, ['SIGTERM', 'SIGKILL']);assert.equal(facts.exit_signal, 'SIGKILL');
});
test('actual Worker close-send failure still reports actual child cleanup', async () => {
  const f = await workerFixture({onSend() {throw Error('private token');}});
  f.ready();f.close();const facts = await f.waitCleanup();
  assert.equal(facts.checkpoint, 'failed');assert.equal(facts.child_exit_observed, true);
  assert.doesNotMatch(JSON.stringify(f.messages), /private token/);
});
test('actual Worker retains unconfirmed ownership instead of inventing child death', async () => {
  const f = await workerFixture({onKill() {}});f.ready();f.close();
  const facts = await f.waitCleanup();
  assert.equal(facts.stop_status, 'unconfirmed');assert.equal(facts.child_exit_observed, false);
  f.child.exit(0);assert.equal(facts.child_exit_observed, false);assert.equal(f.messages.filter(m => m.kind === 'cleanup').length, 1);
});
test('actual Worker parent port loss requests child cleanup without a reply claim', async () => {
  const f = await workerFixture();f.parent.emit('close');const facts = await f.waitCleanup();
  assert.equal(facts.child_exit_observed, true);assert.equal(facts.checkpoint, 'not-requested');
});

async function hostFixture(options = {}) {
  let worker;
  class FakeWorker extends EventEmitter {
    constructor(_url, input) {super();worker = this;this.input = input;this.messages = [];this.terminated = 0;
      queueMicrotask(() => options.onBoot ? options.onBoot(this) : this.emit('message', {schema_version: W, kind: 'ready', gateway_process_id: 1234}));}
    postMessage(message) {this.messages.push(message);
      if (options.onPost) return options.onPost(this, message);
      if (['close', 'abort'].includes(message.kind)) queueMicrotask(() => this.emit('message',
        {schema_version: W, kind: 'cleanup', facts: confirmed(message.kind === 'close' ? 'completed' : 'not-requested')}));
    }
    terminate() {this.terminated++;queueMicrotask(() => this.emit('exit', 0));return Promise.resolve(0);}
  }
  const ns = await evaluate({main: true, FakeWorker, timerScale: true});
  const promise = ns.createDshWebGatewayJournalWorker({path: '/fake/private/journal.jsonl', store_id: 'fixture', timeout_ms: 25,
    on_fatal: options.onFatal ?? (() => {})});
  return {promise, get worker() {return worker;}};
}
test('actual Host waits for cleanup facts before terminating Worker, then confirms Worker exit', async () => {
  const f = await hostFixture({onPost() {}}), host = await f.promise;
  const closing = host.close();await tick();assert.equal(f.worker.terminated, 0);
  f.worker.emit('message', {schema_version: W, kind: 'cleanup', facts: confirmed()});await closing;
  assert.equal(f.worker.terminated, 1);assert.equal(host.inspectLifecycle().worker_exit_observed, true);
  assert.equal(host.inspectLifecycle().cleanup.checkpoint, 'completed');
  await host.close();assert.equal(f.worker.terminated, 1);
});
test('actual Host refuses unconfirmed child cleanup and retains live Worker', async () => {
  const f = await hostFixture({onPost(worker) {queueMicrotask(() => worker.emit('message', {schema_version: W,
    kind: 'cleanup', facts: lostDshJournalChildCleanup()}));}}), host = await f.promise;
  await assert.rejects(host.close(), /lost-child-ownership/);assert.equal(f.worker.terminated, 0);
  assert.equal(host.inspectLifecycle().worker_exit_observed, false);
  await assert.rejects(host.prepare({}), /worker-closed/);
});
test('actual Host Worker loss is child-exit uncertainty, not a checkpoint or clean exit', async () => {
  const f = await hostFixture(), host = await f.promise;f.worker.emit('exit', 1);
  await assert.rejects(host.close(), /lost-child-ownership/);
  assert.equal(host.inspectLifecycle().cleanup.child_exit_observed, false);assert.equal(f.worker.terminated, 0);
});
test('actual Host startup error survives cleanup uncertainty with separate cleanup facts', async () => {
  const f = await hostFixture({onBoot(worker) {worker.emit('message', {schema_version: W, kind: 'startup-failed', reason: 'original-boot-failed'});},
    onPost(worker) {queueMicrotask(() => worker.emit('message', {schema_version: W, kind: 'cleanup', facts: lostDshJournalChildCleanup()}));}});
  await assert.rejects(f.promise, error => {
    assert.equal(error.message, 'original-boot-failed');assert.match(error.cleanup_error.message, /lost-child-ownership/);
    assert.equal(error.cleanup_facts.child_exit_observed, false);return true;
  });assert.equal(f.worker.terminated, 0);
});
test('actual Host startup timeout asks fork owner to abort before terminating it', async () => {
  const f = await hostFixture({onBoot() {}});
  await assert.rejects(f.promise, /start-timeout/);
  assert.equal(f.worker.messages[0].kind, 'abort');assert.equal(f.worker.terminated, 1);
});
test('actual Host observer throwing does not interrupt failed-start cleanup', async () => {
  const f = await hostFixture({onBoot(worker) {worker.emit('message', {schema_version: W, kind: 'startup-failed', reason: 'fixed-start-failure'});},
    onFatal() {throw Error('observer private failure');}});
  await assert.rejects(f.promise, /fixed-start-failure/);assert.equal(f.worker.terminated, 1);
});
test('actual Host missing cleanup response times out but does not terminate captured fork owner', async () => {
  const f = await hostFixture({onPost() {}}), host = await f.promise;
  await assert.rejects(host.close(), /worker-cleanup-timeout/);
  assert.deepEqual(f.worker.messages.map(m => m.kind), ['close', 'abort']);assert.equal(f.worker.terminated, 0);
});
test('actual Host rejects successful checkpoint followed by failed child exit', async () => {
  const f = await hostFixture({onPost(worker) {queueMicrotask(() => worker.emit('message', {schema_version: W,
    kind: 'cleanup', facts: {...confirmed('completed', 1), reason: 'dsh-web.gateway-process-exit-not-clean'}}));}}), host = await f.promise;
  await assert.rejects(host.close(), /exit-not-clean/);assert.equal(f.worker.terminated, 1);
});
test('actual Host rejects invalid cleanup metadata without evaluating getters', async () => {
  const f = await hostFixture({onPost() {}}), host = await f.promise;let reads = 0;
  const closing = host.close();const facts = confirmed();
  Object.defineProperty(facts, 'checkpoint', {enumerable: true, get() {reads++;return 'completed';}});
  f.worker.emit('message', {schema_version: W, kind: 'cleanup', facts});
  f.worker.emit('message', {schema_version: W, kind: 'cleanup', facts: lostDshJournalChildCleanup()});
  await assert.rejects(closing, /lost-child-ownership/);assert.equal(reads, 0);assert.equal(f.worker.terminated, 0);
});

test('actual Worker late child exit publishes a separate witness without rewriting its failed attempt', async () => {
  const f = await workerFixture({onKill() {}});f.ready();f.close();
  const attempt = await f.waitCleanup();assert.equal(attempt.child_exit_observed, false);
  f.child.exit(0);await tick();
  const late = f.messages.find(m => m.kind === 'child-exit-observed');
  assert.equal(late.facts.child_exit_observed, true);assert.equal(attempt.child_exit_observed, false);
  assert.equal(f.messages.filter(m => m.kind === 'cleanup').length, 1);
});
test('actual Host later witnessed child exit permits Worker disposal but preserves the failed close attempt', async () => {
  const f = await hostFixture({onPost(worker) {queueMicrotask(() => worker.emit('message', {schema_version: W,
    kind: 'cleanup', facts: lostDshJournalChildCleanup()}));}}), host = await f.promise;
  await assert.rejects(host.close(), /lost-child-ownership/);
  f.worker.emit('message', {schema_version: W, kind: 'child-exit-observed', facts: confirmed('unconfirmed')});
  await tick();assert.equal(f.worker.terminated, 1);
  assert.equal(host.inspectLifecycle().late_child_exit.child_exit_observed, true);
  assert.equal(host.inspectLifecycle().cleanup.child_exit_observed, false);
  await assert.rejects(host.close(), /lost-child-ownership/);
});
test('actual Worker lost parent message delivery cannot skip cleanup of pending preparation', async () => {
  const f = await workerFixture();f.ready();
  f.parent.emit('message', {schema_version: W, kind: 'prepare', id: 1, args: [{}]});
  f.parent.postMessage = () => {throw Error('private parent lost');};
  f.child.emit('message', {schema_version: 'invalid'});await tick();
  assert.deepEqual(f.child.signals, ['SIGTERM']);assert.equal(f.child.signalCode, 'SIGTERM');
});
test('actual Host failed close delivery still sends abort and joins child cleanup', async () => {
  const f = await hostFixture({onPost(worker, message) {
    if (message.kind === 'close') throw Error('private delivery failure');
    queueMicrotask(() => worker.emit('message', {schema_version: W, kind: 'cleanup', facts: confirmed('not-requested')}));
  }}), host = await f.promise;
  await assert.rejects(host.close(), /process-close-failed/);
  await assert.rejects(host.close(), /process-close-failed/);
  assert.deepEqual(f.worker.messages.map(m => m.kind), ['close', 'abort']);assert.equal(f.worker.terminated, 1);
});
test('actual Host Worker terminate return alone is not a Worker exit witness', async () => {
  const f = await hostFixture(), host = await f.promise;f.worker.terminate = () => Promise.resolve(0);
  await assert.rejects(host.close(), /worker-stop-unconfirmed/);
  assert.equal(host.inspectLifecycle().cleanup.child_exit_observed, true);
  assert.equal(host.inspectLifecycle().worker_exit_observed, false);
});
test('actual Worker abort settles pending preparation without claiming its work completed', async () => {
  const f = await workerFixture();f.ready();
  f.parent.emit('message', {schema_version: W, kind: 'prepare', id: 1, args: [{}]});
  f.parent.emit('message', {schema_version: W, kind: 'abort'});
  const response = f.messages.find(m => m.kind === 'prepared');
  assert.equal(response.ok, false);assert.equal(response.reason, 'dsh-web.gateway-worker-aborted');
  assert.equal((await f.waitCleanup()).checkpoint, 'not-requested');
});
test('actual Host cleanup settles pending preparation and retains the cleanup facts', async () => {
  const f = await hostFixture({onPost(worker, message) {
    if (message.kind === 'close') queueMicrotask(() => worker.emit('message', {schema_version: W, kind: 'cleanup', facts: confirmed()}));
  }}), host = await f.promise;
  const preparation = host.prepare({});const rejected = assert.rejects(preparation, /worker-closed/);
  await host.close();await rejected;assert.equal(host.inspectLifecycle().cleanup.checkpoint, 'completed');
});
test('actual Host late cleanup after observation timeout can dispose Worker without erasing the timeout', async () => {
  const f = await hostFixture({onPost(worker, message) {
    if (message.kind === 'abort') queueMicrotask(() => worker.emit('message', {schema_version: W, kind: 'cleanup', facts: confirmed('not-requested')}));
  }}), host = await f.promise;
  await assert.rejects(host.close(), /worker-cleanup-timeout/);await tick();
  assert.equal(host.inspectLifecycle().cleanup_deadline_exceeded, true);
  assert.equal(host.inspectLifecycle().cleanup.child_exit_observed, true);
  assert.equal(host.inspectLifecycle().worker_exit_observed, true);
  await assert.rejects(host.close(), /worker-cleanup-timeout/);
});
test('actual Host preparation send failure is named, settles pending work and still joins cleanup', async () => {
  const f = await hostFixture({onPost(worker, message) {
    if (message.kind === 'prepare') throw Error('private prompt token path');
    queueMicrotask(() => worker.emit('message', {schema_version: W, kind: 'cleanup', facts: confirmed('not-requested')}));
  }}), host = await f.promise;
  await assert.rejects(host.prepare({}), error => {assert.equal(error.message, 'dsh-web.gateway-worker-send-failed');return true;});
  await host.close();assert.equal(f.worker.terminated, 1);
});
test('actual Host synchronous send failure closes local ports and retains named cleanup ownership', async () => {
  const f = await hostFixture({onPost(worker, message) {
    if (message.kind === 'call') throw Error('private prompt token path');
    queueMicrotask(() => worker.emit('message', {schema_version: W, kind: 'cleanup', facts: confirmed('not-requested')}));
  }}), host = await f.promise;
  assert.throws(() => host.inspect(), /gateway-worker-send-failed/);
  await host.close();assert.equal(f.worker.terminated, 1);
});
test('actual Worker abort notifies blocked journal caller with failure, not a successful checkpoint', async () => {
  const f = await workerFixture();f.ready();const signal = new SharedArrayBuffer(4), replies = [];
  f.parent.emit('message', {schema_version: W, kind: 'call', method: 'inspect', args: [],
    port: {postMessage(value) {replies.push(value);}}, signal});
  f.parent.emit('message', {schema_version: W, kind: 'abort'});
  assert.equal(Atomics.load(new Int32Array(signal), 0), 1);assert.equal(replies[0].ok, false);
  assert.equal(replies[0].reason, 'dsh-web.gateway-worker-aborted');await f.waitCleanup();
});
test('pre-aborted child owner never starts a new graceful journal close', async () => {
  const child = new Child(), owner = childOwner(child);let sent = 0;owner.abort();
  const result = await owner.close(() => {sent++;});
  assert.equal(sent, 0);assert.equal(result.checkpoint, 'not-requested');assert.equal(result.child_exit_observed, true);
});
test('synchronous close send failure cannot re-enter cleanup and publish duplicate attempts', async () => {
  const f = await workerFixture({onSend() {throw Error('private send failure');}});f.ready();f.close();
  await f.waitCleanup();await tick();
  assert.equal(f.messages.filter(m => m.kind === 'cleanup').length, 1);assert.deepEqual(f.child.signals, ['SIGTERM']);
});
test('Worker abort before scheduled close delivery prevents that new delivery', async () => {
  const f = await workerFixture();f.ready();f.close();f.parent.emit('message', {schema_version: W, kind: 'abort'});
  const facts = await f.waitCleanup();
  assert.equal(f.child.sent.length, 0);assert.equal(facts.checkpoint, 'not-requested');
  assert.equal(f.messages.filter(m => m.kind === 'cleanup').length, 1);
});
