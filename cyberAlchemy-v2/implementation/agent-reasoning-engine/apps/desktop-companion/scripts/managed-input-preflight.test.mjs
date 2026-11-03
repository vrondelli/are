import assert from "node:assert/strict";
import {test} from "node:test";
import {spawnSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";
import * as shared from "./managed-input-preflight.mjs";
import * as linuxAlias from "./managed-linux-input-preflight.mjs";

const input = shared.loadManagedFinishingInput();
const withScratch = work => {
  const scratch = mkdtempSync(join(tmpdir(), "are-managed-input-stage-"));
  try { work(scratch); } finally { rmSync(scratch, {recursive: true, force: true}); }
};

test("Linux compatibility alias reexports the one shared selection/checking owner", () => {
  for (const name of ["loadManagedFinishingInput", "bindManagedFinishingProfile",
    "verifyManagedCodexBinary", "runManagedInputPreflightCli"])
    assert.equal(linuxAlias[name], shared[name]);
});

test("fixed current witness survives relocation without consulting a repository or old observation", () => withScratch(scratch => {
  const path = join(scratch, shared.MANAGED_PROTOCOL_SOURCE_REF.slice(4));
  const bytes = shared.readManagedFinishingProtocol();
  // A historical witness in a nearby repository must not become a fallback.
  const old = join(scratch, 'development/agent-reasoning-engine/codex-integration/evidence/codex-app-server-protocol-observation.v5.candidate.json');
  mkdirSync(dirname(old), {recursive: true}); writeFileSync(old, bytes);
  assert.throws(() => shared.readManagedFinishingProtocol({product_root: scratch}), /managed-input.protocol-unavailable/);
  mkdirSync(dirname(path), {recursive: true}); writeFileSync(path, bytes);
  assert.deepEqual(shared.readManagedFinishingProtocol({product_root: scratch}), bytes);
  assert.equal(input.evidence.protocol_source_ref, shared.MANAGED_PROTOCOL_SOURCE_REF);
}));

test("fixed witness reader refuses oversize, redirected and invalid roots without path disclosure", () => withScratch(scratch => {
  const path = join(scratch, shared.MANAGED_PROTOCOL_SOURCE_REF.slice(4));
  mkdirSync(dirname(path), {recursive: true}); writeFileSync(path, Buffer.alloc(65537));
  assert.throws(() => shared.readManagedFinishingProtocol({product_root: scratch}), /^Error: managed-input.protocol-limit$/);
  rmSync(path); const privateFile = join(scratch, 'private-witness'); writeFileSync(privateFile, 'private-data');
  symlinkSync(privateFile, path);
  assert.throws(() => shared.readManagedFinishingProtocol({product_root: scratch}), /^Error: managed-input.protocol-symlink$/);
  for (const product_root of ['relative', privateFile, null])
    assert.throws(() => shared.readManagedFinishingProtocol({product_root}), /^Error: managed-input.protocol-unavailable$/);
  assert.equal(readFileSync(privateFile, 'utf8'), 'private-data');
}));

test("selected Linux expectation is explicitly limited to recorded WSL binary", () => {
  const expected = shared.selectManagedNativeExpectation({selection: input.evidence, platform: "linux"});
  assert.equal(expected.ok, true);
  assert.equal(expected.expected_version, "codex-cli 0.162.0-alpha.17.2");
  assert.equal(expected.expected_sha256, input.evidence.expected_binary_sha256);
  assert.equal(expected.selected_binary_observation, "recorded-wsl-linux-executable-only");
  assert.equal(expected.binary_invocation_attempted, false);
  assert.equal(expected.whole_product_qualified, false);
});

test("Windows cannot substitute a Linux byte pin or historical native version", () => {
  assert.throws(() => shared.selectManagedNativeExpectation({selection: input.evidence, platform: "win32"}), error => {
    assert.equal(error.message, "managed-input.windows-binary-observation-unselected");
    assert.equal(error.input_evidence.platform, "win32");
    assert.equal(error.input_evidence.expected_version, input.evidence.expected_codex_version);
    assert.equal(error.input_evidence.expected_sha256, null);
    assert.equal(error.input_evidence.selected_binary_observation, null);
    assert.equal(error.input_evidence.binary_invocation_attempted, false);
    assert.equal(error.input_evidence.installed_qualification, false);
    assert.equal(error.input_evidence.authority_effect, "none");
    assert.ok(!JSON.stringify(error.input_evidence).includes(input.evidence.expected_binary_sha256));
    return true;
  });
});

test("unselected platforms and malformed source selection refuse", () => {
  for (const platform of ["darwin", "freebsd", undefined])
    assert.throws(() => shared.selectManagedNativeExpectation({selection: input.evidence, platform}), /managed-input.native-platform-unselected/);
  for (const change of [{authority_effect: "activate"}, {profile_source_ref: "are:old.json"},
    {expected_binary_sha256: "invalid"}, {schema_version: "unknown"}])
    assert.throws(() => shared.selectManagedNativeExpectation({selection: {...input.evidence, ...change}, platform: "linux"}), /managed-input.native-selection-unverified/);
});

test("private staging preserves exact selected profile bytes and source SHA", () => withScratch(scratch => {
  const staged = shared.stageManagedFinishingProfile(input, scratch);
  assert.equal(staged.path, join(scratch, "selected-managed-profile.json"));
  assert.deepEqual(readFileSync(staged.path), input.profile_bytes);
  assert.equal(staged.sha256, input.evidence.source_profile_sha256);
  if (process.platform !== "win32") assert.equal(statSync(staged.path).mode & 0o777, 0o600);
}));

test("staging refuses an existing destination without replacing its bytes", () => withScratch(scratch => {
  const target = join(scratch, "selected-managed-profile.json");
  const retained = Buffer.from("retained-test-fixture");
  writeFileSync(target, retained);
  assert.throws(() => shared.stageManagedFinishingProfile(input, scratch), /managed-input.stage-unavailable/);
  assert.deepEqual(readFileSync(target), retained);
}));

test("drifting, nonbyte and oversized profiles refuse before staging", () => withScratch(scratch => {
  for (const profile_bytes of [Buffer.concat([input.profile_bytes, Buffer.from(" ")]),
    "not-bytes", Buffer.alloc(65537)])
    assert.throws(() => shared.stageManagedFinishingProfile({...input, profile_bytes}, scratch), /managed-input.stage-profile-drift/);
  assert.ok(!existsSync(join(scratch, "selected-managed-profile.json")));
  assert.throws(() => shared.stageManagedFinishingProfile(input, "relative-path"), /managed-input.stage-directory/);
}));

test("shared and compatibility CLIs report the same actual pre-GUI Node mismatch", {skip: process.platform !== "linux"}, () => {
  const reports = ["managed-input-preflight.mjs", "managed-linux-input-preflight.mjs"].map(name => {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL(name, import.meta.url)),
      "--codex-command", process.execPath], {encoding: "utf8", timeout: 10000});
    assert.equal(result.status, 2);
    return JSON.parse(result.stdout.trim());
  });
  assert.deepEqual(reports[0], reports[1]);
  assert.equal(reports[0].reason, "managed-input.binary-version-mismatch");
  assert.equal(reports[0].binary.observed_version, process.version);
});

test("both Windows harnesses select, verify and stage before native/model work", () => {
  for (const name of ["test-managed-session-windows.mjs", "test-managed-parent-loss-windows.mjs"]) {
    const source = readFileSync(new URL(name, import.meta.url), "utf8");
    assert.match(source, /from "\.\/managed-input-preflight\.mjs"/);
    assert.ok(!source.includes("interaction-learning-canary-v1.json"));
    const main = source.slice(source.indexOf("\ntry {\n"));
    assert.ok(main.indexOf("loadManagedFinishingInput(") >= 0);
    assert.ok(main.indexOf("verifyManagedSelectedBinary(") > main.indexOf("loadManagedFinishingInput("));
    assert.ok(main.indexOf("stageManagedFinishingProfile(") > main.indexOf("verifyManagedSelectedBinary("));
    const firstLaunch = name.includes("parent-loss") ? main.indexOf("manager = spawn(") : main.indexOf("manager = launchManager()");
    assert.ok(firstLaunch > main.indexOf("stageManagedFinishingProfile("));
    if (name === "test-managed-session-windows.mjs")
      assert.ok(main.indexOf("fixtureProvider = createHttpServer(") > main.indexOf("verifyManagedSelectedBinary("));
    assert.match(main, /"--config", stagedProfile\.path/);
    assert.match(main, /error\.input_evidence && codexTestInput/);
    assert.equal((main.match(/codex_test_input: codexTestInput/g) ?? []).length, 2);
    assert.match(main, /repository_root: resolve\(productRoot, "\.\.\/\.\."\)/);
  }
});

test("Windows overlay mode stays explicitly distinct from selected package resources", () => {
  const source = readFileSync(new URL("test-managed-session-windows.mjs", import.meta.url), "utf8");
  assert.match(source, /source_manager_overlay: sourceManager/);
  assert.match(source, /source-manager-with-adjacent-package-resources/);
});

test("production selected-binary verifier cannot take an overridden host platform", () => {
  const source = readFileSync(new URL("managed-input-preflight.mjs", import.meta.url), "utf8");
  const functionBody = source.slice(source.indexOf("export function verifyManagedSelectedBinary"),
    source.indexOf("export function stageManagedFinishingProfile"));
  assert.match(functionBody, /platform: process\.platform/);
  assert.match(functionBody, /selectManagedNativeExpectation/);
  assert.ok(!functionBody.includes("process.env"));
});
