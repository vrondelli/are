import assert from 'node:assert/strict';
import test from 'node:test';
import {readPreparedProviderFrames,readProviderContextFrames,requirePreparedProviderFrames,requireProviderContextFrames}
  from '../scripts/prepared-provider-frames.mjs';
import {projectNativeContextMessage,restoreNativeContextMessage} from '../src/plan-requirement-projection.mjs';
import {contextTextCanonicalJson} from '../../context-basis-runtime/src/short-text-symbols.mjs';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {createCodexAppServerWrapper,createGatewayWrapperFactory,loadRepositoryProfile} from '../index.mjs';
import {createManagedLearningSelection} from '../src/managed-learning-selection.mjs';
import {createManagedPlanContextProvider} from '../src/managed-plan-context.mjs';
import {createReasoningStateLedger} from '../../reasoning-state-runtime/index.mjs';
import {semanticModulePort} from './semantic-module-fixture.mjs';

const digest='a'.repeat(64),header='cyberalchemy.are.context-basis',manifest='cyberalchemy.are.context-manifest';
const options={framing_schema:'are.native-context-manifest/v2'};
function fixture(owner=digest) {
  const source={params:{additionalContext:{[header]:{kind:'application',value:JSON.stringify({context_envelope_digest:owner})},
    'cyberalchemy.are.context-delivery':{kind:'application',value:JSON.stringify({literal:'日本語 🦉 "quoted" \\ exact\n'.repeat(200)})}}}};
  const projected=projectNativeContextMessage(source,options);
  const input=Object.entries(projected.params.additionalContext).sort(([a],[b])=>a.localeCompare(b)).map(([key,row])=>({
    type:'message',role:'developer',content:[{type:'input_text',text:`<${key}>${row.value}</${key}>`}]}));
  return {source,projected,body:{input}};
}
test('reads exact native developer text wrappers and uses the existing bounded owner frame decoder',()=>{
  const {source,projected,body}=fixture(),read=readPreparedProviderFrames(body,digest);
  assert.deepEqual(read.context,projected.params.additionalContext);
  assert.deepEqual(restoreNativeContextMessage({params:{additionalContext:read.context}},options),source);
  assert.equal(read.bytes,body.input.reduce((n,item)=>n+Buffer.byteLength(item.content[0].text),0));
  assert.deepEqual(read.hooks,[]);
});
test('ordinary packed Observe uses explicit v1 framing and validates each current/historical group',()=>{
  const frameOptions={framing_schema:'are.native-context-chunk/v1'};
  const make=owner=>{
    const {source}=fixture(owner),projected=projectNativeContextMessage(source,frameOptions);
    return {source,projected,input:Object.entries(projected.params.additionalContext).sort(([a],[b])=>a.localeCompare(b))
      .map(([key,row])=>({role:'developer',content:[{type:'input_text',text:`<${key}>${row.value}</${key}>`}]}))};
  };
  const old=make('b'.repeat(64)),current=make(digest),body={input:current.input};
  const read=readProviderContextFrames(body,digest,frameOptions);
  assert.deepEqual(read.context,current.projected.params.additionalContext);
  assert.deepEqual(restoreNativeContextMessage({params:{additionalContext:read.context}},frameOptions),current.source);
  assert.deepEqual(readProviderContextFrames({input:[...old.input,...current.input]},digest,frameOptions).context,read.context);
  assert.throws(()=>readProviderContextFrames({input:old.input},digest,frameOptions),/unique-current-group/);
  assert.throws(()=>readProviderContextFrames({input:[...current.input,...current.input]},digest,frameOptions),/unique-current-group/);
  assert.throws(()=>readProviderContextFrames(body,digest),/framing-required/);
  assert.throws(()=>readProviderContextFrames(body,digest,options));
  for(const mutate of [rows=>rows.splice(1,1),rows=>rows.pop(),rows=>rows.shift(),
    rows=>{rows[1].content[0].text=rows[1].content[0].text.replace('日本','日木');},
    rows=>{for(const row of rows)row.role='user';}]) {
    const rows=structuredClone(current.input);mutate(rows);
    assert.throws(()=>readProviderContextFrames({input:rows},digest,frameOptions));
    assert.throws(()=>readProviderContextFrames({input:[...old.input,...rows]},digest,frameOptions),
      undefined,'Retained history cannot supply missing or corrupted current wire.');
  }
});
for(const compact of [false,true])test(compact
  ? 'explicit ordinary compact alpha17 restores actual full35 wire without granting prepared hooks'
  : 'ordinary alpha17 whole35 wire is refused when physical framing exceeds the unchanged cap',async context=>{
  const root=resolve(import.meta.dirname,'..'),repository=resolve(root,'../../../../..');
  const selectedPath=resolve(root,'../dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json');
  const loaded=loadRepositoryProfile(resolve(root,'profiles/repository-codex-0162-alpha17.candidate.json'),repository);
  assert.equal(loaded.ok,true);
  const selected=JSON.parse(readFileSync(selectedPath,'utf8'));
  const plan=createManagedPlanContextProvider({workspace:resolve(root,'../../../..'),selection_path:selectedPath});
  const ledger=createReasoningStateLedger(),thread='source-observe-full35';
  const profile={...loaded.value,
    ...(compact?{evolution_signals:{...loaded.value.evolution_signals,enabled:true}}:{}),
    context_projection:{...loaded.value.context_projection,lossless_delivery_projection:true,native_context_chunks:true}};
  const scratch=compact?mkdtempSync(resolve(tmpdir(),'are-ordinary-compact-source-')):null;
  const createOptions={loaded_profile:profile,
  decision_profile:loaded.decision_profile,definition_catalog:loaded.definition_catalog,
  ontology_snapshot:loaded.ontology_snapshot,source_snapshot:loaded.source_snapshot,
  context_source_provider:loaded.context_source_provider,module_port:semanticModulePort(),
  plan_context_provider:plan.provider,plan_source_observer:plan.observeSources,reasoning_ledger:ledger};
  const instance=compact?createGatewayWrapperFactory({loaded,effective_profile:profile,backend_agent:'codex',
    module_port:semanticModulePort(),selected_plan:plan,allow_compact_ordinary_context:true,
    managed_learning_selection:createManagedLearningSelection({mode:'observe',repository_root:repository,owner_state_dir:scratch}),
    wrapper_constructor:options=>createCodexAppServerWrapper({...options,reasoning_ledger:ledger})})
      ({consumer_id:'codex:human-chat',lane:'interaction-bound'}):createCodexAppServerWrapper(createOptions);
  try {
    const text='Research ARE finishing obligations. Do not use tools.';
    const action=await instance.processClientMessage({jsonrpc:'2.0',id:1,method:'turn/start',params:{threadId:thread,
      input:[{type:'text',text}],additionalContext:{'cyberalchemy.request-context':{kind:'application',value:JSON.stringify({
        schema_version:'are.request-context-hint/v1',raw_request:text,
        requirement_seed:selected.feature_obligations.map(row=>row.summary).sort()})}}}},{hosted_input_verified:true});
    assert.equal(action.to_server.length,1,JSON.stringify(action.to_client));
    const state=ledger.snapshot().findLast(row=>row.event_kind==='semantic-turn-state-prepared').content.state;
    assert.equal(state.context_delivery_binding.schema_version,compact?'are.context-delivery-binding/v3':'are.context-delivery-binding/v1');
    const body={input:Object.entries(action.to_server[0].params.additionalContext).sort(([a],[b])=>a.localeCompare(b))
      .map(([key,row])=>({role:'developer',content:[{type:'input_text',text:`<${key}>${row.value}</${key}>`}]}))};
    const options={state,receipt:action.model_entry_receipts[0],thread_id:thread,selected_plan:selected};
    const physicalBytes=body.input.reduce((n,row)=>n+Buffer.byteLength(row.content[0].text),0);
    assert.equal(state.context_delivery_binding.max_inline_bytes,32768);
    assert.ok(state.context_delivery_binding.inline_bytes<=32768);
    if(compact) {
      const read=requireProviderContextFrames(body,options);
      assert.deepEqual(read.decoded.payload.selected_context_items,state.context_envelope.value.included_items);
      for(const field of ['feature_obligations','unresolved_decisions','source_refs'])
        assert.deepEqual(read.decoded.plan[field],selected[field]);
      assert.ok(physicalBytes<=32768);assert.ok(Buffer.byteLength(JSON.stringify(action.to_server[0]))<=32768);
      assert.equal(read.frame.hooks.length,0);
      assert.throws(()=>requirePreparedProviderFrames(body,options),/unique-current-hook-required/);
      const learningView=JSON.parse(read.decoded.message.params.additionalContext['cyberalchemy.are.interaction-learning'].value);
      assert.deepEqual(learningView.items,[],'Observe retains its owner view but must not inject applied lessons.');
      const unsigned=await instance.processClientMessage({jsonrpc:'2.0',id:'unsigned',method:'turn/start',
        params:{threadId:'unsigned-thread',input:[{type:'text',text:'do next'}]}});
      assert.equal(unsigned.to_server.length,0);
      assert.ok(unsigned.to_client.some(row=>row.error?.data?.reason_codes?.includes('ordinary-context.hosted-input-unverified')));
      await instance.processServerMessage({jsonrpc:'2.0',id:1,result:{turn:{id:'ordinary-source-first'}}});
      await instance.processServerMessage({jsonrpc:'2.0',method:'turn/completed',
        params:{threadId:thread,turn:{id:'ordinary-source-first',status:'completed'}}});
      const next=await instance.processClientMessage({jsonrpc:'2.0',id:2,method:'turn/start',
        params:{threadId:thread,input:[{type:'text',text:'do next'}]}},{hosted_input_verified:true});
      assert.equal(next.to_server.length,1,JSON.stringify(next.to_client));
      const nextState=ledger.snapshot().findLast(row=>row.event_kind==='semantic-turn-state-prepared').content.state;
      const nextBody={input:Object.entries(next.to_server[0].params.additionalContext).sort(([a],[b])=>a.localeCompare(b))
        .map(([key,row])=>({role:'developer',content:[{type:'input_text',text:`<${key}>${row.value}</${key}>`}]}))};
      const nextOptions={state:nextState,receipt:next.model_entry_receipts[0],thread_id:thread,selected_plan:selected};
      const nextRead=requireProviderContextFrames(nextBody,nextOptions);
      for(const field of ['feature_obligations','unresolved_decisions','source_refs'])
        assert.deepEqual(nextRead.decoded.plan[field],selected[field]);
      assert.deepEqual(nextRead.decoded.payload.selected_context_items,nextState.context_envelope.value.included_items);
      assert.ok(Buffer.byteLength(JSON.stringify(next.to_server[0]))<=32768);assert.ok(nextRead.frame.bytes<=32768);
      assert.throws(()=>requireProviderContextFrames(body,nextOptions));
      assert.throws(()=>requireProviderContextFrames(nextBody,options));
      assert.deepEqual(requireProviderContextFrames({input:[...body.input,...nextBody.input]},nextOptions).frame.context,nextRead.frame.context);
      context.diagnostic(JSON.stringify({schema_version:'are.ordinary-compact-source-wire/v1',
        mode:'observe',initial_frame_bytes:physicalBytes,continued_frame_bytes:nextRead.frame.bytes,
        initial_rpc_bytes:Buffer.byteLength(JSON.stringify(action.to_server[0])),continued_rpc_bytes:Buffer.byteLength(JSON.stringify(next.to_server[0])),
        obligations:35,decisions:11,sources:12,actual_native_or_model_entries:0,authority_effect:'none'}));
      await instance.processServerMessage({jsonrpc:'2.0',id:2,result:{turn:{id:'ordinary-source-next'}}});
      await instance.processServerMessage({jsonrpc:'2.0',method:'turn/completed',
        params:{threadId:thread,turn:{id:'ordinary-source-next',status:'completed'}}});
      const dispatches=ledger.snapshot().filter(row=>row.event_kind==='dispatch-materialized').length;
      const overflow=await instance.processClientMessage({jsonrpc:'2.0',id:3,method:'turn/start',params:{threadId:thread,
        input:[{type:'text',text:'do next'}],additionalContext:Object.fromEntries(['a','b','c'].map(key=>
          [`cyberalchemy.fixture-padding-${key}`,{kind:'application',value:'x'.repeat(2500)}]))}},
      {hosted_input_verified:true});
      assert.equal(overflow.to_server.length,0);
      const refusal=overflow.to_client.find(row=>row.error?.data?.reason_codes?.includes('ordinary-context.physical-wire-budget-exceeded'));
      assert.ok(refusal,JSON.stringify(overflow.to_client));
      assert.equal(refusal.error.data.residue[0].budget_bytes,32768);
      assert.ok(refusal.error.data.residue[0].forwarded_json_bytes>32768);
      assert.equal(refusal.error.data.residue[0].hook_projection_bytes,0);
      assert.equal(ledger.snapshot().filter(row=>row.event_kind==='dispatch-materialized').length,dispatches);
      const retained=ledger.snapshot().findLast(row=>row.event_kind==='plan-context-recorded').content;
      for(const field of ['feature_obligations','unresolved_decisions','source_refs'])assert.deepEqual(retained[field],selected[field]);
    } else {
      assert.ok(physicalBytes>32768,'The selected-payload budget must not be confused with physical framing.');
      assert.throws(()=>requireProviderContextFrames(body,options),/provider-frames.group-bound/);
    }
    context.diagnostic(JSON.stringify({schema_version:'are.observe-wire-budget-regression/v1',
      selected_inline_bytes:state.context_delivery_binding.inline_bytes,native_frame_bytes:physicalBytes,
      max_inline_bytes:32768,physical_acceptance:compact,authority_effect:'none'}));
    const missing=structuredClone(body);missing.input.splice(1,1);
    assert.throws(()=>requireProviderContextFrames(missing,options));
    assert.throws(()=>requireProviderContextFrames(body,{...options,thread_id:'foreign-thread'}));
  } finally {instance.close();if(scratch)rmSync(scratch,{recursive:true,force:true});}
});
test('ordinary compact constructor cannot bypass signed input, exact protocol/lane or prepared/ACK guards',()=>{
  const root=resolve(import.meta.dirname,'..'),loaded=loadRepositoryProfile(
    resolve(root,'profiles/repository-codex-0162-alpha17.candidate.json'),resolve(root,'../../../../..'));
  assert.equal(loaded.ok,true);
  const base={loaded_profile:{...loaded.value,context_projection:{...loaded.value.context_projection,
    lossless_delivery_projection:true,native_context_chunks:true}},decision_profile:loaded.decision_profile,
    allow_compact_ordinary_context:true,require_hosted_input_attestation:true};
  for(const change of [{allow_compact_ordinary_context:'true'},{require_hosted_input_attestation:false},
    {allow_prepared_continuations:true},{allow_acknowledged_prepared_prompts:true},
    {allow_lossless_symbol_dictionary:true},{allow_compact_delivery_evidence:true},
    {loaded_profile:{...base.loaded_profile,context_projection:{native_context_chunks:true}}},
    {loaded_profile:{...base.loaded_profile,context_projection:{lossless_delivery_projection:true}}},
    {loaded_profile:{...base.loaded_profile,protocol_binding:{observed_codex_version:'codex-cli 0.162.0-alpha.2'}}},
    {loaded_profile:{...base.loaded_profile,turn_bindings:{default:{consumer_ref:'codex:planner',lane:'plan-bound'}}}}])
    assert.throws(()=>createCodexAppServerWrapper({...base,...change}),/explicit.*mode-required/);
});
test('retained history does not substitute for the unique current owner envelope',()=>{
  const old=fixture('b'.repeat(64)).body,current=fixture().body;
  assert.deepEqual(readPreparedProviderFrames({input:[...old.input,...current.input]},digest).context,
    readPreparedProviderFrames(current,digest).context);
  assert.throws(()=>readPreparedProviderFrames(old,digest),/unique-current-group/);
  assert.throws(()=>readPreparedProviderFrames({input:[...current.input,...current.input]},digest),/unique-current-group/);
});
const mutations=[
  body=>{body.input=body.input.map(row=>({...row,role:'user'}));},
  body=>{body.input=body.input.map(row=>({...row,role:'assistant'}));},
  body=>{body.input.splice(1,1);},
  body=>{body.input.splice(1,0,structuredClone(body.input[1]));},
  body=>{body.input[1].content[0].text=body.input[1].content[0].text.replace('日本','日木');},
  body=>{body.input[1].content[0].text+='truncated-preview';},
  body=>{body.input.shift();},
  body=>{body.input.pop();},
  body=>{[body.input[0],body.input[1]]=[body.input[1],body.input[0]];},
  body=>{body.input[1].content[0].type='output_text';},
  body=>{body.input[1].content[0].text='<cyberalchemy.are.context-data.0000>'+'x'.repeat(3001)+'</cyberalchemy.are.context-data.0000>';},
  body=>{body.input.splice(-1,0,{role:'developer',content:[{type:'input_text',text:'<cyberalchemy.are.context-data.9999>orphan</cyberalchemy.are.context-data.9999>'}]});},
];
for(const [index,mutate] of mutations.entries())test(`refuses malformed,missing,substituted or spoofed native frames ${index}`,()=>{
  const {body}=fixture();mutate(body);assert.throws(()=>readPreparedProviderFrames(body,digest));
});
test('only bounded developer input text contributes hook evidence',()=>{
  const {body}=fixture();const text=JSON.stringify({schema_version:'are.prompt-prepared-hook-evidence/v1',fixture:true});
  body.input.push({role:'user',content:[{type:'input_text',text}]});
  assert.equal(readPreparedProviderFrames(body,digest).hooks.length,0);
  body.input.push({role:'developer',content:[{type:'input_text',text}]});
  assert.equal(readPreparedProviderFrames(body,digest).hooks.length,1);
  body.input.at(-1).content[0].text=JSON.stringify({schema_version:'are.prompt-prepared-hook-evidence/v1',padding:'x'.repeat(4096)});
  assert.throws(()=>readPreparedProviderFrames(body,digest),/hook-bound/);
});
test('body,input,owner and current-state receipt are mandatory,not caller proof aliases',()=>{
  for(const body of [{},{input:[]},{input:Array(4097).fill(null)},{input:[],padding:'x'.repeat(2*1024*1024)}])
    assert.throws(()=>readPreparedProviderFrames(body,digest));
  assert.throws(()=>readPreparedProviderFrames(fixture().body,null),/expected-owner/);
  assert.throws(()=>requirePreparedProviderFrames(fixture().body,{state:{},receipt:{}}),/state-receipt-binding/);
  assert.throws(()=>requireProviderContextFrames(fixture().body,{state:{},receipt:{}}),/state-receipt-binding/);
});
test('32KiB physical frame group and content part limits fail closed without trimming',()=>{
  const {source}=fixture();source.params.additionalContext['cyberalchemy.are.context-delivery'].value='x'.repeat(35000);
  const projected=projectNativeContextMessage(source,options);
  const body={input:Object.entries(projected.params.additionalContext).sort(([a],[b])=>a.localeCompare(b)).map(([tag,row])=>({
    role:'developer',content:[{type:'input_text',text:`<${tag}>${row.value}</${tag}>`}]}))};
  assert.throws(()=>readPreparedProviderFrames(body,digest),/group-bound/);
  const valid=fixture().body;valid.input[0].content=Array(129).fill({type:'input_text',text:'not-a-frame'});
  assert.throws(()=>readPreparedProviderFrames(valid,digest),/content-bound/);
});

// Open Questions: native semantic model use and adversarial end-to-end limits
// cannot be inferred from these source-only decoder and spoofing regressions.

const compactFrameOptions = {framing_schema: 'are.native-context-manifest/v3'};
function compactFrameSource() {
  const source = fixture().source;
  source.jsonrpc = '2.0'; source.id = 'real-marker'; source.method = 'turn/start';
  source.params.clientUserMessageId = 'keep-client-id';
  source.params.additionalContext.unknown_small = {kind: 'application', value: 'preserve unknown ~^| controls'};
  Object.defineProperty(source.params.additionalContext, '__proto__', {enumerable: true,
    value: {kind: 'application', value: 'JSON data, not a prototype'}});
  return source;
}
test('explicit compact native v3 preserves complete Unicode sources, controls and non-context RPC fields', () => {
  const source = compactFrameSource(), before = contextTextCanonicalJson(source);
  const framed = projectNativeContextMessage(source, compactFrameOptions);
  assert.ok(framed.params.additionalContext['are.f']);
  assert.ok(framed.params.additionalContext['are.p.0']);
  assert.equal(framed.params.additionalContext['are.p.0000'], undefined);
  const declaration = JSON.parse(framed.params.additionalContext['are.f'].value);
  assert.equal(declaration.schema_version, 'are.native-context-manifest/v3');
  assert.ok(declaration.sources.every(row => Array.isArray(row) && row.length === 3));
  assert.deepEqual(restoreNativeContextMessage(framed, compactFrameOptions), source);
  assert.equal(contextTextCanonicalJson(source), before);
  assert.equal(Object.isFrozen(source), false, 'Do not freeze the caller source.');
  for (const entry of Object.values(framed.params.additionalContext)) assert.ok(Buffer.byteLength(entry.value) <= 3000);
});
test('v3 framing cannot be guessed, downgraded, double projected or mixed with legacy frames', () => {
  const source = fixture().source, framed = projectNativeContextMessage(source, compactFrameOptions);
  for (const legacyOptions of [undefined, {framing_schema: 'are.native-context-chunk/v1'}, options]) {
    assert.throws(() => restoreNativeContextMessage(framed, legacyOptions));
    assert.throws(() => projectNativeContextMessage(framed, legacyOptions));
    const old = projectNativeContextMessage(source, legacyOptions);
    assert.throws(() => restoreNativeContextMessage(old, compactFrameOptions));
    assert.throws(() => projectNativeContextMessage(old, compactFrameOptions));
  }
  assert.throws(() => projectNativeContextMessage(framed, compactFrameOptions));
  assert.throws(() => restoreNativeContextMessage(framed, {framing_schema: 'future'}));
});
for (const [label, mutate] of [
  ['gap', context => {delete context['are.p.0'];}],
  ['orphan', context => {context['are.p.999'] = {kind: 'application', value: 'orphan'};}],
  ['padded key', context => {context['are.p.0000'] = context['are.p.0']; delete context['are.p.0'];}],
  ['source substitution', context => {context['are.p.0'].value += 'x';}],
  ['chunk overflow', context => {context['are.p.0'].value = 'x'.repeat(3001);}],
  ['entry extra field', context => {context['are.p.0'].extra = true;}],
  ['wrong kind', context => {context['are.p.0'].kind = 'user';}],
  ['missing manifest', context => {delete context['are.f'];}],
  ['legacy orphan', context => {context['cyberalchemy.are.context-data.0000'] = {kind: 'application', value: 'mixed'};}],
  ['duplicate source', (context, manifest) => {manifest.sources.push(manifest.sources[0]);}],
  ['wrong schema', (context, manifest) => {manifest.schema_version = 'are.native-context-manifest/v2';}],
  ['missing source chunk', (context, manifest) => {manifest.sources[0][2]--;}],
  ['extra source chunk', (context, manifest) => {manifest.sources[0][2]++;}],
  ['bad count', (context, manifest) => {manifest.sources[0][2] = 1.5;}],
  ['unknown source', (context, manifest) => {manifest.sources[0][0] = 'not-an-owned-source';}],
  ['bad digest', (context, manifest) => {manifest.sources[0][1] = '0'.repeat(64);}],
  ['extra tuple field', (context, manifest) => {manifest.sources[0].push('extra');}],
  ['manifest extra field', (context, manifest) => {manifest.extra = true;}],
  ['literal/chunk collision', (context, manifest) => {context[manifest.sources[0][0]] = {kind: 'application', value: 'collision'};}],
]) test('compact native v3 refuses ' + label, () => {
  const framed = structuredClone(projectNativeContextMessage(fixture().source, compactFrameOptions));
  const context = framed.params.additionalContext, manifest = JSON.parse(context['are.f'].value);
  mutate(context, manifest);
  if (context['are.f']) context['are.f'].value = contextTextCanonicalJson(manifest);
  assert.throws(() => restoreNativeContextMessage(framed, compactFrameOptions));
});
test('v3 manifest is closed canonical JSON, not an ambiguous duplicate-key declaration', () => {
  const framed = structuredClone(projectNativeContextMessage(fixture().source, compactFrameOptions));
  framed.params.additionalContext['are.f'].value = framed.params.additionalContext['are.f'].value.replace('{', '{"schema_version":"ignored",');
  assert.throws(() => restoreNativeContextMessage(framed, compactFrameOptions));
});
test('v3 preserves 3000-byte boundaries and existing source/chunk/reconstruction limits', () => {
  const source = {params: {additionalContext: {'cyberalchemy.are.context-delivery': {kind: 'application', value: 'x'.repeat(262144)}}}};
  const framed = projectNativeContextMessage(source, compactFrameOptions);
  assert.deepEqual(restoreNativeContextMessage(framed, compactFrameOptions), source);
  source.params.additionalContext['cyberalchemy.are.context-delivery'].value += 'x';
  assert.throws(() => projectNativeContextMessage(source, compactFrameOptions));
  for (const size of [3000, 3001]) {
    const boundary = {params: {additionalContext: {'cyberalchemy.are.context-delivery': {kind: 'application', value: 'x'.repeat(size)}}}};
    const result = projectNativeContextMessage(boundary, compactFrameOptions);
    assert.deepEqual(restoreNativeContextMessage(result, compactFrameOptions), boundary);
    assert.equal(Object.hasOwn(result.params.additionalContext, 'are.p.0'), size === 3001);
  }
  const tooMany = {params: {additionalContext: Object.fromEntries(['context-delivery', 'context-basis', 'objective']
    .map(key => ['cyberalchemy.are.' + key, {kind: 'application', value: 'x'.repeat(170000)}]))}};
  assert.throws(() => projectNativeContextMessage(tooMany, compactFrameOptions));
  const unknown = {params: {additionalContext: {unknown: {kind: 'application', value: 'x'.repeat(3001)}}}};
  assert.throws(() => projectNativeContextMessage(unknown, compactFrameOptions));
});
test('v3 rejects getters before reads/hash, sparse/foreign/cyclic JSON and unexpected entry metadata', () => {
  let reads = 0;
  const getter = {params: {additionalContext: {get source() {reads++; return {kind: 'application', value: 'never'};}}}};
  assert.throws(() => projectNativeContextMessage(getter, compactFrameOptions));
  assert.throws(() => restoreNativeContextMessage(getter, compactFrameOptions));
  assert.equal(reads, 0);
  const cycle = fixture().source; cycle.self = cycle;
  for (const message of [cycle, {params: {additionalContext: new Array(2)}},
    {params: {additionalContext: {extra: {kind: 'application', value: 'x', control: 'must not disappear'}}}},
    {params: {additionalContext: {}, non_json: new Date()}}]) assert.throws(() => projectNativeContextMessage(message, compactFrameOptions));
});

test('v3 provider grouping supports complete first/last manifest orientations without repairing current wire from history',()=>{
  const make=owner=>{
    const source=fixture(owner).source;
    source.params.additionalContext[header].value=JSON.stringify({schema_version:'are.codex-context-fragment/v7',context_envelope_digest:owner});
    const framed=projectNativeContextMessage(source,compactFrameOptions);
    const entry=([key,row])=>({role:'developer',content:[{type:'input_text',text:`<${key}>${row.value}</${key}>`}]});
    return {framed,ordered:Object.entries(framed.params.additionalContext).map(entry),
      sorted:Object.entries(framed.params.additionalContext).sort(([a],[b])=>a.localeCompare(b)).map(entry)};
  };
  const old=make('b'.repeat(64)),current=make(digest);
  for(const order of ['ordered','sorted']) {
    const read=rows=>readProviderContextFrames({input:rows},digest,compactFrameOptions);
    assert.deepEqual(read(current[order]).context,current.framed.params.additionalContext);
    assert.deepEqual(read([...old[order],...current[order]]).context,current.framed.params.additionalContext);
    assert.throws(()=>read([...current[order],...current[order]]));
    for(const mutate of [rows=>rows.shift(),rows=>rows.pop(),rows=>rows.splice(1,1),
      rows=>{rows[1].content[0].text+='incomplete';},rows=>{rows[1].role='user';}]) {
      const changed=structuredClone(current[order]);mutate(changed);
      assert.throws(()=>read(changed));assert.throws(()=>read([...old[order],...changed]));
    }
  }
  assert.throws(()=>readProviderContextFrames({input:[...old.ordered,...current.sorted]},digest,compactFrameOptions));
});

test('direct owner-text constructor refuses unsigned, mixed, foreign-lane or old-protocol selection',()=>{
  const root=resolve(import.meta.dirname,'..'),loaded=loadRepositoryProfile(
    resolve(root,'profiles/repository-codex-0162-alpha17.candidate.json'),resolve(root,'../../../../..'));
  assert.equal(loaded.ok,true);
  const profile={...loaded.value,context_projection:{...loaded.value.context_projection,lossless_delivery_projection:true,native_context_chunks:true}};
  const base={loaded_profile:profile,decision_profile:loaded.decision_profile,require_hosted_input_attestation:true,
    allow_prepared_continuations:true,allow_acknowledged_prepared_prompts:true,allow_lossless_symbol_dictionary:true,
    allow_compact_delivery_evidence:true,allow_owner_text_context:true};
  for(const change of [{allow_owner_text_context:'true'},{require_hosted_input_attestation:false},
    {allow_prepared_continuations:false},{allow_acknowledged_prepared_prompts:false},
    {allow_lossless_symbol_dictionary:false},{allow_compact_delivery_evidence:false},{allow_compact_ordinary_context:true},
    {loaded_profile:{...profile,protocol_binding:{observed_codex_version:'codex-cli 0.162.0-alpha.2'}}},
    {loaded_profile:{...profile,turn_bindings:{default:{consumer_ref:'codex:planner',lane:'plan-bound'}}}}])
    assert.throws(()=>createCodexAppServerWrapper({...base,...change}),/explicit.*mode-required/);
});
