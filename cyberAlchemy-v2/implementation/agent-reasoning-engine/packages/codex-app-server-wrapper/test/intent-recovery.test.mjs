import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {createCodexAppServerWrapper, createReasoningStateLedger, INTENT_CONTEXT_KEY,
  loadRepositoryProfile} from '../index.mjs';
import {applyIntentControl, materializeIntentContract} from '../../request-intent-runtime/index.mjs';
import {digestValue} from '../src/canonical.mjs';

const repositoryRoot = fileURLToPath(new URL('../../../../../..', import.meta.url));
const loaded = loadRepositoryProfile(fileURLToPath(new URL('../profiles/repository-v1.json', import.meta.url)), repositoryRoot);
assert.equal(loaded.ok, true, loaded.reason_codes?.join(','));
const start = (id, threadId, text = 'Explain the homepage narrative.') => ({jsonrpc: '2.0', id,
  method: 'turn/start', params: {threadId, input: [{type: 'text', text}]}});
const get = (id, threadId) => ({jsonrpc: '2.0', id, method: 'cyberalchemy/intent/get', params: {threadId}});
const control = (id, threadId, value) => ({jsonrpc: '2.0', id, method: 'cyberalchemy/intent/control',
  params: {threadId, operation: {kind: 'correct-objective', value, user_selected: true}}});
const fragment = actions => JSON.parse(actions.to_server[0].params.additionalContext[INTENT_CONTEXT_KEY].value);
const contract = async (instance, thread) => (await instance.processClientMessage(get('get', thread))).to_client[0];
function setup(t, overrides = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'are-intent-recovery-'));
  const instances = [];
  t.after(() => {for (const instance of instances) instance.close(); rmSync(directory, {recursive: true, force: true});});
  const profile = structuredClone(loaded.value);
  profile.intent_compilation = {enabled: true, trigger: 'turn/start', control_profile: {visibility: 'inspect'}};
  profile.reasoning_state = {...profile.reasoning_state, storage_mode: 'append-only-file-fsync',
    log_path: join(directory, 'reasoning.jsonl')};
  return {profile, create(extra = {}) {
    const instance = createCodexAppServerWrapper({loaded_profile: profile,
      decision_profile: loaded.decision_profile, definition_catalog: loaded.definition_catalog,
      ontology_snapshot: loaded.ontology_snapshot, source_snapshot: loaded.source_snapshot,
      context_source_provider: loaded.context_source_provider, ...overrides, ...extra});
    instances.push(instance); return instance;
  }};
}
async function bind(instance, id, thread, turn) {
  await instance.processServerMessage({jsonrpc: '2.0', id, result: {turn: {id: turn}}});
}
async function complete(instance, thread, turn) {
  return instance.processServerMessage({jsonrpc: '2.0', method: 'turn/completed',
    params: {threadId: thread, turn: {id: turn, items: [], status: 'completed'}}});
}

test('completed thread restores its exact intent and attributes a later correction after fsync restart', async t => {
  const fixture = setup(t), first = fixture.create();
  const initial = fragment(await first.processClientMessage(start(1, 'thread-completed'))).intent_contract;
  await bind(first, 1, 'thread-completed', 'turn-first');
  await complete(first, 'thread-completed', 'turn-first'); first.close();
  const restored = fixture.create();
  assert.deepEqual((await contract(restored, 'thread-completed')).result?.intent_contract, initial);
  const next = fragment(await restored.processClientMessage(start(2, 'thread-completed',
    'Explain this correction: you were too literal; remove those labels and keep the natural narrative.')));
  assert.equal(next.intent_contract.predecessor_contract_digest, initial.intent_contract_digest);
  assert.equal(next.reflection.correction_kind, 'misinterpretation');
});

test('controlled successor survives restart and older active turn cannot overwrite it', async t => {
  const fixture = setup(t), first = fixture.create();
  const initial = fragment(await first.processClientMessage(start(1, 'thread-controlled'))).intent_contract;
  await bind(first, 1, 'thread-controlled', 'turn-active');
  const changed = (await first.processClientMessage(control(2, 'thread-controlled', 'Preserve the complete product scope.'))).to_client[0];
  assert.equal(changed.result?.successor.predecessor_contract_digest, initial.intent_contract_digest);
  first.close();
  const restored = fixture.create();
  assert.deepEqual((await contract(restored, 'thread-controlled')).result?.intent_contract, changed.result.successor);
  assert.deepEqual(restored.inspectState().active_semantic_turn_ids, ['turn-active']);
  assert.equal(restored.ledger.snapshot().some(event => event.event_kind === 'turn-start-forwarded'), false);
});

test('completed and pending contracts are restored separately by thread, in event order', async t => {
  const fixture = setup(t), first = fixture.create();
  const one = fragment(await first.processClientMessage(start(1, 'thread-one'))).intent_contract;
  await bind(first, 1, 'thread-one', 'turn-one'); await complete(first, 'thread-one', 'turn-one');
  const two = fragment(await first.processClientMessage(start(2, 'thread-two', 'Research the second product.'))).intent_contract;
  const changed = (await first.processClientMessage(control(3, 'thread-one', 'Keep all first-product requirements.'))).to_client[0].result.successor;
  first.close(); const restored = fixture.create();
  assert.deepEqual((await contract(restored, 'thread-one')).result?.intent_contract, changed);
  assert.deepEqual((await contract(restored, 'thread-two')).result?.intent_contract, two);
  assert.equal(changed.predecessor_contract_digest, one.intent_contract_digest);
});

for (const boundary of ['append', 'seal', 'checkpoint']) test(`control refuses failed ${boundary} without changing the current contract`, async t => {
  const fixture = setup(t);
  const ledger = createReasoningStateLedger({ledger_id: fixture.profile.reasoning_state.ledger_id});
  let failing = false;
  const owner = {...ledger, [boundary]: input => failing
    ? {ok: false, reason_codes: [`fixture.${boundary}-failed`], residue: [], authority_effect: 'none'} : ledger[boundary](input)};
  const instance = fixture.create({reasoning_ledger: owner});
  const original = fragment(await instance.processClientMessage(start(1, 'thread-failed'))).intent_contract;
  failing = true;
  const reply = (await instance.processClientMessage(control(2, 'thread-failed', 'Uncommitted objective.'))).to_client[0];
  assert.equal(reply.result, undefined);
  assert.equal(reply.error?.code, -32078);
  assert.ok(reply.error?.data.reason_codes.includes(`fixture.${boundary}-failed`));
  assert.deepEqual((await contract(instance, 'thread-failed')).result?.intent_contract, original);
});

test('automatic successor publishes its own prepared intent instead of leaving the prior thread view', async t => {
  const proposal = {proposal_id: 'intent-successor', declared_plan_digest: 'plan:intent-successor',
    action_ref: 'validate', route_id: 'CA2-ROUTE-VALIDATE', objective_kind: 'validate',
    effect_classes: ['non-effectful-validate'], reversible: true, evidence_refs: ['plan:intent-successor'],
    next_turn: {params: {threadId: 'thread-successor', input: [{type: 'text', text: 'Validate the bounded result.'}]}}};
  const fixture = setup(t, {continuation_provider: () => ({plan_bound: [proposal]})}), first = fixture.create();
  await first.processClientMessage(start(1, 'thread-parent'));
  await bind(first, 1, 'thread-parent', 'turn-parent');
  const actions = await complete(first, 'thread-parent', 'turn-parent');
  assert.equal(actions.to_server.length, 1);
  const successor = fragment(actions).intent_contract;
  assert.equal(successor.route_candidate, 'CA2-ROUTE-VALIDATE');
  assert.ok(successor.source_refs.length > 0);
  assert.doesNotMatch(JSON.stringify(successor.source_refs), /undefined/);
  assert.deepEqual((await contract(first, 'thread-successor')).result?.intent_contract, successor);
  first.close(); const restored = fixture.create();
  assert.deepEqual((await contract(restored, 'thread-successor')).result?.intent_contract, successor);
});

test('intent provenance carries the exact selected dependency IDs and digests, not nonexistent source fields', async t => {
  const fixture = setup(t);
  const ledger = createReasoningStateLedger({ledger_id: fixture.profile.reasoning_state.ledger_id});
  const instance = fixture.create({reasoning_ledger: ledger});
  const current = fragment(await instance.processClientMessage(start(1, 'thread-provenance'))).intent_contract;
  const prepared = ledger.snapshot().find(event => event.event_kind === 'semantic-turn-state-prepared').content.state;
  assert.deepEqual(current.source_refs, prepared.context_envelope.value.selected_dependencies
    .map(entry => `${entry.dependency_id}:${entry.digest}`).sort());
  assert.equal(current.context_envelope_digest, prepared.context_envelope_digest);
  assert.equal(current.route_candidate, prepared.route_decision.selected.route_id);
  assert.doesNotMatch(JSON.stringify(current.source_refs), /undefined/);
});

test('failed semantic preparation checkpoint does not publish a compiled intent', async t => {
  const fixture = setup(t);
  const ledger = createReasoningStateLedger({ledger_id: fixture.profile.reasoning_state.ledger_id});
  const owner = {...ledger, checkpoint: input => ledger.snapshot().at(-1)?.event_kind === 'semantic-turn-state-prepared'
    ? {ok: false, reason_codes: ['fixture.state-checkpoint-failed'], residue: [], authority_effect: 'none'}
    : ledger.checkpoint(input)};
  const instance = fixture.create({reasoning_ledger: owner});
  const started = await instance.processClientMessage(start(1, 'thread-not-prepared'));
  assert.equal(started.to_server.length, 0);
  assert.ok(started.to_client[0].error.data.reason_codes.includes('fixture.state-checkpoint-failed'));
  assert.equal((await contract(instance, 'thread-not-prepared')).error.data.reason_codes[0], 'intent.contract-not-found');
});

function checkpoint(ledger, kind, content, subject, eventKind) {
  const appended = ledger.append({event_kind: eventKind, content}); assert.equal(appended.ok, true);
  const epoch = ledger.seal({event_digests: [appended.event.event_digest], request_ref: 'fixture'});
  assert.equal(epoch.ok, true);
  assert.equal(ledger.checkpoint({checkpoint_kind: kind, epoch: epoch.value, subject_digest: subject}).ok, true);
}

for (const fault of ['contract-bytes', 'contract-pointer', 'request-binding', 'own-checkpoint']) {
  test(`prepared intent replay refuses ${fault} despite a valid outer journal`, async t => {
    const fixture = setup(t);
    // Use the existing verified ledger interface rather than editing raw logs.
    const ledger = createReasoningStateLedger({ledger_id: fixture.profile.reasoning_state.ledger_id});
    const producer = fixture.create({reasoning_ledger: ledger});
    await producer.processClientMessage(start(1, 'thread-source'));
    const prepared = structuredClone(ledger.snapshot().find(event => event.event_kind === 'semantic-turn-state-prepared').content.state);
    if (fault === 'contract-bytes') prepared.intent_contract.objective = 'Undeclared change';
    if (fault === 'contract-pointer') prepared.intent_contract_digest = '0'.repeat(64);
    if (fault === 'request-binding') {
      prepared.intent_contract = materializeIntentContract({...prepared.intent_contract, request_ref: 'codex-rpc:other'});
      prepared.intent_contract_digest = prepared.intent_contract.intent_contract_digest;
    }
    const candidate = createReasoningStateLedger({ledger_id: fixture.profile.reasoning_state.ledger_id});
    const stateDigest = digestValue(prepared);
    checkpoint(candidate, 'before-model-request', {state: prepared, state_digest: stateDigest},
      fault === 'own-checkpoint' ? 'different-subject' : stateDigest, 'semantic-turn-state-prepared');
    assert.throws(() => fixture.create({reasoning_ledger: candidate}), /intent.contract-recovery-invalid/);
  });
}

for (const fault of ['wrong-thread', 'operation-mismatch', 'receipt-mismatch', 'own-checkpoint']) {
  test(`control replay refuses ${fault} instead of restoring an unrelated or uncommitted edit`, async t => {
    const fixture = setup(t);
    const ledger = createReasoningStateLedger({ledger_id: fixture.profile.reasoning_state.ledger_id});
    const instance = fixture.create({reasoning_ledger: ledger});
    const initial = fragment(await instance.processClientMessage(start(1, 'thread-edit'))).intent_contract;
    const operation = {kind: 'correct-objective', value: 'Keep the whole product.', user_selected: true};
    const value = applyIntentControl(initial, operation).value;
    const content = structuredClone({schema_version: 'are.codex-intent-control-state/v1',
      thread_id: 'thread-edit', operation, ...value, authority_effect: 'none'});
    if (fault === 'wrong-thread') content.thread_id = 'thread-unrelated';
    if (fault === 'operation-mismatch') content.operation.value = 'A different edit.';
    if (fault === 'receipt-mismatch') content.receipt.control_receipt_digest = '0'.repeat(64);
    checkpoint(ledger, 'manual', content, fault === 'own-checkpoint' ? 'different-subject'
      : value.receipt.control_receipt_digest, 'intent-contract-controlled');
    assert.throws(() => fixture.create({reasoning_ledger: ledger}), /intent.control-recovery-invalid/);
  });
}
