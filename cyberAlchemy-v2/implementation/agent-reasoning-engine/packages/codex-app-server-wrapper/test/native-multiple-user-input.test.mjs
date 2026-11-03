import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const canary = fileURLToPath(new URL('../scripts/native-user-input-canary.mjs', import.meta.url));
const binary = '/mnt/c/Users/vlad_/.codex/bin/wsl/a9192f889b509711/codex';
const version = 'codex-cli 0.162.0-alpha.2';
const binaryHash = '3b1015a94344ae22f8556b22ab86f22a2d66a436a36f493a1583088e0831efe1';
const selected = process.env.ARE_NATIVE_MULTIPLE_USER_INPUT;
const env = {...process.env};
for (const key of ['NODE_OPTIONS', 'NODE_PATH', 'NODE_TEST_CONTEXT']) delete env[key];

function run(path, flags) {
  const child = spawnSync(process.execPath, [canary, path, version, ...flags],
    {encoding: 'utf8', env, timeout: 90_000, maxBuffer: 512 * 1024});
  assert.equal(child.error, undefined, child.error?.message);
  assert.equal(child.signal, null, child.stderr);
  assert.ok(child.stdout.trim(), `Missing canary report: ${child.stderr}`);
  return {child, report: JSON.parse(child.stdout.trim())};
}

test('native multiple-input opt-in must be absent or exactly 1', () => {
  assert.ok(selected === undefined || selected === '1', 'ARE_NATIVE_MULTIPLE_USER_INPUT must be absent or exactly 1');
});

for (const [name, flags] of [
  ['missing guard', ['--multiple-user-input']],
  ['browser mode', ['--multiple-user-input', '--guarded-user-input', '--browser']],
  ['recovery mode', ['--multiple-user-input', '--guarded-user-input', '--recovery']],
  ['interrupt mode', ['--multiple-user-input', '--guarded-user-input', '--pending-input-interrupt']],
  ['duplicate guard', ['--multiple-user-input', '--guarded-user-input', '--guarded-user-input']],
  ['unknown flag', ['--multiple-user-input', '--guarded-user-input', '--unknown']],
  ['duplicate mode', ['--multiple-user-input', '--guarded-user-input', '--multiple-user-input']],
]) test(`multiple-input refuses ${name} before resolving a native binary`, () => {
  const {child, report} = run('/definitely-missing-are-native-canary-binary', flags);
  assert.equal(child.status, 1); assert.equal(report.status, 'FAIL');
  assert.match(report.error, /canary\.multiple-input-requires-only-guarded-mode/u);
  assert.equal(report.host, undefined); assert.equal(report.fixture_progress.provider_requests, 0);
  assert.equal(report.external_model_calls, 0); assert.equal(report.current_desktop_task_touched, false);
  assert.deepEqual(report.teardown, {temporary_configuration_removed: null, native_child_reaped: null, cleanup_error_code: null});
});

test('pinned native successive prompts keep each question and binding separate', {
  skip: selected !== '1' ? 'requires explicit ARE_NATIVE_MULTIPLE_USER_INPUT=1; no automatic native launch' : false,
  timeout: 100_000,
}, () => {
  const {child, report} = run(binary, ['--guarded-user-input', '--multiple-user-input']);
  assert.equal(child.status, 0, JSON.stringify(report)); assert.equal(report.status, 'PASS');
  assert.equal(report.host.version, version); assert.equal(report.host.sha256, binaryHash);
  assert.equal(report.runtime.platform, 'linux'); assert.equal(report.runtime.arch, 'x64');
  assert.equal(report.runtime.node, process.versions.node);
  assert.equal(report.backend_initialize_version_gate, 'verified-for-live-transport');
  const multiple = report.multiple_user_input;
  assert.deepEqual(multiple.question_orders, [['scope', 'learning'], ['learning', 'scope']]);
  assert.deepEqual(multiple.accepted_answers, [
    {learning: {answers: ['Observe']}, scope: {answers: ['Dashboard']}},
    {scope: {answers: ['Evidence']}, learning: {answers: ['Keep inactive']}},
  ]);
  assert.equal(multiple.distinct_request_ids, true); assert.equal(multiple.distinct_request_bindings, true);
  assert.equal(multiple.same_question_ids_across_prompts, true);
  assert.equal(multiple.provider_wire_attribution_verified, true);
  assert.equal(multiple.exact_resolutions_observed, true);
  assert.equal(multiple.rpc_pending_after_terminal, 0);
  assert.equal(multiple.client_prompt_replies, 2);
  assert.equal(multiple.invalid_attempts.length, 14);
  for (const attempt of multiple.invalid_attempts) {
    assert.ok([400, 409].includes(attempt.status)); assert.equal(attempt.prompt_retained, true);
    assert.equal(attempt.provider_continuation_blocked, true);
  }
  assert.equal(report.host_ui.pending_after_answer, 0); assert.equal(report.turn_status, 'completed');
  assert.equal(report.total_provider_requests, 3); assert.equal(report.external_model_calls, 0);
  assert.equal(report.current_desktop_task_touched, false);
  assert.deepEqual(report.model_wire_guard, {status: 'guarded-user-input-passed', forwarded: 3, blocked: 0});
  assert.equal(report.observation_before_restart.host_task_control, 'unverified');
  assert.deepEqual(report.teardown, {temporary_configuration_removed: true, native_child_reaped: true, cleanup_error_code: null});
});
