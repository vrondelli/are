#!/usr/bin/env node
import {execFileSync} from "node:child_process";
import {realpathSync, statSync} from "node:fs";
import {isAbsolute, resolve} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {dirname} from 'node:path';
import {createHostedConversationGate} from '../src/hosted-conversation-gate.mjs';

import {classifyBackendDiagnostic, createGatewayWrapperFactory, createPersistentGateway, loadRepositoryProfile, loadVerifiedRepositoryRuntimeBundle, protocolBindingCheck, resolveEntrypointContinuity} from "../index.mjs";
import {createNativeSemanticModulePort} from "../../module-port/native-semantic-adapter.mjs";
import {resolveGatewayIpcPath} from "../src/local-ipc.mjs";
import {verifyHostMethodCatalog} from "../src/host-catalog-verification.mjs";
import {resolveHostedEffectRoot} from "../src/hosted-effect-root.mjs";
import {validHostedInputAttestationKey} from "../src/hosted-input-attestation.mjs";
import {desktopHostProfile} from "../src/desktop-host-profile.mjs";
import {sha256PinnedBackend} from "../src/pinned-backend-digest.mjs";
import {createManagedPlanContextProvider} from "../src/managed-plan-context.mjs";
import {createProviderLifetimeObservationReader} from '../src/provider-lifetime-observation.mjs';
import {createManagedLearningSelection, managedLearningReadiness} from "../src/managed-learning-selection.mjs";
import {createManagedModelWireLaunchBinding, verifyManagedModelWirePrefixArgs} from "../src/managed-model-wire-binding.mjs";
import {createGatewayProviderEndpointClient, loadGatewayProviderSelection, validGatewayProviderToken,
  GATEWAY_PROVIDER_TOKEN_ENV} from '../src/gateway-provider-endpoint.mjs';
import {gatewayPrivateEnvironmentKey} from '../src/backend-environment.mjs';

import {freezeResult} from '../src/canonical.mjs';
import {isOwnedManagedHistoryConfiguration} from '../src/managed-history-owner.mjs';

const gatewayBootOwners = new WeakSet();
export const isOwnedCodexGatewayBoot = owner => gatewayBootOwners.has(owner);
class GatewayBootFailure extends Error {
  constructor(exitCode) {super('gateway.startup-refused'); this.exit_code = exitCode;}
}

export async function startCodexGatewayOwner(argv = process.argv.slice(2), options = {}) {
  if (!Array.isArray(argv) || argv.some(value => typeof value !== 'string') || !options
    || Reflect.ownKeys(options).some(key => key !== 'history_owner')
    || options.history_owner !== undefined && !isOwnedManagedHistoryConfiguration(options.history_owner))
    throw new TypeError('gateway.arguments-invalid');
  const args = [...argv];
  let ownedGateway = null, ownedProvider = null, ownedObservation = null, ownedIntake = null, closing = null, bootOwner = null;
  const close = () => {
    if (closing) return closing;
    if (bootOwner) gatewayBootOwners.delete(bootOwner);
    closing = (async () => {
      const failures = [];
      for (const resource of [ownedObservation, ownedProvider, ownedGateway, ownedIntake]) {
        try {const outcome = await resource?.close(); if (outcome?.ok === false) throw Error('gateway.cleanup-refused');}
        catch (error) {failures.push(error);}
      }
      if (failures.length) throw new AggregateError(failures, 'gateway.cleanup-unconfirmed');
    })();
    return closing;
  };
  try {
function argument(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
}

function repeatedArguments(name) {
  const values = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] !== name) continue;
    const value = args[index + 1];
    if (!value || value === name) throw new TypeError(`${name} requires a value.`);
    values.push(value);
    index += 1;
  }
  return values;
}

const configArg = argument("--config");
const repositoryRootArg = argument("--repository-root");
const listenArg = argument("--listen");
const developmentLive = args.includes("--development-live");
const observationSocketArg = argument("--development-observation-socket");
const observationTcpPortArg = argument("--development-observation-tcp-port");
const evolutionSignalLogArg = argument("--evolution-signal-log");
const turnIngressBlockedReason = argument("--managed-turn-ingress-blocked-reason");
const requireMcpHookRelay = args.includes("--require-mcp-hook-relay");
const requireModelEntryReceipt = args.includes('--require-model-entry-receipt');
const allowPreparedContinuations = args.includes('--allow-prepared-continuations');
const allowAcknowledgedPreparedPrompts = args.includes('--allow-acknowledged-prepared-prompts');
const allowCompactPreparedContext = args.includes('--allow-compact-prepared-context');
const allowCompactOrdinaryContext = args.includes('--allow-compact-ordinary-context');
const allowOwnerTextContext = args.includes('--allow-owner-text-context');
const requireRestrictedMcpCatalog = args.includes("--require-restricted-mcp-catalog");
const allowHostedEffects = args.includes("--allow-hosted-effects");
const windowsBackendSandboxMode = argument("--windows-backend-sandbox-mode");
const windowsBackendWorkspaceRoot = argument("--windows-backend-workspace-root");
const planSelectionArg = argument("--plan-selection");
const planWorkspaceArg = argument("--plan-workspace");
const planSelectionShaArg = argument("--plan-selection-sha256");
const managedLearningModeArg = argument('--managed-learning-mode');
const managedLearningOwnerDirArg = argument('--managed-learning-owner-dir');
const providerSelectionArg = argument('--provider-endpoint-selection');
const providerSelectionShaArg = argument('--provider-endpoint-selection-sha256');
// Capture only in the gateway owner. Even preflight/version/schema subprocesses
// must not inherit this credential through ambient process.env.
const providerToken = process.env[GATEWAY_PROVIDER_TOKEN_ENV];
for (const key of Object.keys(process.env)) if (key.toUpperCase() === GATEWAY_PROVIDER_TOKEN_ENV) delete process.env[key];
if (process.platform === "win32" && allowHostedEffects) {
  process.stderr.write(`${JSON.stringify({schema_version: "are.gateway-start-failure/v1",
    reason: "gateway.windows-hosted-effect-sandbox-unverified", authority_effect: "none"})}\n`);
  throw new GatewayBootFailure(2);
}
const managedModelWireGuardExpected = args.includes("--managed-model-wire-guard-expected");
const managedIpcMarker = process.env.ARE_MANAGED_IPC_REQUIRED;
const managedIpcRequired = managedIpcMarker === "bound-by-managed-launcher/v1";
const hostedEffectRootArg = argument("--hosted-effect-root");
const restrictedHostConfigSha256 = argument("--restricted-host-config-sha256");
const codexCommand = argument("--codex-command") ?? "codex";
const codexPrefixArgs = repeatedArguments("--codex-prefix-arg");
const desktopHostProfileArg = argument("--desktop-host-profile");
const desktopBackendSha256Arg = argument("--desktop-backend-sha256");
const runtimeBundleArg = argument("--runtime-bundle") ?? fileURLToPath(new URL("../profiles/repository-runtime-v1.json", import.meta.url));
const managedModelWireProvider = argument("--managed-model-wire-provider-id");
const managedModelWireBaseUrl = argument("--managed-model-wire-base-url");
let managedModelWireLaunchBinding = null;
let managedModelWireBindingInvalid = false;
if (managedModelWireProvider !== null || managedModelWireBaseUrl !== null) {
  try {
    if (!managedIpcRequired || !managedModelWireGuardExpected || !requireRestrictedMcpCatalog
      || typeof process.env.ARE_MODEL_WIRE_CLIENT_TOKEN !== "string"
      || Buffer.byteLength(process.env.ARE_MODEL_WIRE_CLIENT_TOKEN) < 32
      || ["--managed-model-wire-provider-id", "--managed-model-wire-base-url"]
        .some(name => args.filter(value => value === name).length !== 1)) throw new Error("invalid");
    managedModelWireLaunchBinding = createManagedModelWireLaunchBinding({
      provider_id: managedModelWireProvider, base_url: managedModelWireBaseUrl});
    verifyManagedModelWirePrefixArgs(codexPrefixArgs, managedModelWireLaunchBinding);
  } catch {managedModelWireBindingInvalid = true;}
}
const managedRuntimeBundleDigest = argument("--managed-runtime-bundle-digest");
const managedRuntimeRoot = argument("--managed-runtime-root");
const managedBundleSelected = managedIpcRequired && !developmentLive
  && isAbsolute(argument("--runtime-bundle") ?? "")
  && /^[a-f0-9]{64}$/.test(managedRuntimeBundleDigest ?? "") && isAbsolute(managedRuntimeRoot ?? "");
if (managedModelWireBindingInvalid || !listenArg || (developmentLive && (!configArg || !repositoryRootArg))
  || ((args.includes('--provider-endpoint-selection') || args.includes('--provider-endpoint-selection-sha256'))
    && (!isAbsolute(providerSelectionArg ?? '') || !/^[a-f0-9]{64}$/.test(providerSelectionShaArg ?? '')
      || ['--provider-endpoint-selection', '--provider-endpoint-selection-sha256']
        .some(name => args.filter(value => value === name).length !== 1)))
  || (developmentLive && args.includes("--runtime-bundle")) || (!developmentLive && configArg !== null)
  || (["--managed-runtime-bundle-digest", "--managed-runtime-root"].some(name => args.includes(name))
    && (!managedBundleSelected || !isAbsolute(repositoryRootArg ?? "")
      || ["--runtime-bundle", "--managed-runtime-bundle-digest", "--managed-runtime-root"]
        .some(name => args.filter(value => value === name).length !== 1)))
  || (args.includes("--development-observation-socket") && (!observationSocketArg || observationSocketArg.startsWith("--") || !(developmentLive || managedBundleSelected)))
  || (args.includes("--development-observation-tcp-port") && (!(developmentLive || managedBundleSelected)
    || !/^[1-9][0-9]{0,4}$/.test(observationTcpPortArg ?? "")
    || Number(observationTcpPortArg) > 65535 || observationSocketArg !== null))
  || (args.includes("--managed-turn-ingress-blocked-reason")
    && turnIngressBlockedReason !== "windows-client.hook-boundary-unverified")
  || (requireRestrictedMcpCatalog && (!/^[0-9a-f]{64}$/.test(restrictedHostConfigSha256 ?? "")
    || !process.env.CODEX_HOME))
  || (!requireRestrictedMcpCatalog && restrictedHostConfigSha256 !== null)
  || (allowHostedEffects !== Boolean(hostedEffectRootArg))
  || (windowsBackendSandboxMode !== null && (process.platform !== "win32"
    || !["elevated", "unelevated"].includes(windowsBackendSandboxMode)
    || !managedIpcRequired || !requireRestrictedMcpCatalog
    || !windowsBackendWorkspaceRoot))
  || (windowsBackendSandboxMode === null && windowsBackendWorkspaceRoot !== null)
  || (managedIpcMarker !== undefined && (!managedIpcRequired || !process.connected))
  || (managedModelWireGuardExpected && !managedIpcRequired)
  || ((args.includes('--managed-learning-mode') || args.includes('--managed-learning-owner-dir'))
    && (!managedIpcRequired || !(developmentLive || managedBundleSelected) || !['off', 'observe'].includes(managedLearningModeArg)
      || !isAbsolute(managedLearningOwnerDirArg ?? '')
      || args.filter(value => value === '--managed-learning-mode').length !== 1
      || args.filter(value => value === '--managed-learning-owner-dir').length !== 1))
  || ((desktopHostProfileArg === null) !== (desktopBackendSha256Arg === null))
  || ([planSelectionArg, planWorkspaceArg, planSelectionShaArg].some(value => value !== null)
    && (!isAbsolute(planSelectionArg ?? '') || !isAbsolute(planWorkspaceArg ?? '')
      || !/^[a-f0-9]{64}$/.test(planSelectionShaArg ?? '') || argument("--backend-agent") === "dsh"))
  || (allowPreparedContinuations && !requireModelEntryReceipt)
  || (allowAcknowledgedPreparedPrompts && !allowPreparedContinuations)
  || (allowCompactPreparedContext && !allowAcknowledgedPreparedPrompts)
  || (allowOwnerTextContext && (!allowCompactPreparedContext || !allowAcknowledgedPreparedPrompts
    || !allowPreparedContinuations || !requireModelEntryReceipt || allowCompactOrdinaryContext
    || argument('--backend-agent') === 'dsh'
    || args.filter(value=>value==='--allow-owner-text-context').length!==1))
  || (allowCompactOrdinaryContext && (!requireModelEntryReceipt || allowPreparedContinuations
    || allowAcknowledgedPreparedPrompts || allowCompactPreparedContext
    || args.filter(value=>value==='--allow-compact-ordinary-context').length!==1))
  || (requireModelEntryReceipt && (!isAbsolute(argument('--session-store') ?? '')
    || !process.env.ARE_GATEWAY_CONNECTION_TOKEN || argument('--backend') !== 'direct-stdio'
    || argument('--backend-agent') === 'dsh'))
  || ((requireMcpHookRelay || requireRestrictedMcpCatalog || allowHostedEffects) && argument("--backend-agent") === "dsh")) {
  process.stderr.write("Usage: are-codex-gateway --listen <gateway.sock> [--runtime-bundle <bundle.json> | --development-live --config <profile.json> --repository-root <repository>] [--backend-agent codex|dsh] [--backend direct-stdio|daemon-proxy|websocket] [--codex-command <path>] [--codex-prefix-arg <arg>]... [--desktop-host-profile <id> --desktop-backend-sha256 <sha256>] [--upstream-socket <app-server.sock>] [--upstream-url ws://127.0.0.1:PORT] [--dsh-entry <file>] [--dsh-patch <file>] [--dsh-home <directory>] [--dsh-workspace-root <directory>] [--dsh-persistence-mode ephemeral|durable] [--dsh-turn-timeout-ms <milliseconds>] [--dsh-env-allowlist NAME,NAME] [--plan-selection <absolute-v1-selection> --plan-workspace <absolute-source-root> --plan-selection-sha256 <sha256>] [--reasoning-state-dir <directory>] [--session-store <gateway-sessions.jsonl>] [--evolution-signal-log <absolute-private-path>] [--development-observation-socket <path> | --development-observation-tcp-port <port>] [--managed-turn-ingress-blocked-reason windows-client.hook-boundary-unverified] [--require-mcp-hook-relay] [--require-restricted-mcp-catalog --restricted-host-config-sha256 <sha256> with CODEX_HOME] [--allow-hosted-effects --hosted-effect-root <selected-checkout>] [--continuity-state <snapshot.json> | --continuity-activation <manifest.json>]\n");
  process.stderr.write('Prepared owned Codex mode: --require-model-entry-receipt [--allow-prepared-continuations]; optional alpha17 owner-text selection requires --allow-acknowledged-prepared-prompts --allow-compact-prepared-context --allow-owner-text-context. Requires direct-stdio, an absolute --session-store and ARE_GATEWAY_CONNECTION_TOKEN. Default-off; native qualification remains separate.\n');
  throw new GatewayBootFailure(2);
} else {
  const listenPath = resolveGatewayIpcPath(listenArg);
  const observationPath = observationSocketArg ? resolveGatewayIpcPath(observationSocketArg) : null;
  const repositoryRoot = resolve(repositoryRootArg ?? process.cwd());
  let hostedEffectRoot = null;
  if (allowHostedEffects) {
    try { hostedEffectRoot = resolveHostedEffectRoot({repository_root: repositoryRoot,
      effect_root: hostedEffectRootArg}); }
    catch (error) {
      process.stderr.write(`${JSON.stringify({schema_version: "are.gateway-start-failure/v1",
        reason: error.message, authority_effect: "none"})}\n`);
      throw new GatewayBootFailure(2);
    }
  }
  const modulePort = createNativeSemanticModulePort();
  let loaded;
  try {
    loaded = developmentLive
      ? loadRepositoryProfile(resolve(configArg), repositoryRoot)
      : loadVerifiedRepositoryRuntimeBundle(resolve(runtimeBundleArg), managedBundleSelected
        ? {runtime_root: managedRuntimeRoot, runtime_subdirectory: "."} : {});
  } catch {
    loaded = {ok: false, schema_version: "are.gateway-start-failure/v1",
      reason: "gateway.profile-source-invalid", authority_effect: "none"};
  }
  if (!loaded.ok) {
    process.stderr.write(`${JSON.stringify(loaded)}\n`);
    throw new GatewayBootFailure(3);
  } else if (managedBundleSelected && loaded.bundle_digest !== managedRuntimeBundleDigest) {
    process.stderr.write(`${JSON.stringify({schema_version: "are.gateway-start-failure/v1",
      reason: "gateway.managed-runtime-bundle-digest-mismatch", authority_effect: "none"})}\n`);
    throw new GatewayBootFailure(3);
  } else {
    const backendAgent = argument("--backend-agent") ?? "codex";
    if (allowOwnerTextContext && loaded.value.protocol_binding?.observed_codex_version !== 'codex-cli 0.162.0-alpha.17.2') {
      process.stderr.write(JSON.stringify({schema_version:'are.gateway-start-failure/v1',
        reason:'gateway.owner-text-protocol-unsupported',authority_effect:'none'})+'\n');
      throw new GatewayBootFailure(8);
    }
    if (!["codex", "dsh"].includes(backendAgent)) {
      process.stderr.write(`${JSON.stringify({schema_version: "are.gateway-start-failure/v1", reason: "gateway.backend-agent-unsupported", backend_agent: backendAgent, authority_effect: "none"})}\n`);
      throw new GatewayBootFailure(8);
    }
    const desktopProfile = desktopHostProfileArg === null ? null : desktopHostProfile(desktopHostProfileArg);
    let providerSelection = null;
    if (providerSelectionArg !== null) {
      try {
        if (!validGatewayProviderToken(providerToken)) throw new Error('gateway.provider-token-invalid');
        providerSelection = loadGatewayProviderSelection({selection_path: providerSelectionArg,
          selection_sha256: providerSelectionShaArg, loaded_profile: loaded.value, backend_agent: backendAgent});
        if (providerSelection.value.bindings.some(row => row.requirement_seed === 'selected-plan-obligations')
          && planSelectionArg === null) throw new Error('gateway.provider-selected-plan-required');
      } catch (error) {
        process.stderr.write(`${JSON.stringify({schema_version: 'are.gateway-start-failure/v1',
          reason: error.code ?? 'gateway.provider-selection-invalid', authority_effect: 'none'})}\n`);
        throw new GatewayBootFailure(15);
      }
    }
    let desktopBackendCommand = codexCommand;
    let desktopBackendBinding = null;
    if (desktopHostProfileArg !== null) {
      let reason = null;
      let diagnosticCode = null;
      if (backendAgent !== "codex" || (argument("--backend") ?? loaded.value.gateway.backend_mode) !== "direct-stdio"
        || codexPrefixArgs.length > 0 || !desktopProfile || !isAbsolute(codexCommand)
        || !/^[0-9a-f]{64}$/.test(desktopBackendSha256Arg ?? "")) reason = "gateway.desktop-backend-invalid";
      else {
        try {
          desktopBackendCommand = realpathSync(codexCommand);
          if (!statSync(desktopBackendCommand).isFile()) {
            reason = "gateway.desktop-backend-digest-drift";
          } else {
            if (await sha256PinnedBackend(desktopBackendCommand) !== desktopBackendSha256Arg) {
              reason = "gateway.desktop-backend-digest-drift";
            }
          }
        } catch (error) {
          reason = "gateway.desktop-backend-unreadable";
          diagnosticCode = error?.code ?? error?.name ?? "unknown";
        }
      }
      if (reason) {
        process.stderr.write(`${JSON.stringify({schema_version: "are.gateway-start-failure/v1",
          reason, ...(diagnosticCode ? {diagnostic_code: diagnosticCode} : {}),
          authority_effect: "none"})}\n`);
        throw new GatewayBootFailure(13);
      }
      desktopBackendBinding = {binary_sha256: desktopBackendSha256Arg, host_profile: desktopHostProfileArg};
    }
    const hostedConversationGate = requireModelEntryReceipt ? createHostedConversationGate({
      repository_root: realpathSync(repositoryRoot), state_directory: dirname(argument('--session-store'))}) : null;
    const hostCatalogVerification = backendAgent === "codex"
      ? verifyHostMethodCatalog({command: desktopBackendCommand, prefix_args: codexPrefixArgs,
        ...(managedModelWireLaunchBinding ? {managed_model_wire_binding: managedModelWireLaunchBinding} : {}),
        expected_version: loaded.value.protocol_binding.observed_codex_version}) : null;
    const version = backendAgent === "codex" ? hostCatalogVerification.observed_codex_version ?? "unavailable" : null;
    const protocol = backendAgent === "codex" ? protocolBindingCheck(loaded.value.protocol_binding, version) : {ok: true};
    // An unavailable version after failed identity/catalog verification is not
    // observed version drift. Preserve the original refusal through the manager.
    if (backendAgent === "codex" && !hostCatalogVerification.ok) {
      process.stderr.write(`${JSON.stringify({schema_version: "are.gateway-start-failure/v1",
        reason: "gateway.host-method-catalog-verification-failed", verification: hostCatalogVerification,
        ...(typeof hostCatalogVerification.reason === 'string'
          && /^host\.[A-Za-z0-9._:/-]{1,251}$/.test(hostCatalogVerification.reason)
          ? {detail: hostCatalogVerification.reason} : {}),
        authority_effect: "none"})}\n`);
      throw new GatewayBootFailure(4);
    } else if (!protocol.ok) {
      process.stderr.write(`${JSON.stringify(protocol)}\n`);
      throw new GatewayBootFailure(4);
    } else {
      const continuity = resolveEntrypointContinuity({loaded_profile: loaded.value, repository_root: repositoryRoot, activation_manifest_path: argument("--continuity-activation"), state_path: argument("--continuity-state")});
      if (!continuity.ok) {
        process.stderr.write(`${JSON.stringify(continuity)}\n`);
        throw new GatewayBootFailure(7);
      }
      const effectiveProfile = continuity.loaded_profile;
      let managedLearningSelection = null;
      if (managedLearningModeArg !== null) {
        try {
          if (backendAgent !== 'codex') throw new Error('gateway.managed-learning-backend-invalid');
          managedLearningSelection = createManagedLearningSelection({mode: managedLearningModeArg,
            repository_root: repositoryRoot, owner_state_dir: managedLearningOwnerDirArg});
        } catch (error) {
          process.stderr.write(`${JSON.stringify({schema_version: 'are.gateway-start-failure/v1',
            reason: error.message, authority_effect: 'none'})}\n`);
          throw new GatewayBootFailure(15);
        }
      }
      let selectedPlan = null;
      if (planSelectionArg !== null) {
        try {
          if (backendAgent !== 'codex' || effectiveProfile.objective_resolution?.enabled !== true
            || effectiveProfile.objective_resolution?.requirement_tracking !== true) {
            throw new Error('gateway.plan-requirement-tracking-required');
          }
          selectedPlan = createManagedPlanContextProvider({workspace: planWorkspaceArg,
            selection_path: planSelectionArg, selection_digest: planSelectionShaArg});
        } catch (error) {
          process.stderr.write(`${JSON.stringify({schema_version: 'are.gateway-start-failure/v1',
            reason: error.message, authority_effect: 'none'})}\n`);
          throw new GatewayBootFailure(14);
        }
      }
      const hostedInputKey = process.env.ARE_HOSTED_INPUT_ATTESTATION_KEY ?? null;
      const providerEndpoint = providerSelection ? createGatewayProviderEndpointClient({selected: providerSelection,
        token: providerToken}) : null;
      ownedProvider = providerEndpoint;
      const providerBindings = providerEndpoint?.bindings({selected_plan: selectedPlan});
      if ((effectiveProfile.interaction_learning?.enabled === true || managedLearningSelection?.mode === 'observe')
        && !validHostedInputAttestationKey(hostedInputKey)) {
        process.stderr.write(`${JSON.stringify({schema_version: "are.gateway-start-failure/v1",
          reason: "gateway.hosted-input-attestation-required", authority_effect: "none"})}\n`);
        throw new GatewayBootFailure(12);
      }
      const evolutionEnabled = effectiveProfile.evolution_signals?.enabled === true;
      if (evolutionEnabled && (!evolutionSignalLogArg || backendAgent !== "codex")) {
        process.stderr.write(`${JSON.stringify({schema_version: "are.gateway-start-failure/v1", reason: backendAgent !== "codex" ? "gateway.evolution-signal-backend-unsupported" : "gateway.evolution-signal-log-required", authority_effect: "none"})}\n`);
        throw new GatewayBootFailure(11);
      }
      if (!evolutionEnabled && evolutionSignalLogArg) {
        process.stderr.write(`${JSON.stringify({schema_version: "are.gateway-start-failure/v1", reason: "gateway.evolution-signals-disabled", authority_effect: "none"})}\n`);
        throw new GatewayBootFailure(11);
      }
      const backendMode = argument("--backend") ?? effectiveProfile.gateway.backend_mode;
      if (options.history_owner && (backendAgent !== 'codex' || backendMode !== 'direct-stdio'
        || !requireModelEntryReceipt || !allowPreparedContinuations || !allowAcknowledgedPreparedPrompts || !allowCompactPreparedContext
        || version !== 'codex-cli 0.162.0-alpha.17.2')) throw new GatewayBootFailure(2);
      if (backendAgent === "codex" && backendMode === "daemon-proxy") {
        let daemonVersion = null;
        try {
          daemonVersion = JSON.parse(execFileSync(codexCommand, [...codexPrefixArgs, "app-server", "daemon", "version"], {encoding: "utf8"}));
        } catch (error) {
          process.stderr.write(`${JSON.stringify({schema_version: "are.codex-gateway-start-failure/v1", reason: "gateway.daemon-unavailable", detail: error.message, authority_effect: "none"})}\n`);
          throw new GatewayBootFailure(5);
        }
        const versionStrings = JSON.stringify(daemonVersion);
        if (!versionStrings.includes(loaded.value.protocol_binding.observed_codex_version.replace("codex-cli ", ""))) {
          process.stderr.write(`${JSON.stringify({schema_version: "are.codex-gateway-start-failure/v1", reason: "gateway.daemon-version-drift", expected: loaded.value.protocol_binding.observed_codex_version, observed: daemonVersion, authority_effect: "none"})}\n`);
          throw new GatewayBootFailure(6);
        }
      }
      const allowed = new Map(effectiveProfile.gateway.allowed_clients.map((client) => [client.consumer_id, client]));
      const positiveArgument = (name) => {
        const value = argument(name);
        if (value === null) return undefined;
        const parsed = Number(value);
        if (!Number.isSafeInteger(parsed) || parsed < 1) throw new TypeError(`${name} must be a positive safe integer.`);
        return parsed;
      };
      const dshConfiguration = backendAgent === "dsh" ? {
        dsh_entry: argument("--dsh-entry") ?? undefined,
        patch_path: argument("--dsh-patch") ?? undefined,
        dsh_home: argument("--dsh-home") ?? undefined,
        persistence_mode: argument("--dsh-persistence-mode") ?? "ephemeral",
        workspace_root: resolve(argument("--dsh-workspace-root") ?? repositoryRoot),
        turn_timeout_ms: positiveArgument("--dsh-turn-timeout-ms"),
      } : null;
      const dshEnvironment = {};
      if (backendAgent === "dsh" && argument("--dsh-env-allowlist")) {
        for (const key of argument("--dsh-env-allowlist").split(",").map((item) => item.trim()).filter(Boolean)) {
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new TypeError(`Invalid DSH environment key: ${key}`);
          if (gatewayPrivateEnvironmentKey(key)) throw new TypeError('gateway.private-environment-key-not-allowlisted');
          if (typeof process.env[key] !== "string") throw new TypeError(`Missing allowlisted DSH environment key: ${key}`);
          dshEnvironment[key] = process.env[key];
        }
      }
      let selectedBackendAdapter = null;
      if (backendAgent === "dsh") {
        try {
          const dshModuleUrl = new URL(["..", "..", "dsh-gateway-backend-adapter", "index.mjs"].join("/"), import.meta.url);
          const {createDshGatewayBackendAdapter} = await import(dshModuleUrl);
          selectedBackendAdapter = createDshGatewayBackendAdapter({env: dshEnvironment});
        } catch (error) {
          process.stderr.write(`${JSON.stringify({schema_version: "are.gateway-start-failure/v1", reason: "gateway.optional-backend-unavailable", backend_agent: backendAgent, detail: error.code ?? error.name, authority_effect: "none"})}\n`);
          throw new GatewayBootFailure(10);
        }
      }
      const backendPreflight = selectedBackendAdapter?.preflight(dshConfiguration);
      if (backendPreflight && !backendPreflight.ok) {
        process.stderr.write(`${JSON.stringify({schema_version: "are.gateway-start-failure/v1", reason: "gateway.backend-preflight-failed", backend_preflight: backendPreflight, authority_effect: "none"})}\n`);
        throw new GatewayBootFailure(9);
      }
      let evolutionSignalIntake = null;
      const gatewayWrapperFactory = createGatewayWrapperFactory({loaded, effective_profile: effectiveProfile,
        backend_agent: backendAgent, module_port: modulePort, continuity_provider: continuity.provider,
        selected_plan: selectedPlan, managed_learning_selection: managedLearningSelection,
        reasoning_state_directory: argument("--reasoning-state-dir"), allow_hosted_effects: allowHostedEffects,
        hosted_effect_root: hostedEffectRoot, allow_prepared_continuations: allowPreparedContinuations,
        allow_acknowledged_prepared_prompts: allowAcknowledgedPreparedPrompts,
        allow_compact_prepared_context: allowCompactPreparedContext,
        ...(allowOwnerTextContext?{allow_owner_text_context:true}:{}),
        ...(allowCompactOrdinaryContext?{allow_compact_ordinary_context:true}:{}),
        evolution_intake_provider: () => evolutionSignalIntake,
        ...(providerBindings ? {provider_bindings: providerBindings} : {})});
      const lifetimeObservation = managedIpcRequired
        ? createProviderLifetimeObservationReader({channel: process, selected: providerSelection, backend_agent: backendAgent}) : null;
      ownedObservation = lifetimeObservation;
      const gateway = createPersistentGateway({
        ...(options.history_owner ? {allow_held_recovery_quarantine: true,
          private_history_commit_observer: options.history_owner.create_observer()} : {}),
        listen_path: listenPath,
        ...(observationSocketArg || observationTcpPortArg ? {
          ...(observationSocketArg ? {observation_listen_path: observationPath}
            : {observation_tcp_port: Number(observationTcpPortArg)}),
          observation_token: process.env.ARE_ADAPTER_OBSERVATION_TOKEN,
        } : {}),
        ...(process.env.ARE_GATEWAY_CONNECTION_TOKEN ? {connection_token: process.env.ARE_GATEWAY_CONNECTION_TOKEN} : {}),
        ...(hostedInputKey ? {hosted_input_attestation_key: hostedInputKey,
          hosted_input_consumer_id: "codex:human-chat"} : {}),
        backend: backendAgent === "dsh" ? dshConfiguration : {
          mode: backendMode,
          command: desktopBackendCommand,
          command_prefix_args: desktopProfile?.prefix_args ?? codexPrefixArgs,
          ...(managedModelWireLaunchBinding ? {managed_model_wire_binding: managedModelWireLaunchBinding} : {}),
          ...(desktopProfile ? {command_app_server_args: desktopProfile.app_server_args} : {}),
          socket_path: argument("--upstream-socket"),
          url: argument("--upstream-url"),
        },
        backend_process_guard: backendAgent === "codex" && backendMode === "direct-stdio" ? "acknowledged-only" : "off",
        ...(backendAgent === "codex" ? {expected_codex_version: version} : {}),
        ...(desktopBackendBinding ? {desktop_backend_binding: desktopBackendBinding} : {}),
        ...(turnIngressBlockedReason ? {turn_ingress_blocked_reason: turnIngressBlockedReason} : {}),
        managed_model_wire_guard_expected: managedModelWireGuardExpected,
        require_mcp_hook_relay: requireMcpHookRelay,
        require_model_entry_receipt: requireModelEntryReceipt,
        allow_acknowledged_prepared_prompts: allowAcknowledgedPreparedPrompts,
        ...(hostedConversationGate ? {conversation_binding_gate: hostedConversationGate} : {}),
        allow_hosted_effect_tool: allowHostedEffects,
        ...(windowsBackendSandboxMode ? {windows_backend_sandbox_attestation: {
          mode: windowsBackendSandboxMode, workspace_root: resolve(windowsBackendWorkspaceRoot),
          node_command: process.execPath}} : {}),
        require_restricted_mcp_catalog: requireRestrictedMcpCatalog,
        ...(requireRestrictedMcpCatalog ? {restricted_host_config: {
          codex_home: process.env.CODEX_HOME, sha256: restrictedHostConfigSha256}} : {}),
        ...(selectedBackendAdapter ? {backend_adapter: selectedBackendAdapter} : {}),
        max_clients: effectiveProfile.gateway.max_clients,
        max_buffered_messages_per_client: effectiveProfile.gateway.max_buffered_messages_per_client,
        reconnect: effectiveProfile.gateway.reconnect,
        detach_timeout_ms: effectiveProfile.gateway.detach_timeout_ms,
        idle_timeout_ms: effectiveProfile.gateway.idle_timeout_ms,
        max_retained_bytes_per_session: effectiveProfile.gateway.max_retained_bytes_per_session,
        max_reasoning_log_bytes_per_session: effectiveProfile.gateway.max_reasoning_log_bytes_per_session,
        expiration_tombstone_ttl_ms: effectiveProfile.gateway.expiration_tombstone_ttl_ms,
        eviction_retry_ms: effectiveProfile.gateway.eviction_retry_ms,
        session_store_path: argument("--session-store") ?? effectiveProfile.gateway.session_store.path,
        on_backend_stderr: (chunk) => process.stderr.write(`${JSON.stringify(classifyBackendDiagnostic(chunk))}\n`),
        on_owned_recovery_failure: observation => process.stderr.write(JSON.stringify(observation)+'\n'),
        authorize_client: ({consumer_id, lane}) => allowed.get(consumer_id)?.lane === lane,
        wrapper_factory: gatewayWrapperFactory,
        provider_endpoint_inspector: providerEndpoint?.inspect ?? null,
        managed_host_observation_reader: lifetimeObservation?.readManagedHost ?? null,
      });
      ownedGateway = gateway;
      if (evolutionEnabled) {
        try {
          // The intake is an opt-in development extension, not a Core closure dependency.
          const intakeUrl = new URL(["..", "..", "evolution-runtime", "src", "gateway-signal-intake.mjs"].join("/"), import.meta.url);
          const {createGatewayEvolutionSignalIntake} = await import(intakeUrl);
          evolutionSignalIntake = createGatewayEvolutionSignalIntake({log_path: evolutionSignalLogArg});
          ownedIntake = evolutionSignalIntake;
        } catch (error) {
          process.stderr.write(`${JSON.stringify({schema_version: "are.gateway-start-failure/v1", reason: "gateway.evolution-signal-intake-unavailable", detail: error.message, authority_effect: "none"})}\n`);
          throw new GatewayBootFailure(11);
        }
      }
      await gateway.start();
      options.history_owner?.bind_gateway(gateway);
      if (managedIpcRequired && !process.connected) throw new GatewayBootFailure(1);
      const readiness = {schema_version: "are.gateway-ready/v1", profile_source_mode: developmentLive ? "development-live" : loaded.source_mode,
        provider_bindings: gatewayWrapperFactory.inspectProviderBindings(),
        provider_endpoint: providerEndpoint?.inspect() ?? {status: 'disabled', authority_effect: 'none'},
        managed_model_wire_launch_binding_digest: managedModelWireLaunchBinding?.binding_digest ?? null,
        runtime_bundle_digest: developmentLive ? null : loaded.bundle_digest,
        require_model_entry_receipt: requireModelEntryReceipt,
        allow_prepared_continuations: allowPreparedContinuations,
        allow_acknowledged_prepared_prompts: allowAcknowledgedPreparedPrompts,
        allow_compact_prepared_context: allowCompactPreparedContext,
        ...(allowOwnerTextContext?{allow_owner_text_context:true}:{}),
        ...(allowCompactOrdinaryContext?{allow_compact_ordinary_context:true}:{}),
        managed_learning_selection: managedLearningReadiness(managedLearningSelection), listen_path: listenPath, runtime_epoch_id: gateway.inspect().runtime_epoch_id, observation_transport: observationTcpPortArg ? "loopback-tcp-development" : observationSocketArg ? "local-ipc-development" : "disabled", backend_agent: backendAgent, backend_adapter_id: backendAgent === "dsh" ? "deepseek-harness-headless/v1" : "codex-app-server/v1", backend_mode: backendAgent === "codex" ? backendMode : "headless", desktop_backend_binding: desktopBackendBinding, observed_backend_version: version, host_catalog_verification: hostCatalogVerification, backend_initialize_version_gate: backendAgent === "codex" ? "required-per-session" : "not-applicable", managed_turn_ingress_blocked_reason: turnIngressBlockedReason, managed_model_wire_guard_expected: managedModelWireGuardExpected, require_mcp_hook_relay: requireMcpHookRelay, require_restricted_mcp_catalog: requireRestrictedMcpCatalog, windows_backend_sandbox_attestation_mode: windowsBackendSandboxMode, allow_hosted_effects: allowHostedEffects, hosted_effect_root_sha256: hostedEffectRoot?.sha256 ?? null, restricted_host_config_sha256: restrictedHostConfigSha256, backend_preflight: backendPreflight ?? null, continuity_disposition: continuity.disposition, continuity_activation_receipt_digest: continuity.receipt?.receipt_digest ?? null, plan_context: selectedPlan?.readiness ?? {status: "disabled", authority_effect: "none"}, objective_continuity_status: effectiveProfile.objective_resolution?.enabled === true ? "configured" : "disabled", objective_requirement_tracking: effectiveProfile.objective_resolution?.requirement_tracking === true, evolution_signal_intake: evolutionSignalIntake ? evolutionSignalIntake.inspect() : {status: "disabled", authority_effect: "none"}, authority_effect: "none"};
      const owner = Object.freeze({gateway, wrapper_factory: gatewayWrapperFactory, history_owner: options.history_owner ?? null,
        loaded, effective_profile: effectiveProfile, ready: freezeResult(readiness),
        managed_ipc_required: managedIpcRequired, close});
      bootOwner = owner; gatewayBootOwners.add(owner); return owner;
    }
  }
}

  } catch (error) {
    try {await close();} catch (cleanup) {
      const failure = new AggregateError([error, cleanup], 'gateway.start-and-cleanup-failed');
      failure.exit_code = 1; throw failure;
    }
    throw error;
  }
}

function installGatewayCliLifetime(owner) {
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    return owner.close().then(() => {
      if (process.connected) process.disconnect();
      process.exit(0);
    }, error => {
      process.stderr.write(JSON.stringify({schema_version: 'are.gateway-stop-failure/v1',
        reason: typeof error?.code === 'string' ? error.code : 'gateway.stop-failed', authority_effect: 'none'}) + '\n');
      if (process.connected) process.disconnect();
      process.exit(1);
    });
  };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  if (process.connected) {
    process.once('disconnect', stop);
    process.on('message', message => {
      if (message !== null && typeof message === 'object' && !Array.isArray(message)
        && message.schema_version === 'are.codex-gateway-stop/v1' && Object.keys(message).length === 1) stop();
      else if (owner.managed_ipc_required && owner.ready.managed_model_wire_guard_expected
        && message !== null && typeof message === 'object' && !Array.isArray(message)
        && message.schema_version === 'are.managed-model-wire-guard-heartbeat/v1' && Object.keys(message).length === 1)
        owner.gateway.noteManagedModelWireGuardHeartbeat();
    });
  }
  if (owner.managed_ipc_required && !process.connected) stop();
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const owner = await startCodexGatewayOwner();
    process.stderr.write(JSON.stringify(owner.ready) + '\n');
    installGatewayCliLifetime(owner);
  } catch (error) {
    if (Number.isInteger(error?.exit_code)) process.exitCode = error.exit_code;
    else throw error;
  }
}

// Open Questions: selected co-located managed history/private/controller assembly
// is owned by the finishing DAG; importing this module performs no startup.
