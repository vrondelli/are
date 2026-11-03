import assert from "node:assert/strict";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {once} from "node:events";
import {tmpdir} from "node:os";
import {dirname, resolve} from "node:path";
import test from "node:test";
import {pathToFileURL} from "node:url";
import {Worker} from "node:worker_threads";

import {COMPANION_RUNTIME_SOURCE_OPTIONS, inspectProduct, materializeProductClosure, normalizeProductProfile, packagedProductPath, PRODUCT_CLOSURE_LIMITS, productRoot, projectRoot, resolveProductSelection, resolveProductSourcePath, validateProductProfile, validateSourceViewPackageExports} from "../src/product.mjs";
import {materializeCapabilityMatrix} from "../src/capability-matrix.mjs";
import {materializeProductTestPlan} from "../src/product-test-plan.mjs";
import {
  materializeFailureLearningCanaryEvidence,
  materializeProductCandidate,
  materializeProductTestReceipt,
  projectProductTestResult,
  verifyFailureLearningCanaryEvidence,
  verifyProductCandidate,
  verifyProductTestReceipt,
} from "../src/product-candidate.mjs";

test('product closure stays exact while disposable package fixtures are present, changing and removed',
  // Twelve full source-closure scans plus a real concurrent fixture writer.
  // This is an offline test envelope, not a product/runtime latency budget.
  {timeout: 60000}, async () => {
    const modes = [{}, {include: ['dsh-gateway-backend-adapter']}, {include: ['evolution-runtime'], development: true}];
    const before = modes.map(options => materializeProductClosure(options));
    const directory = mkdtempSync(resolve(productRoot, 'packages/codex-app-server-wrapper/.tmp-closure-isolation-'));
    let worker;
    try {
      writeFileSync(resolve(directory, 'profile.json'), JSON.stringify({disposable: 'not a product source'}));
      writeFileSync(resolve(directory, 'disposable.test.mjs'), 'throw new Error("disposable artifact must not enter the package");');
      for (let i = 0; i < modes.length; i++) {
        assert.equal(materializeProductClosure(modes[i]).closure_digest, before[i].closure_digest,
          'a temporary package fixture cannot alter Core, selected DSH or development Evolution source identity');
      }
      const stop = new SharedArrayBuffer(4);
      worker = new Worker(`
        const {mkdirSync, writeFileSync, rmSync} = require('node:fs');
        const {join} = require('node:path');
        const {workerData, parentPort} = require('node:worker_threads');
        const stop = new Int32Array(workerData.stop);
        let count = 0;
        function churn() {
          if (Atomics.load(stop, 0)) {parentPort.postMessage({stopped: true, count}); parentPort.close(); return;}
          const cell = join(workerData.directory, 'cell-' + count++);
          mkdirSync(cell); writeFileSync(join(cell, 'profile.json'), '{}');
          writeFileSync(join(cell, 'disposable.mjs'), 'export default null;');
          rmSync(cell, {recursive: true, force: true});
          setImmediate(churn);
        }
        parentPort.postMessage({ready: true}); churn();
      `, {eval: true, workerData: {directory, stop}});
      assert.equal((await once(worker, 'message'))[0].ready, true);
      for (let i = 0; i < modes.length; i++) {
        const observed = materializeProductClosure(modes[i]);
        assert.equal(observed.closure_digest, before[i].closure_digest);
        assert.deepEqual(observed.files, before[i].files, 'not just equal counts: every selected path, byte count, mode and digest remains');
        assert.equal(observed.files.some(row => row.path.includes('/.tmp-')), false);
      }
      const stopped = once(worker, 'message'), exited = once(worker, 'exit');
      Atomics.store(new Int32Array(stop), 0, 1);
      assert.ok((await stopped)[0].count > 0, 'the writer must actually create/remove fixtures during observations');
      assert.equal((await exited)[0], 0);
    } finally {
      await worker?.terminate();
      rmSync(directory, {recursive: true, force: true});
    }
    for (let i = 0; i < modes.length; i++) assert.equal(materializeProductClosure(modes[i]).closure_digest, before[i].closure_digest);
  });

test('temporary artifact exclusion preserves ordinary sources and does not ignore missing required files or roots', async () => {
  const directory = mkdtempSync(resolve(tmpdir(), 'are-product-closure-required-'));
  const project = resolve(directory, 'cyberAlchemy-v2'), root = resolve(project, 'implementation/agent-reasoning-engine');
  const write = (path, bytes) => {mkdirSync(dirname(path), {recursive: true}); writeFileSync(path, bytes);};
  try {
    const profile = JSON.parse(readFileSync(resolve(productRoot, 'product.json'), 'utf8'));
    profile.components = [{component_id: 'fixture-core', path: 'packages/fixture-core', required: true,
      layer: 'core', maturity: 'candidate', default_enabled: true, install_posture: 'required'}];
    profile.integrations = [];
    profile.source_roots = ['implementation/agent-reasoning-engine/src'];
    profile.source_files = ['implementation/agent-reasoning-engine/required.txt'];
    write(resolve(root, 'product.json'), JSON.stringify(profile));
    write(resolve(root, 'src/product.mjs'), readFileSync(resolve(productRoot, 'src/product.mjs')));
    write(resolve(root, 'required.txt'), 'explicit required fixture source');
    for (const name of ['index.mjs', 'source.tmp-kept.mjs', 'tmp-kept/index.mjs']) {
      write(resolve(root, 'packages/fixture-core', name), 'export default null;');
    }
    write(resolve(root, 'packages/fixture-core/.tmp-disposable/profile.json'), '{}');
    mkdirSync(resolve(root, 'packages/request-decision-router/generated/route-availability'), {recursive: true});
    mkdirSync(resolve(project, 'development/agent-reasoning-engine/codex-integration/evidence'), {recursive: true});
    for (const name of ['PROFILE.json', 'NODES.json', 'RELATIONS.json']) write(resolve(project, 'define/system-ontology', name), '{}');
    write(resolve(project, 'define/definitions.json'), '{}');
    const isolated = await import(pathToFileURL(resolve(root, 'src/product.mjs')).href);
    const observed = isolated.materializeProductClosure();
    for (const name of ['index.mjs', 'source.tmp-kept.mjs', 'tmp-kept/index.mjs']) {
      assert.ok(observed.files.some(row => row.path.endsWith('/packages/fixture-core/' + name)), name);
    }
    assert.equal(observed.files.some(row => row.path.includes('/.tmp-')), false);
    rmSync(resolve(root, 'required.txt'));
    assert.throws(() => isolated.materializeProductClosure(), error => error.code === 'ENOENT', 'missing explicit source must still fail');
    write(resolve(root, 'required.txt'), 'explicit required fixture source');
    rmSync(resolve(root, 'packages/fixture-core'), {recursive: true, force: true});
    assert.throws(() => isolated.materializeProductClosure(), error => error.code === 'ENOENT', 'missing selected Core directory must still fail');
  } finally {rmSync(directory, {recursive: true, force: true});}
});

test("logical product paths remain stable when the checkout has a different physical folder name", () => {
  assert.equal(packagedProductPath(productRoot), "cyberAlchemy-v2/implementation/agent-reasoning-engine");
  assert.equal(resolveProductSourcePath("cyberAlchemy-v2/implementation/agent-reasoning-engine/product.json"),
    resolve(productRoot, "product.json"));
  assert.equal(resolveProductSourcePath("implementation/agent-reasoning-engine/product.json"),
    resolve(productRoot, "product.json"));
  assert.throws(() => resolveProductSourcePath("../outside.json"), /product\.source-path-outside-project/u);
  assert.throws(() => packagedProductPath(resolve(projectRoot, "..")), /product\.source-path-outside-project/u);
});

test("minimum ARE Core has an exact runtime and excludes optional layers", () => {
  const health = inspectProduct({require_exact_runtime: true});
  assert.equal(health.status, "PASS", health.reason_codes.join(","));
  assert.equal(health.node.exact_match, true);
  assert.equal(health.repository_profile.verification, "owned-by-selected-component");
  assert.equal(health.components.length, 21);
  assert.equal(health.components.filter((component) => component.selected).every((component) => component.present && component.package_name), true);
  assert.equal(health.integrations.every((integration) => integration.present), true);
  assert.equal(health.authority_effect, "none");
  const replay = materializeProductClosure();
  assert.equal(health.source_closure.closure_digest, replay.closure_digest);
  assert.equal(replay.files.length > 100, true);
  const evidencePaths = replay.files.filter((entry) => entry.path.includes("/evidence/")).map((entry) => entry.path);
  assert.deepEqual(evidencePaths.filter((path) => !(
    path.startsWith("cyberAlchemy-v2/development/agent-reasoning-engine/codex-integration/evidence/")
    || path.startsWith("cyberAlchemy-v2/implementation/agent-reasoning-engine/packages/codex-app-server-wrapper/test/evidence/")
    || path.startsWith("cyberAlchemy-v2/implementation/agent-reasoning-engine/packages/request-decision-router/generated/route-availability/evidence/")
    || path === "cyberAlchemy-v2/implementation/agent-reasoning-engine/packages/coding-agent-runtime/glm-flash-v1/evidence/prompt-overhead-baseline.json"
  )), []);
  assert.equal(replay.files.some((entry) => entry.path.includes("/runs/")), false);
  assert.equal(replay.files.some((entry) => entry.path === "cyberAlchemy-v2/agent-reasoning-engine/product.json"), true);
  assert.equal(replay.files.some((entry) => entry.path === "cyberAlchemy-v2/agent-routing/capabilities/are-cli/request.schema.json"), true);
  assert.equal(replay.files.some((entry) => entry.path === "cyberAlchemy-v2/implementation/agent-reasoning-engine/schemas/cli-request.schema.json"), true);
  assert.equal(replay.files.some((entry) => entry.path === "cyberAlchemy-v2/agent-reasoning-engine/product-capability.json"), true);
  assert.equal(replay.files.some((entry) => entry.path === "cyberAlchemy-v2/ontology/product/nodes.json"), true);
  assert.equal(replay.files.some((entry) => entry.path === "cyberAlchemy-v2/capability/capability-references.json"), true);
  assert.equal(replay.files.some((entry) => entry.path.includes("/agent-reasoning-engine/research/")), false);
  assert.equal(replay.files.some((entry) => entry.path.includes("/benchmarks/contextbench-v1/")), false);
  assert.equal(replay.files.some((entry) => entry.path.includes("/benchmarks/glm-episodes-v1/")), false);
  assert.equal(replay.files.some((entry) => entry.path.includes("/packages/evolution-runtime/research/")), false);
  assert.equal(replay.files.some((entry) => entry.path.includes("/packages/evolution-runtime/research-records/")), false);
  assert.equal(replay.files.some((entry) => entry.path.endsWith("/packages/are-mcp-server/src/server.mjs")), false);
  assert.equal(replay.files.some((entry) => entry.path.endsWith("/packages/dsh-gateway-backend-adapter/index.mjs")), false);
  assert.equal(replay.files.some((entry) => entry.path.endsWith("/packages/evolution-runtime/index.mjs")), false);
  assert.equal(replay.files.some((entry) => entry.path.endsWith("/packages/coding-agent-runtime/bin/live-demo.mjs")), false);
  assert.equal(replay.files.some((entry) => entry.path.includes("/implementation/cyberalchemy-tui/")), false);
  assert.equal(replay.files.some((entry) => entry.path.includes("/apps/desktop-companion/")), false);
  assert.equal(replay.files.some((entry) => entry.path.endsWith("/scripts/companion-ui-probe-contract.mjs")), true);
  assert.equal(replay.files.some((entry) => entry.path.endsWith("/test/companion-ui-probe-contract.test.mjs")), true);
  assert.equal(replay.files.some((entry) => entry.path.endsWith("/packages/request-decision-router/profiles/cyberalchemy-route-pack-v1.json")), true);
  assert.equal(replay.files.some((entry) => entry.path.endsWith("/packages/module-port/index.mjs")), true);
  assert.equal(replay.files.some((entry) => entry.path.endsWith("/packages/module-port/alch-semantic-adapter.mjs")), true);
  assert.equal(replay.files.some((entry) => entry.path.endsWith("/packages/module-port/test/alch-semantic-adapter.test.mjs")), false);
  assert.equal(replay.files.some((entry) => entry.path.endsWith("/packages/module-port/test/alch-semantic-adapter-boundary.test.mjs")), true);
  assert.equal(replay.files.some((entry) => entry.path.endsWith("/packages/module-port/native-semantic-adapter.mjs")), true);
  assert.equal(replay.files.some((entry) => entry.path.startsWith("domainspec-core/") || entry.path.includes("/language/capabilities/alchlang/")), false);
  for (const required of [
    "/goals/profile.json",
    "/authority/AUTHORITY-MODEL.md",
    "/ontology/governance/invariants.json",
    "/ontology/governance/rules.json",
    "/define/profile.json",
    "/agent-routing/routes.json",
    "/define/system-ontology/PROFILE.json",
    "/define/system-ontology/NODES.json",
    "/define/system-ontology/RELATIONS.json",
    "/define/definitions.json",
  ]) assert.equal(replay.files.some((entry) => entry.path.endsWith(required)), true, required);
  assert.equal(replay.files.some((entry) => entry.path.endsWith("/packages/conversation-runtime/index.mjs")), true);
  assert.equal(replay.files.some((entry) => entry.path.includes("/__pycache__/")), false);
  assert.equal(replay.files.some((entry) => entry.path.endsWith(".pyc")), false);
  assert.equal(replay.files.length < PRODUCT_CLOSURE_LIMITS.maximum_files, true, `release closure contains ${replay.files.length} files`);
  assert.equal(replay.files.reduce((sum, entry) => sum + entry.bytes, 0) < PRODUCT_CLOSURE_LIMITS.maximum_bytes, true, "release closure exceeds byte limit");
});

test("product profile v2 classifies every item and retains a bounded v1 compatibility parser", () => {
  const profile = JSON.parse(readFileSync(new URL("../product.json", import.meta.url), "utf8"));
  assert.equal(validateProductProfile(profile).status, "PASS");
  for (const records of [null, {}, 'invalid', [null], [false]]) {
    assert.equal(validateProductProfile({...profile, components: records}).status, 'FAIL');
    assert.equal(validateProductProfile({...profile, integrations: records}).status, 'FAIL');
  }
  const ids = [...profile.components, ...profile.integrations].map((item) => item.component_id ?? item.integration_id);
  assert.equal(ids.length, new Set(ids).size);
  assert.equal(profile.components.filter((item) => item.layer === "core").every((item) => item.required && item.default_enabled && item.install_posture === "required"), true);
  const legacy = normalizeProductProfile({...profile, schema_version: "are.product-profile/v1", components: profile.components.map(({layer, maturity, default_enabled, install_posture, ...item}) => item), integrations: profile.integrations.map(({layer, maturity, default_enabled, install_posture, ...item}) => item)});
  assert.equal(legacy.compatibility_source_schema, "are.product-profile/v1");
  assert.equal(legacy.components.every((item) => item.layer === (item.required ? "core" : "extension")), true);
});

test('Companion is an explicit optional native source component, never enabled by source selection', () => {
  const core = inspectProduct(), selected = inspectProduct({include:['desktop-companion']});
  assert.equal(core.status,'PASS'); assert.equal(selected.status,'PASS',selected.reason_codes.join(','));
  const app = selected.components.find(row=>row.component_id==='desktop-companion');
  assert.equal(core.components.find(row=>row.component_id==='desktop-companion').selected,false);
  assert.equal(app.selected,true); assert.equal(app.default_enabled,false); assert.equal(app.layer,'extension');
  assert.equal(app.install_posture,'optional'); assert.equal(app.package_name,null,'Native source is not a fabricated Node package.');
  assert.equal(app.source_manifest.kind,'tauri-json'); assert.equal(app.source_manifest.name,'ARE Companion');
  assert.equal(app.source_manifest.version,'0.1.0'); assert.match(app.source_manifest.sha256,/^[a-f0-9]{64}$/u);
  assert.deepEqual(app.source_dependencies,['dsh-gateway-backend-adapter','evolution-supplied-evidence-source','are-mcp-server']);
  const closure=materializeProductClosure({include:['desktop-companion']});
  for(const suffix of ['/apps/desktop-companion/ui/app.js','/apps/desktop-companion/src-tauri/Cargo.toml',
    '/apps/desktop-companion/src-tauri/tauri.conf.json','/apps/desktop-companion/experiments/native-orb/src/main.rs'])
    assert.ok(closure.files.some(row=>row.path.endsWith(suffix)),suffix);
  assert.ok(!closure.files.some(row=>row.path.includes('/apps/desktop-companion/dist/')));
  assert.ok(!closure.files.some(row=>row.path.includes('/target/')||row.path.includes('/node_modules/')));
  for(const id of ['desktop-companion','dsh-gateway-backend-adapter','evolution-supplied-evidence-source']) assert.ok(closure.selection.includes(id),id);
  assert.equal(closure.selection.includes('evolution-runtime'),false);
  assert.equal(closure.mode,'product');
  assert.ok(closure.files.length < PRODUCT_CLOSURE_LIMITS.maximum_files);
  assert.ok(closure.files.reduce((sum,row)=>sum+row.bytes,0) < PRODUCT_CLOSURE_LIMITS.maximum_bytes);
  assert.equal(selected.authority_effect,'none');
});

test('source dependency selection is transitive, disabled by default and fails closed on unknown or cyclic refs', () => {
  const original=JSON.parse(readFileSync(new URL('../product.json',import.meta.url),'utf8'));
  const chosen=resolveProductSelection(original,{include:['desktop-companion'],development:true});
  for(const id of ['desktop-companion','dsh-gateway-backend-adapter','evolution-supplied-evidence-source']) assert.ok(chosen.selection.includes(id));
  assert.ok(!resolveProductSelection(original).selection.includes('desktop-companion'));
  for(const dependencies of [['unknown'],['desktop-companion'],['evolution-runtime','evolution-runtime'],'evolution-runtime',[4]]) {
    const profile=structuredClone(original);profile.components.find(row=>row.component_id==='desktop-companion').source_dependencies=dependencies;
    assert.equal(validateProductProfile(profile).status,'FAIL');
    assert.throws(()=>resolveProductSelection(profile,{include:['desktop-companion'],development:true}),/product.source-dependencies-invalid/u);
  }
  const cycle=structuredClone(original);cycle.components.find(row=>row.component_id==='evolution-supplied-evidence-source').source_dependencies=['desktop-companion'];
  assert.ok(validateProductProfile(cycle).reason_codes.includes('product.source-dependency-cycle'));
  assert.throws(()=>resolveProductSelection(cycle,{include:['desktop-companion'],development:true}),/product.source-dependency-cycle/u);
  const transitive=structuredClone(original);transitive.components.find(row=>row.component_id==='dsh-gateway-backend-adapter').source_dependencies=['are-mcp-server'];
  assert.ok(resolveProductSelection(transitive,{include:['desktop-companion'],development:true}).selection.includes('are-mcp-server'));
});

test('native source manifest contract refuses path escapes, unsupported formats and implicit Core admission', () => {
  const original=JSON.parse(readFileSync(new URL('../product.json',import.meta.url),'utf8'));
  for(const mutate of [m=>m.path='../private.json',m=>m.path='/private.json',m=>m.path='src-tauri/../private.json',
    m=>m.path='src-tauri//tauri.conf.json',m=>m.path='src-tauri\\tauri.conf.json',m=>m.kind='node-package',
    m=>m.private_note='private sentinel',m=>delete m.path]) {
    const profile=structuredClone(original), row=profile.components.find(x=>x.component_id==='desktop-companion');
    mutate(row.source_manifest); assert.equal(validateProductProfile(profile).status,'FAIL');
  }
  const profile=structuredClone(original),row=profile.components.find(x=>x.component_id==='desktop-companion');
  Object.assign(row,{layer:'core',required:true,default_enabled:true,install_posture:'required'});
  assert.ok(validateProductProfile(profile).reason_codes.includes('product.native-manifest-contract-invalid:desktop-companion'));
});

test("optional DSH closure is explicit and does not enter Core transitively", () => {
  const core = materializeProductClosure();
  const dsh = materializeProductClosure({include: ["dsh-gateway-backend-adapter", "codex-app-server-wrapper"]});
  assert.equal(core.selection.includes("dsh-gateway-backend-adapter"), false);
  assert.equal(dsh.selection.includes("dsh-gateway-backend-adapter"), true);
  assert.equal(dsh.files.some((entry) => entry.path.endsWith("/packages/dsh-gateway-backend-adapter/index.mjs")), true);
  assert.equal(dsh.files.some((entry) => entry.path.endsWith("/packages/dsh-gateway-backend-adapter/package-lock.json")), true);
  assert.equal(dsh.files.some((entry) => entry.path.includes("/apps/desktop-companion/")), false);
  assert.deepEqual(dsh.install_contracts.map((contract) => contract.component_id), ["dsh-gateway-backend-adapter"]);
  assert.equal(dsh.install_contracts[0].network_policy, "operator-controlled-no-implicit-download");
});

test("Full research Evolution remains available only in an explicit development closure", () => {
  const core = materializeProductClosure();
  const companion = materializeProductClosure({include: ["evolution-runtime"], development: true});
  const observer = "/packages/evolution-runtime/bin/observe.mjs";
  assert.equal(core.files.some((entry) => entry.path.endsWith(observer)), false);
  assert.equal(companion.files.some((entry) => entry.path.endsWith(observer)), true);
  assert.equal(companion.selection.includes("evolution-runtime"), true);
  assert.equal(companion.mode, "development");
});

test('explicit source views refuse malformed, duplicate or escaping seeds without admitting research', () => {
  const profile = JSON.parse(readFileSync(new URL('../product.json', import.meta.url)));
  const selected = resolveProductSelection(profile, COMPANION_RUNTIME_SOURCE_OPTIONS);
  assert.equal(selected.mode, 'product');assert.ok(selected.selection.includes('evolution-supplied-evidence-source'));
  assert.ok(!selected.selection.includes('evolution-runtime'));
  assert.throws(() => resolveProductSelection(profile, {include:['evolution-supplied-evidence-source','evolution-runtime']}),
    /product.research-requires-development-mode/u);
  for (const files of [[], {}, 'index.mjs', ['../index.mjs'], ['/private.json'], ['bin//observe.mjs'],
    ['bin/./observe.mjs'], ['bin\\observe.mjs'], ['bin/observe.mjs','bin/observe.mjs'], [4], Array(129).fill('index.mjs')]) {
    const invalid = structuredClone(profile);invalid.components.find(row=>row.component_id==='evolution-supplied-evidence-source').source_files=files;
    assert.equal(validateProductProfile(invalid).status, 'FAIL');
    assert.throws(() => resolveProductSelection(invalid, COMPANION_RUNTIME_SOURCE_OPTIONS), /product.component-source-files-invalid/u);
    invalid.components.find(row=>row.component_id==='evolution-supplied-evidence-source').source_files=['package.json'];
    invalid.components.find(row=>row.component_id==='evolution-runtime').required_source_files=files;
    assert.equal(validateProductProfile(invalid).status,'FAIL');
  }
});

test('partial source views require every literal export branch but never seed development scripts', () => {
  const files = ['index.mjs', 'import.mjs', 'require.js', 'fallback.mjs'].map(path => ({path}));
  const manifest = {scripts: {research: 'node omitted-research.mjs'}, exports: {
    '.': './index.mjs', './conditional': {import: './import.mjs', require: './require.js'},
    './fallback': ['./fallback.mjs', null], './blocked': null,
  }};
  assert.deepEqual(validateSourceViewPackageExports(manifest, files), {status: 'PASS',
    targets: ['fallback.mjs','import.mjs','index.mjs','require.js'], reason_codes: []});
  const missing = validateSourceViewPackageExports(manifest, files.filter(row => row.path !== 'require.js'));
  assert.equal(missing.status, 'FAIL');
  assert.deepEqual(missing.reason_codes, ['product.source-view-export-unavailable:require.js']);
  assert.equal(validateSourceViewPackageExports({exports: './index.mjs'}, files).status, 'PASS');
  assert.equal(validateSourceViewPackageExports({exports: {default: './index.mjs'}}, files).status, 'PASS');
  assert.equal(validateSourceViewPackageExports({}, files).status, 'PASS');
  assert.equal(validateSourceViewPackageExports({exports: null}, files).status, 'PASS');
});

test('source-view export validation refuses unsupported patterns, redirects, invalid maps and excessive input', () => {
  const files = [{path: 'index.mjs'}, {path: 'linked.mjs', kind: 'symlink'}];
  for (const target of ['index.mjs', '../outside.mjs', './a/../outside.mjs', './a//index.mjs',
    './a/./index.mjs', './a\\index.mjs', './a%2findex.mjs', './node_modules/x/index.mjs',
    './*.mjs', './', 4, true]) assert.equal(validateSourceViewPackageExports({exports: target}, files).status, 'FAIL', String(target));
  for (const exports of [{'.': './index.mjs', default: './index.mjs'}, {'./*.mjs': './index.mjs'},
    {'../bad': './index.mjs'}, {'.': {'.': './index.mjs'}}, {'./a/../b': './index.mjs'},
    {'123': './index.mjs'}, Array(129).fill(null)])
    assert.equal(validateSourceViewPackageExports({exports}, files).status, 'FAIL');
  assert.deepEqual(validateSourceViewPackageExports({exports: './linked.mjs'}, files).reason_codes,
    ['product.source-view-export-not-regular:linked.mjs']);
  let nested = './index.mjs';for (let i = 0; i < 18; i++) nested = {default: nested};
  assert.deepEqual(validateSourceViewPackageExports({exports: nested}, files).reason_codes,
    ['product.source-view-export-limit']);
  for (const [manifest, entries] of [[null, files], [[], files], [{}, null], [{}, [null]], [{}, [{path: 4}]],
    [{}, Array(PRODUCT_CLOSURE_LIMITS.maximum_files + 1).fill({path: 'index.mjs'})]])
    assert.deepEqual(validateSourceViewPackageExports(manifest, entries).reason_codes,
      ['product.source-view-export-input-invalid']);
});

test("capability matrix is derived only from the validated product profile", () => {
  const matrix = materializeCapabilityMatrix();
  assert.equal(matrix.rows.length, 23);
  assert.equal(matrix.rows.find(row=>row.id==='desktop-companion').default_enabled,false);
  assert.equal(matrix.rows.find((row) => row.id === "dsh-gateway-backend-adapter").layer, "extension");
  assert.equal(matrix.rows.find((row) => row.id === "evolution-runtime").install_posture, "development-only");
  assert.deepEqual(matrix.rows.find(row=>row.id==='evolution-supplied-evidence-source').source_files,
    JSON.parse(readFileSync(new URL('../product.json',import.meta.url))).components.find(row=>row.component_id==='evolution-supplied-evidence-source').source_files);
  assert.equal(matrix.authority_effect, "none");
});

test("Core product test plan covers every selected in-closure suite", () => {
  const plan = materializeProductTestPlan();
  assert.deepEqual(plan.unowned_test_files, []);
  assert.equal(plan.suites.some((suite) => suite.test_refs.some((path) => path.endsWith("/glm-flash-v1/test.mjs"))), false);
  assert.equal(plan.suites.some((suite) => suite.test_refs.some((path) => path.endsWith("/continuous-construction-task-loop/test/continuous-construction-adapter.test.mjs"))), false);
  assert.equal(plan.suites.some((suite) => suite.runner === "cargo-test"), false);
  assert.equal(plan.suites.some((suite) => suite.target_id === "integration:are-product-package" && suite.runner === "python-unittest" && suite.test_refs.some((path) => path.endsWith("/agent-reasoning-engine/tests/test_negative_mutations.py"))), true);
  assert.equal(plan.suites.some((suite) => suite.target_id === "component:conversation-runtime" && suite.test_refs.length === 4), true);
  assert.equal(plan.suites.some((suite) => suite.target_id === "component:are-mcp-server"), false);
  assert.equal(plan.suites.some((suite) => suite.target_id === "component:dsh-gateway-backend-adapter"), false);
  assert.equal(plan.suites.some((suite) => suite.test_refs.some((path) => path.includes("/evolution-runtime/research/"))), false);
});

test("package and product versions identify the same release candidate", () => {
  const root = new URL("..", import.meta.url).pathname;
  const packageManifest = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
  const productProfile = JSON.parse(readFileSync(resolve(root, "product.json"), "utf8"));
  assert.equal(packageManifest.version, productProfile.version);
  assert.equal(packageManifest.private, true);
});

test("selected wrapper test evidence remains packaged while runtime and research evidence stay excluded", () => {
  const closure = materializeProductClosure({include: ["codex-app-server-wrapper"]});
  assert.ok(closure.files.some(file => file.path.includes("/test/evidence/requirement-change-001.manifest.json")));
  assert.equal(closure.files.some(file => file.path.includes("/packages/evolution-runtime/evidence/")), false);
  assert.equal(closure.files.some(file => file.path.includes("/packages/evolution-runtime/research-records/")), false);
  assert.equal(closure.files.some(file => file.path.endsWith("/packages/evolution-runtime/test/benchmark-research-v1.test.mjs")), false);
});

test("integrated product candidate is deterministic, current, and non-authorizing", () => {
  const left = materializeProductCandidate();
  const right = materializeProductCandidate();
  assert.deepEqual(left, right);
  assert.equal(verifyProductCandidate(left).status, "PASS");
  assert.equal(left.product_approval.status, "not-requested");
  assert.equal(left.authority_effect, "none");
  assert.equal(left.construction.operational_support.every((entry) => entry.disposition === "deferred"), true);
});

function canaryFixture() {
  return {
    schema_version: "are.failure-learning-canary-result/v1",
    mode: "failure-learning-canary",
    status: "KEEP",
    baseline: {status: "FAIL", metrics: {stale_reuse_incidents: 5}},
    treatment: {status: "PASS", metrics: {stale_reuse_incidents: 0}},
    holdout: {status: "PASS"},
    hypothesis: {record_id: "hypothesis:1", implementation_pattern: "bind-refresh-assessment-before-cache-eligibility"},
    variant: {record_id: "variant:1"},
    comparison: {record_id: "comparison:1", outcome: "KEEP"},
    learning_decision: {record_id: "learning:1", disposition: "candidate-supported"},
    retained_learning: {epoch: {epoch_digest: "a".repeat(64)}},
    provider_cache_telemetry: {disposition: "unobserved"},
  };
}

test("test receipt binds stable product evidence and the failure-learning canary", () => {
  const candidate = materializeProductCandidate();
  const plan = materializeProductTestPlan();
  const testEvidence = projectProductTestResult({
    schema_version: "are.product-test-result/v1",
    status: "PASS",
    product_id: candidate.product.product_id,
    product_version: candidate.product.version,
    source_closure_digest: candidate.source_closure.closure_digest,
    test_plan_digest: plan.plan_digest,
    execution_mode: "isolated-source-closure",
    total_test_files: plan.suites.reduce((sum, suite) => sum + suite.test_refs.length, 0),
    total_test_cases: plan.suites.length,
    results: plan.suites.map((suite) => ({target_ref: suite.target_ref, target_id: suite.target_id, runner: suite.runner, test_files: suite.test_refs.length, test_paths: suite.test_refs,
      test_cases: 1, accounting:{tests:1,passed:1,failed:0,cancelled:0,skipped:0,todo:0,filtered:0},status: "PASS", elapsed_ms: 19.8})),
  });
  assert.deepEqual(testEvidence.volatile_fields_excluded, ["elapsed_ms"]);
  const canary = materializeFailureLearningCanaryEvidence(canaryFixture());
  assert.equal(verifyFailureLearningCanaryEvidence(canary).status, "PASS");
  const candidateBytes = Buffer.from(`${JSON.stringify(candidate, null, 2)}\n`);
  const canaryBytes = Buffer.from(`${JSON.stringify(canary, null, 2)}\n`);
  const receipt = materializeProductTestReceipt({candidate, candidate_bytes: candidateBytes, test_evidence: testEvidence, canary_evidence: canary, canary_evidence_bytes: canaryBytes});
  assert.equal(receipt.status, "PASS", receipt.reason_codes.join(","));
  assert.equal(verifyProductTestReceipt(receipt, {candidate, candidate_bytes: candidateBytes, canary_evidence: canary, canary_evidence_bytes: canaryBytes}).status, "PASS");
  assert.equal(receipt.product_approval.status, "not-requested");
});

test("candidate and receipt verification fail closed on tampering", () => {
  const candidate = materializeProductCandidate();
  const tamperedCandidate = {...candidate, status: "approved"};
  assert.equal(verifyProductCandidate(tamperedCandidate, {compare_current: false}).status, "BLOCK");
  const canary = materializeFailureLearningCanaryEvidence(canaryFixture());
  const tamperedCanary = {...canary, treatment: {...canary.treatment, stale_reuse_incidents: 1}};
  assert.equal(verifyFailureLearningCanaryEvidence(tamperedCanary).status, "BLOCK");
});
