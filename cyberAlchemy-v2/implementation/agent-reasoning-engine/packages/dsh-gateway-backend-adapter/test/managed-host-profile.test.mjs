import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {loadDshManagedHostOptions, prepareDshManagedHistorySelection, validateDshManagedHostProfileInput,
  verifyDshManagedHistorySelection} from '../src/managed-host-profile.mjs';
import {createDshOwnedProviderLifetime} from '../src/web-provider-lifetime.mjs';
import {dshOwnedProviderConsumer, loadDshOwnedProviderSelection} from '../src/web-provider-selection.mjs';
import {parseDshWebHostArgs, preflightDshWebHost, runDshWebHost} from '../bin/are-dsh-web-host.mjs';
import {managedProviderSocketPath} from '../../codex-app-server-wrapper/src/managed-provider-lifetime.mjs';
import {createManagedHostStopSignal} from '../../codex-app-server-wrapper/src/managed-companion-lifecycle.mjs';
import {launchDshManagedCompanion} from '../src/managed-companion.mjs';
import {createGatewayProviderEndpointClient} from '../../codex-app-server-wrapper/src/gateway-provider-endpoint.mjs';
import {prepareProviderHistoryReaderPackage} from '../../codex-app-server-wrapper/src/provider-history-package.mjs';
import {COMPANION_RUNTIME_SOURCE_OPTIONS, materializeProductClosure} from '../../../src/product.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const root = resolve(import.meta.dirname, '../../..'), node = fs.realpathSync(process.execPath);
const graph = JSON.parse(fs.readFileSync(new URL('../config/dsh-host-owned-managed-history275.parent.candidate.json', import.meta.url)));
const closure = materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS);
let cache;
const packaged = () => cache ??= prepareProviderHistoryReaderPackage({root, closure, source_closure_digest: closure.closure_digest,
  node_path: node, node_sha256: sha(fs.readFileSync(node)), node_version: process.version});
function files(input) {return [input.selection_path, input.configuration_path, input.token_file].map(p => {
  const s = fs.statSync(p); return {path: p, sha: sha(fs.readFileSync(p)), size: s.size, ino: s.ino, mtime: s.mtimeMs, ctime: s.ctimeMs};
});}
function fixture(t, failure = false) {
  const home = fs.mkdtempSync(join(tmpdir(), 'are-dsh-history277-')); fs.chmodSync(home, 0o700);
  const consumer = dshOwnedProviderConsumer(home), token = 'e'.repeat(64), token_file = join(home, 'token');
  fs.writeFileSync(token_file, token, {mode: 0o600});
  const path = join(home, 'provider.json'), value = {schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: 'dsh',
    socket_path: managedProviderSocketPath(home), bindings: [{consumer_id: consumer, lane: 'interaction-bound', providers: ['objective_provider'], requirement_seed: 'none'}],
    limits: {timeout_ms: 2000, max_frame_bytes: 8192, max_in_flight: 2}};
  fs.writeFileSync(path, JSON.stringify(value), {mode: 0o600});
  const descriptor = {workspace: home, selection_path: path, selection_sha256: sha(fs.readFileSync(path))};
  const selected = {home, workspace: home, providerSelection: descriptor, semanticSelection: null};
  const slot = 'are_dsh_history_fixture_' + randomUUID(), counters = {imports: 0, calls: 0}; globalThis[slot] = counters;
  const entry = join(home, 'fixture.mjs');
  fs.writeFileSync(entry, `globalThis[${JSON.stringify(slot)}].imports++; export function createAreGatewayProviders(c,x) {return new Map(x.bindings.map(r=>[r.consumer_id,{lane:r.lane,providers:{objective_provider:()=>{globalThis[c.slot].calls++;${failure ? 'throw Error("offline failure");' : 'return {fixture:true};'}}}}]));}`, {mode: 0o600});
  const bootstrap = join(home, 'bootstrap.json');
  fs.writeFileSync(bootstrap, JSON.stringify({schema_version: 'are.gateway-provider-bootstrap-selection/v1', backend_agent: 'dsh', bindings: value.bindings,
    entry_file: 'fixture.mjs', entry_sha256: sha(fs.readFileSync(entry)), configuration: {slot}, review_ref: 'offline-fixture', open_questions_ref: 'offline-fixture-only', qualification: 'unqualified', authority_effect: 'none'}), {mode: 0o600});
  const history = {packaged: packaged(), package_digest: packaged().package_digest, root, node_path: node, entry_path: join(root, 'bin/are.mjs'),
    selection_path: join(home, 'reader.json'), configuration_path: join(home, 'history.json'), token_file, token_sha256: sha(token)};
  const input = parseDshWebHostArgs(['--home', home, '--workspace', home, '--runtime-bundle', join(home, 'unexecuted-runtime-bundle.json'),
    '--provider-endpoint-selection', path, '--provider-endpoint-selection-sha256', descriptor.selection_sha256,
    '--provider-bootstrap-selection', bootstrap, '--provider-bootstrap-selection-sha256', sha(fs.readFileSync(bootstrap))]);
  const profile = (mode, config = history) => {
    const p = join(home, 'profile-' + mode + '.json');fs.writeFileSync(p, JSON.stringify({schema_version: 'are.managed-companion-history-profile/v1',mode,configuration:config,qualification:'unqualified',authority_effect:'none'}),{mode:0o600});
    return {...input, companion_history_profile:p, companion_history_profile_sha256:sha(fs.readFileSync(p))};
  };
  const owners = [], clients = [];
  const owner = async (profileInput) => {
    const options = await loadDshManagedHostOptions(profileInput);
    const lifetime = createDshOwnedProviderLifetime({selected, manifest: graph, token, options: options.providerOptions});
    owners.push(lifetime);return {lifetime, provision: options.provision};
  };
  const request = () => {const c=createGatewayProviderEndpointClient({selected:loadDshOwnedProviderSelection(descriptor).selected,token});clients.push(c);return c.bindings().get(consumer).providers.objective_provider({id:'fixture-call'});};
  t.after(async()=>{for(const c of clients)c.close();for(const o of owners)await o.close();delete globalThis[slot];fs.rmSync(home,{recursive:true,force:true});});
  return {home, consumer, input, selected, history, counters, profile, owner, request, token};
}
test('real Host-local bootstrap and issue/retained profiles are inactive until explicit owner start', async t => {
  const h=fixture(t), first=await h.owner(h.profile('issue'));
  assert.equal(h.counters.imports,0);assert.equal(fs.existsSync(h.history.selection_path),false);
  assert.equal(first.lifetime.inspect().runtime_graph_digest,graph.material_digest);
  await first.lifetime.start();const selected=await prepareDshManagedHistorySelection(first.lifetime,first.provision);
  assert.equal(h.counters.imports,1);assert.equal(h.counters.calls,0);assert.equal(Object.keys(selected.environment).length,6);
  assert.equal(await verifyDshManagedHistorySelection(first.lifetime,selected),selected);
  assert.doesNotMatch(JSON.stringify(selected),new RegExp(h.token));
  await h.request();await first.lifetime.close();
  const retained={...h.history,configuration_digest:sha(fs.readFileSync(h.history.configuration_path))};
  const next=await h.owner(h.profile('retained',retained));await next.lifetime.start();const before=files(h.history);
  await assert.rejects(verifyDshManagedHistorySelection(next.lifetime,selected),/history-selection-unverified/);
  const chosen=await prepareDshManagedHistorySelection(next.lifetime,next.provision);
  await verifyDshManagedHistorySelection(next.lifetime,chosen);assert.deepEqual(files(h.history),before);assert.equal(h.counters.calls,1);
  await next.lifetime.close();await assert.rejects(verifyDshManagedHistorySelection(next.lifetime,chosen),/history-selection-unverified/);
});
test('late config drift and copied/foreign selections withdraw ready handoff without rewriting',async t=>{
  const h=fixture(t),o=await h.owner(h.profile('issue'));await o.lifetime.start();const chosen=await prepareDshManagedHistorySelection(o.lifetime,o.provision);
  await assert.rejects(verifyDshManagedHistorySelection(o.lifetime,JSON.parse(JSON.stringify(chosen))),/history-selection-unverified/);
  const before=fs.readFileSync(h.history.configuration_path);fs.writeFileSync(h.history.configuration_path,Buffer.concat([before,Buffer.from(' ')]),{mode:0o600});
  const changed=files(h.history);await assert.rejects(verifyDshManagedHistorySelection(o.lifetime,chosen),/history-selection-unverified/);
  assert.deepEqual(files(h.history),changed);assert.equal(h.counters.calls,0);
  fs.writeFileSync(h.history.configuration_path,before,{mode:0o600});
  fs.writeFileSync(h.history.token_file,'f'.repeat(64),{mode:0o600});
  await assert.rejects(verifyDshManagedHistorySelection(o.lifetime,chosen),/history-selection-unverified/);
  fs.writeFileSync(h.history.token_file,h.token,{mode:0o600});
  fs.writeFileSync(h.history.selection_path,'changed selection',{mode:0o600});
  await assert.rejects(verifyDshManagedHistorySelection(o.lifetime,chosen),/history-selection-unverified/);
  assert.equal(h.counters.calls,0);
});
test('unknown work cannot restart or publish history despite unchanged independent pins',async t=>{
  const h=fixture(t,true),o=await h.owner(h.profile('issue'));await o.lifetime.start();await prepareDshManagedHistorySelection(o.lifetime,o.provision);
  await assert.rejects(h.request());await o.lifetime.close();const before=files(h.history);
  const next=await h.owner(h.profile('retained',{...h.history,configuration_digest:sha(fs.readFileSync(h.history.configuration_path))}));
  await assert.rejects(next.lifetime.start(),/reconciliation-required/);
  await assert.rejects(prepareDshManagedHistorySelection(next.lifetime,next.provision),/history-selection-unverified/);
  assert.deepEqual(files(h.history),before);assert.equal(h.counters.calls,1);
});
test('closed Host options reject getters, discovery and conflicting ownership without evaluation',async t=>{
  const h=fixture(t);let gets=0;const getter={};Object.defineProperty(getter,'provider_service',{enumerable:true,get(){gets++;}});
  for(const opts of [getter,{accept_current:true},{companion_history:{}},{provider_bootstrap:{}}]) {
    await assert.rejects(loadDshManagedHostOptions(h.input,opts),/host-profile-options-unverified/);
  }
  assert.equal(gets,0);assert.equal(h.counters.imports,0);assert.equal(fs.existsSync(join(h.home,'provider-state')),false);
});
test('partial, malformed and unowned CLI profile pairs fail before native source or fixture initialization',async t=>{
  const h=fixture(t), base=['--home',h.home,'--workspace',h.home];
  assert.throws(()=>parseDshWebHostArgs([...base,'--provider-bootstrap-selection','/test/bootstrap']),/arguments-invalid/);
  assert.throws(()=>parseDshWebHostArgs([...base,'--companion-history-profile','/test/history']),/arguments-invalid/);
  for(const changed of [{provider_bootstrap_selection_sha256:'bad'},{provider_endpoint_selection:null},{runtime_bundle:null},
    {provider_bootstrap_selection:'relative'}, {provider_bootstrap_selection:h.home + '/../x'}]) {
    assert.throws(()=>validateDshManagedHostProfileInput({...h.input,...changed}),/host-profile-source-invalid/);
  }
  const unsafe={...h.input};Object.defineProperty(unsafe,'provider_bootstrap_selection',{enumerable:true,get(){assert.fail('getter must not run');}});
  assert.throws(()=>validateDshManagedHostProfileInput(unsafe),/host-profile-source-invalid/);
  const previous=process.env.ARE_GATEWAY_PROVIDER_TOKEN;
  try{process.env.ARE_GATEWAY_PROVIDER_TOKEN=h.token;
    await assert.rejects(runDshWebHost({...h.input,provider_bootstrap_selection_sha256:'bad'},{write(){assert.fail('no ready output');}}),e=>e.record?.phase==='validating-input'&&e.record?.reason==='dsh-web-host.host-profile-source-invalid');
    assert.equal(process.env.ARE_GATEWAY_PROVIDER_TOKEN,undefined);
  }finally{if(previous===undefined)delete process.env.ARE_GATEWAY_PROVIDER_TOKEN;else process.env.ARE_GATEWAY_PROVIDER_TOKEN=previous;}
  assert.equal(h.counters.imports,0);assert.equal(fs.existsSync(join(h.home,'provider-state')),false);
});
test('private profile pin failure and retained-mode absence never fall back to issue or current files',async t=>{
  const h=fixture(t),p=h.profile('issue');
  await assert.rejects(loadDshManagedHostOptions({...p,companion_history_profile_sha256:'0'.repeat(64)}),/options-unverified/);
  await assert.rejects(loadDshManagedHostOptions(h.profile('retained',{...h.history,configuration_digest:'0'.repeat(64)})),/options-unverified/);
  fs.chmodSync(p.companion_history_profile,0o644);await assert.rejects(loadDshManagedHostOptions(p),/options-unverified/);
  assert.equal(fs.existsSync(h.history.selection_path),false);assert.equal(h.counters.imports,0);
});
test('absent profile remains external/unselected and normal unflagged Host imports still work',async t=>{
  assert.deepEqual(await loadDshManagedHostOptions({}),{providerOptions:{},provision:null});
  assert.equal(await prepareDshManagedHistorySelection(null,null),null);assert.equal(await verifyDshManagedHistorySelection(null,null),null);
  const url=new URL('../src/managed-host-profile.mjs',import.meta.url).href;
  const run=spawnSync(node,['--input-type=module','--eval',`const m=await import(${JSON.stringify(url)});await m.loadDshManagedHostOptions({});try{m.validateDshManagedHostProfileInput({runtime_bundle:'/test/bundle',provider_endpoint_selection:'/test/endpoint',provider_endpoint_selection_sha256:'a'.repeat(64),provider_bootstrap_selection:'/test/bootstrap',provider_bootstrap_selection_sha256:'a'.repeat(64),companion_history_profile:'/test/history',companion_history_profile_sha256:'a'.repeat(64)});process.exitCode=1;}catch(e){if(e.message!=='dsh-web-host.history-profile-requires-flagged-owned-host')process.exitCode=2;}`],{encoding:'utf8',timeout:5000});
  assert.equal(run.status,0,run.stderr);
});
test('actual existing Host publishes selected data and launches only the shared explicitly selected Companion path',()=>{
  const source=fs.readFileSync(new URL('../bin/are-dsh-web-host.mjs',import.meta.url),'utf8');
  assert.ok(source.indexOf('await loadDshManagedHostOptions')<source.indexOf("require.resolve('@deepseek-ai/dsh/package.json')"));
  const start=source.indexOf('await providerLifetime.start()'),prepare=source.indexOf('await prepareDshManagedHistorySelection',start);
  assert.ok(prepare>start&&prepare<source.indexOf("import(pathToFileURL(join(dshRoot",start));
  const verify=source.indexOf('await verifyDshManagedHistorySelection(providerLifetime, companionHistory)');
  assert.ok(verify>prepare&&verify<source.indexOf('schema_version: "are.dsh-web-host-ready/v1"',verify));
  assert.match(source,/companion_history_selection: companionHistory/);assert.doesNotMatch(source,/spawn\(|Object\.assign\(process\.env.*companionHistory/);
  assert.match(source,/companion = await launchDshManagedCompanion/);assert.match(source,/companion\?\.close\(\)/);
  assert.match(source,/companion\.stopped/);assert.match(source,/parentStop\.stopped/);
  assert.ok(closure.files.some(r=>r.path.endsWith('/dsh-gateway-backend-adapter/src/managed-host-profile.mjs')));
});

test('actual DSH owner and verified selection deliver observer/history to shared synthetic child, without provider dispatch',async t=>{
  const h=fixture(t),o=await h.owner(h.profile('issue'));await o.lifetime.start();
  const history=await prepareDshManagedHistorySelection(o.lifetime,o.provision),parent=new EventEmitter();parent.connected=true;
  const parentStop=createManagedHostStopSignal(parent);t.after(()=>parentStop.close());
  let child,env,spawns=0;
  const launch=async chosen=>launchDshManagedCompanion({owner:o.lifetime,history:chosen,launch:{command:'/synthetic/not-executed',args:[],mode:'direct'},
    socket:join(h.home,'observer.sock'),token:'c'.repeat(64),parentStop,
    spawnChild:(_command,_args,opts)=>{spawns++;env=opts.env;child=new EventEmitter();child.kill=()=>{queueMicrotask(()=>child.emit('exit'));return true;};queueMicrotask(()=>child.emit('spawn'));return child;}});
  await assert.rejects(launch(JSON.parse(JSON.stringify(history))),/history-selection-unverified/);assert.equal(spawns,0);
  const companion=await launch(history);assert.equal(spawns,1);assert.equal(env.ARE_COMPANION_NODE,history.environment.ARE_COMPANION_NODE);
  assert.equal(env.ARE_COMPANION_OBSERVATION_SOCKET,join(h.home,'observer.sock'));assert.equal(env.ARE_ADAPTER_OBSERVATION_TOKEN,'c'.repeat(64));
  assert.equal(env.ARE_GATEWAY_PROVIDER_TOKEN,undefined);assert.equal(h.counters.calls,0);
  parent.emit('disconnect');assert.equal(await parentStop.stopped,'parent-disconnected');await companion.close();
  await o.lifetime.close();assert.equal(h.counters.calls,0);
});

test('DSH parent stop during pending child readiness closes the child before refusing handoff',async t=>{
  const h=fixture(t),o=await h.owner(h.profile('issue'));await o.lifetime.start();const history=await prepareDshManagedHistorySelection(o.lifetime,o.provision);
  const parent=new EventEmitter(),parentStop=createManagedHostStopSignal(parent);t.after(()=>parentStop.close());let stopped=false;
  const pending=launchDshManagedCompanion({owner:o.lifetime,history,launch:{command:'/synthetic/not-executed',args:[],mode:'direct'},
    socket:join(h.home,'observer.sock'),token:'c'.repeat(64),parentStop,spawnChild:()=>{
      const child=new EventEmitter();child.kill=()=>{stopped=true;queueMicrotask(()=>child.emit('exit'));return true;};
      queueMicrotask(()=>parent.emit('SIGTERM'));return child;}});
  await assert.rejects(pending,/owner-stopped/);assert.equal(stopped,true);assert.equal(h.counters.calls,0);await o.lifetime.close();
});

// Open Questions: literal source ordering and Node fixtures do not prove actual
test('late DSH owner loss or history drift withdraws spawned Companion and closes its child',async t=>{
  for(const mode of ['owner-loss','history-drift']) {
    const h=fixture(t),o=await h.owner(h.profile('issue'));await o.lifetime.start();
    const history=await prepareDshManagedHistorySelection(o.lifetime,o.provision),parentStop=createManagedHostStopSignal(new EventEmitter());
    let stopped=false;
    try {await assert.rejects(launchDshManagedCompanion({owner:o.lifetime,history,
      launch:{command:'/synthetic/not-executed',args:[],mode:'direct'},socket:join(h.home,'observer.sock'),token:'c'.repeat(64),parentStop,
      spawnChild:()=>{const child=new EventEmitter();child.kill=()=>{stopped=true;queueMicrotask(()=>child.emit('exit'));return true;};
        queueMicrotask(()=>{
          if(mode==='owner-loss')void o.lifetime.close();
          else fs.appendFileSync(h.history.configuration_path,' ');
          child.emit('spawn');
        });return child;}}),/service-unavailable|history-selection-unverified/);
      assert.equal(stopped,true);assert.equal(h.counters.calls,0);
    }finally{parentStop.close();await o.lifetime.close();}
  }
});

// Open Questions: literal source ordering and Node fixtures do not prove actual
// DSH/GUI startup, authenticated identity, interpreter quality or installed joins.
