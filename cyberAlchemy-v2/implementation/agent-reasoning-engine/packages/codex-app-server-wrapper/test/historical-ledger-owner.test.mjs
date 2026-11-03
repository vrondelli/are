import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync, rmSync, readFileSync, writeFileSync, renameSync, chmodSync, linkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createCodexAppServerWrapper, isWrapperHistoryCaptureOwnedBy} from '../src/wrapper.mjs';
import {loadRepositoryProfile} from '../index.mjs';
import {acquireReasoningStateWriterLock, createReasoningStateLedger,
  createAppendOnlyFileReasoningStateSink, createMemoryReasoningStateSink,
  inspectReasoningStateFileOwner, recoverReasoningStateLedger, importPortableReasoningEpoch,
  activateReasoningStateFileOwner, inspectActiveReasoningStateFileOwner,
  executeReasoningStateTransition, appendReasoningPlanContext, createReasoningStateBranch,
  appendReasoningStateReduction, appendReasoningCounterevidence, checkpointReasoningStateByRisk,
  exportPortableReasoningEpoch, replayReasoningStateEpoch} from '../../reasoning-state-runtime/index.mjs';
import {digestValue} from '../src/canonical.mjs';
import {createEvidenceLedger} from '../src/evidence-ledger.mjs';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const loaded = loadRepositoryProfile(resolve(packageRoot, 'profiles/repository-v1.json'), resolve(packageRoot, '../../../../..'));
assert.equal(loaded.ok, true);

function fixture(t,{event_count=1,payload_bytes=0}={}) {
  const root = mkdtempSync(join(tmpdir(), 'are-historical-ledger-'));
  const path = join(root, 'reasoning.jsonl');
  const resources = [];
  t.after(() => {
    for (const resource of resources.reverse()) {try {resource.close?.(); resource.release?.();} catch {}}
    rmSync(root, {recursive: true, force: true});
  });
  const seed = createReasoningStateLedger({ledger_id: loaded.value.reasoning_state.ledger_id,
    sink: createAppendOnlyFileReasoningStateSink({path})});
  resources.push(seed);
  const digests=[];
  for(let index=0;index<event_count;index++){
    const event = seed.append({event_kind: 'historical-owner-fixture', content: {authority_effect: 'none',
      ...(payload_bytes?{payload:'x'.repeat(payload_bytes),index}:{})}});
    assert.equal(event.ok,true);digests.push(event.event.event_digest);
  }
  const epoch = seed.seal({event_digests: digests, request_ref: 'fixture:history'});
  assert.equal(seed.checkpoint({checkpoint_kind: 'manual', epoch: epoch.value}).ok, true);
  seed.close();
  const profile = structuredClone(loaded.value);
  profile.reasoning_state = {...profile.reasoning_state, storage_mode: 'append-only-file-fsync', log_path: path, single_writer: true};
  const create = (options = {}) => {
    const wrapper = createCodexAppServerWrapper({loaded_profile: profile, decision_profile: loaded.decision_profile,
      definition_catalog: loaded.definition_catalog, ontology_snapshot: loaded.ontology_snapshot,
      source_snapshot: loaded.source_snapshot, context_source_provider: loaded.context_source_provider, ...options});
    resources.push(wrapper);
    return wrapper;
  };
  return {root, path, resources, create};
}

test('cold actual file-ledger capture is read-only, branded, sole-current and revoked on close', t => {
  const f = fixture(t), wrapper = f.create();
  const before = readFileSync(f.path), lockBefore = readFileSync(f.path + '.writer.lock');
  const capture = wrapper.captureHistoricalRecovery();
  assert.equal(capture.assert_current(), true);
  assert.equal(isWrapperHistoryCaptureOwnedBy(capture, wrapper), true);
  assert.equal(isWrapperHistoryCaptureOwnedBy({...capture}, wrapper), false);
  assert.match(capture.basis.loaded_digest, /^[a-f0-9]{64}$/);
  assert.match(capture.basis.recovery_digest, /^[a-f0-9]{64}$/);
  assert.equal(capture.retained_bytes >= 8192 + 2 * before.length, true);
  assert.equal(capture.basis.physical.file_bytes, before.length);
  assert.equal(JSON.stringify(capture).includes(f.path), false);
  const next = wrapper.captureHistoricalRecovery();
  assert.equal(isWrapperHistoryCaptureOwnedBy(capture, wrapper), false);
  assert.throws(() => capture.assert_current(), /stale/);
  assert.equal(next.assert_current(), true);
  assert.deepEqual(readFileSync(f.path), before);
  assert.deepEqual(readFileSync(f.path + '.writer.lock'), lockBefore);
  assert.equal(wrapper.close().ok, true);
  assert.equal(isWrapperHistoryCaptureOwnedBy(next, wrapper), false);
  assert.throws(() => next.assert_current(), /stale|unavailable/);
});

test('cold wrapper joins actual independently recovered loaded identity and fresh wrapper state without rewriting history', t => {
  const f=fixture(t,{event_count:24,payload_bytes:8192});
  const acquired=acquireReasoningStateWriterLock({path:f.path,owner_id:'fixture:loaded-identity'});
  assert.equal(acquired.ok,true);f.resources.push(acquired.lock);
  const recovered=recoverReasoningStateLedger({path:f.path,ledger_id:loaded.value.reasoning_state.ledger_id});
  assert.equal(recovered.ok,true);f.resources.push(recovered.ledger);
  const independent=inspectReasoningStateFileOwner(recovered.ledger,acquired.lock);
  assert.match(independent.recovered_loaded_digest,/^[a-f0-9]{64}$/);
  recovered.ledger.close();acquired.lock.release();
  const before=readFileSync(f.path),wrapper=f.create(),capture=wrapper.captureHistoricalRecovery();
  assert.equal(capture.basis.loaded_digest,digestValue({ledger:independent.recovered_loaded_digest,state:wrapper.inspectState()}));
  for(let index=0;index<8;index++)assert.equal(capture.assert_current(),true);
  assert.equal(isWrapperHistoryCaptureOwnedBy(capture,wrapper),true);
  assert.deepEqual(readFileSync(f.path),before);
});

test('cold loaded identity reuse still fences changed wrapper runtime state without a reasoning-file write',t=>{
  const f=fixture(t),journal=createEvidenceLedger({profile:loaded.value.runtime_journal}),wrapper=f.create({ledger:journal});
  const capture=wrapper.captureHistoricalRecovery(),before=readFileSync(f.path);
  assert.equal(capture.assert_current(),true);
  journal.record({event_kind:'fixture-transient-state-change',direction:'wrapper',method:'fixture'});
  assert.deepEqual(readFileSync(f.path),before,'the actual cold reasoning file did not change');
  assert.throws(()=>capture.assert_current(),/wrapper-ledger-stale/);
  assert.equal(isWrapperHistoryCaptureOwnedBy(capture,wrapper),false);
  assert.throws(()=>wrapper.captureHistoricalRecovery(),/owner-unavailable/,'restoring a snapshot cannot revive the failed owner');
});

test('actual live file owner permits canonical append without reviving the historical capture', t => {
  const f = fixture(t);
  const acquired = acquireReasoningStateWriterLock({path: f.path, owner_id: 'fixture:normal-owner'});
  assert.equal(acquired.ok, true); f.resources.push(acquired.lock);
  const recovered = recoverReasoningStateLedger({path: f.path, ledger_id: loaded.value.reasoning_state.ledger_id});
  assert.equal(recovered.ok, true); f.resources.push(recovered.ledger);
  const basis = inspectReasoningStateFileOwner(recovered.ledger, acquired.lock);
  assert.throws(() => activateReasoningStateFileOwner(recovered.ledger, acquired.lock, digestValue('not-basis')), /basis-unverified/);
  const live = activateReasoningStateFileOwner(recovered.ledger, acquired.lock, digestValue(basis));
  f.resources.push(live);
  assert.throws(() => inspectActiveReasoningStateFileOwner({...live}), /unavailable/);
  const event = recovered.ledger.append({event_kind: 'normal-owner-fixture', content: {authority_effect: 'none'}});
  assert.equal(event.ok, true);
  const epoch = recovered.ledger.seal({event_digests: [event.event.event_digest], request_ref: 'fixture:normal'});
  assert.equal(epoch.ok, true);
  assert.equal(recovered.ledger.checkpoint({checkpoint_kind: 'manual', epoch: epoch.value}).ok, true);
  const current = inspectActiveReasoningStateFileOwner(live);
  assert.equal(current.record_count > basis.record_count, true);
  assert.equal(current.current_loaded_digest !== basis.recovered_loaded_digest, true);
  assert.throws(() => inspectReasoningStateFileOwner(recovered.ledger, acquired.lock), /mutation-attempt/);
  live.close(); assert.throws(() => inspectActiveReasoningStateFileOwner(live), /unavailable/);
});

test('live owner refuses loaded aliases and remains faulted after bytes are restored', t => {
  const f = fixture(t), acquired = acquireReasoningStateWriterLock({path: f.path, owner_id: 'fixture:normal-fault'});
  assert.equal(acquired.ok, true); f.resources.push(acquired.lock);
  const recovered = recoverReasoningStateLedger({path: f.path, ledger_id: loaded.value.reasoning_state.ledger_id});
  assert.equal(recovered.ok, true); f.resources.push(recovered.ledger);
  const live = activateReasoningStateFileOwner(recovered.ledger, acquired.lock,
    digestValue(inspectReasoningStateFileOwner(recovered.ledger, acquired.lock)));
  f.resources.push(live);
  const original = [...recovered.ledger._state.epochs];
  recovered.ledger._state.epochs.clear();
  assert.throws(() => inspectActiveReasoningStateFileOwner(live), /loaded-ledger-drift/);
  for (const [key, value] of original) recovered.ledger._state.epochs.set(key, value);
  assert.throws(() => inspectActiveReasoningStateFileOwner(live), /unavailable/);
});

test('wrapper normal-owner preparation refuses copied adoption before invoking it', t => {
  const f = fixture(t), wrapper = f.create(), capture = wrapper.captureHistoricalRecovery();
  let invoked = false;
  assert.throws(() => wrapper.prepareNormalRecoveryOwner(capture, {assert_current: () => {invoked = true;}}), /handoff-unverified/);
  assert.equal(invoked, false); assert.equal(capture.assert_current(), true);
});

for (const mutation of ['appended-event-alias', 'appended-map-alias', 'mutable-equal-value'])
  test(`live owner immutable replay refuses ${mutation}`, t => {
    const f = fixture(t), acquired = acquireReasoningStateWriterLock({path: f.path, owner_id: 'fixture:normal-replay'});
    assert.equal(acquired.ok, true); f.resources.push(acquired.lock);
    const recovered = recoverReasoningStateLedger({path: f.path, ledger_id: loaded.value.reasoning_state.ledger_id});
    assert.equal(recovered.ok, true); f.resources.push(recovered.ledger);
    const live = activateReasoningStateFileOwner(recovered.ledger, acquired.lock,
      digestValue(inspectReasoningStateFileOwner(recovered.ledger, acquired.lock)));
    f.resources.push(live);
    const appended = recovered.ledger.append({event_kind: 'normal-replay', content: {nested: {value: 1}}});
    assert.equal(appended.ok, true);
    inspectActiveReasoningStateFileOwner(live);
    const state = recovered.ledger._state, original = state.events.at(-1), alias = structuredClone(original);
    if (mutation === 'appended-event-alias') state.events[state.events.length - 1] = alias;
    else if (mutation === 'appended-map-alias') state.eventsByDigest.set(original.event_digest, alias);
    else {
      // Force a genuine revision; mutable but byte-equivalent aliases must not
      // become a trusted immutable baseline during the next canonical replay.
      assert.equal(recovered.ledger.append({event_kind: 'next-revision', content: {value: 2}}).ok, true);
      state.events[state.events.indexOf(original)] = alias;
    }
    assert.throws(() => inspectActiveReasoningStateFileOwner(live), /loaded-ledger-drift/);
    assert.throws(() => inspectActiveReasoningStateFileOwner(live), /unavailable/);
  });

for (const mutation of ['flush', 'append', 'refused-append', 'loaded-events', 'loaded-epoch', 'loaded-frontier',
  'sink-substitution', 'ledger-id-substitution', 'file-replacement', 'lock-replacement', 'file-mode', 'lock-mode',
  'file-hardlink', 'lock-hardlink', 'parent-mode', 'recovery-marker', 'file-write-restore', 'lock-write-restore']) {
  test(`historical ledger capture rejects ${mutation} before another history read`, t => {
    const f = fixture(t), wrapper = f.create(), capture = wrapper.captureHistoricalRecovery();
    // Wrapper intentionally does not expose its owning reasoning ledger. A
    // separately recovered actual owner tests loaded-state aliases below.
    if (['loaded-events', 'loaded-epoch', 'loaded-frontier', 'sink-substitution', 'ledger-id-substitution'].includes(mutation)) {
      wrapper.close();
      const lock = acquireReasoningStateWriterLock({path: f.path, owner_id: 'fixture:canonical-owner'});
      assert.equal(lock.ok, true); f.resources.push(lock.lock);
      const recovered = recoverReasoningStateLedger({path: f.path, ledger_id: loaded.value.reasoning_state.ledger_id});
      assert.equal(recovered.ok, true); f.resources.push(recovered.ledger);
      f.resources.push(recovered.ledger._state.sink);
      assert.equal(inspectReasoningStateFileOwner(recovered.ledger, lock.lock).record_count > 0, true);
      const internal = recovered.ledger._state;
      if (mutation === 'loaded-events') internal.events.push({...internal.events[0]});
      if (mutation === 'loaded-epoch') internal.epochs.clear();
      if (mutation === 'loaded-frontier') internal.frontiers.set('fabricated', {});
      if (mutation === 'sink-substitution') internal.sink = createMemoryReasoningStateSink();
      if (mutation === 'ledger-id-substitution') internal.ledgerId = 'fabricated';
      assert.throws(() => inspectReasoningStateFileOwner(recovered.ledger, lock.lock), /history[.-]/);
      return;
    }
    if (['flush', 'append', 'refused-append'].includes(mutation)) {
      wrapper.close();
      const lock = acquireReasoningStateWriterLock({path: f.path, owner_id: 'fixture:canonical-owner'});
      assert.equal(lock.ok, true); f.resources.push(lock.lock);
      const recovered = recoverReasoningStateLedger({path: f.path, ledger_id: loaded.value.reasoning_state.ledger_id});
      assert.equal(recovered.ok, true); f.resources.push(recovered.ledger);
      const first = inspectReasoningStateFileOwner(recovered.ledger, lock.lock);
      const sink = recovered.ledger._state.sink;
      if (mutation === 'flush') assert.equal(sink.flush().ok, true);
      if (mutation === 'append') assert.equal(sink.append({unexpected: true}).ok, true);
      if (mutation === 'refused-append') {const cyclic = {}; cyclic.self = cyclic; assert.equal(sink.append(cyclic).ok, false);}
      try {assert.notEqual(inspectReasoningStateFileOwner(recovered.ledger, lock.lock).sink_revision, first.sink_revision);}
      catch (error) {assert.match(error.message, /history[.-]/);}
      assert.throws(() => capture.assert_current(), /stale|unavailable/);
      return;
    }
    if (mutation.endsWith('-replacement')) {
      const target = f.path + (mutation.startsWith('lock') ? '.writer.lock' : '');
      const contents = readFileSync(target);
      renameSync(target, target + '.old'); writeFileSync(target, contents, {mode: 0o600});
    }
    if (mutation === 'file-mode') chmodSync(f.path, 0o644);
    if (mutation === 'lock-mode') chmodSync(f.path + '.writer.lock', 0o644);
    if (mutation === 'file-hardlink') linkSync(f.path, f.path + '.link');
    if (mutation === 'lock-hardlink') linkSync(f.path + '.writer.lock', f.path + '.lock-link');
    if (mutation === 'parent-mode') chmodSync(f.root, 0o755);
    if (mutation === 'recovery-marker') writeFileSync(f.path + '.writer.lock.recovery.lock', '', {mode: 0o600});
    if (mutation.endsWith('-write-restore')) {
      const target = f.path + (mutation.startsWith('lock') ? '.writer.lock' : '');
      const contents = readFileSync(target);
      writeFileSync(target, Buffer.concat([contents, Buffer.from('x')])); writeFileSync(target, contents);
    }
    assert.throws(() => capture.assert_current(), /history[.-]/);
    assert.equal(isWrapperHistoryCaptureOwnedBy(capture, wrapper), false);
    assert.throws(() => wrapper.captureHistoricalRecovery(), /history[.-]/);
  });
}

test('memory, caller-ledger and unlocked wrappers cannot claim physical historical ownership', t => {
  const f = fixture(t);
  for (const options of [
    {loaded_profile: {...loaded.value, reasoning_state: {...loaded.value.reasoning_state, storage_mode: 'memory'}}},
    {reasoning_ledger: createReasoningStateLedger()},
    {loaded_profile: {...loaded.value, reasoning_state: {...loaded.value.reasoning_state,
      storage_mode: 'append-only-file-fsync', log_path: f.path, single_writer: false}}},
  ]) {
    const wrapper = f.create(options);
    assert.throws(() => wrapper.captureHistoricalRecovery(), /owner-unavailable/);
    wrapper.close();
  }
});

test('canonical file owner refuses copied ledger or copied writer-lock objects', t => {
  const f = fixture(t);
  const lock = acquireReasoningStateWriterLock({path: f.path, owner_id: 'fixture:canonical-owner'});
  assert.equal(lock.ok, true); f.resources.push(lock.lock);
  const recovered = recoverReasoningStateLedger({path: f.path, ledger_id: loaded.value.reasoning_state.ledger_id});
  assert.equal(recovered.ok, true); f.resources.push(recovered.ledger);
  assert.throws(() => inspectReasoningStateFileOwner({...recovered.ledger}, lock.lock), /verified/);
  assert.throws(() => inspectReasoningStateFileOwner(recovered.ledger, {...lock.lock}), /unavailable/);
  lock.lock.release();
  assert.throws(() => inspectReasoningStateFileOwner(recovered.ledger, lock.lock), /unavailable/);
});

test('capture fails before publication if the recovered loaded state was already edited', t => {
  const f = fixture(t);
  const lock = acquireReasoningStateWriterLock({path: f.path, owner_id: 'fixture:canonical-owner'});
  assert.equal(lock.ok, true); f.resources.push(lock.lock);
  const recovered = recoverReasoningStateLedger({path: f.path, ledger_id: loaded.value.reasoning_state.ledger_id});
  assert.equal(recovered.ok, true); f.resources.push(recovered.ledger);
  recovered.ledger._state.eventsByDigest.clear();
  assert.throws(() => inspectReasoningStateFileOwner(recovered.ledger, lock.lock), /loaded-ledger-drift/);
});

test('failed current-owner checks cannot be resealed after restoring the parent mode', t => {
  const f = fixture(t), wrapper = f.create(), capture = wrapper.captureHistoricalRecovery();
  chmodSync(f.root, 0o755);
  assert.throws(() => capture.assert_current(), /parent-unverified/);
  chmodSync(f.root, 0o700);
  assert.throws(() => wrapper.captureHistoricalRecovery(), /owner-unavailable/);
});

test('history capture has closed input and refuses uploaded history or flags', t => {
  const f = fixture(t), wrapper = f.create(), capture = wrapper.captureHistoricalRecovery();
  assert.throws(() => wrapper.captureHistoricalRecovery({allow_memory: true}), /input-refused/);
  assert.equal(isWrapperHistoryCaptureOwnedBy(capture, wrapper), false);
  assert.throws(() => capture.assert_current(), /stale/);
  assert.throws(() => wrapper.captureHistoricalRecovery(), /owner-unavailable/);
});

for (const mutation of ['map-values', 'map-get', 'set-has', 'array-iterator', 'array-prototype',
  'map-prototype', 'state-accessor', 'array-accessor', 'state-method', 'events-replacement']) {
  test(`canonical loaded owner rejects ${mutation} aliases before interpreting history`, t => {
    const f = fixture(t);
    const lock = acquireReasoningStateWriterLock({path: f.path, owner_id: 'fixture:canonical-owner'});
    assert.equal(lock.ok, true); f.resources.push(lock.lock);
    const recovered = recoverReasoningStateLedger({path: f.path, ledger_id: loaded.value.reasoning_state.ledger_id});
    assert.equal(recovered.ok, true); f.resources.push(recovered.ledger);
    const state = recovered.ledger._state;
    if (mutation === 'map-values') state.epochs.values = () => [].values();
    if (mutation === 'map-get') state.epochs.get = () => null;
    if (mutation === 'set-has') state.retainedCheckpoints.has = () => false;
    if (mutation === 'array-iterator') state.events[Symbol.iterator] = function* () {};
    if (mutation === 'array-prototype') Object.setPrototypeOf(state.events, Object.create(Array.prototype));
    if (mutation === 'map-prototype') Object.setPrototypeOf(state.epochs, Object.create(Map.prototype));
    if (mutation === 'state-accessor') {
      const events = state.events;
      Object.defineProperty(state, 'events', {get() {throw Error('unexpected getter execution');}, configurable: true});
      t.after(() => Object.defineProperty(state, 'events', {value: events, writable: true, configurable: true}));
    }
    if (mutation === 'array-accessor') Object.defineProperty(state.events, '0', {get() {throw Error('unexpected array getter execution');}});
    if (mutation === 'state-method') state.toJSON = () => ({});
    if (mutation === 'events-replacement') state.events = [...state.events];
    assert.throws(() => inspectReasoningStateFileOwner(recovered.ledger, lock.lock), /loaded-ledger-shape-drift/);
  });
}

for (const method of ['append', 'seal', 'checkpoint', 'sealFrontier']) {
  test(`refused actual ledger ${method} attempt revokes cold ownership without a file write`, t => {
    const f = fixture(t);
    const lock = acquireReasoningStateWriterLock({path: f.path, owner_id: 'fixture:canonical-owner'});
    assert.equal(lock.ok, true); f.resources.push(lock.lock);
    const recovered = recoverReasoningStateLedger({path: f.path, ledger_id: loaded.value.reasoning_state.ledger_id});
    assert.equal(recovered.ok, true); f.resources.push(recovered.ledger);
    inspectReasoningStateFileOwner(recovered.ledger, lock.lock);
    const before = readFileSync(f.path);
    const result = recovered.ledger[method]({checkpoint_kind: 'invalid', event_digests: ['invalid']});
    assert.equal(result.ok, false);
    assert.deepEqual(readFileSync(f.path), before);
    assert.throws(() => inspectReasoningStateFileOwner(recovered.ledger, lock.lock), /ledger-mutation-attempt/);
  });
}

for (const operation of [importPortableReasoningEpoch, executeReasoningStateTransition, appendReasoningPlanContext,
  createReasoningStateBranch, appendReasoningStateReduction, appendReasoningCounterevidence, checkpointReasoningStateByRisk]) {
  test(`refused exported ${operation.name} execution fences the real cold owner`, t => {
    const f = fixture(t);
    const lock = acquireReasoningStateWriterLock({path: f.path, owner_id: 'fixture:canonical-owner'});
    assert.equal(lock.ok, true); f.resources.push(lock.lock);
    const recovered = recoverReasoningStateLedger({path: f.path, ledger_id: loaded.value.reasoning_state.ledger_id});
    assert.equal(recovered.ok, true); f.resources.push(recovered.ledger);
    inspectReasoningStateFileOwner(recovered.ledger, lock.lock);
    const before = readFileSync(f.path);
    assert.equal(operation(recovered.ledger, {boundary: 'invalid'}).ok, false);
    assert.deepEqual(readFileSync(f.path), before);
    assert.throws(() => inspectReasoningStateFileOwner(recovered.ledger, lock.lock), /ledger-mutation-attempt/);
  });
}

test('explicit pure replay/export readers do not falsely invalidate cold ownership', t => {
  const f = fixture(t);
  const lock = acquireReasoningStateWriterLock({path: f.path, owner_id: 'fixture:canonical-owner'});
  assert.equal(lock.ok, true); f.resources.push(lock.lock);
  const recovered = recoverReasoningStateLedger({path: f.path, ledger_id: loaded.value.reasoning_state.ledger_id});
  assert.equal(recovered.ok, true); f.resources.push(recovered.ledger);
  const before = inspectReasoningStateFileOwner(recovered.ledger, lock.lock);
  assert.equal(replayReasoningStateEpoch(recovered.ledger, recovered.ledger.epochs()[0]).ok, true);
  exportPortableReasoningEpoch(recovered.ledger, recovered.ledger.epochs()[0], {});
  assert.deepEqual(inspectReasoningStateFileOwner(recovered.ledger, lock.lock), before);
});

// Open Questions: full held native/private/source history join and settlement
// remain owned by the finishing DAG. These tests never launch a native backend.
