import assert from 'node:assert/strict';
import test from 'node:test';
import {digestValue} from '../src/canonical.mjs';
import {verifyAcceptedTurnInHostHistory,knownTerminalAgreesWithNativeHistory} from '../src/host-turn-reconciliation.mjs';
const hash=x=>digestValue(x);
const request={method:'turn/start',status:'complete',request_key:'original',binding_digest:hash('binding'),thread_ref:'backend-thread:'+hash('owned')};
const acceptance={kind:'turn-start-accepted',thread_ref:request.thread_ref,turn_ref:hash('native'),request_key_digest:hash('original'),request_digest:request.binding_digest};
const current=verifyAcceptedTurnInHostHistory({request,acceptance,response:{result:{thread:{id:'owned',turns:[{id:'native',status:'completed',items:[]}]}}}}).observation;
const seal=m=>({...m,observation_digest:digestValue(m)});
const complete=changes=>seal({kind:'turn-completion-observed',thread_ref:request.thread_ref,turn_ref:acceptance.turn_ref,
  request_key_digest:acceptance.request_key_digest,request_digest:acceptance.request_digest,event_digest:hash('native completion'),turn_status:'completed',...changes});
test('fresh full native history independently joins an exact durable completion without requiring a prior read',()=>{
  assert.equal(knownTerminalAgreesWithNativeHistory([complete()],acceptance,current),true);
  assert.equal(knownTerminalAgreesWithNativeHistory([current],acceptance,current),true);
});
for(const [name,rows,now] of [
  ['no terminal',[],current], ['foreign thread',[complete({thread_ref:'backend-thread:'+hash('foreign')})],current],
  ['foreign turn',[complete({turn_ref:hash('foreign')})],current],
  ['foreign request',[complete({request_key_digest:hash('other')})],current],
  ['changed binding',[complete({request_digest:hash('other')})],current],
  ['conflicting completion',[complete({turn_status:'failed'})],current],
  ['active only',[complete({turn_status:'inProgress'})],current],
  ['resealed conflict beside valid',[complete(),complete({turn_status:'interrupted'})],current],
  ['unsealed completion',[{...complete(),event_digest:hash('changed')}],current],
  ['unverified current kind',[complete()],{...current,kind:'turn-completion-observed'}],
  ['active current',[complete()],{...current,turn_status:'inProgress'}],
])test('known terminal/history refuses '+name,()=>assert.equal(knownTerminalAgreesWithNativeHistory(rows,acceptance,now),false));
