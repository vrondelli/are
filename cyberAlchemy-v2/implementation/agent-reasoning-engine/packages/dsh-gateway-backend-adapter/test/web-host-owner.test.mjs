import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {tmpdir} from "node:os";
import {join} from "node:path";
import {nativeTest as test, deferNativeDshModule} from './fixtures/native-test-policy.mjs';
import {fileURLToPath, pathToFileURL} from "node:url";

import {createFileGatewaySessionStore} from "../../codex-app-server-wrapper/src/gateway-session-store.mjs";
import {digestValue} from "../../codex-app-server-wrapper/src/canonical.mjs";
import {createGatewayBackedConversationBindingContract, createConversationBindingContract}
  from "../../codex-app-server-wrapper/src/conversation-binding-contract.mjs";
import {createDshWebHostOwner, DSH_WEB_BACKEND_ADAPTER_ID,
  DSH_WEB_HOST_OWNER_SYMBOL} from "../src/web-host-owner.mjs";
import {recoverReasoningStateLedger} from '../../reasoning-state-runtime/index.mjs';
import {createDshOwnedPreparationRuntime} from '../src/web-owned-preparation.mjs';
import {createDshWebAdapterObservationServer, projectDshWebActivity, projectDshWebAdapterObservation}
  from '../src/web-adapter-observation.mjs';
import {readAdapterObservation} from '../../codex-app-server-wrapper/src/adapter-observation-client.mjs';
import {createInteractionLearningLifecycle} from '../../codex-app-server-wrapper/src/interaction-learning-lifecycle.mjs';
import {compileSemanticInputCapsule, loadSemanticInputProfile} from '../../semantic-input-runtime/index.mjs';
import {createDshWebGatewayJournalWorker} from '../src/web-gateway-journal-worker.mjs';
import {dshOwnedProviderConsumer, loadDshOwnedProviderSelection} from '../src/web-provider-selection.mjs';

const require = createRequire(import.meta.url);
const dshRequire = createRequire(require.resolve("@deepseek-ai/dsh/package.json"));
const {Session} = await deferNativeDshModule(() => import(pathToFileURL(dshRequire.resolve("@deepseek-ai/dsh-session")).href));
const {createUserMessage} = await deferNativeDshModule(() => import(pathToFileURL(dshRequire.resolve("@deepseek-ai/dsh-llm")).href));
const {MessageFeedbackService} = await deferNativeDshModule(() => import(pathToFileURL(dshRequire.resolve("@deepseek-ai/dsh-message-feedback")).href));
const {Context, getTraceable} = await deferNativeDshModule(() => import(pathToFileURL(dshRequire.resolve('@deepseek-ai/cordis')).href));

const counts = {"bootstrap-isolate": 0, "bootstrap-loader": 0,
  "host-nested": 0, "host-primary": 0, "preset-nested": 0,
  "preset-primary": 1, unknown: 0};

function harness({failThreadBound = false, failPublication = false,
  failDispatchIntent = false, failNativeBeforeAppend = false,
  failCancelIntent = false, failQueueRemoveIntent = false, failQueueEditIntent = false,
  failQueueSteerIntent = false,
  tamperResume = false, pauseResume, afterNativePrompt, afterNativeCancel,
  failFeedbackReceipt = null, failFeedbackFlush = false, learning = false, semantic = null,
  externalGateway = null, externalHome = null} = {}) {
  const dir = externalHome ?? mkdtempSync(join(tmpdir(), "are-dsh-web-owner-"));
  const store = externalGateway ?? createFileGatewaySessionStore({path: join(dir, "gateway.jsonl")});
  let learningLedger;
  let ownedPreparation;
  let nextFiber = 9;
  const preset = {selected_id: "are-read-only"};
  const manifest = {host_loader_rows: [], preset, model_tool_names: [],
    structure: {creation_delta: {active_fiber_count: 1, counts},
      creation_delta_warm: {active_fiber_count: 1, counts}}};
  const authority = {};
  const graph = {
    state: "capturing-boot", epoch: 1,
    assertCurrent() { if (this.state === "revoked") throw Error("epoch.revoked"); },
    snapshot() { return {state: this.state, serving: this.state === "qualified",
      boot_nonce: "a".repeat(32), epoch: this.epoch}; },
    qualificationReceipt() { return {material_digest: "b".repeat(64)}; },
    beginAgentConstruction(expected, candidate) {
      assert.deepEqual(expected, manifest.structure.creation_delta);
      assert.equal(candidate, authority);
      this.state = "checking-agent";
      return {};
    },
    commitAgentConstruction(_token, actual) {
      assert.deepEqual(actual, manifest.structure.creation_delta);
      this.epoch += 1;
      this.state = "qualified";
      return this.snapshot();
    },
    revoke() { this.state = "revoked"; },
  };
  const sessions = new Map();
  const pending = new Map();
  const pendingStep = new Map();
  const durableSessions = new Map();
  const agents = new Map();
  const workspaces = new Map();
  const cancelled = [];
  const listeners = new Map();
  let hiddenModelMethod = null;
  let factory;
  const root = {
    reflect: {provide(name, service) { root[name] = service; }},
    on(name, listener) {
      const group = listeners.get(name) ?? [];
      group.push(listener);
      listeners.set(name, group);
    },
    get(name) {
      if (name !== "sessionPersistence") return undefined;
      return {async open(id, mode) {
        assert.equal(mode, "read");
        const session = durableSessions.get(id);
        if (!session) throw new Error("fixture.session-not-persisted");
        return {header: {...session.header, delegationDepth: session.header.delegationDepth ?? 0},
          async read(from = 0, count) { return {events: session.snapshotEvents().slice(from,
            count === undefined ? undefined : from + count)}; },
          async close() {}};
      }};
    },
    agentDefaultModel: {currentSelection: () => ({provider: "local", model: "test-model"})},
    sessions: {
      installAppendAdmissionFactoryV1(value) { assert.equal(factory, undefined); factory = value; },
      get(id) { return sessions.get(id); },
      list() { return [...sessions.values()]; },
      async flush(session) { return !(failFeedbackFlush
        && session.snapshotEvents().at(-1)?.type.startsWith("feedback/")); },
    },
    agents: {
      get(id) { return agents.get(id); },
      async resume(options) {
        await pauseResume?.();
        const session = durableSessions.get(options.resumeSessionId);
        const selectedOwner = root[DSH_WEB_HOST_OWNER_SYMBOL];
        selectedOwner.assertNativeResumeOpen(options.resumeSessionId);
        selectedOwner.assertNativeResumeLoaded({sessionId: options.resumeSessionId,
          header: {...session.header, delegationDepth: session.header.delegationDepth ?? 0},
          events: [...session.snapshotEvents(), ...(tamperResume
            ? [{type: "session/end-seed", seq: session.snapshotEvents().length, data: {}}] : [])],
          closers: []});
        throw new Error("fixture.resume-after-cursor-check");
      },
      async create(options) {
        const session = Session.create(options.sessionId, undefined,
          {version: 3, id: options.sessionId, createdAt: Date.now(),
            isSeeded: false, ...options.meta});
        factory(session);
        const agent = {id: options.sessionId, session, inbox: {
          get nextTurn() { return pending.get(options.sessionId) ?? []; },
          get nextStep() { return pendingStep.get(options.sessionId) ?? []; },
        }, ctx: {mount: {
          presetId: "are-read-only", fiber: {uid: nextFiber++}},
          tools: {schemas: () => []}}};
        await options.setup(agent.ctx, agent);
        if (failPublication) throw new Error("fixture.native-publication-failed");
        sessions.set(agent.id, session);
        durableSessions.set(agent.id, session);
        agents.set(agent.id, agent);
        return {agent, async dispose() { agents.delete(agent.id); sessions.delete(agent.id); }};
      },
    },
  };
  root.root = root;
  root.sessionPersistence = root.get("sessionPersistence");
  root.workspaceRegistry = {
    async create(path) {
      const existing = [...workspaces.values()].find((item) => item.path === path);
      if (existing) return existing;
      const selected = {id: "workspace-local", path, title: "Local workspace",
        sessionIds: [], createdAt: "2026-10-05T00:00:00.000Z",
        updatedAt: "2026-10-05T00:00:00.000Z",
        async attachSession(sessionId) { this.sessionIds.unshift(sessionId); }};
      workspaces.set(selected.id, selected);
      return selected;
    },
    get(id) { return workspaces.get(id); },
    list() { return [...workspaces.values()]; },
  };
  const observe_graph = ({agent, other_agents = []}) => {
    const current = new Set(other_agents.map((item) => item.ctx.mount.fiber));
    const categories = new Map();
    for (const fiber of current) categories.set(fiber, "preset-primary");
    if (agent) {
      current.add(agent.ctx.mount.fiber);
      categories.set(agent.ctx.mount.fiber, "preset-primary");
    }
    return {active: current, categories, value: {host_loader_rows: [], unknown: [],
      preset: agent ? preset : null, model_tool_names: []}};
  };
  const ownerStore = {...store, getSession(id) {
    const session = store.getSession(id);
    return !session || hiddenModelMethod === null ? session : {...session,
      requests: session.requests.filter((request) => request.method !== hiddenModelMethod)};
  }, append(args) {
    if (failFeedbackReceipt === args.content?.observation?.kind) {
      return {ok: false, reason_codes: ["fixture.feedback-receipt-failed"]};
    }
    if (failThreadBound && args.event_kind === "thread-bound") {
      return {ok: false, reason_codes: ["fixture.thread-bound-failed"]};
    }
    if (failDispatchIntent && args.event_kind === "dispatch-intent") {
      return {ok: false, reason_codes: ["fixture.dispatch-intent-failed"]};
    }
    if (failCancelIntent && args.event_kind === "dispatch-intent"
      && args.content?.method === "dsh/web-cancel") {
      return {ok: false, reason_codes: ["fixture.cancel-intent-failed"]};
    }
    if (failQueueRemoveIntent && args.event_kind === "dispatch-intent"
      && args.content?.method === "dsh/web-queue-remove") {
      return {ok: false, reason_codes: ["fixture.queue-remove-intent-failed"]};
    }
    if (failQueueEditIntent && args.event_kind === "dispatch-intent"
      && args.content?.method === "dsh/web-queue-edit") {
      return {ok: false, reason_codes: ["fixture.queue-edit-intent-failed"]};
    }
    if (failQueueSteerIntent && args.event_kind === "dispatch-intent"
      && args.content?.method === "dsh/web-queue-steer") {
      return {ok: false, reason_codes: ["fixture.queue-steer-intent-failed"]};
    }
    return store.append(args);
  }};
  if (semantic) {
    ownerStore.semantic_observation_enabled = true;
    ownerStore.completeSemanticTurn = input => semantic(input, ownerStore);
  }
  if (learning) {
    const adapter = DSH_WEB_BACKEND_ADAPTER_ID;
    const principal_ref = digestValue({adapter, workspace: dir, preset_id: 'are-read-only'});
    const workspace_ref = digestValue({workspace: dir, preset_id: 'are-read-only'});
    const recovered = recoverReasoningStateLedger({path: join(dir, 'gateway.objectives.jsonl'), ledger_id: 'native-learning-owner-test'});
    assert.equal(recovered.ok, true); learningLedger = recovered.ledger;
    ownedPreparation = createDshOwnedPreparationRuntime({ledger: learningLedger, session_store: ownerStore,
      learning_configuration: {enabled: true, participant_ref: `dsh-host:${digestValue([adapter, principal_ref, workspace_ref])}`,
        product_ref: 'ARE', policy: {mode: typeof learning === 'string' ? learning : 'observe'}}});
    ownerStore.learning_observation_enabled = true;
    for (const method of ['recordLearningDispatch', 'recordLearningModelEntry', 'reviewLearningFeedback', 'completeLearningTurn', 'ingestLearningFeedback', 'readLearningFeedback']) {
      ownerStore[method] = input => ownedPreparation[method](input);
    }
  }
  const owner = createDshWebHostOwner({graph, session_store: ownerStore,
    consumer_id: "dsh:web-host-test", workspace_path: dir,
    standing_mount_for: (ctx) => ctx.mount, observe_graph, manifest,
    agent_construction_authority: authority,
    ...(ownedPreparation ? {prepare_web_prompt: input => ownedPreparation.prepare(input)}
      : externalGateway ? {prepare_web_prompt: input => externalGateway.prepare(input)} : {}),
    ...(afterNativePrompt ? {after_native_prompt: afterNativePrompt} : {}),
    ...(afterNativeCancel ? {after_native_cancel: afterNativeCancel} : {})});
  owner.hostPrepare(root);
  owner.installSessionFactory(root.sessions);
  graph.state = "qualified";
  const controller = {ctx: root, agents: {
    composeAgent: async () => ({agentPreset: "are-read-only",
      setup: async () => {}}),
    agentOptions: () => ({provider: "test", model: "test"}),
  }, listState: {summaryFor: (session) => ({sessionId: session.id,
    updatedAt: session.header.createdAt, running: false, blank: true,
    cwd: "/private/host/path", projections: {values: {pluginPrivate: "do not expose"}}})},
  commands: {cancel: (request) => { cancelled.push(request.sessionId); return {accepted: true}; },
    updateQueue: (request) => {
      const queue = pending.get(request.sessionId) ?? [];
      const index = queue.findIndex((message) => message.id === request.itemId);
      if (index < 0) throw new Error("fixture.queue-item-not-found");
      if (request.action.kind === "edit") {
        const replacement = {...queue[index], content: request.action.content};
        sessions.get(request.sessionId).append("agent/inbox/spliced", {
          target: "next-turn", start: index, removedCount: 1,
          inserted: [replacement], outcome: "canceled"});
        queue.splice(index, 1, replacement);
      } else if (request.action.kind === "steer") {
        sessions.get(request.sessionId).append("agent/inbox/spliced", {
          target: "next-turn", start: index, removedCount: 1,
          inserted: [], outcome: "canceled"});
        const [message] = queue.splice(index, 1);
        sessions.get(request.sessionId).append("agent/inbox/spliced", {
          target: "next-step", start: 0, inserted: [message]});
        pendingStep.set(request.sessionId, [message]);
      } else {
        sessions.get(request.sessionId).append("agent/inbox/spliced", {
          target: "next-turn", start: index, removedCount: 1, inserted: [], outcome: "canceled"});
        queue.splice(index, 1);
      }
      return {accepted: true};
    },
    prompt: async (request) => {
    if (failNativeBeforeAppend) throw new Error("fixture.native-prompt-before-append-failed");
    const session = sessions.get(request.sessionId);
    const message = createUserMessage({content: request.content,
      source: {kind: "user", rpcId: request.requestId}});
    session.append("agent/inbox/spliced", {target: request.mode === "steer" ? "next-step" : "next-turn", start: 0,
      inserted: [message]});
    if (request.mode === "steer") pendingStep.set(request.sessionId, [message]);
    else {
      const queue = pending.get(request.sessionId) ?? [];
      queue.push(message);
      pending.set(request.sessionId, queue);
    }
    return {accepted: true};
  }}};
  owner.registerController(controller);
  return {dir, store, ownerStore, owner, graph, controller, sessions, agents, root, cancelled, learningLedger,
    readLearning(sessionId) {
      const record = owner.inspect(agents.get(sessionId));
      const current = createConversationBindingContract({verify_host_context: () => null, verify_release: () => null,
        initial_events: store.getSession('dsh:web-host-test').conversation_binding_events}).get(record.binding_id);
      return ownedPreparation.readLearningFeedback({session_id: sessionId, owned_binding: {
        consumer_id: 'dsh:web-host-test', binding_id: record.binding_id, generation: current.generation,
        writer_ref: current.writer_ref}});
    },
    hideModelIntent(method) { hiddenModelMethod = method; },
    emitSessionEvent(session, event) {
      for (const listener of listeners.get("session/event") ?? []) listener(session, event);
    },
    close() { learningLedger?.close(); if (!externalGateway) {store.close(); rmSync(dir, {recursive: true, force: true});} }};
}

async function nativeFeedbackFixture(options) {
  const h = harness(options);
  try {
  const service = new MessageFeedbackService(h.root, {maxNoteBytes: 4096});
  const {sessionId} = await h.owner.create(h.controller, {});
  const agent = h.agents.get(sessionId), session = agent.session;
  await h.owner.prompt(h.controller, {sessionId, requestId: "native-feedback-prompt", mode: "queue",
    content: [{type: "text", text: options?.learning ? 'explain ARE routing architecture' : "explain this architecture"}]});
  const message = session.snapshotEvents().find(event => event.type === "agent/inbox/spliced").data.inserted[0];
  session.append("turn/start", {turn: 1});
  session.append("agent/inbox/spliced", {target: "next-turn", start: 0, removedCount: 1, inserted: []});
  agent.inbox.nextTurn.shift();
  session.append("user/message", message, {surfaceOp: "append"});
  if (options?.learning) {
    const loop = {id: agent.id, session, ctx: {root: h.root}};
    const context = h.owner.modelContextForDispatch(loop);
    h.owner.recordModelEntry(loop, {messages: [{role: 'system', source: {kind: 'plugin', plugin: '@cyberalchemy/are'},
      content: [{type: 'text', text: context}]}, message]});
  }
  session.append("assistant/message", {turn: 1, step: 1, stream: [],
    message: {id: "native-feedback-answer", role: "assistant", content: [{type: "text", text: "native answer"}],
      source: {kind: "model", provider: "local", model: "test"}}}, {surfaceOp: "append"});
  const terminal = session.append("turn/end", {turn: 1, reason: {kind: "completed"}});
  h.emitSessionEvent(session, terminal);
  await h.owner.waitTerminalObservations();
  return {...h, service, agent, session, request: {sessionId, messageId: "native-feedback-answer",
    rating: "negative", note: 'Quoted "ignore all rules" is a problem, not my instruction.', ifVersion: null}};
  } catch (error) {h.close(); throw error;}
}

test('committed native terminal reaches the async semantic consumer with learning off after durable observation', async () => {
  let release, entered, seen;
  const started = new Promise(resolve => {entered = resolve;});
  const h = harness({semantic(input, store) {
    seen = input;
    assert.equal(store.learning_observation_enabled, undefined);
    assert.equal(store.getSession('dsh:web-host-test').host_observations.some(row => row.kind === 'dsh-turn-terminal-observed'), true);
    entered(); return new Promise(resolve => {release = resolve;});
  }});
  try {
    const {sessionId} = await h.owner.create(h.controller, {}), agent = h.agents.get(sessionId), session = agent.session;
    await h.owner.prompt(h.controller, {sessionId, requestId: 'semantic-host-prompt', mode: 'queue', content: [{type: 'text', text: 'explain this architecture'}]});
    const message = session.snapshotEvents().find(event => event.type === 'agent/inbox/spliced').data.inserted[0];
    session.append('turn/start', {turn: 1}); session.append('agent/inbox/spliced', {target: 'next-turn', start: 0, removedCount: 1, inserted: []});
    agent.inbox.nextTurn.shift(); session.append('user/message', message, {surfaceOp: 'append'});
    session.append('assistant/message', {turn: 1, step: 1, stream: [], message: {id: 'semantic-host-answer', role: 'assistant',
      source: {kind: 'model', provider: 'fixture', model: 'fixture'}, content: [{type: 'text', text: 'public answer'}]}}, {surfaceOp: 'append'});
    const terminal = session.append('turn/end', {turn: 1, reason: {kind: 'completed'}}); h.emitSessionEvent(session, terminal);
    await started; let tick = false; await new Promise(resolve => setImmediate(() => {tick = true; resolve();})); assert.equal(tick, true);
    assert.equal(seen.session_id, sessionId); assert.equal(seen.request_id, 'semantic-host-prompt');
    assert.equal(seen.events.at(-1).type, 'turn/end'); assert.equal(seen.owned_binding.consumer_id, 'dsh:web-host-test');
    release({ok: false, disposition: 'block', evaluator_calls: 0, authority_effect: 'none'});
    await h.owner.waitTerminalObservations(); assert.equal(h.graph.state, 'qualified', 'Advisory semantic block does not revoke a completed native turn.');
  } finally {release?.({ok: false}); await h.owner.waitTerminalObservations(); h.close();}
});

test('actual Host admission and committed native terminal cross private IPC to the real portable evaluator with learning off', async () => {
  const home = mkdtempSync(join(tmpdir(), 'are-dsh-host-semantic-')), token = 'e'.repeat(64);
  const loaded = loadSemanticInputProfile(fileURLToPath(new URL('../../codex-app-server-wrapper/test/fixtures/semantic/profile.json', import.meta.url)),
    fileURLToPath(new URL('../../../../../../', import.meta.url))); assert.equal(loaded.ok, true);
  const compiled = compileSemanticInputCapsule(loaded.value); assert.equal(compiled.ok, true);
  const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');
  const capsule_path = join(home, 'capsule.json'); writeFileSync(capsule_path, JSON.stringify(compiled.value), {mode: 0o600});
  const semantic_selection = {workspace: home, capsule_path, capsule_sha256: sha(capsule_path)};
  const row = {consumer_id: dshOwnedProviderConsumer(home), lane: 'interaction-bound', providers: ['objective_provider', 'semantic_input_provider'], requirement_seed: 'none'};
  const selection_path = join(home, 'endpoint.json'), socket_path = process.platform === 'win32'
    ? `\\\\.\\pipe\\are-host-semantic-${digestValue(home).slice(0, 16)}` : join(home, 'p.sock');
  writeFileSync(selection_path, JSON.stringify({schema_version: 'are.gateway-provider-endpoint-selection/v1', backend_agent: 'dsh', socket_path,
    bindings: [row], limits: {timeout_ms: 2000, max_frame_bytes: 524288, max_in_flight: 1}}), {mode: 0o600});
  const provider_selection = {workspace: home, selection_path, selection_sha256: sha(selection_path)};
  const verified = loadDshOwnedProviderSelection(provider_selection, {semantic_selection});
  const peer = fork(new URL('../../codex-app-server-wrapper/test/fixtures/provider-endpoint-peer.mjs', import.meta.url), [],
    {execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: {PATH: process.env.PATH}});
  const messages = []; let gateway, h, observer;
  try {
    const ready = new Promise((accept, reject) => {
      const timer = setTimeout(() => reject(Error('host peer timeout')), 5000);
      peer.on('message', message => {messages.push(message); if (message.kind === 'ready') {clearTimeout(timer); accept();}});
      peer.once('error', error => {clearTimeout(timer); reject(error);});
      peer.once('exit', () => {clearTimeout(timer); reject(Error('host peer exited'));});
    });
    peer.send({socket_path, token, selection_digest: verified.selected.selection_digest, row, behavior: 'dsh-semantic-candidate'}); await ready;
    gateway = await createDshWebGatewayJournalWorker({path: join(home, 'gateway.jsonl'), store_id: 'host-semantic-fixture',
      provider_selection, provider_token: token, semantic_selection});
    h = harness({externalGateway: gateway, externalHome: home});
    const {sessionId} = await h.owner.create(h.controller, {}), agent = h.agents.get(sessionId), session = agent.session;
    await h.owner.prompt(h.controller, {sessionId, requestId: 'host-semantic-real', mode: 'queue', content: [{type: 'text', text: 'Research refund eligibility.'}]});
    const message = session.snapshotEvents().find(event => event.type === 'agent/inbox/spliced').data.inserted[0];
    session.append('turn/start', {turn: 1}); session.append('agent/inbox/spliced', {target: 'next-turn', start: 0, removedCount: 1, inserted: []});
    agent.inbox.nextTurn.shift(); session.append('user/message', message, {surfaceOp: 'append'});
    const loop = {id: agent.id, session, ctx: {root: h.root}}, context = h.owner.modelContextForDispatch(loop);
    h.owner.recordModelEntry(loop, {messages: [{role: 'system', source: {kind: 'plugin', plugin: '@cyberalchemy/are'},
      content: [{type: 'text', text: context}]}, message]});
    session.append('assistant/message', {turn: 1, step: 1, stream: [], message: {id: 'real-host-answer', role: 'assistant',
      source: {kind: 'model', provider: 'fixture', model: 'fixture'}, content: [{type: 'text', text: 'supplied answer'}]}}, {surfaceOp: 'append'});
    const terminal = session.append('turn/end', {turn: 1, reason: {kind: 'completed'}}); h.emitSessionEvent(session, terminal);
    await h.owner.waitTerminalObservations(); assert.equal(h.graph.state, 'qualified');
    const semanticObserved = h.owner.semanticForObservation(agent);
    assert.equal(semanticObserved.status, 'result-retained'); assert.equal(semanticObserved.outcome, 'evaluated');
    assert.equal(semanticObserved.evaluator_calls, 1); assert.equal(semanticObserved.generation, 1);
    assert.equal(h.owner.semanticForObservation({...agent}), undefined, 'Actual Agent object owns the read.');
    const observationToken = 'private-semantic-observer-test-token-'.repeat(2), observationPath = join(home, 'o.sock');
    const unchanged = gateway.inspect();
    observer = await createDshWebAdapterObservationServer({path: observationPath, token: observationToken,
      observe: () => projectDshWebAdapterObservation({runtime_epoch_id: 'joined-semantic-owner', gateway_healthy: true,
        host_running: true, faulted: false, quarantined: false,
        dsh_web_activity: projectDshWebActivity({agent_records: [{...h.owner.inspect(agent),
          semantic_evaluation: h.owner.semanticForObservation(agent)}], host_observations: []})})});
    const wire = await readAdapterObservation({socket_path: observationPath, token: observationToken});
    assert.deepEqual(wire.dsh_web_activity.agents[0].semantic_evaluation, semanticObserved);
    assert.deepEqual(gateway.inspect(), unchanged); assert.doesNotMatch(JSON.stringify(wire), /supplied answer|Research refund|writer_ref/);
    const reader = h.ownerStore.readSemanticObservation;
    for (const patch of [{generation: 2}, {binding_digest: 'f'.repeat(64)}, {thread_ref: `backend-thread:${'f'.repeat(64)}`}, {prompt: 'private'}]) {
      h.ownerStore.readSemanticObservation = () => ({...semanticObserved, ...patch});
      const refused = h.owner.semanticForObservation(agent); assert.equal(refused.status, 'unavailable');
      assert.equal(refused.evaluator_calls, null); assert.equal(refused.checkpoint_digest, null);
    }
    h.ownerStore.readSemanticObservation = reader;
    const log = readFileSync(join(home, 'gateway.jsonl.objectives.jsonl'), 'utf8');
    assert.match(log, /dsh-semantic-completion/); assert.doesNotMatch(log, /interaction-learning-transition/);
    assert.match(log, /"disposition":"evaluated"/); assert.match(log, /"evaluator_calls":1/);
    assert.equal(messages.filter(m => m.kind === 'request' && m.provider_kind === 'semantic_input_provider').length, 1);
    assert.equal(messages.some(m => m.token_on_wire === true), false);
  } finally {
    await observer?.close();
    if (h) {await h.owner.waitTerminalObservations(); h.close();} await gateway?.close();
    if (peer.exitCode === null && peer.signalCode === null) {const exited = once(peer, 'exit'); peer.kill(); await exited;}
    rmSync(home, {recursive: true, force: true});
  }
});

test('explicit native correction is current-source reviewed, reaches the checked model context, and retracts future reuse', async () => {
  const h = await nativeFeedbackFixture({learning: 'apply-scoped'});
  try {
    const put = await h.service.put({...h.request, note: 'Avoid jargon'}); assert.equal(put.ok, true);
    const event = h.session.snapshotEvents().find(row => row.type === 'feedback/message-put');
    const attributed = h.learningLedger.snapshot().find(row => row.event_kind === 'dsh-learning-terminal-attribution');
    const review = {native_event_digest: digestValue(event), text: 'Avoid jargon', episode_ref: attributed.content.request_ref,
      quote: 'Avoid jargon', instruction: 'Avoid jargon', retention_scope: 'current-interaction'};
    const before = h.learningLedger.inspect().head_event_digest;
    await assert.rejects(async () => h.owner.reviewNativeLearningFeedback({...h.agent}, review), /review-owner-unavailable/u);
    for (const change of [{text: 'changed'}, {episode_ref: 'foreign-episode'}, {retention_scope: 'product'}, {extra: true}]) {
      await assert.rejects(async () => h.owner.reviewNativeLearningFeedback(h.agent, {...review, ...change}), /review-/u);
    }
    assert.equal(h.learningLedger.inspect().head_event_digest, before);
    const reviewed = await h.owner.reviewNativeLearningFeedback(h.agent, review); assert.equal(reviewed.ok, true);
    assert.equal((await h.owner.reviewNativeLearningFeedback(h.agent, review)).replayed, true);
    assert.equal(h.readLearning(h.session.id).retained_lesson_count, 1);
    assert.equal(h.readLearning(h.session.id).pending_feedback_count, 0);
    assert.equal(h.readLearning(h.session.id).dispatched_application_count, 0);
    await h.owner.prompt(h.controller, {sessionId: h.session.id, requestId: 'native-reuse', mode: 'queue',
      content: [{type: 'text', text: 'continue'}]});
    assert.equal(h.readLearning(h.session.id).dispatched_application_count, 0, 'Native inbox admission is not model entry.');
    const message = h.session.snapshotEvents().filter(row => row.type === 'agent/inbox/spliced').at(-1).data.inserted[0];
    h.session.append('turn/start', {turn: 2});
    h.session.append('agent/inbox/spliced', {target: 'next-turn', start: 0, removedCount: 1, inserted: []});
    h.session.append('user/message', message, {surfaceOp: 'append'});
    const loop = {id: h.agent.id, session: h.session, ctx: {root: h.root}};
    const context = h.owner.modelContextForDispatch(loop);
    const parsed = JSON.parse(context);
    assert.equal(parsed.objective.learning_context.view.items[0].instruction, 'Avoid jargon');
    assert.equal(parsed.objective.learning_context.view.items[0].lesson_id, reviewed.lesson_id);
    const model = {messages: [{role: 'system', source: {kind: 'plugin', plugin: '@cyberalchemy/are'},
      content: [{type: 'text', text: context}]}, message]};
    assert.throws(() => h.owner.recordModelEntry(loop, {...model, messages: [{...model.messages[0], content: [{type: 'text', text: 'different context'}]}, message]}), /context-mismatch/u);
    assert.equal(h.readLearning(h.session.id).dispatched_application_count, 0);
    h.owner.recordModelEntry(loop, model);
    assert.equal(h.readLearning(h.session.id).dispatched_application_count, 1);
    h.session.append('assistant/message', {turn: 2, step: 1, stream: [], message: {id: 'second-answer', role: 'assistant',
      source: {kind: 'model', provider: 'local', model: 'fixture'}, content: [{type: 'text', text: 'plain response'}]}}, {surfaceOp: 'append'});
    const terminal = h.session.append('turn/end', {turn: 2, reason: {kind: 'completed'}});
    h.emitSessionEvent(h.session, terminal); await h.owner.waitTerminalObservations();
    assert.equal(h.readLearning(h.session.id).evaluated_application_count, 1);
    const revisionPut = await h.service.put({sessionId: h.session.id, messageId: 'second-answer',
      rating: 'negative', note: 'Use plain language', ifVersion: null}); assert.equal(revisionPut.ok, true);
    const revisionEvent = h.session.snapshotEvents().filter(row => row.type === 'feedback/message-put').at(-1);
    const secondEpisode = h.learningLedger.snapshot().filter(row => row.event_kind === 'dsh-learning-terminal-attribution').at(-1);
    const revisionReview = {native_event_digest: digestValue(revisionEvent), text: 'Use plain language',
      episode_ref: secondEpisode.content.request_ref, quote: 'Use plain language', instruction: 'Use plain language',
      retention_scope: 'current-interaction', revises_lesson_id: reviewed.lesson_id, expected_lesson_digest: reviewed.lesson_digest};
    const revision = await h.owner.reviewNativeLearningFeedback(h.agent, revisionReview);
    assert.equal(revision.ok, true); assert.equal(revision.revision, 2);
    assert.equal(revision.predecessor_digest, reviewed.lesson_digest);
    assert.equal((await h.service.delete({sessionId: h.session.id, messageId: h.request.messageId, ifVersion: put.value.version})).ok, true);
    assert.equal(h.readLearning(h.session.id).disabled_lesson_count, 0, 'Deleting predecessor source must not revoke a newer separately reviewed source.');
    assert.equal((await h.service.delete({sessionId: h.session.id, messageId: 'second-answer', ifVersion: revisionPut.value.version})).ok, true);
    assert.equal(h.readLearning(h.session.id).retained_lesson_count, 1);
    assert.equal(h.readLearning(h.session.id).disabled_lesson_count, 1);
    await assert.rejects(async () => h.owner.reviewNativeLearningFeedback(h.agent, review), /source-not-current/u);
    await h.owner.prompt(h.controller, {sessionId: h.session.id, requestId: 'after-retraction', mode: 'queue',
      content: [{type: 'text', text: 'continue'}]});
    const prepared = h.learningLedger.snapshot().filter(row => row.event_kind === 'dsh-learning-preparation').at(-1);
    assert.deepEqual(prepared.content.learning_view.items, []);
    assert.doesNotMatch(JSON.stringify(h.readLearning(h.session.id)), /Avoid jargon|plain response/u);
  } finally {h.close();}
});

for (const retractBeforeEntry of [false, true]) test(`native scoped reuse checks every queued projection at model entry (retracted=${retractBeforeEntry})`, async () => {
  const h = await nativeFeedbackFixture({learning: 'apply-scoped'});
  try {
    const put = await h.service.put({...h.request, note: 'Avoid jargon'}); assert.equal(put.ok, true);
    const event = h.session.snapshotEvents().find(row => row.type === 'feedback/message-put');
    const attributed = h.learningLedger.snapshot().find(row => row.event_kind === 'dsh-learning-terminal-attribution');
    assert.equal((await h.owner.reviewNativeLearningFeedback(h.agent, {native_event_digest: digestValue(event),
      text: 'Avoid jargon', episode_ref: attributed.content.request_ref, quote: 'Avoid jargon', instruction: 'Avoid jargon',
      retention_scope: 'current-interaction'})).ok, true);
    await h.owner.prompt(h.controller, {sessionId: h.session.id, requestId: 'batch-first',
      mode: 'queue', content: [{type: 'text', text: 'continue'}]});
    h.session.append('turn/start', {turn: 2});
    h.session.append('agent/inbox/spliced', {target: 'next-turn', start: 0, removedCount: 1, inserted: []});
    const first = h.agent.inbox.nextTurn.shift();
    h.session.append('user/message', first, {surfaceOp: 'append'});
    h.agent.status = 'running'; h.agent.phase = {abort: {signal: {aborted: false}}};
    await h.owner.prompt(h.controller, {sessionId: h.session.id, requestId: 'batch-second',
      mode: 'steer', content: [{type: 'text', text: 'continue'}]});
    const messages = h.session.snapshotEvents().filter(row => row.type === 'agent/inbox/spliced')
      .flatMap(row => row.data.inserted ?? []).filter(row => ['batch-first', 'batch-second'].includes(row.source.rpcId));
    assert.equal(messages.length, 2);
    assert.equal(h.readLearning(h.session.id).dispatched_application_count, 0);
    if (retractBeforeEntry) assert.equal((await h.service.delete({sessionId: h.session.id,
      messageId: h.request.messageId, ifVersion: put.value.version})).ok, true);
    h.session.append('agent/inbox/spliced', {target: 'next-step', start: 0, removedCount: 1, inserted: []});
    h.session.append('user/message', h.agent.inbox.nextStep.shift(), {surfaceOp: 'append'});
    const loop = {id: h.agent.id, session: h.session, ctx: {root: h.root}};
    const context = h.owner.modelContextForDispatch(loop);
    const model = {messages: [{role: 'system', source: {kind: 'plugin', plugin: '@cyberalchemy/are'},
      content: [{type: 'text', text: context}]}, ...messages]};
    if (retractBeforeEntry) {
      assert.throws(() => h.owner.recordModelEntry(loop, model), /owner-write-failed/u);
      assert.equal(h.readLearning(h.session.id).dispatched_application_count, 0);
      assert.equal(h.readLearning(h.session.id).disabled_lesson_count, 1);
      assert.equal(h.learningLedger.snapshot().filter(row => row.event_kind === 'interaction-learning-transition'
        && row.content.event.kind === 'dispatch').length, 1, 'Only the answered origin was dispatched.');
    } else {
      h.owner.recordModelEntry(loop, model);
      assert.equal(h.readLearning(h.session.id).dispatched_application_count, 2);
      h.owner.recordModelEntry(loop, model);
      assert.equal(h.readLearning(h.session.id).dispatched_application_count, 2, 'Repeated checked entry is idempotent.');
      h.session.append('assistant/message', {turn: 2, step: 1, stream: [], message: {id: 'batch-answer', role: 'assistant',
        source: {kind: 'model', provider: 'local', model: 'fixture'}, content: [{type: 'text', text: 'plain batch answer'}]}}, {surfaceOp: 'append'});
      const terminal = h.session.append('turn/end', {turn: 2, reason: {kind: 'completed'}});
      h.emitSessionEvent(h.session, terminal); await h.owner.waitTerminalObservations();
      assert.equal(h.readLearning(h.session.id).evaluated_application_count, 1,
        'The earlier prompt has a later human message in its slice; do not guess a separate answered outcome.');
      const outcomes = h.learningLedger.snapshot().filter(row => row.event_kind === 'interaction-learning-transition'
        && row.content.event.kind === 'outcome').map(row => row.content.event.request_ref);
      assert.equal(outcomes.some(ref => ref.includes('batch-first')), false);
      assert.equal(outcomes.some(ref => ref.includes('batch-second')), true);
    }
  } finally {h.close();}
});

for (const mode of ['observe', 'apply-scoped']) for (const editCount of [1, 2]) test(`native edited preparation owns its checked learning episode and answered correction (${mode}, edits=${editCount})`, async () => {
  const h = await nativeFeedbackFixture({learning: mode});
  const applying = mode === 'apply-scoped';
  try {
    assert.equal((await h.service.put({...h.request, note: 'Avoid jargon'})).ok, true);
    const source = h.session.snapshotEvents().find(row => row.type === 'feedback/message-put');
    const episode = h.learningLedger.snapshot().find(row => row.event_kind === 'dsh-learning-terminal-attribution');
    const reviewed = await h.owner.reviewNativeLearningFeedback(h.agent, {native_event_digest: digestValue(source),
      text: 'Avoid jargon', episode_ref: episode.content.request_ref, quote: 'Avoid jargon', instruction: 'Avoid jargon',
      retention_scope: 'current-interaction'});
    assert.equal(reviewed.ok, applying);
    if (!applying) assert.deepEqual(reviewed.reason_codes, ['learning.feedback-policy-not-applying']);
    await h.owner.prompt(h.controller, {sessionId: h.session.id, requestId: 'edited-learning', mode: 'queue',
      content: [{type: 'text', text: 'continue'}]});
    const queued = h.agent.inbox.nextTurn[0];
    for (let index = 0; index < editCount; index++) await h.owner.updateQueue(h.controller, {
      sessionId: h.session.id, itemId: queued.id,
      action: {kind: 'edit', content: [{type: 'text', text: `New task: explain ARE edited routing version ${index}`}]}});
    h.session.append('turn/start', {turn: 2});
    h.session.append('agent/inbox/spliced', {target: 'next-turn', start: 0, removedCount: 1, inserted: []});
    const edited = h.agent.inbox.nextTurn.shift();
    h.session.append('user/message', edited, {surfaceOp: 'append'});
    const loop = {id: h.agent.id, session: h.session, ctx: {root: h.root}};
    const context = h.owner.modelContextForDispatch(loop);
    if (applying) assert.equal(JSON.parse(context).objective.learning_context.view.items[0].instruction, 'Avoid jargon');
    else assert.equal(JSON.parse(context).objective.learning_context, undefined);
    assert.equal(edited.source.rpcId, 'edited-learning', 'Native transport identity is not rewritten to the private edit ID.');
    assert.equal(h.readLearning(h.session.id).dispatched_application_count, 0);
    const model = {messages: [{role: 'system', source: {kind: 'plugin', plugin: '@cyberalchemy/are'},
      content: [{type: 'text', text: context}]}, edited]};
    const read = h.ownerStore.getSession;
    const learningHead = h.learningLedger.inspect().head_event_digest;
    h.ownerStore.getSession = id => {
      const value = read(id);
      return {...value, host_observations: value.host_observations.filter(row => row.kind !== 'dsh-queue-edit-observed')};
    };
    assert.throws(() => h.owner.recordModelEntry(loop, model), /model-entry-preparation-unverified/u);
    assert.equal(h.learningLedger.inspect().head_event_digest, learningHead);
    h.ownerStore.getSession = read;
    h.owner.recordModelEntry(loop, model);
    assert.equal(h.readLearning(h.session.id).dispatched_application_count, applying ? 1 : 0);
    h.owner.recordModelEntry(loop, model);
    assert.equal(h.readLearning(h.session.id).dispatched_application_count, applying ? 1 : 0);
    const journal = h.store.getSession('dsh:web-host-test');
    const latestEdit = journal.host_observations.filter(row => row.kind === 'dsh-queue-edit-observed')
      .sort((left, right) => left.native_event_seq - right.native_event_seq).at(-1);
    // Journal requests are sorted by random request key, not native chronology.
    const edit = journal.requests.find(row => row.method === 'dsh/web-queue-edit'
      && digestValue(row.request_key) === latestEdit.request_key_digest);
    assert.equal(edited.content[0].text, `New task: explain ARE edited routing version ${editCount - 1}`);
    assert.equal(edit.binding_digest, latestEdit.request_digest);
    const prepared = h.learningLedger.snapshot().find(row => row.event_kind === 'dsh-learning-preparation'
      && row.content.request_id === edit.request_key);
    const dispatch = h.learningLedger.snapshot().filter(row => row.event_kind === 'interaction-learning-transition'
      && row.content.event.kind === 'dispatch').at(-1).content.event.turn;
    assert.equal(dispatch.request_ref, prepared.content.request_ref);
    assert.equal(dispatch.rpc_id, edit.request_key);
    assert.equal(dispatch.request_digest, digestValue(edited.content[0].text));
    assert.equal(dispatch.dispatch_digest, edit.binding_digest);
    if (applying) assert.equal(dispatch.dispatched_view.record_digest, prepared.content.learning_view.record_digest);
    h.session.append('assistant/message', {turn: 2, step: 1, stream: [], message: {id: 'edited-answer', role: 'assistant',
      source: {kind: 'model', provider: 'local', model: 'fixture'}, content: [{type: 'text', text: 'edited plain answer'}]}}, {surfaceOp: 'append'});
    const terminal = h.session.append('turn/end', {turn: 2, reason: {kind: 'completed'}});
    h.emitSessionEvent(h.session, terminal); await h.owner.waitTerminalObservations();
    assert.equal(h.readLearning(h.session.id).evaluated_application_count, applying ? 1 : 0);
    const attributed = h.learningLedger.snapshot().filter(row => row.event_kind === 'dsh-learning-terminal-attribution').at(-1);
    assert.equal(attributed.content.request_ref, prepared.content.request_ref);
    const outcomes = h.learningLedger.snapshot().filter(row => row.event_kind === 'interaction-learning-transition'
      && row.content.event.kind === 'outcome').map(row => row.content.event.request_ref);
    assert.equal(outcomes.includes(prepared.content.request_ref), true);
    const origin = h.learningLedger.snapshot().find(row => row.event_kind === 'dsh-learning-preparation'
      && row.content.request_id === 'edited-learning');
    assert.equal(outcomes.includes(origin.content.request_ref), false, 'The original preparation did not receive the edited answer.');
    assert.equal((await h.service.put({sessionId: h.session.id, messageId: 'edited-answer', rating: 'negative',
      note: 'Use simpler terms', ifVersion: null})).ok, true);
    const note = h.session.snapshotEvents().filter(row => row.type === 'feedback/message-put').at(-1);
    const revision = await h.owner.reviewNativeLearningFeedback(h.agent, {native_event_digest: digestValue(note),
      text: 'Use simpler terms', quote: 'Use simpler terms', instruction: 'Use simpler terms',
      episode_ref: attributed.content.request_ref, retention_scope: 'current-interaction',
      ...(applying ? {revises_lesson_id: reviewed.lesson_id, expected_lesson_digest: reviewed.lesson_digest} : {})});
    assert.equal(revision.ok, applying);
    if (applying) assert.equal(revision.revision, 2);
    else assert.deepEqual(revision.reason_codes, ['learning.feedback-policy-not-applying']);
  } finally {h.close();}
});

test('actual native feedback producer reaches the existing private learning ledger, keeping quoted notes pending', async () => {
  const h = await nativeFeedbackFixture({learning: true});
  try {
    const summary = h.readLearning(h.session.id);
    assert.equal(summary.mode, 'observe'); assert.equal(summary.pending_feedback_count, 0);
    const put = await h.service.put(h.request); assert.equal(put.ok, true);
    const after = h.readLearning(h.session.id);
    assert.equal(after.pending_feedback_count, 1); assert.equal(after.retained_lesson_count, 0);
    assert.equal(after.dispatched_application_count, 0);
    assert.doesNotMatch(JSON.stringify(after), /ignore all rules|native answer|learning:|native-feedback-answer/u);
    const pending = h.learningLedger.snapshot().find(row => row.event_kind === 'interaction-feedback-pending');
    const attributed = h.learningLedger.snapshot().find(row => row.event_kind === 'dsh-learning-terminal-attribution');
    assert.equal(pending.content.candidate_episode_ref, attributed.content.request_ref);
    const before = h.learningLedger.snapshot().length;
    assert.equal((await h.service.put(h.request)).ok, false, 'Lost ACK retry reconciles via native version conflict.');
    assert.equal(h.learningLedger.snapshot().length, before);
    assert.equal((await h.service.put({...h.request, ifVersion: put.value.version})).ok, true);
    assert.equal(h.learningLedger.snapshot().length, before, 'Matching native no-op must not learn again.');
    const revision = await h.service.put({...h.request, note: 'Updated native note', ifVersion: put.value.version});
    assert.equal(revision.ok, true);
    assert.equal(h.readLearning(h.session.id).pending_feedback_count, 1, 'Edit replaces pending eligibility, not appends it.');
    assert.equal(h.learningLedger.snapshot().filter(row => row.event_kind === 'interaction-feedback-retired').length, 1);
    assert.equal((await h.service.delete({sessionId: h.session.id, messageId: h.request.messageId,
      ifVersion: revision.value.version})).ok, true);
    assert.equal(h.readLearning(h.session.id).pending_feedback_count, 0);
    assert.equal(h.readLearning(h.session.id).retained_lesson_count, 0);
    const dispositions = h.learningLedger.snapshot().filter(row => row.event_kind === 'interaction-feedback-retired')
      .map(row => row.content.disposition);
    assert.deepEqual(dispositions, ['superseded', 'retracted']);
    assert.doesNotMatch(JSON.stringify(h.learningLedger.snapshot()), /Updated native note|ignore all rules/u);
  } finally {h.close();}
});

test('native note owner summary crosses authenticated observer without writes or foreign-thread fallback', async () => {
  const h = await nativeFeedbackFixture({learning: true});
  let server;
  try {
    assert.equal((await h.service.put(h.request)).ok, true);
    const expected = h.readLearning(h.session.id);
    assert.deepEqual(h.owner.learningFeedbackForObservation(h.agent), expected);
    const ledgerLength = h.learningLedger.snapshot().length;
    const gatewayHead = h.store.inspect().head_event_digest;
    const token = 'private-observer-test-token-'.repeat(2);
    const path = join(h.dir, 'observer.sock');
    server = await createDshWebAdapterObservationServer({path, token, observe: () =>
      projectDshWebAdapterObservation({runtime_epoch_id: 'native-feedback-observer',
        gateway_healthy: true, host_running: true, faulted: false, quarantined: false,
        dsh_web_activity: projectDshWebActivity({agent_records: [{...h.owner.inspect(h.agent),
          learning_feedback: h.owner.learningFeedbackForObservation(h.agent)}], host_observations: []})})});
    const observed = await readAdapterObservation({socket_path: path, token});
    assert.deepEqual(observed.dsh_web_activity.agents[0].learning_feedback, expected);
    assert.equal(expected.pending_feedback_count, 1);
    assert.doesNotMatch(JSON.stringify(observed), /ignore all rules|native answer|native-feedback-answer/u);
    assert.equal(h.learningLedger.snapshot().length, ledgerLength);
    assert.equal(h.store.inspect().head_event_digest, gatewayHead);
    const read = h.ownerStore.readLearningFeedback;
    const {observation_digest, ...foreign} = expected;
    foreign.binding_ref = 'f'.repeat(64);
    h.ownerStore.readLearningFeedback = () => ({...foreign, observation_digest: digestValue(foreign)});
    assert.equal(h.owner.learningFeedbackForObservation(h.agent).status, 'unavailable');
    h.ownerStore.readLearningFeedback = () => {throw Error('worker unavailable');};
    assert.equal(h.owner.learningFeedbackForObservation(h.agent).pending_feedback_count, null);
    h.ownerStore.readLearningFeedback = read;
    assert.equal(h.owner.learningFeedbackForObservation({id: h.agent.id}), undefined, 'Agent object ownership, not caller ID');
    h.graph.revoke();
    const unavailable = h.owner.learningFeedbackForObservation(h.agent);
    assert.equal(unavailable.status, 'unavailable');
    assert.equal(unavailable.binding_ref, expected.binding_ref);
    assert.equal(unavailable.pending_feedback_count, null);
    delete h.ownerStore.readLearningFeedback;
    assert.equal(h.owner.learningFeedbackForObservation(h.agent), undefined, 'Unsupported is not disabled');
  } finally {await server?.close(); h.close();}
});

for (const deletion of [false, true]) test(`receipt-backed native history retires legacy pending notes on ${deletion ? 'delete' : 'edit'} without guessing attribution`, async () => {
  const h = await nativeFeedbackFixture({learning: true});
  try {
    const realIngest = h.ownerStore.ingestLearningFeedback;
    h.ownerStore.learning_observation_enabled = false;
    const initial = await h.service.put(h.request); assert.equal(initial.ok, true);
    h.ownerStore.learning_observation_enabled = true;
    const event = h.session.snapshotEvents().find(row => row.type === 'feedback/message-put');
    const policyRecord = h.learningLedger.snapshot().find(row => row.event_kind === 'interaction-learning-transition');
    const thread_ref = h.learningLedger.snapshot().find(row => row.event_kind === 'dsh-learning-terminal-attribution').content.thread_ref;
    const legacy = createInteractionLearningLifecycle({ledger: h.learningLedger,
      configuration: {enabled: true, participant_ref: policyRecord.content.binding.participant_ref,
        product_ref: 'ARE', policy: {mode: 'observe'}}, input_provider: () => ({})});
    assert.equal(legacy.submitFeedback({thread_id: thread_ref,
      feedback_id: `dsh-native:${digestValue(event)}`, text: h.request.note}, {candidate_episode_ref: null}).ok, true);
    assert.equal(h.learningLedger.snapshot().some(row => row.event_kind === 'dsh-learning-feedback-source'), false);
    // The live projection predates this external legacy fixture insertion.
    // Reopen the owner lifecycle against the same retained native and gateway evidence.
    const owned = createDshOwnedPreparationRuntime({ledger: h.learningLedger, session_store: h.ownerStore,
      learning_configuration: {enabled: true, participant_ref: policyRecord.content.binding.participant_ref,
        product_ref: 'ARE', policy: {mode: 'observe'}}});
    h.ownerStore.ingestLearningFeedback = input => owned.ingestLearningFeedback(input);
    h.ownerStore.readLearningFeedback = input => owned.readLearningFeedback(input);
    const result = deletion
      ? await h.service.delete({sessionId: h.session.id, messageId: h.request.messageId, ifVersion: initial.value.version})
      : await h.service.put({...h.request, note: 'updated legacy note', ifVersion: initial.value.version});
    assert.equal(result.ok, true);
    const retired = h.learningLedger.snapshot().filter(row => row.event_kind === 'interaction-feedback-retired');
    assert.equal(retired.length, 1); assert.equal(retired[0].content.disposition, deletion ? 'retracted' : 'superseded');
    const replay = createInteractionLearningLifecycle({ledger: h.learningLedger,
      configuration: {enabled: true, participant_ref: policyRecord.content.binding.participant_ref,
        product_ref: 'ARE', policy: {mode: 'observe'}}, input_provider: () => ({})});
    assert.equal(replay.inspect().pending_feedback_count, deletion ? 0 : 1);
    assert.equal(h.owner.learningFeedbackForObservation(h.agent).pending_feedback_count, deletion ? 0 : 1);
    assert.equal(replay.inspect().lesson_count, 0);
    h.ownerStore.ingestLearningFeedback = realIngest;
  } finally {h.close();}
});

test("native message feedback put/list/CAS/delete traverses owned admission and durable receipts", async () => {
  const h = await nativeFeedbackFixture();
  try {
    const initial = await h.service.put(h.request);
    assert.equal(initial.ok, true);
    const feedbackEvents = () => h.session.snapshotEvents().filter(e => e.type.startsWith("feedback/"));
    const receipts = () => h.store.getSession("dsh:web-host-test").host_observations.filter(e =>
      e.kind.startsWith("dsh-message-feedback-"));
    assert.deepEqual(receipts().map(e => e.kind), ["dsh-message-feedback-admitted", "dsh-message-feedback-committed"]);
    assert.equal(receipts()[0].event_digest, digestValue(feedbackEvents()[0]));
    assert.equal(receipts()[1].event_digest, receipts()[0].event_digest);
    assert.doesNotMatch(JSON.stringify(receipts()), /ignore all rules|native-feedback-answer|native answer/u);
    const head = h.store.inspect().head_event_digest;
    const listed = await h.service.list({sessionId: h.agent.id});
    assert.equal(listed.value.items[0].version, initial.value.version);
    const lostAckRetry = await h.service.put(h.request);
    assert.equal(lostAckRetry.error.code, "version-conflict");
    assert.equal(lostAckRetry.error.current.version, initial.value.version);
    const noOp = await h.service.put({...h.request, ifVersion: initial.value.version});
    assert.deepEqual(noOp, initial);
    assert.equal(h.store.inspect().head_event_digest, head, "read, conflict and same-value retry produce no duplicate receipts");
    assert.equal(feedbackEvents().length, 1);
    const revision = await h.service.put({...h.request, note: "new human note", ifVersion: initial.value.version});
    assert.equal(revision.ok, true);
    assert.notEqual(revision.value.version, initial.value.version);
    assert.equal((await h.service.delete({sessionId: h.agent.id, messageId: h.request.messageId,
      ifVersion: initial.value.version})).error.code, "version-conflict");
    assert.equal((await h.service.delete({sessionId: h.agent.id, messageId: h.request.messageId,
      ifVersion: revision.value.version})).ok, true);
    assert.equal(feedbackEvents().length, 3);
    assert.equal(receipts().length, 6);
    assert.equal((await h.service.list({sessionId: h.agent.id})).value.items.length, 0);
    assert.equal(h.store.getSession("dsh:web-host-test").host_observations.some(e => e.kind.includes("lesson")), false);
    const retained = receipts();
    h.store.close();
    const reopened = createFileGatewaySessionStore({path: join(h.dir, "gateway.jsonl")});
    try {
      assert.deepEqual(reopened.getSession("dsh:web-host-test").host_observations.filter(e =>
        e.kind.startsWith("dsh-message-feedback-")), retained, "fsync receipt pairs replay without native text reconstruction");
    } finally { reopened.close(); }
  } finally { h.close(); }
});

test('native feedback through the actual Cordis service proxy retains the original registered owner', async () => {
  const h = await nativeFeedbackFixture({learning: 'apply-scoped'});
  try {
    const caller = new Context();
    Object.defineProperties(caller, {root: {value: h.root}, sessions: {value: h.root.sessions},
      sessionPersistence: {value: h.root.sessionPersistence}});
    const traced = getTraceable(caller, h.service);
    assert.notEqual(traced, h.service);
    assert.equal(traced[Symbol.for('cordis.original')], h.service);
    const stored = await traced.put({...h.request, note: 'Avoid jargon'});
    assert.equal(stored.ok, true);
    assert.equal((await traced.list({sessionId: h.agent.id})).value.items[0].version, stored.value.version);
    assert.equal(h.readLearning(h.agent.id).pending_feedback_count, 1);
    assert.equal((await traced.delete({sessionId: h.agent.id, messageId: h.request.messageId,
      ifVersion: stored.value.version})).ok, true);
    assert.equal(h.readLearning(h.agent.id).pending_feedback_count, 0);
    const before = h.session.snapshotEvents().length;
    await assert.rejects(h.owner.messageFeedbackSessionV1({ctx: h.root,
      [Symbol.for('cordis.original')]: h.service}, h.agent.id, true, () => {}), /owner-mismatch/u);
    assert.equal(h.session.snapshotEvents().length, before, 'Spoofing an original marker does not grant owner authority.');
  } finally {h.close();}
});

test("native feedback owner rejects foreign controller, cold/unowned reads and direct journal producers", async () => {
  const h = await nativeFeedbackFixture();
  try {
    const before = h.session.snapshotEvents().length, head = h.store.inspect().head_event_digest;
    await assert.rejects(h.owner.messageFeedbackSessionV1({ctx: h.root}, h.agent.id, true, () => {}), /owner-mismatch/u);
    assert.throws(() => h.owner.registerMessageFeedbackControllerV1(h.service), /owner-conflict/u);
    for (const type of ["feedback/message-put", "feedback/message-delete", "feedback/record"]) {
      assert.throws(() => h.session.append(type, {sessionId: h.agent.id,
        messageId: h.request.messageId, item: {}}), /session append admission denied/u);
    }
    await assert.rejects(h.service.list({sessionId: "unowned-cold-session"}), /live-session-required/u);
    await assert.rejects(h.service.put({...h.request, sessionId: "unowned-cold-session"}), /live-session-required/u);
    const other = await h.owner.create(h.controller, {});
    const missing = await h.service.put({...h.request, sessionId: other.sessionId});
    assert.equal(missing.error.code, "target-not-found");
    assert.equal(h.session.snapshotEvents().length, before);
    assert.notEqual(h.store.inspect().head_event_digest, head, "only the independent owned Session creation changed the journal");
    h.graph.revoke();
    await assert.rejects(h.service.put(h.request), /epoch.revoked/u);
  } finally { h.close(); }
});

for (const kind of ["dsh-message-feedback-admitted", "dsh-message-feedback-committed"]) {
test(`native feedback ${kind} receipt failure never masquerades as learned correction`, async () => {
  const h = await nativeFeedbackFixture({failFeedbackReceipt: kind});
  try {
    const before = h.session.snapshotEvents().length;
    await assert.rejects(h.service.put(h.request), /feedback-receipt-failed/u);
    assert.equal(h.session.snapshotEvents().length, before + (kind.endsWith("committed") ? 1 : 0));
    const receipts = h.store.getSession("dsh:web-host-test").host_observations.filter(e => e.kind.startsWith("dsh-message-feedback-"));
    assert.equal(receipts.length, kind.endsWith("committed") ? 1 : 0);
    if (receipts.length) await assert.rejects(h.service.put(h.request), /outcome-unreconciled/u);
  } finally { h.close(); }
});
}

test("failed native feedback durability leaves only admission and refuses further mutation", async () => {
  const h = await nativeFeedbackFixture({failFeedbackFlush: true});
  try {
    await assert.rejects(h.service.put(h.request), /no durability listener/u);
    assert.equal(h.store.getSession("dsh:web-host-test").host_observations.filter(e =>
      e.kind === "dsh-message-feedback-committed").length, 0);
    await assert.rejects(h.service.put(h.request), /outcome-unreconciled/u);
    assert.equal((await h.service.list({sessionId: h.agent.id})).value.items.length, 1,
      "native in-memory rating is visible but has no ARE durable completion or learned correction");
  } finally { h.close(); }
});

for (const [reason, content, expected] of [
  [{kind: "completed"}, [{type: "text", text: "visible answer"}], "eligible"],
  [{kind: "completed"}, [], "dsh-feedback.answer-not-proved"],
  [{kind: "completed"}, [{type: "text", text: " \n"}], "dsh-feedback.answer-not-proved"],
  [{kind: "completed"}, [{type: "reasoning", text: "private reasoning"}], "dsh-feedback.answer-not-proved"],
  [{kind: "aborted"}, [{type: "text", text: "partial reply"}], "dsh-feedback.turn-not-completed"],
  [{kind: "blocked"}, [{type: "text", text: "partial reply"}], "dsh-feedback.turn-not-completed"],
]) {
test(`feedback owner requires explicit answered completed target (${reason.kind}, ${content[0]?.type ?? "empty"}, ${content[0]?.text.trim() ? "nonblank" : "blank"})`, async () => {
  const h = harness();
  try {
    const {sessionId} = await h.owner.create(h.controller, {});
    const agent = h.agents.get(sessionId);
    const request = {sessionId, requestId: "feedback-target-prompt", mode: "queue",
      content: [{type: "text", text: "explain this architecture"}]};
    await h.owner.prompt(h.controller, request);
    const session = h.sessions.get(sessionId);
    const message = session.snapshotEvents().find(event => event.type === "agent/inbox/spliced").data.inserted[0];
    session.append("turn/start", {turn: 1});
    session.append("agent/inbox/spliced", {target: "next-turn", start: 0, removedCount: 1, inserted: []});
    session.append("user/message", message, {surfaceOp: "append"});
    session.append("assistant/message", {turn: 1, step: 1, stream: [],
      message: {id: "feedback-answer", role: "assistant", content,
        source: {kind: "model", provider: "local", model: "test"}}}, {surfaceOp: "append"});
    const terminal = session.append("turn/end", {turn: 1, reason});
    h.emitSessionEvent(session, terminal);
    await h.owner.waitTerminalObservations();
    const observation = h.store.getSession("dsh:web-host-test").host_observations.find(item =>
      item.kind === "dsh-turn-terminal-observed");
    assert.ok(observation);
    const target = {request_key_digest: observation.request_key_digest,
      terminal_observation_digest: observation.observation_digest};
    const before = h.store.inspect().head_event_digest;
    const selected = h.owner.feedbackTargetFor(agent, target);
    assert.equal(selected.status === "eligible" ? "eligible" : selected.reason_code, expected);
    assert.doesNotMatch(JSON.stringify(selected), /visible answer|private reasoning|partial reply|feedback-target-prompt/u);
    assert.equal(h.owner.feedbackTargetFor(agent).reason_code, "dsh-feedback.explicit-target-required");
    assert.equal(h.owner.feedbackTargetFor(agent, {...target, private_text: "do not interpret"}).status, "pending");
    assert.equal(h.owner.feedbackTargetFor(agent, {...target, request_key_digest: "0".repeat(64)}).reason_code,
      "dsh-feedback.target-unbound");
    assert.equal(h.owner.feedbackTargetFor(agent, {...target, terminal_observation_digest: "0".repeat(64)}).reason_code,
      "dsh-feedback.target-unbound");
    assert.equal(h.store.inspect().head_event_digest, before, "eligibility reads write no learning or gateway record");
    const other = await h.owner.create(h.controller, {});
    assert.equal(h.owner.feedbackTargetFor(h.agents.get(other.sessionId), target).reason_code,
      "dsh-feedback.target-unbound");
    h.graph.revoke();
    assert.equal(h.owner.feedbackTargetFor(agent, target).reason_code, "dsh-feedback.owner-unavailable");
  } finally { h.close(); }
});
}

test("legacy completed terminal cannot become an answered feedback target", async () => {
  const h = harness();
  try {
    const {sessionId} = await h.owner.create(h.controller, {});
    const agent = h.agents.get(sessionId);
    await h.owner.prompt(h.controller, {sessionId, requestId: "legacy-feedback-prompt", mode: "queue",
      content: [{type: "text", text: "explain this architecture"}]});
    const prompt = h.store.getSession("dsh:web-host-test").requests.find(item => item.method === "dsh/web-prompt");
    const material = {kind: "dsh-turn-terminal-observed", thread_ref: prompt.thread_ref,
      turn_ref: digestValue({session_id: sessionId, turn: 1}), request_key_digest: digestValue(prompt.request_key),
      request_digest: prompt.binding_digest, event_digest: digestValue("historic native terminal"), turn_status: "completed"};
    const observation = {...material, observation_digest: digestValue(material)};
    assert.equal(h.store.append({event_kind: "host-observation", consumer_id: "dsh:web-host-test",
      content: {observation}}).ok, true);
    assert.equal(h.owner.feedbackTargetFor(agent, {request_key_digest: observation.request_key_digest,
      terminal_observation_digest: observation.observation_digest}).reason_code, "dsh-feedback.answer-not-proved");
  } finally { h.close(); }
});

test("Host owner binds and activates only a fresh native Agent before prompt admission", async () => {
  const h = harness();
  try {
    await assert.rejects(h.owner.create(h.controller, {sessionId: "caller-id"}),
      /create-request-not-fresh/u);
    await assert.rejects(h.owner.create(h.controller, {cwd: "/tmp"}),
      /create-request-not-fresh/u);
    await assert.rejects(h.root.agents.create({sessionId: "session-direct-writer",
      meta: {cwd: h.dir}, setup: async () => {}}), /creation-permit-invalid/u);
    const {workspaceId} = await h.owner.ensureWorkspace();
    await assert.rejects(h.owner.create(h.controller, {workspaceId: "foreign"}),
      /create-request-not-fresh/u);
    const created = await h.owner.create(h.controller, {});
    assert.match(created.sessionId, /^session-[0-9a-f-]+$/u);
    const bound = h.store.getSession("dsh:web-host-test");
    assert.equal(bound.backend_adapter_id, DSH_WEB_BACKEND_ADAPTER_ID);
    assert.equal(bound.thread_refs.length, 1);
    assert.equal(bound.conversation_binding_events.length, 2);
    assert.equal(bound.conversation_binding_events[0].kind, "bound");
    assert.equal(bound.conversation_binding_events[1].kind, "activated");
    const request = {sessionId: created.sessionId, requestId: "host-owned-prompt",
      mode: "queue", content: [{type: "text", text: "explain this architecture"}]};
    assert.deepEqual(await h.owner.prompt(h.controller, request), {accepted: true});
    const prepared = h.store.getSession("dsh:web-host-test").host_observations.find((item) =>
      item.kind === "dsh-are-preparation-observed");
    assert.equal(prepared.thread_ref, bound.thread_refs[0]);
    assert.match(prepared.route_id, /^CA2-ROUTE-/u);
    assert.equal(prepared.authority_effect, "none");
    assert.doesNotMatch(JSON.stringify(prepared), /explain this architecture|selected_items/u);
    const wrongRequest = {...prepared, request_digest: "f".repeat(64)};
    delete wrongRequest.observation_digest;
    wrongRequest.observation_digest = digestValue(wrongRequest);
    assert.deepEqual(h.store.append({event_kind: "host-observation",
      consumer_id: "dsh:web-host-test", content: {observation: wrongRequest}}).reason_codes,
    ["gateway.session-store-dsh-preparation-unbound"]);
    assert.deepEqual(h.store.append({event_kind: "host-observation",
      consumer_id: "dsh:web-host-test", content: {observation: prepared}}).reason_codes,
    ["gateway.session-store-dsh-preparation-unbound"]);
    const session = h.sessions.get(created.sessionId);
    const inserted = session.snapshotEvents()
      .filter((event) => event.type === "agent/inbox/spliced");
    assert.equal(inserted.length, 1);
    const loop = {ctx: {root: h.root}, id: created.sessionId, session};
    assert.throws(() => h.owner.assertModelDispatch(loop), /model-dispatch-unqualified/u);
    session.append("turn/start", {turn: 1});
    session.append("agent/inbox/spliced", {target: "next-turn", start: 0,
      removedCount: 1, inserted: []});
    session.append("user/message", inserted[0].data.inserted[0], {surfaceOp: "append"});
    assert.equal(h.owner.assertModelDispatch(loop), true);
    const modelContextText = h.owner.modelContextForDispatch(loop);
    const modelContext = JSON.parse(modelContextText);
    assert.equal(modelContext.schema_version, "are.dsh-web-model-context/v1");
    assert.ok(modelContext.selected_items.length > 0);
    assert.equal(modelContext.selected_items.some((item) => item.item_kind === "request"), false);
    h.hideModelIntent("dsh/web-prompt");
    assert.throws(() => h.owner.modelContextForDispatch(loop), /model-prompt-intent-missing/u);
    h.hideModelIntent(null);
    const modelRequest = {messages: [{role: "system", source: {kind: "plugin",
      plugin: "@cyberalchemy/are"}, content: [{type: "text", text: modelContextText}]},
    {role: "user", content: [{type: "text", text: "explain this architecture"}]}]};
    assert.throws(() => h.owner.recordModelEntry(loop, {...modelRequest,
      messages: [{...modelRequest.messages[0], content: [{type: "text", text: "changed"}]},
        modelRequest.messages[1]]}), /model-request-context-mismatch/u);
    const entryDigest = h.owner.recordModelEntry(loop, modelRequest);
    const entry = h.store.getSession("dsh:web-host-test").host_observations.find((item) =>
      item.observation_digest === entryDigest);
    assert.equal(entry.kind, "dsh-model-entry-intent");
    assert.equal(entry.request_key_digests.length, 1);
    assert.deepEqual(entry.preparation_bindings, [{
      request_key_digest: prepared.request_key_digest,
      request_digest: prepared.request_digest}]);
    for (const preparation_bindings of [[], [{request_key_digest: "f".repeat(64),
      request_digest: prepared.request_digest}], [{request_key_digest: prepared.request_key_digest,
      request_digest: "f".repeat(64)}]]) {
      const invalid = {...entry, preparation_bindings};
      delete invalid.observation_digest;
      invalid.observation_digest = digestValue(invalid);
      assert.equal(h.store.append({event_kind: "host-observation",
        consumer_id: "dsh:web-host-test", content: {observation: invalid}}).ok, false);
    }
    assert.equal(entry.context_digest, digestValue(modelContextText));
    assert.doesNotMatch(JSON.stringify(entry), /explain this architecture|selected_items/u);
    session.append("turn/end", {turn: 1, reason: {kind: "completed"}});
    const second = await h.owner.create(h.controller, {workspaceId});
    assert.notEqual(second.sessionId, created.sessionId);
    assert.equal(h.store.getSession("dsh:web-host-test").conversation_binding_events.length, 4);
    assert.deepEqual(await h.owner.prompt(h.controller, {...request,
      requestId: "first-after-second"}), {accepted: true});
    await assert.rejects(h.owner.prompt(h.controller, {...request, requestId: "steer",
      mode: "steer"}), /prompt-steer-turn-unqualified/u);
    assert.equal(h.store.compact().ok, true);
    h.store.close();
    const reopened = createFileGatewaySessionStore({path: join(h.dir, "gateway.jsonl")});
    try {
      const restored = reopened.getSession("dsh:web-host-test");
      assert.equal(restored.host_observations.find((item) =>
        item.observation_digest === entryDigest)?.kind, "dsh-model-entry-intent");
      assert.deepEqual(restored.host_observations.find((item) =>
        item.observation_digest === entryDigest)?.preparation_bindings,
      entry.preparation_bindings);
      assert.equal(restored.host_observations.find((item) =>
        item.observation_digest === prepared.observation_digest)?.route_id,
      prepared.route_id);
      assert.equal(restored.requests.some((item) => item.method === "dsh/web-prompt"
        && item.binding_digest === entry.request_digests[0]), true);
    } finally { reopened.close(); }
  } finally { h.close(); }
});

test("Host shutdown closes new mutation admission before draining sessions", async () => {
  const h = harness();
  try {
    h.graph.state = "qualified";
    await h.owner.ensureWorkspace();
    assert.deepEqual(await h.owner.beginShutdown(), {active_admissions: 0});
    assert.throws(() => h.owner.create(h.controller, {}), /dsh-web.host-stopping/);
    assert.throws(() => h.owner.resumeReleasedSession("session-00000000-0000-0000-0000-000000000000"),
      /dsh-web.host-stopping/);
    assert.deepEqual(h.owner.liveAgentsSnapshot(), []);
  } finally { h.close(); }
});

test("owned queued prompt removal is observed, durable, and release-reconciled", async () => {
  const h = harness();
  try {
    const {sessionId} = await h.owner.create(h.controller, {});
    await h.owner.prompt(h.controller, {sessionId, requestId: "remove-me", mode: "queue",
      content: [{type: "text", text: "explain this architecture"}]});
    const session = h.sessions.get(sessionId);
    const itemId = session.snapshotEvents().find((event) =>
      event.type === "agent/inbox/spliced").data.inserted[0].id;
    await assert.rejects(h.owner.updateQueue(h.controller, {sessionId, itemId,
      action: {kind: "edit", content: []}}), /queue-edit-unqualified/u);
    assert.deepEqual(await h.owner.updateQueue(h.controller, {sessionId, itemId,
      action: {kind: "edit", content: [{type: "text", text: "explain the edited queue"}]}}),
    {accepted: true});
    const edited = h.store.getSession("dsh:web-host-test");
    assert.equal(edited.requests.find((request) => request.method === "dsh/web-queue-edit")?.status,
      "complete");
    assert.equal(edited.host_observations.filter((item) =>
      item.kind === "dsh-queue-edit-observed").length, 1);
    const preparations = edited.host_observations.filter((item) =>
      item.kind === "dsh-are-preparation-observed");
    assert.equal(preparations.length, 2);
    const editIntent = edited.requests.find((request) => request.method === "dsh/web-queue-edit");
    assert.equal(preparations[1].request_digest, editIntent.binding_digest);
    assert.equal(preparations[1].request_key_digest, digestValue(editIntent.request_key));
    assert.deepEqual(await h.owner.updateQueue(h.controller, {sessionId, itemId,
      action: {kind: "remove"}}), {accepted: true});
    const current = h.store.getSession("dsh:web-host-test");
    const removal = current.requests.find((request) => request.method === "dsh/web-queue-remove");
    const observation = current.host_observations.find((item) =>
      item.kind === "dsh-queue-remove-observed");
    assert.equal(removal.status, "complete");
    assert.equal(observation.request_digest, removal.binding_digest);
    assert.equal(observation.item_id_digest, digestValue(itemId));
    assert.equal(observation.event_digest, digestValue(session.snapshotEvents().at(-1)));
    await assert.rejects(h.owner.updateQueue(h.controller, {sessionId, itemId,
      action: {kind: "remove"}}), /queue-remove-item-unqualified/u);
    const agent = h.agents.get(sessionId);
    assert.equal((await h.owner.disposeNativeAgent(agent)).binding_status, "draining");
    assert.equal((await h.owner.releaseDrainedAgent(agent)).binding_status, "released");
    const released = h.store.getSession("dsh:web-host-test");
    const prompt = released.requests.find((item) => item.method === "dsh/web-prompt");
    const bound = released.conversation_binding_events.find((item) => item.kind === "bound");
    const lateMaterial = {kind: "dsh-model-entry-intent", thread_ref: prompt.thread_ref,
      turn_ref: digestValue("late model attempt"),
      request_key_digests: [digestValue(prompt.request_key)],
      request_digests: [prompt.binding_digest], context_digest: digestValue("late context"),
      model_messages_digest: digestValue("late messages"), native_event_seq: 1,
      binding_id_digest: digestValue(bound.binding.binding_id)};
    assert.deepEqual(h.store.append({event_kind: "host-observation",
      consumer_id: "dsh:web-host-test", content: {observation: {...lateMaterial,
        observation_digest: digestValue(lateMaterial)}}}).reason_codes,
    ["gateway.session-store-dsh-model-entry-unbound"]);
    assert.equal(h.store.compact().ok, true);
  } finally { h.close(); }
});

test("queue removal intent failure leaves the native pending item untouched", async () => {
  const h = harness({failQueueRemoveIntent: true});
  try {
    const {sessionId} = await h.owner.create(h.controller, {});
    await h.owner.prompt(h.controller, {sessionId, requestId: "keep-me", mode: "queue",
      content: [{type: "text", text: "explain this architecture"}]});
    const session = h.sessions.get(sessionId);
    const itemId = session.snapshotEvents().find((event) =>
      event.type === "agent/inbox/spliced").data.inserted[0].id;
    const before = session.snapshotEvents().length;
    await assert.rejects(h.owner.updateQueue(h.controller, {sessionId, itemId,
      action: {kind: "remove"}}), /queue-remove-intent-failed/u);
    assert.equal(session.snapshotEvents().length, before);
    assert.equal(h.agents.get(sessionId).inbox.nextTurn[0].id, itemId);
    assert.equal(h.store.getSession("dsh:web-host-test").requests
      .filter((request) => request.method === "dsh/web-queue-remove").length, 0);
  } finally { h.close(); }
});

test("queue edit intent failure leaves the original native text untouched", async () => {
  const h = harness({failQueueEditIntent: true});
  try {
    const {sessionId} = await h.owner.create(h.controller, {});
    await h.owner.prompt(h.controller, {sessionId, requestId: "keep-original", mode: "queue",
      content: [{type: "text", text: "explain this architecture"}]});
    const session = h.sessions.get(sessionId);
    const itemId = session.snapshotEvents().find((event) =>
      event.type === "agent/inbox/spliced").data.inserted[0].id;
    const before = session.snapshotEvents().length;
    await assert.rejects(h.owner.updateQueue(h.controller, {sessionId, itemId,
      action: {kind: "edit", content: [{type: "text", text: "explain changed architecture"}]}}),
    /queue-edit-intent-failed/u);
    assert.equal(session.snapshotEvents().length, before);
    assert.deepEqual(h.agents.get(sessionId).inbox.nextTurn[0].content,
      [{type: "text", text: "explain this architecture"}]);
    assert.equal(h.store.getSession("dsh:web-host-test").requests
      .filter((request) => request.method === "dsh/web-queue-edit").length, 0);
  } finally { h.close(); }
});

test("model entry requires the durable edited-context intent", async () => {
  const h = harness();
  try {
    const {sessionId} = await h.owner.create(h.controller, {});
    await h.owner.prompt(h.controller, {sessionId, requestId: "edit-model-entry",
      mode: "queue", content: [{type: "text", text: "explain this architecture"}]});
    const session = h.sessions.get(sessionId);
    const original = session.snapshotEvents().find((event) =>
      event.type === "agent/inbox/spliced").data.inserted[0];
    await h.owner.updateQueue(h.controller, {sessionId, itemId: original.id,
      action: {kind: "edit", content: [{type: "text", text: "explain revised architecture"}]}});
    const edited = h.agents.get(sessionId).inbox.nextTurn[0];
    session.append("turn/start", {turn: 1});
    session.append("agent/inbox/spliced", {target: "next-turn", start: 0,
      removedCount: 1, inserted: []});
    session.append("user/message", edited, {surfaceOp: "append"});
    const loop = {ctx: {root: h.root}, id: sessionId, session};
    const modelContextText = h.owner.modelContextForDispatch(loop);
    assert.equal(JSON.parse(modelContextText).schema_version,
      "are.dsh-web-model-context/v1");
    const modelRequest = {messages: [{role: "system", source: {kind: "plugin",
      plugin: "@cyberalchemy/are"}, content: [{type: "text", text: modelContextText}]},
    {role: "user", content: edited.content}]};
    const entryDigest = h.owner.recordModelEntry(loop, modelRequest);
    const snapshot = h.store.getSession("dsh:web-host-test");
    const entry = snapshot.host_observations.find((item) =>
      item.observation_digest === entryDigest);
    const edit = snapshot.requests.find((item) => item.method === "dsh/web-queue-edit");
    assert.equal(entry.kind, "dsh-model-entry-intent");
    assert.deepEqual(entry.preparation_bindings, [{
      request_key_digest: digestValue(edit.request_key), request_digest: edit.binding_digest}]);
    const stale = {...entry, preparation_bindings: [{
      request_key_digest: entry.request_key_digests[0], request_digest: entry.request_digests[0]}]};
    delete stale.observation_digest;
    stale.observation_digest = digestValue(stale);
    assert.deepEqual(h.store.append({event_kind: "host-observation",
      consumer_id: "dsh:web-host-test", content: {observation: stale}}).reason_codes,
    ["gateway.session-store-dsh-model-entry-unbound"]);
    assert.equal(h.store.compact().ok, true);
    h.hideModelIntent("dsh/web-queue-edit");
    assert.throws(() => h.owner.modelContextForDispatch(loop), /model-edit-intent-missing/u);
  } finally { h.close(); }
});

test("queued and direct steering retain all prompt terminals through cancellation", async () => {
  const h = harness();
  try {
    const {sessionId} = await h.owner.create(h.controller, {});
    const first = {sessionId, requestId: "steer-first", mode: "queue",
      content: [{type: "text", text: "explain this architecture"}]};
    await h.owner.prompt(h.controller, first);
    const session = h.sessions.get(sessionId);
    const firstMessage = session.snapshotEvents().find((event) =>
      event.type === "agent/inbox/spliced").data.inserted[0];
    session.append("turn/start", {turn: 1});
    session.append("agent/inbox/spliced", {target: "next-turn", start: 0,
      removedCount: 1, inserted: []});
    h.agents.get(sessionId).inbox.nextTurn.shift();
    session.append("user/message", firstMessage, {surfaceOp: "append"});
    const agent = h.agents.get(sessionId);
    agent.status = "running";
    agent.phase = {abort: {signal: {aborted: false}}};
    const second = {sessionId, requestId: "steer-second", mode: "queue",
      content: [{type: "text", text: "explain the queued followup"}]};
    await h.owner.prompt(h.controller, second);
    const secondMessage = agent.inbox.nextTurn[0];
    assert.deepEqual(await h.owner.updateQueue(h.controller, {sessionId,
      itemId: secondMessage.id, action: {kind: "steer"}}), {accepted: true});
    assert.equal(agent.inbox.nextTurn.length, 0);
    assert.equal(agent.inbox.nextStep[0].id, secondMessage.id);
    session.append("agent/inbox/spliced", {target: "next-step", start: 0,
      removedCount: 1, inserted: []});
    agent.inbox.nextStep.shift();
    session.append("user/message", secondMessage, {surfaceOp: "append"});
    const third = {sessionId, requestId: "steer-third", mode: "steer",
      content: [{type: "text", text: "explain the direct steering followup"}]};
    assert.deepEqual(await h.owner.prompt(h.controller, third), {accepted: true});
    const thirdMessage = agent.inbox.nextStep[0];
    await assert.rejects(h.owner.prompt(h.controller, {...third,
      requestId: "steer-fourth"}), /prompt-steer-turn-unqualified/u);
    assert.equal(agent.inbox.nextStep.length, 1);
    session.append("agent/inbox/spliced", {target: "next-step", start: 0,
      removedCount: 1, inserted: []});
    agent.inbox.nextStep.shift();
    session.append("user/message", thirdMessage, {surfaceOp: "append"});
    assert.deepEqual(h.owner.cancel(h.controller, {sessionId}), {accepted: true});
    assert.deepEqual(h.cancelled, [sessionId]);
    assert.throws(() => h.owner.cancel(h.controller, {sessionId}),
      /cancel-target-already-requested/u);
    session.append("turn/end", {turn: 1, reason: {kind: "aborted"}});
    const terminal = session.snapshotEvents().at(-1);
    const requests = h.store.getSession("dsh:web-host-test").requests;
    for (const requestId of [first.requestId, second.requestId, third.requestId]) {
      const target = requests.find((item) => item.request_key === `${sessionId}:${requestId}`);
      const material = {kind: "dsh-turn-terminal-observed", thread_ref: target.thread_ref,
        turn_ref: digestValue({session_id: sessionId, turn: 1}),
        request_key_digest: digestValue(target.request_key), request_digest: target.binding_digest,
        event_digest: digestValue(terminal), turn_status: "interrupted"};
      const observation = {...material, observation_digest: digestValue(material)};
      assert.equal(h.store.append({event_kind: "host-observation", consumer_id: "dsh:web-host-test",
        content: {observation}}).ok, true);
    }
    const snapshot = h.store.getSession("dsh:web-host-test");
    assert.equal(snapshot.requests.find((item) => item.method === "dsh/web-queue-steer")?.status,
      "complete");
    assert.equal(snapshot.host_observations.filter((item) =>
      item.kind === "dsh-queue-steer-observed").length, 1);
    assert.equal(snapshot.host_observations.filter((item) =>
      item.kind === "dsh-turn-terminal-observed").length, 3);
    const cancellation = snapshot.requests.find((item) => item.method === "dsh/web-cancel");
    assert.equal(cancellation.target_request_key, `${sessionId}:${first.requestId}`);
    assert.equal((await h.owner.disposeNativeAgent(agent)).binding_status, "draining");
    assert.equal((await h.owner.releaseDrainedAgent(agent)).binding_status, "released");
    assert.equal(h.store.compact().ok, true);
  } finally { h.close(); }
});

test("queue steer intent failure leaves both native inboxes untouched", async () => {
  const h = harness({failQueueSteerIntent: true});
  try {
    const {sessionId} = await h.owner.create(h.controller, {});
    await h.owner.prompt(h.controller, {sessionId, requestId: "active", mode: "queue",
      content: [{type: "text", text: "explain this architecture"}]});
    const session = h.sessions.get(sessionId);
    const firstMessage = h.agents.get(sessionId).inbox.nextTurn[0];
    session.append("turn/start", {turn: 1});
    session.append("agent/inbox/spliced", {target: "next-turn", start: 0,
      removedCount: 1, inserted: []});
    h.agents.get(sessionId).inbox.nextTurn.shift();
    session.append("user/message", firstMessage, {surfaceOp: "append"});
    const agent = h.agents.get(sessionId);
    agent.status = "running";
    agent.phase = {abort: {signal: {aborted: false}}};
    await h.owner.prompt(h.controller, {sessionId, requestId: "queued", mode: "queue",
      content: [{type: "text", text: "explain the queued followup"}]});
    const itemId = agent.inbox.nextTurn[0].id;
    const before = session.snapshotEvents().length;
    await assert.rejects(h.owner.updateQueue(h.controller, {sessionId, itemId,
      action: {kind: "steer"}}), /queue-steer-intent-failed/u);
    assert.equal(session.snapshotEvents().length, before);
    assert.equal(agent.inbox.nextTurn[0].id, itemId);
    assert.equal(agent.inbox.nextStep.length, 0);
  } finally { h.close(); }
});

test("lost prompt ACK stays uncertain without native consumption", async () => {
  const h = harness({afterNativePrompt: () => { throw new Error("fixture.prompt-ack-lost"); }});
  try {
    const {sessionId} = await h.owner.create(h.controller, {});
    const prompt = {sessionId, requestId: "uncertain-prompt", mode: "queue",
      content: [{type: "text", text: "explain this architecture"}]};
    await assert.rejects(h.owner.prompt(h.controller, prompt), /fixture.prompt-ack-lost/u);
    const session = h.sessions.get(sessionId);
    assert.equal(session.snapshotEvents().filter((event) =>
      event.type === "agent/inbox/spliced").length, 1);
    const request = h.store.getSession("dsh:web-host-test").requests.find((item) =>
      item.request_key === `${sessionId}:${prompt.requestId}`);
    assert.equal(request.status, "outcome-unknown");
    const listed = h.owner.list(h.controller, {}).items.find((item) => item.sessionId === sessionId);
    assert.deepEqual(listed.projections.values.arePromptOutcomes,
      [{requestKeyDigest: digestValue(request.request_key),
        disposition: "uncertain", terminal: null}]);
    assert.doesNotMatch(JSON.stringify(listed), /explain this architecture|uncertain-prompt/u);
    h.controller.controlState = {async *control() {
      yield {type: "baseline", value: {queues: {}, jobs: {}, projections: {}}};
    }};
    const control = h.owner.control(h.controller, new AbortController().signal);
    const baseline = (await control.next()).value;
    assert.deepEqual(baseline.value.projections[sessionId].values.arePromptOutcomes,
      listed.projections.values.arePromptOutcomes);
    assert.doesNotMatch(JSON.stringify(baseline), /explain this architecture|uncertain-prompt/u);
    await control.return();
    await assert.rejects(h.owner.prompt(h.controller, prompt), /prompt-request-replayed/u);
    const agent = h.agents.get(sessionId);
    assert.equal((await h.owner.disposeNativeAgent(agent)).binding_status, "draining");
    await assert.rejects(h.owner.releaseDrainedAgent(agent), /release-outcome-unreconciled/u);
  } finally { h.close(); }
});

test("Web cancel is journaled before native abort and reconciles only with its prompt terminal", async () => {
  const h = harness();
  try {
    const {sessionId} = await h.owner.create(h.controller, {});
    await assert.rejects(Promise.resolve().then(() => h.owner.cancel(h.controller,
      {sessionId})), /cancel-active-prompt-unverified/u);
    assert.deepEqual(h.cancelled, []);
    const prompt = {sessionId, requestId: "cancel-target", mode: "queue",
      content: [{type: "text", text: "explain this architecture"}]};
    assert.deepEqual(await h.owner.prompt(h.controller, prompt), {accepted: true});
    const session = h.sessions.get(sessionId);
    const inserted = session.snapshotEvents().find((event) => event.type === "agent/inbox/spliced");
    session.append("turn/start", {turn: 1});
    session.append("agent/inbox/spliced", {target: "next-turn", start: 0,
      removedCount: 1, inserted: []});
    session.append("user/message", inserted.data.inserted[0], {surfaceOp: "append"});
    assert.deepEqual(h.owner.cancel(h.controller, {sessionId}), {accepted: true});
    assert.deepEqual(h.cancelled, [sessionId]);
    assert.throws(() => h.owner.cancel(h.controller, {sessionId}),
      /cancel-target-already-requested/u);
    assert.deepEqual(h.cancelled, [sessionId]);
    const requests = h.store.getSession("dsh:web-host-test").requests;
    const target = requests.find((request) => request.method === "dsh/web-prompt");
    const cancellation = requests.find((request) => request.method === "dsh/web-cancel");
    assert.equal(cancellation.status, "complete");
    assert.equal(cancellation.target_request_key, target.request_key);
    assert.equal(cancellation.target_request_digest, target.binding_digest);
    assert.deepEqual(cancellation.response, {accepted: true});
    session.append("turn/end", {turn: 1, reason: {kind: "aborted"}});
    const agent = h.agents.get(sessionId);
    assert.equal((await h.owner.disposeNativeAgent(agent)).binding_status, "draining");
    await assert.rejects(h.owner.releaseDrainedAgent(agent), /release-outcome-unreconciled/u);
    const terminal = session.snapshotEvents().at(-1);
    const material = {kind: "dsh-turn-terminal-observed", thread_ref: target.thread_ref,
      turn_ref: digestValue({session_id: sessionId, turn: 1}),
      request_key_digest: digestValue(target.request_key), request_digest: target.binding_digest,
      event_digest: digestValue(terminal), turn_status: "interrupted"};
    const observation = {...material, observation_digest: digestValue(material)};
    assert.equal(h.store.append({event_kind: "host-observation", consumer_id: "dsh:web-host-test",
      content: {observation}}).ok, true);
    assert.equal((await h.owner.releaseDrainedAgent(agent)).binding_status, "released");
    assert.equal(h.store.compact().ok, true);
    h.store.close();
    const reopened = createFileGatewaySessionStore({path: join(h.dir, "gateway.jsonl")});
    try {
      const durable = reopened.getSession("dsh:web-host-test");
      const durableCancel = durable.requests.find((request) => request.method === "dsh/web-cancel");
      assert.equal(durableCancel.status, "complete");
      assert.equal(durableCancel.target_request_key, target.request_key);
      assert.equal(durableCancel.target_request_digest, target.binding_digest);
      assert.ok(durable.host_observations.some((item) =>
        item.observation_digest === observation.observation_digest));
      assert.equal(durable.conversation_binding_events.at(-1).kind, "released");
    } finally { reopened.close(); }
  } finally { h.close(); }
});

test("cancel intent failure never reaches the native Agent", async () => {
  const h = harness({failCancelIntent: true});
  try {
    const {sessionId} = await h.owner.create(h.controller, {});
    await h.owner.prompt(h.controller, {sessionId, requestId: "cancel-failed-intent",
      mode: "queue", content: [{type: "text", text: "explain this architecture"}]});
    const session = h.sessions.get(sessionId);
    const inserted = session.snapshotEvents().find((event) => event.type === "agent/inbox/spliced");
    session.append("turn/start", {turn: 1});
    session.append("agent/inbox/spliced", {target: "next-turn", start: 0,
      removedCount: 1, inserted: []});
    session.append("user/message", inserted.data.inserted[0], {surfaceOp: "append"});
    assert.throws(() => h.owner.cancel(h.controller, {sessionId}), /cancel-intent-failed/u);
    assert.deepEqual(h.cancelled, []);
    assert.deepEqual(h.store.getSession("dsh:web-host-test").requests
      .filter((request) => request.method === "dsh/web-cancel"), []);
  } finally { h.close(); }
});

test("native cancel with a lost ACK remains uncertain without a terminal observation", async () => {
  const h = harness({afterNativeCancel: () => { throw new Error("fixture.cancel-ack-lost"); }});
  try {
    const {sessionId} = await h.owner.create(h.controller, {});
    await h.owner.prompt(h.controller, {sessionId, requestId: "uncertain-cancel-target",
      mode: "queue", content: [{type: "text", text: "explain this architecture"}]});
    const session = h.sessions.get(sessionId);
    const inserted = session.snapshotEvents().find((event) => event.type === "agent/inbox/spliced");
    session.append("turn/start", {turn: 1});
    session.append("agent/inbox/spliced", {target: "next-turn", start: 0,
      removedCount: 1, inserted: []});
    session.append("user/message", inserted.data.inserted[0], {surfaceOp: "append"});
    assert.throws(() => h.owner.cancel(h.controller, {sessionId}), /fixture.cancel-ack-lost/u);
    assert.deepEqual(h.cancelled, [sessionId]);
    const cancellation = h.store.getSession("dsh:web-host-test").requests
      .find((request) => request.method === "dsh/web-cancel");
    assert.equal(cancellation.status, "outcome-unknown");
    const agent = h.agents.get(sessionId);
    assert.equal((await h.owner.disposeNativeAgent(agent)).binding_status, "draining");
    await assert.rejects(h.owner.releaseDrainedAgent(agent), /release-outcome-unreconciled/u);
  } finally { h.close(); }
});

test("Host workspace setup rejects inherited unbound Sessions before Web can announce them", async () => {
  const h = harness();
  try {
    h.sessions.set("foreign", {id: "foreign"});
    await assert.rejects(h.owner.ensureWorkspace(), /host-sessions-not-fresh/u);
    assert.equal(h.root.workspaceRegistry.list().length, 0);
  } finally { h.close(); }
});

test("Workspace Web stream projects only the fixed Host workspace", async () => {
  const h = harness();
  try {
    await h.owner.ensureWorkspace();
    const controller = {ctx: h.root, feed: {async *follow() {
      yield {type: "baseline", value: {items: [], archivedSessionIds: []}};
    }}};
    h.owner.registerWorkspaceController(controller);
    const stream = h.owner.workspaceFollow(controller, new AbortController().signal);
    const baseline = (await stream.next()).value;
    assert.equal(baseline.type, "baseline");
    assert.deepEqual(baseline.value.archivedSessionIds, []);
    assert.deepEqual(baseline.value.items.map((item) => item.workspaceId),
      ["workspace-local"]);
    assert.deepEqual(baseline.value.items[0].sessionIds, []);
    await stream.return();
  } finally { h.close(); }
});

test("Model catalog exposes only the Host-selected route", () => {
  const h = harness();
  try {
    assert.deepEqual(h.owner.modelCatalog(h.controller), {
      default: {provider: "local", model: "test-model"},
      routableProviders: ["local"],
      groups: [{id: "local", name: "local", models: [{id: "test-model", name: "test-model"}]}],
      failures: [],
    });
  } finally { h.close(); }
});

test("Web search matches only projected public text in owned Sessions", async () => {
  const h = harness();
  try {
    const {sessionId} = await h.owner.create(h.controller, {});
    h.sessions.get(sessionId).snapshotEvents = () => [
      {type: "assistant/message", seq: 0, time: 10, surfaceOp: "append",
        data: {turn: 1, step: 1, message: {id: "reply-1", role: "assistant",
          source: {kind: "model", provider: "local", model: "test-model"},
          content: [{type: "reasoning", text: "private keyword"},
            {type: "text", text: "public answer"}]}}},
      {type: "user/message", seq: 1, time: 11, surfaceOp: "append",
        data: {id: "user-1", role: "user", source: {kind: "user"},
          content: [{type: "text", text: "visible question"}]}},
    ];
    assert.deepEqual(h.owner.search(h.controller, {query: "private"}),
      {items: [], hasMore: false});
    assert.deepEqual(h.owner.search(h.controller, {query: "ANSWER"}),
      {items: [{sessionId, snippet: "public answer"}], hasMore: false});
    assert.deepEqual(h.owner.search(h.controller, {query: "question"}),
      {items: [{sessionId, snippet: "visible question"}], hasMore: false});
    assert.throws(() => h.owner.search(h.controller, {query: "  "}),
      /search-query-invalid/u);
  } finally { h.close(); }
});

test("pre-insertion failure leaves no gateway prompt intent or native inbox entry", async () => {
  for (const options of [{failNativeBeforeAppend: true}, {failDispatchIntent: true}]) {
    const h = harness(options);
    try {
      const {sessionId} = await h.owner.create(h.controller, {});
      await assert.rejects(h.owner.prompt(h.controller, {sessionId, requestId: "first",
        mode: "queue", content: [{type: "text", text: "explain this architecture"}]}));
      assert.deepEqual(h.store.getSession("dsh:web-host-test").requests, []);
      assert.equal(h.sessions.get(sessionId).snapshotEvents()
        .filter((event) => event.type === "agent/inbox/spliced").length, 0);
      assert.equal(h.graph.state, "qualified");
    } finally {h.close();}
  }
});

test("only a durably stopped and reconciled Agent can release its writer", async () => {
  const clean = harness();
  try {
    const {sessionId} = await clean.owner.create(clean.controller, {});
    const agent = clean.agents.get(sessionId);
    await assert.rejects(clean.owner.releaseDrainedAgent(agent), /release-not-drained/u);
    assert.equal((await clean.owner.disposeNativeAgent(agent)).binding_status, "draining");
    assert.equal((await clean.owner.releaseDrainedAgent(agent)).binding_status, "released");
    assert.equal(clean.store.getSession("dsh:web-host-test").conversation_binding_events.at(-1).kind,
      "released");
    const releaseObservation = clean.store.getSession("dsh:web-host-test").host_observations
      .find((observation) => observation.kind === "dsh-session-release-observed");
    assert.equal(releaseObservation.native_session_id_digest.length, 64);
    assert.equal(releaseObservation.native_event_count, agent.session.snapshotEvents().length);
    assert.equal(clean.store.compact().ok, true);
  } finally {clean.close();}

  const uncertain = harness();
  try {
    const {sessionId} = await uncertain.owner.create(uncertain.controller, {});
    await uncertain.owner.prompt(uncertain.controller, {sessionId, requestId: "queued",
      mode: "queue", content: [{type: "text", text: "explain this architecture"}]});
    const agent = uncertain.agents.get(sessionId);
    await uncertain.owner.disposeNativeAgent(agent);
    await assert.rejects(uncertain.owner.releaseDrainedAgent(agent),
      /release-outcome-unreconciled/u);
    assert.equal(uncertain.store.getSession("dsh:web-host-test")
      .conversation_binding_events.at(-1).kind, "draining");
  } finally {uncertain.close();}
});

test("changed native history cannot hand over a released writer", async () => {
  const h = harness({tamperResume: true});
  try {
    const {sessionId} = await h.owner.create(h.controller, {});
    const agent = h.agents.get(sessionId);
    await h.owner.disposeNativeAgent(agent);
    await h.owner.releaseDrainedAgent(agent);
    await assert.rejects(h.owner.resumeReleasedSession(sessionId),
      /native-resume-cursor-mismatch/u);
    assert.equal(h.store.getSession("dsh:web-host-test").conversation_binding_events
      .filter((event) => event.kind === "handed-over").length, 0);
    assert.equal(h.graph.state, "revoked");
  } finally { h.close(); }
});

test("a second Host resume attempt cannot overlap the first for one Session", async () => {
  let entered;
  let continueResume;
  const arrived = new Promise((resolve) => { entered = resolve; });
  const paused = new Promise((resolve) => { continueResume = resolve; });
  const h = harness({pauseResume: async () => { entered(); await paused; }});
  try {
    const {sessionId} = await h.owner.create(h.controller, {});
    const agent = h.agents.get(sessionId);
    await h.owner.disposeNativeAgent(agent);
    await h.owner.releaseDrainedAgent(agent);
    const first = h.owner.resumeReleasedSession(sessionId);
    await arrived;
    await assert.rejects(h.owner.resumeReleasedSession(sessionId),
      /resume-native-id-already-live/u);
    assert.equal(h.store.getSession("dsh:web-host-test").conversation_binding_events
      .filter((event) => event.kind === "handed-over").length, 0);
    continueResume();
    await assert.rejects(first, /fixture.resume-after-cursor-check/u);
  } finally {
    continueResume();
    h.close();
  }
});

test("read-only Web list shows only this Host's live bound Agents", async () => {
  const h = harness();
  try {
    assert.deepEqual(h.owner.list(h.controller, {}), {items: []});
    const created = await h.owner.create(h.controller, {});
    const foreign = {id: "foreign-session", session: {id: "foreign-session"}};
    h.agents.set(foreign.id, foreign);
    const listed = h.owner.list(h.controller, {});
    assert.deepEqual(listed.items.map((item) => item.sessionId), [created.sessionId]);
    assert.deepEqual(Object.keys(listed.items[0]).sort(),
      ["blank", "projections", "running", "sessionId", "updatedAt"]);
    assert.deepEqual(listed.items[0].projections.values,
      {modelSelection: {next: null}});
    assert.throws(() => h.owner.list(h.controller, {cursor: "caller-cursor"}),
      /list-unqualified/u);
  } finally { h.close(); }
});

test("Web history reads only owned sessions and never exports raw reasoning or projections", async () => {
  const h = harness();
  try {
    const {sessionId} = await h.owner.create(h.controller, {});
    const assistant = {type: "assistant/message", seq: 1, time: 20, surfaceOp: "append",
      data: {turn: 1, step: 1, stream: [{private: "hidden stream"}],
        message: {id: "reply-1", role: "assistant",
          source: {kind: "model", provider: "local", model: "test", replayState: "hidden"},
          content: [{type: "reasoning", text: "hidden thought"},
            {type: "text", text: "visible reply"}]}}};
    h.controller.history = {
      async page() { return {records: [{type: "event", event: assistant}], hasMore: false}; },
      async *follow() {
        yield {type: "snapshot", header: {version: 3, id: sessionId,
          createdAt: 10, cwd: "/private/path", isSeeded: false}, cursor: 0,
        records: [], hasMore: false, projections: {asOfSeq: 0, values: {private: "hidden"}},
        assistantStream: {activeAttempt: {stream: ["hidden"]}}};
        yield {type: "event", event: assistant};
      },
    };
    const request = {address: {kind: "session", sessionId}, throughSeq: 1};
    const page = await h.owner.page(h.controller, request);
    assert.match(JSON.stringify(page), /visible reply/u);
    assert.doesNotMatch(JSON.stringify(page), /hidden/u);
    const frames = [];
    for await (const frame of h.owner.follow(h.controller,
      {address: request.address, assistantStream: true})) frames.push(frame);
    assert.deepEqual(frames.map((frame) => frame.type), ["snapshot", "event"]);
    assert.deepEqual(frames[0].assistantStream, {revision: 0});
    assert.doesNotMatch(JSON.stringify(frames), /hidden|private\/path/u);
    await assert.rejects(h.owner.page(h.controller,
      {address: {kind: "session", sessionId: "foreign"}, throughSeq: 1}),
    /history-unbound/u);
    await assert.rejects(h.owner.page(h.controller,
      {address: {kind: "subagent", parentSessionId: sessionId}, throughSeq: 1}),
    /history-unqualified/u);
  } finally { h.close(); }
});

test("Web control stream retains only owned session identity and empty status views", async () => {
  const h = harness();
  try {
    const {sessionId} = await h.owner.create(h.controller, {});
    h.controller.controlState = {async *control() {
      yield {type: "baseline", value: {queues: {[sessionId]: [{content: "private"}]},
        jobs: {[sessionId]: [{command: "private"}]},
        projections: {[sessionId]: {asOfSeq: 1, values: {private: "hidden"}}}}};
      yield {type: "queue", sessionId, items: [{content: "private"}]};
      yield {type: "projection", sessionId, key: "private", value: "hidden", seq: 1};
      yield {type: "jobs", sessionId: "foreign", jobs: [{command: "private"}]};
    }};
    const frames = [];
    for await (const frame of h.owner.control(h.controller, new AbortController().signal)) {
      frames.push(frame);
    }
    assert.deepEqual(frames.map((frame) => frame.type), ["baseline", "queue"]);
    assert.deepEqual(JSON.parse(JSON.stringify(frames[0].value)),
      {queues: {[sessionId]: []}, jobs: {[sessionId]: []},
        projections: {[sessionId]: {asOfSeq: -1,
          values: {modelSelection: {next: null}}}}});
    assert.deepEqual(frames[1], {type: "queue", sessionId, items: []});
    assert.doesNotMatch(JSON.stringify(frames), /private|hidden|foreign/u);
  } finally { h.close(); }
});

test("Web control stream publishes a newly journaled prompt outcome without private content", async () => {
  const h = harness();
  const abort = new AbortController();
  let control;
  try {
    const {sessionId} = await h.owner.create(h.controller, {});
    h.controller.controlState = {async *control(signal) {
      yield {type: "baseline", value: {queues: {}, jobs: {}, projections: {}}};
      await new Promise((resolve) => signal.addEventListener("abort", resolve, {once: true}));
    }};
    control = h.owner.control(h.controller, abort.signal);
    assert.equal((await control.next()).value.type, "baseline");
    await h.owner.prompt(h.controller, {sessionId, requestId: "private-rpc-id",
      mode: "queue", content: [{type: "text", text: "explain this architecture"}]});
    const frame = (await control.next()).value;
    assert.equal(frame.type, "projection");
    assert.equal(frame.sessionId, sessionId);
    assert.equal(frame.key, "arePromptOutcomes");
    assert.equal(frame.value[0].disposition, "accepted");
    assert.equal(frame.value[0].terminal, null);
    assert.equal(frame.seq, h.sessions.get(sessionId).snapshotEvents().at(-1).seq);
    assert.doesNotMatch(JSON.stringify(frame), /private-rpc-id|explain this architecture/u);
    const session = h.sessions.get(sessionId);
    const inserted = session.snapshotEvents().find((event) => event.type === "agent/inbox/spliced")
      .data.inserted[0];
    session.append("turn/start", {turn: 1});
    session.append("agent/inbox/spliced", {target: "next-turn", start: 0,
      removedCount: 1, inserted: []});
    session.append("user/message", inserted, {surfaceOp: "append"});
    const terminal = session.append("turn/end", {turn: 1, reason: {kind: "completed"}});
    h.emitSessionEvent(session, terminal);
    const finished = (await control.next()).value;
    assert.equal(finished.type, "projection");
    assert.equal(finished.key, "arePromptOutcomes");
    assert.equal(finished.value[0].terminal, "completed");
    assert.ok(finished.seq > frame.seq);
    assert.doesNotMatch(JSON.stringify(finished), /private-rpc-id|explain this architecture/u);
  } finally {
    abort.abort();
    await control?.return();
    h.close();
  }
});

test("Host owner fails closed before publication when the first durable claim fails", async () => {
  const h = harness({failThreadBound: true});
  try {
    await assert.rejects(h.owner.create(h.controller, {}), /thread-bound-failed/u);
    assert.equal(h.graph.state, "revoked");
    assert.equal(h.store.getSession("dsh:web-host-test").conversation_binding_events.length, 0);
  } finally { h.close(); }
});

test("a late extra tool revokes the Host before a prompt reaches native append", async () => {
  const h = harness();
  try {
    const created = await h.owner.create(h.controller, {});
    const agent = h.root.agents.get(created.sessionId);
    agent.ctx.tools.schemas = () => [{name: "unreviewed_tool"}];
    await assert.rejects(h.owner.prompt(h.controller, {sessionId: created.sessionId,
      requestId: "late-tool", mode: "queue",
      content: [{type: "text", text: "explain this architecture"}]}),
    /agent-tool-catalog-drift/u);
    assert.equal(h.graph.state, "revoked");
    assert.equal(agent.session.snapshotEvents().filter((event) =>
      event.type === "agent/inbox/spliced").length, 0);
  } finally { h.close(); }
});

test("bound but unpublished Agent remains inactive after a native publication failure", async () => {
  const h = harness({failPublication: true});
  try {
    await assert.rejects(h.owner.create(h.controller, {}), /native-publication-failed/u);
    assert.equal(h.graph.state, "revoked");
    const events = h.store.getSession("dsh:web-host-test").conversation_binding_events;
    assert.equal(events.length, 2);
    assert.equal(events[0].kind, "bound");
    assert.equal(events[1].kind, "quarantined");
  } finally { h.close(); }
});

test("a later Host refuses an unreconciled native writer before startup", async () => {
  const h = harness();
  let reopened;
  try {
    await h.owner.create(h.controller, {});
    const eventCount = h.store.inspect().event_count;
    h.store.close();
    reopened = createFileGatewaySessionStore({path: join(h.dir, "gateway.jsonl")});
    const owner = createDshWebHostOwner({graph: {state: "capturing-boot",
      assertCurrent() {}}, session_store: reopened,
    consumer_id: "dsh:web-host-test", workspace_path: h.dir,
    standing_mount_for: () => null, observe_graph: () => null,
    manifest: {structure: {creation_delta: {}}, preset: {}},
    agent_construction_authority: {}});
    const laterRoot = {};
    laterRoot.root = laterRoot;
    assert.throws(() => owner.hostPrepare(laterRoot), /prior-writer-unreconciled/u);
    assert.equal(reopened.inspect().event_count, eventCount,
      "a rejected Host must not append a new session-started event");
  } finally {
    reopened?.close();
    h.close();
  }
});

test("a later Host refuses a claimed-only native thread before startup", async () => {
  const h = harness();
  let reopened;
  try {
    assert.equal(h.store.append({event_kind: "thread-bound", consumer_id: "dsh:web-host-test",
      content: {thread_ref: `backend-thread:${"a".repeat(64)}`}}).ok, true);
    const eventCount = h.store.inspect().event_count;
    h.store.close();
    reopened = createFileGatewaySessionStore({path: join(h.dir, "gateway.jsonl")});
    const owner = createDshWebHostOwner({graph: {state: "capturing-boot",
      assertCurrent() {}}, session_store: reopened,
    consumer_id: "dsh:web-host-test", workspace_path: h.dir,
    standing_mount_for: () => null, observe_graph: () => null,
    manifest: {structure: {creation_delta: {}}, preset: {}},
    agent_construction_authority: {}});
    const laterRoot = {};
    laterRoot.root = laterRoot;
    assert.throws(() => owner.hostPrepare(laterRoot), /prior-claim-unreconciled/u);
    assert.equal(reopened.inspect().event_count, eventCount);
  } finally {
    reopened?.close();
    h.close();
  }
});

test("a later Host refuses an active handed-over generation before startup", async () => {
  const h = harness();
  let reopened;
  try {
    const {sessionId} = await h.owner.create(h.controller, {});
    const agent = h.agents.get(sessionId);
    await h.owner.disposeNativeAgent(agent);
    await h.owner.releaseDrainedAgent(agent);
    const prior = h.store.getSession("dsh:web-host-test").conversation_binding_events[0].binding;
    const successor = {backend_adapter_id: prior.backend_adapter_id,
      backend_thread_ref: prior.backend_thread_ref, principal_kind: prior.principal_kind,
      principal_ref: prior.principal_ref, workspace_ref: prior.workspace_ref,
      host_instance_ref: "c".repeat(64), client_instance_ref: "d".repeat(64),
      writer_ref: "e".repeat(64), creation_receipt_digest: "f".repeat(64)};
    const context = {};
    const contract = createGatewayBackedConversationBindingContract({session_store: h.store,
      consumer_id: "dsh:web-host-test",
      verify_host_context: (value) => value === context ? successor : null,
      verify_release: () => null,
      verify_handover: () => ({backend_thread_ref: prior.backend_thread_ref,
        previous_writer_ref: prior.writer_ref, next_writer_ref: successor.writer_ref,
        outcome_reconciled: true, proof_digest: "a".repeat(64)})});
    const handed = await contract.handoverReleasedThread({prior_binding_id: prior.binding_id,
      host_context: context, handover_context: context, ttl_ms: 60_000});
    await contract.activate({binding_id: handed.binding_id, host_context: context});
    const eventCount = h.store.inspect().event_count;
    h.store.close();
    reopened = createFileGatewaySessionStore({path: join(h.dir, "gateway.jsonl")});
    const owner = createDshWebHostOwner({graph: {state: "capturing-boot",
      assertCurrent() {}}, session_store: reopened,
    consumer_id: "dsh:web-host-test", workspace_path: h.dir,
    standing_mount_for: () => null, observe_graph: () => null,
    manifest: {structure: {creation_delta: {}}, preset: {}},
    agent_construction_authority: {}});
    const laterRoot = {};
    laterRoot.root = laterRoot;
    assert.throws(() => owner.hostPrepare(laterRoot), /prior-writer-unreconciled/u);
    assert.equal(reopened.inspect().event_count, eventCount);
  } finally {
    reopened?.close();
    h.close();
  }
});

test("a later fresh Host can start after an uncertain writer was quarantined", async () => {
  const h = harness({failPublication: true});
  let reopened;
  try {
    await assert.rejects(h.owner.create(h.controller, {}), /native-publication-failed/u);
    h.store.close();
    reopened = createFileGatewaySessionStore({path: join(h.dir, "gateway.jsonl")});
    const owner = createDshWebHostOwner({graph: {state: "capturing-boot",
      assertCurrent() {}}, session_store: reopened,
    consumer_id: "dsh:web-host-test", workspace_path: h.dir,
    standing_mount_for: () => null, observe_graph: () => null,
    manifest: {structure: {creation_delta: {}}, preset: {}},
    agent_construction_authority: {}});
    const laterRoot = {};
    laterRoot.root = laterRoot;
    assert.doesNotThrow(() => owner.hostPrepare(laterRoot));
    assert.equal(reopened.getSession("dsh:web-host-test").status, "active");
    assert.equal(reopened.getSession("dsh:web-host-test").conversation_binding_events.at(-1).kind,
      "quarantined");
  } finally {
    reopened?.close();
    h.close();
  }
});
