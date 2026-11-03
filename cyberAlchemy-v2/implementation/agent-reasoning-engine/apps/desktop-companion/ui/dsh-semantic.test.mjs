import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {emptyDshSemanticObservation, validDshSemanticObservation} from '../../../packages/codex-app-server-wrapper/src/dsh-semantic-observation.mjs';

const app = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('./dashboard.html', import.meta.url), 'utf8');
const rust = readFileSync(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
const identity = {thread_ref: `backend-thread:${'a'.repeat(64)}`, binding_id: 'fixture-binding', generation: 1};
const camel = value => value && typeof value === 'object' ? Array.isArray(value) ? value.map(camel)
  : Object.fromEntries(Object.entries(value).map(([key, item]) => [key.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), camel(item)])) : value;
const summary = (status = 'result-retained') => ({...emptyDshSemanticObservation(identity, 'not-retained'), status,
  checkpoint_digest: 'b'.repeat(64), preparation_event_digest: 'c'.repeat(64),
  attempt_event_digest: status === 'preparation-retained' ? null : 'd'.repeat(64),
  completion_event_digest: status === 'result-retained' ? 'e'.repeat(64) : null,
  outcome: status === 'result-retained' ? 'evaluated' : null, evaluator_calls: status === 'result-retained' ? 1 : null});
function adapter() {
  return {schemaVersion: 'are.companion-adapter-observation/v1', authorityEffect: 'none', source: 'dsh-web-host-process',
    observationTransport: 'local-ipc', runtimeEpochId: 'semantic-ui-epoch', observedAtUnixMs: Date.now(),
    selectedBackendAdapterId: 'deepseek-harness-web/are-v1', gatewayStatus: 'running', clientLinkStatus: 'not-observed',
    backendStatus: 'running', selectedPathStatus: 'not-observed', hostTaskControlStatus: 'unverified', sessionFaultStatus: 'not-observed',
    sessionQuarantineStatus: 'not-observed', dshWebActivity: {status: 'observed', activeAgentCount: 1, omittedAgentCount: 0,
      retainedModelEntryCount: 1, retainedTurnTerminalCount: 1, agents: [{threadRef: identity.thread_ref,
        lastTurnEvidence: 'terminal-retained', nativeTurnState: 'closed-observed', semanticEvaluation: camel(summary())}]},
    backendCapabilities: {turnStart: 'supported', turnInterrupt: 'supported', turnSteer: 'supported', threadResume: 'supported',
      threadCompact: 'unsupported', effectRequests: 'unsupported', historyPersistence: 'durable'}};
}
function fixture(invoke = async () => ({})) {
  const nodes = new Map();
  const node = () => ({hidden: false, textContent: '', children: [], dataset: {}, setAttribute() {},
    replaceChildren(...children) {this.children = children;}, append(...children) {this.children.push(...children);}});
  const document = {documentElement: {dataset: {page: 'test'}}, createElement: node,
    getElementById(id) {if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id);}};
  const context = vm.createContext({document, setTimeout, clearTimeout, TextEncoder, globalThis: {__TAURI__: {core: {invoke}}}});
  vm.runInContext(app, context);
  return {context, nodes, text: id => document.getElementById(id).textContent};
}

test('Node and actual dashboard validators agree on closed content-free semantic states', () => {
  const {context} = fixture();
  for (const value of [...['disabled', 'not-retained', 'unavailable'].map(status => emptyDshSemanticObservation(identity, status)),
    ...['preparation-retained', 'attempt-retained', 'result-retained'].map(summary),
    {...summary(), outcome: 'block', evaluator_calls: 0}, {...summary(), outcome: 'not-applicable', evaluator_calls: 0}]) {
    assert.equal(validDshSemanticObservation(value), true); assert.equal(context.validDshSemanticObservation(camel(value)), true);
  }
  for (const patch of [{prompt: 'private'}, {raw_reasoning: 'private'}, {status: 'running'}, {authority_effect: 'granted'},
    {generation: 0}, {source: 'transport'}, {checkpoint_digest: null}, {completion_event_digest: null}, {evaluator_calls: 0},
    {outcome: 'improved'}, {evaluator_calls: 2}, {binding_digest: 'bad'}, {thread_ref: 'foreign'}]) {
    const value = {...summary(), ...patch};
    assert.equal(validDshSemanticObservation(value), false); assert.equal(context.validDshSemanticObservation(camel(value)), false);
  }
  assert.match(context.dshSemanticLabel(camel(summary('attempt-retained'))), /delivery unresolved, not proof of running work/);
  assert.match(context.dshSemanticLabel(undefined), /not reported/);
});

test('actual dashboard refresh renders checkpoint state and clears it on Reading, stale, invalid and unavailable', async () => {
  let snapshot = adapter(), delayed = false, failed = false, release;
  const {context, text} = fixture(command => {
    if (command === 'get_adapter_inventory') return Promise.resolve([]);
    if (command !== 'get_adapter_snapshot') return Promise.resolve({});
    if (failed) return Promise.reject(Error('private state must not be displayed'));
    return delayed ? new Promise(resolve => {release = resolve;}) : Promise.resolve(snapshot);
  });
  await context.refreshAdapterSnapshot();
  for (const prefix of ['adapter-dsh-semantic', 'thread-dsh-semantic']) {
    assert.equal(text(prefix + '-status'), 'Owner checkpoints observed');
    assert.match(text(prefix + '-list'), /result checkpoint retained · evaluated · 1 evaluator call/);
  }
  assert.match(text('dsh-agent-state-list'), /Semantic · result checkpoint retained/);
  delayed = true; const work = context.refreshAdapterSnapshot();
  assert.equal(text('thread-dsh-semantic-status'), 'Reading…'); assert.doesNotMatch(text('thread-dsh-semantic-list'), /evaluated/);
  release(snapshot); await work; delayed = false;
  vm.runInContext('lastAdapterObservationAt = Date.now() - OBSERVATION_MAX_AGE_MS - 1; expireOtherObservations()', context);
  assert.equal(text('adapter-dsh-semantic-status'), 'Stale'); assert.doesNotMatch(text('adapter-dsh-semantic-list'), /evaluated/);
  for (const patch of [{prompt: 'private'}, {threadRef: `backend-thread:${'f'.repeat(64)}`}, {status: 'running'}]) {
    snapshot = adapter(); Object.assign(snapshot.dshWebActivity.agents[0].semanticEvaluation, patch);
    await context.refreshAdapterSnapshot(); assert.equal(text('thread-dsh-semantic-status'), 'Incompatible');
    assert.doesNotMatch(text('thread-dsh-semantic-list'), /private|evaluated/);
  }
  snapshot = adapter(); delete snapshot.dshWebActivity.agents[0].semanticEvaluation;
  await context.refreshAdapterSnapshot(); assert.match(text('thread-dsh-semantic-list'), /not reported/);
  assert.equal(text('thread-dsh-semantic-status'), 'Semantic state not reported');
  snapshot = adapter(); snapshot.dshWebActivity.agents[0].semanticEvaluation = camel(emptyDshSemanticObservation(identity, 'disabled'));
  await context.refreshAdapterSnapshot(); assert.equal(text('thread-dsh-semantic-status'), 'Owner state observed');
  assert.match(text('thread-dsh-semantic-list'), /off for this owner/);
  failed = true; await context.refreshAdapterSnapshot();
  assert.equal(text('thread-dsh-semantic-status'), 'Unavailable'); assert.doesNotMatch(text('thread-dsh-semantic-list'), /evaluated/);
});

test('HTML and typed Rust bridge carry optional state without operational controls', () => {
  for (const prefix of ['adapter-dsh-semantic', 'thread-dsh-semantic']) {
    for (const suffix of ['status', 'list']) assert.match(html, new RegExp('id="' + prefix + '-' + suffix + '"'));
  }
  assert.match(rust, /semantic_evaluation: Option<DshSemanticObservation>/);
  assert.match(rust, /map\(parse_dsh_semantic_observation\)\.transpose\(\)\?/);
  assert.match(rust, /summary\.thread_ref != thread_ref/);
  assert.match(rust, /record\.len\(\) != fields\.len\(\)/);
  assert.match(rust, /generation > 9007199254740991/);
  assert.match(rust, /semantic_evaluation,\s+are_preparation:/);
  // Source contract and actual Node VM execution only. No Rust compilation,
  // native bridge, GUI/browser launch or visual/accessibility qualification.
});
