import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {digestValue} from '../src/canonical.mjs';
import {materializeNativeDispatchProvenance} from '../src/native-dispatch-provenance.mjs';
import {materializeTurnRejectionProof,validTurnRejectionProof,createGatewayTurnRejectionReader} from '../src/turn-rejection-proof.mjs';
import {createFileGatewaySessionStore,createMemoryGatewaySessionStore,isOpenDurableHistoryJournal} from '../src/gateway-session-store.mjs';
import {GATEWAY_TURN_REJECTION_HISTORY_GET,validTurnRejectionHistoryQuery,validTurnRejectionHistory,
  materializeTurnRejectionHistory,turnRejectionHistoryMatches,createGatewayTurnRejectionHistoryReader} from '../src/turn-rejection-history.mjs';
const original=materializeTurnRejectionProof({consumer_id:'codex:human-chat',thread_id:'thread-a',request_key:'request-a',
  request_binding_digest:'a'.repeat(64),connection_epoch_digest:'b'.repeat(64),response_digest:'c'.repeat(64),response_error_digest:'d'.repeat(64)});
const provenance=materializeNativeDispatchProvenance({consumer_id:original.consumer_id,thread_ref:`backend-thread:${digestValue(original.thread_id)}`,
  request_key_digest:digestValue(original.request_key),request_binding_digest:original.request_binding_digest,
  connection_epoch_digest:original.connection_epoch_digest,dispatch_sequence:3,dispatch_ordinal:1});
const query={threadId:original.thread_id,requestKey:original.request_key,requestBindingDigest:original.request_binding_digest,
  connectionEpochDigest:original.connection_epoch_digest,responseErrorDigest:original.response_error_digest,
  currentConnectionEpochDigest:'e'.repeat(64),rejectionDigest:original.rejection_digest};
const fields={original_rejection:original,dispatch_provenance:provenance,current_connection_epoch_digest:query.currentConnectionEpochDigest,
  session_snapshot_digest:'f'.repeat(64),latest_thread_dispatch_ordinal:2};
const proof=()=>materializeTurnRejectionHistory(fields);
test('historical proof is closed/frozen and binds original outcome, provenance and different current epoch without live admission',()=>{
  const p=proof();assert.equal(validTurnRejectionHistoryQuery(query),true);assert.equal(validTurnRejectionHistory(p),true);
  assert.equal(turnRejectionHistoryMatches(p,query),true);assert.equal(validTurnRejectionProof(p),false);
  assert.ok(Object.isFrozen(p));assert.ok(Object.isFrozen(p.dispatch_provenance));assert.ok(Object.isFrozen(p.original_rejection));
  assert.equal(p.native_dispatched,false);assert.equal(p.historical,true);assert.equal(p.authority_effect,'none');
  assert.equal(p.latest_thread_dispatch_ordinal,2,'later known attempt is factual history, not newest/fresh admission');
});
for(const change of [{historical:false},{native_dispatched:true},{authority_effect:'approve'},{snapshot_phase:'post-response-current'},{extension:true},
  {current_connection_epoch_digest:new String('e'.repeat(64))},{session_snapshot_digest:'no'},{latest_thread_dispatch_ordinal:0},
  {latest_thread_dispatch_ordinal:Number.MAX_SAFE_INTEGER+1},{dispatch_provenance:{...provenance,dispatch_ordinal:9}}])
test(`historical validator refuses resealed change ${Object.keys(change)[0]}`,()=>{
  const {history_digest,...material}=proof(),next={...material,...change};let seal='0'.repeat(64);
  try{seal=digestValue(next);}catch{/* Non-JSON boxed values cannot be sealed. */}
  assert.equal(validTurnRejectionHistory({...next,history_digest:seal}),false);
});
test('correctly resealed changed nested rejection cannot borrow original dispatch provenance',()=>{
  const {rejection_digest,...material}=original;
  const altered=materializeTurnRejectionProof({...material,request_key:'other'});
  assert.throws(()=>materializeTurnRejectionHistory({...fields,original_rejection:altered}),/invalid/);
});
test('query correlation refuses changed original and current identities even when shape remains valid',()=>{
  for(const field of ['threadId','requestKey','requestBindingDigest','connectionEpochDigest','responseErrorDigest',
    'currentConnectionEpochDigest','rejectionDigest']) {
    const altered={...query,[field]:['threadId','requestKey'].includes(field)?'different':'0'.repeat(64)};
    assert.equal(turnRejectionHistoryMatches(proof(),altered),false);
  }
  for(const altered of [{...query,extension:true},{...query,threadId:' x '},{...query,rejectionDigest:new String('a'.repeat(64))}])
    assert.equal(validTurnRejectionHistoryQuery(altered),false);
});
test('validators and materializer refuse nested getters without invoking them',()=>{
  let reads=0;const p={...proof()};Object.defineProperty(p,'historical',{get(){reads++;return true;}});
  assert.equal(validTurnRejectionHistory(p),false);
  const r={...original};Object.defineProperty(r,'thread_id',{get(){reads++;return 'thread-a';}});
  assert.throws(()=>materializeTurnRejectionHistory({...fields,original_rejection:r}),/invalid/);
  const q={...query};Object.defineProperty(q,'currentConnectionEpochDigest',{get(){reads++;return 'e'.repeat(64);}});
  assert.equal(validTurnRejectionHistoryQuery(q),false);assert.equal(reads,0);
});
test('fixed current-RPC history reader uses only history GET and rechecks connection across await',async()=>{
  let state={closed:false,transport:{connected:true}},during=()=>{},calls=0;
  const rpc={inspect:()=>state,request:async(method,q)=>{calls++;assert.equal(method,GATEWAY_TURN_REJECTION_HISTORY_GET);
    assert.ok(Object.isFrozen(q));assert.deepEqual(q,query);during();return proof();}};
  const read=createGatewayTurnRejectionHistoryReader({rpc_client:rpc,current_connection_epoch_digest:query.currentConnectionEpochDigest});
  assert.equal(validTurnRejectionHistory(await read(query)),true);
  await assert.rejects(read({...query,currentConnectionEpochDigest:'0'.repeat(64)}),/unverified/);assert.equal(calls,1);
  during=()=>{state={closed:false,transport:{connected:false}};};await assert.rejects(read(query),/unavailable/);
  await assert.rejects(read(query),/unavailable/);assert.equal(calls,2);
});
test('fixed reader refuses a valid but foreign history and the live reader refuses historical results',async()=>{
  const foreign=materializeTurnRejectionHistory({...fields,current_connection_epoch_digest:'0'.repeat(64)});
  const rpc={inspect:()=>({closed:false,transport:{connected:true}}),request:async()=>foreign};
  const read=createGatewayTurnRejectionHistoryReader({rpc_client:rpc,current_connection_epoch_digest:query.currentConnectionEpochDigest});
  await assert.rejects(read(query),/unverified/);
  const live=createGatewayTurnRejectionReader({rpc_client:{...rpc,request:async()=>proof()},connection_epoch_digest:original.connection_epoch_digest});
  const {currentConnectionEpochDigest,rejectionDigest,...liveQuery}=query;await assert.rejects(live(liveQuery),/unverified/);
});
test('history durability identity belongs only to the actual open POSIX file owner, not memory or claimed labels',t=>{
  const directory=mkdtempSync(join(tmpdir(),'are-history-journal-')),file=createFileGatewaySessionStore({path:join(directory,'journal.jsonl')});
  t.after(()=>{file.close();rmSync(directory,{recursive:true,force:true});});
  const memory=createMemoryGatewaySessionStore();assert.equal(isOpenDurableHistoryJournal(memory),false);
  assert.equal(isOpenDurableHistoryJournal({...file}),false);
  assert.equal(isOpenDurableHistoryJournal({...memory,inspect:()=>({durability:'append-only-file-fsync'})}),false);
  assert.equal(isOpenDurableHistoryJournal(file),process.platform!=='win32');file.close();
  assert.equal(isOpenDurableHistoryJournal(file),false);memory.close();
});
// Open Questions: actual gateway/native acceptance and staged history, private
// requalification/currentness remain R.2/R.3; shape tests grant no effects.
