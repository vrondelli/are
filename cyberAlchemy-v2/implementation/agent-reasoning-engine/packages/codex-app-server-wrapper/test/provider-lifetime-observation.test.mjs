import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {EventEmitter, once} from 'node:events';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {attachProviderLifetimeObservationOwner, createProviderLifetimeObservationReader,
  readProviderLifetimeObservation, validProviderLifetimeObservation, unavailableProviderLifetimeObservation} from '../src/provider-lifetime-observation.mjs';
import {createManagedGatewayProviderLifetime, managedProviderSocketPath} from '../src/managed-provider-lifetime.mjs';
import {loadGatewayProviderSelection} from '../src/gateway-provider-endpoint.mjs';
import {createPersistentGateway} from '../src/gateway.mjs';
import {readAdapterObservation} from '../src/adapter-observation-client.mjs';
import {projectAdapterObservation} from '../src/adapter-observation.mjs';
import {projectDshWebAdapterObservation} from '../../dsh-gateway-backend-adapter/src/web-adapter-observation.mjs';
import {createDshOwnedProviderLifetime} from '../../dsh-gateway-backend-adapter/src/web-provider-lifetime.mjs';
import {dshOwnedProviderConsumer} from '../../dsh-gateway-backend-adapter/src/web-provider-selection.mjs';
import {createDshWebAdapterObservationServer} from '../../dsh-gateway-backend-adapter/src/web-adapter-observation.mjs';

const ready = () => ({schema_version: 'are.provider-lifetime-observation/v1', ownership: 'managed', status: 'ready',
  backend_agent: 'codex', source_kind: 'pinned-source', bootstrap_status: 'initialized', active_request_count: 0,
  uncertain_request_count: 0, durable_record_count: 3, qualification: 'unqualified', authority_effect: 'none'});
const selectedFixture = {value: {backend_agent: 'codex'}, selection_digest: 'a'.repeat(64), selection_sha256: 'b'.repeat(64)};
function pair() {const left = new EventEmitter(), right = new EventEmitter();
  left.send = (m, cb) => {queueMicrotask(() => right.emit('message', structuredClone(m))); cb?.();};
  right.send = (m, cb) => {queueMicrotask(() => left.emit('message', structuredClone(m))); cb?.();};
  return {left, right};}

test('closed content-free summary refuses inconsistent state, counts, bootstrap, authority and private fields', () => {
  assert.equal(validProviderLifetimeObservation(ready()), true);
  assert.equal(validProviderLifetimeObservation(unavailableProviderLifetimeObservation()), true);
  for (const patch of [{prompt:'private'}, {status:'qualified'}, {qualification:'qualified'}, {authority_effect:'granted'},
    {ownership:'external'}, {source_kind:'unknown'}, {bootstrap_status:'failed'}, {active_request_count:17},
    {uncertain_request_count:1}, {durable_record_count:129}, {active_request_count:null}]) {
    assert.equal(validProviderLifetimeObservation({...ready(), ...patch}), false, JSON.stringify(patch));
  }
});

for (const backend of ['codex', 'dsh']) test('actual managed owner inspection stays inactive then reports service readiness without a callback for ' + backend, async t => {
  const root = mkdtempSync(join(tmpdir(), 'are-life-ui255-')), state = join(root,'state'); mkdirSync(state,{mode:0o700});
  const path = join(state,'selection.json'), consumer = backend === 'dsh' ? dshOwnedProviderConsumer(state) : 'fixture-only-' + backend;
  const v = {schema_version:'are.gateway-provider-endpoint-selection/v1',backend_agent:backend,socket_path:managedProviderSocketPath(state),
    bindings:[{consumer_id:consumer,lane:'interaction-bound',providers:['objective_provider'],requirement_seed:'none'}],
    limits:{timeout_ms:1000,max_frame_bytes:4096,max_in_flight:2}};
  writeFileSync(path,JSON.stringify(v),{mode:0o600});
  const selected = loadGatewayProviderSelection({selection_path:path,selection_sha256:createHash('sha256').update(readFileSync(path)).digest('hex'),
    backend_agent:backend,loaded_profile:{gateway:{allowed_clients:[{consumer_id:consumer,lane:'interaction-bound'}]}}});
  let calls = 0; const options={provider_service:{binding_digest:'d'.repeat(64),provider_bindings:new Map([[consumer,{lane:'interaction-bound',providers:{objective_provider(){calls++;return {};}}}]])}};
  const owner = backend === 'codex' ? createManagedGatewayProviderLifetime({config:{providerSelection:selected,stateDir:state,runtimeBundle:'fixture-only',runtimeBundleDigest:'a'.repeat(64)},token:'c'.repeat(64),options})
    : createDshOwnedProviderLifetime({selected:{home:state,workspace:state,semanticSelection:null,providerSelection:{workspace:state,selection_path:path,selection_sha256:selected.selection_sha256}},
      manifest:JSON.parse(readFileSync(new URL('../../dsh-gateway-backend-adapter/config/dsh-host-owned-provider-bootstrap254.parent.candidate.json',import.meta.url))),token:'c'.repeat(64),options});
  t.after(async()=>{await owner.close();rmSync(root,{recursive:true,force:true});});
  const before = readProviderLifetimeObservation(owner); assert.equal(before.status,'prepared'); assert.equal(before.source_kind,'supplied-handlers');
  assert.equal(existsSync(join(state,'provider-state')),false); await owner.start();
  const observed = readProviderLifetimeObservation(owner); assert.equal(observed.status,'ready'); assert.equal(observed.active_request_count,0);
  assert.equal(observed.durable_record_count,0); assert.equal(observed.backend_agent,backend); assert.equal(calls,0);
  assert.doesNotMatch(JSON.stringify(observed),/fixture-only|selection.json|stateDir|binding_digest/);
  if(backend==='dsh') {
    const token='dsh-owner-observer-private-token-32-bytes',socket=join(state,'observer.sock');
    const server=await createDshWebAdapterObservationServer({path:socket,token,observe:()=>projectDshWebAdapterObservation({runtime_epoch_id:'dsh-owner-offline',gateway_healthy:true,host_running:false,faulted:false,quarantined:false,provider_lifetime:readProviderLifetimeObservation(owner)})});
    try {assert.equal((await readAdapterObservation({socket_path:socket,token})).provider_lifetime.status,'ready');}
    finally {await server.close();}
  }
  await owner.close(); assert.equal(readProviderLifetimeObservation(owner).status,'closed');
});

test('missing, accessor, async and throwing inspectors report unknown, never zero service work', () => {
  for (const owner of [null, {}, {get inspect(){assert.fail('accessor must not run');}},
    {inspect(){throw Error('private');}}, {inspect:async()=>({})}, {inspect:()=>({schema_version:'wrong'})}]) {
    assert.deepEqual(readProviderLifetimeObservation(owner), unavailableProviderLifetimeObservation());
  }
});

test('selection-bound inherited IPC replies on demand, not cached, without calling any provider', async t => {
  const {left,right}=pair(); let phase='prepared';
  const owner={inspect:()=>({schema_version:'are.managed-provider-lifetime/v1',ownership:'managed',status:phase,backend_agent:'codex',
    bootstrap:{status:phase==='prepared'?'prepared':'initialized'},service:phase==='prepared'?null:{active_request_count:1,uncertain_request_count:0,request_record_count:2},qualification:'unqualified',authority_effect:'none'})};
  const server=attachProviderLifetimeObservationOwner({channel:left,owner,selected:selectedFixture});
  const client=createProviderLifetimeObservationReader({channel:right,selected:selectedFixture});
  t.after(()=>{server.close();client.close();});
  assert.equal((await client.read()).status,'prepared'); phase='ready';
  assert.equal((await client.read()).active_request_count,1); phase='closed';
  assert.equal((await client.read()).status,'closed');
  server.close(); client.close(); assert.equal((await client.read()).status,'unavailable');
  assert.equal(left.listenerCount('message'),0);assert.equal(right.listenerCount('message'),0);
});

test('wrong identity, backend, nonce and malformed responses never publish retained positive data', async t => {
  for(const defect of ['identity','backend','nonce','shape']) {
    const {left,right}=pair();left.on('message',m=>left.send({schema_version:'are.managed-provider-observation-response/v1',
      nonce:defect==='nonce'?'0'.repeat(36):m.nonce,identity:{backend_agent:'codex',selection_digest:defect==='identity'?'c'.repeat(64):'a'.repeat(64),selection_sha256:'b'.repeat(64)},
      observation:defect==='backend'?{...ready(),backend_agent:'dsh'}:defect==='shape'?{...ready(),prompt:'private'}:ready()}));
    const reader=createProviderLifetimeObservationReader({channel:right,selected:selectedFixture,timeout_ms:20});t.after(()=>reader.close());
    assert.equal((await reader.read()).status,'unavailable');
  }
});

test('bounded pending admission, disconnect, send failure and close settle as unknown with no retry', async t => {
  const channel=new EventEmitter();let sends=0;channel.send=()=>{sends++;};
  const reader=createProviderLifetimeObservationReader({channel,max_pending:1,timeout_ms:50});t.after(()=>reader.close());
  const first=reader.read();assert.equal((await reader.read()).status,'unavailable');assert.equal(sends,1);
  channel.emit('disconnect');assert.equal((await first).status,'unavailable');assert.equal((await reader.read()).status,'unavailable');assert.equal(sends,1);
  const other=new EventEmitter();other.send=()=>{throw Error('private');};const failed=createProviderLifetimeObservationReader({channel:other});
  assert.equal((await failed.read()).status,'unavailable');failed.close();
});

test('independent disposable Node child uses the real IPC protocol and removes pending readers on disconnect', async t => {
  const url=new URL('../src/provider-lifetime-observation.mjs',import.meta.url).href;
  const script=`import {attachProviderLifetimeObservationOwner} from ${JSON.stringify(url)};
    attachProviderLifetimeObservationOwner({channel:process,selected:${JSON.stringify(selectedFixture)},owner:{inspect:()=>({schema_version:'are.managed-provider-lifetime/v1',ownership:'managed',status:'ready',backend_agent:'codex',service:{active_request_count:0,uncertain_request_count:0,request_record_count:2},qualification:'unqualified',authority_effect:'none'})}});
    process.on('disconnect',()=>process.exit(0));`;
  const child=spawn(process.execPath,['--input-type=module','-e',script],{stdio:['ignore','ignore','ignore','ipc']});
  const reader=createProviderLifetimeObservationReader({channel:child,selected:selectedFixture});
  t.after(()=>{reader.close();if(child.exitCode===null)child.kill();});
  const result=await reader.read();assert.equal(result.status,'ready');assert.equal(result.source_kind,'supplied-handlers');
  child.disconnect();await once(child,'exit');assert.equal((await reader.read()).status,'unavailable');
});

test('real gateway observer joins an on-demand owner reading, withdraws failures and never opens a backend', async t => {
  const dir=mkdtempSync(join(tmpdir(),'are-owner-observer255-'));const token='owner-observer-token-at-least-32-bytes';let reads=0,state=ready();
  const gateway=createPersistentGateway({listen_path:join(dir,'g.sock'),observation_listen_path:join(dir,'o.sock'),observation_token:token,
    wrapper_factory(){assert.fail('observation must not construct a wrapper');},spawn_impl(){assert.fail('native forbidden');},
    provider_lifetime_reader:async()=>{reads++;if(state instanceof Error)throw state;return state;}});
  t.after(async()=>{await gateway.close();rmSync(dir,{recursive:true,force:true});});await gateway.start();assert.equal(reads,0);
  const read=()=>readAdapterObservation({socket_path:join(dir,'o.sock'),token});
  assert.equal((await read()).provider_lifetime.status,'ready');state=Error('private');
  assert.equal((await read()).provider_lifetime.status,'unavailable');state={...ready(),prompt:'private'};
  assert.equal((await read()).provider_lifetime.status,'unavailable');assert.equal(reads,3);assert.deepEqual(gateway.inspect().sessions,[]);
  assert.equal(gateway.observeAdapters().provider_lifetime,undefined,'A synchronous read cannot claim an unqueried owner.');
});

test('existing Node and DSH projectors preserve optional absence and refuse malformed owner fields', () => {
  const nodeInput={runtime_epoch_id:'offline-epoch',backend_adapter_id:'fixture/v1',observed_at_unix_ms:Date.now(),sessions:[],
    backend_capabilities:{operations:Object.fromEntries(['turn_start','turn_interrupt','turn_steer','thread_resume','thread_compact','effect_requests'].map(k=>[k,'unknown'])),history_persistence:'unknown'}};
  assert.equal(projectAdapterObservation(nodeInput).provider_lifetime,undefined);
  assert.deepEqual(projectAdapterObservation({...nodeInput,provider_lifetime:ready()}).provider_lifetime,ready());
  const dshInput={runtime_epoch_id:'dsh-offline',gateway_healthy:true,host_running:false,faulted:false,quarantined:false};
  assert.equal(projectDshWebAdapterObservation(dshInput).provider_lifetime,undefined);
  assert.deepEqual(projectDshWebAdapterObservation({...dshInput,provider_lifetime:{...ready(),backend_agent:'dsh'}}).provider_lifetime,{...ready(),backend_agent:'dsh'});
  assert.throws(()=>projectDshWebAdapterObservation({runtime_epoch_id:'dsh-offline',provider_lifetime:ready()}));
  assert.throws(()=>projectAdapterObservation({...nodeInput,provider_lifetime:{...ready(),prompt:'private'}}));
  assert.throws(()=>projectDshWebAdapterObservation({runtime_epoch_id:'dsh-offline',provider_lifetime:{...ready(),qualification:'qualified'}}));
});

test('actual launchers bind observation owner before ready and close readers/owners with consumers', () => {
  const managed=readFileSync(new URL('../bin/are-managed-session.mjs',import.meta.url),'utf8');
  assert.ok(managed.indexOf('providerObservationOwner = attachProviderLifetimeObservationOwner')<managed.indexOf('const gatewayReady = await parentStop.wait'));
  assert.ok(managed.indexOf('providerObservationOwner?.close()')>managed.indexOf('await stop(gateway)'));
  const child=readFileSync(new URL('../bin/are-codex-gateway.mjs',import.meta.url),'utf8');
  assert.match(child,/managedIpcRequired\s*\? createProviderLifetimeObservationReader/);assert.match(child,/managed_host_observation_reader: lifetimeObservation\?\.readManagedHost/);
  assert.match(managed,/companion_reader: \(\) => readManagedCompanionObservation\(companion/);
  const dsh=readFileSync(new URL('../../dsh-gateway-backend-adapter/bin/are-dsh-web-host.mjs',import.meta.url),'utf8');
  assert.match(dsh,/provider_lifetime: readProviderLifetimeObservation\(providerLifetime\)/);
  assert.match(dsh,/managed_companion: readManagedCompanionObservation\(companion/);
});

// Open Questions: native launch/GUI and selected real interpreter acceptance
// remain separate; Node fixtures are not Codex or DSH native backend tests.
