import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {installPreparedInterruptionDiagnostic} from '../scripts/prepared-interruption-diagnostic.mjs';
const url=new URL('../scripts/prepared-interruption-diagnostic.mjs',import.meta.url).href;
test('interruption diagnostic requires an explicit fixture reader and can be uninstalled',()=>{
  assert.throws(()=>installPreparedInterruptionDiagnostic(),/reader-required/);
  const before=process.listenerCount('SIGTERM'),uninstall=installPreparedInterruptionDiagnostic(()=>null);
  assert.equal(process.listenerCount('SIGTERM'),before+1);uninstall();assert.equal(process.listenerCount('SIGTERM'),before);
});
for(const signal of ['SIGTERM','SIGINT'])test(`real disposable child retains default ${signal} termination,never acceptance`,
  {skip:process.platform!=='linux'},()=>{
    const code=`import {installPreparedInterruptionDiagnostic} from ${JSON.stringify(url)};
      installPreparedInterruptionDiagnostic(()=>({stage:'offline-signal-fixture',provider_requests:0}));
      process.kill(process.pid,${JSON.stringify(signal)});setTimeout(()=>process.exit(9),1000);`;
    const child=spawnSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8',timeout:5000});
    assert.equal(child.status,null);assert.equal(child.signal,signal);assert.equal(child.stdout,'');
    const record=JSON.parse(child.stderr);assert.equal(record.signal,signal);assert.equal(record.completion_verified,false);
    assert.equal(record.cleanup_verified,false);assert.equal(record.signal_origin_verified,false);
    assert.equal(record.observed.stage,'offline-signal-fixture');assert.equal(record.authority_effect,'none');
  });
test('failed/oversized observation never leaks private errors or changes signal exit',{skip:process.platform!=='linux'},()=>{
  for(const read of ['()=>{throw Error("PRIVATE error")}',`()=>({text:'x'.repeat(9000)})`]){
    const child=spawnSync(process.execPath,['--input-type=module','-e',`import {installPreparedInterruptionDiagnostic} from ${JSON.stringify(url)};
      installPreparedInterruptionDiagnostic(${read});process.kill(process.pid,'SIGTERM');setTimeout(()=>process.exit(9),1000);`],
      {encoding:'utf8',timeout:5000});
    assert.equal(child.signal,'SIGTERM');assert.equal(JSON.parse(child.stderr).observed,null);
    assert.ok(!child.stderr.includes('PRIVATE'));assert.ok(Buffer.byteLength(child.stderr)<8192);
  }
});
// Open Questions: this child-signal fixture proves diagnostics/default exit,
// not the sender or native managed-process closure.
