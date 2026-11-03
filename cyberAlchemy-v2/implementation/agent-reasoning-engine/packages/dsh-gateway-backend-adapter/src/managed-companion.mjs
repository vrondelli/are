import {realpathSync, statSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {selectManagedCompanionLaunch, startManagedCompanion}
  from '../../codex-app-server-wrapper/src/managed-companion-lifecycle.mjs';
import {verifyDshManagedHistorySelection} from './managed-host-profile.mjs';

export function preflightDshManagedCompanion(input) {
  const d = Object.getOwnPropertyDescriptor(input, 'companion_command');
  if (!d || Object.hasOwn(d, 'value') && d.value === null) return null;
  if (!Object.hasOwn(d, 'value') || !d.enumerable || typeof d.value !== 'string'
    || d.value.length > 4096 || !isAbsolute(d.value) || !input.companion_history_profile
    || !input.observation_socket || input.development_observation_tcp_port != null) {
    throw new Error('dsh-web-host.companion-selection-invalid');
  }
  try {
    const command = realpathSync(d.value), info = statSync(command);
    if (!info.isFile() || (info.mode & 0o111) === 0) throw new Error();
    return selectManagedCompanionLaunch(command);
  } catch {throw new Error('dsh-web-host.companion-selection-invalid');}
}

export function dshManagedCompanionEnvironment(base, history, socket, token) {
  if (!history || typeof socket !== 'string' || typeof token !== 'string' || Buffer.byteLength(token) < 32) {
    throw new Error('dsh-web-host.companion-selection-invalid');
  }
  const env = {...base};
  for (const key of Object.keys(env)) {
    const upper = key.toUpperCase();
    if (upper.startsWith('ARE_COMPANION_') || upper.startsWith('ARE_HOSTED_')
      || upper.startsWith('ARE_MANAGED_') || ['ARE_ADAPTER_OBSERVATION_TOKEN',
        'ARE_GATEWAY_PROVIDER_TOKEN', 'ARE_MODEL_WIRE_CLIENT_TOKEN'].includes(upper)) delete env[key];
  }
  return {...env, ...history.environment, ARE_COMPANION_OBSERVATION_SOCKET: socket,
    ARE_ADAPTER_OBSERVATION_TOKEN: token, ARE_MANAGED_CLIENT_TURN_INGRESS: 'dsh-host-owned-observation-only'};
}

export async function launchDshManagedCompanion({owner, history, launch, socket, token,
  parentStop, baseEnv = process.env, spawnChild}) {
  await verifyDshManagedHistorySelection(owner, history);
  if (!history) throw new Error('dsh-web-host.companion-selection-invalid');
  parentStop.assertRunning(); owner.assertReady();
  const companion = startManagedCompanion({launch,
    env: dshManagedCompanionEnvironment(baseEnv, history, socket, token), ...(spawnChild ? {spawnChild} : {})});
  try {
    await parentStop.wait(owner.wait(companion.ready));
    await verifyDshManagedHistorySelection(owner, history);
    parentStop.assertRunning();
    owner.assertReady(); companion.assertReady();
    return companion;
  } catch (error) {await companion.close(); throw error;}
}
