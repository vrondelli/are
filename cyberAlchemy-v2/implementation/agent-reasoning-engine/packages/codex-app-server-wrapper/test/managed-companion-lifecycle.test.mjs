import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import test from 'node:test';
import {createManagedHostStopSignal, startManagedCompanion} from '../src/managed-companion-lifecycle.mjs';

function fixture(mode = 'native-orb', behavior = 'normal', options = {}) {
  const child = new EventEmitter(); child.stdout = mode === 'native-orb' ? new PassThrough() : null;
  const kills = []; child.kill = signal => {
    kills.push(signal);
    if (behavior !== 'unkillable' && (behavior !== 'escalate' || signal === 'SIGKILL')) {
      queueMicrotask(() => child.emit('exit', null, signal));
    }
    return true;
  };
  let selection;
  const managed = startManagedCompanion({launch: {command: '/synthetic/not-executed', args: [], mode}, env: {fixture: 'only'},
    readyTimeoutMs: 40, terminateTimeoutMs: 10, killTimeoutMs: 10, ...options,
    spawnChild: (...args) => {selection = args; return child;}});
  return {child, managed, kills, selection};
}

test('direct spawn has no GUI-ready claim and owns early exit', async () => {
  const f = fixture('direct'); f.child.emit('spawn'); await f.managed.ready;
  f.managed.assertReady(); assert.equal(f.selection[2].stdio[1], 'ignore');
  f.child.emit('exit', 0, null); assert.equal(await f.managed.stopped, 'companion');
  assert.throws(() => f.managed.assertReady(), /companion-unavailable/); await f.managed.close();
});
test('orb marker arriving immediately or split across chunks is captured before readiness wait', async () => {
  const f = fixture(); f.child.emit('spawn');
  f.child.stdout.write('ARE_NATIVE_'); f.child.stdout.write('ORB_READY\r\n');
  await f.managed.ready; f.managed.assertReady();
  assert.equal(f.managed.inspect().status, 'orb-ready');
  assert.equal(f.managed.inspect().ready_basis, 'native-orb-marker');
  const first = f.managed.close(); assert.equal(f.managed.close(), first); await first;
  assert.deepEqual(f.kills, ['SIGTERM']); assert.equal(f.child.stdout.listenerCount('data'), 0);
});
test('spawn error without exit rejects ready and resolves lifetime without orphan waiting', async () => {
  const f = fixture(); f.child.emit('error', Error('private native payload'));
  await assert.rejects(f.managed.ready, /companion-spawn-failed/); await f.managed.close();
  assert.equal(await f.managed.stopped, 'companion-spawn-failed'); assert.deepEqual(f.kills, []);
});
test('orb early exit rejects readiness and cannot be asserted ready', async () => {
  const f = fixture(); f.child.emit('spawn'); f.child.emit('exit', 0, null);
  await assert.rejects(f.managed.ready, /exited-before-ready/);
  assert.throws(() => f.managed.assertReady(), /companion-unavailable/); await f.managed.close();
});
test('orb missing marker is bounded and failure does not satisfy ready assertion', async () => {
  const f = fixture(); f.child.emit('spawn');
  await assert.rejects(f.managed.ready, /ready-timeout/);
  assert.equal(f.managed.inspect().status, 'faulted');
  assert.equal(f.managed.inspect().stop_reason, 'ready-timeout');
  assert.throws(() => f.managed.assertReady(), /companion-unavailable/); await f.managed.close();
});
test('orb stdout retains bounded marker data and cleanup still stops child', async () => {
  const f = fixture(); f.child.emit('spawn'); f.child.stdout.write('x'.repeat(4097));
  await assert.rejects(f.managed.ready, /output-limit/); await f.managed.close();
});
test('bounded close escalates SIGTERM and retains stop failure rather than silently succeeding', async () => {
  const f = fixture('direct', 'escalate'); f.child.emit('spawn'); await f.managed.ready; await f.managed.close();
  assert.deepEqual(f.kills, ['SIGTERM', 'SIGKILL']);
  const g = fixture('direct', 'unkillable'); g.child.emit('spawn'); await g.managed.ready;
  await assert.rejects(g.managed.close(), /stop-timeout/); assert.deepEqual(g.kills, ['SIGTERM', 'SIGKILL']);
  assert.equal(g.managed.inspect().stop_reason, 'stop-unconfirmed');
  assert.equal(g.managed.inspect().process_exit_observed, false);
  g.child.emit('exit', null, 'SIGKILL');
});
test('close before spawn retains stop intent when the child subsequently appears', async () => {
  const f = fixture('direct'); const closed = f.managed.close(); f.child.emit('spawn'); await closed;
  await assert.rejects(f.managed.ready, /stopped-before-ready/); assert.ok(f.kills.length >= 1);
});
test('parent disconnect interrupts a wait and leaves no signal/listener leaks after close', async () => {
  const parent = new EventEmitter(); parent.connected = true;
  const lifecycle = createManagedHostStopSignal(parent); parent.emit('disconnect');
  assert.equal(await lifecycle.stopped, 'parent-disconnected');
  await assert.rejects(lifecycle.wait(new Promise(() => {})), /owner-stopped/);
  lifecycle.close(); assert.equal(parent.eventNames().length, 0);
});
test('signal sent before ready is retained, without subscribing an unconnected parent', async () => {
  const parent = new EventEmitter(); const lifecycle = createManagedHostStopSignal(parent);
  assert.equal(parent.listenerCount('disconnect'), 0); parent.emit('SIGTERM');
  assert.equal(await lifecycle.stopped, 'signal'); assert.throws(lifecycle.assertRunning, /owner-stopped/);
  lifecycle.close(); assert.equal(parent.eventNames().length, 0);
});
test('real disposable Node child captures immediate orb marker and reaches confirmed stopped state', async () => {
  const managed = startManagedCompanion({launch: {command: process.execPath, mode: 'native-orb',
    args: ['--eval', "process.stdout.write('ARE_NATIVE_ORB_READY\\n');setInterval(()=>{},1000);"]}, env: {...process.env}});
  try {await managed.ready; managed.assertReady();}
  finally {await managed.close();}
  assert.equal(await managed.stopped, 'companion'); assert.ok(managed.child.signalCode || managed.child.exitCode !== null);
});
test('real missing executable fails without requiring an exit event or unhandled child error', async () => {
  const managed = startManagedCompanion({launch: {command: '/nonexistent/are-offline-child', mode: 'direct', args: []}, env: {}});
  await assert.rejects(managed.ready, /spawn-failed/); await managed.close();
  assert.equal(await managed.stopped, 'companion-spawn-failed');
});
