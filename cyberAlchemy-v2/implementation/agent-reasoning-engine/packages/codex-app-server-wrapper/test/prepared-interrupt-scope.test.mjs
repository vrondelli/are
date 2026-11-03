import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {preparedInterruptScopeSelection,createPreparedInterruptScopeProbe} from '../scripts/prepared-interrupt-scope.mjs';
import {runPreparedActiveInterrupt} from '../scripts/prepared-active-interrupt.mjs';
import {createWindowsClientRecoveryState} from '../src/windows-client-recovery-state.mjs';
import {GATEWAY_CONNECTED_SCHEMA} from '../src/gateway.mjs';
import {digestValue} from '../src/canonical.mjs';

test('interrupt scope is exact default-off Linux only and cannot combine native modes',()=>{
  const args=['--prepared-interrupt-scope','--origin-associations','--history-recovery'];
  assert.equal(preparedInterruptScopeSelection([],'linux'),false);
  assert.equal(preparedInterruptScopeSelection(args,'linux'),true);
  for(const values of [args.slice(0,2),[...args,'--restart-recovery'],[...args,args[0]],
    ['--prepared-active-interrupt',...args],[...args].reverse()])
    assert.throws(()=>preparedInterruptScopeSelection(values,'linux'),/exact-selection/);
  for(const platform of ['win32','darwin'])assert.throws(()=>preparedInterruptScopeSelection(args,platform),/linux-only/);
});
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'are-interrupt-scope-unit-')),path=join(root,'state.json');
  const owner=createWindowsClientRecoveryState({path,consumer_id:'codex:human-chat',acknowledgement_phase:true,
    require_admission_rendezvous:true,connection_epoch_digest:'a'.repeat(64),assert_connection_current:()=>true,
    retirement_phase:true,read_turn_rejection:async()=>null,origin_association_phase:true,
    read_completed_objective:async()=>null,evaluate_source_route:()=>{throw Error('unused');},
    history_qualification_phase:true,create_history_owner:()=>{throw Error('unused');}});
  t.after(()=>{owner.close();rmSync(root,{recursive:true,force:true});});
  owner.bind_gateway({schema_version:GATEWAY_CONNECTED_SCHEMA,ok:true,consumer_id:'codex:human-chat',resumed:false,
    continuity:{resume_token:'offline-scope',resume_token_digest:digestValue('offline-scope')}});
  owner.record_thread('primary');owner.record_thread('other');
  // Actual private owner;runtime,journal and HTTP observations are explicit
  // OFFLINE fixtures,not evidence that native acceptance occurred.
  const f={owner,events:[],provider:0,active:false,calls:[],mutate:()=>{}};
  const options={thread_id:'primary',other_thread:{id:'other',turns:[]},
    read_runtime:async id=>({thread_id:id,disposition:f.active&&id==='primary'?'active':'idle',
      turn_id:f.active&&id==='primary'?'native':null}),
    read_state:()=>({private_record:JSON.parse(readFileSync(path,'utf8')),events:f.events}),provider_count:()=>f.provider,
    request_interrupt:async(id,turn)=>{f.calls.push({id,turn});const result={status:409,response:{ok:false,
      reason:'windows-client.turn-not-current',value:{thread_id:id,disposition:'idle'}}};f.mutate(result);return result;}};
  f.probe=createPreparedInterruptScopeProbe(options);f.options=options;return f;
}
test('real private pair and all three offline phases preserve private bytes and turn controls',async t=>{
  const f=fixture(t);await f.probe.before_start();
  f.events.push({event_kind:'dispatch-intent',content:{method:'turn/start'}});f.provider=1;f.active=true;
  await f.probe.during_active('native');
  f.events.push({event_kind:'dispatch-intent',content:{method:'turn/interrupt'}});f.active=false;
  await f.probe.after_terminal('native');const report=f.probe.finish();
  assert.deepEqual(report.refusals.map(row=>row.phase),['pre-intent','owned-cross-thread','post-terminal-replay']);
  assert.deepEqual(f.calls.map(row=>row.id),['primary','other','primary']);
  assert.ok(report.refusals.every(row=>row.before.private_record_digest===row.after.private_record_digest
    && row.before.turn_control_digest===row.after.turn_control_digest));
  assert.notEqual(report.thread_ref,report.other_thread_ref);assert.equal(report.whole_product_qualified,false);
});
for(const [name,change]of [
  ['accepted request',f=>f.mutate=r=>{r.status=202;}],
  ['unowned-thread refusal masquerading as owned isolation',f=>f.mutate=r=>{r.response.reason='windows-client.thread-not-loaded';}],
  ['wrong thread identity',f=>f.mutate=r=>{r.response.value.thread_id='foreign';}],
  ['active target',f=>f.mutate=r=>{r.response.value.disposition='active';}],
  ['private mutation',f=>f.mutate=()=>f.owner.record_thread('unexpected')],
  ['hidden interrupt dispatch',f=>f.mutate=()=>f.events.push({event_kind:'dispatch-intent',content:{method:'turn/interrupt'}})],
  ['hidden provider entry',f=>f.mutate=()=>{f.provider++;}],
  ['preexisting start',f=>f.events.push({event_kind:'dispatch-intent',content:{method:'turn/start'}})],
])test('scope probe rejects '+name,async t=>{
  const f=fixture(t);change(f);await assert.rejects(f.probe.before_start(),/interrupt-scope/);
});
test('partial phases,phase replay,duplicate thread and nonempty second thread do not qualify',async t=>{
  const f=fixture(t);assert.throws(()=>f.probe.finish(),/complete-phases/);
  await assert.rejects(f.probe.after_terminal('native'),/phase-order/);
  await f.probe.before_start();await assert.rejects(f.probe.before_start(),/phase-order/);
  for(const thread of [{id:'primary',turns:[]},{id:'other',turns:[{}]},{}])
    assert.throws(()=>createPreparedInterruptScopeProbe({...f.options,other_thread:thread}),/distinct-created-empty-thread/);
});
test('existing active interrupt driver runs all optional scope checks in order without skipping its own guards',async()=>{
  const phases=[];let ended=false;
  const o=await runPreparedActiveInterrupt({thread_id:'primary',request_key:'request',on_started:()=>{},
    scope_probe:{before_start:async()=>{phases.push('before');},during_active:async()=>{phases.push('active');},
      after_terminal:async()=>{phases.push('after');}},
    start_turn:async()=>({turn:{id:'native'}}),observe_provider:()=>({headers_sent:true,peer_closed:ended,finished:false,completion_sent:false}),
    read_runtime:async()=>ended?{disposition:'idle'}:{disposition:'active',thread_id:'primary',turn_id:'native'},
    request_interrupt:async(id,turn)=>id==='primary'&&turn==='native'?{status:202,response:{ok:true}}:
      {status:409,response:{reason:id==='primary'?'windows-client.turn-not-current':'windows-client.thread-not-loaded'}},
    wait_completed:async()=>{ended=true;return{turn_status:'interrupted'};}});
  assert.deepEqual(phases,['before','active','after']);assert.equal(o.completion.turn_status,'interrupted');
});
