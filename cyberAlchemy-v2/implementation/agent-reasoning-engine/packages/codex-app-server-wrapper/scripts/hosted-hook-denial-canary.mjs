#!/usr/bin/env node
// Disposable installed-host proof through the real hosted-client executable.
import assert from "node:assert/strict";
import {spawn, spawnSync} from "node:child_process";
import {createHash, randomUUID} from "node:crypto";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, lstatSync, writeFileSync, appendFileSync} from "node:fs";
import {createServer} from "node:http";
import {tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";
import {hostedMcpHookProfile} from "../src/hosted-hook-profile.mjs";
import {PREPARED_CANARY_RAW_REQUEST,preparedCanaryInitialInput,runPreparedHooksCliJourney,preparedCanaryEnvironment,preparedCanaryManagedArgs,requirePreparedProviderEntry,
  requirePreparedPlanCheckpoint,closePreparedCanaryManager,observePreparedAcknowledgementFrontier,
  preparedPromptPairSchedule,preparedPromptStage,preparedOwnerTextCanarySelection,trackPreparedCanaryManager,preparedCanaryCleanupObservation} from './prepared-hooks-cli-journey.mjs';
import {verifyInstalledSuccessorExecutable, pinnedExecutableReadDiagnostic} from '../src/installed-successor-executable.mjs';
import {verifyReasoningStateLog} from '../index.mjs';
import {verifyQualifiedHistoryRecoveryRecord, readCoverageFile} from '../src/windows-client-recovery-state.mjs';
import {createFileGatewaySessionStore} from '../src/gateway-session-store.mjs';
import {validPrivateRootWriteHistory} from '../src/private-root-write-history.mjs';
import {materializePrivateRootFrontier} from '../src/private-root-frontier.mjs';
import {validHeldReconnectRows} from '../src/held-reconnect-transaction.mjs';
import {EMPTY_THREAD_NAME,isKnownEmptyThreadRetention} from '../src/empty-thread-retention.mjs';
import {nativeAdmissionDiagnostic} from '../src/native-admission-diagnostic.mjs';
import {digestValue} from '../src/canonical.mjs';
import {PREPARED_STARTUP_COLLISION_BYTES,qualifyPreparedStartupCollision} from './prepared-startup-failure.mjs';
import {requirePreparedProviderFrames} from './prepared-provider-frames.mjs';
import {preparedBudgetCanaryInput,qualifyPreparedBudgetRejection} from './prepared-budget-rejection.mjs';
import {installPreparedInterruptionDiagnostic} from './prepared-interruption-diagnostic.mjs';
import {preparedHookFaultCase,runPreparedHookFault,readPreparedFaultFinalState} from './prepared-hook-faults.mjs';
import {runPreparedColdFaultReinspection} from './prepared-cold-fault-reinspection.mjs';
import {runPreparedConcurrentRejection,verifyPreparedConcurrentShutdown,readPreparedConcurrentState} from './prepared-concurrent-rejection.mjs';
import {preparedActiveInterruptSelection,holdPreparedProviderResponse,runPreparedActiveInterrupt,qualifyPreparedActiveInterrupt} from './prepared-active-interrupt.mjs';
import {preparedSourceCompositionSelection,capturePreparedSourceComposition,requirePreparedSourceCompositionStable,persistPreparedSourceComposition} from './prepared-source-composition.mjs';
import {preparedComponentResourcesSelection,beginPreparedComponentResources,finishPreparedComponentResources,verifyPreparedComponentResourceShutdown,inspectPreparedComponentResourceOutcomes} from './prepared-component-resources.mjs';
import {preparedInterruptScopeSelection,createPreparedInterruptScopeProbe} from './prepared-interrupt-scope.mjs';
import {preparedMemoryCheckpointsSelection,capturePreparedMemoryCheckpoint,materializePreparedMemoryCheckpoints,PREPARED_MEMORY_IDLE_MS} from './prepared-memory-checkpoints.mjs';

const sourcePackageRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const packageRoot = process.env.ARE_MANAGED_CANARY_PACKAGE_ROOT
  ? resolve(process.env.ARE_MANAGED_CANARY_PACKAGE_ROOT) : sourcePackageRoot;
const productRoot = resolve(packageRoot, "../..");
const repositoryRoot = resolve(packageRoot, "../../../../../");
const checkoutRoot = resolve(repositoryRoot, "cyberAlchemy-v2");
const binary = resolve(process.argv[2] ?? "");
const pollStress = process.argv[3] === "--poll-stress";
const goalToolProbe = process.argv[3] === "--probe-goal-tool";
const callbackOutageProbe = process.argv[3] === "--probe-callback-outage";
const mcpToolMissingProbe = process.argv[3] === "--mcp-hook-missing-tool";
const managedUiMcpProbe = process.argv[3] === "--managed-session-ui-mcp";
const preparedStartupFault=process.argv[3]==='--prepared-startup-hook-collision';
const preparedOwnerText=preparedOwnerTextCanarySelection(process.argv.slice(3));
const preparedInterruptScope=preparedInterruptScopeSelection(process.argv.slice(3));
const preparedActiveInterrupt=preparedActiveInterruptSelection(process.argv.slice(3)) || preparedInterruptScope;
const preparedMemoryCheckpoints=preparedMemoryCheckpointsSelection(process.argv.slice(3));
const preparedComponentResources=preparedComponentResourcesSelection(process.argv.slice(3)) || preparedMemoryCheckpoints;
const preparedMemorySamples=[];
let preparedMemoryReport=null;
const preparedSourceComposition=preparedSourceCompositionSelection(process.argv.slice(3)) || preparedOwnerText || preparedComponentResources || preparedInterruptScope;
let preparedComponentRun=null,preparedComponentReport=null;
let preparedCompositionBefore=null,preparedCompositionArtifact=null;
let preparedHeldProvider=null;
const preparedBudgetFault=process.argv[3]==='--prepared-context-budget-overflow';
const preparedHookFault=preparedHookFaultCase(process.argv.slice(3));
const preparedColdFault=preparedHookFault!==null && process.argv[6]==='--cold-reinspect';
const preparedConcurrentFault=preparedHookFault==='http-disconnected-pending' && process.argv[6]==='--concurrent-rejection';
const preparedHooksProbe = process.argv[3] === '--prepared-hooks-cli' || preparedOwnerText || preparedSourceComposition || preparedActiveInterrupt || preparedStartupFault || preparedBudgetFault || preparedHookFault!==null;
if(preparedBudgetFault && (process.platform!=='linux' || process.argv.length!==6
  || process.argv[4]!=='--origin-associations' || process.argv[5]!=='--history-recovery'))
  throw Error('native.budget-fault-exact-selection-required');
if(preparedStartupFault && (process.platform!=='linux' || process.argv.length!==6
  || process.argv[4]!=='--origin-associations' || process.argv[5]!=='--history-recovery'))
  throw Error('native.startup-fault-exact-selection-required');
const preparedOriginAssociations=process.argv[4]==='--origin-associations';
const preparedHistoryRecovery = process.argv.includes('--history-recovery');
const preparedRestartRecovery = process.argv.includes('--restart-recovery');
const preparedPostRecoveryPrompts = process.argv.includes('--post-recovery-prompts');
const preparedRepeatRecovery = process.argv.includes('--repeat-recovery');
const preparedTerminalRejoin=process.argv.includes('--terminal-rejoin');
const preparedOwnedCpuProfile=process.argv.includes('--profile-owned-worker');
const preparedRepeatEmptyFirstSend=process.argv.includes('--repeat-empty-first-send');
if(preparedRepeatEmptyFirstSend && (!preparedTerminalRejoin || !preparedRepeatRecovery || process.platform!=='linux'
  || process.argv.filter(value=>value==='--repeat-empty-first-send').length!==1))
  throw Error('native.repeat-empty-first-send-selection-invalid');
const preparedPairSchedule=preparedPromptPairSchedule(preparedRepeatEmptyFirstSend);
if(preparedOwnedCpuProfile && (!preparedHooksProbe || !preparedTerminalRejoin || process.platform!=='linux'
  || process.argv.filter(value=>value==='--profile-owned-worker').length!==1))
  throw Error('native.owned-profile-full-prepared-selection-required');
if(preparedTerminalRejoin && !preparedRepeatRecovery)throw Error('native.terminal-rejoin-selection-invalid');
if (preparedRepeatRecovery && !preparedPostRecoveryPrompts) throw Error('native.repeat-recovery-selection-invalid');
if (preparedPostRecoveryPrompts && !preparedRestartRecovery) throw Error('native.post-recovery-selection-invalid');
if (preparedRestartRecovery && !preparedHistoryRecovery) throw Error('native.restart-recovery-selection-invalid');
if (preparedHistoryRecovery && (!preparedOriginAssociations || process.platform !== 'linux')) throw Error('native.history-recovery-selection-invalid');
if(process.argv.includes('--origin-associations') && (!preparedOriginAssociations || !preparedHooksProbe || process.platform==='win32'))
  throw Error('native.prepared-origin-associations-require-posix-prepared-canary');
const mcpHookProbe = process.argv[3] === "--mcp-hook" || mcpToolMissingProbe || managedUiMcpProbe || preparedHooksProbe;
const windowsDirectHookProbe = process.argv[3] === "--managed-session-direct-hook";
const managedUiObserveProbe = process.argv[3] === "--managed-session-ui-observe";
const windowsAncestryProbe = process.platform === "win32" && !mcpHookProbe && !managedUiObserveProbe
  && process.argv[4] !== "--skip-ancestry";
const managedUiProbe = process.argv[3] === "--managed-session-ui" || managedUiObserveProbe || managedUiMcpProbe;
const managedSessionProbe = process.argv[3] === "--managed-session" || managedUiProbe
  || windowsDirectHookProbe || mcpHookProbe;
const expectedVersion = process.env.ARE_NATIVE_CANARY_EXPECTED_VERSION ?? (preparedHooksProbe ? 'codex-cli 0.162.0-alpha.17.2' : "codex-cli 0.155.0-alpha.16.4");
const scratch = mkdtempSync(join(tmpdir(), "are-hosted-hook-denial-"));
const configRoot = join(scratch, "codex-home");
const nativeEnvironment = preparedHooksProbe ? preparedCanaryEnvironment(process.env,scratch,configRoot) : {...process.env,CODEX_HOME:configRoot};
let selectedPreparedPlan = null, selectedPreparedProfile = null, preparedExecutableIdentity = null;
const preparedProviderEntries = [];
const preparedProviderFrames = [];
const preparedFaultObservations = [];
let preparedReport=null, preservePreparedScratch=false, preparedCleanup=null, preparedLogicalFailure=false;
let preparedCleanupFailureObservation=null;
const preparedCleanups = [];
let preparedManagedArgs = null, preparedRestartReport = null, preparedHeldRestartReport = null, preparedRepeatReports = [];
let retainedEmptyThreadId = null;
let preparedRepeatBaseCycle=1;
const preparedContinuationEpochs=new Map();let preparedTerminalRejoinReport=null;
let preparedRepeatedEmptyJourney=null;
const preparedRepeatedEmptyRejoins=[];
const hookPath = join(scratch, managedSessionProbe ? "hook-connection.json" : "callback-connection.json");
const socketPath = process.platform === "win32" ? "\\\\.\\pipe\\are-hosted-hook-" + process.pid + "-" + randomUUID() : join(scratch, "gateway.sock");
let token = randomUUID();
const quote = value => process.platform === "win32"
  ? `"${value.replaceAll('"', '\\"')}"`
  : "'" + value.replaceAll("'", "'\\''") + "'";
const sha256 = value => createHash("sha256").update(value).digest("hex");
let provider, gateway, client, managed, native, ready, threadId, turnId;
let providerFailure = null, providerRequests = [], gatewayDiagnostics = () => "", clientDiagnostics = () => "";
let toolResult = null;
let nativeCompletion = null;
let preparedNativeStage = null;
let preparedRecoveryStage = null;
const preparedCompletedStages = [];
let managedUiInspectorPort = null;
let hookInventory = [];
let windowsShellInputControl = null;
const windowsAncestryScript = `$ErrorActionPreference = 'Stop'
$targetPid = __PPID__
$rows = @()
for ($index = 0; $index -lt 4; $index++) {
  $row = Get-CimInstance Win32_Process -Filter ("ProcessId = " + $targetPid) |
    Select-Object -First 1 Name,ParentProcessId
  if ($null -eq $row) { break }
  $rows += @{ name = $row.Name; parent_process_id = $row.ParentProcessId }
  $targetPid = $row.ParentProcessId
}
ConvertTo-Json -InputObject @($rows) -Compress`;

async function freeLoopbackPort() {
  const probe = createServer();
  await new Promise((done, fail) => probe.once("error", fail).listen(0, "127.0.0.1", done));
  const port = probe.address().port;
  await new Promise(done => probe.close(done));
  return port;
}

function events(id, output) {
  const item = output.type === "function_call" ? {id: "fc_" + id, type: "function_call", call_id: "are_hosted_tool_1",
    name: output.name, arguments: JSON.stringify(output.arguments), status: "completed"}
    : {id: "msg_" + id, type: "message", status: "completed", role: "assistant",
      content: [{type: "output_text", text: output.text, annotations: []}]};
  const records = [{type: "response.created", response: {id, object: "response", status: "in_progress", output: []}},
    {type: "response.output_item.added", output_index: 0, item: {...item, status: "in_progress"}}];
  if (output.type !== "function_call") records.push(
    {type: "response.content_part.added", item_id: item.id, output_index: 0, content_index: 0,
      part: {type: "output_text", text: "", annotations: []}},
    {type: "response.output_text.delta", item_id: item.id, output_index: 0, content_index: 0, delta: output.text});
  records.push({type: "response.output_item.done", output_index: 0, item},
    {type: "response.completed", response: {id, object: "response", status: "completed", output: [item],
      usage: {input_tokens: 20, output_tokens: 8, total_tokens: 28, input_tokens_details: {cached_tokens: 0}}}});
  return records.map(record => "event: " + record.type + "\ndata: " + JSON.stringify(record) + "\n\n").join("");
}

function childProcess(command, args, environment = process.env) {
  const profiledArgs=preparedOwnedCpuProfile && command===process.execPath
    && (args[0]===resolve(packageRoot,'bin/are-managed-session.mjs')
      || args[0]===resolve(productRoot,'bin/are.mjs') && args[1]==='managed-session')
    ? ['--cpu-prof','--cpu-prof-dir='+scratch,...args] : args;
  const child = spawn(command, profiledArgs, {stdio: ["pipe", "pipe", "pipe"], env: environment});
  if(preparedHooksProbe && process.platform==='linux' && command===process.execPath
    && (args[0]===resolve(packageRoot,'bin/are-managed-session.mjs')
      || args[0]===resolve(productRoot,'bin/are.mjs') && args[1]==='managed-session'))trackPreparedCanaryManager(child);
  let diagnostic = "";
  child.stderr.on("data", chunk => { diagnostic = (diagnostic + chunk).slice(-4000); });
  return {child, diagnostics: () => diagnostic};
}

function diagnosticSummary(raw) {
  return raw.split("\n").filter(Boolean).slice(-12).map(line => {
    try {
      const value = JSON.parse(line);
      return {schema_version: value.schema_version ?? null, reason: value.reason ?? null,
        ...(value.schema_version==='are.owned-recovery-failure-observation/v1'?{
          owned_recovery_observation:Object.fromEntries(['quarantine_closed','guard_reason','stop_reason','maximum_retained_bytes',
            'retained_bytes','normal_owner_retained_bytes','normal_request_retained_bytes','authority_effect']
            .map(key=>[key,value[key]??null]))}: {})};
    } catch { return {schema_version: null, reason: "non-json-diagnostic"}; }
  });
}

async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise(resolveExit => child.once("exit", resolveExit));
  child.kill("SIGTERM");
  await Promise.race([exited, new Promise(resolveTimeout => setTimeout(resolveTimeout, 3000))]);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
    await exited;
  }
}

function managedWindowsChildren(parentPid) {
  const script = `$ErrorActionPreference = 'Stop'
$rows = @(Get-CimInstance Win32_Process -Filter 'ParentProcessId = ${parentPid}' | Select-Object ProcessId,ExecutablePath,CommandLine)
ConvertTo-Json -InputObject @($rows) -Compress -Depth 3`;
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand",
    Buffer.from(script, "utf16le").toString("base64")], {encoding: "utf8", timeout: 15000});
  if (result.error || result.status !== 0) throw new Error("native.managed-process-inspection-failed");
  return JSON.parse(result.stdout.trim());
}

async function stopManaged() {
  if(preparedHooksProbe) {
    try {preparedCleanup=await closePreparedCanaryManager(managed); preparedCleanups.push(preparedCleanup); return;}
    catch(error){preparedCleanupFailureObservation=preparedCanaryCleanupObservation(managed);preservePreparedScratch=true;throw error;}
  }
  if (!managed || managed.exitCode !== null || managed.signalCode !== null) return;
  if (process.platform !== "win32") { await stop(managed); return; }
  const children = managedWindowsChildren(managed.pid);
  const companionPath = managedUiProbe ? resolve(process.env.ARE_MANAGED_CANARY_COMPANION) : null;
  const supervisedCompanionPath = managedUiProbe && ready?.companion_mode === "native-orb"
    ? resolve(dirname(companionPath), "native-orb/are-native-orb.exe") : companionPath;
  const target = children.filter(row => managedUiProbe
    ? row.ExecutablePath?.toLowerCase() === supervisedCompanionPath.toLowerCase()
    : row.CommandLine?.includes("are-codex-windows-client.mjs"));
  assert.equal(target.length, 1, "native.managed-stop-child-not-unique");
  const exited = new Promise(done => managed.once("exit", done));
  process.kill(target[0].ProcessId, "SIGTERM");
  // The manager gives the hosted client and gateway separate bounded IPC shutdown windows.
  await Promise.race([exited, new Promise((_, fail) => setTimeout(() => fail(new Error("native.managed-stop-timeout")),
    40000))]);
}

function waitReady(child, schema, diagnostics, stream = child.stderr) {
  return new Promise((resolveReady, rejectReady) => {
    const lines = createInterface({input: stream, crlfDelay: Infinity});
    // Explicit selected canary budget includes repeated measured pinned reads
    // plus restricted/gateway/client preflight; ordinary canaries stay at30s.
    const timer = setTimeout(() => rejectReady(new Error(schema + " timeout: " + diagnostics())), preparedHooksProbe ? 300000 : 30000);
    lines.on("line", line => {
      let value;
      try { value = JSON.parse(line); } catch { return; }
      if (value.schema_version !== schema) return;
      clearTimeout(timer); lines.close(); resolveReady(value);
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer); rejectReady(new Error(schema + " exited " + (signal ?? code) + ": " + diagnostics()));
    });
  });
}

function waitReadyFromStdout(child, schema, diagnostics) {
  return waitReady(child, schema, diagnostics, child.stdout);
}

async function discoverAndTrustHooks() {
  const run = childProcess(binary, ["app-server"], nativeEnvironment);
  native = run.child;
  let nextId = 0;
  const pending = new Map();
  createInterface({input: native.stdout, crlfDelay: Infinity}).on("line", line => {
    let value;
    try { value = JSON.parse(line); } catch { return; }
    const waiter = pending.get(value.id);
    if (!waiter) return;
    pending.delete(value.id);
    if (value.error) waiter.reject(new Error(JSON.stringify(value.error)));
    else waiter.resolve(value.result);
  });
  const request = (method, params) => new Promise((resolveResult, rejectResult) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); rejectResult(new Error("native.rpc-timeout:" + method)); }, 15000);
    pending.set(id, {resolve: value => { clearTimeout(timer); resolveResult(value); },
      reject: error => { clearTimeout(timer); rejectResult(error); }});
    native.stdin.write(JSON.stringify({id, method, params}) + "\n");
  });
  try {
    await request("initialize", {clientInfo: {name: "are_hosted_hook_canary", version: "1"}, capabilities: {experimentalApi: true}});
    native.stdin.write(JSON.stringify({method: "initialized"}) + "\n");
    const listed = await request("hooks/list", {cwds: [checkoutRoot]});
    const hooks = listed.data?.flatMap(row => row.hooks ?? []) ?? [];
    assert.equal(hooks.length, 3, "native.exact-hook-count");
    for (const hook of hooks) {
      assert.equal(hook.sourcePath, join(configRoot, "hooks.json"), "native.hook-source");
      assert.match(hook.currentHash, /^sha256:[0-9a-f]{64}$/, "native.hook-hash");
      appendFileSync(join(configRoot, "config.toml"), "\n[hooks.state." + JSON.stringify(hook.key) + "]\ntrusted_hash = "
        + JSON.stringify(hook.currentHash) + "\n");
    }
    const trusted = await request("hooks/list", {cwds: [checkoutRoot]});
    const verified = trusted.data?.flatMap(row => row.hooks ?? []) ?? [];
    assert.equal(verified.length, 3);
    assert.ok(verified.every((hook, index) => hook.key === hooks[index].key
      && hook.currentHash === hooks[index].currentHash && hook.trustStatus === "trusted"), "native.exact-hook-trust");
    hookInventory = verified.map(hook => ({key: hook.key, command: hook.command,
      enabled: hook.enabled ?? null, async: hook.async ?? null, trust_status: hook.trustStatus}));
  } finally {
    if(preparedHooksProbe) {
      try {await closePreparedCanaryManager(native,{accept_signal:'SIGTERM'});}
      catch(error){preservePreparedScratch=true;throw error;}
    } else await stop(native);
    native = null;
  }
}

async function api(method, path, body) {
  if (preparedHooksProbe && method === 'POST' && path === 'api/turns') {
    nativeCompletion = null;
    preparedNativeStage = preparedPromptStage(body?.requestKey);
  }
  const response = await fetch(new URL(path, ready.url), {method,
    // Recovered normal operations use the existing hosted RPC runtime budget.
    // This observation timeout changes no private admission/recovery deadline.
    ...(preparedHooksProbe ? {signal:AbortSignal.timeout(preparedRestartRecovery ? 180000 : 30000)} : {}),
    headers: {authorization: "Bearer " + token, ...(body ? {"content-type": "application/json"} : {})},
    ...(body ? {body: JSON.stringify(body)} : {})});
  const value = await response.json();
  if (!value.ok) throw new Error(method + " " + path + ": " + response.status + " " + JSON.stringify(value));
  return value.value ?? value;
}

async function waitForCompletion() {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const [runtime, history] = await Promise.all([
        api("GET", "api/threads/" + encodeURIComponent(threadId) + "/runtime"),
        api("GET", "api/threads/" + encodeURIComponent(threadId) + "/history")]);
      if (runtime.disposition === "idle" && history.messages?.some(message => message.turn_id === turnId && message.role === "agent")) return;
    } catch (error) {
      if (!/rollout at .* is empty|windows-client\.history-unavailable|Host history snapshot is behind a durable terminal observation/.test(error.message)) throw error;
    }
    await new Promise(resolveWait => setTimeout(resolveWait, 500));
  }
  throw new Error("native.hosted-turn-timeout");
}

async function waitForNativeCompletion() {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), process.platform === "win32" ? 60000 : 30000);
  const observed = {tool_blocked: false, turn_status: null, hook_events: [], effect_decisions: []};
  try {
    const response = await fetch(new URL("api/events?after=0", ready.url), {
      headers: {authorization: "Bearer " + token}, signal: abort.signal});
    assert.equal(response.status, 200, "native.hosted-event-stream-unavailable");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const {value, done} = await reader.read();
      if (done) throw new Error("native.hosted-event-stream-closed");
      buffer += decoder.decode(value, {stream: true});
      let boundary;
      while ((boundary = buffer.indexOf("\n\n")) >= 0) {
        const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
        const data = frame.split("\n").find(line => line.startsWith("data: "))?.slice(6);
        if (!data) continue;
        const event = JSON.parse(data);
        if (event.kind !== "app-server-notification") continue;
        const message = event.payload;
        if (message?.method === "cyberalchemy/decision"
          && message.params?.schema_version === "are.codex-effect-directive/v1"
          && message.params.thread_id === threadId && message.params.turn_id === turnId) {
          observed.effect_decisions.push({directive_kind: message.params.directive_kind,
            method: message.params.method, item_id: message.params.item_id,
            effect_digest: message.params.effect_digest,
            decision_digest: message.params.decision_digest});
        }
        if (message?.params?.threadId !== threadId) continue;
        if ((message.method === "hook/started" || message.method === "hook/completed")
          && message.params?.turnId === turnId) {
          const run = message.params?.run ?? {};
          observed.hook_events.push({method: message.method, event_name: run.eventName ?? null,
            status: run.status ?? null, status_message: run.statusMessage ?? null,
            execution_mode: run.executionMode ?? null, duration_ms: run.durationMs ?? null,
            entry_summaries: Array.isArray(run.entries) ? run.entries.map(entry => ({
              keys: Object.keys(entry).sort(), status: entry.status ?? null,
              error: typeof entry.error === "string" ? entry.error.slice(0, 250) : null,
              exit_code: entry.exitCode ?? null,
              stdout_bytes: typeof entry.stdout === "string" ? Buffer.byteLength(entry.stdout) : null,
              stderr: typeof entry.stderr === "string" ? entry.stderr.slice(0, 250) : null})) : null});
        }
        if (message.method === "hook/completed" && message.params?.turnId === turnId
          && message.params?.run?.eventName === "preToolUse" && message.params.run.status === "blocked") {
          observed.tool_blocked = true;
        }
        if (message.method === "turn/completed" && message.params?.turn?.id === turnId) {
          observed.turn_status = message.params.turn.status;
          if (preparedHooksProbe) preparedCompletedStages.push({...preparedNativeStage,
            turn_status: observed.turn_status, hook_completions: observed.hook_events
              .filter(row => row.method === 'hook/completed').map(row => ({event_name: row.event_name, status: row.status}))});
          return observed;
        }
      }
    }
  } finally { clearTimeout(timer); abort.abort(); }
}

async function declineWindowsFixtureApproval(isCompleted) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const state = await api("GET", "api/state");
    const pending = state.pending_approvals ?? [];
    if (pending.length > 0) {
      assert.equal(pending.length, 1, "native.windows-fixture-approval-count");
      assert.equal(pending[0].method, "item/commandExecution/requestApproval",
        "native.windows-fixture-approval-method");
      const result = await api("POST", "api/approvals/" + encodeURIComponent(pending[0].request_id),
        {requestBinding: pending[0].request_binding, decision: "decline"});
      assert.equal(result.decision, "decline");
      return true;
    }
    if (isCompleted()) return false;
    await new Promise(done => setTimeout(done, 150));
  }
  throw new Error("native.windows-fixture-approval-timeout");
}

function inspectManagedUi() {
  const nativeOrbMode = ready.companion_mode === "native-orb";
  let nativeOrbPid = null;
  if (nativeOrbMode && process.platform === "win32") {
    const path = resolve(dirname(process.env.ARE_MANAGED_CANARY_COMPANION), "native-orb/are-native-orb.exe");
    const matches = managedWindowsChildren(managed.pid).filter(row =>
      row.ExecutablePath?.toLowerCase() === path.toLowerCase());
    assert.equal(matches.length, 1, "native.managed-native-orb-child-not-unique");
    nativeOrbPid = matches[0].ProcessId;
  }
  if (nativeOrbMode && process.platform === "linux") {
    const activation = spawnSync(resolve(process.env.ARE_MANAGED_CANARY_COMPANION), [], {
      env: {...process.env, HOME: scratch, XDG_RUNTIME_DIR: join(scratch, "runtime"), GDK_BACKEND: "x11"},
      encoding: "utf8", timeout: 15000, maxBuffer: 4096,
    });
    assert.equal(activation.status, 0,
      `native.managed-linux-orb-activation:${(activation.stderr ?? "").slice(-300)}`);
  }
  const inspector = spawnSync(process.execPath,
    process.platform === "win32"
      ? [resolve(sourcePackageRoot, "../../apps/desktop-companion/scripts/inspect-managed-windows-ui.mjs"),
        String(managedUiInspectorPort), "--verify-managed-turn",
        ...(nativeOrbMode ? ["--native-orb-pid", String(nativeOrbPid)] : [])]
      : [resolve(sourcePackageRoot, "../../apps/desktop-companion/scripts/inspect-linux-ui.mjs"), "--verify-managed-turn"],
    {encoding: "utf8", timeout: 45000, maxBuffer: 1024 * 1024,
      env: {...process.env, ARE_COMPANION_PREFERENCES_PATH: join(scratch, "companion.json"),
        ARE_LINUX_UI_NATIVE_ORB: nativeOrbMode && process.platform === "linux" ? "1" : "0",
        ARE_LINUX_UI_INSPECTOR_SERVER: process.env.ARE_LINUX_UI_INSPECTOR_SERVER ?? "127.0.0.1:19723"}});
  assert.equal(inspector.status, 0, `native.managed-ui-inspector:${(inspector.stderr ?? "").slice(-700)}`);
  const managedUi = JSON.parse(inspector.stdout.trim());
  assert.equal(managedUi.managed_turn?.count, "1", "native.managed-ui-thread-count");
  assert.equal(managedUi.managed_turn?.same_gateway_epoch, true, "native.managed-ui-epoch");
  assert.equal(managedUi.managed_turn?.completion_frontier, true, "native.managed-ui-frontier");
  assert.equal(managedUi.managed_turn?.linked_decision, true, "native.managed-ui-linked-decision");
  return managedUi;
}

try {
  assert.ok(process.argv[2] && existsSync(binary) && (process.argv.length === 3
    || (process.argv.length === 4 && (pollStress || goalToolProbe || callbackOutageProbe || mcpHookProbe || managedSessionProbe))
    || (process.argv.length === 5 && preparedHooksProbe && preparedOriginAssociations)
    || (process.argv.length === 6 && preparedHooksProbe && preparedOriginAssociations && process.argv[5] === '--history-recovery')
    || (process.argv.length === 7 && (preparedColdFault || preparedConcurrentFault))
    || (process.argv.length === 7 && preparedHooksProbe && preparedOriginAssociations && process.argv[5] === '--history-recovery' && process.argv[6] === '--restart-recovery')
    || (process.argv.length === 8 && preparedHooksProbe && preparedOriginAssociations && process.argv[5] === '--history-recovery' && process.argv[6] === '--restart-recovery' && process.argv[7] === '--post-recovery-prompts')
    || (process.argv.length === 9 && preparedHooksProbe && preparedOriginAssociations && process.argv[5] === '--history-recovery' && process.argv[6] === '--restart-recovery' && process.argv[7] === '--post-recovery-prompts' && process.argv[8] === '--repeat-recovery')
    || (process.argv.length === 10 && preparedHooksProbe && preparedOriginAssociations && process.argv[5] === '--history-recovery' && process.argv[6] === '--restart-recovery' && process.argv[7] === '--post-recovery-prompts' && process.argv[8] === '--repeat-recovery' && process.argv[9]==='--terminal-rejoin')
    || (process.argv.length === 11 && preparedHooksProbe && preparedOriginAssociations && process.argv[5] === '--history-recovery' && process.argv[6] === '--restart-recovery' && process.argv[7] === '--post-recovery-prompts' && process.argv[8] === '--repeat-recovery' && process.argv[9]==='--terminal-rejoin' && ['--profile-owned-worker','--repeat-empty-first-send'].includes(process.argv[10]))
    || (process.argv.length === 12 && preparedHooksProbe && preparedOriginAssociations && process.argv[5] === '--history-recovery' && process.argv[6] === '--restart-recovery' && process.argv[7] === '--post-recovery-prompts' && process.argv[8] === '--repeat-recovery' && process.argv[9]==='--terminal-rejoin' && process.argv[10]==='--repeat-empty-first-send' && process.argv[11]==='--profile-owned-worker')
    || (process.argv.length === 5 && windowsDirectHookProbe && process.argv[4] === "--skip-ancestry")),
  "usage: hosted-hook-denial-canary.mjs /absolute/path/to/codex [--prepared-memory-checkpoints --origin-associations --history-recovery] [--prepared-interrupt-scope --origin-associations --history-recovery] [--prepared-component-resources --origin-associations --history-recovery] [--prepared-source-composition --origin-associations --history-recovery] [--prepared-active-interrupt --origin-associations --history-recovery] [--prepared-hook-fault=CASE --origin-associations --history-recovery [--cold-reinspect|--concurrent-rejection]] [--prepared-context-budget-overflow --origin-associations --history-recovery] [--prepared-startup-hook-collision --origin-associations --history-recovery] [--prepared-hooks-cli [--origin-associations [--history-recovery [--restart-recovery [--post-recovery-prompts [--repeat-recovery [--terminal-rejoin [--profile-owned-worker|--repeat-empty-first-send]]]]]]]|--poll-stress|--probe-goal-tool|--probe-callback-outage|--mcp-hook|--mcp-hook-missing-tool|--managed-session|--managed-session-ui|--managed-session-ui-observe|--managed-session-ui-mcp|--managed-session-direct-hook [--skip-ancestry]]");
  if (preparedHooksProbe) {
    assert.equal(process.platform,'linux','native.prepared-linux-tuple-only');
    assert.equal(expectedVersion,'codex-cli 0.162.0-alpha.17.2','native.prepared-successor-version-required');
    preparedExecutableIdentity=verifyInstalledSuccessorExecutable({command:binary,expected_codex_version:expectedVersion});
    assert.equal(preparedExecutableIdentity.ok,true);
    selectedPreparedPlan = JSON.parse(readFileSync(resolve(packageRoot,'../dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json'),'utf8'));
    assert.equal(selectedPreparedPlan.feature_obligations.length,35); assert.equal(selectedPreparedPlan.unresolved_decisions.length,11);
    assert.equal(selectedPreparedPlan.source_refs.length,12);
    const profile = JSON.parse(readFileSync(resolve(packageRoot,'profiles/repository-codex-0162-alpha17.candidate.json'),'utf8'));
    assert.equal(profile.protocol_binding.observed_codex_version,expectedVersion);
    assert.equal(profile.context_projection.max_inline_bytes,32768);
    // Disposable explicit source selection, not a promoted/default profile;
    // unchanged source/protocol pins still have to pass the existing loader.
    profile.context_projection.lossless_delivery_projection = true;
    selectedPreparedProfile = join(scratch,'prepared-profile.json');
    writeFileSync(selectedPreparedProfile,JSON.stringify(profile),{mode:0o600});
    if(preparedSourceComposition){
      preparedCompositionBefore=capturePreparedSourceComposition({selected_profile_bytes:readFileSync(selectedPreparedProfile),
        executable_identity:preparedExecutableIdentity,owner_text_canary_arguments:preparedOwnerText?process.argv.slice(3):null});
      preparedCompositionArtifact=persistPreparedSourceComposition(preparedCompositionBefore);
    }
    installPreparedInterruptionDiagnostic(()=>({retained_scratch:scratch,provider_requests:providerRequests.length,
      prepared_stage:preparedNativeStage,recovery_stage:preparedRecoveryStage,manager_pid:managed?.pid??null,
      native_provider_frames:preparedProviderFrames.map(row=>({model_entry_receipt_digest:row.model_entry_receipt_digest,
        physical_selected_and_hook_bytes:row.physical_selected_and_hook_bytes}))}));
  }
  assert.ok(!windowsDirectHookProbe || process.platform === "win32", "native.windows-direct-hook-probe-only");
  if (process.env.ARE_MANAGED_CANARY_PACKAGE_ROOT) {
    assert.equal((managedUiMcpProbe && process.platform === "win32")
      || (managedUiObserveProbe && process.platform === "linux"), true,
      "native.package-runtime-only-for-bounded-managed-ui-probes");
    const companionRoot = dirname(resolve(process.env.ARE_MANAGED_CANARY_COMPANION));
    assert.equal(packageRoot, resolve(companionRoot,
      process.platform === "win32"
        ? "are/cyberAlchemy-v2/implementation/agent-reasoning-engine/packages/codex-app-server-wrapper"
        : "../are/cyberAlchemy-v2/implementation/agent-reasoning-engine/packages/codex-app-server-wrapper"),
    "native.package-runtime-not-adjacent-to-companion");
    assert.equal(process.execPath.toLowerCase(), resolve(companionRoot,
      process.platform === "win32" ? "node/node.exe" : "../node/bin/node").toLowerCase(),
      "native.package-node-not-adjacent-to-companion");
    assert.ok(existsSync(resolve(packageRoot, "bin/are-managed-session.mjs")),
      "native.package-manager-missing");
  }
  const version = spawnSync(binary, ["--version"], {encoding: "utf8", timeout: 5000,env:nativeEnvironment});
  assert.equal(version.status, 0);
  assert.equal(version.stdout.trim(), expectedVersion, "native.exact-version");
  mkdirSync(configRoot, {mode: 0o700});
  if (managedUiProbe) {
    assert.ok(["linux", "win32"].includes(process.platform) && process.env.ARE_MANAGED_CANARY_COMPANION
      && existsSync(process.env.ARE_MANAGED_CANARY_COMPANION), "native.managed-ui-companion-required");
    if (process.platform === "linux") mkdirSync(join(scratch, "runtime"), {mode: 0o700});
    else managedUiInspectorPort = await freeLoopbackPort();
  }
  const callback = join(scratch, "capture-callback.mjs");
  writeFileSync(callback, "import {appendFileSync,fstatSync,unlinkSync} from 'node:fs';\n"
    + "import {spawnSync} from 'node:child_process';\n"
    + "const progress=" + JSON.stringify(join(scratch, "callback-progress.jsonl")) + ";const mark=value=>appendFileSync(progress,JSON.stringify(value)+'\\n');\n"
    + "appendFileSync(" + JSON.stringify(join(scratch, "callback-entry.log")) + ",'started\\n');\n"
    + "if(process.platform==='win32'){let kind='unknown',error=null;try{const stat=fstatSync(0);kind=stat.isFIFO()?'pipe':stat.isFile()?'file':stat.isCharacterDevice()?'character':'other'}catch(cause){error=cause.code??'unknown'}mark({phase:'stdin-handle',kind,error,is_tty:process.stdin.isTTY===true})}\n"
    + (windowsAncestryProbe ? "if(process.platform==='win32'){const script=" + JSON.stringify(windowsAncestryScript)
    + ".replace('__PPID__',String(process.ppid));const probe=spawnSync('powershell.exe',"
    + "['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],"
    + "{encoding:'utf8',timeout:3000,windowsHide:true});let rows=[];try{rows=JSON.parse(probe.stdout??'[]')}catch{}"
    + ";mark({phase:'ancestry',probe_exit:probe.status??null,probe_error:probe.error?.code??null,"
    + "process_names:Array.isArray(rows)?rows.map(row=>row.name??null):[]})}\n" : "")
    + "let raw='';let event=null;let bytes=0;const chunks=[];const timer=setTimeout(()=>process.stdin.destroy(new Error('hook-input-timeout')),10000);\n"
    + "try{for await(const chunk of process.stdin){bytes+=chunk.length;mark({phase:'chunk',bytes:chunk.length,total:bytes});if(bytes>2097152)throw new Error('hook-input-too-large');chunks.push(chunk);raw=Buffer.concat(chunks).toString('utf8');try{event=JSON.parse(raw);mark({phase:'parsed',name:event.hook_event_name??null});break}catch(error){if(!(error instanceof SyntaxError))throw error}}}finally{clearTimeout(timer)};if(!event)throw new Error('hook-input-incomplete');\n"
    + "const run=spawnSync(process.execPath,[" + JSON.stringify(resolve(productRoot, "bin/are-hook-callback.mjs")) + ","
    + JSON.stringify(hookPath) + ",'--fail-closed-tools'],{input:raw,encoding:'utf8',timeout:10000,maxBuffer:2097152});\n"
    + "mark({phase:'runner-returned',status:run.status??null});\n"
    + "appendFileSync(" + JSON.stringify(join(scratch, "callbacks.jsonl")) + ",JSON.stringify({event,status:run.status,output:run.stdout,error:run.stderr})+'\\n');\n"
    + (callbackOutageProbe ? "if(event.hook_event_name==='UserPromptSubmit'&&run.status===0)unlinkSync(" + JSON.stringify(hookPath) + ");\n" : "")
    + "process.stdout.write(run.stdout??'');process.stderr.write(run.stderr??'');process.exitCode=run.status??1;\n", {mode: 0o600});
  const command = quote(process.execPath) + " " + quote(callback);
  const windowsCommand = `${process.execPath} ${callback}`;
  if (process.platform === "win32" && (/\s/.test(process.execPath) || /\s/.test(callback))) {
    throw new Error("native.windows-hook-fixture-path-contains-space");
  }
  const windowsBatch = join(scratch, "capture-callback.cmd");
  if (process.platform === "win32") writeFileSync(windowsBatch,
    `@echo off\r\n${windowsCommand}\r\nexit /b %errorlevel%\r\n`, {mode: 0o600});
  const windowsPowerShell = join(scratch, "capture-callback.ps1");
  if (process.platform === "win32") writeFileSync(windowsPowerShell,
    `$ErrorActionPreference = 'Stop'\r\n`
    + `$OutputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\r\n`
    + `$reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)\r\n`
    + `$raw = $reader.ReadToEnd()\r\n`
    + `$raw | & ${windowsCommand}\r\n`
    + `exit $LASTEXITCODE\r\n`, {mode: 0o600});
  if (process.platform === "win32" && !mcpHookProbe && !managedUiObserveProbe) {
    const controlInput = JSON.stringify({hook_event_name: "UserPromptSubmit",
      session_id: "shell-control", turn_id: "shell-control"});
    const controlProgressPath = join(scratch, "callback-progress.jsonl");
    const clearControl = () => {
      for (const file of ["callback-entry.log", "callback-progress.jsonl", "callbacks.jsonl"]) {
        rmSync(join(scratch, file), {force: true});
      }
    };
    const runControl = (program, args, options = {}) => {
      const control = spawnSync(program, args, {input: controlInput, cwd: checkoutRoot,
        encoding: "utf8", timeout: 5000, ...options});
      const progress = existsSync(controlProgressPath)
        ? readFileSync(controlProgressPath, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
      const result = {exit_code: control.status, error: control.error?.code ?? null,
        chunk_seen: progress.some(row => row.phase === "chunk"),
        parsed: progress.some(row => row.phase === "parsed")};
      clearControl();
      return result;
    };
    windowsShellInputControl = {
      cmd: runControl("cmd.exe", ["/C", `"cmd.exe /c ${windowsBatch}"`],
        {windowsVerbatimArguments: true}),
      powershell: runControl("powershell.exe", ["-NoProfile", "-Command", `cmd.exe /c ${windowsBatch}`]),
      powershell_forwarded: runControl("powershell.exe", ["-NoProfile", "-Command",
        `$input | & ${windowsCommand}`]),
      powershell_raw_stream: runControl("powershell.exe", ["-NoProfile", "-Command",
        `& ${windowsPowerShell}`]),
    };
  }
  const hooks = mcpHookProbe ? hostedMcpHookProfile().hooks
    : Object.fromEntries(["UserPromptSubmit", "PreToolUse", "Stop"].map(name => [name,
    [{hooks: [{type: "command", command,
      ...(process.platform === "win32" ? {commandWindows: windowsDirectHookProbe
        ? windowsCommand : `cmd.exe /c ${windowsBatch}`} : {}), timeout: 15}]}]]));
  writeFileSync(join(configRoot, "hooks.json"), JSON.stringify({hooks}), {mode: 0o600});
  provider = createServer(async (request, response) => {
    try {
      assert.equal(request.method, "POST");
      assert.ok(request.url.endsWith("/responses"));
      const chunks = []; let bytes = 0;
      for await (const chunk of request) { bytes += chunk.length; assert.ok(bytes <= 2 * 1024 * 1024); chunks.push(chunk); }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      providerRequests.push(body);
      assert.ok(providerRequests.length <= (preparedPostRecoveryPrompts ? 4 : 2), "native.unexpected-provider-retry");
      let output;
      if (preparedHooksProbe) {
        const privateRecord=JSON.parse(readFileSync(join(scratch,'client-state.json'),'utf8'));
        preparedProviderEntries.push(requirePreparedProviderEntry(privateRecord,
          threadId,(providerRequests.length - 1) % 2 + 1,{acknowledged_admission:true,retiring_admission:true,origin_associations:preparedOriginAssociations,
            continuation_epoch_digest:preparedContinuationEpochs.get(threadId)??null}));
        const current=privateRecord.pending_turn??privateRecord.last_turn_result;
        const journalPath=join(scratch,'sessions.jsonl');
        assert.ok(statSync(journalPath).size<=8*1024*1024,'native.provider-journal-bound');
        const receipts=readFileSync(journalPath,'utf8').trim().split('\n').map(JSON.parse)
          .filter(row=>row.event_kind==='model-entry-verified' && row.content.receipt.request_binding_digest===current.request_binding_digest)
          .map(row=>row.content.receipt);
        assert.equal(receipts.length,1,'native.provider-unique-current-receipt');
        const ledgerDirectory=join(scratch,'reasoning-state'),files=readdirSync(ledgerDirectory).filter(name=>name.endsWith('.jsonl'));
        assert.ok(files.length>0 && files.length<=32,'native.provider-ledger-count-bound');
        const states=[];
        let ledgerBytes=0;
        for(const name of files){
          ledgerBytes+=statSync(join(ledgerDirectory,name)).size;
          assert.ok(ledgerBytes<=64*1024*1024,'native.provider-ledger-byte-bound');
          const log=verifyReasoningStateLog(join(ledgerDirectory,name));
          assert.equal(log.ok,true,'native.provider-ledger-integrity');
          for(const row of log.value.records)if(row.record_kind==='reasoning-state-event'
            && row.value.event_kind==='semantic-turn-state-prepared' && row.value.content.state_digest===receipts[0].semantic_state_digest)
            states.push(row.value.content.state);
        }
        assert.equal(states.length,1,'native.provider-unique-current-state');
        if(preparedOwnerText){
          assert.equal(states[0].context_delivery_representation,'owner-text/v1','native.owner-text-selection-required');
          assert.equal(states[0].context_delivery_binding?.schema_version,'are.context-delivery-binding/v4','native.owner-text-binding-required');
        }
        const consumed=current.prompt_admission??privateRecord.continuation_handoffs.find(row=>row.thread_id===threadId
          && row.status==='consumed' && row.terminal===null)?.admission;
        preparedProviderFrames.push(requirePreparedProviderFrames(body,{state:states[0],receipt:receipts[0],thread_id:threadId,
          native_turn_id:consumed?.native_turn_id,selected_plan:selectedPreparedPlan}));
        output = {type:'message',text:`ARE_PREPARED_CLI_${providerRequests.length}_OK`};
      } else if (providerRequests.length === 1 && managedUiObserveProbe) {
        output = {type: "message", text: "ARE_MANAGED_UI_READ_ONLY_OK"};
      } else if (providerRequests.length === 1) {
        const tool = body.tools?.find(item => item.type === "function" && (goalToolProbe
          ? item.name === "create_goal" : ["exec_command", "shell_command", "shell"].includes(item.name)));
        assert.ok(tool, goalToolProbe ? "native.goal-tool-unavailable" : "native.shell-tool-unavailable");
        const commandText = process.platform === "win32" ? "echo ARE_HOSTED_TOOL_OK" : "printf '%s' ARE_HOSTED_TOOL_ OK";
        const args = goalToolProbe ? {objective: "Disposable ARE hook boundary probe; no user task."}
          : tool.name === "exec_command" ? {cmd: commandText, max_output_tokens: 64, yield_time_ms: 1000}
            : tool.name === "shell_command" ? {command: commandText}
              : {command: process.platform === "win32" ? ["cmd.exe", "/d", "/c", commandText] : ["/bin/sh", "-c", commandText]};
        output = {type: "function_call", name: tool.name, arguments: args};
      } else {
        const toolOutput = body.input?.find(item => item.type === "function_call_output" && item.call_id === "are_hosted_tool_1");
        assert.ok(toolOutput, "native.tool-result-missing");
        toolResult = JSON.stringify(toolOutput.output);
        if (!goalToolProbe && mcpHookProbe) {
          assert.match(toolResult, /Command blocked by PreToolUse hook:/,
            "native.mcp-hook-denial-not-enforced");
          assert.ok(!toolResult.includes("Output:\\nARE_HOSTED_TOOL_OK")
            && !toolResult.includes("Output:\\r\\nARE_HOSTED_TOOL_OK"), "native.denied-tool-executed");
        } else if (!goalToolProbe) assert.ok(!toolResult.includes("ARE_HOSTED_TOOL_OK"), "native.denied-tool-executed");
        output = {type: "message", text: "ARE_HOSTED_DENIAL_OK"};
      }
      if(preparedActiveInterrupt){
        assert.equal(providerRequests.length,1,'native.active-interrupt-provider-retry-forbidden');
        assert.equal(preparedHeldProvider,null,'native.active-interrupt-single-stream-required');
        preparedHeldProvider=holdPreparedProviderResponse(response);return;
      }
      response.writeHead(200, {"content-type": "text/event-stream"});
      response.end(events("resp_hosted_" + providerRequests.length, output));
    } catch (error) {
      providerFailure = error.message;
      response.writeHead(500); response.end("private fixture rejected request");
    }
  });
  await new Promise(resolveListen => provider.listen(0, "127.0.0.1", resolveListen));
  const endpoint = "http://127.0.0.1:" + provider.address().port + "/v1";
  writeFileSync(join(configRoot, "config.toml"), "model_provider = \"are_fixture\"\nmodel = \"are-fixture\"\n"
    + (preparedHooksProbe ? 'web_search = "disabled"\n' : '')
    + "[model_providers.are_fixture]\nname = \"ARE private hosted hook fixture\"\nbase_url = " + JSON.stringify(endpoint)
    + "\nwire_api = \"responses\"\nrequires_openai_auth = false\nrequest_max_retries = 0\nstream_max_retries = 0\n"
    + "[features]\ncodex_hooks = true\nremote_plugin = false\nplugins = false\n"
    + (preparedHooksProbe ? 'shell_tool = false\nunified_exec = false\napps = false\nmulti_agent = false\ngoals = false\n' : '')
    + "[projects." + JSON.stringify(checkoutRoot) + "]\ntrust_level = \"trusted\"\n"
    + (mcpHookProbe ? "[mcp_servers.are_hosted_hook_relay]\ncommand = " + JSON.stringify(process.execPath)
      + "\nargs = " + JSON.stringify(mcpToolMissingProbe
        ? [resolve(packageRoot, "scripts/fixtures/mcp-hook-transport-server.mjs"), "missing-tool",
          join(scratch, "unused-mcp-tool.jsonl")]
        : [resolve(productRoot, "packages/are-mcp-server/bin/are-hook-mcp-server.mjs"),
          "--connection-file", hookPath,...(preparedHooksProbe ? ['--fail-closed-bound-prompts'] : [])])
      + "\nrequired = true\nstartup_timeout_sec = 10\ntool_timeout_sec = 30\n"
      + (preparedHooksProbe ? 'enabled = true\nenvironment_id = "local"\nenabled_tools = ["are_hook_observe"]\n' : 'default_tools_approval_mode = "auto"\n') : ""), {mode: 0o600});
  await discoverAndTrustHooks();
  let startupFaultIdentity=null;
  const fileIdentity=path=>{const s=lstatSync(path,{bigint:true});
    assert.ok(s.isFile() && !s.isSymbolicLink() && s.nlink===1n && s.uid===BigInt(process.getuid())
      && (Number(s.mode)&0o077)===0,'native.startup-fault-private-file-required');return Object.fromEntries(
    ['dev','ino','mode','uid','nlink','size'].map(key=>[key,String(s[key])]))};
  if(preparedStartupFault){
    writeFileSync(hookPath,PREPARED_STARTUP_COLLISION_BYTES,{mode:0o600,flag:'wx'});
    startupFaultIdentity=fileIdentity(hookPath);
  }
  let gatewayReady;
  if (managedSessionProbe) {
    const managedArgs = [process.platform === "win32"
      ? resolve(packageRoot, "bin/are-managed-session.mjs") : resolve(productRoot, "bin/are.mjs"),
      ...(process.platform === "win32" ? [] : ["managed-session"]),
      "--config", selectedPreparedProfile ?? resolve(packageRoot, "profiles/interaction-learning-canary-v1.json"),
      "--repository-root", repositoryRoot, "--codex-command", binary,
      "--state-dir", scratch, "--cwd", checkoutRoot, "--hook-bridge",
      ...(mcpHookProbe ? ["--require-mcp-hook-relay"] : []),
      ...(preparedHooksProbe ? preparedCanaryManagedArgs(configRoot,
        resolve(packageRoot,'../dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json'),{acknowledged_admission:true,retiring_admission:true,origin_associations:preparedOriginAssociations,owner_text_context:preparedOwnerText}) : []),
      ...(preparedHistoryRecovery ? ['--hook-history-recovery'] : []),
      ...(process.platform === "win32" ? ["--probe-unverified-windows-hooks"] : [])];
    if (preparedRestartRecovery || preparedColdFault) preparedManagedArgs = [...managedArgs];
    if (managedUiProbe) managedArgs.push("--companion-command", process.env.ARE_MANAGED_CANARY_COMPANION);
    const managedRun = childProcess(process.execPath, managedArgs,
    {...nativeEnvironment, HOME: preparedHooksProbe || managedUiProbe ? scratch : process.env.HOME, CODEX_HOME: configRoot,
      ARE_INTEGRATION_TEST_MODE: "1",
      ...(managedUiProbe ? {ARE_COMPANION_NODE: process.execPath,
        ARE_COMPANION_ENTRY: resolve(productRoot, "bin/are.mjs"),
        ARE_COMPANION_PREFERENCES_PATH: join(scratch, "companion.json"),
        ...(process.platform === "win32"
          ? {WEBVIEW2_USER_DATA_FOLDER: join(scratch, "webview2"),
            WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-address=127.0.0.1 --remote-debugging-port=${managedUiInspectorPort}`}
          : {XDG_RUNTIME_DIR: join(scratch, "runtime"), GDK_BACKEND: "x11",
            WEBKIT_DISABLE_COMPOSITING_MODE: "1",
            WEBKIT_INSPECTOR_HTTP_SERVER: process.env.ARE_LINUX_UI_INSPECTOR_SERVER ?? "127.0.0.1:19723"})} : {})});
    managed = managedRun.child; gatewayDiagnostics = managedRun.diagnostics;
    if(preparedStartupFault){
      let faultStdout='';managed.stdout.on('data',chunk=>{
        if(faultStdout.length<=8192)faultStdout=(faultStdout+chunk).slice(0,8193);
      });
      await new Promise((done,fail)=>{
        const timer=setTimeout(()=>fail(Error('native.startup-fault-observation-deadline')),45000);
        managed.once('close',()=>{clearTimeout(timer);done();});
        managed.once('error',()=>{clearTimeout(timer);fail(Error('native.startup-fault-spawn-failed'));});
      });
      await assert.rejects(closePreparedCanaryManager(managed),/manager-stop-unconfirmed/);
      const closure=preparedCanaryCleanupObservation(managed);
      const log=readFileSync(join(scratch,'sessions.jsonl'),'utf8');
      assert.ok(log.endsWith('\n') && Buffer.byteLength(log)<=262144,'native.startup-fault-bounded-journal-required');
      const qualified=qualifyPreparedStartupCollision({stdout:faultStdout,stderr:gatewayDiagnostics(),
        exit_code:managed.exitCode,signal:managed.signalCode,provider_requests:providerRequests.length,closure,manager_pid:managed.pid,
        events:log.trim().split('\n').map(JSON.parse),private_record:JSON.parse(readFileSync(join(scratch,'client-state.json'),'utf8')),
        boot_id:readFileSync('/proc/sys/kernel/random/boot_id','utf8').trim(),expected_version:expectedVersion,
        hook_before:startupFaultIdentity,hook_after:fileIdentity(hookPath),hook_bytes:readFileSync(hookPath,'utf8'),
        selected_plan:selectedPreparedPlan});
      preparedReport={...qualified,host_version:version.stdout.trim(),host_sha256:preparedExecutableIdentity.observed_sha256,
        profile_sha256:sha256(readFileSync(selectedPreparedProfile)),
        selected_plan_sha256:sha256(readFileSync(resolve(packageRoot,'../dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json')))};
      managed=null;
    }else{
    ready = await waitReadyFromStdout(managed, "are.managed-session-ready/v1", gatewayDiagnostics);
    if (preparedHistoryRecovery) {
      assert.equal(ready.owned_worker_mode, 'co-located-history/v1');
      assert.deepEqual(ready.history_recovery, {mode: 'ordinary', admitted: true, authority_effect: 'none'});
    }
    token = new URL(ready.launch_url).hash.slice("#token=".length);
    assert.match(token, /^[A-Za-z0-9_-]{32,128}$/);
    ready.url = ready.launch_url.split("#")[0];
    gatewayReady = {observed_backend_version: ready.observed_backend_version};
    }
  } else {
    const gatewayRun = childProcess(process.execPath, [resolve(packageRoot, "bin/are-codex-gateway.mjs"),
      "--development-live", "--config", resolve(packageRoot, "profiles/interaction-learning-canary-v1.json"),
      "--repository-root", repositoryRoot, "--listen", socketPath, "--backend", "direct-stdio",
      "--codex-command", binary, "--session-store", join(scratch, "sessions.jsonl"),
      "--reasoning-state-dir", join(scratch, "reasoning-state")], {...process.env, CODEX_HOME: configRoot});
    gateway = gatewayRun.child; gatewayDiagnostics = gatewayRun.diagnostics;
    gatewayReady = await waitReady(gateway, "are.gateway-ready/v1", gatewayDiagnostics);
    const clientRun = childProcess(process.execPath, [resolve(packageRoot, "bin/are-codex-windows-client.mjs"),
      "--socket", socketPath, "--repository-root", repositoryRoot, "--cwd", checkoutRoot,
      "--state-file", join(scratch, "client-state.json"), "--hook-connection-file", hookPath,
      "--port", "0", "--token", token,
      ...(process.platform === "win32" ? ["--probe-unverified-windows-hooks"] : [])],
      {...process.env, ARE_INTEGRATION_TEST_MODE: "1"});
    client = clientRun.child; clientDiagnostics = clientRun.diagnostics;
    ready = await waitReady(client, "are.codex-windows-client-ready/v1", clientDiagnostics);
  }
  if(!preparedStartupFault){
  const started = await api("POST", "api/threads", {cwd: checkoutRoot, requestKey: "thread:" + randomUUID()});
  threadId = started.thread.id;
  if(preparedActiveInterrupt){
    const initial=preparedCanaryInitialInput(selectedPreparedPlan),requestKey='prepared-initial:'+randomUUID();
    const requestInterrupt=async(id,turn)=>{const response=await fetch(new URL('api/turns/interrupt',ready.url),{
      method:'POST',signal:AbortSignal.timeout(30000),headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify({threadId:id,turnId:turn})});return {status:response.status,response:await response.json()};};
    const otherThread=preparedInterruptScope?await api('POST','api/threads',{cwd:checkoutRoot,requestKey:'scope-other:'+randomUUID()}):null;
    const scopeProbe=preparedInterruptScope?createPreparedInterruptScopeProbe({thread_id:threadId,other_thread:otherThread.thread,
      read_runtime:id=>api('GET','api/threads/'+encodeURIComponent(id)+'/runtime'),request_interrupt:requestInterrupt,
      read_state:()=>readPreparedConcurrentState(scratch),provider_count:()=>providerRequests.length}):null;
    const observation=await runPreparedActiveInterrupt({thread_id:threadId,request_key:requestKey,
      scope_probe:scopeProbe,
      start_turn:()=>api('POST','api/turns',{threadId,requestKey,text:initial.raw_request,
        semanticAnchor:initial.semantic_anchor,requirements:initial.requirements}),
      on_started:id=>{turnId=id;},observe_provider:()=>preparedHeldProvider?.inspect()??null,
      read_runtime:()=>api('GET','api/threads/'+encodeURIComponent(threadId)+'/runtime'),
      request_interrupt:requestInterrupt,
      wait_completed:async()=>{nativeCompletion=await waitForNativeCompletion();return nativeCompletion;}});
    assert.equal(providerFailure,null,'native.active-interrupt-provider-failure');
    const stoppedManager=managed;await stopManaged();const closure=preparedCanaryCleanupObservation(stoppedManager);managed=null;
    const facts=readPreparedFaultFinalState(scratch,selectedPreparedPlan,threadId,providerRequests.length);
    preparedReport={...qualifyPreparedActiveInterrupt({...facts,observation,provider_entries:preparedProviderEntries,
      provider_frames:preparedProviderFrames,closure}),host_version:version.stdout.trim(),host_sha256:preparedExecutableIdentity.observed_sha256,
      profile_sha256:sha256(readFileSync(selectedPreparedProfile)),declared_obligations:35,open_decisions:11,selected_source_count:12};
    if(scopeProbe)preparedReport={...preparedReport,fixture_variant:'owned-interrupt-scope/v1',interrupt_scope:scopeProbe.finish()};
    if(preparedRestartRecovery){
      preparedReport.interrupted_cold_rejoins=[];
      for(const mode of ['ordinary','held-reconnected']){
      const before=facts.private_record,retained=digestValue({accepted:before.accepted_turns,origins:before.source_origins,handoffs:before.continuation_handoffs});
      const run=childProcess(process.execPath,preparedManagedArgs,nativeEnvironment);managed=run.child;gatewayDiagnostics=run.diagnostics;
      ready=await waitReadyFromStdout(managed,'are.managed-session-ready/v1',gatewayDiagnostics);
      assert.equal(ready.history_recovery?.admitted,true,'native.interrupted-restart-actual-history-admission-required');
      assert.equal(ready.history_recovery.mode,mode,'native.interrupted-restart-exact-mode-required');
      token=new URL(ready.launch_url).hash.slice('#token='.length);ready.url=ready.launch_url.split('#')[0];
      const resumed=await api('POST','api/threads/resume',{threadId,requestKey:'interrupted-rejoin:'+randomUUID()});
      assert.equal(resumed.thread.id,threadId,'native.interrupted-rejoin-original-thread-required');
      const runtime=await api('GET','api/threads/'+encodeURIComponent(threadId)+'/runtime');
      assert.ok(runtime.disposition==='idle' && runtime.turn_status==='interrupted','native.interrupted-restart-terminal-required');
      const after=JSON.parse(readFileSync(join(scratch,'client-state.json'),'utf8'));
      assert.equal(verifyQualifiedHistoryRecoveryRecord(after),true,'native.interrupted-restart-private-integrity-required');
      assert.equal(digestValue({accepted:after.accepted_turns,origins:after.source_origins,handoffs:after.continuation_handoffs}),retained,
        'native.interrupted-restart-original-history-required');
      assert.ok(after.pending_turn===null && after.pending_acknowledgement===null && after.history_qualifications.length>0,
        'native.interrupted-restart-no-replay-or-reset');
      assert.equal(providerRequests.length,1,'native.interrupted-restart-no-provider-entry');
      assert.equal(providerFailure,null,'native.interrupted-restart-provider-failure');
      preparedReport.interrupted_cold_rejoins.push({verified:true,mode:ready.history_recovery.mode,native_terminal_status:runtime.turn_status,
        original_accepted_history_retained:true,history_qualifications:after.history_qualifications.length,
        no_prompt_replay:true,additional_provider_requests:0,authority_effect:'none'});
      await stopManaged();managed=null;
      }
    }
  }else if(preparedHookFault){
    const requestKey='prepared-fault:'+randomUUID();
    let faultFacts=null,concurrentProbe=null;
    const result=await runPreparedHookFault({case_name:preparedHookFault,scratch,hook_path:hookPath,config_root:configRoot,
      manager:managed,binary,thread_id:threadId,request_key:requestKey,selected_plan:selectedPreparedPlan,
      on_observation:record=>{assert.ok(preparedFaultObservations.length<8);preparedFaultObservations.push(record);},
      ...(preparedConcurrentFault?{on_pending:async()=>{
        concurrentProbe=await runPreparedConcurrentRejection({manager:managed,scratch,thread_id:threadId,request_key:requestKey,
          provider_requests:()=>providerRequests.length,request_turn:async(index,key)=>{
            const input=preparedCanaryInitialInput(selectedPreparedPlan);
            const response=await fetch(new URL('api/turns',ready.url),{method:'POST',signal:AbortSignal.timeout(30000),
              headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({threadId,requestKey:key,
                text:input.raw_request,semanticAnchor:input.semantic_anchor,requirements:input.requirements})});
            return {status:response.status,response:await response.json()};}});
      }}:{}),
      request_turn:async(input,signal)=>{
        const response=await fetch(new URL('api/turns',ready.url),{method:'POST',signal:AbortSignal.any([signal,AbortSignal.timeout(30000)]),
          headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({threadId,requestKey,
            text:input.raw_request,semanticAnchor:input.semantic_anchor,requirements:input.requirements})});
        return {status:response.status,response:await response.json()};},
      read_final:()=>{faultFacts=readPreparedFaultFinalState(scratch,selectedPreparedPlan,threadId,providerRequests.length);return faultFacts;}});
    assert.equal(providerFailure,null,'native.hook-fault-unexpected-provider-attempt');
    preparedReport={...result,host_version:version.stdout.trim(),host_sha256:preparedExecutableIdentity.observed_sha256,
      profile_sha256:sha256(readFileSync(selectedPreparedProfile)),declared_obligations:35,open_decisions:11,selected_source_count:12};
    if(preparedConcurrentFault)preparedReport.concurrent_rejection=verifyPreparedConcurrentShutdown(concurrentProbe);
    preparedCleanup={manager_exit_observed:true,manager_exit_verified:result.process_closure_observation.manager_exit_code===0,
      manager_exit_code:result.process_closure_observation.manager_exit_code,observed_owned_processes:result.process_closure_observation.observed_owned_processes,
      observed_owned_processes_closed:true};preparedCleanups.push(preparedCleanup);managed=null;
    if(preparedColdFault){
      const cold=await runPreparedColdFaultReinspection({case_name:preparedHookFault,scratch,before:faultFacts,
        provider_requests:()=>providerRequests.length,launch:()=>{
          const run=childProcess(process.execPath,preparedManagedArgs,nativeEnvironment);
          managed=run.child;gatewayDiagnostics=run.diagnostics;return managed;}});
      preparedReport={...preparedReport,cold_reinspection:cold};
      preparedCleanup={manager_exit_observed:true,manager_exit_verified:false,manager_exit_code:cold.manager_exit_code,
        observed_owned_processes:cold.process_closure_observation.observed_owned_processes,observed_owned_processes_closed:true};
      preparedCleanups.push(preparedCleanup);managed=null;
      assert.equal(providerFailure,null,'native.cold-fault-unexpected-provider-attempt');
    }
  }else if(preparedBudgetFault){
    const initial=preparedBudgetCanaryInput(selectedPreparedPlan),requestKey='prepared-budget:'+randomUUID();
    const response=await fetch(new URL('api/turns',ready.url),{method:'POST',signal:AbortSignal.timeout(30000),
      headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify({threadId,requestKey,text:initial.raw_request,semanticAnchor:initial.semantic_anchor,requirements:initial.requirements})});
    const result=await response.json();
    assert.equal(response.status,409,'native.budget-fault-expected-rejection:'+JSON.stringify(result));
    assert.equal(providerFailure,null,'native.budget-fault-provider-failure');
    await stopManaged();managed=null;assert.equal(existsSync(hookPath),false);
    const privateRecord=JSON.parse(readFileSync(join(scratch,'client-state.json'),'utf8'));
    const ledgerDirectory=join(scratch,'reasoning-state'),files=readdirSync(ledgerDirectory).filter(name=>name.endsWith('.jsonl'));
    assert.equal(files.length,1,'native.budget-fault-single-ledger-required');
    assert.ok(statSync(join(ledgerDirectory,files[0])).size<=64*1024*1024,'native.budget-fault-ledger-bound');
    const verified=verifyReasoningStateLog(join(ledgerDirectory,files[0]));assert.equal(verified.ok,true);
    const proof=requirePreparedPlanCheckpoint(verified.value.records,selectedPreparedPlan,threadId);
    const journalPath=join(scratch,'sessions.jsonl');assert.ok(statSync(journalPath).size<=8*1024*1024);
    const storeId=JSON.parse(readFileSync(journalPath,'utf8').split('\n',1)[0]).store_id;
    const journal=createFileGatewaySessionStore({path:journalPath,store_id:storeId});
    try{preparedReport={...qualifyPreparedBudgetRejection({status:response.status,response:result,private_record:privateRecord,
      session:journal.getSession('codex:human-chat'),plan_proof:proof,thread_id:threadId,request_key:requestKey,
      raw_request:initial.raw_request,provider_requests:providerRequests.length,cleanup:preparedCleanup}),
      host_version:version.stdout.trim(),host_sha256:preparedExecutableIdentity.observed_sha256,
      profile_sha256:sha256(readFileSync(selectedPreparedProfile)),declared_obligations:35,open_decisions:11,selected_source_count:12};}
    finally{journal.close();}
  } else if (preparedHooksProbe) {
    let recoveredFirstSendThreadId=null;
    const initialInput = preparedCanaryInitialInput(selectedPreparedPlan);
    if(preparedComponentResources)preparedComponentRun=beginPreparedComponentResources({manager:managed,ready,binary,
      source_composition:preparedCompositionBefore});
    if(preparedMemoryCheckpoints)preparedMemorySamples.push(capturePreparedMemoryCheckpoint(preparedComponentRun.roots,'before-turns'));
    const journey = await runPreparedHooksCliJourney({api,thread_id:threadId,cwd:checkoutRoot,
      ...initialInput,acknowledged_admission:true,retiring_admission:true,origin_associations:preparedOriginAssociations,
      request_key:'prepared-initial:'+randomUUID(),action_id:'prepared-next',authorization_ref:'user:separately-authorized-prepared-native-canary',
      before_continued:preparedTerminalRejoin?async()=>{
        const originalThreadId=threadId,prior=JSON.parse(readFileSync(join(scratch,'client-state.json'),'utf8'));
        const priorRoot=digestValue({accepted:prior.accepted_turns,origins:prior.source_origins,handoffs:prior.continuation_handoffs});
        await stopManaged();managed=null;assert.equal(existsSync(hookPath),false);
        for(const mode of ['ordinary','held-reconnected']){
          const run=childProcess(process.execPath,preparedManagedArgs,nativeEnvironment);managed=run.child;gatewayDiagnostics=run.diagnostics;
          ready=await waitReadyFromStdout(managed,'are.managed-session-ready/v1',gatewayDiagnostics);
          assert.deepEqual(ready.history_recovery,{mode,admitted:true,authority_effect:'none'});
          token=new URL(ready.launch_url).hash.slice('#token='.length);ready.url=ready.launch_url.split('#')[0];
          const restored=JSON.parse(readFileSync(join(scratch,'client-state.json'),'utf8'));
          assert.equal(digestValue({accepted:restored.accepted_turns,origins:restored.source_origins,handoffs:restored.continuation_handoffs}),priorRoot,
            'native.terminal-rejoin-original-history-required');
          if(mode==='ordinary'){await stopManaged();managed=null;assert.equal(existsSync(hookPath),false);}
        }
        const resumed=await api('POST','api/threads/resume',{threadId:originalThreadId,requestKey:'terminal-rejoin:'+randomUUID()});
        assert.equal(resumed.thread.id,originalThreadId,'native.terminal-rejoin-original-thread-required');
        assert.equal(providerRequests.length,1,'native.terminal-rejoin-no-model-entry');
        const events=readFileSync(join(scratch,'sessions.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
        const commit=events.filter(e=>e.event_kind==='held-normal-admitted').at(-1)?.content?.commit;
        const {acknowledgement_digest,...material}=commit??{};
        assert.equal(acknowledgement_digest,digestValue(material),'native.terminal-rejoin-current-commit-required');
        assert.match(commit.connection_epoch_digest,/^[a-f0-9]{64}$/);
        preparedContinuationEpochs.set(originalThreadId,commit.connection_epoch_digest);
        preparedTerminalRejoinReport={rejoin_verified:true,original_thread_ref:digestValue(originalThreadId),retained_history_verified:true,
          model_calls_during_rejoin:0,new_epoch_verified:true,authority_effect:'none'};
        return {connection_epoch_digest:commit.connection_epoch_digest};
      }:null,
      read_private:()=>JSON.parse(readFileSync(join(scratch,'client-state.json'),'utf8')),
      wait_completed:async nativeId=>{turnId=nativeId; nativeCompletion = await waitForNativeCompletion(); return nativeCompletion;}});
    assert.equal(providerFailure,null); assert.equal(providerRequests.length,2);
    assert.equal(preparedProviderEntries.length,2,'native.prepared-provider-entry-consumption-required');
    const ledgerDirectory = join(scratch,'reasoning-state');
    const ledgerFiles = readdirSync(ledgerDirectory).filter(name=>name.endsWith('.jsonl'));
    assert.equal(ledgerFiles.length,1);
    const ledgerPath=join(ledgerDirectory,ledgerFiles[0]);
    assert.equal(verifyReasoningStateLog(ledgerPath).ok,true,'native.prepared-log-integrity-required');
    const records=readFileSync(ledgerPath,'utf8').trim().split('\n').map(line=>JSON.parse(line));
    const planProof=requirePreparedPlanCheckpoint(records,selectedPreparedPlan,threadId);
    const receipts=readFileSync(join(scratch,'sessions.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line))
      .filter(row=>row.event_kind==='model-entry-verified').map(row=>row.content.receipt);
    assert.equal(receipts.length,2,'native.prepared-model-entry-receipts-required');
    for(const receipt of receipts) {
      assert.ok(planProof.plan_context_digests.includes(receipt.plan_context_digest),'native.prepared-receipt-plan-checkpoint-mismatch');
      assert.equal(receipt.objective_id_digest,journey.native_objective_ref,'native.prepared-actual-objective-mismatch');
    }
    if(preparedRestartRecovery && preparedPostRecoveryPrompts){
      const empty=await api('POST','api/threads',{cwd:checkoutRoot,requestKey:'pre-recovery-empty:'+randomUUID()});
      assert.equal(empty.thread.name,EMPTY_THREAD_NAME,'native.first-send-empty-naming-required');
      assert.equal(empty.thread.turns.length,0,'native.first-send-empty-zero-turns-required');
      recoveredFirstSendThreadId=empty.thread.id;
      assert.equal(providerRequests.length,2,'native.first-send-empty-no-model-entry');
    }
    if(preparedComponentRun)preparedComponentReport=await finishPreparedComponentResources(preparedComponentRun);
    if(preparedMemoryCheckpoints){
      preparedMemorySamples.push(capturePreparedMemoryCheckpoint(preparedComponentRun.roots,'after-turns'));
      await new Promise(done=>setTimeout(done,PREPARED_MEMORY_IDLE_MS));
      preparedMemorySamples.push(capturePreparedMemoryCheckpoint(preparedComponentRun.roots,'after-idle'));
      preparedMemoryReport=materializePreparedMemoryCheckpoints(preparedMemorySamples);
    }
    await stopManaged(); managed=null; assert.equal(existsSync(hookPath),false);
    if(preparedComponentReport)preparedComponentReport=verifyPreparedComponentResourceShutdown(preparedComponentReport);
    if (preparedRestartRecovery) {
      const before = JSON.parse(readFileSync(join(scratch, 'client-state.json'), 'utf8'));
      assert.equal(verifyQualifiedHistoryRecoveryRecord(before), true, 'native.restart-v12-required');
      const retained = digestValue({accepted: before.accepted_turns, origins: before.source_origins});
      const run = childProcess(process.execPath, preparedManagedArgs, nativeEnvironment);
      managed = run.child; gatewayDiagnostics = run.diagnostics;
      ready = await waitReadyFromStdout(managed, 'are.managed-session-ready/v1', gatewayDiagnostics);
      assert.equal(ready.owned_worker_mode, 'co-located-history/v1');
      assert.equal(ready.history_recovery.admitted, true);
      token = new URL(ready.launch_url).hash.slice('#token='.length);
      ready.url = ready.launch_url.split('#')[0];
      const after = JSON.parse(readFileSync(join(scratch, 'client-state.json'), 'utf8'));
      assert.equal(verifyQualifiedHistoryRecoveryRecord(after), true, 'native.restart-v12-integrity-required');
      assert.equal(digestValue({accepted: after.accepted_turns, origins: after.source_origins}), retained,
        'native.restart-must-retain-accepted-and-origin-history');
      assert.ok(after.history_qualifications?.length > 0, 'native.restart-source-owned-qualification-required');
      await api('GET', 'api/state');
      assert.equal(providerRequests.length, 2, 'native.restart-no-hidden-model-request');
      preparedRestartReport = {mode: ready.history_recovery.mode, v12_verified: true, retained_history_verified: true,
        history_qualifications: after.history_qualifications.length, new_thread_created: false, model_calls: 0, authority_effect: 'none'};
      await stopManaged(); managed = null; assert.equal(existsSync(hookPath), false);
      // The first ordinary qualification leaves a durable reservation. A
      // second cold startup must take the actual held/SAME-child path, not
      // deserialize readiness or clear that reservation as a boolean flag.
      const heldRun = childProcess(process.execPath, preparedManagedArgs, nativeEnvironment);
      managed = heldRun.child; gatewayDiagnostics = heldRun.diagnostics;
      ready = await waitReadyFromStdout(managed, 'are.managed-session-ready/v1', gatewayDiagnostics);
      assert.equal(ready.owned_worker_mode, 'co-located-history/v1');
      assert.deepEqual(ready.history_recovery, {mode: 'held-reconnected', admitted: true, authority_effect: 'none'});
      token = new URL(ready.launch_url).hash.slice('#token='.length); ready.url = ready.launch_url.split('#')[0];
      const heldAfter = JSON.parse(readFileSync(join(scratch, 'client-state.json'), 'utf8'));
      assert.equal(verifyQualifiedHistoryRecoveryRecord(heldAfter), true, 'native.held-restart-v12-integrity-required');
      assert.equal(digestValue({accepted: heldAfter.accepted_turns, origins: heldAfter.source_origins}), retained,
        'native.held-restart-must-retain-accepted-and-origin-history');
      await api('GET', 'api/state');
      const created = await api('POST', 'api/threads', {cwd: checkoutRoot, requestKey: 'held-restart-thread:' + randomUUID()});
      assert.ok(created.thread.id && created.thread.id !== threadId, 'native.held-restart-new-thread-creation-required');
      assert.equal(providerRequests.length, 2, 'native.held-restart-no-hidden-model-request');
      let postRecoveryJourney = null;
      if (preparedPostRecoveryPrompts && preparedPairSchedule.post_held_pair) {
      assert.ok(recoveredFirstSendThreadId,'native.recovered-first-send-thread-required');
      const rejoined=await api('POST','api/threads/resume',{threadId:recoveredFirstSendThreadId,
        requestKey:'pre-recovery-empty-rejoin:'+randomUUID()});
      assert.equal(rejoined.thread.id,recoveredFirstSendThreadId,'native.recovered-first-send-rejoin-identity-required');
      assert.equal(providerRequests.length,2,'native.recovered-first-send-rejoin-no-model-entry');
      threadId = recoveredFirstSendThreadId;
      postRecoveryJourney = await runPreparedHooksCliJourney({api, thread_id: threadId, cwd: checkoutRoot,
        ...initialInput, acknowledged_admission: true, retiring_admission: true, origin_associations: true,
        request_key: 'prepared-recovered-initial:' + randomUUID(), action_id: 'prepared-recovered-next',
        authorization_ref: 'user:separately-authorized-prepared-native-canary',
        read_private: () => JSON.parse(readFileSync(join(scratch, 'client-state.json'), 'utf8')),
        wait_completed: async nativeId => {turnId = nativeId; nativeCompletion = await waitForNativeCompletion(); return nativeCompletion;}});
      assert.equal(providerRequests.length, 4, 'native.held-restart-two-owned-prompt-entries-required');
      assert.equal(preparedProviderEntries.length, 4, 'native.held-restart-consumption-required');
      assert.equal(providerFailure, null);
      }
      preparedHeldRestartReport = {mode: 'held-reconnected', v12_verified: true, retained_history_verified: true,
        history_qualifications: heldAfter.history_qualifications.length, new_thread_created: true,
        empty_thread_rejoin_first_prompt_verified:Boolean(recoveredFirstSendThreadId && postRecoveryJourney?.ok),
        post_recovery_journey: postRecoveryJourney, model_calls: postRecoveryJourney ? 2 : 0, authority_effect: 'none'};
      await stopManaged(); managed = null; assert.equal(existsSync(hookPath), false);
      const journalPath = join(scratch, 'sessions.jsonl');
      const journalStoreId = JSON.parse(readFileSync(journalPath, 'utf8').split('\n', 1)[0]).store_id;
      assert.equal(typeof journalStoreId, 'string', 'native.existing-journal-identity-required');
      const retainedJournal = createFileGatewaySessionStore({path: journalPath, store_id: journalStoreId});
      try {
        const session = retainedJournal.getSession('codex:human-chat'), history = session?.private_root_writes ?? [];
        preparedRepeatBaseCycle=materializePrivateRootFrontier(session).completed_cycle_count;
        const privateRoot = JSON.parse(readFileSync(join(scratch, 'client-state.json'), 'utf8'));
        assert.ok(history.length > 0, 'native.actual-later-root-producer-required');
        assert.ok(history.every(row => row.commit), 'native.later-root-unknown-outcome-remains-held');
        assert.equal(validPrivateRootWriteHistory(history, session), true, 'native.later-root-chain-unverified');
        assert.equal(history.at(-1).intent.candidate_private_record_digest, privateRoot.record_digest,
          'native.later-root-chain-must-cover-current-private-root');
        assert.equal(history.at(-1).commit.private_commit_identity_digest,
          readCoverageFile(join(scratch, 'client-state.json'), 262144).identity, 'native.later-root-physical-identity-required');
        preparedHeldRestartReport.private_root_write_history = {known_writes: history.length,
          actual_producer_verified: true, cold_journal_replay_verified: true,
          current_content_and_physical_root_covered: true, next_cold_basis_admitted: false, authority_effect: 'none'};
      } finally {retainedJournal.close();}
      if (preparedRepeatRecovery) for (const repeatOffset of [1,2,3]) {
        const cycle=preparedRepeatBaseCycle+repeatOffset;
        preparedRecoveryStage = {cycle, phase:'cold-current-root-recovery', completed_cycles:preparedRepeatReports.length};
        const beforeJournal = createFileGatewaySessionStore({path: journalPath, store_id: journalStoreId});
        let beforeSession, beforeFrontier;
        try {
          beforeSession = beforeJournal.getSession('codex:human-chat');
          beforeFrontier = materializePrivateRootFrontier(beforeSession);
          assert.equal(beforeFrontier.completed_cycle_count, cycle - 1);
          // Existing verified compaction keeps every semantic/history row while
          // bounding physical replay bytes; it does not evict or reset a hold.
          assert.equal(beforeJournal.compact().ok, true);
          assert.deepEqual(beforeJournal.getSession('codex:human-chat'), beforeSession);
        } finally {beforeJournal.close();}
        const nextRun = childProcess(process.execPath, preparedManagedArgs, nativeEnvironment);
        managed = nextRun.child; gatewayDiagnostics = nextRun.diagnostics;
        ready = await waitReadyFromStdout(managed, 'are.managed-session-ready/v1', gatewayDiagnostics);
        preparedRecoveryStage = {...preparedRecoveryStage, phase:'new-owned-thread'};
        assert.deepEqual(ready.history_recovery, {mode: 'held-reconnected', admitted: true, authority_effect: 'none'});
        token = new URL(ready.launch_url).hash.slice('#token='.length); ready.url = ready.launch_url.split('#')[0];
        if(retainedEmptyThreadId){
          const currentState=await api('GET','api/state');
          assert.ok(currentState.thread_ids.includes(retainedEmptyThreadId),'native.empty-thread-cold-private-ownership-required');
          const history=await api('GET','api/threads/'+encodeURIComponent(retainedEmptyThreadId)+'/history');
          // Full zero-turn identity was independently checked by held startup;
          // this is the separate read-only browser projection, not raw turns.
          assert.equal(history.messages.length,0,'native.empty-thread-cold-browser-history-required');
          assert.equal(history.has_older,false,'native.empty-thread-cold-browser-history-complete');
          assert.equal(history.thread_id,retainedEmptyThreadId,'native.empty-thread-cold-history-identity-required');
          const rejoined=await api('POST','api/threads/resume',{threadId:retainedEmptyThreadId,requestKey:'empty-rejoin:'+randomUUID()});
          assert.equal(rejoined.thread.id,retainedEmptyThreadId,'native.empty-thread-known-rejoin-required');
          const runtime=await api('GET','api/threads/'+encodeURIComponent(retainedEmptyThreadId)+'/runtime');
          assert.equal(runtime.disposition,'idle','native.empty-thread-post-rejoin-idle-required');
          assert.equal(runtime.turn_id,null,'native.empty-thread-rejoin-no-turn-required');
          assert.equal(providerRequests.length,preparedPairSchedule.entries_before_repeated_cycles,'native.empty-thread-rejoin-no-model-call');
          if(preparedRepeatEmptyFirstSend)preparedRepeatedEmptyRejoins.push({cycle,thread_ref:digestValue(retainedEmptyThreadId),
            model_calls:providerRequests.length});
        }
        // Complementary tuple: second pair happens on the ACTUAL previously
        // empty thread after two cold Rejoins, not on a newly created stand-in.
        if(preparedRepeatEmptyFirstSend && repeatOffset===3){
          assert.ok(retainedEmptyThreadId,'native.repeat-first-send-rejoined-thread-required');
          threadId=retainedEmptyThreadId;
          const targetRef=digestValue(threadId),before=JSON.parse(readFileSync(join(scratch,'client-state.json'),'utf8'));
          const rejoins=preparedRepeatedEmptyRejoins.filter(row=>row.thread_ref===targetRef);
          assert.equal(rejoins.length,2,'native.repeat-first-send-same-thread-two-rejoins-required');
          assert.ok(rejoins.every(row=>row.model_calls===2),'native.repeat-first-send-rejoins-no-model-entry');
          assert.equal(before.accepted_turns.filter(row=>row.thread_id===threadId).length,0,
            'native.repeat-first-send-was-empty-required');
          const pair=await runPreparedHooksCliJourney({api,thread_id:threadId,cwd:checkoutRoot,
            ...initialInput,acknowledged_admission:true,retiring_admission:true,origin_associations:true,
            request_key:'prepared-repeated-empty-initial:'+randomUUID(),action_id:'prepared-repeat-empty-next',
            authorization_ref:'user:separately-authorized-prepared-native-canary',
            read_private:()=>JSON.parse(readFileSync(join(scratch,'client-state.json'),'utf8')),
            wait_completed:async nativeId=>{turnId=nativeId;nativeCompletion=await waitForNativeCompletion();return nativeCompletion;}});
          assert.equal(providerRequests.length,4,'native.repeat-first-send-exact-two-new-entries-required');
          assert.equal(preparedProviderEntries.length,4,'native.repeat-first-send-consumption-required');
          assert.equal(providerFailure,null);
          const after=JSON.parse(readFileSync(join(scratch,'client-state.json'),'utf8'));
          assert.equal(after.accepted_turns.filter(row=>row.thread_id===threadId).length,2,
            'native.repeat-first-send-same-rejoined-thread-required');
          assert.deepEqual(after.accepted_turns.filter(row=>row.thread_id!==threadId),before.accepted_turns,
            'native.repeat-first-send-preserves-earlier-accepted-history');
          preparedRepeatedEmptyJourney={thread_ref:targetRef,cycle,empty_before_prompts:true,
            prior_empty_rejoin_cycles:rejoins,journey:pair,model_calls:2,authority_effect:'none'};
        }
        const creationKey='repeat-recovery-thread:' + cycle + ':' + randomUUID();
        const created = await api('POST', 'api/threads', {cwd: checkoutRoot, requestKey:creationKey});
        assert.ok(created.thread.id, 'native.repeat-new-owned-thread-required');
        assert.equal(created.thread.name,EMPTY_THREAD_NAME,'native.empty-thread-known-naming-required');
        // The complementary tuple keeps the SAME cycle4 empty thread for both
        // later Rejoins. New per-cycle creation remains independently tested.
        if(!preparedRepeatEmptyFirstSend || retainedEmptyThreadId===null)retainedEmptyThreadId=created.thread.id;
        assert.equal(providerRequests.length,preparedRepeatedEmptyJourney?4:preparedPairSchedule.entries_before_repeated_cycles,
          'native.repeat-no-hidden-model-entry');
        await stopManaged(); managed = null; assert.equal(existsSync(hookPath), false);
        const afterJournal = createFileGatewaySessionStore({path: journalPath, store_id: journalStoreId});
        try {
          const session = afterJournal.getSession('codex:human-chat'), frontier = materializePrivateRootFrontier(session);
          assert.equal(frontier.completed_cycle_count, cycle);
          assert.equal(validHeldReconnectRows(session.recovery_history_reconnects, session), true);
          const names=session.requests.filter(r=>r.method==='thread/name/set');
          assert.ok(names.length>0 && names.every(row=>isKnownEmptyThreadRetention(row,session.requests)),
            'native.exact-known-empty-retention-required');
          assert.deepEqual(session.recovery_history_reconnects.slice(0, cycle - 1), beforeSession.recovery_history_reconnects);
          assert.deepEqual(session.private_root_writes.slice(0, beforeSession.private_root_writes.length), beforeSession.private_root_writes);
          assert.deepEqual(session.recovery_history_hold, beforeSession.recovery_history_hold);
          assert.equal(session.recovery_history_reconnects.at(-1).intent.basis.private_root_frontier.frontier_digest,
            beforeFrontier.frontier_digest, 'native.repeat-exact-current-root-basis-required');
          const physical = readCoverageFile(join(scratch, 'client-state.json'), 262144);
          assert.equal(frontier.private_record_digest, JSON.parse(physical.bytes).record_digest);
          assert.equal(frontier.private_commit_identity_digest, physical.identity);
          preparedRepeatReports.push({cycle, current_root_admitted: true, new_owned_thread_verified: true,
            empty_thread_cold_durability_qualified:repeatOffset>=2,
            empty_thread_rejoin_verified:repeatOffset>=2,
            prior_empty_resume_cold_history_verified:repeatOffset===3,
            native_first_prompt_after_empty_rejoin_qualified:Boolean(repeatOffset===3 && preparedRepeatedEmptyJourney?.journey.ok),
            prior_cycle_and_write_history_preserved: true, original_reservation_preserved: true,
            final_content_and_physical_root_verified: true, known_writes: frontier.completed_write_count,
            external_model_calls: 0, authority_effect: 'none'});
          preparedRecoveryStage = {...preparedRecoveryStage, phase:'cold-replay-verified', completed_cycles:preparedRepeatReports.length};
        } finally {afterJournal.close();}
      }
    }
    preparedReport={schema_version:preparedOwnerText?'are.prepared-owner-text-hooks-cli-native-canary/v1'
      :preparedOriginAssociations?'are.prepared-hooks-cli-native-canary/v2':'are.prepared-hooks-cli-native-canary/v1',ok:true,journey,
      ...(preparedOwnerText?{context_delivery_selection:'owner-text/v1',context_format_verified:true,
        full_feature_semantic_qualification:false}:{}),
      ...(preparedComponentReport?{component_resources:preparedComponentReport}:{}),
      ...(preparedMemoryReport?{memory_checkpoints:preparedMemoryReport}:{}),
      host_version:version.stdout.trim(),host_sha256:preparedExecutableIdentity.observed_sha256,
      host_identity_evidence:'bounded-descriptor-prelaunch',profile_sha256:sha256(readFileSync(selectedPreparedProfile)),
      declared_obligations:35,open_decisions:11,selected_source_count:12,checkpointed_plan_verified:true,
      retained_plan_checkpoints:planProof.plans,
      ...(preparedHistoryRecovery ? {managed_history_recovery_selected: true, managed_history_initial_admission_verified: true,
        managed_history_restart_verified: Boolean(preparedRestartReport), managed_history_restart: preparedRestartReport,
        managed_held_restart_verified: Boolean(preparedHeldRestartReport), managed_held_restart: preparedHeldRestartReport,
        post_recovery_prompts_selected: preparedPostRecoveryPrompts,
        post_recovery_prompts_verified: Boolean(preparedHeldRestartReport?.post_recovery_journey?.ok)} : {}),
      repeated_cold_cycles_selected: preparedRepeatRecovery,
      terminal_rejoin_selected:preparedTerminalRejoin,terminal_rejoin_verified:Boolean(preparedTerminalRejoinReport?.rejoin_verified && journey.cold_continuation_verified),
      terminal_rejoin:preparedTerminalRejoinReport,
      repeated_cold_cycles_verified: preparedRepeatReports.length === 3,
      repeated_cold_cycles: preparedRepeatReports,
      ...(preparedRepeatEmptyFirstSend?{fixture_variant:'repeat-empty-first-send/v1',
        repeated_empty_first_send_selected:true,repeated_empty_first_send_verified:Boolean(preparedRepeatedEmptyJourney?.journey.ok),
        repeated_empty_first_send:preparedRepeatedEmptyJourney,
        post_held_prompt_pair_qualified:false,maximum_local_fixture_responses:4}:{}),
      provider_entry_consumption:preparedProviderEntries,
      native_provider_frame_delivery_verified:preparedProviderFrames.length===providerRequests.length,
      native_provider_frames:preparedProviderFrames,
      local_fixture_provider_requests:providerRequests.length,external_model_calls:0,current_desktop_task_touched:false,active_configuration_changed:false,
      native_decoder_provider_frame_budget_verified:false,omission_crash_restart_verified:false,complete_product_qualified:false,
      authority_effect:'none'};
  } else if (mcpToolMissingProbe) {
    const response = await fetch(new URL("api/turns", ready.url), {method: "POST",
      headers: {authorization: "Bearer " + token, "content-type": "application/json"},
      body: JSON.stringify({threadId, requestKey: "turn:" + randomUUID(), text: "This turn must not start."})});
    const result = await response.json();
    assert.equal(response.status, 409, "native.missing-mcp-tool-turn-not-rejected");
    assert.equal(result.reason, "windows-client.mcp-hook-relay-unavailable", "native.missing-mcp-tool-reason");
    assert.equal(providerRequests.length, 0, "native.missing-mcp-tool-model-request");
    assert.equal(providerFailure, null, "native.missing-mcp-tool-provider-failure");
    await stopManaged(); managed = null;
    assert.equal(existsSync(hookPath), false, "native.callback-file-not-removed");
    process.stdout.write(JSON.stringify({schema_version: "are.hosted-mcp-catalog-gate-canary/v1", ok: true,
      host_version: version.stdout.trim(), host_sha256: sha256(readFileSync(binary)),
      hosted_thread_bound: true, required_server_connected: true, required_tool_present: false,
      turn_start_rejected: true, reason: result.reason, private_provider_requests: 0,
      external_model_calls: 0, active_configuration_changed: false,
      current_task_handover: false, authority_effect: "none"}) + "\n");
  } else {
  const turn = await api("POST", "api/turns", {threadId, requestKey: "turn:" + randomUUID(),
    text: managedUiObserveProbe
      ? "Explain the repository routing architecture briefly. Do not call tools or change files."
      : "Explain the repository routing architecture briefly. The local fixture may ask for one harmless shell command."});
  turnId = turn.turn.id;
  let nativeTurnCompleted = false;
  const completionPromise = waitForNativeCompletion().then(value => {
    nativeTurnCompleted = true;
    return value;
  });
  const windowsApproval = process.platform === "win32" && managedSessionProbe && !managedUiObserveProbe
    ? declineWindowsFixtureApproval(() => nativeTurnCompleted) : null;
  const [completion, windowsApprovalDeclined] = windowsApproval
    ? await Promise.all([completionPromise, windowsApproval])
    : [pollStress ? (await Promise.all([completionPromise, waitForCompletion()]))[0]
      : await completionPromise, false];
  nativeCompletion = completion;
  assert.equal(completion.turn_status, "completed", "native.turn-not-completed");
  if (managedUiObserveProbe) {
    assert.equal(providerFailure, null, "native.provider-failure:" + providerFailure);
    assert.equal(providerRequests.length, 1, "native.readonly-provider-request-count");
    assert.equal(toolResult, null, "native.readonly-tool-result-unexpected");
    const managedUi = inspectManagedUi();
    await stopManaged(); managed = null;
    assert.equal(existsSync(hookPath), false, "native.callback-file-not-removed");
    process.stdout.write(JSON.stringify({schema_version: "are.managed-session-ui-observation-canary/v1", ok: true,
      host_version: version.stdout.trim(), host_sha256: sha256(readFileSync(binary)),
      observed_backend_version: gatewayReady.observed_backend_version,
      hosted_thread_bound: true, native_completion_observed: true,
      managed_ui: managedUi, read_only_turn: true, tool_attempted: false,
      hook_boundary_verified: false, complete_host_effect_boundary_verified: false,
      private_provider_requests: providerRequests.length, external_model_calls: 0,
      active_configuration_changed: false, current_task_handover: false, authority_effect: "none"}) + "\n");
  } else {
  assert.ok(completion.tool_blocked || windowsApprovalDeclined,
    "native.tool-was-neither-hook-blocked-nor-host-approval-declined");
  if (windowsApprovalDeclined) {
    assert.equal(completion.effect_decisions.length, 1, "native.effect-decision-not-observed");
    assert.equal(completion.effect_decisions[0].directive_kind, "gate", "native.effect-decision-not-gated");
    assert.equal(completion.effect_decisions[0].method, "item/commandExecution/requestApproval",
      "native.effect-decision-method-mismatch");
  }
  assert.equal(providerFailure, null, "native.provider-failure:" + providerFailure);
  assert.equal(providerRequests.length, 2, "native.provider-request-count");
  const callbacks = existsSync(join(scratch, "callbacks.jsonl"))
    ? readFileSync(join(scratch, "callbacks.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line))
    : [];
  const scoped = callbacks.filter(row => row.event.session_id === threadId && row.event.turn_id === turnId);
  const callbackEntryPath = join(scratch, "callback-entry.log");
  const callbackEntryCount = existsSync(callbackEntryPath)
    ? readFileSync(callbackEntryPath, "utf8").split("\n").filter(Boolean).length : 0;
  const progressPath = join(scratch, "callback-progress.jsonl");
  const callbackProgress = existsSync(progressPath)
    ? readFileSync(progressPath, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
  const prompts = scoped.filter(row => row.event.hook_event_name === "UserPromptSubmit");
  const tools = scoped.filter(row => row.event.hook_event_name === "PreToolUse");
  const stops = scoped.filter(row => row.event.hook_event_name === "Stop");
  const mcpCompletedHooks = completion.hook_events.filter(row => row.method === "hook/completed");
  const mcpHookCompleted = name => mcpCompletedHooks.some(row => row.event_name?.toLowerCase() === name.toLowerCase()
    && ["completed", "blocked"].includes(row.status));
  const mcpLifecycleBound = mcpHookCompleted("userPromptSubmit")
    && mcpHookCompleted("preToolUse") && mcpHookCompleted("stop");
  const mcpPromptOnWire = JSON.stringify(providerRequests[0]?.input ?? []).includes("ARE advisory routing evidence");
  if (mcpHookProbe) {
    assert.equal(prompts.length + tools.length + stops.length, 0, "native.mcp-command-callback-unexpected");
    assert.equal(mcpLifecycleBound, true, "native.mcp-lifecycle-incomplete");
    assert.equal(mcpPromptOnWire, true, "native.mcp-prompt-context-not-on-wire");
    assert.equal(completion.tool_blocked, true, "native.mcp-tool-not-blocked");
    assert.ok(!toolResult?.includes("ARE tool assessment unavailable on this hook transport"),
      "native.mcp-controller-assessment-unavailable");
    assert.match(toolResult ?? "", /ARE (?:requires a separate decision for|blocked) this bound tool proposal/,
      "native.mcp-bound-ARE-effect-decision-missing");
  } else if (!windowsApprovalDeclined) {
    assert.equal(prompts.length, 1, "native.prompt-binding");
    assert.equal(tools.length, 1, "native.tool-binding");
    assert.equal(stops.length, 1, "native.stop-binding");
  }
  if (!mcpHookProbe && tools.length === 1) {
    assert.equal(tools[0].status, callbackOutageProbe ? 2 : 0, tools[0].error);
    if (callbackOutageProbe) {
      assert.equal(tools[0].output, "", "native.outage-unexpected-hook-output");
      assert.match(tools[0].error, /ARE tool assessment unavailable; this supported tool call is blocked\./,
        "native.outage-block-reason-missing");
    } else assert.equal(JSON.parse(tools[0].output).hookSpecificOutput.permissionDecision, "deny");
  }
  const toolDecisionKind = tools.length === 1 && !callbackOutageProbe
    ? JSON.parse(JSON.parse(tools[0].output).hookSpecificOutput.additionalContext.split("\n").at(-1)).kind : null;
  if (!mcpHookProbe && !windowsApprovalDeclined) {
    const context = JSON.parse(prompts[0].output).hookSpecificOutput.additionalContext;
    assert.ok(JSON.stringify(providerRequests[0].input).includes(JSON.stringify(context).slice(1, -1)), "native.context-not-on-wire");
  }
  assert.equal(existsSync(hookPath), !callbackOutageProbe, "native.callback-file-posture-before-shutdown");
  let managedUi = null;
  if (managedUiProbe) managedUi = inspectManagedUi();
  if (managedSessionProbe) { await stopManaged(); managed = null; }
  else { await stop(client); client = null; }
  assert.equal(existsSync(hookPath), false, "native.callback-file-not-removed");
  process.stdout.write(JSON.stringify({schema_version: "are.hosted-hook-denial-installed-canary/v1", ok: true,
    host_version: version.stdout.trim(), host_sha256: sha256(readFileSync(binary)),
    observed_backend_version: gatewayReady.observed_backend_version, hosted_client_executable: true,
    hosted_thread_bound: true, exact_hook_hashes_trusted: 3,
    native_hook_inventory: hookInventory,
    prompt_context_on_model_wire: mcpHookProbe ? mcpPromptOnWire : !windowsApprovalDeclined,
    managed_session_probe: managedSessionProbe,
    runtime_origin: process.env.ARE_MANAGED_CANARY_PACKAGE_ROOT
      ? "adjacent-extracted-package" : "source-checkout",
    mcp_hook_probe: mcpHookProbe,
    windows_direct_hook_probe: windowsDirectHookProbe,
    windows_ancestry_probe: windowsAncestryProbe,
    managed_ui_probe: managedUiProbe, managed_ui_completed_thread: managedUi?.managed_turn?.completion_frontier ?? null,
    managed_ui_linked_decision: managedUi?.managed_turn?.linked_decision ?? null,
    pre_tool_use_denied: completion.tool_blocked, host_approval_declined: windowsApprovalDeclined,
    stop_bound: mcpHookProbe ? mcpHookCompleted("stop") : stops.length === 1,
    private_callback_removed: true,
    hook_boundary_verified: mcpHookProbe ? mcpLifecycleBound && completion.tool_blocked
      : !windowsApprovalDeclined && completion.tool_blocked
        && prompts.length === 1 && tools.length === 1 && stops.length === 1,
    complete_host_effect_boundary_verified: false,
    native_completion_observed: true, native_hook_block_observed: completion.tool_blocked,
    native_hook_events: completion.hook_events, callback_entry_count: callbackEntryCount,
    gateway_effect_decisions: completion.effect_decisions,
    callback_progress: callbackProgress,
    callback_process_ancestry: callbackProgress.filter(row => row.phase === "ancestry")
      .map(row => ({probe_exit: row.probe_exit, probe_error: row.probe_error,
        process_names: row.process_names})),
    callback_stdin_handles: callbackProgress.filter(row => row.phase === "stdin-handle"),
    windows_shell_input_control: windowsShellInputControl,
    poll_stress_mode: pollStress,
    callback_outage_probe: callbackOutageProbe,
    callback_outage_exit_two_observed: callbackOutageProbe ? tools[0]?.status === 2 : null,
    goal_tool_probe: goalToolProbe,
    goal_tool_hook_observed: goalToolProbe ? tools.length === 1 : null,
    goal_tool_are_kind: goalToolProbe ? toolDecisionKind : null,
    goal_tool_result_digest: goalToolProbe ? sha256(toolResult ?? "") : null,
    advertised_function_tools: providerRequests[0].tools?.filter(tool => tool.type === "function")
      .map(tool => tool.name).filter(name => typeof name === "string").sort() ?? [],
    private_provider_requests: providerRequests.length, external_model_calls: 0,
    active_configuration_changed: false, current_task_handover: false, authority_effect: "none"}) + "\n");
  }
  }
  }
  if(preparedSourceComposition){
    assert.equal(preparedReport?.ok,true,'source-composition.actual-native-report-required');
    assert.equal(providerRequests.length,preparedInterruptScope?1:2,'source-composition.selected-local-response-count-required');
    const after=capturePreparedSourceComposition({selected_profile_bytes:readFileSync(selectedPreparedProfile),
      executable_identity:verifyInstalledSuccessorExecutable({command:binary,expected_codex_version:expectedVersion}),
      owner_text_canary_arguments:preparedOwnerText?process.argv.slice(3):null});
    preparedReport.source_composition={...requirePreparedSourceCompositionStable(preparedCompositionBefore,after,
      {owner_text_canary_arguments:preparedOwnerText?process.argv.slice(3):null}),
      manifest:preparedCompositionArtifact};
  }
} catch (error) {
  preparedLogicalFailure=preparedHooksProbe;
  let componentResourceOutcomes=null;
  if(preparedComponentRun){try{componentResourceOutcomes=await inspectPreparedComponentResourceOutcomes(preparedComponentRun);}
    catch{componentResourceOutcomes={ok:false,reason_code:'component-resources.diagnostic-unavailable',authority_effect:'none'};}}
  const sessionPath = join(scratch, "sessions.jsonl");
  const sessionLines = existsSync(sessionPath) ? readFileSync(sessionPath, "utf8").trim().split("\n").filter(Boolean) : [];
  const lastEvents = sessionLines.slice(-8).map(line => JSON.parse(line));
  let preparedAcknowledgementFrontier=null;
  if(preparedHooksProbe && existsSync(join(scratch,'client-state.json'))) {
    try {preparedAcknowledgementFrontier=observePreparedAcknowledgementFrontier(JSON.parse(readFileSync(join(scratch,'client-state.json'),'utf8')),
      sessionLines.map(line=>JSON.parse(line)));} catch {/* Diagnostic uncertainty never makes an intent actionable. */}
  }
  const historyStatuses = sessionLines.map(line => JSON.parse(line)).filter(event => event.event_kind === "host-observation")
    .map(event => ({kind: event.content?.observation?.kind, status: event.content?.observation?.turn_status})).slice(-8);
  const serverRequestMethods = sessionLines.map(line => JSON.parse(line))
    .filter(event => event.event_kind === "server-request-observed")
    .map(event => event.content?.method ?? null).slice(-8);
  const callbackLog = join(scratch, "callbacks.jsonl");
  const callbackRows = existsSync(callbackLog) ? readFileSync(callbackLog, "utf8").trim().split("\n").filter(Boolean)
    .map(line => JSON.parse(line)) : [];
  const progressPath = join(scratch, "callback-progress.jsonl");
  const callbackProgress = existsSync(progressPath) ? readFileSync(progressPath, "utf8").trim()
    .split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
  const entryPath = join(scratch, "callback-entry.log");
  const callbackEntryCount = existsSync(entryPath)
    ? readFileSync(entryPath, "utf8").split("\n").filter(Boolean).length : 0;
  process.stderr.write(JSON.stringify({schema_version: "are.hosted-hook-denial-installed-canary-failure/v1", ok: false,
    ...(preparedHooksProbe?{retained_scratch:scratch,selected_hook_fault:preparedHookFault,fault_observations:preparedFaultObservations,
      ...(preparedCompositionArtifact?{source_composition_manifest:preparedCompositionArtifact}: {})}:{}),
    reason: error.message, provider_failure: providerFailure, provider_requests: providerRequests.length,
    ...(componentResourceOutcomes?{component_resource_outcomes:componentResourceOutcomes}:{}),
    ...(preparedMemoryCheckpoints?{completed_memory_checkpoints:preparedMemorySamples}:{}),
    ...(pinnedExecutableReadDiagnostic(error) ? {executable_read_diagnostic:pinnedExecutableReadDiagnostic(error)} : {}),
    ...(preparedHooksProbe ? {prepared_acknowledgement_frontier:preparedAcknowledgementFrontier,
      terminal_rejoin_report:preparedTerminalRejoinReport,
      recent_native_hooks:sessionLines.map(JSON.parse).filter(event=>event.event_kind==='delivery-enqueued')
        .map(event=>event.content?.delivery?.message).filter(message=>['hook/started','hook/completed'].includes(message?.method))
        .slice(-8).map(message=>({method:message.method,event_name:message.params?.run?.eventName??null,
          status:message.params?.run?.status??null,duration_ms:message.params?.run?.durationMs??null,
          entries:Array.isArray(message.params?.run?.entries)?message.params.run.entries.map(entry=>({
            status:entry.status??null,exit_code:entry.exitCode??null})):[]}))} : {}),
    windows_direct_hook_probe: windowsDirectHookProbe,
    windows_ancestry_probe: windowsAncestryProbe,
    hosted_thread_created: Boolean(threadId), hosted_turn_started: Boolean(turnId),
    tool_execution_marker_seen: toolResult?.includes("ARE_HOSTED_TOOL_OK") ?? false,
    session_store_bytes: existsSync(sessionPath) ? statSync(sessionPath).size : 0,
    session_store_event_count: sessionLines.length,
    last_session_event_kinds: lastEvents.map(event => event.event_kind),
    session_fault_reason: lastEvents.find(event => event.event_kind === "session-fault")?.content?.fault?.reason_code ?? null,
    recent_history_statuses: historyStatuses,
    recent_dispatch_refusals:sessionLines.map(line=>JSON.parse(line)).filter(event=>event.event_kind==='dispatch-outcome'
      && event.content?.response?.error).slice(-4).map(event=>nativeAdmissionDiagnostic(null,
        {code:'rpc.response-error',details:event.content.response.error})),
    server_request_methods: serverRequestMethods,
    callback_events: callbackRows.map(row => ({name: row.event?.hook_event_name, status: row.status,
      output_kind: (() => { try { return JSON.parse(row.output)?.hookSpecificOutput?.hookEventName ?? null; } catch { return null; } })()})),
    callback_entry_count: callbackEntryCount,
    callback_process_ancestry: callbackProgress.filter(row => row.phase === "ancestry")
      .map(row => ({probe_exit: row.probe_exit, probe_error: row.probe_error,
        process_names: row.process_names})),
    callback_stdin_handles: callbackProgress.filter(row => row.phase === "stdin-handle"),
    callback_input_chunks: callbackProgress.filter(row => row.phase === "chunk").length,
    native_hook_events: nativeCompletion?.hook_events ?? [],
    native_turn_status: nativeCompletion?.turn_status ?? null,
    ...(preparedHooksProbe ? {native_provider_frames:preparedProviderFrames,
      current_prepared_stage: preparedNativeStage, completed_prepared_stages: preparedCompletedStages,
      current_recovery_stage:preparedRecoveryStage, completed_repeated_recoveries:preparedRepeatReports} : {}),
    windows_shell_input_control: windowsShellInputControl,
    gateway_diagnostics: diagnosticSummary(gatewayDiagnostics()),
    client_diagnostics: diagnosticSummary(clientDiagnostics()), authority_effect: "none"}) + "\n");
  process.exitCode = 1;
} finally {
  if(preparedComponentRun)await preparedComponentRun.settled;
  if(preparedHooksProbe && native && !preservePreparedScratch) {
    try {await closePreparedCanaryManager(native,{accept_signal:'SIGTERM'});native=null;}
    catch {preservePreparedScratch=true;preparedReport=null;process.exitCode=1;}
  } else if(!preparedHooksProbe)await stop(native);
  await stop(client); await stop(gateway);
  if (managed && !preservePreparedScratch) {
    try { await stopManaged(); }
    catch {
      if(preparedHooksProbe){preservePreparedScratch=true;preparedReport=null;process.exitCode=1;}
      else if (process.platform === "win32" && managed.exitCode === null) {
        spawnSync("taskkill", ["/PID", String(managed.pid), "/T", "/F"], {windowsHide: true, timeout: 10000});
      } else await stop(managed);
    }
  }
  if (provider) { provider.closeAllConnections(); await new Promise(resolveClose => provider.close(resolveClose)); }
  if(preservePreparedScratch)process.stderr.write(JSON.stringify({schema_version:'are.prepared-hooks-cli-cleanup-failure/v1',ok:false,
    retained_scratch:scratch,cleanup_uncertain:true,cleanup_stages:preparedCleanups,
    process_closure_observation:preparedCleanupFailureObservation,fixture_provider_closed:true,authority_effect:'none'})+'\n');
  else if(preparedLogicalFailure)process.stderr.write(JSON.stringify({schema_version:'are.prepared-hooks-cli-failure-retained/v1',ok:false,
    retained_scratch:scratch,private_state_present:existsSync(join(scratch,'client-state.json')),cleanup_uncertain:false,
    cleanup_stages:preparedCleanups,fixture_provider_closed:true,authority_effect:'none'})+'\n');
  else if(preparedStartupFault)process.stderr.write(JSON.stringify({schema_version:'are.prepared-startup-fault-retained/v1',
    expected_failure_verified:preparedReport?.ok===true,retained_scratch:scratch,failed_private_state_retained:true,
    ordinary_successful_shutdown:false,fixture_provider_closed:true,authority_effect:'none'})+'\n');
  else if(preparedBudgetFault && preparedReport?.ok===true)process.stderr.write(JSON.stringify({schema_version:'are.prepared-budget-fault-retained/v1',
    expected_failure_verified:true,retained_scratch:scratch,rejected_private_state_retained:true,cleanup_uncertain:false,
    fixture_provider_closed:true,authority_effect:'none'})+'\n');
  else if(preparedHookFault && preparedReport?.ok===true)process.stderr.write(JSON.stringify({schema_version:'are.prepared-hook-fault-retained/v1',
    expected_failure_verified:true,retained_scratch:scratch,failed_private_state_retained:true,cleanup_uncertain:false,
    fixture_provider_closed:true,authority_effect:'none'})+'\n');
  else if(preparedOwnedCpuProfile)process.stderr.write(JSON.stringify({schema_version:'are.prepared-hooks-cli-profile-retained/v1',
    retained_scratch:scratch,cleanup_uncertain:false,fixture_provider_closed:true,authority_effect:'none'})+'\n');
  else rmSync(scratch, {recursive: true, force: true, maxRetries: process.platform === "win32" ? 20 : 0, retryDelay: 200});
}
if(preparedReport && !preservePreparedScratch && !process.exitCode)process.stdout.write(JSON.stringify({...preparedReport,
  cleanup:preparedCleanup,cleanup_stages:preparedCleanups,fixture_provider_closed:true,
  disposable_scratch_removed:!preparedOwnedCpuProfile && !preparedStartupFault && !preparedBudgetFault && !preparedHookFault,
  ...(preparedOwnedCpuProfile?{diagnostic_profile_retained:true,retained_scratch:scratch}: {}),
  ...(preparedStartupFault || preparedBudgetFault || preparedHookFault?{retained_scratch:scratch}: {})})+'\n');
