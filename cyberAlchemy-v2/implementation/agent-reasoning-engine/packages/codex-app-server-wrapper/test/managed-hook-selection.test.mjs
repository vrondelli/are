import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {createServer} from 'node:net';
import {join,resolve} from 'node:path';
import test from 'node:test';
import {managedHookSelection} from '../src/managed-hook-selection.mjs';
import {parseManagedSessionArgs,preflightManagedSession,bindManagedRestrictedProfileVersion,verifyManagedPreparedAdmissionReadiness,verifyManagedOrdinaryContextReadiness,
  verifyManagedOwnerTextContextReadiness} from '../bin/are-managed-session.mjs';
import {hostedMcpHookProfile} from '../src/hosted-hook-profile.mjs';
import {GATEWAY_CONNECTED_SCHEMA,GATEWAY_DELIVERY_SCHEMA,GATEWAY_CONNECTION_EPOCH_GET} from '../src/gateway.mjs';
import {digestValue} from '../src/canonical.mjs';
import {verifyAcknowledgedRecoveryRecord,verifyRetiringRecoveryRecord,verifyOriginAssociatedRecoveryRecord} from '../src/windows-client-recovery-state.mjs';
const base = {stateDir: tmpdir(), hookBridge: true, requireMcpHookRelay: true, hookContinuationState: true, bindHookFileChanges: false};
test('owner-text context selection is default-off and binds the exact prepared ACK gateway flags',()=>{
  const config={...base,hookPreparedPrompts:true,hookAcknowledgedPrompts:true,hookCompactContext:true,hookOwnerTextContext:true};
  assert.deepEqual(managedHookSelection(config).gateway_args,['--require-model-entry-receipt','--allow-prepared-continuations',
    '--allow-acknowledged-prepared-prompts','--allow-compact-prepared-context','--allow-owner-text-context']);
  assert.ok(!managedHookSelection({...config,hookOwnerTextContext:false}).gateway_args.includes('--allow-owner-text-context'));
  for(const change of [{hookOwnerTextContext:'true'},{hookCompactContext:false},{hookAcknowledgedPrompts:false},
    {hookPreparedPrompts:false},{ordinaryCompactContext:true}])assert.throws(()=>managedHookSelection({...config,...change}));
  const args=['--repository-root',tmpdir(),'--state-dir',tmpdir(),'--codex-command','/fixture/codex',
    '--config','/fixture/profile.json','--hook-owner-text-context'];
  assert.equal(parseManagedSessionArgs(args).hook_owner_text_context,true);
  assert.throws(()=>parseManagedSessionArgs([...args,'--hook-owner-text-context']));
  assert.throws(()=>preflightManagedSession(parseManagedSessionArgs(args)),/owner-text-requires-compact-prepared-mode/);
  assert.throws(()=>preflightManagedSession({...parseManagedSessionArgs(args),hook_owner_text_context:'true'}),/hook-mode-invalid/);
});
test('owner-text readiness refuses unexpected selection, wrong protocol/backend and missing receipt or ACK dependencies',()=>{
  const ready={allow_owner_text_context:true,require_model_entry_receipt:true,allow_prepared_continuations:true,
    allow_acknowledged_prepared_prompts:true,allow_compact_prepared_context:true,backend_agent:'codex',
    observed_backend_version:'codex-cli 0.162.0-alpha.17.2'};
  verifyManagedOwnerTextContextReadiness({hookOwnerTextContext:true},ready);
  verifyManagedOwnerTextContextReadiness({},{});
  assert.throws(()=>verifyManagedOwnerTextContextReadiness({},ready),/selection-mismatch/);
  for(const change of [{allow_owner_text_context:false},{allow_owner_text_context:'true'},{require_model_entry_receipt:false},
    {allow_prepared_continuations:false},{allow_acknowledged_prepared_prompts:false},{allow_compact_prepared_context:false},
    {allow_compact_ordinary_context:true},{backend_agent:'dsh'},{observed_backend_version:'codex-cli 0.162.0-alpha.2'}])
    assert.throws(()=>verifyManagedOwnerTextContextReadiness({hookOwnerTextContext:true},{...ready,...change}),/selection-mismatch/);
});
test('actual owner-text managed preflight binds the selected successor source without launching a backend',t=>{
  const directory=mkdtempSync(join(tmpdir(),'are-owner-text-source-preflight-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const state=join(directory,'state'),home=join(state,'codex-home');
  mkdirSync(state,{mode:0o700});mkdirSync(home,{mode:0o700});
  writeFileSync(join(home,'config.toml'),'web_search = "disabled"\n',{mode:0o600});
  const root=resolve(import.meta.dirname,'..'),checkout=resolve(root,'../../../..');
  const argv=['--repository-root',resolve(checkout,'..'),'--cwd',checkout,'--state-dir',state,'--codex-command',process.execPath,
    '--config',join(root,'profiles/repository-codex-0162-alpha17.candidate.json'),'--codex-home',home,
    '--require-restricted-host-profile','--hook-bridge','--require-mcp-hook-relay','--hook-continuation-state',
    '--hook-prepared-prompts','--hook-acknowledged-prompts','--hook-compact-context','--hook-owner-text-context'];
  const config=bindManagedRestrictedProfileVersion(preflightManagedSession(parseManagedSessionArgs(argv)));
  assert.equal(config.hookOwnerTextContext,true);assert.equal(config.expectedCodexVersion,'codex-cli 0.162.0-alpha.17.2');
  assert.ok(managedHookSelection(config).gateway_args.includes('--allow-owner-text-context'));
  assert.throws(()=>bindManagedRestrictedProfileVersion({...config,config:join(root,'profiles/repository-codex-0162.candidate.json')}),
    /owner-text-protocol-unsupported/);
});
test('gateway CLI refuses orphan, duplicate or mixed owner-text flags before any native/profile work',()=>{
  const bin=resolve(import.meta.dirname,'../bin/are-codex-gateway.mjs');
  for(const flags of [['--allow-owner-text-context'],['--allow-owner-text-context','--allow-owner-text-context'],
    ['--allow-owner-text-context','--allow-compact-ordinary-context'],['--allow-owner-text-context','--backend-agent','dsh']]) {
    const result=spawnSync(process.execPath,[bin,'--listen',join(tmpdir(),'never-opened-owner-text.sock'),...flags],
      {encoding:'utf8',timeout:10000,env:{...process.env,ARE_GATEWAY_CONNECTION_TOKEN:''}});
    assert.equal(result.status,2,result.stderr);assert.match(result.stderr,/Usage: are-codex-gateway/);
  }
});
test('ordinary compact selection uses actual managed argv and readiness without granting any hooks',()=>{
  const config={...base,hookBridge:false,requireMcpHookRelay:false,hookContinuationState:false,ordinaryCompactContext:true};
  const selected=managedHookSelection(config);
  assert.deepEqual(selected.gateway_args,['--require-model-entry-receipt','--allow-compact-ordinary-context']);
  assert.deepEqual(selected.client_args,[]);assert.deepEqual(selected.expected_mcp_servers,[]);
  const args=['--repository-root',tmpdir(),'--state-dir',tmpdir(),'--codex-command','/fixture/codex',
    '--config','/fixture/profile.json','--ordinary-compact-context'];
  const parsed=parseManagedSessionArgs(args);assert.equal(parsed.ordinary_compact_context,true);
  assert.throws(()=>parseManagedSessionArgs([...args,'--ordinary-compact-context']));
  for(const change of [{ordinary_compact_context:'true'}, {}, {guarded_text_turns:true},
    {guarded_text_turns:true,model_wire_upstream:'http://127.0.0.1:1/v1/responses'},
    {guarded_text_turns:true,model_wire_upstream:'http://127.0.0.1:1/v1/responses',require_restricted_host_profile:true,
      codex_home:tmpdir(),hook_bridge:true}])
    assert.throws(()=>preflightManagedSession({...parsed,...change}),/ordinary-compact-requires-guarded-hookless-owner/);
  for(const change of [{ordinaryCompactContext:'true'},{hookBridge:true},{hookPreparedPrompts:true},
    {hookAcknowledgedPrompts:true},{hookCompactContext:true},{requireMcpHookRelay:true}])
    assert.throws(()=>managedHookSelection({...config,...change}));
  const ready={allow_compact_ordinary_context:true,require_model_entry_receipt:true,
    allow_prepared_continuations:false,allow_acknowledged_prepared_prompts:false,allow_compact_prepared_context:false};
  verifyManagedOrdinaryContextReadiness(config,ready);
  for(const change of [{allow_compact_ordinary_context:false},{allow_compact_ordinary_context:'true'},
    {require_model_entry_receipt:false},{allow_prepared_continuations:true},{allow_acknowledged_prepared_prompts:true},
    {allow_compact_prepared_context:true}])
    assert.throws(()=>verifyManagedOrdinaryContextReadiness(config,{...ready,...change}),/selection-mismatch/);
  verifyManagedOrdinaryContextReadiness({},{});
  assert.throws(()=>verifyManagedOrdinaryContextReadiness({},ready),/selection-mismatch/);
});
test('ordinary compact actual source preflight binds the selected protocol without executing a backend',t=>{
  const directory=mkdtempSync(join(tmpdir(),'are-ordinary-preflight-source-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const state=join(directory,'state'),home=join(state,'codex-home');
  mkdirSync(state,{mode:0o700});mkdirSync(home,{mode:0o700});
  writeFileSync(join(home,'config.toml'),'web_search = "disabled"\n',{mode:0o600});
  const root=resolve(import.meta.dirname,'..'),checkout=resolve(root,'../../../..');
  const args=['--repository-root',resolve(checkout,'..'),'--cwd',checkout,'--state-dir',state,'--codex-command',process.execPath,
    '--config',join(root,'profiles/repository-codex-0162-alpha17.candidate.json'),
    '--codex-home',home,'--require-restricted-host-profile','--guarded-text-turns','--ordinary-compact-context',
    '--model-wire-upstream','http://127.0.0.1:1/v1/responses','--model-wire-provider-id','are_fixture'];
  const config=bindManagedRestrictedProfileVersion(preflightManagedSession(parseManagedSessionArgs(args)));
  assert.equal(config.ordinaryCompactContext,true);
  assert.equal(config.expectedCodexVersion,'codex-cli 0.162.0-alpha.17.2');
  assert.equal(config.hookPreparedPrompts,false);assert.equal(config.hookAcknowledgedPrompts,false);
  assert.deepEqual(managedHookSelection(config).gateway_args,['--require-model-entry-receipt','--allow-compact-ordinary-context']);
  assert.throws(()=>bindManagedRestrictedProfileVersion({...config,config:join(root,'profiles/repository-codex-0162.candidate.json')}),
    /ordinary-compact-protocol-unsupported/);
});
test('gateway CLI rejects mixed or duplicate ordinary selections before any profile/backend work',()=>{
  const bin=resolve(import.meta.dirname,'../bin/are-codex-gateway.mjs');
  for(const flags of [['--allow-compact-ordinary-context'],
    ['--allow-compact-ordinary-context','--allow-compact-ordinary-context'],
    ['--allow-compact-ordinary-context','--require-model-entry-receipt','--allow-prepared-continuations'],
    ['--allow-compact-ordinary-context','--require-model-entry-receipt','--backend-agent','dsh']]) {
    const result=spawnSync(process.execPath,[bin,'--listen',join(tmpdir(),'never-opened-ordinary.sock'),...flags],
      {encoding:'utf8',timeout:10000,env:{...process.env,ARE_GATEWAY_CONNECTION_TOKEN:''}});
    assert.equal(result.status,2,result.stderr);assert.match(result.stderr,/Usage: are-codex-gateway/);
  }
});
test('prepared mode uses one shared client/strict relay/real gateway selection, default-off', () => {
  const enabled = managedHookSelection({...base, hookPreparedPrompts: true});
  assert.ok(enabled.client_args.includes('--hook-prepared-prompts'));
  assert.deepEqual(enabled.gateway_args, ['--require-model-entry-receipt','--allow-prepared-continuations']);
  assert.ok(enabled.expected_mcp_servers[0].args.includes('--fail-closed-bound-prompts'));
  assert.deepEqual(managedHookSelection(base).gateway_args, []);
  assert.ok(!managedHookSelection(base).client_args.includes('--hook-prepared-prompts'));
});
test('prepared selection cannot omit the existing strict continuation/bridge/relay dependencies', () => {
  for (const change of [{hookContinuationState: false}, {hookBridge: false}, {requireMcpHookRelay: false}, {hookPreparedPrompts: 'true'}]) {
    assert.throws(() => managedHookSelection({...base, hookPreparedPrompts: true, ...change}));
  }
});
test('actual managed argument parser retains explicit prepared flag and rejects duplicates', () => {
  const args = ['--repository-root', tmpdir(), '--state-dir', tmpdir(), '--codex-command', '/fixture/codex',
    '--config', '/fixture/profile.json', '--hook-prepared-prompts'];
  assert.equal(parseManagedSessionArgs(args).hook_prepared_prompts, true);
  assert.throws(() => parseManagedSessionArgs([...args, '--hook-prepared-prompts']));
});
test('acknowledged and compact selections use exact actual CLI flags without enabling defaults', () => {
  const selected = managedHookSelection({...base, hookPreparedPrompts: true, hookAcknowledgedPrompts: true, hookCompactContext: true});
  assert.ok(selected.client_args.includes('--hook-acknowledged-prompts'));
  assert.deepEqual(selected.gateway_args, ['--require-model-entry-receipt','--allow-prepared-continuations',
    '--allow-acknowledged-prepared-prompts','--allow-compact-prepared-context']);
  const args = ['--repository-root', tmpdir(), '--state-dir', tmpdir(), '--codex-command', '/fixture/codex',
    '--config', '/fixture/profile.json', '--hook-prepared-prompts','--hook-acknowledged-prompts','--hook-compact-context'];
  const parsed = parseManagedSessionArgs(args);
  assert.equal(parsed.hook_acknowledged_prompts, true); assert.equal(parsed.hook_compact_context, true);
  for (const flag of ['--hook-acknowledged-prompts','--hook-compact-context']) assert.throws(() => parseManagedSessionArgs([...args, flag]));
  for (const change of [{hookPreparedPrompts: false}, {hookAcknowledgedPrompts: false}, {hookAcknowledgedPrompts: 'true'}, {hookCompactContext: 'true'}])
    assert.throws(() => managedHookSelection({...base, hookPreparedPrompts: true, hookAcknowledgedPrompts: true, hookCompactContext: true, ...change}));
  assert.ok(!managedHookSelection(base).gateway_args.includes('--allow-acknowledged-prepared-prompts'));
});

test('retirement selects only the existing owned ACK client and refuses missing or malformed dependencies', () => {
  const config={...base,hookPreparedPrompts:true,hookAcknowledgedPrompts:true,hookRetireRejectedTurns:true};
  const selected=managedHookSelection(config);
  assert.ok(selected.client_args.includes('--hook-retire-rejected-turns'));
  assert.deepEqual(selected.gateway_args,managedHookSelection({...config,hookRetireRejectedTurns:false}).gateway_args);
  assert.ok(!managedHookSelection(base).client_args.includes('--hook-retire-rejected-turns'));
  for(const change of [{hookRetireRejectedTurns:'true'},{hookAcknowledgedPrompts:false},{hookPreparedPrompts:false},
    {hookContinuationState:false},{requireMcpHookRelay:false}])assert.throws(()=>managedHookSelection({...config,...change}));
  const argv=['--repository-root',tmpdir(),'--state-dir',tmpdir(),'--codex-command','/fixture/codex',
    '--config','/fixture/profile.json','--hook-retire-rejected-turns'];
  assert.equal(parseManagedSessionArgs(argv).hook_retire_rejected_turns,true);
  assert.throws(()=>parseManagedSessionArgs([...argv,'--hook-retire-rejected-turns']));
});

test('actual owned-client CLI refuses retirement without ACK before opening private state or transport',t=>{
  const directory=mkdtempSync(join(tmpdir(),'are-hook-selection-denied-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const state=join(directory,'never-opened.json');
  const child=spawnSync(process.execPath,[resolve(import.meta.dirname,'../bin/are-codex-windows-client.mjs'),
    '--socket',join(directory,'absent.sock'),'--repository-root',process.cwd(),'--state-file',state,'--hook-retire-rejected-turns'],
    {encoding:'utf8',timeout:10000});
  assert.equal(child.status,2);assert.match(child.stderr,/Usage: are-codex-windows-client/);
  assert.equal(existsSync(state),false);assert.equal(existsSync(state+'.lock'),false);
});

test('origin selection is explicit and passes all existing owner/retirement prerequisites',()=>{
  const config={...base,hookPreparedPrompts:true,hookAcknowledgedPrompts:true,hookRetireRejectedTurns:true,hookOriginAssociations:true};
  assert.ok(managedHookSelection(config).client_args.includes('--hook-origin-associations'));
  assert.equal(managedHookSelection({...config,hookOriginAssociations:false}).client_args.includes('--hook-origin-associations'),false);
  assert.deepEqual(managedHookSelection(config).gateway_args,managedHookSelection({...config,hookOriginAssociations:false}).gateway_args);
  for(const change of [{hookOriginAssociations:'true'},{hookRetireRejectedTurns:false},{hookAcknowledgedPrompts:false},
    {hookPreparedPrompts:false},{hookContinuationState:false},{requireMcpHookRelay:false}])assert.throws(()=>managedHookSelection({...config,...change}));
  const args=['--repository-root',tmpdir(),'--state-dir',tmpdir(),'--codex-command','/fixture/codex','--config','/fixture/profile.json','--hook-origin-associations'];
  assert.equal(parseManagedSessionArgs(args).hook_origin_associations,true);
  assert.throws(()=>parseManagedSessionArgs([...args,'--hook-origin-associations']));
  assert.throws(()=>preflightManagedSession(parseManagedSessionArgs(args)),/origin-associations-require-posix-retirement/);
});

test('actual manager readiness checker requires the exact selected private-owner mode, not truthy or extra metadata',()=>{
  const config={...base,hookPreparedPrompts:true,hookAcknowledgedPrompts:true,hookRetireRejectedTurns:true,hookOriginAssociations:true};
  const admission={require_prepared_prompts:true,require_acknowledged_prepared_prompts:true,retirement_selected:true,
    origin_associations_selected:true,rendezvous_required:true,connection_bound:true,authority_effect:'none'};
  assert.deepEqual(verifyManagedPreparedAdmissionReadiness(config,{prepared_admission:admission}),admission);
  for(const change of [{origin_associations_selected:false},{origin_associations_selected:'true'},{retirement_selected:false},
    {connection_bound:false},{extra:true},{authority_effect:'approve'}])
    assert.throws(()=>verifyManagedPreparedAdmissionReadiness(config,{prepared_admission:{...admission,...change}}),/selection-mismatch/);
  const {origin_associations_selected,...v10}=admission;
  assert.throws(()=>verifyManagedPreparedAdmissionReadiness(config,{prepared_admission:v10}),/selection-mismatch/);
  assert.deepEqual(verifyManagedPreparedAdmissionReadiness({...config,hookOriginAssociations:false},{prepared_admission:v10}),v10);
  assert.throws(()=>verifyManagedPreparedAdmissionReadiness({...config,hookOriginAssociations:false},{prepared_admission:admission}),/selection-mismatch/);
});

for(const [retiring,malformedEpoch,origins] of [[false,false,false],[true,false,false],[true,true,false],[true,false,true],[true,true,true]]) test(`actual owned-client CLI ${malformedEpoch?'refuses malformed epoch for':'boots'} the selected ${origins?'v11 origins':retiring?'v10 retirement':'v9 ACK'} owner on one mock connection without a model turn`,
  {timeout:15000},async t=>{
    const directory=mkdtempSync(join(tmpdir(),'are-hook-selection-cli-'));
    const home=join(directory,'codex-home'),socketPath=join(directory,'gateway.sock'),statePath=join(directory,'client.json');
    mkdirSync(home,{mode:0o700});writeFileSync(join(home,'hooks.json'),JSON.stringify(hostedMcpHookProfile()),{mode:0o600});
    let child,connected,sequence=0;const methods=[];let fixtureError;
    const server=createServer(socket=>{
      connected=socket;let buffered='',handshaken=false;
      socket.on('data',chunk=>{
        try {
          buffered+=chunk.toString('utf8');
          for(let end;(end=buffered.indexOf('\n'))>=0;) {
            const line=buffered.slice(0,end);buffered=buffered.slice(end+1);if(!line)continue;
            const message=JSON.parse(line);
            if(!handshaken) {
              handshaken=true;assert.equal(message.consumer_id,'codex:human-chat');
              const token='source-fixture-only';
              socket.write(JSON.stringify({schema_version:GATEWAY_CONNECTED_SCHEMA,ok:true,consumer_id:'codex:human-chat',
                lane:'interaction-bound',backend_adapter_id:'codex-app-server/v1',resumed:false,
                continuity:{resume_token:token,resume_token_digest:digestValue(token),acknowledged_through:0},authority_effect:'none'})+'\n');
              continue;
            }
            if(message.schema_version)continue;
            methods.push(message.method);if(!Object.hasOwn(message,'id'))continue;
            const result=message.method==='initialize'?{userAgent:'codex-cli 0.162.0-alpha.17.2',platformFamily:'unix'}
              :message.method===GATEWAY_CONNECTION_EPOCH_GET?{schema_version:'are.gateway-connection-epoch/v1',
                connection_epoch_digest:'a'.repeat(64),authority_effect:'none',...(malformedEpoch?{untrusted_epoch:true}:{})}:{available:false};
            socket.write(JSON.stringify({schema_version:GATEWAY_DELIVERY_SCHEMA,sequence:++sequence,
              message:{jsonrpc:'2.0',id:message.id,result}})+'\n');
          }
        }catch(error){fixtureError=error;socket.destroy();}
      });
    });
    t.after(async()=>{
      if(child && child.exitCode===null && child.signalCode===null){const stopped=once(child,'exit');child.kill('SIGTERM');await stopped;}
      connected?.destroy();if(server.listening)await new Promise(done=>server.close(done));
      rmSync(directory,{recursive:true,force:true});
    });
    await new Promise((done,fail)=>{server.once('error',fail);server.listen(socketPath,done);});
    const selected=managedHookSelection({...base,stateDir:directory,hookPreparedPrompts:true,hookAcknowledgedPrompts:true,
      hookRetireRejectedTurns:retiring,hookOriginAssociations:origins});
    child=spawn(process.execPath,[resolve(import.meta.dirname,'../bin/are-codex-windows-client.mjs'),
      '--socket',socketPath,'--repository-root',process.cwd(),'--state-file',statePath,
      '--require-mcp-hook-relay','--require-restricted-mcp-catalog',...selected.client_args,'--port','0','--token','fixture-token'],
      {env:{...process.env,CODEX_HOME:home},stdio:['ignore','ignore','pipe']});
    const ready=await new Promise((done,fail)=>{
      let buffered='';const timer=setTimeout(()=>fail(Error('source CLI bootstrap timeout')),10000);
      child.once('error',error=>{clearTimeout(timer);fail(error);});
      child.once('exit',code=>{clearTimeout(timer);fail(Error(`source CLI exited ${code}: ${buffered}`));});
      child.stderr.on('data',chunk=>{
        buffered+=chunk.toString('utf8');const end=buffered.indexOf('\n');if(end<0)return;
        clearTimeout(timer);try{done(JSON.parse(buffered.slice(0,end)));}catch(error){fail(error);}
      });
    });
    assert.equal(fixtureError,undefined);
    if(malformedEpoch){
      assert.notEqual(ready.schema_version,'are.codex-windows-client-ready/v1');
      assert.equal(ready.reason,'windows-client.start-failed');
      assert.equal(ready.detail,'windows-client.native-epoch-unverified');
      assert.equal(methods.filter(method=>method==='initialize').length,1);
      assert.equal(methods.filter(method=>method===GATEWAY_CONNECTION_EPOCH_GET).length,1);
      assert.equal(methods.filter(method=>method==='turn/start').length,0);return;
    }
    assert.equal(ready.schema_version,'are.codex-windows-client-ready/v1');
    assert.equal(Boolean(ready.prepared_admission.retirement_selected),retiring);
    assert.equal(Boolean(ready.prepared_admission.origin_associations_selected),origins);
    assert.equal(ready.prepared_admission.connection_bound,true);
    const record=JSON.parse(readFileSync(statePath,'utf8'));
    assert.equal((origins?verifyOriginAssociatedRecoveryRecord:retiring?verifyRetiringRecoveryRecord:verifyAcknowledgedRecoveryRecord)(record),true);
    assert.equal((retiring?verifyAcknowledgedRecoveryRecord:verifyRetiringRecoveryRecord)(record),false);
    if(origins){assert.deepEqual(record.source_origins,[]);assert.equal(verifyRetiringRecoveryRecord(record),false);}
    assert.equal(record.pending_turn,null);assert.equal(record.accepted_turns.length,0);
    assert.equal(methods.filter(method=>method==='initialize').length,1);
    assert.equal(methods.filter(method=>method===GATEWAY_CONNECTION_EPOCH_GET).length,1);
    assert.equal(methods.filter(method=>method==='turn/start').length,0);
  });
