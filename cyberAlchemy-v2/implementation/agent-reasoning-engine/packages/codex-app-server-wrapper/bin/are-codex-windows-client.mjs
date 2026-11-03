#!/usr/bin/env node
import {randomBytes} from "node:crypto";
import {readFileSync, writeFileSync} from "node:fs";
import {dirname, resolve} from "node:path";
import {PassThrough} from "node:stream";
import {fileURLToPath, pathToFileURL} from "node:url";

import {
  AppServerRpcError,
  connectGatewayRpcTransport,
  createAppServerRpcClient,
  createApprovalBroker,
  createElicitationBroker,
  createUserInputBroker,
  createWindowsClientHost,
} from "../index.mjs";
import {resolveGatewayIpcPath} from "../src/local-ipc.mjs";
import {createGatewayHostedEffectAssessor, createHostedEffectApprovalAdapter,
  createHostedEffectBroker, createHostedEffectDynamicToolHandler} from "../src/hosted-effect-broker.mjs";
import {createGatewayHostedEffectCommandDispatcher,
  createHostedEffectCommandExecutor} from "../src/hosted-effect-execution.mjs";
import {createFileHostedEffectJournal} from "../src/hosted-effect-journal.mjs";
import {HOSTED_EFFECT_TOOL_NAME} from "../src/host-method-policy.mjs";
import {resolveHostedEffectRoot} from "../src/hosted-effect-root.mjs";
import {createWindowsClientRecoveryState} from "../src/windows-client-recovery-state.mjs";
import {startHostedHookControl} from "../../../src/hosted-hook-control.mjs";
import {loadPromptContinuationBinding} from "../../../src/prompt-continuation-binding.mjs";
import {createHostedContinuationOwner} from '../../../src/hosted-continuation-owner.mjs';
import {createHostedPreparedPromptOwner} from '../../../src/hosted-prepared-prompt-owner.mjs';
import {validateHostedMcpHookProfile} from "../src/hosted-hook-profile.mjs";
import {GATEWAY_CONNECTION_EPOCH_GET} from '../src/gateway.mjs';
import {digestValue, freezeResult} from '../src/canonical.mjs';
import {createGatewayTurnRejectionReader} from '../src/turn-rejection-proof.mjs';
import {WINDOWS_CLIENT_INITIALIZE_PARAMS} from '../src/windows-client-host.mjs';
import {GATEWAY_COMPLETED_OBJECTIVE_GET} from '../src/completed-objective-origin.mjs';
import {decide} from '../../../src/decision-cli.mjs';
import {isOwnedManagedHistoryConfiguration} from '../src/managed-history-owner.mjs';
import {openOwnedRecoveredGatewayClient} from '../src/owned-recovered-gateway-client.mjs';
import {isOwnedCodexGatewayBoot} from './are-codex-gateway.mjs';


const clientBootOwners = new WeakSet();
export const isOwnedCodexHostedClientBoot = owner => clientBootOwners.has(owner);
class ClientBootFailure extends Error {constructor(exitCode) {super('windows-client.startup-refused'); this.exit_code = exitCode;}}

export async function startCodexHostedClientOwner(argv = process.argv.slice(2), options = {}) {
  if (!Array.isArray(argv) || argv.some(value => typeof value !== 'string')
    || !options || Reflect.ownKeys(options).some(key => !['environment', 'gateway_owner', 'history_owner'].includes(key)
      || !Object.hasOwn(Object.getOwnPropertyDescriptor(options, key), 'value'))
    || (options.history_owner !== undefined || options.gateway_owner !== undefined)
      && (!isOwnedManagedHistoryConfiguration(options.history_owner) || !isOwnedCodexGatewayBoot(options.gateway_owner)
        || options.gateway_owner.history_owner !== options.history_owner))
    throw new TypeError('windows-client.owner-input-invalid');
  const args = [...argv];
  const environment = Object.freeze({...options.environment ?? process.env});
function argument(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
}

function has(name) {
  return args.includes(name);
}

function list(name) {
  return String(argument(name) ?? "").split(",").map((value) => value.trim()).filter(Boolean);
}

const socket = argument("--socket");
const repositoryRoot = argument("--repository-root");
const hookConnectionPath = argument("--hook-connection-file");
const promptContextPath = argument("--hook-prompt-context-file");
const useContinuationState = has('--hook-continuation-state');
const usePreparedPrompts = has('--hook-prepared-prompts');
const useAcknowledgedPrompts = has('--hook-acknowledged-prompts');
const useTurnRetirement = has('--hook-retire-rejected-turns');
const useOriginAssociations = has('--hook-origin-associations');
if (options.history_owner && (!useOriginAssociations || !useTurnRetirement || !useAcknowledgedPrompts
  || argument('--state-file') !== options.history_owner.state_path)) throw new ClientBootFailure(2);
const bindHookFiles=has('--hook-bind-file-changes');
const probeUnverifiedWindowsHooks = has("--probe-unverified-windows-hooks");
const requireMcpHookRelay = has("--require-mcp-hook-relay");
const hookProfile = requireMcpHookRelay
  ? validateHostedMcpHookProfile(environment.CODEX_HOME) : null;
const requireRestrictedMcpCatalog = has("--require-restricted-mcp-catalog");
const allowHostedEffects = has("--allow-hosted-effects");
if (process.platform === "win32" && allowHostedEffects) {
  process.stderr.write(`${JSON.stringify({schema_version: "are.codex-windows-client-start-failure/v1",
    reason: "windows-client.hosted-effect-sandbox-unverified", authority_effect: "none"})}\n`);
  throw new ClientBootFailure(2);
}
const guardedTextMarker = environment.ARE_MANAGED_GUARDED_TEXT_ONLY;
const guardedTextOnly = guardedTextMarker === "bound-by-managed-launcher/v1";
const guardedUserInputPlanMarker = environment.ARE_MANAGED_GUARDED_USER_INPUT_PLAN;
const guardedUserInputPlan = guardedUserInputPlanMarker === "bound-by-managed-launcher/v1";
const guardedPlanModel = environment.ARE_MANAGED_GUARDED_PLAN_MODEL;
const managedIpcMarker = environment.ARE_MANAGED_IPC_REQUIRED;
const managedIpcRequired = managedIpcMarker === "bound-by-managed-launcher/v1";
const managedRequirementTrackingPosture = environment.ARE_MANAGED_REQUIREMENT_TRACKING_POSTURE;
const hostedEffectRootArg = argument("--hosted-effect-root");
const simulateUnsupportedHistory = has("--simulate-unsupported-history");
const dropSteerRpcResponseMarker = environment.ARE_INTEGRATION_TEST_DROP_STEER_RPC_RESPONSE;
const dropSteerRpcResponse = dropSteerRpcResponseMarker === "1";
if (!socket || !repositoryRoot || (has("--hook-connection-file") && !hookConnectionPath)
  || (has("--hook-prompt-context-file") && (!promptContextPath || !hookConnectionPath))
  || (useContinuationState && (!hookConnectionPath || !argument('--state-file') || promptContextPath || has('--initialize-only')))
  || (bindHookFiles && !useContinuationState)
  || (usePreparedPrompts && (!useContinuationState || !requireMcpHookRelay || !requireRestrictedMcpCatalog))
  || (useAcknowledgedPrompts && !usePreparedPrompts)
  || (useTurnRetirement && !useAcknowledgedPrompts)
  || (useOriginAssociations && (!useTurnRetirement || process.platform==='win32'))
  || (hookConnectionPath && has("--initialize-only"))
  || (requireMcpHookRelay && !hookConnectionPath)
  || (allowHostedEffects && (!argument("--state-file") || has("--initialize-only")))
  || (allowHostedEffects !== Boolean(hostedEffectRootArg))
  || (managedIpcMarker !== undefined && (!managedIpcRequired || !process.connected))
  || (managedRequirementTrackingPosture !== undefined
    && (!managedIpcRequired || !process.connected
      || !["enabled", "disabled", "unverified"].includes(managedRequirementTrackingPosture)))
  || (probeUnverifiedWindowsHooks && (process.platform !== "win32"
    || environment.ARE_INTEGRATION_TEST_MODE !== "1" || !hookConnectionPath))
  || (guardedTextMarker !== undefined && (!guardedTextOnly
    || !["win32", "linux"].includes(process.platform)
    || !process.connected || !requireRestrictedMcpCatalog || allowHostedEffects || probeUnverifiedWindowsHooks))
  || (guardedUserInputPlanMarker !== undefined && (!guardedUserInputPlan || !guardedTextOnly
    || !managedIpcRequired || allowHostedEffects))
  || (guardedUserInputPlan
    ? (typeof guardedPlanModel !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(guardedPlanModel))
    : guardedPlanModel !== undefined)
  || (simulateUnsupportedHistory && (environment.ARE_INTEGRATION_TEST_MODE !== "1" || !argument("--state-file")))
  || (dropSteerRpcResponseMarker !== undefined && (!dropSteerRpcResponse
    || process.platform !== "win32" || environment.ARE_INTEGRATION_TEST_MODE !== "1"
    || !managedIpcRequired || !process.connected || !argument("--state-file")))) {
  process.stderr.write("Usage: are-codex-windows-client --socket <gateway.sock> --repository-root <root> [--state-file <private-path>] [--hook-connection-file <new-private-path> --require-mcp-hook-relay] [--hook-prompt-context-file <private-exact-turn-binding> | --hook-continuation-state [--hook-bind-file-changes]] [--require-restricted-mcp-catalog] [--cwd <path>] [--allow-hosted-effects --hosted-effect-root <selected-checkout>] [--host 127.0.0.1] [--port 4317] [--token <token>] [--tls-key <path> --tls-cert <path> --allowed-origins <origin,...>] [--frame-ancestors <source,...>] [--initialize-only]\n");
  if(useOriginAssociations)process.stderr.write('Origin associations require POSIX, --hook-retire-rejected-turns, acknowledged prepared prompts, continuation state and the restricted MCP hook relay.\n');
  throw new ClientBootFailure(2);
} else {
  const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const consumerId = "codex:human-chat";
  let recoveryState = null;
  let host = null;
  let transport = null;
  let hookControl = null;
  let continuationOwner = null;
  let preparedPromptOwner = null;
  let effectJournal = null;
  let hostedEffectRoot = null;
  let hostOptions = null;
  let rejectionReader = null;
  let originRpc = null;
  let recoveredClient = null, quarantine = null, coldWrapper = null, heldStartup = false;
  let closing = null, currentOwner = null, activeRpc = null;
  const close = () => {
    if (closing) return closing;
    if (currentOwner) clientBootOwners.delete(currentOwner);
    closing = (async () => {
      const failures = [];
      for (const resource of [hookControl, preparedPromptOwner, continuationOwner, host, transport, recoveredClient,
        quarantine, coldWrapper, effectJournal, options.history_owner ?? recoveryState]) {
        try {const result = await resource?.close(); if (result?.ok === false) throw Error('windows-client.cleanup-refused');}
        catch (error) {failures.push(error);}
      }
      if (failures.length) throw new AggregateError(failures, 'windows-client.cleanup-unconfirmed');
    })();
    return closing;
  };
  const own = (ready, initializeOnly = false) => {
    currentOwner = Object.freeze({host, recovery_state: recoveryState, rpc: activeRpc,
      transport, hook_control: hookControl, continuation_owner: continuationOwner,
      prepared_prompt_owner: preparedPromptOwner, ready: freezeResult(ready),
      initialize_only: initializeOnly, managed_ipc_required: managedIpcRequired, close});
    clientBootOwners.add(currentOwner); return currentOwner;
  };
  try {
    if (allowHostedEffects) hostedEffectRoot = resolveHostedEffectRoot({repository_root: resolve(repositoryRoot),
      effect_root: hostedEffectRootArg});
    if (options.history_owner) {
      const historyStartup = options.gateway_owner.gateway.owned_history_startup_state();
      heldStartup = historyStartup.held_recovery_required;
      recoveryState = options.history_owner.create_state(heldStartup ? 'held' : 'ordinary');
    } else recoveryState = argument("--state-file") ? createWindowsClientRecoveryState({path: argument("--state-file"), consumer_id: consumerId,
      ...(useTurnRetirement?{retirement_phase:true,read_turn_rejection:query=>{
        if(!rejectionReader)throw Error('windows-client.retirement-reader-unavailable');
        return rejectionReader(query);
      }}:{}),
      ...(useOriginAssociations?{origin_association_phase:true,read_completed_objective:query=>{
        if(!originRpc)throw Error('windows-client.origin-reader-unavailable');
        return originRpc.request(GATEWAY_COMPLETED_OBJECTIVE_GET,query);
      },evaluate_source_route:source=>decide('route',source)}:{}),
      ...(useAcknowledgedPrompts ? {acknowledgement_phase: true, require_admission_rendezvous: true, defer_connection_binding: true} : {})}) : null;
    if (allowHostedEffects) effectJournal = createFileHostedEffectJournal({state_dir: dirname(resolve(argument("--state-file")))});
    const approvalBroker = createApprovalBroker();
    const userInputBroker = createUserInputBroker();
    const elicitationBroker = createElicitationBroker();
    const tlsKey = argument("--tls-key");
    const tlsCert = argument("--tls-cert");
    if ((tlsKey === null) !== (tlsCert === null)) throw new TypeError("--tls-key and --tls-cert must be supplied together.");
    hostOptions = {
      approval_broker: approvalBroker,
      user_input_broker: userInputBroker,
      elicitation_broker: elicitationBroker,
      recovery_state: recoveryState,
      persist_empty_threads: Boolean(options.history_owner),
      require_prepared_prompts: usePreparedPrompts,
      require_acknowledged_prepared_prompts: useAcknowledgedPrompts,
      require_turn_retirement: useTurnRetirement,
      require_origin_associations: useOriginAssociations,
      repository_root: resolve(repositoryRoot),
      default_cwd: resolve(argument("--cwd") ?? repositoryRoot),
      assets_directory: resolve(packageRoot, "client"),
      host: argument("--host") ?? "127.0.0.1",
      port: Number(argument("--port") ?? 4317),
      token: argument("--token") ?? randomBytes(32).toString("base64url"),
      observation_token: environment.ARE_HOSTED_REJOIN_OBSERVATION_TOKEN ?? null,
      ...(tlsKey && tlsCert ? {tls: {key: readFileSync(resolve(tlsKey), "utf8"), cert: readFileSync(resolve(tlsCert), "utf8")}} : {}),
      allowed_origins: list("--allowed-origins"),
      frame_ancestors: list("--frame-ancestors"),
      turn_execution_blocked_reason: process.platform === "win32" && !probeUnverifiedWindowsHooks && !guardedTextOnly
        ? "windows-client.hook-boundary-unverified" : null,
      require_mcp_hook_relay: requireMcpHookRelay,
      hook_profile_source_path: hookProfile?.path ?? null,
      require_restricted_mcp_catalog: requireRestrictedMcpCatalog,
      guarded_user_input_plan: guardedUserInputPlan,
      guarded_plan_model: guardedPlanModel ?? null,
      hosted_input_attestation_available: Boolean(environment.ARE_HOSTED_INPUT_ATTESTATION_KEY),
      requirement_tracking_posture: managedRequirementTrackingPosture ?? "unverified",
      allow_hosted_effect_tool: allowHostedEffects,
      ...(allowHostedEffects ? {hosted_effect_root: hostedEffectRoot.root,
        hosted_effect_journal: effectJournal} : {}),
    };
    if (heldStartup) {
      quarantine = options.gateway_owner.gateway.begin_held_recovery_quarantine(
        options.gateway_owner.gateway.capture_held_recovery_history());
      await quarantine.initialize(); recoveryState.bind_held_quarantine(quarantine);
      coldWrapper = options.gateway_owner.wrapper_factory({consumer_id: consumerId, lane: 'interaction-bound'});
    }
    let receipt = null;
    if (!heldStartup) transport = connectGatewayRpcTransport({
      socket_path: resolveGatewayIpcPath(socket),
      consumer_id: consumerId,
      lane: "interaction-bound",
      expected_backend_adapter_id: "codex-app-server/v1",
      connection_token: environment.ARE_GATEWAY_CONNECTION_TOKEN,
      ...(recoveryState?.resume_token() ? {resume_token: recoveryState.resume_token()} : {}),
    });
    if (!heldStartup) receipt = await transport.ready;
    if (!useAcknowledgedPrompts) recoveryState?.bind_gateway(receipt);
    let rpcTransport = transport;
    if (dropSteerRpcResponse) {
      // Native canary only: suppress one already-delivered gateway response
      // before the hosted RPC consumer observes it. The marker contains no
      // request or guidance content and lives beside the private state file.
      const filteredOutput = new PassThrough();
      const markerPath = resolve(dirname(argument("--state-file")), "held-steer-rpc-response.json");
      let buffered = "";
      let dropped = false;
      transport.output.on("data", chunk => {
        buffered += chunk.toString("utf8");
        let end;
        while ((end = buffered.indexOf("\n")) >= 0) {
          const line = buffered.slice(0, end);
          buffered = buffered.slice(end + 1);
          const message = JSON.parse(line);
          if (!dropped && typeof message?.result?.turnId === "string"
            && Object.keys(message.result).join(",") === "turnId") {
            writeFileSync(markerPath, `${JSON.stringify({schema_version: "are.test-held-steer-rpc-response/v1",
              held: true, authority_effect: "none"})}\n`, {flag: "wx", mode: 0o600});
            dropped = true;
            continue;
          }
          filteredOutput.write(`${line}\n`);
        }
      });
      transport.output.on("end", () => filteredOutput.end());
      rpcTransport = {...transport, output: filteredOutput};
    }
    let hostedHandler = null;
    const rpcBindings = {
      ...(allowHostedEffects ? {dynamic_tool_name: HOSTED_EFFECT_TOOL_NAME,
        dynamic_tool_handler: message => hostedHandler(message)} : {}),
      ...(environment.ARE_HOSTED_INPUT_ATTESTATION_KEY ? {
        hosted_input_attestation_key: environment.ARE_HOSTED_INPUT_ATTESTATION_KEY,
        hosted_input_consumer_id: consumerId,
      } : {}),
      approval_handler: (message, options) => approvalBroker.request(message, options),
      user_input_handler: (message, options) => userInputBroker.request(message, options),
      elicitation_handler: (message, options) => elicitationBroker.request(message, options),
    };
    if (heldStartup) {
      recoveredClient = await openOwnedRecoveredGatewayClient({recovery_state: recoveryState, quarantine, wrapper: coldWrapper,
        rpc_bindings: rpcBindings});
    }
    const rpc = heldStartup ? recoveredClient.rpc : createAppServerRpcClient({transport: rpcTransport, ...rpcBindings,
      ...(options.history_owner ? {recovered_owner_admission_signer: (message, key) =>
        recoveryState.acknowledgement_mode().recovery_released ? recoveryState.sign_recovered_request(message, key) : null} : {})});
    activeRpc = rpc;
    if(useOriginAssociations)originRpc=rpc;
    let initializedRpc = rpc;
    if (useAcknowledgedPrompts) {
      // Epoch reads require a physically initialized, version-checked backend.
      // Bind that same connection once; never synthesize/recover its epoch.
      const initialized = await rpc.initialize(WINDOWS_CLIENT_INITIALIZE_PARAMS);
      if (!heldStartup) await rpc.notify('initialized', {});
      const epoch = await rpc.request(GATEWAY_CONNECTION_EPOCH_GET, {});
      if (epoch?.schema_version !== 'are.gateway-connection-epoch/v1' || epoch.authority_effect !== 'none'
        || Object.keys(epoch).sort().join(',') !== 'authority_effect,connection_epoch_digest,schema_version'
        || !/^[a-f0-9]{64}$/.test(epoch.connection_epoch_digest ?? '')) throw Error('windows-client.native-epoch-unverified');
      const isCurrentConnection = () => {
        const current = rpc.inspect();
        return current.closed === false && !current.failure && current.transport?.connected === true
          && !current.transport.failed && !current.transport.closing;
      };
      const assertCurrentConnection = () => {if (!isCurrentConnection()) throw Error('windows-client.native-connection-unavailable');};
      if(useTurnRetirement)rejectionReader=createGatewayTurnRejectionReader({rpc_client:rpc,
        connection_epoch_digest:epoch.connection_epoch_digest});
      if (!heldStartup) {
        recoveryState.bind_native_connection(epoch.connection_epoch_digest, isCurrentConnection);
        recoveryState.bind_gateway(receipt);
      }
      if (options.history_owner) {
        options.history_owner.bind_rpc(rpc, epoch.connection_epoch_digest);
        if (!heldStartup && recoveryState.acknowledgement_mode().restored_history_held) {
          const committed = await recoveryState.qualify_history();
          await committed.confirm_physical(); await committed.finish_acknowledged(); await committed.release_recovery();
        }
      }
      // Only initialization is reused. All requests, events, callbacks and
      // proofs still use this exact RPC; no second native initialize/dispatch.
      initializedRpc = {...rpc, initialize: async params => {
        assertCurrentConnection();
        if (digestValue(params) !== digestValue(WINDOWS_CLIENT_INITIALIZE_PARAMS)) throw Error('windows-client.initialize-binding-changed');
        return initialized;
      }, notify: async (method, params) => {
        assertCurrentConnection();
        if (method !== 'initialized') return rpc.notify(method, params);
        if (digestValue(params) !== digestValue({})) throw Error('windows-client.initialized-binding-changed');
      }};
    }
    if (usePreparedPrompts) preparedPromptOwner = createHostedPreparedPromptOwner({recovery_state: recoveryState, rpc_client: rpc});
    if (useContinuationState) {
      continuationOwner = createHostedContinuationOwner({recovery_state: recoveryState, bind_file_change_tools: bindHookFiles,
        require_prepared_dispatch: usePreparedPrompts, rpc_client: rpc, initial_prompt_owner: preparedPromptOwner,
        checkoutRoot: resolve(repositoryRoot)});
      hostOptions.continuation_owner = continuationOwner;
    }
    if (allowHostedEffects) {
      const isActiveTurn = (threadId, turnId) => host?.verify_active_turn(threadId, turnId) ?? false;
      const broker = createHostedEffectBroker({
        assess: createGatewayHostedEffectAssessor({rpc_client: rpc}),
        approve: createHostedEffectApprovalAdapter({approval_broker: approvalBroker}),
        execute: createHostedEffectCommandExecutor({journal: effectJournal,
          is_active_turn: isActiveTurn, repository_root: hostedEffectRoot.root,
          dispatch: createGatewayHostedEffectCommandDispatcher({rpc_client: rpc})}),
        journal: effectJournal, is_active_turn: isActiveTurn,
      });
      hostedHandler = createHostedEffectDynamicToolHandler({broker,
        is_active_turn: isActiveTurn});
    }
    if (hookConnectionPath) hookControl = await startHostedHookControl({rpc_client: rpc,
      checkout_root: resolve(repositoryRoot),
      connection_path: hookConnectionPath,
      prompt_context_for_event: promptContextPath ? () => loadPromptContinuationBinding(promptContextPath) : undefined,
      continuation_owner: continuationOwner,
      ...(usePreparedPrompts ? {prepared_prompt_owner: preparedPromptOwner} : {}),
      owns_session: sessionId => host?.state()?.thread_ids?.includes(sessionId) === true});
    // Test-only host compatibility seam. The real gateway and installed Codex
    // still execute every turn; only detailed-history reads are unavailable.
    const hostRpc = simulateUnsupportedHistory ? {...initializedRpc,
      request: (method, params, options) => {
        if (method === "thread/turns/list") {
          throw new AppServerRpcError("rpc.response-error", "thread/turns/list: list_turns is not supported yet", {code: -32601});
        }
        if (method === "thread/read" && params?.includeTurns === true) {
          throw new AppServerRpcError("rpc.response-error", "thread/read: list_turns is not supported yet", {code: -32601});
        }
        return rpc.request(method, params, options);
      },
    } : initializedRpc;
    host = createWindowsClientHost({...hostOptions, rpc_client: hostRpc});
    if (continuationOwner && hookControl) hookControl.events.on('hook-observation', observation => {
      host.publish('continuation-observed', {ok: observation.ok, kind: observation.kind,
        phase: observation.phase ?? 'completion', completion_scope: 'native-turn-only',
        reason_codes: (observation.reason_codes ?? []).filter(code => typeof code === 'string' && /^[a-z0-9.-]{1,96}$/.test(code)).slice(0,8),
        authority_effect: 'none'});
    });
    if (has("--initialize-only")) {
      const initialization = await host.initialize();
      return own({schema_version: "are.codex-windows-client-canary/v1", ok: true, initialization, model_turns_started: 0, authority_effect: "none"}, true);
    } else {
      const ready = await host.start();
      if (managedIpcRequired && !process.connected) throw new ClientBootFailure(1);
      return own({...ready,
        ...(options.history_owner ? {history_recovery: {mode: heldStartup ? 'held-reconnected' : 'ordinary',
          admitted: true, authority_effect: 'none'}} : {}),
        require_restricted_mcp_catalog: requireRestrictedMcpCatalog,
        allow_hosted_effects: allowHostedEffects,
        guarded_text_only_model_wire: guardedTextOnly,
        guarded_user_input_plan: guardedUserInputPlan,
        requirement_tracking_posture: host.state().requirement_tracking.status,
        hosted_effect_root_sha256: hostedEffectRoot?.sha256 ?? null,
        launch_url: `${ready.url}#token=${host.token}`});
    }
  } catch (error) {
    await hookControl?.close().catch(() => {});
    preparedPromptOwner?.close();
    continuationOwner?.close();
    await host?.close().catch(() => {});
    await transport?.close().catch(() => {});
    effectJournal?.close();
    let faultViewReason = null;
    if (!has("--initialize-only") && hostOptions
      && ["gateway.session-faulted", "gateway.history-audit-incomplete"].includes(error.code)) {
      try {
        host = createWindowsClientHost({...hostOptions, recovery_state: null,
          allow_hosted_effect_tool: false,
          recovery_state_retained: Boolean(recoveryState), startup_failure: {code: error.code,
          ...(error.code === "gateway.session-faulted" ? {fault_digest: error.fault_digest,
            fault_reason_code: error.fault_reason_code} : {})}});
        const stopped = await host.start();
        return own({...stopped, launch_url: `${stopped.url}#token=${host.token}`});
      } catch (viewError) {
        faultViewReason = typeof viewError?.message === "string" && /^[a-z0-9.-]{1,128}$/.test(viewError.message)
          ? viewError.message : "windows-client.fault-view-unavailable";
        await host?.close().catch(() => {});
      }
    }
    {
      process.stderr.write(`${JSON.stringify({schema_version: "are.codex-windows-client-start-failure/v1", ok: false, reason: error.code ?? "windows-client.start-failed", detail: error.message,
        ...(faultViewReason ? {fault_view_reason: faultViewReason} : {}),
        ...(error.code === "gateway.session-faulted" ? {fault_digest: error.fault_digest,
          fault_reason_code: error.fault_reason_code} : {}), authority_effect: "none"})}\n`);
      await close();
      throw new ClientBootFailure(1);
    }
  }
}

}

function installHostedClientCliLifetime(owner) {
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    return owner.close().then(() => {
      if (process.connected) process.disconnect();
      process.exit(0);
    }, error => {
      process.stderr.write(JSON.stringify({schema_version: 'are.codex-windows-client-stop-failure/v1',
        reason: typeof error?.code === 'string' ? error.code : 'windows-client.stop-failed', authority_effect: 'none'}) + '\n');
      if (process.connected) process.disconnect();
      process.exit(1);
    });
  };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  if (process.connected) {
    process.once('disconnect', stop);
    process.on('message', message => {
      if (message !== null && typeof message === 'object' && !Array.isArray(message)
        && message.schema_version === 'are.codex-windows-client-stop/v1' && Object.keys(message).length === 1) stop();
    });
  }
  if (owner.managed_ipc_required && !process.connected) stop();
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const owner = await startCodexHostedClientOwner();
    if (owner.initialize_only) {
      process.stdout.write(JSON.stringify(owner.ready) + '\n'); await owner.close();
    } else {
      process.stderr.write(JSON.stringify(owner.ready) + '\n'); installHostedClientCliLifetime(owner);
    }
  } catch (error) {
    if (Number.isInteger(error?.exit_code)) process.exitCode = error.exit_code;
    else throw error;
  }
}

// Open Questions: actual selected co-located recovered owner input and manager
// provisioning remain in the finishing DAG; imports never start a host.
