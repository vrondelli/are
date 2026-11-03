import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
import test from "node:test";
import {projectCompanionUiProbeResult, selectCompanionUiProbe, verifyCompanionUiProbeSource}
  from "../scripts/companion-ui-probe-contract.mjs";

const socket = "\\\\.\\pipe\\are-probe-test";
function fixture(t) {
  const root = mkdtempSync(resolve(tmpdir(), "are-companion-probe-contract-"));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const exe = resolve(root, "not executable.exe"), script = resolve(root, "not executed.mjs");
  // Inert fixtures: selection and projection never spawn these files.
  writeFileSync(exe, "test fixture, not a Windows executable");
  writeFileSync(script, "throw new Error('This fixture must not be executed');\n");
  const input = {companion_exe: exe, probe_script: script, observation_socket: socket};
  return {root, exe, script, input, selection: () => selectCompanionUiProbe(input)};
}
function success(extra = {}) {
  return {schema_version: "are.companion-windows-ui-test/v1", ok: true,
    checks: ["orb-rendered", "dashboard-opened", "dashboard-not-blank"], authority_effect: "none", ...extra};
}

test("no explicit UI selection leaves the Core canary independent", () => {
  assert.equal(selectCompanionUiProbe({}), null);
  assert.equal(selectCompanionUiProbe({observation_socket: socket}), null);
  assert.equal(selectCompanionUiProbe({companion_exe: null, probe_script: null,
    screenshots: {overview: null, adapters: null, threads: null, decisions: null, evidence: null}}), null);
});

test("the selector is closed and never silently ignores unknown inputs", () => {
  for (const input of [null, [], "invalid", {extra: true}, {screenshots: null}, {screenshots: []},
    {screenshots: {unknown: null}}]) assert.throws(() => selectCompanionUiProbe(input), TypeError);
});

test("exe, probe and screenshots cannot implicitly select the other half", t => {
  const f = fixture(t);
  for (const input of [{companion_exe: f.exe}, {probe_script: f.script},
    {screenshots: {overview: resolve(f.root, "overview.png")}}]) {
    assert.throws(() => selectCompanionUiProbe(input), /explicit-exe-and-probe-required/u);
  }
});

test("explicit selection preserves exact argument boundaries and source identity", t => {
  const f = fixture(t), selected = f.selection();
  assert.deepEqual(selected.args, [f.script, f.exe, "--adapter-external-socket", socket]);
  assert.equal(selected.probe_source_digest, createHash("sha256").update(readFileSync(f.script)).digest("hex"));
  assert.deepEqual(selected.expected_screenshots, {});
  assert.equal(Object.isFrozen(selected), true);
  assert.equal(Object.isFrozen(selected.args), true);
  assert.equal(Object.isFrozen(selected.expected_screenshots), true);
  assert.equal(selected.authority_effect, "none");
  assert.throws(() => selected.args.push("--extra"), TypeError);
  verifyCompanionUiProbeSource(selected);
});

test("all five explicitly selected screenshots retain their flags and receipts", t => {
  const f = fixture(t), screenshots = Object.fromEntries(["overview", "adapters", "threads", "decisions", "evidence"]
    .map(name => [name, resolve(f.root, `${name}.png`)]));
  const selected = selectCompanionUiProbe({...f.input, screenshots});
  assert.deepEqual(selected.args.slice(4), ["--screenshot", screenshots.overview,
    "--adapter-screenshot", screenshots.adapters, "--thread-screenshot", screenshots.threads,
    "--decision-screenshot", screenshots.decisions, "--evidence-screenshot", screenshots.evidence]);
  assert.deepEqual(selected.expected_screenshots, screenshots);
  const result = projectCompanionUiProbeResult(success({screenshot: screenshots.overview,
    adapter_screenshot: screenshots.adapters, thread_screenshot: screenshots.threads,
    decision_screenshot: screenshots.decisions, evidence_screenshot: screenshots.evidence}), selected);
  assert.equal(result.overview_screenshot, screenshots.overview);
  assert.equal(result.evidence_screenshot, screenshots.evidence);
});

test("invalid file selectors refuse rather than guessing or using a shell", t => {
  const f = fixture(t);
  for (const value of [false, 12, "", "--flag", "relative.exe", f.exe + " ", f.exe + "\0", f.script]) {
    assert.throws(() => selectCompanionUiProbe({...f.input, companion_exe: value}));
  }
  for (const value of [false, "relative.mjs", f.exe, f.script + "\0", resolve(f.root, "missing.mjs")]) {
    assert.throws(() => selectCompanionUiProbe({...f.input, probe_script: value}));
  }
  const directory = resolve(f.root, "directory.mjs");
  mkdirSync(directory);
  assert.throws(() => selectCompanionUiProbe({...f.input, probe_script: directory}), /file-selector-invalid/u);
});

test("symlink probes are not admitted as selected regular files", t => {
  const f = fixture(t), alias = resolve(f.root, "alias.mjs");
  try { symlinkSync(f.script, alias, "file"); }
  catch (error) {
    if (process.platform === "win32" && ["EPERM", "EACCES"].includes(error.code)) {
      t.skip("Windows host does not permit this symlink fixture"); return;
    }
    throw error;
  }
  assert.throws(() => selectCompanionUiProbe({...f.input, probe_script: alias}), /file-selector-invalid/u);
});

test("screenshots refuse malformed, existing, duplicate and unknown selectors", t => {
  const f = fixture(t), existing = resolve(f.root, "existing.png"), duplicate = resolve(f.root, "same.png");
  writeFileSync(existing, "test-owned screenshot placeholder");
  for (const value of [false, 12, "relative.png", "--flag", existing, f.exe, resolve(f.root, "bad.png") + "\0"]) {
    assert.throws(() => selectCompanionUiProbe({...f.input, screenshots: {overview: value}}), /screenshot-selector-invalid/u);
  }
  assert.throws(() => selectCompanionUiProbe({...f.input, screenshots: {unknown: duplicate}}), /screenshots-invalid/u);
  assert.throws(() => selectCompanionUiProbe({...f.input, screenshots: {overview: duplicate, adapters: duplicate}}),
    /screenshot-selector-duplicate/u);
});

test("UI observation selection admits only a strict local Windows named pipe", t => {
  const f = fixture(t);
  for (const value of [null, "C:\\tmp\\gateway.sock", "\\\\server\\pipe\\gateway", "\\\\.\\pipe\\a..b",
    "\\\\.\\pipe\\invalid/name"]) assert.throws(() => selectCompanionUiProbe({...f.input, observation_socket: value}));
});

test("source drift is held both before execution and after an apparent successful result", t => {
  const f = fixture(t), selected = f.selection();
  writeFileSync(f.script, "throw new Error('changed fixture');\n");
  assert.throws(() => verifyCompanionUiProbeSource(selected), /source-changed/u);
  assert.throws(() => projectCompanionUiProbeResult(success(), selected), /source-changed/u);
  assert.throws(() => verifyCompanionUiProbeSource({...selected, probe_source_digest: "invalid"}), /selection-invalid/u);
});

test("successful projection keeps only bounded canary fields, not private UI state", t => {
  const f = fixture(t), selected = f.selection();
  const result = projectCompanionUiProbeResult(success({dashboard: {private: "not retained"}, stderr: "not retained"}), selected);
  assert.deepEqual(Object.keys(result).sort(), ["ok", "checks", "probe_source_digest", "overview_screenshot",
    "adapter_screenshot", "thread_screenshot", "decision_screenshot", "evidence_screenshot"].sort());
  assert.equal(result.overview_screenshot, null);
  assert.equal(result.probe_source_digest, selected.probe_source_digest);
});

test("failed or malformed probe results cannot appear inside a passing joined canary", t => {
  const f = fixture(t), selected = f.selection();
  for (const result of [null, [], success({ok: false}), success({schema_version: "other/v1"}),
    success({authority_effect: "activation"}), success({checks: []}), success({checks: [true]}),
    success({checks: [...success().checks, "x".repeat(129)]}), success({checks: Array(257).fill("orb-rendered")})]) {
    assert.throws(() => projectCompanionUiProbeResult(result, selected));
  }
});

test("explicit screenshot receipts must match the selected output paths", t => {
  const f = fixture(t), path = resolve(f.root, "requested.png");
  const selected = selectCompanionUiProbe({...f.input, screenshots: {overview: path}});
  assert.throws(() => projectCompanionUiProbeResult(success(), selected), /result-screenshot-mismatch/u);
  assert.throws(() => projectCompanionUiProbeResult(success({screenshot: resolve(f.root, "different.png")}), selected),
    /result-screenshot-mismatch/u);
});

test("native canary performs selection before any gateway or GUI launch", () => {
  const source = readFileSync(new URL("../scripts/windows-named-pipe-canary.mjs", import.meta.url), "utf8");
  assert.ok(source.indexOf("const selectedProbe = selectCompanionUiProbe(") < source.indexOf("const temporaryRoot = mkdtempSync("));
  assert.ok(source.indexOf("const selectedProbe = selectCompanionUiProbe(") < source.indexOf("const gateway = spawn("));
  assert.ok(source.indexOf("verifyCompanionUiProbeSource(selectedProbe);") < source.indexOf("await execFileAsync(process.execPath, selectedProbe.args"));
  assert.ok(source.includes("projectCompanionUiProbeResult(JSON.parse(test.stdout), selectedProbe)"));
  assert.equal(source.includes("apps/desktop-companion"), false);
});
