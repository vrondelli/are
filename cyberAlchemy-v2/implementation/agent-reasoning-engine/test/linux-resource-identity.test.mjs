import assert from 'node:assert/strict';
import test from 'node:test';
import {LinuxResourceTracker,resourceIdentityReadDiagnostic} from '../src/linux-resource-observation.mjs';

const row={pid:10,ppid:1,start_ticks:'123',cpu_ticks:1,rss_pages:1};
function failBind(code){
  const tracker=new LinuxResourceTracker({roots:[{role:'supervisor',pid:10,exe:'/fixture/node'}],clock_ticks:100,page_size:4096});
  let failure;
  try{tracker.observe({rows:[row],at_ns:1n},()=>{throw Object.assign(Error('private path sentinel'),{code});});}
  catch(error){failure=error;}
  assert.equal(failure?.code,'resource.identity-unavailable');return failure;
}
test('resource identity failure keeps a bounded owner-branded OS diagnostic without weakening refusal',()=>{
  const error=failBind('ENOENT'),diagnostic=resourceIdentityReadDiagnostic(error);
  assert.deepEqual(diagnostic,{schema_version:'are.resource-identity-read-failure/v1',stage:'custom-bind',pid:10,
    start_ticks:'123',os_code:'ENOENT',authority_effect:'none'});
  assert.equal(Object.isFrozen(diagnostic),true);assert.equal(JSON.stringify(diagnostic).includes('private'),false);
});
test('unknown OS codes and fabricated diagnostics never become raw filesystem or authority claims',()=>{
  const error=failBind('private OS sentinel');assert.equal(resourceIdentityReadDiagnostic(error).os_code,null);
  assert.equal(resourceIdentityReadDiagnostic(Object.assign(Error('resource.identity-unavailable'),
    {code:'resource.identity-unavailable',identity_read_diagnostic:{os_code:'ENOENT'}})),null);
  assert.equal(resourceIdentityReadDiagnostic(null),null);
});

const child={pid:11,ppid:10,start_ticks:'124',cpu_ticks:2,rss_pages:999};
const bound=value=>({...value,exe:'/fixture/node'});
function createTracker(){return new LinuxResourceTracker({roots:[{role:'supervisor',pid:10,exe:'/fixture/node'}],clock_ticks:100,page_size:4096});}
for(const code of ['ENOENT','ESRCH'])test(`vanished descendant ${code} is incomplete,not root loss,zero counters or a retry`,()=>{
  const tracker=createTracker(),calls=[];
  const sample=tracker.observe({rows:[row,child],at_ns:1n},value=>{
    calls.push(value.pid);if(value.pid===child.pid)throw Object.assign(Error('private sentinel'),{code});return bound(value);
  });
  assert.deepEqual(calls,[10,11]);assert.equal(sample.process_count,1);assert.equal(sample.summed_rss_bytes,4096);
  assert.equal(sample.accounting_complete,false);
  assert.equal(sample.diagnostics[0].code,'resource.descendant-identity-unavailable');
  assert.equal(sample.diagnostics[0].start_ticks,'124');assert.equal(sample.diagnostics[0].identity_read_diagnostic.os_code,code);
  assert.equal(tracker.report().accounting_complete,false);assert.equal(tracker.report().observed_process_identities.length,1);
  assert.equal(tracker.report().whole_product_qualified,false);
});
test('previously bound descendant losing its executable retains its birth but does not claim a confirmed exit or CPU completeness',()=>{
  const tracker=createTracker();tracker.observe({rows:[row,child],at_ns:1n},bound);
  const sample=tracker.observe({rows:[{...row,cpu_ticks:2},{...child,cpu_ticks:999}],at_ns:1000000001n},value=>{
    if(value.pid===child.pid)throw Object.assign(Error('gone'),{code:'ENOENT'});return bound(value);
  });
  assert.equal(sample.observed_cpu_seconds,0.01);
  assert.ok(sample.diagnostics.some(note=>note.code==='resource.unmeasured-process-partial-cpu'));
  assert.equal(sample.diagnostics.some(note=>note.code==='resource.exited-process-partial-cpu'),false);
  assert.equal(tracker.report().observed_process_identities.length,2);
});
for(const code of ['EACCES','EPERM','EIO','ENOMEM'])test(`unreadable descendant ${code} remains a strict refusal`,()=>{
  assert.throws(()=>createTracker().observe({rows:[row,child],at_ns:1n},value=>{
    if(value.pid===child.pid)throw Object.assign(Error('private'),{code});return bound(value);
  }),/resource.identity-unavailable/);
});
test('a descendant birth race is never downgraded to a vanished-process diagnostic',()=>{
  assert.throws(()=>createTracker().observe({rows:[row,child],at_ns:1n},value=>
    value.pid===child.pid?{...bound(value),start_ticks:'999'}:bound(value)),/resource.identity-race/);
});
