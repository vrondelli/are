import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtempSync, rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {createApprovalBroker, createWindowsClientHost} from '../index.mjs';

const require = createRequire(import.meta.url);
const playwrightRoot = process.env.ARE_PLAYWRIGHT_ROOT, browserPath = process.env.ARE_CHROMIUM;
const options = {skip: !playwrightRoot || !browserPath, timeout: 45_000};
const item = (id, text) => ({id, turn_id: 'stored-turn', role: 'agent', text, truncated: false});
const history = (threadId, messages) => ({schema_version: 'are.codex-windows-client-history/v1', thread_id: threadId,
  messages, has_older: false, truncated: false, authority_effect: 'none'});
function deferred() {let resolve; const promise = new Promise(yes => {resolve = yes;}); return {promise, resolve};}
async function fixture(context) {
  const repositoryRoot = mkdtempSync(join(tmpdir(), 'are-history-browser-'));
  const native = [], pageErrors = [], holds = [];
  let createdCount = 0;
  const rpc = {events: new EventEmitter(), initialize: async () => ({platformFamily: 'unix', platformOs: 'linux', userAgent: 'fixture'}),
    notify: async () => {}, startThread: async () => ({thread: {id: `thread-${String.fromCharCode(65 + createdCount++)}`}, instructionSources: []}),
    request: async (method, params) => {
      native.push(method);
      if (method === 'cyberalchemy/learning/status') return {available: false, mode: 'off', lesson_application_enabled: false, authority_effect: 'none'};
      if (method === 'thread/read' || method === 'thread/resume') return {thread: {id: params.threadId, status: {type: 'idle'}}};
      if (method === 'thread/turns/list') return {data: [], nextCursor: null};
      throw Error('Unexpected model mutation in history fixture');
    }, close: async () => {}};
  const host = createWindowsClientHost({rpc_client: rpc, approval_broker: createApprovalBroker(),
    repository_root: repositoryRoot, assets_directory: resolve(import.meta.dirname, '../client'), port: 0,
    token: 'history-browser-fixture-token'});
  let browser;
  context.after(async () => {for (const hold of holds) hold.resolve(); try {await browser?.close();} finally {
    try {await host.close();} finally {rmSync(repositoryRoot, {recursive: true, force: false});}}});
  const ready = await host.start();
  for (const suffix of ['A', 'B']) {
    const response = await fetch(`${ready.url}api/threads`, {method: 'POST',
      headers: {authorization: `Bearer ${host.token}`, 'content-type': 'application/json'},
      body: JSON.stringify({cwd: repositoryRoot, requestKey: `thread:history-${suffix}`})});
    assert.equal(response.status, 201);
  }
  const {chromium} = require(playwrightRoot);
  browser = await chromium.launch({executablePath: browserPath, headless: true, args: ['--no-sandbox']});
  const page = await browser.newPage();
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.addInitScript(() => {sessionStorage.setItem('are.activeThread', 'thread-A');});
  await page.goto(`${ready.url}#token=${host.token}`);
  await page.locator('#status').getByText('Ready', {exact: true}).waitFor();
  const resume = async threadId => {
    await page.locator('#resume-id').fill(threadId);
    return page.evaluate(() => {window.historyTasks ??= [];
      const index = window.historyTasks.length;
      window.historyTasks.push(document.getElementById('resume-thread').onclick()); return index;});
  };
  const finish = index => page.evaluate(index => window.historyTasks[index], index);
  const hold = () => {const d = deferred(); holds.push(d); return d;};
  const assertNoModelDispatch = () => {
    assert.equal(native.some(method => ['turn/start', 'turn/steer', 'turn/interrupt'].includes(method)), false);
    assert.deepEqual(pageErrors, []);
  };
  return {page, rpc, native, resume, finish, hold, assertNoModelDispatch};
}

for (const oldFailure of [false, true]) test(`older same-thread history ${oldFailure ? 'failure' : 'success'} cannot supersede a newer read`, options, async context => {
  const f = await fixture(context), waiting = f.hold(), entered = deferred();
  let reads = 0;
  await f.page.route('**/api/threads/thread-A/history', async route => {
    const index = reads++;
    if (!index) {entered.resolve(); await waiting.promise;}
    if (!index && oldFailure) return route.fulfill({status: 500, json: {ok: false, reason: 'windows-client.request-failed',
      diagnostic: {schema_version: 'are.hosted-read-diagnostic/v1', classification: 'rpc-timeout',
        rpc_code: 'rpc.request-timeout', reason_codes: [], authority_effect: 'none'}}});
    return route.fulfill({json: {ok: true, value: history('thread-A', [item('shared-agent', index ? 'LATEST_HISTORY' : 'OBSOLETE_HISTORY')])}});
  });
  const old = await f.resume('thread-A'); await entered.promise;
  const current = await f.resume('thread-A'); await f.finish(current);
  waiting.resolve(); await f.finish(old);
  assert.match(await f.page.locator('#messages').textContent(), /LATEST_HISTORY/);
  assert.doesNotMatch(await f.page.locator('#messages').textContent(), /OBSOLETE_HISTORY/);
  assert.equal(await f.page.locator('#history-note').textContent(), 'Recent stored messages');
  assert.doesNotMatch(await f.page.locator('#diagnostics').textContent(), /history-read-unavailable/);
  f.assertNoModelDispatch();
});

test('returning A to B to A cannot admit a reply from the earlier A view', options, async context => {
  const f = await fixture(context), waiting = f.hold(), entered = deferred();
  let readsA = 0;
  await f.page.route('**/api/threads/*/history', async route => {
    const threadId = new URL(route.request().url()).pathname.split('/')[3];
    const firstA = threadId === 'thread-A' && readsA++ === 0;
    if (firstA) {entered.resolve(); await waiting.promise;}
    return route.fulfill({json: {ok: true, value: history(threadId,
      [item('shared-agent', firstA ? 'OBSOLETE_A' : threadId === 'thread-A' ? 'CURRENT_A' : 'CURRENT_B')])}});
  });
  const old = await f.resume('thread-A'); await entered.promise;
  await f.finish(await f.resume('thread-B'));
  await f.finish(await f.resume('thread-A'));
  waiting.resolve(); await f.finish(old);
  assert.equal(await f.page.locator('#thread-label').textContent(), 'thread-A');
  assert.match(await f.page.locator('#messages').textContent(), /CURRENT_A/);
  assert.doesNotMatch(await f.page.locator('#messages').textContent(), /OBSOLETE_A|CURRENT_B/);
  f.assertNoModelDispatch();
});

for (const oldFailure of [false, true]) test(`late navigation ${oldFailure ? 'failure' : 'acknowledgement'} cannot replace the latest selected thread`, options, async context => {
  const f = await fixture(context), waiting = f.hold(), entered = deferred();
  let resumes = 0;
  await f.page.route('**/api/threads/resume', async route => {
    const first = resumes++ === 0;
    if (!first) return route.continue();
    const response = await route.fetch(); entered.resolve(); await waiting.promise;
    if (oldFailure) return route.fulfill({status: 500, json: {ok: false, detail: 'PRIVATE_NAVIGATION_SENTINEL'}});
    return route.fulfill({response});
  });
  await f.page.route('**/api/threads/*/history', route => {
    const threadId = new URL(route.request().url()).pathname.split('/')[3];
    return route.fulfill({json: {ok: true, value: history(threadId, [item('shared-agent', `CURRENT_${threadId}`)])}});
  });
  const old = await f.resume('thread-A'); await entered.promise;
  await f.finish(await f.resume('thread-B'));
  waiting.resolve(); await f.finish(old);
  assert.equal(await f.page.locator('#thread-label').textContent(), 'thread-B');
  assert.equal(await f.page.locator('#status').textContent(), 'Ready');
  assert.match(await f.page.locator('#messages').textContent(), /CURRENT_thread-B/);
  assert.doesNotMatch(await f.page.locator('body').textContent(), /PRIVATE_NAVIGATION_SENTINEL|CURRENT_thread-A/);
  assert.equal(f.native.filter(method => method === 'thread/resume').length, 2);
  f.assertNoModelDispatch();
});

test('stored snapshot cannot overwrite a newer live message for the same item', options, async context => {
  const f = await fixture(context), waiting = f.hold(), entered = deferred();
  await f.page.route('**/api/threads/thread-A/history', async route => {
    entered.resolve(); await waiting.promise;
    return route.fulfill({json: {ok: true, value: history('thread-A', [item('shared-agent', 'OLD_STORED_SNAPSHOT')])}});
  });
  const current = await f.resume('thread-A'); await entered.promise;
  f.rpc.events.emit('notification', {method: 'item/agentMessage/delta', params: {threadId: 'thread-A',
    itemId: 'shared-agent', turnId: 'stored-turn', delta: 'NEW_LIVE_CONTENT'}});
  await f.page.locator('#messages').getByText('NEW_LIVE_CONTENT', {exact: true}).waitFor();
  waiting.resolve(); await f.finish(current);
  assert.match(await f.page.locator('#messages').textContent(), /NEW_LIVE_CONTENT/);
  assert.doesNotMatch(await f.page.locator('#messages').textContent(), /OLD_STORED_SNAPSHOT/);
  f.assertNoModelDispatch();
});

test('history is verified as a complete bounded thread projection before any message is displayed', options, async context => {
  const f = await fixture(context);
  let value;
  await f.page.route('**/api/threads/thread-A/history', route => route.fulfill({json: {ok: true, value}}));
  const privateItem = item('first', 'PRIVATE_HISTORY_SENTINEL');
  const base = () => history('thread-A', [privateItem]);
  const cases = [
    {...base(), thread_id: 'thread-B'}, {...base(), schema_version: 'unexpected/v1'},
    {...base(), authority_effect: 'granted'}, {...base(), hidden_reasoning: 'PRIVATE_HISTORY_SENTINEL'},
    history('thread-A', [privateItem, {...item('second', 'invalid role'), role: 'tool'}]),
    history('thread-A', [privateItem, {...item('second', 'bad'), text: null}]),
    history('thread-A', [privateItem, {...item('second', 'bad'), truncated: 'false'}]),
    history('thread-A', [privateItem, {...item('second', 'bad'), extra: 'PRIVATE_HISTORY_SENTINEL'}]),
    history('thread-A', [privateItem, item('first', 'duplicate')]), history('thread-A', [privateItem, null]),
    history('thread-A', [privateItem, item('second', 'é'.repeat(4097))]),
    history('thread-A', Array.from({length: 81}, (_, index) => item(String(index), 'PRIVATE_HISTORY_SENTINEL'))),
    history('thread-A', Array.from({length: 9}, (_, index) => item(String(index), 'x'.repeat(8192)))),
    {...base(), has_older: true, truncated: false},
  ];
  for (value of cases) {
    await f.finish(await f.resume('thread-A'));
    assert.equal(await f.page.locator('#messages article').count(), 0);
    assert.match(await f.page.locator('#history-note').textContent(), /response could not be verified/);
    assert.doesNotMatch(await f.page.locator('body').textContent(), /PRIVATE_HISTORY_SENTINEL|hidden_reasoning/);
  }
  value = history('thread-A', []);
  await f.finish(await f.resume('thread-A'));
  assert.equal(await f.page.locator('#history-note').textContent(), 'No stored messages yet.');
  value = {...history('thread-A', [item('unicode-boundary', 'é'.repeat(4096))]), has_older: true, truncated: true};
  await f.finish(await f.resume('thread-A'));
  assert.equal(await f.page.locator('#messages article').count(), 1);
  assert.equal(await f.page.locator('#messages .message-body').textContent(), 'é'.repeat(4096));
  assert.match(await f.page.locator('#history-note').textContent(), /bounded recent history/);
  f.assertNoModelDispatch();
});

test('a newly created selected thread is not replaced by an older rejoin acknowledgement', options, async context => {
  const f = await fixture(context), waiting = f.hold(), entered = deferred();
  await f.page.route('**/api/threads/resume', async route => {
    const response = await route.fetch(); entered.resolve(); await waiting.promise;
    return route.fulfill({response});
  });
  const old = await f.resume('thread-A'); await entered.promise;
  await f.page.evaluate(() => document.getElementById('start-thread').onclick());
  assert.equal(await f.page.locator('#thread-label').textContent(), 'thread-C');
  waiting.resolve(); await f.finish(old);
  assert.equal(await f.page.locator('#thread-label').textContent(), 'thread-C');
  assert.equal(await f.page.locator('#status').textContent(), 'Ready');
  assert.equal(await f.page.locator('#history-note').textContent(), 'No stored messages yet.');
  assert.equal(await f.page.locator('#pending-thread-note').textContent(), '');
  f.assertNoModelDispatch();
});

test('a current rejoin response cannot select a thread other than the requested identity', options, async context => {
  const f = await fixture(context);
  await f.page.route('**/api/threads/resume', async route => {
    const response = await route.fetch(), body = await response.json();
    body.value.thread.id = 'thread-A';
    return route.fulfill({json: body});
  });
  await f.finish(await f.resume('thread-B'));
  assert.equal(await f.page.locator('#thread-label').textContent(), 'thread-A');
  assert.equal(await f.page.locator('#status').textContent(), 'Thread rejoin response could not be verified.');
  assert.equal(await f.page.locator('#messages article').count(), 0);
  f.assertNoModelDispatch();
});
