import assert from 'node:assert/strict';
import test from 'node:test';
import {nativeAdmissionDiagnostic} from '../src/native-admission-diagnostic.mjs';
test('native admission diagnostic distinguishes a retained deadline hold from a bounded RPC refusal', () => {
  const timeout = nativeAdmissionDiagnostic({inspect: () => ({status: 'held', reason: 'timeout', deadline_expired: true})}, Error('private text'));
  assert.equal(timeout.hold_reason, 'timeout'); assert.equal(timeout.deadline_expired, true);
  const transport = nativeAdmissionDiagnostic(null, {code: 'rpc.transport-closed'});
  assert.equal(transport.rpc_failure, 'rpc.transport-closed');
  const gateway = nativeAdmissionDiagnostic(null, {code: 'gateway.connection-closed', message: 'private details'});
  assert.equal(gateway.transport_failure, 'gateway.connection-closed');
  assert.equal(JSON.stringify(gateway).includes('private details'), false);
  assert.equal(nativeAdmissionDiagnostic(null, Error('windows-client.recovered-owner-admission-source-stale')).local_guard_reason,
    'windows-client.recovered-owner-admission-source-stale');
  const refusal = nativeAdmissionDiagnostic({inspect: () => ({status: 'held', reason: 'rpc-failed', deadline_expired: false})},
    {code: 'rpc.response-error', details: {code: -32070, data: {reason_codes: ['reasoning.preflight-blocked']}}});
  assert.equal(refusal.native_error_code, -32070); assert.equal(refusal.rpc_failure, 'rpc.response-error');
  assert.deepEqual(refusal.reason_codes, ['reasoning.preflight-blocked']); assert.equal(refusal.authority_effect, 'none');
});
test('native admission diagnostic never reflects private values or unbounded reason material', () => {
  const privateText = '/private/path?token=SECRET';
  const value = nativeAdmissionDiagnostic({inspect() {throw Error(privateText);}},
    {code: privateText, message: privateText, details: {code: 1234, data: {reason_codes: [privateText]}}});
  assert.equal(JSON.stringify(value).includes(privateText), false);
  assert.equal(value.window_status, 'unknown'); assert.equal(value.native_error_code, null);
  assert.deepEqual(value.reason_codes, []); assert.equal(value.authority_effect, 'none');
  const oversized = nativeAdmissionDiagnostic(null, {details: {data: {reason_codes: Array(9).fill('reason')}}});
  assert.deepEqual(oversized.reason_codes, []);
  assert.deepEqual(nativeAdmissionDiagnostic(null, {details: {data: {reason_codes: ['secret-token']}}}).reason_codes, []);
  assert.throws(() => value.reason_codes.push('forged'), TypeError);
});
// Open Questions: this offline projection does not prove installed acceptance.
test('owned diagnostics do not adopt uploaded observations, causes or accessors',()=>{
  const uploaded={schema_version:'are.owned-recovery-failure-observation/v1',guard_reason:'gateway.held-quarantine-retained-byte-limit'};
  assert.equal(nativeAdmissionDiagnostic(null,{cause:uploaded,owned_recovery_observation:uploaded}).owned_recovery_observation,null);
  const cyclic=Error('private');cyclic.cause=cyclic;
  assert.equal(nativeAdmissionDiagnostic(null,cyclic).owned_recovery_observation,null);
  let gets=0;const getter=Error('private');Object.defineProperty(getter,'cause',{get(){gets++;return uploaded;}});
  assert.equal(nativeAdmissionDiagnostic(null,getter).owned_recovery_observation,null);assert.equal(gets,0);
  const trapped=new Proxy({}, {getOwnPropertyDescriptor(){throw Error('private trap');}});
  assert.equal(nativeAdmissionDiagnostic(null,trapped).owned_recovery_observation,null);
});
test('owned binding refusals remain closed but distinguish writer recovery from native turn failure',()=>{
  const d=nativeAdmissionDiagnostic(null,{code:'rpc.response-error',details:{code:-32104,
    data:{reason_codes:['binding.disconnected-recovery-unverified','binding.host-identity-mismatch','private arbitrary text']}}});
  assert.equal(d.native_error_code,-32104);
  assert.deepEqual(d.reason_codes,['binding.disconnected-recovery-unverified','binding.host-identity-mismatch']);
  assert.equal(JSON.stringify(d).includes('private arbitrary text'),false);
});
