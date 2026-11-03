import {validProviderOutcomeRetentionObservation} from './provider-outcome-observation.mjs';
import {randomUUID} from 'node:crypto';
import {freezeResult} from './canonical.mjs';
import {validManagedCompanionObservation, unavailableManagedCompanionObservation} from './managed-companion-observation.mjs';

const fields = ['schema_version', 'ownership', 'status', 'backend_agent', 'source_kind', 'bootstrap_status',
  'active_request_count', 'uncertain_request_count', 'durable_record_count', 'qualification', 'authority_effect'];
const statuses = ['disabled', 'external-unprobed', 'prepared', 'starting', 'ready', 'faulted', 'closing', 'closed', 'unavailable'];
const bootstraps = ['not-selected', 'prepared', 'initializing', 'initialized', 'failed', 'unknown'];
const closed = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(Object.getOwnPropertyDescriptor(v, k) ?? {}, 'value'));
const count = (v, max) => Number.isSafeInteger(v) && v >= 0 && v <= max;
export function validProviderLifetimeObservation(v) {
  if (!closed(v, Object.hasOwn(v ?? {}, 'outcome_retention') ? [...fields, 'outcome_retention'] : fields)
    || (Object.hasOwn(v, 'outcome_retention') && !validProviderOutcomeRetentionObservation(v.outcome_retention, v))
    || v.schema_version !== 'are.provider-lifetime-observation/v1'
    || !statuses.includes(v.status) || !bootstraps.includes(v.bootstrap_status)
    || v.qualification !== 'unqualified' || v.authority_effect !== 'none') return false;
  if (v.status === 'unavailable') return v.ownership === 'unknown' && v.backend_agent === null && v.source_kind === 'unknown'
    && v.bootstrap_status === 'unknown' && v.active_request_count === null && v.uncertain_request_count === null && v.durable_record_count === null;
  if (!['none', 'external', 'managed'].includes(v.ownership) || !(v.backend_agent === null || ['codex', 'dsh'].includes(v.backend_agent))) return false;
  if (v.ownership !== 'managed') return v.status === (v.ownership === 'none' ? 'disabled' : 'external-unprobed')
    && v.source_kind === v.ownership && v.bootstrap_status === 'not-selected'
    && (v.ownership === 'none' ? v.backend_agent === null : v.backend_agent !== null)
    && v.active_request_count === null && v.uncertain_request_count === null && v.durable_record_count === null;
  if (v.backend_agent === null || ['disabled', 'external-unprobed'].includes(v.status)
    || !['supplied-handlers', 'pinned-source'].includes(v.source_kind)
    || (v.source_kind === 'supplied-handlers' ? v.bootstrap_status !== 'not-selected' : ['not-selected', 'unknown'].includes(v.bootstrap_status))) return false;
  const absent = v.active_request_count === null && v.uncertain_request_count === null && v.durable_record_count === null;
  if (absent) return v.status !== 'ready';
  return count(v.active_request_count, 16) && count(v.uncertain_request_count, 128) && count(v.durable_record_count, 128)
    && v.uncertain_request_count <= v.durable_record_count
    && !(v.status === 'ready' && (v.uncertain_request_count !== 0 || v.source_kind === 'pinned-source' && v.bootstrap_status !== 'initialized'));
}
export const unavailableProviderLifetimeObservation = () => freezeResult({schema_version: 'are.provider-lifetime-observation/v1',
  ownership: 'unknown', status: 'unavailable', backend_agent: null, source_kind: 'unknown', bootstrap_status: 'unknown',
  active_request_count: null, uncertain_request_count: null, durable_record_count: null, qualification: 'unqualified', authority_effect: 'none'});

// Trusted owner inspection, never a provider callback/probe or initializer.
export function readProviderLifetimeObservation(owner) {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(owner, 'inspect');
    if (typeof descriptor?.value !== 'function') return unavailableProviderLifetimeObservation();
    const value = descriptor.value.call(owner);
    if (value && typeof value.then === 'function') {Promise.resolve(value).catch(() => {}); return unavailableProviderLifetimeObservation();}
    if (value?.schema_version !== 'are.managed-provider-lifetime/v1' || value.qualification !== 'unqualified'
      || value.authority_effect !== 'none') return unavailableProviderLifetimeObservation();
    const service = value.service, bootstrap = value.bootstrap;
    const result = {schema_version: 'are.provider-lifetime-observation/v1', ownership: value.ownership, status: value.status,
      backend_agent: value.backend_agent, source_kind: value.ownership === 'managed'
        ? bootstrap === undefined ? 'supplied-handlers' : 'pinned-source' : value.ownership,
      bootstrap_status: bootstrap?.status ?? 'not-selected', active_request_count: service?.active_request_count ?? null,
      uncertain_request_count: service?.uncertain_request_count ?? null, durable_record_count: service?.request_record_count ?? null,
      ...(service?.durability?.outcome_retention === undefined ? {} : {outcome_retention: service.durability.outcome_retention}),
      qualification: 'unqualified', authority_effect: 'none'};
    return validProviderLifetimeObservation(result) ? freezeResult(result) : unavailableProviderLifetimeObservation();
  } catch {return unavailableProviderLifetimeObservation();}
}

const REQUEST = 'are.managed-provider-observation-request/v1', RESPONSE = 'are.managed-provider-observation-response/v1';
const identity = selected => ({backend_agent: selected?.value.backend_agent ?? null,
  selection_digest: selected?.selection_digest ?? null, selection_sha256: selected?.selection_sha256 ?? null});
const requestKeys = ['schema_version', 'nonce'], responseKeys = [...requestKeys, 'identity', 'observation'];
const nonceValid = v => typeof v === 'string' && /^[a-f0-9-]{36}$/.test(v);

// Inherited Node parent/child channel only. No endpoint, polling, history,
// credentials, controls, fallback service or unauthenticated desktop routing.
export function attachProviderLifetimeObservationOwner({channel, owner, selected = null, companion_reader = null}) {
  if (!channel || typeof channel.on !== 'function' || typeof channel.send !== 'function') throw Error('provider-observation.channel-invalid');
  const binding = identity(selected); let closedOwner = false;
  const receive = message => {
    const companionRequested = closed(message, [...requestKeys, 'include_companion']) && message.include_companion === true;
    if (closedOwner || !(closed(message, requestKeys) || companionRequested) || message.schema_version !== REQUEST || !nonceValid(message.nonce)) return;
    const observation = readProviderLifetimeObservation(owner);
    let companion;
    if (companionRequested) {
      try {companion = companion_reader?.();} catch { /* Fixed unavailable projection only. */ }
      if (companion && typeof companion.then === 'function') {Promise.resolve(companion).catch(() => {}); companion = null;}
      if (!validManagedCompanionObservation(companion)) companion = unavailableManagedCompanionObservation();
    }
    try {channel.send({schema_version: RESPONSE, nonce: message.nonce, identity: binding, observation,
      ...(companionRequested ? {managed_companion: companion} : {})}, () => {});} catch {/* No stale positive cache. */}
  };
  channel.on('message', receive);
  return Object.freeze({close() {closedOwner = true; channel.removeListener('message', receive);}});
}

export function createProviderLifetimeObservationReader({channel, selected = null, timeout_ms = 1000, max_pending = 4,
  backend_agent = selected?.value.backend_agent ?? 'codex'}) {
  if (!channel || typeof channel.on !== 'function' || typeof channel.send !== 'function'
    || !count(timeout_ms, 1500) || timeout_ms < 1 || !count(max_pending, 4) || max_pending < 1) throw Error('provider-observation.channel-invalid');
  const binding = identity(selected), pending = new Map(); let closedReader = false;
  const receive = message => {
    const schema = Object.getOwnPropertyDescriptor(message ?? {}, 'schema_version');
    const nonce = Object.getOwnPropertyDescriptor(message ?? {}, 'nonce');
    if (schema?.value !== RESPONSE || !nonceValid(nonce?.value)) return;
    const slot = pending.get(nonce.value); if (!slot) return;
    const {finish, includeCompanion} = slot;
    if (!closed(message, includeCompanion ? [...responseKeys, 'managed_companion'] : responseKeys)) {finish(); return;}
    const same = closed(message.identity, Object.keys(binding)) && Object.keys(binding).every(k => message.identity[k] === binding[k]);
    const valid = same && validProviderLifetimeObservation(message.observation)
      && (message.observation.ownership === 'unknown' || message.observation.backend_agent === binding.backend_agent)
      && (!includeCompanion || validManagedCompanionObservation(message.managed_companion)
        && (message.managed_companion.backend_agent === null || message.managed_companion.backend_agent === backend_agent));
    finish(valid ? includeCompanion ? freezeResult({provider_lifetime: message.observation, managed_companion: message.managed_companion})
      : freezeResult(message.observation) : undefined);
  };
  const close = () => {closedReader = true; for (const slot of [...pending.values()]) slot.finish();
    channel.removeListener('message', receive); channel.removeListener('disconnect', close);};
  channel.on('message', receive); channel.on('disconnect', close);
  const unavailable = includeCompanion => includeCompanion ? freezeResult({provider_lifetime: unavailableProviderLifetimeObservation(),
    managed_companion: unavailableManagedCompanionObservation()}) : unavailableProviderLifetimeObservation();
  const read = (includeCompanion = false) => {
    if (closedReader || channel.connected === false || pending.size >= max_pending) return Promise.resolve(unavailable(includeCompanion));
    return new Promise(resolve => {
      const nonce = randomUUID(); let timer;
      const finish = value => {if (!pending.delete(nonce)) return; clearTimeout(timer); resolve(value ?? unavailable(includeCompanion));};
      pending.set(nonce, {finish, includeCompanion}); timer = setTimeout(() => finish(), timeout_ms);
      try {channel.send({schema_version: REQUEST, nonce, ...(includeCompanion ? {include_companion: true} : {})}, error => {if (error) finish();});}
      catch {finish();}
    });
  };
  return Object.freeze({read: () => read(false), readManagedHost: () => read(true), close});
}

// Open Questions: native bridge acceptance, real interpreter quality, resource
// limits and explicit writer/unknown reconciliation remain on the full roadmap.
