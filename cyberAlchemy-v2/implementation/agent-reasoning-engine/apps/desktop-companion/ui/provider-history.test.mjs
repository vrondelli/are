import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
const app = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('./dashboard.html', import.meta.url), 'utf8');
const owner = (count = 1) => ({schemaVersion: 'are.provider-lifetime-observation/v1', ownership: 'managed', status: 'ready',
  backendAgent: 'dsh', sourceKind: 'supplied-handlers', bootstrapStatus: 'not-selected', activeRequestCount: 0,
  uncertainRequestCount: 0, durableRecordCount: count, qualification: 'unqualified', authorityEffect: 'none',
  outcomeRetention: {schemaVersion: 'are.provider-outcome-retention-observation/v1', status: 'observed',
    retainedOutputCount: count, unfinishedWithOutputCount: 0, unfinishedWithoutOutputCount: 0,
    evidenceBasis: 'owner-memory-and-file-metadata', providerRedispatchAllowed: false, qualification: 'unqualified', authorityEffect: 'none'}});
const snapshot = (count = 1, epoch = 'owner-history263-epoch') => ({schemaVersion: 'are.companion-adapter-observation/v1', authorityEffect: 'none',
  hostTaskControlStatus: 'unverified', sessionFaultStatus: 'not-observed', runtimeEpochId: epoch, observedAtUnixMs: Date.now(),
  selectedBackendAdapterId: 'deepseek-harness-headless/v1', clientLinkStatus: 'connected', gatewayStatus: 'running',
  backendStatus: 'ready', selectedPathStatus: 'ready', backendCapabilities: {turnStart: 'supported', turnInterrupt: 'supported',
    turnSteer: 'unsupported', threadResume: 'supported', threadCompact: 'unsupported', effectRequests: 'unsupported', historyPersistence: 'ephemeral'},
  providerLifetime: owner(count)});
const rows = (counts = [1, 2, 3, 4]) => counts.map((count, index) => ({slot: index + 1, source: 'dsh-web-host-process',
  backendAdapterId: 'deepseek-harness-web/are-v1', gatewayStatus: 'running', backendStatus: 'running',
  selectedPathStatus: 'not-observed', observedAtUnixMs: Date.now(), reasonCode: null, providerLifetime: owner(count)}));
function fixture(invoke) {
  const nodes = new Map(), node = () => ({hidden: false, textContent: '', children: [], dataset: {}, setAttribute() {},
    replaceChildren(...value) {this.children = value;}, append(...value) {this.children.push(...value);}});
  const document = {documentElement: {dataset: {page: 'test'}}, createElement: node,
    getElementById(id) {if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id);}};
  const context = vm.createContext({document, setTimeout, clearTimeout, TextEncoder, globalThis: {__TAURI__: {core: {invoke}}}});
  vm.runInContext(app, context);
  return {context, nodes, history: () => document.getElementById('provider-history-list').children,
    text: () => document.getElementById('provider-history-list').children.flatMap(row => row.children.map(child => child.textContent)).join(' '),
    detail: () => document.getElementById('provider-lifetime-detail').textContent};
}

test('pending and failed reads preserve explicitly historical counts separately from withdrawn live facts', async () => {
  let value = snapshot(), pending = false, failed = false, resolve;
  const h = fixture(command => command === 'get_adapter_inventory' ? Promise.resolve([])
    : failed ? Promise.reject(Error('private output')) : pending ? new Promise(r => {resolve = r;}) : Promise.resolve(value));
  await h.context.refreshAdapterSnapshot(); assert.equal(h.history().length, 0); assert.match(h.detail(), /Locally retained returns: 1/);
  pending = true; const read = h.context.refreshAdapterSnapshot();
  assert.doesNotMatch(h.detail(), /Locally retained returns/); assert.equal(h.history().length, 1);
  assert.match(h.text(), /Previous primary source.*Last seen .*Previous gateway epoch owner-history263-epoch/);
  assert.match(h.text(), /At capture: retained returns 1.*not current file contents, running work, completed delivery or recovery permission/);
  resolve(value); await read; pending = false; assert.equal(h.history().length, 0);
  failed = true; await h.context.refreshAdapterSnapshot(); assert.equal(h.history().length, 1);
  assert.doesNotMatch(h.text() + h.detail(), /private output/);
});

test('expiry preserves at most five independent count-only previous observations, never their live readiness', async () => {
  const h = fixture(command => Promise.resolve(command === 'get_adapter_inventory' ? rows() : snapshot()));
  await h.context.refreshAdapterSnapshot(); await h.context.refreshAdapterInventory();
  vm.runInContext('lastAdapterObservationAt=lastAdapterInventoryObservationAt=Date.now()-OBSERVATION_MAX_AGE_MS-1;expireOtherObservations()', h.context);
  assert.equal(h.history().length, 5); assert.doesNotMatch(h.detail(), /Locally retained returns/);
  assert.equal(h.nodes.get('adapter-inventory-list').children.length, 0);
  assert.doesNotMatch(h.text(), /gateway running|backend ready|Listening|Owner: managed/);
  assert.match(h.text(), /Previous observer slot 4.*Owner identity was not reported; this is not the current slot assignment/);
});

test('new primary epoch replaces the previous source; successful legacy absence clears historical retention', async () => {
  let value = snapshot(1, 'old-epoch263');
  const h = fixture(command => Promise.resolve(command === 'get_adapter_inventory' ? [] : value));
  await h.context.refreshAdapterSnapshot();
  value = snapshot(2, 'new-epoch263'); await h.context.refreshAdapterSnapshot();
  vm.runInContext('withdrawProviderHistory(0)', h.context); assert.match(h.text(), /new-epoch263.*retained returns 2/);
  assert.doesNotMatch(h.text(), /old-epoch263/);
  value = snapshot(); delete value.providerLifetime.outcomeRetention; await h.context.refreshAdapterSnapshot();
  vm.runInContext('withdrawProviderHistory(0)', h.context); assert.equal(h.history().length, 0);
  delete value.providerLifetime; await h.context.refreshAdapterSnapshot();
  vm.runInContext('withdrawProviderHistory(0)', h.context); assert.equal(h.history().length, 0);
});

test('valid unavailable or unsupported retention supersedes old positive counts without inventing zero', async () => {
  for (const status of ['unavailable', 'unsupported']) {
    let value = snapshot(); const h = fixture(command => Promise.resolve(command === 'get_adapter_inventory' ? [] : value));
    await h.context.refreshAdapterSnapshot();
    value.providerLifetime.outcomeRetention = {...value.providerLifetime.outcomeRetention, status, retainedOutputCount: null,
      unfinishedWithOutputCount: null, unfinishedWithoutOutputCount: null, evidenceBasis: null};
    await h.context.refreshAdapterSnapshot(); vm.runInContext('withdrawProviderHistory(0)', h.context);
    assert.equal(h.history().length, 0); assert.match(h.detail(), /no zero count is inferred/);
  }
});

test('malformed inventory batches never overwrite historical counts with partially accepted rows', async () => {
  let value = rows([1, 2]); const h = fixture(command => Promise.resolve(command === 'get_adapter_inventory' ? value : snapshot()));
  await h.context.refreshAdapterInventory();
  value = rows([7, 8]); value[1].providerLifetime.outcomeRetention.privateOutput = 'do not copy';
  await h.context.refreshAdapterInventory(); assert.equal(h.history().length, 2);
  assert.match(h.text(), /retained returns 1.*retained returns 2/); assert.doesNotMatch(h.text(), /returns 7|returns 8|do not copy/);
  value = rows([3]); await h.context.refreshAdapterInventory();
  vm.runInContext('withdrawProviderHistory(1);withdrawProviderHistory(2)', h.context);
  assert.equal(h.history().length, 1); assert.match(h.text(), /retained returns 3/);
  value = []; await h.context.refreshAdapterInventory(); assert.equal(h.history().length, 0);
});

test('only validated count summaries are retained; many refreshes remain bounded and zero stays explicit', async () => {
  let value = snapshot(); const h = fixture(command => Promise.resolve(command === 'get_adapter_inventory' ? rows() : value));
  for (let n = 0; n < 25; n++) {value = snapshot(n); await h.context.refreshAdapterSnapshot(); await h.context.refreshAdapterInventory();}
  assert.equal(vm.runInContext('providerHistory.size', h.context), 5);
  const serialized = vm.runInContext('JSON.stringify([...providerHistory.values()])', h.context);
  assert.doesNotMatch(serialized, /providerLifetime|sourceKind|bootstrap|activeRequest|uncertainRequest|authority|prompt|token|ready/);
  value = snapshot(0); await h.context.refreshAdapterSnapshot(); vm.runInContext('withdrawProviderHistory(0)', h.context);
  assert.match(h.text(), /At capture: retained returns 0/);
  value = snapshot(); value.providerLifetime.outcomeRetention.providerRedispatchAllowed = true;
  await h.context.refreshAdapterSnapshot(); assert.match(h.text(), /retained returns 0/);
  assert.doesNotMatch(h.detail(), /Locally retained returns/);
});

test('historical disclosure is collapsed outside live state and has no operational control or persistence', () => {
  const start = html.indexOf('<details id="provider-history"'), end = html.indexOf('<div id="adapter-live"', start);
  assert.ok(start > html.indexOf('id="adapter-empty"') && end > start);
  const section = html.slice(start, end); assert.match(section, /hidden>/); assert.doesNotMatch(section, /\bopen\b|<button|<input/);
  assert.match(section, /Last-seen provider evidence/); assert.match(section, /does not prove the owner died/);
  assert.match(section, /only in this dashboard's memory/); assert.match(section, /aria-label="Historical provider counts"/);
  const code = app.slice(app.indexOf('const providerHistory ='), app.indexOf('async function refreshAdapterInventory'));
  assert.doesNotMatch(code, /invoke\(|readObservation\(|setInterval|setTimeout|localStorage|sessionStorage|fs\.|innerHTML/);
  // Native <details>/<summary> provides a keyboard disclosure; no native GUI,
  // accessibility, persistence, dead-owner recovery or external-effect proof.
});

// Open Questions: durable fresh-process history requires an owning-runtime read
// projection; installed/native accessibility and OS acceptance remain separate.
