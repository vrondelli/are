import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import test from 'node:test';
import {loadRepositoryProfile} from '../src/config.mjs';
import {evaluateTurnPreflight} from '../src/preflight.mjs';
import {createManagedPlanContextProvider} from '../src/managed-plan-context.mjs';
import {canonicalJson, digestValue} from '../src/canonical.mjs';
import {createNativeSemanticModulePort} from '../../module-port/native-semantic-adapter.mjs';
import {materializeReasoningPlanContext, verifyReasoningPlanContext} from '../../reasoning-state-runtime/plan-context.mjs';
import {createReasoningStateLedger} from '../../reasoning-state-runtime/index.mjs';
import {materializeRequirementSnapshot} from '../../request-intent-runtime/index.mjs';
import {createCodexObjectiveLifecycle, addObjectiveContext} from '../src/objective-lifecycle.mjs';
import {prepareCodexIntentLifecycle, addIntentLifecycleContext} from '../src/intent-lifecycle.mjs';
import {createInteractionLearningLifecycle, addInteractionLearningContext} from '../src/interaction-learning-lifecycle.mjs';
import {projectPlanRequirementMessage, expandPlanRequirementFragment} from '../src/plan-requirement-projection.mjs';
import {packLosslessContext, restoreLosslessContext} from '../../context-basis-runtime/index.mjs';

function packPlan(plan) {
  const {feature_obligations, unresolved_decisions, source_refs, ...header} = plan;
  return {schema_version: 'are.plan-table/experiment-v1', header,
    feature_obligations: packTable(feature_obligations),
    unresolved_decisions: packTable(unresolved_decisions), source_refs: packTable(source_refs)};
}

function unpackPlan(packed) {
  const plan = {...packed.header};
  for (const key of ['feature_obligations', 'unresolved_decisions', 'source_refs']) {
    plan[key] = unpackTable(packed[key], packed[key].expanded_items_digest);
  }
  assert.equal(verifyReasoningPlanContext(plan).ok, true);
  return plan;
}

function prefixBody(value, prefixes) {
  if (typeof value === 'string') {
    const index = prefixes.reduce((best, prefix, position) => value.startsWith(prefix)
      && (best < 0 || prefix.length > prefixes[best].length) ? position : best, -1);
    // The outer versioned contract defines [prefix index, literal suffix].
    // Genuine two-element number/string arrays are escaped below.
    return index < 0 ? value : [index, value.slice(prefixes[index].length)];
  }
  if (Array.isArray(value)) {
    const encoded = value.map(item => prefixBody(item, prefixes));
    return value[0] === '@array' || (value.length === 2 && typeof value[0] === 'number'
      && typeof value[1] === 'string') ? ['@array', encoded] : encoded;
  }
  return value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, prefixBody(item, prefixes)])) : value;
}

function packPrefixes(value) {
  const strings = [];
  const visit = item => {
    if (typeof item === 'string') strings.push(item);
    else if (item && typeof item === 'object') Object.values(item).forEach(visit);
  };
  visit(value);
  const candidates = new Set();
  for (let left = 0; left < strings.length; left++) {
    for (let right = left + 1; right < strings.length; right++) {
      let length = 0;
      while (length < strings[left].length && strings[left][length] === strings[right][length]) length++;
      if (length >= 16) candidates.add(strings[left].slice(0, length));
    }
  }
  const rank = prefix => strings.filter(text => text.startsWith(prefix)).length
    * Math.max(0, Buffer.byteLength(prefix) - 16) - bytes(prefix);
  const ordered = [...candidates].sort((left, right) => rank(right) - rank(left) || left.localeCompare(right));
  const envelope = prefixes => ({schema_version: 'are.readable-prefix-table/experiment-v1',
    prefixes, body: prefixBody(value, prefixes), expanded_body_digest: digestValue(value), authority_effect: 'none'});
  let selected = [], packed = envelope(selected);
  for (const prefix of ordered) {
    const proposed = envelope([...selected, prefix]);
    if (bytes(proposed) < bytes(packed)) {selected.push(prefix); packed = proposed;}
  }
  return packed;
}

function unpackPrefixes(packed, expectedDigest) {
  assert.equal(packed.schema_version, 'are.readable-prefix-table/experiment-v1');
  assert.equal(packed.authority_effect, 'none');
  assert.equal(packed.expanded_body_digest, expectedDigest);
  assert.ok(Array.isArray(packed.prefixes) && packed.prefixes.every(prefix => typeof prefix === 'string'));
  const decode = value => {
    if (Array.isArray(value)) {
      if (value.length === 2 && typeof value[0] === 'number' && typeof value[1] === 'string') {
        assert.ok(Number.isSafeInteger(value[0]) && value[0] >= 0 && value[0] < packed.prefixes.length);
        return packed.prefixes[value[0]] + value[1];
      }
      if (value[0] === '@array') {
        assert.equal(value.length, 2);
        assert.ok(Array.isArray(value[1]));
        return value[1].map(decode);
      }
      return value.map(decode);
    }
    return value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decode(item)])) : value;
  };
  const restored = decode(packed.body);
  assert.equal(digestValue(restored), expectedDigest);
  return restored;
}

const root = fileURLToPath(new URL('../', import.meta.url));
const bytes = value => Buffer.byteLength(canonicalJson(value), 'utf8');
const SCHEMA = 'are.context-item-table/experiment-v1';

// Deliberately test-local: this is a cost/round-trip experiment, not an
// installed codec, owner admission API or a changed context-budget definition.
function packTable(items) {
  assert.ok(Array.isArray(items) && items.length > 0 && items.length <= 64);
  const allColumns = Object.keys(items[0]).sort();
  for (const item of items) assert.deepEqual(Object.keys(item).sort(), allColumns);
  const constants = {}, dictionaries = {}, columns = [];
  for (const key of allColumns) {
    const values = items.map(item => item[key]);
    if (values.every(value => canonicalJson(value) === canonicalJson(values[0]))) {
      constants[key] = values[0];
      continue;
    }
    columns.push(key);
    const unique = [...new Map(values.map(value => [canonicalJson(value), value])).values()];
    const indices = values.map(value => unique.findIndex(entry => canonicalJson(entry) === canonicalJson(value)));
    // A whole column is indexed, never a numeric/string/object sentinel.
    if (bytes({dictionary: unique, indices}) < bytes(values)) dictionaries[key] = unique;
  }
  return {schema_version: SCHEMA, expanded_items_digest: digestValue(items),
    constants, columns, dictionaries,
    rows: items.map(item => columns.map(key => Object.hasOwn(dictionaries, key)
      ? dictionaries[key].findIndex(value => canonicalJson(value) === canonicalJson(item[key])) : item[key])),
    authority_effect: 'none'};
}

function unpackTable(table, expectedDigest) {
  assert.deepEqual(Object.keys(table).sort(), ['authority_effect', 'columns', 'constants', 'dictionaries',
    'expanded_items_digest', 'rows', 'schema_version']);
  assert.equal(table.schema_version, SCHEMA);
  assert.equal(table.authority_effect, 'none');
  assert.equal(table.expanded_items_digest, expectedDigest);
  assert.ok(Array.isArray(table.columns) && new Set(table.columns).size === table.columns.length);
  assert.ok(table.columns.every(key => typeof key === 'string' && !Object.hasOwn(table.constants, key)));
  assert.ok(Object.keys(table.dictionaries).every(key => table.columns.includes(key)));
  assert.ok(Array.isArray(table.rows) && table.rows.length > 0 && table.rows.length <= 64);
  const items = table.rows.map(row => {
    assert.ok(Array.isArray(row) && row.length === table.columns.length);
    return Object.fromEntries([...Object.entries(table.constants), ...table.columns.map((key, index) => {
      if (!Object.hasOwn(table.dictionaries, key)) return [key, row[index]];
      const dictionary = table.dictionaries[key], position = row[index];
      assert.ok(Array.isArray(dictionary) && Number.isSafeInteger(position)
        && position >= 0 && position < dictionary.length);
      return [key, dictionary[position]];
    })]);
  });
  assert.equal(digestValue(items), expectedDigest);
  return items;
}

test('actual selected context and whole35 plan have a lossless readable packing opportunity, not admitted dispatch', () => {
  const loaded = loadRepositoryProfile(resolve(root, 'profiles/repository-codex-0162-alpha17.candidate.json'),
    resolve(root, '../../../../..'));
  assert.equal(loaded.ok, true, JSON.stringify(loaded.reason_codes));
  const text = 'Define a bounded reasoning epoch.', thread = 'composition231-thread';
  const message = {jsonrpc: '2.0', id: 1, method: 'turn/start', params: {threadId: thread,
    input: [{type: 'text', text}], additionalContext: {'cyberalchemy.request-context': {kind: 'application',
      value: JSON.stringify({schema_version: 'are.request-context-hint/v1', raw_request: text, objective_kind: 'define'})}}}};
  const selected = evaluateTurnPreflight({message, turn_binding: loaded.value.turn_bindings.default,
    decision_profile: loaded.decision_profile, definition_catalog: loaded.definition_catalog,
    ontology_snapshot: loaded.ontology_snapshot, instructions: loaded.instructions,
    supplemental_context_items: loaded.supplemental_context_items, context: loaded.value.context,
    current_sources: loaded.source_snapshot, projection_policy: loaded.value.context_projection},
  {module_port: createNativeSemanticModulePort()});
  assert.equal(selected.ok, true);
  assert.equal(selected.action, 'forward'); // Preflight only, no wrapper/backend/model dispatch.
  const items = selected.context_envelope.value.included_items;
  assert.equal(bytes(items), selected.context_envelope.value.inline_bytes);
  assert.equal(items.length, 21);
  for (const item of items) {
    const {item_digest, ...material} = item;
    assert.equal(digestValue(material), item_digest);
  }
  const plan = createManagedPlanContextProvider({workspace: resolve(root, '../../../..'),
    selection_path: resolve(root, '../dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json')});
  const supplied = plan.provider({thread_ref: thread});
  const full = materializeReasoningPlanContext(supplied.input,
    {expected_thread_ref: thread, source_digests: supplied.source_digests});
  assert.equal(full.ok, true);
  assert.equal(full.value.feature_obligations.length, 35);
  assert.equal(full.value.unresolved_decisions.length, 11);
  assert.equal(full.value.source_refs.length, 12);
  const packed = packTable(items), restored = unpackTable(packed, digestValue(items));
  assert.deepEqual(restored, items);
  const expandedBytes = bytes(items), packedBytes = bytes(packed), fullPlanBytes = bytes(full.value);
  assert.ok(expandedBytes + fullPlanBytes > 32768);
  assert.ok(packedBytes + fullPlanBytes < 32768);
  // Charge the complete, unmodified parent: this experiment packs only the
  // selected item metadata and retains every instruction/definition/edge/node.
  assert.equal(verifyReasoningPlanContext(full.value).ok, true);
  assert.equal(full.value.plan_context_digest, full.digest);
  const packedPlan = packPlan(full.value);
  assert.deepEqual(unpackPlan(packedPlan), full.value);
  const contentBytes = items.reduce((sum, item) => sum + bytes(item.content), 0);
  console.log(JSON.stringify({experiment: 'offline-read-only-preflight-and-table', item_count: items.length,
    expanded_selected_bytes: expandedBytes, content_value_bytes: contentBytes,
    metadata_and_array_bytes: expandedBytes - contentBytes, packed_selected_bytes: packedBytes,
    full_parent_bytes: fullPlanBytes, packed_subtotal: packedBytes + fullPlanBytes,
    remaining_for_later_fragments: 32768 - packedBytes - fullPlanBytes,
    packed_parent_bytes: bytes(packedPlan), both_packed_subtotal: packedBytes + bytes(packedPlan),
    both_packed_remaining_for_later_fragments: 32768 - packedBytes - bytes(packedPlan),
    retained_obligations: 35, retained_decisions: 11, retained_sources: 12,
    production_budget_changed: false, admitted_model_dispatches: 0, qualification: 'unqualified'}));
});

test('experimental table rejects damaged rows or indices and preserves typed and Unicode values', () => {
  const items = Array.from({length: 8}, (_, index) => ({id: `row${index}`,
    text: 'a repeated longer Unicode value αβγ 日本語 that should be preserved exactly',
    mixed: index % 2 ? null : {dictionary_index: 0}, numeric: index, flag: index % 2 === 0,
    nested: index % 2 ? ['text', 3, null] : {a: ['text', 3, null]}}));
  const expected = digestValue(items), table = packTable(items);
  assert.deepEqual(unpackTable(table, expected), items);
  for (const mutate of [
    value => value.rows.pop(),
    value => value.rows[0].pop(),
    value => value.columns.push(value.columns[0]),
    value => value.constants.text = 'substituted',
    value => value.rows[0][value.columns.indexOf('nested')] = -1,
    value => value.expanded_items_digest = '0'.repeat(64),
    value => value.authority_effect = 'admitted',
  ]) {
    const corrupt = structuredClone(table);
    mutate(corrupt);
    assert.throws(() => unpackTable(corrupt, expected));
  }
});

test('measure actual full35 objective, explicit intent and Observe fragments instead of claiming a context-only fit', async t => {
  const loaded = loadRepositoryProfile(resolve(root, 'profiles/repository-codex-0162-alpha17.candidate.json'),
    resolve(root, '../../../../..'));
  assert.equal(loaded.ok, true);
  const thread = 'composition231-thread', text = 'Define a bounded reasoning epoch.';
  const message = {jsonrpc: '2.0', id: 1, method: 'turn/start', params: {threadId: thread,
    input: [{type: 'text', text}], additionalContext: {'cyberalchemy.request-context': {kind: 'application',
      value: JSON.stringify({schema_version: 'are.request-context-hint/v1', raw_request: text, objective_kind: 'define'})}}}};
  const planProvider = createManagedPlanContextProvider({workspace: resolve(root, '../../../..'),
    selection_path: resolve(root, '../dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json')});
  const supplied = planProvider.provider({thread_ref: thread});
  const plan = materializeReasoningPlanContext(supplied.input,
    {expected_thread_ref: thread, source_digests: supplied.source_digests}).value;
  const ledger = createReasoningStateLedger({ledger_id: 'offline-budget-analysis232'});
  t.after(() => ledger.close());
  const port = createNativeSemanticModulePort(), binding = loaded.value.turn_bindings.default;
  const objectiveOwner = createCodexObjectiveLifecycle({ledger, profile_id: loaded.value.profile_id,
    configuration: loaded.value.objective_resolution, module_port: port,
    requirement_seed_provider: input => materializeRequirementSnapshot({consumer_ref: input.state.consumer_ref,
      scope_ref: input.state.scope_ref, objective_id: input.state.active_objective.objective_id,
      objective_state_digest: input.state.state_digest, requirements: plan.feature_obligations.map(row => row.summary),
      source_refs: [input.request_ref, 'fixture:explicit-whole35-requirements']})});
  const objective = await objectiveOwner.prepare(message, binding, loaded.context_source_provider);
  assert.equal(objective.ok, true, JSON.stringify(objective.reason_codes));
  const learningOwner = createInteractionLearningLifecycle({ledger,
    // Same shape and identifier length as the explicit managed Observe overlay;
    // fixture identity only, no authenticated live owner or applied lesson.
    configuration: {enabled: true, participant_ref: `codex-owned-host:${'0'.repeat(64)}`,
      product_ref: 'ARE', policy: {mode: 'observe'}}, input_provider: () => ({})});
  const learning = learningOwner.prepare(message);
  assert.equal(learning.ok, true);
  const selected = evaluateTurnPreflight({message: addInteractionLearningContext(addObjectiveContext(message, objective), learning),
    objective_resolution: objective.resolution, turn_binding: binding,
    decision_profile: loaded.decision_profile, definition_catalog: loaded.definition_catalog,
    ontology_snapshot: loaded.ontology_snapshot, instructions: loaded.instructions,
    supplemental_context_items: loaded.supplemental_context_items, context: loaded.value.context,
    current_sources: loaded.source_snapshot, projection_policy: loaded.value.context_projection}, {module_port: port});
  assert.equal(selected.action, 'forward');
  const intent = await prepareCodexIntentLifecycle({configuration: {...loaded.value.intent_compilation, enabled: true},
    objective_resolution: objective.resolution, message, request_ref: 'codex-rpc:1',
    context_envelope_digest: selected.context_envelope.digest, reasoning_epoch_digest: null,
    route_candidate: selected.composition.value.route_decision.selected.route_id,
    source_refs: selected.context_envelope.value.selected_dependencies.map(entry => `${entry.dependency_id}:${entry.digest}`),
    previous_contract: null,
    intent_provider: input => ({objective: input.objective_hint ?? input.request,
      target: 'explicit-composition-fixture', disposition: 'act'})});
  assert.equal(intent.ok, true);
  const original = addIntentLifecycleContext(selected.forwarded_message, intent);
  const indexed = projectPlanRequirementMessage(original, plan);
  const fullObjective = JSON.parse(original.params.additionalContext['cyberalchemy.are.objective'].value);
  const indexedObjective = JSON.parse(indexed.params.additionalContext['cyberalchemy.are.objective'].value);
  assert.deepEqual(expandPlanRequirementFragment(indexedObjective, plan, thread), fullObjective);
  assert.equal(fullObjective.requirement_snapshot.requirements.length, 35);
  const keys = ['cyberalchemy.are.objective', 'cyberalchemy.are.request-intent',
    'cyberalchemy.are.interaction-learning', 'cyberalchemy.are.learning-precedence',
    'cyberalchemy.are.interaction-host', 'cyberalchemy.are.continuity'];
  // Actual exported fragment keys, not invented absence/zero costs.
  const fragments = Object.entries(indexed.params.additionalContext)
    .filter(([key]) => key !== 'cyberalchemy.request-context'
      && key !== 'cyberalchemy.are.context-basis' && key !== 'cyberalchemy.are.cache-affinity')
    .map(([key, entry]) => ({key, bytes: Buffer.byteLength(entry.value, 'utf8')}));
  assert.ok(fragments.some(row => row.key === keys[0]));
  assert.ok(fragments.some(row => row.key === keys[1]));
  assert.ok(fragments.some(row => row.key.includes('learning')));
  const additionalBytes = fragments.reduce((sum, row) => sum + row.bytes, 0);
  const items = selected.context_envelope.value.included_items, packed = packTable(items), packedPlan = packPlan(plan);
  assert.deepEqual(unpackTable(packed, digestValue(items)), items);
  assert.deepEqual(unpackPlan(packedPlan), plan);
  const candidateBytes = bytes(packed) + bytes(packedPlan) + additionalBytes;
  const tableInput = {selected_context_items: packed, parent_plan: packedPlan};
  const prefixPacked = packPrefixes(tableInput);
  const prefixRestored = unpackPrefixes(prefixPacked, digestValue(tableInput));
  assert.deepEqual(prefixRestored, tableInput);
  assert.deepEqual(unpackTable(prefixRestored.selected_context_items, digestValue(items)), items);
  assert.deepEqual(unpackPlan(prefixRestored.parent_plan), plan);
  const prefixSubtotal = bytes(prefixPacked) + additionalBytes;
  const semanticFragments = Object.fromEntries(fragments.map(({key}) => {
    const entry = indexed.params.additionalContext[key], value = JSON.parse(entry.value);
    assert.equal(canonicalJson(value), entry.value, 'Do not change the charged source representation by normalizing it.');
    return [key, {kind: entry.kind, value}];
  }));
  const joined = {...tableInput, semantic_fragments: semanticFragments};
  const joinedPacked = packPrefixes(joined);
  const joinedRestored = unpackPrefixes(joinedPacked, digestValue(joined));
  assert.deepEqual(joinedRestored, joined);
  for (const {key} of fragments) {
    assert.equal(canonicalJson(joinedRestored.semantic_fragments[key].value), indexed.params.additionalContext[key].value);
  }
  assert.deepEqual(unpackTable(joinedRestored.selected_context_items, digestValue(items)), items);
  assert.deepEqual(unpackPlan(joinedRestored.parent_plan), plan);
  // One versioned joined codec can bind its child tables instead of repeating
  // new experiment-only schema/digest/authority headers four times. No original
  // item digest, plan digest, source pin or semantic-fragment field is removed.
  const bare = table => ({constants: table.constants, columns: table.columns,
    dictionaries: table.dictionaries, rows: table.rows});
  const compactPlan = {...packedPlan};
  for (const key of ['feature_obligations', 'unresolved_decisions', 'source_refs']) compactPlan[key] = bare(packedPlan[key]);
  const compact = {schema_version: 'are.full-feature-context-table/experiment-v1',
    selected_context_items: bare(packed), parent_plan: compactPlan, semantic_fragments: semanticFragments};
  const compactPacked = packPrefixes(compact), compactRestored = unpackPrefixes(compactPacked, digestValue(compact));
  assert.deepEqual(compactRestored, compact);
  const expandBare = (table, expected) => unpackTable({...table, schema_version: SCHEMA,
    expanded_items_digest: expected, authority_effect: 'none'}, expected);
  assert.deepEqual(expandBare(compactRestored.selected_context_items, digestValue(items)), items);
  const expandedPlan = {...compactRestored.parent_plan.header};
  for (const key of ['feature_obligations', 'unresolved_decisions', 'source_refs']) {
    expandedPlan[key] = expandBare(compactRestored.parent_plan[key], digestValue(plan[key]));
  }
  assert.deepEqual(expandedPlan, plan);
  assert.equal(verifyReasoningPlanContext(expandedPlan).ok, true);
  for (const {key} of fragments) {
    assert.equal(canonicalJson(compactRestored.semantic_fragments[key].value), indexed.params.additionalContext[key].value);
  }
  assert.ok(bytes(compactPacked) < 32768, 'The complete measured candidate, not only its selected context, must fit.');
  // Approved context-owner primitive now measures the original logical payload,
  // not prepacked experiment child tables. Actual wrapper admission is unchanged.
  const originalPayload = {selected_context_items: items, parent_plan: plan, semantic_fragments: semanticFragments};
  const ownerPacked = packLosslessContext(originalPayload);
  assert.equal(ownerPacked.ok, true, JSON.stringify(ownerPacked));
  const ownerRestored = restoreLosslessContext(ownerPacked.value, {
    expected_projection_digest: ownerPacked.digest, expected_expanded_digest: digestValue(originalPayload)});
  assert.equal(ownerRestored.ok, true, JSON.stringify(ownerRestored.reason_codes));
  assert.deepEqual(ownerRestored.value, originalPayload);
  assert.equal(verifyReasoningPlanContext(ownerRestored.value.parent_plan).ok, true);
  assert.ok(ownerPacked.inline_bytes <= 32768);
  console.log(JSON.stringify({owner_projection: 'source-primitive-only', packed_bytes: ownerPacked.inline_bytes,
    expanded_bytes: ownerPacked.expanded_bytes, prefixes: ownerPacked.value.prefixes.length,
    obligations: ownerRestored.value.parent_plan.feature_obligations.length,
    decisions: ownerRestored.value.parent_plan.unresolved_decisions.length,
    sources: ownerRestored.value.parent_plan.source_refs.length, actual_model_entries: 0}));
  console.log(JSON.stringify({experiment: 'full-selected-source-fragment-cost', fragments,
    selected_bytes: bytes(items), full_plan_bytes: bytes(plan), additional_bytes: additionalBytes,
    expanded_subtotal: bytes(items) + bytes(plan) + additionalBytes,
    basic_table_subtotal: candidateBytes, basic_table_fits: candidateBytes <= 32768,
    readable_prefix_table_bytes: bytes(prefixPacked), readable_prefix_count: prefixPacked.prefixes.length,
    readable_prefix_table_subtotal: prefixSubtotal, readable_prefix_table_fits: prefixSubtotal <= 32768,
    joined_table_bytes: bytes(joinedPacked), joined_table_fits: bytes(joinedPacked) <= 32768,
    joined_table_headroom: 32768 - bytes(joinedPacked),
    shared_witness_candidate_bytes: bytes(compactPacked), shared_witness_candidate_headroom: 32768 - bytes(compactPacked),
    scope: 'all35-requirements-and-parent-explicit-intent-Observe',
    admitted_model_dispatches: 0, qualification: 'unqualified'}));
});

test('prefix experiment distinguishes literal marker arrays, Unicode and typed values without opaque compression', () => {
  const input = {records: Array.from({length: 12}, (_, index) => ({
    value: `explicit-readable-source-prefix-日本語/item-${index}`, index, flag: index % 2 === 0,
    marker: [index, 'a genuine literal tuple'], legacy: ['@prefix', index, ['@array', ['literal', null]]],
    nested: {empty: '', nil: null}}))};
  const expected = digestValue(input), packed = packPrefixes(input);
  assert.deepEqual(unpackPrefixes(packed, expected), input);
  const corrupt = structuredClone(packed);
  corrupt.body.records[0].value = [99999, 'substituted'];
  assert.throws(() => unpackPrefixes(corrupt, expected));
  assert.throws(() => unpackPrefixes(packed, '0'.repeat(64)));
});

// Open Questions: owner-issued byte accounting, refresh/digest binding and the
// real full-feature consumer must be implemented/tested separately. This
// experimental table is not imported by production or selected by any profile.
