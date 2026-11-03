import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {EventEmitter} from 'node:events';
import {dirname, join} from 'node:path';
import test from 'node:test';
import {Script, createContext} from 'node:vm';
import {createDshRunner} from '../src/dsh-runner.mjs';

// Characterization of an OPEN defect, not native/installed qualification.
// Never import/boot the installed bundle, spawn a process or deliver an OS signal.
// Evaluate only its exact pinned pure shutdown region with fake exit and timers.
const require = createRequire(import.meta.url);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const parentBytes = readFileSync(new URL('../config/dsh-host-owned-companion-observation279.parent.candidate.json', import.meta.url));
const review = JSON.parse(readFileSync(new URL('../config/dsh-host-owned-successor-review-2026-10-11-child-cleanup281.candidate.json', import.meta.url)));
assert.equal(hash(parentBytes), review.parent.file_sha256);
const parent = JSON.parse(parentBytes);
const pin = parent.source_pins.find(row => row.selector === 'dsh:lib/profile-boot-Dk-7KqJc.js');
assert.ok(pin, 'Missing exact native source pin must refuse this characterization');
const nativeBytes = readFileSync(join(dirname(require.resolve('@deepseek-ai/dsh/package.json')), pin.relative_path));
assert.equal(nativeBytes.byteLength, pin.byte_count);
assert.equal(hash(nativeBytes), pin.sha256);
const native = nativeBytes.toString('utf8');
const marker = '//#region lib/types/process-shutdown.js';
assert.equal(native.split(marker).length, 2, 'One exact pinned shutdown selector is required');
const start = native.indexOf(marker), end = native.indexOf('//#endregion', start);
assert.ok(end > start);
const region = native.slice(start, end);
assert.doesNotMatch(region, /\bimport\b|\brequire\s*\(/);

function fixture(dispose) {
  const events = [], timers = [];
  const sandbox = createContext({
    setTimeout(callback, ms) {const timer = {callback, ms, cleared: false};timers.push(timer);return timer;},
    clearTimeout(timer) {timer.cleared = true;},
  });
  const factory = new Script(`${region}\ncreateProcessShutdown`, {filename: pin.selector})
    .runInContext(sandbox, {timeout: 1000});
  // No process object exists in this context. Explicit fake callbacks prevent
  // both default process.exit and process.exitCode callbacks from executing.
  const controller = factory(dispose, code => events.push({kind: 'force-exit-request', code}),
    code => events.push({kind: 'natural-completion', code}), 5000);
  return {controller, events, timers};
}

test('normal pinned shutdown coalesces and clears its grace timer after disposal', async () => {
  let calls = 0;
  const f = fixture(async () => {calls++;});
  const first = f.controller.shutdown(0);
  assert.equal(f.controller.shutdown(1), first);
  await first;
  assert.equal(calls, 1);
  assert.deepEqual(f.events, [{kind: 'natural-completion', code: 0}]);
  assert.equal(f.timers.length, 1);assert.equal(f.timers[0].ms, 5000);
  assert.equal(f.timers[0].cleared, true);
});

test('OPEN defect: rejecting native disposal requests forced exit0 rather than failing shutdown', async () => {
  const f = fixture(async () => {throw Error('disposal failed');});
  await assert.doesNotReject(f.controller.shutdown(0));
  assert.deepEqual(f.events, [{kind: 'force-exit-request', code: 0}]);
  assert.equal(f.timers[0].cleared, true);
});

test('OPEN defect: grace expiration requests exit0 without a completed disposal witness', async () => {
  let disposed = false, settled = false;
  const f = fixture(() => new Promise(() => {}));
  void f.controller.shutdown(0).then(() => {settled = true;disposed = true;});
  await Promise.resolve();
  assert.equal(f.timers[0].ms, 5000);f.timers[0].callback();
  await Promise.resolve();
  assert.deepEqual(f.events, [{kind: 'force-exit-request', code: 0}]);
  assert.equal(settled, false);assert.equal(disposed, false);
});

test('OPEN startup risk: repeated interrupt escalates before native disposal settles', async () => {
  let finish;
  const f = fixture(() => new Promise(resolve => {finish = resolve;}));
  f.controller.interrupt(0);await Promise.resolve();
  f.controller.interrupt(0);
  assert.deepEqual(f.events, [{kind: 'force-exit-request', code: 0}]);
  finish();await Promise.resolve();await Promise.resolve();
  assert.deepEqual(f.events, [{kind: 'force-exit-request', code: 0}]);
  assert.equal(f.timers[0].cleared, true);
});

test('installed native has an early signal window; source Host now requires owned adoption rather than removing handlers', () => {
  const boot = native.slice(native.indexOf('async function runProfile(options)'));
  const signal = boot.indexOf('process.on("SIGTERM"');
  assert.ok(signal >= 0 && signal < boot.indexOf('const ctx = await boot('));
  assert.ok(boot.indexOf('await options.graphControl.qualifyProfile(ctx)') < boot.indexOf('return {'));
  const owner = readFileSync(new URL('../bin/are-dsh-web-host.mjs', import.meta.url), 'utf8');
  assert.match(owner, /assertDshOwnedNativeManifest\(manifest\)/);
  assert.match(owner, /host = await nativeAdoption\.construct\(runProfile,/);
  assert.match(owner, /\(\) => nativeAdoption\.close\(\)/);
  assert.doesNotMatch(owner, /nativeSignalListeners|host\?\.shutdown\.shutdown/);
});

test('audit retains unqualified/default-off posture instead of converting characterization into acceptance', () => {
  assert.equal(review.qualification, 'unqualified');assert.equal(review.authority_effect, 'none');
  const baseline = JSON.parse(readFileSync(new URL('../../../src/finishing-baseline.candidate.json', import.meta.url)));
  assert.equal(baseline.product_qualified, false);
  assert.equal(baseline.milestones.length, 5);
  assert.ok(baseline.milestones.every(row => row.status === 'open'));
});

test('OPEN headless-only gap: an already-aborted signal does not prevent the current fake launch', async () => {
  let launches = 0;
  const signals = [], child = Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(), stderr: new EventEmitter(), exitCode: null,
    // No PID: even a future abort invokes only the fake child's kill method.
    kill(signal) {signals.push(signal);return true;},
  });
  const runner = createDshRunner({dsh_entry: '/offline-fake-entry.mjs', spawn_impl() {launches++;return child;}});
  const abort = new AbortController();abort.abort();
  const turn = runner.run({prompt: 'offline characterization only', signal: abort.signal});
  try {
    assert.equal(launches, 1);assert.deepEqual(signals, []);
  } finally {child.exitCode = 0;child.emit('close', 0, null);await turn.completion;}
});

// Open Questions: native owner/disposer handoff during failed boot, truthful
// failure exit semantics and OS/descendant shutdown need repair/qualification.
// Fake callback success preserves defect evidence; it does not close these gaps.
