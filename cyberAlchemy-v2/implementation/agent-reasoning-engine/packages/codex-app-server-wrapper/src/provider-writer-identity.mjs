import {readFileSync, readlinkSync} from 'node:fs';
import {backendProcessBirthRef} from './backend-process-birth.mjs';
import {canonicalJson, freezeResult} from './canonical.mjs';

const HEX = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const NS = /^pid:\[[0-9]{1,20}\]$/;
const matches = (value, pattern) => typeof value === 'string' && pattern.test(value);
const closed = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const bindingKeys = ['selection_digest', 'selection_sha256', 'backend_agent', 'binding_digest'];

function linuxContext() {
  if (process.platform !== 'linux') return null;
  try {
    const boot_id = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
    const pid_namespace = readlinkSync('/proc/self/ns/pid');
    return UUID.test(boot_id) && NS.test(pid_namespace) ? {platform: 'linux', boot_id, pid_namespace} : null;
  } catch {return null;}
}
export function validProviderWriterIdentity(owner) {
  return closed(owner, ['platform', 'pid', 'boot_id', 'pid_namespace', 'birth_ref'])
    && owner.platform === 'linux' && Number.isSafeInteger(owner.pid) && owner.pid >= 1 && owner.pid <= 2147483647
    && matches(owner.boot_id, UUID) && matches(owner.pid_namespace, NS) && matches(owner.birth_ref, HEX);
}
function currentOwner() {
  const before = linuxContext();
  if (!before) return null;
  // Do not invoke the helper's Windows PowerShell path or launch another process.
  const birth_ref = backendProcessBirthRef(process.pid), after = linuxContext();
  const owner = {...before, pid: process.pid, birth_ref};
  return canonicalJson(before) === canonicalJson(after) && validProviderWriterIdentity(owner) ? owner : null;
}
export function createProviderWriterMarker({binding, nonce}) {
  return freezeResult({schema_version: 'are.gateway-provider-writer/v2', nonce,
    journal_binding: Object.fromEntries(bindingKeys.map(key => [key, binding[key]])), owner: currentOwner()});
}
export function validProviderWriterMarker(marker) {
  if (closed(marker, ['schema_version', 'nonce']) && marker.schema_version === 'are.gateway-provider-writer/v1') {
    return matches(marker.nonce, HEX);
  }
  return closed(marker, ['schema_version', 'nonce', 'journal_binding', 'owner'])
    && marker.schema_version === 'are.gateway-provider-writer/v2' && matches(marker.nonce, HEX)
    && closed(marker.journal_binding, bindingKeys)
    && ['codex', 'dsh'].includes(marker.journal_binding.backend_agent)
    && bindingKeys.filter(key => key !== 'backend_agent').every(key => matches(marker.journal_binding[key], HEX))
    && (marker.owner === null || validProviderWriterIdentity(marker.owner));
}
export function providerWriterBindingMatches(marker, binding) {
  return validProviderWriterMarker(marker) && (marker.schema_version === 'are.gateway-provider-writer/v1'
    || bindingKeys.every(key => marker.journal_binding[key] === binding[key]));
}

// Pure classification of supplied facts is not independent observation or an
// authorization API. Production facts come only from the read-only probe below.
export function classifyProviderWriterIdentity(owner, observed) {
  if (!validProviderWriterIdentity(owner) || !closed(observed,
    ['platform', 'boot_id', 'pid_namespace', 'process_state', 'birth_ref'])) return 'unknown';
  if (observed.platform !== 'linux' || !matches(observed.boot_id, UUID) || !matches(observed.pid_namespace, NS)) return 'unknown';
  if (owner.boot_id !== observed.boot_id || owner.pid_namespace !== observed.pid_namespace) return 'foreign-context';
  if (observed.process_state === 'dead' && observed.birth_ref === null) return 'dead-at-inspection';
  if (observed.process_state !== 'alive' || !matches(observed.birth_ref, HEX)) return 'unknown';
  return owner.birth_ref === observed.birth_ref ? 'alive-at-inspection' : 'pid-reused';
}
export function observeProviderWriterIdentity(marker) {
  if (!validProviderWriterMarker(marker)) return 'unknown';
  if (marker.schema_version === 'are.gateway-provider-writer/v1') return 'legacy-unverifiable';
  if (marker.owner === null) return 'unavailable';
  const before = linuxContext();
  if (!before) return 'unavailable';
  if (before.boot_id !== marker.owner.boot_id || before.pid_namespace !== marker.owner.pid_namespace) return 'foreign-context';
  let process_state = 'unknown', birth_ref = null;
  try {
    process.kill(marker.owner.pid, 0); process_state = 'alive';
    birth_ref = backendProcessBirthRef(marker.owner.pid);
  } catch (error) {
    // EPERM, missing proc, malformed facts and every other error stay unknown.
    if (error.code === 'ESRCH') process_state = 'dead';
  }
  const after = linuxContext();
  if (canonicalJson(before) !== canonicalJson(after)) return 'unknown';
  return classifyProviderWriterIdentity(marker.owner, {...before, process_state, birth_ref});
}

// Open Questions: same-user marker forgery, atomic retained-evidence reclamation,
// Windows/macOS process identity and uncertain-outcome settlement remain separate.
// A point-in-time dead PID grants no mutation, durable lease or redispatch.
