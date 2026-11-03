import assert from 'node:assert/strict';
import test from 'node:test';
import {digestValue} from '../src/canonical.mjs';
import {materializePreparedPromptEvidence, verifyPreparedPromptEvidence, validPreparedPromptQuery,validOptionalTransportPromptDigest} from '../src/prepared-prompt-evidence.mjs';

const expected = {thread_id:'private-thread',request_key:'private-request-key',request_binding_digest:'a'.repeat(64),prompt_sha256:'b'.repeat(64)};
const seal = (value,key) => {const {[key]:ignored,...material}=value;return {...material,[key]:digestValue(material)};};
// Sealed projection fixture, not a gateway admission or native receipt claim.
const receipt = seal({schema_version:'are.codex-model-entry-receipt/v1',source:'direct',thread_ref:`backend-thread:${digestValue(expected.thread_id)}`,
  forwarded_message_digest:'c'.repeat(64),request_binding_digest:expected.request_binding_digest,
  objective_resolution_digest:'d'.repeat(64),objective_state_digest:'e'.repeat(64),objective_id_digest:'f'.repeat(64),
  requirement_continuity_digest:'1'.repeat(64),route_id:'CA2-ROUTE-RESEARCH',route_decision_digest:'2'.repeat(64),
  context_envelope_digest:'3'.repeat(64),plan_context_digest:null,semantic_state_digest:'4'.repeat(64),
  reasoning_checkpoint_digest:'5'.repeat(64),authority_effect:'none'},'receipt_digest');

test('optional legacy transport identity is allowed as absence, but malformed retained hashes never coerce',()=>{
  for(const value of [undefined,null,'a'.repeat(64)])assert.equal(validOptionalTransportPromptDigest(value),true);
  for(const value of [['a'.repeat(64)],{digest:'a'.repeat(64)},false,64,'a'.repeat(63),'A'.repeat(64),''])
    assert.equal(validOptionalTransportPromptDigest(value),false);
});

test('prepared evidence projects only hashes and the existing receipt, without authority or raw identities',()=>{
  const value=materializePreparedPromptEvidence(expected,receipt);
  assert.equal(verifyPreparedPromptEvidence(value,expected),true);assert.equal(value.authority_effect,'none');
  assert.equal(JSON.stringify(value).includes(expected.thread_id),false);
  assert.equal(JSON.stringify(value).includes(expected.request_key),false);
  assert.ok(Buffer.byteLength(JSON.stringify(value))<4096);
  assert.deepEqual(materializePreparedPromptEvidence(expected,receipt),value);
});

test('independent thread, request key, request digest and literal prompt digest are all required',()=>{
  const value=materializePreparedPromptEvidence(expected,receipt);
  for(const change of [{thread_id:'foreign'},{request_key:'foreign'},{request_binding_digest:'0'.repeat(64)},{prompt_sha256:'0'.repeat(64)}])
    assert.equal(verifyPreparedPromptEvidence(value,{...expected,...change}),false);
});

test('closed prepared query refuses expanded, malformed, oversized and empty identities',()=>{
  for(const candidate of [null,{...expected,receipt},{...expected,request_key:''},{...expected,thread_id:'x'.repeat(257)},
    {...expected,prompt_sha256:'sha:'},{...expected,request_binding_digest:null}]){
    assert.equal(validPreparedPromptQuery(candidate),false);assert.throws(()=>materializePreparedPromptEvidence(candidate,receipt),/binding-invalid/);
  }
});

test('tampered, expanded, generated, foreign and authorizing receipts cannot pass even when evidence is resealed',()=>{
  const value=materializePreparedPromptEvidence(expected,receipt);
  for(const bad of [{...receipt,receipt_digest:'0'.repeat(64)},seal({...receipt,source:'generated'},'receipt_digest'),
    seal({...receipt,authority_effect:'approved'},'receipt_digest'),seal({...receipt,extra:true},'receipt_digest'),
    seal({...receipt,thread_ref:`backend-thread:${digestValue('foreign')}`},'receipt_digest')]){
    assert.throws(()=>materializePreparedPromptEvidence(expected,bad),/binding-invalid/);
    assert.equal(verifyPreparedPromptEvidence(seal({...value,model_entry_receipt:bad},'evidence_digest'),expected),false);
  }
  assert.equal(verifyPreparedPromptEvidence({...value,hidden:true},expected),false);
  assert.equal(verifyPreparedPromptEvidence(seal({...value,authority_effect:'approved'},'evidence_digest'),expected),false);
});
