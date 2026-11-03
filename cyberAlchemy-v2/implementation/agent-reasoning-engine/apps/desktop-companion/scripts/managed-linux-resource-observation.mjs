// Passive attachment to the UI harness's own ChildProcess, never PID discovery.
import {ChildProcess} from 'node:child_process';
import {readFileSync, readlinkSync, realpathSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {inspectLinuxObservedProcessExit, measureLinuxResources, parseProcessStat} from './measure-linux-resources.mjs';

const fail = code => { throw Object.assign(new Error(code), {code}); };
const live = child => child instanceof ChildProcess && Number.isSafeInteger(child.pid)
  && child.pid > 0 && child.exitCode === null && child.signalCode === null && !child.killed;
const identity = pid => parseProcessStat(readFileSync(`/proc/${pid}/stat`, 'utf8'));

export async function measureManagedLinuxResources({child, expected_executable, ready, ui,
  samples = 11, interval_ms = 1000} = {}) {
  if (process.platform !== 'linux') fail('resource.linux-required');
  if (!live(child)) fail('resource.managed-supervisor-not-live');
  if (typeof expected_executable !== 'string' || !isAbsolute(expected_executable)
    || typeof child.spawnfile !== 'string' || !isAbsolute(child.spawnfile))
    fail('resource.managed-executable-invalid');
  if (ready?.schema_version !== 'are.managed-session-ready/v1' || ready.ok !== true
    || ready.companion_process_started !== true || !['native-orb', 'direct'].includes(ready.companion_mode)
    || ui?.dashboard_document !== true || ui.panel_count !== 7
    || ui.managed_path?.gateway !== 'running' || ui.managed_path?.backend !== 'ready'
    || ui.managed_path?.client !== 'connected') fail('resource.managed-dashboard-not-ready');
  let lost = false;
  const onExit = () => { lost = true; };
  child.once('exit', onExit);
  try {
    const exe = realpathSync(expected_executable), before = identity(child.pid);
    if (realpathSync(child.spawnfile) !== exe || readlinkSync(`/proc/${child.pid}/exe`) !== exe)
      fail('resource.managed-executable-mismatch');
    const observation = await measureLinuxResources({roots: [{role: 'supervisor', pid: child.pid, exe}],
      samples, interval_ms});
    if (lost || !live(child)) fail('resource.managed-supervisor-not-live');
    const after = identity(child.pid);
    if (before.start_ticks !== after.start_ticks || before.start_ticks !== observation.roots[0].start_ticks
      || readlinkSync(`/proc/${child.pid}/exe`) !== exe) fail('resource.managed-identity-changed');
    return {schema_version: 'are.managed-linux-resource-observation/v1', ok: true,
      phase: 'dashboard-open', scope: 'owned-supervisor-and-observed-descendants',
      phase_semantics: 'dashboard-verified-before-sampling-not-continuously-revalidated',
      phase_evidence: {ready_schema: ready.schema_version, companion_mode: ready.companion_mode,
        dashboard_document: true, panel_count: ui.panel_count,
        ui_observed_path: {gateway: ui.managed_path.gateway, backend: ui.managed_path.backend,
          client: ui.managed_path.client}},
      component_coverage: 'descendants-unclassified-external-processes-not-inferred',
      observation, budget_verdict: 'not-evaluated', installed_qualification: false,
      whole_product_qualified: false, authority_effect: 'none'};
  } catch (error) {
    if (typeof error?.code === 'string' && error.code.startsWith('resource.')) throw error;
    fail('resource.managed-identity-unavailable');
  } finally { child.off('exit', onExit); }
}

export async function waitForManagedLinuxResourceShutdown({child, resource_observation,
  wait_ms = 2000, interval_ms = 100} = {}) {
  if (process.platform !== 'linux') fail('resource.linux-required');
  if (!(child instanceof ChildProcess) || !Number.isSafeInteger(child.pid) || child.pid < 1
    || (child.exitCode === null && child.signalCode === null)) fail('resource.managed-supervisor-not-terminal');
  if (resource_observation?.schema_version !== 'are.managed-linux-resource-observation/v1'
    || resource_observation.ok !== true || resource_observation.observation?.roots?.length !== 1
    || resource_observation.observation.roots[0]?.role !== 'supervisor'
    || resource_observation.observation.roots[0].pid !== child.pid
    || typeof child.spawnfile !== 'string' || !isAbsolute(child.spawnfile)
    || realpathSync(child.spawnfile) !== resource_observation.observation.roots[0].exe)
    fail('resource.managed-shutdown-binding-invalid');
  if (!Number.isInteger(wait_ms) || wait_ms < 0 || wait_ms > 5000 || !Number.isInteger(interval_ms)
    || interval_ms < 10 || interval_ms > 1000) fail('resource.shutdown-duration-invalid');
  const started = process.hrtime.bigint(), end = started + BigInt(wait_ms) * 1_000_000n;
  let exit_observation, checks = 0;
  do {
    exit_observation = inspectLinuxObservedProcessExit(resource_observation.observation); checks++;
    if (exit_observation.cleanup_confirmed || process.hrtime.bigint() >= end) break;
    const remaining = Math.max(1, Math.ceil(Number(end - process.hrtime.bigint()) / 1e6));
    await delay(Math.min(interval_ms, remaining));
  } while (true);
  return {schema_version: 'are.managed-linux-resource-shutdown/v1', ok: true,
    scope: 'prior-observed-identity-set-only', observed_cleanup_confirmed: exit_observation.cleanup_confirmed,
    checks, elapsed_ms: Number(process.hrtime.bigint() - started) / 1e6,
    exit_observation, unobserved_process_cleanup: 'unproved',
    installed_qualification: false, whole_product_qualified: false, authority_effect: 'none'};
}
