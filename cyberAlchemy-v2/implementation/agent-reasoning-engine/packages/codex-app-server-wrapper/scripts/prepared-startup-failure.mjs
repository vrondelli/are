// Fixture assertions only. Uploaded facts/offline mocks cannot qualify native
// execution; the disposable driver supplies its actual local observations.
import assert from 'node:assert/strict';
import {hostname} from 'node:os';
import {digestValue,freezeResult} from '../src/canonical.mjs';
import {CONTROLLED_HOST_INITIALIZE_PARAMS,verifyCodexBackendInitializeVersion} from '../src/host-backend-identity.mjs';
import {verifyQualifiedHistoryRecoveryRecord} from '../src/windows-client-recovery-state.mjs';
import {MAX_PREPARED_OBSERVED_PROCESSES} from './prepared-hooks-cli-journey.mjs';

export const PREPARED_STARTUP_COLLISION_BYTES='ARE disposable foreign hook-connection collision\n';
export function qualifyPreparedStartupCollision({stdout,stderr,exit_code,signal,provider_requests,
  closure,manager_pid,events,private_record,boot_id,expected_version,hook_before,hook_after,hook_bytes,selected_plan}={}){
  assert.equal(exit_code,1,'startup-fault.actual-manager-failure-required');
  assert.equal(signal,null,'startup-fault.signal-is-not-start-failure');
  assert.ok(typeof stdout==='string' && Buffer.byteLength(stdout)<=8192,'startup-fault.stdout-unverified');
  for(const line of stdout.split('\n').filter(Boolean)){
    const value=JSON.parse(line);
    assert.notEqual(value.schema_version,'are.managed-session-ready/v1','startup-fault.readiness-must-be-withheld');
  }
  assert.ok(typeof stderr==='string' && Buffer.byteLength(stderr)<=16384,'startup-fault.stderr-unverified');
  const diagnostic=stderr.split('\n').filter(Boolean).flatMap(line=>{try{return [JSON.parse(line)];}catch{return [];}});
  assert.ok(diagnostic.some(value=>value.schema_version==='are.managed-session-start-failure/v1'
    && value.ok===false && value.reason==='managed-session.hook-connection-not-reclaimed'),
    'startup-fault.exact-collision-failure-required');
  assert.equal(provider_requests,0,'startup-fault.model-entry-forbidden');
  assert.equal(hook_bytes,PREPARED_STARTUP_COLLISION_BYTES,'startup-fault.foreign-bytes-must-survive');
  assert.ok(hook_before && hook_after && digestValue(hook_before)===digestValue(hook_after),
    'startup-fault.foreign-identity-must-survive');
  assert.ok(closure?.schema_version==='are.prepared-canary-process-closure/v1'
    && closure.manager_exit_observed===true && closure.manager_exit_code===1 && closure.manager_exit_signal===null
    && closure.root_birth_observed===true && closure.observation_failed===false
    && closure.observed_owned_processes_closed===true && closure.complete_process_tree_qualified===false
    && closure.authority_effect==='none' && Array.isArray(closure.processes)
    && closure.processes.length>=4 && closure.processes.length<=MAX_PREPARED_OBSERVED_PROCESSES
    && closure.observed_owned_processes===closure.processes.length
    && closure.processes.every(row=>row.alive_now===false && Number.isSafeInteger(row.pid) && row.pid>0
      && Number.isSafeInteger(row.parent_pid) && row.parent_pid>0 && /^[0-9]{1,64}$/.test(row.start_time??''))
    && new Set(closure.processes.map(row=>`${row.pid}:${row.start_time}`)).size===closure.processes.length,
    'startup-fault.observed-closure-required');
  assert.ok(Number.isSafeInteger(manager_pid) && closure.processes.some(row=>row.pid===manager_pid),
    'startup-fault.actual-manager-root-required');
  assert.ok(typeof boot_id==='string' && /^[a-f0-9-]{36}$/.test(boot_id),'startup-fault.boot-identity-required');
  assert.ok(Array.isArray(events) && events.length>0 && events.length<=256,'startup-fault.journal-required');
  let previous=null,sequence=0;const store=events[0].store_id;
  for(const event of events){
    const {event_digest,...material}=event;
    assert.ok(event.schema_version==='are.gateway-session-event/v1' && event.authority_effect==='none'
      && typeof store==='string' && store.length>0 && event.store_id===store && event.consumer_id==='codex:human-chat'
      && event.sequence===++sequence && event.previous_event_digest===previous
      && digestValue(material)===event_digest,'startup-fault.journal-integrity-required');
    previous=event_digest;
  }
  const starts=events.filter(row=>row.event_kind==='session-started');
  assert.equal(starts.length,1,'startup-fault.one-managed-backend-required');
  assert.equal(starts[0].content.backend_adapter_id,'codex-app-server/v1','startup-fault.codex-backend-required');
  const identity=starts[0].content.backend_process_identity;
  assert.ok(identity?.host_name===hostname() && closure.processes.some(row=>row.pid===identity.process_id
    && /^[0-9]{1,64}$/.test(row.start_time??'') && identity.birth_ref===digestValue({platform:'linux',
      boot_id,process_start_ticks:row.start_time})),'startup-fault.actual-managed-backend-birth-required');
  const ancestors=new Set();let pid=identity.process_id;
  while(pid!==manager_pid){
    assert.ok(!ancestors.has(pid),'startup-fault.backend-ancestry-required');ancestors.add(pid);
    const rows=closure.processes.filter(row=>row.pid===pid);
    assert.equal(rows.length,1,'startup-fault.backend-ancestry-required');pid=rows[0].parent_pid;
  }
  const initialized=events.filter(row=>row.event_kind==='delivery-enqueued'
    && verifyCodexBackendInitializeVersion(row.content?.delivery?.message,expected_version,
      CONTROLLED_HOST_INITIALIZE_PARAMS.clientInfo.name).ok);
  assert.equal(initialized.length,1,'startup-fault.live-native-initialize-required');
  assert.ok(!events.some(row=>row.event_kind==='model-entry-verified'
    || row.event_kind==='dispatch-intent' && ['turn/start','thread/start'].includes(row.content?.method)),
    'startup-fault.native-dispatch-forbidden');
  assert.equal(verifyQualifiedHistoryRecoveryRecord(private_record),true,'startup-fault.actual-v12-record-required');
  assert.equal(private_record.accepted_turns.length,0,'startup-fault.no-accepted-turns');
  assert.equal(private_record.thread_ids.length,0,'startup-fault.no-created-thread');
  assert.equal(private_record.pending_turn,null,'startup-fault.no-pending-turn');
  assert.equal(selected_plan?.feature_obligations?.length,35,'startup-fault.full-obligations-required');
  assert.equal(selected_plan?.unresolved_decisions?.length,11,'startup-fault.full-decisions-required');
  assert.equal(selected_plan?.source_refs?.length,12,'startup-fault.full-sources-required');
  return freezeResult({schema_version:'are.prepared-managed-start-failure-canary/v1',ok:true,
    expected_failure:'foreign-hook-connection-collision',manager_start_succeeded:false,manager_exit_code:exit_code,
    native_backend_initialized_verified:true,native_backend_process_ref:digestValue(identity),
    expected_codex_version:expected_version,readiness_withheld:true,local_fixture_provider_requests:0,
    external_model_calls:0,foreign_file_preserved:true,failed_private_state_retained:true,
    observed_process_closure:closure,ordinary_successful_shutdown:false,complete_product_qualified:false,
    selected_obligations:35,selected_decisions:11,selected_sources:12,checkpointed_plan_verified:false,
    private_record_digest:private_record.record_digest,source_scope_selected_not_completed:true,authority_effect:'none'});
}

// Open Questions: other failed starts, omission/crash/frame budgets and complete
// ancestry/Windows/product qualification remain in the finishing DAG.
