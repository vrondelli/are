import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import vm from "node:vm";

// The UI owns desktop-read watchdogs; give every VM the same timer primitives
// as a WebView. Individual failure journeys can inject a deterministic clock.
function createUiContext(values) {
  const context = vm.createContext({setTimeout, clearTimeout, TextEncoder, ...values});
  // Selected-function fixtures need the real provider helpers too. An isolated
  // lexical scope also permits fixtures that load the complete app afterwards.
  const helpers = app.slice(app.indexOf('const PROVIDER_HANDOFF_FEATURES'),
    app.indexOf('async function refreshAdapterSnapshot()'));
  Object.assign(context, vm.runInContext(`(() => { ${helpers}; return {validProviderHandoff, paintProviderHandoff, providerHandoffStatusLabel, providerHandoffFeaturesLabel}; })()`, context));
  return context;
}

function readClock() {
  let sequence = 0;
  const timers = new Map();
  return {
    timers,
    setTimeout(callback, delay) { const id = ++sequence; timers.set(id, {callback, delay}); return id; },
    clearTimeout(id) { timers.delete(id); },
    expire() { for (const [id, timer] of [...timers]) { timers.delete(id); timer.callback(); } },
  };
}

const html = readFileSync(new URL("./dashboard.html", import.meta.url), "utf8");
const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");
const app = readFileSync(new URL("./app.js", import.meta.url), "utf8");
const orbHtml = readFileSync(new URL("./orb.html", import.meta.url), "utf8");
const orbCss = readFileSync(new URL("./orb.css", import.meta.url), "utf8");
const orbApp = readFileSync(new URL("./orb.js", import.meta.url), "utf8");
const expected = ["overview", "adapters", "threads", "decisions", "evolution", "diagnostics", "appearance"];
const threadEvidence = card => card.children.find(child => child.className === "thread-evidence-details");
const threadReceipt = card => threadEvidence(card)?.children.find(child => child.className === "thread-host-receipts");

function productHealthFixture() {
  const nodes = new Map();
  const classes = new Set();
  const node = () => ({textContent: "", children: [], hidden: false, classList: {
    toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); },
    remove(...names) { for (const name of names) classes.delete(name); },
  }, replaceChildren() { this.children = []; }, append(child) { this.children.push(child); }});
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); }, createElement: node};
  const valid = {schemaVersion: "are.companion-health/v1", status: "PASS", authorityEffect: "none",
    observedAtUnixMs: Date.now(), productStatus: "candidate", selectedComponentCount: 1,
    nodeVersionMatch: true, productVersion: "fixture", productId: "fixture:health", componentCount: 1,
    integrationCount: 0, closureDigest: "f".repeat(64), reasonCodes: []};
  let response = valid;
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke: async () => response}}}});
  vm.runInContext(app, context);
  return {context, nodes, classes, valid, read: async value => {response = value;
    await vm.runInContext("refreshSnapshot()", context);}};
}

const malformedProductHealth = [
  ["missing authority effect", value => {delete value.authorityEffect;}],
  ["claimed authority", value => {value.authorityEffect = "approved";}],
  ["unexpected field", value => {value.enabled = true;}],
  ["non-boolean runtime match", value => {value.nodeVersionMatch = "false";}],
  ["negative count", value => {value.componentCount = -1;}],
  ["fractional count", value => {value.integrationCount = 0.5;}],
  ["string count", value => {value.selectedComponentCount = "1";}],
  ["over-bound count", value => {value.componentCount = 129;}],
  ["selected count exceeds total", value => {value.selectedComponentCount = 2;}],
  ["null PASS digest", value => {value.closureDigest = null;}],
  ["invalid digest", value => {value.closureDigest = "invalid";}],
  ["unknown status", value => {value.status = "READY";}],
  ["PASS with findings", value => {value.reasonCodes = ["product.runtime-missing"];}],
  ["FAIL without findings", value => {value.status = "FAIL";}],
  ["too many findings", value => {value.status = "FAIL"; value.reasonCodes = Array(33).fill("product.unavailable");}],
  ["non-string finding", value => {value.status = "FAIL"; value.reasonCodes = [null];}],
  ["control character finding", value => {value.status = "FAIL"; value.reasonCodes = ["private\nraw-value"]; }],
  ["empty product identity", value => {value.productId = "";}],
  ["over-bound UTF-8 identity", value => {value.productId = "é".repeat(129);}],
  ["invalid product status", value => {value.productStatus = null;}],
  ["control character metadata", value => {value.productVersion = "fixture\u007fprivate";}],
  ["negative timestamp", value => {value.observedAtUnixMs = -1;}],
];

for (const [name, mutate] of malformedProductHealth) test(`product health refuses ${name} before adopting a healthy claim`, async () => {
  const value = productHealthFixture();
  await value.read(value.valid);
  assert.equal(value.classes.has("healthy"), true);
  const invalid = {...value.valid}; mutate(invalid);
  await value.read(invalid);
  assert.equal(value.classes.has("healthy"), false);
  assert.equal(vm.runInContext("productObservationCurrent", value.context), false);
  assert.equal(value.nodes.get("diagnostic-product-posture").textContent, "Incompatible");
  assert.equal(value.nodes.get("diagnostic-product-read-code").textContent, "product.observation-incompatible");
  assert.equal(value.nodes.get("product-id").textContent, value.valid.productId, "Do not adopt malformed replacement fields.");
  assert.match(value.nodes.get("connection-detail").textContent, /Previous values are last seen/);
  await value.read({...value.valid, observedAtUnixMs: Date.now()});
  assert.equal(value.classes.has("healthy"), true);
  assert.equal(value.nodes.get("diagnostic-product-posture").textContent, "Diagnostic passed");
});

test("product health accepts native FAIL and bounded Unicode metadata without inventing policy", async () => {
  const value = productHealthFixture();
  await value.read({...value.valid, productId: "Máquina", nodeVersionMatch: false,
    componentCount: 128, selectedComponentCount: 128, integrationCount: 128, closureDigest: "A".repeat(64)});
  assert.equal(value.classes.has("healthy"), true);
  assert.equal(value.nodes.get("node-match").textContent, "Mismatch", "A boolean false is not truthy Exact.");
  await value.read({...value.valid, status: "FAIL", closureDigest: null,
    reasonCodes: ["product.runtime-missing"], observedAtUnixMs: Date.now()});
  assert.equal(value.classes.has("healthy"), false);
  assert.equal(value.nodes.get("diagnostic-product-posture").textContent, "Diagnostic FAIL");
  assert.equal(vm.runInContext("productObservationCurrent", value.context), true, "Fresh failure is not unreadable data.");
});

test("visible observation polling refreshes only the active source and pauses while hidden", () => {
  const panels = Object.fromEntries(expected.map(name => [name, {hidden: true}]));
  const calls = [];
  const document = {
    hidden: false,
    documentElement: {dataset: {page: "test"}},
    getElementById(id) { return panels[id.slice(6)] ?? null; },
  };
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  for (const [name, method] of [
    ["adapter", "refreshAdapterSnapshot"], ["thread", "refreshThreadSnapshot"],
    ["decision", "refreshDecisionSnapshot"], ["evolution", "refreshEvolutionSnapshot"],
    ["signal", "refreshEvolutionSignals"],
  ]) context[method] = () => { calls.push(name); };
  const expectedCalls = {
    overview: ["adapter"], adapters: ["adapter"], threads: ["adapter", "thread"],
    decisions: ["decision"], evolution: ["adapter", "thread", "evolution", "signal"],
    diagnostics: ["adapter", "thread", "decision", "evolution", "signal"],
    appearance: [],
  };
  for (const name of expected) {
    for (const panel of Object.values(panels)) panel.hidden = true;
    panels[name].hidden = false;
    calls.length = 0;
    vm.runInContext("refreshVisibleObservations()", context);
    assert.deepEqual(calls, expectedCalls[name], name);
  }
  panels.diagnostics.hidden = false;
  document.hidden = true;
  calls.length = 0;
  vm.runInContext("refreshVisibleObservations()", context);
  assert.deepEqual(calls, []);
});

test("manual Refresh rereads every visible independent source, including DSH on Threads", () => {
  const panels = Object.fromEntries(expected.map(name => [name, {hidden: true}]));
  const calls = [];
  let refresh;
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) {
      if (id === "refresh") return {addEventListener(event, listener) { refresh = listener; }};
      return panels[id.slice(6)] ?? null;
    }, querySelectorAll() { return []; }, addEventListener() {}};
  const context = createUiContext({document, globalThis: {}, setInterval() {}});
  vm.runInContext(app, context);
  for (const [name, method] of [["product", "refreshSnapshot"],
    ["adapter", "refreshAdapterSnapshot"], ["thread", "refreshThreadSnapshot"],
    ["decision", "refreshDecisionSnapshot"], ["evolution", "refreshEvolutionSnapshot"],
    ["signal", "refreshEvolutionSignals"]]) context[method] = () => {calls.push(name);};
  context.initialiseDashboard();
  assert.equal(typeof refresh, "function");
  const expectedCalls = {overview: ["product", "adapter"], adapters: ["product", "adapter"],
    threads: ["product", "adapter", "thread"], decisions: ["product", "decision"],
    evolution: ["product", "adapter", "thread", "evolution", "signal"],
    diagnostics: ["product", "adapter", "thread", "decision", "evolution", "signal"],
    appearance: ["product"]};
  for (const name of expected) {
    for (const panel of Object.values(panels)) panel.hidden = true;
    panels[name].hidden = false;
    calls.length = 0;
    refresh();
    assert.deepEqual(calls, expectedCalls[name], name);
  }
});

test("Overview indexes other source postures without turning them into product or adapter health", () => {
  const elements = new Map(["overview-thread-posture", "overview-thread-detail",
    "overview-decision-posture", "overview-decision-detail", "overview-summary"]
    .map(id => [id, {textContent: id === "overview-summary" ? "Independent product and adapter summary" : ""}]));
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { return elements.get(id) ?? null; }};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  const observedAt = Date.now();
  context.setSourceDiagnostic("thread", "Attention", observedAt);
  context.setSourceDiagnostic("decision", "Unavailable", observedAt);
  assert.equal(elements.get("overview-thread-posture").textContent, "Attention");
  assert.match(elements.get("overview-thread-detail").textContent, /^Observed at /);
  assert.equal(elements.get("overview-decision-posture").textContent, "Unavailable");
  assert.match(elements.get("overview-decision-detail").textContent, /^Last observed at /);
  assert.equal(elements.get("overview-summary").textContent, "Independent product and adapter summary");
  context.setSourceDiagnostic("thread", "Stale", observedAt);
  assert.match(elements.get("overview-thread-detail").textContent, /^Last observed at /);
});

test('read diagnostics explain exact source reasons, retain a labelled previous attempt while reading, and clear after success', () => {
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: 'test'}}, activeElement: null,
    getElementById(id) {if (!nodes.has(id)) nodes.set(id, {textContent: '', hidden: true,
      contains() {return document.activeElement?.id === `${id}-summary`;},
      focus() {document.activeElement = this;}}); return nodes.get(id);}};
  const context = createUiContext({document, globalThis: {}}); vm.runInContext(app, context);
  for (const [source, code] of [['product', 'product.observation-stale'], ['adapter', 'adapter.runtime-missing'],
    ['thread', 'thread.observation-source-changed'], ['decision', 'decision.observation-incompatible'],
    ['evolution', 'evolution.root-invalid'], ['evolution-signal', 'evolution.signals-unavailable']]) {
    context.setSourceDiagnostic(source, 'Unavailable', null, new Error(code));
    assert.equal(nodes.get(`diagnostic-${source}-read-code`).textContent, code);
    assert.equal(nodes.get(`diagnostic-${source}-read-reason`).hidden, false);
    assert.match(nodes.get(`diagnostic-${source}-detail`).textContent, /No .*permission|No .*repair|Refresh view|runtime|root|source|reading/i);
    context.setSourceDiagnostic(source, 'Reading', null);
    assert.equal(nodes.get(`diagnostic-${source}-read-code`).textContent, code);
    assert.match(nodes.get(`diagnostic-${source}-read-scope`).textContent, /Last attempt.*pending/);
    document.activeElement = {id: `diagnostic-${source}-read-reason-summary`};
    context.setSourceDiagnostic(source, source === 'product' ? 'Diagnostic passed' : 'Observed', Date.now());
    assert.equal(nodes.get(`diagnostic-${source}-read-reason`).hidden, true);
    assert.equal(nodes.get(`diagnostic-${source}-read-code`).textContent, 'No current read-boundary failure.');
    assert.equal(document.activeElement, nodes.get(source === 'product' ? 'diagnostic-product-issue' : `diagnostic-${source}-issue`));
  }
});

test('read reason catalog is closed, source-owned and never echoes unknown paths, tokens or payloads', () => {
  const context = createUiContext({document: {documentElement: {dataset: {page: 'test'}}, getElementById() {return null;}}, globalThis: {}});
  vm.runInContext(app, context);
  for (const error of ['adapter.unavailable token=secret', '/private/home/state denied',
    'thread.unavailable', 'Error: adapter.future-unknown', {message: 'adapter.unavailable'},
    'Error: adapter.observation-incompatible\nprivate prompt', 'adapter.unavailable:secret']) {
    assert.equal(context.classifiedReadFailure('adapter', error)?.code ?? null, null);
  }
  assert.equal(context.classifiedReadFailure('evolution', 'evolution.signals-unavailable'), null);
  assert.equal(context.classifiedReadFailure('evolution-signal', 'evolution.root-invalid'), null);
  assert.equal(context.classifiedReadFailure('thread', new Error('companion.read-still-pending')).code,
    'companion.read-still-pending');
  assert.equal(context.classifiedReadFailure('future-source', 'companion.read-timed-out'), null);
  assert.match(context.appearanceFailureMessage('skin', 'secret private path'), /saved choice/);
  assert.match(context.appearanceFailureMessage('placement', 'secret private path'), /saved placement/);
  assert.doesNotMatch(context.appearanceFailureMessage('skin'), /unchanged|could not be saved/);
  assert.doesNotMatch(context.appearanceFailureMessage('placement'), /unchanged|could not be saved/);
  assert.doesNotMatch(context.appearanceFailureMessage('skin', 'secret private path'), /secret|private path/);
  assert.doesNotMatch(app, /Skin preference could not be saved: \$\{error\}|Floating mark could not be placed: \$\{error\}|const detail = error instanceof Error \? error.message/);
});

test("Adapters does not promote startup restrictions into host-effect coverage", () => {
  assert.match(html, /Host effect coverage: <strong>unverified<\/strong>/);
  assert.match(html, /ARE decision MCP connection: <strong>not observed by Companion<\/strong>/);
  assert.match(html, /relay preflight above is a separate gateway hook check/);
  assert.match(html, /id="adapter-host-method-policy"/);
  assert.match(app, /Other known requests are deliberately ungoverned/);
  assert.match(html, /restricted Codex startup profile is not reported by this gateway observation/);
  assert.match(html, /id="adapter-guarded-plan-input-state"/);
  assert.match(html, /id="adapter-windows-backend-sandbox-state"/);
  assert.match(app, /Every currently attached backend passed a model-free sandbox probe in its own process/);
  assert.match(app, /Windows hosted commands remain disabled until the host can bound buffered output/);
  assert.match(app, /this does not establish control of this desktop task/);
});

test("additional adapter inventory keeps independent rows and withdraws incompatible claims", async () => {
  const list = {children: [], replaceChildren() { this.children = []; },
    append(child) { this.children.push(child); }};
  const section = {hidden: true};
  const summary = {textContent: ""};
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { return ({"adapter-inventory": section,
      "adapter-inventory-list": list, "adapter-inventory-summary": summary})[id] ?? null; },
    createElement() { return {textContent: "", className: "", children: [],
      append(...children) {this.children.push(...children);}}; }};
  let response = [{slot: 1, source: "dsh-web-host-process",
    backendAdapterId: "deepseek-harness-web/are-v1", gatewayStatus: "running",
    backendStatus: "running", selectedPathStatus: "not-observed",
    observedAtUnixMs: Date.now(), reasonCode: null},
  {slot: 2, source: null, backendAdapterId: null, gatewayStatus: "unavailable",
    backendStatus: "not-observed", selectedPathStatus: "not-observed",
    observedAtUnixMs: null, reasonCode: "adapter.unavailable"}];
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke: async () => response}}}});
  vm.runInContext(app, context);
  await context.refreshAdapterInventory();
  assert.equal(section.hidden, false);
  assert.match(summary.textContent, /^1 of 2/);
  assert.equal(list.children.length, 2);
  assert.equal(list.children[0].children[0].textContent, "deepseek-harness-web/are-v1");
  assert.equal(list.children[1].children[1].textContent, "unavailable");
  response = [{...response[0], selectedPathStatus: "ready"}];
  await context.refreshAdapterInventory();
  assert.equal(list.children.length, 0);
  assert.match(summary.textContent, /unavailable/);
});

function additionalAdapterClockFixture() {
  let now = 1_800_000_000_000;
  const list = {children: [], replaceChildren() {this.children = [];}, append(row) {this.children.push(row);}};
  const section = {hidden: true};
  const summary = {textContent: ""};
  const document = {documentElement: {dataset: {page: "test"}}, getElementById(id) {
    return ({"adapter-inventory": section, "adapter-inventory-list": list,
      "adapter-inventory-summary": summary})[id] ?? null;
  }, createElement() {return {textContent: "", children: [], append(...rows) {this.children.push(...rows);}};}};
  let entries = [];
  const context = createUiContext({document, Date: class extends Date {static now() {return now;}},
    globalThis: {__TAURI__: {core: {invoke: async () => entries}}}});
  vm.runInContext(app, context);
  const row = (slot = 1, age = 0) => ({slot, source: "gateway-in-process", backendAdapterId: "codex/fixture",
    gatewayStatus: "running", backendStatus: "ready", selectedPathStatus: "ready",
    observedAtUnixMs: now - age, reasonCode: null});
  return {context, list, section, summary, row, setEntries(value) {entries = value;},
    advance(ms) {now += ms;}, expire() {context.expireOtherObservations();}};
}

test("additional adapter running claims expire independently and recover only on a fresh read", async () => {
  const f = additionalAdapterClockFixture();
  f.setEntries([f.row()]);
  await f.context.refreshAdapterInventory();
  assert.match(f.summary.textContent, /^1 of 1/);
  f.advance(10_000); f.expire();
  assert.equal(f.list.children.length, 1, "The exact freshness boundary is inclusive.");
  f.advance(1); f.expire();
  assert.equal(f.list.children.length, 0, "Expired rows cannot continue claiming running or ready.");
  assert.equal(f.section.hidden, false);
  assert.match(f.summary.textContent, /stale.*no current.*claimed/i);
  f.setEntries([f.row()]);
  await f.context.refreshAdapterInventory();
  assert.equal(f.list.children.length, 1);
  assert.match(f.summary.textContent, /^1 of 1/);
});

test("additional inventory expires at its oldest source, not the primary or newest row", async () => {
  const f = additionalAdapterClockFixture();
  f.setEntries([f.row(1, 4000), f.row(2)]);
  await f.context.refreshAdapterInventory();
  assert.equal(f.list.children.length, 2);
  f.advance(6001); f.expire();
  assert.equal(f.list.children.length, 0, "A newer independent source cannot prolong an older running claim.");
  assert.match(f.summary.textContent, /stale/i);
});

test("all-unavailable inventory expires too and empty configuration does not leave stale claims", async () => {
  const f = additionalAdapterClockFixture();
  f.setEntries([{slot: 1, source: null, backendAdapterId: null, gatewayStatus: "unavailable",
    backendStatus: "not-observed", selectedPathStatus: "not-observed", observedAtUnixMs: null,
    reasonCode: "adapter.unavailable"}]);
  await f.context.refreshAdapterInventory();
  assert.match(f.summary.textContent, /^0 of 1/);
  f.advance(10_001); f.expire();
  assert.equal(f.list.children.length, 0);
  assert.match(f.summary.textContent, /stale/i);
  f.setEntries([]); await f.context.refreshAdapterInventory();
  assert.equal(f.section.hidden, true);
  f.advance(10_001); f.expire();
  assert.equal(f.section.hidden, true, "No configured sources should not resurrect a stale panel.");
});

test("Threads keeps gateway Reasoning State separate from hosted-client Rejoin eligibility", () => {
  const section = html.split('<section id="panel-threads"')[1]?.split('<section id="panel-decisions"')[0];
  assert.ok(section);
  assert.match(section, /id="thread-rejoin-scope"[^>]*>Gateway Reasoning State shows backend threads, not control of this chat\. Hosted-client Rejoin is separate and read-only/);
  assert.match(section, /it cannot authorize Send or prove control of this desktop chat/);
  assert.match(section, /id="thread-rejoin-status"/);
  assert.ok(section.indexOf('id="thread-rejoin-scope"') < section.indexOf('id="thread-recovery-details"'));
  assert.ok(section.indexOf('id="thread-scope-details"') > section.indexOf('id="thread-live"'));
});

test("sidebar adapter cue starts neutral and accents only a ready path", () => {
  assert.match(html, /id="sidebar-adapter" data-adapter-posture="unknown"/);
  assert.match(html, /id="sidebar-adapter-label">Adapter not checked/);
  assert.match(css, /\.sidebar-foot \.fine-dot\{background:var\(--muted\);box-shadow:none\}/);
  assert.match(css, /\.sidebar-foot\[data-adapter-posture="ready"\] \.fine-dot\{background:var\(--accent\)/);
  const footer = {dataset: {adapterPosture: "unknown"}};
  const label = {textContent: "Adapter not checked"};
  const document = {documentElement: {dataset: {page: "test"}}, getElementById(id) {
    return id === "sidebar-adapter" ? footer : id === "sidebar-adapter-label" ? label : null;
  }};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  for (const [posture, text] of [["reading", "Checking adapter"],
    ["ready", "Adapter path ready"], ["stale", "Adapter stale"],
    ["not-configured", "Adapter not configured"]]) {
    context.setSidebarAdapterPosture(posture, text);
    assert.equal(footer.dataset.adapterPosture, posture);
    assert.equal(label.textContent, text);
  }
});

test("idle orb loads only its bounded assets and retains drag, open, and skin behavior", async () => {
  assert.match(orbHtml, /href="orb\.css"/);
  assert.match(orbHtml, /src="orb\.js"/);
  assert.doesNotMatch(orbHtml, /(?:app\.js|app\.css)/);
  assert.ok(Buffer.byteLength(orbApp) < 5_000);
  assert.ok(Buffer.byteLength(orbCss) < 5_000);
  assert.match(orbCss, /prefers-reduced-motion:reduce/);
  const handlers = new Map();
  const windowHandlers = new Map();
  const calls = [];
  const memoryTargets = [];
  const orb = {dataset: {}, addEventListener(name, handler) { handlers.set(name, handler); }};
  let skinChanged;
  const document = {
    documentElement: {dataset: {skin: "verdant"}},
    getElementById(id) { return id === "orb" ? orb : null; },
  };
  const context = createUiContext({document, globalThis: {addEventListener(name, handler) { windowHandlers.set(name, handler); }, requestAnimationFrame: callback => setImmediate(callback), __TAURI__: {
    core: {async invoke(command, args) {
      calls.push(command);
      if (command === "set_orb_memory_target") memoryTargets.push(args.target);
      return command === "get_preferences" ? {skin: "cobalt"} : null;
    }},
    event: {async listen(name, handler) {
      assert.equal(name, "are-skin-changed");
      skinChanged = handler;
    }},
  }}});
  vm.runInContext(orbApp, context);
  assert.equal(orb.dataset.ready, "true");
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(memoryTargets, ["low"]);
  assert.ok(windowHandlers.has("blur"));
  assert.equal(document.documentElement.dataset.skin, "cobalt");
  assert.equal(calls.filter(command => command === "restore_orb_placement").length, 1);
  assert.ok(calls.indexOf("get_preferences") < calls.indexOf("restore_orb_placement"));
  skinChanged({payload: {skin: "ember"}});
  assert.equal(document.documentElement.dataset.skin, "ember");
  skinChanged({payload: {skin: "unknown"}});
  assert.equal(document.documentElement.dataset.skin, "ember");
  handlers.get("click")({detail: 0});
  assert.ok(calls.includes("open_dashboard"));
  handlers.get("pointerenter")();
  handlers.get("pointerleave")();
  windowHandlers.get("blur")();
  handlers.get("pointerdown")({button: 0, screenX: 1, screenY: 1});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(memoryTargets, ["low", "normal", "low", "low", "normal"]);
  handlers.get("pointermove")({buttons: 1, screenX: 10, screenY: 1});
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(calls.includes("start_orb_drag"));
  const opens = calls.filter(command => command === "open_dashboard").length;
  handlers.get("click")({detail: 1});
  assert.equal(calls.filter(command => command === "open_dashboard").length, opens);
  handlers.get("pointerdown")({button: 0, screenX: 1, screenY: 1});
  handlers.get("pointermove")({buttons: 1, screenX: 10, screenY: 1});
  handlers.get("pointerup")();
  handlers.get("click")({detail: 0});
  assert.equal(calls.filter(command => command === "open_dashboard").length, opens + 1);
  assert.match(orbCss, /button:focus-visible\{outline:3px solid var\(--accent\);outline-offset:2px\}/);
  assert.doesNotMatch(app, /initialiseOrb/);
});

test("live Companion appearance changes win over a delayed startup preference read", async () => {
  let resolveOrbPreferences;
  let orbSkinChanged;
  const orbDocument = {documentElement: {dataset: {skin: "verdant"}}, getElementById: () => null};
  vm.runInContext(orbApp, createUiContext({document: orbDocument, globalThis: {
    requestAnimationFrame: callback => setImmediate(callback),
    __TAURI__: {core: {invoke(command) {
      if (command === "get_preferences") return new Promise(resolve => { resolveOrbPreferences = resolve; });
      return Promise.resolve(null);
    }}, event: {async listen(name, handler) { if (name === "are-skin-changed") orbSkinChanged = handler; }}},
  }}));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof orbSkinChanged, "function");
  assert.equal(typeof resolveOrbPreferences, "function");
  orbSkinChanged({payload: {skin: "ember"}});
  resolveOrbPreferences({skin: "cobalt"});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(orbDocument.documentElement.dataset.skin, "ember");

  let resolveDashboardPreferences;
  const listeners = new Map();
  const skins = ["verdant", "cobalt", "ember"].map(skinChoice => ({dataset: {skinChoice},
    setAttribute(name, value) { if (name === "aria-pressed") this.pressed = value; }}));
  const placements = ["center", "top-right"].map(orbPlacement => ({dataset: {orbPlacement},
    setAttribute(name, value) { if (name === "aria-pressed") this.pressed = value; }}));
  const dashboardDocument = {documentElement: {dataset: {page: "test", skin: "verdant"}},
    querySelectorAll(selector) { return selector === "[data-skin-choice]" ? skins : placements; }};
  vm.runInContext(app, createUiContext({document: dashboardDocument, globalThis: {__TAURI__: {
    core: {invoke(command) {
      if (command === "get_preferences") return new Promise(resolve => { resolveDashboardPreferences = resolve; });
      return Promise.resolve(null);
    }}, event: {async listen(name, handler) { listeners.set(name, handler); }},
  }}}));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof resolveDashboardPreferences, "function");
  listeners.get("are-skin-changed")({payload: {skin: "ember"}});
  listeners.get("are-placement-changed")({payload: {orbPlacement: "top-right"}});
  resolveDashboardPreferences({skin: "cobalt", orbPlacement: "center"});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(dashboardDocument.documentElement.dataset.skin, "ember");
  assert.equal(skins.find(choice => choice.dataset.skinChoice === "ember").pressed, "true");
  assert.equal(placements.find(choice => choice.dataset.orbPlacement === "top-right").pressed, "true");
  assert.equal(placements.find(choice => choice.dataset.orbPlacement === "center").pressed, "false");
});

test("dashboard contains exactly the seven parent-plan destinations", () => {
  const navigation = [...html.matchAll(/class="nav-item(?: active)?"[^>]*data-panel="([^"]+)"/g)].map((match) => match[1]);
  const panels = [...html.matchAll(/<section id="panel-([^"]+)" class="panel" aria-labelledby="([^"]+)"/g)];
  assert.deepEqual(navigation, expected);
  assert.deepEqual(panels.map((match) => match[1]), expected);
  for (const [, panel, heading] of panels) assert.match(html, new RegExp(`<h1 id="${heading}"`), `${panel} has a named heading`);
});

test("opening an off-screen narrow section reveals its active nav item without moving focus", () => {
  const strip = {scrollWidth: 700, clientWidth: 300, scrollLeft: 0,
    getBoundingClientRect: () => ({left: 0, right: 300})};
  const attributes = new Map();
  const nav = expected.map((name, index) => ({
    dataset: {panel: name}, parentElement: strip,
    classList: {toggle() {}},
    setAttribute(key, value) { attributes.set(name, [key, value]); },
    removeAttribute(key) { if (key === "aria-current") attributes.delete(name); },
    getBoundingClientRect: () => index === 6 ? {left: 620, right: 700} : {left: index * 95, right: index * 95 + 80},
  }));
  const heading = {focusCount: 0, focus() { this.focusCount++; }};
  const panels = expected.map(name => ({id: `panel-${name}`, hidden: name !== "overview",
    querySelector: () => heading}));
  const scrolls = [];
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { return panels.find(panel => panel.id === id) ?? null; },
    querySelectorAll(selector) { return selector === ".panel" ? panels : selector === ".nav-item" ? nav : []; }};
  const context = createUiContext({document, window: {scrollTo(...args) { scrolls.push(args); }}, globalThis: {}});
  vm.runInContext(app, context);
  context.showPanel("appearance");
  assert.equal(strip.scrollLeft, 408);
  assert.deepEqual(attributes.get("appearance"), ["aria-current", "page"]);
  assert.equal(panels.at(-1).hidden, false);
  assert.equal(heading.focusCount, 1);
  assert.deepEqual(scrolls, [[0, 0]]);

  strip.scrollLeft = 400;
  nav.at(-1).getBoundingClientRect = () => ({left: -30, right: 50});
  context.keepActiveNavVisible(nav.at(-1));
  assert.equal(strip.scrollLeft, 362);
  strip.scrollWidth = strip.clientWidth;
  context.keepActiveNavVisible(nav.at(-1));
  assert.equal(strip.scrollLeft, 362, "wide navigation should not be repositioned");
});

test("narrow navigation exposes bounded scroll controls without hiding section labels", () => {
  assert.match(html, /id="nav-scroll-prev"[^>]*aria-label="Previous sections"/);
  assert.match(html, /id="nav-scroll-next"[^>]*aria-label="Next sections"/);
  assert.match(css, /\.nav-list\{display:flex;gap:6px;overflow-x:auto;padding:2px 0;scrollbar-width:none\}/);
  assert.match(css, /\.nav-list::-webkit-scrollbar\{display:none\}/);
  const strip = {scrollWidth: 700, clientWidth: 300, scrollLeft: 0};
  const previous = {hidden: true, disabled: true};
  const next = {hidden: true, disabled: true};
  const document = {activeElement: null, documentElement: {dataset: {page: "test"}},
    querySelector(selector) { return selector === ".nav-list" ? strip : null; },
    getElementById(id) { return id === "nav-scroll-prev" ? previous : id === "nav-scroll-next" ? next : null; }};
  previous.focus = () => { document.activeElement = previous; };
  next.focus = () => { document.activeElement = next; };
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  context.updateNavScrollControls();
  assert.deepEqual([previous.hidden, previous.disabled, next.hidden, next.disabled], [false, true, false, false]);
  strip.scrollLeft = 200;
  context.updateNavScrollControls();
  assert.deepEqual([previous.disabled, next.disabled], [false, false]);
  strip.scrollLeft = 400;
  document.activeElement = next;
  context.updateNavScrollControls();
  assert.deepEqual([previous.disabled, next.disabled], [false, true]);
  assert.equal(document.activeElement, previous, "focus moves to the available reverse control at the end");
  strip.scrollLeft = 0;
  context.updateNavScrollControls();
  assert.equal(document.activeElement, next, "focus moves to the available forward control at the start");
  strip.scrollWidth = 300;
  strip.scrollLeft = 0;
  context.updateNavScrollControls();
  assert.deepEqual([previous.hidden, next.hidden], [true, true]);
});

test("unconnected features disclose their observation boundary", () => {
  for (const panel of ["adapters", "threads", "decisions", "evolution"]) {
    const section = html.match(new RegExp(`<section id="panel-${panel}"[\\s\\S]*?<\\/section>`))?.[0];
    assert.ok(section, `${panel} section exists`);
    assert.match(section, /class="observation-header"/);
    assert.match(section, /Source:/);
    assert.match(section, /Not observed|Not projected|Not configured/);
  }
  assert.match(html, /DESKTOP PROTOTYPE/);
  assert.doesNotMatch(html, /LINUX PROTOTYPE/);
});

test("Evolution panel separates candidate definitions from verified ledger records", () => {
  const section = html.match(/<section id="panel-evolution"[\s\S]*?<\/section>/)?.[0];
  assert.ok(section);
  assert.match(section, /CANDIDATE DEFINITIONS/);
  assert.match(section, /OBSERVED CYCLES/);
  assert.match(section, /DURABLE COMMITS/);
  assert.match(section, /id="evolution-index-line"/);
  assert.match(section, /<details id="evolution-index-line"[^>]*hidden><summary aria-live="polite">Index ·/);
  assert.match(section, /id="evolution-index-detail"/);
  assert.match(section, /COORDINATION · VERIFIED LEDGER/);
  assert.match(section, /leased item is a durable claim, not evidence that its worker is running now/);
  assert.match(section, /id="evolution-disposition-claim-limit"/);
  assert.match(section, /derived disposition summarizes recorded events; it does not establish current execution/);
  assert.match(section, /cannot activate a cycle/);
  assert.match(css, /\[hidden\]\{display:none!important\}/);
});

test("Evolution highlights recorded phase posture without claiming worker liveness", () => {
  const parent = {children: [], replaceChildren() {this.children = [];}, append(child) {this.children.push(child);}};
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) {return id === "evolution-coordination" ? parent : null;},
    createElement() {return {children: [], textContent: "", append(...children) {this.children.push(...children);}};}};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  const counts = {planned: 0, ready: 0, leased: 0, completed: 0, blocked: 0};
  const posture = changes => vm.runInContext(`evolutionPhasePosture(${JSON.stringify({...counts, ...changes})})`, context);
  assert.deepEqual([...posture({blocked: 1, ready: 1})], ["blocked", "Blocked work recorded"]);
  assert.deepEqual([...posture({ready: 1, leased: 1})], ["ready", "Ready work recorded"]);
  assert.deepEqual([...posture({leased: 1})], ["leased", "Lease recorded; worker status unknown"]);
  assert.deepEqual([...posture({planned: 1})], ["planned", "Planned work recorded"]);
  assert.deepEqual([...posture({completed: 1})], ["completed", "Recorded work completed"]);
  assert.deepEqual([...posture({})], ["empty", "No work items recorded"]);
  context.paintEvolutionRows("evolution-coordination", [
    ["Phases", "1 admitted phase in the verified ledger"],
    ["Phase 1 · construction", "Blocked 1 · 2 recorded events · Blocked work recorded", "blocked"],
  ]);
  assert.equal(parent.children[0].className, "evolution-row");
  assert.equal(parent.children[1].className, "evolution-row evolution-phase-row phase-blocked");
  assert.match(parent.children[1].children[1].textContent, /Blocked work recorded/);
  assert.match(css, /\.evolution-phase-row\.phase-blocked\{border-left-color:#e8836c\}/);
  assert.match(css, /#evolution-history-note:not\(\[hidden\]\)~\.adapter-capabilities \.evolution-phase-row\{border-left-color:var\(--muted\);background:transparent\}/);
  assert.match(html, /A leased item is a durable claim, not evidence that its worker is running now/);
});

test("Evolution explains known definitions while retaining source-owned status and an unknown-kind boundary", () => {
  const parent = {children: [], replaceChildren() { this.children = []; }, append(child) { this.children.push(child); }};
  const element = () => ({children: [], textContent: "", append(...children) { this.children.push(...children); }});
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { return id === "evolution-definitions" ? parent : null; }, createElement: element};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  context.paintEvolutionDefinitions([
    {cycleKind: "engine-improvement", definitionRef: "engine-improvement/v1",
      admissionStatus: "candidate", admitted: false, enabled: false},
    {cycleKind: "future-kind", definitionRef: "future-kind/v2",
      admissionStatus: "admitted", admitted: true, enabled: true},
    {cycleKind: "constructor", definitionRef: "constructor/v1",
      admissionStatus: "candidate", admitted: false, enabled: false},
  ]);
  assert.equal(parent.children.length, 3);
  assert.equal(parent.children[0].children[0].textContent, "Engine improvement");
  assert.equal(parent.children[0].children[1].textContent, "Registry status: candidate · Admission no · Enabled no");
  assert.match(parent.children[0].children[2].textContent, /compare technique variants/);
  assert.equal(parent.children[0].children[3].textContent, "Registry ref: engine-improvement/v1");
  assert.equal(parent.children[1].children[1].textContent, "Registry status: admitted · Admission yes · Enabled yes");
  assert.match(parent.children[1].children[2].textContent, /not described in this Companion version/);
  assert.match(parent.children[2].children[2].textContent, /not described in this Companion version/);
  assert.match(html, /Candidate designs, not running jobs/);
  assert.match(html, /Descriptions do not grant admission or enablement/);
});

test("registry-only Evolution prioritizes definitions over unavailable ledger metrics", () => {
  const metrics = {hidden: false};
  const summary = {hidden: true, textContent: ""};
  const evidenceLine = {hidden: false};
  const document = {documentElement: {dataset: {page: "test"}}, getElementById(id) {
    return id === "evolution-evidence-metrics" ? metrics
      : id === "evolution-registry-summary" ? summary
        : id === "evolution-evidence-line" ? evidenceLine : null;
  }};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  context.setEvolutionSummaryMode(false, true, 5);
  assert.equal(metrics.hidden, true);
  assert.equal(summary.hidden, false);
  assert.equal(evidenceLine.hidden, true);
  assert.match(summary.textContent, /^5 registry definitions · No runtime root configured/);
  assert.match(summary.textContent, /Cycle and commit counts are not available/);
  context.setEvolutionSummaryMode(false, false, 5);
  assert.equal(evidenceLine.hidden, false);
  assert.match(summary.textContent, /No verified ledger evidence/);
  context.setEvolutionSummaryMode(true, false, 5);
  assert.equal(metrics.hidden, false);
  assert.equal(summary.hidden, true);
  assert.equal(evidenceLine.hidden, false);
  assert.match(html, /id="evolution-evidence-metrics"/);
});

test("Evolution leads with verified cycles but leaves an unconfigured registry first", () => {
  const children = [];
  const panelChildren = [];
  let moves = 0;
  const parent = {children, insertBefore(item, before) {
    moves += 1;
    const oldIndex = children.indexOf(item);
    if (oldIndex >= 0) children.splice(oldIndex, 1);
    children.splice(children.indexOf(before), 0, item);
  }};
  const metrics = {parentElement: parent};
  const definitions = {parentElement: parent};
  const cycles = {parentElement: parent};
  const panel = {children: panelChildren, insertBefore(item, before) {
    moves += 1;
    const oldIndex = panelChildren.indexOf(item);
    if (oldIndex >= 0) panelChildren.splice(oldIndex, 1);
    panelChildren.splice(before === null ? panelChildren.length : panelChildren.indexOf(before), 0, item);
  }};
  const teaser = {contains: () => false};
  const empty = {};
  const live = {};
  const signals = {};
  children.push(metrics, definitions, cycles);
  panelChildren.push(teaser, empty, live, signals);
  const document = {documentElement: {dataset: {page: "test"}}, querySelector(selector) {
    return selector === "#panel-evolution .evolution-signal-teaser" ? teaser : null;
  }, getElementById(id) {
    return id === "evolution-definition-card" ? definitions
      : id === "evolution-cycle-card" ? cycles
        : id === "evolution-evidence-metrics" ? metrics
          : id === "panel-evolution" ? panel
            : id === "evolution-empty" ? empty
              : id === "evolution-live" ? live : null;
  }};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  context.prioritizeEvolutionEvidence(true);
  assert.deepEqual(children, [cycles, metrics, definitions]);
  assert.deepEqual(panelChildren, [empty, live, teaser, signals]);
  const placedMoves = moves;
  context.prioritizeEvolutionEvidence(true);
  assert.equal(moves, placedMoves, "a same-order refresh must not move and blur a focused card");
  context.prioritizeEvolutionEvidence(false);
  assert.deepEqual(children, [metrics, definitions, cycles]);
  assert.deepEqual(panelChildren, [teaser, empty, live, signals]);
  assert.match(app, /Recorded disposition: \$\{cycle\.derivedDisposition/);
  assert.match(app, /no worker liveness observed/);
});

test("Evolution retains a focused event disclosure only for the same verified cycle revision", () => {
  const nodes = new Map();
  const document = {activeElement: null, documentElement: {dataset: {page: "test"}},
    getElementById(id) {if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id);},
    createElement: () => node()};
  function node() {
    return {open: false, textContent: "", children: [],
      append(...children) {this.children.push(...children);},
      replaceChildren() {this.children = [];},
      setAttribute() {}, focus() {document.activeElement = this;}};
  }
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  const cycle = {cycleRef: "cycle:example", cycleDefinitionRef: "engine-improvement/v1",
    eventRevision: 3, derivedDisposition: "inconclusive", lastEventType: "comparison-recorded", eventCount: 1,
    recentEventTypes: ["comparison-recorded"], eventsTruncated: false};
  const paint = rows => context.paintEvolutionCycles(rows, true);
  paint([cycle]);
  let details = nodes.get("evolution-cycles").children[0];
  assert.match(details.children[0].children[1].textContent,
    /Latest verified event type: comparison-recorded/,
    "the closed cycle must answer what changed without implying a live worker");
  details.open = true;
  details.children[0].focus();
  paint([cycle]);
  details = nodes.get("evolution-cycles").children[0];
  assert.equal(details.open, true);
  assert.equal(document.activeElement, details.children[0]);

  paint([{...cycle, eventRevision: 4, lastEventType: "review-recorded", eventCount: 2,
    recentEventTypes: ["comparison-recorded", "review-recorded"]}]);
  details = nodes.get("evolution-cycles").children[0];
  assert.match(details.children[0].children[1].textContent, /Latest verified event type: review-recorded/);
  assert.equal(details.open, false, "new evidence must not inherit an earlier disclosure");
  assert.equal(document.activeElement, nodes.get("evolution-title"));

  details.open = true;
  details.children[0].focus();
  paint([]);
  assert.equal(document.activeElement, nodes.get("evolution-title"),
    "a removed cycle must not leave keyboard focus in a detached card");
});

test("Evolution gateway candidate inbox remains a separate observation, not a cycle control", () => {
  const section = html.match(/<section id="panel-evolution"[\s\S]*?<\/section>/)?.[0];
  assert.ok(section);
  for (const id of ["evolution-signal-status", "evolution-signal-count", "evolution-signal-list", "evolution-signal-truncation",
    "evolution-signal-teaser-status", "evolution-signal-teaser-count", "evolution-signal-jump", "evolution-signals-title"]) {
    assert.match(section, new RegExp(`id="${id}"`));
  }
  assert.ok(section.indexOf('id="evolution-signal-teaser-status"') < section.indexOf('id="evolution-live"'),
    "the separate inbox status must be visible before ledger detail");
  assert.match(section, /CANDIDATES ONLY/);
  assert.match(section, /not an admitted cycle, a deployed change/);
  assert.match(app, /get_evolution_signal_snapshot/);
  assert.match(app, /Separate checkpointed gateway inbox/);
  assert.doesNotMatch(section, /<button[^>]*>[^<]*(?:Run|Admit|Activate) cycle/i);
});

test("Evolution first-view candidate count is current only for a verified inbox", () => {
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, {textContent: ""}); return nodes.get(id); }};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  context.setEvolutionSignalTeaser("Verified candidate inbox", 2);
  assert.equal(nodes.get("evolution-signal-teaser-status").textContent, "Verified candidate inbox");
  assert.equal(nodes.get("evolution-signal-teaser-count").textContent, "2 recorded candidates");
  context.setEvolutionSignalTeaser("Stale");
  assert.equal(nodes.get("evolution-signal-teaser-status").textContent, "Stale");
  assert.equal(nodes.get("evolution-signal-teaser-count").textContent, "No current count");
});

test("Evolution candidate jump moves keyboard focus to the separate source", () => {
  let jump;
  const heading = {focused: false, scrolled: false,
    focus(options) { assert.equal(options.preventScroll, true); this.focused = true; },
    scrollIntoView(options) { assert.equal(options.block, "start"); this.scrolled = true; }};
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) {
      if (id === "evolution-signal-jump") return {addEventListener(event, listener) {
        assert.equal(event, "click"); jump = listener;
      }};
      if (id === "evolution-signals-title") return heading;
      return null;
    },
    querySelectorAll() { return []; }, addEventListener() {}};
  const context = createUiContext({document, globalThis: {}, setInterval() {}});
  vm.runInContext(app, context);
  context.refreshSnapshot = () => {};
  context.refreshAdapterSnapshot = () => {};
  context.initialiseDashboard();
  assert.equal(typeof jump, "function");
  jump();
  assert.equal(heading.focused, true);
  assert.equal(heading.scrolled, true);
});

test("Evolution first-view inbox reading withdraws its count after a failed refresh", async () => {
  const nodes = new Map();
  let failed = false;
  let malformed = false;
  const document = {documentElement: {dataset: {page: "test"}},
    createElement() { return {textContent: "", className: "", append() {}}; },
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, {hidden: false, textContent: "", replaceChildren() {}, append() {}});
      return nodes.get(id);
    }};
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke: async command => {
    if (command !== "get_evolution_signal_snapshot") throw new Error("not configured");
    if (failed) throw new Error("inbox unavailable");
    return {schemaVersion: "are.companion-evolution-signal-observation/v1",
      source: "gateway-candidate-inbox", evidenceStatus: "verified", authorityEffect: "none",
      observedAtUnixMs: Date.now(), candidateCount: malformed ? 3 : 2, candidatesTruncated: false, logDigest: "c".repeat(64),
      candidates: [{kind: "semantic-evaluation-blocked", recordDigest: "a".repeat(64)},
        {kind: "semantic-evaluation-blocked", recordDigest: "b".repeat(64)}]};
  }}}}});
  vm.runInContext(app, context);
  await context.refreshEvolutionSignals();
  assert.equal(nodes.get("evolution-signal-teaser-count").textContent, "2 recorded candidates");
  malformed = true;
  await context.refreshEvolutionSignals();
  assert.equal(nodes.get("evolution-signal-teaser-status").textContent, "Incompatible");
  assert.equal(nodes.get("evolution-signal-teaser-count").textContent, "No current count");
  assert.equal(nodes.get("evolution-signal-count").textContent, "—");
  malformed = false;
  await context.refreshEvolutionSignals();
  assert.equal(nodes.get("evolution-signal-teaser-count").textContent, "2 recorded candidates");
  failed = true;
  await context.refreshEvolutionSignals();
  assert.equal(nodes.get("evolution-signal-teaser-status").textContent, "Unavailable");
  assert.equal(nodes.get("evolution-signal-teaser-count").textContent, "No current count");
});

test("Evolution inbox renders distinct feedback transitions without inventing attribution or effectiveness", async () => {
  const nodes = new Map(), painted = [];
  const kinds = ['semantic-evaluation-blocked', ...['pending', 'applied', 'dismissed', 'superseded', 'retracted']
    .map(state => `interaction-feedback-${state}`)];
  let bad = false;
  const document = {documentElement: {dataset: {page: 'test'}},
    createElement() {return {append() {}};}, getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, {textContent: '', replaceChildren() {}, append() {}});
      return nodes.get(id);
    }};
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke: async () => ({
    schemaVersion: 'are.companion-evolution-signal-observation/v1', source: 'gateway-candidate-inbox',
    evidenceStatus: 'verified', authorityEffect: 'none', observedAtUnixMs: Date.now(), candidateCount: 6,
    candidatesTruncated: false, logDigest: 'c'.repeat(64), candidates: kinds.map((kind, index) => ({
      kind: bad && index === 1 ? 'interaction-feedback-attributed-failure' : kind,
      recordDigest: index.toString(16).padStart(64, '0')}))
  })}}}});
  vm.runInContext(app, context);
  context.paintEvolutionRows = (id, rows) => {if (id === 'evolution-signal-list') painted.push(rows);};
  await context.refreshEvolutionSignals();
  assert.equal(nodes.get('evolution-signal-status').textContent, 'Verified candidate inbox');
  assert.deepEqual(Array.from(painted.at(-1), row => row[0]), ['Semantic evaluation blocked',
    'Feedback pending review · attribution unresolved', 'Scoped feedback retained · not an effectiveness verdict',
    'Feedback dismissed', 'Feedback superseded', 'Feedback retracted']);
  bad = true; await context.refreshEvolutionSignals();
  assert.equal(nodes.get('evolution-signal-teaser-status').textContent, 'Incompatible');
  assert.equal(nodes.get('evolution-signal-teaser-count').textContent, 'No current count');
});

test('candidate projection display distinguishes owner-wide evidence, failure, disabled and stale', () => {
  const context = createUiContext({document: {documentElement: {dataset: {page: 'test'}}}, globalThis: {}});
  vm.runInContext(app, context);
  const current = {schema_version: 'are.learning-evolution-projection/v1', source: 'learning-owner',
    scope: 'owner-feedback-transitions', status: 'current', projected_count: 3, reason_codes: [], authority_effect: 'none'};
  assert.equal(context.compatibleLearningEvolutionProjection(current), true);
  assert.match(context.learningEvolutionProjectionLabel(current), /3 owner-wide feedback transitions.*not cycles/);
  assert.match(context.learningEvolutionProjectionLabel(null), /not reported/);
  assert.match(context.learningEvolutionProjectionLabel(current, true), /last seen only; no current count/);
  const unavailable = {...current, status: 'unavailable', projected_count: null,
    reason_codes: ['learning.feedback-evolution-sink-unavailable']};
  assert.match(context.learningEvolutionProjectionLabel(unavailable), /unavailable.*learning feedback remains separate/);
  assert.match(context.learningEvolutionProjectionLabel({...current, status: 'disabled', projected_count: null}), /disabled/);
  for (const changes of [{text: 'private'}, {scope: 'thread'}, {projected_count: -1}, {projected_count: 1_000_001},
    {status: 'unavailable'}, {status: 'current', reason_codes: ['private error']}]) {
    assert.equal(context.compatibleLearningEvolutionProjection({...current, ...changes}), false);
  }
});

test("Threads feedback summary preserves independent learning, pending and stale postures", () => {
  const nodes = new Map();
  const node = () => ({textContent: "", children: [], classList: {toggle() {}},
    append(...children) {this.children.push(...children);},
    replaceChildren() {this.children = [];}, setAttribute() {}});
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) {if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id);},
    createElement: tagName => ({...node(), tagName})};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  const valid = {schema_version: 'are.learning-feedback-observation/v1', source: 'learning-owner',
    binding_ref: 'a'.repeat(64), status: 'observed', mode: 'off', durability: 'append-only-file-fsync',
    state_digest: 'b'.repeat(64), checkpoint_digest: 'c'.repeat(64), pending_feedback_count: 2,
    retained_lesson_count: 1, disabled_lesson_count: 0, dispatched_application_count: 3,
    evaluated_application_count: 1, authority_effect: 'none', observation_digest: 'd'.repeat(64)};
  assert.equal(context.compatibleLearningFeedback(valid), true);
  assert.match(context.learningFeedbackLabel(valid), /2 pending review.*1 retained lessons.*policy off/);
  assert.equal(context.learningFeedbackLabel(valid, true), 'Feedback · last seen only; no current counts');
  assert.match(context.learningFeedbackLabel(null), /not reported/);
  const unavailable = {...valid, status: 'unavailable', mode: null, durability: null, state_digest: null,
    checkpoint_digest: null, pending_feedback_count: null, retained_lesson_count: null, disabled_lesson_count: null,
    dispatched_application_count: null, evaluated_application_count: null};
  assert.equal(context.compatibleLearningFeedback(unavailable), true);
  assert.match(context.learningFeedbackLabel(unavailable), /checkpoint unavailable.*no current counts/);
  assert.match(context.learningFeedbackLabel({...unavailable, status: 'disabled'}), /learning disabled/);
  context.feedback = valid;
  const paint = stale => vm.runInContext(`paintThreadRows([{threadRef: "backend-thread:" + "a".repeat(64),
    phase: "turn-active", latestFrontierDigest: null, learningFeedback: feedback}], Date.now(), ${stale})`, context);
  const evidenceText = () => threadEvidence(nodes.get("thread-list").children[0])
    .children.map(child => child.textContent).join(" ");
  paint(false);
  assert.match(evidenceText(), /2 pending review.*1 retained lessons.*policy off/);
  assert.match(evidenceText(), /3 dispatched applications.*1 evaluated applications/);
  assert.match(evidenceText(), /not improvement or Evolution cycle admission/);
  assert.equal(nodes.get("thread-list").children[0].children
    .some(child => /pending review/.test(child.textContent)), false,
  "Feedback belongs in the existing evidence disclosure, not another first-view control.");
  paint(true);
  assert.match(evidenceText(), /last seen only; no current counts/);
  assert.doesNotMatch(evidenceText(), /2 pending review|3 dispatched applications/);
  context.feedback = unavailable;
  paint(false);
  assert.match(evidenceText(), /checkpoint unavailable; no current counts/);
  assert.doesNotMatch(evidenceText(), /retained lessons|dispatched applications/);
  context.feedback = null;
  paint(false);
  assert.match(evidenceText(), /not reported by this source/);
  for (const invalid of [{...valid, prompt: 'private'}, {...valid, pending_feedback_count: -1},
    {...valid, evaluated_application_count: 4}, {...valid, disabled_lesson_count: 2},
    {...valid, status: 'disabled'}, {...valid, checkpoint_digest: null}, {...valid, mode: 'learn-everything'}]) {
    assert.equal(context.compatibleLearningFeedback(invalid), false);
  }
});

function evolutionFeedbackFixture() {
  const nodes = new Map();
  const calls = [];
  const navigations = [];
  const node = () => ({hidden: false, textContent: "", children: [], classList: {toggle() {}},
    append(...children) {this.children.push(...children);},
    replaceChildren() {this.children = [];}, addEventListener() {}, setAttribute() {},
    focus() {document.activeElement = this;}});
  const document = {documentElement: {dataset: {page: "test"}}, activeElement: null,
    getElementById(id) {if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id);},
    createElement: tagName => ({...node(), tagName})};
  const feedback = {schema_version: 'are.learning-feedback-observation/v1', source: 'learning-owner',
    binding_ref: 'a'.repeat(64), status: 'observed', mode: 'off', durability: 'append-only-file-fsync',
    state_digest: 'b'.repeat(64), checkpoint_digest: 'c'.repeat(64), pending_feedback_count: 2,
    retained_lesson_count: 1, disabled_lesson_count: 0, dispatched_application_count: 3,
    evaluated_application_count: 1, authority_effect: 'none', observation_digest: 'd'.repeat(64)};
  const unsupported = {...feedback, status: 'unavailable', mode: null, durability: null,
    state_digest: null, checkpoint_digest: null, pending_feedback_count: null, retained_lesson_count: null,
    disabled_lesson_count: null, dispatched_application_count: null, evaluated_application_count: null};
  const thread = i => ({threadRef: `backend-thread:${i.toString(16).padStart(64, '0')}`,
    consumerRef: `gateway-consumer:${'b'.repeat(64)}`, phase: 'turn-completed',
    latestFrontierDigest: 'c'.repeat(64), lastCompletionStatus: 'completed', learningFeedback: {...feedback}});
  let snapshot = {schemaVersion: 'are.companion-thread-observation/v1',
    scope: 'gateway-backend-threads-not-host-activation', authorityEffect: 'none',
    runtimeEpochId: 'epoch-feedback', observedAtUnixMs: Date.now(), threadCount: 1,
    pageOffset: 0, nextOffset: null, snapshotDigest: 'd'.repeat(64),
    ongoingThreadCount: 0, omittedOngoingThreadCount: 0, degradedSteerThreadCount: 0,
    unknownDispatchCount: 0, truncated: false, threads: [thread(1)]};
  let read = async () => structuredClone({...snapshot, observedAtUnixMs: Date.now()});
  const invoke = async (command, args) => {
    calls.push({command, args});
    if (command === 'get_thread_snapshot') return read();
    throw new Error('not-configured');
  };
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke}}}});
  vm.runInContext(app, context);
  context.showPanel = name => navigations.push(name);
  const refresh = (offset = 0, digest = null) => context.refreshThreadSnapshot(offset, digest, false);
  const rows = () => nodes.get('evolution-feedback-list').children;
  const text = row => [row.textContent, ...(row.children ?? []).map(text)].join(' ');
  return {nodes, calls, navigations, context, document, feedback, unsupported, thread, refresh, rows, text,
    get snapshot() {return snapshot;}, set snapshot(value) {snapshot = value;}, set read(value) {read = value;}};
}

test('Threads shows owner objective continuity independently and withdraws counts on stale or incompatible reads', async () => {
  const f = evolutionFeedbackFixture();
  const valid = {schema_version: 'are.objective-continuity-observation/v1', source: 'objective-owner',
    binding_ref: 'a'.repeat(64), status: 'observed', state_digest: 'b'.repeat(64), active_count: 1,
    suspended_count: 2, requirement_continuity_digest: 'c'.repeat(64), authority_effect: 'none',
    observation_digest: 'd'.repeat(64)};
  assert.equal(f.context.compatibleObjectiveContinuity(valid), true);
  const row = () => f.nodes.get('thread-list').children[0];
  const objectiveText = () => row().children.find(child => child.className === 'thread-objective-continuity').textContent;
  f.snapshot = {...f.snapshot, threads: [{...f.thread(1), objectiveContinuity: valid}]};
  await f.refresh();
  assert.match(objectiveText(), /1 active · 2 suspended.*not running turns or completed work/);
  assert.equal(row().children[1].textContent, 'Turn completed');
  assert.match(f.text(threadEvidence(row())), /Objective state[\s\S]*Requirement continuity/);
  for (const invalid of [{...valid, prompt: 'private'}, {...valid, active_count: 2},
    {...valid, suspended_count: 17}, {...valid, state_digest: null}, {...valid, status: 'turn-active'},
    {...valid, status: 'disabled'}]) {
    assert.equal(f.context.compatibleObjectiveContinuity(invalid), false);
  }
  f.snapshot = {...f.snapshot, threads: [{...f.thread(1), objectiveContinuity: {...valid, suspended_count: 17}}]};
  await f.refresh();
  assert.equal(f.nodes.get('thread-observation-status').textContent, 'Incompatible');
  assert.match(objectiveText(), /last seen only; no current counts/);
  assert.doesNotMatch(f.text(threadEvidence(row())), /Objective state|Requirement continuity/);
  const unsupported = {...valid, status: 'unavailable', state_digest: null, active_count: null,
    suspended_count: null, requirement_continuity_digest: null};
  for (const [value, label] of [[unsupported, /state unavailable/], [{...unsupported, status: 'disabled'}, /interpretation disabled/],
    [{...unsupported, status: 'no-records', active_count: 0, suspended_count: 0}, /no retained interpretation/],
    [null, /not reported/]]) {
    f.snapshot = {...f.snapshot, threads: [{...f.thread(1), objectiveContinuity: value}]};
    await f.refresh();
    assert.match(objectiveText(), label);
    assert.doesNotMatch(objectiveText(), /1 active|2 suspended/);
  }
  f.snapshot = {...f.snapshot, threads: [{...f.thread(1), objectiveContinuity: valid}]};
  await f.refresh();
  f.read = async () => {throw new Error('thread.unavailable');};
  await f.refresh();
  assert.match(objectiveText(), /last seen only; no current counts/);
});

test('retained-only Threads show checkpointed interpretation without promoting it to a model turn', async () => {
  const f = evolutionFeedbackFixture();
  const objective = {schema_version: 'are.objective-continuity-observation/v1', source: 'objective-owner',
    binding_ref: 'a'.repeat(64), status: 'observed', state_digest: 'b'.repeat(64), active_count: 1,
    suspended_count: 0, requirement_continuity_digest: null, authority_effect: 'none', observation_digest: 'c'.repeat(64)};
  const interpretation = {schema_version: 'are.objective-interpretation-observation/v1', source: 'objective-owner',
    binding_ref: objective.binding_ref, status: 'observed', state_digest: objective.state_digest,
    resolution_digest: 'd'.repeat(64), checkpoint_digest: 'e'.repeat(64), transition: 'new', authority_effect: 'none', observation_digest: 'f'.repeat(64)};
  const retained = {...f.thread(1), phase: 'retained-state', reasoningEpochDigest: null, checkpointDigest: null,
    latestFrontierDigest: null, latestFrontierEventSequence: null, lastCompletionStatus: null,
    objectiveContinuity: objective, objectiveInterpretation: interpretation, planContextDigest: null};
  f.snapshot = {...f.snapshot, threads: [retained]};
  await f.refresh();
  const row = () => f.nodes.get('thread-list').children[0];
  assert.equal(row().children[1].textContent, 'Retained ARE state · no model admission observed');
  assert.match(f.text(row()), /checkpointed owner state.*Separate from model admission/);
  assert.match(f.text(threadEvidence(row())), /No model reasoning epoch or admission checkpoint/);
  assert.match(f.text(threadEvidence(row())), /Interpretation checkpoint e{64}/);
  for (const patch of [{privatePrompt: 'secret'}, {state_digest: 'a'.repeat(64)}, {binding_ref: 'b'.repeat(64)},
    {transition: 'completed'}, {checkpoint_digest: null}]) {
    f.snapshot = {...f.snapshot, threads: [{...retained, objectiveInterpretation: {...interpretation, ...patch}}]};
    await f.refresh();
    assert.equal(f.nodes.get('thread-observation-status').textContent, 'Incompatible');
    assert.match(f.text(row()), /last seen only; no current checkpoint claim/);
    assert.doesNotMatch(f.text(threadEvidence(row())), /Interpretation checkpoint/);
  }
  f.snapshot = {...f.snapshot, threads: [{...retained, checkpointDigest: 'e'.repeat(64)}]};
  await f.refresh();
  assert.equal(f.nodes.get('thread-observation-status').textContent, 'Incompatible');
  f.snapshot = {...f.snapshot, threads: [{...retained, objectiveInterpretation: null, objectiveContinuity: null,
    planContextDigest: 'a'.repeat(64), planObligationCount: 35, planCompletedCount: 0, planOpenDecisionCount: 11}]};
  await f.refresh();
  assert.equal(f.nodes.get('thread-observation-status').textContent, 'Observed');
  assert.match(f.text(row()), /0\/35 obligations complete.*source verification unavailable at read/);
  assert.match(f.text(row()), /Interpretation · not reported/);
});

test('Threads plan source states are bound, optional and withdrawn on incompatible or stale reads', async () => {
  const f = evolutionFeedbackFixture(), planDigest = 'a'.repeat(64);
  const sources = {schema_version: 'are.plan-source-observation/v1', source: 'plan-owner',
    plan_context_digest: planDigest, status: 'verified-at-read', source_count: 12,
    selection_digest: 'b'.repeat(64), authority_effect: 'none', observation_digest: 'c'.repeat(64)};
  const thread = {...f.thread(1), planContextDigest: planDigest, planObligationCount: 35,
    planCompletedCount: 0, planOpenDecisionCount: 11, planSources: sources};
  const row = () => f.nodes.get('thread-list').children[0];
  f.snapshot = {...f.snapshot, threads: [thread]};
  await f.refresh();
  assert.match(f.text(threadEvidence(row())), /verified at read · 12 exact selected files.*does not verify product completion or admit a model turn/);
  assert.match(f.text(threadEvidence(row())), /Plan source observation c{64}.*Pinned plan selection b{64}/s);
  assert.match(f.text(row()), /0\/35 obligations complete/);
  for (const patch of [{privatePath: '/private'}, {plan_context_digest: 'd'.repeat(64)},
    {status: 'completed'}, {source_count: 17}, {source_count: 0}, {selection_digest: null},
    {authority_effect: 'activated'}, {observation_digest: 'bad'}]) {
    assert.equal(f.context.compatiblePlanSources({...sources, ...patch}, planDigest), false);
    f.snapshot = {...f.snapshot, threads: [{...thread, planSources: {...sources, ...patch}}]};
    await f.refresh();
    assert.equal(f.nodes.get('thread-observation-status').textContent, 'Incompatible');
    assert.match(f.text(threadEvidence(row())), /Sources · last seen only; no current verification claim/);
    assert.doesNotMatch(f.text(threadEvidence(row())), /Plan source observation|Pinned plan selection|Sources · verified at read/);
  }
  for (const [value, label] of [[{...sources, status: 'unverified-at-read'}, /Sources · unverified at read/],
    [{...sources, status: 'not-reported', selection_digest: null}, /Sources · not reported/],
    [undefined, /Sources · not reported/]]) {
    f.snapshot = {...f.snapshot, threads: [{...thread, planSources: value}]};
    await f.refresh();
    assert.equal(f.nodes.get('thread-observation-status').textContent, 'Observed');
    assert.match(f.text(threadEvidence(row())), label);
    assert.match(f.text(row()), /0\/35 obligations complete/);
  }
  f.snapshot = {...f.snapshot, threads: [thread]};
  await f.refresh();
  f.read = async () => {throw new Error('thread.unavailable');};
  await f.refresh();
  assert.match(f.text(threadEvidence(row())), /Sources · last seen only; no current verification claim/);
  assert.doesNotMatch(f.text(threadEvidence(row())), /Plan source observation|Pinned plan selection/);
});

test('Evolution owner feedback uses the shared authenticated read and keeps cycle/inbox evidence independent', async () => {
  const f = evolutionFeedbackFixture();
  const modes = [f.feedback, {...f.unsupported, status: 'disabled'}, f.unsupported, null,
    {...f.feedback, status: 'no-records', state_digest: null, checkpoint_digest: null, durability: null,
      pending_feedback_count: 0, retained_lesson_count: 0, disabled_lesson_count: 0,
      dispatched_application_count: 0, evaluated_application_count: 0}];
  f.snapshot = {...f.snapshot, threadCount: modes.length,
    threads: modes.map((value, i) => ({...f.thread(i + 1), learningFeedback: value}))};
  f.document.getElementById('evolution-cycle-count').textContent = '7';
  f.document.getElementById('evolution-signal-count').textContent = '11';
  await f.refresh();
  assert.equal(f.nodes.get('evolution-feedback-status').textContent, 'Observed page');
  assert.match(f.nodes.get('evolution-feedback-page').textContent, /Threads 1–5 of 5.*only to this page, not a global total/);
  assert.equal(f.rows().length, 5);
  assert.match(f.text(f.rows()[0]), /2 pending review.*1 retained lessons.*policy off/);
  assert.match(f.text(f.rows()[0]), /3 dispatched applications.*1 evaluated applications.*not proof of improvement/);
  assert.match(f.text(f.rows()[0]), /epoch-feedback.*page snapshot.*gateway-consumer:.*backend-thread:.*owner binding.*checkpoint/);
  assert.match(f.text(f.rows()[1]), /learning disabled/);
  assert.doesNotMatch(f.text(f.rows()[1]), /2 pending review|retained lessons|0 disabled lessons/);
  assert.match(f.text(f.rows()[2]), /checkpoint unavailable; no current counts/);
  assert.match(f.text(f.rows()[3]), /not reported by this source/);
  assert.match(f.text(f.rows()[4]), /no owner records.*0 disabled lessons.*No checkpointed owner records/);
  assert.equal(f.nodes.get('evolution-cycle-count').textContent, '7');
  assert.equal(f.nodes.get('evolution-signal-count').textContent, '11');
  assert.deepEqual(f.calls.filter(call => call.command !== 'get_preferences').map(call => call.command), ['get_thread_snapshot']);
  assert.equal(f.rows()[0].children.at(-1).onclick(), true);
  assert.deepEqual(f.navigations, ['threads']);
  assert.equal(vm.runInContext('selectedThreadDetail.runtimeEpochId', f.context), 'epoch-feedback');
  assert.equal(vm.runInContext('pendingThreadFocus.runtimeEpochId', f.context), 'epoch-feedback');
  assert.equal(vm.runInContext('selectedThreadDetail.threadRef', f.context), f.snapshot.threads[0].threadRef);
});

test('Observe is explicit on Threads and Evolution even without records; historical counts do not imply current reuse', async () => {
  const f = evolutionFeedbackFixture();
  const observe = {...f.feedback, mode: 'observe'};
  assert.match(f.context.learningFeedbackLabel(observe), /policy observe.*records only.*lesson reuse paused/);
  assert.match(f.context.learningFeedbackLabel({...observe, mode: 'off'}), /policy off.*lesson reuse paused/);
  assert.match(f.context.learningFeedbackLabel({...observe, mode: 'apply-scoped'}), /reviewed scoped reuse allowed/);
  const empty = {...observe, status: 'no-records', durability: null, state_digest: null, checkpoint_digest: null,
    pending_feedback_count: 0, retained_lesson_count: 0, disabled_lesson_count: 0,
    dispatched_application_count: 0, evaluated_application_count: 0};
  assert.match(f.context.learningFeedbackLabel(empty), /no owner records.*policy observe.*records only/);
  assert.doesNotMatch(f.context.learningFeedbackLabel(observe, true), /policy observe|records only|2 pending/);
  f.snapshot.threads[0].learningFeedback = observe;
  await f.refresh();
  assert.match(f.text(f.rows()[0]), /policy observe.*records only.*lesson reuse paused/);
  assert.match(f.text(f.rows()[0]), /3 dispatched applications.*not proof of improvement/);
  f.context.dsh = {source: 'dsh-web-host-process', runtimeEpochId: 'independent-dsh-epoch',
    dshWebActivity: {status: 'observed', omittedAgentCount: 0,
      agents: [{threadRef: 'backend-thread:' + 'a'.repeat(64), learningFeedback: observe}]}};
  vm.runInContext('adapterObservationCurrent = true; lastAdapterObservationAt = Date.now(); paintDshOwnerReadSummaries(dsh, "Observed")', f.context);
  assert.match(f.nodes.get('evolution-dsh-feedback-list').textContent, /policy observe.*records only.*lesson reuse paused/);
  vm.runInContext('adapterObservationCurrent = false; paintDshOwnerReadSummaries(null, "Unavailable")', f.context);
  assert.doesNotMatch(f.nodes.get('evolution-dsh-feedback-list').textContent, /policy observe|2 pending/);
});

test('Evolution owner counts and links withdraw during a pending read; the shared owner read is single-flight', async () => {
  const f = evolutionFeedbackFixture();
  await f.refresh();
  const oldButton = f.rows()[0].children.at(-1);
  let resolve;
  f.read = () => new Promise(done => {resolve = done;});
  const pending = f.refresh();
  assert.equal(f.nodes.get('evolution-feedback-status').textContent, 'Reading');
  assert.equal(f.rows().length, 0);
  assert.equal(oldButton.onclick(), false);
  await f.refresh();
  assert.equal(f.calls.filter(call => call.command === 'get_thread_snapshot').length, 2);
  resolve(structuredClone({...f.snapshot, observedAtUnixMs: Date.now()}));
  await pending;
  assert.match(f.text(f.rows()[0]), /2 pending review/);
  assert.equal(f.navigations.length, 0);
});

test('Evolution feedback refuses private fields and unavailable reads without reusing earlier counters, then recovers', async () => {
  const f = evolutionFeedbackFixture();
  await f.refresh();
  f.snapshot.threads[0].learningFeedback.text = 'private correction';
  await f.refresh();
  assert.equal(f.nodes.get('evolution-feedback-status').textContent, 'Incompatible');
  assert.equal(f.rows().length, 0);
  assert.doesNotMatch(f.text(f.nodes.get('evolution-feedback-list')), /private correction|2 pending review/);
  delete f.snapshot.threads[0].learningFeedback.text;
  await f.refresh();
  assert.match(f.text(f.rows()[0]), /2 pending review/);
  f.read = async () => {throw new Error('owner unavailable');};
  await f.refresh();
  assert.equal(f.nodes.get('evolution-feedback-status').textContent, 'Unavailable');
  assert.equal(f.rows().length, 0);
  f.read = async () => structuredClone({...f.snapshot, observedAtUnixMs: Date.now()});
  await f.refresh();
  assert.equal(f.rows().length, 1);
});

test('Evolution owner feedback expires with Threads and rejects old epoch, page and consumer navigation bindings', async () => {
  const f = evolutionFeedbackFixture();
  await f.refresh();
  const oldButton = f.rows()[0].children.at(-1);
  const binding = {runtimeEpochId: f.snapshot.runtimeEpochId, snapshotDigest: f.snapshot.snapshotDigest,
    threadRef: f.snapshot.threads[0].threadRef, consumerRef: f.snapshot.threads[0].consumerRef};
  for (const bad of [{...binding, runtimeEpochId: 'another-epoch'}, {...binding, snapshotDigest: 'e'.repeat(64)},
    {...binding, consumerRef: `gateway-consumer:${'e'.repeat(64)}`},
    {...binding, threadRef: `backend-thread:${'e'.repeat(64)}`}]) {
    assert.equal(f.context.openEvolutionFeedbackThread(bad), false);
  }
  vm.runInContext('lastThreadObservationAt = Date.now() - 10001; expireThreadObservation()', f.context);
  assert.equal(f.nodes.get('evolution-feedback-status').textContent, 'Stale');
  assert.equal(f.rows().length, 0);
  assert.equal(oldButton.onclick(), false);
  assert.equal(f.navigations.length, 0);
  await f.refresh();
  assert.equal(f.rows().length, 1);
});

test('Evolution feedback scope follows a bounded thread page and clears on snapshot drift rather than merging pages', async () => {
  const f = evolutionFeedbackFixture();
  f.snapshot = {...f.snapshot, threadCount: 33, nextOffset: 32, truncated: true,
    threads: Array.from({length: 32}, (_, i) => f.thread(i + 1))};
  await f.refresh();
  assert.equal(f.rows().length, 32);
  assert.match(f.nodes.get('evolution-feedback-page').textContent, /Threads 1–32 of 33/);
  const oldButton = f.rows()[0].children.at(-1);
  f.snapshot = {...f.snapshot, pageOffset: 32, nextOffset: null, threads: [f.thread(33)]};
  await f.refresh(32, 'd'.repeat(64));
  assert.equal(f.rows().length, 1);
  assert.match(f.nodes.get('evolution-feedback-page').textContent, /Threads 33–33 of 33/);
  assert.equal(oldButton.onclick(), false);
  f.snapshot.snapshotDigest = 'e'.repeat(64);
  await f.refresh(32, 'd'.repeat(64));
  assert.equal(f.nodes.get('evolution-feedback-status').textContent, 'Incompatible');
  assert.equal(f.rows().length, 0);
});

test('Evolution feedback withdraws counts when the adapter epoch conflicts or the incoming source is already stale', async () => {
  const f = evolutionFeedbackFixture();
  await f.refresh();
  vm.runInContext('adapterObservationCurrent = true; lastAdapterObservationAt = Date.now(); lastAdapterRuntimeEpochId = "another-epoch"', f.context);
  await f.refresh();
  assert.equal(f.nodes.get('evolution-feedback-status').textContent, 'Source changed');
  assert.equal(f.rows().length, 0);
  vm.runInContext('adapterObservationCurrent = false', f.context);
  f.read = async () => structuredClone({...f.snapshot, observedAtUnixMs: Date.now() - 5001});
  await f.refresh();
  assert.equal(f.nodes.get('evolution-feedback-status').textContent, 'Stale');
  assert.equal(f.rows().length, 0);
});

test('Evolution feedback keeps expanded evidence and keyboard focus only for the same epoch/thread binding', async () => {
  const f = evolutionFeedbackFixture();
  await f.refresh();
  f.rows()[0].open = true;
  f.rows()[0].children.at(-1).focus();
  await f.refresh();
  assert.equal(f.rows()[0].open, true);
  assert.equal(f.document.activeElement, f.rows()[0].children.at(-1));
  f.snapshot.runtimeEpochId = 'new-epoch';
  await f.refresh();
  assert.equal(f.rows()[0].open, false);
  assert.equal(f.document.activeElement, f.nodes.get('evolution-feedback-summary'));
  vm.runInContext(`pendingThreadFocus = {runtimeEpochId: 'old-epoch', threadRef: '${f.snapshot.threads[0].threadRef}',
    consumerRef: '${f.snapshot.threads[0].consumerRef}'}`, f.context);
  await f.refresh();
  assert.equal(vm.runInContext('pendingThreadFocus', f.context), null,
    'Navigation focus must not follow a matching hash into a replacement gateway epoch.');
});

test('Evolution feedback has an independent empty-thread posture and an accessible read-only disclosure', async () => {
  const f = evolutionFeedbackFixture();
  f.snapshot = {...f.snapshot, threadCount: 0, threads: []};
  await f.refresh();
  assert.equal(f.nodes.get('evolution-feedback-status').textContent, 'No backend threads');
  assert.match(f.nodes.get('evolution-feedback-page').textContent, /not a claim about all desktop chats/);
  assert.equal(f.rows().length, 0);
  const panel = html.split('<section id="panel-evolution"')[1]?.split('<section id="panel-diagnostics"')[0];
  assert.match(panel, /<details[^>]+id="evolution-feedback-disclosure"[^>]*><summary id="evolution-feedback-summary">/);
  assert.match(panel, /Pending review is not an attributed lesson/);
  assert.match(panel, /cannot review feedback, change learning policy or admit a cycle/);
  assert.match(panel, /data-panel-link="threads">Browse thread pages and evidence/);
  assert.ok(panel.indexOf('id="evolution-feedback-list"') > panel.indexOf('id="evolution-live"'));
});

test("Evolution candidate inbox accepts exact bounded projections and rejects false verified counts", () => {
  const context = createUiContext({document: {documentElement: {dataset: {page: "test"}}}, globalThis: {}});
  vm.runInContext(app, context);
  const valid = {schemaVersion: "are.companion-evolution-signal-observation/v1",
    source: "gateway-candidate-inbox", evidenceStatus: "verified", authorityEffect: "none",
    observedAtUnixMs: Date.now(), candidateCount: 1, candidatesTruncated: false, logDigest: "c".repeat(64),
    candidates: [{kind: "semantic-evaluation-blocked", recordDigest: "a".repeat(64)}]};
  const check = value => context.compatibleEvolutionSignalSnapshot(value);
  assert.equal(check(valid), true);
  assert.equal(check({...valid, candidateCount: 0, candidates: []}), true);
  const bounded = {...valid, candidateCount: 17, candidatesTruncated: true,
    candidates: Array.from({length: 16}, (_, i) => ({kind: "semantic-evaluation-blocked",
      recordDigest: i.toString(16).padStart(64, "0")}))};
  assert.equal(check(bounded), true);
  for (const invalid of [null, [], {...valid, candidateCount: -1}, {...valid, candidateCount: 2},
    {...valid, candidatesTruncated: true}, {...bounded, candidatesTruncated: false},
    {...bounded, candidates: bounded.candidates.slice(1)}, {...valid, logDigest: "invalid"},
    {...valid, privateText: "not allowed"}, {...valid, observedAtUnixMs: -1},
    {...valid, candidates: [null]}, {...valid, candidates: [{...valid.candidates[0], prompt: "private"}]},
    {...valid, candidates: [{...valid.candidates[0], recordDigest: "A".repeat(64)}]},
    {...valid, candidateCount: 2, candidates: [valid.candidates[0], valid.candidates[0]]}]) {
    assert.equal(check(invalid), false, JSON.stringify(invalid));
  }
});

test('supplied evidence UI contract distinguishes preparation, settlement and missing old observations', () => {
  const context = createUiContext({document: {documentElement: {dataset: {page: 'test'}}}, globalThis: {}});
  vm.runInContext(app, context);
  const row = {bindingRef: 'sha256:' + 'a'.repeat(64), cycleRef: 'cycle:prepared',
    executionProfile: {profileRef: 'are.evolution.supplied-evidence-v1', profileDigest: '48df792208c33a740c4cac726ba3073e8e3a379929e6490eb4cfe570f34848f0'},
    status: 'prepared', workStateCounts: null, workerLiveness: 'not-observed', authorityEffect: 'none'};
  const valid = {status: 'verified', bindingCount: 1, bindingsTruncated: false, bindings: [row], workerLiveness: 'not-observed', authorityEffect: 'none'};
  const check = (v, verified = true) => context.compatibleSuppliedEvidence(v, verified);
  assert.equal(check(valid), true); assert.equal(check(valid, false), false);
  assert.equal(check(undefined), true); assert.equal(check(null), true);
  for (const changes of [{workerLiveness: 'running'}, {authorityEffect: 'apply'}, {bindingCount: 0},
    {bindingsTruncated: true}, {privateInput: 'private'}, {bindings: [row, row]}]) assert.equal(check({...valid, ...changes}), false);
  for (const changes of [{status: 'settled'}, {executionProfile: null}, {workerLiveness: 'running'},
    {bindingRef: '../private'}, {rawContent: 'private'}, {executionProfile: {...row.executionProfile, profileDigest: 'b'.repeat(64)}}])
    assert.equal(check({...valid, bindings: [{...row, ...changes}]}), false);
  for (const [status, counts] of [['admitted', [2,1,0,0,0]], ['leased', [2,0,1,0,0]],
    ['partially-settled', [1,1,0,1,0]], ['settled', [0,0,0,3,0]], ['blocked', [2,0,0,0,1]]]) {
    const workStateCounts = Object.fromEntries(['planned', 'ready', 'leased', 'completed', 'blocked'].map((k, i) => [k, counts[i]]));
    assert.equal(check({...valid, bindings: [{...row, status, workStateCounts}]}), true);
  }
  const calls = []; context.paintEvolutionRows = (id, rows) => calls.push({id, rows});
  context.paintSuppliedEvidence(null, true);
  assert.match(calls.at(-1).rows[0][1], /unknown, not zero/);
  context.paintSuppliedEvidence(valid, true);
  assert.equal(calls.at(-1).rows[0][0], 'Prepared · not admitted');
  assert.match(html, /id="evolution-supplied-evidence"/);
  assert.match(html, /This view never starts work/);
});

test('supplied evidence joins only matching verified cycle history and offers read-only navigation', () => {
  const context = createUiContext({document: {documentElement: {dataset: {page: 'test'}}}, globalThis: {}});
  vm.runInContext(app, context);
  const calls = [], opened = [];
  context.paintEvolutionRows = (id, rows) => calls.push({id, rows});
  context.openRecordedEvolutionCycle = ref => opened.push(ref);
  const binding = {bindingRef: 'sha256:' + 'a'.repeat(64), cycleRef: 'cycle:retained',
    executionProfile: {profileRef: 'are.evolution.supplied-evidence-v1'}, status: 'settled',
    workStateCounts: {planned: 0, ready: 0, leased: 0, completed: 3, blocked: 0}};
  const supplied = {bindingCount: 1, bindings: [binding], bindingsTruncated: false};
  const matching = {cycleRef: binding.cycleRef, derivedDisposition: 'candidate-supported'};
  context.paintSuppliedEvidence(supplied, true, [matching,
    {cycleRef: 'cycle:other', derivedDisposition: 'foreign-outcome'}]);
  let row = calls.at(-1).rows[0];
  assert.match(row[1], /Recorded cycle disposition: candidate-supported/);
  assert.doesNotMatch(row[1], /foreign-outcome|applied improvement/);
  assert.equal(row[3].label, 'View recorded cycle'); row[3].activate();
  assert.deepEqual(opened, [binding.cycleRef]);
  for (const cycles of [[], [{cycleRef: 'cycle:other', derivedDisposition: 'foreign-outcome'}]]) {
    context.paintSuppliedEvidence(supplied, true, cycles); row = calls.at(-1).rows[0];
    assert.match(row[1], /Cycle history is outside this bounded reading/);
    assert.equal(row[3], undefined); assert.doesNotMatch(row[1], /foreign-outcome|candidate-supported/);
  }
  context.paintSuppliedEvidence(supplied, false, [matching]);
  assert.equal(calls.at(-1).rows[0][3], undefined);
  assert.doesNotMatch(calls.at(-1).rows[0][1], /candidate-supported/);
});

function suppliedEvidenceJourneyFixture() {
  const nodes = new Map(), reads = [];
  const document = {documentElement: {dataset: {page: 'test'}}, activeElement: null,
    getElementById(id) {if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id);},
    createElement: () => node()};
  function node() {
    const listeners = new Map(), attributes = new Map();
    return {children: [], hidden: false, open: false, value: '', textContent: '',
      append(...children) {this.children.push(...children);}, replaceChildren() {this.children = [];},
      setAttribute(name, value) {attributes.set(name, value);}, getAttribute(name) {return attributes.get(name);},
      addEventListener(name, callback) {listeners.set(name, callback);},
      click() {listeners.get('click')?.();}, focus() {document.activeElement = this;}};
  }
  let response;
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke: async command => {
    if (command === 'get_preferences') return {};
    reads.push(command); if (response instanceof Error) throw response; return response;
  }}}}});
  vm.runInContext(app, context);
  // Layout/independent diagnostics are not this fixture's surface. Keep the
  // real snapshot validator, freshness, supplied rows, cycle filter and focus.
  for (const name of ['setSourceDiagnostic', 'setEvolutionSummaryMode', 'paintEvolutionDefinitions',
    'prioritizeEvolutionEvidence']) context[name] = () => {};
  return {context, document, nodes, reads, async read(value) {response = value; await context.refreshEvolutionSnapshot();}};
}

function suppliedEvidenceJourneySnapshot(status, states, cycleRef = 'cycle:joined') {
  const counts = Object.fromEntries(['planned', 'ready', 'leased', 'completed', 'blocked'].map((key, i) => [key, states[i]]));
  const cycle = {cycleRef, cycleDefinitionRef: 'interaction-learning/v1', eventRevision: 1,
    lastEventType: 'assessment-recorded', derivedDisposition: 'candidate-supported', eventCount: 1,
    recentEventTypes: ['assessment-recorded'], eventsTruncated: false};
  const binding = {bindingRef: 'sha256:' + 'a'.repeat(64), cycleRef,
    executionProfile: {profileRef: 'are.evolution.supplied-evidence-v1', profileDigest: '48df792208c33a740c4cac726ba3073e8e3a379929e6490eb4cfe570f34848f0'},
    status, workStateCounts: status === 'prepared' ? null : counts, workerLiveness: 'not-observed', authorityEffect: 'none'};
  return {schemaVersion: 'are.companion-evolution-observation/v1', source: 'durable-ledger-and-candidate-registry',
    authorityEffect: 'none', rootStatus: 'present', evidenceStatus: 'verified', operationalIndexStatus: 'healthy',
    observedAtUnixMs: Date.now(), definitions: [], cycles: status === 'prepared' ? [] : [cycle],
    cycleCount: status === 'prepared' ? 0 : 1, commitCount: 1, cyclesTruncated: false,
    coordinationSummary: {phaseCount: status === 'prepared' ? 0 : 1,
      workStateCounts: status === 'prepared' ? {planned: 0, ready: 0, leased: 0, completed: 0, blocked: 0} : counts},
    suppliedEvidence: {status: 'verified', bindingCount: 1, bindingsTruncated: false,
      bindings: [binding], workerLiveness: 'not-observed', authorityEffect: 'none'}};
}

test('Evolution IPC refresh joins same-reading outcomes through fresh load, navigation, loss and reconnect', async () => {
  const fixture = suppliedEvidenceJourneyFixture();
  for (const [status, states, label] of [['prepared', [0,0,0,0,0], 'Prepared · not admitted'],
    ['admitted', [2,1,0,0,0], 'Admitted · no lease recorded'], ['leased', [2,0,1,0,0], 'Lease recorded · worker unknown'],
    ['partially-settled', [1,1,0,1,0], 'Partially settled · history'], ['settled', [0,0,0,3,0], 'Settled · verified history'],
    ['blocked', [2,0,0,0,1], 'Blocked work recorded']]) {
    const snapshot = suppliedEvidenceJourneySnapshot(status, states);
    if (status !== 'prepared') {
      snapshot.cycles.unshift({...snapshot.cycles[0], cycleRef: 'cycle:other',
        cycleDefinitionRef: 'engine-improvement/v1', derivedDisposition: 'foreign-outcome'});
      snapshot.cycleCount = 2;
    }
    await fixture.read(snapshot);
    const row = fixture.nodes.get('evolution-supplied-evidence').children[0];
    assert.equal(row.children[0].textContent, label);
    if (status === 'prepared') {
      assert.equal(row.children.length, 2);
      assert.match(row.children[1].textContent, /outside this bounded reading/);
    } else {
      assert.match(row.children[1].textContent, /Recorded cycle disposition: candidate-supported/);
      assert.doesNotMatch(row.children[1].textContent, /foreign-outcome/);
      assert.equal(row.children[2].getAttribute('aria-label'), 'View recorded cycle cycle:joined');
      fixture.nodes.get('evolution-cycle-definition').value = 'engine-improvement/v1';
      fixture.context.paintSelectedEvolutionCycles();
      const before = fixture.reads.length;
      row.children[2].click();
      const cycle = fixture.nodes.get('evolution-cycles').children[0];
      assert.equal(cycle.open, true); assert.equal(fixture.document.activeElement, cycle.children[0]);
      assert.equal(cycle.children[0].children[0].textContent, 'cycle:joined');
      assert.equal(fixture.reads.length, before, 'Read-only navigation must not invoke runtime commands.');
    }
  }
  await fixture.read(Error('evolution.unavailable'));
  assert.equal(fixture.nodes.get('evolution-observation-status').textContent, 'Unavailable');
  assert.equal(fixture.nodes.get('evolution-history-note').hidden, false);
  assert.equal(fixture.nodes.get('evolution-live').hidden, false);
  assert.match(fixture.nodes.get('evolution-history-note').textContent, /historical; current cycle and worker state are unknown/);
  const reconnected = suppliedEvidenceJourneySnapshot('settled', [0,0,0,3,0], 'cycle:reconnected');
  reconnected.cycles[0].derivedDisposition = 'candidate-not-supported';
  await fixture.read(reconnected);
  assert.equal(fixture.nodes.get('evolution-history-note').hidden, true);
  assert.equal(fixture.context.openRecordedEvolutionCycle('cycle:joined'), false);
  let row = fixture.nodes.get('evolution-supplied-evidence').children[0];
  assert.match(row.children[1].textContent, /cycle:reconnected.*candidate-not-supported/);
  assert.doesNotMatch(row.children[1].textContent, /cycle:joined|candidate-supported/);
  row.children[2].click();
  assert.equal(fixture.document.activeElement.children[0].textContent, 'cycle:reconnected');
  const fresh = suppliedEvidenceJourneyFixture(); await fresh.read(reconnected);
  row = fresh.nodes.get('evolution-supplied-evidence').children[0];
  assert.match(row.children[1].textContent, /candidate-not-supported/);
  assert.deepEqual(fresh.reads, ['get_evolution_snapshot']);
  await fixture.read({...reconnected, suppliedEvidence: {...reconnected.suppliedEvidence, workerLiveness: 'running'}});
  assert.equal(fixture.nodes.get('evolution-observation-status').textContent, 'Incompatible');
  assert.equal(fixture.nodes.get('evolution-live').hidden, true);
});

test('Evolution explains only source-owned cleanup and snapshot failures, without repair claims or raw text', () => {
  const context = createUiContext({document: {documentElement: {dataset: {page: 'test'}}}, globalThis: {}});
  vm.runInContext(app, context);
  assert.match(context.evolutionReadFailureDetail({reasonCodes: ['evolution.index-close-unconfirmed']}, true),
    /index reader cleanup.*index is unavailable; ledger evidence remains verified.*No recovery or cleanup retry/);
  for (const code of ['evolution.observer-close-unconfirmed', 'evolution.ledger-close-unconfirmed', 'evolution.ledger-startup-close-unconfirmed'])
    assert.match(context.evolutionReadFailureDetail({reasonCodes: [code]}), /cleanup could not be confirmed.*No current cycle.*no cleanup retry or recovery/);
  assert.match(context.evolutionReadFailureDetail({reasonCodes: ['evolution.snapshot-unavailable']}), /stable, checkpointed.*did not checkpoint or repair/);
  for (const reasonCodes of [null, ['private path=/private/token'], ['evolution.future-reason'], ['evolution.index-close-unconfirmed token=secret']]) {
    const detail = context.evolutionReadFailureDetail({reasonCodes});
    assert.equal(detail, 'The Evolution source could not verify its ledger. No current cycle or worker state is claimed.');
    assert.doesNotMatch(detail, /private|token|secret/);
  }
  assert.match(app, /setText\("evolution-empty-detail", evolutionReadFailureDetail\(snapshot\)\)/);
  assert.match(app, /: evolutionReadFailureDetail\(snapshot, true\)/);
});

test('Evolution refresh renders cleanup and snapshot boundaries from the actual IPC read flow', async () => {
  for (const reason of ['evolution.index-close-unconfirmed', 'evolution.ledger-close-unconfirmed', 'evolution.snapshot-unavailable']) {
    const indexOnly = reason.startsWith('evolution.index-'), nodes = new Map(), calls = [];
    const snapshot = {schemaVersion: 'are.companion-evolution-observation/v1', source: 'durable-ledger-and-candidate-registry',
      authorityEffect: 'none', rootStatus: 'present', evidenceStatus: indexOnly ? 'verified' : 'unavailable',
      operationalIndexStatus: indexOnly ? 'unavailable' : 'not-observed', observedAtUnixMs: Date.now(),
      definitions: [], cycles: [], cycleCount: 0, commitCount: indexOnly ? 1 : 0, cyclesTruncated: false,
      coordinationSummary: indexOnly ? {phaseCount: 0, workStateCounts: {planned: 0, ready: 0, leased: 0, completed: 0, blocked: 0}} : null,
      phaseSummaries: [], phaseSummariesTruncated: false, reasonCodes: [reason]};
    const document = {documentElement: {dataset: {page: 'test'}}, getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, {textContent: '', hidden: true}); return nodes.get(id);
    }};
    const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke: async command => {calls.push(command); return snapshot;}}}}});
    vm.runInContext(app, context);
    for (const name of ['setSourceDiagnostic', 'showEvolutionLastSeen', 'setEvolutionCycleProjection', 'setEvolutionSummaryMode',
      'paintEvolutionDefinitions', 'paintSuppliedEvidence', 'prioritizeEvolutionEvidence', 'paintEvolutionRows']) context[name] = () => {};
    await context.refreshEvolutionSnapshot();
    assert.deepEqual(calls, ['get_preferences', 'get_evolution_snapshot']);
    assert.equal(nodes.get('evolution-observation-status').textContent, indexOnly ? 'Verified ledger' : 'Unavailable');
    const text = nodes.get(indexOnly ? 'evolution-index-detail' : 'evolution-empty-detail').textContent;
    assert.match(text, reason.includes('snapshot') ? /stable, checkpointed.*did not checkpoint or repair/ : /cleanup could not be confirmed.*(?:No|no) .*recovery/);
    assert.doesNotMatch(text, /private|token=|automatic repair/);
  }
});

test("Evolution observation guard rejects status and count drift before a verified UI claim", () => {
  const context = createUiContext({document: {documentElement: {dataset: {page: "test"}}}, globalThis: {}});
  vm.runInContext(app, context);
  const valid = {schemaVersion: "are.companion-evolution-observation/v1",
    source: "durable-ledger-and-candidate-registry", authorityEffect: "none",
    rootStatus: "present", evidenceStatus: "verified", operationalIndexStatus: "healthy", observedAtUnixMs: Date.now(),
    definitions: [], cycles: [{cycleRef: "cycle:test", cycleDefinitionRef: "definition:test",
      eventRevision: 1, lastEventType: "observation-recorded", derivedDisposition: "inconclusive",
      eventCount: 1, recentEventTypes: ["observation-recorded"], eventsTruncated: false}],
    cycleCount: 1, commitCount: 1, cyclesTruncated: false,
    coordinationSummary: {phaseCount: 1, workStateCounts: {planned: 1, ready: 2, leased: 0, completed: 0, blocked: 0}},
    phaseSummaries: [{cycleRef: "cycle:test", phase: "construction", eventCount: 2,
      workStateCounts: {planned: 1, ready: 2, leased: 0, completed: 0, blocked: 0}}],
    phaseSummariesTruncated: false};
  context.snapshot = valid;
  assert.equal(vm.runInContext("compatibleEvolutionSnapshot(snapshot)", context), true);
  for (const change of [
    {rootStatus: "future"}, {rootStatus: "invalid"}, {evidenceStatus: "future"},
    {operationalIndexStatus: "future"}, {operationalIndexStatus: "not-observed"}, {cycleCount: 0},
    {cycleCount: 25, cyclesTruncated: false}, {commitCount: -1}, {cyclesTruncated: "false"},
    {coordinationSummary: null}, {coordinationSummary: {phaseCount: -1, workStateCounts: valid.coordinationSummary.workStateCounts}},
    {phaseSummaries: null}, {phaseSummaries: []}, {phaseSummariesTruncated: true},
    {phaseSummaries: [{...valid.phaseSummaries[0], cycleRef: "cycle:unprojected"}]},
    {phaseSummaries: [{...valid.phaseSummaries[0], workStateCounts: {...valid.phaseSummaries[0].workStateCounts, leased: -1}}]},
    {phaseSummaries: [{...valid.phaseSummaries[0], workStateCounts: {...valid.phaseSummaries[0].workStateCounts, ready: 1}}]},
  ]) {
    context.snapshot = {...valid, ...change};
    assert.equal(vm.runInContext("compatibleEvolutionSnapshot(snapshot)", context), false, JSON.stringify(change));
  }
  context.snapshot = {...valid, cycles: [{...valid.cycles[0], cycleRef: ""}]};
  assert.equal(vm.runInContext("compatibleEvolutionSnapshot(snapshot)", context), false);
  const registryOnly = {...valid, source: "candidate-registry-only", rootStatus: "not-configured",
    evidenceStatus: "not-observed", operationalIndexStatus: "not-observed", cycles: [], cycleCount: 0, commitCount: 0,
    projectionDigest: null, coordinationSummary: null, phaseSummaries: [], phaseSummariesTruncated: false,
    definitions: [{definitionRef: "benchmark-research/v1",
      cycleKind: "benchmark-research", admissionStatus: "candidate", admitted: false, enabled: false}]};
  context.snapshot = registryOnly;
  assert.equal(vm.runInContext("compatibleEvolutionSnapshot(snapshot)", context), true);
  for (const change of [
    {rootStatus: "present"}, {evidenceStatus: "verified"}, {operationalIndexStatus: "healthy"}, {cycleCount: 1},
    {commitCount: 1}, {projectionDigest: "claimed"}, {cycles: valid.cycles},
    {coordinationSummary: valid.coordinationSummary},
  ]) {
    context.snapshot = {...registryOnly, ...change};
    assert.equal(vm.runInContext("compatibleEvolutionSnapshot(snapshot)", context), false, JSON.stringify(change));
  }
  context.snapshot = {...registryOnly, evidenceStatus: "registry-invalid", definitions: []};
  assert.equal(vm.runInContext("compatibleEvolutionSnapshot(snapshot)", context), true);
});

test("Overview separates product health from the observed adapter path", () => {
  const section = html.match(/<section id="panel-overview"[\s\S]*?<\/section>/)?.[0];
  assert.ok(section);
  assert.match(section, /id="connection-title"/);
  assert.match(section, /Independent source readings/);
  assert.match(section, /id="overview-product-title"/);
  assert.match(section, /id="overview-adapter-title"/);
  assert.match(section, /id="overview-freshness-title"/);
  assert.match(section, /id="overview-summary"/);
  assert.match(section, /Neither establishes control of this chat/);
  assert.match(section, /<details class="overview-details">/);
  assert.equal([...section.matchAll(/id="overview-next-link"/g)].length, 1);
  assert.match(section, /Product health does not establish a live gateway or backend/);
  assert.match(section, /data-diagnostic-issue="product"/);
  assert.doesNotMatch(section, /TUI/);
});

test("Overview headline keeps product, gateway and desktop-task claims separate", () => {
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: "test"}}, getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, {textContent: "", dataset: {}});
    return nodes.get(id);
  }};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  context.observedAt = Date.now();
  vm.runInContext('setSourceDiagnostic("product", "Diagnostic passed", observedAt)', context);
  assert.match(nodes.get("overview-summary").textContent,
    /^Product diagnostic passed at .+; gateway path not observed\.$/);
  vm.runInContext('setSourceDiagnostic("adapter", "Observed", observedAt); setOverviewAdapterClaim("Backend path ready")', context);
  assert.match(nodes.get("overview-summary").textContent, /one backend path ready at/);
  vm.runInContext('setOverviewAdapterClaim("Gateway stop observed")', context);
  assert.match(nodes.get("overview-summary").textContent, /gateway fault observed at/);
  vm.runInContext('setSourceDiagnostic("product", "Diagnostic FAIL", observedAt)', context);
  assert.match(nodes.get("overview-summary").textContent, /^Product diagnostic failed at/);
  vm.runInContext('setSourceDiagnostic("adapter", "Stale", observedAt)', context);
  assert.match(nodes.get("overview-summary").textContent, /gateway path last seen at .+; not current\.$/);
  vm.runInContext('setSourceDiagnostic("product", "Unavailable", observedAt)', context);
  assert.match(nodes.get("overview-summary").textContent, /^Product diagnostic unavailable;/);
  assert.doesNotMatch(app, /"ARE is unavailable"/);
});

test("Overview freshness and its single next link follow each source independently", () => {
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: "test"}}, getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, {textContent: "", dataset: {}});
    return nodes.get(id);
  }};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  const observedAt = Date.now();
  context.observedAt = observedAt;
  vm.runInContext('setSourceDiagnostic("product", "Diagnostic passed", observedAt)', context);
  assert.equal(nodes.get("overview-freshness-title").textContent, "One reading current");
  assert.equal(nodes.get("overview-next-link").dataset.panelLink, "adapters");
  vm.runInContext('setSourceDiagnostic("adapter", "Observed", observedAt)', context);
  assert.equal(nodes.get("overview-freshness-title").textContent, "Both readings current");
  vm.runInContext('setSourceDiagnostic("adapter", "Stale", observedAt)', context);
  assert.equal(nodes.get("overview-freshness-title").textContent, "One reading current");
  assert.match(nodes.get("overview-freshness-detail").textContent, /Adapter: last observed/);
  vm.runInContext('setSourceDiagnostic("product", "Unavailable", observedAt)', context);
  assert.equal(nodes.get("overview-freshness-title").textContent, "No current readings");
  assert.equal(nodes.get("overview-next-link").dataset.panelLink, "diagnostics");
  assert.equal(nodes.get("overview-next-link").dataset.diagnosticIssue, "product");
});

test("Overview next link follows exact inspected source issues without merging their health", () => {
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: "test"}}, getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, {textContent: "", dataset: {}});
    return nodes.get(id);
  }};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  const observedAt = Date.now();
  context.observedAt = observedAt;
  vm.runInContext('setSourceDiagnostic("product", "Diagnostic passed", observedAt); setSourceDiagnostic("adapter", "Observed", observedAt); setOverviewAdapterClaim("Backend path ready")', context);
  const link = nodes.get("overview-next-link");
  assert.equal(link.dataset.panelLink, "adapters");
  vm.runInContext('setSourceDiagnostic("thread", "Attention", observedAt)', context);
  assert.equal(link.dataset.panelLink, "threads");
  assert.equal(link.textContent, "Inspect thread attention ↗");
  assert.match(nodes.get("overview-summary").textContent, /one backend path ready/);
  vm.runInContext('setSourceDiagnostic("thread", "Observed", observedAt); setSourceDiagnostic("evolution", "Invalid evidence", observedAt)', context);
  assert.equal(link.dataset.panelLink, "diagnostics");
  assert.equal(link.dataset.diagnosticIssue, "evolution");
  vm.runInContext('setSourceDiagnostic("product", "Diagnostic FAIL", observedAt)', context);
  assert.equal(link.dataset.diagnosticIssue, "product");
  vm.runInContext('setSourceDiagnostic("product", "Diagnostic passed", observedAt); setSourceDiagnostic("evolution", "Verified ledger", observedAt); setSourceDiagnostic("decision", "Source changed", observedAt)', context);
  assert.equal(link.dataset.diagnosticIssue, "decision");
  vm.runInContext('setSourceDiagnostic("adapter", "Unavailable", observedAt)', context);
  assert.equal(link.dataset.panelLink, "adapters");
  assert.match(nodes.get("overview-summary").textContent, /gateway path unavailable/);
});

test("Evidence explains stable product reasons while withholding path-like technical detail", () => {
  const nodes = new Map();
  function node() {
    return {textContent: "", children: [], replaceChildren() { this.children = []; },
      append(child) { this.children.push(child); }};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); },
    createElement: () => node()};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  vm.runInContext(`paintProductReasons({status: "FAIL", reasonCodes: [
    "product.node-runtime-mismatch", "product.component-missing:core", "ENOENT: /private/secret/path"]})`, context);
  const meanings = nodes.get("diagnostic-issue-meanings").children.map(item => item.textContent);
  const codes = nodes.get("reason-codes").children.map(item => item.textContent);
  assert.match(meanings[0], /Node runtime differs/);
  assert.match(meanings[1], /required ARE component directory is missing/);
  assert.match(meanings[2], /does not yet explain/);
  assert.deepEqual(codes, ["product.node-runtime-mismatch", "product.component-missing:core",
    "Unclassified product reason (details withheld)"]);
  assert.match(nodes.get("diagnostic-issue-summary").textContent, /3 findings/);
  assert.match(html, /id="diagnostic-product-issue"[^>]*tabindex="-1"/);
  assert.match(html, /<details><summary>Technical reason codes<\/summary>/);
  assert.match(app, /product: "diagnostic-product-issue"/);
  assert.match(app, /document\.getElementById\(issueTarget\)\?\.focus\(\)/);
});

test("a product diagnostic PASS expires and loses current-success styling", () => {
  const nodes = new Map();
  const classes = new Set();
  function node() {
    return {textContent: "", children: [], classList: {
      toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); },
      remove(...names) { for (const name of names) classes.delete(name); },
    }, replaceChildren() { this.children = []; }, append(child) { this.children.push(child); }};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); },
    createElement: () => node()};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  const snapshot = {schemaVersion: "are.companion-health/v1", authorityEffect: "none",
    status: "PASS", observedAtUnixMs: Date.now(), productStatus: "candidate",
    selectedComponentCount: 1, nodeVersionMatch: true, productVersion: "test", productId: "ARE",
    componentCount: 1, integrationCount: 1, closureDigest: "f".repeat(64), reasonCodes: []};
  context.snapshot = snapshot;
  vm.runInContext("paintSnapshot(snapshot)", context);
  assert.equal(classes.has("healthy"), true);
  vm.runInContext("lastProductObservationAt = Date.now() - 11000; expireOtherObservations()", context);
  assert.equal(classes.has("healthy"), false);
  assert.equal(nodes.get("diagnostic-product-posture").textContent, "Stale");
  assert.match(nodes.get("connection-detail").textContent, /last seen, not current health/);
});

test("stale or failed product reads cannot restore an old PASS claim", async () => {
  const nodes = new Map();
  const classes = new Set();
  function node() {
    return {textContent: "", children: [], classList: {
      toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); },
      remove(...names) { for (const name of names) classes.delete(name); },
    }, replaceChildren() { this.children = []; }, append(child) { this.children.push(child); }};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); },
    createElement: () => node()};
  let response = {schemaVersion: "are.companion-health/v1", status: "PASS", observedAtUnixMs: Date.now(),
    productStatus: "candidate", selectedComponentCount: 1, nodeVersionMatch: true,
    productVersion: "test", productId: "ARE", componentCount: 1, integrationCount: 1,
    closureDigest: "f".repeat(64), reasonCodes: [], authorityEffect: "none"};
  const validResponse = {...response};
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke: async () => {
    if (response instanceof Error) throw response;
    return response;
  }}}}});
  vm.runInContext(app, context);
  await vm.runInContext("refreshSnapshot()", context);
  assert.equal(classes.has("healthy"), true);
  response = new Error("diagnostic read failed");
  await vm.runInContext("refreshSnapshot()", context);
  assert.equal(classes.has("healthy"), false);
  assert.equal(nodes.get("diagnostic-product-posture").textContent, "Unavailable");
  assert.match(nodes.get("connection-detail").textContent, /Previous values are last seen/);
  response = {...validResponse, schemaVersion: "are.companion-health/v1", status: "PASS",
    observedAtUnixMs: Date.now() - 11000};
  await vm.runInContext("refreshSnapshot()", context);
  assert.equal(classes.has("healthy"), false);
  assert.equal(nodes.get("diagnostic-product-posture").textContent, "Stale");
});

test("a cold diagnostic timeout retries once without claiming current health during retry", async () => {
  const nodes = new Map();
  const classes = new Set();
  function node() {
    return {textContent: "", children: [], classList: {
      toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); },
      remove(...names) { for (const name of names) classes.delete(name); },
    }, replaceChildren() { this.children = []; }, append(child) { this.children.push(child); }};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); },
    createElement: () => node()};
  const snapshot = {schemaVersion: "are.companion-health/v1", status: "PASS", observedAtUnixMs: Date.now(),
    productStatus: "candidate", selectedComponentCount: 1, nodeVersionMatch: true,
    productVersion: "test", productId: "ARE", componentCount: 1, integrationCount: 1,
    closureDigest: "f".repeat(64), reasonCodes: [], authorityEffect: "none"};
  let calls = 0;
  let finishRetry;
  let retryStarted;
  const retryStartedPromise = new Promise(resolve => { retryStarted = resolve; });
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke: async name => {
    if (name !== "get_snapshot") return {skin: "verdant", orbPlacement: "center"};
    calls += 1;
    if (calls === 1) throw new Error("ARE diagnostic timed out");
    retryStarted();
    return new Promise(resolve => { finishRetry = resolve; });
  }}}}});
  vm.runInContext(app, context);
  const pending = vm.runInContext("refreshSnapshot()", context);
  await retryStartedPromise;
  assert.equal(calls, 2);
  assert.equal(classes.has("healthy"), false);
  assert.equal(nodes.get("diagnostic-product-posture").textContent, "Reading");
  assert.match(nodes.get("connection-detail").textContent, /retrying once/);
  finishRetry(snapshot);
  await pending;
  assert.equal(classes.has("healthy"), true);
  assert.equal(nodes.get("diagnostic-product-posture").textContent, "Diagnostic passed");
});

test("a second diagnostic timeout stops after one retry, while other errors do not retry", async () => {
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: "test"}}, getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, {textContent: "", classList: {remove() {}, toggle() {}}});
    return nodes.get(id);
  }};
  let failure = "ARE diagnostic timed out";
  let calls = 0;
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke: async name => {
    if (name !== "get_snapshot") return {skin: "verdant", orbPlacement: "center"};
    calls += 1;
    throw new Error(failure);
  }}}}});
  vm.runInContext(app, context);
  await vm.runInContext("refreshSnapshot()", context);
  assert.equal(calls, 2);
  assert.equal(nodes.get("diagnostic-product-posture").textContent, "Unavailable");
  failure = "ARE diagnostic read failed";
  await vm.runInContext("refreshSnapshot()", context);
  assert.equal(calls, 3);
  assert.equal(nodes.get("diagnostic-product-posture").textContent, "Unavailable");
});

test("Threads distinguishes gateway Reasoning State from host-task activation", () => {
  const section = html.match(/<section id="panel-threads"[\s\S]*?<\/section>/)?.[0];
  assert.ok(section);
  assert.match(section, /id="thread-observation-status"/);
  assert.match(section, /id="thread-continuity-status"/);
  assert.match(section, /id="thread-dispatch-status"/);
  assert.match(section, /<details id="thread-recovery-details"[^>]*><summary><span id="thread-recovery-summary" aria-live="polite"/);
  assert.ok(section.indexOf('id="thread-recovery-details"') < section.indexOf('id="thread-list"'),
    "Continuity disclosure must precede the thread cards without expanding clear diagnostics by default.");
  assert.match(section, /id="thread-list"/);
  assert.ok(section.indexOf('id="thread-pagination"') < section.indexOf('id="thread-list"'),
    "Paging controls must be reachable before a 32-card list.");
  assert.match(section, /id="thread-page-range" role="status" aria-live="polite" aria-atomic="true"/);
  assert.match(section, /not verified ARE-managed host tasks/);
  assert.match(section, /never hidden model chain-of-thought/);
  assert.match(app, /Host protocol receipts/);
  assert.match(html, /id="adapter-receipt-compaction-turn"/);
  assert.match(app, /acceptedTurnStartCount/);
  assert.match(app, /verifiedHostTurnCount/);
  assert.match(app, /markedHostTurnCount/);
  assert.match(app, /acceptedSteerCount/);
  assert.match(app, /acceptedCompactionTurnCount/);
  assert.match(app, /completedCompactionItemCount/);
  assert.match(app, /degradedSteerThreadCount/);
  assert.match(app, /unknownDispatchCount/);
  assert.match(app, /latestHostObservationDigest/);
  assert.match(app, /planActiveSliceOrdinal/);
  assert.match(app, /current slice/);
  assert.match(app, /document\.hidden/);
  assert.match(app, /visibilitychange/);
});

test("Threads shows a verified active-slice position without private plan content", () => {
  const nodes = new Map();
  function node() {
    const attributes = new Map();
    return {textContent: "", children: [], classList: {toggle() {}},
      append(...children) {this.children.push(...children);},
      replaceChildren() {this.children = [];},
      setAttribute(name, value) {attributes.set(name, value);},
      getAttribute(name) {return attributes.get(name) ?? null;}};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) {if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id);},
    createElement: tagName => ({...node(), tagName})};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  vm.runInContext(`paintThreadRows([{threadRef: "backend-thread:" + "a".repeat(64), phase: "turn-active",
    latestFrontierDigest: null, planContextDigest: "b".repeat(64), planContextEventSequence: 3,
    planObligationCount: 7, planCompletedCount: 2, planOpenDecisionCount: 1,
    planActiveSliceOrdinal: 3, planActiveSliceStatus: "active",
    mcpHookRelayCheck: {status: "listed", checkedAtUnixMs: Date.now() - 1000}}], Date.now());`, context);
  const card = nodes.get("thread-list").children[0];
  const text = card.children.map(child => child.textContent).join(" ");
  assert.equal(card.children[0].tagName, "h2", "Each backend thread needs a navigable heading.");
  assert.equal(card.children[0].id, "thread-card-title-0");
  assert.equal(card.getAttribute("aria-labelledby"), card.children[0].id);
  assert.match(text, /current slice 3\/7 \(active\)/);
  const progress = card.children.find(child => child.className === "thread-plan-progress");
  assert.ok(progress, "A verified, content-free plan checkpoint belongs in the first card view.");
  assert.equal(progress.hidden, undefined);
  assert.match(progress.textContent, /Retained plan declaration · 2\/7 obligations complete/);
  assert.equal(threadEvidence(card).tagName, "details");
  assert.equal(threadEvidence(card).children[0].tagName, "summary");
  assert.equal(threadEvidence(card).children[0].textContent, "Protocol receipts and evidence");
  assert.match(threadEvidence(card).children.find(child => child.className === "thread-relay-check").textContent,
    /Last MCP relay catalog check · listed.*Snapshot only; this does not prove continuing tool availability/);
  assert.equal(card.children.some(child => child.className === "thread-host-receipts"), false);
  assert.doesNotMatch(text, /private plan|hidden thought/);
  vm.runInContext(`paintThreadRows([{threadRef: "backend-thread:" + "a".repeat(64), phase: "turn-active",
    latestFrontierDigest: null, planContextDigest: "b".repeat(64), planContextEventSequence: 3,
    planObligationCount: 7, planCompletedCount: 2, planOpenDecisionCount: 1,
    planActiveSliceOrdinal: 3, planActiveSliceStatus: "active"}], Date.now(), true);`, context);
  const lastSeen = nodes.get("thread-list").children[0].children.find(child => child.className === "thread-plan-progress");
  assert.match(lastSeen.textContent, /^Last seen · Retained plan declaration/);
  assert.equal(lastSeen.hidden, undefined);
});

test("Threads reveals one bounded detail at a time and does not carry it across gateway epochs", () => {
  const nodes = new Map();
  function node() {
    const attributes = new Map();
    return {hidden: false, textContent: "", children: [], classList: {toggle() {}},
      append(...children) { this.children.push(...children); },
      replaceChildren() { this.children = []; },
      setAttribute(name, value) { attributes.set(name, value); },
      getAttribute(name) { return attributes.get(name) ?? null; }};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); },
    createElement: () => node()};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  const rows = [{threadRef: `backend-thread:${"a".repeat(64)}`, phase: "turn-active",
    latestFrontierDigest: null, planContextDigest: null},
  {threadRef: `backend-thread:${"b".repeat(64)}`, phase: "turn-completed",
    lastCompletionStatus: "completed", latestFrontierDigest: "c".repeat(64), planContextDigest: null}];
  context.rows = rows;
  vm.runInContext(`lastThreadSnapshot = {runtimeEpochId: "epoch-one"}; paintThreadRows(rows, Date.now())`, context);
  const cards = nodes.get("thread-list").children;
  const toggle = card => card.children.find(child => child.className === "thread-detail-toggle");
  assert.equal(cards[0].children[3].hidden, true);
  assert.equal(cards[0].children[4].hidden, true);
  assert.equal(cards[0].children.find(child => child.className === "thread-plan-progress")?.hidden, true,
    "An absent plan checkpoint must not become a first-view progress claim.");
  assert.equal(threadEvidence(cards[0]).hidden, true);
  assert.equal(toggle(cards[0]).getAttribute("aria-expanded"), "false");
  toggle(cards[0]).onclick();
  assert.equal(cards[0].children[3].hidden, false);
  assert.equal(threadEvidence(cards[0]).hidden, false);
  assert.equal(cards[1].children[3].hidden, true);
  assert.equal(toggle(cards[0]).getAttribute("aria-expanded"), "true");
  toggle(cards[1]).onclick();
  assert.equal(cards[0].children[3].hidden, true);
  assert.equal(cards[1].children[3].hidden, false);
  vm.runInContext("paintThreadRows(rows, Date.now(), true)", context);
  assert.equal(nodes.get("thread-list").children[1].children[3].hidden, false,
    "A selected detail remains inspectable when its source becomes last seen.");
  assert.match(nodes.get("thread-list").children[1].children[1].textContent, /^Last seen/);
  vm.runInContext(`lastThreadSnapshot = {runtimeEpochId: "epoch-two"}; paintThreadRows(rows, Date.now())`, context);
  assert.equal(nodes.get("thread-list").children[1].children[3].hidden, true,
    "A matching backend digest from a different gateway epoch is not the same selected detail.");
});

test("Threads labels hosted Rejoin separately and withdraws it on a stale row", () => {
  const nodes = new Map();
  function node() {
    return {textContent: "", children: [], classList: {toggle() {}},
      append(...children) {this.children.push(...children);}, replaceChildren() {this.children = [];}};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) {if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id);},
    createElement: node};
  const ref = `backend-thread:${"a".repeat(64)}`;
  const context = createUiContext({document, ref, globalThis: {}});
  vm.runInContext(app, context);
  vm.runInContext(`hostedRejoinRows = new Map([[ref, {status: "rejoin-ready", reasonCode: null,
    pendingSteerCheckpoint: true}]]);
    paintThreadRows([{threadRef: ref, phase: "turn-active", latestFrontierDigest: null,
      planContextDigest: null}], Date.now());`, context);
  const current = nodes.get("thread-list").children[0].children.map(child => child.textContent).join(" ");
  assert.match(current, /Rejoin preflight ready · explicit Rejoin still required/);
  assert.match(current, /not Send authority/);
  assert.match(current, /Hosted steer checkpoint retained/);
  assert.match(current, /No guidance is resent from this view/);
  vm.runInContext(`paintThreadRows([{threadRef: ref, phase: "turn-active", latestFrontierDigest: null,
    planContextDigest: null}], Date.now(), true);`, context);
  const stale = nodes.get("thread-list").children[0].children.map(child => child.textContent).join(" ");
  assert.doesNotMatch(stale, /Rejoin preflight ready/);
  assert.doesNotMatch(stale, /Hosted steer checkpoint retained/);
});

test("expired Reasoning State remains inspectable only as last seen", () => {
  const nodes = new Map();
  function node() {
    return {hidden: false, textContent: "", children: [], classList: {toggle() {}},
      append(...children) { this.children.push(...children); },
      replaceChildren() { this.children = []; }};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); },
    createElement: () => node()};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  vm.runInContext(`lastThreadObservationAt = Date.now() - 11000;
    lastThreadSnapshot = {threadCount: 1, threads: [{threadRef: "a".repeat(64), phase: "turn-active",
      latestFrontierDigest: null, planContextDigest: null}]};
    expireThreadObservation();`, context);
  assert.equal(nodes.get("thread-observation-status").textContent, "Stale");
  assert.equal(nodes.get("thread-live").hidden, false);
  assert.equal(nodes.get("thread-empty").hidden, true);
  assert.match(nodes.get("thread-list").children[0].children[1].textContent, /Last seen · phase was turn active/);
  assert.doesNotMatch(nodes.get("thread-list").children[0].children[1].textContent, /^Turn active$/);
  vm.runInContext(`showLastSeenThreads("Unavailable")`, context);
  assert.equal(nodes.get("thread-observation-status").textContent, "Unavailable");
  assert.equal(nodes.get("thread-live").hidden, false);
});

test("a pending Threads read withdraws current phase and decision links until refreshed", async () => {
  const nodes = new Map();
  function node(tagName = "div") {
    return {tagName, hidden: false, textContent: "", children: [], classList: {toggle() {}},
      append(...children) {this.children.push(...children);},
      replaceChildren() {this.children = [];}, addEventListener() {}, setAttribute() {}};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) {if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id);},
    createElement: node};
  const thread = {threadRef: `backend-thread:${"a".repeat(64)}`,
    consumerRef: `gateway-consumer:${"b".repeat(64)}`, phase: "turn-active",
    latestFrontierDigest: null, planContextDigest: null};
  let resolveRead;
  const invoke = command => command === "get_preferences"
    ? Promise.resolve({skin: "verdant", orbPlacement: "center"})
    : command === "get_thread_snapshot"
      ? new Promise(resolve => {resolveRead = resolve;})
      : Promise.reject(new Error("hosted-rejoin.not-configured"));
  const snapshot = {schemaVersion: "are.companion-thread-observation/v1",
    scope: "gateway-backend-threads-not-host-activation", authorityEffect: "none",
    runtimeEpochId: "epoch-current", observedAtUnixMs: Date.now(), threadCount: 1,
    pageOffset: 0, nextOffset: null, snapshotDigest: "d".repeat(64),
    ongoingThreadCount: 1, omittedOngoingThreadCount: 0,
    degradedSteerThreadCount: 0, unknownDispatchCount: 0, recoveredDispatchCount: 0,
    truncated: false, threads: [thread]};
  const context = createUiContext({document, fixtureSnapshot: snapshot,
    globalThis: {__TAURI__: {core: {invoke}}}});
  vm.runInContext(app, context);
  vm.runInContext(`lastThreadSnapshot = fixtureSnapshot;
    lastThreadObservationAt = Date.now();
    paintThreadRows(lastThreadSnapshot.threads, lastThreadObservationAt);`, context);
  assert.equal(nodes.get("thread-list").children[0].children[1].textContent, "Turn active");
  assert.equal(nodes.get("thread-list").children[0].children.some(child => child.className === "text-link"), true);
  const pending = vm.runInContext("refreshThreadSnapshot()", context);
  assert.equal(nodes.get("thread-observation-status").textContent, "Reading…");
  assert.match(nodes.get("thread-list").children[0].children[1].textContent, /Last seen · phase was turn active/);
  assert.equal(nodes.get("thread-list").children[0].children.some(child => child.className === "text-link"), false);
  resolveRead({...snapshot, observedAtUnixMs: Date.now()});
  await pending;
  assert.equal(nodes.get("thread-observation-status").textContent, "Observed");
  assert.equal(nodes.get("thread-list").children[0].children[1].textContent, "Turn active");
  assert.equal(nodes.get("thread-list").children[0].children.some(child => child.className === "text-link"), true);
});

test("terminal Reasoning State labels preserve the actual completion outcome", () => {
  const document = {documentElement: {dataset: {page: "test"}}, getElementById: () => null};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  for (const [status, label] of [["completed", "Turn completed"], ["failed", "Turn failed"],
    ["interrupted", "Turn interrupted"], ["cancelled", "Turn cancelled"],
    ["unknown", "Turn outcome unknown"], [null, "Turn outcome unavailable"]]) {
    assert.equal(vm.runInContext(`threadPhaseLabel({phase: "turn-completed", lastCompletionStatus: ${JSON.stringify(status)}})`, context), label);
  }
  assert.equal(vm.runInContext('threadPhaseLabel({phase: "future-phase"})', context), "Phase unavailable");
});

test("unsupported gateway thread phase cannot become a current completed row", async () => {
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, {hidden: false, textContent: "", children: [], replaceChildren() { this.children = []; }});
      return nodes.get(id);
    }};
  const snapshot = {schemaVersion: "are.companion-thread-observation/v1",
    scope: "gateway-backend-threads-not-host-activation", authorityEffect: "none",
    runtimeEpochId: "epoch-future-phase", observedAtUnixMs: Date.now(), threadCount: 1,
    degradedSteerThreadCount: 0, unknownDispatchCount: 0, recoveredDispatchCount: 0,
    truncated: false, threads: [{threadRef: `backend-thread:${"a".repeat(64)}`,
      phase: "future-phase", lastCompletionStatus: null}]};
  const invoke = async () => snapshot;
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke}}}});
  vm.runInContext(app, context);
  await vm.runInContext("refreshThreadSnapshot()", context);
  assert.equal(nodes.get("thread-observation-status").textContent, "Incompatible");
  assert.equal(nodes.get("thread-live").hidden, true);
  assert.equal(nodes.get("thread-list")?.children.length ?? 0, 0);
});

test("recovered unsettled Reasoning State is visibly uncertain, not active or completed", () => {
  const nodes = new Map();
  function node() {
    return {hidden: false, textContent: "", children: [], classList: {toggle() {}},
      append(...children) { this.children.push(...children); },
      replaceChildren() { this.children = []; }};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); },
    createElement: () => node()};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  vm.runInContext(`paintThreadRows([{threadRef: "a".repeat(64), phase: "recovery-unverified",
    latestFrontierDigest: null, planContextDigest: null, recoveryHostStatus: "interrupted",
    recoveryHostObservationDigest: "e".repeat(64)}], Date.now())`, context);
  assert.equal(nodes.get("thread-list").children[0].children[1].textContent, "Recovery unverified");
  assert.match(nodes.get("thread-list").children[0].children.find(child => child.className === 'thread-recovery-warning').textContent,
    /Exact host history for this turn: interrupted.*ARE semantic completion is unverified/);
});

for (const hostStatus of ["interrupted", "completed"]) test(`checkpointed ${hostStatus} host recovery is distinct from an ARE completion frontier`, () => {
  const nodes = new Map();
  function node() {
    return {hidden: false, textContent: "", children: [], classList: {toggle() {}},
      append(...children) { this.children.push(...children); },
      replaceChildren() { this.children = []; }};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); },
    createElement: () => node()};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  vm.runInContext(`paintThreadRows([{threadRef: "a".repeat(64), phase: "recovery-terminal",
    latestFrontierDigest: null, planContextDigest: null, recoveryHostStatus: ${JSON.stringify(hostStatus)},
    recoveryHostObservationDigest: "e".repeat(64)}], Date.now())`, context);
  const card = nodes.get("thread-list").children[0];
  assert.equal(card.children[1].textContent, "Recovered host terminal");
  assert.equal(card.children[3].textContent, "No completed frontier observed yet");
  assert.match(card.children.find(child => child.className === 'thread-recovery-warning').textContent, hostStatus === "completed"
    ? /Exact host history for this turn: completed.*ARE did not observe its completion notification.*No semantic completion, Evolution signal, completion frontier, or automatic successor/
    : /Exact host history for this turn: interrupted.*without a completion frontier or automatic retry/);
});

test("marked host recovery is labeled as returned-history observation, not accepted-response proof", () => {
  const nodes = new Map();
  function node() {
    return {hidden: false, textContent: "", children: [], classList: {toggle() {}},
      append(...children) { this.children.push(...children); },
      replaceChildren() { this.children = []; }};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); },
    createElement: () => node()};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  vm.runInContext(`paintThreadRows([{threadRef: "a".repeat(64), phase: "recovery-terminal",
    latestFrontierDigest: null, planContextDigest: null, acceptedTurnStartCount: 0,
    verifiedHostTurnCount: 0, markedHostTurnCount: 1, acceptedSteerCount: 0,
    completedCompactionItemCount: 0, recoveryHostStatus: "completed",
    recoveryHostObservationDigest: "e".repeat(64)}], Date.now())`, context);
  const card = nodes.get("thread-list").children[0];
  assert.match(threadReceipt(card).textContent, /1 marked host-turn observation/);
  assert.match(card.children.find(child => child.className === 'thread-recovery-warning').textContent, /A matching marker was observed in returned host history: completed/);
  assert.doesNotMatch(card.children.find(child => child.className === 'thread-recovery-warning').textContent, /restored ARE control/);
});

test("Threads distinguishes accepted compaction, native completion, and history recovery", () => {
  const nodes = new Map();
  function node() {
    return {hidden: false, textContent: "", children: [], classList: {toggle() {}},
      append(...children) { this.children.push(...children); },
      replaceChildren() { this.children = []; }};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); },
    createElement: () => node()};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  vm.runInContext(`paintThreadRows([{threadRef: "a".repeat(64), phase: "turn-completed",
    latestFrontierDigest: null, planContextDigest: null, acceptedTurnStartCount: 1,
    verifiedHostTurnCount: 1, markedHostTurnCount: 0, acceptedSteerCount: 0,
    acceptedCompactionTurnCount: 1, completedCompactionItemCount: 0,
    recoveredCompactionCount: 1}], Date.now())`, context);
  const summary = threadReceipt(nodes.get("thread-list").children[0]).textContent;
  assert.match(summary, /1 accepted compaction turn · 0 native completed compaction items · 1 recovered completed compaction from host history/);
  assert.match(summary, /Acceptance alone does not prove a completed compaction/);
});

test("Threads separates confirmed gateway recovery from marker evidence and desktop activation", async () => {
  const nodes = new Map();
  function node() {
    return {hidden: false, textContent: "", children: [], classList: {toggle() {}},
      append(...children) { this.children.push(...children); },
      replaceChildren() { this.children = []; }, addEventListener() {}, setAttribute() {}};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); },
    createElement: () => node()};
  const snapshot = {schemaVersion: "are.companion-thread-observation/v1",
    scope: "gateway-backend-threads-not-host-activation", authorityEffect: "none",
    runtimeEpochId: "epoch-confirmed", observedAtUnixMs: Date.now(), threadCount: 1,
    pageOffset: 0, nextOffset: null, snapshotDigest: "d".repeat(64),
    ongoingThreadCount: 0, omittedOngoingThreadCount: 0,
    degradedSteerThreadCount: 0, unknownDispatchCount: 0,
    unknownHostedEffectDispatchCount: 0, unknownThreadCreationCount: 0,
    acceptedUnresolvedTurnCount: 0, recoveredDispatchCount: 1,
    truncated: false, threads: [{threadRef: `backend-thread:${"a".repeat(64)}`,
      consumerRef: `gateway-consumer:${"b".repeat(64)}`, phase: "turn-completed",
      latestFrontierDigest: "c".repeat(64), lastCompletionStatus: "completed",
      planContextDigest: null, recoveredDispatchCount: 1}]};
  const invoke = async () => snapshot;
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke}}}});
  vm.runInContext(app, context);
  await vm.runInContext("refreshThreadSnapshot()", context);
  assert.equal(nodes.get("thread-observation-status").textContent, "Observed");
  assert.equal(nodes.get("thread-recovery-details").open, undefined);
  assert.match(nodes.get("thread-recovery-summary").textContent, /1 confirmed gateway recovery · no unresolved outcomes reported/);
  assert.match(nodes.get("thread-dispatch-status").textContent, /1 gateway dispatch recovery was durably confirmed/);
  assert.match(nodes.get("thread-list").children[0].children.find(child => child.className === 'thread-confirmed-recovery').textContent,
    /gateway dispatch recovery was durably confirmed.*not a new completion frontier or desktop-task activation/);
  snapshot.recoveredDispatchCount = null;
  snapshot.threads[0].recoveredDispatchCount = null;
  await vm.runInContext("refreshThreadSnapshot()", context);
  assert.match(nodes.get("thread-dispatch-status").textContent, /Confirmed dispatch recovery is not reported/);
});

test("Threads identifies unresolved creation separately without inventing a thread row or safe retry", async () => {
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, {hidden: false, textContent: "", children: [],
        replaceChildren() { this.children = []; }});
      return nodes.get(id);
    }};
  const snapshot = {schemaVersion: "are.companion-thread-observation/v1",
    scope: "gateway-backend-threads-not-host-activation", authorityEffect: "none",
    runtimeEpochId: "epoch-unknown-creation", observedAtUnixMs: Date.now(), threadCount: 0,
    pageOffset: 0, nextOffset: null, snapshotDigest: "d".repeat(64),
    ongoingThreadCount: 0, omittedOngoingThreadCount: 0,
    degradedSteerThreadCount: 0, unknownDispatchCount: 2, unknownThreadCreationCount: 1,
    acceptedUnresolvedTurnCount: 1,
    recoveredDispatchCount: 0, truncated: false, threads: []};
  const invoke = async () => snapshot;
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke}}}});
  vm.runInContext(app, context);
  await vm.runInContext("refreshThreadSnapshot()", context);
  assert.equal(nodes.get("thread-observation-status").textContent, "Attention");
  assert.equal(nodes.get("thread-recovery-details").open, true);
  assert.match(nodes.get("thread-recovery-summary").textContent, /Gateway continuity needs attention/);
  assert.match(nodes.get("thread-creation-status").textContent, /1 new or forked thread creation request has an unknown backend outcome.*No thread identity or safe retry/);
  assert.match(nodes.get("thread-dispatch-status").textContent,
    /1 unresolved turn start has a durable host-acceptance receipt.*not ARE completion or permission to retry/);
  assert.equal(nodes.get("thread-live").hidden, true);
  assert.equal(nodes.get("thread-list")?.children.length ?? 0, 0);

  delete snapshot.unknownThreadCreationCount;
  delete snapshot.acceptedUnresolvedTurnCount;
  await vm.runInContext("refreshThreadSnapshot()", context);
  assert.match(nodes.get("thread-creation-status").textContent, /not reported by this gateway version/);
  assert.match(nodes.get("thread-dispatch-status").textContent, /not separately reported by this version/);
  snapshot.acceptedUnresolvedTurnCount = 3;
  await vm.runInContext("refreshThreadSnapshot()", context);
  assert.equal(nodes.get("thread-observation-status").textContent, "Incompatible");
  snapshot.acceptedUnresolvedTurnCount = null;
  snapshot.unknownThreadCreationCount = 3;
  await vm.runInContext("refreshThreadSnapshot()", context);
  assert.equal(nodes.get("thread-observation-status").textContent, "Incompatible");
  assert.equal(nodes.get("thread-creation-status").textContent, "Thread-creation outcomes are not currently observed.");
});

test("Threads shows unresolved hosted-effect dispatches without claiming host execution or safe retry", async () => {
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, {hidden: false, textContent: "", children: [],
        replaceChildren() { this.children = []; }});
      return nodes.get(id);
    }};
  const snapshot = {schemaVersion: "are.companion-thread-observation/v1",
    scope: "gateway-backend-threads-not-host-activation", authorityEffect: "none",
    runtimeEpochId: "epoch-effect-unknown", observedAtUnixMs: Date.now(), threadCount: 0,
    pageOffset: 0, nextOffset: null, snapshotDigest: "e".repeat(64),
    ongoingThreadCount: 0, omittedOngoingThreadCount: 0,
    degradedSteerThreadCount: 0, unknownDispatchCount: 1,
    unknownHostedEffectDispatchCount: 1, recoveredDispatchCount: 0,
    truncated: false, threads: []};
  const invoke = async () => snapshot;
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke}}}});
  vm.runInContext(app, context);
  await vm.runInContext("refreshThreadSnapshot()", context);
  assert.equal(nodes.get("thread-observation-status").textContent, "Attention");
  assert.match(nodes.get("thread-hosted-effect-status").textContent,
    /1 hosted-effect dispatch has an unresolved gateway outcome.*host may or may not have executed it.*not a safe-retry signal/);
  assert.equal(nodes.get("thread-live").hidden, true);
  snapshot.unknownHostedEffectDispatchCount = 2;
  await vm.runInContext("refreshThreadSnapshot()", context);
  assert.equal(nodes.get("thread-observation-status").textContent, "Incompatible");
  assert.equal(nodes.get("thread-hosted-effect-status").textContent,
    "Hosted-effect dispatch outcomes are not currently observed.");
  delete snapshot.unknownHostedEffectDispatchCount;
  await vm.runInContext("refreshThreadSnapshot()", context);
  assert.match(nodes.get("thread-hosted-effect-status").textContent,
    /not reported by this gateway version/);
});

test("a matching thread row labels unresolved hosted effects as gateway facts and ages them out", () => {
  const nodes = new Map();
  function node() {
    return {hidden: false, textContent: "", children: [], classList: {toggle() {}},
      append(...children) { this.children.push(...children); },
      replaceChildren() { this.children = []; }};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); },
    createElement: () => node()};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  const row = {threadRef: `backend-thread:${"a".repeat(64)}`, phase: "turn-active",
    latestFrontierDigest: null, planContextDigest: null,
    unknownHostedEffectDispatchCount: 1};
  vm.runInContext(`paintThreadRows([${JSON.stringify(row)}], Date.now())`, context);
  const current = nodes.get("thread-list").children[0].children.map(child => child.textContent).join(" ");
  assert.match(current, /1 hosted-effect dispatch has an unresolved gateway outcome for this backend thread.*Host execution is unknown.*not permission to retry/);
  vm.runInContext(`paintThreadRows([${JSON.stringify(row)}], Date.now(), true)`, context);
  const stale = nodes.get("thread-list").children[0].children.map(child => child.textContent).join(" ");
  assert.match(stale, /Last seen · 1 hosted-effect dispatch has an unresolved gateway outcome/);
});

test("Threads discloses when bounded observation omits ongoing backend threads", async () => {
  const nodes = new Map();
  function node() {
    return {hidden: false, textContent: "", children: [], classList: {toggle() {}},
      append(...children) { this.children.push(...children); },
      replaceChildren() { this.children = []; }, addEventListener() {}, setAttribute() {}};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); },
    createElement: () => node()};
  const snapshot = {schemaVersion: "are.companion-thread-observation/v1",
    scope: "gateway-backend-threads-not-host-activation", authorityEffect: "none",
    runtimeEpochId: "epoch-bounded", observedAtUnixMs: Date.now(), threadCount: 40,
    pageOffset: 0, nextOffset: 32, snapshotDigest: "d".repeat(64),
    ongoingThreadCount: 40, omittedOngoingThreadCount: 8,
    degradedSteerThreadCount: 0, unknownDispatchCount: 0, recoveredDispatchCount: 0,
    truncated: true, threads: Array.from({length: 32}, (_, index) => ({
      threadRef: `backend-thread:${index.toString(16).padStart(64, "0")}`,
      consumerRef: `gateway-consumer:${"a".repeat(64)}`, phase: "turn-active",
      latestFrontierDigest: null, planContextDigest: null}))};
  const invoke = async () => snapshot;
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke}}}});
  vm.runInContext(app, context);
  await vm.runInContext("refreshThreadSnapshot()", context);
  assert.equal(nodes.get("thread-observation-status").textContent, "Attention");
  assert.match(nodes.get("thread-truncation").textContent,
    /8 ongoing threads are on other pages.*use page controls/);
  assert.equal(nodes.get("thread-truncation").hidden, false);
  snapshot.omittedOngoingThreadCount = 7;
  await vm.runInContext("refreshThreadSnapshot()", context);
  assert.equal(nodes.get("thread-observation-status").textContent, "Incompatible");
});

test("Threads can inspect a second bounded page and rejects a changed snapshot", async () => {
  const nodes = new Map();
  function node() {
    return {hidden: false, textContent: "", children: [], classList: {toggle() {}},
      append(...children) { this.children.push(...children); }, replaceChildren() { this.children = []; },
      addEventListener() {}, setAttribute() {}, focus() { document.activeElement = this; }};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); },
    createElement: () => node()};
  const digest = "d".repeat(64);
  let changed = false;
  let holdRead = false;
  let releaseRead;
  const calls = [];
  const invoke = async (command, options) => {
    if (command === "get_hosted_rejoin_snapshot") throw new Error("hosted-rejoin.not-configured");
    calls.push(options);
    if (holdRead) await new Promise(resolve => { releaseRead = resolve; });
    if (changed) throw new Error("thread.observation-source-changed");
    const page = options.offset;
    const count = page === 0 ? 32 : 8;
    return {schemaVersion: "are.companion-thread-observation/v1",
      scope: "gateway-backend-threads-not-host-activation", authorityEffect: "none",
      runtimeEpochId: "epoch-pages", observedAtUnixMs: Date.now(), threadCount: 40,
      pageOffset: page, nextOffset: page === 0 ? 32 : null, snapshotDigest: digest,
      ongoingThreadCount: 40, omittedOngoingThreadCount: 40 - count,
      degradedSteerThreadCount: 0, unknownDispatchCount: 0, recoveredDispatchCount: 0,
      truncated: true, threads: Array.from({length: count}, (_, index) => ({
        threadRef: `backend-thread:${(page + index).toString(16).padStart(64, "0")}`,
        consumerRef: `gateway-consumer:${"a".repeat(64)}`, phase: "turn-active",
        latestFrontierDigest: null, planContextDigest: null}))};
  };
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke}}}});
  vm.runInContext(app, context);
  await vm.runInContext("refreshThreadSnapshot()", context);
  assert.equal(nodes.get("thread-page-next").disabled, false);
  assert.equal(nodes.get("thread-page-range").textContent, "Showing 1–32 of 40 backend threads");
  let rangeWrites = 0;
  const range = nodes.get("thread-page-range");
  let rangeText = range.textContent;
  Object.defineProperty(range, "textContent", {
    get() { return rangeText; },
    set(value) { rangeWrites++; rangeText = value; },
  });
  await vm.runInContext("refreshThreadSnapshot()", context);
  assert.equal(rangeWrites, 0, "A same-page automatic refresh must not repeat the live announcement.");
  document.activeElement = nodes.get("thread-page-next");
  holdRead = true;
  const secondPageRead = vm.runInContext(`refreshThreadSnapshot(32, "${digest}")`, context);
  assert.equal(document.activeElement, nodes.get("thread-page-reset"),
    "A pending read must keep focus on an enabled pager control.");
  assert.equal(nodes.get("thread-observation-status").textContent, "Reading…");
  assert.equal(nodes.get("thread-page-next").disabled, true);
  holdRead = false;
  releaseRead();
  await secondPageRead;
  assert.equal(calls.at(-1).offset, 32);
  assert.equal(calls.at(-1).snapshotDigest, digest);
  assert.equal(nodes.get("thread-list").children.length, 8);
  assert.equal(nodes.get("thread-page-next").disabled, true);
  assert.equal(range.textContent, "Showing 33–40 of 40 backend threads");
  assert.equal(document.activeElement, nodes.get("thread-page-prev"));
  document.activeElement = nodes.get("thread-page-prev");
  await vm.runInContext(`refreshThreadSnapshot(0, "${digest}")`, context);
  assert.equal(calls.at(-1).offset, 0);
  assert.equal(calls.at(-1).snapshotDigest, digest);
  assert.equal(nodes.get("thread-list").children.length, 32);
  assert.equal(range.textContent, "Showing 1–32 of 40 backend threads");
  assert.equal(document.activeElement, nodes.get("thread-page-next"));
  holdRead = true;
  const backgroundRead = vm.runInContext(`refreshThreadSnapshot(0, "${digest}")`, context);
  assert.equal(document.activeElement, nodes.get("thread-page-reset"));
  document.activeElement = nodes.get("unrelated-control");
  holdRead = false;
  releaseRead();
  await backgroundRead;
  assert.equal(document.activeElement, nodes.get("unrelated-control"),
    "A completed read must not take focus from another control chosen during the wait.");
  document.activeElement = nodes.get("thread-page-next");
  holdRead = true;
  const beforeFreshStart = calls.length;
  const pagedRead = vm.runInContext(`refreshThreadSnapshot(32, "${digest}")`, context);
  assert.equal(document.activeElement, nodes.get("thread-page-reset"));
  vm.runInContext("requestThreadFreshStart()", context);
  vm.runInContext("requestThreadFreshStart()", context);
  assert.equal(nodes.get("thread-observation-status").textContent, "Reading… · Start fresh queued");
  holdRead = false;
  releaseRead();
  await pagedRead;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, beforeFreshStart + 2,
    "Repeated Start fresh actions must coalesce into one new read after the pending page.");
  assert.equal(calls.at(-1).offset, 0);
  assert.equal(calls.at(-1).snapshotDigest, null);
  assert.equal(range.textContent, "Showing 1–32 of 40 backend threads");
  assert.equal(document.activeElement, nodes.get("thread-page-reset"),
    "The user's Start fresh action must not return focus to the older page action.");
  document.activeElement = nodes.get("thread-page-next");
  changed = true;
  await vm.runInContext(`refreshThreadSnapshot(0, "${digest}")`, context);
  assert.equal(nodes.get("thread-observation-status").textContent, "Source changed");
  assert.match(nodes.get("thread-observation-source").textContent, /select Start fresh/);
  assert.equal(nodes.get("thread-page-next").disabled, true);
  assert.equal(document.activeElement, nodes.get("thread-page-reset"));
});

function disappearingPagerFixture() {
  const nodes = new Map();
  const document = {activeElement: {}, documentElement: {dataset: {page: "test"}},
    getElementById(id) {
      if (!nodes.has(id)) {
        const value = {hidden: false, textContent: "", children: [], classList: {toggle() {}},
          append(...children) {this.children.push(...children);}, replaceChildren() {this.children = [];},
          addEventListener() {}, setAttribute() {}, focus() {document.activeElement = this;}};
        if (id === "thread-pagination") {
          let hidden = false;
          Object.defineProperty(value, "hidden", {get: () => hidden, set(next) {
            hidden = next;
            if (next && ["thread-page-prev", "thread-page-next", "thread-page-reset"]
              .some(control => nodes.get(control) === document.activeElement)) document.activeElement = {};
          }});
        }
        nodes.set(id, value);
      }
      return nodes.get(id);
    },
    createElement() {return {children: [], classList: {toggle() {}}, append(...children) {this.children.push(...children);},
      setAttribute() {}, addEventListener() {}};},
  };
  let total = 40, holdRead = false, releaseRead;
  const invoke = async (command, {offset = 0} = {}) => {
    if (command === "get_hosted_rejoin_snapshot") throw new Error("hosted-rejoin.not-configured");
    if (holdRead) await new Promise(resolve => {releaseRead = resolve;});
    const count = Math.min(32, total - offset);
    return {schemaVersion: "are.companion-thread-observation/v1",
      scope: "gateway-backend-threads-not-host-activation", authorityEffect: "none",
      runtimeEpochId: "epoch-focus", observedAtUnixMs: Date.now(), threadCount: total,
      pageOffset: offset, nextOffset: offset + 32 < total ? offset + 32 : null,
      snapshotDigest: "d".repeat(64), ongoingThreadCount: total, omittedOngoingThreadCount: total - count,
      degradedSteerThreadCount: 0, unknownDispatchCount: 0, recoveredDispatchCount: 0,
      truncated: total > 32, threads: Array.from({length: count}, (_, index) => ({
        threadRef: `backend-thread:${(offset + index).toString(16).padStart(64, "0")}`,
        consumerRef: `gateway-consumer:${"a".repeat(64)}`, phase: "turn-active",
        latestFrontierDigest: null, planContextDigest: null}))};
  };
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke}}}});
  document.getElementById("refresh");
  vm.runInContext(app, context);
  return {nodes, document, context, setCount(count) {total = count;}, hold() {holdRead = true;},
    release() {holdRead = false; releaseRead();},
    read(offset = 0) {return vm.runInContext(`refreshThreadSnapshot(${offset}, null)`, context);}};
}

for (const control of ["thread-page-next", "thread-page-prev", "thread-page-reset"])
  for (const count of [0, 1, 32]) test(`Threads keeps focus visible after pagination disappears: ${control}, ${count} rows`, async () => {
    const fixture = disappearingPagerFixture();
    await fixture.read(control === "thread-page-prev" ? 32 : 0);
    assert.equal(fixture.nodes.get("thread-observation-status").textContent, "Attention");
    fixture.document.activeElement = fixture.nodes.get(control);
    fixture.setCount(count);
    await fixture.read();
    assert.equal(fixture.nodes.get("thread-pagination").hidden, true);
    assert.equal(fixture.document.activeElement, fixture.nodes.get("refresh"),
      "Focus from disappearing pagination must move to the stable visible read-only Refresh control.");
  });

test("Threads preserves another control chosen during a read when pagination disappears", async () => {
  const fixture = disappearingPagerFixture();
  await fixture.read();
  assert.equal(fixture.nodes.get("thread-observation-status").textContent, "Attention");
  fixture.document.activeElement = fixture.nodes.get("thread-page-next");
  fixture.hold();
  const reading = fixture.read();
  assert.equal(fixture.document.activeElement, fixture.nodes.get("thread-page-reset"));
  const other = fixture.document.getElementById("unrelated-control");
  fixture.document.activeElement = other;
  fixture.setCount(1);
  fixture.release();
  await reading;
  assert.equal(fixture.nodes.get("thread-pagination").hidden, true);
  assert.equal(fixture.document.activeElement, other, "Automatic source changes must not steal unrelated focus.");
});

test("an expired zero-record thread snapshot is stale, not a current no-records claim", () => {
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, {hidden: false, textContent: ""}); return nodes.get(id); }};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  vm.runInContext(`lastThreadObservationAt = Date.now() - 11000;
    lastThreadSnapshot = {threadCount: 0, threads: []}; expireThreadObservation();`, context);
  assert.equal(nodes.get("thread-observation-status").textContent, "Stale");
  assert.equal(nodes.get("thread-live").hidden, true);
  assert.equal(nodes.get("thread-empty").hidden, false);
  assert.match(nodes.get("thread-empty-detail").textContent, /present state is unknown/);
});

test("adapter, decision and Evolution observations age out independently", () => {
  const nodes = new Map();
  function node() {
    return {hidden: false, textContent: "", children: [], replaceChildren() { this.children = []; }};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); }};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  vm.runInContext(`lastAdapterObservationAt = Date.now() - 11000; adapterObservationCurrent = true;
    lastDecisionObservationAt = Date.now() - 11000; decisionObservationCurrent = true;
    lastEvolutionObservationAt = Date.now() - 11000; evolutionObservationCurrent = true;
    lastEvolutionSignalObservationAt = Date.now() - 11000; evolutionSignalObservationCurrent = true;
    expireOtherObservations();`, context);
  for (const id of ["adapter-observation-status", "decision-observation-status", "evolution-observation-status", "evolution-signal-status"]) {
    assert.equal(nodes.get(id).textContent, "Stale", id);
  }
  for (const id of ["diagnostic-adapter-posture", "diagnostic-decision-posture", "diagnostic-evolution-posture", "diagnostic-evolution-signal-posture"]) {
    assert.equal(nodes.get(id).textContent, "Stale", id);
  }
  assert.match(nodes.get("diagnostic-evolution-signal-detail").textContent, /candidate-inbox reading expired/);
  for (const id of ["adapter-live", "decision-live", "evolution-live"]) assert.equal(nodes.get(id).hidden, true, id);
  assert.equal(nodes.get("overview-adapter-title").textContent, "Observation stale");
  assert.equal(nodes.get("evolution-signal-count").textContent, "—");
  assert.equal(nodes.get("evolution-signal-teaser-status").textContent, "Stale");
  assert.equal(nodes.get("evolution-signal-teaser-count").textContent, "No current count");
});

test("an already expired adapter snapshot cannot become a current ready claim", async () => {
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, {hidden: false, textContent: ""}); return nodes.get(id); }};
  const staleSnapshot = {schemaVersion: "are.companion-adapter-observation/v1", authorityEffect: "none",
    hostTaskControlStatus: "unverified", sessionFaultStatus: "not-observed", runtimeEpochId: "gateway-epoch-a", observedAtUnixMs: Date.now() - 11000,
    selectedBackendAdapterId: "codex", clientLinkStatus: "connected", gatewayStatus: "running",
    backendStatus: "ready", selectedPathStatus: "ready", backendCapabilities: {turnStart: "supported", turnInterrupt: "supported",
      turnSteer: "supported", threadResume: "supported", threadCompact: "supported",
      historyPersistence: "durable", effectRequests: "supported"}};
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke: async () => staleSnapshot}}}});
  vm.runInContext(app, context);
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Stale");
  assert.equal(nodes.get("adapter-live").hidden, true);
  assert.equal(nodes.get("overview-adapter-title").textContent, "Observation unavailable");
});

test("Adapters shows every declared DSH operation without claiming exact-host control", async () => {
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, {hidden: false, textContent: ""}); return nodes.get(id); }};
  const snapshot = {schemaVersion: "are.companion-adapter-observation/v1", authorityEffect: "none",
    hostTaskControlStatus: "unverified", sessionFaultStatus: "observed", sessionQuarantineStatus: "not-observed",
    runtimeEpochId: "gateway-epoch-a", observedAtUnixMs: Date.now(),
    selectedBackendAdapterId: "deepseek-harness-headless/v1", clientLinkStatus: "connected", gatewayStatus: "running",
    backendStatus: "ready", selectedPathStatus: "ready", backendCapabilities: {turnStart: "supported", turnInterrupt: "supported",
      turnSteer: "unsupported", threadResume: "supported", threadCompact: "unsupported",
      historyPersistence: "ephemeral", effectRequests: "unsupported"}};
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke: async () => snapshot}}}});
  vm.runInContext(app, context);
  await vm.runInContext("refreshAdapterSnapshot()", context);
  for (const id of ["adapter-turn-start", "adapter-interrupt", "adapter-steering", "adapter-resume",
    "adapter-compaction", "adapter-effects", "adapter-history"]) assert.match(html, new RegExp(`id="${id}"`));
  assert.equal(nodes.get("adapter-turn-start").textContent, "supported");
  assert.equal(nodes.get("adapter-interrupt").textContent, "supported");
  assert.equal(nodes.get("adapter-steering").textContent, "unsupported");
  assert.equal(nodes.get("adapter-compaction").textContent, "unsupported");
  assert.equal(nodes.get("adapter-effects").textContent, "unsupported");
  assert.equal(nodes.get("adapter-host-control-state").textContent, "unverified");
  assert.equal(nodes.get("adapter-session-fault-state").textContent, "observed");
  assert.equal(nodes.get("adapter-session-quarantine-state").textContent, "not-observed");
  assert.equal(nodes.get("adapter-host-method-policy").textContent, "Not reported");
  assert.equal(nodes.get("adapter-live").hidden, false);
  assert.equal(nodes.get("overview-adapter-title").textContent, "Gateway stop observed");
  assert.match(nodes.get("overview-adapter-technical").textContent, /Desktop task control: unverified/);
  assert.match(nodes.get("overview-adapter-detail").textContent, /not established as ARE-managed/);
  snapshot.sessionFaultStatus = "not-observed";
  snapshot.sessionQuarantineStatus = "observed";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-session-quarantine-state").textContent, "observed");
  assert.equal(nodes.get("overview-adapter-title").textContent, "Gateway stop observed");
  snapshot.sessionQuarantineStatus = "invalid";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Incompatible");
  snapshot.sessionQuarantineStatus = "observed";
  snapshot.backendCapabilities.turnInterrupt = "yes";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Incompatible");
  assert.equal(nodes.get("adapter-live").hidden, true);
});

test("Adapters labels a restricted DSH Web Host without claiming browser or desktop control", async () => {
  assert.match(html, /id="dsh-agent-observed-at"/u);
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, {hidden: false, textContent: ""}); return nodes.get(id); }};
  const snapshot = {schemaVersion: "are.companion-adapter-observation/v1", authorityEffect: "none",
    source: "dsh-web-host-process", observationTransport: "local-ipc",
    runtimeEpochId: "dsh-web-host-epoch", observedAtUnixMs: Date.now(),
    selectedBackendAdapterId: "deepseek-harness-web/are-v1",
    gatewayStatus: "running", clientLinkStatus: "not-observed", backendStatus: "running",
    selectedPathStatus: "not-observed", hostTaskControlStatus: "unverified",
    sessionFaultStatus: "not-observed", sessionQuarantineStatus: "not-observed",
    dshWebActivity: {status: "observed", activeAgentCount: 2,
      retainedModelEntryCount: 3, retainedTurnTerminalCount: 1,
      omittedAgentCount: 1, agents: [{threadRef: `backend-thread:${"a".repeat(64)}`,
        lastTurnEvidence: "terminal-retained", nativeTurnState: "closed-observed",
        arePreparation: {status: "route-context-prepared", routeId: "CA2-ROUTE-IMPLEMENT"}}]},
    backendCapabilities: {turnStart: "supported", turnInterrupt: "supported",
      turnSteer: "supported", threadResume: "supported", threadCompact: "unsupported",
      effectRequests: "unsupported", historyPersistence: "durable"}};
  let nextAdapterRead = null;
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke: async method =>
    method === 'get_adapter_snapshot' && nextAdapterRead ? nextAdapterRead : snapshot}}}});
  vm.runInContext(app, context);
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.match(nodes.get("adapter-observation-source").textContent, /restricted DSH Web Host/u,
    `adapter posture: ${nodes.get("adapter-observation-status").textContent}`);
  assert.match(nodes.get("adapter-observation-source").textContent, /browser connection not observed/u);
  assert.equal(nodes.get("adapter-client-state").textContent, "not-observed");
  assert.equal(nodes.get("adapter-backend-state").textContent, "running");
  assert.equal(nodes.get("adapter-host-control-state").textContent, "unverified");
  assert.equal(nodes.get("adapter-dsh-activity").hidden, false);
  assert.equal(nodes.get("adapter-dsh-active-agents").textContent, "2");
  assert.equal(nodes.get("adapter-dsh-model-entries").textContent, "3");
  assert.equal(nodes.get("adapter-dsh-turn-terminals").textContent, "1");
  assert.equal(nodes.get("dsh-agent-state").hidden, false);
  assert.equal(nodes.get('dsh-agent-source-status').hidden, false);
  assert.match(nodes.get('dsh-agent-source-status').textContent, /DSH Host owner · Observed.*Separate from the gateway thread source/u);
  assert.match(nodes.get("dsh-agent-observed-at").textContent, /^Host observation · /u);
  assert.match(nodes.get("dsh-agent-state-list").textContent,
    /Agent aaaaaaaa · latest plan-head read not reported · latest retained ARE route\/context preparation · CA2-ROUTE-IMPLEMENT · model-entry correlation not reported · native turn closed at observation · terminal event retained/u);
  const learningAgent = snapshot.dshWebActivity.agents[0];
  assert.match(nodes.get('dsh-agent-state-list').textContent, /Feedback · not reported by this source/u);
  const learningSummary = {schema_version: 'are.learning-feedback-observation/v1', source: 'learning-owner',
    binding_ref: 'a'.repeat(64), status: 'observed', mode: 'observe', durability: 'append-only-file-fsync',
    state_digest: 'b'.repeat(64), checkpoint_digest: 'c'.repeat(64), pending_feedback_count: 2,
    retained_lesson_count: 1, disabled_lesson_count: 0, dispatched_application_count: 0,
    evaluated_application_count: 0, authority_effect: 'none', observation_digest: 'd'.repeat(64)};
  learningAgent.learningFeedback = learningSummary;
  await vm.runInContext('refreshAdapterSnapshot()', context);
  assert.match(nodes.get('dsh-agent-state-list').textContent, /Feedback · 2 pending review · 1 retained lessons · policy observe/u);
  assert.equal(nodes.get('evolution-dsh-feedback-status').textContent, 'Observed Agents');
  assert.match(nodes.get('evolution-dsh-feedback-list').textContent, /2 pending review · 1 retained lessons/u);
  assert.match(nodes.get('evolution-dsh-feedback-list').textContent, /1 more active Agents not shown; no global feedback total/u);
  assert.match(nodes.get('evolution-dsh-feedback-source').textContent, /Authenticated DSH Host adapter.*epoch dsh-web-host-epoch/u);
  let completeRead;
  nextAdapterRead = new Promise(resolve => {completeRead = resolve;});
  const pendingRead = vm.runInContext('refreshAdapterSnapshot()', context);
  assert.equal(nodes.get('dsh-agent-state').hidden, true);
  assert.match(nodes.get('dsh-agent-source-status').textContent, /DSH Host owner · Reading…/u);
  assert.equal(nodes.get('evolution-dsh-feedback-status').textContent, 'Reading…');
  assert.doesNotMatch(nodes.get('evolution-dsh-feedback-list').textContent, /2 pending review/u);
  completeRead(snapshot);
  await pendingRead;
  nextAdapterRead = null;
  assert.match(nodes.get('evolution-dsh-feedback-list').textContent, /2 pending review/u);
  const differentSource = {...snapshot, source: 'gateway-in-process', selectedBackendAdapterId: 'deepseek-harness-headless/v1'};
  delete differentSource.dshWebActivity;
  nextAdapterRead = Promise.resolve(differentSource);
  await vm.runInContext('refreshAdapterSnapshot()', context);
  assert.equal(nodes.get('evolution-dsh-feedback-status').textContent, 'Not reported by this source');
  assert.equal(nodes.get('dsh-agent-source-status').hidden, true);
  assert.doesNotMatch(nodes.get('evolution-dsh-feedback-list').textContent, /2 pending review/u);
  nextAdapterRead = null;
  await vm.runInContext('refreshAdapterSnapshot()', context);
  for (const changes of [{private_note: 'private'}, {pending_feedback_count: -1},
    {disabled_lesson_count: 2}, {evaluated_application_count: 1}, {status: 'disabled'}]) {
    learningAgent.learningFeedback = {...learningSummary, ...changes};
    await vm.runInContext('refreshAdapterSnapshot()', context);
    assert.equal(nodes.get('adapter-observation-status').textContent, 'Incompatible');
    assert.equal(nodes.get('dsh-agent-source-status').hidden, false);
    assert.match(nodes.get('dsh-agent-source-status').textContent, /DSH Host owner · Incompatible/u);
    assert.equal(nodes.get('dsh-agent-state').hidden, true);
    assert.doesNotMatch(nodes.get('evolution-dsh-feedback-list').textContent, /2 pending review/u);
  }
  learningAgent.learningFeedback = null;
  await vm.runInContext('refreshAdapterSnapshot()', context);
  assert.equal(nodes.get('adapter-observation-status').textContent, 'Incompatible');
  for (const [status, label] of [['disabled', 'learning disabled'],
    ['unavailable', 'checkpoint unavailable; no current counts'], ['no-records', 'no owner records']]) {
    learningAgent.learningFeedback = {...learningSummary, status, mode: status === 'no-records' ? 'observe' : null,
      durability: null, state_digest: null, checkpoint_digest: null,
      ...Object.fromEntries(['pending_feedback_count', 'retained_lesson_count', 'disabled_lesson_count',
        'dispatched_application_count', 'evaluated_application_count'].map(key => [key, status === 'no-records' ? 0 : null]))};
    await vm.runInContext('refreshAdapterSnapshot()', context);
    assert.equal(nodes.get('dsh-agent-state').hidden, false);
    assert.ok(nodes.get('dsh-agent-state-list').textContent.includes(label));
    assert.doesNotMatch(nodes.get('dsh-agent-state-list').textContent, /2 pending review/u);
  }
  learningAgent.learningFeedback = learningSummary;
  await vm.runInContext('refreshAdapterSnapshot()', context);
  vm.runInContext('lastAdapterObservationAt = Date.now() - OBSERVATION_MAX_AGE_MS - 1; expireOtherObservations()', context);
  assert.equal(nodes.get('dsh-agent-state').hidden, true, 'Expired DSH owner counts are not a current reading');
  assert.equal(nodes.get('evolution-dsh-feedback-status').textContent, 'Stale');
  assert.match(nodes.get('dsh-agent-source-status').textContent, /DSH Host owner · Stale/u);
  assert.doesNotMatch(nodes.get('evolution-dsh-feedback-list').textContent, /2 pending review/u);
  delete learningAgent.learningFeedback;
  for (const [dispatchRelation, label] of [
    ["latest-model-entry", "included in latest retained model entry"],
    ["other-preparation", "different from latest retained model entry"],
    ["not-retained", "no retained model entry to correlate"],
    ["legacy-unbound", "model-entry correlation not reported"]]) {
    snapshot.dshWebActivity.agents[0].arePreparation.dispatchRelation = dispatchRelation;
    await vm.runInContext("refreshAdapterSnapshot()", context);
    assert.ok(nodes.get("dsh-agent-state-list").textContent.includes(label));
  }
  snapshot.dshWebActivity.agents[0].arePreparation.dispatchRelation = "model-thinking";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Incompatible");
  const prep = snapshot.dshWebActivity.agents[0].arePreparation;
  prep.dispatchRelation = "not-retained";
  prep.objectiveCheckpoint = {schemaVersion: "are.dsh-objective-checkpoint-summary/v1",
    status: "host-retained-reference", checkpointDigest: "b".repeat(64),
    objectiveStateDigest: "c".repeat(64), bindingDigest: "d".repeat(64), requirements: "not-selected"};
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.match(nodes.get("dsh-agent-state-list").textContent,
    /no retained model entry to correlate · objective checkpoint reference bbbbbbbb · requirements not selected/u);
  prep.objectiveCheckpoint.requirements = "continuity-reference-retained";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.match(nodes.get("dsh-agent-state-list").textContent, /requirement continuity reference retained/u);
  assert.match(nodes.get("dsh-agent-state-list").textContent, /plan selection not reported/u);
  prep.objectiveCheckpoint.schemaVersion = "are.dsh-objective-checkpoint-summary/v2";
  prep.objectiveCheckpoint.planContextDigest = "e".repeat(64);
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.match(nodes.get("dsh-agent-state-list").textContent,
    /selected plan reference eeeeeeee \(not verified progress\)/u);
  const agent = snapshot.dshWebActivity.agents[0];
  agent.arePlanHead = {schemaVersion: 'are.dsh-plan-head-summary/v1', status: 'checkpoint-retained',
    checkpointDigest: '4'.repeat(64), planContextDigest: '5'.repeat(64), sources: 'verified-at-read',
    selectionRelation: 'matches-startup', planProgress: {schemaVersion: 'are.dsh-plan-progress/v1',
      posture: 'checkpointed-declaration', obligationCount: 30, completedCount: 3, openCount: 25,
      activeCount: 1, deferredCount: 1, openDecisionCount: 7, activeSliceOrdinal: 4, activeSliceStatus: 'active'}};
  await vm.runInContext('refreshAdapterSnapshot()', context);
  assert.match(nodes.get('dsh-agent-state-list').textContent, /latest retained plan head 55555555 · sources verified at read/u);
  assert.match(nodes.get('dsh-agent-state-list').textContent, /3\/30 declared completed · slice 4\/30 \(active\) · 7 open decisions/u);
  agent.arePlanHead.sources = 'unverified-at-read';
  agent.arePlanHead.selectionRelation = 'different-from-startup';
  await vm.runInContext('refreshAdapterSnapshot()', context);
  assert.match(nodes.get('dsh-agent-state-list').textContent, /verification failed at read; counts are checkpoint-time evidence only/u);
  assert.match(nodes.get('dsh-agent-state-list').textContent, /different from startup selection; no advancement inferred/u);
  for (const override of [{status: 'unavailable'}, {privatePrompt: 'private'}, {sources: 'healthy'},
    {selectionRelation: 'advanced'}, {checkpointDigest: null}, {planProgress: null}]) {
    const valid = agent.arePlanHead;
    agent.arePlanHead = {...valid, ...override};
    await vm.runInContext('refreshAdapterSnapshot()', context);
    assert.equal(nodes.get('adapter-observation-status').textContent, 'Incompatible');
    agent.arePlanHead = valid;
  }
  for (const status of ['unavailable', 'not-retained']) {
    agent.arePlanHead = {schemaVersion: 'are.dsh-plan-head-summary/v1', status,
      checkpointDigest: null, planContextDigest: null, planProgress: null, sources: 'not-checked', selectionRelation: 'not-checked'};
    await vm.runInContext('refreshAdapterSnapshot()', context);
    assert.equal(nodes.get('dsh-agent-state').hidden, false);
    assert.match(nodes.get('dsh-agent-state-list').textContent, status === 'unavailable'
      ? /latest plan-head read unavailable; older references are not current plan state/u
      : /no checkpointed plan head retained at observation/u);
  }
  delete agent.arePlanHead;
  agent.areInterpretation = {schemaVersion: "are.dsh-objective-interpretation-summary/v1",
    status: "checkpoint-retained-no-admission-retained", checkpointDigest: "1".repeat(64),
    objectiveStateDigest: "2".repeat(64), planContextDigest: "3".repeat(64),
    requirements: "continuity-reference-retained"};
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.match(nodes.get("dsh-agent-state-list").textContent,
    /latest ARE interpretation checkpoint reference 11111111 · no admission retained for this interpretation at observation/u);
  assert.match(nodes.get("dsh-agent-state-list").textContent, /selected plan reference 33333333 \(not verified progress\)/u);
  assert.match(nodes.get("dsh-agent-state-list").textContent, /not a rejection verdict or model execution/u);
  const legacyInterpretation = agent.areInterpretation;
  agent.areInterpretation = {...legacyInterpretation, schemaVersion: 'are.dsh-objective-interpretation-summary/v2',
    planProgress: {schemaVersion: 'are.dsh-plan-progress/v1', posture: 'checkpointed-declaration',
      obligationCount: 30, completedCount: 3, openCount: 25, activeCount: 1, deferredCount: 1,
      openDecisionCount: 7, activeSliceOrdinal: 4, activeSliceStatus: 'active'}};
  await vm.runInContext('refreshAdapterSnapshot()', context);
  assert.match(nodes.get('dsh-agent-state-list').textContent,
    /plan declaration at interpretation checkpoint · 3\/30 marked completed/u);
  assert.match(nodes.get('dsh-agent-state-list').textContent,
    /not independently verified product completion or current source state/u);
  for (const override of [{planContextDigest: null}, {requirements: 'not-selected'},
    {planProgress: {...agent.areInterpretation.planProgress, completedCount: 31}},
    {planProgress: {...agent.areInterpretation.planProgress, prompt: 'private'}}]) {
    const valid = agent.areInterpretation;
    agent.areInterpretation = {...valid, ...override};
    await vm.runInContext('refreshAdapterSnapshot()', context);
    assert.equal(nodes.get('adapter-observation-status').textContent, 'Incompatible');
    assert.equal(nodes.get('dsh-agent-state').hidden, true);
    agent.areInterpretation = valid;
  }
  agent.areInterpretation = legacyInterpretation;
  for (const override of [{status: "rejected"}, {privatePrompt: "private"},
    {checkpointDigest: "1"}, {objectiveStateDigest: null}, {planContextDigest: "X".repeat(64)},
    {requirements: "completed"}, {schemaVersion: "unknown"}]) {
    const valid = agent.areInterpretation;
    agent.areInterpretation = {...valid, ...override};
    await vm.runInContext("refreshAdapterSnapshot()", context);
    assert.equal(nodes.get("adapter-observation-status").textContent, "Incompatible");
    assert.equal(nodes.get("dsh-agent-state").hidden, true);
    agent.areInterpretation = valid;
  }
  agent.areInterpretation.planContextDigest = null;
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("dsh-agent-state").hidden, false);
  delete agent.areInterpretation;
  prep.objectiveCheckpoint.schemaVersion = 'are.dsh-objective-checkpoint-summary/v3';
  prep.objectiveCheckpoint.planProgress = {schemaVersion: 'are.dsh-plan-progress/v1', posture: 'checkpointed-declaration',
    obligationCount: 30, completedCount: 3, openCount: 25, activeCount: 1, deferredCount: 1,
    openDecisionCount: 7, activeSliceOrdinal: 4, activeSliceStatus: 'active'};
  await vm.runInContext('refreshAdapterSnapshot()', context);
  assert.match(nodes.get('dsh-agent-state-list').textContent, /3\/30 marked completed/u);
  assert.match(nodes.get('dsh-agent-state-list').textContent, /current slice 4\/30 \(active\) · 7 open decisions/u);
  assert.match(nodes.get('dsh-agent-state-list').textContent, /not independently verified product completion/u);
  const legacyProgress = prep.objectiveCheckpoint.planProgress;
  for (const count of [35, 64]) {
    prep.objectiveCheckpoint.planProgress = {...legacyProgress, obligationCount: count,
      completedCount: 0, openCount: count - 1, activeCount: 1, deferredCount: 0,
      openDecisionCount: 11, activeSliceOrdinal: count};
    await vm.runInContext('refreshAdapterSnapshot()', context);
    assert.match(nodes.get('dsh-agent-state-list').textContent, new RegExp(`0/${count} marked completed`, 'u'));
    assert.match(nodes.get('dsh-agent-state-list').textContent, /not independently verified product completion/u);
  }
  prep.objectiveCheckpoint.planProgress = {...legacyProgress, obligationCount: 65,
    completedCount: 0, openCount: 64, activeCount: 1, deferredCount: 0, activeSliceOrdinal: 65};
  await vm.runInContext('refreshAdapterSnapshot()', context);
  assert.equal(nodes.get('adapter-observation-status').textContent, 'Incompatible');
  assert.equal(nodes.get('dsh-agent-state').hidden, true);
  prep.objectiveCheckpoint.planProgress = legacyProgress;
  for (const override of [{completedCount: 31}, {activeSliceOrdinal: 0}, {activeSliceStatus: 'completed'},
    {openDecisionCount: 33}, {prompt: 'private'}, {posture: 'verified-completion'}]) {
    const valid = prep.objectiveCheckpoint.planProgress;
    prep.objectiveCheckpoint.planProgress = {...valid, ...override};
    await vm.runInContext('refreshAdapterSnapshot()', context);
    assert.equal(nodes.get('adapter-observation-status').textContent, 'Incompatible');
    assert.equal(nodes.get('dsh-agent-state').hidden, true);
    prep.objectiveCheckpoint.planProgress = valid;
  }
  delete prep.objectiveCheckpoint.planProgress;
  prep.objectiveCheckpoint.schemaVersion = 'are.dsh-objective-checkpoint-summary/v2';
  for (const override of [{status: "executing"}, {checkpointDigest: "private prompt"},
    {prompt: "private"}, {requirements: "completed"}, {planContextDigest: null},
    {planContextDigest: "E".repeat(64)}, {schemaVersion: "are.dsh-objective-checkpoint-summary/v1"}]) {
    const valid = prep.objectiveCheckpoint;
    prep.objectiveCheckpoint = {...valid, ...override};
    await vm.runInContext("refreshAdapterSnapshot()", context);
    assert.equal(nodes.get("adapter-observation-status").textContent, "Incompatible");
    assert.equal(nodes.get("dsh-agent-state").hidden, true);
    prep.objectiveCheckpoint = valid;
  }
  assert.match(nodes.get("dsh-agent-state-list").textContent, /1 more active Agents not shown/u);
  delete snapshot.dshWebActivity.agents[0].arePreparation;
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.match(nodes.get("dsh-agent-state-list").textContent,
    /ARE route\/context preparation not retained/u);
  snapshot.dshWebActivity.agents[0].nativeTurnState = "open-observed";
  snapshot.dshWebActivity.agents[0].lastTurnEvidence = "model-entry-retained";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.match(nodes.get("dsh-agent-state-list").textContent,
    /native turn open at observation · model entry retained; no later terminal retained/u);
  snapshot.dshWebActivity.agents[0].nativeTurnState = "not-started";
  snapshot.dshWebActivity.agents[0].lastTurnEvidence = "no-retained-turn-event";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.match(nodes.get("dsh-agent-state-list").textContent,
    /no native turn started in this Host run · no retained turn event/u);
  snapshot.dshWebActivity.agents[0].lastTurnEvidence = "terminal-retained";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.match(nodes.get("dsh-agent-state-list").textContent,
    /no native turn started in this Host run · terminal event retained/u);
  vm.runInContext("lastAdapterObservationAt = Date.now() - OBSERVATION_MAX_AGE_MS - 1; expireOtherObservations()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Stale");
  assert.equal(nodes.get("dsh-agent-state").hidden, true,
    "A stale Host reading must withdraw per-Agent native turn state.");
  snapshot.observedAtUnixMs = Date.now();
  snapshot.dshWebActivity.activeAgentCount = -1;
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Incompatible");
  assert.equal(nodes.get("dsh-agent-state").hidden, true);
});

test("Adapters shows an accepted compaction turn without claiming item completion", async () => {
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, {hidden: false, textContent: ""}); return nodes.get(id); }};
  const snapshot = {schemaVersion: "are.companion-adapter-observation/v1", authorityEffect: "none",
    hostTaskControlStatus: "unverified", sessionFaultStatus: "not-observed",
    sessionQuarantineStatus: "not-observed", runtimeEpochId: "gateway-compaction",
    observedAtUnixMs: Date.now(), selectedBackendAdapterId: "codex-app-server/v1",
    clientLinkStatus: "connected", gatewayStatus: "running", backendStatus: "ready",
    selectedPathStatus: "ready", backendCapabilities: {turnStart: "supported",
      turnInterrupt: "supported", turnSteer: "supported", threadResume: "supported",
      threadCompact: "supported", historyPersistence: "durable", effectRequests: "supported"},
    retainedHostReceipts: {status: "observed", turnStartAccepted: 0,
      turnHistoryVerified: 0, steerAccepted: 0, compactionTurnAccepted: 1,
      compactionItemCompleted: 0, compactionHistoryVerified: 1}};
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke: async () => snapshot}}}});
  vm.runInContext(app, context);
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Observed");
  assert.equal(nodes.get("adapter-receipt-compaction-turn").textContent, "1");
  assert.equal(nodes.get("adapter-receipt-compaction").textContent, "0");
  assert.equal(nodes.get("adapter-receipt-compaction-history").textContent, "1");
  assert.equal(nodes.get("adapter-host-control-state").textContent, "unverified");
});

test("aggregate ready links never become a ready path without same-session evidence", async () => {
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, {hidden: false, textContent: ""}); return nodes.get(id); }};
  const snapshot = {schemaVersion: "are.companion-adapter-observation/v1", authorityEffect: "none",
    hostTaskControlStatus: "unverified", sessionFaultStatus: "not-observed", sessionQuarantineStatus: "not-observed",
    runtimeEpochId: "gateway-epoch-a", observedAtUnixMs: Date.now(),
    selectedBackendAdapterId: "codex-app-server/v1", clientLinkStatus: "connected",
    gatewayStatus: "running", backendStatus: "ready", selectedPathStatus: "not-observed",
    backendCapabilities: {turnStart: "supported", turnInterrupt: "supported", turnSteer: "supported",
      threadResume: "supported", threadCompact: "supported", effectRequests: "supported", historyPersistence: "durable"}};
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke: async () => snapshot}}}});
  vm.runInContext(app, context);
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-selected-path-state").textContent, "not-observed");
  assert.equal(nodes.get("overview-adapter-title").textContent, "Path observed");
  snapshot.selectedPathStatus = "unknown";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("overview-adapter-title").textContent, "Path observed");
  snapshot.selectedPathStatus = "ready";
  snapshot.observationTransport = "loopback-tcp-development";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("overview-adapter-title").textContent, "Backend path ready");
  assert.equal(nodes.get("adapter-observation-transport").textContent, "Local loopback TCP · development only");
  assert.match(nodes.get("adapter-observation-transport-detail").textContent, /Read-only gateway observation/);
  assert.match(nodes.get("overview-adapter-technical").textContent, /development-only, read-only/);
  snapshot.observationTransport = "local-ipc";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-transport").textContent, "Local IPC");
  snapshot.observationTransport = "remote-tcp";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Incompatible");
  snapshot.observationTransport = "loopback-tcp-development";
  snapshot.selectedPathStatus = "invalid";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Incompatible");
  assert.equal(nodes.get("adapter-live").hidden, true);
  snapshot.selectedPathStatus = "ready";
  snapshot.clientLinkStatus = "not-observed";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Incompatible");
  assert.match(html, /id="adapter-selected-path-state"/);
});

test("Adapters shows disjoint same-session path counts without task-control claims", async () => {
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, {hidden: false, textContent: ""}); return nodes.get(id); }};
  const snapshot = {schemaVersion: "are.companion-adapter-observation/v1", authorityEffect: "none",
    hostTaskControlStatus: "unverified", sessionFaultStatus: "not-observed", sessionQuarantineStatus: "not-observed",
    runtimeEpochId: "gateway-epoch-a", observedAtUnixMs: Date.now(),
    selectedBackendAdapterId: "codex-app-server/v1", clientLinkStatus: "connected",
    gatewayStatus: "running", backendStatus: "ready", selectedPathStatus: "ready",
    sessionPaths: {status: "observed", total: 3, ready: 1, initializing: 1,
      backendUnavailable: 0, detachedBackend: 1, inactive: 0},
    backendCapabilities: {turnStart: "supported", turnInterrupt: "supported", turnSteer: "supported",
      threadResume: "supported", threadCompact: "supported", effectRequests: "supported", historyPersistence: "durable"}};
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke: async () => snapshot}}}});
  vm.runInContext(app, context);
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-session-paths").textContent,
    "1 of 3 ready · 1 initializing · 1 detached backend");
  assert.equal(nodes.get("adapter-host-control-state").textContent, "unverified");
  assert.match(html, /Counts describe this selected gateway only, not desktop-task ownership or worker liveness/);
  snapshot.sessionPaths.total = 4;
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Incompatible");
  assert.equal(nodes.get("adapter-live").hidden, true);
  snapshot.sessionPaths = null;
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Incompatible");
  snapshot.sessionPaths = {status: "observed", total: 0, ready: 0, initializing: 0,
    backendUnavailable: 0, detachedBackend: 0, inactive: 0};
  snapshot.selectedPathStatus = "not-observed";
  snapshot.clientLinkStatus = "not-observed";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Incompatible",
    "a backend cannot be ready if no counted gateway session has a running backend");
});

test("managed Windows ingress pause is distinct from a connected backend and rejects mismatched sources", async () => {
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, {hidden: false, textContent: ""}); return nodes.get(id); }};
  const snapshot = {schemaVersion: "are.companion-adapter-observation/v1", authorityEffect: "none",
    hostTaskControlStatus: "unverified", sessionFaultStatus: "not-observed", sessionQuarantineStatus: "not-observed",
    runtimeEpochId: "gateway-epoch-a", observedAtUnixMs: Date.now(),
    selectedBackendAdapterId: "codex-app-server/v1", clientLinkStatus: "connected",
    gatewayStatus: "running", backendStatus: "ready", selectedPathStatus: "ready",
    hostMethodPolicy: {status: "pinned-catalog", codexVersion: "codex-cli 0.155.0-alpha.16.4",
      knownRequestCount: 164, admittedRequestCount: 19},
    hostedInputAttestationStatus: "configured",
    hostedEffectToolStatus: "candidate-enabled",
    mcpHookRelayPreflightStatus: "required",
    managedTurnIngressStatus: "paused", managedTurnIngressSource: "launch-environment",
    managedTurnIngressReasonCode: "windows-client.hook-boundary-unverified",
    backendCapabilities: {turnStart: "supported", turnInterrupt: "supported", turnSteer: "supported",
      threadResume: "supported", threadCompact: "supported", effectRequests: "supported", historyPersistence: "durable"}};
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke: async () => snapshot}}}});
  vm.runInContext(app, context);
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-selected-path-state").textContent, "ready");
  assert.equal(nodes.get("adapter-host-method-policy").textContent, "19 of 164 known requests admitted");
  assert.match(nodes.get("adapter-host-method-policy-detail").textContent, /not desktop compatibility/);
  assert.equal(nodes.get("adapter-hosted-input-attestation-state").textContent, "configured");
  assert.equal(nodes.get("adapter-hosted-effect-tool-state").textContent, "candidate-enabled");
  assert.match(nodes.get("adapter-hosted-effect-tool-detail").textContent, /does not prove browser approval/);
  assert.equal(nodes.get("adapter-mcp-relay-preflight-state").textContent, "required");
  assert.match(nodes.get("adapter-mcp-relay-preflight-detail").textContent, /not proof that every hook/);
  assert.equal(nodes.get("adapter-managed-turn-ingress-state").textContent, "paused");
  assert.match(nodes.get("adapter-managed-turn-ingress-detail").textContent, /launch environment declares Windows hosted sends paused/);
  assert.equal(nodes.get("overview-adapter-title").textContent, "Backend connected; turns paused");
  assert.match(nodes.get("overview-summary").textContent, /model entry paused/);
  snapshot.managedTurnIngressSource = "gateway-in-process";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Observed");
  assert.match(nodes.get("adapter-managed-turn-ingress-detail").textContent, /Gateway blocks model-entry methods/);
  snapshot.managedTurnIngressStatus = "not-paused";
  snapshot.managedTurnIngressReasonCode = null;
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-managed-turn-ingress-state").textContent, "not-paused");
  assert.match(nodes.get("adapter-managed-turn-ingress-detail").textContent, /does not establish a verified effect boundary/);
  snapshot.hostedEffectToolStatus = "disabled";
  snapshot.managedModelEntryBoundary = "guarded-text-only-candidate";
  snapshot.managedModelWireGuardStatus = "parent-heartbeat-observed";
  snapshot.managedGuardedPlanInputStatus = "launch-declared-candidate";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-managed-turn-ingress-state").textContent, "guarded text-only (candidate)");
  assert.equal(nodes.get("adapter-model-wire-guard-state").textContent, "parent-heartbeat-observed");
  assert.match(nodes.get("adapter-model-wire-guard-detail").textContent, /fresh heartbeat/);
  assert.equal(nodes.get("adapter-guarded-plan-input-state").textContent, "configured at launch (candidate)");
  assert.match(nodes.get("adapter-guarded-plan-input-detail").textContent, /No question is claimed pending/);
  assert.match(nodes.get("overview-adapter-technical").textContent, /Plan questions launch-declared-candidate/);
  assert.match(nodes.get("adapter-managed-turn-ingress-detail").textContent, /not complete host-effect coverage/);
  assert.equal(nodes.get("overview-adapter-title").textContent, "Guarded text-only candidate");
  assert.match(nodes.get("overview-summary").textContent, /guarded text-only candidate observed/);
  assert.match(nodes.get("overview-adapter-technical").textContent, /boundary guarded-text-only-candidate \(launch-declared\)/);
  assert.match(nodes.get("overview-adapter-technical").textContent, /guard heartbeat parent-heartbeat-observed/);
  snapshot.managedModelWireGuardStatus = "not-observed";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-managed-turn-ingress-state").textContent, "guarded text-only (unverified)");
  assert.equal(nodes.get("adapter-guarded-plan-input-state").textContent,
    "configured at launch (guard unverified)");
  assert.match(nodes.get("adapter-model-wire-guard-detail").textContent, /no fresh parent heartbeat/);
  assert.equal(nodes.get("overview-adapter-title").textContent, "Backend connected; guard unverified");
  assert.match(nodes.get("overview-summary").textContent, /managed guard unverified/);
  assert.doesNotMatch(nodes.get("overview-summary").textContent, /backend path ready/);
  assert.match(nodes.get("overview-adapter-technical").textContent, /guard heartbeat not-observed/);
  snapshot.managedModelWireGuardStatus = "not-declared";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Incompatible");
  snapshot.hostedEffectToolStatus = "candidate-enabled";
  snapshot.managedModelWireGuardStatus = "parent-heartbeat-observed";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Incompatible");
  snapshot.managedModelEntryBoundary = "unverified";
  snapshot.managedTurnIngressReasonCode = "windows-client.hook-boundary-unverified";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Incompatible");
  snapshot.managedGuardedPlanInputStatus = "not-declared";
  snapshot.managedTurnIngressStatus = "unknown";
  snapshot.managedTurnIngressSource = "none";
  snapshot.managedTurnIngressReasonCode = null;
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-managed-turn-ingress-state").textContent, "unknown");
  assert.equal(nodes.get("adapter-guarded-plan-input-state").textContent, "not declared");
  assert.equal(nodes.get("overview-adapter-title").textContent, "Backend path ready");
  snapshot.hostedInputAttestationStatus = "invalid";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Incompatible");
  snapshot.hostedInputAttestationStatus = "configured";
  snapshot.hostedEffectToolStatus = "invalid";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Incompatible");
  snapshot.hostedEffectToolStatus = "disabled";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-hosted-effect-tool-state").textContent, "disabled");
  snapshot.mcpHookRelayPreflightStatus = "invalid";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("adapter-observation-status").textContent, "Incompatible");
  assert.match(html, /id="adapter-managed-turn-ingress-state"/);
  assert.match(html, /id="adapter-model-wire-guard-state"/);
  assert.match(html, /id="adapter-mcp-relay-preflight-state"/);
  assert.match(html, /id="adapter-hosted-effect-tool-state"/);
});

test("adapter and Reasoning State views join only on a current shared gateway epoch", async () => {
  const nodes = new Map();
  function node() {
    return {hidden: false, textContent: "", children: [], classList: {toggle() {}},
      append(...children) {this.children.push(...children);}, replaceChildren() {this.children = [];},
      addEventListener() {}, setAttribute() {}};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) {if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id);},
    createElement: () => node()};
  let adapterEpoch = "gateway-epoch-a";
  let threadEpoch = "gateway-epoch-a";
  const invoke = async method => method === "get_adapter_snapshot"
    ? {schemaVersion: "are.companion-adapter-observation/v1", authorityEffect: "none",
      runtimeEpochId: adapterEpoch, hostTaskControlStatus: "unverified", sessionFaultStatus: "not-observed", observedAtUnixMs: Date.now(),
      selectedBackendAdapterId: "codex-app-server/v1", clientLinkStatus: "connected",
      gatewayStatus: "running", backendStatus: "ready", selectedPathStatus: "ready", backendCapabilities: {
        turnStart: "supported", turnInterrupt: "supported", turnSteer: "supported",
        threadResume: "supported", threadCompact: "supported", historyPersistence: "durable",
        effectRequests: "supported"}}
    : {schemaVersion: "are.companion-thread-observation/v1",
      scope: "gateway-backend-threads-not-host-activation", authorityEffect: "none",
      runtimeEpochId: threadEpoch, observedAtUnixMs: Date.now(), threadCount: 1,
      pageOffset: 0, nextOffset: null, snapshotDigest: "d".repeat(64),
      ongoingThreadCount: 1, omittedOngoingThreadCount: 0,
      degradedSteerThreadCount: 0, unknownDispatchCount: 0, truncated: false,
      threads: [{threadRef: `backend-thread:${"a".repeat(64)}`,
        consumerRef: `gateway-consumer:${"b".repeat(64)}`, phase: "turn-active",
        latestFrontierDigest: null, planContextDigest: null}]};
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke}}}});
  vm.runInContext(app, context);
  await vm.runInContext("refreshAdapterSnapshot()", context);
  await vm.runInContext("refreshThreadSnapshot()", context);
  assert.equal(nodes.get("thread-observation-status").textContent, "Observed");
  assert.match(nodes.get("thread-observation-source").textContent, /same gateway epoch as Adapters/);
  adapterEpoch = "gateway-epoch-b";
  await vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("thread-observation-status").textContent, "Source changed");
  assert.match(nodes.get("thread-list").children[0].children[1].textContent, /Last seen/);
  threadEpoch = "gateway-epoch-b";
  await vm.runInContext("refreshThreadSnapshot()", context);
  assert.equal(nodes.get("thread-observation-status").textContent, "Observed");
  threadEpoch = "gateway-epoch-c";
  await vm.runInContext("refreshThreadSnapshot()", context);
  assert.equal(nodes.get("thread-observation-status").textContent, "Source changed");
  assert.match(nodes.get("thread-observation-source").textContent, /different gateway epochs/);
});

test("Decisions shows a bounded consumer trace without effect authority", () => {
  const section = html.match(/<section id="panel-decisions"[\s\S]*?<\/section>/)?.[0];
  assert.ok(section);
  assert.match(section, /id="decision-observation-status"/);
  assert.match(section, /id="decision-list"/);
  assert.match(section, /not complete host-task history/);
  assert.match(section, /“Direct” does not authorize or prove an effect/);
  for (const id of ["decision-filter", "decision-filter-label", "decision-filter-back", "decision-filter-clear"]) {
    assert.match(section, new RegExp(`id="${id}"`));
  }
});

test("Decisions keeps an opened reason and keyboard focus only for the same current decision source", () => {
  const nodes = new Map();
  const document = {activeElement: null, documentElement: {dataset: {page: "test"}},
    getElementById(id) {if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id);},
    createElement: () => node()};
  function node() {
    return {hidden: false, open: false, textContent: "", children: [],
      append(...children) {this.children.push(...children);},
      replaceChildren() {this.children = [];},
      focus() {document.activeElement = this;}};
  }
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  const decision = {consumerRef: "consumer-a", threadRef: "thread-a", eventSequence: 7,
    decisionDigest: "a".repeat(64), evidenceEventDigest: "b".repeat(64),
    decisionType: "effect-evaluation", outcome: "gate", reasonCodes: ["owner-gate"],
    eventObservedAtUnixMs: Date.now()};
  const paint = (rows, epoch) => context.paintDecisionRows(rows, epoch);
  paint([decision], "epoch-a");
  let details = nodes.get("decision-list").children[0].children[4];
  details.open = true;
  details.children[0].focus();
  paint([decision], "epoch-a");
  details = nodes.get("decision-list").children[0].children[4];
  assert.equal(details.open, true);
  assert.equal(document.activeElement, details.children[0]);

  paint([decision], "epoch-b");
  details = nodes.get("decision-list").children[0].children[4];
  assert.equal(details.open, false, "a new gateway epoch cannot inherit the old disclosure");
  assert.equal(document.activeElement, nodes.get("decisions-title"));

  details.open = true;
  details.children[0].focus();
  paint([], "epoch-b");
  assert.equal(document.activeElement, nodes.get("decisions-title"), "a removed card cannot keep keyboard focus");

  paint([decision], "epoch-b");
  details = nodes.get("decision-list").children[0].children[4];
  details.open = true;
  details.children[0].focus();
  context.showDecisionSourceChanged("Gateway changed");
  assert.equal(document.activeElement, nodes.get("decisions-title"));
  paint([decision], "epoch-b");
  assert.equal(nodes.get("decision-list").children[0].children[4].open, false,
    "a source-change warning clears any retained disclosure state");

  details = nodes.get("decision-list").children[0].children[4];
  details.open = true;
  details.children[0].focus();
  vm.runInContext("decisionObservationCurrent = true; lastDecisionObservationAt = Date.now() - OBSERVATION_MAX_AGE_MS - 1; expireOtherObservations()", context);
  assert.equal(nodes.get("decision-observation-status").textContent, "Stale");
  assert.equal(document.activeElement, nodes.get("decisions-title"));
  paint([decision], "epoch-b");
  assert.equal(nodes.get("decision-list").children[0].children[4].open, false,
    "an expired observation cannot carry an open detail into a later reading");
});

test("Threads link filters decisions by consumer, backend thread, and gateway epoch", async () => {
  const nodes = new Map();
  function node() {
    const listeners = new Map();
    const attributes = new Map();
    return {hidden: false, textContent: "", children: [], listeners,
      classList: {toggle() {}}, append(...children) {this.children.push(...children);},
      replaceChildren() {this.children = [];}, addEventListener(kind, listener) {listeners.set(kind, listener);},
      setAttribute(name, value) {attributes.set(name, value);}, getAttribute(name) {return attributes.get(name);},
      querySelector() {return null;}, focus() {}, scrollIntoView() {}};
  }
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) {if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id);},
    createElement: () => node(), querySelectorAll: () => []};
  const threadRef = `backend-thread:${"a".repeat(64)}`;
  const consumerRef = `gateway-consumer:${"b".repeat(64)}`;
  let snapshot = {schemaVersion: "are.companion-decision-observation/v1",
    scope: "gateway-backend-decisions-not-durable-host-history", authorityEffect: "none",
    runtimeEpochId: "epoch-a", observedAtUnixMs: Date.now(), decisionCount: 2, truncated: false,
    decisions: [
      {threadRef, consumerRef, decisionType: "turn-preflight", outcome: "direct", reasonCodes: [],
        eventObservedAtUnixMs: Date.now(), decisionDigest: "c".repeat(64), evidenceEventDigest: "d".repeat(64), eventSequence: 1},
      {threadRef, consumerRef: `gateway-consumer:${"e".repeat(64)}`, decisionType: "turn-preflight", outcome: "gate", reasonCodes: [],
        eventObservedAtUnixMs: Date.now(), decisionDigest: "f".repeat(64), evidenceEventDigest: "1".repeat(64), eventSequence: 2},
    ]};
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke: async () => snapshot}}}});
  vm.runInContext(app, context);
  vm.runInContext("showPanel = name => {globalThis.navigated = name;}", context);
  vm.runInContext(`lastThreadSnapshot = {runtimeEpochId: "epoch-a"}; lastThreadObservationAt = Date.now();
    paintThreadRows([{threadRef: ${JSON.stringify(threadRef)}, consumerRef: ${JSON.stringify(consumerRef)},
      phase: "turn-active", latestFrontierDigest: null, planContextDigest: null}], Date.now());`, context);
  const card = nodes.get("thread-list").children[0];
  assert.equal(card.children.at(-1).textContent, "View decisions for this backend thread ↗");
  assert.equal(card.children.at(-1).getAttribute("aria-label"), "View decisions for backend thread aaaaaaaa");
  card.children.at(-1).listeners.get("click")();
  assert.equal(context.globalThis.navigated, "decisions");
  assert.match(nodes.get("decision-filter-label").textContent, /Backend thread aaaaaaaa/);
  await vm.runInContext("refreshDecisionSnapshot()", context);
  assert.equal(nodes.get("decision-list").children.length, 1);
  assert.equal(nodes.get("decision-observation-status").textContent, "Observed");
  const decisionCard = nodes.get("decision-list").children[0];
  assert.match(decisionCard.children[3].textContent, /authorization and execution not observed/);
  assert.equal(decisionCard.children[4].children[0].textContent, "Reason and technical evidence");
  assert.match(decisionCard.children[4].children[1].textContent, /No reason code recorded/);
  assert.match(decisionCard.children[4].children[2].textContent, /Evidence event/);

  snapshot = {...snapshot, runtimeEpochId: "epoch-b", observedAtUnixMs: Date.now()};
  await vm.runInContext("refreshDecisionSnapshot()", context);
  assert.equal(nodes.get("decision-live").hidden, true);
  assert.equal(nodes.get("decision-observation-status").textContent, "Source changed");
  assert.equal(nodes.get("diagnostic-decision-posture").textContent, "Source changed");
  assert.match(nodes.get("decision-empty-detail").textContent, /gateway process changed/);

  snapshot = {...snapshot, runtimeEpochId: "epoch-a", decisionCount: 33, truncated: true,
    decisions: Array.from({length: 32}, (_, index) => ({...snapshot.decisions[1], eventSequence: index + 1})),
    observedAtUnixMs: Date.now()};
  await vm.runInContext("refreshDecisionSnapshot()", context);
  assert.equal(nodes.get("decision-observation-status").textContent, "No matching records");
  assert.equal(nodes.get("diagnostic-decision-posture").textContent, "No matching records");
  assert.match(nodes.get("decision-empty-detail").textContent, /Older records may be omitted/);

  vm.runInContext(`paintThreadRows([{threadRef: ${JSON.stringify(threadRef)}, consumerRef: ${JSON.stringify(consumerRef)},
    phase: "turn-active", latestFrontierDigest: null, planContextDigest: null}], Date.now() - 11_000, true);`, context);
  assert.notEqual(nodes.get("thread-list").children[0].children.at(-1).textContent, "View decisions for this backend thread ↗");
});

function evidenceNavigationFixture(invoke) {
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: "test"}}, activeElement: null,
    querySelectorAll: () => [], createElement: () => node(),
    getElementById(id) {if (!nodes.has(id)) nodes.set(id, node(id)); return nodes.get(id);}};
  function node(id = "") {
    return {id, hidden: false, textContent: "", children: [], isConnected: true,
      classList: {toggle() {}}, append(...children) {this.children.push(...children);},
      replaceChildren() {this.children = [];}, focus() {document.activeElement = this;},
      querySelector() {return document.getElementById(`${id}-heading`);}};
  }
  const context = createUiContext({document, window: {scrollTo() {}},
    globalThis: invoke ? {__TAURI__: {core: {invoke}}} : {}});
  vm.runInContext(app, context);
  vm.runInContext(`refreshAdapterSnapshot = refreshThreadSnapshot = refreshEvolutionSnapshot
    = refreshEvolutionSignals = () => {}; expireThreadObservation = () => {};`, context);
  const link = (origin, issue, destination = "diagnostics") => ({
    dataset: {panelLink: destination, diagnosticIssue: issue}, isConnected: true,
    closest() {return {id: `panel-${origin}`};}, focus() {document.activeElement = this;}});
  return {context, document, nodes, link};
}

test("Evidence returns to the actual originating page and exact keyboard link", () => {
  const {context, document, nodes, link} = evidenceNavigationFixture();
  context.refreshDecisionSnapshot = () => {};
  for (const [origin, issue] of [["overview", "evolution"], ["adapters", "adapter"],
    ["threads", "thread"], ["decisions", "decision"], ["evolution", "evolution-signal"]]) {
    const trigger = link(origin, issue);
    context.followPanelLink(trigger);
    assert.equal(document.activeElement, nodes.get(`diagnostic-${issue}-issue`));
    assert.equal(nodes.get("diagnostic-back").hidden, false);
    assert.equal(nodes.get("diagnostic-back").textContent, `Back to ${origin[0].toUpperCase() + origin.slice(1)} ↖`);
    context.returnFromEvidence();
    assert.equal(document.activeElement, trigger);
    assert.equal(nodes.get("diagnostic-back").hidden, true);
    assert.equal(vm.runInContext("evidenceReturn", context), null, "Return uses only one bounded origin.");
  }
  assert.match(html, /id="diagnostic-back"[^>]*type="button" hidden/);
  assert.match(app, /addEventListener\("click", returnFromEvidence\)/);
});

test("Evidence return preserves a thread decision filter but never revives changed-source records", async () => {
  const threadRef = `backend-thread:${"a".repeat(64)}`;
  const consumerRef = `gateway-consumer:${"b".repeat(64)}`;
  let snapshot = {schemaVersion: "are.companion-decision-observation/v1",
    scope: "gateway-backend-decisions-not-durable-host-history", authorityEffect: "none",
    runtimeEpochId: "epoch-a", observedAtUnixMs: Date.now(), decisionCount: 2, truncated: false,
    decisions: [consumerRef, `gateway-consumer:${"e".repeat(64)}`].map((consumer, index) => ({
      threadRef, consumerRef: consumer, decisionType: "turn-preflight", outcome: "direct", reasonCodes: [],
      eventObservedAtUnixMs: Date.now(), decisionDigest: "c".repeat(64), evidenceEventDigest: "d".repeat(64), eventSequence: index + 1}))};
  let unavailable = false;
  const {context, document, nodes, link} = evidenceNavigationFixture(async () => {
    if (unavailable) throw new Error("decision.unavailable");
    return snapshot;
  });
  vm.runInContext(`decisionFilter = ${JSON.stringify({threadRef, consumerRef, runtimeEpochId: "epoch-a"})}`, context);
  const trigger = link("decisions", "decision");
  context.followPanelLink(trigger);
  await new Promise(resolve => setImmediate(resolve));
  await vm.runInContext("refreshDecisionSnapshot()", context);
  assert.equal(nodes.get("decision-list").children.length, 1);
  context.returnFromEvidence();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(document.activeElement, trigger);
  assert.equal(nodes.get("decision-list").children.length, 1, "Contextual Back does not open all consumers.");
  assert.equal(vm.runInContext("decisionFilter.runtimeEpochId", context), "epoch-a");

  unavailable = true;
  context.followPanelLink(trigger);
  await new Promise(resolve => setImmediate(resolve));
  context.returnFromEvidence();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(nodes.get("decision-live").hidden, true);
  assert.equal(nodes.get("decision-observation-status").textContent, "Unavailable");
  assert.equal(vm.runInContext("decisionFilter.consumerRef", context), consumerRef,
    "A failed return keeps the filter for a safe future read, not old current records.");
  unavailable = false;
  context.followPanelLink(trigger);
  await new Promise(resolve => setImmediate(resolve));
  snapshot = {...snapshot, runtimeEpochId: "epoch-b", observedAtUnixMs: Date.now()};
  await vm.runInContext("refreshDecisionSnapshot()", context);
  context.returnFromEvidence();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(nodes.get("decision-live").hidden, true);
  assert.equal(nodes.get("decision-observation-status").textContent, "Source changed");
  assert.equal(vm.runInContext("decisionFilter.runtimeEpochId", context), "epoch-a", "Back cannot silently rebind an old thread.");
});

test("Evidence origins clear on independent navigation and removed links cannot capture focus", () => {
  const {context, document, nodes, link} = evidenceNavigationFixture();
  context.refreshDecisionSnapshot = () => {};
  const trigger = link("threads", "thread");
  context.followPanelLink(trigger);
  trigger.isConnected = false;
  context.returnFromEvidence();
  assert.equal(document.activeElement, nodes.get("panel-threads-heading"));
  trigger.isConnected = true;
  context.followPanelLink(trigger);
  context.showPanel("appearance");
  assert.equal(nodes.get("diagnostic-back").hidden, true);
  context.followPanelLink(link("appearance", "thread"));
  assert.equal(nodes.get("diagnostic-back").hidden, true, "Unknown origins never become a return route.");
  context.followPanelLink(link("threads", "thread"));
  vm.runInContext('decisionFilter = {runtimeEpochId: "old"}', context);
  context.followPanelLink(link("diagnostics", undefined, "decisions"));
  assert.equal(vm.runInContext("decisionFilter", context), null, "Source-row Decisions remains global navigation.");
  assert.equal(nodes.get("diagnostic-back").hidden, true);
  assert.match(app, /item\.addEventListener\("click", \(\) => \{\s*clearEvidenceReturn\(\)/);
});

test("Evidence keeps product, adapter, thread, Evolution, and decision sources separate", () => {
  const section = html.match(/<section id="panel-diagnostics"[\s\S]*?<\/section>/)?.[0];
  assert.ok(section);
  assert.match(section, /No aggregate readiness claim/);
  for (const id of ["diagnostic-product-posture", "diagnostic-adapter-posture", "diagnostic-thread-posture", "diagnostic-evolution-posture", "diagnostic-evolution-signal-posture", "diagnostic-decision-posture"]) {
    assert.match(section, new RegExp(`id="${id}"`));
    assert.match(section, new RegExp(`id="${id.replace("-posture", "-detail")}"`));
  }
  for (const name of ["overview", "adapters", "threads", "evolution", "decisions"]) {
    assert.match(section, new RegExp(`data-panel-link="${name}"`));
  }
  for (const source of ["adapter", "thread", "decision", "evolution", "evolution-signal"]) {
    assert.match(html, new RegExp(`data-panel-link="diagnostics" data-diagnostic-issue="${source}"`));
    assert.match(section, new RegExp(`id="diagnostic-${source}-issue" tabindex="-1"`));
    assert.match(section, new RegExp(`aria-describedby="diagnostic-${source}-detail"`));
    assert.match(app, new RegExp(`"?${source}"?: "diagnostic-${source}-issue"`));
  }
  assert.match(css, /\.source-health-list>div:focus\{outline:3px solid var\(--accent\)/);
  assert.match(section, /Gateway decisions<\/span><strong id="diagnostic-decision-posture">Not observed/);
  assert.match(html, /id="refresh"[^>]*>Refresh view<\/button>/);
  assert.match(app, /const evidenceOpen = !document\.getElementById\("panel-diagnostics"\)\?\.hidden/);
  assert.match(app, /if \(evidenceOpen \|\| !document\.getElementById\("panel-decisions"\)\?\.hidden\) void refreshDecisionSnapshot\(\)/);
  assert.match(app, /if \(evidenceOpen \|\| !document\.getElementById\("panel-evolution"\)\?\.hidden\)/);
});

test("Evidence explains each read scope without turning one source into aggregate readiness", () => {
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, {textContent: ""}); return nodes.get(id); }};
  const context = createUiContext({document, globalThis: {}});
  vm.runInContext(app, context);
  vm.runInContext(`setSourceDiagnostic("adapter", "Observed", Date.now());
    setSourceDiagnostic("thread", "Attention", Date.now());
    setSourceDiagnostic("decision", "No records", Date.now());
    setSourceDiagnostic("evolution", "Verified ledger", Date.now());
    setSourceDiagnostic("evolution-signal", "Not configured");`, context);
  assert.match(nodes.get("diagnostic-adapter-detail").textContent, /does not verify this task/);
  assert.match(nodes.get("diagnostic-thread-detail").textContent, /not a safe-retry signal/);
  assert.match(nodes.get("diagnostic-decision-detail").textContent, /host history remains unknown/);
  assert.match(nodes.get("diagnostic-evolution-detail").textContent, /does not prove a worker is executing/);
  vm.runInContext('lastEvolutionIndexStatus = "rebuild-required"; setSourceDiagnostic("evolution", "Verified ledger", Date.now())', context);
  assert.match(nodes.get("diagnostic-evolution-detail").textContent, /operational index requires rebuilding; the ledger remains verified/);
  assert.match(nodes.get("diagnostic-evolution-signal-detail").textContent, /No gateway improvement-candidate inbox is configured/);
  assert.match(nodes.get("diagnostic-adapter-detail").textContent, /Observed at/);
  assert.match(nodes.get("diagnostic-evolution-signal-detail").textContent, /No successful read yet/);
  assert.equal(nodes.get("diagnostic-product-posture")?.textContent ?? "", "");
});

test("a gateway-path retry is Reading until the new source observation arrives", async () => {
  const nodes = new Map();
  const document = {documentElement: {dataset: {page: "test"}},
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, {hidden: false, textContent: ""}); return nodes.get(id); }};
  let resolveRead;
  const response = new Promise(resolve => { resolveRead = resolve; });
  const context = createUiContext({document, globalThis: {__TAURI__: {core: {invoke: async () => response}}}});
  vm.runInContext(app, context);
  vm.runInContext("lastAdapterObservationAt = Date.now() - 1000", context);
  const pending = vm.runInContext("refreshAdapterSnapshot()", context);
  assert.equal(nodes.get("diagnostic-adapter-posture").textContent, "Reading");
  assert.match(nodes.get("diagnostic-adapter-detail").textContent, /Last observed at/);
  resolveRead({schemaVersion: "are.companion-adapter-observation/v1", authorityEffect: "none",
    hostTaskControlStatus: "unverified", sessionFaultStatus: "not-observed", runtimeEpochId: "gateway-epoch-a", observedAtUnixMs: Date.now(),
    selectedBackendAdapterId: "deepseek-harness-headless/v1", clientLinkStatus: "connected", gatewayStatus: "running",
    backendStatus: "ready", selectedPathStatus: "ready", backendCapabilities: {turnStart: "supported", turnInterrupt: "supported",
      turnSteer: "unsupported", threadResume: "supported", threadCompact: "unsupported",
      effectRequests: "unsupported", historyPersistence: "ephemeral"}});
  await pending;
  assert.equal(nodes.get("diagnostic-adapter-posture").textContent, "Observed");
  assert.match(nodes.get("diagnostic-adapter-detail").textContent, /Observed at/);
});

test("desktop read watchdogs bound every observation without redispatching unresolved reads", async () => {
  const commands = ["get_snapshot", "get_adapter_snapshot", "get_adapter_inventory",
    "get_thread_snapshot", "get_hosted_rejoin_snapshot", "get_decision_snapshot",
    "get_evolution_snapshot", "get_evolution_signal_snapshot"];
  for (const command of commands) {
    const clock = readClock();
    let resolveRead;
    let calls = 0;
    const context = createUiContext({document: {documentElement: {dataset: {page: "test"}}},
      ...clock, globalThis: {__TAURI__: {core: {invoke: method => {
        if (method === "get_preferences") return Promise.resolve({});
        calls += 1;
        return calls === 1 ? new Promise(resolve => { resolveRead = resolve; }) : Promise.resolve("new reading");
      }}}}});
    vm.runInContext(app, context);
    const pending = context.readObservation(command);
    assert.equal([...clock.timers.values()][0].delay, command === "get_snapshot" ? 20_000 : 6_000, command);
    const failure = assert.rejects(pending, /companion\.read-timed-out/);
    clock.expire();
    await failure;
    assert.equal(clock.timers.size, 0);
    await assert.rejects(context.readObservation(command), /companion\.read-still-pending/);
    assert.equal(calls, 1, "A UI timeout must not imply the native read was cancelled.");
    resolveRead("late reading");
    await new Promise(setImmediate);
    assert.equal(await context.readObservation(command), "new reading");
    assert.equal(calls, 2);
    assert.equal(clock.timers.size, 0, "Settled reads release their watchdog.");
    await assert.rejects(context.readObservation("turn_start"), /companion\.read-command-invalid/);
    assert.equal(calls, 2, "This helper cannot become a write-command retry path.");
  }
});

test("dashboard read failures stay independent, reject late claims and recover after a fresh read", async () => {
  const clock = readClock();
  const nodes = new Map();
  const node = () => ({hidden: false, textContent: "", children: [], dataset: {},
    classList: {remove() {}, toggle() {}}, setAttribute() {}, focus() {},
    replaceChildren(...children) { this.children = children; }, append(...children) { this.children.push(...children); }});
  const document = {documentElement: {dataset: {page: "test"}}, querySelectorAll: () => [],
    createElement: node, getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); }};
  // The real dashboard already contains this enabled control. Refresh reads no
  // longer own it, so the fake DOM must seed it rather than rely on an old side effect.
  document.getElementById("refresh").disabled = false;
  const calls = new Map();
  const replies = new Map();
  const adapter = {schemaVersion: "are.companion-adapter-observation/v1", authorityEffect: "none",
    hostTaskControlStatus: "unverified", sessionFaultStatus: "not-observed", runtimeEpochId: "gateway-epoch-a", observedAtUnixMs: Date.now(),
    selectedBackendAdapterId: "deepseek-harness-headless/v1", clientLinkStatus: "connected", gatewayStatus: "running",
    backendStatus: "ready", selectedPathStatus: "ready", backendCapabilities: {turnStart: "supported", turnInterrupt: "supported",
      turnSteer: "unsupported", threadResume: "supported", threadCompact: "unsupported", effectRequests: "unsupported", historyPersistence: "ephemeral"}};
  const context = createUiContext({document, ...clock, globalThis: {__TAURI__: {core: {invoke: command => {
    if (command === "get_preferences") return Promise.resolve({});
    const count = (calls.get(command) ?? 0) + 1;
    calls.set(command, count);
    if (count > 1) return Promise.resolve(command === "get_adapter_inventory" ? [] : adapter);
    return new Promise((resolve, reject) => replies.set(command, {resolve, reject}));
  }}}}});
  vm.runInContext(app, context);
  const functions = ["refreshSnapshot", "refreshAdapterSnapshot", "refreshThreadSnapshot",
    "refreshDecisionSnapshot", "refreshEvolutionSnapshot", "refreshEvolutionSignals"];
  document.getElementById("adapter-inventory-list").children.push(node());
  const pending = functions.map(name => context[name]());
  assert.equal(nodes.get("adapter-inventory-list").children.length, 0, "Previous additional adapter rows are not current during a retry.");
  await context.refreshSnapshot();
  assert.equal(calls.get("get_snapshot"), 1, "Product refresh is also single-flight.");
  clock.expire();
  await Promise.all(pending);
  for (const source of ["product", "adapter", "thread", "decision", "evolution", "evolution-signal"]) {
    assert.equal(nodes.get(`diagnostic-${source}-posture`).textContent, "Unavailable", source);
    assert.match(nodes.get(`diagnostic-${source}-detail`).textContent, /did not reply in time/);
    assert.match(nodes.get(`diagnostic-${source}-detail`).textContent, /Refresh view/);
  }
  assert.equal(nodes.get("refresh").disabled, false);
  await context.refreshAdapterSnapshot();
  assert.equal(calls.get("get_adapter_snapshot"), 1);
  assert.equal(calls.get("get_adapter_inventory"), 1);
  assert.match(nodes.get("diagnostic-adapter-detail").textContent, /still unresolved/);
  // A valid ready answer from the timed-out read must not repaint current state.
  replies.get("get_adapter_snapshot").resolve(adapter);
  replies.get("get_adapter_inventory").resolve([]);
  // Rejections arriving after expiry are also handled, not unhandled promises.
  for (const [command, reply] of replies) if (!command.startsWith("get_adapter")) reply.reject(new Error("late bridge failure"));
  await new Promise(setImmediate);
  assert.equal(nodes.get("diagnostic-adapter-posture").textContent, "Unavailable");
  await context.refreshAdapterSnapshot();
  assert.equal(nodes.get("diagnostic-adapter-posture").textContent, "Observed");
  assert.equal(nodes.get("diagnostic-product-posture").textContent, "Unavailable", "Adapter recovery is not aggregate product health.");
  assert.equal(clock.timers.size, 0);
});

test("a delayed Hosted Rejoin read cannot republish expired gateway Reasoning State", async () => {
  for (const outcome of ["timeout", "reply"]) {
    const clock = readClock();
    let now = Date.now();
    const nodes = new Map();
    const node = () => ({hidden: false, textContent: "", children: [], dataset: {},
      setAttribute() {}, replaceChildren(...children) { this.children = children; }, append(...children) { this.children.push(...children); }});
    const document = {documentElement: {dataset: {page: "test"}}, createElement: node,
      getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); }};
    const snapshot = {schemaVersion: "are.companion-thread-observation/v1",
      scope: "gateway-backend-threads-not-host-activation", authorityEffect: "none", runtimeEpochId: "epoch-delayed",
      observedAtUnixMs: now - 5_000, threadCount: 0, pageOffset: 0, nextOffset: null, snapshotDigest: "d".repeat(64),
      ongoingThreadCount: 0, omittedOngoingThreadCount: 0, degradedSteerThreadCount: 0,
      unknownDispatchCount: 0, recoveredDispatchCount: 0, truncated: false, threads: []};
    let started;
    const rejoinStarted = new Promise(resolve => { started = resolve; });
    let reply;
    const context = createUiContext({document, ...clock, Date: class extends Date { static now() { return now; } },
      globalThis: {__TAURI__: {core: {invoke: command => {
        if (command === "get_thread_snapshot") return Promise.resolve(snapshot);
        if (command !== "get_hosted_rejoin_snapshot") return Promise.resolve({});
        started();
        return new Promise(resolve => { reply = resolve; });
      }}}}});
    vm.runInContext(app, context);
    const pending = context.refreshThreadSnapshot();
    await rejoinStarted;
    now += 6_000;
    if (outcome === "timeout") clock.expire();
    else reply({schemaVersion: "are.companion-hosted-rejoin-observation/v1",
      scope: "managed-hosted-client-only", authorityEffect: "none", observedAtUnixMs: now, rows: []});
    await pending;
    assert.equal(nodes.get("diagnostic-thread-posture").textContent, "Stale", outcome);
    assert.equal(nodes.get("thread-observation-status").textContent, "Stale", outcome);
    assert.match(nodes.get("thread-rejoin-status").textContent, /not current.*No Rejoin eligibility/);
    assert.equal(vm.runInContext("threadReadPending", context), false);
    if (outcome === "timeout") { reply({}); await new Promise(setImmediate); }
    assert.equal(clock.timers.size, 0);
  }
});

test("Appearance offers a non-drag orb recovery path", () => {
  const section = html.match(/<section id="panel-appearance"[\s\S]*?<\/section>/)?.[0];
  assert.ok(section);
  for (const placement of ["top-left", "top-right", "bottom-left", "bottom-right", "center"]) {
    assert.match(section, new RegExp(`data-orb-placement="${placement}"`));
  }
  assert.match(section, /Reset to center/);
  assert.match(section, /drag remains temporary/);
});

test("compact typography retains motion, contrast, and keyboard accommodations", () => {
  assert.match(css, /button:focus-visible\{outline:3px solid var\(--accent\)/);
  assert.match(css, /\.panel h1\{width:fit-content;max-width:100%\}/);
  assert.match(css, /\.panel h1:focus\{outline:2px solid var\(--accent\)/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)/);
  assert.match(css, /@media\(prefers-contrast:more\)/);
  assert.match(css, /\.observation-header,.adapter-source-line,[^\n]+\{font-size:\.78rem\}/);
});
