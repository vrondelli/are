import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import fs, {readFileSync, rmSync} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {nativeTest as test, deferNativeDshModule} from './fixtures/native-test-policy.mjs';
import {digestValue} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {createInteractionLearningLifecycle} from '../../codex-app-server-wrapper/src/interaction-learning-lifecycle.mjs';
import {recoverReasoningStateLedger} from '../../reasoning-state-runtime/index.mjs';
import {createDshOwnedBindingReader} from '../src/web-objective-binding.mjs';
import {createDshFeedbackRecoveryOwner} from '../src/web-feedback-recovery-owner.mjs';
import {createDshFeedbackRecoveryWorkflow} from '../src/web-feedback-recovery-workflow.mjs';
import {createDurableFeedbackRecoveryFixture as fixture} from './fixtures/durable-feedback-recovery.mjs';
import {partialProjectionWriteFault} from './fixtures/partial-projection-write.mjs';

const helper = fileURLToPath(new URL('./fixtures/feedback-recovery-process.mjs', import.meta.url));
const configure = h => ({session_store: h.gateway, native_persistence: h.native,
  workspace: h.workspace, preset_id: h.preset_id, learning_configuration: h.configuration});
const requestFor = h => ({...h.request, native_event_seq: h.event.seq, expected_native_event_digest: digestValue(h.event)});
function child(mode, config) {
  const result = spawnSync(process.execPath, [helper, mode], {input: JSON.stringify(config),
    encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024});
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('one owner workflow retains source plus projection, closes its ledger, and retries without duplicate notes', async () => {
  const h = await fixture();
  try {
    const workflow = createDshFeedbackRecoveryWorkflow(configure(h));
    const result = await workflow.reconcileAndProject(requestFor(h));
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.disposition, 'source-and-projection-retained');
    assert.equal(result.native_resume_admitted, false);
    assert.equal(result.model_requests_dispatched, 0);
    assert.equal(result.pending_feedback_count, 1);
    assert.equal(result.retained_lesson_count, 0);
    const after = readFileSync(h.path);
    assert.deepEqual(after.subarray(0, h.before.length), h.before);
    const retry = await workflow.reconcileAndProject(requestFor(h));
    assert.equal(retry.ok, true, JSON.stringify(retry));
    assert.equal(retry.disposition, 'already-projected');
    assert.deepEqual(readFileSync(h.path), after);
    assert.equal(retry.pending_feedback_count, 1);
    assert.doesNotMatch(JSON.stringify(result), /NEVER-EXPOSE|native-recovery-session|native-message|retain-full-obligation/u);
  } finally { await h.close(); }
});

test('wrong selectors, participant, binding shape and extra authority flags refuse before writing', async () => {
  for (const fault of ['digest', 'sequence', 'participant', 'extra', 'binding-extra', 'binding-generation', 'session']) {
    const h = await fixture();
    try {
      const configuration = configure(h);
      const request = requestFor(h);
      if (fault === 'digest') request.expected_native_event_digest = 'a'.repeat(64);
      if (fault === 'sequence') request.native_event_seq += 1;
      if (fault === 'participant') configuration.learning_configuration = {...h.configuration, participant_ref: 'foreign-participant'};
      if (fault === 'extra') request.allow_uncheckpointed = true;
      if (fault === 'binding-extra') request.owned_binding = {...request.owned_binding, allow_historical_resume: true};
      if (fault === 'binding-generation') request.owned_binding = {...request.owned_binding, generation: 0};
      if (fault === 'session') request.session_id = '';
      const result = await createDshFeedbackRecoveryWorkflow(configuration).reconcileAndProject(request);
      assert.equal(result.ok, false, fault);
      assert.equal(result.disposition, 'held', fault);
      assert.deepEqual(readFileSync(h.path), h.before);
    } finally { await h.close(); }
  }
});

for (const disposition of ['dismissed', 'retracted', 'superseded']) test(`completed-projection retry preserves later ${disposition} feedback without re-ingestion`, async () => {
  const h = await fixture();
  try {
    const workflow = createDshFeedbackRecoveryWorkflow(configure(h));
    assert.equal((await workflow.reconcileAndProject(requestFor(h))).ok, true);
    const thread = createDshOwnedBindingReader({session_store: h.gateway, backend_adapter_id: 'deepseek-harness-web/are-v1'})
      ({...h.input.owned_binding, session_id: h.input.session_id}).identity.thread_ref;
    const ledger = h.reopen();
    const life = createInteractionLearningLifecycle({ledger, configuration: h.configuration, input_provider: () => ({})});
    const note = {thread_id: thread, feedback_id: `dsh-native:${digestValue(h.event)}`};
    const retired = disposition === 'dismissed'
      ? life.dismissPendingFeedback({...note, text: h.event.data.item.note})
      : life.retirePendingFeedback({...note, text_digest: digestValue(h.event.data.item.note),
        source_digest: digestValue(`explicit-${disposition}`), disposition});
    assert.equal(retired.ok, true, JSON.stringify(retired));
    assert.equal(life.listPendingFeedback({thread_id: thread}).count, 0);
    ledger.close();
    const before = readFileSync(h.path);
    const retried = await workflow.reconcileAndProject(requestFor(h));
    assert.equal(retried.ok, true, JSON.stringify(retried));
    assert.equal(retried.disposition, 'already-projected');
    assert.equal(retried.pending_feedback_count, 0);
    assert.equal(retried.retained_lesson_count, 0);
    assert.equal(retried.native_resume_admitted, false);
    assert.deepEqual(readFileSync(h.path), before, 'A completed projection cannot repeat or undo a later source/review decision.');
  } finally { await h.close(); }
});

test('completed-projection retry still requires the exact admitted and committed gateway source', async () => {
  const h = await fixture();
  try {
    assert.equal((await createDshFeedbackRecoveryWorkflow(configure(h)).reconcileAndProject(requestFor(h))).ok, true);
    const before = readFileSync(h.path);
    const gateway = {...h.gateway, getSession(id) {
      const session = h.gateway.getSession(id);
      return {...session, host_observations: session.host_observations.filter(row => row.kind !== 'dsh-message-feedback-committed')};
    }};
    const retried = await createDshFeedbackRecoveryWorkflow({...configure(h), session_store: gateway}).reconcileAndProject(requestFor(h));
    assert.equal(retried.ok, false);
    assert.equal(retried.disposition, 'held');
    assert.deepEqual(retried.reason_codes, ['dsh-learning-recovery.commit-unverified']);
    assert.deepEqual(readFileSync(h.path), before);
  } finally { await h.close(); }
});

test('a binding quarantined during an awaited native read refuses a completed-projection retry before flushing', async () => {
  const h = await fixture();
  try {
    assert.equal((await createDshFeedbackRecoveryWorkflow(configure(h)).reconcileAndProject(requestFor(h))).ok, true);
    const before = readFileSync(h.path);
    const nativeBefore = readFileSync(h.nativePath);
    const selected = {name: h.native.name, compression: h.native.compression,
      requireStoredLog: (...args) => h.native.requireStoredLog(...args), stat: (...args) => h.native.stat(...args),
      open: async (...args) => {
        const handle = await h.native.open(...args);
        await h.bindings().quarantine({binding_id: h.input.owned_binding.binding_id,
          host_context: h.owner, reason_code: 'test-await-quarantine'});
        return handle;
      }};
    const result = await createDshFeedbackRecoveryWorkflow({...configure(h), native_persistence: selected})
      .reconcileAndProject(requestFor(h));
    assert.equal(result.ok, false);
    assert.equal(result.disposition, 'held');
    assert.deepEqual(result.reason_codes, ['dsh-learning-recovery.historical-binding-unverified']);
    assert.deepEqual(readFileSync(h.path), before);
    assert.deepEqual(readFileSync(h.nativePath), nativeBefore);
  } finally { await h.close(); }
});

test('a checkpointed projection label cannot substitute wrong source metadata or projection epoch evidence', async () => {
  for (const fault of ['key', 'provenance', 'native-digest', 'epoch-consumer']) {
    const h = await fixture();
    try {
      const configuration = configure(h);
      const sourceResult = await createDshFeedbackRecoveryOwner(configuration).reconcile(h.request);
      assert.equal(sourceResult.ok, true);
      const ledger = h.reopen();
      const source = ledger.snapshot().find(row => row.event_kind === 'dsh-learning-feedback-source');
      const key = `dsh-feedback-projected:${digestValue(h.event)}`;
      const content = {source_event_digest: source.event_digest,
        native_event_digest: fault === 'native-digest' ? 'a'.repeat(64) : digestValue(h.event), authority_effect: 'none'};
      const appended = ledger.append({event_kind: 'dsh-learning-feedback-projected',
        idempotency_key: fault === 'key' ? 'unverified-projection' : key,
        provenance_refs: [fault === 'provenance' ? 'unverified-projection' : key], content});
      assert.equal(appended.ok, true);
      const epoch = ledger.seal({event_digests: [appended.event.event_digest], request_ref: key,
        consumer_ref: fault === 'epoch-consumer' ? 'foreign-participant' : h.configuration.participant_ref});
      assert.equal(epoch.ok, true);
      assert.equal(ledger.checkpoint({checkpoint_kind: 'manual', epoch: epoch.value, subject_digest: digestValue(content)}).ok, true);
      ledger.close();
      const before = readFileSync(h.path);
      const result = await createDshFeedbackRecoveryWorkflow(configuration).reconcileAndProject(requestFor(h));
      assert.equal(result.ok, false, fault);
      assert.equal(result.disposition, 'held', fault);
      assert.deepEqual(result.reason_codes, ['dsh-learning-recovery.projection-retention-unverified'], fault);
      assert.deepEqual(readFileSync(h.path), before);
    } finally { await h.close(); }
  }
});

test('historical projection after draining does not restore current binding authority', async () => {
  const h = await fixture();
  try {
    await h.bindings().drain({binding_id: h.input.owned_binding.binding_id, host_context: h.owner});
    const result = await createDshFeedbackRecoveryWorkflow(configure(h)).reconcileAndProject(requestFor(h));
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.pending_feedback_count, 1);
    assert.equal(result.native_resume_admitted, false);
    assert.equal(h.gateway.getSession(h.input.owned_binding.consumer_id).conversation_binding_events.at(-1).kind, 'draining');
    assert.throws(() => createDshOwnedBindingReader({session_store: h.gateway, backend_adapter_id: 'deepseek-harness-web/are-v1'})
      ({...h.input.owned_binding, session_id: h.input.session_id}), /binding-not-current/u);
  } finally { await h.close(); }
});

test('an unrelated valid but uncheckpointed later tail cannot be adopted by a completed-source retry', async () => {
  const h = await fixture();
  try {
    const workflow = createDshFeedbackRecoveryWorkflow(configure(h));
    assert.equal((await workflow.reconcileAndProject(requestFor(h))).ok, true);
    const ledger = h.reopen();
    assert.equal(ledger.append({event_kind: 'request-interpreted', content: {authority_effect: 'none'}}).ok, true);
    ledger.close();
    const before = readFileSync(h.path);
    const result = await workflow.reconcileAndProject(requestFor(h));
    assert.equal(result.ok, false);
    assert.ok(result.reason_codes.includes('dsh-learning-recovery.ordinary-reopen-refused'));
    assert.deepEqual(readFileSync(h.path), before);
  } finally { await h.close(); }
});

test('a failed projection-checkpoint flush stays uncertain until an exact retry re-fsyncs the complete projection', async () => {
  const h = await fixture();
  const flush = fs.fsyncSync;
  try {
    const workflow = createDshFeedbackRecoveryWorkflow(configure(h));
    fs.fsyncSync = fd => {
      const rows = readFileSync(h.path, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
      const last = rows.at(-1);
      const head = rows.find(row => row.value?.event_digest === last.value?.head_event_digest);
      if (last.record_kind === 'reasoning-state-checkpoint' && head?.value.event_kind === 'dsh-learning-feedback-projected') {
        throw new Error('NEVER-EXPOSE-projection-flush-failure');
      }
      return flush(fd);
    };
    syncBuiltinESMExports();
    const failed = await workflow.reconcileAndProject(requestFor(h));
    assert.equal(failed.ok, false);
    assert.equal(failed.disposition, 'outcome-unknown');
    assert.equal(failed.source_checkpoint_retained, true);
    assert.equal(failed.projection_checkpoint_digest, null);
    assert.equal(failed.pending_feedback_count, null);
    assert.doesNotMatch(JSON.stringify(failed), /NEVER-EXPOSE/u);
    fs.fsyncSync = flush; syncBuiltinESMExports();
    const before = readFileSync(h.path);
    const retry = await workflow.reconcileAndProject(requestFor(h));
    assert.equal(retry.ok, true, JSON.stringify(retry));
    assert.equal(retry.disposition, 'already-projected');
    assert.equal(retry.pending_feedback_count, 1);
    assert.equal(retry.retained_lesson_count, 0);
    assert.equal(retry.model_requests_dispatched, 0);
    assert.deepEqual(readFileSync(h.path), before);
  } finally { fs.fsyncSync = flush; syncBuiltinESMExports(); await h.close(); }
});

test('a partial projection append stays uncertain and cannot be adopted or truncated on retry', async () => {
  const h = await fixture();
  const write = fs.writeSync;
  try {
    const workflow = createDshFeedbackRecoveryWorkflow(configure(h));
    const fault = partialProjectionWriteFault(write);
    fs.writeSync = fault.write;
    syncBuiltinESMExports();
    const failed = await workflow.reconcileAndProject(requestFor(h));
    assert.equal(fault.count, 1, 'the partial-write control must actually fire');
    assert.equal(failed.ok, false);
    assert.equal(failed.disposition, 'outcome-unknown');
    assert.equal(failed.projection_checkpoint_digest, null);
    assert.doesNotMatch(JSON.stringify(failed), /NEVER-EXPOSE/u);
    fs.writeSync = write; syncBuiltinESMExports();
    const before = readFileSync(h.path);
    assert.deepEqual(before.subarray(0, h.before.length), h.before);
    const retry = await workflow.reconcileAndProject(requestFor(h));
    assert.equal(retry.ok, false);
    assert.equal(retry.disposition, 'held');
    assert.deepEqual(readFileSync(h.path), before);
    assert.equal(recoverReasoningStateLedger({path: h.path,
      ledger_id: 'dsh-objectives:are-gateway-sessions:file', create_if_missing: false}).ok, false);
  } finally { fs.writeSync = write; syncBuiltinESMExports(); await h.close(); }
});

for (const compression of ['zstd', 'none']) test(`${compression}: independent repair/retry processes and a fresh gateway process retain the same projection`, () => {
  const config = child('create', {compression});
  try {
    const path = join(config.home, 'are-web-gateway.jsonl.objectives.jsonl');
    const before = readFileSync(path);
    const nativeBefore = readFileSync(config.native_path);
    const gatewayBefore = readFileSync(join(config.home, 'are-web-gateway.jsonl'));
    const repaired = child('recover', config);
    assert.equal(repaired.ok, true, JSON.stringify(repaired));
    assert.notEqual(repaired.process_id, config.process_id);
    assert.equal(repaired.pending_feedback_count, 1);
    const after = readFileSync(path);
    assert.deepEqual(after.subarray(0, before.length), before);
    const retried = child('recover', config);
    assert.equal(retried.disposition, 'already-projected');
    assert.notEqual(retried.process_id, repaired.process_id);
    assert.deepEqual(readFileSync(path), after);
    const read = child('gateway-read', config);
    assert.equal(read.ok, true);
    assert.equal(read.status, 'observed');
    assert.equal(read.pending_feedback_count, 1);
    assert.equal(read.retained_lesson_count, 0);
    assert.deepEqual(readFileSync(path), after, 'The ordinary gateway read does not mutate the repaired projection.');
    assert.deepEqual(readFileSync(config.native_path), nativeBefore);
    assert.deepEqual(readFileSync(join(config.home, 'are-web-gateway.jsonl')), gatewayBefore);
  } finally { rmSync(config.home, {recursive: true, force: true}); }
});

test('successful source/projection repair does not acquire or break a native writer held by another live process', {timeout: 40000}, async () => {
  const config = child('create', {compression: 'zstd'});
  let holder;
  try {
    holder = spawn(process.execPath, [helper, 'hold-native'], {stdio: ['pipe', 'pipe', 'pipe', 'ipc']});
    let stderr = '';
    holder.stderr.on('data', chunk => { stderr += chunk; });
    const held = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('native holder readiness timed out')), 5000);
      holder.once('message', message => { clearTimeout(timer); resolve(message); });
      holder.once('exit', code => { clearTimeout(timer); reject(new Error(`native holder exited ${code}: ${stderr}`)); });
    });
    holder.stdin.end(JSON.stringify(config));
    const witness = await held;
    assert.equal(witness.kind, 'native-writer-held');
    assert.equal(witness.process_id, holder.pid);
    assert.equal(holder.exitCode, null, 'A specific native writer process is live now.');
    const nativeBefore = readFileSync(config.native_path);
    const repaired = child('recover', config);
    assert.equal(repaired.ok, true, JSON.stringify(repaired));
    assert.equal(repaired.native_resume_admitted, false);
    assert.equal(holder.exitCode, null, 'The same holder remains live after repair.');
    const challenge = child('challenge-native', config);
    assert.equal(challenge.native_write_acquired, false);
    assert.equal(challenge.error_type, 'SessionAlreadyOwnedError');
    assert.deepEqual(readFileSync(config.native_path), nativeBefore);
    const exited = once(holder, 'exit');
    holder.send({command: 'release'}); await exited;
    holder = null;
    assert.equal(child('challenge-native', config).native_write_acquired, true,
      'The kernel lease becomes available only after its real holder releases it.');
  } finally {
    if (holder?.exitCode === null) { const exited = once(holder, 'exit'); holder.kill('SIGTERM'); await exited; }
    rmSync(config.home, {recursive: true, force: true});
  }
});
