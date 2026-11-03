import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {loadVerifiedRepositoryRuntimeBundle} from '../../codex-app-server-wrapper/index.mjs';
import {composeContextLifecycle, restorePackedContextEnvelope, verifyContextEnvelopeIntegrity,
  materializeContextDeliveryProjection, packLosslessContext} from '../index.mjs';
import {sealPackedContextEnvelope} from '../src/packed-context-envelope.mjs';
import {canonicalJson, digestValue} from '../src/canonical.mjs';
import {createNativeSemanticModulePort} from '../../module-port/native-semantic-adapter.mjs';

const runtime = loadVerifiedRepositoryRuntimeBundle(new URL('../../codex-app-server-wrapper/profiles/repository-runtime-v1.json', import.meta.url).pathname);
assert.equal(runtime.ok, true);
const catalog = JSON.parse(readFileSync(new URL('./fixtures/definition-catalog.json', import.meta.url)));
const snapshot = JSON.parse(readFileSync(new URL('./fixtures/ontology-snapshot.json', import.meta.url)));
const content = 'Preserve every mandatory source and the complete finishing plan. '.repeat(90);
const supplemental = Array.from({length: 8}, (_, i) => ({context_item_id: `full-context:${i}`,
  item_kind: 'supplemental-context', source_ref: 'fixture://complete-source', source_digest: digestValue(content),
  content, match_terms: ['Research']}));
function input(packed = true, previous = null, turn = 'one') {
  return {request_context: {schema_version: 'are.request-context/v1', request_id: 'owner-packed-test',
    raw_request: 'Research current context management approaches.', objective_kind: 'research',
    requested_effects: [], target_refs: [], constraints: ['Retain all sources'], evidence_refs: ['fixture']},
  decision_profile: runtime.decision_profile,
  definition: {catalog, seed_definition_ids: ['RequestContext'], universal_relation_classes: ['requires']},
  ontology: {snapshot, initial_node_ids: ['Request'], required_edge_ids: [], omission_candidate_ids: ['Unrelated']},
  supplemental_context_items: supplemental,
  authority_posture: 'candidate-context-only', effect_posture: 'non-effectful',
  view: {lane: 'interaction-bound', consumer_ref: 'fixture-owner', interaction_id: 'fixture-interaction',
    purpose: 'offline owner test', source_epoch: 'fixture-epoch', turn_id: turn},
  current_sources: [{source_identity: catalog.source_identity, source_digest: catalog.source_digest},
    {source_identity: snapshot.source_identity, source_digest: snapshot.snapshot_digest}],
  previous_envelope: previous, previous_envelope_digest: previous?.digest,
  projection_policy: {max_inline_bytes: 32768, ...(packed ? {envelope_representation: 'owner-lossless/v1'} : {})}};
}
const compose = value => composeContextLifecycle(value, {module_port: createNativeSemanticModulePort()});
const issued = () => {const result = compose(input()); assert.equal(result.ok, true, JSON.stringify(result.context_envelope)); return result.value.context_envelope;};

test('packing precedes literal refusal and restores every mandatory item and all owner audit evidence', () => {
  const literal = compose(input(false));
  assert.equal(literal.ok, false);
  assert.deepEqual(literal.context_envelope.reason_codes, ['context.mandatory-budget-exceeded']);
  const envelope = issued(), restored = restorePackedContextEnvelope(envelope, envelope.digest);
  assert.equal(restored.ok, true);
  assert.equal(envelope.schema_version, 'are.context-envelope/v2');
  assert.equal(envelope.inline_bytes, Buffer.byteLength(canonicalJson(envelope.value)));
  assert.ok(envelope.inline_bytes <= 32768);
  assert.ok(restored.value.inline_bytes > 32768, 'Literal selected bytes remain honest logical evidence, not a reduced counter.');
  const retained = restored.value.included_items.filter(item => item.item_kind === 'supplemental-context');
  assert.equal(retained.length, supplemental.length);
  for (const item of retained) {assert.equal(item.content, content); assert.equal(item.source_digest, digestValue(content));}
  const {included_items, ...evidence} = restored.value;
  assert.deepEqual(evidence, envelope.evidence);
  assert.equal(Object.hasOwn(envelope.value, 'included_items'), false);
  assert.equal(Object.hasOwn(envelope.evidence, 'included_items'), false);
  assert.equal(restored.value.included_item_digests.length, included_items.length);
});

test('old v1 integrity and delivery readers explicitly reject v2 rather than treating it as an inflated v1', () => {
  const envelope = issued();
  assert.equal(verifyContextEnvelopeIntegrity(envelope, envelope.digest), false);
  assert.equal(materializeContextDeliveryProjection(envelope, {expected_envelope_digest: envelope.digest}).ok, false);
  assert.equal(restorePackedContextEnvelope(envelope).ok, false);
});

test('source refresh is owner-bound, creates new identities, and does not implicitly reuse packed projections', () => {
  const first = issued(), next = compose(input(true, first, 'two'));
  assert.equal(next.ok, true);
  assert.equal(next.value.refresh_assessment.value.reuse_allowed, true);
  assert.notEqual(next.value.context_envelope.digest, first.digest);
  const restored = restorePackedContextEnvelope(next.value.context_envelope, next.value.context_envelope.digest);
  assert.equal(restored.value.projection_reuse_receipt, null);
  assert.equal(restorePackedContextEnvelope(first, next.value.context_envelope.digest).ok, false);
  const noPin = input(true, first); delete noPin.previous_envelope_digest;
  assert.equal(compose(noPin).ok, false);
  assert.equal(compose(input(false, first)).ok, false);
  assert.equal(compose({...input(), previous_envelope: restored.value}).ok, false);
});

test('selected source drift requires successor evidence and preserves the complete audit', () => {
  const first = issued(), changed = input(true, first, 'changed');
  changed.supplemental_context_items = supplemental.map((item, i) => i ? item : {...item,
    content: content + ' verified revision', source_digest: digestValue(content + ' verified revision')});
  const next = compose(changed); assert.equal(next.ok, true);
  assert.equal(next.value.refresh_assessment.value.reuse_allowed, false);
  const restored = restorePackedContextEnvelope(next.value.context_envelope, next.value.context_envelope.digest);
  assert.ok(restored.value.included_items.some(item => item.content === content + ' verified revision'));
});

test('owner refuses header, audit, selected-item and size substitutions against the retained pin', () => {
  const original = issued();
  for (const mutate of [x => {x.value.packed.body = [];}, x => {x.evidence.exclusions = [];},
    x => {x.value.max_inline_bytes = 32769;}, x => {x.inline_bytes--;}, x => {x.expanded_bytes--;},
    x => {x.value.extra = true;}, x => {delete x.evidence;}, x => {x.value.context_epoch_id += 'x';}]) {
    const changed = structuredClone(original); mutate(changed);
    assert.equal(restorePackedContextEnvelope(changed, original.digest).ok, false, mutate.toString());
  }
});

test('resealed malformed logical items and omitted audit cannot acquire owner validity', () => {
  const original = issued(), logical = restorePackedContextEnvelope(original, original.digest).value;
  const broken = structuredClone(logical); broken.included_items[0].content = 'substituted';
  assert.equal(sealPackedContextEnvelope(broken).ok, false);
  const duplicate = structuredClone(logical); duplicate.included_items.push(duplicate.included_items[0]);
  assert.equal(sealPackedContextEnvelope(duplicate).ok, false);
  const changed = structuredClone(original); delete changed.evidence.exclusions;
  changed.value.evidence_digest = digestValue(changed.evidence); changed.digest = digestValue(changed.value);
  assert.equal(restorePackedContextEnvelope(changed, changed.digest).ok, false);
});

test('unchanged physical cap counts the complete delivery header, not just the child payload', () => {
  const original = issued(), logical = structuredClone(restorePackedContextEnvelope(original, original.digest).value);
  const child = packLosslessContext(logical.included_items);
  logical.max_inline_bytes = child.inline_bytes;
  const {context_epoch_id, ...material} = logical;
  logical.context_epoch_id = `context-epoch:${digestValue(material)}`;
  assert.deepEqual(sealPackedContextEnvelope(logical).reason_codes, ['context.packed-envelope-budget-exceeded']);
  const increased = input(); increased.projection_policy.max_inline_bytes = 32769;
  assert.equal(compose(increased).ok, false);
});

test('bounded readers reject accessors and symbols without evaluating them', () => {
  const original = issued(); let calls = 0;
  const changed = structuredClone(original);
  Object.defineProperty(changed.value, 'packed', {enumerable: true, get() {calls++; return original.value.packed;}});
  assert.equal(restorePackedContextEnvelope(changed, original.digest).ok, false);
  assert.equal(calls, 0);
  const audit = structuredClone(original); audit.evidence[Symbol('bypass')] = true;
  assert.equal(restorePackedContextEnvelope(audit, original.digest).ok, false);
});

// Open Questions: real harness, native and installed acceptance remain separate.
