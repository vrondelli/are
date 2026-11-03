import {digestValue, freezeResult, isRecord} from './canonical.mjs';
import {verifyCodexModelEntryReceipt} from './model-entry-receipt.mjs';
import {continuationDigestKeys} from './prepared-continuation-contract.mjs';
import {validNativeAcknowledgement, ACKNOWLEDGED_PREPARED_DIGEST_KEYS} from './native-acknowledgement-contract.mjs';

export const PREPARED_PROMPT_EVIDENCE_SCHEMA = 'are.gateway-prepared-prompt/v1';
const exact = (value, names) => isRecord(value) && Object.keys(value).sort().join(',') === [...names].sort().join(',');
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = value => typeof value === 'string' && value.trim() === value && Buffer.byteLength(value) > 0 && Buffer.byteLength(value) <= 256;
const expectedKeys = ['thread_id','request_key','request_binding_digest','prompt_sha256'];
const materialKeys = ['schema_version','thread_ref','request_key_digest','request_binding_digest','prompt_sha256','model_entry_receipt','authority_effect'];
const acknowledgedQueryKeys = ['native_turn_id','acknowledgement_digest','connection_epoch_digest'];
export const acknowledgedPreparedEvidenceKeys = ACKNOWLEDGED_PREPARED_DIGEST_KEYS;
export const isAcknowledgedPreparedQuery = value => Object.hasOwn(value ?? {}, 'native_turn_id');
export const validOptionalTransportPromptDigest = value => value === undefined || value === null || sha(value);
export function validPreparedPromptQuery(value) {
  const continuation = Object.hasOwn(value ?? {}, 'input_digest');
  const acknowledged = isAcknowledgedPreparedQuery(value);
  return exact(value, [...expectedKeys, ...(continuation ? continuationDigestKeys : []), ...(acknowledged ? acknowledgedQueryKeys : [])])
    && (!acknowledged || id(value.native_turn_id) && sha(value.acknowledgement_digest) && sha(value.connection_epoch_digest))
    && id(value.thread_id) && id(value.request_key)
    && (!continuation || continuationDigestKeys.every(key => sha(value[key])))
    && sha(value.request_binding_digest) && sha(value.prompt_sha256);
}
// Projection only: the gateway must first match its current pending request,
// durable receipt and wrapper owner. No new admission, completion or authority.
export function materializePreparedPromptEvidence(expected, receipt, live = null) {
  if (!validPreparedPromptQuery(expected) || !verifyCodexModelEntryReceipt(receipt,
    {request_binding_digest: expected.request_binding_digest}) || receipt.source !== 'direct'
    || receipt.thread_ref !== `backend-thread:${digestValue(expected.thread_id)}`) throw Error('prepared-prompt.binding-invalid');
  const continuation = Object.hasOwn(expected, 'input_digest');
  const acknowledged = isAcknowledgedPreparedQuery(expected), ack = live?.acknowledgement;
  if (acknowledged && (!validNativeAcknowledgement(ack) || ack.thread_id !== expected.thread_id || ack.request_key !== expected.request_key
    || ack.native_turn_id !== expected.native_turn_id || ack.prompt_sha256 !== expected.prompt_sha256
    || ack.request_binding_digest !== expected.request_binding_digest || ack.acknowledgement_digest !== expected.acknowledgement_digest
    || ack.connection_epoch_digest !== expected.connection_epoch_digest || digestValue(ack.model_entry_receipt) !== digestValue(receipt)
    || !sha(live.binding_checkpoint_digest)) || !acknowledged && live !== null) throw Error('prepared-prompt.acknowledgement-invalid');
  const material = {schema_version: acknowledged ? (continuation ? 'are.gateway-prepared-prompt/v4' : 'are.gateway-prepared-prompt/v3')
    : continuation ? 'are.gateway-prepared-prompt/v2' : PREPARED_PROMPT_EVIDENCE_SCHEMA, thread_ref: receipt.thread_ref,
    request_key_digest: digestValue(expected.request_key), request_binding_digest: expected.request_binding_digest,
    prompt_sha256: expected.prompt_sha256, ...(continuation ? Object.fromEntries(continuationDigestKeys.map(key => [key, expected[key]])) : {}),
    ...(acknowledged ? {native_turn_ref: digestValue(ack.native_turn_id), acknowledgement_digest: ack.acknowledgement_digest,
      connection_epoch_digest: ack.connection_epoch_digest, host_observation_digest: ack.host_observation.observation_digest,
      native_response_digest: ack.host_observation.response_digest, binding_checkpoint_digest: live.binding_checkpoint_digest} : {}),
    model_entry_receipt: receipt, authority_effect: 'none'};
  return freezeResult({...material, evidence_digest: digestValue(material)});
}
// Public projection reader: binds the actual native thread and literal prompt,
// not private request ownership. The owner's reader below adds that private key.
export function verifyPreparedPromptPublicEvidence(value, expected) {
  try {
    const continuation = ['are.gateway-prepared-prompt/v2','are.gateway-prepared-prompt/v4'].includes(value?.schema_version);
    const acknowledged = ['are.gateway-prepared-prompt/v3','are.gateway-prepared-prompt/v4'].includes(value?.schema_version);
    if (!exact(expected, ['thread_id','prompt_sha256', ...(acknowledged ? ['native_turn_id'] : [])])
      || acknowledged && (!id(expected.native_turn_id) || value.native_turn_ref !== digestValue(expected.native_turn_id)
        || !acknowledgedPreparedEvidenceKeys.every(key => sha(value[key])))
      || !id(expected.thread_id) || !sha(expected.prompt_sha256)
      || !exact(value, [...materialKeys,'evidence_digest', ...(continuation ? continuationDigestKeys : []),
        ...(acknowledged ? acknowledgedPreparedEvidenceKeys : [])])
      || ![PREPARED_PROMPT_EVIDENCE_SCHEMA,'are.gateway-prepared-prompt/v2','are.gateway-prepared-prompt/v3','are.gateway-prepared-prompt/v4']
        .includes(value.schema_version) || value.authority_effect !== 'none'
      || continuation && !continuationDigestKeys.every(key => sha(value[key]))
      || !sha(value.evidence_digest) || value.thread_ref !== `backend-thread:${digestValue(expected.thread_id)}`
      || !sha(value.request_key_digest) || !sha(value.request_binding_digest) || value.prompt_sha256 !== expected.prompt_sha256
      || value.model_entry_receipt?.source !== 'direct'
      || value.model_entry_receipt?.thread_ref !== value.thread_ref
      || !verifyCodexModelEntryReceipt(value.model_entry_receipt, {request_binding_digest: value.request_binding_digest})
      || acknowledged && !Object.entries(value.model_entry_receipt).every(([key,item]) => !key.endsWith('_digest')
        || key === 'plan_context_digest' && item === null || sha(item))) return false;
    const {evidence_digest, ...material} = value;
    return digestValue(material) === evidence_digest;
  } catch { return false; }
}
export function verifyPreparedPromptEvidence(value, expected) {
  return validPreparedPromptQuery(expected)
    && verifyPreparedPromptPublicEvidence(value, {thread_id: expected.thread_id, prompt_sha256: expected.prompt_sha256,
      ...(isAcknowledgedPreparedQuery(expected) ? {native_turn_id: expected.native_turn_id} : {})})
    && value.request_key_digest === digestValue(expected.request_key)
    && value.request_binding_digest === expected.request_binding_digest
    && (isAcknowledgedPreparedQuery(expected) ? value.acknowledgement_digest === expected.acknowledgement_digest
      && value.connection_epoch_digest === expected.connection_epoch_digest : true)
    && value.schema_version === (isAcknowledgedPreparedQuery(expected)
      ? Object.hasOwn(expected, 'input_digest') ? 'are.gateway-prepared-prompt/v4' : 'are.gateway-prepared-prompt/v3'
      : Object.hasOwn(expected, 'input_digest') ? 'are.gateway-prepared-prompt/v2' : PREPARED_PROMPT_EVIDENCE_SCHEMA)
    && (!Object.hasOwn(expected, 'input_digest') || continuationDigestKeys.every(key => value[key] === expected[key]));
}
