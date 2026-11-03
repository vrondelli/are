import {createManagedChildShutdown} from '../../codex-app-server-wrapper/src/managed-companion-lifecycle.mjs';

const SCHEMA = 'are.dsh-journal-child-cleanup/v1';
const checkpoints = ['not-requested', 'pending', 'completed', 'failed', 'unconfirmed'];
const reasons = ['none', 'dsh-web.gateway-process-close-failed',
  'dsh-web.gateway-process-close-timeout', 'dsh-web.gateway-process-exit-not-clean',
  'dsh-web.gateway-child-stop-unconfirmed', 'dsh-web.gateway-worker-lost-child-ownership'];

// Closed, content-free facts. A checkpoint reply is never an exit witness.
export function validDshJournalChildCleanup(value) {
  const d = value && typeof value === 'object' && Object.getOwnPropertyDescriptors(value);
  const keys = ['schema_version', 'checkpoint', 'child_exit_observed', 'spawn_failed',
    'exit_code', 'exit_signal', 'stop_status', 'reason', 'authority_effect'];
  if (!d || Reflect.ownKeys(d).length !== keys.length
    || !keys.every(key => d[key]?.enumerable && Object.hasOwn(d[key], 'value'))) return false;
  const v = Object.fromEntries(keys.map(key => [key, d[key].value]));
  return v.schema_version === SCHEMA && v.authority_effect === 'none'
    && checkpoints.includes(v.checkpoint) && typeof v.child_exit_observed === 'boolean'
    && typeof v.spawn_failed === 'boolean' && !(v.child_exit_observed && v.spawn_failed)
    && (v.exit_code === null || Number.isSafeInteger(v.exit_code) && v.exit_code >= 0)
    && [null, 'SIGTERM', 'SIGKILL', 'other'].includes(v.exit_signal)
    && ['confirmed', 'unconfirmed'].includes(v.stop_status) && reasons.includes(v.reason)
    && (v.stop_status === 'confirmed' ? v.child_exit_observed || v.spawn_failed
      : !v.child_exit_observed && !v.spawn_failed)
    && (v.child_exit_observed || v.exit_code === null && v.exit_signal === null);
}

export function lostDshJournalChildCleanup() {
  return Object.freeze({schema_version: SCHEMA, checkpoint: 'unconfirmed',
    child_exit_observed: false, spawn_failed: false, exit_code: null, exit_signal: null,
    stop_status: 'unconfirmed', reason: 'dsh-web.gateway-worker-lost-child-ownership', authority_effect: 'none'});
}

// Install immediately at the actual fork owner. No PID discovery, reparenting,
// Worker-termination-as-child-exit or automatic journal repair.
export function createDshJournalChildLifecycle(child, {gracefulTimeoutMs = 30_000,
  terminateTimeoutMs = 3_000, killTimeoutMs = 3_000} = {}) {
  if (![gracefulTimeoutMs, terminateTimeoutMs, killTimeoutMs].every(n => Number.isSafeInteger(n) && n > 0
    && n <= 120_000)) throw Error('dsh-web.gateway-child-lifecycle-invalid');
  const shutdown = createManagedChildShutdown(child, {terminateTimeoutMs, killTimeoutMs});
  let checkpoint = 'not-requested', closing, stopReason = 'none', resolveAbort, resolveFailed, abortRequested = false;
  const aborted = new Promise(resolve => {resolveAbort = resolve;});
  const rejected = new Promise(resolve => {resolveFailed = resolve;});
  const facts = () => {
    const life = shutdown.inspect();
    return Object.freeze({schema_version: SCHEMA, checkpoint,
      child_exit_observed: life.exit_observed, spawn_failed: life.spawn_failed,
      exit_code: life.exit_observed && Number.isSafeInteger(child.exitCode) ? child.exitCode : null,
      exit_signal: life.exit_observed && typeof child.signalCode === 'string'
        ? ['SIGTERM', 'SIGKILL'].includes(child.signalCode) ? child.signalCode : 'other' : null,
      stop_status: life.exit_observed || life.spawn_failed ? 'confirmed' : 'unconfirmed',
      reason: stopReason, authority_effect: 'none'});
  };
  return Object.freeze({stopped: shutdown.stopped, inspect: facts,
    acknowledgeClose(ok) {
      if (checkpoint !== 'pending') return;
      checkpoint = ok === true ? 'completed' : 'failed';
      if (ok !== true) {stopReason = 'dsh-web.gateway-process-close-failed';resolveFailed();}
    },
    abort() {abortRequested = true;resolveAbort();},
    close(requestClose = null) {
      // Publish the promise before a synchronous send callback can re-enter
      // the Worker's failure/abort path and request this same close again.
      return closing ??= Promise.resolve().then(async () => {
        let timer;
        if (!abortRequested && typeof requestClose === 'function' && !shutdown.inspect().exit_observed && !shutdown.inspect().spawn_failed) {
          checkpoint = 'pending';
          try {requestClose();}
          catch {checkpoint = 'failed';stopReason = 'dsh-web.gateway-process-close-failed';resolveFailed();}
          try {
            await Promise.race([shutdown.stopped, rejected, aborted,
              new Promise(resolve => {timer = setTimeout(resolve, gracefulTimeoutMs);})]);
          } finally {clearTimeout(timer);}
          if (checkpoint === 'pending') {checkpoint = 'unconfirmed';stopReason = 'dsh-web.gateway-process-close-timeout';}
        }
        try {await shutdown.close();}
        catch {stopReason = 'dsh-web.gateway-child-stop-unconfirmed';}
        const result = facts();
        if (result.stop_status === 'unconfirmed') stopReason = 'dsh-web.gateway-child-stop-unconfirmed';
        else if (checkpoint === 'completed' && (result.exit_code !== 0 || result.exit_signal !== null))
          stopReason = 'dsh-web.gateway-process-exit-not-clean';
        return facts();
      });
    }});
}

// Open Questions: native/installed journals, OS descendants and actual Worker
// loss recovery require separate evidence; these facts do not authorize repair.
