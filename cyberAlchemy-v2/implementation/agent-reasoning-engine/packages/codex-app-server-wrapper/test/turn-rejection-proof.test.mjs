import assert from 'node:assert/strict';
import test from 'node:test';
import {digestValue} from '../src/canonical.mjs';
import {materializeTurnRejectionProof, validTurnRejectionProof,
  validTurnRejectionQuery, turnRejectionMatches, createGatewayTurnRejectionReader,
  GATEWAY_TURN_REJECTION_GET} from '../src/turn-rejection-proof.mjs';

const fields = {consumer_id: 'codex:human-chat', thread_id: 'thread-a', request_key: 'request-a',
  request_binding_digest: 'a'.repeat(64), connection_epoch_digest: 'b'.repeat(64),
  response_digest: 'c'.repeat(64), response_error_digest: 'd'.repeat(64)};
const query = {threadId: fields.thread_id, requestKey: fields.request_key,
  requestBindingDigest: fields.request_binding_digest, connectionEpochDigest: fields.connection_epoch_digest,
  responseErrorDigest: fields.response_error_digest};
const reseal = edit => {
  const {rejection_digest, ...material} = {...materializeTurnRejectionProof(fields), ...edit};
  return {...material, rejection_digest: digestValue(material)};
};

test('rejection proof is closed, bounded, frozen and exactly correlated, not dispatch authority', () => {
  const proof = materializeTurnRejectionProof(fields);
  assert.equal(validTurnRejectionProof(proof), true);
  assert.equal(validTurnRejectionQuery(query), true);
  assert.equal(turnRejectionMatches(proof, query), true);
  assert.equal(proof.native_dispatched, false);
  assert.equal(proof.authority_effect, 'none');
  assert.ok(Object.isFrozen(proof));
  assert.ok(Buffer.byteLength(JSON.stringify(proof)) < 4096);
  assert.equal(Object.keys(proof).length, 11);
});

test('every changed correlation refuses even a correctly resealed uploaded proof', () => {
  for (const [key, value] of Object.entries({threadId: 'foreign-thread', requestKey: 'foreign-key',
    requestBindingDigest: 'e'.repeat(64), connectionEpochDigest: 'e'.repeat(64), responseErrorDigest: 'e'.repeat(64)})) {
    assert.equal(turnRejectionMatches(materializeTurnRejectionProof(fields), {...query, [key]: value}), false, key);
  }
  const uploaded = reseal({request_key: 'foreign-key'});
  assert.equal(validTurnRejectionProof(uploaded), true, 'a seal is integrity, never live gateway provenance');
  assert.equal(turnRejectionMatches(uploaded, query), false);
  assert.equal(validTurnRejectionProof({...uploaded, response_digest: 'e'.repeat(64)}), false);
});

test('proof refuses resealed authority, native dispatch, consumer, schema, hash and extension changes', () => {
  for (const edit of [{authority_effect: 'approved'}, {native_dispatched: true}, {native_dispatched: 'false'},
    {consumer_id: 'codex:foreign'}, {schema_version: 'unknown'}, {extra: true}, {response_digest: 'A'.repeat(64)},
    {request_binding_digest: ['a'.repeat(64)]}, {response_error_digest: null}]) {
    assert.equal(validTurnRejectionProof(reseal(edit)), false);
  }
  assert.throws(() => materializeTurnRejectionProof({...fields, extra: true}), /proof-invalid/);
});

test('proof and query enforce trimmed 256-byte IDs and primitive hashes', () => {
  for (const value of ['', ' ', ' thread', 'thread ', 'é'.repeat(129), ['thread']]) {
    assert.equal(validTurnRejectionQuery({...query, threadId: value}), false);
    assert.equal(validTurnRejectionQuery({...query, requestKey: value}), false);
    assert.equal(validTurnRejectionProof(reseal({thread_id: value})), false);
    assert.equal(validTurnRejectionProof(reseal({request_key: value})), false);
  }
  assert.equal(validTurnRejectionProof(reseal({thread_id: 'é'.repeat(128)})), true);
  for (const value of ['A'.repeat(64), 'a'.repeat(63), null, ['a'.repeat(64)]]) {
    assert.equal(validTurnRejectionQuery({...query, connectionEpochDigest: value}), false);
  }
  assert.equal(validTurnRejectionQuery({...query, extra: true}), false);
});

test('query and proof reject non-data objects, symbols and accessors without invoking them', () => {
  let reads = 0;
  for (const [source, validate, key] of [[query, validTurnRejectionQuery, 'threadId'],
    [materializeTurnRejectionProof(fields), validTurnRejectionProof, 'thread_id']]) {
    for (const value of [null, [], new Date(), Object.assign(Object.create({}), source),
      {...source, [Symbol('hidden')]: true}]) assert.equal(validate(value), false);
    const accessor = {...source};
    Object.defineProperty(accessor, key, {get() {reads += 1; throw Error('must not read');}});
    assert.equal(validate(accessor), false);
    assert.equal(validate(Object.assign(Object.create(null), source)), true);
    assert.equal(validate(new Proxy(source, {ownKeys() {throw Error('hostile');}})), false);
  }
  assert.equal(reads, 0);
});

test('fixed RPC rejection reader binds exact epoch/method and checks liveness across await', async () => {
  let connected=true,calls=0,release;
  const rpc={inspect:()=>({closed:false,failure:null,transport:{connected}}),request:(method,params)=>{
    calls++;assert.equal(method,GATEWAY_TURN_REJECTION_GET);assert.deepEqual(params,query);assert.ok(Object.isFrozen(params));
    return new Promise(resolve=>{release=()=>resolve(materializeTurnRejectionProof(fields));});}};
  const read=createGatewayTurnRejectionReader({rpc_client:rpc,connection_epoch_digest:query.connectionEpochDigest});
  const pending=read(query);release();assert.equal(validTurnRejectionProof(await pending),true);
  await assert.rejects(read({...query,connectionEpochDigest:'e'.repeat(64)}),/reader-unverified/);
  assert.equal(calls,1);
  const lost=read(query);connected=false;release();await assert.rejects(lost,/reader-unavailable/);
  await assert.rejects(read(query),/reader-unavailable/);assert.equal(calls,2);
  assert.throws(()=>createGatewayTurnRejectionReader({rpc_client:rpc,connection_epoch_digest:[query.connectionEpochDigest]}),/reader-invalid/);
});

test('fixed RPC reader refuses a mismatched or malformed returned proof, including a native-result substitute', async () => {
  for(const result of [{turn:{id:'native'}},{...materializeTurnRejectionProof(fields),authority_effect:'approved'},
    materializeTurnRejectionProof({...fields,request_key:'foreign'})]) {
    const read=createGatewayTurnRejectionReader({connection_epoch_digest:query.connectionEpochDigest,
      rpc_client:{inspect:()=>({closed:false,transport:{connected:true}}),request:async()=>result}});
    await assert.rejects(read(query),/reader-unverified/);
  }
});

// Open Questions: the private same-writer retirement and restart tombstone are
// separate HC-04.A4 obligations; accepting this shape never clears an intent.
