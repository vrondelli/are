import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {startManagedCompanion} from '../src/managed-companion-lifecycle.mjs';
import {readManagedCompanionObservation, validManagedCompanionObservation, unavailableManagedCompanionObservation} from '../src/managed-companion-observation.mjs';
import {attachProviderLifetimeObservationOwner, createProviderLifetimeObservationReader, readProviderLifetimeObservation} from '../src/provider-lifetime-observation.mjs';
import {projectDshWebAdapterObservation, createDshWebAdapterObservationServer} from '../../dsh-gateway-backend-adapter/src/web-adapter-observation.mjs';
import {createPersistentGateway} from '../src/gateway.mjs';
import {readAdapterObservation} from '../src/adapter-observation-client.mjs';

const launch={command:'/not-executed/offline-fixture',args:[],mode:'direct'};
const owner={inspect:()=>({schema_version:'are.managed-provider-lifetime/v1',ownership:'none',status:'disabled',backend_agent:null,qualification:'unqualified',authority_effect:'none'})};
function channels(){const left=new EventEmitter(),right=new EventEmitter();left.connected=right.connected=true;
  left.send=(m,cb)=>{queueMicrotask(()=>right.emit('message',structuredClone(m)));cb?.();};right.send=(m,cb)=>{queueMicrotask(()=>left.emit('message',structuredClone(m)));cb?.();};return{left,right};}
const observed=(controller,mode='codex')=>readManagedCompanionObservation(controller,{backend_agent:mode,launch});
test('actual shared controller reports process facts and confirmed child exit, not GUI or descendant success',async()=>{
  const child=new EventEmitter();child.kill=()=>{queueMicrotask(()=>child.emit('exit'));return true;};
  const controller=startManagedCompanion({launch,env:{},spawnChild:()=>child});
  assert.equal(observed(controller).status,'starting');child.emit('spawn');await controller.ready;
  assert.equal(observed(controller).status,'process-started');assert.equal(observed(controller).ready_basis,'process-spawn');
  const closing=controller.close();assert.equal(observed(controller).status,'closing');await closing;
  const v=observed(controller);assert.equal(v.status,'closed');assert.equal(v.process_exit_observed,true);
  assert.equal(v.gui_state,'not-verified');assert.equal(v.descendant_cleanup,'not-verified');assert.equal(validManagedCompanionObservation(v),true);
  assert.doesNotMatch(JSON.stringify(v),/not-executed|fixture|pid|token|socket|prompt/);
});
test('selection absence, missing inspectors and malformed/private or inflated assertions fail closed',async()=>{
  assert.equal(readManagedCompanionObservation(null,{backend_agent:'dsh'}).status,'disabled');
  assert.equal(readManagedCompanionObservation(null,{backend_agent:'dsh',launch}).status,'starting');
  for(const controller of [{},{get inspect(){assert.fail('getter executed');}},{inspect(){throw Error('private');}},
    {inspect:async()=>({})},{inspect:()=>({schema_version:'wrong'})}])assert.deepEqual(observed(controller),unavailableManagedCompanionObservation());
  const v=readManagedCompanionObservation(null,{backend_agent:'codex'});
  for(const patch of [{pid:1},{path:'/private'},{token:'private'},{gui_state:'ready'},{descendant_cleanup:'confirmed'},
    {authority_effect:'granted'},{status:'process-started'},{process_exit_observed:true},{backend_agent:'browser'}])assert.equal(validManagedCompanionObservation({...v,...patch}),false);
  let calls=0;const accessor={...v};Object.defineProperty(accessor,'status',{enumerable:true,get(){calls++;return 'disabled';}});
  assert.equal(validManagedCompanionObservation(accessor),false);assert.equal(calls,0);
});
test('unexpected child exit and spawn failure cannot become successful closed or GUI-ready observations',async()=>{
  for(const error of [false,true]){
    const child=new EventEmitter();child.kill=()=>true;const controller=startManagedCompanion({launch,env:{},spawnChild:()=>child});
    if(error)child.emit('error',Error('private'));else{child.emit('spawn');await controller.ready;child.emit('exit',0);}
    if(error)await assert.rejects(controller.ready);const v=observed(controller);
    assert.equal(v.status,'faulted');assert.equal(v.stop_reason,error?'spawn-failed':'child-exit');
    assert.equal(v.process_exit_observed,!error);assert.equal(validManagedCompanionObservation(v),true);await controller.close();
  }
});
test('one inherited channel keeps the legacy reply exact and explicitly requests uncached combined owner/Companion data',async()=>{
  const{left,right}=channels();let reads=0,status='starting';
  const server=attachProviderLifetimeObservationOwner({channel:left,owner,companion_reader:()=>{reads++;return readManagedCompanionObservation(null,{backend_agent:'codex',launch:status==='starting'?launch:null});}});
  const client=createProviderLifetimeObservationReader({channel:right,backend_agent:'codex',timeout_ms:20});
  try{
    assert.equal((await client.read()).status,'disabled');assert.equal(reads,0);
    assert.equal((await client.readManagedHost()).managed_companion.status,'starting');assert.equal(reads,1);status='disabled';
    assert.equal((await client.readManagedHost()).managed_companion.status,'disabled');assert.equal(reads,2);
    server.close();assert.equal((await client.readManagedHost()).managed_companion.status,'unavailable');
  }finally{client.close();server.close();}assert.equal(left.listenerCount('message'),0);assert.equal(right.listenerCount('message'),0);
});
test('combined IPC refuses foreign backend, absent extended reply, malformed/private fields and disconnect without stale positive status',async()=>{
  for(const change of ['foreign','missing','private']){
    const{left,right}=channels();left.on('message',m=>left.send({schema_version:'are.managed-provider-observation-response/v1',nonce:m.nonce,
      identity:{backend_agent:null,selection_digest:null,selection_sha256:null},observation:readProviderLifetimeObservation(owner),
      ...(change==='missing'?{}:{managed_companion:{...readManagedCompanionObservation(null,{backend_agent:change==='foreign'?'dsh':'codex'}),...(change==='private'?{token:'private'}:{})}})}));
    const client=createProviderLifetimeObservationReader({channel:right,timeout_ms:20,backend_agent:'codex'});
    try{const v=await client.readManagedHost();assert.equal(v.managed_companion.status,'unavailable');assert.equal(v.provider_lifetime.status,'unavailable');}
    finally{client.close();}
  }
  const{right}=channels(),reader=createProviderLifetimeObservationReader({channel:right,timeout_ms:20});
  const pending=reader.readManagedHost();right.emit('disconnect');assert.equal((await pending).managed_companion.status,'unavailable');reader.close();
});
test('actual private DSH observer transports only closed Companion facts and refuses cross-owner projection',async t=>{
  const root=mkdtempSync(join(tmpdir(),'are-companion-observe279-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const v=readManagedCompanionObservation(null,{backend_agent:'dsh',launch});
  const args={runtime_epoch_id:'offline-dsh-companion',gateway_healthy:true,host_running:false,faulted:false,quarantined:false,managed_companion:v};
  assert.throws(()=>projectDshWebAdapterObservation({...args,managed_companion:{...v,backend_agent:'codex'}}),/managed-companion-invalid/);
  const token='fixture-observer-token-32-bytes-only',socket=join(root,'observer.sock');
  const server=await createDshWebAdapterObservationServer({path:socket,token,observe:()=>projectDshWebAdapterObservation(args)});
  try{assert.deepEqual((await readAdapterObservation({socket_path:socket,token})).managed_companion,v);}finally{await server.close();}
});
test('gateway combined reader and DSH observer share additive field without a second provider read or conflicting reader',async t=>{
  const root=mkdtempSync(join(tmpdir(),'are-companion-gateway279-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const token='fixture-observer-token-32-bytes-only',socket=join(root,'observer.sock');let reads=0,failed=false;
  const factory=()=>{throw Error('no session or backend may be created');};
  assert.throws(()=>createPersistentGateway({listen_path:join(root,'a.sock'),wrapper_factory:factory,
    provider_lifetime_reader:()=>{},managed_host_observation_reader:()=>{}}),/managed-host-reader-invalid/);
  const gateway=createPersistentGateway({listen_path:join(root,'gateway.sock'),observation_listen_path:socket,observation_token:token,
    wrapper_factory:factory,managed_host_observation_reader:async()=>{reads++;if(failed)throw Error('private');
      return{provider_lifetime:readProviderLifetimeObservation(owner),managed_companion:readManagedCompanionObservation(null,{backend_agent:'codex',launch})};}});
  try{await gateway.start();let v=await readAdapterObservation({socket_path:socket,token});assert.equal(v.managed_companion.status,'starting');assert.equal(reads,1);
    failed=true;v=await readAdapterObservation({socket_path:socket,token});assert.equal(v.managed_companion.status,'unavailable');assert.equal(v.provider_lifetime.status,'unavailable');assert.equal(reads,2);
  }finally{await gateway.close();}
});

// Open Questions: disposable Node IPC/socket facts are not native/GUI acceptance.
