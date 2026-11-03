#!/usr/bin/env node
import {createRequire} from "node:module";
import {randomUUID} from "node:crypto";
import {mkdtemp, rm, writeFile} from "node:fs/promises";
import {lstatSync, readFileSync, realpathSync, statSync} from "node:fs";
import {dirname, isAbsolute, join} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath, pathToFileURL} from "node:url";

import {createDshGraphEpochController} from "../src/dsh-graph-epoch.mjs";
import {buildDshSourcePinIndex, canonicalJson, collectDshGraphSnapshot,
  compareDshHostQualification, loadDshGraphManifest,
  renderDshQualifiedWebOverlay, renderDshRestrictedProfileOverlay, sha256,
  verifyDshGraphManifest} from "../src/dsh-graph-manifest.mjs";
import {createDshWebHostOwner, DSH_WEB_BACKEND_ADAPTER_ID} from "../src/web-host-owner.mjs";
import {createDshWebGatewayJournalWorker, validateDshEvolutionSignalPath} from "../src/web-gateway-journal-worker.mjs";
import {loadDshHostPlanSelection} from "../src/web-host-plan-selection.mjs";
import {selectDshRuntimeBundleGraph} from '../src/packaged-graph-selection.mjs';
import {loadDshOwnedProviderSelection, loadDshOwnedSemanticSelection, takeDshProviderToken, validDshProviderCredentials,
  rejectDshReintroducedProviderToken}
  from '../src/web-provider-selection.mjs';
import {createDshWebAdapterObservationServer, observedNativeTurnState, projectDshWebActivity,
  projectDshWebAdapterObservation}
  from "../src/web-adapter-observation.mjs";
import {readDshWebReleaseIndex, writeDshWebReleaseIndex} from "../src/web-release-index.mjs";
import {createDshOwnedProviderLifetime} from '../src/web-provider-lifetime.mjs';
import {readProviderLifetimeObservation} from '../../codex-app-server-wrapper/src/provider-lifetime-observation.mjs';
import {readManagedCompanionObservation} from '../../codex-app-server-wrapper/src/managed-companion-observation.mjs';
import {loadDshManagedHostOptions, prepareDshManagedHistorySelection,
  validateDshManagedHostProfileInput, verifyDshManagedHistorySelection} from '../src/managed-host-profile.mjs';
import {launchDshManagedCompanion, preflightDshManagedCompanion} from '../src/managed-companion.mjs';
import {createManagedHostStopSignal} from '../../codex-app-server-wrapper/src/managed-companion-lifecycle.mjs';
import {assertDshOwnedNativeManifest, createDshNativeHostAdoption,
  settleDshHostCleanup} from '../src/native-host-adoption.mjs';

const require = createRequire(import.meta.url);
const adapterRoot = fileURLToPath(new URL("../", import.meta.url));
const defaultManifest = join(adapterRoot, "config/dsh-web-are-host-owned-graph-manifest.v1.json");

const STARTUP_PHASES = Object.freeze(['validating-arguments', 'validating-input', 'loading-native-runtime',
  'loading-manifest', 'verifying-pinned-graph', 'verifying-runtime', 'verifying-source-pins',
  'verifying-static-imports', 'verifying-installed-packages', 'building-source-index',
  'pinned-graph-verified', 'preparing-gateway', 'reading-resume-checkpoint',
  'building-host-overlays', 'starting-restricted-host', 'configuring-observation',
  'binding-workspace', 'resuming-sessions', 'starting-companion', 'ready', 'stopping', 'done']);
const SAFE_STARTUP_REASONS = new Set([
  'arguments-invalid', 'required-argument-missing', 'learning-mode-invalid',
  'evolution-observe-required', 'evolution-signal-log-invalid',
  'provider-selection-invalid', 'provider-credentials-invalid', 'provider-native-environment-rejected',
  'workspace-absolute-required', 'home-absolute-required', 'manifest-absolute-required',
  'home-symlink-rejected', 'input-type-invalid', 'home-not-private',
  'resume-session-invalid', 'observation-socket-invalid', 'observation-tcp-port-invalid',
  'observation-token-invalid', 'platform-not-qualified', 'manifest-not-qualified',
  'profile-not-qualified', 'native-signal-ownership-unverified', 'resume-session-mismatch',
  'admission-drain-timeout', 'session-owner-changed-at-stop', 'session-release-unconfirmed',
  'sessions-remain-at-stop', 'packaged-graph-invalid', 'host-profile-source-invalid',
  'history-profile-requires-flagged-owned-host', 'host-profile-options-unverified', 'history-selection-unverified',
  'companion-selection-invalid', 'companion-unavailable',
  'native-owned-profile-unavailable', 'native-owned-hook-unavailable', 'native-owned-handoff-missing',
  'native-owner-contract-invalid', 'native-stop-requested', 'native-fatal',
  'native-disposal-failed', 'native-stop-unconfirmed',
].map(reason => `dsh-web-host.${reason}`));
SAFE_STARTUP_REASONS.add('managed-session.owner-stopped');
for (const reason of ['source.runtime-mismatch', 'source.pin-mismatch',
  'source.static-import-unpinned', 'source.static-import-parse-failed',
  'source.package-count-mismatch', 'source.package-inventory-mismatch',
  'source.package-tree-mismatch', 'source.package-set-digest-mismatch']) {
  SAFE_STARTUP_REASONS.add(`dsh-web-host.manifest:${reason}`);
}

function startupReason(error, phase) {
  try {
    const message = error?.message;
    if (SAFE_STARTUP_REASONS.has(message)) return message;
    const code = error?.code;
    if (phase === 'loading-native-runtime' && ['MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND'].includes(code))
      return 'dsh-web-host.native-runtime-unavailable';
    if (phase === 'validating-input' && ['ENOENT', 'ENOTDIR', 'EACCES'].includes(code))
      return 'dsh-web-host.input-unavailable';
  } catch { /* Unknown/accessor error objects supply no diagnostic text. */ }
  return 'dsh-web-host.stage-failed';
}

// Bounded content-free diagnostics only: no heartbeat, retained logs, paths,
// identities, credentials, raw error payloads or readiness/ownership authority.
export function createDshHostStartupDiagnostics({output = process.stderr, now = () => performance.now()} = {}) {
  if (typeof output?.write !== 'function' || typeof now !== 'function')
    throw new TypeError('dsh-web-host.startup-diagnostics-invalid');
  const started = now();
  if (!Number.isFinite(started)) throw new Error('dsh-web-host.startup-clock-invalid');
  let previousTime = started;
  let phaseIndex = -1;
  let sequence = 0;
  let primaryFailure = null;
  let cleanupStatus = 'not-started';
  let cleanupReason = null;
  function clock() {
    const value = now();
    if (!Number.isFinite(value) || value < previousTime)
      throw new Error('dsh-web-host.startup-clock-invalid');
    return value;
  }
  function captureFailure(error) {
    if (primaryFailure) return;
    const time = clock();
    const phase = STARTUP_PHASES[Math.max(0, phaseIndex)];
    primaryFailure = Object.freeze({reason: startupReason(error, phase), phase,
      elapsed_ms: Math.round(time - started), phase_elapsed_ms: Math.round(time - previousTime)});
  }
  return Object.freeze({
    enter(phase) {
      const index = STARTUP_PHASES.indexOf(phase);
      if (index < 0 || index <= phaseIndex) throw new Error('dsh-web-host.startup-phase-invalid');
      const time = clock();
      const record = {schema_version: 'are.dsh-web-host-startup/v1',
        phase, sequence: ++sequence, elapsed_ms: Math.round(time - started),
        previous_phase_ms: phaseIndex < 0 ? null : Math.round(time - previousTime), authority_effect: 'none'};
      phaseIndex = index; previousTime = time;
      if (phase === 'stopping') cleanupStatus = 'pending';
      if (phase === 'done') cleanupStatus = 'completed';
      try { output.write(`${JSON.stringify(record)}\n`); }
      catch { /* A diagnostic sink failure must not skip validation or cleanup. */ }
    },
    captureFailure,
    cleanupFailed(error) {
      cleanupStatus = 'failed'; cleanupReason = startupReason(error, 'stopping');
    },
    failure(error) {
      captureFailure(error);
      return Object.freeze({schema_version: 'are.dsh-web-host-start-failure/v1', ok: false,
        ...primaryFailure, cleanup_status: cleanupStatus, cleanup_reason: cleanupReason, authority_effect: 'none'});
    },
  });
}

class DshHostStartupFailure extends Error {
  constructor(record) { super(record.reason); this.record = record; }
}

async function withStartupDiagnostics(makeInput, output, options = {}) {
  const startup = createDshHostStartupDiagnostics();
  const parentStop = createManagedHostStopSignal();
  try {
    parentStop.assertRunning();
    startup.enter('validating-arguments');
    return await runDshWebHostLifecycle(makeInput(), output, startup, options, parentStop);
  } catch (error) {
    const failure = startup.failure(error);
    const interrupted = failure.reason === 'managed-session.owner-stopped' && parentStop.reason() !== null;
    throw new DshHostStartupFailure(interrupted ? Object.freeze({...failure,
      schema_version: 'are.dsh-web-host-start-interrupted/v1', stop_reason: parentStop.reason()}) : failure);
  }
  finally {parentStop.close();}
}

export function parseDshWebHostArgs(argv) {
  const values = new Map();
  const resumeSessions = [];
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index];
    const value = argv[index + 1];
    if (!["--home", "--workspace", "--manifest", "--runtime-bundle", "--resume-session",
      "--observation-socket", "--development-observation-tcp-port", "--plan-selection",
      "--learning-mode", "--evolution-signal-log", "--provider-endpoint-selection",
      "--provider-endpoint-selection-sha256", '--semantic-capsule', '--semantic-capsule-sha256',
      '--provider-bootstrap-selection', '--provider-bootstrap-selection-sha256',
      '--companion-history-profile', '--companion-history-profile-sha256', '--companion-command'].includes(name)
      || !value || value.startsWith("--") || name !== "--resume-session" && values.has(name)) {
      throw new Error("dsh-web-host.arguments-invalid");
    }
    if (name === "--resume-session") resumeSessions.push(value);
    else values.set(name, value);
  }
  if (!values.has("--home") || !values.has("--workspace")) {
    throw new Error("dsh-web-host.required-argument-missing");
  }
  if (values.has('--runtime-bundle') && values.has('--manifest')) throw new Error('dsh-web-host.arguments-invalid');
  if (values.has('--provider-endpoint-selection') !== values.has('--provider-endpoint-selection-sha256')) {
    throw new Error('dsh-web-host.arguments-invalid');
  }
  if (values.has('--semantic-capsule') !== values.has('--semantic-capsule-sha256')) throw new Error('dsh-web-host.arguments-invalid');
  for (const name of ['provider-bootstrap-selection', 'companion-history-profile']) {
    if (values.has('--' + name) !== values.has('--' + name + '-sha256')) throw new Error('dsh-web-host.arguments-invalid');
  }
  return {home: values.get("--home"), workspace: values.get("--workspace"),
    manifest: values.get("--manifest") ?? defaultManifest,
    runtime_bundle: values.get('--runtime-bundle') ?? null,
    provider_endpoint_selection: values.get('--provider-endpoint-selection') ?? null,
    provider_endpoint_selection_sha256: values.get('--provider-endpoint-selection-sha256') ?? null,
    semantic_capsule: values.get('--semantic-capsule') ?? null,
    semantic_capsule_sha256: values.get('--semantic-capsule-sha256') ?? null,
    ...(values.has('--provider-bootstrap-selection') ? {
      provider_bootstrap_selection: values.get('--provider-bootstrap-selection'),
      provider_bootstrap_selection_sha256: values.get('--provider-bootstrap-selection-sha256')} : {}),
    ...(values.has('--companion-history-profile') ? {
      companion_history_profile: values.get('--companion-history-profile'),
      companion_history_profile_sha256: values.get('--companion-history-profile-sha256')} : {}),
    ...(values.has('--companion-command') ? {companion_command: values.get('--companion-command')} : {}),
    plan_selection: values.get("--plan-selection") ?? null,
    learning_mode: values.get("--learning-mode") ?? "off",
    evolution_signal_log: values.get('--evolution-signal-log') ?? null,
    observation_socket: values.get("--observation-socket") ?? null,
    development_observation_tcp_port: values.get("--development-observation-tcp-port") ?? null,
    resume_sessions: resumeSessions};
}

// This profile has one canonical local Host principal, not one browser owner.
// Keep the disabled installation default; first-release Observe is opt-in here.
export function buildDshWebHostLearningConfiguration({workspace, mode}) {
  if (!['off', 'observe'].includes(mode)) throw new Error('dsh-web-host.learning-mode-invalid');
  if (typeof workspace !== 'string' || !isAbsolute(workspace)) {
    throw new Error('dsh-web-host.workspace-absolute-required');
  }
  const canonicalWorkspace = realpathSync(workspace);
  if (!statSync(canonicalWorkspace).isDirectory()) throw new Error('dsh-web-host.input-type-invalid');
  if (mode === 'off') return {enabled: false};
  const digest = value => sha256(canonicalJson(value));
  const preset_id = 'are-read-only';
  const principal_ref = digest({adapter: DSH_WEB_BACKEND_ADAPTER_ID, workspace: canonicalWorkspace, preset_id});
  const workspace_ref = digest({workspace: canonicalWorkspace, preset_id});
  return {enabled: true, product_ref: 'ARE', policy: {mode: 'observe'},
    participant_ref: `dsh-host:${digest([DSH_WEB_BACKEND_ADAPTER_ID, principal_ref, workspace_ref])}`};
}

export function preflightDshWebHost(input, {provider_token = process.env.ARE_GATEWAY_PROVIDER_TOKEN ?? null} = {}) {
  validateDshManagedHostProfileInput(input);
  const companionLaunch = preflightDshManagedCompanion(input);
  const learningMode = input?.learning_mode === undefined ? 'off' : input.learning_mode;
  if (!['off', 'observe'].includes(learningMode)) throw new Error('dsh-web-host.learning-mode-invalid');
  for (const name of ["home", "workspace", "manifest"]) {
    if (typeof input?.[name] !== "string" || !isAbsolute(input[name])) {
      throw new Error(`dsh-web-host.${name}-absolute-required`);
    }
  }
  if (lstatSync(input.home).isSymbolicLink()) throw new Error("dsh-web-host.home-symlink-rejected");
  const home = realpathSync(input.home);
  const workspace = realpathSync(input.workspace);
  const manifest = realpathSync(input.manifest);
  if (!statSync(home).isDirectory() || !statSync(workspace).isDirectory()
    || !statSync(manifest).isFile()) throw new Error("dsh-web-host.input-type-invalid");
  if (process.platform !== "win32" && ((statSync(home).mode & 0o077) !== 0
    || typeof process.getuid === "function" && statSync(home).uid !== process.getuid())) {
    throw new Error("dsh-web-host.home-not-private");
  }
  const resumeSessions = input.resume_sessions ?? [];
  const observationSocket = input.observation_socket ?? null;
  const tcpPortRaw = input.development_observation_tcp_port ?? null;
  if (observationSocket !== null && (typeof observationSocket !== "string"
    || !isAbsolute(observationSocket) || dirname(observationSocket) !== home)) {
    throw new Error("dsh-web-host.observation-socket-invalid");
  }
  if (tcpPortRaw !== null && (typeof tcpPortRaw !== "string"
    || !/^(?:0|[1-9][0-9]{0,4})$/u.test(tcpPortRaw)
    || Number(tcpPortRaw) > 65535 || observationSocket !== null)) {
    throw new Error("dsh-web-host.observation-tcp-port-invalid");
  }
  if ((observationSocket !== null || tcpPortRaw !== null)
    && (typeof process.env.ARE_ADAPTER_OBSERVATION_TOKEN !== "string"
      || Buffer.byteLength(process.env.ARE_ADAPTER_OBSERVATION_TOKEN) < 32)) {
    throw new Error("dsh-web-host.observation-token-invalid");
  }
  if (!Array.isArray(resumeSessions) || resumeSessions.length > 16
    || new Set(resumeSessions).size !== resumeSessions.length
    || resumeSessions.some(id => typeof id !== "string"
      || !/^session-[0-9a-f-]{36}$/u.test(id))) {
    throw new Error("dsh-web-host.resume-session-invalid");
  }
  const planSelection = input.plan_selection === undefined || input.plan_selection === null
    ? null : loadDshHostPlanSelection({workspace, selection_path: input.plan_selection}).descriptor;
  const providerPath = input.provider_endpoint_selection ?? null;
  const providerPin = input.provider_endpoint_selection_sha256 ?? null;
  if ((providerPath === null) !== (providerPin === null)) throw new Error('dsh-web-host.provider-selection-invalid');
  const semanticPath = input.semantic_capsule ?? null, semanticPin = input.semantic_capsule_sha256 ?? null;
  if ((semanticPath === null) !== (semanticPin === null) || semanticPath !== null && providerPath === null) {
    throw new Error('dsh-web-host.semantic-selection-invalid');
  }
  let semanticSelection = null;
  if (semanticPath !== null) {
    try {semanticSelection = loadDshOwnedSemanticSelection({workspace, capsule_path: semanticPath, capsule_sha256: semanticPin}).descriptor;}
    catch {throw new Error('dsh-web-host.semantic-selection-invalid');}
  }
  let providerSelection = null;
  if (providerPath !== null) {
    if (!validDshProviderCredentials({}, provider_token)) throw new Error('dsh-web-host.provider-credentials-invalid');
    try {providerSelection = loadDshOwnedProviderSelection({workspace,
      selection_path: providerPath, selection_sha256: providerPin}, {semantic_selection: semanticSelection}).descriptor;}
    catch {throw new Error('dsh-web-host.provider-selection-invalid');}
  }
  const evolutionSignalLog = input.evolution_signal_log ?? null;
  if (evolutionSignalLog !== null) {
    if (learningMode !== 'observe') throw new Error('dsh-web-host.evolution-observe-required');
    try {validateDshEvolutionSignalPath({path: join(home, 'are-web-gateway.jsonl'), evolution_signal_log: evolutionSignalLog});}
    catch {throw new Error('dsh-web-host.evolution-signal-log-invalid');}
  }
  return {home, workspace, manifest, resumeSessions, observationSocket, planSelection,
    ...(companionLaunch ? {companionLaunch} : {}),
    evolutionSignalLog, providerSelection, semanticSelection,
    learningMode, learningConfiguration: buildDshWebHostLearningConfiguration({workspace, mode: learningMode}),
    observationTcpPort: tcpPortRaw === null ? null : Number(tcpPortRaw)};
}

export async function runDshWebHost(input, output = process.stdout, options = {}) {
  return withStartupDiagnostics(() => input, output, options);
}

async function runDshWebHostLifecycle(input, output, startup, options, parentStop) {
  // Gateway credential leaves ambient Host/native environment before native
  // imports or loadLayeredEnv. Only the dedicated Node gateway receives it.
  const providerToken = takeDshProviderToken(process.env);
  startup.enter('validating-input');
  const selected = preflightDshWebHost(input, {provider_token: providerToken});
  parentStop.assertRunning();
  const {providerOptions, provision} = await loadDshManagedHostOptions(input, options);
  parentStop.assertRunning();
  if (process.platform !== "linux") throw new Error("dsh-web-host.platform-not-qualified");
  if (input.runtime_bundle !== undefined && input.runtime_bundle !== null) {
    if (selected.manifest !== realpathSync(defaultManifest)) throw new Error('dsh-web-host.arguments-invalid');
    try {
      selected.manifest = selectDshRuntimeBundleGraph({adapter_root: adapterRoot,
        runtime_bundle_path: input.runtime_bundle}).manifest_path;
    } catch {throw new Error('dsh-web-host.packaged-graph-invalid');}
  } else if (selected.manifest !== realpathSync(defaultManifest)) {
    throw new Error("dsh-web-host.manifest-not-qualified");
  }
  startup.enter('loading-native-runtime');
  const dshPackage = require.resolve('@deepseek-ai/dsh/package.json');
  const dshRoot = dirname(dshPackage);
  const dshRequire = createRequire(dshPackage);
  startup.enter('loading-manifest');
  const manifest = await loadDshGraphManifest(selected.manifest);
  parentStop.assertRunning();
  if (manifest.profile_id !== "dsh-web-are-host-owned") {
    throw new Error("dsh-web-host.profile-not-qualified");
  }
  const providerLifetime = createDshOwnedProviderLifetime({selected, manifest,
    token: providerToken, options: providerOptions});
  const roots = {adapter_root: adapterRoot, dsh_package_json: dshPackage,
    node_modules_root: join(adapterRoot, "node_modules")};
  startup.enter('verifying-pinned-graph');
  const verified = await verifyDshGraphManifest(manifest, {roots,
    on_verification_stage: phase => startup.enter(phase)});
  parentStop.assertRunning();
  if (!verified.ok) throw new Error(`dsh-web-host.manifest:${verified.reason_codes.join("+")}`);
  assertDshOwnedNativeManifest(manifest);
  startup.enter('building-source-index');
  const sourcePinIndex = await buildDshSourcePinIndex(manifest, roots);
  parentStop.assertRunning();
  startup.enter('pinned-graph-verified');
  const presetRoot = join(adapterRoot, "config/presets");
  const compositionPath = join(presetRoot, "are-read-only/agent.cordis.yml");
  const compositionSelector = "config/presets/are-read-only/agent.cordis.yml";
  let patchDir;
  let store;
  let host;
  let owner;
  let observationServer;
  let companion;
  const observationEpoch = randomUUID();
  let stopped = false;
  let serving = false;
  let stopReason = null;
  let outcomeCode = 1, hasPrimaryFailure = false;
  const nativeAdoption = createDshNativeHostAdoption({parentStop});
  const assertHostRunning = () => nativeAdoption.assertRunning();
  async function stop() {
    if (stopped) return;
    stopped = true;
    let releaseError;
    let releaseIndexCheckpointed = false;
    const releasedSessionIds = [];
    try {
      if (serving && host && owner) {
        let admissionTimer;
        try {
          await Promise.race([owner.beginShutdown(), new Promise((_, reject) => {
            admissionTimer = setTimeout(() => reject(new Error("dsh-web-host.admission-drain-timeout")), 30_000);
          })]);
        } finally { clearTimeout(admissionTimer); }
        for (const agent of owner.liveAgentsSnapshot()) {
          if (host.ctx.agents.get(agent.id) !== agent
            || owner.inspect(agent)?.status !== "active") {
            throw new Error("dsh-web-host.session-owner-changed-at-stop");
          }
          await owner.disposeNativeAgent(agent);
          const released = await owner.releaseDrainedAgent(agent);
          if (released.binding_status !== "released") {
            throw new Error("dsh-web-host.session-release-unconfirmed");
          }
          releasedSessionIds.push(agent.id);
        }
        if (owner.liveAgentsSnapshot().length !== 0) {
          throw new Error("dsh-web-host.sessions-remain-at-stop");
        }
        writeDshWebReleaseIndex({home: selected.home, workspace: selected.workspace,
          manifest_id: manifest.manifest_id,
          gateway_head_digest: store.inspect().head_event_digest,
          session_ids: releasedSessionIds});
        releaseIndexCheckpointed = true;
      }
    } catch (error) { releaseError = error || Error('dsh-web-host.stage-failed', {cause: error}); }
    const cleanupError = await settleDshHostCleanup([
      () => companion?.close(), () => observationServer?.close(), () => nativeAdoption.close(),
      () => store?.close(),
      () => {if (patchDir && ['completed', 'not-started'].includes(nativeAdoption.inspect().cleanup_status))
        return rm(patchDir, {recursive: true, force: true});},
      () => providerLifetime.close(),
    ]);
    releaseError ??= cleanupError;
    if (nativeAdoption.inspect().native_fatal_observed) stopReason = 'dsh-web-host.native-fatal';
    if (serving) output.write(`${JSON.stringify({schema_version: "are.dsh-web-host-stopped/v1",
      ok: !releaseError && stopReason === null, released_session_ids: releasedSessionIds,
      release_index_checkpointed: releaseIndexCheckpointed,
      native_cleanup: nativeAdoption.inspect().cleanup_status,
      ...(releaseError ? {reason: startupReason(releaseError, 'stopping')} : stopReason ? {reason: stopReason} : {}), authority_effect: "none"})}\n`);
    if (releaseError) throw releaseError;
  }
  try {
  assertHostRunning();
  await providerLifetime.start();
  assertHostRunning();
  const companionHistory = await prepareDshManagedHistorySelection(providerLifetime, provision);
  assertHostRunning();
  // Import completion stays captured. Native boot below has an early owned
  // handle, so stop can enter cleanup without abandoning late app resources.
  const [{runProfile}, {loadLayeredEnv}, {standingMountFor}] = await Promise.all([
    import(pathToFileURL(join(dshRoot, 'lib/profile-boot-BP_C0vpU.js')).href),
    import(pathToFileURL(dshRequire.resolve('@deepseek-ai/dsh-app-boot')).href),
    import(pathToFileURL(dshRequire.resolve('@deepseek-ai/dsh-agent-presets')).href),
  ]);
  assertHostRunning();
  providerLifetime.assertReady();
  startup.enter('preparing-gateway');
  patchDir = await mkdtemp(join(tmpdir(), "are-dsh-web-host-"));
  assertHostRunning();
  providerLifetime.assertReady();
  const presetPatch = join(patchDir, "restricted-preset.patch.yml");
  const controllerPatch = join(patchDir, "qualified-controller.patch.yml");
  store = await createDshWebGatewayJournalWorker({
    path: join(selected.home, "are-web-gateway.jsonl"),
    store_id: "are-gateway-sessions:file",
    plan_selection: selected.planSelection,
    learning_configuration: selected.learningConfiguration,
    evolution_signal_log: selected.evolutionSignalLog,
    provider_selection: selected.providerSelection,
    semantic_selection: selected.semanticSelection,
    provider_token: selected.providerSelection === null ? null : providerToken,
    on_fatal: () => { if (serving) process.kill(process.pid, "SIGTERM"); },
  });
  assertHostRunning();
  providerLifetime.assertReady();
  startup.enter('reading-resume-checkpoint');
  const releaseIndex = selected.resumeSessions.length === 0
    ? readDshWebReleaseIndex({home: selected.home, workspace: selected.workspace,
      manifest_id: manifest.manifest_id,
      gateway_head_digest: store.inspect().head_event_digest}) : null;
  const resumeSessionIds = selected.resumeSessions.length > 0
    ? selected.resumeSessions : releaseIndex?.session_ids ?? [];
  let activeCtx;
  let hostSnapshot;
  const agentAuthority = {};
  const expectedFingerprints = {
    manifest_id: manifest.manifest_id,
    material_digest: manifest.material_digest,
    package_set_sha256: manifest.installed_package_set.package_set_sha256,
    roots: manifest.preset.roots,
    default_id: manifest.preset.default_id,
    composition_selector: compositionSelector,
    composition_sha256: manifest.preset.composition_sha256,
  };
  const snapshot = ({agent, other_agents = []}) => collectDshGraphSnapshot({ctx: activeCtx,
    agent, other_agents, standing_mount_for: standingMountFor,
    preset_root_path: presetRoot, preset_root_selector: "config/presets",
    composition_selector: compositionSelector,
    composition_sha256: sha256(readFileSync(compositionPath))});
  const graph = createDshGraphEpochController({source_pin_index: sourcePinIndex,
    manifest_id: manifest.manifest_id, material_digest: manifest.material_digest,
    package_set_sha256: manifest.installed_package_set.package_set_sha256,
    source_pin_count: manifest.source_pins.length, expected_fingerprints: expectedFingerprints,
    agent_construction_authority: agentAuthority,
    fingerprint_provider: () => ({...expectedFingerprints,
      roots: activeCtx.agentPresets.roots.map((root) => ({
        selector: root.path === presetRoot ? "config/presets" : "unrecognized-root", trust: root.trust})),
      default_id: activeCtx.agentPresets.defaultId,
      composition_sha256: sha256(readFileSync(compositionPath))}),
    qualification_observer: async (ctx) => {
      activeCtx = ctx;
      hostSnapshot = snapshot({agent: undefined});
      return compareDshHostQualification(manifest, hostSnapshot.value);
    }});
  owner = createDshWebHostOwner({graph, session_store: store,
    consumer_id: "dsh:web-host", workspace_path: selected.workspace,
    standing_mount_for: standingMountFor, observe_graph: snapshot,
    manifest, agent_construction_authority: agentAuthority,
    prepare_web_prompt: (request) => store.prepare(request)});
    startup.enter('building-host-overlays');
    await writeFile(presetPatch, renderDshRestrictedProfileOverlay(presetRoot), {mode: 0o600});
    assertHostRunning();
    await writeFile(controllerPatch, renderDshQualifiedWebOverlay(
      join(adapterRoot, "src/qualified-web-controller.mjs"),
      join(adapterRoot, "src/qualified-web-workspace-controller.mjs"),
      join(adapterRoot, "web-outcomes-plugin/lib/index.mjs"),
      join(adapterRoot, "web-client-bridges/session-controller/index.mjs"),
      join(adapterRoot, "web-client-bridges/workspace-controller/index.mjs")), {mode: 0o600});
    assertHostRunning();
    process.env.DSH_HOME = selected.home;
    process.env.DSH_TELEMETRY_DISABLED = "1";
    process.argv[1] = join(dshRoot, "lib/bin.js");
    startup.enter('starting-restricted-host');
    const nativeEnvironment = loadLayeredEnv('dsh');
    rejectDshReintroducedProviderToken(process.env);
    providerLifetime.assertReady();
    assertHostRunning();
    host = await nativeAdoption.construct(runProfile, {environment: nativeEnvironment, profile: "web",
      patchFiles: [presetPatch, controllerPatch, join(adapterRoot, "config/read-only.patch.yml")],
      args: ["--no-open", "--port", "0"], graphControl: graph,
      hostPrepare: (ctx) => owner.hostPrepare(ctx)}, manifest);
    assertHostRunning();
    providerLifetime.assertReady();
    startup.enter('configuring-observation');
    if (selected.observationSocket !== null || selected.observationTcpPort !== null) {
      observationServer = await createDshWebAdapterObservationServer({
        path: selected.observationSocket,
        tcp_port: selected.observationTcpPort,
        token: process.env.ARE_ADAPTER_OBSERVATION_TOKEN,
        recover_stale: selected.observationSocket !== null,
        observe: () => {
          store.inspect();
          const session = store.getSession("dsh:web-host");
          const observations = session?.host_observations ?? [];
          return projectDshWebAdapterObservation({runtime_epoch_id: observationEpoch,
            gateway_healthy: true, host_running: serving
              && graph.qualificationReceipt()?.state === "qualified",
            faulted: store.hasFaultedSession(),
            quarantined: store.hasIncompleteHistoryAudit(),
            provider_handoff: store.inspectProviderHandoff(),
            provider_lifetime: readProviderLifetimeObservation(providerLifetime),
            managed_companion: readManagedCompanionObservation(companion, {backend_agent: 'dsh', launch: selected.companionLaunch ?? null}),
            dsh_web_activity: projectDshWebActivity({agent_records: owner.liveAgentsSnapshot()
              .map(agent => ({agent, ...owner.inspect(agent)}))
              .sort((left, right) => left.thread_ref.localeCompare(right.thread_ref))
              .map((record, index) => ({...record,
                ...(index < 16 ? {are_plan_head: owner.planHeadForObservation(record.agent),
                  semantic_evaluation: owner.semanticForObservation(record.agent),
                  learning_feedback: owner.learningFeedbackForObservation(record.agent)} : {}),
                native_turn_state: observedNativeTurnState(record.agent.session?.snapshotEvents?.())})),
            host_observations: observations})});
        },
      });
    }
    assertHostRunning();
    startup.enter('binding-workspace');
    providerLifetime.assertReady();
    const {workspaceId} = await owner.ensureWorkspace();
    assertHostRunning();
    providerLifetime.assertReady();
    const resumedSessionIds = [];
    startup.enter('resuming-sessions');
    for (const sessionId of resumeSessionIds) {
      providerLifetime.assertReady();
      const resumed = await owner.resumeReleasedSession(sessionId);
      assertHostRunning();
      if (resumed.sessionId !== sessionId) throw new Error("dsh-web-host.resume-session-mismatch");
      resumedSessionIds.push(sessionId);
      providerLifetime.assertReady();
    }
    providerLifetime.assertReady();
    await verifyDshManagedHistorySelection(providerLifetime, companionHistory);
    assertHostRunning();
    if (selected.companionLaunch) {
      startup.enter('starting-companion');
      companion = await launchDshManagedCompanion({owner: providerLifetime, history: companionHistory,
        launch: selected.companionLaunch, socket: selected.observationSocket,
        token: process.env.ARE_ADAPTER_OBSERVATION_TOKEN, parentStop});
    }
    assertHostRunning();
    providerLifetime.assertReady();
    companion?.assertReady();
    output.write(`${JSON.stringify({schema_version: "are.dsh-web-host-ready/v1", ok: true,
      profile: "restricted-host-owned", graph_state: graph.qualificationReceipt().state,
      workspace: selected.workspace, workspace_id: workspaceId,
      resumed_session_ids: resumedSessionIds,
      resume_source: selected.resumeSessions.length > 0 ? "explicit"
        : releaseIndex ? "release-index" : "none",
      current_desktop_task_control: false,
      provider_service: providerLifetime.inspect(),
      ...(companionHistory ? {companion_history_selection: companionHistory} : {}),
      ...(companion ? {companion_process_started: true, companion_launch_mode: selected.companionLaunch.mode} : {}),
      evolution_candidates: selected.evolutionSignalLog === null ? 'disabled' : 'observe-candidates-only',
      adapter_observation: selected.observationTcpPort !== null
        ? "loopback-tcp-development" : observationServer ? "private-local-socket" : "disabled",
      observation_endpoint: observationServer?.endpoint ?? null,
      authority_effect: "none"})}\n`);
    serving = true;
    startup.enter('ready');
      const stopped = await Promise.race([parentStop.stopped,
        nativeAdoption.stopped.then(record => record.exit_code === 0 && record.reason !== 'native-fatal' ? 'native-stop' : 'native-fatal'),
        ...(companion ? [companion.stopped] : []), ...(providerLifetime.stopped ? [providerLifetime.stopped] : [])]);
      if (stopped !== 'signal' && stopped !== 'native-stop') stopReason = stopped === 'native-fatal' ? 'dsh-web-host.native-fatal'
        : stopped === 'companion' || stopped === 'companion-spawn-failed'
        ? 'dsh-web-host.companion-unavailable' : stopped === 'parent-disconnected'
          ? 'dsh-web-host.parent-disconnected' : 'dsh-web-host.provider-service-unavailable';
      outcomeCode = stopped === 'signal' || stopped === 'native-stop' ? 0 : 1;
  } catch (error) { hasPrimaryFailure = true;startup.captureFailure(error);throw error; }
  finally {
    startup.enter('stopping');
    try { await stop(); startup.enter('done'); }
    catch (error) { startup.cleanupFailed(error);if (!hasPrimaryFailure) throw error; }
  }
  return nativeAdoption.inspect().native_fatal_observed ? 1 : outcomeCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { process.exitCode = await withStartupDiagnostics(() => parseDshWebHostArgs(process.argv.slice(2)), process.stdout); }
  catch (error) {
    const record = error instanceof DshHostStartupFailure ? error.record
      : createDshHostStartupDiagnostics().failure(error);
    process.stderr.write(`${JSON.stringify(record)}\n`);
    process.exitCode = record.schema_version === 'are.dsh-web-host-start-interrupted/v1'
      && record.stop_reason === 'signal' && ['completed', 'not-started'].includes(record.cleanup_status) ? 0 : 1;
  }
}
