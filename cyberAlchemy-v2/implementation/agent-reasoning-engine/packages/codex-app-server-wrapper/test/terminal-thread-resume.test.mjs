import test from 'node:test';import assert from 'node:assert/strict';
import {digestValue} from '../src/canonical.mjs';
import {materializeNativeDispatchProvenance} from '../src/native-dispatch-provenance.mjs';
import {validTerminalThreadResumeParams,isKnownTerminalThreadResume,verifyTerminalResumeHistory} from '../src/terminal-thread-resume.mjs';
const hash=c=>c.repeat(64),threadId='owned',threadRef='backend-thread:'+digestValue(threadId);
function fixture(status='completed'){
  const response={id:'client',result:{thread:{id:threadId}}},a={request_key:'creation',request_digest:hash('b'),thread_id:threadId,response_digest:hash('c')};
  const creation={method:'thread/start',request_key:a.request_key,binding_digest:a.request_digest,status:'complete',generated:false,
    creation_acceptance:{...a,acceptance_digest:digestValue(a)},response,response_digest:digestValue(response)};
  const material={schema_version:'are.codex-model-entry-receipt/v1',source:'direct',thread_ref:threadRef,
    request_binding_digest:hash('d'),route_id:'CA2-ROUTE-IMPLEMENT',plan_context_digest:null,authority_effect:'none'};
  for(const k of ['forwarded_message_digest','objective_resolution_digest','objective_state_digest','objective_id_digest','requirement_continuity_digest',
    'route_decision_digest','context_envelope_digest','semantic_state_digest','reasoning_checkpoint_digest'])material[k]=hash('e');
  const receipt={...material,receipt_digest:digestValue(material)};
  const turnResponse={id:'native-client',result:{turn:{id:'native'}}},turn={method:'turn/start',request_key:'original',binding_digest:hash('d'),
    thread_ref:threadRef,status:'complete',generated:false,model_entry_proof:{receipt},response:turnResponse,response_digest:digestValue(turnResponse)};
  turn.native_dispatch_provenance=materializeNativeDispatchProvenance({consumer_id:'codex:human-chat',thread_ref:threadRef,
    request_key_digest:digestValue(turn.request_key),request_binding_digest:turn.binding_digest,connection_epoch_digest:hash('f'),dispatch_sequence:1,dispatch_ordinal:1});
  const os={kind:'turn-start-accepted',thread_ref:threadRef,turn_ref:digestValue('native'),request_key_digest:digestValue('original'),request_digest:hash('d'),response_digest:turn.response_digest};
  const terminal={kind:'turn-completion-observed',thread_ref:threadRef,turn_ref:os.turn_ref,request_key_digest:os.request_key_digest,request_digest:os.request_digest,turn_status:status,event_digest:hash('a')};
  const observations=[{...os,observation_digest:digestValue(os)},{...terminal,observation_digest:digestValue(terminal)}];
  const p={threadId,approvalPolicy:'on-request',sandbox:'read-only',excludeTurns:true};
  const resumeResponse={id:'resume',result:{thread:{id:threadId,turns:[],status:{type:'idle'}}}},resume={method:'thread/resume',request_key:'resume',
    thread_ref:threadRef,binding_digest:digestValue({method:'thread/resume',params:p}),status:'complete',generated:false,response:resumeResponse,response_digest:digestValue(resumeResponse)};
  const session={consumer_id:'codex:human-chat',backend_adapter_id:'codex-app-server/v1',lane:'interaction-bound',status:'active',fault:null,
    pending_history_audits:[],requests:[creation,turn,resume],host_observations:observations};
  const history={thread:{id:threadId,status:{type:'notLoaded'},turns:[{id:'native',status,items:[]}]}};
  const cp={schema_version:'are.codex-historical-turn-checkpoint/v1',thread_id:threadId,turn_id:'native',request_binding_digest:turn.binding_digest,
    model_entry_receipt_digest:receipt.receipt_digest,historical:true,authority_effect:'none'};
  return {session,history,resume,p,wrapper:{historicalOwnedTurnCheckpoint:()=>({...cp,checkpoint_digest:digestValue(cp)})}};
}
test('terminal Resume is closed metadata-only read-only shape, not zero-turn proof',()=>{
  const f=fixture();assert.equal(validTerminalThreadResumeParams(f.p),true);
  for(const p of [{...f.p,excludeTurns:false},{...f.p,extra:true},{...f.p,sandbox:'workspace-write'},
    {...f.p,approvalPolicy:'untrusted'},{...f.p,threadId:' owned'}])assert.equal(validTerminalThreadResumeParams(p),false);
  let called=0;const p={...f.p};Object.defineProperty(p,'threadId',{get(){called++;return threadId;}});
  assert.equal(validTerminalThreadResumeParams(p),false);assert.equal(called,0);
});
test('known metadata Resume joins original creation, accepted receipt and bound terminal; full history remains separate',()=>{
  const f=fixture();assert.equal(isKnownTerminalThreadResume(f.resume,f.session.requests,f.session.host_observations),true);
  assert.equal(verifyTerminalResumeHistory(f.session,threadId,f.resume.response.result,f.wrapper),false);
  assert.equal(isKnownTerminalThreadResume(f.resume,f.session.requests,[f.session.host_observations[0]]),false);
});
for(const patch of [{status:'outcome-unknown'},{generated:true},{thread_ref:'backend-thread:'+hash('a')},
  {binding_digest:hash('a')},{response_digest:hash('b')},{response:{error:{code:-1}}}])
test('known terminal metadata refuses '+JSON.stringify(patch),()=>{
  const f=fixture();assert.equal(isKnownTerminalThreadResume({...f.resume,...patch},f.session.requests,f.session.host_observations),false);
});
for(const status of ['completed','failed','interrupted'])test('full current native '+status+' history joins exact source checkpoint',()=>{
  const f=fixture(status);assert.equal(verifyTerminalResumeHistory(f.session,threadId,f.history,f.wrapper),true);
});
for(const change of ['foreign','active','missing','extra','duplicate','unsettled','receipt','checkpoint','status-conflict','audit','accessor','acceptance-seal'])
test('current terminal history refuses '+change,()=>{
  const f=fixture();let called=0;
  if(change==='foreign')f.history.thread.id='foreign';
  if(change==='active')f.history.thread.status.type='active';
  if(change==='missing')f.history.thread.turns=[];
  if(change==='extra')f.history.thread.turns.push({id:'unowned',status:'completed'});
  if(change==='duplicate')f.history.thread.turns.push(f.history.thread.turns[0]);
  if(change==='unsettled')f.session.requests[1].status='pending';
  if(change==='receipt')f.session.requests[1].model_entry_proof.receipt.receipt_digest=hash('0');
  if(change==='checkpoint')f.wrapper.historicalOwnedTurnCheckpoint=()=>({authority_effect:'approve'});
  if(change==='status-conflict')f.history.thread.turns[0].status='failed';
  if(change==='audit')f.session.pending_history_audits.push({pending:true});
  if(change==='acceptance-seal')f.session.host_observations[0].observation_digest=hash('0');
  if(change==='accessor')Object.defineProperty(f.history.thread,'turns',{get(){called++;return [];}});
  assert.equal(verifyTerminalResumeHistory(f.session,threadId,f.history,f.wrapper),false);assert.equal(called,0);
});
test('known terminal metadata cannot join an unsealed original acceptance',()=>{
  const f=fixture();f.session.host_observations[0].observation_digest=hash('0');
  assert.equal(isKnownTerminalThreadResume(f.resume,f.session.requests,f.session.host_observations),false);
});
