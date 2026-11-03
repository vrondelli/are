// Test-only owner journey contracts. No GUI/browser/compiler/process work or
// operational authority; the explicitly selected probes reuse these exact guards.
import assert from 'node:assert/strict';
import {validLearningFeedbackObservation} from '../src/thread-observation.mjs';

export const OBSERVE_OWNER_STAGES = Object.freeze({
  codex: ['completed', 'feedback-pending', 'restart-pending', 'dismissed', 'continued'],
  dsh: ['first-host:active', 'first-host:verified', 'first-host:drift', 'first-host:restored',
    'first-host:feedback', 'fresh-resumed-host:verified', 'fresh-resumed-host:drift',
    'fresh-resumed-host:restored', 'fresh-resumed-host:retracted'],
});
// One independent supplied-evidence construction, shared by headless and native
// read probes. This mapping grants neither effects nor worker liveness.
export const COMPOSED_SUPPLIED_EVIDENCE_STAGES = Object.freeze([
  {owner_stage: 'completed', status: 'prepared', completed: 0, cycles: 0, revision: 0, label: 'Prepared · not admitted'},
  {owner_stage: 'feedback-pending', status: 'admitted', completed: 0, cycles: 1, revision: 1, label: 'Admitted · no lease recorded'},
  {owner_stage: 'restart-pending', status: 'partially-settled', completed: 1, cycles: 1, revision: 3, label: 'Partially settled · history'},
  {owner_stage: 'dismissed', status: 'partially-settled', completed: 2, cycles: 1, revision: 5, label: 'Partially settled · history'},
  {owner_stage: 'continued', status: 'settled', completed: 3, cycles: 1, revision: 7, label: 'Settled · verified history'},
].map(row => Object.freeze(row)));
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export function validSuppliedEvidenceReadEpoch(value, stage) {
  const expected = COMPOSED_SUPPLIED_EVIDENCE_STAGES.find(row => row.owner_stage === stage);
  return Boolean(expected && exact(value, ['owner_stage', 'status', 'completed', 'cycle_count', 'commit_count',
    'profile_ref', 'profile_digest', 'binding_ref', 'cycle_ref', 'ledger_digest', 'worker_liveness', 'authority_effect'])
    && value.owner_stage === stage && value.status === expected.status && value.completed === expected.completed
    && value.cycle_count === expected.cycles && value.commit_count === expected.revision
    && value.profile_ref === 'are.evolution.supplied-evidence-v1' && hash(value.profile_digest)
    && typeof value.binding_ref === 'string' && /^sha256:[a-f0-9]{64}$/u.test(value.binding_ref)
    && typeof value.cycle_ref === 'string' && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/u.test(value.cycle_ref)
    && hash(value.ledger_digest) && value.worker_liveness === 'not-observed' && value.authority_effect === 'none');
}

// Test assertion over the actual Rust projection. It is not a replacement
// observer/parser or evidence of native IPC when used in a headless unit.
export function matchesSuppliedEvidenceReadEpoch(snapshot, epoch) {
  if (!validSuppliedEvidenceReadEpoch(epoch,epoch?.owner_stage) || !snapshot
    || Buffer.byteLength(JSON.stringify(snapshot))>64*1024) return false;
  const supplied=snapshot.suppliedEvidence, binding=supplied?.bindings?.[0], counts=binding?.workStateCounts;
  return Boolean(snapshot.evidenceStatus==='verified' && snapshot.authorityEffect==='none'
    && snapshot.cycleCount===epoch.cycle_count && snapshot.commitCount===epoch.commit_count
    && Array.isArray(snapshot.definitions) && snapshot.definitions.length===5
    && snapshot.definitions.every(row=>row && row.enabled===false && row.admitted===false)
    && supplied?.status==='verified' && supplied.bindingCount===1 && supplied.bindingsTruncated===false
    && Array.isArray(supplied.bindings) && supplied.bindings.length===1
    && supplied.workerLiveness==='not-observed' && supplied.authorityEffect==='none'
    && binding?.bindingRef===epoch.binding_ref && binding.cycleRef===epoch.cycle_ref
    && binding.status===epoch.status && binding.workerLiveness==='not-observed' && binding.authorityEffect==='none'
    && binding.executionProfile?.profileRef===epoch.profile_ref && binding.executionProfile.profileDigest===epoch.profile_digest
    && (epoch.cycle_count===0 ? counts===null : exact(counts,['planned','ready','leased','completed','blocked'])
      && Object.values(counts).every(n=>Number.isSafeInteger(n)&&n>=0&&n<=3)
      && Object.values(counts).reduce((a,b)=>a+b,0)===3 && counts.completed===epoch.completed
      && counts.leased===0 && counts.blocked===0));
}
const rawOwner = (snapshot, source) => source === 'codex' ? snapshot?.threads?.[0]
  : snapshot?.dsh_web_activity?.agents?.[0];

export function validObserveOwnerRead(snapshot, source, pending) {
  if (!['codex', 'dsh'].includes(source) || !snapshot || !Number.isSafeInteger(pending) || pending < 0
    || snapshot.authority_effect !== 'none' || typeof snapshot.runtime_epoch_id !== 'string'
    || !snapshot.runtime_epoch_id || !Number.isSafeInteger(snapshot.observed_at_unix_ms)
    || Buffer.byteLength(JSON.stringify(snapshot)) > (source === 'codex' ? 128 : 16) * 1024) return false;
  const row = rawOwner(snapshot, source), value = row?.learning_feedback;
  if (!/^backend-thread:[a-f0-9]{64}$/.test(row?.thread_ref ?? '') || !value
    || !validLearningFeedbackObservation(value) || value.status !== 'observed' || value.mode !== 'observe'
    || value.durability !== 'append-only-file-fsync' || value.pending_feedback_count !== pending
    || ['retained_lesson_count', 'disabled_lesson_count', 'dispatched_application_count',
      'evaluated_application_count'].some(key => value[key] !== 0)) return false;
  if (source === 'codex') return snapshot.schema_version === 'are.gateway-thread-observation/v1'
    && snapshot.source === 'gateway-in-process' && snapshot.scope === 'gateway-backend-threads-not-host-activation'
    && snapshot.thread_count === 1 && snapshot.threads.length === 1 && snapshot.page_offset === 0
    && snapshot.next_offset === null && hash(snapshot.snapshot_digest)
    && row.plan_obligation_count === 35 && row.plan_completed_count === 0
    && row.plan_open_decision_count === 11 && row.plan_sources?.source_count === 12;
  return snapshot.schema_version === 'are.adapter-observation/v1' && snapshot.source === 'dsh-web-host-process'
    && snapshot.selected_backend_adapter_id === 'deepseek-harness-web/are-v1'
    && snapshot.dsh_web_activity.status === 'observed' && snapshot.dsh_web_activity.active_agent_count === 1
    && snapshot.dsh_web_activity.omitted_agent_count === 0 && snapshot.dsh_web_activity.agents.length === 1
    && row.are_plan_head?.plan_progress?.obligation_count === 35
    && row.are_plan_head.plan_progress.completed_count === 0
    && row.are_plan_head.plan_progress.open_decision_count === 11;
}

// Journey guard, not a substitute parser or authentication authority. The
// native production projection still validates the entire decision payload.
export function validObserveDecisionJoin(threadSnapshot, snapshot) {
  const thread = threadSnapshot?.threads?.[0];
  return threadSnapshot?.source === 'gateway-in-process'
    && /^backend-thread:[a-f0-9]{64}$/.test(thread?.thread_ref ?? '')
    && /^gateway-consumer:[a-f0-9]{64}$/.test(thread?.consumer_ref ?? '')
    && snapshot?.schema_version === 'are.gateway-decision-observation/v1'
    && snapshot.source === 'gateway-in-process'
    && snapshot.scope === 'gateway-backend-decisions-not-durable-host-history'
    && snapshot.authority_effect === 'none'
    && snapshot.runtime_epoch_id === threadSnapshot.runtime_epoch_id
    && Number.isSafeInteger(snapshot.observed_at_unix_ms)
    && Number.isSafeInteger(snapshot.session_count) && snapshot.session_count >= 0
    && Number.isSafeInteger(snapshot.decision_count) && snapshot.decision_count >= 0
    && Array.isArray(snapshot.decisions) && snapshot.decisions.length === Math.min(32, snapshot.decision_count)
    && snapshot.truncated === (snapshot.decision_count > 32)
    && Buffer.byteLength(JSON.stringify(snapshot)) <= 64 * 1024
    && snapshot.decisions.every(row => row.thread_ref === thread?.thread_ref
      && row.consumer_ref === thread?.consumer_ref && hash(row.decision_digest)
      && hash(row.evidence_event_digest));
}

export function validObserveAdapterJoin(threadSnapshot, snapshot, endpoint) {
  const match = typeof endpoint === 'string' ? /^tcp:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(endpoint) : null;
  return Boolean(match && Number(match[1]) <= 65535
    && threadSnapshot?.source === 'gateway-in-process'
    && snapshot?.schema_version === 'are.adapter-observation/v1'
    && snapshot.source === 'gateway-in-process' && snapshot.authority_effect === 'none'
    && snapshot.selected_backend_adapter_id === 'codex-app-server/v1'
    && snapshot.runtime_epoch_id === threadSnapshot.runtime_epoch_id
    && Buffer.byteLength(JSON.stringify(snapshot)) <= 16 * 1024);
}

export function validNativeOwnerExpectation(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || !['decisions,pending,stage,thread_ref', 'decisions,pending,stage,supplied_evidence,thread_ref']
      .includes(Object.keys(value).sort().join(','))
    || Object.hasOwn(value, 'supplied_evidence') && !validSuppliedEvidenceReadEpoch(value.supplied_evidence, value.stage)
    || !OBSERVE_OWNER_STAGES.codex.includes(value.stage)
    || ![0, 1].includes(value.pending)
    || value.pending !== (['feedback-pending', 'restart-pending'].includes(value.stage) ? 1 : 0)
    || typeof value.thread_ref !== 'string' || !/^backend-thread:[a-f0-9]{64}$/u.test(value.thread_ref)
    || !Array.isArray(value.decisions) || value.decisions.length === 0 || value.decisions.length > 32) return false;
  return value.decisions.every(row => row && Object.keys(row).sort().join(',')
    === 'decision_digest,event_sequence,evidence_event_digest,reason_codes'
    && [row.decision_digest, row.evidence_event_digest].every(item => typeof item === 'string' && /^[a-f0-9]{64}$/u.test(item))
    && Number.isSafeInteger(row.event_sequence) && row.event_sequence > 0
    && Array.isArray(row.reason_codes) && row.reason_codes.length <= 32
    && row.reason_codes.every(code => typeof code === 'string' && /^[a-zA-Z0-9._:-]{1,256}$/u.test(code)));
}

export function validNativeSuppliedOwnerExpectation(value) {
  return validNativeOwnerExpectation(value) && Object.hasOwn(value, 'supplied_evidence');
}

export function bindNativeOwnerExpectation(threadSnapshot,stage,pending,decisions,adapterBundle,suppliedEvidence) {
  assert.equal(validObserveOwnerRead(threadSnapshot,'codex',pending),true);
  assert.equal(validObserveDecisionJoin(threadSnapshot,decisions),true);
  assert.equal(validObserveAdapterJoin(threadSnapshot,adapterBundle.snapshot,adapterBundle.endpoint),true);
  const expected={stage,pending,thread_ref:threadSnapshot.threads[0].thread_ref,decisions:decisions.decisions.map(row=>({
    decision_digest:row.decision_digest,evidence_event_digest:row.evidence_event_digest,event_sequence:row.event_sequence,reason_codes:row.reason_codes})),
    ...(suppliedEvidence === undefined ? {} : {supplied_evidence:suppliedEvidence})};
  assert.equal(validNativeOwnerExpectation(expected),true,'native-owner-expectation-invalid');
  return expected;
}
