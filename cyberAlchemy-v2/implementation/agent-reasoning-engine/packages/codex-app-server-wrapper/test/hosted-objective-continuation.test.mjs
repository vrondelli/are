import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {decide} from '../../../src/decision-cli.mjs';
import {appendReasoningPlanContext, createReasoningStateLedger, recoverReasoningStateLedger} from '../../reasoning-state-runtime/index.mjs';
import {digestIntentMaterial, materializeObjectiveState, materializeRequirementSnapshot} from '../../request-intent-runtime/index.mjs';
import {createNativeSemanticModulePort} from '../../module-port/native-semantic-adapter.mjs';
import {loadRepositoryProfile} from '../src/config.mjs';
import {digestValue} from '../src/canonical.mjs';
import {createCodexObjectiveLifecycle} from '../src/objective-lifecycle.mjs';
import {createOwnedObjectiveLifecycle} from '../src/objective-session-lifecycle.mjs';
import {createCodexAppServerWrapper} from '../src/wrapper.mjs';
import {REQUEST_CONTEXT_KEY} from '../src/request-context.mjs';
import {createHostedContinuationInput, readHostedContinuationInput} from '../src/hosted-continuation-input.mjs';
import {getRequirementContinuitySnapshots, materializeRequirementContinuity, verifyRequirementContinuityReplay} from '../src/objective-requirements.mjs';
import {restoreNativeContextMessage} from '../src/plan-requirement-projection.mjs';
import {projectPackedContextMessage, restorePackedContextMessage, PACKED_CONTEXT_KEY} from '../src/packed-context-message.mjs';
import {CONTEXT_KEY, CACHE_AFFINITY_KEY} from '../src/protocol.mjs';
import {canonicalJson} from '../src/canonical.mjs';
import {materializeContextDeliveryProjection} from '../../context-basis-runtime/index.mjs';
import {continuationDispatchReference, continuationHookBytesForReceipt} from '../src/prepared-continuation-contract.mjs';
import {materializePreparedPromptEvidence, verifyPreparedPromptEvidence} from '../src/prepared-prompt-evidence.mjs';
import {verifyCompletedObjectiveOrigin} from '../src/completed-objective-origin.mjs';

const root = realpathSync(resolve(import.meta.dirname, '../../../../..'));
const loaded = loadRepositoryProfile(resolve(import.meta.dirname, '../profiles/repository-v1.json'), resolve(root, '..'));
assert.equal(loaded.ok, true);
const port = createNativeSemanticModulePort(), binding = {consumer_ref: 'codex:human-chat'};
const config = {enabled: true, requirement_tracking: true};
const message = (id, raw, threadId = 'native-thread') => ({jsonrpc: '2.0', id, method: 'turn/start',
  params: {threadId, input: [{type: 'text', text: raw}]}});
function staged(objectiveId, raw = 'drop citations', id = 10) {
  const scope = {objective_kind: 'implement', requested_effects: ['implementation'], target_refs: ['bounded-tests'], constraints: ['Offline fixtures only']};
  const source = {schema_version: 'are.cli-request/v1', session_id: 'original-cli-session', request_id: 'original-cli-request',
    request: {raw_request: 'Implement bounded tests', ...scope, field_postures: {request_id: 'inferred', raw_request: 'explicit',
      objective_kind: 'explicit', requested_effects: 'inferred', target_refs: 'inferred', constraints: 'inferred', evidence_refs: 'absent'}}};
  const route = decide('route', source), continued = decide('continue', {...source, previous_receipt: route.receipt, continuation: {
    completion: {completion_id: 'fixture-step', status: 'completed', continuation_required: true, evidence_refs: ['fixture']},
    options: [{option_id: 'next', route_id: 'CA2-ROUTE-IMPLEMENT', effect_classes: ['implementation'], reversible: true, owner_gate_ref: 'Fixture'}],
    next_action: {objective_id: objectiveId, action_id: 'next', description: 'Next bounded test', scope, authorization_ref: 'user:fixture'}}});
  const h = continued.result.handoff, replyId = `cli-reply-${id}`;
  const packet = createHostedContinuationInput({thread_id: 'native-thread', status: 'active', handoff: h, admission: null, terminal: null,
    reply: {cwd: root, raw_reply: raw, reply_request_id: replyId, continuation_plan: null, semantic_assessment: {
      schema_version: 'are.semantic-continuation-assessment/v1', session_id: h.session_id, reply_request_id: replyId,
      reply_sha256: createHash('sha256').update(raw).digest('hex'), handoff_digest: h.handoff_digest,
      decision: 'continue', scope_changed: false, assessment_source: 'caller-semantic'}}});
  const m = message(id, raw); m.params.additionalContext = {[REQUEST_CONTEXT_KEY]: {kind: 'application',
    value: JSON.stringify({schema_version: 'are.request-context-hint/v1', raw_request: raw, hosted_continuation_input: packet})}};
  const read = readHostedContinuationInput(m, true, loaded.decision_profile, port); assert.equal(read.ok, true, JSON.stringify(read));
  return {message: m, verified: read.value};
}
function fixture(ledger = createReasoningStateLedger(), configuration = config, profileId = 'hosted-fixture') {
  const counts = {provider: 0, seed: 0, sources: 0};
  const options = {ledger, profile_id: profileId, configuration, module_port: port,
    provider: () => {counts.provider++; throw Error('must not reinterpret');},
    requirement_seed_provider: input => {counts.seed++; return materializeRequirementSnapshot({
      consumer_ref: input.state.consumer_ref, scope_ref: input.state.scope_ref,
      objective_id: input.state.active_objective.objective_id, objective_state_digest: input.state.state_digest,
      requirements: ['citations', 'complete plan', 'Unicode café 🌿'], source_refs: [input.request_ref, 'fixture:explicit-requirements']});}};
  return {ledger, counts, options, life: createCodexObjectiveLifecycle(options),
    sources() {counts.sources++; throw Error('must not select meanings');}};
}
async function seeded(f, suspended = false) {
  const initial = await f.life.prepare(message(1, 'Implement bounded tests'), binding); assert.equal(initial.ok, true, JSON.stringify(initial));
  if (suspended) assert.equal((await f.life.prepare(message(2, 'before that, Implement auxiliary tests'), binding)).ok, true);
  return f.life.inspect()[0].active_objective_id;
}
const rows = f => f.ledger.snapshot().filter(row => row.event_kind === 'objective-transition-resolved');
const requirementSets = continuity => getRequirementContinuitySnapshots(continuity).map(s => ({id: s.objective_id, requirements: s.requirements}));

test('one original semantic CLI reply cannot advance native interpretation again under different transport/RPC keys', async () => {
  const f = fixture(), id = await seeded(f), s = staged(id);
  const first = f.life.validate_continuation(s.message, binding, s.verified);
  assert.equal((await f.life.prepare_continuation(s.message, binding, first)).ok, true);
  const before = rows(f), retry = structuredClone(s.message); retry.id = 999; retry.params.clientUserMessageId = 'different-transport-marker';
  const reread = readHostedContinuationInput(retry, true, loaded.decision_profile, port); assert.equal(reread.ok, true);
  const fresh = f.life.validate_continuation(retry, binding, reread.value); assert.equal(fresh.ok, true);
  assert.deepEqual((await f.life.prepare_continuation(retry, binding, fresh)).reason_codes,
    ['objective.request-already-recorded-dispatch-not-retried']);
  assert.deepEqual(rows(f), before);
});

async function wrapperContinuationFixture(projection = {}, {profile_overrides = {}, initial_message = null,
  before_terminal = null, initial_status = 'completed', ledger_transform = null, owner_ledger = null, ...extraOptions} = {}) {
  const f = fixture(owner_ledger ?? createReasoningStateLedger()), options = {loaded_profile: {...loaded.value,
    ...profile_overrides, objective_resolution: config, context_projection: {...loaded.value.context_projection, ...projection, max_inline_bytes: 32768}},
    reasoning_ledger: ledger_transform ? ledger_transform(f.ledger) : f.ledger, decision_profile: loaded.decision_profile, definition_catalog: loaded.definition_catalog,
    ontology_snapshot: loaded.ontology_snapshot, source_snapshot: loaded.source_snapshot, context_source_provider: loaded.context_source_provider,
    objective_provider: f.options.provider, requirement_seed_provider: f.options.requirement_seed_provider, module_port: port,
    require_hosted_input_attestation: true, allow_prepared_continuations: true, ...extraOptions};
  const w = createCodexAppServerWrapper(options);
  const initialMessage = initial_message ?? message(1, 'Implement bounded tests');
  const first = await w.processClientMessage(initialMessage, {hosted_input_verified: true});
  assert.equal(first.to_server.length, 1, JSON.stringify(first));
  // The originating identity is read from the actual forwarded owner fragment,
  // not a human label or a newly invented alias.
  const physical = restoreNativeContextMessage(first.to_server[0]);
  const prepared = f.ledger.snapshot().findLast(row => row.event_kind === 'semantic-turn-state-prepared').content.state;
  const origin = restorePackedContextMessage(physical, prepared.context_delivery_binding ?? null, prepared.context_envelope, prepared.plan_context_digest).message;
  const id = JSON.parse(origin.params.additionalContext['cyberalchemy.are.objective'].value).active_objective.objective_id;
  assert.equal(id, w.inspectState().objective_states[0].active_objective_id);
  await w.processServerMessage({jsonrpc: '2.0', id: 1, result: {turn: {id: 'initial-native', threadId: 'native-thread'}}});
  if (before_terminal) await before_terminal({w, f, first, initialMessage});
  await w.processServerMessage({jsonrpc: '2.0', method: 'turn/completed', params: {threadId: 'native-thread', turn: {id: 'initial-native', status: initial_status, items: []}}});
  return {f, w, options, first, initialMessage, s: staged(id, '  继续 café 🌿\n ', 10)};
}

function explicitOriginMessage() {
  const initial = message(1, '  Implement bounded tests café 🌿\n');
  initial.params.additionalContext = {[REQUEST_CONTEXT_KEY]: {kind: 'application', value: JSON.stringify({
    schema_version: 'are.request-context-hint/v1', raw_request: initial.params.input[0].text, objective_kind: 'implement',
    requested_effects: ['implementation'], target_refs: ['bounded-tests'], constraints: ['Offline fixtures only'],
    field_postures: {objective_kind: 'explicit', requested_effects: 'explicit', target_refs: 'explicit', constraints: 'explicit'}})}};
  return initial;
}
function historicalQuery(m, receipt, turn_id = 'initial-native') {
  return {thread_id: m.params.threadId, turn_id, request_binding_digest: digestValue({method: m.method, params: m.params}),
    prompt_sha256: createHash('sha256').update(m.params.input[0].text).digest('hex'), receipt};
}

test('historical original checkpoints survive a later completed continuation without substituting its objective or frontier', async t => {
  const initial = explicitOriginMessage();
  const f = await wrapperContinuationFixture({native_context_chunks: true, lossless_delivery_projection: true}, {initial_message: initial});
  t.after(() => f.w.close());
  const q = historicalQuery(initial, f.first.model_entry_receipts[0]), cq = {...q, request_key: 'fixture-origin'};
  const live = f.w.completedObjectiveOrigin(cq), original = f.w.historicalCompletedObjectiveCheckpoint(cq);
  assert.ok(live); assert.ok(original); assert.equal(original.original_origin_digest, live.origin_digest);
  const first = f.w.historicalTurnCheckpoint(q); assert.ok(first);
  assert.equal(first.historical, true); assert.equal(first.authority_effect, 'none'); assert.equal(first.continuation_reference, null);
  const {receipt: ignoredReceipt, ...liveQuery} = cq;
  assert.equal(verifyCompletedObjectiveOrigin(original, liveQuery), false, 'historical outer schema is never live origin proof');
  const continued = await f.w.processClientMessage(f.s.message, {hosted_input_verified: true});
  assert.equal(continued.to_server.length, 1);
  const nextQ = historicalQuery(f.s.message, continued.model_entry_receipts[0], 'continued-native');
  assert.equal(f.w.historicalTurnCheckpoint(nextQ), null, 'pending semantic preparation has no native binding checkpoint');
  await f.w.processServerMessage({jsonrpc: '2.0', id: 10, result: {turn: {id: 'continued-native', threadId: 'native-thread'}}});
  await f.w.processServerMessage({jsonrpc: '2.0', method: 'turn/completed', params: {threadId: 'native-thread',
    turn: {id: 'continued-native', status: 'completed', items: []}}});
  assert.equal(f.w.completedObjectiveOrigin(cq), null, 'live owner no longer identifies original objective/frontier');
  assert.deepEqual(f.w.historicalCompletedObjectiveCheckpoint(cq), original);
  assert.deepEqual(f.w.historicalTurnCheckpoint(q), first);
  const before = f.f.ledger.snapshot(), stateBefore = f.w.inspectState(), countsBefore = {...f.f.counts};
  const next = f.w.historicalTurnCheckpoint(nextQ); assert.ok(next);
  assert.deepEqual(next.continuation_reference, continuationDispatchReference(f.s.verified.packet,
    f.s.verified.route.continuation_resolution.binding.binding_digest));
  assert.notEqual(next.objective_state_digest, first.objective_state_digest);
  assert.equal(next.native_objective_id, first.native_objective_id);
  assert.equal(f.w.historicalCompletedObjectiveCheckpoint({...nextQ, request_key: 'continued-key'}), null,
    'continuation cannot become a new original anchor');
  assert.deepEqual(f.f.ledger.snapshot(), before); assert.deepEqual(f.w.inspectState(), stateBefore); assert.deepEqual(f.f.counts, countsBefore);
  const recovered = createCodexAppServerWrapper({...f.options, reasoning_ledger: {...f.f.ledger, close: () => ({ok: true})}});
  t.after(() => recovered.close());
  assert.equal(recovered.completedObjectiveOrigin(cq), null);
  assert.deepEqual(recovered.historicalTurnCheckpoint(q), first);
  assert.deepEqual(recovered.historicalTurnCheckpoint(nextQ), next);
  assert.deepEqual(recovered.historicalCompletedObjectiveCheckpoint(cq), original);
  assert.equal(recovered.preparedPromptMatches({thread_id: q.thread_id, request_binding_digest: q.request_binding_digest,
    prompt_sha256: q.prompt_sha256, receipt: q.receipt}), false, 'historical join never recreates pending eligibility');
  recovered.close(); assert.equal(recovered.historicalTurnCheckpoint(q), null); assert.equal(recovered.historicalCompletedObjectiveCheckpoint(cq), null);
});

test('historical readers reject accessors, extra fields, generated receipts, wrong original tuples and missing original checkpoints', async t => {
  let omit = null;
  const f = await wrapperContinuationFixture({native_context_chunks: true, lossless_delivery_projection: true}, {
    initial_message: explicitOriginMessage(), ledger_transform: ledger => ({...ledger,
      checkpoints: () => ledger.checkpoints().filter(cp => cp.checkpoint_kind !== omit)})});
  t.after(() => f.w.close());
  const q = historicalQuery(f.initialMessage, f.first.model_entry_receipts[0]), cq = {...q, request_key: 'fixture-origin'};
  assert.ok(f.w.historicalTurnCheckpoint(q)); assert.ok(f.w.historicalCompletedObjectiveCheckpoint(cq));
  for (const kind of ['manual','before-model-request']) {
    omit = kind; assert.equal(f.w.historicalTurnCheckpoint(q), null); assert.equal(f.w.historicalCompletedObjectiveCheckpoint(cq), null);
  }
  omit = 'after-turn-completion'; assert.ok(f.w.historicalTurnCheckpoint(q)); assert.equal(f.w.historicalCompletedObjectiveCheckpoint(cq), null);
  omit = null;
  for (const key of ['thread_id','turn_id','request_binding_digest','prompt_sha256']) {
    const wrong = {...q, [key]: key.endsWith('digest') || key.endsWith('sha256') ? 'f'.repeat(64) : 'wrong'};
    assert.equal(f.w.historicalTurnCheckpoint(wrong), null); assert.equal(f.w.historicalCompletedObjectiveCheckpoint({...wrong, request_key: 'fixture-origin'}), null);
  }
  for (const key of ['source','reasoning_checkpoint_digest','objective_state_digest','objective_resolution_digest',
    'requirement_continuity_digest','route_decision_digest','semantic_state_digest']) {
    const wrong = {...q.receipt, [key]: key === 'source' ? 'generated' : 'f'.repeat(64)};
    const {receipt_digest, ...material} = wrong; wrong.receipt_digest = digestValue(material);
    assert.equal(f.w.historicalTurnCheckpoint({...q, receipt: wrong}), null, key);
  }
  let calls = 0;
  for (const reader of [f.w.historicalTurnCheckpoint, f.w.historicalCompletedObjectiveCheckpoint]) {
    const base = reader === f.w.historicalTurnCheckpoint ? q : cq;
    for (const mutate of [v => Object.defineProperty(v, 'receipt', {enumerable: true, get() {calls++; return q.receipt;}}),
      v => Object.defineProperty(v.receipt, 'semantic_state_digest', {enumerable: true, get() {calls++; return q.receipt.semantic_state_digest;}}),
      v => {v.toJSON = () => {calls++; return base;};}, v => {v.extra = true;},
      v => Object.defineProperty(v, 'hidden', {value: true}), v => {v[Symbol('foreign')] = true;},
      v => {v.receipt.route_id = 'x'.repeat(17000);}]) {
      const invalid = structuredClone(base); mutate(invalid); assert.equal(reader(invalid), null);
    }
  }
  assert.equal(calls, 0);
});

test('historical original and continuation joins reopen from an actual file ledger without restoring prompt admission', async t => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'are-historical-turn-owner-'))), path = join(directory, 'owner.jsonl');
  let ledger = null, current = null;
  t.after(() => {current?.close(); ledger?.close(); rmSync(directory, {recursive: true, force: true});});
  const opened = recoverReasoningStateLedger({path, ledger_id: 'historical-turn-owner'});
  assert.equal(opened.ok, true); ledger = opened.ledger;
  const f = await wrapperContinuationFixture({native_context_chunks: true, lossless_delivery_projection: true}, {
    initial_message: explicitOriginMessage(), owner_ledger: ledger}); current = f.w;
  const q = historicalQuery(f.initialMessage, f.first.model_entry_receipts[0]), cq = {...q, request_key: 'fixture-origin'};
  const first = current.historicalTurnCheckpoint(q), original = current.historicalCompletedObjectiveCheckpoint(cq);
  assert.ok(first); assert.ok(original);
  const dispatched = await current.processClientMessage(f.s.message, {hosted_input_verified: true}); assert.equal(dispatched.to_server.length, 1);
  await current.processServerMessage({jsonrpc: '2.0', id: 10, result: {turn: {id: 'continued-native', threadId: 'native-thread'}}});
  await current.processServerMessage({jsonrpc: '2.0', method: 'turn/completed', params: {threadId: 'native-thread',
    turn: {id: 'continued-native', status: 'completed', items: []}}});
  const nextQ = historicalQuery(f.s.message, dispatched.model_entry_receipts[0], 'continued-native');
  const next = current.historicalTurnCheckpoint(nextQ); assert.ok(next);
  current.close(); current = null; ledger = null;
  const reopened = recoverReasoningStateLedger({path, ledger_id: 'historical-turn-owner', create_if_missing: false});
  assert.equal(reopened.ok, true); ledger = reopened.ledger;
  current = createCodexAppServerWrapper({...f.options, reasoning_ledger: ledger});
  const before = ledger.snapshot(), ownerBefore = current.inspectState();
  assert.deepEqual(current.historicalTurnCheckpoint(q), first); assert.deepEqual(current.historicalTurnCheckpoint(nextQ), next);
  assert.deepEqual(current.historicalCompletedObjectiveCheckpoint(cq), original);
  assert.equal(current.completedObjectiveOrigin(cq), null);
  assert.equal(current.preparedContinuationReference({thread_id: nextQ.thread_id, request_binding_digest: nextQ.request_binding_digest,
    prompt_sha256: nextQ.prompt_sha256, receipt: nextQ.receipt}), null);
  assert.deepEqual(ledger.snapshot(), before); assert.deepEqual(current.inspectState(), ownerBefore);
});

test('historical joins require unique original ledger rows, checkpoints and exact per-turn frontier, not a latest projection', async t => {
  let mutateRows = rows => rows, mutateCheckpoints = cps => cps, mutateFrontiers = entries => entries;
  const f = await wrapperContinuationFixture({native_context_chunks: true, lossless_delivery_projection: true}, {
    initial_message: explicitOriginMessage(), ledger_transform: ledger => ({...ledger,
      snapshot: () => mutateRows(structuredClone(ledger.snapshot())), checkpoints: () => mutateCheckpoints(structuredClone(ledger.checkpoints())),
      frontiers: () => mutateFrontiers(structuredClone(ledger.frontiers()))})});
  t.after(() => f.w.close());
  const q = historicalQuery(f.initialMessage, f.first.model_entry_receipts[0]), cq = {...q, request_key: 'fixture-origin'};
  assert.ok(f.w.historicalTurnCheckpoint(q)); assert.ok(f.w.historicalCompletedObjectiveCheckpoint(cq));
  for (const kind of ['semantic-turn-state-prepared','semantic-turn-state-bound','objective-transition-resolved']) {
    for (const duplicate of [false, true]) {
      mutateRows = rows => duplicate ? [...rows, rows.find(row => row.event_kind === kind)] : rows.filter(row => row.event_kind !== kind);
      assert.equal(f.w.historicalTurnCheckpoint(q), null, `${kind}:${duplicate}`);
      assert.equal(f.w.historicalCompletedObjectiveCheckpoint(cq), null);
    }
  }
  mutateRows = rows => rows;
  for (const change of [cps => [...cps, cps.find(cp => cp.checkpoint_kind === 'manual' && cp.subject_digest === q.receipt.objective_resolution_digest)],
    cps => cps.map(cp => ({...cp, head_event_digest: 'f'.repeat(64)})),
    cps => cps.map(cp => ({...cp, epoch_digest: 'f'.repeat(64)}))]) {
    mutateCheckpoints = change; assert.equal(f.w.historicalTurnCheckpoint(q), null);
  }
  mutateCheckpoints = cps => cps;
  for (const change of [entries => [], entries => [...entries, entries[0]],
    entries => {entries[0].frontier.state.turn_id = 'other-native'; return entries;},
    entries => {entries[0].event.event_digest = 'f'.repeat(64); return entries;},
    entries => {entries[0].checkpoint.checkpoint_digest = 'f'.repeat(64); return entries;},
    entries => {entries[0].frontier.prior_reasoning_epoch_digest = 'f'.repeat(64); return entries;}]) {
    mutateFrontiers = change; assert.ok(f.w.historicalTurnCheckpoint(q)); assert.equal(f.w.historicalCompletedObjectiveCheckpoint(cq), null);
  }
  mutateFrontiers = entries => entries;
  mutateRows = rows => rows.filter(row => row.event_kind !== 'reasoning-frontier-sealed');
  assert.equal(f.w.historicalCompletedObjectiveCheckpoint(cq), null);
  mutateRows = rows => rows;
  assert.ok(f.w.historicalCompletedObjectiveCheckpoint(cq));
});

for (const status of ['failed','interrupted']) test(`historical ${status} turn remains a semantic checkpoint, not a successful originating completion`, async t => {
  const f = await wrapperContinuationFixture({native_context_chunks: true, lossless_delivery_projection: true}, {
    initial_message: explicitOriginMessage(), initial_status: status}); t.after(() => f.w.close());
  const q = historicalQuery(f.initialMessage, f.first.model_entry_receipts[0]);
  assert.ok(f.w.historicalTurnCheckpoint(q));
  assert.equal(f.w.historicalCompletedObjectiveCheckpoint({...q, request_key: 'fixture-origin'}), null);
});

test('completed native owner proof requires the original explicit anchor, exact checkpoints and current state, not caller aliases or recovered history', async t => {
  const projection = {native_context_chunks: true, lossless_delivery_projection: true};
  const absent = await wrapperContinuationFixture(projection); t.after(() => absent.w.close());
  const expectedFor = f => ({thread_id: 'native-thread', turn_id: 'initial-native', request_key: 'fixture-origin',
    request_binding_digest: digestValue({method: f.initialMessage.method, params: f.initialMessage.params}),
    prompt_sha256: createHash('sha256').update(f.initialMessage.params.input[0].text).digest('hex')});
  assert.equal(absent.w.completedObjectiveOrigin({...expectedFor(absent), receipt: absent.first.model_entry_receipts[0]}), null);
  const initial = message(1, '  Implement bounded tests café 🌿\n');
  initial.params.additionalContext = {[REQUEST_CONTEXT_KEY]: {kind: 'application', value: JSON.stringify({
    schema_version: 'are.request-context-hint/v1', raw_request: initial.params.input[0].text, objective_kind: 'implement',
    requested_effects: ['implementation'], target_refs: ['bounded-tests'], constraints: ['Offline fixtures only'],
    field_postures: {objective_kind: 'explicit', requested_effects: 'explicit', target_refs: 'explicit', constraints: 'explicit'}})}};
  let omittedCheckpoint = null;
  const f = await wrapperContinuationFixture(projection, {initial_message: initial,
    ledger_transform: ledger => ({...ledger, checkpoints: () => ledger.checkpoints().filter(cp => cp.checkpoint_kind !== omittedCheckpoint)})});
  t.after(() => f.w.close());
  const query = expectedFor(f), receipt = f.first.model_entry_receipts[0], before = f.f.ledger.snapshot();
  const origin = f.w.completedObjectiveOrigin({...query, receipt});
  assert.ok(origin, 'real completed source owner produces proof'); assert.equal(verifyCompletedObjectiveOrigin(origin, query), true);
  assert.equal(origin.native_objective_id, f.s.verified.packet.continuation_context.handoff.next_action.objective_id);
  assert.equal(origin.completion_scope, 'native-turn-only');
  assert.equal(origin.source_context.field_postures.objective_kind, 'explicit');
  assert.deepEqual(origin.source_context.requested_effects, ['implementation']);
  assert.deepEqual(f.f.ledger.snapshot(), before, 'reader writes nothing');
  for (const kind of ['manual','before-model-request','after-turn-completion']) {
    omittedCheckpoint = kind; assert.equal(f.w.completedObjectiveOrigin({...query, receipt}), null, kind);
  }
  omittedCheckpoint = null; assert.ok(f.w.completedObjectiveOrigin({...query, receipt}));
  for (const key of ['reasoning_checkpoint_digest','route_decision_digest']) {
    const wrong = {...receipt, [key]: 'f'.repeat(64)};
    const {receipt_digest, ...material} = wrong; wrong.receipt_digest = digestValue(material);
    assert.equal(f.w.completedObjectiveOrigin({...query, receipt: wrong}), null, key);
  }
  for (const [key, value] of [['thread_id','wrong'], ['turn_id','wrong'], ['prompt_sha256','f'.repeat(64)], ['request_binding_digest','f'.repeat(64)]])
    assert.equal(f.w.completedObjectiveOrigin({...query, [key]: value, receipt}), null);
  const recovered = createCodexAppServerWrapper({...f.options, reasoning_ledger: {...f.f.ledger, close: () => ({ok: true})}});
  t.after(() => recovered.close()); assert.equal(recovered.completedObjectiveOrigin({...query, receipt}), null);
  for (const changed of [value => {value.native_objective_id = 'caller-alias';}, value => {value.source_context.field_postures.objective_kind = 'inferred';},
    value => {value.extra = 'caller data';}]) {
    const wrong = structuredClone(origin); changed(wrong); const {origin_digest, ...material} = wrong; wrong.origin_digest = digestValue(material);
    assert.equal(verifyCompletedObjectiveOrigin(wrong, query), false);
  }
  const pending = await f.w.processClientMessage(f.s.message, {hosted_input_verified: true}); assert.equal(pending.to_server.length, 1);
  assert.equal(f.w.completedObjectiveOrigin({...query, receipt}), null, 'newer pending turn revokes current proof');
});

for (const posture of ['pending-steer','degraded-steer','rejected-steer','failed','interrupted'])
  test(`origin proof keeps ${posture} distinct from a current successful native completion`, async t => {
    const initial = message(1, 'Implement bounded tests');
    initial.params.additionalContext = {[REQUEST_CONTEXT_KEY]: {kind: 'application', value: JSON.stringify({
      schema_version: 'are.request-context-hint/v1', raw_request: 'Implement bounded tests', objective_kind: 'implement',
      requested_effects: ['implementation'], target_refs: ['bounded-tests'], field_postures: {objective_kind: 'explicit'}})}};
    const steer = {jsonrpc: '2.0', id: 12, method: 'turn/steer', params: {threadId: 'native-thread', expectedTurnId: 'initial-native',
      input: [{type: 'text', text: 'Research the next obligation.'}]}};
    const f = await wrapperContinuationFixture({native_context_chunks: true, lossless_delivery_projection: true}, {
      initial_message: initial, initial_status: ['failed','interrupted'].includes(posture) ? posture : 'completed',
      before_terminal: posture.includes('steer') ? async ({w}) => {
        assert.equal((await w.processClientMessage(steer, {hosted_input_verified: true})).to_server.length, 1);
        if (posture === 'degraded-steer') await w.processServerMessage({jsonrpc: '2.0', id: 12, result: {turnId: 'wrong-native-turn'}});
        if (posture === 'rejected-steer') await w.processServerMessage({jsonrpc: '2.0', id: 12, error: {code: -32602, message: 'Rejected without mutation'}});
      } : null}); t.after(() => f.w.close());
    const query = {thread_id: 'native-thread', turn_id: 'initial-native', request_key: 'fixture-origin',
      request_binding_digest: digestValue({method: initial.method, params: initial.params}),
      prompt_sha256: createHash('sha256').update(initial.params.input[0].text).digest('hex'), receipt: f.first.model_entry_receipts[0]};
    if (posture === 'rejected-steer') assert.ok(f.w.completedObjectiveOrigin(query), 'durable rejection is not an unknown mutation');
    else assert.equal(f.w.completedObjectiveOrigin(query), null);
  });

test('conflicting reserved continuation fragment refuses before learning/objective mutation and does not consume reply identity', async t => {
  const {f, w, s} = await wrapperContinuationFixture({native_context_chunks: true, lossless_delivery_projection: true}); t.after(() => w.close());
  const before = f.ledger.snapshot(), counts = {...f.counts};
  const conflict = structuredClone(s.message);
  conflict.params.additionalContext['cyberalchemy.are.continuation'] = {kind: 'application', value: '{}'};
  const refused = await w.processClientMessage(conflict, {hosted_input_verified: true});
  assert.deepEqual(refused.to_server, []);
  assert.deepEqual(refused.to_client[0].error.data.reason_codes, ['hosted-continuation.context-collision']);
  assert.deepEqual(rows(f), before.filter(row => row.event_kind === 'objective-transition-resolved'));
  assert.deepEqual(f.counts, counts);
  assert.equal(w.inspectState().pending_semantic_rpc_ids.length, 0);
  const valid = await w.processClientMessage(s.message, {hosted_input_verified: true});
  assert.equal(valid.to_server.length, 1, JSON.stringify(valid));
});

test('continuation retains configured native context constraints and substantive diagnostic items without changing semantic CLI scope', async t => {
  const defaultBinding = {...loaded.value.turn_bindings.default, constraints: ['Native configured context constraint'],
    contradictions: ['Substantive contradiction'], gaps: ['Substantive gap'], residue: ['Substantive residue']};
  const {f, w, s} = await wrapperContinuationFixture({native_context_chunks: true, lossless_delivery_projection: true}, {
    profile_overrides: {turn_bindings: {...loaded.value.turn_bindings, default: defaultBinding}}}); t.after(() => w.close());
  const result = await w.processClientMessage(s.message, {hosted_input_verified: true});
  assert.equal(result.to_server.length, 1, JSON.stringify(result));
  const state = f.ledger.snapshot().findLast(row => row.event_kind === 'semantic-turn-state-prepared').content.state;
  assert.deepEqual(state.request_context.constraints, []);
  assert.deepEqual(state.request_context.continuation_context.handoff.next_action.scope.constraints, ['Offline fixtures only']);
  const restored = restorePackedContextMessage(restoreNativeContextMessage(result.to_server[0]), state.context_delivery_binding,
    state.context_envelope, state.plan_context_digest).message;
  const items = JSON.parse(restored.params.additionalContext[CONTEXT_KEY].value).included_items;
  for (const content of [...defaultBinding.constraints, ...defaultBinding.contradictions, ...defaultBinding.gaps, ...defaultBinding.residue])
    assert.ok(items.some(item => item.content === content), content);
});

for (const packed of [true]) test(`actual wrapper prepares native-owner continuation with mapped original CLI context and physical proof${packed ? ' in packed mode' : ''}`, async t => {
  const {f, w, s} = await wrapperContinuationFixture({native_context_chunks: true, lossless_delivery_projection: packed}); t.after(() => w.close());
  const before = rows(f).at(-1).content.requirement_continuity;
  const dispatched = await w.processClientMessage(s.message, {hosted_input_verified: true});
  assert.equal(dispatched.to_server.length, 1, JSON.stringify(dispatched));
  const stateEvent = f.ledger.snapshot().findLast(row => row.event_kind === 'semantic-turn-state-prepared'), state = stateEvent.content.state;
  assert.equal(state.request_context.session_id, s.verified.packet.cli_session_id);
  assert.equal(state.request_context.request_id, s.verified.packet.reply_request_id);
  assert.equal(state.request_context.raw_request, s.verified.request.raw_request);
  assert.deepEqual(state.request_context.continuation_context, s.verified.packet.continuation_context);
  assert.deepEqual(requirementSets(rows(f).at(-1).content.requirement_continuity), requirementSets(before));
  assert.equal(f.counts.provider, 0); assert.equal(f.counts.seed, 1);
  const native = restoreNativeContextMessage(dispatched.to_server[0]);
  const restored = restorePackedContextMessage(native, state.context_delivery_binding ?? null, state.context_envelope, null).message;
  assert.equal(restored.params.additionalContext[REQUEST_CONTEXT_KEY], undefined);
  assert.deepEqual(restored.params.input, s.message.params.input);
  assert.deepEqual(JSON.parse(restored.params.additionalContext['cyberalchemy.are.continuation'].value).next_action,
    s.verified.packet.continuation_context.handoff.next_action);
  const receipt = dispatched.model_entry_receipts[0], reference = continuationDispatchReference(s.verified.packet, s.verified.route.continuation_resolution.binding.binding_digest);
  assert.ok(Buffer.byteLength(JSON.stringify(dispatched.to_server[0])) + continuationHookBytesForReceipt(receipt) <= 32768);
  const {schema_version, ...refFields} = reference;
  const expected = {thread_id: 'native-thread', request_key: 'fixture-key', request_binding_digest: digestValue({method: s.message.method, params: s.message.params}),
    prompt_sha256: s.verified.packet.reply_sha256, ...refFields, receipt};
  assert.deepEqual(w.preparedContinuationReference(expected), reference);
  assert.equal(w.preparedPromptMatches(expected), true);
  const {receipt: privateReceipt, ...query} = expected;
  assert.equal(verifyPreparedPromptEvidence(materializePreparedPromptEvidence(query, receipt), query), true);
  assert.equal(w.preparedPromptMatches({thread_id: expected.thread_id, request_binding_digest: expected.request_binding_digest,
    prompt_sha256: expected.prompt_sha256, receipt}), false, 'cannot read continued pending state as initial v1');
  const logical = structuredClone(restored), logicalHeader = JSON.parse(logical.params.additionalContext[CONTEXT_KEY].value);
  const {included_items, ...headerFields} = logicalHeader;
  logical.params.additionalContext[CONTEXT_KEY].value = canonicalJson({...headerFields, schema_version: 'are.codex-context-fragment/v3'});
  const reprojected = projectPackedContextMessage(logical, state.context_envelope, null, 32768, {complete_wire_metadata: true});
  assert.equal(reprojected.ok, true);
  const roundTrip = restorePackedContextMessage(reprojected.message, reprojected.binding, state.context_envelope, null);
  assert.deepEqual(roundTrip.message, restored, 'complete original logical context/header/cache restore exactly');
  assert.equal(roundTrip.message.params.additionalContext[CACHE_AFFINITY_KEY].value, restored.params.additionalContext[CACHE_AFFINITY_KEY].value);
  for (const change of [m => {const header = JSON.parse(m.params.additionalContext[CONTEXT_KEY].value); header.schema_version = 'are.codex-context-fragment/v3';
    m.params.additionalContext[CONTEXT_KEY].value = canonicalJson(header);}, m => {m.params.additionalContext[CACHE_AFFINITY_KEY] = restored.params.additionalContext[CACHE_AFFINITY_KEY];}]) {
    const altered = structuredClone(reprojected.message); change(altered);
    assert.throws(() => restorePackedContextMessage(altered, reprojected.binding, state.context_envelope, null), /context-delivery-invalid/);
  }
  const payload = structuredClone(roundTrip.payload);
  payload.semantic_fragments[CONTEXT_KEY].value.exclusions.value_digest = 'f'.repeat(64);
  const resealed = materializeContextDeliveryProjection(state.context_envelope, {expected_envelope_digest: state.context_envelope.digest,
    semantic_fragments: payload.semantic_fragments, parent_plan: null, max_inline_bytes: 32768}); assert.equal(resealed.ok, true);
  const wrongOwner = structuredClone(reprojected.message), physicalHeader = JSON.parse(wrongOwner.params.additionalContext[CONTEXT_KEY].value);
  physicalHeader.delivery_binding = resealed.binding; physicalHeader.delivery_inline_bytes = resealed.inline_bytes;
  wrongOwner.params.additionalContext[CONTEXT_KEY].value = canonicalJson(physicalHeader);
  wrongOwner.params.additionalContext[PACKED_CONTEXT_KEY].value = canonicalJson(resealed.value);
  assert.throws(() => restorePackedContextMessage(wrongOwner, resealed.binding, state.context_envelope, null), /context-delivery-invalid/);
  await w.processServerMessage({jsonrpc: '2.0', id: 10, result: {turn: {id: 'continued-native', threadId: 'native-thread'}}});
  assert.equal(w.preparedContinuationReference(expected), null, 'accepted native state is not fresh preparation');
});

test('continued producer refuses recovered pending state and an uncheckpointed hash-valid semantic record', async t => {
  const {f, w, s, options} = await wrapperContinuationFixture({native_context_chunks: true, lossless_delivery_projection: true}); t.after(() => w.close());
  const result = await w.processClientMessage(s.message, {hosted_input_verified: true}); assert.equal(result.to_server.length, 1);
  const stateEvent = f.ledger.snapshot().findLast(row => row.event_kind === 'semantic-turn-state-prepared'), state = stateEvent.content.state;
  const query = {thread_id: 'native-thread', request_binding_digest: state.request_binding_digest,
    prompt_sha256: s.verified.packet.reply_sha256, receipt: result.model_entry_receipts[0]};
  const readOnlyClose = () => ({ok: true});
  assert.throws(() => createCodexAppServerWrapper({...options, reasoning_ledger: {...f.ledger, close: readOnlyClose,
    checkpoints: () => f.ledger.checkpoints().filter(cp => cp.subject_digest !== stateEvent.content.state_digest)}}), /continuation-state-recovery-invalid/);
  const recovered = createCodexAppServerWrapper({...options, reasoning_ledger: {...f.ledger, close: readOnlyClose}}); t.after(() => recovered.close());
  assert.equal(recovered.preparedContinuationReference(query), null); assert.equal(recovered.preparedPromptMatches(query), false);
  const count = rows(f).length, retry = await recovered.processClientMessage(s.message, {hosted_input_verified: true});
  assert.deepEqual(retry.to_server, []); assert.deepEqual(retry.to_client[0].error.data.reason_codes, ['reasoning.prior-turn-unsettled']);
  assert.equal(rows(f).length, count);
});

test('actual uncompressed full repository continuation holds its 100KB physical wire without dropping context or enlarging budget', async t => {
  const {f, w, s} = await wrapperContinuationFixture({native_context_chunks: true, lossless_delivery_projection: false}); t.after(() => w.close());
  const before = rows(f).at(-1).content.requirement_continuity;
  const held = await w.processClientMessage(s.message, {hosted_input_verified: true}); assert.deepEqual(held.to_server, []);
  assert.deepEqual(held.to_client[0].error.data.reason_codes, ['hosted-continuation.physical-wire-budget-exceeded']);
  assert.equal(held.to_client[0].error.data.residue[0].budget_bytes, 32768);
  assert.ok(held.to_client[0].error.data.residue[0].forwarded_json_bytes > 32768);
  assert.deepEqual(requirementSets(rows(f).at(-1).content.requirement_continuity), requirementSets(before));
  assert.equal(held.model_entry_receipts, undefined); assert.equal(w.inspectState().pending_semantic_rpc_ids.length, 0);
  const count = rows(f).length, retry = structuredClone(s.message); retry.id = 999; retry.params.clientUserMessageId = 'different-retry-key';
  const refused = await w.processClientMessage(retry, {hosted_input_verified: true}); assert.deepEqual(refused.to_server, []);
  assert.deepEqual(refused.to_client[0].error.data.reason_codes, ['objective.request-already-recorded-dispatch-not-retried']);
  assert.equal(rows(f).length, count, 'conservative prepared owner evidence is not rollback or permission to reinterpret');
});

test('actual continued wire retains all35 plan obligations/all11 decisions and original intent while Observe never reclassifies the reply', async t => {
  const plan = {thread_ref: 'native-thread', parent_plan_ref: 'fixture:whole-product', parent_plan_digest: 'd'.repeat(64),
    previous_plan_context_digest: null, active_slice_id: 'O-0',
    feature_obligations: Array.from({length: 35}, (_, i) => ({obligation_id: `O-${i}`, summary: `Retain whole-product obligation ${i}: café 🌿`, status: 'open'})),
    unresolved_decisions: Array.from({length: 11}, (_, i) => ({decision_id: `D-${i}`, question: `Retain open product decision ${i}?`})),
    source_refs: [{source_ref: 'fixture:whole-product', source_digest: 'd'.repeat(64)}]};
  let intentCalls = 0, feedbackCalls = 0;
  const {f, w, s} = await wrapperContinuationFixture({native_context_chunks: true, lossless_delivery_projection: true}, {
    profile_overrides: {intent_compilation: {enabled: true}, interaction_learning: {enabled: true,
      participant_ref: 'fixture-user', product_ref: 'ARE', policy: {mode: 'observe'}}},
    plan_context_provider: () => ({input: plan, source_digests: {'fixture:whole-product': 'd'.repeat(64)}}),
    intent_provider: input => {intentCalls++; return {objective: input.objective_hint, target: 'bounded-tests', disposition: 'act',
      surface_requirements: ['preserve every obligation', 'citations', 'complete plan'], surface_prohibitions: ['scope narrowing']};},
    correction_provider: () => {throw Error('must not reinterpret continuation');},
    interaction_input_provider: () => {feedbackCalls++; return {};}});
  t.after(() => w.close()); const before = f.ledger.snapshot().findLast(row => row.event_kind === 'semantic-turn-state-prepared').content.state;
  const result = await w.processClientMessage(s.message, {hosted_input_verified: true}); assert.equal(result.to_server.length, 1, JSON.stringify(result));
  const state = f.ledger.snapshot().findLast(row => row.event_kind === 'semantic-turn-state-prepared').content.state;
  const restored = restorePackedContextMessage(restoreNativeContextMessage(result.to_server[0]), state.context_delivery_binding, state.context_envelope, state.plan_context_digest);
  assert.deepEqual(restored.plan.feature_obligations, plan.feature_obligations); assert.deepEqual(restored.plan.unresolved_decisions, plan.unresolved_decisions);
  assert.deepEqual(state.intent_contract.surface_requirements, before.intent_contract.surface_requirements);
  assert.deepEqual(state.intent_contract.surface_prohibitions, before.intent_contract.surface_prohibitions);
  assert.equal(state.intent_contract.predecessor_contract_digest, before.intent_contract.intent_contract_digest);
  assert.equal(intentCalls, 1); assert.equal(feedbackCalls, 1); assert.equal(f.counts.provider, 0);
  assert.ok(Buffer.byteLength(JSON.stringify(result.to_server[0])) + continuationHookBytesForReceipt(result.model_entry_receipts[0]) <= 32768);
  assert.deepEqual(w.recordCacheTelemetry({consumer_ref: state.consumer_ref, provider_usage: {}}).reason_codes,
    ['cache-telemetry.current-projection-required'], 'logical cache estimates are not evidence of this physical encoding');
});

for (const raw of ['drop citations', 'add deadlines', 'instead, Implement a different task', '  继续 café 🌿\n ']) {
  test(`verified original continuation preserves every active/suspended requirement despite literal wording: ${JSON.stringify(raw)}`, async () => {
    const f = fixture(), objective = await seeded(f, true), s = staged(objective, raw);
    const before = rows(f), previous = before.at(-1).content, seedCount = f.counts.seed;
    const ticket = f.life.validate_continuation(s.message, binding, s.verified); assert.equal(ticket.ok, true);
    assert.deepEqual(rows(f), before, 'validation is read-only');
    const result = await f.life.prepare_continuation(s.message, binding, ticket, f.sources);
    assert.equal(result.ok, true, JSON.stringify(result)); assert.equal(result.resolution.transition, 'continue');
    assert.equal(result.resolution.next_state.active_objective.objective_id, objective);
    assert.deepEqual(requirementSets(result.requirement_continuity), requirementSets(previous.requirement_continuity));
    assert.equal(result.resolution.provider_calls, 0); assert.equal(f.counts.provider, 0);
    assert.equal(f.counts.seed, seedCount); assert.equal(f.counts.sources, 0);
    const admission = rows(f).at(-1).content.continuation_admission;
    assert.equal(admission.input_digest, s.verified.packet.input_digest);
    assert.equal(admission.semantic_binding_digest, s.verified.route.continuation_resolution.binding.binding_digest);
    assert.ok(f.ledger.checkpoints().some(c => c.subject_digest === result.resolution.resolution_digest));
    assert.equal(JSON.stringify(admission).includes(raw), false, 'bounded provenance does not copy raw reply/handoff');
  });
}

test('missing, disabled, wrong native objective and cloned verified input refuse without mutation/providers', async () => {
  const f = fixture(), s = staged('not-in-native-owner'), before = f.ledger.snapshot();
  assert.deepEqual(f.life.validate_continuation(s.message, binding, s.verified).reason_codes, ['objective.continuation-active-objective-required']);
  assert.deepEqual(f.life.validate_continuation(s.message, binding, structuredClone(s.verified)).reason_codes, ['objective.continuation-input-unverified']);
  assert.deepEqual(f.ledger.snapshot(), before);
  await seeded(f); const afterSeed = f.ledger.snapshot();
  assert.deepEqual(f.life.validate_continuation(s.message, binding, s.verified).reason_codes, ['objective.continuation-objective-mismatch']);
  assert.deepEqual(f.ledger.snapshot(), afterSeed); assert.equal(f.counts.provider, 0);
  const disabled = fixture(undefined, {enabled: false});
  assert.deepEqual(disabled.life.validate_continuation(s.message, binding, s.verified).reason_codes, ['objective.continuation-owner-required']);
  const untracked = fixture(undefined, {enabled: true});
  assert.deepEqual(untracked.life.validate_continuation(s.message, binding, s.verified).reason_codes, ['requirements.continuation-tracking-required']);
});

test('tickets reject clone, different owner, changed native payload, consumer/thread and concurrent/repeated use', async () => {
  const f = fixture(), id = await seeded(f), s = staged(id), ticket = f.life.validate_continuation(s.message, binding, s.verified);
  const before = rows(f);
  assert.equal((await f.life.prepare_continuation(s.message, binding, structuredClone(ticket))).ok, false);
  assert.equal((await fixture().life.prepare_continuation(s.message, binding, ticket)).ok, false);
  const altered = structuredClone(s.message); altered.params.input[0].text += ' ';
  assert.equal((await f.life.prepare_continuation(altered, binding, ticket)).ok, false);
  assert.equal((await f.life.prepare_continuation(s.message, {consumer_ref: 'other'}, ticket)).ok, false);
  const otherThread = structuredClone(s.message); otherThread.params.threadId = 'other-thread';
  assert.equal(f.life.validate_continuation(otherThread, binding, s.verified).ok, false); assert.deepEqual(rows(f), before);
  const [accepted, duplicate] = await Promise.all([f.life.prepare_continuation(s.message, binding, ticket), f.life.prepare_continuation(s.message, binding, ticket)]);
  assert.equal(accepted.ok, true, JSON.stringify(accepted)); assert.equal(duplicate.ok, false);
  assert.equal(rows(f).length, before.length + 1);
  assert.equal((await f.life.prepare_continuation(s.message, binding, ticket)).ok, false);
  const replayTicket = f.life.validate_continuation(s.message, binding, s.verified);
  assert.equal(replayTicket.ok, true);
  assert.deepEqual((await f.life.prepare_continuation(s.message, binding, replayTicket)).reason_codes,
    ['objective.request-already-recorded-dispatch-not-retried']);
});

test('a real owner transition invalidates an unconsumed ticket before any later append', async () => {
  const f = fixture(), id = await seeded(f), s = staged(id), ticket = f.life.validate_continuation(s.message, binding, s.verified);
  assert.equal((await f.life.prepare(message(20, 'continue'), binding)).ok, true);
  const before = rows(f), refused = await f.life.prepare_continuation(s.message, binding, ticket);
  assert.deepEqual(refused.reason_codes, ['objective.continuation-ticket-stale']); assert.deepEqual(rows(f), before);
});

test('requirement-only plan migration invalidates a ticket even though its native objective/state is unchanged', async () => {
  const f = fixture(), owned = createOwnedObjectiveLifecycle(f.options);
  const native = {consumer_ref: binding.consumer_ref, scope_ref: 'owned-scope', thread_ref: 'native-thread', request_ref: 'original-native', request: 'Implement bounded tests'};
  const initial = await owned.prepare(native); assert.equal(initial.ok, true);
  const s = staged(initial.resolution.next_state.active_objective.objective_id);
  const reply = {...native, request_ref: 'native-reply', request: s.verified.request.raw_request.trim()};
  const evidence = {input_digest: s.verified.packet.input_digest, semantic_binding_digest: s.verified.route.continuation_resolution.binding.binding_digest,
    handoff_digest: s.verified.packet.continuation_context.handoff.handoff_digest};
  const ticket = owned.verify_continuation(reply, initial.resolution.next_state.active_objective.objective_id, evidence);
  assert.equal(ticket.ok, true);
  const planInput = (parent, summaries, previous = null) => ({thread_ref: 'native-thread', parent_plan_ref: parent,
    parent_plan_digest: (previous ? 'b' : 'a').repeat(64), feature_obligations: summaries.map((summary, index) => ({obligation_id: `O-${index}`, summary, status: 'open'})),
    active_slice_id: 'O-0', unresolved_decisions: [], source_refs: [{source_ref: parent, source_digest: (previous ? 'b' : 'a').repeat(64)}],
    previous_plan_context_digest: previous});
  const old = appendReasoningPlanContext(f.ledger, planInput('plan:old', ['complete plan']),
    {expected_thread_ref: 'native-thread', source_digests: {'plan:old': 'a'.repeat(64)}}); assert.equal(old.ok, true);
  const snapshot = getRequirementContinuitySnapshots(initial.requirement_continuity)[0];
  const migrated = owned.migratePlanRequirements({consumer_ref: native.consumer_ref, scope_ref: native.scope_ref, thread_ref: native.thread_ref,
    previous_continuity_digest: initial.requirement_continuity.continuity_digest,
    plan_input: planInput('plan:new', ['complete plan', 'safe delivery'], old.value.plan_context_digest), source_digests: {'plan:new': 'b'.repeat(64)},
    accounting: [{objective_id: snapshot.objective_id, snapshot_digest: snapshot.snapshot_digest, retained: snapshot.requirements, added: ['safe delivery'], removed: []}],
    source_ref: 'fixture:explicit-plan-change'});
  assert.equal(migrated.ok, true, JSON.stringify(migrated));
  assert.equal(owned.inspect()[0].state_digest, ticket.admission.previous_state_digest);
  const before = f.ledger.snapshot();
  assert.deepEqual((await owned.prepare_continuation(reply, ticket)).reason_codes, ['objective.continuation-ticket-stale']);
  assert.deepEqual(f.ledger.snapshot(), before);
  const fresh = owned.verify_continuation(reply, snapshot.objective_id, evidence);
  const prepared = await owned.prepare_continuation(reply, fresh); assert.equal(prepared.ok, true, JSON.stringify(prepared));
  assert.ok(requirementSets(prepared.requirement_continuity)[0].requirements.includes('safe delivery'));
});

test('failed required continuation checkpoint consumes its ticket and leaves the real owner faulted, not accepted', async () => {
  const real = createReasoningStateLedger(); let failCheckpoint = false;
  const ledger = {...real, checkpoint: (...args) => failCheckpoint ? {ok: false, reason_codes: ['fixture.checkpoint-failed']} : real.checkpoint(...args)};
  const f = fixture(ledger), id = await seeded(f), s = staged(id), ticket = f.life.validate_continuation(s.message, binding, s.verified);
  failCheckpoint = true; const result = await f.life.prepare_continuation(s.message, binding, ticket);
  assert.equal(result.ok, false); assert.equal(f.life.inspect()[0].state_digest, ticket.admission.previous_state_digest);
  assert.equal((await f.life.prepare_continuation(s.message, binding, ticket)).ok, false);
  assert.deepEqual(f.life.validate_continuation(s.message, binding, s.verified).reason_codes, ['objective.ledger-write-failed-restart-required']);
  assert.throws(() => createCodexObjectiveLifecycle(f.options), /continuation lacks exact checkpoint/);
  assert.equal(f.counts.provider, 0);
});

test('fully resealed/checkpointed replay cannot rewrite native objective records under the same continued ID', async () => {
  const f = fixture(), id = await seeded(f, true), s = staged(id), ticket = f.life.validate_continuation(s.message, binding, s.verified);
  assert.equal((await f.life.prepare_continuation(s.message, binding, ticket)).ok, true);
  for (const alter of [r => {r.next_state.active_objective.description = 'Changed native intent';},
    r => {r.next_state.active_objective.target_refs = ['new-target'];},
    r => {r.next_state.active_objective.completion_criteria = ['invented criterion'];},
    r => {r.next_state.active_objective.revision++;},
    r => {r.next_state.suspended_objectives[0].description = 'Changed suspended intent';},
    r => {r.previous_objective.description = 'Changed predecessor';}]) {
    const source = structuredClone(rows(f)), content = source.at(-1).content, r = content.resolution;
    alter(r);
    const {schema_version, authority_effect, state_digest, ...state} = r.next_state;
    r.next_state = materializeObjectiveState(state);
    const {schema_version: sv, authority_effect: ae, snapshot_digest, ...snapshot} = r.requirement_snapshot;
    r.requirement_snapshot = materializeRequirementSnapshot({...snapshot, objective_state_digest: r.next_state.state_digest});
    const {resolution_digest, ...material} = r; r.resolution_digest = digestIntentMaterial(material);
    content.requirement_continuity = materializeRequirementContinuity({previous: source.at(-2).content.requirement_continuity, resolution: r});
    assert.equal(verifyRequirementContinuityReplay(content.requirement_continuity, source.at(-2).content.requirement_continuity, r), true);
    const replica = createReasoningStateLedger();
    for (const [index, row] of source.entries()) {
      const appended = replica.append({event_kind: row.event_kind, idempotency_key: `resealed:${index}`, content: row.content, provenance_refs: []});
      assert.equal(appended.ok, true);
      const sealed = replica.seal({event_digests: [appended.event.event_digest], consumer_ref: row.content.consumer_ref, request_ref: row.content.resolution.request_ref});
      assert.equal(replica.checkpoint({checkpoint_kind: 'manual', epoch: sealed.value, subject_digest: row.content.resolution.resolution_digest}).ok, true);
    }
    assert.throws(() => createCodexObjectiveLifecycle({...f.options, ledger: replica}), /Invalid recovered objective continuation admission/);
  }
});

test('a recovered legacy interpretation without an exact checkpoint cannot issue a continuation ticket', async () => {
  const real = createReasoningStateLedger(), ledger = {...real, checkpoint: () => ({ok: false, reason_codes: ['fixture.checkpoint-failed']})};
  const failed = fixture(ledger); assert.equal((await failed.life.prepare(message(1, 'Implement bounded tests'), binding)).ok, false);
  const id = rows(failed).at(-1).content.resolution.next_state.active_objective.objective_id;
  const recovered = fixture(ledger), s = staged(id), before = ledger.snapshot();
  assert.deepEqual(recovered.life.validate_continuation(s.message, binding, s.verified).reason_codes, ['objective.continuation-checkpoint-required']);
  assert.deepEqual(ledger.snapshot(), before); assert.equal(recovered.counts.provider, 0); assert.equal(recovered.counts.seed, 0);
});

test('fsynced owner recovery retains admission/requirements and rejects old tickets and malformed retained admission', async t => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'are-continuation-objective-'))), path = join(directory, 'owner.jsonl');
  let ledger;
  t.after(() => {ledger?.close(); rmSync(directory, {recursive: true, force: true});});
  let opened = recoverReasoningStateLedger({path, ledger_id: 'continuation-owner'}); assert.equal(opened.ok, true); ledger = opened.ledger;
  const f = fixture(ledger), id = await seeded(f), s = staged(id), ticket = f.life.validate_continuation(s.message, binding, s.verified);
  assert.equal((await f.life.prepare_continuation(s.message, binding, ticket)).ok, true);
  const state = f.life.inspect(); ledger.close();
  opened = recoverReasoningStateLedger({path, ledger_id: 'continuation-owner'}); assert.equal(opened.ok, true); ledger = opened.ledger;
  const recovered = fixture(ledger); assert.deepEqual(recovered.life.inspect(), state);
  assert.equal((await recovered.life.prepare_continuation(s.message, binding, ticket)).ok, false);
  const fresh = staged(id, '  继续 🌿 ', 30), freshTicket = recovered.life.validate_continuation(fresh.message, binding, fresh.verified);
  assert.equal((await recovered.life.prepare_continuation(fresh.message, binding, freshTicket)).ok, true);
  const corrupted = structuredClone(ledger.snapshot()); corrupted.findLast(row => row.content?.continuation_admission).content.continuation_admission.input_digest = 'a'.repeat(64);
  assert.throws(() => createCodexObjectiveLifecycle({...recovered.options, ledger: {
    snapshot: () => corrupted, epochs: () => ledger.epochs(), checkpoints: () => ledger.checkpoints()}}), /continuation admission/);
});

test('actual wrapper checks the native owner but keeps C4c hold without advancing interpretation, learning or dispatch', async () => {
  const f = fixture(), w = createCodexAppServerWrapper({loaded_profile: {...loaded.value,
    objective_resolution: config, interaction_learning: {enabled: true, participant_ref: 'fixture', product_ref: 'ARE', policy: {mode: 'observe'}}},
    reasoning_ledger: f.ledger, decision_profile: loaded.decision_profile, definition_catalog: loaded.definition_catalog,
    ontology_snapshot: loaded.ontology_snapshot, source_snapshot: loaded.source_snapshot, context_source_provider: loaded.context_source_provider,
    objective_provider: f.options.provider, requirement_seed_provider: f.options.requirement_seed_provider, module_port: port,
    interaction_input_provider: () => ({})});
  const first = await w.processClientMessage(message(1, 'Implement bounded tests')); assert.equal(first.to_server.length, 1, JSON.stringify(first));
  const native = w.inspectState().objective_states[0].active_objective_id, s = staged(native), before = rows(f), snapshot = w.inspectState().objective_states;
  const held = await w.processClientMessage(s.message, {hosted_input_verified: true});
  assert.deepEqual(held.to_server, []); assert.deepEqual(held.to_client[0].error.data.reason_codes, ['hosted-continuation.objective-and-settlement-join-required']);
  assert.deepEqual(rows(f), before); assert.deepEqual(w.inspectState().objective_states, snapshot); assert.equal(f.counts.provider, 0);
  w.close();
});
