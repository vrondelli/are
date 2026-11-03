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

test('served operator UI explains failed runtime/history reads, refuses fabricated detail and recovers without sending', {
  skip: !playwrightRoot || !browserPath, timeout: 45_000,
}, async context => {
  const repositoryRoot = mkdtempSync(join(tmpdir(), 'are-read-diagnostic-browser-'));
  const nativeCalls = [], posts = [], pageErrors = [];
  let failure = null;
  const rpc = {events: new EventEmitter(), initialize: async () => ({platformFamily: 'unix', platformOs: 'linux', userAgent: 'fixture'}),
    notify: async () => {}, startThread: async () => ({thread: {id: 'diagnostic-owned-thread'}, instructionSources: []}),
    request: async (method, params) => {
      if (method === 'cyberalchemy/learning/status') return {available: false, mode: 'off', lesson_application_enabled: false, authority_effect: 'none'};
      nativeCalls.push(method);
      if (method === 'thread/read') return {thread: {id: params.threadId, status: {type: 'idle'}}};
      if (method === 'thread/turns/list') {if (failure) throw failure; return {data: [], nextCursor: null};}
      throw Error('No mutating native method is permitted in this diagnostic fixture');
    }, close: async () => {}};
  const host = createWindowsClientHost({rpc_client: rpc, approval_broker: createApprovalBroker(),
    repository_root: repositoryRoot, assets_directory: resolve(import.meta.dirname, '../client'),
    port: 0, token: 'read-diagnostic-fixture-token'});
  let browser;
  context.after(async () => {try {await browser?.close();} finally {try {await host.close();}
    finally {rmSync(repositoryRoot, {recursive: true, force: false});}}});
  const ready = await host.start();
  const created = await fetch(`${ready.url}api/threads`, {method: 'POST',
    headers: {authorization: `Bearer ${host.token}`, 'content-type': 'application/json'},
    body: JSON.stringify({cwd: repositoryRoot, requestKey: 'thread:read-diagnostic'})});
  assert.equal(created.status, 201);
  const {chromium} = require(playwrightRoot);
  browser = await chromium.launch({executablePath: browserPath, headless: true, args: ['--no-sandbox']});
  const page = await browser.newPage();
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('request', request => {if (request.method() !== 'GET') posts.push(new URL(request.url()).pathname);});
  for (const [error, explanation] of [
    [new AppServerRpcError('rpc.request-timeout', 'PRIVATE_UI_SENTINEL'), /host read timed out/],
    [new AppServerRpcError('rpc.transport-exited', 'PRIVATE_UI_SENTINEL'), /host connection was lost/],
    [new AppServerRpcError('rpc.response-error', 'PRIVATE_UI_SENTINEL', {code: -32103,
      data: {reason_codes: ['gateway.turn-history-not-durable']}}), /ARE refused the host read/],
    [new Error('windows-client.runtime-response-invalid'), /response could not be verified/],
    [new Error('PRIVATE_UI_SENTINEL'), /host read failed/],
  ]) {
    await page.goto('about:blank');
    failure = error;
    await page.goto(`${ready.url}#token=${host.token}`);
    await page.waitForFunction(() => /Turn state (uncertain|unavailable)/.test(document.getElementById('status').textContent));
    assert.match(await page.locator('#status').textContent(), explanation);
    assert.match(await page.locator('#history-note').textContent(), explanation);
    assert.match(await page.locator('#diagnostics').textContent(), /runtime-read-unavailable/);
    assert.doesNotMatch(await page.locator('body').textContent(), /PRIVATE_UI_SENTINEL/);
    await page.locator('#prompt').fill('This prompt must not be sent while reads fail');
    assert.equal(await page.locator('#send').isDisabled(), true);
    assert.equal(await page.locator('#interrupt').isDisabled(), true);
    await page.locator('#composer').evaluate(form => form.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true})));
    assert.deepEqual(posts, []);
  }
  failure = null;
  let malformed;
  const diagnostic = {schema_version: 'are.hosted-read-diagnostic/v1', classification: 'rpc-timeout',
    rpc_code: 'rpc.request-timeout', reason_codes: [], authority_effect: 'none'};
  await page.route('**/api/threads/diagnostic-owned-thread/runtime', route => {
    if (malformed === 'network-loss') return route.abort('failed');
    if (malformed === 'invalid-json') return route.fulfill({status: 500, contentType: 'application/json', body: 'PRIVATE_UI_SENTINEL malformed JSON'});
    return route.fulfill({status: 500, json: {ok: false,
      reason: malformed === 'crossed-envelope' ? 'windows-client.unexpected' : 'windows-client.request-failed',
      detail: 'PRIVATE_UI_SENTINEL', diagnostic: malformed === 'extra-key' ? {...diagnostic, detail: 'PRIVATE_UI_SENTINEL'}
        : malformed === 'wrong-authority' ? {...diagnostic, authority_effect: 'granted'} : diagnostic}});
  });
  for (malformed of ['extra-key', 'wrong-authority', 'crossed-envelope', 'invalid-json', 'network-loss']) {
    await page.goto('about:blank');
    await page.goto(`${ready.url}#token=${host.token}`);
    await page.waitForFunction(() => /Turn state (uncertain|unavailable)/.test(document.getElementById('status').textContent));
    assert.match(await page.locator('#status').textContent(), /failure could not be verified/, malformed);
    assert.doesNotMatch(await page.locator('body').textContent(), /PRIVATE_UI_SENTINEL|safe-to-resend|granted/);
    assert.equal(await page.locator('#send').isDisabled(), true);
  }
  await page.unroute('**/api/threads/diagnostic-owned-thread/runtime');
  await page.reload();
  await page.locator('#status').getByText('Ready', {exact: true}).waitFor();
  await page.locator('#prompt').fill('Only a verified idle state enables this prompt');
  assert.equal(await page.locator('#send').isEnabled(), true);
  assert.match(await page.locator('#history-note').textContent(), /No stored messages yet/);
  assert.deepEqual(posts, []);
  assert.equal(nativeCalls.some(method => ['turn/start', 'turn/steer', 'turn/interrupt', 'thread/resume'].includes(method)), false);
  assert.deepEqual(pageErrors, []);
});
