import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import {Script, createContext} from 'node:vm';
import test from 'node:test';
import {createOwnedDshNativeLifecycle} from '../src/native-owned-lifecycle.mjs';
import {DSH_OWNED_PROFILE_SHA256, DSH_OWNED_PROFILE_SELECTOR, DSH_OWNED_PROFILE_BYTE_COUNT} from '../src/native-owned-profile-patch.mjs';
import {assertDshOwnedNativeManifest, createDshNativeHostAdoption, settleDshHostCleanup} from '../src/native-host-adoption.mjs';
import {createManagedHostStopSignal} from '../../codex-app-server-wrapper/src/managed-companion-lifecycle.mjs';
import {createDshHostStartupDiagnostics} from '../bin/are-dsh-web-host.mjs';

// Pure Node contracts plus the actual owning function with only its three
// native dynamic imports replaced by fake objects. No native import/boot,
// real process signal, source extraction, provider call or filesystem mutation.
const deferred = () => {let resolve;const promise = new Promise(r => {resolve = r;});return {promise, resolve};};
const tick = async () => {for (let i = 0; i < 12; i++) await Promise.resolve();};
const pin = () => ({selector: DSH_OWNED_PROFILE_SELECTOR, sha256: DSH_OWNED_PROFILE_SHA256,
  byte_count: DSH_OWNED_PROFILE_BYTE_COUNT, package_name: '@deepseek-ai/dsh', package_version: '0.1.5-rc.2',
  reference: 'lib/profile-boot-Dk-7KqJc.js', relative_path: 'lib/profile-boot-Dk-7KqJc.js', resolution: 'dsh-relative'});
const manifest = () => ({profile_id: 'dsh-web-are-host-owned', source_pins: [pin()], manifest_id: 'fake-manifest',
  material_digest: 'fake-material', installed_package_set: {package_set_sha256: 'fake-packages'},
  preset: {roots: [], default_id: 'fake-default', composition_sha256: 'fake-composition'}});
function fixture(options = {}) {
  const parent = new EventEmitter(), parentStop = createManagedHostStopSignal(parent);
  const events = [], timers = [];
  const adoption = createDshNativeHostAdoption({parentStop, disposeTimeoutMs: 20,
    setTimer(callback, ms) {const timer = {callback, ms, cleared: false};timers.push(timer);return timer;},
    clearTimer(timer) {timer.cleared = true;}});
  let lifecycle;
  async function runProfile(input) {
    lifecycle = createOwnedDshNativeLifecycle(input.areOwnerLifecycle, async () => {events.push('dispose');await options.dispose?.();});
    try {lifecycle.publish();events.push('handoff');lifecycle.assertRunning();
      await options.boot?.();lifecycle.assertRunning();return {ctx: {}, shutdown: lifecycle.shutdown};
    } finally {lifecycle.finishConstruction();}
  }
  runProfile.areOwnerLifecycleSchema = 'are.dsh-native-owner-lifecycle/v1';
  return {parent, parentStop, adoption, events, timers, runProfile, get lifecycle() {return lifecycle;}};
}

test('manifest selection rejects legacy, missing, duplicate, wrong package and wrong byte identity', () => {
  assert.doesNotThrow(() => assertDshOwnedNativeManifest(manifest()));
  for (const change of [m => m.source_pins.splice(0), m => m.source_pins.push(pin()),
    m => m.source_pins[0].sha256 = 'c08849032d75fcf233b1d1c50878e6924af8cde9032d33b8062b2ee94d6271c9',
    m => m.source_pins[0].byte_count++, m => m.source_pins[0].resolution = 'adapter-relative',
    m => m.source_pins[0].package_version = 'unknown']) {
    const m = manifest();change(m);assert.throws(() => assertDshOwnedNativeManifest(m), /native-owned-profile-unavailable/);
  }
});

test('missing, inherited or accessor feature claim refuses without invoking runProfile or getter', async () => {
  const f = fixture();let calls = 0, getters = 0;
  const plain = async () => {calls++;}, accessor = async () => {calls++;}, inherited = async () => {calls++;};
  Object.setPrototypeOf(inherited, {areOwnerLifecycleSchema: 'are.dsh-native-owner-lifecycle/v1'});
  Object.defineProperty(accessor, 'areOwnerLifecycleSchema', {get() {getters++;return 'are.dsh-native-owner-lifecycle/v1';}});
  for (const fn of [plain, accessor, inherited]) {
    const a = createDshNativeHostAdoption({parentStop: f.parentStop});
    await assert.rejects(a.construct(fn, {}, manifest()), /native-owned-hook-unavailable/);await a.close();
  }
  assert.equal(calls, 0);assert.equal(getters, 0);f.parentStop.close();
});

test('parent stop during construction propagates into native and retains cleanup handle', async () => {
  const boot = deferred(), entered = deferred();const f = fixture({boot() {entered.resolve();return boot.promise;}});
  const start = f.adoption.construct(f.runProfile, {}, manifest());await entered.promise;f.parent.emit('SIGTERM');await tick();
  assert.equal(f.lifecycle.signalController.signal.aborted, true);
  assert.equal(f.adoption.inspect().handle_captured, true);boot.resolve();
  await assert.rejects(start, /owner-stopped/);await f.adoption.close();
  assert.equal(f.adoption.inspect().cleanup_status, 'completed');assert.deepEqual(f.events, ['handoff', 'dispose']);
  f.parentStop.close();assert.equal(f.parent.listenerCount('SIGTERM'), 0);
});

test('pre-stopped parent refuses before constructors', async () => {
  const f = fixture();f.parent.emit('SIGINT');
  await assert.rejects(f.adoption.construct(f.runProfile, {}, manifest()), /owner-stopped/);
  assert.deepEqual(f.events, []);await f.adoption.close();f.parentStop.close();
});

test('stop interrupts the owning await even when native construction does not cooperate', async () => {
  const boot = deferred(), entered = deferred();const f = fixture({boot() {entered.resolve();return boot.promise;}});
  const start = f.adoption.construct(f.runProfile, {}, manifest());await entered.promise;f.parent.emit('SIGTERM');
  await assert.rejects(start, /owner-stopped/);
  const close = f.adoption.close();await tick();f.timers[0].callback();
  await assert.rejects(close, /native-stop-unconfirmed/);
  assert.equal(f.lifecycle.handle.inspect().construction_finished, false);
  boot.resolve();await tick();assert.equal(f.lifecycle.handle.inspect().phase, 'disposed');f.parentStop.close();
});

test('partial boot failure preserves its cause and exposes captured native cleanup', async () => {
  const primary = Error('private original boot failure');const f = fixture({boot() {throw primary;}});
  await assert.rejects(f.adoption.construct(f.runProfile, {}, manifest()), error => error === primary);
  await f.adoption.close();assert.deepEqual(f.events, ['handoff', 'dispose']);assert.equal(f.timers[0].cleared, true);f.parentStop.close();
});

test('native command stop is consumed without an OS signal and prevents subsequent admission', async () => {
  const f = fixture();const host = await f.adoption.construct(f.runProfile, {}, manifest());
  await host.shutdown.shutdown(0);assert.equal((await f.adoption.stopped).exit_code, 0);
  assert.throws(f.adoption.assertRunning, /native-stop-requested/);await f.adoption.close();f.parentStop.close();
});

test('late fatal remains visible after ordinary stop and successful resource cleanup', async () => {
  const f = fixture();await f.adoption.construct(f.runProfile, {}, manifest());
  f.lifecycle.handle.requestStop(0, 'owner-stop');f.lifecycle.handle.requestStop(1, 'native-fatal');
  await f.adoption.close();assert.equal(f.adoption.inspect().cleanup_status, 'completed');
  assert.equal(f.adoption.inspect().native_fatal_observed, true);f.parentStop.close();
});

test('failed native disposal is fixed content-free failure, not successful cleanup', async () => {
  const failure = Error('private disposal payload');const f = fixture({dispose() {throw failure;}});
  await f.adoption.construct(f.runProfile, {}, manifest());const close = f.adoption.close();assert.equal(f.adoption.close(), close);
  await assert.rejects(close, error => error.message === 'dsh-web-host.native-disposal-failed' && error.cause === failure);
  assert.equal(f.adoption.inspect().cleanup_status, 'failed');assert.equal(f.timers[0].cleared, true);f.parentStop.close();
});

test('native disposal deadline reports unconfirmed and retains live handle; late settlement does not rewrite the failed attempt', async () => {
  const pending = deferred(), entered = deferred();const f = fixture({dispose() {entered.resolve();return pending.promise;}});
  await f.adoption.construct(f.runProfile, {}, manifest());const close = f.adoption.close();await entered.promise;
  assert.equal(f.timers[0].ms, 20);f.timers[0].callback();await assert.rejects(close, /native-stop-unconfirmed/);
  assert.equal(f.adoption.inspect().handle_captured, true);assert.equal(f.adoption.inspect().cleanup_status, 'unconfirmed');
  assert.equal(f.lifecycle.handle.inspect().phase, 'disposing');assert.equal(f.timers[0].cleared, true);
  pending.resolve();await tick();assert.equal(f.lifecycle.handle.inspect().phase, 'disposed');
  assert.equal(f.adoption.inspect().cleanup_status, 'unconfirmed');f.parentStop.close();
});

test('fake hook without an early handle is rejected and repeated construction refuses', async () => {
  const f = fixture(), fake = async () => ({ctx: {}});fake.areOwnerLifecycleSchema = 'are.dsh-native-owner-lifecycle/v1';
  await assert.rejects(f.adoption.construct(fake, {}, manifest()), /native-owned-handoff-missing/);
  await assert.rejects(f.adoption.construct(fake, {}, manifest()), /native-owner-contract-invalid/);f.parentStop.close();
});

test('closed handoff refuses getter-bearing handle without executing it', async () => {
  const f = fixture();let getters = 0;
  const fake = async ({areOwnerLifecycle}) => {
    const value = {schema_version: 'are.dsh-native-owned-handle/v1', dispose() {}, requestStop() {}, assertRunning() {}, inspect() {}, stopped: Promise.resolve()};
    Object.defineProperty(value, 'dispose', {enumerable: true, get() {getters++;return () => {};}});
    areOwnerLifecycle.onCreate(value);
  };fake.areOwnerLifecycleSchema = 'are.dsh-native-owner-lifecycle/v1';
  await assert.rejects(f.adoption.construct(fake, {}, manifest()), /native-owner-contract-invalid/);
  assert.equal(getters, 0);f.parentStop.close();
});

test('cleanup settlement attempts every owner and preserves first actual error', async () => {
  const events = [], first = Error('first'), second = Error('second');
  const result = await settleDshHostCleanup([() => {events.push('native');throw first;},
    () => {events.push('store');throw second;}, async () => {events.push('provider');}]);
  assert.equal(result, first);assert.deepEqual(events, ['native', 'store', 'provider']);
});

test('falsy thrown cleanup values cannot become a successful result', async () => {
  for (const value of [undefined, null, false, 0, '']) {
    let later = false;
    const result = await settleDshHostCleanup([() => {throw value;}, () => {later = true;}]);
    assert.equal(result.message, 'dsh-web-host.stage-failed');assert.equal(result.cause, value);assert.equal(later, true);
  }
});

const ownerSource = readFileSync(new URL('../bin/are-dsh-web-host.mjs', import.meta.url), 'utf8');
const start = ownerSource.indexOf('async function runDshWebHostLifecycle('), end = ownerSource.indexOf('\nif (process.argv[1]', start);
assert.ok(start > 0 && end > start);
let owningFunction = ownerSource.slice(start, end);
const importStart = owningFunction.indexOf('await Promise.all(['), importEnd = owningFunction.indexOf('\n  ]);', importStart);
assert.ok(importStart > 0 && importEnd > importStart);
const imports = owningFunction.slice(importStart, importEnd + '\n  ])'.length);
assert.equal(imports.match(/import\(/g)?.length, 3);
owningFunction = owningFunction.replace(imports, 'await fakeNativeImports()');
assert.doesNotMatch(owningFunction, /\bimport\s*\(/);

function hostFixture(options = {}) {
  const events = [], output = [], parent = new EventEmitter(), parentStop = createManagedHostStopSignal(parent);
  const selected = {manifest: '/offline/manifest', home: '/offline/home', workspace: '/offline/workspace',
    resumeSessions: [], providerSelection: null, observationSocket: null, observationTcpPort: null,
    semanticSelection: null, evolutionSignalLog: null};
  let lifecycle;
  const m = manifest(), ctx = {agents: new Map(), fiber: {async dispose() {events.push('native-dispose');await options.dispose?.();}}};
  async function runProfile(input) {
    lifecycle = createOwnedDshNativeLifecycle(input.areOwnerLifecycle, () => ctx.fiber.dispose());
    try {lifecycle.publish();events.push('handoff');lifecycle.assertRunning();
      await options.boot?.();lifecycle.assertRunning();return {ctx, shutdown: lifecycle.shutdown};
    } finally {lifecycle.finishConstruction();}
  }
  runProfile.areOwnerLifecycleSchema = 'are.dsh-native-owner-lifecycle/v1';
  const provider = {async start() {events.push('provider-start');}, assertReady() {}, inspect: () => ({}),
    async close() {events.push('provider-close');await options.providerClose?.();}};
  const store = {inspect: () => ({head_event_digest: 'fake-head'}), async close() {events.push('store-close');await options.storeClose?.();}};
  const owner = {hostPrepare() {}, async ensureWorkspace() {events.push('workspace');await options.workspace?.();return {workspaceId: 'fake-workspace'};},
    async beginShutdown() {events.push('drain');}, liveAgentsSnapshot: () => []};
  const timerRows = [];
  const sandbox = createContext({Error, process: {platform: 'linux', env: {}, argv: []},
    require: {resolve: () => '/offline/dsh/package.json'}, createRequire: () => ({resolve: value => value}),
    adapterRoot: '/offline/adapter', defaultManifest: '/offline/manifest',
    dirname: () => '/offline/dsh', join: (...parts) => parts.join('/'), realpathSync: value => value,
    randomUUID: () => 'offline-epoch', tmpdir: () => '/offline/tmp',
    takeDshProviderToken: () => null, preflightDshWebHost: () => selected,
    loadDshManagedHostOptions: async () => ({providerOptions: {}, provision: null}), loadDshGraphManifest: async () => m,
    createDshOwnedProviderLifetime: () => provider, verifyDshGraphManifest: async () => ({ok: true}),
    assertDshOwnedNativeManifest, buildDshSourcePinIndex: async () => ({}),
    createDshNativeHostAdoption: input => createDshNativeHostAdoption({...input, disposeTimeoutMs: 20,
      setTimer(callback, ms) {const row = {callback, ms, cleared: false};timerRows.push(row);return row;},
      clearTimer(row) {row.cleared = true;}}), settleDshHostCleanup,
    prepareDshManagedHistorySelection: async () => null, fakeNativeImports: async () => [{runProfile}, {loadLayeredEnv: () => ({})}, {standingMountFor() {}}],
    mkdtemp: async () => '/offline/overlay', writeFile: async () => {},
    rm: async () => {events.push('overlay-remove');}, readFileSync: () => Buffer.from('offline-fixture'),
    createDshWebGatewayJournalWorker: async () => store, readDshWebReleaseIndex: () => null,
    writeDshWebReleaseIndex: () => {events.push('release-index');},
    collectDshGraphSnapshot: () => ({value: {}}), sha256: () => 'fake-digest', compareDshHostQualification: () => ({}),
    createDshGraphEpochController: () => ({qualificationReceipt: () => ({state: 'qualified'})}),
    createDshWebHostOwner: () => owner, renderDshRestrictedProfileOverlay: () => '', renderDshQualifiedWebOverlay: () => '',
    rejectDshReintroducedProviderToken() {},
    verifyDshManagedHistorySelection: async () => {await options.beforeReady?.(lifecycle);},
    setTimeout(callback, ms) {return {callback, ms};}, clearTimeout() {},
    startupReason: error => /^dsh-web-host\.(native-disposal-failed|native-stop-unconfirmed)$/.test(error.message) ? error.message : 'dsh-web-host.stage-failed',
  });
  const run = new Script(`${owningFunction}\nrunDshWebHostLifecycle`).runInContext(sandbox, {timeout: 1000});
  const diagnostics = createDshHostStartupDiagnostics({output: {write() {}}});
  const runHost = () => run({}, {write(line) {const row = JSON.parse(line);output.push(row);
    if (row.schema_version === 'are.dsh-web-host-ready/v1') {
      if (options.onReady) options.onReady(lifecycle, parent);else parent.emit('SIGTERM');
    }
  }}, diagnostics, {}, parentStop);
  return {runHost, events, output, diagnostics, parent, parentStop, timerRows,
    get lifecycle() {return lifecycle;}};
}

test('actual source Host joins early native ownership and cleans native/store/overlay/provider on normal stop', async () => {
  const f = hostFixture();assert.equal(await f.runHost(), 0);
  assert.deepEqual(f.events.slice(-4), ['native-dispose', 'store-close', 'overlay-remove', 'provider-close']);
  const stopped = f.output.at(-1);assert.equal(stopped.ok, true);assert.equal(stopped.native_cleanup, 'completed');
  assert.equal(stopped.release_index_checkpointed, true);f.parentStop.close();
});

test('actual source Host preserves failed boot primary cause while still attempting remaining-owner cleanup', async () => {
  const primary = Error('private boot cause'), cleanup = Error('private cleanup cause');
  const f = hostFixture({boot() {throw primary;}, dispose() {throw cleanup;}});
  await assert.rejects(f.runHost(), error => error === primary);
  assert.ok(f.events.includes('native-dispose'));assert.ok(f.events.includes('store-close'));assert.ok(f.events.includes('provider-close'));
  assert.ok(!f.events.includes('overlay-remove'));assert.equal(f.output.length, 0);
  assert.equal(f.diagnostics.failure(primary).cleanup_status, 'failed');f.parentStop.close();
});

test('actual source Host preserves even a falsy primary boot rejection when cleanup also fails', async () => {
  const f = hostFixture({boot() {throw null;}, dispose() {throw Error('later cleanup failure');}});
  await assert.rejects(f.runHost(), error => error === null);
  assert.equal(f.diagnostics.failure(null).cleanup_status, 'failed');assert.ok(f.events.includes('provider-close'));f.parentStop.close();
});

test('actual source Host stop during boot prevents workspace and ready admission, then cleans late native handle', async () => {
  const boot = deferred(), entered = deferred();const f = hostFixture({boot() {entered.resolve();return boot.promise;}});
  const run = f.runHost();await entered.promise;f.parent.emit('SIGTERM');await tick();boot.resolve();
  await assert.rejects(run, /owner-stopped/);
  assert.ok(f.events.includes('native-dispose'));assert.ok(!f.events.includes('workspace'));assert.equal(f.output.length, 0);f.parentStop.close();
});

test('actual source Host does not emit ready after native stop at the last history barrier', async () => {
  const f = hostFixture({beforeReady(lifecycle) {lifecycle.handle.requestStop(0);}});
  await assert.rejects(f.runHost(), /native-stop-requested/);assert.equal(f.output.length, 0);
  assert.ok(f.events.includes('provider-close'));f.parentStop.close();
});

test('actual source Host late fatal after ordinary signal returns failure despite successful resource cleanup', async () => {
  const f = hostFixture({onReady(lifecycle, parent) {parent.emit('SIGTERM');lifecycle.handle.requestStop(1, 'native-fatal');}});
  assert.equal(await f.runHost(), 1);const stopped = f.output.at(-1);
  assert.equal(stopped.ok, false);assert.equal(stopped.reason, 'dsh-web-host.native-fatal');
  assert.equal(stopped.native_cleanup, 'completed');assert.ok(f.events.includes('provider-close'));f.parentStop.close();
});

test('actual source Host cleanup error preserves checkpoint fact, reports failure and attempts provider close', async () => {
  const f = hostFixture({storeClose() {throw Error('private store path and token');}});
  await assert.rejects(f.runHost(), /private store/);const stopped = f.output.at(-1);
  assert.equal(stopped.ok, false);assert.equal(stopped.release_index_checkpointed, true);
  assert.equal(stopped.reason, 'dsh-web-host.stage-failed');assert.doesNotMatch(JSON.stringify(stopped), /private|token/);
  assert.ok(f.events.includes('provider-close'));f.parentStop.close();
});

test('actual source Host native timeout still closes other owners and retains uncertain overlay ownership', async () => {
  const pending = deferred(), entered = deferred();const f = hostFixture({dispose() {entered.resolve();return pending.promise;}});
  const run = f.runHost();await entered.promise;f.timerRows[0].callback();
  await assert.rejects(run, /native-stop-unconfirmed/);
  assert.ok(f.events.includes('store-close'));assert.ok(f.events.includes('provider-close'));assert.ok(!f.events.includes('overlay-remove'));
  assert.equal(f.output.at(-1).native_cleanup, 'unconfirmed');assert.equal(f.output.at(-1).ok, false);
  pending.resolve();await tick();f.parentStop.close();
});

test('actual source Host non-cooperative startup stop reaches remaining cleanup before native construction settles', async () => {
  const boot = deferred(), entered = deferred();const f = hostFixture({boot() {entered.resolve();return boot.promise;}});
  const run = f.runHost();await entered.promise;f.parent.emit('SIGTERM');await tick();
  assert.equal(f.timerRows.length, 1);f.timerRows[0].callback();
  await assert.rejects(run, /owner-stopped/);
  assert.ok(f.events.includes('store-close'));assert.ok(f.events.includes('provider-close'));
  assert.ok(!f.events.includes('overlay-remove'));assert.ok(!f.events.includes('workspace'));assert.equal(f.output.length, 0);
  assert.equal(f.diagnostics.failure(Error('unknown')).cleanup_reason, 'dsh-web-host.native-stop-unconfirmed');
  boot.resolve();await tick();assert.equal(f.lifecycle.handle.inspect().phase, 'disposed');f.parentStop.close();
});

// Open Questions: these are source VM fixtures, not installed/native/OS proof.
// Prospective graph closure, actual journal-child exit and non-cooperative
// remaining owners retain their separate NS3/NS4/native qualification work.
