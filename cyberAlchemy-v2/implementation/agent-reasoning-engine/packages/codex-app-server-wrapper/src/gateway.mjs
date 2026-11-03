import {randomBytes, randomUUID, timingSafeEqual} from "node:crypto";
import {chmodSync, existsSync, lstatSync, realpathSync, statSync, unlinkSync} from "node:fs";
import {createServer} from "node:net";
import {hostname} from "node:os";
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {performance} from 'node:perf_hooks';

import {createCodexGatewayBackendAdapter, gatewayBackendCapabilities, spawnGatewayBackend, validateGatewayBackendAdapter} from "./backend-adapter.mjs";
import {backendProcessBirthRef, backendProcessBirthSupported, classifyBackendProcessIdentity} from "./backend-process-birth.mjs";
import {projectAdapterObservation} from "./adapter-observation.mjs";
import {readProviderHandoffObservation} from './provider-handoff-observation.mjs';
import {validProviderLifetimeObservation, unavailableProviderLifetimeObservation} from './provider-lifetime-observation.mjs';
import {validManagedCompanionObservation, unavailableManagedCompanionObservation} from './managed-companion-observation.mjs';
import {projectGatewayThreadObservation} from "./thread-observation.mjs";
import {projectGatewayDecisionObservation} from "./decision-observation.mjs";
import {digestValue, freezeResult, isRecord, nonEmptyString, deepFreeze,
  createFrozenJsonDigestMemo,FROZEN_JSON_DIGEST_MEMO_BYTES,FROZEN_JSON_DIGEST_WORKING_BYTES} from "./canonical.mjs";
import {closedNativeResponseEnvelope} from './native-response-envelope.mjs';

// Diagnostic correlation only: never include values, arbitrary method names
// or caller-supplied field names. Shared by actual normal and held ingress.
function recoveryIngressSummary(message, server) {
  const m=isRecord(message)?message:{};
  const known=['mcpServer/startupStatus/updated','thread/status/changed',
    'account/rateLimits/updated','thread/started','error','warning'];
  return freezeResult({direction:server?'server':'client',
    kind:typeof m.method==='string'?'method':Object.hasOwn(m,'id')?'response':'other',
    method:known.includes(m.method)?m.method:null,
    version:m.jsonrpc==='2.0'?'2.0':Object.hasOwn(m,'jsonrpc')?'other':'omitted',
    fields:Object.keys(m).slice(0,8).map(key=>['id','result','error','jsonrpc','method','params',
      'schema_version','through_sequence'].includes(key)?key:'other'),authority_effect:'none'});
}
import {createGatewayBackedConversationBindingContract} from "./conversation-binding-contract.mjs";
import {createFileGatewaySessionStore, createMemoryGatewaySessionStore, GATEWAY_SESSION_FAULT_SCHEMA,
  isOpenDurableHistoryJournal,captureHeldRecoveryHistory,isHeldRecoveryJournalOwnedBy} from "./gateway-session-store.mjs";
import {heldQuarantineIntent,heldQuarantineProcess,heldQuarantineStop,validQuarantineProcessIdentity,MAX_HELD_QUARANTINES}
  from './held-quarantine-contract.mjs';
import {createAppServerRpcClient} from './rpc-client.mjs';
import {connectGatewayRpcTransport} from './gateway-client.mjs';
import {isHeldQuarantinePrivateOwnedBy, isHeldReconnectOperationOwnedBy,
  privateRootWriteOperationInputs} from './windows-client-recovery-state.mjs';
import {materializePrivateRootWriteIntent, materializePrivateRootWriteKnown} from './private-root-write-history.mjs';
import {materializePrivateRootFrontier} from './private-root-frontier.mjs';
import {readCompleteNativeHistory, validRecoveryHistoryReadRequest} from './native-history-reader.mjs';
import {isKnownEmptyThreadRetention,isKnownEmptyThreadResume,validEmptyThreadResumeParams,EMPTY_THREAD_NAME} from './empty-thread-retention.mjs';
import {materializeRecoveredEmptyReadiness} from './recovered-empty-readiness.mjs';
import {validTerminalThreadResumeParams,isKnownTerminalThreadResume,verifyTerminalResumeHistory} from './terminal-thread-resume.mjs';
import {isKnownTerminalTurnInterrupt} from './terminal-turn-interrupt.mjs';
import {OWNED_NATIVE_REFUSAL_CODES} from './owned-native-refusal-codes.mjs';

const ownedCurrentFailures = new WeakMap(), ownedCurrentRefusals = new Set(OWNED_NATIVE_REFUSAL_CODES);
// Read-only exact constructor identity lookup. No uploaded observation registrar.
export const inspectOwnedGatewayCurrentFailure = identity => identity !== null && typeof identity === 'object'
  ? ownedCurrentFailures.get(identity) ?? null : null;

const privateRootJournalGateways = new WeakMap(), privateRootJournalWrites = new WeakMap();
const privateRootSessionControllers = new WeakMap();
export const isPrivateRootJournalGateway = gateway => privateRootJournalGateways.has(gateway);
export function beginPrivateRootJournalWrite(gateway, operation) {
  const owner = privateRootJournalGateways.get(gateway);
  if (!owner || privateRootJournalWrites.has(operation)) throw Error('gateway.private-root-writer-unverified');
  const inputs = privateRootWriteOperationInputs(operation, gateway), session = owner.read(operation);
  const row = session.recovery_history_reconnects?.at(-1), previous = session.private_root_writes?.at(-1);
  const held = !!row?.admission?.commit;
  const anchor = held ? {kind: 'held-admitted', reservation_digest: session.recovery_history_hold.reservation_digest,
    settlement_digest: row.admission.commit.acknowledgement_digest,
    private_record_digest: row.commit.candidate_private_record_digest,
    private_commit_identity_digest: row.commit.private_commit_identity_digest,
    connection_epoch_digest: row.intent.connection_epoch_digest}
    : {kind: 'ordinary-release', reservation_digest: session.recovery_history_hold.reservation_digest,
      settlement_digest: session.recovery_history_release_acknowledgement.acknowledgement_digest,
      private_record_digest: session.recovery_history_hold.candidate_private_record_digest,
      private_commit_identity_digest: session.recovery_history_confirmation.private_commit_identity_digest,
      connection_epoch_digest: session.recovery_history_hold.connection_epoch_digest};
  if (inputs.known_cas_fsync || inputs.release_acknowledgement_digest !== anchor.settlement_digest
    || inputs.connection_epoch_digest !== anchor.connection_epoch_digest)
    throw Error('gateway.private-root-writer-anchor-unverified');
  const intent = materializePrivateRootWriteIntent({schema_version: 'are.private-root-write-intent/v1',
    consumer_id: inputs.consumer_id, resume_token_digest: inputs.resume_token_digest, write_id: digestValue(randomUUID()),
    sequence: (session.private_root_writes?.length ?? 0) + 1, anchor,
    previous_commit_digest: previous?.commit?.commit_digest ?? null,
    original_private_record_digest: inputs.original_private_record_digest,
    candidate_private_record_digest: inputs.candidate_private_record_digest,
    original_private_commit_identity_digest: inputs.original_private_commit_identity_digest,
    historical: true, admission: 'held', authority_effect: 'none'});
  // Record the one-way attempt BEFORE the actual durable append. Lost replies
  // and uncertain appends never permit retry under this operation's identity.
  privateRootJournalWrites.set(operation, {intent, committed: false});
  privateRootWriteOperationInputs(operation, gateway);
  owner.append(operation, 'private-root-write-intent', {intent});
  privateRootWriteOperationInputs(operation, gateway);
}
export function completePrivateRootJournalWrite(gateway, operation) {
  const owner = privateRootJournalGateways.get(gateway), attempt = privateRootJournalWrites.get(operation);
  if (!owner || !attempt || attempt.committed) throw Error('gateway.private-root-writer-unverified');
  const inputs = privateRootWriteOperationInputs(operation, gateway);
  const session = owner.read(operation);
  if (!inputs.known_cas_fsync || session.private_root_writes?.at(-1)?.intent.intent_digest !== attempt.intent.intent_digest
    || session.private_root_writes.at(-1).commit !== null)
    throw Error('gateway.private-root-writer-outcome-unverified');
  const commit = materializePrivateRootWriteKnown({schema_version: 'are.private-root-write-known/v1',
    intent_digest: attempt.intent.intent_digest, private_commit_identity_digest: inputs.private_commit_identity_digest,
    private_process_digest: inputs.private_process_digest, successful_private_cas: true, known_directory_fsync: true,
    historical: true, admission: 'held', authority_effect: 'none'}, attempt.intent);
  attempt.committed = true;
  owner.append(operation, 'private-root-write-known', {commit});
  privateRootWriteOperationInputs(operation, gateway);
  privateRootJournalWrites.delete(operation);
}
import {verifyCodexModelEntryReceipt} from "./model-entry-receipt.mjs";
import {materializePreparedPromptEvidence, validPreparedPromptQuery} from './prepared-prompt-evidence.mjs';
import {materializeNativeAcknowledgement} from './native-acknowledgement-contract.mjs';
import {preparedHookBytesForReceiptBytes} from './prepared-continuation-contract.mjs';
import {GATEWAY_COMPLETED_OBJECTIVE_GET, validCompletedObjectiveQuery, verifyCompletedObjectiveOrigin} from './completed-objective-origin.mjs';
import {GATEWAY_TURN_REJECTION_GET, validTurnRejectionQuery, materializeTurnRejectionProof} from './turn-rejection-proof.mjs';
import {materializeNativeDispatchProvenance,nativeDispatchProvenanceMatches} from './native-dispatch-provenance.mjs';
import {GATEWAY_TURN_REJECTION_HISTORY_GET,validTurnRejectionHistoryQuery,materializeTurnRejectionHistory}
  from './turn-rejection-history.mjs';
import {GATEWAY_NATIVE_TURN_HISTORY_GET,validNativeTurnHistoryQuery,materializeNativeTurnHistory}
  from './native-turn-history.mjs';
import {GATEWAY_RECOVERY_HISTORY_BATCH_GET,GATEWAY_RECOVERY_HISTORY_BATCH_CHECK,
  validRecoveryBatchQuery,validRecoveryBatchCheck,materializeRecoveryHistoryBatch} from './recovery-history-batch.mjs';
import {GATEWAY_RECOVERY_HISTORY_RESERVE,validRecoveryHistoryReservationQuery,
  materializeRecoveryHistoryReservation} from './recovery-history-reservation.mjs';
import {GATEWAY_RECOVERY_HISTORY_CONFIRM,validRecoveryHistoryConfirmationQuery,recoveryHistoryConfirmationQuery,
  materializeRecoveryHistoryConfirmation} from './recovery-history-confirmation.mjs';
import {isPrivateHistoryCommitObserver,isPrivateHistoryCommitCapture} from './private-history-commit-observer.mjs';
import {validPrivateHistoryWriterSuccess,privateWriterSuccessMatches} from './private-history-writer-success.mjs';
import {GATEWAY_RECOVERY_HISTORY_FINISH,GATEWAY_RECOVERY_HISTORY_FINISH_ACK_GET,materializeHistoryFinish,
  materializeHistoryFinishAck,historyFinishAckQuery,validHistoryFinishAckQuery} from './recovery-history-finish.mjs';
import {GATEWAY_RECOVERY_HISTORY_RELEASE,GATEWAY_RECOVERY_HISTORY_RELEASE_ACK_GET,validHistoryReleaseRequest,
  historyReleaseRequestMatches,materializeHistoryRelease,materializeHistoryReleaseAck,historyReleaseAckQuery,validHistoryReleaseAckQuery}
  from './recovery-history-release.mjs';
import {validRecoveredOwnerAdmission} from './recovered-owner-admission.mjs';
export {GATEWAY_TURN_REJECTION_GET} from './turn-rejection-proof.mjs';
import {isCodexAppServerWrapper} from "./wrapper.mjs";
import {createHeldHistoryJoin} from './held-history-join.mjs';
import {heldHistorySourceOwners} from './held-history-owner-capability.mjs';
import {materializeHeldReconnectBasis, completeOriginalHeldSettlement} from './held-reconnect-basis.mjs';
import {materializeHeldReconnectIntent, materializeHeldReconnectCommit, materializeHeldReconnectDelivery,
  validHeldReconnectReceiptRequest, materializeHeldReconnectAcknowledgement, validHeldReconnectRows,
  materializeHeldControllerAdoptionIntent, materializeHeldControllerAdoptionCommit} from './held-reconnect-transaction.mjs';
import {materializeHeldNormalAdmissionIntent, materializeHeldNormalAdmissionCommit} from './held-normal-admission.mjs';
import {resolveGatewayIpcPath} from "./local-ipc.mjs";
import {validHostedInputAttestationKey, verifyHostedInput} from "./hosted-input-attestation.mjs";
import {hostedMcpRelayCatalogPosture, hostedRestrictedMcpCatalogPosture} from "./hosted-mcp-catalog.mjs";
import {probeWindowsHostedCommandSandbox, restrictedHostConfigMatches, validateWindowsSandboxMode} from "./restricted-host-profile.mjs";
import {jsonLine, jsonRpcError, parseJsonLine} from "./protocol.mjs";
import {observeMarkedTurnInHostHistory, verifyAcceptedCompactionInHostHistory, verifyAcceptedTurnInHostHistory} from "./host-turn-reconciliation.mjs";
import {createCodexHostMethodPolicy} from "./host-method-policy.mjs";
import {verifyInstalledSuccessorExecutable} from "./installed-successor-executable.mjs";
import {validExpectedCodexVersion, verifyCodexBackendInitializeVersion, CONTROLLED_HOST_INITIALIZE_PARAMS} from "./host-backend-identity.mjs";
import {desktopHostGlobalNotificationPosture, isDesktopSidebandNotification} from "./desktop-host-protocol.mjs";

export const GATEWAY_CONNECT_SCHEMA = "are.codex-gateway-connect/v1";
export const GATEWAY_CONNECTED_SCHEMA = "are.codex-gateway-connected/v1";
const ownedQuarantines=new WeakMap(),ownedQuarantineReads=new WeakMap(),ownedQuarantineBindings=new WeakMap();
const ownedHeldHistoryBatches = new WeakMap();
export const isOwnedHeldHistoryBatch = value => ownedHeldHistoryBatches.has(value);
const ownedHeldReconnectBases = new WeakMap();
const heldReconnectInputs = new WeakMap(), ownedHeldReconnectCommits = new WeakMap();
const ownedHeldReconnectDeliveries = new WeakMap(), ownedHeldReconnectAcknowledgements = new WeakMap();
const heldBackendTransfers = new WeakMap(), heldSessionControllers = new WeakMap(), ownedHeldAdoptions = new WeakMap();
const ownedNormalPreparations = new WeakMap(), ownedNormalAdmissions = new WeakMap();
export const isNormalRecoveryPreparationOwnedBy = (cap, quarantine, state) =>
  ownedNormalPreparations.get(cap)?.quarantine === quarantine && ownedNormalPreparations.get(cap)?.state === state
  && ownedQuarantines.has(quarantine);
export const isNormalRecoveryAdmissionOwnedBy = (cap, quarantine, state) =>
  ownedNormalAdmissions.get(cap)?.quarantine === quarantine && ownedNormalAdmissions.get(cap)?.state === state
  && ownedQuarantines.has(quarantine);
export const isHeldRpcTransferOwnedBy = (token, quarantine, rpc) => {
  const transfer = heldBackendTransfers.get(token);
  return Boolean(transfer && transfer.quarantine === quarantine && transfer.rpc === rpc && !transfer.consumed && ownedQuarantines.has(quarantine));
};
export const isHeldControllerAdoptionOwnedBy = (value, quarantine, state) => {
  const owned = ownedHeldAdoptions.get(value);
  return owned?.quarantine === quarantine && owned?.state === state && ownedQuarantines.has(quarantine)
    && heldSessionControllers.has(owned.session);
};
export const isHeldControllerAdoptionForWrapper = (value, wrapper) => {
  const owned = ownedHeldAdoptions.get(value);
  return Boolean(owned && ownedQuarantines.has(owned.quarantine)
    && heldSessionControllers.get(owned.session)?.wrapper === wrapper);
};
function reconnectCapabilityOwnedBy(registry, value, quarantine, state) {
  const owned = registry.get(value);
  return owned?.quarantine === quarantine && owned?.state === state && ownedQuarantines.has(quarantine);
}
export const isHeldReconnectDeliveryOwnedBy = (value, quarantine, state) =>
  reconnectCapabilityOwnedBy(ownedHeldReconnectDeliveries, value, quarantine, state);
export const isHeldReconnectAcknowledgementOwnedBy = (value, quarantine, state) =>
  reconnectCapabilityOwnedBy(ownedHeldReconnectAcknowledgements, value, quarantine, state);
export const isHeldReconnectBasisOwnedBy = (value, quarantine) => ownedHeldReconnectBases.get(value) === quarantine
  && ownedQuarantines.has(quarantine);
export function heldReconnectBasisInputs(value, quarantine, state) {
  const owned = heldReconnectInputs.get(value);
  if (!isHeldReconnectBasisOwnedBy(value, quarantine) || owned?.state !== state)
    throw Error('gateway.held-reconnect-basis-owner-unverified');
  value.assert_current(); return Object.freeze({batch: owned.batch});
}
export const isHeldReconnectCommitOwnedBy = (value, quarantine, state) => {
  const owned = ownedHeldReconnectCommits.get(value);
  return owned?.quarantine === quarantine && owned?.state === state && ownedQuarantines.has(quarantine);
};
export const isOwnedHeldQuarantine=v=>ownedQuarantines.has(v);
export const isHeldQuarantineOwnedBy=(v,gateway)=>ownedQuarantines.has(v) && ownedQuarantines.get(v)===gateway;
export const isOwnedHeldQuarantineRead=v=>ownedQuarantineReads.has(v);
export const isHeldQuarantineBindingOwnedBy=(capture,quarantine)=>ownedQuarantineBindings.has(capture)
  && ownedQuarantineBindings.get(capture)===quarantine && ownedQuarantines.has(quarantine);
export const GATEWAY_DELIVERY_SCHEMA = "are.codex-gateway-delivery/v1";
export const GATEWAY_ACK_SCHEMA = "are.codex-gateway-ack/v1";
export const GATEWAY_REQUEST_META_KEY = "_are_gateway";
export const GATEWAY_TURN_RECOVERY_GET = "cyberalchemy/gateway/turnRecovery/get";
export const GATEWAY_TURN_RECOVERY_CONFIRM = "cyberalchemy/gateway/turnRecovery/confirm";
export const GATEWAY_TURN_RECOVERY_SCHEMA = "are.gateway-turn-recovery/v1";
export const GATEWAY_STEER_OUTCOME_GET = "cyberalchemy/gateway/steerOutcome/get";
export const GATEWAY_STEER_OUTCOME_SCHEMA = "are.gateway-steer-outcome/v1";
export const GATEWAY_THREAD_CREATION_RECOVERY_GET = "cyberalchemy/gateway/threadCreationRecovery/get";
export const GATEWAY_THREAD_CREATION_RECOVERY_CONFIRM = "cyberalchemy/gateway/threadCreationRecovery/confirm";
export const GATEWAY_THREAD_CREATION_RECOVERY_SCHEMA = "are.gateway-thread-creation-recovery/v1";
export const GATEWAY_OWNED_RUNTIME_GET = "cyberalchemy/gateway/ownedRuntime/get";
export const GATEWAY_PREPARED_PROMPT_GET = 'cyberalchemy/gateway/preparedPrompt/get';
export const GATEWAY_NATIVE_ACKNOWLEDGEMENT_GET = 'cyberalchemy/gateway/nativeAcknowledgement/get';
export const GATEWAY_CONNECTION_EPOCH_GET = 'cyberalchemy/gateway/connectionEpoch/get';
export const GATEWAY_OWNED_RUNTIME_SCHEMA = "are.gateway-owned-runtime/v1";
export const GATEWAY_OWNED_RECOVERY_RUNTIME_SCHEMA = "are.gateway-owned-recovery-runtime/v1";
export const ACKNOWLEDGED_CONTINUITY_MODE = "acknowledged-v1";
export const GATEWAY_SESSION_EXPIRATION_SCHEMA = "are.codex-session-expiration/v1";
export const ADAPTER_OBSERVATION_REQUEST_SCHEMA = "are.adapter-observation-request/v1";
export const ADAPTER_OBSERVATION_RESPONSE_SCHEMA = "are.adapter-observation-response/v1";
export const THREAD_OBSERVATION_REQUEST_SCHEMA = "are.gateway-thread-observation-request/v1";
export const THREAD_OBSERVATION_RESPONSE_SCHEMA = "are.gateway-thread-observation-response/v1";
export const DECISION_OBSERVATION_REQUEST_SCHEMA = "are.gateway-decision-observation-request/v1";
export const DECISION_OBSERVATION_RESPONSE_SCHEMA = "are.gateway-decision-observation-response/v1";
const LANES = new Set(["plan-bound", "interaction-bound"]);
const READ_ONLY_THREAD_METHODS = new Set(["model/list", "thread/read", "thread/list", "thread/loaded/list", "thread/turns/list", "thread/items/list", "thread/goal/get", "thread/backgroundTerminals/list", "mcpServerStatus/list", "cyberalchemy/hostedEffect/assess"]);
const CODEX_UNSCOPED_THREAD_READS = new Set(["thread/list", "thread/loaded/list"]);
const CODEX_SCOPED_THREAD_METHODS = new Set([
  "thread/read", "thread/turns/list", "thread/items/list", "thread/goal/get", "thread/backgroundTerminals/list",
  "mcpServerStatus/list",
  "thread/resume", "thread/fork", "thread/name/set", "thread/compact/start",
  "turn/start", "turn/steer", "turn/interrupt",
  "cyberalchemy/continuation/registerPlan", "cyberalchemy/continuation/registerInteraction",
  "cyberalchemy/intent/get", "cyberalchemy/intent/project", "cyberalchemy/intent/control",
  "cyberalchemy/hostedEffect/assess", "cyberalchemy/hostedEffect/execute",
  "cyberalchemy/learning/submitFeedback",
  "cyberalchemy/learning/applyPendingFeedback",
  "cyberalchemy/learning/dismissPendingFeedback",
  "cyberalchemy/learning/pendingFeedback/list",
  "cyberalchemy/learning/lessons/list",
]);
const THREAD_CREATION_METHODS = new Set(["thread/start", "thread/fork"]);
const TURN_WRITER_METHODS = new Set(["turn/start", "turn/steer", "turn/interrupt", "review/start"]);
const MODEL_ENTRY_METHODS = new Set(["turn/start", "turn/steer", "review/start", "thread/compact/start"]);
const BINDING_ADMISSION_REASONS = new Set(["binding.gateway-session-not-active", "binding.unowned",
  "binding.host-assertion-invalid", "binding.host-identity-mismatch", "binding.store-drift",
  "binding.generation-mismatch", "binding.not-active", "binding.expired",
  "binding.disconnected-recovery-unavailable","binding.disconnected-recovery-unverified","binding.disconnected-recovery-stale",
  "binding.handover-identity-mismatch","binding.handover-unverified","binding.handover-stale","binding.persistence-indeterminate"]);
const GENERATED_REQUEST_PREFIX = "are-generated:";
const MCP_RELAY_CATALOG_TTL_MS = 15_000;
const MAX_MCP_RELAY_CHECKS_PER_SESSION = 256;

// Pure size/integrity check, not proof of an owner or authority. Production
// obtains bound only from its verified in-process wrapper for this candidate.
export function preparedNativeWirePosture(bound, receipt, candidate, forwarded) {
  const unavailable = () => freezeResult({ok:false,reason:'gateway.prepared-wire-owner-unverified',authority_effect:'none'});
  try {
    const keys = 'authority_effect,budget_bytes,hook_projection_bytes,mode,receipt_digest,schema_version,source_message_digest';
    if (!isRecord(bound) || Object.keys(bound).sort().join(',') !== keys || bound.schema_version !== 'are.prepared-wire-budget/v1'
      || bound.authority_effect !== 'none' || receipt?.source !== 'direct'
      || !verifyCodexModelEntryReceipt(receipt, {forwarded_message:candidate})
      || !Object.entries(receipt).every(([key,value]) => !key.endsWith('_digest')
        || key === 'plan_context_digest' && value === null || typeof value === 'string' && /^[a-f0-9]{64}$/.test(value))
      || typeof bound.source_message_digest !== 'string' || bound.source_message_digest !== digestValue(candidate)
      || typeof bound.receipt_digest !== 'string' || bound.receipt_digest !== receipt.receipt_digest
      || !Number.isSafeInteger(bound.budget_bytes) || bound.budget_bytes < 1 || bound.budget_bytes > 32768
      || !['acknowledged-initial','acknowledged-continuation'].includes(bound.mode)
      || bound.hook_projection_bytes !== preparedHookBytesForReceiptBytes(Buffer.byteLength(JSON.stringify(receipt), 'utf8'),
        {acknowledged:true,continuation:bound.mode === 'acknowledged-continuation'})
      || !isRecord(forwarded) || !isRecord(forwarded.params) || !nonEmptyString(forwarded.id)
      || !nonEmptyString(forwarded.params.clientUserMessageId)) return unavailable();
    const restored = {...forwarded,id:candidate.id,params:{...forwarded.params}};
    if (Object.hasOwn(candidate.params,'clientUserMessageId')) restored.params.clientUserMessageId = candidate.params.clientUserMessageId;
    else delete restored.params.clientUserMessageId;
    if (digestValue(restored) !== bound.source_message_digest) return unavailable();
    const counts = {budget_bytes:bound.budget_bytes,final_native_json_bytes:Buffer.byteLength(JSON.stringify(forwarded),'utf8'),
      hook_projection_bytes:bound.hook_projection_bytes};
    return freezeResult({ok:counts.final_native_json_bytes + counts.hook_projection_bytes <= counts.budget_bytes,
      reason:counts.final_native_json_bytes + counts.hook_projection_bytes <= counts.budget_bytes ? null : 'gateway.prepared-wire-budget-exceeded',
      ...counts,authority_effect:'none'});
  } catch {return unavailable();}
}

function verifiedModelEntryReceipts(actions, source) {
  const turns = actions.to_server.filter((message) => message.method === "turn/start");
  const receipts = actions.model_entry_receipts ?? [];
  if (turns.length > 1 || (turns.length === 1 && actions.to_server.length !== 1)
    || !Array.isArray(receipts) || receipts.length !== turns.length) return null;
  const byMessageDigest = new Map();
  for (const receipt of receipts) {
    if (receipt?.source !== source || !verifyCodexModelEntryReceipt(receipt)
      || byMessageDigest.has(receipt.forwarded_message_digest)) return null;
    byMessageDigest.set(receipt.forwarded_message_digest, receipt);
  }
  for (const turn of turns) {
    const digest = digestValue(turn);
    if (!verifyCodexModelEntryReceipt(byMessageDigest.get(digest), {forwarded_message: turn})) return null;
  }
  return byMessageDigest;
}

function backendProcessState(identity) {
  try {
    process.kill(identity.process_id, 0);
    return classifyBackendProcessIdentity(identity, "alive",
      identity.birth_ref ? backendProcessBirthRef(identity.process_id) : null);
  } catch (error) { return error?.code === "ESRCH" ? "missing" : "unknown"; }
}

function ownedBackendExited(child) {
  return child.exitCode != null || child.signalCode != null;
}

async function awaitOwnedBackendExit(child) {
  const waitWithin = (timeoutMs) => new Promise(resolveExit => {
    if (ownedBackendExited(child)) return resolveExit(true);
    let timer;
    const finish = (exited) => {
      clearTimeout(timer);
      child.off("exit", onExit);
      resolveExit(exited);
    };
    const onExit = () => finish(true);
    child.once("exit", onExit);
    timer = setTimeout(() => finish(false), timeoutMs);
  });
  if (await waitWithin(3000)) return;
  if (!ownedBackendExited(child)) child.kill("SIGKILL");
  if (!await waitWithin(3000)) throw new Error("gateway.backend-shutdown-unconfirmed");
}

function mutatesBackendThread(method) {
  return method === "cyberalchemy/hostedEffect/execute"
    || TURN_WRITER_METHODS.has(method) || (typeof method === "string" && method.startsWith("thread/")
    && !READ_ONLY_THREAD_METHODS.has(method));
}
export const gatewayMethodMutatesBackendThread = mutatesBackendThread;

function scopedThreadId(message) {
  return message?.method === "cyberalchemy/hostedEffect/execute"
    ? message?.params?.request?.thread_id : message?.params?.threadId;
}

function send(stream, value) {
  if (stream && !stream.destroyed) stream.write(jsonLine(value));
}

function validateHandshake(value) {
  if (!isRecord(value) || value.schema_version !== GATEWAY_CONNECT_SCHEMA || !nonEmptyString(value.consumer_id) || !LANES.has(value.lane)) {
    return {ok: false, reason: "gateway.handshake-invalid"};
  }
  if (value.consumer_id.length > 256) return {ok: false, reason: "gateway.consumer-id-too-long"};
  if (value.expected_backend_adapter_id !== undefined
    && (!nonEmptyString(value.expected_backend_adapter_id) || value.expected_backend_adapter_id.length > 256)) {
    return {ok: false, reason: "gateway.expected-backend-adapter-invalid"};
  }
  let continuity = null;
  if (value.continuity !== undefined) {
    if (!isRecord(value.continuity) || value.continuity.mode !== ACKNOWLEDGED_CONTINUITY_MODE) {
      return {ok: false, reason: "gateway.continuity-mode-invalid"};
    }
    if (value.continuity.resume_token !== undefined && (!nonEmptyString(value.continuity.resume_token) || value.continuity.resume_token.length > 256)) {
      return {ok: false, reason: "gateway.resume-token-invalid"};
    }
    const lastAcked = value.continuity.last_acked_sequence ?? 0;
    if (!Number.isSafeInteger(lastAcked) || lastAcked < 0) return {ok: false, reason: "gateway.ack-sequence-invalid"};
    const aliases = value.continuity.request_aliases ?? [];
    if (!Array.isArray(aliases) || aliases.length > 256 || aliases.some((alias) => !isRecord(alias) || !nonEmptyString(alias.request_key) || alias.request_key.length > 256 || alias.request_key.startsWith(GENERATED_REQUEST_PREFIX) || !Object.hasOwn(alias, "client_id"))) {
      return {ok: false, reason: "gateway.request-aliases-invalid"};
    }
    continuity = {mode: value.continuity.mode, resume_token: value.continuity.resume_token ?? null, last_acked_sequence: lastAcked, request_aliases: aliases};
  }
  return {ok: true, value: {consumer_id: value.consumer_id, lane: value.lane,
    expected_backend_adapter_id: value.expected_backend_adapter_id ?? null, continuity}};
}

function sameSecret(left, right) {
  if (!nonEmptyString(left) || !nonEmptyString(right)) return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function requestMetadata(message) {
  const metadata = message?.[GATEWAY_REQUEST_META_KEY];
  if (metadata === undefined) return {ok: true, request_key: null,
    hosted_input_attestation: null,recovered_owner_admission:null, message};
  if (!isRecord(metadata) || Object.keys(metadata).some((key) => !["request_key", "hosted_input_attestation","recovered_owner_admission"].includes(key))
    || (metadata.request_key === undefined && metadata.hosted_input_attestation === undefined && metadata.recovered_owner_admission===undefined)
    || metadata.recovered_owner_admission!==undefined && !validRecoveredOwnerAdmission(metadata.recovered_owner_admission)
    || (metadata.request_key !== undefined && (!nonEmptyString(metadata.request_key)
      || metadata.request_key.length > 256 || metadata.request_key.startsWith(GENERATED_REQUEST_PREFIX)))
    || (metadata.hosted_input_attestation !== undefined
      && (typeof metadata.hosted_input_attestation !== "string"
        || !/^[0-9a-f]{64}$/.test(metadata.hosted_input_attestation)))) {
    return {ok: false, reason: "gateway.request-key-invalid"};
  }
  const clean = {...message};
  delete clean[GATEWAY_REQUEST_META_KEY];
  return {ok: true, request_key: metadata.request_key ?? null,
    hosted_input_attestation: metadata.hosted_input_attestation ?? null,recovered_owner_admission:metadata.recovered_owner_admission??null, message: clean};
}

function removeSocketPath(path) {
  if (!existsSync(path)) return;
  const stat = lstatSync(path);
  if (!stat.isSocket()) throw new Error(`Gateway listen path exists and is not a socket: ${path}`);
  unlinkSync(path);
}

function createLineReader(stream, onLine, onOverflow, initial = "") {
  let buffer = initial;
  const onData = (chunk) => {
    buffer += chunk.toString("utf8");
    if (buffer.length > 1024 * 1024) {
      onOverflow();
      return;
    }
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (line.trim()) onLine(line);
    }
  };
  stream.on("data", onData);
  return () => stream.off("data", onData);
}

function createHeldControllerReader(stream, onLine, onFailure, assertCurrent) {
  let buffer = Buffer.alloc(0);
  const onData = bytes => {
    try {
      assertCurrent();
      if (buffer.length + bytes.length > 1024 * 1024) throw Error('gateway.held-controller-line-limit');
      buffer = Buffer.concat([buffer, bytes]); assertCurrent();
      let end;
      while ((end = buffer.indexOf(10)) >= 0) {
        const line = buffer.subarray(0, end); buffer = buffer.subarray(end + 1);
        if (!line.length) continue;
        const text = line.toString('utf8');
        if (!Buffer.from(text).equals(line)) throw Error('gateway.held-controller-invalid-utf8');
        onLine(text);
      }
    } catch {onFailure();}
  };
  stream.on('data', onData);
  const detach = () => {stream.off('data', onData); buffer = Buffer.alloc(0);};
  detach.retained_bytes = () => 2 * buffer.length;
  return detach;
}

function createSession({metadata, wrapper, backend, backendAdapter, backendCapabilities, expectedCodexVersion = null, desktopGlobalNotifications = false, turnIngressBlockedReason = null, authorizeBoundModelEntry = async () => ({ok: true}), bindNativeThreadCreation = async () => ({ok: true}), requireBoundNativeCreation = false, requireModelEntryReceipt = false, allowAcknowledgedPreparedPrompts = false, requireMcpHookRelay = false, requireRestrictedMcpCatalog = false, allowHostedEffectTool = false, restrictedHostConfig = null, windowsBackendSandboxAttestation = null, hostedInputKey = null, hostedInputConsumer = null, spawnImpl, WebSocketImpl, maxBufferedMessages, reconnectEnabled, continuityMode, detachTimeoutMs, idleTimeoutMs, maxRetainedBytes, maxReasoningLogBytes, evictionRetryMs, onBackendStderr, onClosed, onExpired, onDurableEvent = () => ({ok: true}), hostObservationsForConsumer = () => [], getStoredSession = () => null, hasDurableHistoryJournal = () => false, claimBackendThread = () => ({ok: true}), precheckBackendThread = () => ({ok: true}), backendThreadOwned = () => false, initialResumeToken = null, initialStableRequests = [], initialDeliveries = [], initialAcknowledgedThrough = 0, initialDeliverySequence = 0, initialServerRequests = [], privateHistoryCommitObserver = null, heldBackendTransfer = null}) {
  const transfer = heldBackendTransfer === null ? null : heldBackendTransfers.get(heldBackendTransfer);
  if (heldBackendTransfer !== null && (!transfer || transfer.consumed || !ownedQuarantines.has(transfer.quarantine)
    || metadata.consumer_id !== 'codex:human-chat' || metadata.lane !== 'interaction-bound'
    || transfer.wrapper !== wrapper)) throw Error('gateway.held-controller-transfer-unverified');
  if (transfer) {transfer.assert_current(); transfer.consumed = true;}
  const {codexGatewayGeneratedParameterPosture, codexGatewayLifecycleParameterPosture,
    codexServerNotificationRequiresAcceptedTurn, codexServerRequestCriticalShapePosture,
    codexServerRequestTurnPosture, gatewayClientMethodPosture, gatewayServerMethodPosture}
    = createCodexHostMethodPolicy({observed_codex_version: expectedCodexVersion ?? undefined});
  // Match the production factory's exact source selector; a global gateway
  // option must not select acknowledged admission for unrelated planner lanes.
  allowAcknowledgedPreparedPrompts = allowAcknowledgedPreparedPrompts
    && metadata.consumer_id === 'codex:human-chat' && metadata.lane === 'interaction-bound';
  if (requireModelEntryReceipt && initialStableRequests.some((request) => request.method === "turn/start"
    && request.pre_dispatch_rejection !== true && !request.model_entry_proof)) {
    throw new TypeError("gateway.recovered-model-entry-receipt-missing");
  }
  const requireMcpCatalog = requireMcpHookRelay || requireRestrictedMcpCatalog;
  const mcpCatalogReason = requireRestrictedMcpCatalog
    ? "gateway.restricted-mcp-catalog-preflight-required" : "gateway.mcp-hook-relay-preflight-required";
  if (restrictedHostConfig && !restrictedHostConfigMatches(restrictedHostConfig)) {
    throw new Error("gateway.restricted-host-config-drift");
  }
  const child = transfer ? transfer.child : spawnGatewayBackend(backendAdapter,
    {...backend, ...(expectedCodexVersion ? {expected_codex_version: expectedCodexVersion} : {})},
    {spawn_impl: spawnImpl, websocket_impl: WebSocketImpl});
  let client = null;
  let connectionEpochDigest = transfer?.epoch ?? null;
  const heldControllerReads = new Map();
  const pendingOwnedEmptyReads = new Map();
  let ownedEmptyReadBytes=0;
  let detachReader = null;
  let clientChain = Promise.resolve();
  let serverChain = Promise.resolve();
  let closed = false;
  let closeReason = null;
  let windowsBackendSandboxStatus = windowsBackendSandboxAttestation ? "pending-initialize" : "not-configured";
  let windowsBackendSandboxReason = null;
  let windowsBackendSandboxAttestedPid = null;
  const pendingSandboxProbeRequests = new Map();
  function backendSandboxRpcRequest(method, params, {timeout_ms: timeoutMs = 10_000} = {}) {
    if (closed || initialization.status !== "complete") return Promise.reject(new Error("gateway.windows-backend-not-initialized"));
    const id = `are-gateway:sandbox-probe:${randomUUID()}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingSandboxProbeRequests.delete(id);
        reject(new Error("gateway.windows-backend-sandbox-probe-timeout"));
      }, timeoutMs);
      pendingSandboxProbeRequests.set(id, {resolve, reject, timer});
      send(child.stdin, {jsonrpc: "2.0", id, method, params});
    });
  }
  function startWindowsBackendSandboxAttestation() {
    if (!windowsBackendSandboxAttestation || windowsBackendSandboxStatus !== "pending-initialize") return;
    windowsBackendSandboxStatus = "checking";
    void (async () => {
      const config = await backendSandboxRpcRequest("config/read", {includeLayers: false});
      validateWindowsSandboxMode(config, windowsBackendSandboxAttestation.mode);
      const result = await probeWindowsHostedCommandSandbox({rpc: {request: backendSandboxRpcRequest},
        workspaceRoot: windowsBackendSandboxAttestation.workspace_root,
        nodeCommand: windowsBackendSandboxAttestation.node_command});
      if (!closed && result.status === "passed") {
        windowsBackendSandboxAttestedPid = child.pid;
        windowsBackendSandboxStatus = "passed-this-backend";
      }
    })().catch((error) => {
      if (!closed) {
        windowsBackendSandboxStatus = "failed";
        windowsBackendSandboxReason = error.message;
      }
    });
  }
  function windowsSandboxProofForEffect() {
    if (process.platform !== "win32") return {ok: true, root: null};
    if (closed || !windowsBackendSandboxAttestation
      || windowsBackendSandboxStatus !== "passed-this-backend"
      || !Number.isSafeInteger(child.pid) || child.pid !== windowsBackendSandboxAttestedPid
      || child.exitCode !== null || child.signalCode !== null) {
      return {ok: false, reason: "hosted-effect.windows-backend-sandbox-unverified"};
    }
    if (!restrictedHostConfig || !restrictedHostConfigMatches(restrictedHostConfig)) {
      return {ok: false, reason: "gateway.restricted-host-config-drift"};
    }
    try {
      if (realpathSync(windowsBackendSandboxAttestation.workspace_root)
        !== windowsBackendSandboxAttestation.workspace_root) {
        return {ok: false, reason: "hosted-effect.windows-backend-root-drift"};
      }
    } catch { return {ok: false, reason: "hosted-effect.windows-backend-root-drift"}; }
    return {ok: true, root: windowsBackendSandboxAttestation.workspace_root};
  }
  const buffered = [];
  const resumeToken = continuityMode === ACKNOWLEDGED_CONTINUITY_MODE
    ? (initialResumeToken ?? randomBytes(32).toString("base64url"))
    : null;
  const resumeTokenDigest = resumeToken ? digestValue(resumeToken) : null;
  const deliveries = new Map();
  const deliveredThisAttachment = new Set();
  let clientDeliveryReady = false;
  let deliverySequence = initialDeliverySequence;
  let acknowledgedThrough = initialAcknowledgedThrough;
  const stableRequests = new Map();
  const compactionAcceptance = (entry) => hostObservationsForConsumer().find((observation) =>
    observation.kind === "compaction-turn-accepted"
    && observation.thread_ref === entry.thread_ref
    && observation.request_digest === entry.binding_digest
    && observation.request_key_digest === digestValue(entry.request_key));
  const unsettledCompaction = () => [...stableRequests.values()].find((entry) => {
    if (entry.method !== "thread/compact/start") return false;
    if (entry.status === "complete" && entry.response?.error) return false;
    const accepted = compactionAcceptance(entry);
    if (entry.status !== "complete" || !accepted) return true;
    const observations = hostObservationsForConsumer();
    const recovered = observations.some((observation) => observation.kind === "compaction-history-verified"
      && observation.thread_ref === entry.thread_ref && observation.turn_ref === accepted.turn_ref
      && observation.request_digest === entry.binding_digest
      && observation.request_key_digest === digestValue(entry.request_key)
      && observation.turn_status === "completed");
    if (recovered) return false;
    const item = observations.some((observation) => observation.kind === "compaction-item-completed"
      && observation.thread_ref === entry.thread_ref && observation.turn_ref === accepted.turn_ref);
    const terminal = observations.some((observation) => observation.kind === "turn-completion-observed"
      && observation.thread_ref === entry.thread_ref && observation.turn_ref === accepted.turn_ref
      && observation.request_digest === entry.binding_digest
      && observation.request_key_digest === digestValue(entry.request_key)
      && observation.turn_status === "completed");
    return !item || !terminal;
  });
  // This proof is intentionally process-local. A recovered gateway must never
  // infer an untouched thread from a stored creation receipt alone.
  const freshThreadCreations = new Map();
  const unsettledThreadCreation = () => backendAdapter.adapter_id === "codex-app-server/v1"
    ? [...stableRequests.values()].find((entry) => entry.method === "thread/start"
      && !["complete", "recovered"].includes(entry.status)) : null;
  const upstreamRequests = new Map();
  const pendingThreadCreations = new Map();
  const pendingThreadStarted = new Map();
  const pendingThreadCreationStatus = [];
  const pendingHostSteers = new Map();
  const pendingHostReads = new Map();
  const currentNativeHistories = new Map();
  const pendingRecoveryReads=new Map();
  let recoveryBatchRevision=0,activeRecoveryBatch=null,recoveryHistoryHold=null;
  let privateHistoryCommitCapture=null,recoveryHistoryConfirmation=null;
  let recoveryHistoryFinish=null,recoveryHistoryFinishAck=null,recoveryHistoryWriterSuccess=null;
  let recoveryHistoryRelease=null,recoveryHistoryReleaseRequest=null,recoveryHistoryReleaseAck=null;
  const recoveredAdmissionNonces=new Set();
  let recoveredAdmissionRetainedBytes=0;
  let recoveryIngressDiagnostic = null;
  function invalidateRecoveryBatch() {
    activeRecoveryBatch=null;
    recoveryBatchRevision=Number.isSafeInteger(recoveryBatchRevision) && recoveryBatchRevision<Number.MAX_SAFE_INTEGER
      ? recoveryBatchRevision+1:null;
    for(const pending of pendingRecoveryReads.values())pending.reject(Error('gateway.recovery-history-batch-stale'));
  }
  function recoveryBatchIngress(line,server=false) {
    if(!activeRecoveryBatch)return;
    let m;try{m=JSON.parse(line);}catch{m=null;}
    if(server) {
      // The pinned policy already discards these unscoped notifications. They
      // neither reach a consumer nor enter history/receipt state, so they must
      // not invalidate an otherwise unchanged internal native history read.
      if (backendAdapter.adapter_id === 'codex-app-server/v1' && m && !Object.hasOwn(m, 'id')
        && gatewayServerMethodPosture(m).kind === 'suppress-unscoped-notification') return;
      // Native app-server omits jsonrpc in its response envelopes. Only the
      // correlated internal read may use this closed native shape; client
      // admission frames still require the explicit JSON-RPC version below.
      if(closedNativeResponseEnvelope(m) && pendingRecoveryReads.has(String(m.id)))return;
    } else {
      if(m?.schema_version===GATEWAY_ACK_SCHEMA && Object.keys(m).sort().join(',')==='schema_version,through_sequence'
        && Number.isSafeInteger(m.through_sequence) && m.through_sequence>=acknowledgedThrough && m.through_sequence<=deliverySequence)return;
      if(m?.jsonrpc==='2.0' && Object.keys(m).sort().join(',')==='id,jsonrpc,method,params'
        && (m.method===GATEWAY_RECOVERY_HISTORY_BATCH_CHECK && validRecoveryBatchCheck(m.params)
          || m.method===GATEWAY_RECOVERY_HISTORY_RESERVE && !recoveryHistoryHold && validRecoveryHistoryReservationQuery(m.params))
        && activeRecoveryBatch.proof && m.params.batch_id===activeRecoveryBatch.proof.batch_id
        && m.params.batch_digest===activeRecoveryBatch.proof.batch_digest
        && m.params.connection_epoch_digest===connectionEpochDigest)return;
      if(m?.jsonrpc==='2.0' && Object.keys(m).sort().join(',')==='id,jsonrpc,method,params'
        && m.method===GATEWAY_RECOVERY_HISTORY_CONFIRM && recoveryHistoryHold && validRecoveryHistoryConfirmationQuery(m.params)
        && digestValue(m.params)===digestValue(recoveryHistoryConfirmationQuery(recoveryHistoryHold)))return;
      if(m?.jsonrpc==='2.0' && Object.keys(m).sort().join(',')==='id,jsonrpc,method,params' && recoveryHistoryConfirmation
        && (m.method===GATEWAY_RECOVERY_HISTORY_FINISH && !recoveryHistoryFinish
          && privateWriterSuccessMatches(m.params,recoveryHistoryConfirmation,m.params?.private_process_digest)
          || m.method===GATEWAY_RECOVERY_HISTORY_FINISH_ACK_GET && recoveryHistoryFinish && validHistoryFinishAckQuery(m.params)
            && digestValue(m.params)===digestValue(historyFinishAckQuery(recoveryHistoryFinish))))return;
      if(m?.jsonrpc==='2.0' && Object.keys(m).sort().join(',')==='id,jsonrpc,method,params' && recoveryHistoryFinishAck
        && (m.method===GATEWAY_RECOVERY_HISTORY_RELEASE && !recoveryHistoryRelease
          && historyReleaseRequestMatches(m.params,recoveryHistoryWriterSuccess,recoveryHistoryFinishAck,m.params?.release_causes)
          || m.method===GATEWAY_RECOVERY_HISTORY_RELEASE_ACK_GET && recoveryHistoryRelease && validHistoryReleaseAckQuery(m.params)
            && digestValue(m.params)===digestValue(historyReleaseAckQuery(recoveryHistoryRelease))))return;
    }
    recoveryIngressDiagnostic = recoveryIngressSummary(m,server);
    invalidateRecoveryBatch();
  }
  let nativeHistoryRevision=0;
  function invalidateNativeHistory() {
    currentNativeHistories.clear();
    nativeHistoryRevision=Number.isSafeInteger(nativeHistoryRevision) && nativeHistoryRevision<Number.MAX_SAFE_INTEGER
      ? nativeHistoryRevision+1:null; // Exhaustion disables captures, never wraps.
  }
  const pendingAutoCompactionReads = new Map();
  const autoCompactionReadAttempts = new Map();
  const pendingPreAcceptanceEvents = [];
  const recoveryCandidates = new Map();
  const pendingHostRequests = new Map();
  const readyMcpRelayCatalogs = new Map();
  const lastMcpRelayChecks = new Map();
  const governedServerEvents = backendAdapter.adapter_id === "codex-app-server/v1"
    || typeof backendAdapter.server_method_posture === "function";
  const attachmentRequestKeys = new Set();
  const serverRequests = new Map();
  let upstreamRequestSequence = 0;
  let deduplicatedRequestCount = 0;
  let deduplicatedServerResponseCount = 0;
  let reconnectCount = 0;
  let initialization = freezeResult({status: "not-started", binding_digest: null, request_id: null, client_name: null, result: null, result_digest: null});
  let hostInitializeVersionVerification = null;
  if (transfer) {
    const evidence = transfer.initialization;
    initialization = freezeResult({status: 'complete', binding_digest: evidence.binding_digest, request_id: null,
      client_name: evidence.params.clientInfo.name, result: evidence.result, result_digest: evidence.result_digest});
    hostInitializeVersionVerification = verifyCodexBackendInitializeVersion({result: evidence.result}, expectedCodexVersion, evidence.params.clientInfo.name);
    if (!hostInitializeVersionVerification.ok || evidence.initialized_notification_completed !== true
      || digestValue({method: 'initialize', params: evidence.params}) !== evidence.binding_digest
      || digestValue(evidence.result) !== evidence.result_digest) throw Error('gateway.held-controller-initialize-unverified');
  }
  let initializationForwardCount = 0;
  let initializationReplayCount = 0;
  const pendingInitializationAliases = new Map();
  let lastActivityAt = Date.now();
  let detachedAt = null;
  let lifecycleTimer = null;
  let evictionInProgress = false;
  let evictionAttemptCount = 0;
  let lastEvictionBlock = null;
  let expirationReceipt = null;
  function trackHostRead(message, clientId = message.id, purpose = "client-history",
    compactionRequestKey = null) {
    if (backendAdapter.adapter_id !== "codex-app-server/v1" || message.method !== "thread/read"
      || message.params?.includeTurns !== true || !nonEmptyString(message.params?.threadId)
      || !Object.hasOwn(message, "id")) return true;
    const threadRef = `backend-thread:${digestValue(message.params.threadId)}`;
    if(purpose!=='recovery-batch')invalidateRecoveryBatch();
    invalidateNativeHistory();
    let audit = null;
    if (purpose !== "auto-compaction" && [...stableRequests.values()].some((request) => ["turn/start", "thread/compact/start"].includes(request.method)
      && ["complete", "outcome-unknown"].includes(request.status) && request.thread_ref === threadRef)) {
      audit = {audit_ref: digestValue({thread_ref: threadRef, nonce: randomUUID()}), thread_ref: threadRef};
      if (onDurableEvent("history-audit-started", {audit})?.ok !== true) {
        emitClient(jsonRpcError(clientId, -32103, "Gateway history audit could not be persisted", {
          reason_codes: ["gateway.history-audit-not-durable"], authority_effect: "none",
        }));
        stop("gateway.history-audit-not-durable", true, false);
        return false;
      }
    }
    pendingHostReads.set(String(message.id), {thread_ref: threadRef, audit, purpose,
      compaction_request_key: compactionRequestKey,history_capture_revision:nativeHistoryRevision,
      history_capture_epoch:connectionEpochDigest,history_capture_attachment:reconnectCount});
    return true;
  }
  function forwardHostMessage(message,assertRecoveredAdmission=null) {
    if(closed)return false;
    if(recoveryHistoryReleaseAck || transfer?.normal) {
      if(typeof assertRecoveredAdmission!=='function'){stop('gateway.recovered-owner-admission-required');return false;}
      assertRecoveredAdmission();
    }
    if(recoveryHistoryHold && !recoveryHistoryReleaseAck){stop('gateway.recovery-history-reserved');return false;}
    if(mutatesBackendThread(message.method)){invalidateNativeHistory();invalidateRecoveryBatch();}
    if (governedServerEvents && typeof message.method === "string"
      && Object.hasOwn(message, "id")) {
      const id = String(message.id);
      if (pendingHostRequests.has(id)) return false;
      pendingHostRequests.set(id, {method: message.method,
        thread_ref: nonEmptyString(message.params?.threadId)
          ? `backend-thread:${digestValue(message.params.threadId)}` : null});
    }
    send(child.stdin, message);
    return true;
  }
  function stopForDuplicateHostRequest(id) {
    emitClient(jsonRpcError(id ?? null, -32104, "Gateway duplicate pending host request", {
      reason_codes: ["gateway.host-request-id-duplicate"], authority_effect: "none",
    }));
    stop("gateway.host-request-id-duplicate", true, false);
  }
  for (const recovered of initialStableRequests) {
    if (!nonEmptyString(recovered?.request_key) || !nonEmptyString(recovered?.binding_digest)) continue;
    stableRequests.set(recovered.request_key, {
      request_key: recovered.request_key,
      method: recovered.method,
      binding_digest: recovered.binding_digest,
      wrapper_id: null,
      client_id: null,
      upstream_id: null,
      status: ["complete", "recovered"].includes(recovered.status) ? recovered.status : "outcome-unknown",
      thread_ref: recovered.thread_ref ?? null,
      client_message_id: recovered.client_message_id ?? null,
      response: recovered.response ?? null,
      response_digest: recovered.response_digest ?? null,
      recovery: recovered.recovery ?? null,
      creation_acceptance: recovered.creation_acceptance ?? null,
      creation_history: recovered.creation_history ?? null,
      pre_dispatch_rejection: recovered.pre_dispatch_rejection === true,
      // Historical durable provenance is not restored into live ACK fields.
      ...(recovered.native_dispatch_provenance?{native_dispatch_provenance:freezeResult(recovered.native_dispatch_provenance)}:{}),
      recovered: true,
      generated: false,
    });
  }
  for (const recovered of initialDeliveries) {
    if (!isRecord(recovered) || !Number.isSafeInteger(recovered.sequence) || recovered.sequence <= acknowledgedThrough || recovered.sequence > deliverySequence) continue;
    deliveries.set(recovered.sequence, structuredClone(recovered));
  }
  for (const recovered of initialServerRequests) {
    if (!isRecord(recovered) || !Object.hasOwn(recovered, "request_id") || !nonEmptyString(recovered.method)) continue;
    serverRequests.set(String(recovered.request_id), {
      method: recovered.method,
      request_digest: recovered.request_digest,
      thread_ref: recovered.thread_ref ?? null,
      status: ["forwarded", "resolved-forwarded", "resolved-unanswered"].includes(recovered.status)
        ? recovered.status : "outcome-unknown",
      response_digest: recovered.response_digest ?? null,
      resolution_digest: recovered.resolution_digest ?? null,
      recovered: true,
    });
  }

  function touch() {
    lastActivityAt = Date.now();
    scheduleLifecycleCheck();
  }

  function reasoningLogBytes() {
    const path = wrapper.inspectState?.()?.reasoning_state?.sink?.path;
    if (!nonEmptyString(path)) return 0;
    try { return statSync(path).size; } catch { return 0; }
  }

  function retainedProtocolBytes() {
    let bytes = buffered.reduce((sum, value) => sum + Buffer.byteLength(value), 0);
    bytes+=2*Buffer.byteLength(JSON.stringify([...pendingThreadCreations]))+pendingThreadCreations.size*128;
    for(const value of pendingThreadStarted.values())bytes+=2*Buffer.byteLength(JSON.stringify(value));
    for(const value of pendingThreadCreationStatus)bytes+=2*Buffer.byteLength(JSON.stringify(value));
    bytes+=ownedEmptyReadBytes+pendingOwnedEmptyReads.size*512;
    if (transfer) bytes += Buffer.byteLength(JSON.stringify([...heldControllerReads]));
    if(recoveryHistoryHold)bytes+=Buffer.byteLength(JSON.stringify(recoveryHistoryHold));
    if(privateHistoryCommitCapture)bytes+=privateHistoryCommitCapture.retained_bytes;
    if(recoveryHistoryConfirmation)bytes+=Buffer.byteLength(JSON.stringify(recoveryHistoryConfirmation));
    if(recoveryHistoryFinish)bytes+=Buffer.byteLength(JSON.stringify(recoveryHistoryFinish));
    if(recoveryHistoryFinishAck)bytes+=Buffer.byteLength(JSON.stringify(recoveryHistoryFinishAck));
    if(recoveryHistoryWriterSuccess)bytes+=Buffer.byteLength(JSON.stringify(recoveryHistoryWriterSuccess));
    for(const v of [recoveryHistoryRelease,recoveryHistoryReleaseRequest,recoveryHistoryReleaseAck])if(v)bytes+=Buffer.byteLength(JSON.stringify(v));
    bytes+=recoveredAdmissionNonces.size*64;
    bytes+=recoveredAdmissionRetainedBytes;
    if(activeRecoveryBatch)bytes+=Buffer.byteLength(JSON.stringify({coverage:activeRecoveryBatch.coverage,
      captures:[...activeRecoveryBatch.captures],thread_histories:activeRecoveryBatch.threadHistories,proof:activeRecoveryBatch.proof??null}));
    for(const [key,capture] of currentNativeHistories)bytes+=Buffer.byteLength(key)+Buffer.byteLength(JSON.stringify(capture));
    for (const delivery of deliveries.values()) bytes += Buffer.byteLength(jsonLine(delivery));
    for (const entry of stableRequests.values()) {
      bytes += Buffer.byteLength(entry.request_key) + Buffer.byteLength(entry.binding_digest);
      if (entry.response) bytes += Buffer.byteLength(JSON.stringify(entry.response));
      if(entry.native_dispatch_provenance)bytes+=Buffer.byteLength(JSON.stringify(entry.native_dispatch_provenance));
      if (allowAcknowledgedPreparedPrompts) bytes += Buffer.byteLength(JSON.stringify({
        dispatch_sequence: entry.dispatch_sequence ?? null, dispatch_connection_epoch_digest: entry.dispatch_connection_epoch_digest ?? null,
        native_acceptance: entry.native_acceptance ?? null}));
    }
    return bytes;
  }

  function lifecycleReason(now = Date.now()) {
    if ((continuityMode === ACKNOWLEDGED_CONTINUITY_MODE ? deliveries.size : buffered.length) > maxBufferedMessages) return "buffered-message-limit";
    if (retainedProtocolBytes() > maxRetainedBytes) return "retained-byte-limit";
    if (reasoningLogBytes() > maxReasoningLogBytes) return "reasoning-log-byte-limit";
    if (client) return null;
    if (detachTimeoutMs > 0 && detachedAt !== null && now - detachedAt >= detachTimeoutMs) return "detach-timeout";
    if (idleTimeoutMs > 0 && now - lastActivityAt >= idleTimeoutMs) return "idle-timeout";
    return null;
  }

  function lifecycleDelay(now = Date.now()) {
    const candidates = [];
    if (detachTimeoutMs > 0 && detachedAt !== null) candidates.push(Math.max(1, detachTimeoutMs - (now - detachedAt)));
    if (idleTimeoutMs > 0) candidates.push(Math.max(1, idleTimeoutMs - (now - lastActivityAt)));
    return candidates.length > 0 ? Math.min(...candidates) : evictionRetryMs;
  }

  function scheduleLifecycleCheck(delay = lifecycleDelay()) {
    if (closed) return;
    clearTimeout(lifecycleTimer);
    lifecycleTimer = setTimeout(runLifecycleCheck, delay);
    lifecycleTimer.unref?.();
  }

  function safeToEvict() {
    if ([...stableRequests.values()].some((entry) => entry.status !== "complete")) return {ok: false, reason_codes: ["session.pending-stable-request"]};
    if ([...serverRequests.values()].some((entry) => entry.status === "pending")) return {ok: false, reason_codes: ["session.pending-server-request"]};
    if (initialization.status === "pending") return {ok: false, reason_codes: ["session.pending-initialization"]};
    if (typeof wrapper.prepareForEviction !== "function") return {ok: false, reason_codes: ["session.eviction-checkpoint-unsupported"]};
    return wrapper.prepareForEviction({reason: lifecycleReason() ?? "session-lifecycle-expiry", consumer_id: metadata.consumer_id, lane: metadata.lane});
  }

  function runLifecycleCheck() {
    lifecycleTimer = null;
    if (closed || evictionInProgress) return;
    const reason = lifecycleReason();
    if (!reason) {
      scheduleLifecycleCheck();
      return;
    }
    if (transfer) {
      // Cold held history is never an eviction/checkpoint writer. This also
      // tears down a transferred controller that never got its first socket.
      stop('gateway.held-controller-' + reason); return;
    }
    if (client) {
      stop(`gateway.${reason}`);
      return;
    }
    evictionInProgress = true;
    evictionAttemptCount += 1;
    const prepared = safeToEvict();
    evictionInProgress = false;
    if (!prepared?.ok) {
      lastEvictionBlock = freezeResult({reason_codes: prepared?.reason_codes ?? ["session.eviction-preparation-failed"], observed_at: new Date().toISOString()});
      scheduleLifecycleCheck(evictionRetryMs);
      return;
    }
    const expiredAt = new Date().toISOString();
    expirationReceipt = freezeResult({
      schema_version: GATEWAY_SESSION_EXPIRATION_SCHEMA,
      consumer_id: metadata.consumer_id,
      lane: metadata.lane,
      reason: `gateway.session-${reason}`,
      resume_token_digest: resumeTokenDigest,
      retained_protocol_bytes: retainedProtocolBytes(),
      reasoning_log_bytes: reasoningLogBytes(),
      checkpoint_digest: prepared.checkpoint_digest,
      reasoning_epoch_digest: prepared.epoch_digest,
      preparation_digest: prepared.preparation_digest,
      expired_at: expiredAt,
      authority_effect: "none",
    });
    onExpired(metadata.consumer_id, api, expirationReceipt);
    stop(expirationReceipt.reason);
  }

  function initializationBinding(message) {
    return digestValue({method: "initialize", params: Object.hasOwn(message, "params") ? message.params : null});
  }

  function initializationError(id, reason, actualBindingDigest) {
    return jsonRpcError(id, -32092, "Gateway initialization binding failed", {
      reason_codes: [reason],
      expected_binding_digest: initialization.binding_digest,
      actual_binding_digest: actualBindingDigest,
      authority_effect: "none",
    });
  }

  function interceptInitialization(message, requestKey = null) {
    if (message.method !== "initialize" || !Object.hasOwn(message, "id")) return false;
    const bindingDigest = initializationBinding(message);
    if (initialization.status === "complete") {
      const existing = requestKey ? stableRequests.get(requestKey) : null;
      if (existing && (existing.method !== "initialize" || existing.binding_digest !== bindingDigest)) {
        emitClient(stableRequestError(message.id, "gateway.request-binding-mismatch", requestKey,
          existing.binding_digest, bindingDigest), requestKey);
        return true;
      }
      if (requestKey) attachmentRequestKeys.add(requestKey);
      if (bindingDigest !== initialization.binding_digest) {
        emitClient(initializationError(message.id, "gateway.initialize-binding-mismatch", bindingDigest), requestKey);
      } else {
        initializationReplayCount += 1;
        emitClient({jsonrpc: "2.0", id: message.id, result: initialization.result}, requestKey);
      }
      return true;
    }
    if (initialization.status === "pending") {
      if (bindingDigest !== initialization.binding_digest) {
        emitClient(initializationError(message.id, "gateway.initialize-binding-mismatch", bindingDigest));
      } else if (String(message.id) !== String(initialization.request_id)) {
        pendingInitializationAliases.set(String(message.id), message.id);
      }
      return true;
    }
    initialization = freezeResult({status: "pending", binding_digest: bindingDigest, request_id: message.id,
      client_name: message.params?.clientInfo?.name ?? null, result: null, result_digest: null});
    return false;
  }

  function observeInitializationResponse(message) {
    if (initialization.status !== "pending" || !Object.hasOwn(message, "id") || String(message.id) !== String(initialization.request_id)) return;
    if (Object.hasOwn(message, "result") && !Object.hasOwn(message, "error")) {
      initialization = freezeResult({status: "complete", binding_digest: initialization.binding_digest, request_id: initialization.request_id,
        client_name: initialization.client_name, result: message.result, result_digest: digestValue(message.result)});
      for (const id of pendingInitializationAliases.values()) {
        initializationReplayCount += 1;
        emitClient({jsonrpc: "2.0", id, result: initialization.result});
      }
      pendingInitializationAliases.clear();
      return;
    }
    for (const id of pendingInitializationAliases.values()) emitClient({...message, id});
    pendingInitializationAliases.clear();
    initialization = freezeResult({status: "not-started", binding_digest: null, request_id: null, client_name: null, result: null, result_digest: null});
  }

  function initializationReceipt() {
    return freezeResult({
      status: initialization.status,
      binding_digest: initialization.binding_digest,
      host_version_binding: expectedCodexVersion === null ? "not-configured"
        : initialization.status === "complete" && hostInitializeVersionVerification?.ok ? "verified" : "pending",
      ...(initialization.status === "complete" ? {result: initialization.result, result_digest: initialization.result_digest} : {}),
      authority_effect: "none",
    });
  }

  function stopForHostHistoryConflict(id, reasonCode, request, priorObservation, newObservation) {
    const material = {schema_version: GATEWAY_SESSION_FAULT_SCHEMA, reason_code: reasonCode,
      thread_ref: request.thread_ref, request_key_digest: digestValue(request.request_key),
      prior_observation_digest: priorObservation.observation_digest,
      new_observation_digest: newObservation.observation_digest};
    const fault = {...material, fault_digest: digestValue(material)};
    const recorded = onDurableEvent("session-fault", {fault});
    const persisted = recorded?.ok === true;
    const error=jsonRpcError(id, -32103, persisted
      ? "Gateway host history conflicts with its durable receipt" : "Gateway host-history conflict could not be persisted", {
      reason_codes: [persisted ? reasonCode : "gateway.session-fault-not-durable"], authority_effect: "none",
    });
    if(pendingRecoveryReads.has(String(id)))emitClient(error);else send(client,error);
    stop(persisted ? reasonCode : "gateway.session-fault-not-durable", true, false);
  }

  function encodeDelivery(value, requestKey = null) {
    const sequence = deliverySequence + 1;
    const delivery = {schema_version: GATEWAY_DELIVERY_SCHEMA, sequence, message: value, ...(requestKey ? {request_key: requestKey} : {}), authority_effect: "none"};
    const persisted = onDurableEvent("delivery-enqueued", {delivery});
    if (persisted?.ok !== true) return {ok: false, reason: "gateway.delivery-not-durable"};
    deliverySequence = sequence;
    deliveries.set(sequence, delivery);
    return {ok: true, encoded: jsonLine(delivery)};
  }

  function emitClient(value, requestKey = null) {
    const internal=pendingRecoveryReads.get(String(value?.id));
    if(internal){internal.reject(Error('gateway.recovery-history-native-read-unverified'));return;}
    touch();
    if (metadata.consumer_id === "codex:desktop-wsl" && isDesktopSidebandNotification(value)) return;
    if (continuityMode === ACKNOWLEDGED_CONTINUITY_MODE) {
      const encoded = encodeDelivery(value, requestKey);
      if (!encoded.ok) {
        send(client, jsonRpcError(value?.id ?? null, -32096, "Gateway delivery persistence failed", {reason_codes: [encoded.reason], authority_effect: "none"}));
        stop(encoded.reason);
        return;
      }
      if (client && !client.destroyed && clientDeliveryReady) flushBuffered();
      if (deliveries.size > maxBufferedMessages || retainedProtocolBytes() > maxRetainedBytes) {
        if (client && !client.destroyed) client.end();
        else scheduleLifecycleCheck(1);
      }
      return;
    }
    const encoded = jsonLine(value);
    if (client && !client.destroyed) {
      client.write(encoded);
      return;
    }
    buffered.push(encoded);
    if (buffered.length > maxBufferedMessages || retainedProtocolBytes() > maxRetainedBytes) scheduleLifecycleCheck(1);
  }

  function stopForUndurableDispatchOutcome(id) {
    send(client, jsonRpcError(id ?? null, -32095, "Gateway dispatch outcome is not durable", {
      reason_codes: ["gateway.dispatch-outcome-not-durable"], authority_effect: "none",
    }));
    stop("gateway.dispatch-outcome-not-durable", true, false);
  }

  function acknowledge(message) {
    if (continuityMode !== ACKNOWLEDGED_CONTINUITY_MODE || !isRecord(message) || message.schema_version !== GATEWAY_ACK_SCHEMA) return false;
    const through = message.through_sequence;
    if (!Number.isSafeInteger(through) || through < acknowledgedThrough || through > deliverySequence) {
      stop("gateway.ack-sequence-invalid");
      return true;
    }
    const persisted = onDurableEvent("delivery-acknowledged", {through_sequence: through});
    if (persisted?.ok !== true) {
      send(client, jsonRpcError(null, -32097, "Gateway acknowledgement persistence failed", {reason_codes: ["gateway.acknowledgement-not-durable"], authority_effect: "none"}));
      stop("gateway.acknowledgement-not-durable");
      return true;
    }
    acknowledgedThrough = through;
    if(recoveryHistoryFinish && !recoveryHistoryFinishAck && through>=recoveryHistoryFinish.delivery_sequence) {
      try {
        const stored=getStoredSession();
        if(!stored?.recovery_history_finish_delivery_digest || !isPrivateHistoryCommitCapture(privateHistoryCommitCapture))throw Error('delivery');
        assertRecoveryBatch(activeRecoveryBatch);privateHistoryCommitCapture.assert_committed();
        const acknowledgement=materializeHistoryFinishAck(recoveryHistoryFinish,through);
        if(onDurableEvent('recovery-history-finish-acknowledged',{acknowledgement})?.ok!==true
          || getStoredSession()?.recovery_history_finish_acknowledgement?.acknowledgement_digest!==acknowledgement.acknowledgement_digest)
          throw Error('durability');
        privateHistoryCommitCapture.assert_committed();assertRecoveryBatch(activeRecoveryBatch);recoveryHistoryFinishAck=acknowledgement;
      }catch{stop('gateway.recovery-history-finish-ack-unverified');return true;}
    }
    if(recoveryHistoryRelease && !recoveryHistoryReleaseAck && through>=recoveryHistoryRelease.delivery_sequence) {
      try {
        if(!getStoredSession()?.recovery_history_release_delivery_digest)throw Error('delivery');
        assertRecoveryBatch(activeRecoveryBatch);privateHistoryCommitCapture.verify_release(recoveryHistoryReleaseRequest,recoveryHistoryWriterSuccess,recoveryHistoryFinishAck);
        const acknowledgement=materializeHistoryReleaseAck(recoveryHistoryRelease,through);
        if(onDurableEvent('recovery-history-release-acknowledged',{acknowledgement})?.ok!==true
          || getStoredSession()?.recovery_history_release_acknowledgement?.acknowledgement_digest!==acknowledgement.acknowledgement_digest)
          throw Error('durability');
        privateHistoryCommitCapture.assert_committed();assertRecoveryBatch(activeRecoveryBatch);recoveryHistoryReleaseAck=acknowledgement;
      }catch{stop('gateway.recovery-history-release-ack-unverified');return true;}
    }
    for (const sequence of [...deliveries.keys()]) if (sequence <= through) deliveries.delete(sequence);
    touch();
    return true;
  }

  function stableRequestError(id, reason, requestKey, expectedDigest = null, actualDigest = null) {
    return jsonRpcError(id, -32093, "Gateway stable request binding failed", {
      reason_codes: [reason], request_key: requestKey, expected_binding_digest: expectedDigest, actual_binding_digest: actualDigest, authority_effect: "none",
    });
  }

  function rebindStableRequest(requestKey, clientId) {
    const entry = stableRequests.get(requestKey);
    if (!entry) return {ok: false, reason: "gateway.request-alias-not-found"};
    entry.client_id = clientId;
    for (const delivery of deliveries.values()) {
      if (delivery.request_key !== requestKey || !Object.hasOwn(delivery.message, "id")) continue;
      delivery.message = {...delivery.message, id: clientId};
    }
    return {ok: true};
  }

  function interceptStableRequest(message, requestKey) {
    if(mutatesBackendThread(message.method))invalidateNativeHistory();
    if (!requestKey || !message.method || !Object.hasOwn(message, "id")) return {intercepted: false};
    const bindingDigest = digestValue({method: message.method, params: Object.hasOwn(message, "params") ? message.params : null});
    const existing = stableRequests.get(requestKey);
    if (existing) {
      if (existing.binding_digest !== bindingDigest) {
        emitClient(stableRequestError(message.id, "gateway.request-binding-mismatch", requestKey, existing.binding_digest, bindingDigest));
      } else if (existing.status === "outcome-unknown") {
        emitClient(stableRequestError(message.id, "gateway.dispatch-outcome-unknown", requestKey, existing.binding_digest, bindingDigest));
      } else if (existing.status === "recovered") {
        emitClient(stableRequestError(message.id, "gateway.dispatch-recovered-no-host-response", requestKey,
          existing.binding_digest, bindingDigest));
      } else {
        deduplicatedRequestCount += 1;
        attachmentRequestKeys.add(requestKey);
        rebindStableRequest(requestKey, message.id);
        if (existing.status === "complete" && ![...deliveries.values()].some((delivery) => delivery.request_key === requestKey)) {
          emitClient({...existing.response, id: message.id}, requestKey);
        }
        flushBuffered();
      }
      return {intercepted: true};
    }
    const upstreamId = `are-gateway:${metadata.consumer_id}:${++upstreamRequestSequence}`;
    const threadId = scopedThreadId(message);
    const threadRef = nonEmptyString(threadId) ? `backend-thread:${digestValue(threadId)}` : null;
    const clientMessageId = backendAdapter.adapter_id === "codex-app-server/v1" && message.method === "turn/start"
      && message.params?.clientUserMessageId === undefined
      ? `are-gateway-client:${randomBytes(16).toString("hex")}` : null;
    const entry = {request_key: requestKey, method: message.method, binding_digest: bindingDigest, thread_ref: threadRef,
      client_message_id: clientMessageId, wrapper_id: message.id, client_id: message.id,
      upstream_id: upstreamId, status: "preparing", response: null, response_digest: null, dispatch_sequence: upstreamRequestSequence,
      // Live fields stay process-local. The separate journal provenance below
      // can correlate history but must never recreate live ACK eligibility.
      dispatch_connection_epoch_digest: connectionEpochDigest};
    if(allowAcknowledgedPreparedPrompts && metadata.consumer_id==='codex:human-chat'
      && metadata.lane==='interaction-bound' && backendAdapter.adapter_id==='codex-app-server/v1'
      && message.method==='turn/start' && continuityMode===ACKNOWLEDGED_CONTINUITY_MODE) {
      entry.native_dispatch_provenance=materializeNativeDispatchProvenance({consumer_id:metadata.consumer_id,
        thread_ref:threadRef,request_key_digest:digestValue(requestKey),request_binding_digest:bindingDigest,
        connection_epoch_digest:connectionEpochDigest,dispatch_sequence:upstreamRequestSequence,
        // All anchored requests are retained by the same journal; compaction
        // cannot drop them. This order survives process restarts/key sorting.
        dispatch_ordinal:1+Math.max(0,...(getStoredSession()?.requests??[])
          .map(request=>request.native_dispatch_provenance?.dispatch_ordinal??0))});
    }
    stableRequests.set(requestKey, entry);
    upstreamRequests.set(String(upstreamId), entry);
    const persisted = onDurableEvent("dispatch-intent", {request_key: requestKey, method: message.method,
      binding_digest: bindingDigest, thread_ref: threadRef,
      ...(clientMessageId ? {client_message_id: clientMessageId} : {}),
      ...(entry.native_dispatch_provenance?{native_dispatch_provenance:entry.native_dispatch_provenance}:{})});
    if (persisted?.ok !== true) {
      stableRequests.delete(requestKey);
      upstreamRequests.delete(String(upstreamId));
      emitClient(stableRequestError(message.id, "gateway.dispatch-intent-not-durable", requestKey));
      return {intercepted: true};
    }
    attachmentRequestKeys.add(requestKey);
    return {intercepted: false, entry};
  }

  function interceptRecoveredInitialization(message, requestKey) {
    if (message.method !== "initialize" || initialization.status !== "not-started" || !requestKey) return false;
    const existing = stableRequests.get(requestKey);
    if (!existing) return false;
    const bindingDigest = initializationBinding(message);
    if (existing.binding_digest !== bindingDigest) {
      emitClient(stableRequestError(message.id, "gateway.request-binding-mismatch", requestKey, existing.binding_digest, bindingDigest));
      return true;
    }
    stableRequests.delete(requestKey);
    upstreamRequests.delete(String(existing.upstream_id));
    return false;
  }

  function handleTurnRecoveryRequest(message, metadataRequestKey) {
    const reject = (reason) => emitClient(jsonRpcError(message.id ?? null, -32093,
      "Gateway turn recovery is not verified", {reason_codes: [reason], authority_effect: "none"}));
    if (backendAdapter.adapter_id !== "codex-app-server/v1" || metadata.lane !== "interaction-bound"
      || !Object.hasOwn(message, "id") || metadataRequestKey !== null
      || !isRecord(message.params) || (expectedCodexVersion && initialization.status !== "complete")) {
      reject("gateway.recovery-method-unavailable");
      return;
    }
    if (message.method === GATEWAY_TURN_RECOVERY_GET) {
      const params = message.params;
      if (Object.keys(params).sort().join(",") !== "requestBindingDigest,requestKey,threadId"
        || !nonEmptyString(params.requestKey) || !nonEmptyString(params.threadId)
        || !/^[0-9a-f]{64}$/.test(params.requestBindingDigest ?? "")) {
        reject("gateway.recovery-get-invalid");
        return;
      }
      const entry = stableRequests.get(params.requestKey);
      const candidate = recoveryCandidates.get(params.requestKey);
      if (!entry || entry.status !== "outcome-unknown" || entry.method !== "turn/start"
        || entry.binding_digest !== params.requestBindingDigest
        || entry.thread_ref !== `backend-thread:${digestValue(params.threadId)}`
        || !backendThreadOwned(metadata.consumer_id, entry.thread_ref) || !candidate
        || candidate.request_digest !== entry.binding_digest
        || candidate.thread_id !== params.threadId
        || !hostObservationsForConsumer().some((observation) =>
          observation.kind === "turn-marker-observed"
          && observation.observation_digest === candidate.host_observation_digest)) {
        reject("gateway.recovery-history-required");
        return;
      }
      emitClient({jsonrpc: "2.0", id: message.id, result: {recovery: candidate}});
      return;
    }
    const receipt = message.params.receipt;
    if (Object.keys(message.params).join(",") !== "receipt" || !isRecord(receipt)
      || Object.keys(receipt).sort().join(",") !== "authority_effect,host_observation_digest,receipt_digest,request_digest,request_key,schema_version,semantic_receipt_digest,thread_id,turn_id,turn_status"
      || receipt.schema_version !== GATEWAY_TURN_RECOVERY_SCHEMA
      || receipt.authority_effect !== "none" || !/^[0-9a-f]{64}$/.test(receipt.receipt_digest ?? "")
      || !/^[0-9a-f]{64}$/.test(receipt.request_digest ?? "")
      || !/^[0-9a-f]{64}$/.test(receipt.host_observation_digest ?? "")
      || !/^[0-9a-f]{64}$/.test(receipt.semantic_receipt_digest ?? "")
      || !["completed", "interrupted", "failed"].includes(receipt.turn_status)
      || !nonEmptyString(receipt.request_key) || !nonEmptyString(receipt.thread_id)
      || !nonEmptyString(receipt.turn_id)) {
      reject("gateway.recovery-confirm-invalid");
      return;
    }
    const {receipt_digest: receiptDigest, ...receiptMaterial} = receipt;
    const entry = stableRequests.get(receipt.request_key);
    if (digestValue(receiptMaterial) !== receiptDigest || !entry || entry.method !== "turn/start"
      || entry.binding_digest !== receipt.request_digest
      || entry.thread_ref !== `backend-thread:${digestValue(receipt.thread_id)}`
      || !backendThreadOwned(metadata.consumer_id, entry.thread_ref)) {
      reject("gateway.recovery-confirm-binding-mismatch");
      return;
    }
    if (entry.status === "recovered") {
      if (entry.recovery?.recovery_digest !== receiptDigest) {
        reject("gateway.recovery-confirm-binding-mismatch");
        return;
      }
      emitClient({jsonrpc: "2.0", id: message.id, result: {confirmed: true,
        recovery_digest: receiptDigest, already_confirmed: true}});
      return;
    }
    const candidate = recoveryCandidates.get(receipt.request_key);
    if (entry.status !== "outcome-unknown" || candidate?.receipt_digest !== receiptDigest
      || !hostObservationsForConsumer().some((observation) => observation.kind === "turn-marker-observed"
        && observation.observation_digest === receipt.host_observation_digest)) {
      reject("gateway.recovery-history-required");
      return;
    }
    const recovery = {request_key: receipt.request_key, request_digest: receipt.request_digest,
      thread_ref: entry.thread_ref, turn_ref: digestValue(receipt.turn_id),
      turn_status: receipt.turn_status, host_observation_digest: receipt.host_observation_digest,
      semantic_receipt_digest: receipt.semantic_receipt_digest, recovery_digest: receiptDigest};
    const persisted = onDurableEvent("dispatch-recovered", recovery);
    if (persisted?.ok !== true) {
      reject("gateway.recovery-confirm-not-durable");
      return;
    }
    entry.status = "recovered";
    entry.recovery = recovery;
    recoveryCandidates.delete(receipt.request_key);
    emitClient({jsonrpc: "2.0", id: message.id, result: {confirmed: true,
      recovery_digest: receiptDigest, already_confirmed: false}});
  }

  function acknowledgedReaderAvailable() {
    return allowAcknowledgedPreparedPrompts && !closed && client && !client.destroyed && reconnectCount === 1
      && connectionEpochDigest !== null && !child.killed && !ownedBackendExited(child) && requireModelEntryReceipt
      && continuityMode === ACKNOWLEDGED_CONTINUITY_MODE && retainedProtocolBytes() <= maxRetainedBytes
      && backendAdapter.adapter_id === 'codex-app-server/v1' && metadata.lane === 'interaction-bound'
      && metadata.consumer_id === 'codex:human-chat' && (!expectedCodexVersion || initialization.status === 'complete');
  }
  function liveNativeAcknowledgement(expected) {
    try {
      if (!acknowledgedReaderAvailable()) return null;
      const session = getStoredSession();
      if (session?.status !== 'active' || session.fault !== null || !Array.isArray(session.pending_history_audits)
        || session.pending_history_audits.length || pendingHostReads.size || pendingAutoCompactionReads.size
        || pendingHostSteers.size || pendingThreadCreations.size || pendingPreAcceptanceEvents.length
        || unsettledCompaction() || unsettledThreadCreation()) return null;
      const entry = stableRequests.get(expected.request_key), receipt = entry?.model_entry_proof?.receipt;
      const actual = entry?.native_acceptance;
      if (entry?.method !== 'turn/start' || entry.status !== 'complete' || entry.generated || entry.recovered || entry.response?.error
        || entry.response?.result?.turn?.id !== expected.native_turn_id || actual?.native_turn_id !== expected.native_turn_id
        || entry.dispatch_connection_epoch_digest !== connectionEpochDigest || actual.connection_epoch_digest !== connectionEpochDigest
        || entry.thread_ref !== `backend-thread:${digestValue(expected.thread_id)}`
        || !backendThreadOwned(metadata.consumer_id, entry.thread_ref) || entry.binding_digest !== expected.request_binding_digest
        || [...stableRequests.values()].some(other => other !== entry && other.thread_ref === entry.thread_ref
          && ((other.method === 'turn/start' && other.dispatch_sequence > entry.dispatch_sequence)
            || mutatesBackendThread(other.method) && !['complete','recovered'].includes(other.status)))
        || [...serverRequests.values()].some(request => request.status !== 'forwarded')) return null;
      const stored = session.requests?.filter(row => row.request_key === entry.request_key);
      if (stored?.length !== 1 || stored[0].status !== 'complete' || stored[0].response_digest !== entry.response_digest
        || digestValue(stored[0].model_entry_proof) !== digestValue(entry.model_entry_proof)) return null;
      const observations = hostObservationsForConsumer().filter(row => row.kind === 'turn-start-accepted'
        && row.thread_ref === entry.thread_ref && row.request_key_digest === digestValue(entry.request_key));
      if (observations.length !== 1 || digestValue(observations[0]) !== digestValue(actual.host_observation)
        || hostObservationsForConsumer().some(row => row.thread_ref === entry.thread_ref
          && row.turn_ref === digestValue(expected.native_turn_id) && row.kind !== 'turn-start-accepted'
          && ['turn-completion-observed','turn-history-verified','steer-accepted','compaction-turn-accepted'].includes(row.kind))) return null;
      const acknowledgement = materializeNativeAcknowledgement({thread_id: expected.thread_id, request_key: expected.request_key,
        native_turn_id: actual.native_turn_id, prompt_sha256: expected.prompt_sha256, request_binding_digest: entry.binding_digest,
        host_observation: observations[0], model_entry_receipt: receipt, connection_epoch_digest: connectionEpochDigest});
      // prompt_sha256 is caller evidence until the original checkpoint verifies it.
      const proofExpected = {...expected, receipt, acknowledgement, acknowledgement_digest: acknowledgement.acknowledgement_digest,
        connection_epoch_digest: connectionEpochDigest};
      return wrapper.acknowledgedPreparedCheckpoint?.(proofExpected) ? acknowledgement : null;
    } catch {return null;}
  }
  function handleNativeAcknowledgementRequest(message, metadataRequestKey) {
    const params = message.params;
    const expected = {thread_id: params?.threadId, request_key: params?.requestKey, request_binding_digest: params?.requestBindingDigest,
      prompt_sha256: params?.promptSha256, native_turn_id: params?.nativeTurnId};
    const {native_turn_id, ...pendingQuery} = expected;
    const validId = value => typeof value === 'string' && value.length > 0 && value === value.trim() && Buffer.byteLength(value) <= 256;
    const proof = Object.hasOwn(message, 'id') && metadataRequestKey === null && isRecord(params)
      && Object.keys(params).sort().join(',') === 'nativeTurnId,promptSha256,requestBindingDigest,requestKey,threadId'
      && validId(native_turn_id) && validPreparedPromptQuery(pendingQuery) ? liveNativeAcknowledgement(expected) : null;
    emitClient(proof ? {jsonrpc: '2.0', id: message.id, result: proof} : jsonRpcError(message.id ?? null, -32093,
      'Native acknowledgement is not verified', {reason_codes: ['gateway.native-acknowledgement-unverified'], authority_effect: 'none'}));
  }
  function handleTurnRejectionRequest(message, metadataRequestKey) {
    let proof = null;
    try {
      const params = message.params;
      if (!Object.hasOwn(message, 'id') || metadataRequestKey !== null
        || !acknowledgedReaderAvailable() || !validTurnRejectionQuery(params)
        || params.connectionEpochDigest !== connectionEpochDigest) throw Error('unavailable');
      const session = getStoredSession();
      const entry = stableRequests.get(params.requestKey);
      const stored = session?.requests?.filter(row => row.request_key === params.requestKey);
      const threadRef = `backend-thread:${digestValue(params.threadId)}`;
      if (session?.status !== 'active' || session.fault !== null
        || !Array.isArray(session.pending_history_audits) || session.pending_history_audits.length
        || !entry || entry.method !== 'turn/start' || entry.status !== 'complete'
        || entry.pre_dispatch_rejection !== true || entry.generated || entry.recovered
        || entry.native_acceptance || entry.model_entry_proof
        || entry.dispatch_connection_epoch_digest !== connectionEpochDigest
        || entry.binding_digest !== params.requestBindingDigest || entry.thread_ref !== threadRef
        || !backendThreadOwned(metadata.consumer_id, threadRef)
        || !Number.isSafeInteger(entry.dispatch_sequence) || !Array.isArray(stored) || stored.length !== 1
        || [...stableRequests.values()].some(row => row.thread_ref === threadRef
          && row.dispatch_sequence > entry.dispatch_sequence)
        || hostObservationsForConsumer().some(row => row.kind === 'turn-start-accepted'
          && row.request_key_digest === digestValue(params.requestKey))) throw Error('unavailable');
      const retained = stored[0];
      if (retained.method !== entry.method || retained.status !== 'complete'
        || retained.pre_dispatch_rejection !== true || retained.model_entry_proof || retained.native_acceptance
        || retained.thread_ref !== entry.thread_ref || retained.binding_digest !== entry.binding_digest
        || !isRecord(entry.response?.error) || !isRecord(retained.response?.error)
        || Object.hasOwn(entry.response, 'result') || Object.hasOwn(retained.response, 'result')
        || digestValue(entry.response) !== entry.response_digest
        || digestValue(retained.response) !== retained.response_digest
        || retained.response_digest !== entry.response_digest
        || digestValue(entry.response.error) !== params.responseErrorDigest
        || digestValue(retained.response.error) !== params.responseErrorDigest) throw Error('unavailable');
      proof = materializeTurnRejectionProof({consumer_id: metadata.consumer_id, thread_id: params.threadId,
        request_key: params.requestKey, request_binding_digest: params.requestBindingDigest,
        connection_epoch_digest: connectionEpochDigest, response_digest: retained.response_digest,
        response_error_digest: params.responseErrorDigest});
    } catch { /* Missing/stale/undurable provenance never becomes a rejection proof. */ }
    emitClient(proof ? {jsonrpc: '2.0', id: message.id, result: proof} : jsonRpcError(message.id ?? null, -32093,
      'Turn rejection is not verified', {reason_codes: ['gateway.turn-rejection-unverified'], authority_effect: 'none'}));
  }
  function deriveTurnRejectionHistory(query) {
    let proof=null;
    try {
      if(!acknowledgedReaderAvailable()
        || hasDurableHistoryJournal()!==true || !validTurnRejectionHistoryQuery(query)
        || query.currentConnectionEpochDigest!==connectionEpochDigest)throw Error('unavailable');
      const session=getStoredSession(),entry=stableRequests.get(query.requestKey);
      const threadRef=`backend-thread:${digestValue(query.threadId)}`;
      const stored=session?.requests?.filter(row=>row.request_key===query.requestKey);
      if(session?.status!=='active' || session.fault!==null || !Array.isArray(session.pending_history_audits)
        || session.pending_history_audits.length || pendingHostReads.size || pendingAutoCompactionReads.size
        || pendingHostSteers.size || pendingThreadCreations.size || pendingPreAcceptanceEvents.length
        || unsettledCompaction() || unsettledThreadCreation() || !backendThreadOwned(metadata.consumer_id,threadRef)
        || !entry || entry.method!=='turn/start' || entry.status!=='complete' || entry.generated
        || entry.pre_dispatch_rejection!==true || entry.model_entry_proof || entry.native_acceptance
        || entry.thread_ref!==threadRef || entry.binding_digest!==query.requestBindingDigest
        || !Array.isArray(stored) || stored.length!==1)throw Error('unavailable');
      const row=stored[0],provenance=row.native_dispatch_provenance;
      if(!nativeDispatchProvenanceMatches(provenance,row,metadata.consumer_id,backendAdapter.adapter_id,metadata.lane)
        || digestValue(entry.native_dispatch_provenance)!==digestValue(provenance)
        || provenance.connection_epoch_digest!==query.connectionEpochDigest
        || row.status!=='complete' || row.pre_dispatch_rejection!==true || row.model_entry_proof || row.native_acceptance
        || !isRecord(row.response?.error) || !isRecord(entry.response?.error)
        || Object.hasOwn(row.response,'result') || Object.hasOwn(entry.response,'result')
        || row.response_digest!==digestValue(row.response) || entry.response_digest!==digestValue(entry.response)
        || row.response_digest!==entry.response_digest || digestValue(row.response.error)!==query.responseErrorDigest
        || digestValue(entry.response.error)!==query.responseErrorDigest
        || hostObservationsForConsumer().some(observation=>observation.kind==='turn-start-accepted'
          && observation.request_key_digest===digestValue(query.requestKey)))throw Error('unavailable');
      const attempts=session.requests.filter(request=>request.method==='turn/start' && request.thread_ref===threadRef);
      // No inferred chronology for legacy/generated/unsettled turn attempts.
      if(attempts.some(request=>!nativeDispatchProvenanceMatches(request.native_dispatch_provenance,request,
        metadata.consumer_id,backendAdapter.adapter_id,metadata.lane) || !['complete','recovered'].includes(request.status)))throw Error('unavailable');
      const original=materializeTurnRejectionProof({consumer_id:metadata.consumer_id,thread_id:query.threadId,
        request_key:query.requestKey,request_binding_digest:query.requestBindingDigest,
        connection_epoch_digest:provenance.connection_epoch_digest,response_digest:row.response_digest,
        response_error_digest:query.responseErrorDigest});
      if(original.rejection_digest!==query.rejectionDigest)throw Error('unavailable');
      proof=materializeTurnRejectionHistory({original_rejection:original,dispatch_provenance:provenance,
        current_connection_epoch_digest:connectionEpochDigest,
        // Capture precedes this response delivery and its ACK journal entries.
        // Historical fingerprint only; NOT post-response freshness/hold release.
        session_snapshot_digest:digestValue(session),
        latest_thread_dispatch_ordinal:Math.max(...attempts.map(request=>request.native_dispatch_provenance.dispatch_ordinal))});
    }catch{/* Unverified historical evidence stays unavailable, never repaired. */}
    return proof;
  }
  function handleTurnRejectionHistoryRequest(message,metadataRequestKey) {
    const proof=Object.hasOwn(message,'id') && metadataRequestKey===null?deriveTurnRejectionHistory(message.params):null;
    emitClient(proof?{jsonrpc:'2.0',id:message.id,result:proof}:jsonRpcError(message.id??null,-32093,
      'Turn rejection history is not verified',{reason_codes:['gateway.turn-rejection-history-unverified'],authority_effect:'none'}));
  }
  function deriveNativeTurnHistory(q,batch=null) {
    let proof=null;
    try {
      if(batch!==null && (batch!==activeRecoveryBatch || batch.revision!==recoveryBatchRevision))throw Error('unavailable');
      if(!acknowledgedReaderAvailable()
        || hasDurableHistoryJournal()!==true || !validNativeTurnHistoryQuery(q)
        || q.currentConnectionEpochDigest!==connectionEpochDigest)throw Error('unavailable');
      const session=getStoredSession(),entry=stableRequests.get(q.requestKey),capture=(batch?.captures??currentNativeHistories).get(q.requestKey);
      const threadRef=`backend-thread:${digestValue(q.threadId)}`,rows=session?.requests?.filter(r=>r.request_key===q.requestKey);
      if(session?.status!=='active' || session.fault!==null || session.pending_history_audits?.length!==0
        || pendingHostReads.size || pendingAutoCompactionReads.size || pendingHostSteers.size || pendingThreadCreations.size
        || pendingPreAcceptanceEvents.length || unsettledCompaction() || unsettledThreadCreation()
        || [...serverRequests.values()].some(r=>r.status!=='forwarded') || !backendThreadOwned(metadata.consumer_id,threadRef)
        || !entry || entry.method!=='turn/start' || entry.generated || entry.status!=='complete'
        || !Array.isArray(rows) || rows.length!==1 || !capture || (batch?recoveryBatchRevision:nativeHistoryRevision)===null
        || capture.revision!==(batch?recoveryBatchRevision:nativeHistoryRevision) || capture.epoch!==connectionEpochDigest
        || capture.attachment!==reconnectCount)throw Error('unavailable');
      const row=rows[0],p=row.native_dispatch_provenance,receipt=row.model_entry_proof?.receipt;
      if(row.status!=='complete' || row.pre_dispatch_rejection || entry.pre_dispatch_rejection
        || row.thread_ref!==threadRef || entry.thread_ref!==threadRef || row.binding_digest!==q.requestBindingDigest
        || entry.binding_digest!==row.binding_digest || !nativeDispatchProvenanceMatches(p,row,metadata.consumer_id,backendAdapter.adapter_id,metadata.lane)
        || digestValue(entry.native_dispatch_provenance)!==digestValue(p) || p.connection_epoch_digest!==q.connectionEpochDigest
        || !verifyCodexModelEntryReceipt(receipt,{request_binding_digest:row.binding_digest}) || receipt.source!=='direct'
        || receipt.thread_ref!==threadRef || !isRecord(row.response?.result) || !isRecord(entry.response?.result)
        || Object.hasOwn(row.response,'error') || Object.hasOwn(entry.response,'error')
        || row.response.result.turn?.id!==q.nativeTurnId || entry.response.result.turn?.id!==q.nativeTurnId
        || row.response_digest!==digestValue(row.response) || entry.response_digest!==digestValue(entry.response)
        || row.response_digest!==entry.response_digest)throw Error('unavailable');
      const observations=hostObservationsForConsumer(),accepted=observations.filter(o=>o.kind==='turn-start-accepted'
        && o.request_key_digest===digestValue(q.requestKey));
      if(accepted.length!==1 || accepted[0].thread_ref!==threadRef || accepted[0].turn_ref!==digestValue(q.nativeTurnId)
        || accepted[0].request_digest!==row.binding_digest)throw Error('unavailable');
      const h=capture.observation,terminals=observations.filter(o=>['turn-history-verified','turn-completion-observed'].includes(o.kind)
        && o.thread_ref===threadRef && o.turn_ref===accepted[0].turn_ref);
      if(!['completed','failed','interrupted'].includes(h.turn_status) || h.request_key_digest!==accepted[0].request_key_digest
        || h.request_digest!==row.binding_digest || !terminals.some(o=>o.kind==='turn-history-verified' && o.turn_status===h.turn_status)
        || terminals.some(o=>o.request_key_digest!==h.request_key_digest || o.request_digest!==h.request_digest
          || o.turn_status!=='inProgress' && o.turn_status!==h.turn_status))throw Error('unavailable');
      const attempts=session.requests.filter(r=>r.method==='turn/start' && r.thread_ref===threadRef);
      if(attempts.some(r=>!nativeDispatchProvenanceMatches(r.native_dispatch_provenance,r,metadata.consumer_id,backendAdapter.adapter_id,metadata.lane)
        || !['complete','recovered'].includes(r.status)) || session.requests.some(r=>r.thread_ref===threadRef
          && mutatesBackendThread(r.method) && !['complete','recovered'].includes(r.status)))throw Error('unavailable');
      const original=materializeNativeAcknowledgement({thread_id:q.threadId,request_key:q.requestKey,native_turn_id:q.nativeTurnId,
        prompt_sha256:q.promptSha256,request_binding_digest:row.binding_digest,host_observation:accepted[0],
        model_entry_receipt:receipt,connection_epoch_digest:p.connection_epoch_digest});
      if(original.acknowledgement_digest!==q.acknowledgementDigest)throw Error('unavailable');
      proof=materializeNativeTurnHistory({original_acknowledgement:original,dispatch_provenance:p,current_native_history:h,
        current_connection_epoch_digest:connectionEpochDigest,session_snapshot_digest:digestValue(session),
        latest_thread_dispatch_ordinal:Math.max(...attempts.map(r=>r.native_dispatch_provenance.dispatch_ordinal))});
    }catch{/* Unknown history never becomes live ACK, admission or a writer release. */}
    return proof;
  }
  function handleNativeTurnHistoryRequest(message,metadataRequestKey) {
    const proof=Object.hasOwn(message,'id') && metadataRequestKey===null?deriveNativeTurnHistory(message.params):null;
    emitClient(proof?{jsonrpc:'2.0',id:message.id,result:proof}:jsonRpcError(message.id??null,-32093,
      'Native turn history is not verified',{reason_codes:['gateway.native-turn-history-unverified'],authority_effect:'none'}));
  }
  function recoveryBatchCore() {
    const s=getStoredSession();
    return digestValue({consumer_id:metadata.consumer_id,lane:metadata.lane,epoch:connectionEpochDigest,attachment:reconnectCount,
      status:s?.status,fault:s?.fault,backend:s?.backend_process_identity,thread_refs:s?.thread_refs,
      requests:s?.requests,host_observations:s?.host_observations,conversation_bindings:s?.conversation_binding_events,
      server_requests:s?.server_requests,pending_history_audits:s?.pending_history_audits,
      semantic_state:wrapper.inspectState()});
  }
  function assertRecoveryBatch(batch) {
    if(batch!==activeRecoveryBatch || batch.revision!==recoveryBatchRevision || batch.epoch!==connectionEpochDigest
      || batch.attachment!==reconnectCount || !acknowledgedReaderAvailable() || !hasDurableHistoryJournal()
      || retainedProtocolBytes()>maxRetainedBytes)throw Error('gateway.recovery-history-batch-stale');
    if(batch.proof && recoveryBatchCore()!==batch.proof.gateway_core_digest)throw Error('gateway.recovery-history-batch-stale');
  }
  function completeRecoveryCoverage(coverage) {
    const session=getStoredSession(),rows=[...coverage.accepted,...coverage.retired];
    if(session?.status!=='active' || session.fault!==null || session.pending_history_audits?.length!==0
      || pendingHostReads.size || pendingHostRequests.size || pendingHostSteers.size || pendingThreadCreations.size
      || pendingAutoCompactionReads.size || pendingPreAcceptanceEvents.length || unsettledCompaction() || unsettledThreadCreation()
      || [...serverRequests.values()].some(r=>r.status!=='forwarded') || !isCodexAppServerWrapper(wrapper)
      || typeof wrapper.historicalTurnCheckpoint!=='function' || typeof wrapper.historicalCompletedObjectiveCheckpoint!=='function'
      || coverage.current_connection_epoch_digest!==connectionEpochDigest
      || [coverage.unsettled.pending_turn_digest,coverage.unsettled.pending_acknowledgement_digest,coverage.unsettled.pending_steer_digest].some(v=>v!==null)
      || coverage.owner_posture.retirement_faulted || coverage.owner_posture.retirement_in_flight || coverage.owner_posture.admission_window_present
      || coverage.accepted.some(r=>r.admission_status!=='consumed')
      || coverage.thread_ids.length!==session.thread_refs.length
      || coverage.thread_ids.some(t=>!session.thread_refs.includes(`backend-thread:${digestValue(t)}`))
      || rows.length===0 || rows.some(r=>r.missing_qualification!==null || !backendThreadOwned(metadata.consumer_id,`backend-thread:${digestValue(r.thread_id)}`))
      || coverage.staged.some(r=>r.missing_qualification!==null || r.status==='replaced'
        || r.status==='consumed' && r.terminal_status===null))throw Error('gateway.recovery-history-coverage-unverified');
    const attempts=session.requests.filter(r=>r.method==='turn/start');
    if(attempts.length!==rows.length || attempts.some(r=>r.generated || r.status!=='complete'
      || !rows.some(row=>row.request_key===r.request_key && `backend-thread:${digestValue(row.thread_id)}`===r.thread_ref)
      || !nativeDispatchProvenanceMatches(r.native_dispatch_provenance,r,metadata.consumer_id,backendAdapter.adapter_id,metadata.lane)))
      throw Error('gateway.recovery-history-coverage-unverified');
    // No implicit qualification of settled same-turn steering/compaction or
    // other unmodeled writes, even when native turn IDs happen to match.
    const qualifiedCreation=r=>{
      const a=r.creation_acceptance,entry=stableRequests.get(r.request_key);
      if(r.method!=='thread/start' || r.status!=='complete' || r.generated || !a || entry?.status!=='complete'
        || a.request_key!==r.request_key || a.request_digest!==r.binding_digest
        || digestValue(entry.creation_acceptance)!==digestValue(a) || r.response_digest!==digestValue(r.response)
        || digestValue(entry.response)!==digestValue(r.response) || r.response?.error
        || r.response?.result?.thread?.id!==a.thread_id || !coverage.thread_ids.includes(a.thread_id)
        || !backendThreadOwned(metadata.consumer_id,`backend-thread:${digestValue(a.thread_id)}`))return false;
      const {acceptance_digest,...material}=a;return digestValue(material)===acceptance_digest;
    };
    if(session.requests.some(r=>r.method!=='turn/start' && mutatesBackendThread(r.method)
      && !qualifiedCreation(r) && !isKnownEmptyThreadRetention(r,session.requests) && !isKnownEmptyThreadResume(r,session.requests)
      && !isKnownTerminalThreadResume(r,session.requests,session.host_observations)
      && !isKnownTerminalTurnInterrupt(r,session.requests,session.host_observations,coverage.thread_ids)))
      throw Error('gateway.recovery-history-unmodeled-mutation');
  }
  async function readRecoveryBatchThread(batch,threadId) {
    assertRecoveryBatch(batch);
    const id=`are-recovery-history:${randomUUID()}`;
    if(pendingHostRequests.has(id) || upstreamRequests.has(id) || [...stableRequests.values()].some(r=>
      [r.client_id,r.wrapper_id,r.upstream_id].some(v=>String(v)===id)) || String(batch.client_id)===id)
      throw Error('gateway.recovery-history-id-collision');
    const message={jsonrpc:'2.0',id,method:'thread/read',params:{threadId,includeTurns:true}};
    let resolveRead,rejectRead;
    const response=new Promise((resolve,reject)=>{resolveRead=resolve;rejectRead=reject;});
    pendingRecoveryReads.set(id,{batch,thread_id:threadId,resolve:resolveRead,reject:rejectRead});
    if(!trackHostRead(message,id,'recovery-batch') || !forwardHostMessage(message)) {
      pendingRecoveryReads.delete(id);throw Error('gateway.recovery-history-read-unavailable');
    }
    await response;assertRecoveryBatch(batch);
  }
  async function handleRecoveryHistoryBatch(message,requestKey) {
    let batch=null,timer,phase='input';
    try {
      if(!Object.hasOwn(message,'id') || requestKey!==null || !validRecoveryBatchQuery(message.params)
        || !acknowledgedReaderAvailable() || !hasDurableHistoryJournal())throw Error('unavailable');
      invalidateRecoveryBatch();phase='coverage';completeRecoveryCoverage(message.params);
      if(recoveryBatchRevision===null)throw Error('unavailable');
      batch={coverage:freezeResult(message.params),revision:recoveryBatchRevision,epoch:connectionEpochDigest,
        attachment:reconnectCount,captures:new Map(),threadHistories:[],client_id:message.id,proof:null};activeRecoveryBatch=batch;
      assertRecoveryBatch(batch);
      // One cumulative deadline across ALL reads. A timed out owned read stops
      // its transport: late replies cannot be reused or leak internal IDs.
      timer=setTimeout(()=>stop('gateway.recovery-history-deadline'),30000);
      const accepted=[],retired=[],staged=[];
      phase='native-semantic';
      for(const threadId of batch.coverage.thread_ids) {
        await readRecoveryBatchThread(batch,threadId);
        for(const row of batch.coverage.accepted.filter(r=>r.thread_id===threadId)) {
          const history=deriveNativeTurnHistory(row.query,batch),receipt=history?.original_acknowledgement.model_entry_receipt;
          if(!history)throw Error('unverified');
          const semantic=wrapper.historicalTurnCheckpoint({thread_id:threadId,turn_id:row.query.nativeTurnId,
            request_binding_digest:row.query.requestBindingDigest,prompt_sha256:row.query.promptSha256,receipt});
          if(!semantic)throw Error('unverified');
          accepted.push({record_digest:row.record_digest,request_key:row.request_key,history_digest:history.history_digest,
            semantic_checkpoint_digest:semantic.checkpoint_digest,terminal_status:history.current_native_history.turn_status});
        }
      }
      for(const row of batch.coverage.retired) {
        phase='retired';
        const history=deriveTurnRejectionHistory(row.query);if(!history)throw Error('unverified');
        retired.push({record_digest:row.record_digest,request_key:row.request_key,history_digest:history.history_digest});
      }
      for(const row of batch.coverage.staged) {
        phase='staged-origin';
        const association=row.origin_association;
        const original=batch.coverage.accepted.find(r=>digestValue(r.request_key)===association.request_key_digest
          && digestValue(r.query.nativeTurnId)===association.native_turn_ref);
        const history=original && deriveNativeTurnHistory(original.query,batch),ack=history?.original_acknowledgement;
        const origin=ack && wrapper.historicalCompletedObjectiveCheckpoint({thread_id:ack.thread_id,turn_id:ack.native_turn_id,
          request_key:ack.request_key,request_binding_digest:ack.request_binding_digest,prompt_sha256:ack.prompt_sha256,receipt:ack.model_entry_receipt});
        if(!origin || original.record_digest!==association.accepted_turn_digest || origin.original_origin_digest!==association.origin_digest
          || origin.completion_checkpoint_digest!==association.completion_checkpoint_digest
          || origin.completion_frontier_digest!==association.completion_frontier_digest
          || origin.completion_message_digest!==association.completion_message_digest)throw Error('unverified');
        if(row.status==='consumed') {
          phase='staged-continuation';
          const turn=batch.coverage.accepted.find(r=>r.thread_id===row.thread_id && digestValue(r.query.nativeTurnId)===row.native_turn_ref);
          const turnHistory=turn && deriveNativeTurnHistory(turn.query,batch),a=turnHistory?.original_acknowledgement;
          const semantic=a && wrapper.historicalTurnCheckpoint({thread_id:a.thread_id,turn_id:a.native_turn_id,
            request_binding_digest:a.request_binding_digest,prompt_sha256:a.prompt_sha256,receipt:a.model_entry_receipt});
          if(!semantic || digestValue(semantic.continuation_reference)!==digestValue(row.dispatch_reference)
            || a.prompt_sha256!==row.reply_transport_sha256 || turnHistory.current_native_history.turn_status!==row.terminal_status)throw Error('unverified');
        }
        staged.push({record_digest:row.record_digest,handoff_digest:row.handoff_digest,origin_checkpoint_digest:origin.history_digest});
      }
      phase='publication';assertRecoveryBatch(batch);completeRecoveryCoverage(batch.coverage);
      batch.proof=materializeRecoveryHistoryBatch({batch_id:digestValue(randomUUID()),coverage_digest:batch.coverage.coverage_digest,
        private_record_digest:batch.coverage.private_record_digest,connection_epoch_digest:batch.epoch,revision:batch.revision,
        gateway_core_digest:recoveryBatchCore(),thread_histories:batch.threadHistories,accepted,retired,staged});
      assertRecoveryBatch(batch);emitClient({jsonrpc:'2.0',id:message.id,result:batch.proof});
    }catch {
      invalidateRecoveryBatch();
      if(pendingRecoveryReads.size)stop('gateway.recovery-history-read-cancelled');
      if(!closed)emitClient(jsonRpcError(message.id??null,-32093,'Recovery history batch is not verified',
        {reason_codes:['gateway.recovery-history-batch-unverified',`gateway.recovery-history-stage-${phase}`],authority_effect:'none'}));
    }finally{clearTimeout(timer);}
  }
  function handleRecoveryHistoryBatchCheck(message,requestKey) {
    let proof=null;
    try {
      const batch=activeRecoveryBatch,q=message.params;
      if(!Object.hasOwn(message,'id') || requestKey!==null || !validRecoveryBatchCheck(q)
        || !batch?.proof || q.batch_id!==batch.proof.batch_id || q.batch_digest!==batch.proof.batch_digest
        || q.connection_epoch_digest!==connectionEpochDigest)throw Error('unavailable');
      assertRecoveryBatch(batch);completeRecoveryCoverage(batch.coverage);proof=batch.proof;
    }catch{invalidateRecoveryBatch();}
    emitClient(proof?{jsonrpc:'2.0',id:message.id,result:{schema_version:'are.gateway-recovery-history-batch-check/v1',
      batch_id:proof.batch_id,batch_digest:proof.batch_digest,connection_epoch_digest:proof.connection_epoch_digest,
      current:true,authority_effect:'none'}}:jsonRpcError(message.id??null,-32093,'Recovery history batch is stale',
      {reason_codes:['gateway.recovery-history-batch-stale'],authority_effect:'none'}));
  }
  function handleRecoveryHistoryReservation(message,requestKey) {
    try {
      const batch=activeRecoveryBatch,q=message.params;
      if(recoveryHistoryHold || !Object.hasOwn(message,'id') || requestKey!==null
        || !validRecoveryHistoryReservationQuery(q) || !batch?.proof
        || q.batch_id!==batch.proof.batch_id || q.batch_digest!==batch.proof.batch_digest
        || q.connection_epoch_digest!==connectionEpochDigest)throw Error('unavailable');
      assertRecoveryBatch(batch);completeRecoveryCoverage(batch.coverage);
      const hold=materializeRecoveryHistoryReservation(batch.proof,q,digestValue(randomUUID()));
      if(privateHistoryCommitObserver) {
        privateHistoryCommitCapture=privateHistoryCommitObserver.capture({coverage:batch.coverage,proof:batch.proof,
          reservation:hold,resume_token_digest:resumeTokenDigest});
        if(!isPrivateHistoryCommitCapture(privateHistoryCommitCapture) || privateHistoryCommitCapture.assert_original()!==true)
          throw Error('unavailable');
        assertRecoveryBatch(batch);
      }
      if(retainedProtocolBytes()+Buffer.byteLength(JSON.stringify(hold))>maxRetainedBytes)throw Error('unavailable');
      // Establish the in-process barrier BEFORE durable I/O. Uncertain append
      // must stop this writer; a committed journal hold is never rolled back.
      recoveryHistoryHold=hold;
      if(onDurableEvent('recovery-history-reserved',{reservation:hold})?.ok!==true
        || getStoredSession()?.recovery_history_hold?.reservation_digest!==hold.reservation_digest) {
        stop('gateway.recovery-history-reservation-not-durable');return;
      }
      emitClient({jsonrpc:'2.0',id:message.id,result:hold});
    }catch {
      privateHistoryCommitCapture?.close();privateHistoryCommitCapture=null;
      invalidateRecoveryBatch();
      if(recoveryHistoryHold){stop('gateway.recovery-history-reservation-uncertain');return;}
      emitClient(jsonRpcError(message.id??null,-32093,'Recovery history reservation is not verified',
        {reason_codes:['gateway.recovery-history-reservation-unverified'],authority_effect:'none'}));
    }
  }
  function handleRecoveryHistoryConfirmation(message,requestKey) {
    try {
      const q=message.params,batch=activeRecoveryBatch;
      if(!recoveryHistoryHold || recoveryHistoryConfirmation || !Object.hasOwn(message,'id') || requestKey!==null
        || !validRecoveryHistoryConfirmationQuery(q) || digestValue(q)!==digestValue(recoveryHistoryConfirmationQuery(recoveryHistoryHold))
        || !batch?.proof || !isPrivateHistoryCommitCapture(privateHistoryCommitCapture))throw Error('unavailable');
      assertRecoveryBatch(batch);completeRecoveryCoverage(batch.coverage);
      const observation=privateHistoryCommitCapture.verify_committed();
      assertRecoveryBatch(batch);
      const confirmation=materializeRecoveryHistoryConfirmation(recoveryHistoryHold,observation);
      if(retainedProtocolBytes()+Buffer.byteLength(JSON.stringify(confirmation))>maxRetainedBytes)throw Error('unavailable');
      if(onDurableEvent('recovery-history-confirmed',{confirmation})?.ok!==true
        || getStoredSession()?.recovery_history_confirmation?.confirmation_digest!==confirmation.confirmation_digest)
        throw Error('durability');
      privateHistoryCommitCapture.assert_committed();assertRecoveryBatch(batch);
      recoveryHistoryConfirmation=confirmation;
      emitClient({jsonrpc:'2.0',id:message.id,result:confirmation});
    }catch {
      // Failure is absorbing once reserved. Even physically committed journal
      // evidence cannot imply FINISH, release or a successful private fsync.
      stop('gateway.recovery-history-confirmation-unverified');
    }
  }
  function handleRecoveryHistoryFinish(message,requestKey) {
    try {
      if(!Object.hasOwn(message,'id') || requestKey!==null || !recoveryHistoryConfirmation || recoveryHistoryFinish
        || !validPrivateHistoryWriterSuccess(message.params) || !isPrivateHistoryCommitCapture(privateHistoryCommitCapture))throw Error('unavailable');
      assertRecoveryBatch(activeRecoveryBatch);completeRecoveryCoverage(activeRecoveryBatch.coverage);
      privateHistoryCommitCapture.verify_writer_success(message.params,recoveryHistoryConfirmation);
      const finish=materializeHistoryFinish(message.params,deliverySequence+1);
      if(retainedProtocolBytes()+Buffer.byteLength(JSON.stringify(finish))+Buffer.byteLength(JSON.stringify(message.params))>maxRetainedBytes)
        throw Error('capacity');
      if(onDurableEvent('recovery-history-finish',{finish,writer_success:message.params})?.ok!==true
        || getStoredSession()?.recovery_history_finish?.finish_receipt_digest!==finish.finish_receipt_digest)throw Error('durability');
      privateHistoryCommitCapture.assert_committed();assertRecoveryBatch(activeRecoveryBatch);recoveryHistoryFinish=finish;
      recoveryHistoryWriterSuccess=freezeResult(message.params);
      emitClient({jsonrpc:'2.0',id:message.id,result:finish});
    }catch{stop('gateway.recovery-history-finish-unverified');}
  }
  function handleRecoveryHistoryFinishAckGet(message,requestKey) {
    try {
      if(!Object.hasOwn(message,'id') || requestKey!==null || !recoveryHistoryFinish || !recoveryHistoryFinishAck
        || !validHistoryFinishAckQuery(message.params) || digestValue(message.params)!==digestValue(historyFinishAckQuery(recoveryHistoryFinish)))
        throw Error('unavailable');
      assertRecoveryBatch(activeRecoveryBatch);privateHistoryCommitCapture.assert_committed();
      if(getStoredSession()?.recovery_history_finish_acknowledgement?.acknowledgement_digest!==recoveryHistoryFinishAck.acknowledgement_digest)
        throw Error('durability');
      emitClient({jsonrpc:'2.0',id:message.id,result:recoveryHistoryFinishAck});
    }catch{stop('gateway.recovery-history-finish-ack-unverified');}
  }
  function handleRecoveryHistoryRelease(message,requestKey) {
    try {
      if(!Object.hasOwn(message,'id') || requestKey!==null || !recoveryHistoryFinishAck || recoveryHistoryRelease
        || !validHistoryReleaseRequest(message.params) || !isPrivateHistoryCommitCapture(privateHistoryCommitCapture))throw Error('unavailable');
      assertRecoveryBatch(activeRecoveryBatch);completeRecoveryCoverage(activeRecoveryBatch.coverage);
      privateHistoryCommitCapture.verify_release(message.params,recoveryHistoryWriterSuccess,recoveryHistoryFinishAck);
      const release=materializeHistoryRelease(message.params,deliverySequence+1);
      if(retainedProtocolBytes()+Buffer.byteLength(JSON.stringify(release))+Buffer.byteLength(JSON.stringify(message.params))>maxRetainedBytes)throw Error('capacity');
      if(onDurableEvent('recovery-history-release',{release,request:message.params})?.ok!==true
        || getStoredSession()?.recovery_history_release?.release_digest!==release.release_digest)throw Error('durability');
      privateHistoryCommitCapture.assert_committed();assertRecoveryBatch(activeRecoveryBatch);
      recoveryHistoryRelease=release;recoveryHistoryReleaseRequest=freezeResult(message.params);emitClient({jsonrpc:'2.0',id:message.id,result:release});
    }catch{stop('gateway.recovery-history-release-unverified');}
  }
  function handleRecoveryHistoryReleaseAckGet(message,requestKey) {
    try {
      if(!Object.hasOwn(message,'id') || requestKey!==null || !recoveryHistoryReleaseAck || !validHistoryReleaseAckQuery(message.params)
        || digestValue(message.params)!==digestValue(historyReleaseAckQuery(recoveryHistoryRelease)))throw Error('unavailable');
      assertRecoveryBatch(activeRecoveryBatch);privateHistoryCommitCapture.verify_release(recoveryHistoryReleaseRequest,recoveryHistoryWriterSuccess,recoveryHistoryFinishAck);
      if(getStoredSession()?.recovery_history_release_acknowledgement?.acknowledgement_digest!==recoveryHistoryReleaseAck.acknowledgement_digest)throw Error('durability');
      emitClient({jsonrpc:'2.0',id:message.id,result:recoveryHistoryReleaseAck});
    }catch{stop('gateway.recovery-history-release-ack-unverified');}
  }
  function handlePreparedPromptRequest(message, metadataRequestKey) {
    const reject = reason => emitClient(jsonRpcError(message.id ?? null, -32093,
      'Gateway prepared prompt is not verified', {reason_codes: [reason], authority_effect: 'none'}));
    if (backendAdapter.adapter_id !== 'codex-app-server/v1' || metadata.lane !== 'interaction-bound'
      || !requireModelEntryReceipt || !Object.hasOwn(message, 'id') || metadataRequestKey !== null
      || expectedCodexVersion && initialization.status !== 'complete') {
      reject('gateway.prepared-prompt-unavailable'); return;
    }
    const params = message.params;
    const continuation = Object.hasOwn(params ?? {}, 'inputDigest');
    const continuationFields = {input_digest: params?.inputDigest, entry_digest: params?.entryDigest,
      handoff_digest: params?.handoffDigest, semantic_binding_digest: params?.semanticBindingDigest};
    const acknowledged = Object.hasOwn(params ?? {}, 'nativeTurnId');
    const acknowledgementFields = {native_turn_id: params?.nativeTurnId, acknowledgement_digest: params?.acknowledgementDigest,
      connection_epoch_digest: params?.connectionEpochDigest};
    const expected = {thread_id: params?.threadId, request_key: params?.requestKey,
      request_binding_digest: params?.requestBindingDigest, prompt_sha256: params?.promptSha256,
      ...(continuation ? continuationFields : {}), ...(acknowledged ? acknowledgementFields : {})};
    const paramKeys = ['threadId','requestKey','requestBindingDigest','promptSha256',
      ...(continuation ? ['inputDigest','entryDigest','handoffDigest','semanticBindingDigest'] : []),
      ...(acknowledged ? ['nativeTurnId','acknowledgementDigest','connectionEpochDigest'] : [])];
    if (!isRecord(params) || Object.keys(params).sort().join(',') !== paramKeys.sort().join(',')
      || !validPreparedPromptQuery(expected)) { reject('gateway.prepared-prompt-params-invalid'); return; }
    const threadRef = `backend-thread:${digestValue(params.threadId)}`;
    const entry = stableRequests.get(params.requestKey), receipt = entry?.model_entry_proof?.receipt;
    if (!backendThreadOwned(metadata.consumer_id, threadRef) || entry?.method !== 'turn/start'
      || entry.status !== (acknowledged ? 'complete' : 'pending') || entry.thread_ref !== threadRef
      || entry.binding_digest !== params.requestBindingDigest || receipt?.source !== 'direct'
      || !verifyCodexModelEntryReceipt(receipt, {request_binding_digest: params.requestBindingDigest})) {
      reject('gateway.prepared-prompt-binding-mismatch'); return;
    }
    let matched = false;
    let actualReference = null;
    const acknowledgement = acknowledged ? liveNativeAcknowledgement(expected) : null;
    if (acknowledged && (!acknowledgement || acknowledgement.acknowledgement_digest !== expected.acknowledgement_digest
      || acknowledgement.connection_epoch_digest !== expected.connection_epoch_digest)) {
      reject('gateway.prepared-acknowledgement-unverified'); return;
    }
    const ownerExpected = {...expected, receipt, ...(acknowledged ? {acknowledgement} : {})};
    try {matched = wrapper.preparedPromptMatches?.(ownerExpected) === true;}
    catch { /* Unavailable owner evidence never admits an advisory fallback. */ }
    if (!matched) { reject('gateway.prepared-prompt-owner-unverified'); return; }
    if (continuation) {
      // Never echo caller hashes as owner proof. The wrapper must derive the
      // reference from the single current checkpointed native pending state.
      try {actualReference = wrapper.preparedContinuationReference?.(ownerExpected) ?? null;}
      catch { /* No v1/advisory fallback for an unavailable continuation join. */ }
      if (actualReference?.schema_version !== 'are.continuation-dispatch-reference/v1'
        || Object.keys(actualReference).sort().join(',') !== 'entry_digest,handoff_digest,input_digest,schema_version,semantic_binding_digest'
        || Object.keys(continuationFields).some(key => actualReference[key] !== continuationFields[key])) {
        reject('gateway.prepared-continuation-owner-unverified'); return;
      }
    }
    const {schema_version: ignoredReferenceSchema, ...actualFields} = actualReference ?? {};
    const live = acknowledged ? {acknowledgement,
      binding_checkpoint_digest: wrapper.acknowledgedPreparedCheckpoint?.(ownerExpected)?.binding_checkpoint_digest} : null;
    emitClient({jsonrpc: '2.0', id: message.id, result: materializePreparedPromptEvidence({...expected, ...actualFields}, receipt, live)});
  }

  function handleSteerOutcomeRequest(message, metadataRequestKey) {
    const reject = reason => emitClient(jsonRpcError(message.id ?? null, -32093,
      "Gateway steering outcome is not verified", {reason_codes: [reason], authority_effect: "none"}));
    if (backendAdapter.adapter_id !== "codex-app-server/v1" || metadata.lane !== "interaction-bound"
      || continuityMode !== ACKNOWLEDGED_CONTINUITY_MODE || !Object.hasOwn(message, "id")
      || metadataRequestKey !== null || !isRecord(message.params)
      || (expectedCodexVersion && initialization.status !== "complete")) {
      reject("gateway.steer-outcome-unavailable");
      return;
    }
    const {threadId, expectedTurnId, requestKey} = message.params;
    const bounded = value => nonEmptyString(value) && value === value.trim()
      && Buffer.byteLength(value, "utf8") <= 256;
    if (Object.keys(message.params).sort().join(",") !== "expectedTurnId,requestKey,threadId"
      || !bounded(threadId) || !bounded(expectedTurnId) || !bounded(requestKey)) {
      reject("gateway.steer-outcome-params-invalid");
      return;
    }
    const threadRef = `backend-thread:${digestValue(threadId)}`;
    if (!backendThreadOwned(metadata.consumer_id, threadRef)) {
      reject("gateway.steer-outcome-thread-unowned");
      return;
    }
    const entry = stableRequests.get(requestKey);
    if (!entry) {
      emitClient({jsonrpc: "2.0", id: message.id, result: {
        schema_version: GATEWAY_STEER_OUTCOME_SCHEMA, disposition: "unrecorded", authority_effect: "none"}});
      return;
    }
    if (entry.method !== "turn/steer" || entry.thread_ref !== threadRef) {
      reject("gateway.steer-outcome-request-unbound");
      return;
    }
    const accepted = hostObservationsForConsumer().some(observation =>
      observation.kind === "steer-accepted" && observation.thread_ref === threadRef
      && observation.turn_ref === digestValue(expectedTurnId)
      && observation.request_key_digest === digestValue(requestKey)
      && observation.request_digest === entry.binding_digest);
    const degraded = wrapper.inspectState?.()?.degraded_steer_threads?.includes(threadId) === true;
    let disposition = "unverified";
    if (entry.status === "complete" && entry.response?.error) disposition = "rejected";
    else if (accepted && entry.status === "complete"
      && entry.response?.result?.turnId === expectedTurnId && !degraded) disposition = "settled-accepted";
    else if (accepted) disposition = "host-accepted-unreconciled";
    else if (entry.status === "outcome-unknown") disposition = "outcome-unknown";
    else if (["preparing", "pending"].includes(entry.status)) disposition = "pending";
    emitClient({jsonrpc: "2.0", id: message.id, result: {
      schema_version: GATEWAY_STEER_OUTCOME_SCHEMA, disposition, authority_effect: "none"}});
  }

  function handleThreadCreationRecoveryRequest(message, metadataRequestKey) {
    const reject = (reason) => emitClient(jsonRpcError(message.id ?? null, -32093,
      "Gateway thread creation recovery is not verified", {reason_codes: [reason], authority_effect: "none"}));
    if (backendAdapter.adapter_id !== "codex-app-server/v1" || metadata.lane !== "interaction-bound"
      || !Object.hasOwn(message, "id") || metadataRequestKey !== null
      || !isRecord(message.params) || (expectedCodexVersion && initialization.status !== "complete")) {
      reject("gateway.creation-recovery-unavailable");
      return;
    }
    if (message.method === GATEWAY_THREAD_CREATION_RECOVERY_GET) {
      const params = message.params;
      if (Object.keys(params).sort().join(",") !== "requestBindingDigest,requestKey"
        || !nonEmptyString(params.requestKey) || !/^[0-9a-f]{64}$/.test(params.requestBindingDigest ?? "")) {
        reject("gateway.creation-recovery-get-invalid");
        return;
      }
      const entry = stableRequests.get(params.requestKey);
      const acceptance = entry?.creation_acceptance;
      if (!entry || entry.method !== "thread/start" || !["outcome-unknown", "recovered"].includes(entry.status)
        || entry.binding_digest !== params.requestBindingDigest || !acceptance
        || acceptance.request_digest !== entry.binding_digest
        || !backendThreadOwned(metadata.consumer_id, `backend-thread:${digestValue(acceptance.thread_id)}`)) {
        reject("gateway.creation-recovery-acceptance-required");
        return;
      }
      const history = entry.creation_history;
      if (!history) {
        emitClient({jsonrpc: "2.0", id: message.id,
          result: {thread_id: acceptance.thread_id, history_verified: false}});
        return;
      }
      const material = {schema_version: GATEWAY_THREAD_CREATION_RECOVERY_SCHEMA,
        request_key: entry.request_key, request_digest: entry.binding_digest,
        thread_id: acceptance.thread_id, acceptance_digest: acceptance.acceptance_digest,
        history_response_digest: history.history_response_digest, authority_effect: "none"};
      emitClient({jsonrpc: "2.0", id: message.id,
        result: {thread_id: acceptance.thread_id, history_verified: true,
          receipt: {...material, receipt_digest: digestValue(material)}}});
      return;
    }
    const receipt = message.params.receipt;
    if (Object.keys(message.params).join(",") !== "receipt" || !isRecord(receipt)
      || Object.keys(receipt).sort().join(",") !== "acceptance_digest,authority_effect,history_response_digest,receipt_digest,request_digest,request_key,schema_version,thread_id"
      || receipt.schema_version !== GATEWAY_THREAD_CREATION_RECOVERY_SCHEMA
      || receipt.authority_effect !== "none" || !nonEmptyString(receipt.request_key)
      || !nonEmptyString(receipt.thread_id) || receipt.thread_id !== receipt.thread_id.trim()
      || Buffer.byteLength(receipt.thread_id, "utf8") > 256
      || !["acceptance_digest", "history_response_digest", "receipt_digest", "request_digest"]
        .every((key) => /^[0-9a-f]{64}$/.test(receipt[key] ?? ""))) {
      reject("gateway.creation-recovery-confirm-invalid");
      return;
    }
    const {receipt_digest: receiptDigest, ...material} = receipt;
    const entry = stableRequests.get(receipt.request_key);
    if (digestValue(material) !== receiptDigest || !entry || entry.method !== "thread/start"
      || entry.binding_digest !== receipt.request_digest
      || entry.creation_acceptance?.thread_id !== receipt.thread_id
      || entry.creation_acceptance.acceptance_digest !== receipt.acceptance_digest
      || entry.creation_history?.history_response_digest !== receipt.history_response_digest
      || !backendThreadOwned(metadata.consumer_id, `backend-thread:${digestValue(receipt.thread_id)}`)) {
      reject("gateway.creation-recovery-confirm-binding-mismatch");
      return;
    }
    if (entry.status === "recovered") {
      if (entry.recovery?.receipt_digest !== receiptDigest) {
        reject("gateway.creation-recovery-confirm-binding-mismatch");
        return;
      }
      emitClient({jsonrpc: "2.0", id: message.id, result: {confirmed: true,
        recovery_digest: receiptDigest, already_confirmed: true}});
      return;
    }
    if (entry.status !== "outcome-unknown"
      || onDurableEvent("thread-creation-recovered", receipt)?.ok !== true) {
      reject("gateway.creation-recovery-confirm-not-durable");
      return;
    }
    entry.status = "recovered";
    entry.recovery = receipt;
    emitClient({jsonrpc: "2.0", id: message.id, result: {confirmed: true,
      recovery_digest: receiptDigest, already_confirmed: false}});
  }

  function verifiedOwnedRecoveryProof(threadId, threadRef, accepted, observations) {
    const requests = [...stableRequests.values()].filter(entry => entry.method === "turn/start"
      && entry.thread_ref === threadRef && digestValue(entry.request_key) === accepted.request_key_digest
      && entry.binding_digest === accepted.request_digest && entry.status === "complete");
    if (requests.length !== 1 || observations.some(entry => entry.kind === "turn-completion-observed"
      && entry.thread_ref === threadRef && entry.turn_ref === accepted.turn_ref)) return null;
    const recovered = wrapper.recoveredTerminalTurnProof?.(threadId, accepted.turn_ref);
    const histories = observations.filter(entry => entry.kind === "turn-history-verified"
      && entry.thread_ref === threadRef && entry.turn_ref === accepted.turn_ref
      && entry.request_key_digest === accepted.request_key_digest && entry.request_digest === accepted.request_digest
      && ["completed", "failed", "interrupted"].includes(entry.turn_status));
    if (histories.length !== 1 || !recovered
      || Object.keys(recovered).sort().join(",") !== "authority_effect,checkpoint_digest,host_observation_digest,request_binding_digest,semantic_receipt_digest,thread_ref,turn_ref,turn_status"
      || recovered.thread_ref !== threadRef || recovered.turn_ref !== accepted.turn_ref
      || recovered.request_binding_digest !== accepted.request_digest
      || recovered.turn_status !== histories[0].turn_status
      || recovered.host_observation_digest !== histories[0].observation_digest
      || !["checkpoint_digest", "semantic_receipt_digest", "host_observation_digest"].every(key =>
        /^[0-9a-f]{64}$/.test(recovered[key] ?? "")) || recovered.authority_effect !== "none") return null;
    return recovered;
  }

  async function readOwnedEmptyRecovery(threadId,assertOwner,consume=history=>history){
    const epoch=connectionEpochDigest,attachment=reconnectCount,deadline=performance.now()+30000;
    invalidateNativeHistory();const revision=nativeHistoryRevision;
    const current=()=>{assertOwner();transfer.assert_current();
      if(closed || !transfer.normal || !client || client.destroyed || child.killed || child.exitCode!==null || child.signalCode!==null
        || epoch!==connectionEpochDigest || attachment!==reconnectCount || revision!==nativeHistoryRevision
        || performance.now()>=deadline || retainedProtocolBytes()>maxRetainedBytes)
        throw Error('gateway.empty-recovery-owner-stale');};
    try {
      const history=await readCompleteNativeHistory({thread_id:threadId,assert_current:current,
        account_bytes:bytes=>{ownedEmptyReadBytes=2*bytes;current();},
        request:(method,params)=>new Promise((resolve,reject)=>{
          current();if(!validRecoveryHistoryReadRequest(method,params)||params.threadId!==threadId||pendingOwnedEmptyReads.size)
            throw Error('gateway.empty-recovery-read-invalid');
          const id='are-owned-empty-read:'+randomUUID();
          if(pendingHostRequests.has(id)||upstreamRequests.has(id))throw Error('gateway.empty-recovery-read-invalid');
          const timer=setTimeout(()=>stop('gateway.empty-recovery-read-timeout'),Math.max(1,deadline-performance.now()));
          pendingOwnedEmptyReads.set(id,{resolve,reject,timer,assert_current:current});
          current();upstreamRequestSequence++;send(child.stdin,{jsonrpc:'2.0',id,method,params});
        })});
      current();const result=consume(history,current);current();return result;
    }finally{if(pendingOwnedEmptyReads.size)stop('gateway.empty-recovery-read-invalid');ownedEmptyReadBytes=0;}
  }

  async function verifyOwnedTerminalRecovery(threadId,assertOwner){
    return readOwnedEmptyRecovery(threadId,assertOwner,(history,current)=>{
      current();const session=getStoredSession();
      if(!isCodexAppServerWrapper(wrapper)
        || [...stableRequests.values()].some(r=>mutatesBackendThread(r.method) && !['complete','recovered'].includes(r.status))
        || !verifyTerminalResumeHistory(session,threadId,history,wrapper))throw Error('gateway.terminal-recovery-history-unverified');
      // Full history stays charged through the complete synchronous source join.
      current();return true;
    });
  }

  async function handleOwnedRuntimeRequest(message, metadataRequestKey, originQuery = null, assertOwner=()=>{}) {
    const reject = (reason) => emitClient(jsonRpcError(message.id ?? null, -32093,
      "Gateway owned runtime is not verified", {reason_codes: [reason], authority_effect: "none"}));
    const params = message.params;
    if (backendAdapter.adapter_id !== "codex-app-server/v1" || metadata.lane !== "interaction-bound"
      || !Object.hasOwn(message, "id") || metadataRequestKey !== null
      || (expectedCodexVersion && initialization.status !== "complete")
      || !isRecord(params) || Object.keys(params).join(",") !== "threadId"
      || !nonEmptyString(params.threadId) || params.threadId !== params.threadId.trim()
      || Buffer.byteLength(params.threadId, "utf8") > 256) {
      reject("gateway.owned-runtime-input-invalid");
      return;
    }
    const threadRef = `backend-thread:${digestValue(params.threadId)}`;
    if (originQuery && (!requireModelEntryReceipt || metadata.consumer_id !== 'codex:human-chat'
      || continuityMode !== ACKNOWLEDGED_CONTINUITY_MODE || reconnectCount !== 1 || closed
      || child.killed || child.exitCode !== null || child.signalCode !== null
      || [...serverRequests.values()].some(entry => entry.status === 'pending')
      || pendingAutoCompactionReads.size > 0 || pendingHostSteers.size > 0 || unsettledCompaction() || unsettledThreadCreation()
      || [...stableRequests.values()].some(entry => mutatesBackendThread(entry.method) && !['complete','recovered'].includes(entry.status)))) {
      reject('gateway.completed-objective-unavailable'); return;
    }
    const stored = getStoredSession();
    if (!backendThreadOwned(metadata.consumer_id, threadRef) || stored?.status !== "active"
      || !Array.isArray(stored.pending_history_audits)
      || stored.pending_history_audits.length > 0 || stored.fault !== null) {
      reject("gateway.owned-runtime-thread-unavailable");
      return;
    }
    const rejectedBeforeDispatch = (entry) => entry.status === "complete"
      && entry.pre_dispatch_rejection === true && entry.response?.error;
    const requests = [...stableRequests.values()].filter((entry) =>
      entry.method === "turn/start" && entry.thread_ref === threadRef
      && !rejectedBeforeDispatch(entry));
    const accepted = hostObservationsForConsumer().filter((entry) =>
      entry.kind === "turn-start-accepted" && entry.thread_ref === threadRef);
    if(!originQuery && transfer?.normal && accepted.length){
      try{await verifyOwnedTerminalRecovery(params.threadId,assertOwner);assertOwner();}
      catch{reject('gateway.terminal-recovery-history-unverified');return;}
    }
    const freshCreation = freshThreadCreations.get(params.threadId);
    if (!originQuery && freshCreation && reconnectCount === 1 && requests.length === 0 && accepted.length === 0
      && !closed && !child.killed && child.exitCode === null && child.signalCode === null
      && Array.isArray(stored.requests)
      && !stored.requests.some((entry) => entry.method === "turn/start" && entry.thread_ref === threadRef
        && !rejectedBeforeDispatch(entry))) {
      const creation = [...stableRequests.values()].filter((entry) => entry.method === "thread/start"
        && entry.creation_acceptance?.acceptance_digest === freshCreation.acceptance_digest
        && entry.creation_acceptance.thread_id === params.threadId);
      const durable = stored.requests.filter((entry) => entry.method === "thread/start"
        && entry.creation_acceptance?.acceptance_digest === freshCreation.acceptance_digest
        && entry.creation_acceptance.thread_id === params.threadId);
      if (creation.length === 1 && durable.length === 1 && creation[0].status === "complete"
        && durable[0].status === "complete" && creation[0].request_key === durable[0].request_key
        && creation[0].response?.result?.thread?.id === params.threadId) {
        emitClient({jsonrpc: "2.0", id: message.id, result: freezeResult({
          schema_version: GATEWAY_OWNED_RUNTIME_SCHEMA, thread_id: params.threadId,
          disposition: "first-turn-ready", creation_acceptance_digest: freshCreation.acceptance_digest,
          authority_effect: "none",
        })});
        return;
      }
    }
    // Historical empty ownership is NOT restored as fresh creation. A distinct
    // current-reader proof is available only in the genuinely admitted, source-
    // owned SAME-child controller, with a NEW full native zero-turn read.
    if(!originQuery && requests.length===0 && accepted.length===0 && transfer?.normal
      && metadata.consumer_id==='codex:human-chat' && continuityMode===ACKNOWLEDGED_CONTINUITY_MODE && reconnectCount===1
      && !stored.requests.some(r=>r.method==='turn/start' && r.thread_ref===threadRef)){
      try{
        assertOwner();const creations=stored.requests.filter(r=>r.method==='thread/start'
          && r.creation_acceptance?.thread_id===params.threadId && r.status==='complete');
        const names=stored.requests.filter(r=>r.method==='thread/name/set' && r.thread_ref===threadRef
          && isKnownEmptyThreadRetention(r,stored.requests));
        const admission=stored.recovery_history_reconnects?.at(-1)?.admission?.commit;
        if(creations.length!==1 || names.length!==1 || !admission
          || admission.connection_epoch_digest!==connectionEpochDigest
          || [...stableRequests.values()].some(r=>mutatesBackendThread(r.method) && !['complete','recovered'].includes(r.status)))
          throw Error('gateway.empty-recovery-history-unverified');
        const history=await readOwnedEmptyRecovery(params.threadId,assertOwner);assertOwner();
        if(history.thread.turns.length || history.thread.name!==EMPTY_THREAD_NAME)
          throw Error('gateway.empty-recovery-history-unverified');
        const current=getStoredSession();
        if(current.fault!==null || current.status!=='active'
          || current.requests.some(r=>r.method==='turn/start' && r.thread_ref===threadRef)
          || !current.requests.some(r=>digestValue(r)===digestValue(names[0])))throw Error('gateway.empty-recovery-history-unverified');
        const proof=materializeRecoveredEmptyReadiness({thread_id:params.threadId,
          creation_acceptance_digest:creations[0].creation_acceptance.acceptance_digest,
          retention_binding_digest:names[0].binding_digest,native_history_digest:digestValue(history),
          connection_epoch_digest:connectionEpochDigest,session_snapshot_digest:digestValue(current),
          recovered_admission_digest:admission.acknowledgement_digest});
        assertOwner();emitClient({jsonrpc:'2.0',id:message.id,result:proof});return;
      }catch{reject('gateway.empty-recovery-history-unverified');return;}
    }
    // The retained request set must account for every accepted host turn.
    // A missing acceptance, unknown delivery, or trimmed receipt is not idle.
    if (requests.length === 0 || requests.length !== accepted.length
      || requests.some((entry) => entry.status !== "complete" || !accepted.some((observation) =>
        observation.request_key_digest === digestValue(entry.request_key)
        && observation.request_digest === entry.binding_digest))) {
      reject("gateway.owned-runtime-acceptance-unsettled");
      return;
    }
    const latest = accepted.at(-1);
    const completions = hostObservationsForConsumer().filter((entry) =>
      entry.kind === "turn-completion-observed" && entry.thread_ref === threadRef
      && entry.turn_ref === latest.turn_ref
      && entry.request_key_digest === latest.request_key_digest
      && entry.request_digest === latest.request_digest);
    const proof = wrapper.completedTurnProof?.(params.threadId, latest.turn_ref);
    // Recovery is not a completion frontier. Require its own retained checkpoint
    // and the exact durable native-history receipt for this accepted dispatch.
    if (!originQuery && completions.length === 0 && !proof) {
      const recovered = verifiedOwnedRecoveryProof(params.threadId, threadRef, latest, hostObservationsForConsumer());
      if (recovered) {
        emitClient({jsonrpc: "2.0", id: message.id, result: freezeResult({
          schema_version: GATEWAY_OWNED_RECOVERY_RUNTIME_SCHEMA, thread_id: params.threadId,
          disposition: "recovery-terminal-verified", turn_status: recovered.turn_status,
          turn_ref: latest.turn_ref, host_observation_digest: recovered.host_observation_digest,
          semantic_receipt_digest: recovered.semantic_receipt_digest,
          checkpoint_digest: recovered.checkpoint_digest, authority_effect: "none",
        })});
        return;
      }
    }
    if (completions.length !== 1 || !proof
      || Object.keys(proof).sort().join(",") !== "authority_effect,checkpoint_digest,frontier_digest,thread_ref,turn_ref,turn_status"
      || proof.thread_ref !== threadRef || proof.turn_ref !== latest.turn_ref
      || proof.turn_status !== completions[0].turn_status
      || !["frontier_digest", "checkpoint_digest"].every((key) => /^[0-9a-f]{64}$/.test(proof[key] ?? ""))
      || proof.authority_effect !== "none") {
      reject("gateway.owned-runtime-frontier-unverified");
      return;
    }
    if (originQuery) {
      const originRequest = requests.find(entry => entry.request_key === originQuery.request_key);
      const receipt = originRequest?.model_entry_proof?.receipt;
      if (latest.request_key_digest !== digestValue(originQuery.request_key) || latest.turn_ref !== digestValue(originQuery.turn_id)
        || latest.request_digest !== originQuery.request_binding_digest || proof.turn_status !== 'completed'
        || !receipt || originRequest?.binding_digest !== originQuery.request_binding_digest) {
        reject('gateway.completed-objective-binding-mismatch'); return;
      }
      let origin;
      try {origin = wrapper.completedObjectiveOrigin?.({...originQuery, receipt});} catch { /* No reconstructed/aliased anchor fallback. */ }
      if (!verifyCompletedObjectiveOrigin(origin, originQuery)
        || origin.completion_frontier_digest !== proof.frontier_digest || origin.completion_checkpoint_digest !== proof.checkpoint_digest
        || origin.completion_message_digest !== completions[0].event_digest) {
        reject('gateway.completed-objective-owner-unverified'); return;
      }
      emitClient({jsonrpc: '2.0', id: message.id, result: origin}); return;
    }
    emitClient({jsonrpc: "2.0", id: message.id, result: freezeResult({
      schema_version: GATEWAY_OWNED_RUNTIME_SCHEMA, thread_id: params.threadId,
      disposition: "terminal-verified", turn_status: proof.turn_status,
      turn_ref: latest.turn_ref, host_observation_digest: completions[0].observation_digest,
      frontier_digest: proof.frontier_digest, checkpoint_digest: proof.checkpoint_digest,
      authority_effect: "none",
    })});
  }

  function processClientLine(line) {
    recoveryBatchIngress(line);
    clientChain = clientChain.then(async () => {
      if(closed)return;
      if (transfer) transfer.assert_current();
      touch();
      let control;
      try { control = JSON.parse(line); } catch { control = null; }
      if (control?.schema_version === GATEWAY_ACK_SCHEMA) {
        acknowledge(control);
        return;
      }
      const parsed = parseJsonLine(line);
      if (!parsed.ok) {
        emitClient(jsonRpcError(null, -32700, "Parse error", parsed));
        return;
      }
      const resourceReason = lifecycleReason();
      if (resourceReason === "retained-byte-limit" || resourceReason === "reasoning-log-byte-limit") {
        emitClient(jsonRpcError(parsed.value?.id ?? null, -32095, "Gateway session resource limit reached", {
          reason_codes: [`gateway.session-${resourceReason}`],
          retained_protocol_bytes: retainedProtocolBytes(),
          reasoning_log_bytes: reasoningLogBytes(),
          authority_effect: "none",
        }));
        if (client && !client.destroyed) client.end();
        return;
      }
      const metadataResult = requestMetadata(parsed.value);
      if (!metadataResult.ok) {
        emitClient(stableRequestError(parsed.value?.id ?? null, metadataResult.reason, null));
        return;
      }
      const message = metadataResult.message;
      if (transfer && !transfer.normal) {
        // Actual normal-controller custody, still HELD. This phase cannot
        // reach wrapper mutations, effects, tools, providers or native turns.
        transfer.assert_current();
        if (message.method === 'initialize' && Object.hasOwn(message, 'id')) {
          interceptInitialization(message, metadataResult.request_key); return;
        }
        if (message.method === 'initialized' && !Object.hasOwn(message, 'id')
          && digestValue(message.params ?? {}) === digestValue({})) return;
        if (message.method === GATEWAY_CONNECTION_EPOCH_GET && Object.hasOwn(message, 'id')
          && digestValue(message.params) === digestValue({})) {
          emitClient({jsonrpc: '2.0', id: message.id, result: {schema_version: 'are.gateway-connection-epoch/v1',
            connection_epoch_digest: connectionEpochDigest, authority_effect: 'none'}}); return;
        }
        const params = message.params, key = JSON.stringify([typeof message.id, message.id]);
        if (message.method !== 'thread/read' || !Object.hasOwn(message, 'id') || !isRecord(params)
          || Object.keys(params).sort().join(',') !== 'includeTurns,threadId' || params.includeTurns !== true
          || !nonEmptyString(params.threadId) || params.threadId !== params.threadId.trim() || Buffer.byteLength(params.threadId) > 256
          || !getStoredSession()?.thread_refs.includes('backend-thread:' + digestValue(params.threadId))) {
          emitClient(jsonRpcError(message.id ?? null, -32093, 'Managed recovery settlement is still held',
            {reason_codes: ['gateway.held-controller-read-only'], authority_effect: 'none'})); return;
        }
        if (heldControllerReads.size) {
          emitClient(jsonRpcError(message.id, -32093, 'Held controller already has a read in flight',
            {reason_codes: ['gateway.held-controller-read-inflight'], authority_effect: 'none'})); return;
        }
        heldControllerReads.set(key, {thread_id: params.threadId}); transfer.assert_current();
        child.stdin.write(jsonLine(message)); upstreamRequestSequence++; return;
      }
      let recoveredAdmissionCapture=null;
      const admissionClient=client,admissionEpoch=connectionEpochDigest,admissionAttachment=reconnectCount;
      const assertRecoveredAdmission=()=>{
        if(closed || client!==admissionClient || !client || client.destroyed
          || connectionEpochDigest!==admissionEpoch || reconnectCount!==admissionAttachment)
          throw Error('gateway.recovered-owner-connection-stale');
        if((recoveryHistoryReleaseAck || transfer?.normal) && !recoveredAdmissionCapture)throw Error('gateway.recovered-owner-admission-required');
        recoveredAdmissionCapture?.assert_current();return true;
      };
      try {
      if (transfer?.normal) {
        if (!metadataResult.recovered_owner_admission) {
          emitClient(jsonRpcError(message.id ?? null, -32093, 'Recovered private owner admission is required',
            {reason_codes: ['gateway.recovered-owner-admission-required'], authority_effect: 'none'})); return;
        }
        recoveredAdmissionCapture = transfer.capture_admission(metadataResult.recovered_owner_admission, message, metadataResult.request_key);
        assertRecoveredAdmission();
      }
      if(metadataResult.recovered_owner_admission!==null && !recoveryHistoryReleaseAck && !transfer?.normal) {
        emitClient(jsonRpcError(message.id??null,-32093,'Recovered owner admission is not selected',
          {reason_codes:['gateway.recovered-owner-admission-unavailable'],authority_effect:'none'}));return;
      }
      const selectedHistoryControl=message.method===GATEWAY_RECOVERY_HISTORY_BATCH_CHECK
        || message.method===GATEWAY_RECOVERY_HISTORY_CONFIRM
        || message.method===GATEWAY_RECOVERY_HISTORY_FINISH && recoveryHistoryConfirmation
          && privateWriterSuccessMatches(message.params,recoveryHistoryConfirmation,message.params?.private_process_digest)
        || message.method===GATEWAY_RECOVERY_HISTORY_FINISH_ACK_GET && recoveryHistoryFinish
          && validHistoryFinishAckQuery(message.params) && digestValue(message.params)===digestValue(historyFinishAckQuery(recoveryHistoryFinish))
        || message.method===GATEWAY_RECOVERY_HISTORY_RELEASE && recoveryHistoryFinishAck && !recoveryHistoryRelease
          && historyReleaseRequestMatches(message.params,recoveryHistoryWriterSuccess,recoveryHistoryFinishAck,message.params?.release_causes)
        || message.method===GATEWAY_RECOVERY_HISTORY_RELEASE_ACK_GET && recoveryHistoryRelease && validHistoryReleaseAckQuery(message.params)
          && digestValue(message.params)===digestValue(historyReleaseAckQuery(recoveryHistoryRelease));
      if(recoveryHistoryHold && !recoveryHistoryReleaseAck && !selectedHistoryControl) {
        emitClient(jsonRpcError(message.id??null,-32093,'Recovery history writer is reserved',
          {reason_codes:['gateway.recovery-history-reserved'],authority_effect:'none'}));return;
      }
      if(recoveryHistoryReleaseAck && !selectedHistoryControl) {
        const admission=metadataResult.recovered_owner_admission;
        if(!admission){emitClient(jsonRpcError(message.id??null,-32093,'Recovered private owner admission is required',
          {reason_codes:['gateway.recovered-owner-admission-required'],authority_effect:'none'}));return;}
        try {
          if(recoveredAdmissionNonces.size>=1024 || recoveredAdmissionNonces.has(admission.nonce)
            || retainedProtocolBytes()+64>maxRetainedBytes)throw Error('nonce');
          recoveredAdmissionCapture=privateHistoryCommitCapture.capture_live_admission(admission,message,metadataResult.request_key,recoveryHistoryReleaseAck);
          recoveredAdmissionRetainedBytes=recoveredAdmissionCapture.retained_bytes;
          if(retainedProtocolBytes()>maxRetainedBytes)throw Error('capacity');
          assertRecoveredAdmission();
          recoveredAdmissionNonces.add(admission.nonce);
        }catch{stop('gateway.recovered-owner-admission-unverified');return;}
      }
      const hostedInputVerified = metadataResult.hosted_input_attestation !== null
        && metadata.consumer_id === hostedInputConsumer
        && verifyHostedInput({key: hostedInputKey,
          signature: metadataResult.hosted_input_attestation,
          consumer_id: metadata.consumer_id, method: message.method, params: message.params,
          request_key: metadataResult.request_key});
      if (metadataResult.hosted_input_attestation !== null && !hostedInputVerified) {
        if (Object.hasOwn(message, "id")) emitClient(jsonRpcError(message.id, -32092,
          "Hosted input attestation invalid", {reason_codes: ["gateway.hosted-input-attestation-invalid"], authority_effect: "none"}));
        return;
      }
      if (turnIngressBlockedReason && MODEL_ENTRY_METHODS.has(message.method)) {
        if (Object.hasOwn(message, "id")) emitClient(jsonRpcError(message.id, -32085, "Managed turn execution is paused", {
          reason_codes: [turnIngressBlockedReason], authority_effect: "none",
        }));
        return;
      }
      if (requireModelEntryReceipt && MODEL_ENTRY_METHODS.has(message.method)
        && message.method !== "turn/start") {
        if (metadataResult.request_key && !stableRequests.has(metadataResult.request_key)) {
          attachmentRequestKeys.add(metadataResult.request_key);
        }
        if (Object.hasOwn(message, "id")) emitClient(jsonRpcError(message.id, -32105,
          "Model-entry method has no objective receipt contract", {
            reason_codes: ["gateway.model-entry-method-unsupported"], authority_effect: "none",
          }), metadataResult.request_key);
        return;
      }
      const unfinishedCompaction = unsettledCompaction();
      if (unfinishedCompaction && mutatesBackendThread(message.method)
        && metadataResult.request_key !== unfinishedCompaction.request_key) {
        const threadId = scopedThreadId(message);
        const exactThreadRef = nonEmptyString(threadId) ? `backend-thread:${digestValue(threadId)}` : null;
        const accepted = compactionAcceptance(unfinishedCompaction);
        const recoverable = backendAdapter.adapter_id === "codex-app-server/v1"
          && continuityMode === ACKNOWLEDGED_CONTINUITY_MODE
          && initialization.status === "complete" && unfinishedCompaction.status === "complete"
          && !unfinishedCompaction.response?.error && accepted
          && exactThreadRef === unfinishedCompaction.thread_ref
          && backendThreadOwned(metadata.consumer_id, exactThreadRef)
          && Object.hasOwn(message, "id");
        if (recoverable && pendingAutoCompactionReads.size === 0) {
          const now = Date.now();
          const attempt = autoCompactionReadAttempts.get(unfinishedCompaction.request_key)
            ?? {count: 0, last_at: 0};
          if (attempt.count < 8 && (attempt.count === 0 || now - attempt.last_at >= 1000)) {
            const read = {jsonrpc: "2.0", id: `are-gateway:compaction-recovery:${randomUUID()}`,
              method: "thread/read", params: {threadId, includeTurns: true}};
            if (!trackHostRead(read, message.id, "auto-compaction",
              unfinishedCompaction.request_key)) return;
            pendingAutoCompactionReads.set(String(read.id), {client_id: message.id, line,
              attachment_generation: reconnectCount});
            autoCompactionReadAttempts.set(unfinishedCompaction.request_key,
              {count: attempt.count + 1, last_at: now});
            if (!forwardHostMessage(read,assertRecoveredAdmission)) {
              stopForDuplicateHostRequest(message.id);
            }
            return;
          }
        }
        emitClient(jsonRpcError(message.id ?? null, -32093, "Managed compaction is unsettled", {
          reason_codes: [pendingAutoCompactionReads.size > 0
            ? "gateway.compaction-recovery-pending" : "gateway.compaction-unsettled"], authority_effect: "none",
        }));
        return;
      }
      if (message.method === GATEWAY_PREPARED_PROMPT_GET) {
        handlePreparedPromptRequest(message, metadataResult.request_key);
        return;
      }
      if (message.method === GATEWAY_NATIVE_ACKNOWLEDGEMENT_GET) {
        handleNativeAcknowledgementRequest(message, metadataResult.request_key); return;
      }
      if (message.method === GATEWAY_TURN_REJECTION_GET) {
        handleTurnRejectionRequest(message, metadataResult.request_key); return;
      }
      if(message.method===GATEWAY_TURN_REJECTION_HISTORY_GET){handleTurnRejectionHistoryRequest(message,metadataResult.request_key);return;}
      if(message.method===GATEWAY_NATIVE_TURN_HISTORY_GET){handleNativeTurnHistoryRequest(message,metadataResult.request_key);return;}
      if(message.method===GATEWAY_RECOVERY_HISTORY_BATCH_GET){await handleRecoveryHistoryBatch(message,metadataResult.request_key);return;}
      if(message.method===GATEWAY_RECOVERY_HISTORY_BATCH_CHECK){handleRecoveryHistoryBatchCheck(message,metadataResult.request_key);return;}
      if(message.method===GATEWAY_RECOVERY_HISTORY_RESERVE){handleRecoveryHistoryReservation(message,metadataResult.request_key);return;}
      if(message.method===GATEWAY_RECOVERY_HISTORY_CONFIRM){handleRecoveryHistoryConfirmation(message,metadataResult.request_key);return;}
      if(message.method===GATEWAY_RECOVERY_HISTORY_FINISH){handleRecoveryHistoryFinish(message,metadataResult.request_key);return;}
      if(message.method===GATEWAY_RECOVERY_HISTORY_FINISH_ACK_GET){handleRecoveryHistoryFinishAckGet(message,metadataResult.request_key);return;}
      if(message.method===GATEWAY_RECOVERY_HISTORY_RELEASE){handleRecoveryHistoryRelease(message,metadataResult.request_key);return;}
      if(message.method===GATEWAY_RECOVERY_HISTORY_RELEASE_ACK_GET){handleRecoveryHistoryReleaseAckGet(message,metadataResult.request_key);return;}
      if (message.method === GATEWAY_CONNECTION_EPOCH_GET) {
        const ok = Object.hasOwn(message, 'id') && metadataResult.request_key === null && isRecord(message.params)
          && Object.keys(message.params).length === 0 && acknowledgedReaderAvailable();
        emitClient(ok ? {jsonrpc: '2.0', id: message.id, result: {schema_version: 'are.gateway-connection-epoch/v1',
          connection_epoch_digest: connectionEpochDigest, authority_effect: 'none'}} : jsonRpcError(message.id ?? null, -32093,
          'Connection epoch is not verified', {reason_codes: ['gateway.connection-epoch-unverified'], authority_effect: 'none'})); return;
      }
      if (message.method === GATEWAY_COMPLETED_OBJECTIVE_GET) {
        const params = message.params;
        const query = {thread_id: params?.threadId, request_key: params?.requestKey,
          request_binding_digest: params?.requestBindingDigest, prompt_sha256: params?.promptSha256, turn_id: params?.turnId};
        if (!isRecord(params) || Object.keys(params).sort().join(',') !== 'promptSha256,requestBindingDigest,requestKey,threadId,turnId'
          || !validCompletedObjectiveQuery(query)) {
          emitClient(jsonRpcError(message.id ?? null, -32093, 'Completed objective query is invalid',
            {reason_codes: ['gateway.completed-objective-input-invalid'], authority_effect: 'none'})); return;
        }
        await handleOwnedRuntimeRequest({...message, params: {threadId: params.threadId}}, metadataResult.request_key, query,assertRecoveredAdmission); return;
      }
      if ([GATEWAY_TURN_RECOVERY_GET, GATEWAY_TURN_RECOVERY_CONFIRM].includes(message.method)) {
        handleTurnRecoveryRequest(message, metadataResult.request_key);
        return;
      }
      if (message.method === GATEWAY_STEER_OUTCOME_GET) {
        handleSteerOutcomeRequest(message, metadataResult.request_key);
        return;
      }
      if ([GATEWAY_THREAD_CREATION_RECOVERY_GET, GATEWAY_THREAD_CREATION_RECOVERY_CONFIRM].includes(message.method)) {
        handleThreadCreationRecoveryRequest(message, metadataResult.request_key);
        return;
      }
      if (message.method === GATEWAY_OWNED_RUNTIME_GET) {
        await handleOwnedRuntimeRequest(message, metadataResult.request_key,null,assertRecoveredAdmission);
        return;
      }
      let methodPosture;
      try { methodPosture = backendAdapter.client_method_posture?.(message) ?? gatewayClientMethodPosture(message); }
      catch { methodPosture = {kind: "rejected", reason_code: "backend.method-posture-error"}; }
      if (!isRecord(methodPosture) || !["response", "admitted-local", "admitted-host", "rejected"].includes(methodPosture.kind)
        || (methodPosture.kind === "rejected" && !nonEmptyString(methodPosture.reason_code))) {
        methodPosture = {kind: "rejected", reason_code: "backend.method-posture-invalid"};
      }
      if (methodPosture.kind === "rejected") {
        if (Object.hasOwn(message, "id")) emitClient(jsonRpcError(message.id, -32081, "ARE host method is not governed", {
          reason_codes: [methodPosture.reason_code], authority_effect: "none",
        }));
        return;
      }
      if (backendAdapter.adapter_id === "codex-app-server/v1"
        && ["admitted-host", "admitted-local"].includes(methodPosture.kind)) {
        const parameterPosture = codexGatewayLifecycleParameterPosture(message,
          {allow_hosted_effect_tool: allowHostedEffectTool});
        if (parameterPosture.kind === "rejected") {
          // This error precedes durable dispatch-intent creation. Bind its
          // delivery to the current attachment's exact request key so the
          // managed client can record a terminal rejection instead of
          // retaining an undeliverable frame.
          if (metadataResult.request_key && !stableRequests.has(metadataResult.request_key)) {
            attachmentRequestKeys.add(metadataResult.request_key);
          }
          if (Object.hasOwn(message, "id")) emitClient(jsonRpcError(message.id, -32082, "ARE host parameters are not governed", {
            reason_codes: [parameterPosture.reason_code], authority_effect: "none",
          }), metadataResult.request_key);
          return;
        }
      }
      if(transfer?.normal && message.method==='thread/resume') {
        try {
          assertRecoveredAdmission();const stored=getStoredSession(),threadRef='backend-thread:'+digestValue(message.params?.threadId);
          if(stored?.status!=='active' || stored.fault!==null
            || !backendThreadOwned(metadata.consumer_id,threadRef)
            || !validEmptyThreadResumeParams(message.params) && !validTerminalThreadResumeParams(message.params))
            throw Error('gateway.empty-recovery-history-unverified');
          if(validTerminalThreadResumeParams(message.params)){
            await verifyOwnedTerminalRecovery(message.params.threadId,assertRecoveredAdmission);
            const latest=hostObservationsForConsumer().filter(o=>o.kind==='turn-start-accepted' && o.thread_ref===threadRef).at(-1);
            const proof=latest && wrapper.completedTurnProof?.(message.params.threadId,latest.turn_ref);
            if(!proof || !['completed','failed','interrupted'].includes(proof.turn_status))throw Error('gateway.terminal-recovery-history-unverified');
          }else{
            if(stored.requests.some(r=>r.method==='turn/start' && r.thread_ref===threadRef)
              || stored.requests.filter(r=>r.thread_ref===threadRef && isKnownEmptyThreadRetention(r,stored.requests)).length!==1)
              throw Error('gateway.empty-recovery-history-unverified');
            const history=await readOwnedEmptyRecovery(message.params.threadId,assertRecoveredAdmission);
            if(history.thread.turns.length || history.thread.name!==EMPTY_THREAD_NAME)throw Error('gateway.empty-recovery-history-unverified');
          }
          assertRecoveredAdmission();
        }catch {emitClient(jsonRpcError(message.id??null,-32093,'Recovered Resume is not verified',
          {reason_codes:['gateway.empty-recovery-history-unverified'],authority_effect:'none'}));return;}
      }
      const operation = ({"turn/start": "turn_start", "turn/interrupt": "turn_interrupt", "turn/steer": "turn_steer", "thread/resume": "thread_resume", "thread/compact/start": "thread_compact"})[message.method];
      if (operation && backendCapabilities.operations[operation] === "unsupported") {
        emitClient(jsonRpcError(message.id ?? null, -32601, "Backend operation is unsupported", {
          reason_codes: ["gateway.backend-operation-unsupported"],
          backend_adapter_id: backendAdapter.adapter_id,
          operation,
          authority_effect: "none",
        }));
        return;
      }
      if (interceptRecoveredInitialization(message, metadataResult.request_key)) return;
      const serverRequest = !message.method && Object.hasOwn(message, "id") ? serverRequests.get(String(message.id)) : null;
      if (serverRequest?.status === "outcome-unknown") {
        emitClient(jsonRpcError(message.id, -32098, "Gateway server-request outcome is unknown after recovery", {
          reason_codes: ["gateway.server-response-outcome-unknown"],
          request_digest: serverRequest.request_digest,
          authority_effect: "none",
        }));
        return;
      }
      if (serverRequest?.status === "resolved-unanswered") {
        emitClient(jsonRpcError(message.id, -32094, "Gateway server request was already resolved", {
          reason_codes: ["gateway.server-request-already-resolved"], authority_effect: "none",
        }));
        return;
      }
      if (["forwarded", "resolved-forwarded"].includes(serverRequest?.status)) {
        const responseDigest = digestValue(message);
        if (responseDigest !== serverRequest.response_digest) {
          emitClient(jsonRpcError(message.id, -32094, "Gateway server-request response binding failed", {
            reason_codes: ["gateway.server-response-binding-mismatch"],
            expected_response_digest: serverRequest.response_digest,
            actual_response_digest: responseDigest,
            authority_effect: "none",
          }));
        } else deduplicatedServerResponseCount += 1;
        return;
      }
      if (interceptInitialization(message, metadataResult.request_key)) return;
      if (expectedCodexVersion && message.method !== "initialize" && initialization.status !== "complete") {
        emitClient(jsonRpcError(message.id ?? null, -32096, "Codex backend identity is not initialized", {
          reason_codes: ["gateway.host-initialize-version-required"], authority_effect: "none",
        }));
        return;
      }
      if (message.method === "cyberalchemy/hostedEffect/execute"
        && (continuityMode !== ACKNOWLEDGED_CONTINUITY_MODE
          || metadataResult.request_key !== message.params?.request?.effect_id)) {
        emitClient(jsonRpcError(message.id ?? null, -32093,
          "Hosted effect execution needs its exact durable request key", {
            reason_codes: ["hosted-effect.exact-request-key-required"], authority_effect: "none",
          }));
        return;
      }
      const windowsEffectProof = message.method === "cyberalchemy/hostedEffect/execute"
        ? windowsSandboxProofForEffect() : null;
      if (windowsEffectProof?.ok === false) {
        emitClient(jsonRpcError(message.id ?? null, -32084, "Windows backend sandbox is not attested", {
          reason_codes: [windowsEffectProof.reason],
          sandbox_status: windowsBackendSandboxStatus, authority_effect: "none",
        }));
        return;
      }
      if (continuityMode === ACKNOWLEDGED_CONTINUITY_MODE && mutatesBackendThread(message.method)
        && !metadataResult.request_key) {
        emitClient(jsonRpcError(message.id ?? null, -32093, "Gateway mutation needs a stable request key", {
          reason_codes: ["gateway.stable-request-key-required"], authority_effect: "none",
        }));
        return;
      }
      const pendingCreation = unsettledThreadCreation();
      if (pendingCreation && metadataResult.request_key !== pendingCreation.request_key
        && typeof message.method === "string"
        && !READ_ONLY_THREAD_METHODS.has(message.method)
        && !["cyberalchemy/intent/get", "cyberalchemy/intent/project",
          "cyberalchemy/learning/status", "cyberalchemy/learning/pendingFeedback/list",
          "cyberalchemy/learning/lessons/list"].includes(message.method)) {
        const reason = pendingCreation.status === "outcome-unknown"
          ? "gateway.session-outcome-unknown" : "gateway.thread-creation-unsettled";
        emitClient(jsonRpcError(message.id ?? null, -32093, "Gateway thread creation is unsettled", {
          reason_codes: [reason], authority_effect: "none",
        }));
        return;
      }
      const unknownMutation = [...stableRequests.values()].find((entry) => entry.status === "outcome-unknown"
        && mutatesBackendThread(entry.method));
      if (unknownMutation && mutatesBackendThread(message.method)
        && metadataResult.request_key !== unknownMutation.request_key) {
        emitClient(jsonRpcError(message.id ?? null, -32093, "Gateway session has an unresolved backend mutation", {
          reason_codes: ["gateway.session-outcome-unknown"], authority_effect: "none",
        }));
        return;
      }
      if (requireMcpCatalog && (message.method === "turn/start" || message.method === "turn/steer")
        && metadataResult.request_key && stableRequests.has(metadataResult.request_key)) {
        const replay = interceptStableRequest(message, metadataResult.request_key);
        if (replay.intercepted) return;
      }
      if (restrictedHostConfig && MODEL_ENTRY_METHODS.has(message.method)
        && !restrictedHostConfigMatches(restrictedHostConfig)) {
        readyMcpRelayCatalogs.clear();
        emitClient(jsonRpcError(message.id ?? null, -32087, "Managed host configuration changed", {
          reason_codes: ["gateway.restricted-host-config-drift"], authority_effect: "none",
        }));
        return;
      }
      if (requireMcpCatalog && (message.method === "turn/start" || message.method === "turn/steer")) {
        const owned = precheckBackendThread(metadata.consumer_id, message);
        if (!owned.ok) {
          emitClient(jsonRpcError(message.id ?? null, -32102, "Gateway backend-thread ownership rejected", {
            reason_codes: owned.reason_codes, authority_effect: "none",
          }));
          return;
        }
        const checkedAt = readyMcpRelayCatalogs.get(owned.thread_ref);
        readyMcpRelayCatalogs.delete(owned.thread_ref);
        if (!checkedAt || Date.now() - checkedAt > MCP_RELAY_CATALOG_TTL_MS) {
          emitClient(jsonRpcError(message.id ?? null, -32086, "Managed MCP catalog is unavailable", {
            reason_codes: [mcpCatalogReason], authority_effect: "none",
          }));
          return;
        }
      }
      if (message.method === "thread/compact/start" && !stableRequests.has(metadataResult.request_key)) {
        if (continuityMode !== ACKNOWLEDGED_CONTINUITY_MODE || !metadataResult.request_key) {
          emitClient(jsonRpcError(message.id ?? null, -32093, "Managed compaction needs a durable request key", {
            reason_codes: ["gateway.compaction-stable-request-required"], authority_effect: "none",
          }));
          return;
        }
        const threadRef = `backend-thread:${digestValue(message.params.threadId)}`;
        const observations = hostObservationsForConsumer();
        const activeTurn = observations.some((accepted) => accepted.kind === "turn-start-accepted"
          && accepted.thread_ref === threadRef
          && !observations.some((terminal) => terminal.kind === "turn-completion-observed"
            && terminal.thread_ref === threadRef && terminal.turn_ref === accepted.turn_ref)
          && !verifiedOwnedRecoveryProof(message.params.threadId, threadRef, accepted, observations));
        const pendingTurn = [...stableRequests.values()].some((entry) => entry.method === "turn/start"
          && entry.thread_ref === threadRef && entry.status !== "complete");
        if (activeTurn || pendingTurn) {
          emitClient(jsonRpcError(message.id ?? null, -32093, "Managed compaction needs an idle turn", {
            reason_codes: ["gateway.compaction-thread-not-idle"], authority_effect: "none",
          }));
          return;
        }
      }
      const stable = interceptStableRequest(message, metadataResult.request_key);
      if (stable.intercepted) return;
      const precheck = precheckBackendThread(metadata.consumer_id, message);
      if (!precheck.ok) {
        const denied = jsonRpcError(message.id ?? null, -32102, "Gateway backend-thread ownership rejected", {
          reason_codes: precheck.reason_codes, authority_effect: "none",
        });
        if (stable.entry) {
          stable.entry.status = "complete";
          stable.entry.response = denied;
          stable.entry.response_digest = digestValue(denied);
          const outcome = onDurableEvent("dispatch-outcome", {request_key: stable.entry.request_key,
            response: denied, response_digest: stable.entry.response_digest,
            ...(requireModelEntryReceipt && message.method === "turn/start"
              ? {pre_dispatch_rejection: true} : {})});
          if (outcome?.ok !== true) { stop("gateway.thread-rejection-not-durable"); return; }
          if (requireModelEntryReceipt && message.method === "turn/start") stable.entry.pre_dispatch_rejection = true;
          upstreamRequests.delete(String(stable.entry.upstream_id));
          emitClient(denied, stable.entry.request_key);
        } else emitClient(denied);
        return;
      }
      let actions;
      try {
        assertRecoveredAdmission();
        // The gateway-owned client message ID is durable with the exact turn
        // intent. Give ARE the same identity the installed host will receive;
        // a fresh client's numeric RPC IDs can repeat after process restart.
        const wrapperMessage = stable.entry?.client_message_id
          ? {...message, params: {...message.params,
            clientUserMessageId: stable.entry.client_message_id}}
          : message;
        actions = message.method === "thread/compact/start"
          ? {to_server: [wrapperMessage], to_client: []}
          : await wrapper.processClientMessage(wrapperMessage,
            {hosted_input_verified: hostedInputVerified,
              ...((recoveryHistoryReleaseAck || transfer?.normal)?{assert_recovered_owner_current:assertRecoveredAdmission}:{}),
              ...(stable.entry?.client_message_id
                ? {gateway_request_binding_digest: stable.entry.binding_digest} : {}),
              windows_backend_sandbox_attested: windowsEffectProof?.ok === true
                && process.platform === "win32",
              windows_backend_sandbox_root: windowsEffectProof?.root ?? null});
        assertRecoveredAdmission();
      } catch (error) {
        if (stable.entry) {
          stableRequests.delete(stable.entry.request_key);
          upstreamRequests.delete(String(stable.entry.upstream_id));
        }
        throw error;
      }
      if (process.platform === "win32" && message.method === "cyberalchemy/hostedEffect/execute"
        && actions.to_server.length > 0) {
        const refreshedProof = windowsSandboxProofForEffect();
        const exactCommand = actions.to_server.length === 1
          && actions.to_server[0].method === "command/exec"
          && actions.to_server[0].params?.sandboxPolicy?.writableRoots?.length === 1
          && actions.to_server[0].params.sandboxPolicy.writableRoots[0] === refreshedProof.root;
        if (!refreshedProof.ok || !exactCommand) {
          const denied = jsonRpcError(message.id ?? null, -32084,
            "Windows backend sandbox proof changed before dispatch", {
              reason_codes: [refreshedProof.reason ?? "hosted-effect.windows-backend-command-root-mismatch"],
              authority_effect: "none",
            });
          if (stable.entry) {
            stable.entry.status = "complete";
            stable.entry.response = denied;
            stable.entry.response_digest = digestValue(denied);
            const outcome = onDurableEvent("dispatch-outcome", {request_key: stable.entry.request_key,
              response: denied, response_digest: stable.entry.response_digest});
            if (outcome?.ok !== true) { stop("gateway.windows-backend-rejection-not-durable"); return; }
            upstreamRequests.delete(String(stable.entry.upstream_id));
            emitClient(denied, stable.entry.request_key);
          } else emitClient(denied);
          return;
        }
      }
      for (const candidate of actions.to_server) {
        assertRecoveredAdmission();
        const paused = turnIngressBlockedReason && MODEL_ENTRY_METHODS.has(candidate.method);
        const claim = paused ? {ok: false, reason_codes: [turnIngressBlockedReason]}
          : claimBackendThread(metadata.consumer_id, candidate);
        const binding = claim.ok && MODEL_ENTRY_METHODS.has(candidate.method)
          ? await authorizeBoundModelEntry(metadata.consumer_id, candidate,assertRecoveredAdmission) : {ok: true};
        assertRecoveredAdmission();
        if (claim.ok && binding.ok) continue;
        const denied = jsonRpcError(message.id ?? null, paused ? -32085 : !claim.ok ? -32102 : -32104,
          paused ? "Managed turn execution is paused" : !claim.ok ? "Gateway backend-thread ownership rejected"
            : "Gateway conversation binding rejected model entry", {
          reason_codes: claim.ok ? binding.reason_codes : claim.reason_codes, authority_effect: "none",
        });
        if (stable.entry) {
          stable.entry.status = "complete";
          stable.entry.response = denied;
          stable.entry.response_digest = digestValue(denied);
          const outcome = onDurableEvent("dispatch-outcome", {request_key: stable.entry.request_key,
            response: denied, response_digest: stable.entry.response_digest,
            ...(requireModelEntryReceipt && message.method === "turn/start"
              ? {pre_dispatch_rejection: true} : {})});
          if (outcome?.ok !== true) { stop("gateway.thread-rejection-not-durable"); return; }
          if (requireModelEntryReceipt && message.method === "turn/start") stable.entry.pre_dispatch_rejection = true;
          upstreamRequests.delete(String(stable.entry.upstream_id));
          emitClient(denied, stable.entry.request_key);
        } else emitClient(denied);
        return;
      }
      const modelEntryReceipts = requireModelEntryReceipt
        ? verifiedModelEntryReceipts(actions, "direct") : null;
      if (requireModelEntryReceipt && modelEntryReceipts === null) {
        const denied = jsonRpcError(message.id ?? null, -32105,
          "Gateway model-entry receipt rejected", {
            reason_codes: ["gateway.model-entry-receipt-missing-or-invalid"], authority_effect: "none",
          });
        if (stable.entry) {
          stable.entry.status = "complete";
          stable.entry.response = denied;
          stable.entry.response_digest = digestValue(denied);
          const outcome = onDurableEvent("dispatch-outcome", {request_key: stable.entry.request_key,
            response: denied, response_digest: stable.entry.response_digest,
            ...(message.method === "turn/start" ? {pre_dispatch_rejection: true} : {})});
          if (outcome?.ok !== true) { stop("gateway.model-entry-rejection-not-durable"); return; }
          if (message.method === "turn/start") stable.entry.pre_dispatch_rejection = true;
          upstreamRequests.delete(String(stable.entry.upstream_id));
          emitClient(denied, stable.entry.request_key);
        } else emitClient(denied);
        return;
      }
      const forwardedInitialization = actions.to_server.some((candidate) => candidate.method === "initialize" && String(candidate.id) === String(message.id));
      if (forwardedInitialization) initializationForwardCount += 1;
      else if (message.method === "initialize" && initialization.status === "pending" && String(initialization.request_id) === String(message.id)) {
        initialization = freezeResult({status: "not-started", binding_digest: null, request_id: null, client_name: null, result: null, result_digest: null});
      }
      let forwardedStable = false;
      for (const candidate of actions.to_server) {
        assertRecoveredAdmission();
        if (requireModelEntryReceipt && candidate.method === "turn/start"
          && (!stable.entry || candidate.method !== message.method
            || String(candidate.id) !== String(message.id))) {
          stop("gateway.model-entry-stable-binding-missing");
          return;
        }
        const forwardsServerResponse = serverRequest && Object.hasOwn(candidate, "id") && String(candidate.id) === String(message.id);
        if (forwardsServerResponse) {
          const responseDigest = digestValue(message);
          const intent = onDurableEvent("server-response-intent", {request_id: message.id, response_digest: responseDigest});
          if (intent?.ok !== true) {
            emitClient(jsonRpcError(message.id, -32099, "Gateway server response is not durable", {reason_codes: ["gateway.server-response-intent-not-durable"], authority_effect: "none"}));
            return;
          }
        }
        if (stable.entry && (candidate.method === message.method
          || (message.method === "cyberalchemy/hostedEffect/execute"
            && candidate.method === "command/exec"))
          && String(candidate.id) === String(message.id)) {
          const forwarded = {...candidate, id: stable.entry.upstream_id,
            ...(stable.entry.client_message_id ? {params: {...candidate.params,
              clientUserMessageId: stable.entry.client_message_id}} : {})};
          if (allowAcknowledgedPreparedPrompts && candidate.method === 'turn/start') {
            const receipt = modelEntryReceipts?.get(digestValue(candidate));
            const bound = wrapper.preparedPromptWireBudget?.(receipt, candidate);
            const posture = preparedNativeWirePosture(bound,receipt,candidate,forwarded);
            if (!posture.ok) {
              const reason = posture.reason;
              const denied = jsonRpcError(stable.entry.client_id, -32105, 'Prepared final native wire is not admitted', {
                reason_codes: [reason], authority_effect: 'none', ...(Object.hasOwn(posture,'budget_bytes') ? {
                  budget_bytes:posture.budget_bytes,final_native_json_bytes:posture.final_native_json_bytes,
                  hook_projection_bytes:posture.hook_projection_bytes} : {})});
              stable.entry.status = 'complete'; stable.entry.response = denied; stable.entry.response_digest = digestValue(denied);
              const outcome = onDurableEvent('dispatch-outcome', {request_key: stable.entry.request_key, response: denied,
                response_digest: stable.entry.response_digest, pre_dispatch_rejection: true});
              if (outcome?.ok !== true) {stopForUndurableDispatchOutcome(stable.entry.client_id); return;}
              stable.entry.pre_dispatch_rejection = true; upstreamRequests.delete(String(stable.entry.upstream_id));
              emitClient(denied, stable.entry.request_key); stop(reason, true, false); return;
            }
          }
          stable.entry.status = "pending";
          forwardedStable = true;
          if (THREAD_CREATION_METHODS.has(forwarded.method)) pendingThreadCreations.set(String(forwarded.id),
            {client_id:message.id,method:forwarded.method});
          if (forwarded.method === "turn/steer") pendingHostSteers.set(String(forwarded.id), {
            client_id: message.id,
            thread_ref: `backend-thread:${digestValue(forwarded.params.threadId)}`,
            turn_ref: digestValue(forwarded.params.expectedTurnId),
            expected_turn_id: forwarded.params.expectedTurnId,
            request_digest: stable.entry.binding_digest,
            request_key_digest: digestValue(stable.entry.request_key),
          });
          if (requireModelEntryReceipt && candidate.method === "turn/start") {
            const receipt = modelEntryReceipts.get(digestValue(candidate));
            if (receipt.request_binding_digest !== stable.entry.binding_digest) {
              stop("gateway.model-entry-request-binding-mismatch"); return;
            }
            const proof = {receipt, forwarded_binding_digest: digestValue({method: candidate.method,
              params: candidate.params})};
            const persisted = onDurableEvent("model-entry-verified", {
              request_key: stable.entry.request_key, ...proof});
            if (persisted?.ok !== true) { stop("gateway.model-entry-proof-not-durable"); return; }
            stable.entry.model_entry_proof = proof;
          }
          if (!trackHostRead(forwarded)) return;
          if (!forwardHostMessage(forwarded,assertRecoveredAdmission)) { stopForDuplicateHostRequest(message.id); return; }
        } else {
          if (THREAD_CREATION_METHODS.has(candidate.method) && Object.hasOwn(candidate, "id")) pendingThreadCreations.set(String(candidate.id),
            {client_id:candidate.id,method:candidate.method});
          if (candidate.method === "turn/steer" && Object.hasOwn(candidate, "id")) pendingHostSteers.set(String(candidate.id), {
            client_id: candidate.id,
            thread_ref: `backend-thread:${digestValue(candidate.params.threadId)}`,
            turn_ref: digestValue(candidate.params.expectedTurnId),
            expected_turn_id: candidate.params.expectedTurnId,
            request_digest: digestValue(candidate),
          });
          if (!trackHostRead(candidate)) return;
          if (!forwardHostMessage(candidate,assertRecoveredAdmission)) { stopForDuplicateHostRequest(message.id); return; }
        }
        if (forwardsServerResponse) {
          serverRequest.status = "forwarded";
          serverRequest.response_digest = digestValue(message);
          const outcome = onDurableEvent("server-response-forwarded", {request_id: message.id, response_digest: serverRequest.response_digest});
          if (outcome?.ok !== true) {
            stop("gateway.server-response-outcome-not-durable");
            return;
          }
        }
      }
      for (const candidate of actions.to_client) {
        assertRecoveredAdmission();
        if (stable.entry && Object.hasOwn(candidate, "id") && String(candidate.id) === String(message.id)) {
          stable.entry.status = "complete";
          stable.entry.response = candidate;
          stable.entry.response_digest = digestValue(candidate);
          // Only a local wrapper denial with no host-bound action proves that
          // this turn did not consume the thread's pristine first-turn state.
          const preDispatchRejection = stable.entry.method === "turn/start"
            && actions.to_server.length === 0 && candidate.error !== undefined;
          const outcome = onDurableEvent("dispatch-outcome", {request_key: stable.entry.request_key,
            response: candidate, response_digest: stable.entry.response_digest,
            ...(preDispatchRejection ? {pre_dispatch_rejection: true} : {})});
          if (outcome?.ok !== true) { stopForUndurableDispatchOutcome(message.id); return; }
          if (preDispatchRejection) stable.entry.pre_dispatch_rejection = true;
          upstreamRequests.delete(String(stable.entry.upstream_id));
          emitClient(candidate, stable.entry.request_key);
        } else emitClient(candidate);
      }
      if (stable.entry && !forwardedStable && stable.entry.status === "preparing") {
        stableRequests.delete(stable.entry.request_key);
        upstreamRequests.delete(String(stable.entry.upstream_id));
      }
      } finally {
        recoveredAdmissionCapture?.close();recoveredAdmissionRetainedBytes=0;
      }
    }).catch((error) => {
      if (closed) return;
      try {
        emitClient(jsonRpcError(null, -32603, "Gateway client-path failure", {message: error.message}));
      } catch {
        // A fail-closed supervisor may have revoked durable delivery already.
        // Do not turn diagnostic persistence failure into an unhandled promise
        // or mint an acknowledged response after owner/budget failure.
      } finally {stop("gateway.client-path-failure", true, false);}
    });
  }

  async function processServerLine(line) {
      if(closed)return;
      if(recoveryHistoryHold && !recoveryHistoryReleaseAck){stop('gateway.recovery-history-reserved-native-ingress');return;}
      touch();
      const parsed = parseJsonLine(line);
      if (!parsed.ok) {
        emitClient(jsonRpcError(null, -32700, "App-server parse error", parsed));
        return;
      }
      const sandboxProbe = pendingSandboxProbeRequests.get(String(parsed.value.id));
      if (sandboxProbe) {
        pendingSandboxProbeRequests.delete(String(parsed.value.id));
        clearTimeout(sandboxProbe.timer);
        if (Object.hasOwn(parsed.value, "error")) {
          const error = new Error("gateway.windows-backend-sandbox-probe-rpc-error");
          error.code = "rpc.response-error";
          sandboxProbe.reject(error);
        } else if (Object.hasOwn(parsed.value, "result")) sandboxProbe.resolve(parsed.value.result);
        else sandboxProbe.reject(new Error("gateway.windows-backend-sandbox-probe-response-invalid"));
        return;
      }
      if (expectedCodexVersion && initialization.status !== "complete") {
        const upstreamInitialization = Object.hasOwn(parsed.value, "id")
          ? upstreamRequests.get(String(parsed.value.id)) : null;
        const stableInitializationPending = [...upstreamRequests.values()].some(request =>
          request.method === "initialize"
          && request.binding_digest === initialization.binding_digest
          && String(request.client_id) === String(initialization.request_id));
        const responseToInitialization = initialization.status === "pending"
          && Object.hasOwn(parsed.value, "id")
          && (upstreamInitialization
            ? upstreamInitialization.method === "initialize"
              && upstreamInitialization.binding_digest === initialization.binding_digest
              && String(upstreamInitialization.client_id) === String(initialization.request_id)
            : !stableInitializationPending
              && String(parsed.value.id) === String(initialization.request_id));
        if (!responseToInitialization) {
          emitClient(jsonRpcError(null, -32096, "Codex backend sent data before identity verification", {
            reason_codes: ["gateway.host-event-before-initialize"], authority_effect: "none",
          }));
          stop("gateway.host-event-before-initialize", true, false);
          return;
        }
        const verified = verifyCodexBackendInitializeVersion(parsed.value, expectedCodexVersion, initialization.client_name);
        if (!verified.ok) {
          emitClient(jsonRpcError(parsed.value.id, -32096, "Codex backend identity verification failed", {
            reason_codes: [verified.reason], authority_effect: "none",
          }));
          stop("gateway.host-initialize-version-rejected", true, false);
          return;
        }
        hostInitializeVersionVerification = verified;
      }
      if (governedServerEvents) {
        let posture;
        try { posture = backendAdapter.server_method_posture?.(parsed.value)
          ?? gatewayServerMethodPosture(parsed.value, {allow_hosted_effect_tool: allowHostedEffectTool}); }
        catch { posture = {kind: "rejected", reason_code: "backend.server-method-posture-error"}; }
        if (posture?.kind === "suppress-unscoped-notification" && desktopGlobalNotifications
          && initialization.status === "complete" && hostInitializeVersionVerification?.ok === true) {
          const global = desktopHostGlobalNotificationPosture(parsed.value);
          if (global.kind === "admitted") posture = {kind: "desktop-global"};
          else if (global.kind === "rejected") posture = {kind: "rejected",
            reason_code: global.reason};
        }
        if (!isRecord(posture) || !["response", "scoped", "thread-started", "suppress-unscoped-notification",
          "desktop-global", "deny-unscoped-request", "deny-unassessed-request", "rejected"].includes(posture.kind)
          || (posture.kind === "scoped" && !nonEmptyString(posture.thread_id))
          || (posture.kind === "rejected" && !nonEmptyString(posture.reason_code))) {
          posture = {kind: "rejected", reason_code: "backend.server-method-posture-invalid"};
        }
        if (posture.kind === "suppress-unscoped-notification") return;
        if (posture.kind === "deny-unassessed-request") {
          send(child.stdin, jsonRpcError(parsed.value.id, -32601, "Host tool call has no ARE effect assessment", {
            reason_codes: ["gateway.host-effect-unassessed"], authority_effect: "none",
          }));
          return;
        }
        if (posture.kind === "deny-unscoped-request") {
          send(child.stdin, jsonRpcError(parsed.value.id, -32601, "Unscoped host request is unsupported", {
            reason_codes: ["gateway.host-request-unscoped"], authority_effect: "none",
          }));
          return;
        }
        if (posture.kind === "rejected") {
          emitClient(jsonRpcError(null, -32102, "Gateway host method shape rejected", {
            reason_codes: [posture.reason_code], authority_effect: "none",
          }));
          stop("gateway.host-method-shape-rejected", true, false);
          return;
        }
        if (posture.kind === "scoped" && !backendThreadOwned(metadata.consumer_id,
          `backend-thread:${digestValue(posture.thread_id)}`)) {
          const creationId=pendingThreadCreations.size===1?[...pendingThreadCreations.keys()][0]:null;
          const creation=creationId===null?null:pendingThreadCreations.get(creationId);
          if(parsed.value.method==='thread/status/changed' && !Object.hasOwn(parsed.value,'id')
            && creation?.method==='thread/start' && pendingThreadCreationStatus.length<maxBufferedMessages
            && retainedProtocolBytes()+4*Buffer.byteLength(line)+1024<=maxRetainedBytes){
            // Actual native status can precede thread/started and its response.
            // This is bounded deferral, NOT ownership or event admission. Only
            // the correlated successful creation may later release these rows.
            pendingThreadCreationStatus.push(freezeResult(parsed.value));
            if(transfer)transfer.assert_current();
            return;
          }
          emitClient(jsonRpcError(null, -32102, "Gateway unowned host event rejected", {
            reason_codes: ["gateway.host-event-thread-unowned"], authority_effect: "none",
          }));
          stop("gateway.host-event-thread-unowned", true, false);
          return;
        }
        if (backendAdapter.adapter_id === "codex-app-server/v1"
          && parsed.value.method === "serverRequest/resolved" && !Object.hasOwn(parsed.value, "id")) {
          const requestId = parsed.value.params?.requestId;
          const prior = (typeof requestId === "string" || Number.isSafeInteger(requestId))
            ? serverRequests.get(String(requestId)) : null;
          const threadRef = `backend-thread:${digestValue(posture.thread_id)}`;
          if (!prior || prior.thread_ref !== threadRef || !["pending", "forwarded"].includes(prior.status)) {
            emitClient(jsonRpcError(null, -32103, "Gateway server-request resolution is unbound", {
              reason_codes: ["gateway.server-request-resolution-unbound"], authority_effect: "none",
            }));
            stop("gateway.server-request-resolution-unbound", true, false);
            return;
          }
          const resolutionDigest = digestValue(parsed.value);
          const recorded = onDurableEvent("server-request-resolved", {request_id: requestId,
            thread_ref: threadRef, resolution_digest: resolutionDigest});
          if (recorded?.ok !== true) {
            emitClient(jsonRpcError(null, -32103, "Gateway server-request resolution is not durable", {
              reason_codes: ["gateway.server-request-resolution-not-durable"], authority_effect: "none",
            }));
            stop("gateway.server-request-resolution-not-durable", true, false);
            return;
          }
          prior.status = prior.status === "forwarded" ? "resolved-forwarded" : "resolved-unanswered";
          prior.resolution_digest = resolutionDigest;
        }
        if (backendAdapter.adapter_id === "codex-app-server/v1" && Object.hasOwn(parsed.value, "id")
          && typeof parsed.value.method === "string") {
          const turnPosture = codexServerRequestTurnPosture(parsed.value);
          if (turnPosture.kind === "unsupported-unattributed") {
            send(child.stdin, jsonRpcError(parsed.value.id, -32601, "Unattributed host interaction is unsupported", {
              reason_codes: ["gateway.host-request-turn-unattributed"], authority_effect: "none",
            }));
            return;
          }
          if (turnPosture.kind === "invalid") {
            emitClient(jsonRpcError(null, -32103, "Gateway host request turn identity is invalid", {
              reason_codes: ["gateway.host-request-turn-id-invalid"], authority_effect: "none",
            }));
            stop("gateway.host-request-turn-id-invalid", true, false);
            return;
          }
          if (turnPosture.kind === "scoped") {
            const threadRef = `backend-thread:${digestValue(posture.thread_id)}`;
            const turnRef = digestValue(turnPosture.turn_id);
            const observations = hostObservationsForConsumer();
            const accepted = observations.some((entry) => entry.thread_ref === threadRef
              && entry.turn_ref === turnRef && (entry.kind === "turn-start-accepted"
                || (entry.kind === "turn-marker-observed" && entry.turn_status === "inProgress")));
            const terminal = observations.some((entry) => entry.thread_ref === threadRef
              && entry.turn_ref === turnRef && ((entry.kind === "turn-completion-observed"
                || entry.kind === "turn-history-verified" || entry.kind === "turn-marker-observed")
                && ["completed", "failed", "interrupted"].includes(entry.turn_status)));
            if (!accepted || terminal) {
              const reason = terminal ? "gateway.host-request-turn-terminal" : "gateway.host-request-turn-unbound";
              emitClient(jsonRpcError(null, -32103, "Gateway host request is not bound to an active ARE turn", {
                reason_codes: [reason], authority_effect: "none",
              }));
              stop(reason, true, false);
              return;
            }
          }
          const shapePosture = codexServerRequestCriticalShapePosture(parsed.value);
          if (shapePosture.kind === "rejected") {
            emitClient(jsonRpcError(null, -32103, "Gateway host request required fields are invalid", {
              reason_codes: [shapePosture.reason_code], authority_effect: "none",
            }));
            stop(shapePosture.reason_code, true, false);
            return;
          }
        }
        if (posture.kind === "response" && Object.hasOwn(parsed.value, "id")) {
          const pending = pendingHostRequests.get(String(parsed.value.id));
          if (!pending) {
            emitClient(jsonRpcError(null, -32102, "Gateway unsolicited host response rejected", {
              reason_codes: ["gateway.host-response-unsolicited"], authority_effect: "none",
            }));
            stop("gateway.host-response-unsolicited", true, false);
            return;
          }
          pendingHostRequests.delete(String(parsed.value.id));
          const resultThreadId = parsed.value.result?.thread?.id ?? parsed.value.result?.turn?.threadId;
          if (pending.thread_ref && (!backendThreadOwned(metadata.consumer_id, pending.thread_ref)
            || (pending.method !== "thread/fork" && nonEmptyString(resultThreadId)
              && `backend-thread:${digestValue(resultThreadId)}` !== pending.thread_ref))) {
            emitClient(jsonRpcError(null, -32102, "Gateway host response thread binding rejected", {
              reason_codes: ["gateway.host-response-thread-mismatch"], authority_effect: "none",
            }));
            stop("gateway.host-response-thread-mismatch", true, false);
            return;
          }
          if (requireMcpCatalog && pending.method === "mcpServerStatus/list" && pending.thread_ref) {
            const checkedAt = Date.now();
            const ready = requireRestrictedMcpCatalog
              ? hostedRestrictedMcpCatalogPosture(parsed.value.result, {requireRelay: requireMcpHookRelay}).ok
              : hostedMcpRelayCatalogPosture(parsed.value.result).ok;
            if (ready) readyMcpRelayCatalogs.set(pending.thread_ref, checkedAt);
            else readyMcpRelayCatalogs.delete(pending.thread_ref);
            if (readyMcpRelayCatalogs.size > MAX_MCP_RELAY_CHECKS_PER_SESSION) {
              readyMcpRelayCatalogs.delete(readyMcpRelayCatalogs.keys().next().value);
            }
            if (requireMcpHookRelay) {
              lastMcpRelayChecks.delete(pending.thread_ref);
              lastMcpRelayChecks.set(pending.thread_ref, {status: ready ? "listed" : "not-ready",
                checked_at_unix_ms: checkedAt});
              if (lastMcpRelayChecks.size > MAX_MCP_RELAY_CHECKS_PER_SESSION) {
                const oldestThreadRef = lastMcpRelayChecks.keys().next().value;
                lastMcpRelayChecks.delete(oldestThreadRef);
                readyMcpRelayCatalogs.delete(oldestThreadRef);
              }
            }
          }
        }
      }
      // The pinned Codex catalog requires a turn identity on all notifications
      // with a required turnId, as well as turn lifecycle events with turn.id.
      // Do not let progress, reasoning, or completion from another turn reach
      // the wrapper just because the thread is owned. An
      // event before a durable acceptance receipt is withheld in a bounded
      // queue only for one exact pending turn/start on its owned thread. It
      // reaches the wrapper only after the accepted turn ID matches; otherwise
      // the gateway closes without inferring acceptance from the event.
      if (backendAdapter.adapter_id === "codex-app-server/v1"
        && !Object.hasOwn(parsed.value, "id")
        && typeof parsed.value.method === "string"
        && codexServerNotificationRequiresAcceptedTurn(parsed.value.method, parsed.value.params)) {
        const params = parsed.value.params;
        const turnId = parsed.value.method === "turn/started" || parsed.value.method === "turn/completed"
          ? params?.turn?.id : params?.turnId;
        const validThreadId = nonEmptyString(params?.threadId) && params.threadId === params.threadId.trim()
          && Buffer.byteLength(params.threadId, "utf8") <= 256;
        const threadRef = validThreadId ? `backend-thread:${digestValue(params.threadId)}` : null;
        const validTurnId = nonEmptyString(turnId) && turnId === turnId.trim()
          && Buffer.byteLength(turnId, "utf8") <= 256;
        const turnRef = validTurnId ? digestValue(turnId) : null;
        let accepted = validThreadId && validTurnId && hostObservationsForConsumer().some((entry) =>
          (entry.kind === "turn-start-accepted" || entry.kind === "compaction-turn-accepted"
            || entry.kind === "turn-marker-observed"
            || entry.kind === "turn-completion-observed")
          && entry.thread_ref === threadRef && entry.turn_ref === turnRef);
        const compacting = validThreadId ? [...stableRequests.values()].filter((entry) =>
          entry.method === "thread/compact/start" && entry.thread_ref === threadRef
          && !compactionAcceptance(entry) && ["pending", "complete"].includes(entry.status)) : [];
        if (!accepted && validTurnId && parsed.value.method === "turn/started"
          && compacting.length === 1 && compacting[0].status === "complete"
          && isRecord(compacting[0].response?.result)
          && Object.keys(compacting[0].response.result).length === 0) {
          const entry = compacting[0];
          const material = {kind: "compaction-turn-accepted", thread_ref: threadRef,
            turn_ref: turnRef, request_key_digest: digestValue(entry.request_key),
            request_digest: entry.binding_digest, response_digest: entry.response_digest,
            event_digest: digestValue(parsed.value)};
          const observation = {...material, observation_digest: digestValue(material)};
          if (onDurableEvent("host-observation", {observation})?.ok !== true) {
            emitClient(jsonRpcError(null, -32103, "Gateway compaction turn binding is not durable", {
              reason_codes: ["gateway.compaction-turn-binding-not-durable"], authority_effect: "none",
            }));
            stop("gateway.compaction-turn-binding-not-durable", true, false);
            return;
          }
          accepted = true;
        }
        if (!accepted) {
          const pending = [...upstreamRequests.values()].filter((entry) => entry.method === "turn/start"
            && entry.thread_ref === threadRef && entry.status === "pending");
          const pendingCompact = compacting.filter((entry) => entry.status === "pending");
          if (validThreadId && validTurnId && pending.length + pendingCompact.length === 1
            && pendingPreAcceptanceEvents.length < maxBufferedMessages) {
            pendingPreAcceptanceEvents.push({thread_ref: threadRef, turn_ref: turnRef, line});
            return;
          }
          const reason = parsed.value.method === "turn/completed" ? "gateway.turn-completion-unbound"
            : parsed.value.method === "item/completed" && params?.item?.type === "contextCompaction"
              && (params.item.status === undefined || params.item.status === "completed")
              ? "gateway.compaction-observation-turn-unbound" : "gateway.turn-event-unbound";
          emitClient(jsonRpcError(null, -32103, "Gateway host turn event is not ARE-accepted", {
            reason_codes: [reason], authority_effect: "none",
          }));
          stop(reason, true, false);
          return;
        }
      }
      if (backendAdapter.adapter_id === "codex-app-server/v1" && parsed.value.method === "turn/completed") {
        const params = parsed.value.params;
        const threadRef = `backend-thread:${digestValue(params.threadId)}`;
        const turnRef = digestValue(params.turn.id);
        if (!["completed", "failed", "interrupted"].includes(params.turn.status)) {
          emitClient(jsonRpcError(null, -32103, "Gateway host completion status is not terminal", {
            reason_codes: ["gateway.turn-completion-status-invalid"], authority_effect: "none",
          }));
          stop("gateway.turn-completion-status-invalid", true, false);
          return;
        }
        const accepted = hostObservationsForConsumer().filter((entry) =>
          (entry.kind === "turn-start-accepted" || entry.kind === "compaction-turn-accepted"
            || entry.kind === "turn-marker-observed")
          && entry.thread_ref === threadRef && entry.turn_ref === turnRef);
        const prior = hostObservationsForConsumer().find((entry) => entry.kind === "turn-completion-observed"
          && entry.thread_ref === threadRef && entry.turn_ref === turnRef);
        if (accepted.length > 1 || (accepted.length === 0 && !prior)) {
          emitClient(jsonRpcError(null, -32103, "Gateway host completion acceptance is ambiguous", {
            reason_codes: ["gateway.turn-completion-acceptance-ambiguous"], authority_effect: "none",
          }));
          stop("gateway.turn-completion-acceptance-ambiguous", true, false);
          return;
        }
        const binding = accepted[0] ?? prior;
        const material = {kind: "turn-completion-observed", thread_ref: threadRef, turn_ref: turnRef,
          request_key_digest: binding.request_key_digest, request_digest: binding.request_digest,
          event_digest: digestValue(parsed.value), turn_status: params.turn.status};
        const observation = {...material, observation_digest: digestValue(material)};
        const request = [...stableRequests.values()].find((entry) =>
          (entry.method === "turn/start" || entry.method === "thread/compact/start")
          && entry.thread_ref === threadRef && entry.binding_digest === binding.request_digest
          && digestValue(entry.request_key) === binding.request_key_digest);
        if (!request) {
          emitClient(jsonRpcError(null, -32103, "Gateway host completion request is not bound", {
            reason_codes: ["gateway.turn-completion-request-unbound"], authority_effect: "none",
          }));
          stop("gateway.turn-completion-request-unbound", true, false);
          return;
        }
        if (prior && prior.turn_status !== observation.turn_status) {
          stopForHostHistoryConflict(null, "gateway.turn-completion-status-conflict", request, prior, observation);
          return;
        }
        const priorTerminal = hostObservationsForConsumer().find((entry) =>
          (entry.kind === "turn-history-verified" || entry.kind === "turn-marker-observed"
            || entry.kind === "compaction-history-verified")
          && entry.thread_ref === threadRef && entry.turn_ref === turnRef
          && ["completed", "failed", "interrupted"].includes(entry.turn_status));
        if (priorTerminal && priorTerminal.turn_status !== observation.turn_status) {
          stopForHostHistoryConflict(null, "gateway.turn-completion-status-conflict", request,
            priorTerminal, observation);
          return;
        }
        if (!prior && onDurableEvent("host-observation", {observation})?.ok !== true) {
          emitClient(jsonRpcError(null, -32103, "Gateway host completion receipt is not durable", {
            reason_codes: ["gateway.turn-completion-not-durable"], authority_effect: "none",
          }));
          stop("gateway.turn-completion-not-durable", true, false);
          return;
        }
      }
      const hostRead = Object.hasOwn(parsed.value, "id") ? pendingHostReads.get(String(parsed.value.id)) : null;
      const nativeHistoryCaptures=[];
      const readThreadRef = hostRead?.thread_ref;
      if (readThreadRef) {
        pendingHostReads.delete(String(parsed.value.id));
        if (Object.hasOwn(parsed.value, "result") && !Object.hasOwn(parsed.value, "error")) {
          const observations = [...hostObservationsForConsumer()];
          const generalHistoryRequests = hostRead.purpose === "auto-compaction"
            ? [] : [...stableRequests.values()];
          for (const request of generalHistoryRequests) {
            if (request.method !== "thread/start" || request.status !== "outcome-unknown"
              || !request.creation_acceptance || request.creation_history
              || `backend-thread:${digestValue(request.creation_acceptance.thread_id)}` !== readThreadRef
              || parsed.value.result?.thread?.id !== request.creation_acceptance.thread_id
              || !Array.isArray(parsed.value.result.thread.turns)
              || parsed.value.result.thread.turns.length !== 0) continue;
            const history = {request_key: request.request_key, request_digest: request.binding_digest,
              thread_id: request.creation_acceptance.thread_id,
              acceptance_digest: request.creation_acceptance.acceptance_digest,
              history_response_digest: digestValue(parsed.value)};
            if (onDurableEvent("thread-creation-history-verified", history)?.ok !== true) {
              emitClient(jsonRpcError(parsed.value.id, -32103, "Gateway thread creation history is not durable", {
                reason_codes: ["gateway.thread-creation-history-not-durable"], authority_effect: "none",
              }));
              stop("gateway.thread-creation-history-not-durable", true, false);
              return;
            }
            request.creation_history = history;
          }
          for (const request of generalHistoryRequests) {
            if (request.method !== "turn/start" || !["complete", "outcome-unknown"].includes(request.status)
              || request.thread_ref !== readThreadRef) continue;
            const accepted = observations.filter((entry) => entry.kind === "turn-start-accepted"
              && entry.thread_ref === request.thread_ref && entry.request_key_digest === digestValue(request.request_key)
              && entry.request_digest === request.binding_digest);
            if (accepted.length <= 1 && request.status === "outcome-unknown" && request.client_message_id) {
              const marked = observeMarkedTurnInHostHistory({request, response: parsed.value});
              if (!marked.ok) continue;
              if (accepted.length === 1 && accepted[0].turn_ref !== marked.observation.turn_ref) {
                stopForHostHistoryConflict(parsed.value.id, "gateway.turn-marker-history-conflict",
                  request, accepted[0], marked.observation);
                return;
              }
              const completion = accepted.length === 1 && observations.find((entry) =>
                entry.kind === "turn-completion-observed"
                && entry.request_key_digest === marked.observation.request_key_digest
                && entry.turn_ref === marked.observation.turn_ref);
              if (completion && completion.turn_status !== marked.observation.turn_status) {
                if (marked.observation.turn_status !== "inProgress") {
                  stopForHostHistoryConflict(parsed.value.id, "gateway.turn-completion-status-conflict",
                    request, completion, marked.observation);
                  return;
                }
                if (hostRead.audit && onDurableEvent("history-audit-completed", {audit: hostRead.audit})?.ok !== true) {
                  emitClient(jsonRpcError(parsed.value.id, -32103, "Gateway history audit completion could not be persisted", {
                    reason_codes: ["gateway.history-audit-completion-not-durable"], authority_effect: "none",
                  }));
                  stop("gateway.history-audit-completion-not-durable", true, false);
                  return;
                }
                emitClient(jsonRpcError(parsed.value.id, -32105, "Host history snapshot is behind a durable terminal observation", {
                  reason_codes: ["gateway.turn-history-stale"], authority_effect: "none",
                }));
                return;
              }
              const priorMarked = observations.filter((entry) => entry.kind === "turn-marker-observed"
                && entry.request_key_digest === marked.observation.request_key_digest
                && entry.request_digest === marked.observation.request_digest
                && entry.client_message_id_digest === marked.observation.client_message_id_digest);
              const conflictingMarker = priorMarked.find((entry) => entry.turn_ref !== marked.observation.turn_ref
                || (entry.turn_status !== "inProgress" && entry.turn_status !== marked.observation.turn_status));
              if (conflictingMarker) {
                stopForHostHistoryConflict(parsed.value.id, "gateway.turn-marker-history-conflict",
                  request, conflictingMarker, marked.observation);
                return;
              }
              if (!priorMarked.some((entry) => entry.turn_status === marked.observation.turn_status)) {
                const recorded = onDurableEvent("host-observation", {observation: marked.observation});
                if (recorded?.ok !== true) {
                  emitClient(jsonRpcError(parsed.value.id, -32103, "Gateway host marker receipt is not durable", {
                    reason_codes: ["gateway.turn-marker-not-durable"], authority_effect: "none",
                  }));
                  stop("gateway.turn-marker-not-durable", true, false);
                  return;
                }
                observations.push(marked.observation);
              }
              if (["completed", "interrupted", "failed"].includes(marked.observation.turn_status)
                && typeof wrapper.reconcileRecoveredTerminalTurn === "function") {
                const durableMarked = observations.find((entry) => entry.kind === "turn-marker-observed"
                  && entry.request_key_digest === marked.observation.request_key_digest
                  && entry.request_digest === marked.observation.request_digest
                  && entry.client_message_id_digest === marked.observation.client_message_id_digest
                  && entry.turn_ref === marked.observation.turn_ref
                  && entry.turn_status === marked.observation.turn_status);
                const hostTurn = parsed.value.result.thread.turns.find((turn) =>
                  isRecord(turn) && nonEmptyString(turn.id)
                  && digestValue(turn.id) === marked.observation.turn_ref);
                const reconciled = await wrapper.reconcileRecoveredTerminalTurn({request,
                  marker_observation: durableMarked, response: parsed.value,
                  thread_id: parsed.value.result.thread.id, turn_id: hostTurn.id});
                if (!reconciled?.ok) {
                  emitClient(jsonRpcError(parsed.value.id, -32103, "ARE marked turn could not be reconciled", {
                    reason_codes: reconciled?.reason_codes ?? ["gateway.recovery-marker-terminal-failed"],
                    authority_effect: "none",
                  }));
                  stop("gateway.recovery-marker-terminal-failed", true, false);
                  return;
                }
                if (["already-completed", "already-reconciled", "reconciled-terminal"].includes(reconciled.disposition)
                  && /^[0-9a-f]{64}$/.test(reconciled.semantic_receipt_digest ?? "")) {
                  const material = {schema_version: GATEWAY_TURN_RECOVERY_SCHEMA,
                    request_key: request.request_key, request_digest: request.binding_digest,
                    thread_id: parsed.value.result.thread.id, turn_id: hostTurn.id,
                    turn_status: marked.observation.turn_status,
                    host_observation_digest: durableMarked.observation_digest,
                    semantic_receipt_digest: reconciled.semantic_receipt_digest,
                    authority_effect: "none"};
                  recoveryCandidates.set(request.request_key,
                    freezeResult({...material, receipt_digest: digestValue(material)}));
                }
              }
              continue;
            }
            if (accepted.length !== 1) continue;
            const verified = verifyAcceptedTurnInHostHistory({request, acceptance: accepted[0], response: parsed.value});
            if (!verified.ok) continue;
            const completion = observations.find((entry) => entry.kind === "turn-completion-observed"
              && entry.request_key_digest === verified.observation.request_key_digest
              && entry.turn_ref === verified.observation.turn_ref);
            const prior = observations.find((entry) => entry.kind === "turn-history-verified"
              && entry.request_key_digest === verified.observation.request_key_digest
              && entry.turn_ref === verified.observation.turn_ref
              && (entry.turn_status === verified.observation.turn_status || entry.turn_status !== "inProgress"));
            if (prior && prior.turn_status !== verified.observation.turn_status) {
              if (verified.observation.turn_status === "inProgress"
                && ["completed", "failed", "interrupted"].includes(prior.turn_status)) {
                // A delayed active snapshot cannot supersede a durable terminal
                // observation. Reject only this read; a different terminal
                // outcome remains a session fault below.
                if (hostRead.audit && onDurableEvent("history-audit-completed", {audit: hostRead.audit})?.ok !== true) {
                  emitClient(jsonRpcError(parsed.value.id, -32103, "Gateway history audit completion could not be persisted", {
                    reason_codes: ["gateway.history-audit-completion-not-durable"], authority_effect: "none",
                  }));
                  stop("gateway.history-audit-completion-not-durable", true, false);
                  return;
                }
                emitClient(jsonRpcError(parsed.value.id, -32105, "Host history snapshot is behind a durable terminal observation", {
                  reason_codes: ["gateway.turn-history-stale"], authority_effect: "none",
                }));
                return;
              }
              stopForHostHistoryConflict(parsed.value.id, "gateway.turn-history-status-conflict",
                request, prior, verified.observation);
              return;
            }
            if ((request.recovered !== true && !completion
                && ["completed", "interrupted", "failed"].includes(verified.observation.turn_status))
              || (completion && completion.turn_status !== verified.observation.turn_status)) {
              if (hostRead.audit && onDurableEvent("history-audit-completed", {audit: hostRead.audit})?.ok !== true) {
                emitClient(jsonRpcError(parsed.value.id, -32103, "Gateway history audit completion could not be persisted", {
                  reason_codes: ["gateway.history-audit-completion-not-durable"], authority_effect: "none",
                }));
                stop("gateway.history-audit-completion-not-durable", true, false);
                return;
              }
              emitClient(jsonRpcError(parsed.value.id, -32106, "Host history is not aligned with the native completion receipt", {
                reason_codes: [completion ? "gateway.turn-history-stale" : "gateway.turn-history-unsettled"],
                authority_effect: "none",
              }));
              return;
            }
            if (!prior) {
              const recorded = onDurableEvent("host-observation", {observation: verified.observation});
              if (recorded?.ok !== true) {
                emitClient(jsonRpcError(parsed.value.id, -32103, "Gateway host history receipt is not durable", {
                  reason_codes: ["gateway.turn-history-not-durable"], authority_effect: "none",
                }));
                stop("gateway.turn-history-not-durable", true, false);
                return;
              }
              observations.push(verified.observation);
            }
            if (request.status === "complete" && ["completed", "interrupted", "failed"].includes(verified.observation.turn_status)
              && (!prior || prior.turn_status === verified.observation.turn_status)
              && typeof wrapper.reconcileRecoveredTerminalTurn === "function") {
              const hostTurn = parsed.value.result.thread.turns.find((turn) =>
                isRecord(turn) && nonEmptyString(turn.id) && digestValue(turn.id) === accepted[0].turn_ref);
              const reconciled = await wrapper.reconcileRecoveredTerminalTurn({request, acceptance: accepted[0],
                response: parsed.value, thread_id: parsed.value.result.thread.id, turn_id: hostTurn.id});
              if (!reconciled?.ok) {
                emitClient(jsonRpcError(parsed.value.id, -32103, "ARE recovered turn could not be reconciled", {
                  reason_codes: reconciled?.reason_codes ?? ["gateway.recovery-terminal-failed"], authority_effect: "none",
                }));
                stop("gateway.recovery-terminal-failed", true, false);
                return;
              }
            }
            if(allowAcknowledgedPreparedPrompts && request.status==='complete'
              && ['completed','failed','interrupted'].includes(verified.observation.turn_status))
              nativeHistoryCaptures.push({request_key:request.request_key,observation:verified.observation});
          }
          for (const request of stableRequests.values()) {
            if (request.method !== "thread/compact/start" || request.status !== "complete"
              || (hostRead.purpose === "auto-compaction"
                && request.request_key !== hostRead.compaction_request_key)
              || request.thread_ref !== readThreadRef || request.response?.error) continue;
            const accepted = observations.filter((entry) => entry.kind === "compaction-turn-accepted"
              && entry.thread_ref === request.thread_ref
              && entry.request_key_digest === digestValue(request.request_key)
              && entry.request_digest === request.binding_digest);
            if (accepted.length !== 1) continue;
            const verified = verifyAcceptedCompactionInHostHistory({request, acceptance: accepted[0],
              response: parsed.value});
            if (!verified.ok) continue;
            const prior = observations.filter((entry) => entry.kind === "compaction-history-verified"
              && entry.thread_ref === request.thread_ref && entry.turn_ref === accepted[0].turn_ref
              && entry.request_key_digest === accepted[0].request_key_digest);
            const nativeItem = observations.find((entry) => entry.kind === "compaction-item-completed"
              && entry.thread_ref === request.thread_ref && entry.turn_ref === accepted[0].turn_ref);
            const nativeTerminal = observations.find((entry) => entry.kind === "turn-completion-observed"
              && entry.thread_ref === request.thread_ref && entry.turn_ref === accepted[0].turn_ref
              && entry.request_key_digest === accepted[0].request_key_digest);
            const conflict = prior.find((entry) => entry.item_ref !== verified.observation.item_ref)
              ?? (nativeItem?.item_ref !== undefined && nativeItem.item_ref !== verified.observation.item_ref ? nativeItem : null)
              ?? (nativeTerminal?.turn_status !== undefined && nativeTerminal.turn_status !== "completed" ? nativeTerminal : null);
            if (conflict) {
              stopForHostHistoryConflict(parsed.value.id, "gateway.compaction-history-conflict",
                request, conflict, verified.observation);
              return;
            }
            if (prior.length === 0) {
              const recorded = onDurableEvent("host-observation", {observation: verified.observation});
              if (recorded?.ok !== true) {
                emitClient(jsonRpcError(parsed.value.id, -32103, "Gateway compaction history receipt is not durable", {
                  reason_codes: ["gateway.compaction-history-not-durable"], authority_effect: "none",
                }));
                stop("gateway.compaction-history-not-durable", true, false);
                return;
              }
              observations.push(verified.observation);
            }
          }
        }
      }
      if (hostRead?.audit && onDurableEvent("history-audit-completed", {audit: hostRead.audit})?.ok !== true) {
        emitClient(jsonRpcError(parsed.value.id, -32103, "Gateway history audit completion could not be persisted", {
          reason_codes: ["gateway.history-audit-completion-not-durable"], authority_effect: "none",
        }));
        stop("gateway.history-audit-completion-not-durable", true, false);
        return;
      }
      // Publish only after ALL validation/reconciliation and durable audit completion.
      // A read begun before a mutation, newer read, await-time detach or epoch
      // change cannot repopulate a cleared capture. Never restore this map.
      if(hostRead && nativeHistoryRevision!==null && hostRead.history_capture_revision===nativeHistoryRevision
        && hostRead.history_capture_epoch===connectionEpochDigest && hostRead.history_capture_attachment===reconnectCount
        && acknowledgedReaderAvailable()) {
        for(const c of nativeHistoryCaptures)currentNativeHistories.set(c.request_key,freezeResult({observation:c.observation,
          revision:nativeHistoryRevision,epoch:connectionEpochDigest,attachment:reconnectCount}));
        if(retainedProtocolBytes()>maxRetainedBytes)invalidateNativeHistory();
      }
      const internalRecoveryRead=pendingRecoveryReads.get(String(parsed.value.id));
      if(internalRecoveryRead) {
        try {
          const batch=internalRecoveryRead.batch;assertRecoveryBatch(batch);
          const expected=batch.coverage.accepted.filter(r=>r.thread_id===internalRecoveryRead.thread_id);
          const turns=parsed.value.result?.thread?.turns;
          if(hostRead?.purpose!=='recovery-batch' || Object.hasOwn(parsed.value,'error')
            || parsed.value.result?.thread?.id!==internalRecoveryRead.thread_id || !Array.isArray(turns)
            || turns.length!==expected.length || new Set(turns.map(t=>t?.id)).size!==turns.length
            || turns.some(t=>!nonEmptyString(t?.id) || !expected.some(r=>r.query.nativeTurnId===t.id))
            || nativeHistoryCaptures.length!==expected.length
            || expected.some(r=>nativeHistoryCaptures.filter(c=>c.request_key===r.request_key).length!==1))throw Error('unverified');
          for(const c of nativeHistoryCaptures)batch.captures.set(c.request_key,freezeResult({observation:c.observation,
            revision:batch.revision,epoch:batch.epoch,attachment:batch.attachment}));
          batch.threadHistories.push({thread_ref:`backend-thread:${digestValue(internalRecoveryRead.thread_id)}`,response_digest:digestValue(parsed.value)});
          assertRecoveryBatch(batch);pendingRecoveryReads.delete(String(parsed.value.id));internalRecoveryRead.resolve();
        }catch{pendingRecoveryReads.delete(String(parsed.value.id));internalRecoveryRead.reject(Error('gateway.recovery-history-native-read-unverified'));}
        return; // No internal response ID/raw native history reaches the client.
      }
      const autoCompactionRead = Object.hasOwn(parsed.value, "id")
        ? pendingAutoCompactionReads.get(String(parsed.value.id)) : null;
      if (autoCompactionRead) {
        pendingAutoCompactionReads.delete(String(parsed.value.id));
        if (closed) return;
        if (reconnectCount !== autoCompactionRead.attachment_generation || !client || client.destroyed) {
          emitClient(jsonRpcError(autoCompactionRead.client_id, -32093,
            "Managed compaction recovery needs a new client request", {
              reason_codes: ["gateway.compaction-recovery-retry-required"], authority_effect: "none",
            }));
        } else if (Object.hasOwn(parsed.value, "error") || unsettledCompaction()) {
          emitClient(jsonRpcError(autoCompactionRead.client_id, -32093,
            "Managed compaction recovery is not yet verified", {
              reason_codes: [Object.hasOwn(parsed.value, "error")
                ? "gateway.compaction-history-read-failed" : "gateway.compaction-unsettled"],
              authority_effect: "none",
            }));
        } else processClientLine(autoCompactionRead.line);
        return;
      }
      if (parsed.value.method === "thread/started") {
        const threadId = parsed.value.params?.thread?.id;
        const threadRef = nonEmptyString(threadId) ? `backend-thread:${digestValue(threadId)}` : null;
        const alreadyOwned = threadRef && backendThreadOwned(metadata.consumer_id, threadRef);
        if (!alreadyOwned && (!nonEmptyString(threadId) || pendingThreadCreations.size === 0
          || pendingThreadStarted.has(threadId) || pendingThreadStarted.size >= maxBufferedMessages)) {
          emitClient(jsonRpcError(null, -32102, "Gateway unbound backend-thread notification rejected", {
            reason_codes: ["gateway.thread-started-unbound"], authority_effect: "none",
          }));
          stop("gateway.thread-started-unbound", true, false);
          return;
        }
        if (!alreadyOwned && backendAdapter.adapter_id === "codex-app-server/v1") {
          // A notification has no creation request ID. Its thread ID is not
          // trusted until the matching creation response proves the binding.
          pendingThreadStarted.set(threadId, parsed.value);
          return;
        }
        if (!alreadyOwned) {
          const claim = claimBackendThread(metadata.consumer_id, {method: "thread/resume", params: {threadId}}, {createdByGateway: true});
          if (!claim.ok) {
            emitClient(jsonRpcError(null, -32102, "Gateway backend-thread notification binding rejected", {
              reason_codes: claim.reason_codes, authority_effect: "none",
            }));
            stop("gateway.thread-started-binding-rejected", true, false);
            return;
          }
        }
      }
      const pendingThreadCreationId = Object.hasOwn(parsed.value, "id")
        ? pendingThreadCreations.get(String(parsed.value.id))?.client_id : undefined;
      if (pendingThreadCreationId !== undefined) {
        pendingThreadCreations.delete(String(parsed.value.id));
        if (Object.hasOwn(parsed.value, "result") && !Object.hasOwn(parsed.value, "error")) {
          const threadId = parsed.value.result?.thread?.id;
          const claim = claimBackendThread(metadata.consumer_id, {method: "thread/resume", params: {threadId}}, {createdByGateway: true});
          if (!claim.ok) {
            emitClient(jsonRpcError(pendingThreadCreationId, -32102, "Gateway backend-thread creation binding rejected", {
              reason_codes: claim.reason_codes, authority_effect: "none",
            }));
            stop("gateway.thread-creation-binding-rejected", true, false);
            return;
          }
          const creationRequest = upstreamRequests.get(String(parsed.value.id));
          let creationAcceptance = null;
          if (creationRequest?.method === "thread/start" && backendAdapter.adapter_id === "codex-app-server/v1") {
            const material = {request_key: creationRequest.request_key,
              request_digest: creationRequest.binding_digest, thread_id: threadId,
              response_digest: digestValue(parsed.value)};
            const acceptance = {...material, acceptance_digest: digestValue(material)};
            if (onDurableEvent("thread-creation-accepted", acceptance)?.ok !== true) {
              emitClient(jsonRpcError(pendingThreadCreationId, -32103, "Gateway thread creation acceptance is not durable", {
                reason_codes: ["gateway.thread-creation-acceptance-not-durable"], authority_effect: "none",
              }));
              stop("gateway.thread-creation-acceptance-not-durable", true, false);
              return;
            }
            creationRequest.creation_acceptance = acceptance;
            freshThreadCreations.set(threadId, acceptance);
            creationAcceptance = acceptance;
          }
          if (requireBoundNativeCreation) {
            const joined = creationAcceptance
              ? await bindNativeThreadCreation(metadata.consumer_id, creationAcceptance)
              : {ok: false, reason_codes: ["binding.creation-acceptance-required"]};
            if (!joined.ok) {
              emitClient(jsonRpcError(pendingThreadCreationId, -32104,
                "Gateway native thread was not bound to a verified conversation", {
                  reason_codes: joined.reason_codes, authority_effect: "none",
                }));
              stop("gateway.native-creation-binding-rejected", true, false);
              return;
            }
          }
          const started = pendingThreadStarted.get(threadId);
          if(pendingThreadCreationStatus.some(value=>value.params.threadId!==threadId)){
            emitClient(jsonRpcError(null,-32102,'Gateway unmatched backend-thread notification rejected',{
              reason_codes:['gateway.thread-started-unmatched'],authority_effect:'none'}));
            stop('gateway.thread-started-unmatched',true,false);return;
          }
          if (started) {
            pendingThreadStarted.delete(threadId);
            const startedActions = await wrapper.processServerMessage(started);
            if (startedActions.to_server.length > 0) {
              emitClient(jsonRpcError(null, -32102, "Gateway deferred thread notification produced an unbound action", {
                reason_codes: ["gateway.thread-started-action-unsupported"], authority_effect: "none",
              }));
              stop("gateway.thread-started-action-unsupported", true, false);
              return;
            }
            for (const notification of startedActions.to_client) emitClient(notification);
          }
          while(pendingThreadCreationStatus.length){
            const value=pendingThreadCreationStatus[0];
            if(!backendThreadOwned(metadata.consumer_id,`backend-thread:${digestValue(value.params.threadId)}`))
              throw Error('gateway.host-event-thread-unowned');
            const deferred=await wrapper.processServerMessage(value);
            if(deferred.to_server.length){
              stop('gateway.thread-started-action-unsupported',true,false);return;
            }
            for(const notification of deferred.to_client)emitClient(notification);
            pendingThreadCreationStatus.shift();
          }
        }
        if (pendingThreadCreations.size === 0 && (pendingThreadStarted.size > 0 || pendingThreadCreationStatus.length)) {
          emitClient(jsonRpcError(null, -32102, "Gateway unmatched backend-thread notification rejected", {
            reason_codes: ["gateway.thread-started-unmatched"], authority_effect: "none",
          }));
          stop("gateway.thread-started-unmatched", true, false);
          return;
        }
      }
      const pendingSteer = Object.hasOwn(parsed.value, "id") ? pendingHostSteers.get(String(parsed.value.id)) : null;
      if (pendingSteer) {
        pendingHostSteers.delete(String(parsed.value.id));
        if (Object.hasOwn(parsed.value, "result") && !Object.hasOwn(parsed.value, "error")) {
          if (parsed.value.result?.turnId !== pendingSteer.expected_turn_id) {
            emitClient(jsonRpcError(pendingSteer.client_id, -32103, "Gateway host steer binding rejected", {
              reason_codes: ["gateway.steer-turn-mismatch"], authority_effect: "none",
            }));
            stop("gateway.steer-turn-mismatch", true, false);
            return;
          }
          const observation = {
            kind: "steer-accepted", thread_ref: pendingSteer.thread_ref, turn_ref: pendingSteer.turn_ref,
            request_digest: pendingSteer.request_digest, response_digest: digestValue(parsed.value),
            ...(pendingSteer.request_key_digest ? {request_key_digest: pendingSteer.request_key_digest} : {}),
          };
          observation.observation_digest = digestValue(observation);
          const recorded = onDurableEvent("host-observation", {observation});
          if (recorded?.ok !== true) {
            emitClient(jsonRpcError(pendingSteer.client_id, -32103, "Gateway host steer receipt is not durable", {
              reason_codes: ["gateway.steer-observation-not-durable"], authority_effect: "none",
            }));
            stop("gateway.steer-observation-not-durable", true, false);
            return;
          }
        }
      }
      if (parsed.value.method === "item/completed" && parsed.value.params?.item?.type === "contextCompaction"
        && (parsed.value.params.item.status === undefined || parsed.value.params.item.status === "completed")) {
        const params = parsed.value.params;
        const threadRef = nonEmptyString(params.threadId) ? `backend-thread:${digestValue(params.threadId)}` : null;
        if (!threadRef || !backendThreadOwned(metadata.consumer_id, threadRef)
          || !nonEmptyString(params.item.id)) {
          emitClient(jsonRpcError(null, -32103, "Gateway unbound host compaction observation rejected", {
            reason_codes: ["gateway.compaction-observation-unbound"], authority_effect: "none",
          }));
          stop("gateway.compaction-observation-unbound", true, false);
          return;
        }
        const turnRef = nonEmptyString(params.turnId) && params.turnId === params.turnId.trim()
          && Buffer.byteLength(params.turnId, "utf8") <= 256 ? digestValue(params.turnId) : null;
        if (backendAdapter.adapter_id === "codex-app-server/v1"
          && (!turnRef || !hostObservationsForConsumer().some((entry) =>
            (entry.kind === "turn-start-accepted" || entry.kind === "compaction-turn-accepted"
              || entry.kind === "turn-marker-observed"
              || entry.kind === "turn-completion-observed")
            && entry.thread_ref === threadRef && entry.turn_ref === turnRef))) {
          emitClient(jsonRpcError(null, -32103, "Gateway host compaction turn is not ARE-accepted", {
            reason_codes: ["gateway.compaction-observation-turn-unbound"], authority_effect: "none",
          }));
          stop("gateway.compaction-observation-turn-unbound", true, false);
          return;
        }
        const observation = {
          kind: "compaction-item-completed", thread_ref: threadRef,
          turn_ref: turnRef,
          item_ref: digestValue(params.item.id),
          item_status: params.item.status === "completed" ? "completed" : "not-reported",
        };
        observation.observation_digest = digestValue(observation);
        const recoveredItem = hostObservationsForConsumer().find((entry) =>
          entry.kind === "compaction-history-verified" && entry.thread_ref === threadRef
          && entry.turn_ref === turnRef);
        if (recoveredItem && recoveredItem.item_ref !== observation.item_ref) {
          const request = [...stableRequests.values()].find((entry) =>
            entry.method === "thread/compact/start" && entry.thread_ref === threadRef
            && entry.binding_digest === recoveredItem.request_digest
            && digestValue(entry.request_key) === recoveredItem.request_key_digest);
          if (!request) {
            stop("gateway.compaction-item-history-request-unbound", true, false);
            return;
          }
          stopForHostHistoryConflict(null, "gateway.compaction-item-history-conflict",
            request, recoveredItem, observation);
          return;
        }
        const recorded = onDurableEvent("host-observation", {observation});
        if (recorded?.ok !== true) {
          emitClient(jsonRpcError(null, -32103, "Gateway host compaction receipt is not durable", {
            reason_codes: ["gateway.compaction-observation-not-durable"], authority_effect: "none",
          }));
          stop("gateway.compaction-observation-not-durable", true, false);
          return;
        }
      }
      if (backendAdapter.adapter_id === "codex-app-server/v1"
        && !Object.hasOwn(parsed.value, "id") && typeof parsed.value.method === "string") {
        const params = parsed.value.params;
        const compactTurnId = parsed.value.method === "turn/started" || parsed.value.method === "turn/completed"
          ? params?.turn?.id : params?.turnId;
        const compactThreadRef = nonEmptyString(params?.threadId)
          ? `backend-thread:${digestValue(params.threadId)}` : null;
        const compactTurnRef = nonEmptyString(compactTurnId) ? digestValue(compactTurnId) : null;
        const compactAccepted = compactThreadRef && compactTurnRef
          && hostObservationsForConsumer().find((observation) =>
            observation.kind === "compaction-turn-accepted"
            && observation.thread_ref === compactThreadRef
            && observation.turn_ref === compactTurnRef);
        if (compactAccepted) {
          const lifecycle = ["turn/started", "turn/completed", "thread/tokenUsage/updated"]
            .includes(parsed.value.method);
          const item = ["item/started", "item/completed"].includes(parsed.value.method)
            && params?.item?.type === "contextCompaction";
          if (!lifecycle && !item) {
            emitClient(jsonRpcError(null, -32103, "Gateway compaction emitted an ungoverned event", {
              reason_codes: ["gateway.compaction-event-ungoverned"], authority_effect: "none",
            }));
            stop("gateway.compaction-event-ungoverned", true, false);
            return;
          }
          if (parsed.value.method === "turn/completed" && params.turn.status === "completed"
            && !hostObservationsForConsumer().some((observation) =>
              observation.kind === "compaction-item-completed"
              && observation.thread_ref === compactThreadRef
              && observation.turn_ref === compactTurnRef)) {
            emitClient(jsonRpcError(null, -32103, "Gateway compaction completed without its item", {
              reason_codes: ["gateway.compaction-item-missing"], authority_effect: "none",
            }));
            stop("gateway.compaction-item-missing", true, false);
            return;
          }
          emitClient(parsed.value);
          return;
        }
      }
      const stable = Object.hasOwn(parsed.value, "id") ? upstreamRequests.get(String(parsed.value.id)) : null;
      if (stable?.method === "turn/start" && backendAdapter.adapter_id === "codex-app-server/v1"
        && Object.hasOwn(parsed.value, "result") && !Object.hasOwn(parsed.value, "error")) {
        const turnId = parsed.value.result?.turn?.id;
        const responseThreadId = parsed.value.result?.turn?.threadId;
        if (!stable.thread_ref || !backendThreadOwned(metadata.consumer_id, stable.thread_ref)
          || !nonEmptyString(turnId) || (nonEmptyString(responseThreadId)
            && `backend-thread:${digestValue(responseThreadId)}` !== stable.thread_ref)) {
          emitClient(jsonRpcError(stable.client_id, -32103, "Gateway host turn-start acceptance is unbound", {
            reason_codes: ["gateway.turn-start-acceptance-unbound"], authority_effect: "none",
          }));
          stop("gateway.turn-start-acceptance-unbound", true, false);
          return;
        }
        const observation = {
          kind: "turn-start-accepted", thread_ref: stable.thread_ref,
          turn_ref: digestValue(turnId), request_key_digest: digestValue(stable.request_key),
          request_digest: stable.binding_digest, response_digest: digestValue(parsed.value),
        };
        observation.observation_digest = digestValue(observation);
        const recorded = onDurableEvent("host-observation", {observation});
        if (recorded?.ok !== true) {
          emitClient(jsonRpcError(stable.client_id, -32103, "Gateway host turn-start acceptance is not durable", {
            reason_codes: ["gateway.turn-start-acceptance-not-durable"], authority_effect: "none",
          }));
          stop("gateway.turn-start-acceptance-not-durable", true, false);
          return;
        }
        if (allowAcknowledgedPreparedPrompts && !stable.generated) {
          if (stable.native_acceptance || stable.dispatch_connection_epoch_digest !== connectionEpochDigest || reconnectCount !== 1) {
            stop('gateway.native-acknowledgement-conflict', true, false); return;
          }
          stable.native_acceptance = freezeResult({native_turn_id: turnId, host_observation: observation,
            connection_epoch_digest: connectionEpochDigest});
        }
      }
      if (stable?.method === "thread/compact/start" && backendAdapter.adapter_id === "codex-app-server/v1"
        && Object.hasOwn(parsed.value, "result") && !Object.hasOwn(parsed.value, "error")
        && (!isRecord(parsed.value.result) || Object.keys(parsed.value.result).length !== 0)) {
        emitClient(jsonRpcError(stable.client_id, -32103, "Gateway host compaction acknowledgement changed", {
          reason_codes: ["gateway.compaction-ack-shape-invalid"], authority_effect: "none",
        }));
        stop("gateway.compaction-ack-shape-invalid", true, false);
        return;
      }
      const wrapperMessage = stable ? {...parsed.value, id: stable.wrapper_id} : parsed.value;
      const actions = stable?.method === "thread/compact/start"
        ? {to_server: [], to_client: [wrapperMessage]}
        : await wrapper.processServerMessage(wrapperMessage);
      const generatedModelEntryReceipts = requireModelEntryReceipt
        ? verifiedModelEntryReceipts(actions, "generated") : null;
      if (requireModelEntryReceipt && generatedModelEntryReceipts === null) {
        emitClient(jsonRpcError(null, -32105, "Gateway generated model-entry receipt rejected", {
          reason_codes: ["gateway.model-entry-receipt-missing-or-invalid"], authority_effect: "none",
        }));
        stop("gateway.generated-model-entry-receipt-invalid", true, false);
        return;
      }
      if (stable?.generated) {
        stable.response = wrapperMessage;
        stable.response_digest = digestValue(wrapperMessage);
        const outcome = onDurableEvent("dispatch-outcome", {request_key: stable.request_key,
          response: stable.response, response_digest: stable.response_digest});
        if (outcome?.ok !== true) { stopForUndurableDispatchOutcome(stable.client_id); return; }
        stable.status = "complete";
        upstreamRequests.delete(String(stable.upstream_id));
      }
      observeInitializationResponse(wrapperMessage);
      if (initialization.status === "complete") startWindowsBackendSandboxAttestation();
      for (const candidate of actions.to_server) {
        if (allowAcknowledgedPreparedPrompts && candidate.method === 'turn/start') {
          emitClient(jsonRpcError(null, -32105, 'Generated model entry has no owned prepared admission', {
            reason_codes: ['gateway.prepared-generated-turn-unowned'], authority_effect: 'none'}));
          stop('gateway.prepared-generated-turn-unowned', true, false); return;
        }
        if (requireModelEntryReceipt && MODEL_ENTRY_METHODS.has(candidate.method)
          && candidate.method !== "turn/start") {
          emitClient(jsonRpcError(null, -32105,
            "Generated model-entry method has no objective receipt contract", {
              reason_codes: ["gateway.model-entry-method-unsupported"], authority_effect: "none",
            }));
          stop("gateway.generated-model-entry-method-unsupported", true, false);
          return;
        }
        if (restrictedHostConfig && MODEL_ENTRY_METHODS.has(candidate.method)
          && !restrictedHostConfigMatches(restrictedHostConfig)) {
          readyMcpRelayCatalogs.clear();
          emitClient(jsonRpcError(null, -32087, "Managed generated turn host configuration changed", {
            reason_codes: ["gateway.restricted-host-config-drift"], authority_effect: "none",
          }));
          stop("gateway.restricted-host-config-drift", true, false);
          return;
        }
        if (requireMcpCatalog && candidate.method === "turn/start") {
          const threadRef = nonEmptyString(candidate.params?.threadId)
            ? `backend-thread:${digestValue(candidate.params.threadId)}` : null;
          const checkedAt = threadRef ? readyMcpRelayCatalogs.get(threadRef) : null;
          if (threadRef) readyMcpRelayCatalogs.delete(threadRef);
          if (!checkedAt || Date.now() - checkedAt > MCP_RELAY_CATALOG_TTL_MS) {
            emitClient(jsonRpcError(null, -32086, "Managed generated turn needs a fresh MCP catalog preflight", {
              reason_codes: [mcpCatalogReason], authority_effect: "none",
            }));
            stop(mcpCatalogReason, true, false);
            return;
          }
        }
        if (turnIngressBlockedReason && MODEL_ENTRY_METHODS.has(candidate.method)) {
          emitClient(jsonRpcError(null, -32085, "Managed generated turn execution is paused", {
            reason_codes: [turnIngressBlockedReason], authority_effect: "none",
          }));
          stop("gateway.turn-ingress-paused", true, false);
          return;
        }
        if (backendAdapter.adapter_id === "codex-app-server/v1") {
          const parameterPosture = codexGatewayGeneratedParameterPosture(candidate,
            {allow_objective_context: requireModelEntryReceipt,
              model_entry_receipt: generatedModelEntryReceipts?.get(digestValue(candidate)) ?? null});
          if (parameterPosture.kind === "rejected") {
            emitClient(jsonRpcError(null, -32082, "ARE generated host parameters are not governed", {
              reason_codes: [parameterPosture.reason_code], authority_effect: "none",
            }));
            stop("gateway.generated-host-parameters-ungoverned", true, false);
            return;
          }
        }
        if (mutatesBackendThread(candidate.method) && unsettledThreadCreation()) {
          emitClient(jsonRpcError(null, -32093, "Gateway thread creation is unsettled", {
            reason_codes: ["gateway.server-mutation-creation-unsettled"], authority_effect: "none",
          }));
          stop("gateway.server-mutation-creation-unsettled", true, false);
          return;
        }
        if (mutatesBackendThread(candidate.method) && [...stableRequests.values()].some((entry) =>
          entry.status === "outcome-unknown" && mutatesBackendThread(entry.method))) {
          emitClient(jsonRpcError(null, -32093, "Gateway session has an unresolved backend mutation", {
            reason_codes: ["gateway.server-mutation-outcome-unknown"], authority_effect: "none",
          }));
          stop("gateway.server-mutation-outcome-unknown", true, false);
          return;
        }
        const claim = claimBackendThread(metadata.consumer_id, candidate);
        const binding = claim.ok && MODEL_ENTRY_METHODS.has(candidate.method)
          ? await authorizeBoundModelEntry(metadata.consumer_id, candidate) : {ok: true};
        if (claim.ok && binding.ok) continue;
        emitClient(jsonRpcError(null, claim.ok ? -32104 : -32102,
          claim.ok ? "Gateway conversation binding rejected generated model entry"
            : "Gateway backend-thread ownership rejected", {
          reason_codes: claim.ok ? binding.reason_codes : claim.reason_codes, authority_effect: "none",
        }));
        stop(claim.ok ? "gateway.conversation-binding-rejected" : "gateway.thread-ownership-rejected", true, false);
        return;
      }
      const forwardedServerMessages = [];
      for (const [actionIndex, candidate] of actions.to_server.entries()) {
        if (continuityMode !== ACKNOWLEDGED_CONTINUITY_MODE || !mutatesBackendThread(candidate.method)) {
          forwardedServerMessages.push(candidate);
          continue;
        }
        if (candidate.method !== "turn/start" || !Object.hasOwn(candidate, "id")
          || !nonEmptyString(candidate.params?.threadId)) {
          emitClient(jsonRpcError(null, -32093, "Gateway generated mutation has no durable dispatch contract", {
            reason_codes: ["gateway.generated-mutation-unsupported"], authority_effect: "none",
          }));
          stop("gateway.generated-mutation-unsupported", true, false);
          return;
        }
        const requestKey = `${GENERATED_REQUEST_PREFIX}${digestValue({trigger: digestValue(wrapperMessage),
          action_index: actionIndex, method: candidate.method, params: candidate.params})}`;
        if (stableRequests.has(requestKey)) {
          emitClient(jsonRpcError(null, -32093, "Gateway generated request was already dispatched", {
            reason_codes: ["gateway.generated-request-repeated"], authority_effect: "none",
          }));
          stop("gateway.generated-request-repeated", true, false);
          return;
        }
        const upstreamId = `are-gateway:${metadata.consumer_id}:${++upstreamRequestSequence}`;
        const threadRef = `backend-thread:${digestValue(candidate.params.threadId)}`;
        const bindingDigest = digestValue({method: candidate.method, params: candidate.params});
        const intent = onDurableEvent("dispatch-intent", {request_key: requestKey, method: candidate.method,
          binding_digest: bindingDigest, thread_ref: threadRef});
        if (intent?.ok !== true) {
          emitClient(jsonRpcError(null, -32093, "Gateway generated request intent is not durable", {
            reason_codes: ["gateway.generated-intent-not-durable"], authority_effect: "none",
          }));
          stop("gateway.generated-intent-not-durable", true, false);
          return;
        }
        const entry = {request_key: requestKey, method: candidate.method, binding_digest: bindingDigest,
          thread_ref: threadRef, wrapper_id: candidate.id, client_id: candidate.id, upstream_id: upstreamId,
          status: "pending", response: null, response_digest: null, generated: true};
        if (requireModelEntryReceipt) {
          const receipt = generatedModelEntryReceipts.get(digestValue(candidate));
          const proof = {receipt, forwarded_binding_digest: bindingDigest};
          const persisted = onDurableEvent("model-entry-verified", {request_key: requestKey, ...proof});
          if (persisted?.ok !== true) {
            emitClient(jsonRpcError(null, -32105, "Gateway generated model-entry proof is not durable", {
              reason_codes: ["gateway.model-entry-proof-not-durable"], authority_effect: "none",
            }));
            stop("gateway.generated-model-entry-proof-not-durable", true, false);
            return;
          }
          entry.model_entry_proof = proof;
        }
        stableRequests.set(requestKey, entry);
        upstreamRequests.set(String(upstreamId), entry);
        forwardedServerMessages.push({...candidate, id: upstreamId});
      }
      for (const message of forwardedServerMessages) {
        if (!forwardHostMessage(message)) { stopForDuplicateHostRequest(message.id); return; }
      }
      for (const message of actions.to_client) {
        if (message.method && Object.hasOwn(message, "id")) {
          if (serverRequests.has(String(message.id))) {
            emitClient(jsonRpcError(null, -32103, "Gateway server request ID is ambiguous", {
              reason_codes: ["gateway.server-request-id-reused"], authority_effect: "none",
            }));
            stop("gateway.server-request-id-reused", true, false);
            return;
          }
          const requestRecord = {request_id: message.id, method: message.method,
            request_digest: digestValue(message),
            ...(nonEmptyString(message.params?.turnId) ? {turn_ref: digestValue(message.params.turnId)} : {}),
            thread_ref: nonEmptyString(message.params?.threadId)
              ? `backend-thread:${digestValue(message.params.threadId)}` : null};
          const persisted = onDurableEvent("server-request-observed", requestRecord);
          if (persisted?.ok !== true) {
            send(client, jsonRpcError(message.id, -32100, "Gateway server request is not durable", {reason_codes: ["gateway.server-request-not-durable"], authority_effect: "none"}));
            stop("gateway.server-request-not-durable");
            return;
          }
          serverRequests.set(String(message.id), {...requestRecord, status: "pending", response_digest: null});
        }
        if (stable && !stable.generated && Object.hasOwn(message, "id") && String(message.id) === String(stable.wrapper_id)) {
          const response = {...message, id: stable.client_id};
          stable.status = "complete";
          stable.response = {...message};
          stable.response_digest = digestValue(stable.response);
          const outcome = onDurableEvent("dispatch-outcome", {request_key: stable.request_key, response: stable.response, response_digest: stable.response_digest});
          if (outcome?.ok !== true) { stopForUndurableDispatchOutcome(stable.client_id); return; }
          upstreamRequests.delete(String(stable.upstream_id));
          emitClient(response, stable.request_key);
        } else emitClient(message);
      }
      if (stable?.method === "turn/start" && pendingPreAcceptanceEvents.some((entry) => entry.thread_ref === stable.thread_ref)) {
        const queued = pendingPreAcceptanceEvents.splice(0).filter((entry) => {
          if (entry.thread_ref !== stable.thread_ref) {
            pendingPreAcceptanceEvents.push(entry);
            return false;
          }
          return true;
        });
        const accepted = hostObservationsForConsumer().find((entry) => entry.kind === "turn-start-accepted"
          && entry.thread_ref === stable.thread_ref && entry.request_digest === stable.binding_digest
          && entry.request_key_digest === digestValue(stable.request_key));
        if (!accepted || queued.some((entry) => entry.turn_ref !== accepted.turn_ref)) {
          emitClient(jsonRpcError(null, -32103, "Gateway pending host turn event did not match accepted turn", {
            reason_codes: ["gateway.pre-acceptance-event-mismatch"], authority_effect: "none",
          }));
          stop("gateway.pre-acceptance-event-mismatch", true, false);
          return;
        }
        for (const entry of queued) {
          if (closed) return;
          await processServerLine(entry.line);
        }
      }
      if (stable?.method === "thread/compact/start"
        && pendingPreAcceptanceEvents.some((entry) => entry.thread_ref === stable.thread_ref)) {
        const queued = pendingPreAcceptanceEvents.splice(0).filter((entry) => {
          if (entry.thread_ref !== stable.thread_ref) {
            pendingPreAcceptanceEvents.push(entry);
            return false;
          }
          return true;
        });
        const first = queued.length > 0 ? parseJsonLine(queued[0].line) : null;
        if (!isRecord(stable.response?.result) || Object.keys(stable.response.result).length !== 0
          || first?.ok !== true || first.value.method !== "turn/started"
          || queued.some((entry) => entry.turn_ref !== queued[0].turn_ref)) {
          emitClient(jsonRpcError(null, -32103, "Gateway pre-ack compaction events are unbound", {
            reason_codes: ["gateway.compaction-pre-ack-event-unbound"], authority_effect: "none",
          }));
          stop("gateway.compaction-pre-ack-event-unbound", true, false);
          return;
        }
        for (const entry of queued) {
          if (closed) return;
          await processServerLine(entry.line);
        }
      }
  }

  const onServerLine = (line) => {
    if(pendingOwnedEmptyReads.size){
      const parsed=parseJsonLine(line),m=parsed.value,owned=pendingOwnedEmptyReads.get(String(m?.id));
      if(owned){
        pendingOwnedEmptyReads.delete(String(m.id));clearTimeout(owned.timer);
        try{owned.assert_current();if(!parsed.ok||!closedNativeResponseEnvelope(m)
          || 2*Buffer.byteLength(line)+retainedProtocolBytes()>maxRetainedBytes)throw Error('gateway.empty-recovery-read-invalid');
          if(m.error)owned.reject(Object.assign(Error('gateway.empty-recovery-read-refused'),{code:'rpc.response-error',details:m.error}));
          else owned.resolve(m.result);
        }catch(error){owned.reject(error);stop('gateway.empty-recovery-read-invalid');}return;
      }
    }
    if(recoveryHistoryHold && !recoveryHistoryReleaseAck){stop('gateway.recovery-history-reserved-native-ingress');return;}
    recoveryBatchIngress(line,true);
    if (transfer && !transfer.normal) {
      serverChain = serverChain.then(() => {
        if (closed) return;
        transfer.assert_current(); const parsed = parseJsonLine(line), message = parsed.value;
        const key = JSON.stringify([typeof message?.id, message?.id]), read = heldControllerReads.get(key);
        if (!parsed.ok || !read || !closedNativeResponseEnvelope(message)
          || Object.hasOwn(message, 'result') && (message.result?.thread?.id !== read.thread_id || !Array.isArray(message.result.thread.turns)))
          throw Error('gateway.held-controller-unexpected-response');
        heldControllerReads.delete(key); transfer.assert_current(); emitClient(message);
      }).catch(() => stop('gateway.held-controller-protocol-failure'));
      return;
    }
    serverChain = serverChain.then(() => processServerLine(line)).catch((error) => {
      if (closed) return;
      try {emitClient(jsonRpcError(null, -32603, "Gateway server-path failure", {message: error.message}));}
      catch {/* Revoked delivery cannot become a durable diagnostic. */}
      finally {stop("gateway.server-path-failure", true, false);}
    });
  };
  const detachServerReader = transfer
    ? createHeldControllerReader(child.stdout, onServerLine, () => stop('gateway.held-controller-reader-failed'), transfer.assert_current)
    : createLineReader(child.stdout, onServerLine, () => stop("gateway.upstream-line-too-large"));

  child.stderr.on("data", (chunk) => onBackendStderr(chunk, metadata));
  child.on("exit", (code, signal) => {
    if (closed) return;
    try {emitClient(jsonRpcError(null, -32090, "Codex app-server backend exited", {code, signal, authority_effect: "none"}));}
    catch {/* Owner loss may have revoked the journal before the exit callback. */}
    finally {stop("gateway.upstream-exited", false, false);}
  });
  child.on("error", (error) => {
    if (closed) return;
    emitClient(jsonRpcError(null, -32091, "Codex app-server backend failed", {message: error.message, authority_effect: "none"}));
    stop("gateway.upstream-failed", false, false);
  });

  function attach(socket, continuity = null) {
    if (transfer) {
      transfer.assert_current();
      if (reconnectCount > 0 || !sameSecret(continuity?.resume_token, resumeToken))
        return {ok: false, reason: 'gateway.held-controller-attachment-refused'};
    }
    if (closed) return {ok: false, reason: closeReason ?? "gateway.session-closed"};
    if (client && !client.destroyed) return {ok: false, reason: "gateway.consumer-already-attached"};
    attachmentRequestKeys.clear();
    deliveredThisAttachment.clear();
    clientDeliveryReady = false;
    if (continuityMode === ACKNOWLEDGED_CONTINUITY_MODE) {
      if (!continuity || continuity.mode !== ACKNOWLEDGED_CONTINUITY_MODE) return {ok: false, reason: "gateway.resume-authentication-required"};
      if (reconnectCount > 0 && !sameSecret(continuity.resume_token, resumeToken)) return {ok: false, reason: "gateway.resume-authentication-failed"};
      if (continuity.last_acked_sequence > deliverySequence) return {ok: false, reason: "gateway.ack-sequence-invalid"};
      if (continuity.last_acked_sequence > acknowledgedThrough) {
        const persisted = onDurableEvent("delivery-acknowledged", {through_sequence: continuity.last_acked_sequence});
        if (persisted?.ok !== true) return {ok: false, reason: "gateway.acknowledgement-not-durable"};
      }
      acknowledgedThrough = Math.max(acknowledgedThrough, continuity.last_acked_sequence);
      for (const sequence of [...deliveries.keys()]) if (sequence <= acknowledgedThrough) deliveries.delete(sequence);
      for (const alias of continuity.request_aliases) {
        if (!stableRequests.has(alias.request_key)) return {ok: false, reason: "gateway.request-alias-not-found"};
      }
      for (const alias of continuity.request_aliases) {
        const rebound = rebindStableRequest(alias.request_key, alias.client_id);
        if (!rebound.ok) return rebound;
        attachmentRequestKeys.add(alias.request_key);
      }
    }
    client = socket;
    connectionEpochDigest = transfer?.epoch ?? digestValue({nonce: randomBytes(32).toString('hex'), consumer_id: metadata.consumer_id,
      generation: reconnectCount + 1});
    clearTimeout(lifecycleTimer);
    lifecycleTimer = null;
    detachedAt = null;
    touch();
    reconnectCount += 1;
    detachReader = createLineReader(socket, processClientLine, () => stop("gateway.client-line-too-large"));
    const detach = () => {
      if (client !== socket) return;
      detachReader?.();
      detachReader = null;
      client = null;
      invalidateRecoveryBatch();
      invalidateNativeHistory();
      connectionEpochDigest = null;
      detachedAt = Date.now();
      if(transfer)stop('gateway.held-controller-detached');
      else if(recoveryHistoryHold)stop('gateway.recovery-history-reserved-detached');
      else if (!reconnectEnabled) stop("gateway.client-disconnected");
      else scheduleLifecycleCheck(lifecycleReason() ? 1 : lifecycleDelay());
    };
    socket.once("close", detach);
    socket.once("error", detach);
    return {ok: true};
  }

  function flushBuffered() {
    if (!client || client.destroyed) return;
    clientDeliveryReady = true;
    if (continuityMode === ACKNOWLEDGED_CONTINUITY_MODE) {
      for (const delivery of [...deliveries.values()].sort((a, b) => a.sequence - b.sequence)) {
        if (delivery.request_key && !attachmentRequestKeys.has(delivery.request_key)) break;
        if (deliveredThisAttachment.has(delivery.sequence)) continue;
        client.write(jsonLine(delivery));
        deliveredThisAttachment.add(delivery.sequence);
      }
      return;
    }
    for (const encoded of buffered.splice(0)) client.write(encoded);
  }

  function stop(reason = "gateway.closed", killChild = true, destroyClient = true) {
    if (closed) return;
    closed = true;
    closeReason = reason;
    pendingThreadStarted.clear();pendingThreadCreationStatus.length=0;pendingThreadCreations.clear();
    privateHistoryCommitCapture?.close();privateHistoryCommitCapture=null;
    heldControllerReads.clear();
    for(const read of pendingOwnedEmptyReads.values()){clearTimeout(read.timer);read.reject(Error('gateway.empty-recovery-owner-stale'));}
    pendingOwnedEmptyReads.clear();ownedEmptyReadBytes=0;
    invalidateRecoveryBatch();
    if (windowsBackendSandboxAttestation) windowsBackendSandboxStatus = "backend-closed";
    for (const [id, pending] of pendingSandboxProbeRequests) {
      clearTimeout(pending.timer);
      pending.reject(new Error("gateway.windows-backend-closed-during-attestation"));
      pendingSandboxProbeRequests.delete(id);
    }
    clearTimeout(lifecycleTimer);
    lifecycleTimer = null;
    detachReader?.();
    detachServerReader();
    pendingRecoveryReads.clear();
    if (client && !client.destroyed) {
      if (destroyClient) client.destroy();
      else client.end();
    }
    client = null;
    if (killChild && typeof child.kill === "function") child.kill("SIGTERM");
    if (typeof wrapper.close === "function") wrapper.close();
    onClosed(metadata.consumer_id, api);
  }

  const api = Object.freeze({
    attach,
    flushBuffered,
    initializationReceipt,
    resumeToken: () => resumeToken,
    stop,
    metadata: freezeResult(metadata),
    child,
    windowsBackendSandboxStatus: () => freezeResult({status: windowsBackendSandboxStatus,
      reason: windowsBackendSandboxReason, backend_pid: child.pid ?? null, authority_effect: "none"}),
    observeAdapter: () => freezeResult({
      attached: Boolean(client && !client.destroyed),
      backend_running: !closed,
      initialized: !closed && initialization.status === "complete",
      windows_backend_sandbox_status: windowsBackendSandboxStatus,
    }),
    observeReasoningThreads: (readContext) => wrapper.observeReasoningThreads?.(readContext) ?? [],
    observeMcpRelayChecks: () => freezeResult([...lastMcpRelayChecks].map(([thread_ref, check]) => ({
      thread_ref, ...check,
    }))),
    observeSteerContinuity: () => {
      const degraded = wrapper.inspectState?.()?.degraded_steer_threads;
      return Array.isArray(degraded) ? degraded.length : null;
    },
    observeDecisions: () => wrapper.observeDecisions?.() ?? [],
    inspect: () => freezeResult({
      consumer_id: metadata.consumer_id,
      lane: metadata.lane,
      backend_capabilities: backendCapabilities,
      attached: Boolean(client && !client.destroyed),
      buffered_messages: continuityMode === ACKNOWLEDGED_CONTINUITY_MODE ? deliveries.size : buffered.length,
      continuity_mode: continuityMode,
      resume_token_digest: resumeTokenDigest,
      delivery_sequence: deliverySequence,
      acknowledged_through: acknowledgedThrough,
      unacknowledged_deliveries: deliveries.size,
      stable_requests: [...stableRequests.values()].map((entry) => ({request_key: entry.request_key, method: entry.method, binding_digest: entry.binding_digest, thread_ref: entry.thread_ref, status: entry.status, response_digest: entry.response_digest})).sort((a, b) => a.request_key.localeCompare(b.request_key)),
      upstream_request_count: upstreamRequestSequence,
      deduplicated_request_count: deduplicatedRequestCount,
      pending_server_requests: [...serverRequests.entries()].filter(([, entry]) => entry.status === "pending").map(([id]) => id).sort(),
      pending_creation_status_count:pendingThreadCreationStatus.length,
      forwarded_server_responses: [...serverRequests.values()].filter((entry) => ["forwarded", "resolved-forwarded"].includes(entry.status)).length,
      deduplicated_server_response_count: deduplicatedServerResponseCount,
      reconnect_count: reconnectCount,
      initialization_status: initialization.status,
      windows_backend_sandbox: {status: windowsBackendSandboxStatus,
        reason: windowsBackendSandboxReason, backend_pid: child.pid ?? null},
      initialization_binding_digest: initialization.binding_digest,
      initialization_forward_count: initializationForwardCount,
      initialization_replay_count: initializationReplayCount,
      pending_initialization_aliases: pendingInitializationAliases.size,
      lifecycle: {
        last_activity_at: new Date(lastActivityAt).toISOString(),
        detached_at: detachedAt === null ? null : new Date(detachedAt).toISOString(),
        detach_timeout_ms: detachTimeoutMs,
        idle_timeout_ms: idleTimeoutMs,
        retained_protocol_bytes: retainedProtocolBytes(),
        max_retained_bytes: maxRetainedBytes,
        reasoning_log_bytes: reasoningLogBytes(),
        max_reasoning_log_bytes: maxReasoningLogBytes,
        eviction_attempt_count: evictionAttemptCount,
        last_eviction_block: lastEvictionBlock,
        expiration_receipt: expirationReceipt,
      },
      closed,
      close_reason: closeReason,
      recovery_ingress_diagnostic: recoveryIngressDiagnostic,
      wrapper_state: typeof wrapper.inspectState === "function" ? wrapper.inspectState() : null,
      authority_effect: "none",
    }),
  });
  privateRootSessionControllers.set(api, Object.freeze({epoch: () => connectionEpochDigest, is_open: () => !closed}));
  if (transfer) heldSessionControllers.set(api, Object.freeze({quarantine: transfer.quarantine, child, wrapper,
    epoch: () => connectionEpochDigest, is_open: () => !closed,
    lifecycle_reason: lifecycleReason,
    arm_lifecycle: () => {lastActivityAt = Date.now(); scheduleLifecycleCheck();},
    is_clean: () => heldControllerReads.size === 0,
    mode: () => transfer.normal ? 'normal-reconnected-controller/v1' : 'normal-held-controller/v1',
    activate_normal: capability => {
      if (transfer.normal || !ownedNormalAdmissions.has(capability)
        || ownedNormalAdmissions.get(capability).session !== api || heldControllerReads.size)
        throw Error('gateway.normal-controller-admission-unverified');
      transfer.assert_current(); transfer.capture_admission = ownedNormalAdmissions.get(capability).capture_admission;
      transfer.normal = true;
    },
    retained_bytes: () => retainedProtocolBytes() + (detachServerReader.retained_bytes?.() ?? 0)}));
  if (transfer) {
    const onHeldPipeError = () => {if (!closed) stop('gateway.held-controller-pipe-failure');};
    child.stdin.on('error', onHeldPipeError); child.stdout.on('error', onHeldPipeError);
  }
  return api;
}

export function createPersistentGateway(options = {}) {
  const listenPath = resolveGatewayIpcPath(options.listen_path);
  if (typeof options.wrapper_factory !== "function") throw new TypeError("A wrapper_factory is required.");
  const wrapperFactory = options.wrapper_factory;
  const privateHistoryCommitObserver=options.private_history_commit_observer??null;
  if(privateHistoryCommitObserver!==null && !isPrivateHistoryCommitObserver(privateHistoryCommitObserver))
    throw TypeError('gateway.private-history-observer-untrusted');
  const providerInspector = options.provider_endpoint_inspector ?? null;
  const providerLifetimeReader = options.provider_lifetime_reader ?? null;
  const managedHostReader = options.managed_host_observation_reader ?? null;
  if (managedHostReader !== null && (typeof managedHostReader !== 'function' || providerLifetimeReader !== null)) throw new TypeError('gateway.managed-host-reader-invalid');
  if (providerLifetimeReader !== null && typeof providerLifetimeReader !== 'function') throw new TypeError('gateway.provider-lifetime-reader-invalid');
  if (providerInspector !== null && typeof providerInspector !== 'function') throw new TypeError('gateway.provider-inspector-invalid');
  const observationListenPath = options.observation_listen_path === undefined || options.observation_listen_path === null
    ? null : resolveGatewayIpcPath(options.observation_listen_path);
  const observationTcpPort = options.observation_tcp_port ?? null;
  const observationToken = options.observation_token ?? null;
  const connectionToken = options.connection_token ?? null;
  const hostedInputKey = options.hosted_input_attestation_key ?? null;
  const hostedInputConsumer = options.hosted_input_consumer_id ?? null;
  if ((hostedInputKey === null) !== (hostedInputConsumer === null)
    || (hostedInputKey !== null && (!validHostedInputAttestationKey(hostedInputKey)
      || !nonEmptyString(hostedInputConsumer)))) {
    throw new TypeError("A hosted input attestation key requires its consumer identity.");
  }
  if (process.platform === "win32" && (!nonEmptyString(connectionToken) || Buffer.byteLength(connectionToken) < 32)) {
    throw new TypeError("A Windows gateway connection token of at least 32 bytes is required.");
  }
  if (connectionToken !== null && (!nonEmptyString(connectionToken) || Buffer.byteLength(connectionToken) < 32)) {
    throw new TypeError("A gateway connection token of at least 32 bytes is required.");
  }
  if (observationTcpPort !== null && (!Number.isSafeInteger(observationTcpPort)
    || observationTcpPort < 0 || observationTcpPort > 65535 || observationListenPath !== null)) {
    throw new TypeError("An observation TCP port must be a valid, exclusive loopback port.");
  }
  if (observationListenPath !== null) {
    if (observationListenPath === listenPath) throw new TypeError("A separate observation listen path is required.");
    if (!nonEmptyString(observationToken) || Buffer.byteLength(observationToken) < 32) throw new TypeError("An observation token of at least 32 bytes is required.");
  } else if (observationTcpPort !== null) {
    if (!nonEmptyString(observationToken) || Buffer.byteLength(observationToken) < 32) throw new TypeError("An observation token of at least 32 bytes is required.");
  } else if (observationToken !== null) throw new TypeError("An observation token requires an observation endpoint.");
  const backendAdapter = options.backend_adapter ?? createCodexGatewayBackendAdapter();
  const backendAdapterValidation = validateGatewayBackendAdapter(backendAdapter);
  if (!backendAdapterValidation.ok) throw new TypeError(`Invalid gateway backend adapter: ${backendAdapterValidation.reason_codes.join(",")}`);
  const desktopBackendBinding = options.desktop_backend_binding ?? null;
  if (desktopBackendBinding !== null && (backendAdapter.adapter_id !== "codex-app-server/v1"
    || (options.backend?.mode ?? "direct-stdio") !== "direct-stdio"
    || !isRecord(desktopBackendBinding)
    || !/^[0-9a-f]{64}$/.test(desktopBackendBinding.binary_sha256 ?? "")
    || !["desktop-wsl-base/v1", "desktop-wsl-app-tools/v1"].includes(desktopBackendBinding.host_profile))) {
    throw new TypeError("A desktop backend binding requires a pinned direct Codex App Server.");
  }
  const turnIngressBlockedReason = options.turn_ingress_blocked_reason ?? null;
  if (options.managed_model_wire_guard_expected !== undefined
    && typeof options.managed_model_wire_guard_expected !== "boolean") {
    throw new TypeError("managed_model_wire_guard_expected must be a boolean.");
  }
  const managedModelWireGuardExpected = options.managed_model_wire_guard_expected === true;
  let modelWireGuardHeartbeatAt = null;
  const requireMcpHookRelay = options.require_mcp_hook_relay === true;
  const requireRestrictedMcpCatalog = options.require_restricted_mcp_catalog === true;
  const allowHostedEffectTool = options.allow_hosted_effect_tool === true;
  const windowsBackendSandboxAttestation = options.windows_backend_sandbox_attestation ?? null;
  const restrictedHostConfig = options.restricted_host_config === undefined
    ? null : isRecord(options.restricted_host_config)
      ? Object.freeze({...options.restricted_host_config}) : options.restricted_host_config;
  if (options.require_mcp_hook_relay !== undefined && typeof options.require_mcp_hook_relay !== "boolean") {
    throw new TypeError("require_mcp_hook_relay must be a boolean.");
  }
  if (options.allow_hosted_effect_tool !== undefined && typeof options.allow_hosted_effect_tool !== "boolean") {
    throw new TypeError("allow_hosted_effect_tool must be a boolean.");
  }
  if (allowHostedEffectTool && backendAdapter.adapter_id !== "codex-app-server/v1") {
    throw new TypeError("A hosted effect tool requires the Codex adapter.");
  }
  if (windowsBackendSandboxAttestation !== null
    && (process.platform !== "win32" || backendAdapter.adapter_id !== "codex-app-server/v1"
      || (options.backend?.mode ?? "direct-stdio") !== "direct-stdio"
      || !requireRestrictedMcpCatalog
      || !["elevated", "unelevated"].includes(windowsBackendSandboxAttestation.mode)
      || !nonEmptyString(windowsBackendSandboxAttestation.workspace_root)
      || !nonEmptyString(windowsBackendSandboxAttestation.node_command))) {
    throw new TypeError("A Windows backend sandbox attestation needs the native Codex adapter and exact probe inputs.");
  }
  if (requireMcpHookRelay && backendAdapter.adapter_id !== "codex-app-server/v1") {
    throw new TypeError("A hosted MCP hook relay preflight requires the Codex adapter.");
  }
  if (options.require_restricted_mcp_catalog !== undefined
    && typeof options.require_restricted_mcp_catalog !== "boolean") {
    throw new TypeError("require_restricted_mcp_catalog must be a boolean.");
  }
  if (requireRestrictedMcpCatalog && backendAdapter.adapter_id !== "codex-app-server/v1") {
    throw new TypeError("A restricted MCP catalog preflight requires the Codex adapter.");
  }
  if ((requireRestrictedMcpCatalog && (!isRecord(restrictedHostConfig)
    || Object.keys(restrictedHostConfig).sort().join(",") !== "codex_home,sha256"
    || !nonEmptyString(restrictedHostConfig.codex_home)
    || !/^[0-9a-f]{64}$/.test(restrictedHostConfig.sha256 ?? "")))
    || (!requireRestrictedMcpCatalog && restrictedHostConfig !== null)) {
    throw new TypeError("A restricted MCP catalog requires an exact host config binding.");
  }
  if (restrictedHostConfig && !restrictedHostConfigMatches(restrictedHostConfig)) {
    throw new TypeError("gateway.restricted-host-config-drift");
  }
  if (turnIngressBlockedReason !== null && (turnIngressBlockedReason !== "windows-client.hook-boundary-unverified"
    || backendAdapter.adapter_id !== "codex-app-server/v1")) {
    throw new TypeError("A managed turn-ingress pause requires the exact Codex Windows hook-boundary reason.");
  }
  const expectedCodexVersion = options.expected_codex_version ?? null;
  const allowHeldQuarantine=options.allow_held_recovery_quarantine===true;
  if(options.allow_held_recovery_quarantine!==undefined && typeof options.allow_held_recovery_quarantine!=='boolean'
    || allowHeldQuarantine && (process.platform!=='linux' || backendAdapter.adapter_id!=='codex-app-server/v1'
      || (options.backend?.mode??'direct-stdio')!=='direct-stdio' || !validExpectedCodexVersion(expectedCodexVersion))
    || options.held_quarantine_clock!==undefined && (!allowHeldQuarantine || typeof options.held_quarantine_clock!=='function'))
    throw TypeError('gateway.held-quarantine-selection-invalid');
  const quarantineClock=options.held_quarantine_clock??(()=>performance.now());
  if (expectedCodexVersion !== null && (backendAdapter.adapter_id !== "codex-app-server/v1"
    || !validExpectedCodexVersion(expectedCodexVersion))) {
    throw new TypeError("A pinned Codex backend version requires the Codex adapter and a canonical version string.");
  }
  // Refuse an unreviewed policy before stores, leases or backend processes exist.
  createCodexHostMethodPolicy({observed_codex_version: expectedCodexVersion ?? undefined});
  if (options.backend?.managed_model_wire_binding !== undefined
    && (!managedModelWireGuardExpected || !requireRestrictedMcpCatalog || !restrictedHostConfig)) {
    throw new TypeError("gateway.managed-model-wire-launch-binding-requires-guarded-restricted-host");
  }
  verifyInstalledSuccessorExecutable({...options.backend, expected_codex_version: expectedCodexVersion});
  const backendCapabilities = gatewayBackendCapabilities(backendAdapter, options.backend ?? {});
  const maxClients = options.max_clients ?? 8;
  const maxBufferedMessages = options.max_buffered_messages_per_client ?? 256;
  const detachTimeoutMs = options.detach_timeout_ms ?? 300_000;
  const idleTimeoutMs = options.idle_timeout_ms ?? 1_800_000;
  const maxRetainedBytes = options.max_retained_bytes_per_session ?? 4 * 1024 * 1024;
  const maxReasoningLogBytes = options.max_reasoning_log_bytes_per_session ?? 64 * 1024 * 1024;
  const expirationTombstoneTtlMs = options.expiration_tombstone_ttl_ms ?? 3_600_000;
  const evictionRetryMs = options.eviction_retry_ms ?? 1_000;
  if (!Number.isSafeInteger(maxClients) || maxClients < 1) throw new TypeError("max_clients must be a positive safe integer.");
  if (!Number.isSafeInteger(maxBufferedMessages) || maxBufferedMessages < 1) throw new TypeError("max_buffered_messages_per_client must be a positive safe integer.");
  for (const [name, value] of [["detach_timeout_ms", detachTimeoutMs], ["idle_timeout_ms", idleTimeoutMs]]) {
    if (!Number.isSafeInteger(value) || value < 0) throw new TypeError(`${name} must be a non-negative safe integer.`);
  }
  for (const [name, value] of [["max_retained_bytes_per_session", maxRetainedBytes], ["max_reasoning_log_bytes_per_session", maxReasoningLogBytes], ["expiration_tombstone_ttl_ms", expirationTombstoneTtlMs], ["eviction_retry_ms", evictionRetryMs]]) {
    if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`${name} must be a positive safe integer.`);
  }
  const runtimeEpochId = options.runtime_epoch_id ?? `are-gateway-runtime:${randomUUID()}`;
  const reconnectEnabled = options.reconnect !== false;
  const backendProcessGuard = options.backend_process_guard ?? "off";
  if (!["off", "required", "acknowledged-only"].includes(backendProcessGuard)) throw new TypeError("backend_process_guard must be off, required, or acknowledged-only.");
  if (backendProcessGuard !== "off" && (backendAdapter.adapter_id !== "codex-app-server/v1"
    || (options.backend?.mode ?? "direct-stdio") !== "direct-stdio"
    || !nonEmptyString(options.session_store_path) || options.session_store)) {
    throw new TypeError("A required backend process guard needs Codex direct stdio and an owned durable file session store.");
  }
  const ownsSessionStore = !options.session_store;
  const sessionStore = options.session_store ?? (nonEmptyString(options.session_store_path)
    ? createFileGatewaySessionStore({path: options.session_store_path, store_id: options.session_store_id ?? "are-codex-gateway-sessions:v1"})
    : createMemoryGatewaySessionStore({store_id: options.session_store_id ?? `are-codex-gateway-sessions:${runtimeEpochId}`}));
  if(allowHeldQuarantine && !isOpenDurableHistoryJournal(sessionStore)){
    if(ownsSessionStore)sessionStore.close();throw TypeError('gateway.held-quarantine-file-owner-required');
  }
  const conversationBindingGate = options.conversation_binding_gate ?? null;
  if (conversationBindingGate !== null && (backendAdapter.adapter_id !== "codex-app-server/v1"
    || !sessionStore.inspect()?.durability?.startsWith("append-only-file-fsync")
    || !isRecord(conversationBindingGate)
    || Object.keys(conversationBindingGate).sort().join(",")
      !== "host_context_for,ttl_ms,verify_host_context,verify_release"
    || [conversationBindingGate.host_context_for, conversationBindingGate.verify_host_context,
      conversationBindingGate.verify_release].some((value) => typeof value !== "function")
    || !Number.isSafeInteger(conversationBindingGate.ttl_ms)
    || conversationBindingGate.ttl_ms < 1 || conversationBindingGate.ttl_ms > 86_400_000)) {
    if (ownsSessionStore) sessionStore.close();
    throw new TypeError("A conversation binding gate requires the Codex adapter, durable gateway store and trusted Host callbacks.");
  }
  if (options.require_model_entry_receipt !== undefined
    && typeof options.require_model_entry_receipt !== "boolean") {
    if (ownsSessionStore) sessionStore.close();
    throw new TypeError("require_model_entry_receipt must be a boolean.");
  }
  const requireModelEntryReceipt = options.require_model_entry_receipt === true;
  if (requireModelEntryReceipt && !conversationBindingGate) {
    if (ownsSessionStore) sessionStore.close();
    throw new TypeError("A model-entry receipt gate requires the durable conversation binding gate.");
  }
  if (options.allow_acknowledged_prepared_prompts !== undefined && typeof options.allow_acknowledged_prepared_prompts !== 'boolean'
    || options.allow_acknowledged_prepared_prompts === true && !requireModelEntryReceipt) {
    if (ownsSessionStore) sessionStore.close();
    throw TypeError('Acknowledged prepared readers require an explicit boolean and durable receipt gate.');
  }
  const allowAcknowledgedPreparedPrompts = options.allow_acknowledged_prepared_prompts === true;
  const sessions = new Map();
  const usedReceiptWrappers = new WeakSet();
  const ownedBackends = new Set();
  const quarantines=new Map();
  const expiredSessions = new Map();
  const authorizeClient = options.authorize_client ?? (() => true);
  const backendThreadOwned = (consumerId, threadRef) => sessionStore.getSession(consumerId)?.thread_refs?.includes(threadRef) === true;
  function ownedConversationJournal(consumerId) {
    const controller = heldSessionControllers.get(sessions.get(consumerId));
    if (!controller) return sessionStore;
    // The existing binding contract still reads and writes the SAME journal.
    // Only its fixed binding event is delegated through the live owner so a
    // known append cannot look like foreign journal drift on the next fence.
    return Object.freeze({inspect: () => sessionStore.inspect(),
      getSession: name => sessionStore.getSession(name),
      append: event => {
        if (event?.consumer_id !== consumerId || event.event_kind !== 'conversation-binding-event')
          throw Error('gateway.normal-binding-journal-effect-forbidden');
        return controller.commit_owned_binding_event(event.content);
      }});
  }
  async function authorizeBoundModelEntry(consumerId, message,assertCurrent=()=>{}) {
    assertCurrent();
    if (!conversationBindingGate) return {ok: true};
    const threadId = scopedThreadId(message);
    if (!nonEmptyString(threadId) || threadId !== threadId.trim()
      || Buffer.byteLength(threadId, "utf8") > 256) {
      return {ok: false, reason_codes: ["binding.native-thread-required"]};
    }
    const threadRef = digestValue(threadId);
    try {
      let contract = createGatewayBackedConversationBindingContract({session_store: ownedConversationJournal(consumerId),
        consumer_id: consumerId, verify_host_context: conversationBindingGate.verify_host_context,
        verify_release: conversationBindingGate.verify_release});
      const matches = contract.events().filter((event) => ['bound','handed-over'].includes(event.kind)
        && event.binding.backend_adapter_id === backendAdapter.adapter_id
        && event.binding.backend_thread_ref === threadRef);
      if (!matches.length || new Set(matches.map(e=>e.binding.generation)).size!==matches.length)
        return {ok: false, reason_codes: ["binding.unowned"]};
      let binding=contract.get(matches.at(-1).binding.binding_id),hostContext;
      try {hostContext=await conversationBindingGate.host_context_for({consumer_id:consumerId,backend_thread_ref:threadRef});}
      catch {
        const controller=heldSessionControllers.get(sessions.get(consumerId));
        // Only the genuine admitted SAME-child controller supplies recovery;
        // ordinary/remote callers cannot register a replacement Host identity.
        if(!controller?.capture_binding_recovery)throw Error('binding.disconnected-recovery-unavailable');
        const recovery=controller.capture_binding_recovery(threadRef,binding);
        try {
          hostContext=await conversationBindingGate.host_context_for({consumer_id:consumerId,
            backend_thread_ref:threadRef,creation_acceptance:recovery.creation_acceptance});
          assertCurrent();recovery.assert_current();
          const assertion=await conversationBindingGate.verify_host_context(hostContext);
          if(!isRecord(assertion) || assertion.creation_receipt_digest!==binding.creation_receipt_digest)
            throw Error('binding.handover-identity-mismatch');
          const disconnected=(context,prior,phase)=>{
            recovery.assert_current();
            if(context!==recovery || prior.binding_id!==binding.binding_id || prior.generation!==binding.generation
              || prior.writer_ref!==binding.writer_ref || !['drain','release'].includes(phase))
              throw Error('binding.disconnected-recovery-unverified');
            return freezeResult({binding_id:prior.binding_id,generation:prior.generation,backend_thread_ref:prior.backend_thread_ref,
              writer_ref:prior.writer_ref,outcome_reconciled:true,proof_digest:digestValue({evidence:recovery.evidence,prior,phase})});
          };
          const handover=(context,prior,next)=>{
            recovery.assert_current();
            if(context!==recovery || prior.binding_id!==binding.binding_id || prior.writer_ref!==binding.writer_ref
              || digestValue(next)!==digestValue(assertion))throw Error('binding.handover-unverified');
            return freezeResult({backend_thread_ref:prior.backend_thread_ref,previous_writer_ref:prior.writer_ref,
              next_writer_ref:next.writer_ref,outcome_reconciled:true,proof_digest:digestValue({evidence:recovery.evidence,prior,next})});
          };
          contract=createGatewayBackedConversationBindingContract({session_store:ownedConversationJournal(consumerId),consumer_id:consumerId,
            verify_host_context:conversationBindingGate.verify_host_context,verify_release:conversationBindingGate.verify_release,
            verify_disconnected_writer:disconnected,verify_disconnected_writer_current:(c,b,p,phase)=>digestValue(disconnected(c,b,phase))===digestValue(p),
            verify_handover:handover,verify_handover_current:(c,b,a,p)=>digestValue(handover(c,b,a))===digestValue(p)});
          await contract.drainDisconnectedWriter({binding_id:binding.binding_id,recovery_context:recovery});
          assertCurrent();recovery.assert_current();
          await contract.releaseDisconnectedWriter({binding_id:binding.binding_id,recovery_context:recovery});
          assertCurrent();recovery.assert_current();
          const next=await contract.handoverReleasedThread({prior_binding_id:binding.binding_id,host_context:hostContext,
            handover_context:recovery,ttl_ms:conversationBindingGate.ttl_ms});
          assertCurrent();recovery.assert_current();
          binding=await contract.activate({binding_id:next.binding_id,host_context:hostContext});
          assertCurrent();recovery.assert_current();
        }catch(error){recovery.stop();throw error;}
      }
      assertCurrent();
      await contract.authorizeTurn({binding_id: binding.binding_id, host_context: hostContext,generation:binding.generation});
      assertCurrent();
      return {ok: true};
    } catch (error) {
      return {ok: false, reason_codes: [BINDING_ADMISSION_REASONS.has(error?.message)
        ? error.message : "binding.verification-failed"]};
    }
  }
  async function bindNativeThreadCreation(consumerId, acceptance) {
    if (!conversationBindingGate) return {ok: true};
    const threadRef = digestValue(acceptance.thread_id);
    try {
      const hostContext = await conversationBindingGate.host_context_for({consumer_id: consumerId,
        backend_thread_ref: threadRef, creation_acceptance: freezeResult(acceptance)});
      const assertion = await conversationBindingGate.verify_host_context(hostContext);
      if (!isRecord(assertion) || assertion.backend_adapter_id !== backendAdapter.adapter_id
        || assertion.backend_thread_ref !== threadRef
        || assertion.creation_receipt_digest !== acceptance.acceptance_digest) {
        return {ok: false, reason_codes: ["binding.creation-identity-mismatch"]};
      }
      const verifier = async (context) => {
        const current = await conversationBindingGate.verify_host_context(context);
        if (!isRecord(current) || digestValue(current) !== digestValue(assertion)) {
          throw new Error("binding.host-identity-mismatch");
        }
        return current;
      };
      const contract = createGatewayBackedConversationBindingContract({session_store: ownedConversationJournal(consumerId),
        consumer_id: consumerId, verify_host_context: verifier,
        verify_release: conversationBindingGate.verify_release});
      const bound = await contract.bindNewThread({host_context: hostContext,
        ttl_ms: conversationBindingGate.ttl_ms});
      await contract.activate({binding_id: bound.binding_id, host_context: hostContext});
      return {ok: true};
    } catch (error) {
      return {ok: false, reason_codes: [BINDING_ADMISSION_REASONS.has(error?.message)
        ? error.message : "binding.creation-verification-failed"]};
    }
  }
  function precheckBackendThread(consumerId, message, {createdByGateway = false} = {}) {
    const method = message?.method;
    const codexBackend = backendAdapter.adapter_id === "codex-app-server/v1";
    if (conversationBindingGate && method === "thread/fork") {
      return {ok: false, reason_codes: ["binding.fork-unsupported"]};
    }
    if (codexBackend && CODEX_UNSCOPED_THREAD_READS.has(method)) {
      return {ok: false, reason_codes: ["gateway.unscoped-thread-read-unsupported"]};
    }
    if (codexBackend && method === "thread/start") return {ok: true};
    if (codexBackend ? !CODEX_SCOPED_THREAD_METHODS.has(method)
      : !TURN_WRITER_METHODS.has(method) && !(typeof method === "string" && method.startsWith("thread/")
        && !READ_ONLY_THREAD_METHODS.has(method) && method !== "thread/start")) return {ok: true};
    const threadId = scopedThreadId(message);
    if (!nonEmptyString(threadId) || threadId !== threadId.trim() || Buffer.byteLength(threadId, "utf8") > 256) {
      return {ok: false, reason_codes: ["gateway.thread-id-required"]};
    }
    if (method === "turn/steer" && !nonEmptyString(message.params.expectedTurnId)) {
      return {ok: false, reason_codes: ["gateway.steer-expected-turn-required"]};
    }
    const threadRef = `backend-thread:${digestValue(threadId)}`;
    const owner = sessionStore.inspect().sessions.find((session) => session.thread_refs.includes(threadRef))?.consumer_id;
    if (owner && owner !== consumerId) return {ok: false, reason_codes: ["gateway.thread-owned-by-other-consumer"]};
    if (backendAdapter.thread_ownership === "gateway-created" && !createdByGateway && owner !== consumerId) {
      return {ok: false, reason_codes: ["gateway.thread-unowned"]};
    }
    return {ok: true, thread_ref: threadRef, already_owned: owner === consumerId};
  }
  function claimBackendThread(consumerId, message, options = {}) {
    const checked = precheckBackendThread(consumerId, message, options);
    if (!checked.ok || !checked.thread_ref || checked.already_owned) return checked;
    const threadRef = checked.thread_ref;
    const heldOwner = heldSessionControllers.get(sessions.get(consumerId));
    const bound = heldOwner ? heldOwner.commit_owned_thread_binding(threadRef)
      : sessionStore.append({event_kind: "thread-bound", consumer_id: consumerId, content: {thread_ref: threadRef}});
    if (!bound.ok) return {ok: false, reason_codes: bound.reason_codes?.includes("gateway.session-store-thread-owner-conflict")
      ? ["gateway.thread-owned-by-other-consumer"] : ["gateway.thread-binding-not-durable"]};
    return {ok: true};
  }
  const server = createServer();
  const observationServer = observationListenPath !== null || observationTcpPort !== null ? createServer((socket) => {
    let buffer = "";
    socket.setTimeout(2000, () => socket.destroy());
    socket.on("data", async (chunk) => {
      buffer += chunk.toString("utf8");
      if (Buffer.byteLength(buffer) > 4096) { socket.destroy(); return; }
      const newline = buffer.indexOf("\n");
      if (newline < 0) return;
      socket.removeAllListeners("data");
      let request;
      try { request = JSON.parse(buffer.slice(0, newline)); } catch { socket.destroy(); return; }
      if (!isRecord(request) || ![ADAPTER_OBSERVATION_REQUEST_SCHEMA, THREAD_OBSERVATION_REQUEST_SCHEMA, DECISION_OBSERVATION_REQUEST_SCHEMA].includes(request.schema_version)
        || !nonEmptyString(request.nonce) || !/^[A-Za-z0-9_-]{22,128}$/.test(request.nonce)
        || !sameSecret(request.token, observationToken)) { socket.destroy(); return; }
      if (request.schema_version === THREAD_OBSERVATION_REQUEST_SCHEMA
        && (!Number.isSafeInteger(request.page_offset ?? 0) || (request.page_offset ?? 0) < 0 || (request.page_offset ?? 0) % 32 !== 0
          || ((request.expected_snapshot_digest ?? null) !== null && !/^[0-9a-f]{64}$/.test(request.expected_snapshot_digest)))) {
        socket.destroy(); return;
      }
      let observation;
      try {
        let lifetime, companion;
        if (request.schema_version === ADAPTER_OBSERVATION_REQUEST_SCHEMA && managedHostReader !== null) {
          let host;
          try {host = await managedHostReader();} catch { /* No cached positive reading. */ }
          lifetime = validProviderLifetimeObservation(host?.provider_lifetime) ? host.provider_lifetime : unavailableProviderLifetimeObservation();
          companion = validManagedCompanionObservation(host?.managed_companion) ? host.managed_companion : unavailableManagedCompanionObservation();
        }
        if (request.schema_version === ADAPTER_OBSERVATION_REQUEST_SCHEMA && providerLifetimeReader !== null) {
          try {lifetime = await providerLifetimeReader();} catch {lifetime = unavailableProviderLifetimeObservation();}
          if (!validProviderLifetimeObservation(lifetime)) lifetime = unavailableProviderLifetimeObservation();
        }
        if (socket.destroyed || shuttingDown) return;
        observation = request.schema_version === THREAD_OBSERVATION_REQUEST_SCHEMA
          ? api.observeReasoningThreads(Date.now(), {page_offset: request.page_offset ?? 0,
            expected_snapshot_digest: request.expected_snapshot_digest ?? undefined})
          : request.schema_version === DECISION_OBSERVATION_REQUEST_SCHEMA ? api.observeDecisions() : api.observeAdapters(Date.now(), lifetime, companion);
      } catch (error) {
        if (request.schema_version !== THREAD_OBSERVATION_REQUEST_SCHEMA) { socket.destroy(); return; }
        socket.end(jsonLine({schema_version: THREAD_OBSERVATION_RESPONSE_SCHEMA, nonce: request.nonce,
          error: error?.message === "thread.observation-source-changed" ? "thread.observation-source-changed" : "thread.observation-invalid-page",
          authority_effect: "none"}));
        return;
      }
      socket.end(jsonLine({
        schema_version: request.schema_version === THREAD_OBSERVATION_REQUEST_SCHEMA ? THREAD_OBSERVATION_RESPONSE_SCHEMA
          : request.schema_version === DECISION_OBSERVATION_REQUEST_SCHEMA ? DECISION_OBSERVATION_RESPONSE_SCHEMA : ADAPTER_OBSERVATION_RESPONSE_SCHEMA,
        nonce: request.nonce,
        observation,
        authority_effect: "none",
      }));
    });
  }) : null;
  let started = false;
  let ownedListenIdentity = null, ownedObservationIdentity = null;
  const removeOwnedSocket = (path, identity) => {
    if (process.platform === 'win32' || !path || !identity || !existsSync(path)) return;
    const actual = lstatSync(path);
    if (actual.isSocket() && actual.dev === identity.dev && actual.ino === identity.ino) removeSocketPath(path);
  };
  let shuttingDown = false;
  let lastSessionStopReason = null;
  let lastSessionRecoveryDiagnostic = null;

  function closeSession(consumerId, session) {
    const reason = session.inspect().close_reason;
    lastSessionRecoveryDiagnostic = session.inspect().recovery_ingress_diagnostic;
    if (typeof reason === 'string' && /^[a-z0-9.-]{1,128}$/.test(reason)) lastSessionStopReason = reason;
    if (sessions.get(consumerId) === session) sessions.delete(consumerId);
  }

  function recordExpiration(consumerId, session, receipt) {
    expiredSessions.set(consumerId, {session, receipt, retain_until: Date.now() + expirationTombstoneTtlMs});
    sessionStore.append({event_kind: "session-expired", consumer_id: consumerId, content: {expiration: receipt}});
  }

  function pruneExpirations() {
    const now = Date.now();
    for (const [consumerId, entry] of expiredSessions) if (entry.retain_until <= now) expiredSessions.delete(consumerId);
  }

  server.on("connection", (socket) => {
    if (shuttingDown) { socket.destroy(); return; }
    let buffer = "";
    const onData = (chunk) => {
      if (shuttingDown) { socket.destroy(); return; }
      buffer += chunk.toString("utf8");
      if (buffer.length > 16384) {
        send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false, reason: "gateway.handshake-too-large", authority_effect: "none"});
        socket.end();
        return;
      }
      const index = buffer.indexOf("\n");
      if (index < 0) return;
      socket.off("data", onData);
      const line = buffer.slice(0, index);
      const remainder = buffer.slice(index + 1);
      let parsed;
      try { parsed = JSON.parse(line); } catch { parsed = null; }
      const handshake = validateHandshake(parsed);
      if (!handshake.ok || (connectionToken !== null && !sameSecret(parsed?.connection_token, connectionToken)) || authorizeClient(handshake.value ?? parsed) !== true) {
        send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false, reason: handshake.ok ? "gateway.client-not-authorized" : handshake.reason, authority_effect: "none"});
        socket.end();
        return;
      }
      const metadata = handshake.value;
      if (conversationBindingGate && metadata.continuity?.mode !== ACKNOWLEDGED_CONTINUITY_MODE) {
        send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false,
          reason: "binding.acknowledged-continuity-required", authority_effect: "none"});
        socket.end();
        return;
      }
      if (metadata.expected_backend_adapter_id !== null
        && metadata.expected_backend_adapter_id !== backendAdapter.adapter_id) {
        send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false,
          reason: "gateway.backend-adapter-mismatch", authority_effect: "none"});
        socket.end();
        return;
      }
      pruneExpirations();
      if(sessionStore.hasWriteUncertainty?.()===true) {
        send(socket,{schema_version:GATEWAY_CONNECTED_SCHEMA,ok:false,
          reason:'gateway.session-store-write-uncertain',authority_effect:'none'});socket.end();return;
      }
      let session = sessions.get(metadata.consumer_id);
      const durableSession = sessionStore.getSession(metadata.consumer_id);
      if(durableSession?.recovery_history_hold && !heldSessionControllers.has(session)) {
        const authenticated=metadata.continuity?.resume_token
          && digestValue(metadata.continuity.resume_token)===durableSession.resume_token_digest;
        send(socket,{schema_version:GATEWAY_CONNECTED_SCHEMA,ok:false,
          reason:authenticated?'gateway.recovery-history-reserved':'gateway.resume-authentication-required',
          ...(authenticated?{reservation_digest:durableSession.recovery_history_hold.reservation_digest}:{}),authority_effect:'none'});
        socket.end();return;
      }
      if (heldSessionControllers.has(session)) {
        const owner = heldSessionControllers.get(session);
        try {
          owner.assert_current();
          if (!metadata.continuity?.resume_token || digestValue(metadata.continuity.resume_token) !== durableSession?.resume_token_digest)
            throw Error('gateway.resume-authentication-required');
        } catch (error) {
          send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false,
            reason: error.message, authority_effect: 'none'}); socket.end(); return;
        }
      }
      if (durableSession?.status === "faulted") {
        const authenticated = metadata.continuity?.resume_token
          && digestValue(metadata.continuity.resume_token) === durableSession.resume_token_digest;
        send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false,
          reason: authenticated ? "gateway.session-faulted" : "gateway.resume-authentication-required",
          ...(authenticated ? {fault_digest: durableSession.fault.fault_digest,
            fault_reason_code: durableSession.fault.reason_code} : {}), authority_effect: "none"});
        socket.end();
        return;
      }
      if (durableSession?.pending_history_audits?.length > 0) {
        const authenticated = metadata.continuity?.resume_token
          && digestValue(metadata.continuity.resume_token) === durableSession.resume_token_digest;
        send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false,
          reason: authenticated ? "gateway.history-audit-incomplete" : "gateway.resume-authentication-required",
          authority_effect: "none"});
        socket.end();
        return;
      }
      if (durableSession && durableSession.status !== "missing"
        && durableSession.backend_adapter_id !== backendAdapter.adapter_id) {
        send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false,
          reason: durableSession.backend_adapter_id === null ? "gateway.backend-adapter-unbound"
            : "gateway.backend-adapter-mismatch", authority_effect: "none"});
        socket.end();
        return;
      }
      if (!session && durableSession?.status === "active" && durableSession.lane !== metadata.lane) {
        send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false, reason: "gateway.consumer-lane-mismatch", authority_effect: "none"});
        socket.end();
        return;
      }
      if (session && session.metadata.lane !== metadata.lane) {
        send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false, reason: "gateway.consumer-lane-mismatch", authority_effect: "none"});
        socket.end();
        return;
      }
      if (!session) {
        const guardThisSession = backendProcessGuard === "required"
          || (backendProcessGuard === "acknowledged-only" && metadata.continuity?.mode === ACKNOWLEDGED_CONTINUITY_MODE);
        if (backendProcessGuard === "required" && metadata.continuity?.mode !== ACKNOWLEDGED_CONTINUITY_MODE) {
          send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false,
            reason: "gateway.backend-process-guard-requires-continuity", authority_effect: "none"});
          socket.end();
          return;
        }
        if (metadata.continuity?.resume_token) {
          const expired = expiredSessions.get(metadata.consumer_id);
          const tokenDigest = digestValue(metadata.continuity.resume_token);
          const durableExpired = durableSession?.status === "expired" && tokenDigest === durableSession.resume_token_digest;
          const authenticatedExpiration = (expired && tokenDigest === expired.receipt.resume_token_digest) || durableExpired;
          if (authenticatedExpiration) {
            send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false, reason: "gateway.session-expired", expiration: expired?.receipt ?? durableSession.expiration, authority_effect: "none"});
            socket.end();
            return;
          }
          if (durableSession?.status !== "active" || tokenDigest !== durableSession.resume_token_digest) {
            send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false, reason: "gateway.resume-session-missing", authority_effect: "none"});
            socket.end();
            return;
          }
          if (guardThisSession) {
            const identity = durableSession.backend_process_identity;
            const processState = identity?.host_name === hostname()
              ? backendProcessState(identity) : null;
            const reason = !identity ? "gateway.backend-process-identity-missing"
              : identity.host_name !== hostname() ? "gateway.backend-process-host-unknown"
                : processState === "alive" ? "gateway.prior-backend-process-live"
                  : processState === "unknown" ? "gateway.prior-backend-process-unknown" : null;
            if (reason) {
              send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false, reason, authority_effect: "none"});
              socket.end();
              return;
            }
          }
        } else if (durableSession?.status === "active") {
          send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false, reason: "gateway.resume-authentication-required", authority_effect: "none"});
          socket.end();
          return;
        }
        if (new Set([...sessions.keys(), ...quarantines.keys()]).size >= maxClients) {
          send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false, reason: "gateway.max-clients-reached", authority_effect: "none"});
          socket.end();
          return;
        }
        let wrapper;
        try {
          wrapper = wrapperFactory(metadata);
          if (requireModelEntryReceipt && (!isCodexAppServerWrapper(wrapper)
            || usedReceiptWrappers.has(wrapper))) {
            throw new TypeError("gateway.model-entry-wrapper-untrusted");
          }
          session = createSession({
            metadata,
            wrapper,
            privateHistoryCommitObserver:metadata.consumer_id==='codex:human-chat' && metadata.lane==='interaction-bound'
              ?privateHistoryCommitObserver:null,
            backend: options.backend ?? {},
            backendAdapter,
            backendCapabilities,
            expectedCodexVersion,
            desktopGlobalNotifications: metadata.consumer_id === "codex:desktop-wsl"
              && metadata.lane === "interaction-bound"
              && desktopBackendBinding !== null && expectedCodexVersion !== null,
            turnIngressBlockedReason,
            authorizeBoundModelEntry,
            bindNativeThreadCreation,
            requireBoundNativeCreation: conversationBindingGate !== null,
            requireModelEntryReceipt,
            allowAcknowledgedPreparedPrompts,
            requireMcpHookRelay,
            requireRestrictedMcpCatalog,
            allowHostedEffectTool,
            restrictedHostConfig,
            windowsBackendSandboxAttestation,
            hostedInputKey,
            hostedInputConsumer,
            spawnImpl: options.spawn_impl,
            WebSocketImpl: options.websocket_impl,
            maxBufferedMessages,
            reconnectEnabled,
            continuityMode: metadata.continuity?.mode ?? null,
            detachTimeoutMs,
            idleTimeoutMs,
            maxRetainedBytes,
            maxReasoningLogBytes,
            evictionRetryMs,
            onBackendStderr: options.on_backend_stderr ?? (() => {}),
            onClosed: closeSession,
            onExpired: recordExpiration,
            onDurableEvent: (eventKind, content) => sessionStore.append({event_kind: eventKind, consumer_id: metadata.consumer_id, content}),
            hostObservationsForConsumer: () => sessionStore.getSession(metadata.consumer_id)?.host_observations ?? [],
            getStoredSession: () => sessionStore.getSession(metadata.consumer_id),
            hasDurableHistoryJournal:()=>isOpenDurableHistoryJournal(sessionStore),
            claimBackendThread,
            precheckBackendThread,
            backendThreadOwned,
            initialResumeToken: durableSession?.status === "active" ? metadata.continuity?.resume_token ?? null : null,
            initialStableRequests: durableSession?.status === "active" ? durableSession.requests : [],
            initialDeliveries: durableSession?.status === "active" ? durableSession.deliveries : [],
            initialAcknowledgedThrough: durableSession?.status === "active" ? durableSession.acknowledged_through : 0,
            initialDeliverySequence: durableSession?.status === "active" ? durableSession.delivery_sequence : 0,
            initialServerRequests: durableSession?.status === "active" ? durableSession.server_requests : [],
          });
          if (requireModelEntryReceipt) usedReceiptWrappers.add(wrapper);
        } catch (error) {
          if (wrapper && !usedReceiptWrappers.has(wrapper)) {
            try { wrapper.close?.(); } catch { /* Startup failure remains authoritative. */ }
          }
          send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false, reason: "gateway.session-start-failed", detail: error.message, authority_effect: "none"});
          socket.end();
          return;
        }
        if (!ownedBackendExited(session.child)) {
          ownedBackends.add(session.child);
          session.child.once("exit", () => ownedBackends.delete(session.child));
        }
        const backendPid = session.child?.pid;
        const backendBirthRef = guardThisSession && backendProcessBirthSupported()
          ? backendProcessBirthRef(backendPid) : null;
        const backendProcessIdentity = guardThisSession
          ? {host_name: hostname(), process_id: backendPid,
            ...(backendBirthRef ? {birth_ref: backendBirthRef} : {})} : null;
        if (guardThisSession && (!Number.isSafeInteger(backendPid)
          || backendPid < 1 || (backendProcessBirthSupported() && !backendBirthRef))) {
          session.stop("gateway.backend-process-identity-unavailable");
          send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false,
            reason: "gateway.backend-process-identity-unavailable", authority_effect: "none"});
          socket.end();
          return;
        }
        sessions.set(metadata.consumer_id, session);
        const resumable = nonEmptyString(session.inspect().resume_token_digest);
        const persisted = resumable
          ? sessionStore.append({event_kind: "session-started", consumer_id: metadata.consumer_id, content: {lane: metadata.lane,
            backend_adapter_id: backendAdapter.adapter_id, resume_token_digest: session.inspect().resume_token_digest,
            ...(backendProcessIdentity ? {backend_process_identity: backendProcessIdentity} : {}),
            recovered: durableSession?.status === "active"}})
          : {ok: true};
        if (!persisted.ok) {
          session.stop("gateway.session-start-not-durable");
          send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false, reason: "gateway.session-start-not-durable", detail: persisted.reason_codes?.join(","), authority_effect: "none"});
          socket.end();
          return;
        }
      }
      const attached = session.attach(socket, metadata.continuity);
      if (!attached.ok) {
        send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: false, reason: attached.reason, authority_effect: "none"});
        socket.end();
        return;
      }
      const state = session.inspect();
      send(socket, {schema_version: GATEWAY_CONNECTED_SCHEMA, ok: true, consumer_id: metadata.consumer_id, lane: metadata.lane,
        backend_adapter_id: backendAdapter.adapter_id, runtime_epoch_id: runtimeEpochId,
        ...(desktopBackendBinding && metadata.consumer_id === "codex:desktop-wsl"
          && metadata.lane === "interaction-bound"
          ? {desktop_backend_binding: desktopBackendBinding} : {}),
        resumed: heldSessionControllers.has(session) || durableSession?.status === "active" || state.reconnect_count > 1,
        ...(heldSessionControllers.has(session) ? {session_control: {mode: heldSessionControllers.get(session).mode(),
          admission: heldSessionControllers.get(session).mode() === 'normal-held-controller/v1' ? 'held' : 'admitted',
          controller_id: heldSessionControllers.get(session).controller_id, authority_effect: 'none'}} : {}),
        session_recovery: {gateway_delivery: durableSession?.status === "active" ? "recovered-after-restart" : state.reconnect_count > 1 ? "reattached" : "new", backend_history: "not-verified-by-connect"}, initialization: session.initializationReceipt(), backend_capabilities: backendCapabilities, ...(state.continuity_mode === ACKNOWLEDGED_CONTINUITY_MODE ? {continuity: {mode: ACKNOWLEDGED_CONTINUITY_MODE, resume_token: session.resumeToken(), resume_token_digest: state.resume_token_digest, acknowledged_through: state.acknowledged_through, next_sequence: state.delivery_sequence + 1}} : {}), authority_effect: "none"});
      setImmediate(() => session.flushBuffered());
      if (remainder) socket.emit("data", Buffer.from(remainder));
    };
    socket.on("data", onData);
  });

  async function start() {
    if (started) return api;
    if (process.platform !== "win32" && observationListenPath && existsSync(observationListenPath)) throw new Error("Observation listen path already exists.");
    if (process.platform !== "win32") removeSocketPath(listenPath);
    await new Promise((resolveStart, reject) => {
      server.once("error", reject);
      server.listen(listenPath, () => {
        if (process.platform !== 'win32') ownedListenIdentity = lstatSync(listenPath);
        server.off("error", reject);
        resolveStart();
      });
    });
    if (process.platform !== "win32") chmodSync(listenPath, 0o600);
    if (observationServer) {
      try {
        await new Promise((resolveStart, reject) => {
          observationServer.once("error", reject);
          observationServer.listen(observationTcpPort === null ? observationListenPath
            : {host: "127.0.0.1", port: observationTcpPort}, () => {
            if (process.platform !== 'win32' && observationListenPath) ownedObservationIdentity = lstatSync(observationListenPath);
            observationServer.off("error", reject);
            resolveStart();
          });
        });
        if (process.platform !== "win32" && observationListenPath !== null) chmodSync(observationListenPath, 0o600);
      } catch (error) {
        if (observationServer.listening) await new Promise((resolveClose) => observationServer.close(resolveClose));
        await new Promise((resolveClose) => server.close(resolveClose));
        removeOwnedSocket(listenPath, ownedListenIdentity);
        throw error;
      }
    }
    started = true;
    return api;
  }

  async function close() {
    privateRootJournalGateways.delete(api);
    shuttingDown = true;
    for (const session of [...sessions.values()]) session.stop("gateway.shutdown");
    const quarantineCloses=await Promise.allSettled([...quarantines.values()].map(q=>q.close('gateway-shutdown')));
    privateHistoryCommitObserver?.close();
    const backendExits = await Promise.allSettled([...ownedBackends].map(awaitOwnedBackendExit));
    if (observationServer?.listening) await new Promise((resolveClose) => observationServer.close(resolveClose));
    if (server.listening) await new Promise((resolveClose) => server.close(resolveClose));
    started = false;
    expiredSessions.clear();
    removeOwnedSocket(observationListenPath, ownedObservationIdentity);
    removeOwnedSocket(listenPath, ownedListenIdentity);
    if (ownsSessionStore) sessionStore.close();
    const unconfirmed = backendExits.find(result => result.status === "rejected");
    if (unconfirmed) throw unconfirmed.reason;
    const quarantineUnconfirmed=quarantineCloses.find(r=>r.status==='rejected');if(quarantineUnconfirmed)throw quarantineUnconfirmed.reason;
  }

  function beginHeldQuarantine(capture) {
    const consumer='codex:human-chat';
    if(!allowHeldQuarantine || !started || shuttingDown || quarantines.has(consumer) || sessions.has(consumer)
      || new Set([...sessions.keys(), ...quarantines.keys()]).size>=maxClients || !isHeldRecoveryJournalOwnedBy(capture,sessionStore))
      throw Error('gateway.held-quarantine-unavailable');
    capture.assert_current();const original=capture.read_session(),rows=original.recovery_history_quarantines??[];
    const advancedRoot = (original.private_root_writes?.length ?? 0) > 0 || (original.recovery_history_reconnects?.length ?? 0) > 0;
    if (advancedRoot) materializePrivateRootFrontier(original);
    if(!['active','closed'].includes(original.status) || rows.length>=MAX_HELD_QUARANTINES || rows.at(-1)?.stop===null
      || !validHeldReconnectRows(original.recovery_history_reconnects ?? [], original)
      || capture.retained_bytes+4096>maxRetainedBytes)throw Error('gateway.held-quarantine-history-unavailable');
    function requireOldExit(identity) {
      if(!validQuarantineProcessIdentity(identity) || identity.host_name!==hostname())throw Error('gateway.held-quarantine-old-owner-unverified');
      const state=backendProcessState(identity);if(!['missing','reused'].includes(state))throw Error('gateway.held-quarantine-old-backend-'+state);
    }
    requireOldExit(original.backend_process_identity);for(const row of rows)if(row.process)requireOldExit(row.process.backend_process_identity);
    const start=quarantineClock(),deadline=start+30000;let lastClock=start;
    let adoptionPhase = 'quarantine', adoptionSession = null, adoptionIntent = null, adoptionCommit = null, adoptionCapability = null;
    let adoptionAttempted = false, activeTransferToken = null;
    function clockFence(){
      // Recovery must finish under its ORIGINAL deadline. Only a known actual
      // controller transfer changes lifetime ownership to that controller's
      // existing idle/detach/resource limits; no preparation renews the clock.
      if (['adopted-held', 'admitted'].includes(adoptionPhase)
        && (adoptionCommit || adoptionPhase === 'admitted') && heldSessionControllers.has(adoptionSession)) return;
      const n=quarantineClock();if(!Number.isFinite(n) || !Number.isFinite(deadline) || n<lastClock || n>=deadline)
      throw Error('gateway.held-quarantine-deadline');lastClock=n;}
    clockFence();capture.assert_current();
    const id=digestValue(randomUUID()),epoch=digestValue({purpose:'held-quarantine',runtimeEpochId,id,original_epoch:capture.evidence.connection_epoch_digest});
    const intent=heldQuarantineIntent(original,capture.evidence,id,epoch);
    const append=(kind,content)=>{const r=sessionStore.append({event_kind:kind,consumer_id:consumer,content});
      if(r?.ok!==true)throw Error('gateway.held-quarantine-journal-uncertain');return r;};
    append('recovery-quarantine-intent',{intent});
    // The write revoked the original read capability. Every phase reacquires
    // actual physical ownership and rejoins the exact immutable intent/hold.
    let journal=captureHeldRecoveryHistory(sessionStore,consumer),child,processRecord=null,rpc,q,timer,readCapture=null,readRevision=0,bindingCapture=null,privateOwner=null,retainedReadBytes=0;
    let closed=false,reason=null,closePromise=null,initialized=false,initializing=null,pendingMethod=null,buffer=Buffer.alloc(0);
    let activeBatch = null, batchRevision = 0, reconnectBasis = null, reconnectAttempted = false;
    let initializationEvidence = null, reconnectTransaction = null, reconnectArtifactsRetired = false;
    // Private immutable views share the already frozen physical-journal
    // snapshot. Only changed rows/arrays are new; never deep-copy the complete
    // history simply to calculate its expected post-append fingerprint.
    const expectedProjection=(before,updates)=>Object.freeze({...before,...deepFreeze(updates)});
    const projectionMemo=createFrozenJsonDigestMemo();
    const projectionDigest=value=>projectionMemo.digest(value).digest;
    const reconnectProjectionBytes=rows=>FROZEN_JSON_DIGEST_WORKING_BYTES
      +4*Buffer.byteLength(JSON.stringify(rows.at(-1)))+rows.length*128+4096;
    let normalLedger = null, normalPreparation = null, normalAdmission = null, normalTransportAttempted = false;
    const normalNonces = new Set(), normalRequestCaptures = new Map(),bindingRecoveries=new Set();
    let normalRequestBytes = 0;
    let lastGuardFailure = null, lastGuardBudget = null;
    let lastControllerClose = null;
    let quarantineHandlers = null;
    const batchBytes = () => FROZEN_JSON_DIGEST_MEMO_BYTES + (initializationEvidence?.retained_bytes ?? 0) + (activeBatch ? activeBatch.source.retained_bytes
      + (activeBatch.join?.retained_bytes() ?? 0) + (activeBatch.proof ? 2 * Buffer.byteLength(JSON.stringify(activeBatch.proof)) : 0)
      + (reconnectBasis?.retained_bytes ?? 0) : 0)
      + (reconnectTransaction ? reconnectTransaction.operation.retained_bytes
        + 128 // Exact expected-session digest; the physical journal owns the full session.
        + (reconnectArtifactsRetired ? 0 : 4 * Buffer.byteLength(JSON.stringify(reconnectTransaction.intent))
        + (reconnectTransaction.commit ? 4 * Buffer.byteLength(JSON.stringify(reconnectTransaction.commit)) : 8192)
        + (reconnectTransaction.delivery ? 4 * Buffer.byteLength(JSON.stringify(reconnectTransaction.delivery)) : 8192)
        + (reconnectTransaction.acknowledgement ? 4 * Buffer.byteLength(JSON.stringify(reconnectTransaction.acknowledgement)) : 16384)) : 0)
      + (adoptionIntent ? 4 * Buffer.byteLength(JSON.stringify({adoptionIntent, adoptionCommit})) + 4096 : 0)
      + (adoptionSession ? (heldSessionControllers.get(adoptionSession)?.retained_bytes() ?? 0) : 0)
      + (normalLedger && !closed ? Math.max(0, normalLedger.retained_bytes() - reconnectTransaction.source_owner.ledger.retained_bytes) + 4096 : 0)
      + (normalLedger && !closed ? reconnectTransaction.operation.normal_retained_bytes() : 0)
      + (privateOwner && !closed ? privateOwner.held_representation_retained_bytes() : 0)
      + normalNonces.size * 128 + normalRequestBytes + bindingRecoveries.size*128
      + (normalPreparation ? 4 * Buffer.byteLength(JSON.stringify(normalPreparation.intent)) + 8192 : 0);
    function clearReconnectBasis() {
      if (reconnectBasis) {ownedHeldReconnectBases.delete(reconnectBasis); heldReconnectInputs.delete(reconnectBasis);}
      reconnectBasis = null;
    }
    function clearBatch() {
      clearReconnectBasis();
      if (activeBatch?.capability) ownedHeldHistoryBatches.delete(activeBatch.capability);
      activeBatch = null;
      batchRevision = Number.isSafeInteger(batchRevision) && batchRevision < Number.MAX_SAFE_INTEGER ? batchRevision + 1 : null;
    }
    const wanted=new Map(),input=new PassThrough(),output=new PassThrough(),failure=new EventEmitter();
    function clearRead(){if(readCapture)ownedQuarantineReads.delete(readCapture);readCapture=null;retainedReadBytes=0;readRevision++;}
    // read_session itself verifies the physical owner, revision and all bytes.
    // Keep that synchronous verification; do not scan the same capture twice.
    function journalFence(){clockFence();const s=journal.read_session(),row=s.recovery_history_quarantines?.at(-1);
      if(s.recovery_history_hold.reservation_digest!==intent.reservation_digest || row?.intent.intent_digest!==intent.intent_digest
        || processRecord && row.process?.process_digest!==processRecord.process_digest || row?.stop!==null
        || reconnectTransaction && projectionDigest(s) !== reconnectTransaction.expected_session_digest)
        throw Error('gateway.held-quarantine-journal-stale');return s;}
    function readExpectedSession(transaction) {
      // Do not retain another complete cloned journal projection across phases.
      // This digest is set only after our known append; it is not a caller seal.
      // The actual physical journal capture still verifies every byte and owner.
      const session=journal.read_session();
      if(transaction!==reconnectTransaction || projectionDigest(session)!==transaction.expected_session_digest)
        throw Error('gateway.held-quarantine-journal-stale');
      return session;
    }
    function observeCurrentFailure(error){
      const previous=q&&ownedCurrentFailures.get(q);
      if(previous&&closed){if(error!==null&&typeof error==='object')ownedCurrentFailures.set(error,previous);return;}
      lastGuardFailure=/^(gateway|windows-client|history|reasoning|held-history|canonical)\.[a-zA-Z0-9_.:-]{1,160}$/.test(error?.message)
        ? error.message:'owner-check-failed';
      let normalBytes=null;try{normalBytes=normalLedger&&!closed?reconnectTransaction.operation.normal_retained_bytes():0;}catch{}
      const count=value=>Number.isSafeInteger(value)&&value>=0?value:null;
      const charge=lastGuardFailure==='gateway.held-quarantine-retained-byte-limit'?count(lastGuardBudget):null;
      const requestBytes=count(normalRequestBytes);
      if(!closed)stopQuietly('stale-owner');
      const observed=freezeResult({schema_version:'are.owned-recovery-failure-observation/v1',
        quarantine_closed:closed,guard_reason:ownedCurrentRefusals.has(lastGuardFailure)?lastGuardFailure:null,
        stop_reason:['deadline','stale-owner','protocol-failure','read-failure','owner-close','owner-stop','gateway-shutdown'].includes(reason)?reason:null,
        maximum_retained_bytes:count(maxRetainedBytes),retained_bytes:charge,
        normal_owner_retained_bytes:count(normalBytes),normal_request_retained_bytes:requestBytes,authority_effect:'none'});
      if(error!==null&&typeof error==='object'){ownedCurrentFailures.set(error,observed);if(q)ownedCurrentFailures.set(q,observed);}
      try{options.on_owned_recovery_failure?.(observed);}catch{/* Diagnostics never change the original refusal. */}
    }
    function coreCurrent(){try{if(closed || shuttingDown)throw Error('gateway.held-quarantine-closed');journalFence();
      if(processRecord && (!child || ownedBackendExited(child) || backendProcessState(processRecord.backend_process_identity)!=='alive'))
        throw Error('gateway.held-quarantine-process-stale');
      if (adoptionSession) {
        const controller = heldSessionControllers.get(adoptionSession);
        if (!controller || controller.quarantine !== q || controller.child !== child || !controller.is_open()
          || controller.epoch() !== epoch || ['adopted-held', 'admitted'].includes(adoptionPhase) && controller.lifecycle_reason() !== null)
          throw Error('gateway.held-controller-owner-stale');
      }
      return true;
      }catch(error){observeCurrentFailure(error);throw error;}}
    function current(){try{coreCurrent();
      // Charge evolving owned-ledger bytes BEFORE its replay/source inspection,
      // rather than allocate the oversized file and reject afterward.
      const beforeSourceBytes=journal.retained_bytes + (bindingCapture?.retained_bytes ?? 0)
        + retainedReadBytes + batchBytes() + 2 * buffer.length + 4096;
      lastGuardBudget=beforeSourceBytes;
      if (normalLedger && beforeSourceBytes > maxRetainedBytes)
        throw Error('gateway.held-quarantine-retained-byte-limit');
      if (reconnectTransaction) {
        if (!isHeldReconnectOperationOwnedBy(reconnectTransaction.operation, privateOwner)
          || reconnectTransaction.operation.assert_current() !== true
          || reconnectTransaction.source_owner.assert_transaction_source() !== true)
          throw Error('gateway.held-reconnect-transaction-owner-stale');
        // The fixed source reader is synchronous but can be expensive. It may
        // cross the deadline or observe an owner change: fence that interval
        // without a second source evaluation or capability ancestry recursion.
        reconnectTransaction.operation.assert_current(); coreCurrent();
      } else {
        if(privateOwner && (!isHeldQuarantinePrivateOwnedBy(privateOwner,q) || privateOwner.assert_held_quarantine_current(q)!==true))
          throw Error('gateway.held-quarantine-private-owner-stale');
        if (activeBatch && activeBatch.source.assert_current() !== true) throw Error('gateway.held-history-source-stale');
      }
      lastGuardBudget=journal.retained_bytes+(bindingCapture?.retained_bytes??0)+retainedReadBytes+batchBytes()+2*buffer.length+4096;
      if(lastGuardBudget>maxRetainedBytes)
        throw Error('gateway.held-quarantine-retained-byte-limit');return true;
      }catch(error){observeCurrentFailure(error);throw error;}}
    async function closeQuarantine(stopReason='owner-close') {
      if(closePromise!==null)return closePromise;
      projectionMemo.clear();
      closed=true;reason=stopReason;clearTimeout(timer);clearRead();clearBatch();wanted.clear();buffer=Buffer.alloc(0);
      if (reconnectTransaction?.capability) ownedHeldReconnectCommits.delete(reconnectTransaction.capability);
      if (reconnectTransaction?.delivery_capability) ownedHeldReconnectDeliveries.delete(reconnectTransaction.delivery_capability);
      if (reconnectTransaction?.acknowledgement_capability) ownedHeldReconnectAcknowledgements.delete(reconnectTransaction.acknowledgement_capability);
      if (adoptionCapability) ownedHeldAdoptions.delete(adoptionCapability);
      if (normalPreparation) ownedNormalPreparations.delete(normalPreparation);
      if (normalAdmission) ownedNormalAdmissions.delete(normalAdmission);
      normalRequestCaptures.clear(); normalRequestBytes = 0; normalNonces.clear();
      normalLedger?.close();
      if (activeTransferToken) heldBackendTransfers.delete(activeTransferToken); activeTransferToken = null;
      if(bindingCapture)ownedQuarantineBindings.delete(bindingCapture);bindingCapture=null;
      if(q)ownedQuarantines.delete(q);
      closePromise=Promise.resolve().then(async()=>{
        if (adoptionSession) adoptionSession.stop('gateway.held-supervisor-' + stopReason);
        if(child){if(!adoptionSession){child.stdin.end();if(!ownedBackendExited(child))child.kill('SIGTERM');}await awaitOwnedBackendExit(child);}
        if(processRecord){const state=backendProcessState(processRecord.backend_process_identity);
          if(!['missing','reused'].includes(state))throw Error('gateway.held-quarantine-exit-unverified');
          journal?.close();journal=captureHeldRecoveryHistory(sessionStore,consumer);journal.assert_current();
          const row=journal.read_session().recovery_history_quarantines?.at(-1);
          if(row?.intent.intent_digest!==intent.intent_digest || row.process?.process_digest!==processRecord.process_digest || row.stop!==null)
            throw Error('gateway.held-quarantine-stop-owner-stale');
          const stop=heldQuarantineStop(processRecord,intent,stopReason);append('recovery-quarantine-stopped',{stop});
          journal.close();journal=captureHeldRecoveryHistory(sessionStore,consumer);
          if(journal.read_session().recovery_history_quarantines.at(-1).stop?.stop_digest!==stop.stop_digest)
            throw Error('gateway.held-quarantine-stop-unverified');}
        journal?.close();quarantines.delete(consumer);if(q)ownedQuarantines.delete(q);
        return freezeResult({stopped:true,admission:'held',authority_effect:'none'});
      });failure.emit('closing');return closePromise;
    }
    const stopQuietly=r=>{void closeQuarantine(r).catch(()=>{});};
    quarantines.set(consumer,Object.freeze({close:closeQuarantine}));
    try {
      journalFence();requireOldExit(original.backend_process_identity);
      child=spawnGatewayBackend(backendAdapter,{...options.backend,expected_codex_version:expectedCodexVersion},
        {spawn_impl:options.spawn_impl,websocket_impl:options.websocket_impl});
      ownedBackends.add(child);child.once('exit',()=>ownedBackends.delete(child));
      const onChildError = () => stopQuietly('protocol-failure'), onChildStderr = () => {};
      child.on('error',onChildError);child.stderr.on('data',onChildStderr);
      child.stdin.on('error',onChildError);child.stdout.on('error',onChildError);
      const birth=backendProcessBirthRef(child.pid),identity={host_name:hostname(),process_id:child.pid,birth_ref:birth};
      if(!validQuarantineProcessIdentity(identity) || child.pid===process.pid)throw Error('gateway.held-quarantine-process-unverified');
      journalFence();processRecord=heldQuarantineProcess(intent,identity);append('recovery-quarantine-process',{process:processRecord});
      journal.close();journal=captureHeldRecoveryHistory(sessionStore,consumer);journalFence();
      const initParams=CONTROLLED_HOST_INITIALIZE_PARAMS;
      const onQuarantineInput = bytes=>{try {
        current();const msg=JSON.parse(bytes.toString('utf8')),entry=wanted.get(String(msg.id));
        const isInit=msg.method==='initialize' && entry?.method==='initialize' && digestValue(msg.params)===digestValue(initParams);
        const isRead=initialized && validRecoveryHistoryReadRequest(msg.method,msg.params) && entry?.method===msg.method
          && digestValue(msg.params)===digestValue(entry.params);
        const isReady=initialized && msg.method==='initialized' && !Object.hasOwn(msg,'id') && digestValue(msg.params)===digestValue({});
        if(msg.jsonrpc!=='2.0' || ![isInit,isRead,isReady].some(Boolean))throw Error('method');
        current();child.stdin.write(jsonLine(msg));
      }catch{stopQuietly('protocol-failure');}};
      input.on('data',onQuarantineInput);
      const onQuarantineOutput = bytes=>{let arrived=null;try {
        if (reconnectBasis || reconnectTransaction) throw Error('gateway.held-reconnect-unexpected-arrival');
        current();if(journal.retained_bytes+(bindingCapture?.retained_bytes??0)+retainedReadBytes+batchBytes()+2*(buffer.length+bytes.length)+4096>maxRetainedBytes || buffer.length+bytes.length>1024*1024)throw Error('bytes');
        buffer=Buffer.concat([buffer,bytes]);let end;
        while((end=buffer.indexOf(10))>=0){const line=buffer.subarray(0,end);buffer=buffer.subarray(end+1);if(!line.length)continue;
          const text=line.toString('utf8');if(!Buffer.from(text).equals(line))throw Error('utf8');
          const msg=JSON.parse(text),entry=wanted.get(String(msg.id));arrived=msg;
          // A single pipe chunk may contain the initialize reply and a status
          // notification before the awaiting continuation sets initialized.
          // Suppression is not admission: only the existing known unscoped
          // posture may be dropped during this actual tracked initialize RPC.
          if ((initialized || pendingMethod==='initialize') && !Object.hasOwn(msg, 'id') && createCodexHostMethodPolicy({observed_codex_version: expectedCodexVersion})
            .gatewayServerMethodPosture(msg).kind === 'suppress-unscoped-notification') continue;
          if(!entry || !closedNativeResponseEnvelope(msg))throw Error('response');
          wanted.delete(String(msg.id));current();output.write(text+'\n');
        }
      }catch{
        if(!closed){lastSessionRecoveryDiagnostic=recoveryIngressSummary(arrived,true);
          lastSessionStopReason='gateway.held-quarantine-protocol-failure';}
        stopQuietly('protocol-failure');}};
      child.stdout.on('data',onQuarantineOutput);
      const onQuarantineExit = () => {if(!closed)stopQuietly('protocol-failure');};
      child.once('exit',onQuarantineExit);
      quarantineHandlers = {onQuarantineInput, onQuarantineOutput, onQuarantineExit, onChildError, onChildStderr};
      timer=setTimeout(()=>stopQuietly('deadline'),Math.max(1,deadline-quarantineClock()));
      async function invoke(method,params){current();if(pendingMethod)throw Error('gateway.held-quarantine-request-inflight');
        const requestId='are-held-read:'+randomUUID();pendingMethod=method;wanted.set(requestId,{method,params});
        try{const result=await rpc.request(method,params,{request_id:requestId,timeout_ms:Math.max(1,deadline-quarantineClock())});current();return result;}
        catch(error){if(!(method==='thread/turns/list' && error?.code==='rpc.response-error' && error.details?.code===-32601))
          stopQuietly(method==='initialize'?'initialization-rejected':'read-failure');throw error;}
        finally{pendingMethod=null;wanted.delete(requestId);}}
      async function readHistory(threadId, ownedBatch = null) {
        current(); clearRead(); const session = journal.read_session();
        if (ownedBatch !== null && activeBatch !== ownedBatch) throw Error('gateway.held-history-batch-stale');
        if (!initialized || typeof threadId !== 'string' || threadId.length === 0 || threadId !== threadId.trim()
          || Buffer.byteLength(threadId) > 256 || !session.thread_refs.includes('backend-thread:' + digestValue(threadId)))
          throw Error('gateway.held-quarantine-thread-unowned');
        const revision = readRevision, result = await readCompleteNativeHistory({thread_id:threadId, request:invoke,
          assert_current:()=>{current();if(readRevision!==revision || ownedBatch!==null && activeBatch!==ownedBatch)
            throw Error('gateway.held-quarantine-read-stale');},
          account_bytes:bytes=>{retainedReadBytes=2*bytes;current();}}); current();
        if (result?.thread?.id !== threadId || !Array.isArray(result.thread.turns) || readRevision !== revision
          || ownedBatch !== null && activeBatch !== ownedBatch
          || journal.retained_bytes + (bindingCapture?.retained_bytes ?? 0) + batchBytes()
            + 2 * Buffer.byteLength(JSON.stringify(result)) + 4096 > maxRetainedBytes)
          throw Error('gateway.held-quarantine-history-invalid');
        const retained = freezeResult(result);
        retainedReadBytes = 2 * Buffer.byteLength(JSON.stringify(retained)); current();
        if (ownedBatch !== null) return retained;
        let read;
        read = Object.freeze({result: retained, connection_epoch_digest: epoch, response_digest: digestValue(retained),
          assert_current: () => {try {current();
            if (readCapture !== read || readRevision !== revision || !ownedQuarantineReads.has(read))
              throw Error('gateway.held-quarantine-read-stale'); return true;
          } catch (error) {stopQuietly('stale-owner'); throw error;}}});
        readCapture = read; ownedQuarantineReads.set(read, q); return read;
      }
      q=Object.freeze({
        capture_held_binding:(...args)=>{
          current();if(args.length || !initialized || adoptionPhase!=='quarantine')throw Error('gateway.held-quarantine-binding-unavailable');
          if(bindingCapture!==null){bindingCapture.assert_current();return bindingCapture;}
          const s=journal.read_session(),material={schema_version:advancedRoot?'are.held-quarantine-private-binding/v2':'are.held-quarantine-private-binding/v1',
            ...(advancedRoot ? {private_root_frontier: materializePrivateRootFrontier(s)} : {}),
            consumer_id:consumer,backend_adapter_id:s.backend_adapter_id,lane:s.lane,resume_token_digest:s.resume_token_digest,
            original_reservation:s.recovery_history_hold,thread_refs:s.thread_refs,session_digest:digestValue(s),
            quarantine_id:id,connection_epoch_digest:epoch,process_digest:processRecord.process_digest,
            journal_evidence_digest:journal.evidence.evidence_digest,historical:true,admission:'held',authority_effect:'none'};
          const binding=freezeResult({...material,binding_digest:digestValue(material)}),bytes=2*Buffer.byteLength(JSON.stringify(binding));
          if(journal.retained_bytes+bytes+retainedReadBytes+batchBytes()+2*buffer.length+4096>maxRetainedBytes){stopQuietly('read-failure');throw Error('gateway.held-quarantine-binding-byte-limit');}
          let capture;capture=Object.freeze({binding,retained_bytes:bytes,assert_current:()=>{
            coreCurrent();if(bindingCapture!==capture || !isHeldQuarantineBindingOwnedBy(capture,q)
              || digestValue(journal.read_session())!==binding.session_digest)throw Error('gateway.held-quarantine-binding-stale');return true;}});
          current();bindingCapture=capture;ownedQuarantineBindings.set(capture,q);return capture;
        },
        attach_private_owner:(...args)=>{current();const state=args[0];
          if(args.length!==1 || privateOwner!==null || !initialized || !bindingCapture || !isHeldQuarantinePrivateOwnedBy(state,q)
            || state.assert_held_quarantine_current(q)!==true)throw Error('gateway.held-quarantine-private-owner-unverified');
          privateOwner=state;current();return true;},
        initialize:async(...args)=>{current();
          if (reconnectAttempted) {clearBatch(); stopQuietly('stale-owner'); throw Error('gateway.held-reconnect-already-prepared');}
          if(args.length)throw Error('gateway.held-quarantine-input-invalid');
          if(initializing===null)initializing=(async()=>{const result=await invoke('initialize',initParams);
            const version=verifyCodexBackendInitializeVersion({result},expectedCodexVersion,initParams.clientInfo.name);
            if(!version.ok){stopQuietly('initialization-rejected');throw Error(version.reason);}current();initialized=true;
            await rpc.notify('initialized',{});current();
            const material = {params: initParams, result,
              binding_digest: digestValue({method: 'initialize', params: initParams}), result_digest: digestValue(result),
              initialized_notification_completed: true};
            const retainedBytes = 2 * Buffer.byteLength(JSON.stringify({...material, retained_bytes: Number.MAX_SAFE_INTEGER}));
            if (journal.retained_bytes + (bindingCapture?.retained_bytes ?? 0) + retainedReadBytes + batchBytes()
              + retainedBytes + 2 * buffer.length + 4096 > maxRetainedBytes)
              throw Error('gateway.held-quarantine-initialization-byte-limit');
            initializationEvidence = freezeResult({...material, retained_bytes: retainedBytes});
            current();
            return freezeResult(version);})();
          try {const value=await initializing;current();return value;}
          catch (error) {stopQuietly('initialization-rejected'); throw error;}},
        read_thread_history: async (...args) => {
          if (reconnectAttempted) {clearBatch(); stopQuietly('stale-owner'); throw Error('gateway.held-reconnect-already-prepared');}
          clearBatch(); clearRead(); current();
          if (args.length !== 1 || !initialized || typeof args[0] !== 'string' || !args[0]
            || args[0] !== args[0].trim() || Buffer.byteLength(args[0]) > 256
            || !journal.read_session().thread_refs.includes('backend-thread:' + digestValue(args[0])))
            throw Error('gateway.held-quarantine-thread-unowned');
          try {return await readHistory(args[0]);} catch (error) {stopQuietly('read-failure'); throw error;}},
        capture_history_batch: async (...args) => {
          if (reconnectAttempted) {clearBatch(); stopQuietly('stale-owner'); throw Error('gateway.held-reconnect-already-prepared');}
          clearBatch(); clearRead(); current();
          const source = args[0];
          try {
            if (args.length !== 1 || !initialized || pendingMethod || batchRevision === null)
              throw Error('gateway.held-history-batch-unavailable');
            const owned = heldHistorySourceOwners(source, q, privateOwner);
            source.assert_current();
            const session = journal.read_session();
            const batch = {source, revision: batchRevision, join: null, proof: null, capability: null};
            activeBatch = batch; current();
            const fence = () => {if (activeBatch !== batch || batchRevision !== batch.revision)
              throw Error('gateway.held-history-batch-stale'); current();};
            batch.join = createHeldHistoryJoin({session, coverage: owned.coverage.manifest, wrapper: owned.wrapper,
              decision_profile_digest: source.frame.decision_profile_digest, connection_epoch_digest: epoch,
              core_digest: digestValue({session: digestValue(session), binding: bindingCapture.binding.binding_digest,
                ledger: owned.ledger.basis, source: source.frame}), revision: batch.revision}); fence();
            for (const thread of owned.coverage.manifest.thread_ids) {
              fence(); const result = await readHistory(thread, batch); fence();
              batch.join.record(thread, result); clearRead(); fence();
            }
            fence(); batch.proof = batch.join.finish(); batch.join = null; fence();
            const capability = Object.freeze({proof: batch.proof, coverage: owned.coverage.manifest,
              source_state: source.frame, assert_current: () => {
                if (activeBatch !== batch || !ownedHeldHistoryBatches.has(capability))
                  throw Error('gateway.held-history-batch-stale');
                try {fence(); return true;} catch (error) {stopQuietly('stale-owner'); throw error;}}});
            batch.capability = capability; ownedHeldHistoryBatches.set(capability, q); fence(); return capability;
          } catch (error) {clearBatch(); stopQuietly('read-failure'); throw error;}
        },
        capture_reconnect_basis: (...args) => {
          clearReconnectBasis();
          try {
            if (reconnectAttempted) throw Error('gateway.held-reconnect-basis-already-attempted');
            reconnectAttempted = true;
            current(); const batch = args[0];
            if (args.length !== 1 || !activeBatch || activeBatch.capability !== batch
              || ownedHeldHistoryBatches.get(batch) !== q || !initialized || !initializationEvidence
              || pendingMethod !== null || wanted.size !== 0 || buffer.length !== 0
              || input.readableLength !== 0 || output.readableLength !== 0)
              throw Error('gateway.held-reconnect-basis-unavailable');
            batch.assert_current();
            const owned = heldHistorySourceOwners(activeBatch.source, q, privateOwner), session = journal.read_session();
            const frontier = advancedRoot ? materializePrivateRootFrontier(session) : null;
            if (!completeOriginalHeldSettlement(session, session.recovery_history_hold.candidate_private_record_digest)
              || (frontier?.private_record_digest ?? session.recovery_history_hold.candidate_private_record_digest)
                !== owned.coverage.manifest.private_record_digest)
              throw Error('gateway.held-reconnect-original-settlement-incomplete');
            // Include every original protocol phase, including absence. A
            // historical FINISH/release/delivery ACK is never a fresh ACK.
            const settlement = Object.fromEntries(['recovery_history_confirmation', 'recovery_history_writer_success',
              'recovery_history_finish', 'recovery_history_finish_delivery_digest', 'recovery_history_finish_acknowledgement',
              'recovery_history_release', 'recovery_history_release_request', 'recovery_history_release_delivery_digest', 'recovery_history_release_acknowledgement']
              .map(key => [key, session[key] ?? null]));
            const basis = materializeHeldReconnectBasis({schema_version: frontier ? 'are.held-reconnect-basis/v2' : 'are.held-reconnect-basis/v1',
              ...(frontier ? {private_root_frontier: frontier} : {}),
              basis_id: digestValue(randomUUID()), quarantine_id: id, intent_digest: intent.intent_digest,
              process_digest: processRecord.process_digest, backend_process_identity_digest: digestValue(processRecord.backend_process_identity),
              connection_epoch_digest: epoch, original_reservation_digest: session.recovery_history_hold.reservation_digest,
              original_settlement_digest: digestValue(settlement), journal_evidence_digest: journal.evidence.evidence_digest,
              session_digest: digestValue(session), private_record_digest: owned.coverage.manifest.private_record_digest,
              coverage_digest: digestValue(owned.coverage.manifest), batch_digest: batch.proof.batch_digest,
              decision_profile_digest: batch.source_state.decision_profile_digest,
              source_epoch_digest: batch.source_state.source_epoch_digest, source_snapshot_digest: batch.source_state.source_snapshot_digest,
              ledger_basis_digest: digestValue(owned.ledger.basis),
              initialization_binding_digest: initializationEvidence.binding_digest,
              initialization_result_digest: initializationEvidence.result_digest,
              initialized_notification_completed: true, clean_io_boundary: true,
              historical: true, admission: 'held', authority_effect: 'none'});
            const capability = Object.freeze({basis, retained_bytes: 2 * Buffer.byteLength(JSON.stringify(basis)),
              assert_current: () => {
                if (reconnectBasis !== capability || !isHeldReconnectBasisOwnedBy(capability, q))
                  throw Error('gateway.held-reconnect-basis-stale');
                try {
                  batch.assert_current(); current();
                  if (pendingMethod !== null || wanted.size !== 0 || buffer.length !== 0
                    || input.readableLength !== 0 || output.readableLength !== 0
                    || digestValue(journal.read_session()) !== basis.session_digest
                    || journal.evidence.evidence_digest !== basis.journal_evidence_digest)
                    throw Error('gateway.held-reconnect-basis-stale');
                  return true;
                } catch (error) {clearReconnectBasis(); stopQuietly('stale-owner'); throw error;}
              }});
            reconnectBasis = capability; ownedHeldReconnectBases.set(capability, q);
            heldReconnectInputs.set(capability, Object.freeze({state: privateOwner, batch}));
            capability.assert_current(); return capability;
          } catch (error) {clearReconnectBasis(); stopQuietly('stale-owner'); throw error;}
        },
        assert_reconnect_owner_core: (...args) => {
          try {
            const operation = args[0];
            if (args.length !== 1 || !isHeldReconnectOperationOwnedBy(operation, privateOwner)
              || reconnectTransaction && reconnectTransaction.operation !== operation || !activeBatch)
              throw Error('gateway.held-reconnect-owner-unverified');
            coreCurrent();
            heldHistorySourceOwners(activeBatch.source, q, privateOwner).assert_transaction_source();
            coreCurrent(); return true;
          } catch (error) {stopQuietly('stale-owner'); throw error;}
        },
        begin_reconnect_commit: (...args) => {
          try {
            const [basis, operation] = args;
            if (args.length !== 2 || reconnectTransaction || !isHeldReconnectBasisOwnedBy(basis, q)
              || reconnectBasis !== basis || !isHeldReconnectOperationOwnedBy(operation, privateOwner))
              throw Error('gateway.held-reconnect-transaction-unavailable');
            basis.assert_current(); operation.assert_current();
            const binding = operation.binding, batch = activeBatch;
            if (binding.basis_digest !== basis.basis.basis_digest
              || binding.original_private_record_digest !== basis.basis.private_record_digest
              || binding.qualification.batch_digest !== batch.proof.batch_digest
              || binding.qualification.batch_id !== batch.proof.batch_id
              || binding.qualification.coverage_digest !== batch.proof.coverage_digest
              || binding.qualification.gateway_core_digest !== batch.proof.gateway_core_digest
              || binding.qualification.gateway_revision !== batch.proof.revision)
              throw Error('gateway.held-reconnect-transaction-binding-invalid');
            const sourceOwner = heldHistorySourceOwners(batch.source, q, privateOwner);
            const reconnectIntent = materializeHeldReconnectIntent(basis.basis, binding.qualification,
              binding.candidate_private_record_digest, digestValue(randomUUID()));
            const before = journal.read_session(), expected = expectedProjection(before,{
              recovery_history_reconnects: [...(before.recovery_history_reconnects ?? []), {intent: reconnectIntent, commit: null}]});
            const extra = operation.retained_bytes + reconnectProjectionBytes(expected.recovery_history_reconnects) + 32768;
            if (journal.retained_bytes + (bindingCapture?.retained_bytes ?? 0) + batchBytes()
              + extra + 2 * buffer.length + 4096 > maxRetainedBytes) throw Error('gateway.held-reconnect-byte-limit');
            const transaction = {operation, source_owner: sourceOwner, intent: reconnectIntent,
              expected_session_digest: digestValue(before), commit: null, capability: null, delivery: null, acknowledgement: null,
              delivery_attempted: false, acknowledgement_attempted: false,
              delivery_capability: null, acknowledgement_capability: null};
            reconnectTransaction = transaction; clearReconnectBasis();
            if (batch.capability) ownedHeldHistoryBatches.delete(batch.capability);
            current();
            append('held-reconnect-intent', {intent: reconnectIntent});
            transaction.expected_session_digest = projectionDigest(expected);
            journal.close(); journal = captureHeldRecoveryHistory(sessionStore, consumer);
            current(); return true;
          } catch (error) {stopQuietly('stale-owner'); throw error;}
        },
        finish_reconnect_commit: (...args) => {
          try {
            const transaction = reconnectTransaction, operation = args[0];
            if (args.length !== 1 || adoptionPhase !== 'quarantine' || !transaction || transaction.operation !== operation || transaction.commit
              || !isHeldReconnectOperationOwnedBy(operation, privateOwner))
              throw Error('gateway.held-reconnect-commit-unavailable');
            current(); const physical = operation.confirm_successful_commit(); current();
            const commit = materializeHeldReconnectCommit(transaction.intent, physical);
            if (physical.candidate_private_record_digest !== commit.candidate_private_record_digest
              || physical.qualification_digest !== commit.qualification_digest)
              throw Error('gateway.held-reconnect-cas-unverified');
            const before=readExpectedSession(transaction),expected = expectedProjection(before,{
              recovery_history_reconnects: [...before.recovery_history_reconnects.slice(0, -1), {intent: transaction.intent, commit}]});
            if (journal.retained_bytes + batchBytes() + (bindingCapture?.retained_bytes ?? 0)
              + reconnectProjectionBytes(expected.recovery_history_reconnects) > maxRetainedBytes)
              throw Error('gateway.held-reconnect-byte-limit');
            append('held-reconnect-committed', {commit});
            transaction.expected_session_digest = projectionDigest(expected); transaction.commit = commit;
            journal.close(); journal = captureHeldRecoveryHistory(sessionStore, consumer); current();
            const capability = Object.freeze({intent: transaction.intent, commit,
              assert_current: () => {
                if (transaction.capability !== capability || !isHeldReconnectCommitOwnedBy(capability, q, privateOwner))
                  throw Error('gateway.held-reconnect-commit-stale');
                // Known writer return was established before this immutable
                // commit capability was minted. current() independently pins
                // that same operation, complete candidate and source/journal;
                // re-entering confirmation adds no new fact or effect.
                try {current(); return true;}
                catch (error) {ownedHeldReconnectCommits.delete(capability); stopQuietly('stale-owner'); throw error;}
              }});
            transaction.capability = capability;
            ownedHeldReconnectCommits.set(capability, {quarantine: q, state: privateOwner});
            return capability; // Pure mint after the actual readback/current fence.
          } catch (error) {stopQuietly('stale-owner'); throw error;}
        },
        deliver_reconnect_commit: (...args) => {
          try {
            const transaction = reconnectTransaction, operation = args[0];
            if (args.length !== 1 || adoptionPhase !== 'quarantine' || !transaction || transaction.operation !== operation || !transaction.capability
              || transaction.delivery_attempted || !isHeldReconnectOperationOwnedBy(operation, privateOwner))
              throw Error('gateway.held-reconnect-delivery-unavailable');
            transaction.delivery_attempted = true;
            transaction.capability.assert_current();
            const delivery = materializeHeldReconnectDelivery(transaction.intent, transaction.commit,
              digestValue(randomUUID()), digestValue(randomBytes(32).toString('hex')));
            const before=readExpectedSession(transaction),expected = expectedProjection(before,{
              recovery_history_reconnects: [...before.recovery_history_reconnects.slice(0, -1), {intent: transaction.intent, commit: transaction.commit, delivery}]});
            if (journal.retained_bytes + batchBytes() + (bindingCapture?.retained_bytes ?? 0)
              + reconnectProjectionBytes(expected.recovery_history_reconnects) > maxRetainedBytes)
              throw Error('gateway.held-reconnect-byte-limit');
            current(); append('held-reconnect-delivered', {delivery});
            transaction.expected_session_digest = projectionDigest(expected); transaction.delivery = delivery;
            journal.close(); journal = captureHeldRecoveryHistory(sessionStore, consumer); current();
            let capability;
            capability = Object.freeze({delivery, assert_current: () => {
              if (transaction.delivery_capability !== capability || !isHeldReconnectDeliveryOwnedBy(capability, q, privateOwner))
                throw Error('gateway.held-reconnect-delivery-stale');
              try {
                if (!isHeldReconnectCommitOwnedBy(transaction.capability, q, privateOwner))
                  throw Error('gateway.held-reconnect-commit-stale');
                current(); return true;
              }
              catch (error) {stopQuietly('stale-owner'); throw error;}
            }});
            transaction.delivery_capability = capability;
            ownedHeldReconnectDeliveries.set(capability, {quarantine: q, state: privateOwner});
            return capability;
          } catch (error) {stopQuietly('stale-owner'); throw error;}
        },
        acknowledge_reconnect_commit: (...args) => {
          try {
            const transaction = reconnectTransaction, [operation, delivered, request] = args;
            if (args.length !== 3 || adoptionPhase !== 'quarantine' || !transaction || transaction.operation !== operation || transaction.acknowledgement_attempted
              || !isHeldReconnectOperationOwnedBy(operation, privateOwner)
              || transaction.delivery_capability !== delivered || !isHeldReconnectDeliveryOwnedBy(delivered, q, privateOwner))
              throw Error('gateway.held-reconnect-ack-unavailable');
            transaction.acknowledgement_attempted = true;
            delivered.assert_current();
            // Fixed, constructor-minted operation verifier. Neither arbitrary
            // callbacks, a scalar ACK nor replayed journal bytes are receivers.
            if (!validHeldReconnectReceiptRequest(request, transaction.delivery, transaction.intent, transaction.commit)
              || operation.verify_received_reply(request, delivered) !== true)
              throw Error('gateway.held-reconnect-ack-owner-unverified');
            current();
            const acknowledgement = materializeHeldReconnectAcknowledgement(request, transaction.delivery,
              transaction.intent, transaction.commit);
            const receipt = freezeResult({request, receipt: acknowledgement});
            const before=readExpectedSession(transaction),expected = expectedProjection(before,{
              recovery_history_reconnects: [...before.recovery_history_reconnects.slice(0, -1), {intent: transaction.intent, commit: transaction.commit,
                delivery: transaction.delivery, acknowledgement: receipt}]});
            if (journal.retained_bytes + batchBytes() + (bindingCapture?.retained_bytes ?? 0)
              + reconnectProjectionBytes(expected.recovery_history_reconnects) > maxRetainedBytes)
              throw Error('gateway.held-reconnect-byte-limit');
            append('held-reconnect-acknowledged', {request, acknowledgement});
            transaction.expected_session_digest = projectionDigest(expected); transaction.acknowledgement = receipt;
            journal.close(); journal = captureHeldRecoveryHistory(sessionStore, consumer); current();
            let capability;
            capability = Object.freeze({delivery: transaction.delivery, request, acknowledgement, assert_current: () => {
              if (transaction.acknowledgement_capability !== capability
                || !isHeldReconnectAcknowledgementOwnedBy(capability, q, privateOwner))
                throw Error('gateway.held-reconnect-ack-stale');
              try {
                if (!isHeldReconnectDeliveryOwnedBy(delivered, q, privateOwner))
                  throw Error('gateway.held-reconnect-delivery-stale');
                current();
                if (operation.verify_received_reply(request, delivered) !== true)
                  throw Error('gateway.held-reconnect-ack-owner-stale');
                return true;
              } catch (error) {stopQuietly('stale-owner'); throw error;}
            }});
            transaction.acknowledgement_capability = capability;
            ownedHeldReconnectAcknowledgements.set(capability, {quarantine: q, state: privateOwner});
            return capability;
          } catch (error) {stopQuietly('stale-owner'); throw error;}
        },
        adopt_reconnect_controller: (...args) => {
          try {
            const [operation, ack] = args, transaction = reconnectTransaction;
            if (args.length !== 2 || adoptionAttempted || adoptionPhase !== 'quarantine' || !transaction
              || operation !== transaction.operation || !isHeldReconnectOperationOwnedBy(operation, privateOwner)
              || transaction.acknowledgement_capability !== ack || !isHeldReconnectAcknowledgementOwnedBy(ack, q, privateOwner))
              throw Error('gateway.held-controller-adoption-unavailable');
            adoptionAttempted = true; ack.assert_current();
            if (!initializationEvidence || pendingMethod !== null || wanted.size || buffer.length
              || input.readableLength || output.readableLength || child.stdout.readableLength
              || child.stdout.listenerCount('data') !== 1) throw Error('gateway.held-controller-io-not-clean');
            const before=readExpectedSession(transaction),row = before.recovery_history_reconnects.at(-1);
            adoptionIntent = materializeHeldControllerAdoptionIntent(row, digestValue(randomUUID()));
            const withIntent = expectedProjection(before,{
              recovery_history_reconnects: [...before.recovery_history_reconnects.slice(0, -1), {...row, adoption: {intent: adoptionIntent, commit: null}}]});
            if (journal.retained_bytes + batchBytes() + (bindingCapture?.retained_bytes ?? 0)
              + reconnectProjectionBytes(withIntent.recovery_history_reconnects) + 16384 > maxRetainedBytes)
              throw Error('gateway.held-controller-byte-limit');
            current(); append('held-controller-adoption-intent', {intent: adoptionIntent});
            transaction.expected_session_digest = projectionDigest(withIntent);
            journal.close(); journal = captureHeldRecoveryHistory(sessionStore, consumer); current();
            const token = Object.freeze({}), sourceOwner = transaction.source_owner;
            const transfer = {quarantine: q, rpc, child, wrapper: sourceOwner.wrapper,
              initialization: initializationEvidence, epoch, consumed: false, assert_current: current};
            heldBackendTransfers.set(token, transfer); activeTransferToken = token; adoptionPhase = 'transfer-pending';
            child.stdout.pause();
            rpc.detach_for_held_transfer(token);
            input.off('data', quarantineHandlers.onQuarantineInput);
            child.stdout.off('data', quarantineHandlers.onQuarantineOutput);
            child.off('exit', quarantineHandlers.onQuarantineExit); child.off('error', quarantineHandlers.onChildError);
            child.stdin.off('error', quarantineHandlers.onChildError); child.stdout.off('error', quarantineHandlers.onChildError);
            child.stderr.off('data', quarantineHandlers.onChildStderr);
            input.destroy(); output.destroy();
            const resumeToken = privateOwner.resume_token();
            if (digestValue(resumeToken) !== original.resume_token_digest) throw Error('gateway.held-controller-token-stale');
            const onHeldDurableEvent = (kind, content) => {
              try {
                current(); const before = readExpectedSession(transaction); let expected;
                if (normalAdmission && adoptionPhase === 'admitted') {
                  const result = append(kind, content);
                  transaction.expected_session_digest = projectionDigest(sessionStore.getSession(consumer));
                  journal.close(); journal = captureHeldRecoveryHistory(sessionStore, consumer); current(); return result;
                }
                if (kind === 'delivery-enqueued') expected = expectedProjection(before,{
                  delivery_sequence: content.delivery.sequence, deliveries: [...before.deliveries, content.delivery]});
                else if (kind === 'delivery-acknowledged') expected = expectedProjection(before,{
                  acknowledged_through: content.through_sequence,
                  deliveries: before.deliveries.filter(delivery => delivery.sequence > content.through_sequence)});
                else throw Error('gateway.held-controller-journal-effect-forbidden');
                const result = append(kind, content); transaction.expected_session_digest = projectionDigest(expected);
                journal.close(); journal = captureHeldRecoveryHistory(sessionStore, consumer); current(); return result;
              } catch (error) {observeCurrentFailure(error);stopQuietly('stale-owner'); throw error;}
            };
            adoptionSession = createSession({heldBackendTransfer: token, metadata: {consumer_id: consumer, lane: 'interaction-bound'},
              wrapper: sourceOwner.wrapper, backend: options.backend, backendAdapter, backendCapabilities, expectedCodexVersion,
              desktopGlobalNotifications: false, turnIngressBlockedReason, authorizeBoundModelEntry, bindNativeThreadCreation,
              requireBoundNativeCreation: Boolean(conversationBindingGate), requireMcpHookRelay,
              requireRestrictedMcpCatalog, allowHostedEffectTool, restrictedHostConfig, windowsBackendSandboxAttestation,
              hostedInputKey, hostedInputConsumer,
              spawnImpl: options.spawn_impl, WebSocketImpl: options.websocket_impl,
              maxBufferedMessages, reconnectEnabled: false, continuityMode: ACKNOWLEDGED_CONTINUITY_MODE,
              detachTimeoutMs, idleTimeoutMs, maxRetainedBytes, maxReasoningLogBytes, evictionRetryMs,
              requireModelEntryReceipt, allowAcknowledgedPreparedPrompts,
              onBackendStderr: options.on_backend_stderr ?? (() => {}),
              onClosed: (name, session) => {lastControllerClose = session.inspect().close_reason;
                closeSession(name, session); if (!closed) stopQuietly('owner-close');},
              onExpired: recordExpiration, onDurableEvent: onHeldDurableEvent,
              getStoredSession: () => sessionStore.getSession(consumer),
              hostObservationsForConsumer: () => sessionStore.getSession(consumer)?.host_observations ?? [],
              hasDurableHistoryJournal: () => isOpenDurableHistoryJournal(sessionStore),
              claimBackendThread, precheckBackendThread, backendThreadOwned,
              initialResumeToken: resumeToken, initialStableRequests: original.requests,
              initialDeliveries: original.deliveries, initialAcknowledgedThrough: original.acknowledged_through,
              initialDeliverySequence: original.delivery_sequence, initialServerRequests: original.server_requests});
            const controller = heldSessionControllers.get(adoptionSession);
            // Replace only with another actual constructor record; no external
            // registrar can mint controller/source supervision.
            heldSessionControllers.set(adoptionSession, Object.freeze({...controller, controller_id: adoptionIntent.controller_id,
              capture_binding_recovery:(threadRef,binding)=>{
                current();
                if(!isNormalRecoveryAdmissionOwnedBy(normalAdmission,q,privateOwner) || bindingRecoveries.has(threadRef)
                  || !/^[a-f0-9]{64}$/.test(threadRef??'') || binding?.backend_thread_ref!==threadRef
                  || !['active','draining'].includes(binding.status)
                  || !original.thread_refs.includes('backend-thread:'+threadRef))throw Error('binding.disconnected-recovery-unavailable');
                const creation=original.requests.filter(r=>r.method==='thread/start' && r.status==='complete' && !r.generated
                  && digestValue(r.creation_acceptance?.thread_id)===threadRef);
                const originalBinding=original.conversation_binding_events.filter(e=>['bound','handed-over'].includes(e.kind)
                  && e.binding.backend_adapter_id==='codex-app-server/v1' && e.binding.backend_thread_ref===threadRef).at(-1)?.binding;
                const history=activeBatch?.proof?.thread_histories.filter(r=>r.thread_ref==='backend-thread:'+threadRef);
                const a=creation[0]?.creation_acceptance;
                if(creation.length!==1 || history?.length!==1 || !a || !originalBinding
                  || ['binding_id','generation','writer_ref','creation_receipt_digest','principal_kind','principal_ref','workspace_ref']
                    .some(key=>originalBinding[key]!==binding[key])
                  || a.acceptance_digest!==binding.creation_receipt_digest
                  || a.request_digest!==creation[0].binding_digest || a.request_key!==creation[0].request_key
                  || creation[0].response_digest!==digestValue(creation[0].response) || creation[0].response?.error
                  || creation[0].response?.result?.thread?.id!==a.thread_id
                  || digestValue(Object.fromEntries(Object.entries(a).filter(([k])=>k!=='acceptance_digest')))!==a.acceptance_digest)
                  throw Error('binding.disconnected-recovery-unverified');
                bindingRecoveries.add(threadRef);current();
                const assertRecovery=()=>{current();requireOldExit(original.backend_process_identity);
                  for(const row of original.recovery_history_quarantines??[])if(row.process)requireOldExit(row.process.backend_process_identity);
                  if(!isNormalRecoveryAdmissionOwnedBy(normalAdmission,q,privateOwner))throw Error('binding.disconnected-recovery-stale');return true;};
                assertRecovery();
                return Object.freeze({creation_acceptance:a,evidence:freezeResult({thread_ref:threadRef,
                  native_history_digest:history[0].response_digest,source_session_digest:digestValue(original),
                  original_binding_digest:digestValue(originalBinding),
                  admission_digest:normalAdmission.receipt.acknowledgement_digest,
                  connection_epoch_digest:epoch}),assert_current:assertRecovery,stop:()=>stopQuietly('stale-owner')});
              },
              commit_owned_thread_binding: threadRef => onHeldDurableEvent('thread-bound', {thread_ref: threadRef}),
              commit_owned_binding_event: content => onHeldDurableEvent('conversation-binding-event', content),
              commit_owned_private_root_event: (kind, content) => onHeldDurableEvent(kind, content),
              assert_current: current}));
            heldBackendTransfers.delete(token); activeTransferToken = null;
            if (child.stdout.readableLength || pendingMethod || wanted.size || buffer.length)
              throw Error('gateway.held-controller-io-not-clean');
            current(); adoptionCommit = materializeHeldControllerAdoptionCommit(adoptionIntent, row);
            const currentSession=readExpectedSession(transaction);
            const withCommit = expectedProjection(currentSession,{recovery_history_reconnects: [...currentSession.recovery_history_reconnects.slice(0, -1), {...row,
              adoption: {intent: adoptionIntent, commit: adoptionCommit}}]});
            append('held-controller-adopted', {commit: adoptionCommit}); transaction.expected_session_digest = projectionDigest(withCommit);
            journal.close(); journal = captureHeldRecoveryHistory(sessionStore, consumer);
            current(); // ORIGINAL deadline/physical/source fence AFTER known append/readback.
            // Arm actual normal-controller lifetime before retiring the old
            // recovery timer, including when no first socket ever attaches.
            controller.arm_lifecycle();
            sessions.set(consumer, adoptionSession); adoptionPhase = 'adopted-held'; clearTimeout(timer);
            // The old transaction/read RPC no longer owns I/O. q remains only
            // the actual held physical/source supervisor of this same child.
            ownedHeldReconnectCommits.delete(transaction.capability);
            ownedHeldReconnectDeliveries.delete(transaction.delivery_capability);
            ownedHeldReconnectAcknowledgements.delete(transaction.acknowledgement_capability);
            let capability;
            capability = Object.freeze({intent: adoptionIntent, commit: adoptionCommit,
              assert_current: () => {
                if (adoptionCapability !== capability || !isHeldControllerAdoptionOwnedBy(capability, q, privateOwner))
                  throw Error('gateway.held-controller-adoption-stale');
                return current();
              }});
            adoptionCapability = capability; ownedHeldAdoptions.set(capability, {quarantine: q, state: privateOwner, session: adoptionSession});
            child.stdout.resume(); return capability;
          } catch (error) {stopQuietly('stale-owner'); throw error;}
        },
        prepare_normal_admission: (...args) => {
          try {
            const [operation, adopted] = args, transaction = reconnectTransaction;
            if (args.length !== 2 || normalPreparation || normalLedger || adoptionPhase !== 'adopted-held'
              || !transaction || transaction.operation !== operation || adopted !== adoptionCapability
              || !isHeldControllerAdoptionOwnedBy(adopted, q, privateOwner)
              || !heldSessionControllers.get(adoptionSession)?.is_clean()) throw Error('gateway.normal-admission-unavailable');
            current();
            normalLedger = transaction.source_owner.prepare_normal_ledger(adopted);
            current();
            const before=readExpectedSession(transaction),row = before.recovery_history_reconnects.at(-1);
            const intent = materializeHeldNormalAdmissionIntent(row, normalLedger.identity_digest(), operation.normal_release_causes());
            append('held-normal-admission-intent', {intent});
            transaction.expected_session_digest = projectionDigest(expectedProjection(before,{
              recovery_history_reconnects: [...before.recovery_history_reconnects.slice(0, -1), {...row, admission: {intent, commit: null}}]}));
            journal.close(); journal = captureHeldRecoveryHistory(sessionStore, consumer); current();
            let capability;
            capability = Object.freeze({intent, assert_current: () => {
              if (normalPreparation !== capability || !isNormalRecoveryPreparationOwnedBy(capability, q, privateOwner)
                || normalLedger.identity_digest() !== intent.ledger_owner_digest) throw Error('gateway.normal-preparation-stale');
              return current();
            }});
            normalPreparation = capability; ownedNormalPreparations.set(capability, {quarantine: q, state: privateOwner});
            return capability;
          } catch (error) {stopQuietly('stale-owner'); throw error;}
        },
        commit_normal_admission: (...args) => {
          try {
            const [operation, prepared] = args, transaction = reconnectTransaction;
            if (args.length !== 2 || normalAdmission || !transaction || transaction.operation !== operation
              || prepared !== normalPreparation || !isNormalRecoveryPreparationOwnedBy(prepared, q, privateOwner)
              || adoptionPhase !== 'adopted-held') throw Error('gateway.normal-admission-unavailable');
            prepared.assert_current();
            if (operation.confirm_normal_settlement(prepared.intent) !== true) throw Error('gateway.normal-private-settlement-unverified');
            const before=readExpectedSession(transaction),row = before.recovery_history_reconnects.at(-1);
            const receipt = materializeHeldNormalAdmissionCommit(prepared.intent, row);
            append('held-normal-admitted', {commit: receipt});
            transaction.expected_session_digest = projectionDigest(expectedProjection(before,{
              recovery_history_reconnects: [...before.recovery_history_reconnects.slice(0, -1), {...row, admission: {...row.admission, commit: receipt}}]}));
            journal.close(); journal = captureHeldRecoveryHistory(sessionStore, consumer); current();
            const captureAdmission = (value, message, requestKey) => {
              const token = Object.freeze({});
              try {
                current();
                if (!validRecoveredOwnerAdmission(value) || normalNonces.size >= 1024 || normalNonces.has(value.nonce))
                  throw Error('gateway.normal-owner-nonce-unverified');
                // Precharge the request/root snapshot BEFORE the private owner
                // allocates it. Persistent nonces stay charged between requests.
                const reserved = operation.normal_request_retained_bytes() + 2 * Buffer.byteLength(JSON.stringify(message)) + 4096;
                normalNonces.add(value.nonce); normalRequestCaptures.set(token, reserved); normalRequestBytes += reserved;
                current();
                const verified = operation.verify_normal_request(value, message, requestKey, receipt);
                if (verified.retained_bytes > reserved) throw Error('gateway.normal-owner-request-byte-limit');
                const snapshot = digestValue(message), start = performance.now();
                let requestClosed = false;
                const release = () => {
                  requestClosed = true;
                  const held = normalRequestCaptures.get(token);
                  if (held !== undefined) {normalRequestBytes -= held; normalRequestCaptures.delete(token);}
                };
                return Object.freeze({retained_bytes: reserved, assert_current: () => {
                  current();
                  if (requestClosed || !normalRequestCaptures.has(token) || performance.now() - start >= 30000
                    || digestValue(message) !== snapshot) throw Error('gateway.normal-owner-request-stale');
                  return verified.assert_current();
                }, close: release});
              } catch (error) {
                observeCurrentFailure(error);
                const held = normalRequestCaptures.get(token);
                if (held !== undefined) {normalRequestBytes -= held; normalRequestCaptures.delete(token);}
                stopQuietly('stale-owner'); throw error;
              }
            };
            let capability;
            capability = Object.freeze({receipt, assert_current: () => {
              if (normalAdmission !== capability || !isNormalRecoveryAdmissionOwnedBy(capability, q, privateOwner))
                throw Error('gateway.normal-admission-stale');
              current();
              if(normalPreparation && operation.retire_normal_preparation(receipt)===true){
                normalPreparation=null;
                if(bindingCapture){ownedQuarantineBindings.delete(bindingCapture);bindingCapture=null;}
                // The SAME known normal admission has retired the private
                // owner's copies as well. Full receipts remain in the actual
                // durable journal, whose physical owner and expected-session
                // digest are checked on every request. Neither lifetime nor
                // resource limits are renewed by releasing these references.
                for(const key of ['capability','delivery_capability','acknowledgement_capability']) {
                  const obsolete=reconnectTransaction[key];
                  if(key==='capability')ownedHeldReconnectCommits.delete(obsolete);
                  else if(key==='delivery_capability')ownedHeldReconnectDeliveries.delete(obsolete);
                  else ownedHeldReconnectAcknowledgements.delete(obsolete);
                  reconnectTransaction[key]=null;
                }
                for(const key of ['intent','commit','delivery','acknowledgement'])reconnectTransaction[key]=null;
                ownedHeldAdoptions.delete(adoptionCapability);
                adoptionCapability=null;adoptionIntent=null;adoptionCommit=null;
                reconnectArtifactsRetired=true;
                current();
              }
              return true;
            }});
            normalAdmission = capability; ownedNormalAdmissions.set(capability, {quarantine: q, state: privateOwner,
              session: adoptionSession, capture_admission: captureAdmission});
            heldSessionControllers.get(adoptionSession).activate_normal(capability); adoptionPhase = 'admitted';
            ownedNormalPreparations.delete(prepared); ownedHeldAdoptions.delete(adoptionCapability);
            return capability;
          } catch (error) {stopQuietly('stale-owner'); throw error;}
        },
        assert_current:()=>{try{return current();}catch(error){stopQuietly('stale-owner');throw error;}},
        assert_controlled_client_configuration: (...args) => {
          if (args.length !== 1 || args[0] !== privateOwner || !isHeldQuarantinePrivateOwnedBy(privateOwner, q))
            throw Error('gateway.normal-client-owner-unverified');
          current();
          if (!requireModelEntryReceipt || !allowAcknowledgedPreparedPrompts || !conversationBindingGate)
            throw Error('gateway.normal-client-controls-unselected');
          return true;
        },
        open_normal_transport: (...args) => {
          if (args.length !== 1 || args[0] !== privateOwner || !normalAdmission
            || !isNormalRecoveryAdmissionOwnedBy(normalAdmission, q, privateOwner))
            throw Error('gateway.normal-transport-owner-unverified');
          if (normalTransportAttempted) throw Error('gateway.normal-transport-already-attempted');
          normalTransportAttempted = true; current();
          return connectGatewayRpcTransport({socket_path: listenPath, consumer_id: consumer,
            lane: 'interaction-bound', expected_backend_adapter_id: backendAdapter.adapter_id,
            connection_token: connectionToken, resume_token: privateOwner.resume_token(),
            last_acked_sequence: readExpectedSession(reconnectTransaction).acknowledged_through, request_aliases: []});
        },
        close:(...args)=>{if(args.length)throw Error('gateway.held-quarantine-input-invalid');return closeQuarantine('owner-close');},
        inspect:()=>freezeResult({quarantine_id:id,connection_epoch_digest:epoch,initialized,closed,reason, io_custody: adoptionPhase,
          last_guard_failure: lastGuardFailure,
          controller_close_reason: lastControllerClose,
          retained_bytes:journal.retained_bytes+(bindingCapture?.retained_bytes??0)+retainedReadBytes+batchBytes()+2*buffer.length+4096,
          normal_owner_retained_bytes: normalLedger && !closed ? reconnectTransaction.operation.normal_retained_bytes() : 0,
          normal_request_retained_bytes: normalRequestBytes,
          normal_nonce_retained_bytes: normalNonces.size * 128,
          normal_nonce_count: normalNonces.size,
          normal_preparation_retained_bytes:normalPreparation?4*Buffer.byteLength(JSON.stringify(normalPreparation.intent))+8192:0,
          normal_bootstrap_binding_retained_bytes:bindingCapture?.retained_bytes??0,
          obsolete_reconnect_receipts_retired:reconnectArtifactsRetired,
          maximum_retained_bytes:maxRetainedBytes,
          historical:true,admission:adoptionPhase === 'admitted' ? 'admitted' : 'held',authority_effect:'none'})});
      ownedQuarantines.set(q,api);
      rpc=createAppServerRpcClient({held_handoff_owner: q, transport:{input,output,failure,ready:Promise.resolve({}),
        close:()=>closeQuarantine('owner-close'),inspect:()=>({connected:!closed,closing:closed,failed:reason!==null})},request_timeout_ms:30000,max_notifications:1});
      return q;
    }catch(error){stopQuietly('protocol-failure');throw error;}
  }

  const api = Object.freeze({
    start,
    close,
    server,
    last_session_stop_reason: () => lastSessionStopReason,
    last_session_recovery_diagnostic: () => lastSessionRecoveryDiagnostic,
    ...(allowHeldQuarantine?{capture_held_recovery_history:(...args)=>{
      if(args.length || shuttingDown || quarantines.has('codex:human-chat'))throw Error('gateway.held-quarantine-reader-unavailable');
      return captureHeldRecoveryHistory(sessionStore,'codex:human-chat');},begin_held_recovery_quarantine:beginHeldQuarantine}:{}),
    ...(allowHeldQuarantine ? {owned_history_startup_state: () => {
      if (!started || shuttingDown || !isOpenDurableHistoryJournal(sessionStore)) throw Error('gateway.history-startup-unavailable');
      const original = sessionStore.getSession('codex:human-chat');
      return freezeResult({schema_version: 'are.owned-history-startup-state/v1',
        held_recovery_required: Boolean(original?.recovery_history_hold), authority_effect: 'none'});
    }} : {}),
    observationAddress: () => observationServer?.address() ?? null,
    noteManagedModelWireGuardHeartbeat: (receivedAtUnixMs = Date.now()) => {
      if (!managedModelWireGuardExpected || !Number.isSafeInteger(receivedAtUnixMs) || receivedAtUnixMs < 0) {
        throw new TypeError("A managed model-wire guard heartbeat requires an expected guard and valid time.");
      }
      modelWireGuardHeartbeatAt = receivedAtUnixMs;
    },
    observeAdapters: (observedAtUnixMs = Date.now(), providerLifetime = undefined, companion = undefined) => projectAdapterObservation({
      ...(companion === undefined ? {} : {managed_companion: companion}),
      ...(providerLifetime === undefined ? {} : {provider_lifetime: providerLifetime}),
      provider_handoff: readProviderHandoffObservation({factory: wrapperFactory, endpoint_inspector: providerInspector}),
      runtime_epoch_id: runtimeEpochId,
      backend_adapter_id: backendAdapter.adapter_id,
      codex_version: expectedCodexVersion ?? undefined,
      backend_capabilities: backendCapabilities,
      observed_at_unix_ms: observedAtUnixMs,
      started,
      turn_ingress_blocked_reason: turnIngressBlockedReason,
      managed_model_wire_guard_expected: managedModelWireGuardExpected,
      model_wire_guard_heartbeat_at_unix_ms: modelWireGuardHeartbeatAt,
      hosted_input_attestation_configured: hostedInputKey !== null,
      mcp_hook_relay_preflight_required: requireMcpHookRelay,
      hosted_effect_tool_enabled: allowHostedEffectTool,
      windows_backend_sandbox_attestation_configured: windowsBackendSandboxAttestation !== null,
      faulted_session_present: typeof sessionStore.hasFaultedSession === "function"
        ? sessionStore.hasFaultedSession() : null,
      incomplete_history_audit_present: typeof sessionStore.hasIncompleteHistoryAudit === "function"
        ? sessionStore.hasIncompleteHistoryAudit() : null,
      sessions: [...sessions.values()].map((session) => ({...session.observeAdapter(),
        host_observations: sessionStore.getSession(session.metadata.consumer_id)?.host_observations ?? []})),
    }),
    observeReasoningThreads: (observedAtUnixMs = Date.now(), page = {}) => {
      const storedSessions = sessionStore.inspect().sessions;
      const readContext = Object.freeze({}); // Same one-read identity across consumers; no TTL reuse.
      return projectGatewayThreadObservation({
        runtime_epoch_id: runtimeEpochId,
        observed_at_unix_ms: observedAtUnixMs,
        page_offset: page.page_offset ?? 0,
        expected_snapshot_digest: page.expected_snapshot_digest,
        unknown_dispatch_count: storedSessions.reduce((count, storedSession) => count
          + storedSession.requests.filter((request) => request.status === "outcome-unknown"
            && mutatesBackendThread(request.method)).length, 0),
        unknown_hosted_effect_dispatch_count: storedSessions.reduce((count, storedSession) => count
          + storedSession.requests.filter((request) => request.status === "outcome-unknown"
            && request.method === "cyberalchemy/hostedEffect/execute").length, 0),
        unknown_thread_creation_count: storedSessions.reduce((count, storedSession) => count
          + storedSession.requests.filter((request) => request.status === "outcome-unknown"
            && THREAD_CREATION_METHODS.has(request.method)).length, 0),
        accepted_unresolved_turn_count: storedSessions.reduce((count, storedSession) => count
          + storedSession.requests.filter((request) => request.status === "outcome-unknown"
            && request.method === "turn/start" && request.thread_ref
            && storedSession.host_observations.some((observation) => observation.kind === "turn-start-accepted"
              && observation.thread_ref === request.thread_ref
              && observation.request_key_digest === digestValue(request.request_key)
              && observation.request_digest === request.binding_digest)).length, 0),
        recovered_dispatch_count: storedSessions.reduce((count, storedSession) => count
          + storedSession.requests.filter((request) => request.status === "recovered").length, 0),
        sessions: [...sessions.values()].map((session) => {
          const stored = sessionStore.getSession(session.metadata.consumer_id);
          const recoveredByThread = new Map();
          const unknownHostedEffectsByThread = new Map();
          for (const request of stored?.requests ?? []) {
            if (request.status === "outcome-unknown"
              && request.method === "cyberalchemy/hostedEffect/execute" && request.thread_ref) {
              unknownHostedEffectsByThread.set(request.thread_ref,
                (unknownHostedEffectsByThread.get(request.thread_ref) ?? 0) + 1);
            }
            if (request.status !== "recovered" || !request.thread_ref) continue;
            recoveredByThread.set(request.thread_ref, (recoveredByThread.get(request.thread_ref) ?? 0) + 1);
          }
          return {consumer_id: session.metadata.consumer_id,
            threads: session.observeReasoningThreads(readContext).map((thread) => ({...thread,
              recovered_dispatch_count: recoveredByThread.get(thread.thread_ref) ?? 0,
              unknown_hosted_effect_dispatch_count: unknownHostedEffectsByThread.get(thread.thread_ref) ?? 0})),
            mcp_hook_relay_checks: session.observeMcpRelayChecks(),
            degraded_steer_thread_count: session.observeSteerContinuity(),
            host_observations: stored?.host_observations ?? []};
        }),
      });
    },
    observeDecisions: (observedAtUnixMs = Date.now()) => projectGatewayDecisionObservation({
      runtime_epoch_id: runtimeEpochId,
      observed_at_unix_ms: observedAtUnixMs,
      sessions: [...sessions.values()].map((session) => ({consumer_id: session.metadata.consumer_id, decisions: session.observeDecisions()})),
    }),
    inspect: () => {
      pruneExpirations();
      return freezeResult({
      schema_version: "are.codex-persistent-gateway-state/v1",
      runtime_epoch_id: runtimeEpochId,
      backend_adapter_id: backendAdapter.adapter_id,
      backend_capabilities: backendCapabilities,
      listen_path: listenPath,
      started,
      sessions: [...sessions.values()].map((session) => session.inspect()).sort((a, b) => a.consumer_id.localeCompare(b.consumer_id)),
      expired_sessions: [...expiredSessions.values()].map((entry) => entry.receipt).sort((a, b) => a.consumer_id.localeCompare(b.consumer_id)),
      durable_session_index: sessionStore.inspect(),
      authority_effect: "none",
      });
    },
  });
  if (allowHeldQuarantine || privateHistoryCommitObserver !== null) {
    const read = operation => {
      if (!started || shuttingDown || !isOpenDurableHistoryJournal(sessionStore))
        throw Error('gateway.private-root-journal-unavailable');
      const inputs = privateRootWriteOperationInputs(operation, api), session = sessions.get('codex:human-chat');
      const controller = privateRootSessionControllers.get(session), snapshot = sessionStore.getSession('codex:human-chat');
      if (!controller?.is_open() || controller.epoch() !== inputs.connection_epoch_digest
        || snapshot?.status !== 'active' || snapshot.resume_token_digest !== inputs.resume_token_digest)
        throw Error('gateway.private-root-journal-owner-stale');
      return snapshot;
    };
    privateRootJournalGateways.set(api, Object.freeze({read, append: (operation, kind, content) => {
      read(operation);
      const session = sessions.get('codex:human-chat'), held = heldSessionControllers.get(session);
      const result = held ? held.commit_owned_private_root_event(kind, content)
        : sessionStore.append({event_kind: kind, consumer_id: 'codex:human-chat', content});
      if (result?.ok !== true) throw Error('gateway.private-root-journal-append-uncertain');
      read(operation); return true;
    }}));
  }
  return api;
}
