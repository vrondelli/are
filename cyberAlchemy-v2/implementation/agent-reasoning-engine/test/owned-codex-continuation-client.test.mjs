import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {callOwnedCodexContinuation} from '../src/owned-codex-continuation-client.mjs';
import {materializeProductClosure} from '../src/product.mjs';
import {materializeStandaloneDistribution} from '../src/distribution.mjs';
import {digestValue} from '../packages/codex-app-server-wrapper/src/canonical.mjs';

const input=()=>({schema_version:'are.owned-codex-continuation-request/v1',connection:{url:'http://127.0.0.1:4317/',token:'fixture-token'},body:{thread_id:'owned-thread'}});
const success=()=>new Response(JSON.stringify({ok:true,value:{entries:[],authority_effect:'none'}}),{status:200});
test('thin client sends exact body only to existing owned status endpoint, never inventing a route or turn',async()=>{
  const body=input();let calls=0;
  const result=await callOwnedCodexContinuation('status',body,{fetch:async(url,options)=>{
    calls++;assert.equal(url.href,'http://127.0.0.1:4317/api/continuation/status');assert.equal(options.method,'POST');
    assert.equal(options.redirect,'error');assert.equal(options.headers.authorization,'Bearer fixture-token');
    assert.deepEqual(JSON.parse(options.body),body.body);assert.ok(options.signal instanceof AbortSignal);return success();}});
  assert.equal(result.ok,true);assert.equal(result.model_turn_started,false);assert.equal(calls,1);
  assert.doesNotMatch(JSON.stringify(result),/fixture-token|4317/);
});
test('closed envelope and loopback literal URL refuse unsafe destination/credential/proof changes before sending',async()=>{
  for(const change of [v=>v.extra=true,v=>v.connection.extra=true,v=>v.connection.token='secret value',v=>v.connection.token=12345678,
    v=>v.connection.token=['fixture-token'],v=>v.body.proof={},
    v=>v.body.thread_id=' ',...['https://127.0.0.1:4317/','http://example.com:4317/','http://localhost:4317/',
      'http://127.1:4317/','http://2130706433:4317/','http://0x7f000001:4317/',
      'http://127.0.0.1:0/','http://user:password@127.0.0.1:4317/','http://127.0.0.1:4317/not-root',
      'http://127.0.0.1:4317/?token=secret','http://127.0.0.1:4317/#secret'].map(url=>v=>v.connection.url=url)]) {
    const value=input();change(value);let calls=0;
    const result=await callOwnedCodexContinuation('status',value,{fetch:()=>{calls++;throw Error('must not send');}});
    assert.equal(result.ok,false);assert.equal(result.outcome,'not-sent');assert.equal(calls,0);
  }
});
const originate=()=>({...input(),body:{thread_id:'owned-thread',request_key:'original-key',plan:{options:[{}],
  next_action:{action_id:'next',description:'Already scoped next action',scope:{objective_kind:'implement',requested_effects:['implementation'],
    target_refs:['bounded-tests'],constraints:['Offline only']},authorization_ref:'user:fixture'}}}});
function originatedValue() {
  const proposed=originate().body.plan.next_action;
  const source_request={raw_request:'Implement bounded tests',...proposed.scope,evidence_refs:[],field_postures:{request_id:'inferred',
    raw_request:'explicit',objective_kind:'explicit',requested_effects:'explicit',target_refs:'explicit',constraints:'explicit',evidence_refs:'absent'}};
  const receipt={schema_version:'are.cli-route-receipt/v1',session_id:'owner-session',request_id:'source-request',
    request_digest:digestValue(source_request),decision_profile_digest:'a'.repeat(64),route_decision_digest:'b'.repeat(64),authority_effect:'none'};
  const h={schema_version:'are.cli-continuation-handoff/v1',session_id:'owner-session',issued_request_id:'source-request',source_request,
    source_receipt:{...receipt,receipt_digest:digestValue(receipt)},next_action:{objective_id:'actual-native-objective',...proposed},
    decision_profile_digest:receipt.decision_profile_digest,authority_effect:'none'};
  return {ok:true,kind:'originated',handoff:{...h,handoff_digest:digestValue(h)},origin_digest:'c'.repeat(64),decision_kind:'gate',
    completion_scope:'native-turn-only',authority_effect:'none'};
}
test('originate response binds receipt to exact source request, not only independent resealed hashes',async()=>{
  const fetch=async()=>new Response(JSON.stringify({ok:true,value:originatedValue()}));
  assert.equal((await callOwnedCodexContinuation('originate',originate(),{fetch})).ok,true);
  for(const change of [h=>h.source_request.raw_request='Different original request',h=>h.source_request.target_refs=['different-scope']]) {
    const value=originatedValue();change(value.handoff);const {handoff_digest,...material}=value.handoff;
    value.handoff.handoff_digest=digestValue(material);
    const result=await callOwnedCodexContinuation('originate',originate(),{fetch:async()=>new Response(JSON.stringify({ok:true,value}))});
    assert.equal(result.ok,false);assert.equal(result.outcome,'unknown');assert.equal(result.inspect_required,true);
  }
});
test('action/scope primitive bounds are checked before send; post-dispatch validation exceptions remain unknown',async()=>{
  for(const change of [v=>v.body.plan.next_action.action_id={},v=>v.body.plan.next_action.description='x'.repeat(2049),
    v=>v.body.plan.next_action.authorization_ref=[],v=>v.body.plan.next_action.scope.constraints=[{}]]) {
    const value=originate();change(value);let calls=0;
    assert.equal((await callOwnedCodexContinuation('originate',value,{fetch:async()=>{calls++;return success();}})).outcome,'not-sent');
    assert.equal(calls,0);
  }
  // This bounded JSON is parsable, but exceeds recursion limits during validation.
  const deep='{"ok":true,"value":{"authority_effect":"none","scope":'+ '['.repeat(15000)+'0'+']'.repeat(15000)+'}}';
  const result=await callOwnedCodexContinuation('originate',originate(),{fetch:async()=>new Response(deep)});
  assert.equal(result.ok,false);assert.equal(result.outcome,'unknown');assert.equal(result.inspect_required,true);
  assert.deepEqual(result.reason_codes,['owned-codex-continuation.response-invalid']);
});
test('origination cannot upload source/proof/native alias or select another action count',async()=>{
  for(const change of [v=>v.body.proof={},v=>v.body.plan.next_action.objective_id='alias',v=>v.body.source={},
    v=>v.body.plan.options.push({}),v=>v.body.plan={handoff:{}}]) {
    const value=originate();change(value);
    assert.equal((await callOwnedCodexContinuation('originate',value,{fetch:()=>{throw Error('must not send');}})).outcome,'not-sent');
  }
  for(const operation of ['turn/start','handoff','reconcile','activate'])assert.equal((await callOwnedCodexContinuation(operation,input())).outcome,'not-sent');
});
test('lost/malformed/oversized mutating response stays unknown, requires inspection and is never retried',async()=>{
  for(const fetch of [async()=>{throw Error('fixture-token must never print');},async()=>new Response('bad fixture-token'),
    async()=>new Response('x'.repeat(1024*1024+1)),async()=>new Response(JSON.stringify({ok:true,value:{authority_effect:'approved'}}))]) {
    let count=0;
    const result=await callOwnedCodexContinuation('originate',originate(),{fetch:async(...args)=>{count++;return fetch(...args);}});
    assert.equal(result.ok,false);assert.equal(result.outcome,'unknown');assert.equal(result.inspect_required,true);assert.equal(count,1);
    assert.doesNotMatch(JSON.stringify(result),/fixture-token/);
  }
});
test('owner refusal is visible but arbitrary diagnostics/credentials are not echoed',async()=>{
  const result=await callOwnedCodexContinuation('originate',originate(),{fetch:async()=>new Response(JSON.stringify({ok:false,
    reason:'host-continuation.originating-initial-owner-held'}),{status:409})});
  assert.equal(result.owner_reason,'host-continuation.originating-initial-owner-held');assert.equal(result.outcome,'unknown');
  assert.equal(result.inspect_required,true);
  for(const reason of ['fixture-token','windows-client.fixture-token','user text and secret']) {
    const refused=await callOwnedCodexContinuation('originate',originate(),{fetch:async()=>new Response(JSON.stringify({ok:false,reason}),{status:409})});
    assert.doesNotMatch(JSON.stringify(refused),/fixture-token|user text/);
  }
});
test('reflected successful value and expanded owner result cannot publish secrets or claim a new handoff',async()=>{
  for(const value of [{authority_effect:'none',entries:[],secret:'fixture-token'},
    {authority_effect:'none',entries:[],unexpected:'expanded'},
    {authority_effect:'none',kind:'staged',handoff_digest:'a'.repeat(64),secret:'fixture-token'}]) {
    const result=await callOwnedCodexContinuation('status',input(),{fetch:async()=>new Response(JSON.stringify({ok:true,value}))});
    assert.equal(result.ok,false);assert.doesNotMatch(JSON.stringify(result),/fixture-token|expanded/);
  }
  const uncertain=await callOwnedCodexContinuation('originate',originate(),{fetch:async()=>new Response(JSON.stringify({ok:false,
    reason:'host-continuation.originating-unavailable'}),{status:409})});
  assert.equal(uncertain.outcome,'unknown');assert.equal(uncertain.inspect_required,true);
});
test('caller mutation during response await cannot rewrite operation identity or exact reply bytes',async()=>{
  const value=input();let release;
  const gate=new Promise(done=>{release=done;});let sent;
  const running=callOwnedCodexContinuation('status',value,{fetch:async(url,options)=>{sent=JSON.parse(options.body);await gate;return success();}});
  value.body.thread_id='foreign';value.connection.url='http://evil.invalid/';release();
  assert.equal((await running).ok,true);assert.deepEqual(sent,{thread_id:'owned-thread'});
});
const abandon=()=>({...input(),body:{thread_id:'owned-thread',handoff_digest:'a'.repeat(64),admission_digest:'b'.repeat(64),disposition:'abandon'}});
const abandoned=(body,already=false)=>({kind:'abandoned',handoff_digest:body.handoff_digest,admission_digest:body.admission_digest,
  native_turn_interrupted:false,successor_issued:false,already_non_actionable:already,authority_effect:'none'});
test('explicit abandon reuses exact reconciliation endpoint and validates both returned owner identities',async()=>{
  for(const already of [false,true]) {
    const value=abandon();let count=0;
    const result=await callOwnedCodexContinuation('abandon',value,{fetch:async(url,options)=>{
      count++;assert.equal(url.href,'http://127.0.0.1:4317/api/continuation/reconcile');
      assert.deepEqual(JSON.parse(options.body),value.body);assert.equal(options.redirect,'error');
      return new Response(JSON.stringify({ok:true,value:abandoned(value.body,already)}));}});
    assert.equal(count,1);assert.equal(result.ok,true);assert.equal(result.model_turn_started,false);
    assert.equal(result.value.already_non_actionable,already);
  }
});
test('abandon refuses resume/retry/extra proof and malformed tuples before dispatch',async()=>{
  for(const change of [v=>v.body.disposition='resume',v=>v.body.disposition='retry',v=>delete v.body.admission_digest,
    v=>v.body.admission_digest='not-a-hash',v=>v.body.handoff_digest='A'.repeat(64),v=>v.body.native_turn_id='uploaded',
    v=>v.body.successor={},v=>v.body.terminal={},v=>v.body.thread_id='foreign\n']) {
    const value=abandon();change(value);let count=0;
    const result=await callOwnedCodexContinuation('abandon',value,{fetch:async()=>{count++;return success();}});
    assert.equal(result.outcome,'not-sent');assert.equal(count,0);
  }
});
test('abandon cannot accept interruption, successor, stale identity or expanded result claims',async()=>{
  for(const change of [v=>v.native_turn_interrupted=true,v=>v.successor_issued=true,v=>v.handoff_digest='c'.repeat(64),
    v=>v.admission_digest='c'.repeat(64),v=>v.already_non_actionable='confirmed',v=>v.extra='owner confirmation',
    v=>v.kind='resumed']) {
    const value=abandon(),responseValue=abandoned(value.body);change(responseValue);let count=0;
    const result=await callOwnedCodexContinuation('abandon',value,{fetch:async()=>{count++;
      return new Response(JSON.stringify({ok:true,value:responseValue}));}});
    assert.equal(result.ok,false);assert.equal(result.outcome,'unknown');assert.equal(result.inspect_required,true);assert.equal(count,1);
  }
});
test('abandon transport loss and persistence refusal remain unknown and are never automatically repeated',async()=>{
  for(const fetch of [async()=>{throw Error('fixture-token');},async()=>new Response(JSON.stringify({ok:false,
    reason:'host-continuation.unavailable'}),{status:409}),async()=>new Response(JSON.stringify({ok:true,
    value:{...abandoned(abandon().body),secret:'fixture-token'}}))]) {
    let count=0;const result=await callOwnedCodexContinuation('abandon',abandon(),{fetch:async(...args)=>{count++;return fetch(...args);}});
    assert.equal(result.outcome,'unknown');assert.equal(result.inspect_required,true);assert.equal(count,1);
    assert.doesNotMatch(JSON.stringify(result),/fixture-token/);
  }
});
async function localServer(t,handler) {
  const server=createServer(handler);await new Promise(done=>server.listen(0,'127.0.0.1',done));
  t.after(async()=>{server.closeAllConnections();await new Promise(done=>server.close(done));});
  return `http://127.0.0.1:${server.address().port}/`;
}
test('real HTTP redirect is not followed and real HTTP deadline bounds unknown operation',async t=>{
  let redirected=0;
  const url=await localServer(t,(request,response)=>{if(request.url.includes('/target')){redirected++;response.end('{}');}
    else response.writeHead(307,{location:'/target'}).end();});
  const value=originate();value.connection.url=url;
  assert.equal((await callOwnedCodexContinuation('originate',value)).outcome,'unknown');assert.equal(redirected,0);
  value.connection.url=await localServer(t,()=>{});
  const result=await callOwnedCodexContinuation('originate',value,{timeout_ms:50});
  assert.equal(result.outcome,'unknown');assert.equal(result.inspect_required,true);
});
test('actual ARE CLI dispatches declared source command; invalid stdin emits one credential-free held result',async()=>{
  const script=fileURLToPath(new URL('../bin/are.mjs',import.meta.url));
  const child=spawn(process.execPath,[script,'codex-continuation','status'],{stdio:['pipe','pipe','pipe']});
  let stdout='',stderr='';child.stdout.on('data',chunk=>stdout+=chunk);child.stderr.on('data',chunk=>stderr+=chunk);
  const exit=new Promise(done=>child.once('exit',done));child.stdin.end('malformed fixture-token');
  assert.equal(await exit,2);assert.equal(stderr,'');assert.equal(stdout.trim().split('\n').length,1);
  assert.equal(JSON.parse(stdout).ok,false);assert.doesNotMatch(stdout,/fixture-token/);
  const closure=materializeProductClosure();
  for(const suffix of ['bin/are-codex-continuation.mjs','src/owned-codex-continuation-client.mjs'])
    assert.ok(closure.files.some(row=>row.path.endsWith(suffix)),`Core source closure must include ${suffix}`);
});
test('copied standalone source includes CLI caller dependencies and runs outside the checkout',async()=>{
  const temporary=mkdtempSync(resolve(tmpdir(),'are-continuation-source-'));
  try {
    const output=resolve(temporary,'distribution');materializeStandaloneDistribution(output);
    const script=resolve(output,'cyberAlchemy-v2/implementation/agent-reasoning-engine/bin/are.mjs');
    const child=spawn(process.execPath,[script,'codex-continuation','status'],{cwd:temporary,stdio:['pipe','pipe','pipe']});
    let stdout='',stderr='';child.stdout.on('data',chunk=>stdout+=chunk);child.stderr.on('data',chunk=>stderr+=chunk);
    const exited=new Promise(done=>child.once('exit',done));child.stdin.end('invalid fixture-token');
    assert.equal(await exited,2);assert.equal(stderr,'');assert.equal(JSON.parse(stdout).outcome,'not-sent');
    assert.doesNotMatch(stdout,/fixture-token/);
  }finally{rmSync(temporary,{recursive:true,force:true});}
});
