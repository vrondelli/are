// Disposable Node reconciliation actor only. No backend, model or operational state.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {syncBuiltinESMExports} from 'node:module';
import {loadGatewayProviderSelection, inspectGatewayProviderEndpointOutcomeReconciliation,
  reconcileGatewayProviderEndpointOutcomes, resumeGatewayProviderEndpointOutcomeReconciliation,
  createGatewayProviderEndpointClient, createGatewayProviderEndpointService} from '../../index.mjs';
const [path, state_dir, mode, archive_id] = process.argv.slice(2), token = 'c'.repeat(64);
const config = JSON.parse(fs.readFileSync(path)), selected = loadGatewayProviderSelection({selection_path: path,
  selection_sha256: createHash('sha256').update(fs.readFileSync(path)).digest('hex'),
  loaded_profile: {gateway: {allowed_clients: config.bindings.map(({consumer_id, lane}) => ({consumer_id, lane}))}}, backend_agent: config.backend_agent});
const options = {selected, token, durable_state: {state_dir, binding_digest: 'b'.repeat(64)}, ...(archive_id ? {archive_id} : {})};
const die = () => process.kill(process.pid, 'SIGKILL'), open = fs.openSync, write = fs.writeSync, sync = fs.fsyncSync, unlink = fs.unlinkSync;
const target = fd => fs.readlinkSync('/proc/self/fd/' + fd);
fs.openSync = (...args) => {
  if (mode === 'before-metadata' && args[0].endsWith('/transaction.json')) die();
  if (mode === 'before-result' && args[0].endsWith('/result.json')) die();
  if (mode === 'before-journal' && args[0] === state_dir + '/provider-requests.jsonl' && args[1] & fs.constants.O_APPEND) die();
  return open(...args);
};
fs.writeSync = (...args) => {
  if (target(args[0]) === state_dir + '/provider-requests.jsonl') {
    if (mode === 'seed-many' && args[1].toString().includes('"status":"completed"')) throw new Error('fixture completion-write-failure');
    if (mode === 'hold-journal') {process.send({kind: 'holding'}); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);}
    if (mode === 'partial-journal' || mode === 'resume-partial') {write(args[0], args[1], args[2], 17); die();}
    const result = write(...args); if (mode === 'after-journal-write') die(); return result;
  }
  return write(...args);
};
fs.fsyncSync = (...args) => {
  const path = target(args[0]), result = sync(...args);
  if (mode === 'after-metadata' && path.endsWith('/transaction.json')) die();
  if (mode === 'after-journal-sync' && path === state_dir + '/provider-requests.jsonl') die();
  return result;
};
fs.unlinkSync = (...args) => {
  const result = unlink(...args);
  if (mode === 'after-state-release' && args[0] === state_dir + '/provider-recovery.lock') die();
  if (mode === 'after-socket-release' && args[0] === config.socket_path + '.recovery.lock') die();
  return result;
};
syncBuiltinESMExports();
if (mode === 'seed-many') {
  const callbacks = [], row = config.bindings[0];
  const service = createGatewayProviderEndpointService({...options, provider_bindings: new Map([[row.consumer_id, {lane: row.lane,
    providers: Object.fromEntries(row.providers.map(kind => [kind, input => new Promise(resolve => {
      callbacks.push(() => resolve({fixture: true, kind, input}));
      if (callbacks.length === row.providers.length) for (const release of callbacks) release();
    })]))}]])});
  await service.start(); const client = createGatewayProviderEndpointClient({selected, token});
  await Promise.allSettled(row.providers.map(kind => client.bindings().get(row.consumer_id).providers[kind]({private_seed: 'many', kind})));
  process.stdout.write(JSON.stringify({callbacks: callbacks.length}) + '\n'); die();
}
try {
  const operation = archive_id ? resumeGatewayProviderEndpointOutcomeReconciliation : reconcileGatewayProviderEndpointOutcomes;
  const result = await operation({...options, expected_snapshot: inspectGatewayProviderEndpointOutcomeReconciliation(options)});
  process.stdout.write(JSON.stringify({ok: true, result}) + '\n');
} catch (error) {process.stdout.write(JSON.stringify({ok: false, code: error.code ?? 'fixture-error'}) + '\n'); process.exitCode = 1;}
if (process.connected) process.disconnect();
