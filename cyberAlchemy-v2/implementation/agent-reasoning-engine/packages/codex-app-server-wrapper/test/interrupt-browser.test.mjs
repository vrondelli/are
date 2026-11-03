import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtempSync, rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {AppServerRpcError, createApprovalBroker, createWindowsClientHost} from '../index.mjs';

const require = createRequire(import.meta.url);
const playwrightRoot = process.env.ARE_PLAYWRIGHT_ROOT, browserPath = process.env.ARE_CHROMIUM;
const options = {skip: !playwrightRoot || !browserPath, timeout: 30_000};
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {resolve = yes; reject = no;});
  return {promise, resolve, reject};
}
async function fixture(context, {finiteStream = false} = {}) {
  const repositoryRoot = mkdtempSync(join(tmpdir(), 'are-interrupt-browser-'));
  const state = {active: true, turnId: 'turn-one', readsFail: false, interrupts: [], native: [], pageErrors: []};
  const pending = deferred(), entered = deferred();
  const rpc = {events: new EventEmitter(), initialize: async () => ({platformFamily: 'unix', platformOs: 'linux', userAgent: 'fixture'}),
    notify: async () => {}, startThread: async () => ({thread: {id: 'stop-owned-thread'}, instructionSources: []}),
    request: async (method, params) => {
      state.native.push(method);
      if (method === 'cyberalchemy/learning/status') return {available: false, mode: 'off', lesson_application_enabled: false, authority_effect: 'none'};
      if (method === 'thread/read') return {thread: {id: params.threadId, status: {type: state.active ? 'active' : 'idle'}}};
      if (method === 'thread/turns/list') {
        if (state.readsFail) throw new AppServerRpcError('rpc.request-timeout', 'PRIVATE_STOP_SENTINEL');
        return {data: state.active ? [{id: state.turnId, status: 'inProgress'}] : [], nextCursor: null};
      }
      if (method === 'turn/interrupt') {state.interrupts.push(params); entered.resolve(); return pending.promise;}
      throw Error('Unexpected mutating native RPC in stop fixture');
    }, close: async () => {}};
  const host = createWindowsClientHost({rpc_client: rpc, approval_broker: createApprovalBroker(),
    repository_root: repositoryRoot, assets_directory: resolve(import.meta.dirname, '../client'),
    port: 0, token: 'interrupt-browser-fixture-token'});
  let browser;
  context.after(async () => {pending.resolve({}); try {await browser?.close();} finally {try {await host.close();}
    finally {rmSync(repositoryRoot, {recursive: true, force: false});}}});
  const ready = await host.start();
  const created = await fetch(`${ready.url}api/threads`, {method: 'POST',
    headers: {authorization: `Bearer ${host.token}`, 'content-type': 'application/json'},
    body: JSON.stringify({cwd: repositoryRoot, requestKey: 'thread:interrupt-fixture'})});
  assert.equal(created.status, 201);
  const {chromium} = require(playwrightRoot);
  browser = await chromium.launch({executablePath: browserPath, headless: true, args: ['--no-sandbox']});
  const page = await browser.newPage();
  page.on('pageerror', error => state.pageErrors.push(error.message));
  await page.addInitScript(() => {
    const original = window.fetch;
    window.stopProbe = {posts: [], runtimeReads: 0};
    window.fetch = (input, init) => {
      const path = new URL(input, location.href).pathname;
      if (path === '/api/turns/interrupt') window.stopProbe.posts.push(JSON.parse(init.body));
      if (path.endsWith('/runtime')) window.stopProbe.runtimeReads += 1;
      return original(input, init);
    };
  });
  if (finiteStream) await page.route('**/api/events?after=*', route => route.fulfill({status: 200,
    contentType: 'text/event-stream', body: `data: ${JSON.stringify({sequence: 1, kind: 'app-server-notification',
      payload: {method: 'turn/started', params: {threadId: 'stop-owned-thread', turn: {id: 'turn-one'}}}})}\n\n`}));
  await page.goto(`${ready.url}#token=${host.token}`);
  if (finiteStream) await page.locator('#status').getByText('Connection uncertain', {exact: false}).waitFor();
  else await page.waitForFunction(() => !document.getElementById('interrupt').disabled);
  return {state, rpc, pending, entered, page};
}

test('disconnected stop control cannot be bypassed by invoking its DOM handler', options, async context => {
  const f = await fixture(context, {finiteStream: true});
  assert.equal(await f.page.locator('#interrupt').isDisabled(), true);
  await f.page.evaluate(() => {void document.getElementById('interrupt').onclick();});
  assert.equal(await f.page.evaluate(() => window.stopProbe.posts.length), 0);
  assert.deepEqual(f.state.interrupts, []);
  assert.deepEqual(f.state.pageErrors, []);
});

test('stop acknowledgement is deduplicated and read back, not treated as completion', options, async context => {
  const f = await fixture(context);
  const reads = await f.page.evaluate(() => window.stopProbe.runtimeReads);
  await f.page.evaluate(() => {window.stopRequests = [document.getElementById('interrupt').onclick(),
    document.getElementById('interrupt').onclick()];});
  await f.entered.promise;
  assert.equal(await f.page.evaluate(() => window.stopProbe.posts.length), 1);
  assert.equal(await f.page.locator('#interrupt').isDisabled(), true);
  assert.equal(await f.page.locator('#steer').isDisabled(), true);
  f.pending.resolve({});
  await f.page.evaluate(() => Promise.all(window.stopRequests));
  assert.deepEqual(f.state.interrupts, [{threadId: 'stop-owned-thread', turnId: 'turn-one'}]);
  assert.ok(await f.page.evaluate(() => window.stopProbe.runtimeReads) > reads);
  assert.match(await f.page.locator('#status').textContent(), /still active/);
  assert.equal(await f.page.locator('#send').isDisabled(), true);
  f.state.active = false;
  f.rpc.events.emit('notification', {method: 'turn/completed', params: {threadId: 'stop-owned-thread',
    turn: {id: 'turn-one', status: 'interrupted', items: []}}});
  await f.page.locator('#status').getByText('Ready', {exact: true}).waitFor();
  await f.page.locator('#prompt').fill('A new explicitly entered request');
  assert.equal(await f.page.locator('#send').isEnabled(), true);
  assert.equal(await f.page.locator('#interrupt').isDisabled(), true);
  assert.equal(f.state.native.some(method => ['turn/start', 'turn/steer', 'thread/resume'].includes(method)), false);
  assert.deepEqual(f.state.pageErrors, []);
});

test('lost stop response with failed read-back stays uncertain without retry or raw errors', options, async context => {
  const f = await fixture(context);
  await f.page.route('**/api/turns/interrupt', async route => {await route.fetch(); await route.abort('failed');});
  await f.page.evaluate(() => {window.stopRequest = document.getElementById('interrupt').onclick();});
  await f.entered.promise;
  f.state.readsFail = true;
  f.pending.resolve({});
  await f.page.evaluate(() => window.stopRequest);
  assert.match(await f.page.locator('#status').textContent(), /host read timed out/);
  assert.equal(await f.page.locator('#interrupt').isDisabled(), true);
  assert.equal(await f.page.locator('#steer').isDisabled(), true);
  assert.equal(await f.page.locator('#send').isDisabled(), true);
  await f.page.evaluate(() => document.getElementById('interrupt').onclick());
  assert.equal(await f.page.evaluate(() => window.stopProbe.posts.length), 1);
  assert.equal(f.state.interrupts.length, 1);
  assert.doesNotMatch(await f.page.locator('body').textContent(), /PRIVATE_STOP_SENTINEL/);
  await f.page.unroute('**/api/turns/interrupt');
  f.state.readsFail = false;
  await f.page.reload();
  await f.page.waitForFunction(() => !document.getElementById('interrupt').disabled);
  assert.equal(f.state.interrupts.length, 1, 'Reload must not resend the stop request');
  assert.equal(f.state.native.some(method => ['turn/start', 'turn/steer', 'thread/resume'].includes(method)), false);
  assert.deepEqual(f.state.pageErrors, []);
});

test('late stop failure cannot overwrite a newer turn or leak raw diagnostic detail', options, async context => {
  const f = await fixture(context);
  await f.page.evaluate(() => {window.stopRequest = document.getElementById('interrupt').onclick();});
  await f.entered.promise;
  f.state.active = false;
  f.rpc.events.emit('notification', {method: 'turn/completed', params: {threadId: 'stop-owned-thread',
    turn: {id: 'turn-one', status: 'interrupted', items: []}}});
  await f.page.locator('#status').getByText('Ready', {exact: true}).waitFor();
  f.state.active = true; f.state.turnId = 'turn-two';
  f.rpc.events.emit('notification', {method: 'turn/started', params: {threadId: 'stop-owned-thread', turn: {id: 'turn-two'}}});
  await f.page.locator('#status').getByText('Working', {exact: true}).waitFor();
  const reads = await f.page.evaluate(() => window.stopProbe.runtimeReads);
  f.pending.reject(Error('PRIVATE_STOP_SENTINEL'));
  await f.page.evaluate(() => window.stopRequest);
  assert.equal(await f.page.locator('#status').textContent(), 'Working');
  assert.equal(await f.page.locator('#interrupt').isEnabled(), true);
  assert.equal(await f.page.evaluate(() => window.stopProbe.runtimeReads), reads,
    'A late stop response must not initiate verification for the newer turn');
  assert.doesNotMatch(await f.page.locator('body').textContent(), /PRIVATE_STOP_SENTINEL/);
  assert.deepEqual(f.state.interrupts, [{threadId: 'stop-owned-thread', turnId: 'turn-one'}]);
  assert.equal(f.state.native.some(method => ['turn/start', 'turn/steer', 'thread/resume'].includes(method)), false);
  assert.deepEqual(f.state.pageErrors, []);
});

test('failed stop acknowledgement with verified active read-back reports uncertainty, not rejection', options, async context => {
  const f = await fixture(context);
  const reads = await f.page.evaluate(() => window.stopProbe.runtimeReads);
  await f.page.evaluate(() => {window.stopRequest = document.getElementById('interrupt').onclick();});
  await f.entered.promise;
  f.pending.reject(Error('PRIVATE_STOP_SENTINEL'));
  await f.page.evaluate(() => window.stopRequest);
  assert.match(await f.page.locator('#status').textContent(), /Stop outcome uncertain.*still reports an active turn/);
  assert.match(await f.page.locator('#diagnostics').textContent(), /interrupt-outcome-unverified/);
  assert.doesNotMatch(await f.page.locator('body').textContent(), /PRIVATE_STOP_SENTINEL|Stop rejected|Turn stopped/);
  assert.ok(await f.page.evaluate(() => window.stopProbe.runtimeReads) > reads);
  assert.equal(await f.page.locator('#interrupt').isEnabled(), true);
  assert.equal(await f.page.locator('#send').isDisabled(), true);
  assert.deepEqual(f.state.interrupts, [{threadId: 'stop-owned-thread', turnId: 'turn-one'}]);
  assert.equal(f.state.native.some(method => ['turn/start', 'turn/steer', 'thread/resume'].includes(method)), false);
  assert.deepEqual(f.state.pageErrors, []);
});
