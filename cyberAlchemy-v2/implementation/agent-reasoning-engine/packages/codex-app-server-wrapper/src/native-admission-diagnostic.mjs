// Read-only, closed failure projection. Never reflects RPC text, paths, tokens,
// prompts or proofs, and never authorizes admission/retry/hold release.
import {isGatewaySessionFaultReason} from './gateway-fault-contract.mjs';
import {OWNED_NATIVE_REFUSAL_CODES} from './owned-native-refusal-codes.mjs';
import {inspectOwnedRecoveredGatewayFailure} from './owned-recovered-gateway-client.mjs';
const holds = new Set(['timeout', 'http-disconnected', 'terminal-before-settlement', 'native-failed',
  'native-interrupted', 'rpc-failed', 'owner-closed', 'connection-unavailable', 'admission-invalidated',
  'retention-failed', 'proof-unavailable', 'clock-invalid']);
const rpcFailures = new Set(['rpc.response-error', 'rpc.request-timeout', 'rpc.transport-closed',
  'rpc.transport-failed', 'rpc.transport-exited', 'rpc.closed', 'rpc.invalid-json',
  'rpc.continuity-notification-invalid', 'rpc.server-request-id-collision']);
const nativeCodes = new Set([-32070, -32071, -32072, -32102, -32104, -32600, -32601, -32602, -32603]);
const engineCodes = new Set(['reasoning.preflight-blocked', 'reasoning.preflight-failed',
  'objective.transition-evidence-required', 'objective.scope-thread-binding-invalid',
  'context.inline-overflow', 'context.source-drift',
  'binding.unowned','binding.host-assertion-invalid','binding.host-identity-mismatch','binding.store-drift',
  'binding.generation-mismatch','binding.not-active','binding.expired','binding.verification-failed',
  'binding.disconnected-recovery-unavailable','binding.disconnected-recovery-unverified','binding.disconnected-recovery-stale',
  'binding.handover-identity-mismatch','binding.handover-unverified','binding.handover-stale','binding.persistence-indeterminate']);
const localGuards = new Set(OWNED_NATIVE_REFUSAL_CODES);
const transports = new Set(['gateway.delivery-buffer-too-large', 'gateway.delivery-line-too-large',
  'gateway.invalid-delivery-json', 'gateway.invalid-delivery-envelope', 'gateway.delivery-sequence-gap',
  'gateway.delivery-handler-rejected', 'gateway.handshake-too-large', 'gateway.invalid-connect-receipt',
  'gateway.connect-binding-mismatch', 'gateway.desktop-backend-binding-mismatch', 'gateway.invalid-resume-watermark',
  'gateway.connection-handler-failed', 'gateway.connection-handler-rejected', 'gateway.connection-failed',
  'gateway.connection-closed']);
export function nativeAdmissionDiagnostic(window, error) {
  let observed;
  try { observed = window?.inspect(); } catch { observed = null; }
  const codes = error?.details?.data?.reason_codes;
  const reasonCodes = Array.isArray(codes) && codes.length <= 8 ? codes.filter(code =>
    typeof code === 'string' && (engineCodes.has(code) || isGatewaySessionFaultReason(code))) : [];
  return Object.freeze({schema_version: 'are.native-admission-diagnostic/v1',
    window_status: ['open', 'held', 'settled', 'retired'].includes(observed?.status) ? observed.status : 'unknown',
    hold_reason: holds.has(observed?.reason) ? observed.reason : 'unknown',
    deadline_expired: typeof observed?.deadline_expired === 'boolean' ? observed.deadline_expired : null,
    rpc_failure: rpcFailures.has(error?.code) ? error.code : 'other',
    transport_failure: transports.has(error?.code) ? error.code : null,
    gateway_fault_reason: isGatewaySessionFaultReason(error?.fault_reason_code) ? error.fault_reason_code : null,
    local_guard_reason: localGuards.has(error?.message) ? error.message : null,
    native_error_code: nativeCodes.has(error?.details?.code) ? error.details.code : null,
    owned_recovery_observation: inspectOwnedRecoveredGatewayFailure(error),
    reason_codes: Object.freeze(reasonCodes), authority_effect: 'none'});
}

// Open Questions: actual native acceptance/fault/load closure belongs to the
// finishing DAG. This projection reports failure, not an acceptance receipt.
