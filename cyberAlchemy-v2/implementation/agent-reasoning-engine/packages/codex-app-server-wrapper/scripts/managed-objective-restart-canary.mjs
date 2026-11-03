#!/usr/bin/env node
// Disposable two-turn proof through the managed gateway and hosted client.
// The private fixed-response provider is the only configured model endpoint.
import assert from "node:assert/strict";
import {spawn, spawnSync} from "node:child_process";
import {createHash, randomUUID, randomBytes} from "node:crypto";
import {existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {createServer} from "node:http";
import {createServer as createNetServer} from 'node:net';
import {tmpdir} from "node:os";
import {dirname, isAbsolute, join, resolve} from "node:path";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";
import {digestValue} from "../src/canonical.mjs";
import {parseManagedRestartOptions, validCompanionThreadProbeAck} from './managed-restart-options.mjs';
import {readGatewayThreadObservation} from '../src/thread-observation-client.mjs';
import {loadManagedPlanSelection} from '../src/managed-plan-context.mjs';
import {expandPlanRequirementFragment, restoreNativeContextMessage,
  NATIVE_CONTEXT_CHUNK_SCHEMA, NATIVE_CONTEXT_CHUNK_PREFIX} from "../src/plan-requirement-projection.mjs";

const packageRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const repositoryRoot = resolve(packageRoot, "../../../../../");
const checkoutRoot = resolve(repositoryRoot, "cyberAlchemy-v2");
const binary = process.argv[2];
const flags = process.argv.slice(3);
let options;
try { options = parseManagedRestartOptions(flags); }
catch (error) {
  process.stderr.write(`${JSON.stringify({schema_version: 'are.managed-objective-restart-canary/v1',
    ok: false, reason: error.message, local_model_calls: 0, external_model_calls: 0, authority_effect: 'none'})}\n`);
  process.exit(2);
}
if (options.companionThreadsObservation && typeof process.send !== 'function') {
  process.stderr.write(`${JSON.stringify({ok: false, reason: 'managed-restart.companion-probe-ipc-required',
    local_model_calls: 0, external_model_calls: 0, authority_effect: 'none'})}\n`);
  process.exit(2);
}
const {requirementTracking, finishingPlanRequested, candidateCodex0162,
  compactionRequested, compactionBeforeRestart, compactionAfterRestart, pendingSteerRecovery,
  steeringBeforeRestart, guardedWindowsSteering, lostSteerHttpResponse, lostSteerRpcResponse,
  abruptHostedClientLoss, abruptStackLoss, abruptTerminalClientLoss, abruptActiveClientLoss,
  companionThreadsObservation} = options;
const finishingPlanPath = resolve(packageRoot, '../dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json');
let selectedFinishingPlan = null;
let seededRequirements = ['Include sources'];
const providerBodies = [];
const scratch = mkdtempSync(join(tmpdir(), "are-managed-objective-restart-"));
let stateDir = join(scratch, "state");
// Only this existing companion-only development mode uses source copies.
// Frozen repository files and installed profiles are never drifted by the test.
let managedWorkspace = checkoutRoot;
let selectedPlanPath = finishingPlanPath;
const codexHome = guardedWindowsSteering ? join(stateDir, "codex-home") : join(scratch, "codex-home");
const profilePath = join(scratch, "objective-profile.json");
let provider;
let managed;
let ready;
let providerCalls = 0;
let providerError = null;
let diagnostics = "";
let releaseFirstProvider = null;
let modelBaseUrl = null;
let preRpcCrashTriggered = false;
let activeLossRuntime = null;
let observationPort = null;
const observationToken = companionThreadsObservation ? randomBytes(32).toString('hex') : null;
const companionStages = [];
let retainedPlanSourceProbe = null;

async function reserveObservationPort() {
  const server = createNetServer();
  await new Promise((done, fail) => {server.once('error', fail); server.listen(0, '127.0.0.1', done);});
  const port = server.address().port;
  await new Promise(done => server.close(done));
  return port; // A competing bind must fail at gateway startup, never fall back.
}

async function observeCompanionStage(stage, threadId, suspendedCount) {
  if (!companionThreadsObservation) return;
  const observation = await readGatewayThreadObservation({socket_path: ready.observation_endpoint, token: observationToken});
  assert.equal(observation.threads.length, 1);
  const row = observation.threads[0];
  assert.equal(row.thread_ref, `backend-thread:${digestValue(threadId)}`);
  assert.equal(row.objective_continuity.status, 'observed');
  assert.equal(row.objective_continuity.active_count, 1);
  assert.equal(row.objective_continuity.suspended_count, suspendedCount);
  assert.equal(row.plan_obligation_count, 35);
  assert.equal(row.plan_open_decision_count, 11);
  assert.equal(row.plan_completed_count, 0);
  assert.equal(row.plan_sources.source_count, 12);
  assert.equal(row.plan_sources.status, stage === 'retained-source-drift' ? 'unverified-at-read' : 'verified-at-read');
  if (stage.startsWith('retained-')) {
    assert.equal(row.phase, 'retained-state');
    for (const key of ['reasoning_epoch_digest', 'checkpoint_digest', 'latest_frontier_digest',
      'latest_frontier_event_sequence', 'last_completion_status', 'recovery_turn_ref']) assert.equal(row[key] ?? null, null);
    assert.equal(observation.ongoing_thread_count, 0);
  }
  const observationDigest = digestValue(observation);
  await new Promise((done, fail) => {
    const finish = error => {clearTimeout(timer); process.off('message', onMessage); process.off('disconnect', onDisconnect);
      error ? fail(error) : done();};
    const onMessage = value => {
      if (!validCompanionThreadProbeAck(value, stage, observationDigest)) {
        return finish(new Error('companion.thread-probe-ack-invalid'));
      }
      finish(value.ok ? null : new Error('companion.thread-probe-refused'));
    };
    const onDisconnect = () => finish(new Error('companion.thread-probe-parent-disconnected'));
    const timer = setTimeout(() => finish(new Error('companion.thread-probe-timeout')), 30000);
    process.on('message', onMessage); process.once('disconnect', onDisconnect);
    process.send({schema_version: 'are.managed-thread-probe-observation/v1', stage,
      observation_digest: observationDigest, observation}, error => {if (error) finish(error);});
  });
  companionStages.push(stage);
  return observation;
}

function responseEvents(index) {
  const id = `resp_are_objective_${index}`;
  const text = `ARE_OBJECTIVE_${index}_OK`;
  const item = {id: `msg_${index}`, type: "message", status: "completed", role: "assistant",
    content: [{type: "output_text", text, annotations: []}]};
  return [
    {type: "response.created", response: {id, object: "response", status: "in_progress", output: []}},
    {type: "response.output_item.added", output_index: 0, item: {...item, status: "in_progress"}},
    {type: "response.content_part.added", item_id: item.id, output_index: 0, content_index: 0,
      part: {type: "output_text", text: "", annotations: []}},
    {type: "response.output_text.delta", item_id: item.id, output_index: 0, content_index: 0, delta: text},
    {type: "response.output_item.done", output_index: 0, item},
    {type: "response.completed", response: {id, object: "response", status: "completed", output: [item],
      usage: {input_tokens: 20, output_tokens: 8, total_tokens: 28,
        input_tokens_details: {cached_tokens: 0}}}},
  ].map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");
}

async function startProvider() {
  provider = createServer(async (request, response) => {
    try {
      assert.equal(request.method, "POST");
      assert.ok(request.url.endsWith("/responses"));
      let bytes = 0;
      const chunks = [];
      for await (const chunk of request) {
        bytes += chunk.length;
        assert.ok(bytes <= 2 * 1024 * 1024);
        chunks.push(chunk);
      }
      providerBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      providerCalls += 1;
      assert.ok(providerCalls <= (companionThreadsObservation ? 3 : steeringBeforeRestart ? 4 : compactionRequested ? 3 : 2),
        "duplicate or unexpected model dispatch");
      if ((steeringBeforeRestart || abruptActiveClientLoss || companionThreadsObservation) && providerCalls === 1) {
        await new Promise(done => { releaseFirstProvider = done; });
      }
      response.writeHead(200, {"content-type": "text/event-stream"});
      response.end(responseEvents(providerCalls));
    } catch (error) {
      providerError = error.message;
      response.writeHead(500);
      response.end("private fixture rejected request");
    }
  });
  await new Promise(done => provider.listen(0, "127.0.0.1", done));
  const endpoint = `http://127.0.0.1:${provider.address().port}/v1`;
  modelBaseUrl = endpoint;
  writeFileSync(join(codexHome, "config.toml"), `model_provider = "are_fixture"\nmodel = "are-fixture"\nweb_search = "disabled"\n[features]\nshell_tool = false\nunified_exec = false\napps = false\nmulti_agent = false\ngoals = false\nremote_plugin = false\nplugins = false\n[model_providers.are_fixture]\nname = "ARE objective restart fixture"\nbase_url = ${JSON.stringify(endpoint)}\nwire_api = "responses"\nrequires_openai_auth = false\nrequest_max_retries = 0\nstream_max_retries = 0\n${guardedWindowsSteering ? `[projects.${JSON.stringify(checkoutRoot)}]\ntrust_level = "trusted"\n` : ""}`, {mode: 0o600});
}

async function boot() {
  if (companionThreadsObservation && observationPort === null) observationPort = await reserveObservationPort();
  managed = spawn(process.execPath, [join(packageRoot, "bin/are-managed-session.mjs"),
    "--repository-root", repositoryRoot, "--cwd", managedWorkspace,
    "--codex-command", binary, "--state-dir", stateDir,
    "--config", profilePath, "--port", "0", "--require-objective-continuity",
    ...(companionThreadsObservation ? ['--development-observation-tcp-port', String(observationPort)] : []),
    ...(finishingPlanRequested ? ['--plan-selection', selectedPlanPath] : []),
    ...(guardedWindowsSteering ? ["--require-restricted-host-profile", "--codex-home", codexHome,
      "--model-wire-upstream", `${modelBaseUrl}/responses`, "--model-wire-provider-id", "are_fixture",
      "--windows-guarded-text-turns"] : [])],
  {env: {...process.env, CODEX_HOME: codexHome,
    ...(companionThreadsObservation ? {ARE_ADAPTER_OBSERVATION_TOKEN: observationToken} : {}),
    ...(abruptHostedClientLoss || abruptStackLoss || abruptTerminalClientLoss || abruptActiveClientLoss
      ? {ARE_INTEGRATION_TEST_MODE: "1"} : {}),
    ...(lostSteerRpcResponse && !preRpcCrashTriggered
      ? {ARE_INTEGRATION_TEST_DROP_STEER_RPC_RESPONSE: "1"} : {})},
  stdio: ["ignore", "pipe", "pipe", "ipc"]});
  diagnostics = "";
  managed.stderr.on("data", chunk => { diagnostics = `${diagnostics}${chunk}`.slice(-4000); });
  ready = await new Promise((done, fail) => {
    const lines = createInterface({input: managed.stdout, crlfDelay: Infinity});
    const timer = setTimeout(() => fail(new Error(`managed readiness timeout: ${diagnostics}`)), 30000);
    lines.on("line", line => {
      let value;
      try { value = JSON.parse(line); } catch { return; }
      if (value.schema_version !== "are.managed-session-ready/v1") return;
      clearTimeout(timer);
      lines.close();
      done(value);
    });
    managed.once("exit", (code, signal) => {
      clearTimeout(timer);
      fail(new Error(`managed session exited ${signal ?? code}: ${diagnostics}`));
    });
  });
  assert.equal(ready.objective_continuity_status, "configured");
  assert.equal(ready.objective_requirement_tracking, requirementTracking);
  if (finishingPlanRequested) {
    assert.equal(ready.plan_context.status, 'configured');
    assert.equal(ready.plan_context.obligation_count, 35);
    assert.equal(ready.plan_context.decision_count, 11);
    assert.equal(ready.plan_context.source_count, 12);
  }
  assert.equal(ready.current_desktop_task_control, false);
  const hostedState = await api("GET", "api/state");
  assert.deepEqual(hostedState.requirement_tracking, {
    status: requirementTracking ? "enabled" : "disabled",
    source: "managed-gateway-startup",
  });
  if (guardedWindowsSteering) {
    assert.equal(ready.managed_gateway_turn_ingress_blocked_reason, null);
    assert.equal(ready.model_entry_boundary, "guarded-text-only-candidate");
    assert.equal(hostedState.turn_execution?.enabled, true);
  }
}

async function stop() {
  if (!managed || managed.exitCode !== null || managed.signalCode !== null) return;
  const exited = new Promise(done => managed.once("exit", done));
  if (managed.connected) managed.send({schema_version: "are.managed-session-stop/v1"});
  else managed.kill("SIGTERM");
  let timer;
  try {
    await Promise.race([exited, new Promise((_, fail) => {
      timer = setTimeout(() => fail(new Error("managed stop timeout")), 20000);
    })]);
  } finally { clearTimeout(timer); }
  managed = null;
}

async function killOnlyHostedClientAndWaitForManager() {
  const pid = ready?.integration_test_hosted_client_pid;
  assert.ok(Number.isSafeInteger(pid) && pid > 0 && pid !== managed?.pid,
    "managed integration-test hosted-client PID is required");
  assert.equal(managed.exitCode, null, "managed session exited before hosted-client crash");
  process.kill(pid, 0);
  const exited = new Promise(done => managed.once("exit", (code, signal) => done({code, signal})));
  process.kill(pid, "SIGKILL");
  let timer;
  try {
    const result = await Promise.race([exited, new Promise((_, fail) => {
      timer = setTimeout(() => fail(new Error("managed hosted-client crash cleanup timeout")), 30000);
    })]);
    assert.notEqual(result.code, 0, "abrupt hosted-client loss must not look like clean manager stop");
  } finally { clearTimeout(timer); }
  managed = null;
}

async function killWholeManagedStack() {
  assert.equal(process.platform, "win32", "abrupt managed-stack loss is a native Windows fixture");
  const managerPid = managed?.pid;
  const clientPid = ready?.integration_test_hosted_client_pid;
  assert.ok(Number.isSafeInteger(managerPid) && managerPid > 0 && managerPid !== process.pid);
  assert.ok(Number.isSafeInteger(clientPid) && clientPid > 0 && clientPid !== managerPid,
    "managed integration-test hosted-client PID is required");
  assert.equal(managed.exitCode, null, "managed session exited before abrupt stack loss");
  const exited = new Promise(done => managed.once("exit", (code, signal) => done({code, signal})));
  const killed = spawnSync("taskkill", ["/PID", String(managerPid), "/T", "/F"],
    {encoding: "utf8", windowsHide: true, timeout: 20_000});
  assert.equal(killed.status, 0,
    `disposable managed process-tree kill failed: ${killed.stderr || killed.error?.message || killed.stdout}`);
  let timer;
  try {
    const result = await Promise.race([exited, new Promise((_, fail) => {
      timer = setTimeout(() => fail(new Error("abrupt managed-stack exit timeout")), 15_000);
    })]);
    assert.notEqual(result.code, 0, "abrupt stack loss must not look like clean manager stop");
  } finally { clearTimeout(timer); }
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try { process.kill(clientPid, 0); }
    catch (error) {
      if (error.code === "ESRCH") { managed = null; return; }
      throw error;
    }
    await new Promise(done => setTimeout(done, 100));
  }
  throw new Error("hosted client survived disposable managed process-tree kill");
}

async function api(method, path, body) {
  const url = new URL(path, ready.launch_url);
  const token = new URLSearchParams(new URL(ready.launch_url).hash.slice(1)).get("token");
  assert.match(token ?? "", /^[A-Za-z0-9_-]{32,128}$/);
  const response = await fetch(url, {method, headers: {authorization: `Bearer ${token}`,
    ...(body ? {"content-type": "application/json"} : {})}, ...(body ? {body: JSON.stringify(body)} : {})});
  const result = await response.json();
  assert.equal(result.ok, true, `${method} ${path}: ${response.status} ${JSON.stringify(result)}`);
  return result.value;
}

async function steerThroughLostHttpResponse(body) {
  const url = new URL("api/turns/steer", ready.launch_url);
  const token = new URLSearchParams(new URL(ready.launch_url).hash.slice(1)).get("token");
  let forwarded = null;
  let proxyError = null;
  const proxy = createServer(async (request, response) => {
    try {
      assert.equal(request.method, "POST");
      for await (const _chunk of request) { /* Consume the disposable caller body. */ }
      const upstream = await fetch(url, {method: "POST", headers: {authorization: `Bearer ${token}`,
        "content-type": "application/json"}, body: JSON.stringify(body)});
      forwarded = {status: upstream.status, result: await upstream.json()};
      // The host and gateway have completed, but the initiating HTTP client
      // receives no response. This proxy is test-only and never retries.
      response.destroy();
    } catch (error) { proxyError = error; response.destroy(); }
  });
  await new Promise(done => proxy.listen(0, "127.0.0.1", done));
  try {
    await assert.rejects(() => fetch(`http://127.0.0.1:${proxy.address().port}/lost-steer`,
      {method: "POST", body: "disposable lost-response probe"}));
    if (proxyError) throw proxyError;
    assert.equal(forwarded?.status, 202, `hosted steer did not finish before HTTP loss: ${JSON.stringify(forwarded)}`);
    assert.equal(forwarded.result?.value?.turnId, body.expectedTurnId);
  } finally { await new Promise(done => proxy.close(done)); }
}

async function waitForHeldSteerRpcResponse() {
  const path = join(stateDir, "held-steer-rpc-response.json");
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (existsSync(path)) {
      assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), {
        schema_version: "are.test-held-steer-rpc-response/v1", held: true, authority_effect: "none"});
      return;
    }
    await new Promise(done => setTimeout(done, 100));
  }
  throw new Error("gateway steer RPC response was not held before the hosted client observed it");
}

async function postTurn(body) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try { return await api("POST", "api/turns", body); }
    catch (error) {
      if (!/windows-client\.history-unavailable/.test(error.message) || attempt === 19) throw error;
      await new Promise(done => setTimeout(done, 500));
    }
  }
  throw new Error("hosted turn was not attempted");
}

async function waitForTurn(threadId, turnId) {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    try {
      const runtime = await api("GET", `api/threads/${encodeURIComponent(threadId)}/runtime`);
      if (runtime.disposition === "idle" && runtime.turn_status === "completed"
        && runtime.turn_ref === digestValue(turnId)) return;
      const history = await api("GET", `api/threads/${encodeURIComponent(threadId)}/history`);
      if (runtime.disposition === "idle" && history.messages?.some(message => message.turn_id === turnId && message.role === "agent")) return;
    } catch (error) {
      if (!/windows-client\.history-unavailable|rollout at .* is empty/.test(error.message)) throw error;
    }
    await new Promise(done => setTimeout(done, 500));
  }
  throw new Error(`host turn ${turnId} did not complete`);
}

async function waitForFirstProvider() {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (providerCalls === 1 && releaseFirstProvider) return;
    await new Promise(done => setTimeout(done, 100));
  }
  throw new Error("first private provider request did not reach the steering window");
}

function reasoningRecords() {
  const directory = join(stateDir, "reasoning-state");
  const files = readdirSync(directory).filter(name => name.endsWith(".jsonl"));
  assert.equal(files.length, 1, "one gateway-owned reasoning ledger expected");
  return readFileSync(join(directory, files[0]), "utf8").trim().split("\n")
    .map(line => JSON.parse(line));
}
function reasoningEvents() {return reasoningRecords().filter(record => record.record_kind === "reasoning-state-event")
  .map(record => record.value);}
function objectiveEvents() {return reasoningEvents().filter(event => event.event_kind === 'objective-transition-resolved');}

async function waitForCompaction(threadId) {
  const path = join(stateDir, "sessions.jsonl");
  const threadRef = `backend-thread:${digestValue(threadId)}`;
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const raw = readFileSync(path, "utf8");
    const lines = raw.split("\n");
    if (!raw.endsWith("\n")) lines.pop();
    const events = lines.filter(Boolean).map(line => JSON.parse(line));
    const observations = events.filter(event => event.event_kind === "host-observation")
      .map(event => event.content?.observation).filter(observation => observation?.thread_ref === threadRef);
    const accepted = observations.filter(observation => observation.kind === "compaction-turn-accepted");
    const completed = observations.find(observation => observation.kind === "compaction-item-completed"
      && accepted.some(entry => entry.turn_ref === observation.turn_ref));
    if (completed) return completed.turn_ref;
    await new Promise(done => setTimeout(done, 250));
  }
  throw new Error("owned compaction did not reach a durable completed item");
}

async function waitForSteerAcceptance(threadId, turnId) {
  const path = join(stateDir, "sessions.jsonl");
  const threadRef = `backend-thread:${digestValue(threadId)}`;
  const turnRef = digestValue(turnId);
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const raw = readFileSync(path, "utf8");
    const lines = raw.split("\n");
    if (!raw.endsWith("\n")) lines.pop();
    const accepted = lines.filter(Boolean).map(line => JSON.parse(line)).filter(event =>
      event.event_kind === "host-observation" && event.content?.observation?.kind === "steer-accepted"
      && event.content.observation.thread_ref === threadRef
      && event.content.observation.turn_ref === turnRef);
    if (accepted.length > 0) return accepted.length;
    await new Promise(done => setTimeout(done, 100));
  }
  throw new Error("hosted steering did not reach a durable exact-turn acceptance observation");
}

try {
  assert.ok(isAbsolute(binary) && existsSync(binary), "an installed Codex binary is required");
  if (finishingPlanRequested) {
    selectedFinishingPlan = JSON.parse(readFileSync(finishingPlanPath, 'utf8'));
    assert.equal(selectedFinishingPlan.feature_obligations.length, 35);
    seededRequirements = selectedFinishingPlan.feature_obligations.map(row => row.summary).sort();
    if (companionThreadsObservation) {
      const selection = loadManagedPlanSelection({workspace: checkoutRoot, selection_path: finishingPlanPath});
      // The managed client's existing repository containment rule still applies.
      // Product closure already explicitly excludes disposable /.tmp- entries.
      managedWorkspace = mkdtempSync(join(checkoutRoot, '.tmp-are-managed-plan-'));
      selectedPlanPath = join(managedWorkspace, 'selection.json');
      for (const source of selection.template.source_refs) {
        const bytes = readFileSync(resolve(checkoutRoot, source.source_ref));
        assert.equal(createHash('sha256').update(bytes).digest('hex'), source.source_digest);
        const target = resolve(managedWorkspace, source.source_ref);
        mkdirSync(dirname(target), {recursive: true, mode: 0o700});
        writeFileSync(target, bytes, {mode: 0o600});
      }
      const bytes = readFileSync(finishingPlanPath);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), selection.descriptor.selection_digest);
      writeFileSync(selectedPlanPath, bytes, {mode: 0o600});
      loadManagedPlanSelection({workspace: managedWorkspace, selection_path: selectedPlanPath,
        selection_digest: selection.descriptor.selection_digest});
    }
  }
  mkdirSync(stateDir, {mode: 0o700});
  mkdirSync(codexHome, {mode: 0o700});
  const profile = JSON.parse(readFileSync(join(packageRoot, candidateCodex0162
    ? "profiles/repository-codex-0162.candidate.json" : "profiles/repository-v1.json"), "utf8"));
  profile.objective_resolution = {enabled: true, requirement_tracking: requirementTracking};
  writeFileSync(profilePath, `${JSON.stringify(profile)}\n`, {mode: 0o600});
  await startProvider();
  await boot();
  const thread = await api("POST", "api/threads", {cwd: managedWorkspace, requestKey: `thread:${randomUUID()}`});
  const threadId = thread.thread.id;
  const firstKey = `turn:${randomUUID()}`;
  const firstText = finishingPlanRequested ? "Research ARE finishing obligations. Do not use tools."
    : "Research context management approaches. Do not use tools.";
  let steerStatusInput = null;
  let steerBody = null;
  let lostRpcHttpResult = null;
  if (requirementTracking) {
    const missingKey = `turn:${randomUUID()}`;
    let missingBlocked = false;
    for (let attempt = 0; attempt < 20 && !missingBlocked; attempt += 1) {
      try { await api("POST", "api/turns", {threadId, requestKey: missingKey, text: firstText}); }
      catch (error) {
        if (/requirements\.explicit-seed-required/.test(error.message)) missingBlocked = true;
        else if (!/windows-client\.history-unavailable/.test(error.message)) throw error;
      }
      if (!missingBlocked) await new Promise(done => setTimeout(done, 500));
    }
    assert.equal(missingBlocked, true, "missing explicit requirement seed must block before dispatch");
    assert.equal(providerCalls, 0);
  }
  const first = await postTurn({threadId, requestKey: firstKey, text: firstText,
    ...(requirementTracking ? {requirements: seededRequirements} : {})});
  if (companionThreadsObservation) {
    await waitForFirstProvider();
    await observeCompanionStage('active', threadId, 0);
    releaseFirstProvider(); releaseFirstProvider = null;
  }
  if (steeringBeforeRestart) {
    await waitForFirstProvider();
    steerBody = {threadId, expectedTurnId: first.turn.id,
      requestKey: `steer:${randomUUID()}`,
      text: "Keep the same research objective and include concrete sources; do not use tools."};
    steerStatusInput = {threadId, expectedTurnId: first.turn.id, requestKey: steerBody.requestKey};
    if (lostSteerRpcResponse) {
      lostRpcHttpResult = api("POST", "api/turns/steer", steerBody).then(
        () => "unexpected-http-success", error => error);
      await waitForHeldSteerRpcResponse();
    } else if (lostSteerHttpResponse) await steerThroughLostHttpResponse(steerBody);
    else {
      const steered = await api("POST", "api/turns/steer", steerBody);
      assert.equal(steered.turnId, first.turn.id);
    }
    assert.equal(await waitForSteerAcceptance(threadId, first.turn.id), 1);
    assert.equal((await api("POST", "api/turns/steer/status", steerStatusInput)).disposition,
      "settled-accepted");
    assert.equal((await api("GET", "api/state")).pending_steer?.request_key, steerBody.requestKey,
      "host must retain the steer key until exact terminal acknowledgement");
    if (!lostSteerHttpResponse && !lostSteerRpcResponse) {
      assert.equal((await api("POST", "api/turns/steer/ack", steerStatusInput)).disposition,
        "settled-accepted");
      const replay = await api("POST", "api/turns/steer", steerBody);
      assert.equal(replay.turnId, first.turn.id);
      assert.equal(await waitForSteerAcceptance(threadId, first.turn.id), 1,
        "exact-key steering replay must not record a second host acceptance");
      assert.equal((await api("POST", "api/turns/steer/ack", steerStatusInput)).disposition,
        "settled-accepted");
    }
    releaseFirstProvider();
    releaseFirstProvider = null;
  }
  if (abruptActiveClientLoss) {
    await waitForFirstProvider();
    const runtime = await api('GET', `api/threads/${encodeURIComponent(threadId)}/runtime`);
    assert.equal(runtime.disposition, 'active');
    assert.equal(runtime.turn_id, first.turn.id);
    assert.equal(providerCalls, 1, 'model response remains pending at active client loss');
  } else await waitForTurn(threadId, first.turn.id);
  const initial = objectiveEvents();
  assert.equal(initial.length, 1);
  assert.equal(initial[0].content.resolution.transition, "new");
  if (requirementTracking) assert.deepEqual(initial[0].content.requirement_continuity.snapshots[0].requirements,
    seededRequirements);
  const objectiveId = initial[0].content.resolution.next_state.active_objective.objective_id;
  await observeCompanionStage('completed', threadId, 0);
  if (compactionBeforeRestart) {
    await api("POST", "api/threads/compact", {threadId, requestKey: `compact:${randomUUID()}`});
    await waitForCompaction(threadId);
    if (!steeringBeforeRestart) assert.equal(providerCalls, 2, "one native model request is expected for compaction");
  }
  if (compactionAfterRestart && pendingSteerRecovery) await assert.rejects(
    () => api("POST", "api/threads/compact", {threadId, requestKey: `compact:${randomUUID()}`}),
    /windows-client\.pending-steer-recovery-required/,
    "compaction must not enter while a steering key awaits exact acknowledgement");
  if (abruptStackLoss) await killWholeManagedStack();
  else if (abruptHostedClientLoss || abruptTerminalClientLoss || abruptActiveClientLoss) {
    await killOnlyHostedClientAndWaitForManager();
  }
  else await stop();
  if (lostSteerRpcResponse) {
    let timer;
    try {
      const result = await Promise.race([lostRpcHttpResult, new Promise((_, fail) => {
        timer = setTimeout(() => fail(new Error("held steer HTTP request did not fail after process loss")), 10000);
      })]);
      assert.ok(result instanceof Error, "held gateway RPC response must not reach hosted HTTP caller");
    } finally { clearTimeout(timer); }
    preRpcCrashTriggered = true;
  }
  await boot();
  if (abruptActiveClientLoss) {
    // Read native history first: loss itself is never terminal evidence.
    const runtime = await api('GET', `api/threads/${encodeURIComponent(threadId)}/runtime`);
    activeLossRuntime = Object.fromEntries(['disposition', 'host_status', 'turn_status', 'verification_source']
      .filter(key => Object.hasOwn(runtime, key)).map(key => [key, runtime[key]]));
    assert.ok(['interrupted', 'failed'].includes(runtime.turn_status),
      'native terminal evidence is required after active client loss');
    assert.equal(providerCalls, 1, 'restart/read must not redispatch the unfinished request');
    releaseFirstProvider();
    releaseFirstProvider = null;
  }
  if (steeringBeforeRestart) assert.equal((await api("POST", "api/turns/steer/status", steerStatusInput)).disposition,
    "settled-accepted", "steering receipt must survive managed restart without redispatch");
  if (lostSteerHttpResponse || lostSteerRpcResponse) {
    const retained = (await api("GET", "api/state")).pending_steer;
    assert.equal(retained?.request_key, steerStatusInput.requestKey,
      "lost HTTP response key must survive the managed restart");
    assert.equal(JSON.stringify(retained).includes(steerBody.text), false,
      "host recovery state must not include guidance text");
    for (const [path, body] of [
      ["api/threads", {cwd: managedWorkspace, requestKey: `thread:${randomUUID()}`}],
      ["api/feedback", {threadId, requestKey: `feedback:${randomUUID()}`,
        text: "Your last answer was too technical. From now on, use plain language."}],
      ["api/feedback/dismiss", {threadId, requestKey: `feedback:${randomUUID()}`,
        text: "A task-only correction"}],
      ["api/feedback/apply", {threadId, requestKey: `feedback:${randomUUID()}`,
        text: "Please make the answer clearer.", episodeRef: "learning:episode-1",
        quote: "make the answer clearer", instruction: "Use plain language."}],
    ]) await assert.rejects(() => api("POST", path, body),
      /windows-client\.pending-steer-recovery-required/,
      `${path} must not bypass the recovered steer checkpoint`);
    await assert.rejects(() => api("POST", "api/turns", {threadId,
      requestKey: `turn:${randomUUID()}`, text: "do next"}), /windows-client\.pending-steer-recovery-required/);
    await assert.rejects(() => api("POST", "api/turns/steer", steerBody),
      /windows-client\.pending-steer-recovery-required/);
    assert.equal((await api("POST", "api/turns/steer/ack", steerStatusInput)).disposition,
      "settled-accepted");
    assert.equal((await api("GET", "api/state")).pending_steer, null);
    assert.equal(await waitForSteerAcceptance(threadId, first.turn.id), 1,
      "no duplicate acceptance after lost-response recovery");
  }
  const resumed = await api("POST", "api/threads/resume", {threadId, requestKey: `resume:${randomUUID()}`});
  assert.equal(resumed.thread.id, threadId);
  if (abruptActiveClientLoss) {
    const records = reasoningRecords(), events = reasoningEvents();
    const recovered = events.filter(event => event.event_kind === 'semantic-turn-recovery-terminal'
      && event.content.thread_id === threadId && event.content.turn_id === first.turn.id);
    assert.equal(recovered.length, 1, 'exact interrupted turn has one recovery receipt');
    const event = recovered[0];
    assert.equal(event.content.host_status, activeLossRuntime.turn_status);
    const checkpoints = records.filter(record => record.record_kind === 'reasoning-state-checkpoint'
      && record.value.checkpoint_kind === 'manual' && record.value.subject_digest === digestValue(event.content));
    assert.equal(checkpoints.length, 1, 'recovery receipt is durably checkpointed');
    assert.equal(records.some(record => record.record_kind === 'reasoning-state-epoch'
      && record.value.epoch_digest === checkpoints[0].value.epoch_digest
      && record.value.event_digests.includes(event.event_digest)), true);
    assert.equal(events.some(entry => entry.event_kind === 'reasoning-frontier-sealed'
      && entry.content?.state?.thread_id === threadId && entry.content?.state?.turn_id === first.turn.id), false,
    'native recovery cannot fabricate a completion frontier');
    const deliveries = readFileSync(join(stateDir, 'sessions.jsonl'), 'utf8').trim().split('\n')
      .map(line => JSON.parse(line)).filter(entry => entry.event_kind === 'delivery-enqueued')
      .map(entry => entry.content?.delivery?.message?.result);
    assert.equal(deliveries.some(proof => proof?.schema_version === 'are.gateway-owned-recovery-runtime/v1'
      && proof.thread_id === threadId && proof.turn_ref === digestValue(first.turn.id)
      && proof.disposition === 'recovery-terminal-verified' && proof.turn_status === event.content.host_status
      && proof.semantic_receipt_digest === event.event_digest
      && proof.checkpoint_digest === checkpoints[0].value.checkpoint_digest
      && proof.host_observation_digest === event.content.host_observation_digest
      && !Object.hasOwn(proof, 'frontier_digest')), true, 'owned resume used the separate exact recovery proof');
    assert.equal(providerCalls, 1, 'audited read and native resume do not replay the unfinished request');
  }
  if (requirementTracking) {
    await assert.rejects(() => api("POST", "api/turns", {threadId, requestKey: firstKey,
      text: firstText, requirements: ["Different requirement"]}),
    /windows-client\.accepted-binding-conflict/);
    if (!steeringBeforeRestart) assert.equal(providerCalls, compactionBeforeRestart ? 2 : 1);
  }
  const replay = await api("POST", "api/turns", {threadId, requestKey: firstKey, text: firstText,
    ...(requirementTracking ? {requirements: seededRequirements} : {})});
  assert.equal(replay.turn.id, first.turn.id);
  assert.equal(replay.recovered_from_receipt, true);
  if (!steeringBeforeRestart) assert.equal(providerCalls, compactionBeforeRestart ? 2 : 1);
  if (compactionAfterRestart) {
    await api("POST", "api/threads/compact", {threadId, requestKey: `compact:${randomUUID()}`});
    await waitForCompaction(threadId);
  }
  const second = await postTurn({threadId, requestKey: `turn:${randomUUID()}`,
    text: "do next"});
  await waitForTurn(threadId, second.turn.id);
  let events = objectiveEvents();
  assert.equal(events.length, 2);
  assert.equal(events[1].content.resolution.transition, "continue");
  assert.equal(events[1].content.resolution.next_state.active_objective.objective_id, objectiveId);
  assert.equal(events[1].content.thread_id, threadId);
  await observeCompanionStage('restart-completed', threadId, 0);
  if (requirementTracking) {
    assert.deepEqual(events[1].content.requirement_continuity.snapshots[0].requirements, seededRequirements);
    assert.equal(events[1].content.requirement_continuity.previous_continuity_digest,
      events[0].content.requirement_continuity.continuity_digest);
  }
  if (steeringBeforeRestart) assert.ok(providerCalls >= 2 && providerCalls <= 4);
  else assert.equal(providerCalls, compactionRequested ? 3 : 2);
  assert.equal(providerError, null);
  if (finishingPlanRequested) {
    const plans = reasoningEvents().filter(event => event.event_kind === 'plan-context-recorded');
    assert.equal(plans.length, 1, 'unchanged selection persists once across resume/steering');
    assert.equal(plans[0].content.thread_ref, threadId);
    for (const field of ['feature_obligations', 'unresolved_decisions', 'source_refs']) {
      assert.deepEqual(plans[0].content[field], selectedFinishingPlan[field]);
    }
    assert.ok(providerBodies.length >= 2, 'both sides of restart must reach the actual provider');
    // Decode the projected plan from actual provider input, not substring/count witnesses.
    for (const body of providerBodies) {
      const plansInInput = [];
      const objectiveFragments = [];
      const nativeChunks = new Map();
      function inspect(value) {
        if (typeof value === 'string') {
          // Native hosts may label JSON context with text/XML delimiters.
          // Decode complete balanced objects, not substring/count witnesses.
          for (let start = 0; start < value.length; start++) {
            if (value[start] !== '{') continue;
            let depth = 0, quoted = false, escaped = false;
            for (let end = start; end < value.length; end++) {
              const character = value[end];
              if (quoted) {
                if (escaped) escaped = false;
                else if (character === '\\') escaped = true;
                else if (character === '"') quoted = false;
              } else if (character === '"') quoted = true;
              else if (character === '{' || character === '[') depth++;
              else if (character === '}' || character === ']') depth--;
              if (depth === 0 && end > start) {
                let decoded;
                try {decoded = JSON.parse(value.slice(start, end + 1));} catch {break;}
                inspect(decoded);
                start = end;
                break;
              }
            }
          }
        } else if (value && typeof value === 'object') {
          if (value.schema_version === NATIVE_CONTEXT_CHUNK_SCHEMA) {
            const key = `${value.source_key}:${value.source_value_digest}`;
            const group = nativeChunks.get(key) ?? new Map();
            if (group.has(value.chunk_index)) assert.deepEqual(group.get(value.chunk_index), value);
            group.set(value.chunk_index, value); nativeChunks.set(key, group);
            return;
          }
          if (value.plan_context?.thread_ref === threadId) plansInInput.push(value.plan_context);
          if (['are.codex-objective-fragment/v2', 'are.codex-objective-fragment/v3', 'are.codex-objective-fragment/v4'].includes(value.schema_version)) {
            objectiveFragments.push(value);
          }
          for (const child of Object.values(value)) inspect(child);
        }
      }
      inspect(body.input);
      for (const group of nativeChunks.values()) {
        const rows = [...group.values()].sort((a, b) => a.chunk_index - b.chunk_index);
        assert.equal(rows.length, rows[0].chunk_count, 'provider input must retain every context frame');
        const additionalContext = Object.fromEntries(rows.map((row, index) => [
          NATIVE_CONTEXT_CHUNK_PREFIX + String(index).padStart(4, '0'),
          {kind: 'application', value: JSON.stringify(row)},
        ]));
        const restored = restoreNativeContextMessage({params: {additionalContext}});
        for (const entry of Object.values(restored.params.additionalContext)) inspect(entry.value);
      }
      assert.ok(plansInInput.length > 0, 'native provider input must contain a decoded owned plan');
      for (const plan of plansInInput) {
        for (const field of ['feature_obligations', 'unresolved_decisions', 'source_refs']) {
          assert.deepEqual(plan[field], selectedFinishingPlan[field]);
        }
        assert.equal(plan.plan_context_digest, plans[0].content.plan_context_digest);
      }
      assert.ok(objectiveFragments.length > 0, 'actual provider must receive the objective requirement fragment');
      for (const fragment of objectiveFragments) {
        assert.deepEqual(expandPlanRequirementFragment(fragment, plansInInput[0], threadId)
          .requirement_snapshot.requirements, seededRequirements);
      }
    }
  }
  if (companionThreadsObservation) {
    const interrupted = await postTurn({threadId, requestKey: `turn:${randomUUID()}`,
      text: 'Before that, explain routing', requirements: ['Explain routing in plain language']});
    await waitForTurn(threadId, interrupted.turn.id);
    events = objectiveEvents();
    assert.equal(events.length, 3);
    assert.equal(events[2].content.resolution.transition, 'interrupt');
    assert.equal(events[2].content.resolution.next_state.suspended_objectives[0].objective_id, objectiveId);
    const retained = events[2].content.requirement_continuity.snapshots.find(row => row.objective_id === objectiveId);
    assert.deepEqual(retained.requirements, seededRequirements, 'Native interruption retains the whole35 original requirements.');
    assert.equal(providerCalls, 3); assert.equal(providerError, null);
    await observeCompanionStage('interrupted-objective', threadId, 1);
    // A separate owner proves retained state without borrowing an earlier
    // admitted model checkpoint. The existing three-call model proof is intact.
    await stop();
    stateDir = join(scratch, 'retained-state');
    mkdirSync(stateDir, {mode: 0o700});
    await boot();
    const retainedThread = await api('POST', 'api/threads', {cwd: managedWorkspace, requestKey: `thread:${randomUUID()}`});
    const retainedId = retainedThread.thread.id;
    await assert.rejects(() => postTurn({threadId: retainedId, requestKey: `turn:${randomUUID()}`,
      text: 'Research context management approaches. Do not use tools.', requirements: seededRequirements}));
    const rejections = readFileSync(join(stateDir, 'sessions.jsonl'), 'utf8').split('\n').filter(Boolean)
      .map(JSON.parse).filter(row => row.event_kind === 'delivery-enqueued')
      .map(row => row.content?.delivery?.message?.error).filter(error => error?.code === -32075);
    assert.equal(rejections.length, 1, 'One actual gateway admission refusal must be observed, not a facade/network error.');
    assert.deepEqual(rejections[0].data.reason_codes, ['requirements.shared-context-budget-exceeded']);
    assert.equal(rejections[0].data.residue[0].budget_bytes, 32768);
    assert.equal(providerCalls, 3); assert.equal(providerError, null);
    const retainedPlans = reasoningEvents().filter(event => event.event_kind === 'plan-context-recorded');
    assert.equal(retainedPlans.length, 1);
    for (const field of ['feature_obligations', 'unresolved_decisions', 'source_refs']) {
      assert.deepEqual(retainedPlans[0].content[field], selectedFinishingPlan[field]);
    }
    assert.deepEqual(objectiveEvents()[0].content.requirement_continuity.snapshots[0].requirements, seededRequirements);
    const recordsBeforeRead = reasoningRecords();
    const verified = await observeCompanionStage('retained-context-refused', retainedId, 0);
    const copiedSource = resolve(managedWorkspace, selectedFinishingPlan.source_refs[5].source_ref);
    const original = readFileSync(copiedSource);
    writeFileSync(copiedSource, Buffer.concat([original, Buffer.from('\nDisposable source-drift witness.\n')]));
    let drifted;
    try {drifted = await observeCompanionStage('retained-source-drift', retainedId, 0);}
    finally {writeFileSync(copiedSource, original);}
    const restored = await observeCompanionStage('retained-source-restored', retainedId, 0);
    assert.notEqual(verified.snapshot_digest, drifted.snapshot_digest);
    assert.equal(verified.snapshot_digest, restored.snapshot_digest);
    assert.equal(verified.threads[0].plan_context_digest, drifted.threads[0].plan_context_digest);
    assert.deepEqual(reasoningRecords(), recordsBeforeRead, 'Observation and source drift must not mutate retained owner state.');
    assert.equal(providerCalls, 3); assert.equal(providerError, null);
    loadManagedPlanSelection({workspace: checkoutRoot, selection_path: finishingPlanPath,
      selection_digest: ready.plan_context.selection_digest});
    retainedPlanSourceProbe = {actual_context_budget_refused: true, model_calls_for_retained_owner: 0,
      full_requirements_retained: 35, declared_obligations: 35, open_decisions: 11, selected_source_count: 12,
      read_statuses: [verified, drifted, restored].map(value => value.threads[0].plan_sources.status),
      source_drift_changes_snapshot: true, exact_restoration_recovers_snapshot: true, read_only_owner_state: true,
      disposable_source_copies_only: true, model_admission_observed: false};
  }
  process.stdout.write(`${JSON.stringify({schema_version: "are.managed-objective-restart-canary/v1", ok: true,
    hosted_thread_resumed: true, same_objective_after_restart: true, duplicate_dispatch_rejected: true,
    objective_events: events.length, local_model_calls: providerCalls, external_model_calls: 0,
    requirement_tracking: requirementTracking ? "verified-explicit-seed" : "not-tested",
    finishing_plan: finishingPlanRequested ? {obligations: 35, decisions: 11, sources: 12,
      actual_provider_join: true, unchanged_plan_restart: true,
      actual_provider_requirement_reconstruction: true} : null,
    candidate_codex_0162: candidateCodex0162,
    ...(companionThreadsObservation ? {companion_thread_observation_stages: companionStages,
      provider_requirement_proof_turns: 2, native_interrupted_objective_observed: true,
      retained_plan_source_probe: retainedPlanSourceProbe} : {}),
    compaction_before_restart: compactionBeforeRestart,
    compaction_after_restart: compactionAfterRestart,
    steering_before_restart: steeringBeforeRestart,
    windows_guarded_steering: guardedWindowsSteering,
    lost_steer_http_response_recovered: lostSteerHttpResponse,
    lost_steer_rpc_response_recovered: lostSteerRpcResponse,
    abrupt_hosted_client_loss_recovered: abruptHostedClientLoss,
    abrupt_terminal_client_loss_recovered: abruptTerminalClientLoss,
    abrupt_active_client_loss_recovered: abruptActiveClientLoss,
    active_loss_runtime: activeLossRuntime,
    abrupt_managed_stack_loss_recovered: abruptStackLoss,
    current_desktop_task_control: false, authority_effect: "none"})}\n`);
} catch (error) {
  // Content-free oracle diagnostics survive the HTTP facade's generic error.
  // Read only this disposable canary's own gateway journal, never live state.
  let dispatchRejections = [];
  const journalPath = join(stateDir, "sessions.jsonl");
  if (existsSync(journalPath)) {
    try {
      dispatchRejections = readFileSync(journalPath, "utf8").split("\n").filter(Boolean)
        .map(line => JSON.parse(line)).filter(row => row.event_kind === "delivery-enqueued")
        .map(row => row.content?.delivery?.message?.error)
        .filter(value => value?.code === -32075)
        .map(value => ({reason_codes: value.data?.reason_codes ?? [],
          residue: (value.data?.residue ?? []).map(row => Object.fromEntries(Object.entries(row)
            .filter(([key, value]) => ["budget_bytes", "selected_inline_bytes", "plan_context_bytes", "additional_context_bytes"].includes(key)
              && Number.isSafeInteger(value))))}));
    } catch { /* Failure to inspect the private fixture never replaces the original failure. */ }
  }
  process.stderr.write(`${JSON.stringify({schema_version: "are.managed-objective-restart-canary/v1", ok: false,
    reason: error.message, private_provider_error: providerError, local_model_calls: providerCalls,
    active_loss_runtime: activeLossRuntime,
    dispatch_rejections: dispatchRejections,
    provider_input_diagnostics: providerBodies.map(body => ({
      input_kind: Array.isArray(body.input) ? "array" : typeof body.input,
      input_count: Array.isArray(body.input) ? body.input.length : null,
      contains_plan_context_key: JSON.stringify(body.input).includes("plan_context"),
      contains_plan_object: JSON.stringify(body.input).includes('plan_context\\\":{'),
      contains_cache_projection: JSON.stringify(body.input).includes("current-turn-suffix"),
      contains_included_items: JSON.stringify(body.input).includes("included_items"),
      input_text_lengths: Array.isArray(body.input) ? body.input.flatMap(item => (item.content ?? [])
        .filter(content => typeof content.text === "string").map(content => content.text.length)) : [],
      contains_objective_fragment: JSON.stringify(body.input).includes("are.codex-objective-fragment"),
      input_item_keys: Array.isArray(body.input) ? body.input.map(item => Object.keys(item ?? {}).sort()) : [],
    })),
    authority_effect: "none"})}\n`);
  process.exitCode = 1;
} finally {
  if (releaseFirstProvider) releaseFirstProvider();
  try { await stop(); } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
  if (provider) await new Promise(done => provider.close(done));
  if (managedWorkspace !== checkoutRoot) rmSync(managedWorkspace, {recursive: true, force: true});
  rmSync(scratch, {recursive: true, force: true});
}
