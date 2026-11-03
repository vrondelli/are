import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {mkdtempSync, writeFileSync, rmSync, symlinkSync, mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadManagedPlanSelection, createManagedPlanContextProvider} from '../src/managed-plan-context.mjs';
import {materializeReasoningPlanContext} from '../../reasoning-state-runtime/plan-context.mjs';
import {createReasoningStateLedger, appendReasoningPlanContext} from '../../reasoning-state-runtime/index.mjs';

const hash = text => createHash('sha256').update(text).digest('hex');

test('source observation rechecks per private read, shares only that read and restores without admitting a turn', t => {
  const f = fixture(t), p = createManagedPlanContextProvider(f), read = Object.freeze({});
  const first = p.observeSources(read);
  assert.equal(first.status, 'verified-at-read');
  assert.equal(first.selection_digest, p.readiness.selection_digest);
  assert.deepEqual(first.source_digests, Object.fromEntries(f.selection.source_refs.map(s => [s.source_ref, s.source_digest])));
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first.source_digests));
  writeFileSync(join(f.workspace, 'source-1.md'), 'changed bytes');
  assert.strictEqual(p.observeSources(read), first, 'consumers share one consistent read, not separate reads per row');
  const unavailable = p.observeSources(Object.freeze({}));
  assert.deepEqual(unavailable, {status: 'unverified-at-read', selection_digest: first.selection_digest, source_digests: null});
  assert.equal(p.observeSources().status, 'unverified-at-read', 'default calls never reuse a stale read');
  writeFileSync(join(f.workspace, 'source-1.md'), 'Typed fixture source 1, not source approval.');
  assert.equal(p.observeSources().status, 'verified-at-read');
  assert.doesNotMatch(JSON.stringify(first), /Typed fixture|model_admitted|completed_count|workspace|selection_path/);
  for (const value of [null, [], 'caller-key', 1]) assert.throws(() => p.observeSources(value), /observation-context-invalid/);
});

test('source observation fails closed on selected file loss, symlinks, byte limits and selection replacement', t => {
  for (const kind of ['missing', 'symlink', 'large-source', 'large-selection', 'changed-selection']) {
    const f = fixture(t), p = createManagedPlanContextProvider(f), path = join(f.workspace, 'source-1.md');
    if (kind === 'missing') rmSync(path);
    if (kind === 'symlink') {rmSync(path); symlinkSync(join(f.workspace, 'source-2.md'), path);}
    if (kind === 'large-source') writeFileSync(path, 'x'.repeat(1024 * 1024 + 1));
    if (kind === 'large-selection') writeFileSync(f.selection_path, ' '.repeat(16385));
    if (kind === 'changed-selection') {f.selection.feature_obligations[0].summary = 'replacement'; f.save();}
    assert.deepEqual(p.observeSources(), {status: 'unverified-at-read', selection_digest: p.readiness.selection_digest,
      source_digests: null}, kind);
    assert.throws(() => p.provider({thread_ref: 'owned'}), /selection-invalid-or-drifted/, 'read failure never weakens admission');
  }
});
function fixture(t) {
  const workspace = mkdtempSync(join(tmpdir(), 'are-managed-plan-'));
  t.after(() => rmSync(workspace, {recursive: true, force: true}));
  const source_refs = Array.from({length: 12}, (_, i) => {
    const ref = `source-${i}.md`, content = `Typed fixture source ${i}, not source approval.`;
    writeFileSync(join(workspace, ref), content);
    return {source_ref: ref, source_digest: hash(content)};
  });
  const selection = {schema_version: 'are.gateway-plan-selection/v1', parent_plan_ref: source_refs[0].source_ref,
    parent_plan_digest: source_refs[0].source_digest, active_slice_id: 'obligation-0', source_refs,
    feature_obligations: Array.from({length: 35}, (_, i) => ({obligation_id: `obligation-${i}`,
      summary: `Keep required fixture feature ${i}`, status: i === 0 ? 'active' : 'open'})),
    unresolved_decisions: Array.from({length: 11}, (_, i) => ({decision_id: `question-${i}`, question: `Who owns fixture choice ${i}?`}))};
  const selection_path = join(workspace, 'selection.json');
  const save = () => writeFileSync(selection_path, JSON.stringify(selection)); save();
  return {workspace, selection_path, selection, save};
}

test('managed plan selection retains every typed source, obligation and question without an adapter dependency', t => {
  const f = fixture(t), selected = loadManagedPlanSelection(f);
  assert.deepEqual(selected.template.source_refs, f.selection.source_refs);
  assert.deepEqual(selected.template.feature_obligations, f.selection.feature_obligations);
  assert.deepEqual(selected.template.unresolved_decisions, f.selection.unresolved_decisions);
  assert.deepEqual(selected.readiness, {status: 'configured', selection_digest: selected.descriptor.selection_digest,
    obligation_count: 35, decision_count: 11, source_count: 12, authority_effect: 'none'});
  assert.ok(!JSON.stringify(selected.readiness).includes('Typed fixture'));
  f.selection.schema_version = 'are.dsh-host-plan-selection/v1'; f.save();
  assert.deepEqual(loadManagedPlanSelection(f).template, selected.template);
});

test('a static managed plan reuses exact thread context, refuses another thread and is not a successor', t => {
  const f = fixture(t), p = createManagedPlanContextProvider(f), ledger = createReasoningStateLedger();
  const supplied = p.provider({thread_ref: 'owned-thread'});
  assert.equal(materializeReasoningPlanContext(supplied.input,
    {expected_thread_ref: 'owned-thread', source_digests: supplied.source_digests}).ok, true);
  assert.equal(appendReasoningPlanContext(ledger, supplied.input,
    {expected_thread_ref: 'owned-thread', source_digests: supplied.source_digests}).ok, true);
  const repeat = p.provider({thread_ref: 'owned-thread', previous_plan_context_digest: 'f'.repeat(64)});
  assert.deepEqual(repeat, supplied);
  assert.equal(appendReasoningPlanContext(ledger, repeat.input,
    {expected_thread_ref: 'owned-thread', source_digests: repeat.source_digests}).disposition, 'duplicate');
  assert.equal(ledger.snapshot().length, 1);
  assert.equal(materializeReasoningPlanContext(supplied.input,
    {expected_thread_ref: 'other-thread', source_digests: supplied.source_digests}).ok, false);
  const changed = {...supplied.input, active_slice_id: 'obligation-1'};
  assert.deepEqual(appendReasoningPlanContext(ledger, changed,
    {expected_thread_ref: 'owned-thread', source_digests: supplied.source_digests}).reason_codes,
  ['reasoning.plan-context-stale-predecessor']);
});

test('the managed provider rechecks sources and pinned selection bytes rather than returning a stale cache', t => {
  const f = fixture(t), p = createManagedPlanContextProvider(f);
  const target = join(f.workspace, f.selection.source_refs[5].source_ref);
  writeFileSync(target, 'changed bytes');
  assert.throws(() => p.provider({thread_ref: 'owned'}), /managed-plan.selection-invalid-or-drifted/);
  f.selection.source_refs[5].source_digest = hash('changed bytes'); f.save();
  assert.throws(() => p.provider({thread_ref: 'owned'}), /managed-plan.selection-invalid-or-drifted/,
    'updating source and selection together cannot change the pinned owner selection');
  assert.equal(loadManagedPlanSelection(f).readiness.obligation_count, 35);
});

test('managed selection rejects traversal, final and intermediate source symlinks and selection symlinks', t => {
  for (const kind of ['traversal', 'final', 'intermediate', 'selection']) {
    const f = fixture(t);
    if (kind === 'traversal') f.selection.source_refs[1].source_ref = '../source-1.md';
    if (kind === 'final') {
      rmSync(join(f.workspace, 'source-1.md'));
      symlinkSync(join(f.workspace, 'source-2.md'), join(f.workspace, 'source-1.md'));
    }
    if (kind === 'intermediate') {
      mkdirSync(join(f.workspace, 'real')); writeFileSync(join(f.workspace, 'real/source.md'), 'aliased');
      symlinkSync(join(f.workspace, 'real'), join(f.workspace, 'alias'), 'dir');
      f.selection.source_refs[1] = {source_ref: 'alias/source.md', source_digest: hash('aliased')};
    }
    f.save();
    if (kind === 'selection') {
      const link = join(f.workspace, 'link.json'); symlinkSync(f.selection_path, link); f.selection_path = link;
    }
    assert.throws(() => loadManagedPlanSelection(f), /managed-plan.selection-invalid-or-drifted/, kind);
  }
});

test('managed selection is closed and cannot quietly advance, replace, prune or forge source verification', t => {
  for (const mutate of [s => {s.unknown = true;}, s => {s.schema_version = 'are.dsh-host-plan-selection/v2';},
    s => {s.plan_transition = {kind: 'advance', predecessors: []};}, s => {s.source_refs[1].source_digest = 'a'.repeat(64);},
    s => {s.source_refs.push(s.source_refs[0]);}, s => {s.feature_obligations[1].summary = s.feature_obligations[0].summary;},
    s => {s.feature_obligations = [];}, s => {s.active_slice_id = 'missing';}, s => {s.source_refs[1].extra = true;}]) {
    const f = fixture(t); mutate(f.selection); f.save();
    assert.throws(() => loadManagedPlanSelection(f), /managed-plan.selection-invalid-or-drifted/);
  }
  const f = fixture(t);
  assert.throws(() => loadManagedPlanSelection({...f, selection_digest: 'a'.repeat(64)}), /managed-plan.selection-invalid-or-drifted/);
  assert.throws(() => loadManagedPlanSelection({...f, workspace: '.'}), /managed-plan.selection-invalid-or-drifted/);
  assert.throws(() => loadManagedPlanSelection({...f, selection_path: 'selection.json'}), /managed-plan.selection-invalid-or-drifted/);
});

test('managed plan selection preserves existing selection and per-source byte limits', t => {
  const f = fixture(t); writeFileSync(f.selection_path, ' '.repeat(16385));
  assert.throws(() => loadManagedPlanSelection(f), /managed-plan.selection-invalid-or-drifted/);
  f.save(); const content = 'x'.repeat(1024 * 1024 + 1);
  writeFileSync(join(f.workspace, 'source-1.md'), content);
  f.selection.source_refs[1].source_digest = hash(content); f.save();
  assert.throws(() => loadManagedPlanSelection(f), /managed-plan.selection-invalid-or-drifted/);
});
