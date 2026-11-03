import assert from "node:assert/strict";
import {execFileSync, spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtemp, readFile, rm, truncate, writeFile} from "node:fs/promises";
import {lstatSync} from "node:fs";
import {createHash} from 'node:crypto';
import {createServer} from "node:http";
import {tmpdir} from "node:os";
import {isAbsolute, join} from "node:path";
import {nativeTest as test, deferNativeDshModule} from './fixtures/native-test-policy.mjs';
import {fileURLToPath} from "node:url";
import {readAdapterObservation}
  from "../../codex-app-server-wrapper/src/adapter-observation-client.mjs";
import {hostPlanFixture, panelNames, advanceHostPlanFixture, fullHostPlanFixture, finishingHostPlanFixture, replaceHostPlanFixture} from "./fixtures/host-plan-selection.mjs";
import {verifyReasoningStateLog} from '../../reasoning-state-runtime/index.mjs';
import {recoverOwnedPlannedSingle} from './fixtures/owned-model-context.mjs';
import {observeGatewayEvolutionSignals} from '../../evolution-runtime/src/gateway-signal-observer.mjs';

const schema = "are.dsh-host-owned-graph-probe/v1";
const fixture = fileURLToPath(new URL("./fixtures/web-host-owned-graph-probe.mjs", import.meta.url));
const manifest = fileURLToPath(new URL("../config/dsh-web-are-host-owned-canary-graph-manifest.v1.json", import.meta.url));
const preparedUiExe = process.env.ARE_TEST_WINDOWS_DSH_PREPARED_UI_EXE;
const preparedUiProbe = process.env.ARE_TEST_WINDOWS_DSH_PREPARED_UI_PROBE;
const companionBrowserJoin = process.env.ARE_DSH_COMPANION_BROWSER_JOIN === '1';
if (process.env.ARE_DSH_COMPANION_BROWSER_JOIN !== undefined && !companionBrowserJoin) {
  throw new Error('DSH Companion browser join requires the explicit test value 1.');
}
if (preparedUiExe || preparedUiProbe) {
  assert.ok(preparedUiExe && preparedUiProbe,
    "Prepared Windows Companion test requires both its executable and an explicitly selected UI probe");
  assert.ok(isAbsolute(preparedUiProbe) && preparedUiProbe.endsWith(".mjs"),
    "Prepared Windows Companion probe must be an absolute .mjs file");
  const stat = lstatSync(preparedUiProbe);
  assert.ok(stat.isFile() && !stat.isSymbolicLink(), "Prepared Windows Companion probe must be a regular file");
}

for (const [ackLoss, selectedPlan, advancePlan, replacePlan, research, noAnswer, learningMode, finishingPlan, finishingMigration, evolutionSignals, capacityFault] of [[false, false, false], [true, false, false], [false, true, false], [true, true, false], [true, true, true], [true, true, false, true], [true, true, false, true, true], [false, false, false, false, false, true], [true, true, false, true, true, false, 'apply-scoped'], [true, true, false, false, false, false, undefined, true], [true, true, false, true, false, false, undefined, false, true], [true, true, false, true, true, false, undefined, false, true], [true, true, false, false, true, false, 'apply-scoped', true], [true, true, false, false, false, false, 'observe', true], [true, true, false, false, false, false, 'observe', true, false, true], [true, true, false, false, false, false, 'observe', true, false, true, true]]) {
test(`qualified Host-owned Web objective completes ${learningMode ? 'three' : 'two'} native no-tool turns ${ackLoss ? "after ACK loss and fresh Host resume" : "with ACK"}${finishingMigration ? " migrating original30 to whole-finishing35" : finishingPlan ? " retaining all35 finishing obligations" : replacePlan ? " replacing the full 30-obligation parent plan" : advancePlan ? " advancing the selected parent plan" : selectedPlan ? " retaining the full selected parent plan" : " without plan selection"}${research ? ' with a v3 Research context' : ''}${noAnswer ? ' with an unanswered first completion' : ''}${learningMode === 'observe' ? ' with native Observe feedback across restart and retraction' : learningMode ? ' with native reviewed learning across restart and retraction' : ''}${evolutionSignals ? ' and Evolution candidate provenance' : ''}${capacityFault ? ' with candidate projection capacity failure' : ''}`,
  {timeout: 600_000}, async context => {
    if (companionBrowserJoin) assert.ok(finishingPlan && !research && (!learningMode || learningMode === 'observe'),
      'The explicit browser join requires the ordinary or Observe finishing35 native variant.');
    const home = await mkdtemp(join(tmpdir(), "are-dsh-host-owned-turn-"));
    const plan = selectedPlan ? (finishingPlan ? finishingHostPlanFixture(home)
      : replacePlan ? fullHostPlanFixture(home) : hostPlanFixture(home)) : null;
    let requests = 0;
    const modelContexts = [];
    const wireContexts = [];
    const wireContextBytes = [];
    const applyingLearning = learningMode === 'apply-scoped';
    let learningReview, learningPut, learningMessageId, evolutionBeforeRestart;
    let providerError;
    let providerEnteredResolve;
    let releaseProvider;
    const providerEntered = new Promise(resolve => { providerEnteredResolve = resolve; });
    const providerReleased = new Promise(resolve => { releaseProvider = resolve; });
    const mock = createServer(async (request, response) => {
      try {
        assert.equal(request.method, "POST");
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        assert.deepEqual((body.tools ?? []).map((tool) => tool.function?.name ?? tool.name), []);
        assert.ok(body.messages.some((message) => message.role === "system"
          && /are\.dsh-web-model-context\/v[23]/.test(JSON.stringify(message))),
        "model request must contain the ARE-selected context");
        const contextText = body.messages.filter(message => message.role === "system")
          .flatMap(message => typeof message.content === "string" ? [message.content]
            : (message.content ?? []).map(part => part.text).filter(Boolean))
          .find(text => /are\.dsh-web-model-context\/v[23]/.test(text));
        assert.ok(Buffer.byteLength(contextText) <= 32768);
        wireContextBytes.push(Buffer.byteLength(contextText));
        const wire = JSON.parse(contextText);
        wireContexts.push(wire);
        modelContexts.push(recoverOwnedPlannedSingle(wire));
        requests += 1;
        if (!ackLoss || companionBrowserJoin && requests === 1) {
          providerEnteredResolve();
          await providerReleased;
        }
        const event = {id: "are-local-turn", object: "chat.completion.chunk", model: body.model,
          choices: [{index: 0, delta: {role: "assistant", content: noAnswer && requests === 1 ? "" : "local qualified reply"},
            finish_reason: "stop"}],
          usage: {prompt_tokens: 8, completion_tokens: 5, total_tokens: 13}};
        response.writeHead(200, {"content-type": "text/event-stream"});
        response.end(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`);
      } catch (error) {
        providerError = error;
        response.writeHead(500).end();
      }
    });
    await new Promise((done, reject) => {
      mock.once("error", reject);
      mock.listen(0, "127.0.0.1", done);
    });
    const address = mock.address();
    const hostEnv = {...process.env, DSH_HOME: home, DSH_TELEMETRY_DISABLED: "1", NO_COLOR: "1",
      ARE_DSH_TEST_EVOLUTION_SIGNALS: evolutionSignals ? '1' : '0',
      ARE_DSH_USE_JOURNAL_WORKER: "1",
      ARE_DSH_TEST_PLAN_SELECTION: JSON.stringify(plan?.descriptor ?? null),
      ARE_DSH_TEST_OBSERVATION: "1",
      ARE_ADAPTER_OBSERVATION_TOKEN: "dsh-native-preparation-ui-test-token-".repeat(2),
      ARE_DSH_HOST_MANIFEST: manifest,
      ARE_DSH_MOCK_BASE_URL: `http://127.0.0.1:${address.port}/v1`,
      ARE_DSH_MOCK_API_KEY: "local-test-only-not-a-secret",
      // Never inherit a private learning mode into ordinary probe variants.
      ARE_DSH_TEST_LEARNING_MODE: learningMode,
      ...(ackLoss ? {ARE_DSH_DROP_PROMPT_ACK: "1"} : {})};
    const child = spawn(process.execPath, [fixture], {
      stdio: ["ignore", "pipe", "pipe", "ipc"],
      detached: process.platform !== "win32",
      env: hostEnv,
    });
    let restarted;
    let companionProbe;
    let stdout = "";
    let stderr = "";
    let ready;
    const verificationPhases = ['verifying-runtime', 'verifying-source-pins',
      'verifying-static-imports', 'verifying-installed-packages', 'starting-qualified-host'];
    let verificationPhase = 'not-reported';
    const pending = new Map();
    child.stdout.on("data", (chunk) => { stdout = (stdout + chunk).slice(-4096); });
    child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-4096); });
    child.on("message", (message) => {
      if (message?.schema_version !== schema) return;
      if (message.kind === 'verification-stage' && verificationPhases.includes(message.phase)) {
        verificationPhase = message.phase;
      }
      if (message.kind === "ready" || message.kind === "fatal") ready = message;
      if (message.kind === "response") {
        pending.get(message.request_key)?.(message.result);
        pending.delete(message.request_key);
      }
    });
    const command = (key, kind, extra = {}) => new Promise((resolveResult, reject) => {
      const timer = setTimeout(() => { pending.delete(key); reject(new Error(`${kind} timed out`)); }, 15_000);
      pending.set(key, (result) => { clearTimeout(timer); resolveResult(result); });
      child.send({schema_version: schema, request_key: key, command: kind, ...extra});
    });
    const signal = (target, name) => {
      try {
        if (process.platform !== "win32" && Number.isSafeInteger(target.pid)) process.kill(-target.pid, name);
        else target.kill(name);
      } catch (error) { if (error?.code !== "ESRCH") throw error; }
    };
    const verifyReadTimeParity = async (endpoint, observation, phase, pendingCount = 0) => {
      // Drift only a declared byte-for-byte source copy in this test's home.
      // Reads must neither adopt a changed source nor create dispatch/owner events.
      const source = join(home, plan.selection.source_refs[5].source_ref);
      const original = await readFile(source);
      const ownerPaths = [join(home, 'gateway.jsonl'), join(home, 'gateway.jsonl.objectives.jsonl')];
      const before = await Promise.all(ownerPaths.map(path => readFile(path)));
      const requestCount = requests;
      const originalAgent = observation.dsh_web_activity.agents[0];
      assert.equal(originalAgent.are_plan_head.sources, 'verified-at-read');
      assert.equal(plan.selection.source_refs.length, 12);
      await companionProbe?.inspect(observation, `${phase}:verified`, pendingCount);
      try {
        await writeFile(source, Buffer.concat([original, Buffer.from('\nDisposable source drift.\n')]));
        const drift = await readAdapterObservation({socket_path: endpoint,
          token: hostEnv.ARE_ADAPTER_OBSERVATION_TOKEN});
        assert.equal(drift.runtime_epoch_id, observation.runtime_epoch_id);
        assert.deepEqual(drift.dsh_web_activity, {...observation.dsh_web_activity,
          agents: [{...originalAgent, are_plan_head: {...originalAgent.are_plan_head,
            sources: 'unverified-at-read'}}]});
        await companionProbe?.inspect(drift, `${phase}:drift`, pendingCount);
        assert.equal(requests, requestCount, 'Source verification must not dispatch a model request.');
        assert.deepEqual(await Promise.all(ownerPaths.map(path => readFile(path))), before,
          'Source drift reads must leave exact gateway and objective journal bytes unchanged.');
      } finally { await writeFile(source, original); }
      const restored = await readAdapterObservation({socket_path: endpoint,
        token: hostEnv.ARE_ADAPTER_OBSERVATION_TOKEN});
      assert.deepEqual(restored.dsh_web_activity, observation.dsh_web_activity);
      await companionProbe?.inspect(restored, `${phase}:restored`, pendingCount);
      assert.equal(requests, requestCount);
      assert.deepEqual(await Promise.all(ownerPaths.map(path => readFile(path))), before,
        'Restored-source reads must not append owner records or dispatch receipts.');
      context.diagnostic(JSON.stringify({dsh_read_time_parity: phase,
        source_postures: ['verified-at-read', 'unverified-at-read', 'verified-at-read'],
        finishing_obligations: 35, open_decisions: 11, source_files: 12,
        retained_plan_unchanged: true, owner_journal_bytes_unchanged: true,
        read_provider_requests: requests - requestCount, native_ui_join: false,
        production_projection_browser_join: Boolean(companionProbe), installed_native_ui: false}));
    };
    try {
      if (companionBrowserJoin) {
        // Optional construction observer, never a DSH-only distribution dependency.
        // Its exact sources are separately hashed by the join receipt. Like the
        // optional DSH tests in Core, no literal mandatory import edge is added.
        const observerUrl = new URL(['..', '..', '..', 'apps', 'desktop-companion',
          'scripts', learningMode === 'observe' ? 'test-observe-owner-browser.mjs' : 'test-dsh-owner-browser.mjs'].join('/'), import.meta.url);
        const observer = await import(observerUrl.href);
        companionProbe = learningMode === 'observe' ? await observer.createObserveOwnerBrowserProbe('dsh')
          : await observer.createDshOwnerBrowserProbe();
      }
      const deadline = Date.now() + 240_000;
      let launched;
      while (Date.now() < deadline && child.exitCode === null) {
        launched = stdout.match(/dsh web: (http:\/\/[^\s]+)/u)?.[1];
        if (launched && ready) break;
        await new Promise((done) => setTimeout(done, 50));
      }
      assert.equal(ready?.kind, "ready", ready?.reason_code
        ?? `initial readiness stage=${verificationPhase}; exit=${child.exitCode}; `
          + stderr.replaceAll(/token=[^\s]+/gu, "token=[redacted]"));
      assert.ok(launched, "qualified Web Host did not publish a loopback URL");
      assert.equal(ready.receipt.state, "qualified");
      const url = new URL(launched);
      assert.equal(url.hostname, "127.0.0.1");
      const login = await fetch(url, {redirect: "manual"});
      const cookie = login.headers.get("set-cookie")?.split(";", 1)[0];
      assert.ok(cookie, `token exchange failed: ${login.status}`);
      const rpc = async (method, request, rpcId) => {
        const response = await fetch(new URL(`/api/session/${method}`, url), {
          method: "POST", headers: {"content-type": "application/json", cookie, origin: url.origin},
          body: JSON.stringify({type: "client-request", rpcId, method: `session/${method}`,
            payload: {args: method === "list" ? {_request: request} : {request}}}),
        });
        assert.equal(response.status, 200);
        return response.json();
      };
      assert.match(ready.workspace_id, /^[0-9a-f-]+$/u);
      const created = await rpc("create", {workspaceId: ready.workspace_id}, "canary-create");
      assert.equal(created.result?.ok, true, JSON.stringify(created.result));
      const sessionId = created.result.value.sessionId;
      const before = await command("before", "session-state", {session_id: sessionId});
      assert.equal(before.binding.status, "active");
      assert.equal(before.native_turn_state, "not-started");
      assert.deepEqual(before.model_tool_names, []);
      const idleObservation = await readAdapterObservation({
        socket_path: ready.observation_endpoint, token: hostEnv.ARE_ADAPTER_OBSERVATION_TOKEN});
      assert.equal(idleObservation.dsh_web_activity.active_agent_count, 1);
      assert.equal(idleObservation.dsh_web_activity.agents[0].are_preparation, undefined);
      const followed = ackLoss || noAnswer ? null : command("follow-visible", "follow-visible-reply",
        {session_id: sessionId});
      const prompt = await rpc("prompt", {sessionId, requestId: "canary-prompt", mode: "queue",
        content: [{type: "text", text: research ? 'Research runtime recovery.' : "explain ARE routing architecture"}]}, "canary-prompt-rpc");
      assert.equal(prompt.result?.ok, !ackLoss, JSON.stringify(prompt.result));
      if (ackLoss) assert.match(JSON.stringify(prompt.result), /fixture-ack-lost/u,
        `Unexpected admission refusal; bounded Host diagnostics: ${stderr.replaceAll(/token=[^\s]+/gu, 'token=[redacted]')}`);
      else assert.equal(prompt.result.value?.accepted, true);
      if (!ackLoss || companionProbe) {
        await Promise.race([providerEntered, new Promise((_, reject) =>
          setTimeout(() => reject(new Error("mock provider did not receive the model request")), 15_000))]);
        const openDeadline = Date.now() + 15_000;
        let open;
        while (Date.now() < openDeadline) {
          open = await command(`open-${Date.now()}`, "session-state", {session_id: sessionId});
          if (open.native_turn_state === "open-observed") break;
          await new Promise(done => setTimeout(done, 50));
        }
        assert.equal(open?.native_turn_state, "open-observed");
        assert.equal(open.turn_end_count, 0);
        if (companionProbe) {
          const ownerPaths = [join(home, 'gateway.jsonl'), join(home, 'gateway.jsonl.objectives.jsonl')];
          const ownerBytes = await Promise.all(ownerPaths.map(path => readFile(path)));
          const requestCount = requests;
          const active = await readAdapterObservation({socket_path: ready.observation_endpoint,
            token: hostEnv.ARE_ADAPTER_OBSERVATION_TOKEN});
          await companionProbe.inspect(active, 'first-host:active', 0);
          assert.equal(requests, requestCount, 'Active-thread observation must not request another model turn.');
          assert.deepEqual(await Promise.all(ownerPaths.map(path => readFile(path))), ownerBytes,
            'Active-thread dashboard reads must not append gateway or objective journal records.');
        }
        releaseProvider();
      }
      const turnDeadline = Date.now() + 30_000;
      let state;
      while (Date.now() < turnDeadline) {
        state = await command(`state-${Date.now()}`, "session-state", {session_id: sessionId});
        if (state.turn_end_count > 0 && requests > 0) break;
        await new Promise((done) => setTimeout(done, 50));
      }
      assert.equal(providerError, undefined, String(providerError));
      assert.equal(requests, 1);
      assert.equal(state.user_message_count, 1);
      assert.equal(state.turn_end_count, 1);
      assert.equal(state.native_turn_state, "closed-observed");
      assert.equal(state.graph.state, "qualified");
      assert.equal(state.prompt_requests.length, 1);
      assert.equal(state.prompt_requests[0].status, "complete");
      assert.equal(state.model_entry_observations.length, 1);
      if (research) {
        assert.equal(wireContexts[0].schema_version, 'are.dsh-web-model-context/v3');
        assert.ok(Buffer.byteLength(JSON.stringify(modelContexts[0])) > 32768);
      }
      if (selectedPlan) {
        const projected = modelContexts[0].objective.plan_context;
        assert.equal(projected.feature_obligations.length, plan.selection.feature_obligations.length);
        assert.deepEqual(projected.feature_obligations, plan.selection.feature_obligations);
        assert.equal(projected.parent_plan_ref, plan.selection.parent_plan_ref);
        assert.equal(projected.parent_plan_digest, plan.selection.parent_plan_digest);
        assert.deepEqual(projected.source_refs, plan.selection.source_refs);
        assert.equal(projected.active_slice_id, plan.selection.active_slice_id);
        assert.deepEqual(projected.unresolved_decisions, plan.selection.unresolved_decisions);
        assert.deepEqual(modelContexts[0].objective.requirement_snapshot.requirements,
          plan.selection.feature_obligations.map(row => row.summary).sort());
      } else assert.equal(modelContexts[0].objective.plan_context, undefined);
      assert.equal(state.model_entry_observations[0].request_digests[0],
        state.prompt_requests[0].binding_digest);
      assert.match(state.model_entry_observations[0].context_digest, /^[0-9a-f]{64}$/u);
      assert.equal(state.model_entry_observations[0].preparation_bindings.length, 1);
      assert.equal(state.model_entry_observations[0].preparation_bindings[0].request_digest,
        state.prompt_requests[0].binding_digest);
      const retainedPreparation = state.preparation_observations[0];
      assert.match(retainedPreparation.objective_checkpoint.checkpoint_digest, /^[0-9a-f]{64}$/u);
      assert.equal(retainedPreparation.objective_checkpoint.binding_digest,
        modelContexts[0].objective.objective_binding_digest);
      assert.equal(retainedPreparation.objective_checkpoint.objective_state_digest,
        modelContexts[0].objective.state_digest);
      assert.equal(retainedPreparation.objective_checkpoint.resolution_digest,
        modelContexts[0].objective.resolution_digest);
      assert.equal(retainedPreparation.request_digest,
        state.model_entry_observations[0].preparation_bindings[0].request_digest);
      const completedObservation = await readAdapterObservation({
        socket_path: ready.observation_endpoint, token: hostEnv.ARE_ADAPTER_OBSERVATION_TOKEN});
      if (finishingPlan) {
        const head = completedObservation.dsh_web_activity.agents[0].are_plan_head;
        assert.equal(head.status, 'checkpoint-retained');
        assert.equal(head.sources, 'verified-at-read');
        assert.equal(head.selection_relation, 'matches-startup');
        assert.equal(head.plan_progress.obligation_count, 35);
        assert.equal(head.plan_progress.completed_count, 0);
        assert.equal(head.plan_progress.open_decision_count, 11);
        assert.equal(head.plan_progress.active_slice_ordinal, 31);
        assert.equal(head.plan_progress.posture, 'checkpointed-declaration');
        await verifyReadTimeParity(ready.observation_endpoint, completedObservation, 'first-host');
      }
      assert.deepEqual(completedObservation.dsh_web_activity.agents[0].are_preparation, {
        status: "route-context-prepared", route_id: research ? 'CA2-ROUTE-RESEARCH' : "CA2-ROUTE-UNDERSTAND",
        dispatch_relation: "latest-model-entry",
        objective_checkpoint: {schema_version: selectedPlan ? "are.dsh-objective-checkpoint-summary/v3"
          : "are.dsh-objective-checkpoint-summary/v1",
          status: "host-retained-reference",
          checkpoint_digest: retainedPreparation.objective_checkpoint.checkpoint_digest,
          objective_state_digest: modelContexts[0].objective.state_digest,
          binding_digest: modelContexts[0].objective.objective_binding_digest,
          requirements: selectedPlan ? "continuity-reference-retained" : "not-selected",
          ...(selectedPlan ? {plan_context_digest: modelContexts[0].objective.plan_context.plan_context_digest,
            plan_progress: retainedPreparation.objective_checkpoint.plan_progress} : {})},
      });
      assert.equal(completedObservation.dsh_web_activity.agents[0].native_turn_state,
        "closed-observed");
      assert.equal(completedObservation.dsh_web_activity.agents[0].last_turn_evidence,
        "terminal-retained");
      assert.doesNotMatch(JSON.stringify(completedObservation),
        /explain (this|ARE routing) architecture|local qualified reply|are\.dsh-web-model-context/u);
      if (!ackLoss && process.env.ARE_TEST_WINDOWS_DSH_PREPARED_UI_EXE) {
        assert.ok(process.env.WSL_DISTRO_NAME, "Native Windows UI check requires WSL.");
        const uiScript = preparedUiProbe;
        const windowsPath = path => execFileSync("wslpath", ["-w", path],
          {encoding: "utf8"}).trim();
        const ui = JSON.parse(execFileSync("node.exe", [windowsPath(uiScript),
          windowsPath(process.env.ARE_TEST_WINDOWS_DSH_PREPARED_UI_EXE),
          "--adapter-external-socket", ready.observation_endpoint,
          "--adapter-external-dsh", "--timeout-ms", "30000"], {
          encoding: "utf8", timeout: 180_000,
          env: {...process.env, ARE_WINDOWS_UI_EXPECT_DSH_PREPARATION: "1",
            ARE_ADAPTER_OBSERVATION_TOKEN: hostEnv.ARE_ADAPTER_OBSERVATION_TOKEN,
            WSLENV: [process.env.WSLENV, "ARE_ADAPTER_OBSERVATION_TOKEN/w",
              "ARE_WINDOWS_UI_EXPECT_DSH_PREPARATION/w"].filter(Boolean).join(":")},
        }));
        assert.equal(ui.ok, true);
        assert.ok(ui.checks.includes("dsh-prepared-route-correlated-to-native-model-entry"));
      }
      assert.doesNotMatch(JSON.stringify(state.model_entry_observations),
        /are\.dsh-web-model-context|explain (this|ARE routing) architecture/u);
      assert.equal(state.terminal_observations.length, 1);
      assert.equal(state.terminal_observations[0].turn_status, "completed");
      assert.equal(state.terminal_observations[0].answer_evidence.response_present, !noAnswer);
      const feedbackTarget = {request_key_digest: state.terminal_observations[0].request_key_digest,
        terminal_observation_digest: state.terminal_observations[0].observation_digest};
      const eligible = await command("answered-target", "feedback-target", {session_id: sessionId,
        target: feedbackTarget});
      assert.equal(eligible.status, noAnswer ? "pending" : "eligible");
      if (noAnswer) assert.equal(eligible.reason_code, "dsh-feedback.answer-not-proved");
      else assert.equal(eligible.answer_event_digest, state.terminal_observations[0].answer_evidence.answer_event_digest);
      assert.doesNotMatch(JSON.stringify(eligible), /local qualified reply|explain ARE routing/u);
      assert.deepEqual(await command("ambiguous-target", "feedback-target", {session_id: sessionId}),
        {status: "pending", reason_code: "dsh-feedback.explicit-target-required"});
      assert.equal((await command("foreign-target", "feedback-target", {session_id: sessionId,
        target: {...feedbackTarget, request_key_digest: "0".repeat(64)}})).status, "pending");
      assert.equal((await command("wrong-terminal-target", "feedback-target", {session_id: sessionId,
        target: {...feedbackTarget, terminal_observation_digest: "0".repeat(64)}})).status, "pending");
      assert.equal(state.terminal_observations[0].request_digest,
        state.prompt_requests[0].binding_digest);
      if (ackLoss) assert.equal(state.prompt_requests[0].response
        .recovered_from_terminal_observation_digest,
      state.terminal_observations[0].observation_digest);
      const listed = await rpc("list", {}, "canary-list-outcomes");
      assert.equal(listed.result?.ok, true, JSON.stringify(listed.result));
      const listedSession = listed.result.value.items.find((item) => item.sessionId === sessionId);
      assert.equal(listedSession.projections.values.arePromptOutcomes.length, 1);
      assert.deepEqual(listedSession.projections.values.arePromptOutcomes[0], {
        requestKeyDigest: state.terminal_observations[0].request_key_digest,
        disposition: ackLoss ? "recovered" : "accepted", terminal: "completed"});
      assert.doesNotMatch(JSON.stringify(listedSession.projections), /explain this architecture|canary-prompt/u);
      const followedStatus = await command("follow-prompt-outcome", "follow-snapshot",
        {session_id: sessionId});
      assert.deepEqual(followedStatus.projections.values.arePromptOutcomes,
        listedSession.projections.values.arePromptOutcomes);
      if (followed) {
        const frames = (await followed).frames;
        assert.equal(frames[0].type, "snapshot");
        assert.deepEqual(frames[0].assistantStream, {revision: 0});
        const encoded = JSON.stringify(frames);
        assert.match(encoded, /local qualified reply/u);
        assert.doesNotMatch(encoded, /reasoning|replayState|request\/context/u);
      }
      const page = await rpc("page", {address: {kind: "session", sessionId},
        throughSeq: state.event_count - 1, maxMessages: 50}, "canary-owned-page");
      assert.equal(page.result?.ok, true, JSON.stringify(page.result));
      const visible = page.result.value.records
        .filter((record) => ["user/message", "assistant/message"].includes(record.event.type));
      assert.equal(visible.filter((record) => record.event.type === "user/message").length, 1);
      assert.equal(visible.filter((record) => record.event.type === "assistant/message").length, 1);
      assert.match(JSON.stringify(visible), /local qualified reply/u);
      assert.doesNotMatch(JSON.stringify(page.result.value), /reasoning|replayState|request\/context/u);
      assert.doesNotMatch(JSON.stringify(page.result.value), /are\.dsh-web-model-context\/v[12]/u);
      const visibleSearch = await rpc("search", {query: "qualified reply"}, "canary-search-visible");
      assert.equal(visibleSearch.result?.ok, true, JSON.stringify(visibleSearch.result));
      assert.deepEqual(visibleSearch.result.value.items,
        noAnswer ? [] : [{sessionId, snippet: "local qualified reply"}]);
      const privateSearch = await rpc("search", {query: "request/context"}, "canary-search-private");
      assert.equal(privateSearch.result?.ok, true, JSON.stringify(privateSearch.result));
      assert.deepEqual(privateSearch.result.value.items, []);
      const replay = await rpc("prompt", {sessionId, requestId: "canary-prompt", mode: "queue",
        content: [{type: "text", text: "explain this architecture"}]}, "canary-prompt-replay-rpc");
      assert.equal(replay.result?.ok, false);
      assert.match(JSON.stringify(replay.result), /prompt-request-replayed/u);
      const afterReplay = await command("after-replay", "session-state", {session_id: sessionId});
      assert.equal(afterReplay.event_count, state.event_count);
      assert.equal(afterReplay.user_message_count, 1);
      assert.equal(afterReplay.model_request_count, state.model_request_count);
      assert.equal(requests, 1);
      if (learningMode) {
        learningMessageId = visible.find(record => record.event.type === 'assistant/message').event.data.message.id;
        const feedbackResponse = await fetch(new URL('/api/messageFeedback/put', url), {
          method: 'POST', headers: {'content-type': 'application/json', cookie, origin: url.origin},
          body: JSON.stringify({type: 'client-request', rpcId: 'native-feedback-put', method: 'messageFeedback/put',
            payload: {args: {request: {sessionId, messageId: learningMessageId,
              rating: 'negative', note: 'Avoid jargon', ifVersion: null}}}}),
        });
        assert.equal(feedbackResponse.status, 200);
        learningPut = await feedbackResponse.json();
        assert.equal(learningPut.result?.ok, true, JSON.stringify(learningPut.result));
        assert.equal(learningPut.result.value?.ok, true, JSON.stringify(learningPut.result.value));
        assert.match(learningPut.result.value.value.version, /^[a-f0-9-]{36}$/u);
        const pendingSummary = await command('feedback-pending', 'learning-summary', {session_id: sessionId});
        assert.equal(pendingSummary.pending_feedback_count, 1);
        assert.equal(pendingSummary.retained_lesson_count, 0);
        if (evolutionSignals) {
          const inbox = observeGatewayEvolutionSignals({log_path: join(home, 'evolution-signals.jsonl')});
          assert.equal(inbox.evidence_status, 'verified'); assert.equal(inbox.candidate_count, 1);
          assert.equal(inbox.candidates[0].kind, 'interaction-feedback-pending');
          evolutionBeforeRestart = await readFile(join(home, 'evolution-signals.jsonl'));
          assert.doesNotMatch(evolutionBeforeRestart.toString(), /Avoid jargon|local qualified reply/u);
        }
        const retained = verifyReasoningStateLog(join(home, 'gateway.jsonl.objectives.jsonl'));
        assert.equal(retained.ok, true);
        const source = retained.value.records.filter(row => row.record_kind === 'reasoning-state-event'
          && row.value.event_kind === 'dsh-learning-feedback-source').at(-1).value.content;
        const episode = retained.value.records.filter(row => row.record_kind === 'reasoning-state-event'
          && row.value.event_kind === 'dsh-learning-terminal-attribution').at(-1).value.content;
        learningReview = {native_event_digest: source.native_event_digest, text: 'Avoid jargon',
          episode_ref: episode.request_ref, quote: 'Avoid jargon', instruction: 'Avoid jargon',
          retention_scope: 'current-interaction'};
        assert.equal((await command('wrong-native-review', 'review-learning-feedback', {
          session_id: sessionId, review: {...learningReview, native_event_digest: '0'.repeat(64)}})).ok, false);
        const beforeReview = await readFile(join(home, 'gateway.jsonl.objectives.jsonl'));
        const reviewed = await command('native-review', 'review-learning-feedback', {
          session_id: sessionId, review: learningReview});
        const reviewReplay = await command('native-review-replay', 'review-learning-feedback', {
          session_id: sessionId, review: learningReview});
        assert.equal(reviewed.ok, applyingLearning);
        if (applyingLearning) assert.equal(reviewReplay.replayed, true);
        else {
          assert.deepEqual(reviewed.reason_codes, ['learning.feedback-policy-not-applying']);
          assert.deepEqual(reviewReplay.reason_codes, reviewed.reason_codes);
          assert.deepEqual(await readFile(join(home, 'gateway.jsonl.objectives.jsonl')), beforeReview);
          assert.doesNotMatch(beforeReview.toString(), /Avoid jargon/u);
        }
        const reviewedSummary = await command('feedback-reviewed', 'learning-summary', {session_id: sessionId});
        assert.equal(reviewedSummary.mode, learningMode);
        assert.equal(reviewedSummary.pending_feedback_count, applyingLearning ? 0 : 1);
        assert.equal(reviewedSummary.retained_lesson_count, applyingLearning ? 1 : 0);
        assert.equal(reviewedSummary.dispatched_application_count, 0);
        assert.doesNotMatch(JSON.stringify(reviewedSummary), /Avoid jargon|local qualified reply/u);
        if (companionProbe && learningMode === 'observe') {
          const before = await readFile(join(home, 'gateway.jsonl.objectives.jsonl')), calls = requests;
          await companionProbe.inspect(await readAdapterObservation({socket_path: ready.observation_endpoint,
            token: hostEnv.ARE_ADAPTER_OBSERVATION_TOKEN}), 'first-host:feedback', 1);
          assert.deepEqual(await readFile(join(home, 'gateway.jsonl.objectives.jsonl')), before);
          assert.equal(requests, calls);
        }
        if (capacityFault) {
          const signalPath = join(home, 'evolution-signals.jsonl');
          await truncate(signalPath, 16 * 1024 * 1024);
          const failedPut = await fetch(new URL('/api/messageFeedback/put', url), {
            method: 'POST', headers: {'content-type': 'application/json', cookie, origin: url.origin},
            body: JSON.stringify({type: 'client-request', rpcId: 'native-capacity-feedback-put', method: 'messageFeedback/put',
              payload: {args: {request: {sessionId, messageId: learningMessageId, rating: 'negative', note: 'Use plain language',
                ifVersion: learningPut.result.value.value.version}}}}),
          });
          assert.equal(failedPut.status, 200); learningPut = await failedPut.json();
          assert.equal(learningPut.result.value?.ok, true, JSON.stringify(learningPut.result));
          const failedRead = await readAdapterObservation({socket_path: ready.observation_endpoint,
            token: hostEnv.ARE_ADAPTER_OBSERVATION_TOKEN});
          const value = failedRead.dsh_web_activity.agents[0].learning_feedback;
          assert.equal(value.status, 'observed'); assert.equal(value.pending_feedback_count, 1);
          assert.equal(value.evolution_projection.status, 'unavailable');
          assert.equal(value.evolution_projection.projected_count, null);
          const source = await readFile(join(home, 'gateway.jsonl.objectives.jsonl'));
          const inbox = await readFile(signalPath), calls = requests;
          await companionProbe?.inspectProjectionFailure(failedRead, 1);
          assert.deepEqual(await readFile(join(home, 'gateway.jsonl.objectives.jsonl')), source);
          assert.deepEqual(await readFile(signalPath), inbox); assert.equal(requests, calls);
          // Remove only this fixture's sparse extension; retain the exact good
          // candidate prefix. Ordinary fresh startup owns missing projection repair.
          await truncate(signalPath, evolutionBeforeRestart.length);
          assert.deepEqual(await readFile(signalPath), evolutionBeforeRestart);
        }
      }
      if (!ackLoss) {
        const continued = await rpc("prompt", {sessionId, requestId: "canary-continue", mode: "queue",
          content: [{type: "text", text: "continue"}]}, "canary-continue-rpc");
        assert.equal(continued.result?.ok, true, JSON.stringify(continued.result));
        const deadline = Date.now() + 30_000;
        let after;
        while (Date.now() < deadline) {
          after = await command(`continued-${Date.now()}`, "session-state", {session_id: sessionId});
          if (after.turn_end_count === 2 && requests === 2) break;
          await new Promise(done => setTimeout(done, 50));
        }
        assert.equal(providerError, undefined, String(providerError));
        assert.equal(after?.turn_end_count, 2);
        assert.equal(after.user_message_count, 2);
        assert.equal(modelContexts.length, 2);
        if (selectedPlan) assert.deepEqual(modelContexts[1].objective.plan_context, modelContexts[0].objective.plan_context);
        assert.equal(modelContexts[1].objective.transition, "continue");
        assert.equal(modelContexts[1].objective.active_objective.objective_id,
          modelContexts[0].objective.active_objective.objective_id);
        assert.notEqual(modelContexts[1].objective.state_digest, modelContexts[0].objective.state_digest);
        const observation = await readAdapterObservation({socket_path: ready.observation_endpoint,
          token: hostEnv.ARE_ADAPTER_OBSERVATION_TOKEN});
        assert.equal(observation.dsh_web_activity.agents[0].are_preparation.dispatch_relation,
          "latest-model-entry");
        const successor = observation.dsh_web_activity.agents[0].are_preparation.objective_checkpoint;
        assert.equal(successor.objective_state_digest, modelContexts[1].objective.state_digest);
        assert.equal(successor.binding_digest, modelContexts[1].objective.objective_binding_digest);
        assert.equal(successor.checkpoint_digest, after.preparation_observations.at(-1)
          .objective_checkpoint.checkpoint_digest);
        assert.notEqual(successor.checkpoint_digest,
          retainedPreparation.objective_checkpoint.checkpoint_digest);
      }
      if (noAnswer) {
        assert.equal((await command("still-unanswered-target", "feedback-target", {session_id: sessionId,
          target: feedbackTarget})).reason_code, "dsh-feedback.answer-not-proved",
        "a later reply cannot retrospectively answer the earlier episode");
      }
      const other = await rpc("create", {workspaceId: ready.workspace_id}, "feedback-other-session");
      assert.equal(other.result?.ok, true);
      assert.equal((await command("cross-session-target", "feedback-target", {
        session_id: other.result.value.sessionId, target: feedbackTarget})).reason_code,
      "dsh-feedback.target-unbound");
      assert.equal((await command("other-feedback-drain", "dispose-agent", {
        session_id: other.result.value.sessionId})).binding_status, "draining");
      assert.equal((await command("other-feedback-release", "release-agent", {
        session_id: other.result.value.sessionId})).binding_status, "released");
      const drained = await command("completed-drain", "dispose-agent", {session_id: sessionId});
      assert.equal(drained.binding_status, "draining", drained.reason_code);
      assert.equal((await command("disposed-feedback-target", "feedback-target", {session_id: sessionId,
        target: feedbackTarget})).reason_code, "dsh-feedback.owner-unavailable");
      const released = await command("completed-release", "release-agent", {session_id: sessionId});
      assert.equal(released.binding_status, "released", released.reason_code);
      if (ackLoss) {
        const exited = once(child, "exit");
        signal(child, "SIGKILL");
        await exited;
        if (advancePlan) {
          const advanced = advanceHostPlanFixture(home, plan, modelContexts[0].objective.plan_context,
            {active_slice_id: "panel-2"});
          hostEnv.ARE_DSH_TEST_PLAN_SELECTION = JSON.stringify(advanced.descriptor);
        }
        if (replacePlan) {
          const retained = verifyReasoningStateLog(join(home, 'gateway.jsonl.objectives.jsonl'));
          assert.equal(retained.ok, true);
          const continuity = retained.value.records.filter(row => row.record_kind === 'reasoning-state-event'
            && row.value.event_kind === 'objective-transition-resolved').at(-1).value.content.requirement_continuity;
          let replaced;
          if (finishingMigration) {
            // Select exact frozen finishing bytes, not a synthetic replacement
            // parent. Account for the actual retained original30 snapshot.
            replaced = replaceHostPlanFixture(home, finishingHostPlanFixture(home),
              modelContexts[0].objective.plan_context, continuity);
            const accounting = replaced.selection.plan_transition.predecessors[0].accounting;
            assert.equal(accounting.length, 1);
            assert.equal(accounting[0].retained_indices.length, 30);
            assert.deepEqual(accounting[0].removed_indices, []);
            assert.deepEqual(accounting[0].added_obligation_ids,
              ['FINISH-M1', 'FINISH-M2', 'FINISH-M3', 'FINISH-M4', 'FINISH-M5']);
          } else {
            const parent = 'Disposable full-scope parent replacement; all 30 integration/UI obligations remain accounted.\n';
            const hash = createHash('sha256').update(parent).digest('hex');
            await writeFile(join(home, 'replacement-parent.md'), parent);
            replaced = replaceHostPlanFixture(home, plan, modelContexts[0].objective.plan_context, continuity,
              {parent_plan_ref: 'replacement-parent.md', parent_plan_digest: hash,
                source_refs: plan.selection.source_refs.map(row => row.source_ref === plan.selection.parent_plan_ref
                  ? {source_ref: 'replacement-parent.md', source_digest: hash} : row),
                feature_obligations: plan.selection.feature_obligations.map((row, index, all) => index === all.length - 1
                  ? {...row, summary: 'Preserve Appearance skins, placement and low-resource desktop behavior.'} : row)});
          }
          hostEnv.ARE_DSH_TEST_PLAN_SELECTION = JSON.stringify(replaced.descriptor);
          Object.assign(plan, replaced);
        }
        restarted = spawn(process.execPath, [fixture], {
          stdio: ["ignore", "pipe", "pipe", "ipc"],
          detached: process.platform !== "win32", env: {...hostEnv, ARE_DSH_DROP_PROMPT_ACK: "0"},
        });
        let restartResult;
        let restartVerificationPhase = 'not-reported';
        let restartError = "";
        let restartStdout = "";
        restarted.stdout.on("data", (chunk) => {
          restartStdout = (restartStdout + chunk).slice(-4096);
        });
        restarted.stderr.on("data", (chunk) => {
          restartError = (restartError + chunk).slice(-2048);
        });
        restarted.on("message", (message) => {
          if (message?.schema_version === schema && message.kind === 'verification-stage'
            && verificationPhases.includes(message.phase)) restartVerificationPhase = message.phase;
          if (message?.schema_version === schema
            && ["ready", "fatal"].includes(message.kind)) restartResult = message;
        });
        const restartDeadline = Date.now() + 120_000;
        while (!restartResult && restarted.exitCode === null && Date.now() < restartDeadline) {
          await new Promise((done) => setTimeout(done, 50));
        }
        assert.equal(restartResult?.kind, "ready",
          restartResult?.reason_code ?? `restart readiness stage=${restartVerificationPhase}; exit=${restarted.exitCode}; `
            + restartError.replaceAll(/token=[^\s]+/gu, "token=[redacted]"));
        if (evolutionSignals) {
          const bytes = await readFile(join(home, 'evolution-signals.jsonl'));
          if (capacityFault) {
            assert.deepEqual(bytes.subarray(0, evolutionBeforeRestart.length), evolutionBeforeRestart);
            assert.equal(observeGatewayEvolutionSignals({log_path: join(home, 'evolution-signals.jsonl')}).candidate_count, 3);
          } else assert.deepEqual(bytes, evolutionBeforeRestart,
            'Fresh qualified Host deduplicates retained feedback without replaying a candidate');
        }
        const resumed = await new Promise((resolveResult, reject) => {
          const timer = setTimeout(() => reject(new Error(`resume timed out: ${restartError}`)), 30_000);
          restarted.on("message", (message) => {
            if (message?.schema_version !== schema || message.kind !== "response"
              || message.request_key !== "ack-loss-resume") return;
            clearTimeout(timer);
            resolveResult(message.result);
          });
          restarted.send({schema_version: schema, request_key: "ack-loss-resume",
            command: "resume-agent", session_id: sessionId});
        });
        assert.equal(resumed.resumed?.sessionId, sessionId, resumed.reason_code);
        assert.equal(resumed.resumed?.generation, 2);
        const restartedUrlText = restartStdout.match(/dsh web: (http:\/\/[^\s]+)/u)?.[1];
        assert.ok(restartedUrlText, "resumed Host did not publish a Web URL");
        const restartedUrl = new URL(restartedUrlText);
        const restartedCookie = (await fetch(restartedUrl, {redirect: "manual"}))
          .headers.get("set-cookie")?.split(";", 1)[0];
        assert.ok(restartedCookie);
        const restartedListResponse = await fetch(new URL("/api/session/list", restartedUrl), {
          method: "POST", headers: {"content-type": "application/json",
            cookie: restartedCookie, origin: restartedUrl.origin},
          body: JSON.stringify({type: "client-request", rpcId: "resumed-prompt-outcome",
            method: "session/list", payload: {args: {_request: {}}}}),
        });
        assert.equal(restartedListResponse.status, 200);
        const restartedList = await restartedListResponse.json();
        assert.equal(restartedList.result?.ok, true, JSON.stringify(restartedList.result));
        const resumedItem = restartedList.result.value.items.find((item) => item.sessionId === sessionId);
        assert.deepEqual(resumedItem?.projections?.values?.arePromptOutcomes,
          listedSession.projections.values.arePromptOutcomes);
        const restartedCommand = (request_key, command, extra = {}) => new Promise((resolveResult, reject) => {
          const finish = message => {
            if (message?.schema_version !== schema || message.kind !== "response"
              || message.request_key !== request_key) return;
            clearTimeout(timer); restarted.off("message", finish); resolveResult(message.result);
          };
          const timer = setTimeout(() => {
            restarted.off("message", finish); reject(new Error(`restarted command timed out: ${command}`));
          }, 30_000);
          restarted.on("message", finish);
          restarted.send({schema_version: schema, request_key, command, ...extra});
        });
        const recoveredTarget = await restartedCommand("recovered-feedback-target", "feedback-target", {
          session_id: sessionId, target: feedbackTarget});
        assert.deepEqual(recoveredTarget, eligible, "answer target survives fresh Host handover unchanged");
        if (learningMode) {
          const recovered = await restartedCommand('recovered-learning', 'learning-summary', {session_id: sessionId});
          assert.equal(recovered.mode, learningMode);
          assert.equal(recovered.retained_lesson_count, applyingLearning ? 1 : 0);
          assert.equal(recovered.pending_feedback_count, applyingLearning ? 0 : 1);
          assert.equal(recovered.dispatched_application_count, 0);
          const beforeReviewReplay = verifyReasoningStateLog(join(home, 'gateway.jsonl.objectives.jsonl'));
          assert.equal(beforeReviewReplay.ok, true);
          const replay = await restartedCommand('recovered-review-replay', 'review-learning-feedback', {
            session_id: sessionId, review: learningReview});
          if (applyingLearning) assert.equal(replay.replayed, true);
          else {
            assert.equal(replay.ok, false);
            if (capacityFault) {
              assert.equal(replay.reason_code, 'dsh-learning.review-source-not-current');
              const editedSource = beforeReviewReplay.value.records.filter(row => row.record_kind === 'reasoning-state-event'
                && row.value.event_kind === 'dsh-learning-feedback-source').at(-1).value.content;
              const editedReview = {...learningReview, native_event_digest: editedSource.native_event_digest,
                text: 'Use plain language', quote: 'Use plain language', instruction: 'Use plain language'};
              const refusedCurrent = await restartedCommand('recovered-current-review-refused', 'review-learning-feedback', {
                session_id: sessionId, review: editedReview});
              assert.equal(refusedCurrent.ok, false);
              assert.deepEqual(refusedCurrent.reason_codes, ['learning.feedback-policy-not-applying']);
            } else assert.deepEqual(replay.reason_codes, ['learning.feedback-policy-not-applying']);
          }
          assert.deepEqual(verifyReasoningStateLog(join(home, 'gateway.jsonl.objectives.jsonl')),
            beforeReviewReplay, 'A lost review acknowledgement must not duplicate durable learning records.');
        }
        const continuedResponse = await fetch(new URL("/api/session/prompt", restartedUrl), {
          method: "POST", headers: {"content-type": "application/json", cookie: restartedCookie,
            origin: restartedUrl.origin}, body: JSON.stringify({type: "client-request",
            rpcId: "resumed-continue-rpc", method: "session/prompt", payload: {args: {request: {
              sessionId, requestId: "canary-resumed-continue", mode: "queue",
              content: [{type: "text", text: "continue"}]}}}}),
        });
        assert.equal(continuedResponse.status, 200);
        const continued = await continuedResponse.json();
        assert.equal(continued.result?.ok, true, `${JSON.stringify(continued.result)}; bounded restarted Host diagnostics: ${restartError.replaceAll(/token=[^\s]+/gu, 'token=[redacted]').slice(-1600)}`);
        const continueDeadline = Date.now() + 30_000;
        let resumedState;
        while (Date.now() < continueDeadline) {
          resumedState = await restartedCommand(`resumed-state-${Date.now()}`, "session-state", {session_id: sessionId});
          if (resumedState.turn_end_count === 2 && requests === 2) break;
          await new Promise(done => setTimeout(done, 50));
        }
        assert.equal(providerError, undefined, String(providerError));
        assert.equal(requests, 2, "fresh Host must not redispatch the old prompt");
        assert.equal(resumedState?.turn_end_count, 2);
        assert.equal(resumedState.user_message_count, 2);
        if (learningMode) {
          if (applyingLearning) {
            assert.equal(modelContexts[0].objective.learning_context.view.items.length, 0);
            assert.equal(modelContexts[1].objective.learning_context.view.items.length, 1);
            assert.equal(modelContexts[1].objective.learning_context.view.items[0].instruction, 'Avoid jargon');
          } else for (const context of modelContexts.slice(0, 2)) {
            assert.equal(Object.hasOwn(context.objective, 'learning_context'), false,
              'Observe must not project scoped lesson instructions into model context');
          }
          const applied = await restartedCommand('learning-applied', 'learning-summary', {session_id: sessionId});
          assert.equal(applied.dispatched_application_count, applyingLearning ? 1 : 0);
          assert.equal(applied.evaluated_application_count, applyingLearning ? 1 : 0);
        }
        if (replacePlan) {
          const successor = modelContexts[1].objective.plan_context;
          assert.equal(successor.previous_plan_context_digest, modelContexts[0].objective.plan_context.plan_context_digest);
          assert.equal(successor.parent_plan_ref, finishingMigration
            ? 'development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md' : 'replacement-parent.md');
          assert.equal(successor.feature_obligations.length, finishingMigration ? 35 : 30);
          assert.deepEqual(successor.feature_obligations, plan.selection.feature_obligations);
          assert.equal(successor.parent_plan_digest, plan.selection.parent_plan_digest);
          assert.deepEqual(successor.source_refs, plan.selection.source_refs);
          assert.deepEqual(successor.unresolved_decisions, plan.selection.unresolved_decisions);
          assert.deepEqual(modelContexts[1].objective.requirement_snapshot.requirements,
            plan.selection.feature_obligations.map(row => row.summary).sort());
          const retained = verifyReasoningStateLog(join(home, 'gateway.jsonl.objectives.jsonl'));
          assert.equal(retained.ok, true);
          const migrations = retained.value.records.filter(row => row.record_kind === 'reasoning-state-event'
            && row.value.event_kind === 'plan-requirements-migrated');
          assert.equal(migrations.length, 1);
          assert.equal(migrations[0].value.content.migration.schema_version, 'are.plan-requirement-migration/v2');
          if (finishingMigration) {
            assert.deepEqual(successor.feature_obligations.slice(0, 30),
              modelContexts[0].objective.plan_context.feature_obligations);
            assert.deepEqual(successor.unresolved_decisions.slice(0, 7),
              modelContexts[0].objective.plan_context.unresolved_decisions);
            assert.equal(successor.unresolved_decisions.length, 11);
            assert.equal(successor.source_refs.length, 12);
            assert.equal(successor.thread_ref, modelContexts[0].objective.plan_context.thread_ref);
            assert.deepEqual(migrations[0].value.content.migration.next_continuity.snapshots[0].requirements,
              plan.selection.feature_obligations.map(row => row.summary).sort());
          }
        } else if (advancePlan) {
          assert.equal(modelContexts[1].objective.plan_context.previous_plan_context_digest,
            modelContexts[0].objective.plan_context.plan_context_digest);
          assert.equal(modelContexts[1].objective.plan_context.active_slice_id, "panel-2");
          assert.deepEqual(modelContexts[1].objective.plan_context.feature_obligations,
            modelContexts[0].objective.plan_context.feature_obligations);
          assert.deepEqual(modelContexts[1].objective.requirement_snapshot.requirements,
            modelContexts[0].objective.requirement_snapshot.requirements);
        } else if (selectedPlan) assert.deepEqual(modelContexts[1].objective.plan_context, modelContexts[0].objective.plan_context);
        assert.equal(modelContexts[1].objective.transition, "continue");
        assert.equal(modelContexts[1].objective.active_objective.objective_id,
          modelContexts[0].objective.active_objective.objective_id);
        const resumedObservation = await readAdapterObservation({socket_path: restartResult.observation_endpoint,
          token: hostEnv.ARE_ADAPTER_OBSERVATION_TOKEN});
        const resumedPreparation = resumedObservation.dsh_web_activity.agents[0].are_preparation;
        assert.equal(resumedPreparation.dispatch_relation, "latest-model-entry");
        assert.equal(resumedPreparation.objective_checkpoint.objective_state_digest,
          modelContexts[1].objective.state_digest);
        assert.equal(resumedPreparation.objective_checkpoint.binding_digest,
          modelContexts[1].objective.objective_binding_digest);
        if (selectedPlan) assert.equal(resumedPreparation.objective_checkpoint.plan_context_digest,
          modelContexts[1].objective.plan_context.plan_context_digest);
        if (finishingPlan || finishingMigration) {
          assert.equal(resumedPreparation.objective_checkpoint.plan_progress.obligation_count, 35);
          assert.equal(resumedPreparation.objective_checkpoint.plan_progress.completed_count, 0);
          assert.equal(resumedPreparation.objective_checkpoint.plan_progress.open_decision_count, 11);
          context.diagnostic(JSON.stringify({finishing_obligations: 35, open_decisions: 11,
            accounted_original30_migration: Boolean(finishingMigration),
            wire_bytes: wireContextBytes, limit_bytes: 32768, fresh_host_generation: resumed.resumed.generation,
            provider_requests: requests, old_prompt_redispatched: false}));
          if (finishingPlan) await verifyReadTimeParity(restartResult.observation_endpoint,
            resumedObservation, 'fresh-resumed-host', learningMode === 'observe' ? 1 : 0);
        }
        assert.notEqual(resumedPreparation.objective_checkpoint.checkpoint_digest,
          retainedPreparation.objective_checkpoint.checkpoint_digest);
        assert.doesNotMatch(JSON.stringify(resumedObservation), /local qualified reply|are\.dsh-web-model-context/u);
        if (learningMode) {
          assert.equal(resumedObservation.dsh_web_activity.agents[0].learning_feedback.mode, learningMode);
          assert.equal(resumedObservation.dsh_web_activity.agents[0].learning_feedback.retained_lesson_count, applyingLearning ? 1 : 0);
          assert.equal(resumedObservation.dsh_web_activity.agents[0].learning_feedback.dispatched_application_count, applyingLearning ? 1 : 0);
          assert.doesNotMatch(JSON.stringify(resumedObservation), /Avoid jargon/u);
          const deletion = await fetch(new URL('/api/messageFeedback/delete', restartedUrl), {
            method: 'POST', headers: {'content-type': 'application/json', cookie: restartedCookie,
              origin: restartedUrl.origin}, body: JSON.stringify({type: 'client-request', rpcId: 'native-feedback-delete',
              method: 'messageFeedback/delete', payload: {args: {request: {sessionId,
                messageId: learningMessageId, ifVersion: learningPut.result.value.value.version}}}}),
          });
          assert.equal(deletion.status, 200);
          const deleted = await deletion.json();
          assert.equal(deleted.result?.ok, true, JSON.stringify(deleted.result));
          assert.equal(deleted.result.value?.ok, true, JSON.stringify(deleted.result.value));
          const retracted = await restartedCommand('learning-retracted', 'learning-summary', {session_id: sessionId});
          assert.equal(retracted.disabled_lesson_count, applyingLearning ? 1 : 0);
          assert.equal(retracted.pending_feedback_count, 0);
          if (evolutionSignals) {
            const inbox = observeGatewayEvolutionSignals({log_path: join(home, 'evolution-signals.jsonl')});
            assert.equal(inbox.evidence_status, 'verified'); assert.equal(inbox.candidate_count, capacityFault ? 4 : 2);
            assert.deepEqual(inbox.candidates.map(row => row.kind), capacityFault
              ? ['interaction-feedback-retracted', 'interaction-feedback-pending', 'interaction-feedback-superseded', 'interaction-feedback-pending']
              : ['interaction-feedback-retracted', 'interaction-feedback-pending']);
          }
          assert.equal((await restartedCommand('retracted-review-refused', 'review-learning-feedback', {
            session_id: sessionId, review: learningReview})).ok, false);
          const nextResponse = await fetch(new URL('/api/session/prompt', restartedUrl), {
            method: 'POST', headers: {'content-type': 'application/json', cookie: restartedCookie,
              origin: restartedUrl.origin}, body: JSON.stringify({type: 'client-request', rpcId: 'after-retraction-rpc',
              method: 'session/prompt', payload: {args: {request: {sessionId,
                requestId: 'after-retraction', mode: 'queue', content: [{type: 'text', text: 'continue'}]}}}}),
          });
          assert.equal(nextResponse.status, 200);
          const next = await nextResponse.json(); assert.equal(next.result?.ok, true, JSON.stringify(next.result));
          let afterRetraction;
          const deadline = Date.now() + 30_000;
          while (Date.now() < deadline) {
            afterRetraction = await restartedCommand(`retracted-state-${Date.now()}`, 'session-state', {session_id: sessionId});
            if (afterRetraction.turn_end_count === 3 && requests === 3) break;
            await new Promise(done => setTimeout(done, 50));
          }
          assert.equal(providerError, undefined, String(providerError));
          assert.equal(afterRetraction?.turn_end_count, 3);
          assert.equal(requests, 3, 'Retraction follow-up is new work, not replay of the old prompt.');
          if (applyingLearning) assert.equal(modelContexts[2].objective.learning_context.view.items.length, 0);
          else assert.equal(Object.hasOwn(modelContexts[2].objective, 'learning_context'), false);
          assert.deepEqual(modelContexts[2].objective.plan_context, modelContexts[1].objective.plan_context);
          const final = await restartedCommand('learning-final', 'learning-summary', {session_id: sessionId});
          assert.equal(final.dispatched_application_count, applyingLearning ? 1 : 0);
          assert.equal(final.evaluated_application_count, applyingLearning ? 1 : 0);
          if (!applyingLearning) {
            assert.equal(final.mode, 'observe');
            assert.equal(final.retained_lesson_count, 0);
            const retained = await readFile(join(home, 'gateway.jsonl.objectives.jsonl'));
            assert.doesNotMatch(retained.toString(), /Avoid jargon/u);
            const history = verifyReasoningStateLog(join(home, 'gateway.jsonl.objectives.jsonl'));
            assert.equal(history.ok, true);
            assert.equal(history.value.records.some(row => row.record_kind === 'reasoning-state-event'
              && row.value.event_kind === 'interaction-feedback-reviewed'), false);
            context.diagnostic(JSON.stringify({native_learning_mode: 'observe',
              retained_feedback_after_restart: 1, pending_feedback_after_retraction: 0,
              retained_lessons: 0, dispatched_applications: 0, evaluated_applications: 0,
              refused_review_unchanged: true, provider_requests: requests,
              external_provider_requests: 0, full_obligations: 35, open_decisions: 11,
              source_files: 12, installed_ui: false, general_semantic_interpreter: false}));
            if (companionProbe) {
              const before = await readFile(join(home, 'gateway.jsonl.objectives.jsonl')), calls = requests;
              await companionProbe.inspect(await readAdapterObservation({socket_path: restartResult.observation_endpoint,
                token: hostEnv.ARE_ADAPTER_OBSERVATION_TOKEN}), 'fresh-resumed-host:retracted', 0);
              assert.deepEqual(await readFile(join(home, 'gateway.jsonl.objectives.jsonl')), before);
              assert.equal(requests, calls);
            }
          }
        }
        if (companionProbe) {
          const journalPaths = [join(home, 'gateway.jsonl'), join(home, 'gateway.jsonl.objectives.jsonl')];
          const before = await Promise.all(journalPaths.map(path => readFile(path)));
          const providerRequests = requests;
          const joined = await companionProbe.finish(() => readAdapterObservation({
            socket_path: restartResult.observation_endpoint, token: hostEnv.ARE_ADAPTER_OBSERVATION_TOKEN}));
          assert.deepEqual(await Promise.all(journalPaths.map(path => readFile(path))), before);
          assert.equal(requests, providerRequests, 'Companion observation cannot dispatch model work.');
          context.diagnostic(JSON.stringify({...joined, owner_journal_bytes_unchanged: true,
            read_provider_requests: 0, provider_requests: requests, external_provider_requests: 0,
            finishing_obligations: 35, open_decisions: 11, selected_source_files: 12}));
        }
        await restartedCommand("resumed-stop", "dispose");
      }
    } finally {
      releaseProvider();
      if (child.connected && child.exitCode === null) await command("stop", "dispose").catch(() => {});
      if (child.exitCode === null) {
        signal(child, "SIGTERM");
        await Promise.race([once(child, "exit"), new Promise((done) => setTimeout(done, 2_000))]);
        if (child.exitCode === null) signal(child, "SIGKILL");
      }
      if (restarted?.exitCode === null) {
        signal(restarted, "SIGTERM");
        await Promise.race([once(restarted, "exit"), new Promise((done) => setTimeout(done, 2_000))]);
        if (restarted.exitCode === null) signal(restarted, "SIGKILL");
      }
      await new Promise((done) => mock.close(done));
      await companionProbe?.close();
      await rm(home, {recursive: true, force: true});
    }
  });
}
