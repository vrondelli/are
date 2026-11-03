import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdirSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {spawnCodexBackend} from '../src/backend.mjs';
import {verifyCodexBackendInitializeVersion} from '../src/host-backend-identity.mjs';
import {createCodexHostMethodPolicy} from '../src/host-method-policy.mjs';

const version = 'codex-cli 0.162.0-alpha.17.2';
const command = '/mnt/c/Users/vlad_/.codex/bin/wsl/d04c9d9044dd4815/codex';
const clientName = 'are_native_probe';
const waitBound = async (event, milliseconds) => {
  let timer;
  try { return await Promise.race([event, new Promise(resolve => {timer = setTimeout(() => resolve(false), milliseconds);})]); }
  finally {clearTimeout(timer);}
};

// The flag is a cost/effect guard, never user authorization. This file has no
// model-turn path and never imports other native/canary suites.
test('one disposable native successor initializes and creates/reads a thread without a model turn', {
  skip: process.env.ARE_CODEX_SUCCESSOR_NATIVE_NO_MODEL !== '1' ? 'Explicit no-model native opt-in required'
    : process.platform !== 'linux' ? 'The measured executable is Linux only' : false,
  timeout: 120000,
}, async () => {
  const home = mkdtempSync(join(tmpdir(), 'are-codex-no-model218-'));
  let child, closed = false, exit, wire = '', sequence = 0, stderrBytes = 0;
  const pending = new Map(), sent = [], notifications = [];
  const evidence = {schema_version: 'are.codex-successor-native-no-model/v1',
    observed_codex_version: version, initialized: false, thread_created: false,
    thread_readback: false, requested_model_turns: 0, inherited_credentials: false,
    native_gui: false, installation: false, are_activation: false,
    serving_graph_lock: 'not-established', installed_qualification: false,
    whole_product_qualified: false, authority_effect: 'none'};
  const failPending = error => {for (const row of pending.values()) row.reject(error); pending.clear();};
  const policy = createCodexHostMethodPolicy({observed_codex_version: version});
  const request = (method, params) => {
    assert.ok(['initialize', 'thread/start', 'thread/read'].includes(method), 'Only approved no-model methods');
    const message = {id: ++sequence, method, params};
    assert.equal(policy.gatewayClientMethodPosture(message).kind, 'admitted-host');
    assert.equal(policy.codexGatewayLifecycleParameterPosture(message).kind === 'rejected', false);
    sent.push(method);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {pending.delete(message.id); reject(new Error(`native-reply-timeout:${method}`));}, 20000);
      pending.set(message.id, {resolve: value => {clearTimeout(timer); resolve(value);},
        reject: error => {clearTimeout(timer); reject(error);}});
      child.stdin.write(JSON.stringify(message) + '\n');
    });
  };
  try {
    for (const name of ['user', 'codex', 'tmp', 'cache', 'config', 'data']) mkdirSync(join(home, name));
    // Whitelist rather than clone the parent environment: no API keys, auth
    // tokens, alternate provider URLs, ARE flags, Node hooks or real home.
    const env = {PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8',
      HOME: join(home, 'user'), CODEX_HOME: join(home, 'codex'), TMPDIR: join(home, 'tmp'),
      XDG_CACHE_HOME: join(home, 'cache'), XDG_CONFIG_HOME: join(home, 'config'), XDG_DATA_HOME: join(home, 'data')};
    child = spawnCodexBackend({command, expected_codex_version: version}, (executable, args, options) =>
      spawn(executable, args, {...options, env, cwd: home, detached: true}));
    // Install the terminal witness before sending any frame, including failure.
    exit = once(child, 'close').then(() => {closed = true; return true;}, () => {closed = true; return true;});
    child.on('error', error => failPending(new Error(`native-process-error:${error.code ?? 'unknown'}`)));
    child.on('exit', () => failPending(new Error('native-process-exited')));
    child.stderr.on('data', bytes => {stderrBytes += bytes.length;});
    child.stdin.on('error', () => failPending(new Error('native-stdin-error')));
    child.stdout.on('data', bytes => {
      wire += bytes.toString('utf8');
      if (Buffer.byteLength(wire) > 1024 * 1024) {failPending(new Error('native-frame-limit')); return;}
      let at;
      while ((at = wire.indexOf('\n')) >= 0) {
        const line = wire.slice(0, at); wire = wire.slice(at + 1);
        if (!line.trim()) continue;
        let frame;
        try {frame = JSON.parse(line);} catch {failPending(new Error('native-invalid-json')); return;}
        if (typeof frame?.method === 'string') {
          if (notifications.length < 128) notifications.push(frame.method);
          if (Object.hasOwn(frame, 'id')) {
            child.stdin.write(JSON.stringify({id: frame.id, error: {code: -32601, message: 'No interactive/native effects in this probe'}}) + '\n');
            failPending(new Error('native-unexpected-server-request'));
          }
        } else {
          const row = pending.get(frame?.id);
          if (row) {pending.delete(frame.id); row.resolve(frame);}
        }
      }
    });
    const initialized = await request('initialize', {clientInfo: {name: clientName, title: 'ARE disposable qualification', version: '0.1.0'},
      capabilities: {experimentalApi: true}});
    const binding = verifyCodexBackendInitializeVersion(initialized, version, clientName);
    assert.equal(binding.ok, true, binding.reason);
    evidence.initialized = true;
    evidence.initialize_claim_ceiling = binding.claim_ceiling;
    child.stdin.write(JSON.stringify({method: 'initialized'}) + '\n');
    sent.push('initialized');
    const started = await request('thread/start', {cwd: home, approvalPolicy: 'on-request', sandbox: 'read-only', ephemeral: false});
    if (started.error) {evidence.start_error_code = started.error.code; throw new Error('native-thread-start-rejected');}
    assert.equal(typeof started.result?.thread?.id, 'string');
    assert.ok(started.result.thread.id.length > 0);
    assert.equal(started.result.approvalPolicy, 'on-request');
    assert.equal(started.result.sandbox?.type, 'readOnly');
    evidence.thread_created = true;
    // Do not print IDs, the generated home, messages or raw backend logs.
    const read = await request('thread/read', {threadId: started.result.thread.id, includeTurns: false});
    if (read.error) {evidence.read_error_code = read.error.code; throw new Error('native-thread-readback-rejected');}
    assert.equal(read.result?.thread?.id, started.result.thread.id);
    assert.ok(Array.isArray(read.result.thread.turns));
    assert.equal(read.result.thread.turns.length, 0);
    evidence.thread_readback = true;
    evidence.observed_turn_count = 0;
  } catch (error) {
    evidence.failure = error.message?.startsWith('native-') ? error.message : error.code ?? error.name;
    throw error;
  } finally {
    failPending(new Error('native-probe-teardown'));
    if (child?.pid) {
      const stop = signal => {try {process.kill(-child.pid, signal);} catch (error) {if (error.code !== 'ESRCH') throw error;}};
      stop('SIGTERM');
      if (!await waitBound(exit, 3000)) {stop('SIGKILL'); await waitBound(exit, 3000);}
    }
    evidence.process_closed = child ? closed : true;
    evidence.sent_methods = sent;
    evidence.notification_methods = [...new Set(notifications)];
    evidence.stderr_bytes = stderrBytes;
    // Owned test home only; retain it if process termination is not confirmed.
    if (!child || closed) {rmSync(home, {recursive: true, force: true}); evidence.test_home_removed = true;}
    else evidence.test_home_removed = false;
    console.log(JSON.stringify(evidence));
    assert.equal(evidence.process_closed, true, 'Owned native process teardown must complete');
  }
});

// Open Questions: model-running context/tools/questions/full35/history/restart
// and writer-boundary qualification remain separate from this no-model probe.
