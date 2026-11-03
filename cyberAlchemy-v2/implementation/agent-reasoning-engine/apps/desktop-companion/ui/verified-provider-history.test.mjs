import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
const app = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('./dashboard.html', import.meta.url), 'utf8');
const native = readFileSync(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
const css = readFileSync(new URL('./app.css', import.meta.url), 'utf8');
function reading(records = 1) {return {schema_version: 'are.provider-history-read/v1', configuration_digest: 'a'.repeat(64),
  observation: {schema_version: 'are.provider-history-observation/v1', status: 'observed', backend_agent: 'codex',
    source_digest: 'b'.repeat(64), snapshot_digest: 'c'.repeat(64), observed_at_unix_ms: Date.now(),
    record_count: records, retained_output_count: records, unfinished_with_output_count: 0, unfinished_without_output_count: 0,
    evidence_basis: 'verified-private-journal-and-output-witnesses', automatic_recovery_allowed: false,
    provider_redispatch_allowed: false, outcome_adoption_allowed: false, qualification: 'unqualified', authority_effect: 'none'}};}
function fixture(invoke, shortTimers = false) {
  const nodes = new Map(), node = () => ({hidden: false, disabled: false, textContent: '', children: [], dataset: {},
    setAttribute() {}, replaceChildren(...v) {this.children = v;}, append(...v) {this.children.push(...v);}});
  const document = {documentElement: {dataset: {page: 'test'}}, createElement: node,
    getElementById(id) {if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id);}};
  const context = vm.createContext({document, setTimeout: shortTimers ? (fn, ms) => setTimeout(fn, Math.min(ms, 15)) : setTimeout,
    clearTimeout, TextEncoder, globalThis: {__TAURI__: {core: {invoke: (command, args) => command === 'get_preferences'
      ? Promise.resolve({skin: 'verdant', orbPlacement: 'bottom-right'}) : invoke(command, args)}}}});
  vm.runInContext(app, context);
  return {context, nodes, read: () => context.readVerifiedProviderHistory(),
    result: () => document.getElementById('verified-provider-history-result'),
    status: () => document.getElementById('verified-provider-history-status').textContent,
    text: () => document.getElementById('verified-provider-history-result').children.map(v => v.textContent).join(' ')};
}
test('history reads are manual and separate from all automatic refresh paths', async () => {
  const commands = [], h = fixture(command => {commands.push(command); return Promise.resolve(reading());});
  assert.deepEqual(commands, []); await h.read(); assert.deepEqual(commands, ['get_provider_history_snapshot']);
  assert.match(h.status(), /historical reading.*not live status/);
  assert.match(h.text(), /codex.*read .*Configured source .*provider binding .*snapshot .*At read: records 1/);
  assert.doesNotMatch(h.text(), /ready|owner died|controlled|permission|private output/);
  assert.equal((app.match(/readVerifiedProviderHistory\(/g) ?? []).length, 2); // definition + click handler, no polling
});
test('fresh verified zero is shown; unsupported/null supersedes positive counts without zero', async () => {
  let value = reading(0); const h = fixture(() => Promise.resolve(value)); await h.read(); assert.match(h.text(), /records 0.*retained returns 0/);
  value = reading(2); await h.read(); assert.match(h.text(), /records 2/);
  value = reading(); Object.assign(value.observation, {status: 'unsupported', record_count: null, retained_output_count: null,
    unfinished_with_output_count: null, unfinished_without_output_count: null, evidence_basis: null});
  await h.read(); assert.equal(h.result().children.length, 0); assert.match(h.status(), /unsupported.*No zero count/);
});
test('pending and unavailable reads withdraw previous counts and suppress private errors', async () => {
  let pending = false, resolve; const h = fixture(() => pending ? new Promise(r => {resolve = r;}) : Promise.resolve(reading()));
  await h.read(); pending = true; const work = h.read(); assert.equal(h.result().children.length, 0);
  assert.equal(h.nodes.get('verified-provider-history-read').disabled, true); await h.read();
  resolve(reading(2)); await work; assert.match(h.text(), /records 2/); assert.equal(h.nodes.get('verified-provider-history-read').disabled, false);
  const other = fixture(() => Promise.reject(Error('/private/state/token secret bytes'))); await other.read();
  assert.match(other.status(), /could not be verified.*not repaired or retried/); assert.doesNotMatch(other.status(), /private\/|secret bytes/);
});
test('unconfigured history is not an empty journal', async () => {
  for (const code of ['history.not-configured', 'history.reader-not-configured']) {
    const h = fixture(() => Promise.reject(Error(code))); await h.read();
    assert.match(h.status(), /No private history source.*No zero count/); assert.equal(h.result().children.length, 0);
  }
});
test('malformed, stale, overclaiming or extra-content observations are rejected atomically', async () => {
  for (const mutation of [v => {v.privatePath = 'secret';}, v => {v.observation.privateOutput = 'secret';},
    v => {v.configuration_digest = 'bad';}, v => {v.observation.source_digest = 'bad';}, v => {v.observation.status = 'ready';},
    v => {v.observation.provider_redispatch_allowed = true;}, v => {v.observation.outcome_adoption_allowed = true;},
    v => {v.observation.automatic_recovery_allowed = true;}, v => {v.observation.authority_effect = 'approved';},
    v => {v.observation.evidence_basis = 'owner-memory-and-file-metadata';}, v => {v.observation.observed_at_unix_ms = Date.now() - 10000;},
    v => {v.observation.observed_at_unix_ms = Date.now() + 10000;}, v => {v.observation.record_count = 129;},
    v => {v.observation.unfinished_with_output_count = 2;}, v => {delete v.observation.record_count;}]) {
    let value = reading(); const h = fixture(() => Promise.resolve(value)); await h.read(); value = reading(); mutation(value);
    await h.read(); assert.equal(h.result().children.length, 0); assert.match(h.status(), /could not be verified/);
    assert.doesNotMatch(h.status(), /secret/);
  }
});
test('unresolved native read is not multiplied after renderer timeout or adopted late', async () => {
  let resolve, calls = 0; const h = fixture(() => {calls++; return new Promise(r => {resolve = r;});}, true);
  await h.read(); assert.equal(calls, 1); assert.equal(h.result().children.length, 0); await h.read(); assert.equal(calls, 1);
  resolve(reading()); await new Promise(r => setTimeout(r, 5)); assert.equal(h.result().children.length, 0);
});
test('validators do not evaluate accessors or permit symbols and array projections', () => {
  const h = fixture(() => Promise.resolve(reading()));
  h.context.input = reading(); let called = 0; Object.defineProperty(h.context.input, 'observation', {get() {called++; throw Error('getter');}});
  assert.equal(vm.runInContext('validVerifiedProviderHistory(input)', h.context), false); assert.equal(called, 0);
  h.context.input = reading(); h.context.input[Symbol('private')] = 'hidden';
  assert.equal(vm.runInContext('validVerifiedProviderHistory(input)', h.context), false);
  h.context.input = []; assert.equal(vm.runInContext('validVerifiedProviderHistory(input)', h.context), false);
});
test('native source keeps a closed typed no-renderer-path bridge; installed/native qualification remains open', () => {
  const start = native.indexOf('struct ProviderHistoryObservation'), end = native.indexOf('async fn get_adapter_snapshot', start);
  const source = native.slice(start, end);
  assert.match(source, /deny_unknown_fields/); assert.match(source, /v\.len\(\) != 16/);
  assert.match(source, /configuration_digest != pin/); assert.match(source, /automatic_recovery_allowed \|\| v\.provider_redispatch_allowed/);
  assert.match(source, /async fn get_provider_history_snapshot\(app: AppHandle\)/);
  assert.match(source, /ARE_COMPANION_PROVIDER_HISTORY_CONFIG_SHA256/);
  assert.match(source, /ADAPTER_TIMEOUT, ADAPTER_MAX_BYTES/);
  assert.match(source, /PROVIDER_HISTORY_READING\.compare_exchange\(false, true/);
  assert.match(source, /include_str!\("\.\.\/\.\.\/scripts\/provider-history-reader\.mjs"\)/);
  assert.match(source, /ARE_COMPANION_PROVIDER_HISTORY_READER_SELECTION_SHA256/);
  assert.match(source, /await runProviderHistoryReader\(process\.argv\.slice\(1\)\)/);
  assert.doesNotMatch(source, /run_bounded\(node, collector/);
  assert.match(native, /if embedded_history \{ command\.env_clear\(\); \}/);
  assert.match(native.slice(native.indexOf('.invoke_handler(')), /get_provider_history_snapshot,/);
  assert.doesNotMatch(source, /createGateway|reconcile|start_service|repair_service/);
});
test('read-only disclosure is keyboard-native and outside live status with no private configuration form', () => {
  const start = html.indexOf('<details id="verified-provider-history"'), end = html.indexOf('<div id="adapter-live"', start);
  assert.ok(start > 0 && end > start); const source = html.slice(start, end);
  assert.match(source, /<summary>/); assert.match(source, /type="button">Read verified history/);
  assert.match(source, /role="status" aria-live="polite"/); assert.match(source, /No automatic polling/);
  assert.doesNotMatch(source, /<input|<form|\bopen\b|onclick|Retry work|Repair work/);
  assert.match(css, /#verified-provider-history-result\{min-width:0;overflow-wrap:anywhere\}/);
});

// Open Questions: DOM/VM and native source-contract checks are not compiled
// transport, visible GUI, assistive-technology, installed or Windows acceptance.
