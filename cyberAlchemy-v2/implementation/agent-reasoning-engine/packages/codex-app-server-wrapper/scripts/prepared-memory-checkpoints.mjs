// DEFAULT-OFF read-only fixture evidence. Kernel RSS/HWM is NOT language heap,
// unique RAM,retained live objects or a simultaneous whole-product peak.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {openSync,readSync,closeSync,readlinkSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {parseProcessStat} from '../../../src/linux-resource-observation.mjs';

export const PREPARED_MEMORY_READ_LIMIT=16384;
export const PREPARED_MEMORY_IDLE_MS=2000;
const phases=['before-turns','after-turns','after-idle'];
const fail=code=>{throw Error('memory-checkpoint.'+code);};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const identity=root=>`${root.pid}:${root.start_ticks}:${root.exe}`;
const integer=value=>Number.isSafeInteger(value)&&value>=0;
export function preparedMemoryCheckpointsSelection(args,platform=process.platform){
  if(!args?.includes('--prepared-memory-checkpoints'))return false;
  assert.deepEqual(args,['--prepared-memory-checkpoints','--origin-associations','--history-recovery'],
    'memory-checkpoint.exact-selection-required');
  assert.equal(platform,'linux','memory-checkpoint.linux-only');return true;
}
export function parsePreparedMemoryStatus(bytes){
  if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>PREPARED_MEMORY_READ_LIMIT)fail('status-size');
  const text=bytes.toString('utf8');if(/[\0\r]/u.test(text))fail('status-format');
  const values={};
  for(const line of text.split('\n')){
    const field=/^(Pid|VmRSS|VmHWM):/u.exec(line)?.[1];if(!field)continue;
    if(Object.hasOwn(values,field))fail('duplicate-field');
    const match=(field==='Pid'?/^Pid:[ \t]+([0-9]{1,18})[ \t]*$/u:
      /^(?:VmRSS|VmHWM):[ \t]+([0-9]{1,18})[ \t]+kB[ \t]*$/u).exec(line);
    if(!match)fail('field-format');
    const value=BigInt(match[1])*(field==='Pid'?1n:1024n);
    if(value>BigInt(Number.MAX_SAFE_INTEGER))fail('counter-overflow');values[field]=Number(value);
  }
  if(Object.keys(values).length!==3||!values.Pid)fail('required-fields');
  return {pid:values.Pid,kernel_reported_rss_bytes:values.VmRSS,kernel_reported_hwm_bytes:values.VmHWM,
    diagnostics:values.VmHWM<values.VmRSS?['memory-checkpoint.nonatomic-hwm-below-rss']:[]};
}
function readBounded(path){
  const fd=openSync(path,'r'),chunks=[];let total=0;
  try{
    for(;;){const buffer=Buffer.alloc(4096),size=readSync(fd,buffer,0,buffer.length,null);if(!size)break;
      total+=size;if(total>PREPARED_MEMORY_READ_LIMIT)fail('read-limit');chunks.push(buffer.subarray(0,size));}
    return Buffer.concat(chunks,total);
  }finally{closeSync(fd);}
}
function validRoot(root){
  return root && Object.keys(root).length===3 && ['pid','start_ticks','exe'].every(key=>Object.hasOwn(root,key))
    && integer(root.pid)&&root.pid>0&&typeof root.start_ticks==='string'&&/^\d{1,32}$/u.test(root.start_ticks)
    && typeof root.exe==='string'&&isAbsolute(root.exe)&&root.exe.length<=4096&&!/[\0\r\n]/u.test(root.exe);
}
export function qualifyPreparedMemoryRead({root,before,after,exe_before,exe_after,status_bytes}={}){
  assert.ok(validRoot(root),'memory-checkpoint.explicit-root-required');
  assert.ok(before?.pid===root.pid&&after?.pid===root.pid&&before.start_ticks===root.start_ticks
    &&after.start_ticks===root.start_ticks&&integer(before.ppid)&&before.ppid===after.ppid,
    'memory-checkpoint.birth-or-parent-changed');
  assert.ok(exe_before===root.exe&&exe_after===root.exe,'memory-checkpoint.executable-changed');
  const parsed=parsePreparedMemoryStatus(status_bytes);
  assert.equal(parsed.pid,root.pid,'memory-checkpoint.status-pid-changed');
  return {schema_version:'are.prepared-process-memory-read/v1',root:{...root},...parsed,
    status_sha256:hash(status_bytes),status_bytes:status_bytes.length,
    counter_semantics:'kernel-reported-proc-status-not-authenticated-lifetime',
    language_heap_measured:false,whole_product_qualified:false,authority_effect:'none'};
}
export function readPreparedProcessMemory(root){
  assert.ok(process.platform==='linux'&&validRoot(root),'memory-checkpoint.explicit-linux-root-required');
  try{
    const before=parseProcessStat(readBounded(`/proc/${root.pid}/stat`).toString('utf8'));
    const exe_before=readlinkSync(`/proc/${root.pid}/exe`);
    const status_bytes=readBounded(`/proc/${root.pid}/status`);
    const exe_after=readlinkSync(`/proc/${root.pid}/exe`);
    const after=parseProcessStat(readBounded(`/proc/${root.pid}/stat`).toString('utf8'));
    return qualifyPreparedMemoryRead({root,before,after,exe_before,exe_after,status_bytes});
  }catch(error){
    if(error?.message?.startsWith('memory-checkpoint.')||error?.message?.startsWith('resource.'))throw error;
    fail('proc-read-failed');
  }
}
export function capturePreparedMemoryCheckpoint(roots,phase){
  assert.ok(phases.includes(phase)&&Array.isArray(roots)&&roots.length===4
    &&roots.every(root=>typeof root?.group_id==='string'&&/^[a-z-]{1,96}$/u.test(root.group_id))
    &&new Set(roots.map(root=>root.pid)).size===4&&new Set(roots.map(root=>root.group_id)).size===4,
    'memory-checkpoint.four-physical-roots-required');
  const started_at_ns=process.hrtime.bigint().toString();
  const processes=roots.map(({group_id,pid,start_ticks,exe})=>({group_id,
    ...readPreparedProcessMemory({pid,start_ticks,exe})}));
  return {phase,started_at_ns,completed_at_ns:process.hrtime.bigint().toString(),processes};
}
export function materializePreparedMemoryCheckpoints(checkpoints){
  assert.ok(Array.isArray(checkpoints)&&checkpoints.length===3,'memory-checkpoint.complete-phases-required');
  assert.deepEqual(checkpoints.map(row=>row.phase),phases,'memory-checkpoint.phase-order');
  let last=0n,original;
  for(const checkpoint of checkpoints){
    assert.ok(/^\d{1,32}$/u.test(checkpoint.started_at_ns)&&/^\d{1,32}$/u.test(checkpoint.completed_at_ns),
      'memory-checkpoint.monotonic-clock-required');
    const start=BigInt(checkpoint.started_at_ns),end=BigInt(checkpoint.completed_at_ns);
    assert.ok(start>=last&&end>=start,'memory-checkpoint.clock-regressed');last=end;
    assert.ok(checkpoint.processes?.length===4,'memory-checkpoint.four-physical-roots-required');
    assert.equal(new Set(checkpoint.processes.map(row=>row.group_id)).size,4,'memory-checkpoint.duplicate-group');
    for(const row of checkpoint.processes)assert.ok(typeof row.group_id==='string'&&/^[a-z-]{1,96}$/u.test(row.group_id)
      &&row.schema_version==='are.prepared-process-memory-read/v1'
      &&validRoot(row.root)&&row.pid===row.root.pid&&integer(row.kernel_reported_rss_bytes)&&integer(row.kernel_reported_hwm_bytes)
      &&/^[a-f0-9]{64}$/u.test(row.status_sha256)&&integer(row.status_bytes)&&row.status_bytes>0&&row.status_bytes<=PREPARED_MEMORY_READ_LIMIT
      &&row.language_heap_measured===false&&row.whole_product_qualified===false&&row.authority_effect==='none',
      'memory-checkpoint.valid-owned-read-required');
    const ids=checkpoint.processes.map(row=>`${row.group_id}:${identity(row.root)}`);
    assert.equal(new Set(ids).size,4,'memory-checkpoint.duplicate-root');
    assert.equal(new Set(checkpoint.processes.map(row=>row.pid)).size,4,'memory-checkpoint.duplicate-pid');
    if(original)assert.deepEqual(ids,original,'memory-checkpoint.phase-owner-drift');else original=ids;
  }
  const idle_ns=BigInt(checkpoints[2].started_at_ns)-BigInt(checkpoints[1].completed_at_ns);
  assert.ok(idle_ns>=BigInt(PREPARED_MEMORY_IDLE_MS)*1000000n,'memory-checkpoint.minimum-idle-required');
  const changes=checkpoints[0].processes.map((before,index)=>{
    const after=checkpoints[2].processes[index];
    return {group_id:before.group_id,root:before.root,
      post_idle_rss_delta_bytes:after.kernel_reported_rss_bytes-before.kernel_reported_rss_bytes,
      observed_hwm_max_bytes:Math.max(...checkpoints.map(row=>row.processes[index].kernel_reported_hwm_bytes)),
      hwm_counter_regressed:checkpoints.slice(1).some((row,i)=>row.processes[index].kernel_reported_hwm_bytes
        <checkpoints[i].processes[index].kernel_reported_hwm_bytes)};
  });
  return {schema_version:'are.prepared-memory-checkpoints/v1',ok:true,checkpoints,changes,idle_nanoseconds:idle_ns.toString(),
    scope:'four-explicit-physical-roots-only-not-descendant-peaks',memory_semantics:'kernel-reported-resident-status-nonatomic-shared-pages-included',
    summation:'not-permitted-shared-pages-and-different-peak-times',retained_live_objects_measured:false,
    true_peak_heap_measured:false,forced_gc:false,sustained_load_qualified:false,resource_budget_verdict:'not-evaluated',
    whole_product_qualified:false,authority_effect:'none'};
}
// Open Questions: V8/native allocation/retained-object and sustained whole-product
// evidence,numeric budgets and installed OS tuples are owned by the finishing DAG.
