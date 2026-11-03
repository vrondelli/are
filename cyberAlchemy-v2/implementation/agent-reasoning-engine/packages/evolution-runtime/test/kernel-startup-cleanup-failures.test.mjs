import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

function probe(kind, stage, boundary = 'none', operation = 'inspect', readOnly = false) {
  const root = mkdtempSync(join(tmpdir(), 'are-ledger-startup-'));
  const source = String.raw`
    import fs from 'node:fs';import {syncBuiltinESMExports} from 'node:module';import {DatabaseSync} from 'node:sqlite';import {join} from 'node:path';
    const [index,root,kind,stage,boundary,operation,readOnlyText]=process.argv.slice(1),readOnly=readOnlyText==='true';
    const mod=await import(new URL('./src/sqlite-ledger-store-v1.mjs',index));
    const describe=mod.describeSqliteEvolutionLedgerStartupFailure??(()=>null);
    const {createDurableEvolutionKernel,loadCandidateCycleDefinitionRegistry,materializeEvolutionCommand}=await import(index);
    const ledger=join(root,'evolution-ledger.sqlite');const seedStore=mod.openSqliteEvolutionLedgerStore({path:ledger}),storeSchema=seedStore.schema_version;seedStore.close();
    const registry=loadCandidateCycleDefinitionRegistry(),definition=registry.definitions.find(d=>d.definition_ref==='benchmark-research/v1');
    const command=materializeEvolutionCommand({idempotency_key:'startup:retained',expected_event_revision:0,
      actor:{actor_id:'agent:startup',actor_kind:'agent'},worker_ref:null,cycle_ref:'cycle:startup',cycle_definition_ref:definition.definition_ref,
      cycle_definition_digest:definition.definition_digest,operation:'cycle.diagnose',target:{record_kind:'experiment',record_ref:'experiment:startup'},payload:{objective_ref:'objective:test'}});
    const existing=createDurableEvolutionKernel({root,require_enabled:false});
    const seeded=existing.process(command,{event_drafts:[{event_type:'diagnosis-recorded',payload:{diagnosis_ref:'diagnosis:test',disposition:'active'}}]});
    if(!seeded.ok)throw Error('fixture seed refused');
    const initial=existing.inspect();
    if(stage==='schema-incompatible'){
      const db=new DatabaseSync(ledger);db.prepare("UPDATE ledger_meta SET value=? WHERE key='schema_version'").run('foreign-schema');db.close();
    }
    const nativePrepare=DatabaseSync.prototype.prepare,nativeExec=DatabaseSync.prototype.exec,nativeClose=DatabaseSync.prototype.close;
    const nativeMkdir=fs.mkdirSync;let armed=true,prepareCalls=0,execCalls=0,closeCalls=0;const held=new Set();
    const original=Object.assign(Error('private original DO_NOT_RENDER_STARTUP_SECRET'),{code:'EFAULT_TEST'});
    const matches=sql=>stage==='journal-mode'?sql==='PRAGMA journal_mode=WAL':stage==='synchronous'?sql.startsWith('PRAGMA synchronous=FULL;'):
      stage==='schema-create'?sql.startsWith('CREATE TABLE IF NOT EXISTS ledger_entries'):stage==='schema-version'?sql.startsWith('SELECT value FROM ledger_meta'):
      stage==='integrity-check'?sql==='PRAGMA integrity_check':false;
    DatabaseSync.prototype.prepare=function(sql,...args){prepareCalls++;
      if(armed&&this.location()===ledger){
        if(matches(sql))throw original;
        if(stage==='wal-unavailable'&&sql==='PRAGMA journal_mode=WAL')return {get:()=>({journal_mode:'delete'})};
        if(stage==='sync-unavailable'&&sql==='PRAGMA synchronous')return {get:()=>({synchronous:0})};
        if(stage==='integrity-corrupt'&&sql==='PRAGMA integrity_check')return {get:()=>({integrity_check:'private DO_NOT_RENDER_STARTUP_SECRET'})};
      }return nativePrepare.call(this,sql,...args);};
    DatabaseSync.prototype.exec=function(sql,...args){execCalls++;if(armed&&this.location()===ledger&&matches(sql))throw original;return nativeExec.call(this,sql,...args);};
    DatabaseSync.prototype.close=function(){closeCalls++;if(armed&&this.location()===ledger&&boundary!=='none'){
      if(boundary==='after')nativeClose.call(this);else held.add(this);
      throw Object.assign(Error('private close DO_NOT_RENDER_STARTUP_SECRET'),{code:'EIO'});
    }return nativeClose.call(this);};
    if(stage==='layout'){fs.mkdirSync=(...args)=>{if(armed)throw original;return nativeMkdir(...args);};syncBuiltinESMExports();}
    if(stage==='open'){fs.renameSync(ledger,join(root,'retained-ledger.sqlite'));fs.mkdirSync(ledger);}
    let kernel=kind==='method'?existing:null,first,thrown=null,output;
    const run=()=>operation==='inspect'?kernel.inspect():operation==='diagnose'?kernel.diagnose():operation==='recover'?kernel.recover():
      operation==='artifact'?kernel.putArtifact({bytes:'new evidence',media_type:'text/plain',semantic_binding:{cycle_ref:'cycle:startup',
        cycle_definition_digest:definition.definition_digest,role:'evidence',provenance_refs:['source:test'],claim_ceiling:'test only'}}):
      operation==='read-object'?kernel.readObject({sha256:'a'.repeat(64),byte_length:1}):operation==='read-artifact'?kernel.readArtifact({artifact_ref:'sha256:'+'a'.repeat(64)}):
      operation==='coordination'?kernel.processCoordination(command,{event_drafts:[]}):
      kernel.process(command,{event_drafts:[]});
    try {
      if(kind==='cli'){
        const argv=process.argv,write=process.stdout.write;let stdout='';
        process.argv=[process.execPath,new URL('./bin/kernel.mjs',index).pathname,'--root',root];
        process.stdout.write=chunk=>{stdout+=String(chunk);return true;};
        try{await import(new URL('./bin/kernel.mjs',index));first=JSON.parse(stdout);}
        finally{process.argv=argv;process.stdout.write=write;}
      }else{
        try{
          if(kind==='factory'){const s=mod.openSqliteEvolutionLedgerStore({path:ledger,read_only:readOnly});first={healthy:true};s.close();}
          else{if(kind==='constructor')kernel=createDurableEvolutionKernel({root,require_enabled:false});first=run();}
        }catch(error){thrown=error;first={thrown:true,same_original:error===original,report:describe(error),report_frozen:Object.isFrozen(describe(error)),message:error.message,code:error.code??null};}
      }
      const callsAfterFirst={prepare:prepareCalls,exec:execCalls,close:closeCalls};armed=false;
      let subsequent=null;
      if(kernel&&boundary!=='none'&&kind!=='factory')subsequent={inspect:kernel.inspect(),diagnose:kernel.diagnose(),recover:kernel.recover(),
        process:kernel.process(command,{event_drafts:[]}),coordination:kernel.processCoordination(command,{event_drafts:[]}),artifact:kernel.putArtifact({bytes:'not admitted'}),
        read_object:kernel.readObject({sha256:'a'.repeat(64),byte_length:1}),read_artifact:kernel.readArtifact({artifact_ref:'sha256:'+'a'.repeat(64)})};
      const callsAfterHold={prepare:prepareCalls,exec:execCalls,close:closeCalls};
      const confirmedCleanupRetry=kind==='method'&&boundary==='none'?run():null;
      DatabaseSync.prototype.prepare=nativePrepare;DatabaseSync.prototype.exec=nativeExec;DatabaseSync.prototype.close=nativeClose;
      fs.mkdirSync=nativeMkdir;syncBuiltinESMExports();
      for(const db of held){try{nativeClose.call(db);}catch{}}
      let metadataAfterFailure=null;
      if(stage==='schema-incompatible'){
        const db=new DatabaseSync(ledger);metadataAfterFailure=db.prepare("SELECT value FROM ledger_meta WHERE key='schema_version'").get().value;
        // Exact disposable fixture repair belongs to the test, not production.
        db.prepare("UPDATE ledger_meta SET value=? WHERE key='schema_version'").run(storeSchema);db.close();
      }
      let fresh=null;if(stage!=='open')fresh=createDurableEvolutionKernel({root,require_enabled:false}).inspect();
      output={kind,stage,boundary,read_only:readOnly,first,subsequent,calls_after_first:callsAfterFirst,calls_after_hold:callsAfterHold,
        before_commit_count:initial.value.commit_count,fresh_commit_count:fresh?.value?.commit_count??null,lock_present:fs.existsSync(existing.paths.lock),confirmed_cleanup_retry:confirmedCleanupRetry,
        metadata_after_failure:metadataAfterFailure};
      // Keep thrown factory errors alive through observation; their private
      // uncertain-handle association must not require exposing the handle.
      if(thrown)output.final_report=describe(thrown);
    } finally{armed=false;DatabaseSync.prototype.prepare=nativePrepare;DatabaseSync.prototype.exec=nativeExec;DatabaseSync.prototype.close=nativeClose;
      fs.mkdirSync=nativeMkdir;syncBuiltinESMExports();for(const db of held){try{nativeClose.call(db);}catch{}}}
    console.log(JSON.stringify(output));
  `;
  try {
    const result=spawnSync(process.execPath,['--input-type=module','-e',source,new URL('../index.mjs',import.meta.url).href,root,kind,stage,boundary,operation,String(readOnly)],
      {encoding:'utf8',input:JSON.stringify({schema_version:'are.evolution-kernel-request/v1',operation:'inspect'}),timeout:15000,maxBuffer:128*1024});
    assert.equal(result.status,kind==='cli'?2:0,result.stderr);
    return JSON.parse(result.stdout);
  } finally {rmSync(root,{recursive:true,force:true});}
}

function checkReport(report,{stage,boundary,readOnly=false,initialized=false}) {
  assert.ok(report,'bounded startup report missing');
  assert.equal(report.stage,stage);assert.equal(report.read_only,readOnly);
  assert.equal(report.database_opened,true);assert.equal(report.database_closed,boundary==='none');
  assert.equal(report.initialization_confirmed,initialized);
  assert.equal(report.operation_status,initialized?'returned':'threw');
  assert.equal(report.operation_error_code,initialized?null:'EFAULT_TEST');
  assert.equal(report.close_error_code,boundary==='none'?null:'EIO');
  assert.equal(report.ledger_commit,'not-attempted');
  assert.ok(!JSON.stringify(report).includes('DO_NOT_RENDER_STARTUP_SECRET'));
}

for(const readOnly of [false,true])for(const stage of readOnly?['schema-version','integrity-check']:['journal-mode','synchronous','schema-create','schema-version','integrity-check'])
  for(const boundary of ['none','before','after'])test(`factory ${readOnly?'read':'write'} ${stage} / ${boundary} cleanup preserves original and bounded facts`,()=>{
    const r=probe('factory',stage,boundary,'inspect',readOnly);
    assert.equal(r.first.thrown,true);assert.equal(r.first.same_original,true);
    assert.equal(r.first.report_frozen,true);
    checkReport(r.first.report,{stage,boundary,readOnly});assert.deepEqual(r.final_report,r.first.report);
    assert.equal(r.first.report.operation_reason,'sqlite-ledger.startup-operation-failed');
    assert.equal(r.calls_after_first.close,1);assert.equal(r.fresh_commit_count,r.before_commit_count);assert.equal(r.lock_present,false);
  });

for(const stage of ['integrity-check','initial-close'])for(const boundary of ['before','after'])test(`kernel constructor ${stage} / ${boundary} retains startup hold`,()=>{
  const r=probe('constructor',stage,boundary);
  assert.equal(r.first.ok,false);assert.equal(r.first.stage,'ledger-store-startup');
  assert.deepEqual(r.first.reason_codes,['kernel.ledger-store-startup-failed']);
  checkReport(r.first.residue[0],{stage,boundary,initialized:stage==='initial-close'});
  for(const result of Object.values(r.subsequent)){assert.equal(result.stage,'ledger-store-startup-hold');assert.deepEqual(result.reason_codes,['kernel.ledger-store-startup-unconfirmed']);}
  assert.deepEqual(r.calls_after_hold,r.calls_after_first);assert.equal(r.fresh_commit_count,1);assert.equal(r.lock_present,false);
});

for(const operation of ['inspect','diagnose','recover','artifact','read-object','read-artifact','process','coordination'])for(const boundary of ['before','after'])
  test(`kernel ${operation} startup / ${boundary} cleanup refuses before ledger admission`,()=>{
    const r=probe('method','integrity-check',boundary,operation);
    assert.equal(r.first.ok,false);assert.equal(r.first.stage,'ledger-store-startup');
    checkReport(r.first.residue[0],{stage:'integrity-check',boundary,readOnly:operation==='read-artifact'});
    for(const result of Object.values(r.subsequent))assert.deepEqual(result.reason_codes,['kernel.ledger-store-startup-unconfirmed']);
    assert.deepEqual(r.calls_after_hold,r.calls_after_first);assert.equal(r.fresh_commit_count,1);assert.equal(r.lock_present,false);
  });

for(const stage of ['integrity-check','initial-close'])for(const boundary of ['before','after'])test(`actual JSON-stdin CLI ${stage} / ${boundary} preserves bounded startup failure`,()=>{
  const r=probe('cli',stage,boundary);assert.equal(r.first.ok,false);assert.equal(r.first.stage,'ledger-store-startup');
  assert.deepEqual(r.first.reason_codes,['kernel.ledger-store-startup-failed']);checkReport(r.first.residue[0],{stage,boundary,initialized:stage==='initial-close'});
  assert.ok(!JSON.stringify(r.first).includes('DO_NOT_RENDER_STARTUP_SECRET'));assert.equal(r.fresh_commit_count,1);assert.equal(r.lock_present,false);
});

test('actual JSON-stdin CLI confirms initialization cleanup without leaking native text',()=>{
  const r=probe('cli','integrity-check');assert.equal(r.first.stage,'ledger-store-startup');
  checkReport(r.first.residue[0],{stage:'integrity-check',boundary:'none'});assert.ok(!JSON.stringify(r.first).includes('DO_NOT_RENDER_STARTUP_SECRET'));
});

for(const stage of ['layout','open'])test(`factory ${stage} failure does not claim an opened or closed database`,()=>{
  const r=probe('factory',stage);assert.equal(r.first.thrown,true);const report=r.first.report;
  assert.ok(report);assert.equal(report.stage,stage);assert.equal(report.database_opened,false);assert.equal(report.database_closed,null);
  assert.equal(report.initialization_confirmed,false);assert.equal(report.close_error_code,null);assert.equal(r.calls_after_first.close,0);
  assert.equal(report.ledger_commit,'not-attempted');
});

for(const readOnly of [false,true])test(`normal ${readOnly?'read':'write'} factory and kernel preserve existing ledger`,()=>{
  const r=probe('factory','healthy','none','inspect',readOnly);assert.equal(r.first.healthy,true);assert.equal(r.fresh_commit_count,1);assert.equal(r.lock_present,false);
});

test('confirmed initialization cleanup keeps the exact original constructor exception',()=>{
  const r=probe('constructor','integrity-check');assert.equal(r.first.thrown,true);assert.equal(r.first.same_original,true);
  checkReport(r.first.report,{stage:'integrity-check',boundary:'none'});assert.equal(r.fresh_commit_count,1);
});

for(const [stage,reportStage,reason,readOnly] of [
  ['schema-incompatible','schema-version','EVOLUTION_SQLITE_LEDGER_SCHEMA_INCOMPATIBLE',false],
  ['schema-incompatible','schema-version','EVOLUTION_SQLITE_LEDGER_SCHEMA_INCOMPATIBLE',true],
  ['wal-unavailable','journal-mode','EVOLUTION_SQLITE_LEDGER_WAL_UNAVAILABLE',false],
  ['sync-unavailable','synchronous','EVOLUTION_SQLITE_LEDGER_SYNC_UNAVAILABLE',false],
  ['integrity-corrupt','integrity-check','EVOLUTION_SQLITE_LEDGER_CORRUPT',true],
])for(const boundary of ['none','before','after'])test(`factory ${stage} / read=${readOnly} / ${boundary} preserves classified incompatibility`,()=>{
  const r=probe('factory',stage,boundary,'inspect',readOnly);
  assert.equal(r.first.thrown,true);assert.equal(r.first.message,reason);assert.equal(r.first.report_frozen,true);
  const report=r.first.report;assert.equal(report.stage,reportStage);assert.equal(report.operation_reason,reason);
  assert.equal(report.read_only,readOnly);assert.equal(report.database_closed,boundary==='none');
  assert.equal(report.operation_error_code,null);assert.equal(report.close_error_code,boundary==='none'?null:'EIO');
  assert.equal(report.initialization_confirmed,false);assert.equal(report.ledger_commit,'not-attempted');
  assert.equal(r.fresh_commit_count,1);assert.ok(!JSON.stringify(report).includes('DO_NOT_RENDER_STARTUP_SECRET'));
  if(stage==='schema-incompatible')assert.equal(r.metadata_after_failure,'foreign-schema');
});

for(const boundary of ['none','before','after'])test(`actual JSON-stdin CLI schema incompatibility / ${boundary} preserves both outcomes`,()=>{
  const r=probe('cli','schema-incompatible',boundary);assert.equal(r.first.stage,'ledger-store-startup');
  const report=r.first.residue[0];assert.equal(report.operation_reason,'EVOLUTION_SQLITE_LEDGER_SCHEMA_INCOMPATIBLE');
  assert.equal(report.database_closed,boundary==='none');assert.equal(report.initialization_confirmed,false);
  assert.equal(report.close_error_code,boundary==='none'?null:'EIO');assert.equal(r.fresh_commit_count,1);assert.equal(r.lock_present,false);
  assert.equal(r.metadata_after_failure,'foreign-schema');
});

test('kernel factory failure with confirmed cleanup permits a later healthy inspection, not a startup hold',()=>{
  const r=probe('method','integrity-check');assert.equal(r.first.stage,'ledger-store-startup');
  checkReport(r.first.residue[0],{stage:'integrity-check',boundary:'none'});
  assert.equal(r.confirmed_cleanup_retry.ok,true);assert.equal(r.confirmed_cleanup_retry.value.commit_count,1);assert.equal(r.fresh_commit_count,1);
});
