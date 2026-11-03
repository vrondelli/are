import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {validProviderLifetimeObservation} from '../../../packages/codex-app-server-wrapper/src/provider-lifetime-observation.mjs';

const app=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const rust=readFileSync(new URL('../src-tauri/src/main.rs',import.meta.url),'utf8');
const html=readFileSync(new URL('./dashboard.html',import.meta.url),'utf8');
const camel=v=>v && typeof v==='object'?Array.isArray(v)?v.map(camel):Object.fromEntries(Object.entries(v).map(([k,x])=>[k.replace(/_([a-z])/g,(_,c)=>c.toUpperCase()),camel(x)])):v;
const ready=(patch={})=>({schema_version:'are.provider-lifetime-observation/v1',ownership:'managed',status:'ready',backend_agent:'dsh',source_kind:'pinned-source',bootstrap_status:'initialized',active_request_count:1,uncertain_request_count:0,durable_record_count:2,qualification:'unqualified',authority_effect:'none',...patch});
function fixture(invoke=async()=>({})) {
  const nodes=new Map(),node=()=>({hidden:false,textContent:'',children:[],dataset:{},setAttribute(){},replaceChildren(...v){this.children=v;},append(...v){this.children.push(...v);}});
  const document={documentElement:{dataset:{page:'test'}},createElement:node,getElementById(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);}};
  const context=vm.createContext({document,setTimeout,clearTimeout,TextEncoder,globalThis:{__TAURI__:{core:{invoke}}}});
  vm.runInContext(app,context);return {context,nodes,text:id=>document.getElementById('provider-lifetime-'+id).textContent};
}
const snapshot=()=>({schemaVersion:'are.companion-adapter-observation/v1',authorityEffect:'none',hostTaskControlStatus:'unverified',sessionFaultStatus:'not-observed',runtimeEpochId:'owner-ui-epoch',
  observedAtUnixMs:Date.now(),selectedBackendAdapterId:'deepseek-harness-headless/v1',clientLinkStatus:'connected',gatewayStatus:'running',backendStatus:'ready',selectedPathStatus:'ready',
  backendCapabilities:{turnStart:'supported',turnInterrupt:'supported',turnSteer:'unsupported',threadResume:'supported',threadCompact:'unsupported',effectRequests:'unsupported',historyPersistence:'ephemeral'},providerLifetime:camel(ready())});

test('actual UI and Node agree on all owner states, bounded counts, absence and closed schema',()=>{
  const {context}=fixture();
  for(const v of [ready(),ready({status:'prepared',bootstrap_status:'prepared',active_request_count:null,uncertain_request_count:null,durable_record_count:null}),
    ready({status:'starting',bootstrap_status:'initializing',active_request_count:null,uncertain_request_count:null,durable_record_count:null}),
    ready({status:'faulted',bootstrap_status:'failed',uncertain_request_count:1}),ready({status:'closing'}),ready({status:'closed'}),
    ready({ownership:'external',status:'external-unprobed',source_kind:'external',bootstrap_status:'not-selected',active_request_count:null,uncertain_request_count:null,durable_record_count:null}),
    ready({ownership:'none',status:'disabled',backend_agent:null,source_kind:'none',bootstrap_status:'not-selected',active_request_count:null,uncertain_request_count:null,durable_record_count:null}),
    ready({ownership:'unknown',status:'unavailable',backend_agent:null,source_kind:'unknown',bootstrap_status:'unknown',active_request_count:null,uncertain_request_count:null,durable_record_count:null})]) {
    assert.equal(validProviderLifetimeObservation(v),true);assert.equal(context.validProviderLifetime(camel(v)),true);
  }
  for(const patch of [{prompt:'private'},{qualification:'qualified'},{authority_effect:'granted'},{status:'healthy'},{bootstrap_status:'failed'},
    {active_request_count:17},{durable_record_count:129},{uncertain_request_count:3},{active_request_count:null},{ownership:'external'}]) {
    const v=ready(patch);assert.equal(validProviderLifetimeObservation(v),false);assert.equal(context.validProviderLifetime(camel(v)),false);
  }
});

test('minimal read-only rendering separates service readiness, bootstrap, uncertain work and reasoning quality',()=>{
  const {context,text}=fixture();context.paintProviderLifetime(camel(ready()));
  assert.match(text('status'),/Listening.*interpreter unqualified/);assert.match(text('detail'),/Source: pinned-source.*Bootstrap: initialized.*Active requests: 1.*Uncertain outcomes: 0/);
  assert.match(text('detail'),/not interpreter quality or per-thread reasoning/);
  context.paintProviderLifetime(camel(ready({status:'closed',uncertain_request_count:1})));
  assert.match(text('status'),/Closed admission/);assert.match(text('detail'),/does not prove pending work stopped/);assert.match(text('detail'),/No automatic retry or repair/);
  for(const posture of ['Reading…','Stale','Unavailable','Incompatible']) {context.paintProviderLifetime(camel(ready()),posture);assert.equal(text('status'),posture);assert.doesNotMatch(text('detail'),/Active requests: 1/);}
  context.paintProviderLifetime(undefined);assert.match(text('status'),/Not reported/);assert.match(text('detail'),/Absence does not mean zero work/);
});

test('actual full refresh withdraws service evidence during pending reads, expiry, malformed data, absence and errors',async()=>{
  let value=snapshot(),pending=false,failed=false,resolve;
  const {context,text}=fixture(command=>command==='get_adapter_inventory'?Promise.resolve([]):command!=='get_adapter_snapshot'?Promise.resolve({}):failed?Promise.reject(Error('private details')):pending?new Promise(r=>{resolve=r;}):Promise.resolve(value));
  await context.refreshAdapterSnapshot();assert.match(text('status'),/Listening/);
  pending=true;const read=context.refreshAdapterSnapshot();assert.equal(text('status'),'Reading…');resolve(value);await read;pending=false;
  vm.runInContext('lastAdapterObservationAt=Date.now()-OBSERVATION_MAX_AGE_MS-1;expireOtherObservations()',context);assert.equal(text('status'),'Stale');
  value={...snapshot(),providerLifetime:{...camel(ready()),prompt:'private'}};await context.refreshAdapterSnapshot();assert.equal(text('status'),'Incompatible');
  value=snapshot();delete value.providerLifetime;await context.refreshAdapterSnapshot();assert.match(text('status'),/Not reported/);
  failed=true;await context.refreshAdapterSnapshot();assert.equal(text('status'),'Unavailable');assert.doesNotMatch(text('detail'),/private details/);
});

test('additional adapters keep separate owner summaries and discard them at read start, expiry and invalid observation',async()=>{
  let rows=[{slot:1,source:'dsh-web-host-process',backendAdapterId:'deepseek-harness-web/are-v1',gatewayStatus:'running',backendStatus:'running',selectedPathStatus:'not-observed',observedAtUnixMs:Date.now(),reasonCode:null,providerLifetime:camel(ready())}],pending=false,resolve;
  const {context,nodes}=fixture(command=>command==='get_adapter_inventory'?pending?new Promise(r=>{resolve=r;}):Promise.resolve(rows):Promise.resolve({}));
  const list=()=>nodes.get('adapter-inventory-list');await context.refreshAdapterInventory();assert.equal(list().children.length,1);
  assert.match(list().children[0].children.at(-1).children[0].textContent,/Provider service.*Listening/);
  assert.equal(nodes.get('provider-lifetime-status')?.textContent??'','');
  pending=true;const read=context.refreshAdapterInventory();assert.equal(list().children.length,0);resolve(rows);await read;pending=false;
  vm.runInContext('lastAdapterInventoryObservationAt=Date.now()-OBSERVATION_MAX_AGE_MS-1;expireOtherObservations()',context);assert.equal(list().children.length,0);
  rows=[{...rows[0],providerLifetime:{...camel(ready()),qualification:'qualified'}}];await context.refreshAdapterInventory();assert.equal(list().children.length,0);
});

test('HTML and source-only typed Rust bridge carry optional owner observations without mutation controls',()=>{
  assert.match(html,/id="provider-lifetime-status".*role="status"/);assert.match(html,/id="provider-lifetime-detail"/);
  assert.match(rust,/struct ProviderLifetimeObservation/);assert.match(rust,/provider_lifetime: Option<ProviderLifetimeObservation>/);
  assert.match(rust,/value\.get\("provider_lifetime"\)\.map\(project_provider_lifetime\)\.transpose\(\)\?/);
  assert.match(rust,/provider_lifetime: snapshot\.provider_lifetime/);assert.match(rust,/provider_lifetime: None/);
  assert.match(rust,/n <= 16/);assert.match(rust,/n <= 128/);assert.match(rust,/deny_unknown_fields/);
  const section=html.slice(html.indexOf('id="provider-lifetime-title"'),html.indexOf('id="provider-lifetime-detail"'));
  assert.doesNotMatch(section,/<button|onclick|activate|retry/);
  // These are Node VM/source contract checks, not Rust compilation, a running
  // Tauri bridge, browser layout/accessibility or native GUI qualification.
});

// Open Questions: native GUI/bridge acceptance and actual interpreter quality
// remain in the complete finishing roadmap; no UI action is added here.
