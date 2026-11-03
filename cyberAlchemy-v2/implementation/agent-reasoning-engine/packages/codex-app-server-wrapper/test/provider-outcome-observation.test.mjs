import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createManagedGatewayProviderLifetime, managedProviderSocketPath} from '../src/managed-provider-lifetime.mjs';
import {createGatewayProviderEndpointClient, loadGatewayProviderSelection} from '../src/gateway-provider-endpoint.mjs';
import {readProviderLifetimeObservation, validProviderLifetimeObservation, createProviderLifetimeObservationReader} from '../src/provider-lifetime-observation.mjs';
import {createDshOwnedProviderLifetime} from '../../dsh-gateway-backend-adapter/src/web-provider-lifetime.mjs';
import {dshOwnedProviderConsumer} from '../../dsh-gateway-backend-adapter/src/web-provider-selection.mjs';
import {createPersistentGateway} from '../src/gateway.mjs';
import {readAdapterObservation} from '../src/adapter-observation-client.mjs';
import {createDshWebAdapterObservationServer, projectDshWebAdapterObservation} from '../../dsh-gateway-backend-adapter/src/web-adapter-observation.mjs';

const kinds = ['intent_provider', 'correction_provider', 'semantic_input_provider', 'objective_provider'];
const hash = b => createHash('sha256').update(b).digest('hex'), token = 'c'.repeat(64);
function patch(t, name, make) {const old = fs[name]; fs[name] = make(old); syncBuiltinESMExports();
  t.after(() => {fs[name] = old; syncBuiltinESMExports();});}
async function until(f) {for (let n = 0; n < 300; n++) {if (f()) return; await new Promise(r => setTimeout(r, 10));}
  assert.fail('offline callback did not enter');}
function fixture(t, backend, handler = (kind, input) => ({fixture: kind, input}), suppliedRoot = null, suppliedManifestURL = null) {
  const root = suppliedRoot ?? fs.mkdtempSync(join(tmpdir(), 'are-outcome-ui262-')), state = join(root, 'state');
  let owner, client;
  t.after(async () => {client?.close(); await owner?.close(); fs.rmSync(root, {recursive: true, force: true});});
  fs.chmodSync(root, 0o700); fs.mkdirSync(state, {mode: 0o700});
  const path = join(state, 'selection.json'), consumer = backend === 'codex' ? 'fixture-only-codex' : dshOwnedProviderConsumer(state);
  const configuredKinds = backend === 'dsh' ? kinds.filter(kind => kind !== 'semantic_input_provider') : kinds;
  fs.writeFileSync(path, JSON.stringify({schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: backend,
    socket_path: managedProviderSocketPath(state), bindings: [{consumer_id: consumer, lane: 'interaction-bound', providers: configuredKinds, requirement_seed: 'none'}],
    limits: {timeout_ms: 1500, max_frame_bytes: 4096, max_in_flight: 2}}), {mode: 0o600});
  const selected = loadGatewayProviderSelection({selection_path: path, selection_sha256: hash(fs.readFileSync(path)),
    backend_agent: backend, loaded_profile: {gateway: {allowed_clients: [{consumer_id: consumer, lane: 'interaction-bound'}]}}});
  let calls = 0;
  const options = {provider_service: {binding_digest: 'd'.repeat(64), provider_bindings: new Map([[consumer, {lane: 'interaction-bound',
    providers: Object.fromEntries(configuredKinds.map(kind => [kind, input => {calls++; return handler(kind, input);}]))}]])}};
  owner = backend === 'codex' ? createManagedGatewayProviderLifetime({config: {providerSelection: selected, stateDir: state,
    runtimeBundle: 'fixture-only', runtimeBundleDigest: 'a'.repeat(64)}, token, options})
    : createDshOwnedProviderLifetime({selected: {home: state, workspace: state, semanticSelection: null,
      providerSelection: {workspace: state, selection_path: path, selection_sha256: selected.selection_sha256}},
      manifest: JSON.parse(fs.readFileSync(suppliedManifestURL ?? new URL('../../dsh-gateway-backend-adapter/config/dsh-host-owned-provider-bootstrap254.parent.candidate.json', import.meta.url))), token, options});
  client = createGatewayProviderEndpointClient({selected, token}); const providers = client.bindings().get(consumer).providers;
  return {root, state, owner, selected, providers, kinds: configuredKinds, calls: () => calls, observe: () => readProviderLifetimeObservation(owner)};
}

for (const backend of ['codex', 'dsh']) {
  test('actual owner reports all configured local returns without output rereads or callbacks: ' + backend,
    {skip: process.platform !== 'linux'}, async t => {
      const h = fixture(t, backend); assert.equal(h.observe().outcome_retention, undefined); await h.owner.start();
      assert.equal(h.observe().outcome_retention.retained_output_count, 0);
      for (const kind of h.kinds) await h.providers[kind]({private_output: 'not for UI'});
      patch(t, 'readFileSync', old => (...args) => {
        if (String(args[0]).includes('provider-outcomes')) assert.fail('observation must not reread outputs');
        return old(...args);
      });
      const v = h.observe(); assert.equal(v.status, 'ready'); assert.equal(v.durable_record_count, h.kinds.length);
      assert.equal(v.outcome_retention.retained_output_count, h.kinds.length); assert.equal(v.outcome_retention.unfinished_with_output_count, 0);
      assert.equal(v.outcome_retention.unfinished_without_output_count, 0); assert.equal(h.calls(), h.kinds.length);
      assert.equal(validProviderLifetimeObservation(v), true); assert.ok(Object.isFrozen(v.outcome_retention));
      for (const privateText of [h.root, token, 'private_output', 'not for UI', 'binding_digest']) assert.ok(!JSON.stringify(v).includes(privateText));
      await h.owner.close(); assert.equal(h.observe().status, 'closed'); assert.equal(h.observe().outcome_retention.retained_output_count, h.kinds.length);
    });

  test('completion append failure shows retained return and still-unresolved work, never recovery permission: ' + backend,
    {skip: process.platform !== 'linux'}, async t => {
      const h = fixture(t, backend); await h.owner.start(); let failed = false;
      patch(t, 'writeSync', old => (...args) => {
        if (!failed && fs.readlinkSync('/proc/self/fd/' + args[0]).endsWith('/provider-requests.jsonl')
          && args[1].toString().includes('"status":"completed"')) {failed = true; throw Error('offline completion failure');}
        return old(...args);
      });
      await assert.rejects(h.providers.intent_provider({private_output: 'retained locally'}), e => e.code === 'gateway.provider-delivery-unconfirmed');
      const v = h.observe(); assert.equal(failed, true); assert.equal(v.status, 'faulted'); assert.equal(v.uncertain_request_count, 1);
      assert.equal(v.outcome_retention.retained_output_count, 1); assert.equal(v.outcome_retention.unfinished_with_output_count, 1);
      assert.equal(v.outcome_retention.unfinished_without_output_count, 0); assert.equal(v.outcome_retention.provider_redispatch_allowed, false);
      assert.equal(v.outcome_retention.qualification, 'unqualified'); assert.equal(h.calls(), 1);
    });

  test('actually pending callback is distinguishable from retained return or unavailable inspection: ' + backend,
    {skip: process.platform !== 'linux'}, async t => {
      let finish; const h = fixture(t, backend, () => new Promise(resolve => {finish = resolve;})); await h.owner.start();
      const request = h.providers.objective_provider({private: 'pending'}); request.catch(() => {}); await until(() => h.calls() === 1);
      const v = h.observe(); assert.equal(v.status, 'ready'); assert.equal(v.active_request_count, 1); assert.equal(v.uncertain_request_count, 0);
      assert.equal(v.outcome_retention.retained_output_count, 0); assert.equal(v.outcome_retention.unfinished_with_output_count, 0);
      assert.equal(v.outcome_retention.unfinished_without_output_count, 1); assert.equal(v.outcome_retention.provider_redispatch_allowed, false);
      finish({done: true}); await request; assert.equal(h.observe().outcome_retention.unfinished_without_output_count, 0); assert.equal(h.calls(), 1);
    });

  test('changed retained evidence withdraws output counts rather than reporting zero or repairing: ' + backend,
    {skip: process.platform !== 'linux'}, async t => {
      const h = fixture(t, backend); await h.owner.start(); await h.providers.correction_provider({});
      const dir = join(h.state, 'provider-state', 'provider-outcomes'), path = join(dir, fs.readdirSync(dir)[0]);
      fs.appendFileSync(path, 'changed evidence'); const before = fs.readFileSync(path), v = h.observe();
      assert.equal(v.outcome_retention.status, 'unavailable'); assert.equal(v.outcome_retention.retained_output_count, null);
      assert.equal(v.outcome_retention.unfinished_with_output_count, null); assert.equal(v.outcome_retention.unfinished_without_output_count, null);
      assert.equal(v.outcome_retention.evidence_basis, null); assert.deepEqual(fs.readFileSync(path), before); assert.equal(h.calls(), 1);
    });

  test('actual owner and observer socket preserve returned-output counts and withdraw changed evidence: ' + backend,
    {skip: process.platform !== 'linux'}, async t => {
      const h = fixture(t, backend); await h.owner.start(); await h.providers.intent_provider({});
      const path = join(h.root, 'observer.sock'), observationToken = 'offline-outcome-observation-token-at-least-32-bytes';
      let server;
      if (backend === 'codex') {
        server = createPersistentGateway({listen_path: join(h.root, 'gateway.sock'), observation_listen_path: path,
          observation_token: observationToken, wrapper_factory() {assert.fail('observation must not construct wrapper');},
          spawn_impl() {assert.fail('native backend forbidden');}, provider_lifetime_reader: async () => h.observe()});
        await server.start();
      } else {
        server = await createDshWebAdapterObservationServer({path, token: observationToken,
          observe: () => projectDshWebAdapterObservation({runtime_epoch_id: 'offline-retention-observer',
            gateway_healthy: true, host_running: false, faulted: false, quarantined: false, provider_lifetime: h.observe()})});
      }
      try {
        const before = await readAdapterObservation({socket_path: path, token: observationToken});
        assert.equal(before.provider_lifetime.outcome_retention.retained_output_count, 1);
        const dir = join(h.state, 'provider-state', 'provider-outcomes'); fs.appendFileSync(join(dir, fs.readdirSync(dir)[0]), 'changed');
        const after = await readAdapterObservation({socket_path: path, token: observationToken});
        assert.equal(after.provider_lifetime.outcome_retention.status, 'unavailable');
        assert.equal(after.provider_lifetime.outcome_retention.retained_output_count, null); assert.equal(h.calls(), 1);
      } finally {await server.close();}
    });
}

for (const backend of ['codex', 'dsh']) {
  test('actual managed Node owner SIGKILL withdraws live retained counts while private witnesses remain: ' + backend,
    {skip: process.platform !== 'linux'}, async t => {
      const root = fs.mkdtempSync(join(tmpdir(), 'are-outcome-death263-')); let child, reader;
      t.after(async () => {
        reader?.close();
        if (child && child.exitCode === null && child.signalCode === null) {const exit = once(child, 'exit'); child.kill('SIGKILL'); await exit;}
        fs.rmSync(root, {recursive: true, force: true});
      });
      fs.chmodSync(root, 0o700);
      const module = name => JSON.stringify(new URL(name, import.meta.url).href);
      const script = `import fs from 'node:fs';import {createHash} from 'node:crypto';import {join} from 'node:path';import {tmpdir} from 'node:os';
        import {createManagedGatewayProviderLifetime,managedProviderSocketPath} from ${module('../src/managed-provider-lifetime.mjs')};
        import {createGatewayProviderEndpointClient,loadGatewayProviderSelection} from ${module('../src/gateway-provider-endpoint.mjs')};
        import {readProviderLifetimeObservation,attachProviderLifetimeObservationOwner} from ${module('../src/provider-lifetime-observation.mjs')};
        import {createDshOwnedProviderLifetime} from ${module('../../dsh-gateway-backend-adapter/src/web-provider-lifetime.mjs')};
        import {dshOwnedProviderConsumer} from ${module('../../dsh-gateway-backend-adapter/src/web-provider-selection.mjs')};
        const hash=b=>createHash('sha256').update(b).digest('hex'), token=${JSON.stringify(token)}, kinds=${JSON.stringify(kinds)};
        const fixture=${fixture.toString()};
        const h=fixture({after(){}},${JSON.stringify(backend)},undefined,${JSON.stringify(root)},new URL(${module('../../dsh-gateway-backend-adapter/config/dsh-host-owned-provider-bootstrap254.parent.candidate.json')}));
        await h.owner.start(); await h.providers.intent_provider({private_output:'not for historical UI'});
        attachProviderLifetimeObservationOwner({channel:process,owner:h.owner,selected:h.selected});
        process.send({schema_version:'offline-owner-ready263',calls:h.calls()});`;
      child = spawn(process.execPath, ['--input-type=module', '-e', script], {stdio: ['ignore', 'ignore', 'ignore', 'ipc']});
      const ready = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => finish(Error('offline owner readiness timeout')), 5000);
        const message = value => {if (value?.schema_version === 'offline-owner-ready263') finish(null, value);};
        const error = value => finish(value), exit = () => finish(Error('offline owner exited before readiness'));
        function finish(error, value) {clearTimeout(timer); child.off('message', message); child.off('error', errorListener); child.off('exit', exit);
          if (error) reject(error); else resolve(value);}
        const errorListener = error; child.on('message', message); child.once('error', errorListener); child.once('exit', exit);
      });
      assert.equal(ready.calls, 1);
      const state = join(root, 'state'), path = join(state, 'selection.json'), consumer = backend === 'codex' ? 'fixture-only-codex' : dshOwnedProviderConsumer(state);
      const selected = loadGatewayProviderSelection({selection_path: path, selection_sha256: hash(fs.readFileSync(path)), backend_agent: backend,
        loaded_profile: {gateway: {allowed_clients: [{consumer_id: consumer, lane: 'interaction-bound'}]}}});
      reader = createProviderLifetimeObservationReader({channel: child, selected});
      const before = await reader.read(); assert.equal(before.status, 'ready'); assert.equal(before.outcome_retention.retained_output_count, 1);
      assert.equal(before.outcome_retention.provider_redispatch_allowed, false);
      const dir = join(state, 'provider-state', 'provider-outcomes'), names = fs.readdirSync(dir);
      assert.equal(names.length, 1); const evidence = fs.readFileSync(join(dir, names[0]));
      const exit = once(child, 'exit'); assert.equal(child.kill('SIGKILL'), true); const result = await exit;
      assert.equal(result[1], 'SIGKILL'); assert.equal(child.connected, false);
      for (let n = 0; n < 3; n++) {const after = await reader.read(); assert.equal(after.status, 'unavailable');
        assert.equal(after.ownership, 'unknown'); assert.equal(after.outcome_retention, undefined); assert.equal(after.durable_record_count, null);}
      assert.deepEqual(fs.readFileSync(join(dir, names[0])), evidence);
      assert.equal(before.outcome_retention.retained_output_count, 1, 'Prior frozen reading remains prior evidence, never current service.');
    });
}

// Open Questions: owner observations stop at disconnect; fresh-process recovery,
// native IPC/Tauri acceptance and external outcomes remain on the whole roadmap.
