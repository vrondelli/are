import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import {readCurrentOwnerFeedback, waitObserverBridgeIdle} from '../scripts/observe-owner-feedback-read.mjs';

const options = {skip: !process.env.ARE_PLAYWRIGHT_ROOT || !process.env.ARE_CHROMIUM, timeout: 30_000};
const threadRef = `backend-thread:${'a'.repeat(64)}`;
const expected = {source: 'codex', pending: 2, threadRef, bindingRef: 'b'.repeat(64), checkpointDigest: 'c'.repeat(64)};

async function fixture(t, {holdProduct = true, dsh = false} = {}) {
  const assets = new Map([['/', ['dashboard.html', 'text/html']], ['/app.js', ['app.js', 'text/javascript']],
    ['/app.css', ['app.css', 'text/css']]]);
  const server = createServer((request, response) => {
    const asset = assets.get(new URL(request.url, 'http://localhost').pathname);
    if (!asset) {response.writeHead(404).end(); return;}
    response.writeHead(200, {'content-type': asset[1]}).end(readFileSync(new URL(`../ui/${asset[0]}`, import.meta.url)));
  });
  let browser;
  t.after(async () => {try {await browser?.close();} finally {await new Promise(done => server.close(done));}});
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const {chromium} = createRequire(import.meta.url)(process.env.ARE_PLAYWRIGHT_ROOT);
  browser = await chromium.launch({executablePath: process.env.ARE_CHROMIUM, headless: true, args: ['--no-sandbox']});
  const page = await browser.newPage(); page.setDefaultTimeout(2000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(({holdProduct, dsh, threadRef}) => {
    const f = {calls: {}, active: {}, maximum: {}, holds: {get_snapshot: holdProduct}, releases: {}, dsh};
    globalThis.__ARE_REFRESH_FIXTURE__ = f;
    globalThis.__ARE_OBSERVER_BRIDGE__ = {pending: f.active};
    const feedback = () => ({schema_version: 'are.learning-feedback-observation/v1', source: 'learning-owner',
      binding_ref: 'b'.repeat(64), checkpoint_digest: 'c'.repeat(64), state_digest: 'd'.repeat(64),
      status: 'observed', mode: 'observe', durability: 'append-only-file-fsync', pending_feedback_count: 2,
      retained_lesson_count: 0, disabled_lesson_count: 0, dispatched_application_count: 0,
      evaluated_application_count: 0, authority_effect: 'none', observation_digest: 'e'.repeat(64)});
    globalThis.__TAURI__ = {core: {invoke: async name => {
      f.calls[name] = (f.calls[name] ?? 0) + 1;
      f.active[name] = (f.active[name] ?? 0) + 1;
      f.maximum[name] = Math.max(f.maximum[name] ?? 0, f.active[name]);
      try {
        if (f.holds[name]) await new Promise(done => {f.releases[name] = done;});
        if (name === 'get_preferences') return {skin: 'verdant', orbPlacement: 'center'};
        if (name === 'get_snapshot') return {schemaVersion: 'are.companion-health/v1', status: 'PASS',
          observedAtUnixMs: Date.now(), productStatus: 'candidate', selectedComponentCount: 1,
          nodeVersionMatch: true, productVersion: 'fixture', productId: 'fixture:refresh',
          componentCount: 1, integrationCount: 0, closureDigest: 'f'.repeat(64), reasonCodes: [], authorityEffect: 'none'};
        if (name === 'get_thread_snapshot') return {schemaVersion: 'are.companion-thread-observation/v1',
          scope: 'gateway-backend-threads-not-host-activation', authorityEffect: 'none', runtimeEpochId: 'epoch:refresh',
          observedAtUnixMs: Date.now(), threadCount: 1, pageOffset: 0, snapshotDigest: '8'.repeat(64), nextOffset: null,
          ongoingThreadCount: 0, omittedOngoingThreadCount: 0, degradedSteerThreadCount: 0,
          unknownDispatchCount: 0, unknownHostedEffectDispatchCount: 0, unknownThreadCreationCount: 0,
          recoveredDispatchCount: 0, truncated: false, threads: [{threadRef,
            consumerRef: `gateway-consumer:${'1'.repeat(64)}`, phase: 'turn-completed',
            lastCompletionStatus: 'completed', reasoningEpochDigest: '2'.repeat(64), checkpointDigest: '3'.repeat(64),
            latestFrontierDigest: null, latestFrontierEventSequence: null, planContextDigest: null,
            learningFeedback: feedback(), acceptedTurnStartCount: 1, verifiedHostTurnCount: 1, acceptedSteerCount: 0}]};
        if (name === 'get_decision_snapshot') return {schemaVersion: 'are.companion-decision-observation/v1',
          scope: 'gateway-backend-decisions-not-durable-host-history', authorityEffect: 'none',
          runtimeEpochId: 'epoch:refresh', observedAtUnixMs: Date.now(), decisionCount: 0, truncated: false, decisions: []};
        if (name === 'get_adapter_snapshot' && f.dsh) return {schemaVersion: 'are.companion-adapter-observation/v1',
          authorityEffect: 'none', source: 'dsh-web-host-process', observationTransport: 'local-ipc',
          runtimeEpochId: 'epoch:refresh', observedAtUnixMs: Date.now(), selectedBackendAdapterId: 'deepseek-harness-web/are-v1',
          gatewayStatus: 'running', backendStatus: 'running', clientLinkStatus: 'not-observed', selectedPathStatus: 'not-observed',
          hostTaskControlStatus: 'unverified', sessionFaultStatus: 'not-observed', sessionQuarantineStatus: 'not-observed',
          backendCapabilities: {turnStart: 'supported', turnInterrupt: 'supported', turnSteer: 'supported',
            threadResume: 'supported', threadCompact: 'unsupported', effectRequests: 'unsupported', historyPersistence: 'durable'},
          dshWebActivity: {status: 'observed', activeAgentCount: 1, omittedAgentCount: 0,
            retainedModelEntryCount: 1, retainedTurnTerminalCount: 1, agents: [{threadRef,
              nativeTurnState: 'closed-observed', lastTurnEvidence: 'terminal-retained', learningFeedback: feedback()}]}};
        throw Error('not-configured');
      } finally {f.active[name] -= 1;}
    }}};
  }, {holdProduct, dsh, threadRef});
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  t.after(() => assert.deepEqual(errors, [], 'No uncaught browser errors.'));
  const release = name => page.evaluate(name => {const f = globalThis.__ARE_REFRESH_FIXTURE__;
    f.holds[name] = false; f.releases[name]?.();}, name);
  return {page, release};
}

test('a held product diagnostic does not disable refresh of the five independent sources', options, async t => {
  const {page} = await fixture(t);
  await page.locator('.nav-item[data-panel="diagnostics"]').click();
  await page.waitForFunction(() => document.querySelector('#thread-observation-status')?.textContent === 'Observed');
  assert.equal(await page.locator('#connection-title').textContent(), 'Reading ARE…');
  assert.equal(await page.locator('#refresh').isEnabled(), true, 'Product pending is not a global refresh lock.');
  const names = ['get_adapter_snapshot', 'get_thread_snapshot', 'get_decision_snapshot', 'get_evolution_snapshot', 'get_evolution_signal_snapshot'];
  const before = await page.evaluate(() => ({...globalThis.__ARE_REFRESH_FIXTURE__.calls}));
  await page.locator('#refresh').click();
  await page.waitForFunction(({before, names}) => names.every(name =>
    globalThis.__ARE_REFRESH_FIXTURE__.calls[name] > before[name]), {before, names});
  assert.equal(await page.evaluate(() => globalThis.__ARE_REFRESH_FIXTURE__.calls.get_snapshot), 1);
  assert.equal(await page.locator('#connection-title').textContent(), 'Reading ARE…');
});

test('repeated refresh does not duplicate a held product or owner read and preserves keyboard focus', options, async t => {
  const {page, release} = await fixture(t);
  await page.evaluate(() => {globalThis.__ARE_REFRESH_FIXTURE__.holds.get_thread_snapshot = true;});
  await page.locator('.nav-item[data-panel="evolution"]').click();
  await page.waitForFunction(() => Boolean(globalThis.__ARE_REFRESH_FIXTURE__.releases.get_thread_snapshot));
  assert.equal(await page.locator('#refresh').isEnabled(), true);
  await page.locator('#refresh').focus();
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  assert.equal(await page.locator('#refresh').evaluate(node => node === document.activeElement), true);
  assert.equal(await page.evaluate(() => globalThis.__ARE_REFRESH_FIXTURE__.calls.get_snapshot), 1);
  assert.equal(await page.evaluate(() => globalThis.__ARE_REFRESH_FIXTURE__.calls.get_thread_snapshot), 1);
  assert.equal(await page.locator('#evolution-feedback-list').textContent(), '');
  await release('get_thread_snapshot');
  assert.match(await readCurrentOwnerFeedback(page, expected), /2 pending review/);
  assert.ok(Object.values(await page.evaluate(() => globalThis.__ARE_REFRESH_FIXTURE__.maximum)).every(count => count === 1));
});

test('a product deadline retains the unresolved guard, ignores its late success and recovers only on a fresh read', options, async t => {
  const {page, release} = await fixture(t);
  await page.clock.install();
  // Trigger the held read after installing the clock, so the actual production deadline is controlled.
  await release('get_snapshot');
  await page.locator('#connection-title').getByText('ARE diagnostic passed', {exact: true}).waitFor();
  await page.evaluate(() => {globalThis.__ARE_REFRESH_FIXTURE__.holds.get_snapshot = true;});
  await page.locator('#refresh').click();
  await page.locator('.nav-item[data-panel="evolution"]').click();
  await page.clock.runFor(20_050);
  await page.waitForFunction(() => document.querySelector('#connection-title')?.textContent === 'Product diagnostic unavailable');
  const before = await page.evaluate(() => globalThis.__ARE_REFRESH_FIXTURE__.calls.get_snapshot);
  await page.locator('#refresh').click();
  assert.equal(await page.evaluate(() => globalThis.__ARE_REFRESH_FIXTURE__.calls.get_snapshot), before);
  await release('get_snapshot');
  await page.waitForFunction(() => globalThis.__ARE_REFRESH_FIXTURE__.active.get_snapshot === 0);
  assert.equal(await page.locator('#connection-title').textContent(), 'Product diagnostic unavailable');
  await page.locator('#refresh').click();
  await page.waitForFunction(() => document.querySelector('#connection-title')?.textContent === 'ARE diagnostic passed');
  assert.equal(await page.evaluate(() => globalThis.__ARE_REFRESH_FIXTURE__.calls.get_snapshot), before + 1);
});

for (const source of ['codex', 'dsh']) test(`${source}: atomic owner capture waits through Reading without substituting cycle evidence`, options, async t => {
  const {page, release} = await fixture(t, {holdProduct: false, dsh: source === 'dsh'});
  await page.locator('.nav-item[data-panel="evolution"]').click();
  assert.match(await readCurrentOwnerFeedback(page, {...expected, source}), /2 pending review/);
  const command = source === 'codex' ? 'get_thread_snapshot' : 'get_adapter_snapshot';
  await page.evaluate(command => {globalThis.__ARE_REFRESH_FIXTURE__.holds[command] = true;}, command);
  await page.locator('#refresh').click();
  await page.waitForFunction(command => Boolean(globalThis.__ARE_REFRESH_FIXTURE__.releases[command]), command);
  const selector = source === 'codex' ? '#evolution-feedback-list' : '#evolution-dsh-feedback-list';
  const oneShot = await page.locator(selector).textContent();
  assert.ok(!oneShot.includes('2 pending review'), 'A one-shot read during Reading cannot prove absent feedback.');
  let captured = false;
  const observation = readCurrentOwnerFeedback(page, {...expected, source}).then(text => {captured = true; return text;});
  assert.equal(captured, false);
  await release(command);
  const text = await observation;
  assert.ok(text.includes(expected.bindingRef) && text.includes(expected.checkpointDigest));
  assert.match(text, /2 pending review/);
});

test('owner capture refuses wrong owner, checkpoint, binding, count and unsupported source', options, async t => {
  const {page} = await fixture(t, {holdProduct: false});
  await page.locator('.nav-item[data-panel="evolution"]').click();
  await readCurrentOwnerFeedback(page, expected);
  for (const delta of [{threadRef: `backend-thread:${'f'.repeat(64)}`}, {bindingRef: 'f'.repeat(64)},
    {checkpointDigest: 'f'.repeat(64)}, {pending: 3}]) {
    await assert.rejects(readCurrentOwnerFeedback(page, {...expected, ...delta, timeout: 150}), /Timeout/);
  }
  await assert.rejects(readCurrentOwnerFeedback(page, {...expected, source: 'other'}), /Invalid bounded/);
});

for (const source of ['codex', 'dsh']) test(`${source}: owner deadline cannot republish old feedback or launch duplicate native reads`, options, async t => {
  const {page, release} = await fixture(t, {holdProduct: false, dsh: source === 'dsh'});
  await page.locator('.nav-item[data-panel="evolution"]').click();
  await readCurrentOwnerFeedback(page, {...expected, source});
  await page.clock.install();
  const command = source === 'codex' ? 'get_thread_snapshot' : 'get_adapter_snapshot';
  await page.evaluate(command => {globalThis.__ARE_REFRESH_FIXTURE__.holds[command] = true;}, command);
  await page.locator('#refresh').click();
  await page.waitForFunction(command => Boolean(globalThis.__ARE_REFRESH_FIXTURE__.releases[command]), command);
  const before = await page.evaluate(command => globalThis.__ARE_REFRESH_FIXTURE__.calls[command], command);
  await page.clock.runFor(6050);
  const selector = source === 'codex' ? '#evolution-feedback-list' : '#evolution-dsh-feedback-list';
  assert.ok(!(await page.locator(selector).textContent()).includes('2 pending review'));
  await page.locator('#refresh').click();
  assert.equal(await page.evaluate(command => globalThis.__ARE_REFRESH_FIXTURE__.calls[command], command), before);
  await release(command);
  await page.waitForFunction(command => globalThis.__ARE_REFRESH_FIXTURE__.active[command] === 0, command);
  assert.ok(!(await page.locator(selector).textContent()).includes('2 pending review'), 'Expired late success is not current feedback.');
  await page.locator('#refresh').click();
  assert.match(await readCurrentOwnerFeedback(page, {...expected, source}), /2 pending review/);
  assert.equal(await page.evaluate(command => globalThis.__ARE_REFRESH_FIXTURE__.calls[command], command), before + 1);
});

test('construction bridge waits for actual pending replies without relying on the Refresh disabled state', options, async t => {
  const {page, release} = await fixture(t);
  assert.equal(await page.locator('#refresh').isEnabled(), true);
  let idle = false;
  const drain = waitObserverBridgeIdle(page, ['get_snapshot']).then(() => {idle = true;});
  assert.equal(idle, false);
  await release('get_snapshot'); await drain;
  assert.equal(idle, true);
  assert.equal(await page.evaluate(() => globalThis.__ARE_REFRESH_FIXTURE__.calls.get_snapshot), 1);
  await assert.rejects(waitObserverBridgeIdle(page, ['turn/start']), /Invalid observer/);
  await page.evaluate(() => {delete globalThis.__ARE_OBSERVER_BRIDGE__;});
  await assert.rejects(waitObserverBridgeIdle(page, ['get_snapshot'], {timeout: 150}), /Timeout/);
});
