import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

// Actual production kernel, actual scratch files; all native-call instrumentation
// is confined to one disposable child and its exact writer-lock descriptors.
function probe(storage, scenario) {
  const root = mkdtempSync(join(tmpdir(), 'are-evolution-lock-integrity-'));
  const script = String.raw`
    import fs from 'node:fs';
    import {join} from 'node:path';
    import {syncBuiltinESMExports} from 'node:module';
    const {createDurableEvolutionKernel,loadCandidateCycleDefinitionRegistry,materializeEvolutionCommand} = await import(process.argv[1]);
    const {openSqliteEvolutionLedgerStore} = await import(process.argv[2]);
    const root=process.argv[3],storage=process.argv[4],scenario=process.argv[5];
    if(storage==='sqlite')openSqliteEvolutionLedgerStore({path:join(root,'evolution-ledger.sqlite')}).close();
    const registry=loadCandidateCycleDefinitionRegistry(),definition=registry.definitions.find(x=>x.definition_ref==='benchmark-research/v1');
    const command=materializeEvolutionCommand({idempotency_key:'lock-integrity:diagnose',expected_event_revision:0,
      actor:{actor_id:'agent:lock-integrity',actor_kind:'agent'},worker_ref:null,cycle_ref:'cycle:lock-integrity',
      cycle_definition_ref:definition.definition_ref,cycle_definition_digest:definition.definition_digest,
      operation:'cycle.diagnose',target:{record_kind:'experiment',record_ref:'experiment:lock-integrity'},payload:{objective_ref:'objective:lock-integrity'}});
    const events=[{event_type:'diagnosis-recorded',payload:{diagnosis_ref:'diagnosis:lock-integrity',disposition:'active'}}];
    let operations=0,recordComplete=false;
    const kernel=createDurableEvolutionKernel({root,require_enabled:false,fault_injector(stage){
      operations++;if(stage==='after-objects'){
        const record=JSON.parse(fs.readFileSync(kernel.paths.lock,'utf8'));
        if(record.owner_id!=='kernel:'+process.pid||record.process_id!==process.pid||record.authority_effect!=='none')throw Error('invalid owning lock');
        recordComplete=true;
      }
    }});
    const original={open:fs.openSync,close:fs.closeSync,write:fs.writeSync,sync:fs.fsyncSync,unlink:fs.unlinkSync};
    const descriptors=new Set(),directoryDescriptors=new Set();let opened=0,closed=0,writes=0,armed=true;
    const fault=code=>{const error=Error(code);error.code=code;return error;};
    fs.openSync=(path,...args)=>{const fd=original.open(path,...args);
      if(path===kernel.paths.lock){descriptors.add(fd);opened++;}
      if(path===root&&args[0]==='r')directoryDescriptors.add(fd);return fd;};
    fs.closeSync=fd=>{
      if(armed&&scenario==='close'&&descriptors.has(fd))throw fault('EIO');
      original.close(fd);if(descriptors.delete(fd))closed++;directoryDescriptors.delete(fd);
    };
    fs.writeSync=(fd,bytes,...args)=>{
      if(!armed||!descriptors.has(fd))return original.write(fd,bytes,...args);
      writes++;const data=Buffer.isBuffer(bytes)?bytes:Buffer.from(bytes),offset=Buffer.isBuffer(bytes)?args[0]:0,
        length=Buffer.isBuffer(bytes)?args[1]:data.length;
      if(scenario==='zero')return 0;
      if(scenario==='negative')return -1;
      if(scenario==='overflow')return length+1;
      if(scenario==='fractional')return 0.5;
      if(scenario==='initial-ENOSPC'||scenario==='close'||scenario==='unlink'||(scenario==='partial-ENOSPC'&&writes>1))throw fault('ENOSPC');
      return original.write(fd,data,offset,['short','partial-ENOSPC'].includes(scenario)?Math.min(7,length):length,null);
    };
    fs.fsyncSync=fd=>{
      if(armed&&((scenario==='fsync'&&descriptors.has(fd))||(scenario==='directory-fsync'&&directoryDescriptors.has(fd))))throw fault('EIO');
      return original.sync(fd);
    };
    fs.unlinkSync=path=>{if(armed&&scenario==='unlink'&&path===kernel.paths.lock)throw fault('EACCES');return original.unlink(path);};
    syncBuiltinESMExports();
    let output;
    try {
      let first;try{first=kernel.process(command,{event_drafts:events});}catch(error){first={thrown:true,code:error.code??null,message:error.message};}
      const after={lock_present:fs.existsSync(kernel.paths.lock),open_descriptors:descriptors.size,opened,closed,
        writes,operations,record_complete:recordComplete,commits:kernel.inspect().value.commit_count};
      armed=false;
      const retry=kernel.process(command,{event_drafts:events});
      output={storage,scenario,first,after,retry,after_retry:kernel.inspect().value.commit_count};
    }finally{
      fs.openSync=original.open;fs.closeSync=original.close;fs.writeSync=original.write;fs.fsyncSync=original.sync;fs.unlinkSync=original.unlink;
      syncBuiltinESMExports();
      // Test-owned cleanup only, including a deliberately unproved-close fixture.
      for(const fd of new Set([...descriptors,...directoryDescriptors])){try{original.close(fd);}catch{}}
    }
    console.log(JSON.stringify(output));
  `;
  try {
    const out = spawnSync(process.execPath, ['--input-type=module', '-e', script,
      new URL('../index.mjs', import.meta.url).href,
      new URL('../src/sqlite-ledger-store-v1.mjs', import.meta.url).href, root, storage, scenario],
    {encoding: 'utf8', timeout: 15_000, maxBuffer: 64 * 1024});
    assert.equal(out.status, 0, out.stderr);
    return JSON.parse(out.stdout);
  } finally { rmSync(root, {recursive: true, force: true}); }
}

for (const storage of ['file', 'sqlite']) {
  test(`${storage} kernel acquisition completes short native writes before any ledger operation`, () => {
    const result = probe(storage, 'short');
    assert.equal(result.first.disposition, 'accepted');
    assert.equal(result.after.record_complete, true);
    assert.ok(result.after.writes > 1);
    assert.equal(result.after.lock_present, false);
    assert.equal(result.after.open_descriptors, 0);
    assert.equal(result.after.opened, result.after.closed);
    assert.equal(result.after.commits, 1);
    assert.equal(result.retry.disposition, 'replayed');
    assert.equal(result.after_retry, 1);
  });
  for (const scenario of ['zero', 'negative', 'overflow', 'fractional', 'initial-ENOSPC', 'partial-ENOSPC', 'fsync']) {
    test(`${storage} kernel refuses ${scenario}, closes/removes its lock and permits a fresh safe retry`, () => {
      const result = probe(storage, scenario);
      assert.equal(result.first.ok, false);
      assert.deepEqual(result.first.reason_codes, ['kernel.writer-lock-write-failed']);
      assert.equal(result.after.operations, 0);
      assert.equal(result.after.commits, 0);
      assert.equal(result.after.lock_present, false);
      assert.equal(result.after.open_descriptors, 0);
      assert.equal(result.after.opened, result.after.closed);
      assert.equal(result.retry.disposition, 'accepted');
      assert.equal(result.after_retry, 1);
    });
  }
  for (const scenario of ['close', 'unlink']) {
    test(`${storage} kernel retains a visible hold when failed-lock cleanup cannot be confirmed (${scenario})`, () => {
      const result = probe(storage, scenario);
      assert.equal(result.first.ok, false);
      assert.deepEqual(result.first.reason_codes, ['kernel.writer-lock-cleanup-incomplete', 'kernel.writer-lock-write-failed']);
      assert.equal(result.after.operations, 0);
      assert.equal(result.after.commits, 0);
      assert.equal(result.after.lock_present, true);
      assert.equal(result.after.open_descriptors, scenario === 'close' ? 1 : 0);
      assert.equal(result.retry.ok, false);
      assert.deepEqual(result.retry.reason_codes, ['kernel.writer-lock-held']);
      assert.equal(result.after_retry, 0);
    });
  }
}
test('file kernel reports directory-sync uncertainty without admitting a ledger operation', () => {
  const result = probe('file', 'directory-fsync');
  assert.equal(result.first.ok, false);
  assert.deepEqual(result.first.reason_codes, ['kernel.writer-lock-cleanup-incomplete', 'kernel.writer-lock-write-failed']);
  assert.equal(result.after.operations, 0);
  assert.equal(result.after.commits, 0);
  assert.equal(result.after.lock_present, false);
  assert.equal(result.after.open_descriptors, 0);
  assert.equal(result.retry.disposition, 'accepted');
});
