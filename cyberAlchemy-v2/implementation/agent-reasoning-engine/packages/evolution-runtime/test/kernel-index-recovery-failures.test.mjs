import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {loadCandidateCycleDefinitionRegistry, materializeEvolutionCommand} from '../index.mjs';

function probe(mode, operation, fault) {
  const root = mkdtempSync(join(tmpdir(), 'are-index-recovery-'));
  const definition = loadCandidateCycleDefinitionRegistry().definitions.find(d => d.definition_ref === 'benchmark-research/v1');
  const request = {schema_version: 'are.evolution-kernel-request/v1', operation: 'process', event_drafts: [],
    command: materializeEvolutionCommand({idempotency_key: 'index:cli', expected_event_revision: 0,
      actor: {actor_id: 'agent:test', actor_kind: 'agent'}, worker_ref: null, cycle_ref: 'cycle:index',
      cycle_definition_ref: definition.definition_ref, cycle_definition_digest: definition.definition_digest,
      operation: 'cycle.diagnose', target: {record_kind: 'experiment', record_ref: 'experiment:index'}, payload: {objective_ref: 'objective:test'}})};
  const source = String.raw`
    import {DatabaseSync} from 'node:sqlite';import fs from 'node:fs';import {join} from 'node:path';import {syncBuiltinESMExports} from 'node:module';
    const [entry,root,mode,operation,fault]=process.argv.slice(1);
    const {createDurableEvolutionKernel,createEvolutionCoordinator,loadCandidateCycleDefinitionRegistry,materializeEvolutionCommand}=await import(entry);
    const {openSqliteEvolutionLedgerStore}=await import(new URL('./src/sqlite-ledger-store-v1.mjs',entry));
    const ledger=join(root,'evolution-ledger.sqlite'),index=join(root,'index','evolution.sqlite');
    if(mode==='sqlite')openSqliteEvolutionLedgerStore({path:ledger}).close();
    const registry=loadCandidateCycleDefinitionRegistry(),definition=registry.definitions.find(d=>d.definition_ref==='benchmark-research/v1');
    const command=operation==='cli'?JSON.parse(process.argv[6]).command:materializeEvolutionCommand({
      idempotency_key:'index:command',expected_event_revision:0,actor:{actor_id:'agent:test',actor_kind:'agent'},worker_ref:null,
      cycle_ref:'cycle:index',cycle_definition_ref:definition.definition_ref,cycle_definition_digest:definition.definition_digest,
      operation:'cycle.diagnose',target:{record_kind:'experiment',record_ref:'experiment:index'},payload:{objective_ref:'objective:test'}});
    const drafts=[{event_type:'diagnosis-recorded',payload:{diagnosis_ref:'diagnosis:test',disposition:'active'}}];
    const kernel=createDurableEvolutionKernel({root,require_enabled:['rejected','cli'].includes(operation)});
    if(operation==='recover')kernel.process(command,{event_drafts:drafts});
    let captured;const coordinator=createEvolutionCoordinator({kernel:{...kernel,processCoordination(command,options){captured={command,options};return kernel.processCoordination(command,options);}},
      registry,verify_plan:()=>true,validators:{'validator:test':()=>({ok:true})},cycle_validators:{'benchmark-research':()=>({ok:true})},now:()=> '2026-10-09T12:00:00.000Z'});
    const admission={idempotency_key:'index:phase',expected_event_revision:0,actor:{actor_id:'agent:test',actor_kind:'agent'},worker_ref:null,
      cycle_ref:'cycle:index',cycle_definition_ref:definition.definition_ref,cycle_definition_digest:definition.definition_digest,phase:'construction',prerequisite_receipt_refs:[],
      plan:{schema_version:'are.research-work-plan/v1',plan_digest:'a'.repeat(64),research_dag:{dag_digest:'b'.repeat(64)},
        tasks:[{task_id:'task:test',title:'Validate supplied evidence',owner:'agent',lane:'product-construction',stage:'P3',question_ref:'question:test',depends_on:[],completion_criteria:['criterion:test'],validator_ref:'validator:test'}],
        topological_order:['task:test'],authority_effect:'none'},
      envelope:{schema_version:'are.evolution-effect-envelope/v1',envelope_ref:'envelope:test',cycle_ref:'cycle:index',cycle_definition_digest:definition.definition_digest,authorization_ref:'decision:test',
        allowed_effect_classes:['repository-read'],resource_limits:{maximum_attempts:1,maximum_concurrency:1,maximum_tokens:0,maximum_cost:0,maximum_elapsed_seconds:30},expires_at:'2030-01-01T00:00:00.000Z',enabled:true,authority_effect:'none'}};
    const nativeExec=DatabaseSync.prototype.exec,nativeClose=DatabaseSync.prototype.close,nativeMkdir=fs.mkdirSync,nativeOpen=fs.openSync,nativeFsClose=fs.closeSync;
    const held=new Set(),lockDescriptors=new Set();let armed=true,indexExecs=0,indexCloses=0;
    const injected=()=>Object.assign(Error('DO_NOT_RENDER_INDEX_SECRET private native failure'),{code:'EIO'});
    fs.mkdirSync=(path,...args)=>{if(armed&&path===join(root,'index')&&fault==='open')throw injected();return nativeMkdir(path,...args);};
    fs.openSync=(path,...args)=>{const fd=nativeOpen(path,...args);if(path===kernel.paths.lock)lockDescriptors.add(fd);return fd;};
    fs.closeSync=fd=>{if(armed&&fault==='writer-close'&&lockDescriptors.has(fd))throw injected();return nativeFsClose(fd);};syncBuiltinESMExports();
    DatabaseSync.prototype.exec=function(sql){
      if(this.location()===index){indexExecs++;
        if(armed&&fault==='write'&&sql.startsWith('PRAGMA journal_mode='))throw injected();
        if(armed&&sql==='COMMIT;'&&['commit-before','rollback-close'].includes(fault))throw injected();
        if(armed&&sql==='COMMIT;'&&fault==='commit-after'){nativeExec.call(this,sql);throw injected();}
        if(armed&&sql==='ROLLBACK;'&&fault==='rollback-close')throw injected();
      }return nativeExec.call(this,sql);
    };
    DatabaseSync.prototype.close=function(){
      const path=this.location();if(path===index)indexCloses++;
      if(armed&&path===index&&['close-before','close-after','rollback-close','writer-close','ledger-close'].includes(fault)){
        if(fault==='close-after')nativeClose.call(this);else held.add(this);throw injected();
      }
      if(armed&&path===ledger&&fault==='ledger-close'){held.add(this);throw injected();}
      return nativeClose.call(this);
    };
    const run=()=>operation==='recover'?kernel.recover():operation==='coordination'?coordinator.admitPhase(admission):kernel.process(command,{event_drafts:operation==='rejected'?[]:drafts});
    let first,exit=null,result;
    try{
      if(operation==='cli'){
        const argv=process.argv,write=process.stdout.write;let stdout='';
        process.argv=[process.execPath,new URL('./bin/kernel.mjs',entry).pathname,'--root',root];process.stdout.write=chunk=>{stdout+=String(chunk);return true;};
        try{await import(new URL('./bin/kernel.mjs',entry));first=JSON.parse(stdout);exit=process.exitCode??0;}
        finally{process.argv=argv;process.stdout.write=write;process.exitCode=0;}
      }else{try{first=run();}catch(error){first={thrown:true,code:error.code??null,message:error.message};}}
      armed=false;const before={exec:indexExecs,close:indexCloses};
      const subsequent=operation==='cli'?{}:{inspect:kernel.inspect(),diagnose:kernel.diagnose(),recover:kernel.recover(),
        command:operation==='coordination'?kernel.processCoordination(captured.command,captured.options):kernel.process(command,{event_drafts:drafts}),
        read_object:kernel.readObject({sha256:'a'.repeat(64),byte_length:1}),read_artifact:kernel.readArtifact({artifact_ref:'sha256:'+'a'.repeat(64)}),
        artifact:kernel.putArtifact({bytes:'evidence',media_type:'text/plain',semantic_binding:{cycle_ref:'cycle:index',cycle_definition_digest:definition.definition_digest,role:'evidence',provenance_refs:['source:test'],claim_ceiling:'fixture only'}})};
      const after={exec:indexExecs,close:indexCloses};
      const lockPresent=fs.existsSync(kernel.paths.lock);
      // Only this disposable test owns these instrumented handles. Production
      // does not perform cleanup retry or infer that an uncertain writer stopped.
      for(const db of held){try{nativeClose.call(db);}catch{}}held.clear();
      const fresh=createDurableEvolutionKernel({root,require_enabled:['rejected','cli'].includes(operation)}),observed=fresh.inspect();
      const replay=operation==='coordination'?fresh.processCoordination(captured.command,captured.options):fresh.process(command,{event_drafts:drafts});
      const recovery=lockPresent?null:fresh.recover();
      const final=fresh.inspect();
      result={mode,operation,fault,first,exit,subsequent,before,after,lock_present:lockPresent,replay,recovery,
        commit_count:observed.value.commit_count,head_commit_digest:observed.value.head_commit_digest,final_commit_count:final.value.commit_count,
        phase_count:final.value.coordination?.phases?.length??0};
    }finally{DatabaseSync.prototype.exec=nativeExec;DatabaseSync.prototype.close=nativeClose;fs.mkdirSync=nativeMkdir;fs.openSync=nativeOpen;fs.closeSync=nativeFsClose;syncBuiltinESMExports();
      for(const db of held){try{nativeClose.call(db);}catch{}}for(const fd of lockDescriptors){try{nativeFsClose(fd);}catch{}}}
    console.log(JSON.stringify(result));
  `;
  try {
    const r=spawnSync(process.execPath,['--input-type=module','-e',source,new URL('../index.mjs',import.meta.url).href,root,mode,operation,fault,JSON.stringify(request)],
      {input:JSON.stringify(request),encoding:'utf8',timeout:20000,maxBuffer:256*1024});
    assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);
  } finally {rmSync(root,{recursive:true,force:true});}
}

function indexDetail(r) {
  const outer=r.first.residue?.[0];
  return r.first.stage==='operational-index'?outer:outer?.operational_index??outer?.writer_lock_release?.operational_index;
}

function verify(r) {
  assert.equal(r.first.ok,false,JSON.stringify(r.first));
  assert.equal(r.first.stage,r.fault==='writer-close'?'writer-lock-release':r.fault==='ledger-close'?'ledger-store-close':'operational-index');
  const detail=indexDetail(r);assert.ok(detail,JSON.stringify(r.first));
  assert.equal(detail.ledger_commit,r.operation==='recover'?'not-written':'confirmed');
  assert.equal(detail.commit_ref,r.operation==='recover'?null:`evolution-commit:${r.head_commit_digest}`);
  assert.equal(detail.command_disposition,r.operation==='recover'?null:['rejected','cli'].includes(r.operation)?'rejected':'accepted');
  if(r.operation==='recover')assert.equal(detail.receipt_ref,null);
  else assert.match(detail.receipt_ref,/^evolution-(?:command|coordination)-receipt:[a-f0-9]{64}$/u);
  assert.equal(detail.index.database_closed,['open','write','commit-before','commit-after'].includes(r.fault)?r.fault==='open'?null:true:false);
  assert.equal(detail.index.database_opened,r.fault!=='open');
  assert.equal(detail.index.index_commit_confirmed,['close-before','close-after','writer-close','ledger-close'].includes(r.fault));
  assert.equal(detail.index.operation_status,r.fault==='open'?'not-started':['write','commit-before','commit-after','rollback-close'].includes(r.fault)?'threw':'returned');
  assert.equal(detail.index.rollback_confirmed,r.fault==='commit-before'?true:['write','commit-after','rollback-close'].includes(r.fault)?false:null);
  assert.equal(detail.index.operation_error_code,['open','write','commit-before','commit-after','rollback-close'].includes(r.fault)?'EIO':null);
  assert.equal(detail.index.close_error_code,['close-before','close-after','rollback-close','writer-close','ledger-close'].includes(r.fault)?'EIO':null);
  assert.equal(r.commit_count,1);assert.equal(r.final_commit_count,1);
  if(r.operation==='coordination')assert.equal(r.phase_count,1);
  if(!['open','write','commit-before','commit-after'].includes(r.fault)&&r.operation!=='cli'){
    for(const [method,value] of Object.entries(r.subsequent)){
      assert.equal(value.ok,false,method);
      assert.equal(value.stage,r.fault==='ledger-close'?'ledger-store-close-hold':'operational-index-close-hold');
    }
    assert.deepEqual(r.after,r.before,'Unconfirmed close must hold before further index work.');
  }
  if(r.lock_present){assert.equal(r.replay.ok,false);assert.ok(r.replay.reason_codes.includes('kernel.writer-lock-held'));}
  else{assert.equal(r.replay.disposition,'replayed');assert.equal(r.recovery.ok,true);}
  if(r.operation==='cli')assert.equal(r.exit,2);
  assert.ok(!JSON.stringify(r.first).includes('DO_NOT_RENDER_INDEX_SECRET'));
  assert.ok(!Object.hasOwn(r.first,'value'));
}

for(const mode of ['file','sqlite'])for(const operation of ['accepted','rejected','coordination','recover'])
  for(const fault of ['open','write','commit-before','commit-after','close-before','close-after'])
    test(`${mode} ${operation}: ${fault} index failure retains ledger facts and safe recovery`,()=>verify(probe(mode,operation,fault)));

for(const mode of ['file','sqlite'])for(const fault of ['rollback-close','writer-close'])
  test(`${mode}: compound ${fault} retains distinct index and writer outcomes`,()=>verify(probe(mode,'accepted',fault)));
test('SQLite: compound ledger/index close retains both cleanup boundaries',()=>verify(probe('sqlite','accepted','ledger-close')));

for(const mode of ['file','sqlite'])for(const fault of ['write','close-before'])
  test(`real JSON-stdin CLI ${mode}: ${fault} retains committed rejection and exits2`,()=>verify(probe(mode,'cli',fault)));

for(const mode of ['file','sqlite'])test(`${mode}: successful index build preserves normal commit/replay/recovery`,()=>{
  const r=probe(mode,'accepted','none');assert.equal(r.first.ok,true);assert.equal(r.first.disposition,'accepted');
  assert.equal(r.replay.disposition,'replayed');assert.equal(r.recovery.ok,true);assert.equal(r.commit_count,1);assert.equal(r.final_commit_count,1);
});
