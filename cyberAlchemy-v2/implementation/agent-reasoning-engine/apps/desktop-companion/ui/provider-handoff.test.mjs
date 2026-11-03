import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {validProviderHandoffObservation} from '../../../packages/codex-app-server-wrapper/src/provider-handoff-observation.mjs';

const app = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('./dashboard.html', import.meta.url), 'utf8');
const rust = readFileSync(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
const helpers = app.slice(app.indexOf('const PROVIDER_HANDOFF_FEATURES'), app.indexOf('async function refreshAdapterSnapshot()'));
const camel = value => value && typeof value === 'object' ? Array.isArray(value) ? value.map(camel)
  : Object.fromEntries(Object.entries(value).map(([key, item]) => [key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()), camel(item)])) : value;
const summary = (patch = {}) => ({schema_version: 'are.gateway-provider-observation/v1', endpoint_status: 'selected-unprobed',
  transport_observation: 'not-observed', active_request_count: 0, binding_status: 'explicit-bindings-present',
  explicit_callback_count: 2, features: {intent_compilation_enabled: true, semantic_evaluation_enabled: false,
    objective_resolution_enabled: true, requirement_tracking_enabled: false}, qualification: 'unqualified', authority_effect: 'none', ...patch});
function fixture({full = false, invoke = async () => ({})} = {}) {
  const nodes = new Map();
  const node = () => ({hidden: false, textContent: '', children: [], dataset: {}, setAttribute() {},
    replaceChildren(...children) {this.children = children;}, append(...children) {this.children.push(...children);}});
  const document = {documentElement: {dataset: {page: 'test'}}, createElement: node,
    getElementById(id) {if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id);}};
  const context = vm.createContext({document, setTimeout, clearTimeout, TextEncoder,
    globalThis: {__TAURI__: {core: {invoke}}}, setText(id, value) {document.getElementById(id).textContent = value;}});
  vm.runInContext(full ? app : helpers, context);
  return {context, nodes, text: id => document.getElementById('provider-handoff-' + id).textContent};
}

test('Node observer and actual UI validator agree on valid states, closed fields and count bounds', () => {
  const {context} = fixture();
  const cases = [summary(), summary({endpoint_status: 'disabled'}),
    summary({endpoint_status: 'selected-transport-observed', transport_observation: 'peer-authenticated-at-call', active_request_count: 16}),
    summary({endpoint_status: 'selected-transport-observed', transport_observation: 'reply-verified-at-call'}),
    summary({endpoint_status: 'reconciliation-required', transport_observation: 'peer-authenticated-at-call'}),
    summary({endpoint_status: 'closed', transport_observation: 'reply-verified-at-call'}),
    summary({endpoint_status: 'unavailable', transport_observation: 'unavailable', active_request_count: null,
      binding_status: 'unavailable', explicit_callback_count: null, features: null})];
  for (const value of cases) {
    assert.equal(validProviderHandoffObservation(value), true);
    assert.equal(context.validProviderHandoff(camel(value)), true);
  }
  for (const patch of [{prompt: 'private'}, {active_request_count: 17}, {active_request_count: -1},
    {explicit_callback_count: 641}, {explicit_callback_count: null}, {binding_status: 'other'},
    {features: null}, {features: {...summary().features, extra: true}},
    {qualification: 'qualified'}, {authority_effect: 'granted'}, {endpoint_status: 'ready'},
    {endpoint_status: 'closed', active_request_count: 1}, {transport_observation: 'reply-verified-at-call'}]) {
    const value = summary(patch);
    assert.equal(validProviderHandoffObservation(value), false, JSON.stringify(patch));
    assert.equal(context.validProviderHandoff(camel(value)), false, JSON.stringify(patch));
  }
});

test('actual rendering separates declarations, bindings, transport and unqualified reasoning', () => {
  const {context, text} = fixture();
  context.paintProviderHandoff(camel(summary()));
  assert.match(text('status'), /no transport observed/);
  assert.equal(text('bindings'), '2');
  assert.match(text('features'), /Intent: on.*Semantic: off.*Objective: on.*Requirements: off/);
  assert.match(text('detail'), /not interpreter readiness or reasoning correctness/);
  assert.match(text('detail'), /including local seeding.*per-thread work are separate/);
  context.paintProviderHandoff(camel(summary({endpoint_status: 'reconciliation-required', transport_observation: 'peer-authenticated-at-call'})));
  assert.match(text('status'), /reconciliation required/);
  assert.match(text('detail'), /Further IPC calls are refused.*does not prove peer work stopped/);
  for (const posture of ['Reading…', 'Stale', 'Unavailable']) {
    context.paintProviderHandoff(camel(summary()), posture);
    assert.equal(text('status'), posture);
    assert.equal(text('active'), '—'); assert.equal(text('bindings'), '—');
    assert.equal(text('features'), 'Not reported');
  }
  context.paintProviderHandoff(undefined);
  assert.equal(text('status'), 'Not reported by this source');
  assert.match(text('detail'), /does not mean no reasoning or zero callbacks/);
});

function adapterFixture() {
  return {schemaVersion: 'are.companion-adapter-observation/v1', authorityEffect: 'none',
    hostTaskControlStatus: 'unverified', sessionFaultStatus: 'not-observed', runtimeEpochId: 'provider-ui-epoch',
    observedAtUnixMs: Date.now(), selectedBackendAdapterId: 'deepseek-harness-headless/v1', clientLinkStatus: 'connected',
    gatewayStatus: 'running', backendStatus: 'ready', selectedPathStatus: 'ready',
    backendCapabilities: {turnStart: 'supported', turnInterrupt: 'supported', turnSteer: 'unsupported',
      threadResume: 'supported', threadCompact: 'unsupported', effectRequests: 'unsupported', historyPersistence: 'ephemeral'},
    providerHandoff: camel(summary({endpoint_status: 'selected-transport-observed', transport_observation: 'reply-verified-at-call', active_request_count: 1}))};
}

test('actual full app refresh withdraws provider claims while reading, on stale data, malformed fields and errors', async () => {
  let snapshot = adapterFixture(), resolveRead;
  let delayed = false, failed = false;
  const {context, text} = fixture({full: true, invoke: command => {
    if (command === 'get_adapter_inventory') return Promise.resolve([]);
    if (command !== 'get_adapter_snapshot') return Promise.resolve({});
    if (failed) return Promise.reject(Error('private token or path must not be displayed'));
    if (delayed) return new Promise(resolve => {resolveRead = resolve;});
    return Promise.resolve(snapshot);
  }});
  await context.refreshAdapterSnapshot();
  assert.equal(text('status'), 'Transport reply verified');
  assert.equal(text('active'), '1');
  delayed = true;
  const pending = context.refreshAdapterSnapshot();
  assert.equal(text('status'), 'Reading…');
  assert.equal(text('active'), '—');
  resolveRead(snapshot); await pending; delayed = false;
  vm.runInContext('lastAdapterObservationAt = Date.now() - OBSERVATION_MAX_AGE_MS - 1; expireOtherObservations()', context);
  assert.equal(text('status'), 'Stale'); assert.equal(text('bindings'), '—');
  snapshot = {...adapterFixture(), providerHandoff: {endpointStatus: 'ready'}};
  await context.refreshAdapterSnapshot();
  assert.equal(text('status'), 'Incompatible');
  assert.equal(text('features'), 'Not reported');
  snapshot = adapterFixture(); delete snapshot.providerHandoff;
  await context.refreshAdapterSnapshot();
  assert.equal(text('status'), 'Not reported by this source');
  failed = true; await context.refreshAdapterSnapshot();
  assert.equal(text('status'), 'Unavailable');
  assert.doesNotMatch(text('detail'), /private token or path/);
});

test('read-only HTML and Rust source bridge preserve typed optional observation without new controls', () => {
  for (const id of ['status', 'active', 'bindings', 'features', 'detail']) assert.match(html, new RegExp(`id="provider-handoff-${id}"`));
  assert.match(html, /IPC calls in flight/);
  assert.match(rust, /provider_handoff: Option<ProviderHandoffObservation>/);
  assert.match(rust, /rename_all\(serialize = "camelCase", deserialize = "snake_case"\), deny_unknown_fields/);
  assert.match(rust, /value\.get\("provider_handoff"\)\.map\(project_provider_handoff\)\.transpose\(\)\?/);
  assert.match(rust, /explicit_callback_count\.is_some_and\(\|count\| count <= 640\)/);
  assert.match(rust, /active_request_count\.is_some_and\(\|count\| count <= 16\)/);
  assert.match(rust, /provider_handoff: snapshot\.provider_handoff/);
  // Source contract only: this deliberately does not claim Rust compilation,
  // a running Tauri bridge, browser rendering, or native GUI qualification.
});

test('actual additional adapter rows retain independent provider status and clear it on retry, expiry or invalid data', async () => {
  const codex = {slot: 1, source: 'gateway-in-process', backendAdapterId: 'codex-app-server/v1',
    gatewayStatus: 'running', backendStatus: 'ready', selectedPathStatus: 'ready',
    observedAtUnixMs: Date.now(), reasonCode: null,
    providerHandoff: camel(summary({endpoint_status: 'selected-transport-observed', transport_observation: 'reply-verified-at-call', active_request_count: 1}))};
  const dsh = {slot: 2, source: 'dsh-web-host-process', backendAdapterId: 'deepseek-harness-web/are-v1',
    gatewayStatus: 'running', backendStatus: 'running', selectedPathStatus: 'not-observed',
    observedAtUnixMs: Date.now(), reasonCode: null, providerHandoff: camel(summary({endpoint_status: 'disabled',
      binding_status: 'unavailable', explicit_callback_count: null, features: null}))};
  let entries = [codex, dsh], delayed = false, resolveRead;
  const {context, nodes} = fixture({full: true, invoke: command => command === 'get_adapter_inventory'
    ? delayed ? new Promise(resolve => {resolveRead = resolve;}) : Promise.resolve(entries) : Promise.resolve({})});
  const list = () => nodes.get('adapter-inventory-list');
  await context.refreshAdapterInventory();
  assert.equal(list().children.length, 2);
  const provider = index => list().children[index].children.at(-1);
  assert.match(provider(0).children[0].textContent, /Transport reply verified/);
  assert.match(provider(0).children[1].textContent, /IPC calls in flight: 1.*bindings: 2.*Intent: on/);
  assert.match(provider(1).children[0].textContent, /IPC endpoint not selected/);
  assert.match(provider(1).children[1].textContent, /IPC calls in flight: 0.*bindings: Unknown.*Features not reported/);
  assert.doesNotMatch(provider(1).children[1].textContent, /Intent: on|Semantic: off/);
  assert.equal(nodes.get('provider-handoff-status')?.textContent ?? '', '', 'Additional sources do not repaint primary provider status.');
  delayed = true;
  const pending = context.refreshAdapterInventory();
  assert.equal(list().children.length, 0, 'Old positive provider rows disappear at read start.');
  resolveRead(entries); await pending; delayed = false;
  vm.runInContext('lastAdapterInventoryObservationAt = Date.now() - OBSERVATION_MAX_AGE_MS - 1; expireOtherObservations()', context);
  assert.equal(list().children.length, 0);
  entries = [{...codex, providerHandoff: {...codex.providerHandoff, prompt: 'private'}}];
  await context.refreshAdapterInventory();
  assert.equal(list().children.length, 0);
  entries = [{...codex}]; delete entries[0].providerHandoff;
  await context.refreshAdapterInventory();
  assert.match(provider(0).children[0].textContent, /Not reported by this source/);
  assert.match(provider(0).children[1].textContent, /does not mean no reasoning or zero callbacks/);
  entries = [{slot: 1, source: null, backendAdapterId: null, gatewayStatus: 'unavailable', backendStatus: 'not-observed',
    selectedPathStatus: 'not-observed', observedAtUnixMs: null, reasonCode: 'adapter.unavailable', providerHandoff: codex.providerHandoff}];
  await context.refreshAdapterInventory();
  assert.equal(list().children.length, 0, 'An unavailable source cannot publish a retained provider claim.');
});

// Open Questions: native Rust compilation and actual Companion rendering remain
// separately authorized qualification work, as do real interpreter/provider calls.
