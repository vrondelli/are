import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {EventEmitter, once} from 'node:events';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createManagedChildShutdown} from '../src/managed-companion-lifecycle.mjs';

function fixture({send = 'success', term = 'exit', kill = 'exit', pid = 123, alreadyExited = false} = {}) {
  const child = Object.assign(new EventEmitter(), {pid, connected: true,
    exitCode: alreadyExited ? 0 : null, signalCode: null});
  const signals = [], messages = [];
  const exit = () => {child.exitCode = 0;child.emit('exit', 0, null);};
  child.send = (message, callback) => {
    messages.push(message);
    if (send === 'throw') throw Error('private IPC payload');
    if (send === 'failed') callback(Error('private IPC payload'));
    else if (send !== 'never') callback(null);
    if (send === 'exit') exit();
  };
  child.kill = signal => {
    signals.push(signal);
    const action = signal === 'SIGTERM' ? term : kill;
    if (action === 'throw') throw Error('private OS payload');
    if (action === 'exit') exit();
    return action !== 'ignore';
  };
  const owner = createManagedChildShutdown(child, {shutdownMessage: 'are.fixture-stop/v1',
    gracefulTimeoutMs: 5, terminateTimeoutMs: 5, killTimeoutMs: 5});
  return {child, owner, signals, messages, exit};
}

test('invalid shutdown budgets/protocol refuse before capturing a child', () => {
  const child = new EventEmitter();child.kill = () => true;
  for (const options of [{killTimeoutMs: 0}, {gracefulTimeoutMs: Infinity}, {terminateTimeoutMs: -1},
    {shutdownMessage: {}}, {shutdownMessage: 'x'.repeat(257)}]) {
    assert.throws(() => createManagedChildShutdown(child, options), /child-shutdown-invalid/);
    assert.deepEqual(child.eventNames(), []);
  }
});
test('already exited child needs neither shutdown message nor another signal', async () => {
  const f = fixture({alreadyExited: true});await f.owner.close();
  assert.deepEqual(f.messages, []);assert.deepEqual(f.signals, []);assert.equal(f.owner.inspect().exit_observed, true);
});
test('successful graceful exit clears ownership listeners and is idempotent', async () => {
  const f = fixture({send: 'exit'});const closed = f.owner.close();
  assert.equal(f.owner.close(), closed);await closed;
  assert.deepEqual(f.messages, [{schema_version: 'are.fixture-stop/v1'}]);assert.deepEqual(f.signals, []);
  assert.equal(f.owner.inspect().exit_observed, true);assert.deepEqual(f.child.eventNames(), []);
});
for (const send of ['success', 'never', 'failed', 'throw']) test(`IPC ${send} without exit retains forced-stop fallback`, async () => {
  const f = fixture({send});await f.owner.close();
  assert.deepEqual(f.signals, ['SIGTERM']);assert.equal(f.owner.inspect().exit_observed, true);
  assert.deepEqual(f.child.eventNames(), []);
});
test('unconnected child skips IPC and uses captured signal shutdown', async () => {
  const f = fixture();f.child.connected = false;await f.owner.close();
  assert.deepEqual(f.messages, []);assert.deepEqual(f.signals, ['SIGTERM']);
});
test('ignored TERM escalates to confirmed KILL instead of unlimited exit wait', async () => {
  const f = fixture({send: 'failed', term: 'ignore'});await f.owner.close();
  assert.deepEqual(f.signals, ['SIGTERM', 'SIGKILL']);assert.equal(f.owner.inspect().exit_observed, true);
});
test('signal exception does not silently report cleanup success', async () => {
  const f = fixture({send: 'failed', term: 'throw'});await f.owner.close();
  assert.deepEqual(f.signals, ['SIGTERM', 'SIGKILL']);assert.deepEqual(f.child.eventNames(), []);
});
for (const kill of ['ignore', 'throw']) test(`unconfirmed KILL (${kill}) is bounded failure with retained live-child ownership`, async () => {
  const f = fixture({send: 'never', term: 'ignore', kill});
  const closed = f.owner.close();await assert.rejects(closed, /^Error: managed-session.child-stop-unconfirmed$/);
  assert.equal(f.owner.close(), closed);assert.equal(f.owner.inspect().exit_observed, false);
  // A post-spawn error is not an exit and must not become an unhandled error.
  f.child.emit('error', Error('private asynchronous OS payload'));
  assert.equal(f.owner.inspect().exit_observed, false);assert.equal(f.child.listenerCount('exit'), 1);
  f.exit();assert.deepEqual(f.child.eventNames(), []);assert.equal(f.owner.inspect().exit_observed, true);
});
test('failed spawn resolves cleanup without fabricating an exit witness', async () => {
  const f = fixture({pid: null});f.child.emit('error', Error('private spawn payload'));
  await f.owner.close();assert.deepEqual(f.signals, []);
  assert.deepEqual(f.owner.inspect(), {exit_observed: false, spawn_failed: true});assert.deepEqual(f.child.eventNames(), []);
});
test('stop requested before delayed spawn retains signal intent for the appearing child', async () => {
  const f = fixture({pid: null, send: 'failed', term: 'ignore'});
  const closing = f.owner.close();f.child.kill = signal => {f.signals.push(signal);f.exit();return true;};
  f.child.emit('spawn');await closing;assert.equal(f.owner.inspect().exit_observed, true);
  assert.ok(f.signals.length >= 1);assert.deepEqual(f.child.eventNames(), []);
});
test('real disposable Node IPC shutdown exits promptly despite a long graceful budget', {timeout: 10000}, async () => {
  const child = spawn(process.execPath, ['--eval',
    "process.on('message',m=>{if(m.schema_version==='are.fixture-stop/v1')process.exit(0)});process.send({ready:true});"],
  {stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true});
  const owner = createManagedChildShutdown(child, {shutdownMessage: 'are.fixture-stop/v1', gracefulTimeoutMs: 60_000});
  try {await once(child, 'message');await owner.close();assert.equal(owner.inspect().exit_observed, true);}
  finally {if (child.exitCode === null && child.signalCode === null) {const exit = once(child, 'exit');child.kill('SIGKILL');await exit;}}
});
test('production launcher captures shutdown immediately and removes the old unbounded cleanup', () => {
  const source = readFileSync(new URL('../bin/are-managed-session.mjs', import.meta.url), 'utf8');
  assert.match(source, /const shutdown = createManagedChildShutdown\(child, \{shutdownMessage\}\)/);
  assert.match(source, /await process\?\.shutdown\.close\(\)/);
  const oldStop = source.slice(source.indexOf('async function stop('), source.indexOf('function watchExit('));
  assert.doesNotMatch(oldStop, /await exited|setTimeout|catch \{ return; \}/);
  assert.match(source, /state\.interruption = error/);assert.match(source, /state\.cleanupCompleted = true/);
  assert.match(source, /cleanup_reason:[^\n]+managed-session\.cleanup-unconfirmed/);
  const delivery = readFileSync(new URL('../../../apps/desktop-companion/test/dsh-graph-delivery.test.mjs', import.meta.url), 'utf8');
  assert.match(delivery, /\['are\.dsh-web-host-start-failure\/v1', 'are\.dsh-web-host-start-interrupted\/v1'\]\.includes\(record\.schema_version\)/);
  assert.match(delivery, /skip: process\.env\.ARE_DSH_DELIVERY_NATIVE_TESTS !== '1'/);
});

// Open Questions: routine deadlines do not prove OS death, descendant cleanup,
// native/GUI acceptance or bounded shutdown of a non-cooperative native Host.
