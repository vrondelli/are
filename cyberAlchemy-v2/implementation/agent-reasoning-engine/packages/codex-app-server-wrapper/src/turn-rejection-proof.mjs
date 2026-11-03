// Integrity/correlation only. The gateway owns live same-connection and
// journal provenance; an uploaded seal is never permission to clear an intent.
import {digestValue, freezeResult} from './canonical.mjs';

export const GATEWAY_TURN_REJECTION_GET = 'cyberalchemy/gateway/turnRejection/get';
export const GATEWAY_TURN_REJECTION_SCHEMA = 'are.gateway-turn-rejection/v1';
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = value => typeof value === 'string' && value.length > 0
  && value === value.trim() && Buffer.byteLength(value) <= 256;
const keys = ['schema_version', 'consumer_id', 'thread_id', 'request_key',
  'request_binding_digest', 'connection_epoch_digest', 'response_digest',
  'response_error_digest', 'native_dispatched', 'authority_effect', 'rejection_digest'];
function data(value, names) {
  if (value === null || typeof value !== 'object'
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return null;
  const own = Reflect.ownKeys(value);
  if (own.length !== names.length || own.some(key => !names.includes(key))) return null;
  const result = {};
  for (const key of names) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) return null;
    result[key] = descriptor.value;
  }
  return result;
}
export function validTurnRejectionQuery(value) {
  try {
    const query = data(value, ['threadId', 'requestKey', 'requestBindingDigest',
      'connectionEpochDigest', 'responseErrorDigest']);
    return query !== null && id(query.threadId) && id(query.requestKey)
      && [query.requestBindingDigest, query.connectionEpochDigest, query.responseErrorDigest].every(hash);
  } catch {return false;}
}
export function validTurnRejectionProof(value) {
  try {
    const proof = data(value, keys);
    if (!proof || proof.schema_version !== GATEWAY_TURN_REJECTION_SCHEMA
      || proof.consumer_id !== 'codex:human-chat' || proof.authority_effect !== 'none'
      || proof.native_dispatched !== false || ![proof.thread_id, proof.request_key].every(id)
      || ![proof.request_binding_digest, proof.connection_epoch_digest, proof.response_digest,
        proof.response_error_digest, proof.rejection_digest].every(hash)
      || Buffer.byteLength(JSON.stringify(proof)) > 4096) return false;
    const {rejection_digest, ...material} = proof;
    return digestValue(material) === rejection_digest;
  } catch {return false;}
}
export function materializeTurnRejectionProof(fields) {
  const material = {schema_version: GATEWAY_TURN_REJECTION_SCHEMA, ...fields,
    native_dispatched: false, authority_effect: 'none'};
  const proof = freezeResult({...material, rejection_digest: digestValue(material)});
  if (!validTurnRejectionProof(proof)) throw Error('turn-rejection.proof-invalid');
  return proof;
}
export function turnRejectionMatches(proof, expected) {
  return validTurnRejectionProof(proof) && validTurnRejectionQuery(expected)
    && proof.thread_id === expected.threadId && proof.request_key === expected.requestKey
    && proof.request_binding_digest === expected.requestBindingDigest
    && proof.connection_epoch_digest === expected.connectionEpochDigest
    && proof.response_error_digest === expected.responseErrorDigest;
}

// Fixed trusted transport owner. Neither method nor epoch comes from a browser
// or proof upload; actual RPC liveness is checked before and after the read.
export function createGatewayTurnRejectionReader({rpc_client, connection_epoch_digest} = {}) {
  if (!hash(connection_epoch_digest) || typeof rpc_client?.request !== 'function'
    || typeof rpc_client?.inspect !== 'function') throw Error('windows-client.retirement-reader-invalid');
  const assertCurrent = () => {
    const current = rpc_client.inspect();
    if (current.closed !== false || current.failure || current.transport?.connected !== true
      || current.transport.failed || current.transport.closing) throw Error('windows-client.retirement-reader-unavailable');
  };
  return async query => {
    if (!validTurnRejectionQuery(query) || query.connectionEpochDigest !== connection_epoch_digest)
      throw Error('windows-client.retirement-reader-unverified');
    const expected = freezeResult(query);
    assertCurrent();
    const proof = await rpc_client.request(GATEWAY_TURN_REJECTION_GET, expected);
    assertCurrent();
    if (!turnRejectionMatches(proof, expected)) throw Error('windows-client.retirement-reader-unverified');
    return freezeResult(proof);
  };
}

// Open Questions: same-writer atomic retirement/tombstone, private currentness
// and write/restart qualification belong to the finishing DAG's HC-04.A4.
