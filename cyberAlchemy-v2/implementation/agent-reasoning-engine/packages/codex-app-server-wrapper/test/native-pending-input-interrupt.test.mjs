import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import test from "node:test";

const canary = fileURLToPath(new URL("../scripts/native-user-input-canary.mjs", import.meta.url));
const binary = "/mnt/c/Users/vlad_/.codex/bin/wsl/a9192f889b509711/codex";
const version = "codex-cli 0.162.0-alpha.2";
const binaryHash = "3b1015a94344ae22f8556b22ab86f22a2d66a436a36f493a1583088e0831efe1";
const selected = process.env.ARE_NATIVE_PENDING_INPUT_INTERRUPT;
const env = {...process.env};
for (const key of ["NODE_OPTIONS", "NODE_PATH", "NODE_TEST_CONTEXT"]) delete env[key];

function run(path, flags) {
  const child = spawnSync(process.execPath, [canary, path, version, ...flags],
    {encoding: "utf8", env, timeout: 90000, maxBuffer: 512 * 1024});
  assert.equal(child.error, undefined, child.error?.message);
  assert.equal(child.signal, null, child.stderr);
  return {child, report: JSON.parse(child.stdout.trim())};
}

test("native pending-interrupt opt-in is explicit, not a truthy environment flag", () => {
  assert.ok(selected === undefined || selected === "1",
    "ARE_NATIVE_PENDING_INPUT_INTERRUPT must be absent or exactly 1");
});

for (const [name, flags] of [
  ["missing guard", ["--pending-input-interrupt"]],
  ["browser mode", ["--pending-input-interrupt", "--guarded-user-input", "--browser"]],
  ["recovery mode", ["--pending-input-interrupt", "--guarded-user-input", "--recovery"]],
  ["unknown flag", ["--pending-input-interrupt", "--guarded-user-input", "--unknown"]],
  ["duplicate guard", ["--pending-input-interrupt", "--guarded-user-input", "--guarded-user-input"]],
]) test(`pending-interrupt refuses ${name} before resolving a native binary`, () => {
  const {child, report} = run("/definitely-missing-are-native-canary-binary", flags);
  assert.equal(child.status, 1);
  assert.equal(report.status, "FAIL");
  assert.match(report.error, /canary\.pending-interrupt-requires-only-guarded-mode/);
  assert.equal(report.host, undefined);
  assert.equal(report.fixture_progress.provider_requests, 0);
  assert.equal(report.external_model_calls, 0);
  assert.equal(report.current_desktop_task_touched, false);
  assert.deepEqual(report.teardown, {temporary_configuration_removed: null,
    native_child_reaped: null, cleanup_error_code: null});
});

test("pinned native Codex interrupt retires a question and permits a distinct next turn", {
  skip: selected !== "1" ? "requires explicit ARE_NATIVE_PENDING_INPUT_INTERRUPT=1; no automatic native launch" : false,
  timeout: 100000,
}, () => {
  const {child, report} = run(binary, ["--guarded-user-input", "--pending-input-interrupt"]);
  assert.equal(child.status, 0, JSON.stringify(report));
  assert.equal(report.status, "PASS");
  assert.equal(report.host.version, version);
  assert.equal(report.host.sha256, binaryHash);
  assert.equal(report.runtime.platform, "linux");
  assert.equal(report.runtime.arch, "x64");
  assert.equal(report.runtime.node, process.versions.node);
  assert.equal(report.backend_initialize_version_gate, "verified-for-live-transport");
  assert.equal(report.host_request.method, "item/tool/requestUserInput");
  assert.ok(["number", "string"].includes(typeof report.host_request.native_request_id));
  assert.deepEqual(report.pending_input_interrupt, {native_question_observed: true,
    foreign_thread_and_turn_refused: true, interrupt_acknowledgement_status: 202,
    exact_typed_resolution_observed: true, broker_retired_before_resolution_publish: true,
    late_answer_status: 409, client_prompt_replies: 0, provider_requests_at_interrupt: 1,
    native_turn_status: "interrupted", runtime_reconciled: true, next_turn_distinct: true,
    next_turn_status: "completed", old_prompt_reopened: false, old_prompt_replied: false});
  assert.equal(report.host_ui.pending_after_interrupt, 0);
  assert.equal(report.host_ui.authenticated_answer_accepted, false);
  assert.equal(report.turn_status, "interrupted");
  assert.equal(report.total_provider_requests, 2);
  assert.equal(report.external_model_calls, 0);
  assert.equal(report.current_desktop_task_touched, false);
  assert.deepEqual(report.model_wire_guard, {status: "guarded-user-input-passed", forwarded: 2, blocked: 0});
  assert.equal(report.observation_before_restart.host_task_control, "unverified");
  assert.deepEqual(report.teardown, {temporary_configuration_removed: true,
    native_child_reaped: true, cleanup_error_code: null});
});
