import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {spawn, spawnSync} from "node:child_process";
import {EventEmitter} from "node:events";
import {once} from "node:events";
import {createServer} from "node:net";
import {chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {decide, MAX_INPUT_BYTES} from "../src/decision-cli.mjs";
import {checkoutRoot, preparePromptRequest, promptHook} from "../src/prompt-hook.mjs";
import {loadPromptContinuationBinding} from "../src/prompt-continuation-binding.mjs";
import {createHookEventSession} from "../src/hook-event-session.mjs";
import {startHostedHookControl} from "../src/hosted-hook-control.mjs";
import {digestValue} from "../packages/codex-app-server-wrapper/src/canonical.mjs";
import {GATEWAY_CONNECTED_SCHEMA, GATEWAY_DELIVERY_SCHEMA} from "../packages/codex-app-server-wrapper/src/gateway.mjs";

const cli = new URL("../bin/are.mjs", import.meta.url).pathname;
const callback = new URL("../bin/are-hook-callback.mjs", import.meta.url).pathname;
const sha = value => createHash("sha256").update(value).digest("hex");
const reseal = (value, key = "binding_digest") => {const {[key]: ignored, ...material} = value; value[key] = digestValue(material); return value;};
const evidence = result => JSON.parse(result.stdout.hookSpecificOutput.additionalContext.split("\n").at(-1));
function fixture(reply = "continue") {
  const event = {hook_event_name: "UserPromptSubmit", session_id: "native-thread", turn_id: "native-turn",
    cwd: checkoutRoot, prompt: reply};
  const scope = {objective_kind: "implement", requested_effects: ["implementation"],
    target_refs: ["bounded-tests"], constraints: ["Offline tests only; no launches or provider calls"]};
  // Ordinary CLI identity deliberately differs from the hook's derived IDs.
  const seed = {schema_version: "are.cli-request/v1", session_id: "existing-cli-session", request_id: "original-request",
    request: {raw_request: "Implement the bounded tests", ...scope,
      field_postures: {request_id: "inferred", raw_request: "explicit", objective_kind: "explicit",
        requested_effects: "inferred", target_refs: "inferred", constraints: "inferred", evidence_refs: "absent"}}};
  const route = decide("route", seed);
  assert.equal(route.kind, "direct");
  const continuation = decide("continue", {...seed, previous_receipt: route.receipt, continuation: {
    completion: {completion_id: "source-unit-done", status: "completed", continuation_required: true, evidence_refs: ["offline-fixture"]},
    options: [{option_id: "run-tests", route_id: "CA2-ROUTE-IMPLEMENT", effect_classes: scope.requested_effects,
      reversible: true, owner_gate_ref: "Original implementation request"}],
    next_action: {objective_id: "original-objective", action_id: "run-tests", description: "Run bounded offline tests",
      scope, authorization_ref: "user:original-request"}}});
  const handoff = structuredClone(continuation.result.handoff);
  assert.ok(handoff);
  const binding = reseal({schema_version: "are.prompt-continuation-binding/v1", authority_effect: "none",
    session_id: event.session_id, turn_id: event.turn_id, cwd: event.cwd,
    cli_session_id: seed.session_id, reply_request_id: "reply-request", reply_sha256: sha(reply),
    continuation_context: {handoff,
      host_state: {session_id: seed.session_id, status: "active", active_handoff_digests: [handoff.handoff_digest]},
      semantic_assessment: {schema_version: "are.semantic-continuation-assessment/v1", session_id: seed.session_id,
        reply_request_id: "reply-request", reply_sha256: sha(reply), handoff_digest: handoff.handoff_digest,
        decision: "continue", scope_changed: false, assessment_source: "caller-semantic"}}});
  return {event, binding, scope};
}
function run(args, event) {
  return spawnSync(process.execPath, [cli, "hook", ...args], {input: event ? JSON.stringify(event) : undefined,
    encoding: "utf8", timeout: 30000});
}
function privateFile(t, value) {
  const directory = mkdtempSync(join(tmpdir(), "are-prompt-continuation-"));
  t.after(() => rmSync(directory, {recursive: true, force: true}));
  const path = join(directory, "binding.json");
  writeFileSync(path, JSON.stringify(value), {mode: 0o600});
  return {directory, path};
}

test('trusted selected hook root supports a portable workspace without removing path containment or rewriting raw reply',t=>{
  const {event,binding}=fixture('do next'),{directory}=privateFile(t,{});
  event.cwd=directory;binding.cwd=directory;reseal(binding);
  const session=createHookEventSession({checkoutRoot:directory,enforce_supported_tool_blocks:true,prompt_context_for_event:()=>binding});
  const result=session.observe(event);assert.equal(result.ok,true,JSON.stringify(result));
  const request=preparePromptRequest(event,{checkoutRoot:directory,prompt_context:binding});
  assert.equal(request.request.raw_request,'do next');assert.equal(request.request.objective_kind,null);
  assert.equal(request.request.field_postures.objective_kind,'absent');
  assert.equal(createHookEventSession({prompt_context_for_event:()=>binding}).observe(event).ok,false,
    'Default build checkout containment is not silently replaced.');
  const foreign={...event,turn_id:'foreign-turn',cwd:checkoutRoot};
  const foreignBinding=reseal({...structuredClone(binding),turn_id:foreign.turn_id,cwd:foreign.cwd});
  assert.equal(createHookEventSession({checkoutRoot:directory,prompt_context_for_event:()=>foreignBinding}).observe(foreign).ok,false,
    'An incoming event cannot select or escape the trusted root.');
  for(const checkoutRoot of [null,'relative',3,{}])assert.throws(()=>createHookEventSession({checkoutRoot}),/checkout-root-invalid/);
});
async function invoke(path, event, modes = ["--fail-closed-tools", "--fail-closed-bound-prompts"]) {
  const child = spawn(process.execPath, [callback, path, ...modes], {stdio: ["pipe", "pipe", "pipe"]});
  let stdout = "", stderr = "";
  child.stdout.on("data", bytes => {stdout += bytes;}); child.stderr.on("data", bytes => {stderr += bytes;});
  child.stdin.end(JSON.stringify(event));
  const status = await new Promise((resolve, reject) => {child.once("error", reject); child.once("exit", resolve);});
  return {status, stdout, stderr};
}

test("bound hook reuses an ordinary CLI handoff without changing raw input or inference posture", () => {
  const {event, binding, scope} = fixture("  sim, continue\n");
  const original = structuredClone({event, binding});
  const request = preparePromptRequest(event, {prompt_context: binding});
  assert.equal(request.session_id, binding.cli_session_id);
  assert.equal(request.request_id, binding.reply_request_id);
  assert.equal(request.request.raw_request, event.prompt);
  assert.equal(request.request.objective_kind, null);
  assert.equal(request.request.field_postures.objective_kind, "absent");
  assert.deepEqual(request.request.requested_effects, []);
  const route = decide("route", request);
  assert.deepEqual(route.result.continuation_resolution.scope, scope);
  const result = promptHook(event, {prompt_context: binding});
  assert.equal(result.exit_code, 0, result.stderr);
  const value = evidence(result);
  assert.equal(value.mode, "bound-continuation");
  assert.equal(value.route_contract.route_id, "CA2-ROUTE-IMPLEMENT");
  assert.equal(value.context_kind, "direct");
  assert.match(value.continuation_binding_digest, /^[a-f0-9]{64}$/);
  const output = JSON.stringify(result.stdout);
  for (const privateText of [event.prompt, binding.cli_session_id, binding.reply_request_id, "user:original-request"]) {
    assert.equal(output.includes(privateText), false);
  }
  assert.deepEqual({event, binding}, original);
});

test("native event cannot supply or widen continuation context; default hook stays advisory", () => {
  const {event, binding} = fixture();
  assert.equal(promptHook({...event, continuation_context: binding.continuation_context}).exit_code, 1);
  const unbound = promptHook(event);
  assert.equal(unbound.exit_code, 0); assert.equal(unbound.stdout.decision, undefined);
  assert.notEqual(evidence(unbound).engine_kind, "direct");
});

test("exact native identity, prompt and cwd mismatches withhold the bound prompt", () => {
  const {event, binding} = fixture();
  for (const change of [{session_id: "other-thread"}, {turn_id: "other-turn"}, {prompt: "do something else"},
    {cwd: join(checkoutRoot, "agent-routing")}, {cwd: "/tmp"}]) {
    const result = promptHook({...event, ...change}, {prompt_context: binding});
    assert.equal(result.exit_code, 2); assert.equal(result.stdout.decision, "block");
  }
});

test("shared CLI rejects invalid scope, state, semantics, mapping and source even with a resealed transport", () => {
  const {event, binding} = fixture();
  const changes = [
    b => {b.continuation_context.host_state.status = "consumed";},
    b => {b.continuation_context.host_state.active_handoff_digests = [];},
    b => {b.continuation_context.host_state.active_handoff_digests = ["a", "b"];},
    b => {b.continuation_context.semantic_assessment.decision = "stop";},
    b => {b.continuation_context.semantic_assessment.decision = "uncertain";},
    b => {b.continuation_context.semantic_assessment.scope_changed = true;},
    b => {b.continuation_context.semantic_assessment.reply_sha256 = "0".repeat(64);},
    b => {b.cli_session_id = "other-cli-session";},
    b => {b.reply_request_id = "other-reply";},
    b => {b.continuation_context.handoff.next_action.scope.target_refs = ["unapproved-target"]; reseal(b.continuation_context.handoff, "handoff_digest");},
    b => {b.continuation_context.handoff.decision_profile_digest = "0".repeat(64); reseal(b.continuation_context.handoff, "handoff_digest");},
    b => {b.continuation_context.handoff.source_receipt.receipt_digest = "0".repeat(64); reseal(b.continuation_context.handoff, "handoff_digest");},
  ];
  for (const change of changes) {
    const altered = structuredClone(binding); change(altered); reseal(altered);
    const result = promptHook(event, {prompt_context: altered});
    assert.equal(result.exit_code, 2, JSON.stringify(altered)); assert.equal(result.stdout.decision, "block");
  }
  const drift = promptHook(event, {prompt_context: binding, decide: () => ({ok: false, kind: "block", reason_codes: ["source-drift"]})});
  assert.equal(drift.exit_code, 2);
});

test("read-only CLI binding survives process restart and rejects stale, absent, unsafe or oversized files", t => {
  const {event, binding} = fixture(), {path, directory} = privateFile(t, binding);
  const bytes = readFileSync(path, "utf8");
  const first = run(["prompt", path], event), second = run(["prompt", path], event);
  assert.equal(first.status, 0, first.stderr); assert.equal(second.stdout, first.stdout);
  assert.equal(readFileSync(path, "utf8"), bytes);
  assert.equal(run(["prompt", path], {...event, turn_id: "next-turn"}).status, 2);
  assert.equal(run(["prompt", join(directory, "missing.json")], event).status, 2);
  const alias = join(directory, "alias.json"); symlinkSync(path, alias);
  assert.throws(() => loadPromptContinuationBinding(alias), /hook.prompt-continuation/);
  chmodSync(path, 0o644);
  assert.equal(run(["prompt", path], event).status, 2);
  chmodSync(path, 0o600);
  writeFileSync(path, "x".repeat(MAX_INPUT_BYTES + 1));
  assert.equal(run(["prompt", path], event).status, 2);
});

test("CLI candidate config quotes only a private binding path and installs nothing", t => {
  const {event, binding} = fixture(), {path} = privateFile(t, binding);
  const result = run(["config", path]);
  assert.equal(result.status, 0, result.stderr);
  const config = JSON.parse(result.stdout);
  assert.deepEqual(Object.keys(config.hooks), ["UserPromptSubmit"]);
  const command = config.hooks.UserPromptSubmit[0].hooks[0].command;
  assert.equal(command.includes(event.prompt), false);
  const executed = spawnSync("/bin/sh", ["-c", command], {input: JSON.stringify(event), encoding: "utf8"});
  assert.equal(executed.status, 0, executed.stderr);
  assert.equal(JSON.parse(executed.stdout).hookSpecificOutput.hookEventName, "UserPromptSubmit");
});

test("hook session snapshots admitted continuation for replay/tools/native completion, never invents effect scope", () => {
  const {event, binding} = fixture(); let calls = 0;
  const session = createHookEventSession({enforce_supported_tool_blocks: true, prompt_context_for_event: () => {calls++; return binding;}});
  const first = session.observe(event); assert.equal(first.ok, true);
  binding.continuation_context.host_state.status = "consumed";
  assert.equal(session.observe(event).replayed, true); assert.equal(calls, 1);
  const tool = session.observe({hook_event_name: "PreToolUse", session_id: event.session_id, turn_id: event.turn_id,
    cwd: event.cwd, tool_name: "exec_command", tool_use_id: "tool-1", tool_input: {cmd: "touch arbitrary-target"}});
  assert.equal(tool.ok, false);
  assert.ok(tool.decision.reason_codes.includes("cli.effect-outside-confirmed-scope"));
  assert.notEqual(tool.stdout.hookSpecificOutput.permissionDecision, "allow");
  const terminal = {method: "turn/completed", params: {threadId: event.session_id, turn: {id: event.turn_id, status: "completed"}}};
  const completed = session.observe(terminal);
  assert.equal(completed.completion_scope, "native-turn-only");
  assert.equal(session.observe(terminal).replayed, true);
  assert.equal(session.releaseCompleted(event.session_id, event.turn_id), true);
  assert.equal(session.observe({...event, turn_id: "new-turn"}).ok, false);
});

test("same-connection callback transports verified context and preserves block on consumed context, bridge loss and missing binding", async t => {
  const {event, binding} = fixture(), {directory} = privateFile(t, binding);
  const path = join(directory, "connection.json"), events = new EventEmitter(); let failed = false;
  const rpc = {events, inspect: () => ({closed: false, failure: failed ? "lost" : null, transport: {connected: !failed}})};
  const control = await startHostedHookControl({rpc_client: rpc, connection_path: path,
    owns_session: id => id === event.session_id, prompt_context_for_event: () => binding});
  t.after(() => control.close());
  const first = await invoke(path, event);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(JSON.parse(first.stdout).hookSpecificOutput.hookEventName, "UserPromptSubmit");
  const observations = []; control.events.on("hook-observation", value => observations.push(value));
  events.emit("notification", {method: "turn/completed", params: {threadId: event.session_id, turn: {id: event.turn_id, status: "completed"}}});
  assert.equal(observations[0].completion_scope, "native-turn-only");
  binding.continuation_context.host_state.status = "consumed"; binding.turn_id = "turn-2"; reseal(binding);
  const withheld = await invoke(path, {...event, turn_id: "turn-2"});
  assert.equal(withheld.status, 2); assert.equal(JSON.parse(withheld.stdout).decision, "block");
  failed = true; events.emit("failure", new Error("lost"));
  const disconnected = await invoke(path, event);
  assert.equal(disconnected.status, 2); assert.equal(JSON.parse(disconnected.stdout).decision, "block");
  await control.close(); assert.equal(existsSync(path), false);
  const missing = await invoke(path, event);
  assert.equal(missing.status, 2); assert.equal(JSON.parse(missing.stdout).decision, "block");
});

test("bound callback mode cannot silently accept an ordinary advisory prompt bridge", async t => {
  const {event, binding} = fixture(), {directory} = privateFile(t, binding), path = join(directory, "connection.json");
  const events = new EventEmitter();
  const control = await startHostedHookControl({rpc_client: {events, inspect: () => ({transport: {connected: true}})},
    connection_path: path, owns_session: () => true});
  t.after(() => control.close());
  const reply = await invoke(path, {...event, prompt: "Explain the repository routing architecture"});
  assert.equal(reply.status, 2); assert.equal(JSON.parse(reply.stdout).decision, "block");
});

test("configured host context cannot silently fall back when its provider is empty or throws", () => {
  const {event} = fixture();
  for (const provider of [() => undefined, () => null, () => {throw new Error("private provider diagnostic");}]) {
    const session = createHookEventSession({prompt_context_for_event: provider});
    const result = session.observe(event);
    assert.equal(result.ok, false); assert.equal(result.stdout.decision, "block");
    assert.equal(JSON.stringify(result).includes("private provider diagnostic"), false);
    assert.equal(session.size(), 0);
  }
});

test("owned client CLI forwards the private binding on its one fixture gateway connection without starting a model turn", async t => {
  const {event, binding} = fixture(), {path: contextPath, directory} = privateFile(t, binding);
  const socketPath = join(directory, "gateway.sock"), connectionPath = join(directory, "connection.json");
  const methods = []; let connected = null, child = null, sequence = 0;
  const server = createServer(socket => {
    connected = socket; let buffer = "", handshaken = false;
    socket.on("data", chunk => {
      buffer += chunk.toString("utf8");
      for (let end; (end = buffer.indexOf("\n")) >= 0;) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        if (!line) continue;
        const message = JSON.parse(line);
        if (!handshaken) {
          handshaken = true;
          socket.write(JSON.stringify({schema_version: GATEWAY_CONNECTED_SCHEMA, ok: true, consumer_id: "codex:human-chat",
            lane: "interaction-bound", backend_adapter_id: "codex-app-server/v1", resumed: false,
            continuity: {resume_token: "fixture-only", acknowledged_through: 0}, authority_effect: "none"}) + "\n");
          continue;
        }
        if (message.schema_version) continue;
        methods.push(message.method);
        if (["initialize", "cyberalchemy/learning/status", "thread/start"].includes(message.method)) {
          const result = message.method === "initialize" ? {platformFamily: "unix", userAgent: "fixture"}
            : message.method === "thread/start" ? {thread: {id: event.session_id}, instructionSources: []} : {available: false};
          socket.write(JSON.stringify({schema_version: GATEWAY_DELIVERY_SCHEMA, sequence: ++sequence,
            message: {jsonrpc: "2.0", id: message.id, result}}) + "\n");
        }
      }
    });
  });
  await new Promise(done => server.listen(socketPath, done));
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, "exit"); child.kill("SIGTERM"); await stopped;
    }
    connected?.destroy(); await new Promise(done => server.close(done));
  });
  const client = new URL("../packages/codex-app-server-wrapper/bin/are-codex-windows-client.mjs", import.meta.url).pathname;
  child = spawn(process.execPath, [client, "--socket", socketPath, "--repository-root", checkoutRoot,
    "--hook-connection-file", connectionPath, "--hook-prompt-context-file", contextPath,
    "--port", "0", "--token", "offline-fixture-token"], {stdio: ["ignore", "ignore", "pipe"]});
  const ready = await new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => reject(new Error("fixture client startup timed out")), 5000);
    child.once("error", error => {clearTimeout(timer); reject(error);});
    child.once("exit", code => {clearTimeout(timer); reject(new Error(`fixture client exited: ${code}; ${buffer}`));});
    child.stderr.on("data", chunk => {
      buffer += chunk.toString("utf8"); const end = buffer.indexOf("\n");
      if (end < 0) return; clearTimeout(timer);
      try {resolve(JSON.parse(buffer.slice(0, end)));} catch (error) {reject(error);}
    });
  });
  assert.equal(ready.schema_version, "are.codex-windows-client-ready/v1");
  const created = await fetch(`${ready.url}api/threads`, {method: "POST",
    headers: {authorization: "Bearer offline-fixture-token", "content-type": "application/json"},
    body: JSON.stringify({cwd: checkoutRoot, requestKey: "thread:continuation-fixture"})});
  assert.equal(created.status, 201);
  assert.equal((await created.json()).value.thread.id, event.session_id);
  const prompt = await invoke(connectionPath, event);
  assert.equal(prompt.status, 0, prompt.stderr);
  assert.equal(evidence({stdout: JSON.parse(prompt.stdout)}).mode, "bound-continuation");
  const tool = await invoke(connectionPath, {hook_event_name: "PreToolUse", session_id: event.session_id, turn_id: event.turn_id,
    cwd: event.cwd, tool_name: "exec_command", tool_use_id: "unclassified-tool", tool_input: {cmd: "touch arbitrary-target"}});
  assert.equal(tool.status, 2);
  assert.equal(methods.filter(method => method === "initialize").length, 1);
  assert.equal(methods.filter(method => method === "thread/start").length, 1);
  assert.equal(methods.filter(method => method === "turn/start").length, 0);
  assert.equal(readFileSync(contextPath, "utf8"), JSON.stringify(binding));
});
