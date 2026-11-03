import {digestValue, freezeResult, isRecord} from './canonical.mjs';
import {ACKNOWLEDGED_PREPARED_DIGEST_KEYS} from './native-acknowledgement-contract.mjs';

export const CONTINUATION_PENDING_TURN_SCHEMA = 'are.codex-client-pending-turn/v4';
export const CONTINUATION_ACCEPTED_TURN_SCHEMA = 'are.codex-client-accepted-turn/v4';
export const CONTINUATION_HOOK_SCHEMA = 'are.continuation-prepared-hook-evidence/v1';
const refKeys = ['schema_version','input_digest','entry_digest','handoff_digest','semantic_binding_digest'];
const proofKeys = [...refKeys,'request_binding_digest','prepared_evidence_digest','model_entry_receipt_digest'];
export const continuationDigestKeys = refKeys.slice(1);
const exact = (value, keys) => isRecord(value) && Object.keys(value).sort().join(',') === [...keys].sort().join(',');
export const validDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export function validContinuationDispatchReference(value) {
  return exact(value, refKeys) && value.schema_version === 'are.continuation-dispatch-reference/v1'
    && continuationDigestKeys.every(key => validDigest(value[key]));
}
export function continuationDispatchReference(packet, semanticBindingDigest) {
  const value = {schema_version: 'are.continuation-dispatch-reference/v1', input_digest: packet?.input_digest,
    entry_digest: packet?.entry_digest, handoff_digest: packet?.continuation_context?.handoff?.handoff_digest,
    semantic_binding_digest: semanticBindingDigest};
  if (!validContinuationDispatchReference(value)) throw Error('continuation-dispatch.reference-invalid');
  return freezeResult(value);
}
export function validContinuationDispatchProof(value) {
  return exact(value, proofKeys) && value.schema_version === 'are.continuation-dispatch-proof/v1'
    && proofKeys.filter(key => key !== 'schema_version').every(key => validDigest(value[key]));
}
export function continuationDispatchProof(reference, evidence) {
  if (!validContinuationDispatchReference(reference)) throw Error('continuation-dispatch.reference-invalid');
  const value = {...reference, schema_version: 'are.continuation-dispatch-proof/v1',
    request_binding_digest: evidence?.request_binding_digest, prepared_evidence_digest: evidence?.evidence_digest,
    model_entry_receipt_digest: evidence?.model_entry_receipt?.receipt_digest};
  // Correlation materializer only. Caller must first verify the complete
  // prepared evidence against its private dispatch and current gateway owner.
  if (!['are.gateway-prepared-prompt/v2','are.gateway-prepared-prompt/v4'].includes(evidence?.schema_version)
    || !validContinuationDispatchProof(value) || continuationDigestKeys.some(key => value[key] !== evidence[key])) {
    throw Error('continuation-dispatch.proof-invalid');
  }
  return freezeResult(value);
}
export function continuationProofMatches(reference, proof, requestBindingDigest) {
  return validContinuationDispatchReference(reference) && validContinuationDispatchProof(proof)
    && continuationDigestKeys.every(key => reference[key] === proof[key])
    && proof.request_binding_digest === requestBindingDigest;
}
export function continuationHookMaterial(evidence, eventDigest, bindingDigest, admissionDigest) {
  return {schema_version: CONTINUATION_HOOK_SCHEMA, mode: 'prepared-continuation', authority_effect: 'none',
    event_digest: eventDigest, hook_binding_digest: bindingDigest, admission_digest: admissionDigest, prepared_evidence: evidence};
}
// Only a physical size calculation. Placeholder digest values are never
// returned as receipts/admissions; all actual digest fields are fixed64 hex.
export function continuationHookBytesForReceipt(receipt, options = {}) {
  return continuationHookBytesForReceiptBytes(Buffer.byteLength(JSON.stringify(receipt), 'utf8'), options);
}
export function continuationHookBytesForReceiptBytes(receiptBytes, {acknowledged = false} = {}) {
  return preparedHookBytesForReceiptBytes(receiptBytes, {continuation: true, acknowledged});
}
export function preparedHookBytesForReceiptBytes(receiptBytes, {continuation = false, acknowledged = false} = {}) {
  if (typeof continuation !== 'boolean' || typeof acknowledged !== 'boolean') throw Error('prepared-prompt.size-mode-invalid');
  if (!Number.isSafeInteger(receiptBytes) || receiptBytes < 1 || receiptBytes > 128 * 1024) throw Error('continuation-dispatch.receipt-size-invalid');
  const hash = 'a'.repeat(64);
  const evidence = {schema_version: `are.gateway-prepared-prompt/v${acknowledged ? continuation ? 4 : 3 : continuation ? 2 : 1}`,
    thread_ref: `backend-thread:${hash}`,
    request_key_digest: hash, request_binding_digest: hash, prompt_sha256: hash,
    ...(continuation ? Object.fromEntries(continuationDigestKeys.map(key => [key, hash])) : {}),
    ...(acknowledged ? Object.fromEntries(ACKNOWLEDGED_PREPARED_DIGEST_KEYS.map(key => [key, hash])) : {}),
    model_entry_receipt: null, authority_effect: 'none', evidence_digest: hash};
  const projection = continuation ? continuationHookMaterial(evidence, hash, hash, hash)
    : {schema_version: 'are.prompt-prepared-hook-evidence/v1', mode: 'prepared-dispatch', authority_effect: 'none',
      event_digest: hash, admission_digest: hash, prepared_evidence: evidence};
  return Buffer.byteLength(JSON.stringify(projection), 'utf8') - 4 + receiptBytes;
}
