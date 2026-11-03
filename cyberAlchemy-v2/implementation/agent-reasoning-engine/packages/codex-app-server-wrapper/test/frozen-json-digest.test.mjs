import assert from 'node:assert/strict';
import test from 'node:test';
import {canonicalJson,digestValue,freezeResult,digestFrozenJsonValue,FROZEN_JSON_DIGEST_WORKING_BYTES,
  createFrozenJsonDigestMemo,FROZEN_JSON_DIGEST_MEMO_BYTES}
  from '../src/canonical.mjs';

test('bounded frozen JSON hashing matches complete canonical bytes including numeric keys and Unicode boundaries',()=>{
  for(const value of [null,true,false,-0,1e25,'', '\ud800\udfff', 'a'.repeat(2047)+'😀tail',
    '\u0000\n\r\t"\\世界'.repeat(4096),{z:1,a:[null,false,-0,1e-9,'😀\ud800']},
    {'10':'ten','2':'two','01':'one','4294967295':'non-index',a:{c:'full',b:35}},
    {payload:'x'.repeat(1024*1024),complete_plan:Array.from({length:35},(_,i)=>({id:i,required:true}))}]){
    const frozen=freezeResult(value),r=digestFrozenJsonValue(frozen);
    assert.equal(r.digest,digestValue(frozen));
    assert.equal(r.encoded_bytes,Buffer.byteLength(canonicalJson(frozen)));
    assert.equal(r.working_bytes,FROZEN_JSON_DIGEST_WORKING_BYTES);
    assert.equal(Object.isFrozen(r),true);
  }
});
test('frozen JSON hash refuses mutable, accessor, sparse, cyclic, unsupported and excessive workspace input',()=>{
  let calls=0;const getter=Object.freeze({get secret(){calls++;return 'never';}});
  const cyclic={};cyclic.self=cyclic;Object.freeze(cyclic);
  for(const value of [{a:1},Object.freeze({nested:{a:1}}),getter,cyclic,undefined,NaN,
    Object.freeze(Array(2)),Object.freeze(new Date()),Object.freeze({a:undefined}),
    Object.freeze({[Symbol('private')]:1}),Object.freeze({['x'.repeat(20000)]:1})])
    assert.throws(()=>digestFrozenJsonValue(value),/frozen-json/);
  assert.equal(calls,0,'no accessor value is invoked');
});
test('batched frozen hashing preserves exact UTF-8 bytes across flush boundaries and separate calls',()=>{
  const values=[
    {small:Array.from({length:4096},(_,i)=>({a:i,b:'😀\\\"\n',c:i%2===0}))},
    {a:'x'.repeat(32765),b:'😀'.repeat(32769),c:'\ud800'.repeat(16385)},
    {a:'\u0000'.repeat(32769),z:'tail'},
  ];
  for(const value of values){
    const frozen=freezeResult(value),expected=digestValue(frozen);
    for(let pass=0;pass<2;pass++){
      const result=digestFrozenJsonValue(frozen);
      assert.equal(result.digest,expected);
      assert.equal(result.encoded_bytes,Buffer.byteLength(canonicalJson(frozen)));
      assert.equal(result.working_bytes,128*1024);
    }
  }
  assert.equal(digestFrozenJsonValue(freezeResult({tail:'independent'})).digest,digestValue({tail:'independent'}));
});
// Open Questions: actual native tuple and physical resource acceptance belong
// to the finishing DAG; this pure digest confers no owner or effect authority.
test('frozen digest rejects changed encoder/prototype hooks without invoking them',()=>{
  const encoder=JSON.stringify;let calls=0;
  try{
    JSON.stringify=(...args)=>Reflect.apply(encoder,JSON,args);
    assert.throws(()=>digestFrozenJsonValue(Object.freeze({a:1})),/encoder-drift/);
  }finally{JSON.stringify=encoder;}
  try{
    Object.defineProperty(Object.prototype,'toJSON',{configurable:true,get(){calls++;return ()=>null;}});
    assert.throws(()=>digestFrozenJsonValue(Object.freeze({a:1})),/encoder-drift/);
  }finally{delete Object.prototype.toJSON;}
  assert.equal(calls,0);
});
test('single weak fingerprint slot reuses only exact immutable identity and clears without retaining history',()=>{
  let visits=0;const source=freezeResult({full_plan:Array.from({length:35},(_,i)=>({id:i,required:true})),text:'😀\ud800'});
  const value=new Proxy(source,{ownKeys:target=>{visits++;return Reflect.ownKeys(target);}}),memo=createFrozenJsonDigestMemo();
  const first=memo.digest(value),count=visits;
  assert.equal(first.digest,digestValue(source));assert.equal(memo.digest(value),first);assert.equal(visits,count);
  const equivalent=memo.digest(freezeResult(source));assert.equal(equivalent.digest,first.digest);assert.notEqual(equivalent,first);
  assert.notEqual(memo.digest(freezeResult({...source,text:'changed'})).digest,first.digest);
  memo.clear();assert.notEqual(memo.digest(value),first);assert.ok(visits>count);
  assert.equal(FROZEN_JSON_DIGEST_MEMO_BYTES,1024);
  for(const bad of [undefined,NaN,Infinity,{a:1},Object.freeze({nested:{a:1}}),Object.freeze({a:undefined})])
    assert.throws(()=>memo.digest(bad),/frozen-json/);
  assert.throws(()=>createFrozenJsonDigestMemo().digest(undefined),/frozen-json/);
});
test('warm fingerprint memo still rejects encoder/prototype drift and never invokes hooks',()=>{
  const value=freezeResult({complete:true}),memo=createFrozenJsonDigestMemo(),first=memo.digest(value),encoder=JSON.stringify;
  let calls=0;
  try{JSON.stringify=(...args)=>Reflect.apply(encoder,JSON,args);assert.throws(()=>memo.digest(value),/encoder-drift/);}
  finally{JSON.stringify=encoder;}
  try{Object.defineProperty(Object.prototype,'toJSON',{configurable:true,get(){calls++;return ()=>null;}});
    assert.throws(()=>memo.digest(value),/encoder-drift/);}
  finally{delete Object.prototype.toJSON;}
  assert.equal(calls,0);assert.equal(memo.digest(value),first);
});
