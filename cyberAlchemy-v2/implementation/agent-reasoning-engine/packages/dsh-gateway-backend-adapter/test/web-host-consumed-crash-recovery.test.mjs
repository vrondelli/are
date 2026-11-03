import assert from 'node:assert/strict';
import {fork, spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {nativeTest as test, deferNativeDshModule} from './fixtures/native-test-policy.mjs';
import {fileURLToPath} from 'node:url';
import {fullHostPlanFixture} from './fixtures/host-plan-selection.mjs';
import {assertOwnedModelContexts, assertLatestOwnedQueueEdit} from './fixtures/owned-model-context.mjs';

const probe = fileURLToPath(new URL('./fixtures/web-host-owned-graph-probe.mjs', import.meta.url));
const helper = fileURLToPath(new URL('./fixtures/consumed-recovery-process.mjs', import.meta.url));
const manifest = fileURLToPath(new URL('../config/dsh-web-are-host-owned-canary-graph-manifest.v1.json', import.meta.url));
const schema = 'are.dsh-host-owned-graph-probe/v1';
function bounded(promise, ms, label) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {timer = setTimeout(() => reject(new Error(label)), ms);})])
    .finally(() => clearTimeout(timer));
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function host(env) {
  const child = fork(probe, [], {execArgv: [], stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env});
  const replies = new Map(); let serial = 0, log = '', bootResolve, pauseResolve;
  const boot = new Promise(resolve => {bootResolve = resolve;});
  const paused = new Promise(resolve => {pauseResolve = resolve;});
  const closed = new Promise(resolve => child.once('exit', (code, signal) => {
    bootResolve({kind: 'exited', code, signal});
    pauseResolve({kind: 'exited', code, signal});
    for (const reply of replies.values()) reply.reject(new Error(`Native Host exited: ${log}`));
    replies.clear(); resolve({code, signal});
  }));
  for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => {log = (log + bytes).slice(-16384);});
  child.on('message', message => {
    if (message?.schema_version !== schema) return;
    if (['ready', 'fatal'].includes(message.kind)) bootResolve(message);
    if (message.kind === 'terminal-retention-paused') pauseResolve(message);
    if (message.kind === 'response') {replies.get(message.request_key)?.resolve(message.result); replies.delete(message.request_key);}
  });
  const command = (command, extra = {}) => {
    const request_key = `crash-${++serial}`;
    const response = new Promise((resolve, reject) => {
      replies.set(request_key, {resolve, reject});
      child.send({schema_version: schema, request_key, command, ...extra}, error => {
        if (error) {replies.delete(request_key); reject(error);}
      });
    });
    return bounded(response, 120000, `${command} timed out`).finally(() => replies.delete(request_key));
  };
  return {child, command, closed, log: () => log, ready: () => bounded(boot, 240000, 'Host startup timed out'),
    terminalPaused: () => bounded(paused, 30000, 'Terminal retention did not pause'),
    async rpc() {
      const url = new URL(log.match(/dsh web: (http:\/\/[^\s]+)/u)?.[1]);
      const cookie = (await fetch(url, {redirect: 'manual'})).headers.get('set-cookie')?.split(';', 1)[0];
      assert.ok(cookie);
      return async (method, request, expectLostAck = false) => {
        const response = await fetch(new URL(`/api/session/${method}`, url), {method: 'POST',
          headers: {'content-type': 'application/json', cookie, origin: url.origin},
          body: JSON.stringify({type: 'client-request', rpcId: `web-crash-${++serial}`,
            method: `session/${method}`, payload: {args: {request}}})});
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.equal(body.result?.ok, !expectLostAck, JSON.stringify(body.result));
        if (expectLostAck) assert.match(body.result.error.message, expectLostAck === 'queue'
          ? /dsh-web.fixture-queue-ack-lost/u : expectLostAck === 'queue-receipt'
            ? /dsh-web.fixture-queue-receipt-lost/u : /dsh-web.fixture-ack-lost/u);
        return body.result.value;
      };
    },
    async stop() {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      await bounded(closed, 30000, 'Host did not exit');
    },
    async crash() {
      assert.equal(child.exitCode, null); assert.equal(child.signalCode, null);
      assert.equal(child.kill('SIGKILL'), true);
      assert.equal((await bounded(closed, 30000, 'Host crash did not terminate')).signal, 'SIGKILL');
    },
  };
}
async function run(mode, config) {
  const child = spawn(process.execPath, [helper, mode], {stdio: ['pipe', 'pipe', 'pipe']});
  let stdout = '', stderr = '';
  child.stdout.on('data', bytes => {stdout += bytes; assert.ok(stdout.length <= 65536);});
  child.stderr.on('data', bytes => {stderr = (stderr + bytes).slice(-8192);});
  const closed = new Promise((resolve, reject) => {child.once('error', reject); child.once('exit', (code, signal) => resolve({code, signal}));});
  child.stdin.end(JSON.stringify(config));
  let result;
  try {result = await bounded(closed, 30000, `${mode} timed out`);}
  catch (error) {child.kill('SIGTERM'); await closed; throw error;}
  assert.equal(result.code, 0, stderr); return JSON.parse(stdout);
}
async function nativeHashes(root) {
  const files = {};
  async function walk(path, prefix = '') {
    for (const entry of await readdir(path, {withFileTypes: true})) {
      const name = `${prefix}${entry.name}`;
      if (entry.isDirectory()) await walk(join(path, entry.name), `${name}/`);
      else {assert.ok(entry.isFile()); files[name] = createHash('sha256').update(await readFile(join(path, entry.name))).digest('hex');}
    }
  }
  await walk(root); return files;
}

for (const phase of [false, true, 'before-terminal', 'before-outcome', 'learning-before-terminal',
  'queue-edit', 'queue-remove', 'queue-edit-incomplete', 'queue-remove-incomplete',
  'queue-remove-no-receipt', 'queue-remove-no-receipt-direct',
  'queue-remove-no-receipt-incomplete', 'queue-edit-no-receipt-incomplete']) test(`actual lost-ACK Host SIGKILL ${String(phase)}`,
  {timeout: 540000}, async t => {
    const completed = phase !== false && !(typeof phase === 'string' && phase.endsWith('-incomplete'));
    const learningNegative = phase === 'learning-before-terminal';
    const queueMutation = typeof phase === 'string' && phase.startsWith('queue-');
    const missingReceipt = queueMutation && phase.includes('-no-receipt');
    const mutationKind = queueMutation ? phase.split('-')[1] : null;
    const completedTurns = mutationKind === 'edit' ? 2 : 1;
    const beforeCrashRequests = completed && mutationKind === 'edit' ? 2 : 1;
    const pausePoint = typeof phase === 'string' ? learningNegative || queueMutation
      ? completed ? 'before-terminal' : null : phase : null;
    const canRecover = completed && !learningNegative;
    const home = await mkdtemp(join(tmpdir(), 'are-native-consumed-crash-'));
    const hosts = [], bodies = [], heldResponses = [];
    let releaseAnswer, mutationRequest;
    const answerAllowed = new Promise(resolve => {releaseAnswer = resolve;});
    const mock = createServer(async (request, response) => {
      const parts = []; for await (const part of request) parts.push(part);
      const body = JSON.parse(Buffer.concat(parts).toString('utf8')); bodies.push(body); heldResponses.push(response);
      await answerAllowed;
      if (response.destroyed) return;
      response.writeHead(200, {'content-type': 'text/event-stream'});
      response.end(`data: ${JSON.stringify({id: 'crash-proof', object: 'chat.completion.chunk', model: body.model,
        choices: [{index: 0, delta: {role: 'assistant', content: 'Actual completed answer'}, finish_reason: 'stop'}]})}\n\ndata: [DONE]\n\n`);
    });
    try {
      const plan = fullHostPlanFixture(home);
      await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
      const env = {...process.env, DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1', NO_COLOR: '1',
        ARE_DSH_USE_JOURNAL_WORKER: '1', ARE_DSH_TEST_GATEWAY_FILENAME: 'are-web-gateway.jsonl',
        ARE_DSH_DROP_PROMPT_ACK: queueMutation ? '0' : '1', ARE_DSH_HOST_MANIFEST: manifest,
        ARE_DSH_TEST_PLAN_SELECTION: JSON.stringify(plan.descriptor),
        ...(pausePoint ? {ARE_DSH_TEST_TERMINAL_RETENTION_PAUSE: pausePoint} : {}),
        ...(learningNegative ? {ARE_DSH_TEST_LEARNING_MODE: 'observe'} : {}),
        ...(queueMutation ? {[missingReceipt ? 'ARE_DSH_TEST_DROP_QUEUE_OBSERVATION' : 'ARE_DSH_TEST_DROP_QUEUE_OUTCOME']: '1'} : {}),
        ARE_DSH_MOCK_BASE_URL: `http://127.0.0.1:${mock.address().port}/v1`, ARE_DSH_MOCK_API_KEY: 'disposable-loopback-only'};
      const first = host(env); hosts.push(first);
      const ready = await first.ready(); assert.equal(ready.kind, 'ready', first.log());
      const rpc = await first.rpc();
      const sessionId = (await rpc('create', {workspaceId: ready.workspace_id})).sessionId;
      await rpc('prompt', {sessionId, requestId: 'actual-crash-request', mode: 'queue',
        content: [{type: 'text', text: 'explain ARE routing architecture'}]}, !queueMutation);
      const deadline = Date.now() + 30000;
      while (bodies.length === 0 && Date.now() < deadline) await delay(50);
      assert.equal(bodies.length, 1);
      let state = await first.command('session-state', {session_id: sessionId});
      assert.equal(state.prompt_requests[0].status, queueMutation ? 'complete' : 'outcome-unknown');
      assert.equal(state.user_message_count > 0, true);
      assert.equal(assertOwnedModelContexts(state, bodies)[0].context.objective.plan_context.feature_obligations.length, 30);
      assert.equal(state.turn_end_count, 0);
      if (queueMutation) {
        await rpc('prompt', {sessionId, requestId: 'queued-crash-request', mode: 'queue',
          content: [{type: 'text', text: 'New task: explain ARE adapters'}]});
        const queued = await first.command('session-state', {session_id: sessionId});
        assert.equal(queued.pending_queue_item_ids.length, 1);
        await rpc('updateQueue', {sessionId, itemId: queued.pending_queue_item_ids[0],
          action: mutationKind === 'edit' ? {kind: 'edit', content: [{type: 'text', text: 'New task: explain ARE runtime architecture'}]}
            : {kind: 'remove'}}, missingReceipt ? 'queue-receipt' : 'queue');
        const mutated = await first.command('session-state', {session_id: sessionId});
        mutationRequest = mutated[mutationKind === 'edit' ? 'queue_edit_requests' : 'queue_remove_requests'][0];
        assert.equal(mutationRequest.status, 'outcome-unknown');
        assert.equal(mutated.pending_queue_item_ids.length, mutationKind === 'edit' ? 1 : 0);
        assert.equal(mutated[mutationKind === 'edit' ? 'queue_edit_observations' : 'queue_remove_observations'].length,
          missingReceipt ? 0 : 1);
        assert.equal(bodies.length, 1, 'Queued mutation must not bypass the held first turn');
      }
      assert.equal((await first.command('flush-native-for-crash', {session_id: sessionId})).durable, true);
      const configuration = {home, workspace: home, preset_id: 'are-read-only', session_id: sessionId};
      const liveChallenge = await run('challenge', configuration);
      assert.equal(liveChallenge.native_write_acquired, false);
      assert.equal(liveChallenge.error_type, 'SessionAlreadyOwnedError');
      if (completed) {
        releaseAnswer();
        if (pausePoint) {
          const paused = await first.terminalPaused();
          assert.equal(paused.kind, 'terminal-retention-paused', first.log());
          assert.equal(paused.point, pausePoint); assert.equal(paused.session_id, sessionId);
          // session-state waits for terminal tasks; this command deliberately
          // inspects the actual paused barrier without waiting on itself.
          let stateAtCrash;
          const terminalDeadline = Date.now() + 30000;
          do {
            stateAtCrash = await first.command('paused-terminal-state', {session_id: sessionId});
            if (stateAtCrash.native_terminal_count === completedTurns) break;
            await delay(50);
          } while (Date.now() < terminalDeadline);
          assert.equal(stateAtCrash.native_terminal_count, completedTurns);
          assert.ok(stateAtCrash.native_answer_count > 0);
          assert.equal(stateAtCrash.gateway_terminal_count, pausePoint === 'before-outcome' ? 1 : 0);
          // The store is key-sorted, not insertion ordered. Exact mutation
          // identity/status is checked from the independent post-crash reader.
          assert.deepEqual(stateAtCrash.request_statuses.toSorted(), queueMutation
            ? ['complete', 'complete', 'outcome-unknown'] : ['outcome-unknown']);
        } else {
          while (Date.now() < deadline + 30000) {
            state = await first.command('session-state', {session_id: sessionId});
            if (state.turn_end_count === 1 && state.terminal_observations.length === 1) break;
            await delay(50);
          }
          assert.equal(state.turn_end_count, 1, first.log());
          assert.equal(state.prompt_requests[0].status, 'complete');
        }
      }
      await first.crash();
      // Gateway child handles disconnect and exits; wait for its real locks to
      // disappear. Do not break a live marker or restart on a polling timeout.
      const lockPath = join(home, 'are-web-gateway.jsonl.objectives.jsonl.writer.lock');
      const lockDeadline = Date.now() + 30000;
      while (Date.now() < lockDeadline) {
        try {await readFile(lockPath); await delay(50);} catch (error) {if (error.code === 'ENOENT') break; throw error;}
      }
      await assert.rejects(readFile(lockPath), {code: 'ENOENT'});
      const snapshot = await run('snapshot', configuration);
      assert.equal(snapshot.binding_status, 'active');
      assert.equal(snapshot.native_user_count, completed && queueMutation && mutationKind === 'edit' ? 2 : 1);
      if (mutationRequest) {
        const keyDigest = createHash('sha256').update(JSON.stringify(mutationRequest.request_key)).digest('hex');
        assert.deepEqual(snapshot.request_states.filter(row => row.request_key_digest === keyDigest), [{
          method: mutationRequest.method, status: 'outcome-unknown', request_key_digest: keyDigest,
          request_digest: mutationRequest.binding_digest}]);
        assert.ok(snapshot.request_states.filter(row => row.request_key_digest !== keyDigest)
          .every(row => row.method === 'dsh/web-prompt' && row.status === 'complete'));
      }
      // The pinned native loop does not emit a model/request row. Actual
      // provider bytes plus the bound model-entry observation prove dispatch.
      assert.equal(snapshot.native_model_count, 0);
      assert.equal(snapshot.native_terminal_count, completed ? completedTurns : 0);
      assert.equal(snapshot.gateway_terminal_count, phase === true || pausePoint === 'before-outcome' ? 1 : 0);
      assert.equal(snapshot.gateway_mutation_count, queueMutation && !missingReceipt ? 1 : 0);
      let request = snapshot.request;
      const beforeNative = await nativeHashes(join(home, 'sessions'));
      const beforeGateway = await readFile(join(home, 'are-web-gateway.jsonl'));
      const beforeObjective = await readFile(join(home, 'are-web-gateway.jsonl.objectives.jsonl'));
      for (const fault of ['history', 'gateway', 'generation', 'extra']) {
        const bad = structuredClone(request);
        if (fault === 'history') bad.expected_native_history_digest = 'a'.repeat(64);
        if (fault === 'gateway') bad.expected_gateway_head_digest = 'a'.repeat(64);
        if (fault === 'generation') bad.owned_binding.generation++;
        if (fault === 'extra') bad.allow_replay = true;
        assert.equal((await run('recover', {...configuration, request: bad})).ok, false, fault);
        assert.deepEqual(await readFile(join(home, 'are-web-gateway.jsonl')), beforeGateway);
        assert.deepEqual(await nativeHashes(join(home, 'sessions')), beforeNative);
      }
      if (phase === 'before-terminal') {
        const interrupted = await run('recover', {...configuration, request, fail_after_terminal: true});
        assert.equal(interrupted.ok, false); assert.equal(interrupted.disposition, 'outcome-unknown');
        assert.deepEqual(interrupted.reason_codes, ['dsh-consumed-recovery.fixture-after-terminal-recovery']);
        const partial = await run('snapshot', configuration);
        assert.equal(partial.binding_status, 'active'); assert.equal(partial.gateway_terminal_count, 1);
        assert.deepEqual(partial.request_statuses, ['outcome-unknown']);
        const partialGateway = await readFile(join(home, 'are-web-gateway.jsonl'));
        assert.ok(partialGateway.length > beforeGateway.length);
        assert.deepEqual(partialGateway.subarray(0, beforeGateway.length), beforeGateway);
        assert.deepEqual(await nativeHashes(join(home, 'sessions')), beforeNative);
        assert.deepEqual(await readFile(join(home, 'are-web-gateway.jsonl.objectives.jsonl')), beforeObjective);
        assert.equal(bodies.length, 1);
        request = partial.request;
      }
      if (missingReceipt && canRecover && phase === 'queue-remove-no-receipt') {
        const interrupted = await run('recover', {...configuration, request, fail_after_mutation: true});
        assert.equal(interrupted.ok, false); assert.equal(interrupted.disposition, 'outcome-unknown');
        assert.deepEqual(interrupted.reason_codes, ['dsh-consumed-recovery.fixture-after-mutation-recovery']);
        const partial = await run('snapshot', configuration);
        assert.equal(partial.binding_status, 'active'); assert.equal(partial.gateway_mutation_count, 1);
        assert.equal(partial.gateway_terminal_count, 0);
        assert.deepEqual(partial.request_statuses.toSorted(), ['complete', 'complete', 'outcome-unknown']);
        const partialGateway = await readFile(join(home, 'are-web-gateway.jsonl'));
        assert.ok(partialGateway.length > beforeGateway.length);
        assert.deepEqual(partialGateway.subarray(0, beforeGateway.length), beforeGateway);
        assert.deepEqual(await nativeHashes(join(home, 'sessions')), beforeNative);
        assert.deepEqual(await readFile(join(home, 'are-web-gateway.jsonl.objectives.jsonl')), beforeObjective);
        assert.equal(bodies.length, beforeCrashRequests);
        request = partial.request;
      }
      const recovered = await run('recover', {...configuration, request});
      assert.equal(recovered.ok, canRecover, JSON.stringify(recovered));
      assert.equal(recovered.disposition, canRecover ? 'released' : learningNegative ? 'held' : 'outcome-unknown');
      assert.equal(recovered.terminal_receipts_retained, canRecover && queueMutation ? completedTurns : 0);
      assert.equal(recovered.mutation_receipts_retained, phase === 'queue-remove-no-receipt-direct' ? 1 : 0,
        'Retained or independently repaired receipts must not be duplicated; pending work cannot authorize writes');
      assert.equal(recovered.outcomes_reconciled, canRecover && pausePoint ? 1 : 0);
      assert.equal(recovered.matched_mutation_count, canRecover && queueMutation ? 1 : 0);
      assert.equal(recovered.native_resume_admitted, false); assert.equal(recovered.model_requests_dispatched, 0);
      assert.deepEqual(await nativeHashes(join(home, 'sessions')), beforeNative);
      assert.deepEqual(await readFile(join(home, 'are-web-gateway.jsonl.objectives.jsonl')), beforeObjective);
      assert.equal(bodies.length, beforeCrashRequests);
      if (!canRecover) {
        if (learningNegative) assert.deepEqual(recovered.reason_codes, ['dsh-consumed-recovery.learning-profile-unqualified']);
        else assert.equal(recovered.pending_request_count, queueMutation && mutationKind === 'edit' ? 2 : 1);
        assert.deepEqual(await readFile(join(home, 'are-web-gateway.jsonl')), beforeGateway);
        const fresh = host(env); hosts.push(fresh);
        const refused = await fresh.ready();
        assert.equal(refused.kind, 'fatal', fresh.log());
        assert.match(refused.reason_code, /(?:^|: )dsh-web\.prior-writer-unreconciled$/u);
        assert.deepEqual(await readFile(join(home, 'are-web-gateway.jsonl')), beforeGateway);
        assert.deepEqual(await nativeHashes(join(home, 'sessions')), beforeNative);
        assert.equal(bodies.length, 1);
      } else {
        assert.equal(recovered.matched_request_count, queueMutation ? 2 : 1);
        const released = await run('snapshot', configuration);
        assert.equal(released.binding_status, 'released');
        assert.equal(released.gateway_terminal_count, completedTurns, 'Recovery must not duplicate terminal receipts');
        assert.equal(released.gateway_mutation_count, queueMutation ? 1 : 0);
        assert.deepEqual(released.request_statuses, queueMutation ? ['complete', 'complete', 'complete'] : ['complete']);
        const afterGateway = await readFile(join(home, 'are-web-gateway.jsonl'));
        const retry = await run('recover', {...configuration, request: released.request});
        assert.equal(retry.disposition, 'already-released');
        assert.deepEqual(await readFile(join(home, 'are-web-gateway.jsonl')), afterGateway);
        const freshEnv = {...env, ARE_DSH_DROP_PROMPT_ACK: '0'};
        delete freshEnv.ARE_DSH_TEST_TERMINAL_RETENTION_PAUSE;
        delete freshEnv.ARE_DSH_TEST_DROP_QUEUE_OUTCOME;
        delete freshEnv.ARE_DSH_TEST_DROP_QUEUE_OBSERVATION;
        const fresh = host(freshEnv); hosts.push(fresh);
        assert.equal((await fresh.ready()).kind, 'ready', fresh.log());
        const resumed = await fresh.command('resume-agent', {session_id: sessionId});
        assert.equal(resumed.resumed?.sessionId, sessionId, JSON.stringify(resumed));
        assert.equal(resumed.binding?.status, 'active');
        assert.equal(resumed.resumed.generation, request.owned_binding.generation + 1);
        assert.equal(bodies.length, beforeCrashRequests, 'Normal resume must not replay accepted work');
        const nextRpc = await fresh.rpc();
        await nextRpc('prompt', {sessionId, requestId: 'new-explicit-continuation', mode: 'queue',
          content: [{type: 'text', text: 'continue'}]});
        const nextDeadline = Date.now() + 30000;
        while (Date.now() < nextDeadline) {
          state = await fresh.command('session-state', {session_id: sessionId});
          if (state.turn_end_count === completedTurns + 1 && state.terminal_observations.length === completedTurns + 1) break;
          await delay(50);
        }
        assert.equal(state.turn_end_count, completedTurns + 1, fresh.log());
        assert.equal(bodies.length, beforeCrashRequests + 1);
        assert.deepEqual(state.native_turn_failure_codes, []);
        const witnessed = assertOwnedModelContexts(state, bodies);
        for (const row of witnessed) {
          assert.equal(row.context.objective.plan_context.feature_obligations.length, 30);
          assert.equal(row.context.objective.requirement_snapshot.requirements.length, 30);
          assert.deepEqual(row.context.objective.plan_context.unresolved_decisions, plan.selection.unresolved_decisions);
        }
        if (mutationKind === 'edit') {
          const edit = assertLatestOwnedQueueEdit(state, witnessed[1].entry);
          assert.equal(edit.content_digest, createHash('sha256').update(JSON.stringify([
            {type: 'text', text: 'New task: explain ARE runtime architecture'}])).digest('hex'));
        }
        assert.equal((await fresh.command('dispose-agent', {session_id: sessionId})).binding_status, 'draining');
        assert.equal((await fresh.command('release-agent', {session_id: sessionId})).binding_status, 'released');
      }
      t.diagnostic(`Real SIGKILL; provider requests ${bodies.length}; recovery PID ${recovered.process_id}; no native/objective recovery writes`);
    } finally {
      releaseAnswer();
      for (const response of heldResponses) response.destroy();
      for (const instance of hosts.reverse()) await instance.stop();
      mock.closeAllConnections(); await new Promise(resolve => mock.close(resolve));
      await rm(home, {recursive: true, force: true});
    }
  });
