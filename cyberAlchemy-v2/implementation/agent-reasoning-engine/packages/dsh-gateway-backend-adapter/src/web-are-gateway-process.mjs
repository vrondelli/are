import {createFileGatewaySessionStore}
  from "../../codex-app-server-wrapper/src/gateway-session-store.mjs";
import {prepareAreRepositoryWebPrompt} from "./web-prompt-permit.mjs";
import {createDshOwnedPreparationRuntime} from "./web-owned-preparation.mjs";
import {validModelContextSizeDiagnostic} from './web-model-context-batch.mjs';
import {acquireReasoningStateWriterLock, recoverReasoningStateLedger}
  from "../../reasoning-state-runtime/index.mjs";
import {validateDshEvolutionSignalPath} from './web-gateway-journal-worker.mjs';
import {createGatewayEvolutionSignalIntake} from '../../evolution-runtime/src/gateway-signal-intake.mjs';
import {readProviderHandoffObservation} from '../../codex-app-server-wrapper/src/provider-handoff-observation.mjs';
import {createDshOwnedProviderEndpoint, loadDshOwnedSemanticSelection, takeDshProviderToken, validDshProviderCredentials} from './web-provider-selection.mjs';

export const DSH_WEB_ARE_GATEWAY_PROCESS_SCHEMA = "are.dsh-web-gateway-process/v1";

const STORE_METHODS = new Set(["append", "compact", "getSession", "inspect",
  "hasFaultedSession", "hasIncompleteHistoryAudit"]);
const LEARNING_METHODS = new Set(['recordLearningDispatch', 'completeLearningTurn',
  'ingestLearningFeedback', 'readLearningFeedback', 'readLearningEvolutionFeedback', 'recordLearningModelEntry', 'reviewLearningFeedback']);

if (process.argv[2] === "--are-dsh-web-gateway-process") {
  const path = process.argv[3];
  const storeId = process.argv[4];
  let store;
  let objectiveLedger;
  let objectiveLock;
  let ownedPreparation;
  let evolutionIntake;
  let providerEndpoint;
  let preparations = Promise.resolve();
  let closing = false;
  try {
    const providerToken = takeDshProviderToken(process.env);
    if (typeof path !== "string" || !path || typeof storeId !== "string" || !storeId) {
      throw new Error("dsh-web.gateway-process-arguments-invalid");
    }
    const learningConfiguration = JSON.parse(process.argv[7] ?? '{"enabled":false}');
    const evolutionSignalLog = JSON.parse(process.argv[8] ?? 'null');
    const providerSelection = JSON.parse(process.argv[9] ?? 'null');
    const semanticSelection = JSON.parse(process.argv[10] ?? 'null');
    const semantic = semanticSelection === null ? null : loadDshOwnedSemanticSelection(semanticSelection);
    if (semantic && providerSelection === null) throw new Error('dsh-web.semantic-provider-required');
    if (!validDshProviderCredentials(providerSelection, providerToken)) {
      throw new Error('dsh-web.provider-startup-denied');
    }
    // Validate/create before acquiring journals. Client construction opens no
    // socket; authentication/context delivery happens only at a real callback.
    if (providerSelection !== null) {
      try {providerEndpoint = createDshOwnedProviderEndpoint({descriptor: providerSelection, token: providerToken,
        semantic_selection: semanticSelection});}
      catch {throw new Error('dsh-web.provider-startup-denied');}
    }
    if (evolutionSignalLog !== null) {
      if (learningConfiguration?.enabled !== true || learningConfiguration?.policy?.mode !== 'observe')
        throw new Error('dsh-web.evolution-observe-required');
      validateDshEvolutionSignalPath({path, evolution_signal_log: evolutionSignalLog});
    }
    store = createFileGatewaySessionStore({path, store_id: storeId});
    const ledgerPath = `${path}.objectives.jsonl`;
    const locked = acquireReasoningStateWriterLock({path: ledgerPath,
      owner_id: `dsh-objectives:${storeId}:${process.pid}`});
    if (!locked.ok) throw new Error(`dsh-web.objective-lock-failed:${locked.reason_codes.join("+")}`);
    objectiveLock = locked.lock;
    const recovered = recoverReasoningStateLedger({path: ledgerPath, ledger_id: `dsh-objectives:${storeId}`});
    if (!recovered.ok) throw new Error(`dsh-web.objective-recovery-failed:${recovered.reason_codes.join("+")}`);
    objectiveLedger = recovered.ledger;
    ownedPreparation = createDshOwnedPreparationRuntime({session_store: store, ledger: objectiveLedger,
      requirement_seed: JSON.parse(process.argv[5] ?? "null"),
      plan_selection: JSON.parse(process.argv[6] ?? "null"),
      learning_configuration: learningConfiguration,
      ...(semantic ? {semantic_capsule: semantic.capsule, semantic_configuration: {
        enabled: true, trigger: 'turn/end', provider_timeout_ms: providerEndpoint.inspect().limits.timeout_ms}} : {}),
      ...(providerEndpoint ? {provider_bindings: providerEndpoint.bindings(),
        provider_timeout_ms: providerEndpoint.inspect().limits.timeout_ms} : {}),
      learning_evolution: evolutionSignalLog === null ? {} : {feedback_sink: receipt => evolutionIntake.feedback_sink(receipt)}});
    // Retained owner/mode checks precede inbox acquisition/reconciliation.
    // Only this private process owns the optional writer; no model/cycle starts.
    if (evolutionSignalLog !== null) {
      try {
        evolutionIntake = createGatewayEvolutionSignalIntake({log_path: evolutionSignalLog});
      } catch {throw new Error('dsh-web.evolution-inbox-startup-failed');}
      ownedPreparation.reconcileLearningEvolutionFeedback();
    }
    process.send?.({schema_version: DSH_WEB_ARE_GATEWAY_PROCESS_SCHEMA,
      kind: "ready", process_id: process.pid});
  } catch (error) {
    providerEndpoint?.close();
    evolutionIntake?.close();
    objectiveLedger?.close();
    objectiveLock?.release();
    store?.close();
    process.send?.({schema_version: DSH_WEB_ARE_GATEWAY_PROCESS_SCHEMA,
      kind: "startup-failed", reason: error?.message ?? "dsh-web.gateway-process-start-failed"},
    () => process.exit(1));
  }
  if (store && ownedPreparation) {
    process.on("disconnect", () => {
      try { providerEndpoint?.close(); evolutionIntake?.close(); objectiveLedger.close(); objectiveLock.release(); store.close(); }
      finally { process.exit(0); }
    });
    process.on("message", async (message) => {
      if (closing || message?.schema_version !== DSH_WEB_ARE_GATEWAY_PROCESS_SCHEMA
        || !Number.isSafeInteger(message.id) || message.id < 1
        || typeof message.method !== "string" || !Array.isArray(message.args)) {
        process.exit(1);
      }
      let response;
      try {
        if (message.method === "prepare") {
          if (message.args.length !== 1) throw new Error("dsh-web.gateway-prepare-arguments-invalid");
          const input = message.args[0];
          const work = preparations.then(() => input?.owned_binding === undefined
            ? prepareAreRepositoryWebPrompt(input) : ownedPreparation.prepare(input));
          preparations = work.catch(() => {});
          response = {ok: true, value: await work};
        } else if (message.method === 'completeSemanticTurn' || LEARNING_METHODS.has(message.method)) {
          if (message.args.length !== 1 || !message.args[0]
            || Buffer.byteLength(JSON.stringify(message.args[0])) > 512 * 1024) {
            throw new Error(message.method === 'completeSemanticTurn' ? 'dsh-semantic.ipc-input-invalid' : 'dsh-learning.ipc-input-invalid');
          }
          const work = preparations.then(() => ownedPreparation[message.method](message.args[0]));
          preparations = work.catch(() => {});
          response = {ok: true, value: await work};
        } else if (message.method === 'inspectProviderHandoff') {
          if (message.args.length !== 0) throw new Error('dsh-web.gateway-read-arguments-invalid');
          response = {ok: true, value: readProviderHandoffObservation({
            owned_binding_inspector: providerEndpoint ? ownedPreparation.inspectProviderBindings : null,
            endpoint_inspector: providerEndpoint ? providerEndpoint.inspect : null})};
        } else if (message.method === 'readPlan' || message.method === 'readSemanticObservation') {
          if (message.args.length !== 1) throw new Error('dsh-web.gateway-read-arguments-invalid');
          response = {ok: true, value: ownedPreparation[message.method](message.args[0])};
        } else if (message.method === "close") {
          if (message.args.length !== 0) throw new Error("dsh-web.gateway-close-arguments-invalid");
          closing = true;
          // Cancel local pending endpoint calls before waiting for preparation;
          // this does not claim the peer's already-delivered work is quiescent.
          providerEndpoint?.close();
          await preparations;
          evolutionIntake?.close();
          objectiveLedger.close();
          objectiveLock.release();
          store.close();
          response = {ok: true, value: null};
        } else if (STORE_METHODS.has(message.method)) {
          response = {ok: true, value: store[message.method](...message.args)};
        } else throw new Error("dsh-web.gateway-process-method-invalid");
      } catch (error) {
        response = {ok: false, reason: message.method === "prepare"
          ? "dsh-web.gateway-preparation-denied"
          : error?.message ?? "dsh-web.gateway-process-call-failed",
          ...(message.method === 'prepare' && validModelContextSizeDiagnostic(error?.size_diagnostic)
            ? {size_diagnostic: error.size_diagnostic} : {})};
      }
      process.send?.({schema_version: DSH_WEB_ARE_GATEWAY_PROCESS_SCHEMA,
        kind: "response", id: message.id, ...response}, () => {
        // Pending preparation responses may settle during shutdown. Only the
        // close acknowledgement may terminate the process; a cancelled prepare
        // must not race cleanup and turn an orderly close into exit(1).
        if (closing && message.method === 'close') process.exit(response.ok ? 0 : 1);
      });
    });
  }
}
