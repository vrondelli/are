import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {digestValue} from '../src/canonical.mjs';
import {materializeNativeDispatchProvenance,validNativeDispatchProvenance,nativeDispatchProvenanceMatches} from '../src/native-dispatch-provenance.mjs';
import {createFileGatewaySessionStore,createMemoryGatewaySessionStore} from '../src/gateway-session-store.mjs';
const consumer='codex:human-chat',backend='codex-app-server/v1',lane='interaction-bound';
const thread='backend-thread:'+'a'.repeat(64);
const request=(key='z-first')=>({request_key:key,method:'turn/start',binding_digest:'b'.repeat(64),thread_ref:thread});
const provenance=(row=request(),ordinal=1,epoch='c'.repeat(64),sequence=1)=>materializeNativeDispatchProvenance({
  consumer_id:consumer,thread_ref:row.thread_ref,request_key_digest:digestValue(row.request_key),request_binding_digest:row.binding_digest,
  connection_epoch_digest:epoch,dispatch_sequence:sequence,dispatch_ordinal:ordinal});
function fixture(t,selection={}) {
  const dir=mkdtempSync(join(tmpdir(),'are-dispatch-provenance-')),path=join(dir,'gateway.jsonl');
  const selected={consumer_id:consumer,backend_adapter_id:backend,lane,...selection};
  let store=createFileGatewaySessionStore({path,store_id:'provenance-test'});
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  assert.equal(store.append({event_kind:'session-started',consumer_id:selected.consumer_id,
    content:{lane:selected.lane,backend_adapter_id:selected.backend_adapter_id,resume_token_digest:digestValue('private-fixture')}}).ok,true);
  assert.equal(store.append({event_kind:'thread-bound',consumer_id:selected.consumer_id,content:{thread_ref:thread}}).ok,true);
  return {append:(event_kind,content)=>store.append({event_kind,consumer_id:selected.consumer_id,content}),
    read:()=>readFileSync(path,'utf8'),session:()=>store.getSession(selected.consumer_id),compact:()=>store.compact(),
    reopen:()=>{store.close();store=createFileGatewaySessionStore({path,store_id:'provenance-test'});}};
}
test('closed frozen provenance binds exact original attempt and has no native dispatch or authority claim',()=>{
  const row=request(),p=provenance(row);assert.equal(validNativeDispatchProvenance(p),true);assert.ok(Object.isFrozen(p));
  assert.equal(p.authority_effect,'none');assert.equal(p.native_dispatched,undefined);
  assert.equal(nativeDispatchProvenanceMatches(p,row,consumer,backend,lane),true);
  for(const change of [{method:'thread/start'},{request_key:'other'},{thread_ref:'backend-thread:'+'f'.repeat(64)},{binding_digest:'f'.repeat(64)}])
    assert.equal(nativeDispatchProvenanceMatches(p,{...row,...change},consumer,backend,lane),false);
});
for(const change of [{dispatch_sequence:0},{dispatch_sequence:1.5},{dispatch_ordinal:0},{dispatch_ordinal:Number.MAX_SAFE_INTEGER+1},
  {connection_epoch_digest:new String('c'.repeat(64))},{authority_effect:'approve'},{consumer_id:'codex:other'},{extension:true}])
test(`provenance refuses resealed invalid material ${JSON.stringify(change)}`,()=>{
  const {provenance_digest,...material}=provenance();const next={...material,...change};
  let seal='0'.repeat(64);
  try{seal=digestValue(next);}catch{/* Boxed non-JSON input cannot even be sealed. */}
  assert.equal(validNativeDispatchProvenance({...next,provenance_digest:seal}),false);
});
test('provenance rejects accessors and symbols without reading caller content',()=>{
  let reads=0;const p={...provenance()};Object.defineProperty(p,'thread_ref',{get(){reads++;return thread;}});
  assert.equal(validNativeDispatchProvenance(p),false);assert.equal(reads,0);
  const r={...request()};Object.defineProperty(r,'request_key',{get(){reads++;return 'z-first';}});
  assert.equal(nativeDispatchProvenanceMatches(provenance(),r,consumer,backend,lane),false);assert.equal(reads,0);
  assert.equal(validNativeDispatchProvenance({...provenance(),[Symbol('extra')]:true}),false);
  assert.throws(()=>materializeNativeDispatchProvenance({extra:true}),/provenance-invalid/);
});
test('same journal retains original epoch/order after outcome, compaction and reopen; later epoch uses durable ordinal',t=>{
  const f=fixture(t),row=request(),p=provenance(row);
  assert.equal(f.append('dispatch-intent',{...row,native_dispatch_provenance:p}).ok,true);
  assert.equal(f.session().requests[0].status,'outcome-unknown','an intent proves no native outcome');
  const response={jsonrpc:'2.0',id:1,error:{code:-1,message:'local fixture refusal'}};
  assert.equal(f.append('dispatch-outcome',{request_key:row.request_key,response,response_digest:digestValue(response),pre_dispatch_rejection:true}).ok,true);
  assert.equal(f.compact().ok,true);f.reopen();
  assert.deepEqual(f.session().requests[0].native_dispatch_provenance,p);
  const next=request('a-later'),p2=provenance(next,2,'d'.repeat(64),1);
  assert.equal(f.append('dispatch-intent',{...next,native_dispatch_provenance:p2}).ok,true);
  assert.equal(f.compact().ok,true);f.reopen();
  assert.deepEqual(f.session().requests.map(r=>r.native_dispatch_provenance.dispatch_ordinal),[2,1],
    'request-key sort is not chronology; durable ordinals survive an epoch sequence reset');
});
for(const selection of [{lane:'planner'},{consumer_id:'codex:other'},{backend_adapter_id:'deepseek-harness-web/are-v1'}])
test(`journal refuses selected provenance on other route ${JSON.stringify(selection)}`,t=>{
  const f=fixture(t,selection),before=f.read();
  assert.equal(f.append('dispatch-intent',{...request(),native_dispatch_provenance:provenance()}).ok,false);
  assert.equal(f.read(),before);
});
for(const change of [{method:'thread/start'},{binding_digest:'f'.repeat(64)},{thread_ref:'backend-thread:'+'f'.repeat(64)},
  {client_message_id:'are-gateway-client:'+'f'.repeat(32)},{native_dispatch_provenance:provenance()}])
test(`outcome cannot overwrite anchored identity ${Object.keys(change)[0]}`,t=>{
  const f=fixture(t),row=request();assert.equal(f.append('dispatch-intent',{...row,native_dispatch_provenance:provenance(row)}).ok,true);
  const before=f.read(),response={jsonrpc:'2.0',id:1,error:{code:-1,message:'refused'}};
  assert.equal(f.append('dispatch-outcome',{request_key:row.request_key,response,response_digest:digestValue(response),...change}).ok,false);
  assert.equal(f.read(),before);assert.equal(f.compact().ok,true);f.reopen();
});
test('ordinal collisions and gaps refuse before journal mutation',t=>{
  const f=fixture(t),row=request();assert.equal(f.append('dispatch-intent',{...row,native_dispatch_provenance:provenance(row)}).ok,true);
  for(const ordinal of [1,3]) {const next=request('later-'+ordinal),before=f.read();
    assert.equal(f.append('dispatch-intent',{...next,native_dispatch_provenance:provenance(next,ordinal)}).ok,false);assert.equal(f.read(),before);}
});
test('same-epoch sequence collision/regression refuses despite a fresh durable ordinal',t=>{
  const f=fixture(t),row=request();assert.equal(f.append('dispatch-intent',{...row,native_dispatch_provenance:provenance(row,1,'c'.repeat(64),3)}).ok,true);
  for(const sequence of [2,3]){const next=request('same-epoch-'+sequence),before=f.read();
    assert.equal(f.append('dispatch-intent',{...next,native_dispatch_provenance:provenance(next,2,'c'.repeat(64),sequence)}).ok,false);
    assert.equal(f.read(),before);}
  const next=request('same-epoch-forward');assert.equal(f.append('dispatch-intent',{
    ...next,native_dispatch_provenance:provenance(next,2,'c'.repeat(64),4)}).ok,true);
  assert.equal(f.compact().ok,true);f.reopen();
});
test('checkpoint cannot delete/change/drop anchored history or add provenance to existing legacy intent',t=>{
  const f=fixture(t),row=request(),legacy=request('legacy');
  assert.equal(f.append('dispatch-intent',{...row,native_dispatch_provenance:provenance(row)}).ok,true);
  assert.equal(f.append('dispatch-intent',legacy).ok,true);
  const original=f.session();
  for(const edit of [s=>s.requests=s.requests.filter(r=>r.request_key!==row.request_key),
    s=>delete s.requests.find(r=>r.request_key===row.request_key).native_dispatch_provenance,
    s=>s.requests.find(r=>r.request_key===row.request_key).native_dispatch_provenance=provenance(row,1,'d'.repeat(64)),
    s=>s.requests.find(r=>r.request_key==='legacy').native_dispatch_provenance=provenance(legacy,2),
    s=>s.lane='planner',
    s=>{const next=request('checkpoint-only');s.requests.push({...next,status:'outcome-unknown',native_dispatch_provenance:provenance(next,2,'d'.repeat(64))});},
    s=>s.requests.push(structuredClone(s.requests.find(r=>r.request_key===row.request_key)))]) {
    const selected=structuredClone(original);delete selected.authority_effect;edit(selected);const before=f.read();
    assert.equal(f.append('session-checkpoint',{session:selected}).ok,false);assert.equal(f.read(),before);
  }
  assert.equal(f.compact().ok,true);f.reopen();assert.deepEqual(f.session().requests,original.requests);
});
test('session-start cannot move anchored history to another lane before compaction/reopen',t=>{
  const f=fixture(t),row=request();assert.equal(f.append('dispatch-intent',{...row,native_dispatch_provenance:provenance(row)}).ok,true);
  const before=f.read();assert.equal(f.append('session-started',{
    lane:'plan-bound',backend_adapter_id:backend,resume_token_digest:digestValue('private-fixture')}).ok,false);
  assert.equal(f.read(),before);assert.equal(f.compact().ok,true);f.reopen();assert.equal(f.session().lane,lane);
});
for(const anchoredLast of [false,true])test(`initial checkpoint refuses mixed duplicate keys before projection (anchoredLast=${anchoredLast})`,t=>{
  const f=fixture(t),row=request();assert.equal(f.append('dispatch-intent',{...row,native_dispatch_provenance:provenance(row)}).ok,true);
  const source=structuredClone(f.session());delete source.authority_effect;
  const anchored=source.requests[0],legacy={...anchored};delete legacy.native_dispatch_provenance;
  source.requests=anchoredLast?[legacy,anchored]:[anchored,legacy];
  const target=createMemoryGatewaySessionStore({store_id:'initial-mixed-duplicate'});
  assert.equal(target.append({event_kind:'session-checkpoint',consumer_id:consumer,content:{session:source}}).ok,false);
  assert.equal(target.getSession(consumer),null);target.close();
});
test('compaction verifies the candidate replay before replacing an existing journal',t=>{
  const f=fixture(t);
  // Historical unanchored intent admission does not validate an arbitrary
  // model-entry field. The candidate checkpoint does; a refusal must not write.
  assert.equal(f.append('dispatch-intent',{...request('legacy-unqualified'),model_entry_proof:{}}).ok,true);
  const before=f.read();assert.equal(f.compact().ok,false);assert.equal(f.read(),before);
  f.reopen();assert.equal(f.session().requests[0].status,'outcome-unknown');
});
// Open Questions: trusted recovered-history/native correlation and private
// owner requalification remain A4.R.2; this journal seal never releases a hold.
