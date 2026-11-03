import assert from 'node:assert/strict';import test from 'node:test';
import {digestValue} from '../src/canonical.mjs';
import {materializeNativeDispatchProvenance} from '../src/native-dispatch-provenance.mjs';
import {isKnownTerminalTurnInterrupt} from '../src/terminal-turn-interrupt.mjs';
const hash=c=>c.repeat(64),thread='owned',ref='backend-thread:'+digestValue(thread);
function fixture(){
  const material={schema_version:'are.codex-model-entry-receipt/v1',source:'direct',thread_ref:ref,
    request_binding_digest:hash('a'),route_id:'CA2-ROUTE-IMPLEMENT',plan_context_digest:null,authority_effect:'none'};
  for(const key of ['forwarded_message_digest','objective_resolution_digest','objective_state_digest','objective_id_digest','requirement_continuity_digest',
    'route_decision_digest','context_envelope_digest','semantic_state_digest','reasoning_checkpoint_digest'])material[key]=hash('b');
  const receipt={...material,receipt_digest:digestValue(material)},response={id:'client',result:{turn:{id:'native'}}};
  const request={method:'turn/start',request_key:'original',binding_digest:hash('a'),thread_ref:ref,status:'complete',generated:false,
    model_entry_proof:{receipt},response,response_digest:digestValue(response)};
  request.native_dispatch_provenance=materializeNativeDispatchProvenance({consumer_id:'codex:human-chat',thread_ref:ref,request_key_digest:digestValue('original'),
    request_binding_digest:hash('a'),connection_epoch_digest:hash('c'),dispatch_sequence:1,dispatch_ordinal:1});
  const binding=digestValue({method:'turn/interrupt',params:{threadId:thread,turnId:'native'}}),controlResponse={id:'control',result:{}};
  const control={method:'turn/interrupt',thread_ref:ref,request_key:'turn-interrupt:'+binding,binding_digest:binding,status:'complete',generated:false,
    response:controlResponse,response_digest:digestValue(controlResponse)};
  const acceptance={kind:'turn-start-accepted',thread_ref:ref,turn_ref:digestValue('native'),request_key_digest:digestValue('original'),
    request_digest:request.binding_digest,response_digest:digestValue({...response,id:'are-gateway:codex:human-chat:1'})};
  const terminal={kind:'turn-completion-observed',thread_ref:ref,turn_ref:acceptance.turn_ref,request_key_digest:acceptance.request_key_digest,
    request_digest:request.binding_digest,turn_status:'interrupted',event_digest:hash('d')};
  const seal=value=>{const {observation_digest,...material}=value;return {...material,observation_digest:digestValue(material)};};
  return {control,requests:[request,control],observations:[seal(acceptance),seal(terminal)],threads:[thread],seal};
}
const qualifies=f=>isKnownTerminalTurnInterrupt(f.control,f.requests,f.observations,f.threads);
test('known interrupt joins exact successful control,original dispatch/acceptance and interrupted terminal only',()=>{
  const f=fixture();assert.equal(qualifies(f),true);
  assert.notEqual(f.observations[0].response_digest,f.requests[0].response_digest,'upstream and client response IDs are distinct');
});
for(const fault of ['unknown','generated','errored','missing-result','extra-result','response-seal','method','control-thread','control-key','control-binding',
  'missing-thread','duplicate-thread','foreign-thread','original-generated','original-pending','original-response','original-receipt','provenance',
  'acceptance-seal','missing-acceptance','duplicate-acceptance','acceptance-request','missing-terminal','terminal-seal','terminal-binding',
  'completed','failed','active','conflicting-terminal','duplicate-original','getter','steer'])test('known interrupt refuses '+fault,()=>{
  const f=fixture();let invoked=0;
  if(fault==='unknown')f.control.status='outcome-unknown';if(fault==='generated')f.control.generated=true;
  if(fault==='errored')f.control.response.error={code:-1};if(fault==='missing-result')delete f.control.response.result;
  if(fault==='extra-result')f.control.response.result.unmodeled=true;if(fault==='response-seal')f.control.response_digest=hash('0');
  if(fault==='method' || fault==='steer')f.control.method='turn/steer';if(fault==='control-thread')f.control.thread_ref='backend-thread:'+hash('0');
  if(fault==='control-key')f.control.request_key='foreign';if(fault==='control-binding')f.control.binding_digest=hash('0');
  if(fault==='missing-thread')f.threads=[];if(fault==='duplicate-thread')f.threads.push(thread);if(fault==='foreign-thread')f.threads=['foreign'];
  if(fault==='original-generated')f.requests[0].generated=true;if(fault==='original-pending')f.requests[0].status='outcome-unknown';
  if(fault==='original-response')f.requests[0].response_digest=hash('0');if(fault==='original-receipt')f.requests[0].model_entry_proof.receipt.receipt_digest=hash('0');
  if(fault==='provenance')f.requests[0].native_dispatch_provenance={...f.requests[0].native_dispatch_provenance,provenance_digest:hash('0')};
  if(fault==='acceptance-seal')f.observations[0].observation_digest=hash('0');if(fault==='missing-acceptance')f.observations.shift();
  if(fault==='duplicate-acceptance')f.observations.push(f.observations[0]);
  if(fault==='acceptance-request')f.observations[0]=f.seal({...f.observations[0],request_digest:hash('0')});
  if(fault==='missing-terminal')f.observations.pop();if(fault==='terminal-seal')f.observations[1].observation_digest=hash('0');
  if(fault==='terminal-binding')f.observations[1]=f.seal({...f.observations[1],request_key_digest:hash('0')});
  if(['completed','failed','active'].includes(fault)){const {observation_digest,...material}=f.observations[1];
    f.observations[1]=f.seal({...material,turn_status:fault==='active'?'inProgress':fault});}
  if(fault==='conflicting-terminal'){const {observation_digest,...material}=f.observations[1];f.observations.push(f.seal({...material,turn_status:'completed'}));}
  if(fault==='duplicate-original')f.requests.push(f.requests[0]);
  if(fault==='getter')Object.defineProperty(f.control,'method',{get(){invoked++;return 'turn/interrupt';}});
  assert.equal(qualifies(f),false);assert.equal(invoked,0);
});
test('older active history may precede exact interrupted completion,but a conflicting terminal cannot',()=>{
  const f=fixture(),{observation_digest,...material}=f.observations[1];
  f.observations.push(f.seal({...material,kind:'turn-history-verified',turn_status:'inProgress'}));assert.equal(qualifies(f),true);
});
// Open Questions: this integrity predicate alone cannot admit recovery. Native,
// private,semantic/source/connection owners still have to complete their joins.
