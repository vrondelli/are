import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdtempSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const core = fileURLToPath(new URL('../', import.meta.url));
const coordinator = join(core, 'packages/evolution-runtime/bin/coordinate.mjs');
const entries = [
  {name: 'decision', file: join(core, 'bin/are-decide.mjs'), args: ['route'], prefix: 'cli.input', status: 2, deadline: 30_000},
  {name: 'hook', file: join(core, 'bin/are-hook.mjs'), args: ['prompt'], prefix: 'hook.input', status: 1, deadline: 10_000},
  {name: 'coordinator', file: coordinator, args: [], prefix: 'coordination.request', status: 2, deadline: 30_000},
];

async function run(entry, payload, {open = false} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'are-control-input-'));
  const args = entry.name === 'coordinator' ? ['--root', root] : entry.args;
  const child = spawn(process.execPath, [entry.file, ...args], {windowsHide: true});
  let stdout = '', stderr = ''; const started = Date.now();
  child.stdout.on('data', bytes => stdout += bytes); child.stderr.on('data', bytes => stderr += bytes);
  // Refusal may close a still-writing pipe; EPIPE must not kill the test runner.
  child.stdin.on('error', () => {});
  const finished = new Promise((accept, reject) => {
    child.once('error', reject); child.once('close', (status, signal) => accept({status, signal}));
  });
  const guard = setTimeout(() => child.kill('SIGKILL'), 40_000);
  try {
    if (open) child.stdin.write(payload); else child.stdin.end(payload);
    const result = await finished;
    return {...result, stdout, stderr, duration_ms: Date.now() - started, owner_entries: readdirSync(root)};
  } finally {clearTimeout(guard); child.stdin.destroy(); rmSync(root, {recursive: true, force: true});}
}

function refusal(entry, result, reason) {
  assert.equal(result.signal, null); assert.equal(result.status, entry.status);
  assert.equal(result.owner_entries.length, 0, 'input refusal must precede owner initialization');
  assert.equal((result.stdout + result.stderr).includes('PRIVATE_UNFINISHED_MARKER'), false);
  assert.equal(result.stdout.trim().split('\n').length, 1);
  const value = JSON.parse(result.stdout);
  if (entry.name === 'hook') {
    assert.deepEqual(value, {}); assert.equal(result.stderr.trim(), reason);
  } else {assert.equal(value.ok, false); assert.deepEqual(value.reason_codes, [reason]);}
}

test('real one-shot commands enforce their production cumulative deadlines', {timeout: 45_000, concurrency: true}, async t => {
  await Promise.all(entries.map(entry => t.test(entry.name, {skip: !existsSync(entry.file)}, async () => {
    const result = await run(entry, '{"private":"PRIVATE_UNFINISHED_MARKER', {open: true});
    refusal(entry, result, `${entry.prefix}-timeout`);
    assert.ok(result.duration_ms >= entry.deadline - 100);
    assert.ok(result.duration_ms < 40_000);
  })));
});

test('overflow is refused before EOF in every available one-shot command', async t => {
  await Promise.all(entries.map(entry => t.test(entry.name, {skip: !existsSync(entry.file)}, async () => {
    const result = await run(entry, Buffer.alloc(1024 * 1024 + 1, 120), {open: true});
    const reason = entry.name === 'coordinator' ? 'coordination.request-limit-exceeded' : `${entry.prefix}-too-large`;
    refusal(entry, result, reason); assert.ok(result.duration_ms < 10_000);
  })));
});

test('completed malformed JSON preserves each existing refusal protocol', async t => {
  await Promise.all(entries.map(entry => t.test(entry.name, {skip: !existsSync(entry.file)}, async () => {
    const result = await run(entry, 'PRIVATE_UNFINISHED_MARKER');
    const reason = entry.name === 'coordinator' ? 'coordination.request-invalid' : `${entry.prefix}-invalid-json`;
    refusal(entry, result, reason);
  })));
});

test('complete decision input still uses the compiled policy route', async () => {
  const request = {schema_version: 'are.cli-request/v1', session_id: 'bounded-input-session', request_id: 'bounded-input-request',
    request: {raw_request: 'Explain the repository routing architecture', objective_kind: 'understand'}};
  const result = await run(entries[0], JSON.stringify(request));
  assert.equal(result.status, 0); const value = JSON.parse(result.stdout);
  assert.equal(value.ok, true); assert.equal(value.route_contract.route_id, 'CA2-ROUTE-UNDERSTAND');
  assert.equal(value.authority_effect, 'none'); assert.equal(result.owner_entries.length, 0);
});
