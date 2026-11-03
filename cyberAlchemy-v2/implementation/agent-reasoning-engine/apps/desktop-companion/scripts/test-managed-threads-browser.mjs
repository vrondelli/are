#!/usr/bin/env node
// Explicit disposable owned-client -> authenticated observation -> native Rust
// projection -> real browser proof. No Tauri GUI, installation or paid provider.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream, readFileSync, statSync} from 'node:fs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {isAbsolute, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {digestValue} from '../../../packages/codex-app-server-wrapper/src/canonical.mjs';
import {validObjectiveContinuityObservation, validPlanSourceObservation, validRetainedThreadFacts} from '../../../packages/codex-app-server-wrapper/src/thread-observation.mjs';

export const STAGES = Object.freeze(['active', 'completed', 'restart-completed', 'interrupted-objective',
  'retained-context-refused', 'retained-source-drift', 'retained-source-restored']);
const PINNED_CODEX_SHA256 = '3b1015a94344ae22f8556b22ab86f22a2d66a436a36f493a1583088e0831efe1';
const repo = fileURLToPath(new URL('../../../../../', import.meta.url));
const appRoot = fileURLToPath(new URL('../', import.meta.url));
const wrapper = fileURLToPath(new URL('../../../packages/codex-app-server-wrapper/', import.meta.url));

export function validProbeObservation(message, expectedStage) {
  if (!message || typeof message !== 'object' || Array.isArray(message)
    || Object.keys(message).sort().join(',') !== 'observation,observation_digest,schema_version,stage'
    || message.schema_version !== 'are.managed-thread-probe-observation/v1'
    || !STAGES.includes(expectedStage) || message.stage !== expectedStage
    || Buffer.byteLength(JSON.stringify(message)) > 128 * 1024
    || message.observation_digest !== digestValue(message.observation)) return false;
  const value = message.observation, row = value?.threads?.[0];
  return value?.schema_version === 'are.gateway-thread-observation/v1'
    && value.authority_effect === 'none' && value.source === 'gateway-in-process'
    && value.scope === 'gateway-backend-threads-not-host-activation'
    && value.thread_count === 1 && value.page_offset === 0 && value.next_offset === null
    && Array.isArray(value.threads) && value.threads.length === 1
    && /^backend-thread:[a-f0-9]{64}$/.test(row?.thread_ref ?? '')
    && /^gateway-consumer:[a-f0-9]{64}$/.test(row?.consumer_ref ?? '')
    && row.phase === (expectedStage.startsWith('retained-') ? 'retained-state' : expectedStage === 'active' ? 'turn-active' : 'turn-completed')
    && validRetainedThreadFacts(row)
    && validObjectiveContinuityObservation(row.objective_continuity)
    && row.objective_continuity?.status === 'observed' && row.objective_continuity.active_count === 1
    && row.objective_continuity.suspended_count === (expectedStage === 'interrupted-objective' ? 1 : 0)
    && row.plan_obligation_count === 35 && row.plan_completed_count === 0 && row.plan_open_decision_count === 11
    && row.plan_sources != null && validPlanSourceObservation(row.plan_sources, row.plan_context_digest)
    && row.plan_sources.source_count === 12
    && row.plan_sources.status === (expectedStage === 'retained-source-drift' ? 'unverified-at-read' : 'verified-at-read');
}

export function probeAcknowledgement(message, ok) {
  return {schema_version: 'are.companion-thread-probe-ack/v1', stage: message.stage,
    observation_digest: message.observation_digest, ok};
}

async function hashFile(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path, {highWaterMark: 1024 * 1024})) hash.update(chunk);
  return hash.digest('hex');
}

function execute(command, args, {input = null, timeout = 15000, maxBytes = 1024 * 1024} = {}) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, {cwd: repo, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform === 'linux'});
    let out = '', err = '', settled = false;
    const finish = error => {if (settled) return; settled = true; clearTimeout(timer);
      error ? fail(error) : done({out, err});};
    const killOwnedGroup = () => {try {process.platform === 'linux' ? process.kill(-child.pid, 'SIGKILL') : child.kill('SIGKILL');} catch {}};
    const timer = setTimeout(() => {killOwnedGroup(); finish(new Error('thread.join-process-timeout'));}, timeout);
    child.once('error', () => finish(new Error('thread.join-process-unavailable')));
    child.stdout.on('data', bytes => {out += bytes; if (Buffer.byteLength(out) > maxBytes) {
      killOwnedGroup(); finish(new Error('thread.join-process-output-too-large'));}});
    child.stderr.on('data', bytes => {err = (err + bytes).slice(-4000);});
    child.once('close', code => finish(code === 0 ? null : new Error('thread.join-process-failed')));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

async function buildNativeProbe() {
  const result = await execute(resolve(repo, 'tools/toolchain/run-desktop'), ['cargo', 'test', '--offline', '--locked',
    '-j', '2', '--no-run', '--message-format=json', '--manifest-path', resolve(appRoot, 'src-tauri/Cargo.toml')], {timeout: 180000});
  const artifacts = result.out.split('\n').flatMap(line => {try {return [JSON.parse(line)];} catch {return [];}})
    .filter(row => row.reason === 'compiler-artifact' && row.profile?.test && row.target?.name === 'are-companion' && row.executable);
  assert.equal(artifacts.length, 1, 'Use the actual compiled Companion test executable.');
  return artifacts[0].executable;
}

async function nativeProject(executable, snapshot) {
  const input = JSON.stringify({schema_version: 'are.companion-thread-projection-probe/v1',
    offset: 0, snapshot_digest: null, snapshot});
  const result = await execute(executable, ['--ignored', '--exact',
    'thread_projection_join_tests::thread_projection_probe', '--nocapture', '--test-threads=1'], {input});
  const markers = result.out.split('\n').filter(line => line.includes('ARE_THREAD_PROJECTION_PROBE:'));
  assert.equal(markers.length, 1);
  return JSON.parse(markers[0].split('ARE_THREAD_PROJECTION_PROBE:')[1]);
}

export async function runManagedThreadsBrowser(binary) {
  assert.equal(process.platform, 'linux', 'This explicitly selected join is Linux only.');
  assert.ok(typeof binary === 'string' && isAbsolute(binary) && statSync(binary).isFile(), 'Supply the exact installed Codex binary.');
  assert.equal(await hashFile(binary), PINNED_CODEX_SHA256, 'Native source drift refuses before fixture allocation.');
  const version = await execute(binary, ['--version']);
  assert.equal(version.out.trim(), 'codex-cli 0.162.0-alpha.2');
  // Resolve optional browser tools before starting any managed native session.
  assert.ok(process.env.ARE_PLAYWRIGHT_ROOT && process.env.ARE_CHROMIUM, 'Explicit existing Playwright and Chromium paths are required.');
  const {chromium} = createRequire(import.meta.url)(process.env.ARE_PLAYWRIGHT_ROOT);
  const executable = await buildNativeProbe();
  const hashes = {};
  for (const path of ['ui/app.js', 'ui/app.css', 'ui/dashboard.html', 'src-tauri/src/main.rs']) hashes[path] = await hashFile(resolve(appRoot, path));
  const canaryPath = resolve(wrapper, 'scripts/managed-objective-restart-canary.mjs');
  hashes['native-canary'] = await hashFile(canaryPath);
  hashes['wrapper-runtime'] = await hashFile(resolve(wrapper, 'src/wrapper.mjs'));
  hashes['canary-option-contract'] = await hashFile(resolve(wrapper, 'scripts/managed-restart-options.mjs'));
  hashes['joining-script'] = await hashFile(fileURLToPath(import.meta.url));
  hashes['native-probe-executable'] = await hashFile(executable);
  const files = new Map([['/', ['dashboard.html', 'text/html']], ['/app.css', ['app.css', 'text/css']], ['/app.js', ['app.js', 'text/javascript']]]);
  let current = null, lastRaw = null, sourceLost = false, server, browser, child;
  const checks = [], stages = [], errors = [];
  const check = (name, truth) => {assert.ok(truth, name); checks.push(name);};
  let failure = null, queue = Promise.resolve();
  try {
    server = createServer((request, response) => {
      const path = new URL(request.url, 'http://localhost').pathname;
      if (path === '/thread-snapshot') {
        if (sourceLost || !current) {response.writeHead(503); response.end(); return;}
        response.writeHead(200, {'content-type': 'application/json'}); response.end(JSON.stringify(current)); return;
      }
      const asset = files.get(path);
      if (!asset) {response.writeHead(404); response.end(); return;}
      response.writeHead(200, {'content-type': asset[1]}); response.end(readFileSync(resolve(appRoot, 'ui', asset[0])));
    });
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    browser = await chromium.launch({executablePath: process.env.ARE_CHROMIUM, args: ['--no-sandbox']});
    const page = await browser.newPage({viewport: {width: 1200, height: 850}});
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      globalThis.__TAURI__ = {core: {invoke: async name => {
        if (name === 'get_preferences') return {skin: 'verdant', orbPlacement: 'center'};
        if (name !== 'get_thread_snapshot') throw new Error('not-configured');
        const response = await fetch('/thread-snapshot');
        if (!response.ok) throw new Error('thread.unavailable');
        return response.json();
      }}};
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const inspectStage = async message => {
      assert.equal(validProbeObservation(message, STAGES[stages.length]), true, 'Actual observation must match the exact stage and owner facts.');
      const projected = await nativeProject(executable, message.observation);
      assert.equal(projected.ok, true, projected.reason);
      current = projected.snapshot;
      lastRaw = message.observation;
      const raw = message.observation.threads[0], row = current.threads[0];
      assert.deepEqual(row.objectiveContinuity, raw.objective_continuity);
      assert.deepEqual(row.planSources, raw.plan_sources);
      assert.equal(row.threadRef, raw.thread_ref);
      assert.equal(row.planObligationCount, 35);
      check(`${message.stage}: actual native projection preserves exact owner and35/11 plan without product completion`,
        row.planCompletedCount === 0 && row.planOpenDecisionCount === 11);
      await page.locator('.nav-item[data-panel="overview"]').click();
      await page.locator('.nav-item[data-panel="threads"]').click();
      await page.waitForFunction(() => document.getElementById('thread-observation-status')?.textContent === 'Observed');
      await page.waitForFunction(digest => document.querySelector('#thread-list .thread-evidence-details code')?.textContent.includes(digest), row.objectiveContinuity.state_digest);
      const objective = await page.locator('.thread-objective-continuity').innerText();
      check(`${message.stage}: real DOM shows retained objectives independently of turn phase`,
        objective.includes(`1 active · ${row.objectiveContinuity.suspended_count} suspended`)
          && objective.includes('not running turns or completed work'));
      check(`${message.stage}: real DOM retains full35 declared plan and11 unresolved choices`,
        (await page.locator('.thread-plan-progress').innerText()).includes('0/35 obligations complete')
          && (await page.locator('.thread-plan-progress').innerText()).includes('11 open decisions'));
      await page.getByRole('button', {name: `Inspect state and evidence for backend thread ${row.threadRef.slice(-8)}`}).click();
      await page.locator('.thread-evidence-details summary').click();
      const sourceLabel = await page.locator('.thread-plan-sources').innerText();
      check(`${message.stage}: real DOM distinguishes live source verification from declared plan state`,
        row.planSources.status === 'unverified-at-read'
          ? sourceLabel.includes('unverified at read') && sourceLabel.includes('cannot currently be confirmed')
          : sourceLabel.includes('verified at read · 12 exact selected files')
            && sourceLabel.includes('does not verify product completion or admit a model turn'));
      const evidence = await page.locator('.thread-evidence-details code').innerText();
      check(`${message.stage}: expanded DOM binds the exact plan source observation and pinned selection`,
        evidence.includes(row.planSources.observation_digest) && evidence.includes(row.planSources.selection_digest));
      if (message.stage.startsWith('retained-')) {
        for (const key of ['reasoningEpochDigest', 'checkpointDigest', 'latestFrontierDigest',
          'latestFrontierEventSequence', 'lastCompletionStatus']) assert.equal(row[key], null);
        check(`${message.stage}: retained state never masquerades as model admission`,
          (await page.locator('.thread-card > span').innerText()).toLowerCase() === 'retained are state · no model admission observed'
          && evidence.includes('No model reasoning epoch or admission checkpoint'));
      }
      check(`${message.stage}: expanded DOM has the exact native owner state digest`,
        (await page.locator('.thread-evidence-details code').innerText()).includes(row.objectiveContinuity.state_digest));
      await page.setViewportSize({width: 340, height: 740});
      check(`${message.stage}: narrow real-data thread evidence stays within viewport`,
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.setViewportSize({width: 1200, height: 850});
      // Close using actual controls; the next read must preserve a valid source,
      // not a hand-written fake adapter epoch or arbitrary timestamp rewrite.
      await page.locator('.thread-evidence-details summary').click();
      await page.getByRole('button', {name: `Close state and evidence for backend thread ${row.threadRef.slice(-8)}`}).click();
      stages.push({stage: message.stage, observation_digest: message.observation_digest,
        gateway_epoch: message.observation.runtime_epoch_id, state_digest: row.objectiveContinuity.state_digest,
        active_count: row.objectiveContinuity.active_count, suspended_count: row.objectiveContinuity.suspended_count,
        phase: row.phase, plan_context_digest: row.planContextDigest, snapshot_digest: message.observation.snapshot_digest,
        plan_source_status: row.planSources.status, plan_source_digest: row.planSources.observation_digest,
        selection_digest: row.planSources.selection_digest});
    };
    child = spawn(process.execPath, [canaryPath, binary, '--requirement-tracking', '--finishing-plan', '--candidate-codex-0162',
      '--companion-threads-observation'], {cwd: repo, stdio: ['ignore', 'pipe', 'pipe', 'ipc']});
    let stdout = '', stderr = '';
    child.stdout.on('data', data => {stdout += data;
      if (Buffer.byteLength(stdout) > 1024 * 1024) {failure = new Error('thread.join-native-output-too-large');
        if (child.connected) child.disconnect();}});
    child.stderr.on('data', data => {stderr = (stderr + data).slice(-12000);});
    child.on('message', message => {queue = queue.then(async () => {
      try {await inspectStage(message); child.send(probeAcknowledgement(message, true));}
      catch (error) {failure = error; if (child.connected) child.send(probeAcknowledgement(message, false));}
    });});
    const code = await new Promise((done, fail) => {
      const timer = setTimeout(() => {if (child.connected) child.disconnect(); fail(new Error('thread.join-native-canary-timeout'));}, 180000);
      child.once('error', () => {clearTimeout(timer); fail(new Error('thread.join-native-canary-unavailable'));});
      child.once('close', code => {clearTimeout(timer); done(code);});
    });
    await queue;
    if (failure) throw failure;
    assert.equal(code, 0, stderr);
    const native = JSON.parse(stdout.trim());
    assert.equal(native.ok, true);
    assert.deepEqual(native.companion_thread_observation_stages, STAGES);
    assert.equal(native.local_model_calls, 3); assert.equal(native.external_model_calls, 0);
    assert.equal(native.current_desktop_task_control, false);
    assert.deepEqual(native.retained_plan_source_probe.read_statuses, ['verified-at-read', 'unverified-at-read', 'verified-at-read']);
    assert.equal(native.retained_plan_source_probe.actual_context_budget_refused, true);
    assert.equal(native.retained_plan_source_probe.model_calls_for_retained_owner, 0);
    assert.equal(native.retained_plan_source_probe.read_only_owner_state, true);
    assert.notEqual(stages[1].gateway_epoch, stages[2].gateway_epoch, 'The managed restart must actually replace the owning gateway.');
    assert.notEqual(stages[1].state_digest, stages[2].state_digest, 'The continuation has a new explicit owner successor.');
    assert.notEqual(stages[3].gateway_epoch, stages[4].gateway_epoch, 'Retained-only state must belong to a separate actual owner.');
    for (const field of ['gateway_epoch', 'state_digest', 'plan_context_digest', 'selection_digest']) {
      assert.equal(stages[4][field], stages[5][field]); assert.equal(stages[4][field], stages[6][field]);
    }
    check('actual copied source drift changes read-time proof and exact restoration recovers it without owner mutation',
      stages[4].snapshot_digest !== stages[5].snapshot_digest && stages[4].snapshot_digest === stages[6].snapshot_digest
        && stages[4].plan_source_digest !== stages[5].plan_source_digest && stages[4].plan_source_digest === stages[6].plan_source_digest);
    // Native parser negatives use explicitly modified disposable observations;
    // their results are not presented as real owner state.
    const retainedSource = current;
    for (const [name, mutation] of [
      ['incomplete', () => ({schema_version: 'are.gateway-thread-observation/v1'})],
      ['stale', value => ({...value, observed_at_unix_ms: Date.now() - 6000})],
      ['future phase', value => {value.threads[0].phase = 'future-phase'; return value;}],
      ['over-limit suspended count', value => {value.threads[0].objective_continuity.suspended_count = 17; return value;}],
      ['private objective field', value => {value.threads[0].objective_continuity.prompt = 'must not reach renderer'; return value;}],
      ['foreign plan source binding', value => {value.threads[0].plan_sources.plan_context_digest = 'f'.repeat(64); return value;}],
      ['private plan source path', value => {value.threads[0].plan_sources.source_path = '/private/not-for-renderer'; return value;}],
      ['unknown source status', value => {value.threads[0].plan_sources.status = 'all-product-work-complete'; return value;}],
      ['invented retained model checkpoint', value => {value.threads[0].checkpoint_digest = 'f'.repeat(64); return value;}],
    ]) {
      assert.equal((await nativeProject(executable, mutation(structuredClone(lastRaw)))).ok, false);
      check(`native parser rejects ${name} observation before browser delivery`, true);
    }
    sourceLost = true;
    await page.locator('.nav-item[data-panel="overview"]').click();
    await page.locator('.nav-item[data-panel="threads"]').click();
    await page.waitForFunction(() => document.getElementById('thread-observation-status')?.textContent === 'Unavailable');
    check('actual owner shutdown withdraws current objective counts in the browser',
      (await page.locator('.thread-objective-continuity').innerText()).includes('last seen only; no current counts'));
    check('owner shutdown removes current decision actions rather than enabling a retry',
      await page.locator('#thread-list .text-link').count() === 0);
    await page.getByRole('button', {name: `Inspect state and evidence for backend thread ${current.threads[0].threadRef.slice(-8)}`}).click();
    await page.locator('.thread-evidence-details summary').click();
    check('owner shutdown withdraws current source verification and provenance',
      (await page.locator('.thread-plan-sources').innerText()).includes('last seen only; no current verification claim')
      && !(await page.locator('.thread-evidence-details code').innerText()).includes('Plan source observation')
      && !(await page.locator('.thread-evidence-details code').innerText()).includes('Pinned plan selection'));
    assert.equal(retainedSource, current); // No timestamp refresh or fabricated replacement source.
    check('browser has no uncaught errors', errors.length === 0);
    for (const path of ['ui/app.js', 'ui/app.css', 'ui/dashboard.html', 'src-tauri/src/main.rs']) assert.equal(await hashFile(resolve(appRoot, path)), hashes[path]);
    assert.equal(await hashFile(canaryPath), hashes['native-canary']);
    assert.equal(await hashFile(resolve(wrapper, 'src/wrapper.mjs')), hashes['wrapper-runtime']);
    assert.equal(await hashFile(resolve(wrapper, 'scripts/managed-restart-options.mjs')), hashes['canary-option-contract']);
    assert.equal(await hashFile(fileURLToPath(import.meta.url)), hashes['joining-script']);
    assert.equal(await hashFile(executable), hashes['native-probe-executable']);
    return {schema_version: 'are.managed-threads-ui-join/v1', ok: true, checks, stages, source_hashes: hashes,
      native_codex_sha256: PINNED_CODEX_SHA256, native, external_model_calls: 0, current_chat_control: false,
      installed_companion_qualified: false, authority_effect: 'none'};
  } finally {
    if (child?.connected) child.disconnect(); // Canary sees disconnect and unwinds its own private state.
    let cleanupError = null;
    if (child && child.exitCode === null && child.signalCode === null) await new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error('thread.join-canary-cleanup-incomplete')), 35000);
      child.once('close', () => {clearTimeout(timer); done();});
    }).catch(error => {cleanupError = error;});
    if (browser) await browser.close();
    if (server) await new Promise(done => server.close(done));
    if (cleanupError) throw cleanupError;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: test-managed-threads-browser.mjs ABSOLUTE_PINNED_CODEX');
    process.stdout.write(`${JSON.stringify(await runManagedThreadsBrowser(process.argv[2]))}\n`);
  } catch (error) {
    process.stderr.write(`${JSON.stringify({schema_version: 'are.managed-threads-ui-join/v1', ok: false,
      reason: error.message, external_model_calls: 0, current_chat_control: false, authority_effect: 'none'})}\n`);
    process.exitCode = 1;
  }
}
