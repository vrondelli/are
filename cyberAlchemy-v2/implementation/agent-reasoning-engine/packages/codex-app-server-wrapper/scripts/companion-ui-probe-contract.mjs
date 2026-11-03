// Development canary composition only. Core has no implicit Companion source
// dependency; the operator selects the external probe and executable explicitly.
import {createHash} from "node:crypto";
import {existsSync, lstatSync, readFileSync} from "node:fs";
import {extname, isAbsolute} from "node:path";
import {resolveGatewayIpcPath} from "../src/local-ipc.mjs";

const SCREENSHOTS = Object.freeze({overview: "--screenshot", adapters: "--adapter-screenshot",
  threads: "--thread-screenshot", decisions: "--decision-screenshot", evidence: "--evidence-screenshot"});
const RESULT_SCREENSHOTS = Object.freeze({overview: "screenshot", adapters: "adapter_screenshot",
  threads: "thread_screenshot", decisions: "decision_screenshot", evidence: "evidence_screenshot"});
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const supplied = value => value !== undefined && value !== null;
function requireInput(condition, reason) {
  if (!condition) throw new TypeError(`canary.companion-ui-${reason}`);
}
function selectedFile(path, extension) {
  requireInput(typeof path === "string" && path === path.trim() && isAbsolute(path)
    && !path.includes("\0") && extname(path).toLowerCase() === extension, "file-selector-invalid");
  const stat = lstatSync(path);
  requireInput(stat.isFile() && !stat.isSymbolicLink(), "file-selector-invalid");
}

export function selectCompanionUiProbe(input) {
  requireInput(record(input) && Object.keys(input).every(key =>
    ["companion_exe", "probe_script", "observation_socket", "screenshots"].includes(key)), "input-invalid");
  const {companion_exe, probe_script, observation_socket, screenshots = {}} = input;
  requireInput(record(screenshots) && Object.keys(screenshots).every(key => Object.hasOwn(SCREENSHOTS, key)), "screenshots-invalid");
  const requested = supplied(companion_exe) || supplied(probe_script)
    || Object.values(screenshots).some(supplied);
  if (!requested) return null;
  requireInput(supplied(companion_exe) && supplied(probe_script), "explicit-exe-and-probe-required");
  selectedFile(companion_exe, ".exe");
  selectedFile(probe_script, ".mjs");
  const socket = resolveGatewayIpcPath(observation_socket, "win32");
  const args = [probe_script, companion_exe, "--adapter-external-socket", socket];
  const expectedScreenshots = {}, selectedScreenshotPaths = new Set();
  for (const [key, flag] of Object.entries(SCREENSHOTS)) {
    const path = screenshots[key];
    if (!supplied(path)) continue;
    requireInput(typeof path === "string" && path === path.trim() && isAbsolute(path)
      && !path.includes("\0") && extname(path).toLowerCase() === ".png" && !existsSync(path), "screenshot-selector-invalid");
    requireInput(!selectedScreenshotPaths.has(path), "screenshot-selector-duplicate");
    selectedScreenshotPaths.add(path);
    expectedScreenshots[key] = path;
    args.push(flag, path);
  }
  return Object.freeze({args: Object.freeze(args),
    expected_screenshots: Object.freeze(expectedScreenshots),
    probe_source_digest: createHash("sha256").update(readFileSync(probe_script)).digest("hex"),
    authority_effect: "none"});
}

// Recheck immediately before execution and after its result. This binds the
// retained probe identity in a trusted local canary; it is not hostile-process
// attestation or proof that a native GUI test ran.
export function verifyCompanionUiProbeSource(selection) {
  requireInput(record(selection) && Array.isArray(selection.args)
    && /^[a-f0-9]{64}$/u.test(selection.probe_source_digest), "selection-invalid");
  selectedFile(selection.args[0], ".mjs");
  requireInput(createHash("sha256").update(readFileSync(selection.args[0])).digest("hex")
    === selection.probe_source_digest, "source-changed");
}

export function projectCompanionUiProbeResult(result, selection) {
  verifyCompanionUiProbeSource(selection);
  requireInput(record(result) && result.schema_version === "are.companion-windows-ui-test/v1"
    && result.ok === true && result.authority_effect === "none", "result-invalid");
  requireInput(Array.isArray(result.checks) && result.checks.length <= 256
    && result.checks.every(value => typeof value === "string" && value.length > 0 && value.length <= 128)
    && ["orb-rendered", "dashboard-opened", "dashboard-not-blank"].every(value => result.checks.includes(value)),
  "result-checks-invalid");
  for (const [key, path] of Object.entries(selection.expected_screenshots)) {
    requireInput(result[RESULT_SCREENSHOTS[key]] === path, "result-screenshot-mismatch");
  }
  return {ok: true, checks: [...result.checks], probe_source_digest: selection.probe_source_digest,
    overview_screenshot: result.screenshot ?? null, adapter_screenshot: result.adapter_screenshot ?? null,
    thread_screenshot: result.thread_screenshot ?? null, decision_screenshot: result.decision_screenshot ?? null,
    evidence_screenshot: result.evidence_screenshot ?? null};
}
