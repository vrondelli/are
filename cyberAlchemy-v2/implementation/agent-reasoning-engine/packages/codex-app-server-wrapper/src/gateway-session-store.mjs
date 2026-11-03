import {appendFileSync, chmodSync, closeSync, constants, existsSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {hostname} from "node:os";
import {dirname, resolve} from "node:path";

import {digestValue, freezeResult, isRecord, nonEmptyString} from "./canonical.mjs";
import {createConversationBindingEventReplay} from "./conversation-binding-contract.mjs";
import {GATEWAY_SESSION_FAULT_SCHEMA, isGatewaySessionFaultReason} from "./gateway-fault-contract.mjs";
import {verifyCodexModelEntryReceipt} from "./model-entry-receipt.mjs";
import {validDshObjectiveCheckpoint, validDshInterpretationObservation} from "./dsh-objective-checkpoint-observation.mjs";
import {validRecoveryHistoryReservation} from './recovery-history-reservation.mjs';
import {recoveryHistoryConfirmationMatches} from './recovery-history-confirmation.mjs';
import {historyFinishMatches,historyFinishAckMatches} from './recovery-history-finish.mjs';
import {privateWriterSuccessMatches} from './private-history-writer-success.mjs';
import {historyReleaseRequestMatches,historyReleaseMatches,historyReleaseAckMatches} from './recovery-history-release.mjs';
import {nativeDispatchProvenanceMatches} from './native-dispatch-provenance.mjs';
import {backendProcessBirthRef} from './backend-process-birth.mjs';
import {materializeHeldRecoveryJournalEvidence} from './held-recovery-journal.mjs';
import {MAX_HELD_QUARANTINES,validHeldQuarantineIntent,validHeldQuarantineProcess,validHeldQuarantineStop,validHeldQuarantines}
  from './held-quarantine-contract.mjs';
import {performance} from 'node:perf_hooks';
import {validHeldReconnectRows, heldReconnectIntentMatchesSession, validHeldReconnectCommit,
  validHeldReconnectDelivery, validHeldReconnectAcknowledgement,
  validHeldControllerAdoptionIntent, validHeldControllerAdoptionCommit} from './held-reconnect-transaction.mjs';
import {validPrivateRootWriteHistory} from './private-root-write-history.mjs';
export {projectDshObjectiveCheckpoint} from "./dsh-objective-checkpoint-observation.mjs";

export const GATEWAY_SESSION_EVENT_SCHEMA = "are.gateway-session-event/v1";
export const GATEWAY_SESSION_INDEX_SCHEMA = "are.gateway-session-index/v1";
export {GATEWAY_SESSION_FAULT_SCHEMA};
const THREAD_REF = /^backend-thread:[0-9a-f]{64}$/;
const openFileJournalOwners=new WeakSet();
const heldJournalReaders=new WeakMap(),heldJournalCaptures=new WeakMap();
const sessionDigestReaders = new WeakMap();
const recordSerializer = JSON.stringify;
const recordArrayIterator = Array.prototype[Symbol.iterator];
export const isOwnedHeldRecoveryJournalCapture=v=>heldJournalCaptures.has(v);
export const isHeldRecoveryJournalOwnedBy=(v,owner)=>heldJournalCaptures.has(v) && heldJournalCaptures.get(v)===owner;
export function captureHeldRecoveryHistory(owner,consumerId) {
  const capture=heldJournalReaders.get(owner);
  if(!isOpenDurableHistoryJournal(owner) || typeof capture!=='function')throw Error('gateway.held-recovery-journal-owner-unverified');
  return capture(consumerId);
}
const knownNoWriteErrors=new WeakSet();
function noWriteError(reason) {
  const error=Error(reason);knownNoWriteErrors.add(error);return error;
}
// Actual in-process constructor identity, not an uploaded durability string,
// filesystem freshness, authentication or physical power-loss qualification.
export function isOpenDurableHistoryJournal(owner) {
  return process.platform!=='win32' && openFileJournalOwners.has(owner);
}
const DIGEST_REF = /^[0-9a-f]{64}$/;
const GATEWAY_CLIENT_MESSAGE_ID = /^are-gateway-client:[0-9a-f]{32}$/;
const GENERATED_REQUEST_PREFIX = "are-generated:";
const MAX_THREAD_REFS_PER_CONSUMER = 1024;
const MAX_HOST_OBSERVATIONS_PER_CONSUMER = 256;
const MAX_PENDING_HISTORY_AUDITS_PER_CONSUMER = 256;
const MAX_CONVERSATION_BINDING_EVENTS_PER_CONSUMER = 4096;
const GATEWAY_WRITER_LOCK_SCHEMA = "are.gateway-session-store-writer-lock/v1";

function readWriterLock(lockPath, storePath) {
  let record;
  try { record = JSON.parse(readFileSync(lockPath, "utf8").trim()); }
  catch { throw new Error("gateway.session-store-writer-lock-unreadable"); }
  if (!isRecord(record) || record.schema_version !== GATEWAY_WRITER_LOCK_SCHEMA
    || record.store_path !== resolve(storePath) || record.host_name !== hostname()
    || !Number.isSafeInteger(record.process_id) || record.process_id < 1
    || !nonEmptyString(record.nonce) || !DIGEST_REF.test(record.lock_digest ?? "")) {
    throw new Error("gateway.session-store-writer-lock-invalid");
  }
  const material = {...record};
  delete material.lock_digest;
  if (digestValue(material) !== record.lock_digest) throw new Error("gateway.session-store-writer-lock-invalid");
  return record;
}

function writerProcessState(processId) {
  try { process.kill(processId, 0); return "alive"; }
  catch (error) {
    if (error?.code === "ESRCH") return "missing";
    return "unknown";
  }
}

function acquireWriterLock(lockPath, storePath) {
  if (existsSync(`${lockPath}.recovery.lock`)) throw new Error("gateway.session-store-writer-lock-recovery-held");
  let descriptor;
  try { descriptor = openSync(lockPath, "wx", 0o600); }
  catch (error) {
    if (error?.code !== "EEXIST") throw new Error("gateway.session-store-writer-lock-create-failed");
    const old = readWriterLock(lockPath, storePath);
    if (writerProcessState(old.process_id) !== "missing") throw new Error("gateway.session-store-writer-lock-held");
    const recoveryPath = `${lockPath}.recovery.lock`;
    let recovery;
    try { recovery = openSync(recoveryPath, "wx", 0o600); }
    catch { throw new Error("gateway.session-store-writer-lock-recovery-held"); }
    try {
      const current = readWriterLock(lockPath, storePath);
      if (current.lock_digest !== old.lock_digest || writerProcessState(current.process_id) !== "missing") {
        throw new Error("gateway.session-store-writer-lock-held");
      }
      unlinkSync(lockPath);
      try { descriptor = openSync(lockPath, "wx", 0o600); }
      catch (reacquireError) {
        throw new Error(reacquireError?.code === "EEXIST" ? "gateway.session-store-writer-lock-held" : "gateway.session-store-writer-lock-create-failed");
      }
    } finally {
      closeSync(recovery);
      unlinkSync(recoveryPath);
    }
  }
  const material = freezeResult({schema_version: GATEWAY_WRITER_LOCK_SCHEMA, store_path: resolve(storePath), host_name: hostname(), process_id: process.pid, nonce: randomUUID(), authority_effect: "none"});
  const record = freezeResult({...material, lock_digest: digestValue(material)});
  try {
    writeSync(descriptor, `${JSON.stringify(record)}\n`, null, "utf8");
    fsyncSync(descriptor);
  } catch (error) {
    closeSync(descriptor);
    unlinkSync(lockPath);
    throw new Error("gateway.session-store-writer-lock-write-failed");
  }
  return {descriptor, record};
}

export function inspectFileGatewaySessionStoreWriterLock({path} = {}) {
  if (!nonEmptyString(path)) throw new TypeError("A gateway session-store path is required.");
  const lockPath = `${path}.writer.lock`;
  const recoveryMarkerPresent = existsSync(`${lockPath}.recovery.lock`);
  if (!existsSync(lockPath)) return freezeResult({disposition: recoveryMarkerPresent ? "recovery-interrupted" : "missing", recovery_marker_present: recoveryMarkerPresent, break_authorized: false, authority_effect: "none"});
  let record;
  try { record = readWriterLock(lockPath, path); }
  catch (error) { return freezeResult({disposition: error.message.endsWith("unreadable") ? "unreadable" : "invalid-or-foreign", recovery_marker_present: recoveryMarkerPresent, break_authorized: false, authority_effect: "none"}); }
  const processState = writerProcessState(record.process_id);
  return freezeResult({disposition: processState === "missing" ? "stale-candidate" : processState === "alive" ? "active" : "indeterminate", process_state: processState, process_id: record.process_id, lock_digest: record.lock_digest, recovery_marker_present: recoveryMarkerPresent, break_authorized: false, authority_effect: "none"});
}

function validDshAnswerEvidence(value) {
  if (!isRecord(value) || Object.keys(value).sort().join(",") !==
    "answer_event_digest,native_answer_event_seq,native_prompt_event_seq,native_terminal_event_seq,response_present,schema_version"
    || value.schema_version !== "are.dsh-native-answer-evidence/v1"
    || !Number.isSafeInteger(value.native_prompt_event_seq) || value.native_prompt_event_seq < 0
    || !Number.isSafeInteger(value.native_terminal_event_seq)
    || value.native_terminal_event_seq <= value.native_prompt_event_seq) return false;
  if (value.response_present === true) return Number.isSafeInteger(value.native_answer_event_seq)
    && value.native_answer_event_seq > value.native_prompt_event_seq
    && value.native_answer_event_seq < value.native_terminal_event_seq
    && DIGEST_REF.test(value.answer_event_digest ?? "");
  return (value.response_present === false || value.response_present === null)
    && value.native_answer_event_seq === null && value.answer_event_digest === null;
}

const DSH_FEEDBACK_OBSERVATIONS = ["dsh-message-feedback-admitted", "dsh-message-feedback-committed"];

function validHostObservation(value) {
  if (!isRecord(value) || !["turn-start-accepted", "compaction-turn-accepted", "turn-history-verified", "compaction-history-verified", "turn-marker-observed", "turn-completion-observed", "steer-accepted", "compaction-item-completed", "dsh-are-preparation-observed", "dsh-objective-interpretation-observed", "dsh-model-entry-intent", "dsh-turn-terminal-observed", "dsh-queue-remove-observed", "dsh-queue-edit-observed", "dsh-queue-steer-observed", "dsh-session-release-observed", ...DSH_FEEDBACK_OBSERVATIONS].includes(value.kind)
    || typeof value.thread_ref !== "string" || !THREAD_REF.test(value.thread_ref)
    || (value.turn_ref !== null && (typeof value.turn_ref !== "string" || !DIGEST_REF.test(value.turn_ref)))
    || typeof value.observation_digest !== "string" || !DIGEST_REF.test(value.observation_digest)) return false;
  const material = {...value};
  delete material.observation_digest;
  if (digestValue(material) !== value.observation_digest) return false;
  if (DSH_FEEDBACK_OBSERVATIONS.includes(value.kind)) return value.turn_ref === null
    && Object.keys(value).sort().join(",") === "binding_id_digest,event_digest,generation,kind,native_event_seq,observation_digest,thread_ref,turn_ref"
    && DIGEST_REF.test(value.binding_id_digest ?? "") && DIGEST_REF.test(value.event_digest ?? "")
    && Number.isSafeInteger(value.generation) && value.generation > 0
    && Number.isSafeInteger(value.native_event_seq) && value.native_event_seq >= 0;
  if (value.kind === "dsh-objective-interpretation-observed") return validDshInterpretationObservation(value);
  if (value.kind === "turn-start-accepted") return typeof value.turn_ref === "string"
    && typeof value.request_key_digest === "string" && DIGEST_REF.test(value.request_key_digest)
    && typeof value.request_digest === "string" && DIGEST_REF.test(value.request_digest)
    && typeof value.response_digest === "string" && DIGEST_REF.test(value.response_digest)
    && Object.keys(value).length === 7;
  if (value.kind === "compaction-turn-accepted") return typeof value.turn_ref === "string"
    && typeof value.request_key_digest === "string" && DIGEST_REF.test(value.request_key_digest)
    && typeof value.request_digest === "string" && DIGEST_REF.test(value.request_digest)
    && typeof value.response_digest === "string" && DIGEST_REF.test(value.response_digest)
    && typeof value.event_digest === "string" && DIGEST_REF.test(value.event_digest)
    && Object.keys(value).length === 8;
  if (value.kind === "turn-history-verified") return typeof value.turn_ref === "string"
    && typeof value.request_key_digest === "string" && DIGEST_REF.test(value.request_key_digest)
    && typeof value.request_digest === "string" && DIGEST_REF.test(value.request_digest)
    && typeof value.history_response_digest === "string" && DIGEST_REF.test(value.history_response_digest)
    && ["inProgress", "completed", "failed", "interrupted"].includes(value.turn_status)
    && Object.keys(value).length === 8;
  if (value.kind === "compaction-history-verified") return typeof value.turn_ref === "string"
    && typeof value.request_key_digest === "string" && DIGEST_REF.test(value.request_key_digest)
    && typeof value.request_digest === "string" && DIGEST_REF.test(value.request_digest)
    && typeof value.history_response_digest === "string" && DIGEST_REF.test(value.history_response_digest)
    && typeof value.item_ref === "string" && DIGEST_REF.test(value.item_ref)
    && value.turn_status === "completed" && Object.keys(value).length === 9;
  if (value.kind === "turn-completion-observed") return typeof value.turn_ref === "string"
    && typeof value.request_key_digest === "string" && DIGEST_REF.test(value.request_key_digest)
    && typeof value.request_digest === "string" && DIGEST_REF.test(value.request_digest)
    && typeof value.event_digest === "string" && DIGEST_REF.test(value.event_digest)
    && ["completed", "failed", "interrupted"].includes(value.turn_status)
    && Object.keys(value).length === 8;
  if (value.kind === "dsh-are-preparation-observed") return value.turn_ref === null
    && DIGEST_REF.test(value.request_key_digest ?? "")
    && DIGEST_REF.test(value.request_digest ?? "")
    && typeof value.route_id === "string" && /^CA2-ROUTE-[A-Z0-9-]{1,80}$/u.test(value.route_id)
    && DIGEST_REF.test(value.route_receipt_digest ?? "")
    && DIGEST_REF.test(value.context_result_digest ?? "")
    && DIGEST_REF.test(value.context_envelope_digest ?? "")
    && DIGEST_REF.test(value.model_context_digest ?? "")
    && value.authority_effect === "none"
    && (value.objective_checkpoint === undefined
      ? Object.keys(value).length === 12
      : Object.keys(value).length === 13 && validDshObjectiveCheckpoint(value.objective_checkpoint));
  if (value.kind === "dsh-model-entry-intent") return typeof value.turn_ref === "string"
    && DIGEST_REF.test(value.binding_id_digest ?? "")
    && DIGEST_REF.test(value.context_digest ?? "")
    && DIGEST_REF.test(value.model_messages_digest ?? "")
    && Number.isSafeInteger(value.native_event_seq) && value.native_event_seq >= 0
    && Array.isArray(value.request_key_digests)
    && Array.isArray(value.request_digests)
    && value.request_key_digests.length > 0 && value.request_key_digests.length <= 16
    && value.request_key_digests.length === value.request_digests.length
    && new Set(value.request_key_digests).size === value.request_key_digests.length
    && value.request_key_digests.every((item) => DIGEST_REF.test(item))
    && value.request_digests.every((item) => DIGEST_REF.test(item))
    && (value.preparation_bindings === undefined
      ? Object.keys(value).length === 10
      : Object.keys(value).length === 11
        && Array.isArray(value.preparation_bindings)
        && value.preparation_bindings.length === value.request_key_digests.length
        && value.preparation_bindings.every((binding) => isRecord(binding)
          && Object.keys(binding).sort().join(",") === "request_digest,request_key_digest"
          && DIGEST_REF.test(binding.request_key_digest ?? "")
          && DIGEST_REF.test(binding.request_digest ?? "")));
  if (value.kind === "dsh-turn-terminal-observed") return typeof value.turn_ref === "string"
    && typeof value.request_key_digest === "string" && DIGEST_REF.test(value.request_key_digest)
    && typeof value.request_digest === "string" && DIGEST_REF.test(value.request_digest)
    && typeof value.event_digest === "string" && DIGEST_REF.test(value.event_digest)
    && ["completed", "failed", "interrupted"].includes(value.turn_status)
    && (Object.hasOwn(value, "answer_evidence")
      ? Object.keys(value).length === 9 && validDshAnswerEvidence(value.answer_evidence)
      : Object.keys(value).length === 8);
  if (value.kind === "dsh-queue-remove-observed") return value.turn_ref === null
    && DIGEST_REF.test(value.request_key_digest ?? "")
    && DIGEST_REF.test(value.request_digest ?? "")
    && DIGEST_REF.test(value.target_request_key_digest ?? "")
    && DIGEST_REF.test(value.target_request_digest ?? "")
    && DIGEST_REF.test(value.item_id_digest ?? "")
    && DIGEST_REF.test(value.event_digest ?? "")
    && Number.isSafeInteger(value.native_event_seq) && value.native_event_seq >= 0
    && Object.keys(value).length === 11;
  if (value.kind === "dsh-queue-edit-observed") return value.turn_ref === null
    && DIGEST_REF.test(value.request_key_digest ?? "")
    && DIGEST_REF.test(value.request_digest ?? "")
    && DIGEST_REF.test(value.target_request_key_digest ?? "")
    && DIGEST_REF.test(value.target_request_digest ?? "")
    && DIGEST_REF.test(value.item_id_digest ?? "")
    && DIGEST_REF.test(value.content_digest ?? "")
    && DIGEST_REF.test(value.event_digest ?? "")
    && Number.isSafeInteger(value.native_event_seq) && value.native_event_seq >= 0
    && Object.keys(value).length === 12;
  if (value.kind === "dsh-queue-steer-observed") return value.turn_ref === null
    && DIGEST_REF.test(value.request_key_digest ?? "")
    && DIGEST_REF.test(value.request_digest ?? "")
    && DIGEST_REF.test(value.target_request_key_digest ?? "")
    && DIGEST_REF.test(value.target_request_digest ?? "")
    && DIGEST_REF.test(value.item_id_digest ?? "")
    && DIGEST_REF.test(value.remove_event_digest ?? "")
    && DIGEST_REF.test(value.insert_event_digest ?? "")
    && Number.isSafeInteger(value.native_remove_seq) && value.native_remove_seq >= 0
    && Number.isSafeInteger(value.native_insert_seq)
    && value.native_insert_seq === value.native_remove_seq + 1
    && Object.keys(value).length === 13;
  if (value.kind === "dsh-session-release-observed") return value.turn_ref === null
    && DIGEST_REF.test(value.binding_id_digest ?? "")
    && DIGEST_REF.test(value.native_session_id_digest ?? "")
    && DIGEST_REF.test(value.native_header_digest ?? "")
    && DIGEST_REF.test(value.native_history_digest ?? "")
    && DIGEST_REF.test(value.native_tail_digest ?? "")
    && Number.isSafeInteger(value.native_event_count) && value.native_event_count >= 0
    && Object.keys(value).length === 10;
  if (value.kind === "turn-marker-observed") return typeof value.turn_ref === "string"
    && typeof value.request_key_digest === "string" && DIGEST_REF.test(value.request_key_digest)
    && typeof value.request_digest === "string" && DIGEST_REF.test(value.request_digest)
    && typeof value.client_message_id_digest === "string" && DIGEST_REF.test(value.client_message_id_digest)
    && typeof value.history_response_digest === "string" && DIGEST_REF.test(value.history_response_digest)
    && ["inProgress", "completed", "failed", "interrupted"].includes(value.turn_status)
    && Object.keys(value).length === 9;
  if (value.kind === "steer-accepted") return typeof value.turn_ref === "string"
    && typeof value.request_digest === "string" && DIGEST_REF.test(value.request_digest)
    && typeof value.response_digest === "string" && DIGEST_REF.test(value.response_digest)
    && (value.request_key_digest === undefined ? Object.keys(value).length === 6
      : DIGEST_REF.test(value.request_key_digest) && Object.keys(value).length === 7);
  return typeof value.item_ref === "string" && DIGEST_REF.test(value.item_ref)
    && ["completed", "not-reported"].includes(value.item_status)
    && Object.keys(value).length === 6;
}

function dshReleaseObservationBound(observation, bindingEvents, requireDraining = false) {
  const bound = bindingEvents.find((event) => ["bound", "handed-over"].includes(event.kind)
    && digestValue(event.binding.binding_id) === observation.binding_id_digest
    && `backend-thread:${event.binding.backend_thread_ref}` === observation.thread_ref);
  if (!bound) return false;
  const transitions = bindingEvents.filter((event) => event.binding_id === bound.binding.binding_id);
  return transitions.some((event) => event.kind === "draining")
    && (!requireDraining || transitions.at(-1)?.kind === "draining");
}

function dshInterpretationObservationBound(observation, bindingEvents, requireActive = false) {
  const bound = bindingEvents.find(event => ["bound", "handed-over"].includes(event.kind)
    && digestValue(event.binding.binding_id) === observation.binding_id_digest
    && event.binding.generation === observation.generation
    && event.binding.backend_adapter_id === "deepseek-harness-web/are-v1"
    && `backend-thread:${event.binding.backend_thread_ref}` === observation.thread_ref);
  return !!bound && (!requireActive || bindingEvents.findLast(event =>
    event.binding_id === bound.binding.binding_id || event.binding?.binding_id === bound.binding.binding_id)?.kind === "activated");
}

function dshFeedbackObservationBound(observation, bindingEvents, observations, requireActive = false) {
  if (!dshInterpretationObservationBound(observation, bindingEvents, requireActive)) return false;
  if (observations.some(item => DSH_FEEDBACK_OBSERVATIONS.includes(item.kind)
    && item.thread_ref === observation.thread_ref && item.native_event_seq === observation.native_event_seq
    && (item.event_digest !== observation.event_digest
      || item.binding_id_digest !== observation.binding_id_digest || item.generation !== observation.generation))) return false;
  if (observation.kind !== "dsh-message-feedback-committed") return true;
  const admissionIndex = observations.findIndex(item => item.kind === "dsh-message-feedback-admitted"
    && item.thread_ref === observation.thread_ref && item.binding_id_digest === observation.binding_id_digest
    && item.generation === observation.generation && item.native_event_seq === observation.native_event_seq
    && item.event_digest === observation.event_digest);
  const commitIndex = observations.findIndex(item => item.observation_digest === observation.observation_digest);
  return admissionIndex >= 0 && (commitIndex < 0 || admissionIndex < commitIndex);
}

function dshQueueMutationObservationBound(observation, requests) {
  const entries = Array.isArray(requests) ? requests : [...requests.values()];
  const method = observation.kind === "dsh-queue-edit-observed"
    ? "dsh/web-queue-edit" : observation.kind === "dsh-queue-steer-observed"
      ? "dsh/web-queue-steer" : "dsh/web-queue-remove";
  const mutation = entries.find((request) => request.method === method
    && request.thread_ref === observation.thread_ref
    && request.binding_digest === observation.request_digest
    && digestValue(request.request_key) === observation.request_key_digest
    && digestValue(request.item_id) === observation.item_id_digest
    && digestValue(request.target_request_key) === observation.target_request_key_digest
    && request.target_request_digest === observation.target_request_digest
    && (method !== "dsh/web-queue-edit" || request.content_digest === observation.content_digest));
  return !!mutation && entries.some((request) => request.method === "dsh/web-prompt"
    && request.status === "complete" && request.thread_ref === observation.thread_ref
    && request.request_key === mutation.target_request_key
    && request.binding_digest === observation.target_request_digest);
}

function dshQueueRecoveryResponseBound(request, response, observations, requests) {
  if (!["dsh/web-queue-edit", "dsh/web-queue-remove"].includes(request?.method)
    || response.accepted !== true || Object.keys(response).sort().join(",")
      !== "accepted,recovered_from_queue_observation_digest") return false;
  return observations.some(observation => observation.observation_digest === response.recovered_from_queue_observation_digest
    && observation.kind === (request.method === "dsh/web-queue-edit" ? "dsh-queue-edit-observed" : "dsh-queue-remove-observed")
    && observation.thread_ref === request.thread_ref
    && observation.request_key_digest === digestValue(request.request_key)
    && observation.request_digest === request.binding_digest
    && dshQueueMutationObservationBound(observation, requests));
}

function dshModelEntryObservationBound(observation, requests, bindingEvents,
  requireActive = false, hostObservations = []) {
  const entries = Array.isArray(requests) ? requests : [...requests.values()];
  const bindingEvent = bindingEvents.find((event) => ["bound", "handed-over"].includes(event.kind)
    && digestValue(event.binding.binding_id) === observation.binding_id_digest
    && `backend-thread:${event.binding.backend_thread_ref}` === observation.thread_ref);
  if (!bindingEvent) return false;
  if (requireActive && bindingEvents.findLast((event) =>
    event.binding_id === bindingEvent.binding.binding_id
      || event.binding?.binding_id === bindingEvent.binding.binding_id)?.kind !== "activated") return false;
  return observation.request_key_digests.every((keyDigest, index) => {
    const origin = entries.find((request) =>
    request.method === "dsh/web-prompt" && request.thread_ref === observation.thread_ref
    && digestValue(request.request_key) === keyDigest
    && request.binding_digest === observation.request_digests[index]);
    if (!origin) return false;
    // Legacy entries retain their old evidence ceiling; never infer a current
    // preparation from their origin prompt alone.
    if (observation.preparation_bindings === undefined) return true;
    const binding = observation.preparation_bindings[index];
    const preparation = hostObservations.find((item) =>
      item.kind === "dsh-are-preparation-observed"
      && item.thread_ref === observation.thread_ref
      && item.request_key_digest === binding.request_key_digest
      && item.request_digest === binding.request_digest);
    if (!preparation) return false;
    // Subsequent edits must not invalidate historical dispatch evidence on
    // reopen. Match the last applied edit at this exact native event frontier.
    const edit = hostObservations.filter((item) => item.kind === "dsh-queue-edit-observed"
      && item.thread_ref === observation.thread_ref
      && item.target_request_key_digest === keyDigest
      && item.target_request_digest === origin.binding_digest
      && item.native_event_seq <= observation.native_event_seq)
      .sort((left, right) => left.native_event_seq - right.native_event_seq).at(-1);
    if (!edit) return binding.request_key_digest === keyDigest
      && binding.request_digest === origin.binding_digest;
    return binding.request_key_digest === edit.request_key_digest
      && binding.request_digest === edit.request_digest
      && entries.some((request) => request.method === "dsh/web-queue-edit"
        && request.thread_ref === observation.thread_ref
        && digestValue(request.request_key) === binding.request_key_digest
        && request.binding_digest === binding.request_digest
        && request.target_request_key === origin.request_key
        && request.target_request_digest === origin.binding_digest);
  });
}

function validDispatchRecovery(value) {
  return isRecord(value)
    && Object.keys(value).sort().join(",") === "host_observation_digest,recovery_digest,request_digest,request_key,semantic_receipt_digest,thread_ref,turn_ref,turn_status"
    && nonEmptyString(value.request_key)
    && THREAD_REF.test(value.thread_ref ?? "")
    && ["request_digest", "turn_ref", "host_observation_digest", "semantic_receipt_digest",
      "recovery_digest"].every((key) => DIGEST_REF.test(value[key] ?? ""))
    && ["completed", "interrupted", "failed"].includes(value.turn_status);
}

function validThreadCreationAcceptance(value) {
  if (!isRecord(value) || Object.keys(value).sort().join(",") !== "acceptance_digest,request_digest,request_key,response_digest,thread_id"
    || !nonEmptyString(value.request_key) || !nonEmptyString(value.thread_id)
    || value.thread_id !== value.thread_id.trim() || Buffer.byteLength(value.thread_id, "utf8") > 256
    || !["acceptance_digest", "request_digest", "response_digest"].every((key) => DIGEST_REF.test(value[key] ?? ""))) return false;
  const {acceptance_digest: acceptanceDigest, ...material} = value;
  return digestValue(material) === acceptanceDigest;
}

function validModelEntryProof(proof, request) {
  if (!isRecord(proof) || Object.keys(proof).sort().join(",") !== "forwarded_binding_digest,receipt"
    || !DIGEST_REF.test(proof.forwarded_binding_digest ?? "")
    || !verifyCodexModelEntryReceipt(proof.receipt)
    || proof.receipt.thread_ref !== request?.thread_ref) return false;
  const generated = request.request_key.startsWith(GENERATED_REQUEST_PREFIX);
  return proof.receipt.source === (generated ? "generated" : "direct")
    && (generated ? proof.forwarded_binding_digest === request.binding_digest
      : proof.receipt.request_binding_digest === request.binding_digest);
}

function validThreadCreationHistory(value) {
  return isRecord(value)
    && Object.keys(value).sort().join(",") === "acceptance_digest,history_response_digest,request_digest,request_key,thread_id"
    && nonEmptyString(value.request_key) && nonEmptyString(value.thread_id)
    && value.thread_id === value.thread_id.trim() && Buffer.byteLength(value.thread_id, "utf8") <= 256
    && ["acceptance_digest", "history_response_digest", "request_digest"].every((key) => DIGEST_REF.test(value[key] ?? ""));
}

function validThreadCreationRecovery(value) {
  if (!isRecord(value) || Object.keys(value).sort().join(",") !== "acceptance_digest,authority_effect,history_response_digest,receipt_digest,request_digest,request_key,schema_version,thread_id"
    || value.schema_version !== "are.gateway-thread-creation-recovery/v1" || value.authority_effect !== "none"
    || !nonEmptyString(value.request_key) || !nonEmptyString(value.thread_id)
    || value.thread_id !== value.thread_id.trim() || Buffer.byteLength(value.thread_id, "utf8") > 256
    || !["acceptance_digest", "history_response_digest", "receipt_digest", "request_digest"].every((key) => DIGEST_REF.test(value[key] ?? ""))) return false;
  const {receipt_digest: receiptDigest, ...material} = value;
  return digestValue(material) === receiptDigest;
}

function validSessionFault(value) {
  if (!isRecord(value) || Object.keys(value).sort().join(",") !== "fault_digest,new_observation_digest,prior_observation_digest,reason_code,request_key_digest,schema_version,thread_ref"
    || value.schema_version !== GATEWAY_SESSION_FAULT_SCHEMA
    || !isGatewaySessionFaultReason(value.reason_code)
    || !THREAD_REF.test(value.thread_ref ?? "")
    || !["request_key_digest", "prior_observation_digest", "new_observation_digest", "fault_digest"].every((key) => DIGEST_REF.test(value[key] ?? ""))) return false;
  const material = {...value};
  delete material.fault_digest;
  return digestValue(material) === value.fault_digest;
}

function validBackendProcessIdentity(value) {
  return isRecord(value)
    && ["host_name,process_id", "birth_ref,host_name,process_id"].includes(Object.keys(value).sort().join(","))
    && nonEmptyString(value.host_name) && value.host_name.length <= 256
    && Number.isSafeInteger(value.process_id) && value.process_id > 0
    && (value.birth_ref === undefined || DIGEST_REF.test(value.birth_ref));
}

function checkedConversationBindingReplay(events, threadRefs, backendAdapterId) {
  if (!Array.isArray(events) || events.length > MAX_CONVERSATION_BINDING_EVENTS_PER_CONSUMER
    || events.some((event) => ["bound", "handed-over"].includes(event?.kind)
      && (event.binding?.backend_adapter_id !== backendAdapterId
        || !threadRefs.includes(`backend-thread:${event.binding?.backend_thread_ref}`)))) {
    throw new Error("gateway.session-store-conversation-binding-invalid");
  }
  try { return createConversationBindingEventReplay(events); }
  catch { throw new Error("gateway.session-store-conversation-binding-invalid"); }
}

function replay(records, expectedStoreId = null, verifiedPrefix = null) {
  // Only createStore supplies this constructor-private, already verified prefix.
  // Clone before validation so a rejected event or uncertain physical append
  // cannot mutate the committed state. Cold replay/compaction use the full log.
  const sessions = verifiedPrefix ? structuredClone(verifiedPrefix.sessions) : new Map();
  const threadOwners = new Map();
  const bindingReplays = new Map();
  if (verifiedPrefix) for (const [consumer, session] of sessions) {
    for (const ref of session.thread_refs) {
      const owner = threadOwners.get(ref);
      if (owner !== undefined && owner !== consumer) throw Error('gateway.session-store-thread-owner-conflict');
      threadOwners.set(ref, consumer);
    }
    bindingReplays.set(consumer, checkedConversationBindingReplay(session.conversation_binding_events,
      session.thread_refs, session.backend_adapter_id));
  }
  let previous = verifiedPrefix?.head ?? null;
  let sequence = verifiedPrefix?.sequence ?? 0;
  for (const event of records) {
    if (!isRecord(event) || event.schema_version !== GATEWAY_SESSION_EVENT_SCHEMA) throw new Error("gateway.session-store-record-invalid");
    if (expectedStoreId && event.store_id !== expectedStoreId) throw new Error("gateway.session-store-id-mismatch");
    if (event.sequence !== ++sequence || event.previous_event_digest !== previous) throw new Error("gateway.session-store-chain-invalid");
    const material = {...event};
    delete material.event_digest;
    if (digestValue(material) !== event.event_digest) throw new Error("gateway.session-store-digest-invalid");
    previous = event.event_digest;
    const prior = sessions.get(event.consumer_id) ?? {consumer_id: event.consumer_id, lane: null, backend_adapter_id: null, backend_process_identity: null, resume_token_digest: null, status: "missing", acknowledged_through: 0, delivery_sequence: 0, deliveries: new Map(), requests: new Map(), server_requests: new Map(), thread_refs: [], conversation_binding_events: [], host_observations: [], pending_history_audits: new Map(), expiration: null, fault: null};
    if (prior.status === "faulted" && event.event_kind !== "session-checkpoint") throw new Error("gateway.session-store-faulted");
    if (prior.private_root_writes?.at(-1)?.commit === null
      && !['session-checkpoint', 'session-closed', 'session-expired', 'session-fault',
        'recovery-quarantine-stopped', 'private-root-write-known'].includes(event.event_kind))
      throw Error('gateway.session-store-private-root-write-unsettled');
    if(prior.recovery_history_hold && !prior.recovery_history_release_acknowledgement && !['session-checkpoint','delivery-enqueued','delivery-acknowledged',
      'session-closed','session-expired','recovery-history-confirmed','recovery-history-finish',
      'recovery-history-finish-acknowledged','recovery-history-release','recovery-history-release-acknowledged',
      'recovery-quarantine-intent','recovery-quarantine-process','recovery-quarantine-stopped',
      'held-reconnect-intent','held-reconnect-committed','held-reconnect-delivered',
      'held-reconnect-acknowledged','held-controller-adoption-intent',
      'held-controller-adopted'].includes(event.event_kind))throw Error('gateway.session-store-recovery-history-held');
    if ((prior.recovery_history_reconnects?.length ?? 0) > 0 && !prior.recovery_history_reconnects.at(-1)?.admission?.commit
      && !['session-checkpoint', 'session-closed', 'recovery-quarantine-stopped', 'held-reconnect-committed',
        'held-reconnect-delivered', 'held-reconnect-acknowledged', 'held-controller-adoption-intent',
        'held-controller-adopted', 'held-normal-admission-intent', 'held-normal-admitted', ...(prior.recovery_history_reconnects.at(-1)?.adoption?.commit
          ? ['delivery-enqueued', 'delivery-acknowledged'] : [])].includes(event.event_kind))
      throw Error('gateway.session-store-held-reconnect-unsettled');
    if (event.event_kind === "session-checkpoint") {
      const checkpoint = event.content.session;
      if (!isRecord(checkpoint) || !Array.isArray(checkpoint.deliveries) || !Array.isArray(checkpoint.requests) || !Array.isArray(checkpoint.server_requests)) throw new Error("gateway.session-store-checkpoint-invalid");
      const hold=checkpoint.recovery_history_hold;
      const quarantines=checkpoint.recovery_history_quarantines??[];
      const reconnects = checkpoint.recovery_history_reconnects ?? [];
      const privateWrites = checkpoint.private_root_writes ?? [];
      if (!validPrivateRootWriteHistory(privateWrites, checkpoint) || prior.status !== 'missing'
        && digestValue(privateWrites) !== digestValue(prior.private_root_writes ?? []))
        throw Error('gateway.session-store-private-root-write-checkpoint-invalid');
      if (!validHeldReconnectRows(reconnects, checkpoint) || prior.status !== 'missing'
        && digestValue(reconnects) !== digestValue(prior.recovery_history_reconnects ?? []))
        throw Error('gateway.session-store-held-reconnect-checkpoint-invalid');
      if(!validHeldQuarantines(quarantines,hold) || prior.status!=='missing'
        && digestValue(quarantines)!==digestValue(prior.recovery_history_quarantines??[]))
        throw Error('gateway.session-store-quarantine-checkpoint-invalid');
      if(hold!==undefined && (!validRecoveryHistoryReservation(hold) || checkpoint.consumer_id!=='codex:human-chat'
        || checkpoint.backend_adapter_id!=='codex-app-server/v1' || checkpoint.lane!=='interaction-bound')
        || prior.recovery_history_hold && digestValue(hold??null)!==digestValue(prior.recovery_history_hold))
        throw Error('gateway.session-store-recovery-history-checkpoint-invalid');
      const confirmation=checkpoint.recovery_history_confirmation;
      if(confirmation!==undefined && (!recoveryHistoryConfirmationMatches(confirmation,hold)
          || prior.status!=='missing' && !prior.recovery_history_confirmation)
        || prior.recovery_history_confirmation && digestValue(confirmation??null)!==digestValue(prior.recovery_history_confirmation))
        throw Error('gateway.session-store-recovery-history-confirmation-checkpoint-invalid');
      const finish=checkpoint.recovery_history_finish,success=checkpoint.recovery_history_writer_success,
        finishDelivery=checkpoint.recovery_history_finish_delivery_digest,finishAck=checkpoint.recovery_history_finish_acknowledgement;
      if((finish!==undefined || success!==undefined) && (!historyFinishMatches(finish,success)
          || !privateWriterSuccessMatches(success,confirmation,success?.private_process_digest)
          || prior.status!=='missing' && !prior.recovery_history_finish)
        || finishDelivery!==undefined && (!DIGEST_REF.test(finishDelivery) || !finish
          || prior.status!=='missing' && !prior.recovery_history_finish_delivery_digest)
        || finishAck!==undefined && (!historyFinishAckMatches(finishAck,finish) || !finishDelivery
          || finishAck.acknowledged_through>checkpoint.acknowledged_through
          || prior.status!=='missing' && !prior.recovery_history_finish_acknowledgement)
        || ['recovery_history_finish','recovery_history_writer_success','recovery_history_finish_delivery_digest',
          'recovery_history_finish_acknowledgement'].some(k=>prior[k]!==undefined && digestValue(checkpoint[k]??null)!==digestValue(prior[k])))
        throw Error('gateway.session-store-recovery-history-finish-checkpoint-invalid');
      const release=checkpoint.recovery_history_release,releaseRequest=checkpoint.recovery_history_release_request,
        releaseDelivery=checkpoint.recovery_history_release_delivery_digest,releaseAck=checkpoint.recovery_history_release_acknowledgement;
      if((release!==undefined || releaseRequest!==undefined) && (!historyReleaseMatches(release,releaseRequest)
          || !historyReleaseRequestMatches(releaseRequest,success,finishAck,releaseRequest?.release_causes)
          || prior.status!=='missing' && !prior.recovery_history_release)
        || releaseDelivery!==undefined && (!DIGEST_REF.test(releaseDelivery) || !release || prior.status!=='missing' && !prior.recovery_history_release_delivery_digest)
        || releaseAck!==undefined && (!historyReleaseAckMatches(releaseAck,release) || !releaseDelivery
          || releaseAck.acknowledged_through>checkpoint.acknowledged_through || prior.status!=='missing' && !prior.recovery_history_release_acknowledgement)
        || ['recovery_history_release','recovery_history_release_request','recovery_history_release_delivery_digest',
          'recovery_history_release_acknowledgement'].some(k=>prior[k]!==undefined && digestValue(checkpoint[k]??null)!==digestValue(prior[k])))
        throw Error('gateway.session-store-recovery-history-release-checkpoint-invalid');
      if(checkpoint.requests.some(request=>!isRecord(request) || !nonEmptyString(request.request_key))
        || new Set(checkpoint.requests.map(request=>request.request_key)).size!==checkpoint.requests.length)
        throw Error('gateway.session-store-checkpoint-request-keys-invalid');
      const checkpointMarkers = checkpoint.requests.map((request) => request?.client_message_id).filter((marker) => marker !== undefined && marker !== null);
      if(checkpoint.requests.some(request=>Object.hasOwn(request,'native_dispatch_provenance')
        && !nativeDispatchProvenanceMatches(request.native_dispatch_provenance,request,event.consumer_id,
          checkpoint.backend_adapter_id??null,checkpoint.lane))
        || checkpoint.requests.some(request=>{
          const previous=prior.requests.get(request.request_key);
          return (prior.status!=='missing' && request.native_dispatch_provenance && !previous)
            || previous && digestValue(previous.native_dispatch_provenance??null)!==digestValue(request.native_dispatch_provenance??null);
        }) || [...prior.requests.values()].some(request=>request.native_dispatch_provenance
          && !checkpoint.requests.some(next=>next.request_key===request.request_key
            && digestValue(next.native_dispatch_provenance)===digestValue(request.native_dispatch_provenance))))
        throw Error('gateway.session-store-checkpoint-native-dispatch-invalid');
      const nativeOrdinals=checkpoint.requests.filter(request=>request.native_dispatch_provenance)
        .map(request=>request.native_dispatch_provenance.dispatch_ordinal).sort((a,b)=>a-b);
      if(nativeOrdinals.some((ordinal,index)=>ordinal!==index+1))throw Error('gateway.session-store-checkpoint-native-dispatch-order-invalid');
      const epochSequences=new Map();
      for(const provenance of checkpoint.requests.filter(request=>request.native_dispatch_provenance)
        .map(request=>request.native_dispatch_provenance).sort((a,b)=>a.dispatch_ordinal-b.dispatch_ordinal)) {
        if(provenance.dispatch_sequence<=(epochSequences.get(provenance.connection_epoch_digest)??0))
          throw Error('gateway.session-store-checkpoint-native-dispatch-order-invalid');
        epochSequences.set(provenance.connection_epoch_digest,provenance.dispatch_sequence);
      }
      if (checkpoint.requests.some((request) => request?.client_message_id !== undefined
        && request?.client_message_id !== null && (request.method !== "turn/start"
          || !GATEWAY_CLIENT_MESSAGE_ID.test(request.client_message_id)))
        || new Set(checkpointMarkers).size !== checkpointMarkers.length) {
        throw new Error("gateway.session-store-checkpoint-client-markers-invalid");
      }
      if (checkpoint.requests.some((request) => request?.pre_dispatch_rejection !== undefined
        && (request.pre_dispatch_rejection !== true || request.method !== "turn/start"
          || request.status !== "complete" || !isRecord(request.response?.error)))
        || [...prior.requests.values()].some((request) => request.pre_dispatch_rejection === true
          && !checkpoint.requests.some((item) => item.request_key === request.request_key
            && item.pre_dispatch_rejection === true))) {
        throw new Error("gateway.session-store-checkpoint-pre-dispatch-invalid");
      }
      if (checkpoint.requests.some((request) => request?.model_entry_proof !== undefined
        && (!validModelEntryProof(request.model_entry_proof, request)
          || request.pre_dispatch_rejection === true))
        || [...prior.requests.values()].some((request) => request.model_entry_proof
          && !checkpoint.requests.some((item) => item.request_key === request.request_key
            && item.model_entry_proof
            && digestValue(item.model_entry_proof) === digestValue(request.model_entry_proof)))) {
        throw new Error("gateway.session-store-checkpoint-model-entry-invalid");
      }
      const checkpointAdapterId = checkpoint.backend_adapter_id ?? null;
      if (checkpointAdapterId !== null && (!nonEmptyString(checkpointAdapterId) || checkpointAdapterId.length > 256)) throw new Error("gateway.session-store-backend-adapter-invalid");
      if (prior.status !== "missing" && checkpointAdapterId !== prior.backend_adapter_id) throw new Error("gateway.session-store-backend-adapter-mismatch");
      const checkpointProcessIdentity = checkpoint.backend_process_identity ?? null;
      if (checkpointProcessIdentity !== null && !validBackendProcessIdentity(checkpointProcessIdentity)) throw new Error("gateway.session-store-backend-process-invalid");
      if (prior.backend_process_identity !== null
        && digestValue(checkpointProcessIdentity) !== digestValue(prior.backend_process_identity)) throw new Error("gateway.session-store-backend-process-mismatch");
      if ((checkpoint.fault !== null && checkpoint.fault !== undefined && !validSessionFault(checkpoint.fault))
        || (checkpoint.status === "faulted") !== Boolean(checkpoint.fault)
        || (prior.status !== "missing" && Boolean(checkpoint.fault) !== Boolean(prior.fault))
        || (prior.fault && checkpoint.fault?.fault_digest !== prior.fault.fault_digest)) throw new Error("gateway.session-store-fault-checkpoint-invalid");
      const threadRefs = checkpoint.thread_refs ?? [];
      const conversationBindingEvents = checkpoint.conversation_binding_events ?? [];
      const hostObservations = checkpoint.host_observations ?? [];
      const pendingHistoryAudits = checkpoint.pending_history_audits ?? [];
      if (!Array.isArray(pendingHistoryAudits) || pendingHistoryAudits.length > MAX_PENDING_HISTORY_AUDITS_PER_CONSUMER
        || pendingHistoryAudits.some((audit) => !isRecord(audit)
          || Object.keys(audit).sort().join(",") !== "audit_ref,thread_ref"
          || !DIGEST_REF.test(audit.audit_ref ?? "") || !THREAD_REF.test(audit.thread_ref ?? "")
          || !threadRefs.includes(audit.thread_ref))
        || new Set(pendingHistoryAudits.map((audit) => audit.audit_ref)).size !== pendingHistoryAudits.length
        || [...prior.pending_history_audits.values()].some((audit) =>
          !pendingHistoryAudits.some((item) => item.audit_ref === audit.audit_ref && item.thread_ref === audit.thread_ref))) {
        throw new Error("gateway.session-store-history-audit-checkpoint-invalid");
      }
      if (!Array.isArray(threadRefs) || threadRefs.length > MAX_THREAD_REFS_PER_CONSUMER
        || threadRefs.some((ref) => typeof ref !== "string" || !THREAD_REF.test(ref)) || new Set(threadRefs).size !== threadRefs.length
        || prior.thread_refs.some((ref) => !threadRefs.includes(ref))) throw new Error("gateway.session-store-thread-refs-invalid");
      let checkpointBindingReplay;
      try { checkpointBindingReplay = checkedConversationBindingReplay(
        conversationBindingEvents, threadRefs, checkpointAdapterId); }
      catch { throw new Error("gateway.session-store-conversation-binding-checkpoint-invalid"); }
      if (prior.conversation_binding_events.some((bindingEvent, index) =>
          conversationBindingEvents[index]?.event_digest !== bindingEvent.event_digest)) {
        throw new Error("gateway.session-store-conversation-binding-checkpoint-invalid");
      }
      if (!Array.isArray(hostObservations) || hostObservations.length > MAX_HOST_OBSERVATIONS_PER_CONSUMER
        || hostObservations.some((observation) => !validHostObservation(observation))
        || new Set(hostObservations.map((observation) => observation.observation_digest)).size !== hostObservations.length
        || prior.host_observations.some((observation) => !hostObservations.some((item) => item.observation_digest === observation.observation_digest))) throw new Error("gateway.session-store-host-observations-invalid");
      if (hostObservations.some((observation) => observation.kind === "turn-marker-observed"
        && !checkpoint.requests.some((request) => ["outcome-unknown", "recovered"].includes(request.status)
          && request.method === "turn/start" && request.thread_ref === observation.thread_ref
          && request.binding_digest === observation.request_digest
          && digestValue(request.request_key) === observation.request_key_digest
          && typeof request.client_message_id === "string"
          && digestValue(request.client_message_id) === observation.client_message_id_digest))) {
        throw new Error("gateway.session-store-marker-observation-unbound");
      }
      if (hostObservations.some((observation) => observation.kind === "dsh-turn-terminal-observed"
        && (checkpointAdapterId !== "deepseek-harness-web/are-v1"
          || !checkpoint.requests.some((request) => request.method === "dsh/web-prompt"
            && request.thread_ref === observation.thread_ref
            && request.binding_digest === observation.request_digest
            && digestValue(request.request_key) === observation.request_key_digest)))) {
        throw new Error("gateway.session-store-dsh-terminal-checkpoint-unbound");
      }
      if (hostObservations.some(observation => DSH_FEEDBACK_OBSERVATIONS.includes(observation.kind)
        && (checkpointAdapterId !== "deepseek-harness-web/are-v1"
          || !threadRefs.includes(observation.thread_ref)
          || !dshFeedbackObservationBound(observation, conversationBindingEvents, hostObservations)))) {
        throw new Error("gateway.session-store-dsh-feedback-checkpoint-unbound");
      }
      if (hostObservations.some(observation => observation.kind === "dsh-objective-interpretation-observed"
        && (checkpointAdapterId !== "deepseek-harness-web/are-v1"
          || !threadRefs.includes(observation.thread_ref)
          || !dshInterpretationObservationBound(observation, conversationBindingEvents)))
        || new Set(hostObservations.filter(item => item.kind === "dsh-objective-interpretation-observed")
          .map(item => item.request_ref_digest)).size !== hostObservations
          .filter(item => item.kind === "dsh-objective-interpretation-observed").length) {
        throw new Error("gateway.session-store-dsh-interpretation-checkpoint-unbound");
      }
      if (hostObservations.some((observation) => observation.kind === "dsh-model-entry-intent"
        && (checkpointAdapterId !== "deepseek-harness-web/are-v1"
          || !dshModelEntryObservationBound(observation, checkpoint.requests,
            conversationBindingEvents, false, hostObservations)))) {
        throw new Error("gateway.session-store-dsh-model-entry-checkpoint-unbound");
      }
      if (hostObservations.some((observation) => ["dsh-queue-remove-observed", "dsh-queue-edit-observed", "dsh-queue-steer-observed"].includes(observation.kind)
        && (checkpointAdapterId !== "deepseek-harness-web/are-v1"
          || !dshQueueMutationObservationBound(observation, checkpoint.requests)))) {
        throw new Error("gateway.session-store-dsh-queue-mutation-checkpoint-unbound");
      }
      if (checkpoint.requests.some(request => request.response?.recovered_from_queue_observation_digest !== undefined
        && (checkpointAdapterId !== "deepseek-harness-web/are-v1" || request.status !== "complete"
          || !dshQueueRecoveryResponseBound(request, request.response, hostObservations, checkpoint.requests)))) {
        throw new Error("gateway.session-store-dsh-queue-recovery-checkpoint-unbound");
      }
      if (hostObservations.some((observation) => observation.kind === "dsh-session-release-observed"
        && (checkpointAdapterId !== "deepseek-harness-web/are-v1"
          || !dshReleaseObservationBound(observation, conversationBindingEvents)
          || (prior.status !== "missing" && !prior.host_observations.some((item) =>
            item.observation_digest === observation.observation_digest))))
        || new Set(hostObservations.filter((observation) =>
          observation.kind === "dsh-session-release-observed")
          .map((observation) => observation.binding_id_digest)).size
          !== hostObservations.filter((observation) =>
            observation.kind === "dsh-session-release-observed").length) {
        throw new Error("gateway.session-store-dsh-release-checkpoint-unbound");
      }
      if (checkpoint.requests.some((request) => request.status === "recovered"
        && (request.method === "thread/start"
          ? !validThreadCreationRecovery(request.recovery)
            || !validThreadCreationAcceptance(request.creation_acceptance)
            || !validThreadCreationHistory(request.creation_history)
            || request.recovery.request_key !== request.request_key
            || request.recovery.request_digest !== request.binding_digest
            || request.recovery.thread_id !== request.creation_acceptance.thread_id
            || request.recovery.acceptance_digest !== request.creation_acceptance.acceptance_digest
            || request.recovery.history_response_digest !== request.creation_history.history_response_digest
            || !threadRefs.includes(`backend-thread:${digestValue(request.recovery.thread_id)}`)
          : !validDispatchRecovery(request.recovery)
            || request.recovery.request_key !== request.request_key
            || request.recovery.request_digest !== request.binding_digest
            || request.recovery.thread_ref !== request.thread_ref
            || !hostObservations.some((observation) => observation.kind === "turn-marker-observed"
              && observation.observation_digest === request.recovery.host_observation_digest
              && observation.request_digest === request.recovery.request_digest
              && observation.request_key_digest === digestValue(request.recovery.request_key)
              && observation.thread_ref === request.recovery.thread_ref
              && observation.turn_ref === request.recovery.turn_ref
              && observation.turn_status === request.recovery.turn_status)))) {
        throw new Error("gateway.session-store-recovery-checkpoint-invalid");
      }
      if (checkpoint.requests.some((request) => (request.creation_history !== undefined
          && request.creation_acceptance === undefined)
        || (request.creation_acceptance !== undefined
        && (!validThreadCreationAcceptance(request.creation_acceptance)
          || request.method !== "thread/start" || request.creation_acceptance.request_key !== request.request_key
          || request.creation_acceptance.request_digest !== request.binding_digest
          || !threadRefs.includes(`backend-thread:${digestValue(request.creation_acceptance.thread_id)}`)
          || (request.creation_history !== undefined && (!validThreadCreationHistory(request.creation_history)
            || request.creation_history.request_key !== request.request_key
            || request.creation_history.request_digest !== request.binding_digest
            || request.creation_history.thread_id !== request.creation_acceptance.thread_id
            || request.creation_history.acceptance_digest !== request.creation_acceptance.acceptance_digest)))))
        || [...prior.requests.values()].some((request) => request.creation_acceptance
          && !checkpoint.requests.some((item) => item.request_key === request.request_key
            && item.creation_acceptance?.acceptance_digest === request.creation_acceptance.acceptance_digest))) {
        throw new Error("gateway.session-store-creation-checkpoint-invalid");
      }
      for (const ref of threadRefs) {
        const owner = threadOwners.get(ref);
        if (owner && owner !== event.consumer_id) throw new Error("gateway.session-store-thread-owner-conflict");
        threadOwners.set(ref, event.consumer_id);
      }
      Object.assign(prior, {...checkpoint, backend_adapter_id: checkpointAdapterId, backend_process_identity: checkpointProcessIdentity, thread_refs: [...threadRefs], conversation_binding_events: [...conversationBindingEvents], host_observations: [...hostObservations], pending_history_audits: new Map(pendingHistoryAudits.map((audit) => [audit.audit_ref, audit])), deliveries: new Map(checkpoint.deliveries.map((entry) => [entry.sequence, entry])), requests: new Map(checkpoint.requests.map((entry) => [entry.request_key, entry])), server_requests: new Map(checkpoint.server_requests.map((entry) => [String(entry.request_id), entry]))});
      bindingReplays.set(event.consumer_id, checkpointBindingReplay);
    }
    else if (event.event_kind === 'private-root-write-intent') {
      const intent = event.content.intent;
      const rows = [...(prior.private_root_writes ?? []), {intent, commit: null}];
      if (Object.keys(event.content).join(',') !== 'intent' || prior.status !== 'active'
        || !validPrivateRootWriteHistory(rows, publicSession(prior)))
        throw Error('gateway.session-store-private-root-write-intent-invalid');
      prior.private_root_writes = rows;
    }
    else if (event.event_kind === 'private-root-write-known') {
      const rows = prior.private_root_writes ?? [], row = rows.at(-1), commit = event.content.commit;
      const next = [...rows.slice(0, -1), {...row, commit}];
      if (Object.keys(event.content).join(',') !== 'commit' || !row || row.commit !== null
        || !['active', 'closed', 'expired'].includes(prior.status) || commit === null
        || !validPrivateRootWriteHistory(next, publicSession(prior)))
        throw Error('gateway.session-store-private-root-write-known-invalid');
      prior.private_root_writes = next;
    }
    else if (event.event_kind === 'held-reconnect-intent') {
      const intent = event.content.intent;
      const previousCycles = prior.recovery_history_reconnects ?? [];
      if (Object.keys(event.content).join(',') !== 'intent' || previousCycles.length >= MAX_HELD_QUARANTINES
        || previousCycles.length > 0 && !previousCycles.at(-1).admission?.commit
        || !['active', 'closed'].includes(prior.status) || !heldReconnectIntentMatchesSession(intent, publicSession(prior))
        || intent.source_session_digest !== digestValue(publicSession(prior)))
        throw Error('gateway.session-store-held-reconnect-intent-invalid');
      prior.recovery_history_reconnects = [...previousCycles, {intent, commit: null}];
    }
    else if (event.event_kind === 'held-reconnect-committed') {
      const row = prior.recovery_history_reconnects?.at(-1), commit = event.content.commit;
      if (Object.keys(event.content).join(',') !== 'commit' || !row || row.commit !== null
        || !heldReconnectIntentMatchesSession(row.intent, publicSession(prior))
        || !validHeldReconnectCommit(commit, row.intent)) throw Error('gateway.session-store-held-reconnect-commit-invalid');
      prior.recovery_history_reconnects = [...prior.recovery_history_reconnects.slice(0, -1), {...row, commit}];
    }
    else if (event.event_kind === 'held-reconnect-delivered') {
      const row = prior.recovery_history_reconnects?.at(-1), delivery = event.content.delivery;
      if (Object.keys(event.content).join(',') !== 'delivery' || !row || Object.hasOwn(row, 'delivery')
        || !heldReconnectIntentMatchesSession(row.intent, publicSession(prior))
        || !validHeldReconnectDelivery(delivery, row.intent, row.commit))
        throw Error('gateway.session-store-held-reconnect-delivery-invalid');
      prior.recovery_history_reconnects = [...prior.recovery_history_reconnects.slice(0, -1), {...row, delivery}];
    }
    else if (event.event_kind === 'held-reconnect-acknowledged') {
      const row = prior.recovery_history_reconnects?.at(-1), {request, acknowledgement} = event.content;
      if (Object.keys(event.content).sort().join(',') !== 'acknowledgement,request'
        || !row || Object.hasOwn(row, 'acknowledgement')
        || !heldReconnectIntentMatchesSession(row.intent, publicSession(prior))
        || !validHeldReconnectAcknowledgement(acknowledgement, request, row.delivery, row.intent, row.commit))
        throw Error('gateway.session-store-held-reconnect-ack-invalid');
      prior.recovery_history_reconnects = [...prior.recovery_history_reconnects.slice(0, -1), {...row, acknowledgement: {request, receipt: acknowledgement}}];
    }
    else if (event.event_kind === 'held-controller-adoption-intent') {
      const row = prior.recovery_history_reconnects?.at(-1), intent = event.content.intent;
      if (Object.keys(event.content).join(',') !== 'intent' || !row || Object.hasOwn(row, 'adoption')
        || !heldReconnectIntentMatchesSession(row.intent, publicSession(prior))
        || !validHeldControllerAdoptionIntent(intent, row)) throw Error('gateway.session-store-held-adoption-intent-invalid');
      prior.recovery_history_reconnects = [...prior.recovery_history_reconnects.slice(0, -1), {...row, adoption: {intent, commit: null}}];
    }
    else if (event.event_kind === 'held-controller-adopted') {
      const row = prior.recovery_history_reconnects?.at(-1), commit = event.content.commit;
      if (Object.keys(event.content).join(',') !== 'commit' || !row?.adoption || row.adoption.commit !== null
        || !heldReconnectIntentMatchesSession(row.intent, publicSession(prior))
        || !validHeldControllerAdoptionCommit(commit, row.adoption.intent, row))
        throw Error('gateway.session-store-held-adoption-commit-invalid');
      prior.recovery_history_reconnects = [...prior.recovery_history_reconnects.slice(0, -1), {...row, adoption: {...row.adoption, commit}}];
    }
    else if (event.event_kind === 'held-normal-admission-intent') {
      const row = prior.recovery_history_reconnects?.at(-1), intent = event.content.intent;
      if (Object.keys(event.content).join(',') !== 'intent' || !row?.adoption?.commit || Object.hasOwn(row, 'admission')
        || !heldReconnectIntentMatchesSession(row.intent, publicSession(prior)) || !validHeldNormalAdmissionIntent(intent, row))
        throw Error('gateway.session-store-normal-admission-intent-invalid');
      prior.recovery_history_reconnects = [...prior.recovery_history_reconnects.slice(0, -1), {...row, admission: {intent, commit: null}}];
    }
    else if (event.event_kind === 'held-normal-admitted') {
      const row = prior.recovery_history_reconnects?.at(-1), commit = event.content.commit;
      if (Object.keys(event.content).join(',') !== 'commit' || !row?.admission || row.admission.commit !== null
        || !heldReconnectIntentMatchesSession(row.intent, publicSession(prior))
        || !validHeldNormalAdmissionCommit(commit, row.admission.intent, row))
        throw Error('gateway.session-store-normal-admission-commit-invalid');
      prior.recovery_history_reconnects = [...prior.recovery_history_reconnects.slice(0, -1), {...row, admission: {...row.admission, commit}}];
    }
    else if(event.event_kind==='recovery-quarantine-intent') {
      const intent=event.content.intent,rows=prior.recovery_history_quarantines??[];
      if(Object.keys(event.content).join(',')!=='intent' || !prior.recovery_history_hold || !['active','closed'].includes(prior.status)
        || !validHeldQuarantineIntent(intent) || rows.length>=MAX_HELD_QUARANTINES || rows.at(-1)?.stop===null
        || rows.some(r=>r.intent.quarantine_id===intent.quarantine_id) || intent.reservation_digest!==prior.recovery_history_hold.reservation_digest
        || rows.some(r=>r.intent.connection_epoch_digest===intent.connection_epoch_digest)
        || intent.connection_epoch_digest===prior.recovery_history_hold.connection_epoch_digest
        || intent.source_session_digest!==digestValue(publicSession(prior))
        || intent.previous_backend_process_digest!==digestValue(prior.backend_process_identity))throw Error('gateway.session-store-quarantine-intent-invalid');
      prior.recovery_history_quarantines=[...rows,{intent,process:null,stop:null}];
    }
    else if(event.event_kind==='recovery-quarantine-process') {
      const row=prior.recovery_history_quarantines?.at(-1),process=event.content.process;
      if(Object.keys(event.content).join(',')!=='process' || !row || row.process!==null || row.stop!==null
        || !validHeldQuarantineProcess(process,row.intent))throw Error('gateway.session-store-quarantine-process-invalid');
      prior.recovery_history_quarantines=[...prior.recovery_history_quarantines.slice(0,-1),{...row,process}];
    }
    else if(event.event_kind==='recovery-quarantine-stopped') {
      const row=prior.recovery_history_quarantines?.at(-1),stop=event.content.stop;
      if(Object.keys(event.content).join(',')!=='stop' || !row || row.stop!==null || !validHeldQuarantineStop(stop,row.process,row.intent))
        throw Error('gateway.session-store-quarantine-stop-invalid');
      prior.recovery_history_quarantines=[...prior.recovery_history_quarantines.slice(0,-1),{...row,stop}];
    }
    else if(event.event_kind==='recovery-history-reserved') {
      const hold=event.content.reservation;
      if(Object.keys(event.content).sort().join(',')!=='reservation' || !validRecoveryHistoryReservation(hold)
        || prior.recovery_history_hold
        || event.consumer_id!=='codex:human-chat' || prior.status!=='active' || prior.lane!=='interaction-bound'
        || prior.backend_adapter_id!=='codex-app-server/v1' || prior.pending_history_audits.size
        || ![...prior.requests.values()].some(r=>r.method==='turn/start')
        || [...prior.requests.values()].some(r=>!['complete','recovered'].includes(r.status)))
        throw Error('gateway.session-store-recovery-history-reservation-invalid');
      prior.recovery_history_hold=hold;
    }
    else if(event.event_kind==='recovery-history-confirmed') {
      const confirmation=event.content.confirmation;
      if(Object.keys(event.content).sort().join(',')!=='confirmation' || prior.recovery_history_confirmation
        || prior.status!=='active' || !recoveryHistoryConfirmationMatches(confirmation,prior.recovery_history_hold))
        throw Error('gateway.session-store-recovery-history-confirmation-invalid');
      prior.recovery_history_confirmation=confirmation;
    }
    else if(event.event_kind==='recovery-history-finish') {
      const {finish,writer_success:success}=event.content;
      if(Object.keys(event.content).sort().join(',')!=='finish,writer_success' || prior.status!=='active' || prior.recovery_history_finish
        || !historyFinishMatches(finish,success) || !privateWriterSuccessMatches(success,prior.recovery_history_confirmation,success?.private_process_digest)
        || finish.delivery_sequence!==prior.delivery_sequence+1)throw Error('gateway.session-store-recovery-history-finish-invalid');
      prior.recovery_history_finish=finish;prior.recovery_history_writer_success=success;
    }
    else if(event.event_kind==='recovery-history-finish-acknowledged') {
      const ack=event.content.acknowledgement;
      if(Object.keys(event.content).sort().join(',')!=='acknowledgement' || prior.status!=='active'
        || prior.recovery_history_finish_acknowledgement || !prior.recovery_history_finish_delivery_digest
        || !historyFinishAckMatches(ack,prior.recovery_history_finish) || ack.acknowledged_through!==prior.acknowledged_through)
        throw Error('gateway.session-store-recovery-history-finish-ack-invalid');
      prior.recovery_history_finish_acknowledgement=ack;
    }
    else if(event.event_kind==='recovery-history-release') {
      const {release,request}=event.content;
      if(Object.keys(event.content).sort().join(',')!=='release,request' || prior.status!=='active' || prior.recovery_history_release
        || !historyReleaseMatches(release,request) || !historyReleaseRequestMatches(request,prior.recovery_history_writer_success,
          prior.recovery_history_finish_acknowledgement,request?.release_causes) || release.delivery_sequence!==prior.delivery_sequence+1)
        throw Error('gateway.session-store-recovery-history-release-invalid');
      prior.recovery_history_release=release;prior.recovery_history_release_request=request;
    }
    else if(event.event_kind==='recovery-history-release-acknowledged') {
      const ack=event.content.acknowledgement;
      if(Object.keys(event.content).sort().join(',')!=='acknowledgement' || prior.status!=='active'
        || prior.recovery_history_release_acknowledgement || !prior.recovery_history_release_delivery_digest
        || !historyReleaseAckMatches(ack,prior.recovery_history_release) || ack.acknowledged_through!==prior.acknowledged_through)
        throw Error('gateway.session-store-recovery-history-release-ack-invalid');
      prior.recovery_history_release_acknowledgement=ack;
    }
    else if (event.event_kind === "session-started") {
      if (prior.status === "faulted") throw new Error("gateway.session-store-faulted");
      if (prior.pending_history_audits.size > 0) throw new Error("gateway.session-store-history-audit-incomplete");
      const adapterId = event.content.backend_adapter_id ?? null;
      if([...prior.requests.values()].some(request=>request.native_dispatch_provenance)
        && event.content.lane!=='interaction-bound')throw Error('gateway.session-store-native-dispatch-lane-mismatch');
      if (adapterId !== null && (!nonEmptyString(adapterId) || adapterId.length > 256)) throw new Error("gateway.session-store-backend-adapter-invalid");
      if (prior.status !== "missing" && adapterId !== prior.backend_adapter_id) throw new Error("gateway.session-store-backend-adapter-mismatch");
      const backendProcessIdentity = event.content.backend_process_identity ?? null;
      if (backendProcessIdentity !== null && !validBackendProcessIdentity(backendProcessIdentity)) throw new Error("gateway.session-store-backend-process-invalid");
      Object.assign(prior, {lane: event.content.lane, backend_adapter_id: adapterId,
        backend_process_identity: backendProcessIdentity, resume_token_digest: event.content.resume_token_digest, status: "active", expiration: null});
    }
    else if (event.event_kind === "thread-bound") {
      const ref = event.content?.thread_ref;
      if (!isRecord(event.content) || Object.keys(event.content).length !== 1 || typeof ref !== "string" || !THREAD_REF.test(ref)) throw new Error("gateway.session-store-thread-ref-invalid");
      const owner = threadOwners.get(ref);
      if (owner && owner !== event.consumer_id) throw new Error("gateway.session-store-thread-owner-conflict");
      if (!prior.thread_refs.includes(ref)) {
        if (prior.thread_refs.length >= MAX_THREAD_REFS_PER_CONSUMER) throw new Error("gateway.session-store-thread-limit");
        prior.thread_refs.push(ref);
      }
      threadOwners.set(ref, event.consumer_id);
    }
    else if (event.event_kind === "conversation-binding-event") {
      const bindingEvent = event.content?.binding_event;
      if (!isRecord(event.content) || Object.keys(event.content).length !== 1
        || prior.status !== "active"
        || prior.conversation_binding_events.length >= MAX_CONVERSATION_BINDING_EVENTS_PER_CONSUMER
        || (["bound", "handed-over"].includes(bindingEvent?.kind)
          && (bindingEvent.binding?.backend_adapter_id !== prior.backend_adapter_id
            || !prior.thread_refs.includes(`backend-thread:${bindingEvent.binding?.backend_thread_ref}`)))) {
        throw new Error("gateway.session-store-conversation-binding-invalid");
      }
      let bindingReplay = bindingReplays.get(event.consumer_id);
      if (!bindingReplay) {
        bindingReplay = checkedConversationBindingReplay(prior.conversation_binding_events,
          prior.thread_refs, prior.backend_adapter_id);
        bindingReplays.set(event.consumer_id, bindingReplay);
      }
      try { bindingReplay.appendEvent(bindingEvent); }
      catch { throw new Error("gateway.session-store-conversation-binding-invalid"); }
      prior.conversation_binding_events.push(bindingEvent);
    }
    else if (event.event_kind === "host-observation") {
      const observation = event.content?.observation;
      if (!isRecord(event.content) || Object.keys(event.content).length !== 1 || !validHostObservation(observation)) throw new Error("gateway.session-store-host-observation-invalid");
      if (!prior.thread_refs.includes(observation.thread_ref)) throw new Error("gateway.session-store-host-observation-unbound");
      if (DSH_FEEDBACK_OBSERVATIONS.includes(observation.kind)
        && (prior.backend_adapter_id !== "deepseek-harness-web/are-v1"
          || !dshFeedbackObservationBound(observation, prior.conversation_binding_events,
            prior.host_observations, true))) {
        throw new Error("gateway.session-store-dsh-feedback-unbound");
      }
      if (observation.kind === "dsh-objective-interpretation-observed"
        && (prior.backend_adapter_id !== "deepseek-harness-web/are-v1"
          || !dshInterpretationObservationBound(observation, prior.conversation_binding_events, true)
          || prior.host_observations.some(item => item.kind === observation.kind
            && item.request_ref_digest === observation.request_ref_digest
            && item.observation_digest !== observation.observation_digest))) {
        throw new Error("gateway.session-store-dsh-interpretation-unbound");
      }
      if (observation.kind === "turn-start-accepted" && ![...prior.requests.values()].some((request) =>
        request.method === "turn/start" && request.thread_ref === observation.thread_ref
        && request.binding_digest === observation.request_digest
        && digestValue(request.request_key) === observation.request_key_digest)) {
        throw new Error("gateway.session-store-host-observation-request-unbound");
      }
      if (observation.kind === "compaction-turn-accepted" && (![...prior.requests.values()].some((request) =>
        request.method === "thread/compact/start" && request.status === "complete"
        && request.thread_ref === observation.thread_ref
        && request.binding_digest === observation.request_digest
        && digestValue(request.request_key) === observation.request_key_digest
        && request.response_digest === observation.response_digest)
        || prior.host_observations.some((accepted) =>
          accepted.thread_ref === observation.thread_ref && accepted.turn_ref === observation.turn_ref
          && ["turn-start-accepted", "compaction-turn-accepted"].includes(accepted.kind)))) {
        throw new Error("gateway.session-store-compaction-acceptance-unbound");
      }
      if (["turn-history-verified", "turn-completion-observed"].includes(observation.kind) && (![...prior.requests.values()].some((request) =>
        (observation.kind === "turn-completion-observed" ? ["complete", "outcome-unknown", "recovered"]
          : ["complete", "outcome-unknown"]).includes(request.status)
        && (request.method === "turn/start" || (observation.kind === "turn-completion-observed"
          && request.method === "thread/compact/start"))
        && request.thread_ref === observation.thread_ref && request.binding_digest === observation.request_digest
        && digestValue(request.request_key) === observation.request_key_digest)
        || !prior.host_observations.some((accepted) => ["turn-start-accepted", "compaction-turn-accepted"].includes(accepted.kind)
          && accepted.thread_ref === observation.thread_ref && accepted.turn_ref === observation.turn_ref
          && accepted.request_key_digest === observation.request_key_digest
          && accepted.request_digest === observation.request_digest))) {
        throw new Error("gateway.session-store-host-history-unbound");
      }
      if (observation.kind === "compaction-history-verified" && (![...prior.requests.values()].some((request) =>
        request.method === "thread/compact/start" && request.status === "complete" && !request.response?.error
        && request.thread_ref === observation.thread_ref && request.binding_digest === observation.request_digest
        && digestValue(request.request_key) === observation.request_key_digest)
        || !prior.host_observations.some((accepted) => accepted.kind === "compaction-turn-accepted"
          && accepted.thread_ref === observation.thread_ref && accepted.turn_ref === observation.turn_ref
          && accepted.request_key_digest === observation.request_key_digest
          && accepted.request_digest === observation.request_digest))) {
        throw new Error("gateway.session-store-compaction-history-unbound");
      }
      if (observation.kind === "compaction-item-completed"
        && !prior.host_observations.some((accepted) =>
          ["turn-start-accepted", "compaction-turn-accepted"].includes(accepted.kind)
          && accepted.thread_ref === observation.thread_ref
          && accepted.turn_ref === observation.turn_ref)) {
        throw new Error("gateway.session-store-compaction-item-unbound");
      }
      if (observation.kind === "steer-accepted" && observation.request_key_digest !== undefined
        && ![...prior.requests.values()].some(request => request.method === "turn/steer"
          && request.thread_ref === observation.thread_ref
          && request.binding_digest === observation.request_digest
          && digestValue(request.request_key) === observation.request_key_digest)) {
        throw new Error("gateway.session-store-steer-acceptance-unbound");
      }
      if (observation.kind === "turn-marker-observed" && ![...prior.requests.values()].some((request) =>
        ["outcome-unknown", "recovered"].includes(request.status) && request.method === "turn/start"
        && request.thread_ref === observation.thread_ref
        && request.binding_digest === observation.request_digest
        && digestValue(request.request_key) === observation.request_key_digest
        && typeof request.client_message_id === "string"
        && digestValue(request.client_message_id) === observation.client_message_id_digest)) {
        throw new Error("gateway.session-store-marker-observation-unbound");
      }
      if (observation.kind === "dsh-turn-terminal-observed"
        && (prior.backend_adapter_id !== "deepseek-harness-web/are-v1"
          || ![...prior.requests.values()].some((request) => request.method === "dsh/web-prompt"
            && request.thread_ref === observation.thread_ref
            && request.binding_digest === observation.request_digest
            && digestValue(request.request_key) === observation.request_key_digest)
          || prior.host_observations.some((previous) => previous.kind === observation.kind
            && previous.request_key_digest === observation.request_key_digest
            && previous.observation_digest !== observation.observation_digest))) {
        throw new Error("gateway.session-store-dsh-terminal-unbound");
      }
      if (observation.kind === "dsh-are-preparation-observed"
        && (prior.backend_adapter_id !== "deepseek-harness-web/are-v1"
          || ![...prior.requests.values()].some((request) =>
            ["dsh/web-prompt", "dsh/web-queue-edit"].includes(request.method)
            && request.thread_ref === observation.thread_ref
            && request.binding_digest === observation.request_digest
            && digestValue(request.request_key) === observation.request_key_digest)
          || prior.host_observations.some((previous) => previous.kind === observation.kind
            && previous.request_key_digest === observation.request_key_digest))) {
        throw new Error("gateway.session-store-dsh-preparation-unbound");
      }
      if (observation.kind === "dsh-model-entry-intent"
        && (prior.backend_adapter_id !== "deepseek-harness-web/are-v1"
          || !dshModelEntryObservationBound(observation, prior.requests,
            prior.conversation_binding_events, true, prior.host_observations))) {
        throw new Error("gateway.session-store-dsh-model-entry-unbound");
      }
      if (["dsh-queue-remove-observed", "dsh-queue-edit-observed", "dsh-queue-steer-observed"].includes(observation.kind)
        && (prior.backend_adapter_id !== "deepseek-harness-web/are-v1"
          || !dshQueueMutationObservationBound(observation, prior.requests)
          || prior.host_observations.some((previous) => previous.kind === observation.kind
            && previous.request_key_digest === observation.request_key_digest
            && previous.observation_digest !== observation.observation_digest))) {
        throw new Error("gateway.session-store-dsh-queue-mutation-unbound");
      }
      if (observation.kind === "dsh-session-release-observed"
        && (prior.backend_adapter_id !== "deepseek-harness-web/are-v1"
          || !dshReleaseObservationBound(observation, prior.conversation_binding_events, true)
          || prior.host_observations.some((previous) => previous.kind === observation.kind
            && previous.binding_id_digest === observation.binding_id_digest
            && previous.observation_digest !== observation.observation_digest))) {
        throw new Error("gateway.session-store-dsh-release-unbound");
      }
      if (!prior.host_observations.some((item) => item.observation_digest === observation.observation_digest)) {
        if (prior.host_observations.length >= MAX_HOST_OBSERVATIONS_PER_CONSUMER) {
          // Compaction acceptance is still needed by the post-restart mutation
          // gate even after completion. Capacity exhaustion must stop safely,
          // not silently discard the binding that makes recovery provable.
          const resolvedIndex = prior.host_observations.findIndex((item) => item.kind === "turn-start-accepted"
            && [...prior.requests.values()].some((request) => request.status === "complete"
              && request.method === "turn/start"
              && request.thread_ref === item.thread_ref
              && request.binding_digest === item.request_digest
              && digestValue(request.request_key) === item.request_key_digest)
            && prior.host_observations.some((terminal) =>
              (terminal.kind === "turn-completion-observed" || terminal.kind === "turn-history-verified")
              && terminal.thread_ref === item.thread_ref && terminal.turn_ref === item.turn_ref
              && terminal.request_key_digest === item.request_key_digest
              && terminal.request_digest === item.request_digest
              && ["completed", "failed", "interrupted"].includes(terminal.turn_status)));
          if (resolvedIndex < 0) throw new Error("gateway.session-store-host-observation-limit");
          prior.host_observations.splice(resolvedIndex, 1);
        }
        prior.host_observations.push(observation);
      }
    }
    else if (event.event_kind === "history-audit-started") {
      const audit = event.content?.audit;
      if (!isRecord(event.content) || Object.keys(event.content).length !== 1
        || !isRecord(audit) || Object.keys(audit).sort().join(",") !== "audit_ref,thread_ref"
        || !DIGEST_REF.test(audit.audit_ref ?? "") || !THREAD_REF.test(audit.thread_ref ?? "")
        || prior.status !== "active" || !prior.thread_refs.includes(audit.thread_ref)
        || ![...prior.requests.values()].some((request) => ["turn/start", "thread/compact/start"].includes(request.method)
          && ["complete", "outcome-unknown"].includes(request.status)
          && request.thread_ref === audit.thread_ref)
        || prior.pending_history_audits.has(audit.audit_ref)
        || prior.pending_history_audits.size >= MAX_PENDING_HISTORY_AUDITS_PER_CONSUMER) {
        throw new Error("gateway.session-store-history-audit-invalid");
      }
      prior.pending_history_audits.set(audit.audit_ref, audit);
    }
    else if (event.event_kind === "history-audit-completed") {
      const audit = event.content?.audit;
      if (!isRecord(event.content) || Object.keys(event.content).length !== 1
        || !isRecord(audit) || Object.keys(audit).sort().join(",") !== "audit_ref,thread_ref"
        || !DIGEST_REF.test(audit.audit_ref ?? "") || !THREAD_REF.test(audit.thread_ref ?? "")
        || prior.status !== "active"
        || prior.pending_history_audits.get(audit.audit_ref)?.thread_ref !== audit.thread_ref) {
        throw new Error("gateway.session-store-history-audit-invalid");
      }
      prior.pending_history_audits.delete(audit.audit_ref);
    }
    else if (event.event_kind === "delivery-enqueued") {
      const delivery = event.content.delivery;
      if (!isRecord(delivery) || !Number.isSafeInteger(delivery.sequence) || delivery.sequence !== prior.delivery_sequence + 1) throw new Error("gateway.session-store-delivery-sequence-invalid");
      if(prior.recovery_history_finish?.delivery_sequence===delivery.sequence) {
        const message=delivery.message;
        if(!isRecord(message) || message.jsonrpc!=='2.0' || !Object.hasOwn(message,'id')
          || Object.keys(message).sort().join(',')!=='id,jsonrpc,result'
          || digestValue(message.result)!==digestValue(prior.recovery_history_finish))
          throw Error('gateway.session-store-recovery-history-finish-delivery-invalid');
        prior.recovery_history_finish_delivery_digest=digestValue(delivery);
      }
      if(prior.recovery_history_release?.delivery_sequence===delivery.sequence) {
        const message=delivery.message;
        if(!isRecord(message) || message.jsonrpc!=='2.0' || !Object.hasOwn(message,'id')
          || Object.keys(message).sort().join(',')!=='id,jsonrpc,result' || digestValue(message.result)!==digestValue(prior.recovery_history_release))
          throw Error('gateway.session-store-recovery-history-release-delivery-invalid');
        prior.recovery_history_release_delivery_digest=digestValue(delivery);
      }
      prior.delivery_sequence = delivery.sequence;
      if (delivery.sequence > prior.acknowledged_through) prior.deliveries.set(delivery.sequence, delivery);
    }
    else if (event.event_kind === "delivery-acknowledged") {
      const through = event.content.through_sequence;
      if (!Number.isSafeInteger(through) || through < prior.acknowledged_through || through > prior.delivery_sequence) throw new Error("gateway.session-store-ack-sequence-invalid");
      prior.acknowledged_through = through;
      for (const deliverySequence of [...prior.deliveries.keys()]) if (deliverySequence <= through) prior.deliveries.delete(deliverySequence);
    }
    else if (event.event_kind === "dispatch-intent") {
      const content = event.content;
      const existing = prior.requests.get(content?.request_key);
      const reinitializing = content?.method === "initialize" && existing?.method === "initialize"
        && existing.status === "complete" && existing.binding_digest === content.binding_digest;
      if(content && Object.hasOwn(content,'native_dispatch_provenance')
        && (!nativeDispatchProvenanceMatches(content.native_dispatch_provenance,content,event.consumer_id,prior.backend_adapter_id,prior.lane)
          || content.native_dispatch_provenance.dispatch_ordinal!==1+Math.max(0,...[...prior.requests.values()]
            .map(request=>request.native_dispatch_provenance?.dispatch_ordinal??0))
          || content.native_dispatch_provenance.dispatch_sequence<=Math.max(0,...[...prior.requests.values()]
            .filter(request=>request.native_dispatch_provenance?.connection_epoch_digest===content.native_dispatch_provenance.connection_epoch_digest)
            .map(request=>request.native_dispatch_provenance.dispatch_sequence))))
        throw Error('gateway.session-store-native-dispatch-invalid');
      if (!nonEmptyString(content?.request_key) || !nonEmptyString(content.method)
        || !nonEmptyString(content.binding_digest)
        || (existing && !reinitializing)
        || (content.thread_ref !== undefined && content.thread_ref !== null
          && (typeof content.thread_ref !== "string" || !THREAD_REF.test(content.thread_ref)))
        || (content.client_message_id !== undefined && (content.method !== "turn/start"
          || !GATEWAY_CLIENT_MESSAGE_ID.test(content.client_message_id)
          || [...prior.requests.values()].some((request) => request.client_message_id === content.client_message_id)))) {
        throw new Error("gateway.session-store-dispatch-intent-invalid");
      }
      prior.requests.set(content.request_key, {...content, status: "outcome-unknown"});
    }
    else if (event.event_kind === "model-entry-verified") {
      const content = event.content;
      const request = prior.requests.get(content?.request_key);
      if (!isRecord(content) || Object.keys(content).sort().join(",") !== "forwarded_binding_digest,receipt,request_key"
        || request?.method !== "turn/start" || request.status !== "outcome-unknown"
        || request.model_entry_proof !== undefined
        || !validModelEntryProof({receipt: content.receipt,
          forwarded_binding_digest: content.forwarded_binding_digest}, request)) {
        throw new Error("gateway.session-store-model-entry-invalid");
      }
      prior.requests.set(content.request_key, {...request, model_entry_proof: {
        receipt: content.receipt, forwarded_binding_digest: content.forwarded_binding_digest}});
    }
    else if (event.event_kind === "thread-creation-accepted") {
      const acceptance = event.content;
      const request = prior.requests.get(acceptance?.request_key);
      if (!validThreadCreationAcceptance(acceptance) || request?.method !== "thread/start"
        || request.status !== "outcome-unknown" || request.creation_acceptance
        || request.binding_digest !== acceptance.request_digest
        || !prior.thread_refs.includes(`backend-thread:${digestValue(acceptance.thread_id)}`)) {
        throw new Error("gateway.session-store-creation-acceptance-invalid");
      }
      prior.requests.set(acceptance.request_key, {...request, creation_acceptance: acceptance});
    }
    else if (event.event_kind === "thread-creation-history-verified") {
      const history = event.content;
      const request = prior.requests.get(history?.request_key);
      if (!validThreadCreationHistory(history) || !["outcome-unknown", "recovered"].includes(request?.status)
        || request.method !== "thread/start" || !validThreadCreationAcceptance(request.creation_acceptance)
        || request.binding_digest !== history.request_digest || request.creation_history
        || request.creation_acceptance.thread_id !== history.thread_id
        || request.creation_acceptance.acceptance_digest !== history.acceptance_digest) {
        throw new Error("gateway.session-store-creation-history-invalid");
      }
      prior.requests.set(history.request_key, {...request, creation_history: history});
    }
    else if (event.event_kind === "dispatch-outcome") {
      // Provenance can originate only in the pre-dispatch intent, never in a
      // later acceptance/rejection outcome or an uploaded replacement seal.
      if(Object.hasOwn(event.content??{},'native_dispatch_provenance'))throw Error('gateway.session-store-native-dispatch-invalid');
      const anchored=prior.requests.get(event.content?.request_key);
      if(anchored?.native_dispatch_provenance && (!nativeDispatchProvenanceMatches(anchored.native_dispatch_provenance,
        {...anchored,...event.content},event.consumer_id,prior.backend_adapter_id,prior.lane)
        || ['method','binding_digest','thread_ref','client_message_id'].some(key=>Object.hasOwn(event.content,key)
          && event.content[key]!==anchored[key])))throw Error('gateway.session-store-native-dispatch-invalid');
      const request = prior.requests.get(event.content?.request_key);
      const queueRecovery = event.content?.response?.recovered_from_queue_observation_digest;
      if (queueRecovery !== undefined && (prior.backend_adapter_id !== "deepseek-harness-web/are-v1"
        || request?.status !== "outcome-unknown"
        || !dshQueueRecoveryResponseBound(request, event.content.response, prior.host_observations, prior.requests))) {
        throw new Error("gateway.session-store-dsh-queue-recovery-invalid");
      }
      const terminalRecovery = event.content?.response?.recovered_from_terminal_observation_digest;
      const recoveryRequestKey = request?.method === "dsh/web-cancel"
        ? request.target_request_key : request?.request_key;
      const recoveryRequestDigest = request?.method === "dsh/web-cancel"
        ? request.target_request_digest : request?.binding_digest;
      if (terminalRecovery !== undefined
        && (prior.backend_adapter_id !== "deepseek-harness-web/are-v1"
          || !["dsh/web-prompt", "dsh/web-cancel"].includes(request?.method)
          || request.status !== "outcome-unknown"
          || event.content.response.accepted !== true
          || Object.keys(event.content.response).sort().join(",")
            !== "accepted,recovered_from_terminal_observation_digest"
          || !prior.host_observations.some((observation) =>
            observation.kind === "dsh-turn-terminal-observed"
            && observation.observation_digest === terminalRecovery
            && observation.thread_ref === request.thread_ref
            && observation.request_digest === recoveryRequestDigest
            && observation.request_key_digest === digestValue(recoveryRequestKey)))) {
        throw new Error("gateway.session-store-dsh-prompt-recovery-invalid");
      }
      if (event.content?.pre_dispatch_rejection !== undefined
        && (event.content.pre_dispatch_rejection !== true || request?.method !== "turn/start"
          || request.status !== "outcome-unknown" || !isRecord(event.content.response?.error))) {
        throw new Error("gateway.session-store-pre-dispatch-invalid");
      }
      prior.requests.set(event.content.request_key, {...request, ...event.content, status: "complete"});
    }
    else if (event.event_kind === "thread-creation-recovered") {
      const recovery = event.content;
      const request = prior.requests.get(recovery?.request_key);
      if (!validThreadCreationRecovery(recovery) || request?.status !== "outcome-unknown"
        || request.method !== "thread/start" || request.binding_digest !== recovery.request_digest
        || request.creation_acceptance?.thread_id !== recovery.thread_id
        || request.creation_acceptance.acceptance_digest !== recovery.acceptance_digest
        || request.creation_history?.history_response_digest !== recovery.history_response_digest) {
        throw new Error("gateway.session-store-creation-recovery-invalid");
      }
      prior.requests.set(recovery.request_key, {...request, status: "recovered", recovery});
    }
    else if (event.event_kind === "dispatch-recovered") {
      const recovery = event.content;
      const request = prior.requests.get(recovery?.request_key);
      if (!validDispatchRecovery(recovery) || request?.status !== "outcome-unknown"
        || request.method !== "turn/start" || request.binding_digest !== recovery.request_digest
        || request.thread_ref !== recovery.thread_ref
        || !prior.host_observations.some((observation) => observation.kind === "turn-marker-observed"
          && observation.observation_digest === recovery.host_observation_digest
          && observation.thread_ref === recovery.thread_ref
          && observation.turn_ref === recovery.turn_ref
          && observation.turn_status === recovery.turn_status
          && observation.request_digest === recovery.request_digest
          && observation.request_key_digest === digestValue(recovery.request_key))) {
        throw new Error("gateway.session-store-dispatch-recovery-invalid");
      }
      prior.requests.set(recovery.request_key, {...request, status: "recovered", recovery});
    }
    else if (event.event_kind === "session-fault") {
      const fault = event.content?.fault;
      if (!isRecord(event.content) || Object.keys(event.content).length !== 1 || !validSessionFault(fault)
        || prior.status !== "active" || !prior.thread_refs.includes(fault.thread_ref)
        || ![...prior.requests.values()].some((request) => ["turn/start", "thread/compact/start"].includes(request.method)
          && request.thread_ref === fault.thread_ref && digestValue(request.request_key) === fault.request_key_digest)
        || !prior.host_observations.some((observation) => observation.observation_digest === fault.prior_observation_digest)) {
        throw new Error("gateway.session-store-fault-invalid");
      }
      prior.status = "faulted";
      prior.fault = fault;
    }
    else if (event.event_kind === "server-request-observed") prior.server_requests.set(String(event.content.request_id), {...event.content, status: "pending"});
    else if (event.event_kind === "server-response-intent") prior.server_requests.set(String(event.content.request_id), {...prior.server_requests.get(String(event.content.request_id)), ...event.content, status: "outcome-unknown"});
    else if (event.event_kind === "server-response-forwarded") prior.server_requests.set(String(event.content.request_id), {...prior.server_requests.get(String(event.content.request_id)), ...event.content, status: "forwarded"});
    else if (event.event_kind === "server-request-resolved") {
      const content = event.content;
      const request = isRecord(content) ? prior.server_requests.get(String(content.request_id)) : null;
      if (!isRecord(content) || Object.keys(content).sort().join(",") !== "request_id,resolution_digest,thread_ref"
        || !(nonEmptyString(content.request_id) || Number.isSafeInteger(content.request_id))
        || !THREAD_REF.test(content.thread_ref ?? "") || !DIGEST_REF.test(content.resolution_digest ?? "")
        || !request || request.thread_ref !== content.thread_ref
        || !["pending", "forwarded"].includes(request.status)) {
        throw new Error("gateway.session-store-server-resolution-invalid");
      }
      prior.server_requests.set(String(content.request_id), {...request,
        status: request.status === "forwarded" ? "resolved-forwarded" : "resolved-unanswered",
        resolution_digest: content.resolution_digest});
    }
    else if (event.event_kind === "session-expired") Object.assign(prior, {status: "expired", expiration: event.content.expiration});
    else if (event.event_kind === "session-closed") prior.status = "closed";
    sessions.set(event.consumer_id, prior);
  }
  return {sessions, sequence, head: previous};
}

function publicSession(value) {
  if (!value) return null;
  return freezeResult({...value, thread_refs: [...value.thread_refs].sort(), conversation_binding_events: [...value.conversation_binding_events], host_observations: [...value.host_observations], pending_history_audits: [...value.pending_history_audits.values()].sort((a, b) => a.audit_ref.localeCompare(b.audit_ref)), deliveries: [...value.deliveries.values()].sort((a, b) => a.sequence - b.sequence), requests: [...value.requests.values()].sort((a, b) => a.request_key.localeCompare(b.request_key)), server_requests: [...value.server_requests.values()].sort((a, b) => String(a.request_id).localeCompare(String(b.request_id))), authority_effect: "none"});
}

function inspectedSession(value) {
  const session = publicSession(value);
  const {conversation_binding_events: bindingEvents, ...publicFields} = session;
  return freezeResult({...publicFields, conversation_binding_event_count: bindingEvents.length,
    conversation_binding_head_digest: bindingEvents.at(-1)?.event_digest ?? null});
}

function createStore({storeId, initialRecords = [], appendRecord = () => {}, replaceRecords = () => {}, closeStore = () => {}, durability = "process-memory", maximumBytes = null,onWriteUncertain=()=>{},onMutationAttempt=()=>{}}) {
  if (!nonEmptyString(storeId)) throw new TypeError("A gateway session-store id is required.");
  const state = replay(initialRecords, storeId);
  let writeUncertain=false;
  // The replay state is constructor-private and replaced only by admitted
  // append/compaction. Retain at most ONE immutable public projection, never a
  // physical journal observation, decision or authority/currentness result.
  let sessionProjection = null;
  function currentSession(consumerId) {
    if (sessionProjection?.consumer_id === consumerId) return sessionProjection.value;
    const value = publicSession(state.sessions.get(consumerId));
    sessionProjection = value !== null && Buffer.byteLength(JSON.stringify(value)) <= 512 * 1024
      ? {consumer_id: consumerId, value} : null;
    return value;
  }
  function currentSessionDigest(consumerId) {
    const value = currentSession(consumerId);
    if (sessionProjection?.value === value) {
      if (!sessionProjection.digest) sessionProjection.digest = digestValue(value);
      return sessionProjection.digest;
    }
    return digestValue(value);
  }
  function absorbWriteFailure(error) {
    if(!knownNoWriteErrors.has(error)){writeUncertain=true;onWriteUncertain();}
  }
  function append(input) {
    onMutationAttempt();
    if(writeUncertain)return freezeResult({ok:false,reason_codes:['gateway.session-store-write-uncertain'],authority_effect:'none'});
    if(!isRecord(input))return freezeResult({ok:false,reason_codes:['gateway.session-store-event-invalid'],authority_effect:'none'});
    const {event_kind,consumer_id,content={}}=input;
    if (!nonEmptyString(event_kind) || !nonEmptyString(consumer_id) || !isRecord(content)) return freezeResult({ok: false, reason_codes: ["gateway.session-store-event-invalid"], authority_effect: "none"});
    const material = freezeResult({schema_version: GATEWAY_SESSION_EVENT_SCHEMA, store_id: storeId, sequence: state.sequence + 1, previous_event_digest: state.head, event_kind: event_kind.trim(), consumer_id: consumer_id.trim(), content, authority_effect: "none"});
    const event = freezeResult({...material, event_digest: digestValue(material)});
    let next;
    try { next = replay([event], storeId, state); } catch (error) {
      return freezeResult({ok: false, reason_codes: [error?.message?.startsWith("gateway.") ? error.message : "gateway.session-store-record-invalid"], authority_effect: "none"});
    }
    try { appendRecord(event); } catch (error) {
      absorbWriteFailure(error);
      const reason = typeof error?.message === "string" && error.message.startsWith("gateway.") ? error.message : `gateway.session-store-append-failed:${error?.code ?? error?.name ?? "Error"}`;
      return freezeResult({ok: false, reason_codes: [reason], authority_effect: "none"});
    }
    initialRecords.push(event);
    state.sessions = next.sessions;
    state.sequence = next.sequence;
    state.head = next.head;
    sessionProjection = null;
    return freezeResult({ok: true, event, authority_effect: "none"});
  }
  function compact() {
    onMutationAttempt();
    if(writeUncertain)return freezeResult({ok:false,reason_codes:['gateway.session-store-write-uncertain'],authority_effect:'none'});
    const records = [];
    let previous = null;
    for (const session of [...state.sessions.values()].sort((left, right) => left.consumer_id.localeCompare(right.consumer_id))) {
      const content = {session: publicSession(session)};
      const material = freezeResult({schema_version: GATEWAY_SESSION_EVENT_SCHEMA, store_id: storeId, sequence: records.length + 1, previous_event_digest: previous, event_kind: "session-checkpoint", consumer_id: session.consumer_id, content, authority_effect: "none"});
      const event = freezeResult({...material, event_digest: digestValue(material)});
      records.push(event);
      previous = event.event_digest;
    }
    let next;
    try {next=replay(records,storeId);}catch(error){
      return freezeResult({ok:false,reason_codes:[error?.message?.startsWith('gateway.')?error.message:
        'gateway.session-store-compaction-candidate-invalid'],authority_effect:'none'});
    }
    try { replaceRecords(records); } catch (error) {
      absorbWriteFailure(error);
      return freezeResult({ok: false, reason_codes: [`gateway.session-store-compaction-failed:${error?.code ?? error?.name ?? "Error"}`], authority_effect: "none"});
    }
    initialRecords.splice(0, initialRecords.length, ...records);
    state.sessions = next.sessions; state.sequence = next.sequence; state.head = next.head;
    sessionProjection = null;
    return freezeResult({ok: true, event_count: state.sequence, session_count: state.sessions.size, authority_effect: "none"});
  }
  const store = Object.freeze({
    append,
    compact,
    getSession: currentSession,
    hasFaultedSession: () => {
      for (const session of state.sessions.values()) if (session.status === "faulted") return true;
      return false;
    },
    hasIncompleteHistoryAudit: () => {
      for (const session of state.sessions.values()) if (session.pending_history_audits.size > 0) return true;
      return false;
    },
    hasRecoveryHistoryHold: () => {
      for(const session of state.sessions.values())if(session.recovery_history_hold)return true;
      return false;
    },
    hasWriteUncertainty:()=>writeUncertain,
    inspect: () => freezeResult({schema_version: GATEWAY_SESSION_INDEX_SCHEMA, store_id: storeId, durability, maximum_bytes: maximumBytes, ...(writeUncertain?{write_uncertain:true}:{}), event_count: state.sequence, head_event_digest: state.head, sessions: [...state.sessions.values()].map(inspectedSession).sort((a, b) => a.consumer_id.localeCompare(b.consumer_id)), authority_effect: "none"}),
    close: () => {sessionProjection = null; return closeStore();},
  });
  sessionDigestReaders.set(store, currentSessionDigest);
  return store;
}

export function createMemoryGatewaySessionStore({store_id = "are-gateway-sessions:memory"} = {}) {
  return createStore({storeId: store_id});
}

function readBoundedGatewayJournal(path, maximumBytes) {
  const descriptor = openSync(path, 'r');
  try {
    const before = fstatSync(descriptor);
    if (!before.isFile()) throw new Error('gateway.session-store-file-type-invalid');
    if (before.size > maximumBytes) throw new Error('gateway.session-store-byte-limit');
    if (!Number.isSafeInteger(before.size) || before.size < 0)
      throw new Error('gateway.session-store-read-changed');
    // Allocation is bounded by the already configured journal ceiling. Use
    // finite reads on the same descriptor, including legal partial reads.
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(descriptor, bytes, offset, Math.min(64 * 1024, bytes.length - offset), offset);
      if (count === 0) throw new Error('gateway.session-store-read-changed');
      offset += count;
    }
    const extra = readSync(descriptor, Buffer.alloc(1), 0, 1, offset);
    const after = fstatSync(descriptor);
    if (after.size > maximumBytes || extra !== 0 && offset >= maximumBytes)
      throw new Error('gateway.session-store-byte-limit');
    if (extra !== 0 || after.size !== before.size
      || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs)
      throw new Error('gateway.session-store-read-changed');
    return bytes.toString('utf8');
  } finally { closeSync(descriptor); }
}

export function createFileGatewaySessionStore({path, store_id = "are-gateway-sessions:file", maximum_bytes = 16 * 1024 * 1024,write_observer=null,held_recovery_clock=()=>performance.now()} = {}) {
  if (!nonEmptyString(path)) throw new TypeError("A gateway session-store path is required.");
  if (!Number.isSafeInteger(maximum_bytes) || maximum_bytes < 1024) throw new TypeError("gateway session-store maximum_bytes must be at least 1024.");
  if(write_observer!==null && typeof write_observer!=='function')throw TypeError('gateway.session-store-write-observer-invalid');
  if(typeof held_recovery_clock!=='function')throw TypeError('gateway.held-recovery-journal-clock-invalid');
  mkdirSync(dirname(path), {recursive: true});
  const lockPath = `${path}.writer.lock`;
  const {descriptor: lock, record: lockRecord} = acquireWriterLock(lockPath, path);
  let records = [];
  try {
    if (existsSync(path)) {
      const source = readBoundedGatewayJournal(path, maximum_bytes);
      if (source.length > 0 && !source.endsWith("\n")) throw new Error("gateway.session-store-torn-tail");
      records = source.split("\n").filter(Boolean).map((line) => JSON.parse(line));
    }
    replay(records, store_id);
  } catch (error) {
    closeSync(lock);
    unlinkSync(lockPath);
    throw error;
  }
  let closed = false,heldCapture=null,heldRevision=0;
  const invalidateHeld=()=>{heldCapture?.close();heldCapture=null;heldRevision=Number.isSafeInteger(heldRevision) && heldRevision<Number.MAX_SAFE_INTEGER?heldRevision+1:null;};
  const storePath=resolve(path);
  const store=createStore({
    storeId: store_id,
    initialRecords: records,
    durability: process.platform === "win32" ? "append-only-file-fsync/windows-directory-flush-unverified" : "append-only-file-fsync",
    maximumBytes: maximum_bytes,
    onWriteUncertain:()=>openFileJournalOwners.delete(store),
    onMutationAttempt:invalidateHeld,
    appendRecord(event) {
      if (closed) throw noWriteError("gateway.session-store-closed");
      const line = `${JSON.stringify(event)}\n`;
      const currentBytes = existsSync(path) ? statSync(path).size : 0;
      if (currentBytes + Buffer.byteLength(line) > maximum_bytes) throw noWriteError("gateway.session-store-byte-limit");
      appendFileSync(path, line, {encoding: "utf8", mode: 0o600});
      write_observer?.(freezeResult({phase:'after-append',event_digest:event.event_digest,event_kind:event.event_kind}));
      const fd = openSync(path, process.platform === "win32" ? "r+" : "r");
      try { fsyncSync(fd); } finally { closeSync(fd); }
    },
    replaceRecords(nextRecords) {
      if (closed) throw noWriteError("gateway.session-store-closed");
      const bytes = nextRecords.map((event) => JSON.stringify(event)).join("\n") + (nextRecords.length ? "\n" : "");
      if (Buffer.byteLength(bytes) > maximum_bytes) throw noWriteError("gateway.session-store-byte-limit");
      const temporary = `${path}.${process.pid}.${randomUUID()}.compact.tmp`;
      writeFileSync(temporary, bytes, {encoding: "utf8", mode: 0o600, flag: "wx"});
      chmodSync(temporary, 0o600);
      const temporaryFd = openSync(temporary, process.platform === "win32" ? "r+" : "r");
      try { fsyncSync(temporaryFd); } finally { closeSync(temporaryFd); }
      renameSync(temporary, path);
      write_observer?.(freezeResult({phase:'after-rename',event_count:nextRecords.length}));
      if (process.platform !== "win32") {
        const directoryFd = openSync(dirname(path), "r");
        try { fsyncSync(directoryFd); } finally { closeSync(directoryFd); }
      }
    },
    closeStore() {
      invalidateHeld();
      if (closed) return freezeResult({ok: true, already_closed: true, authority_effect: "none"});
      if (readWriterLock(lockPath, path).lock_digest !== lockRecord.lock_digest) throw new Error("gateway.session-store-writer-lock-owner-mismatch");
      closed = true;
      openFileJournalOwners.delete(store);
      closeSync(lock);
      unlinkSync(lockPath);
      return freezeResult({ok: true, authority_effect: "none"});
    },
  });
  openFileJournalOwners.add(store);
  heldJournalReaders.set(store,consumerId=>{
    if(process.platform!=='linux' || closed || store.hasWriteUncertainty() || heldRevision===null
      || typeof consumerId!=='string' || consumerId.length===0 || consumerId!==consumerId.trim() || Buffer.byteLength(consumerId)>256
      || resolve(path)!==storePath || !isOpenDurableHistoryJournal(store))throw Error('gateway.held-recovery-journal-unavailable');
    invalidateHeld();
    const revision=heldRevision,start=held_recovery_clock(),deadline=start+30000;
    let lastClock=start,cap,retired=false,parentFD,rootFD,lockFD;
    const fenceClock=()=>{const n=held_recovery_clock();if(!Number.isFinite(n) || !Number.isFinite(deadline) || n<lastClock || n>=deadline)
      throw Error('gateway.held-recovery-journal-deadline');lastClock=n;};
    const close=()=>{if(retired)return;retired=true;if(cap)heldJournalCaptures.delete(cap);if(heldCapture===cap)heldCapture=null;
      for(const fd of [parentFD,rootFD,lockFD])if(fd!==undefined)closeSync(fd);parentFD=rootFD=lockFD=undefined;};
    const fileIdentity=s=>digestValue(Object.fromEntries(['dev','ino','mode','uid','nlink','size','mtimeNs','ctimeNs'].map(k=>[k,String(s[k])])));
    const directoryIdentity=s=>digestValue(Object.fromEntries(['dev','ino','mode','uid'].map(k=>[k,String(s[k])])));
    const ownedFile=s=>s.isFile() && s.uid===BigInt(process.getuid()) && s.nlink===1n && (Number(s.mode)&0o077)===0;
    function readOwned(fd,named,limit) {
      fenceClock();const before=fstatSync(fd,{bigint:true}),size=Number(before.size);
      if(!ownedFile(before) || before.size>BigInt(limit) || !Number.isSafeInteger(size))throw Error('gateway.held-recovery-journal-file-unverified');
      const bytes=Buffer.alloc(size);let offset=0;
      while(offset<size){const n=readSync(fd,bytes,offset,Math.min(4096,size-offset),offset);if(n===0)throw Error('gateway.held-recovery-journal-read-changed');offset+=n;fenceClock();}
      const eof=readSync(fd,Buffer.alloc(1),0,1,offset),after=fstatSync(fd,{bigint:true}),namedStat=lstatSync(named,{bigint:true});
      if(eof!==0 || !ownedFile(namedStat) || fileIdentity(before)!==fileIdentity(after) || fileIdentity(after)!==fileIdentity(namedStat))
        throw Error('gateway.held-recovery-journal-read-changed');fenceClock();return {bytes,identity:fileIdentity(after)};
    }
    try {
      fenceClock();const parent=dirname(storePath),birth=backendProcessBirthRef(process.pid);
      if(!DIGEST_REF.test(birth??'') || realpathSync(parent)!==parent)throw Error('gateway.held-recovery-journal-parent-unverified');
      parentFD=openSync(parent,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
      const directory=fstatSync(parentFD,{bigint:true}),directoryDigest=directoryIdentity(directory);
      if(!directory.isDirectory() || directory.uid!==BigInt(process.getuid()) || (Number(directory.mode)&0o077)!==0)
        throw Error('gateway.held-recovery-journal-parent-unverified');
      rootFD=openSync(storePath,constants.O_RDONLY|constants.O_NOFOLLOW);lockFD=openSync(lockPath,constants.O_RDONLY|constants.O_NOFOLLOW);
      const root=readOwned(rootFD,storePath,maximum_bytes),marker=readOwned(lockFD,lockPath,16384),writableLock=fstatSync(lock,{bigint:true});
      const writerFlags=()=>{const info=readFileSync(`/proc/${process.pid}/fdinfo/${lock}`,'utf8');
        const flags=/^flags:\s+([0-7]+)$/m.exec(info)?.[1],mode=flags?(parseInt(flags,8)&3):null;
        if(Buffer.byteLength(info)>4096 || ![constants.O_WRONLY,constants.O_RDWR].includes(mode))throw Error('gateway.held-recovery-journal-writer-unverified');return flags;};
      const flags=writerFlags();
      if(marker.identity!==fileIdentity(writableLock) || digestValue(JSON.parse(marker.bytes))!==digestValue(lockRecord))
        throw Error('gateway.held-recovery-journal-lock-unverified');
      const source=root.bytes.toString('utf8');
      if(!source.endsWith('\n'))throw Error('gateway.session-store-torn-tail');
      const memory = store.getSession(consumerId);
      let actual;
      // All records are constructor-private: initial full replay or known
      // validated append/compaction. Compare EVERY current physical byte to
      // their exact writer encoding, not a timestamp, digest label or receipt.
      // Identical owned bytes need no second parse/replay of unchanged history.
      // Noncanonical legacy formatting retains the original full verification.
      let knownSource = '';
      const fixedEncoding = JSON.stringify === recordSerializer
        && Array.prototype[Symbol.iterator] === recordArrayIterator
        && !Object.getOwnPropertyDescriptor(Object.prototype, 'toJSON')
        && !Object.getOwnPropertyDescriptor(Array.prototype, 'toJSON');
      if (fixedEncoding) for (const record of records) knownSource += recordSerializer(record) + '\n';
      if (fixedEncoding && source === knownSource) actual = memory;
      else {
        const physicalRecords=source.split('\n').filter(Boolean).map(line=>JSON.parse(line));
        const physical=replay(physicalRecords,store_id); actual=publicSession(physical.sessions.get(consumerId));
        if(digestValue(physicalRecords)!==digestValue(records) || digestValue(actual)!==digestValue(memory))
          throw Error('gateway.held-recovery-journal-memory-drift');
      }
      if (!actual) throw Error('gateway.held-recovery-journal-memory-drift');
      const evidence=materializeHeldRecoveryJournalEvidence(actual,{store_id,journal_digest:digestValue(source),journal_identity_digest:root.identity,
        journal_owner_digest:digestValue({birth,process_id:process.pid,lock_digest:lockRecord.lock_digest,directory:directoryDigest}),journal_revision:revision});
      const retainedBytes=2*root.bytes.length+2*Buffer.byteLength(JSON.stringify(actual))+2*marker.bytes.length+4096;
      if(retainedBytes>maximum_bytes)throw Error('gateway.held-recovery-journal-retained-byte-limit');
      const assertCurrent=()=>{
        fenceClock();if(retired || closed || heldCapture!==cap || revision!==heldRevision || !isOpenDurableHistoryJournal(store)
          || store.hasWriteUncertainty() || resolve(path)!==storePath || backendProcessBirthRef(process.pid)!==birth || existsSync(lockPath+'.recovery.lock'))
          throw Error('gateway.held-recovery-journal-stale');
        if(realpathSync(parent)!==parent || directoryIdentity(lstatSync(parent,{bigint:true}))!==directoryDigest
          || directoryIdentity(fstatSync(parentFD,{bigint:true}))!==directoryDigest)throw Error('gateway.held-recovery-journal-parent-unverified');
        const namedLock=readOwned(lockFD,lockPath,16384),current=readOwned(rootFD,storePath,maximum_bytes);
        if(namedLock.identity!==marker.identity || !namedLock.bytes.equals(marker.bytes) || fileIdentity(fstatSync(lock,{bigint:true}))!==marker.identity
          || writerFlags()!==flags || current.identity!==root.identity || !current.bytes.equals(root.bytes)
          || sessionDigestReaders.get(store)(consumerId)!==evidence.session_digest)
          throw Error('gateway.held-recovery-journal-stale');fenceClock();return true;
      };
      const safe=fn=>{try{return fn();}catch(error){close();throw error;}};
      cap=Object.freeze({evidence,retained_bytes:retainedBytes,
        assert_current:()=>safe(assertCurrent),read_session:()=>safe(()=>{assertCurrent();return actual;}),close});
      heldCapture=cap;heldJournalCaptures.set(cap,store);cap.assert_current();return cap;
    }catch(error){close();throw error;}
  });
  return store;
}
import {validHeldNormalAdmissionIntent, validHeldNormalAdmissionCommit} from './held-normal-admission.mjs';
