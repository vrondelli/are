import {digestValue, fail, freezeResult, isRecord, nonEmptyString} from "./canonical.mjs";
import {plainOriginData} from './private-origin-association.mjs';
import {evaluateDualLaneContinuation, normalizeContinuationProposals, projectObjectiveFrontierForTurnStart} from "./continuation.mjs";
import {bindApprovalResponse, evaluateEffectRequest} from "./effect-boundary.mjs";
import {prepareHostedCommandExecution} from "./hosted-effect-execution.mjs";
import {createEvidenceLedger} from "./evidence-ledger.mjs";
import {evaluateTurnPreflight} from "./preflight.mjs";
import {createCodexModelEntryReceipt, verifyCodexModelEntryReceipt, codexModelEntryReceiptPhysicalBytes} from "./model-entry-receipt.mjs";
import {continuationDispatchReference, validContinuationDispatchReference, continuationHookBytesForReceipt,
  continuationHookBytesForReceiptBytes, preparedHookBytesForReceiptBytes} from './prepared-continuation-contract.mjs';
import {projectContinuationBinding} from '../../request-decision-router/index.mjs';
import {validCompletedObjectiveQuery, validOriginatingSourceContext, materializeCompletedObjectiveOrigin} from './completed-objective-origin.mjs';
import {createHash} from 'node:crypto';
import {validOptionalTransportPromptDigest} from './prepared-prompt-evidence.mjs';
import {validNativeAcknowledgement} from './native-acknowledgement-contract.mjs';
import {observeHistoricalLedgerPhysical} from './historical-ledger-physical.mjs';
import {projectPlanRequirementMessage, projectNativeContextMessage} from "./plan-requirement-projection.mjs";
import {projectPackedContextMessage} from './packed-context-message.mjs';
import {createCodexHostMethodPolicy} from "./host-method-policy.mjs";
import {evaluateSemanticCompletion} from "./semantic-completion.mjs";
import {emitCompletionImprovementSignals} from "./evolution-signals.mjs";
import {addIntentLifecycleContext, prepareCodexIntentLifecycle, continueCodexIntentLifecycle, INTENT_CONTEXT_KEY} from "./intent-lifecycle.mjs";
import {addObjectiveContext, createCodexObjectiveLifecycle, OBJECTIVE_CONTEXT_KEY} from "./objective-lifecycle.mjs";
import {createInteractionLearningLifecycle, addInteractionLearningContext, LEARNING_CONTEXT_KEY,
  LEARNING_PRECEDENCE_CONTEXT_KEY} from "./interaction-learning-lifecycle.mjs";
import {INTERACTION_HOST_CONTEXT_KEY} from "./interaction-host.mjs";
import {hostedRequirementSeed} from "./request-context.mjs";
import {readHostedContinuationInput, hasHostedContinuationHint, addHostedContinuationContext} from './hosted-continuation-input.mjs';
import {addContinuityContext, CONTINUITY_CONTEXT_KEY, materializeContinuityProjection} from "./continuity-renderer.mjs";
import {deriveReasoningReceiptConstraints} from "./reasoning-receipt-constraints.mjs";
import {
  acquireReasoningStateWriterLock,
  appendReasoningPlanContext,
  bindCacheTelemetryObservation,
  createReasoningStateLedger,
  createRequestSeriesHeader,
  getLatestReasoningPlanContext,
  materializeReasoningPlanContext,
  materializeContextBoundCacheAffinityProjection,
  materializeReasoningDispatch,
  recoverReasoningStateLedger,
  verifyReasoningDispatch,
  verifyReasoningStateFrontier,
  inspectReasoningStateFileOwner,
  activateReasoningStateFileOwner,
  inspectActiveReasoningStateFileOwner,
  listReasoningStateEpochs,
} from "../../reasoning-state-runtime/index.mjs";
import {composeReasoningEvolution} from "../../reasoning-policy-runtime/index.mjs";
import {isHeldControllerAdoptionForWrapper} from './gateway.mjs';
import {extractProviderCacheUsage} from "./cache-telemetry.mjs";
import {createCodexContextWindowTracker} from "./context-window-telemetry.mjs";
import {projectWrapperReasoningThreads} from "./thread-observation.mjs";
import {observeCodexSemanticCheckpoints} from './codex-semantic-observation.mjs';
import {observeMarkedTurnInHostHistory, verifyAcceptedTurnInHostHistory} from "./host-turn-reconciliation.mjs";
import {projectWrapperDecisionTrace} from "./decision-observation.mjs";
import {applyIntentControl, assessIntentRealization, materializeUserControlProfile, projectIntentInspection, verifyIntentContract} from "../../request-intent-runtime/index.mjs";
import {createNativeSemanticModulePort} from "../../module-port/native-semantic-adapter.mjs";
import {
  admitJsonRpcMessage,
  addContextFragment,
  denyApprovalResult,
  directiveNotification,
  continuityNotification,
  EFFECT_METHODS,
  EVIDENCE_METHODS,
  extractTurnIdentity,
  HOSTED_EFFECT_ASSESS,
  HOSTED_EFFECT_EXECUTE,
  jsonRpcError,
  PROTOCOL_VERSION,
  semanticNotification,
  successorNotification,
  TURN_COMPLETED,
  TURN_START,
  TURN_STARTED,
} from "./protocol.mjs";

const REGISTER_PLAN = "cyberalchemy/continuation/registerPlan";
const REGISTER_INTERACTION = "cyberalchemy/continuation/registerInteraction";
const INTENT_GET = "cyberalchemy/intent/get";
const INTENT_PROJECT = "cyberalchemy/intent/project";
const INTENT_CONTROL = "cyberalchemy/intent/control";
const FEEDBACK_SUBMIT = "cyberalchemy/learning/submitFeedback";
const FEEDBACK_APPLY = "cyberalchemy/learning/applyPendingFeedback";
const FEEDBACK_DISMISS = "cyberalchemy/learning/dismissPendingFeedback";
const FEEDBACK_PENDING_LIST = "cyberalchemy/learning/pendingFeedback/list";
const LEARNING_LESSONS_LIST = "cyberalchemy/learning/lessons/list";
const LEARNING_STATUS = "cyberalchemy/learning/status";
const TURN_STEER = "turn/steer";
const codexWrapperInstances = new WeakSet();
const wrapperHistoryCaptures=new WeakMap();
const wrapperNormalRecoveryOwners = new WeakMap();
export const isWrapperNormalRecoveryOwnedBy = (capability, wrapper) =>
  wrapperNormalRecoveryOwners.get(capability) === wrapper && codexWrapperInstances.has(wrapper);
export const isWrapperHistoryCaptureOwnedBy=(capture,wrapper)=>wrapperHistoryCaptures.has(capture)
  && wrapperHistoryCaptures.get(capture)===wrapper && codexWrapperInstances.has(wrapper);

export function isCodexAppServerWrapper(value) {
  return value !== null && typeof value === "object" && codexWrapperInstances.has(value);
}

function response(id, result) {
  return freezeResult({jsonrpc: PROTOCOL_VERSION, id, result});
}

function emptyActions() {
  return {to_server: [], to_client: []};
}

// Closed own-data queries only. Validate before older receipt validators read
// properties or canonicalize; getters/toJSON must not run at this boundary.
function historicalQueryData(value, completed = false) {
  try {
    const keys = ['thread_id', 'turn_id', 'request_binding_digest', 'prompt_sha256', 'receipt',
      ...(completed ? ['request_key'] : [])];
    let nodes = 0;
    const visit = (item, depth = 0) => {
      if (++nodes > 128) return false;
      if (typeof item === 'string') return Buffer.byteLength(item) <= 16384;
      if (item === null || typeof item === 'boolean') return true;
      if (typeof item === 'number') return Number.isFinite(item);
      if (depth > 3 || !item || typeof item !== 'object'
        || ![Object.prototype, null].includes(Object.getPrototypeOf(item))) return false;
      const names = Reflect.ownKeys(item);
      return names.length <= 32 && names.every(key => {
        if (typeof key !== 'string' || Buffer.byteLength(key) > 256) return false;
        const descriptor = Object.getOwnPropertyDescriptor(item, key);
        return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value') && visit(descriptor.value, depth + 1);
      });
    };
    if (!visit(value) || Reflect.ownKeys(value).sort().join(',') !== keys.sort().join(',')
      || Buffer.byteLength(JSON.stringify(value)) > 16384) return null;
    const {receipt, ...query} = value;
    const projected = {...query, request_key: completed ? query.request_key : 'historical-ledger-query'};
    return validCompletedObjectiveQuery(projected) ? {receipt, query} : null;
  } catch {return null;}
}

export function createCodexAppServerWrapper(options) {
  const continuationInputsByResult = new WeakMap();
  if (!isRecord(options)
    || !isRecord(options.loaded_profile)
    || !isRecord(options.decision_profile)) {
    throw new TypeError("A loaded repository profile and verified decision profile are required.");
  }
  if (options.allow_prepared_continuations !== undefined && typeof options.allow_prepared_continuations !== 'boolean'
    || options.allow_prepared_continuations === true && options.require_hosted_input_attestation !== true)
    throw TypeError('hosted-continuation.explicit-signed-mode-required');
  if (options.allow_acknowledged_prepared_prompts !== undefined && typeof options.allow_acknowledged_prepared_prompts !== 'boolean'
    || options.allow_acknowledged_prepared_prompts === true && options.require_hosted_input_attestation !== true)
    throw TypeError('prepared-prompt.explicit-signed-acknowledgement-mode-required');
  if (options.allow_lossless_symbol_dictionary !== undefined && typeof options.allow_lossless_symbol_dictionary !== 'boolean'
    || options.allow_lossless_symbol_dictionary === true && (options.allow_acknowledged_prepared_prompts !== true
      || options.loaded_profile.context_projection?.lossless_delivery_projection !== true
      || options.loaded_profile.context_projection?.native_context_chunks !== true))
    throw TypeError('prepared-prompt.explicit-symbol-dictionary-mode-required');
  if (options.allow_compact_delivery_evidence !== undefined && typeof options.allow_compact_delivery_evidence !== 'boolean'
    || options.allow_compact_delivery_evidence === true && options.allow_lossless_symbol_dictionary !== true)
    throw TypeError('prepared-prompt.explicit-compact-evidence-mode-required');
  const ordinaryCompact = options.allow_compact_ordinary_context === true;
  if (options.allow_compact_ordinary_context !== undefined && typeof options.allow_compact_ordinary_context !== 'boolean'
    || ordinaryCompact && (options.require_hosted_input_attestation !== true
      || options.loaded_profile.context_projection?.lossless_delivery_projection !== true
      || options.loaded_profile.context_projection?.native_context_chunks !== true
      || options.loaded_profile.protocol_binding?.observed_codex_version !== 'codex-cli 0.162.0-alpha.17.2'
      || options.loaded_profile.turn_bindings?.default?.consumer_ref !== 'codex:human-chat'
      || options.loaded_profile.turn_bindings?.default?.lane !== 'interaction-bound'
      || options.allow_prepared_continuations === true || options.allow_acknowledged_prepared_prompts === true
      || options.allow_lossless_symbol_dictionary === true || options.allow_compact_delivery_evidence === true))
    throw TypeError('ordinary-context.explicit-signed-compact-mode-required');
  // Reuse the existing delivery owners without granting any prepared/ACK method.
  const symbolDictionary = ordinaryCompact || options.allow_lossless_symbol_dictionary === true;
  const compactEvidence = ordinaryCompact || options.allow_compact_delivery_evidence === true;
  const ownerText = options.allow_owner_text_context === true;
  if (options.allow_owner_text_context !== undefined && typeof options.allow_owner_text_context !== 'boolean'
    || ownerText && (ordinaryCompact || options.require_hosted_input_attestation !== true
      || options.allow_prepared_continuations !== true || options.allow_acknowledged_prepared_prompts !== true
      || !symbolDictionary || !compactEvidence
      || options.loaded_profile.context_projection?.lossless_delivery_projection !== true
      || options.loaded_profile.context_projection?.native_context_chunks !== true
      || options.loaded_profile.protocol_binding?.observed_codex_version !== 'codex-cli 0.162.0-alpha.17.2'
      || options.loaded_profile.turn_bindings?.default?.consumer_ref !== 'codex:human-chat'
      || options.loaded_profile.turn_bindings?.default?.lane !== 'interaction-bound'))
    throw TypeError('prepared-prompt.explicit-owner-text-mode-required');
  const {sharedWrapperServerRequestPosture, ungovernedHostMethod} = createCodexHostMethodPolicy({
    observed_codex_version: options.loaded_profile.protocol_binding?.observed_codex_version,
  });
  if (options.loaded_profile.context_projection?.lossless_delivery_projection !== undefined
    && typeof options.loaded_profile.context_projection.lossless_delivery_projection !== 'boolean') {
    throw new TypeError('lossless_delivery_projection must be a boolean.');
  }
  if (options.allow_hosted_effect_tool !== undefined
    && typeof options.allow_hosted_effect_tool !== "boolean") {
    throw new TypeError("allow_hosted_effect_tool must be a boolean.");
  }
  const ledger = options.ledger ?? createEvidenceLedger({profile: options.loaded_profile.runtime_journal});
  const modulePort = Object.hasOwn(options, "module_port") ? options.module_port : createNativeSemanticModulePort();
  const contextModulePort = Object.hasOwn(options, "context_module_port") ? options.context_module_port : modulePort;
  const reasoningLedgerId = options.loaded_profile.reasoning_state?.ledger_id ?? `are-reasoning-state:${options.loaded_profile.profile_id}`;
  let reasoningRecovery = null;
  let reasoningLedger = options.reasoning_ledger ?? null;
  let reasoningWriterLock = null;
  let closed = false;
  let historicalCapture=null;
  let historicalCaptureFaulted = false;
  let normalRecoveryOwner = null;
  if (reasoningLedger === null && options.reasoning_sink) {
    reasoningLedger = createReasoningStateLedger({ledger_id: reasoningLedgerId, sink: options.reasoning_sink});
  }
  if (reasoningLedger === null && options.loaded_profile.reasoning_state?.storage_mode === "append-only-file-fsync") {
    if (options.loaded_profile.reasoning_state.single_writer === true) {
      const acquired = acquireReasoningStateWriterLock({
        path: options.loaded_profile.reasoning_state.log_path,
        owner_id: `${reasoningLedgerId}:${process.pid}`,
      });
      if (!acquired.ok) throw new TypeError(`Reasoning state writer lock failed: ${acquired.reason_codes.join(",")}`);
      reasoningWriterLock = acquired.lock;
    }
    const recovered = recoverReasoningStateLedger({
      path: options.loaded_profile.reasoning_state.log_path,
      ledger_id: reasoningLedgerId,
    });
    if (!recovered.ok) {
      reasoningWriterLock?.release();
      throw new TypeError(`Reasoning state recovery failed: ${recovered.reason_codes.join(",")}`);
    }
    reasoningLedger = recovered.ledger;
    reasoningRecovery = recovered.assessment;
  }
  if (reasoningLedger === null) reasoningLedger = createReasoningStateLedger({ledger_id: reasoningLedgerId});
  reasoningRecovery ??= reasoningLedger.inspect().recovery;
  if (reasoningRecovery) {
    ledger.record({
      event_kind: "reasoning-state-recovered",
      direction: "wrapper",
      method: "startup",
      reasoning_state_recovery_digest: reasoningRecovery.recovery_digest,
      recovered_checkpoint_digest: reasoningRecovery.recovered_checkpoint_digest,
      recovered_record_count: reasoningRecovery.record_count,
      authority_effect: "none",
    });
  }
  const pendingApprovals = new Map();
  // The gateway gives each consumer its own Reasoning State ledger. Recover only
  // the bounded, content-free observation facts; the public projection still
  // hashes the backend thread and never exposes a question or transcript.
  const recentDecisionEvents = reasoningLedger.snapshot()
    .filter((event) => event.event_kind === "decision-observation-recorded")
    .map((event) => event.content)
    .filter((content) => projectWrapperDecisionTrace([content]).length === 1)
    .slice(-128);
  let decisionObservationPersistenceFailure = null;
  function rememberDecision(decisionType, threadId, directive, event) {
    if (!nonEmptyString(threadId) || !Number.isSafeInteger(event?.sequence) || !nonEmptyString(event?.event_digest)) return;
    const observation = projectWrapperDecisionTrace([{
      decision_type: decisionType,
      thread_id: threadId,
      outcome: directive?.directive_kind ?? "unknown",
      decision_digest: directive?.decision_digest ?? digestValue(directive),
      evidence_event_digest: event.event_digest,
      event_sequence: event.sequence,
      observed_at_unix_ms: Date.now(),
      reason_codes: directive?.reason_codes ?? [],
    }])[0];
    if (!observation) return;
    const saved = checkpointBoundary({
      checkpoint_kind: "manual",
      event_kind: "decision-observation-recorded",
      content: observation,
      subject_digest: observation.decision_digest,
      consumer_ref: options.loaded_profile.turn_bindings.default.consumer_ref,
      request_ref: `decision-observation:${event.event_digest}`,
    });
    if (!saved.ok) decisionObservationPersistenceFailure = saved.reason_codes;
    recentDecisionEvents.push(observation);
    if (recentDecisionEvents.length > 128) recentDecisionEvents.shift();
  }
  const currentViews = new Map();
  const proposalsByThread = new Map();
  const completionByThread = new Map();
  const completionByTurn = new Map();
  const pendingTurnStates = new Map();
  const activeTurnStates = new Map();
  const hostedEffectAssessments = new Map();
  const pendingHostedCommands = new Map();
  const dispatchedHostedEffects = new Set();
  const boundRequestDigests = new Map();
  const recoveredActiveTurnKeys = new Set();
  const bindingStateDigests = new Map();
  const recoveredTerminalTurns = new Map();
  const pendingSteers = new Map();
  const degradedSteerThreads = new Set();
  const unresolvedSteerAdmissions = new Map();
  for (const event of reasoningLedger.snapshot()) {
    const content = event.content;
    if (!nonEmptyString(content?.request_digest) || !nonEmptyString(content?.thread_id)) continue;
    if (event.event_kind === "steer-admission-recorded") {
      unresolvedSteerAdmissions.set(content.request_digest, content.thread_id);
    } else if (["steer-accepted-recorded", "steer-rejected-recorded"].includes(event.event_kind)) {
      unresolvedSteerAdmissions.delete(content.request_digest);
    } else if (event.event_kind === "steer-continuity-degraded") {
      degradedSteerThreads.add(content.thread_id);
      unresolvedSteerAdmissions.delete(content.request_digest);
    }
  }
  for (const threadId of unresolvedSteerAdmissions.values()) degradedSteerThreads.add(threadId);
  const semanticCompletions = new Map();
  const evolutionSignalEmissions = new Map();
  const intentContractsByThread = new Map();
  const intentRealizationsByTurn = new Map();
  const completionFrontiers = new Map();
  const cacheAffinityByConsumer = new Map();
  const reasoningEpochByConsumer = new Map();
  const contextWindowTracker = createCodexContextWindowTracker();
  const internalRequests = new Set();
  let activeDecisionProfile = options.decision_profile;
  let internalSequence = 0;
  let objectiveLifecycle;
  try {
    objectiveLifecycle = createCodexObjectiveLifecycle({ledger: reasoningLedger, profile_id: options.loaded_profile.profile_id,
      configuration: options.loaded_profile.objective_resolution, provider: options.objective_provider,
      requirement_seed_provider: options.requirement_seed_provider, module_port: modulePort});
  } catch (error) { reasoningWriterLock?.release(); throw error; }
  const objectiveTurnsInFlight = new Set();
  const learningEnabled = options.loaded_profile.interaction_learning?.enabled === true;
  let learning;
  try { learning = createInteractionLearningLifecycle({ledger: reasoningLedger,
    configuration: options.loaded_profile.interaction_learning, input_provider: options.interaction_input_provider,
    evolution: options.interaction_evolution});
  } catch (error) {reasoningWriterLock?.release(); throw error;}
  if (options.expected_interaction_learning_mode !== undefined
    && (options.expected_interaction_learning_mode !== 'observe' || !learningEnabled
      || options.loaded_profile.interaction_learning.policy?.mode !== 'observe'
      || learning.inspect().mode !== 'observe')) {
    reasoningLedger.close?.(); reasoningWriterLock?.release();
    throw new TypeError('learning.owner-mode-conflict');
  }
  learning.reconcileEvolutionFeedback();

  for (const event of reasoningLedger.snapshot()) {
    const consumerRef = event.content?.consumer_ref;
    if (!nonEmptyString(consumerRef)) continue;
    if (event.event_kind === "dispatch-materialized") {
      const persisted = event.content?.cache_affinity_state;
      if (!isRecord(persisted?.projection) || !isRecord(persisted?.assessment) || !isRecord(persisted?.receipt)) continue;
      if (persisted.physical_wire_posture === 'unqualified-context-owner-metadata/v1') cacheAffinityByConsumer.delete(consumerRef);
      else cacheAffinityByConsumer.set(consumerRef, freezeResult({projection: persisted.projection, assessment: persisted.assessment, receipt: persisted.receipt, authority_effect: "none"}));
      if (typeof persisted.projection.wire_value !== "string") ledger.record({event_kind: "cache-affinity-recovery-miss", direction: "wrapper", method: "startup", reason_code: "cache.recovered-summary-is-not-full-projection"});
      const recoveredEpoch = isRecord(event.content.reasoning_epoch)
        ? event.content.reasoning_epoch
        : reasoningLedger.getEpoch?.(event.content.dispatch?.epoch_digest);
      if (isRecord(recoveredEpoch)) reasoningEpochByConsumer.set(consumerRef, recoveredEpoch);
    } else if (event.event_kind === "cache-telemetry-observed" && isRecord(event.content?.observation)) {
      const current = cacheAffinityByConsumer.get(consumerRef);
      if (current && event.content.observation.projection_digest === current.projection.projection_digest) {
        cacheAffinityByConsumer.set(consumerRef, freezeResult({...current, telemetry: event.content.observation, authority_effect: "none"}));
      }
    }
  }

  function turnKey(threadId, turnId) {
    return `${threadId}:${turnId}`;
  }

  function completionSurface(message) {
    const texts = [];
    const visit = (value) => {
      if (typeof value === "string") texts.push(value);
      else if (Array.isArray(value)) value.forEach(visit);
      else if (isRecord(value)) for (const [key, child] of Object.entries(value)) if (["text", "content", "output", "items"].includes(key)) visit(child);
    };
    visit(message?.params?.turn?.items ?? []);
    return texts.join("\n");
  }

  function completionFrontierKey(threadId, turnId) {
    return `codex-turn:${turnKey(threadId, turnId)}`;
  }

  for (const entry of reasoningLedger.frontiers()) {
    const persisted = entry.frontier.state;
    if (persisted?.schema_version !== "are.codex-completion-frontier-state/v1"
      || !nonEmptyString(persisted.thread_id)
      || !nonEmptyString(persisted.turn_id)
      || entry.frontier.frontier_key !== completionFrontierKey(persisted.thread_id, persisted.turn_id)) continue;
    const key = turnKey(persisted.thread_id, persisted.turn_id);
    completionFrontiers.set(key, entry);
    semanticCompletions.set(key, persisted.semantic_completion);
    if (persisted.evolution_signal_emission) evolutionSignalEmissions.set(key, persisted.evolution_signal_emission);
    if (persisted.intent_realization) intentRealizationsByTurn.set(key, persisted.intent_realization);
    completionByTurn.set(key, persisted.continuation_result);
    completionByThread.set(persisted.thread_id, {completion: persisted.completion, directive: persisted.continuation_result});
  }

  // The dispatch checkpoint alone cannot reconstruct the semantic inputs of a
  // host turn. Replay only separately checkpointed, explicit turn state; a
  // malformed binding is a recovery failure, not an invitation to re-dispatch.
  try {
    const recoveredBindings = new Map();
    // Intent belongs to the thread, not only its currently active turn. Replay
    // explicit prepared state and controls in journal order, including completed
    // and dispatch-pending turns. An older active binding must not overwrite a
    // newer user edit. A later unrelated checkpoint cannot commit a failed edit.
    const retainedIntentEvents = new Set();
    for (const checkpoint of reasoningLedger.checkpoints()) {
      if (!["manual", "before-model-request"].includes(checkpoint.checkpoint_kind)) continue;
      const epoch = reasoningLedger.getEpoch(checkpoint.epoch_digest);
      for (const eventDigest of epoch?.event_digests ?? []) {
        retainedIntentEvents.add(`${checkpoint.checkpoint_kind}:${checkpoint.subject_digest}:${eventDigest}`);
      }
    }
    for (const event of reasoningLedger.snapshot()) {
      const content = event.content;
      if (event.event_kind === "semantic-turn-state-prepared") {
        const state = content?.state;
        if (state?.schema_version !== "are.codex-semantic-turn-state/v1"
          || !Object.hasOwn(state, "rpc_id") || !nonEmptyString(state.thread_id)
          || !validOptionalTransportPromptDigest(state.transport_prompt_sha256)
          || !nonEmptyString(state.consumer_ref) || digestValue(state) !== content.state_digest) {
          throw new TypeError("semantic.turn-state-recovery-invalid");
        }
        const ownerState = state.context_delivery_binding?.schema_version === 'are.context-delivery-binding/v4';
        if (ownerState ? !ownerText || state.context_delivery_representation !== 'owner-text/v1'
          : Object.hasOwn(state, 'context_delivery_representation') || ownerText && state.context_delivery_binding)
          throw TypeError('semantic.context-delivery-selection-recovery-mismatch');
        if (state.hosted_continuation_reference !== undefined && (!validContinuationDispatchReference(state.hosted_continuation_reference)
          || state.hosted_continuation_reference.semantic_binding_digest !== projectContinuationBinding(state.request_context).binding_digest
          || state.hosted_continuation_reference.handoff_digest !== state.request_context.continuation_context.handoff.handoff_digest
          || !retainedIntentEvents.has(`before-model-request:${content.state_digest}:${event.event_digest}`)))
          throw TypeError('semantic.continuation-state-recovery-invalid');
        pendingTurnStates.set(String(state.rpc_id), freezeResult(state));
        if (state.intent_contract !== null && state.intent_contract !== undefined) {
          if (!verifyIntentContract(state.intent_contract).ok
            || state.intent_contract.intent_contract_digest !== state.intent_contract_digest
            || state.intent_contract.request_ref !== `codex-rpc:${state.rpc_id}`
            || !retainedIntentEvents.has(`before-model-request:${content.state_digest}:${event.event_digest}`)) {
            throw new TypeError("intent.contract-recovery-invalid");
          }
          intentContractsByThread.set(state.thread_id, state.intent_contract);
        }
      } else if (event.event_kind === "intent-contract-controlled"
        && (content?.schema_version !== undefined || content?.thread_id !== undefined)) {
        if (content?.schema_version !== "are.codex-intent-control-state/v1"
          || content.authority_effect !== "none" || !nonEmptyString(content.thread_id)
          || Object.keys(content).sort().join(",") !== "authority_effect,operation,receipt,schema_version,successor,thread_id") {
          throw new TypeError("intent.control-recovery-invalid");
        }
        const previous = intentContractsByThread.get(content.thread_id);
        const expected = applyIntentControl(previous, content.operation);
        if (!expected.ok || !verifyIntentContract(content.successor).ok
          || digestValue(expected.value) !== digestValue({successor: content.successor, receipt: content.receipt})
          || !retainedIntentEvents.has(`manual:${content.receipt?.control_receipt_digest}:${event.event_digest}`)) {
          throw new TypeError("intent.control-recovery-invalid");
        }
        intentContractsByThread.set(content.thread_id, freezeResult(content.successor));
      } else if (event.event_kind === "semantic-turn-state-bound") {
        const pending = pendingTurnStates.get(String(content?.rpc_id));
        if (!pending || pending.thread_id !== content.thread_id
          || !nonEmptyString(content.turn_id) || digestValue(pending) !== content.state_digest) {
          throw new TypeError("semantic.turn-binding-recovery-invalid");
        }
        pendingTurnStates.delete(String(content.rpc_id));
        const key = turnKey(content.thread_id, content.turn_id);
        activeTurnStates.set(key, freezeResult({...pending, turn_id: content.turn_id}));
        if (typeof pending.request_binding_digest === "string") {
          boundRequestDigests.set(key, pending.request_binding_digest);
        }
        recoveredBindings.set(key, event.event_digest);
        bindingStateDigests.set(key, content.state_digest);
      } else if (event.event_kind === "semantic-turn-start-rejected") {
        const pending = pendingTurnStates.get(String(content?.rpc_id));
        if (!pending || digestValue(pending) !== content.state_digest) {
          throw new TypeError("semantic.turn-rejection-recovery-invalid");
        }
        pendingTurnStates.delete(String(content.rpc_id));
      } else if (event.event_kind === "semantic-turn-recovery-terminal") {
        const key = turnKey(content?.thread_id, content?.turn_id);
        const state = activeTurnStates.get(key);
        if (!state || completionFrontiers.has(key)
          || !["completed", "interrupted", "failed"].includes(content?.host_status)
          || content.state_digest !== bindingStateDigests.get(key)
          || content.thread_ref !== `backend-thread:${digestValue(content.thread_id)}`
          || content.turn_ref !== digestValue(content.turn_id)
          || !/^[0-9a-f]{64}$/.test(content.host_observation_digest ?? "")
          || (content.host_observation_kind !== undefined
            && content.host_observation_kind !== "turn-marker-observed")
          || (content.host_observation_kind === "turn-marker-observed"
            && !/^[0-9a-f]{64}$/.test(state.request_binding_digest ?? ""))) {
          throw new TypeError("semantic.turn-terminal-recovery-invalid");
        }
        recoveredTerminalTurns.set(key, freezeResult({...state,
          recovery_terminal_status: content.host_status,
          recovery_host_observation_digest: content.host_observation_digest,
          recovery_semantic_receipt_digest: event.event_digest,
          recovery_terminal_event_sequence: event.sequence}));
        activeTurnStates.delete(key);
      }
    }
    for (const key of completionFrontiers.keys()) activeTurnStates.delete(key);
    for (const key of activeTurnStates.keys()) recoveredActiveTurnKeys.add(key);
    // The runtime journal is process-local. Rebuild its context-binding cut
    // from the verified Reasoning State binding, explicitly as a recovery
    // projection rather than a fresh observation of the host.
    for (const [key, state] of activeTurnStates) {
      const recorded = ledger.record({
        event_kind: "turn-state-bound", direction: "reasoning-state-recovery", method: TURN_START,
        rpc_id: state.rpc_id, thread_id: state.thread_id, turn_id: state.turn_id,
        context_epoch_id: state.context_epoch_id,
        context_envelope_digest: state.context_envelope_digest,
        decision_digest: state.preflight_decision_digest,
        binding_digest: recoveredBindings.get(key),
      });
      if (recorded.ok === false) throw new TypeError(`semantic.turn-binding-journal-recovery-failed:${recorded.reason_codes.join(",")}`);
    }
  } catch (error) {
    reasoningLedger.close();
    reasoningWriterLock?.release();
    throw error;
  }

  const recoveredPendingRpcIds = new Set(pendingTurnStates.keys());
  const recoveredSemanticStateDigests = new Set(reasoningLedger.snapshot()
    .filter(event => event.event_kind === 'semantic-turn-state-prepared').map(event => event.content?.state_digest));
  function exactPreparedCheckpoint(state, eventKind, subjectDigest) {
    const events = reasoningLedger.snapshot().filter(event => event.event_kind === eventKind
      && (eventKind === 'semantic-turn-state-prepared' ? event.content?.state_digest === subjectDigest
        : event.content?.resolution?.resolution_digest === subjectDigest));
    return events.length === 1 && reasoningLedger.checkpoints().some(checkpoint =>
      checkpoint.checkpoint_kind === (eventKind === 'semantic-turn-state-prepared' ? 'before-model-request' : 'manual')
      && checkpoint.subject_digest === subjectDigest
      && reasoningLedger.getEpoch(checkpoint.epoch_digest)?.event_digests.includes(events[0].event_digest));
  }
  function currentPreparedState({thread_id, request_binding_digest, prompt_sha256, receipt} = {}) {
    if (closed || !verifyCodexModelEntryReceipt(receipt, {request_binding_digest}) || receipt.source !== 'direct'
      || receipt.thread_ref !== `backend-thread:${digestValue(thread_id ?? null)}`) return null;
    const matches = [...pendingTurnStates.values()].filter(state => state.thread_id === thread_id
      && state.request_binding_digest === request_binding_digest);
    if (matches.length !== 1) return null;
    const state = matches[0];
    return !recoveredPendingRpcIds.has(String(state.rpc_id)) && state.transport_prompt_sha256 === prompt_sha256
      && /^[a-f0-9]{64}$/.test(prompt_sha256 ?? '') && digestValue(state) === receipt.semantic_state_digest
      && state.context_envelope_digest === receipt.context_envelope_digest && state.plan_context_digest === receipt.plan_context_digest
      && exactPreparedCheckpoint(state, 'semantic-turn-state-prepared', receipt.semantic_state_digest) ? state : null;
  }
  // A separate reader, never a pending-v1/v2 fallback. Receipt.semantic_state_digest
  // identifies the ORIGINAL state; the live state additionally has turn_id.
  function acknowledgedPreparedCheckpoint(expected = {}) {
    try {
      const {thread_id, native_turn_id, request_binding_digest, prompt_sha256, receipt, acknowledgement} = expected;
      if (closed || options.allow_acknowledged_prepared_prompts !== true || !validNativeAcknowledgement(acknowledgement)
        || acknowledgement.thread_id !== thread_id || acknowledgement.native_turn_id !== native_turn_id
        || acknowledgement.request_binding_digest !== request_binding_digest || acknowledgement.prompt_sha256 !== prompt_sha256
        || acknowledgement.acknowledgement_digest !== expected.acknowledgement_digest
        || acknowledgement.connection_epoch_digest !== expected.connection_epoch_digest
        || digestValue(acknowledgement.model_entry_receipt) !== digestValue(receipt)
        || recoveredSemanticStateDigests.has(receipt.semantic_state_digest)
        || objectiveTurnsInFlight.size || pendingApprovals.size || pendingSteers.size || unresolvedSteerAdmissions.size || degradedSteerThreads.size || internalRequests.size)
        return null;
      const key = turnKey(thread_id, native_turn_id), active = activeTurnStates.get(key);
      if (!active || recoveredActiveTurnKeys.has(key) || bindingStateDigests.get(key) !== receipt.semantic_state_digest
        || boundRequestDigests.get(key) !== request_binding_digest
        || [...pendingTurnStates.values()].some(state => state.thread_id === thread_id)
        || [...activeTurnStates.values()].filter(state => state.thread_id === thread_id).length !== 1
        || [...completionFrontiers.values()].some(entry => entry.frontier.state.thread_id === thread_id
          && entry.frontier.state.turn_id === native_turn_id)) return null;
      const rows = reasoningLedger.snapshot();
      const prepared = rows.filter(event => event.event_kind === 'semantic-turn-state-prepared'
        && event.content?.state_digest === receipt.semantic_state_digest);
      if (prepared.length !== 1) return null;
      const original = prepared[0].content.state, {turn_id: ignoredTurnId, ...liveOriginal} = active;
      if (original.hosted_input_verified !== true || original.thread_id !== thread_id
        || original.request_binding_digest !== request_binding_digest || original.transport_prompt_sha256 !== prompt_sha256
        || digestValue(original) !== receipt.semantic_state_digest || digestValue(liveOriginal) !== receipt.semantic_state_digest
        || original.context_envelope_digest !== receipt.context_envelope_digest || original.plan_context_digest !== receipt.plan_context_digest
        || original.route_decision.selected?.route_id !== receipt.route_id
        || original.route_decision.decision_digest !== receipt.route_decision_digest) return null;
      const checkpointed = (event, kind, subject, digest = null) => reasoningLedger.checkpoints().filter(cp => cp.checkpoint_kind === kind
        && cp.subject_digest === subject && (digest === null || cp.checkpoint_digest === digest)
        && reasoningLedger.getEpoch(cp.epoch_digest)?.event_digests.includes(event.event_digest));
      if (checkpointed(prepared[0], 'before-model-request', receipt.semantic_state_digest, receipt.reasoning_checkpoint_digest).length !== 1)
        return null;
      const bound = rows.filter(event => event.event_kind === 'semantic-turn-state-bound'
        && event.content?.state_digest === receipt.semantic_state_digest);
      if (bound.length !== 1 || bound[0].content.thread_id !== thread_id || bound[0].content.turn_id !== native_turn_id
        || bound[0].content.rpc_id !== original.rpc_id) return null;
      const checkpoints = checkpointed(bound[0], 'manual', digestValue(bound[0].content));
      if (checkpoints.length !== 1) return null;
      const objectives = rows.filter(event => event.event_kind === 'objective-transition-resolved'
        && event.content?.resolution?.resolution_digest === receipt.objective_resolution_digest);
      if (objectives.length !== 1 || !exactPreparedCheckpoint(original, 'objective-transition-resolved', receipt.objective_resolution_digest)) return null;
      const resolved = objectives[0].content.resolution.next_state;
      const current = objectiveLifecycle.inspect().filter(owner => owner.consumer_ref === resolved.consumer_ref && owner.scope_ref === resolved.scope_ref);
      if (current.length !== 1 || current[0].state_digest !== receipt.objective_state_digest
        || current[0].active_objective_id !== resolved.active_objective?.objective_id
        || current[0].requirement_continuity_digest !== receipt.requirement_continuity_digest
        || resolved.state_digest !== receipt.objective_state_digest
        || digestValue(resolved.active_objective?.objective_id) !== receipt.objective_id_digest) return null;
      return freezeResult({state: original, binding_checkpoint_digest: checkpoints[0].checkpoint_digest});
    } catch {return null;}
  }
  function preparedStateForQuery(expected) {
    return Object.hasOwn(expected ?? {}, 'native_turn_id') ? acknowledgedPreparedCheckpoint(expected)?.state ?? null : currentPreparedState(expected);
  }
  function actualContinuationReference(expected) {
    const state = preparedStateForQuery(expected), reference = state?.hosted_continuation_reference;
    if (!validContinuationDispatchReference(reference)) return null;
    try {
      if (projectContinuationBinding(state.request_context).binding_digest !== reference.semantic_binding_digest
        || state.route_decision?.continuation_resolution?.binding?.binding_digest !== reference.semantic_binding_digest
        || state.request_context.continuation_context.handoff.handoff_digest !== reference.handoff_digest) return null;
      const rows = reasoningLedger.snapshot().filter(event => event.event_kind === 'objective-transition-resolved'
        && event.content?.resolution?.resolution_digest === expected.receipt.objective_resolution_digest);
      if (rows.length !== 1 || !exactPreparedCheckpoint(state, 'objective-transition-resolved', expected.receipt.objective_resolution_digest)) return null;
      const admission = rows[0].content.continuation_admission;
      if (admission?.input_digest !== reference.input_digest || admission.semantic_binding_digest !== reference.semantic_binding_digest
        || admission.handoff_digest !== reference.handoff_digest || digestValue(admission.objective_id) !== expected.receipt.objective_id_digest) return null;
      return reference;
    } catch {return null;}
  }

  function completedObjectiveOrigin({receipt, ...expected} = {}) {
    try {
      if (closed || options.allow_prepared_continuations !== true || !validCompletedObjectiveQuery(expected)
        || objectiveTurnsInFlight.size > 0 || pendingApprovals.size > 0 || pendingSteers.size > 0 || unresolvedSteerAdmissions.size > 0
        || degradedSteerThreads.size > 0 || internalRequests.size > 0
        || !verifyCodexModelEntryReceipt(receipt, {request_binding_digest: expected.request_binding_digest}) || receipt.source !== 'direct'
        || receipt.thread_ref !== `backend-thread:${digestValue(expected.thread_id)}`
        || [...pendingTurnStates.values(), ...activeTurnStates.values()].some(state => state.thread_id === expected.thread_id)) return null;
      const rows = reasoningLedger.snapshot();
      const prepared = rows.filter(event => event.event_kind === 'semantic-turn-state-prepared'
        && event.content?.state_digest === receipt.semantic_state_digest);
      if (prepared.length !== 1 || recoveredSemanticStateDigests.has(receipt.semantic_state_digest)) return null;
      const state = prepared[0].content.state;
      if (digestValue(state) !== receipt.semantic_state_digest || state.thread_id !== expected.thread_id || state.hosted_input_verified !== true
        || state.request_binding_digest !== expected.request_binding_digest || state.transport_prompt_sha256 !== expected.prompt_sha256
        || state.hosted_continuation_reference || !validOriginatingSourceContext(state.request_context)
        || receipt.context_envelope_digest !== state.context_envelope_digest || receipt.plan_context_digest !== state.plan_context_digest
        || receipt.route_id !== state.route_decision.selected?.route_id || receipt.route_decision_digest !== state.route_decision.decision_digest
        || !reasoningLedger.checkpoints().some(cp => cp.checkpoint_digest === receipt.reasoning_checkpoint_digest
          && cp.checkpoint_kind === 'before-model-request' && cp.subject_digest === receipt.semantic_state_digest
          && reasoningLedger.getEpoch(cp.epoch_digest)?.event_digests.includes(prepared[0].event_digest))
        || !exactPreparedCheckpoint(state, 'semantic-turn-state-prepared', receipt.semantic_state_digest)) return null;
      const bound = rows.filter(event => event.event_kind === 'semantic-turn-state-bound'
        && event.content?.state_digest === receipt.semantic_state_digest && event.content.thread_id === expected.thread_id
        && event.content.turn_id === expected.turn_id && event.content.rpc_id === state.rpc_id);
      const checkpointed = (event, kind, subject) => reasoningLedger.checkpoints().some(cp => cp.checkpoint_kind === kind
        && cp.subject_digest === subject && reasoningLedger.getEpoch(cp.epoch_digest)?.event_digests.includes(event.event_digest));
      if (bound.length !== 1 || !checkpointed(bound[0], 'manual', digestValue(bound[0].content))) return null;
      const objectives = rows.filter(event => event.event_kind === 'objective-transition-resolved'
        && event.content?.resolution?.resolution_digest === receipt.objective_resolution_digest);
      if (objectives.length !== 1 || !exactPreparedCheckpoint(state, 'objective-transition-resolved', receipt.objective_resolution_digest)) return null;
      const nativeState = objectives[0].content.resolution.next_state, nativeId = nativeState.active_objective?.objective_id;
      const current = objectiveLifecycle.inspect().filter(owner => owner.consumer_ref === nativeState.consumer_ref && owner.scope_ref === nativeState.scope_ref);
      if (current.length !== 1 || current[0].state_digest !== receipt.objective_state_digest
        || current[0].active_objective_id !== nativeId || current[0].requirement_continuity_digest !== receipt.requirement_continuity_digest
        || nativeState.state_digest !== receipt.objective_state_digest || digestValue(nativeId) !== receipt.objective_id_digest) return null;
      const frontiers = [...completionFrontiers.values()].filter(entry => entry.frontier.state.thread_id === expected.thread_id);
      const frontier = frontiers.at(-1);
      if (!frontier || frontier.frontier.state.turn_id !== expected.turn_id || frontier.frontier.state.completion?.status !== 'completed'
        || frontier.frontier.context_envelope_digest !== state.context_envelope_digest
        || frontier.frontier.state.completion_message_digest !== frontier.frontier.subject_digest
        || !checkpointed(frontier.event, 'after-turn-completion', frontier.frontier.subject_digest)
        || !reasoningLedger.checkpoints().some(cp => cp.checkpoint_digest === frontier.checkpoint.checkpoint_digest)) return null;
      return materializeCompletedObjectiveOrigin({...expected, native_objective_id: nativeId, source_context: state.request_context,
        model_entry_receipt: receipt, completion_frontier_digest: frontier.frontier.frontier_digest,
        completion_checkpoint_digest: frontier.checkpoint.checkpoint_digest,
        completion_message_digest: frontier.frontier.state.completion_message_digest,
        decision_profile_digest: activeDecisionProfile.profile_digest});
    } catch {return null;}
  }

  // Separate historical joins: no current objective, latest frontier, pending
  // prompt fallback, restored live ACK, admission ticket or hold release. The
  // gateway must still verify request ownership/native history and currentness.
  function historicalTurnSource(expected) {
    const parsed = historicalQueryData(expected);
    if (closed || options.allow_prepared_continuations !== true || !parsed) return null;
    const {receipt, query} = parsed;
    if (!verifyCodexModelEntryReceipt(receipt, {request_binding_digest: query.request_binding_digest})
      || receipt.source !== 'direct' || receipt.thread_ref !== `backend-thread:${digestValue(query.thread_id)}`) return null;
    const rows = reasoningLedger.snapshot(), checkpoints = reasoningLedger.checkpoints();
    const joinedCheckpoint = (event, kind, subject, exactDigest = null) => {
      const matches = checkpoints.filter(cp => cp.checkpoint_kind === kind && cp.subject_digest === subject
        && cp.head_event_digest === event.event_digest
        && (exactDigest === null || cp.checkpoint_digest === exactDigest)
        && reasoningLedger.getEpoch(cp.epoch_digest)?.event_digests.includes(event.event_digest));
      return matches.length === 1 ? matches[0] : null;
    };
    const prepared = rows.filter(event => event.event_kind === 'semantic-turn-state-prepared'
      && event.content?.state_digest === receipt.semantic_state_digest);
    if (prepared.length !== 1) return null;
    const state = prepared[0].content.state;
    if (digestValue(state) !== receipt.semantic_state_digest || state.hosted_input_verified !== true
      || state.thread_id !== query.thread_id || state.request_binding_digest !== query.request_binding_digest
      || state.transport_prompt_sha256 !== query.prompt_sha256
      || state.context_envelope_digest !== receipt.context_envelope_digest || state.plan_context_digest !== receipt.plan_context_digest
      || state.route_decision?.selected?.route_id !== receipt.route_id || state.route_decision.decision_digest !== receipt.route_decision_digest)
      return null;
    const preparedCheckpoint = joinedCheckpoint(prepared[0], 'before-model-request', receipt.semantic_state_digest,
      receipt.reasoning_checkpoint_digest);
    const bound = rows.filter(event => event.event_kind === 'semantic-turn-state-bound'
      && event.content?.state_digest === receipt.semantic_state_digest);
    if (!preparedCheckpoint || bound.length !== 1 || bound[0].content.thread_id !== query.thread_id
      || bound[0].content.turn_id !== query.turn_id || bound[0].content.rpc_id !== state.rpc_id) return null;
    const bindingCheckpoint = joinedCheckpoint(bound[0], 'manual', digestValue(bound[0].content));
    const objectives = rows.filter(event => event.event_kind === 'objective-transition-resolved'
      && event.content?.resolution?.resolution_digest === receipt.objective_resolution_digest);
    if (!bindingCheckpoint || objectives.length !== 1) return null;
    const objective = objectives[0], nativeState = objective.content.resolution.next_state;
    const objectiveCheckpoint = joinedCheckpoint(objective, 'manual', receipt.objective_resolution_digest);
    if (!objectiveCheckpoint || !(objective.sequence < prepared[0].sequence && prepared[0].sequence < bound[0].sequence)
      || objective.content.thread_id !== query.thread_id || objective.content.consumer_ref !== state.consumer_ref
      || nativeState.consumer_ref !== state.consumer_ref || nativeState.state_digest !== receipt.objective_state_digest
      || digestValue(nativeState.active_objective?.objective_id) !== receipt.objective_id_digest
      || objective.content.requirement_continuity?.continuity_digest !== receipt.requirement_continuity_digest
      || !state.request_context?.evidence_refs?.includes(`objective-resolution:${receipt.objective_resolution_digest}`)) return null;
    const reference = state.hosted_continuation_reference ?? null;
    if (reference !== null) {
      if (!validContinuationDispatchReference(reference)
        || projectContinuationBinding(state.request_context).binding_digest !== reference.semantic_binding_digest
        || state.route_decision.continuation_resolution?.binding?.binding_digest !== reference.semantic_binding_digest
        || state.request_context.continuation_context?.handoff?.handoff_digest !== reference.handoff_digest) return null;
      const admission = objective.content.continuation_admission;
      if (admission?.input_digest !== reference.input_digest || admission.semantic_binding_digest !== reference.semantic_binding_digest
        || admission.handoff_digest !== reference.handoff_digest
        || digestValue(admission.objective_id) !== receipt.objective_id_digest) return null;
    } else if (Object.hasOwn(objective.content, 'continuation_admission')) return null;
    const material = {schema_version: 'are.codex-historical-turn-checkpoint/v1', ...query,
      model_entry_receipt_digest: receipt.receipt_digest, semantic_state_digest: receipt.semantic_state_digest,
      prepared_checkpoint_digest: preparedCheckpoint.checkpoint_digest, binding_checkpoint_digest: bindingCheckpoint.checkpoint_digest,
      objective_resolution_digest: receipt.objective_resolution_digest, objective_checkpoint_digest: objectiveCheckpoint.checkpoint_digest,
      objective_state_digest: receipt.objective_state_digest, native_objective_id: nativeState.active_objective.objective_id,
      requirement_continuity_digest: receipt.requirement_continuity_digest,
      decision_profile_digest: state.route_decision.decision_profile_digest, continuation_reference: reference,
      historical: true, authority_effect: 'none'};
    if (!/^[a-f0-9]{64}$/.test(material.decision_profile_digest ?? '')) return null;
    return {state, receipt, joinedCheckpoint, binding_sequence: bound[0].sequence,
      checkpoint: freezeResult({...material, checkpoint_digest: digestValue(material)})};
  }
  function historicalTurnCheckpoint(expected) {
    try {return historicalTurnSource(expected)?.checkpoint ?? null;} catch {return null;}
  }
  function historicalOwnedTurnCheckpoint(expected){
    try{
      if(closed || !plainOriginData(expected) || Object.keys(expected).sort().join(',')!=='receipt,request_binding_digest,thread_id,turn_id')return null;
      const original=reasoningLedger.snapshot().filter(e=>e.event_kind==='semantic-turn-state-prepared'
        && e.content?.state_digest===expected.receipt?.semantic_state_digest
        && e.content.state?.thread_id===expected.thread_id && e.content.state?.request_binding_digest===expected.request_binding_digest);
      if(original.length!==1)return null;
      // Derive only from the actual verified owner ledger, not uploaded hashes.
      return historicalTurnCheckpoint({...expected,prompt_sha256:original[0].content.state.transport_prompt_sha256});
    }catch{return null;}
  }
  function captureHistoricalRecovery(...args) {
    if(historicalCapture)wrapperHistoryCaptures.delete(historicalCapture);historicalCapture=null;
    const observe=()=>{
      if(closed || historicalCaptureFaulted || normalRecoveryOwner || !reasoningWriterLock || reasoningRecovery?.disposition!=='recovered')throw Error('history.wrapper-ledger-owner-unavailable');
      const owner=inspectReasoningStateFileOwner(reasoningLedger,reasoningWriterLock);
      if(owner.record_count!==reasoningRecovery.record_count || owner.sink_revision!==0 || owner.lock_revision!==0
        || !/^[a-f0-9]{64}$/.test(owner.recovered_loaded_digest ?? ''))
        throw Error('history.wrapper-ledger-evolved');
      const physical=observeHistoricalLedgerPhysical(owner);
      if(physical.file_digest!==reasoningRecovery.log_digest)throw Error('history.wrapper-ledger-recovery-drift');
      // The ACTUAL file owner has just checked the cold revision, exact loaded
      // collection identities/order, descriptors and immutable contents. Its
      // constructor digest covers ALL events/indexes/epochs/checkpoints/retained
      // checkpoints/frontiers/recovery, not only the former public digest lists.
      // Rebuilding those whole public snapshots at every fence copied the same
      // immutable event bodies repeatedly. Reuse only that independently checked
      // loaded identity; physical bytes above and wrapper state remain FRESH.
      // No owner/currentness/source assessment is memoized or skipped.
      const loaded={ledger:owner.recovered_loaded_digest,state:api.inspectState()};
      return {owner_digest:digestValue(owner),physical,loaded_digest:digestValue(loaded),recovery_digest:reasoningRecovery.recovery_digest};
    };
    let basis;
    try {
      if (args.length !== 0) throw Error('history.wrapper-ledger-input-refused');
      basis = freezeResult(observe());
    } catch (error) {historicalCaptureFaulted = true; throw error;}
    let capture;
    capture=Object.freeze({basis,retained_bytes:8192+2*Buffer.byteLength(JSON.stringify(basis))+2*basis.physical.file_bytes,assert_current:()=>{
      try{if(historicalCapture!==capture || !isWrapperHistoryCaptureOwnedBy(capture,api)
        || digestValue(observe())!==digestValue(basis))throw Error('history.wrapper-ledger-stale');return true;
      }catch(error){wrapperHistoryCaptures.delete(capture);
        // A superseded capability cannot fault the new generation. Actual
        // current-owner drift is absorbing; restoration needs a new wrapper.
        if(historicalCapture===capture){historicalCapture=null;historicalCaptureFaulted=true;}
        throw error;}}});
    historicalCapture=capture;wrapperHistoryCaptures.set(capture,api);capture.assert_current();return capture;
  }
  function prepareNormalRecoveryOwner(capture, adoption) {
    if (normalRecoveryOwner || capture !== historicalCapture || !isWrapperHistoryCaptureOwnedBy(capture, api)
      || !isHeldControllerAdoptionForWrapper(adoption, api)) throw Error('history.normal-owner-handoff-unverified');
    adoption.assert_current(); capture.assert_current();
    const fileOwner = activateReasoningStateFileOwner(reasoningLedger, reasoningWriterLock, capture.basis.owner_digest);
    let capability, faulted = false;
    const inspect = () => {
      if (closed || faulted || normalRecoveryOwner !== capability || !isWrapperNormalRecoveryOwnedBy(capability, api))
        throw Error('history.normal-owner-unavailable');
      try {
        const owner = inspectActiveReasoningStateFileOwner(fileOwner), physical = observeHistoricalLedgerPhysical(owner);
        if (physical.file_digest !== owner.current_log_digest
          || ['lock_digest', 'lock_identity_digest', 'parent_identity_digest', 'process_birth_ref']
            .some(key => physical[key] !== capture.basis.physical[key])) throw Error('history.normal-owner-physical-drift');
        return {owner, physical};
      } catch (error) {faulted = true; fileOwner.close(); wrapperNormalRecoveryOwners.delete(capability); throw error;}
    };
    capability = Object.freeze({assert_current: () => {inspect(); return true;},
      identity_digest: () => digestValue(inspect()),
      retained_bytes: () => 8192 + 2 * fileOwner.file_bytes(),
      close: () => {faulted = true; fileOwner.close(); wrapperNormalRecoveryOwners.delete(capability);}});
    normalRecoveryOwner = capability; wrapperNormalRecoveryOwners.set(capability, api);
    try {capability.assert_current();} catch (error) {normalRecoveryOwner = null; throw error;}
    wrapperHistoryCaptures.delete(capture); historicalCapture = null;
    return capability;
  }
  function historicalCompletedObjectiveCheckpoint(expected) {
    try {
      const parsed = historicalQueryData(expected, true);
      if (!parsed) return null;
      const {request_key, ...query} = parsed.query;
      const source = historicalTurnSource({...query, receipt: parsed.receipt});
      if (!source || source.checkpoint.continuation_reference !== null || !validOriginatingSourceContext(source.state.request_context)) return null;
      // Consult the owning ledger's exact per-turn frontier, not the wrapper's
      // latest per-thread projection or a caller-supplied completion tuple.
      const frontiers = reasoningLedger.frontiers().filter(entry => entry.frontier?.frontier_key === completionFrontierKey(query.thread_id, query.turn_id));
      if (frontiers.length !== 1) return null;
      const {frontier, event, checkpoint} = frontiers[0];
      if (!verifyReasoningStateFrontier(frontier).ok || frontier.state.schema_version !== 'are.codex-completion-frontier-state/v1'
        || frontier.state.thread_id !== query.thread_id || frontier.state.turn_id !== query.turn_id
        || frontier.state.completion?.status !== 'completed' || frontier.context_envelope_digest !== source.state.context_envelope_digest
        || frontier.prior_reasoning_epoch_digest !== source.state.reasoning_epoch_digest
        || frontier.state.completion_message_digest !== frontier.subject_digest
        || event.event_kind !== 'reasoning-frontier-sealed' || event.sequence <= source.binding_sequence
        || digestValue(event.content) !== digestValue(frontier)
        || !reasoningLedger.snapshot().some(row => row.event_digest === event.event_digest && digestValue(row) === digestValue(event))
        || !source.joinedCheckpoint(event, 'after-turn-completion', frontier.subject_digest, checkpoint.checkpoint_digest)) return null;
      const original = materializeCompletedObjectiveOrigin({...parsed.query, native_objective_id: source.checkpoint.native_objective_id,
        source_context: source.state.request_context, model_entry_receipt: source.receipt,
        completion_frontier_digest: frontier.frontier_digest, completion_checkpoint_digest: checkpoint.checkpoint_digest,
        completion_message_digest: frontier.state.completion_message_digest, decision_profile_digest: source.checkpoint.decision_profile_digest});
      const material = {schema_version: 'are.codex-historical-completed-objective-checkpoint/v1', ...parsed.query,
        turn_checkpoint_digest: source.checkpoint.checkpoint_digest, original_origin_digest: original.origin_digest,
        completion_frontier_digest: original.completion_frontier_digest, completion_checkpoint_digest: original.completion_checkpoint_digest,
        completion_message_digest: original.completion_message_digest, historical: true, authority_effect: 'none'};
      return freezeResult({...material, history_digest: digestValue(material)});
    } catch {return null;}
  }

  async function prepareThreadIntent(message, result, binding, requestContext = {}) {
    const input = {
      configuration: learningEnabled ? {...options.loaded_profile.intent_compilation, enabled: true} : options.loaded_profile.intent_compilation,
      objective_resolution: result.objective_lifecycle?.resolution,
      message, request_ref: `codex-rpc:${message.id}`,
      context_envelope_digest: result.context_envelope?.digest,
      reasoning_epoch_digest: reasoningEpochByConsumer.get(binding.view_key)?.epoch_digest ?? null,
      route_candidate: result.composition?.value?.route_decision?.selected?.route_id ?? null,
      source_refs: result.context_envelope?.value?.selected_dependencies?.map(entry => `${entry.dependency_id}:${entry.digest}`) ?? [],
      previous_contract: intentContractsByThread.get(message.params.threadId) ?? null,
      // Learning policy controls lesson recording/application, not interpreter
      // selection. Observe must not silently replace an explicit interpreter.
      intent_provider: guardedRequestProvider(requestContext,options.intent_provider),
      correction_provider: guardedRequestProvider(requestContext,options.correction_provider),
    };
    return result.hosted_continuation_reference
      ? continueCodexIntentLifecycle({...input, verified_continuation: continuationInputsByResult.get(result),
        continuation_binding_digest: result.hosted_continuation_reference.semantic_binding_digest})
      : prepareCodexIntentLifecycle(input);
  }

  function rememberTurnStart(message, result, reasoning, intentLifecycle = null, originalMessage = message,
    gatewayRequestBindingDigest = null, hostedInputVerified = false) {
    const threadId = message.params?.threadId;
    if (!nonEmptyString(threadId) || !Object.hasOwn(message, "id")) return fail("semantic-turn-state", ["semantic.turn-identity-missing"]);
    const routeDecision = result.composition?.value?.route_decision;
    if (!isRecord(result.request_context) || !isRecord(routeDecision) || !isRecord(result.context_envelope)) return fail("semantic-turn-state", ["semantic.turn-input-missing"]);
    let requestBindingDigest = digestValue({method: originalMessage.method,
      params: Object.hasOwn(originalMessage, "params") ? originalMessage.params : null});
    if (gatewayRequestBindingDigest !== null) {
      const marker = originalMessage.params?.clientUserMessageId;
      if (!/^are-gateway-client:[0-9a-f]{32}$/u.test(marker ?? "")
        || !/^[0-9a-f]{64}$/u.test(gatewayRequestBindingDigest)) {
        return fail("semantic-turn-state", ["semantic.gateway-request-binding-invalid"]);
      }
      const originalParams = {...originalMessage.params};
      delete originalParams.clientUserMessageId;
      const verifiedDigest = digestValue({method: originalMessage.method, params: originalParams});
      if (verifiedDigest !== gatewayRequestBindingDigest) {
        return fail("semantic-turn-state", ["semantic.gateway-request-binding-mismatch"]);
      }
      requestBindingDigest = verifiedDigest;
    }
    const originalInput = originalMessage.params?.input;
    const literalPrompt = Array.isArray(originalInput) && originalInput.length === 1
      && originalInput[0]?.type === 'text' && typeof originalInput[0].text === 'string' ? originalInput[0].text : null;
    const state = freezeResult({
      schema_version: "are.codex-semantic-turn-state/v1",
      // This is transport evidence, not the interpreted/trimmed objective.
      // Multi-part/audio/image prompts need their own qualified byte mapping.
      transport_prompt_sha256: literalPrompt === null ? null : createHash('sha256').update(literalPrompt,'utf8').digest('hex'),
      hosted_input_verified: hostedInputVerified === true,
      rpc_id: message.id,
      thread_id: threadId,
      request_binding_digest: requestBindingDigest,
      request_context: result.request_context,
      ...(result.hosted_continuation_reference ? {hosted_continuation_reference: result.hosted_continuation_reference} : {}),
      route_decision: routeDecision,
      context_envelope: result.context_envelope,
      context_epoch_id: result.context_envelope.value.context_epoch_id,
      context_envelope_digest: result.context_envelope.digest,
      preflight_decision_digest: result.directive.decision_digest,
      reasoning_epoch: reasoning.epoch,
      reasoning_epoch_id: reasoning.epoch.epoch_id,
      reasoning_epoch_digest: reasoning.epoch.epoch_digest,
      reasoning_evolution_disposition: reasoning.reasoning_evolution.disposition,
      reasoning_evolution_result_digest: reasoning.reasoning_evolution.result_digest,
      consumer_ref: reasoning.epoch.consumer_ref,
      reasoning_dispatch_digest: reasoning.dispatch.dispatch_digest,
      reasoning_checkpoint_digest: reasoning.checkpoint.checkpoint_digest,
      plan_context_digest: reasoning.plan_context_digest,
      ...(reasoning.context_delivery_binding ? {context_delivery_binding: reasoning.context_delivery_binding} : {}),
      ...(reasoning.context_delivery_evidence ? {context_delivery_evidence: reasoning.context_delivery_evidence} : {}),
      ...(ownerText ? {context_delivery_representation: 'owner-text/v1'} : {}),
      intent_contract: intentLifecycle?.intent_contract ?? null,
      intent_contract_digest: intentLifecycle?.intent_contract?.intent_contract_digest ?? null,
      intent_reflection_digest: intentLifecycle?.reflection?.reflection_digest ?? null,
      authority_effect: "none",
    });
    const stateDigest = digestValue(state);
    const saved = checkpointBoundary({checkpoint_kind: "before-model-request", event_kind: "semantic-turn-state-prepared",
      content: {state, state_digest: stateDigest}, subject_digest: stateDigest,
      consumer_ref: state.consumer_ref, request_ref: `semantic-turn:${String(state.rpc_id)}`});
    if (!saved.ok) return saved;
    pendingTurnStates.set(String(message.id), state);
    if (state.intent_contract) intentContractsByThread.set(threadId, state.intent_contract);
    return freezeResult({ok: true, state_digest: stateDigest, checkpoint_digest: saved.checkpoint.checkpoint_digest, authority_effect: "none"});
  }

  function checkpointBoundary({checkpoint_kind, event_kind, content, subject_digest, consumer_ref, request_ref, related_event_digests = []}) {
    const appended = reasoningLedger.append({event_kind, content});
    if (!appended.ok) return fail("reasoning-state", appended.reason_codes, appended.residue);
    const sealed = reasoningLedger.seal({
      event_digests: [...related_event_digests, appended.event.event_digest],
      consumer_ref,
      request_ref,
      frontier: {checkpoint_kind},
    });
    if (!sealed.ok) return fail("reasoning-state", sealed.reason_codes, sealed.residue);
    const checkpoint = reasoningLedger.checkpoint({checkpoint_kind, epoch: sealed.value, subject_digest});
    if (!checkpoint.ok) return fail("reasoning-state", checkpoint.reason_codes, checkpoint.residue);
    return freezeResult({ok: true, event: appended.event, epoch: sealed.value,
      checkpoint: checkpoint.value, authority_effect: "none"});
  }

  function reconcileRecoveredTerminalTurn({request, acceptance, marker_observation, response, thread_id, turn_id} = {}) {
    if (closed) return fail("recovery-terminal", ["reasoning.wrapper-closed"]);
    const marked = marker_observation !== undefined;
    const verified = marked ? observeMarkedTurnInHostHistory({request, response})
      : verifyAcceptedTurnInHostHistory({request, acceptance, response});
    if (!verified.ok) return fail("recovery-terminal", verified.reason_codes);
    const markerMaterial = isRecord(marker_observation) ? {...marker_observation} : null;
    if (markerMaterial) delete markerMaterial.observation_digest;
    if (marked && (!markerMaterial || marker_observation.kind !== "turn-marker-observed"
      || marker_observation.observation_digest !== digestValue(markerMaterial)
      || !/^[0-9a-f]{64}$/.test(marker_observation.history_response_digest ?? "")
      || ["thread_ref", "turn_ref", "request_key_digest", "request_digest",
        "client_message_id_digest", "turn_status"].some((field) =>
        marker_observation[field] !== verified.observation[field]))) {
      return fail("recovery-terminal", ["reasoning.recovery-marker-receipt-mismatch"]);
    }
    if ((!marked && request.status !== "complete")
      || !["completed", "interrupted", "failed"].includes(verified.observation.turn_status)) {
      return fail("recovery-terminal", ["reasoning.recovery-terminal-ineligible"]);
    }
    if (!nonEmptyString(thread_id) || !nonEmptyString(turn_id)
      || verified.observation.thread_ref !== `backend-thread:${digestValue(thread_id)}`
      || verified.observation.turn_ref !== digestValue(turn_id)) {
      return fail("recovery-terminal", ["reasoning.recovery-terminal-identity-mismatch"]);
    }
    const key = turnKey(thread_id, turn_id);
    if (marked && completionFrontiers.has(key)) {
      return boundRequestDigests.get(key) === request.binding_digest
        && completionFrontiers.get(key)?.frontier?.state?.completion?.status === verified.observation.turn_status
        ? freezeResult({ok: true, disposition: "already-completed",
          semantic_receipt_digest: completionFrontiers.get(key).frontier.frontier_digest,
          authority_effect: "none"})
        : fail("recovery-terminal", ["reasoning.recovery-marker-state-unbound"]);
    }
    const prior = recoveredTerminalTurns.get(key);
    if (prior) return prior.recovery_terminal_status === verified.observation.turn_status
      && prior.request_binding_digest === request.binding_digest
      ? freezeResult({ok: true, disposition: "already-reconciled",
        semantic_receipt_digest: prior.recovery_semantic_receipt_digest, authority_effect: "none"})
      : fail("recovery-terminal", ["reasoning.recovery-terminal-status-conflict"]);
    let state = activeTurnStates.get(key);
    if (marked) {
      if (state && state.request_binding_digest !== request.binding_digest) {
        return fail("recovery-terminal", ["reasoning.recovery-marker-state-mismatch"]);
      }
      if (!state) {
        const matches = [...pendingTurnStates.values()].filter((pending) =>
          pending.thread_id === thread_id && pending.request_binding_digest === request.binding_digest);
        if (matches.length !== 1) return fail("recovery-terminal", ["reasoning.recovery-marker-state-unbound"]);
        state = bindPendingTurn(matches[0].rpc_id, turn_id);
        if (!state) return fail("recovery-terminal", ["reasoning.recovery-marker-state-unbound"]);
        recoveredActiveTurnKeys.add(key);
      }
    }
    if (!state || !recoveredActiveTurnKeys.has(key)) return marked
      ? fail("recovery-terminal", ["reasoning.recovery-marker-state-unbound"])
      : freezeResult({ok: true, disposition: "not-recovered", authority_effect: "none"});
    if (state.request_binding_digest !== request.binding_digest) {
      return fail("recovery-terminal", ["reasoning.recovery-terminal-request-mismatch"]);
    }
    if (!bindingStateDigests.has(key)) return fail("recovery-terminal", ["reasoning.recovered-turn-unbound"]);
    const content = {thread_id, turn_id, thread_ref: verified.observation.thread_ref,
      turn_ref: verified.observation.turn_ref, state_digest: bindingStateDigests.get(key),
      host_status: verified.observation.turn_status,
      host_observation_digest: marked ? marker_observation.observation_digest
        : verified.observation.observation_digest, authority_effect: "none"};
    if (marked) content.host_observation_kind = "turn-marker-observed";
    const saved = checkpointBoundary({checkpoint_kind: "manual", event_kind: "semantic-turn-recovery-terminal",
      content, subject_digest: digestValue(content), consumer_ref: state.consumer_ref,
      request_ref: `recovery-terminal:${verified.observation.turn_ref}`});
    if (!saved.ok) return saved;
    recoveredTerminalTurns.set(key, freezeResult({...state,
      recovery_terminal_status: content.host_status,
      recovery_host_observation_digest: content.host_observation_digest,
      recovery_semantic_receipt_digest: saved.event.event_digest,
      recovery_terminal_event_sequence: saved.event.sequence}));
    activeTurnStates.delete(key);
    recoveredActiveTurnKeys.delete(key);
    ledger.record({event_kind: "recovered-turn-terminal-reconciled", direction: "gateway-host-history",
      method: "thread/read", thread_id, turn_id, host_status: content.host_status,
      host_observation_digest: content.host_observation_digest, authority_effect: "none"});
    return freezeResult({ok: true, disposition: "reconciled-terminal", host_status: content.host_status,
      checkpoint_digest: saved.checkpoint.checkpoint_digest,
      semantic_receipt_digest: saved.event.event_digest, authority_effect: "none"});
  }

  function prepareModelDispatch(message, result, binding, intentLifecycle = null) {
    if (ordinaryCompact && (binding.consumer_ref !== 'codex:human-chat' || binding.lane !== 'interaction-bound'))
      return fail('reasoning-dispatch', ['ordinary-context.consumer-not-selected']);
    const requestContext = result.request_context;
    const routeDecision = result.composition?.value?.route_decision;
    const envelope = result.context_envelope?.value;
    const packedDelivery = options.loaded_profile.context_projection?.lossless_delivery_projection === true;
    let contextDeliveryBinding = null, contextDeliveryEvidence = null;
    let planContextEvent = null;
    if (typeof options.plan_context_provider === "function") {
      const threadRef = message.params?.threadId;
      const previous = getLatestReasoningPlanContext(reasoningLedger, threadRef);
      let supplied;
      try {
        supplied = options.plan_context_provider({thread_ref: threadRef, previous_plan_context_digest: previous?.content.plan_context_digest ?? null, request_ref: requestContext?.request_id ?? String(message.id)});
      } catch {
        return fail("reasoning-dispatch", ["reasoning.plan-context-provider-failed"]);
      }
      if (!isRecord(supplied) || !isRecord(supplied.input) || !isRecord(supplied.source_digests)) {
        return fail("reasoning-dispatch", ["reasoning.plan-context-provider-invalid"]);
      }
      const validated = materializeReasoningPlanContext(supplied.input, {expected_thread_ref: threadRef, source_digests: supplied.source_digests});
      if (!validated.ok) return fail("reasoning-dispatch", validated.reason_codes);
      // Retain the validated owner declaration even when context admission
      // fails. A plan event is not a model epoch/checkpoint, dispatch or proof
      // of completion; those remain behind every unchanged admission guard.
      planContextEvent = appendReasoningPlanContext(reasoningLedger, supplied.input, {
        expected_thread_ref: threadRef,
        source_digests: supplied.source_digests,
      });
      if (!planContextEvent.ok) return fail("reasoning-dispatch", planContextEvent.reason_codes, planContextEvent.residue);
      if (planContextEvent.disposition !== 'duplicate') {
        const retainedEpoch = reasoningLedger.seal({event_digests: [planContextEvent.event.event_digest],
          consumer_ref: binding.view_key, request_ref: `retained-plan:${requestContext?.request_id ?? String(message.id)}`,
          frontier: {checkpoint_kind: 'manual'}});
        if (!retainedEpoch.ok) return fail('reasoning-state', retainedEpoch.reason_codes, retainedEpoch.residue);
        const retainedCheckpoint = reasoningLedger.checkpoint({checkpoint_kind: 'manual', epoch: retainedEpoch.value,
          subject_digest: planContextEvent.value.plan_context_digest});
        if (!retainedCheckpoint.ok) return fail('reasoning-state', retainedCheckpoint.reason_codes, retainedCheckpoint.residue);
      }
      const planBudget = Math.min(options.loaded_profile.context_projection?.max_inline_bytes ?? 32768, 32768);
      if (!packedDelivery && result.context_envelope.value.inline_bytes + Buffer.byteLength(JSON.stringify(validated.value), "utf8") > planBudget) {
        return fail("reasoning-dispatch", ["requirements.shared-context-budget-exceeded"], [{
          budget_bytes: planBudget, selected_inline_bytes: result.context_envelope.value.inline_bytes,
          plan_context_bytes: Buffer.byteLength(JSON.stringify(validated.value), "utf8"),
        }]);
      }
    }
    const requestEvent = reasoningLedger.append({
      event_kind: "request-interpreted",
      content: {
        request_id: requestContext?.request_id ?? String(message.id),
        thread_id: message.params?.threadId ?? null,
        request_context_digest: routeDecision?.request_context_digest ?? null,
        route_id: routeDecision?.selected?.route_id ?? null,
        route_decision_digest: routeDecision?.decision_digest ?? result.directive.decision_digest,
      },
      provenance_refs: requestContext?.evidence_refs ?? [],
    });
    if (!requestEvent.ok) return fail("reasoning-dispatch", requestEvent.reason_codes, requestEvent.residue);
    const contextEvent = reasoningLedger.append({
      event_kind: "context-projected",
      content: {
        context_epoch_id: envelope?.context_epoch_id ?? null,
        context_envelope_digest: result.context_envelope?.digest ?? null,
        selected_dependencies: envelope?.selected_dependencies ?? [],
        exclusions: envelope?.exclusions ?? [],
        contradictions: envelope?.contradictions ?? [],
        gaps: envelope?.gaps ?? [],
        residue: envelope?.residue ?? [],
        freshness_state: envelope?.freshness_state ?? null,
      },
    });
    if (!contextEvent.ok) return fail("reasoning-dispatch", contextEvent.reason_codes, contextEvent.residue);
    let intentEvent = null;
    if (intentLifecycle?.intent_contract) {
      intentEvent = reasoningLedger.append({
        event_kind: intentLifecycle.reflection ? "request-intent-corrected" : "request-intent-compiled",
        idempotency_key: `intent-contract:${intentLifecycle.intent_contract.intent_contract_digest}`,
        content: {
          intent_contract: intentLifecycle.intent_contract,
          reflection: intentLifecycle.reflection,
          inspection_projection_digest: intentLifecycle.inspection?.projection_digest ?? null,
        },
        provenance_refs: [`context-envelope:${result.context_envelope?.digest ?? "unknown"}`],
      });
      if (!intentEvent.ok) return fail("reasoning-dispatch", intentEvent.reason_codes, intentEvent.residue);
    }
    const currentReasoningEpoch = reasoningEpochByConsumer.get(binding.view_key) ?? null;
    const candidateEventDigests = [...new Set([
      ...(currentReasoningEpoch?.event_digests ?? []),
      requestEvent.event.event_digest,
      contextEvent.event.event_digest,
      ...(planContextEvent ? [planContextEvent.event.event_digest] : []),
      ...(result.objective_lifecycle?.event_digest ? [result.objective_lifecycle.event_digest] : []),
      ...(intentEvent ? [intentEvent.event.event_digest] : []),
    ])];
    const sealed = reasoningLedger.seal({
      event_digests: candidateEventDigests,
      consumer_ref: binding.view_key,
      request_ref: requestContext?.request_id ?? String(message.id),
      selected_dependencies: envelope?.selected_dependencies ?? [],
      context_envelope_digest: result.context_envelope?.digest ?? null,
      frontier: {kind: "model-request-ready", lane: binding.lane},
    });
    if (!sealed.ok) return fail("reasoning-dispatch", sealed.reason_codes, sealed.residue);
    const evolution = composeReasoningEvolution({
      ledger: reasoningLedger,
      profile: options.loaded_profile.reasoning_policy,
      current_epoch: currentReasoningEpoch,
      candidate_epoch: sealed.value,
      events: reasoningLedger.snapshot(),
      lane: binding.lane,
      refresh_assessment: result.refresh_assessment,
      exploration: message.params?._are?.reasoning?.exploration === true,
      branch_ref: message.params?._are?.reasoning?.branch_ref,
    });
    if (!evolution.ok) return fail("reasoning-evolution", evolution.reason_codes, evolution.residue);
    const selectedEpoch = evolution.epoch;
    const header = createRequestSeriesHeader(result.forwarded_message, options.request_series_header ?? {});
    if (header.ok === false) return fail("reasoning-dispatch", header.reason_codes, header.residue);
    const reusableItems = (envelope?.included_items ?? []).filter((item) => item.item_kind !== "request");
    const volatileItems = (envelope?.included_items ?? []).filter((item) => item.item_kind === "request");
    const selectedDependenciesDigest = digestValue(result.refresh_assessment?.value?.current_selected_dependencies ?? []);
    const cacheAffinity = materializeContextBoundCacheAffinityProjection({
      request_header: header,
      current_reusable_reasoning_state: {
        route_id: routeDecision?.selected?.route_id ?? null,
        capability_ref: routeDecision?.selected?.capability_ref ?? null,
        selected_dependencies_digest: selectedDependenciesDigest,
        plan_context: packedDelivery && planContextEvent ? {representation: 'context-delivery-reference/v1',
          plan_context_digest: planContextEvent.value.plan_context_digest} : planContextEvent?.value ?? null,
        selected_dependencies: (envelope?.selected_dependencies ?? []).filter((dependency) => !["request", "selection", "route"].includes(dependency.dependency_kind)),
        included_items: packedDelivery ? {representation: 'context-delivery-reference/v1',
          included_items_digest: digestValue(reusableItems)} : reusableItems,
        exclusions: envelope?.exclusions ?? [],
        contradictions: envelope?.contradictions ?? [],
        gaps: envelope?.gaps ?? [],
        residue: envelope?.residue ?? [],
        claim_ceiling: envelope?.claim_ceiling ?? null,
      },
      volatile_current_turn_suffix: {
        request_id: requestContext?.request_id ?? String(message.id),
        request_context_digest: routeDecision?.request_context_digest ?? null,
        decision_digest: routeDecision?.decision_digest ?? result.directive.decision_digest,
        view_id: result.directive.view_id,
        context_epoch_id: envelope?.context_epoch_id ?? null,
        context_envelope_digest: result.context_envelope?.digest ?? null,
        freshness_state: envelope?.freshness_state ?? null,
        refresh_disposition: result.refresh_assessment?.value?.disposition ?? null,
        request_items: packedDelivery ? {representation: 'context-delivery-reference/v1',
          included_items_digest: digestValue(volatileItems)} : volatileItems,
        intent_contract_digest: intentLifecycle?.intent_contract?.intent_contract_digest ?? null,
      },
      previous_projection: typeof cacheAffinityByConsumer.get(binding.view_key)?.projection?.wire_value === "string"
        ? cacheAffinityByConsumer.get(binding.view_key).projection : null,
      refresh_assessment: result.refresh_assessment,
    });
    if (!cacheAffinity.ok) return fail("reasoning-dispatch", cacheAffinity.reason_codes, cacheAffinity.residue);
    const {included_items: _items, ...fragmentHeader} = result.fragment;
    const wireFragment = packedDelivery ? {...fragmentHeader, schema_version: 'are.codex-context-fragment/v3'} : result.fragment;
    let forwardedMessage = addIntentLifecycleContext(addContextFragment(result.forwarded_message, wireFragment, cacheAffinity), intentLifecycle);
    if (planContextEvent && options.loaded_profile.context_projection?.shared_plan_requirement_projection === true) {
      try {forwardedMessage = projectPlanRequirementMessage(forwardedMessage, planContextEvent.value);}
      catch {return fail("reasoning-dispatch", ["model-entry.shared-requirement-projection-invalid"]);}
    }
    // Both packing refusal and the later complete-wire refusal happen after
    // the candidate epoch was sealed. Neither may strand its journal tail or
    // pretend preparation was an accepted/model-request checkpoint.
    const refusePreparedDispatch = (reasonCodes, residue) => {
      const content = {thread_id: message.params.threadId, request_ref: requestContext?.request_id ?? String(message.id),
        reason_codes: reasonCodes, disposition: 'prepared-not-dispatched-no-automatic-retry', authority_effect: 'none'};
      const retained = checkpointBoundary({checkpoint_kind: 'manual', event_kind: 'dispatch-preparation-refused',
        content, subject_digest: digestValue(content), consumer_ref: binding.view_key,
        request_ref: content.request_ref, related_event_digests: candidateEventDigests});
      if (!retained.ok) return fail('reasoning-dispatch', ['reasoning.dispatch-refusal-not-durable', ...retained.reason_codes],
        [{refusal_reason_codes: reasonCodes}, ...(retained.residue ?? [])]);
      return fail('reasoning-dispatch', reasonCodes, residue);
    };
    if (packedDelivery) {
      let projected;
      try {projected = projectPackedContextMessage(forwardedMessage, result.context_envelope,
        planContextEvent?.value ?? null, Math.min(options.loaded_profile.context_projection?.max_inline_bytes ?? 32768, 32768),
        {complete_wire_metadata: ordinaryCompact || !!result.hosted_continuation_reference || options.allow_acknowledged_prepared_prompts === true,
          symbol_dictionary: symbolDictionary,
          compact_evidence: compactEvidence, owner_text_delivery: ownerText});}
      catch {return fail('reasoning-dispatch', ['model-entry.context-delivery-invalid']);}
      if (!projected.ok) return refusePreparedDispatch(['requirements.shared-context-budget-exceeded'],
        [{projection_failure: projected.failure.reason_codes, ...projected.failure.residue?.[0]}]);
      forwardedMessage = projected.message;
      contextDeliveryBinding = projected.binding;
      contextDeliveryEvidence = projected.evidence ?? null;
    } else if (planContextEvent || intentLifecycle?.intent_contract || result.objective_lifecycle?.requirement_continuity || result.interaction_learning?.view || result.continuity_renderer?.projection || forwardedMessage.params.additionalContext?.[INTERACTION_HOST_CONTEXT_KEY]) {
      const budget = Math.min(options.loaded_profile.context_projection?.max_inline_bytes ?? 32768, 32768);
      // Charge additional semantic input against the existing selected-content
      // budget. Cache projections and envelope metadata repeat that content on
      // the wire and are not what max_inline_bytes measures.
      const extraBytes = [OBJECTIVE_CONTEXT_KEY, INTENT_CONTEXT_KEY, LEARNING_CONTEXT_KEY,
        LEARNING_PRECEDENCE_CONTEXT_KEY, INTERACTION_HOST_CONTEXT_KEY, CONTINUITY_CONTEXT_KEY].reduce((sum, key) =>
        sum + Buffer.byteLength(forwardedMessage.params.additionalContext[key]?.value ?? '', "utf8"), 0)
        + (planContextEvent ? Buffer.byteLength(JSON.stringify(planContextEvent.value), "utf8") : 0);
      const bytes = result.context_envelope.value.inline_bytes + extraBytes;
      if (!Number.isSafeInteger(budget) || budget < 1 || !Number.isSafeInteger(bytes) || bytes > budget) return fail("reasoning-dispatch", ["requirements.shared-context-budget-exceeded"], [{
        budget_bytes: budget, selected_inline_bytes: result.context_envelope.value.inline_bytes,
        additional_context_bytes: extraBytes,
      }]);
    }
    if (options.loaded_profile.context_projection?.native_context_chunks === true) {
      try {forwardedMessage = projectNativeContextMessage(forwardedMessage,
        {framing_schema: ownerText ? 'are.native-context-manifest/v3' : symbolDictionary ? 'are.native-context-manifest/v2' : 'are.native-context-chunk/v1'});}
      catch {return fail("reasoning-dispatch", ["model-entry.shared-requirement-projection-invalid"]);}
    }
    if (ordinaryCompact || result.hosted_continuation_reference || options.allow_acknowledged_prepared_prompts === true) {
      const budget = Math.min(options.loaded_profile.context_projection?.max_inline_bytes ?? 32768, 32768);
      const hookBytes = ordinaryCompact ? 0 : preparedHookBytesForReceiptBytes(codexModelEntryReceiptPhysicalBytes({thread_id: message.params.threadId,
        route_id: routeDecision.selected.route_id, plan_context_digest: planContextEvent?.value.plan_context_digest ?? null}),
      {continuation: !!result.hosted_continuation_reference, acknowledged: options.allow_acknowledged_prepared_prompts === true});
      const wireBytes = Buffer.byteLength(JSON.stringify(forwardedMessage), 'utf8');
      if (!Number.isSafeInteger(budget) || budget < 1 || wireBytes + hookBytes > budget) {
        const reason = ordinaryCompact ? 'ordinary-context.physical-wire-budget-exceeded'
          : 'hosted-continuation.physical-wire-budget-exceeded';
        return refusePreparedDispatch([reason], [{budget_bytes: budget,
          forwarded_json_bytes: wireBytes, hook_projection_bytes: hookBytes,
          native_context_entry_count: Object.keys(forwardedMessage.params.additionalContext ?? {}).length,
          native_context_entries: Object.entries(forwardedMessage.params.additionalContext ?? {}).slice(0, 16).map(([key, entry]) => ({
            key_digest: digestValue(key), value_bytes: Buffer.byteLength(entry.value ?? '', 'utf8')})),
          disposition: 'prepared-not-dispatched-no-automatic-retry'}]);
      }
    }
    const dispatch = materializeReasoningDispatch({epoch: selectedEpoch, message: forwardedMessage, request_header: header});
    if (!dispatch.ok) return fail("reasoning-dispatch", dispatch.reason_codes, dispatch.residue);
    const verified = verifyReasoningDispatch(dispatch.value, {epoch: selectedEpoch, message: forwardedMessage});
    if (!verified.ok) return fail("reasoning-dispatch", verified.reason_codes, [verified.verification]);
    const dispatchEvent = reasoningLedger.append({
      event_kind: "dispatch-materialized",
      content: {
        consumer_ref: binding.view_key,
        reasoning_epoch: selectedEpoch,
        reasoning_evolution: evolution.decision,
        reasoning_evolution_result_digest: evolution.result_digest,
        dispatch: dispatch.value,
        verification_digest: verified.value.verification_digest,
        cache_affinity_state: {
          ...((result.hosted_continuation_reference && packedDelivery) || compactEvidence
            ? {physical_wire_posture: 'unqualified-context-owner-metadata/v1'} : {}),
          projection: {
            schema_version: cacheAffinity.projection.schema_version,
            projection_digest: cacheAffinity.projection.projection_digest,
            stable_request_prefix: cacheAffinity.projection.stable_request_prefix,
            reusable_reasoning_digest: cacheAffinity.projection.reusable_reasoning_digest,
            exact_prefix_digest: cacheAffinity.projection.exact_prefix_digest,
            exact_reusable_prefix_bytes: cacheAffinity.projection.exact_reusable_prefix_bytes,
            estimated_reusable_tokens: cacheAffinity.projection.estimated_reusable_tokens,
          },
          assessment: cacheAffinity.assessment,
          receipt: cacheAffinity.receipt,
          authority_effect: "none",
        },
      },
      provenance_refs: [
        `reasoning-epoch:${selectedEpoch.epoch_digest}`,
        `context-envelope:${result.context_envelope?.digest ?? "unknown"}`,
      ],
    });
    if (!dispatchEvent.ok) return fail("reasoning-dispatch", dispatchEvent.reason_codes, dispatchEvent.residue);
    const checkpoint = reasoningLedger.checkpoint({checkpoint_kind: "before-model-request", epoch: selectedEpoch, subject_digest: dispatch.value.dispatch_digest});
    if (!checkpoint.ok) return fail("reasoning-dispatch", checkpoint.reason_codes, checkpoint.residue);
    if (learningEnabled) {
      const recorded = learning.dispatch(result.interaction_learning, dispatch.value.dispatch_digest, result.context_envelope.digest, intentLifecycle?.intent_contract);
      if (!recorded.ok) return fail("interaction-learning", recorded.reason_codes);
    }
    const physicalCacheUnqualified = !!result.hosted_continuation_reference && packedDelivery || compactEvidence;
    if (physicalCacheUnqualified) cacheAffinityByConsumer.delete(binding.view_key);
    else cacheAffinityByConsumer.set(binding.view_key, cacheAffinity);
    reasoningEpochByConsumer.set(binding.view_key, selectedEpoch);
    return freezeResult({
      ok: true,
      epoch: selectedEpoch,
      reasoning_evolution: evolution,
      dispatch: dispatch.value,
      verification: verified.value,
      checkpoint: checkpoint.value,
      plan_context_digest: planContextEvent?.value.plan_context_digest ?? null,
      ...(contextDeliveryBinding ? {context_delivery_binding: contextDeliveryBinding} : {}),
      ...(contextDeliveryEvidence ? {context_delivery_evidence: contextDeliveryEvidence} : {}),
      cache_affinity: cacheAffinity,
      physical_cache_prefix_posture: physicalCacheUnqualified ? 'unqualified-context-owner-metadata/v1' : 'legacy-projection',
      forwarded_message: forwardedMessage,
      authority_effect: "none",
    });
  }

  function bindPendingTurn(rpcId, turnId) {
    const pending = pendingTurnStates.get(String(rpcId));
    if (!pending || !nonEmptyString(turnId)) return null;
    const binding = {rpc_id: pending.rpc_id, thread_id: pending.thread_id, turn_id: turnId, state_digest: digestValue(pending)};
    const saved = checkpointBoundary({checkpoint_kind: "manual", event_kind: "semantic-turn-state-bound",
      content: binding, subject_digest: digestValue(binding), consumer_ref: pending.consumer_ref,
      request_ref: `semantic-turn-binding:${String(rpcId)}`});
    if (!saved.ok) throw new Error(`semantic.turn-binding-not-durable:${saved.reason_codes.join(",")}`);
    pendingTurnStates.delete(String(rpcId));
    const state = freezeResult({...pending, turn_id: turnId});
    const learningBinding = learning.bind(pending.rpc_id ?? rpcId, state.thread_id, turnId);
    if (!learningBinding.ok) ledger.record({event_kind: "interaction-learning-blocked", direction: "wrapper", reason_codes: learningBinding.reason_codes});
    const key = turnKey(state.thread_id, turnId);
    activeTurnStates.set(key, state);
    bindingStateDigests.set(key, binding.state_digest);
    if (typeof state.request_binding_digest === "string") {
      boundRequestDigests.set(key, state.request_binding_digest);
    }
    ledger.record({
      event_kind: "turn-state-bound",
      direction: "wrapper",
      method: TURN_START,
      rpc_id: rpcId,
      thread_id: state.thread_id,
      turn_id: turnId,
      context_epoch_id: state.context_epoch_id,
      context_envelope_digest: state.context_envelope_digest,
      decision_digest: state.preflight_decision_digest,
    });
    return state;
  }

  function recordCacheTelemetry(input = {}) {
    if (!nonEmptyString(input.consumer_ref)) return fail("cache-telemetry", ["cache-telemetry.consumer-ref-required"]);
    const current = cacheAffinityByConsumer.get(input.consumer_ref.trim());
    if (!current) return fail("cache-telemetry", ["cache-telemetry.current-projection-required"]);
    const observed = bindCacheTelemetryObservation({projection: current.projection, assessment: current.assessment, provider_usage: input.provider_usage ?? null});
    if (!observed.ok) return observed;
    const appended = reasoningLedger.append({
      event_kind: "cache-telemetry-observed",
      idempotency_key: `cache-telemetry:${observed.value.observation_digest}`,
      content: {consumer_ref: input.consumer_ref.trim(), observation: observed.value, authority_effect: "none"},
      provenance_refs: [
        `cache-affinity-projection:${current.projection.projection_digest}`,
        `context-bound-reuse-receipt:${current.receipt.receipt_digest}`,
      ],
    });
    if (!appended.ok) return fail("cache-telemetry", appended.reason_codes, appended.residue);
    const telemetryEpoch = reasoningLedger.seal({event_digests: [appended.event.event_digest], consumer_ref: input.consumer_ref.trim(), request_ref: `cache-telemetry:${observed.value.observation_digest}`, frontier: {kind: "cache-telemetry-observed"}});
    if (!telemetryEpoch.ok) return fail("cache-telemetry", telemetryEpoch.reason_codes, telemetryEpoch.residue);
    const telemetryCheckpoint = reasoningLedger.checkpoint({checkpoint_kind: "manual", epoch: telemetryEpoch.value, subject_digest: observed.value.observation_digest});
    if (!telemetryCheckpoint.ok) return fail("cache-telemetry", telemetryCheckpoint.reason_codes, telemetryCheckpoint.residue);
    cacheAffinityByConsumer.set(input.consumer_ref.trim(), freezeResult({...current, telemetry: observed.value, authority_effect: "none"}));
    ledger.record({
      event_kind: "cache-telemetry-observed",
      direction: "wrapper",
      cache_affinity_projection_digest: current.projection.projection_digest,
      cache_affinity_assessment_digest: current.assessment.assessment_digest,
      context_bound_reuse_receipt_digest: current.receipt.receipt_digest,
      cache_telemetry_observation_digest: observed.value.observation_digest,
      cache_hit_posture: observed.value.cache_hit_posture,
      observed_input_tokens: observed.value.observed_input_tokens,
      observed_cached_input_tokens: observed.value.observed_cached_input_tokens,
      observed_token_savings: observed.value.observed_token_savings,
      observed_time_savings_ms: observed.value.observed_time_savings_ms,
    });
    return freezeResult({ok: true, disposition: observed.value.cache_hit_posture, observation: observed.value, authority_effect: "none"});
  }

  function prepareForEviction(input = {}) {
    const blockers = [];
    if (pendingApprovals.size > 0) blockers.push("session.pending-approval");
    if (pendingTurnStates.size > 0) blockers.push("session.pending-turn-start");
    if (activeTurnStates.size > 0) blockers.push("session.active-turn");
    if (pendingSteers.size > 0) blockers.push("session.pending-steer");
    if (degradedSteerThreads.size > 0) blockers.push("session.steer-continuity-degraded");
    if (internalRequests.size > 0) blockers.push("session.pending-internal-request");
    if (blockers.length > 0) return fail("session-eviction", blockers);
    const reason = nonEmptyString(input.reason) ? input.reason.trim() : "session-lifecycle-expiry";
    const material = freezeResult({schema_version: "are.codex-session-eviction-preparation/v1", reason, consumer_id: input.consumer_id ?? null, lane: input.lane ?? null, authority_effect: "none"});
    const checkpoint = checkpointBoundary({
      checkpoint_kind: "manual",
      event_kind: "session-eviction-prepared",
      content: material,
      subject_digest: digestValue(material),
      consumer_ref: input.consumer_id ?? "codex-session",
      request_ref: `session-eviction:${reason}`,
    });
    if (!checkpoint.ok) return checkpoint;
    return freezeResult({ok: true, disposition: "checkpointed-for-eviction", reason, preparation_digest: digestValue(material), epoch_id: checkpoint.epoch.epoch_id, epoch_digest: checkpoint.epoch.epoch_digest, checkpoint_digest: checkpoint.checkpoint.checkpoint_digest, authority_effect: "none"});
  }

  function bindTurnResponse(message) {
    const turnId = message.result?.turn?.id;
    const pending = pendingTurnStates.get(String(message.id));
    if (!pending) return null;
    if (!nonEmptyString(turnId) && Object.hasOwn(message, "error")) {
      const rejection = {rpc_id: pending.rpc_id, state_digest: digestValue(pending), response_digest: digestValue(message)};
      const saved = checkpointBoundary({checkpoint_kind: "manual", event_kind: "semantic-turn-start-rejected",
        content: rejection, subject_digest: digestValue(rejection), consumer_ref: pending.consumer_ref,
        request_ref: `semantic-turn-rejection:${String(message.id)}`});
      if (!saved.ok) throw new Error(`semantic.turn-rejection-not-durable:${saved.reason_codes.join(",")}`);
      pendingTurnStates.delete(String(message.id));
      return null;
    }
    if (!nonEmptyString(turnId)) throw new Error("semantic.turn-response-unbound");
    return bindPendingTurn(message.id, turnId);
  }

  function bindTurnStarted(message) {
    const identity = extractTurnIdentity(message);
    if (!nonEmptyString(identity.thread_id) || !nonEmptyString(identity.turn_id)) return null;
    const matches = [...pendingTurnStates.values()].filter((state) => state.thread_id === identity.thread_id);
    if (matches.length !== 1) return null;
    return bindPendingTurn(matches[0].rpc_id, identity.turn_id);
  }

  function threadProposals(threadId) {
    if (!proposalsByThread.has(threadId)) proposalsByThread.set(threadId, {plan_bound: [], interaction_bound: []});
    return proposalsByThread.get(threadId);
  }

  function resolveTurnBinding(message, override = null) {
    const bindings = options.loaded_profile.turn_bindings ?? {};
    const params = message.params ?? {};
    const explicit = override
      ?? bindings.by_client_message_id?.[params.clientUserMessageId]
      ?? bindings.by_thread_id?.[params.threadId]
      ?? bindings.default;
    if (!isRecord(explicit)) return null;
    const viewKey = explicit.consumer_ref ?? `${explicit.lane}:${params.threadId}`;
    const predecessorState = currentViews.get(viewKey) ?? null;
    return {
      ...explicit,
      view_key: viewKey,
      predecessor_view: predecessorState?.view ?? null,
    };
  }

  async function loadCurrentSources() {
    if (typeof options.context_source_provider !== "function") {
      return {ok: true, decision_profile: activeDecisionProfile, definition_catalog: options.definition_catalog, ontology_snapshot: options.ontology_snapshot, instructions: options.instructions ?? [], supplemental_context_items: options.supplemental_context_items ?? [], source_snapshot: options.source_snapshot ?? [], authority_effect: "none"};
    }
    const current = await options.context_source_provider();
    if (!isRecord(current) || current.ok !== true) return current ?? fail("context-source-refresh", ["context.source-provider-failed"]);
    activeDecisionProfile = current.decision_profile;
    return current;
  }

  function assertRequestOwner(context) { context.assert_recovered_owner_current?.(); }
  async function guardedRequestWork(context,work) {
    assertRequestOwner(context);const value=await work();assertRequestOwner(context);return value;
  }
  function guardedRequestProvider(context,provider) {
    return typeof provider==='function'?(...args)=>guardedRequestWork(context,()=>provider(...args)):provider;
  }
  async function preflight(message, bindingOverride = null, requestContext = {}) {
    assertRequestOwner(requestContext);
    if (ordinaryCompact && requestContext.hosted_input_verified !== true)
      return fail('preflight',['ordinary-context.hosted-input-unverified']);
    let binding = resolveTurnBinding(message, bindingOverride);
    if (!binding) return fail("preflight", ["preflight.turn-binding-unresolved"]);
    const nativeBinding = binding;
    let hostedContinuation = null, continuationTicket = null, continuationReference = null;
    let selectedSources = null;
    const hint = message.params?.additionalContext?.['cyberalchemy.request-context'];
    if (hint !== undefined) {
      // Refresh the profile before validating a retained handoff. In particular,
      // never let stale semantics mutate learning/objective/requirements state.
      const current = await guardedRequestWork(requestContext,()=>loadCurrentSources());
      if (!current?.ok) return fail('context-source-refresh', current?.reason_codes ?? ['context.source-refresh-failed']);
      const continuation = readHostedContinuationInput(message,
        requestContext.hosted_input_verified, current.decision_profile, modulePort);
      if (!continuation.ok) return continuation;
      if (continuation.value !== null) {
        // C4b checks the real native owner without advancing its state. The
        // opaque ticket is consumed only after C4c joins prepared callback and
        // native acceptance; no fabricated objective or alias can release it.
        const objectiveCheck = objectiveLifecycle.validate_continuation(message, binding, continuation.value);
        if (!objectiveCheck.ok) return fail('hosted-continuation-input', objectiveCheck.reason_codes);
        if (options.allow_prepared_continuations !== true)
          return fail('hosted-continuation-input', ['hosted-continuation.objective-and-settlement-join-required']);
        hostedContinuation = continuation.value; continuationTicket = objectiveCheck;
        if (binding.approval_context !== undefined || binding.continuation_context !== undefined
          && digestValue(binding.continuation_context) !== digestValue(hostedContinuation.request.continuation_context))
          return fail('hosted-continuation-input', ['hosted-continuation.semantic-binding-conflict']);
        continuationReference = continuationDispatchReference(hostedContinuation.packet,
          hostedContinuation.route.continuation_resolution.binding.binding_digest);
        binding = {...binding, session_id: hostedContinuation.packet.cli_session_id, request_id: hostedContinuation.packet.reply_request_id,
          continuation_context: hostedContinuation.request.continuation_context, objective_kind: null,
          requested_effects: [], target_refs: [], constraints: [],
          context_constraints: nativeBinding.context_constraints ?? nativeBinding.constraints};
      }
    }
    const interaction = learning.prepare(message, {allow_feedback:
      hostedContinuation === null && (options.require_hosted_input_attestation !== true || requestContext.hosted_input_verified === true)});
    if (!interaction.ok) return fail("interaction-learning", interaction.reason_codes);
    const hostReferenceContext = message.params?.additionalContext?.[INTERACTION_HOST_CONTEXT_KEY];
    const selectedInteractionContext = [
      ...(interaction.view ? [{source_ref: `interaction-view:${interaction.view.record_digest}`, content: JSON.stringify(interaction.view)}] : []),
      ...(typeof hostReferenceContext?.value === 'string' ? [{source_ref: `host-reference-data:${digestValue(hostReferenceContext.value)}`, content: hostReferenceContext.value}] : []),
    ];
    const requirementSeed = hostedRequirementSeed(message, requestContext.hosted_input_verified === true);
    if (!requirementSeed.ok) return requirementSeed;
    if (requirementSeed.value !== null
      && options.loaded_profile.objective_resolution?.requirement_tracking !== true) {
      return fail("objective-resolution", ["requirements.tracking-not-configured"]);
    }
    const sourceLoader = async () => {
      selectedSources = await guardedRequestWork(requestContext,()=>loadCurrentSources());
      return selectedSources;
    };
    const objective = hostedContinuation
      ? await objectiveLifecycle.prepare_continuation(message, nativeBinding, continuationTicket, sourceLoader, selectedInteractionContext,()=>assertRequestOwner(requestContext))
      : await objectiveLifecycle.prepare(message, binding, sourceLoader, selectedInteractionContext, requirementSeed.value,()=>assertRequestOwner(requestContext));
    assertRequestOwner(requestContext);
    if (!objective.ok) return freezeResult({ok: false, stage: "objective-resolution", ...objective, authority_effect: "none"});
    let continuity = freezeResult({ok: true, disposition: "disabled", projection: null, authority_effect: "none"});
    if (options.loaded_profile.continuity_renderer?.enabled === true) {
      if (typeof options.continuity_binding_provider !== "function") return fail("continuity-renderer", ["continuity.engine-binding-provider-required"]);
      let engineBinding;
      try {
        engineBinding = await guardedRequestWork(requestContext,()=>options.continuity_binding_provider(freezeResult({message, turn_binding: binding, objective_resolution: objective.resolution, authority_effect: "none"})));
      } catch {
        return fail("continuity-renderer", ["continuity.engine-binding-provider-failed"]);
      }
      continuity = materializeContinuityProjection({configuration: options.loaded_profile.continuity_renderer, resolution: objective.resolution, engine_binding: engineBinding});
      if (!continuity.ok) return continuity;
    }
    if (objective.resolution) ledger.record({event_kind: "objective-transition-resolved", direction: "wrapper", method: TURN_START,
      rpc_id: message.id, thread_id: message.params.threadId, objective_resolution_digest: objective.resolution.resolution_digest,
      objective_state_digest: objective.resolution.next_state.state_digest, objective_transition: objective.resolution.transition});
    if (continuity.projection) ledger.record({event_kind: "continuity-rendered", direction: "wrapper", method: TURN_START,
      rpc_id: message.id, thread_id: message.params.threadId, projection_digest: continuity.projection.projection_digest,
      objective_resolution_digest: continuity.projection.objective_resolution_digest, objective_transition: continuity.projection.transition,
      renderer: continuity.projection.renderer, authority_effect: "none"});
    const previousState = currentViews.get(binding.view_key) ?? null;
    assertRequestOwner(requestContext);
    const current = selectedSources ?? await guardedRequestWork(requestContext,()=>loadCurrentSources());
    if (!current?.ok) return fail("context-source-refresh", current?.reason_codes ?? ["context.source-refresh-failed"], current?.residue ?? []);
    let contextMessage = addContinuityContext(addInteractionLearningContext(addObjectiveContext(message, objective), interaction), continuity);
    if (hostedContinuation) contextMessage = addHostedContinuationContext(contextMessage, hostedContinuation);
    const result = {...evaluateTurnPreflight({
      message: contextMessage,
      objective_resolution: objective.resolution,
      turn_binding: binding,
      decision_profile: current.decision_profile,
      definition_catalog: current.definition_catalog,
      ontology_snapshot: current.ontology_snapshot,
      instructions: current.instructions ?? [],
      supplemental_context_items: current.supplemental_context_items ?? [],
      context: options.loaded_profile.context,
      context_dependencies: binding.context_dependencies ?? options.loaded_profile.context?.dependencies,
      previous_envelope: previousState?.envelope ?? null,
      current_sources: current.source_snapshot ?? [],
      projection_policy: options.loaded_profile.context_projection,
    }, {module_port: modulePort, context_module_port: contextModulePort}), objective_lifecycle: objective, interaction_learning: interaction, continuity_renderer: continuity,
      ...(hostedContinuation ? {turn_binding: binding, hosted_continuation_reference: continuationReference} : {})};
    if (hostedContinuation) continuationInputsByResult.set(result, hostedContinuation);
    if (result.ok && result.action === "forward") {
      const view = result.composition.value.context_window_view.value;
      const envelope = result.context_envelope.value;
      currentViews.set(binding.view_key, {view, envelope, selected_dependencies: envelope.selected_dependencies, source_snapshot: envelope.source_snapshot});
      const refresh = result.refresh_assessment;
      ledger.record({
        event_kind: "context-refresh-assessed",
        direction: "wrapper",
        method: TURN_START,
        rpc_id: message.id,
        thread_id: message.params?.threadId ?? null,
        message_digest: digestValue(message),
        refresh_digest: refresh.digest,
        context_epoch_id: envelope.context_epoch_id,
        freshness_state: envelope.freshness_state,
        content_projection_digest: envelope.content_projection_digest,
        projection_reuse_disposition: envelope.projection_reuse_receipt === null ? "assembled" : "reused-exact-content",
        projection_reuse_receipt_digest: envelope.projection_reuse_receipt?.receipt_digest ?? null,
        selected_change_count: refresh.value.changed_selected_dependencies.length,
        unrelated_drift_count: refresh.value.unrelated_source_drift.length,
      });
      ledger.record({
        event_kind: "context-envelope-created",
        direction: "wrapper",
        method: TURN_START,
        rpc_id: message.id,
        thread_id: message.params?.threadId ?? null,
        context_epoch_id: envelope.context_epoch_id,
        context_envelope_digest: result.context_envelope.digest,
        inline_bytes: envelope.inline_bytes,
        freshness_state: envelope.freshness_state,
        content_projection_digest: envelope.content_projection_digest,
        projection_reuse_disposition: envelope.projection_reuse_receipt === null ? "assembled" : "reused-exact-content",
        projection_reuse_receipt_digest: envelope.projection_reuse_receipt?.receipt_digest ?? null,
      });
    }
    return result;
  }

  async function effectMetadata(message) {
    const supplied = typeof options.effect_metadata_provider === "function"
      ? await options.effect_metadata_provider(message)
      : options.loaded_profile.effect_defaults?.[message.method] ?? null;
    const metadata = isRecord(supplied) ? supplied : {};
    const identity = extractTurnIdentity(message);
    const boundRoute = activeTurnStates.get(turnKey(identity.thread_id, identity.turn_id))
      ?.route_decision?.selected?.route_id;
    if (nonEmptyString(boundRoute)) return {...metadata, route_id: boundRoute};
    if (options.require_bound_effect_route === true) return {...metadata, structurally_admissible: false,
      rejection_reasons: [...new Set([...(Array.isArray(metadata.rejection_reasons) ? metadata.rejection_reasons : []),
        "effect.turn-route-unbound"])]};
    return supplied;
  }

  async function prepareSteer(message, requestContext = {}) {
    const threadId = message.params?.threadId;
    const turnId = message.params?.expectedTurnId;
    if (!nonEmptyString(threadId) || !nonEmptyString(turnId) || !Array.isArray(message.params?.input)
      || message.params.input.length === 0 || !Object.hasOwn(message, "id")) {
      return {...emptyActions(), to_client: [jsonRpcError(message.id, -32078, "ARE steer identity or input missing", {reason_codes: ["steer.identity-or-input-required"]})]};
    }
    if (degradedSteerThreads.has(threadId)) {
      return {...emptyActions(), to_client: [jsonRpcError(message.id, -32078, "ARE steer continuity degraded", {reason_codes: ["steer.continuity-degraded"]})]};
    }
    if (recoveredActiveTurnKeys.has(turnKey(threadId, turnId))) {
      return {...emptyActions(), to_client: [jsonRpcError(message.id, -32082, "ARE recovered turn is not reconciled", {reason_codes: ["reasoning.recovery-unverified"]})]};
    }
    const active = activeTurnStates.get(turnKey(threadId, turnId));
    const binding = resolveTurnBinding(message);
    if (!active || !binding || active.consumer_ref !== binding.view_key) {
      return {...emptyActions(), to_client: [jsonRpcError(message.id, -32078, "ARE active turn not bound", {reason_codes: ["steer.active-turn-unbound"]})]};
    }
    if ([...pendingSteers.values()].some((pending) => pending.thread_id === threadId && pending.turn_id === turnId)) {
      return {...emptyActions(), to_client: [jsonRpcError(message.id, -32078, "ARE steer already pending for turn", {reason_codes: ["steer.pending-for-turn"]})]};
    }
    const current = await guardedRequestWork(requestContext,()=>loadCurrentSources());
    if (!current?.ok) return {...emptyActions(), to_client: [jsonRpcError(message.id, -32079, "ARE steer source refresh failed", {reason_codes: current?.reason_codes ?? ["steer.source-refresh-failed"]})]};
    const synthetic = freezeResult({...message, method: TURN_START});
    const previousState = currentViews.get(binding.view_key) ?? null;
    const evaluated = evaluateTurnPreflight({
      message: synthetic, turn_binding: binding, decision_profile: current.decision_profile,
      definition_catalog: current.definition_catalog, ontology_snapshot: current.ontology_snapshot,
      instructions: current.instructions ?? [], supplemental_context_items: current.supplemental_context_items ?? [],
      context: options.loaded_profile.context,
      context_dependencies: binding.context_dependencies ?? options.loaded_profile.context?.dependencies,
      previous_envelope: previousState?.envelope ?? null, current_sources: current.source_snapshot ?? [],
      projection_policy: options.loaded_profile.context_projection,
    }, {module_port: modulePort, context_module_port: contextModulePort});
    if (!evaluated.ok || evaluated.action !== "forward") {
      return {...emptyActions(), to_client: [jsonRpcError(message.id, -32079, "ARE steer preflight did not admit dispatch", evaluated.directive ?? evaluated)]};
    }
    let planCandidate = null;
    if (typeof options.plan_context_provider === "function") {
      const previous = getLatestReasoningPlanContext(reasoningLedger, threadId);
      let supplied;
      try {
        supplied = options.plan_context_provider({thread_ref: threadId, previous_plan_context_digest: previous?.content.plan_context_digest ?? null,
          request_ref: evaluated.request_context.request_id, operation: TURN_STEER, input: message.params.input, turn_ref: turnId});
      } catch {
        return {...emptyActions(), to_client: [jsonRpcError(message.id, -32079, "ARE steer plan provider failed", {reason_codes: ["steer.plan-provider-failed"]})]};
      }
      if (!isRecord(supplied) || !isRecord(supplied.input) || !isRecord(supplied.source_digests)) {
        return {...emptyActions(), to_client: [jsonRpcError(message.id, -32079, "ARE steer plan provider invalid", {reason_codes: ["steer.plan-provider-invalid"]})]};
      }
      const validated = materializeReasoningPlanContext(supplied.input, {expected_thread_ref: threadId, source_digests: supplied.source_digests});
      if (!validated.ok || (validated.digest !== previous?.content.plan_context_digest
        && validated.value.previous_plan_context_digest !== (previous?.content.plan_context_digest ?? null))) {
        return {...emptyActions(), to_client: [jsonRpcError(message.id, -32079, "ARE steer plan candidate invalid", {reason_codes: validated.reason_codes ?? ["steer.plan-predecessor-invalid"]})]};
      }
      planCandidate = {...supplied, digest: validated.digest};
    }
    const requestDigest = digestValue(message);
    const admission = checkpointBoundary({checkpoint_kind: "manual", event_kind: "steer-admission-recorded",
      content: {thread_id: threadId, turn_id: turnId, request_digest: requestDigest, decision_digest: evaluated.directive.decision_digest,
        candidate_plan_digest: planCandidate?.digest ?? null},
      subject_digest: requestDigest, consumer_ref: binding.view_key, request_ref: evaluated.request_context.request_id});
    if (!admission.ok) return {...emptyActions(), to_client: [jsonRpcError(message.id, -32079, "ARE steer admission not durable", admission)]};
    pendingSteers.set(String(message.id), {thread_id: threadId, turn_id: turnId, binding, evaluated, plan_candidate: planCandidate, request_digest: requestDigest});
    ledger.record({event_kind: "steer-admission-recorded", direction: "wrapper", method: TURN_STEER,
      rpc_id: message.id, thread_id: threadId, turn_id: turnId, request_digest: requestDigest,
      decision_digest: evaluated.directive.decision_digest, checkpoint_digest: admission.checkpoint.checkpoint_digest});
    return {...emptyActions(), to_server: [message]};
  }

  function registerProposal(message, lane) {
    const params = isRecord(message.params) ? message.params : {};
    if (!nonEmptyString(params.threadId) || !isRecord(params.proposal)) {
      return {error: jsonRpcError(message.id, -32602, "Invalid continuation proposal", {reason_codes: ["proposal.thread-and-value-required"]})};
    }
    const bucket = threadProposals(params.threadId);
    bucket[lane].push(params.proposal);
    const event = ledger.record({
      event_kind: lane === "plan_bound" ? "plan-proposal-registered" : "interaction-proposal-registered",
      direction: "client-to-wrapper",
      method: message.method,
      rpc_id: message.id,
      thread_id: params.threadId,
      message_digest: digestValue(message),
    });
    return {response: response(message.id, {registered: true, lane, event_digest: event.event_digest, authority_effect: "none"})};
  }

  async function processClientMessage(message, requestContext = {}) {
    assertRequestOwner(requestContext);
    // Recovered-owner requests refresh the actual wrapper source even for
    // non-model methods. The owner fence spans this asynchronous refresh.
    if(typeof requestContext.assert_recovered_owner_current==='function') {
      const current=await guardedRequestWork(requestContext,()=>loadCurrentSources());
      if(!current?.ok)throw Error('wrapper.recovered-owner-source-refresh-failed');
    }
    const admitted = admitJsonRpcMessage(message);
    if (!admitted.ok) return {...emptyActions(), to_client: [jsonRpcError(message?.id, -32600, "Invalid JSON-RPC message", admitted)]};

    if (message.method === HOSTED_EFFECT_ASSESS) {
      if (options.allow_hosted_effect_tool !== true) return {...emptyActions(),
        to_client: [jsonRpcError(message.id, -32601, "Hosted effect assessment is disabled",
          {reason_codes: ["hosted-effect.disabled"], authority_effect: "none"})]};
      const params = message.params;
      let proposalBytes;
      try { proposalBytes = Buffer.byteLength(JSON.stringify(params?.proposal), "utf8"); }
      catch { proposalBytes = Infinity; }
      const bounded = value => typeof value === "string" && value.length > 0
        && value === value.trim() && Buffer.byteLength(value, "utf8") <= 256;
      if (!Object.hasOwn(message, "id") || !isRecord(params)
        || Object.keys(params).sort().join(",") !== "effectId,kind,proposal,threadId,turnId"
        || !bounded(params.threadId) || !bounded(params.turnId)
        || !/^hosted-effect:[0-9a-f]{64}$/.test(params.effectId ?? "")
        || !["command", "file-change"].includes(params.kind)
        || !isRecord(params.proposal) || proposalBytes <= 2 || proposalBytes > 65536) {
        return {...emptyActions(), to_client: [jsonRpcError(message.id, -32602,
          "Hosted effect assessment request is invalid",
          {reason_codes: ["hosted-effect.assessment-request-invalid"], authority_effect: "none"})]};
      }
      const key = turnKey(params.threadId, params.turnId);
      if (!activeTurnStates.has(key) || recoveredActiveTurnKeys.has(key)) {
        return {...emptyActions(), to_client: [jsonRpcError(message.id, -32082,
          "Hosted effect turn is not verified active",
          {reason_codes: ["hosted-effect.turn-not-active"], authority_effect: "none"})]};
      }
      const method = params.kind === "command"
        ? "item/commandExecution/requestApproval" : "item/fileChange/requestApproval";
      const effectMessage = {jsonrpc: PROTOCOL_VERSION, id: params.effectId, method,
        params: {threadId: params.threadId, turnId: params.turnId,
          itemId: params.effectId, startedAtMs: 0, proposal: params.proposal}};
      const metadata = await guardedRequestWork(requestContext,()=>effectMetadata(effectMessage));
      const assessed = evaluateEffectRequest({message: effectMessage,
        effect_metadata: metadata, decision_profile: activeDecisionProfile});
      if (!assessed.ok) return {...emptyActions(), to_client: [jsonRpcError(message.id, -32083,
        "ARE hosted effect assessment failed", assessed)]};
      const directive = assessed.value;
      if (params.kind === "command" && directive.directive_kind !== "block") {
        const requestDigest = digestValue({thread_id: params.threadId,
          turn_id: params.turnId, effect_id: params.effectId, kind: params.kind,
          proposal: params.proposal});
        const prior = hostedEffectAssessments.get(params.effectId);
        if (prior && prior.request_digest !== requestDigest) return {...emptyActions(),
          to_client: [jsonRpcError(message.id, -32083, "Hosted effect identity changed",
            {reason_codes: ["hosted-effect.assessment-identity-conflict"], authority_effect: "none"})]};
        if (hostedEffectAssessments.size >= 256 && !prior) return {...emptyActions(),
          to_client: [jsonRpcError(message.id, -32083, "Hosted effect assessment capacity reached",
            {reason_codes: ["hosted-effect.assessment-capacity"], authority_effect: "none"})]};
        hostedEffectAssessments.set(params.effectId, {request_digest: requestDigest, directive});
      }
      const event = ledger.record({event_kind: "effect-decision", direction: "wrapper",
        method, rpc_id: params.effectId, thread_id: directive.thread_id,
        turn_id: directive.turn_id, item_id: directive.item_id,
        message_digest: digestValue(effectMessage), decision_digest: directive.decision_digest,
        effect_digest: directive.effect_digest});
      rememberDecision("effect-evaluation", directive.thread_id, directive, event);
      return {...emptyActions(), to_client: [response(message.id, {
        schema_version: "are.hosted-effect-assessment/v1", ok: true,
        value: directive, request_digest: digestValue({thread_id: params.threadId,
          turn_id: params.turnId, effect_id: params.effectId, kind: params.kind,
          proposal: params.proposal}), authority_effect: "none"})]};
    }

    if (message.method === HOSTED_EFFECT_EXECUTE) {
      if (options.allow_hosted_effect_tool !== true || !options.hosted_effect_repository_root) {
        return {...emptyActions(), to_client: [jsonRpcError(message.id, -32601,
          "Hosted effect execution is disabled", {reason_codes: ["hosted-effect.disabled"], authority_effect: "none"})]};
      }
      const params = message.params;
      if (!Object.hasOwn(message, "id") || !isRecord(params)
        || Object.keys(params).sort().join(",") !== "approval_binding,intent,request") {
        return {...emptyActions(), to_client: [jsonRpcError(message.id, -32602,
          "Hosted effect execution request is invalid",
          {reason_codes: ["hosted-effect.execution-request-invalid"], authority_effect: "none"})]};
      }
      const assessed = hostedEffectAssessments.get(params.request?.effect_id);
      const prepared = prepareHostedCommandExecution({...params,
        directive: assessed?.directive,
        repository_root: options.hosted_effect_repository_root,
        windows_backend_sandbox_attested: requestContext.windows_backend_sandbox_attested,
        windows_backend_sandbox_root: requestContext.windows_backend_sandbox_root});
      if (prepared.ok !== true || assessed?.request_digest !== prepared.proposal_digest
        || dispatchedHostedEffects.has(prepared.effect_id)
        || !activeTurnStates.has(turnKey(params.request?.thread_id, params.request?.turn_id))
        || recoveredActiveTurnKeys.has(turnKey(params.request?.thread_id, params.request?.turn_id))) {
        return {...emptyActions(), to_client: [jsonRpcError(message.id, -32084,
          "Hosted effect execution boundary rejected",
          {reason_codes: prepared.ok !== true ? prepared.reason_codes
            : ["hosted-effect.execution-not-active-or-dispatched"], authority_effect: "none"})]};
      }
      dispatchedHostedEffects.add(prepared.effect_id);
      pendingHostedCommands.set(String(message.id), prepared.effect_id);
      return {...emptyActions(), to_server: [{jsonrpc: PROTOCOL_VERSION,
        id: message.id, method: prepared.host_method, params: prepared.params}]};
    }

    if (options.require_hosted_input_attestation === true
      && [FEEDBACK_SUBMIT, FEEDBACK_APPLY, FEEDBACK_DISMISS].includes(message.method)
      && requestContext.hosted_input_verified !== true) {
      return {...emptyActions(), to_client: [jsonRpcError(message.id, -32083,
        "Hosted feedback input was not verified", {reason_codes: ["learning.hosted-input-unverified"], authority_effect: "none"})]};
    }

    if (options.require_hosted_input_attestation === true && message.method === TURN_STEER
      && requestContext.hosted_input_verified !== true) {
      return {...emptyActions(), to_client: [jsonRpcError(message.id, -32083,
        "Hosted steering input was not verified",
        {reason_codes: ["steer.hosted-input-unverified"], authority_effect: "none"})]};
    }

    if (ungovernedHostMethod(message.method)) {
      ledger.record({event_kind: "ungoverned-host-method-rejected", direction: "client-to-wrapper",
        method: message.method, rpc_id: message.id, thread_id: message.params?.threadId ?? null,
        message_digest: digestValue(message)});
      return {...emptyActions(), to_client: Object.hasOwn(message, "id")
        ? [jsonRpcError(message.id, -32081, "ARE host method is not governed", {reason_codes: ["host.method-ungoverned"]})]
        : []};
    }

    if (message.method === TURN_START && degradedSteerThreads.has(message.params?.threadId)) {
      return {...emptyActions(), to_client: [jsonRpcError(message.id, -32080, "ARE steer continuity degraded", {reason_codes: ["steer.continuity-degraded"]})]};
    }
    if (message.method === TURN_START && [...pendingSteers.values()].some((pending) => pending.thread_id === message.params?.threadId)) {
      return {...emptyActions(), to_client: [jsonRpcError(message.id, -32078, "ARE steer outcome pending", {reason_codes: ["steer.outcome-pending"]})]};
    }
    if (message.method === TURN_STEER) return prepareSteer(message,requestContext);

    if (message.method === REGISTER_PLAN) {
      const registered = registerProposal(message, "plan_bound");
      return {...emptyActions(), to_client: [registered.response ?? registered.error]};
    }
    if (message.method === REGISTER_INTERACTION) {
      const registered = registerProposal(message, "interaction_bound");
      return {...emptyActions(), to_client: [registered.response ?? registered.error]};
    }
    if (message.method === LEARNING_STATUS) {
      const available = learningEnabled && typeof options.interaction_input_provider === "function"
        && learning.inspect().mode !== "off";
      const mode = learningEnabled ? learning.inspect().mode : 'off';
      return {...emptyActions(), to_client: [response(message.id, {available,
        mode, lesson_application_enabled: available && mode === 'apply-scoped',
        authority_effect: "none"})]};
    }
    if (message.method === FEEDBACK_PENDING_LIST) {
      const params = message.params;
      if (!Object.hasOwn(message, "id") || !isRecord(params)
        || Object.keys(params).some((key) => key !== "threadId")) {
        return {...emptyActions(), to_client: [jsonRpcError(message.id, -32602, "Invalid pending feedback query",
          {reason_codes: ["learning.feedback-params-invalid"], authority_effect: "none"})]};
      }
      const listed = learning.listPendingFeedback({thread_id: params.threadId});
      return {...emptyActions(), to_client: [listed.ok ? response(message.id, listed)
        : jsonRpcError(message.id, -32083, "ARE pending feedback query blocked", listed)]};
    }
    if (message.method === LEARNING_LESSONS_LIST) {
      const params = message.params;
      if (!Object.hasOwn(message, "id") || !isRecord(params)
        || Object.keys(params).some((key) => key !== "threadId")) {
        return {...emptyActions(), to_client: [jsonRpcError(message.id, -32602, "Invalid current lessons query",
          {reason_codes: ["learning.feedback-params-invalid"], authority_effect: "none"})]};
      }
      const listed = learning.listCurrentLessons({thread_id: params.threadId});
      return {...emptyActions(), to_client: [listed.ok ? response(message.id, listed)
        : jsonRpcError(message.id, -32083, "ARE current lessons query blocked", listed)]};
    }
    if (message.method === FEEDBACK_SUBMIT) {
      const params = message.params;
      if (!Object.hasOwn(message, "id") || !isRecord(params)
        || Object.keys(params).some((key) => !["threadId", "feedbackId", "text"].includes(key))) {
        return {...emptyActions(), to_client: [jsonRpcError(message.id, -32602, "Invalid feedback submission",
          {reason_codes: ["learning.feedback-params-invalid"], authority_effect: "none"})]};
      }
      const submitted = learning.submitFeedback({thread_id: params.threadId, feedback_id: params.feedbackId, text: params.text});
      ledger.record({event_kind: "interaction-feedback-submitted", direction: "client-to-wrapper", method: FEEDBACK_SUBMIT,
        rpc_id: message.id, thread_id: params.threadId, message_digest: digestValue(message),
        disposition: submitted.disposition ?? "blocked", feedback_ref: submitted.feedback_ref ?? null,
        lesson_digest: submitted.lesson_digest ?? null, reason_codes: submitted.reason_codes ?? []});
      return {...emptyActions(), to_client: [submitted.ok ? response(message.id, submitted)
        : jsonRpcError(message.id, -32083, "ARE feedback submission blocked", submitted)]};
    }
    if (message.method === FEEDBACK_DISMISS) {
      const params = message.params;
      if (!Object.hasOwn(message, "id") || !isRecord(params)
        || Object.keys(params).some((key) => !["threadId", "feedbackId", "text"].includes(key))) {
        return {...emptyActions(), to_client: [jsonRpcError(message.id, -32602, "Invalid pending feedback dismissal",
          {reason_codes: ["learning.feedback-params-invalid"], authority_effect: "none"})]};
      }
      const dismissed = learning.dismissPendingFeedback({thread_id: params.threadId,
        feedback_id: params.feedbackId, text: params.text});
      ledger.record({event_kind: "interaction-feedback-reviewed", direction: "client-to-wrapper", method: FEEDBACK_DISMISS,
        rpc_id: message.id, thread_id: params.threadId, message_digest: digestValue(message),
        disposition: dismissed.disposition ?? "blocked", feedback_ref: dismissed.feedback_ref ?? null,
        reason_codes: dismissed.reason_codes ?? []});
      return {...emptyActions(), to_client: [dismissed.ok ? response(message.id, dismissed)
        : jsonRpcError(message.id, -32083, "ARE pending feedback dismissal blocked", dismissed)]};
    }
    if (message.method === FEEDBACK_APPLY) {
      const params = message.params;
      if (!Object.hasOwn(message, "id") || !isRecord(params)
        || Object.keys(params).some((key) => !["threadId", "feedbackId", "text", "episodeRef", "quote", "instruction",
          "revisesLessonId", "expectedLessonDigest"].includes(key))) {
        return {...emptyActions(), to_client: [jsonRpcError(message.id, -32602, "Invalid pending feedback application",
          {reason_codes: ["learning.feedback-params-invalid"], authority_effect: "none"})]};
      }
      const applied = learning.applyPendingFeedback({thread_id: params.threadId,
        feedback_id: params.feedbackId, text: params.text, episode_ref: params.episodeRef,
        quote: params.quote, instruction: params.instruction,
        revises_lesson_id: params.revisesLessonId, expected_lesson_digest: params.expectedLessonDigest});
      ledger.record({event_kind: "interaction-feedback-reviewed", direction: "client-to-wrapper", method: FEEDBACK_APPLY,
        rpc_id: message.id, thread_id: params.threadId, message_digest: digestValue(message),
        disposition: applied.disposition ?? "blocked", feedback_ref: applied.feedback_ref ?? null,
        lesson_digest: applied.lesson_digest ?? null, reason_codes: applied.reason_codes ?? []});
      return {...emptyActions(), to_client: [applied.ok ? response(message.id, applied)
        : jsonRpcError(message.id, -32083, "ARE pending feedback application blocked", applied)]};
    }
    if ([INTENT_GET, INTENT_PROJECT, INTENT_CONTROL].includes(message.method)) {
      const threadId = message.params?.threadId;
      const contract = nonEmptyString(threadId) ? intentContractsByThread.get(threadId) : null;
      if (!contract) return {...emptyActions(), to_client: [jsonRpcError(message.id, -32077, "Intent Contract not found", {reason_codes: ["intent.contract-not-found"]})]};
      if (message.method === INTENT_GET) return {...emptyActions(), to_client: [response(message.id, {intent_contract: contract, authority_effect: "none"})]};
      if (message.method === INTENT_PROJECT) {
        let profile;
        try { profile = materializeUserControlProfile({...options.loaded_profile.intent_compilation?.control_profile, visibility: message.params?.mode ?? options.loaded_profile.intent_compilation?.control_profile?.visibility}); }
        catch { return {...emptyActions(), to_client: [jsonRpcError(message.id, -32602, "Invalid intent projection", {reason_codes: ["intent.projection-invalid"]})]}; }
        const projection = projectIntentInspection({contract, control_profile: profile, mode: message.params?.mode});
        return {...emptyActions(), to_client: [projection.ok ? response(message.id, projection.value) : jsonRpcError(message.id, -32602, "Invalid intent projection", projection)]};
      }
      const controlled = applyIntentControl(contract, message.params?.operation);
      if (!controlled.ok) return {...emptyActions(), to_client: [jsonRpcError(message.id, -32602, "Invalid intent control operation", controlled)]};
      // Persist only fields understood by the owner, not arbitrary RPC data.
      const operation = Object.fromEntries(["kind", "value", "reference", "user_selected"]
        .filter(key => Object.hasOwn(message.params.operation, key))
        .map(key => [key, message.params.operation[key]]));
      const saved = checkpointBoundary({checkpoint_kind: "manual", event_kind: "intent-contract-controlled",
        content: {schema_version: "are.codex-intent-control-state/v1", thread_id: threadId,
          operation, ...controlled.value, authority_effect: "none"},
        subject_digest: controlled.value.receipt.control_receipt_digest,
        consumer_ref: `codex-intent:${threadId}`, request_ref: `intent-control:${controlled.value.receipt.control_receipt_digest}`});
      if (!saved.ok) return {...emptyActions(), to_client: [jsonRpcError(message.id, -32078,
        "Intent control checkpoint failed", saved)]};
      intentContractsByThread.set(threadId, controlled.value.successor);
      ledger.record({event_kind: "intent-contract-controlled", direction: "wrapper", method: INTENT_CONTROL, thread_id: threadId, intent_contract_digest: controlled.value.successor.intent_contract_digest, control_receipt_digest: controlled.value.receipt.control_receipt_digest});
      return {...emptyActions(), to_client: [response(message.id, controlled.value)]};
    }

    if (admitted.kind === "response" && pendingApprovals.has(String(message.id))) {
      const pending = pendingApprovals.get(String(message.id));
      const bound = bindApprovalResponse({pending, response: message});
      if (!bound.ok) {
        pendingApprovals.delete(String(message.id));
        const denial = {jsonrpc: PROTOCOL_VERSION, id: message.id, result: denyApprovalResult(pending.method)};
        ledger.record({event_kind: "approval-response-rejected", direction: "wrapper-to-server", method: pending.method,
          rpc_id: message.id, thread_id: pending.thread_id, turn_id: pending.turn_id, item_id: pending.item_id,
          effect_digest: pending.effect_digest, reason_codes: bound.reason_codes, message_digest: digestValue(denial)});
        return {...emptyActions(), to_server: [denial], to_client: [jsonRpcError(message.id, -32073, "Approval binding failed", bound)]};
      }
      if (bound.accepted) {
        const barrier = checkpointBoundary({
          checkpoint_kind: "before-effect",
          event_kind: "effect-approval-bound",
          content: {
            rpc_id: message.id,
            thread_id: pending.thread_id,
            turn_id: pending.turn_id,
            item_id: pending.item_id,
            effect_digest: pending.effect_digest,
            decision_digest: pending.decision_digest,
            binding_digest: bound.binding?.binding_digest ?? null,
          },
          subject_digest: bound.binding?.binding_digest ?? pending.effect_digest,
          consumer_ref: `codex-effect:${pending.thread_id}:${pending.turn_id}`,
          request_ref: `effect:${pending.effect_digest}`,
        });
        if (!barrier.ok) return {...emptyActions(), to_client: [jsonRpcError(message.id, -32074, "Reasoning-state effect checkpoint failed", barrier)]};
        ledger.record({
          event_kind: "reasoning-state-checkpoint",
          direction: "wrapper",
          method: pending.method,
          rpc_id: message.id,
          thread_id: pending.thread_id,
          turn_id: pending.turn_id,
          item_id: pending.item_id,
          effect_digest: pending.effect_digest,
          reasoning_epoch_id: barrier.epoch.epoch_id,
          reasoning_epoch_digest: barrier.epoch.epoch_digest,
          checkpoint_digest: barrier.checkpoint.checkpoint_digest,
          checkpoint_kind: "before-effect",
        });
      }
      pendingApprovals.delete(String(message.id));
      ledger.record({
        event_kind: "approval-response-forwarded",
        direction: "client-to-server",
        method: pending.method,
        rpc_id: message.id,
        thread_id: pending.thread_id,
        turn_id: pending.turn_id,
        item_id: pending.item_id,
        message_digest: digestValue(message),
        effect_digest: pending.effect_digest,
        binding_digest: bound.binding?.binding_digest ?? null,
      });
      return {...emptyActions(), to_server: [message]};
    }

    if (message.method !== TURN_START) return {...emptyActions(), to_server: [message]};
    const threadId = message.params?.threadId;
    if (options.allow_prepared_continuations === true && hasHostedContinuationHint(message)
      && [...pendingTurnStates.values()].some(state => state.thread_id === threadId))
      return {...emptyActions(), to_client: [jsonRpcError(message.id, -32082, 'ARE prior dispatch remains unsettled', {
        reason_codes: ['reasoning.prior-turn-unsettled'], authority_effect: 'none'})]};
    if ([...activeTurnStates.values()].some((state) => state.thread_id === threadId
      && recoveredActiveTurnKeys.has(turnKey(state.thread_id, state.turn_id)))) {
      return {...emptyActions(), to_client: [jsonRpcError(message.id, -32082, "ARE prior turn is not settled", {
        reason_codes: ["reasoning.prior-turn-unsettled"], authority_effect: "none",
      })]};
    }
    const effectiveMessage = hasHostedContinuationHint(message) ? message
      : projectObjectiveFrontierForTurnStart(message, completionByThread.get(threadId)?.directive ?? null);
    const result = await preflight(effectiveMessage, null, requestContext);
    assertRequestOwner(requestContext);
    if (!result.ok) {
      return {...emptyActions(), to_client: [jsonRpcError(message.id, -32070, "ARE preflight failed", result)]};
    }
    const preflightEvent = ledger.record({
      event_kind: "preflight-decision",
      direction: "wrapper",
      method: TURN_START,
      rpc_id: message.id,
      thread_id: threadId,
      message_digest: digestValue(effectiveMessage),
      decision_digest: result.directive.decision_digest,
    });
    rememberDecision("turn-preflight", threadId, result.directive, preflightEvent);
    if (result.action !== "forward") {
      return {...emptyActions(), to_client: [jsonRpcError(message.id, result.action === "gate" ? -32071 : -32072, `ARE preflight ${result.action}`, result.directive)]};
    }
    const binding = result.turn_binding ?? resolveTurnBinding(effectiveMessage);
    const intentLifecycle = await guardedRequestWork(requestContext,()=>prepareThreadIntent(effectiveMessage, result, binding,requestContext));
    if (!intentLifecycle.ok) {
      return {...emptyActions(), to_client: [jsonRpcError(message.id, -32076, "Request intent compilation failed", intentLifecycle)]};
    }
    const reasoning = prepareModelDispatch(effectiveMessage, result, binding, intentLifecycle);
    if (!reasoning.ok) {
      return {...emptyActions(), to_client: [jsonRpcError(message.id, -32075, "Reasoning-state dispatch preparation failed", reasoning)]};
    }
    ledger.record({
      event_kind: "reasoning-dispatch-verified",
      direction: "wrapper",
      method: TURN_START,
      rpc_id: message.id,
      thread_id: threadId,
      message_digest: reasoning.dispatch.message_digest,
      reasoning_epoch_id: reasoning.epoch.epoch_id,
      reasoning_epoch_digest: reasoning.epoch.epoch_digest,
      checkpoint_digest: reasoning.checkpoint.checkpoint_digest,
      checkpoint_kind: "before-model-request",
      plan_context_digest: reasoning.plan_context_digest,
      dispatch_digest: reasoning.dispatch.dispatch_digest,
      dispatch_verification_digest: reasoning.verification.verification_digest,
      request_header_digest: reasoning.dispatch.request_header_digest,
      cache_affinity_projection_digest: reasoning.cache_affinity.projection.projection_digest,
      cache_affinity_assessment_digest: reasoning.cache_affinity.assessment.assessment_digest,
      context_bound_reuse_receipt_digest: reasoning.cache_affinity.receipt.receipt_digest,
      cache_affinity_posture: reasoning.physical_cache_prefix_posture === 'legacy-projection' ? reasoning.cache_affinity.assessment.posture : 'unqualified-physical-prefix',
      physical_cache_prefix_posture: reasoning.physical_cache_prefix_posture,
      exact_prefix_reuse: reasoning.physical_cache_prefix_posture === 'legacy-projection' && reasoning.cache_affinity.assessment.exact_prefix_reuse,
      reusable_prefix_bytes: reasoning.physical_cache_prefix_posture === 'legacy-projection' ? reasoning.cache_affinity.assessment.reusable_prefix_bytes : 0,
      reused_prefix_bytes: reasoning.physical_cache_prefix_posture === 'legacy-projection' ? reasoning.cache_affinity.assessment.reused_prefix_bytes : 0,
      cache_hit_posture: reasoning.physical_cache_prefix_posture === 'legacy-projection' ? reasoning.cache_affinity.assessment.cache_hit_posture : 'unqualified-physical-prefix',
      estimated_reused_tokens: reasoning.physical_cache_prefix_posture === 'legacy-projection' ? reasoning.cache_affinity.assessment.estimated_reused_tokens : 0,
      observed_time_savings_ms: reasoning.physical_cache_prefix_posture === 'legacy-projection' ? reasoning.cache_affinity.assessment.observed_time_savings_ms : null,
      observed_token_savings: reasoning.physical_cache_prefix_posture === 'legacy-projection' ? reasoning.cache_affinity.assessment.observed_token_savings : null,
      cache_invalidation_reasons: reasoning.cache_affinity.assessment.invalidation_reasons,
      intent_contract_digest: intentLifecycle.intent_contract?.intent_contract_digest ?? null,
      intent_reflection_digest: intentLifecycle.reflection?.reflection_digest ?? null,
    });
    if (intentLifecycle.intent_contract) {
      ledger.record({
        event_kind: intentLifecycle.reflection ? "request-intent-corrected" : "request-intent-compiled",
        direction: "wrapper",
        method: TURN_START,
        rpc_id: message.id,
        thread_id: threadId,
        intent_contract_digest: intentLifecycle.intent_contract.intent_contract_digest,
        intent_reflection_digest: intentLifecycle.reflection?.reflection_digest ?? null,
        inspection_projection_digest: intentLifecycle.inspection?.projection_digest ?? null,
      });
    }
    const remembered = rememberTurnStart(effectiveMessage, result, reasoning, intentLifecycle, message,
      requestContext.gateway_request_binding_digest ?? null, requestContext.hosted_input_verified === true);
    if (!remembered.ok) return {...emptyActions(), to_client: [jsonRpcError(message.id, -32075, "Semantic turn state is not durable", remembered)]};
    let modelEntryReceipt;
    try {
      modelEntryReceipt = createCodexModelEntryReceipt({source: "direct",
        forwarded_message: reasoning.forwarded_message,
        semantic_state: pendingTurnStates.get(String(effectiveMessage.id)),
        semantic_state_digest: remembered.state_digest,
        reasoning_checkpoint_digest: remembered.checkpoint_digest,
        objective_lifecycle: result.objective_lifecycle});
    } catch {
      return {...emptyActions(), to_client: [jsonRpcError(message.id, -32075,
        "ARE model-entry receipt could not be verified", {
          reason_codes: ["model-entry.receipt-invalid"], authority_effect: "none",
        })]};
    }
    if (result.hosted_continuation_reference || options.allow_acknowledged_prepared_prompts === true) {
      const budget = Math.min(options.loaded_profile.context_projection?.max_inline_bytes ?? 32768, 32768);
      if (!modelEntryReceipt || Buffer.byteLength(JSON.stringify(reasoning.forwarded_message), 'utf8')
        + preparedHookBytesForReceiptBytes(Buffer.byteLength(JSON.stringify(modelEntryReceipt), 'utf8'),
          {continuation: !!result.hosted_continuation_reference, acknowledged: options.allow_acknowledged_prepared_prompts === true}) > budget)
        return {...emptyActions(), to_client: [jsonRpcError(message.id, -32075,
          'ARE complete continuation wire budget is not verified', {reason_codes: ['hosted-continuation.physical-wire-budget-exceeded'], authority_effect: 'none'})]};
    }
    ledger.record({
      event_kind: "turn-start-forwarded",
      direction: "client-to-server",
      method: TURN_START,
      rpc_id: message.id,
      thread_id: threadId,
      message_digest: digestValue(reasoning.forwarded_message),
      decision_digest: result.directive.decision_digest,
    });
    return {...emptyActions(), to_server: [reasoning.forwarded_message],
      to_client: result.continuity_renderer?.projection ? [continuityNotification(result.continuity_renderer.projection)] : [],
      ...(modelEntryReceipt ? {model_entry_receipts: [modelEntryReceipt]} : {})};
  }

  async function assessSemanticCompletion(message) {
    const identity = extractTurnIdentity(message);
    const key = turnKey(identity.thread_id, identity.turn_id);
    if (semanticCompletions.has(key)) return semanticCompletions.get(key);
    const state = activeTurnStates.get(key) ?? null;
    const journalCut = ledger.cut({thread_id: identity.thread_id, turn_id: identity.turn_id});
    const result = await evaluateSemanticCompletion({
      configuration: options.loaded_profile.semantic_evaluation,
      semantic_profile: options.semantic_profile,
      turn_state: state,
      completion_message: message,
      semantic_input_provider: options.semantic_input_provider,
      semantic_lifecycle: options.semantic_lifecycle,
      runtime_journal_cut: journalCut.ok ? journalCut.value : null,
    });
    semanticCompletions.set(key, result);
    // Retain the admitted state until its completion frontier is durable.
    // A computed semantic result must not uncover an earlier turn's frontier
    // while continuation/evidence callbacks or checkpoint persistence await.
    return result;
  }

  async function emitEvolutionSignals(message, turnState, semantic, continuation, completionDigest) {
    const identity = extractTurnIdentity(message);
    const key = turnKey(identity.thread_id, identity.turn_id);
    if (evolutionSignalEmissions.has(key)) return evolutionSignalEmissions.get(key);
    const result = await emitCompletionImprovementSignals({
      configuration: options.loaded_profile.evolution_signals,
      completion_message: message,
      completion_digest: completionDigest,
      turn_state: turnState,
      semantic_completion: semantic,
      continuation_result: continuation,
      signal_provider: options.evolution_signal_provider,
      signal_sink: options.evolution_signal_sink,
      signal_factory: options.evolution_signal_factory,
    });
    evolutionSignalEmissions.set(key, result);
    return result;
  }

  async function assessCompletion(message, semantic) {
    const params = message.params ?? {};
    const turn = params.turn ?? {};
    const threadId = params.threadId;
    const turnId = turn.id;
    const key = turnKey(threadId, turnId);
    if (completionByTurn.has(key)) {
      const cut = ledger.cut({thread_id: threadId, turn_id: turnId});
      const replay = cut.ok ? ledger.replay(cut.value) : cut;
      if (!replay.ok || replay.value.continuation_decision_count !== 1) return fail("continuation-replay", ["continuation.journal-cache-disagreement"]);
      return completionByTurn.get(key);
    }
    const registered = threadProposals(threadId);
    let provided = {plan_bound: [], interaction_bound: []};
    if (typeof options.continuation_provider === "function") {
      provided = await options.continuation_provider({message, evidence: ledger.snapshot(), registered}) ?? provided;
    }
    const plan = [...registered.plan_bound, ...(provided.plan_bound ?? [])];
    const interaction = [...registered.interaction_bound, ...(provided.interaction_bound ?? [])];
    const objectiveFrontier = provided.objective_frontier ?? null;
    const continuationRequired = objectiveFrontier
      ? objectiveFrontier.state !== "complete"
      : plan.length > 0 || interaction.length > 0 || provided.continuation_required === true;
    const completion = {
      completion_id: `codex-turn:${turnId}`,
      status: turn.status === "completed" ? "completed" : turn.status,
      continuation_required: continuationRequired,
      evidence_refs: [
        ...ledger.snapshot().filter((event) => event.thread_id === threadId && (!event.turn_id || event.turn_id === turnId)).map((event) => `event:${event.event_digest}`),
        ...(Array.isArray(objectiveFrontier?.evidence_refs) ? objectiveFrontier.evidence_refs : []),
      ],
    };
    const normalized = normalizeContinuationProposals({plan_bound: plan, interaction_bound: interaction});
    const semanticConstraints = deriveReasoningReceiptConstraints({
      semantic_completion: semantic,
      turn_identity: {thread_id: threadId, turn_id: turnId},
      plan_bound: normalized.ok ? normalized.plan_bound : [],
    });
    if (semanticConstraints.proposal_constraints.length > 0) {
      ledger.record({
        event_kind: "reasoning-receipt-constraints-derived",
        direction: "wrapper",
        method: TURN_COMPLETED,
        thread_id: threadId,
        turn_id: turnId,
        constraint_digest: semanticConstraints.constraint_digest,
        constraint_disposition: semanticConstraints.disposition,
        semantic_outcome: semanticConstraints.semantic_outcome,
        reasoning_receipt_digest: semanticConstraints.reasoning_receipt_digest,
        constrained_proposal_count: semanticConstraints.proposal_constraints.length,
      });
    }
    const result = evaluateDualLaneContinuation({completion, plan_bound: plan, interaction_bound: interaction, normalized_proposals: normalized, objective_frontier: objectiveFrontier, semantic_constraints: semanticConstraints}, activeDecisionProfile);
    proposalsByThread.delete(threadId);
    completionByThread.set(threadId, {completion, directive: result});
    completionByTurn.set(key, result);
    return result;
  }

  function successorBinding(proposal) {
    const base = options.loaded_profile.turn_bindings?.plan_successor ?? {};
    return {
      ...base,
      lane: "plan-bound",
      consumer_ref: base.consumer_ref ?? `codex-plan:${proposal.declared_plan_digest}`,
      window_ref: base.window_ref ?? `plan:${proposal.declared_plan_digest}`,
      purpose: base.purpose ?? proposal.action_ref,
      source_epoch: base.source_epoch ?? options.loaded_profile.context.source_epoch,
      objective_kind: proposal.objective_kind,
      requested_effects: proposal.effect_classes,
      evidence_refs: [...(proposal.evidence_refs ?? []), `plan:${proposal.declared_plan_digest}`, `proposal:${proposal.proposal_digest}`],
    };
  }

  function settleSteer(message) {
    const pending = pendingSteers.get(String(message.id));
    pendingSteers.delete(String(message.id));
    if (Object.hasOwn(message, "error")) {
      const rejected = checkpointBoundary({checkpoint_kind: "manual", event_kind: "steer-rejected-recorded",
        content: {thread_id: pending.thread_id, turn_id: pending.turn_id, request_digest: pending.request_digest,
          response_digest: digestValue(message)}, subject_digest: digestValue(message),
        consumer_ref: pending.binding.view_key, request_ref: pending.evaluated.request_context.request_id});
      if (!rejected.ok) {
        degradedSteerThreads.add(pending.thread_id);
        return {...emptyActions(), to_client: [jsonRpcError(message.id, -32080, "ARE rejected steer outcome not durable", rejected)]};
      }
      ledger.record({event_kind: "steer-host-rejected", direction: "server-to-client", method: TURN_STEER,
        rpc_id: message.id, thread_id: pending.thread_id, turn_id: pending.turn_id, response_digest: digestValue(message)});
      return {...emptyActions(), to_client: [message]};
    }
    if (message.result?.turnId !== pending.turn_id) {
      degradedSteerThreads.add(pending.thread_id);
      checkpointBoundary({checkpoint_kind: "manual", event_kind: "steer-continuity-degraded",
        content: {thread_id: pending.thread_id, turn_id: pending.turn_id, request_digest: pending.request_digest,
          response_digest: digestValue(message), reason_code: "steer.host-turn-mismatch"},
        subject_digest: digestValue(message), consumer_ref: pending.binding.view_key,
        request_ref: pending.evaluated.request_context.request_id});
      return {...emptyActions(), to_client: [jsonRpcError(message.id, -32080, "ARE steer host turn mismatch", {reason_codes: ["steer.host-turn-mismatch"]})]};
    }
    let planEvent = null;
    if (pending.plan_candidate) {
      planEvent = appendReasoningPlanContext(reasoningLedger, pending.plan_candidate.input, {
        expected_thread_ref: pending.thread_id, source_digests: pending.plan_candidate.source_digests,
      });
      if (!planEvent.ok) {
        degradedSteerThreads.add(pending.thread_id);
        return {...emptyActions(), to_client: [jsonRpcError(message.id, -32080, "ARE accepted steer plan not durable", planEvent)]};
      }
    }
    const accepted = checkpointBoundary({checkpoint_kind: "manual", event_kind: "steer-accepted-recorded",
      content: {thread_id: pending.thread_id, turn_id: pending.turn_id, request_digest: pending.request_digest,
        response_digest: digestValue(message), decision_digest: pending.evaluated.directive.decision_digest,
        plan_context_digest: planEvent?.value?.plan_context_digest ?? null},
      subject_digest: digestValue(message), consumer_ref: pending.binding.view_key,
      request_ref: pending.evaluated.request_context.request_id,
      related_event_digests: planEvent ? [planEvent.event.event_digest] : []});
    if (!accepted.ok) {
      degradedSteerThreads.add(pending.thread_id);
      return {...emptyActions(), to_client: [jsonRpcError(message.id, -32080, "ARE accepted steer checkpoint failed", accepted)]};
    }
    ledger.record({event_kind: "steer-accepted-recorded", direction: "server-to-client", method: TURN_STEER,
      rpc_id: message.id, thread_id: pending.thread_id, turn_id: pending.turn_id, response_digest: digestValue(message),
      decision_digest: pending.evaluated.directive.decision_digest, plan_context_digest: planEvent?.value?.plan_context_digest ?? null,
      checkpoint_digest: accepted.checkpoint.checkpoint_digest});
    return {...emptyActions(), to_client: [message]};
  }

  async function processServerMessage(message) {
    const admitted = admitJsonRpcMessage(message);
    if (!admitted.ok) return {...emptyActions(), to_client: [jsonRpcError(message?.id, -32600, "Invalid app-server JSON-RPC message", admitted)]};

    if (admitted.kind === "response" && pendingHostedCommands.has(String(message.id))) {
      const effectId = pendingHostedCommands.get(String(message.id));
      pendingHostedCommands.delete(String(message.id));
      const value = message.result;
      if (isRecord(message.error) || !isRecord(value)
        || !Number.isSafeInteger(value.exitCode)
        || typeof value.stdout !== "string" || typeof value.stderr !== "string") {
        return {...emptyActions(), to_client: [jsonRpcError(message.id, -32085,
          "Hosted command outcome is unknown",
          {reason_codes: ["hosted-effect.host-outcome-unknown"], effect_id: effectId,
            authority_effect: "none"})]};
      }
      const bounded = text => Buffer.from(text, "utf8").subarray(0, 8192).toString("utf8");
      return {...emptyActions(), to_client: [response(message.id, {
        ok: value.exitCode === 0, effect_id: effectId, exit_code: value.exitCode,
        stdout: bounded(value.stdout), stderr: bounded(value.stderr),
        output_truncated: Buffer.byteLength(value.stdout, "utf8") > 8192
          || Buffer.byteLength(value.stderr, "utf8") > 8192,
        authority_effect: "none"})]};
    }

    const serverRequestPosture = sharedWrapperServerRequestPosture(message,
      {allow_hosted_effect_tool: options.allow_hosted_effect_tool === true});
    if (serverRequestPosture.kind === "unsupported") {
      ledger.record({event_kind: "unsupported-host-request-rejected", direction: "server-to-wrapper",
        method: message.method, rpc_id: message.id, thread_id: message.params?.threadId ?? null,
        message_digest: admitted.message_digest, reason_codes: [serverRequestPosture.reason_code], authority_effect: "none"});
      return {...emptyActions(), to_server: [jsonRpcError(message.id, -32601,
        "Host server request is not supported by ARE", {reason_codes: [serverRequestPosture.reason_code], authority_effect: "none"})]};
    }

    if (admitted.kind === "response" && pendingSteers.has(String(message.id))) return settleSteer(message);

    learning.observe(message);
    const contextWindowObservation = contextWindowTracker.observe(message);
    if (contextWindowObservation.ok && contextWindowObservation.disposition === "observed") {
      const observation = contextWindowObservation.observation;
      ledger.record({
        event_kind: observation.event_kind,
        direction: "server-to-client",
        method: observation.method,
        thread_id: observation.thread_id,
        turn_id: observation.turn_id,
        item_id: observation.item_id,
        observation_digest: observation.observation_digest,
        token_usage: observation.token_usage,
        observed_last_total_to_model_window_ratio: observation.observed_last_total_to_model_window_ratio,
      });
    } else if (!contextWindowObservation.ok) {
      ledger.record({event_kind: "context-window-telemetry-rejected", direction: "wrapper", method: message.method, reason_codes: contextWindowObservation.reason_codes});
    } else if (contextWindowObservation.disposition === "duplicate") {
      ledger.record({event_kind: "context-window-telemetry-duplicate", direction: "wrapper", method: message.method, observation_digest: contextWindowObservation.observation_digest});
    }

    const boundTurnState = admitted.kind === "response" ? bindTurnResponse(message) : null;
    if (boundTurnState?.consumer_ref) {
      const current = cacheAffinityByConsumer.get(boundTurnState.consumer_ref);
      const extracted = extractProviderCacheUsage(message, current?.projection, options.loaded_profile.cache_telemetry);
      if (extracted.ok && extracted.disposition === "observed") recordCacheTelemetry({consumer_ref: boundTurnState.consumer_ref, provider_usage: extracted.provider_usage});
      else if (!extracted.ok) ledger.record({event_kind: "cache-telemetry-rejected", direction: "wrapper", rpc_id: message.id, cache_invalidation_reasons: extracted.reason_codes});
    }

    if (admitted.kind === "response" && internalRequests.has(String(message.id))) {
      internalRequests.delete(String(message.id));
      return {...emptyActions(), to_client: [successorNotification({kind: "turn-start-response", rpc_id: message.id, response: message, authority_effect: "none"})]};
    }

    if (options.allow_hosted_effect_tool === true && admitted.kind === "request"
      && EFFECT_METHODS.includes(message.method)) {
      ledger.record({event_kind: "native-effect-path-denied", direction: "wrapper-to-server",
        method: message.method, rpc_id: message.id,
        thread_id: message.params?.threadId ?? null,
        message_digest: digestValue(message), authority_effect: "none"});
      return {...emptyActions(), to_server: [{jsonrpc: PROTOCOL_VERSION,
        id: message.id, result: denyApprovalResult(message.method)}]};
    }

    if (admitted.kind === "request" && EFFECT_METHODS.includes(message.method)) {
      const metadata = await effectMetadata(message);
      const evaluated = evaluateEffectRequest({message, effect_metadata: metadata, decision_profile: activeDecisionProfile});
      if (!evaluated.ok) return {...emptyActions(), to_server: [{jsonrpc: PROTOCOL_VERSION, id: message.id, result: denyApprovalResult(message.method)}], to_client: [directiveNotification(evaluated)]};
      const directive = evaluated.value;
      const effectEvent = ledger.record({
        event_kind: "effect-decision",
        direction: "wrapper",
        method: message.method,
        rpc_id: message.id,
        thread_id: directive.thread_id,
        turn_id: directive.turn_id,
        item_id: directive.item_id,
        message_digest: digestValue(message),
        decision_digest: directive.decision_digest,
        effect_digest: directive.effect_digest,
      });
      rememberDecision("effect-evaluation", directive.thread_id, directive, effectEvent);
      if (directive.directive_kind === "block") {
        const denial = {jsonrpc: PROTOCOL_VERSION, id: message.id, result: evaluated.deny_result};
        ledger.record({event_kind: "approval-response-forwarded", direction: "wrapper-to-server", method: message.method, rpc_id: message.id, thread_id: directive.thread_id, turn_id: directive.turn_id, item_id: directive.item_id, message_digest: digestValue(denial), decision_digest: directive.decision_digest, effect_digest: directive.effect_digest});
        return {...emptyActions(), to_server: [denial], to_client: [directiveNotification(directive)]};
      }
      pendingApprovals.set(String(message.id), directive);
      return {...emptyActions(), to_client: directive.directive_kind === "gate" ? [message, directiveNotification(directive)] : [message]};
    }

    if (admitted.kind === "notification" && EVIDENCE_METHODS.includes(message.method)) {
      if (message.method === TURN_STARTED) bindTurnStarted(message);
      const identity = extractTurnIdentity(message);
      ledger.record({
        event_kind: message.method === TURN_COMPLETED ? "turn-completed-observed" : "lifecycle-observed",
        direction: "server-to-client",
        method: message.method,
        thread_id: identity.thread_id,
        turn_id: identity.turn_id,
        item_id: identity.item_id,
        message_digest: admitted.message_digest,
      });
      if (message.method === TURN_COMPLETED) {
        const recoveredTerminal = recoveredTerminalTurns.get(turnKey(identity.thread_id, identity.turn_id));
        if (recoveredTerminal) {
          ledger.record({event_kind: "recovered-terminal-notification-observed", direction: "server-to-client",
            method: TURN_COMPLETED, thread_id: identity.thread_id, turn_id: identity.turn_id,
            message_digest: admitted.message_digest, authority_effect: "none"});
          return {...emptyActions(), to_client: [message]};
        }
        const learningCompletion = learning.complete(message);
        if (!learningCompletion.ok) ledger.record({event_kind: "interaction-learning-rejected", direction: "wrapper", method: TURN_COMPLETED, reason_codes: learningCompletion.reason_codes});
        const completionKey = turnKey(identity.thread_id, identity.turn_id);
        const recoveredFrontier = completionFrontiers.get(completionKey);
        if (recoveredFrontier) {
          if (recoveredFrontier.frontier.subject_digest !== admitted.message_digest) {
            const mismatch = fail("completion-frontier-replay", ["reasoning.frontier-subject-mismatch"]);
            return {...emptyActions(), to_client: [message, directiveNotification(mismatch)]};
          }
          const persisted = recoveredFrontier.frontier.state;
          const persistedSemantic = persisted.semantic_completion;
          const persistedContinuation = persisted.continuation_result;
          const persistedDirective = persistedContinuation.ok ? persistedContinuation.value : persistedContinuation;
          ledger.record({event_kind: "reasoning-frontier-replayed", direction: "wrapper", method: TURN_COMPLETED, thread_id: identity.thread_id, turn_id: identity.turn_id, message_digest: admitted.message_digest, decision_digest: persisted.decision_digest, replay_digest: recoveredFrontier.frontier.frontier_digest});
          return {
            ...emptyActions(),
            to_client: [
              message,
              ...(persistedSemantic.notify ? [semanticNotification(persistedSemantic)] : []),
              directiveNotification(persistedDirective),
              successorNotification({kind: "replayed", turn_id: identity.turn_id, replay_digest: recoveredFrontier.frontier.frontier_digest, authority_effect: "none"}),
            ],
          };
        }
        const completionTurnState = activeTurnStates.get(completionKey) ?? null;
        const replayedCompletion = completionByTurn.has(completionKey);
        let intentRealization = null;
        if (completionTurnState?.intent_contract) {
          const surface = completionSurface(message);
          if (surface) {
            const assessed = assessIntentRealization(completionTurnState.intent_contract, {surface_text: surface});
            if (assessed.ok) {
              intentRealization = assessed.value;
              intentRealizationsByTurn.set(completionKey, intentRealization);
              ledger.record({event_kind: "intent-realization-assessed", direction: "wrapper", method: TURN_COMPLETED, thread_id: identity.thread_id, turn_id: identity.turn_id, intent_contract_digest: completionTurnState.intent_contract_digest, intent_realization_digest: intentRealization.assessment_digest, intent_realization_disposition: intentRealization.disposition});
            }
          }
        }
        const semantic = await assessSemanticCompletion(message);
        if (semantic.notify) {
          ledger.record({
            event_kind: semantic.disposition === "evaluated" ? "semantic-evaluation-completed" : `semantic-evaluation-${semantic.disposition}`,
            direction: "wrapper",
            method: TURN_COMPLETED,
            thread_id: identity.thread_id,
            turn_id: identity.turn_id,
            message_digest: admitted.message_digest,
            semantic_disposition: semantic.disposition,
            semantic_materialization_id: semantic.semantic_materialization_id,
            semantic_outcome: semantic.semantic_outcome,
            reasoning_receipt_digest: semantic.reasoning_receipt_digest,
            evaluator_calls: semantic.evaluator_calls,
            journal_cut_digest: semantic.reasoning_receipt_binding?.runtime_journal_cut_digest ?? null,
          });
        }
        const continuation = await assessCompletion(message, semantic);
        const directive = continuation.ok ? continuation.value : continuation;
        const continuationEvent = ledger.record({event_kind: "continuation-decision", direction: "wrapper", method: TURN_COMPLETED, thread_id: identity.thread_id, turn_id: identity.turn_id, message_digest: admitted.message_digest, decision_digest: directive.decision_digest ?? digestValue(directive)});
        rememberDecision("turn-continuation", identity.thread_id, directive, continuationEvent);
        const evolutionSignalEmission = await emitEvolutionSignals(message, completionTurnState, semantic, continuation, admitted.message_digest);
        if (evolutionSignalEmission.disposition !== "disabled" && evolutionSignalEmission.disposition !== "no-signals") {
          ledger.record({
            event_kind: "evolution-signals-assessed",
            direction: "wrapper",
            method: TURN_COMPLETED,
            thread_id: identity.thread_id,
            turn_id: identity.turn_id,
            message_digest: admitted.message_digest,
            signal_disposition: evolutionSignalEmission.disposition,
            signal_count: evolutionSignalEmission.signal_count,
            provider_calls: evolutionSignalEmission.provider_calls,
            sink_calls: evolutionSignalEmission.sink_calls,
            signal_refs: evolutionSignalEmission.signal_refs,
          });
        }
        const completionRecord = completionByThread.get(identity.thread_id)?.completion ?? {
          completion_id: `codex-turn:${identity.turn_id}`,
          status: message.params?.turn?.status ?? null,
          continuation_required: false,
          evidence_refs: [],
        };
        const completionFrontier = reasoningLedger.sealFrontier({
          frontier_key: completionFrontierKey(identity.thread_id, identity.turn_id),
          subject_digest: admitted.message_digest,
          consumer_ref: `codex-completion:${identity.thread_id}`,
          request_ref: `turn:${identity.turn_id}`,
          context_envelope_digest: completionTurnState?.context_envelope_digest ?? null,
          prior_reasoning_epoch_digest: completionTurnState?.reasoning_epoch_digest ?? null,
          provenance_refs: [
            `completion:${admitted.message_digest}`,
            ...(semantic.reasoning_receipt_digest ? [`reasoning-receipt:${semantic.reasoning_receipt_digest}`] : []),
            ...(directive.decision_digest ? [`continuation-decision:${directive.decision_digest}`] : []),
          ],
          state: {
            schema_version: "are.codex-completion-frontier-state/v1",
            thread_id: identity.thread_id,
            turn_id: identity.turn_id,
            completion_message_digest: admitted.message_digest,
            completion: completionRecord,
            semantic_completion: semantic,
            evolution_signal_emission: evolutionSignalEmission,
            intent_realization: intentRealization,
            continuation_result: continuation,
            decision_digest: directive.decision_digest ?? digestValue(directive),
            selected_proposal_digest: continuation.selected_proposal?.proposal_digest ?? null,
            automatic_successor_posture: continuation.ok && directive.directive_kind === "direct" && continuation.selected_proposal
              ? "committed-at-most-once-no-retry-after-recovery"
              : "not-applicable",
            authority_effect: "none",
          },
        });
        if (!completionFrontier.ok) {
          const stopped = fail("completion-frontier", completionFrontier.reason_codes, completionFrontier.residue);
          return {...emptyActions(), to_client: [message, ...(semantic.notify ? [semanticNotification(semantic)] : []), directiveNotification(stopped)]};
        }
        completionFrontiers.set(completionKey, completionFrontier);
        activeTurnStates.delete(completionKey);
        recoveredActiveTurnKeys.delete(completionKey);
        ledger.record({
          event_kind: "reasoning-state-checkpoint",
          direction: "wrapper",
          method: TURN_COMPLETED,
          thread_id: identity.thread_id,
          turn_id: identity.turn_id,
          reasoning_epoch_id: completionFrontier.epoch.epoch_id,
          reasoning_epoch_digest: completionFrontier.epoch.epoch_digest,
          checkpoint_digest: completionFrontier.checkpoint.checkpoint_digest,
          checkpoint_kind: "after-turn-completion",
          decision_digest: directive.decision_digest ?? digestValue(directive),
        });
        const actions = {...emptyActions(), to_client: [message, ...(semantic.notify ? [semanticNotification(semantic)] : []), directiveNotification(directive)]};
        if (!replayedCompletion && continuation.ok && directive.directive_kind === "direct" && continuation.selected_proposal) {
          const proposal = continuation.selected_proposal;
          const continuationBarrier = checkpointBoundary({
            checkpoint_kind: "before-continuation",
            event_kind: "continuation-selected",
            content: {
              thread_id: identity.thread_id,
              turn_id: identity.turn_id,
              decision_digest: directive.decision_digest,
              proposal_id: proposal.proposal_id,
              proposal_digest: proposal.proposal_digest,
            },
            subject_digest: proposal.proposal_digest,
            consumer_ref: `codex-continuation:${identity.thread_id}`,
            request_ref: `turn:${identity.turn_id}`,
          });
          if (!continuationBarrier.ok) {
            actions.to_client.push(successorNotification({kind: "stopped", proposal_id: proposal.proposal_id, checkpoint: continuationBarrier, authority_effect: "none"}));
            ledger.record({event_kind: "successor-stopped", direction: "wrapper", method: TURN_COMPLETED, thread_id: identity.thread_id, turn_id: identity.turn_id, decision_digest: directive.decision_digest, successor_proposal_id: proposal.proposal_id});
            ledger.record({event_kind: "turn-closed", direction: "wrapper", method: TURN_COMPLETED, thread_id: identity.thread_id, turn_id: identity.turn_id, decision_digest: directive.decision_digest ?? digestValue(directive)});
            ledger.evict();
            return actions;
          }
          ledger.record({
            event_kind: "reasoning-state-checkpoint",
            direction: "wrapper",
            method: TURN_COMPLETED,
            thread_id: identity.thread_id,
            turn_id: identity.turn_id,
            reasoning_epoch_id: continuationBarrier.epoch.epoch_id,
            reasoning_epoch_digest: continuationBarrier.epoch.epoch_digest,
            checkpoint_digest: continuationBarrier.checkpoint.checkpoint_digest,
            checkpoint_kind: "before-continuation",
            successor_proposal_id: proposal.proposal_id,
          });
          internalSequence += 1;
          const nextMessage = freezeResult({jsonrpc: PROTOCOL_VERSION, id: `ca2-successor-${internalSequence}`, method: TURN_START, params: proposal.next_turn.params});
          const successorThread = learningEnabled ? "learning-product" : nextMessage.params.threadId;
          let preflightResult;
          if ((learningEnabled || options.loaded_profile.objective_resolution?.enabled === true) && objectiveTurnsInFlight.has(successorThread)) {
            preflightResult = fail("objective-resolution", ["objective.concurrent-turn-in-progress"]);
          } else {
            if (learningEnabled || options.loaded_profile.objective_resolution?.enabled === true) objectiveTurnsInFlight.add(successorThread);
            try { preflightResult = await preflight(nextMessage, successorBinding(proposal)); }
            finally { objectiveTurnsInFlight.delete(successorThread); }
          }
          if (preflightResult.ok && preflightResult.action === "forward") {
            const intentBinding = resolveTurnBinding(nextMessage, successorBinding(proposal));
            const successorIntent = await prepareThreadIntent(nextMessage, preflightResult, intentBinding);
            const successorReasoning = successorIntent.ok
              ? prepareModelDispatch(nextMessage, preflightResult, intentBinding, successorIntent)
              : successorIntent;
            if (!successorReasoning.ok) {
              actions.to_client.push(successorNotification({kind: "stopped", proposal_id: proposal.proposal_id, reasoning_dispatch: successorReasoning, authority_effect: "none"}));
              ledger.record({event_kind: "successor-stopped", direction: "wrapper", method: TURN_COMPLETED, thread_id: identity.thread_id, turn_id: identity.turn_id, decision_digest: directive.decision_digest, successor_proposal_id: proposal.proposal_id});
              ledger.record({event_kind: "turn-closed", direction: "wrapper", method: TURN_COMPLETED, thread_id: identity.thread_id, turn_id: identity.turn_id, decision_digest: directive.decision_digest ?? digestValue(directive)});
              ledger.evict();
              return actions;
            }
            const rememberedSuccessor = rememberTurnStart(nextMessage, preflightResult, successorReasoning, successorIntent);
            if (!rememberedSuccessor.ok) {
              actions.to_client.push(successorNotification({kind: "stopped", proposal_id: proposal.proposal_id, semantic_state: rememberedSuccessor, authority_effect: "none"}));
              ledger.record({event_kind: "successor-stopped", direction: "wrapper", method: TURN_COMPLETED, thread_id: identity.thread_id, turn_id: identity.turn_id, decision_digest: directive.decision_digest, successor_proposal_id: proposal.proposal_id});
              ledger.record({event_kind: "turn-closed", direction: "wrapper", method: TURN_COMPLETED, thread_id: identity.thread_id, turn_id: identity.turn_id, decision_digest: directive.decision_digest ?? digestValue(directive)});
              ledger.evict();
              return actions;
            }
            let successorReceipt;
            try {
              successorReceipt = createCodexModelEntryReceipt({source: "generated",
                forwarded_message: successorReasoning.forwarded_message,
                semantic_state: pendingTurnStates.get(String(nextMessage.id)),
                semantic_state_digest: rememberedSuccessor.state_digest,
                reasoning_checkpoint_digest: rememberedSuccessor.checkpoint_digest,
                objective_lifecycle: preflightResult.objective_lifecycle});
            } catch {
              actions.to_client.push(successorNotification({kind: "stopped", proposal_id: proposal.proposal_id,
                reason_codes: ["model-entry.receipt-invalid"], authority_effect: "none"}));
              ledger.record({event_kind: "successor-stopped", direction: "wrapper", method: TURN_COMPLETED,
                thread_id: identity.thread_id, turn_id: identity.turn_id, decision_digest: directive.decision_digest,
                successor_proposal_id: proposal.proposal_id});
              ledger.evict();
              return actions;
            }
            internalRequests.add(String(nextMessage.id));
            ledger.record({event_kind: "preflight-decision", direction: "wrapper", method: TURN_START, rpc_id: nextMessage.id, thread_id: nextMessage.params.threadId, message_digest: digestValue(nextMessage), decision_digest: preflightResult.directive.decision_digest});
            ledger.record({event_kind: "reasoning-dispatch-verified", direction: "wrapper", method: TURN_START, rpc_id: nextMessage.id, thread_id: nextMessage.params.threadId, message_digest: successorReasoning.dispatch.message_digest, reasoning_epoch_id: successorReasoning.epoch.epoch_id, reasoning_epoch_digest: successorReasoning.epoch.epoch_digest, checkpoint_digest: successorReasoning.checkpoint.checkpoint_digest, checkpoint_kind: "before-model-request", dispatch_digest: successorReasoning.dispatch.dispatch_digest, dispatch_verification_digest: successorReasoning.verification.verification_digest, request_header_digest: successorReasoning.dispatch.request_header_digest});
            ledger.record({event_kind: "turn-start-forwarded", direction: "wrapper-to-server", method: TURN_START, rpc_id: nextMessage.id, thread_id: nextMessage.params.threadId, message_digest: digestValue(preflightResult.forwarded_message), decision_digest: preflightResult.directive.decision_digest});
            actions.to_server.push(successorReasoning.forwarded_message);
            if (successorReceipt) (actions.model_entry_receipts ??= []).push(successorReceipt);
            if (preflightResult.continuity_renderer?.projection) actions.to_client.push(continuityNotification(preflightResult.continuity_renderer.projection));
            actions.to_client.push(successorNotification({kind: "started", proposal_id: proposal.proposal_id, proposal_digest: proposal.proposal_digest, preflight_decision_digest: preflightResult.directive.decision_digest, authority_effect: "none"}));
            ledger.record({event_kind: "successor-started", direction: "wrapper", method: TURN_COMPLETED, thread_id: identity.thread_id, turn_id: identity.turn_id, decision_digest: directive.decision_digest, successor_proposal_id: proposal.proposal_id});
          } else {
            actions.to_client.push(successorNotification({kind: "stopped", proposal_id: proposal.proposal_id, preflight: preflightResult, authority_effect: "none"}));
            ledger.record({event_kind: "successor-stopped", direction: "wrapper", method: TURN_COMPLETED, thread_id: identity.thread_id, turn_id: identity.turn_id, decision_digest: directive.decision_digest, successor_proposal_id: proposal.proposal_id});
          }
        } else if (replayedCompletion) {
          const replayCut = ledger.cut({thread_id: identity.thread_id, turn_id: identity.turn_id});
          const replay = replayCut.ok ? ledger.replay(replayCut.value) : replayCut;
          actions.to_client.push(successorNotification({kind: "replayed", turn_id: identity.turn_id, replay_digest: replay.ok ? replay.value.replay_digest : null, authority_effect: "none"}));
        }
        ledger.record({event_kind: "turn-closed", direction: "wrapper", method: TURN_COMPLETED, thread_id: identity.thread_id, turn_id: identity.turn_id, decision_digest: directive.decision_digest ?? digestValue(directive)});
        ledger.evict();
        return actions;
      }
    }
    return {...emptyActions(), to_client: [message]};
  }

  const api = Object.freeze({
    processClientMessage: async (message, requestContext = {}) => {
      if ((!learningEnabled && options.loaded_profile.objective_resolution?.enabled !== true) || message?.method !== TURN_START) return processClientMessage(message, requestContext);
      const key = learningEnabled ? "learning-product" : message.params?.threadId;
      if (objectiveTurnsInFlight.has(key)) return {...emptyActions(), to_client: [jsonRpcError(message.id, -32078, "Objective turn is already in progress", {reason_codes: ["objective.concurrent-turn-in-progress"]})]};
      objectiveTurnsInFlight.add(key);
      try { return await processClientMessage(message, requestContext); }
      finally { objectiveTurnsInFlight.delete(key); }
    },
    processServerMessage,
    reconcileRecoveredTerminalTurn,
    historicalOwnedTurnCheckpoint,
    runLearningEvolution: learning.runEvolution,
    reconcileLearningEvolutionFeedback: learning.reconcileEvolutionFeedback,
    // Trusted Host source retirement, not a client/model RPC. The existing
    // learning owner checks exact thread/text/source identities, journals the
    // withdrawal and emits its verified feedback receipt; no lesson application.
    retireLearningFeedback: learning.retirePendingFeedback,
    inspectLearningState: learning.inspect,
    observeLearningFeedback: learning.observeFeedback,
    controlLearning: learning.control,
    prepareForEviction,
    recordCacheTelemetry,
    ledger,
    preparedPromptMatches: expected => {
      const state = preparedStateForQuery(expected);
      return !!state && (Object.hasOwn(expected ?? {}, 'input_digest')
        ? actualContinuationReference(expected) !== null : state.hosted_continuation_reference === undefined);
    },
    preparedContinuationReference: actualContinuationReference,
    preparedPromptWireBudget: (receipt, candidate) => {
      try {
        if (options.allow_acknowledged_prepared_prompts !== true || !verifyCodexModelEntryReceipt(receipt, {forwarded_message: candidate})) return null;
        const states = [...pendingTurnStates.values()].filter(state => digestValue(state) === receipt.semantic_state_digest);
        if (states.length !== 1) return null;
        const state = states[0];
        if (!currentPreparedState({thread_id: state.thread_id, request_binding_digest: state.request_binding_digest,
          prompt_sha256: state.transport_prompt_sha256, receipt})) return null;
        const budget = Math.min(options.loaded_profile.context_projection?.max_inline_bytes ?? 32768, 32768);
        if (!Number.isSafeInteger(budget) || budget < 1) return null;
        return freezeResult({schema_version: 'are.prepared-wire-budget/v1', source_message_digest: digestValue(candidate),
          receipt_digest: receipt.receipt_digest, budget_bytes: budget, hook_projection_bytes:
            preparedHookBytesForReceiptBytes(Buffer.byteLength(JSON.stringify(receipt), 'utf8'),
              {acknowledged: true, continuation: state.hosted_continuation_reference !== undefined}),
          mode: state.hosted_continuation_reference === undefined ? 'acknowledged-initial' : 'acknowledged-continuation', authority_effect: 'none'});
      } catch {return null;}
    },
    acknowledgedPreparedCheckpoint: expected => {
      const proof = acknowledgedPreparedCheckpoint(expected);
      return proof ? freezeResult({binding_checkpoint_digest: proof.binding_checkpoint_digest}) : null;
    },
    completedObjectiveOrigin,
    historicalTurnCheckpoint,
    captureHistoricalRecovery,
    prepareNormalRecoveryOwner,
    historicalCompletedObjectiveCheckpoint,
    observeReasoningThreads: (readContext = {}) => {
      const plans = reasoningLedger.snapshot().filter((event) => event.event_kind === 'plan-context-recorded');
      let sourceSnapshot;
      if (plans.length && typeof options.plan_source_observer === 'function') {
        try {sourceSnapshot = options.plan_source_observer(readContext);}
        catch {sourceSnapshot = {status: 'unverified-at-read', selection_digest: null, source_digests: null};}
      }
      return projectWrapperReasoningThreads({
        plan_source_snapshot: sourceSnapshot,
        retained_thread_refs: objectiveLifecycle.retainedThreadRefs(),
        objective_observer: thread_id => objectiveLifecycle.observeThread(thread_id),
        interpretation_observer: thread_id => objectiveLifecycle.observeInterpretation(thread_id),
        learning_observer: thread_id => learning.observeFeedback({thread_id}),
        semantic_observer: (thread_id, thread) => observeCodexSemanticCheckpoints({ledger: reasoningLedger,
          enabled: options.loaded_profile.semantic_evaluation?.enabled === true, thread_id, thread}),
        pending: [...pendingTurnStates.values()],
        active: [...activeTurnStates.values()].map((state) => ({...state,
          recovery_unverified: recoveredActiveTurnKeys.has(turnKey(state.thread_id, state.turn_id))})),
        recovered_terminal: [...recoveredTerminalTurns.values()],
        frontiers: reasoningLedger.frontiers(),
        plan_contexts: plans,
      });
    },
    recoveredTerminalTurnProof: (threadId, turnRef) => {
      if (closed || !nonEmptyString(threadId) || !/^[0-9a-f]{64}$/.test(turnRef ?? "")) return null;
      const matches = [...recoveredTerminalTurns.values()].filter(state =>
        state.thread_id === threadId && digestValue(state.turn_id) === turnRef);
      if (matches.length !== 1) return null;
      const state = matches[0], key = turnKey(threadId, state.turn_id);
      if (completionFrontiers.has(key) || !/^[0-9a-f]{64}$/.test(state.request_binding_digest ?? "")) return null;
      const events = reasoningLedger.snapshot().filter(event =>
        event.sequence === state.recovery_terminal_event_sequence
        && event.event_digest === state.recovery_semantic_receipt_digest
        && event.event_kind === "semantic-turn-recovery-terminal");
      if (events.length !== 1) return null;
      const event = events[0], content = event.content;
      if (content?.thread_id !== threadId || content.turn_id !== state.turn_id
        || content.thread_ref !== `backend-thread:${digestValue(threadId)}` || content.turn_ref !== turnRef
        || content.state_digest !== bindingStateDigests.get(key)
        || content.host_status !== state.recovery_terminal_status
        || !["completed", "interrupted", "failed"].includes(content.host_status)
        || content.host_observation_digest !== state.recovery_host_observation_digest
        || !/^[0-9a-f]{64}$/.test(content.host_observation_digest ?? "")
        || content.authority_effect !== "none") return null;
      const checkpoints = reasoningLedger.checkpoints().filter(checkpoint =>
        checkpoint.checkpoint_kind === "manual" && checkpoint.subject_digest === digestValue(content)
        && reasoningLedger.getEpoch(checkpoint.epoch_digest)?.event_digests?.includes(event.event_digest));
      if (checkpoints.length !== 1) return null;
      return freezeResult({thread_ref: content.thread_ref, turn_ref: turnRef, turn_status: content.host_status,
        request_binding_digest: state.request_binding_digest,
        semantic_receipt_digest: event.event_digest, checkpoint_digest: checkpoints[0].checkpoint_digest,
        host_observation_digest: content.host_observation_digest, authority_effect: "none"});
    },
    completedTurnProof: (threadId, turnRef) => {
      if (!nonEmptyString(threadId) || !/^[0-9a-f]{64}$/.test(turnRef ?? "")) return null;
      const matches = [...completionFrontiers.values()].filter((entry) =>
        entry?.frontier?.state?.thread_id === threadId
        && digestValue(entry.frontier.state.turn_id) === turnRef);
      if (matches.length !== 1) return null;
      const entry = matches[0];
      const status = entry.frontier.state.completion?.status;
      if (!["completed", "failed", "interrupted"].includes(status)
        || !/^[0-9a-f]{64}$/.test(entry.frontier.frontier_digest ?? "")
        || !/^[0-9a-f]{64}$/.test(entry.checkpoint?.checkpoint_digest ?? "")) return null;
      return freezeResult({thread_ref: `backend-thread:${digestValue(threadId)}`, turn_ref: turnRef,
        turn_status: status, frontier_digest: entry.frontier.frontier_digest,
        checkpoint_digest: entry.checkpoint.checkpoint_digest, authority_effect: "none"});
    },
    observeDecisions: () => projectWrapperDecisionTrace(recentDecisionEvents),
    close: () => {
      if (closed) return freezeResult({ok: true, disposition: "already-closed", authority_effect: "none"});
      if(historicalCapture)wrapperHistoryCaptures.delete(historicalCapture);historicalCapture=null;
      normalRecoveryOwner?.close();
      const ledgerResult = reasoningLedger.close();
      const lockResult = reasoningWriterLock?.release() ?? null;
      closed = true;
      return freezeResult({ok: ledgerResult?.ok !== false && lockResult?.ok !== false, disposition: "closed", ledger: ledgerResult, writer_lock: lockResult, authority_effect: "none"});
    },
    inspectState: () => freezeResult({
      context_dependencies: {
        definition_catalog: isRecord(options.definition_catalog)
          ? "available-inline"
          : contextModulePort?.capability_ids?.includes("context.definition-catalog/v1") ? "available-module" : "unavailable",
        ontology_snapshot: isRecord(options.ontology_snapshot)
          ? "available-inline"
          : contextModulePort?.capability_ids?.includes("context.ontology-snapshot/v1") ? "available-module" : "unavailable",
      },
      pending_approval_ids: [...pendingApprovals.keys()].sort(),
      decision_observation_persistence_failure: decisionObservationPersistenceFailure,
      proposal_thread_ids: [...proposalsByThread.keys()].sort(),
      current_view_consumers: [...currentViews.keys()].sort(),
      current_context_epochs: [...currentViews.entries()].map(([consumer, state]) => ({consumer, view_id: state.view.view_id, view_lane: state.view.lane, context_epoch_id: state.envelope.context_epoch_id, freshness_state: state.envelope.freshness_state, content_projection_digest: state.envelope.content_projection_digest, projection_reused: state.envelope.projection_reuse_receipt !== null, projection_reuse_receipt_digest: state.envelope.projection_reuse_receipt?.receipt_digest ?? null})).sort((a, b) => a.consumer.localeCompare(b.consumer)),
      completion_thread_ids: [...completionByThread.keys()].sort(),
      pending_semantic_rpc_ids: [...pendingTurnStates.keys()].sort(),
      pending_steer_rpc_ids: [...pendingSteers.keys()].sort(),
      degraded_steer_threads: [...degradedSteerThreads].sort(),
      active_semantic_turn_ids: [...activeTurnStates.values()].map((state) => state.turn_id).sort(),
      semantic_completion_turn_ids: [...semanticCompletions.keys()].sort(),
      evolution_signal_turn_ids: [...evolutionSignalEmissions.keys()].sort(),
      intent_contract_threads: [...intentContractsByThread.entries()].map(([thread_id, contract]) => ({thread_id, intent_contract_digest: contract.intent_contract_digest, predecessor_contract_digest: contract.predecessor_contract_digest})).sort((a, b) => a.thread_id.localeCompare(b.thread_id)),
      intent_realization_turn_ids: [...intentRealizationsByTurn.keys()].sort(),
      objective_states: objectiveLifecycle.inspect(),
      completion_turn_ids: [...completionByTurn.keys()].sort(),
      completion_frontier_turn_ids: [...completionFrontiers.keys()].sort(),
      cache_affinity_consumers: [...cacheAffinityByConsumer.entries()].map(([consumer, value]) => ({consumer, posture: value.assessment.posture, exact_prefix_reuse: value.assessment.exact_prefix_reuse, reusable_prefix_bytes: value.assessment.reusable_prefix_bytes, reused_prefix_bytes: value.assessment.reused_prefix_bytes, invalidation_reasons: value.assessment.invalidation_reasons, projection_digest: value.projection.projection_digest, exact_prefix_digest: value.projection.exact_prefix_digest, provider_ref: value.projection.stable_request_prefix.provider_ref, model_ref: value.projection.stable_request_prefix.model_ref, assessment_digest: value.assessment.assessment_digest, context_bound_reuse_disposition: value.receipt.disposition, context_bound_reuse_receipt_digest: value.receipt.receipt_digest, refresh_assessment_digest: value.receipt.refresh_assessment_digest, selected_dependencies_digest: value.receipt.selected_dependencies_digest, cache_hit_posture: value.telemetry?.cache_hit_posture ?? value.assessment.cache_hit_posture, observed_input_tokens: value.telemetry?.observed_input_tokens ?? null, observed_cached_input_tokens: value.telemetry?.observed_cached_input_tokens ?? null, observed_token_savings: value.telemetry?.observed_token_savings ?? value.assessment.observed_token_savings, observed_time_savings_ms: value.telemetry?.observed_time_savings_ms ?? value.assessment.observed_time_savings_ms, cache_telemetry_observation_digest: value.telemetry?.observation_digest ?? null})).sort((a, b) => a.consumer.localeCompare(b.consumer)),
      context_window_telemetry: contextWindowTracker.snapshot(),
      reasoning_evolution_consumers: [...reasoningEpochByConsumer.entries()].map(([consumer, epoch]) => ({consumer, epoch_id: epoch.epoch_id, epoch_digest: epoch.epoch_digest, event_count: epoch.event_digests.length})).sort((a, b) => a.consumer.localeCompare(b.consumer)),
      runtime_journal: ledger.inspect(),
      reasoning_state: reasoningLedger.inspect(),
      reasoning_state_writer_lock: reasoningWriterLock?.inspect() ?? null,
      authority_effect: "none",
    }),
  });
  codexWrapperInstances.add(api);
  return api;
}
