// Shared acceptance driver. Dependencies are the actual owned API and disposable
// private-state reader in a native canary, or explicitly mocked in offline tests.
// This module launches nothing, supplies no proof/source alias and grants no effects.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {digestValue, freezeResult} from '../src/canonical.mjs';
import {validInitialSemanticAnchor} from '../src/completed-objective-origin.mjs';
import {isAbsolute} from 'node:path';
import {readdirSync,readFileSync} from 'node:fs';
import {continuationProofMatches} from '../src/prepared-continuation-contract.mjs';
import {verifyAcknowledgedRecoveryRecord, verifyRetiringRecoveryRecord,verifyOriginAssociatedRecoveryRecord,verifyQualifiedHistoryRecoveryRecord} from '../src/windows-client-recovery-state.mjs';
import {ACK_PREPARED_ACCEPTED_TURN_SCHEMA, ACK_CONTINUATION_ACCEPTED_TURN_SCHEMA,
  nativeAcknowledgementMatches} from '../src/native-acknowledgement-contract.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
// Fixture scheduling/labels only, never admission or ownership evidence.
export function preparedPromptPairSchedule(selection=false){
  if(typeof selection!=='boolean')throw Error('prepared-canary.prompt-schedule-invalid');
  return Object.freeze({maximum_local_fixture_responses:4,
    post_held_pair:!selection,post_repeated_empty_pair:selection,
    entries_before_repeated_cycles:selection?2:4});
}
export function preparedPromptStage(requestKey){
  if(typeof requestKey!=='string')throw Error('prepared-canary.prompt-stage-invalid');
  return Object.freeze({phase:requestKey.startsWith('prepared-repeated-empty-initial:')?'after-repeated-empty-rejoin'
    :requestKey.startsWith('prepared-recovered-initial:')?'after-held-recovery':'fresh',
    kind:requestKey.endsWith(':continued')?'continued':'initial'});
}
// Explicit fixture wording; no unresolved deictic reference or resolver bypass.
// Full35 requirements and the original signed scope are supplied separately.
export const PREPARED_CANARY_RAW_REQUEST = 'Implement the complete ARE finishing scope; the disposable fixture must not call tools or change files.';
// Distinct transport-acceptance tuple, not full semantic/provider qualification.
// Pure selection only; calling this helper never launches the native driver.
export function preparedOwnerTextCanarySelection(args,platform=process.platform) {
  assert.ok(Array.isArray(args) && args.every(value=>typeof value==='string'),
    'prepared-canary.owner-text-selection-invalid');
  if(!args.includes('--prepared-owner-text-hooks-cli'))return false;
  assert.ok(platform==='linux' && args.length===3 && args[0]==='--prepared-owner-text-hooks-cli'
    && args[1]==='--origin-associations' && args[2]==='--history-recovery',
    'prepared-canary.owner-text-exact-selection-required');
  return true;
}
// One source input builder for native and offline tuple checks, not a receipt.
export function preparedCanaryInitialInput(selected) {
  assert.equal(selected?.feature_obligations?.length, 35, 'prepared-canary.full-obligations-required');
  assert.equal(selected?.unresolved_decisions?.length, 11, 'prepared-canary.full-decisions-required');
  assert.equal(selected?.source_refs?.length, 12, 'prepared-canary.full-sources-required');
  const requirements = selected.feature_obligations.map(row => row.summary).sort();
  assert.ok(requirements.every(value => typeof value === 'string' && value.length > 0 && value === value.trim()
    && Buffer.byteLength(value) <= 2048) && new Set(requirements).size === 35
    && Buffer.byteLength(JSON.stringify(requirements)) <= 16384, 'prepared-canary.full-seed-invalid');
  return freezeResult({raw_request: PREPARED_CANARY_RAW_REQUEST,
    semantic_anchor: {objective_kind:'implement',requested_effects:['implementation'],target_refs:['ARE-five-milestone-finishing-integration'],
      constraints:['Preserve the complete35 obligations and11 decisions; fixture responses only; no tools or file changes']}, requirements});
}
export function observePreparedAcknowledgementFrontier(record, sessionEvents) {
  const pending=record?.pending_turn;
  const prepared=['are.codex-client-pending-turn/v3','are.codex-client-pending-turn/v4'].includes(pending?.schema_version);
  const rows=prepared && Array.isArray(sessionEvents) ? sessionEvents.filter(event=>{
    const row=event?.content?.observation;
    if(event?.event_kind!=='host-observation' || row?.kind!=='turn-start-accepted'
      || Object.keys(row).sort().join(',')!=='kind,observation_digest,request_digest,request_key_digest,response_digest,thread_ref,turn_ref'
      || !['observation_digest','request_digest','request_key_digest','response_digest','turn_ref'].every(key=>/^[a-f0-9]{64}$/.test(row[key]??'')))return false;
    const {observation_digest,...material}=row;
    return row.thread_ref===`backend-thread:${digestValue(pending.thread_id)}` && row.request_key_digest===digestValue(pending.request_key)
      && row.request_digest===pending.request_binding_digest && digestValue(material)===observation_digest;
  }) : [];
  const consumed=prepared && (pending.schema_version==='are.codex-client-pending-turn/v3'
    ? pending.prompt_admission?.status==='consumed' && pending.prompt_admission
    : record.continuation_handoffs?.find(row=>row.thread_id===pending.thread_id && row.status==='consumed'
      && row.terminal===null && continuationProofMatches(pending.continuation_dispatch,row.admission?.dispatch_proof,pending.request_binding_digest))?.admission);
  const consumption=typeof consumed?.native_turn_id==='string' && consumed.native_turn_id.trim().length>0;
  const matchesAck=consumption && rows.length===1 && digestValue(consumed.native_turn_id)===rows[0].content.observation.turn_ref;
  return Object.freeze({schema_version:'are.prepared-acknowledgement-frontier/v1',prepared_intent_retained:prepared,
    exact_acknowledgement_observed:rows.length===1,durable_prompt_consumption_observed:consumption,
    consumption_matches_acknowledgement:matchesAck,acknowledgement_without_consumption:rows.length===1 && !matchesAck,
    native_hook_execution_verified:false,native_model_entry_verified:false,authority_effect:'none'});
}
export function preparedCanaryEnvironment(input, scratch, codexHome) {
  // Never inherit provider credentials, user Codex overrides or real user HOME.
  return {...Object.fromEntries(['PATH','LANG','LC_ALL','TMPDIR'].filter(key => typeof input[key] === 'string').map(key => [key,input[key]])),
    HOME: scratch, CODEX_HOME: codexHome, ARE_INTEGRATION_TEST_MODE: '1'};
}
function requireModes(acknowledged,retiring,origins) {
  assert.equal(typeof acknowledged,'boolean','prepared-canary.ack-mode-invalid');
  assert.ok(typeof retiring==='boolean' && (!retiring || acknowledged),'prepared-canary.retirement-mode-invalid');
  assert.ok(typeof origins==='boolean' && (!origins || retiring),'prepared-canary.origin-mode-invalid');
}
export function preparedCanaryManagedArgs(codexHome, planPath, {acknowledged_admission = false, retiring_admission = false,origin_associations=false,owner_text_context=false} = {}) {
  requireModes(acknowledged_admission,retiring_admission,origin_associations);
  assert.ok(typeof owner_text_context==='boolean' && (!owner_text_context || acknowledged_admission),
    'prepared-canary.owner-text-mode-invalid');
  assert.equal(typeof acknowledged_admission, 'boolean', 'prepared-canary.ack-mode-invalid');
  assert.ok(typeof retiring_admission==='boolean' && (!retiring_admission || acknowledged_admission), 'prepared-canary.retirement-mode-invalid');
  assert.ok(isAbsolute(codexHome) && isAbsolute(planPath),'prepared-canary.absolute-selection-required');
  return ['--require-restricted-host-profile','--codex-home',codexHome,'--require-objective-continuity',
    '--hook-continuation-state','--hook-prepared-prompts',
    ...(acknowledged_admission ? ['--hook-acknowledged-prompts','--hook-compact-context','--startup-timeout-ms','180000'] : []),
    ...(owner_text_context ? ['--hook-owner-text-context'] : []),
    ...(retiring_admission?['--hook-retire-rejected-turns']:[]),...(origin_associations?['--hook-origin-associations']:[]),'--plan-selection',planPath];
}
export function requirePreparedHookCompletion(value) {
  assert.equal(value?.turn_status, 'completed', 'prepared-canary.native-terminal-required');
  for (const name of ['userPromptSubmit','stop']) {
    assert.ok(value.hook_events?.some(row => row.method === 'hook/completed' && row.event_name?.toLowerCase() === name.toLowerCase()
      && row.status === 'completed'), `prepared-canary.${name}-completion-required`);
  }
}
function requireAcknowledgedPrivate(record, retiring = false,origins=false) {
  assert.equal((origins && record?.schema_version === 'are.codex-windows-client-recovery/v12'
    ? verifyQualifiedHistoryRecoveryRecord : origins?verifyOriginAssociatedRecoveryRecord:retiring?verifyRetiringRecoveryRecord:verifyAcknowledgedRecoveryRecord)(record), true,
    origins?'prepared-canary.closed-v11-record-required':retiring?'prepared-canary.closed-v10-record-required':'prepared-canary.closed-v9-record-required');
  assert.equal(record.consumer_id, 'codex:human-chat', 'prepared-canary.owned-consumer-required');
}
function requireAcknowledgedTuple(record, current, initial, nativeId, expectedEpoch = null, retiring = false,origins=false) {
  requireAcknowledgedPrivate(record, retiring,origins);
  const pending = ['are.codex-client-pending-turn/v3','are.codex-client-pending-turn/v4'].includes(current.schema_version);
  assert.equal(current.schema_version, pending ? initial ? 'are.codex-client-pending-turn/v3' : 'are.codex-client-pending-turn/v4'
    : initial ? ACK_PREPARED_ACCEPTED_TURN_SCHEMA : ACK_CONTINUATION_ACCEPTED_TURN_SCHEMA, 'prepared-canary.ack-phase-version-mismatch');
  const retained = pending ? record.pending_acknowledgement : null;
  if (retained) assert.equal(retained.status, 'awaiting-admission', 'prepared-canary.ack-held');
  const proof = pending ? retained?.proof ?? null : current.acknowledgement;
  // Hook-first provider entry can precede ACK retention. This proves only
  // consumption; final journey acceptance always requires the complete ACK.
  if (proof !== null) {
    assert.equal(nativeAcknowledgementMatches(proof, current), true, 'prepared-canary.ack-tuple-mismatch');
    assert.equal(proof.native_turn_id, nativeId, 'prepared-canary.ack-native-mismatch');
    if (expectedEpoch !== null) assert.equal(proof.connection_epoch_digest, expectedEpoch, 'prepared-canary.ack-epoch-mismatch');
  }
  if (!pending) assert.ok(proof, 'prepared-canary.accepted-ack-required');
  return proof;
}
// Exact historical origin correlation, not freshness, ownership or eligibility.
// Its caller must read the actual disposable private owner, never an upload.
function requireSourceOrigin(record,accepted,handoff,expectedOrigin=null) {
  requireAcknowledgedPrivate(record,true,true);
  const current=record.accepted_turns.filter(row=>row.thread_id===accepted.thread_id && row.request_key===accepted.request_key);
  assert.ok(current.length===1 && current[0].prompt_admission?.status==='consumed'
    && digestValue(current[0])===digestValue(accepted),'prepared-canary.origin-current-acceptance-required');
  const rows=record.source_origins.filter(row=>row.handoff_digest===handoff.handoff_digest);
  assert.equal(rows.length,1,'prepared-canary.exact-source-origin-required');
  const origin=rows[0];
  assert.equal(origin.thread_ref,`backend-thread:${digestValue(accepted.thread_id)}`,'prepared-canary.origin-thread-mismatch');
  assert.equal(origin.accepted_turn_digest,digestValue(accepted),'prepared-canary.origin-acceptance-mismatch');
  assert.equal(origin.acknowledgement_digest,accepted.acknowledgement.acknowledgement_digest,'prepared-canary.origin-ack-mismatch');
  assert.equal(origin.transport_prompt_sha256,accepted.text_digest,'prepared-canary.origin-transport-mismatch');
  assert.equal(origin.source_request_digest,digestValue(handoff.source_request),'prepared-canary.origin-source-mismatch');
  assert.equal(origin.source_receipt_digest,digestValue(handoff.source_receipt),'prepared-canary.origin-receipt-mismatch');
  if(expectedOrigin!==null)assert.equal(origin.origin_digest,expectedOrigin,'prepared-canary.origin-proof-mismatch');
  return origin;
}
export function requirePreparedProviderEntry(record, threadId, index, {acknowledged_admission = false, retiring_admission = false,origin_associations=false,continuation_epoch_digest=null} = {}) {
  requireModes(acknowledged_admission,retiring_admission,origin_associations);
  assert.equal(typeof acknowledged_admission, 'boolean', 'prepared-canary.ack-mode-invalid');
  assert.ok(typeof retiring_admission==='boolean' && (!retiring_admission || acknowledged_admission), 'prepared-canary.retirement-mode-invalid');
  assert.ok(index === 1 || index === 2,'prepared-canary.provider-count-invalid');
  if(origin_associations)requireAcknowledgedPrivate(record,true,true);
  let sourceOrigin=null;
  const current = record?.pending_turn ?? record?.last_turn_result;
  assert.equal(current?.thread_id,threadId,'prepared-canary.provider-owner-missing');
  if (index === 1) {
    assert.ok(['are.codex-client-pending-turn/v3', acknowledged_admission ? ACK_PREPARED_ACCEPTED_TURN_SCHEMA : 'are.codex-client-accepted-turn/v3'].includes(current.schema_version),
      'prepared-canary.initial-prepared-owner-required');
    assert.equal(current.prompt_admission?.status,'consumed','prepared-canary.model-before-initial-consumption');
    if (acknowledged_admission) requireAcknowledgedTuple(record, current, true, current.prompt_admission.native_turn_id, null, retiring_admission,origin_associations);
  } else {
    assert.ok(['are.codex-client-pending-turn/v4', acknowledged_admission ? ACK_CONTINUATION_ACCEPTED_TURN_SCHEMA : 'are.codex-client-accepted-turn/v4'].includes(current.schema_version),
      'prepared-canary.continuation-prepared-owner-required');
    const rows = record.continuation_handoffs.filter(row=>row.thread_id===threadId && row.status==='consumed' && row.terminal===null);
    assert.equal(rows.length,1,'prepared-canary.model-before-continuation-consumption');
    assert.ok(rows[0].admission?.dispatch_proof,'prepared-canary.continuation-dispatch-proof-required');
    if(current.schema_version==='are.codex-client-pending-turn/v4') {
      assert.equal(continuationProofMatches(current.continuation_dispatch,rows[0].admission.dispatch_proof,current.request_binding_digest),
        true,'prepared-canary.provider-dispatch-mismatch');
      assert.equal(current.cwd,rows[0].reply.cwd); assert.equal(current.text_digest,sha(rows[0].reply.raw_reply));
    } else {
      assert.equal(current.continuation_admission_digest,digestValue(rows[0].admission),'prepared-canary.provider-admission-mismatch');
      assert.equal(current.turn_id,rows[0].admission.native_turn_id,'prepared-canary.provider-native-id-mismatch');
    }
    if (acknowledged_admission) {
      const roots = record.accepted_turns.filter(row => row.thread_id === threadId && row.schema_version === ACK_PREPARED_ACCEPTED_TURN_SCHEMA);
      assert.equal(roots.length, 1, 'prepared-canary.original-ack-required');
      assert.ok(continuation_epoch_digest===null || /^[a-f0-9]{64}$/.test(continuation_epoch_digest),'prepared-canary.current-epoch-invalid');
      requireAcknowledgedTuple(record, current, false, rows[0].admission.native_turn_id,
        continuation_epoch_digest??roots[0].acknowledgement.connection_epoch_digest, retiring_admission,origin_associations);
      if(origin_associations)sourceOrigin=requireSourceOrigin(record,roots[0],rows[0].handoff);
    }
  }
  return Object.freeze({stage:index===1?'initial':'continued',private_consumption_observed:true,authority_effect:'none',
    ...(origin_associations?{source_origin_verified:index===2,origin_association_digest:sourceOrigin?.association_digest??null}:{})});
}
export async function runPreparedHooksCliJourney({api, wait_completed, read_private, thread_id, cwd,
  raw_request, semantic_anchor, requirements, request_key, action_id, authorization_ref, raw_reply = 'continue', acknowledged_admission = false, retiring_admission = false,origin_associations=false,before_continued=null} = {}) {
  requireModes(acknowledged_admission,retiring_admission,origin_associations);
  assert.equal(typeof acknowledged_admission, 'boolean', 'prepared-canary.ack-mode-invalid');
  assert.ok(typeof retiring_admission==='boolean' && (!retiring_admission || acknowledged_admission), 'prepared-canary.retirement-mode-invalid');
  assert.ok([api,wait_completed,read_private].every(value => typeof value === 'function'), 'prepared-canary.dependencies-required');
  assert.ok(before_continued===null || typeof before_continued==='function','prepared-canary.cold-callback-invalid');
  assert.equal(validInitialSemanticAnchor(semantic_anchor), true, 'prepared-canary.original-anchor-required');
  assert.ok(typeof raw_request === 'string' && raw_request.trim() && typeof raw_reply === 'string' && raw_reply.trim());
  const scope = structuredClone(semantic_anchor);
  const initial = await api('POST','api/turns',{threadId: thread_id, requestKey: request_key, text: raw_request,
    semanticAnchor: scope, ...(requirements === undefined ? {} : {requirements})});
  assert.ok(initial.turn?.id, 'prepared-canary.initial-native-id-required');
  requirePreparedHookCompletion(await wait_completed(initial.turn.id));
  let record = await read_private();
  if(origin_associations)requireAcknowledgedPrivate(record,true,true);
  const accepted = record.accepted_turns?.find(row => row.request_key === request_key && row.thread_id === thread_id);
  assert.equal(accepted?.schema_version, acknowledged_admission ? ACK_PREPARED_ACCEPTED_TURN_SCHEMA : 'are.codex-client-accepted-turn/v3');
  assert.equal(accepted.turn_id,initial.turn.id); assert.equal(accepted.prompt_admission?.status,'consumed');
  assert.equal(record.pending_turn,null); assert.equal(record.pending_steer,null);
  assert.equal(accepted.text_digest,sha(raw_request)); assert.equal(accepted.cwd,cwd);
  const initialAck = acknowledged_admission ? requireAcknowledgedTuple(record, accepted, true, initial.turn.id, null, retiring_admission,origin_associations) : null;
  assert.deepEqual(record.continuation_handoffs.filter(row => row.thread_id === thread_id),[]);
  // The root owner, not this driver, derives original source and native objective.
  const issued = await api('POST','api/continuation/originate',{thread_id, request_key, plan: {
    options: [{option_id:action_id,route_id:'CA2-ROUTE-IMPLEMENT',effect_classes:scope.requested_effects,
      reversible:true,owner_gate_ref:authorization_ref}],
    next_action:{action_id,description:'Continue the unchanged full ARE finishing scope',scope,authorization_ref}}});
  assert.equal(issued.kind,'originated'); assert.equal(issued.completion_scope,'native-turn-only');
  const h = issued.handoff;
  assert.deepEqual(h.next_action.scope,scope);
  for(const key of ['objective_kind','requested_effects','target_refs','constraints'])assert.deepEqual(h.source_request[key],scope[key]);
  assert.ok(typeof h.source_request.raw_request==='string' && h.source_request.raw_request.trim());
  // Owner interpretation can differ from transport text. Its original source
  // is fetched by the root; the independent accepted literal SHA above remains exact.
  assert.equal(h.source_request.field_postures.objective_kind,'explicit');
  record = await read_private();
  if(origin_associations)requireAcknowledgedPrivate(record,true,true);
  const retained = record.continuation_handoffs.filter(row => row.thread_id === thread_id);
  assert.equal(retained.length,1); assert.equal(retained[0].status,'active');
  assert.deepEqual(retained[0].handoff,h,'prepared-canary.persist-before-publication');
  const sourceOrigin=origin_associations?requireSourceOrigin(record,accepted,h,issued.origin_digest):null;
  if(origin_associations)assert.match(issued.origin_digest,/^[a-f0-9]{64}$/,'prepared-canary.issued-origin-required');
  let continuedEpoch=initialAck?.connection_epoch_digest??null;
  if(before_continued){
    const observed=await before_continued();
    assert.match(observed?.connection_epoch_digest??'',/^[a-f0-9]{64}$/,'prepared-canary.cold-epoch-required');
    assert.notEqual(observed.connection_epoch_digest,continuedEpoch,'prepared-canary.cold-epoch-must-change');
    continuedEpoch=observed.connection_epoch_digest;
  }
  const replyId = `${action_id}:reply`;
  await api('POST','api/continuation/reply',{thread_id,handoff_digest:h.handoff_digest,cwd,raw_reply,
    reply_request_id:replyId,continuation_plan:null,semantic_assessment:{schema_version:'are.semantic-continuation-assessment/v1',
      session_id:h.session_id,reply_request_id:replyId,reply_sha256:sha(raw_reply),handoff_digest:h.handoff_digest,
      decision:'continue',scope_changed:false,assessment_source:'caller-semantic'}});
  const nextKey = `${request_key}:continued`;
  const continued = await api('POST','api/turns',{threadId:thread_id,requestKey:nextKey,text:raw_reply});
  assert.ok(continued.turn?.id && continued.turn.id !== initial.turn.id,'prepared-canary.distinct-native-turn-required');
  requirePreparedHookCompletion(await wait_completed(continued.turn.id));
  record = await read_private();
  if(origin_associations)requireAcknowledgedPrivate(record,true,true);
  const row = record.continuation_handoffs.find(entry => entry.thread_id === thread_id && entry.handoff.handoff_digest === h.handoff_digest);
  const next = record.accepted_turns?.find(entry => entry.thread_id === thread_id && entry.request_key === nextKey);
  assert.equal(next?.schema_version, acknowledged_admission ? ACK_CONTINUATION_ACCEPTED_TURN_SCHEMA : 'are.codex-client-accepted-turn/v4'); assert.equal(next.turn_id,continued.turn.id);
  assert.equal(row.status,'consumed'); assert.equal(row.admission.native_turn_id,continued.turn.id);
  assert.equal(next.continuation_admission_digest,digestValue(row.admission));
  if (acknowledged_admission) requireAcknowledgedTuple(record, next, false, continued.turn.id, continuedEpoch, retiring_admission,origin_associations);
  if(origin_associations)assert.equal(requireSourceOrigin(record,accepted,h,issued.origin_digest).association_digest,
    sourceOrigin.association_digest,'prepared-canary.origin-retention-changed');
  assert.equal(row.terminal.status,'completed'); assert.equal(row.terminal.successor_handoff_digest,null);
  assert.equal(record.pending_turn,null); assert.equal(record.pending_steer,null);
  assert.equal(record.continuation_handoffs.filter(entry => entry.thread_id === thread_id).length,1);
  assert.equal(next.text_digest,sha(raw_reply)); assert.equal(next.cwd,cwd);
  const status = await api('POST','api/continuation/status',{thread_id});
  assert.equal(status.entries.length,1); assert.equal(status.entries[0].status,'consumed');
  assert.equal(status.entries[0].terminal_status,'completed');
  return Object.freeze({schema_version:origin_associations?'are.prepared-hooks-cli-journey/v2':'are.prepared-hooks-cli-journey/v1',ok:true,
    initial_turn_ref:digestValue(initial.turn.id),continued_turn_ref:digestValue(continued.turn.id),
    handoff_digest:h.handoff_digest,native_objective_ref:digestValue(h.next_action.objective_id),
    ...(origin_associations?{source_origin_verified:true,origin_association_digest:sourceOrigin.association_digest}:{}),
    initial_consumption_verified:true,continuation_consumption_verified:true,private_terminal_verified:true,
    ...(before_continued?{cold_continuation_verified:true}:{}),
    autonomous_plan_advancement:false,semantic_objective_success:false,authority_effect:'none'});
}

export function requirePreparedPlanCheckpoint(records, selected, threadId) {
  const plans=records.filter(row=>row.record_kind==='reasoning-state-event' && row.value.event_kind==='plan-context-recorded');
  assert.ok(plans.length>0,'prepared-canary.plan-event-required');
  for(const row of plans) {
    const event=row.value, plan=event.content;
    assert.equal(plan.thread_ref,threadId);
    for(const field of ['feature_obligations','unresolved_decisions','source_refs'])assert.deepEqual(plan[field],selected[field]);
    const epochs=records.filter(item=>item.record_kind==='reasoning-state-epoch' && item.value.event_digests.includes(event.event_digest));
    assert.ok(epochs.some(epoch=>records.some(checkpoint=>checkpoint.record_kind==='reasoning-state-checkpoint'
      && checkpoint.value.checkpoint_kind==='manual' && checkpoint.value.subject_digest===plan.plan_context_digest
      && checkpoint.value.epoch_digest===epoch.value.epoch_digest && checkpoint.value.epoch_id===epoch.value.epoch_id
      && records.indexOf(epoch)>records.indexOf(row) && records.indexOf(checkpoint)>records.indexOf(epoch))),
    'prepared-canary.retained-plan-checkpoint-required');
  }
  return Object.freeze({plans:plans.length,plan_context_digests:[...new Set(plans.map(row=>row.value.content.plan_context_digest))]});
}

// Fixture observation storage, NOT a production process allowance. A managed
// recovery manager owns several successive workers and short-lived helpers;
// the lifetime identity set is larger than its concurrent process set. Never
// evict a birth or treat overflow as closure. Fixed capacity remains fail-closed.
export const MAX_PREPARED_OBSERVED_PROCESSES=128;
function linuxIdentity(pid) {
  try {
    const raw=readFileSync(`/proc/${pid}/stat`,'utf8'), end=raw.lastIndexOf(')');
    assert.ok(end>0 && raw.length<4096,'prepared-canary.process-observation-invalid');
    const fields=raw.slice(end+2).split(' ');
    return {pid,parent_pid:Number(fields[1]),start_time:fields[19]};
  } catch(error) {if(error.code==='ENOENT' || error.code==='ESRCH')return null; throw error;}
}
export function observePreparedLinuxProcesses(rootPid, known=[]) {
  const all=readdirSync('/proc').filter(name=>/^[1-9][0-9]*$/.test(name)).map(name=>linuxIdentity(Number(name))).filter(Boolean);
  const priorRoot=known.find(row=>row.pid===rootPid);
  const root=all.find(row=>row.pid===rootPid && (!priorRoot || row.start_time===priorRoot.start_time)), selected=new Map();
  if(root)selected.set(root.pid,root);
  for(const prior of known)if(all.some(row=>row.pid===prior.pid && row.start_time===prior.start_time))selected.set(prior.pid,prior);
  for(let changed=true;changed;) {
    changed=false;
    for(const row of all)if(!selected.has(row.pid) && selected.has(row.parent_pid)){selected.set(row.pid,row);changed=true;}
    assert.ok(selected.size<=MAX_PREPARED_OBSERVED_PROCESSES,'prepared-canary.owned-process-budget');
  }
  return [...selected.values()];
}
// Disposable-test observations only, never an admission/ownership capability.
// Capture while the root is alive: exit/reparenting must not erase known births.
const managerProcessObservations=new WeakMap();
export function trackPreparedCanaryManager(child,{observe=observePreparedLinuxProcesses,
  alive=identity=>linuxIdentity(identity.pid)?.start_time===identity.start_time,
  schedule=callback=>setInterval(callback,100),cancel=clearInterval}={}) {
  assert.ok(child && Number.isSafeInteger(child.pid) && child.pid>0,'prepared-canary.manager-owner-required');
  assert.ok(!managerProcessObservations.has(child),'prepared-canary.manager-already-observed');
  const seen=new Map();let observationFailed=false,stopped=false,timer;
  const capture=()=>{
    try {
      for(const identity of observe(child.pid,[...seen.values()])){
        assert.ok(Number.isSafeInteger(identity.pid) && identity.pid>0
          && Number.isSafeInteger(identity.parent_pid) && identity.parent_pid>=0
          && typeof identity.start_time==='string' && /^[0-9]{1,64}$/.test(identity.start_time),
          'prepared-canary.process-observation-invalid');
        const key=`${identity.pid}:${identity.start_time}`;
        assert.ok(seen.has(key) || seen.size<MAX_PREPARED_OBSERVED_PROCESSES,'prepared-canary.owned-process-budget');
        if(!seen.has(key))seen.set(key,Object.freeze({pid:identity.pid,parent_pid:identity.parent_pid,start_time:identity.start_time}));
      }
    }catch{observationFailed=true;}
  };
  const snapshot=()=>{
    capture();let unknown=observationFailed;
    const processes=[...seen.values()].map(identity=>{
      let present=null;try{const value=alive(identity);if(typeof value==='boolean')present=value;else unknown=true;}catch{unknown=true;}
      return Object.freeze({...identity,alive_now:present});
    });
    const rootObserved=processes.some(row=>row.pid===child.pid);
    return Object.freeze({schema_version:'are.prepared-canary-process-closure/v1',
      manager_exit_observed:child.exitCode!==null || child.signalCode!==null,
      manager_exit_code:child.exitCode,manager_exit_signal:child.signalCode,
      root_birth_observed:rootObserved,observation_failed:unknown,
      observed_owned_processes:processes.length,processes:Object.freeze(processes),
      observed_owned_processes_closed:rootObserved && !unknown?processes.every(row=>row.alive_now===false):null,
      complete_process_tree_qualified:false,authority_effect:'none'});
  };
  const stop=()=>{if(stopped)return;stopped=true;cancel(timer);child.off?.('exit',capture);};
  const record={capture,snapshot,stop,seen};managerProcessObservations.set(child,record);
  capture();timer=schedule(capture);timer?.unref?.();child.once?.('exit',capture);
}
export function preparedCanaryCleanupObservation(child){
  return child && managerProcessObservations.get(child)?.snapshot() || null;
}
export async function closePreparedCanaryManager(child,{observe=observePreparedLinuxProcesses,
  alive=identity=>linuxIdentity(identity.pid)?.start_time===identity.start_time,
  now=Date.now,delay=ms=>new Promise(done=>setTimeout(done,ms)),timeout_ms=45000,accept_signal=null}={}) {
  assert.ok(child && Number.isSafeInteger(child.pid),'prepared-canary.manager-owner-required');
  const tracked=managerProcessObservations.get(child),seen=tracked?.seen??new Map();
  const capture=()=>{if(tracked)tracked.capture();else for(const identity of observe(child.pid,[...seen.values()]))seen.set(`${identity.pid}:${identity.start_time}`,identity);};
  try {
  capture();
  if(child.exitCode===null && child.signalCode===null)child.kill('SIGTERM');
  const deadline=now()+timeout_ms;
  while(child.exitCode===null && child.signalCode===null && now()<deadline){capture();await delay(100);}
  capture();
  assert.ok(child.exitCode===0 && child.signalCode===null || accept_signal==='SIGTERM' && child.signalCode==='SIGTERM',
    'prepared-canary.manager-stop-unconfirmed');
  const observedClosed=()=>{
    if(tracked){const observation=tracked.snapshot();
      assert.ok(observation.root_birth_observed && !observation.observation_failed,'prepared-canary.process-observation-unverified');
      return observation.observed_owned_processes_closed===true;
    }
    capture();return [...seen.values()].every(identity=>!alive(identity));
  };
  // Manager exit and descendant EOF/reaping are not simultaneous. Spend only
  // the remainder of the ORIGINAL cleanup deadline;never grant a second grace,
  // erase a birth,force-kill a process,or accept a nonzero manager exit.
  let allClosed=observedClosed();
  while(!allClosed && now()<deadline){await delay(Math.min(100,deadline-now()));allClosed=observedClosed();}
  assert.ok(allClosed,'prepared-canary.owned-process-still-live');
  return Object.freeze({manager_exit_verified:true,observed_owned_processes:seen.size,observed_owned_processes_closed:true});
  }finally{tracked?.stop();}
}

// Open Questions: actual selected native ordering, omission/crash/trust/restart,
// decoder/provider-frame budget and product release acceptance are independently required.
