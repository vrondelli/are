// Disposable Node fixture only: no native backend, GUI, model or provider API.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createGatewayProviderEndpointService, loadGatewayProviderSelection} from '../../index.mjs';

const [path, state_dir, mode] = process.argv.slice(2), token = 'c'.repeat(64);
const value = JSON.parse(readFileSync(path, 'utf8'));
const selected = loadGatewayProviderSelection({selection_path: path,
  selection_sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
  loaded_profile: {gateway: {allowed_clients: value.bindings.map(({consumer_id, lane}) => ({consumer_id, lane}))}},
  backend_agent: value.backend_agent});
const provider_bindings = new Map(value.bindings.map(row => [row.consumer_id,
  {lane: row.lane, providers: Object.fromEntries(row.providers.map(kind => [kind, async input => {
    process.send({kind: 'called'});
    if (mode === 'pending') return new Promise(() => {});
    return {fixture: true, kind, input};
  }]))}]));
const service = createGatewayProviderEndpointService({selected, token, provider_bindings,
  durable_state: {state_dir, binding_digest: 'b'.repeat(64)}});
process.on('message', async message => {
  if (message === 'close') {await service.close(); process.send({kind: 'closed'}); process.disconnect();}
});
await service.start(); process.send({kind: 'ready'});
