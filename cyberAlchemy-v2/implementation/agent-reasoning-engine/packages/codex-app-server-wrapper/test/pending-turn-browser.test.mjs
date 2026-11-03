import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtempSync, rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {createApprovalBroker, createUserInputBroker, createWindowsClientHost} from '../index.mjs';

const require = createRequire(import.meta.url);
const playwrightRoot = process.env.ARE_PLAYWRIGHT_ROOT, browserPath = process.env.ARE_CHROMIUM;
const pending = {schema_version: 'are.codex-client-pending-turn/v2', thread_id: 'fixture-owned-thread',
  request_key: 'turn:00000000-0000-0000-0000-000000000001', text_digest: 'a'.repeat(64),
  request_binding_digest: 'b'.repeat(64), created_at: '2026-10-09T00:00:00.000Z'};
const accepted = {schema_version: 'are.codex-client-accepted-turn/v2', thread_id: pending.thread_id,
  request_key: pending.request_key, text_digest: pending.text_digest, request_binding_digest: pending.request_binding_digest,
  turn_id: 'fixture-accepted-turn', accepted_at: '2026-10-09T00:01:00.000Z'};

test('served hosted client preserves conflicting pending identity and blocks mutations until startup recovery verifies', {
  skip: !playwrightRoot || !browserPath,
  timeout: 45_000,
}, async context => {
  const repositoryRoot = mkdtempSync(join(tmpdir(), 'are-pending-turn-browser-'));
  const rpcCalls = [], posts = [], pageErrors = [];
  const rpc = {events: new EventEmitter(), initialize: async () => ({platformFamily: 'unix', platformOs: 'linux', userAgent: 'fixture'}),
    notify: async () => {}, request: async method => {
      if (method === 'cyberalchemy/learning/status') return {available: false, mode: 'off', lesson_application_enabled: false, authority_effect: 'none'};
      rpcCalls.push(method); throw Error('No mutation or native call is expected in this browser fixture');
    }, close: async () => {}};
  const host = createWindowsClientHost({rpc_client: rpc, approval_broker: createApprovalBroker(),
    user_input_broker: createUserInputBroker(), repository_root: repositoryRoot,
    assets_directory: resolve(import.meta.dirname, '../client'), port: 0, token: 'pending-turn-browser-fixture-token'});
  let browser;
  context.after(async () => {try {await browser?.close();} finally {try {await host.close();}
    finally {rmSync(repositoryRoot, {recursive: true, force: false});}}});
  const {chromium} = require(playwrightRoot);
  browser = await chromium.launch({executablePath: browserPath, headless: true, args: ['--no-sandbox']});
  const ready = await host.start(), page = await browser.newPage();
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('request', request => {if (request.method() !== 'GET') posts.push(new URL(request.url()).pathname);});
  await page.addInitScript(entry => sessionStorage.setItem('are.pendingTurn.v1', JSON.stringify(entry)), pending);
  let mode = 'crossed-binding';
  await page.route('**/api/state', async route => {
    const response = await route.fetch(), payload = await response.json();
    payload.value.thread_ids = [pending.thread_id];
    payload.value.pending_turn = mode === 'malformed-pending' ? {invalid: true}
      : mode === 'pending-and-accepted' ? pending : null;
    const receipt = mode === 'crossed-binding' ? {...accepted, request_binding_digest: 'c'.repeat(64)}
      : mode === 'missing-binding' ? (() => {const {request_binding_digest, ...old} = accepted;
        return {...old, schema_version: 'are.codex-client-accepted-turn/v1'};})() : accepted;
    payload.value.accepted_turn_results = [receipt]; payload.value.last_turn_result = receipt;
    await route.fulfill({response, json: payload});
  });
  await page.route('**/api/threads/fixture-owned-thread/rejoin-check', route => route.fulfill({json: {ok: true,
    value: {thread_id: pending.thread_id, requires_resume: false, authority_effect: 'none'}}}));
  await page.route('**/api/threads/fixture-owned-thread/history', route => route.fulfill({json: {ok: true,
    value: {messages: [], truncated: false}}}));
  await page.route('**/api/threads/fixture-owned-thread/runtime', route => route.fulfill({json: {ok: true,
    value: {schema_version: 'are.codex-windows-client-runtime/v1', thread_id: pending.thread_id,
      disposition: 'idle', host_status: 'idle', turn_id: null, turn_status: null,
      verification_source: 'fixture-not-native', authority_effect: 'none'}}}));
  for (mode of ['crossed-binding', 'missing-binding', 'malformed-pending', 'pending-and-accepted']) {
    await page.goto(`${ready.url}#token=${host.token}`);
    await page.waitForFunction(() => /conflicts|invalid/.test(document.getElementById('status').textContent));
    assert.equal(await page.evaluate(() => sessionStorage.getItem('are.pendingTurn.v1')), JSON.stringify(pending), mode);
    assert.equal(await page.locator('#send').isDisabled(), true, mode);
    assert.equal(await page.locator('#start-thread').isDisabled(), true, mode);
    assert.equal(await page.locator('#resume-thread').isDisabled(), true, mode);
    assert.deepEqual(posts, [], mode);
  }
  mode = 'matching-binding';
  await page.reload();
  await page.locator('#status').getByText('Ready', {exact: true}).waitFor();
  assert.equal(await page.evaluate(() => sessionStorage.getItem('are.pendingTurn.v1')), null);
  assert.equal(await page.locator('#start-thread').isEnabled(), true);
  assert.equal(await page.locator('#resume-thread').isEnabled(), true);
  assert.deepEqual(posts, []);
  assert.deepEqual(rpcCalls, []);
  assert.deepEqual(pageErrors, []);
});
