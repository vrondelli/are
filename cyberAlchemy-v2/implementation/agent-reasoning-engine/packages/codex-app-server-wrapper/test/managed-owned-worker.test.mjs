import assert from 'node:assert/strict';
import test from 'node:test';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync, rmSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {createServer} from 'node:net';
import {validOwnedWorkerBootstrap} from '../bin/are-codex-owned-worker.mjs';
import {createManagedHistoryOwner, isOwnedManagedHistoryConfiguration} from '../src/managed-history-owner.mjs';
import {isOwnedRecoveryState} from '../src/windows-client-recovery-state.mjs';
import {parseManagedSessionArgs, preflightManagedSession, verifyManagedPreparedAdmissionReadiness,
  managedOwnedRecoveryDiagnostic,managedOwnedWorkerDiagnosticArgs} from '../bin/are-managed-session.mjs';
import {managedHookSelection} from '../src/managed-hook-selection.mjs';
import {createPersistentGateway} from '../src/gateway.mjs';
import {backendEnvironment} from '../src/backend-environment.mjs';
import {openOwnedRecoveredGatewayClient} from '../src/owned-recovered-gateway-client.mjs';

const base = {stateDir: tmpdir(), hookBridge: true, requireMcpHookRelay: true, hookContinuationState: true,
  bindHookFileChanges: false, hookPreparedPrompts: true, hookAcknowledgedPrompts: true, hookRetireRejectedTurns: true,
  hookOriginAssociations: true, hookCompactContext: true, hookHistoryRecovery: true};
test('owned CPU profiling is explicit and never propagates other Node flags or a parent destination',()=>{
  assert.deepEqual(managedOwnedWorkerDiagnosticArgs('/fixture/state',[]),[]);
  assert.deepEqual(managedOwnedWorkerDiagnosticArgs('/fixture/state',['--inspect','--require=/untrusted','--cpu-prof-dir=/outside']),[]);
  if(process.platform==='linux') {
    assert.deepEqual(managedOwnedWorkerDiagnosticArgs('/fixture/state',['--cpu-prof','--inspect','--require=/untrusted',
      '--cpu-prof-dir=/outside','--cpu-prof-name=overwrite']),['--cpu-prof','--cpu-prof-dir=/fixture/state']);
    assert.throws(()=>managedOwnedWorkerDiagnosticArgs('relative',['--cpu-prof']),/profile-directory-invalid/);
  }
});
test('manager projects only the closed owned failure schema without exposing child text or authority', () => {
  const record = {schema_version: 'are.owned-recovery-failure-observation/v1', quarantine_closed: true,
    guard_reason: 'gateway.held-quarantine-retained-byte-limit', stop_reason: 'stale-owner',
    maximum_retained_bytes: 4194304, retained_bytes: 4195494,
    normal_owner_retained_bytes: 111719, normal_request_retained_bytes: 4096, authority_effect: 'none'};
  assert.deepEqual(managedOwnedRecoveryDiagnostic(record), record);
  for (const patch of [{prompt: 'private'}, {guard_reason: 'private'}, {quarantine_closed: false},
    {authority_effect: 'allow'}, {retained_bytes: -1}, {stop_reason: 'uploaded'}])
    assert.equal(managedOwnedRecoveryDiagnostic({...record, ...patch}), null);
  assert.equal(managedOwnedRecoveryDiagnostic({...record, get retained_bytes() {throw Error('not read');}}), null);
  assert.equal(managedOwnedRecoveryDiagnostic({schema_version: 'are.gateway-ready/v1'}), null);
});
test('owned history selection is typed, default-off and requires the complete existing hook chain', () => {
  assert.ok(managedHookSelection(base).gateway_args.includes('--allow-compact-prepared-context'));
  for (const key of ['hookOriginAssociations', 'hookCompactContext', 'hookRetireRejectedTurns', 'hookAcknowledgedPrompts', 'hookContinuationState'])
    assert.throws(() => managedHookSelection({...base, [key]: false}));
  assert.throws(() => managedHookSelection({...base, hookHistoryRecovery: 'true'}));
  const args = ['--repository-root', '/fixture', '--codex-command', '/fixture/codex', '--state-dir', '/fixture/state', '--config', '/fixture/profile'];
  assert.equal(parseManagedSessionArgs(args).hook_history_recovery, undefined);
  assert.equal(parseManagedSessionArgs([...args, '--hook-history-recovery']).hook_history_recovery, true);
  assert.throws(() => preflightManagedSession(parseManagedSessionArgs([...args, '--hook-history-recovery'])), /linux-full-hooks-plan/);
  assert.throws(() => parseManagedSessionArgs([...args, '--hook-history-recovery', '--hook-history-recovery']));
});
test('manager requires closed actual history readiness in addition to full prepared admission', () => {
  const prepared_admission = {require_prepared_prompts: true, require_acknowledged_prepared_prompts: true,
    retirement_selected: true, origin_associations_selected: true, rendezvous_required: true, connection_bound: true, authority_effect: 'none'};
  for (const mode of ['ordinary', 'held-reconnected']) {
    const ready = {prepared_admission, history_recovery: {mode, admitted: true, authority_effect: 'none'}};
    assert.deepEqual(verifyManagedPreparedAdmissionReadiness(base, ready), prepared_admission);
    for (const patch of [{admitted: 'true'}, {admitted: false}, {mode: 'uploaded'}, {extra: true}, {authority_effect: 'allow'}])
      assert.throws(() => verifyManagedPreparedAdmissionReadiness(base, {...ready, history_recovery: {...ready.history_recovery, ...patch}}));
  }
  assert.throws(() => verifyManagedPreparedAdmissionReadiness(base, {prepared_admission}));
});
test('owned worker bootstrap accepts configuration only, not key, PID, owner or accessor capabilities', () => {
  const gateway = {schema_version: 'are.owned-worker-gateway-bootstrap/v1', args: [], state_path: '/fixture/state.json'};
  const client = {schema_version: 'are.owned-worker-client-bootstrap/v1', args: [], environment: {ARE_MANAGED_REQUIREMENT_TRACKING_POSTURE: 'enabled'}};
  assert.equal(validOwnedWorkerBootstrap(gateway, 'gateway'), true);
  assert.equal(validOwnedWorkerBootstrap(client, 'client'), true);
  for (const key of ['key', 'owner', 'process_id', 'evaluate_source_route']) assert.equal(validOwnedWorkerBootstrap({...gateway, [key]: 'uploaded'}, 'gateway'), false);
  assert.equal(validOwnedWorkerBootstrap({...gateway, args: ['\0']}, 'gateway'), false);
  assert.equal(validOwnedWorkerBootstrap({...gateway, state_path: 'relative'}, 'gateway'), false);
  assert.equal(validOwnedWorkerBootstrap({...gateway, get args() {throw Error('must not execute accessor');}}, 'gateway'), false);
});
test('owned worker cannot launch directly without its inherited managed parent', () => {
  const child = spawnSync(process.execPath, [resolve(import.meta.dirname, '../bin/are-codex-owned-worker.mjs')], {encoding: 'utf8', timeout: 10000});
  assert.notEqual(child.status, 0); assert.match(child.stderr, /owned-worker.parent-required/);
});
for (const mode of ['parent-disconnect', 'invalid-bootstrap']) test(`owned worker stops before resource creation on ${mode}`,
  {timeout: 10000}, async t => {
    const child = spawn(process.execPath, [resolve(import.meta.dirname, '../bin/are-codex-owned-worker.mjs')], {
      env: {PATH: process.env.PATH, ARE_MANAGED_IPC_REQUIRED: 'bound-by-managed-launcher/v1'},
      stdio: ['ignore', 'ignore', 'pipe', 'ipc']});
    const exit = once(child, 'exit'); let diagnostic = '';
    let bootstrapReady;
    const listening = new Promise(done => {bootstrapReady = done;});
    child.stderr.on('data', value => {diagnostic += value;
      if (diagnostic.includes('are.owned-worker-bootstrap-ready/v1')) bootstrapReady();});
    t.after(async () => {if (child.exitCode === null && child.signalCode === null) {child.kill('SIGTERM'); await exit;}});
    await Promise.race([listening, exit.then(() => {throw Error('worker exited before bootstrap listener');})]);
    if (mode === 'parent-disconnect') child.disconnect();
    else child.send({schema_version: 'are.owned-worker-gateway-bootstrap/v1', args: [], state_path: '/fixture/state', key: 'not-a-capability'});
    const [code, signal] = await exit;
    assert.equal(signal, null);
    assert.equal(code, mode === 'parent-disconnect' ? 0 : 1);
    if (mode === 'invalid-bootstrap') assert.match(diagnostic, /owned-worker.bootstrap-invalid/);
  });
test('private history owner has genuine identity, single writer selection and no exposed settlement key', t => {
  const directory = mkdtempSync(join(tmpdir(), 'are-owned-history-test-'));
  t.after(() => rmSync(directory, {recursive: true, force: true}));
  const path = join(directory, 'client.json'), owner = createManagedHistoryOwner({state_path: path});
  t.after(() => owner.close());
  assert.equal(isOwnedManagedHistoryConfiguration(owner), true);
  assert.equal(isOwnedManagedHistoryConfiguration({...owner}), false);
  assert.equal(Object.hasOwn(owner, 'history_settlement_key'), false);
  assert.throws(() => owner.bind_gateway({}), /journal-gateway-unverified/);
  const state = owner.create_state('ordinary'); assert.equal(isOwnedRecoveryState(state), true);
  assert.equal(owner.owns_state(state), true); assert.equal(owner.owns_state({...state}), false);
  assert.throws(() => owner.bind_gateway({}), /journal-gateway-unverified/);
  assert.throws(() => owner.create_state('ordinary'), /state-unavailable/);
  assert.throws(() => owner.bind_rpc({request() {}}, 'a'.repeat(64)), /rpc-unverified/);
  owner.close(); owner.close(); assert.equal(isOwnedManagedHistoryConfiguration(owner), false);
  assert.throws(() => owner.create_observer(), /owner-stale/);
});
test('unstarted gateway cleanup preserves unrelated pre-existing gateway and observation sockets', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'are-unstarted-gateway-test-'));
  const paths = [join(directory, 'gateway.sock'), join(directory, 'observe.sock')];
  const servers = paths.map(() => createServer());
  t.after(async () => {for (const server of servers) await new Promise(done => server.close(done)); rmSync(directory, {recursive: true, force: true});});
  for (let i = 0; i < paths.length; i++) await new Promise(done => servers[i].listen(paths[i], done));
  const gateway = createPersistentGateway({listen_path: paths[0], observation_listen_path: paths[1], observation_token: 'a'.repeat(64),
    wrapper_factory: () => {throw Error('never launch a wrapper');}});
  await gateway.close();
  assert.ok(paths.every(path => existsSync(path)));
});
test('co-located observer secrets are removed case-insensitively without removing scoped provider token', () => {
  assert.deepEqual(backendEnvironment({are_hosted_rejoin_observation_token: 'private', ARE_COMPANION_HOSTED_REJOIN_URL: 'private',
    ARE_MODEL_WIRE_CLIENT_TOKEN: 'scoped-provider', PATH: '/fixture'}), {ARE_MODEL_WIRE_CLIENT_TOKEN: 'scoped-provider', PATH: '/fixture'});
});
test('recovered RPC callback selection refuses invalid bindings before touching any owner', async () => {
  for (const rpc_bindings of [{approval_handler: 'uploaded'}, {dynamic_tool_name: 'tool'}, {hosted_input_attestation_key: 'bad'}, {transport: {}}])
    await assert.rejects(openOwnedRecoveredGatewayClient({recovery_state: {}, quarantine: {}, wrapper: {}, rpc_bindings}), /rpc-bindings-invalid/);
});

// Open Questions: native restart/crash acceptance remains in the finishing DAG;
// these fixtures are deliberately offline, never a native qualification claim.
