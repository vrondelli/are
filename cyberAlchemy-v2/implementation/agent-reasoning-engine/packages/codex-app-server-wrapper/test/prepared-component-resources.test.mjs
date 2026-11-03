import assert from 'node:assert/strict';
import test from 'node:test';
import {LinuxResourceTracker} from '../../../src/linux-resource-observation.mjs';
import {preparedComponentResourcesSelection,beginPreparedComponentResources,qualifyPreparedComponentResources,
  finishPreparedComponentResources,verifyPreparedComponentResourceShutdown,PREPARED_COMPONENT_SAMPLE_COUNT,
  selectPreparedComponentOwnerBirths,inspectPreparedComponentResourceOutcomes} from '../scripts/prepared-component-resources.mjs';

const args=['--prepared-component-resources','--origin-associations','--history-recovery'];
const clone=value=>JSON.parse(JSON.stringify(value));
function fixture(){
  // Real sampler calculations over supplied OFFLINE process rows; these do not
  // assert actual native ownership,measurement or cleanup.
  const roots=[{group_id:'cli-supervisor',role:'supervisor',components:['are-cli'],pid:10,start_ticks:'10',exe:'/fixture/node'},
    {group_id:'managed-supervisor',role:'supervisor',components:['managed-session'],pid:20,start_ticks:'20',exe:'/fixture/node'},
    {group_id:'owned-worker',role:'gateway',components:['gateway','owned-client','history-owner'],pid:30,start_ticks:'30',exe:'/fixture/node'},
    {group_id:'native-backend',role:'backend',components:['codex-app-server'],pid:40,start_ticks:'40',exe:'/fixture/codex'}];
  const observations=roots.map(({role,pid,exe})=>{
    const tracker=new LinuxResourceTracker({roots:[{role,pid,exe}],clock_ticks:100,page_size:4096});
    for(let i=0;i<PREPARED_COMPONENT_SAMPLE_COUNT;i++)tracker.observe({at_ns:BigInt(i+1)*1000000000n,rows:[
      {pid:10,ppid:1,start_ticks:'10',cpu_ticks:10+i,rss_pages:1,exe:'/fixture/node'},
      {pid:20,ppid:10,start_ticks:'20',cpu_ticks:10+i,rss_pages:2,exe:'/fixture/node'},
      {pid:30,ppid:20,start_ticks:'30',cpu_ticks:10+i,rss_pages:3,exe:'/fixture/node'},
      {pid:40,ppid:30,start_ticks:'40',cpu_ticks:10+i,rss_pages:4,exe:'/fixture/codex'},
      {pid:50,ppid:40,start_ticks:'50',cpu_ticks:10+i,rss_pages:5,exe:'/fixture/node'}]});
    return tracker.report();
  });
  const binding={runtime_source_closure_digest:'a'.repeat(64),test_source_closure_digest:'b'.repeat(64),
    test_plan_digest:'c'.repeat(64),profile_sha256:'d'.repeat(64),backend_sha256:'e'.repeat(64)};
  return {roots,observations,binding};
}

test('component resource selector is default-off,exact Linux only and cannot widen the composition journey',()=>{
  assert.equal(preparedComponentResourcesSelection([],'linux'),false);
  assert.equal(preparedComponentResourcesSelection(args,'linux'),true);
  for(const bad of [args.slice(0,2),[...args,'--restart-recovery'],[...args,'--profile-owned-worker'],
    [...args,args[0]],['--prepared-source-composition',...args],[...args].reverse()])
    assert.throws(()=>preparedComponentResourcesSelection(bad,'linux'),/component-resources/);
  for(const os of ['win32','darwin'])assert.throws(()=>preparedComponentResourcesSelection(args,os),/linux-only/);
});

test('inclusive component observations retain shared birth sets and never add co-located roles or subtrees',()=>{
  const f=fixture(),report=qualifyPreparedComponentResources(f);
  assert.deepEqual(report.groups.map(row=>row.sampled_max_inclusive_summed_rss_bytes),[15*4096,14*4096,12*4096,9*4096]);
  assert.deepEqual(report.overlaps.map(row=>row.observed_shared_births.length),[4,3,2,3,2,2]);
  assert.equal(report.groups[2].root.components.length,3);
  assert.equal(report.groups[2].observation.roots.length,1);
  assert.equal(report.group_accounting,'inclusive-observed-subtrees-NOT-additive');
  assert.equal(Object.hasOwn(report,'total_rss_bytes'),false);
  assert.equal(report.true_peak_heap_measured,false);assert.equal(report.exclusive_component_memory_measured,false);
  assert.equal(report.sustained_load_qualified,false);assert.equal(report.resource_budget_verdict,'not-evaluated');
  assert.equal(report.whole_product_qualified,false);
  assert.equal(report.groups[1].observed_interval_seconds,6);
  assert.deepEqual(report.source_binding,f.binding);
});

for(const [name,mutate]of [
  ['missing root',f=>f.roots.pop()],['duplicate physical PID',f=>f.roots[1].pid=f.roots[0].pid],
  ['split co-located roles',f=>f.roots[1].components=['gateway']],['changed root role',f=>f.roots[1].role='observer'],
  ['changed birth',f=>f.observations[1].roots[0].start_ticks='999'],['changed executable',f=>f.observations[1].roots[0].exe='/foreign'],
  ['missing observation',f=>f.observations.pop()],['invented schema',f=>f.observations[1].schema_version='uploaded'],
  ['failed sampler',f=>f.observations[1].ok=false],['extra sampler root',f=>f.observations[1].roots.push(f.observations[1].roots[0])],
  ['short sample window',f=>f.observations[1].samples.pop()],['invalid RSS',f=>f.observations[1].samples[1].summed_rss_bytes=NaN],
  ['fractional RSS',f=>f.observations[1].samples[1].summed_rss_bytes=0.5],['invalid CPU',f=>f.observations[1].samples[1].observed_cpu_seconds=-1],
  ['invalid interval',f=>f.observations[1].samples[1].elapsed_seconds=0],['missing physical root',f=>f.observations[1].observed_process_identities=[]],
  ['invented budget pass',f=>f.observations[1].budget_verdict='passed'],['invented installed qualification',f=>f.observations[1].installed_qualification=true],
  ['invented product pass',f=>f.observations[1].whole_product_qualified=true],['authority claim',f=>f.observations[1].authority_effect='grant'],
  ['missing source binding',f=>f.binding=null],['invalid source digest',f=>f.binding.profile_sha256='invented'],
  ['renamed binding key',f=>{f.binding.unknown=f.binding.profile_sha256;delete f.binding.profile_sha256;}],
  ['invalid physical root',f=>f.roots[1].pid=-1],['invented owner field',f=>f.roots[1].approval=true],
])test('component observations refuse '+name,()=>{
  const f=fixture();mutate(f);assert.throws(()=>qualifyPreparedComponentResources(f),/component-resources/);
});

test('uploaded owner labels cannot launch a component native observation',()=>{
  assert.throws(()=>beginPreparedComponentResources({manager:{pid:process.pid,exitCode:null,signalCode:null}}),/actual-live-manager/);
});

test('exact shared CLI chain retains its real intermediate managed supervisor instead of assuming a direct worker',()=>{
  const observation={root_birth_observed:true,observation_failed:false,processes:[
    {pid:10,parent_pid:1,start_time:'10',alive_now:true},
    {pid:20,parent_pid:10,start_time:'20',alive_now:true},
    {pid:30,parent_pid:20,start_time:'30',alive_now:true}]};
  assert.deepEqual(selectPreparedComponentOwnerBirths(observation,10,30).map(row=>row.pid),[10,20,30]);
  for(const change of [v=>v.processes[2].parent_pid=10,v=>v.processes[1].parent_pid=999,
    v=>v.processes[1].alive_now=false,v=>v.processes[2].alive_now=false,
    v=>v.processes.push({...v.processes[1]}),v=>v.observation_failed=true,
    v=>v.processes[1].start_time='5',v=>v.processes[2].start_time='15']){
    const bad=clone(observation);change(bad);assert.throws(()=>selectPreparedComponentOwnerBirths(bad,10,30),/component-resources/);
  }
});

test('finishing drains settled outcomes and rejects a failed sampler rather than certifying a partial set',async()=>{
  const f=fixture();
  const good=await finishPreparedComponentResources({roots:f.roots,binding:f.binding,
    settled:Promise.resolve(f.observations.map(value=>({status:'fulfilled',value})))});
  assert.equal(good.ok,true);
  await assert.rejects(finishPreparedComponentResources({roots:f.roots,binding:f.binding,
    settled:Promise.resolve([{status:'fulfilled',value:f.observations[0]},{status:'rejected',reason:Error('actual-sampler-failed')},
      {status:'fulfilled',value:f.observations[2]}])}),/actual-sampler-failed/);
  await assert.rejects(finishPreparedComponentResources(null),/started-observation/);
  assert.throws(()=>verifyPreparedComponentResourceShutdown(null),/completed-observation/);
});

test('sampling diagnostic retains every settled group without hiding failed groups as zero or printing private exceptions',async()=>{
  const f=fixture();
  const outcomes=[{status:'fulfilled',value:f.observations[0]},
    {status:'rejected',reason:Object.assign(Error('private raw exception sentinel'),{code:'resource.identity-unavailable'})},
    {status:'fulfilled',value:f.observations[2]},
    {status:'rejected',reason:Error('private raw exception sentinel')}];
  const diagnostic=await inspectPreparedComponentResourceOutcomes({roots:f.roots,binding:f.binding,settled:Promise.resolve(outcomes)});
  assert.equal(diagnostic.ok,false);assert.equal(diagnostic.groups.length,4);
  assert.equal(diagnostic.groups[1].reason_code,'resource.identity-unavailable');
  assert.equal(diagnostic.groups[3].reason_code,'component-resources.sampling-failed');
  assert.equal(Object.hasOwn(diagnostic.groups[1],'observation'),false);
  assert.deepEqual(diagnostic.groups[2].observation,f.observations[2]);
  assert.equal(diagnostic.failed_groups_are_not_zero_measurements,true);
  assert.equal(JSON.stringify(diagnostic).includes('private raw exception sentinel'),false);
  assert.equal(diagnostic.whole_product_qualified,false);
});
