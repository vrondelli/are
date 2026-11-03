import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

function probe(mode, operation, fault, kind = 'direct') {
  const root = mkdtempSync(join(tmpdir(), 'are-diagnosis-index-'));
  const source = String.raw`
    import fs from 'node:fs';import {DatabaseSync} from 'node:sqlite';import {join} from 'node:path';import {syncBuiltinESMExports} from 'node:module';
    const [entry,root,mode,operation,fault,kind]=process.argv.slice(1);
    const {createDurableEvolutionKernel,loadCandidateCycleDefinitionRegistry,materializeEvolutionCommand}=await import(entry);
    const {openSqliteEvolutionLedgerStore}=await import(new URL('./src/sqlite-ledger-store-v1.mjs',entry));
    const ledger=join(root,'evolution-ledger.sqlite'),index=join(root,'index','evolution.sqlite');
    if(mode==='sqlite')openSqliteEvolutionLedgerStore({path:ledger}).close();
    const definition=loadCandidateCycleDefinitionRegistry().definitions.find(d=>d.definition_ref==='benchmark-research/v1');
    const command=materializeEvolutionCommand({idempotency_key:'diagnosis:seed',expected_event_revision:0,actor:{actor_id:'agent:test',actor_kind:'agent'},
      worker_ref:null,cycle_ref:'cycle:diagnosis',cycle_definition_ref:definition.definition_ref,cycle_definition_digest:definition.definition_digest,
      operation:'cycle.diagnose',target:{record_kind:'experiment',record_ref:'experiment:test'},payload:{objective_ref:'objective:test'}});
    const kernel=createDurableEvolutionKernel({root,require_enabled:false});
    if(!kernel.process(command,{event_drafts:[{event_type:'diagnosis-recorded',payload:{diagnosis_ref:'diagnosis:test',disposition:'active'}}]}).ok)throw Error('seed refused');
    const initial=kernel.inspect().value;
    let walWriter=null,walBefore=null;
    if(fault==='live-wal'){
      walWriter=new DatabaseSync(index);walWriter.exec('PRAGMA wal_autocheckpoint=0;');
      walWriter.prepare("UPDATE metadata SET value=? WHERE key='projection_digest'").run('b'.repeat(64));
      walBefore=fs.readFileSync(index+'-wal');if(walBefore.length===0)throw Error('WAL fixture did not write');
    }
    const nativePrepare=DatabaseSync.prototype.prepare,nativeExec=DatabaseSync.prototype.exec,nativeClose=DatabaseSync.prototype.close;
    const nativeOpen=fs.openSync,nativeFsClose=fs.closeSync,readers=new WeakSet(),held=new Set(),descriptors=new Set();
    let armed=true,readReached=false,prepareCalls=0,execCalls=0,closeCalls=0,fsCloseCalls=0;
    const injected=()=>Object.assign(Error('DO_NOT_RENDER_DIAGNOSIS_SECRET private failure'),{code:'EIO'});
    DatabaseSync.prototype.prepare=function(sql,...args){prepareCalls++;
      if(this.location()===index&&sql==="SELECT value FROM metadata WHERE key='projection_digest'"){
        readers.add(this);readReached=true;if(armed&&fault.startsWith('query'))throw injected();
      }return nativePrepare.call(this,sql,...args);};
    DatabaseSync.prototype.exec=function(...args){execCalls++;return nativeExec.call(this,...args);};
    DatabaseSync.prototype.close=function(){closeCalls++;const path=this.location();
      const readerFailure=readers.has(this)&&fault!=='none'&&fault!=='query'&&fault!=='live-wal';
      const ledgerFailure=path===ledger&&readReached&&fault==='ledger-close';
      if(armed&&(readerFailure||ledgerFailure)){
        if(fault.endsWith('after'))nativeClose.call(this);else held.add(this);throw injected();
      }return nativeClose.call(this);};
    fs.openSync=(path,...args)=>{const fd=nativeOpen(path,...args);if(path===kernel.paths.lock)descriptors.add(fd);return fd;};
    fs.closeSync=fd=>{fsCloseCalls++;if(armed&&readReached&&fault==='writer-close'&&descriptors.has(fd))throw injected();const result=nativeFsClose(fd);descriptors.delete(fd);return result;};syncBuiltinESMExports();
    const counts=()=>({prepare:prepareCalls,exec:execCalls,close:closeCalls,fs_close:fsCloseCalls});
    let first,output,exit=0;
    try{
      if(kind==='cli'){
        const argv=process.argv,write=process.stdout.write;let stdout='';
        process.argv=[process.execPath,new URL('./bin/kernel.mjs',entry).pathname,'--root',root];
        process.stdout.write=chunk=>{stdout+=String(chunk);return true;};
        try{await import(new URL('./bin/kernel.mjs',entry));first=JSON.parse(stdout);exit=process.exitCode??0;}
        finally{process.argv=argv;process.stdout.write=write;process.exitCode=0;}
      }else{try{first=operation==='diagnose'?kernel.diagnose():kernel.recover();}catch(error){first={thrown:true,code:error.code??null};}}
      armed=false;const afterFirst=counts();
      const attempt=fn=>{try{return fn();}catch(error){return {thrown:true,code:error.code??null};}};
      const later=kind==='cli'?{}:first.ok!==false?{diagnose:attempt(()=>kernel.diagnose())}:{inspect:kernel.inspect(),diagnose:kernel.diagnose(),recover:kernel.recover(),
        process:kernel.process(command,{event_drafts:[]}),coordination:kernel.processCoordination(command,{event_drafts:[]}),
        read_object:kernel.readObject({sha256:'a'.repeat(64),byte_length:1}),read_artifact:kernel.readArtifact({artifact_ref:'sha256:'+'a'.repeat(64)}),
        put_artifact:kernel.putArtifact({bytes:'not admitted'})};
      const afterLater=counts();
      const walUnchanged=walBefore===null?null:walBefore.equals(fs.readFileSync(index+'-wal'));
      DatabaseSync.prototype.prepare=nativePrepare;DatabaseSync.prototype.exec=nativeExec;DatabaseSync.prototype.close=nativeClose;
      fs.openSync=nativeOpen;fs.closeSync=nativeFsClose;syncBuiltinESMExports();
      for(const database of held){try{nativeClose.call(database);}catch{}}held.clear();
      for(const fd of descriptors){try{nativeFsClose(fd);}catch{}}descriptors.clear();
      walWriter?.close();walWriter=null;
      const fresh=createDurableEvolutionKernel({root,require_enabled:false}),observed=fresh.inspect();
      output={mode,operation,fault,kind,first,later,after_first:afterFirst,after_later:afterLater,exit,
        before_digest:initial.projection_digest,after_digest:observed.value.projection_digest,commit_count:observed.value.commit_count,
        lock_present:fs.existsSync(kernel.paths.lock),fresh_diagnosis:fresh.diagnose(),wal_unchanged:walUnchanged};
    }finally{armed=false;DatabaseSync.prototype.prepare=nativePrepare;DatabaseSync.prototype.exec=nativeExec;DatabaseSync.prototype.close=nativeClose;
      fs.openSync=nativeOpen;fs.closeSync=nativeFsClose;syncBuiltinESMExports();for(const database of held){try{nativeClose.call(database);}catch{}}
      for(const fd of descriptors){try{nativeFsClose(fd);}catch{}}walWriter?.close();}
    console.log(JSON.stringify(output));
  `;
  try {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', source,
      new URL('../index.mjs', import.meta.url).href, root, mode, operation, fault, kind],
    {encoding: 'utf8', input: JSON.stringify({schema_version: 'are.evolution-kernel-request/v1', operation}),
      timeout: 15000, maxBuffer: 256 * 1024});
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  } finally { rmSync(root, {recursive: true, force: true}); }
}

function indexDetail(r) {
  if (r.fault === 'ledger-close') return r.first.residue[0].operational_index;
  if (r.fault === 'writer-close') return r.first.residue[0].operational_index;
  return r.first.residue[0];
}

function checkFailure(r) {
  assert.equal(r.first.ok, false, JSON.stringify(r.first));
  assert.equal(r.first.stage, r.fault === 'ledger-close' ? 'ledger-store-close'
    : r.fault === 'writer-close' ? 'writer-lock-release' : 'operational-index');
  const detail = indexDetail(r);
  assert.equal(detail.ledger_commit, 'not-written');
  assert.equal(detail.commit_ref, null); assert.equal(detail.receipt_ref, null);
  assert.equal(detail.command_disposition, null);
  assert.equal(detail.diagnosis.durable_commit_count, 1);
  assert.equal(detail.diagnosis.authoritative_projection_digest, r.before_digest);
  assert.equal(detail.index.operation, 'read');
  assert.equal(detail.index.database_opened, true);
  assert.equal(detail.index.database_closed, false);
  assert.equal(detail.index.operation_status, r.fault.startsWith('query') ? 'threw' : 'returned');
  assert.equal(detail.index.operation_error_code, r.fault.startsWith('query') ? 'EIO' : null);
  assert.equal(detail.index.close_error_code, 'EIO');
  assert.equal(detail.index.index_commit, 'not-attempted');
  assert.equal(detail.index_rebuild_confirmed, r.operation === 'recover');
  assert.equal(r.commit_count, 1); assert.equal(r.after_digest, r.before_digest);
  assert.ok(!JSON.stringify(r.first).includes('DO_NOT_RENDER_DIAGNOSIS_SECRET'));
  assert.ok(!Object.hasOwn(r.first, 'value'));
  for (const value of Object.values(r.later)) {
    assert.equal(value.ok, false);
    assert.equal(value.stage, r.fault === 'ledger-close' ? 'ledger-store-close-hold' : 'operational-index-close-hold');
  }
  if (r.kind !== 'cli') assert.deepEqual(r.after_later, r.after_first, 'held kernel performed additional I/O');
  assert.equal(r.lock_present, r.fault === 'writer-close');
  assert.equal(r.fresh_diagnosis.ok, true);
}

for (const mode of ['file', 'sqlite']) for (const operation of ['diagnose', 'recover']) {
  for (const fault of ['close-before', 'close-after', 'query-close-before', 'query-close-after'])
    test(`${mode} ${operation} ${fault} retains known diagnosis and holds this kernel`, () => checkFailure(probe(mode, operation, fault)));
  test(`${mode} ${operation} normal cleanup preserves successful diagnosis/recovery`, () => {
    const r = probe(mode, operation, 'none'); assert.equal(r.first.ok, true);
    assert.equal(r.commit_count, 1); assert.equal(r.before_digest, r.after_digest);
  });
}

for (const mode of ['file', 'sqlite']) {
  test(`${mode} diagnosis continues to read the live WAL without rewriting it`, () => {
    const r = probe(mode, 'diagnose', 'live-wal');
    assert.equal(r.first.ok, true); assert.equal(r.first.value.disposition, 'rebuild-required');
    assert.equal(r.first.value.operational_index_digest, 'b'.repeat(64));
    assert.equal(r.wal_unchanged, true); assert.equal(r.commit_count, 1);
    assert.equal(r.before_digest, r.after_digest);
  });
  test(`${mode} query failure with confirmed close preserves rebuild-required and permits a fresh read`, () => {
    const r = probe(mode, 'diagnose', 'query');
    assert.equal(r.first.ok, true); assert.equal(r.first.value.disposition, 'rebuild-required');
    assert.equal(r.later.diagnose.ok, true); assert.equal(r.later.diagnose.value.disposition, 'healthy');
    assert.equal(r.commit_count, 1); assert.equal(r.before_digest, r.after_digest);
  });
  test(`${mode} recovery compound writer/index close preserves both boundaries`, () => checkFailure(probe(mode, 'recover', 'writer-close')));
  for (const operation of ['diagnose', 'recover']) test(`real CLI ${mode} ${operation} exposes bounded close failure`, () => {
    const r = probe(mode, operation, 'close-before', 'cli'); checkFailure(r); assert.equal(r.exit, 2);
  });
}

for (const operation of ['diagnose', 'recover'])
  test(`SQLite ${operation} compound ledger/index close preserves hold precedence`, () => checkFailure(probe('sqlite', operation, 'ledger-close')));
