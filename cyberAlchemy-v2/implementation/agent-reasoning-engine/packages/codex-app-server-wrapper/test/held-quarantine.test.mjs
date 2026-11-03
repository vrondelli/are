import assert from 'node:assert/strict';
import test from 'node:test';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,copyFileSync,readFileSync,rmSync,writeFileSync,renameSync,chmodSync,linkSync} from 'node:fs';
import {hostname,tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {digestValue} from '../src/canonical.mjs';
import {createPersistentGateway,isOwnedHeldQuarantine,isHeldQuarantineOwnedBy,isOwnedHeldQuarantineRead,isHeldQuarantineBindingOwnedBy,GATEWAY_CONNECTED_SCHEMA} from '../src/gateway.mjs';
import {createWindowsClientRecoveryState,isHeldQuarantinePrivateOwnedBy,isOwnedHistoryCoverageCapture} from '../src/windows-client-recovery-state.mjs';
import {decide} from '../../../src/decision-cli.mjs';
import {createFileGatewaySessionStore,createMemoryGatewaySessionStore,captureHeldRecoveryHistory} from '../src/gateway-session-store.mjs';
import {backendProcessBirthRef} from '../src/backend-process-birth.mjs';
import {materializeRecoveryHistoryBatch} from '../src/recovery-history-batch.mjs';
import {materializeRecoveryHistoryReservation,recoveryHistoryReservationQuery} from '../src/recovery-history-reservation.mjs';
import {heldQuarantineIntent,validHeldQuarantines} from '../src/held-quarantine-contract.mjs';
import {connectGatewayRpcTransport} from '../src/gateway-client.mjs';

const consumer='codex:human-chat',thread='held-thread',hash=c=>c.repeat(64),version='codex-cli 0.162.0-alpha.17.2';
const worker=fileURLToPath(new URL('./fixtures/held-history-worker.mjs',import.meta.url));
const installedCommand='/mnt/c/Users/vlad_/.codex/bin/wsl/d04c9d9044dd4815/codex';
let pinDir,pinnedCommand;
// Offline fixture only: preserve the actual full executable digest while
// avoiding repeated small reads over the Windows mount. This copy is NEVER
// executed: the trusted spawn below launches only the protocol Node worker.
test.after(()=>{if(pinDir)rmSync(pinDir,{recursive:true,force:true});});
test.before(()=>{pinDir=mkdtempSync(join(tmpdir(),'are-quarantine-pin-'));pinnedCommand=join(pinDir,'codex');copyFileSync(installedCommand,pinnedCommand);});
async function fixture(t,{mode='good',identity='missing',selected=true,observer=null,budget=4*1024*1024,spawnError=false,maxClients=8,privateState=false,privateMismatch=null}={}) {
  const dir=mkdtempSync(join(tmpdir(),'are-quarantine-')),path=join(dir,'journal.jsonl'),socket=join(dir,'gateway.sock');
  let store,gateway,now=0,privateOwner,privateOptions;const children=[],privateOwners=[];
  t.after(async()=>{for(const state of privateOwners){try{state.close();}catch{/* Changed test-owned lock is never rewritten. */}}
    try{await gateway?.close();}catch{/* Actual uncertainty is asserted by individual tests, never reset. */}
    for(const child of children)if(child.exitCode===null && child.signalCode===null){const ended=once(child,'exit');child.kill('SIGKILL');await ended;}
    store?.close();rmSync(dir,{recursive:true,force:true});});
  const old=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});children.push(old);
  const birth=backendProcessBirthRef(old.pid);assert.match(birth,/^[a-f0-9]{64}$/);
  const oldIdentity={host_name:hostname(),process_id:old.pid,birth_ref:birth};
  const ended=once(old,'exit');old.kill('SIGTERM');await ended;
  let saved=identity==='missing'?oldIdentity:identity==='live'?{host_name:hostname(),process_id:process.pid,birth_ref:backendProcessBirthRef(process.pid)}
    :identity==='legacy'?{host_name:hostname(),process_id:old.pid}:identity==='foreign'?{...oldIdentity,host_name:'foreign-host'}
    :identity==='reused'?{host_name:hostname(),process_id:process.pid,birth_ref:hash('f')}
    :identity==='unknown'?{host_name:hostname(),process_id:Number.MAX_SAFE_INTEGER,birth_ref:birth}:null;
  store=createFileGatewaySessionStore({path,write_observer:observer});
  const privatePath=join(dir,'private.json'),token='held-private-token';let privateDigest=hash('3');
  const privateReceipt=resumed=>({schema_version:GATEWAY_CONNECTED_SCHEMA,ok:true,consumer_id:consumer,resumed,
    continuity:{resume_token:token,resume_token_digest:digestValue(token)}});
  if(privateState){
    privateOptions={path:privatePath,consumer_id:consumer,acknowledgement_phase:true,require_admission_rendezvous:true,
      retirement_phase:true,read_turn_rejection:async()=>{throw Error('never retire in quarantine');},
      origin_association_phase:true,read_completed_objective:async()=>{throw Error('never create origin in quarantine');},
      evaluate_source_route:s=>decide('route',s),history_qualification_phase:true,
      create_history_owner:()=>{throw Error('never ordinary qualification in quarantine');}};
    const seed=createWindowsClientRecoveryState({...privateOptions,connection_epoch_digest:hash('4'),assert_connection_current:()=>true});
    privateOwners.push(seed);seed.bind_gateway(privateReceipt(false));seed.record_thread(thread);
    if(privateMismatch==='thread')seed.record_thread('foreign-private-thread');seed.close();
    privateDigest=JSON.parse(readFileSync(privatePath)).record_digest;
    privateOwner=createWindowsClientRecoveryState({...privateOptions,defer_connection_binding:true,held_quarantine_phase:true});privateOwners.push(privateOwner);
  }
  const append=(event_kind,content)=>store.append({event_kind,consumer_id:consumer,content});
  assert.equal(append('session-started',{lane:'interaction-bound',backend_adapter_id:'codex-app-server/v1',
    resume_token_digest:privateState && privateMismatch!=='token'?digestValue(token):hash('9'),
    ...(saved?{backend_process_identity:saved}:{})}).ok,true);
  assert.equal(append('thread-bound',{thread_ref:'backend-thread:'+digestValue(thread)}).ok,true);
  assert.equal(append('dispatch-intent',{request_key:'original',method:'turn/start',binding_digest:hash('a')}).ok,true);
  assert.equal(append('dispatch-outcome',{request_key:'original',response:{result:{}},response_digest:hash('b')}).ok,true);
  const proof=materializeRecoveryHistoryBatch({batch_id:hash('1'),coverage_digest:hash('2'),
    connection_epoch_digest:hash('4'),gateway_core_digest:hash('5'),revision:1,thread_histories:[],accepted:[],retired:[],staged:[],
    private_record_digest:privateMismatch==='root' || privateMismatch==='candidate'?hash('3'):privateDigest});
  const hold=materializeRecoveryHistoryReservation(proof,recoveryHistoryReservationQuery(proof,
    {candidate_private_record_digest:privateMismatch==='candidate'?privateDigest:hash('6'),qualification_id:hash('7')}),hash('8'));
  assert.equal(append('recovery-history-reserved',{reservation:hold}).ok,true);
  gateway=createPersistentGateway({listen_path:socket,session_store:store,expected_codex_version:version,
    allow_held_recovery_quarantine:selected,...(selected?{held_quarantine_clock:()=>now}:{}),max_retained_bytes_per_session:budget,max_clients:maxClients,
    backend:{command:pinnedCommand},
    // Existing successor pin guard stays intact. The trusted test launcher
    // starts ONLY this disposable zero-model Node worker, NEVER installed Codex.
    spawn_impl:(command,args,options)=>{assert.equal(command,pinnedCommand);
      assert.deepEqual(args,['app-server','--listen','stdio://']);
      if(spawnError)throw Error('fixture.launch-failed');
      const child=spawn(process.execPath,[worker,mode,thread],options);children.push(child);return child;},
    wrapper_factory:()=>{throw Error('quarantine must never enter wrapper/provider');}});
  await gateway.start();
  return {dir,path,socket,store,gateway,hold,append,children,privatePath,privateOwner,privateOptions,privateReceipt,advance:v=>{now=v;},
    capture:()=>gateway.capture_held_recovery_history(),begin:()=>gateway.begin_held_recovery_quarantine(gateway.capture_held_recovery_history())};
}
test('owned gateway quarantine uses real zero-model process, exact version/owned history and same journal without live admission',async t=>{
  const f=await fixture(t),before=f.store.getSession(consumer),capture=f.capture(),q=f.gateway.begin_held_recovery_quarantine(capture);
  assert.equal(isOwnedHeldQuarantine(q),true);assert.equal(isHeldQuarantineOwnedBy(q,f.gateway),true);assert.equal(isHeldQuarantineOwnedBy({},undefined),false);
  assert.equal(isOwnedHeldQuarantine({...q}),false);assert.throws(capture.assert_current);
  assert.equal((await q.initialize()).ok,true);assert.equal((await q.initialize()).ok,true);
  const read=await q.read_thread_history(thread);assert.equal(read.result.thread.id,thread);assert.equal(isOwnedHeldQuarantineRead(read),true);assert.equal(read.assert_current(),true);
  assert.equal(q.inspect().admission,'held');assert.equal(Object.hasOwn(q,'request'),false);assert.equal(Object.hasOwn(q,'turn_start'),false);
  assert.deepEqual(f.store.getSession(consumer).recovery_history_hold,f.hold);assert.deepEqual(f.store.getSession(consumer).backend_process_identity,before.backend_process_identity);
  const row=f.store.getSession(consumer).recovery_history_quarantines[0];assert.equal(validHeldQuarantines([row],f.hold),true);
  assert.equal(row.intent.source_session_digest,digestValue(before));assert.notEqual(row.intent.connection_epoch_digest,f.hold.connection_epoch_digest);
  const denied=connectGatewayRpcTransport({socket_path:f.socket,consumer_id:consumer,lane:'interaction-bound'});
  await assert.rejects(denied.ready);await denied.close();assert.equal(f.children.length,2,'normal client did not construct another backend');
  await q.close();assert.equal(isOwnedHeldQuarantine(q),false);assert.throws(read.assert_current);
  assert.ok(f.store.getSession(consumer).recovery_history_quarantines[0].stop);assert.equal(f.store.hasRecoveryHistoryHold(),true);
  assert.equal(f.store.compact().ok,true);assert.equal(captureHeldRecoveryHistory(f.store,consumer).evidence.admission,'held');
});
test('held initialization accepts coalesced known unscoped status without admitting another method',async t=>{
  const f=await fixture(t,{mode:'initialize-coalesced-status'}),q=f.begin();
  assert.equal((await q.initialize()).ok,true);
  assert.equal(q.inspect().closed,false);assert.equal(q.inspect().admission,'held');
  assert.equal((await q.read_thread_history(thread)).result.thread.id,thread);
  assert.equal(f.store.getSession(consumer).requests.length,1,'no new native turn is admitted');
  await q.close();
});
for(const mode of ['initialize-coalesced-tool','initialize-coalesced-unknown','initialize-coalesced-wrong-version'])
test(`coalesced initialization ${mode} remains fail closed with no ordinary admission`,async t=>{
  const f=await fixture(t,{mode}),q=f.begin();await assert.rejects(q.initialize());
  assert.equal(q.inspect().closed,true);assert.equal(f.store.hasRecoveryHistoryHold(),true);
  assert.equal(f.store.getSession(consumer).requests.length,1);await q.close();
});
test('quarantine selection is default-off and rejects unsupported/memory configuration before a launch',async t=>{
  const f=await fixture(t,{selected:false});assert.equal(Object.hasOwn(f.gateway,'begin_held_recovery_quarantine'),false);
  for(const extra of [{allow_held_recovery_quarantine:'yes'},{allow_held_recovery_quarantine:true,expected_codex_version:null},
    {allow_held_recovery_quarantine:true,backend:{mode:'daemon-proxy'}},
    {allow_held_recovery_quarantine:true,session_store:createMemoryGatewaySessionStore()}])
    assert.throws(()=>createPersistentGateway({listen_path:join(f.dir,'other.sock'),expected_codex_version:version,backend:{command:pinnedCommand},
      session_store:f.store,wrapper_factory:()=>({}),...extra}),/quarantine/);
  assert.equal(f.children.length,1);
});
test('actual held read-only process assembles full paginated history without another initialization or native turn',async t=>{
  const f=await fixture(t,{mode:'paginated'}),q=f.begin();
  await q.initialize();const read=await q.read_thread_history(thread);
  assert.deepEqual(read.result.thread.turns.map(row=>row.id),['page-one','page-two']);
  assert.equal(read.assert_current(),true);assert.equal(q.inspect().admission,'held');
  assert.equal(f.store.getSession(consumer).requests.filter(row=>row.method==='turn/start').length,1);
  await q.close();assert.throws(read.assert_current);
});
for(const identity of ['live','legacy','foreign','absent','unknown'])test(`old backend ${identity} is held before intent or backend construction`,async t=>{
  const f=await fixture(t,{identity}),before=readFileSync(f.path);assert.throws(f.begin,/old-/);
  assert.deepEqual(readFileSync(f.path),before);assert.equal(f.children.length,1);
});
test('unknown durable quarantine intent blocks another attempt; compaction/reopen cannot synthesize or drop it',async t=>{
  const f=await fixture(t),c=f.capture(),s=c.read_session(),intent=heldQuarantineIntent(s,c.evidence,hash('a'),hash('b'));
  assert.equal(f.append('recovery-quarantine-intent',{intent}).ok,true);assert.throws(f.begin,/history-unavailable/);
  assert.equal(f.children.length,1);const snapshot=f.store.getSession(consumer),{recovery_history_quarantines,...dropped}=snapshot;
  assert.equal(f.append('session-checkpoint',{session:dropped}).ok,false);assert.equal(f.store.compact().ok,true);
});
for(const mode of ['version-drift','wrong-thread','unknown-id','duplicate','overflow','unsolicited-tool'])
test(`read-only quarantine ${mode} never becomes ordinary native/tool admission`,async t=>{
  const f=await fixture(t,{mode}),q=f.begin();
  if(mode==='version-drift')await assert.rejects(q.initialize());
  else if(mode==='unsolicited-tool'){await q.initialize().catch(()=>{});await new Promise(r=>setTimeout(r,30));}
  else {await q.initialize();await q.read_thread_history(thread).catch(()=>{});}
  await q.close();assert.equal(q.inspect().closed,true);assert.equal(f.store.hasRecoveryHistoryHold(),true);
  assert.ok(f.store.getSession(consumer).recovery_history_quarantines[0].stop);assert.equal(f.children.length,2);
  if(['unknown-id','unsolicited-tool'].includes(mode)){
    const diagnostic=f.gateway.last_session_recovery_diagnostic();
    assert.equal(f.gateway.last_session_stop_reason(),'gateway.held-quarantine-protocol-failure');
    assert.equal(diagnostic.direction,'server');
    assert.equal(diagnostic.kind,mode==='unknown-id'?'response':'method');
    assert.equal(diagnostic.method,null,'arbitrary protocol methods are not projected');
    assert.equal(diagnostic.authority_effect,'none');
    for(const privateText of ['never execute','not-requested','tool-request',thread])
      assert.equal(JSON.stringify(diagnostic).includes(privateText),false);
  }
});
test('unknown thread/extra initialization input cannot reach the backend; new read invalidates original history',async t=>{
  const f=await fixture(t),q=f.begin();await assert.rejects(q.initialize({unexpected:true}));await q.initialize();
  await assert.rejects(q.read_thread_history('not-owned'));const first=await q.read_thread_history(thread),second=await q.read_thread_history(thread);
  assert.equal(isOwnedHeldQuarantineRead(first),false);assert.equal(second.assert_current(),true);await q.close();
});
test('original cumulative deadline cannot be reset by initialization or a new history request',async t=>{
  const f=await fixture(t),q=f.begin();await q.initialize();f.advance(30000);await assert.rejects(q.read_thread_history(thread));
  assert.equal(q.inspect().closed,true);assert.equal(isOwnedHeldQuarantine(q),false);
  if(f.children.at(-1).exitCode===null && f.children.at(-1).signalCode===null)await once(f.children.at(-1),'exit');
  await q.close();assert.equal(f.store.hasRecoveryHistoryHold(),true);
});
test('journal replacement through an ordinary history read stops the actual process without a manual close',async t=>{
  const f=await fixture(t),q=f.begin();await q.initialize();writeFileSync(f.path+'.copy',readFileSync(f.path),{mode:0o600});renameSync(f.path+'.copy',f.path);
  await assert.rejects(q.read_thread_history(thread));assert.equal(q.inspect().closed,true);assert.equal(isOwnedHeldQuarantine(q),false);
  if(f.children.at(-1).exitCode===null && f.children.at(-1).signalCode===null)await once(f.children.at(-1),'exit');
  await q.close();assert.equal(f.store.hasRecoveryHistoryHold(),true);
});
test('deadline through initialization itself revokes and stops the quarantine',async t=>{
  const f=await fixture(t),q=f.begin();f.advance(30000);await assert.rejects(q.initialize());
  assert.equal(q.inspect().closed,true);assert.equal(isOwnedHeldQuarantine(q),false);
  if(f.children.at(-1).exitCode===null && f.children.at(-1).signalCode===null)await once(f.children.at(-1),'exit');
  await q.close();
});
test('PID reused by another birth is not mistaken for an alive original backend',async t=>{
  const f=await fixture(t,{identity:'reused'}),q=f.begin();await q.initialize();await q.close();assert.equal(f.store.hasRecoveryHistoryHold(),true);
});
test('uncertain intent append starts no process and cannot be retried',async t=>{
  const f=await fixture(t,{observer:e=>{if(e.event_kind==='recovery-quarantine-intent')throw Error('fixture.intent-uncertain');}});
  assert.throws(f.begin,/journal-uncertain/);assert.equal(f.children.length,1);assert.throws(f.capture);
  assert.equal(f.store.hasRecoveryHistoryHold(),true);
});
test('uncertain process binding stops the actual child and retains an unknown durable intent',async t=>{
  const f=await fixture(t,{observer:e=>{if(e.event_kind==='recovery-quarantine-process')throw Error('fixture.process-uncertain');}});
  assert.throws(f.begin,/journal-uncertain/);await assert.rejects(f.gateway.close());
  assert.equal(f.children.length,2);assert.ok(f.children.at(-1).exitCode!==null || f.children.at(-1).signalCode!==null);
  assert.equal(f.store.getSession(consumer).recovery_history_quarantines[0].process,null);assert.throws(f.capture);
});
test('failed backend creation leaves an unknown launch intent, not a retry token',async t=>{
  const f=await fixture(t,{spawnError:true});assert.throws(f.begin,/fixture.launch-failed/);await f.gateway.close();
  assert.equal(f.children.length,1);assert.equal(f.store.getSession(consumer).recovery_history_quarantines[0].stop,null);
  assert.equal(f.store.hasRecoveryHistoryHold(),true);
});
test('public close cannot inject a reason and gateway shutdown uses its own durable stop reason',async t=>{
  const f=await fixture(t),q=f.begin();await q.initialize();assert.throws(()=>q.close('fabricated'),/input-invalid/);
  assert.equal(q.inspect().closed,false);await f.gateway.close();
  assert.equal(f.store.getSession(consumer).recovery_history_quarantines[0].stop.stop_reason,'gateway-shutdown');
});
test('uncertain stop append never becomes a known successful stop or another launch',async t=>{
  const f=await fixture(t,{observer:e=>{if(e.event_kind==='recovery-quarantine-stopped')throw Error('fixture.stop-uncertain');}}),q=f.begin();await q.initialize();
  await assert.rejects(q.close(),/journal-uncertain/);assert.equal(f.store.getSession(consumer).recovery_history_quarantines[0].stop,null);
  assert.equal(isOwnedHeldQuarantine(q),false);assert.throws(f.capture);assert.equal(f.children.length,2);
});
test('quarantine consumes the same client/process quota as ordinary gateway sessions',async t=>{
  const f=await fixture(t,{maxClients:1}),q=f.begin();await q.initialize();
  const other=connectGatewayRpcTransport({socket_path:f.socket,consumer_id:'codex:other-client',lane:'interaction-bound'});
  await assert.rejects(other.ready,/max-clients-reached/);await other.close();assert.equal(f.children.length,2);
  assert.equal(q.assert_current(),true);await q.close();
});
async function autoStopped(f,q){
  assert.equal(q.inspect().closed,true);assert.equal(isOwnedHeldQuarantine(q),false);
  const child=f.children.at(-1);if(child.exitCode===null && child.signalCode===null)await once(child,'exit',{signal:AbortSignal.timeout(5000)});
}
test('actual held binding belongs only to the initialized gateway quarantine and survives owned history reads',async t=>{
  const f=await fixture(t),q=f.begin();assert.throws(q.capture_held_binding,/unavailable/);await q.initialize();
  const c=q.capture_held_binding();assert.equal(isHeldQuarantineBindingOwnedBy(c,q),true);
  assert.equal(isHeldQuarantineBindingOwnedBy({...c},q),false);assert.equal(isHeldQuarantineBindingOwnedBy({},undefined),false);
  assert.equal(q.capture_held_binding(),c);assert.equal(c.binding.admission,'held');assert.equal(c.binding.original_reservation.reservation_digest,f.hold.reservation_digest);
  assert.equal(JSON.stringify(c).includes(f.dir),false);assert.throws(()=>q.capture_held_binding('extra'),/unavailable/);
  assert.throws(()=>q.attach_private_owner({}),/unverified/);await q.read_thread_history(thread);assert.equal(c.assert_current(),true);
  await q.close();assert.equal(isHeldQuarantineBindingOwnedBy(c,q),false);assert.throws(c.assert_current);
});
test('genuine loaded v12 private owner binds without an ordinary receipt, root write, token disclosure or chat admission',async t=>{
  const f=await fixture(t,{privateState:true}),q=f.begin();await q.initialize();const before=readFileSync(f.privatePath);
  const binding=f.privateOwner.bind_held_quarantine(q);assert.equal(binding.admission,'held');assert.equal(binding.root_posture,'original-root');
  assert.equal(binding.connection_epoch_digest,q.inspect().connection_epoch_digest);assert.equal(isHeldQuarantinePrivateOwnedBy(f.privateOwner,q),true);
  assert.equal(isHeldQuarantinePrivateOwnedBy({...f.privateOwner},q),false);assert.equal(isHeldQuarantinePrivateOwnedBy({},undefined),false);
  assert.equal(f.privateOwner.assert_held_quarantine_current(q),true);assert.equal(JSON.stringify(binding).includes('held-private-token'),false);
  const c=f.privateOwner.capture_history_coverage({complete:true});assert.equal(isOwnedHistoryCoverageCapture(c),true);
  assert.equal(c.manifest.current_connection_epoch_digest,binding.connection_epoch_digest);assert.equal(c.manifest.owner_posture.acknowledgement_held,true);
  assert.equal(c.assert_current(),true);assert.throws(f.privateOwner.assert_native_connection,/held/);
  await assert.rejects(f.privateOwner.qualify_history(),/unavailable/);await q.read_thread_history(thread);
  assert.deepEqual(readFileSync(f.privatePath),before);assert.equal(c.assert_current(),true);
  assert.throws(()=>f.privateOwner.bind_held_quarantine(q),/unavailable/);
  await q.close();assert.equal(isHeldQuarantinePrivateOwnedBy(f.privateOwner,q),false);assert.throws(c.assert_current);
});
for(const mismatch of ['token','root','thread','candidate'])test(`actual private ${mismatch} mismatch cannot bind or write and stops owned quarantine`,async t=>{
  const f=await fixture(t,{privateState:true,privateMismatch:mismatch}),q=f.begin();await q.initialize();const before=readFileSync(f.privatePath);
  assert.throws(()=>f.privateOwner.bind_held_quarantine(q),/mismatch/);await autoStopped(f,q);
  assert.deepEqual(readFileSync(f.privatePath),before);assert.equal(isHeldQuarantinePrivateOwnedBy(f.privateOwner,q),false);
  assert.throws(()=>f.privateOwner.bind_held_quarantine(q),/unavailable/);
});
for(const fault of ['root-copy','lock-copy','root-mode','root-hardlink','parent-mode','owner-close','deadline'])
test(`actual bound private ${fault} stops a normal quarantine read before forwarding/publishing`,async t=>{
  const f=await fixture(t,{privateState:true}),q=f.begin();await q.initialize();f.privateOwner.bind_held_quarantine(q);
  const writes=f.children.at(-1).stdin.bytesWritten;assert.equal(Number.isSafeInteger(writes),true);
  const cap=f.privateOwner.capture_history_coverage({complete:true}),target=fault==='lock-copy'?f.privatePath+'.writer.lock':f.privatePath;
  if(['root-copy','lock-copy'].includes(fault)){writeFileSync(target+'.copy',readFileSync(target),{mode:0o600});renameSync(target+'.copy',target);}
  if(fault==='root-mode')chmodSync(target,0o644);if(fault==='root-hardlink')linkSync(target,target+'.hardlink');
  if(fault==='parent-mode')chmodSync(f.dir,0o755);if(fault==='owner-close')f.privateOwner.close();if(fault==='deadline')f.advance(30000);
  await assert.rejects(q.read_thread_history(thread));await autoStopped(f,q);assert.equal(isHeldQuarantinePrivateOwnedBy(f.privateOwner,q),false);
  assert.equal(f.children.at(-1).stdin.bytesWritten,writes,'no history request forwarded after ownership failure');
  assert.throws(cap.assert_current);assert.equal(isOwnedHistoryCoverageCapture(cap),false);
});
for(const method of ['record_thread','bind_gateway','bind_native_connection'])
test(`held private ${method} attempt never becomes a writer/ordinary connection`,async t=>{
  const f=await fixture(t,{privateState:true}),q=f.begin();await q.initialize();f.privateOwner.bind_held_quarantine(q);const before=readFileSync(f.privatePath);
  const invoke=()=>method==='record_thread'?f.privateOwner.record_thread('new-thread'):
    method==='bind_gateway'?f.privateOwner.bind_gateway(f.privateReceipt(true)):f.privateOwner.bind_native_connection(hash('e'),()=>true);
  assert.throws(invoke,/quarantine/);await autoStopped(f,q);assert.deepEqual(readFileSync(f.privatePath),before);
});
test('held private selection is explicit and cannot create/migrate a root or bypass connection prerequisites',async t=>{
  const f=await fixture(t,{privateState:true});f.privateOwner.close();
  const normal=createWindowsClientRecoveryState({...f.privateOptions,defer_connection_binding:true});assert.equal(Object.hasOwn(normal,'bind_held_quarantine'),false);normal.close();
  for(const extra of [{held_quarantine_phase:'yes'},{held_quarantine_phase:true,defer_connection_binding:false},
    {held_quarantine_phase:true,history_qualification_phase:false},
    {held_quarantine_phase:true,path:join(f.dir,'missing-private.json')}])
    assert.throws(()=>createWindowsClientRecoveryState({...f.privateOptions,defer_connection_binding:true,...extra}),/quarantine/);
  const selected=createWindowsClientRecoveryState({...f.privateOptions,defer_connection_binding:true,held_quarantine_phase:true});
  assert.throws(()=>selected.bind_held_quarantine({capture_held_binding:()=>{throw Error('must not run');}}),/unavailable/);selected.close();
});
test('read-first then binding-second accounts BOTH retained capabilities against the same byte ceiling',async t=>{
  const reference=await fixture(t,{mode:'large-read'}),a=reference.begin();await a.initialize();await a.read_thread_history(thread);
  const readBytes=a.inspect().retained_bytes,binding=a.capture_held_binding();assert.ok(binding.retained_bytes>1000);
  const budget=readBytes+binding.retained_bytes-500;await a.close();
  const f=await fixture(t,{mode:'large-read',budget}),q=f.begin();await q.initialize();const read=await q.read_thread_history(thread);
  assert.equal(read.assert_current(),true);assert.ok(q.inspect().retained_bytes<=budget);
  assert.throws(q.capture_held_binding,/binding-byte-limit/);await autoStopped(f,q);assert.equal(isOwnedHeldQuarantineRead(read),false);
});
test('private root changes across an actual native-fixture await cannot publish a history capability',async t=>{
  const f=await fixture(t,{privateState:true,mode:'delayed-read'}),q=f.begin();await q.initialize();f.privateOwner.bind_held_quarantine(q);
  const ready=once(f.children.at(-1).stderr,'data',{signal:AbortSignal.timeout(5000)}),pending=q.read_thread_history(thread);
  // Attach the rejection handler BEFORE changing ownership, so no unhandled
  // promise race can replace the actual stop/zero-publication assertion.
  const refused=assert.rejects(pending);const [notice]=await ready;assert.match(notice.toString(),/HELD_READ_PENDING/);
  writeFileSync(f.privatePath+'.copy',readFileSync(f.privatePath),{mode:0o600});renameSync(f.privatePath+'.copy',f.privatePath);
  await refused;await autoStopped(f,q);assert.equal(isHeldQuarantinePrivateOwnedBy(f.privateOwner,q),false);
});
