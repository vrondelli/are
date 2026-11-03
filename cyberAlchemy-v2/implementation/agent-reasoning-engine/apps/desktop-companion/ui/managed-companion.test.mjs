import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {validManagedCompanionObservation, readManagedCompanionObservation, unavailableManagedCompanionObservation}
  from '../../../packages/codex-app-server-wrapper/src/managed-companion-observation.mjs';

const app=readFileSync(new URL('./app.js',import.meta.url),'utf8'),rust=readFileSync(new URL('../src-tauri/src/main.rs',import.meta.url),'utf8'),html=readFileSync(new URL('./dashboard.html',import.meta.url),'utf8');
const camel=v=>v&&typeof v==='object'?Array.isArray(v)?v.map(camel):Object.fromEntries(Object.entries(v).map(([k,x])=>[k.replace(/_([a-z])/g,(_,c)=>c.toUpperCase()),camel(x)])):v;
const launch={mode:'direct'},base=()=>readManagedCompanionObservation(null,{backend_agent:'codex',launch});
const started=(patch={})=>({...base(),status:'process-started',ready_basis:'process-spawn',...patch});
function fixture(invoke=async()=>({})) {
  const nodes=new Map(),node=()=>({hidden:false,textContent:'',children:[],dataset:{},setAttribute(){},replaceChildren(...v){this.children=v;},append(...v){this.children.push(...v);}});
  const document={documentElement:{dataset:{page:'test'}},createElement:node,getElementById(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);}};
  const context=vm.createContext({document,setTimeout,clearTimeout,TextEncoder,globalThis:{__TAURI__:{core:{invoke}}}});
  vm.runInContext(app,context);return{context,nodes,text:id=>document.getElementById(id).textContent};
}
const snapshot=()=>({schemaVersion:'are.companion-adapter-observation/v1',authorityEffect:'none',hostTaskControlStatus:'unverified',sessionFaultStatus:'not-observed',runtimeEpochId:'offline-companion-ui',
  observedAtUnixMs:Date.now(),selectedBackendAdapterId:'codex-app-server/v1',clientLinkStatus:'connected',gatewayStatus:'running',backendStatus:'ready',selectedPathStatus:'ready',
  backendCapabilities:{turnStart:'supported',turnInterrupt:'supported',turnSteer:'unsupported',threadResume:'supported',threadCompact:'unsupported',effectRequests:'unsupported',historyPersistence:'ephemeral'},managedCompanion:camel(started())});

test('actual renderer and Node validators agree on lifecycle facts and reject contradictory or private claims',()=>{
  const{context}=fixture();
  for(const v of [base(),started(),readManagedCompanionObservation(null,{backend_agent:'dsh'}),unavailableManagedCompanionObservation(),
    started({status:'orb-ready',launch_mode:'native-orb',ready_basis:'native-orb-marker'}),started({status:'closing',stop_reason:'owner-stop'}),
    started({status:'closed',stop_reason:'owner-stop',process_exit_observed:true}),started({status:'faulted',stop_reason:'child-exit',process_exit_observed:true}),
    {...base(),status:'faulted',stop_reason:'spawn-failed'},started({status:'faulted',stop_reason:'stop-unconfirmed'})]){
    assert.equal(validManagedCompanionObservation(v),true,JSON.stringify(v));assert.equal(context.validManagedCompanion(camel(v)),true);
  }
  for(const patch of [{token:'private'},{pid:10},{gui_state:'ready'},{descendant_cleanup:'confirmed'},{qualification:'qualified'},{authority_effect:'granted'},
    {process_exit_observed:true},{status:'orb-ready'},{status:'closed'},{stop_reason:'owner-stop'},{backend_agent:'browser'},{ready_basis:'native-orb-marker'}]){
    const v=started(patch);assert.equal(validManagedCompanionObservation(v),false);assert.equal(context.validManagedCompanion(camel(v)),false);
  }
});
test('minimal disclosure separates child spawn/orb readiness, child exit, GUI and per-thread reasoning across three panels',()=>{
  const{context,text}=fixture();context.paintManagedCompanion(camel(started()));
  for(const prefix of ['managed-companion','thread-companion','diagnostic-companion']){
    assert.equal(text(prefix+'-status'),'Process started');assert.match(text(prefix+'-detail'),/Dashboard rendering, descendant cleanup and control of this chat are not verified/);
    assert.match(text(prefix+'-detail'),/Separate from per-thread reasoning/);
  }
  context.paintManagedCompanion(camel(started({status:'orb-ready',launch_mode:'native-orb',ready_basis:'native-orb-marker'})));
  assert.match(text('managed-companion-status'),/Orb ready.*dashboard unverified/);
  context.paintManagedCompanion(camel(started({status:'closed',stop_reason:'owner-stop',process_exit_observed:true})));
  assert.equal(text('managed-companion-status'),'Child exit observed');assert.match(text('managed-companion-detail'),/descendant cleanup.*not verified/);
});
test('actual refresh withdraws all process claims on pending reads, expiry, foreign identity, absence and errors',async()=>{
  let value=snapshot(),pending=false,failed=false,resolve;
  const{context,text}=fixture(command=>command==='get_adapter_inventory'?Promise.resolve([]):command!=='get_adapter_snapshot'?Promise.resolve({}):
    failed?Promise.reject(Error('private-native-payload')):pending?new Promise(r=>{resolve=r;}):Promise.resolve(value));
  await context.refreshAdapterSnapshot();assert.equal(text('managed-companion-status'),'Process started');
  pending=true;const read=context.refreshAdapterSnapshot();for(const p of ['managed-companion','thread-companion','diagnostic-companion'])assert.equal(text(p+'-status'),'Reading…');
  resolve(value);await read;pending=false;
  vm.runInContext('lastAdapterObservationAt=Date.now()-OBSERVATION_MAX_AGE_MS-1;expireOtherObservations()',context);assert.equal(text('thread-companion-status'),'Stale');
  value={...snapshot(),managedCompanion:camel(started({backend_agent:'dsh'}))};await context.refreshAdapterSnapshot();assert.equal(text('managed-companion-status'),'Incompatible');
  value=snapshot();delete value.managedCompanion;await context.refreshAdapterSnapshot();assert.match(text('managed-companion-status'),/Not reported/);
  failed=true;await context.refreshAdapterSnapshot();assert.equal(text('diagnostic-companion-status'),'Unavailable');assert.doesNotMatch(text('diagnostic-companion-detail'),/private-native-payload|process-spawn/);
});
test('additional DSH observer owns independent Companion status and loses it on pending, stale and invalid data',async()=>{
  let rows=[{slot:1,source:'dsh-web-host-process',backendAdapterId:'deepseek-harness-web/are-v1',gatewayStatus:'running',backendStatus:'running',
    selectedPathStatus:'not-observed',observedAtUnixMs:Date.now(),reasonCode:null,managedCompanion:camel(started({backend_agent:'dsh'}))}],pending=false,resolve;
  const{context,nodes}=fixture(command=>command==='get_adapter_inventory'?pending?new Promise(r=>{resolve=r;}):Promise.resolve(rows):Promise.resolve({}));
  const list=()=>nodes.get('adapter-inventory-list');await context.refreshAdapterInventory();assert.match(list().children[0].children.at(-1).children[0].textContent,/Companion child.*Process started/);
  pending=true;const read=context.refreshAdapterInventory();assert.equal(list().children.length,0);resolve(rows);await read;pending=false;
  vm.runInContext('lastAdapterInventoryObservationAt=Date.now()-OBSERVATION_MAX_AGE_MS-1;expireOtherObservations()',context);assert.equal(list().children.length,0);
  rows=[{...rows[0],managedCompanion:{...rows[0].managedCompanion,guiState:'ready'}}];await context.refreshAdapterInventory();assert.equal(list().children.length,0);
});
test('typed native source and three HTML disclosures preserve closed schema, backend binding and no operational controls',()=>{
  assert.match(rust,/struct ManagedCompanionObservation/);assert.match(rust,/deny_unknown_fields/);
  assert.match(rust,/value\.get\("managed_companion"\)\.map\(project_managed_companion\)\.transpose\(\)\?/);
  assert.match(rust,/managed_companion: snapshot\.managed_companion/);assert.match(rust,/managed_companion: None/);
  assert.match(rust,/companion\.backend_agent/);assert.match(rust,/v\.gui_state != "not-verified"/);assert.match(rust,/v\.descendant_cleanup != "not-verified"/);
  for(const prefix of ['managed-companion','thread-companion','diagnostic-companion']){
    assert.match(html,new RegExp('id="'+prefix+'-status"'));assert.match(html,new RegExp('id="'+prefix+'-detail"'));
  }
  const block=html.slice(html.indexOf('id="managed-companion-title"'),html.indexOf('id="managed-companion-detail"')+200);
  assert.doesNotMatch(block,/<button|onclick|retry/);
});

// Open Questions: Node VM and Rust-source checks do not compile or run Tauri,
// qualify layout/accessibility, authenticate owners, render a GUI or activate ARE.
