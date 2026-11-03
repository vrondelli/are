#!/usr/bin/env node
// Read-only construction-input check. Never starts app-server, a GUI or a turn.
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, writeFileSync} from "node:fs";
import {dirname, isAbsolute, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {FINISHING_SOURCES, inspectFinishingBaseline, readFinishingSource} from "../../../src/finishing-baseline.mjs";
import {loadPackagedCodexRuntime} from './package-codex-runtime.mjs';
import {installedSuccessorBinaryExpectation} from '../../../packages/codex-app-server-wrapper/src/installed-successor-binding.mjs';

const PRODUCT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const REPOSITORY_ROOT = resolve(PRODUCT_ROOT, "../..");
const PROTOCOL_PRODUCT_PATH = "packages/codex-app-server-wrapper/evidence/codex-app-server-protocol-observation.alpha17.candidate.json";
export const MANAGED_PROTOCOL_PATH = `implementation/agent-reasoning-engine/${PROTOCOL_PRODUCT_PATH}`;
export const MANAGED_PROTOCOL_SOURCE_REF = `are:${PROTOCOL_PRODUCT_PATH}`;
const DIGEST = /^[0-9a-f]{64}$/u;
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const fail = (reason, evidence = null) => {
  const error = new Error(`managed-input.${reason}`);
  error.input_evidence = evidence;
  throw error;
};
const sameIdentity = (a, b) => a.dev === b.dev && a.ino === b.ino && a.size === b.size
  && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;

// One fixed current witness, never a path supplied by a profile or archive.
// Exported only so the existing native source supplement can retain these bytes.
export function readManagedFinishingProtocol({product_root = PRODUCT_ROOT} = {}) {
  let fd;
  try {
    if (!isAbsolute(product_root) || lstatSync(product_root).isSymbolicLink()
      || !lstatSync(product_root).isDirectory()) fail("protocol-unavailable");
    let target = realpathSync(product_root);
    for (const part of PROTOCOL_PRODUCT_PATH.split("/")) {
      target = resolve(target, part);
      if (lstatSync(target).isSymbolicLink()) fail("protocol-symlink");
    }
    fd = openSync(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const before = fstatSync(fd);
    if (!before.isFile() || before.size > 65536) fail("protocol-limit");
    const bytes = Buffer.alloc(before.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const n = readSync(fd, bytes, count, bytes.length - count, null);
      if (!n) break;
      count += n;
    }
    if (count !== before.size || !sameIdentity(before, fstatSync(fd))
      || !sameIdentity(before, lstatSync(target))) fail("protocol-changed");
    return bytes.subarray(0, count);
  } catch (error) {
    if (error.message?.startsWith("managed-input.")) throw error;
    fail("protocol-unavailable");
  } finally { if (fd !== undefined) closeSync(fd); }
}

/** Pure binding check for tests; canonical selection is supplied by its owner. */
export function bindManagedFinishingProfile({inspection, profile_bytes, protocol_bytes} = {}) {
  const selection = inspection?.client_selection;
  if (inspection?.schema_version !== "are.finishing-inspection/v1" || inspection.status !== "PASS"
    || inspection.authority_effect !== "none" || selection?.selected_client !== "are-owned-controlled-client"
    || selection.authority_effect !== "none" || selection.current_chat_control !== false)
    fail("selected-client-unverified");
  const selected = selection.candidate_profile;
  if (selected?.source_ref !== FINISHING_SOURCES.codex_candidate_profile
    || !DIGEST.test(selected.sha256 ?? "") || !Buffer.isBuffer(profile_bytes)
    || profile_bytes.length > 65536 || hash(profile_bytes) !== selected.sha256) fail("selected-profile-drift");
  let profile, protocol;
  try {
    profile = JSON.parse(profile_bytes.toString("utf8"));
    if (!Buffer.isBuffer(protocol_bytes) || protocol_bytes.length > 65536) fail("protocol-limit");
    protocol = JSON.parse(protocol_bytes.toString("utf8"));
  } catch (error) {
    if (error.message?.startsWith("managed-input.")) throw error;
    fail("input-json-invalid");
  }
  const protocolDigest = hash(protocol_bytes);
  if (profile?.schema_version !== "are.codex-wrapper-repository-profile/v4"
    || profile.profile_id !== selected.profile_id
    || profile.protocol_binding?.observed_codex_version !== selected.observed_codex_version)
    fail("selected-profile-binding");
  if (profile.sources?.protocol_observation?.path !== `cyberAlchemy-v2/${MANAGED_PROTOCOL_PATH}`
    || profile.sources.protocol_observation.sha256 !== protocolDigest
    || profile.protocol_binding.observation_sha256 !== protocolDigest
    || protocol?.schema_version !== "are.codex-app-server-protocol-observation/v2"
    || protocol.authority_effect !== "none"
    || protocol.observed_codex_version !== selected.observed_codex_version
    || protocol.observed_codex_version !== installedSuccessorBinaryExpectation.version
    || protocol.observed_binary_sha256 !== installedSuccessorBinaryExpectation.sha256) fail("protocol-binding");
  return {profile_bytes: Buffer.from(profile_bytes), evidence: {
    schema_version: "are.managed-linux-input-selection/v1",
    selected_client: selection.selected_client, profile_source_ref: selected.source_ref,
    profile_id: selected.profile_id, source_profile_sha256: selected.sha256,
    protocol_source_ref: MANAGED_PROTOCOL_SOURCE_REF, protocol_sha256: protocolDigest,
    expected_codex_version: selected.observed_codex_version,
    expected_binary_sha256: protocol.observed_binary_sha256,
    installed_qualification: false, whole_product_qualified: false, authority_effect: "none",
  }};
}

export function loadManagedFinishingInput({product_root = PRODUCT_ROOT, repository_root = REPOSITORY_ROOT} = {}) {
  try {
    const reader = (reference, options = {}) => readFinishingSource(reference,
      {...options, product_root, repository_root});
    const inspection = inspectFinishingBaseline({read_source: reader});
    return bindManagedFinishingProfile({inspection,
      profile_bytes: reader(FINISHING_SOURCES.codex_candidate_profile, {maximum_bytes: 65536}),
      protocol_bytes: readManagedFinishingProtocol({product_root})});
  } catch (error) {
    if (error.message?.startsWith("managed-input.")) throw error;
    fail("selection-unavailable");
  }
}

// Explicit portable candidate path; canonical finishing selection remains the
// default above. No raw profile/repository evidence is loaded for this path.
export function loadManagedPackagedInput({bundle_root, selection_path, runtime_root} = {}) {
  const selected = loadPackagedCodexRuntime({bundle_root, selection_path, runtime_root,
    require_artifact_metadata: true});
  return Object.freeze({runtime_bundle_path: selected.runtime_bundle_path,
    profile_source_mode: 'product-bundle', evidence: selected.record,
    binary_invocation_attempted: false, authority_effect: 'none'});
}

/** Platform selection is a source contract, not a caller-supplied binary pin.
 * The selected alpha17 witness is the recorded WSL executable. No selected Windows
 * observation exists for this candidate; historical 0.151/0.155 cannot fill it.
 * Pure platform input permits branch tests, never changes the running host.
 */
export function selectManagedNativeExpectation({selection, platform} = {}) {
  if (selection?.schema_version !== "are.managed-linux-input-selection/v1"
    || selection.authority_effect !== "none"
    || selection.profile_source_ref !== FINISHING_SOURCES.codex_candidate_profile
    || !DIGEST.test(selection.expected_binary_sha256 ?? "")
    || typeof selection.expected_codex_version !== "string") fail("native-selection-unverified");
  const evidence = {schema_version: "are.managed-native-platform-preflight/v1", ok: false,
    platform, expected_version: selection.expected_codex_version,
    expected_sha256: null, selected_binary_observation: null,
    binary_invocation_attempted: false, installed_qualification: false,
    whole_product_qualified: false, authority_effect: "none"};
  if (platform === "win32") fail("windows-binary-observation-unselected", evidence);
  if (platform !== "linux") fail("native-platform-unselected", evidence);
  return {...evidence, ok: true, expected_sha256: selection.expected_binary_sha256,
    selected_binary_observation: "recorded-wsl-linux-executable-only"};
}

// Production callers cannot override the host platform. This prevents passing
// a Linux digest to a Windows executable and calling a mismatch qualification.
export function verifyManagedSelectedBinary({binary, selection} = {}) {
  const expected = selectManagedNativeExpectation({selection, platform: process.platform});
  return verifyManagedCodexBinary({binary, expected_version: expected.expected_version,
    expected_sha256: expected.expected_sha256});
}

export function stageManagedFinishingProfile(input, directory) {
  const bytes = input?.profile_bytes;
  if (!Buffer.isBuffer(bytes) || bytes.length > 65536
    || !DIGEST.test(input?.evidence?.source_profile_sha256 ?? "")
    || hash(bytes) !== input.evidence.source_profile_sha256) fail("stage-profile-drift");
  if (typeof directory !== "string" || !isAbsolute(directory)) fail("stage-directory");
  let fd;
  try {
    const root = realpathSync(directory);
    if (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink()) fail("stage-directory");
    const target = join(root, "selected-managed-profile.json");
    // Private test scratch only; never overwrite an existing source or fixture.
    fd = openSync(target, constants.O_CREAT | constants.O_EXCL | constants.O_RDWR
      | (constants.O_NOFOLLOW ?? 0), 0o600);
    writeFileSync(fd, bytes);
    const before = fstatSync(fd);
    const buffer = Buffer.alloc(bytes.length + 1);
    let count = 0;
    while (count < buffer.length) {
      const n = readSync(fd, buffer, count, buffer.length - count, count);
      if (!n) break;
      count += n;
    }
    const actual = buffer.subarray(0, count);
    if (count !== bytes.length || before.size !== bytes.length
      || !sameIdentity(before, fstatSync(fd)) || !sameIdentity(before, lstatSync(target))
      || hash(actual) !== input.evidence.source_profile_sha256)
      fail("stage-profile-changed");
    return {path: target, sha256: hash(actual)};
  } catch (error) {
    if (error.message?.startsWith("managed-input.")) throw error;
    fail("stage-unavailable");
  } finally { if (fd !== undefined) closeSync(fd); }
}

// Explicit path only; --version is the only executable invocation. A matching
// version AND byte digest are required. This does not bind later execution.
export function verifyManagedCodexBinary({binary, expected_version, expected_sha256} = {}) {
  if (process.platform !== "linux") fail("linux-required");
  if (typeof binary !== "string" || !isAbsolute(binary)) fail("absolute-binary-required");
  if (typeof expected_version !== "string" || expected_version.length > 128
    || !DIGEST.test(expected_sha256 ?? "")) fail("binary-expectation-invalid");
  let fd;
  let evidence = {schema_version: "are.managed-linux-binary-preflight/v1", ok: false,
    expected_version, observed_version: null, expected_sha256, observed_sha256: null,
    executable_invocation: "--version-only", version_invocation_attempted: false,
    later_execution_identity: "not-bound",
    installed_qualification: false, whole_product_qualified: false, authority_effect: "none"};
  try {
    const target = realpathSync(binary);
    fd = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const before = fstatSync(fd);
    if (!before.isFile() || before.size < 1 || before.size > 512 * 1024 * 1024) fail("binary-limit", evidence);
    evidence.version_invocation_attempted = true;
    const result = spawnSync(target, ["--version"], {encoding: "utf8", timeout: 5000,
      maxBuffer: 1024, stdio: ["ignore", "pipe", "pipe"], windowsHide: true});
    if (result.error || result.status !== 0 || result.signal) fail("binary-version-unavailable", evidence);
    const version = result.stdout.trim();
    if (/^(?:codex-cli [0-9][0-9A-Za-z.+-]{0,80}|v[0-9][0-9A-Za-z.+-]{0,80})$/u.test(version))
      evidence.observed_version = version;
    if (version !== expected_version) fail("binary-version-mismatch", evidence);
    const digest = createHash("sha256");
    const chunk = Buffer.alloc(65536);
    let count = 0;
    while (count <= before.size) {
      const n = readSync(fd, chunk, 0, Math.min(chunk.length, before.size + 1 - count), null);
      if (!n) break;
      digest.update(chunk.subarray(0, n)); count += n;
    }
    if (count !== before.size || !sameIdentity(before, fstatSync(fd))
      || realpathSync(binary) !== target || !sameIdentity(before, lstatSync(target))) fail("binary-changed", evidence);
    evidence.observed_sha256 = digest.digest("hex");
    if (evidence.observed_sha256 !== expected_sha256) fail("binary-digest-mismatch", evidence);
    return {...evidence, ok: true};
  } catch (error) {
    if (error.message?.startsWith("managed-input.")) throw error;
    fail("binary-unavailable", evidence);
  } finally { if (fd !== undefined) closeSync(fd); }
}

export function runManagedInputPreflightCli(args = process.argv.slice(2)) {
  let selection = null;
  try {
    const allowed = new Set(["--codex-command", "--product-root", "--repository-root"]);
    const options = {};
    for (let i = 0; i < args.length; i += 2) {
      if (!allowed.has(args[i]) || Object.hasOwn(options, args[i]) || !args[i + 1]
        || !isAbsolute(args[i + 1])) fail("arguments");
      options[args[i]] = args[i + 1];
    }
    if (!options["--codex-command"]) fail("arguments");
    selection = loadManagedFinishingInput({product_root: options["--product-root"] ?? PRODUCT_ROOT,
      repository_root: options["--repository-root"] ?? REPOSITORY_ROOT});
    const binary = verifyManagedSelectedBinary({binary: options["--codex-command"],
      selection: selection.evidence});
    process.stdout.write(`${JSON.stringify({ok: true, selection: selection.evidence, binary})}\n`);
  } catch (error) {
    process.stdout.write(`${JSON.stringify({ok: false, reason: error.message,
      selection: selection?.evidence ?? null, binary: error.input_evidence ?? null, authority_effect: "none"})}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  runManagedInputPreflightCli();
