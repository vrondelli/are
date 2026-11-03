import assert from "node:assert/strict";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {MessageChannel} from "node:worker_threads";
import {fork} from 'node:child_process';
import {once} from 'node:events';

import {createDshWebGatewayJournalWorker, waitForGatewayWorkerResponse}
  from "../src/web-gateway-journal-worker.mjs";
import {createFileGatewaySessionStore}
  from "../../codex-app-server-wrapper/src/gateway-session-store.mjs";
import {prepareAreRepositoryWebPrompt} from "../src/web-prompt-permit.mjs";
import {validProviderHandoffObservation} from '../../codex-app-server-wrapper/src/provider-handoff-observation.mjs';

test('actual DSH Node sidecar reports named provider absence without claiming feature flags or callback counts', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'are-dsh-provider-read-'));
  let worker;
  try {
    worker = await createDshWebGatewayJournalWorker({path: join(directory, 'gateway.jsonl'), store_id: 'provider-read-fixture'});
    const before = worker.inspect();
    const report = worker.inspectProviderHandoff();
    assert.equal(validProviderHandoffObservation(report), true);
    assert.equal(report.endpoint_status, 'disabled', 'No named remote IPC client is installed in this DSH preparation process.');
    assert.equal(report.active_request_count, 0);
    assert.equal(report.transport_observation, 'not-observed');
    assert.equal(report.binding_status, 'unavailable');
    assert.equal(report.explicit_callback_count, null);
    assert.equal(report.features, null, 'DSH objective activity is not a Codex factory feature declaration.');
    assert.equal(report.qualification, 'unqualified');
    assert.deepEqual(worker.inspect(), before, 'Read does not append, prepare, start a session or mutate the journal.');
    assert.doesNotMatch(JSON.stringify(report), /consumer_id|selection_digest|token|gateway.jsonl|prompt/);
  } finally {await worker?.close(); rmSync(directory, {recursive: true, force: true});}
});

test('actual gateway process refuses provider observation arguments and returns only closed metadata', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'are-dsh-provider-process-'));
  const child = fork(new URL('../src/web-are-gateway-process.mjs', import.meta.url),
    ['--are-dsh-web-gateway-process', join(directory, 'gateway.jsonl'), 'provider-process-fixture'],
    {execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: {PATH: process.env.PATH}});
  const next = async () => {
    const signal = AbortSignal.timeout(5000);
    const [message] = await once(child, 'message', {signal}); return message;
  };
  try {
    const ready = await next(); assert.equal(ready.kind, 'ready');
    const schema_version = ready.schema_version;
    for (const [id, args] of [[1, ['arbitrary-request-content']], [2, []]]) {
      const reply = next(); child.send({schema_version, id, method: 'inspectProviderHandoff', args});
      const result = await reply;
      assert.equal(result.id, id);
      if (id === 1) {assert.equal(result.ok, false); assert.equal(result.reason, 'dsh-web.gateway-read-arguments-invalid');}
      else {assert.equal(result.ok, true); assert.equal(validProviderHandoffObservation(result.value), true);
        assert.equal(result.value.features, null); assert.equal(result.value.explicit_callback_count, null);}
    }
    const reply = next(), exited = once(child, 'exit');
    child.send({schema_version, id: 3, method: 'close', args: []});
    assert.equal((await reply).ok, true); assert.deepEqual(await exited, [0, null]);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {const exited = once(child, 'exit'); child.kill(); await exited;}
    rmSync(directory, {recursive: true, force: true});
  }
});

test("synchronous journal response accepts a worker notification before wait begins", () => {
  const {port1, port2} = new MessageChannel();
  try {
    const flag = new Int32Array(new SharedArrayBuffer(4));
    port2.postMessage({ok: true, value: {journal_head: "pre-signalled"}});
    Atomics.store(flag, 0, 1);
    const result = waitForGatewayWorkerResponse(port1, flag, 100);
    assert.equal(result.status, "not-equal");
    assert.equal(result.signalled, true);
    assert.deepEqual(result.response, {ok: true, value: {journal_head: "pre-signalled"}});
  } finally {
    port1.close();
    port2.close();
  }
});

test("ARE journal worker is the only file writer across compaction and reopen", async () => {
  const directory = mkdtempSync(join(tmpdir(), "are-dsh-journal-worker-"));
  const path = join(directory, "gateway.jsonl");
  const storeId = "gateway-store:dsh-worker-test";
  let worker;
  try {
    worker = await createDshWebGatewayJournalWorker({path, store_id: storeId});
    assert.notEqual(worker.gateway_process_id, process.pid);
    const input = {session_id: "dsh:worker-test", request_id: "gateway-process-request",
      content: [{type: "text", text: "explain this architecture"}]};
    assert.deepEqual(await worker.prepare(input), prepareAreRepositoryWebPrompt(input));
    await assert.rejects(worker.prepare({...input, content: [{type: "image", url: "invalid"}]}),
      /gateway-preparation-denied/u);
    assert.throws(() => createFileGatewaySessionStore({path, store_id: storeId}),
      /gateway\.session-store-writer-lock-held/u);
    assert.match(worker.inspect().durability, /^append-only-file-fsync/u);
    for (let attempt = 0; attempt < 32; attempt++) {
      assert.equal(worker.inspect().store_id, storeId,
        "A signaled synchronous response must remain readable across repeated calls.");
    }
    assert.equal(worker.append({event_kind: "session-started", consumer_id: "dsh:worker-test",
      content: {lane: "interaction-bound", backend_adapter_id: "deepseek-harness-web/are-v1",
        resume_token_digest: "a".repeat(64)}}).ok, true);
    assert.equal(worker.getSession("dsh:worker-test").backend_adapter_id,
      "deepseek-harness-web/are-v1");
    assert.equal(worker.compact().ok, true);
    await worker.close();
    worker = await createDshWebGatewayJournalWorker({path, store_id: storeId});
    assert.equal(worker.getSession("dsh:worker-test").backend_adapter_id,
      "deepseek-harness-web/are-v1");
    assert.equal(worker.inspect().sessions.length, 1);
  } finally {
    await worker?.close();
    rmSync(directory, {recursive: true, force: true});
  }
});

test("ARE gateway-process loss closes journal and preparation admission", async () => {
  const directory = mkdtempSync(join(tmpdir(), "are-dsh-gateway-process-loss-"));
  const path = join(directory, "gateway.jsonl");
  let fatalResolve;
  const fatal = new Promise((resolve) => {fatalResolve = resolve;});
  let worker;
  try {
    worker = await createDshWebGatewayJournalWorker({path,
      store_id: "gateway-store:dsh-process-loss", on_fatal: fatalResolve});
    const gatewayProcessId = worker.gateway_process_id;
    assert.notEqual(gatewayProcessId, process.pid);
    process.kill(gatewayProcessId, "SIGTERM");
    assert.match(await Promise.race([fatal, new Promise((_, reject) =>
      setTimeout(() => reject(new Error("gateway process loss not observed")), 5_000))]),
    /gateway-process-exited/u);
    assert.throws(() => worker.inspect(), /gateway-process-exited/u);
    await assert.rejects(worker.prepare({session_id: "dsh:loss", request_id: "prompt",
      content: [{type: "text", text: "explain this architecture"}]}),
    /gateway-process-exited/u);
  } finally {
    await worker?.close();
    rmSync(directory, {recursive: true, force: true});
  }
});

test("ARE preparation IPC rejects oversized and excess requests without faulting its writer", async () => {
  const directory = mkdtempSync(join(tmpdir(), "are-dsh-gateway-capacity-"));
  let worker;
  try {
    worker = await createDshWebGatewayJournalWorker({path: join(directory, "gateway.jsonl"),
      store_id: "gateway-store:dsh-capacity-test"});
    const input = {session_id: "dsh:capacity", request_id: "request",
      content: [{type: "text", text: "explain this architecture"}]};
    await assert.rejects(worker.prepare({...input,
      content: [{type: "text", text: "x".repeat(512 * 1024)}]}),
    /gateway-preparation-input-too-large-or-invalid/u);
    const circular = {...input};
    circular.content = circular;
    await assert.rejects(worker.prepare(circular), /gateway-preparation-input-too-large-or-invalid/u);
    const pending = Array.from({length: 16}, (_, index) => worker.prepare({
      ...input, request_id: `request-${index}`}));
    await assert.rejects(worker.prepare({...input, request_id: "request-over-capacity"}),
      /gateway-preparation-capacity-exceeded/u);
    const results = await Promise.allSettled(pending);
    assert.equal(results.every((result) => result.status === "fulfilled"), true);
    assert.equal(worker.inspect().durability.startsWith("append-only-file-fsync"), true);
    assert.deepEqual(await worker.prepare(input), prepareAreRepositoryWebPrompt(input));
  } finally {
    await worker?.close();
    rmSync(directory, {recursive: true, force: true});
  }
});
