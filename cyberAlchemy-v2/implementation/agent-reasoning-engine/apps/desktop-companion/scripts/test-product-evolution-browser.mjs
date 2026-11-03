// Owning local read commands -> shipped Rust projections -> shipped dashboard.
// Tauri invoke is simulated. Disposable ledger mechanics do not enable workers.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream, readFileSync, readdirSync, mkdtempSync, rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {resolve, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createDurableEvolutionKernel, loadCandidateCycleDefinitionRegistry,
  materializeEvolutionCommand} from '../../../packages/evolution-runtime/index.mjs';
import {prepareInteractionCoordinatorEvidence} from '../../../packages/evolution-runtime/src/interaction-coordinator-binding-v1.mjs';

const app = fileURLToPath(new URL('../', import.meta.url));
const repo = fileURLToPath(new URL('../../../../../', import.meta.url));
const are = resolve(app, '../..');
async function hashFile(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path, {highWaterMark: 1024 * 1024})) hash.update(chunk);
  return hash.digest('hex');
}
function execute(command, args, {input = '', maxBytes = 256 * 1024, timeout = 30000} = {}) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, {cwd: repo, stdio: ['pipe', 'pipe', 'pipe']});
    const chunks = []; let size = 0, stderr = '', failure;
    const timer = setTimeout(() => {failure = Error('Bounded read timed out'); child.kill();}, timeout);
    child.stdout.on('data', chunk => {
      size += chunk.length; if (size > maxBytes) {failure = Error('Bounded read exceeded limit'); child.kill();}
      else chunks.push(chunk);
    });
    child.stderr.on('data', chunk => {stderr = (stderr + chunk).slice(-8000);});
    child.on('error', error => {clearTimeout(timer); fail(error);});
    child.on('close', code => {clearTimeout(timer); failure ? fail(failure) : done({code, stdout: Buffer.concat(chunks).toString(), stderr});});
    child.stdin.on('error', () => {}); child.stdin.end(input);
  });
}

export async function runProductEvolutionBrowser() {
  assert.ok(process.env.ARE_PLAYWRIGHT_ROOT && process.env.ARE_CHROMIUM, 'Select existing browser prerequisites explicitly.');
  const scratch = mkdtempSync(join(tmpdir(), 'are-product-evolution-ui-'));
  const root = join(scratch, 'ledger');
  let browser, server;
  const checks = [], errors = [];
  const check = (label, value) => {assert.ok(value, label); checks.push(label);};
  try {
    const compilation = await execute(resolve(repo, 'tools/toolchain/run-desktop'), ['cargo', 'test', '--offline', '--locked',
      '-j', '2', '--manifest-path', resolve(app, 'src-tauri/Cargo.toml'), '--no-run', '--message-format=json'],
    {timeout: 120000, maxBytes: 4 * 1024 * 1024});
    assert.equal(compilation.code, 0, compilation.stderr);
    const artifacts = compilation.stdout.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line))
      .filter(row => row.reason === 'compiler-artifact' && row.profile?.test && row.target?.name === 'are-companion' && row.executable);
    assert.equal(artifacts.length, 1); const executable = artifacts[0].executable;
    const paths = ['ui/app.js', 'ui/app.css', 'ui/dashboard.html', 'src-tauri/src/main.rs'].map(path => resolve(app, path));
    paths.push(fileURLToPath(import.meta.url), executable);
    paths.push(resolve(are, 'packages/evolution-runtime/src/durable-kernel-v1.mjs'),
      resolve(are, 'packages/evolution-runtime/src/interaction-coordinator-binding-v1.mjs'),
      resolve(are, 'packages/evolution-runtime/profiles/supplied-evidence-v1.json'));
    const sourceHashes = Object.fromEntries(await Promise.all(paths.map(async path => [path, await hashFile(path)])));
    const project = async (kind, snapshot, setting) => {
      const output = await execute(executable, ['--ignored', '--exact',
        'product_evolution_projection_tests::read_projection_probe', '--nocapture', '--test-threads=1'],
      {input: JSON.stringify({schema_version: 'are.companion-product-evolution-probe/v1', kind, snapshot,
        ...(kind === 'product' ? {exit_code: setting} : {root_configured: setting})})});
      assert.equal(output.code, 0, output.stderr);
      const marker = 'ARE_PRODUCT_EVOLUTION_PROBE:';
      const lines = output.stdout.split('\n').filter(line => line.includes(marker)); assert.equal(lines.length, 1);
      return JSON.parse(lines[0].split(marker)[1]);
    };
    let productMode = 'normal', evolutionMode = 'registry';
    let lastProductRaw, lastEvolutionRaw;
    const readProduct = async () => {
      if (productMode === 'unavailable') return {ok: false, reason: 'product.unavailable'}; // Explicit injection.
      const output = productMode === 'negative'
        ? await execute(process.execPath, ['--input-type=module', '-e',
          'import {inspectProduct} from "./implementation/agent-reasoning-engine/src/product.mjs";const r=inspectProduct({require_exact_runtime:true,include:["ui-read-test-unknown"]});process.stdout.write(JSON.stringify(r));process.exitCode=r.status==="PASS"?0:1;'])
        : await execute(process.execPath, [resolve(are, 'bin/are.mjs'), 'doctor', '--json']);
      assert.ok([0, 1].includes(output.code), output.stderr);
      lastProductRaw = JSON.parse(output.stdout); return project('product', lastProductRaw, output.code);
    };
    const readEvolution = async () => {
      if (evolutionMode === 'unavailable') return {ok: false, reason: 'evolution.unavailable'}; // Explicit injection.
      const configured = evolutionMode !== 'registry';
      const output = await execute(process.execPath, [resolve(are, 'packages/evolution-runtime/bin/observe.mjs'), '--json',
        ...(configured ? ['--root', root] : ['--registry-only'])], {maxBytes: 32 * 1024});
      assert.equal(output.code, 0, output.stderr); lastEvolutionRaw = JSON.parse(output.stdout);
      const raw = structuredClone(lastEvolutionRaw);
      if (evolutionMode === 'stale') raw.observed_at_unix_ms = Date.now() - 10000; // Explicit derivative.
      if (evolutionMode === 'incompatible') raw.authority_effect = 'activate'; // Explicit derivative.
      return project('evolution', raw, configured);
    };
    server = createServer(async (request, response) => {
      const path = new URL(request.url, 'http://localhost').pathname;
      if (['/product', '/evolution'].includes(path)) {
        try {const result = await (path === '/product' ? readProduct() : readEvolution());
          response.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify(result));
        } catch {response.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify({ok: false,
          reason: path === '/product' ? 'product.unavailable' : 'evolution.unavailable'}));}
        return;
      }
      const assets = {'/': ['dashboard.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/app.css': ['app.css', 'text/css']};
      if (!assets[path]) {response.writeHead(404).end(); return;}
      response.writeHead(200, {'content-type': assets[path][1]}).end(readFileSync(resolve(app, 'ui', assets[path][0])));
    });
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    const {chromium} = createRequire(import.meta.url)(process.env.ARE_PLAYWRIGHT_ROOT);
    browser = await chromium.launch({executablePath: process.env.ARE_CHROMIUM, headless: true, args: ['--no-sandbox']});
    const page = await browser.newPage({viewport: {width: 1200, height: 850}});
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {globalThis.__TAURI__ = {core: {invoke: async name => {
      if (name === 'get_preferences') return {skin: 'verdant', orbPlacement: 'center'};
      const endpoint = name === 'get_snapshot' ? '/product' : name === 'get_evolution_snapshot' ? '/evolution' : null;
      if (!endpoint) throw Error('not-configured');
      const result = await (await fetch(endpoint)).json(); if (!result.ok) throw Error(result.reason); return result.snapshot;
    }}};});
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector('#connection-title')?.textContent === 'ARE diagnostic passed');
    check('actual doctor PASS does not fabricate a current adapter or desktop control',
      await page.locator('#adapter-live').isHidden()
        && await page.locator('#adapter-host-control-state').textContent() !== 'controlled');
    check('actual product identities match the owner report', await page.locator('#product-id').textContent() === lastProductRaw.product_id
      && await page.locator('#product-version').textContent() === lastProductRaw.product_version);
    const readCycle = async posture => {
      await page.locator('.nav-item[data-panel="evolution"]').click(); await page.locator('#refresh').click();
      await page.waitForFunction(posture => document.querySelector('#evolution-observation-status')?.textContent === posture, posture);
    };
    const evidenceReturn = async posture => {
      const link = page.locator('#panel-evolution [data-diagnostic-issue="evolution"]');
      await link.focus(); await link.press('Enter');
      await page.waitForFunction(() => document.activeElement?.id === 'diagnostic-evolution-issue');
      await page.waitForFunction(posture => document.querySelector('#diagnostic-evolution-posture')?.textContent === posture, posture);
      check(`${posture}: exact Evolution Evidence`, await page.locator('#panel-diagnostics').isVisible());
      await page.setViewportSize({width: 340, height: 740});
      check(`${posture}: narrow Evidence fits`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.getByRole('button', {name: 'Back to Evolution ↖', exact: true}).press('Enter');
      await page.waitForFunction(posture => document.querySelector('#evolution-observation-status')?.textContent === posture, posture);
      check(`${posture}: exact keyboard return`, await link.evaluate(row => row === document.activeElement));
      await page.setViewportSize({width: 1200, height: 850});
    };
    await readCycle('Registry only');
    check('real bundled registry projects all five disabled unadmitted definitions',
      await page.locator('#evolution-definitions .evolution-definition').count() === lastEvolutionRaw.definitions.length
        && lastEvolutionRaw.definitions.every(row => !row.enabled && !row.admitted));
    check('registry-only does not claim empty durable history', await page.locator('#evolution-cycle-count').textContent() === '—');
    await evidenceReturn('Registry only');
    evolutionMode = 'absent'; await readCycle('No runtime evidence');
    check('actual absent root is not created by observer', !readdirSync(scratch).includes('ledger') && lastEvolutionRaw.root_status === 'absent');
    const kernel = createDurableEvolutionKernel({root, require_enabled: false}); // Disposable mechanics only.
    evolutionMode = 'durable'; await readCycle('Verified ledger');
    check('actual empty verified ledger is distinct from registry-only', lastEvolutionRaw.cycle_count === 0
      && await page.locator('#evolution-cycle-count').textContent() === '0');
    const registry = loadCandidateCycleDefinitionRegistry(), definition = registry.definitions.find(row => row.definition_ref === 'benchmark-research/v1');
    const command = materializeEvolutionCommand({idempotency_key: 'ui-read:diagnose:001', expected_event_revision: 0,
      actor: {actor_id: 'agent:ui-read-fixture', actor_kind: 'agent'}, worker_ref: null, cycle_ref: 'cycle:ui-read-fixture',
      cycle_definition_ref: definition.definition_ref, cycle_definition_digest: definition.definition_digest,
      operation: 'cycle.diagnose', target: {record_kind: 'experiment', record_ref: 'experiment:ui-read-fixture'},
      payload: {objective_ref: 'objective:ui-read-fixture'}});
    assert.equal(kernel.process(command, {event_drafts: [{event_type: 'diagnosis-recorded',
      payload: {diagnosis_ref: 'diagnosis:ui-read-fixture', disposition: 'active'}}]}).disposition, 'accepted');
    const tree = () => {
      const rows = []; const visit = path => {for (const entry of readdirSync(path, {withFileTypes: true})) {
        const p = join(path, entry.name); entry.isDirectory() ? visit(p) : rows.push([p, createHash('sha256').update(readFileSync(p)).digest('hex')]);
      }}; visit(root); return rows.sort(([a], [b]) => a.localeCompare(b));
    };
    let before = tree(); await readCycle('Verified ledger');
    check('actual recorded cycle is rendered without worker liveness', await page.locator('#evolution-cycle-count').textContent() === '1'
      && (await page.locator('#evolution-cycles').textContent()).includes('cycle:ui-read-fixture')
      && (await page.locator('#evolution-observation-source').textContent()).includes('no worker liveness observed'));
    await evidenceReturn('Verified ledger'); assert.deepEqual(tree(), before);
    check('all real cycle reads preserve ledger/index bytes and file set', true);
    const evidence = resolve(are, 'packages/evolution-runtime/evidence/interaction-learning-objective-cycle-v1/runtime/cycles/interaction-learning-objective-cycle-v1');
    const read = file => JSON.parse(readFileSync(join(evidence, file)));
    const input = {baseline: read('baseline.json'), hypothesis: read('hypothesis-v4.json'), offline_screen: read('offline-screen-v4.json'),
      run_manifest: read('live-run-v4.json'), verdicts: read('validation-v4.json').verdicts, decision_ref: read('owner-decision.json').decision_ref};
    const profile = 'are.evolution.supplied-evidence-v1';
    const prepared = prepareInteractionCoordinatorEvidence({kernel, input, execution_profile: profile, require_enabled: false});
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    const observedStage = async (status, label) => {
      const current = tree(); await readCycle('Verified ledger');
      check(`actual ${status}: source and rendered read-only posture agree`, lastEvolutionRaw.supplied_evidence.bindings[0].status === status
        && (await page.locator('#evolution-supplied-evidence').textContent()).includes(label));
      check(`actual ${status}: persisted profile identity is rendered`, (await page.locator('#evolution-supplied-evidence').textContent()).includes(profile));
      check(`actual ${status}: no hidden domain contents or live worker claim`, !/baseline_digest|response_digest|verdicts|worker:local/.test(await page.locator('#evolution-supplied-evidence').textContent())
        && lastEvolutionRaw.supplied_evidence.worker_liveness === 'not-observed');
      assert.deepEqual(tree(), current); before = current;
    };
    await observedStage('prepared', 'Prepared · not admitted');
    check('preparation alone does not add a cycle or commit', lastEvolutionRaw.cycle_count === 1 && lastEvolutionRaw.commit_count === 1);
    const definitionDigest = prepared.cycle_definition_digest;
    const common = (revision, key) => ({cycle_ref: prepared.cycle_ref, cycle_definition_ref: 'interaction-learning/v1', cycle_definition_digest: definitionDigest,
      expected_event_revision: revision, idempotency_key: key, actor: {actor_id: 'agent:ui-read-fixture', actor_kind: 'agent'}, worker_ref: null});
    const coordinate = async (operation, input) => {
      const result = await execute(process.execPath, [resolve(are, 'packages/evolution-runtime/bin/coordinate.mjs'), '--root', root,
        '--construction-disabled-definitions', '--profile', profile, '--interaction-evidence-binding', prepared.binding_ref],
      {input: JSON.stringify({schema_version: 'are.evolution-coordination-cli-request/v1', operation, input})});
      assert.equal(result.code, 0, result.stdout || result.stderr); return JSON.parse(result.stdout);
    };
    const envelope = {schema_version: 'are.evolution-effect-envelope/v1', envelope_ref: 'envelope:ui-supplied-evidence', cycle_ref: prepared.cycle_ref,
      cycle_definition_digest: definitionDigest, authorization_ref: 'fixture:construction-only', allowed_effect_classes: ['repository-read'],
      resource_limits: {maximum_attempts: 1, maximum_concurrency: 1, maximum_tokens: 0, maximum_cost: 0, maximum_elapsed_seconds: 120},
      expires_at: '2030-01-01T00:00:00.000Z', enabled: true, authority_effect: 'none'};
    assert.equal((await coordinate('admit-phase', {...common(0, 'ui:admit'), phase: 'interaction-evidence', plan: prepared.plan,
      envelope, prerequisite_receipt_refs: []})).disposition, 'accepted');
    await observedStage('admitted', 'Admitted · no lease recorded');
    for (const [i, task] of prepared.plan.tasks.entries()) {
      assert.equal((await coordinate('lease-work', {...common(1 + i * 2, `ui:lease:${i}`), phase: 'interaction-evidence', task_ref: task.task_id,
        worker_ref: 'worker:ui-local-evidence', rationale: 'disposable UI source verification', effect_class: 'repository-read',
        resource_request: {tokens: 0, cost: 0, elapsed_seconds: 1}, lease_seconds: 120})).disposition, 'accepted');
      await observedStage('leased', 'Lease recorded · worker unknown');
      const lease = kernel.inspect().value.coordination.phases.find(p => p.cycle_ref === prepared.cycle_ref).work_items[i].active_lease;
      const completed = await coordinate('execute-interaction-work', {...common(2 + i * 2, `ui:execute:${i}`), phase: 'interaction-evidence',
        task_ref: task.task_id, worker_ref: 'worker:ui-local-evidence', lease_ref: lease.lease_ref, fencing_token: lease.fencing_token});
      assert.equal(completed.execution.status, 'verified-settled');
      await observedStage(i === 2 ? 'settled' : 'partially-settled', i === 2 ? 'Settled · verified history' : 'Partially settled · history');
    }
    await evidenceReturn('Verified ledger');
    await page.setViewportSize({width: 340, height: 740});
    check('actual supplied-evidence narrow view fits without exposing private bodies', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.setViewportSize({width: 1200, height: 850});
    check('actual final history remains Observe-only with disabled registry', lastEvolutionRaw.definitions.every(row => !row.enabled && !row.admitted)
      && (await page.locator('#evolution-supplied-evidence').textContent()).includes('Completed 3/3'));
    productMode = 'negative'; await page.locator('#refresh').click();
    await page.waitForFunction(() => document.querySelector('#connection-title')?.textContent === 'ARE reports FAIL');
    await page.waitForFunction(() => document.querySelector('#evolution-observation-status')?.textContent === 'Verified ledger');
    check('actual inspector FAIL exit1 stays diagnostic with exact reason, not unavailable',
      lastProductRaw.reason_codes.includes('product.selection-unknown:ui-read-test-unknown')
        && (await page.locator('#diagnostic-issue-summary').textContent()).includes('finding'));
    check('negative product diagnostic leaves real cycle evidence independent', await page.locator('#evolution-observation-status').textContent() === 'Verified ledger');
    productMode = 'unavailable'; await page.locator('#refresh').click();
    await page.waitForFunction(() => document.querySelector('#diagnostic-product-posture')?.textContent === 'Unavailable');
    await page.waitForFunction(() => document.querySelector('#evolution-observation-status')?.textContent === 'Verified ledger');
    check('injected product read loss does not withdraw separate real cycle evidence', await page.locator('#evolution-observation-status').textContent() === 'Verified ledger');
    productMode = 'normal';
    for (const [mode, posture] of [['stale', 'Stale'], ['incompatible', 'Incompatible'], ['unavailable', 'Unavailable']]) {
      evolutionMode = mode; await readCycle(posture);
      await page.waitForFunction(() => document.querySelector('#diagnostic-product-posture')?.textContent === 'Diagnostic passed');
      check(`${mode}: exact independent Evolution read boundary`, await page.locator('#diagnostic-evolution-read-code').textContent()
        === `evolution.${mode === 'unavailable' ? 'unavailable' : `observation-${mode}`}`);
      check(`${mode}: product PASS remains independent`, await page.locator('#diagnostic-product-posture').textContent() === 'Diagnostic passed');
    }
    evolutionMode = 'durable'; await readCycle('Verified ledger');
    check('fresh owning reads recover exact cycles and settlement without dispatch', await page.locator('#evolution-cycle-count').textContent() === '2'
      && (await page.locator('#evolution-supplied-evidence').textContent()).includes('Settled · verified history'));
    assert.deepEqual(tree(), before); assert.deepEqual(errors, []);
    for (const path of paths) assert.equal(await hashFile(path), sourceHashes[path], path);
    return {schema_version: 'are.product-evolution-browser-join/v1', status: 'PASS', checks: checks.length,
      source_hashes: sourceHashes, errors, actual_product_failure: true, ledger_bytes_unchanged: true,
      production_rust_projection: true, tauri_invoke_transport: 'simulated', installed_native_ui: false,
      external_provider_requests: 0, authority_effect: 'none'};
  } finally {
    await browser?.close();
    if (server) {server.closeAllConnections(); await new Promise(done => server.close(done));}
    rmSync(scratch, {recursive: true, force: true}); // Exactly this harness-created scratch root.
  }
}
