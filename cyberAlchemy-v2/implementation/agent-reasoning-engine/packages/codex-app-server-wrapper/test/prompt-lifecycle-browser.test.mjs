import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtempSync, rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {createApprovalBroker, createElicitationBroker, createUserInputBroker, createWindowsClientHost} from '../index.mjs';

const require = createRequire(import.meta.url);
const options = {skip: !process.env.ARE_PLAYWRIGHT_ROOT || !process.env.ARE_CHROMIUM, timeout: 45_000};
const definitions = {
  approval: {container: '#approvals', card: 'article', endpoint: 'approvals', action: {decision: 'decline'}},
  input: {container: '#user-inputs', card: 'form', endpoint: 'user-input', action: {answers: {q: {answers: ['Original answer']}}}},
  elicitation: {container: '#elicitations', card: 'form', endpoint: 'elicitations', action: {action: 'accept', content: {note: 'Original answer'}}},
};
function deferred() {let resolve; const promise = new Promise(yes => {resolve = yes;}); return {promise, resolve};}
async function fixture(context) {
  const repositoryRoot = mkdtempSync(join(tmpdir(), 'are-prompt-lifecycle-'));
  const brokers = {approval: createApprovalBroker(), input: createUserInputBroker(), elicitation: createElicitationBroker()};
  const errors = [], calls = [], holds = []; let count = 0;
  const rpc = {events: new EventEmitter(), initialize: async () => ({platformFamily: 'unix', platformOs: 'linux', userAgent: 'fixture'}),
    notify: async () => {}, startThread: async () => ({thread: {id: `thread-${String.fromCharCode(65 + count++)}`}, instructionSources: []}),
    request: async (method, params) => {
      calls.push(method);
      if (method === 'cyberalchemy/learning/status') return {available: false, mode: 'off', lesson_application_enabled: false, authority_effect: 'none'};
      if (method === 'thread/read' || method === 'thread/resume') return {thread: {id: params.threadId, status: {type: 'idle'}}};
      if (method === 'thread/turns/list') return {data: [], nextCursor: null};
      throw Error(`Unexpected prompt fixture mutation ${method}`);
    }, close: async () => {}};
  const host = createWindowsClientHost({rpc_client: rpc, approval_broker: brokers.approval, user_input_broker: brokers.input,
    elicitation_broker: brokers.elicitation, repository_root: repositoryRoot, assets_directory: resolve(import.meta.dirname, '../client'),
    port: 0, token: 'prompt-lifecycle-fixture-token'});
  let browser;
  context.after(async () => {for (const hold of holds) hold.resolve(); try {await browser?.close();} finally {
    try {await host.close();} finally {rmSync(repositoryRoot, {recursive: true, force: false});}}});
  const ready = await host.start();
  const http = async (path, body) => fetch(new URL(path, ready.url), {method: 'POST',
    headers: {authorization: `Bearer ${host.token}`, 'content-type': 'application/json'}, body: JSON.stringify(body)});
  for (const suffix of ['A', 'B']) assert.equal((await http('api/threads', {cwd: repositoryRoot, requestKey: `thread:prompt-${suffix}`})).status, 201);
  const {chromium} = require(process.env.ARE_PLAYWRIGHT_ROOT);
  browser = await chromium.launch({executablePath: process.env.ARE_CHROMIUM, headless: true, args: ['--no-sandbox']});
  const page = await browser.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {sessionStorage.setItem('are.activeThread', 'thread-A'); window.promptTasks = [];});
  await page.goto(`${ready.url}#token=${host.token}`);
  await page.locator('#status').getByText('Ready', {exact: true}).waitFor();
  const add = (kind, id = `${kind}-one`, threadId = 'thread-A') => {
    const params = {threadId, turnId: 'turn-owned', itemId: 'item-owned'};
    const message = kind === 'approval' ? {id, method: 'item/commandExecution/requestApproval', params: {...params, command: 'fixture-only'}}
      : kind === 'input' ? {id, method: 'item/tool/requestUserInput', params: {...params,
        questions: [{id: 'q', header: 'Question', question: `Answer ${id}`, isOther: false, isSecret: false, options: null}]}}
        : {id, method: 'mcpServer/elicitation/request', params: {...params, serverName: 'Fixture MCP', mode: 'form', message: `Answer ${id}`,
          requestedSchema: {type: 'object', properties: {note: {type: 'string', title: 'Note'}}, required: ['note']}}};
    const promise = brokers[kind].request(message).catch(() => null);
    return {promise, entry: brokers[kind].snapshot().find(entry => entry.request_id === id)};
  };
  const card = kind => page.locator(`${definitions[kind].container} ${definitions[kind].card}`).first();
  const act = async kind => {
    const selector = `${definitions[kind].container} ${definitions[kind].card}`;
    return page.evaluate(({selector, kind}) => {const node = document.querySelector(selector); const index = window.promptTasks.length;
      window.promptTasks.push(kind === 'approval' ? node.querySelector('button').onclick() : node.onsubmit({preventDefault() {}})); return index;}, {selector, kind});
  };
  const finish = index => page.evaluate(index => window.promptTasks[index], index);
  const hold = () => {const value = deferred(); holds.push(value); return value;};
  const resume = async () => {await page.locator('#resume-id').fill('thread-B'); await page.evaluate(() => document.getElementById('resume-thread').onclick());};
  return {page, brokers, host, errors, calls, add, card, act, finish, hold, resume, http};
}

for (const kind of ['input', 'elicitation']) test(`${kind} inbox changes preserve another card's answer and keyboard focus`, options, async context => {
  const f = await fixture(context); f.add(kind); await f.card(kind).waitFor();
  const input = f.card(kind).locator('input'); await input.fill('KEEP_THIS_DRAFT'); await input.focus();
  f.add(kind, `${kind}-two`, 'thread-B');
  await f.page.locator(`${definitions[kind].container} ${definitions[kind].card}`).nth(1).waitFor();
  assert.equal(await f.card(kind).locator('input').inputValue(), 'KEEP_THIS_DRAFT');
  assert.equal(await f.card(kind).locator('input').evaluate(node => node === document.activeElement), true);
  assert.match(await f.card(kind).locator('.prompt-scope').textContent(), /thread-A.*turn-owned/);
  assert.deepEqual(f.errors, []);
});

for (const kind of Object.keys(definitions)) test(`${kind} response is deduplicated even after another inbox event`, options, async context => {
  const f = await fixture(context), entered = deferred(), waiting = f.hold(), posts = [];
  f.add(kind); await f.card(kind).waitFor(); if (kind !== 'approval') await f.card(kind).locator('input').fill('Original answer');
  await f.page.route(`**/api/${definitions[kind].endpoint}/${kind}-one`, async route => {
    posts.push(route.request().postDataJSON()); entered.resolve(); await waiting.promise; await route.continue();
  });
  const task = await f.act(kind); await entered.promise;
  f.add(kind, `${kind}-two`, 'thread-B'); await f.page.locator(`${definitions[kind].container} ${definitions[kind].card}`).nth(1).waitFor();
  if (kind !== 'approval') await f.card(kind).locator('input').fill('Original answer');
  const secondTask = await f.act(kind);
  await f.page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  assert.equal(posts.length, 1); waiting.resolve(); await f.finish(task); await f.finish(secondTask);
  assert.deepEqual(f.errors, []);
});

test('late MCP discovery cannot resurrect a resolved request', options, async context => {
  const f = await fixture(context), entered = deferred(), waiting = f.hold();
  await f.page.route('**/api/state', async route => {const response = await route.fetch(); entered.resolve(); await waiting.promise; await route.fulfill({response});});
  f.add('elicitation'); await entered.promise;
  f.brokers.elicitation.answer('elicitation-one', {action: 'decline'});
  f.add('input', 'terminal-barrier'); await f.card('input').waitFor();
  const response = f.page.waitForResponse(response => new URL(response.url()).pathname === '/api/state');
  waiting.resolve(); await response;
  await f.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await f.page.locator('#elicitations form').count(), 0); assert.deepEqual(f.errors, []);
});

for (const kind of Object.keys(definitions)) test(`${kind} HTTP reply rejects a stale or missing instance binding after ID reuse`, options, async context => {
  const f = await fixture(context), first = f.add(kind, 'reused-id');
  if (kind === 'approval') f.brokers[kind].decide('reused-id', definitions[kind].action);
  else f.brokers[kind].answer('reused-id', definitions[kind].action);
  await first.promise;
  const second = f.add(kind, 'reused-id', 'thread-B');
  const path = `api/${definitions[kind].endpoint}/reused-id`;
  const stale = await f.http(path, {...definitions[kind].action, requestBinding: first.entry.request_binding});
  assert.equal(stale.status, 409); assert.equal(f.brokers[kind].snapshot().length, 1);
  assert.notEqual(second.entry.request_binding, first.entry.request_binding);
  for (const requestBinding of [undefined, null, {}, 'pending:' + '0'.repeat(32)]) {
    assert.equal((await f.http(path, {...definitions[kind].action, requestBinding})).status, 409);
    assert.equal(f.brokers[kind].snapshot()[0].request_binding, second.entry.request_binding);
  }
  assert.equal((await f.http(path, {...definitions[kind].action, requestBinding: second.entry.request_binding, extra: 'no'})).status, 400);
  if (kind === 'approval') assert.equal((await f.http(path,
    {decision: 'acceptForSession', requestBinding: second.entry.request_binding})).status, 409);
  assert.equal((await f.http(path, {...definitions[kind].action, requestBinding: second.entry.request_binding})).status, 200);
  await second.promise; assert.deepEqual(f.errors, []);
});

for (const kind of Object.keys(definitions)) test(`${kind} late reply failure stays with its labeled inbox card, not the selected thread status`, options, async context => {
  const f = await fixture(context), entered = deferred(), waiting = f.hold();
  f.add(kind); await f.card(kind).waitFor(); if (kind !== 'approval') await f.card(kind).locator('input').fill('Original answer');
  await f.page.route(`**/api/${definitions[kind].endpoint}/${kind}-one`, async route => {
    entered.resolve(); await waiting.promise; await route.fulfill({status: 500, json: {ok: false, detail: 'PRIVATE_PROMPT_REPLY_SENTINEL'}});
  });
  const task = await f.act(kind); await entered.promise; await f.resume();
  const beforeStatus = await f.page.locator('#status').textContent();
  const response = f.page.waitForResponse(response => new URL(response.url()).pathname.endsWith(`/${kind}-one`));
  waiting.resolve(); await response; await f.finish(task);
  await f.page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  assert.equal(await f.page.locator('#status').textContent(), beforeStatus);
  assert.match(await f.card(kind).locator('.prompt-scope').textContent(), /thread-A.*turn-owned/);
  assert.match(await f.card(kind).locator('.prompt-notice').textContent(), /could not be verified/);
  assert.doesNotMatch(await f.page.locator('body').textContent(), /PRIVATE_PROMPT_REPLY_SENTINEL/);
  assert.deepEqual(f.errors, []);
});

for (const kind of Object.keys(definitions)) test(`${kind} delayed acknowledgement and old terminal event cannot clear a replacement card`, options, async context => {
  const f = await fixture(context), entered = deferred(), waiting = f.hold();
  const first = f.add(kind); await f.card(kind).waitFor(); if (kind !== 'approval') await f.card(kind).locator('input').fill('Original answer');
  await f.page.route(`**/api/${definitions[kind].endpoint}/${kind}-one`, async route => {
    const response = await route.fetch(); entered.resolve(); await waiting.promise; await route.fulfill({response});
  });
  const task = await f.act(kind); await entered.promise; await first.promise;
  f.add(kind, `${kind}-one`, 'thread-B');
  await f.card(kind).locator('.prompt-scope').getByText('thread-B', {exact: false}).waitFor();
  if (kind !== 'approval') await f.card(kind).locator('input').fill('KEEP_NEW_INSTANCE');
  const terminal = {approval: 'approval-resolved', input: 'user-input-answered', elicitation: 'elicitation-answered'}[kind];
  f.host.publish(terminal, {request_id: `${kind}-one`, request_binding: first.entry.request_binding});
  waiting.resolve(); await f.finish(task);
  assert.equal(await f.page.locator(`${definitions[kind].container} ${definitions[kind].card}`).count(), 1);
  assert.match(await f.card(kind).locator('.prompt-scope').textContent(), /thread-B/);
  if (kind !== 'approval') assert.equal(await f.card(kind).locator('input').inputValue(), 'KEEP_NEW_INSTANCE');
  assert.deepEqual(f.errors, []);
});

test('direct question handler cannot submit the placeholder as the first option', options, async context => {
  const f = await fixture(context), posts = [];
  void f.brokers.input.request({id: 'choice-only', method: 'item/tool/requestUserInput', params: {
    threadId: 'thread-A', turnId: 'turn-owned', itemId: 'item-choice', questions: [{id: 'q', header: 'Choice',
      question: 'Choose explicitly', isOther: false, isSecret: false, options: [{label: 'First', description: ''}]}],
  }}).catch(() => null);
  await f.card('input').waitFor();
  await f.page.route('**/api/user-input/choice-only', async route => {posts.push(route.request().postDataJSON()); await route.continue();});
  await f.finish(await f.act('input'));
  assert.deepEqual(posts, []); assert.match(await f.card('input').locator('.prompt-notice').textContent(), /Choose an answer/);
  assert.equal(await f.page.locator('#status').textContent(), 'Ready'); assert.deepEqual(f.errors, []);
});
