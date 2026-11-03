// Disposable Node-only callback/result witness actor; never operational state.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {syncBuiltinESMExports} from 'node:module';
import {createGatewayProviderEndpointService, loadGatewayProviderSelection} from '../../index.mjs';
const [path, state_dir, mode] = process.argv.slice(2), token = 'c'.repeat(64);
const config = JSON.parse(fs.readFileSync(path));
const selected = loadGatewayProviderSelection({selection_path: path,
  selection_sha256: createHash('sha256').update(fs.readFileSync(path)).digest('hex'),
  loaded_profile: {gateway: {allowed_clients: config.bindings.map(({consumer_id, lane}) => ({consumer_id, lane}))}},
  backend_agent: config.backend_agent});
const die = () => process.kill(process.pid, 'SIGKILL'), open = fs.openSync, write = fs.writeSync, sync = fs.fsyncSync;
const target = fd => fs.readlinkSync('/proc/self/fd/' + fd);
fs.openSync = (...args) => {
  if (mode === 'before-witness' && args[0].includes('/provider-outcomes/') && args[0].endsWith('.json')) die();
  return open(...args);
};
fs.writeSync = (...args) => {
  const path = target(args[0]), witness = path.includes('/provider-outcomes/') && path.endsWith('.json');
  if (mode === 'partial-witness' && witness) {write(args[0], args[1], 0, Math.floor(args[1].length / 2)); die();}
  const completed = path.endsWith('/provider-requests.jsonl') && args[1].toString().includes('"status":"completed"');
  if (mode === 'before-completion' && completed) die();
  const result = write(...args);
  if (mode === 'after-completion-write' && completed) die();
  return result;
};
fs.fsyncSync = (...args) => {
  const path = target(args[0]);
  if (mode === 'before-witness-sync' && path.includes('/provider-outcomes/') && path.endsWith('.json')) die();
  const result = sync(...args);
  if (mode === 'after-witness-sync' && path.includes('/provider-outcomes/') && path.endsWith('.json')) die();
  if (mode === 'after-directory-sync' && path.endsWith('/provider-outcomes')) die();
  return result;
};
syncBuiltinESMExports();
const service = createGatewayProviderEndpointService({selected, token, durable_state: {state_dir, binding_digest: 'b'.repeat(64)},
  provider_bindings: new Map(config.bindings.map(row => [row.consumer_id, {lane: row.lane,
    providers: Object.fromEntries(row.providers.map(kind => [kind, async input => {
      process.send({kind: 'called'});
      if (mode === 'pending') return new Promise(() => {});
      return {fixture: true, kind, input};
    }]))}]))});
await service.start(); process.send({kind: 'ready'});
process.on('message', async message => {
  if (message === 'close') {await service.close(); process.send({kind: 'closed'}); process.disconnect();}
});
