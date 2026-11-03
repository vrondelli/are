import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {validProviderLifetimeObservation} from '../../../packages/codex-app-server-wrapper/src/provider-lifetime-observation.mjs';
const app = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const rust = readFileSync(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
const camel = v => v && typeof v === 'object' ? Array.isArray(v) ? v.map(camel)
  : Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), camel(x)])) : v;
const retention = patch => ({schema_version: 'are.provider-outcome-retention-observation/v1', status: 'observed',
  retained_output_count: 1, unfinished_with_output_count: 1, unfinished_without_output_count: 0,
  evidence_basis: 'owner-memory-and-file-metadata', provider_redispatch_allowed: false, qualification: 'unqualified', authority_effect: 'none', ...patch});
const owner = patch => ({schema_version: 'are.provider-lifetime-observation/v1', ownership: 'managed', status: 'faulted',
  backend_agent: 'dsh', source_kind: 'supplied-handlers', bootstrap_status: 'not-selected', active_request_count: 0,
  uncertain_request_count: 1, durable_record_count: 1, qualification: 'unqualified', authority_effect: 'none',
  outcome_retention: retention(), ...patch});
function fixture(invoke = async () => ({})) {
  const nodes = new Map(), node = () => ({hidden: false, textContent: '', children: [], dataset: {},
    setAttribute() {}, replaceChildren(...v) {this.children = v;}, append(...v) {this.children.push(...v);}});
  const document = {documentElement: {dataset: {page: 'test'}}, createElement: node,
    getElementById(id) {if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id);}};
  const context = vm.createContext({document, setTimeout, clearTimeout, TextEncoder, globalThis: {__TAURI__: {core: {invoke}}}});
  vm.runInContext(app, context); return {context, nodes, detail: () => document.getElementById('provider-lifetime-detail').textContent};
}
const snapshot = () => ({schemaVersion: 'are.companion-adapter-observation/v1', authorityEffect: 'none',
  hostTaskControlStatus: 'unverified', sessionFaultStatus: 'not-observed', runtimeEpochId: 'owner-outcomes-ui-epoch',
  observedAtUnixMs: Date.now(), selectedBackendAdapterId: 'deepseek-harness-headless/v1', clientLinkStatus: 'connected',
  gatewayStatus: 'running', backendStatus: 'ready', selectedPathStatus: 'ready',
  backendCapabilities: {turnStart: 'supported', turnInterrupt: 'supported', turnSteer: 'unsupported', threadResume: 'supported',
    threadCompact: 'unsupported', effectRequests: 'unsupported', historyPersistence: 'ephemeral'}, providerLifetime: camel(owner())});

test('Node and actual UI agree on legacy absence, retained, pending, unsupported and unavailable output summaries', () => {
  const {context} = fixture(), legacy = owner(); delete legacy.outcome_retention;
  for (const v of [legacy, owner(),
    owner({status: 'ready', active_request_count: 1, uncertain_request_count: 0,
      outcome_retention: retention({retained_output_count: 0, unfinished_with_output_count: 0, unfinished_without_output_count: 1})}),
    ...['unavailable', 'unsupported'].map(status => owner({outcome_retention: retention({status, retained_output_count: null,
      unfinished_with_output_count: null, unfinished_without_output_count: null, evidence_basis: null})}))]) {
    assert.equal(validProviderLifetimeObservation(v), true); assert.equal(context.validProviderLifetime(camel(v)), true);
  }
  for (const patch of [{prompt: 'private'}, {qualification: 'qualified'}, {authority_effect: 'granted'}, {provider_redispatch_allowed: true},
    {status: 'reconciled'}, {retained_output_count: 129}, {retained_output_count: 0}, {unfinished_without_output_count: 1},
    {unfinished_with_output_count: -1}, {unfinished_with_output_count: '1'}, {evidence_basis: 'external-effect'},
    {status: 'unavailable'}, {unfinished_with_output_count: null}]) {
    const v = owner({outcome_retention: retention(patch)});
    assert.equal(validProviderLifetimeObservation(v), false, JSON.stringify(patch)); assert.equal(context.validProviderLifetime(camel(v)), false);
  }
  for (const outcome_retention of [null, undefined, []]) {
    const v = owner({outcome_retention}); assert.equal(validProviderLifetimeObservation(v), false); assert.equal(context.validProviderLifetime(camel(v)), false);
  }
  const getter = retention(); Object.defineProperty(getter, 'status', {get() {assert.fail('getter must not run');}});
  assert.equal(validProviderLifetimeObservation(owner({outcome_retention: getter})), false);
});

test('retained returns are not completed work, external effects, delivery or recovery permission; absence is not zero', () => {
  const {context, detail} = fixture(); context.paintProviderLifetime(camel(owner()));
  assert.match(detail(), /Locally retained returns: 1.*Unfinished with output: 1.*Unfinished without output: 0/);
  assert.match(detail(), /not external-effect success, durable delivery or recovery permission/);
  assert.match(detail(), /No automatic retry or repair/);
  const legacy = owner(); delete legacy.outcome_retention; context.paintProviderLifetime(camel(legacy));
  assert.match(detail(), /retention is not reported/); assert.doesNotMatch(detail(), /Locally retained returns: 0/);
  context.paintProviderLifetime(camel(owner({outcome_retention: retention({status: 'unavailable', retained_output_count: null,
    unfinished_with_output_count: null, unfinished_without_output_count: null, evidence_basis: null})})));
  assert.match(detail(), /no zero count is inferred/); assert.doesNotMatch(detail(), /Locally retained returns/);
});

test('actual full refresh withdraws retained counts at read start, expiry, source loss, malformed data and errors', async () => {
  let value = snapshot(), pending = false, failed = false, resolve;
  const {context, detail} = fixture(command => command === 'get_adapter_inventory' ? Promise.resolve([])
    : command !== 'get_adapter_snapshot' ? Promise.resolve({}) : failed ? Promise.reject(Error('private output'))
      : pending ? new Promise(r => {resolve = r;}) : Promise.resolve(value));
  await context.refreshAdapterSnapshot(); assert.match(detail(), /Locally retained returns: 1/);
  pending = true; const read = context.refreshAdapterSnapshot(); assert.doesNotMatch(detail(), /Locally retained returns/);
  resolve(value); await read; pending = false;
  vm.runInContext('lastAdapterObservationAt=Date.now()-OBSERVATION_MAX_AGE_MS-1;expireOtherObservations()', context);
  assert.doesNotMatch(detail(), /Locally retained returns/);
  value = snapshot(); delete value.providerLifetime; await context.refreshAdapterSnapshot(); assert.doesNotMatch(detail(), /Locally retained returns/);
  value = snapshot(); value.providerLifetime.outcomeRetention.providerRedispatchAllowed = true;
  await context.refreshAdapterSnapshot(); assert.doesNotMatch(detail(), /Locally retained returns/);
  failed = true; await context.refreshAdapterSnapshot(); assert.doesNotMatch(detail(), /private output|Locally retained returns/);
});

test('additional adapters retain separate output counts and clear them while refreshing or stale', async () => {
  let rows = [1, 2].map((slot, i) => ({slot, source: 'dsh-web-host-process', backendAdapterId: 'deepseek-harness-web/are-v1',
    gatewayStatus: 'running', backendStatus: 'running', selectedPathStatus: 'not-observed', observedAtUnixMs: Date.now(), reasonCode: null,
    providerLifetime: camel(owner({durable_record_count: i + 1, outcome_retention: retention({retained_output_count: i + 1})}))}));
  let pending = false, resolve; const {context, nodes} = fixture(command => command === 'get_adapter_inventory'
    ? pending ? new Promise(r => {resolve = r;}) : Promise.resolve(rows) : Promise.resolve({}));
  await context.refreshAdapterInventory(); const list = () => nodes.get('adapter-inventory-list');
  assert.equal(list().children.length, 2);
  for (let i = 0; i < 2; i++) assert.match(list().children[i].children.at(-1).children[1].textContent,
    new RegExp('Locally retained returns: ' + (i + 1)));
  pending = true; const read = context.refreshAdapterInventory(); assert.equal(list().children.length, 0);
  resolve(rows); await read; pending = false;
  vm.runInContext('lastAdapterInventoryObservationAt=Date.now()-OBSERVATION_MAX_AGE_MS-1;expireOtherObservations()', context);
  assert.equal(list().children.length, 0);
  rows = [{...rows[0], providerLifetime: {...rows[0].providerLifetime, outcomeRetention: {private: 'invalid'}}}];
  await context.refreshAdapterInventory(); assert.equal(list().children.length, 0);
});

test('typed source bridge is optional, closed, count-bounded and does not add a recovery command', () => {
  assert.match(rust, /struct ProviderOutcomeRetentionObservation/); assert.match(rust, /outcome_retention: Option<ProviderOutcomeRetentionObservation>/);
  assert.match(rust, /valid_provider_outcome_retention/); assert.match(rust, /skip_serializing_if = "Option::is_none"/);
  assert.match(rust, /retained <= 128.*with_output <= 128.*without_output <= 128/);
  assert.match(rust, /value.get\("outcome_retention"\).is_some_and/);
  assert.doesNotMatch(rust, /#\[tauri::command\]\s*(?:async\s+)?fn\s+(?:reconcile|retry|reclaim).*provider/);
  // Source/VM checks only: no native compilation, GUI or accessibility claim.
});

// Open Questions: actual installed Rust/Tauri/native journeys and operational
// recovery remain on the full roadmap; the first dashboard remains read-only.
