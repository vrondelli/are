// Explicit construction join: authenticated owner read -> production Rust ->
// shipped dashboard in Chromium. Tauri invoke is simulated; no installed GUI.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream, readFileSync, readdirSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {resolve, join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {digestValue} from '../../../packages/codex-app-server-wrapper/src/canonical.mjs';
import {loadSuppliedEvidenceFixture, suppliedEvidenceSelectionRequest} from './verify-packaged-supplied-evidence.mjs';
import {readCurrentOwnerFeedback, waitObserverBridgeIdle} from './observe-owner-feedback-read.mjs';
import {OBSERVE_OWNER_STAGES, validObserveOwnerRead, validObserveDecisionJoin, validObserveAdapterJoin,
  COMPOSED_SUPPLIED_EVIDENCE_STAGES, validSuppliedEvidenceReadEpoch, matchesSuppliedEvidenceReadEpoch}
  from '../../../packages/codex-app-server-wrapper/scripts/observe-owner-probe-contract.mjs';
export {OBSERVE_OWNER_STAGES, validObserveOwnerRead, validObserveDecisionJoin, validObserveAdapterJoin,
  COMPOSED_SUPPLIED_EVIDENCE_STAGES}
  from '../../../packages/codex-app-server-wrapper/scripts/observe-owner-probe-contract.mjs';

const repo = fileURLToPath(new URL('../../../../../', import.meta.url));
const app = fileURLToPath(new URL('../', import.meta.url));
const rawOwner = (snapshot, source) => source === 'codex' ? snapshot?.threads?.[0]
  : snapshot?.dsh_web_activity?.agents?.[0];
const suppliedProfile = 'are.evolution.supplied-evidence-v1';

async function hashFile(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path, {highWaterMark: 1024 * 1024})) hash.update(bytes);
  return hash.digest('hex');
}
function execute(command, args, {input = '', timeout = 15000, productDiagnostic = false, environment = process.env} = {}) {
  return new Promise((done, fail) => {
    const env = {...environment};
    for (const key of ['ARE_MANAGED_CLIENT_TURN_INGRESS', 'ARE_MANAGED_MODEL_ENTRY_BOUNDARY',
      'ARE_COMPANION_GUARDED_PLAN_INPUT']) delete env[key];
    const child = spawn(command, args, {cwd: repo, env, detached: true, stdio: ['pipe', 'pipe', 'pipe']});
    let out = '', err = '', settled = false;
    const kill = () => {try {process.kill(-child.pid, 'SIGKILL');} catch {}};
    let exitCode;
    const finish = error => {if (settled) return; settled = true; clearTimeout(timer);
      error ? fail(error) : done(productDiagnostic ? {stdout:out,code:exitCode} : out);};
    const timer = setTimeout(() => {kill(); finish(Error('observe.join-process-timeout'));}, timeout);
    child.once('error', () => finish(Error('observe.join-process-unavailable')));
    child.stdout.on('data', bytes => {out += bytes; if (Buffer.byteLength(out) > 1024 * 1024) {
      kill(); finish(Error('observe.join-output-too-large'));}});
    child.stderr.on('data', bytes => {err = (err + bytes).slice(-4000);});
    child.once('close', code => {exitCode=code;finish(code === 0 || productDiagnostic && code === 1
      ? null : Error(`observe.join-process-failed: ${err}`));});
    child.stdin.on('error', () => {}); child.stdin.end(input);
  });
}

// Only the supplied-evidence fixture operations are independent of Rust/browser
// setup. These are real Node owner/CLI calls in a new private disposable root,
// not a native projection substitute or an installed operational selection.
export async function createSelectedObserveSuppliedFixture({fixture_root} = {}) {
  const fixture = loadSuppliedEvidenceFixture(fixture_root);
  const scratch = mkdtempSync(join(tmpdir(), 'are-composed-owning-reads-'));
  const workspace = join(scratch, 'workspace'), state = join(scratch, 'private'), root = join(state, 'evolution');
  const environment = {...process.env};
  for (const key of Object.keys(environment))
    if (/^(ARE_|NODE_OPTIONS$|NODE_PATH$|NODE_TEST_CONTEXT$)/u.test(key)) delete environment[key];
  environment.ARE_INTEGRATION_TEST_MODE = '0';
  const are = resolve(app, '../..'), selectionPath = join(state, 'supplied-evidence-selection.json');
  let preparation, selection;
  const run = async (args, input) => {
    const output = await execute(process.execPath, args, {environment,
      input: input === undefined ? '' : JSON.stringify(input)});
    const result = JSON.parse(output);
    assert.equal(result.ok, true); assert.equal(result.authority_effect, 'none'); return result;
  };
  const tree = (relative = '') => readdirSync(join(root, relative), {withFileTypes: true})
    .sort((a, b) => a.name.localeCompare(b.name)).flatMap(row => {
      const path = join(relative, row.name);
      return row.isDirectory() ? tree(path)
        : [[path, createHash('sha256').update(readFileSync(join(root, path))).digest('hex')]];
    });
  try {
    for (const path of [workspace, state, root]) mkdirSync(path, {mode: 0o700});
    const request = suppliedEvidenceSelectionRequest({are, workspace, state, root,
      cycle_ref: fixture.input.hypothesis.cycle_id});
    const built = JSON.parse(await execute(process.execPath, [...request.entry, ...request.args], {environment}));
    assert.equal(built.schema_version, 'are.packaged-evidence-selection-fixture/v1');
    assert.equal(built.authority_effect, 'none'); selection = built.selection;
    writeFileSync(selectionPath, `${JSON.stringify(selection)}\n`, {mode: 0o600, flag: 'wx'});
    assert.deepEqual(readdirSync(root), [], 'Selection alone must not initialize a ledger.');
    const intake = await run([join(are, 'bin/are.mjs'), 'managed-session', 'prepare-supplied-evidence',
      '--repository-root', workspace, '--state-dir', state, '--evolution-root', root,
      '--profile', suppliedProfile, '--operational-selection', selectionPath], fixture.input);
    preparation = intake.preparation;
    assert.equal(intake.selection.definition_posture, 'explicit-operational-selection');
    assert.equal(intake.selection.operational_selection_digest, selection.selection_digest);
    assert.equal(preparation.plan.operational_selection_digest, selection.selection_digest);
    assert.equal(preparation.status, 'binding-prepared'); assert.equal(preparation.admission, 'not-requested');
    assert.equal(preparation.execution, 'not-started');
  } catch (error) {rmSync(scratch, {recursive: true, force: true}); throw error;}

  const coordinate = (operation, input) => run([
    join(are, 'packages/evolution-runtime/bin/coordinate.mjs'), '--root', root,
    '--profile', suppliedProfile, '--interaction-evidence-binding', preparation.binding_ref,
    '--operational-selection', selectionPath, '--owner-digest', selection.owner_digest,
    '--selection-digest', selection.selection_digest],
  {schema_version: 'are.evolution-coordination-cli-request/v1', operation, input});
  const common = (revision, key) => ({cycle_ref: preparation.cycle_ref,
    cycle_definition_ref: preparation.cycle_definition_ref, cycle_definition_digest: preparation.cycle_definition_digest,
    expected_event_revision: revision, idempotency_key: key,
    actor: {actor_id: 'agent:composed-ui-fixture', actor_kind: 'agent'}, worker_ref: null});
  let stageIndex = 0, held = false, closing = false, pending = Promise.resolve(), closePromise;
  const schedule = operation => {
    if (closing) return Promise.reject(Error('observe.supplied-fixture-closed'));
    const next = pending.then(operation); pending = next.catch(() => {}); return next;
  };
  const advance = stage => schedule(async () => {
    assert.equal(held, false, 'observe.supplied-fixture-held');
    const expected = COMPOSED_SUPPLIED_EVIDENCE_STAGES[stageIndex];
    assert.ok(expected && expected.owner_stage === stage, 'observe.supplied-stage-order');
    // Invalid caller ordering does not hold the owner. A failed actual mutation
    // does: never blindly redispatch after an unknown or partially committed result.
    try {
      if (stage === 'feedback-pending') {
        const envelope = {schema_version: 'are.evolution-effect-envelope/v1', envelope_ref: 'envelope:composed-supplied-evidence',
          cycle_ref: preparation.cycle_ref, cycle_definition_digest: preparation.cycle_definition_digest,
          authorization_ref: 'fixture:explicit-supplied-evidence-only', allowed_effect_classes: ['repository-read'],
          resource_limits: {maximum_attempts: 1, maximum_concurrency: 1, maximum_tokens: 0, maximum_cost: 0, maximum_elapsed_seconds: 120},
          expires_at: new Date(Date.now() + 300_000).toISOString(), enabled: true, authority_effect: 'none'};
        assert.equal((await coordinate('admit-phase', {...common(0, 'composed:admit'),
          phase: 'interaction-evidence', plan: preparation.plan, envelope, prerequisite_receipt_refs: []})).disposition, 'accepted');
      } else if (expected.completed) {
        const i = expected.completed - 1, task = preparation.plan.tasks[i], worker = 'worker:composed-ui-local-evidence';
        assert.equal((await coordinate('lease-work', {...common(1 + i * 2, `composed:lease:${i}`),
          phase: 'interaction-evidence', task_ref: task.task_id, worker_ref: worker,
          rationale: 'disposable composed source verification', effect_class: 'repository-read',
          resource_request: {tokens: 0, cost: 0, elapsed_seconds: 1}, lease_seconds: 120})).disposition, 'accepted');
        const inspected = await coordinate('inspect', {});
        const lease = inspected.value.phases.find(p => p.cycle_ref === preparation.cycle_ref).work_items[i].active_lease;
        assert.ok(lease);
        const completed = await coordinate('execute-interaction-work', {...common(2 + i * 2, `composed:execute:${i}`),
          phase: 'interaction-evidence', task_ref: task.task_id, worker_ref: worker,
          lease_ref: lease.lease_ref, fencing_token: lease.fencing_token});
        assert.equal(completed.execution.status, 'verified-settled');
      }
    } catch (error) {held = true; throw error;}
    stageIndex++; return expected;
  });
  const read = () => schedule(async () => {
    const before = tree();
    try {
      const output = await execute(process.execPath, [join(are, 'packages/evolution-runtime/bin/observe.mjs'),
        '--json', '--root', root], {environment});
      assert.ok(Buffer.byteLength(output) <= 32 * 1024);
      const report = JSON.parse(output);
      assert.equal(report.evidence_status, 'verified'); assert.equal(report.authority_effect, 'none');
      assert.ok(report.definitions.every(d => !d.enabled && !d.admitted)); return report;
    } finally {assert.deepEqual(tree(), before, 'observe.supplied-read-mutated-owner');}
  });
  const close = () => {
    if (!closePromise) {closing = true; closePromise = pending.then(() => rmSync(scratch, {recursive: true, force: true}));}
    return closePromise;
  };
  return Object.freeze({root, selection_path: selectionPath, selection_digest: selection.selection_digest,
    preparation: structuredClone(preparation), identities: structuredClone(fixture.identities),
    ordinary_selection_exercised: true, advance, read, tree() {
      assert.equal(closing, false, 'observe.supplied-fixture-closed'); return tree();
    }, close});
}

export async function createObserveOwnerBrowserProbe(source) {
  assert.ok(['codex', 'dsh'].includes(source), 'Select exactly one declared owner source.');
  assert.equal(process.platform, 'linux');
  assert.ok(process.env.ARE_PLAYWRIGHT_ROOT && process.env.ARE_CHROMIUM);
  const out = await execute(resolve(repo, 'tools/toolchain/run-desktop'), ['cargo', 'test', '--offline', '--locked',
    '-j', '2', '--no-run', '--message-format=json', '--manifest-path', resolve(app, 'src-tauri/Cargo.toml')],
  {timeout: 180000});
  const artifacts = out.split('\n').flatMap(line => {try {return [JSON.parse(line)];} catch {return [];}})
    .filter(row => row.reason === 'compiler-artifact' && row.profile?.test
      && row.target?.name === 'are-companion' && row.executable);
  assert.equal(artifacts.length, 1, 'Use the actual compiled Companion test executable.');
  const executable = artifacts[0].executable;
  const paths = ['ui/app.js', 'ui/app.css', 'ui/dashboard.html', 'src-tauri/src/main.rs'].map(path => resolve(app, path));
  paths.push(fileURLToPath(import.meta.url), executable,
    fileURLToPath(new URL('./observe-owner-feedback-read.mjs', import.meta.url)),
    fileURLToPath(new URL('../../../packages/codex-app-server-wrapper/scripts/observe-owner-probe-contract.mjs',import.meta.url)));
  if (source === 'codex') paths.push(resolve(app, 'scripts/verify-packaged-supplied-evidence.mjs'),
    ...['bin/coordinate.mjs', 'bin/observe.mjs', 'src/durable-kernel-v1.mjs',
      'src/interaction-coordinator-binding-v1.mjs', 'src/operational-selection-v1.mjs',
      'src/protocol-v1.mjs', 'profiles/supplied-evidence-v1.json']
      .map(path => resolve(app, '../../packages/evolution-runtime', path)),
    resolve(app, '../../bin/are.mjs'),
    resolve(app, '../../packages/codex-app-server-wrapper/src/managed-supplied-evidence.mjs'));
  const hashes = Object.fromEntries(await Promise.all(paths.map(async path => [path, await hashFile(path)])));
  const project = async snapshot => {
    const thread = source === 'codex';
    const schema = thread ? 'are.companion-thread-projection-probe/v1' : 'are.companion-adapter-projection-probe/v1';
    const output = await execute(executable, ['--ignored', '--exact', thread
      ? 'thread_projection_join_tests::thread_projection_probe' : 'adapter_projection_join_tests::adapter_projection_probe',
    '--nocapture', '--test-threads=1'], {input: JSON.stringify({schema_version: schema, snapshot,
      ...(thread ? {offset: 0, snapshot_digest: null} : {})})});
    const marker = thread ? 'ARE_THREAD_PROJECTION_PROBE:' : 'ARE_ADAPTER_PROJECTION_PROBE:';
    const rows = output.split('\n').filter(line => line.includes(marker)); assert.equal(rows.length, 1);
    return JSON.parse(rows[0].split(marker)[1]);
  };
  const projectDecision = async snapshot => {
    const output = await execute(executable, ['--ignored', '--exact',
      'decision_projection_join_tests::decision_projection_probe', '--nocapture', '--test-threads=1'],
    {input: JSON.stringify({schema_version: 'are.companion-decision-projection-probe/v1', snapshot})});
    const marker = 'ARE_DECISION_PROJECTION_PROBE:';
    const rows = output.split('\n').filter(line => line.includes(marker)); assert.equal(rows.length, 1);
    return JSON.parse(rows[0].split(marker)[1]);
  };
  const projectAdapter = async (snapshot, endpoint) => {
    const output = await execute(executable, ['--ignored', '--exact',
      'adapter_projection_join_tests::adapter_projection_probe', '--nocapture', '--test-threads=1'],
    {input: JSON.stringify({schema_version: 'are.companion-adapter-projection-probe/v2', snapshot, socket: endpoint})});
    const marker = 'ARE_ADAPTER_PROJECTION_PROBE:';
    const rows = output.split('\n').filter(line => line.includes(marker)); assert.equal(rows.length, 1);
    return JSON.parse(rows[0].split(marker)[1]);
  };
  const projectRead = async (kind,snapshot,setting) => {
    const output=await execute(executable,['--ignored','--exact',
      'product_evolution_projection_tests::read_projection_probe','--nocapture','--test-threads=1'],
    {input:JSON.stringify({schema_version:'are.companion-product-evolution-probe/v1',kind,snapshot,
      ...(kind==='product'?{exit_code:setting}:{root_configured:setting})})});
    const marker='ARE_PRODUCT_EVOLUTION_PROBE:';
    const rows=output.split('\n').filter(line=>line.includes(marker));assert.equal(rows.length,1);
    return JSON.parse(rows[0].split(marker)[1]);
  };
  let suppliedFixture,cycleRoot,cycleFiles,productMode='normal',evolutionMode='normal';
  let suppliedPreparation;
  const suppliedStageHistory = [];
  let lastProductRaw,lastCycleRaw,lastCycleProjected;
  const independentReads=new Set();
  const cycleTree = () => suppliedFixture.tree();
  const advanceSupplied = async stage => {
    const expected = COMPOSED_SUPPLIED_EVIDENCE_STAGES[stages.length];
    assert.equal(expected.owner_stage, stage);
    await Promise.allSettled([...independentReads]);
    assert.equal(await suppliedFixture.advance(stage), expected);
    cycleFiles = cycleTree(); // The explicit mutation boundary, not a read.
    return expected;
  };
  const readIndependent = async kind => {
    assert.ok(['product','evolution'].includes(kind));assert.equal(source,'codex');
    if((kind==='product'?productMode:evolutionMode)==='unavailable')return {ok:false,reason:`${kind}.unavailable`}; // Explicit fault injection.
    if(kind==='product') {
      const output=productMode==='negative'
        ?await execute(process.execPath,['--input-type=module','-e',
          'import {inspectProduct} from "./implementation/agent-reasoning-engine/src/product.mjs";const r=inspectProduct({require_exact_runtime:true,include:["ui-composed-unknown"]});process.stdout.write(JSON.stringify(r));process.exitCode=r.status==="PASS"?0:1;'],{productDiagnostic:true})
        :await execute(process.execPath,[resolve(app,'../../bin/are.mjs'),'doctor','--json'],{productDiagnostic:true});
      assert.ok(Buffer.byteLength(output.stdout)<=256*1024);
      lastProductRaw=JSON.parse(output.stdout);
      return projectRead('product',lastProductRaw,output.code);
    }
    lastCycleRaw=await suppliedFixture.read();
    const result=await projectRead('evolution',lastCycleRaw,true);lastCycleProjected=result.snapshot;return result;
  };
  let current = {ok: false, reason: `${source === 'codex' ? 'thread' : 'adapter'}.not-configured`};
  let currentDecision = {ok: false, reason: 'decision.not-configured'}, lastDecisionRaw;
  let currentAdapter = {ok: false, reason: 'adapter.not-configured'}, liveOwnerReads = null;
  let lastAdapterBundle, stoppedOwnerRead = false;
  let emptyDecisionRead = null;
  let browser, server, page, lastRaw;
  const stages = [], checks = [], errors = [];
  const check = (label, truth) => {assert.ok(truth, label); checks.push(label);};
  const close = async () => {
    await browser?.close(); browser = null;
    if (server) {server.closeAllConnections(); await new Promise(done => server.close(done)); server = null;}
    await Promise.allSettled([...independentReads]);
    if(suppliedFixture){await suppliedFixture.close();suppliedFixture=null;}
  };
  try {
    if(source==='codex') {
      const fixtureRoot = process.env.ARE_TEST_SUPPLIED_EVIDENCE_FIXTURE_ROOT
        ?? resolve(app, '../../packages/evolution-runtime/evidence/interaction-learning-objective-cycle-v1/runtime/cycles/interaction-learning-objective-cycle-v1');
      suppliedFixture = await createSelectedObserveSuppliedFixture({fixture_root: fixtureRoot});
      cycleRoot = suppliedFixture.root;
      for (const {name, sha256} of suppliedFixture.identities) {
        const path = resolve(fixtureRoot, name); paths.push(path); hashes[path] = sha256;
      }
      suppliedPreparation = suppliedFixture.preparation;
      assert.equal(suppliedPreparation.status, 'binding-prepared');
      assert.equal(suppliedPreparation.admission, 'not-requested');
      assert.equal(suppliedPreparation.execution, 'not-started');
      cycleFiles=cycleTree();
    }
    const assets = new Map([['/', ['dashboard.html', 'text/html']], ['/app.js', ['app.js', 'text/javascript']],
      ['/app.css', ['app.css', 'text/css']]]);
    server = createServer(async (request, response) => {
      const path = new URL(request.url, 'http://localhost').pathname;
      if(source==='codex' && ['/product-snapshot','/cycle-snapshot'].includes(path)) {
        const kind=path==='/product-snapshot'?'product':'evolution';
        const pending=readIndependent(kind);independentReads.add(pending);
        let result;try{result=await pending;}catch{result={ok:false,reason:`${kind}.unavailable`};}
        finally{independentReads.delete(pending);}
        response.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(result));return;
      }
      const readSource = {'/owner-snapshot': 'thread', '/decision-snapshot': 'decision', '/adapter-snapshot': 'adapter'}[path];
      if (readSource) {
        let result = readSource === 'thread' ? current : readSource === 'decision' ? currentDecision : currentAdapter;
        if (source === 'codex' && liveOwnerReads) {
          const owner = liveOwnerReads;
          try {
            const snapshot = await owner[readSource]();
            result = readSource === 'thread' ? await project(snapshot)
              : readSource === 'decision' ? await projectDecision(snapshot) : await projectAdapter(snapshot, owner.endpoint);
          } catch { result = {ok: false, reason: `${readSource}.unavailable`}; }
        }
        response.writeHead(200, {'content-type': 'application/json'}); response.end(JSON.stringify(result)); return;
      }
      const asset = assets.get(path); if (!asset) {response.writeHead(404).end(); return;}
      response.writeHead(200, {'content-type': asset[1]}); response.end(readFileSync(resolve(app, 'ui', asset[0])));
    });
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    const {chromium} = createRequire(import.meta.url)(process.env.ARE_PLAYWRIGHT_ROOT);
    browser = await chromium.launch({executablePath: process.env.ARE_CHROMIUM, headless: true, args: ['--no-sandbox']});
    page = await browser.newPage({viewport: {width: 1200, height: 850}});
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(source => {
      const bridge = {pending: {}};
      globalThis.__ARE_OBSERVER_BRIDGE__ = bridge;
      globalThis.__TAURI__ = {core: {invoke: async name => {
        bridge.pending[name] = (bridge.pending[name] ?? 0) + 1;
        try {
        if (name === 'get_preferences') return {skin: 'verdant', orbPlacement: 'center'};
        if(source==='codex' && ['get_snapshot','get_evolution_snapshot'].includes(name)) {
          const result=await(await fetch(name==='get_snapshot'?'/product-snapshot':'/cycle-snapshot')).json();
          if(!result.ok)throw Error(result.reason);return result.snapshot;
        }
        if (source === 'codex' && name === 'get_decision_snapshot') {
          const result = await (await fetch('/decision-snapshot')).json();
          if (!result.ok) throw Error(result.reason); return result.snapshot;
        }
        if (source === 'codex' && name === 'get_adapter_snapshot') {
          const result = await (await fetch('/adapter-snapshot')).json();
          if (!result.ok) throw Error(result.reason); return result.snapshot;
        }
        if (name !== (source === 'codex' ? 'get_thread_snapshot' : 'get_adapter_snapshot')) throw Error('not-configured');
        const result = await (await fetch('/owner-snapshot')).json();
        if (!result.ok) throw Error(result.reason); return result.snapshot;
        } finally {bridge.pending[name] -= 1;}
      }}};
    }, source);
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const statusId = source === 'codex' ? '#thread-observation-status' : '#adapter-observation-status';
    const ownerList = source === 'codex' ? '#evolution-feedback-list' : '#evolution-dsh-feedback-list';
    const render = async result => {
      current = result; await page.locator('#refresh').click();
      const status = result.ok ? 'Observed' : result.reason.endsWith('-stale') ? 'Stale'
        : result.reason.endsWith('-incompatible') ? 'Incompatible' : 'Unavailable';
      // The source badge belongs to Threads/Adapters and may be hidden while
      // viewing Evolution. Verify the actual published source state, not its
      // visibility in an unrelated panel.
      await page.waitForFunction(({statusId, status}) =>
        document.querySelector(statusId)?.textContent === status, {statusId, status});
      // Source state is published before the rest of the refresh's independent
      // reads finish painting. Let their microtasks and the actual DOM settle.
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    };
    const inspectEmptyDecisions = async snapshot => {
      assert.equal(source, 'codex'); assert.equal(stages.length, 0); assert.equal(emptyDecisionRead, null);
      assert.equal(snapshot.decision_count, 0); assert.deepEqual(snapshot.decisions, []);
      currentDecision = await projectDecision(snapshot); assert.equal(currentDecision.ok, true, currentDecision.reason);
      await page.locator('.nav-item[data-panel="decisions"]').click();
      await page.waitForFunction(() => document.querySelector('#decision-observation-status')?.textContent === 'No records');
      check('actual fresh owner has empty current decisions before any turn',
        await page.locator('#decision-empty').isVisible() && await page.locator('#decision-live').isHidden()
          && (await page.locator('#decision-empty-detail').textContent()).includes('does not imply no host task decisions exist'));
      const explanation = page.locator('#panel-decisions [data-diagnostic-issue="decision"]');
      await explanation.focus(); await explanation.press('Enter');
      await page.waitForFunction(() => document.activeElement?.id === 'diagnostic-decision-issue');
      await page.waitForFunction(() => document.querySelector('#diagnostic-decision-posture')?.textContent === 'No records');
      check('actual empty decision Evidence is separate from unavailable/unconfigured sources',
        await page.locator('#diagnostic-decision-posture').textContent() === 'No records'
          && await page.locator('#diagnostic-thread-posture').textContent() !== 'Observed');
      await page.getByRole('button', {name: 'Back to Decisions ↖', exact: true}).click();
      check('actual empty source returns to exact keyboard origin',
        await explanation.evaluate(row => row === document.activeElement));
      emptyDecisionRead = {runtime_epoch_id: snapshot.runtime_epoch_id, decision_count: 0,
        observation_digest: digestValue(snapshot)};
    };
    const inspectAdapterJourney = async (threadSnapshot, bundle, stage) => {
      const raw = bundle.snapshot;
      await page.locator('.nav-item[data-panel="adapters"]').click();
      await page.waitForFunction(() => document.querySelector('#adapter-observation-status')?.textContent === 'Observed');
      check(`${stage}: actual adapter transport is loopback development, never installed IPC`,
        await page.locator('#adapter-observation-transport').textContent() === 'Local loopback TCP · development only');
      check(`${stage}: actual adapter link/gateway/backend/path states are exact`,
        await page.locator('#adapter-id').textContent() === raw.selected_backend_adapter_id
          && await page.locator('#adapter-client-state').textContent() === raw.client_link.status
          && await page.locator('#adapter-gateway-state').textContent() === raw.gateway.status
          && await page.locator('#adapter-backend-state').textContent() === raw.backend.status
          && await page.locator('#adapter-selected-path-state').textContent() === raw.selected_path.status);
      const counts = raw.session_paths;
      check(`${stage}: one-session path and unknown desktop ownership remain separate`,
        (await page.locator('#adapter-session-paths').textContent()).includes(`${counts.ready} of ${counts.total} ready`)
          && await page.locator('#adapter-host-control-state').textContent() === 'unverified');
      for (const [id, key] of [['turn-start', 'turn_start'], ['interrupt', 'turn_interrupt'],
        ['steering', 'turn_steer'], ['resume', 'thread_resume'], ['compaction', 'thread_compact'],
        ['effects', 'effect_requests'], ['history', 'history_persistence']]) {
        assert.equal(await page.locator(`#adapter-${id}`).textContent(), raw.backend_capabilities[key] ?? 'unknown');
      }
      check(`${stage}: real adapter capabilities do not fabricate launch or task authority`,
        !(await page.locator('#panel-adapters').textContent()).includes(bundle.endpoint)
          && currentAdapter.snapshot.managedModelEntryBoundary === 'unverified');
      await page.locator('.nav-item[data-panel="overview"]').click();
      await page.waitForFunction(() => document.querySelector('#overview-adapter-title')?.textContent !== 'Reading');
      await page.waitForFunction(()=>document.querySelector('#diagnostic-product-posture')?.textContent==='Diagnostic passed');
      check(`${stage}: Overview separates actual product diagnostic from gateway readiness`,
        (await page.locator('#overview-summary').textContent()).includes('Product diagnostic passed')
          && lastProductRaw.status==='PASS' && await page.locator('#product-id').textContent()===lastProductRaw.product_id
          && (await page.locator('#overview-adapter-detail').textContent()).includes('This chat is not established as ARE-managed'));
      await page.locator('.nav-item[data-panel="adapters"]').click();
      const explanation = page.locator('#panel-adapters [data-diagnostic-issue="adapter"]');
      await explanation.focus(); await explanation.press('Enter');
      await page.waitForFunction(() => document.activeElement?.id === 'diagnostic-adapter-issue');
      await page.waitForFunction(() => document.querySelector('#diagnostic-adapter-posture')?.textContent === 'Observed');
      check(`${stage}: adapter opens its exact independent Evidence issue by keyboard`,
        await page.locator('#diagnostic-adapter-posture').textContent() === 'Observed');
      await page.setViewportSize({width: 340, height: 740});
      check(`${stage}: actual adapter Evidence fits narrow layout`,
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.getByRole('button', {name: 'Back to Adapters ↖', exact: true}).click();
      check(`${stage}: adapter Evidence return restores exact keyboard origin`,
        await explanation.evaluate(row => row === document.activeElement));
      await page.setViewportSize({width: 1200, height: 850});
      await page.locator('.nav-item[data-panel="threads"]').click();
      await page.waitForFunction(() => document.querySelector('#thread-observation-source')?.textContent
        === 'Source: same gateway epoch as Adapters · backend-thread Reasoning State only');
      check(`${stage}: actual same-epoch adapter/thread correlation is explicit`,
        raw.runtime_epoch_id === threadSnapshot.runtime_epoch_id);
      return {runtime_epoch_id: raw.runtime_epoch_id, observation_digest: digestValue(raw),
        observation_transport: currentAdapter.snapshot.observationTransport,
        ready_paths: counts.ready, total_paths: counts.total, host_task_control: 'unverified'};
    };
    const inspectStoppedOwner = async () => {
      assert.equal(source, 'codex'); assert.equal(stages.length, 2); assert.ok(liveOwnerReads);
      await page.locator('.nav-item[data-panel="diagnostics"]').click();
      await page.locator('#refresh').click();
      await page.waitForFunction(() => ['adapter', 'thread', 'decision'].every(source =>
        document.querySelector(`#diagnostic-${source}-posture`)?.textContent === 'Unavailable'));
      check('actual stopped owner withdraws adapter, thread and decision observations',
        await page.locator('#adapter-live').isHidden()
          && await page.getByRole('button', {name: /View decisions for backend thread/}).evaluateAll(rows => rows.every(row => row.disabled))
          && await page.locator('#decision-live').isHidden());
      check('actual stopped owner withdraws current Observe policy without implying zero feedback',
        !(await page.locator('#evolution-feedback-list').textContent()).includes('policy observe'));
      await page.waitForFunction(()=>document.querySelector('#diagnostic-product-posture')?.textContent==='Diagnostic passed'
        && document.querySelector('#diagnostic-evolution-posture')?.textContent==='Verified ledger');
      check('actual Host loss preserves independent owning product and durable cycle',
        await page.locator('#evolution-cycle-count').textContent()==='1');
      stoppedOwnerRead = true;
    };
    const inspectCycleEvidence = async stage => {
      const explanation=page.locator('#panel-evolution [data-diagnostic-issue="evolution"]');
      await explanation.focus();await explanation.press('Enter');
      await page.waitForFunction(()=>document.activeElement?.id==='diagnostic-evolution-issue'
        && document.querySelector('#diagnostic-evolution-posture')?.textContent==='Verified ledger'
        && document.querySelector('#diagnostic-product-posture')?.textContent==='Diagnostic passed');
      check(`${stage}: real cycle has its exact independent Evidence destination`,
        await page.locator('#panel-diagnostics').isVisible());
      await page.setViewportSize({width:340,height:740});
      check(`${stage}: composed real cycle Evidence fits narrow layout`,
        await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await page.getByRole('button',{name:'Back to Evolution ↖',exact:true}).press('Enter');
      await page.waitForFunction(()=>document.querySelector('#evolution-observation-status')?.textContent==='Verified ledger');
      check(`${stage}: cycle Evidence returns to exact keyboard origin`,await explanation.evaluate(row=>row===document.activeElement));
      await page.setViewportSize({width:1200,height:850});
    };
    const inspectDecisions = async (threadSnapshot, decisionSnapshot, stage) => {
      assert.equal(validObserveDecisionJoin(threadSnapshot, decisionSnapshot), true,
        `${stage}: authenticated decisions and thread share exact epoch/consumer/thread`);
      currentDecision = await projectDecision(decisionSnapshot);
      assert.equal(currentDecision.ok, true, currentDecision.reason);
      const rows = currentDecision.snapshot.decisions;
      for (let index = 0; index < rows.length; index++) {
        const raw = decisionSnapshot.decisions[index], row = rows[index];
        assert.deepEqual([row.consumerRef, row.threadRef, row.decisionDigest, row.evidenceEventDigest,
          row.eventSequence, row.decisionType, row.outcome, row.reasonCodes],
        [raw.consumer_ref, raw.thread_ref, raw.decision_digest, raw.evidence_event_digest,
          raw.event_sequence, raw.decision_type, raw.outcome, raw.reason_codes]);
      }
      // Use the actual thread's accessible control, not global navigation or a
      // manufactured filter. Return paths must retain that consumer binding.
      const link = page.getByRole('button', {name:
        `View decisions for backend thread ${threadSnapshot.threads[0].thread_ref.slice(-8)}`, exact: true});
      await link.focus(); await link.press('Enter');
      await page.waitForFunction(count => document.querySelector('#decision-observation-status')?.textContent
        === (count ? 'Observed' : 'No records'), rows.length);
      check(`${stage}: real decision count and exact thread scope`,
        await page.locator('#decision-list .decision-card').count() === rows.length
          && await page.locator('#decision-filter').isVisible());
      if (rows.length) {
        const card = page.locator('#decision-list .decision-card').first();
        check(`${stage}: real decision is evaluation, not permission or observed execution`,
          (await card.textContent()).includes('authorization and execution not observed here'));
        const summary = card.locator('summary'); await summary.focus();
        if (!await card.locator('details').evaluate(row => row.open)) await summary.press('Enter');
        const text = await card.textContent(), raw = decisionSnapshot.decisions[0];
        check(`${stage}: exact owner decision/evidence/sequence and reason are visible on request`,
          text.includes(raw.decision_digest) && text.includes(raw.evidence_event_digest)
            && text.includes(`Journal sequence ${raw.event_sequence}`)
            && raw.reason_codes.every(code => text.includes(code)));
      } else check(`${stage}: empty current-process decisions do not invent durable host history`,
        (await page.locator('#decision-empty-detail').textContent()).includes('Host-task history remains unknown'));
      const explanation = page.locator('#panel-decisions [data-diagnostic-issue="decision"]');
      await explanation.focus(); await explanation.press('Enter');
      await page.waitForFunction(() => document.activeElement?.id === 'diagnostic-decision-issue');
      await page.waitForFunction(count => document.querySelector('#diagnostic-decision-posture')?.textContent
        === (count ? 'Observed' : 'No records'), rows.length);
      check(`${stage}: keyboard opens exact decision Evidence`, await page.locator('#panel-diagnostics').isVisible()
        && await page.locator('#diagnostic-decision-posture').textContent() === (rows.length ? 'Observed' : 'No records'));
      await page.setViewportSize({width: 340, height: 740});
      check(`${stage}: decision Evidence and return fit narrow layout`,
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const back = page.getByRole('button', {name: 'Back to Decisions ↖', exact: true});
      await back.focus(); await back.press('Enter');
      await page.waitForFunction(() => !document.querySelector('#panel-decisions').hidden);
      await page.waitForFunction(count => document.querySelector('#decision-observation-status')?.textContent
        === (count ? 'Observed' : 'No records'), rows.length);
      check(`${stage}: Evidence return preserves thread scope and exact keyboard origin`,
        await page.locator('#decision-filter').isVisible()
          && await explanation.evaluate(row => row === document.activeElement)
          && await page.locator('#decision-list .decision-card').count() === rows.length
          && (!rows.length || await page.locator('#decision-list .decision-card details').first().evaluate(row => row.open)));
      await page.getByRole('button', {name: 'Back to thread ↖', exact: true}).click();
      await page.waitForFunction(() => document.activeElement?.textContent?.includes('View decisions for this backend thread'));
      check(`${stage}: return focuses the actual originating thread`, await link.evaluate(row => row === document.activeElement));
      await page.setViewportSize({width: 1200, height: 850});
      lastDecisionRaw = decisionSnapshot;
      return {decision_count: decisionSnapshot.decision_count, rendered_decision_count: rows.length,
        observation_digest: digestValue(decisionSnapshot), runtime_epoch_id: decisionSnapshot.runtime_epoch_id};
    };
    const inspect = async (snapshot, stage, pending, decisionSnapshot = null, adapterBundle = null) => {
      assert.equal(stage, OBSERVE_OWNER_STAGES[source][stages.length]);
      if (source === 'codex') assert.ok(emptyDecisionRead, 'Prove actual initial empty decisions before a populated journey.');
      assert.equal(validObserveOwnerRead(snapshot, source, pending), true, `${stage}: actual owner read is exact`);
      const raw = rawOwner(snapshot, source);
      if (stages.length) assert.equal(raw.thread_ref, stages[0].thread_ref);
      const suppliedExpected = source === 'codex' ? await advanceSupplied(stage) : null;
      const projected = await project(snapshot); assert.equal(projected.ok, true, projected.reason);
      const row = source === 'codex' ? projected.snapshot.threads[0] : projected.snapshot.dshWebActivity.agents[0];
      assert.deepEqual(row.learningFeedback, raw.learning_feedback);
      if (source === 'codex') {
        assert.equal(validObserveAdapterJoin(snapshot, adapterBundle?.snapshot, adapterBundle?.endpoint), true);
        currentAdapter = await projectAdapter(adapterBundle.snapshot, adapterBundle.endpoint);
        assert.equal(currentAdapter.ok, true, currentAdapter.reason);
        assert.equal(currentAdapter.snapshot.observationTransport, 'loopback-tcp-development');
        for (const name of ['thread', 'adapter', 'decision']) assert.equal(typeof adapterBundle.reads?.[name], 'function');
        liveOwnerReads = {...adapterBundle.reads, endpoint: adapterBundle.endpoint};
        lastAdapterBundle = adapterBundle;
      }
      await page.locator('.nav-item[data-panel="threads"]').click(); await render(projected);
      const threadList = source === 'codex' ? '#thread-list' : '#dsh-agent-state-list';
      await page.waitForFunction(({threadList, pending}) =>
        document.querySelector(threadList)?.textContent.includes(`${pending} pending review`), {threadList, pending});
      const text = await page.locator(threadList).textContent();
      check(`${stage}: Threads renders exact pending/Observe posture`, text.includes(`${pending} pending review`)
        && text.includes('policy observe · records only; lesson reuse paused'));
      check(`${stage}: whole35/11 plan remains declared, not independently complete`,
        text.includes(source === 'codex' ? '0/35 obligations complete' : '0/35 declared completed') && text.includes('11 open decisions'));
      const adapter = source === 'codex' ? await inspectAdapterJourney(snapshot, adapterBundle, stage) : null;
      let decisions = null;
      if (source === 'codex') {
        // The adapter navigation can outlive a decision observation's native
        // freshness window. Read the real owner at this projection boundary;
        // never restamp the earlier snapshot or widen the production limit.
        const freshDecisions = await adapterBundle.reads.decision();
        assert.equal(validObserveDecisionJoin(snapshot, freshDecisions), true,
          `${stage}: fresh decision read retains exact owner/thread/epoch`);
        assert.deepEqual(freshDecisions.decisions, decisionSnapshot.decisions,
          `${stage}: intervening read-only navigation cannot replace decision evidence`);
        decisions = await inspectDecisions(snapshot, freshDecisions, stage);
      }
      await page.locator('.nav-item[data-panel="evolution"]').click(); await render(projected);
      const ownerDisclosure = page.locator(source === 'codex'
        ? '#evolution-feedback-disclosure' : '#evolution-dsh-feedback-disclosure');
      if (!await ownerDisclosure.evaluate(row => row.open)) {
        await ownerDisclosure.locator(':scope > summary').focus();
        await ownerDisclosure.locator(':scope > summary').press('Enter');
        await page.waitForFunction(id => document.querySelector(id)?.open === true,
          source === 'codex' ? '#evolution-feedback-disclosure' : '#evolution-dsh-feedback-disclosure');
      }
      if(source==='codex') {
        await page.waitForFunction(()=>document.querySelector('#evolution-observation-status')?.textContent==='Verified ledger');
        check(`${stage}: actual durable cycle and owner feedback coexist on the same page`,
          lastCycleRaw.cycle_count===suppliedExpected.cycles && lastCycleRaw.commit_count===suppliedExpected.revision
            && await page.locator('#evolution-cycle-count').textContent()===String(suppliedExpected.cycles)
            && await page.locator('#evolution-definition-count').textContent()==='5'
            && (!suppliedExpected.cycles || (await page.locator('#evolution-cycles').textContent()).includes(suppliedPreparation.cycle_ref))
            && (await page.locator('#evolution-observation-source').textContent()).includes('no worker liveness observed'));
        const supplied = lastCycleRaw.supplied_evidence, binding = supplied.bindings[0];
        const rendered = await page.locator('#evolution-supplied-evidence').textContent();
        check(`${stage}: exact selected supplied evidence history joins actual owner feedback`,
          supplied.binding_count === 1 && binding.binding_ref === suppliedPreparation.binding_ref
            && binding.cycle_ref === suppliedPreparation.cycle_ref && binding.status === suppliedExpected.status
            && digestValue(binding.execution_profile) === digestValue(suppliedPreparation.execution_profile)
            && rendered.includes(suppliedProfile) && rendered.includes(suppliedExpected.label)
            && (binding.work_state_counts?.completed ?? 0) === suppliedExpected.completed
            && (!binding.work_state_counts || rendered.includes(`Completed ${suppliedExpected.completed}/3`)));
        check(`${stage}: supplied history is not research, applied learning, private input or current worker liveness`,
          supplied.worker_liveness === 'not-observed' && binding.worker_liveness === 'not-observed'
            && lastCycleRaw.definitions.every(row => !row.enabled && !row.admitted)
            && !/baseline_digest|response_digest|verdicts|worker:composed-ui-local-evidence/.test(rendered));
        suppliedStageHistory.push({owner_stage: stage, status: binding.status,
          completed: suppliedExpected.completed, cycle_count: lastCycleRaw.cycle_count,
          commit_count: lastCycleRaw.commit_count, ledger_digest: digestValue(cycleFiles)});
        const readEpoch={...suppliedStageHistory.at(-1),profile_ref:suppliedProfile,
          profile_digest:suppliedPreparation.execution_profile.profile_digest,binding_ref:suppliedPreparation.binding_ref,
          cycle_ref:suppliedPreparation.cycle_ref,worker_liveness:'not-observed',authority_effect:'none'};
        check(`${stage}: real production Rust supplied projection satisfies the shared native read-epoch guard`,
          matchesSuppliedEvidenceReadEpoch(lastCycleProjected,readEpoch));
        assert.deepEqual(cycleTree(),cycleFiles);
      }
      // Independent read/poll completion can withdraw counts between navigation
      // and a one-shot DOM query. Capture the exact current owner display in one
      // browser predicate, after cycle checks; never substitute ledger evidence,
      // request another owner read here or restamp an earlier observation.
      const feedback = await readCurrentOwnerFeedback(page, {source, pending,
        threadRef: raw.thread_ref, bindingRef: raw.learning_feedback.binding_ref,
        checkpointDigest: raw.learning_feedback.checkpoint_digest});
      const feedbackEvidence = {
        pending: feedback.includes(`${pending} pending review`),
        policy: feedback.includes('policy observe · records only; lesson reuse paused'),
        binding: feedback.includes(raw.learning_feedback.binding_ref),
        checkpoint: feedback.includes(raw.learning_feedback.checkpoint_digest),
      };
      check(`${stage}: Evolution has exact policy/counters/provenance, not worker admission; ${JSON.stringify({
        ...feedbackEvidence,
        posture: await page.locator('#evolution-feedback-status').textContent(),
        thread_posture: source === 'codex' ? await page.locator('#thread-observation-status').textContent() : null,
      })}`, Object.values(feedbackEvidence).every(value => value));
      const projection = raw.learning_feedback.evolution_projection;
      if (projection) {
        check(`${stage}: candidate projection is explicit and owner-wide, never cycle admission`,
          projection.status === 'current' ? feedback.includes(`${projection.projected_count} owner-wide feedback transitions checkpointed`)
            && feedback.includes('not cycles, per-thread totals or proof of improvement')
            : projection.status === 'disabled' ? feedback.includes('Candidate projection · disabled')
              : feedback.includes('Candidate projection · unavailable') && feedback.includes('No current projection count'));
      }
      if (source === 'codex') {
        const disclosure = page.locator(`${ownerList} details summary`);
        if (await page.locator(`${ownerList} details`).evaluate(row => row.open)) await disclosure.press('Enter');
        await disclosure.focus();
        const keyboardBefore = await disclosure.evaluate(row => ({focused: document.activeElement === row,
          open: row.parentElement.open, connected: row.isConnected, tag: row.tagName}));
        await disclosure.press('Enter');
        await page.waitForFunction(ownerList => document.querySelector(`${ownerList} details`)?.open === true,
          ownerList, {timeout: 2000}).catch(async error => {
          const after = await page.evaluate(ownerList => ({active: document.activeElement?.tagName,
            activeId: document.activeElement?.id, open: document.querySelector(`${ownerList} details`)?.open,
            status: document.querySelector('#evolution-feedback-status')?.textContent}), ownerList);
          throw Error(`Observe keyboard disclosure ${stage}: ${JSON.stringify({keyboardBefore, after})}: ${error.message}`);
        });
        check(`${stage}: owner evidence opens by keyboard`, await page.locator(`${ownerList} details`).evaluate(row => row.open));
      } else check(`${stage}: DSH remains an independent owner source`,
        await page.locator('#evolution-feedback-status').textContent() === 'Not configured');
      await page.setViewportSize({width: 340, height: 740});
      check(`${stage}: narrow owner evidence fits`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.setViewportSize({width: 1200, height: 850});
      if(source==='codex')await inspectCycleEvidence(stage);
      stages.push({stage, pending, thread_ref: raw.thread_ref, runtime_epoch_id: snapshot.runtime_epoch_id,
        observation_digest: digestValue(snapshot), feedback_observation_digest: raw.learning_feedback.observation_digest,
        checkpoint_digest: raw.learning_feedback.checkpoint_digest,
        ...(decisions ? {decision_join: decisions, adapter_join: adapter} : {})}); lastRaw = snapshot;
    };
    const finish = async (readFresh, readFreshDecisions = null) => {
      assert.equal(stages.length, OBSERVE_OWNER_STAGES[source].length);
      // Negative derivatives are deliberately injected, not hidden by ongoing
      // real reads. Normal multi-page journeys above use fresh authenticated
      // reads on every request rather than retimestamping a canned snapshot.
      liveOwnerReads = null;
      for (const [label, change] of [['private feedback', value => {value.text = 'synthetic-private';}],
        ['unknown learning mode', value => {value.mode = 'learn-everything';}],
        ['missing owner checkpoint', value => {value.checkpoint_digest = null;}]]) {
        const derivative = structuredClone(lastRaw); derivative.observed_at_unix_ms = Date.now();
        change(rawOwner(derivative, source).learning_feedback);
        const projected = await project(derivative); assert.equal(projected.ok, false, label);
        assert.match(projected.reason, /observation-incompatible$/); await render(projected);
        check(`${label}: native refusal withdraws counts/policy`,
          !(await page.locator(ownerList).textContent()).includes('policy observe'));
      }
      const stale = structuredClone(lastRaw); stale.observed_at_unix_ms = Date.now() - 10000;
      const expired = await project(stale); assert.match(expired.reason, /observation-stale$/);
      await render(expired); check('stale counts are not current', !(await page.locator(ownerList).textContent()).includes('pending review'));
      await render({ok: false, reason: `${source === 'codex' ? 'thread' : 'adapter'}.unavailable`});
      check('lost owner does not imply zero feedback', !(await page.locator(ownerList).textContent()).includes('0 pending review'));
      const fresh = await readFresh(); assert.equal(validObserveOwnerRead(fresh, source, 0), true);
      const restored = await project(fresh); assert.equal(restored.ok, true, restored.reason); await render(restored);
      check('fresh authenticated read recovers after loss', (await page.locator(ownerList).textContent()).includes('policy observe'));
      if (source === 'codex') {
        assert.equal(stoppedOwnerRead, true, 'Witness actual old owner endpoint loss, not only injected errors.');
        assert.equal(typeof readFreshDecisions, 'function');
        const actual = await readFreshDecisions();
        assert.equal(validObserveDecisionJoin(fresh, actual), true);
        const setDecision = async (result, status) => {
          currentDecision = result;
          await page.locator('.nav-item[data-panel="decisions"]').click();
          await page.locator('#refresh').click();
          await page.waitForFunction(status => document.querySelector('#decision-observation-status')?.textContent === status, status);
        };
        for (const [label, change] of [['unsupported outcome', value => {value.decisions[0].outcome = 'approved';}],
          ['missing decision evidence', value => {value.decisions[0].evidence_event_digest = null;}],
          ['stale decision source', value => {value.observed_at_unix_ms = Date.now() - 10000;}]]) {
          const derivative = structuredClone(actual); change(derivative);
          const result = await projectDecision(derivative); assert.equal(result.ok, false, label);
          await setDecision(result, result.reason.endsWith('-stale') ? 'Stale' : 'Incompatible');
          check(`${label}: native refusal withdraws real decisions`,
            await page.locator('#decision-list .decision-card:visible').count() === 0 && await page.locator('#decision-live').isHidden());
          check(`${label}: Evidence reports the exact decision-owned native refusal`,
            await page.locator('#diagnostic-decision-read-code').textContent() === result.reason);
        }
        await setDecision({ok: false, reason: 'decision.unavailable'}, 'Unavailable');
        check('lost decision owner is not zero/current history', await page.locator('#decision-live').isHidden()
          && (await page.locator('#decision-empty-detail').textContent()).includes('no longer current'));
        // An otherwise valid read from a different epoch is accepted by the
        // parser but cannot be linked to the actual thread's current epoch.
        const changed = await readFreshDecisions(); changed.runtime_epoch_id += '-synthetic-drift';
        currentDecision = await projectDecision(changed); assert.equal(currentDecision.ok, true);
        current = await project(await readFresh()); assert.equal(current.ok, true);
        await page.locator('.nav-item[data-panel="threads"]').click(); await render(current);
        await page.getByRole('button', {name: `View decisions for backend thread ${lastRaw.threads[0].thread_ref.slice(-8)}`, exact: true}).click();
        await page.waitForFunction(() => document.querySelector('#decision-observation-status')?.textContent === 'Source changed');
        check('different decision epoch cannot join actual thread or resurrect its records',
          await page.locator('#decision-live').isHidden() && await page.locator('#decision-list .decision-card:visible').count() === 0);
        currentDecision = await projectDecision(await readFreshDecisions());
        current = await project(await readFresh()); await page.locator('.nav-item[data-panel="threads"]').click(); await render(current);
        await page.getByRole('button', {name: `View decisions for backend thread ${lastRaw.threads[0].thread_ref.slice(-8)}`, exact: true}).click();
        await page.waitForFunction(() => document.querySelector('#decision-observation-status')?.textContent === 'Observed');
        check('fresh authenticated decision source recovers exact scoped journey after loss/drift',
          await page.locator('#decision-list .decision-card').count() > 0);
        const setAdapter = async (result, status) => {
          currentAdapter = result;
          await page.locator('.nav-item[data-panel="adapters"]').click(); await page.locator('#refresh').click();
          await page.waitForFunction(status => document.querySelector('#adapter-observation-status')?.textContent === status, status);
        };
        const rawAdapter = await lastAdapterBundle.reads.adapter();
        for (const [label, change] of [['unknown adapter capability', value => {value.backend_capabilities.turn_start = 'execute-anything';}],
          ['invented desktop control', value => {value.host_task_control.status = 'controlled';}],
          ['stale adapter reading', value => {value.observed_at_unix_ms = Date.now() - 10000;}]]) {
          const derivative = structuredClone(rawAdapter); change(derivative);
          const result = await projectAdapter(derivative, lastAdapterBundle.endpoint); assert.equal(result.ok, false, label);
          await setAdapter(result, result.reason.endsWith('-stale') ? 'Stale' : 'Incompatible');
          check(`${label}: native refusal withdraws adapter current claims with exact owned reason`,
            await page.locator('#adapter-live').isHidden()
              && await page.locator('#diagnostic-adapter-read-code').textContent() === result.reason);
          await page.waitForFunction(()=>document.querySelector('#diagnostic-product-posture')?.textContent==='Diagnostic passed');
          check(`${label}: adapter refusal preserves the independent actual product verdict`,
            (await page.locator('#overview-summary').textContent()).includes('Product diagnostic passed'));
        }
        const crossed = await lastAdapterBundle.reads.adapter(); crossed.runtime_epoch_id += '-synthetic-other';
        currentAdapter = await projectAdapter(crossed, lastAdapterBundle.endpoint); assert.equal(currentAdapter.ok, true);
        current = await project(await readFresh()); assert.equal(current.ok, true);
        await page.locator('.nav-item[data-panel="threads"]').click(); await page.locator('#refresh').click();
        await page.waitForFunction(() => document.querySelector('#thread-observation-status')?.textContent === 'Source changed');
        check('different adapter epoch cannot join thread or its Evolution feedback',
          !(await page.locator('#evolution-feedback-list').textContent()).includes('policy observe'));
        currentAdapter = await projectAdapter(await lastAdapterBundle.reads.adapter(), lastAdapterBundle.endpoint);
        current = await project(await readFresh()); await page.locator('#refresh').click();
        await page.waitForFunction(() => document.querySelector('#thread-observation-source')?.textContent
          === 'Source: same gateway epoch as Adapters · backend-thread Reasoning State only');
        check('fresh real adapter and thread recover shared epoch after incompatible cross-source read',
          (await page.locator('#evolution-feedback-list').textContent()).includes('policy observe'));
        assert.ok(lastDecisionRaw, 'Each ordered stage joined its actual decision source.');
        // Restore fresh owner readers before combined failure cases; real
        // independent sources must coexist, not retimestamped cached rows.
        liveOwnerReads={...lastAdapterBundle.reads,endpoint:lastAdapterBundle.endpoint};
        const settleComposed = async (productPosture,evolutionPosture,modes) => {
          // Independent reads no longer serialize through a disabled Refresh
          // control. Drain actual facade replies around fault-mode selection;
          // an older in-flight read is not evidence about the selected fault.
          const commands=['get_snapshot','get_evolution_snapshot'];
          await waitObserverBridgeIdle(page,commands,{timeout:20000});
          if(modes.product!==undefined)productMode=modes.product;
          if(modes.evolution!==undefined)evolutionMode=modes.evolution;
          await waitObserverBridgeIdle(page,commands,{timeout:20000});
          await page.locator('.nav-item[data-panel="diagnostics"]').click();await page.locator('#refresh').click();
          await page.waitForFunction(({productPosture,evolutionPosture})=>
            document.querySelector('#diagnostic-product-posture')?.textContent===productPosture
            && document.querySelector('#diagnostic-evolution-posture')?.textContent===evolutionPosture
            && ['adapter','thread','decision'].every(kind=>document.querySelector(`#diagnostic-${kind}-posture`)?.textContent==='Observed'),
          {productPosture,evolutionPosture});
        };
        await settleComposed('Diagnostic FAIL','Verified ledger',{product:'negative'});
        check('actual product FAIL/exit1 does not erase actual owning thread, decisions or cycle',
          lastProductRaw.reason_codes.includes('product.selection-unknown:ui-composed-unknown')
            && (await page.locator('#evolution-feedback-list').textContent()).includes('policy observe')
            && await page.locator('#decision-list .decision-card').count()>0);
        await settleComposed('Unavailable','Verified ledger',{product:'unavailable'});
        check('explicit product source loss preserves actual owning thread and durable cycle',
          await page.locator('#diagnostic-product-read-code').textContent()==='product.unavailable'
            && await page.locator('#evolution-cycle-count').textContent()==='1');
        await settleComposed('Diagnostic passed','Unavailable',{product:'normal',evolution:'unavailable'});
        check('explicit cycle source loss preserves separate actual product and Observe feedback',
          await page.locator('#diagnostic-evolution-read-code').textContent()==='evolution.unavailable'
            && (await page.locator('#evolution-feedback-list').textContent()).includes('policy observe'));
        await settleComposed('Diagnostic passed','Verified ledger',{evolution:'normal'});
        check('single composed page recovers all six actual owning read destinations without dispatch',
          await page.locator('#evolution-cycle-count').textContent()==='1'
            && await page.locator('#thread-count').textContent()==='1');
        await Promise.allSettled([...independentReads]);assert.deepEqual(cycleTree(),cycleFiles);
        check('composed reads preserve exact durable cycle file set and bytes',true);
      }
      for (const path of paths) assert.equal(await hashFile(path), hashes[path], 'Join sources must stay unchanged.');
      assert.deepEqual(errors, []);
      return {schema_version: 'are.observe-owner-browser-join/v1', source, status: 'PASS', stages,
        checks: checks.length, source_hashes: hashes, production_rust_projection: true,
        ...(emptyDecisionRead ? {initial_empty_decision_read: emptyDecisionRead} : {}),
        ...(source === 'codex' ? {actual_stopped_owner_read: stoppedOwnerRead,
          actual_adapter_join: Boolean(lastAdapterBundle),actual_product_cycle_composition:true,
          composed_owning_read_destinations:6,local_appearance:'not-assessed-by-browser-bridge',
          actual_supplied_evidence_composition:true, historical_research_fixture:false,
          supplied_evidence:{profile_ref:suppliedProfile, binding_ref:suppliedPreparation.binding_ref,
            cycle_ref:suppliedPreparation.cycle_ref, stages:suppliedStageHistory},
          cycle_reads_byte_invariant:true, supplied_evidence_mutations:'explicit-selected-fixture-only',
          ordinary_selection_exercised:true, installed_activation:false,
          operational_selection_digest:suppliedFixture.selection_digest} : {}),
        tauri_invoke_transport: 'simulated', installed_native_ui: false, errors, authority_effect: 'none'};
    };
    const inspectProjectionFailure = async (snapshot, pending) => {
      assert.equal(validObserveOwnerRead(snapshot, source, pending), true);
      const raw = rawOwner(snapshot, source), value = raw.learning_feedback;
      assert.equal(value.evolution_projection.status, 'unavailable');
      assert.equal(value.evolution_projection.projected_count, null);
      const projected = await project(snapshot); assert.equal(projected.ok, true, projected.reason);
      const row = source === 'codex' ? projected.snapshot.threads[0] : projected.snapshot.dshWebActivity.agents[0];
      assert.deepEqual(row.learningFeedback, value);
      await page.locator('.nav-item[data-panel="threads"]').click(); await render(projected);
      const threadList = source === 'codex' ? '#thread-list' : '#dsh-agent-state-list';
      const threadText = await page.locator(threadList).textContent();
      check('actual sink failure preserves current learning and withdraws candidate count in Threads',
        threadText.includes(`${pending} pending review`) && threadText.includes('Candidate projection · unavailable')
          && threadText.includes('learning feedback remains separate') && !threadText.includes('owner-wide feedback transitions checkpointed'));
      await page.locator('.nav-item[data-panel="evolution"]').click(); await render(projected);
      const ownerList = source === 'codex' ? '#evolution-feedback-list' : '#evolution-dsh-feedback-list';
      const text = await page.locator(ownerList).textContent();
      check('actual sink failure is independently visible in Evolution without admitting a cycle',
        text.includes(`${pending} pending review`) && text.includes('Candidate projection · unavailable')
          && text.includes('No current projection count') && !text.includes('owner-wide feedback transitions checkpointed'));
      await page.setViewportSize({width: 340, height: 740});
      check('failed candidate projection remains bounded in narrow layout',
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.setViewportSize({width: 1200, height: 850});
      if (source === 'codex') assert.deepEqual(cycleTree(), cycleFiles);
      else assert.equal(cycleRoot, undefined, 'DSH-only join does not fabricate an independent cycle fixture.');
    };
    const suppliedEvidenceSource = () => {
      assert.equal(source, 'codex', 'Only the Codex composition owns a supplied-evidence root.');
      assert.ok(suppliedFixture && cycleRoot, 'Supplied-evidence source is closed.');
      return Object.freeze({root:cycleRoot, read_epoch(stage) {
        assert.ok(suppliedFixture, 'Supplied-evidence source is closed.');
        assert.equal(suppliedStageHistory.at(-1)?.owner_stage, stage, 'Read the current verified owner stage, never advance it.');
        assert.deepEqual(cycleTree(), cycleFiles, 'A read consumer must not mutate the supplied-evidence root.');
        const epoch = {...suppliedStageHistory.at(-1), profile_ref:suppliedProfile,
          profile_digest:suppliedPreparation.execution_profile.profile_digest,
          binding_ref:suppliedPreparation.binding_ref, cycle_ref:suppliedPreparation.cycle_ref,
          worker_liveness:'not-observed', authority_effect:'none'};
        assert.equal(validSuppliedEvidenceReadEpoch(epoch,stage),true);
        return Object.freeze(epoch);
      }});
    };
    return Object.freeze({inspect, inspectProjectionFailure, inspectEmptyDecisions, inspectStoppedOwner,
      suppliedEvidenceSource, finish, close});
  } catch (error) {await close(); throw error;}
}
