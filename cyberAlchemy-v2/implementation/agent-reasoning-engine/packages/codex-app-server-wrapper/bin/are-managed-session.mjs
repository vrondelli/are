#!/usr/bin/env node
import {spawn} from "node:child_process";
import {createHash, randomBytes} from "node:crypto";
import {once} from "node:events";
import {existsSync, lstatSync, realpathSync, statSync} from "node:fs";
import {dirname, join, relative, resolve, isAbsolute} from "node:path";
import {createInterface} from "node:readline";
import {pathToFileURL} from "node:url";
import {reclaimTerminatedHostedHookConnection} from "../../../src/hosted-hook-control.mjs";
import {resolveHostedEffectRoot} from "../src/hosted-effect-root.mjs";
import {validateHostedMcpHookProfile} from "../src/hosted-hook-profile.mjs";
import {managedHookSelection} from '../src/managed-hook-selection.mjs';
import {HOSTED_EFFECT_TOOL_NAME, createCodexHostMethodPolicy} from "../src/host-method-policy.mjs";
import {startModelWireGuard} from "../src/model-wire-guard.mjs";
import {readAdapterObservation} from "../src/adapter-observation-client.mjs";
import {loadManagedPlanSelection} from "../src/managed-plan-context.mjs";
import {createManagedLearningSelection, managedLearningReadiness} from "../src/managed-learning-selection.mjs";
import {digestValue} from "../src/canonical.mjs";
import {loadVerifiedRepositoryRuntimeBundle} from "../src/repository-runtime-bundle.mjs";
import {loadRepositoryProfile} from '../src/config.mjs';
import {validExpectedCodexVersion} from '../src/host-backend-identity.mjs';
import {OWNED_NATIVE_REFUSAL_CODES} from '../src/owned-native-refusal-codes.mjs';
import {createManagedModelWireLaunchBinding, managedModelWirePrefixArgs} from "../src/managed-model-wire-binding.mjs";
import {loadGatewayProviderSelection, validGatewayProviderToken, GATEWAY_PROVIDER_TOKEN_ENV}
  from '../src/gateway-provider-endpoint.mjs';
import {createManagedGatewayProviderLifetime} from '../src/managed-provider-lifetime.mjs';
import {createManagedChildShutdown, createManagedHostStopSignal, managedCompanionEvolutionEnvironment,
  selectManagedCompanionLaunch, startManagedCompanion} from '../src/managed-companion-lifecycle.mjs';
import {attachProviderLifetimeObservationOwner} from '../src/provider-lifetime-observation.mjs';
import {readManagedCompanionObservation} from '../src/managed-companion-observation.mjs';
import {preflightRestrictedHostHome, restrictedHostConfigDigest, verifyRestrictedHostProfile} from "../src/restricted-host-profile.mjs";

const packageRoot = resolve(import.meta.dirname, "..");
const gatewayEntry = resolve(packageRoot, "bin/are-codex-gateway.mjs");
const clientEntry = resolve(packageRoot, "bin/are-codex-windows-client.mjs");
const ownedWorkerEntry = resolve(packageRoot, 'bin/are-codex-owned-worker.mjs');
const READY_TIMEOUT_MS = 30000;

function within(root, target) {
  const path = relative(root, target);
  return path === "" || (path !== ".." && !path.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) && !isAbsolute(path));
}

export function parseManagedSessionArgs(argv) {
  const values = new Map();
  const switches = new Set(["--hook-bridge", "--probe-unverified-windows-hooks", "--require-mcp-hook-relay",
    '--hook-continuation-state','--hook-bind-file-changes','--hook-prepared-prompts','--hook-acknowledged-prompts','--hook-compact-context','--hook-retire-rejected-turns','--hook-origin-associations','--hook-history-recovery',
    "--require-restricted-host-profile", "--allow-hosted-effects", "--probe-windows-hosted-effects",
    "--require-objective-continuity", "--ordinary-compact-context", "--hook-owner-text-context",
    "--windows-guarded-text-turns",
    "--windows-guarded-user-input", "--guarded-text-turns", "--guarded-user-input"]);
  const argumentsWithValues = new Set(["--repository-root", "--codex-command", "--state-dir", "--config", "--runtime-bundle",
    "--cwd", "--port", "--companion-command", "--companion-evolution-root", "--evolution-signal-log", "--codex-home",
    "--model-wire-upstream", "--model-wire-provider-id", "--model-wire-upstream-key-env",
    "--guarded-plan-model", "--windows-sandbox-mode", "--development-observation-tcp-port", "--plan-selection", "--learning-mode",
    "--provider-endpoint-selection", "--provider-endpoint-selection-sha256",
    "--provider-bootstrap-selection", "--provider-bootstrap-selection-sha256",
    "--companion-history-profile", "--companion-history-profile-sha256", "--startup-timeout-ms"]);
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index];
    if (values.has(name) || !(switches.has(name) || argumentsWithValues.has(name))) throw new Error("managed-session.argument-invalid");
    if (switches.has(name)) { values.set(name, true); continue; }
    const value = argv[++index];
    if (!value || value.startsWith("--")) throw new Error("managed-session.argument-value-required");
    values.set(name, value);
  }
  for (const name of ["--repository-root", "--codex-command", "--state-dir"]) {
    if (!values.has(name)) throw new Error("managed-session.required-argument-missing");
  }
  if (values.has("--config") === values.has("--runtime-bundle")) {
    throw new Error("managed-session.profile-source-exclusive-required");
  }
  const port = values.has("--port") ? Number(values.get("--port")) : 0;
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new Error("managed-session.port-invalid");
  const observationTcpPort = values.has("--development-observation-tcp-port")
    ? Number(values.get("--development-observation-tcp-port")) : null;
  if (observationTcpPort !== null && (!/^[1-9][0-9]{0,4}$/.test(values.get("--development-observation-tcp-port"))
    || observationTcpPort > 65535)) throw new Error("managed-session.observation-tcp-port-invalid");
  if ((values.has("--guarded-text-turns") && values.has("--windows-guarded-text-turns"))
    || (values.has("--guarded-user-input") && values.has("--windows-guarded-user-input"))) {
    throw new Error("managed-session.guarded-alias-conflict");
  }
  return {
    repository_root: values.get("--repository-root"), codex_command: values.get("--codex-command"),
    state_dir: values.get("--state-dir"), config: values.get("--config"),
    ...(values.has("--runtime-bundle") ? {runtime_bundle: values.get("--runtime-bundle")} : {}),
    ...(values.has('--startup-timeout-ms') ? {startup_timeout_ms: parseManagedStartupTimeout(values.get('--startup-timeout-ms'))} : {}),
    plan_selection: values.get("--plan-selection") ?? null,
    provider_endpoint_selection: values.get('--provider-endpoint-selection') ?? null,
    provider_endpoint_selection_sha256: values.get('--provider-endpoint-selection-sha256') ?? null,
    ...(values.has('--provider-bootstrap-selection') || values.has('--provider-bootstrap-selection-sha256') ? {
      provider_bootstrap_selection: values.get('--provider-bootstrap-selection'),
      provider_bootstrap_selection_sha256: values.get('--provider-bootstrap-selection-sha256')} : {}),
    ...(values.has('--companion-history-profile') || values.has('--companion-history-profile-sha256') ? {
      companion_history_profile: values.get('--companion-history-profile'),
      companion_history_profile_sha256: values.get('--companion-history-profile-sha256')} : {}),
    ...(values.has("--learning-mode") ? {learning_mode: values.get("--learning-mode")} : {}),
    cwd: values.get("--cwd") ?? values.get("--repository-root"), port,
    cwd_explicit: values.has("--cwd"),
    companion_command: values.get("--companion-command") ?? null,
    companion_evolution_root: values.get("--companion-evolution-root") ?? null,
    evolution_signal_log: values.get("--evolution-signal-log") ?? null,
    development_observation_tcp_port: observationTcpPort,
    hook_bridge: values.has("--hook-bridge"),
    ...(values.has('--hook-continuation-state')?{hook_continuation_state:true}:{}),
    ...(values.has('--hook-bind-file-changes')?{hook_bind_file_changes:true}:{}),
    ...(values.has('--hook-prepared-prompts')?{hook_prepared_prompts:true}:{}),
    ...(values.has('--hook-acknowledged-prompts')?{hook_acknowledged_prompts:true}:{}),
    ...(values.has('--hook-retire-rejected-turns')?{hook_retire_rejected_turns:true}:{}),
    ...(values.has('--hook-origin-associations')?{hook_origin_associations:true}:{}),
    ...(values.has('--hook-history-recovery')?{hook_history_recovery:true}:{}),
    ...(values.has('--hook-compact-context')?{hook_compact_context:true}:{}),
    ...(values.has('--ordinary-compact-context')?{ordinary_compact_context:true}:{}),
    ...(values.has('--hook-owner-text-context')?{hook_owner_text_context:true}:{}),
    require_mcp_hook_relay: values.has("--require-mcp-hook-relay"),
    require_restricted_host_profile: values.has("--require-restricted-host-profile"),
    allow_hosted_effects: values.has("--allow-hosted-effects"),
    require_objective_continuity: values.has("--require-objective-continuity"),
    codex_home: values.get("--codex-home") ?? null,
    windows_sandbox_mode: values.get("--windows-sandbox-mode") ?? null,
    probe_windows_hosted_effects: values.has("--probe-windows-hosted-effects"),
    model_wire_upstream: values.get("--model-wire-upstream") ?? null,
    model_wire_provider_id: values.get("--model-wire-provider-id") ?? null,
    model_wire_upstream_key_env: values.get("--model-wire-upstream-key-env") ?? null,
    probe_unverified_windows_hooks: values.has("--probe-unverified-windows-hooks"),
    windows_guarded_text_turns: values.has("--windows-guarded-text-turns"),
    windows_guarded_user_input: values.has("--windows-guarded-user-input"),
    guarded_text_turns: values.has("--guarded-text-turns"),
    guarded_user_input: values.has("--guarded-user-input"),
    guarded_plan_model: values.get("--guarded-plan-model") ?? null,
  };
}

export function parseManagedStartupTimeout(value) {
  if (typeof value === 'string' && !/^[1-9][0-9]{3,5}$/.test(value)
    || !['string', 'number'].includes(typeof value)) throw Error('managed-session.startup-timeout-invalid');
  const milliseconds = Number(value);
  if (!Number.isSafeInteger(milliseconds) || milliseconds < 1000 || milliseconds > 300000)
    throw Error('managed-session.startup-timeout-invalid');
  return milliseconds;
}

export function bindManagedRestrictedProfileVersion(config) {
  if (!config.codexHome || config.runtimeBundle) return config;
  // Version is selected by the verified profile/source composition, never by
  // unchecked JSON or an ambient installed executable. The gateway re-verifies.
  const loaded = loadRepositoryProfile(config.config, config.repositoryRoot);
  if (!loaded.ok) throw Error(`managed-session.local-profile-unverified:${loaded.reason_codes.join(',')}`);
  const version = loaded.value.protocol_binding?.observed_codex_version;
  if (!validExpectedCodexVersion(version)) throw Error('managed-session.local-profile-version-required');
  try {createCodexHostMethodPolicy({observed_codex_version: version});}
  catch {throw Error('managed-session.local-profile-version-unsupported');}
  if(config.ordinaryCompactContext && version!=='codex-cli 0.162.0-alpha.17.2')
    throw Error('managed-session.ordinary-compact-protocol-unsupported');
  if(config.hookOwnerTextContext && version!=='codex-cli 0.162.0-alpha.17.2')
    throw Error('managed-session.owner-text-protocol-unsupported');
  return {...config, expectedCodexVersion: version};
}

export function preflightManagedSession(input) {
  const bundled = input?.runtime_bundle != null;
  if (bundled === (input?.config != null)) throw new Error("managed-session.profile-source-exclusive-required");
  for (const prefix of ['provider_bootstrap_selection', 'companion_history_profile']) {
    const selected = input[prefix], pin = input[prefix + '_sha256'];
    if ((selected != null) !== (pin != null) || selected != null && (!bundled
      || process.platform !== 'linux' || typeof selected !== 'string' || !isAbsolute(selected)
      || resolve(selected) !== selected || selected.includes('\0') || typeof pin !== 'string'
      || !/^[a-f0-9]{64}$/.test(pin) || input.provider_endpoint_selection == null)) {
      throw Error('managed-session.host-profile-source-invalid');
    }
  }
  if (input.companion_history_profile != null && (input.companion_command == null
    || input.provider_bootstrap_selection == null || !process.execArgv.includes('--experimental-vm-modules'))) {
    throw Error('managed-session.companion-history-profile-requires-flagged-owned-host');
  }
  if ((input.provider_endpoint_selection != null) !== (input.provider_endpoint_selection_sha256 != null)
    || (input.provider_endpoint_selection != null && !bundled)) {
    throw new Error('managed-session.provider-selection-requires-pinned-bundle');
  }
  if (input.development_observation_tcp_port != null
    && (process.platform !== "linux" || !Number.isSafeInteger(input.development_observation_tcp_port)
      || input.development_observation_tcp_port < 1 || input.development_observation_tcp_port > 65535
      || input.companion_command != null)) {
    throw new Error("managed-session.observation-tcp-boundary-invalid");
  }
  const guardedTextTurns = input.guarded_text_turns === true || input.windows_guarded_text_turns === true;
  const guardedUserInput = input.guarded_user_input === true || input.windows_guarded_user_input === true;
  if (input.ordinary_compact_context !== undefined && typeof input.ordinary_compact_context !== 'boolean'
    || input.ordinary_compact_context === true && (!guardedTextTurns || !input.model_wire_upstream
      || input.require_restricted_host_profile !== true || !input.codex_home
      || input.hook_bridge === true || input.require_mcp_hook_relay === true
      || ['hook_continuation_state','hook_bind_file_changes','hook_prepared_prompts','hook_acknowledged_prompts',
        'hook_compact_context','hook_owner_text_context','hook_retire_rejected_turns','hook_origin_associations','hook_history_recovery'].some(key=>input[key]===true)))
    throw Error('managed-session.ordinary-compact-requires-guarded-hookless-owner');
  if ((input.guarded_text_turns === true && input.windows_guarded_text_turns === true)
    || (input.guarded_user_input === true && input.windows_guarded_user_input === true)) {
    throw new Error("managed-session.guarded-alias-conflict");
  }
  if (process.platform !== "win32"
    && (input.windows_guarded_text_turns === true || input.windows_guarded_user_input === true)) {
    throw new Error("managed-session.windows-guarded-text-boundary-invalid");
  }
  if (input.require_mcp_hook_relay === true && input.hook_bridge !== true) {
    throw new Error("managed-session.mcp-hook-relay-requires-hook-bridge");
  }
  for(const key of ['hook_continuation_state','hook_bind_file_changes','hook_prepared_prompts','hook_acknowledged_prompts','hook_compact_context','hook_owner_text_context','hook_retire_rejected_turns','hook_origin_associations','hook_history_recovery']){
    if(input[key]!==undefined && typeof input[key]!=='boolean')throw new Error('managed-session.hook-mode-invalid');
  }
  if(input.hook_continuation_state===true && (input.hook_bridge!==true || input.require_mcp_hook_relay!==true
    || input.require_restricted_host_profile!==true || input.codex_home==null))
    throw new Error('managed-session.continuation-requires-strict-dedicated-relay');
  if(input.hook_bind_file_changes===true && input.hook_continuation_state!==true)
    throw new Error('managed-session.file-binding-requires-continuation');
  if(input.hook_prepared_prompts===true && input.hook_continuation_state!==true)
    throw new Error('managed-session.prepared-prompts-require-continuation');
  if(input.hook_acknowledged_prompts===true && input.hook_prepared_prompts!==true
    || input.hook_compact_context===true && input.hook_acknowledged_prompts!==true)
    throw new Error('managed-session.acknowledged-prompts-require-prepared-mode');
  if(input.hook_owner_text_context===true && input.hook_compact_context!==true)
    throw Error('managed-session.owner-text-requires-compact-prepared-mode');
  if(input.hook_retire_rejected_turns===true && input.hook_acknowledged_prompts!==true)
    throw Error('managed-session.retirement-requires-acknowledged-mode');
  if(input.hook_origin_associations===true && (input.hook_retire_rejected_turns!==true || process.platform==='win32'))
    throw Error('managed-session.origin-associations-require-posix-retirement');
  if(input.hook_history_recovery===true && (process.platform !== 'linux' || input.hook_origin_associations !== true
    || input.hook_compact_context !== true || input.require_objective_continuity !== true || !input.plan_selection))
    throw Error('managed-session.history-recovery-requires-linux-full-hooks-plan');
  if (input.require_mcp_hook_relay === true && input.codex_home == null
    && process.env.ARE_INTEGRATION_TEST_MODE !== "1") {
    throw new Error("managed-session.mcp-hook-relay-requires-dedicated-codex-home");
  }
  if (input.require_restricted_host_profile === true && input.codex_home == null) {
    throw new Error("managed-session.restricted-host-profile-requires-codex-home");
  }
  if (input.allow_hosted_effects === true && input.require_restricted_host_profile !== true) {
    throw new Error("managed-session.hosted-effects-require-restricted-host-profile");
  }
  if (input.allow_hosted_effects === true && input.cwd_explicit !== true) {
    throw new Error("managed-session.hosted-effects-require-explicit-cwd");
  }
  if (input.codex_home != null && input.require_restricted_host_profile !== true) {
    throw new Error("managed-session.codex-home-requires-restricted-host-profile");
  }
  if (input.windows_sandbox_mode != null && (process.platform !== "win32"
    || input.require_restricted_host_profile !== true
    || !["elevated", "unelevated"].includes(input.windows_sandbox_mode))) {
    throw new Error("managed-session.windows-sandbox-mode-invalid");
  }
  if (input.probe_windows_hosted_effects === true && (process.platform !== "win32"
    || input.windows_sandbox_mode == null || input.require_restricted_host_profile !== true)) {
    throw new Error("managed-session.windows-sandbox-probe-mode-required");
  }
  if ((input.model_wire_upstream !== null && input.model_wire_upstream !== undefined)
    !== (input.model_wire_provider_id !== null && input.model_wire_provider_id !== undefined)) {
    throw new Error("managed-session.model-wire-arguments-must-be-paired");
  }
  if (input.model_wire_upstream != null && input.require_restricted_host_profile !== true) {
    throw new Error("managed-session.model-wire-requires-restricted-host-profile");
  }
  if (input.model_wire_upstream != null && (typeof input.model_wire_upstream !== "string"
    || typeof input.model_wire_provider_id !== "string"
    || !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(input.model_wire_provider_id))) {
    throw new Error("managed-session.model-wire-provider-id-invalid");
  }
  if (input.model_wire_upstream_key_env != null && (input.model_wire_upstream == null
    || typeof input.model_wire_upstream_key_env !== "string"
    || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(input.model_wire_upstream_key_env)
    || ['ARE_MODEL_WIRE_CLIENT_TOKEN', GATEWAY_PROVIDER_TOKEN_ENV].includes(input.model_wire_upstream_key_env.toUpperCase()))) {
    throw new Error("managed-session.model-wire-upstream-key-env-invalid");
  }
  if (guardedTextTurns && (!["win32", "linux"].includes(process.platform)
    || input.probe_unverified_windows_hooks === true || input.require_restricted_host_profile !== true
    || input.model_wire_upstream == null || input.allow_hosted_effects === true)) {
    throw new Error("managed-session.guarded-text-boundary-invalid");
  }
  if (guardedUserInput && !guardedTextTurns) {
    throw new Error("managed-session.guarded-user-input-requires-guarded-text");
  }
  if (guardedUserInput
    ? (typeof input.guarded_plan_model !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(input.guarded_plan_model))
    : input.guarded_plan_model != null) {
    throw new Error("managed-session.guarded-plan-model-invalid");
  }
  if (process.platform === "win32" && input.allow_hosted_effects === true) {
    throw new Error("managed-session.windows-hosted-effect-sandbox-unverified");
  }
  if (input.probe_unverified_windows_hooks === true && (process.platform !== "win32"
    || process.env.ARE_INTEGRATION_TEST_MODE !== "1" || input.hook_bridge !== true)) {
    throw new Error("managed-session.unverified-hook-probe-test-only");
  }
  for (const field of ["repository_root", "codex_command", "state_dir", bundled ? "runtime_bundle" : "config", "cwd"]) {
    if (typeof input?.[field] !== "string" || !isAbsolute(input[field])) throw new Error(`managed-session.${field}-absolute-required`);
  }
  if (input.companion_command !== null && (typeof input.companion_command !== "string"
    || !isAbsolute(input.companion_command))) throw new Error("managed-session.companion-command-absolute-required");
  if (input.companion_evolution_root != null && (input.companion_command == null
    || typeof input.companion_evolution_root !== "string"
    || !isAbsolute(input.companion_evolution_root))) {
    throw new Error("managed-session.companion-evolution-root-requires-companion-and-absolute-path");
  }
  if (input.evolution_signal_log != null && (typeof input.evolution_signal_log !== "string"
    || !isAbsolute(input.evolution_signal_log))) {
    throw new Error("managed-session.evolution-signal-log-absolute-required");
  }
  const repositoryRoot = realpathSync(input.repository_root);
  const stateDir = realpathSync(input.state_dir);
  if (!statSync(repositoryRoot).isDirectory() || !statSync(stateDir).isDirectory()
    || lstatSync(input.state_dir).isSymbolicLink()) throw new Error("managed-session.directory-invalid");
  if (within(repositoryRoot, stateDir)) throw new Error("managed-session.state-inside-repository");
  if (process.platform !== "win32" && (statSync(stateDir).mode & 0o077) !== 0) {
    throw new Error("managed-session.state-directory-not-private");
  }
  if (process.platform !== "win32" && typeof process.getuid === "function"
    && statSync(stateDir).uid !== process.getuid()) throw new Error("managed-session.state-directory-not-owned");
  const evolutionSignalLog = input.evolution_signal_log == null ? null : resolve(input.evolution_signal_log);
  if (evolutionSignalLog) {
    let parent;
    try { parent = realpathSync(dirname(evolutionSignalLog)); }
    catch { throw new Error("managed-session.evolution-signal-log-parent-invalid"); }
    if (!within(stateDir, parent)) {
      throw new Error("managed-session.evolution-signal-log-outside-private-state");
    }
    let existingLog = null;
    try { existingLog = lstatSync(evolutionSignalLog); }
    catch (error) {
      if (error?.code !== "ENOENT") throw new Error("managed-session.evolution-signal-log-file-invalid");
    }
    if (existingLog && !existingLog.isFile()) {
      throw new Error("managed-session.evolution-signal-log-file-invalid");
    }
  }
  const codexHome = input.require_restricted_host_profile
    ? preflightRestrictedHostHome(stateDir, input.codex_home) : null;
  const cwd = realpathSync(input.cwd);
  if (!within(repositoryRoot, cwd)) throw new Error("managed-session.cwd-outside-repository");
  let planSelection = null;
  if (input.plan_selection != null) {
    if (!isAbsolute(input.plan_selection)) throw new Error("managed-session.plan-selection-absolute-required");
    planSelection = loadManagedPlanSelection({workspace: cwd, selection_path: input.plan_selection});
  }
  const codexCommand = realpathSync(input.codex_command);
  const config = bundled ? null : realpathSync(input.config);
  if (!statSync(codexCommand).isFile() || (config && !statSync(config).isFile())) throw new Error("managed-session.file-invalid");
  let runtimeBundle = null;
  let runtimeBundleDigest = null;
  let expectedCodexVersion = null;
  let providerSelection = null;
  if (bundled) {
    const info = lstatSync(input.runtime_bundle);
    if (!info.isFile() || info.size < 1 || info.size > 16 * 1024 * 1024) {
      throw new Error("managed-session.runtime-bundle-file-invalid");
    }
    runtimeBundle = realpathSync(input.runtime_bundle);
    if (within(dirname(runtimeBundle), stateDir)) throw new Error("managed-session.state-inside-bundle-distribution");
    let loaded;
    try { loaded = loadVerifiedRepositoryRuntimeBundle(runtimeBundle,
      {runtime_root: stateDir, runtime_subdirectory: "."}); }
    catch { throw new Error("managed-session.runtime-bundle-unverified:runtime-bundle.invalid"); }
    if (!loaded.ok) throw new Error(`managed-session.runtime-bundle-unverified:${loaded.reason_codes.join(",")}`);
    if (input.provider_endpoint_selection != null) {
      providerSelection = loadGatewayProviderSelection({selection_path: input.provider_endpoint_selection,
        selection_sha256: input.provider_endpoint_selection_sha256, loaded_profile: loaded.value, backend_agent: 'codex'});
      if (providerSelection.value.bindings.some(row => row.requirement_seed === 'selected-plan-obligations') && !planSelection) {
        throw new Error('managed-session.provider-selected-plan-required');
      }
    }
    // Portable source has already been explicitly selected and verified. Refuse
    // incompatible feature requests here, before runManagedSession can launch
    // the model-wire guard, inspect Codex or start a gateway/client. These flags
    // never enable a disabled profile; the gateway keeps its independent checks.
    if (planSelection && (loaded.value.objective_resolution?.enabled !== true
      || loaded.value.objective_resolution?.requirement_tracking !== true)) {
      throw new Error("managed-session.plan-requirement-tracking-required");
    }
    if (input.require_objective_continuity === true && loaded.value.objective_resolution?.enabled !== true) {
      throw new Error("managed-session.objective-continuity-not-configured");
    }
    const evolutionEnabled = loaded.value.evolution_signals?.enabled === true;
    if (evolutionEnabled && !evolutionSignalLog) throw new Error("managed-session.evolution-signal-log-required");
    if (!evolutionEnabled && evolutionSignalLog) throw new Error("managed-session.evolution-signals-disabled");
    runtimeBundleDigest = loaded.bundle_digest;
    expectedCodexVersion = loaded.value.protocol_binding?.observed_codex_version ?? null;
    if(input.ordinary_compact_context===true && expectedCodexVersion!=='codex-cli 0.162.0-alpha.17.2')
      throw Error('managed-session.ordinary-compact-protocol-unsupported');
    if(input.hook_owner_text_context===true && expectedCodexVersion!=='codex-cli 0.162.0-alpha.17.2')
      throw Error('managed-session.owner-text-protocol-unsupported');
  }
  const companionCommand = input.companion_command ? realpathSync(input.companion_command) : null;
  if (companionCommand && !statSync(companionCommand).isFile()) throw new Error("managed-session.companion-file-invalid");
  const companionEvolutionRoot = input.companion_evolution_root
    ? realpathSync(input.companion_evolution_root) : null;
  if (companionEvolutionRoot && !statSync(companionEvolutionRoot).isDirectory()) {
    throw new Error("managed-session.companion-evolution-root-directory-required");
  }
  const socketSuffix = createHash("sha256").update(stateDir).digest("hex").slice(0, 24);
  const gatewaySocket = process.platform === "win32" ? `\\\\.\\pipe\\are-managed-${socketSuffix}` : join(stateDir, "gateway.sock");
  const observationSocket = process.platform === "win32" ? `\\\\.\\pipe\\are-managed-observe-${socketSuffix}` : join(stateDir, "observe.sock");
  const learningSelection = Object.hasOwn(input, 'learning_mode')
    ? createManagedLearningSelection({mode: input.learning_mode,
      repository_root: repositoryRoot, owner_state_dir: stateDir}) : null;
  return {repositoryRoot, stateDir, cwd, codexCommand, config, runtimeBundle, runtimeBundleDigest, expectedCodexVersion, companionCommand,
    startupTimeoutMs: input.startup_timeout_ms === undefined ? READY_TIMEOUT_MS : parseManagedStartupTimeout(input.startup_timeout_ms),
    companionEvolutionRoot, evolutionSignalLog, planSelection, learningSelection, providerSelection,
    codexHome,
    gatewaySocket, observationSocket, port: input.port, hookBridge: input.hook_bridge === true,
    observationTcpPort: input.development_observation_tcp_port ?? null,
    requireMcpHookRelay: input.require_mcp_hook_relay === true,
    hookContinuationState:input.hook_continuation_state===true,
    hookPreparedPrompts:input.hook_prepared_prompts===true,
    hookAcknowledgedPrompts:input.hook_acknowledged_prompts===true,
    hookRetireRejectedTurns:input.hook_retire_rejected_turns===true,
    hookOriginAssociations:input.hook_origin_associations===true,
    hookHistoryRecovery:input.hook_history_recovery===true,
    hookCompactContext:input.hook_compact_context===true,
    hookOwnerTextContext:input.hook_owner_text_context===true,
    ordinaryCompactContext:input.ordinary_compact_context===true,
    bindHookFileChanges:input.hook_bind_file_changes===true,
    probeUnverifiedWindowsHooks: input.probe_unverified_windows_hooks === true,
    allowHostedEffects: input.allow_hosted_effects === true,
    requireObjectiveContinuity: input.require_objective_continuity === true,
    windowsSandboxMode: input.windows_sandbox_mode ?? null,
    probeWindowsHostedEffects: input.probe_windows_hosted_effects === true,
    modelWireUpstream: input.model_wire_upstream ?? null,
    modelWireProviderId: input.model_wire_provider_id ?? null,
    modelWireUpstreamKeyEnv: input.model_wire_upstream_key_env ?? null,
    windowsGuardedTextTurns: input.windows_guarded_text_turns === true,
    windowsGuardedUserInput: input.windows_guarded_user_input === true,
    guardedTextTurns, guardedUserInput,
    guardedPlanModel: input.guarded_plan_model ?? null};
}

// Production launcher source selection, shared with source-only tests. There is
// no automatic substitution of the frozen default or live repository fallback.
export function managedGatewayProfileArgs(config) {
  if (config.runtimeBundle) return ["--runtime-bundle", config.runtimeBundle,
    "--managed-runtime-bundle-digest", config.runtimeBundleDigest,
    "--managed-runtime-root", config.stateDir, "--repository-root", config.repositoryRoot];
  return ["--development-live", "--config", config.config, "--repository-root", config.repositoryRoot];
}

export function managedGatewayProviderArgs(config) {
  return config.providerSelection ? ['--provider-endpoint-selection', config.providerSelection.selection_path,
    '--provider-endpoint-selection-sha256', config.providerSelection.selection_sha256] : [];
}

export function verifyManagedOrdinaryContextReadiness(config, ready) {
  const selected=config.ordinaryCompactContext===true;
  if ((ready?.allow_compact_ordinary_context??false)!==selected
    || selected && (ready.require_model_entry_receipt!==true || ready.allow_prepared_continuations!==false
      || ready.allow_acknowledged_prepared_prompts!==false || ready.allow_compact_prepared_context!==false))
    throw Error('managed-session.gateway-ordinary-context-selection-mismatch');
}

export function verifyManagedOwnerTextContextReadiness(config,ready) {
  const selected=config.hookOwnerTextContext===true;
  if((ready?.allow_owner_text_context??false)!==selected
    ||selected&&(ready.require_model_entry_receipt!==true||ready.allow_prepared_continuations!==true
      ||ready.allow_acknowledged_prepared_prompts!==true||ready.allow_compact_prepared_context!==true
      ||ready.allow_compact_ordinary_context===true||ready.backend_agent!=='codex'
      ||ready.observed_backend_version!=='codex-cli 0.162.0-alpha.17.2'))
    throw Error('managed-session.gateway-owner-text-selection-mismatch');
}

export function verifyManagedGatewayProviderReadiness(config, ready) {
  const observation = ready?.provider_endpoint;
  if (!config.providerSelection) {
    if (observation && observation.status !== 'disabled') throw new Error('managed-session.gateway-provider-binding-mismatch');
    return;
  }
  if (!observation || observation.status !== 'selected-unprobed' || observation.qualification !== 'unqualified'
    || observation.authority_effect !== 'none' || observation.backend_agent !== 'codex'
    || observation.active_request_count !== 0
    || observation.transport_observation !== 'not-observed'
    || observation.selection_digest !== config.providerSelection.selection_digest
    || observation.selection_sha256 !== config.providerSelection.selection_sha256
    || observation.limits === null || typeof observation.limits !== 'object'
    || Object.keys(observation.limits).length !== 3
    || ['timeout_ms', 'max_frame_bytes', 'max_in_flight'].some(key => !Object.hasOwn(observation.limits, key)
      || observation.limits[key] !== config.providerSelection.value.limits[key])) {
    throw new Error('managed-session.gateway-provider-binding-mismatch');
  }
}

export function verifyManagedGatewayProfileReadiness(config, ready) {
  const expectedMode = config.runtimeBundle ? "product-bundle" : "development-live";
  if (ready?.profile_source_mode !== expectedMode
    || (ready.runtime_bundle_digest ?? null) !== config.runtimeBundleDigest) {
    throw new Error("managed-session.gateway-profile-source-binding-mismatch");
  }
  if (config.expectedCodexVersion != null && ready.observed_backend_version !== config.expectedCodexVersion)
    throw Error('managed-session.gateway-profile-version-binding-mismatch');
}

// Diagnostic-only projection. Never relay arbitrary child text, extra fields,
// prompts, paths or tokens, and never interpret a failure as readiness.
export function managedOwnedRecoveryDiagnostic(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  const fields = Object.getOwnPropertyDescriptors(record);
  const keys = ['schema_version','quarantine_closed','guard_reason','stop_reason',
    'maximum_retained_bytes','retained_bytes','normal_owner_retained_bytes',
    'normal_request_retained_bytes','authority_effect'];
  if (Reflect.ownKeys(fields).length !== keys.length
    || keys.some(key => !fields[key] || !Object.hasOwn(fields[key], 'value'))) return null;
  const value = Object.fromEntries(keys.map(key => [key, fields[key].value]));
  if (value.schema_version !== 'are.owned-recovery-failure-observation/v1'
    || value.quarantine_closed !== true || value.authority_effect !== 'none'
    || value.guard_reason !== null && !OWNED_NATIVE_REFUSAL_CODES.includes(value.guard_reason)
    || value.stop_reason !== null && !['deadline','stale-owner','protocol-failure','read-failure',
      'owner-close','owner-stop','gateway-shutdown'].includes(value.stop_reason)
    || keys.slice(4, 8).some(key => value[key] !== null
      && (!Number.isSafeInteger(value[key]) || value[key] < 0))) return null;
  return Object.freeze(value);
}

// Explicit Node diagnostic selection only. Never inherit loaders, inspection
// listeners, arbitrary output paths or other parent VM options into custody.
// The validated private state directory owns the generated sampling artifact.
export function managedOwnedWorkerDiagnosticArgs(stateDir, execArgv = process.execArgv) {
  if (!Array.isArray(execArgv) || !execArgv.includes('--cpu-prof')) return [];
  if (process.platform !== 'linux' || typeof stateDir !== 'string'
    || !isAbsolute(stateDir) || resolve(stateDir) !== stateDir)
    throw Error('managed-session.owned-profile-directory-invalid');
  return ['--cpu-prof', '--cpu-prof-dir=' + stateDir];
}

function launch(script, args, env, shutdownMessage = null, diagnosticDirectory = null) {
  const diagnosticArgs = script === ownedWorkerEntry && diagnosticDirectory !== null
    ? managedOwnedWorkerDiagnosticArgs(diagnosticDirectory) : [];
  const child = spawn(process.execPath, [...diagnosticArgs, script, ...args], {env,
    stdio: ["ignore", "ignore", "pipe", ...(shutdownMessage ? ["ipc"] : [])], windowsHide: true});
  const shutdown = createManagedChildShutdown(child, {shutdownMessage});
  const lines = createInterface({input: child.stderr, crlfDelay: Infinity});
  const ready = new Map();
  const readyRecords = new Map();
  let lastReason = null;
  let lastDetail = null;
  lines.on("line", line => {
    let record;
    try { record = JSON.parse(line); } catch { return; }
    const ownedFailure = managedOwnedRecoveryDiagnostic(record);
    if (ownedFailure) process.stderr.write(JSON.stringify(ownedFailure) + '\n');
    if (typeof record.reason === "string") lastReason = record.reason;
    else if (Array.isArray(record.reason_codes)) {
      const codes = record.reason_codes.filter(code => typeof code === "string" && /^[a-z0-9.-]{1,96}$/.test(code));
      if (codes.length > 0) lastReason = codes.slice(0, 4).join(",");
    }
    if (typeof record.detail === "string" && /^[\w .:/()-]{1,256}$/.test(record.detail)) lastDetail = record.detail;
    if (typeof record.schema_version === "string") {
      readyRecords.set(record.schema_version, record);
      ready.get(record.schema_version)?.(record);
    }
  });
  return {child, ready, readyRecords, shutdownMessage, shutdown,
    diagnostics: () => lastReason && lastDetail ? `${lastReason}: ${lastDetail}` : lastReason};
}

function awaitReady(process, schema, timeoutMs = READY_TIMEOUT_MS) {
  if (process.readyRecords.has(schema)) return Promise.resolve(process.readyRecords.get(schema));
  return new Promise((resolveReady, rejectReady) => {
    const clear = () => {
      clearTimeout(timer);
      process.ready.delete(schema);
      process.child.off("error", onError);
      process.child.off("exit", onExit);
    };
    const fail = reason => { clear(); rejectReady(new Error(reason)); };
    const onError = () => fail(`${schema}:spawn-failed`);
    const onExit = () => fail(process.diagnostics() ?? `${schema}:exited`);
    const timer = setTimeout(() => fail(`${schema}:timeout`), timeoutMs);
    process.ready.set(schema, record => { clear(); resolveReady(record); });
    process.child.once("error", onError);
    process.child.once("exit", onExit);
  });
}

async function stop(process) {
  await process?.shutdown.close();
}

function watchExit(process, component) {
  if (process.child.exitCode !== null || process.child.signalCode !== null) return Promise.resolve(component);
  return once(process.child, "exit").then(() => component);
}

export function verifyManagedPreparedAdmissionReadiness(config,ready) {
  managedHookSelection(config); // Same fixed typed/prerequisite selection as launch.
  const expected=config.hookPreparedPrompts?{require_prepared_prompts:true,
    require_acknowledged_prepared_prompts:config.hookAcknowledgedPrompts,
    ...(config.hookRetireRejectedTurns?{retirement_selected:true}:{}),
    ...(config.hookOriginAssociations?{origin_associations_selected:true}:{}),
    rendezvous_required:config.hookAcknowledgedPrompts,connection_bound:config.hookAcknowledgedPrompts,authority_effect:'none'}:null;
  if(digestValue(ready?.prepared_admission??null)!==digestValue(expected))
    throw Error('managed-session.client-prepared-admission-selection-mismatch');
  if (config.hookHistoryRecovery && (ready?.history_recovery?.admitted !== true
    || !['ordinary', 'held-reconnected'].includes(ready.history_recovery.mode)
    || ready.history_recovery.authority_effect !== 'none' || Object.keys(ready.history_recovery).length !== 3))
    throw Error('managed-session.client-history-admission-unverified');
  return expected;
}

export function managedCompanionIngressDeclaration(platform, probeUnverifiedWindowsHooks, windowsGuardedTextTurns = false) {
  return platform === "win32" && !probeUnverifiedWindowsHooks && !windowsGuardedTextTurns
    ? "windows-client.hook-boundary-unverified" : "unknown";
}

export function managedObjectiveContinuityReadiness(gatewayReady) {
  const status = ["configured", "disabled"].includes(gatewayReady?.objective_continuity_status)
    ? gatewayReady.objective_continuity_status : "not-reported";
  const requirementTracking = typeof gatewayReady?.objective_requirement_tracking === "boolean"
    ? gatewayReady.objective_requirement_tracking : null;
  return {status, requirementTracking};
}

export function isManagedStopMessage(message) {
  if (message === null || typeof message !== "object" || Array.isArray(message)) return false;
  const fields = Object.getOwnPropertyDescriptors(message);
  return Reflect.ownKeys(fields).length === 1
    && fields.schema_version?.value === "are.managed-session-stop/v1";
}

export function isManagedTestGuardFaultMessage(message) {
  return message !== null && typeof message === "object" && !Array.isArray(message)
    && message.schema_version === "are.integration-test-stop-model-wire-guard/v1"
    && Object.keys(message).length === 1;
}

export {selectManagedCompanionLaunch, managedCompanionEvolutionEnvironment} from '../src/managed-companion-lifecycle.mjs';

const historyDataKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value))
  && Reflect.ownKeys(value).length === keys.length && keys.every(key => {
    const d = Object.getOwnPropertyDescriptor(value, key); return d?.enumerable && Object.hasOwn(d, 'value');
  });

// Host API opt-in only. No discovery, default callback, CLI activation or spawn.
export function splitManagedCompanionHistoryOptions(options) {
  const keys = options && typeof options === 'object' ? Reflect.ownKeys(options) : [];
  if (!historyDataKeys(options, keys) || keys.some(key =>
    !['provider_service', 'provider_bootstrap', 'companion_history'].includes(key))) {
    throw Error('managed-session.provider-lifetime-options-invalid');
  }
  const {companion_history, ...providerOptions} = options;
  if (companion_history !== undefined && typeof companion_history !== 'function') {
    throw Error('managed-session.companion-history-option-invalid');
  }
  return {providerOptions, provision: companion_history ?? null};
}

export async function prepareManagedCompanionHistorySelection(owner, provision) {
  try {
    owner.assertReady();
    if (owner.inspect().ownership !== 'managed' || typeof provision !== 'function') throw Error();
    const selected = await provision(owner);
    owner.assertReady();
    if (!historyDataKeys(selected, ['schema_version', 'package_digest', 'source_closure_digest',
      'reader_digest', 'environment', 'qualification', 'authority_effect'])
      || selected.schema_version !== 'are.companion-packaged-history-selection/v1'
      || selected.qualification !== 'unqualified' || selected.authority_effect !== 'none'
      || !['package_digest', 'source_closure_digest', 'reader_digest'].every(key =>
        typeof selected[key] === 'string' && /^[a-f0-9]{64}$/.test(selected[key]))) throw Error();
    const names = ['ARE_COMPANION_PROVIDER_HISTORY_CONFIG', 'ARE_COMPANION_PROVIDER_HISTORY_CONFIG_SHA256',
      'ARE_COMPANION_PROVIDER_HISTORY_READER_SELECTION', 'ARE_COMPANION_PROVIDER_HISTORY_READER_SELECTION_SHA256',
      'ARE_COMPANION_NODE', 'ARE_COMPANION_ENTRY'];
    if (!historyDataKeys(selected.environment, names) || names.some(key => {
      const value = selected.environment[key];
      return typeof value !== 'string' || value.length > 4096 || value.includes('\0')
        || (key.endsWith('_SHA256') ? !/^[a-f0-9]{64}$/.test(value) : !isAbsolute(value) || resolve(value) !== value);
    }) || selected.environment.ARE_COMPANION_PROVIDER_HISTORY_READER_SELECTION_SHA256 !== selected.reader_digest) throw Error();
    // The explicit trusted Host callback owns package/source checks. Capture its
    // six strings rather than retaining mutable caller-owned environment state.
    return Object.freeze({...selected, environment: Object.freeze({...selected.environment})});
  } catch {throw Error('managed-session.companion-history-selection-unverified');}
}

// Source-owned packaged loader, selected only by explicit private file/pins.
// No implicit latest profile, environment selection or native/provider startup.
export async function loadManagedSessionHostOptions(input) {
  const result = {};
  if (input.provider_bootstrap_selection != null) {
    result.provider_bootstrap = Object.freeze({selection_path: input.provider_bootstrap_selection,
      selection_sha256: input.provider_bootstrap_selection_sha256});
  }
  if (input.companion_history_profile != null) {
    try {
      if (!process.execArgv.includes('--experimental-vm-modules')) throw Error();
      const {loadManagedCompanionHistoryProfile} = await import('../src/managed-companion-history-profile.mjs');
      result.companion_history = loadManagedCompanionHistoryProfile({selection_path: input.companion_history_profile,
        selection_sha256: input.companion_history_profile_sha256}).companion_history;
    } catch {throw Error('managed-session.companion-history-profile-unverified');}
  }
  return Object.freeze(result);
}

export async function runManagedSession(input, output = process.stdout, options = {}) {
  const parentStop = createManagedHostStopSignal(process, {isStopMessage: isManagedStopMessage});
  const state = {ready: false, cleanupStarted: false, cleanupCompleted: false, interruption: null};
  try {
    parentStop.assertRunning();
    return await runManagedSessionLifecycle(input, output, options, parentStop, state);
  } catch (error) {
    const primary = state.interruption ?? error;
    if (!state.ready && primary?.code === 'ARE_OWNER_STOPPED' && parentStop.reason() !== null) {
      throw new ManagedSessionStartupInterrupted(Object.freeze({
        schema_version: 'are.managed-session-start-interrupted/v1', ok: false,
        reason: 'managed-session.owner-stopped', stop_reason: parentStop.reason(),
        cleanup_status: state.cleanupCompleted ? 'completed' : state.cleanupStarted ? 'failed' : 'not-started',
        cleanup_reason: state.cleanupStarted && !state.cleanupCompleted ? 'managed-session.cleanup-unconfirmed' : null,
        authority_effect: 'none'}));
    }
    throw error;
  } finally {parentStop.close();}
}

class ManagedSessionStartupInterrupted extends Error {
  constructor(record) {super(record.reason); this.record = record;}
}

async function runManagedSessionLifecycle(input, output, options, parentStop, state) {
  splitManagedCompanionHistoryOptions(options);
  parentStop.assertRunning();
  const config = bindManagedRestrictedProfileVersion(preflightManagedSession(input));
  parentStop.assertRunning();
  const hostOptions = await loadManagedSessionHostOptions(input);
  parentStop.assertRunning();
  if (Object.keys(hostOptions).some(key => Object.hasOwn(options, key))) throw Error('managed-session.host-profile-options-conflict');
  const {providerOptions, provision} = splitManagedCompanionHistoryOptions({...options, ...hostOptions});
  const providerToken = config.providerSelection ? process.env[GATEWAY_PROVIDER_TOKEN_ENV] : null;
  if (config.providerSelection && !validGatewayProviderToken(providerToken)) throw new Error('managed-session.provider-token-invalid');
  const providerLifetime = createManagedGatewayProviderLifetime({config, token: providerToken, options: providerOptions});
  if (provision && (!config.companionCommand || providerLifetime.inspect().ownership !== 'managed')) {
    throw Error('managed-session.companion-history-requires-managed-owner-and-companion');
  }
  const hookProfile = config.requireMcpHookRelay
    ? validateHostedMcpHookProfile(config.codexHome ?? process.env.CODEX_HOME) : null;
  const companionLaunch = selectManagedCompanionLaunch(config.companionCommand);
  if (config.observationTcpPort !== null
    && (typeof process.env.ARE_ADAPTER_OBSERVATION_TOKEN !== "string"
      || Buffer.byteLength(process.env.ARE_ADAPTER_OBSERVATION_TOKEN) < 32)) {
    throw new Error("managed-session.observation-tcp-token-required");
  }
  const hostedEffectRoot = config.allowHostedEffects
    ? resolveHostedEffectRoot({repository_root: config.repositoryRoot, effect_root: config.cwd}) : null;
  const hookSelection=managedHookSelection(config);
  const expectedMcpServers=hookSelection.expected_mcp_servers;
  const restrictedConfigDigest = config.codexHome ? restrictedHostConfigDigest(config.codexHome) : null;
  const launchEnv = {...process.env, ...(config.codexHome ? {CODEX_HOME: config.codexHome} : {})};
  delete launchEnv.ARE_ADAPTER_OBSERVATION_TOKEN;
  delete launchEnv.ARE_HOSTED_REJOIN_OBSERVATION_TOKEN;
  delete launchEnv.ARE_COMPANION_HOSTED_REJOIN_URL;
  delete launchEnv.ARE_MODEL_WIRE_CLIENT_TOKEN;
  for (const key of Object.keys(launchEnv)) if (key.toUpperCase() === GATEWAY_PROVIDER_TOKEN_ENV) delete launchEnv[key];
  delete launchEnv.ARE_MANAGED_GUARDED_TEXT_ONLY;
  delete launchEnv.ARE_MANAGED_GUARDED_USER_INPUT_PLAN;
  delete launchEnv.ARE_MANAGED_GUARDED_PLAN_MODEL;
  delete launchEnv.ARE_MANAGED_REQUIREMENT_TRACKING_POSTURE;
  delete launchEnv.ARE_MANAGED_MODEL_ENTRY_BOUNDARY;
  delete launchEnv.ARE_COMPANION_GUARDED_PLAN_INPUT;
  delete launchEnv.ARE_MANAGED_IPC_REQUIRED;
  if (config.modelWireUpstreamKeyEnv) delete launchEnv[config.modelWireUpstreamKeyEnv];
  let turnIngressDeclaration;
  const connectionToken = randomBytes(32).toString("hex");
  const observationToken = config.observationTcpPort === null
    ? randomBytes(32).toString("hex") : process.env.ARE_ADAPTER_OBSERVATION_TOKEN;
  const observationEndpoint = config.observationTcpPort === null
    ? config.observationSocket : `tcp://127.0.0.1:${config.observationTcpPort}`;
  const hostedInputKey = randomBytes(32).toString("hex");
  const hostedRejoinObservationToken = config.companionCommand
    ? randomBytes(32).toString("hex") : null;
  const modelWireClientToken = config.modelWireUpstream ? randomBytes(32).toString("hex") : null;
  let gateway, client, companion, modelWireGuard, guardHeartbeatTimer, providerObservationOwner, companionHistory;
  const testGuardFault = message => {
    if (process.env.ARE_INTEGRATION_TEST_MODE === "1" && modelWireGuard
      && isManagedTestGuardFaultMessage(message)) void modelWireGuard.close();
  };
  try {
    state.cleanupStarted = true;
    parentStop.assertRunning();
    if (process.connected) process.on('message', testGuardFault);
    await providerLifetime.start();
    parentStop.assertRunning();
    if (provision) companionHistory = await prepareManagedCompanionHistorySelection(providerLifetime, provision);
    parentStop.assertRunning();
    if (config.modelWireUpstream) modelWireGuard = await startModelWireGuard({
      upstreamUrl: config.modelWireUpstream,
      allowedToolNames: config.allowHostedEffects ? [HOSTED_EFFECT_TOOL_NAME]
        : config.guardedUserInput ? ["request_user_input"] : [],
      clientToken: modelWireClientToken,
      upstreamBearerToken: config.modelWireUpstreamKeyEnv
        ? process.env[config.modelWireUpstreamKeyEnv] ?? null : null});
    parentStop.assertRunning();
    const modelWireLaunchBinding = modelWireGuard ? createManagedModelWireLaunchBinding({
      provider_id: config.modelWireProviderId, base_url: modelWireGuard.url}) : null;
    const codexPrefixArgs = modelWireLaunchBinding ? managedModelWirePrefixArgs(modelWireLaunchBinding) : [];
    if (config.codexHome) {
      const restrictedPreflight = await verifyRestrictedHostProfile({codexCommand: config.codexCommand,
        codexHome: config.codexHome, cwd: config.cwd, expectedMcpServers, codexPrefixArgs,
        expectedCodexVersion: config.expectedCodexVersion, managedModelWireBinding: modelWireLaunchBinding,
        expectedWindowsSandbox: config.windowsSandboxMode,
        probeWindowsHostedEffects: config.probeWindowsHostedEffects,
        expectedModelWire: modelWireGuard ? {provider_id: config.modelWireProviderId,
          base_url: modelWireGuard.url, env_header_var: "ARE_MODEL_WIRE_CLIENT_TOKEN"} : null,
        baseEnv: launchEnv,
        envOverrides: modelWireGuard ? {ARE_MODEL_WIRE_CLIENT_TOKEN: modelWireClientToken} : {}});
      parentStop.assertRunning();
      if (config.probeWindowsHostedEffects
        && restrictedPreflight.windows_hosted_command_sandbox?.status !== "passed") {
        throw new Error("managed-session.windows-sandbox-probe-incomplete");
      }
      if (restrictedHostConfigDigest(config.codexHome) !== restrictedConfigDigest) {
        throw new Error("managed-session.restricted-host-config-changed-during-preflight");
      }
    }
    const guardedTextOnly = config.guardedTextTurns && Boolean(modelWireGuard);
    turnIngressDeclaration = managedCompanionIngressDeclaration(process.platform,
      config.probeUnverifiedWindowsHooks, guardedTextOnly);
    const gatewayArgs = [...managedGatewayProfileArgs(config), ...managedGatewayProviderArgs(config), ...hookSelection.gateway_args, "--listen", config.gatewaySocket,
      "--backend", "direct-stdio", "--codex-command", config.codexCommand,
      "--session-store", join(config.stateDir, "sessions.jsonl"),
      "--reasoning-state-dir", join(config.stateDir, "reasoning-state")];
    if (config.learningSelection) gatewayArgs.push('--managed-learning-mode', config.learningSelection.mode,
      '--managed-learning-owner-dir', config.stateDir);
    for (const arg of codexPrefixArgs) gatewayArgs.push("--codex-prefix-arg", arg);
    if (turnIngressDeclaration !== "unknown") gatewayArgs.push("--managed-turn-ingress-blocked-reason", turnIngressDeclaration);
    if (config.requireMcpHookRelay) gatewayArgs.push("--require-mcp-hook-relay");
    if (config.codexHome) gatewayArgs.push("--require-restricted-mcp-catalog",
      "--restricted-host-config-sha256", restrictedConfigDigest);
    if (config.probeWindowsHostedEffects) gatewayArgs.push("--windows-backend-sandbox-mode",
      config.windowsSandboxMode, "--windows-backend-workspace-root", config.cwd);
    if (config.allowHostedEffects) gatewayArgs.push("--allow-hosted-effects",
      "--hosted-effect-root", hostedEffectRoot.root);
    if (config.evolutionSignalLog) gatewayArgs.push("--evolution-signal-log", config.evolutionSignalLog);
    if (config.planSelection) gatewayArgs.push("--plan-selection", config.planSelection.descriptor.selection_path,
      "--plan-workspace", config.planSelection.descriptor.workspace,
      "--plan-selection-sha256", config.planSelection.descriptor.selection_digest);
    if (config.companionCommand) gatewayArgs.push("--development-observation-socket", config.observationSocket);
    else if (config.observationTcpPort !== null) gatewayArgs.push("--development-observation-tcp-port",
      String(config.observationTcpPort));
    if (modelWireGuard) gatewayArgs.push("--managed-model-wire-guard-expected",
      "--managed-model-wire-provider-id", modelWireLaunchBinding.provider_id,
      "--managed-model-wire-base-url", modelWireLaunchBinding.base_url);
    providerLifetime.assertReady();
    parentStop.assertRunning();
    gateway = launch(config.hookHistoryRecovery ? ownedWorkerEntry : gatewayEntry,
    config.hookHistoryRecovery ? [] : gatewayArgs, {...launchEnv,
      ARE_MANAGED_IPC_REQUIRED: "bound-by-managed-launcher/v1",
      ARE_GATEWAY_CONNECTION_TOKEN: connectionToken,
      ARE_HOSTED_INPUT_ATTESTATION_KEY: hostedInputKey,
      ...(config.providerSelection ? {[GATEWAY_PROVIDER_TOKEN_ENV]: providerToken} : {}),
      ...(modelWireGuard ? {ARE_MODEL_WIRE_CLIENT_TOKEN: modelWireClientToken} : {}),
      ...(config.companionCommand || config.observationTcpPort !== null
        ? {ARE_ADAPTER_OBSERVATION_TOKEN: observationToken} : {})},
    config.hookHistoryRecovery ? 'are.owned-worker-stop/v1' : "are.codex-gateway-stop/v1",
    config.hookHistoryRecovery ? config.stateDir : null);
    providerObservationOwner = attachProviderLifetimeObservationOwner({channel: gateway.child,
      owner: providerLifetime, selected: config.providerSelection ?? null,
      companion_reader: () => readManagedCompanionObservation(companion, {backend_agent: 'codex', launch: companionLaunch})});
    if (config.hookHistoryRecovery) gateway.child.send({schema_version: 'are.owned-worker-gateway-bootstrap/v1',
      args: gatewayArgs, state_path: join(config.stateDir, 'client-state.json')}, error => {
      if (error) void gateway.shutdown.close();
    });
    const gatewayReady = await parentStop.wait(providerLifetime.wait(awaitReady(gateway, "are.gateway-ready/v1", config.startupTimeoutMs)));
    verifyManagedGatewayProfileReadiness(config, gatewayReady);
    verifyManagedGatewayProviderReadiness(config, gatewayReady);
    if (config.planSelection && (!gatewayReady.plan_context || digestValue(gatewayReady.plan_context)
      !== digestValue(config.planSelection.readiness))) {
      throw new Error("managed-session.gateway-plan-binding-mismatch");
    }
    if ((gatewayReady.evolution_signal_intake?.status ?? "disabled")
      !== (config.evolutionSignalLog ? "ready" : "disabled")) {
      throw new Error("managed-session.gateway-evolution-intake-binding-mismatch");
    }
    const objectiveContinuity = managedObjectiveContinuityReadiness(gatewayReady);
    const requirementTrackingPosture = objectiveContinuity.status === "disabled" ? "disabled"
      : objectiveContinuity.status === "configured"
        ? objectiveContinuity.requirementTracking === true ? "enabled"
          : objectiveContinuity.requirementTracking === false ? "disabled" : "unverified"
        : "unverified";
    if (config.requireObjectiveContinuity
      && objectiveContinuity.status !== "configured") {
      throw new Error("managed-session.objective-continuity-not-configured");
    }
    if ((gatewayReady.managed_turn_ingress_blocked_reason ?? null)
      !== (turnIngressDeclaration === "unknown" ? null : turnIngressDeclaration)) {
      throw new Error("managed-session.gateway-turn-ingress-binding-mismatch");
    }
    if (gatewayReady.managed_model_wire_guard_expected !== Boolean(modelWireGuard)) {
      throw new Error("managed-session.gateway-model-wire-guard-binding-mismatch");
    }
    if ((gatewayReady.managed_model_wire_launch_binding_digest ?? null)
      !== (modelWireLaunchBinding?.binding_digest ?? null)) {
      throw new Error("managed-session.gateway-model-wire-launch-binding-mismatch");
    }
    if (digestValue(gatewayReady.managed_learning_selection)
      !== digestValue(managedLearningReadiness(config.learningSelection))) {
      throw new Error('managed-session.gateway-learning-selection-binding-mismatch');
    }
    if (gatewayReady.require_mcp_hook_relay !== config.requireMcpHookRelay) {
      throw new Error("managed-session.gateway-mcp-hook-relay-binding-mismatch");
    }
    if (config.hookPreparedPrompts && (gatewayReady.require_model_entry_receipt !== true
      || gatewayReady.allow_prepared_continuations !== true)) {
      throw Error('managed-session.gateway-prepared-receipt-gate-mismatch');
    }
    if (config.hookAcknowledgedPrompts && gatewayReady.allow_acknowledged_prepared_prompts !== true
      || config.hookCompactContext && gatewayReady.allow_compact_prepared_context !== true)
      throw Error('managed-session.gateway-acknowledged-selection-mismatch');
    verifyManagedOrdinaryContextReadiness(config,gatewayReady);
    verifyManagedOwnerTextContextReadiness(config,gatewayReady);
    if (gatewayReady.require_restricted_mcp_catalog !== Boolean(config.codexHome)) {
      throw new Error("managed-session.gateway-restricted-mcp-catalog-binding-mismatch");
    }
    if ((gatewayReady.windows_backend_sandbox_attestation_mode ?? null)
      !== (config.probeWindowsHostedEffects ? config.windowsSandboxMode : null)) {
      throw new Error("managed-session.gateway-windows-backend-attestation-binding-mismatch");
    }
    if (gatewayReady.allow_hosted_effects !== config.allowHostedEffects) {
      throw new Error("managed-session.gateway-hosted-effects-binding-mismatch");
    }
    if (gatewayReady.observation_transport !== (config.observationTcpPort !== null
      ? "loopback-tcp-development" : config.companionCommand ? "local-ipc-development" : "disabled")) {
      throw new Error("managed-session.gateway-observation-transport-mismatch");
    }
    if (gatewayReady.hosted_effect_root_sha256 !== (hostedEffectRoot?.sha256 ?? null)) {
      throw new Error("managed-session.gateway-hosted-effect-root-mismatch");
    }
    if (config.codexHome && gatewayReady.restricted_host_config_sha256 !== restrictedConfigDigest) {
      throw new Error("managed-session.gateway-restricted-host-config-binding-mismatch");
    }
    if (modelWireGuard) {
      const sendGuardHeartbeat = () => {
        if (gateway.child.connected && modelWireGuard.inspect().listening) {
          // The child-exit watcher owns channel loss; consume a racing send error.
          gateway.child.send({schema_version: "are.managed-model-wire-guard-heartbeat/v1"}, () => {});
        }
      };
      sendGuardHeartbeat();
      guardHeartbeatTimer = setInterval(sendGuardHeartbeat, 1000);
    }
    const clientArgs = ["--socket", config.gatewaySocket, "--repository-root", config.repositoryRoot,
      "--cwd", config.cwd, "--state-file", join(config.stateDir, "client-state.json"),
      "--port", String(config.port)];
    clientArgs.push(...hookSelection.client_args);
    if (config.codexHome) clientArgs.push("--require-restricted-mcp-catalog");
    if (config.allowHostedEffects) clientArgs.push("--allow-hosted-effects",
      "--hosted-effect-root", hostedEffectRoot.root);
    if (config.probeUnverifiedWindowsHooks) clientArgs.push("--probe-unverified-windows-hooks");
    providerLifetime.assertReady();
    parentStop.assertRunning();
    const clientEnvironment = {
      ARE_MANAGED_IPC_REQUIRED: "bound-by-managed-launcher/v1",
      ARE_MANAGED_REQUIREMENT_TRACKING_POSTURE: requirementTrackingPosture,
      ARE_GATEWAY_CONNECTION_TOKEN: connectionToken,
      ARE_HOSTED_INPUT_ATTESTATION_KEY: hostedInputKey,
      ...(hostedRejoinObservationToken
        ? {ARE_HOSTED_REJOIN_OBSERVATION_TOKEN: hostedRejoinObservationToken} : {}),
      ...(guardedTextOnly ? {ARE_MANAGED_GUARDED_TEXT_ONLY: "bound-by-managed-launcher/v1"} : {}),
      ...(config.guardedUserInput
        ? {ARE_MANAGED_GUARDED_USER_INPUT_PLAN: "bound-by-managed-launcher/v1",
          ARE_MANAGED_GUARDED_PLAN_MODEL: config.guardedPlanModel} : {})};
    if (config.hookHistoryRecovery) {
      parentStop.assertRunning();
      client = gateway;
      gateway.child.send({schema_version: 'are.owned-worker-client-bootstrap/v1', args: clientArgs,
        environment: clientEnvironment}, error => {if (error) void gateway.shutdown.close();});
    } else {
      parentStop.assertRunning();
      client = launch(clientEntry, clientArgs, {...launchEnv, ...clientEnvironment}, "are.codex-windows-client-stop/v1");
    }
    const clientReady = await parentStop.wait(providerLifetime.wait(awaitReady(client, "are.codex-windows-client-ready/v1", config.startupTimeoutMs)));
    verifyManagedPreparedAdmissionReadiness(config,clientReady);
    const hostedRejoinUrl = new URL("/api/observation/rejoin", clientReady.launch_url);
    if (hostedRejoinUrl.protocol !== "http:"
      || !["127.0.0.1", "localhost", "[::1]"].includes(hostedRejoinUrl.hostname)) {
      throw new Error("managed-session.hosted-rejoin-observation-not-loopback");
    }
    if (config.observationTcpPort !== null) {
      const observed = await parentStop.wait(readAdapterObservation({socket_path: observationEndpoint,
        token: observationToken, timeout_ms: 2500}));
      if (observed.gateway.status !== "running" || observed.runtime_epoch_id !== gatewayReady.runtime_epoch_id) {
        throw new Error("managed-session.observation-tcp-source-mismatch");
      }
    }
    if (clientReady.require_restricted_mcp_catalog !== Boolean(config.codexHome)) {
      throw new Error("managed-session.client-restricted-mcp-catalog-binding-mismatch");
    }
    if (clientReady.allow_hosted_effects !== config.allowHostedEffects) {
      throw new Error("managed-session.client-hosted-effects-binding-mismatch");
    }
    if (clientReady.guarded_text_only_model_wire !== guardedTextOnly) {
      throw new Error("managed-session.client-guarded-text-boundary-mismatch");
    }
    if (clientReady.guarded_user_input_plan !== config.guardedUserInput) {
      throw new Error("managed-session.client-guarded-user-input-boundary-mismatch");
    }
    if (clientReady.hosted_effect_root_sha256 !== (hostedEffectRoot?.sha256 ?? null)) {
      throw new Error("managed-session.client-hosted-effect-root-mismatch");
    }
    if (clientReady.requirement_tracking_posture !== requirementTrackingPosture) {
      throw new Error("managed-session.client-requirement-tracking-binding-mismatch");
    }
    if (companionLaunch) {
      providerLifetime.assertReady();
      parentStop.assertRunning();
      companion = startManagedCompanion({launch: companionLaunch,
        env: {...managedCompanionEvolutionEnvironment(launchEnv, config.companionEvolutionRoot,
          config.evolutionSignalLog),
          ARE_COMPANION_OBSERVATION_SOCKET: config.observationSocket,
          ARE_ADAPTER_OBSERVATION_TOKEN: observationToken,
          ...(hostedRejoinObservationToken ? {
            ARE_COMPANION_HOSTED_REJOIN_URL: hostedRejoinUrl.href,
            ARE_HOSTED_REJOIN_OBSERVATION_TOKEN: hostedRejoinObservationToken} : {}),
          ARE_MANAGED_CLIENT_TURN_INGRESS: turnIngressDeclaration,
          ...(guardedTextOnly ? {ARE_MANAGED_MODEL_ENTRY_BOUNDARY: "guarded-text-only-candidate"} : {}),
          ...(config.guardedUserInput ? {ARE_COMPANION_GUARDED_PLAN_INPUT: "launch-declared-candidate/v1"} : {}),
          ...(companionHistory?.environment ?? {})}});
      await parentStop.wait(providerLifetime.wait(companion.ready));
      companion.assertReady();
    }
    let windowsBackendSandboxStatus = config.probeWindowsHostedEffects
      ? "not-observed" : "not-requested";
    if (config.probeWindowsHostedEffects && config.companionCommand) {
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        parentStop.assertRunning();
        try {
          const observed = await readAdapterObservation({socket_path: config.observationSocket,
            token: observationToken, timeout_ms: 1000});
          windowsBackendSandboxStatus = observed.windows_backend_sandbox.status;
          if (["passed-all-active-backends", "failed"].includes(windowsBackendSandboxStatus)) break;
        } catch { /* A missing observation remains unverified, never a pass. */ }
        await parentStop.wait(new Promise(resolveDelay => setTimeout(resolveDelay, 250)));
      }
    }
    providerLifetime.assertReady();
    parentStop.assertRunning();
    companion?.assertReady();
    output.write(`${JSON.stringify({schema_version: "are.managed-session-ready/v1", ok: true,
      provider_service: providerLifetime.inspect(),
      profile_source_mode: gatewayReady.profile_source_mode,
      runtime_bundle_digest: gatewayReady.runtime_bundle_digest,
      launch_url: clientReady.launch_url, gateway_socket: config.gatewaySocket,
      observation_transport: config.observationTcpPort !== null ? "loopback-tcp-development"
        : config.companionCommand ? "local-ipc-development" : "disabled",
      observation_endpoint: config.observationTcpPort !== null ? observationEndpoint : null,
      backend_adapter_id: gatewayReady.backend_adapter_id, companion_process_started: Boolean(companion),
      companion_mode: companionLaunch?.mode ?? "disabled",
      companion_evolution_root_configured: Boolean(config.companionEvolutionRoot),
      companion_evolution_signal_log_configured: Boolean(config.companionCommand && config.evolutionSignalLog),
      evolution_signal_intake_status: gatewayReady.evolution_signal_intake.status,
      observed_backend_version: gatewayReady.observed_backend_version,
      managed_gateway_turn_ingress_blocked_reason: gatewayReady.managed_turn_ingress_blocked_reason ?? null,
      hook_bridge_enabled: config.hookBridge, current_desktop_task_control: false,
      ...(config.ordinaryCompactContext?{ordinary_compact_context_selected:true}:{}),
      ...(config.hookOwnerTextContext?{owner_text_context_selected:true}:{}),
      ...(config.hookHistoryRecovery ? {history_recovery: clientReady.history_recovery,
        owned_worker_mode: 'co-located-history/v1'} : {}),
      objective_continuity_status: objectiveContinuity.status,
      plan_context: gatewayReady.plan_context ?? {status: 'disabled', authority_effect: 'none'},
      managed_learning_selection: gatewayReady.managed_learning_selection,
      objective_requirement_tracking: objectiveContinuity.requirementTracking,
      hosted_effects_status: config.allowHostedEffects ? "candidate-enabled" : "disabled",
      restricted_host_profile_status: config.codexHome ? "verified-startup" : "not-required",
      windows_sandbox_mode: config.windowsSandboxMode,
      windows_hosted_command_sandbox_status: config.probeWindowsHostedEffects
        ? "preflight-passed-not-backend-attested" : "not-probed",
      windows_backend_sandbox_status: windowsBackendSandboxStatus,
      restricted_host_config_sha256: restrictedConfigDigest,
      restricted_mcp_catalog_preflight_required: Boolean(config.codexHome),
      restricted_mcp_server_names: config.codexHome ? expectedMcpServers.map(server => server.name) : null,
      mcp_hook_profile_source_sha256: hookProfile?.sha256 ?? null,
      model_wire_guard_status: modelWireGuard ? "verified-loopback-candidate" : "disabled",
      model_wire_launch_binding_digest: modelWireLaunchBinding?.binding_digest ?? null,
      model_wire_provider_id: modelWireGuard ? config.modelWireProviderId : null,
      guarded_user_input_status: config.guardedUserInput ? "plan-mode-candidate-enabled" : "disabled",
      model_entry_boundary: guardedTextOnly ? "guarded-text-only-candidate"
        : turnIngressDeclaration === "windows-client.hook-boundary-unverified" ? "paused-windows-hooks" : "not-verified",
      ...(process.env.ARE_INTEGRATION_TEST_MODE === "1"
        ? {integration_test_hosted_client_pid: client.child.pid} : {}),
      authority_effect: "none"})}\n`);
    state.ready = true;
    const stopped = await Promise.race([watchExit(gateway, config.hookHistoryRecovery ? 'owned-worker' : "gateway"),
      ...(config.hookHistoryRecovery ? [] : [watchExit(client, "hosted-client")]),
      ...(companion ? [companion.stopped] : []),
      ...(modelWireGuard ? [modelWireGuard.stopped] : []),
      ...(providerLifetime.stopped ? [providerLifetime.stopped] : []), parentStop.stopped]);
    output.write(`${JSON.stringify({schema_version: "are.managed-session-stopped/v1", component: stopped,
      authority_effect: "none"})}\n`);
    return stopped === "signal" ? 0 : 1;
  } catch (error) {
    if (error?.code === 'ARE_OWNER_STOPPED' && parentStop.reason() !== null) state.interruption = error;
    throw error;
  } finally {
    process.off('message', testGuardFault);
    if (guardHeartbeatTimer) clearInterval(guardHeartbeatTimer);
    try {await companion?.close();}
    finally {
      try {
        await stop(client);
        if (config.hookBridge) {
          const connectionFile = join(config.stateDir, "hook-connection.json");
          if (existsSync(connectionFile) && !reclaimTerminatedHostedHookConnection(connectionFile)) {
            throw new Error("managed-session.hook-connection-not-reclaimed");
          }
        }
      } finally {
        try { await stop(gateway); }
        finally {
          providerObservationOwner?.close();
          try {await providerLifetime.close();}
          finally {
            try {await modelWireGuard?.close();}
            finally {if (process.connected) process.disconnect();}
          }
        }
      }
    }
    state.cleanupCompleted = true;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv[2] === 'prepare-supplied-evidence') {
      const {runManagedEvidence} = await import('../src/managed-supplied-evidence.mjs');
      process.exitCode = await runManagedEvidence(process.argv.slice(3));
    } else process.exitCode = await runManagedSession(parseManagedSessionArgs(process.argv.slice(2)));
  }
  catch (error) {
    const record = error instanceof ManagedSessionStartupInterrupted ? error.record
      : {schema_version: "are.managed-session-start-failure/v1", ok: false,
        reason: error?.message ?? "managed-session.failed", authority_effect: "none"};
    process.stderr.write(`${JSON.stringify(record)}\n`);
    process.exitCode = error instanceof ManagedSessionStartupInterrupted && record.stop_reason === 'signal'
      && record.cleanup_status !== 'failed' ? 0 : 1;
  }
}
