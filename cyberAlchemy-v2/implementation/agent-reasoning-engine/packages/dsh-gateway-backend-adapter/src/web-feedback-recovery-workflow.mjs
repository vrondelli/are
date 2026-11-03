import {createHash} from 'node:crypto';
import {canonicalJson, digestValue, freezeResult, isRecord} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {validInteractionLearningConfiguration} from '../../codex-app-server-wrapper/src/interaction-learning-lifecycle.mjs';
import {REASONING_STATE_LOG_VERIFICATION_SCHEMA, rebuildReasoningStateIndexes,
  recoverReasoningStateLedger} from '../../reasoning-state-runtime/index.mjs';
import {createDshFeedbackRecoveryProofReaders} from './web-feedback-recovery-owner.mjs';
import {assertDshFeedbackRecoveryRequest, assertDshFeedbackRecoveryWriterLock, createDshFeedbackCheckpointRecovery,
  selectDshFeedbackRecoveryTail, verifyDshFeedbackRecoveryEvidence} from './web-feedback-checkpoint-recovery.mjs';
import {DSH_RECOVERY_MAX_RECORDS, readDshObjectiveRecoverySnapshot} from './web-recovery-inspection.mjs';
import {createDshOwnedLearningRuntime} from './web-owned-learning.mjs';

const LEDGER_ID = 'dsh-objectives:are-gateway-sessions:file';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const DIGEST = /^[a-f0-9]{64}$/u;
function requireProof(condition, code) { if (!condition) throw new Error(`dsh-learning-recovery.${code}`); }

function readSource(home) {
  const snapshot = readDshObjectiveRecoverySnapshot(home);
  requireProof(!snapshot.missing, 'source-missing');
  const text = new TextDecoder('utf-8', {fatal: true}).decode(snapshot.bytes);
  requireProof(text.endsWith('\n'), 'source-invalid');
  const lines = text.slice(0, -1).split('\n');
  requireProof(lines.length <= DSH_RECOVERY_MAX_RECORDS, 'record-limit');
  const records = lines.map(line => {
    const value = JSON.parse(line);
    requireProof(canonicalJson(value) === line, 'source-invalid');
    return value;
  });
  requireProof(rebuildReasoningStateIndexes({schema_version: REASONING_STATE_LOG_VERIFICATION_SCHEMA, records},
    {expected_ledger_id: LEDGER_ID}).ok, 'source-invalid');
  return {snapshot, records};
}

function selectedSource(source, input) {
  const matches = source.records.map((record, index) => ({record, index})).filter(({record}) =>
    record.record_kind === 'reasoning-state-event' && record.value.event_kind === 'dsh-learning-feedback-source'
    && record.value.content.native_event_seq === input.native_event_seq
    && record.value.content.native_event_digest === input.expected_native_event_digest);
  requireProof(matches.length === 1, 'selected-source-unverified');
  const {record, index} = matches[0];
  const {event, epoch} = selectDshFeedbackRecoveryTail(source.records.slice(0, index + 2));
  requireProof(event.event_digest === record.value.event_digest, 'selected-source-unverified');
  // The original failed prefix is unchanged even after projection has added
  // later retained records. A retry cannot substitute a newer source or scope.
  const prefixLength = source.records.slice(0, index + 2).reduce((count, row) =>
    count + Buffer.byteLength(`${canonicalJson(row)}\n`), 0);
  requireProof(hash(source.snapshot.bytes.subarray(0, prefixLength)) === input.expected_source_digest, 'source-changed');
  const checkpoint = source.records[index + 2];
  const retained = checkpoint?.record_kind === 'reasoning-state-checkpoint';
  requireProof(retained || source.records.length === index + 2, 'tail-unsupported');
  if (retained) requireProof(checkpoint.value.checkpoint_kind === 'manual'
    && checkpoint.value.epoch_digest === epoch.epoch_digest
    && checkpoint.value.subject_digest === digestValue(event.content)
    && checkpoint.value.head_event_digest === event.event_digest, 'checkpoint-conflict');
  return {event, retained};
}

function retainedProjection(ledger, event, nativeDigest, participant) {
  const markers = ledger.snapshot().filter(row => row.event_kind === 'dsh-learning-feedback-projected'
    && row.content.source_event_digest === event.event_digest);
  requireProof(markers.length <= 1, 'projection-retention-unverified');
  if (!markers.length) return null;
  const marker = markers[0];
  const key = `dsh-feedback-projected:${nativeDigest}`;
  requireProof(marker.idempotency_key === key && canonicalJson(marker.provenance_refs) === canonicalJson([key])
    && canonicalJson(marker.content) === canonicalJson({source_event_digest: event.event_digest,
      native_event_digest: nativeDigest, authority_effect: 'none'}), 'projection-retention-unverified');
  const checkpoint = ledger.checkpoints().find(cp => {
    const epoch = ledger.getEpoch(cp.epoch_digest);
    return cp.checkpoint_kind === 'manual' && cp.subject_digest === digestValue(marker.content)
      && cp.head_event_digest === marker.event_digest && epoch?.consumer_ref === participant
      && epoch.request_ref === key && canonicalJson(epoch.event_digests) === canonicalJson([marker.event_digest])
      && canonicalJson(epoch.selected_dependencies) === '[]' && epoch.context_envelope_digest === null
      && canonicalJson(epoch.frontier) === '{}';
  });
  requireProof(checkpoint, 'projection-retention-unverified');
  return checkpoint;
}

/** Explicit trusted-owner source workflow; never Host activation or dispatch.
 * Services and the core writer lock are already held by the selecting owner.
 * Reuses normal source repair, ledger reopen and normal learning projection.
 */
export function createDshFeedbackRecoveryWorkflow({learning_configuration, ...services} = {}) {
  if (!validInteractionLearningConfiguration(learning_configuration) || learning_configuration.enabled !== true
    || learning_configuration.product_ref !== 'ARE'
    || !['off', 'observe', 'apply-scoped'].includes(learning_configuration.policy?.mode ?? 'observe')) {
    throw new TypeError('dsh-learning-recovery.selected-learning-configuration-required');
  }
  const configuration = freezeResult(learning_configuration);
  const ports = createDshFeedbackRecoveryProofReaders(services);
  const repair = createDshFeedbackCheckpointRecovery(ports);
  return Object.freeze({async reconcileAndProject(input) {
    let ledger;
    let outcomeUncertain = false;
    let sourceCheckpointRetained = false;
    const finish = fields => freezeResult({schema_version: 'are.dsh-feedback-recovery-workflow/v1',
      ok: false, disposition: outcomeUncertain ? 'outcome-unknown' : 'held', reason_codes: [],
      source_checkpoint_retained: sourceCheckpointRetained, projection_checkpoint_digest: null,
      thread_feedback_status: 'not-assessed', pending_feedback_count: null, retained_lesson_count: null,
      native_resume_admitted: false, model_requests_dispatched: 0, authority_effect: 'none', ...fields});
    try {
      requireProof(isRecord(input) && Object.keys(input).sort().join(',') ===
        'expected_native_event_digest,expected_source_digest,home,native_event_seq,owned_binding,session_id,writer_lock'
        && DIGEST.test(input.expected_source_digest) && DIGEST.test(input.expected_native_event_digest)
        && Number.isSafeInteger(input.native_event_seq) && input.native_event_seq >= 0, 'arguments-invalid');
      const {native_event_seq, expected_native_event_digest, ...base} = input;
      assertDshFeedbackRecoveryRequest(base);
      const bindingInput = {session_id: input.session_id, owned_binding: input.owned_binding};
      const before = readSource(input.home);
      assertDshFeedbackRecoveryWriterLock(before.snapshot.path, input.writer_lock);
      const selected = selectedSource(before, input);
      const {joined, native} = await verifyDshFeedbackRecoveryEvidence(ports, base, selected.event);
      requireProof(joined.identity.consumer_ref === configuration.participant_ref
        && selected.event.content.participant_ref === joined.identity.consumer_ref
        && selected.event.content.thread_ref === joined.identity.thread_ref, 'configuration-source-mismatch');
      requireProof(digestValue(native) === expected_native_event_digest, 'selected-native-mismatch');
      assertDshFeedbackRecoveryWriterLock(before.snapshot.path, input.writer_lock);
      const checked = readSource(input.home);
      requireProof(checked.snapshot.fingerprint === before.snapshot.fingerprint
        && checked.snapshot.bytes.equals(before.snapshot.bytes), 'source-changed');
      // Missing source checkpoint is the sole adopted gap. An existing source
      // checkpoint followed by another unfinished tail still cannot reopen.
      if (!selected.retained || checked.records.length === before.records.findIndex(row =>
        row.value?.event_digest === selected.event.event_digest) + 3) {
        const completed = await repair.reconcile(base);
        if (!completed.ok) return finish({disposition: completed.disposition,
          reason_codes: completed.reason_codes});
        sourceCheckpointRetained = true;
        outcomeUncertain = completed.disposition === 'checkpoint-retained';
      }
      const checkpointed = readSource(input.home);
      selectedSource(checkpointed, input);
      assertDshFeedbackRecoveryWriterLock(checkpointed.snapshot.path, input.writer_lock);
      const recovered = recoverReasoningStateLedger({path: checkpointed.snapshot.path,
        ledger_id: LEDGER_ID, create_if_missing: false});
      requireProof(recovered.ok, 'ordinary-reopen-refused');
      ledger = recovered.ledger;
      sourceCheckpointRetained = true;
      const rechecked = readSource(input.home);
      requireProof(rechecked.snapshot.fingerprint === checkpointed.snapshot.fingerprint
        && rechecked.snapshot.bytes.equals(checkpointed.snapshot.bytes), 'source-changed');
      assertDshFeedbackRecoveryWriterLock(checkpointed.snapshot.path, input.writer_lock);
      // Re-fsync the identical last checkpoint on a full-projection retry.
      // No new checkpoint, unknown-tail adoption or permission is synthesized.
      const last = rechecked.records.at(-1)?.value;
      requireProof(rechecked.records.at(-1)?.record_kind === 'reasoning-state-checkpoint'
        && last.head_event_digest === ledger.snapshot().at(-1)?.event_digest, 'ordinary-reopen-refused');
      const learning = createDshOwnedLearningRuntime({ledger, configuration, session_store: ports.session_store,
        read_binding: ports.read_historical_binding});
      const alreadyProjected = retainedProjection(ledger, selected.event, expected_native_event_digest,
        configuration.participant_ref) !== null;
      outcomeUncertain = true;
      const flushed = ledger.checkpoint({checkpoint_kind: last.checkpoint_kind,
        epoch: ledger.getEpoch(last.epoch_digest), subject_digest: last.subject_digest});
      requireProof(flushed.ok && flushed.value.checkpoint_digest === last.checkpoint_digest, 'reopened-checkpoint-flush-unverified');
      // The full native source/admission/commit proof was checked above on
      // every retry. Never repeat a completed projection: subsequent review,
      // retirement and retraction remain the owning lifecycle's decisions.
      if (!alreadyProjected) {
        const projected = learning.ingestFeedback({...bindingInput, event: native});
        requireProof(projected.ok, 'projection-refused');
      }
      const checkpoint = retainedProjection(ledger, selected.event, expected_native_event_digest,
        configuration.participant_ref);
      requireProof(checkpoint, 'projection-retention-unverified');
      const after = readSource(input.home);
      requireProof(after.records.at(-1)?.record_kind === 'reasoning-state-checkpoint', 'projection-retention-unverified');
      selectedSource(after, input);
      assertDshFeedbackRecoveryWriterLock(after.snapshot.path, input.writer_lock);
      const summary = learning.readFeedback(bindingInput);
      outcomeUncertain = false;
      return finish({ok: true, disposition: alreadyProjected ? 'already-projected' : 'source-and-projection-retained',
        projection_checkpoint_digest: checkpoint.checkpoint_digest, thread_feedback_status: summary.status,
        pending_feedback_count: summary.pending_feedback_count, retained_lesson_count: summary.retained_lesson_count});
    } catch (error) {
      const code = /^dsh-learning-recovery\.[a-z0-9-]+$/u.test(error.message)
        ? error.message : 'dsh-learning-recovery.workflow-unavailable';
      return finish({reason_codes: [code]});
    } finally { ledger?.close(); }
  }});
}
