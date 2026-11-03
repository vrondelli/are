#!/usr/bin/env node
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createManagedHistoryOwner} from '../src/managed-history-owner.mjs';
import {startCodexGatewayOwner} from './are-codex-gateway.mjs';
import {startCodexHostedClientOwner} from './are-codex-windows-client.mjs';

export function validOwnedWorkerBootstrap(message, phase) {
  const keys = phase === 'gateway' ? ['schema_version', 'args', 'state_path'] : ['schema_version', 'args', 'environment'];
  return message && [Object.prototype, null].includes(Object.getPrototypeOf(message))
    && Reflect.ownKeys(message).length === keys.length && keys.every(key => Object.hasOwn(Object.getOwnPropertyDescriptor(message, key) ?? {}, 'value'))
    && message.schema_version === `are.owned-worker-${phase}-bootstrap/v1`
    && Array.isArray(message.args) && message.args.length <= 256
    && message.args.every(value => typeof value === 'string' && value.length <= 8192 && !value.includes('\0'))
    && (phase === 'gateway' ? typeof message.state_path === 'string' && message.state_path === resolve(message.state_path)
      : message.environment && Object.getPrototypeOf(message.environment) === Object.prototype
        && Reflect.ownKeys(message.environment).every(key => typeof key === 'string' && /^[A-Z][A-Z0-9_]*$/.test(key)
          && Object.hasOwn(Object.getOwnPropertyDescriptor(message.environment, key), 'value')
          && typeof message.environment[key] === 'string' && message.environment[key].length <= 8192));
}

// This process is the constructor/custody boundary. IPC carries configuration,
// never the private history key, an owner identity or an admission capability.
export function runOwnedCodexWorker() {
  if (process.platform !== 'linux' || !process.connected
    || process.env.ARE_MANAGED_IPC_REQUIRED !== 'bound-by-managed-launcher/v1') throw Error('owned-worker.parent-required');
  let gateway, client, history, phase = 'gateway', stopping = false, startup = Promise.resolve(), closure;
  const emit = record => process.stderr.write(JSON.stringify(record) + '\n');
  const current = () => {if (stopping || !process.connected) throw Error('owned-worker.parent-stopped');};
  const stop = () => {
    if (closure) return closure;
    stopping = true;
    closure = (async () => {
      await startup.catch(() => {});
      const failures = [];
      for (const close of [() => client?.close(), () => gateway?.close(), () => history?.close()])
        try {await close();} catch (error) {failures.push(error);}
      if (failures.length) emit({schema_version: 'are.owned-worker-stop-failure/v1', reason: 'owned-worker.cleanup-unconfirmed', authority_effect: 'none'});
      if (process.connected) process.disconnect();
      process.exitCode = failures.length ? 1 : process.exitCode ?? 0;
      process.off('message', onMessage);
      process.off('SIGINT', stop); process.off('SIGTERM', stop); process.off('disconnect', stop);
    })();
    return closure;
  };
  const fail = () => {emit({schema_version: 'are.owned-worker-start-failure/v1', reason: 'owned-worker.bootstrap-invalid', authority_effect: 'none'}); process.exitCode = 1; void stop();};
  const onMessage = message => {
    if (stopping) return;
    // The separately constructed reader owns nonce/binding verification for
    // these diagnostics. They cannot bootstrap, admit or replace an owner.
    if (message?.schema_version === 'are.managed-provider-observation-response/v1') return;
    if (message?.schema_version === 'are.owned-worker-stop/v1' && Object.keys(message).length === 1) {void stop(); return;}
    if (message?.schema_version === 'are.managed-model-wire-guard-heartbeat/v1' && Object.keys(message).length === 1) {
      if (gateway?.ready.managed_model_wire_guard_expected) gateway.gateway.noteManagedModelWireGuardHeartbeat();
      return;
    }
    if (!['gateway', 'client'].includes(phase) || !validOwnedWorkerBootstrap(message, phase)) {fail(); return;}
    const selected = phase; phase = 'starting';
    startup = (async () => {
      current();
      if (selected === 'gateway') {
        history = createManagedHistoryOwner({state_path: message.state_path});
        gateway = await startCodexGatewayOwner(message.args, {history_owner: history}); current();
        phase = 'client'; emit(gateway.ready);
      } else {
        client = await startCodexHostedClientOwner(message.args, {history_owner: history,
          gateway_owner: gateway, environment: {...process.env, ...message.environment}}); current();
        if (client.ready.schema_version !== 'are.codex-windows-client-ready/v1' || client.ready.history_recovery?.admitted !== true)
          throw Error('owned-worker.client-admission-unverified');
        phase = 'ready'; emit(client.ready);
      }
    })();
    startup.catch(error => {
      const reason = gateway?.gateway.last_session_stop_reason() ?? error?.message;
      const diagnostic = gateway?.gateway.last_session_recovery_diagnostic();
      emit({schema_version: 'are.owned-worker-start-failure/v1', reason: typeof reason === 'string'
        && /^[a-zA-Z0-9.:-]{1,192}$/.test(reason) ? reason : 'owned-worker.start-failed',
        ...(diagnostic ? {detail: `recovery ingress ${diagnostic.direction} ${diagnostic.kind} ${diagnostic.method ?? 'unknown'} ${diagnostic.version} ${diagnostic.fields.join('/')}`} : {}),
        authority_effect: 'none'});
      process.exitCode = 1; void stop();
    });
  };
  process.on('message', onMessage); process.once('disconnect', stop);
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  if (!process.connected) void stop();
  else emit({schema_version: 'are.owned-worker-bootstrap-ready/v1', admission: 'not-started', authority_effect: 'none'});
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) runOwnedCodexWorker();

// Open Questions: full native crash/recovery qualification is owned by the
// finishing DAG. Readiness does not qualify stock Desktop or grant effects.
