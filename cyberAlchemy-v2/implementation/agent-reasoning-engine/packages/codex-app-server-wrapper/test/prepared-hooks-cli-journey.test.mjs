import assert from 'node:assert/strict';
import test from 'node:test';
import {spawn,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtempSync, readFileSync, rmSync,existsSync} from 'node:fs';
import {PREPARED_CANARY_RAW_REQUEST,preparedCanaryInitialInput,preparedCanaryEnvironment,preparedCanaryManagedArgs,requirePreparedHookCompletion,requirePreparedProviderEntry,
  requirePreparedPlanCheckpoint,closePreparedCanaryManager,runPreparedHooksCliJourney,observePreparedAcknowledgementFrontier,
  trackPreparedCanaryManager,preparedCanaryCleanupObservation,observePreparedLinuxProcesses,MAX_PREPARED_OBSERVED_PROCESSES} from '../scripts/prepared-hooks-cli-journey.mjs';
import {digestValue} from '../src/canonical.mjs';
import {parseManagedSessionArgs} from '../bin/are-managed-session.mjs';
import {managedHookSelection} from '../src/managed-hook-selection.mjs';
import {createMemoryReasoningStateSink,createReasoningStateLedger,appendReasoningPlanContext} from '../../reasoning-state-runtime/index.mjs';
import {createManagedPlanContextProvider,loadManagedPlanSelection} from '../src/managed-plan-context.mjs';
import {resolveObjectiveTransition} from '../../request-intent-runtime/index.mjs';
import {createModulePort} from '../../module-port/index.mjs';
import {createSemanticTextFacade,semanticTextOutputValidators} from '../../module-port/semantic-text.mjs';
import {createNativeSemanticAdapter} from '../../module-port/native-semantic-adapter.mjs';
import {createWindowsClientRecoveryState, verifyAcknowledgedRecoveryRecord,verifyOriginAssociatedRecoveryRecord} from '../src/windows-client-recovery-state.mjs';
import {materializeCompletedObjectiveOrigin} from '../src/completed-objective-origin.mjs';
import {createWindowsClientHost} from '../src/windows-client-host.mjs';
import {materializeNativeAcknowledgement} from '../src/native-acknowledgement-contract.mjs';
import {GATEWAY_CONNECTED_SCHEMA} from '../src/gateway.mjs';
import {sha256HexText} from '../src/canonical.mjs';
import {stagedContinuationPacket, retainedContinuationBinding} from '../src/client-continuation-state.mjs';
import {decide} from '../../../src/decision-cli.mjs';
import {preparedPromptPairSchedule,preparedPromptStage,preparedOwnerTextCanarySelection} from '../scripts/prepared-hooks-cli-journey.mjs';
import {PREPARED_HOOK_FAULT_CASES} from '../scripts/prepared-hook-faults.mjs';

test('complementary repeated-empty schedule preserves four-entry bound and keeps original tuple distinct',()=>{
  assert.deepEqual(preparedPromptPairSchedule(),{maximum_local_fixture_responses:4,post_held_pair:true,
    post_repeated_empty_pair:false,entries_before_repeated_cycles:4});
  assert.deepEqual(preparedPromptPairSchedule(true),{maximum_local_fixture_responses:4,post_held_pair:false,
    post_repeated_empty_pair:true,entries_before_repeated_cycles:2});
  for(const value of [null,'true',1,{},[]])assert.throws(()=>preparedPromptPairSchedule(value),/schedule-invalid/);
  assert.equal(Object.isFrozen(preparedPromptPairSchedule(true)),true);
});
test('prepared prompt stage labels distinguish actual repeated-empty first-send from fresh/post-held prompts',()=>{
  for(const [key,phase,kind] of [['prepared-initial:x','fresh','initial'],
    ['prepared-recovered-initial:x:continued','after-held-recovery','continued'],
    ['prepared-repeated-empty-initial:x','after-repeated-empty-rejoin','initial'],
    ['prepared-repeated-empty-initial:x:continued','after-repeated-empty-rejoin','continued']])
    assert.deepEqual(preparedPromptStage(key),{phase,kind});
  assert.throws(()=>preparedPromptStage(undefined),/stage-invalid/);
});

const ACK_MODE = Object.freeze({acknowledged_admission: true}), hash = char => char.repeat(64), epoch = hash('9');
function privateJourneyFixture(t, {retiring = false,origins=false} = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'are-ack-journey-')), path = join(directory, 'state.json');
  const state = createWindowsClientRecoveryState({path, consumer_id: 'codex:human-chat', acknowledgement_phase: true,
    ...(retiring?{retirement_phase:true,read_turn_rejection:async()=>null}:{}),
    ...(origins?{origin_association_phase:true,read_completed_objective:query=>completedOrigin(query),evaluate_source_route:source=>decide('route',source)}:{}),
    require_admission_rendezvous: true, connection_epoch_digest: epoch, assert_connection_current: () => true});
  t.after(() => {state.close(); rmSync(directory, {recursive: true, force: true});});
  state.bind_gateway({schema_version: GATEWAY_CONNECTED_SCHEMA, ok: true, consumer_id: 'codex:human-chat', resumed: false,
    continuity: {resume_token: 'private-journey', resume_token_digest: digestValue('private-journey')}});
  state.record_thread('owned');
  const read = () => JSON.parse(readFileSync(path, 'utf8'));
  let initialRaw=PREPARED_CANARY_RAW_REQUEST;
  function proof(intent, nativeId) {
    const material = {schema_version: 'are.codex-model-entry-receipt/v1', source: 'direct',
      thread_ref: `backend-thread:${digestValue(intent.thread_id)}`, request_binding_digest: intent.request_binding_digest,
      route_id: 'CA2-ROUTE-IMPLEMENT', plan_context_digest: null, authority_effect: 'none'};
    for (const key of ['forwarded_message_digest','objective_resolution_digest','objective_state_digest','objective_id_digest',
      'requirement_continuity_digest','route_decision_digest','context_envelope_digest','semantic_state_digest','reasoning_checkpoint_digest']) material[key] = hash('e');
    if(origins)material.objective_id_digest=digestValue('native-objective');
    const receipt = {...material, receipt_digest: digestValue(material)}, observation = {kind: 'turn-start-accepted',
      thread_ref: receipt.thread_ref, turn_ref: digestValue(nativeId), request_key_digest: digestValue(intent.request_key),
      request_digest: intent.request_binding_digest, response_digest: hash('f')};
    return materializeNativeAcknowledgement({thread_id: intent.thread_id, request_key: intent.request_key, native_turn_id: nativeId,
      request_binding_digest: intent.request_binding_digest, prompt_sha256: intent.text_digest, connection_epoch_digest: epoch,
      model_entry_receipt: receipt, host_observation: {...observation, observation_digest: digestValue(observation)}});
  }
  function initial(raw = PREPARED_CANARY_RAW_REQUEST, key = 'initial') {
    initialRaw=raw;
    const intent = {schema_version: 'are.codex-client-pending-turn/v3', thread_id: 'owned', request_key: key,
      text_digest: sha256HexText(raw), request_binding_digest: digestValue({raw, key}), cwd: directory,
      created_at: '2026-10-12T00:00:00Z', prompt_admission: null};
    state.record_turn_intent(intent); const window = state.begin_admission_window(intent), ack = proof(intent, 'native-initial');
    const admission = {native_turn_id: ack.native_turn_id, event_digest: hash('c'), prepared_evidence_digest: hash('d'),
      model_entry_receipt_digest: ack.model_entry_receipt.receipt_digest, status: 'consumed'};
    return {intent, window, ack, consume: () => state.consume_pending_prompt(intent, admission),
      acknowledge: () => state.record_native_acknowledgement(intent, ack),
      settle: () => state.settle_turn_intent(intent, ack.native_turn_id, intent.request_binding_digest)};
  }
  const scope = {objective_kind: 'implement', requested_effects: ['implementation'], target_refs: ['ARE-five-milestone-finishing-integration'],
    constraints: ['Preserve all35 obligations and11 decisions; offline tests only']};
  let h;
  function sourceForOrigin(accepted) {
    const request={raw_request:initialRaw,...scope,evidence_refs:[],field_postures:{request_id:'inferred',raw_request:'explicit',objective_kind:'explicit',
      requested_effects:'explicit',target_refs:'explicit',constraints:'explicit',evidence_refs:'absent'}};
    return {schema_version:'are.cli-request/v1',session_id:`codex-origin:${digestValue({consumer_id:'codex:human-chat',
      thread_id:accepted.thread_id,request_key:accepted.request_key,request_binding_digest:accepted.request_binding_digest})}`,request_id:'original-request',request};
  }
  function completedOrigin(query) {
    const accepted=state.accepted_turn_results().find(row=>row.request_key===query.requestKey),source=sourceForOrigin(accepted),route=decide('route',source);
    return materializeCompletedObjectiveOrigin({thread_id:query.threadId,request_key:query.requestKey,turn_id:query.turnId,
      request_binding_digest:query.requestBindingDigest,prompt_sha256:query.promptSha256,native_objective_id:'native-objective',
      source_context:{schema_version:'are.request-context/v1',request_id:source.request_id,...source.request},model_entry_receipt:accepted.acknowledgement.model_entry_receipt,
      completion_frontier_digest:hash('a'),completion_checkpoint_digest:hash('b'),completion_message_digest:hash('c'),decision_profile_digest:route.receipt.decision_profile_digest});
  }
  function originate(plan, raw = PREPARED_CANARY_RAW_REQUEST) {
    const accepted=state.accepted_turn_results()[0];
    const source = origins?sourceForOrigin(accepted):{schema_version: 'are.cli-request/v1', session_id: 'original-private-journey', request_id: 'original-request', request: {raw_request: raw,
      ...scope, field_postures: {request_id: 'inferred', raw_request: 'explicit', objective_kind: 'explicit', requested_effects: 'explicit',
        target_refs: 'explicit', constraints: 'explicit', evidence_refs: 'absent'}}};
    const route = decide('route', source); assert.equal(route.kind, 'direct');
    const result = decide('continue', {...source, previous_receipt: route.receipt, continuation: {completion: {completion_id: 'actual-native-done',
      status: 'completed', continuation_required: true, evidence_refs: ['offline-mock-completion']}, options: plan.options,
      next_action: {...plan.next_action, objective_id: 'native-objective'}}});
    h = result.result.handoff; assert.ok(h);
    if(origins) {
      const root=state.originating_state(),origin=completedOrigin({threadId:accepted.thread_id,requestKey:accepted.request_key,turnId:accepted.turn_id,
        requestBindingDigest:accepted.request_binding_digest,promptSha256:accepted.text_digest});
      return state.retain_originating_continuation('owned',h,{record_digest:root.record_digest,accepted_turn_digest:digestValue(accepted),
        request_key:accepted.request_key,origin_digest:origin.origin_digest},()=>{
          assert.equal(state.originating_state().record_digest,root.record_digest);
        }).then(()=>({kind:'originated',completion_scope:'native-turn-only',handoff:h,origin_digest:origin.origin_digest}));
    }
    state.retain_continuation('owned', h);
    return {kind: 'originated', completion_scope: 'native-turn-only', handoff: h};
  }
  function continued(raw = 'continue', key = 'initial:continued') {
    const row = state.continuation_entries().find(entry => entry.status === 'active'), packet = stagedContinuationPacket(row);
    const reference = {schema_version: 'are.continuation-dispatch-reference/v1', input_digest: packet.input_digest,
      entry_digest: packet.entry_digest, handoff_digest: row.handoff.handoff_digest,
      semantic_binding_digest: retainedContinuationBinding(row).binding_digest};
    const intent = {schema_version: 'are.codex-client-pending-turn/v4', thread_id: 'owned', request_key: key,
      text_digest: sha256HexText(raw), request_binding_digest: digestValue({raw, key}), cwd: directory,
      created_at: '2026-10-12T00:00:00Z', continuation_dispatch: reference};
    state.record_turn_intent(intent); const window = state.begin_admission_window(intent), ack = proof(intent, 'native-continued');
    const admission = {native_turn_id: ack.native_turn_id, event_digest: hash('c'), binding_digest: reference.semantic_binding_digest,
      dispatch_proof: {...reference, schema_version: 'are.continuation-dispatch-proof/v1', request_binding_digest: intent.request_binding_digest,
        prepared_evidence_digest: hash('d'), model_entry_receipt_digest: ack.model_entry_receipt.receipt_digest}};
    return {intent, window, ack, consume: () => state.consume_continuation('owned', row.handoff.handoff_digest, admission),
      acknowledge: () => state.record_native_acknowledgement(intent, ack),
      settle: () => state.settle_turn_intent(intent, ack.native_turn_id, intent.request_binding_digest),
      terminal: () => state.settle_continuation_terminal('owned', row.handoff.handoff_digest,
        {event_digest: hash('c'), status: 'completed', decision_digest: hash('d'), successor_handoff_digest: null}, null)};
  }
  function stage(raw = 'continue') {
    state.stage_continuation_reply('owned', h.handoff_digest, {cwd: directory, raw_reply: raw, reply_request_id: 'next:reply',
      continuation_plan: null, semantic_assessment: {schema_version: 'are.semantic-continuation-assessment/v1', session_id: h.session_id,
        reply_request_id: 'next:reply', reply_sha256: sha256HexText(raw), handoff_digest: h.handoff_digest,
        decision: 'continue', scope_changed: false, assessment_source: 'caller-semantic'}});
  }
  return {state, directory, read, initial, continued, originate, stage, scope};
}

for (const hookFirst of [true, false]) test(`explicit ACK provider readers inspect actual private pending and accepted phases (${hookFirst ? 'hook-first' : 'ACK-first'})`, t => {
  const f = privateJourneyFixture(t), first = f.initial();
  assert.throws(() => requirePreparedProviderEntry(f.read(), 'owned', 1, ACK_MODE), /initial-consumption/);
  if (!hookFirst) first.acknowledge(); first.consume();
  assert.equal(requirePreparedProviderEntry(f.read(), 'owned', 1, ACK_MODE).private_consumption_observed, true);
  if (hookFirst) first.acknowledge(); first.settle();
  assert.equal(requirePreparedProviderEntry(f.read(), 'owned', 1, ACK_MODE).private_consumption_observed, true);
  assert.throws(() => requirePreparedProviderEntry(f.read(), 'owned', 1), /initial-prepared-owner/);
  f.originate({options: [{option_id: 'next', route_id: 'CA2-ROUTE-IMPLEMENT', effect_classes: ['implementation'], reversible: true, owner_gate_ref: 'user:fixture'}],
    next_action: {action_id: 'next', description: 'Continue full plan', scope: f.scope, authorization_ref: 'user:fixture'}}); f.stage();
  const second = f.continued(); if (!hookFirst) second.acknowledge(); second.consume();
  assert.equal(requirePreparedProviderEntry(f.read(), 'owned', 2, ACK_MODE).private_consumption_observed, true);
  if (hookFirst) second.acknowledge(); second.settle();
  assert.equal(requirePreparedProviderEntry(f.read(), 'owned', 2, ACK_MODE).private_consumption_observed, true);
  assert.throws(() => requirePreparedProviderEntry(f.read(), 'owned', 2), /continuation-prepared-owner/);
  const record = f.read(), reseal = value => {const {record_digest, ...material} = value; return {...material, record_digest: digestValue(material)};};
  const oversized = {...record, consumer_id: 'c'.repeat(256 * 1024)};
  assert.equal(verifyAcknowledgedRecoveryRecord(reseal(oversized)), false, 'the shared private verifier enforces its physical record cap');
  for (const mutate of [row => {row.extra = 'refuse';}, row => {row.schema_version = 'are.codex-windows-client-recovery/v8';},
    row => {row.consumer_id = 'codex:foreign-client';},
    row => {row.thread_ids.push(...Array.from({length: 1800}, (_, i) => `oversized-${i}-${'x'.repeat(200)}`));},
    row => {row.last_turn_result.schema_version = 'are.codex-client-accepted-turn/v4';}, row => {delete row.last_turn_result.acknowledgement;},
    row => {row.last_turn_result.acknowledgement.extra = 'refuse';}, row => {row.accepted_turns[0].acknowledgement.prompt_sha256 = hash('a');}]) {
    const altered = structuredClone(record); mutate(altered);
    assert.throws(() => requirePreparedProviderEntry(reseal(altered), 'owned', 2, ACK_MODE), /prepared-canary/);
  }
  const drift = structuredClone(record);
  const {acknowledgement_digest, ...material} = drift.last_turn_result.acknowledgement;
  const proof = {...material, connection_epoch_digest: hash('8')};
  drift.last_turn_result.acknowledgement = {...proof, acknowledgement_digest: digestValue(proof)};
  drift.accepted_turns[1] = drift.last_turn_result;
  const changedEpoch = reseal(drift); assert.equal(verifyAcknowledgedRecoveryRecord(changedEpoch), true);
  assert.throws(() => requirePreparedProviderEntry(changedEpoch, 'owned', 2, ACK_MODE), /ack-epoch-mismatch/);
  assert.equal(requirePreparedProviderEntry(changedEpoch, 'owned', 2,
    {...ACK_MODE,continuation_epoch_digest:hash('8')}).private_consumption_observed,true);
  assert.throws(() => requirePreparedProviderEntry(changedEpoch, 'owned', 2,
    {...ACK_MODE,continuation_epoch_digest:hash('7')}), /ack-epoch-mismatch/);
  assert.throws(() => requirePreparedProviderEntry(changedEpoch, 'owned', 2,
    {...ACK_MODE,continuation_epoch_digest:'unverified'}), /current-epoch-invalid/);
});

for(const [retiring,origins,invalidateAtTerminal] of [[false,false,false],[true,false,false],[true,true,false],[true,true,true]])test(`selected ACK journey verifies actual private v5/v6 acceptance and unchanged epoch through terminal (retiring=${retiring},origins=${origins},invalidated=${invalidateAtTerminal})`, async t => {
  const f = privateJourneyFixture(t,{retiring,origins}), completions = {turn_status: 'completed', hook_events: ['userPromptSubmit','stop']
    .map(event_name => ({method: 'hook/completed', event_name, status: 'completed'}))};
  const api = async (method, path, body) => {
    if (path === 'api/turns') {
      const phase = f.state.continuation_entries().length ? f.continued(body.text, body.requestKey) : f.initial(body.text, body.requestKey);
      phase.acknowledge(); phase.consume(); phase.settle(); phase.terminal?.(); return {turn: {id: phase.ack.native_turn_id}};
    }
    if (path === 'api/continuation/originate') return f.originate(body.plan);
    if (path === 'api/continuation/reply') {f.stage(body.raw_reply); return {};}
    if (path === 'api/continuation/status') return {entries: [{status: 'consumed', terminal_status: 'completed'}]};
    throw Error('Unexpected mock API');
  };
  let reads=0;
  const journey=runPreparedHooksCliJourney({api, wait_completed: async () => completions, read_private: async () => {
    if(++reads===3 && invalidateAtTerminal)f.state.invalidate_pending_prompt('owned','native-initial');return f.read();
  },
    thread_id: 'owned', cwd: f.directory, raw_request: PREPARED_CANARY_RAW_REQUEST, semantic_anchor: f.scope,
    request_key: 'initial', action_id: 'next', authorization_ref: 'user:fixture', acknowledged_admission: true, retiring_admission:retiring,origin_associations:origins});
  if(invalidateAtTerminal){await assert.rejects(journey,/origin-current-acceptance-required/);assert.equal(verifyOriginAssociatedRecoveryRecord(f.read()),true);return;}
  const result=await journey;
  assert.equal(result.ok, true); assert.equal(result.private_terminal_verified, true);
  assert.equal(f.read().accepted_turns.length, 2); assert.equal(f.read().pending_acknowledgement, null);
  assert.equal(f.read().continuation_handoffs.length, 1);
  if(origins) {
    assert.equal(result.schema_version,'are.prepared-hooks-cli-journey/v2');assert.equal(result.source_origin_verified,true);
    assert.equal(result.origin_association_digest,f.read().source_origins[0].association_digest);
    assert.equal(verifyOriginAssociatedRecoveryRecord(f.read()),true);
  }else assert.equal(result.schema_version,'are.prepared-hooks-cli-journey/v1');
});

for(const hookFirst of [true,false])test(`v11 provider reader requires exact original link only after origination (${hookFirst?'hook-first':'ACK-first'})`,async t=>{
  const mode={acknowledged_admission:true,retiring_admission:true,origin_associations:true},f=privateJourneyFixture(t,{retiring:true,origins:true}),first=f.initial();
  if(!hookFirst)first.acknowledge();first.consume();
  const initial=requirePreparedProviderEntry(f.read(),'owned',1,mode);assert.equal(initial.source_origin_verified,false);assert.equal(initial.origin_association_digest,null);
  assert.deepEqual(f.read().source_origins,[]);if(hookFirst)first.acknowledge();first.settle();
  await f.originate({options:[{option_id:'next',route_id:'CA2-ROUTE-IMPLEMENT',effect_classes:['implementation'],reversible:true,owner_gate_ref:'fixture'}],
    next_action:{action_id:'next',description:'Continue original scope',scope:f.scope,authorization_ref:'fixture'}});
  f.stage();const continued=f.continued();if(!hookFirst)continued.acknowledge();continued.consume();
  assert.equal(requirePreparedProviderEntry(f.read(),'owned',2,mode).source_origin_verified,true);
  if(hookFirst)continued.acknowledge();continued.settle();
  assert.equal(requirePreparedProviderEntry(f.read(),'owned',2,mode).origin_association_digest,f.read().source_origins[0].association_digest);
  const root=f.read(),reseal=r=>{const {record_digest,...material}=r;return {...material,record_digest:digestValue(material)};};
  const missing=reseal({...root,source_origins:[]});assert.equal(verifyOriginAssociatedRecoveryRecord(missing),true);
  assert.throws(()=>requirePreparedProviderEntry(missing,'owned',2,mode),/exact-source-origin-required/);
  for(const field of ['handoff_digest','accepted_turn_digest','source_receipt_digest','origin_digest']) {
    const changed=structuredClone(root),{association_digest,...row}=changed.source_origins[0];row[field]=hash('0');
    changed.source_origins[0]={...row,association_digest:digestValue(row)};
    assert.throws(()=>requirePreparedProviderEntry(reseal(changed),'owned',2,mode),/closed-v11/);
  }
  assert.throws(()=>requirePreparedProviderEntry(root,'owned',2,{acknowledged_admission:true,retiring_admission:true}),/closed-v10/);
  const {source_origins,record_digest,...material}=root,downgraded=reseal({...material,schema_version:'are.codex-windows-client-recovery/v10'});
  assert.throws(()=>requirePreparedProviderEntry(downgraded,'owned',2,mode),/closed-v11/);
  let gets=0;const getter={...root};Object.defineProperty(getter,'pending_turn',{get(){gets++;throw Error('do not execute');}});
  assert.throws(()=>requirePreparedProviderEntry(getter,'owned',2,mode),/closed-v11/);assert.equal(gets,0);
  f.state.invalidate_pending_prompt('owned','native-initial');assert.equal(verifyOriginAssociatedRecoveryRecord(f.read()),true);
  assert.throws(()=>requirePreparedProviderEntry(f.read(),'owned',2,mode),/origin-current-acceptance-required/);
});

test('v11 selection carries one explicit canary flag through parser/selector and rejects widening or mistyped modes',()=>{
  const mode={acknowledged_admission:true,retiring_admission:true,origin_associations:true};
  const args=preparedCanaryManagedArgs('/private/home','/private/full-plan',mode);
  assert.equal(args.filter(x=>x==='--hook-origin-associations').length,1);
  const parsed=parseManagedSessionArgs(['--repository-root','/fixture','--state-dir','/private/state','--codex-command','/fixture/codex',
    '--config','/fixture/profile','--hook-bridge','--require-mcp-hook-relay',...args]);assert.equal(parsed.hook_origin_associations,true);
  const selected=managedHookSelection({stateDir:'/private/state',hookBridge:true,requireMcpHookRelay:true,hookContinuationState:true,
    bindHookFileChanges:false,hookPreparedPrompts:true,hookAcknowledgedPrompts:true,hookRetireRejectedTurns:true,hookOriginAssociations:parsed.hook_origin_associations});
  assert.equal(selected.client_args.filter(x=>x==='--hook-origin-associations').length,1);
  assert.equal(preparedCanaryManagedArgs('/private/home','/private/full-plan',{acknowledged_admission:true,retiring_admission:true}).includes('--hook-origin-associations'),false);
  for(const value of ['true',true])assert.throws(()=>preparedCanaryManagedArgs('/private/home','/private/full-plan',
    {acknowledged_admission:true,retiring_admission:false,origin_associations:value}),/origin-mode-invalid/);
});

test('host origin readiness refuses a requested flag without the actual bound v11 private owner',t=>{
  const v10=privateJourneyFixture(t,{retiring:true});
  assert.throws(()=>createWindowsClientHost({recovery_state:v10.state,require_prepared_prompts:true,
    require_acknowledged_prepared_prompts:true,require_turn_retirement:true,require_origin_associations:true}),/origin-association-owner-required/);
  assert.throws(()=>createWindowsClientHost({require_origin_associations:'true'}),/origin-association-mode-invalid/);
});

test('v10 canary/provider reader is explicitly selected and never accepts v9 or enables legacy defaults', t => {
  const mode={acknowledged_admission:true,retiring_admission:true};
  const f=privateJourneyFixture(t,{retiring:true}), phase=f.initial();phase.acknowledge();phase.consume();phase.settle();
  assert.equal(requirePreparedProviderEntry(f.read(),'owned',1,mode).private_consumption_observed,true);
  assert.throws(()=>requirePreparedProviderEntry(f.read(),'owned',1,ACK_MODE),/closed-v9/);
  const old=privateJourneyFixture(t), oldPhase=old.initial();oldPhase.acknowledge();oldPhase.consume();oldPhase.settle();
  assert.throws(()=>requirePreparedProviderEntry(old.read(),'owned',1,mode),/closed-v10/);
  const args=preparedCanaryManagedArgs('/private/home','/private/plan',mode);
  assert.ok(args.includes('--hook-retire-rejected-turns'));
  assert.ok(!preparedCanaryManagedArgs('/private/home','/private/plan',ACK_MODE).includes('--hook-retire-rejected-turns'));
  assert.throws(()=>preparedCanaryManagedArgs('/private/home','/private/plan',{retiring_admission:true}),/retirement-mode-invalid/);
  assert.throws(()=>requirePreparedProviderEntry(f.read(),'owned',1,{acknowledged_admission:true,retiring_admission:'true'}),/retirement-mode-invalid/);
});

test('explicit acknowledged native args select actual shared flags and cannot widen legacy defaults', () => {
  const args = preparedCanaryManagedArgs('/private/home', '/private/full-plan.json', ACK_MODE);
  const parsed = parseManagedSessionArgs(['--repository-root',tmpdir(),'--state-dir',tmpdir(),'--codex-command','/fixture/codex',
    '--config','/fixture/profile.json','--hook-bridge','--require-mcp-hook-relay', ...args]);
  assert.equal(parsed.hook_acknowledged_prompts, true); assert.equal(parsed.hook_compact_context, true);
  assert.equal(parsed.startup_timeout_ms,180000);
  const selection = managedHookSelection({stateDir: tmpdir(), hookBridge: true, requireMcpHookRelay: true,
    hookContinuationState: true, hookPreparedPrompts: true, hookAcknowledgedPrompts: parsed.hook_acknowledged_prompts,
    hookCompactContext: parsed.hook_compact_context, bindHookFileChanges: false});
  assert.ok(selection.gateway_args.includes('--allow-acknowledged-prepared-prompts'));
  assert.ok(selection.gateway_args.includes('--allow-compact-prepared-context'));
  assert.ok(selection.client_args.includes('--hook-acknowledged-prompts'));
  assert.ok(!preparedCanaryManagedArgs('/private/home','/private/full-plan.json').includes('--hook-acknowledged-prompts'));
  assert.ok(!preparedCanaryManagedArgs('/private/home','/private/full-plan.json').includes('--startup-timeout-ms'));
  assert.throws(() => preparedCanaryManagedArgs('/private/home','/private/full-plan.json',{acknowledged_admission: 'true'}), /ack-mode-invalid/);
});

test('owner-text native tuple selection is explicit, Linux-only and cannot widen the old or recovery/fault tuples',()=>{
  const args=['--prepared-owner-text-hooks-cli','--origin-associations','--history-recovery'];
  assert.equal(preparedOwnerTextCanarySelection(args,'linux'),true);
  assert.equal(preparedOwnerTextCanarySelection([],'linux'),false);
  assert.equal(preparedOwnerTextCanarySelection(['--prepared-hooks-cli',...args.slice(1)],'linux'),false);
  for(const platform of ['win32','darwin'])assert.throws(()=>preparedOwnerTextCanarySelection(args,platform),/exact-selection/);
  for(const changed of [args.slice(0,1),args.slice(0,2),[...args,'--restart-recovery'],
    [args[1],args[0],args[2]],[...args,args[0]],['--prepared-hook-fault=ack',...args],
    ['--prepared-source-composition',...args],['--managed-session-ui-observe',...args]])
    assert.throws(()=>preparedOwnerTextCanarySelection(changed,'linux'),/exact-selection/);
  for(const changed of [null,{},[1]])assert.throws(()=>preparedOwnerTextCanarySelection(changed,'linux'),/selection-invalid/);
});

test('owner-text acceptance arguments explicitly join the real parser and gateway selection without changing defaults',()=>{
  const old=preparedCanaryManagedArgs('/private/home','/private/plan',ACK_MODE);
  assert.equal(old.includes('--hook-owner-text-context'),false);
  assert.deepEqual(preparedCanaryManagedArgs('/private/home','/private/plan',
    {...ACK_MODE,owner_text_context:false}),old);
  const args=preparedCanaryManagedArgs('/private/home','/private/plan',
    {...ACK_MODE,owner_text_context:true});
  assert.deepEqual(args.filter(arg=>arg!=='--hook-owner-text-context'),old);
  assert.equal(args.filter(arg=>arg==='--hook-owner-text-context').length,1);
  const parsed=parseManagedSessionArgs(['--repository-root','/fixture','--state-dir','/private/state',
    '--codex-command','/fixture/codex','--config','/fixture/profile','--hook-bridge','--require-mcp-hook-relay',...args]);
  assert.equal(parsed.hook_owner_text_context,true);
  const selected=managedHookSelection({stateDir:'/private/state',hookBridge:true,requireMcpHookRelay:true,
    hookContinuationState:true,hookPreparedPrompts:true,hookAcknowledgedPrompts:parsed.hook_acknowledged_prompts,
    hookCompactContext:parsed.hook_compact_context,hookOwnerTextContext:parsed.hook_owner_text_context,bindHookFileChanges:false});
  assert.equal(selected.gateway_args.filter(arg=>arg==='--allow-owner-text-context').length,1);
  assert.equal(selected.client_args.includes('--hook-owner-text-context'),false);
  for(const value of [true,'true',1,null])assert.throws(()=>preparedCanaryManagedArgs('/private/home','/private/plan',
    {owner_text_context:value}),/owner-text-mode-invalid/);
  for(const value of ['true',1,null])assert.throws(()=>preparedCanaryManagedArgs('/private/home','/private/plan',
    {...ACK_MODE,owner_text_context:value}),/owner-text-mode-invalid/);
});

test('exact native fixture prompt passes real objective referent guard without provider or policy bypass',async()=>{
  const semanticText=createSemanticTextFacade(createModulePort({adapters:[createNativeSemanticAdapter()],
    output_validators:semanticTextOutputValidators}),{consumer_id:'request-intent-runtime'});
  const resolve=request=>resolveObjectiveTransition({consumer_ref:'disposable-native-fixture',scope_ref:'complete-ARE-finishing',
    request_ref:'fixture-original-request',request},null,semanticText);
  const rejected=await resolve(PREPARED_CANARY_RAW_REQUEST.replace('the disposable fixture','this disposable fixture'));
  assert.equal(rejected.disposition,'ask');assert.deepEqual(rejected.reason_codes,['objective.description-referent-unresolved']);
  const admitted=await resolve(PREPARED_CANARY_RAW_REQUEST);
  assert.equal(admitted.disposition,'resolved');assert.equal(admitted.transition,'new');assert.equal(admitted.provider_calls,0);
  assert.equal(admitted.next_state.active_objective.description,PREPARED_CANARY_RAW_REQUEST);
});
test('native and offline source checks use one complete original canary input, never a citation-only seed',()=>{
  const selected={feature_obligations:Array.from({length:35},(_,i)=>({summary:`Original ${i}: café 🌿`})),
    unresolved_decisions:Array(11).fill({}),source_refs:Array(12).fill({})};
  const input=preparedCanaryInitialInput(selected);
  assert.equal(input.raw_request,PREPARED_CANARY_RAW_REQUEST); assert.deepEqual(input.requirements,selected.feature_obligations.map(row=>row.summary).sort());
  assert.deepEqual(input.semantic_anchor.target_refs,['ARE-five-milestone-finishing-integration']);
  assert.equal(Object.isFrozen(input.requirements),true);
  for(const field of ['feature_obligations','unresolved_decisions','source_refs'])
    assert.throws(()=>preparedCanaryInitialInput({...selected,[field]:selected[field].slice(1)}),/full-/);
  assert.throws(()=>preparedCanaryInitialInput({...selected,feature_obligations:Array(35).fill({summary:'Repeated'})}),/full-seed-invalid/);
});
test('failure observation binds exact durable native acknowledgement, never native hook/model success',()=>{
  const pending={schema_version:'are.codex-client-pending-turn/v3',thread_id:'owned-native',request_key:'original',
    request_binding_digest:'a'.repeat(64),prompt_admission:null};
  const material={kind:'turn-start-accepted',thread_ref:`backend-thread:${digestValue(pending.thread_id)}`,
    turn_ref:digestValue('actual-native'),request_key_digest:digestValue(pending.request_key),request_digest:pending.request_binding_digest,response_digest:'c'.repeat(64)};
  const event={event_kind:'host-observation',content:{observation:{...material,observation_digest:digestValue(material)}}};
  const record={pending_turn:pending},result=observePreparedAcknowledgementFrontier(record,[event]);
  assert.equal(result.acknowledgement_without_consumption,true);assert.equal(result.exact_acknowledgement_observed,true);
  assert.equal(result.native_hook_execution_verified,false);assert.equal(result.native_model_entry_verified,false);
  for(const events of [[],[event,event],[{...event,content:{observation:{...event.content.observation,request_digest:'d'.repeat(64)}}}],
    [{...event,content:{observation:{...event.content.observation,thread_ref:'foreign'}}}]])
    assert.equal(observePreparedAcknowledgementFrontier(record,events).acknowledgement_without_consumption,false);
  assert.equal(observePreparedAcknowledgementFrontier({...record,pending_turn:{...pending,prompt_admission:{status:'consumed',native_turn_id:'actual-native'}}},[event])
    .acknowledgement_without_consumption,false);
  const foreign=observePreparedAcknowledgementFrontier({...record,pending_turn:{...pending,prompt_admission:{status:'consumed',native_turn_id:'foreign-native'}}},[event]);
  assert.equal(foreign.durable_prompt_consumption_observed,true);assert.equal(foreign.consumption_matches_acknowledgement,false);
  assert.equal(foreign.acknowledgement_without_consumption,true);
  const hookFirst=observePreparedAcknowledgementFrontier({...record,pending_turn:{...pending,prompt_admission:{status:'consumed',native_turn_id:'actual-native'}}},[]);
  assert.equal(hookFirst.durable_prompt_consumption_observed,true);assert.equal(hookFirst.acknowledgement_without_consumption,false);
  const reference={schema_version:'are.continuation-dispatch-reference/v1',input_digest:'d'.repeat(64),entry_digest:'e'.repeat(64),
    handoff_digest:'f'.repeat(64),semantic_binding_digest:'1'.repeat(64)};
  const proof={...reference,schema_version:'are.continuation-dispatch-proof/v1',request_binding_digest:pending.request_binding_digest,
    prepared_evidence_digest:'2'.repeat(64),model_entry_receipt_digest:'3'.repeat(64)};
  for(const native_turn_id of ['actual-native','foreign-native']) {
    const continued={pending_turn:{...pending,schema_version:'are.codex-client-pending-turn/v4',continuation_dispatch:reference},
      continuation_handoffs:[{thread_id:pending.thread_id,status:'consumed',terminal:null,admission:{native_turn_id,dispatch_proof:proof}}]};
    const observed=observePreparedAcknowledgementFrontier(continued,[event]);
    assert.equal(observed.durable_prompt_consumption_observed,true);
    assert.equal(observed.consumption_matches_acknowledgement,native_turn_id==='actual-native');
    assert.equal(observed.acknowledgement_without_consumption,native_turn_id!=='actual-native');
  }
  assert.equal(observePreparedAcknowledgementFrontier({pending_turn:null},[event]).prepared_intent_retained,false);
  assert.doesNotMatch(JSON.stringify(result),/owned-native|original|response_digest/);
});

test('prepared native canary does not inherit credentials, user homes or ARE overrides',()=>{
  assert.deepEqual(preparedCanaryEnvironment({PATH:'/bin',LANG:'C',OPENAI_API_KEY:'secret',ANTHROPIC_API_KEY:'secret',
    CODEX_HOME:'/real-codex',HOME:'/real-home',ARE_HOSTED_INPUT_ATTESTATION_KEY:'secret',ARE_GATEWAY_CONNECTION_TOKEN:'secret'},'/scratch','/scratch/codex'),
  {PATH:'/bin',LANG:'C',HOME:'/scratch',CODEX_HOME:'/scratch/codex',ARE_INTEGRATION_TEST_MODE:'1'});
});
test('terminal alone, blocked/failed/missing hook callbacks cannot pass prepared journey',()=>{
  const complete={turn_status:'completed',hook_events:['userPromptSubmit','stop'].map(event_name=>({method:'hook/completed',event_name,status:'completed'}))};
  assert.doesNotThrow(()=>requirePreparedHookCompletion(complete));
  for(const changed of [{...complete,turn_status:'failed'},{...complete,hook_events:[]},
    {...complete,hook_events:complete.hook_events.map(row=>({...row,status:'blocked'}))},
    {...complete,hook_events:complete.hook_events.slice(1)}])assert.throws(()=>requirePreparedHookCompletion(changed),/prepared-canary/);
});
test('driver refuses missing owners and invented original anchor before any API effect',async()=>{
  await assert.rejects(runPreparedHooksCliJourney({}),/dependencies-required/);
  let calls=0;
  await assert.rejects(runPreparedHooksCliJourney({api:()=>{calls++;},wait_completed:()=>{},read_private:()=>{},
    semantic_anchor:{objective_kind:'implement',authority_effect:'approved'}}),/original-anchor-required/);
  assert.equal(calls,0);
});

test('native canary selection reaches actual managed parser and shared strict client/gateway/relay selectors',()=>{
  const selected = parseManagedSessionArgs(['--repository-root',tmpdir(),'--state-dir',tmpdir(),'--codex-command','/fixture/codex',
    '--config','/fixture/profile.json','--hook-bridge','--require-mcp-hook-relay',...preparedCanaryManagedArgs(join(tmpdir(),'codex-home'),'/fixture/full35-plan.json')]);
  assert.equal(selected.hook_prepared_prompts,true); assert.equal(selected.hook_continuation_state,true);
  assert.equal(selected.require_restricted_host_profile,true); assert.equal(selected.require_objective_continuity,true);
  assert.equal(selected.plan_selection,'/fixture/full35-plan.json');
  const selection = managedHookSelection({stateDir:tmpdir(),hookBridge:selected.hook_bridge,requireMcpHookRelay:selected.require_mcp_hook_relay,
    hookContinuationState:selected.hook_continuation_state,hookPreparedPrompts:selected.hook_prepared_prompts,bindHookFileChanges:false});
  assert.deepEqual(selection.gateway_args,['--require-model-entry-receipt','--allow-prepared-continuations']);
  assert.ok(selection.client_args.includes('--hook-prepared-prompts'));
  assert.ok(selection.expected_mcp_servers[0].args.includes('--fail-closed-bound-prompts'));
  assert.throws(()=>preparedCanaryManagedArgs('relative','/fixture/plan'),/absolute-selection-required/);
});

for(const flavor of ['legacy','v11-origin','repeat-empty','repeat-empty-profile','startup-collision','budget-overflow','source-composition','owner-text','component-resources','interrupt-scope','memory-checkpoints',
  ...PREPARED_HOOK_FAULT_CASES.map(name=>'fault:'+name),'cold:callback-timeout','cold:owner-terminated-pending','concurrent','active-interrupt','active-interrupt-restart'])test(`actual canary accepts ${flavor} argv but refuses an unpinned executable before version/native/provider launch`, {skip:process.platform!=='linux'},()=>{
  const script=fileURLToPath(new URL('../scripts/hosted-hook-denial-canary.mjs',import.meta.url));
  const suffix=flavor==='active-interrupt-restart'?['--origin-associations','--history-recovery','--restart-recovery']
    :flavor==='concurrent'?['--origin-associations','--history-recovery','--concurrent-rejection']
    :flavor.startsWith('cold:')?['--origin-associations','--history-recovery','--cold-reinspect']
    :['startup-collision','budget-overflow','active-interrupt','source-composition','owner-text','component-resources','interrupt-scope','memory-checkpoints'].includes(flavor) || flavor.startsWith('fault:')?['--origin-associations','--history-recovery']
    :flavor==='legacy'?[]:flavor==='v11-origin'?['--origin-associations']
    :['--origin-associations','--history-recovery','--restart-recovery','--post-recovery-prompts','--repeat-recovery','--terminal-rejoin','--repeat-empty-first-send',
      ...(flavor==='repeat-empty-profile'?['--profile-owned-worker']:[])];
  const child=spawnSync(process.execPath,[script,process.execPath,flavor==='startup-collision'?'--prepared-startup-hook-collision'
    :flavor==='owner-text'?'--prepared-owner-text-hooks-cli'
    :flavor==='memory-checkpoints'?'--prepared-memory-checkpoints':flavor==='interrupt-scope'?'--prepared-interrupt-scope':flavor==='component-resources'?'--prepared-component-resources':flavor==='source-composition'?'--prepared-source-composition'
    :flavor==='budget-overflow'?'--prepared-context-budget-overflow':flavor.startsWith('active-interrupt')?'--prepared-active-interrupt'
      :flavor==='concurrent'?'--prepared-hook-fault=http-disconnected-pending'
      :flavor.startsWith('cold:')?'--prepared-hook-fault='+flavor.slice(5)
      :flavor.startsWith('fault:')?'--prepared-hook-fault='+flavor.slice(6):'--prepared-hooks-cli',...suffix],{encoding:'utf8',timeout:10000,
    env:preparedCanaryEnvironment(process.env,tmpdir(),join(tmpdir(),'unused-codex-home'))});
  assert.equal(child.status,1,child.stderr);
  const result=child.stderr.trim().split('\n').map(JSON.parse)
    .find(row=>row.schema_version==='are.hosted-hook-denial-installed-canary-failure/v1');
  assert.ok(result,'primary refusal is distinct from trailing retained-cleanup metadata');
  const retained=child.stderr.trim().split('\n').map(JSON.parse).find(row=>row.schema_version==='are.prepared-hooks-cli-failure-retained/v1');
  assert.ok(retained,'EVERY prepared failure,not only terminal-rejoin,must retain its own scratch');
  assert.equal(retained.retained_scratch,result.retained_scratch);assert.equal(retained.private_state_present,false);
  assert.equal(existsSync(retained.retained_scratch),true);
  assert.equal(existsSync(retained.retained_scratch+'/prepared-profile.json'),false);
  assert.match(result.reason,/host.successor-binary-(digest-drift|file-invalid)/);
  assert.equal(result.provider_requests,0); assert.equal(result.hosted_thread_created,false); assert.equal(result.hosted_turn_started,false);
  assert.deepEqual(result.gateway_diagnostics,[]); assert.deepEqual(result.client_diagnostics,[]);
});

test('provider entry requires initial durable consumption, not a later completion or legacy receipt',()=>{
  const record={pending_turn:{schema_version:'are.codex-client-pending-turn/v3',thread_id:'owned',prompt_admission:{status:'consumed'}}};
  assert.equal(requirePreparedProviderEntry(record,'owned',1).private_consumption_observed,true);
  for(const changed of [{pending_turn:{...record.pending_turn,prompt_admission:null}},
    {pending_turn:{...record.pending_turn,prompt_admission:{status:'invalidated'}}},
    {pending_turn:{...record.pending_turn,schema_version:'are.codex-client-pending-turn/v2'}},
    {pending_turn:{...record.pending_turn,thread_id:'foreign'}},{}])assert.throws(()=>requirePreparedProviderEntry(changed,'owned',1),/prepared-canary/);
});
test('continued provider entry requires sole consumed private admission and exact v4 digest',()=>{
  const admission={native_turn_id:'native',dispatch_proof:{proof:'fixture'}};
  const row={thread_id:'owned',status:'consumed',terminal:null,admission};
  const record={pending_turn:null,last_turn_result:{schema_version:'are.codex-client-accepted-turn/v4',thread_id:'owned',turn_id:'native',continuation_admission_digest:digestValue(admission)},
    continuation_handoffs:[row]};
  assert.equal(requirePreparedProviderEntry(record,'owned',2).private_consumption_observed,true);
  for(const rows of [[],[{...row,status:'active'}],[{...row,terminal:{status:'completed'}}],[row,row],
    [{...row,admission:{...admission,native_turn_id:'changed'}}]])assert.throws(()=>requirePreparedProviderEntry({...record,continuation_handoffs:rows},'owned',2),/prepared-canary/);
  assert.throws(()=>requirePreparedProviderEntry(record,'owned',3),/provider-count-invalid/);
});

function quickCleanupClock(){let time=0;return {now:()=>time,delay:async ms=>{time+=ms;},timeout_ms:200};}
test('prepared manager waits full grace without premature force kill; leaked child stays uncertain',async()=>{
  let time=0;const signals=[], child={pid:100,exitCode:null,signalCode:null,kill:signal=>signals.push(signal)};
  const options={now:()=>time,delay:async ms=>{time+=ms;if(time>=4000)child.exitCode=0;},
    observe:()=>[{pid:100,start_time:'manager'},{pid:101,start_time:'backend'}],alive:()=>false,timeout_ms:45000};
  const result=await closePreparedCanaryManager(child,options);
  assert.equal(time,4000);assert.deepEqual(signals,['SIGTERM']);assert.equal(result.observed_owned_processes_closed,true);
  await assert.rejects(closePreparedCanaryManager(child,{...options,alive:identity=>identity.pid===101}),/owned-process-still-live/);
});
test('uncertain manager termination is not force killed or called successful',async()=>{
  let time=0;const signals=[], child={pid:100,exitCode:null,signalCode:null,kill:signal=>signals.push(signal)};
  await assert.rejects(closePreparedCanaryManager(child,{now:()=>time,delay:async ms=>{time+=ms;},observe:()=>[],alive:()=>false,timeout_ms:200}),/manager-stop-unconfirmed/);
  assert.deepEqual(signals,['SIGTERM']);assert.equal(child.exitCode,null);
});
test('only the standalone trust probe accepts TERM exit, still requiring descendant closure',async()=>{
  const child={pid:100,exitCode:null,signalCode:'SIGTERM',kill:()=>{throw Error('already stopped');}};
  const options={observe:()=>[{pid:101,start_time:'relay'}],alive:()=>false};
  await assert.rejects(closePreparedCanaryManager(child,options),/manager-stop-unconfirmed/);
  assert.equal((await closePreparedCanaryManager(child,{...options,accept_signal:'SIGTERM'})).observed_owned_processes_closed,true);
  await assert.rejects(closePreparedCanaryManager(child,{...options,...quickCleanupClock(),accept_signal:'SIGTERM',alive:()=>true}),/owned-process-still-live/);
  for(const accept_signal of [null,'SIGTERM'])await assert.rejects(closePreparedCanaryManager({...child,signalCode:'SIGKILL'},
    {...options,accept_signal}),/manager-stop-unconfirmed/);
});

test('failed startup retains root and reparented descendant births without accepting exit1 as successful shutdown',async()=>{
  const child={pid:100,exitCode:null,signalCode:null,kill:()=>{throw Error('already exited');}};
  let tick,cancelled=0,rows=[{pid:100,parent_pid:99,start_time:'1000'},{pid:101,parent_pid:100,start_time:'1001'}];
  trackPreparedCanaryManager(child,{observe:()=>rows,alive:()=>false,
    schedule:callback=>{tick=callback;return 1;},cancel:()=>{cancelled++;}});
  rows=[{pid:101,parent_pid:1,start_time:'1001'}];tick();child.exitCode=1;
  await assert.rejects(closePreparedCanaryManager(child),/manager-stop-unconfirmed/);
  const observation=preparedCanaryCleanupObservation(child);
  assert.equal(observation.manager_exit_code,1);assert.equal(observation.manager_exit_observed,true);
  assert.equal(observation.observed_owned_processes_closed,true);
  assert.equal(observation.processes.find(row=>row.pid===101).parent_pid,100,'retain actual first ancestry, not later reparent');
  assert.equal(observation.complete_process_tree_qualified,false);assert.equal(observation.authority_effect,'none');
  assert.equal(cancelled,1);assert.equal(Object.isFrozen(observation.processes[0]),true);
});
test('tracked shutdown refuses a known live descendant after its manager exits',async()=>{
  const child={pid:100,exitCode:0,signalCode:null};
  trackPreparedCanaryManager(child,{observe:()=>[{pid:100,parent_pid:99,start_time:'1000'},{pid:101,parent_pid:100,start_time:'1001'}],
    alive:row=>row.pid===101,schedule:()=>null,cancel:()=>{}});
  await assert.rejects(closePreparedCanaryManager(child,quickCleanupClock()),/owned-process-still-live/);
  assert.equal(preparedCanaryCleanupObservation(child).observed_owned_processes_closed,false);
});
for(const fault of ['unreadable','no-root','over-budget','invalid-birth'])
test(`tracked cleanup remains unqualified on ${fault} observations`,async()=>{
  const child={pid:100,exitCode:0,signalCode:null};
  trackPreparedCanaryManager(child,{observe:()=>{
    if(fault==='unreadable')throw Error('private proc error');
    if(fault==='no-root')return [];
    if(fault==='invalid-birth')return [{pid:100,parent_pid:99,start_time:'not-a-birth'}];
    return Array.from({length:MAX_PREPARED_OBSERVED_PROCESSES+1},(_,i)=>({pid:100+i,parent_pid:i?100:99,start_time:String(1000+i)}));
  },alive:()=>false,schedule:()=>null,cancel:()=>{}});
  await assert.rejects(closePreparedCanaryManager(child),/process-observation-unverified/);
  const observation=preparedCanaryCleanupObservation(child);
  assert.equal(observation.observed_owned_processes_closed,null);assert.ok(observation.observed_owned_processes<=MAX_PREPARED_OBSERVED_PROCESSES);
});
test('fixture tracks more than32 successive births without evicting an earlier live descendant',async()=>{
  const child={pid:100,exitCode:null,signalCode:null};let tick,rows=[{pid:100,parent_pid:99,start_time:'1000'}],live=true;
  trackPreparedCanaryManager(child,{observe:()=>rows,alive:row=>row.pid===101 && live,
    schedule:callback=>{tick=callback;return null;},cancel:()=>{}});
  for(let i=1;i<64;i++){rows=[{pid:100+i,parent_pid:100,start_time:String(1000+i)}];tick();}
  rows=[];child.exitCode=0;
  await assert.rejects(closePreparedCanaryManager(child,quickCleanupClock()),/owned-process-still-live/);
  assert.equal(preparedCanaryCleanupObservation(child).observed_owned_processes,64);
  live=false;
  assert.equal((await closePreparedCanaryManager(child)).observed_owned_processes,64);
  assert.equal(preparedCanaryCleanupObservation(child).complete_process_tree_qualified,false);
});
for(const [childExit,timeout,passes]of [[500,600,true],[600,500,false]])
test(`descendant drain uses only original deadline(child=${childExit},limit=${timeout})`,async()=>{
  let time=0;const signals=[],child={pid:100,exitCode:null,signalCode:null,kill:signal=>signals.push(signal)};
  trackPreparedCanaryManager(child,{observe:()=>[{pid:100,parent_pid:99,start_time:'1000'},{pid:101,parent_pid:100,start_time:'1001'}],
    alive:identity=>identity.pid===101 && time<childExit,schedule:()=>null,cancel:()=>{}});
  const options={now:()=>time,delay:async ms=>{time+=ms;if(time>=400)child.exitCode=0;},timeout_ms:timeout};
  if(passes)assert.equal((await closePreparedCanaryManager(child,options)).observed_owned_processes_closed,true);
  else await assert.rejects(closePreparedCanaryManager(child,options),/owned-process-still-live/);
  assert.equal(time,500);assert.deepEqual(signals,['SIGTERM']);
});
test('actual proc observer refuses a reused root birth instead of adopting its current children',{skip:process.platform!=='linux'},()=>{
  assert.deepEqual(observePreparedLinuxProcesses(process.pid,[{pid:process.pid,parent_pid:process.ppid,start_time:'0'}]),[]);
});
test('actual disposable Node startup failure preserves its observed birth after exit without native/model calls',{skip:process.platform!=='linux'},async t=>{
  const child=spawn(process.execPath,['-e','setTimeout(()=>process.exit(1),200)'],{stdio:'ignore'});
  t.after(()=>{if(child.exitCode===null && child.signalCode===null)child.kill('SIGTERM');});
  trackPreparedCanaryManager(child);
  await new Promise((done,fail)=>{child.once('exit',done);child.once('error',fail);});
  await assert.rejects(closePreparedCanaryManager(child),/manager-stop-unconfirmed/);
  const observation=preparedCanaryCleanupObservation(child);
  assert.equal(observation.manager_exit_code,1);assert.equal(observation.root_birth_observed,true);
  assert.equal(observation.observed_owned_processes_closed,true);assert.equal(observation.observation_failed,false);
  assert.equal(observation.complete_process_tree_qualified,false);
});

test('plan events alone cannot pass: actual full35 owner declaration needs exact retained manual epoch/checkpoint',()=>{
  const descriptor={workspace:fileURLToPath(new URL('../../../../../',import.meta.url)),
    selection_path:fileURLToPath(new URL('../../dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json',import.meta.url))};
  const selected=loadManagedPlanSelection(descriptor).template;
  const provided=createManagedPlanContextProvider(descriptor).provider({thread_ref:'owned'});
  const sink=createMemoryReasoningStateSink(),ledger=createReasoningStateLedger({sink});
  const plan=appendReasoningPlanContext(ledger,provided.input,{expected_thread_ref:'owned',source_digests:provided.source_digests});
  assert.equal(plan.ok,true,JSON.stringify(plan.reason_codes));
  assert.throws(()=>requirePreparedPlanCheckpoint(sink.snapshot(),selected,'owned'),/retained-plan-checkpoint-required/);
  const epoch=ledger.seal({event_digests:[plan.event.event_digest],consumer_ref:'codex:fixture',request_ref:'retained-plan:fixture',frontier:{checkpoint_kind:'manual'}});
  assert.equal(epoch.ok,true);
  assert.equal(ledger.checkpoint({checkpoint_kind:'manual',epoch:epoch.value,subject_digest:plan.value.plan_context_digest}).ok,true);
  const records=sink.snapshot(); assert.equal(requirePreparedPlanCheckpoint(records,selected,'owned').plans,1);
  for(const change of [row=>({...row,value:{...row.value,checkpoint_kind:'before-model-request'}}),
    row=>({...row,value:{...row.value,subject_digest:'different-plan'}}),row=>({...row,value:{...row.value,epoch_digest:'other-epoch'}})]) {
    assert.throws(()=>requirePreparedPlanCheckpoint(records.map(row=>row.record_kind==='reasoning-state-checkpoint'?change(row):row),selected,'owned'),/retained-plan-checkpoint-required/);
  }
  assert.throws(()=>requirePreparedPlanCheckpoint(records.filter(row=>row.record_kind!=='reasoning-state-epoch'),selected,'owned'),/retained-plan-checkpoint-required/);
  assert.throws(()=>requirePreparedPlanCheckpoint(records,selected,'foreign'));
});
