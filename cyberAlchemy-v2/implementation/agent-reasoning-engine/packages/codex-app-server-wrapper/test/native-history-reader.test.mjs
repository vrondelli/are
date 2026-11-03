import test from 'node:test';
import assert from 'node:assert/strict';
import {readCompleteNativeHistory, validRecoveryHistoryReadRequest} from '../src/native-history-reader.mjs';
const turn = id => ({id, status:'completed', items:[], itemsView:'full'});
function reader(pages, metadata={thread:{id:'owned', turns:[]}}) {
  const calls=[], bytes=[];
  let current=true;
  return {calls, bytes, revoke:()=>{current=false;}, run:()=>readCompleteNativeHistory({thread_id:'owned',
    assert_current:()=>{if(!current)throw Error('stale');}, account_bytes:n=>bytes.push(n),
    request:async(method,params)=>{calls.push({method,params});if(method==='thread/read')return metadata;
      const page=pages.shift();if(page instanceof Error)throw page;return typeof page==='function'?page():page;}})};
}
test('cold paginated native history requests full items and consumes every page',async()=>{
  const r=reader([{data:[turn('first')],nextCursor:'next',backwardsCursor:null},
    {data:[turn('second')],nextCursor:null,backwardsCursor:'back'}]);
  assert.deepEqual((await r.run()).thread.turns.map(t=>t.id),['first','second']);
  assert.deepEqual(r.calls.map(c=>c.method),['thread/read','thread/turns/list','thread/turns/list']);
  assert.equal(r.calls[2].params.cursor,'next');
  assert.ok(r.calls.every(c=>validRecoveryHistoryReadRequest(c.method,c.params)));
});
test('legacy nonempty full snapshot does not need pagination',async()=>{
  const r=reader([],{thread:{id:'owned',turns:[turn('legacy')]}});
  assert.equal((await r.run()).thread.turns.length,1);assert.equal(r.calls.length,1);
});
test('deprecated inline history is not mistaken for complete paginated history',async()=>{
  const r=reader([{data:[turn('actual')],nextCursor:null}],{thread:{id:'owned',turns:[turn('partial')]},deprecationNotice:'use pages'});
  assert.equal((await r.run()).thread.turns[0].id,'actual');
});
test('declared paginated mode loads pages even when deprecated inline history is populated',async()=>{
  const r=reader([{data:[turn('actual')],nextCursor:null}],{thread:{id:'owned',historyMode:'paginated',turns:[turn('inline')]}});
  assert.equal((await r.run()).thread.turns[0].id,'actual');
});
test('empty legacy compatibility requires the exact native unknown-method error',async()=>{
  const e=Object.assign(Error('unsupported'),{code:'rpc.response-error',details:{code:-32601}});
  assert.deepEqual((await reader([e]).run()).thread.turns,[]);
  await assert.rejects(reader([Object.assign(Error('transport'),{code:'rpc.transport-exited'})]).run(),/transport/);
  await assert.rejects(reader([e],{thread:{id:'owned',turns:[]},deprecationNotice:'paged'}).run(),/unsupported/);
});
test('duplicate IDs, summarized items, loops, empty continuing pages and foreign metadata refuse',async()=>{
  for(const pages of [
    [{data:[turn('x'),turn('x')],nextCursor:null}],
    [{data:[{...turn('x'),itemsView:'summary'}],nextCursor:null}],
    [{data:[turn('x')],nextCursor:'loop'},{data:[turn('y')],nextCursor:'loop'}],
    [{data:[],nextCursor:'next'}], [{data:[],nextCursor:null,unexpected:true}],
    [{data:[],nextCursor:'x'.repeat(1025)}],
  ])await assert.rejects(reader(pages).run(),/history.reader-/);
  await assert.rejects(reader([],{thread:{id:'foreign',turns:[]}}).run(),/thread-unverified/);
});
test('owner revocation, turn and retained byte limits stay enforced',async()=>{
  const r=reader([()=>{r.revoke();return {data:[],nextCursor:null};}]);await assert.rejects(r.run(),/stale/);
  const pages=Array.from({length:9},(_,p)=>({data:Array.from({length:32},(_,i)=>turn('t'+(p*32+i))),nextCursor:'p'+p}));
  await assert.rejects(reader(pages).run(),/turn-limit/);
  await assert.rejects(reader([{data:[{...turn('large'),items:[{text:'x'.repeat(1024*1024)}]}],nextCursor:null}]).run(),/byte-limit/);
});
test('held read method surface excludes mutations, summary views, unbounded and foreign parameters',()=>{
  const p={threadId:'owned',limit:32,itemsView:'full',sortDirection:'asc'};
  assert.equal(validRecoveryHistoryReadRequest('thread/turns/list',p),true);
  for(const patch of [{limit:33},{itemsView:'summary'},{sortDirection:'desc'},{cursor:null},{extra:true},{threadId:' owned'}])
    assert.equal(validRecoveryHistoryReadRequest('thread/turns/list',{...p,...patch}),false);
  assert.equal(validRecoveryHistoryReadRequest('thread/resume',{threadId:'owned'}),false);
});
