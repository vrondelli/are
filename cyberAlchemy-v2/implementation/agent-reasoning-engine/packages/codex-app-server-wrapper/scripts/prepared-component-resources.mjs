// DEFAULT-OFF fixture: inclusive subtree observations, never additive component
// heaps or admission policy. The shared sampler and process owners stay intact.
import assert from 'node:assert/strict';
import {ChildProcess} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {measureLinuxResources,inspectLinuxObservedProcessExit,resourceIdentityReadDiagnostic} from '../../../src/linux-resource-observation.mjs';
import {preparedCanaryCleanupObservation} from './prepared-hooks-cli-journey.mjs';
import {selectPreparedActiveNative} from './prepared-hook-faults.mjs';

export const PREPARED_COMPONENT_SAMPLE_COUNT=7;
export const PREPARED_COMPONENT_SAMPLE_INTERVAL_MS=1000;
const definitions=[['cli-supervisor','supervisor',['are-cli']],['managed-supervisor','supervisor',['managed-session']],
  ['owned-worker','gateway',['gateway','owned-client','history-owner']],['native-backend','backend',['codex-app-server']]];
const bindingKeys=['runtime_source_closure_digest','test_source_closure_digest','test_plan_digest','profile_sha256','backend_sha256'];
const key=row=>`${row.pid}:${row.start_ticks}`;
const digest=value=>typeof value==='string' && /^[a-f0-9]{64}$/u.test(value);

export function preparedComponentResourcesSelection(args,platform=process.platform){
  if(!args?.includes('--prepared-component-resources'))return false;
  assert.deepEqual(args,['--prepared-component-resources','--origin-associations','--history-recovery'],
    'component-resources.exact-selection-required');
  assert.equal(platform,'linux','component-resources.linux-only');return true;
}

function sourceBinding(source){
  assert.ok(source?.schema_version==='are.prepared-source-composition/v1'
    && [source.runtime_source_closure?.closure_digest,source.test_source_closure?.closure_digest,
      source.test_plan?.plan_digest,source.selected_profile?.sha256,source.backend_prelaunch?.observed_sha256].every(digest)
    && source.product_qualified===false && source.artifact_sha256===null,'component-resources.source-binding-required');
  return {runtime_source_closure_digest:source.runtime_source_closure.closure_digest,
    test_source_closure_digest:source.test_source_closure.closure_digest,test_plan_digest:source.test_plan.plan_digest,
    profile_sha256:source.selected_profile.sha256,backend_sha256:source.backend_prelaunch.observed_sha256};
}

export function selectPreparedComponentOwnerBirths(owned,managerPid,workerPid){
  assert.ok(owned?.root_birth_observed && !owned.observation_failed,'component-resources.observed-births-required');
  const current=pid=>{
    assert.ok(Number.isSafeInteger(pid) && pid>0,'component-resources.owner-pid-required');
    const matches=owned.processes.filter(row=>row.pid===pid && row.alive_now===true);
    assert.equal(matches.length,1,'component-resources.unique-current-birth-required');return matches[0];
  };
  const root=current(managerPid),worker=current(workerPid),supervisor=current(worker.parent_pid);
  assert.ok(new Set([root.pid,supervisor.pid,worker.pid]).size===3 && supervisor.parent_pid===root.pid
    && BigInt(supervisor.start_time)>=BigInt(root.start_time) && BigInt(worker.start_time)>=BigInt(supervisor.start_time),
    'component-resources.exact-cli-supervisor-worker-chain-required');
  return [root,supervisor,worker];
}

export function beginPreparedComponentResources({manager,ready,binary,source_composition}={}){
  assert.ok(process.platform==='linux' && manager instanceof ChildProcess && manager.exitCode===null
    && manager.signalCode===null,'component-resources.actual-live-manager-required');
  assert.equal(ready?.owned_worker_mode,'co-located-history/v1','component-resources.co-located-owner-required');
  const owned=preparedCanaryCleanupObservation(manager);
  const [root,supervisor,worker]=selectPreparedComponentOwnerBirths(owned,manager.pid,ready.integration_test_hosted_client_pid);
  const backend=selectPreparedActiveNative(owned,worker.pid,binary);
  const births=[root,supervisor,worker,backend];
  const roots=births.map((birth,index)=>({group_id:definitions[index][0],role:definitions[index][1],components:definitions[index][2],
    pid:birth.pid,start_ticks:birth.start_time,exe:realpathSync(index===3?binary:process.execPath)}));
  const binding=sourceBinding(source_composition);
  // allSettled installs handlers immediately. Even a failed native journey
  // drains these bounded read-only observations before terminating its roots.
  const settled=Promise.allSettled(roots.map(({role,pid,exe})=>measureLinuxResources({roots:[{role,pid,exe}],
    samples:PREPARED_COMPONENT_SAMPLE_COUNT,interval_ms:PREPARED_COMPONENT_SAMPLE_INTERVAL_MS})));
  return Object.freeze({roots,binding,settled});
}

export function qualifyPreparedComponentResources({roots,observations,binding}={}){
  assert.ok(Array.isArray(roots) && roots.length===4 && roots.every(root=>root && Object.keys(root).length===6
    && ['group_id','role','components','pid','start_ticks','exe'].every(name=>Object.hasOwn(root,name))
    && Number.isSafeInteger(root.pid) && root.pid>0 && typeof root.start_ticks==='string' && /^\d{1,32}$/u.test(root.start_ticks)
    && typeof root.exe==='string' && isAbsolute(root.exe)) && new Set(roots.map(row=>row.pid)).size===4
    && new Set(roots.map(key)).size===4,'component-resources.distinct-physical-roots-required');
  assert.ok(binding && Object.keys(binding).length===bindingKeys.length && bindingKeys.every(name=>digest(binding[name])),
    'component-resources.source-binding-required');
  assert.ok(Array.isArray(observations) && observations.length===4,'component-resources.observations-required');
  const groups=roots.map((root,index)=>{
    assert.equal(root.group_id,definitions[index][0],'component-resources.root-group-drift');
    assert.equal(root.role,definitions[index][1],'component-resources.root-role-drift');
    assert.deepEqual(root.components,definitions[index][2],'component-resources.co-located-role-drift');
    const observation=observations[index];
    assert.ok(observation?.schema_version==='are.linux-resource-observation/v1' && observation.ok===true
      && observation.roots?.length===1,'component-resources.shared-sampler-report-required');
    assert.deepEqual(observation.roots[0],{role:root.role,pid:root.pid,exe:root.exe,start_ticks:root.start_ticks},
      'component-resources.root-birth-or-executable-drift');
    assert.ok(observation.samples?.length===PREPARED_COMPONENT_SAMPLE_COUNT
      && observation.samples.every((sample,i)=>Number.isSafeInteger(sample.summed_rss_bytes) && sample.summed_rss_bytes>=0
        && Number.isSafeInteger(sample.process_count) && sample.process_count>0
        && (i===0?sample.elapsed_seconds===null:typeof sample.elapsed_seconds==='number' && sample.elapsed_seconds>0
          && Number.isFinite(sample.observed_cpu_seconds) && sample.observed_cpu_seconds>=0)),
      'component-resources.bounded-numeric-samples-required');
    assert.ok(observation.budget_verdict==='not-evaluated' && observation.installed_qualification===false
      && observation.whole_product_qualified===false && observation.authority_effect==='none',
      'component-resources.qualification-ceiling-required');
    assert.ok(Array.isArray(observation.observed_process_identities)
      && observation.observed_process_identities.some(row=>key(row)===key(root)),
      'component-resources.observed-root-required');
    return {root,observation,sampled_max_inclusive_summed_rss_bytes:Math.max(...observation.samples.map(row=>row.summed_rss_bytes)),
      observed_cpu_seconds:observation.samples.slice(1).reduce((sum,row)=>sum+row.observed_cpu_seconds,0),
      observed_interval_seconds:observation.samples.slice(1).reduce((sum,row)=>sum+row.elapsed_seconds,0)};
  });
  const overlaps=[];
  for(let left=0;left<groups.length;left++)for(let right=left+1;right<groups.length;right++){
    const leftKeys=new Set(groups[left].observation.observed_process_identities.map(key));
    overlaps.push({left:groups[left].root.group_id,right:groups[right].root.group_id,
      observed_shared_births:groups[right].observation.observed_process_identities.filter(row=>leftKeys.has(key(row)))});
  }
  return {schema_version:'are.prepared-component-resources/v1',ok:true,source_binding:binding,groups,overlaps,
    group_accounting:'inclusive-observed-subtrees-NOT-additive',component_roles:'co-located-roles-share-one-physical-root',
    overlap_semantics:'retained-observed-birth-sets-not-simultaneous-counter-alignment',
    fixture_provider_accounting:'localhost-provider-shares-test-harness-excluded-from-product-roots',
    missing_runtime_components:['orb','dashboard','observation-server','DSH','Evolution'],
    resource_budget_verdict:'not-evaluated',exclusive_component_memory_measured:false,true_peak_heap_measured:false,
    sustained_load_qualified:false,complete_process_tree_qualified:false,whole_product_qualified:false,authority_effect:'none'};
}

export async function finishPreparedComponentResources(run){
  assert.ok(run?.settled && run.roots?.length===4,'component-resources.started-observation-required');
  const outcomes=await run.settled,failed=outcomes.find(row=>row.status==='rejected');if(failed)throw failed.reason;
  return qualifyPreparedComponentResources({roots:run.roots,binding:run.binding,observations:outcomes.map(row=>row.value)});
}
export async function inspectPreparedComponentResourceOutcomes(run){
  assert.ok(run?.settled && run.roots?.length===4,'component-resources.started-observation-required');
  const outcomes=await run.settled;
  assert.equal(outcomes.length,4,'component-resources.observations-required');
  return {schema_version:'are.prepared-component-resource-outcomes/v1',
    ok:outcomes.every(row=>row.status==='fulfilled'),source_binding:run.binding,
    groups:outcomes.map((row,index)=>({group_id:run.roots[index].group_id,root:run.roots[index],status:row.status,
      ...(row.status==='fulfilled'?{observation:row.value}:{reason_code:
        typeof row.reason?.code==='string' && /^resource\.[a-z-]{1,96}$/u.test(row.reason.code)?row.reason.code:
          typeof row.reason?.message==='string' && /^resource\.[a-z-]{1,96}$/u.test(row.reason.message)?row.reason.message:
            'component-resources.sampling-failed',
        ...(resourceIdentityReadDiagnostic(row.reason)?{identity_read_diagnostic:resourceIdentityReadDiagnostic(row.reason)}:{})})})),
    failed_groups_are_not_zero_measurements:true,whole_product_qualified:false,authority_effect:'none'};
}
export function verifyPreparedComponentResourceShutdown(report){
  assert.ok(report?.schema_version==='are.prepared-component-resources/v1' && report.ok===true
    && report.groups?.length===4,'component-resources.completed-observation-required');
  const exit_observations=report.groups.map(group=>({group_id:group.root.group_id,role:group.root.role,
    observation:inspectLinuxObservedProcessExit(group.observation)}));
  assert.ok(exit_observations.every(row=>row.observation.cleanup_confirmed===true),
    'component-resources.sampled-process-closure-unverified');
  return {...report,sampled_process_exit_observations:exit_observations};
}
// Open Questions: exclusive/non-overlapping counters,true peak/retained heap,
// sustained load,numeric budgets and complete installed multi-component tuples.
