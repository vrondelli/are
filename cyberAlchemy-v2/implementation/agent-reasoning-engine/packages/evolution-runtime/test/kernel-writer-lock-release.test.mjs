import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {loadCandidateCycleDefinitionRegistry, materializeEvolutionCommand} from '../index.mjs';

function probe(storage, scenario, operation) {
  const root = mkdtempSync(join(tmpdir(), 'are-evolution-lock-release-'));
  const script = String.raw`
    import fs from 'node:fs';import {join} from 'node:path';import {syncBuiltinESMExports} from 'node:module';
    const indexUrl=process.argv[1];
    const {createDurableEvolutionKernel,createEvolutionCoordinator,loadCandidateCycleDefinitionRegistry,materializeEvolutionCommand}=await import(indexUrl);
    const {openSqliteEvolutionLedgerStore}=await import(process.argv[2]);
    const root=process.argv[3],storage=process.argv[4],scenario=process.argv[5],operation=process.argv[6];
    if(storage==='sqlite')openSqliteEvolutionLedgerStore({path:join(root,'evolution-ledger.sqlite')}).close();
    const registry=loadCandidateCycleDefinitionRegistry(),definition=registry.definitions.find(x=>x.definition_ref==='benchmark-research/v1');
    const base={idempotency_key:'release:diagnose',expected_event_revision:0,actor:{actor_id:'agent:release',actor_kind:'agent'},
      worker_ref:null,cycle_ref:'cycle:release',cycle_definition_ref:definition.definition_ref,cycle_definition_digest:definition.definition_digest};
    const command=process.argv[7]?JSON.parse(process.argv[7]).command:materializeEvolutionCommand({...base,operation:'cycle.diagnose',target:{record_kind:'experiment',record_ref:'experiment:release'},payload:{objective_ref:'objective:release'}});
    const drafts=[{event_type:'diagnosis-recorded',payload:{diagnosis_ref:'diagnosis:release',disposition:'active'}}];
    let inject=true;
    const kernel=createDurableEvolutionKernel({root,require_enabled:['rejected','cli'].includes(operation),fault_injector(stage){
      if(inject&&((operation==='threw-before'&&stage==='after-objects')||(operation==='threw-after'&&stage==='after-commit'))){
        const error=Error('original-operation-fault');error.code='EFAULT_TEST';throw error;
      }
    }});
    const artifact={bytes:'supplied test evidence',media_type:'text/plain',semantic_binding:{cycle_ref:base.cycle_ref,
      cycle_definition_digest:definition.definition_digest,role:'evidence',provenance_refs:['source:test'],claim_ceiling:'test evidence only'}};
    let captured;
    const coordinator=createEvolutionCoordinator({kernel:{...kernel,processCoordination(command,options){captured={command,options};return kernel.processCoordination(command,options);}},
      registry,verify_plan:()=>true,validators:{'validator:evidence':()=>({ok:true})},cycle_validators:{'benchmark-research':()=>({ok:true})},now:()=> '2026-10-09T12:00:00.000Z'});
    const admission={...base,phase:'construction',prerequisite_receipt_refs:[],plan:{schema_version:'are.research-work-plan/v1',plan_digest:'a'.repeat(64),
      research_dag:{dag_digest:'b'.repeat(64)},tasks:[{task_id:'task:release',title:'Check supplied evidence',owner:'agent',lane:'product-construction',stage:'P3',
        question_ref:'question:release',depends_on:[],completion_criteria:['criterion:release'],validator_ref:'validator:evidence'}],topological_order:['task:release'],authority_effect:'none'},
      envelope:{schema_version:'are.evolution-effect-envelope/v1',envelope_ref:'envelope:release',cycle_ref:base.cycle_ref,cycle_definition_digest:definition.definition_digest,
        authorization_ref:'decision:test',allowed_effect_classes:['repository-read'],resource_limits:{maximum_attempts:1,maximum_concurrency:1,maximum_tokens:0,maximum_cost:0,maximum_elapsed_seconds:30},
        expires_at:'2030-01-01T00:00:00.000Z',enabled:true,authority_effect:'none'}};
    const run=()=>operation==='artifact'?kernel.putArtifact(artifact):operation==='recover'?kernel.recover():operation==='coordination'?coordinator.admitPhase(admission):kernel.process(command,{event_drafts:operation==='invalid'?[]:drafts});
    const original={open:fs.openSync,close:fs.closeSync,unlink:fs.unlinkSync,sync:fs.fsyncSync};
    const locks=new Set(),directories=new Set();let armed=true,removed=false,opened=0,closed=0;
    const fault=code=>Object.assign(Error(code),{code});
    fs.openSync=(path,...args)=>{const fd=original.open(path,...args);if(path===kernel.paths.lock){locks.add(fd);opened++;}if(path===root&&args[0]==='r')directories.add(fd);return fd;};
    fs.closeSync=fd=>{if(armed&&scenario==='close'&&locks.has(fd))throw fault('EIO');original.close(fd);if(locks.delete(fd))closed++;directories.delete(fd);};
    fs.unlinkSync=path=>{if(armed&&scenario==='unlink'&&path===kernel.paths.lock)throw fault('EACCES');original.unlink(path);if(path===kernel.paths.lock)removed=true;};
    fs.fsyncSync=fd=>{if(armed&&scenario==='directory-sync'&&removed&&directories.has(fd))throw fault('EIO');return original.sync(fd);};
    syncBuiltinESMExports();let output;
    try{
      let first;
      if(operation==='cli'){
        const argv=process.argv,write=process.stdout.write;let stdout='';
        process.argv=[process.execPath,new URL('./bin/kernel.mjs',indexUrl).pathname,'--root',root];
        process.stdout.write=chunk=>{stdout+=String(chunk);return true;};
        try{await import(new URL('./bin/kernel.mjs',indexUrl).href);first=JSON.parse(stdout);}
        finally{process.argv=argv;process.stdout.write=write;}
      }else{try{first=run();}catch(error){first={thrown:true,code:error.code??null,message:error.message};}}
      const after={lock_present:fs.existsSync(kernel.paths.lock),open_descriptors:locks.size,opened,closed,commits:kernel.inspect().value.commit_count};
      armed=false;inject=false;
      // Recover has already inspected a live retained owner, never silently removed it.
      const retry=operation==='coordination'&&captured?kernel.processCoordination(captured.command,captured.options):run();
      const observed=kernel.inspect(),diagnosed=kernel.diagnose();
      output={storage,scenario,operation,first,after,retry,after_retry:observed.value.commit_count,diagnosis:diagnosed.value.disposition,
        phase_count:observed.value.coordination?.phases?.length??0};
    }finally{
      fs.openSync=original.open;fs.closeSync=original.close;fs.unlinkSync=original.unlink;fs.fsyncSync=original.sync;syncBuiltinESMExports();
      for(const fd of new Set([...locks,...directories])){try{original.close(fd);}catch{}}
    }
    console.log(JSON.stringify(output));
  `;
  try {
    const definition = loadCandidateCycleDefinitionRegistry().definitions.find(x => x.definition_ref === 'benchmark-research/v1');
    const cliRequest = operation === 'cli' ? JSON.stringify({schema_version: 'are.evolution-kernel-request/v1', operation: 'process',
      command: materializeEvolutionCommand({idempotency_key: 'release:cli', expected_event_revision: 0,
        actor: {actor_id: 'agent:release', actor_kind: 'agent'}, worker_ref: null, cycle_ref: 'cycle:release',
        cycle_definition_ref: definition.definition_ref, cycle_definition_digest: definition.definition_digest,
        operation: 'cycle.diagnose', target: {record_kind: 'experiment', record_ref: 'experiment:release'}, payload: {objective_ref: 'objective:release'}}),
      event_drafts: []}) : '';
    const output = spawnSync(process.execPath, ['--input-type=module', '-e', script,
      new URL('../index.mjs', import.meta.url).href, new URL('../src/sqlite-ledger-store-v1.mjs', import.meta.url).href,
      root, storage, scenario, operation, cliRequest], {encoding: 'utf8', input: cliRequest,
      timeout: 15000, maxBuffer: 64 * 1024});
    assert.equal(output.status, operation === 'cli' ? 2 : 0, output.stderr);
    return JSON.parse(output.stdout);
  } finally { rmSync(root, {recursive: true, force: true}); }
}

for (const storage of ['file', 'sqlite']) {
  for (const scenario of storage === 'file' ? ['close', 'unlink', 'directory-sync'] : ['close', 'unlink']) {
    test(`${storage} JSON stdin CLI reports ${scenario} release failure with the committed rejection retained`, () => {
      const r = probe(storage, scenario, 'cli');
      assert.equal(r.first.ok, false);
      assert.equal(r.first.stage, 'writer-lock-release');
      assert.deepEqual(r.first.reason_codes, ['kernel.writer-lock-release-failed']);
      assert.equal(r.first.residue[0].operation_disposition, 'rejected');
      assert.ok(r.first.residue[0].commit_ref);
      assert.equal(r.after.commits, 1);
      if (scenario === 'directory-sync') assert.equal(r.retry.disposition, 'replayed');
      else assert.deepEqual(r.retry.reason_codes, ['kernel.writer-lock-held']);
      assert.equal(r.after_retry, 1);
    });
    for (const operation of ['accepted', 'rejected', 'invalid', 'threw-before', 'threw-after', 'artifact', 'recover', 'coordination']) {
      test(`${storage} ${operation}: ${scenario} release failure is explicit and retry never duplicates committed work`, () => {
        const r = probe(storage, scenario, operation);
        assert.equal(r.first.ok, false, JSON.stringify(r.first));
        assert.equal(r.first.stage, 'writer-lock-release');
        assert.deepEqual(r.first.reason_codes, ['kernel.writer-lock-release-failed']);
        const residue = r.first.residue[0];
        assert.equal(residue.descriptor_closed, scenario !== 'close');
        assert.equal(residue.lock_removed, scenario === 'directory-sync');
        assert.equal(residue.operation_status, operation.startsWith('threw-') ? 'threw' : 'returned');
        assert.equal(residue.operation_error_code, operation.startsWith('threw-') ? 'EFAULT_TEST' : null);
        assert.equal(residue.operation_ok, operation.startsWith('threw-') ? null : operation !== 'invalid');
        if (['accepted', 'rejected', 'coordination'].includes(operation)) assert.ok(residue.commit_ref);
        assert.equal(r.after.commits, ['accepted', 'rejected', 'threw-after', 'coordination'].includes(operation) ? 1 : 0);
        assert.equal(r.after.lock_present, scenario !== 'directory-sync');
        assert.equal(r.after.open_descriptors, scenario === 'close' ? 1 : 0);
        if (scenario !== 'close') assert.equal(r.after.opened, r.after.closed);
        if (scenario !== 'directory-sync') {
          assert.equal(r.retry.ok, false);
          assert.deepEqual(r.retry.reason_codes, [operation === 'recover' ? 'kernel.writer-lock-owner-live' : 'kernel.writer-lock-held']);
          assert.equal(r.after_retry, r.after.commits);
        } else {
          assert.equal(r.retry.ok, operation !== 'invalid');
          if (operation === 'invalid') assert.deepEqual(r.retry.reason_codes, ['kernel.accepted-command-events-required']);
          if (['accepted', 'rejected', 'threw-after', 'coordination'].includes(operation)) assert.equal(r.retry.disposition, 'replayed');
          assert.equal(r.after_retry, ['artifact', 'recover', 'invalid'].includes(operation) ? 0 : 1);
        }
        if (operation === 'coordination') assert.equal(r.phase_count, 1);
      });
    }
  }
  test(`${storage}: a successful release preserves the original operation exception`, () => {
    const r = probe(storage, 'none', 'threw-after');
    assert.equal(r.first.thrown, true);
    assert.equal(r.first.code, 'EFAULT_TEST');
    assert.equal(r.first.message, 'original-operation-fault');
    assert.equal(r.after.lock_present, false);
    assert.equal(r.after.commits, 1);
    assert.equal(r.retry.disposition, 'replayed');
    assert.equal(r.after_retry, 1);
  });
}
