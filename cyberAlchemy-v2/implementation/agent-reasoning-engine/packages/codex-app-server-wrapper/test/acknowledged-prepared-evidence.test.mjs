import assert from 'node:assert/strict';
import test from 'node:test';
import {digestValue} from '../src/canonical.mjs';
import {materializeNativeAcknowledgement} from '../src/native-acknowledgement-contract.mjs';
import {materializePreparedPromptEvidence, validPreparedPromptQuery, verifyPreparedPromptEvidence,
  verifyPreparedPromptPublicEvidence, acknowledgedPreparedEvidenceKeys} from '../src/prepared-prompt-evidence.mjs';
const hash = character => character.repeat(64);
const base = {thread_id: 'private-thread', request_key: 'private-request', request_binding_digest: hash('a'), prompt_sha256: hash('b')};
const receiptMaterial = {schema_version: 'are.codex-model-entry-receipt/v1', source: 'direct',
  thread_ref: `backend-thread:${digestValue(base.thread_id)}`, request_binding_digest: base.request_binding_digest,
  route_id: 'CA2-ROUTE-IMPLEMENT', plan_context_digest: null, authority_effect: 'none'};
for (const key of ['forwarded_message_digest','objective_resolution_digest','objective_state_digest','objective_id_digest',
  'requirement_continuity_digest','route_decision_digest','context_envelope_digest','semantic_state_digest','reasoning_checkpoint_digest'])
  receiptMaterial[key] = hash('c');
const receipt = {...receiptMaterial, receipt_digest: digestValue(receiptMaterial)};
const nativeTurn = 'private-native-turn', observation = {kind: 'turn-start-accepted', thread_ref: receipt.thread_ref,
  turn_ref: digestValue(nativeTurn), request_key_digest: digestValue(base.request_key), request_digest: base.request_binding_digest,
  response_digest: hash('d')};
const ack = materializeNativeAcknowledgement({...base, native_turn_id: nativeTurn, connection_epoch_digest: hash('e'),
  host_observation: {...observation, observation_digest: digestValue(observation)}, model_entry_receipt: receipt});
const acknowledged = {...base, native_turn_id: nativeTurn, acknowledgement_digest: ack.acknowledgement_digest,
  connection_epoch_digest: ack.connection_epoch_digest};
const live = {acknowledgement: ack, binding_checkpoint_digest: hash('f')};
const continuation = {input_digest: hash('1'), entry_digest: hash('2'), handoff_digest: hash('3'), semantic_binding_digest: hash('4')};
const reseal = value => {const {evidence_digest, ...material} = value; return {...material, evidence_digest: digestValue(material)};};

for (const continued of [false, true]) test(`acknowledged ${continued ? 'continued-v4' : 'initial-v3'} is closed, redacted and never a pending downgrade`, () => {
  const expected = {...acknowledged, ...(continued ? continuation : {})};
  const evidence = materializePreparedPromptEvidence(expected, receipt, live);
  assert.equal(evidence.schema_version, `are.gateway-prepared-prompt/v${continued ? 4 : 3}`);
  assert.equal(validPreparedPromptQuery(expected), true);
  assert.equal(verifyPreparedPromptEvidence(evidence, expected), true);
  assert.equal(verifyPreparedPromptPublicEvidence(evidence, {thread_id: base.thread_id, prompt_sha256: base.prompt_sha256,
    native_turn_id: nativeTurn}), true);
  for (const privateValue of [base.thread_id, base.request_key, nativeTurn]) assert.equal(JSON.stringify(evidence).includes(privateValue), false);
  const pending = {...base, ...(continued ? continuation : {})};
  assert.equal(verifyPreparedPromptEvidence(evidence, pending), false);
  assert.equal(verifyPreparedPromptEvidence(materializePreparedPromptEvidence(pending, receipt), expected), false);
  for (const key of Object.keys(expected)) {
    assert.equal(verifyPreparedPromptEvidence(evidence, {...expected, [key]: hash('9')}), false, key);
    const missing = {...expected}; delete missing[key]; assert.equal(validPreparedPromptQuery(missing), false, key);
  }
  for (const key of acknowledgedPreparedEvidenceKeys) {
    assert.equal(verifyPreparedPromptEvidence(reseal({...evidence, [key]: [evidence[key]]}), expected), false, key);
    const missing = {...evidence}; delete missing[key]; assert.equal(verifyPreparedPromptEvidence(reseal(missing), expected), false, key);
  }
  for (const edit of [{extra: true}, {authority_effect: 'approved'}, {schema_version: 'are.gateway-prepared-prompt/v5'},
    {schema_version: `are.gateway-prepared-prompt/v${continued ? 3 : 4}`}]) assert.equal(verifyPreparedPromptEvidence(reseal({...evidence, ...edit}), expected), false);
});
test('ACK materializer requires actual complete ACK/receipt/checkpoint tuple; query hashes alone cannot manufacture it', () => {
  for (const selected of [null, {binding_checkpoint_digest: hash('f')}, {...live, binding_checkpoint_digest: [hash('f')]},
    {...live, acknowledgement: {...ack, native_turn_id: 'foreign'}}, {...live, acknowledgement: {...ack, model_entry_receipt: {...receipt, source: 'generated'}}}])
    assert.throws(() => materializePreparedPromptEvidence(acknowledged, receipt, selected));
  assert.throws(() => materializePreparedPromptEvidence({...acknowledged, acknowledgement_digest: hash('9')}, receipt, live));
  assert.throws(() => materializePreparedPromptEvidence(base, receipt, live), 'pending path cannot ignore an ACK');
});
test('acknowledged public reader rejects resealed coercive nested receipt digests', () => {
  const evidence = materializePreparedPromptEvidence(acknowledged, receipt, live);
  for (const key of Object.keys(receipt).filter(key => key.endsWith('_digest'))) {
    const altered = structuredClone(evidence); altered.model_entry_receipt[key] = [receipt[key] ?? hash('8')];
    if (key !== 'receipt_digest') {const {receipt_digest, ...material} = altered.model_entry_receipt;
      altered.model_entry_receipt.receipt_digest = digestValue(material);}
    assert.equal(verifyPreparedPromptEvidence(reseal(altered), acknowledged), false, key);
  }
});
