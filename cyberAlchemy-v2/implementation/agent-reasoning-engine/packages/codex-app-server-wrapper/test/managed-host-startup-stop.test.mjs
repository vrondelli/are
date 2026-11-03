import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {EventEmitter, once} from 'node:events';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createManagedHostStopSignal} from '../src/managed-companion-lifecycle.mjs';
import {isManagedStopMessage, runManagedSession} from '../bin/are-managed-session.mjs';
import {createDshHostStartupDiagnostics, runDshWebHost} from '../../dsh-gateway-backend-adapter/bin/are-dsh-web-host.mjs';

const stopMessage = {schema_version: 'are.managed-session-stop/v1'};
const connected = () => Object.assign(new EventEmitter(), {connected: true, send() {}});
const counts = () => ['SIGINT', 'SIGTERM', 'disconnect', 'message'].map(k => process.listenerCount(k));

test('already-disconnected IPC parent refuses admission, standalone false does not invent a parent', async () => {
  const parent = connected(); parent.connected = false;
  const owner = createManagedHostStopSignal(parent, {isStopMessage: isManagedStopMessage});
  assert.equal(await owner.stopped, 'parent-disconnected');
  assert.throws(owner.assertRunning, /owner-stopped/); owner.close();
  assert.deepEqual(parent.eventNames(), []);
  const standalone = Object.assign(new EventEmitter(), {connected: false});
  const direct = createManagedHostStopSignal(standalone); direct.assertRunning();
  assert.equal(standalone.listenerCount('disconnect'), 0); direct.close();
});

test('private stop is captured before readiness, first cause wins and close preserves unrelated listeners', async () => {
  const parent = connected(); const unrelated = () => {}; parent.on('message', unrelated);
  const owner = createManagedHostStopSignal(parent, {isStopMessage: isManagedStopMessage});
  parent.emit('message', {...stopMessage, force: true}); owner.assertRunning();
  parent.emit('message', stopMessage); parent.emit('disconnect'); parent.emit('SIGINT');
  assert.equal(await owner.stopped, 'signal'); assert.throws(owner.assertRunning, /owner-stopped/);
  owner.close(); owner.close(); assert.deepEqual(parent.listeners('message'), [unrelated]);
  parent.off('message', unrelated); assert.deepEqual(parent.eventNames(), []);
});

test('stop protocol refuses inherited, getter and symbol fields without invoking getters', () => {
  let calls = 0;
  assert.equal(isManagedStopMessage(Object.create(stopMessage)), false);
  assert.equal(isManagedStopMessage(Object.defineProperty({}, 'schema_version', {enumerable: true,
    get() {calls++; return stopMessage.schema_version;}})), false);
  assert.equal(isManagedStopMessage({...stopMessage, [Symbol('hidden')]: true}), false);
  assert.equal(calls, 0);
});

test('stop beside a resolved readiness promise cannot become positive admission', async () => {
  const parent = connected(); const owner = createManagedHostStopSignal(parent);
  try {
    const ready = owner.wait(Promise.resolve('ready'));
    parent.emit('SIGTERM'); await assert.rejects(ready, /owner-stopped/);
    await assert.rejects(owner.wait(Promise.resolve('late-ready')), /owner-stopped/);
  } finally {owner.close();}
});

test('pending read-only readiness is interrupted without admitting another consumer', async () => {
  const parent = connected(); const owner = createManagedHostStopSignal(parent);
  let admitted = false;
  const startup = owner.wait(new Promise(() => {})).then(() => {admitted = true;});
  parent.emit('disconnect'); await assert.rejects(startup, /owner-stopped/);
  assert.equal(admitted, false); owner.close();
});

test('resource construction retains its late result for cleanup, never races away', async () => {
  const parent = connected(); const owner = createManagedHostStopSignal(parent);
  let finish, resource, closed = false, nextConsumer = false;
  const constructing = new Promise(resolve => {finish = resolve;});
  const startup = (async () => {
    try {resource = await constructing; owner.assertRunning(); nextConsumer = true;}
    finally {await resource?.close(); owner.close();}
  })();
  parent.emit('SIGTERM'); assert.equal(closed, false);
  finish({close: async () => {closed = true;}});
  await assert.rejects(startup, /owner-stopped/);
  assert.equal(closed, true); assert.equal(nextConsumer, false);
});

test('Codex entry captures signal during option validation before preflight or native launch', async () => {
  const before = counts(); let inspected = false;
  const options = new Proxy({}, {ownKeys() {inspected = true; process.emit('SIGTERM'); return [];}});
  await assert.rejects(runManagedSession(null, {write() {assert.fail('no ready record');}}, options), error => {
    assert.deepEqual(error.record, {schema_version: 'are.managed-session-start-interrupted/v1', ok: false,
      reason: 'managed-session.owner-stopped', stop_reason: 'signal', cleanup_status: 'not-started',
      cleanup_reason: null, authority_effect: 'none'});return /owner-stopped/.test(error.message);
  });
  assert.equal(inspected, true); assert.deepEqual(counts(), before);
});

test('both owner entries remove early listeners when argument validation fails', async () => {
  const before = counts();
  await assert.rejects(runManagedSession(null, {write() {assert.fail('no ready record');}}));
  assert.deepEqual(counts(), before);
  let captured = false;
  const input = new Proxy({}, {get() {
    captured = process.listenerCount('SIGTERM') === before[1] + 1;
    throw Error('private failed arguments');
  }});
  const token = process.env.ARE_GATEWAY_PROVIDER_TOKEN;
  try {await assert.rejects(runDshWebHost(input, {write() {assert.fail('no ready record');}}));}
  finally {
    if (token === undefined) delete process.env.ARE_GATEWAY_PROVIDER_TOKEN;
    else process.env.ARE_GATEWAY_PROVIDER_TOKEN = token;
  }
  assert.equal(captured, true); assert.deepEqual(counts(), before);
});

test('DSH reports a content-free owner-stop reason without exposing an arbitrary failure payload', () => {
  const diagnostics = createDshHostStartupDiagnostics({output: {write() {}}, now: () => 0});
  diagnostics.enter('validating-arguments');
  assert.equal(diagnostics.failure(Error('managed-session.owner-stopped')).reason, 'managed-session.owner-stopped');
  const unknown = createDshHostStartupDiagnostics({output: {write() {}}, now: () => 0});
  assert.equal(unknown.failure(Error('private payload')).reason, 'dsh-web-host.stage-failed');
});

test('DSH entry distinguishes an interrupted early start and retains content-free cleanup status', async () => {
  const before = counts(), token = process.env.ARE_GATEWAY_PROVIDER_TOKEN;
  const input = new Proxy({}, {get() {process.emit('SIGTERM');throw Error('managed-session.owner-stopped');}});
  try {
    await assert.rejects(runDshWebHost(input, {write() {assert.fail('no ready record');}}), error => {
      assert.equal(error.record.schema_version, 'are.dsh-web-host-start-interrupted/v1');
      assert.equal(error.record.stop_reason, 'signal');assert.equal(error.record.cleanup_status, 'not-started');
      assert.equal(error.record.authority_effect, 'none');return true;
    });
  } finally {
    if (token === undefined) delete process.env.ARE_GATEWAY_PROVIDER_TOKEN;else process.env.ARE_GATEWAY_PROVIDER_TOKEN = token;
  }
  assert.deepEqual(counts(), before);
});

for (const mode of ['message', 'disconnect']) test(`real disposable Node IPC captures ${mode} during delayed construction`, {timeout: 10000}, async () => {
  const helper = new URL('../src/managed-companion-lifecycle.mjs', import.meta.url).href;
  const script = `import{createManagedHostStopSignal}from${JSON.stringify(helper)};
    const owner=createManagedHostStopSignal(process,{isStopMessage:m=>m?.schema_version==='are.managed-session-stop/v1'});
    let resource;process.send({kind:'constructing'});try{
      resource=await owner.stopped.then(()=>({close:async()=>{process.stdout.write('closed\\n');}}));
      owner.assertRunning();process.stdout.write('unexpected-ready\\n');
    }catch(e){process.stdout.write(e.message+'\\n');}finally{await resource?.close();owner.close();if(process.connected)process.disconnect();}`;
  const child = spawn(process.execPath, ['--input-type=module', '--eval', script], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
  });
  let stdout = '', stderr = ''; child.stdout.on('data', x => {stdout += x;});child.stderr.on('data', x => {stderr += x;});
  const exited = once(child, 'exit');
  try {
    const [message] = await once(child, 'message'); assert.equal(message.kind, 'constructing');
    if (mode === 'message') await new Promise((resolve, reject) => child.send(stopMessage, error => error ? reject(error) : resolve()));
    else child.disconnect();
    const [status] = await exited; assert.equal(status, 0, stderr);
    assert.match(stdout, /owner-stopped\nclosed\n/); assert.doesNotMatch(stdout, /unexpected-ready/);
  } finally {if (child.exitCode === null && child.signalCode === null) {child.kill('SIGKILL'); await exited;}}
});

test('owning source retains constructors and gates later resources and final ready', () => {
  const codex = readFileSync(new URL('../bin/are-managed-session.mjs', import.meta.url), 'utf8');
  const dsh = readFileSync(new URL('../../dsh-gateway-backend-adapter/bin/are-dsh-web-host.mjs', import.meta.url), 'utf8');
  assert.ok(codex.indexOf('const parentStop = createManagedHostStopSignal') < codex.indexOf('await loadManagedSessionHostOptions(input)'));
  assert.match(codex, /await providerLifetime\.start\(\);\s*parentStop\.assertRunning\(\)/);
  assert.match(codex, /parentStop\.assertRunning\(\);\s*gateway = launch/);
  assert.match(codex, /parentStop\.assertRunning\(\);\s*client = launch/);
  assert.match(codex, /const gatewayReady = await parentStop\.wait/);
  assert.match(codex, /const clientReady = await parentStop\.wait/);
  assert.doesNotMatch(codex, /const signal = new Promise/);
  assert.ok(dsh.indexOf('const parentStop = createManagedHostStopSignal') < dsh.indexOf('runDshWebHostLifecycle(makeInput()'));
  const adoption = readFileSync(new URL('../../dsh-gateway-backend-adapter/src/native-host-adoption.mjs', import.meta.url),'utf8');
  assert.match(dsh, /const nativeAdoption = createDshNativeHostAdoption\(\{parentStop\}\)/);
  assert.match(dsh, /const assertHostRunning = \(\) => nativeAdoption\.assertRunning\(\)/);
  assert.match(adoption, /const assertRunning = \(\) => \{\s*parentStop\.assertRunning\(\)/);
  assert.match(dsh, /patchDir = await mkdtemp[^;]+;\s*assertHostRunning\(\)/);
  assert.match(dsh, /store = await createDshWebGatewayJournalWorker\([\s\S]+?\n  \}\);\s*assertHostRunning\(\)/);
  assert.match(dsh, /host = await nativeAdoption\.construct\(runProfile/);
  assert.match(adoption, /runProfile\(\{\.\.\.options, areOwnerLifecycle: contract\}\)/);
  assert.doesNotMatch(dsh, /parentStop\.wait\(runProfile/);
  assert.match(dsh, /assertHostRunning\(\);\s*providerLifetime\.assertReady\(\);\s*companion\?\.assertReady\(\);\s*output\.write/);
  assert.match(dsh, /settleDshHostCleanup\(\[/);
  const closeStart=dsh.indexOf('settleDshHostCleanup([');
  assert.ok(closeStart>=0);
  assert.ok(dsh.indexOf('companion?.close()',closeStart)<dsh.indexOf('providerLifetime.close()',closeStart));
});

// Open Questions: actual native/GUI acceptance, pinned native startup force-exit
// handlers and non-cooperative constructors stay unverified. Node IPC and
// source selectors are not actual Codex/DSH native integration evidence.
