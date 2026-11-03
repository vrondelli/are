// DEFAULT-OFF local native acceptance fixture. Never a production provider or
// control path; real host/gateway/native ownership is still required.
import assert from 'node:assert/strict';
import {ServerResponse} from 'node:http';
import {digestValue} from '../src/canonical.mjs';
import {verifyQualifiedHistoryRecoveryRecord} from '../src/windows-client-recovery-state.mjs';

export function preparedActiveInterruptSelection(args,platform=process.platform){
  if(args?.[0]!=='--prepared-active-interrupt')return false;
  assert.ok(platform==='linux' && (args.length===3 || args.length===4 && args[3]==='--restart-recovery') && args[1]==='--origin-associations'
    && args[2]==='--history-recovery','active-interrupt.exact-selection-required');return true;
}
export function holdPreparedProviderResponse(response){
  assert.ok(response instanceof ServerResponse && !response.headersSent && !response.destroyed,
    'active-interrupt.actual-provider-response-required');
  let closed=false,finished=false;
  response.once('close',()=>{closed=true;});response.once('finish',()=>{finished=true;});
  response.writeHead(200,{'content-type':'text/event-stream'});
  const record={type:'response.created',response:{id:'resp_are_interrupt_fixture',object:'response',status:'in_progress',output:[]}};
  response.write('event: response.created\ndata: '+JSON.stringify(record)+'\n\n');
  return Object.freeze({inspect:()=>({schema_version:'are.prepared-held-provider-response/v1',
    headers_sent:response.headersSent,peer_closed:closed,finished,completion_sent:false,authority_effect:'none'})});
}
const delay=ms=>new Promise(done=>setTimeout(done,ms));
async function until(read,reason,ms=30000){const end=Date.now()+ms;
  while(Date.now()<end){const value=await read();if(value)return value;await delay(25);}throw Error(reason);}
export async function runPreparedActiveInterrupt({start_turn,read_runtime,request_interrupt,observe_provider,wait_completed,
  thread_id,request_key,on_started,scope_probe=null}={}){
  if(scope_probe)await scope_probe.before_start();
  const started=await start_turn();const nativeId=started?.turn?.id;
  assert.ok(typeof nativeId==='string' && nativeId.length>0,'active-interrupt.actual-accepted-turn-required');on_started(nativeId);
  await until(()=>observe_provider()?.headers_sent,'active-interrupt.provider-entry-unobserved');
  const before=observe_provider();assert.ok(before.peer_closed===false && before.finished===false && before.completion_sent===false,
    'active-interrupt.live-provider-stream-required');
  const wrongThread=await request_interrupt('unowned-disposable-thread',nativeId);
  assert.ok(wrongThread.status===409 && wrongThread.response?.reason==='windows-client.thread-not-loaded',
    'active-interrupt.foreign-thread-refusal-required');
  const active=await read_runtime();
  assert.ok(active?.disposition==='active' && active.thread_id===thread_id && active.turn_id===nativeId,
    'active-interrupt.actual-active-runtime-required');
  const wrongTurn=await request_interrupt(thread_id,nativeId+':wrong');
  assert.ok(wrongTurn.status===409 && wrongTurn.response?.reason==='windows-client.turn-not-current',
    'active-interrupt.wrong-turn-refusal-required');
  if(scope_probe)await scope_probe.during_active(nativeId);
  assert.equal(observe_provider().peer_closed,false,'active-interrupt.refused-requests-must-not-cancel');
  const interrupted=await request_interrupt(thread_id,nativeId);
  assert.ok(interrupted.status===202 && interrupted.response?.ok===true,'active-interrupt.exact-request-acceptance-required');
  const completion=await wait_completed();assert.equal(completion?.turn_status,'interrupted','active-interrupt.native-interruption-required');
  await until(()=>observe_provider()?.peer_closed,'active-interrupt.provider-peer-not-closed',5000);
  const idle=await read_runtime();assert.equal(idle.disposition,'idle','active-interrupt.post-terminal-idle-required');
  if(scope_probe)await scope_probe.after_terminal(nativeId);
  return {thread_id,request_key,native_id:nativeId,active_runtime:active,idle_runtime:idle,
    wrong_thread:wrongThread,wrong_turn:wrongTurn,interrupt_response:interrupted,completion,provider:observe_provider()};
}
export function qualifyPreparedActiveInterrupt({observation,private_record,session,events,plan_proof,
  provider_requests,provider_entries,provider_frames,closure}={}){
  assert.ok(verifyQualifiedHistoryRecoveryRecord(private_record),'active-interrupt.private-owner-required');
  const o=observation;assert.ok(o?.active_runtime?.disposition==='active' && o.active_runtime.thread_id===o.thread_id
    && o.active_runtime.turn_id===o.native_id && o.idle_runtime?.disposition==='idle','active-interrupt.runtime-join-required');
  assert.ok(o.completion?.turn_status==='interrupted' && o.provider?.headers_sent===true && o.provider.peer_closed===true
    && o.provider.finished===false && o.provider.completion_sent===false,'active-interrupt.actual-provider-cancellation-required');
  assert.ok(o.wrong_thread?.status===409 && o.wrong_thread.response?.reason==='windows-client.thread-not-loaded'
    && o.wrong_turn?.status===409 && o.wrong_turn.response?.reason==='windows-client.turn-not-current'
    && o.interrupt_response?.status===202 && o.interrupt_response.response?.ok===true,'active-interrupt.scope-refusals-required');
  assert.equal(provider_requests,1,'active-interrupt.single-provider-entry-required');
  assert.ok(provider_entries?.length===1 && provider_entries[0].private_consumption_observed===true
    && provider_frames?.length===1,'active-interrupt.consumption-and-actual-frames-required');
  assert.ok(private_record.pending_turn===null && private_record.pending_acknowledgement===null
    && private_record.accepted_turns.length===1 && private_record.retired_turns.length===0
    && private_record.continuation_handoffs.length===0 && private_record.source_origins.length===0,
    'active-interrupt.no-unknown-intent-or-false-advancement');
  const accepted=private_record.accepted_turns[0];assert.ok(accepted.thread_id===o.thread_id && accepted.request_key===o.request_key
    && accepted.turn_id===o.native_id && accepted.prompt_admission?.status==='consumed','active-interrupt.exact-accepted-intent-required');
  const starts=session?.requests?.filter(row=>row.method==='turn/start'),interrupts=session?.requests?.filter(row=>row.method==='turn/interrupt');
  assert.ok(session?.consumer_id==='codex:human-chat' && starts?.length===1 && starts[0].request_key===o.request_key
    && interrupts?.length===1 && interrupts[0].request_key==='turn-interrupt:'+digestValue({method:'turn/interrupt',
      params:{threadId:o.thread_id,turnId:o.native_id}}) && interrupts[0].status==='complete' && !interrupts[0].response?.error,
    'active-interrupt.exact-journal-dispatch-required');
  assert.ok(events?.some(row=>row.event_kind==='host-observation' && row.content?.observation?.kind==='turn-completion-observed'
    && row.content.observation.thread_ref==='backend-thread:'+digestValue(o.thread_id)
    && row.content.observation.turn_ref===digestValue(o.native_id) && row.content.observation.turn_status==='interrupted'),
    'active-interrupt.durable-interrupted-terminal-required');
  assert.ok(plan_proof?.plans>=1,'active-interrupt.full-plan-required');
  assert.ok(closure?.root_birth_observed && !closure.observation_failed && closure.manager_exit_code===0
    && closure.manager_exit_signal===null && closure.observed_owned_processes_closed===true,
    'active-interrupt.observed-shutdown-required');
  return {schema_version:'are.prepared-native-active-interrupt/v1',ok:true,active_turn_verified:true,
    exact_interrupt_verified:true,foreign_thread_refused:true,wrong_turn_refused:true,native_terminal_status:'interrupted',
    provider_connection_aborted_before_cleanup:true,provider_completed_response_sent:false,no_extra_native_turn:true,
    no_automatic_goal_advancement:true,private_accepted_digest:digestValue(accepted),checkpointed_plan_verified:true,
    native_provider_frame_delivery_verified:true,local_fixture_provider_requests:1,external_model_calls:0,
    observed_process_closure:closure,complete_process_tree_qualified:false,semantic_objective_success:false,
    complete_product_qualified:false,authority_effect:'none'};
}
// Open Questions: cold interrupted-history rejoin,sustained resources and other
// supported cancellation/steering/compaction/OS/consumer tuples remain separate.
