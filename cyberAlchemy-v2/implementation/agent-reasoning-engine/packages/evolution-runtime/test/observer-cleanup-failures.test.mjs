import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {openSqliteEvolutionLedgerStore} from '../src/sqlite-ledger-store-v1.mjs';

function probe(mode, fault, kind = 'direct') {
  const root = mkdtempSync(join(tmpdir(), 'are-observer-cleanup-'));
  const source = String.raw`
    import fs from 'node:fs';import {DatabaseSync} from 'node:sqlite';import {join} from 'node:path';import {createHash} from 'node:crypto';
    const [entry,root,mode,fault,kind]=process.argv.slice(1);
    const {createDurableEvolutionKernel,loadCandidateCycleDefinitionRegistry,materializeEvolutionCommand,observeDurableEvolution}=await import(entry);
    const {openSqliteEvolutionLedgerStore}=await import(new URL('./src/sqlite-ledger-store-v1.mjs',entry));
    const ledger=join(root,'evolution-ledger.sqlite'),index=join(root,'index','evolution.sqlite');
    if(mode==='sqlite')openSqliteEvolutionLedgerStore({path:ledger}).close();
    const definition=loadCandidateCycleDefinitionRegistry().definitions.find(d=>d.definition_ref==='benchmark-research/v1');
    const kernel=createDurableEvolutionKernel({root,require_enabled:false});
    const command=materializeEvolutionCommand({idempotency_key:'observer:seed',expected_event_revision:0,
      actor:{actor_id:'agent:test',actor_kind:'agent'},worker_ref:null,cycle_ref:'cycle:observer',cycle_definition_ref:definition.definition_ref,
      cycle_definition_digest:definition.definition_digest,operation:'cycle.diagnose',target:{record_kind:'experiment',record_ref:'experiment:private'},payload:{objective_ref:'objective:test'}});
    if(!kernel.process(command,{event_drafts:[{event_type:'diagnosis-recorded',payload:{diagnosis_ref:'diagnosis:private',disposition:'active'}}]}).ok)throw Error('seed refused');
    if(fault==='corrupt-ledger-close-before'){
      const corrupt=new DatabaseSync(ledger);corrupt.prepare("UPDATE ledger_entries SET sha256=? WHERE entry_key LIKE 'objects/%'").run('0'.repeat(64));corrupt.close();
    }
    const snapshot=()=>{const files=[];function visit(path){for(const name of fs.readdirSync(path).sort()){const p=join(path,name),s=fs.statSync(p);
      if(s.isDirectory())visit(p);else files.push([p.slice(root.length),s.size,s.mtimeMs,createHash('sha256').update(fs.readFileSync(p)).digest('hex')]);}}visit(root);return JSON.stringify(files);};
    let writer;
    if(fault==='ledger-wal'){
      writer=new DatabaseSync(ledger);writer.exec('PRAGMA wal_autocheckpoint=0');
      writer.prepare("INSERT INTO ledger_meta(key,value) VALUES ('observer_test_marker','private')").run();
      if(fs.statSync(ledger+'-wal').size===0)throw Error('fixture WAL missing');
    }
    const before=snapshot(),nativePrepare=DatabaseSync.prototype.prepare,nativeClose=DatabaseSync.prototype.close;
    const held=new Set();let armed=true,prepareCalls=0,closeCalls=0;
    const failure=()=>Object.assign(Error('DO_NOT_RENDER_OBSERVER_SECRET private failure'),{code:'EIO'});
    DatabaseSync.prototype.prepare=function(sql,...args){prepareCalls++;
      const path=this.location();
      if(armed&&path===index&&fault.startsWith('index-query'))throw failure();
      if(armed&&path===ledger&&fault.startsWith('ledger-startup')&&sql==='PRAGMA integrity_check')throw failure();
      if(armed&&path===ledger&&fault==='ledger-query'&&sql.includes('FROM ledger_entries'))throw failure();
      if(armed&&!writer&&((path===ledger&&fault==='ledger-drift'&&sql.includes('FROM ledger_entries'))
        ||(path===index&&fault==='ledger-drift-during-index'))){
        writer=new DatabaseSync(ledger);writer.exec('PRAGMA wal_autocheckpoint=0');
        writer.prepare("INSERT INTO ledger_meta(key,value) VALUES ('observer_test_marker','private')").run();
      }
      return nativePrepare.call(this,sql,...args);
    };
    DatabaseSync.prototype.close=function(){closeCalls++;const path=this.location();
      const failIndex=path===index&&(fault.includes('index-')&&fault.includes('close')||fault==='both-close');
      const failLedger=path===ledger&&(fault.includes('ledger-')&&fault.includes('close')||fault==='both-close');
      if(armed&&(failIndex||failLedger)){
        if(fault.endsWith('-after'))nativeClose.call(this);else held.add(this);
        throw failure();
      }return nativeClose.call(this);
    };
    let first,second,result;
    try{
      if(kind==='cli'){
        const argv=process.argv,write=process.stdout.write;let stdout='';
        process.argv=[process.execPath,new URL('./bin/observe.mjs',entry).pathname,'--json','--root',root];
        process.stdout.write=chunk=>{stdout+=String(chunk);return true;};
        try{await import(new URL('./bin/observe.mjs',entry));first=JSON.parse(stdout);}
        finally{process.argv=argv;process.stdout.write=write;}
      }else first=observeDurableEvolution({root});
      const after=snapshot(),callsAfterFirst={prepare:prepareCalls,close:closeCalls};
      armed=false;second=observeDurableEvolution({root});
      const callsAfterSecond={prepare:prepareCalls,close:closeCalls};
      DatabaseSync.prototype.prepare=nativePrepare;DatabaseSync.prototype.close=nativeClose;
      for(const db of held){try{nativeClose.call(db);}catch{}}held.clear();writer?.close();writer=null;
      const fresh=createDurableEvolutionKernel({root,require_enabled:false}).inspect();
      result={mode,fault,kind,first,second,calls_after_first:callsAfterFirst,calls_after_second:callsAfterSecond,
        unchanged:before===after,commit_count:fresh.ok?fresh.value.commit_count:null,lock_present:fs.existsSync(kernel.paths.lock)};
    }finally{armed=false;DatabaseSync.prototype.prepare=nativePrepare;DatabaseSync.prototype.close=nativeClose;
      for(const db of held){try{nativeClose.call(db);}catch{}}writer?.close();}
    console.log(JSON.stringify(result));
  `;
  try {
    const output = spawnSync(process.execPath, ['--input-type=module', '-e', source,
      new URL('../index.mjs', import.meta.url).href, root, mode, fault, kind],
    {encoding: 'utf8', timeout: 15000, maxBuffer: 128 * 1024});
    assert.equal(output.status, 0, output.stderr);
    return JSON.parse(output.stdout);
  } finally { rmSync(root, {recursive: true, force: true}); }
}

function safe(r) {
  assert.equal(r.first.authority_effect, 'none');
  assert.equal(r.lock_present, false);
  assert.equal(r.commit_count, r.fault==='corrupt-ledger-close-before' ? null : 1);
  assert.ok(!JSON.stringify(r.first).includes('DO_NOT_RENDER_OBSERVER_SECRET'));
  assert.ok(!JSON.stringify(r.first).includes('experiment:private'));
  if (!['ledger-wal', 'ledger-drift', 'ledger-drift-during-index'].includes(r.fault)) assert.equal(r.unchanged, true, 'reader changed bytes, timestamps or sidecar names');
}

for (const mode of ['file', 'sqlite']) {
  test(`observer ${mode} normal read leaves the whole root unchanged`, () => {
    const r = probe(mode, 'none'); safe(r);
    assert.equal(r.first.evidence_status, 'verified');
    assert.equal(r.first.operational_index_status, 'healthy');
    assert.deepEqual(r.first.reason_codes, []);
  });
  for (const fault of ['index-query', 'index-close-before', 'index-close-after', 'index-query-close-before', 'index-query-close-after']) {
    test(`observer ${mode} ${fault} keeps verified authoritative evidence`, () => {
      const r = probe(mode, fault); safe(r);
      assert.equal(r.first.evidence_status, 'verified');
      assert.equal(r.first.commit_count, 1);
      assert.equal(r.first.cycle_count, 1);
      assert.equal(r.first.operational_index_status, 'unavailable');
      if (fault.includes('close')) {
        assert.deepEqual(r.first.reason_codes, ['evolution.index-close-unconfirmed']);
        assert.equal(r.second.evidence_status, 'unavailable');
        assert.deepEqual(r.second.reason_codes, ['evolution.observer-close-unconfirmed']);
        assert.deepEqual(r.calls_after_second, r.calls_after_first, 'held observer attempted SQLite I/O');
      } else {
        assert.deepEqual(r.first.reason_codes, []);
        assert.equal(r.second.evidence_status, 'verified');
        assert.equal(r.second.operational_index_status, 'healthy');
      }
    });
  }
}

for (const fault of ['ledger-query', 'ledger-startup', 'ledger-close-before', 'ledger-close-after',
  'ledger-startup-close-before', 'ledger-startup-close-after', 'both-close', 'corrupt-ledger-close-before', 'ledger-wal', 'ledger-drift', 'ledger-drift-during-index']) {
  test(`observer sqlite ${fault} is bounded and does not claim a current ledger`, () => {
    const r = probe('sqlite', fault); safe(r);
    assert.equal(r.first.evidence_status, 'unavailable');
    assert.equal(r.first.operational_index_status, 'not-observed');
    assert.equal(r.first.commit_count, 0);
    if (fault.includes('close')) {
      assert.ok(r.first.reason_codes.includes(fault.startsWith('ledger-startup')
        ? 'evolution.ledger-startup-close-unconfirmed' : 'evolution.ledger-close-unconfirmed'));
      if (fault === 'both-close') assert.ok(r.first.reason_codes.includes('evolution.index-close-unconfirmed'));
      if (fault === 'corrupt-ledger-close-before') assert.ok(r.first.reason_codes.includes('evolution.durable-evidence-invalid'));
      assert.deepEqual(r.second.reason_codes, ['evolution.observer-close-unconfirmed']);
      assert.deepEqual(r.calls_after_second, r.calls_after_first);
    } else if (!fault.startsWith('ledger-drift') && fault !== 'ledger-wal') {
      assert.equal(r.second.evidence_status, 'verified');
    }
  });
}

test('immutable store rejects invalid modes before creating a root and cannot write', () => {
  const root = mkdtempSync(join(tmpdir(), 'are-immutable-mode-'));
  const path = join(root, 'nested', 'ledger.sqlite');
  try {
    for (const options of [{immutable_read: true}, {read_only: true, immutable_read: null}, {read_only: true, immutable_read: 'true'}]) {
      assert.throws(() => openSqliteEvolutionLedgerStore({path, ...options}), /IMMUTABLE_READ_INVALID/);
      assert.equal(existsSync(join(root, 'nested')), false);
    }
    openSqliteEvolutionLedgerStore({path}).close();
    const reader = openSqliteEvolutionLedgerStore({path, read_only: true, immutable_read: true});
    try {
      assert.deepEqual(reader.list('ledgers/commits/'), []);
      assert.throws(() => reader.writeBatch([]), /READ_ONLY/);
      reader.confirmReadSnapshot();
    } finally { reader.close(); }
  } finally { rmSync(root, {recursive: true, force: true}); }
});

test('immutable store detects an actual later WAL before additional reads and still closes', () => {
  const root = mkdtempSync(join(tmpdir(), 'are-immutable-wal-'));
  const path = join(root, 'ledger.sqlite');
  let writer, reader;
  try {
    openSqliteEvolutionLedgerStore({path}).close();
    reader = openSqliteEvolutionLedgerStore({path, read_only: true, immutable_read: true});
    writer = new DatabaseSync(path);
    writer.exec('PRAGMA wal_autocheckpoint=0');
    writer.prepare("INSERT INTO ledger_meta(key,value) VALUES ('test_marker','private')").run();
    assert.throws(() => reader.list('ledgers/commits/'), /SNAPSHOT_UNAVAILABLE/);
    assert.throws(() => reader.confirmReadSnapshot(), /SNAPSHOT_UNAVAILABLE/);
    reader.close(); reader.close(); reader = null;
  } finally { reader?.close(); writer?.close(); rmSync(root, {recursive: true, force: true}); }
});

for (const fault of ['none', 'index-close-before', 'ledger-close-after', 'ledger-startup-close-before']) {
  test(`real observe CLI ${fault} returns one bounded JSON result`, () => {
    const r = probe('sqlite', fault, 'cli'); safe(r);
    assert.equal(r.first.schema_version, 'are.evolution-observation/v1');
    assert.equal(r.first.evidence_status, fault.startsWith('ledger-') ? 'unavailable' : 'verified');
  });
}
