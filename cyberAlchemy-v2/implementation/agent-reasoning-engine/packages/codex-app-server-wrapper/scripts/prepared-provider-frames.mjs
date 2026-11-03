// Acceptance reader for the selected native text transport, not an admission
// owner or a model-semantic-success claim. Never restore missing wire from state.
import assert from 'node:assert/strict';
import {digestValue} from '../src/canonical.mjs';
import {restoreNativeContextMessage,NATIVE_CONTEXT_MANIFEST_KEY,NATIVE_CONTEXT_CHUNK_SCHEMA,
  COMPACT_NATIVE_CONTEXT_SCHEMA,COMPACT_NATIVE_MANIFEST_KEY}
  from '../src/plan-requirement-projection.mjs';
import {restorePackedContextMessage} from '../src/packed-context-message.mjs';
import {verifyCodexModelEntryReceipt} from '../src/model-entry-receipt.mjs';
import {verifyPreparedPromptPublicEvidence} from '../src/prepared-prompt-evidence.mjs';

const HEADER='cyberalchemy.are.context-basis';
export function readPreparedProviderFrames(body, envelopeDigest) {
  assert.ok(/^[a-f0-9]{64}$/.test(envelopeDigest??''),'provider-frames.expected-owner-required');
  assert.ok(Array.isArray(body?.input) && body.input.length<=4096
    && Buffer.byteLength(JSON.stringify(body))<=2*1024*1024,'provider-frames.body-bound');
  const groups=[],hooks=[];let group=null;
  for(const item of body.input) {
    // User/tool/assistant text cannot supply developer context or hook proof.
    if(item?.role!=='developer' || item.type!==undefined && item.type!=='message')continue;
    assert.ok(Array.isArray(item.content) && item.content.length<=128,'provider-frames.content-bound');
    for(const part of item.content) {
      if(part?.type!=='input_text' || typeof part.text!=='string')continue;
      const text=part.text;
      if(text.startsWith('{"schema_version":"are.prompt-prepared-hook-evidence/v1"')
        || text.startsWith('{"schema_version":"are.continuation-prepared-hook-evidence/v1"')) {
        assert.ok(Buffer.byteLength(text)<=4096,'provider-frames.hook-bound');
        hooks.push({value:JSON.parse(text),bytes:Buffer.byteLength(text)});continue;
      }
      const tag=text.match(/^<(cyberalchemy\.[a-z0-9.-]+)>/u)?.[1];
      if(!tag)continue;
      assert.ok(text.endsWith(`</${tag}>`),'provider-frames.incomplete-native-tag');
      const value=text.slice(tag.length+2,-tag.length-3);
      assert.ok(Buffer.byteLength(value)<=3000,'provider-frames.native-value-bound');
      if(tag===HEADER) {
        assert.equal(group,null,'provider-frames.unclosed-group');
        group={context:{},bytes:0};
      }
      assert.ok(group,'provider-frames.header-required');
      assert.ok(!Object.hasOwn(group.context,tag),'provider-frames.duplicate-tag');
      group.context[tag]={kind:'application',value};group.bytes+=Buffer.byteLength(text);
      assert.ok(Object.keys(group.context).length<=145 && group.bytes<=32768,'provider-frames.group-bound');
      if(tag===NATIVE_CONTEXT_MANIFEST_KEY){groups.push(group);group=null;}
    }
  }
  assert.equal(group,null,'provider-frames.manifest-required');
  const matched=groups.filter(row=>JSON.parse(row.context[HEADER].value).context_envelope_digest===envelopeDigest);
  assert.equal(matched.length,1,'provider-frames.unique-current-group-required');
  restoreNativeContextMessage({params:{additionalContext:matched[0].context}},
    {framing_schema:'are.native-context-manifest/v2'});
  return {...matched[0],hooks};
}

// Ordinary Observe can select packed delivery with v1 text chunks; compact
// prepared hooks select v2 manifests. Select by verified owner binding, never
// retry another decoder after a malformed or missing current frame.
export function readProviderContextFrames(body,envelopeDigest,{framing_schema}={}) {
  if(framing_schema===COMPACT_NATIVE_CONTEXT_SCHEMA)return readCompactProviderFrames(body,envelopeDigest);
  if(framing_schema==='are.native-context-manifest/v2')return readPreparedProviderFrames(body,envelopeDigest);
  assert.equal(framing_schema,NATIVE_CONTEXT_CHUNK_SCHEMA,'provider-frames.framing-required');
  assert.ok(/^[a-f0-9]{64}$/.test(envelopeDigest??''),'provider-frames.expected-owner-required');
  assert.ok(Array.isArray(body?.input)&&body.input.length<=4096
    &&Buffer.byteLength(JSON.stringify(body))<=2*1024*1024,'provider-frames.body-bound');
  const groups=[];let group={context:{},bytes:0};
  const finish=()=>{
    if(!Object.keys(group.context).length)return;
    const restored=restoreNativeContextMessage({params:{additionalContext:group.context}}, {framing_schema});
    assert.ok(restored.params.additionalContext[HEADER],'provider-frames.header-required');
    const header=JSON.parse(restored.params.additionalContext[HEADER].value);
    assert.ok(/^[a-f0-9]{64}$/.test(header.context_envelope_digest??''),'provider-frames.header-owner-required');
    groups.push({...group,envelope_digest:header.context_envelope_digest});
    assert.ok(groups.length<=64,'provider-frames.group-count-bound');group={context:{},bytes:0};
  };
  for(const item of body.input) {
    if(item?.role!=='developer'||item.type!==undefined&&item.type!=='message')continue;
    assert.ok(Array.isArray(item.content)&&item.content.length<=128,'provider-frames.content-bound');
    for(const part of item.content) {
      if(part?.type!=='input_text'||typeof part.text!=='string')continue;
      const text=part.text,tag=text.match(/^<(cyberalchemy\.[a-z0-9.-]+)>/u)?.[1];
      if(!tag)continue;
      assert.ok(text.endsWith(`</${tag}>`),'provider-frames.incomplete-native-tag');
      const value=text.slice(tag.length+2,-tag.length-3);
      assert.ok(Buffer.byteLength(value)<=3000,'provider-frames.native-value-bound');
      // A repeated native key begins a new historical group. Validate every
      // group, including unmatched history, so partial duplicates cannot borrow
      // an older owner's missing prefix or silently repair a damaged packet.
      if(Object.hasOwn(group.context,tag))finish();
      group.context[tag]={kind:'application',value};group.bytes+=Buffer.byteLength(text);
      assert.ok(Object.keys(group.context).length<=145&&group.bytes<=32768,'provider-frames.group-bound');
    }
  }
  finish();
  const matched=groups.filter(row=>row.envelope_digest===envelopeDigest);
  assert.equal(matched.length,1,'provider-frames.unique-current-group-required');
  return {...matched[0],hooks:[]};
}

// V3 has an explicit manifest boundary. The pinned source transport may emit
// insertion order (header first, manifest last) or sorted keys (manifest first).
// Select one complete orientation from the FIRST tag; never retry a decoder or
// mix orientations/history to repair a missing current frame.
function readCompactProviderFrames(body,envelopeDigest) {
  assert.ok(typeof envelopeDigest==='string'&&/^[a-f0-9]{64}$/.test(envelopeDigest),'provider-frames.expected-owner-required');
  assert.ok(Array.isArray(body?.input)&&body.input.length<=4096
    &&Buffer.byteLength(JSON.stringify(body))<=2*1024*1024,'provider-frames.body-bound');
  const groups=[],hooks=[];let group=null,orientation=null;
  const finish=()=>{
    assert.ok(group,'provider-frames.header-required');
    const restored=restoreNativeContextMessage({params:{additionalContext:group.context}},
      {framing_schema:COMPACT_NATIVE_CONTEXT_SCHEMA});
    const header=JSON.parse(restored.params.additionalContext[HEADER]?.value??'null');
    assert.ok(header?.schema_version==='are.codex-context-fragment/v7'
      &&/^[a-f0-9]{64}$/.test(header.context_envelope_digest??''),'provider-frames.header-owner-required');
    groups.push({...group,envelope_digest:header.context_envelope_digest});
    assert.ok(groups.length<=64,'provider-frames.group-count-bound');group=null;
  };
  for(const item of body.input) {
    if(item?.role!=='developer'||item.type!==undefined&&item.type!=='message')continue;
    assert.ok(Array.isArray(item.content)&&item.content.length<=128,'provider-frames.content-bound');
    for(const part of item.content) {
      if(part?.type!=='input_text'||typeof part.text!=='string')continue;
      const text=part.text;
      if(text.startsWith('{"schema_version":"are.prompt-prepared-hook-evidence/v1"')
        ||text.startsWith('{"schema_version":"are.continuation-prepared-hook-evidence/v1"')) {
        assert.ok(Buffer.byteLength(text)<=4096,'provider-frames.hook-bound');
        hooks.push({value:JSON.parse(text),bytes:Buffer.byteLength(text)});continue;
      }
      const tag=text.match(/^<((?:cyberalchemy|are)\.[a-z0-9.-]+)>/u)?.[1];
      if(!tag)continue;
      assert.ok(text.endsWith(`</${tag}>`),'provider-frames.incomplete-native-tag');
      const value=text.slice(tag.length+2,-tag.length-3);
      assert.ok(Buffer.byteLength(value)<=3000,'provider-frames.native-value-bound');
      if(orientation===null) {
        assert.ok(tag===HEADER||tag===COMPACT_NATIVE_MANIFEST_KEY,'provider-frames.explicit-boundary-required');
        orientation=tag===COMPACT_NATIVE_MANIFEST_KEY?'manifest-first':'manifest-last';
      }
      if(orientation==='manifest-first'&&tag===COMPACT_NATIVE_MANIFEST_KEY) {
        if(group)finish();group={context:{},bytes:0};
      } else if(orientation==='manifest-last'&&tag===HEADER) {
        assert.equal(group,null,'provider-frames.unclosed-group');group={context:{},bytes:0};
      }
      assert.ok(group&&!Object.hasOwn(group.context,tag),'provider-frames.duplicate-or-orphan-tag');
      Object.defineProperty(group.context,tag,{value:{kind:'application',value},enumerable:true,configurable:true});
      group.bytes+=Buffer.byteLength(text);
      assert.ok(Object.keys(group.context).length<=145&&group.bytes<=32768,'provider-frames.group-bound');
      if(orientation==='manifest-last'&&tag===COMPACT_NATIVE_MANIFEST_KEY)finish();
    }
  }
  if(orientation==='manifest-first'&&group)finish();
  assert.equal(group,null,'provider-frames.manifest-required');
  const matched=groups.filter(row=>row.envelope_digest===envelopeDigest);
  assert.equal(matched.length,1,'provider-frames.unique-current-group-required');
  return {...matched[0],hooks};
}

// Common owner-bound read for prepared hooks and the Observe client.
// State is a verification basis, never a replacement for missing wire content.
export function requireProviderContextFrames(body,{state,receipt,thread_id,selected_plan}={}) {
  assert.ok(verifyCodexModelEntryReceipt(receipt) && state?.schema_version==='are.codex-semantic-turn-state/v1'
    && state.thread_id===thread_id && receipt.thread_ref===`backend-thread:${digestValue(thread_id)}`
    && receipt.semantic_state_digest===digestValue(state)
    && receipt.request_binding_digest===state.request_binding_digest
    && receipt.context_envelope_digest===state.context_envelope?.digest
    && receipt.plan_context_digest===state.plan_context_digest,'provider-frames.state-receipt-binding');
  const schemas={'are.context-delivery-binding/v1':NATIVE_CONTEXT_CHUNK_SCHEMA,
    'are.context-delivery-binding/v2':'are.native-context-manifest/v2',
    'are.context-delivery-binding/v3':'are.native-context-manifest/v2',
    'are.context-delivery-binding/v4':COMPACT_NATIVE_CONTEXT_SCHEMA};
  const framing_schema=schemas[state.context_delivery_binding?.schema_version];
  assert.ok(framing_schema,'provider-frames.unknown-delivery-binding');
  assert.ok(framing_schema===COMPACT_NATIVE_CONTEXT_SCHEMA
    ?state.context_delivery_representation==='owner-text/v1':state.context_delivery_representation===undefined,
  'provider-frames.context-representation-mismatch');
  const frame=readProviderContextFrames(body,state.context_envelope.digest,{framing_schema});
  const native=restoreNativeContextMessage({method:'turn/start',params:{threadId:thread_id,additionalContext:frame.context}},
    {framing_schema});
  const decoded=restorePackedContextMessage(native,state.context_delivery_binding,state.context_envelope,
    state.plan_context_digest,state.context_delivery_evidence);
  assert.deepEqual(decoded.payload.selected_context_items,state.context_envelope.value.included_items,'provider-frames.selected-items-mismatch');
  for(const field of ['feature_obligations','unresolved_decisions','source_refs'])
    assert.deepEqual(decoded.plan[field],selected_plan[field],'provider-frames.complete-plan-mismatch');
  return {frame,decoded};
}

export function requirePreparedProviderFrames(body,{state,receipt,thread_id,native_turn_id,selected_plan}={}) {
  const {frame}=requireProviderContextFrames(body,{state,receipt,thread_id,selected_plan});
  const hooks=frame.hooks.filter(row=>row.value.prepared_evidence?.model_entry_receipt?.receipt_digest===receipt.receipt_digest);
  assert.equal(hooks.length,1,'provider-frames.unique-current-hook-required');
  assert.ok(verifyPreparedPromptPublicEvidence(hooks[0].value.prepared_evidence,{thread_id,
    prompt_sha256:state.transport_prompt_sha256,native_turn_id}),'provider-frames.native-hook-binding');
  const physical=frame.bytes+hooks[0].bytes;
  assert.ok(state.context_delivery_binding.max_inline_bytes===32768 && physical<=32768,'provider-frames.physical-budget-exceeded');
  return Object.freeze({schema_version:'are.prepared-provider-frame-observation/v1',
    current_frames_delivered_and_owner_decoded:true,complete_selected_items_verified:true,complete_plan_verified:true,
    model_entry_receipt_digest:receipt.receipt_digest,context_envelope_digest:state.context_envelope.digest,
    delivered_context_digest:digestValue(frame.context),selected_inline_bytes:state.context_delivery_binding.inline_bytes,
    native_application_frame_bytes:frame.bytes,native_hook_bytes:hooks[0].bytes,physical_selected_and_hook_bytes:physical,
    max_inline_bytes:32768,native_frame_count:Object.keys(frame.context).length,
    external_model_calls:0,model_semantic_interpretation_verified:false,all_budget_boundaries_qualified:false,
    authority_effect:'none'});
}

// Open Questions: adversarial native boundary budgets, semantic model use,
// omission/crash/load and platform qualification remain separate acceptance.
