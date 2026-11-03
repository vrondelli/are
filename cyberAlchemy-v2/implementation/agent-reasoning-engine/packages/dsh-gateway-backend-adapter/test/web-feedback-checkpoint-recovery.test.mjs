import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs, {appendFileSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {createRequire, syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {nativeTest as test, deferNativeDshModule} from './fixtures/native-test-policy.mjs';
import {digestValue} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {acquireReasoningStateWriterLock, recoverReasoningStateLedger} from '../../reasoning-state-runtime/index.mjs';
import {createDshOwnedLearningRuntime} from '../src/web-owned-learning.mjs';
import {createDshFeedbackCheckpointRecovery} from '../src/web-feedback-checkpoint-recovery.mjs';

const require = createRequire(import.meta.url);
const dshRequire = createRequire(require.resolve('@deepseek-ai/dsh/package.json'));
const {Session} = await deferNativeDshModule(() => import(pathToFileURL(dshRequire.resolve('@deepseek-ai/dsh-session')).href));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const ledgerId = 'dsh-objectives:are-gateway-sessions:file';

function fixture(kind = 'dsh-learning-feedback-source', operation = 'put') {
  const home = mkdtempSync(join(tmpdir(), 'are-dsh-feedback-recovery-'));
  const path = join(home, 'are-web-gateway.jsonl.objectives.jsonl');
  let ledger = recoverReasoningStateLedger({path, ledger_id: ledgerId}).ledger;
  const root = ledger.append({event_kind: 'request-interpreted', content: {
    requirements: Array.from({length: 30}, (_, i) => `retain-obligation-${i + 1}`),
    manual_requirement: 'retain-manual-requirement', authority_effect: 'none'}});
  const epoch = ledger.seal({event_digests: [root.event.event_digest]});
  assert.equal(ledger.checkpoint({checkpoint_kind: 'before-model-request', epoch: epoch.value}).ok, true);
  const binding = {consumer_id: 'consumer', binding_id: 'binding', generation: 1, writer_ref: 'writer'};
  const identity = {consumer_ref: 'owner', thread_ref: 'thread'};
  const input = {session_id: 'session', owned_binding: binding};
  const configuration = {enabled: true, participant_ref: 'owner', product_ref: 'ARE', policy: {mode: 'observe'}};
  const observations = [];
  const session = Session.create('session');
  const ports = {read_historical_binding: () => ({identity}),
    read_native_event: ({native_event_seq}) => session.snapshotEvents().find(event => event.seq === native_event_seq),
    session_store: {getSession: () => ({host_observations: observations})}};
  const args = value => ({ledger: value, configuration, session_store: ports.session_store,
    read_binding: ports.read_historical_binding});
  let deny = false;
  const runtime = createDshOwnedLearningRuntime(args({...ledger, checkpoint: cp => {
    if (deny && ledger.snapshot().at(-1).event_kind === kind) return {ok: false};
    return ledger.checkpoint(cp);
  }}));
  const committed = (note, deleted = false) => {
    const event = deleted ? session.append('feedback/message-delete', {sessionId: 'session', messageId: 'message'})
      : session.append('feedback/message-put', {sessionId: 'session', item: {
        messageId: 'message', version: `v-${session.snapshotEvents().length}`, rating: 'negative', note}});
    for (const type of ['dsh-message-feedback-admitted', 'dsh-message-feedback-committed']) observations.push({
      kind: type, thread_ref: identity.thread_ref, binding_id_digest: digestValue(binding.binding_id),
      generation: binding.generation, native_event_seq: event.seq, event_digest: digestValue(event)});
    return {...input, event};
  };
  runtime.ingestFeedback(committed('NEVER-EXPOSE-first-note'));
  const replacement = committed('NEVER-EXPOSE-replacement-note', operation === 'delete');
  deny = true;
  assert.throws(() => runtime.ingestFeedback(replacement), /owner-write-failed/);
  const before = readFileSync(path);
  ledger.close(); ledger = null;
  assert.equal(recoverReasoningStateLedger({path, ledger_id: ledgerId}).ok, false);
  const locked = acquireReasoningStateWriterLock({path, owner_id: 'disposable-recovery-owner'});
  assert.equal(locked.ok, true);
  const request = {home, expected_source_digest: hash(before), ...input, writer_lock: locked.lock};
  return {home, path, before, request, ports, observations, replacement, args,
    close() { ledger?.close(); locked.lock.release(); rmSync(home, {recursive: true, force: true}); }};
}

test('an exact committed feedback-source gap appends one checkpoint and reopens without redispatch or false learning', async () => {
  const h = fixture();
  let reopened;
  try {
    const lockBefore = readFileSync(`${h.path}.writer.lock`);
    const recovery = createDshFeedbackCheckpointRecovery(h.ports);
    const result = await recovery.reconcile(h.request);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.disposition, 'checkpoint-retained');
    assert.equal(result.model_requests_dispatched, 0);
    const after = readFileSync(h.path);
    assert.deepEqual(after.subarray(0, h.before.length), h.before, 'Every original record and requirement is retained.');
    const added = after.subarray(h.before.length).toString().trim().split('\n');
    assert.equal(added.length, 1);
    assert.equal(JSON.parse(added[0]).record_kind, 'reasoning-state-checkpoint');
    assert.deepEqual(readFileSync(`${h.path}.writer.lock`), lockBefore, 'Recovery never removes or replaces the owner lock.');
    assert.doesNotMatch(JSON.stringify(result), /NEVER-EXPOSE|retain-obligation|retain-manual|session|binding|writer|owner/u);
    const retry = await recovery.reconcile(h.request);
    assert.equal(retry.ok, true);
    assert.equal(retry.disposition, 'already-retained');
    assert.deepEqual(readFileSync(h.path), after, 'An exact retry never duplicates the checkpoint.');
    reopened = recoverReasoningStateLedger({path: h.path, ledger_id: ledgerId}).ledger;
    assert.ok(reopened);
    const runtime = createDshOwnedLearningRuntime(h.args(reopened));
    assert.equal(runtime.readFeedback({session_id: h.request.session_id,
      owned_binding: h.request.owned_binding}).status, 'unavailable', 'A retained source is not a completed projection.');
    assert.equal(runtime.ingestFeedback(h.replacement).ok, true);
    const feedback = runtime.readFeedback({session_id: h.request.session_id, owned_binding: h.request.owned_binding});
    assert.equal(feedback.pending_feedback_count, 1);
    assert.equal(feedback.retained_lesson_count, 0, 'Recovery does not approve a lesson.');
    assert.doesNotMatch(readFileSync(h.path).toString(), /NEVER-EXPOSE/u);
  } finally { reopened?.close(); h.close(); }
});

test('missing, mismatched and non-native evidence cannot adopt a feedback checkpoint', async () => {
  for (const fault of ['source', 'native', 'binding', 'commit', 'lock', 'extra']) {
    const h = fixture();
    try {
      const ports = {...h.ports};
      const request = {...h.request};
      if (fault === 'source') request.expected_source_digest = 'a'.repeat(64);
      if (fault === 'native') ports.read_native_event = async () => ({...h.replacement.event,
        data: {...h.replacement.event.data, item: {...h.replacement.event.data.item, note: 'NEVER-EXPOSE-tampered'}}});
      if (fault === 'binding') ports.read_historical_binding = () => ({identity: {consumer_ref: 'other', thread_ref: 'thread'}});
      if (fault === 'commit') ports.session_store = {getSession: () => ({host_observations: h.observations.filter(row => row.kind !== 'dsh-message-feedback-committed')})};
      if (fault === 'lock') request.writer_lock = {inspect: () => ({released: false, lock_digest: 'a'.repeat(64)})};
      if (fault === 'extra') request.allow_uncheckpointed = true;
      const result = await createDshFeedbackCheckpointRecovery(ports).reconcile(request);
      assert.equal(result.ok, false, fault);
      assert.equal(result.model_requests_dispatched, 0);
      assert.equal(result.checkpoint_append_status, 'not-started');
      assert.deepEqual(readFileSync(h.path), h.before, fault);
      assert.doesNotMatch(JSON.stringify(result), /NEVER-EXPOSE/u);
    } finally { h.close(); }
  }
  assert.throws(() => createDshFeedbackCheckpointRecovery({}), /recovery-ports-required/);
});

test('retirement and projection tails remain refused rather than being treated as source retention', async () => {
  for (const kind of ['interaction-feedback-retired', 'dsh-learning-feedback-projected']) {
    const h = fixture(kind);
    try {
      const result = await createDshFeedbackCheckpointRecovery(h.ports).reconcile(h.request);
      assert.equal(result.ok, false);
      assert.ok(result.reason_codes.includes('dsh-learning-recovery.tail-unsupported'));
      assert.deepEqual(readFileSync(h.path), h.before);
      assert.equal(recoverReasoningStateLedger({path: h.path, ledger_id: ledgerId}).ok, false);
    } finally { h.close(); }
  }
});

test('a committed delete can retain its source without reviving deleted feedback or approving a lesson', async () => {
  const h = fixture('dsh-learning-feedback-source', 'delete');
  let reopened;
  try {
    const result = await createDshFeedbackCheckpointRecovery(h.ports).reconcile(h.request);
    assert.equal(result.ok, true, JSON.stringify(result));
    reopened = recoverReasoningStateLedger({path: h.path, ledger_id: ledgerId}).ledger;
    const runtime = createDshOwnedLearningRuntime(h.args(reopened));
    assert.equal(runtime.ingestFeedback(h.replacement).ok, true);
    const report = runtime.readFeedback({session_id: h.request.session_id, owned_binding: h.request.owned_binding});
    assert.equal(report.pending_feedback_count, 0);
    assert.equal(report.retained_lesson_count, 0);
    assert.deepEqual(readFileSync(h.path).subarray(0, h.before.length), h.before);
  } finally { reopened?.close(); h.close(); }
});

test('a source append or released lock during awaited evidence holds without another write', async () => {
  for (const fault of ['append', 'release']) {
    const h = fixture();
    try {
      const ports = {...h.ports, read_native_event: async input => {
        if (fault === 'append') appendFileSync(h.path, '{}\n');
        else h.request.writer_lock.release();
        return h.ports.read_native_event(input);
      }};
      const result = await createDshFeedbackCheckpointRecovery(ports).reconcile(h.request);
      assert.equal(result.ok, false, fault);
      assert.equal(result.checkpoint_append_status, 'not-started');
      assert.deepEqual(readFileSync(h.path), fault === 'append' ? Buffer.concat([h.before, Buffer.from('{}\n')]) : h.before);
    } finally { h.close(); }
  }
});

test('a failed flush reports uncertainty; an exact retry fsyncs without duplicating the checkpoint', async () => {
  const h = fixture();
  const flush = fs.fsyncSync;
  try {
    const recovery = createDshFeedbackCheckpointRecovery(h.ports);
    fs.fsyncSync = () => { throw new Error('NEVER-EXPOSE-flush-failure'); };
    syncBuiltinESMExports();
    const failed = await recovery.reconcile(h.request);
    assert.equal(failed.ok, false);
    assert.equal(failed.disposition, 'outcome-unknown');
    assert.equal(failed.checkpoint_append_status, 'outcome-unknown');
    assert.equal(failed.checkpoint_digest, null);
    assert.doesNotMatch(JSON.stringify(failed), /NEVER-EXPOSE/u);
    const appended = readFileSync(h.path);
    assert.ok(appended.length > h.before.length);
    fs.fsyncSync = flush; syncBuiltinESMExports();
    const retry = await recovery.reconcile(h.request);
    assert.equal(retry.ok, true);
    assert.equal(retry.disposition, 'already-retained');
    assert.deepEqual(readFileSync(h.path), appended);
  } finally { fs.fsyncSync = flush; syncBuiltinESMExports(); h.close(); }
});

test('a partial append is uncertain and remains refused, never truncated or adopted on retry', async () => {
  const h = fixture();
  const write = fs.writeSync;
  try {
    let writes = 0;
    const recovery = createDshFeedbackCheckpointRecovery(h.ports);
    fs.writeSync = (fd, buffer, offset) => {
      if (writes++ === 0) return write(fd, buffer, offset, 10, null);
      throw new Error('NEVER-EXPOSE-partial-write');
    };
    syncBuiltinESMExports();
    const failed = await recovery.reconcile(h.request);
    assert.equal(failed.ok, false);
    assert.equal(failed.disposition, 'outcome-unknown');
    const partial = readFileSync(h.path);
    assert.deepEqual(partial.subarray(0, h.before.length), h.before);
    assert.equal(partial.length, h.before.length + 10);
    fs.writeSync = write; syncBuiltinESMExports();
    const retry = await recovery.reconcile(h.request);
    assert.equal(retry.ok, false);
    assert.equal(retry.checkpoint_append_status, 'not-started');
    assert.deepEqual(readFileSync(h.path), partial);
    assert.equal(recoverReasoningStateLedger({path: h.path, ledger_id: ledgerId}).ok, false);
  } finally { fs.writeSync = write; syncBuiltinESMExports(); h.close(); }
});
