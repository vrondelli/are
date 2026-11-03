import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {composeContextLifecycle, verifyContextEnvelopeIntegrity,
  materializeContextDeliveryProjection, restoreContextDeliveryProjection,
  materializeOwnerBoundContextDelivery, restoreOwnerBoundContextDelivery,
  encodeShortTextSymbols, restoreShortTextSymbols, packLosslessContext, restoreLosslessContext} from '../index.mjs';
import {loadVerifiedDecisionProfile} from '../../request-decision-router/index.mjs';
import {createNativeSemanticModulePort} from '../../module-port/native-semantic-adapter.mjs';
import {digestValue} from '../src/canonical.mjs';
import {contextTextCanonicalJson, contextTextDigest} from '../src/short-text-symbols.mjs';

const root = fileURLToPath(new URL('../../../../../../', import.meta.url));
const loaded = loadVerifiedDecisionProfile(fileURLToPath(new URL('../../request-decision-router/profiles/cyberalchemy-v1.json', import.meta.url)), root);
assert.equal(loaded.ok, true, JSON.stringify(loaded.reason_codes));
const profile = loaded.value;
const catalog = JSON.parse(readFileSync(new URL('./fixtures/definition-catalog.json', import.meta.url)));
const snapshot = JSON.parse(readFileSync(new URL('./fixtures/ontology-snapshot.json', import.meta.url)));
function lifecycle(previous = null, turn = 'one') {
  const result = composeContextLifecycle({
    request_context: {schema_version: 'are.request-context/v1', request_id: 'delivery-test',
      raw_request: 'Research current context management approaches.', objective_kind: 'research',
      requested_effects: [], target_refs: [], constraints: [], evidence_refs: ['user']},
    decision_profile: profile,
    definition: {catalog, seed_definition_ids: ['RequestContext'], universal_relation_classes: ['requires']},
    ontology: {snapshot, initial_node_ids: ['Request'], required_edge_ids: [], omission_candidate_ids: ['Unrelated']},
    authority_posture: 'candidate-context-only', effect_posture: 'non-effectful',
    view: {lane: 'interaction-bound', consumer_ref: 'delivery-test', interaction_id: 'interaction-test',
      purpose: 'bounded source test', source_epoch: 'epoch-one', turn_id: turn},
    current_sources: [{source_identity: catalog.source_identity, source_digest: catalog.source_digest},
      {source_identity: snapshot.source_identity, source_digest: snapshot.snapshot_digest}],
    previous_envelope: previous,
  }, {module_port: createNativeSemanticModulePort()});
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.value;
}
const issue = envelope => materializeContextDeliveryProjection(envelope, {
  expected_envelope_digest: envelope.digest, parent_plan: {schema_version: 'test-parent/v1', full: [1, 2, 3]},
  semantic_fragments: {owned: {kind: 'application', value: {text: 'literal @table 日本語', flags: [1, 'literal']}}}});

test('owner delivery projection binds exact original envelope and actual charged wire bytes', () => {
  const envelope = lifecycle().context_envelope, before = JSON.stringify(envelope), delivery = issue(envelope);
  assert.equal(verifyContextEnvelopeIntegrity(envelope, envelope.digest), true);
  assert.equal(delivery.ok, true, JSON.stringify(delivery));
  assert.equal(delivery.inline_bytes, Buffer.byteLength(JSON.stringify(delivery.value)));
  assert.ok(delivery.inline_bytes <= 32768);
  assert.equal(JSON.stringify(envelope), before, 'No counter change on the unchanged expanded envelope.');
  assert.deepEqual(restoreContextDeliveryProjection(delivery.value, delivery.binding).value.selected_context_items, envelope.value.included_items);
});

test('actual context refresh/reuse gets a fresh owner delivery identity without losing old logical items', () => {
  const first = lifecycle(), second = lifecycle(first.context_envelope.value, 'two');
  assert.equal(second.refresh_assessment.value.reuse_allowed, true);
  assert.equal(second.context_envelope.value.projection_reuse_receipt.identity_retained, false);
  assert.deepEqual(second.context_envelope.value.included_items, first.context_envelope.value.included_items);
  const before = issue(first.context_envelope), after = issue(second.context_envelope);
  assert.equal(before.ok, true); assert.equal(after.ok, true);
  assert.notEqual(before.binding.projection_digest, after.binding.projection_digest);
  assert.notEqual(before.binding.context_epoch_id, after.binding.context_epoch_id);
  assert.equal(restoreContextDeliveryProjection(before.value, after.binding).ok, false);
  assert.equal(restoreContextDeliveryProjection(after.value, after.binding).ok, true);
});

for (const mutate of [
  envelope => {envelope.digest = '0'.repeat(64);},
  envelope => {envelope.value.inline_bytes--;},
  envelope => {envelope.value.context_epoch_id = 'context-epoch:' + '0'.repeat(64);},
  envelope => {envelope.value.included_items[0].content = 'substituted';},
  envelope => {envelope.value.included_items.push(envelope.value.included_items[0]);},
]) test('envelope owner refuses mutated or resealed logical source: ' + mutate.toString(), () => {
  const original = lifecycle().context_envelope, changed = structuredClone(original);
  mutate(changed);
  if (changed.digest === original.digest) changed.digest = digestValue(changed.value);
  assert.equal(verifyContextEnvelopeIntegrity(changed, changed.digest), false);
  assert.equal(materializeContextDeliveryProjection(changed, {expected_envelope_digest: original.digest}).ok, false);
});

test('closed delivery refuses substitution, unexpected fields, foreign binding and incomplete material', () => {
  const delivery = issue(lifecycle().context_envelope);
  assert.equal(restoreContextDeliveryProjection(delivery.value, null).ok, false);
  for (const mutate of [value => {value.extra = true;}, value => {value.authority_effect = 'approved';},
    value => {value.context_envelope_digest = '0'.repeat(64);}, value => {value.packed.body = {only: 'small subset'};}]) {
    const changed = structuredClone(delivery.value); mutate(changed);
    assert.equal(restoreContextDeliveryProjection(changed, delivery.binding).ok, false);
  }
});

test('owner enforces the entire delivery witness budget without increasing or truncating it', () => {
  const envelope = lifecycle().context_envelope;
  assert.equal(materializeContextDeliveryProjection(envelope, {expected_envelope_digest: envelope.digest,
    max_inline_bytes: 32769}).ok, false);
  const tiny = materializeContextDeliveryProjection(envelope, {expected_envelope_digest: envelope.digest, max_inline_bytes: 8});
  assert.equal(tiny.ok, false); assert.deepEqual(tiny.reason_codes, ['context.delivery-budget-exceeded']);
});

test('explicit delivery v2 pairs codec, independently held binding and exact original envelope without downgrade', () => {
  const envelope = lifecycle().context_envelope;
  const delivery = materializeContextDeliveryProjection(envelope, {expected_envelope_digest: envelope.digest,
    packing_schema: 'are.lossless-context-packing/v2', parent_plan: {full: sourcePlan()}});
  function sourcePlan() {return Array.from({length: 35}, (_, n) => ({obligation: 'Retain exact requirement ' + n, digest: digestValue({n})}));}
  assert.equal(delivery.ok, true, JSON.stringify(delivery));
  assert.equal(delivery.binding.schema_version, 'are.context-delivery-binding/v2');
  assert.equal(delivery.value.schema_version, 'are.context-delivery-projection/v2');
  const restored = restoreContextDeliveryProjection(delivery.value, delivery.binding);
  assert.equal(restored.ok, true);
  assert.deepEqual(restored.value.selected_context_items, envelope.value.included_items);
  assert.deepEqual(restored.value.parent_plan.full, sourcePlan());
  for (const schema of ['are.context-delivery-binding/v1', 'unknown']) {
    assert.equal(restoreContextDeliveryProjection(delivery.value, {...delivery.binding, schema_version: schema}).ok, false);
  }
  assert.equal(restoreContextDeliveryProjection({...delivery.value, schema_version: 'are.context-delivery-projection/v1'}, delivery.binding).ok, false);
  const old = issue(envelope); assert.equal(old.value.schema_version, 'are.context-delivery-projection/v1');
  assert.equal(restoreContextDeliveryProjection(old.value, delivery.binding).ok, false);
  assert.equal(restoreContextDeliveryProjection(delivery.value, {...delivery.binding, context_epoch_id: [delivery.binding.context_epoch_id]}).ok, false);
});

test('compact delivery uses explicit paired v3 identities while preserving all selected items and old reader refusals',()=>{
  const envelope=lifecycle().context_envelope,delivery=materializeContextDeliveryProjection(envelope,{expected_envelope_digest:envelope.digest,
    packing_schema:'are.lossless-context-packing/v3',parent_plan:{full:['preserve exact plan']}});
  assert.equal(delivery.ok,true,JSON.stringify(delivery));
  assert.equal(delivery.binding.schema_version,'are.context-delivery-binding/v3');
  assert.deepEqual(restoreContextDeliveryProjection(delivery.value,delivery.binding).value.selected_context_items,envelope.value.included_items);
  for(const schema_version of ['are.context-delivery-binding/v1','are.context-delivery-binding/v2']){
    assert.equal(restoreContextDeliveryProjection(delivery.value,{...delivery.binding,schema_version}).ok,false);
  }
  assert.equal(restoreContextDeliveryProjection({...delivery.value,schema_version:'are.context-delivery-projection/v2'},delivery.binding).ok,false);
});

// Open Questions: native model/backend acceptance is not an offline owner proof.

const ownerOptions = envelope => ({expected_envelope_digest: envelope.digest,
  parent_plan: {feature_obligations: Array.from({length: 35}, (_, n) => ({id: 'obligation-' + n, full: 'retain exact requirement source ' + n})),
    unresolved_decisions: Array.from({length: 11}, (_, n) => ({id: 'decision-' + n})),
    source_refs: Array.from({length: 12}, (_, n) => 'parent-source-' + n)},
  semantic_fragments: {unknown_future_control: {kind: 'application', value: 'keep literal ~^| 日本語 🦉 and JSON {"second":2,"first":1}'}}});
const ownerIssue = envelope => materializeOwnerBoundContextDelivery(envelope, ownerOptions(envelope));

test('explicit owner v4 preserves every held item plus full plan/semantics without changing old delivery', () => {
  const envelope = lifecycle().context_envelope, before = JSON.stringify(envelope), options = ownerOptions(envelope);
  const delivery = materializeOwnerBoundContextDelivery(envelope, options);
  assert.equal(delivery.ok, true, JSON.stringify(delivery));
  assert.equal(delivery.value.schema_version, 'are.context-delivery-projection/v4');
  assert.equal(delivery.binding.packing_schema, 'are.lossless-context-packing/v3');
  assert.equal(delivery.binding.text_schema, 'are.short-text-symbols/v1');
  assert.deepEqual(Object.keys(delivery.value).sort(), ['authority_effect', 'packed', 'schema_version']);
  assert.equal(delivery.inline_bytes, Buffer.byteLength(contextTextCanonicalJson(delivery.value)));
  const restored = restoreOwnerBoundContextDelivery(delivery.value, delivery.binding, {envelope, expected_envelope_digest: envelope.digest});
  assert.equal(restored.ok, true, JSON.stringify(restored));
  assert.deepEqual(restored.value, {selected_context_items: envelope.value.included_items,
    parent_plan: options.parent_plan, semantic_fragments: options.semantic_fragments});
  assert.equal(JSON.stringify(envelope), before);
  assert.equal(Object.isFrozen(options.parent_plan), false, 'No freezing or mutation of caller-owned source.');
  assert.equal(restoreContextDeliveryProjection(delivery.value, delivery.binding).ok, false);
  const legacy = issue(envelope);
  assert.equal(legacy.value.schema_version, 'are.context-delivery-projection/v1');
  assert.equal(restoreOwnerBoundContextDelivery(legacy.value, legacy.binding, {envelope, expected_envelope_digest: envelope.digest}).ok, false);
});

test('v4 requires independent owner/digest and refuses refreshed-owner crossover', () => {
  const first = lifecycle(), second = lifecycle(first.context_envelope.value, 'owner-v4-turn-two');
  const envelope = first.context_envelope, delivery = ownerIssue(envelope);
  assert.equal(delivery.ok, true);
  for (const options of [undefined, {}, {envelope}, {expected_envelope_digest: envelope.digest},
    {envelope, expected_envelope_digest: '0'.repeat(64)},
    {envelope: second.context_envelope, expected_envelope_digest: second.context_envelope.digest}]) {
    assert.equal(restoreOwnerBoundContextDelivery(delivery.value, delivery.binding, options).ok, false);
  }
  assert.equal(materializeOwnerBoundContextDelivery(envelope).ok, false);
});

test('v4 preserves prototype-named plan controls and refuses an owner digest that omits JSON data', () => {
  const envelope = lifecycle().context_envelope;
  const options = {...ownerOptions(envelope), parent_plan: JSON.parse('{"__proto__":"literal control","full":"keep all"}')};
  const delivery = materializeOwnerBoundContextDelivery(envelope, options);
  assert.equal(delivery.ok, true, JSON.stringify(delivery));
  const restored = restoreOwnerBoundContextDelivery(delivery.value, delivery.binding, {envelope, expected_envelope_digest: envelope.digest});
  assert.equal(restored.ok, true); assert.deepEqual(restored.value.parent_plan, options.parent_plan);
  const changed = structuredClone(envelope);
  Object.defineProperty(changed.value, '__proto__', {value: 'must be bound too', enumerable: true});
  assert.equal(materializeOwnerBoundContextDelivery(changed, {expected_envelope_digest: envelope.digest}).ok, false);
  assert.equal(restoreOwnerBoundContextDelivery(delivery.value, delivery.binding, {envelope: changed, expected_envelope_digest: envelope.digest}).ok, false);
});

test('v4 refuses every changed binding field, packet resealing, downgrade and extra fields', () => {
  const envelope = lifecycle().context_envelope, delivery = ownerIssue(envelope);
  const options = {envelope, expected_envelope_digest: envelope.digest};
  for (const key of Object.keys(delivery.binding)) {
    const changed = structuredClone(delivery.binding);
    changed[key] = typeof changed[key] === 'number' ? changed[key] + 1 : 'changed';
    // A smaller allowed budget is a policy choice, not a source identity. Test
    // policy invalidity explicitly rather than pretending all max changes tamper.
    if (key === 'max_inline_bytes') changed[key] = 32769;
    assert.equal(restoreOwnerBoundContextDelivery(delivery.value, changed, options).ok, false, key);
  }
  for (const mutate of [packet => {packet.extra = true;}, packet => {packet.authority_effect = 'approved';},
    packet => {packet.schema_version = 'are.context-delivery-projection/v3';}, packet => {packet.packed.body = 'small replacement';}]) {
    const packet = structuredClone(delivery.value); mutate(packet);
    assert.equal(restoreOwnerBoundContextDelivery(packet, delivery.binding, options).ok, false);
  }
  assert.equal(restoreOwnerBoundContextDelivery(delivery.value, {...delivery.binding, extra: true}, options).ok, false);
});

function decodedOwnerRoot(delivery) {
  const coded = restoreLosslessContext(delivery.value.packed, {packing_schema: delivery.binding.packing_schema,
    expected_projection_digest: delivery.binding.packed_projection_digest, expected_expanded_digest: delivery.binding.coded_payload_digest});
  assert.equal(coded.ok, true);
  const decoded = restoreShortTextSymbols(coded.value, {expected_logical_digest: delivery.binding.view_root_digest});
  assert.equal(decoded.ok, true); return structuredClone(decoded.value);
}
function resealViewRoot(delivery, root) {
  const text = encodeShortTextSymbols(root); assert.equal(text.ok, true);
  const packed = packLosslessContext(text.value, {packing_schema: 'are.lossless-context-packing/v3'}); assert.equal(packed.ok, true);
  const value = {...delivery.value, packed: packed.value};
  return {value, binding: {...delivery.binding, projection_digest: contextTextDigest(value),
    packed_projection_digest: packed.digest, coded_payload_digest: packed.expanded_digest,
    view_root_digest: text.logical_digest, inline_bytes: Buffer.byteLength(contextTextCanonicalJson(value))}};
}
for (const [name, mutate] of [
  ['missing content', root => {delete root.selected_context_item_views[0].content;}],
  ['different content', root => {root.selected_context_item_views[0].content = 'smaller summary';}],
  ['extra control', root => {root.selected_context_item_views[0].new_control = 'must not disappear';}],
  ['identity injection', root => {root.selected_context_item_views[0].source_digest = 'a'.repeat(64);}],
  ['missing row', root => {root.selected_context_item_views.pop();}],
  ['extra row', root => {root.selected_context_item_views.push(root.selected_context_item_views[0]);}],
  ['reordered rows', root => {root.selected_context_item_views.reverse();}],
  ['missing parent requirement', root => {root.parent_plan.feature_obligations.pop();}],
  ['different semantic control', root => {root.semantic_fragments.unknown_future_control.value = 'different';}],
]) test('v4 refuses resealed codec projection with ' + name, () => {
  const envelope = lifecycle().context_envelope, delivery = ownerIssue(envelope), root = decodedOwnerRoot(delivery);
  mutate(root); const altered = resealViewRoot(delivery, root);
  assert.equal(restoreOwnerBoundContextDelivery(altered.value, altered.binding, {envelope, expected_envelope_digest: envelope.digest}).ok, false);
});

test('v4 retains complete physical packet budget and refuses invalid source policies', () => {
  const envelope = lifecycle().context_envelope;
  for (const max_inline_bytes of [0, -1, 32769, 1.5, '32768']) {
    assert.equal(materializeOwnerBoundContextDelivery(envelope, {...ownerOptions(envelope), max_inline_bytes}).ok, false);
  }
  const small = materializeOwnerBoundContextDelivery(envelope, {...ownerOptions(envelope), max_inline_bytes: 8});
  assert.equal(small.ok, false); assert.deepEqual(small.reason_codes, ['context.owner-delivery-budget-exceeded']);
  assert.equal(materializeOwnerBoundContextDelivery(envelope, {...ownerOptions(envelope), parent_plan: []}).ok, false);
  assert.equal(materializeOwnerBoundContextDelivery(envelope, {...ownerOptions(envelope), semantic_fragments: null}).ok, false);
});

test('short-text canonical inverse preserves Unicode, escapes, hashes, typed arrays and prototype-named JSON data', () => {
  const sample = JSON.parse('{"__proto__":{"constructor":"keep this data"},"literal":"~^| ! 日本語 🦉 \\ud800", "hash":"' + 'a'.repeat(64) + '","empty":"","arrays":[[-1,"@table"],[-7,[0,"literal"]]],"rows":[]}');
  sample.rows = Array.from({length: 35}, (_, n) => ({id: n, text: 'retain exact requirement source ' + n}));
  const first = encodeShortTextSymbols(sample), second = encodeShortTextSymbols(Object.fromEntries(Object.entries(sample).reverse()));
  assert.equal(first.ok, true, JSON.stringify(first)); assert.deepEqual(first, second);
  const restored = restoreShortTextSymbols(first.value, {expected_logical_digest: first.logical_digest});
  assert.equal(restored.ok, true); assert.deepEqual(restored.value, sample);
  assert.ok(Object.hasOwn(restored.value, '__proto__')); assert.equal(Object.getPrototypeOf(restored.value), Object.prototype);
  assert.equal(first.value.value.hash, sample.hash);
  assert.equal(restoreShortTextSymbols(first.value).ok, false);
  assert.equal(restoreShortTextSymbols(first.value, {expected_logical_digest: '0'.repeat(64)}).ok, false);
});

test('short-text closed grammar rejects malformed tables, unknown/truncated references and bounded expansion', () => {
  const source = {rows: Array.from({length: 35}, (_, n) => ({id: n, value: 'retain exact requirement source ' + n}))};
  const result = encodeShortTextSymbols(source); assert.equal(result.ok, true);
  for (const mutate of [payload => {payload.extra = true;}, payload => {payload.schema_version = 'future';},
    payload => {payload.alphabet = 'a'.repeat(16);}, payload => {payload.words.push(payload.words[0]);},
    payload => {payload.words = ['x'];}, payload => {payload.words = ['a'.repeat(13)];},
    payload => {payload.value = '~';}, payload => {payload.value = '^';}, payload => {payload.value = '|';},
    payload => {payload.value = '~a';}, payload => {payload.value = '^!';}, payload => {payload.value = '|!';},
    payload => {payload.words = []; payload.value = payload.alphabet[0];},
    payload => {payload.value = payload.alphabet[0].repeat(65536);},
    payload => {payload.words = ['abcdefghijkl']; payload.value = Array(50).fill(payload.alphabet[0].repeat(1000));},
    payload => {payload.value.rows.pop();}]) {
    const changed = structuredClone(result.value); mutate(changed);
    assert.equal(restoreShortTextSymbols(changed, {expected_logical_digest: result.logical_digest}).ok, false, mutate.toString());
  }
});

test('owner and codec reject getters without invoking them and refuse non-JSON or unbounded input', () => {
  let reads = 0;
  const getter = Object.defineProperty({}, 'content', {enumerable: true, get() {reads++; return 'never';}});
  const cycle = {}; cycle.self = cycle;
  const hidden = Object.defineProperty({}, 'hidden', {value: 'hidden'});
  const symbol = {[Symbol('private')]: 'x'};
  const foreignArray = Object.setPrototypeOf([], null);
  const deep = {}; let cursor = deep; for (let n = 0; n < 34; n++) cursor = cursor.next = {};
  for (const source of [getter, cycle, hidden, symbol, foreignArray, new Date(), new Array(2), {value: undefined},
    {value: -0}, {value: NaN}, {value: Infinity}, {value: 1n}, {value: 'a'.repeat(65537)}, deep, Array(32769).fill(0)]) {
    assert.equal(encodeShortTextSymbols(source).ok, false);
  }
  const envelope = lifecycle().context_envelope, delivery = ownerIssue(envelope);
  assert.equal(materializeOwnerBoundContextDelivery(getter, {expected_envelope_digest: envelope.digest}).ok, false);
  assert.equal(restoreOwnerBoundContextDelivery(getter, delivery.binding, {envelope, expected_envelope_digest: envelope.digest}).ok, false);
  assert.equal(restoreOwnerBoundContextDelivery(delivery.value, getter, {envelope, expected_envelope_digest: envelope.digest}).ok, false);
  assert.equal(restoreOwnerBoundContextDelivery(delivery.value, delivery.binding, {envelope: getter, expected_envelope_digest: envelope.digest}).ok, false);
  assert.equal(reads, 0);
});
