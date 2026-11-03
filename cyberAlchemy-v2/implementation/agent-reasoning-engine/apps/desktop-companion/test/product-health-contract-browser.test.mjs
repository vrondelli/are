import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import test from 'node:test';

const enabled = Boolean(process.env.ARE_PLAYWRIGHT_ROOT && process.env.ARE_CHROMIUM);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

test('product diagnostic refuses incompatible reads and recovers without changing other sources',
  {skip: !enabled, timeout: 45_000}, async t => {
    const evidence = process.env.ARE_PRODUCT_HEALTH_EVIDENCE?.trim();
    const output = evidence ? resolve(evidence) : null;
    if (output && existsSync(output)) throw Error('Refusing to overwrite existing browser evidence');
    const assets = new Map([['/', ['dashboard.html', 'text/html']], ['/app.js', ['app.js', 'text/javascript']],
      ['/app.css', ['app.css', 'text/css']]]);
    const server = createServer((request, response) => {
      const path = new URL(request.url, 'http://localhost').pathname;
      if (path === '/favicon.ico') {response.writeHead(204).end(); return;}
      const asset = assets.get(path);
      if (!asset) {response.writeHead(404).end(); return;}
      response.writeHead(200, {'content-type': asset[1]}).end(readFileSync(new URL(`../ui/${asset[0]}`, import.meta.url)));
    });
    let browser;
    t.after(async () => {try {await browser?.close();} finally {await new Promise(done => server.close(done));}});
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const {chromium} = createRequire(import.meta.url)(process.env.ARE_PLAYWRIGHT_ROOT);
    browser = await chromium.launch({executablePath: process.env.ARE_CHROMIUM, headless: true, args: ['--no-sandbox']});
    const context = await browser.newContext({viewport: {width: 360, height: 760}, reducedMotion: 'reduce'});
    await context.tracing.start({screenshots: true, snapshots: true, sources: true});
    const page = await context.newPage(); page.setDefaultTimeout(3000);
    const errors = [], consoles = [], requests = [], blocked = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => consoles.push({type: message.type(), text: message.text()}));
    page.on('request', request => requests.push({url: request.url(), method: request.method()}));
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      blocked.push(route.request().url()); return route.abort();
    });
    await page.addInitScript(() => {
      const valid = {schemaVersion: 'are.companion-health/v1', status: 'PASS', productId: 'fixture:health',
        productVersion: 'fixture', productStatus: 'candidate', nodeVersionMatch: true,
        selectedComponentCount: 1, componentCount: 1, integrationCount: 0,
        closureDigest: 'f'.repeat(64), reasonCodes: [], observedAtUnixMs: Date.now(), authorityEffect: 'none'};
      const fixture = {valid, value: valid, calls: [], unsupported: []};
      globalThis.__ARE_HEALTH_FIXTURE__ = fixture;
      globalThis.__TAURI__ = {core: {invoke: async name => {
        fixture.calls.push(name);
        if (name === 'get_preferences') return {skin: 'verdant', orbPlacement: 'center'};
        if (name === 'get_snapshot') return fixture.value && typeof fixture.value === 'object'
          && !Array.isArray(fixture.value) ? {...fixture.value, observedAtUnixMs: Date.now()} : fixture.value;
        const codes = {get_adapter_snapshot: 'adapter.not-configured', get_adapter_inventory: 'adapter.not-configured',
          get_thread_snapshot: 'thread.not-configured',
          get_decision_snapshot: 'decision.not-configured', get_evolution_snapshot: 'evolution.not-configured',
          get_evolution_signal_snapshot: 'evolution.signals-not-configured'};
        if (codes[name]) throw Error(codes[name]);
        fixture.unsupported.push(name); throw Error('Unexpected bridge command');
      }}};
    });
    await page.goto(origin);
    await page.waitForFunction(() => document.getElementById('diagnostic-product-posture').textContent === 'Diagnostic passed');
    // Narrow layout hides numeric decorations; locate the user-facing section name.
    await page.getByRole('navigation', {name: 'Sections', exact: true})
      .getByRole('button', {name: /Evidence$/u}).click();
    await page.waitForFunction(() => ['adapter', 'thread', 'decision', 'evolution', 'evolution-signal']
      .every(source => document.getElementById(`diagnostic-${source}-posture`).textContent === 'Not configured'));
    const independent = await page.evaluate(() => ['adapter', 'thread', 'decision', 'evolution', 'evolution-signal']
      .map(source => document.getElementById(`diagnostic-${source}-posture`).textContent));
    const refresh = page.getByRole('button', {name: 'Refresh view', exact: true});
    const reread = async expected => {
      await refresh.focus(); await page.keyboard.press('Enter');
      await page.waitForFunction(expected => document.getElementById('diagnostic-product-posture').textContent === expected, expected);
      assert.equal(await refresh.evaluate(element => document.activeElement === element), true);
    };
    const cases = [
      ['missing authority', {delete: 'authorityEffect'}], ['claimed authority', {authorityEffect: 'apply'}],
      ['unknown field', {privateInput: 'untrusted'}], ['runtime match string', {nodeVersionMatch: 'true'}],
      ['excess count', {componentCount: 129}], ['selected exceeds total', {selectedComponentCount: 2}],
      ['null PASS digest', {closureDigest: null}], ['PASS finding', {reasonCodes: ['fixture.failure']}],
      ['unknown status', {status: 'READY'}], ['control metadata', {productId: 'bad\nidentity'}],
      ['UTF8 bound', {productVersion: 'é'.repeat(129)}], ['null root', null], ['array root', []], ['string root', 'PASS'],
    ];
    let rejectedScreenshot, rejectedAria, rejectedSemantics, rejectedLayout;
    const findings = [];
    for (const [name, change] of cases) {
      await page.evaluate(change => {
        const f = globalThis.__ARE_HEALTH_FIXTURE__;
        f.value = change === null || Array.isArray(change) || typeof change !== 'object'
          ? change : {...f.valid, productId: 'must-not-be-adopted', ...change};
        if (change?.delete) {delete f.value[change.delete]; delete f.value.delete;}
      }, change);
      await reread('Incompatible');
      const state = await page.evaluate(() => ({
        healthy: document.getElementById('connection-banner').classList.contains('healthy'),
        id: document.getElementById('product-id').textContent,
        detail: document.getElementById('connection-detail').textContent,
        code: document.getElementById('diagnostic-product-read-code').textContent,
        independent: ['adapter', 'thread', 'decision', 'evolution', 'evolution-signal']
          .map(source => document.getElementById(`diagnostic-${source}-posture`).textContent),
      }));
      assert.equal(state.healthy, false); assert.equal(state.id, 'fixture:health');
      assert.match(state.detail, /last seen, not current health/u);
      assert.equal(state.code, 'product.observation-incompatible');
      assert.deepEqual(state.independent, independent);
      findings.push({fixture: name, expected: 'refused-before-adoption', observed: 'refused-before-adoption', status: 'pass',
        sourceCard: 'docs/PRODUCT-HEALTH-CONTRACT-2026-10-10.md#evidence-card-native-product-projection', claimClass: 'hard_gate'});
      if (!rejectedScreenshot) {
        rejectedScreenshot = await page.screenshot({fullPage: true});
        rejectedAria = await page.locator('body').ariaSnapshot();
        rejectedSemantics = await page.evaluate(() => ({buttons: [...document.querySelectorAll('button')]
          .map(element => ({text: element.textContent.trim(), ariaLabel: element.getAttribute('aria-label'),
            disabled: element.disabled})), focusedId: document.activeElement.id}));
        rejectedLayout = await page.evaluate(() => ({viewport: innerWidth, scrollWidth: document.documentElement.scrollWidth,
          sevenPanels: document.querySelectorAll('.nav-item').length}));
      }
      await page.evaluate(() => {const f = globalThis.__ARE_HEALTH_FIXTURE__; f.value = {...f.valid};});
      await reread('Diagnostic passed');
      assert.equal(await page.locator('#connection-banner').evaluate(e => e.classList.contains('healthy')), true);
    }
    // A legitimate diagnostic FAIL is current evidence, not an unreadable source.
    await page.evaluate(() => {const f = globalThis.__ARE_HEALTH_FIXTURE__;
      f.value = {...f.valid, status: 'FAIL', closureDigest: null, reasonCodes: ['fixture.failed-check']};});
    await reread('Diagnostic FAIL');
    assert.equal(await page.locator('#connection-banner').evaluate(e => e.classList.contains('healthy')), false);
    // Avoid inventing a policy: the native contract permits Unicode, uppercase hex and boolean mismatch.
    await page.evaluate(() => {const f = globalThis.__ARE_HEALTH_FIXTURE__;
      f.value = {...f.valid, productId: 'Máquina', nodeVersionMatch: false, closureDigest: 'A'.repeat(64)};});
    await reread('Diagnostic passed');
    assert.equal(await page.locator('#node-match').textContent(), 'Mismatch');
    const bridge = await page.evaluate(() => globalThis.__ARE_HEALTH_FIXTURE__);
    assert.deepEqual(bridge.unsupported, []);
    assert.ok(bridge.calls.every(name => /^get_/u.test(name)));
    assert.deepEqual(errors, []); assert.deepEqual(blocked, []);
    assert.ok(requests.every(request => new URL(request.url).origin === origin && request.method === 'GET'));
    assert.ok(rejectedLayout.scrollWidth <= rejectedLayout.viewport + 1);
    assert.equal(rejectedLayout.sevenPanels, 7);
    t.diagnostic(`14 rejected fixtures + recovery; legitimate FAIL and false-positive guard; ${bridge.calls.length} read commands, 0 mutations/external requests`);
    if (!output) {await context.tracing.stop(); return;}
    const write = (path, value) => {
      const target = resolve(output, path); mkdirSync(resolve(target, '..'), {recursive: true});
      writeFileSync(target, value, {flag: 'wx'});
    };
    mkdirSync(output, {recursive: true});
    const json = (path, value) => write(path, `${JSON.stringify(value, null, 2)}\n`);
    json('run-metadata.json', {schemaVersion: 'are.companion-ui-evidence/v1', mode: 'validate-interface/report',
      observedAt: new Date().toISOString(), target: 'actual dashboard assets with synthetic loopback native bridge',
      headless: true, browserVersion: browser.version(), viewport: {width: 360, height: 760},
      authorityEffect: 'none', installedAcceptance: false,
      sourceHashes: Object.fromEntries(['dashboard.html', 'app.js', 'app.css'].map(file =>
        [file, hash(readFileSync(new URL(`../ui/${file}`, import.meta.url)))])),
      testSha256: hash(readFileSync(new URL(import.meta.url))),
      fixtureCalibration: 'bounded source-contract fixtures only; no reusable UX validator promotion',
      coverage: {layers: ['source contract', 'keyboard reread', 'DOM boundary', 'narrow layout'],
        fullAccessibility: false, nativeOS: false, usability: false}});
    json('findings.json', {status: 'pass', findings, legitimateFail: 'observed-diagnostic-failure',
      falsePositiveGuard: 'bounded Unicode, uppercase digest and boolean mismatch accepted', humanResidue: true});
    json('console-network.json', {errors, consoles, requests, blocked, bridgeCalls: bridge.calls,
      unsupportedCommands: bridge.unsupported, mutations: 0, externalRequests: 0});
    json('accessibility/dom-semantics.json', {scope: 'limited DOM semantics only; no axe or full WCAG claim', ...rejectedSemantics});
    write('aria/rejected.yml', rejectedAria);
    write('screenshots/rejected.png', rejectedScreenshot);
    json('measurements/layout.json', rejectedLayout);
    write('summary.md', '# Product diagnostic display boundary\n\nPASS: 14 malformed reads refused before adoption, each recovered; legitimate FAIL and false-positive guard passed. Keyboard focus retained; narrow viewport and seven navigation destinations checked. Zero mutation commands or external requests.\n\nScope: actual web assets with synthetic read-only bridge, headless Chromium. Native OS, installed packages, assistive technologies, usability and resource limits remain unqualified. Source card and open questions: docs/PRODUCT-HEALTH-CONTRACT-2026-10-10.md.\n');
    write('residue-ledger.yml', 'status: bounded-source-proof\nauthority_effect: none\nopen:\n  - native Linux and Windows interactions\n  - assistive technology and full accessibility audit\n  - real-user comprehension and trust\n  - screenshot human review\n  - resource and installed-package qualification\n  - reusable UX validator promotion\n');
    mkdirSync(resolve(output, 'traces'), {recursive: true});
    await context.tracing.stop({path: resolve(output, 'traces/journey.zip')});
    t.diagnostic(`Structured browser evidence: ${output}`);
  });
