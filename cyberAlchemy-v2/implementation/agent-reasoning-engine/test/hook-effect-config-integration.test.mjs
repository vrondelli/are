import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {mkdtempSync,mkdirSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {hostname,tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {decide} from '../src/decision-cli.mjs';
import {checkoutRoot} from '../src/prompt-hook.mjs';
import {bindHookFileChange} from '../src/hook-file-change-binding.mjs';
import {createHookEventSession} from '../src/hook-event-session.mjs';
import {startHookCallbackBridge} from '../src/hook-callback-bridge.mjs';
import {createHookMcpServer} from '../packages/are-mcp-server/src/hook-server.mjs';
import {managedHookSelection} from '../packages/codex-app-server-wrapper/src/managed-hook-selection.mjs';
import {parseManagedSessionArgs,preflightManagedSession} from '../packages/codex-app-server-wrapper/bin/are-managed-session.mjs';
import {digestValue} from '../packages/codex-app-server-wrapper/src/canonical.mjs';
import {isBoundPromptProjection} from '../src/hook-projection.mjs';

const sha=text=>createHash('sha256').update(text).digest('hex');
const target='implementation/agent-reasoning-engine/src/prompt-hook.mjs';
const patch=(path=target)=>`*** Begin Patch\n*** Update File: ${path}\n@@\n-old fixture\n+new fixture\n*** End Patch`;
function boundFixture(){
  const scope={objective_kind:'implement',requested_effects:['persistent-mutation'],target_refs:[target],constraints:['Offline only']};
  const seed={schema_version:'are.cli-request/v1',session_id:'ordinary-cli-session',request_id:'source-request',
    request:{raw_request:'Implement the bounded file change',...scope,field_postures:{request_id:'inferred',raw_request:'explicit',objective_kind:'explicit',
      requested_effects:'inferred',target_refs:'inferred',constraints:'inferred',evidence_refs:'absent'}}};
  const route=decide('route',seed);assert.equal(route.kind,'direct');
  const continued=decide('continue',{...seed,previous_receipt:route.receipt,continuation:{
    completion:{completion_id:'source-done',status:'completed',continuation_required:true,evidence_refs:['offline']},
    options:[{option_id:'file-next',route_id:'CA2-ROUTE-IMPLEMENT',effect_classes:scope.requested_effects,reversible:false,owner_gate_ref:'user:file-scope'}],
    next_action:{objective_id:'file-objective',action_id:'file-next',description:'Change the scoped file',scope,authorization_ref:'user:file-scope'}}});
  assert.ok(continued.result.handoff);const h=continued.result.handoff;
  const prompt={hook_event_name:'UserPromptSubmit',session_id:'native-session',turn_id:'native-turn',cwd:checkoutRoot,prompt:'continue'};
  const material={schema_version:'are.prompt-continuation-binding/v1',authority_effect:'none',session_id:prompt.session_id,turn_id:prompt.turn_id,cwd:checkoutRoot,
    cli_session_id:seed.session_id,reply_request_id:'reply-next',reply_sha256:sha(prompt.prompt),continuation_context:{handoff:h,
      host_state:{session_id:seed.session_id,status:'active',active_handoff_digests:[h.handoff_digest]},
      semantic_assessment:{schema_version:'are.semantic-continuation-assessment/v1',session_id:seed.session_id,reply_request_id:'reply-next',
        reply_sha256:sha(prompt.prompt),handoff_digest:h.handoff_digest,decision:'continue',scope_changed:false,assessment_source:'caller-semantic'}}};
  const binding={...material,binding_digest:digestValue(material)};
  const calls=[];const hooks=createHookEventSession({enforce_supported_tool_blocks:true,prompt_context_for_event:()=>binding,
    tool_effect_for_event:bindHookFileChange,decide:(operation,input)=>{if(operation==='effect')calls.push(input.effect);return decide(operation,input);}});
  const tool={hook_event_name:'PreToolUse',session_id:prompt.session_id,turn_id:prompt.turn_id,cwd:checkoutRoot,
    tool_name:'apply_patch',tool_use_id:'file-tool',tool_input:{command:patch()}};
  return{prompt,tool,hooks,calls};
}
async function relay(t,observeHook,strict=true){
  const directory=mkdtempSync(join(tmpdir(),'are-strict-relay-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const bridge=await startHookCallbackBridge({client:{observeHook}});t.after(()=>bridge.close());
  const path=join(directory,'connection.json');writeFileSync(path,JSON.stringify({...bridge.connection,schema_version:'are.hosted-hook-connection/v1',
    owner_process:{platform:process.platform,hostname:hostname(),pid:process.pid}}),{mode:0o600});
  return{path,bridge,server:createHookMcpServer({connection_path:path,fail_closed_bound_prompts:strict})};
}
const decoded=result=>JSON.parse(result.content[0].text);

test('strict MCP preserves prompt blocks and refuses missing/advisory/malformed context without returning MCP errors',async t=>{
  let result={ok:false,kind:'block',stdout:{decision:'block',reason:'Continuation was consumed.'}};
  const f=await relay(t,()=>result);const event=boundFixture().prompt;
  assert.equal(decoded(await f.server.callTool('are_hook_observe',{event})).reason,'Continuation was consumed.');
  for(const value of [{ok:false,stdout:{}},{ok:true,kind:'direct',stdout:{hookSpecificOutput:{hookEventName:'UserPromptSubmit',additionalContext:'advisory'}}}]){
    result=value;const output=await f.server.callTool('are_hook_observe',{event});assert.equal(output.isError,false);assert.equal(decoded(output).decision,'block');
  }
  await f.bridge.close();const missing=await f.server.callTool('are_hook_observe',{event});assert.equal(missing.isError,false);assert.equal(decoded(missing).decision,'block');
});

test('strict relay admits real bound context and evaluates exactly derived file targets, preserving its owner gate',async t=>{
  const f=boundFixture(),r=await relay(t,event=>f.hooks.observe(event));
  const promptResult=await r.server.callTool('are_hook_observe',{event:f.prompt});
  assert.equal(isBoundPromptProjection({ok:true,kind:'direct',stdout:decoded(promptResult)}),true);
  const effect=await r.server.callTool('are_hook_observe',{event:f.tool});assert.equal(effect.isError,false);
  assert.equal(decoded(effect).hookSpecificOutput.permissionDecision,'deny');
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].method,'item/fileChange/requestApproval');
  assert.deepEqual(f.calls[0].proposal.actual_target_paths,[join(checkoutRoot,target)]);
  assert.deepEqual(f.calls[0].proposal.target_refs,[target]);assert.equal(f.calls[0].proposal.tool_event_digest,digestValue(f.tool));
  assert.deepEqual(f.calls[0].metadata.effect_classes,['persistent-mutation']);
  assert.equal(f.calls[0].metadata.reversible,false);assert.equal(f.calls[0].metadata.owner_gate_ref,'user:file-scope');
  const direct=f.hooks.observe(f.tool);assert.equal(direct.ok,true);assert.equal(direct.kind,'gate');assert.equal(direct.replayed,true);
});

test('file derivation refuses unapproved paths, hidden patch operations, missing effects and injected tool metadata',()=>{
  for(const command of [patch('agent-routing/ROUTER.md'),patch('../../outside'),patch('/tmp/outside'),patch().replace('*** End Patch','*** Unknown File: x\n*** End Patch'),
    patch().replace('@@','*** Move to: ../../outside\n@@')]){
    const f=boundFixture();f.hooks.observe(f.prompt);const result=f.hooks.observe({...f.tool,tool_input:{command}});
    assert.equal(result.ok,false);assert.equal(result.stdout.hookSpecificOutput.permissionDecision,'deny');assert.equal(f.calls.length,0);
  }
  const f=boundFixture();f.hooks.observe(f.prompt);
  assert.equal(f.hooks.observe({...f.tool,tool_input:{command:patch(),target_refs:[target]}}).ok,false);
});

test('canonical file targets accept scoped new files but refuse symlink escapes and file-as-parent destinations',t=>{
  const root=mkdtempSync(join(tmpdir(),'are-file-targets-')),outside=mkdtempSync(join(tmpdir(),'are-file-outside-'));
  t.after(()=>{rmSync(root,{recursive:true,force:true});rmSync(outside,{recursive:true,force:true});});
  mkdirSync(join(root,'allowed'));symlinkSync(outside,join(root,'allowed','escape'));writeFileSync(join(root,'allowed','file'),'fixture');
  const scope={requested_effects:['persistent-mutation'],target_refs:['allowed'],constraints:[],objective_kind:'implement'};
  const input={binding_digest:'b'.repeat(64),request:{request:{continuation_context:{handoff:{next_action:{scope,authorization_ref:'fixture'}}}}},
    event:{tool_name:'apply_patch',tool_use_id:'tool',cwd:root,tool_input:{command:patch('allowed/new-file')}}};
  assert.deepEqual(bindHookFileChange(input,root).proposal.actual_target_paths,[join(root,'allowed','new-file')]);
  for(const path of ['allowed/escape/new-file','allowed/file/new-file','../outside']){
    assert.throws(()=>bindHookFileChange({...input,event:{...input.event,tool_input:{command:patch(path)}}},root),/binding-refused/);
  }
  const noEffect=structuredClone(input);noEffect.request.request.continuation_context.handoff.next_action.scope.requested_effects=['implementation'];
  assert.throws(()=>bindHookFileChange(noEffect,root),/binding-refused/);
});

test('arbitrary commands remain unclassified and withheld, never inherit every approved target',()=>{
  const f=boundFixture();f.hooks.observe(f.prompt);const result=f.hooks.observe({...f.tool,tool_name:'exec_command',tool_input:{cmd:'touch arbitrary-file'}});
  assert.equal(result.ok,false);assert.equal(result.stdout.hookSpecificOutput.permissionDecision,'deny');
  assert.equal(f.calls[0].proposal.target_refs,undefined);assert.equal(f.calls[0].proposal.continuation_scope_digest,undefined);
});

test('managed selection forwards strict relay and file binding flags through the actual shared argv selector',()=>{
  const selected=managedHookSelection({stateDir:'/private/candidate',hookBridge:true,requireMcpHookRelay:true,hookContinuationState:true,bindHookFileChanges:true});
  assert.equal(selected.expected_mcp_servers[0].args.at(-1),'--fail-closed-bound-prompts');
  assert.ok(selected.client_args.includes('--hook-continuation-state'));assert.ok(selected.client_args.includes('--hook-bind-file-changes'));
  const parsed=parseManagedSessionArgs(['--repository-root','/repository','--codex-command',process.execPath,'--state-dir','/private',
    '--config','/profile','--port','0','--hook-bridge','--require-mcp-hook-relay','--hook-continuation-state','--hook-bind-file-changes']);
  assert.equal(parsed.hook_continuation_state,true);assert.equal(parsed.hook_bind_file_changes,true);
  assert.throws(()=>preflightManagedSession(parsed),/strict-dedicated-relay/);
  assert.throws(()=>preflightManagedSession({...parsed,codex_home:'/private/home'}),/strict-dedicated-relay/);
  assert.throws(()=>preflightManagedSession({...parsed,hook_continuation_state:false}),/file-binding-requires-continuation/);
  assert.throws(()=>managedHookSelection({stateDir:'/private',hookBridge:false,requireMcpHookRelay:false,hookContinuationState:true,bindHookFileChanges:false}),/selection-incompatible/);
  assert.throws(()=>managedHookSelection({stateDir:'/private',hookBridge:false,requireMcpHookRelay:true,hookContinuationState:false,bindHookFileChanges:false}),/selection-incompatible/);
});

test('candidate command profile covers all three callbacks, installs nothing and blocks an absent controller',async t=>{
  const f=boundFixture(),r=await relay(t,event=>f.hooks.observe(event));
  const cli=new URL('../bin/are.mjs',import.meta.url).pathname;
  const generated=spawnSync(process.execPath,[cli,'hook','callback-config',r.path],{encoding:'utf8'});assert.equal(generated.status,0,generated.stderr);
  // Only exercise the platform guard in Node: this is not Windows delivery.
  const hookEntry=new URL('../bin/are-hook.mjs',import.meta.url).href;
  const nativeGuard=spawnSync(process.execPath,['--input-type=module','-e',
    `Object.defineProperty(process,'platform',{value:'win32'});process.argv=['node','hook','callback-config',${JSON.stringify(r.path)}];await import(${JSON.stringify(hookEntry)});`],{encoding:'utf8'});
  assert.equal(nativeGuard.status,1);assert.match(nativeGuard.stderr,/callback-config-posix-required/);
  assert.deepEqual(JSON.parse(nativeGuard.stdout),{});
  const profile=JSON.parse(generated.stdout);assert.deepEqual(Object.keys(profile.hooks),['UserPromptSubmit','PreToolUse','Stop']);
  for(const name of Object.keys(profile.hooks)){const handler=profile.hooks[name][0].hooks[0];assert.ok(handler.command.includes('--fail-closed-tools'));
    assert.ok(handler.command.includes('--fail-closed-bound-prompts'));assert.equal(profile.hooks[name][0].matcher,undefined);}
  const bytes=readFileSync(r.path,'utf8');await r.bridge.close();
  const run=spawnSync('/bin/sh',['-c',profile.hooks.UserPromptSubmit[0].hooks[0].command],{input:JSON.stringify(f.prompt),encoding:'utf8',timeout:15000});
  assert.equal(run.status,2);assert.equal(JSON.parse(run.stdout).decision,'block');assert.equal(readFileSync(r.path,'utf8'),bytes);
});

test('actual MCP STDIO strict flag preserves a prompt block as successful structured tool output',async t=>{
  const f=boundFixture(),r=await relay(t,()=>({ok:false,kind:'block',stdout:{decision:'block',reason:'Stale continuation.'}}));
  const script=new URL('../packages/are-mcp-server/bin/are-hook-mcp-server.mjs',import.meta.url).pathname;
  const child=spawn(process.execPath,[script,'--connection-file',r.path,'--fail-closed-bound-prompts'],{stdio:['pipe','pipe','pipe']});
  let output='',error='';child.stdout.on('data',bytes=>output+=String(bytes));child.stderr.on('data',bytes=>error+=String(bytes));
  child.stdin.end(JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'are_hook_observe',arguments:{event:f.prompt}}})+'\n');
  const [status]=await once(child,'exit');assert.equal(status,0,error);const response=JSON.parse(output);
  assert.equal(response.result.isError,false);assert.equal(response.result.structuredContent.decision,'block');
});
