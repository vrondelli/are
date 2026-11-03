import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ChildProcess, spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {measureManagedLinuxResources, waitForManagedLinuxResourceShutdown} from './managed-linux-resource-observation.mjs';
import {inspectLinuxObservedProcessExit} from './measure-linux-resources.mjs';

const linux = {skip: process.platform !== 'linux', timeout: 10000};
const ready = {schema_version: 'are.managed-session-ready/v1', ok: true,
  companion_process_started: true, companion_mode: 'native-orb', launch_url: 'private-fixture-url'};
const ui = {dashboard_document: true, panel_count: 7,
  managed_path: {gateway: 'running', backend: 'ready', client: 'connected'}};
const options = child => ({child, expected_executable: process.execPath, ready, ui,
  samples: 3, interval_ms: 100});
const idle = `process.send({ready:true});setInterval(()=>{},1000);`;
const nestedChild = `const {spawn}=require('node:child_process');
  const child=spawn(process.execPath,['-e',${JSON.stringify(idle)}],{stdio:['ignore','ignore','ignore','ipc']});
  child.once('message',()=>process.send({grandchild_pid:child.pid}));
  process.on('SIGTERM',()=>child.kill('SIGTERM'));
  child.once('exit',()=>process.exit(0));`;
const nested = `const {spawn}=require('node:child_process');
  const child=spawn(process.execPath,['-e',${JSON.stringify(nestedChild)}],{stdio:['ignore','ignore','ignore','ipc']});
  child.once('message',message=>process.send({child_pid:child.pid,...message}));
  process.on('SIGTERM',()=>child.kill('SIGTERM'));
  child.once('exit',()=>process.exit(0));`;

async function fixture(code, body) {
  const child = spawn(process.execPath, ['-e', code], {stdio: ['ignore', 'ignore', 'ignore', 'ipc']});
  const exited = once(child, 'exit');
  let timer;
  try {
    const [message] = await Promise.race([once(child, 'message'), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('fixture-ready-timeout')), 3000);
    })]);
    clearTimeout(timer);
    await body(child, message);
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await exited;
  }
}

test('actual owned three-level tree is sampled; unrelated live fixture is excluded', linux, async () => {
  await fixture(nested, async child => fixture(idle, async unrelated => {
    const listeners = child.listenerCount('exit');
    const report = await measureManagedLinuxResources(options(child));
    assert.equal(report.schema_version, 'are.managed-linux-resource-observation/v1');
    assert.equal(report.phase, 'dashboard-open');
    assert.equal(report.phase_semantics, 'dashboard-verified-before-sampling-not-continuously-revalidated');
    assert.equal(report.scope, 'owned-supervisor-and-observed-descendants');
    assert.equal(report.observation.roots.length, 1);
    assert.equal(report.observation.roots[0].pid, child.pid);
    assert.equal(report.observation.roots[0].role, 'supervisor');
    assert.notEqual(child.pid, unrelated.pid);
    assert.ok(report.observation.samples.every(sample => sample.process_count === 3 && sample.summed_rss_bytes > 0));
    assert.match(report.observation.roots[0].start_ticks, /^\d+$/);
    assert.equal(report.component_coverage, 'descendants-unclassified-external-processes-not-inferred');
    assert.deepEqual(report.observation.declared_roles_missing, ['orb', 'dashboard', 'gateway', 'backend', 'observer']);
    assert.equal(report.budget_verdict, 'not-evaluated');
    assert.equal(report.installed_qualification, false);
    assert.equal(report.whole_product_qualified, false);
    assert.equal(report.authority_effect, 'none');
    assert.ok(!JSON.stringify(report).includes('private-fixture-url'));
    assert.equal(child.listenerCount('exit'), listeners);
  }));
});

test('plain PID objects, unspawned handles and stopped supervisors refuse', linux, async () => {
  for (const child of [{pid: process.pid, exitCode: null, signalCode: null}, new ChildProcess(), null])
    await assert.rejects(measureManagedLinuxResources(options(child)), /resource.managed-supervisor-not-live/);
  await fixture(idle, async child => {
    const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited;
    await assert.rejects(measureManagedLinuxResources(options(child)), /resource.managed-supervisor-not-live/);
  });
});

test('phase requires typed readiness and the dashboard/backend/client checks', linux, async () => {
  await fixture(idle, async child => {
    const bad = [{ready: null}, {ready: {...ready, schema_version: 'unknown'}}, {ready: {...ready, ok: false}},
      {ready: {...ready, companion_process_started: false}}, {ready: {...ready, companion_mode: 'unknown'}},
      {ui: null}, {ui: {...ui, dashboard_document: false}}, {ui: {...ui, panel_count: 6}},
      ...['gateway', 'backend', 'client'].map(role => ({ui: {...ui, managed_path: {...ui.managed_path, [role]: 'unavailable'}}}))];
    for (const context of bad)
      await assert.rejects(measureManagedLinuxResources({...options(child), ...context}), /resource.managed-dashboard-not-ready/);
  });
});

test('selected executable must match the live supervisor; failures leave no listener', linux, async () => {
  await fixture(idle, async child => {
    const listeners = child.listenerCount('exit');
    await assert.rejects(measureManagedLinuxResources({...options(child), expected_executable: 'relative'}), /resource.managed-executable-invalid/);
    await assert.rejects(measureManagedLinuxResources({...options(child), expected_executable: '/usr/bin/false'}), /resource.managed-executable-mismatch/);
    for (const duration of [{samples: 1}, {samples: 121}, {interval_ms: 99}, {samples: 120, interval_ms: 1000}])
      await assert.rejects(measureManagedLinuxResources({...options(child), ...duration}), /resource.duration-invalid/);
    assert.equal(child.listenerCount('exit'), listeners);
  });
});

test('a supervisor lost during collection cannot produce a successful resource observation', linux, async () => {
  await fixture(idle, async child => {
    const timer = setTimeout(() => child.kill('SIGTERM'), 150);
    try {
      await assert.rejects(measureManagedLinuxResources({...options(child), samples: 6}),
        /resource\.(root-missing|managed-supervisor-not-live|identity-unavailable|managed-identity-unavailable)/);
    } finally { clearTimeout(timer); }
  });
});

test('managed UI harness wires opt-in observation after UI checks and before termination', () => {
  const source = readFileSync(new URL('./test-managed-session-linux.mjs', import.meta.url), 'utf8');
  const observe = source.indexOf('resourceObservation = resourceSample ? await measureManagedLinuxResources(');
  assert.ok(observe > source.indexOf('assert.equal(ui.panel_count, 7)'));
  assert.ok(observe < source.indexOf('process.kill(companionPids[0], "SIGTERM")'));
  assert.match(source, /child: managed, expected_executable: process\.execPath, ready, ui/);
  assert.match(source, /resource_observation: resourceObservation/);
  assert.match(source, /const resourceSample = providedArgs\.includes\("--resource-sample"\)/);
  const shutdown = source.indexOf('resourceShutdown = resourceObservation ? await waitForManagedLinuxResourceShutdown(');
  assert.ok(shutdown > source.indexOf('assert.equal(exitCode, 1'));
  assert.match(source, /assert.equal\(resourceShutdown.observed_cleanup_confirmed, true/);
  assert.match(source, /resource_shutdown: resourceShutdown/);
});

test('actual three-level cleanup joins prior observations; live handles cannot claim shutdown', linux, async () => {
  await fixture(nested, async child => {
    const report = await measureManagedLinuxResources(options(child));
    const before = inspectLinuxObservedProcessExit(report.observation);
    assert.equal(before.cleanup_confirmed, false);
    assert.ok(before.processes.every(row => row.status === 'still-present'));
    await assert.rejects(waitForManagedLinuxResourceShutdown({child, resource_observation: report}),
      /resource.managed-supervisor-not-terminal/);
    const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited;
    const shutdown = await waitForManagedLinuxResourceShutdown({child, resource_observation: report});
    assert.equal(shutdown.observed_cleanup_confirmed, true);
    assert.equal(shutdown.exit_observation.processes.length, 3);
    assert.ok(shutdown.exit_observation.processes.every(row => row.status === 'confirmed-absent'));
    assert.equal(shutdown.unobserved_process_cleanup, 'unproved');
    assert.equal(shutdown.whole_product_qualified, false);
    assert.equal(shutdown.installed_qualification, false);
    for (const bounds of [{wait_ms: -1}, {wait_ms: 5001}, {interval_ms: 9}, {interval_ms: 1001}])
      await assert.rejects(waitForManagedLinuxResourceShutdown({child, resource_observation: report, ...bounds}),
        /resource.shutdown-duration-invalid/);
    await assert.rejects(waitForManagedLinuxResourceShutdown({child, resource_observation: {
      ...report, observation: {...report.observation, roots: [{...report.observation.roots[0], pid: child.pid + 1}]},
    }}), /resource.managed-shutdown-binding-invalid/);
    await assert.rejects(waitForManagedLinuxResourceShutdown({child, resource_observation: {
      ...report, observation: {...report.observation, roots: [null]},
    }}), /resource.managed-shutdown-binding-invalid/);
  });
});

test('a still-live recorded process prevents passive cleanup confirmation; it is never killed', linux, async () => {
  await fixture(idle, async child => fixture(idle, async survivor => {
    const observation = await measureManagedLinuxResources(options(child));
    const survivorObservation = await measureManagedLinuxResources(options(survivor));
    // A supplied additional observed identity tests the retention check; these
    // two independent fixtures are not claimed to be an actual orphaned tree.
    const report = {...observation, observation: {...observation.observation,
      observed_process_identities: [...observation.observation.observed_process_identities,
        ...survivorObservation.observation.observed_process_identities]}};
    const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited;
    const shutdown = await waitForManagedLinuxResourceShutdown({child, resource_observation: report,
      wait_ms: 30, interval_ms: 10});
    assert.equal(shutdown.observed_cleanup_confirmed, false);
    assert.ok(shutdown.checks >= 2);
    assert.equal(shutdown.exit_observation.processes.find(row => row.pid === survivor.pid).status, 'still-present');
    assert.equal(survivor.exitCode, null);
    assert.equal(survivor.killed, false);
  }));
});

test('duplicate resource flag and unsupported value form fail before any native launch', linux, () => {
  const script = fileURLToPath(new URL('./test-managed-session-linux.mjs', import.meta.url));
  for (const flags of [['--resource-sample', '--resource-sample'], ['--resource-sample=true']]) {
    const result = spawnSync(process.execPath, [script, '/nonexistent/codex', '/nonexistent/companion', ...flags],
      {encoding: 'utf8', timeout: 5000, maxBuffer: 8192, env: {...process.env, DISPLAY: ''}});
    assert.equal(result.status, 1);
    const failure = JSON.parse(result.stderr);
    assert.match(failure.reason, /^usage:/);
    assert.equal(failure.managed_exit_code, null);
    assert.deepEqual(failure.managed_event_schemas, []);
  }
});
