import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {PassThrough} from "node:stream";
import test from "node:test";

import {AppServerRpcError, createAppServerRpcClient, createApprovalBroker, createElicitationBroker, createUserInputBroker, createWindowsClientHost, spawnAppServerRpcTransport} from "../index.mjs";
import {digestValue} from "../src/canonical.mjs";
import {verifyHostedInput} from "../src/hosted-input-attestation.mjs";
import {CONTINUITY_NOTIFICATION} from "../src/protocol.mjs";

function fakeTransport() {
  const input = new PassThrough();
  const output = new PassThrough();
  const failure = new EventEmitter();
  return {
    input,
    output,
    failure,
    ready: Promise.resolve({ok: true}),
    close: async () => {},
    inspect: () => ({kind: "fake"}),
  };
}

function jsonLines(stream) {
  let buffer = "";
  const queue = [];
  const waiters = [];
  stream.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const value = JSON.parse(buffer.slice(0, index));
      buffer = buffer.slice(index + 1);
      const waiter = waiters.shift();
      if (waiter) waiter(value);
      else queue.push(value);
    }
  });
  return {next: () => queue.length ? Promise.resolve(queue.shift()) : new Promise((resolveValue) => waiters.push(resolveValue))};
}

async function bounded(promise, timeoutMs = 500) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("fixture timed out")), timeoutMs);
    })]);
  } finally { clearTimeout(timer); }
}

test("ordinary RPC clients cannot select or expose held transfer disposal", async () => {
  const transport = fakeTransport();
  const dataListeners = transport.output.listenerCount("data");
  assert.throws(() => createAppServerRpcClient({transport, held_handoff_owner: {}}),
    /rpc\.held-handoff-owner-unverified/);
  assert.equal(transport.output.listenerCount("data"), dataListeners);
  let closes = 0;
  transport.close = async () => {closes += 1;};
  const client = createAppServerRpcClient({transport});
  assert.equal(Object.hasOwn(client, "detach_for_held_transfer"), false);
  await client.close();
  await client.close();
  assert.equal(closes, 1, "ordinary close still owns exactly one transport shutdown");
});

test("shared RPC client correlates requests and completes a structured turn", async () => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  const client = createAppServerRpcClient({transport, request_timeout_ms: 1000, completion_timeout_ms: 1000});
  const initializing = client.initialize({clientInfo: {name: "test", version: "1"}});
  const initializeRequest = await sent.next();
  transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: initializeRequest.id, result: {ready: true}})}\n`);
  assert.deepEqual(await initializing, {ready: true});

  const running = client.runTurn({threadId: "thread-1", input: [{type: "text", text: "hello"}]});
  const turnRequest = await sent.next();
  transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: turnRequest.id, result: {turn: {id: "turn-1"}}})}\n`);
  transport.output.write(`${JSON.stringify({method: "item/agentMessage/delta", params: {threadId: "thread-1", turnId: "turn-1", delta: "hello back"}})}\n`);
  transport.output.write(`${JSON.stringify({method: "turn/completed", params: {threadId: "thread-1", turn: {id: "turn-1", status: "completed", items: []}}})}\n`);
  const result = await running;
  assert.equal(result.text, "hello back");
  assert.equal(result.completed.turn.status, "completed");
  await client.close();
});

test("RPC turn identity ignores foreign and unbound cancellation terminals", async context => {
  const transport = fakeTransport(), sent = jsonLines(transport.input);
  const client = createAppServerRpcClient({transport, completion_timeout_ms: 1000});
  context.after(() => client.close());
  let settled = false;
  const running = client.runTurn({threadId: "owned-thread", input: []});
  running.then(() => {settled = true;}, () => {});
  const start = await bounded(sent.next());
  transport.output.write(`${JSON.stringify({id: start.id, result: {turn: {id: "shared-turn"}}})}\n`);
  for (const [threadId, turnId] of [["foreign-thread", "shared-turn"], [undefined, "shared-turn"],
    ["owned-thread", "foreign-turn"]]) {
    const params = {threadId, turn: {id: turnId, status: "interrupted", items: []}};
    const seen = client.waitForNotification(message => message.method === "turn/completed"
      && message.params?.threadId === threadId && message.params?.turn?.id === turnId);
    transport.output.write(`${JSON.stringify({method: "turn/completed", params})}\n`);
    await bounded(seen);
    await new Promise(resolveValue => setImmediate(resolveValue));
    assert.equal(settled, false, "another thread's interrupt must not finish the owned turn");
  }
  transport.output.write(`${JSON.stringify({method: "item/agentMessage/delta",
    params: {threadId: "foreign-thread", turnId: "shared-turn", delta: "FOREIGN_PRIVATE_SENTINEL"}})}\n`);
  transport.output.write(`${JSON.stringify({method: "item/agentMessage/delta",
    params: {turnId: "shared-turn", delta: "UNBOUND_PRIVATE_SENTINEL"}})}\n`);
  transport.output.write(`${JSON.stringify({method: "item/agentMessage/delta",
    params: {threadId: "owned-thread", turnId: "shared-turn", delta: "owned partial"}})}\n`);
  transport.output.write(`${JSON.stringify({method: "turn/completed", params: {threadId: "owned-thread",
    turn: {id: "shared-turn", status: "interrupted", items: []}}})}\n`);
  const result = await bounded(running);
  assert.equal(result.completed.threadId, "owned-thread");
  assert.equal(result.completed.turn.status, "interrupted", "cancellation is not successful completion");
  assert.equal(result.text, "owned partial");
  assert.equal(client.inspect().notification_waiters, 0);
});

test("RPC turn identity keeps concurrent same-ID thread answers independent", async context => {
  const transport = fakeTransport(), sent = jsonLines(transport.input);
  const client = createAppServerRpcClient({transport, completion_timeout_ms: 1000});
  context.after(() => client.close());
  const a = client.runTurn({threadId: "thread-a", input: []});
  const b = client.runTurn({threadId: "thread-b", input: []});
  for (const start of [await bounded(sent.next()), await bounded(sent.next())]) {
    transport.output.write(`${JSON.stringify({id: start.id, result: {turn: {id: "shared-turn"}}})}\n`);
  }
  for (const [threadId, delta] of [["thread-a", "answer A"], ["thread-b", "answer B"]]) {
    transport.output.write(`${JSON.stringify({method: "item/agentMessage/delta",
      params: {threadId, turnId: "shared-turn", delta}})}\n`);
  }
  for (const threadId of ["thread-b", "thread-a"]) {
    transport.output.write(`${JSON.stringify({method: "turn/completed", params: {threadId,
      turn: {id: "shared-turn", status: "completed", items: []}}})}\n`);
  }
  const [first, second] = await bounded(Promise.all([a, b]));
  assert.equal(first.completed.threadId, "thread-a");
  assert.equal(second.completed.threadId, "thread-b");
  assert.equal(first.text, "answer A");
  assert.equal(second.text, "answer B");
});

test("RPC turn identity rejects missing thread before dispatch", async context => {
  const transport = fakeTransport(), writes = [];
  transport.input.on("data", chunk => writes.push(chunk.toString()));
  const client = createAppServerRpcClient({transport, request_timeout_ms: 20});
  context.after(() => client.close());
  for (const threadId of [undefined, null, 7, {}, " ", " leading", "x".repeat(257), "é".repeat(129)]) {
    await assert.rejects(client.runTurn({threadId, input: []}), error => error.code === "rpc.thread-id-invalid");
  }
  assert.deepEqual(writes, []);
});

test("RPC turn identity rejects malformed native start IDs without a terminal waiter", async context => {
  const transport = fakeTransport(), sent = jsonLines(transport.input);
  const client = createAppServerRpcClient({transport});
  context.after(() => client.close());
  for (const id of [undefined, null, 7, {}, " ", " leading", "x".repeat(257), "é".repeat(129)]) {
    const running = client.runTurn({threadId: "owned-thread", input: []});
    const rejected = assert.rejects(running, error => error.code === "rpc.turn-id-missing");
    const start = await bounded(sent.next());
    transport.output.write(`${JSON.stringify({id: start.id, result: {turn: {id}}})}\n`);
    await bounded(rejected);
    assert.equal(client.inspect().notification_waiters, 0);
  }
});

test("RPC turn identity preserves early terminal frames and captured request ownership", async context => {
  const transport = fakeTransport(), sent = jsonLines(transport.input);
  const client = createAppServerRpcClient({transport, completion_timeout_ms: 1000});
  context.after(() => client.close());
  const params = {threadId: "owned-thread", input: []};
  const running = client.runTurn(params);
  params.threadId = "mutated-thread";
  const start = await bounded(sent.next());
  assert.equal(start.params.threadId, "owned-thread");
  transport.output.write(`${JSON.stringify({method: "item/agentMessage/delta", params: {
    threadId: "owned-thread", turnId: "early-turn", delta: "streamed fallback"}})}\n`);
  transport.output.write(`${JSON.stringify({method: "turn/completed", params: {threadId: "owned-thread",
    turn: {id: "early-turn", status: "completed", items: [{type: "agentMessage", text: "native final"}]}}})}\n`);
  transport.output.write(`${JSON.stringify({id: start.id, result: {turn: {id: "early-turn"}}})}\n`);
  const result = await bounded(running);
  assert.equal(result.text, "native final", "exact native item takes priority over the delta fallback");
  assert.equal(result.completed.threadId, "owned-thread");
});

test("shared RPC client exposes the transport handshake receipt", async () => {
  const transport = fakeTransport();
  transport.ready = Promise.resolve({ok: true, resumed: true, runtime_epoch_id: "runtime:1"});
  const client = createAppServerRpcClient({transport});
  assert.deepEqual(await client.ready(), {ok: true, resumed: true, runtime_epoch_id: "runtime:1"});
  await client.close();
});

test("hosted RPC signs only an explicitly marked user-input request", async () => {
  const key = "b".repeat(64);
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  const client = createAppServerRpcClient({transport, hosted_input_attestation_key: key,
    hosted_input_consumer_id: "codex:human-chat", request_timeout_ms: 1000});
  const params = {threadId: "thread-1", input: [{type: "text", text: "A direct user input"}]};
  const pending = client.request("turn/start", params,
    {idempotency_key: "turn:one", hosted_input: true});
  const request = await sent.next();
  assert.equal(verifyHostedInput({key, signature: request._are_gateway.hosted_input_attestation,
    consumer_id: "codex:human-chat", method: request.method, params: request.params,
    request_key: request._are_gateway.request_key}), true);
  transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: request.id, result: {turn: {id: "turn-1"}}})}\n`);
  await pending;
  const read = client.request("thread/read", {threadId: "thread-1"});
  const readRequest = await sent.next();
  assert.equal(Object.hasOwn(readRequest, "_are_gateway"), false);
  transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: readRequest.id, result: {thread: {id: "thread-1"}}})}\n`);
  await read;
  await assert.rejects(client.request("thread/read", {threadId: "thread-1"},
    {hosted_input: true}), /supported request/);
  await client.close();
});

test("shared RPC client sends lifecycle notifications without a request id", async () => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  const client = createAppServerRpcClient({transport});
  await client.notify("initialized", {});
  assert.deepEqual(await sent.next(), {jsonrpc: "2.0", method: "initialized", params: {}});
  await client.close();
});

test("shared RPC client reuses an exactly bound reconnect initialization without writing", async () => {
  const params = {clientInfo: {name: "test", version: "1"}, capabilities: {experimentalApi: true}};
  const transport = fakeTransport();
  transport.ready = Promise.resolve({
    ok: true,
    resumed: true,
    initialization: {
      status: "complete",
      binding_digest: digestValue({method: "initialize", params}),
      result: {ready: true, serverInfo: {version: "1"}},
      result_digest: digestValue({ready: true, serverInfo: {version: "1"}}),
    },
  });
  let writes = 0;
  transport.input.on("data", () => { writes += 1; });
  const client = createAppServerRpcClient({transport});
  assert.deepEqual(await client.initialize(params), {ready: true, serverInfo: {version: "1"}});
  assert.equal(writes, 0);
  assert.equal(client.inspect().initialization_reuse_count, 1);
  await client.close();
});

test("shared RPC client rejects reconnect initialization drift without writing", async () => {
  const retained = {clientInfo: {name: "test", version: "1"}};
  const transport = fakeTransport();
  transport.ready = Promise.resolve({
    ok: true,
    resumed: true,
    initialization: {status: "complete", binding_digest: digestValue({method: "initialize", params: retained}), result: {ready: true}, result_digest: digestValue({ready: true})},
  });
  let writes = 0;
  transport.input.on("data", () => { writes += 1; });
  const client = createAppServerRpcClient({transport});
  await assert.rejects(client.initialize({clientInfo: {name: "different", version: "1"}}), (error) => error.code === "rpc.initialize-binding-mismatch");
  assert.equal(writes, 0);
  await client.close();
});

test("shared RPC client rejects a tampered retained initialization result", async () => {
  const params = {clientInfo: {name: "test", version: "1"}};
  const transport = fakeTransport();
  transport.ready = Promise.resolve({
    ok: true,
    resumed: true,
    initialization: {
      status: "complete",
      binding_digest: digestValue({method: "initialize", params}),
      result: {ready: false},
      result_digest: digestValue({ready: true}),
    },
  });
  const client = createAppServerRpcClient({transport});
  await assert.rejects(client.initialize(params), (error) => error.code === "rpc.initialize-result-digest-mismatch");
  await client.close();
});

test("shared RPC client declines approvals by default", async () => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  const client = createAppServerRpcClient({transport});
  transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: "approval-1", method: "item/commandExecution/requestApproval", params: {command: "false"}})}\n`);
  assert.deepEqual(await sent.next(), {jsonrpc: "2.0", id: "approval-1", result: {decision: "decline"}});
  await client.close();
});

test("shared RPC client refuses unhandled host requests instead of leaving them pending", async () => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  const client = createAppServerRpcClient({transport});
  for (const method of ["item/tool/requestUserInput", "item/tool/call", "unknown/requestApproval"]) {
    transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: method, method, params: {secret: "private fixture"}})}\n`);
    const response = await sent.next();
    assert.equal(response.id, method);
    assert.equal(response.error.code, -32601);
    assert.deepEqual(response.error.data.reason_codes, ["rpc.server-request-unsupported"]);
    assert.equal(JSON.stringify(response).includes("private fixture"), false);
  }
  await client.close();
});

test("opt-in dynamic effect tool handler preserves host attribution and rejects other tools", async () => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  const seen = [];
  const client = createAppServerRpcClient({transport, dynamic_tool_name: "are_effect_request",
    dynamic_tool_handler: async message => {
      seen.push(message.params);
      return {contentItems: [{type: "inputText", text: "ARE_EFFECT_DENIED"}], success: false};
    }});
  const params = {threadId: "thread-owned", turnId: "turn-owned", callId: "call-one",
    namespace: null, tool: "are_effect_request", arguments: {effect_id: "effect-one"}};
  transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: "dynamic-1",
    method: "item/tool/call", params})}\n`);
  assert.deepEqual(await sent.next(), {jsonrpc: "2.0", id: "dynamic-1",
    result: {contentItems: [{type: "inputText", text: "ARE_EFFECT_DENIED"}], success: false}});
  assert.deepEqual(seen, [params]);
  for (const invalid of [{...params, tool: "unrelated"}, {...params, turnId: ""},
    {...params, arguments: []}, {...params, clientApproval: true}]) {
    transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: "invalid-dynamic",
      method: "item/tool/call", params: invalid})}\n`);
    assert.deepEqual((await sent.next()).error.data.reason_codes,
      ["rpc.dynamic-tool-request-invalid"]);
  }
  assert.equal(seen.length, 1);
  await client.close();
});

test("dynamic tool handler cannot return a privileged or unbounded host response", async () => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  const client = createAppServerRpcClient({transport, dynamic_tool_name: "are_effect_request",
    dynamic_tool_handler: async () => ({contentItems: [{type: "inputText", text: "unsafe"}],
      success: true, permissions: {network: true}})});
  transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: "dynamic-unsafe",
    method: "item/tool/call", params: {threadId: "thread-owned", turnId: "turn-owned",
      callId: "call-one", namespace: null, tool: "are_effect_request", arguments: {}}})}\n`);
  assert.deepEqual((await sent.next()).error.data.reason_codes,
    ["rpc.dynamic-tool-handler-failed"]);
  await client.close();
});

test("shared RPC client declines MCP elicitation and permissions by default", async () => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  const client = createAppServerRpcClient({transport});
  transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: "elicitation-1", method: "mcpServer/elicitation/request", params: {mode: "form", message: "private fixture"}})}\n`);
  assert.deepEqual(await sent.next(), {jsonrpc: "2.0", id: "elicitation-1", result: {action: "decline", content: null, _meta: null}});
  transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: "permissions-1", method: "item/permissions/requestApproval", params: {permissions: {network: true}}})}\n`);
  assert.deepEqual(await sent.next(), {jsonrpc: "2.0", id: "permissions-1", result: {permissions: {}, scope: "turn"}});
  await client.close();
});

test("hosted MCP form round-trips an accepted response and aborts a timed-out prompt", async () => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  const events = [];
  const broker = createElicitationBroker({timeout_ms: 1000, on_change: (event) => events.push(event)});
  const client = createAppServerRpcClient({transport, elicitation_handler: (message, options) => broker.request(message, options)});
  const request = (id) => ({jsonrpc: "2.0", id, method: "mcpServer/elicitation/request", params: {
    threadId: "thread-1", turnId: "turn-1", serverName: "Fixture MCP", mode: "form", message: "Supply a value",
    requestedSchema: {type: "object", properties: {answer: {type: "string", minLength: 1}}, required: ["answer"]},
  }});
  transport.output.write(`${JSON.stringify(request("elicitation-1"))}\n`);
  await bounded(new Promise((resolveValue) => {
    const check = () => broker.snapshot().length ? resolveValue() : setImmediate(check);
    check();
  }));
  assert.equal(broker.answer("elicitation-1", {action: "accept", content: {answer: "private answer"}}).ok, true);
  assert.deepEqual(await bounded(sent.next()), {jsonrpc: "2.0", id: "elicitation-1",
    result: {action: "accept", content: {answer: "private answer"}, _meta: null}});
  assert.doesNotMatch(JSON.stringify(events), /private answer/);
  await client.close();
  broker.close();

  const slowTransport = fakeTransport();
  const slowSent = jsonLines(slowTransport.input);
  const slowBroker = createElicitationBroker({timeout_ms: 1000});
  const slowClient = createAppServerRpcClient({transport: slowTransport, server_request_timeout_ms: 15,
    elicitation_handler: (message, options) => slowBroker.request(message, options)});
  slowTransport.output.write(`${JSON.stringify(request("elicitation-slow"))}\n`);
  assert.equal((await bounded(slowSent.next())).error.code, -32098);
  assert.deepEqual(slowBroker.snapshot(), []);
  assert.equal(slowBroker.answer("elicitation-slow", {action: "accept", content: {answer: "late"}}).ok, false);
  await slowClient.close();
  slowBroker.close();
});

test("shared RPC client answers scoped current-time reads in installed-host wire shape", async () => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  const client = createAppServerRpcClient({transport});
  const before = Math.floor(Date.now() / 1000);
  transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: "time-1", method: "currentTime/read", params: {threadId: "owned-thread"}})}\n`);
  const response = await sent.next();
  const after = Math.floor(Date.now() / 1000);
  assert.equal(response.jsonrpc, "2.0");
  assert.equal(response.id, "time-1");
  assert.deepEqual(Object.keys(response.result), ["currentTimeAt"]);
  assert.ok(Number.isSafeInteger(response.result.currentTimeAt));
  assert.ok(response.result.currentTimeAt >= before && response.result.currentTimeAt <= after);
  for (const threadId of [undefined, "", " padded ", "a".repeat(257)]) {
    transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: "invalid-time", method: "currentTime/read", params: {threadId}})}\n`);
    const invalid = await sent.next();
    assert.equal(invalid.error.code, -32602);
    assert.deepEqual(invalid.error.data.reason_codes, ["rpc.current-time-thread-id-required"]);
    if (threadId) assert.equal(JSON.stringify(invalid).includes(threadId), false);
  }
  await client.close();
});

test("shared RPC client contains approval handler faults and does not approve", async () => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  const client = createAppServerRpcClient({transport, approval_handler: () => { throw new Error("private fixture"); }});
  transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: "approval-2", method: "item/commandExecution/requestApproval", params: {command: "false"}})}\n`);
  const response = await sent.next();
  assert.equal(response.error.code, -32603);
  assert.deepEqual(response.error.data.reason_codes, ["rpc.approval-handler-failed"]);
  assert.equal(JSON.stringify(response).includes("private fixture"), false);
  await client.close();
});

test("server approval handler can await a response on the same RPC connection", async () => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  let client;
  client = createAppServerRpcClient({transport, request_timeout_ms: 500, server_request_timeout_ms: 500,
    approval_handler: async () => {
      const observed = await client.request("thread/read", {threadId: "fixture-thread"});
      assert.equal(observed.safe, true);
      return {decision: "decline"};
    },
  });
  transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: "approval-nested", method: "item/commandExecution/requestApproval", params: {command: "private fixture"}})}\n`);
  const read = await bounded(sent.next());
  assert.equal(read.method, "thread/read");
  transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: read.id, result: {safe: true}})}\n`);
  assert.deepEqual(await bounded(sent.next()), {jsonrpc: "2.0", id: "approval-nested", result: {decision: "decline"}});
  await client.close();
});

test("server request timeout responds once and discards a late approval", async () => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  let resolveApproval;
  let approvalSignal;
  let writes = 0;
  transport.input.on("data", (chunk) => { writes += chunk.toString("utf8").split("\n").filter(Boolean).length; });
  const client = createAppServerRpcClient({transport, server_request_timeout_ms: 15,
    approval_handler: (_message, {signal}) => {
      approvalSignal = signal;
      return new Promise((resolveValue) => { resolveApproval = resolveValue; });
    },
  });
  transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: "approval-slow", method: "item/commandExecution/requestApproval", params: {command: "private fixture"}})}\n`);
  const timedOut = await bounded(sent.next());
  assert.equal(timedOut.error.code, -32098);
  assert.deepEqual(timedOut.error.data.reason_codes, ["rpc.server-request-timeout"]);
  assert.equal(client.inspect().pending_server_requests, 0);
  assert.equal(approvalSignal.aborted, true);
  assert.equal(client.inspect().active_server_handlers, 1, "a timed-out unresolved handler still consumes capacity");
  resolveApproval({decision: "accept"});
  await new Promise((resolveValue) => setTimeout(resolveValue, 20));
  assert.equal(writes, 1, "a late approval must not be sent after the timeout");
  assert.equal(client.inspect().active_server_handlers, 0);
  await client.close();
});

test("server request capacity is bounded without waiting for a blocked handler", async () => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  const client = createAppServerRpcClient({transport, max_pending_server_requests: 1,
    approval_handler: () => new Promise(() => {}),
  });
  const request = (id) => `${JSON.stringify({jsonrpc: "2.0", id, method: "item/commandExecution/requestApproval", params: {command: "private fixture"}})}\n`;
  transport.output.write(`${request("approval-one")}${request("approval-two")}`);
  const second = await bounded(sent.next());
  assert.equal(second.id, "approval-two");
  assert.equal(second.error.code, -32099);
  assert.deepEqual(second.error.data.reason_codes, ["rpc.server-request-capacity"]);
  assert.equal(client.inspect().pending_server_requests, 1);
  assert.equal(client.inspect().active_server_handlers, 1);
  await client.close();
  assert.equal(client.inspect().pending_server_requests, 0);
});

test("an unresolved timed-out handler holds its capacity until it settles", async () => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  let resolveFirst;
  let calls = 0;
  const client = createAppServerRpcClient({transport, max_pending_server_requests: 1, server_request_timeout_ms: 15,
    approval_handler: () => {
      calls += 1;
      if (calls === 1) return new Promise((resolveValue) => { resolveFirst = resolveValue; });
      return {decision: "decline"};
    },
  });
  const request = (id) => `${JSON.stringify({jsonrpc: "2.0", id, method: "item/commandExecution/requestApproval", params: {command: "private fixture"}})}\n`;
  transport.output.write(request("first"));
  assert.equal((await bounded(sent.next())).error.code, -32098);
  assert.equal(client.inspect().active_server_handlers, 1);
  transport.output.write(request("second"));
  assert.equal((await bounded(sent.next())).error.code, -32099);
  assert.equal(calls, 1);
  resolveFirst({decision: "accept"});
  await new Promise((resolveValue) => setImmediate(resolveValue));
  assert.equal(client.inspect().active_server_handlers, 0);
  transport.output.write(request("third"));
  assert.deepEqual(await bounded(sent.next()), {jsonrpc: "2.0", id: "third", result: {decision: "decline"}});
  assert.equal(calls, 2);
  await client.close();
});

test("RPC timeout aborts the hosted approval broker's pending UI prompt", async () => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  const events = [];
  const broker = createApprovalBroker({timeout_ms: 1000, on_change: (event) => events.push(event)});
  const client = createAppServerRpcClient({transport, server_request_timeout_ms: 15,
    approval_handler: (message, options) => broker.request(message, options),
  });
  transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: "hosted-approval", method: "item/fileChange/requestApproval", params: {reason: "fixture"}})}\n`);
  const response = await bounded(sent.next());
  assert.equal(response.error.code, -32098);
  assert.deepEqual(broker.snapshot(), []);
  assert.deepEqual(events.map((event) => event.kind), ["approval-requested", "approval-aborted"]);
  assert.equal(broker.decide("hosted-approval", {decision: "accept"}).ok, false);
  await client.close();
  broker.close();
});

test("hosted user input round-trips the generated response shape without echoing answers", async () => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  const events = [];
  const broker = createUserInputBroker({timeout_ms: 1000, on_change: (event) => events.push(event)});
  const client = createAppServerRpcClient({transport, user_input_handler: (message, options) => broker.request(message, options)});
  transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: 19, method: "item/tool/requestUserInput", params: {
    threadId: "thread-1", turnId: "turn-1", itemId: "item-1", isBlocking: true, autoResolutionMs: null,
    questions: [{id: "password", header: "Secret", question: "Enter a value", isOther: false, isSecret: true, options: null}],
  }})}\n`);
  await bounded(new Promise((resolveValue) => {
    const check = () => broker.snapshot().length ? resolveValue() : setImmediate(check);
    check();
  }));
  assert.equal(broker.answer("19", {answers: {password: {answers: ["private fixture"]}}}).ok, true);
  assert.deepEqual(await bounded(sent.next()), {jsonrpc: "2.0", id: 19, result: {answers: {password: {answers: ["private fixture"]}}}});
  assert.equal(JSON.stringify(events).includes("private fixture"), false);
  assert.deepEqual(broker.snapshot(), []);
  await client.close();
});

test("hosted user input times out and retires its pending prompt", async () => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  const broker = createUserInputBroker({timeout_ms: 1000});
  const client = createAppServerRpcClient({transport, server_request_timeout_ms: 15,
    user_input_handler: (message, options) => broker.request(message, options),
  });
  transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: "prompt-timeout", method: "item/tool/requestUserInput", params: {
    threadId: "thread-1", turnId: "turn-1", itemId: "item-1", questions: [{id: "q", header: "Question", question: "Choose", isOther: false, isSecret: false, options: null}],
  }})}\n`);
  assert.equal((await bounded(sent.next())).error.code, -32098);
  assert.deepEqual(broker.snapshot(), []);
  assert.equal(broker.answer("prompt-timeout", {answers: {q: {answers: ["late"]}}}).ok, false);
  await client.close();
});

test("client RPC correlates numeric ids and rejects a duplicate outstanding id", async () => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  const client = createAppServerRpcClient({transport, request_timeout_ms: 500});
  const pending = client.request("thread/read", {threadId: "fixture-thread"}, {request_id: 7});
  assert.equal((await bounded(sent.next())).id, 7);
  await assert.rejects(client.request("thread/read", {}, {request_id: 7}), (error) => error.code === "rpc.request-id-collision");
  transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: 7, result: {id: "fixture-thread"}})}\n`);
  assert.deepEqual(await bounded(pending), {id: "fixture-thread"});
  await client.close();
});

async function resolutionCondition(predicate) {
  const deadline = Date.now() + 500;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("resolution fixture condition timed out");
    await new Promise(resolveValue => setImmediate(resolveValue));
  }
}

for (const kind of ["approval", "user-input", "elicitation"]) {
  test(`native resolution retires the ${kind} broker without a late response`, async context => {
    const transport = fakeTransport();
    const writes = [];
    transport.input.on("data", chunk => writes.push(JSON.parse(chunk.toString())));
    const changes = [];
    const brokerOptions = {timeout_ms: 1000, on_change: event => changes.push(event)};
    const broker = kind === "approval" ? createApprovalBroker(brokerOptions)
      : kind === "user-input" ? createUserInputBroker(brokerOptions) : createElicitationBroker(brokerOptions);
    const handlerKey = kind === "approval" ? "approval_handler"
      : kind === "user-input" ? "user_input_handler" : "elicitation_handler";
    const client = createAppServerRpcClient({transport, server_request_timeout_ms: 500,
      [handlerKey]: (message, options) => broker.request(message, options)});
    context.after(async () => {await client.close(); broker.close();});
    const id = kind === "user-input" ? 194 : `resolved-${kind}`;
    const method = kind === "approval" ? "item/commandExecution/requestApproval"
      : kind === "user-input" ? "item/tool/requestUserInput" : "mcpServer/elicitation/request";
    const params = {threadId: "owned-thread", turnId: "owned-turn",
      ...(kind === "approval" ? {command: "PRIVATE_RESOLUTION_SENTINEL"}
        : kind === "user-input" ? {itemId: "question-item", questions: [{id: "q", header: "Question",
          question: "PRIVATE_RESOLUTION_SENTINEL", isOther: false, isSecret: false, options: null}]}
          : {serverName: "fixture", mode: "form", message: "PRIVATE_RESOLUTION_SENTINEL",
            requestedSchema: {type: "object", properties: {value: {type: "string"}}, required: ["value"]}})};
    transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id, method, params})}\n`);
    await resolutionCondition(() => broker.snapshot().length === 1);
    const resolved = client.waitForNotification(message => message.method === "serverRequest/resolved");
    let cardCountAtNotification;
    client.events.on("notification", message => {
      if (message.method === "serverRequest/resolved") cardCountAtNotification = broker.snapshot().length;
    });
    transport.output.write(`${JSON.stringify({jsonrpc: "2.0", method: "serverRequest/resolved",
      params: {threadId: params.threadId, requestId: id}})}\n`);
    await bounded(resolved);
    assert.deepEqual(broker.snapshot(), []);
    assert.equal(cardCountAtNotification, 0, "retirement must precede native notification publication");
    await new Promise(resolveValue => setImmediate(resolveValue));
    assert.equal(client.inspect().pending_server_requests, 0);
    assert.equal(client.inspect().active_server_handlers, 0);
    assert.deepEqual(writes, [], "resolved host requests must not receive a second response");
    assert.equal(JSON.stringify(changes.slice(1)).includes("PRIVATE_RESOLUTION_SENTINEL"), false,
      "retirement diagnostics must not echo the prompt shown by the initial UI event");
  });
}

test("native resolution matches exact typed IDs and thread, not malformed or foreign notices", async context => {
  const transport = fakeTransport();
  const writes = [];
  transport.input.on("data", chunk => writes.push(JSON.parse(chunk.toString())));
  const broker = createApprovalBroker({timeout_ms: 1000});
  const client = createAppServerRpcClient({transport,
    approval_handler: (message, options) => broker.request(message, options)});
  context.after(async () => {await client.close(); broker.close();});
  transport.output.write(`${JSON.stringify({jsonrpc: "2.0", id: 194,
    method: "item/fileChange/requestApproval", params: {threadId: "owned-thread"}})}\n`);
  await resolutionCondition(() => broker.snapshot().length === 1);
  for (const params of [{threadId: "foreign-thread", requestId: 194},
    {threadId: "owned-thread", requestId: "194"}, {threadId: "owned-thread", requestId: "unknown"},
    {requestId: 194}, {threadId: "owned-thread", requestId: null},
    {threadId: "owned-thread", requestId: {}}, {threadId: "owned-thread", requestId: 1.5}]) {
    const seen = client.waitForNotification(message => message.method === "serverRequest/resolved"
      && JSON.stringify(message.params) === JSON.stringify(params));
    transport.output.write(`${JSON.stringify({method: "serverRequest/resolved", params})}\n`);
    await bounded(seen);
    assert.equal(broker.snapshot().length, 1);
    assert.equal(client.inspect().pending_server_requests, 1);
  }
  const seen = client.waitForNotification(message => message.params?.threadId === "owned-thread"
    && message.params?.requestId === 194);
  transport.output.write(`${JSON.stringify({method: "serverRequest/resolved",
    params: {threadId: "owned-thread", requestId: 194}})}\n`);
  await bounded(seen);
  assert.deepEqual(broker.snapshot(), []);
  await new Promise(resolveValue => setImmediate(resolveValue));
  assert.deepEqual(writes, []);
});

test("native-resolved uncooperative handler retains capacity and its late result cannot retire a replacement", async context => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  const writes = [];
  transport.input.on("data", chunk => writes.push(JSON.parse(chunk.toString())));
  const handlers = [];
  const client = createAppServerRpcClient({transport, max_pending_server_requests: 2,
    approval_handler: (_message, {signal}) => new Promise(resolveValue => handlers.push({signal, resolveValue}))});
  context.after(() => client.close());
  const request = {id: "reused", method: "item/fileChange/requestApproval", params: {threadId: "owned-thread"}};
  transport.output.write(`${JSON.stringify(request)}\n`);
  await resolutionCondition(() => handlers.length === 1);
  const seen = client.waitForNotification(message => message.method === "serverRequest/resolved");
  transport.output.write(`${JSON.stringify({method: "serverRequest/resolved",
    params: {threadId: "owned-thread", requestId: request.id}})}\n`);
  await bounded(seen);
  assert.equal(handlers[0].signal.aborted, true);
  assert.equal(client.inspect().pending_server_requests, 0);
  assert.equal(client.inspect().active_server_handlers, 1);
  transport.output.write(`${JSON.stringify(request)}\n`);
  await resolutionCondition(() => handlers.length === 2);
  transport.output.write(`${JSON.stringify({...request, id: "over-capacity"})}\n`);
  assert.equal((await bounded(sent.next())).error.data.reason_codes[0], "rpc.server-request-capacity");
  handlers[0].resolveValue({decision: "accept"});
  await new Promise(resolveValue => setImmediate(resolveValue));
  assert.equal(writes.length, 1, "late resolved approval must not be sent");
  assert.equal(client.inspect().pending_server_requests, 1);
  assert.equal(handlers[1].signal.aborted, false);
  handlers[1].resolveValue({decision: "decline"});
  assert.deepEqual(await bounded(sent.next()), {jsonrpc: "2.0", id: request.id, result: {decision: "decline"}});
  assert.equal(client.inspect().pending_server_requests, 0);
});

test("native resolution retires only one of multiple prompts and leaves the other answerable", async context => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  const broker = createUserInputBroker({timeout_ms: 1000});
  const client = createAppServerRpcClient({transport,
    user_input_handler: (message, options) => broker.request(message, options)});
  context.after(async () => {await client.close(); broker.close();});
  for (const id of ["first-prompt", "second-prompt"]) transport.output.write(`${JSON.stringify({id,
    method: "item/tool/requestUserInput", params: {threadId: "owned-thread", turnId: "owned-turn",
      itemId: `item-${id}`, questions: [{id: "q", header: "Question", question: "Choose",
        isOther: false, isSecret: false, options: null}]}})}\n`);
  await resolutionCondition(() => broker.snapshot().length === 2);
  const seen = client.waitForNotification(message => message.method === "serverRequest/resolved");
  transport.output.write(`${JSON.stringify({method: "serverRequest/resolved",
    params: {threadId: "owned-thread", requestId: "first-prompt"}})}\n`);
  await bounded(seen);
  assert.deepEqual(broker.snapshot().map(row => row.request_id), ["second-prompt"]);
  assert.equal(broker.answer("first-prompt", {answers: {q: {answers: ["late"]}}}).ok, false);
  const result = {answers: {q: {answers: ["explicit remaining answer"]}}};
  assert.equal(broker.answer("second-prompt", result).ok, true);
  assert.deepEqual(await bounded(sent.next()), {jsonrpc: "2.0", id: "second-prompt", result});
  await resolutionCondition(() => client.inspect().active_server_handlers === 0);
  const writes = [];
  transport.input.on("data", chunk => writes.push(chunk.toString()));
  const answered = client.waitForNotification(message => message.method === "serverRequest/resolved"
    && message.params.requestId === "second-prompt");
  transport.output.write(`${JSON.stringify({method: "serverRequest/resolved",
    params: {threadId: "owned-thread", requestId: "second-prompt"}})}\n`);
  await bounded(answered);
  assert.equal(client.inspect().closed, false);
  assert.deepEqual(writes, []);
});

test("production RPC and HTTP host use one typed resolution owner for pending questions", async context => {
  const transport = fakeTransport();
  const root = mkdtempSync(join(tmpdir(), "are-resolution-owner-"));
  const replies = [];
  transport.input.on("data", chunk => {
    const message = JSON.parse(chunk.toString());
    if (!message.method) {replies.push(message); return;}
    if (!Object.hasOwn(message, "id")) return;
    const result = message.method === "initialize" ? {platformFamily: "unix", platformOs: "linux", userAgent: "fixture"}
      : {available: false, mode: "off", lesson_application_enabled: false, authority_effect: "none"};
    transport.output.write(`${JSON.stringify({id: message.id, result})}\n`);
  });
  const approval = createApprovalBroker(), questions = createUserInputBroker(), forms = createElicitationBroker();
  const rpc = createAppServerRpcClient({transport,
    approval_handler: (message, options) => approval.request(message, options),
    user_input_handler: (message, options) => questions.request(message, options),
    elicitation_handler: (message, options) => forms.request(message, options)});
  const host = createWindowsClientHost({rpc_client: rpc, approval_broker: approval,
    user_input_broker: questions, elicitation_broker: forms, repository_root: root,
    assets_directory: resolve(import.meta.dirname, "../client"), port: 0,
    token: "resolution-owner-fixture-token"});
  context.after(async () => {try {await host.close();} finally {rmSync(root, {recursive: true, force: false});}});
  await host.start();
  transport.output.write(`${JSON.stringify({id: 194, method: "item/tool/requestUserInput",
    params: {threadId: "owned-thread", turnId: "owned-turn", itemId: "question",
      questions: [{id: "q", header: "Question", question: "Choose", isOther: false, isSecret: false, options: null}]}})}\n`);
  await resolutionCondition(() => host.state().pending_user_inputs.length === 1);
  for (const requestId of ["194", 194]) {
    const seen = rpc.waitForNotification(message => message.method === "serverRequest/resolved"
      && message.params.requestId === requestId);
    transport.output.write(`${JSON.stringify({method: "serverRequest/resolved",
      params: {threadId: "owned-thread", requestId}})}\n`);
    await bounded(seen);
    assert.equal(host.state().pending_user_inputs.length, typeof requestId === "string" ? 1 : 0);
  }
  await resolutionCondition(() => rpc.inspect().active_server_handlers === 0);
  assert.deepEqual(replies, [], "HTTP host must not independently retire an unmatched native request");
});

function terminalPrompt(kind, id) {
  const method = kind === "approval" ? "item/commandExecution/requestApproval"
    : kind === "user-input" ? "item/tool/requestUserInput" : "mcpServer/elicitation/request";
  return {jsonrpc: "2.0", id, method, params: {threadId: "terminal-thread", turnId: "terminal-turn",
    ...(kind === "approval" ? {command: "TERMINAL_PRIVATE_PROMPT"}
      : kind === "user-input" ? {itemId: "terminal-item", questions: [{id: "q", header: "Question",
        question: "TERMINAL_PRIVATE_PROMPT", isOther: false, isSecret: false, options: null}]}
        : {serverName: "fixture", mode: "form", message: "TERMINAL_PRIVATE_PROMPT",
          requestedSchema: {type: "object", properties: {value: {type: "string"}}, required: ["value"]}})}};
}

for (const kind of ["approval", "user-input", "elicitation"]) {
  for (const ending of ["transport-failure", "invalid-json", "owner-close"]) {
    test(`terminal RPC ${ending} cannot reopen a queued ${kind} prompt`, async context => {
      const transport = fakeTransport();
      const writes = [];
      transport.input.on("data", chunk => writes.push(chunk.toString()));
      const changes = [];
      const options = {timeout_ms: 1000, on_change: event => changes.push(event)};
      const broker = kind === "approval" ? createApprovalBroker(options)
        : kind === "user-input" ? createUserInputBroker(options) : createElicitationBroker(options);
      const handlerKey = kind === "approval" ? "approval_handler"
        : kind === "user-input" ? "user_input_handler" : "elicitation_handler";
      const client = createAppServerRpcClient({transport, server_request_timeout_ms: 1000,
        [handlerKey]: (message, handlerOptions) => broker.request(message, handlerOptions)});
      context.after(async () => {await client.close(); broker.close();});
      const notifications = [];
      client.events.on("notification", message => notifications.push(message));
      transport.output.write(`${JSON.stringify(terminalPrompt(kind, "first"))}\n`);
      await resolutionCondition(() => broker.snapshot().length === 1);
      const backlog = `${JSON.stringify(terminalPrompt(kind, "queued"))}\n${JSON.stringify({method: "terminal/stale"})}\n`;
      transport.output.write(`${ending === "invalid-json" ? "invalid JSON\n" : ""}${backlog}`);
      if (ending === "transport-failure") {
        transport.failure.emit("failure", new AppServerRpcError("rpc.transport-exited", "terminal fixture failure"));
      } else if (ending === "owner-close") await client.close();
      await resolutionCondition(() => client.inspect().closed);
      await new Promise(resolveValue => setImmediate(resolveValue));
      assert.deepEqual(broker.snapshot(), [], "a terminal client must not reopen its prompt inbox");
      assert.equal(client.inspect().pending_server_requests, 0);
      assert.equal(client.inspect().active_server_handlers, 0);
      assert.deepEqual(notifications, [], "queued frames after the terminal boundary are not new evidence");
      assert.deepEqual(writes, [], "terminal requests must receive no late answer");
      transport.output.write(`${JSON.stringify(terminalPrompt(kind, "after-terminal"))}\n`);
      await new Promise(resolveValue => setImmediate(resolveValue));
      assert.deepEqual(broker.snapshot(), []);
      assert.equal(JSON.stringify(changes.slice(1)).includes("TERMINAL_PRIVATE_PROMPT"), false);
    });
  }
}

for (const ending of ["transport-failure", "invalid-json", "retained-failure"]) {
  test(`terminal RPC owner teardown runs once after ${ending}`, async context => {
    const transport = fakeTransport();
    let closes = 0;
    let release;
    const hold = new Promise(resolveValue => {release = resolveValue;});
    transport.close = async () => {closes++; await hold;};
    if (ending === "retained-failure") transport.get_failure = () => new AppServerRpcError("rpc.transport-exited", "retained fixture failure");
    const client = createAppServerRpcClient({transport});
    context.after(async () => {release(); await client.close();});
    if (ending === "transport-failure") transport.failure.emit("failure", new AppServerRpcError("rpc.transport-exited", "terminal fixture failure"));
    else if (ending === "invalid-json") transport.output.write("invalid JSON\n");
    await resolutionCondition(() => client.inspect().closed);
    const originalFailure = client.inspect().failure;
    const closing = [client.close(), client.close(), client.close()];
    await new Promise(resolveValue => setImmediate(resolveValue));
    assert.equal(closes, 1, "failure admission and owned transport teardown are different states");
    assert.equal(client.inspect().failure, originalFailure);
    release();
    await Promise.all(closing);
    await client.close();
    assert.equal(closes, 1);
  });
}

test("terminal RPC close preserves a failed cleanup result without retry", async () => {
  const transport = fakeTransport();
  const cleanupFailure = new Error("fixture owned teardown failed");
  let closes = 0;
  transport.close = async () => {closes++; throw cleanupFailure;};
  const client = createAppServerRpcClient({transport});
  transport.failure.emit("failure", new AppServerRpcError("rpc.transport-exited", "terminal fixture failure"));
  await assert.rejects(client.close(), error => error === cleanupFailure);
  await assert.rejects(client.close(), error => error === cleanupFailure);
  assert.equal(closes, 1);
});

test("terminal RPC does not publish continuity after a suspended consumer settles", async context => {
  const transport = fakeTransport();
  let release;
  const client = createAppServerRpcClient({transport, continuity_consumer: {
    consume: () => new Promise(resolveValue => {release = resolveValue;}),
  }});
  context.after(() => client.close());
  const publications = [];
  client.events.on("continuity", value => publications.push(value));
  client.events.on("notification", value => publications.push(value));
  transport.output.write(`${JSON.stringify({method: CONTINUITY_NOTIFICATION, params: {}})}\n`);
  await resolutionCondition(() => typeof release === "function");
  transport.failure.emit("failure", new AppServerRpcError("rpc.transport-exited", "terminal fixture failure"));
  release({ok: true, authority_effect: "none"});
  await new Promise(resolveValue => setImmediate(resolveValue));
  assert.deepEqual(publications, []);
  await assert.rejects(client.waitForNotification(() => true), /terminal fixture failure/);
});

function terminalChild() {
  return Object.assign(new EventEmitter(), {stdin: new PassThrough(), stdout: new PassThrough(),
    stderr: new PassThrough(), exitCode: null, signalCode: null, kill: () => true});
}

test("terminal RPC spawned teardown waits for the owned child's close event", async context => {
  const child = terminalChild();
  const signals = [];
  child.kill = signal => {signals.push(signal); return true;};
  const transport = spawnAppServerRpcTransport({command: "fixture", spawn_impl: () => child, close_timeout_ms: 1000});
  const client = createAppServerRpcClient({transport});
  context.after(async () => {child.exitCode = 0; child.emit("close", 0, null); await client.close();});
  child.stdout.write("invalid JSON\n");
  await resolutionCondition(() => client.inspect().closed);
  let settled = false;
  const closing = client.close().then(() => {settled = true;});
  await new Promise(resolveValue => setImmediate(resolveValue));
  assert.deepEqual(signals, ["SIGTERM"]);
  assert.equal(settled, false, "a stop signal is not proof that the owned child was reaped");
  child.exitCode = 0;
  child.emit("close", 0, null);
  await closing;
  assert.equal(transport.inspect().reaped, true);
  await transport.close();
  assert.deepEqual(signals, ["SIGTERM"]);
});

test("terminal RPC spawned teardown escalates only its still-unreaped child", async () => {
  const child = terminalChild();
  const signals = [];
  child.kill = signal => {
    signals.push(signal);
    if (signal === "SIGKILL") {child.signalCode = signal; child.emit("close", null, signal);}
    return true;
  };
  const transport = spawnAppServerRpcTransport({command: "fixture", spawn_impl: () => child, close_timeout_ms: 20});
  await transport.close();
  assert.deepEqual(signals, ["SIGTERM", "SIGKILL"]);
  assert.equal(transport.inspect().reaped, true);
  assert.equal(transport.inspect().signal_code, "SIGKILL");
});

test("terminal RPC spawned teardown times out without inventing reaping or retrying", async () => {
  const child = terminalChild();
  const signals = [];
  child.kill = signal => {signals.push(signal); return true;};
  const transport = spawnAppServerRpcTransport({command: "fixture", spawn_impl: () => child, close_timeout_ms: 20});
  let failure;
  await assert.rejects(transport.close(), error => {failure = error; return error.code === "rpc.transport-close-timeout";});
  assert.equal(transport.inspect().reaped, false);
  await assert.rejects(transport.close(), error => error === failure);
  assert.deepEqual(signals, ["SIGTERM", "SIGKILL"]);
  child.exitCode = 0;
  child.emit("close", 0, null);
});

test("terminal RPC reaps a real disposable zero-model stdio worker after protocol failure", async context => {
  const transport = spawnAppServerRpcTransport({command: process.execPath,
    args: ["--input-type=module", "-e", "process.stdout.write('invalid JSON\\n');setInterval(()=>{},1000);"],
    close_timeout_ms: 1000});
  const client = createAppServerRpcClient({transport});
  context.after(() => client.close());
  await resolutionCondition(() => client.inspect().closed);
  assert.equal(client.inspect().failure.includes("invalid JSON"), true);
  await client.close();
  assert.equal(transport.inspect().reaped, true);
  assert.equal(transport.inspect().closing, true);
});

test("terminal RPC spawn close limits refuse before spawning", () => {
  let spawns = 0;
  for (const close_timeout_ms of [0, -1, 1.5, 30001, Infinity, "20"]) {
    assert.throws(() => spawnAppServerRpcTransport({command: "fixture", close_timeout_ms,
      spawn_impl: () => {spawns++; return terminalChild();}}), /close timeout/);
  }
  assert.equal(spawns, 0);
});

test("shared RPC client rejects pending work on transport failure", async () => {
  const transport = fakeTransport();
  const sent = jsonLines(transport.input);
  const client = createAppServerRpcClient({transport, request_timeout_ms: 1000});
  const pending = client.request("initialize", {});
  await sent.next();
  transport.failure.emit("failure", new AppServerRpcError("rpc.transport-exited", "provider exited"));
  await assert.rejects(pending, /provider exited/);
  assert.equal(client.inspect().pending_requests, 0);
});
test('owning transport closing retires pending RPC, notification waits and server prompts immediately', async t => {
  const transport = fakeTransport(), sent = jsonLines(transport.input), broker = createApprovalBroker();
  const client = createAppServerRpcClient({transport, approval_handler: (message, options) => broker.request(message, options)});
  t.after(async () => {await client.close(); broker.close();});
  const request = client.request('turn/start', {}), terminal = client.waitForNotification(() => true);
  const rejectedRequest = assert.rejects(request, error => error.code === 'rpc.transport-closed');
  const rejectedTerminal = assert.rejects(terminal, error => error.code === 'rpc.transport-closed');
  await sent.next();
  transport.output.write(`${JSON.stringify({jsonrpc: '2.0', id: 'pending-approval', method: 'item/commandExecution/requestApproval',
    params: {threadId: 'owned', turnId: 'native', itemId: 'command', command: 'never executed'}})}\n`);
  await new Promise(resolve => setImmediate(resolve));
  transport.failure.emit('closing');
  await bounded(Promise.all([rejectedRequest, rejectedTerminal]));
  assert.equal(client.inspect().closed, true); assert.equal(client.inspect().pending_requests, 0);
  assert.equal(client.inspect().pending_server_requests, 0); assert.equal(client.inspect().notification_waiters, 0);
  assert.deepEqual(broker.snapshot(), []);
});
test('RPC attachment after owned transport close cannot miss its earlier closing signal', async t => {
  const transport = fakeTransport(); transport.inspect = () => ({kind: 'fake', closing: true});
  const client = createAppServerRpcClient({transport}); t.after(() => client.close());
  await assert.rejects(client.request('turn/start', {}), error => error.code === 'rpc.transport-closed');
  assert.equal(client.inspect().closed, true); assert.equal(client.inspect().pending_requests, 0);
});
test('actual spawned transport publishes closing once before reentrant RPC cleanup', async t => {
  const child = terminalChild(); let kills = 0;
  child.kill = signal => {kills++; child.signalCode = signal; child.emit('close', null, signal); return true;};
  const transport = spawnAppServerRpcTransport({command: 'fixture', spawn_impl: () => child}), sent = jsonLines(child.stdin);
  const client = createAppServerRpcClient({transport}); t.after(() => client.close());
  const waiting = client.request('turn/start', {});
  const rejected = assert.rejects(waiting, error => error.code === 'rpc.transport-closed'); await sent.next();
  let cleanup; client.events.once('failure', () => {cleanup = client.close();});
  await transport.close(); await rejected; await cleanup; await transport.close();
  assert.equal(kills, 1); assert.equal(transport.inspect().reaped, true); assert.equal(client.inspect().pending_requests, 0);
});

test("shared RPC client observes a transport failure retained before attachment", async () => {
  const transport = fakeTransport();
  const retained = new AppServerRpcError("rpc.transport-exited", "provider exited before attachment");
  transport.get_failure = () => retained;
  const client = createAppServerRpcClient({transport});
  await assert.rejects(client.initialize({}), /provider exited before attachment/);
  assert.equal(client.inspect().failure, retained.message);
});
