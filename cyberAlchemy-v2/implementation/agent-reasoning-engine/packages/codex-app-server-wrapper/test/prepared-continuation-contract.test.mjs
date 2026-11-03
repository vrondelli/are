import assert from 'node:assert/strict';
import test from 'node:test';
import {digestValue} from '../src/canonical.mjs';
import {continuationDigestKeys, validContinuationDispatchReference, continuationDispatchReference,
  validContinuationDispatchProof, continuationDispatchProof, continuationProofMatches} from '../src/prepared-continuation-contract.mjs';
import {validPreparedPromptQuery, materializePreparedPromptEvidence, verifyPreparedPromptEvidence} from '../src/prepared-prompt-evidence.mjs';

// Explicit synthetic receipt for pure contract checks, not owner/native proof.
const expected = {thread_id: 'fixture-native', request_key: 'fixture-key', request_binding_digest: 'a'.repeat(64), prompt_sha256: 'b'.repeat(64)};
const material = {schema_version: 'are.codex-model-entry-receipt/v1', source: 'direct',
  thread_ref: `backend-thread:${digestValue(expected.thread_id)}`, request_binding_digest: expected.request_binding_digest,
  route_id: 'CA2-ROUTE-IMPLEMENT', plan_context_digest: null, authority_effect: 'none'};
for (const key of ['forwarded_message_digest','objective_resolution_digest','objective_state_digest','objective_id_digest',
  'requirement_continuity_digest','route_decision_digest','context_envelope_digest','semantic_state_digest','reasoning_checkpoint_digest']) material[key] = 'c'.repeat(64);
const receipt = {...material, receipt_digest: digestValue(material)};
const reference = continuationDispatchReference({input_digest: '1'.repeat(64), entry_digest: '2'.repeat(64),
  continuation_context: {handoff: {handoff_digest: '3'.repeat(64)}}}, '4'.repeat(64));
const {schema_version, ...digests} = reference;
const continuedExpected = {...expected, ...digests};
const initial = materializePreparedPromptEvidence(expected, receipt), continued = materializePreparedPromptEvidence(continuedExpected, receipt);

test('prepared continuation query/evidence is closed, exact v2 and cannot downgrade or upgrade v1', () => {
  assert.equal(validPreparedPromptQuery(continuedExpected), true);
  assert.equal(continued.schema_version, 'are.gateway-prepared-prompt/v2');
  assert.equal(verifyPreparedPromptEvidence(continued, continuedExpected), true);
  assert.equal(verifyPreparedPromptEvidence(initial, expected), true);
  assert.equal(verifyPreparedPromptEvidence(initial, continuedExpected), false);
  assert.equal(verifyPreparedPromptEvidence(continued, expected), false);
  assert.equal(validPreparedPromptQuery({...continuedExpected, extra: true}), false);
  for (const key of continuationDigestKeys) {
    const incomplete = {...continuedExpected}; delete incomplete[key];
    assert.equal(validPreparedPromptQuery(incomplete), false);
    assert.equal(verifyPreparedPromptEvidence(continued, {...continuedExpected, [key]: 'f'.repeat(64)}), false);
    const changed = {...continued, [key]: 'f'.repeat(64)};
    const {evidence_digest, ...body} = changed; changed.evidence_digest = digestValue(body);
    assert.equal(verifyPreparedPromptEvidence(changed, continuedExpected), false);
  }
});

test('dispatch reference and proof are closed digest correlations with exact prepared request identity', () => {
  const proof = continuationDispatchProof(reference, continued);
  assert.equal(validContinuationDispatchReference(reference), true); assert.equal(validContinuationDispatchProof(proof), true);
  assert.equal(continuationProofMatches(reference, proof, expected.request_binding_digest), true);
  assert.equal(continuationProofMatches(reference, proof, 'f'.repeat(64)), false);
  assert.throws(() => continuationDispatchProof(reference, initial), /proof-invalid/);
  assert.equal(validContinuationDispatchReference({...reference, authority_effect: 'none'}), false);
  assert.equal(validContinuationDispatchProof({...proof, raw_reply: 'forbidden'}), false);
  for (const key of continuationDigestKeys) {
    assert.equal(continuationProofMatches(reference, {...proof, [key]: 'f'.repeat(64)}, expected.request_binding_digest), false);
    assert.equal(validContinuationDispatchReference({...reference, [key]: 'not-a-digest'}), false);
    assert.throws(() => continuationDispatchProof({...reference, [key]: 'f'.repeat(64)}, continued), /proof-invalid/);
  }
});
