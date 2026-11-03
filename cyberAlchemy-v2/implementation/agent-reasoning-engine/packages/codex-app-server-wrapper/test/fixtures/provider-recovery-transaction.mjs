// Disposable Node-only recovery actor. Never launch against operational state.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
import {inspectGatewayProviderEndpointRecovery, inspectGatewayProviderEndpointRecoveryTransaction,
  loadGatewayProviderSelection, reclaimGatewayProviderEndpointWriter, resumeGatewayProviderEndpointRecoveryTransaction} from '../../index.mjs';
const [path, state_dir, mode, archive_id] = process.argv.slice(2), token = 'c'.repeat(64);
const config = JSON.parse(fs.readFileSync(path));
const selected = loadGatewayProviderSelection({selection_path: path,
  selection_sha256: createHash('sha256').update(fs.readFileSync(path)).digest('hex'),
  loaded_profile: {gateway: {allowed_clients: config.bindings.map(({consumer_id, lane}) => ({consumer_id, lane}))}},
  backend_agent: config.backend_agent});
const options = {selected, token, durable_state: {state_dir, binding_digest: 'b'.repeat(64)}, archive_id};
const die = () => process.kill(process.pid, 'SIGKILL');
const open = fs.openSync, link = fs.linkSync, unlink = fs.unlinkSync, write = fs.writeSync;
fs.openSync = (...args) => {
  if (mode === 'before-copy' && args[0].includes('/provider-recovery-') && args[0].endsWith('/provider-requests.jsonl')) die();
  if (mode === 'before-metadata' && args[0].endsWith('/transaction.json')) die();
  if (mode === 'before-result' && args[0].endsWith('/result.json')) die();
  return open(...args);
};
fs.linkSync = (...args) => {
  if (mode === 'before-writer-link' && args[0] === join(state_dir, 'provider-writer.lock')) die();
  if ((mode === 'before-socket-link' || mode === 'resume-interrupt') && args[0] === config.socket_path) die();
  return link(...args);
};
fs.unlinkSync = (...args) => {
  if (mode === 'before-socket-unlink' && args[0] === config.socket_path) die();
  const result = unlink(...args);
  const targets = {'after-socket-unlink': config.socket_path, 'after-writer-unlink': join(state_dir, 'provider-writer.lock'),
    'after-witness-unlink': join(state_dir, 'provider-socket-owner.json'), 'after-state-release': join(state_dir, 'provider-recovery.lock'),
    'after-socket-release': config.socket_path + '.recovery.lock'};
  if (targets[mode] === args[0]) die(); return result;
};
fs.writeSync = (...args) => {
  if (mode === 'partial-copy' && fs.readlinkSync('/proc/self/fd/' + args[0]).includes('/provider-recovery-')
    && fs.readlinkSync('/proc/self/fd/' + args[0]).endsWith('/provider-requests.jsonl')) {
    const size = Math.floor(args[1].length / 2); write(args[0], args[1], 0, size); die();
  }
  return write(...args);
};
syncBuiltinESMExports();
try {
  const result = mode.startsWith('resume')
    ? await resumeGatewayProviderEndpointRecoveryTransaction({...options,
      expected_snapshot: inspectGatewayProviderEndpointRecoveryTransaction(options)})
    : reclaimGatewayProviderEndpointWriter({...options, expected_inspection: inspectGatewayProviderEndpointRecovery(options)});
  process.stdout.write(JSON.stringify({ok: true, result}) + '\n');
} catch (error) {process.stdout.write(JSON.stringify({ok: false, code: error.code ?? 'fixture-error'}) + '\n'); process.exitCode = 1;}
if (process.connected) process.disconnect();
