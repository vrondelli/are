import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {digestValue} from '../packages/codex-app-server-wrapper/src/canonical.mjs';
import {materializePreparedPromptEvidence} from '../packages/codex-app-server-wrapper/src/prepared-prompt-evidence.mjs';
import {isBoundPromptProjection, preparedPromptProjection, continuationPromptProjection} from '../src/hook-projection.mjs';
import {continuationDispatchProof, continuationHookBytesForReceipt, preparedHookBytesForReceiptBytes}
  from '../packages/codex-app-server-wrapper/src/prepared-continuation-contract.mjs';
import {materializeNativeAcknowledgement} from '../packages/codex-app-server-wrapper/src/native-acknowledgement-contract.mjs';

const event = {hook_event_name: 'UserPromptSubmit', session_id: 'native-thread', turn_id: 'native-turn', cwd: '/private/cwd', prompt: ' exact ç\n'};
const expected = {thread_id: event.session_id, request_key: 'private-key', request_binding_digest: 'a'.repeat(64),
  prompt_sha256: createHash('sha256').update(event.prompt).digest('hex')};
const material = {schema_version: 'are.codex-model-entry-receipt/v1', source: 'direct', thread_ref: `backend-thread:${digestValue(event.session_id)}`,
  request_binding_digest: expected.request_binding_digest, route_id: 'CA2-ROUTE-IMPLEMENT', plan_context_digest: null, authority_effect: 'none'};
for (const key of ['forwarded_message_digest','objective_resolution_digest','objective_state_digest','objective_id_digest',
  'requirement_continuity_digest','route_decision_digest','context_envelope_digest','semantic_state_digest','reasoning_checkpoint_digest']) material[key] = 'b'.repeat(64);
const evidence = materializePreparedPromptEvidence(expected, {...material, receipt_digest: digestValue(material)});
const admission = {native_turn_id: event.turn_id, event_digest: digestValue(event), prepared_evidence_digest: evidence.evidence_digest,
  model_entry_receipt_digest: evidence.model_entry_receipt.receipt_digest, status: 'consumed'};
const observation = {ok: true, kind: 'prepared', event_digest: admission.event_digest, admission_digest: digestValue(admission), evidence};
const reference = {schema_version: 'are.continuation-dispatch-reference/v1', input_digest: '1'.repeat(64),
  entry_digest: '2'.repeat(64), handoff_digest: '3'.repeat(64), semantic_binding_digest: '4'.repeat(64)};
const {schema_version: referenceSchema, ...referenceFields} = reference;
const continuedEvidence = materializePreparedPromptEvidence({...expected, ...referenceFields}, evidence.model_entry_receipt);
const continuedAdmission = {native_turn_id: event.turn_id, event_digest: digestValue(event), binding_digest: '5'.repeat(64),
  dispatch_proof: continuationDispatchProof(reference, continuedEvidence)};
const continuedObservation = {ok: true, kind: 'prepared-continuation', evidence: continuedEvidence,
  event_digest: continuedAdmission.event_digest, hook_binding_digest: continuedAdmission.binding_digest, admission_digest: digestValue(continuedAdmission)};

for (const continued of [false, true]) test(`acknowledged ${continued ? 'v4' : 'v3'} command/MCP shared projection remains native-bound, redacted and exactly charged`, () => {
  const row = {kind: 'turn-start-accepted', thread_ref: evidence.thread_ref, turn_ref: digestValue(event.turn_id),
    request_key_digest: digestValue(expected.request_key), request_digest: expected.request_binding_digest, response_digest: '6'.repeat(64)};
  const ack = materializeNativeAcknowledgement({...expected, native_turn_id: event.turn_id, connection_epoch_digest: '7'.repeat(64),
    host_observation: {...row, observation_digest: digestValue(row)}, model_entry_receipt: evidence.model_entry_receipt});
  const selected = materializePreparedPromptEvidence({...expected, ...(continued ? referenceFields : {}), native_turn_id: event.turn_id,
    acknowledgement_digest: ack.acknowledgement_digest, connection_epoch_digest: ack.connection_epoch_digest}, evidence.model_entry_receipt,
  {acknowledgement: ack, binding_checkpoint_digest: '8'.repeat(64)});
  const consumed = continued ? {...continuedAdmission, dispatch_proof: continuationDispatchProof(reference, selected)}
    : {...admission, prepared_evidence_digest: selected.evidence_digest};
  const observed = {...(continued ? continuedObservation : observation), evidence: selected, admission_digest: digestValue(consumed)};
  const projection = (continued ? continuationPromptProjection : preparedPromptProjection)(observed, event);
  assert.equal(isBoundPromptProjection(projection, event), true);
  const text = projection.stdout.hookSpecificOutput.additionalContext;
  const charged = preparedHookBytesForReceiptBytes(Buffer.byteLength(JSON.stringify(selected.model_entry_receipt)),
    {continuation: continued, acknowledged: true});
  assert.equal(Buffer.byteLength(text), charged); assert.ok(charged < 4096);
  if (continued) assert.equal(charged, continuationHookBytesForReceipt(selected.model_entry_receipt, {acknowledged: true}));
  for (const privateValue of [event.prompt, event.session_id, event.turn_id, event.cwd, expected.request_key]) assert.equal(text.includes(privateValue), false);
  for (const changed of [{turn_id: 'foreign'}, {session_id: 'foreign'}, {prompt: event.prompt.trim()}])
    assert.equal(isBoundPromptProjection(projection, {...event, ...changed}), false);
  assert.equal((continued ? preparedPromptProjection : continuationPromptProjection)(observed, event).ok, false);
  if (continued) {
    const coerced = [observed.hook_binding_digest];
    const invalid = {...observed, hook_binding_digest: coerced, admission_digest: digestValue({...consumed, binding_digest: coerced})};
    assert.equal(continuationPromptProjection(invalid, event).ok, false, 'resealed arrays cannot stand in for primitive fixed64');
  }
});

test('continuation projection is closed, v2-only, actual-event-bound, digest-only and has an exact physical byte budget', () => {
  const projection = continuationPromptProjection(continuedObservation, event);
  assert.equal(isBoundPromptProjection(projection, event), true);
  const text = projection.stdout.hookSpecificOutput.additionalContext;
  assert.equal(Buffer.byteLength(text), continuationHookBytesForReceipt(continuedEvidence.model_entry_receipt));
  for (const privateValue of [event.prompt, event.session_id, event.turn_id, event.cwd, expected.request_key]) assert.equal(text.includes(privateValue), false);
  for (const changes of [{session_id: 'foreign'}, {turn_id: 'foreign'}, {prompt: event.prompt.trim()}, {cwd: '/foreign'}, {model: 'changed'}])
    assert.equal(isBoundPromptProjection(projection, {...event, ...changes}), false);
  assert.equal(preparedPromptProjection({...observation, evidence: continuedEvidence}, event).ok, false);
  assert.equal(continuationPromptProjection({...continuedObservation, evidence}, event).ok, false);
  for (const changes of [{schema_version: 'unknown'}, {hook_binding_digest: 'f'.repeat(64)}, {admission_digest: 'f'.repeat(64)},
    {extra: true}, {prepared_evidence: {...continuedEvidence, schema_version: 'are.gateway-prepared-prompt/v1'}}]) {
    const altered = {...projection, stdout: {hookSpecificOutput: {...projection.stdout.hookSpecificOutput,
      additionalContext: JSON.stringify({...JSON.parse(text), ...changes})}}};
    assert.equal(isBoundPromptProjection(altered, event), false);
  }
});

test('strict prepared projection is closed, actual-event-bound, bounded and digest-only', () => {
  const value = preparedPromptProjection(observation, event);
  assert.equal(isBoundPromptProjection(value, event), true); assert.equal(isBoundPromptProjection(value), false);
  const text = value.stdout.hookSpecificOutput.additionalContext;
  assert.ok(Buffer.byteLength(text) < 4096);
  for (const privateValue of [event.prompt, event.session_id, event.turn_id, event.cwd, expected.request_key]) assert.equal(text.includes(privateValue), false);
});

test('changed native event, raw whitespace, cwd, thread, turn or metadata cannot reuse a prepared projection', () => {
  const value = preparedPromptProjection(observation, event);
  for (const changes of [{session_id: 'foreign'}, {turn_id: 'foreign'}, {prompt: event.prompt.trim()}, {cwd: '/foreign'}, {model: 'changed'}]) {
    assert.equal(isBoundPromptProjection(value, {...event, ...changes}), false);
  }
});

test('prepared projection rejects extra fields, wrong digest, body prefixes and resealed authorizing proof', () => {
  const value = preparedPromptProjection(observation, event);
  const mutate = change => ({...value, stdout: {hookSpecificOutput: {...value.stdout.hookSpecificOutput,
    additionalContext: JSON.stringify({...JSON.parse(value.stdout.hookSpecificOutput.additionalContext), ...change})}}});
  for (const changes of [{extra: true}, {admission_digest: 'f'.repeat(64)}, {event_digest: 'f'.repeat(64)},
    {authority_effect: 'approved'}, {prepared_evidence: {...evidence, extra: true}}]) assert.equal(isBoundPromptProjection(mutate(changes), event), false);
  assert.equal(isBoundPromptProjection({...value, stdout: {hookSpecificOutput: {...value.stdout.hookSpecificOutput,
    additionalContext: 'injected context\n' + value.stdout.hookSpecificOutput.additionalContext}}}, event), false);
  assert.equal(preparedPromptProjection({...observation, admission_digest: 'f'.repeat(64)}, event).ok, false);
});
