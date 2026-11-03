import assert from "node:assert/strict";
import {execFileSync, spawn} from "node:child_process";
import {once} from "node:events";
import {chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {isAbsolute, join} from "node:path";
import {nativeTest as test, deferNativeDshModule} from './fixtures/native-test-policy.mjs';
import {fileURLToPath} from "node:url";

import * as hostLauncher from "../bin/are-dsh-web-host.mjs";
const {buildDshWebHostLearningConfiguration, parseDshWebHostArgs, preflightDshWebHost,
  createDshHostStartupDiagnostics} = hostLauncher;
import {digestValue} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {readAdapterObservation}
  from "../../codex-app-server-wrapper/src/adapter-observation-client.mjs";
import {finishingHostPlanFixture, hostPlanFixture} from "./fixtures/host-plan-selection.mjs";
import {verifyDshGraphManifest} from "../src/dsh-graph-manifest.mjs";
import {packagedDshHostFixture, spawnPackagedDshHost, stopPackagedDshHost}
  from './fixtures/packaged-web-host.mjs';

const cli = fileURLToPath(new URL("../bin/are-dsh-web-host.mjs", import.meta.url));

const startupPhases = ['validating-arguments', 'validating-input', 'loading-native-runtime',
  'loading-manifest', 'verifying-pinned-graph', 'verifying-runtime', 'verifying-source-pins',
  'verifying-static-imports', 'verifying-installed-packages', 'building-source-index',
  'pinned-graph-verified', 'preparing-gateway', 'reading-resume-checkpoint',
  'building-host-overlays', 'starting-restricted-host', 'configuring-observation',
  'binding-workspace', 'resuming-sessions', 'ready', 'stopping', 'done'];

test('startup stage diagnostics are finite, ordered, timed and content-free', () => {
  const records = [];
  let now = 100;
  const diagnostics = createDshHostStartupDiagnostics({output: {write: line => records.push(JSON.parse(line))}, now: () => now});
  for (const phase of startupPhases) { diagnostics.enter(phase); now += 10; }
  assert.deepEqual(records.map(record => record.phase), startupPhases);
  assert.deepEqual(records.map(record => record.sequence), startupPhases.map((_, index) => index + 1));
  assert.deepEqual(records.map(record => record.elapsed_ms), startupPhases.map((_, index) => index * 10));
  for (const [index, record] of records.entries()) {
    assert.deepEqual(Object.keys(record).sort(), ['authority_effect', 'elapsed_ms', 'phase', 'previous_phase_ms', 'schema_version', 'sequence']);
    assert.equal(record.previous_phase_ms, index === 0 ? null : 10);
    assert.equal(record.authority_effect, 'none');
  }
  assert.throws(() => diagnostics.enter('done'), /startup-phase-invalid/u);
  assert.throws(() => diagnostics.enter('token=private/path'), /startup-phase-invalid/u);
  assert.equal(records.length, 21, 'invalid/repeated labels cannot create unbounded output');
});

test('startup failure keeps the original stage through cleanup without leaking unknown errors', () => {
  let now = 0;
  const diagnostics = createDshHostStartupDiagnostics({output: {write() {}}, now: () => now});
  diagnostics.enter('validating-arguments'); now = 5;
  diagnostics.enter('loading-native-runtime'); now = 20;
  const unknown = new Error('token=private /private/home/config extra payload');
  diagnostics.captureFailure(unknown);
  diagnostics.enter('stopping'); now = 30;
  diagnostics.cleanupFailed(new Error('cleanup token=private /private/store'));
  const record = diagnostics.failure(new Error('replacement private message'));
  assert.equal(record.phase, 'loading-native-runtime');
  assert.equal(record.elapsed_ms, 20);
  assert.equal(record.phase_elapsed_ms, 15);
  assert.equal(record.reason, 'dsh-web-host.stage-failed');
  assert.equal(record.cleanup_status, 'failed');
  assert.equal(record.cleanup_reason, 'dsh-web-host.stage-failed');
  assert.doesNotMatch(JSON.stringify(record), /private|token=|payload/u);
  assert.equal(record.authority_effect, 'none');
  for (const [error, phase, expected] of [
    [new Error('dsh-web-host.arguments-invalid'), 'validating-arguments', 'dsh-web-host.arguments-invalid'],
    [Object.assign(new Error('/private/missing'), {code: 'MODULE_NOT_FOUND'}), 'loading-native-runtime', 'dsh-web-host.native-runtime-unavailable'],
    [Object.assign(new Error('/private/missing'), {code: 'ENOENT'}), 'validating-input', 'dsh-web-host.input-unavailable'],
    [new Error('dsh-web-host.arguments-invalid token=private'), 'validating-arguments', 'dsh-web-host.stage-failed'],
  ]) {
    const scoped = createDshHostStartupDiagnostics({output: {write() {}}, now: () => 0});
    scoped.enter(phase);
    assert.equal(scoped.failure(error).reason, expected);
  }
});

test('actual CLI failures identify argument and missing-input boundaries without paths', context => {
  const home = mkdtempSync(join(tmpdir(), 'are-dsh-startup-failure-'));
  context.after(() => rmSync(home, {recursive: true, force: true}));
  for (const [args, phase, reason] of [
    [[], 'validating-arguments', 'dsh-web-host.required-argument-missing'],
    [['--home', join(home, 'private-missing-token'), '--workspace', home], 'validating-input', 'dsh-web-host.input-unavailable'],
  ]) {
    let failure;
    try { execFileSync(process.execPath, [cli, ...args], {encoding: 'utf8', timeout: 15000, stdio: 'pipe'}); }
    catch (error) { failure = error; }
    assert.equal(failure?.status, 1);
    const output = String(failure.stderr);
    assert.doesNotMatch(output, /private-missing-token|dsh web: http|at file:/u);
    const record = output.trim().split('\n').map(line => JSON.parse(line)).find(row => row.schema_version === 'are.dsh-web-host-start-failure/v1');
    assert.equal(record.phase, phase);
    assert.equal(record.reason, reason);
    assert.equal(record.cleanup_status, 'not-started');
  }
});

test('diagnostic sink failure cannot bypass cleanup and invalid clocks are refused', () => {
  const diagnostics = createDshHostStartupDiagnostics({output: {write() { throw new Error('private sink failure'); }}, now: () => 0});
  diagnostics.enter('validating-arguments');
  diagnostics.enter('stopping');
  diagnostics.enter('done');
  assert.equal(diagnostics.failure(new Error('unknown')).cleanup_status, 'completed');
  assert.throws(() => createDshHostStartupDiagnostics({output: {write() {}}, now: () => NaN}), /startup-clock-invalid/u);
  let time = 10;
  const backwards = createDshHostStartupDiagnostics({output: {write() {}}, now: () => time});
  time = 1;
  assert.throws(() => backwards.enter('validating-arguments'), /startup-clock-invalid/u);
});

test('startup failure classifies each error field once and rejects throwing accessors', () => {
  let messageReads = 0;
  const mutableError = {get message() {
    return ++messageReads === 1 ? 'dsh-web-host.arguments-invalid' : 'token=private /private/path';
  }};
  const diagnostic = () => createDshHostStartupDiagnostics({output: {write() {}}, now: () => 0});
  const first = diagnostic().failure(mutableError);
  assert.equal(first.reason, 'dsh-web-host.arguments-invalid');
  assert.equal(messageReads, 1);
  assert.doesNotMatch(JSON.stringify(first), /private|token=/u);
  assert.equal(diagnostic().failure({get message() { throw new Error('private accessor'); }}).reason,
    'dsh-web-host.stage-failed');
  const loading = diagnostic(); loading.enter('loading-native-runtime');
  let codeReads = 0;
  assert.equal(loading.failure({get code() { codeReads += 1; return 'MODULE_NOT_FOUND'; }}).reason,
    'dsh-web-host.native-runtime-unavailable');
  assert.equal(codeReads, 1);
});

test('verification stages stop at a runtime refusal and cannot bypass validation', async () => {
  const stages = [];
  const manifest = {runtime: {platform: 'deliberately-unqualified-test-platform'}};
  const result = await verifyDshGraphManifest(manifest, {runtime_tuple: {},
    get roots() { throw new Error('No source/package read is permitted after runtime refusal'); },
    on_verification_stage: phase => stages.push(phase)});
  assert.equal(result.ok, false);
  assert.deepEqual(result.reason_codes, ['source.runtime-mismatch']);
  assert.deepEqual(stages, ['verifying-runtime']);
  assert.equal(result.authority_effect, 'none');
  await assert.rejects(() => verifyDshGraphManifest(manifest, {on_verification_stage: 42}),
    /source.verification-stage-invalid/u);
});

function startupCollector() {
  let buffer = '';
  const records = [];
  return {records, read(chunk) {
    buffer = (buffer + chunk.toString('utf8')).slice(-16384);
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
      try {
        const record = JSON.parse(line);
        if (record.schema_version === 'are.dsh-web-host-startup/v1') {
          assert.ok(records.length < 21); records.push(record);
        }
      } catch (error) { if (error instanceof assert.AssertionError) throw error; }
    }
  }};
}

function assertStartupTrace(records) {
  assert.deepEqual(records.map(record => record.phase), startupPhases);
  for (const [index, record] of records.entries()) {
    assert.equal(record.sequence, index + 1);
    assert.ok(Number.isSafeInteger(record.elapsed_ms) && record.elapsed_ms >= 0);
    if (index) assert.ok(record.elapsed_ms >= records[index - 1].elapsed_ms);
    assert.deepEqual(Object.keys(record).sort(), ['authority_effect', 'elapsed_ms', 'phase', 'previous_phase_ms', 'schema_version', 'sequence']);
    assert.equal(record.authority_effect, 'none');
  }
}

function selectedUiProbe(target, script, label) {
  if (!target && !script) return null;
  assert.ok(target && script, `${label} requires both its target and an explicitly selected UI probe`);
  assert.ok(isAbsolute(script) && script.endsWith(".mjs"), `${label} probe must be an absolute .mjs file`);
  const stat = lstatSync(script);
  assert.ok(stat.isFile() && !stat.isSymbolicLink(), `${label} probe must be a regular file`);
  return script;
}
// Test-only optional composition is selected before any Host/GUI starts.
const windowsUiProbe = selectedUiProbe(process.env.ARE_TEST_WINDOWS_DSH_UI_EXE,
  process.env.ARE_TEST_WINDOWS_DSH_UI_PROBE, "Windows Companion test");
const linuxUiProbe = selectedUiProbe(process.env.ARE_TEST_LINUX_DSH_UI_ROOT,
  process.env.ARE_TEST_LINUX_DSH_UI_PROBE, "Linux Companion test");

test("optional DSH GUI probes reject incomplete selection before test Host launch", context => {
  const directory = mkdtempSync(join(tmpdir(), "are-dsh-ui-probe-refusal-"));
  context.after(() => rmSync(directory, {recursive: true, force: true}));
  const cliSuite = fileURLToPath(import.meta.url);
  const nativeSuite = fileURLToPath(new URL("./web-host-owned-native-turn.test.mjs", import.meta.url));
  const probeDirectory = join(directory, "not-a-file.mjs");
  mkdirSync(probeDirectory);
  const cases = [
    [cliSuite, {ARE_TEST_WINDOWS_DSH_UI_EXE: "/test-only/unused.exe"}, /requires both/u],
    [cliSuite, {ARE_TEST_WINDOWS_DSH_UI_PROBE: "/test-only/unused.mjs"}, /requires both/u],
    [cliSuite, {ARE_TEST_WINDOWS_DSH_UI_EXE: "/test-only/unused.exe", ARE_TEST_WINDOWS_DSH_UI_PROBE: "relative.mjs"}, /absolute/u],
    [cliSuite, {ARE_TEST_WINDOWS_DSH_UI_EXE: "/test-only/unused.exe", ARE_TEST_WINDOWS_DSH_UI_PROBE: probeDirectory}, /regular file/u],
    [cliSuite, {ARE_TEST_LINUX_DSH_UI_ROOT: "/test-only/unused-root"}, /requires both/u],
    [cliSuite, {ARE_TEST_LINUX_DSH_UI_PROBE: "/test-only/unused.mjs"}, /requires both/u],
    [nativeSuite, {ARE_TEST_WINDOWS_DSH_PREPARED_UI_EXE: "/test-only/unused.exe"}, /requires both/u],
    [nativeSuite, {ARE_TEST_WINDOWS_DSH_PREPARED_UI_PROBE: "/test-only/unused.mjs"}, /requires both/u],
  ];
  for (const [suite, selection, reason] of cases) {
    const env = {...process.env};
    // A nested fresh test process must not inherit the current runner's marker.
    delete env.NODE_TEST_CONTEXT;
    for (const name of ["ARE_TEST_WINDOWS_DSH_UI_EXE", "ARE_TEST_WINDOWS_DSH_UI_PROBE",
      "ARE_TEST_LINUX_DSH_UI_ROOT", "ARE_TEST_LINUX_DSH_UI_PROBE",
      "ARE_TEST_WINDOWS_DSH_PREPARED_UI_EXE", "ARE_TEST_WINDOWS_DSH_PREPARED_UI_PROBE"]) delete env[name];
    let failure;
    try {
      execFileSync(process.execPath, ["--test", "--test-name-pattern=^no-native-test-selected$", suite],
        {env: {...env, ...selection}, timeout: 15000, encoding: "utf8", stdio: "pipe"});
    } catch (error) { failure = error; }
    assert.equal(failure?.status, 1, "Invalid probe must fail before running any test body");
    const output = String(failure.stdout) + String(failure.stderr);
    assert.match(output, reason);
    assert.doesNotMatch(output, /are\.dsh-web-host-ready\/v1|dsh web: http/u);
  }
});

test("DSH Web Host command requires an explicit private home and selected workspace", (context) => {
  const home = mkdtempSync(join(tmpdir(), "are-dsh-web-cli-preflight-"));
  context.after(() => rmSync(home, {recursive: true, force: true}));
  assert.throws(() => parseDshWebHostArgs([]), /dsh-web-host.required-argument-missing/);
  assert.throws(() => parseDshWebHostArgs(["--home", home, "--workspace"]),
    /dsh-web-host.arguments-invalid/);
  const parsed = parseDshWebHostArgs(["--home", home, "--workspace", home]);
  assert.equal(preflightDshWebHost(parsed).workspace, home);
  assert.equal(preflightDshWebHost(parsed).planSelection, null);
  assert.equal(preflightDshWebHost(parsed).learningMode, 'off');
  for (const mode of ['off', 'observe']) {
    const selected = parseDshWebHostArgs(['--home', home, '--workspace', home, '--learning-mode', mode]);
    assert.equal(preflightDshWebHost(selected).learningMode, mode);
  }
  for (const mode of ['apply-scoped', 'OBSERVE', '', null, 1]) {
    assert.throws(() => preflightDshWebHost({...parsed, learning_mode: mode}), /learning-mode-invalid/u);
  }
  assert.throws(() => parseDshWebHostArgs(['--home', home, '--workspace', home,
    '--learning-mode', 'observe', '--learning-mode', 'off']), /arguments-invalid/u);
  const plan = hostPlanFixture(home);
  const withPlan = parseDshWebHostArgs(["--home", home, "--workspace", home, "--plan-selection", plan.path]);
  assert.deepEqual(preflightDshWebHost(withPlan).planSelection, plan.descriptor);
  assert.throws(() => preflightDshWebHost({...withPlan, plan_selection: "relative"}), /host-plan-selection-invalid-or-drifted/);
  assert.throws(() => parseDshWebHostArgs(["--home", home, "--workspace", home,
    "--plan-selection", plan.path, "--plan-selection", plan.path]), /arguments-invalid/);
  assert.deepEqual(parseDshWebHostArgs(["--home", home, "--workspace", home,
    "--resume-session", "session-00000000-0000-0000-0000-000000000001"]).resume_sessions,
  ["session-00000000-0000-0000-0000-000000000001"]);
  assert.throws(() => preflightDshWebHost({...parsed, resume_sessions: ["not-a-session"]}),
    /dsh-web-host.resume-session-invalid/);
  assert.throws(() => preflightDshWebHost({...parsed, workspace: "relative"}),
    /dsh-web-host.workspace-absolute-required/);
  assert.throws(() => preflightDshWebHost({...parsed, observation_socket: join(tmpdir(), "outside.sock")}),
    /dsh-web-host.observation-socket-invalid/);
  assert.throws(() => preflightDshWebHost({...parsed, development_observation_tcp_port: "65536"}),
    /dsh-web-host.observation-tcp-port-invalid/);
  assert.throws(() => preflightDshWebHost({...parsed, observation_socket: join(home, "observe.sock"),
    development_observation_tcp_port: "0"}), /dsh-web-host.observation-tcp-port-invalid/);
  const previousToken = process.env.ARE_ADAPTER_OBSERVATION_TOKEN;
  try {
    process.env.ARE_ADAPTER_OBSERVATION_TOKEN = "dsh-loopback-test-token-".repeat(2);
    const tcp = parseDshWebHostArgs(["--home", home, "--workspace", home,
      "--development-observation-tcp-port", "0"]);
    assert.equal(preflightDshWebHost(tcp).observationTcpPort, 0);
  } finally {
    if (previousToken === undefined) delete process.env.ARE_ADAPTER_OBSERVATION_TOKEN;
    else process.env.ARE_ADAPTER_OBSERVATION_TOKEN = previousToken;
  }
  if (process.platform !== "win32") {
    chmodSync(home, 0o755);
    assert.throws(() => preflightDshWebHost(parsed), /dsh-web-host.home-not-private/);
  }
});

test('Observe launch configuration binds the same canonical workspace and principal as the real Host', context => {
  const home = mkdtempSync(join(tmpdir(), 'are-dsh-observe-identity-'));
  context.after(() => rmSync(home, {recursive: true, force: true}));
  const workspace = join(home, 'workspace'); mkdirSync(workspace);
  const link = join(home, 'workspace-link'); symlinkSync(workspace, link, 'dir');
  const adapter = 'deepseek-harness-web/are-v1', preset_id = 'are-read-only';
  const expected = {enabled: true, product_ref: 'ARE', policy: {mode: 'observe'},
    participant_ref: `dsh-host:${digestValue([adapter,
      digestValue({adapter, workspace, preset_id}), digestValue({workspace, preset_id})])}`};
  assert.deepEqual(buildDshWebHostLearningConfiguration({workspace, mode: 'observe'}), expected);
  assert.deepEqual(buildDshWebHostLearningConfiguration({workspace: link, mode: 'observe'}), expected);
  assert.deepEqual(buildDshWebHostLearningConfiguration({workspace, mode: 'off'}), {enabled: false});
  assert.throws(() => buildDshWebHostLearningConfiguration({workspace, mode: 'apply-scoped'}), /learning-mode-invalid/u);
  assert.throws(() => buildDshWebHostLearningConfiguration({workspace: 'relative', mode: 'observe'}), /workspace-absolute-required/u);
});

for (const selectedLearning of [null, 'observe', 'observe-evolution']) test(`DSH Web Host command starts the restricted authenticated profile and stops cleanly (${selectedLearning ?? 'default-off'})`,
  {skip: process.platform !== "linux" ? "Pinned Host profile is Linux-only" : false,
    timeout: 600_000}, async (context) => {
    const delivery = await packagedDshHostFixture();
    const home = mkdtempSync(join(tmpdir(), "are-dsh-web-cli-live-"));
    const selectedPlan = finishingHostPlanFixture(home);
    assert.equal(selectedPlan.selection.feature_obligations.length, 35);
    assert.equal(selectedPlan.selection.unresolved_decisions.length, 11);
    assert.equal(selectedPlan.selection.source_refs.length, 12);
    const observationSocket = join(home, "are-observation.sock");
    const observationToken = "dsh-web-observation-test-token-".repeat(2);
    const learningMode = selectedLearning === null ? null : 'observe';
    const withEvolution = selectedLearning === 'observe-evolution';
    const evolutionLog = join(home, 'evolution-signals.jsonl');
    const learningArgs = learningMode === null ? [] : ['--learning-mode', learningMode];
    if (withEvolution) learningArgs.push('--evolution-signal-log', evolutionLog);
    const assertLearning = async (agent, endpoint) => {
      const learning = agent.learning_feedback;
      assert.equal(learning.status, learningMode === 'observe' ? 'no-records' : 'disabled');
      assert.equal(learning.mode, learningMode);
      for (const key of ['pending_feedback_count', 'retained_lesson_count', 'disabled_lesson_count',
        'dispatched_application_count', 'evaluated_application_count']) {
        assert.equal(learning[key], learningMode === 'observe' ? 0 : null);
      }
      if (learningMode === 'observe') {
        const {participant_ref} = buildDshWebHostLearningConfiguration({workspace: home, mode: 'observe'});
        assert.equal(learning.binding_ref, digestValue({participant_ref, product_ref: 'ARE', interaction_ref: agent.thread_ref}));
      }
      const objectivePath = join(home, 'are-web-gateway.jsonl.objectives.jsonl');
      const before = readFileSync(objectivePath);
      const fresh = await readAdapterObservation({socket_path: endpoint, token: observationToken});
      assert.equal(fresh.dsh_web_activity.agents[0].learning_feedback.mode, learningMode);
      assert.deepEqual(readFileSync(objectivePath), before, 'Observation must not initialize policy or write a learning event');
    };
    context.after(() => rmSync(home, {recursive: true, force: true}));
    const child = spawnPackagedDshHost(delivery, ["--home", home, "--workspace", home,
      "--plan-selection", selectedPlan.path, "--observation-socket", observationSocket, ...learningArgs],
    {ARE_ADAPTER_OBSERVATION_TOKEN: observationToken});
    let stdout = "";
    let lineBuffer = "";
    let stderr = "";
    let ready = null;
    let stopped = null;
    let sessionId = null;
    let firstObservationEpoch = null;
    let firstThreadRef = null;
    const firstStartup = startupCollector();
    child.stdout.on("data", chunk => {
      stdout = (stdout + chunk).slice(-8192);
      lineBuffer += chunk.toString("utf8");
      let newline;
      while ((newline = lineBuffer.indexOf("\n")) >= 0) {
        const line = lineBuffer.slice(0, newline);
        lineBuffer = lineBuffer.slice(newline + 1);
        try {
          const record = JSON.parse(line);
          if (record.schema_version === "are.dsh-web-host-ready/v1") ready = record;
          if (record.schema_version === "are.dsh-web-host-stopped/v1") stopped = record;
        } catch { /* Native Host output is not a readiness receipt. */ }
      }
    });
    child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-4096); firstStartup.read(chunk); });
    try {
      const deadline = Date.now() + 180_000;
      let launched;
      while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) {
        launched = stdout.match(/dsh web: (http:\/\/[^\s]+)/u)?.[1];
        if (launched && ready) break;
        await new Promise(done => setTimeout(done, 50));
      }
      assert.equal(ready?.ok, true,
        `First Host did not become ready: exit=${child.exitCode} signal=${child.signalCode} stderr=${stderr.replaceAll(/token=[^\s]+/gu, "token=[redacted]")}`);
      assert.equal(ready.graph_state, "qualified");
      assert.equal(ready.evolution_candidates, withEvolution ? 'observe-candidates-only' : 'disabled');
      assert.equal(existsSync(`${evolutionLog}.writer.lock`), withEvolution);
      assert.equal(existsSync(evolutionLog), withEvolution);
      assert.equal(ready.adapter_observation, "private-local-socket");
      const observation = await readAdapterObservation({socket_path: observationSocket,
        token: observationToken});
      firstObservationEpoch = observation.runtime_epoch_id;
      assert.equal(observation.source, "dsh-web-host-process");
      assert.equal(observation.gateway.status, "running");
      assert.equal(observation.backend.status, "running");
      assert.equal(observation.client_link.status, "not-observed");
      assert.equal(observation.selected_path.status, "not-observed");
      assert.deepEqual(observation.dsh_web_activity, {status: "observed",
        active_agent_count: 0, retained_model_entry_count: 0,
        retained_turn_terminal_count: 0, omitted_agent_count: 0, agents: []});
      const cliObservation = JSON.parse(execFileSync(process.execPath,
        [fileURLToPath(new URL("../../../bin/are.mjs", import.meta.url)),
          "adapter-status", "--json", "--socket", observationSocket],
        {encoding: "utf8", env: {...process.env,
          ARE_ADAPTER_OBSERVATION_TOKEN: observationToken}}));
      assert.equal(cliObservation.runtime_epoch_id, observation.runtime_epoch_id);
      assert.equal(cliObservation.selected_backend_adapter_id, "deepseek-harness-web/are-v1");
      assert.ok(launched, "The Host did not publish its loopback Web URL");
      const url = new URL(launched);
      assert.equal(url.hostname, "127.0.0.1");
      const login = await fetch(url, {redirect: "manual"});
      const cookie = login.headers.get("set-cookie")?.split(";", 1)[0];
      assert.ok(cookie, `Web token exchange failed: ${login.status}`);
      const page = await fetch(new URL("/", url), {headers: {cookie}});
      assert.equal(page.status, 200);
      const html = await page.text();
      for (const disabledClientId of ["@deepseek-ai/dsh-cordis-client-runner",
        "@deepseek-ai/dsh-client-ui-cordis"]) {
        assert.equal(html.includes(`"id":"${disabledClientId}"`), false,
          `Restricted Web boot graph advertised disabled ${disabledClientId}`);
        assert.equal(html.includes(`${disabledClientId}/client.js`), false,
          `Restricted Web boot graph loaded disabled ${disabledClientId}`);
      }
      const bundleRoutes = [...html.matchAll(/\/plugins\/\?\?[^"< ]+/gu)]
        .map(match => match[0].replaceAll("&amp;", "&"));
      for (const packageId of ["@deepseek-ai/dsh-api-session-controller",
        "@deepseek-ai/dsh-api-workspace-controller",
        "@cyberalchemy/are-dsh-web-outcomes"]) {
        assert.ok(html.includes(`"id":"${packageId}"`),
          `Web boot graph did not advertise ${packageId}`);
        const bundleRoute = bundleRoutes.find(path => path.includes(`${packageId}/client.js`));
        assert.ok(bundleRoute, `Web did not serve a bundle route for ${packageId}`);
        const bundle = await fetch(new URL(bundleRoute, url), {headers: {cookie}});
        assert.equal(bundle.status, 200);
        assert.ok((await bundle.text()).includes(`id: "${packageId}"`),
          `Web bundle did not register ${packageId}`);
      }
      const rpc = async (method, request, rpcId) => {
        const response = await fetch(new URL(`/api/session/${method}`, url), {
          method: "POST", headers: {"content-type": "application/json", cookie, origin: url.origin},
          body: JSON.stringify({type: "client-request", rpcId, method: `session/${method}`,
            payload: {args: method === "list" ? {_request: request} : {request}}}),
        });
        assert.equal(response.status, 200);
        return response.json();
      };
      const empty = await rpc("list", {}, "are-cli-list-empty");
      assert.deepEqual(empty.result?.value?.items, []);
      assert.match(ready.workspace_id, /^[0-9a-f-]+$/u);
      const created = await rpc("create", {workspaceId: ready.workspace_id}, "are-cli-create");
      assert.equal(created.result?.ok, true, JSON.stringify(created.result));
      sessionId = created.result.value.sessionId;
      const listed = await rpc("list", {}, "are-cli-list-created");
      assert.deepEqual(listed.result?.value?.items.map(item => item.sessionId), [sessionId]);
      const afterCreate = await readAdapterObservation({socket_path: observationSocket,
        token: observationToken});
      assert.equal(afterCreate.dsh_web_activity.status, "observed");
      assert.equal(afterCreate.dsh_web_activity.active_agent_count, 1);
      assert.equal(afterCreate.dsh_web_activity.retained_model_entry_count, 0);
      assert.equal(afterCreate.dsh_web_activity.retained_turn_terminal_count, 0);
      assert.equal(afterCreate.dsh_web_activity.omitted_agent_count, 0);
      assert.equal(afterCreate.dsh_web_activity.agents.length, 1);
      assert.match(afterCreate.dsh_web_activity.agents[0].thread_ref,
        /^backend-thread:[0-9a-f]{64}$/u);
      firstThreadRef = afterCreate.dsh_web_activity.agents[0].thread_ref;
      assert.equal(afterCreate.dsh_web_activity.agents[0].last_turn_evidence,
        "no-retained-turn-event");
      assert.equal(afterCreate.dsh_web_activity.agents[0].native_turn_state, "not-started");
      await assertLearning(afterCreate.dsh_web_activity.agents[0], observationSocket);
    } finally {
      await stopPackagedDshHost(child);
    }
    assert.equal(child.exitCode, 0, stderr.replaceAll(/token=[^\s]+/gu, "token=[redacted]"));
    assert.deepEqual(stopped?.released_session_ids, [sessionId]);
    assert.equal(stopped?.ok, true);
    assert.equal(stopped?.release_index_checkpointed, true);
    assert.equal(JSON.parse(readFileSync(join(home, 'are-web-released-sessions.json'))).manifest_id,
      delivery.manifest.manifest_id);
    assert.equal(existsSync(observationSocket), false);
    assert.equal(existsSync(`${evolutionLog}.writer.lock`), false);
    const inboxBeforeRestart = withEvolution ? readFileSync(evolutionLog) : null;
    assertStartupTrace(firstStartup.records);
    const second = spawnPackagedDshHost(delivery, ["--home", home, "--workspace", home,
      "--plan-selection", selectedPlan.path, "--development-observation-tcp-port", "0", ...learningArgs],
    {ARE_ADAPTER_OBSERVATION_TOKEN: observationToken});
    let secondStdout = "";
    let secondStderr = "";
    let secondLineBuffer = "";
    let secondReady = null;
    let secondStopped = null;
    const secondStartup = startupCollector();
    second.stdout.on("data", chunk => {
      secondStdout = (secondStdout + chunk).slice(-8192);
      secondLineBuffer += chunk.toString("utf8");
      let newline;
      while ((newline = secondLineBuffer.indexOf("\n")) >= 0) {
        const line = secondLineBuffer.slice(0, newline);
        secondLineBuffer = secondLineBuffer.slice(newline + 1);
        try {
          const record = JSON.parse(line);
          if (record.schema_version === "are.dsh-web-host-ready/v1") secondReady = record;
          if (record.schema_version === "are.dsh-web-host-stopped/v1") secondStopped = record;
        } catch { /* Native Host output is not a readiness receipt. */ }
      }
    });
    second.stderr.on("data", chunk => { secondStderr = (secondStderr + chunk).slice(-4096); secondStartup.read(chunk); });
    try {
      const deadline = Date.now() + 180_000;
      let launched;
      while (Date.now() < deadline && second.exitCode === null && second.signalCode === null) {
        launched = secondStdout.match(/dsh web: (http:\/\/[^\s]+)/u)?.[1];
        if (launched && secondReady) break;
        await new Promise(done => setTimeout(done, 50));
      }
      assert.equal(secondReady?.ok, true,
        `Resumed Host did not become ready: exit=${second.exitCode} signal=${second.signalCode} stderr=${secondStderr.replaceAll(/token=[^\s]+/gu, "token=[redacted]")}`);
      assert.deepEqual(secondReady.resumed_session_ids, [sessionId]);
      assert.equal(secondReady.resume_source, "release-index");
      assert.equal(secondReady.evolution_candidates, withEvolution ? 'observe-candidates-only' : 'disabled');
      if (withEvolution) assert.deepEqual(readFileSync(evolutionLog), inboxBeforeRestart);
      else assert.equal(existsSync(evolutionLog), false);
      assert.equal(secondReady.adapter_observation, "loopback-tcp-development");
      assert.match(secondReady.observation_endpoint, /^tcp:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/u);
      const resumedObservation = await readAdapterObservation({
        socket_path: secondReady.observation_endpoint, token: observationToken});
      assert.equal(resumedObservation.source, "dsh-web-host-process");
      assert.notEqual(resumedObservation.runtime_epoch_id, firstObservationEpoch);
      assert.equal(resumedObservation.dsh_web_activity.active_agent_count, 1);
      assert.equal(resumedObservation.dsh_web_activity.agents[0].thread_ref, firstThreadRef);
      assert.equal(resumedObservation.dsh_web_activity.agents[0].native_turn_state, "not-started");
      await assertLearning(resumedObservation.dsh_web_activity.agents[0], secondReady.observation_endpoint);
      if (process.env.ARE_TEST_WINDOWS_DSH_OBSERVATION === "1") {
        assert.ok(process.env.WSL_DISTRO_NAME,
          "Native Windows observation check requires WSL with a reachable node.exe.");
        const areCli = fileURLToPath(new URL("../../../bin/are.mjs", import.meta.url));
        const windowsCli = execFileSync("wslpath", ["-w", areCli], {encoding: "utf8"}).trim();
        const windowsObservation = JSON.parse(execFileSync("node.exe", [windowsCli,
          "adapter-status", "--json", "--socket", secondReady.observation_endpoint], {
          encoding: "utf8", timeout: 30_000,
          env: {...process.env, ARE_ADAPTER_OBSERVATION_TOKEN: observationToken,
            WSLENV: [process.env.WSLENV, "ARE_ADAPTER_OBSERVATION_TOKEN/w"]
              .filter(Boolean).join(":")},
        }));
        assert.equal(windowsObservation.source, "dsh-web-host-process");
        assert.equal(windowsObservation.runtime_epoch_id, resumedObservation.runtime_epoch_id);
        assert.equal(windowsObservation.selected_backend_adapter_id, "deepseek-harness-web/are-v1");
        assert.equal(windowsObservation.dsh_web_activity.active_agent_count, 1);
        assert.equal(windowsObservation.dsh_web_activity.agents.length, 1);
        assert.equal(windowsObservation.dsh_web_activity.agents[0].native_turn_state,
          "not-started");
        assert.equal(windowsObservation.client_link.status, "not-observed");
        assert.equal(windowsObservation.selected_path.status, "not-observed");
        assert.equal(windowsObservation.host_task_control.status, "unverified");
      }
      if (process.env.ARE_TEST_WINDOWS_DSH_UI_EXE) {
        assert.ok(process.env.WSL_DISTRO_NAME,
          "Native Windows Companion check requires WSL with a reachable node.exe.");
        const uiScript = windowsUiProbe;
        const windowsUiScript = execFileSync("wslpath", ["-w", uiScript], {encoding: "utf8"}).trim();
        const windowsExe = execFileSync("wslpath", ["-w", process.env.ARE_TEST_WINDOWS_DSH_UI_EXE],
          {encoding: "utf8"}).trim();
        const windowsUi = JSON.parse(execFileSync("node.exe", [windowsUiScript, windowsExe,
          "--adapter-external-socket", secondReady.observation_endpoint,
          "--adapter-external-dsh", "--timeout-ms", "30000"], {
          encoding: "utf8", timeout: 180_000,
          env: {...process.env, ARE_ADAPTER_OBSERVATION_TOKEN: observationToken,
            WSLENV: [process.env.WSLENV, "ARE_ADAPTER_OBSERVATION_TOKEN/w"]
              .filter(Boolean).join(":")},
        }));
        assert.equal(windowsUi.ok, true);
        assert.ok(windowsUi.checks.includes("dsh-host-agent-activity-visible-without-browser-control-claim"));
        assert.ok(windowsUi.checks.includes("dsh-agent-thread-state-visible-with-explicit-claim-limit"));
      }
      if (process.env.ARE_TEST_LINUX_DSH_UI_ROOT) {
        assert.ok(process.env.DISPLAY && process.env.WEBKIT_INSPECTOR_HTTP_SERVER
          && process.env.ARE_LINUX_UI_INSPECTOR_SERVER,
        "Native Linux DSH UI check requires an isolated display and test-only WebKit inspector.");
        const uiRoot = process.env.ARE_TEST_LINUX_DSH_UI_ROOT;
        const companionExe = join(uiRoot, "bin/are-companion");
        const bundledNode = join(uiRoot, "node/bin/node");
        const bundledEntry = join(uiRoot,
          "are/cyberAlchemy-v2/implementation/agent-reasoning-engine/bin/are.mjs");
        for (const path of [companionExe, bundledNode, bundledEntry]) {
          assert.ok(existsSync(path), `Missing extracted Linux Companion resource: ${path}`);
        }
        const inspector = linuxUiProbe;
        const uiHome = mkdtempSync(join(tmpdir(), "are-dsh-web-linux-ui-"));
        const runtime = join(uiHome, "runtime");
        mkdirSync(runtime, {mode: 0o700});
        context.after(() => rmSync(uiHome, {recursive: true, force: true}));
        const companion = spawn(companionExe, ["--dashboard-only"], {
          env: {...process.env, HOME: uiHome, XDG_RUNTIME_DIR: runtime,
            GDK_BACKEND: "x11", WEBKIT_DISABLE_COMPOSITING_MODE: "1",
            ARE_COMPANION_NODE: bundledNode, ARE_COMPANION_ENTRY: bundledEntry,
            ARE_COMPANION_OBSERVATION_SOCKET: secondReady.observation_endpoint,
            ARE_ADAPTER_OBSERVATION_TOKEN: observationToken},
          stdio: ["ignore", "ignore", "pipe"],
        });
        let companionStderr = "";
        companion.stderr.on("data", chunk => {
          companionStderr = (companionStderr + chunk).slice(-2048);
        });
        try {
          const linuxUi = JSON.parse(execFileSync(bundledNode, [inspector,
            "--verify-dsh-agent-state"], {encoding: "utf8", timeout: 45_000,
            env: {...process.env, ARE_LINUX_UI_INSPECTOR_SERVER:
              process.env.ARE_LINUX_UI_INSPECTOR_SERVER}}));
          assert.equal(linuxUi.active_host_agents, 1);
          assert.equal(linuxUi.observation_time_visible, true);
          assert.equal(linuxUi.browser_task_control_claimed, false);
        } catch (error) {
          throw new Error(`Native Linux DSH UI failed: ${error.message}; Companion: ${companionStderr}`);
        } finally {
          if (companion.exitCode === null && companion.signalCode === null) {
            const closed = once(companion, "close");
            companion.kill("SIGTERM");
            await Promise.race([closed, new Promise(done => setTimeout(done, 3000))]);
            if (companion.exitCode === null && companion.signalCode === null) {
              companion.kill("SIGKILL");
              await closed;
            }
          }
        }
      }
      const url = new URL(launched);
      const login = await fetch(url, {redirect: "manual"});
      const cookie = login.headers.get("set-cookie")?.split(";", 1)[0];
      assert.ok(cookie, `Resumed Web token exchange failed: ${login.status}`);
      const response = await fetch(new URL("/api/session/list", url), {
        method: "POST", headers: {"content-type": "application/json", cookie, origin: url.origin},
        body: JSON.stringify({type: "client-request", rpcId: "are-cli-resumed-list",
          method: "session/list", payload: {args: {_request: {}}}}),
      });
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.deepEqual(result.result?.value?.items.map(item => item.sessionId), [sessionId]);
    } finally {
      await stopPackagedDshHost(second);
    }
    assert.equal(second.exitCode, 0,
      secondStderr.replaceAll(/token=[^\s]+/gu, "token=[redacted]"));
    assert.deepEqual(secondStopped?.released_session_ids, [sessionId]);
    assert.equal(secondStopped?.release_index_checkpointed, true);
    assertStartupTrace(secondStartup.records);
    assert.equal(existsSync(`${evolutionLog}.writer.lock`), false);
    if (withEvolution) assert.deepEqual(readFileSync(evolutionLog), inboxBeforeRestart,
      'Opt-in empty startup/restart must not invent a candidate or run a cycle');
    console.log(JSON.stringify({schema_version: 'are.packaged-host-clean-resume-test/v1',
      manifest_id: delivery.manifest.manifest_id, learning: selectedLearning ?? 'default-off',
      finishing_obligations: 35, finishing_decisions: 11, frozen_sources: 12,
      resumed_native_sessions: 1, fresh_observation_epoch: true,
      model_prompts: 0, live_activation: false, authority_effect: 'none'}));
  });
