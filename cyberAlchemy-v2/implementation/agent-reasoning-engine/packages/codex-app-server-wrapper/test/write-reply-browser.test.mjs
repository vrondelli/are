import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {mkdtempSync, rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {createApprovalBroker, createWindowsClientHost} from '../index.mjs';

const require = createRequire(import.meta.url);
const options = {skip: !process.env.ARE_PLAYWRIGHT_ROOT || !process.env.ARE_CHROMIUM, timeout: 45_000};
const original = 'Please make the answer clearer.';
function deferred() {let resolve; const promise = new Promise(yes => {resolve = yes;}); return {promise, resolve};}
async function fixture(context, {active = false} = {}) {
  const repositoryRoot = mkdtempSync(join(tmpdir(), 'are-write-reply-browser-'));
  const calls = [], errors = [], holds = [];
  let count = 0, pendingItem = null;
  const runtime = {active, turnId: 'steer-turn-A'};
  const rpc = {events: new EventEmitter(), initialize: async () => ({platformFamily: 'unix', platformOs: 'linux', userAgent: 'fixture'}),
    notify: async () => {}, startThread: async () => ({thread: {id: `thread-${String.fromCharCode(65 + count++)}`}, instructionSources: []}),
    request: async (method, params) => {
      calls.push({method, params});
      if (method === 'cyberalchemy/learning/status') return {available: true, mode: 'apply-scoped', lesson_application_enabled: true, authority_effect: 'none'};
      if (method === 'thread/read' || method === 'thread/resume') return {thread: {id: params.threadId, status: {type: runtime.active ? 'active' : 'idle'}}};
      if (method === 'thread/turns/list') return {data: runtime.active ? [{id: runtime.turnId, status: 'inProgress'}] : [], nextCursor: null};
      if (method === 'turn/start') return {turn: {id: 'submitted-turn-A'}};
      if (method === 'cyberalchemy/learning/submitFeedback') {
        pendingItem = {feedback_id: params.feedbackId, text_digest: createHash('sha256').update(JSON.stringify(params.text)).digest('hex'),
          candidate_episode_ref: 'episode:fixture-answer'};
        return {ok: true, disposition: 'pending', feedback_ref: params.feedbackId, reason_codes: ['learning.feedback-unclassified']};
      }
      if (method === 'cyberalchemy/learning/pendingFeedback/list') return {ok: true, schema_version: 'are.pending-feedback-list/v1',
        thread_id: params.threadId, count: pendingItem ? 1 : 0, items: pendingItem ? [pendingItem] : [], authority_effect: 'none'};
      if (method === 'cyberalchemy/learning/dismissPendingFeedback') return {ok: true, disposition: 'dismissed', feedback_ref: params.feedbackId};
      if (method === 'cyberalchemy/learning/applyPendingFeedback') return {ok: true, disposition: 'applied', retention_scope: 'current-interaction', feedback_ref: params.feedbackId};
      throw Error(`Unexpected fixture RPC ${method}`);
    }, close: async () => {}};
  const host = createWindowsClientHost({rpc_client: rpc, approval_broker: createApprovalBroker(), repository_root: repositoryRoot,
    assets_directory: resolve(import.meta.dirname, '../client'), port: 0, token: 'write-reply-fixture-token'});
  let browser;
  context.after(async () => {for (const hold of holds) hold.resolve(); try {await browser?.close();} finally {
    try {await host.close();} finally {rmSync(repositoryRoot, {recursive: true, force: false});}}});
  const ready = await host.start();
  for (const suffix of ['A', 'B']) assert.equal((await fetch(`${ready.url}api/threads`, {method: 'POST',
    headers: {authorization: `Bearer ${host.token}`, 'content-type': 'application/json'},
    body: JSON.stringify({cwd: repositoryRoot, requestKey: `thread:write-${suffix}`})})).status, 201);
  const {chromium} = require(process.env.ARE_PLAYWRIGHT_ROOT);
  browser = await chromium.launch({executablePath: process.env.ARE_CHROMIUM, headless: true, args: ['--no-sandbox']});
  const page = await browser.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => sessionStorage.setItem('are.activeThread', 'thread-A'));
  await page.goto(`${ready.url}#token=${host.token}`);
  if (active) await page.waitForFunction(() => !document.getElementById('steer').disabled);
  else await page.locator('#status').getByText('Ready', {exact: true}).waitFor();
  await page.evaluate(() => {document.getElementById('requirements').closest('details').open = true;});
  const start = id => page.evaluate(id => {window.writeTasks ??= []; const index = window.writeTasks.length;
    const element = document.getElementById(id);
    window.writeTasks.push(id === 'composer' ? element.onsubmit({preventDefault() {}}) : element.onclick()); return index;}, id);
  const finish = index => page.evaluate(index => window.writeTasks[index], index);
  const resume = async thread => {await page.locator('#resume-id').fill(thread); await finish(await start('resume-thread'));};
  const hold = () => {const value = deferred(); holds.push(value); return value;};
  const delay = async path => {
    const entered = deferred(), waiting = hold();
    await page.route(`**${path}`, async route => {const response = await route.fetch(); entered.resolve();
      await waiting.promise; await route.fulfill({response});});
    return {entered, waiting};
  };
  const review = async () => {await page.locator('#prompt').fill(original); await finish(await start('save-feedback'));
    await page.locator('#prompt').fill(original); await page.locator('#review-quote').fill('clearer');
    await page.locator('#review-instruction').fill('Use plain language.');};
  return {page, rpc, calls, errors, start, finish, resume, delay, hold, review, runtime};
}

for (const action of ['composer', 'save-feedback', 'dismiss-feedback', 'apply-feedback']) {
  const path = {composer: '/api/turns', 'save-feedback': '/api/feedback',
    'dismiss-feedback': '/api/feedback/dismiss', 'apply-feedback': '/api/feedback/apply'}[action];
  for (const switchThread of [false, true]) test(`${action} delayed acknowledgement preserves ${switchThread ? 'another thread view' : 'a newer same-thread draft'}`, options, async context => {
    const f = await fixture(context);
    if (action === 'dismiss-feedback' || action === 'apply-feedback') await f.review();
    else await f.page.locator('#prompt').fill(original);
    if (action === 'composer') {await f.page.locator('#requirements').fill('Original requirement');
      await f.page.locator('#requirements-confirm').check();}
    const held = await f.delay(path), task = await f.start(action); await held.entered.promise;
    if (switchThread) await f.resume('thread-B');
    await f.page.locator('#prompt').fill('NEWER_DRAFT');
    await f.page.locator('#requirements').fill('NEWER_REQUIREMENT');
    await f.page.locator('#requirements-confirm').check();
    if (action === 'apply-feedback') {await f.page.locator('#review-quote').fill('NEWER_QUOTE');
      await f.page.locator('#review-instruction').fill('NEWER_INSTRUCTION');}
    const beforeStatus = await f.page.locator('#status').textContent();
    held.waiting.resolve(); await f.finish(task);
    assert.equal(await f.page.locator('#prompt').inputValue(), 'NEWER_DRAFT');
    assert.equal(await f.page.locator('#requirements').inputValue(), 'NEWER_REQUIREMENT');
    assert.equal(await f.page.locator('#requirements-confirm').isChecked(), true);
    if (action === 'apply-feedback') {assert.equal(await f.page.locator('#review-quote').inputValue(), 'NEWER_QUOTE');
      assert.equal(await f.page.locator('#review-instruction').inputValue(), 'NEWER_INSTRUCTION');}
    if (switchThread) {
      assert.equal(await f.page.locator('#thread-label').textContent(), 'thread-B');
      assert.equal(await f.page.locator('#status').textContent(), beforeStatus);
      assert.doesNotMatch(await f.page.locator('#messages').textContent(), /Please make the answer clearer/);
      assert.doesNotMatch(await f.page.locator('#accepted-turn-note').textContent(), /submitted-turn-A/);
    }
    const writes = f.calls.filter(({method}) => method === 'turn/start' || /learning\/(submitFeedback|dismissPendingFeedback|applyPendingFeedback)$/.test(method));
    assert.ok(writes.length > 0); assert.ok(writes.every(({params}) => params.threadId === 'thread-A'));
    if (action === 'composer') assert.equal(await f.page.evaluate(() => sessionStorage.getItem('are.pendingTurn.v1')), null);
    else {const pending = await f.page.evaluate(() => localStorage.getItem('are.pendingFeedback.v1'));
      if (action === 'save-feedback') assert.equal(JSON.parse(pending).thread_id, 'thread-A');
      else assert.equal(pending, null);}
    assert.deepEqual(f.errors, []);
  });
}

for (const action of ['composer', 'save-feedback']) test(`${action} does not dispatch after navigation during asynchronous hashing`, options, async context => {
  const f = await fixture(context);
  await f.page.locator('#prompt').fill(original);
  await f.page.evaluate(() => {
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    window.releaseDigest = null; window.digestEntered = false;
    crypto.subtle.digest = async (...args) => {window.digestEntered = true;
      await new Promise(resolve => {window.releaseDigest = resolve;}); return digest(...args);};
  });
  const task = await f.start(action); await f.page.waitForFunction(() => window.digestEntered);
  await f.resume('thread-B'); await f.page.locator('#prompt').fill('NEW_VIEW_DRAFT');
  await f.page.evaluate(() => window.releaseDigest()); await f.finish(task);
  assert.equal(await f.page.locator('#prompt').inputValue(), 'NEW_VIEW_DRAFT');
  assert.equal(await f.page.locator('#status').textContent(), 'Ready');
  assert.equal(f.calls.some(({method}) => ['turn/start', 'cyberalchemy/learning/submitFeedback'].includes(method)), false);
  assert.equal(await f.page.evaluate(() => sessionStorage.getItem('are.pendingTurn.v1')), null);
  assert.equal(await f.page.evaluate(() => localStorage.getItem('are.pendingFeedback.v1')), null);
  assert.deepEqual(f.errors, []);
});

for (const action of ['composer', 'save-feedback']) test(`${action} late lost response keeps its exact recovery key without changing another view`, options, async context => {
  const f = await fixture(context), entered = deferred(), waiting = f.hold();
  const path = action === 'composer' ? '/api/turns' : '/api/feedback';
  await f.page.route(`**${path}`, async route => {await route.fetch(); entered.resolve(); await waiting.promise;
    await route.fulfill({status: 500, json: {ok: false, detail: 'PRIVATE_WRITE_REPLY_SENTINEL'}});});
  await f.page.locator('#prompt').fill(original);
  const task = await f.start(action); await entered.promise; await f.resume('thread-B');
  await f.page.locator('#prompt').fill('NEW_VIEW_DRAFT');
  const beforeStatus = await f.page.locator('#status').textContent();
  waiting.resolve(); await f.finish(task);
  const saved = await f.page.evaluate(action => JSON.parse((action === 'composer' ? sessionStorage : localStorage)
    .getItem(action === 'composer' ? 'are.pendingTurn.v1' : 'are.pendingFeedback.v1')), action);
  assert.equal(saved.thread_id, 'thread-A');
  assert.equal(await f.page.locator('#status').textContent(), beforeStatus);
  assert.equal(await f.page.locator('#prompt').inputValue(), 'NEW_VIEW_DRAFT');
  assert.doesNotMatch(await f.page.locator('body').textContent(), /PRIVATE_WRITE_REPLY_SENTINEL/);
  assert.equal(f.calls.filter(({method}) => ['turn/start', 'cyberalchemy/learning/submitFeedback'].includes(method)).length, 1);
  assert.deepEqual(f.errors, []);
});

test('explicit apply is cancelled before its write if navigation changes during episode discovery', options, async context => {
  const f = await fixture(context); await f.review();
  const entered = deferred(), waiting = f.hold();
  await f.page.route('**/api/feedback/pending?*', async route => {const response = await route.fetch();
    entered.resolve(); await waiting.promise; await route.fulfill({response});});
  const task = await f.start('apply-feedback'); await entered.promise; await f.resume('thread-B');
  waiting.resolve(); await f.finish(task);
  assert.equal(f.calls.some(({method}) => method === 'cyberalchemy/learning/applyPendingFeedback'), false);
  assert.equal(await f.page.evaluate(() => JSON.parse(localStorage.getItem('are.pendingFeedback.v1')).thread_id), 'thread-A');
  assert.equal(await f.page.locator('#status').textContent(), 'Ready'); assert.deepEqual(f.errors, []);
});

test('identical retyped draft is newer, while an untouched submitted draft clears normally', options, async context => {
  const f = await fixture(context);
  let held = await f.delay('/api/feedback');
  await f.page.locator('#prompt').fill(original); let task = await f.start('save-feedback'); await held.entered.promise;
  await f.page.locator('#prompt').fill('temporary'); await f.page.locator('#prompt').fill(original);
  held.waiting.resolve(); await f.finish(task); assert.equal(await f.page.locator('#prompt').inputValue(), original);
  await f.finish(await f.start('dismiss-feedback'));
  await f.page.unroute('**/api/feedback'); held = await f.delay('/api/feedback');
  await f.page.locator('#prompt').fill(original); task = await f.start('save-feedback'); await held.entered.promise;
  held.waiting.resolve(); await f.finish(task); assert.equal(await f.page.locator('#prompt').inputValue(), '');
  assert.deepEqual(f.errors, []);
});

for (const endTurn of [false, true]) test(`steering acknowledgement ${endTurn ? 'after completion' : 'on the same active turn'} preserves a newer draft`, options, async context => {
  const f = await fixture(context, {active: true}), entered = deferred(), waiting = f.hold();
  const posts = [];
  await f.page.route('**/api/turns/steer', async route => {posts.push(route.request().postDataJSON());
    entered.resolve(); await waiting.promise; await route.fulfill({json: {ok: true, value: {turnId: 'steer-turn-A'}}});});
  await f.page.route('**/api/turns/steer/status', route => route.fulfill({json: {ok: true, value: {
    schema_version: 'are.gateway-steer-outcome/v1', authority_effect: 'none', disposition: 'settled-accepted'}}}));
  await f.page.route('**/api/turns/steer/ack', route => route.fulfill({json: {ok: true, value: {}}}));
  await f.page.locator('#prompt').fill('Original guidance'); const task = await f.start('steer'); await entered.promise;
  // A second direct DOM call must not dispatch while the first key is in flight.
  await f.finish(await f.start('steer')); assert.equal(posts.length, 1);
  if (endTurn) {
    f.runtime.active = false;
    f.rpc.events.emit('notification', {method: 'turn/completed', params: {threadId: 'thread-A',
      turn: {id: 'steer-turn-A', status: 'completed', items: []}}});
    await f.page.locator('#status').getByText('Ready', {exact: true}).waitFor();
  }
  await f.page.locator('#prompt').fill('NEWER_GUIDANCE'); waiting.resolve(); await f.finish(task);
  assert.equal(await f.page.locator('#prompt').inputValue(), 'NEWER_GUIDANCE');
  assert.equal(posts[0].threadId, 'thread-A'); assert.equal(posts[0].expectedTurnId, 'steer-turn-A');
  assert.equal(await f.page.evaluate(() => sessionStorage.getItem('are.pendingSteer.v1')), null);
  if (endTurn) assert.equal(await f.page.locator('#status').textContent(), 'Ready');
  assert.deepEqual(f.errors, []);
});

test('A to B to A does not make an old feedback response current again', options, async context => {
  const f = await fixture(context), held = await f.delay('/api/feedback');
  await f.page.locator('#prompt').fill(original); const task = await f.start('save-feedback'); await held.entered.promise;
  await f.resume('thread-B'); await f.resume('thread-A');
  await f.page.locator('#prompt').fill(original);
  const beforeStatus = await f.page.locator('#status').textContent();
  held.waiting.resolve(); await f.finish(task);
  assert.equal(await f.page.locator('#prompt').inputValue(), original);
  assert.equal(await f.page.locator('#status').textContent(), beforeStatus);
  assert.equal(await f.page.evaluate(() => JSON.parse(localStorage.getItem('are.pendingFeedback.v1')).schema_version),
    'are.codex-client-pending-feedback-review/v1'); assert.deepEqual(f.errors, []);
});

test('late acknowledgement cannot erase a replaced recovery identity', options, async context => {
  const f = await fixture(context); await f.review();
  const held = await f.delay('/api/feedback/dismiss'), task = await f.start('dismiss-feedback'); await held.entered.promise;
  const replacementKey = await f.page.evaluate(() => {
    const entry = JSON.parse(localStorage.getItem('are.pendingFeedback.v1'));
    entry.request_key = `feedback:${crypto.randomUUID()}`; entry.thread_id = 'thread-B';
    localStorage.setItem('are.pendingFeedback.v1', JSON.stringify(entry)); return entry.request_key;
  });
  await f.page.locator('#prompt').fill('NEWER_DRAFT'); held.waiting.resolve(); await f.finish(task);
  assert.equal(await f.page.evaluate(() => JSON.parse(localStorage.getItem('are.pendingFeedback.v1')).request_key), replacementKey);
  assert.equal(await f.page.locator('#prompt').inputValue(), 'NEWER_DRAFT');
  assert.match(await f.page.locator('#status').textContent(), /dismissal uncertain/); assert.deepEqual(f.errors, []);
});
