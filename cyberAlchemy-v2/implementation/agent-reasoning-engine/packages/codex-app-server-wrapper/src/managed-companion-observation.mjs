import {freezeResult} from './canonical.mjs';

const fields = ['schema_version', 'status', 'backend_agent', 'launch_mode', 'ready_basis',
  'process_exit_observed', 'stop_reason', 'gui_state', 'descendant_cleanup', 'qualification', 'authority_effect'];
const states = ['disabled', 'starting', 'process-started', 'orb-ready', 'faulted', 'closing', 'closed', 'unavailable'];
const reasons = ['not-requested', 'owner-stop', 'child-exit', 'spawn-failed', 'ready-timeout', 'output-invalid', 'stop-unconfirmed', 'unknown'];
const closed = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && [Object.prototype, null].includes(Object.getPrototypeOf(v))
  && Reflect.ownKeys(v).length === keys.length && keys.every(k => {
    const d = Object.getOwnPropertyDescriptor(v, k); return d?.enumerable && Object.hasOwn(d, 'value');
  });
export function validManagedCompanionObservation(v) {
  if (!closed(v, fields) || v.schema_version !== 'are.managed-companion-observation/v1'
    || !states.includes(v.status) || !reasons.includes(v.stop_reason)
    || v.gui_state !== 'not-verified' || v.descendant_cleanup !== 'not-verified'
    || v.qualification !== 'unqualified' || v.authority_effect !== 'none') return false;
  if (v.status === 'unavailable') return v.backend_agent === null && v.launch_mode === 'unknown'
    && v.ready_basis === 'unknown' && v.process_exit_observed === null && v.stop_reason === 'unknown';
  if (!['codex', 'dsh'].includes(v.backend_agent) || typeof v.process_exit_observed !== 'boolean') return false;
  if (v.status === 'disabled') return v.launch_mode === 'none' && v.ready_basis === 'not-observed'
    && !v.process_exit_observed && v.stop_reason === 'not-requested';
  if (!['direct', 'native-orb'].includes(v.launch_mode) || !['not-observed', 'process-spawn', 'native-orb-marker'].includes(v.ready_basis)
    || v.ready_basis === 'native-orb-marker' && v.launch_mode !== 'native-orb') return false;
  if (v.status === 'starting') return !v.process_exit_observed && v.ready_basis === 'not-observed' && v.stop_reason === 'not-requested';
  if (v.status === 'process-started' || v.status === 'orb-ready') return !v.process_exit_observed && v.stop_reason === 'not-requested'
    && (v.status === 'orb-ready' ? v.launch_mode === 'native-orb' && v.ready_basis === 'native-orb-marker'
      : v.launch_mode === 'direct' && v.ready_basis === 'process-spawn');
  if (v.status === 'closed') return v.process_exit_observed && ['owner-stop', 'stop-unconfirmed'].includes(v.stop_reason);
  if (v.status === 'closing') return !v.process_exit_observed && v.stop_reason === 'owner-stop';
  if (v.status !== 'faulted') return false;
  if (v.stop_reason === 'child-exit') return v.process_exit_observed;
  if (v.stop_reason === 'stop-unconfirmed') return !v.process_exit_observed;
  return ['spawn-failed', 'ready-timeout', 'output-invalid'].includes(v.stop_reason)
    && !v.process_exit_observed && v.ready_basis === 'not-observed';
}
export const unavailableManagedCompanionObservation = () => freezeResult({schema_version: 'are.managed-companion-observation/v1',
  status: 'unavailable', backend_agent: null, launch_mode: 'unknown', ready_basis: 'unknown', process_exit_observed: null,
  stop_reason: 'unknown', gui_state: 'not-verified', descendant_cleanup: 'not-verified', qualification: 'unqualified', authority_effect: 'none'});

// Trusted captured controller inspection only; no PID, path, credential, probe,
// callback dispatch, retained history or automatic repair is exposed.
export function readManagedCompanionObservation(controller, {backend_agent, launch = null}) {
  if (!['codex', 'dsh'].includes(backend_agent)) return unavailableManagedCompanionObservation();
  const base = {schema_version: 'are.managed-companion-observation/v1', backend_agent,
    gui_state: 'not-verified', descendant_cleanup: 'not-verified', qualification: 'unqualified', authority_effect: 'none'};
  if (!controller) {
    const result = {...base, status: launch ? 'starting' : 'disabled', launch_mode: launch?.mode ?? 'none',
      ready_basis: 'not-observed', process_exit_observed: false, stop_reason: 'not-requested'};
    return validManagedCompanionObservation(result) ? freezeResult(result) : unavailableManagedCompanionObservation();
  }
  try {
    const inspect = Object.getOwnPropertyDescriptor(controller, 'inspect');
    if (typeof inspect?.value !== 'function') return unavailableManagedCompanionObservation();
    const value = inspect.value.call(controller);
    if (value && typeof value.then === 'function') {Promise.resolve(value).catch(() => {}); return unavailableManagedCompanionObservation();}
    const keys = ['schema_version', 'status', 'launch_mode', 'ready_basis', 'process_exit_observed', 'stop_reason', 'authority_effect'];
    if (!closed(value, keys) || value.schema_version !== 'are.managed-companion-lifetime/v1' || value.authority_effect !== 'none') return unavailableManagedCompanionObservation();
    const result = {...base, status: value.status, launch_mode: value.launch_mode, ready_basis: value.ready_basis,
      process_exit_observed: value.process_exit_observed, stop_reason: value.stop_reason};
    return validManagedCompanionObservation(result) ? freezeResult(result) : unavailableManagedCompanionObservation();
  } catch {return unavailableManagedCompanionObservation();}
}

// Open Questions: native GUI/rendered/session join and descendant cleanup remain
// unverified; this observation never proves browser identity or chat control.
