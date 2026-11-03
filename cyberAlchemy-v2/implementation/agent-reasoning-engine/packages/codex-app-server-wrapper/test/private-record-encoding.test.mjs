import assert from 'node:assert/strict';
import test from 'node:test';
import {boundedPrivateRecordEncoding} from '../src/windows-client-recovery-state.mjs';

test('bounded private encoding preserves exact JSON Unicode, escapes, keys and finite numbers',()=>{
  for(const value of [null,true,false,0,-0,1e-7,1e22,'plain','"\\\b\t\n\f\r\u0000',
    'á世界😀\ud800\udfff',{['世界\n']:['😀',{},null,5.2,false]},[[],{},'é']])
    assert.equal(boundedPrivateRecordEncoding(value),JSON.stringify(value)+'\n');
});
test('private encoding enforces the unchanged256KiB file limit before complete serialization',()=>{
  const boundary='a'.repeat(256*1024-3);
  assert.equal(Buffer.byteLength(boundedPrivateRecordEncoding(boundary)),256*1024);
  for(const value of [boundary+'a','\u0000'.repeat(256*1024),'😀'.repeat(256*1024),
    {a:'x'.repeat(150*1024),b:'x'.repeat(150*1024)}])
    assert.throws(()=>boundedPrivateRecordEncoding(value),/private-owner-drift/);
});
test('private encoding rejects accessors, cycles, sparse arrays, symbols and non-data values',()=>{
  let reads=0;const accessor={get value(){reads++;return'not data';}},cycle={};cycle.self=cycle;
  for(const value of [accessor,cycle,[,],{[Symbol('private')]:'x'},new Date(),NaN,Infinity,{value:undefined}])
    assert.throws(()=>boundedPrivateRecordEncoding(value),/private-owner-drift/);
  assert.equal(reads,0);
});
test('private encoding refuses changed serializer and inherited toJSON without treating them as ownership',()=>{
  const original=JSON.stringify;
  try{JSON.stringify=(...args)=>Reflect.apply(original,JSON,args);
    assert.throws(()=>boundedPrivateRecordEncoding({value:'same bytes'}),/private-owner-drift/);
  }finally{JSON.stringify=original;}
  try{Object.defineProperty(Object.prototype,'toJSON',{configurable:true,value(){return this;}});
    assert.throws(()=>boundedPrivateRecordEncoding({value:'same bytes'}),/private-owner-drift/);
  }finally{delete Object.prototype.toJSON;}
});

// Open Questions: native full-history/timing/resource acceptance stays in the finishing DAG.
