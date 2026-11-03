import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {Script, createContext} from 'node:vm';
import test from 'node:test';
import {createOwnedDshNativeLifecycle} from '../src/native-owned-lifecycle.mjs';
import {DSH_OWNED_PROFILE_BASE_SHA256, DSH_OWNED_PROFILE_SHA256,
  DSH_OWNED_PROFILE_EDITS, renderOwnedDshProfileBoot} from '../src/native-owned-profile-patch.mjs';

// Read exact pinned source as data. Never import/boot native DSH, apply its
// patch, spawn a native backend, call a provider or deliver an OS signal.
const hash = value => createHash('sha256').update(value).digest('hex');
const nativeURL = new URL('../node_modules/@deepseek-ai/dsh/lib/profile-boot-Dk-7KqJc.js', import.meta.url);
const native = readFileSync(nativeURL, 'utf8');
assert.equal(hash(native), DSH_OWNED_PROFILE_BASE_SHA256);
const prospective = renderOwnedDshProfileBoot(native);
const appBoot = readFileSync(new URL('../node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-app-boot/lib/index.js', import.meta.url), 'utf8');
assert.equal(hash(appBoot), '0229241d76bd41f748485b4243cb02681120f60b3b36a9bd4ca3c4691c3cfc6a');
const fatalStart = appBoot.indexOf('function installFailLoud(');
assert.equal(appBoot.split('function installFailLoud(').length, 2);
const fatalRegion = appBoot.slice(fatalStart, appBoot.indexOf('\n/**', fatalStart));
const shutdownStart = native.indexOf('//#region lib/types/process-shutdown.js');
const shutdownRegion = native.slice(shutdownStart, native.indexOf('//#endregion', shutdownStart));
const ownedStart = prospective.source.indexOf('function createOwnedDshNativeLifecycle(');
const ownedEnd = prospective.source.indexOf('//#endregion', ownedStart);
assert.ok(ownedStart >= 0 && ownedEnd > ownedStart);
const ownedRegion = prospective.source.slice(ownedStart, ownedEnd);
for (const region of [fatalRegion, shutdownRegion, ownedRegion]) assert.doesNotMatch(region, /\bimport\b|\brequire\s*\(/);
const deferred = () => {let resolve, reject;const promise = new Promise((a, b) => {resolve = a;reject = b;});return {promise, resolve, reject};};
const tick = async () => {for (let i = 0; i < 8; i++) await Promise.resolve();};
const owner = (onCreate, onStopRequest = () => {}) => ({schema_version: 'are.dsh-native-owner-lifecycle/v1', onCreate, onStopRequest});

function fixture(options = {}) {
  const events = [], stops = [], timers = [], ignored = new WeakSet();
  let handle, cmdline;
  const proc = Object.assign(new EventEmitter(), {exit(code) {events.push(`exit:${code}`);},
    stderr: {write(text) {events.push(`stderr:${text}`);return true;}}});
  const unrelatedFatal = () => {events.push('unrelated-fatal');};
  proc.on('unhandledRejection', unrelatedFatal);
  const ctx = {provide() {events.push('provide');}, get(key) {return key === 'loader' ? {} : undefined;},
    fiber: {state: 2, async dispose() {events.push('app-dispose');await options.appDispose?.();}}};
  const graph = {state: 'active', beginStop() {events.push('graph-stop');this.state = 'stopping';},
    finishStop() {events.push('graph-closed');this.state = 'closed';},
    async qualifyProfile(value) {assert.equal(value, ctx);events.push('qualify');await options.qualify?.();}};
  const sandbox = createContext({process: proc, AbortController, structuredClone,
    NAME: 'offline-dsh', DSH_LAUNCH_ENVIRONMENT_KEY: 'offline-env', PROFILE_ROOT_FILENAME: 'profile.yml',
    join: (...parts) => parts.join('/'), assembledActivationRejections: ignored, FAIL_LOUD_RELEASE_TIMEOUT_MS: 5000,
    setTimeout(callback, ms) {const timer = {callback, ms, cleared: false};timers.push(timer);return timer;},
    clearTimeout(timer) {timer.cleared = true;},
    async installProxyFromEnvironment() {events.push('proxy-start');await options.proxy?.();events.push('proxy-ready');return async () => {events.push('proxy-dispose');await options.proxyDispose?.();};},
    async composeProfile() {events.push('compose');await options.compose?.();return {profile: {dir: '/fake', patchReload: 'none'}};},
    createAppReady() {return {service: {}, commit() {events.push('ready');}};},
    allPatches: () => [], loadOptionalPatches: () => [], homePatchPath: () => '/fake/home',
    provideCmdline(_ctx, value) {cmdline = value;events.push('cmdline');},
    async boot(_name, _root, _patches, prepare) {
      events.push('boot');await prepare(ctx);events.push('prepared');
      await options.boot?.();return ctx;
    },
    watchUserPatches() {throw Error('offline fixture must not watch');},
    suppressShutdownError() {throw Error('offline fixture must not suppress');},
  });
  const runProfile = new Script(`${shutdownRegion}\n${fatalRegion}\n${ownedRegion}\nrunProfile`,
    {filename: 'are:prospective-owned-native-profile'}).runInContext(sandbox, {timeout: 1000});
  const lifecycle = owner(value => {handle = value;events.push('handoff');
    if (options.onCreate) return options.onCreate(value);return value;
  }, record => {stops.push({...record});return options.onStopRequest?.(record);});
  const run = () => runProfile({environment: {}, profile: 'fake', args: [], graphControl: graph,
    ...(options.standalone ? {} : {areOwnerLifecycle: lifecycle}), hostPrepare: options.hostPrepare});
  return {run, runProfile, proc, events, stops, timers, graph, ctx, ignored, unrelatedFatal,
    get handle() {return handle;}, get cmdline() {return cmdline;}};
}

test('exact prospective projection is deterministic, reversible and rejects source drift', () => {
  assert.equal(prospective.after_sha256, DSH_OWNED_PROFILE_SHA256);
  assert.equal(prospective.byte_count, 22296);
  assert.equal(prospective.byte_count, Buffer.byteLength(prospective.source));
  assert.equal(prospective.qualification, 'unqualified');assert.equal(prospective.authority_effect, 'none');
  assert.deepEqual(renderOwnedDshProfileBoot(native), prospective);
  let restored = prospective.source;
  for (const [before, after] of [...DSH_OWNED_PROFILE_EDITS].reverse()) {
    assert.equal(restored.split(after).length, 2);restored = restored.replace(after, before);
  }
  assert.equal(restored, native);
  for (const source of [native + '\n', prospective.source, null])
    assert.throws(() => renderOwnedDshProfileBoot(source), /source-unverified/);
});

test('closed owner contract refuses getters, extras and inherited fields without executing them', () => {
  let getters = 0;const valid = owner(value => value);
  const accessor = {...valid};Object.defineProperty(accessor, 'onCreate', {enumerable: true, get() {getters++;return () => {};}});
  for (const invalid of [null, accessor, {...valid, extra: true}, {...valid, [Symbol('extra')]: true},
    Object.create(valid), {...valid, schema_version: 'unknown'}])
    assert.throws(() => createOwnedDshNativeLifecycle(invalid, async () => {}), /contract-invalid/);
  assert.equal(getters, 0);
});

test('owner captures synchronous handle before any constructor; stop at handoff prevents proxy launch', async () => {
  const f = fixture({onCreate(handle) {handle.requestStop(0, 'owner-stop');return handle;}});
  assert.equal(f.runProfile.areOwnerLifecycleSchema, 'are.dsh-native-owner-lifecycle/v1');
  await assert.rejects(f.run(), /owner-stopped/);
  assert.deepEqual(f.events, ['handoff']);
  assert.equal(f.handle.inspect().construction_finished, true);
  await f.handle.dispose();assert.equal(f.handle.inspect().phase, 'disposed');
  assert.deepEqual(f.events, ['handoff', 'graph-stop', 'graph-closed']);
});

test('normal owned profile has no native signal writer, exit or forced timer; cleanup coalesces', async () => {
  const f = fixture();const result = await f.run();
  assert.equal(result.ctx, f.ctx);assert.equal(f.events[0], 'handoff');
  assert.equal(f.proc.listenerCount('SIGTERM'), 0);assert.equal(f.proc.listenerCount('SIGINT'), 0);
  assert.equal(f.proc.listenerCount('unhandledRejection'), 2);assert.equal(f.handle.inspect().phase, 'constructed');
  const first = f.handle.dispose();assert.equal(f.handle.dispose(), first);await first;
  assert.deepEqual(f.events.slice(-4), ['graph-stop', 'app-dispose', 'proxy-dispose', 'graph-closed']);
  assert.deepEqual(f.proc.listeners('unhandledRejection'), [f.unrelatedFatal]);
  assert.equal(f.handle.inspect().phase, 'disposed');assert.equal(f.timers.length, 0);
  assert.ok(!f.events.some(event => event.startsWith('exit:')));
});

test('stop during proxy startup waits for its late disposer and prevents compose/admission', async () => {
  const proxy = deferred(), f = fixture({proxy: () => proxy.promise});const start = f.run();
  await tick();assert.deepEqual(f.events, ['handoff', 'proxy-start']);
  let disposed = false;const close = f.handle.dispose().then(() => {disposed = true;});
  await tick();assert.equal(disposed, false);assert.equal(f.handle.inspect().phase, 'disposing');
  proxy.resolve();await assert.rejects(start, /owner-stopped/);await close;
  assert.ok(f.events.includes('proxy-dispose'));assert.ok(!f.events.includes('compose'));
  assert.equal(f.proc.listenerCount('unhandledRejection'), 1);
});

test('stop during pending boot retains app handle, awaits construction and prevents ready', async () => {
  const boot = deferred(), f = fixture({boot: () => boot.promise});const start = f.run();
  await tick();assert.ok(f.events.includes('prepared'));
  const close = f.handle.dispose();await tick();assert.ok(!f.events.includes('app-dispose'));
  boot.resolve();await assert.rejects(start, /owner-stopped/);await close;
  assert.equal(f.events.filter(event => event === 'app-dispose').length, 1);
  assert.ok(!f.events.includes('qualify'));assert.ok(!f.events.includes('ready'));
});

for (const boundary of ['proxy', 'compose', 'hostPrepare', 'boot', 'qualify']) {
  test(`${boundary} failure preserves its cause and exposes cleanup for every captured resource`, async () => {
    const primary = Error(`offline-${boundary}-failure`);
    const f = fixture({[boundary]: async () => {throw primary;}});
    await assert.rejects(f.run(), error => error === primary);
    assert.equal(f.handle.inspect().construction_finished, true);await f.handle.dispose();
    assert.equal(f.events.includes('proxy-dispose'), boundary !== 'proxy');
    assert.equal(f.events.includes('app-dispose'), ['hostPrepare', 'boot', 'qualify'].includes(boundary));
    assert.ok(!f.events.includes('ready'));assert.equal(f.timers.length, 0);
  });
}

test('stop during qualification never publishes ready even if qualification later resolves', async () => {
  const qualify = deferred(), entered = deferred();
  const f = fixture({qualify: () => {entered.resolve();return qualify.promise;}});const start = f.run();
  await entered.promise;assert.ok(f.events.includes('qualify'));f.handle.requestStop(130);
  qualify.resolve();await assert.rejects(start, /owner-stopped/);await f.handle.dispose();
  assert.ok(!f.events.includes('ready'));assert.equal(f.stops[0].exit_code, 130);
});

test('disposal failure still attempts proxy cleanup; no false graph close, force exit or fatal detach', async () => {
  const failure = Error('offline disposal failure');
  const f = fixture({appDispose: async () => {throw failure;}});await f.run();
  await assert.rejects(f.handle.dispose(), error => error === failure);
  assert.ok(f.events.includes('proxy-dispose'));assert.ok(!f.events.includes('graph-closed'));
  assert.equal(f.graph.state, 'stopping');assert.equal(f.handle.inspect().phase, 'dispose-failed');
  assert.equal(f.proc.listenerCount('unhandledRejection'), 2);assert.equal(f.timers.length, 0);
  assert.ok(!f.events.some(event => event.startsWith('exit:')));
});

test('proxy disposal failure also prevents graph-close success, and first cleanup error is preserved', async () => {
  const appFailure = Error('first app failure'), proxyFailure = Error('proxy failure');
  for (const appDispose of [undefined, async () => {throw appFailure;}]) {
    const f = fixture({appDispose, proxyDispose: async () => {throw proxyFailure;}});await f.run();
    await assert.rejects(f.handle.dispose(), error => error === (appDispose ? appFailure : proxyFailure));
    assert.ok(f.events.includes('app-dispose'));assert.ok(f.events.includes('proxy-dispose'));
    assert.equal(f.graph.state, 'stopping');assert.equal(f.handle.inspect().phase, 'dispose-failed');
  }
});

test('falsy native resource rejection preserves first cause and cannot mark graph disposal successful', async () => {
  for (const failure of [undefined, null, false, 0, '']) {
    const f = fixture({appDispose() {throw failure;}, proxyDispose() {throw Error('later proxy failure');}});await f.run();
    await assert.rejects(f.handle.dispose(), error => error === failure);
    assert.equal(f.graph.state, 'stopping');assert.equal(f.handle.inspect().phase, 'dispose-failed');
    assert.ok(f.events.includes('proxy-dispose'));assert.equal(f.proc.listenerCount('unhandledRejection'), 2);
    assert.ok(!f.events.some(event => event.startsWith('exit:')));
  }
});

test('non-cooperative disposer stays pending without inventing clean close or forced exit', async () => {
  const disposed = deferred(), entered = deferred();
  const f = fixture({appDispose: () => {entered.resolve();return disposed.promise;}});await f.run();
  let closed = false;const close = f.handle.dispose().then(() => {closed = true;});await entered.promise;await tick();
  assert.equal(closed, false);assert.equal(f.graph.state, 'stopping');assert.equal(f.handle.inspect().phase, 'disposing');
  assert.ok(!f.events.includes('proxy-dispose'));assert.equal(f.timers.length, 0);
  assert.ok(!f.events.some(event => event.startsWith('exit:')));
  disposed.resolve();await close;assert.equal(f.handle.inspect().phase, 'disposed');
});

test('native command exit is stop intent, not a completed resource disposal', async () => {
  const f = fixture();const result = await f.run();f.cmdline.exit(7);
  await result.shutdown.shutdown(9);result.shutdown.interrupt(130);
  assert.equal(f.stops.length, 1);assert.equal(f.stops[0].exit_code, 7);
  assert.ok(!f.events.includes('app-dispose'));assert.equal(f.handle.inspect().phase, 'constructed');
  await f.handle.dispose();assert.equal(f.handle.inspect().phase, 'disposed');
});

test('exact native fatal installer preserves ignored activation rejection and emits only fixed owner intent', async () => {
  const f = fixture();await f.run();const ignored = Error('ignored private stack');f.ignored.add(ignored);
  f.proc.emit('unhandledRejection', ignored);assert.equal(f.stops.length, 0);
  f.proc.emit('unhandledRejection', Error('private diagnostic must not reach owner payload'));
  f.proc.emit('unhandledRejection', Error('second failure'));
  assert.deepEqual(f.stops, [{schema_version: 'are.dsh-native-stop-request/v1', exit_code: 1,
    reason: 'native-fatal', authority_effect: 'none'}]);
  assert.equal(f.handle.inspect().native_fatal_observed, true);
  assert.ok(!f.events.some(event => /^(exit|stderr):/.test(event)));assert.equal(f.timers.length, 0);
  await f.handle.dispose();assert.deepEqual(f.proc.listeners('unhandledRejection'), [f.unrelatedFatal]);
});

test('fatal after ordinary stop retains distinct failure fact without mutating or duplicating first stop intent', async () => {
  const f = fixture();await f.run();f.handle.requestStop(0, 'owner-stop');
  f.proc.emit('unhandledRejection', Error('offline fatal while stopping'));
  assert.equal(f.stops.length, 1);assert.equal(f.stops[0].exit_code, 0);
  assert.equal(f.handle.inspect().stop_reason, 'owner-stop');
  assert.equal(f.handle.inspect().native_fatal_observed, true);
  await f.handle.dispose();assert.equal(f.handle.inspect().phase, 'disposed');
  assert.equal(f.handle.inspect().native_fatal_observed, true);
  assert.ok(!f.events.some(event => event.startsWith('exit:')));
});

test('throwing native diagnostic formatting stays inside owned fatal boundary', async () => {
  const f = fixture();await f.run();let formatting = 0;
  const hostile = {toString() {formatting++;throw Error('offline formatting failure');}};
  assert.doesNotThrow(() => f.proc.emit('unhandledRejection', hostile));
  assert.equal(formatting, 1);assert.equal(f.stops.length, 1);
  assert.equal(f.stops[0].reason, 'native-fatal');assert.equal(f.handle.inspect().native_fatal_observed, true);
  assert.ok(!f.events.some(event => /^(exit|stderr):/.test(event)));
  await f.handle.dispose();assert.deepEqual(f.proc.listeners('unhandledRejection'), [f.unrelatedFatal]);
});

test('wrong or asynchronous handoff acknowledgement refuses before constructors and permits retained cleanup', async () => {
  for (const onCreate of [() => undefined, async value => value, () => Promise.reject(Error('offline rejected ack'))]) {
    const f = fixture({onCreate});await assert.rejects(f.run(), /handoff-unconfirmed/);
    assert.deepEqual(f.events, ['handoff']);await f.handle.dispose();
  }
});

test('throwing handoff callback retains early handle and settles construction for cleanup', async () => {
  const primary = Error('offline onCreate failure');const f = fixture({onCreate() {throw primary;}});
  await assert.rejects(f.run(), error => error === primary);assert.deepEqual(f.events, ['handoff']);
  await f.handle.dispose();assert.equal(f.handle.inspect().phase, 'disposed');
});

test('invalid, throwing and asynchronous stop callbacks are explicit failures without executing a then getter', async () => {
  let getters = 0;const returned = {get then() {getters++;throw Error('must not execute');}};
  for (const onStopRequest of [() => returned, () => Promise.reject(Error('offline callback rejection')),
    () => {throw Error('offline stop callback failure');}]) {
    const f = fixture({onStopRequest});await f.run();
    await assert.rejects(f.handle.dispose(), /callback-failed/);
    assert.equal(f.handle.inspect().callback_failed, true);
    assert.equal(f.handle.inspect().phase, 'dispose-failed');assert.ok(f.events.includes('proxy-dispose'));
  }
  assert.equal(getters, 0);
});

test('recursive stop callback sees the same cleanup promise, and invalid stop inputs cannot stop lifecycle', async () => {
  let lifecycle, nested;
  lifecycle = createOwnedDshNativeLifecycle(owner(value => value, () => {nested = lifecycle.handle.dispose();}), async () => {});
  lifecycle.publish();
  for (const args of [[-1], [256], [0.5], [0, 'unknown']]) assert.throws(() => lifecycle.handle.requestStop(...args), /stop-invalid/);
  assert.equal(lifecycle.handle.inspect().stop_reason, null);
  const close = lifecycle.handle.dispose();assert.equal(nested, close);lifecycle.finishConstruction();await close;
});

test('fatal installer protocol failure removes only its captured handler', async () => {
  for (const install of [(_name, proc) => {proc.on('unhandledRejection', () => {});return undefined;},
    (_name, proc) => {proc.on('unhandledRejection', () => {});throw Error('offline install failure');}]) {
    const proc = new EventEmitter(), other = () => {};proc.on('unhandledRejection', other);
    const lifecycle = createOwnedDshNativeLifecycle(owner(value => value), async () => {});lifecycle.publish();
    assert.throws(() => lifecycle.installFatal(proc, install, 'fake'));
    assert.deepEqual(proc.listeners('unhandledRejection'), [other]);
    lifecycle.finishConstruction();await lifecycle.handle.dispose();
  }
});

test('standalone profile retains legacy signal registration and normal native disposal behavior', async () => {
  const f = fixture({standalone: true});const result = await f.run();
  assert.equal(f.handle, undefined);assert.equal(f.proc.listenerCount('SIGTERM'), 1);assert.equal(f.proc.listenerCount('SIGINT'), 1);
  await result.shutdown.shutdown(0);
  assert.ok(f.events.includes('app-dispose'));assert.ok(f.events.includes('proxy-dispose'));
  assert.equal(f.proc.exitCode, 0);assert.equal(f.timers.length, 1);assert.equal(f.timers[0].cleared, true);
});

test('read-only CLI retains default projection and exposes uninstalled variant only on explicit selection', () => {
  const script = new URL('../scripts/apply-private-dsh-session-patch.mjs', import.meta.url);
  const call = args => spawnSync(process.execPath, [script.pathname, ...args], {encoding: 'utf8', timeout: 10000});
  // Every subprocess is the source patch CLI in read-only/rejected-argument mode;
  // no apply mode, dependency patch write or native backend is invoked.
  const checked = call(['--check']);assert.equal(checked.status, 0, checked.stderr);
  const planned = call(['--plan']);assert.equal(planned.status, 0, planned.stderr);
  const defaults = JSON.parse(checked.stdout);assert.deepEqual(JSON.parse(planned.stdout).files, defaults.files);
  assert.equal(defaults.files.length, 12);assert.ok(defaults.files.every(row => row.previous_state === 'patched'));
  const variant = call(['--plan', '--owned-native-lifecycle']);assert.equal(variant.status, 0, variant.stderr);
  const output = JSON.parse(variant.stdout);assert.equal(output.qualification, 'unqualified');
  assert.equal(output.variant, 'owned-native-lifecycle/v1');
  for (const row of output.files) {
    if (row.name === '@deepseek-ai/dsh/lib/profile-boot-Dk-7KqJc.js') {
      assert.equal(row.previous_state, 'legacy-patched');assert.equal(row.patched_sha256, DSH_OWNED_PROFILE_SHA256);
    } else assert.deepEqual(row, defaults.files.find(existing => existing.name === row.name));
  }
  const missing = call(['--check', '--owned-native-lifecycle']);assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /owned native lifecycle variant is not installed/);
  for (const args of [['--plan', '--plan'], ['--check', '--plan'], ['--unknown'],
    ['--owned-native-lifecycle', '--owned-native-lifecycle']]) assert.match(call(args).stderr, /usage:/);
  assert.equal(hash(readFileSync(nativeURL)), DSH_OWNED_PROFILE_BASE_SHA256);
});

// Open Questions: owning-host adoption, installed/native/OS qualification,
// non-cooperative startup/disposal and journal descendants are not proved here.
