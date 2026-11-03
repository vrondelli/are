// Explicit test-side observer: native DSH read -> production Rust -> Chromium.
// No installed AppHandle/WebView, runtime profile, or model writer is created.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream, readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {digestValue} from '../../../packages/codex-app-server-wrapper/src/canonical.mjs';
import {validDshPlanHeadSummary} from '../../../packages/codex-app-server-wrapper/src/dsh-objective-checkpoint-observation.mjs';

export const DSH_JOIN_STAGES = Object.freeze(['first-host:active', 'first-host:verified', 'first-host:drift', 'first-host:restored',
  'fresh-resumed-host:verified', 'fresh-resumed-host:drift', 'fresh-resumed-host:restored']);
const root = fileURLToPath(new URL('../../../../../', import.meta.url));
const app = fileURLToPath(new URL('../', import.meta.url));
const MAX_ADAPTER_BYTES = 16 * 1024;

// This guard checks this particular finishing journey, not every adapter schema.
// The production Rust parser remains responsible for the complete projection.
export function validDshJoinObservation(value, stage) {
  if (!DSH_JOIN_STAGES.includes(stage) || !value || typeof value !== 'object' || Array.isArray(value)
    || Buffer.byteLength(JSON.stringify(value)) > MAX_ADAPTER_BYTES
    || value.schema_version !== 'are.adapter-observation/v1' || value.source !== 'dsh-web-host-process'
    || value.selected_backend_adapter_id !== 'deepseek-harness-web/are-v1' || value.authority_effect !== 'none'
    || typeof value.runtime_epoch_id !== 'string' || !value.runtime_epoch_id || value.runtime_epoch_id.length > 256
    || !Number.isSafeInteger(value.observed_at_unix_ms) || value.observed_at_unix_ms < 0
    || value.dsh_web_activity?.status !== 'observed' || value.dsh_web_activity.active_agent_count !== 1
    || value.dsh_web_activity.omitted_agent_count !== 0 || !Array.isArray(value.dsh_web_activity.agents)
    || value.dsh_web_activity.agents.length !== 1) return false;
  const row = value.dsh_web_activity.agents[0], head = row?.are_plan_head;
  return /^backend-thread:[a-f0-9]{64}$/.test(row?.thread_ref ?? '')
    && row.native_turn_state === (stage.endsWith(':active') ? 'open-observed' : 'closed-observed')
    && row.last_turn_evidence === (stage.endsWith(':active') ? 'model-entry-retained' : 'terminal-retained')
    && validDshPlanHeadSummary(head) && head.status === 'checkpoint-retained'
    && head.sources === (stage.endsWith(':drift') ? 'unverified-at-read' : 'verified-at-read')
    && head.selection_relation === 'matches-startup' && head.plan_progress.obligation_count === 35
    && head.plan_progress.completed_count === 0 && head.plan_progress.open_decision_count === 11
    && head.plan_progress.active_slice_ordinal === 31;
}

async function hashFile(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path, {highWaterMark: 1024 * 1024})) hash.update(bytes);
  return hash.digest('hex');
}

function execute(command, args, {input = null, timeout = 15000, maxBytes = 1024 * 1024} = {}) {
  return new Promise((done, fail) => {
    const env = {...process.env};
    // The observation-only probe has no Companion launch declaration. Never
    // inherit another managed client's launch posture into this disposable test.
    for (const key of ['ARE_MANAGED_CLIENT_TURN_INGRESS', 'ARE_MANAGED_MODEL_ENTRY_BOUNDARY',
      'ARE_COMPANION_GUARDED_PLAN_INPUT']) delete env[key];
    const child = spawn(command, args, {cwd: root, env, detached: process.platform === 'linux', stdio: ['pipe', 'pipe', 'pipe']});
    let out = '', err = '', settled = false;
    const finish = error => {if (settled) return; settled = true; clearTimeout(timer);
      error ? fail(error) : done({out, err});};
    const kill = () => {try {process.platform === 'linux' ? process.kill(-child.pid, 'SIGKILL') : child.kill('SIGKILL');} catch {}};
    const timer = setTimeout(() => {kill(); finish(new Error('dsh.join-process-timeout'));}, timeout);
    child.once('error', () => finish(new Error('dsh.join-process-unavailable')));
    child.stdout.on('data', bytes => {out += bytes; if (Buffer.byteLength(out) > maxBytes) {
      kill(); finish(new Error('dsh.join-process-output-too-large'));}});
    child.stderr.on('data', bytes => {err = (err + bytes).slice(-4000);});
    child.once('close', code => finish(code === 0 ? null : new Error(`dsh.join-process-failed: ${err}`)));
    child.stdin.on('error', () => {}); child.stdin.end(input);
  });
}

async function buildProbe() {
  const result = await execute(resolve(root, 'tools/toolchain/run-desktop'), ['cargo', 'test', '--offline', '--locked',
    '-j', '2', '--no-run', '--message-format=json', '--manifest-path', resolve(app, 'src-tauri/Cargo.toml')], {timeout: 180000});
  const rows = result.out.split('\n').flatMap(line => {try {return [JSON.parse(line)];} catch {return [];}});
  const artifacts = rows.filter(row => row.reason === 'compiler-artifact' && row.profile?.test
    && row.target?.name === 'are-companion' && row.executable);
  assert.equal(artifacts.length, 1, 'Use the actual compiled Companion test executable.');
  return artifacts[0].executable;
}

export async function createDshOwnerBrowserProbe() {
  assert.equal(process.platform, 'linux', 'This explicit construction join is Linux-only.');
  assert.ok(process.env.ARE_PLAYWRIGHT_ROOT && process.env.ARE_CHROMIUM,
    'Select existing Playwright and Chromium paths before native fixture allocation.');
  const {chromium} = createRequire(import.meta.url)(process.env.ARE_PLAYWRIGHT_ROOT);
  const executable = await buildProbe();
  const paths = ['ui/app.js', 'ui/app.css', 'ui/dashboard.html', 'src-tauri/src/main.rs'].map(path => resolve(app, path));
  paths.push(fileURLToPath(import.meta.url), executable,
    resolve(root, 'implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter/test/web-host-owned-native-turn.test.mjs'));
  const hashes = Object.fromEntries(await Promise.all(paths.map(async path => [path, await hashFile(path)])));
  const project = async snapshot => {
    const result = await execute(executable, ['--ignored', '--exact',
      'adapter_projection_join_tests::adapter_projection_probe', '--nocapture', '--test-threads=1'],
    {input: JSON.stringify({schema_version: 'are.companion-adapter-projection-probe/v1', snapshot})});
    const markers = result.out.split('\n').filter(line => line.includes('ARE_ADAPTER_PROJECTION_PROBE:'));
    assert.equal(markers.length, 1);
    return JSON.parse(markers[0].split('ARE_ADAPTER_PROJECTION_PROBE:')[1]);
  };
  let current = {ok: false, reason: 'adapter.not-configured'}, browser, server, page, lastRaw;
  const stages = [], checks = [], errors = [];
  const check = (label, valid) => {assert.ok(valid, label); checks.push(label);};
  const close = async () => {
    if (browser) {await browser.close(); browser = null;}
    if (server) {server.closeAllConnections(); await new Promise(done => server.close(done)); server = null;}
  };
  try {
    const assets = new Map([['/', ['dashboard.html', 'text/html']], ['/app.js', ['app.js', 'text/javascript']],
      ['/app.css', ['app.css', 'text/css']]]);
    server = createServer((request, response) => {
      const path = new URL(request.url, 'http://localhost').pathname;
      if (path === '/adapter-snapshot') {
        response.writeHead(200, {'content-type': 'application/json'}); response.end(JSON.stringify(current)); return;
      }
      const asset = assets.get(path);
      if (!asset) {response.writeHead(404).end(); return;}
      response.writeHead(200, {'content-type': asset[1]}); response.end(readFileSync(resolve(app, 'ui', asset[0])));
    });
    await new Promise((done, fail) => {server.once('error', fail); server.listen(0, '127.0.0.1', done);});
    browser = await chromium.launch({executablePath: process.env.ARE_CHROMIUM, args: ['--no-sandbox']});
    page = await browser.newPage({viewport: {width: 1200, height: 850}});
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      globalThis.__TAURI__ = {core: {invoke: async name => {
        if (name === 'get_preferences') return {skin: 'verdant', orbPlacement: 'center'};
        if (name !== 'get_adapter_snapshot') throw new Error('not-configured');
        const result = await (await fetch('/adapter-snapshot')).json();
        if (!result.ok) throw new Error(result.reason);
        return result.snapshot;
      }}};
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);

    const render = async result => {
      current = result;
      // app.js is an ES module: exercise the shipped control, not its private
      // functions. Threads refresh reads both independent observation sources.
      await page.locator('#refresh').click();
      const status = result.ok ? 'Observed' : result.reason === 'adapter.observation-stale' ? 'Stale'
        : result.reason === 'adapter.observation-incompatible' ? 'Incompatible' : 'Unavailable';
      await page.waitForFunction(expected =>
        document.getElementById('adapter-observation-status').textContent === expected, status);
    };
    const inspect = async (snapshot, stage) => {
      assert.equal(stage, DSH_JOIN_STAGES[stages.length]);
      assert.equal(validDshJoinObservation(snapshot, stage), true);
      const raw = snapshot.dsh_web_activity.agents[0];
      if (stages.length) assert.equal(raw.thread_ref, stages[0].thread_ref);
      if (stage === 'fresh-resumed-host:verified') assert.notEqual(snapshot.runtime_epoch_id, stages[0].runtime_epoch_id);
      else if (stages.length) assert.equal(snapshot.runtime_epoch_id, stages.at(-1).runtime_epoch_id);
      if (stages.length) assert.equal(raw.are_plan_head.plan_context_digest, stages[0].plan_context_digest);
      const result = await project(snapshot);
      assert.equal(result.ok, true, result.reason);
      const projected = result.snapshot.dshWebActivity.agents[0];
      check(`${stage}: production Rust preserves exact owner, checkpoint and source status`,
        projected.threadRef === raw.thread_ref && projected.arePlanHead.planContextDigest === raw.are_plan_head.plan_context_digest
          && projected.arePlanHead.checkpointDigest === raw.are_plan_head.checkpoint_digest
          && projected.arePlanHead.sources === raw.are_plan_head.sources);
      assert.deepEqual(projected.learningFeedback, raw.learning_feedback);
      assert.equal(projected.arePlanHead.planProgress.obligationCount, 35);
      assert.equal(projected.arePlanHead.planProgress.openDecisionCount, 11);
      current = result;
      await page.locator('.nav-item[data-panel="adapters"]').click();
      await page.waitForFunction(() => document.getElementById('adapter-observation-status').textContent === 'Observed');
      check(`${stage}: Adapters identifies DSH without browser or desktop-control claims`,
        (await page.locator('#adapter-observation-source').innerText()).includes('browser connection not observed')
          && await page.locator('#adapter-host-control-state').innerText() === 'unverified');
      await page.locator('.nav-item[data-panel="threads"]').click();
      await page.locator('#dsh-agent-state').waitFor();
      const text = await page.locator('#dsh-agent-state-list').innerText();
      check(`${stage}: Threads distinguishes an active model entry from a retained terminal`,
        text.includes(stage.endsWith(':active') ? 'native turn open at observation' : 'native turn closed at observation')
          && text.includes(stage.endsWith(':active') ? 'model entry retained; no later terminal retained' : 'terminal event retained'));
      check(`${stage}: Threads has actual full35/11 retained declarations, not product completion`,
        text.includes('0/35 declared completed') && text.includes('11 open decisions')
          && text.includes('not independently verified product completion'));
      check(`${stage}: Threads source verification follows the authenticated owner read`,
        text.includes(stage.endsWith(':drift') ? 'verification failed at read; counts are checkpoint-time evidence only'
          : 'sources verified at read'));
      check(`${stage}: Threads explains independent source posture without a fake Codex page`,
        (await page.locator('#dsh-agent-source-status').innerText()).includes('DSH Host owner · Observed')
          && await page.locator('#thread-observation-status').innerText() === 'Not configured');
      await page.locator('.nav-item[data-panel="evolution"]').click();
      await page.locator('#evolution-dsh-feedback-status').getByText('Observed Agents').waitFor();
      const feedback = await page.locator('#evolution-dsh-feedback-list').textContent();
      check(`${stage}: Evolution uses the actual disabled-learning owner summary, not invented lessons`,
        feedback.includes('Feedback · learning disabled') && feedback.includes(raw.learning_feedback.binding_ref));
      await page.locator('.nav-item[data-panel="threads"]').click();
      await page.setViewportSize({width: 340, height: 740});
      check(`${stage}: actual DSH declaration and source status fit the narrow viewport`,
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.setViewportSize({width: 1200, height: 850});
      stages.push({stage, observation_digest: digestValue(snapshot), runtime_epoch_id: snapshot.runtime_epoch_id,
        thread_ref: raw.thread_ref, plan_context_digest: raw.are_plan_head.plan_context_digest,
        checkpoint_digest: raw.are_plan_head.checkpoint_digest, sources: raw.are_plan_head.sources});
      lastRaw = snapshot;
    };

    const finish = async readFresh => {
      assert.equal(stages.length, DSH_JOIN_STAGES.length);
      // Synthetic negative derivatives of an actual read. Only these have their
      // timestamp set to now so freshness cannot mask the semantic refusal.
      const negatives = [
        ['private plan field', value => {value.dsh_web_activity.agents[0].are_plan_head.private_prompt = 'synthetic-private';}],
        ['foreign thread identity', value => {value.dsh_web_activity.agents[0].thread_ref = 'foreign-thread';}],
        ['unknown source status', value => {value.dsh_web_activity.agents[0].are_plan_head.sources = 'healthy';}],
        ['forged completion count', value => {value.dsh_web_activity.agents[0].are_plan_head.plan_progress.completed_count = 36;}],
        ['cross-source activity', value => {value.source = 'gateway-in-process';}],
        ['private Agent field', value => {value.dsh_web_activity.agents[0].private_note = 'synthetic-private';}],
      ];
      for (const [label, mutate] of negatives) {
        const value = structuredClone(lastRaw); value.observed_at_unix_ms = Date.now(); mutate(value);
        const result = await project(value);
        assert.equal(result.ok, false, label); assert.equal(result.reason, 'adapter.observation-incompatible', label);
        await render(result);
        check(`${label}: actual Rust refusal withdraws current DOM plan and feedback`,
          await page.locator('#dsh-agent-state').isHidden()
            && (await page.locator('#dsh-agent-source-status').innerText()).includes('Incompatible')
            && !(await page.locator('#evolution-dsh-feedback-list').textContent()).includes('owner binding'));
      }
      const stale = structuredClone(lastRaw); stale.observed_at_unix_ms = Date.now() - 10000;
      const staleResult = await project(stale); assert.equal(staleResult.reason, 'adapter.observation-stale');
      await render(staleResult);
      check('stale actual-Rust projection is visible and withdraws current claims',
        (await page.locator('#dsh-agent-source-status').innerText()).includes('Stale') && await page.locator('#dsh-agent-state').isHidden());
      const large = structuredClone(lastRaw); large.synthetic_padding = 'x'.repeat(MAX_ADAPTER_BYTES);
      const largeResult = await project(large); assert.equal(largeResult.reason, 'adapter.observation-too-large');
      check('native projection probe retains the production byte ceiling', largeResult.ok === false);
      await render({ok: false, reason: 'adapter.unavailable'});
      check('lost observation transport is visible on Threads without earlier plan claims',
        (await page.locator('#dsh-agent-source-status').innerText()).includes('Unavailable') && await page.locator('#dsh-agent-state').isHidden());
      const fresh = await readFresh(); assert.equal(validDshJoinObservation(fresh, DSH_JOIN_STAGES.at(-1)), true);
      const restored = await project(fresh); assert.equal(restored.ok, true, restored.reason);
      await render(restored);
      check('a new authenticated read recovers after source loss without timestamp fabrication',
        await page.locator('#dsh-agent-state').isVisible()
          && (await page.locator('#dsh-agent-state-list').innerText()).includes('sources verified at read'));
      for (const path of paths) assert.equal(await hashFile(path), hashes[path], 'Join sources must remain unchanged.');
      check('browser has no uncaught errors', errors.length === 0);
      return {schema_version: 'are.dsh-owner-browser-join/v1', status: 'PASS', checks: checks.length,
        stages, errors, source_hashes: hashes, production_rust_projection: true,
        tauri_invoke_transport: 'simulated', installed_native_ui: false, authority_effect: 'none'};
    };
    return Object.freeze({inspect, finish, close});
  } catch (error) {await close(); throw error;}
}
