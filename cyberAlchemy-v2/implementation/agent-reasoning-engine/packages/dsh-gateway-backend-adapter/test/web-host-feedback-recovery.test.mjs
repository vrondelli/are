import assert from 'node:assert/strict';
import {fork, spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFile, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {nativeTest as test, deferNativeDshModule} from './fixtures/native-test-policy.mjs';
import {fileURLToPath} from 'node:url';
import {digestValue} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {createFileGatewaySessionStore} from '../../codex-app-server-wrapper/src/gateway-session-store.mjs';
import {createConversationBindingContract} from '../../codex-app-server-wrapper/src/conversation-binding-contract.mjs';
import {verifyReasoningStateLog} from '../../reasoning-state-runtime/index.mjs';
import {fullHostPlanFixture} from './fixtures/host-plan-selection.mjs';
import {assertOwnedModelContexts} from './fixtures/owned-model-context.mjs';

// Private qualification only: actual pinned native Host plus independent owner
// repair. No installed repair CLI, generic tail adoption or ownership shortcut.
const probe = fileURLToPath(new URL('./fixtures/web-host-owned-graph-probe.mjs', import.meta.url));
const repairProcess = fileURLToPath(new URL('./fixtures/feedback-recovery-process.mjs', import.meta.url));
const manifest = fileURLToPath(new URL('../config/dsh-web-are-host-owned-canary-graph-manifest.v1.json', import.meta.url));
const schema = 'are.dsh-host-owned-graph-probe/v1';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function bounded(promise, milliseconds, description) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(description)), milliseconds);
  })]).finally(() => clearTimeout(timer));
}

function startHost(env) {
  const child = fork(probe, [], {execArgv: [], stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env});
  let stdout = '', stderr = '', key = 0, ready;
  const pending = new Map();
  let bootResolve;
  const boot = new Promise(resolve => {bootResolve = resolve;});
  const closed = new Promise(resolve => child.once('exit', (code, signal) => {
    bootResolve({kind: 'exited', code, signal});
    for (const callback of pending.values()) callback.reject(new Error(`Host exited: ${stderr}`));
    pending.clear(); resolve({code, signal});
  }));
  child.stdout.on('data', chunk => {stdout = (stdout + chunk).slice(-8192);});
  child.stderr.on('data', chunk => {stderr = (stderr + chunk).slice(-8192);});
  child.on('message', message => {
    if (message?.schema_version !== schema) return;
    if (['ready', 'fatal'].includes(message.kind)) {ready = message; bootResolve(message);}
    if (message.kind === 'response') {
      pending.get(message.request_key)?.resolve(message.result);
      pending.delete(message.request_key);
    }
  });
  const command = (command, extra = {}) => {
    const request_key = `recovery-${++key}`;
    const promise = new Promise((resolve, reject) => {
      pending.set(request_key, {resolve, reject});
      child.send({schema_version: schema, request_key, command, ...extra}, error => {
        if (error) {pending.delete(request_key); reject(error);}
      });
    });
    return bounded(promise, 120_000, `${command} timed out: ${stderr}`)
      .finally(() => pending.delete(request_key));
  };
  return {child, command, closed, diagnostics: () => `${stdout}\n${stderr}`,
    ready: () => bounded(boot, 240_000, 'Native Host boot timed out'),
    async login() {
      assert.equal(ready?.kind, 'ready', ready?.reason_code ?? stderr);
      const published = stdout.match(/dsh web: (http:\/\/[^\s]+)/u)?.[1];
      assert.ok(published, 'Native Host must publish its real loopback Web endpoint');
      const url = new URL(published);
      const cookie = (await fetch(url, {redirect: 'manual'})).headers.get('set-cookie')?.split(';', 1)[0];
      assert.ok(cookie, 'Native Web authentication must succeed');
      return async (surface, method, request, expectedRefusal = false) => {
        const response = await fetch(new URL(`/api/${surface}/${method}`, url), {
          method: 'POST', headers: {'content-type': 'application/json', cookie, origin: url.origin},
          body: JSON.stringify({type: 'client-request', rpcId: `recovery-web-${++key}`,
            method: `${surface}/${method}`, payload: {args: {request}}}),
        });
        assert.equal(response.status, 200);
        const body = await response.json();
        if (expectedRefusal) {
          assert.equal(body.result?.ok, false, 'Unselected semantic interpretation must not invent a transition');
          assert.equal(body.result.error?.message, 'dsh-web.gateway-preparation-denied');
          return body.result;
        }
        assert.equal(body.result?.ok, true, `${JSON.stringify(body.result)}; native diagnostic: ${stderr}`);
        if (surface === 'messageFeedback') {
          assert.equal(body.result.value?.ok, true, JSON.stringify(body.result.value));
          return body.result.value.value;
        }
        return body.result.value;
      };
    },
    async stop() {
      if (child.exitCode === null && child.signalCode === null) {
        if (ready?.kind === 'ready') assert.deepEqual(await command('dispose'), {disposed: true});
        else child.kill('SIGTERM');
      }
      await bounded(closed, 30_000, 'Native Host shutdown did not finish');
    },
  };
}

async function repair(mode, configuration) {
  const child = spawn(process.execPath, [repairProcess, mode], {stdio: ['pipe', 'pipe', 'pipe']});
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => {stdout += chunk;});
  child.stderr.on('data', chunk => {stderr += chunk;});
  const exited = new Promise((resolve, reject) => {
    child.once('error', reject); child.once('exit', (code, signal) => resolve({code, signal}));
  });
  child.stdin.end(JSON.stringify(configuration));
  let status;
  try {status = await bounded(exited, 30_000, 'Independent repair process timed out');}
  catch (error) {child.kill('SIGTERM'); await exited; throw error;}
  assert.equal(status.code, 0, stderr);
  return JSON.parse(stdout);
}

async function nativeBytes(root) {
  const files = {};
  async function walk(path, prefix = '') {
    for (const row of await readdir(path, {withFileTypes: true})) {
      const name = `${prefix}${row.name}`;
      if (row.isDirectory()) await walk(join(path, row.name), `${name}/`);
      else if (row.isFile()) files[name] = hash(await readFile(join(path, row.name)));
      else assert.fail('Disposable native persistence unexpectedly contains a link');
    }
  }
  await walk(root); return files;
}

async function settled(host, sessionId, expectedTurns, bodies) {
  const deadline = Date.now() + 30_000;
  let state;
  while (Date.now() < deadline) {
    state = await host.command('session-state', {session_id: sessionId});
    if (state.turn_end_count === expectedTurns && state.model_entry_observations.length === bodies.length) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(state.turn_end_count, expectedTurns, host.diagnostics());
  assert.deepEqual(state.native_turn_failure_codes, []);
  return state;
}

test('native full-plan feedback source gap repairs independently, resumes only after release, and preserves review/retraction',
  {timeout: 540_000}, async t => {
    const home = await mkdtemp(join(tmpdir(), 'are-native-feedback-recovery-'));
    let plan;
    const bodies = [], hosts = [];
    const mock = createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      bodies.push(body);
      response.writeHead(200, {'content-type': 'text/event-stream'});
      const result = {id: 'are-native-recovery', object: 'chat.completion.chunk', model: body.model,
        choices: [{index: 0, delta: {role: 'assistant', content: 'native recovery answer'}, finish_reason: 'stop'}]};
      response.end(`data: ${JSON.stringify(result)}\n\ndata: [DONE]\n\n`);
    });
    let original;
    try {
      plan = fullHostPlanFixture(home);
      await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
      const env = {...process.env, DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1', NO_COLOR: '1',
        ARE_DSH_USE_JOURNAL_WORKER: '1', ARE_DSH_TEST_LEARNING_MODE: 'apply-scoped',
        ARE_DSH_TEST_GATEWAY_FILENAME: 'are-web-gateway.jsonl', ARE_DSH_HOST_MANIFEST: manifest,
        ARE_DSH_TEST_PLAN_SELECTION: JSON.stringify(plan.descriptor),
        ARE_DSH_MOCK_BASE_URL: `http://127.0.0.1:${mock.address().port}/v1`,
        ARE_DSH_MOCK_API_KEY: 'disposable-loopback-only'};
      const host = startHost(env); hosts.push(host);
      const ready = await host.ready(); assert.equal(ready.kind, 'ready', host.diagnostics());
      const rpc = await host.login();
      const sessionId = (await rpc('session', 'create', {workspaceId: ready.workspace_id})).sessionId;
      await rpc('session', 'prompt', {sessionId, requestId: 'recovery-original', mode: 'queue',
        content: [{type: 'text', text: 'explain ARE routing architecture'}]});
      const first = await settled(host, sessionId, 1, bodies);
      assert.equal(bodies.length, 1);
      const firstContext = assertOwnedModelContexts(first, bodies)[0].context;
      assert.equal(firstContext.objective.plan_context.feature_obligations.length, 30);
      const snapshot = await host.command('follow-snapshot', {session_id: sessionId});
      const answer = snapshot.records.find(row => row.type === 'event' && row.event.type === 'assistant/message').event;
      const put = await rpc('messageFeedback', 'put', {sessionId, messageId: answer.data.message.id,
        rating: 'negative', note: 'Avoid jargon', ifVersion: null});
      assert.ok(put.version);
      assert.equal((await host.command('learning-summary', {session_id: sessionId})).pending_feedback_count, 1);
      assert.equal((await host.command('dispose-agent', {session_id: sessionId})).binding_status, 'draining');
      assert.equal((await host.command('release-agent', {session_id: sessionId})).binding_status, 'released');
      assert.equal((await host.command('inspect-release-cursor', {session_id: sessionId})).matched, true);
      await host.stop();

      const gatewayPath = join(home, 'are-web-gateway.jsonl');
      const path = `${gatewayPath}.objectives.jsonl`;
      original = await readFile(path);
      const verified = verifyReasoningStateLog(path); assert.equal(verified.ok, true);
      const records = verified.value.records;
      const index = records.findIndex(row => row.record_kind === 'reasoning-state-event'
        && row.value.event_kind === 'dsh-learning-feedback-source');
      assert.ok(index >= 0);
      assert.equal(records[index + 1].record_kind, 'reasoning-state-epoch');
      assert.equal(records[index + 2].record_kind, 'reasoning-state-checkpoint');
      const source = records[index].value.content;
      const episode = records.find(row => row.record_kind === 'reasoning-state-event'
        && row.value.event_kind === 'dsh-learning-terminal-attribution').value.content;
      assert.equal(source.message_id_digest, digestValue(answer.data.message.id));
      // Simulate the exact persisted crash boundary, retaining the COMPLETE
      // original journal separately. This is not a claim of a genuine hard crash.
      await copyFile(path, `${path}.complete-reference`);
      const prefix = Buffer.from(original.toString('utf8').split('\n').slice(0, index + 2).join('\n') + '\n');
      await writeFile(path, prefix, {mode: 0o600});
      const gateway = createFileGatewaySessionStore({path: gatewayPath});
      let binding;
      try {
        binding = createConversationBindingContract({verify_host_context: () => null, verify_release: () => null,
          initial_events: gateway.getSession('dsh:web-host-probe').conversation_binding_events}).get(first.binding.binding_id);
        assert.equal(binding.status, 'released');
      } finally {gateway.close();}
      const config = {home, workspace: home, preset_id: 'are-read-only', compression: 'zstd',
        learning_configuration: {enabled: true, product_ref: 'ARE', policy: {mode: 'apply-scoped'},
          participant_ref: source.participant_ref}, request: {home, session_id: sessionId,
          expected_source_digest: hash(prefix), native_event_seq: source.native_event_seq,
          expected_native_event_digest: source.native_event_digest,
          owned_binding: {consumer_id: 'dsh:web-host-probe', binding_id: binding.binding_id,
            generation: binding.generation, writer_ref: binding.writer_ref}}};
      const beforeGateway = await readFile(gatewayPath);
      const beforeNative = await nativeBytes(join(home, 'sessions'));
      const refused = startHost(env); hosts.push(refused);
      assert.notEqual((await refused.ready()).kind, 'ready', 'Ordinary native startup must refuse the gap');
      await refused.stop();
      assert.match(refused.diagnostics(), /objective-recovery-failed|uncheckpointed/u);
      assert.deepEqual(await readFile(path), prefix);
      assert.equal(bodies.length, 1);

      const repaired = await repair('recover', config);
      assert.equal(repaired.ok, true, JSON.stringify(repaired));
      assert.equal(repaired.disposition, 'source-and-projection-retained');
      assert.equal(repaired.pending_feedback_count, 1);
      assert.equal(repaired.retained_lesson_count, 0);
      assert.equal(repaired.native_resume_admitted, false);
      assert.equal(repaired.model_requests_dispatched, 0);
      const repairedBytes = await readFile(path);
      assert.deepEqual(repairedBytes.subarray(0, prefix.length), prefix);
      const retry = await repair('recover', config);
      assert.equal(retry.ok, true, JSON.stringify(retry));
      assert.equal(retry.disposition, 'already-projected');
      assert.notEqual(repaired.process_id, retry.process_id);
      assert.deepEqual(await readFile(path), repairedBytes);
      assert.deepEqual(await readFile(gatewayPath), beforeGateway);
      assert.deepEqual(await nativeBytes(join(home, 'sessions')), beforeNative);
      assert.deepEqual(await readFile(`${path}.complete-reference`), original);
      assert.equal(bodies.length, 1, 'Independent source repair must not dispatch a model');

      const resumedHost = startHost(env); hosts.push(resumedHost);
      assert.equal((await resumedHost.ready()).kind, 'ready', resumedHost.diagnostics());
      const resumed = await resumedHost.command('resume-agent', {session_id: sessionId});
      assert.equal(resumed.binding?.status, 'active', JSON.stringify(resumed));
      assert.equal(bodies.length, 1, 'Native reacquisition is not old-prompt replay');
      const resumedRpc = await resumedHost.login();
      const summary = await resumedHost.command('learning-summary', {session_id: sessionId});
      assert.equal(summary.pending_feedback_count, 1);
      assert.equal(summary.retained_lesson_count, 0);
      const review = {native_event_digest: source.native_event_digest, text: 'Avoid jargon',
        episode_ref: episode.request_ref, quote: 'Avoid jargon', instruction: 'Avoid jargon',
        retention_scope: 'current-interaction'};
      assert.equal((await resumedHost.command('review-learning-feedback', {session_id: sessionId, review})).ok, true);
      // This profile has no general semantic interpreter. Preserve the initially
      // failing wording as a native no-dispatch negative, not a silent fallback.
      await resumedRpc('session', 'prompt', {sessionId, requestId: 'recovery-unresolved-continuation', mode: 'queue',
        content: [{type: 'text', text: 'continue the explanation'}]}, true);
      const held = await resumedHost.command('session-state', {session_id: sessionId});
      assert.equal(held.user_message_count, 1);
      assert.equal(held.model_entry_observations.length, 1);
      assert.equal(bodies.length, 1);
      await resumedRpc('session', 'prompt', {sessionId, requestId: 'recovery-new-continuation', mode: 'queue',
        content: [{type: 'text', text: 'continue'}]});
      const second = await settled(resumedHost, sessionId, 2, bodies);
      assert.equal(bodies.length, 2);
      const joined = assertOwnedModelContexts(second, bodies);
      assert.deepEqual(joined[1].context.objective.plan_context, firstContext.objective.plan_context);
      assert.equal(joined[1].context.objective.learning_context.view.items[0].instruction, 'Avoid jargon');
      assert.equal(joined[1].preparation.objective_checkpoint.plan_progress.obligation_count, 30);
      await resumedRpc('messageFeedback', 'delete', {sessionId, messageId: answer.data.message.id, ifVersion: put.version});
      await resumedRpc('session', 'prompt', {sessionId, requestId: 'recovery-unresolved-after-retraction', mode: 'queue',
        content: [{type: 'text', text: 'continue after the correction was withdrawn'}]}, true);
      assert.equal(bodies.length, 2);
      await resumedRpc('session', 'prompt', {sessionId, requestId: 'recovery-after-retraction', mode: 'queue',
        content: [{type: 'text', text: 'continue'}]});
      const third = await settled(resumedHost, sessionId, 3, bodies);
      assert.equal(bodies.length, 3);
      const finalContext = assertOwnedModelContexts(third, bodies).at(-1).context;
      assert.equal(finalContext.objective.learning_context.view.items.length, 0);
      assert.equal(finalContext.objective.plan_context.feature_obligations.length, 30);
      const finalSummary = await resumedHost.command('learning-summary', {session_id: sessionId});
      assert.equal(finalSummary.pending_feedback_count, 0);
      assert.equal(finalSummary.retained_lesson_count, 1, 'Retraction preserves the historical lesson');
      assert.equal(finalSummary.disabled_lesson_count, 1, 'The retained lesson is explicitly disabled for future reuse');
      assert.equal(finalSummary.dispatched_application_count, 1);
      assert.equal(finalSummary.evaluated_application_count, 1);

      // Deliberately omit the owning release handshake. A clean process stop is
      // NOT equivalent to durable conversation release, even after source repair.
      await resumedHost.stop();
      const beforeUnreleased = await readFile(gatewayPath);
      const finalGateway = createFileGatewaySessionStore({path: gatewayPath});
      try {
        const chain = createConversationBindingContract({verify_host_context: () => null, verify_release: () => null,
          initial_events: finalGateway.getSession('dsh:web-host-probe').conversation_binding_events});
        const current = chain.get(resumed.binding.binding_id);
        assert.equal(current.generation, binding.generation + 1);
        assert.equal(current.status, 'active', 'Process shutdown must not fabricate owning release');
      } finally {finalGateway.close();}
      const blocked = startHost(env); hosts.push(blocked);
      const blockedBoot = await blocked.ready();
      assert.equal(blockedBoot.kind, 'fatal', JSON.stringify(blockedBoot));
      assert.match(blockedBoot.reason_code, /prior-writer-unreconciled/u);
      await blocked.stop();
      assert.deepEqual(await readFile(gatewayPath), beforeUnreleased);
      assert.equal(bodies.length, 3);
      t.diagnostic('Actual Host/native feedback, simulated exact checkpoint gap with complete reference preserved, independent idempotent repair, released generation+1 resume, full30 reviewed reuse/retraction/non-reuse, unselected semantic wording no-dispatch and unreleased-writer refusal qualified. General semantic interpretation and genuine consumed-request crash recovery remain open.');
    } finally {
      for (const host of hosts.reverse()) await host.stop();
      mock.closeAllConnections();
      await new Promise(resolve => mock.close(resolve));
      // Only the unique disposable home allocated by this test is removed.
      await rm(home, {recursive: true, force: true});
    }
  });
