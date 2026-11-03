import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';

const options = {skip: !process.env.ARE_PLAYWRIGHT_ROOT || !process.env.ARE_CHROMIUM, timeout: 30_000};

async function fixture(t, unavailable = false) {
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
  const page = await browser.newPage({viewport: {width: 360, height: 760}});
  page.setDefaultTimeout(2500);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, [], 'No uncaught browser errors.'));
  await page.addInitScript(unavailable => {
    const f = {now: Date.now(), unavailable, held: false, reads: 0};
    globalThis.__ARE_INVENTORY_FIXTURE__ = f;
    Date.now = () => f.now;
    globalThis.__TAURI__ = {core: {invoke: async name => {
      if (name === 'get_preferences') return {skin: 'verdant', orbPlacement: 'center'};
      if (name !== 'get_adapter_inventory') throw Error('adapter.unavailable');
      f.reads += 1;
      if (f.held) await new Promise(resolve => {f.release = resolve;});
      if (f.unavailable) return [{slot: 1, source: null, backendAdapterId: null,
        gatewayStatus: 'unavailable', backendStatus: 'not-observed', selectedPathStatus: 'not-observed',
        observedAtUnixMs: null, reasonCode: 'adapter.unavailable'}];
      return [4000, 0].map((age, index) => ({slot: index + 1, source: 'gateway-in-process',
        backendAdapterId: `codex/fixture-${index + 1}`, gatewayStatus: 'running', backendStatus: 'ready',
        selectedPathStatus: 'ready', observedAtUnixMs: f.now - age, reasonCode: null}));
    }}};
  }, unavailable);
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.locator('.nav-item[data-panel="adapters"]').click();
  await page.waitForFunction(() => document.querySelector('#adapter-inventory-summary').textContent.includes('gateway sources running'));
  return page;
}

test('additional running rows expire on visibility return even when the primary is unavailable', options, async t => {
  const page = await fixture(t);
  assert.match(await page.locator('#adapter-inventory-summary').innerText(), /^2 of 2/);
  assert.equal(await page.locator('#adapter-inventory-list article').count(), 2);
  await page.locator('.nav-item[data-panel="appearance"]').click();
  await page.evaluate(() => {
    globalThis.__ARE_INVENTORY_FIXTURE__.now += 6001;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(await page.locator('#adapter-inventory-list article').count(), 0);
  assert.match(await page.locator('#adapter-inventory-summary').textContent(), /stale.*no current.*claimed/);
  // Re-entering reads fresh owner projections, not a cached running claim.
  await page.locator('.nav-item[data-panel="adapters"]').click();
  await page.waitForFunction(() => document.querySelector('#adapter-inventory-list').children.length === 2);
  await page.evaluate(() => {globalThis.__ARE_INVENTORY_FIXTURE__.held = true;});
  await page.locator('#refresh').click();
  await page.waitForFunction(() => document.querySelector('#adapter-inventory-summary').textContent.startsWith('Reading'));
  assert.equal(await page.locator('#adapter-inventory-list article').count(), 0);
  const before = await page.evaluate(() => globalThis.__ARE_INVENTORY_FIXTURE__.reads);
  await page.locator('#refresh').click();
  assert.equal(await page.evaluate(() => globalThis.__ARE_INVENTORY_FIXTURE__.reads), before, 'No duplicate held read.');
  await page.evaluate(() => {const f = globalThis.__ARE_INVENTORY_FIXTURE__; f.held = false; f.release();});
  await page.waitForFunction(() => document.querySelector('#adapter-inventory-list').children.length === 2);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
});

test('an unavailable additional-source reading also becomes stale instead of persisting indefinitely', options, async t => {
  const page = await fixture(t, true);
  assert.match(await page.locator('#adapter-inventory-summary').innerText(), /^0 of 1/);
  await page.locator('.nav-item[data-panel="appearance"]').click();
  await page.evaluate(() => {
    globalThis.__ARE_INVENTORY_FIXTURE__.now += 10_001;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(await page.locator('#adapter-inventory-list article').count(), 0);
  assert.match(await page.locator('#adapter-inventory-summary').textContent(), /stale/);
});
