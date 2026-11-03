import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync,readlinkSync} from 'node:fs';
import {parseProcessStat} from '../../../src/linux-resource-observation.mjs';
import {parsePreparedMemoryStatus,qualifyPreparedMemoryRead,readPreparedProcessMemory,
  preparedMemoryCheckpointsSelection,materializePreparedMemoryCheckpoints,PREPARED_MEMORY_READ_LIMIT} from '../scripts/prepared-memory-checkpoints.mjs';

const bytes=(pid=10,rss=40,hwm=80)=>Buffer.from(`Name:\tprivate process name\nPid:\t${pid}\nVmRSS:\t${rss} kB\nVmHWM:\t${hwm} kB\n`);
const root={pid:10,start_ticks:'100',exe:'/fixture/node'};
const read=()=>({root,before:{pid:10,start_ticks:'100',ppid:1},after:{pid:10,start_ticks:'100',ppid:1},
  exe_before:root.exe,exe_after:root.exe,status_bytes:bytes()});
const clone=value=>JSON.parse(JSON.stringify(value));

test('memory checkpoint selection is exact,Linux-only and default-off',()=>{
  const args=['--prepared-memory-checkpoints','--origin-associations','--history-recovery'];
  assert.equal(preparedMemoryCheckpointsSelection([],'linux'),false);assert.equal(preparedMemoryCheckpointsSelection(args,'linux'),true);
  for(const bad of [args.slice(0,2),[...args,'--restart-recovery'],[...args,args[0]],['--prepared-component-resources',...args]])
    assert.throws(()=>preparedMemoryCheckpointsSelection(bad,'linux'),/exact-selection/);
  for(const platform of ['win32','darwin'])assert.throws(()=>preparedMemoryCheckpointsSelection(args,platform),/linux-only/);
});
test('status parser emits only fixed numeric PID/resident fields and preserves non-atomic counter diagnostics',()=>{
  const parsed=parsePreparedMemoryStatus(bytes());assert.equal(parsed.kernel_reported_rss_bytes,40960);
  assert.equal(parsed.kernel_reported_hwm_bytes,81920);assert.equal(JSON.stringify(parsed).includes('private process'),false);
  assert.equal(parsePreparedMemoryStatus(bytes(10,80,40)).diagnostics[0],'memory-checkpoint.nonatomic-hwm-below-rss');
});
for(const [name,value]of [
  ['missing field',Buffer.from('Pid: 10\nVmRSS: 1 kB\n')],['duplicate field',Buffer.concat([bytes(),Buffer.from('VmRSS: 1 kB\n')])],
  ['wrong unit',Buffer.from('Pid: 10\nVmRSS: 1 MB\nVmHWM: 1 kB\n')],['negative',bytes(10,-1)],['fraction',bytes(10,0.5)],
  ['overflow',bytes(10,'999999999999999999')],['zero PID',bytes(0)],['oversize',Buffer.alloc(PREPARED_MEMORY_READ_LIMIT+1)],
  ['empty',Buffer.alloc(0)],['NUL',Buffer.concat([bytes(),Buffer.from('\0')])],
])test('memory status refuses '+name,()=>assert.throws(()=>parsePreparedMemoryStatus(value),/memory-checkpoint/));
for(const [name,mutate]of [
  ['birth reuse',v=>v.after.start_ticks='101'],['PID mismatch',v=>v.before.pid=11],['parent change',v=>v.after.ppid=2],
  ['executable substitution',v=>v.exe_after='/foreign'],['status PID reuse',v=>v.status_bytes=bytes(11)],
  ['relative root',v=>v.root={...root,exe:'relative'}],['extra owner field',v=>v.root={...root,token:'private'}],
])test('memory read refuses '+name,()=>{const v=read();mutate(v);assert.throws(()=>qualifyPreparedMemoryRead(v),/memory-checkpoint/);});
function checkpoints(){
  return ['before-turns','after-turns','after-idle'].map((phase,index)=>({phase,
    started_at_ns:String(1000000000n+BigInt(index)*3000000000n),completed_at_ns:String(1000000010n+BigInt(index)*3000000000n),
    processes:['cli-supervisor','managed-supervisor','owned-worker','native-backend'].map((group_id,j)=>{
      const p=10+j,v=read();v.root={...root,pid:p,start_ticks:String(100+j)};
      v.before={...v.before,pid:p,start_ticks:String(100+j)};v.after={...v.before};
      v.status_bytes=bytes(p,40+index,80+index);return {group_id,...qualifyPreparedMemoryRead(v)};
    })}));
}
test('checkpoint deltas remain per physical process and never claim retained objects,language heap or summed peak',()=>{
  const evidence=materializePreparedMemoryCheckpoints(checkpoints());
  assert.equal(evidence.changes[0].post_idle_rss_delta_bytes,2048);
  assert.equal(evidence.changes[0].observed_hwm_max_bytes,82*1024);
  assert.equal(evidence.retained_live_objects_measured,false);assert.equal(evidence.true_peak_heap_measured,false);
  assert.equal(evidence.whole_product_qualified,false);assert.equal(evidence.resource_budget_verdict,'not-evaluated');
  assert.equal(Object.hasOwn(evidence,'total_peak_bytes'),false);
  const regressed=checkpoints();regressed[2].processes[0].kernel_reported_hwm_bytes=1;
  assert.equal(materializePreparedMemoryCheckpoints(regressed).changes[0].hwm_counter_regressed,true);
});
for(const [name,mutate]of [
  ['missing phase',v=>v.pop()],['phase order',v=>v.reverse()],['clock regression',v=>v[1].started_at_ns='0'],
  ['short idle',v=>{v[2].started_at_ns=v[1].completed_at_ns;}],['missing root',v=>v[1].processes.pop()],
  ['root birth drift',v=>v[1].processes[0].root.start_ticks='999'],['missing counters',v=>delete v[1].processes[0].kernel_reported_rss_bytes],
  ['heap claim',v=>v[1].processes[0].language_heap_measured=true],['duplicate group',v=>v[1].processes[0].group_id=v[1].processes[1].group_id],
])test('checkpoint composition refuses '+name,()=>{const v=checkpoints();mutate(v);assert.throws(()=>materializePreparedMemoryCheckpoints(v),/memory-checkpoint/);});
test('actual self process read uses the shared stat parser and a live matching executable without reading heap content',
  {skip:process.platform!=='linux'},()=>{
    const identity=parseProcessStat(readFileSync(`/proc/${process.pid}/stat`,'utf8'));
    const observed=readPreparedProcessMemory({pid:process.pid,start_ticks:identity.start_ticks,exe:readlinkSync(`/proc/${process.pid}/exe`)});
    assert.equal(observed.pid,process.pid);assert.ok(observed.kernel_reported_rss_bytes>0);
    assert.equal(observed.language_heap_measured,false);assert.equal(observed.whole_product_qualified,false);
    assert.equal(JSON.stringify(observed).includes('private process name'),false);
  });
