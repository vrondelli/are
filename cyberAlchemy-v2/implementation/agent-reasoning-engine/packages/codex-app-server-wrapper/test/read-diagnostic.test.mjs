import assert from 'node:assert/strict';
import test from 'node:test';
import {classifyHostedReadFailure, isHostedReadFailureDiagnostic} from '../src/diagnostics.mjs';

test('operator and host use one browser-safe read diagnostic contract', async () => {
  const ui = await import('../client/read-diagnostic.js');
  assert.equal(ui.classifyHostedReadFailure, classifyHostedReadFailure);
  assert.equal(ui.isHostedReadFailureDiagnostic, isHostedReadFailureDiagnostic);
  for (const [error, explanation] of [
    [{code: 'rpc.request-timeout'}, /host read timed out/],
    [{code: 'rpc.transport-exited'}, /host connection was lost/],
    [{code: 'rpc.response-error'}, /ARE refused the host read/],
    [new Error('windows-client.runtime-response-invalid'), /response could not be verified/],
    [new Error('private'), /host read failed/],
  ]) {
    const diagnostic = classifyHostedReadFailure(error);
    for (const kind of ['runtime', 'history']) {
      const view = ui.hostedReadFailureView(diagnostic, kind);
      assert.match(view.message, explanation);
      assert.match(view.message, /no turn was resent/);
      assert.deepEqual(view.diagnostic, diagnostic);
      assert.notEqual(view.diagnostic, diagnostic);
      assert.notEqual(view.diagnostic.reason_codes, diagnostic.reason_codes);
    }
  }
});

test('operator read diagnostic view withholds forged classifications and arbitrary detail', async () => {
  const ui = await import('../client/read-diagnostic.js');
  const value = classifyHostedReadFailure({code: 'rpc.request-timeout'});
  for (const invalid of [null, {}, {...value, detail: 'PRIVATE_UI_SENTINEL'},
    {...value, classification: 'safe-to-resend'}, {...value, authority_effect: 'granted'},
    {...value, rpc_code: 'rpc.private'}, {...value, reason_codes: ['private.code']},
    {...value, reason_codes: Array(1)}, {...value, reason_codes: ['gateway.turn-history-stale']}]) {
    const view = ui.hostedReadFailureView(invalid);
    assert.equal(view.diagnostic, null);
    assert.match(view.message, /failure could not be verified/);
    assert.doesNotMatch(JSON.stringify(view), /PRIVATE|resend|granted|private\.code/);
  }
});

test('v2 hosted-read diagnostics retain only fixed stage and bounded native code; v1 remains exact',async()=>{
  const ui=await import('../client/read-diagnostic.js');
  const error={code:'rpc.response-error',message:'PRIVATE /private/thread Bearer secret',
    details:{code:-32602,data:{reason_codes:['gateway.turn-history-not-durable','PRIVATE']}}};
  const old=classifyHostedReadFailure(error);
  assert.equal(old.schema_version,'are.hosted-read-diagnostic/v1');
  assert.equal(Object.hasOwn(old,'read_stage'),false);
  for(const stage of ['thread-metadata','turn-list','audited-thread-read','runtime-projection','history-projection','not-observed']) {
    const value=classifyHostedReadFailure(error,{read_stage:stage});
    assert.equal(value.schema_version,'are.hosted-read-diagnostic/v2');
    assert.equal(value.read_stage,stage);assert.equal(value.native_error_code,-32602);
    assert.equal(isHostedReadFailureDiagnostic(value),true);
    for(const kind of ['runtime','history'])assert.deepEqual(ui.hostedReadFailureView(value,kind).diagnostic,value);
    assert.doesNotMatch(JSON.stringify(value),/PRIVATE|private|Bearer|secret/);
  }
  for(const code of ['-32602',-32769,-31999,0,1.5,NaN,Infinity,{private:'code'}])
    assert.equal(classifyHostedReadFailure({...error,details:{code}},{read_stage:'turn-list'}).native_error_code,null);
  assert.equal(classifyHostedReadFailure({code:'rpc.request-timeout',details:{code:-32602}},
    {read_stage:'turn-list'}).native_error_code,null);
  assert.equal(classifyHostedReadFailure(error,{read_stage:'/PRIVATE',detail:'secret'}).read_stage,'not-observed');
  const value=classifyHostedReadFailure(error,{read_stage:'thread-metadata'});
  for(const changed of [{read_stage:'PRIVATE'},{read_stage:null},{native_error_code:'-32602'},
    {native_error_code:7},{schema_version:'are.hosted-read-diagnostic/v3'},
    {schema_version:'are.hosted-read-diagnostic/v1'},{detail:'PRIVATE'},{authority_effect:'granted'},
    {rpc_code:'rpc.request-timeout',classification:'rpc-timeout',reason_codes:[]}]) {
    const forged={...value,...changed};
    assert.equal(isHostedReadFailureDiagnostic(forged),false);
    assert.equal(ui.hostedReadFailureView(forged).diagnostic,null);
  }
  const {read_stage,...missing}=value;assert.equal(isHostedReadFailureDiagnostic(missing),false);
});
