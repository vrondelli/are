// DEFAULT-OFF native fixture composition,not a second turn controller.
import assert from 'node:assert/strict';
import {digestValue} from '../src/canonical.mjs';
import {verifyQualifiedHistoryRecoveryRecord} from '../src/windows-client-recovery-state.mjs';

export function preparedInterruptScopeSelection(args,platform=process.platform){
  if(!args?.includes('--prepared-interrupt-scope'))return false;
  assert.deepEqual(args,['--prepared-interrupt-scope','--origin-associations','--history-recovery'],
    'interrupt-scope.exact-selection-required');
  assert.equal(platform,'linux','interrupt-scope.linux-only');return true;
}
const phases=['pre-intent','owned-cross-thread','post-terminal-replay'];
const controlMethods=['turn/start','turn/interrupt','turn/steer'];
function stateProof(state,threadId,otherId){
  const record=state?.private_record;
  assert.ok(verifyQualifiedHistoryRecoveryRecord(record),'interrupt-scope.actual-private-owner-required');
  assert.ok(record.thread_ids.includes(threadId) && record.thread_ids.includes(otherId),
    'interrupt-scope.both-threads-must-be-owned');
  assert.ok(Array.isArray(state.events),'interrupt-scope.journal-required');
  const controls=state.events.filter(row=>row.event_kind==='dispatch-intent' && controlMethods.includes(row.content?.method));
  return {private_record_digest:record.record_digest,turn_control_digest:digestValue(controls),
    start_dispatches:controls.filter(row=>row.content.method==='turn/start').length,
    interrupt_dispatches:controls.filter(row=>row.content.method==='turn/interrupt').length,
    steer_dispatches:controls.filter(row=>row.content.method==='turn/steer').length};
}
export function createPreparedInterruptScopeProbe({thread_id,other_thread,read_runtime,request_interrupt,
  read_state,provider_count}={}){
  assert.ok(typeof thread_id==='string' && thread_id.length>0 && typeof other_thread?.id==='string'
    && other_thread.id.length>0 && other_thread.id!==thread_id
    && Array.isArray(other_thread.turns) && other_thread.turns.length===0,
    'interrupt-scope.distinct-created-empty-thread-required');
  assert.ok([read_runtime,request_interrupt,read_state,provider_count].every(fn=>typeof fn==='function'),
    'interrupt-scope.actual-owner-readers-required');
  const otherId=other_thread.id,rows=[];
  async function refuse(phase,target,turn,expectedStarts,expectedInterrupts,expectedProviders){
    assert.equal(phase,phases[rows.length],'interrupt-scope.phase-order-required');
    const before=stateProof(await read_state(),thread_id,otherId);
    assert.equal(before.start_dispatches,expectedStarts,'interrupt-scope.original-start-count');
    assert.equal(before.interrupt_dispatches,expectedInterrupts,'interrupt-scope.original-interrupt-count');
    assert.equal(before.steer_dispatches,0,'interrupt-scope.no-steering');
    assert.equal(provider_count(),expectedProviders,'interrupt-scope.provider-count-required');
    const response=await request_interrupt(target,turn);
    assert.ok(response?.status===409 && response.response?.ok===false
      && response.response.reason==='windows-client.turn-not-current'
      && response.response.value?.thread_id===target && response.response.value.disposition!=='active',
      'interrupt-scope.exact-owned-noncurrent-refusal-required');
    const after=stateProof(await read_state(),thread_id,otherId);
    assert.deepEqual(after,before,'interrupt-scope.refusal-mutated-private-or-turn-controls');
    assert.equal(provider_count(),expectedProviders,'interrupt-scope.refusal-entered-provider');
    rows.push({phase,target_thread_ref:digestValue(target),turn_ref:digestValue(turn),status:response.status,
      reason:response.response.reason,runtime_disposition:response.response.value.disposition,
      before,after,provider_requests:expectedProviders});
  }
  return Object.freeze({
    before_start:()=>refuse(phases[0],thread_id,'unaccepted-disposable-turn',0,0,0),
    during_active:async nativeId=>{
      const active=await read_runtime(thread_id);
      assert.ok(active?.thread_id===thread_id && active.disposition==='active' && active.turn_id===nativeId,
        'interrupt-scope.original-live-turn-required');
      await refuse(phases[1],otherId,nativeId,1,0,1);
      const after=await read_runtime(thread_id);
      assert.ok(after?.thread_id===thread_id && after.disposition==='active' && after.turn_id===nativeId,
        'interrupt-scope.cross-thread-changed-original-runtime');
    },
    after_terminal:nativeId=>refuse(phases[2],thread_id,nativeId,1,1,1),
    finish:()=>{
      assert.deepEqual(rows.map(row=>row.phase),phases,'interrupt-scope.complete-phases-required');
      return {schema_version:'are.prepared-interrupt-scope/v1',ok:true,
        thread_ref:digestValue(thread_id),other_thread_ref:digestValue(otherId),refusals:rows,
        actual_owned_thread_pair:true,no_extra_turn_control_dispatch:true,no_refusal_private_mutation:true,
        whole_product_qualified:false,authority_effect:'none'};
    },
  });
}
// Open Questions: other advertised transitions,consumer/OS/resource and installed
// acceptance remain with the full finishing DAG;this fixture grants no effects.
