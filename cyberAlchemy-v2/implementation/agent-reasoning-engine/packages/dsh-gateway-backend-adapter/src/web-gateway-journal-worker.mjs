import {fork} from "node:child_process";
import {MessageChannel, Worker, isMainThread, parentPort, receiveMessageOnPort,
  workerData} from "node:worker_threads";
import {fileURLToPath} from "node:url";
import {lstatSync, realpathSync} from 'node:fs';
import {basename, dirname, isAbsolute, resolve} from 'node:path';
import {validModelContextSizeDiagnostic} from './web-model-context-batch.mjs';
import {loadDshOwnedProviderSelection, loadDshOwnedSemanticSelection, validDshProviderCredentials} from './web-provider-selection.mjs';
import {createDshJournalChildLifecycle, validDshJournalChildCleanup,
  lostDshJournalChildCleanup} from './web-journal-child-lifecycle.mjs';

const SCHEMA = "are.dsh-web-gateway-journal-worker/v2";
const PROCESS_SCHEMA = "are.dsh-web-gateway-process/v1";
const STORE_METHODS = new Set(["append", "compact", "getSession", "inspect", 'readPlan', 'readSemanticObservation', 'inspectProviderHandoff',
  'recordLearningDispatch', 'recordLearningModelEntry', 'reviewLearningFeedback', 'completeLearningTurn', 'ingestLearningFeedback', 'readLearningFeedback', 'readLearningEvolutionFeedback',
  "hasFaultedSession", "hasIncompleteHistoryAudit"]);
const MAX_PREPARATION_INPUT_BYTES = 512 * 1024;
const MAX_PENDING_PREPARATIONS = 16;
const RESPONSE_WAIT_FLAG = new Int32Array(new SharedArrayBuffer(4));

function boundedPreparationInput(input) {
  try {
    return input !== null && typeof input === "object" && !Array.isArray(input)
      && Buffer.byteLength(JSON.stringify(input)) <= MAX_PREPARATION_INPUT_BYTES;
  } catch { return false; }
}

/** The worker may notify before the Host reaches Atomics.wait. */
export function waitForGatewayWorkerResponse(port, flag, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  const status = Atomics.wait(flag, 0, 0, timeoutMs);
  const signalled = status === "ok" || status === "not-equal" && Atomics.load(flag, 0) === 1;
  let response = signalled ? receiveMessageOnPort(port)?.message : null;
  // The flag can become visible before the MessagePort payload is readable.
  while (signalled && response === undefined && Date.now() < deadline) {
    Atomics.wait(RESPONSE_WAIT_FLAG, 0, 0, 1);
    response = receiveMessageOnPort(port)?.message;
  }
  return {status, signalled, response};
}

if (!isMainThread && workerData?.schema_version === SCHEMA) {
  const child = fork(fileURLToPath(new URL("./web-are-gateway-process.mjs", import.meta.url)),
    ["--are-dsh-web-gateway-process", workerData.path, workerData.store_id,
      JSON.stringify(workerData.requirement_seed ?? null),
      JSON.stringify(workerData.plan_selection ?? null),
      JSON.stringify(workerData.learning_configuration ?? {enabled: false}),
      JSON.stringify(workerData.evolution_signal_log ?? null),
      JSON.stringify(workerData.provider_selection ?? null),
      JSON.stringify(workerData.semantic_selection ?? null)], {
      execArgv: [], stdio: ["ignore", "ignore", "ignore", "ipc"],
      env: {...Object.fromEntries(["PATH", "Path", "SystemRoot", "WINDIR", "LANG", "LC_ALL"]
        .filter((key) => typeof process.env[key] === "string")
        .map((key) => [key, process.env[key]])),
        ...(workerData.provider_selection === null ? {} : {ARE_GATEWAY_PROVIDER_TOKEN: workerData.provider_token})},
    });
  const childLifetime = createDshJournalChildLifecycle(child, {gracefulTimeoutMs: workerData.timeout_ms ?? 30_000});
  let ready = false;
  let closing = false;
  let cleanupPromise, attemptFacts;
  let failed = false;
  let sequence = 0;
  const pending = new Map();
  function settle(entry, response) {
    if (entry.kind === "call") {
      try { entry.port.postMessage(response); }
      catch { entry.port.postMessage({ok: false, reason: "dsh-web.gateway-response-uncloneable"}); }
      finally {
        const flag = new Int32Array(entry.signal);
        Atomics.store(flag, 0, 1);
        Atomics.notify(flag, 0);
      }
    } else if (entry.kind === "prepare" || entry.kind === 'semantic-complete') {
      parentPort.postMessage({schema_version: SCHEMA, kind: entry.kind === 'prepare' ? 'prepared' : 'semantic-completed',
        id: entry.parent_id, ...response});
    } else if (entry.kind === "close") childLifetime.acknowledgeClose(response.ok);
  }
  function cleanup(graceful = false) {
    closing = true;
    if (!graceful) {
      for (const entry of pending.values()) {try {settle(entry, {ok: false, reason: "dsh-web.gateway-worker-aborted"});} catch {}}
      pending.clear();childLifetime.abort();
    }
    return cleanupPromise ??= childLifetime.close(graceful ? () => {
      closing = true;
      const id = ++sequence;
      pending.set(id, {kind: "close"});
      try {child.send({schema_version: PROCESS_SCHEMA, id, method: "close", args: []},
        error => {if (error) fail("dsh-web.gateway-process-send-failed");});}
      catch {fail("dsh-web.gateway-process-send-failed");}
    } : null).then(facts => {
      attemptFacts = facts;
      try {parentPort.postMessage({schema_version: SCHEMA, kind: "cleanup", facts});} catch {}
      return facts;
    });
  }
  function fail(reason) {
    if (failed) return;
    failed = true;
    for (const entry of pending.values()) {try {settle(entry, {ok: false, reason});} catch {}}
    pending.clear();
    try {parentPort.postMessage({schema_version: SCHEMA,
      kind: ready ? "fatal" : "startup-failed", reason});} catch {}
    cleanup();
  }
  child.on("message", (message) => {
    if (failed || message?.schema_version !== PROCESS_SCHEMA) {
      if (!failed) fail("dsh-web.gateway-process-protocol-invalid");
      return;
    }
    if (!ready) {
      if (message.kind === "ready" && Number.isSafeInteger(message.process_id)
        && message.process_id > 0 && message.process_id === child.pid) {
        ready = true;
        try {parentPort.postMessage({schema_version: SCHEMA, kind: "ready",
          gateway_process_id: child.pid});} catch {fail("dsh-web.gateway-worker-parent-lost");}
      } else fail(message.kind === "startup-failed"
        ? `dsh-web.gateway-process-start-failed:${message.reason}`
        : "dsh-web.gateway-process-protocol-invalid");
      return;
    }
    const entry = pending.get(message.id);
    if (message.kind !== "response" || !entry || typeof message.ok !== "boolean"
      || message.ok !== true && typeof message.reason !== "string") {
      fail("dsh-web.gateway-process-response-invalid");
      return;
    }
    pending.delete(message.id);
    try {settle(entry, {ok: message.ok, ...(message.ok ? {value: message.value}
      : {reason: message.reason, ...(validModelContextSizeDiagnostic(message.size_diagnostic)
        ? {size_diagnostic: message.size_diagnostic} : {})})});}
    catch {fail("dsh-web.gateway-response-uncloneable");}
  });
  child.on("error", () => fail("dsh-web.gateway-process-error"));
  child.on("exit", (code) => {
    if (!closing) fail(`dsh-web.gateway-process-exited:${code}`);
    else if (attemptFacts?.stop_status === 'unconfirmed') {
      // Separate later witness; never rewrite the failed bounded attempt.
      try {parentPort.postMessage({schema_version: SCHEMA, kind: 'child-exit-observed',
        facts: childLifetime.inspect()});} catch {}
    }
  });
  parentPort.on("message", (message) => {
    // Abort must work before readiness and after the first failure. Keep this
    // actual fork owner alive until its bounded cleanup has produced facts.
    if (message?.schema_version === SCHEMA && message.kind === "abort") {
      cleanup();return;
    }
    if (message?.schema_version !== SCHEMA || failed || !ready) {
      if (!failed) fail("dsh-web.gateway-worker-request-invalid");
      return;
    }
    const method = message.kind === "prepare" ? "prepare"
      : message.kind === 'semantic-complete' ? 'completeSemanticTurn' : message.kind === "close" ? "close" : message.method;
    if (closing || !["prepare", "close", 'completeSemanticTurn'].includes(method) && !STORE_METHODS.has(method)
      || !Array.isArray(message.args)
      || message.kind === "call" && (!(message.port && message.signal instanceof SharedArrayBuffer)
        || ['prepare', 'close', 'completeSemanticTurn'].includes(method))
      || ['prepare', 'semantic-complete'].includes(message.kind) && (!Number.isSafeInteger(message.id)
        || message.id < 1 || message.args.length !== 1)
      || !["call", "prepare", "close", 'semantic-complete'].includes(message.kind)) {
      fail("dsh-web.gateway-worker-request-invalid");
      return;
    }
    if (message.kind === "close") {cleanup(true);return;}
    const id = ++sequence;
    pending.set(id, message.kind === "call" ? {kind: "call", port: message.port,
      signal: message.signal} : ['prepare', 'semantic-complete'].includes(message.kind)
      ? {kind: message.kind, parent_id: message.id} : {kind: "close"});
    try {child.send({schema_version: PROCESS_SCHEMA, id, method, args: message.args}, (error) => {
      if (error) fail("dsh-web.gateway-process-send-failed");
    });} catch {fail("dsh-web.gateway-process-send-failed");}
  });
  parentPort.on("close", () => cleanup());
}

// An explicit private, direct-child JSONL path; never an alias for either
// existing source journal or their lock/recovery files. Validate before writes.
export function validateDshEvolutionSignalPath({path, evolution_signal_log}) {
  const invalid = () => {throw new TypeError('dsh-web.evolution-signal-log-invalid');};
  try {
    if (typeof evolution_signal_log !== 'string' || evolution_signal_log.length > 4096
      || !isAbsolute(evolution_signal_log) || evolution_signal_log !== resolve(evolution_signal_log)
      || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.jsonl$/u.test(basename(evolution_signal_log))) invalid();
    const home = realpathSync(dirname(resolve(path)));
    if (dirname(evolution_signal_log) !== home) invalid();
    const sourcePaths = [resolve(path), `${resolve(path)}.objectives.jsonl`];
    if (sourcePaths.some(source => [source, `${source}.writer.lock`, `${source}.writer.lock.recovery.lock`]
      .includes(evolution_signal_log))) invalid();
    for (const candidate of [evolution_signal_log, `${evolution_signal_log}.writer.lock`,
      `${evolution_signal_log}.writer.lock.recovery.lock`]) {
      let stat;
      try {stat = lstatSync(candidate);} catch (error) {if (error?.code !== 'ENOENT') throw error;}
      if (stat && (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1)) invalid();
    }
    return evolution_signal_log;
  } catch {return invalid();}
}

/** A separate ARE process owns route/context decisions and durable journal writes. */
export async function createDshWebGatewayJournalWorker({path, store_id,
  timeout_ms = 30_000, on_fatal = () => {}, requirement_seed = null, plan_selection = null,
  learning_configuration = {enabled: false}, evolution_signal_log = null,
  provider_selection = null, provider_token = null, semantic_selection = null} = {}) {
  if (typeof path !== "string" || !path || typeof store_id !== "string" || !store_id
    || !Number.isSafeInteger(timeout_ms) || timeout_ms < 1 || timeout_ms > 120_000
    || typeof on_fatal !== "function") {
    throw new TypeError("dsh-web.gateway-journal-worker-input-invalid");
  }
  if (!validDshProviderCredentials(provider_selection, provider_token)) {
    throw new TypeError('dsh-web.provider-credentials-invalid');
  }
  // Snapshot only verified descriptor data; re-verification also occurs in the
  // private process. Tokens go through private WorkerData, never argv/readiness.
  const semanticSelection = semantic_selection === null ? null : loadDshOwnedSemanticSelection(semantic_selection).descriptor;
  if (semanticSelection && provider_selection === null) throw new TypeError('dsh-web.semantic-provider-required');
  const providerSelection = provider_selection === null ? null
    : loadDshOwnedProviderSelection(provider_selection, {semantic_selection: semanticSelection}).descriptor;
  if (evolution_signal_log !== null) {
    if (learning_configuration?.enabled !== true || learning_configuration?.policy?.mode !== 'observe')
      throw new TypeError('dsh-web.evolution-observe-required');
    validateDshEvolutionSignalPath({path, evolution_signal_log});
  }
  const worker = new Worker(new URL(import.meta.url), {workerData: {schema_version: SCHEMA,
    path, store_id, requirement_seed, plan_selection, learning_configuration, evolution_signal_log,
    provider_selection: providerSelection, provider_token, semantic_selection: semanticSelection, timeout_ms}});
  let failed = null;
  let closed = false;
  let closing = false;
  let gatewayProcessId;
  let nextPrepareId = 0;
  let cleanupFacts = null, lateExitFacts = null, cleanupResolve, closePromise, facadeClosePromise, terminationPromise,
    cleanupDeadlineExceeded = false,
    workerExited = false, terminating = false, stoppedResolve;
  const cleanupResult = new Promise(resolve => {cleanupResolve = resolve;});
  const workerStopped = new Promise(resolve => {stoppedResolve = resolve;});
  const preparations = new Map();
  let readyResolve;
  let readyReject;
  const ready = new Promise((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  const startupTimer = setTimeout(() => fail("dsh-web.gateway-process-start-timeout"), timeout_ms);
  function rejectPreparations(reason) {
    for (const entry of preparations.values()) {clearTimeout(entry.timer);entry.reject(new Error(reason));}
    preparations.clear();
  }
  function fail(reason) {
    if (failed || closed) return;
    failed = reason;
    clearTimeout(startupTimer);
    readyReject(new Error(reason));
    rejectPreparations(reason);
    // An observer throwing must not interrupt ownership/cleanup settlement.
    try {on_fatal(reason);} catch {}
  }
  worker.on("message", (message) => {
    if (message?.schema_version !== SCHEMA) {
      fail("dsh-web.gateway-worker-protocol-invalid");
    } else if (message.kind === "cleanup" && validDshJournalChildCleanup(message.facts)) {
      if (cleanupFacts !== null) {fail("dsh-web.gateway-worker-protocol-invalid");return;}
      rejectPreparations("dsh-web.gateway-worker-closed");
      cleanupFacts = Object.freeze({...message.facts});cleanupResolve(cleanupFacts);
      if (closing && cleanupDeadlineExceeded && cleanupFacts.stop_status === 'confirmed')
        terminateObservedOwner().catch(() => fail('dsh-web.gateway-worker-stop-unconfirmed'));
    } else if (message.kind === 'child-exit-observed' && cleanupFacts?.stop_status === 'unconfirmed'
      && !workerExited && lateExitFacts === null && validDshJournalChildCleanup(message.facts) && message.facts.child_exit_observed) {
      lateExitFacts = Object.freeze({...message.facts});
      terminateObservedOwner().catch(() => fail('dsh-web.gateway-worker-stop-unconfirmed'));
    } else if (message.kind === "ready" && gatewayProcessId === undefined && !closing && !failed && Number.isSafeInteger(message.gateway_process_id)
      && message.gateway_process_id > 0) {
      clearTimeout(startupTimer);
      gatewayProcessId = message.gateway_process_id;
      readyResolve();
    } else if (message.kind === "startup-failed" || message.kind === "fatal") {
      fail(message.reason ?? "dsh-web.gateway-process-failed");
    } else if (['prepared', 'semantic-completed'].includes(message.kind) && Number.isSafeInteger(message.id)) {
      const entry = preparations.get(message.id);
      if (!entry || message.kind !== entry.response_kind || typeof message.ok !== "boolean") {
        fail("dsh-web.gateway-preparation-response-invalid");
        return;
      }
      preparations.delete(message.id);
      clearTimeout(entry.timer);
      if (message.ok) entry.resolve(message.value);
      else entry.reject(Object.assign(new Error(message.reason), validModelContextSizeDiagnostic(message.size_diagnostic)
        ? {size_diagnostic: message.size_diagnostic} : {}));
    } else fail("dsh-web.gateway-worker-protocol-invalid");
  });
  worker.on("error", () => fail("dsh-web.gateway-worker-error"));
  worker.on("exit", (code) => {
    workerExited = true;stoppedResolve();
    if (cleanupFacts === null) {cleanupFacts = lostDshJournalChildCleanup();cleanupResolve(cleanupFacts);}
    if (!closed && !terminating) fail(`dsh-web.gateway-worker-exited:${code}`);
  });
  const bounded = async (promise, ms, reason) => {
    let timer;
    try {return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error(reason)), ms);
    })]);} finally {clearTimeout(timer);}
  };
  function terminateObservedOwner() {
    return terminationPromise ??= (async () => {
      if (!workerExited) {
        terminating = true;
        try {Promise.resolve(worker.terminate()).catch(() => {});} catch {}
        await bounded(workerStopped, 3_000, "dsh-web.gateway-worker-stop-unconfirmed");
      }
      closed = true;
    })();
  }
  function stopWorker(graceful) {
    return closePromise ??= (async () => {
      closing = true;clearTimeout(startupTimer);
      try {worker.postMessage({schema_version: SCHEMA, kind: graceful ? "close" : "abort", ...(graceful ? {args: []} : {})});}
      catch {
        fail("dsh-web.gateway-worker-send-failed");
        try {worker.postMessage({schema_version: SCHEMA, kind: "abort"});} catch {}
      }
      let facts;
      try {facts = await bounded(cleanupResult, timeout_ms + 7_000, "dsh-web.gateway-worker-cleanup-timeout");}
      catch (error) {
        // Do not terminate a live fork owner merely because observation timed
        // out. Ask it to abort and leave its captured child ownership intact.
        cleanupDeadlineExceeded = true;rejectPreparations("dsh-web.gateway-worker-cleanup-timeout");
        try {worker.postMessage({schema_version: SCHEMA, kind: "abort"});} catch {}
        throw error;
      }
      if (facts.stop_status !== 'confirmed') throw Error(facts.reason);
      await terminateObservedOwner();return facts;
    })();
  }
  try { await ready; }
  catch (error) {
    try {await stopWorker(false);}
    catch (cleanupError) {Object.defineProperty(error, 'cleanup_error', {value: cleanupError});}
    if (cleanupFacts) Object.defineProperty(error, 'cleanup_facts', {value: cleanupFacts});
    throw error;
  }

  function call(method, args = []) {
    if (failed || closed || closing) throw new Error(failed ?? "dsh-web.gateway-worker-closed");
    const signal = new SharedArrayBuffer(4);
    const flag = new Int32Array(signal);
    const {port1, port2} = new MessageChannel();
    try {worker.postMessage({schema_version: SCHEMA, kind: "call", method, args,
      port: port2, signal}, [port2]);}
    catch {
      port1.close();port2.close();fail("dsh-web.gateway-worker-send-failed");
      try {worker.postMessage({schema_version: SCHEMA, kind: "abort"});} catch {}
      throw Error(failed);
    }
    const {status, signalled, response} = waitForGatewayWorkerResponse(port1, flag, timeout_ms);
    port1.close();
    if (!response || typeof response.ok !== "boolean") {
      fail(status === "timed-out" ? "dsh-web.gateway-process-response-timeout"
        : signalled ? "dsh-web.gateway-process-response-missing-after-notify"
          : "dsh-web.gateway-process-response-missing");
      try {worker.postMessage({schema_version: SCHEMA, kind: "abort"});} catch {}
      throw new Error(failed);
    }
    if (!response.ok) throw new Error(response.reason);
    return response.value;
  }
  function asyncOperation(kind, input) {
    if (failed || closed || closing) return Promise.reject(new Error(failed ?? 'dsh-web.gateway-worker-closed'));
    const prefix = kind === 'prepare' ? 'dsh-web.gateway-preparation' : 'dsh-semantic.ipc';
    if (!boundedPreparationInput(input)) return Promise.reject(new Error(`${prefix}-input-too-large-or-invalid`));
    if (preparations.size >= MAX_PENDING_PREPARATIONS) return Promise.reject(new Error(`${prefix}-capacity-exceeded`));
    const id = ++nextPrepareId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        preparations.delete(id); fail(`${prefix}-response-timeout`);
        try {worker.postMessage({schema_version: SCHEMA, kind: 'abort'});} catch {}
        reject(new Error(`${prefix}-response-timeout`));
      }, timeout_ms);
      preparations.set(id, {resolve, reject, timer, response_kind: kind === 'prepare' ? 'prepared' : 'semantic-completed'});
      try {worker.postMessage({schema_version: SCHEMA, kind, id, args: [input]});}
      catch {
        clearTimeout(timer);preparations.delete(id);fail("dsh-web.gateway-worker-send-failed");
        try {worker.postMessage({schema_version: SCHEMA, kind: "abort"});} catch {}
        reject(Error(failed));
      }
    });
  }
  return Object.freeze({
    gateway_process_id: gatewayProcessId,
    learning_observation_enabled: learning_configuration.enabled === true,
    semantic_observation_enabled: semanticSelection !== null,
    append: (value) => call("append", [value]),
    compact: () => call("compact"),
    getSession: (consumerId) => call("getSession", [consumerId]),
    inspect: () => call("inspect"),
    inspectProviderHandoff: () => call('inspectProviderHandoff'),
    readPlan: input => call('readPlan', [input]),
    readSemanticObservation: input => {
      if (!boundedPreparationInput(input)) throw new Error('dsh-semantic.ipc-input-invalid');
      return call('readSemanticObservation', [input]);
    },
    ...Object.fromEntries(['recordLearningDispatch', 'completeLearningTurn',
      'ingestLearningFeedback', 'readLearningFeedback', 'readLearningEvolutionFeedback', 'recordLearningModelEntry', 'reviewLearningFeedback'].map(method => [method, input => {
      if (!boundedPreparationInput(input)) throw new Error('dsh-learning.ipc-input-invalid');
      return call(method, [input]);
    }])),
    hasFaultedSession: () => call("hasFaultedSession"),
    hasIncompleteHistoryAudit: () => call("hasIncompleteHistoryAudit"),
    prepare: input => asyncOperation('prepare', input),
    completeSemanticTurn: input => asyncOperation('semantic-complete', input),
    inspectLifecycle: () => Object.freeze({schema_version: 'are.dsh-journal-worker-lifetime/v1',
      worker_exit_observed: workerExited, cleanup_deadline_exceeded: cleanupDeadlineExceeded,
      cleanup: cleanupFacts, late_child_exit: lateExitFacts, authority_effect: 'none'}),
    close() {
      return facadeClosePromise ??= (async () => {
        const requireCheckpoint = !failed;
        const facts = await stopWorker(requireCheckpoint);
        if (requireCheckpoint && (facts.checkpoint !== 'completed' || facts.exit_code !== 0
          || facts.exit_signal !== null || facts.reason !== 'none'))
          throw Error(facts.reason === 'none' ? 'dsh-web.gateway-process-close-failed' : facts.reason);
      })();
    },
  });
}
