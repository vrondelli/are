import {isAbsolute} from 'node:path';
import {canonicalJson, digestValue, fail, freezeResult, isRecord, nonEmptyString, sha256HexText} from './canonical.mjs';
import {REQUEST_CONTEXT_KEY} from './request-context.mjs';
import {routeRequest} from '../../request-decision-router/index.mjs';

const fields = ['schema_version', 'authority_effect', 'thread_id', 'cwd', 'cli_session_id',
  'reply_request_id', 'reply_sha256', 'entry_digest', 'continuation_context', 'input_digest'];
const exact = (value, keys) => isRecord(value)
  && Object.keys(value).sort().join(',') === [...keys].sort().join(',');
const id = value => nonEmptyString(value) && value === value.trim() && Buffer.byteLength(value) <= 256;
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const MAX_HOSTED_CONTINUATION_INPUT_BYTES = 65536;
export const HOSTED_CONTINUATION_CONTEXT_KEY = 'cyberalchemy.are.continuation';
const verifiedInputs = new WeakSet();
export const isVerifiedHostedContinuationInput = value => isRecord(value) && verifiedInputs.has(value);

// Only the branded reader result can remove this transport-only hint. Keep
// every unrelated/derived semantic fragment and the exact native input.
export function stripHostedContinuationHint(message, verified) {
  if (!isVerifiedHostedContinuationInput(verified) || message?.method !== 'turn/start'
    || message.params?.threadId !== verified.packet.thread_id || message.params.input?.length !== 1
    || message.params.input[0]?.type !== 'text' || message.params.input[0].text !== verified.request.raw_request)
    throw Error('hosted-continuation.strip-input-unverified');
  const entry = message.params.additionalContext?.[REQUEST_CONTEXT_KEY];
  let hint;
  try {hint = JSON.parse(entry?.value);} catch {throw Error('hosted-continuation.strip-hint-invalid');}
  if (!exact(entry, ['kind','value']) || entry.kind !== 'application'
    || !exact(hint, ['schema_version','raw_request','hosted_continuation_input'])
    || hint.schema_version !== 'are.request-context-hint/v1' || hint.raw_request !== verified.request.raw_request
    || digestValue(hint.hosted_continuation_input) !== digestValue(verified.packet)) throw Error('hosted-continuation.strip-hint-mismatch');
  const {[REQUEST_CONTEXT_KEY]: ignored, ...remaining} = message.params.additionalContext;
  return freezeResult({...message, params: {...message.params, additionalContext: remaining}});
}
export function hasHostedContinuationHint(message) {
  const entry = message?.params?.additionalContext?.[REQUEST_CONTEXT_KEY];
  if (entry === undefined) return false;
  try {
    const hint = JSON.parse(entry?.value);
    return !isRecord(hint) || Object.hasOwn(hint, 'hosted_continuation_input');
  } catch {return true;}
}
export function addHostedContinuationContext(message, verified) {
  const stripped = stripHostedContinuationHint(message, verified);
  if (Object.hasOwn(stripped.params.additionalContext, HOSTED_CONTINUATION_CONTEXT_KEY))
    throw Error('hosted-continuation.context-collision');
  return freezeResult({...stripped, params: {...stripped.params, additionalContext: {...stripped.params.additionalContext,
    [HOSTED_CONTINUATION_CONTEXT_KEY]: {kind: 'application', value: canonicalJson({schema_version: 'are.codex-continuation-fragment/v1',
      next_action: verified.packet.continuation_context.handoff.next_action,
      semantic_binding_digest: verified.route.continuation_resolution.binding.binding_digest, authority_effect: 'none'})}}}});
}

// Integrity is not authentication. Only a private owner selects the row and
// the existing hosted-input signature establishes transport provenance.
export function createHostedContinuationInput(entry) {
  if (entry?.status !== 'active' || !entry.reply || entry.admission !== null || entry.terminal !== null) {
    throw new Error('host-continuation.dispatch-active-reply-required');
  }
  const material = {schema_version: 'are.hosted-continuation-input/v1', authority_effect: 'none',
    thread_id: entry.thread_id, cwd: entry.reply.cwd, cli_session_id: entry.handoff.session_id,
    reply_request_id: entry.reply.reply_request_id, reply_sha256: sha256HexText(entry.reply.raw_reply),
    entry_digest: digestValue(entry), continuation_context: {
      handoff: entry.handoff, host_state: {session_id: entry.handoff.session_id, status: 'active',
        active_handoff_digests: [entry.handoff.handoff_digest]}, semantic_assessment: entry.reply.semantic_assessment}};
  const packet = freezeResult({...material, input_digest: digestValue(material)});
  if (!validPacket(packet)) throw new Error('host-continuation.dispatch-input-invalid');
  return packet;
}

function validPacket(packet) {
  if (!exact(packet, fields) || packet.schema_version !== 'are.hosted-continuation-input/v1'
    || packet.authority_effect !== 'none' || ![packet.thread_id, packet.cli_session_id, packet.reply_request_id].every(id)
    || !nonEmptyString(packet.cwd) || !isAbsolute(packet.cwd)
    || ![packet.reply_sha256, packet.entry_digest, packet.input_digest].every(hash)
    || !exact(packet.continuation_context, ['handoff', 'host_state', 'semantic_assessment'])
    || Buffer.byteLength(JSON.stringify(packet)) > MAX_HOSTED_CONTINUATION_INPUT_BYTES) return false;
  const {input_digest, ...material} = packet;
  return digestValue(material) === input_digest;
}

export function hostedContinuationRequest(packet, rawRequest) {
  return freezeResult({schema_version: 'are.request-context/v1', session_id: packet.cli_session_id,
    request_id: packet.reply_request_id, raw_request: rawRequest,
    objective_kind: null, requested_effects: [], target_refs: [], constraints: [], evidence_refs: [],
    field_postures: {request_id: 'inferred', raw_request: 'explicit', objective_kind: 'absent',
      requested_effects: 'absent', target_refs: 'absent', constraints: 'absent', evidence_refs: 'absent'},
    continuation_context: packet.continuation_context});
}

// Presence (including null/malformed) never falls back to lexical/default
// interpretation. Do this before learning, objective providers or ledger writes.
export function readHostedContinuationInput(message, hostedInputVerified, profile, modulePort) {
  const absent = freezeResult({ok: true, value: null, authority_effect: 'none'});
  const entry = message?.params?.additionalContext?.[REQUEST_CONTEXT_KEY];
  if (entry === undefined) return absent;
  let hint;
  try { hint = JSON.parse(entry.value); }
  catch { return fail('hosted-continuation-input', ['hosted-continuation.hint-invalid']); }
  if (!isRecord(hint)) return fail('hosted-continuation-input', ['hosted-continuation.hint-invalid']);
  if (!Object.hasOwn(hint, 'hosted_continuation_input')) return absent;
  if (Object.hasOwn(message.params.additionalContext, HOSTED_CONTINUATION_CONTEXT_KEY))
    return fail('hosted-continuation-input', ['hosted-continuation.context-collision']);
  if (!exact(entry, ['kind', 'value']) || entry.kind !== 'application'
    || !exact(hint, ['schema_version', 'raw_request', 'hosted_continuation_input'])
    || hint.schema_version !== 'are.request-context-hint/v1' || !nonEmptyString(hint.raw_request)) {
    return fail('hosted-continuation-input', ['hosted-continuation.hint-invalid']);
  }
  if (hostedInputVerified !== true) return fail('hosted-continuation-input', ['hosted-continuation.input-unverified']);
  const packet = hint.hosted_continuation_input;
  if (!validPacket(packet)) return fail('hosted-continuation-input', ['hosted-continuation.input-invalid']);
  const input = message.params?.input;
  if (message.method !== 'turn/start' || !Array.isArray(input) || input.length !== 1
    || !exact(input[0], ['type', 'text']) || input[0].type !== 'text' || input[0].text !== hint.raw_request
    || sha256HexText(hint.raw_request) !== packet.reply_sha256 || message.params.threadId !== packet.thread_id
    || message.params.cwd !== undefined && message.params.cwd !== packet.cwd) {
    return fail('hosted-continuation-input', ['hosted-continuation.native-input-mismatch']);
  }
  const request = hostedContinuationRequest(packet, hint.raw_request);
  const route = routeRequest(request, profile, modulePort);
  if (route.kind !== 'direct' || route.continuation_resolution?.accepted !== true) {
    return fail('hosted-continuation-input', route.reason_codes?.length ? route.reason_codes : ['hosted-continuation.routing-refused']);
  }
  const result = freezeResult({ok: true, value: {packet, request, route, message_digest: digestValue(message)}, authority_effect: 'none'});
  verifiedInputs.add(result.value);
  return result;
}
