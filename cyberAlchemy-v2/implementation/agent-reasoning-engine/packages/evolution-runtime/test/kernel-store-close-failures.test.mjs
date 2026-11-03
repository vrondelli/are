import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {loadCandidateCycleDefinitionRegistry, materializeEvolutionCommand} from '../index.mjs';

function probe(operation, boundary = 'before') {
  const root = mkdtempSync(join(tmpdir(), 'are-kernel-store-close-'));
  const source = String.raw`
    import {DatabaseSync} from 'node:sqlite';import {join} from 'node:path';import fs from 'node:fs';import {syncBuiltinESMExports} from 'node:module';
    const index=process.argv[1],root=process.argv[2],operation=process.argv[3],boundary=process.argv[4];
    const {createDurableEvolutionKernel,createEvolutionCoordinator,loadCandidateCycleDefinitionRegistry,materializeEvolutionCommand}=await import(index);
    const {openSqliteEvolutionLedgerStore}=await import(new URL('./src/sqlite-ledger-store-v1.mjs',index));
    const ledger=join(root,'evolution-ledger.sqlite');openSqliteEvolutionLedgerStore({path:ledger}).close();
    const registry=loadCandidateCycleDefinitionRegistry(),definition=registry.definitions.find(d=>d.definition_ref==='benchmark-research/v1');
    const command=operation==='cli'?JSON.parse(process.argv[5]).command:materializeEvolutionCommand({idempotency_key:'store-close:test',expected_event_revision:0,
      actor:{actor_id:'agent:test',actor_kind:'agent'},worker_ref:null,cycle_ref:'cycle:store-close',
      cycle_definition_ref:definition.definition_ref,cycle_definition_digest:definition.definition_digest,
      operation:'cycle.diagnose',target:{record_kind:'experiment',record_ref:'experiment:store-close'},payload:{objective_ref:'objective:test'}});
    let injected=true;
    const originalFault=Object.assign(Error('private original DO_NOT_RENDER_STORE_SECRET'),{code:'EFAULT_TEST'});
    const kernel=createDurableEvolutionKernel({root,require_enabled:['rejected','cli'].includes(operation),fault_injector(stage){
      if(injected&&((operation==='threw-before'&&stage==='after-objects')||(operation==='threw-after'&&stage==='after-commit')))
        throw originalFault;
    }});
    const nativeClose=DatabaseSync.prototype.close,held=new Set();let closeCalls=0,armed=false,skipCliConstructor=operation==='cli',coordinationReady=false;
    DatabaseSync.prototype.close=function(){
      if(this.location()===ledger){closeCalls++;
        if(armed&&skipCliConstructor){skipCliConstructor=false;return nativeClose.call(this);}
        if(armed&&boundary!=='none'&&(operation!=='coordination'||coordinationReady)){
          if(boundary==='after')nativeClose.call(this);else held.add(this);
          throw Object.assign(Error('private close DO_NOT_RENDER_STORE_SECRET'),{code:'EIO'});
        }
      }
      return nativeClose.call(this);
    };
    const artifact={bytes:'supplied test evidence',media_type:'text/plain',semantic_binding:{cycle_ref:'cycle:store-close',
      cycle_definition_digest:definition.definition_digest,role:'evidence',provenance_refs:['source:test'],claim_ceiling:'test only'}};
    const savedArtifact=operation==='read-artifact'?kernel.putArtifact(artifact).value:null;
    const nativeFsClose=fs.closeSync,nativeFsOpen=fs.openSync,lockDescriptors=new Set();
    if(operation==='lock-close'){
      fs.openSync=(path,...args)=>{const fd=nativeFsOpen(path,...args);if(path===kernel.paths.lock)lockDescriptors.add(fd);return fd;};
      fs.closeSync=fd=>{if(armed&&lockDescriptors.has(fd))throw Object.assign(Error('lock close'),{code:'EIO'});return nativeFsClose(fd);};
      syncBuiltinESMExports();
    }
    let captured;
    const coordinator=createEvolutionCoordinator({kernel:{...kernel,processCoordination(command,options){captured={command,options};coordinationReady=true;return kernel.processCoordination(command,options);}},
      registry,verify_plan:()=>true,validators:{'validator:test':()=>({ok:true})},cycle_validators:{'benchmark-research':()=>({ok:true})},now:()=> '2026-10-09T12:00:00.000Z'});
    const admission={idempotency_key:'store-close:phase',expected_event_revision:0,actor:{actor_id:'agent:test',actor_kind:'agent'},worker_ref:null,
      cycle_ref:'cycle:store-close',cycle_definition_ref:definition.definition_ref,cycle_definition_digest:definition.definition_digest,
      phase:'construction',prerequisite_receipt_refs:[],plan:{schema_version:'are.research-work-plan/v1',plan_digest:'a'.repeat(64),research_dag:{dag_digest:'b'.repeat(64)},
      tasks:[{task_id:'task:close',title:'Validate supplied evidence',owner:'agent',lane:'product-construction',stage:'P3',question_ref:'question:close',depends_on:[],
        completion_criteria:['criterion:test'],validator_ref:'validator:test'}],topological_order:['task:close'],authority_effect:'none'},
      envelope:{schema_version:'are.evolution-effect-envelope/v1',envelope_ref:'envelope:test',cycle_ref:'cycle:store-close',cycle_definition_digest:definition.definition_digest,
        authorization_ref:'decision:test',allowed_effect_classes:['repository-read'],resource_limits:{maximum_attempts:1,maximum_concurrency:1,maximum_tokens:0,maximum_cost:0,maximum_elapsed_seconds:30},
        expires_at:'2030-01-01T00:00:00.000Z',enabled:true,authority_effect:'none'}};
    armed=true;
    const run=()=>operation==='inspect'?kernel.inspect():operation==='diagnose'?kernel.diagnose():operation==='recover'?kernel.recover():
      operation==='artifact'?kernel.putArtifact(artifact):operation==='coordination'?coordinator.admitPhase(admission):
      operation==='read-artifact'?kernel.readArtifact({artifact_ref:savedArtifact.artifact_id}):operation==='read-object'?kernel.readObject({sha256:'a'.repeat(64),byte_length:1}):
      kernel.process(command,{event_drafts:operation==='invalid'?[]:[{event_type:'diagnosis-recorded',payload:{diagnosis_ref:'diagnosis:test',disposition:'active'}}]});
    let first,output;
    try{
      if(operation==='cli'){
        const argv=process.argv,write=process.stdout.write;let stdout='';
        process.argv=[process.execPath,new URL('./bin/kernel.mjs',index).pathname,'--root',root];
        process.stdout.write=chunk=>{stdout+=String(chunk);return true;};
        try{await import(new URL('./bin/kernel.mjs',index));first=JSON.parse(stdout);}
        finally{process.argv=argv;process.stdout.write=write;}
      }else{try{first=run();}catch(error){first={thrown:true,same:error===originalFault,code:error.code??null};}}
      armed=false;injected=false;
      const countBefore=closeCalls;
      const retry=operation==='cli'?kernel.process(command,{event_drafts:[]}):run();
      const subsequent=operation==='cli'?{}:{inspect:kernel.inspect(),diagnose:kernel.diagnose(),recover:kernel.recover(),
        artifact:kernel.putArtifact(artifact),read_object:kernel.readObject({sha256:'a'.repeat(64),byte_length:1}),
        read_artifact:kernel.readArtifact({artifact_ref:'sha256:'+'a'.repeat(64)})};
      const closeCallsAfterHold=closeCalls;
      const fresh=createDurableEvolutionKernel({root,require_enabled:['rejected','cli'].includes(operation)});
      const observed=fresh.inspect();
      const replay=['accepted','rejected','threw-after','cli'].includes(operation)?fresh.process(command,{event_drafts:[]}):null;
      const coordinationReplay=operation==='coordination'?fresh.processCoordination(captured.command,captured.options):null;
      output={operation,boundary,first,retry,subsequent,close_calls:closeCallsAfterHold,close_calls_after_first:countBefore,
        commit_count:observed.value.commit_count,lock_present:fs.existsSync(kernel.paths.lock),replay,
        coordination_replay:coordinationReplay,phase_count:observed.value.coordination?.phases?.length??0,
        final_commit_count:fresh.inspect().value.commit_count};
    }finally{DatabaseSync.prototype.close=nativeClose;for(const database of held){try{nativeClose.call(database);}catch{}}
      fs.openSync=nativeFsOpen;fs.closeSync=nativeFsClose;syncBuiltinESMExports();for(const fd of lockDescriptors){try{nativeFsClose(fd);}catch{}}}
    console.log(JSON.stringify(output));
  `;
  const definition = loadCandidateCycleDefinitionRegistry().definitions.find(d => d.definition_ref === 'benchmark-research/v1');
  const request = {schema_version:'are.evolution-kernel-request/v1',operation:'process',event_drafts:[],
    command:materializeEvolutionCommand({idempotency_key:'store-close:cli',expected_event_revision:0,
      actor:{actor_id:'agent:test',actor_kind:'agent'},worker_ref:null,cycle_ref:'cycle:store-close',
      cycle_definition_ref:definition.definition_ref,cycle_definition_digest:definition.definition_digest,
      operation:'cycle.diagnose',target:{record_kind:'experiment',record_ref:'experiment:store-close'},payload:{objective_ref:'objective:test'}})};
  try {
    const result = spawnSync(process.execPath,['--input-type=module','-e',source,new URL('../index.mjs',import.meta.url).href,root,operation,boundary,JSON.stringify(request)],
      {encoding:'utf8',input:JSON.stringify(request),timeout:15000,maxBuffer:128*1024});
    assert.equal(result.status,operation==='cli'?2:0,result.stderr);
    return JSON.parse(result.stdout);
  } finally {rmSync(root,{recursive:true,force:true});}
}

for (const boundary of ['before','after']) {
  for (const operation of ['accepted','rejected','invalid','threw-before','threw-after','artifact','inspect','diagnose','recover','read-object','read-artifact','coordination','lock-close','cli']) {
    test(operation==='cli'
      ? `actual JSON-stdin CLI: ${boundary}-native-close uncertainty retains committed rejection`
      : `SQLite ${operation}: ${boundary}-native-close uncertainty retains outcome and refuses this instance`, () => {
      const r=probe(operation,boundary);
      assert.equal(r.first.ok,false,JSON.stringify(r.first));
      assert.equal(r.first.stage,'ledger-store-close');
      assert.deepEqual(r.first.reason_codes,['kernel.ledger-store-close-failed']);
      const detail=r.first.residue[0];
      assert.equal(detail.code,'EIO');
      assert.equal(detail.store_closed,false);
      assert.equal(detail.operation_status,operation.startsWith('threw-')?'threw':'returned');
      assert.equal(detail.operation_error_code,operation.startsWith('threw-')?'EFAULT_TEST':null);
      if(['accepted','rejected','coordination','cli'].includes(operation))assert.ok(detail.commit_ref);
      if(operation==='lock-close'){
        assert.equal(detail.operation_failure_stage,'writer-lock-release');
        assert.equal(detail.writer_lock_release.descriptor_closed,false);
        assert.ok(detail.writer_lock_release.commit_ref);
      }
      if(operation==='cli')assert.equal(r.retry.disposition,'replayed');
      else {
        assert.equal(r.retry.ok,false);
        assert.deepEqual(r.retry.reason_codes,['kernel.ledger-store-close-unconfirmed']);
      }
      for(const [method,result] of Object.entries(r.subsequent)){
        assert.equal(result.ok,false,method);assert.deepEqual(result.reason_codes,['kernel.ledger-store-close-unconfirmed']);
      }
      if(operation!=='cli')assert.equal(r.close_calls,r.close_calls_after_first);
      assert.equal(r.lock_present,operation==='lock-close');
      assert.equal(r.commit_count,['accepted','rejected','threw-after','coordination','lock-close','cli'].includes(operation)?1:0);
      assert.equal(r.final_commit_count,r.commit_count);
      if(['accepted','rejected','threw-after'].includes(operation))assert.equal(r.replay.disposition,'replayed');
      if(operation==='coordination'){assert.equal(r.coordination_replay.disposition,'replayed');assert.equal(r.phase_count,1);}
      assert.ok(!JSON.stringify(r.first).includes('DO_NOT_RENDER_STORE_SECRET'));
      assert.ok(!Object.hasOwn(detail,'value'));
    });
  }
}

test('successful SQLite cleanup preserves the original operation exception and safe replay',()=>{
  const r=probe('threw-after','none');assert.equal(r.first.thrown,true);assert.equal(r.first.same,true);
  assert.equal(r.first.code,'EFAULT_TEST');assert.equal(r.commit_count,1);assert.equal(r.retry.disposition,'replayed');
});

test('the direct store does not mark a failed native close successful; explicit close can retry',()=>{
  const root=mkdtempSync(join(tmpdir(),'are-store-close-retry-'));
  const source=String.raw`
    import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';
    const {openSqliteEvolutionLedgerStore}=await import(process.argv[1]);const store=openSqliteEvolutionLedgerStore({path:process.argv[2]});
    const native=DatabaseSync.prototype.close;let calls=0,armed=true;
    DatabaseSync.prototype.close=function(){calls++;if(armed)throw Error('close failed');return native.call(this);};
    try{assert.throws(()=>store.close(),/close failed/);assert.throws(()=>store.list('ledgers/commits/'),/CLOSED/);
      armed=false;store.close();assert.equal(calls,2);store.close();assert.equal(calls,2);
    }finally{DatabaseSync.prototype.close=native;}
    console.log(JSON.stringify({status:'PASS',native_close_calls:calls}));
  `;
  try{const r=spawnSync(process.execPath,['--input-type=module','-e',source,new URL('../src/sqlite-ledger-store-v1.mjs',import.meta.url).href,join(root,'ledger.sqlite')],{encoding:'utf8',timeout:15000});
    assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).status,'PASS');
  }finally{rmSync(root,{recursive:true,force:true});}
});
