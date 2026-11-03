import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createHash} from 'node:crypto';
import {compileRepositoryRuntimeBundle, createCodexAppServerWrapper,
  loadVerifiedRepositoryRuntimeBundle, REQUEST_CONTEXT_KEY, createPersistentGateway,
  createFileGatewaySessionStore, createCodexGatewayBackendAdapter, connectGatewayRpcTransport,
  createAppServerRpcClient, createWindowsClientHost, createApprovalBroker,
  createWindowsClientRecoveryState} from '../index.mjs';
import {GATEWAY_CONNECTION_EPOCH_GET} from '../src/gateway.mjs';
import {restrictedHostConfigDigest} from '../src/restricted-host-profile.mjs';
import {CONTROLLED_HOST_INITIALIZE_PARAMS} from '../src/host-backend-identity.mjs';
import {createHostedPreparedPromptOwner} from '../../../src/hosted-prepared-prompt-owner.mjs';
import {createHostedContinuationOwner} from '../../../src/hosted-continuation-owner.mjs';
import {createHookEventSession} from '../../../src/hook-event-session.mjs';
import {preparedPromptProjection,continuationPromptProjection} from '../../../src/hook-projection.mjs';
import {createManagedPlanContextProvider} from '../src/managed-plan-context.mjs';
import {createManagedLearningSelection} from '../src/managed-learning-selection.mjs';
import {canonicalJson, digestValue} from '../src/canonical.mjs';
import {createGatewayEvolutionSignalIntake} from '../../evolution-runtime/src/gateway-signal-intake.mjs';
import {verifyReasoningStateLog, createReasoningStateLedger, createAppendOnlyFileReasoningStateSink,
  selectRecoverableCheckpoint, verifyReasoningPlanContext} from '../../reasoning-state-runtime/index.mjs';
import {materializeRequirementSnapshot} from '../../request-intent-runtime/index.mjs';
import {getRequirementContinuitySnapshots} from '../src/objective-requirements.mjs';
import {restoreNativeContextMessage, projectNativeContextMessage} from '../src/plan-requirement-projection.mjs';
import {PACKED_CONTEXT_KEY, restorePackedContextMessage, projectPackedContextMessage} from '../src/packed-context-message.mjs';
import {verifyCodexModelEntryReceipt} from '../src/model-entry-receipt.mjs';
import {preparedHookBytesForReceiptBytes} from '../src/prepared-continuation-contract.mjs';
import {requireProviderContextFrames,requirePreparedProviderFrames} from '../scripts/prepared-provider-frames.mjs';
import {createCodexHostMethodPolicy} from '../src/host-method-policy.mjs';
import {resolveSemanticTurnRequestContext} from '../src/semantic-completion.mjs';
import {packLosslessContext, restoreLosslessContext, verifyContextEnvelopeIntegrity,
  restoreContextDeliveryProjection} from '../../context-basis-runtime/index.mjs';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const repositoryRoot = resolve(packageRoot, '../../../../..');
const selectionPath = resolve(packageRoot, '../dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json');

// Test-only representation spike. This is NOT an admitted delivery version or
// a fallback for any production reader. Only these integrity/join fields may
// come from an independently retained exact owner. Every other field is wire.
const identityFields = ['context_item_id', 'item_digest', 'source_digest'];
function restoreIdentitySpike(packet, binding, owner, expectedOwnerDigest) {
  assert.deepEqual(Object.keys(binding).sort(), ['authority_effect','expanded_digest','included_items_digest','inline_bytes',
    'owner_digest','packed_digest','plan_context_digest','projection_digest','schema_version','semantic_fragments_digest']);
  assert.equal(binding.schema_version, 'fixture.owner-identity-binding/v1');
  assert.equal(binding.authority_effect, 'none');
  assert.ok(Number.isSafeInteger(binding.inline_bytes) && binding.inline_bytes > 0 && binding.inline_bytes <= 32768);
  assert.equal(verifyContextEnvelopeIntegrity(owner, expectedOwnerDigest), true);
  assert.equal(binding.owner_digest, expectedOwnerDigest);
  const decoded = restoreLosslessContext(packet.packed, {packing_schema: 'are.lossless-context-packing/v3',
    expected_projection_digest: binding.packed_digest, expected_expanded_digest: binding.expanded_digest});
  assert.equal(decoded.ok, true, JSON.stringify(decoded.reason_codes));
  assert.deepEqual(Object.keys(packet).sort(), ['authority_effect', 'context_envelope_digest', 'context_epoch_id', 'packed', 'schema_version']);
  assert.equal(packet.schema_version, 'fixture.owner-identity-delivery/v1');
  assert.equal(packet.authority_effect, 'none');
  assert.equal(digestValue(packet), binding.projection_digest);
  assert.equal(Buffer.byteLength(canonicalJson(packet)), binding.inline_bytes);
  assert.equal(packet.context_envelope_digest, expectedOwnerDigest);
  assert.equal(packet.context_epoch_id, owner.value.context_epoch_id);
  const payload = decoded.value;
  assert.deepEqual(Object.keys(payload).sort(), ['parent_plan', 'selected_context_item_views', 'semantic_fragments']);
  assert.equal(verifyReasoningPlanContext(payload.parent_plan).ok, true);
  assert.equal(payload.parent_plan.plan_context_digest, binding.plan_context_digest);
  assert.equal(digestValue(payload.semantic_fragments), binding.semantic_fragments_digest);
  assert.equal(payload.selected_context_item_views.length, owner.value.included_items.length);
  const selected_context_items = payload.selected_context_item_views.map((view, index) => {
    const item = owner.value.included_items[index];
    assert.deepEqual(Object.keys(view).sort(), Object.keys(item).filter(key => !identityFields.includes(key)).sort());
    return {...view, ...Object.fromEntries(identityFields.map(key => [key, item[key]]))};
  });
  assert.equal(digestValue(selected_context_items), binding.included_items_digest);
  assert.deepEqual(selected_context_items, owner.value.included_items);
  return {selected_context_items, parent_plan: payload.parent_plan, semantic_fragments: payload.semantic_fragments};
}
function measureIdentitySpike(compact, owner) {
  const before = JSON.stringify(owner), decoded = restoreContextDeliveryProjection(
    JSON.parse(compact.message.params.additionalContext[PACKED_CONTEXT_KEY].value), compact.binding);
  assert.equal(decoded.ok, true);
  const views = decoded.value.selected_context_items.map(item => Object.fromEntries(
    Object.entries(item).filter(([key]) => !identityFields.includes(key))));
  const packed = packLosslessContext({selected_context_item_views: views,
    parent_plan: decoded.value.parent_plan, semantic_fragments: decoded.value.semantic_fragments},
  {packing_schema: 'are.lossless-context-packing/v3'});
  assert.equal(packed.ok, true, JSON.stringify(packed.reason_codes));
  const packet = {schema_version: 'fixture.owner-identity-delivery/v1', context_envelope_digest: owner.digest,
    context_epoch_id: owner.value.context_epoch_id, packed: packed.value, authority_effect: 'none'};
  const binding = {schema_version: 'fixture.owner-identity-binding/v1', owner_digest: owner.digest,
    projection_digest: digestValue(packet), packed_digest: packed.digest, expanded_digest: packed.expanded_digest,
    included_items_digest: digestValue(owner.value.included_items), inline_bytes: Buffer.byteLength(canonicalJson(packet)),
    plan_context_digest: decoded.value.parent_plan.plan_context_digest,
    semantic_fragments_digest: digestValue(decoded.value.semantic_fragments), authority_effect: 'none'};
  const restored = restoreIdentitySpike(packet, binding, owner, owner.digest);
  assert.deepEqual(restored.parent_plan, decoded.value.parent_plan);
  assert.deepEqual(restored.semantic_fragments, decoded.value.semantic_fragments);
  const message = structuredClone(compact.message);
  message.params.additionalContext[PACKED_CONTEXT_KEY].value = canonicalJson(packet);
  const header = JSON.parse(message.params.additionalContext['cyberalchemy.are.context-basis'].value);
  message.params.additionalContext['cyberalchemy.are.context-basis'].value = canonicalJson({...header,
    schema_version: 'fixture.owner-identity-header/v1', delivery_binding_digest: digestValue(binding),
    delivery_inline_bytes: binding.inline_bytes});
  const native = projectNativeContextMessage(message, {framing_schema: 'are.native-context-manifest/v2'});
  assert.equal(restoreContextDeliveryProjection(packet, binding).ok, false, 'The existing public reader must refuse this prototype.');
  assert.equal(JSON.stringify(owner), before, 'The independently held owner must not be modified.');
  return {packet, binding, restored, message, native, rpc_bytes: Buffer.byteLength(JSON.stringify(native)),
    inline_bytes: binding.inline_bytes, owner_item_count: views.length, identity_fields: identityFields};
}
function resealIdentitySpike(spike, mutate) {
  const decoded = restoreLosslessContext(spike.packet.packed, {packing_schema:'are.lossless-context-packing/v3',
    expected_projection_digest:spike.binding.packed_digest,expected_expanded_digest:spike.binding.expanded_digest});
  assert.equal(decoded.ok,true);
  const value = structuredClone(decoded.value); mutate(value);
  const packed = packLosslessContext(value,{packing_schema:'are.lossless-context-packing/v3'});
  assert.equal(packed.ok,true,JSON.stringify(packed.reason_codes));
  const packet = {...spike.packet,packed:packed.value};
  return {packet,binding:{...spike.binding,projection_digest:digestValue(packet),packed_digest:packed.digest,
    expanded_digest:packed.expanded_digest,inline_bytes:Buffer.byteLength(canonicalJson(packet))}};
}
function compactOwnerReprojection(restoredMessage, state, parent) {
  const message = structuredClone(restoredMessage);
  const {included_items: _included, ...header} = JSON.parse(message.params.additionalContext['cyberalchemy.are.context-basis'].value);
  message.params.additionalContext['cyberalchemy.are.context-basis'].value = canonicalJson({...header, schema_version:'are.codex-context-fragment/v3'});
  const projected = projectPackedContextMessage(message, state.context_envelope, parent, 32768,
    {complete_wire_metadata:true,symbol_dictionary:true,compact_evidence:true});
  assert.equal(projected.ok,true,JSON.stringify(projected.reason_codes));
  return projected;
}

// Drive the actual ordinary Host HTTP builder, signed RPC client, stable-request
// gateway and receipt guards. Only backend I/O and Host identity are fixtures.
// The actual constructor-branded wrapper is passed directly, never a facade.
// A new mock backend/gateway after source reconstruction is not native rejoin
// qualification; it only captures the next actual managed request shape.
async function managedSourceHarness({root, workspace, thread, currentWrapper, prepared = false, simulateHooks = false}) {
  mkdirSync(root,{mode:0o700});
  const consumer = 'codex:human-chat', key = 'a'.repeat(64), captured = [], forwarded = [], server = [], hookResults = [], hookProjections = [];
  const child = new EventEmitter();
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.killed = false; child.exitCode = null; child.signalCode = null;
  child.kill = () => {child.killed = true; child.exitCode = 0; child.signalCode = 'SIGTERM'; child.emit('exit', 0, 'SIGTERM');};
  let tail = Promise.resolve(), buffer = '', backendFailure, latestTurn = null;
  const respond = (message, result) => child.stdout.write(JSON.stringify({jsonrpc:'2.0', id:message.id, result})+'\n');
  child.stdin.on('data', bytes => {
    buffer += String(bytes);
    for (let end; (end = buffer.indexOf('\n')) >= 0;) {
      const line = buffer.slice(0,end); buffer = buffer.slice(end+1); if (!line) continue;
      tail = tail.then(async () => {
        const message = JSON.parse(line); forwarded.push(message);
        if (!Object.hasOwn(message,'id')) return;
        switch (message.method) {
          case 'initialize': return respond(message,{userAgent:'codex-cli 0.162.0-alpha.17.2',platformFamily:'unix',platformOs:'linux'});
          case 'thread/start': return respond(message,{thread:{id:thread,cwd:workspace,status:{type:'idle'},turns:[]}});
          case 'thread/read': return respond(message,{thread:{id:thread,cwd:workspace,status:{type:'idle'},turns:[]}});
          case 'thread/turns/list': return respond(message,{data:latestTurn ? [latestTurn] : [],nextCursor:null});
          case 'mcpServerStatus/list': return respond(message,{data:[],nextCursor:null});
          case 'model/list': return respond(message,{data:[],nextCursor:null});
          case 'turn/start': {
            latestTurn = {id:`composition399-turn-${forwarded.filter(row=>row.method==='turn/start').length}`,status:'inProgress',items:[]};
            if (simulateHooks) {
              // Exercise the real ACK-first rendezvous and eventual public
              // hook projection, not a fabricated receipt or pending-only stub.
              respond(message,{turn:latestTurn});
              const event={hook_event_name:'UserPromptSubmit',session_id:thread,turn_id:latestTurn.id,cwd:workspace,
                prompt:message.params.input[0].text};
              try {
                for(let attempt=0;recovery.pending_native_acknowledgement()===null;attempt++) {
                  assert.ok(attempt<200,'The real Host must persist its native ACK before the source callback.');
                  await new Promise(resolve=>setTimeout(resolve,5));
                }
                const isContinuation=recovery.continuation_entries().some(row=>row.thread_id===thread);
                let admission;
                if (isContinuation) {
                  const preparation=await continuationOwner.prepare_prompt_admission(event);
                  assert.equal(preparation.ok,true,JSON.stringify(preparation));
                  admission=continuationOwner.prepared_prompt_observation(event,hooks.observe(event));
                } else admission=await initialOwner.admit(event);
                assert.equal(admission.ok,true,JSON.stringify(admission));hookResults.push(admission);
                const projection=(isContinuation?continuationPromptProjection:preparedPromptProjection)(admission,event);
                assert.equal(projection.ok,true,JSON.stringify(projection));hookProjections.push(projection);
              } catch(error) {
                child.stdout.write(JSON.stringify({jsonrpc:'2.0',id:message.id,error:{code:-32000,message:'Offline fixture hook failed'}})+'\n');
                throw error;
              }
              return;
            }
            return respond(message,{turn:latestTurn});
          }
          default: throw Error(`Unexpected mock backend request: ${message.method}`);
        }
      }).catch(error => {backendFailure = error;});
    }
  });
  const hostContext = Symbol('source fixture Host identity'); let assertion;
  const gate = {ttl_ms:60_000,host_context_for:({creation_acceptance}) => {
    if (creation_acceptance) assertion = {principal_kind:'account',principal_ref:digestValue('fixture principal'),
      host_instance_ref:digestValue('fixture host'),client_instance_ref:digestValue('fixture client'),
      workspace_ref:digestValue(workspace),backend_adapter_id:'codex-app-server/v1',backend_thread_ref:digestValue(thread),
      writer_ref:digestValue('fixture writer'),creation_receipt_digest:creation_acceptance.acceptance_digest};
    return hostContext;
  },verify_host_context:value=>value===hostContext?assertion:null,verify_release:()=>null};
  const store = createFileGatewaySessionStore({path:join(root,'gateway-session.jsonl'),store_id:'gateway-store:composition399'}),
    home = join(root,'mock-codex-home');
  mkdirSync(home,{mode:0o700}); writeFileSync(join(home,'config.toml'),'web_search = "disabled"\n',{mode:0o600});
  const gateway = createPersistentGateway({listen_path:join(root,'managed.sock'),runtime_epoch_id:'are-runtime:composition399',
    backend:{mode:'direct-stdio'},backend_adapter:createCodexGatewayBackendAdapter(),session_store:store,
    // No installed-executable expectation: this fixture has no executable.
    // Observed protocol is fixture data, never binary/version qualification.
    wrapper_factory:()=>currentWrapper(),spawn_impl:()=>child,
    hosted_input_attestation_key:key,hosted_input_consumer_id:consumer,require_model_entry_receipt:true,
    ...(prepared ? {allow_acknowledged_prepared_prompts:true} : {}),
    conversation_binding_gate:gate,require_restricted_mcp_catalog:true,
    restricted_host_config:{codex_home:home,sha256:restrictedHostConfigDigest(home)}});
  let rpc, host, recovery, initialOwner, continuationOwner, hooks, closed = false;
  const close = async () => {if (closed) return; closed=true; await host?.close(); initialOwner?.close(); continuationOwner?.close();
    await rpc?.close(); await gateway.close(); recovery?.close(); store.close?.();};
  try {
    await gateway.start();
    const transport = connectGatewayRpcTransport({socket_path:join(root,'managed.sock'),consumer_id:consumer,
      lane:'interaction-bound',expected_backend_adapter_id:'codex-app-server/v1'});
    const connected = await transport.ready;
    let clientBuffer = '';
    transport.input.on('data',bytes => {
      clientBuffer += String(bytes);
      for (let end; (end = clientBuffer.indexOf('\n')) >= 0;) {
        const line=clientBuffer.slice(0,end);clientBuffer=clientBuffer.slice(end+1);if(!line)continue;
        const message=JSON.parse(line);if(message.method==='turn/start')captured.push(message);
      }
    });
    rpc = createAppServerRpcClient({transport,request_timeout_ms:3000,hosted_input_attestation_key:key,hosted_input_consumer_id:consumer});
    rpc.events.on('notification',message=>server.push(message));
    let hostRpc = rpc;
    if (prepared) {
      const initialized = await rpc.initialize(CONTROLLED_HOST_INITIALIZE_PARAMS);
      await rpc.notify('initialized',{});
      const epoch = await rpc.request(GATEWAY_CONNECTION_EPOCH_GET,{});
      recovery = createWindowsClientRecoveryState({path:join(root,'recovery.json'),consumer_id:consumer,
        acknowledgement_phase:true,require_admission_rendezvous:true,connection_epoch_digest:epoch.connection_epoch_digest,
        assert_connection_current:()=>rpc.inspect().transport.connected===true && !rpc.inspect().failure});
      recovery.bind_gateway(connected);
      initialOwner = createHostedPreparedPromptOwner({recovery_state:recovery,rpc_client:rpc});
      continuationOwner = createHostedContinuationOwner({recovery_state:recovery,rpc_client:rpc,
        require_prepared_dispatch:true,initial_prompt_owner:initialOwner,checkoutRoot:workspace});
      if (simulateHooks) hooks=createHookEventSession({...continuationOwner,enforce_supported_tool_blocks:true,checkoutRoot:workspace});
      // Reuse the actual negotiated initialization rather than starting a
      // second native session. Other methods still use the exact signed RPC.
      hostRpc = {...rpc,initialize:async params=>{assert.deepEqual(params,CONTROLLED_HOST_INITIALIZE_PARAMS);return initialized;},
        notify:async(method,params)=>{if(method!=='initialized')return rpc.notify(method,params);}};
    }
    host = createWindowsClientHost({rpc_client:hostRpc,approval_broker:createApprovalBroker({timeout_ms:1000}),
      ...(prepared ? {recovery_state:recovery,continuation_owner:continuationOwner,
        require_prepared_prompts:true,require_acknowledged_prepared_prompts:true} : {}),
      repository_root:workspace,default_cwd:workspace,assets_directory:join(packageRoot,'client'),port:0,token:'source399',
      hosted_input_attestation_available:true,requirement_tracking_posture:'enabled',require_restricted_mcp_catalog:true});
    const ready = await host.start();
    const api = async (path,body) => {
      const response = await fetch(`${ready.url}${path}`,{method:'POST',headers:{authorization:'Bearer source399','content-type':'application/json'},
        body:JSON.stringify(body)});
      const value = await response.json(); await tail; assert.equal(backendFailure,undefined);
      return {status:response.status,value};
    };
    const created = await api('api/threads',{cwd:workspace,requestKey:'composition399-create'});
    assert.equal(created.status,201,JSON.stringify(created));
    assert.equal(store.getSession(consumer).conversation_binding_events.at(-1).kind,'activated');
    return {close,api,captured,forwarded,server,store,recovery,hookResults,hookProjections,async complete() {
      latestTurn = {...latestTurn,status:'completed'};
      const before = server.length;
      child.stdout.write(JSON.stringify({jsonrpc:'2.0',method:'turn/completed',params:{threadId:thread,turn:latestTurn}})+'\n');
      for (let attempt=0; !server.slice(before).some(row=>row.method==='turn/completed'); attempt++) {
        assert.ok(attempt<200,'The actual gateway must deliver source completion to the reconstructed wrapper.');
        await new Promise(resolve=>setTimeout(resolve,5));
      }
      if(simulateHooks&&recovery.continuation_entries().some(row=>row.thread_id===thread
        &&row.status==='consumed'&&row.admission.native_turn_id===latestTurn.id)) {
        const event=server.slice(before).find(row=>row.method==='turn/completed');
        const settled=continuationOwner.observe_terminal(event);
        assert.equal(settled.ok,true,JSON.stringify(settled));
        hooks.releaseOwnedCompletion(event,settled);
      }
      return server.slice(before);
    }};
  } catch (error) {await close(); throw error;}
}

function suppliedDefinitionEvidence() {
  const owner = 'cyberalchemy-definition-owner@local', sourceRef = 'fixture://composition231/definition-readiness';
  const value = {definition_present: true, canonical_source_bound: true, term_unambiguous: true,
    downstream_impact_declared: true, selected_source_drift: false}, sourceDigest = digestValue(value);
  return {owner_ref: owner, created_at: '2026-09-03T10:00:00.000Z', as_of: '2026-09-03T10:00:01.000Z',
    observation_sources: [{source_ref: sourceRef, value, digest: sourceDigest}],
    observation_candidates: Object.entries(value).map(([field, fieldValue], index) => ({
      schema_version: 'are.observation-candidate/v1', candidate_id: `composition231:${index}`, field, value: fieldValue,
      issuer_ref: owner, source_ref: sourceRef, source_digest: sourceDigest,
      validator_ref: 'definition-readiness-structural-validator@1',
      temporal_scope: {observed_at: '2026-09-03T10:00:01.000Z'}, proposed_posture: 'admitted'})),
    challenge_state: {required_lanes: []}};
}

// Explicit offline composition fixture, not a promoted profile, interpreter
// qualification, native backend, model response or activated installation.
for (const packed of [false, true, 'overflow', 'compact-ordinary', 'compact-ordinary-checkpoint-failure', 'managed-identity-shape',
  'prepared-full-semantic', 'prepared-full-semantic-checkpoint-failure', 'prepared-owner-text',
  'prepared-owner-text-overflow','prepared-owner-text-overflow-checkpoint-failure']) test(packed === 'prepared-owner-text-overflow-checkpoint-failure'
  ? 'owner-text complete-wire refusal cannot claim durability after the real sink closes'
  : packed === 'prepared-owner-text-overflow'
  ? 'owner-text whole35 physical overflow refuses dispatch durably without trimming content'
  : packed === 'prepared-owner-text'
  ? 'actual owner-text prepared Host delivers whole35 through receipt framing semantic completion and source fsync recovery'
  : packed === 'prepared-full-semantic-checkpoint-failure'
  ? 'prepared packed overflow cannot claim durability when the real verified file sink closes during preparation'
  : packed === 'prepared-full-semantic'
  ? 'actual prepared ACK Host with full semantic intent Evolution Observe and whole35 refuses packed overflow durably before hooks or model entry'
  : packed === 'managed-identity-shape'
  ? 'actual ordinary managed Host RPC and gateway preserve whole35 and measure complete identity-spike wire across source fsync recovery'
  : packed === 'compact-ordinary-checkpoint-failure'
  ? 'ordinary compact physical refusal cannot claim durability when its verified file sink closes during preparation'
  : packed === 'compact-ordinary'
  ? 'ordinary compact whole-feature physical overflow refuses dispatch and preserves full35 across fsync restart'
  : packed === 'overflow'
  ? 'explicit packed whole-feature path refuses actual overflow without dropping any of the whole35 plan'
  : packed
  ? 'explicit packed whole-feature source path dispatches exact whole35 context and completes semantic evaluation across fsync restart'
  : 'full-feature successor refuses the actual shared-budget blocker and retains whole35 requirements and parent across restart', async t => {
  const root = mkdtempSync(join(tmpdir(), 'are-composition231-'));
  const workspace = join(root, 'workspace'), state = join(root, 'state');
  mkdirSync(workspace, {mode: 0o700}); mkdirSync(state, {mode: 0o700});
  let instance = null, intake = null, managedHarness = null;
  const compact = typeof packed === 'string' && packed.startsWith('compact-ordinary');
  const checkpointFailure = typeof packed==='string' && packed.endsWith('-checkpoint-failure');
  const ownerText = typeof packed==='string'&&packed.startsWith('prepared-owner-text');
  const prepared = ownerText || typeof packed==='string' && packed.startsWith('prepared-full-semantic');
  t.after(async () => {await managedHarness?.close(); instance?.close(); intake?.close(); rmSync(root, {recursive: true, force: true});});
  const profile = JSON.parse(readFileSync(join(packageRoot, 'profiles/repository-codex-0162-alpha17.candidate.json'), 'utf8'));
  profile.semantic_evaluation.enabled = true;
  profile.intent_compilation.enabled = true;
  profile.evolution_signals.enabled = true;
  profile.context_projection = {...profile.context_projection, shared_plan_requirement_projection: true,
    ...(packed ? {lossless_delivery_projection: true, native_context_chunks: true} : {})};
  const profilePath = join(root, 'explicit-fixture-profile.json'), bundlePath = join(root, 'runtime.json');
  writeFileSync(profilePath, JSON.stringify(profile));
  const compiled = compileRepositoryRuntimeBundle({profile_path: profilePath,
    policy_bundle_path: resolve(packageRoot, '../request-decision-router/profiles/cyberalchemy-route-pack-v1.json'),
    repository_root: repositoryRoot, bundle_id: 'offline-full-feature-composition231'});
  assert.equal(compiled.ok, true, JSON.stringify(compiled.reason_codes));
  writeFileSync(bundlePath, JSON.stringify(compiled.value));
  const loaded = loadVerifiedRepositoryRuntimeBundle(bundlePath, {runtime_root: state, runtime_subdirectory: '.'});
  assert.equal(loaded.ok, true, JSON.stringify(loaded.reason_codes));
  assert.equal(loaded.value.protocol_binding.observed_codex_version, 'codex-cli 0.162.0-alpha.17.2');
  assert.equal(compiled.value.semantic_profile.schema_version, 'are.semantic-input-capsule/v1');
  const plan = createManagedPlanContextProvider({workspace: resolve(packageRoot, '../../../..'), selection_path: selectionPath});
  assert.equal(plan.readiness.obligation_count, 35); assert.equal(plan.readiness.decision_count, 11);
  assert.equal(plan.readiness.source_count, 12);
  const selectedPlan = JSON.parse(readFileSync(selectionPath, 'utf8'));
  const learning = createManagedLearningSelection({mode: 'observe', repository_root: workspace, owner_state_dir: state});
  const runtimeProfile = {...loaded.value, interaction_learning: learning.configuration,
    reasoning_state: {...loaded.value.reasoning_state, storage_mode: 'append-only-file-fsync',
      log_path: join(state, 'reasoning.jsonl'), single_writer: true}};
  let intentCalls = 0, correctionCalls = 0, semanticCalls = 0, evidence = suppliedDefinitionEvidence();
  const signalPath = join(state, 'signals.jsonl');
  const create = (ownerTextSelected=ownerText) => {
    intake = createGatewayEvolutionSignalIntake({log_path: signalPath});
    const refusalLedger = checkpointFailure ? createReasoningStateLedger({ledger_id: runtimeProfile.reasoning_state.ledger_id,
      sink: createAppendOnlyFileReasoningStateSink({path: runtimeProfile.reasoning_state.log_path})}) : null;
    const wrapperOptions = {loaded_profile: runtimeProfile,
      ...(refusalLedger ? {reasoning_ledger: refusalLedger} : {}),
      decision_profile: loaded.decision_profile, definition_catalog: loaded.definition_catalog,
      ontology_snapshot: loaded.ontology_snapshot, source_snapshot: loaded.source_snapshot,
      context_source_provider: loaded.context_source_provider, semantic_profile: loaded.semantic_profile,
      plan_context_provider: plan.provider, plan_source_observer: plan.observeSources,
      ...(compact ? {allow_compact_ordinary_context: true, require_hosted_input_attestation: true} : {}),
      ...(prepared ? {require_hosted_input_attestation:true,allow_prepared_continuations:true,
        allow_acknowledged_prepared_prompts:true,allow_lossless_symbol_dictionary:true,allow_compact_delivery_evidence:true} : {}),
      ...(ownerTextSelected ? {allow_owner_text_context:true} : {}),
      requirement_seed_provider: input => materializeRequirementSnapshot({consumer_ref: input.state.consumer_ref,
        scope_ref: input.state.scope_ref, objective_id: input.state.active_objective.objective_id,
        objective_state_digest: input.state.state_digest,
        requirements: selectedPlan.feature_obligations.map(row => row.summary),
        source_refs: [input.request_ref, 'fixture:explicit-whole35-requirements']}),
      expected_interaction_learning_mode: 'observe', interaction_input_provider: () => ({}),
      intent_provider: input => {intentCalls += 1; return {objective: input.objective_hint ?? input.request,
        target: 'explicit-composition-fixture', disposition: 'act'};},
      correction_provider: () => {correctionCalls += 1; return null;},
      semantic_input_provider: input => {semanticCalls++; assert.equal(input.turn_state.context_envelope.digest,
        input.turn_state.context_envelope_digest); return evidence;},
      evolution_signal_provider: intake.signal_provider, evolution_signal_factory: intake.signal_factory,
      evolution_signal_sink: intake.signal_sink, interaction_evolution: {feedback_sink: intake.feedback_sink}};
    // Exact constructor-owned ledger/sink identities remain intact. Inject a
    // real close after the candidate epoch is sealed, when the ordinary header
    // option is read; do not replace the ledger with an unverified facade.
    if (refusalLedger) Object.defineProperty(wrapperOptions, 'request_series_header', {get() {
      refusalLedger.close(); return {};
    }});
    instance = createCodexAppServerWrapper(wrapperOptions);
  };
  const thread = 'composition231-thread';
  const startTurn = async (id, text, kind) => {
    const hint = {schema_version: 'are.request-context-hint/v1', raw_request: text, objective_kind: kind};
    return instance.processClientMessage({jsonrpc: '2.0', id, method: 'turn/start',
      params: {threadId: thread, input: [{type: 'text', text}],
        approvalPolicy: 'on-request', sandboxPolicy: {type: 'readOnly'},
        additionalContext: {[REQUEST_CONTEXT_KEY]: {kind: 'application', value: JSON.stringify(hint)}}}},
      compact ? {hosted_input_verified: true} : {});
  };
  const tryTurn = async (id, text, kind) => {
    const start = await startTurn(id, text, kind);
    assert.equal(start.to_server.length, 0, 'Do not hide the full composition failure by shrinking its scope.');
    assert.ok(start.to_client[0].error.data.reason_codes.includes('requirements.shared-context-budget-exceeded'));
    const residue = start.to_client[0].error.data.residue[0];
    assert.equal(residue.budget_bytes, 32768);
    assert.ok(residue.selected_inline_bytes + residue.plan_context_bytes > residue.budget_bytes);
    return residue;
  };
  create();
  if (ownerText) {
    managedHarness = await managedSourceHarness({root:join(root,'owner-text-managed'),workspace,thread,currentWrapper:()=>instance,prepared:true,simulateHooks:true});
    const anchor = {objective_kind:'define',requested_effects:['change-product-meaning'],target_refs:[],constraints:['Offline supplied-evidence fixture only']};
    const overflow=packed.includes('overflow');
    const padding=overflow?' '+Array.from({length:16},(_,index)=>createHash('sha256').update('owner-text-overflow-'+index).digest('hex')).join(''):'';
    const initial = await managedHarness.api('api/turns',{threadId:thread,requestKey:'composition403-owner-initial',
      text:'Define a bounded reasoning epoch.'+padding,requirements:selectedPlan.feature_obligations.map(row=>row.summary),semanticAnchor:anchor});
    if(overflow) {
      assert.equal(initial.status,409,JSON.stringify(initial));
      assert.equal(managedHarness.forwarded.filter(row=>row.method==='turn/start').length,0);
      assert.equal(semanticCalls,0);assert.equal(managedHarness.hookResults.length,0);
      const request=managedHarness.store.getSession('codex:human-chat').requests.find(row=>row.request_key==='composition403-owner-initial');
      const error=request.response.error.data;
      assert.equal(request.model_entry_proof,undefined);
      const rows=readFileSync(runtimeProfile.reasoning_state.log_path,'utf8').trim().split('\n').map(JSON.parse)
        .filter(row=>row.record_kind==='reasoning-state-event').map(row=>row.value);
      for(const event of ['dispatch-materialized','semantic-turn-state-prepared'])assert.equal(rows.some(row=>row.event_kind===event),false);
      const parent=rows.findLast(row=>row.event_kind==='plan-context-recorded').content;
      for(const field of ['feature_obligations','unresolved_decisions','source_refs'])assert.deepEqual(parent[field],selectedPlan[field]);
      const recovered=selectRecoverableCheckpoint(verifyReasoningStateLog(runtimeProfile.reasoning_state.log_path,
        {expected_ledger_id:runtimeProfile.reasoning_state.ledger_id}));
      if(checkpointFailure) {
        assert.deepEqual(error.reason_codes,['reasoning.dispatch-refusal-not-durable','reasoning.sink-closed']);
        assert.deepEqual(error.residue[0].refusal_reason_codes,['hosted-continuation.physical-wire-budget-exceeded']);
        assert.deepEqual(recovered.reason_codes,['reasoning.log-uncheckpointed-tail']);
        assert.equal(rows.some(row=>row.event_kind==='dispatch-preparation-refused'),false);
      } else {
        assert.deepEqual(error.reason_codes,['hosted-continuation.physical-wire-budget-exceeded']);
        const residue=error.residue[0];assert.equal(residue.budget_bytes,32768);
        assert.ok(residue.forwarded_json_bytes+residue.hook_projection_bytes>32768);
        assert.equal(recovered.ok,true);assert.equal(rows.some(row=>row.event_kind==='dispatch-preparation-refused'),true);
        t.diagnostic(JSON.stringify({schema_version:'are.owner-text-wire-refusal/v1',...residue,authority_effect:'none'}));
      }
      return;
    }
    assert.equal(initial.status,202,JSON.stringify({host:initial,requests:managedHarness.store.getSession('codex:human-chat').requests
      .map(row=>({status:row.status,error:row.response?.error}))}));
    const records=()=>readFileSync(runtimeProfile.reasoning_state.log_path,'utf8').trim().split('\n').map(JSON.parse)
      .filter(row=>row.record_kind==='reasoning-state-event').map(row=>row.value);
    const measure = requestKey => {
      const state = records().findLast(row=>row.event_kind==='semantic-turn-state-prepared').content.state;
      const final = managedHarness.forwarded.filter(row=>row.method==='turn/start').at(-1);
      const request = managedHarness.store.getSession('codex:human-chat').requests.find(row=>row.request_key===requestKey);
      const receipt = request.model_entry_proof.receipt;
      assert.equal(verifyCodexModelEntryReceipt(receipt),true);
      assert.equal(state.context_delivery_representation,'owner-text/v1');
      assert.equal(state.context_delivery_binding.schema_version,'are.context-delivery-binding/v4');
      assert.equal(receipt.semantic_state_digest,digestValue(state));
      const native=restoreNativeContextMessage(final,{framing_schema:'are.native-context-manifest/v3'});
      const restored=restorePackedContextMessage(native,state.context_delivery_binding,state.context_envelope,
        state.plan_context_digest,state.context_delivery_evidence);
      assert.deepEqual(restored.payload.selected_context_items,state.context_envelope.value.included_items);
      // The first source selects22 items; the real bound reply selects its own
      // interaction context. Preserve EVERY item selected by that turn's owner,
      // not a forced historical count or a smaller fabricated fixture.
      if(!state.hosted_continuation_reference)assert.equal(restored.payload.selected_context_items.length,22);
      for(const field of ['feature_obligations','unresolved_decisions','source_refs'])assert.deepEqual(restored.plan[field],selectedPlan[field]);
      const body={input:Object.entries(final.params.additionalContext).sort(([a],[b])=>a.localeCompare(b))
        .map(([tag,row])=>({type:'message',role:'developer',content:[{type:'input_text',text:`<${tag}>${row.value}</${tag}>`}]}))};
      const provider=requireProviderContextFrames(body,{state,receipt,thread_id:thread,selected_plan:selectedPlan});
      assert.deepEqual(provider.decoded.payload,restored.payload);
      const hookBytes=preparedHookBytesForReceiptBytes(Buffer.byteLength(JSON.stringify(receipt)),
        {acknowledged:true,continuation:!!state.hosted_continuation_reference});
      const hookText=managedHarness.hookProjections.at(-1).stdout.hookSpecificOutput.additionalContext;
      assert.equal(Buffer.byteLength(hookText),hookBytes,'Charge the actual eventual ACK hook, not a smaller pending projection.');
      body.input.push({role:'developer',content:[{type:'input_text',text:hookText}]});
      const observed=requirePreparedProviderFrames(body,{state,receipt,thread_id:thread,
        native_turn_id:request.response.result.turn.id,selected_plan:selectedPlan});
      assert.equal(observed.current_frames_delivered_and_owner_decoded,true);
      const rpcBytes=Buffer.byteLength(JSON.stringify(final));
      assert.ok(rpcBytes+hookBytes<=32768,JSON.stringify({rpcBytes,hookBytes}));
      t.diagnostic(JSON.stringify({schema_version:'are.owner-text-complete-wire-source/v1',request_key:requestKey,
        rpc_bytes:rpcBytes,hook_bytes:hookBytes,complete_guard_bytes:rpcBytes+hookBytes,
        packet_bytes:state.context_delivery_binding.inline_bytes,selected_items:restored.payload.selected_context_items.length,
        obligations:35,decisions:11,parent_sources:12,semantic_calls:semanticCalls,actual_native_model_entries:0,authority_effect:'none'}));
      return {state,native,restored,receipt};
    };
    const first=measure('composition403-owner-initial');
    const completion=await managedHarness.complete();
    assert.equal(completion.find(row=>row.method==='cyberalchemy/semantic')?.params.disposition,'evaluated',JSON.stringify(completion));
    assert.equal(semanticCalls,1);assert.equal(intentCalls,1);
    const duplicate=await instance.processServerMessage({jsonrpc:'2.0',method:'turn/completed',
      params:{threadId:thread,turn:{id:'composition399-turn-1',status:'completed'}}});
    assert.equal(semanticCalls,1,'Duplicate completion cannot repeat supplied evidence evaluation.');
    assert.equal(duplicate.to_server.length,0);
    const originated=await managedHarness.api('api/continuation/originate',{thread_id:thread,request_key:'composition403-owner-initial',plan:{
      options:[{option_id:'continue-owner-text-source',route_id:'CA2-ROUTE-DEFINE',effect_classes:['change-product-meaning'],reversible:true}],
      next_action:{action_id:'continue-owner-text-source',description:'Continue the complete supplied definition scope',
        scope:anchor,authorization_ref:'user:offline-full-feature-source-fixture'}}});
    assert.equal(originated.status,200,JSON.stringify(originated));
    const handoff=originated.value.value.handoff,raw='do next',replyId='composition403-reply';
    const staged=await managedHarness.api('api/continuation/reply',{thread_id:thread,handoff_digest:handoff.handoff_digest,
      cwd:workspace,raw_reply:raw,reply_request_id:replyId,semantic_assessment:{schema_version:'are.semantic-continuation-assessment/v1',
        session_id:handoff.session_id,reply_request_id:replyId,reply_sha256:createHash('sha256').update(raw).digest('hex'),
        handoff_digest:handoff.handoff_digest,decision:'continue',scope_changed:false,assessment_source:'caller-semantic'},continuation_plan:null});
    assert.equal(staged.status,200,JSON.stringify(staged));
    const continued=await managedHarness.api('api/turns',{threadId:thread,requestKey:'composition403-owner-continued',text:'do next'});
    assert.equal(continued.status,202,JSON.stringify(continued));
    const next=measure('composition403-owner-continued');
    assert.ok(next.state.hosted_continuation_reference,'A continued turn must carry the actual owned handoff, not a new standalone prompt.');
    assert.notEqual(next.state.context_envelope_digest,first.state.context_envelope_digest);
    const scoped=resolveSemanticTurnRequestContext(next.state);
    assert.equal(scoped.ok,true);assert.equal(scoped.value.objective_kind,'define');
    assert.equal(scoped.value.raw_request,'do next');assert.equal(scoped.value.field_postures.objective_kind,'inferred');
    assert.equal(next.state.request_context.objective_kind,null,'Do not rewrite the original absent objective field.');
    for(const mutate of [state=>{state.hosted_continuation_reference.semantic_binding_digest='0'.repeat(64);},
      state=>{state.route_decision.continuation_resolution.accepted=false;},
      state=>{state.route_decision.continuation_resolution.scope.objective_kind='implement';},
      state=>{state.route_decision.continuation_resolution.binding.binding_digest='0'.repeat(64);},
      state=>{state.request_context.raw_request+=' changed';},
      state=>{state.request_context.continuation_context.handoff.next_action.scope.constraints=[];}]) {
      const changed=structuredClone(next.state);mutate(changed);
      assert.equal(resolveSemanticTurnRequestContext(changed).ok,false,'Reject an unverified semantic scope rather than silently becoming not-applicable.');
    }
    assert.throws(()=>restorePackedContextMessage(next.native,first.state.context_delivery_binding,first.state.context_envelope,
      first.state.plan_context_digest,first.state.context_delivery_evidence));
    const nextCompletion=await managedHarness.complete();
    assert.equal(nextCompletion.find(row=>row.method==='cyberalchemy/semantic')?.params.disposition,'evaluated',JSON.stringify(nextCompletion));
    assert.equal(semanticCalls,2);
    assert.equal(managedHarness.hookResults.length,2);
    assert.equal(managedHarness.hookResults[1].kind,'prepared-continuation');
    assert.equal(managedHarness.recovery.continuation_entries()[0].terminal.status,'completed');
    const learningStatus=await instance.processClientMessage({jsonrpc:'2.0',id:'owner-text-learning-status',
      method:'cyberalchemy/learning/status',params:{}});
    assert.equal(learningStatus.to_client[0].result.mode,'observe');
    assert.equal(learningStatus.to_client[0].result.lesson_application_enabled,false);
    t.diagnostic(JSON.stringify({schema_version:'are.owner-text-composition-completed/v1',semantic_evaluations:semanticCalls,
      strict_hook_projections:managedHarness.hookProjections.length,private_continuation_terminal:'completed',
      evolution_signal_records:intake.inspect().record_count,learning_mode:'observe',lesson_application_enabled:false,
      actual_native_model_entries:0,authority_effect:'none'}));
    // Close every source owner and recover the real fsynced ledger in a new
    // wrapper. This is not a native-process or reconnect/resumption proof.
    await managedHarness.close();managedHarness=null;instance=null;intake.close();intake=null;
    assert.throws(()=>create(false),/semantic.context-delivery-selection-recovery-mismatch/);
    intake?.close();intake=null;
    create();assert.deepEqual(instance.inspectState().active_semantic_turn_ids,[]);
    const recovered=records().filter(row=>row.event_kind==='semantic-turn-state-prepared').map(row=>row.content.state);
    for(const [index,prior]of [first,next].entries())assert.deepEqual(restorePackedContextMessage(prior.native,
      recovered[index].context_delivery_binding,recovered[index].context_envelope,recovered[index].plan_context_digest,
      recovered[index].context_delivery_evidence).payload,prior.restored.payload);
    assert.equal(verifyReasoningStateLog(runtimeProfile.reasoning_state.log_path,
      {expected_ledger_id:runtimeProfile.reasoning_state.ledger_id}).ok,true);
    return;
  }
  if (prepared) {
    managedHarness = await managedSourceHarness({root:join(root,'prepared-managed'),workspace,thread,currentWrapper:()=>instance,prepared:true});
    const anchor = {objective_kind:'define',requested_effects:[],target_refs:[],constraints:['Offline supplied-evidence fixture only']};
    const initial = await managedHarness.api('api/turns',{threadId:thread,requestKey:'composition400-prepared',
      text:'Define a bounded reasoning epoch.',requirements:selectedPlan.feature_obligations.map(row=>row.summary),semanticAnchor:anchor});
    assert.equal(initial.status,409,JSON.stringify(initial));
    assert.equal(initial.value.reason,'windows-client.native-admission-held',JSON.stringify(initial));
    const captured = managedHarness.captured.at(-1);
    assert.ok(captured,'Prepared Host must actually submit its signed input, not refuse the ordinary semantic-anchor guard.');
    const hint = JSON.parse(captured.params.additionalContext[REQUEST_CONTEXT_KEY].value);
    assert.equal(hint.objective_kind,'define');
    for (const field of Object.keys(anchor)) assert.deepEqual(hint[field],anchor[field]);
    assert.deepEqual(hint.requirement_seed,selectedPlan.feature_obligations.map(row=>row.summary));
    assert.equal(managedHarness.forwarded.filter(row=>row.method==='turn/start').length,0);
    assert.equal(semanticCalls,0); assert.equal(intake.inspect().record_count,0);
    assert.deepEqual(instance.inspectState().active_semantic_turn_ids,[]);
    assert.deepEqual(instance.inspectState().pending_semantic_rpc_ids,[]);
    const rows = readFileSync(runtimeProfile.reasoning_state.log_path,'utf8').trim().split('\n').map(JSON.parse)
      .filter(row=>row.record_kind==='reasoning-state-event').map(row=>row.value);
    assert.equal(rows.findLast(row=>row.event_kind==='request-interpreted').content.route_id,'CA2-ROUTE-DEFINE');
    assert.equal(intentCalls,1,'The full profile must reach the real intent provider before its packing refusal.');
    const stable = managedHarness.store.getSession('codex:human-chat').requests.find(row=>row.request_key==='composition400-prepared');
    if (checkpointFailure) {
      assert.deepEqual(stable.response.error.data.reason_codes,['reasoning.dispatch-refusal-not-durable','reasoning.sink-closed']);
      assert.deepEqual(stable.response.error.data.residue[0].refusal_reason_codes,['requirements.shared-context-budget-exceeded']);
      assert.equal(stable.model_entry_proof,undefined);
      const checked = verifyReasoningStateLog(runtimeProfile.reasoning_state.log_path,
        {expected_ledger_id:runtimeProfile.reasoning_state.ledger_id});
      assert.equal(checked.ok,true);
      assert.deepEqual(selectRecoverableCheckpoint(checked).reason_codes,['reasoning.log-uncheckpointed-tail']);
      for (const event of ['dispatch-materialized','semantic-turn-state-prepared','dispatch-preparation-refused'])
        assert.equal(rows.some(row=>row.event_kind===event),false);
      const parent = rows.findLast(row=>row.event_kind==='plan-context-recorded').content;
      for (const field of ['feature_obligations','unresolved_decisions','source_refs']) assert.deepEqual(parent[field],selectedPlan[field]);
      return;
    }
    assert.deepEqual(stable.response.error.data.reason_codes,['requirements.shared-context-budget-exceeded']);
    const residue = stable.response.error.data.residue[0];
    assert.equal(residue.max_inline_bytes,32768); assert.ok(residue.packed_bytes>32768);
    assert.deepEqual(residue.projection_failure,['context.packing-budget-exceeded']);
    const beforeClose = selectRecoverableCheckpoint(verifyReasoningStateLog(runtimeProfile.reasoning_state.log_path,
      {expected_ledger_id:runtimeProfile.reasoning_state.ledger_id}));
    t.diagnostic(JSON.stringify({schema_version:'are.prepared-full-semantic-recovery-observation/v1',
      packed_bytes:residue.packed_bytes,expanded_bytes:residue.expanded_bytes,recovery_ok:beforeClose.ok,
      reason_codes:beforeClose.reason_codes,authority_effect:'none'}));
    assert.equal(beforeClose.ok,true,'A normal rejected packing attempt must not poison the durable reasoning owner.');
    const refusal = rows.findLast(row=>row.event_kind==='dispatch-preparation-refused');
    assert.deepEqual(refusal?.content.reason_codes,['requirements.shared-context-budget-exceeded']);
    for (const event of ['dispatch-materialized','semantic-turn-state-prepared']) assert.equal(rows.some(row=>row.event_kind===event),false);
    const parent = rows.findLast(row=>row.event_kind==='plan-context-recorded').content;
    for (const field of ['feature_obligations','unresolved_decisions','source_refs']) assert.deepEqual(parent[field],selectedPlan[field]);
    const continuity = rows.findLast(row=>row.event_kind==='objective-transition-resolved').content.requirement_continuity;
    assert.deepEqual(getRequirementContinuitySnapshots(continuity).flatMap(row=>row.requirements).sort(),
      selectedPlan.feature_obligations.map(row=>row.summary).sort());
    assert.equal(stable.model_entry_proof,undefined); assert.equal(stable.pre_dispatch_rejection,true);
    const pending = managedHarness.recovery.pending_turn_intent();
    assert.equal(pending.request_key,'composition400-prepared'); assert.equal(pending.prompt_admission,null);
    const held = await managedHarness.api('api/turns',{threadId:thread,requestKey:'composition400-no-blind-retry',text:'do next'});
    assert.equal(held.status,409); assert.equal(held.value.reason,'windows-client.pending-turn-recovery-required');
    assert.equal(managedHarness.captured.length,1,'A failed admission cannot become a new native retry.');
    await managedHarness.close(); managedHarness=null;
    instance=null; intake.close(); intake=null;
    const log = verifyReasoningStateLog(runtimeProfile.reasoning_state.log_path,
      {expected_ledger_id:runtimeProfile.reasoning_state.ledger_id});
    assert.equal(log.ok,true); assert.equal(selectRecoverableCheckpoint(log).ok,true);
    create();
    assert.deepEqual(instance.inspectState().active_semantic_turn_ids,[]);
    const intent = await instance.processClientMessage({jsonrpc:'2.0',id:'prepared-refused-intent',method:'cyberalchemy/intent/get',params:{threadId:thread}});
    assert.ok(intent.to_client[0].error.data.reason_codes.includes('intent.contract-not-found'));
    t.diagnostic(JSON.stringify({schema_version:'are.prepared-full-semantic-source/v1',
      explicit_anchor_accepted_by_host:true,requirement_seed_count:35,parent_obligations:35,parent_decisions:11,parent_sources:12,
      selected_route_id:rows.findLast(row=>row.event_kind==='request-interpreted').content.route_id,intent_fixture_calls:intentCalls,
      packed_bytes:residue.packed_bytes,expanded_bytes:residue.expanded_bytes,budget_bytes:32768,
      physical_candidate_constructed:false,hook_projection_bytes:null,complete_physical_bytes:null,
      physical_acceptance:false,semantic_fixture_calls:semanticCalls,actual_native_or_model_entries:0,
      durable_non_dispatch_checkpoint:true,automatic_retry:false,authority_effect:'none'}));
    return;
  }
  if (packed === 'managed-identity-shape') {
    managedHarness = await managedSourceHarness({root:join(root,'initial-managed'),workspace,thread,currentWrapper:()=>instance});
    const records = () => readFileSync(runtimeProfile.reasoning_state.log_path,'utf8').trim().split('\n').map(JSON.parse)
      .filter(row=>row.record_kind==='reasoning-state-event');
    const measure = stage => {
      const captured = managedHarness.captured.at(-1), final = managedHarness.forwarded.filter(row=>row.method==='turn/start').at(-1);
      assert.match(captured.id,/^are-rpc-\d+$/);
      assert.match(final.id,/^are-gateway:codex:human-chat:\d+$/);
      assert.match(final.params.clientUserMessageId,/^are-gateway-client:[a-f0-9]{32}$/);
      assert.equal(captured.params.clientUserMessageId,undefined,'Only the actual gateway supplies its stable marker.');
      const semanticState = records().filter(row=>row.value.event_kind==='semantic-turn-state-prepared').at(-1).value.content.state;
      const native = restoreNativeContextMessage(final);
      const restored = restorePackedContextMessage(native,semanticState.context_delivery_binding,
        semanticState.context_envelope,semanticState.plan_context_digest);
      const spike = measureIdentitySpike(compactOwnerReprojection(restored.message,semanticState,restored.plan),semanticState.context_envelope);
      const finalSpike = {...spike.native,id:final.id};
      // The real gateway rewrites ID only. Do not delete its marker or controls
      // to recover the hand-written fixture's misleadingly small margin.
      for (const field of ['threadId','approvalPolicy','sandboxPolicy']) assert.deepEqual(final.params[field],captured.params[field]);
      assert.equal(final.params.input[0].text,captured.params.input[0].text);
      const nonContextControls = params => Object.fromEntries(Object.entries(params).filter(([key])=>!['input','additionalContext'].includes(key)));
      assert.deepEqual(nonContextControls(finalSpike.params),nonContextControls(final.params));
      for (const field of ['feature_obligations','unresolved_decisions','source_refs'])
        assert.deepEqual(spike.restored.parent_plan[field],selectedPlan[field]);
      assert.deepEqual(spike.restored.selected_context_items,semanticState.context_envelope.value.included_items);
      const continuity = records().findLast(row=>row.value.event_kind==='objective-transition-resolved').value.content.requirement_continuity;
      assert.deepEqual(getRequirementContinuitySnapshots(continuity).flatMap(row=>row.requirements).sort(),
        selectedPlan.feature_obligations.map(row=>row.summary).sort());
      const bytes = Buffer.byteLength(JSON.stringify(finalSpike));
      const hint = captured.params.additionalContext?.[REQUEST_CONTEXT_KEY];
      const hintValue = hint ? JSON.parse(hint.value) : null;
      t.diagnostic(JSON.stringify({schema_version:'are.owner-identity-managed-shape/v1',stage,
        original_rpc_bytes:Buffer.byteLength(JSON.stringify(final)),spike_rpc_bytes:bytes,
        spike_inline_bytes:spike.inline_bytes,remaining_bytes:32768-bytes,fits:bytes<=32768,
        owner_item_count:spike.owner_item_count,full_parent_retained:true,hosted_input_verified:true,
        actual_gateway_marker_retained:true,actual_rpc_id:captured.id,actual_upstream_id:final.id,
        request_hint_fields:hintValue?Object.keys(hintValue).sort():[],requirement_seed_count:hintValue?.requirement_seed?.length??0,
        explicit_objective_kind:hintValue?.objective_kind??null,
        production_reader_accepts:false,actual_native_model_entries:0,authority_effect:'none'}));
      return {spike,semanticState,bytes};
    };
    const deniedAnchor = await managedHarness.api('api/turns',{threadId:thread,requestKey:'composition399-not-prepared',
      text:'Define a bounded reasoning epoch.',semanticAnchor:{objective_kind:'define',requested_effects:[],target_refs:[],constraints:[]}});
    assert.equal(deniedAnchor.status,409);
    assert.equal(deniedAnchor.value.reason,'windows-client.original-semantic-anchor-unverified');
    assert.equal(managedHarness.forwarded.filter(row=>row.method==='turn/start').length,0,
      'Do not bypass the ordinary/prepared anchor boundary to make a semantic fixture pass.');
    const initial = await managedHarness.api('api/turns',{threadId:thread,requestKey:'composition399-initial',
      text:'Define a bounded reasoning epoch.',requirements:selectedPlan.feature_obligations.map(row=>row.summary)});
    assert.equal(initial.status,202,JSON.stringify(initial));
    const first = measure('initial');
    assert.ok(first.bytes>32768,'Retain the actual managed-input overflow; do not promote the smaller hand-written fixture.');
    // Complete through the genuine gateway before teardown. The test below
    // restarts the source owner, not an installed native process/session.
    const completion = await managedHarness.complete();
    assert.equal(semanticCalls,0);
    assert.equal(completion.find(row=>row.method==='cyberalchemy/semantic')?.params.disposition,'not-applicable',
      'The ordinary Host does not supply the semantic anchor required by the prepared-prompt path.');
    t.diagnostic(JSON.stringify({schema_version:'are.managed-source-semantic-completion/v1',semantic_fixture_calls:semanticCalls,
      semantic_notifications:completion.filter(row=>row.method==='cyberalchemy/semantic').map(row=>row.params),
      authority_effect:'none'}));
    await managedHarness.close(); managedHarness=null;
    instance = null; intake.close(); intake = null;
    create();
    assert.deepEqual(instance.inspectState().active_semantic_turn_ids,[]);
    const ownerFromJournal = records().find(row=>row.value.event_kind==='semantic-turn-state-prepared').value.content.state.context_envelope;
    assert.deepEqual(restoreIdentitySpike(first.spike.packet,first.spike.binding,ownerFromJournal,ownerFromJournal.digest)
      .selected_context_items,ownerFromJournal.value.included_items);
    managedHarness=await managedSourceHarness({root:join(root,'continued-managed'),workspace,thread,currentWrapper:()=>instance});
    const continued = await managedHarness.api('api/turns',{threadId:thread,requestKey:'composition399-continued',text:'do next'});
    assert.equal(continued.status,202,JSON.stringify(continued));
    const next = measure('continued-after-source-fsync-recovery');
    assert.ok(next.bytes>32768,'Record the actual continued overflow rather than removing required controls.');
    assert.notEqual(first.semanticState.context_envelope_digest,next.semanticState.context_envelope_digest);
    assert.throws(()=>restoreIdentitySpike(first.spike.packet,first.spike.binding,next.semanticState.context_envelope,
      first.semanticState.context_envelope_digest));
    assert.equal(verifyReasoningStateLog(runtimeProfile.reasoning_state.log_path,
      {expected_ledger_id:runtimeProfile.reasoning_state.ledger_id}).ok,true);
    await managedHarness.close(); managedHarness=null;
    return;
  }
  if (packed === 'overflow') {
    const text = 'Define a bounded reasoning epoch. ' + Array.from({length: 40}, (_, n) => digestValue({overflow: n})).join(' ');
    const refused = await startTurn(1, text, 'define');
    assert.equal(refused.to_server.length, 0);
    assert.ok(refused.to_client[0].error.data.reason_codes.includes('requirements.shared-context-budget-exceeded'), JSON.stringify(refused));
    assert.equal(semanticCalls, 0);
    assert.equal(intake.inspect().record_count, 0);
    const events = readFileSync(runtimeProfile.reasoning_state.log_path, 'utf8').trim().split('\n').map(JSON.parse)
      .filter(row => row.record_kind === 'reasoning-state-event').map(row => row.value);
    assert.equal(events.some(row => row.event_kind === 'dispatch-materialized'), false);
    assert.equal(events.some(row => row.event_kind === 'semantic-turn-state-prepared'), false);
    const parent = events.find(row => row.event_kind === 'plan-context-recorded').content;
    assert.deepEqual(parent.feature_obligations, selectedPlan.feature_obligations);
    assert.deepEqual(parent.unresolved_decisions, selectedPlan.unresolved_decisions);
    assert.deepEqual(parent.source_refs, selectedPlan.source_refs);
    return;
  }
  if (compact) {
    const records = () => readFileSync(runtimeProfile.reasoning_state.log_path, 'utf8').trim().split('\n').map(JSON.parse)
      .filter(row => row.record_kind === 'reasoning-state-event').map(row => row.value);
    if (checkpointFailure) {
      const refused = await startTurn(1, 'Define a bounded reasoning epoch.', 'define');
      assert.equal(refused.to_server.length, 0);
      assert.equal(refused.model_entry_receipts?.length ?? 0, 0);
      assert.deepEqual(refused.to_client[0].error.data.reason_codes,
        ['reasoning.dispatch-refusal-not-durable', 'reasoning.sink-closed']);
      assert.equal(semanticCalls, 0); assert.equal(intake.inspect().record_count, 0);
      assert.deepEqual(instance.inspectState().active_semantic_turn_ids, []);
      assert.deepEqual(instance.inspectState().pending_semantic_rpc_ids, []);
      for (const event of ['dispatch-materialized', 'semantic-turn-state-prepared'])
        assert.equal(records().some(row => row.event_kind === event), false);
      const log = verifyReasoningStateLog(runtimeProfile.reasoning_state.log_path,
        {expected_ledger_id: runtimeProfile.reasoning_state.ledger_id});
      assert.equal(log.ok, true);
      assert.deepEqual(selectRecoverableCheckpoint(log).reason_codes, ['reasoning.log-uncheckpointed-tail'],
        'A failed persistence operation must remain explicitly unrecoverable, not repaired or relabelled durable.');
      return;
    }
    const refuse = async id => {
      const attempted = await startTurn(id, id === 1 ? 'Define a bounded reasoning epoch.' : 'do next', 'define');
      assert.equal(attempted.to_server.length, 0, 'Full feature composition must not dispatch an oversized request.');
      assert.equal(attempted.model_entry_receipts?.length ?? 0, 0);
      const failure = attempted.to_client.find(row => row.error?.data?.reason_codes?.includes('ordinary-context.physical-wire-budget-exceeded'));
      assert.ok(failure, JSON.stringify(attempted.to_client));
      const residue = failure.error.data.residue[0];
      assert.equal(residue.budget_bytes, 32768);
      assert.equal(residue.hook_projection_bytes, 0);
      assert.ok(residue.forwarded_json_bytes > residue.budget_bytes);
      assert.equal(residue.disposition, 'prepared-not-dispatched-no-automatic-retry');
      assert.equal(semanticCalls, 0);
      assert.equal(intake.inspect().record_count, 0);
      for (const event of ['dispatch-materialized', 'semantic-turn-state-prepared'])
        assert.equal(records().some(row => row.event_kind === event), false);
      const parent = records().findLast(row => row.event_kind === 'plan-context-recorded').content;
      for (const field of ['feature_obligations', 'unresolved_decisions', 'source_refs'])
        assert.deepEqual(parent[field], selectedPlan[field]);
      const log = verifyReasoningStateLog(runtimeProfile.reasoning_state.log_path,
        {expected_ledger_id: runtimeProfile.reasoning_state.ledger_id});
      assert.equal(log.ok, true);
      const checkpoint = selectRecoverableCheckpoint(log);
      assert.equal(checkpoint.ok, true);
      assert.equal(checkpoint.value.checkpoint_kind, 'manual');
      const refusal = records().findLast(row => row.event_kind === 'dispatch-preparation-refused');
      assert.deepEqual(refusal.content.reason_codes, ['ordinary-context.physical-wire-budget-exceeded']);
      assert.equal(checkpoint.value.subject_digest, digestValue(refusal.content));
      assert.deepEqual(instance.inspectState().pending_semantic_rpc_ids, []);
      return residue;
    };
    const first = await refuse(1);
    assert.equal(intentCalls, 1, 'The fixture must retain the enabled supplied interpreter.');
    instance.close(); instance = null; intake.close(); intake = null;
    create();
    assert.deepEqual(instance.inspectState().active_semantic_turn_ids, []);
    const restored = await instance.processClientMessage({jsonrpc: '2.0', id: 'refused-intent',
      method: 'cyberalchemy/intent/get', params: {threadId: thread}});
    assert.ok(restored.to_client[0].error.data.reason_codes.includes('intent.contract-not-found'));
    const status = await instance.processClientMessage({jsonrpc: '2.0', id: 'refused-status',
      method: 'cyberalchemy/learning/status', params: {}});
    assert.equal(status.to_client[0].result.mode, 'observe');
    assert.equal(status.to_client[0].result.lesson_application_enabled, false);
    const observation = instance.observeReasoningThreads()[0];
    assert.equal(observation.plan_obligation_count, 35);
    assert.equal(observation.plan_open_decision_count, 11);
    const recovered = await refuse(2);
    const continuity = records().findLast(row => row.event_kind === 'objective-transition-resolved').content.requirement_continuity;
    const requirements = getRequirementContinuitySnapshots(continuity).flatMap(snapshot => snapshot.requirements);
    assert.deepEqual(requirements.slice().sort(), selectedPlan.feature_obligations.map(row => row.summary).sort());
    assert.equal(verifyReasoningStateLog(runtimeProfile.reasoning_state.log_path,
      {expected_ledger_id: runtimeProfile.reasoning_state.ledger_id}).ok, true);
    t.diagnostic(JSON.stringify({schema_version: 'are.whole-feature-physical-overflow/v1',
      initial_rpc_bytes: first.forwarded_json_bytes, recovered_rpc_bytes: recovered.forwarded_json_bytes,
      max_inline_bytes: 32768, physical_acceptance: false, retained_obligations: 35,
      retained_decisions: 11, retained_sources: 12, semantic_fixture_calls: semanticCalls,
      native_or_external_model_entries: 0, authority_effect: 'none'}));
    return;
  }
  if (packed) {
    const first = await startTurn(1, 'Define a bounded reasoning epoch.', 'define');
    assert.equal(first.to_server.length, 1, JSON.stringify(first.to_client));
    assert.equal(first.model_entry_receipts.length, 1);
    assert.equal(verifyCodexModelEntryReceipt(first.model_entry_receipts[0], {forwarded_message: first.to_server[0]}), true);
    const policy = createCodexHostMethodPolicy({observed_codex_version: 'codex-cli 0.162.0-alpha.17.2'});
    const trusted = {allow_objective_context: true, model_entry_receipt: first.model_entry_receipts[0]};
    assert.equal(policy.codexGatewayGeneratedParameterPosture(first.to_server[0], trusted).kind, 'admitted');
    assert.equal(policy.codexGatewayGeneratedParameterPosture(first.to_server[0], {allow_objective_context: true}).kind, 'rejected');
    assert.equal(policy.codexGatewayGeneratedParameterPosture(first.to_server[0], {...trusted, allow_objective_context: false}).kind, 'rejected');
    assert.equal(policy.codexGatewayLifecycleParameterPosture(first.to_server[0]).kind, 'rejected', 'Clients cannot submit generated context.');
    assert.equal(createCodexHostMethodPolicy().codexGatewayGeneratedParameterPosture(first.to_server[0], trusted).kind, 'rejected');
    const changedMessage = structuredClone(first.to_server[0]); changedMessage.params.input[0].text += ' substitution';
    assert.equal(policy.codexGatewayGeneratedParameterPosture(changedMessage, trusted).kind, 'rejected');
    assert.equal(policy.codexGatewayGeneratedParameterPosture(first.to_server[0], {...trusted,
      model_entry_receipt: {...trusted.model_entry_receipt, semantic_state_digest: '0'.repeat(64)}}).kind, 'rejected');
    const records = () => readFileSync(runtimeProfile.reasoning_state.log_path, 'utf8').trim().split('\n').map(JSON.parse)
      .filter(row => row.record_kind === 'reasoning-state-event');
    const state = records().filter(row => row.value.event_kind === 'semantic-turn-state-prepared').at(-1).value.content.state;
    const native = restoreNativeContextMessage(first.to_server[0]);
    assert.ok(native.params.additionalContext[PACKED_CONTEXT_KEY]);
    assert.equal(native.params.additionalContext['cyberalchemy.are.objective'], undefined);
    const restored = restorePackedContextMessage(native, state.context_delivery_binding, state.context_envelope, state.plan_context_digest);
    assert.deepEqual(restored.payload.selected_context_items, state.context_envelope.value.included_items);
    assert.deepEqual(restored.plan.feature_obligations, selectedPlan.feature_obligations);
    assert.deepEqual(restored.plan.unresolved_decisions, selectedPlan.unresolved_decisions);
    assert.deepEqual(restored.plan.source_refs, selectedPlan.source_refs);
    const diagnosticCompact = compactOwnerReprojection(restored.message, state, restored.plan);
    // Pure reprojection of actual retained owner material, not a native
    // dispatch or a claim that the broader compact constructor accepted it.
    const diagnosticRestored = restorePackedContextMessage(diagnosticCompact.message, diagnosticCompact.binding,
      state.context_envelope, state.plan_context_digest, diagnosticCompact.evidence);
    assert.deepEqual(diagnosticRestored.payload.selected_context_items, state.context_envelope.value.included_items);
    for (const field of ['feature_obligations', 'unresolved_decisions', 'source_refs'])
      assert.deepEqual(diagnosticRestored.plan[field], selectedPlan[field]);
    const diagnosticNative = projectNativeContextMessage(diagnosticCompact.message,
      {framing_schema: 'are.native-context-manifest/v2'});
    const reprojectedRpcBytes = Buffer.byteLength(JSON.stringify(diagnosticNative));
    const diagnosticPacked = JSON.parse(diagnosticCompact.message.params.additionalContext[PACKED_CONTEXT_KEY].value).packed;
    assert.equal(diagnosticPacked.schema_version, 'are.lossless-context-packing/v3');
    const encodedFields = node => node?.[0] === -1 ? Object.fromEntries(Array.from({length: node[1].length / 2}, (_, n) =>
      [diagnosticPacked.keys[node[1][2*n]], node[1][2*n+1]])) : {};
    const rootFields = encodedFields(diagnosticPacked.body);
    assert.deepEqual(Object.keys(rootFields).sort(), ['parent_plan', 'selected_context_items', 'semantic_fragments']);
    const identitySpike = measureIdentitySpike(diagnosticCompact, state.context_envelope);
    assert.ok(identitySpike.rpc_bytes <= 32768, 'Measure the complete prototype RPC, not only its packed child.');
    assert.equal(verifyCodexModelEntryReceipt(first.model_entry_receipts[0], {forwarded_message:identitySpike.native}), false,
      'A prototype packet cannot reuse the original model-entry receipt.');
    for (const mutate of [
      value=>{delete value.selected_context_item_views[0].content;},
      value=>{delete value.selected_context_item_views[0].authority_posture;},
      value=>{value.selected_context_item_views[0].source_ref='source-substitution';},
      value=>{value.selected_context_item_views[0].temporal_scope='unknown';},
      value=>{value.selected_context_item_views[0].transform_refs=[];},
      value=>{value.selected_context_item_views[0].mandatory=false;},
      value=>{value.selected_context_item_views[0].context_item_id='invented-owner-field';},
      value=>{value.selected_context_item_views[0].future_model_control='cannot-be-silently-dropped';},
      value=>{[value.selected_context_item_views[0],value.selected_context_item_views[1]]=
        [value.selected_context_item_views[1],value.selected_context_item_views[0]];},
      value=>{value.selected_context_item_views[1]=value.selected_context_item_views[0];},
      value=>{value.selected_context_item_views.pop();},
      value=>{value.parent_plan.feature_obligations[0].summary='substituted requirement';},
      value=>{delete value.semantic_fragments['cyberalchemy.are.request-intent'];},
      value=>{value.identity_fields=['content'];},
    ]) {
      const changed=resealIdentitySpike(identitySpike,mutate);
      assert.throws(()=>restoreIdentitySpike(changed.packet,changed.binding,state.context_envelope,state.context_envelope.digest),
        undefined,'Self-resealed wire cannot replace controls, parent or owner identities: '+mutate.toString());
    }
    assert.throws(()=>restoreIdentitySpike(identitySpike.packet,identitySpike.binding,null,state.context_envelope.digest));
    const corruptedOwner=structuredClone(state.context_envelope);corruptedOwner.value.included_items[0].source_digest='0'.repeat(64);
    assert.throws(()=>restoreIdentitySpike(identitySpike.packet,identitySpike.binding,corruptedOwner,state.context_envelope.digest));
    const padded=structuredClone(identitySpike.message);
    padded.params.additionalContext['cyberalchemy.fixture-required-control']={kind:'application',value:'required-control:'.repeat(160)};
    const paddedWire=projectNativeContextMessage(padded,{framing_schema:'are.native-context-manifest/v2'});
    assert.ok(Buffer.byteLength(JSON.stringify(paddedWire))>32768,
      'Unknown required controls remain wire-visible even when they make the prototype overflow.');
    const prototypePacketPath=join(root,'state','identity-spike-packet.json');
    const prototypeBindingPath=join(root,'state','identity-spike-held-binding.json');
    writeFileSync(prototypePacketPath,canonicalJson(identitySpike.packet),{mode:0o600});
    writeFileSync(prototypeBindingPath,canonicalJson(identitySpike.binding),{mode:0o600});
    t.diagnostic(JSON.stringify({schema_version:'are.owner-identity-spike-cost/v1', stage:'initial',
      original_rpc_bytes:reprojectedRpcBytes,spike_rpc_bytes:identitySpike.rpc_bytes,
      spike_inline_bytes:identitySpike.inline_bytes,max_inline_bytes:32768,
      complete_logical_items_restored:true,owner_item_count:identitySpike.owner_item_count,
      model_content_and_controls_not_removed:true,full_parent_retained:true,
      identity_fields:identitySpike.identity_fields,production_reader_accepts:false,authority_effect:'none'}));
    const subtrees = new Map();
    const inspectSubtrees = value => {if (value && typeof value === 'object') {
      const text = canonicalJson(value), size = Buffer.byteLength(text);
      if (size >= 32 && size <= 16384) {const id = digestValue(value), old = subtrees.get(id);
        subtrees.set(id, {bytes:size,count:(old?.count ?? 0)+1});}
      Object.values(value).forEach(inspectSubtrees);
    }};
    inspectSubtrees(diagnosticPacked.body);
    t.diagnostic(JSON.stringify({schema_version: 'are.compact-composition-cost-observation/v1',
      measurement_kind: 'pure-reprojection-of-retained-owner-material-not-native-dispatch',
      reprojected_rpc_bytes: reprojectedRpcBytes,
      physical_acceptance: reprojectedRpcBytes <= 32768, max_inline_bytes: 32768, authority_effect: 'none',
      compact_projection_bytes: diagnosticCompact.inline_bytes,
      escaped_projection_bytes: Buffer.byteLength(JSON.stringify(diagnosticCompact.message.params.additionalContext[PACKED_CONTEXT_KEY].value)),
      packed_fields: Object.fromEntries(Object.entries(diagnosticPacked).map(([key,value]) => [key, Buffer.byteLength(JSON.stringify(value))])),
      strings: diagnosticPacked.strings.length, keys: diagnosticPacked.keys.length, prefixes: diagnosticPacked.prefixes.length,
      root_fields: Object.fromEntries(Object.entries(rootFields).map(([key,value]) => [key,Buffer.byteLength(JSON.stringify(value))])),
      parent_fields: Object.fromEntries(Object.entries(encodedFields(rootFields.parent_plan)).map(([key,value]) => [key,Buffer.byteLength(JSON.stringify(value))])),
      semantic_fields: Object.fromEntries(Object.entries(encodedFields(rootFields.semantic_fragments)).map(([key,value]) => [key,Buffer.byteLength(JSON.stringify(value))])),
      repeated_encoded_subtrees_at_least_32_bytes: [...subtrees.values()].filter(row=>row.count>1)
        .sort((a,b)=>(b.bytes-12)*(b.count-1)-(a.bytes-12)*(a.count-1)).slice(0,12)}));
    assert.ok(state.context_delivery_binding.inline_bytes <= 32768);
    assert.equal(state.context_delivery_binding.inline_bytes, Buffer.byteLength(native.params.additionalContext[PACKED_CONTEXT_KEY].value));
    const cache = JSON.parse(native.params.additionalContext['cyberalchemy.are.cache-affinity'].value.split('\n')[1]);
    assert.equal(cache.included_items.representation, 'context-delivery-reference/v1');
    assert.equal(cache.plan_context.plan_context_digest, state.plan_context_digest);
    assert.equal(JSON.parse(native.params.additionalContext['cyberalchemy.are.context-basis'].value).included_items, undefined);
    const substituted = structuredClone(native), body = JSON.parse(substituted.params.additionalContext[PACKED_CONTEXT_KEY].value);
    body.context_envelope_digest = '0'.repeat(64);
    substituted.params.additionalContext[PACKED_CONTEXT_KEY].value = JSON.stringify(body);
    assert.throws(() => restorePackedContextMessage(substituted, state.context_delivery_binding, state.context_envelope, state.plan_context_digest));
    await instance.processServerMessage({jsonrpc: '2.0', id: 1, result: {turn: {id: 'composition248-turn'}}});
    instance.close(); instance = null; intake.close(); intake = null;
    create();
    assert.deepEqual(instance.inspectState().active_semantic_turn_ids, ['composition248-turn']);
    const recoveredSourceState=records().find(row=>row.value.event_kind==='semantic-turn-state-prepared').value.content.state;
    const replayedPrototype=restoreIdentitySpike(JSON.parse(readFileSync(prototypePacketPath,'utf8')),
      JSON.parse(readFileSync(prototypeBindingPath,'utf8')),recoveredSourceState.context_envelope,state.context_envelope.digest);
    assert.deepEqual(replayedPrototype.selected_context_items,state.context_envelope.value.included_items);
    assert.deepEqual(replayedPrototype.parent_plan,identitySpike.restored.parent_plan);
    const message = {jsonrpc: '2.0', method: 'turn/completed', params: {threadId: thread, turn: {id: 'composition248-turn', status: 'completed'}}};
    const completion = await instance.processServerMessage(message);
    const semantic = completion.to_client.find(row => row.method === 'cyberalchemy/semantic');
    assert.equal(semantic?.params.disposition, 'evaluated', JSON.stringify(completion));
    assert.equal(semanticCalls, 1);
    assert.deepEqual(instance.inspectState().active_semantic_turn_ids, []);
    await instance.processServerMessage(message);
    assert.equal(semanticCalls, 1, 'A duplicate completion cannot call the provider again.');
    const planEvents = records().filter(row => row.value.event_kind === 'plan-context-recorded');
    assert.deepEqual(planEvents[0].value.content.feature_obligations, selectedPlan.feature_obligations);
    const status = await instance.processClientMessage({jsonrpc: '2.0', id: 'observe', method: 'cyberalchemy/learning/status', params: {}});
    assert.equal(status.to_client[0].result.mode, 'observe');
    assert.equal(status.to_client[0].result.lesson_application_enabled, false);
    const next = await startTurn(2, 'do next', 'define');
    assert.equal(next.to_server.length, 1, JSON.stringify(next.to_client));
    const nextState = records().filter(row => row.value.event_kind === 'semantic-turn-state-prepared').at(-1).value.content.state;
    assert.notEqual(nextState.context_delivery_binding.projection_digest, state.context_delivery_binding.projection_digest);
    assert.notEqual(nextState.context_envelope_digest, state.context_envelope_digest);
    const nextNative = restoreNativeContextMessage(next.to_server[0]);
    assert.throws(() => restorePackedContextMessage(nextNative, state.context_delivery_binding, state.context_envelope, state.plan_context_digest));
    const nextRestored = restorePackedContextMessage(nextNative, nextState.context_delivery_binding, nextState.context_envelope, nextState.plan_context_digest);
    assert.deepEqual(nextRestored.plan.feature_obligations, selectedPlan.feature_obligations);
    const nextIdentitySpike = measureIdentitySpike(compactOwnerReprojection(nextRestored.message, nextState, nextRestored.plan), nextState.context_envelope);
    assert.ok(nextIdentitySpike.rpc_bytes<=32768,'Continued complete RPC must fit after fsync restart and semantic completion.');
    for (const field of ['feature_obligations','unresolved_decisions','source_refs'])
      assert.deepEqual(nextIdentitySpike.restored.parent_plan[field], selectedPlan[field]);
    assert.throws(()=>restoreIdentitySpike(identitySpike.packet,identitySpike.binding,nextState.context_envelope,state.context_envelope.digest));
    assert.throws(()=>restoreIdentitySpike(nextIdentitySpike.packet,nextIdentitySpike.binding,state.context_envelope,nextState.context_envelope.digest));
    t.diagnostic(JSON.stringify({schema_version:'are.owner-identity-spike-cost/v1',stage:'continued-after-fsync-semantic-completion',
      spike_rpc_bytes:nextIdentitySpike.rpc_bytes,spike_inline_bytes:nextIdentitySpike.inline_bytes,
      max_inline_bytes:32768,complete_logical_items_restored:true,owner_item_count:nextIdentitySpike.owner_item_count,
      full_parent_retained:true,production_reader_accepts:false,actual_native_model_entries:0,authority_effect:'none'}));
    assert.equal(semanticCalls, 1, 'A newly prepared turn is not a completed semantic call.');
    assert.equal(verifyReasoningStateLog(runtimeProfile.reasoning_state.log_path,
      {expected_ledger_id: runtimeProfile.reasoning_state.ledger_id}).ok, true);
    console.log(JSON.stringify({composition:'offline-packed-source-only', packed_bytes:state.context_delivery_binding.inline_bytes,
      budget_scope:'selected-items-parent-and-semantic-delivery-projection',
      native_rpc_bytes:Buffer.byteLength(JSON.stringify(first.to_server[0]), 'utf8'),
      retained_obligations:35,retained_decisions:11,retained_sources:12,semantic_fixture_calls:semanticCalls,
      successor_packed_bytes:nextState.context_delivery_binding.inline_bytes,
      successor_rpc_bytes:Buffer.byteLength(JSON.stringify(next.to_server[0]), 'utf8'),
      actual_model_entries:0,qualification:'unqualified',evolution_signal_records:intake.inspect().record_count}));
    return;
  }
  const first = await tryTurn(1, 'Define a bounded reasoning epoch.', 'define');
  assert.equal(intentCalls, 1, 'Observe still invokes the explicitly supplied interpreter.');
  assert.equal(intake.inspect().record_count, 0);
  instance.close(); instance = null; intake.close(); intake = null;
  create();
  const restored = await instance.processClientMessage({jsonrpc: '2.0', id: 'get-intent',
    method: 'cyberalchemy/intent/get', params: {threadId: thread}});
  assert.ok(restored.to_client[0].error.data.reason_codes.includes('intent.contract-not-found'),
    'Refused preparation must not publish an intent as dispatched work.');
  assert.equal(intake.inspect().record_count, 0);
  const status = await instance.processClientMessage({jsonrpc: '2.0', id: 'status', method: 'cyberalchemy/learning/status', params: {}});
  assert.equal(status.to_client[0].result.mode, 'observe'); assert.equal(status.to_client[0].result.lesson_application_enabled, false);
  const observation = instance.observeReasoningThreads()[0];
  assert.equal(observation.plan_obligation_count, 35); assert.equal(observation.plan_open_decision_count, 11);
  assert.equal(observation.phase, 'retained-state'); assert.equal(observation.reasoning_epoch_digest, null);
  const events = readFileSync(runtimeProfile.reasoning_state.log_path, 'utf8').trim().split('\n').map(JSON.parse)
    .filter(row => row.record_kind === 'reasoning-state-event');
  const planEvents = events.filter(row => row.value.event_kind === 'plan-context-recorded');
  assert.equal(planEvents.length, 1);
  assert.deepEqual(planEvents[0].value.content.feature_obligations, selectedPlan.feature_obligations);
  assert.deepEqual(planEvents[0].value.content.unresolved_decisions, selectedPlan.unresolved_decisions);
  assert.deepEqual(planEvents[0].value.content.source_refs, selectedPlan.source_refs);
  assert.equal(events.some(row => row.value.event_kind === 'dispatch-materialized'), false);
  const continuity = events.find(row => row.value.event_kind === 'objective-transition-resolved').value.content.requirement_continuity;
  const retainedRequirements = getRequirementContinuitySnapshots(continuity).flatMap(snapshot => snapshot.requirements);
  assert.deepEqual(retainedRequirements.slice().sort(), selectedPlan.feature_obligations.map(row => row.summary).sort());
  assert.equal(correctionCalls, 0);
  console.log(JSON.stringify({composition:'offline-source-only',shared_budget:first,
    retained_obligations:35,retained_decisions:11,retained_sources:12,
    actual_model_entries:0,full_feature_journey:'blocked-not-qualified'}));
  assert.equal(verifyReasoningStateLog(runtimeProfile.reasoning_state.log_path,
    {expected_ledger_id: runtimeProfile.reasoning_state.ledger_id}).ok, true);
});
