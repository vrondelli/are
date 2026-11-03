import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import test from 'node:test';
import {decide} from '../../../src/decision-cli.mjs';
import {loadRepositoryProfile} from '../src/config.mjs';
import {createCodexAppServerWrapper} from '../src/wrapper.mjs';
import {createNativeSemanticModulePort} from '../../module-port/native-semantic-adapter.mjs';
import {digestValue} from '../src/canonical.mjs';
import {REQUEST_CONTEXT_KEY} from '../src/request-context.mjs';
import {createHostedContinuationInput, readHostedContinuationInput} from '../src/hosted-continuation-input.mjs';

const root = realpathSync(resolve(import.meta.dirname, '../../../../..'));
const loaded = loadRepositoryProfile(resolve(import.meta.dirname, '../profiles/repository-v1.json'), resolve(root, '..'));
assert.equal(loaded.ok, true);
const seal = packet => {const {input_digest, ...material} = packet; packet.input_digest = digestValue(material); return packet;};
function continuationFixture(raw = '  continue café 🌿\n ') {
  const scope = {objective_kind: 'implement', requested_effects: ['implementation'], target_refs: ['bounded-tests'], constraints: ['Offline tests only']};
  const input = {schema_version: 'are.cli-request/v1', session_id: 'original-cli-session', request_id: 'original-request',
    request: {raw_request: 'Implement bounded tests', ...scope, field_postures: {request_id: 'inferred', raw_request: 'explicit',
      objective_kind: 'explicit', requested_effects: 'inferred', target_refs: 'inferred', constraints: 'inferred', evidence_refs: 'absent'}}};
  const route = decide('route', input);
  const result = decide('continue', {...input, previous_receipt: route.receipt, continuation: {
    completion: {completion_id: 'fixture-complete', status: 'completed', continuation_required: true, evidence_refs: ['fixture']},
    options: [{option_id: 'next-test', route_id: 'CA2-ROUTE-IMPLEMENT', effect_classes: ['implementation'], reversible: true, owner_gate_ref: 'Fixture'}],
    next_action: {objective_id: 'native-objective-not-yet-joined', action_id: 'next-test', description: 'Run the next bounded test',
      scope, authorization_ref: 'user:fixture'}}});
  const handoff = result.result.handoff;
  assert.ok(handoff);
  const entry = {thread_id: 'native-thread', status: 'active', handoff, admission: null, terminal: null,
    reply: {cwd: root, raw_reply: raw, reply_request_id: 'cli-reply', continuation_plan: null,
      semantic_assessment: {schema_version: 'are.semantic-continuation-assessment/v1', session_id: handoff.session_id,
        reply_request_id: 'cli-reply', reply_sha256: createHash('sha256').update(raw).digest('hex'),
        handoff_digest: handoff.handoff_digest, decision: 'continue', scope_changed: false, assessment_source: 'caller-semantic'}}};
  const packet = structuredClone(createHostedContinuationInput(entry));
  const hint = {schema_version: 'are.request-context-hint/v1', raw_request: raw, hosted_continuation_input: packet};
  const message = {jsonrpc: '2.0', id: 1, method: 'turn/start', params: {threadId: entry.thread_id,
    input: [{type: 'text', text: raw}], additionalContext: {[REQUEST_CONTEXT_KEY]: {kind: 'application', value: JSON.stringify(hint)}}}};
  return {entry, packet, hint, message, materialize() {message.params.additionalContext[REQUEST_CONTEXT_KEY].value = JSON.stringify(hint); return message;}};
}
const read = message => readHostedContinuationInput(message, true, loaded.decision_profile, createNativeSemanticModulePort());

test('actual wrapper rejects a signed continuation with no retained native objective before interpretation', async () => {
  let providerCalls = 0;
  const f = continuationFixture(), instance = createCodexAppServerWrapper({
    loaded_profile: {...loaded.value, objective_resolution: {enabled: true, requirement_tracking: true},
      interaction_learning: {enabled: true, participant_ref: 'fixture-user', product_ref: 'fixture-product', policy: {mode: 'observe'}}},
    objective_provider: () => {providerCalls++; throw new Error('Must not interpret a held reply');},
    requirement_seed_provider: () => {providerCalls++; throw new Error('Must not infer new requirements');},
    interaction_input_provider: () => {providerCalls++; return {feedback: {quote: 'continue', instruction: 'Do not reinterpret'}};},
    decision_profile: loaded.decision_profile,
    definition_catalog: loaded.definition_catalog, ontology_snapshot: loaded.ontology_snapshot,
    source_snapshot: loaded.source_snapshot, context_source_provider: loaded.context_source_provider});
  const before = instance.ledger.snapshot();
  for (const verified of [false, true]) {
    const result = await instance.processClientMessage(f.message, {hosted_input_verified: verified});
    assert.deepEqual(result.to_server, []);
    assert.deepEqual(result.to_client[0]?.error?.data?.reason_codes,
      [verified ? 'objective.continuation-active-objective-required' : 'hosted-continuation.input-unverified']);
  }
  const changes = instance.ledger.snapshot().slice(before.length);
  assert.equal(changes.some(row => /objective-transition|interaction-learning|model-entry|context-envelope-created/.test(row.event_kind)), false);
  assert.equal(instance.inspectState().pending_turn_count ?? 0, 0);
  assert.equal(providerCalls, 0);
});

test('signed exact mapping preserves untouched CLI identity, literal Unicode and complete handoff scope', () => {
  const f = continuationFixture(), result = read(f.message);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.value.request.session_id, f.entry.handoff.session_id);
  assert.equal(result.value.request.request_id, 'cli-reply');
  assert.equal(result.value.request.raw_request, f.entry.reply.raw_reply);
  assert.deepEqual(result.value.request.continuation_context.handoff, f.entry.handoff);
  assert.deepEqual(result.value.route.continuation_resolution.scope, f.entry.handoff.next_action.scope);
  assert.equal(result.authority_effect, 'none');
});

test('packet digests never substitute for hosted-input attestation', () => {
  const f = continuationFixture();
  for (const attestation of [false, undefined, 'true']) {
    assert.deepEqual(readHostedContinuationInput(f.message, attestation, loaded.decision_profile).reason_codes,
      ['hosted-continuation.input-unverified']);
  }
});

test('malformed present mappings and conflicting caller scope/approval/requirements never fall back', () => {
  for (const invalid of [null, {}, 'packet']) {
    const f = continuationFixture(); f.hint.hosted_continuation_input = invalid;
    assert.equal(read(f.materialize()).ok, false);
  }
  for (const key of ['approval_context', 'continuation_context', 'objective_kind', 'requirement_seed', 'session_id']) {
    const f = continuationFixture(); f.hint[key] = 'caller-override';
    assert.deepEqual(read(f.materialize()).reason_codes, ['hosted-continuation.hint-invalid']);
  }
});

test('altered native thread, cwd, raw whitespace, multipart and broken digests are refused', () => {
  for (const change of [f => {f.message.params.threadId = 'other-thread';}, f => {f.message.params.cwd = '/different';},
    f => {f.message.params.input[0].text = f.entry.reply.raw_reply.trim();},
    f => {f.message.params.input.push({type: 'text', text: 'extra'});},
    f => {f.packet.entry_digest = 'b'.repeat(64);}]) {
    const f = continuationFixture(); change(f); assert.equal(read(f.materialize()).ok, false);
  }
});

test('resealing altered CLI IDs, semantic assessments, active ownership or profile cannot authorize', () => {
  for (const change of [p => {p.cli_session_id = 'other-cli';}, p => {p.reply_request_id = 'other-reply';},
    p => {p.continuation_context.semantic_assessment.decision = 'uncertain';},
    p => {p.continuation_context.semantic_assessment.scope_changed = true;},
    p => {p.continuation_context.host_state.status = 'consumed';},
    p => {p.continuation_context.handoff.decision_profile_digest = 'a'.repeat(64);
      const {handoff_digest, ...material} = p.continuation_context.handoff;
      p.continuation_context.handoff.handoff_digest = digestValue(material);}]) {
    const f = continuationFixture(); change(f.packet); seal(f.packet);
    assert.equal(read(f.materialize()).ok, false);
  }
});

test('no mapping leaves existing normal initial/requirement ingress unchanged; finite packet budget', () => {
  assert.deepEqual(read({params: {}}), {ok: true, value: null, authority_effect: 'none'});
  const f = continuationFixture(); delete f.hint.hosted_continuation_input; f.hint.requirement_seed = ['Retain'];
  assert.equal(read(f.materialize()).value, null);
  const huge = structuredClone(continuationFixture().entry); huge.handoff.next_action.description = 'x'.repeat(65536);
  assert.throws(() => createHostedContinuationInput(huge), /dispatch-input-invalid/);
  huge.status = 'consumed'; assert.throws(() => createHostedContinuationInput(huge), /active-reply-required/);
});
