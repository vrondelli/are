import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {digestValue} from '../packages/codex-app-server-wrapper/src/canonical.mjs';
import {GATEWAY_CONNECTED_SCHEMA, GATEWAY_DELIVERY_SCHEMA, GATEWAY_PREPARED_PROMPT_GET, GATEWAY_REQUEST_META_KEY} from '../packages/codex-app-server-wrapper/src/gateway.mjs';
import {hostedMcpHookProfile} from '../packages/codex-app-server-wrapper/src/hosted-hook-profile.mjs';
import {materializePreparedPromptEvidence} from '../packages/codex-app-server-wrapper/src/prepared-prompt-evidence.mjs';
import {createHookMcpServer} from '../packages/are-mcp-server/src/hook-server.mjs';
import {isBoundPromptProjection} from '../src/hook-projection.mjs';
import {decide} from '../src/decision-cli.mjs';
import {verifyHostedInput} from '../packages/codex-app-server-wrapper/src/hosted-input-attestation.mjs';
import {REQUEST_CONTEXT_KEY} from '../packages/codex-app-server-wrapper/src/request-context.mjs';
import {GATEWAY_COMPLETED_OBJECTIVE_GET, materializeCompletedObjectiveOrigin} from '../packages/codex-app-server-wrapper/src/completed-objective-origin.mjs';
import {runPreparedHooksCliJourney,requirePreparedProviderEntry} from '../packages/codex-app-server-wrapper/scripts/prepared-hooks-cli-journey.mjs';

const sourceTest = process.platform === 'win32' ? test.skip : test;
const client = resolve(import.meta.dirname, '../packages/codex-app-server-wrapper/bin/are-codex-windows-client.mjs');
const runner = resolve(import.meta.dirname, '../bin/are-hook-callback.mjs');
const checkout = realpathSync(resolve(import.meta.dirname, '../../..'));
function packet(query, {route_id = 'CA2-ROUTE-RESEARCH', native_id = null} = {}) {
  // Explicit mock receipt. This fixture tests the real Node client/callback,
  // not production wrapper preparation or native Codex hook execution.
  const expected = {thread_id: query.threadId, request_key: query.requestKey, request_binding_digest: query.requestBindingDigest, prompt_sha256: query.promptSha256,
    ...(query.inputDigest === undefined ? {} : {input_digest: query.inputDigest, entry_digest: query.entryDigest,
      handoff_digest: query.handoffDigest, semantic_binding_digest: query.semanticBindingDigest})};
  const material = {schema_version: 'are.codex-model-entry-receipt/v1', source: 'direct', thread_ref: `backend-thread:${digestValue(query.threadId)}`,
    request_binding_digest: query.requestBindingDigest, route_id, plan_context_digest: null, authority_effect: 'none'};
  for (const key of ['forwarded_message_digest','objective_resolution_digest','objective_state_digest','objective_id_digest',
    'requirement_continuity_digest','route_decision_digest','context_envelope_digest','semantic_state_digest','reasoning_checkpoint_digest']) material[key] = 'a'.repeat(64);
  if (native_id !== null) material.objective_id_digest = digestValue(native_id);
  return materializePreparedPromptEvidence(expected, {...material, receipt_digest: digestValue(material)});
}
async function fixture(t, {ackFirst = false, missingCwd = false, signed = false, preflightHold = false, nativeCwd = checkout,
  holdRuntime = false, originating = false, holdOrigin = false, sourceDescription = null} = {}) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'are-prepared-cli-'))), socketPath = join(directory, 'gateway.sock');
  const statePath = join(directory, 'state.json'), connectionPath = join(directory, 'callback.json'), hooksPath = join(directory, 'hooks.json');
  writeFileSync(hooksPath, JSON.stringify(hostedMcpHookProfile()), {mode: 0o600});
  let peer, sequence = 0, child, pendingMessage, turnSeen;
  const seenTurns = [], waitingTurns = [];
  const turnSignal = new Promise(resolveSeen => {turnSeen = resolveSeen;}), calls = [];
  let runtimeMessage, runtimeSeen;
  const runtimeSignal = new Promise(resolveSeen => {runtimeSeen = resolveSeen;});
  let originSeen, originHolding = holdOrigin;
  const originSignal = new Promise(resolveSeen => {originSeen = resolveSeen;}), originPending = [];
  const receiptOptions = originating ? {route_id: 'CA2-ROUTE-IMPLEMENT', native_id: 'mock-native-objective'} : {};
  const send = message => peer.write(JSON.stringify({schema_version: GATEWAY_DELIVERY_SCHEMA, sequence: ++sequence, message}) + '\n');
  const reply = (message, result) => send({jsonrpc: '2.0', id: message.id, result});
  const server = createServer(socket => {
    peer = socket; let buffer = '', handshaken = false;
    socket.on('data', chunk => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1); if (!line) continue;
        const message = JSON.parse(line);
        if (!handshaken) {
          handshaken = true;
          socket.write(JSON.stringify({schema_version: GATEWAY_CONNECTED_SCHEMA, ok: true, consumer_id: 'codex:human-chat',
            lane: 'interaction-bound', backend_adapter_id: 'codex-app-server/v1', resumed: false,
            continuity: {resume_token: 'private-fixture-token', resume_token_digest: digestValue('private-fixture-token'), acknowledged_through: 0}, authority_effect: 'none'}) + '\n'); continue;
        }
        if (message.schema_version || message.id === undefined) continue;
        calls.push(message.method);
        if (message.method === GATEWAY_COMPLETED_OBJECTIVE_GET && originating) {
          const hint = JSON.parse(pendingMessage.params.additionalContext[REQUEST_CONTEXT_KEY].value);
          assert.equal(hint.field_postures.objective_kind, 'explicit', 'scope belongs to original signed intake, not origination');
          const context = {schema_version: 'are.request-context/v1', request_id: 'mock-original-native-request', raw_request: sourceDescription ?? hint.raw_request,
            objective_kind: hint.objective_kind, requested_effects: hint.requested_effects, target_refs: hint.target_refs, constraints: hint.constraints,
            evidence_refs: ['mock:original-signed-scope'], field_postures: {...hint.field_postures, request_id: 'inferred', raw_request: 'explicit', evidence_refs: 'inferred'}};
          // Mock source evidence only; actual owner association is verified by
          // the separate real gateway/fakeChild test, not this CLI fixture.
          const {schema_version: ignored, request_id, ...request} = context;
          const routed = decide('route', {schema_version: 'are.cli-request/v1', session_id: 'mock-source-query', request_id, request});
          const expected = {thread_id: message.params.threadId, request_key: message.params.requestKey,
            request_binding_digest: message.params.requestBindingDigest, prompt_sha256: message.params.promptSha256, turn_id: message.params.turnId};
          const proof = materializeCompletedObjectiveOrigin({...expected, native_objective_id: receiptOptions.native_id, source_context: context,
            model_entry_receipt: packet(message.params, receiptOptions).model_entry_receipt,
            completion_frontier_digest: 'b'.repeat(64), completion_checkpoint_digest: 'c'.repeat(64), completion_message_digest: 'd'.repeat(64),
            decision_profile_digest: routed.receipt.decision_profile_digest});
          if (originHolding) {originPending.push({message, proof}); originSeen();} else reply(message, proof);
          continue;
        }
        if (message.method === 'thread/read' && holdRuntime) {runtimeMessage = message; runtimeSeen(); continue;}
        if (message.method === 'turn/start') {
          pendingMessage = message;
          if (waitingTurns.length) waitingTurns.shift()(message); else seenTurns.push(message);
          if (preflightHold) send({jsonrpc: '2.0', id: message.id, error: {code: -32070, message: 'ARE preflight failed',
            data: {ok: false, authority_effect: 'none', reason_codes: ['hosted-continuation.objective-and-settlement-join-required']}}});
          else if (ackFirst) reply(message, {turn: {id: 'native-turn'}});
          turnSeen(); continue;
        }
        if (message.method === GATEWAY_PREPARED_PROMPT_GET && ackFirst) {
          send({jsonrpc: '2.0', id: message.id, error: {code: -32000, message: 'prepared entry no longer pending'}}); continue;
        }
        const result = message.method === 'initialize' ? {platformFamily: 'unix', userAgent: 'fixture'}
          : message.method === 'thread/start' ? {thread: {id: 'native-thread'}, instructionSources: []}
          : message.method === 'thread/read' ? {thread: {id: 'native-thread', status: {type: 'idle'}, ...(missingCwd ? {} : {cwd: nativeCwd})}}
          : message.method === 'thread/turns/list' ? {data: [], nextCursor: null}
          : message.method === 'mcpServerStatus/list' ? {data: [{name: 'are_hosted_hook_relay', runtimeStatus: 'connected', toolsError: null,
              tools: {are_hook_observe: {name: 'are_hook_observe'}}}], nextCursor: null}
          : message.method === 'hooks/list' ? {data: [{hooks: ['user_prompt_submit','pre_tool_use','stop'].map(name => ({
              key: `${hooksPath}:${name}:0:0`, sourcePath: hooksPath, enabled: true, trustStatus: 'trusted', currentHash: 'sha256:' + 'a'.repeat(64)}))}], nextCursor: null}
          : message.method === GATEWAY_PREPARED_PROMPT_GET ? packet(message.params, receiptOptions) : {available: false};
        reply(message, result);
      }
    });
  });
  await new Promise(done => server.listen(socketPath, done));
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit'); child.kill('SIGTERM');
      let timer;
      await Promise.race([exited, new Promise(done => {timer = setTimeout(done, 1000);})]); clearTimeout(timer);
      if (child.exitCode === null && child.signalCode === null) {child.kill('SIGKILL'); await exited;}
    }
    peer?.destroy(); await new Promise(done => server.close(done)); rmSync(directory, {recursive: true, force: true});
  });
  child = spawn(process.execPath, [client, '--socket', socketPath, '--repository-root', checkout, '--state-file', statePath,
    '--hook-connection-file', connectionPath, '--hook-continuation-state', '--hook-prepared-prompts', '--require-mcp-hook-relay',
    '--require-restricted-mcp-catalog', '--port', '0', '--token', 'fixture-token'],
    {stdio: ['ignore', 'ignore', 'pipe'], env: {...process.env, CODEX_HOME: directory,
      ARE_HOSTED_INPUT_ATTESTATION_KEY: signed ? 'a'.repeat(64) : ''}});
  const ready = await new Promise((done, reject) => {
    let text = ''; const timer = setTimeout(() => reject(Error('mock client ready timed out: ' + text)), 7000);
    child.once('exit', code => {clearTimeout(timer); reject(Error('mock client exited: ' + code + ' ' + text));});
    child.stderr.on('data', chunk => {text += chunk; const line = text.split('\n').find(value => value.includes('are.codex-windows-client-ready/v1'));
      if (line) {clearTimeout(timer); done(JSON.parse(line));}});
  });
  const post = (path, body) => fetch(ready.url + path, {method: 'POST', headers: {authorization: 'Bearer fixture-token', 'content-type': 'application/json'}, body: JSON.stringify(body)});
  assert.equal((await post('api/threads', {cwd: checkout, requestKey: 'thread-request'})).status, 201);
  const invoke = async event => {
    const hook = spawn(process.execPath, [runner, connectionPath, '--fail-closed-tools', '--fail-closed-bound-prompts'], {stdio: ['pipe','pipe','pipe']});
    let stdout = '', stderr = ''; hook.stdout.on('data', part => {stdout += part;}); hook.stderr.on('data', part => {stderr += part;});
    const exited = once(hook, 'exit'); hook.stdin.end(JSON.stringify(event)); const [status] = await exited;
    return {status, stdout, stderr};
  };
  return {post, invoke, calls, statePath, connectionPath, turnSignal, runtimeSignal, originSignal,
    connection:{url:ready.url,token:'fixture-token'},
    nextTurn() {return seenTurns.length ? Promise.resolve(seenTurns.shift()) : new Promise(done => waitingTurns.push(done));},
    holdRuntimeReads() {holdRuntime = true; preflightHold = true;},
    get: path => fetch(ready.url + path, {headers: {authorization: 'Bearer fixture-token'}}),
    releaseOrigin() {originHolding = false; for (const {message, proof} of originPending.splice(0)) reply(message, proof);},
    get pendingMessage() {return pendingMessage;},
    releaseRuntime() {reply(runtimeMessage, {thread: {id: 'native-thread', status: {type: 'idle'}, cwd: checkout}});},
    accept(nativeId = 'native-turn') {reply(pendingMessage, {turn: {id: nativeId}});},
    terminal(nativeId = 'native-turn') {send({jsonrpc: '2.0', method: 'turn/completed', params: {threadId: 'native-thread', turn: {id: nativeId, status: 'completed'}}});}};
}

for (const transport of ['command','mcp']) sourceTest(`actual owned CLI joins fresh pending v3 through strict ${transport} callback and exact acceptance`, {timeout: 15000}, async t => {
  const f = await fixture(t), text = '  Research context approaches: café 🌿.\n ';
  const pending = f.post('api/turns', {threadId: 'native-thread', requestKey: 'initial-prompt', text}); await f.turnSignal;
  const event = {hook_event_name: 'UserPromptSubmit', session_id: 'native-thread', turn_id: 'native-turn', cwd: checkout, prompt: text};
  assert.equal(JSON.parse(readFileSync(f.statePath, 'utf8')).pending_turn.prompt_admission, null);
  const heldHandoff = continuationHandoff();
  for (const [path, body] of [['api/continuation/handoff', {thread_id: 'native-thread', handoff: heldHandoff}],
    ['api/continuation/reply', {thread_id: 'native-thread', handoff_digest: heldHandoff.handoff_digest,
      cwd: checkout, raw_reply: text, reply_request_id: 'held-reply', semantic_assessment: {}, continuation_plan: null}]]) {
    const result = await f.post(path, body);
    assert.equal(result.status, 409); assert.equal((await result.json()).reason, 'windows-client.continuation-pending-turn-conflict');
  }
  const pendingStatus = await f.post('api/continuation/status', {thread_id: 'native-thread'});
  assert.equal(pendingStatus.status, 200); assert.deepEqual((await pendingStatus.json()).value.entries, []);
  let stdout;
  if (transport === 'command') {const result = await f.invoke(event); assert.equal(result.status, 0, result.stderr); stdout = JSON.parse(result.stdout);}
  else {const relay = createHookMcpServer({connection_path: f.connectionPath, fail_closed_bound_prompts: true});
    stdout = (await relay.callTool('are_hook_observe', {event})).structuredContent;}
  assert.equal(isBoundPromptProjection({ok: true, kind: 'direct', stdout}, event), true);
  const consumed = JSON.parse(readFileSync(f.statePath, 'utf8')).pending_turn;
  assert.equal(consumed.schema_version, 'are.codex-client-pending-turn/v3'); assert.equal(consumed.prompt_admission.native_turn_id, 'native-turn');
  f.accept(); assert.equal((await pending).status, 202);
  const accepted = JSON.parse(readFileSync(f.statePath, 'utf8')).last_turn_result;
  assert.equal(accepted.request_binding_digest, consumed.request_binding_digest); assert.equal(accepted.cwd, checkout);
  const tool = await f.invoke({hook_event_name: 'PreToolUse', session_id: event.session_id, turn_id: event.turn_id, cwd: checkout,
    tool_name: 'exec_command', tool_use_id: 'fixture-tool', tool_input: {cmd: 'never executed'}});
  assert.equal(JSON.parse(tool.stdout).hookSpecificOutput.permissionDecision, 'deny');
  f.terminal();
  const status = await f.post('api/continuation/status', {thread_id: event.session_id});
  assert.equal((await status.json()).value.entries.length, 0, 'Initial completion is observation only, not a fabricated CLI handoff.');
  const replay = await f.post('api/turns', {threadId: event.session_id, requestKey: 'initial-prompt', text});
  assert.equal((await replay.json()).value.historical_only, true);
  assert.equal(f.calls.filter(method => method === 'initialize').length, 1);
  assert.equal(f.calls.filter(method => method === 'turn/start').length, 1);
  assert.equal(f.calls.filter(method => method === GATEWAY_PREPARED_PROMPT_GET).length, 1);
});

function continuationHandoff(action = 'fixture-next') {
  const scope = {objective_kind: 'implement', requested_effects: ['implementation'], target_refs: ['bounded-tests'], constraints: ['Offline fixtures only']};
  const request = {schema_version: 'are.cli-request/v1', session_id: 'fixture-cli-session', request_id: 'fixture-original-request',
    request: {raw_request: 'Implement bounded offline tests', ...scope, field_postures: {request_id: 'inferred', raw_request: 'explicit',
      objective_kind: 'explicit', requested_effects: 'inferred', target_refs: 'inferred', constraints: 'inferred', evidence_refs: 'absent'}}};
  const routed = decide('route', request), continued = decide('continue', {...request, previous_receipt: routed.receipt, continuation: {
    completion: {completion_id: 'fixture-step', status: 'completed', continuation_required: true, evidence_refs: ['offline-fixture']},
    options: [{option_id: action, route_id: 'CA2-ROUTE-IMPLEMENT', effect_classes: ['implementation'], reversible: true, owner_gate_ref: 'Fixture'}],
    next_action: {objective_id: 'fixture-objective', action_id: action, description: 'Next offline test', scope, authorization_ref: 'user:fixture'}}});
  const h = continued.result.handoff;
  return h;
}

sourceTest('actual owned CLI carries original signed explicit anchor and persists first handoff while fencing host mutations', async t => {
  const f = await fixture(t, {signed: true, originating: true, holdOrigin: true});
  const semanticAnchor = {objective_kind: 'implement', requested_effects: ['implementation'], target_refs: ['bounded-tests'], constraints: ['Offline fixtures only']};
  for (const anchor of [{...semanticAnchor, authority_effect: 'approved'}, {...semanticAnchor, requested_effects: 'implementation'}])
    assert.equal((await f.post('api/turns', {threadId: 'native-thread', requestKey: 'invalid-anchor', text: 'Implement bounded tests', semanticAnchor: anchor})).status, 409);
  const text = 'Implement bounded offline tests', started = f.post('api/turns', {threadId: 'native-thread', requestKey: 'initial-origin', text, semanticAnchor});
  await f.turnSignal;
  const message = f.pendingMessage, hint = JSON.parse(message.params.additionalContext[REQUEST_CONTEXT_KEY].value);
  assert.equal(hint.field_postures.objective_kind, 'explicit');
  for (const key of Object.keys(semanticAnchor)) assert.deepEqual(hint[key], semanticAnchor[key]);
  const meta = message[GATEWAY_REQUEST_META_KEY];
  assert.equal(verifyHostedInput({key: 'a'.repeat(64), consumer_id: 'codex:human-chat', method: message.method,
    params: message.params, request_key: meta.request_key, signature: meta.hosted_input_attestation}), true);
  const event = {hook_event_name: 'UserPromptSubmit', session_id: 'native-thread', turn_id: 'native-turn', cwd: checkout, prompt: text};
  assert.equal((await f.invoke(event)).status, 0); f.accept(); assert.equal((await started).status, 202); f.terminal();
  const proposed = {thread_id: 'native-thread', request_key: 'initial-origin', plan: {
    options: [{option_id: 'next-owned', route_id: 'CA2-ROUTE-IMPLEMENT', effect_classes: ['implementation'], reversible: true, owner_gate_ref: 'Fixture'}],
    next_action: {action_id: 'next-owned', description: 'Continue complete bounded scope', scope: semanticAnchor, authorization_ref: 'user:fixture'}}};
  const issued = f.post('api/continuation/originate', proposed); await f.originSignal;
  for (const [path, body] of [['api/turns', {threadId: 'native-thread', requestKey: 'raced', text: 'continue'}],
    ['api/threads/resume', {threadId: 'native-thread'}], ['api/turns/interrupt', {threadId: 'native-thread', turnId: 'native-turn'}],
    ['api/continuation/handoff', {thread_id: 'native-thread', handoff: {}}], ['api/continuation/originate', proposed]]) {
    const response = await f.post(path, body); assert.equal(response.status, 409);
    assert.equal((await response.json()).reason, 'windows-client.continuation-originating-in-progress');
  }
  assert.equal((await f.get('healthz')).status, 200);
  assert.equal((await f.post('api/continuation/status', {thread_id: 'native-thread'})).status, 200);
  f.releaseOrigin(); const response = await issued; assert.equal(response.status, 200, await response.clone().text());
  const result = (await response.json()).value, record = JSON.parse(readFileSync(f.statePath));
  assert.deepEqual(record.continuation_handoffs[0].handoff, result.handoff);
  assert.equal(result.handoff.next_action.objective_id, 'mock-native-objective');
  assert.equal(result.handoff.source_request.field_postures.objective_kind, 'explicit');
  assert.equal(f.calls.filter(method => method === GATEWAY_COMPLETED_OBJECTIVE_GET).length, 2);
  assert.equal(f.calls.filter(method => method === 'turn/start').length, 1);
  assert.equal((await f.post('api/continuation/originate', proposed)).status, 409, 'history cannot be replaced by first origination retry');
});

sourceTest('operator ARE CLI creates/statuses/stages existing real host handoff without another turn writer', {timeout:20000},async t=>{
  const f=await fixture(t,{signed:true,originating:true});
  const scope={objective_kind:'implement',requested_effects:['implementation'],target_refs:['bounded-tests'],constraints:['Offline fixtures only']};
  const text='Implement bounded offline tests',started=f.post('api/turns',{threadId:'native-thread',requestKey:'operator-initial',text,semanticAnchor:scope});
  await f.turnSignal;await f.nextTurn();assert.equal((await f.invoke({hook_event_name:'UserPromptSubmit',session_id:'native-thread',turn_id:'native-turn',cwd:checkout,prompt:text})).status,0);
  f.accept();assert.equal((await started).status,202);f.terminal();
  const invoke=async(operation,body)=>{
    const child=spawn(process.execPath,[resolve(import.meta.dirname,'../bin/are.mjs'),'codex-continuation',operation],{stdio:['pipe','pipe','pipe']});
    let output='',error='';child.stdout.on('data',part=>output+=part);child.stderr.on('data',part=>error+=part);
    const exited=once(child,'exit');child.stdin.end(JSON.stringify({schema_version:'are.owned-codex-continuation-request/v1',connection:f.connection,body}));
    const [code]=await exited;assert.equal(error,'');assert.doesNotMatch(output,/fixture-token/);return {code,result:JSON.parse(output)};
  };
  assert.deepEqual((await invoke('status',{thread_id:'native-thread'})).result.value.entries,[]);
  const body={thread_id:'native-thread',request_key:'operator-initial',plan:{options:[{option_id:'operator-next',route_id:'CA2-ROUTE-IMPLEMENT',
    effect_classes:['implementation'],reversible:true,owner_gate_ref:'user:fixture'}],next_action:{action_id:'operator-next',description:'Continue scoped source work',
    scope,authorization_ref:'user:fixture'}}};
  const widened=structuredClone(body);widened.plan.next_action.scope.target_refs.push('outside');
  const blocked=await invoke('originate',widened);assert.equal(blocked.code,2);assert.equal(blocked.result.inspect_required,true);
  assert.deepEqual(JSON.parse(readFileSync(f.statePath)).continuation_handoffs,[]);
  const issued=await invoke('originate',body);assert.equal(issued.code,0,JSON.stringify(issued.result));
  const h=issued.result.value.handoff;assert.deepEqual(JSON.parse(readFileSync(f.statePath)).continuation_handoffs[0].handoff,h);
  assert.equal((await invoke('status',{thread_id:'native-thread'})).result.value.entries[0].status,'active');
  const raw_reply='  continue café 🌿\n ',reply_request_id='operator-reply';
  const staged=await invoke('stage-reply',{thread_id:'native-thread',handoff_digest:h.handoff_digest,cwd:checkout,raw_reply,reply_request_id,continuation_plan:null,
    semantic_assessment:{schema_version:'are.semantic-continuation-assessment/v1',session_id:h.session_id,reply_request_id,
      reply_sha256:(await import('node:crypto')).createHash('sha256').update(raw_reply).digest('hex'),handoff_digest:h.handoff_digest,
      decision:'continue',scope_changed:false,assessment_source:'caller-semantic'}});
  assert.equal(staged.code,0,JSON.stringify(staged.result));assert.equal(staged.result.value.kind,'staged');
  assert.equal(JSON.parse(readFileSync(f.statePath)).continuation_handoffs[0].reply.raw_reply,raw_reply);
  assert.equal(f.calls.filter(method=>method==='turn/start').length,1,'operator control commands never start another model turn');
  const unavailable=await invoke('abandon',{thread_id:'native-thread',handoff_digest:h.handoff_digest,admission_digest:'a'.repeat(64),disposition:'abandon'});
  assert.equal(unavailable.code,2);assert.equal(unavailable.result.inspect_required,true);
  assert.equal(JSON.parse(readFileSync(f.statePath)).continuation_handoffs[0].status,'active');
  // A separately requested mock turn consumes the reply. Revised native input
  // then invalidates it, leaving a retained tombstone; no caller can resume it.
  const continued=f.post('api/turns',{threadId:'native-thread',requestKey:'operator-next-turn',text:raw_reply});
  await f.nextTurn();const event={hook_event_name:'UserPromptSubmit',session_id:'native-thread',turn_id:'operator-native-next',cwd:checkout,prompt:raw_reply};
  assert.equal((await f.invoke(event)).status,0);
  const current=JSON.parse(readFileSync(f.statePath)).continuation_handoffs[0];
  const exactAbandon={thread_id:'native-thread',handoff_digest:h.handoff_digest,admission_digest:digestValue(current.admission),disposition:'abandon'};
  const unheld=await invoke('abandon',exactAbandon);assert.equal(unheld.code,2);assert.equal(unheld.result.inspect_required,true);
  assert.equal((await f.invoke({...event,prompt:'changed native reply'})).status,2);
  f.accept('operator-native-next');assert.equal((await continued).status,409);
  const heldStatus=(await invoke('status',{thread_id:'native-thread'})).result.value.entries[0];
  assert.equal(heldStatus.admission_digest,exactAbandon.admission_digest);assert.ok(heldStatus.hold_reason);
  const before=readFileSync(f.statePath,'utf8');
  for(const wrong of [{...exactAbandon,thread_id:'foreign-thread'},{...exactAbandon,admission_digest:'0'.repeat(64)}]) {
    assert.equal((await invoke('abandon',wrong)).code,2);assert.equal(readFileSync(f.statePath,'utf8'),before);
  }
  const abandoned=await invoke('abandon',exactAbandon);assert.equal(abandoned.code,0,JSON.stringify(abandoned.result));
  assert.equal(abandoned.result.value.native_turn_interrupted,false);assert.equal(abandoned.result.value.successor_issued,false);
  assert.equal(abandoned.result.value.already_non_actionable,true,'existing revision tombstone is not a claim of earlier operator confirmation');
  const retained=JSON.parse(readFileSync(f.statePath)).continuation_handoffs;
  assert.equal(retained.length,1);assert.equal(retained[0].status,'replaced');assert.equal(retained[0].terminal,null);
  const pendingAfterAbandon=JSON.parse(readFileSync(f.statePath)).pending_turn;
  assert.equal(pendingAfterAbandon.schema_version,'are.codex-client-pending-turn/v4');
  assert.equal(pendingAfterAbandon.request_key,'operator-next-turn','abandon does not settle or erase the separate uncertain native intent');
  assert.equal((await invoke('status',{thread_id:'native-thread'})).result.value.entries[0].hold_reason,null);
  const after=readFileSync(f.statePath,'utf8');assert.equal((await invoke('abandon',exactAbandon)).code,0);
  assert.equal(readFileSync(f.statePath,'utf8'),after);
  assert.equal(f.calls.filter(method=>method==='turn/start').length,2,'only the two explicitly requested mock turns start');
  assert.equal(f.calls.filter(method=>method==='turn/interrupt').length,0,'abandon never stops native execution');
});

sourceTest('native canary shared journey drives actual Node CLI/strict callbacks with mock RPC and retains complete declared requirements', {timeout: 20000}, async t => {
  const f = await fixture(t, {signed:true,originating:true,sourceDescription:'Implement retained native fixture objective'}), requirements = Array.from({length:35},(_,i)=>`Declared fixture obligation ${i + 1}`);
  const scope = {objective_kind:'implement',requested_effects:['implementation'],target_refs:['bounded-tests'],constraints:['Offline fixtures only']};
  const readPrivate = () => JSON.parse(readFileSync(f.statePath)); let turns = 0;
  const result = await runPreparedHooksCliJourney({thread_id:'native-thread',cwd:checkout,raw_request:'  Implement complete bounded fixture scope café 🌿\n ',
    semantic_anchor:scope,requirements,request_key:'native-canary-offline',action_id:'next-fixture',authorization_ref:'user:fixture',raw_reply:'  继续 café 🌿\n ',
    read_private:readPrivate,api:async (method,path,body) => {
      assert.equal(method,'POST'); const pending = f.post(path,body);
      if (path === 'api/turns') {
        const message = await f.nextTurn(), nativeId = `native-fixture-${++turns}`;
        if (turns === 1) assert.deepEqual(JSON.parse(message.params.additionalContext[REQUEST_CONTEXT_KEY].value).requirement_seed,requirements);
        const hook = await f.invoke({hook_event_name:'UserPromptSubmit',session_id:'native-thread',turn_id:nativeId,cwd:checkout,prompt:body.text});
        assert.equal(hook.status,0,hook.stderr);
        const beforeAck=readPrivate();
        assert.equal(requirePreparedProviderEntry(beforeAck,'native-thread',turns).private_consumption_observed,true);
        if(turns===2)assert.equal(Object.hasOwn(beforeAck.pending_turn,'continuation_admission_digest'),false,'actual pending v4 schema');
        f.accept(nativeId);
      }
      const response = await pending, value = await response.json(); assert.equal(value.ok,true,JSON.stringify(value)); return value.value ?? value;
    },wait_completed:async nativeId => {
      f.terminal(nativeId);
      assert.equal(requirePreparedProviderEntry(readPrivate(),'native-thread',turns).private_consumption_observed,true,'accepted post-ack window');
      if (turns === 2) {
        const deadline = Date.now() + 3000;
        while (readPrivate().continuation_handoffs[0].terminal === null && Date.now() < deadline) await new Promise(done=>setTimeout(done,10));
      }
      // Explicit simulated native hook lifecycle. This run tests the shared
      // driver and actual CLI/callback owners, never native Codex ordering.
      return {turn_status:'completed',hook_events:['userPromptSubmit','stop'].map(event_name=>({method:'hook/completed',event_name,status:'completed'}))};
    }});
  assert.equal(result.private_terminal_verified,true); assert.equal(turns,2);
  assert.equal(f.calls.filter(method=>method===GATEWAY_COMPLETED_OBJECTIVE_GET).length,2);
  assert.equal(f.calls.filter(method=>method==='turn/start').length,2);
});

for (const conflict of ['host-mutation', 'initial-revision']) sourceTest(`actual CLI first origination refuses ${conflict} without publishing`, {timeout: 20000}, async t => {
  const f = await fixture(t, {signed: true, originating: true});
  const semanticAnchor = {objective_kind: 'implement', requested_effects: ['implementation'], target_refs: ['bounded-tests'], constraints: ['Offline fixtures only']};
  const text = 'Implement bounded offline tests', event = {hook_event_name: 'UserPromptSubmit', session_id: 'native-thread',
    turn_id: 'native-turn', cwd: checkout, prompt: text};
  const started = f.post('api/turns', {threadId: 'native-thread', requestKey: 'initial-origin', text, semanticAnchor});
  await f.turnSignal;
  assert.equal((await f.invoke(event)).status, 0); f.accept(); assert.equal((await started).status, 202); f.terminal();
  let raced;
  if (conflict === 'host-mutation') {
    f.holdRuntimeReads();
    raced = f.post('api/turns', {threadId: 'native-thread', requestKey: 'awaited-runtime', text: 'Research the next bounded test'});
    await f.runtimeSignal;
  } else {
    const changed = await f.invoke({...event, prompt: 'Changed initial prompt'});
    assert.equal(changed.status, 2, 'strict callback refuses revised consumed prompt');
    assert.equal(JSON.parse(changed.stdout).decision, 'block');
    assert.equal(JSON.parse(readFileSync(f.statePath)).last_turn_result.prompt_admission.status, 'invalidated');
  }
  const proposed = {thread_id: 'native-thread', request_key: 'initial-origin', plan: {
    options: [{option_id: 'next-owned', route_id: 'CA2-ROUTE-IMPLEMENT', effect_classes: ['implementation'], reversible: true, owner_gate_ref: 'Fixture'}],
    next_action: {action_id: 'next-owned', description: 'Continue complete bounded scope', scope: semanticAnchor, authorization_ref: 'user:fixture'}}};
  const response = await f.post('api/continuation/originate', proposed);
  assert.equal(response.status, 409);
  assert.equal(f.calls.filter(method => method === GATEWAY_COMPLETED_OBJECTIVE_GET).length, 0);
  assert.deepEqual(JSON.parse(readFileSync(f.statePath)).continuation_handoffs, []);
  if (raced) {f.releaseRuntime(); assert.equal((await raced).status, 409);}
});
async function stageContinuation(f, text, action = 'fixture-next') {
  const h = continuationHandoff(action);
  assert.equal((await f.post('api/continuation/handoff', {thread_id: 'native-thread', handoff: h})).status, 200);
  const semantic_assessment = {schema_version: 'are.semantic-continuation-assessment/v1', session_id: h.session_id,
    reply_request_id: 'fixture-reply', reply_sha256: (await import('node:crypto')).createHash('sha256').update(text).digest('hex'),
    handoff_digest: h.handoff_digest, decision: 'continue', scope_changed: false, assessment_source: 'caller-semantic'};
  assert.equal((await f.post('api/continuation/reply', {thread_id: 'native-thread', handoff_digest: h.handoff_digest,
    cwd: checkout, raw_reply: text, reply_request_id: 'fixture-reply', semantic_assessment, continuation_plan: null})).status, 200);
  return h;
}

for (const transport of ['command','mcp']) sourceTest(`actual owned CLI joins staged pending v4 through strict ${transport} proof and sole exact acceptance`, {timeout: 20000}, async t => {
  const f = await fixture(t, {signed: true}), text = '  继续 café 🌿\n ';
  const h = await stageContinuation(f, text);
  const pending = f.post('api/turns', {threadId: 'native-thread', requestKey: 'staged-request', text}); await f.turnSignal;
  const intent = JSON.parse(readFileSync(f.statePath, 'utf8')).pending_turn;
  assert.equal(intent.schema_version, 'are.codex-client-pending-turn/v4'); assert.equal(intent.prompt_admission, undefined);
  assert.equal(intent.continuation_dispatch.handoff_digest, h.handoff_digest);
  const event = {hook_event_name: 'UserPromptSubmit', session_id: 'native-thread', turn_id: 'native-turn', cwd: checkout, prompt: text};
  let stdout;
  if (transport === 'command') {const result = await f.invoke(event); assert.equal(result.status, 0, result.stderr); stdout = JSON.parse(result.stdout);}
  else {const relay = createHookMcpServer({connection_path: f.connectionPath, fail_closed_bound_prompts: true});
    stdout = (await relay.callTool('are_hook_observe', {event})).structuredContent;}
  assert.equal(isBoundPromptProjection({ok: true, kind: 'direct', stdout}, event), true);
  assert.equal(JSON.parse(stdout.hookSpecificOutput.additionalContext).schema_version, 'are.continuation-prepared-hook-evidence/v1');
  const consumed = JSON.parse(readFileSync(f.statePath, 'utf8'));
  assert.equal(consumed.continuation_handoffs[0].schema_version, 'are.client-continuation-entry/v2');
  assert.equal(consumed.continuation_handoffs[0].admission.native_turn_id, 'native-turn');
  assert.equal(consumed.pending_turn.prompt_admission, undefined); assert.equal(consumed.accepted_turns.length, 0);
  f.accept(); const acceptedResponse = await pending; assert.equal(acceptedResponse.status, 202, JSON.stringify(await acceptedResponse.clone().json()));
  const accepted = JSON.parse(readFileSync(f.statePath, 'utf8')).last_turn_result;
  assert.equal(accepted.schema_version, 'are.codex-client-accepted-turn/v4');
  assert.equal(accepted.request_binding_digest, intent.request_binding_digest);
  assert.equal(accepted.continuation_admission_digest, digestValue(consumed.continuation_handoffs[0].admission));
  const replay = await f.post('api/turns', {threadId: event.session_id, requestKey: 'staged-request', text});
  assert.equal((await replay.json()).value.historical_only, true);
  const repeatHook = await f.invoke(event); assert.equal(repeatHook.status, 2);
  assert.equal(f.calls.filter(method => method === 'turn/start').length, 1);
  assert.equal(f.calls.filter(method => method === GATEWAY_PREPARED_PROMPT_GET).length, 1);
  f.terminal(); const status = await f.post('api/continuation/status', {thread_id: event.session_id});
  assert.equal((await status.json()).value.entries[0].terminal_status, 'completed');
});

sourceTest('staged v4 acknowledgement-before-hook cannot accept, clear, downgrade or retry its uncertain intent', {timeout: 20000}, async t => {
  const f = await fixture(t, {signed: true, ackFirst: true}), text = 'continue'; await stageContinuation(f, text);
  const request = f.post('api/turns', {threadId: 'native-thread', requestKey: 'staged-request', text}); await f.turnSignal;
  const response = await request; assert.equal(response.status, 409);
  assert.equal((await response.json()).reason, 'windows-client.prepared-continuation-acceptance-unverified');
  const hook = await f.invoke({hook_event_name: 'UserPromptSubmit', session_id: 'native-thread', turn_id: 'native-turn', cwd: checkout, prompt: text});
  assert.equal(hook.status, 2);
  const record = JSON.parse(readFileSync(f.statePath, 'utf8')); assert.equal(record.pending_turn.schema_version, 'are.codex-client-pending-turn/v4');
  assert.equal(record.continuation_handoffs[0].status, 'active'); assert.equal(record.accepted_turns.length, 0);
  const retry = await f.post('api/turns', {threadId: 'native-thread', requestKey: 'different', text}); assert.equal(retry.status, 409);
  assert.equal(f.calls.filter(method => method === 'turn/start').length, 1);
});

sourceTest('actual owned CLI signs the private staged packet and preserves its active row on definite preflight hold', {timeout: 15000}, async t => {
  const f = await fixture(t, {signed: true, preflightHold: true}), text = '  继续 café 🌿\n ';
  const h = await stageContinuation(f, text), response = await f.post('api/turns', {threadId: 'native-thread', requestKey: 'staged-request', text});
  assert.equal(response.status, 409); const observed = await response.json();
  assert.deepEqual(observed.value.reason_codes, ['hosted-continuation.objective-and-settlement-join-required']);
  const message = f.pendingMessage, hint = JSON.parse(message.params.additionalContext[REQUEST_CONTEXT_KEY].value);
  assert.deepEqual(hint.hosted_continuation_input.continuation_context.handoff, h); assert.equal(hint.raw_request, text);
  const metadata = message._are_gateway;
  const input = {key: 'a'.repeat(64), consumer_id: 'codex:human-chat', method: message.method,
    params: message.params, request_key: metadata.request_key, signature: metadata.hosted_input_attestation};
  assert.equal(verifyHostedInput(input), true);
  assert.equal(verifyHostedInput({...input, request_key: 'other-request'}), false);
  const changed = structuredClone(input); changed.params.input[0].text = text.trim(); assert.equal(verifyHostedInput(changed), false);
  const state = JSON.parse(readFileSync(f.statePath, 'utf8')); assert.equal(state.pending_turn, null);
  assert.equal(state.accepted_turns.length, 0); assert.equal(state.continuation_handoffs[0].status, 'active');
  assert.equal(state.continuation_handoffs[0].admission, null);
  assert.equal(f.calls.filter(method => method === 'turn/start').length, 1);
  assert.equal(f.calls.includes(GATEWAY_PREPARED_PROMPT_GET), false);
});

sourceTest('staged continuation refuses unsigned intake, edited raw reply and requirement edits before mock dispatch', {timeout: 15000}, async t => {
  const f = await fixture(t), text = '  continue\n'; await stageContinuation(f, text);
  const changed = await f.post('api/turns', {threadId: 'native-thread', requestKey: 'changed', text: text.trim()});
  assert.equal((await changed.json()).reason, 'windows-client.continuation-dispatch-unverified');
  const unsigned = await f.post('api/turns', {threadId: 'native-thread', requestKey: 'unsigned', text});
  assert.equal((await unsigned.json()).reason, 'windows-client.continuation-input-attestation-required');
  assert.equal(f.calls.includes('turn/start'), false); assert.equal(JSON.parse(readFileSync(f.statePath, 'utf8')).pending_turn, null);
});

sourceTest('signed staged continuation forbids requirement seeds and mismatched native cwd before intent', {timeout: 15000}, async t => {
  const f = await fixture(t, {signed: true, nativeCwd: resolve(checkout, 'implementation')}), text = 'continue'; await stageContinuation(f, text);
  const edit = await f.post('api/turns', {threadId: 'native-thread', requestKey: 'edit', text, requirements: ['New requirement']});
  assert.equal((await edit.json()).reason, 'windows-client.continuation-requirement-edit-forbidden');
  const cwd = await f.post('api/turns', {threadId: 'native-thread', requestKey: 'cwd', text});
  assert.equal((await cwd.json()).reason, 'windows-client.continuation-cwd-mismatch');
  assert.equal(f.calls.includes('turn/start'), false); assert.equal(JSON.parse(readFileSync(f.statePath, 'utf8')).pending_turn, null);
});

for (const original of ['initial', 'staged']) sourceTest(`owned CLI fences ${original} selection when continuation changes during awaited runtime`, {timeout: 15000}, async t => {
  const f = await fixture(t, {signed: true, holdRuntime: true}), text = 'continue';
  if (original === 'staged') await stageContinuation(f, text);
  const pending = f.post('api/turns', {threadId: 'native-thread', requestKey: 'raced', text}); await f.runtimeSignal;
  await stageContinuation(f, text, 'new-handoff-during-runtime'); f.releaseRuntime();
  const result = await pending;
  assert.equal(result.status, 409); assert.equal((await result.json()).reason, 'windows-client.continuation-dispatch-changed');
  assert.equal(f.calls.includes('turn/start'), false); const state = JSON.parse(readFileSync(f.statePath, 'utf8'));
  assert.equal(state.pending_turn, null); assert.equal(state.accepted_turns.length, 0);
  assert.equal(state.continuation_handoffs.at(-1).status, 'active'); assert.equal(state.continuation_handoffs.at(-1).admission, null);
});

sourceTest('mock native acknowledgement before hook stays held and cannot be mistaken for admission', {timeout: 15000}, async t => {
  const f = await fixture(t, {ackFirst: true}), text = 'Research the next bounded test';
  const pending = f.post('api/turns', {threadId: 'native-thread', requestKey: 'initial-prompt', text}); await f.turnSignal;
  assert.equal((await pending).status, 409);
  const hook = await f.invoke({hook_event_name: 'UserPromptSubmit', session_id: 'native-thread', turn_id: 'native-turn', cwd: checkout, prompt: text});
  assert.equal(hook.status, 2); assert.equal(JSON.parse(hook.stdout).decision, 'block');
  const record = JSON.parse(readFileSync(f.statePath, 'utf8')); assert.ok(record.pending_turn); assert.equal(record.accepted_turns.length, 0);
  assert.equal((await f.post('api/turns', {threadId: 'native-thread', requestKey: 'another', text})).status, 409);
});

sourceTest('owned CLI refuses missing native cwd before intent or turn dispatch', {timeout: 15000}, async t => {
  const f = await fixture(t, {missingCwd: true});
  assert.equal((await f.post('api/turns', {threadId: 'native-thread', requestKey: 'initial-prompt', text: 'Research context'})).status, 500);
  assert.equal(JSON.parse(readFileSync(f.statePath, 'utf8')).pending_turn, null); assert.equal(f.calls.includes('turn/start'), false);
});

sourceTest('retained continuation with no staged reply never falls back to initial prepared mode', {timeout: 15000}, async t => {
  const f = await fixture(t);
  const scope = {objective_kind: 'implement', requested_effects: ['implementation'], target_refs: ['bounded-tests'], constraints: ['Offline fixtures only']};
  const request = {schema_version: 'are.cli-request/v1', session_id: 'fixture-cli-session', request_id: 'fixture-original-request',
    request: {raw_request: 'Implement bounded offline tests', ...scope, field_postures: {request_id: 'inferred', raw_request: 'explicit',
      objective_kind: 'explicit', requested_effects: 'inferred', target_refs: 'inferred', constraints: 'inferred', evidence_refs: 'absent'}}};
  const routed = decide('route', request);
  const result = decide('continue', {...request, previous_receipt: routed.receipt, continuation: {
    completion: {completion_id: 'fixture-step', status: 'completed', continuation_required: true, evidence_refs: ['offline-fixture']},
    options: [{option_id: 'fixture-next', route_id: 'CA2-ROUTE-IMPLEMENT', effect_classes: ['implementation'], reversible: true, owner_gate_ref: 'Fixture source scope'}],
    next_action: {objective_id: 'fixture-objective', action_id: 'fixture-next', description: 'Next offline test', scope, authorization_ref: 'user:fixture'}}});
  assert.equal((await f.post('api/continuation/handoff', {thread_id: 'native-thread', handoff: result.result.handoff})).status, 200);
  const hook = await f.invoke({hook_event_name: 'UserPromptSubmit', session_id: 'native-thread', turn_id: 'native-turn', cwd: checkout, prompt: 'continue'});
  assert.equal(hook.status, 2); assert.equal(JSON.parse(hook.stdout).decision, 'block');
  assert.equal(f.calls.includes(GATEWAY_PREPARED_PROMPT_GET), false);
  assert.equal(JSON.parse(readFileSync(f.statePath, 'utf8')).pending_turn, null);
});
