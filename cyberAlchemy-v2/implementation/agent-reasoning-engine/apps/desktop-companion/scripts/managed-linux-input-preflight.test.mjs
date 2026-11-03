import assert from "node:assert/strict";
import {test} from "node:test";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {bindManagedFinishingProfile, loadManagedFinishingInput, MANAGED_PROTOCOL_PATH,
  verifyManagedCodexBinary} from "./managed-linux-input-preflight.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const actual = loadManagedFinishingInput();
const protocolBytes = readFileSync(new URL(`../../../../../${MANAGED_PROTOCOL_PATH}`, import.meta.url));
const base = () => ({inspection: {schema_version: "are.finishing-inspection/v1", status: "PASS",
  authority_effect: "none", client_selection: {selected_client: "are-owned-controlled-client",
    current_chat_control: false, authority_effect: "none", candidate_profile: {
      source_ref: actual.evidence.profile_source_ref, profile_id: actual.evidence.profile_id,
      sha256: actual.evidence.source_profile_sha256,
      observed_codex_version: actual.evidence.expected_codex_version}}},
  profile_bytes: Buffer.from(actual.profile_bytes), protocol_bytes: Buffer.from(protocolBytes)});

test("real source loader uses canonical finishing selection, not old canary or PATH", () => {
  assert.equal(actual.evidence.profile_id, "are-owned-codex-0162-alpha17-candidate");
  assert.equal(actual.evidence.expected_codex_version, "codex-cli 0.162.0-alpha.17.2");
  assert.equal(actual.evidence.expected_binary_sha256, "73b73b048546993298234a295de01ef2424e7a8b29def9d0ecb1ca7cb77500d4");
  assert.equal(hash(actual.profile_bytes), actual.evidence.source_profile_sha256);
  assert.equal(hash(protocolBytes), actual.evidence.protocol_sha256);
  assert.equal(actual.evidence.installed_qualification, false);
  assert.equal(actual.evidence.whole_product_qualified, false);
  assert.equal(actual.evidence.authority_effect, "none");
});

test("binding returns a private byte copy, preserving exact source bytes", () => {
  const input = base();
  const result = bindManagedFinishingProfile(input);
  assert.deepEqual(result.profile_bytes, input.profile_bytes);
  input.profile_bytes[0] = 0;
  assert.deepEqual(result.profile_bytes, actual.profile_bytes);
});

test("PASS without validated client selection is insufficient", () => {
  for (const selection of [null, undefined, {selected_client: "stock-desktop"}]) {
    const input = base(); input.inspection.client_selection = selection;
    assert.throws(() => bindManagedFinishingProfile(input), /managed-input.selected-client-unverified/);
  }
  const input = base(); input.inspection.status = "INCOMPLETE";
  assert.throws(() => bindManagedFinishingProfile(input), /managed-input.selected-client-unverified/);
});

test("selection source, hash and byte mutations refuse without profile fallback", () => {
  for (const change of [input => {input.inspection.client_selection.candidate_profile.source_ref = "are:old.json";},
    input => {input.inspection.client_selection.candidate_profile.sha256 = "a".repeat(64);},
    input => {input.profile_bytes = Buffer.concat([input.profile_bytes, Buffer.from(" ")]);},
    input => {input.profile_bytes = "not-bytes";}]) {
    const input = base(); change(input);
    assert.throws(() => bindManagedFinishingProfile(input), /managed-input.selected-profile-drift/);
  }
});

test("bound profile must retain its selected schema, ID and version", () => {
  for (const change of [profile => {profile.schema_version = "unknown";},
    profile => {profile.profile_id = "old-canary";},
    profile => {profile.protocol_binding.observed_codex_version = "codex-cli 0.155.0";}]) {
    const input = base(); const profile = JSON.parse(input.profile_bytes); change(profile);
    input.profile_bytes = Buffer.from(JSON.stringify(profile));
    input.inspection.client_selection.candidate_profile.sha256 = hash(input.profile_bytes);
    assert.throws(() => bindManagedFinishingProfile(input), /managed-input.selected-profile-binding/);
  }
});

test("protocol path is closed and both profile bindings must match actual bytes", () => {
  for (const change of [profile => {profile.sources.protocol_observation.path = "cyberAlchemy-v2/../../private";},
    profile => {profile.sources.protocol_observation.sha256 = "a".repeat(64);},
    profile => {profile.protocol_binding.observation_sha256 = "a".repeat(64);}]) {
    const input = base(); const profile = JSON.parse(input.profile_bytes); change(profile);
    input.profile_bytes = Buffer.from(JSON.stringify(profile));
    input.inspection.client_selection.candidate_profile.sha256 = hash(input.profile_bytes);
    assert.throws(() => bindManagedFinishingProfile(input), /managed-input.protocol-binding/);
  }
  const input = base(); input.protocol_bytes = Buffer.concat([input.protocol_bytes, Buffer.from(" ")]);
  assert.throws(() => bindManagedFinishingProfile(input), /managed-input.protocol-binding/);
});

test("protocol semantic identity refuses even with recomputed fixture hashes", () => {
  for (const change of [protocol => {protocol.schema_version = "unknown";},
    protocol => {protocol.observed_codex_version = "codex-cli 0.162.0-alpha.2";},
    protocol => {protocol.observed_binary_sha256 = "unknown";},
    protocol => {protocol.observed_binary_sha256 = "a".repeat(64);},
    protocol => {protocol.authority_effect = "activate";}]) {
    const input = base(); const protocol = JSON.parse(input.protocol_bytes); change(protocol);
    input.protocol_bytes = Buffer.from(JSON.stringify(protocol));
    const profile = JSON.parse(input.profile_bytes);
    profile.sources.protocol_observation.sha256 = hash(input.protocol_bytes);
    profile.protocol_binding.observation_sha256 = hash(input.protocol_bytes);
    input.profile_bytes = Buffer.from(JSON.stringify(profile));
    input.inspection.client_selection.candidate_profile.sha256 = hash(input.profile_bytes);
    assert.throws(() => bindManagedFinishingProfile(input), /managed-input.protocol-binding/);
  }
});

test("invalid and oversized JSON bytes refuse with content-free reasons", () => {
  const malformed = base(); malformed.profile_bytes = Buffer.from("secret-not-json");
  malformed.inspection.client_selection.candidate_profile.sha256 = hash(malformed.profile_bytes);
  assert.throws(() => bindManagedFinishingProfile(malformed), /^Error: managed-input.input-json-invalid$/);
  const nullProfile = base(); nullProfile.profile_bytes = Buffer.from("null");
  nullProfile.inspection.client_selection.candidate_profile.sha256 = hash(nullProfile.profile_bytes);
  assert.throws(() => bindManagedFinishingProfile(nullProfile), /managed-input.selected-profile-binding/);
  const oversized = base(); oversized.protocol_bytes = Buffer.alloc(65537);
  assert.throws(() => bindManagedFinishingProfile(oversized), /managed-input.protocol-limit/);
});

test("actual Node version and streamed byte identity pass in fixture-only scope", {skip: process.platform !== "linux"}, () => {
  const sha = hash(readFileSync(process.execPath));
  const evidence = verifyManagedCodexBinary({binary: process.execPath,
    expected_version: process.version, expected_sha256: sha});
  assert.equal(evidence.ok, true);
  assert.equal(evidence.observed_sha256, sha);
  assert.equal(evidence.executable_invocation, "--version-only");
  assert.equal(evidence.version_invocation_attempted, true);
  assert.equal(evidence.later_execution_identity, "not-bound");
  assert.equal(evidence.whole_product_qualified, false);
});

test("correct version without matching binary bytes is refused", {skip: process.platform !== "linux"}, () => {
  assert.throws(() => verifyManagedCodexBinary({binary: process.execPath,
    expected_version: process.version, expected_sha256: "a".repeat(64)}), error => {
    assert.equal(error.message, "managed-input.binary-digest-mismatch");
    assert.equal(error.input_evidence.observed_version, process.version);
    assert.notEqual(error.input_evidence.observed_sha256, "a".repeat(64));
    return true;
  });
});

test("version mismatch stops before digest or native session", {skip: process.platform !== "linux"}, () => {
  assert.throws(() => verifyManagedCodexBinary({binary: process.execPath,
    expected_version: actual.evidence.expected_codex_version,
    expected_sha256: actual.evidence.expected_binary_sha256}), error => {
    assert.equal(error.message, "managed-input.binary-version-mismatch");
    assert.equal(error.input_evidence.observed_version, process.version);
    assert.equal(error.input_evidence.observed_sha256, null);
    return true;
  });
});

test("missing paths, directories and malformed expectations have stable refusals", {skip: process.platform !== "linux"}, () => {
  const options = {expected_version: process.version, expected_sha256: "a".repeat(64)};
  assert.throws(() => verifyManagedCodexBinary({...options, binary: "/nonexistent-are-input-fixture/codex"}), /managed-input.binary-unavailable/);
  assert.throws(() => verifyManagedCodexBinary({...options, binary: "/tmp"}), /managed-input.binary-limit/);
  assert.throws(() => verifyManagedCodexBinary({...options, binary: "codex"}), /managed-input.absolute-binary-required/);
  assert.throws(() => verifyManagedCodexBinary({...options, binary: process.execPath, expected_sha256: "bad"}), /managed-input.binary-expectation-invalid/);
});

test("read-only CLI rejects missing, repeated and relative arguments before executable calls", () => {
  const script = fileURLToPath(new URL("./managed-linux-input-preflight.mjs", import.meta.url));
  for (const args of [[], ["--codex-command", "codex"], ["--codex-command", process.execPath, "--codex-command", process.execPath], ["--unknown", process.execPath]]) {
    const result = spawnSync(process.execPath, [script, ...args], {encoding: "utf8", timeout: 5000});
    assert.equal(result.status, 2);
    const report = JSON.parse(result.stdout);
    assert.equal(report.reason, "managed-input.arguments");
    assert.equal(report.selection, null);
    assert.equal(report.binary, null);
  }
});

test("harness retains typed mismatch before DISPLAY, Companion dependencies or managed launch", {skip: process.platform !== "linux"}, () => {
  const script = fileURLToPath(new URL("./test-managed-session-linux.mjs", import.meta.url));
  const env = {...process.env}; delete env.DISPLAY;
  const result = spawnSync(process.execPath, [script, process.execPath, process.execPath],
    {env, encoding: "utf8", timeout: 10000});
  assert.equal(result.status, 1);
  const report = JSON.parse(result.stderr.trim());
  assert.equal(report.reason, "managed-input.binary-version-mismatch");
  assert.equal(report.codex_test_input.selection.profile_id, actual.evidence.profile_id);
  assert.equal(report.codex_test_input.binary.ok, false);
  assert.equal(report.managed_exit_code, null);
  assert.deepEqual(report.managed_event_schemas, []);
  assert.equal(report.resource_shutdown, null);
});

test("source wiring stages exact selection, reports explicit derivatives, never chooses old profile", () => {
  const source = readFileSync(new URL("./test-managed-session-linux.mjs", import.meta.url), "utf8");
  assert.ok(!source.includes("interaction-learning-canary-v1.json"));
  assert.match(source, /loadManagedFinishingInput\(\{product_root: productRoot, repository_root: checkoutRoot\}\)/);
  assert.ok(source.indexOf("verifyManagedCodexBinary({binary") < source.indexOf("assert.ok(process.env.DISPLAY"));
  assert.match(source, /writeFileSync\(managedProfile, selectedInput.profile_bytes, \{mode: 0o600\}\)/);
  assert.match(source, /evolution_fixture_requested: evolutionSignalFixture/);
  assert.match(source, /codexTestInput.evolution_fixture_derivative = true/);
  assert.match(source, /effective_profile_sha256 = createHash\("sha256"\)/);
  assert.equal((source.match(/codex_test_input: codexTestInput/g) ?? []).length, 2);
});
