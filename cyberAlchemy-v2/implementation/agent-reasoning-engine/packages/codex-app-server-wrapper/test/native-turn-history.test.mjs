import assert from 'node:assert/strict';
import test from 'node:test';
import {digestValue} from '../src/canonical.mjs';
import {materializeNativeAcknowledgement,validNativeAcknowledgement} from '../src/native-acknowledgement-contract.mjs';
import {materializeNativeDispatchProvenance} from '../src/native-dispatch-provenance.mjs';
import {GATEWAY_NATIVE_TURN_HISTORY_GET,validNativeTurnHistoryQuery,validNativeTurnHistory,
  materializeNativeTurnHistory,nativeTurnHistoryMatches,createGatewayNativeTurnHistoryReader} from '../src/native-turn-history.mjs';
const threadRef=`backend-thread:${digestValue('thread-a')}`,hash=c=>c.repeat(64);
const receiptMaterial={schema_version:'are.codex-model-entry-receipt/v1',source:'direct',thread_ref:threadRef,
  request_binding_digest:hash('a'),route_id:'CA2-ROUTE-IMPLEMENT',plan_context_digest:null,authority_effect:'none'};
for(const key of ['forwarded_message_digest','objective_resolution_digest','objective_state_digest','objective_id_digest',
  'requirement_continuity_digest','route_decision_digest','context_envelope_digest','semantic_state_digest','reasoning_checkpoint_digest'])
  receiptMaterial[key]=hash('e');
const acceptance={kind:'turn-start-accepted',thread_ref:threadRef,turn_ref:digestValue('turn-a'),
  request_key_digest:digestValue('request-a'),request_digest:hash('a'),response_digest:hash('f')};
const original=materializeNativeAcknowledgement({thread_id:'thread-a',request_key:'request-a',native_turn_id:'turn-a',
  prompt_sha256:hash('b'),request_binding_digest:hash('a'),connection_epoch_digest:hash('c'),
  host_observation:{...acceptance,observation_digest:digestValue(acceptance)},
  model_entry_receipt:{...receiptMaterial,receipt_digest:digestValue(receiptMaterial)}});
const provenance=materializeNativeDispatchProvenance({consumer_id:'codex:human-chat',thread_ref:threadRef,
  request_key_digest:digestValue('request-a'),request_binding_digest:hash('a'),connection_epoch_digest:hash('c'),
  dispatch_sequence:1,dispatch_ordinal:1});
const nativeHistory={kind:'turn-history-verified',thread_ref:threadRef,turn_ref:acceptance.turn_ref,
  request_key_digest:acceptance.request_key_digest,request_digest:hash('a'),history_response_digest:hash('f'),turn_status:'completed'};
const fields={original_acknowledgement:original,dispatch_provenance:provenance,
  current_native_history:{...nativeHistory,observation_digest:digestValue(nativeHistory)},
  current_connection_epoch_digest:hash('d'),session_snapshot_digest:hash('f'),latest_thread_dispatch_ordinal:2};
const query={threadId:'thread-a',requestKey:'request-a',nativeTurnId:'turn-a',requestBindingDigest:hash('a'),promptSha256:hash('b'),
  connectionEpochDigest:hash('c'),acknowledgementDigest:original.acknowledgement_digest,currentConnectionEpochDigest:hash('d')};
const proof=()=>materializeNativeTurnHistory(fields);
test('historical accepted proof binds original ACK and terminal native capture, never live admission',()=>{
  const p=proof();assert.equal(validNativeTurnHistory(p),true);assert.equal(nativeTurnHistoryMatches(p,query),true);
  assert.equal(validNativeAcknowledgement(p),false);assert.equal(p.historical,true);assert.equal(p.authority_effect,'none');
  assert.ok(Object.isFrozen(p));assert.ok(Object.isFrozen(p.current_native_history));
});
for(const change of [{historical:false},{authority_effect:'approve'},{snapshot_phase:'current'},
  {current_connection_epoch_digest:new String(hash('d'))},{session_snapshot_digest:'missing'},
  {latest_thread_dispatch_ordinal:0},{latest_thread_dispatch_ordinal:Number.MAX_SAFE_INTEGER+1},{extra:true}])
test(`historical native validator refuses resealed ${Object.keys(change)[0]}`,()=>{
  const {history_digest,...material}=proof(),next={...material,...change};let seal=hash('0');
  try{seal=digestValue(next);}catch{}assert.equal(validNativeTurnHistory({...next,history_digest:seal}),false);
});
for(const change of [{turn_status:'inProgress'},{turn_ref:hash('0')},{request_digest:hash('0')}])
test(`historical native validator refuses sealed foreign or active observation ${Object.keys(change)[0]}`,()=>{
  const h={...nativeHistory,...change};assert.throws(()=>materializeNativeTurnHistory({...fields,
    current_native_history:{...h,observation_digest:digestValue(h)}}),/invalid/);
});
test('original and current tuple changes cannot borrow a valid historical native proof',()=>{
  for(const key of Object.keys(query))assert.equal(nativeTurnHistoryMatches(proof(),{...query,[key]:key.endsWith('Id')
    || key==='requestKey'?'foreign':hash('0')}),false);
  assert.equal(validNativeTurnHistoryQuery({...query,extra:true}),false);
  assert.equal(validNativeTurnHistoryQuery({...query,nativeTurnId:' spaced '}),false);
});
test('nested accessors and boxed values refuse before older leaf validation or materialization',()=>{
  let reads=0;const r={...original.model_entry_receipt};Object.defineProperty(r,'source',{get(){reads++;return 'direct';}});
  const a={...original,model_entry_receipt:r};assert.equal(validNativeTurnHistory({...proof(),original_acknowledgement:a}),false);
  assert.throws(()=>materializeNativeTurnHistory({...fields,original_acknowledgement:a}),/invalid/);assert.equal(reads,0);
});
test('fixed current RPC reader binds method/epoch/result and refuses await-time loss',async()=>{
  let state={closed:false,transport:{connected:true}},during=()=>{},calls=0;
  const rpc={inspect:()=>state,request:async(method,q)=>{calls++;assert.equal(method,GATEWAY_NATIVE_TURN_HISTORY_GET);
    assert.deepEqual(q,query);assert.ok(Object.isFrozen(q));during();return proof();}};
  const read=createGatewayNativeTurnHistoryReader({rpc_client:rpc,current_connection_epoch_digest:hash('d')});
  assert.equal(validNativeTurnHistory(await read(query)),true);
  await assert.rejects(read({...query,currentConnectionEpochDigest:hash('0')}),/unverified/);assert.equal(calls,1);
  during=()=>{state={closed:false,transport:{connected:false}};};await assert.rejects(read(query),/unavailable/);
});
test('fixed native history reader rejects a valid but foreign result and refuses before dispatch when disconnected',async()=>{
  let calls=0,state={closed:false,transport:{connected:true}};
  const rpc={inspect:()=>state,request:async()=>{calls++;return materializeNativeTurnHistory({...fields,current_connection_epoch_digest:hash('0')});}};
  const read=createGatewayNativeTurnHistoryReader({rpc_client:rpc,current_connection_epoch_digest:hash('d')});
  await assert.rejects(read(query),/unverified/);state={closed:true,transport:{connected:false}};
  await assert.rejects(read(query),/unavailable/);assert.equal(calls,1);
});
// These are shape/correlation fixtures, not actual owner/native qualification.
// Open Questions: actual source/native/staged batch and private requalification.
