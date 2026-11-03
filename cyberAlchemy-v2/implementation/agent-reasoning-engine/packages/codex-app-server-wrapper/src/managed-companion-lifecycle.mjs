import {spawn} from 'node:child_process';
import {existsSync, realpathSync, statSync} from 'node:fs';
import {basename, dirname, join} from 'node:path';

// Selection, process lifetime and native-orb readiness are shared by owning
// hosts. Spawn is not dashboard readiness, a writer grant or installation proof.
export function selectManagedCompanionLaunch(command, platform = process.platform) {
  if (command === null) return null;
  const direct = {command, args: [], mode: 'direct'};
  if (!((platform === 'linux' && basename(command) === 'are-companion')
    || (platform === 'win32' && basename(command).toLowerCase() === 'are-companion.exe'))) return direct;
  const orb = join(dirname(command), 'native-orb', platform === 'win32' ? 'are-native-orb.exe' : 'are-native-orb');
  if (!existsSync(orb)) return direct;
  if (!statSync(orb).isFile()) throw new Error('managed-session.native-orb-invalid');
  return {command: realpathSync(orb), args: ['--dashboard', command], mode: 'native-orb'};
}

export function managedCompanionEvolutionEnvironment(base, root = null, log = null) {
  const env = {...base};
  for (const key of Object.keys(env)) if (['ARE_COMPANION_EVOLUTION_ROOT',
    'ARE_COMPANION_EVOLUTION_SIGNAL_LOG'].includes(key.toUpperCase())) delete env[key];
  if (root !== null) env.ARE_COMPANION_EVOLUTION_ROOT = root;
  if (log !== null) env.ARE_COMPANION_EVOLUTION_SIGNAL_LOG = log;
  return env;
}

export function createManagedHostStopSignal(parent = process, {isStopMessage = null} = {}) {
  if (isStopMessage !== null && typeof isStopMessage !== 'function') throw new Error('managed-session.stop-protocol-invalid');
  let reason = null, resolve;
  const stopped = new Promise(done => {resolve = done;});
  const stop = value => {if (reason === null) {reason = value; resolve(value);}};
  const signal = () => stop('signal');
  const disconnected = () => stop('parent-disconnected');
  const message = value => {if (isStopMessage?.(value)) signal();};
  // An IPC child may have lost its parent before this owner is entered. A
  // standalone process has no send function and must not invent parent loss.
  const hasParent = parent.connected === true || typeof parent.send === 'function';
  parent.on('SIGINT', signal); parent.on('SIGTERM', signal);
  if (hasParent) {
    parent.on('disconnect', disconnected);
    if (isStopMessage) parent.on('message', message);
    if (parent.connected === false) disconnected();
  }
  const assertRunning = () => {
    if (reason !== null) {
      const error = new Error('managed-session.owner-stopped'); error.code = 'ARE_OWNER_STOPPED'; throw error;
    }
  };
  return Object.freeze({stopped, assertRunning, reason: () => reason,
    async wait(promise) {
      const result = await Promise.race([promise, stopped.then(() => {assertRunning();})]);
      assertRunning(); return result;
    },
    close() {
      parent.off('SIGINT', signal); parent.off('SIGTERM', signal);
      parent.off('disconnect', disconnected); parent.off('message', message);
    }});
}

// Captured children only: no PID scan, process-tree claim or operational repair.
// Install at spawn, so failed spawn/early exit cannot be missed by cleanup.
export function createManagedChildShutdown(child, {shutdownMessage = null,
  gracefulTimeoutMs = 10_000, terminateTimeoutMs = 3_000, killTimeoutMs = 3_000} = {}) {
  if (!child || typeof child.on !== 'function' || typeof child.kill !== 'function'
    || shutdownMessage !== null && (typeof shutdownMessage !== 'string' || shutdownMessage.length > 256)
    || [gracefulTimeoutMs, terminateTimeoutMs, killTimeoutMs].some(n => !Number.isSafeInteger(n) || n <= 0)) {
    throw new Error('managed-session.child-shutdown-invalid');
  }
  let exitObserved = child.exitCode !== null && child.exitCode !== undefined
    || child.signalCode !== null && child.signalCode !== undefined;
  let spawned = Number.isSafeInteger(child.pid) && child.pid > 0, spawnFailed = false, resolveStopped, closing, stopRequested = false;
  const stopped = new Promise(resolve => {resolveStopped = resolve;});
  const remove = () => {child.off('spawn', onSpawn); child.off('exit', onExit); child.off('error', onError);};
  const onSpawn = () => {spawned = true; if (stopRequested) signal('SIGTERM');};
  const onExit = () => {exitObserved = true; resolveStopped(); remove();};
  const onError = () => {
    if (!spawned && !child.pid) {spawnFailed = true; resolveStopped(); remove();}
    // An error after spawn is not an exit witness. Keep ownership until exit.
  };
  if (exitObserved) resolveStopped();
  else {child.on('spawn', onSpawn); child.on('exit', onExit); child.on('error', onError);}
  const finished = () => exitObserved || spawnFailed;
  const wait = async (ms, failed = new Promise(() => {})) => {
    if (finished()) return;
    let timer;
    try {await Promise.race([stopped, failed, new Promise(resolve => {timer = setTimeout(resolve, ms);})]);}
    finally {clearTimeout(timer);}
  };
  const signal = value => {try {child.kill(value);} catch { /* Still require an exit witness. */ }};
  return Object.freeze({stopped,
    inspect: () => Object.freeze({exit_observed: exitObserved, spawn_failed: spawnFailed}),
    close() {
      return closing ??= (async () => {
        stopRequested = true;
        if (finished()) return;
        if (shutdownMessage !== null && child.connected) {
          let failSend;
          const failed = new Promise(resolve => {failSend = resolve;});
          try {child.send({schema_version: shutdownMessage}, error => {if (error) failSend();});}
          catch {failSend();}
          // Delivery callback and graceful exit share one deadline; delivery
          // success alone never claims the process stopped.
          await wait(gracefulTimeoutMs, failed);
        }
        if (!finished()) {signal('SIGTERM'); await wait(terminateTimeoutMs);}
        if (!finished()) {signal('SIGKILL'); await wait(killTimeoutMs);}
        if (!finished()) throw new Error('managed-session.child-stop-unconfirmed');
      })();
    },
  });
}

export function startManagedCompanion({launch, env, spawnChild = spawn, readyTimeoutMs = 30_000,
  terminateTimeoutMs = 3_000, killTimeoutMs = 3_000}) {
  if (!launch || typeof launch.command !== 'string' || !Array.isArray(launch.args)
    || !['direct', 'native-orb'].includes(launch.mode)
    || [readyTimeoutMs, terminateTimeoutMs, killTimeoutMs].some(x => !Number.isSafeInteger(x) || x <= 0)) {
    throw new Error('managed-session.companion-launch-invalid');
  }
  const child = spawnChild(launch.command, launch.args, {env, windowsHide: true,
    stdio: ['ignore', launch.mode === 'native-orb' ? 'pipe' : 'ignore', 'ignore']});
  let spawned = false, ended = false, readySettled = false, readySucceeded = false, closing = false, buffer = '', closePromise;
  let status = 'starting', stopReason = 'not-requested', readyBasis = 'not-observed', exitObserved = false;
  let resolveReady, rejectReady, resolveStopped;
  const ready = new Promise((resolve, reject) => {resolveReady = resolve; rejectReady = reject;});
  // Observers can be attached before awaiting provider/parent lifetime races.
  ready.catch(() => {});
  const stopped = new Promise(resolve => {resolveStopped = resolve;});
  const finishReady = error => {
    if (readySettled) return;
    readySettled = true; clearTimeout(timer);
    if (error) {
      if (!closing) {
        status = 'faulted'; stopReason = error.includes('timeout') ? 'ready-timeout'
          : error.includes('spawn-failed') ? 'spawn-failed' : error.includes('exited') ? 'child-exit' : 'output-invalid';
      }
      rejectReady(new Error(error));
    } else {
      readySucceeded = true; status = launch.mode === 'native-orb' ? 'orb-ready' : 'process-started';
      readyBasis = launch.mode === 'native-orb' ? 'native-orb-marker' : 'process-spawn'; resolveReady();
    }
  };
  const end = reason => {
    if (ended) return;
    ended = true; buffer = '';
    finishReady('managed-session.companion-exited-before-ready');
    if (reason !== 'companion-spawn-failed') {
      exitObserved = true;
      if (closing) status = 'closed';
      else {status = 'faulted'; stopReason = 'child-exit';}
    }
    resolveStopped(reason);
    child.stdout?.off('data', output);
  };
  const output = chunk => {
    if (readySettled || ended) return;
    // Fixed marker protocol only. Drain after ready, retain at most 4096 bytes.
    for (const byte of chunk) {
      if (byte === 10) {
        if (buffer.replace(/\r$/u, '') === 'ARE_NATIVE_ORB_READY') {
          buffer = ''; finishReady(null); return;
        }
        buffer = '';
      } else if (buffer.length >= 4096) {buffer = ''; finishReady('managed-session.native-orb-output-limit'); return;}
      else buffer += String.fromCharCode(byte);
    }
  };
  const timer = setTimeout(() => finishReady('managed-session.companion-ready-timeout'), readyTimeoutMs);
  child.on('error', () => {
    finishReady('managed-session.companion-spawn-failed');
    // Failed spawn has no exit event. Errors after spawn still require stop.
    if (!spawned) end('companion-spawn-failed');
  });
  child.once('exit', () => end('companion'));
  child.once('spawn', () => {
    spawned = true;
    if (closing) child.kill('SIGTERM');
    else if (launch.mode === 'direct') finishReady(null);
  });
  if (launch.mode === 'native-orb') {
    if (!child.stdout) finishReady('managed-session.native-orb-output-unavailable');
    else {child.stdout.on('data', output); child.stdout.on('error', () => finishReady('managed-session.native-orb-output-failed'));}
  }
  const boundedExit = async ms => {
    let timeout;
    try {await Promise.race([stopped, new Promise(resolve => {timeout = setTimeout(resolve, ms);})]);}
    finally {clearTimeout(timeout);}
  };
  return Object.freeze({child, ready, stopped,
    inspect: () => Object.freeze({schema_version: 'are.managed-companion-lifetime/v1', status,
      launch_mode: launch.mode, ready_basis: readyBasis, process_exit_observed: exitObserved,
      stop_reason: stopReason, authority_effect: 'none'}),
    assertReady() {if (!spawned || ended || !readySucceeded) throw new Error('managed-session.companion-unavailable');},
    close() {
      return closePromise ??= (async () => {
        closing = true;
        if (!ended) {status = 'closing'; stopReason = 'owner-stop';}
        finishReady('managed-session.companion-stopped-before-ready');
        if (!ended) {child.kill('SIGTERM'); await boundedExit(terminateTimeoutMs);}
        if (!ended) {child.kill('SIGKILL'); await boundedExit(killTimeoutMs);}
        if (!ended) {status = 'faulted'; stopReason = 'stop-unconfirmed'; throw new Error('managed-session.companion-stop-timeout');}
      })();
    },
  });
}
