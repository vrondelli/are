import assert from 'node:assert/strict';
import test from 'node:test';
import {dshManagedCompanionEnvironment, preflightDshManagedCompanion} from '../src/managed-companion.mjs';
import {parseDshWebHostArgs} from '../bin/are-dsh-web-host.mjs';

test('DSH opt-in Companion requires selected history and private observer before process construction', () => {
  assert.equal(preflightDshManagedCompanion({}), null);
  const input = {companion_command: process.execPath, companion_history_profile: '/explicit/reader.json', observation_socket: '/private/observer.sock'};
  assert.equal(preflightDshManagedCompanion(input).command, process.execPath);
  for (const change of [{companion_command: 'relative'}, {companion_command: '/nonexistent/companion'},
    {companion_history_profile: null}, {observation_socket: null}, {development_observation_tcp_port: '1234'}]) {
    assert.throws(() => preflightDshManagedCompanion({...input, ...change}), /companion-selection-invalid/);
  }
  let gets = 0; const accessor = {}; Object.defineProperty(accessor, 'companion_command', {enumerable: true, get() {gets++;}});
  assert.throws(() => preflightDshManagedCompanion(accessor), /companion-selection-invalid/); assert.equal(gets, 0);
});
test('DSH companion command is opt-in and not silently added to legacy parsed selection', () => {
  const base = ['--home', '/private', '--workspace', '/workspace'];
  assert.equal(Object.hasOwn(parseDshWebHostArgs(base), 'companion_command'), false);
  assert.equal(parseDshWebHostArgs([...base, '--companion-command', process.execPath]).companion_command, process.execPath);
  assert.throws(() => parseDshWebHostArgs([...base, '--companion-command', process.execPath, '--companion-command', process.execPath]), /arguments-invalid/);
});
test('DSH observer and history replace unrelated ambient selections without forwarding provider credential', () => {
  const history = {environment: {ARE_COMPANION_NODE: '/selected/node', ARE_COMPANION_ENTRY: '/selected/bin/are.mjs',
    ARE_COMPANION_PROVIDER_HISTORY_CONFIGURATION: '/selected/config', ARE_COMPANION_PROVIDER_HISTORY_CONFIGURATION_SHA256: 'a'.repeat(64),
    ARE_COMPANION_PROVIDER_HISTORY_READER: '/selected/reader', ARE_COMPANION_PROVIDER_HISTORY_READER_SHA256: 'b'.repeat(64)}};
  const base = {PATH: '/test', ARE_GATEWAY_PROVIDER_TOKEN: 'private-provider', Are_Companion_Node: '/ambient',
    ARE_COMPANION_HOSTED_REJOIN_URL: 'http://unrelated', ARE_HOSTED_REJOIN_OBSERVATION_TOKEN: 'unrelated',
    ARE_MANAGED_IPC_REQUIRED: '1', ARE_COMPANION_EVOLUTION_ROOT: '/ambient/evolution',
    ARE_ADAPTER_OBSERVATION_TOKEN: 'unrelated', ARE_MODEL_WIRE_CLIENT_TOKEN: 'private-wire'};
  const env = dshManagedCompanionEnvironment(base, history, '/owned/observer.sock', 'c'.repeat(64));
  assert.deepEqual(env, {PATH: '/test', ...history.environment, ARE_COMPANION_OBSERVATION_SOCKET: '/owned/observer.sock',
    ARE_ADAPTER_OBSERVATION_TOKEN: 'c'.repeat(64), ARE_MANAGED_CLIENT_TURN_INGRESS: 'dsh-host-owned-observation-only'});
  assert.equal(base.ARE_GATEWAY_PROVIDER_TOKEN, 'private-provider');
});
