import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {digestValue} from '../../../packages/codex-app-server-wrapper/src/canonical.mjs';
import {OBSERVE_OWNER_STAGES, validObserveOwnerRead, validObserveDecisionJoin, validObserveAdapterJoin,
  COMPOSED_SUPPLIED_EVIDENCE_STAGES, createObserveOwnerBrowserProbe,
  createSelectedObserveSuppliedFixture} from './test-observe-owner-browser.mjs';
import {COMPOSED_SUPPLIED_EVIDENCE_STAGES as sharedSuppliedStages}
  from '../../../packages/codex-app-server-wrapper/scripts/observe-owner-probe-contract.mjs';

const suppliedFixtureRoot = fileURLToPath(new URL('../../../packages/evolution-runtime/evidence/interaction-learning-objective-cycle-v1/runtime/cycles/interaction-learning-objective-cycle-v1/', import.meta.url));

test('Node-only supplied fixture validates explicit input before creating an owner', async () => {
  await assert.rejects(createSelectedObserveSuppliedFixture(), /evidence-fixture-required/u);
  await assert.rejects(createSelectedObserveSuppliedFixture({fixture_root: 'relative'}), /evidence-fixture-required/u);
});

test('ordinary selected source fixture preserves all five actual CLI epochs and read-only repeated reads', {timeout: 90_000}, async () => {
  const fixture = await createSelectedObserveSuppliedFixture({fixture_root: suppliedFixtureRoot});
  const roots = [], revisions = [];
  try {
    assert.equal(fixture.ordinary_selection_exercised, true);
    assert.equal(fixture.preparation.plan.operational_selection_digest, fixture.selection_digest);
    assert.equal(statSync(fixture.selection_path).mode & 0o777, 0o600);
    assert.equal(statSync(fixture.root).mode & 0o777, 0o700);
    const beforeFirstRead = fixture.tree(), initial = await fixture.read();
    assert.equal(initial.commit_count, 0); assert.equal(initial.cycle_count, 0);
    assert.equal(initial.supplied_evidence.bindings[0].status, 'prepared');
    assert.deepEqual(fixture.tree(), beforeFirstRead);
    await assert.rejects(fixture.advance('feedback-pending'), /supplied-stage-order/u);
    assert.deepEqual(fixture.tree(), beforeFirstRead);
    for (const expected of COMPOSED_SUPPLIED_EVIDENCE_STAGES) {
      assert.equal(await fixture.advance(expected.owner_stage), expected);
      const before = fixture.tree();
      const reports = await Promise.all([fixture.read(), fixture.read()]);
      const [{observed_at_unix_ms: firstTime, ...first}, {observed_at_unix_ms: secondTime, ...second}] = reports;
      assert.ok(Number.isSafeInteger(firstTime) && Number.isSafeInteger(secondTime));
      assert.deepEqual(first, second, 'Fresh read timestamps are not durable state changes.');
      for (const report of reports) {
        assert.equal(report.evidence_status, 'verified'); assert.equal(report.authority_effect, 'none');
        assert.equal(report.cycle_count, expected.cycles); assert.equal(report.commit_count, expected.revision);
        assert.ok(report.definitions.length === 5 && report.definitions.every(d => !d.enabled && !d.admitted));
        const supplied = report.supplied_evidence, binding = supplied.bindings[0];
        assert.equal(supplied.binding_count, 1); assert.equal(binding.status, expected.status);
        assert.equal(binding.binding_ref, fixture.preparation.binding_ref);
        assert.equal(binding.cycle_ref, fixture.preparation.cycle_ref);
        assert.equal(binding.execution_profile.profile_ref, 'are.evolution.supplied-evidence-v1');
        assert.equal(binding.worker_liveness, 'not-observed');
        assert.equal(binding.work_state_counts?.completed ?? 0, expected.completed);
        assert.doesNotMatch(JSON.stringify(supplied), /baseline_digest|response_digest|verdicts|worker:/u);
      }
      await assert.rejects(fixture.advance(expected.owner_stage), /supplied-stage-order/u);
      assert.deepEqual(fixture.tree(), before, 'Repeated reads and duplicate stages cannot advance the ledger.');
      roots.push(digestValue(before)); revisions.push(reports[0].commit_count);
    }
    assert.deepEqual(revisions, [0, 1, 3, 5, 7]); assert.equal(new Set(roots).size, 5);
    // Closing drains an already accepted read and refuses any new work. It must
    // not delete the fixture while its bounded child still has an open root.
    const finalRead = fixture.read(), closing = fixture.close();
    await assert.rejects(fixture.read(), /supplied-fixture-closed/u);
    assert.equal((await finalRead).commit_count, 7); await closing;
    assert.equal(existsSync(fixture.root), false);
    await assert.rejects(fixture.advance('completed'), /supplied-fixture-closed/u);
    assert.throws(() => fixture.tree(), /supplied-fixture-closed/u);
  } finally {await fixture.close();}
});

test('actual selection loss holds further fixture mutations but keeps honest ledger reads available', {timeout: 45_000}, async () => {
  const fixture = await createSelectedObserveSuppliedFixture({fixture_root: suppliedFixtureRoot});
  try {
    await fixture.advance('completed');
    const selection = readFileSync(fixture.selection_path), before = fixture.tree();
    const invalid = JSON.parse(selection); invalid.enabled = false;
    writeFileSync(fixture.selection_path, JSON.stringify(invalid));
    await assert.rejects(fixture.advance('feedback-pending'), /join-process-failed/u);
    assert.deepEqual(fixture.tree(), before, 'The actual owner refuses a corrupted selection before writing.');
    writeFileSync(fixture.selection_path, selection);
    await assert.rejects(fixture.advance('feedback-pending'), /supplied-fixture-held/u);
    const report = await fixture.read();
    assert.equal(report.commit_count, 0); assert.equal(report.cycle_count, 0);
    assert.equal(report.supplied_evidence.bindings[0].status, 'prepared');
    assert.deepEqual(fixture.tree(), before);
  } finally {await fixture.close();}
  assert.equal(existsSync(fixture.root), false);
});

test('composed supplied evidence remains independent and advances only through the five exact owner stages', () => {
  assert.deepEqual(COMPOSED_SUPPLIED_EVIDENCE_STAGES.map(row => row.owner_stage), OBSERVE_OWNER_STAGES.codex);
  assert.equal(COMPOSED_SUPPLIED_EVIDENCE_STAGES,sharedSuppliedStages,'Headless and native import one exact frozen lifecycle mapping.');
  assert.deepEqual(COMPOSED_SUPPLIED_EVIDENCE_STAGES.map(({status, completed, cycles, revision}) =>
    [status, completed, cycles, revision]), [['prepared', 0, 0, 0], ['admitted', 0, 1, 1],
    ['partially-settled', 1, 1, 3], ['partially-settled', 2, 1, 5], ['settled', 3, 1, 7]]);
  assert.ok(Object.isFrozen(COMPOSED_SUPPLIED_EVIDENCE_STAGES));
  assert.ok(COMPOSED_SUPPLIED_EVIDENCE_STAGES.every(Object.isFrozen));
  assert.equal(COMPOSED_SUPPLIED_EVIDENCE_STAGES.some(row => /live|applying|research/.test(row.label)), false);
  assert.equal(OBSERVE_OWNER_STAGES.dsh.length, 9);
});

function fixture(source, pending = 0) {
  const material = {schema_version: 'are.learning-feedback-observation/v1', source: 'learning-owner',
    binding_ref: '1'.repeat(64), status: 'observed', mode: 'observe', durability: 'append-only-file-fsync',
    state_digest: '2'.repeat(64), checkpoint_digest: '3'.repeat(64), pending_feedback_count: pending,
    retained_lesson_count: 0, disabled_lesson_count: 0, dispatched_application_count: 0,
    evaluated_application_count: 0, authority_effect: 'none'};
  const row = {thread_ref: `backend-thread:${'4'.repeat(64)}`,
    learning_feedback: {...material, observation_digest: digestValue(material)}};
  const base = {authority_effect: 'none', runtime_epoch_id: 'fixture-epoch', observed_at_unix_ms: Date.now()};
  return source === 'codex' ? {...base, schema_version: 'are.gateway-thread-observation/v1',
    source: 'gateway-in-process', scope: 'gateway-backend-threads-not-host-activation',
    thread_count: 1, threads: [{...row, plan_obligation_count: 35, plan_completed_count: 0,
      plan_open_decision_count: 11, plan_sources: {source_count: 12}}], page_offset: 0,
    next_offset: null, snapshot_digest: '5'.repeat(64)}
    : {...base, schema_version: 'are.adapter-observation/v1', source: 'dsh-web-host-process',
      selected_backend_adapter_id: 'deepseek-harness-web/are-v1', dsh_web_activity: {
        status: 'observed', active_agent_count: 1, omitted_agent_count: 0, agents: [{...row,
          are_plan_head: {plan_progress: {obligation_count: 35, completed_count: 0, open_decision_count: 11}}}]}};
}

function decisionFixture() {
  const thread = fixture('codex');
  thread.threads[0].consumer_ref = `gateway-consumer:${'6'.repeat(64)}`;
  const snapshot = {schema_version: 'are.gateway-decision-observation/v1', source: 'gateway-in-process',
    scope: 'gateway-backend-decisions-not-durable-host-history', authority_effect: 'none',
    runtime_epoch_id: thread.runtime_epoch_id, observed_at_unix_ms: Date.now(), session_count: 1,
    decision_count: 1, truncated: false, decisions: [{consumer_ref: thread.threads[0].consumer_ref,
      thread_ref: thread.threads[0].thread_ref, decision_digest: '7'.repeat(64), evidence_event_digest: '8'.repeat(64)}]};
  return {thread, snapshot};
}

test('owned adapter journey guard binds actual Codex epoch and numeric loopback transport', () => {
  const thread = fixture('codex'), snapshot = {schema_version: 'are.adapter-observation/v1',
    source: 'gateway-in-process', authority_effect: 'none', runtime_epoch_id: thread.runtime_epoch_id,
    selected_backend_adapter_id: 'codex-app-server/v1'};
  for (const endpoint of ['tcp://127.0.0.1:1', 'tcp://127.0.0.1:65535'])
    assert.equal(validObserveAdapterJoin(thread, snapshot, endpoint), true);
  for (const endpoint of [null, '/tmp/not-this-selected-codex-source.sock', 'tcp://localhost:1',
    'tcp://127.0.0.2:1', 'tcp://127.0.0.1:0', 'tcp://127.0.0.1:01',
    'tcp://127.0.0.1:65536', 'tcp://127.0.0.1:1/private'])
    assert.equal(validObserveAdapterJoin(thread, snapshot, endpoint), false);
  for (const bad of [{...snapshot, runtime_epoch_id: 'other'}, {...snapshot, authority_effect: 'activate'},
    {...snapshot, selected_backend_adapter_id: 'deepseek-harness-web/are-v1'},
    {...snapshot, source: 'repository'}, {...snapshot, extra: 'x'.repeat(16 * 1024)}])
    assert.equal(validObserveAdapterJoin(thread, bad, 'tcp://127.0.0.1:1'), false);
  assert.equal(validObserveAdapterJoin(null, snapshot, 'tcp://127.0.0.1:1'), false);
});

test('decision journey guard joins exact current owner, including explicitly empty current-process history', () => {
  const {thread, snapshot} = decisionFixture();
  assert.equal(validObserveDecisionJoin(thread, snapshot), true);
  snapshot.decisions = []; snapshot.decision_count = 0;
  assert.equal(validObserveDecisionJoin(thread, snapshot), true);
  assert.equal(validObserveDecisionJoin({...thread, threads: []}, snapshot), false);
});

test('decision journey guard refuses crossed epochs, consumers, threads, invented counts and unbounded reads', () => {
  for (const mutate of [value => {value.runtime_epoch_id = 'other-owner';},
    value => {value.source = 'repository-file';}, value => {value.scope = 'durable-history';},
    value => {value.authority_effect = 'approve';}, value => {value.decision_count = -1;},
    value => {value.decision_count = 2;}, value => {value.session_count = -1;},
    value => {value.observed_at_unix_ms = 'now';}, value => {value.truncated = true;},
    value => {value.decisions[0].consumer_ref = `gateway-consumer:${'0'.repeat(64)}`;},
    value => {value.decisions[0].thread_ref = `backend-thread:${'0'.repeat(64)}`;},
    value => {value.decisions[0].decision_digest = null;},
    value => {value.decisions[0].evidence_event_digest = 'invalid';},
    value => {value.extra = 'x'.repeat(64 * 1024);}]) {
    const {thread, snapshot} = decisionFixture(); mutate(snapshot);
    assert.equal(validObserveDecisionJoin(thread, snapshot), false);
  }
  assert.equal(validObserveDecisionJoin(null, decisionFixture().snapshot), false);
  assert.equal(validObserveDecisionJoin(decisionFixture().thread, null), false);
});

test('exact Observe owner guard accepts the two scoped sources and pending transitions', () => {
  for (const source of ['codex', 'dsh']) for (const pending of [0, 1])
    assert.equal(validObserveOwnerRead(fixture(source, pending), source, pending), true);
  assert.equal(OBSERVE_OWNER_STAGES.codex.length, 5); assert.equal(OBSERVE_OWNER_STAGES.dsh.length, 9);
});
test('unknown source is refused before allocating a browser, compiler or owner', async () => {
  for (const source of ['unknown', 'toString', '__proto__', null]) {
    assert.equal(validObserveOwnerRead(fixture('codex'), source, 0), false);
    await assert.rejects(createObserveOwnerBrowserProbe(source), /Select exactly one/);
  }
});
test('exact journey guard rejects private/unsealed/applying/unsupported/stale-shaped owner feedback', () => {
  for (const source of ['codex', 'dsh']) {
    const row = value => source === 'codex' ? value.threads[0] : value.dsh_web_activity.agents[0];
    for (const mutate of [value => {value.text = 'private';}, value => {value.mode = 'apply-scoped';},
      value => {value.checkpoint_digest = null;}, value => {value.source = 'browser';},
      value => {value.pending_feedback_count = 1;}, value => {value.retained_lesson_count = 1;},
      value => {value.dispatched_application_count = 1;}, value => {value.status = 'unavailable';},
      value => {value.observation_digest = '0'.repeat(64);}, value => {value.durability = 'process-memory';}]) {
      const value = fixture(source); mutate(row(value).learning_feedback);
      // Re-seal semantic derivatives: a valid applying/process-memory record
      // still must not satisfy this exact Observe/fsync/zero-application proof.
      const feedback = row(value).learning_feedback;
      if (feedback.observation_digest !== '0'.repeat(64)) {
        const {observation_digest, ...material} = feedback;
        feedback.observation_digest = digestValue(material);
      }
      assert.equal(validObserveOwnerRead(value, source, 0), false);
    }
    const wrong = fixture(source);
    if (source === 'codex') row(wrong).plan_obligation_count = 30;
    else row(wrong).are_plan_head.plan_progress.obligation_count = 30;
    assert.equal(validObserveOwnerRead(wrong, source, 0), false);
    assert.equal(validObserveOwnerRead(fixture(source), source, -1), false);
    const effect = fixture(source); effect.authority_effect = 'activate';
    assert.equal(validObserveOwnerRead(effect, source, 0), false);
  }
});
