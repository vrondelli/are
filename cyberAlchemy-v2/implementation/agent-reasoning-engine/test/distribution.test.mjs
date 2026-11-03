import assert from "node:assert/strict";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
import {spawnSync} from "node:child_process";
import test from "node:test";
import {pathToFileURL} from "node:url";

import {materializeStandaloneDistribution} from "../src/distribution.mjs";
import {COMPANION_RUNTIME_SOURCE_OPTIONS, materializeProductClosure, productRoot, projectRoot, repositoryRoot} from "../src/product.mjs";

test("standalone distribution rejects the source project and its ancestors as output", () => {
  assert.throws(() => materializeStandaloneDistribution(resolve(projectRoot, ".distribution-guard-test-output")),
    /distribution\.output-inside-source-repository/u);
  assert.throws(() => materializeStandaloneDistribution(projectRoot),
    /distribution\.output-inside-source-repository/u);
  assert.throws(() => materializeStandaloneDistribution(repositoryRoot),
    /distribution\.output-inside-source-repository/u);
});

test("standalone distribution runs without Alch or DomainSpec trees", () => {
  const temporary = mkdtempSync(resolve(tmpdir(), "are-standalone-"));
  const output = resolve(temporary, "distribution");
  try {
    const receipt = materializeStandaloneDistribution(output);
    assert.equal(receipt.forbidden_dependencies.length, 0);
    assert.equal(receipt.file_count > 100, true);
    const productRoot = resolve(output, "cyberAlchemy-v2/implementation/agent-reasoning-engine");
    const doctor = spawnSync(process.execPath, [resolve(productRoot, "bin/are.mjs"), "doctor", "--json"], {
      cwd: productRoot,
      encoding: "utf8",
      timeout: 30_000,
    });
    assert.equal(doctor.status, 0, `${doctor.stdout}\n${doctor.stderr}`);
    assert.equal(JSON.parse(doctor.stdout).status, "PASS");
    const routeInput = {
      schema_version: "are.cli-request/v1",
      session_id: "standalone-distribution-test",
      request_id: "route-1",
      request: {
        raw_request: "Explain the routing architecture",
        objective_kind: "understand",
        requested_effects: [],
        target_refs: [],
        constraints: [],
        evidence_refs: [],
        field_postures: {request_id: "inferred", raw_request: "explicit", objective_kind: "inferred", requested_effects: "absent", target_refs: "absent", constraints: "absent", evidence_refs: "absent"},
      },
    };
    const runtimeSchema = resolve(productRoot, "schemas/cli-request.schema.json");
    assert.equal(JSON.parse(readFileSync(runtimeSchema, "utf8")).$id, "are.cli-request/v1");
    // The repository-facing contract remains in the distribution for callers,
    // but ARE route/context execution must not load that external copy.
    rmSync(resolve(output, "cyberAlchemy-v2/agent-routing/capabilities/are-cli/request.schema.json"));
    const routed = spawnSync(process.execPath, [resolve(productRoot, "bin/are.mjs"), "decide", "route"], {
      cwd: productRoot,
      input: JSON.stringify(routeInput),
      encoding: "utf8",
      timeout: 30_000,
    });
    assert.equal(routed.status, 0, `${routed.stdout}\n${routed.stderr}`);
    const routeResult = JSON.parse(routed.stdout);
    assert.equal(routeResult.route_contract.route_id, "CA2-ROUTE-UNDERSTAND");
    assert.equal(typeof routeResult.policy_bundle_digest, "string");
    const contextInput = {...routeInput, previous_receipt: routeResult.receipt};
    const context = spawnSync(process.execPath, [resolve(productRoot, "bin/are.mjs"), "decide", "context"], {
      cwd: productRoot,
      input: JSON.stringify(contextInput),
      encoding: "utf8",
      timeout: 30_000,
    });
    assert.equal(context.status, 0, `${context.stdout}\n${context.stderr}`);
    const contextResult = JSON.parse(context.stdout);
    assert.equal(contextResult.kind, "direct");
    assert.equal(contextResult.result.source_mode, "product-bundle");
    assert.equal(typeof contextResult.result.source_epoch_digest, "string");
    assert.throws(() => readFileSync(resolve(output, "domainspec-core/README.md")), /ENOENT/u);
    assert.throws(() => readFileSync(resolve(output, "cyberAlchemy-v2/language/capabilities/alchlang/README.md")), /ENOENT/u);
  } finally {
    rmSync(temporary, {recursive: true, force: true});
  }
});

test("DSH extension materializes independently with an explicit locked install contract", () => {
  const temporary = mkdtempSync(resolve(tmpdir(), "are-dsh-extension-"));
  const output = resolve(temporary, "distribution");
  try {
    const receipt = materializeStandaloneDistribution(output, {include: ["dsh-gateway-backend-adapter", "codex-app-server-wrapper"]});
    assert.equal(receipt.selection.includes("dsh-gateway-backend-adapter"), true);
    assert.deepEqual(receipt.install_contracts.map((contract) => contract.component_id), ["dsh-gateway-backend-adapter"]);
    const extensionRoot = resolve(output, "cyberAlchemy-v2/implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter");
    assert.equal(JSON.parse(readFileSync(resolve(extensionRoot, "package-lock.json"), "utf8")).lockfileVersion, 3);
    assert.throws(() => readFileSync(resolve(extensionRoot, "node_modules/@deepseek-ai/dsh/package.json")), /ENOENT/u);
  } finally {
    rmSync(temporary, {recursive: true, force: true});
  }
});

test('native runtime source composition executes existing observers without full research or implicit installation', {
  skip: !existsSync(resolve(productRoot,'packages/evolution-runtime/SOURCE-VIEWS.md'))
    && 'optional supplied-evidence source view is absent from this minimum-Core extraction',
}, async () => {
  const temporary=mkdtempSync(resolve(tmpdir(),'are-supplied-source-view-'));
  try {
    const output=resolve(temporary,'distribution');
    const receipt=materializeStandaloneDistribution(output,COMPANION_RUNTIME_SOURCE_OPTIONS);
    assert.equal(receipt.mode,'product');assert.ok(receipt.selection.includes('evolution-supplied-evidence-source'));
    assert.ok(receipt.selection.includes('dsh-gateway-backend-adapter'));assert.ok(receipt.selection.includes('are-mcp-server'));
    assert.ok(!receipt.selection.includes('evolution-runtime'));assert.equal(receipt.authority_effect,'none');
    assert.deepEqual(receipt.install_contracts.map(row=>row.component_id),['dsh-gateway-backend-adapter']);
    const root=resolve(output,'cyberAlchemy-v2/implementation/agent-reasoning-engine'),evolution=resolve(root,'packages/evolution-runtime');
    for(const file of ['bin/evolve.mjs','bin/research-dag.mjs','bin/research-work.mjs','test','fixtures','research-records']) {
      assert.equal(existsSync(resolve(evolution,file)),false,file);
    }
    assert.equal(existsSync(resolve(root,'packages/dsh-gateway-backend-adapter/node_modules')),false);
    for(const file of ['managed-event-runner-v1.mjs','managed-event-reader-v1.mjs'])
      assert.deepEqual(readFileSync(resolve(evolution,'research/g03-beam-r1',file)),
        readFileSync(resolve(productRoot,'packages/evolution-runtime/research/g03-beam-r1',file)));
    assert.ok(materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS).files.filter(row=>row.path.includes('/evolution-runtime/research/')).every(row=>
      /\/managed-event-(runner|reader)-v1\.mjs$/u.test(row.path)), 'only explicitly selected public-library sources, never campaigns');
    const isolated=await import(pathToFileURL(resolve(root,'src/product.mjs')).href);
    assert.equal(isolated.inspectProduct(COMPANION_RUNTIME_SOURCE_OPTIONS).status,'PASS');
    const manifestPath=resolve(evolution,'package.json'),manifestBytes=readFileSync(manifestPath);
    assert.deepEqual(manifestBytes,readFileSync(resolve(productRoot,'packages/evolution-runtime/package.json')),
      'source-view assembly must not silently rewrite the concurrent package manifest');
    const manifest=JSON.parse(manifestBytes);
    assert.equal(manifest.exports['./research-storage'],'./research-storage.mjs');
    for(const file of ['research-storage.mjs','src/research-storage-policy-v1.mjs',
      'src/research-storage-lifecycle-v1.mjs','src/research-storage-canary-v1.mjs']) {
      assert.deepEqual(readFileSync(resolve(evolution,file)),readFileSync(resolve(productRoot,'packages/evolution-runtime',file)),file);
    }
    assert.equal(existsSync(resolve(evolution,'bin/research-storage-canary.mjs')),false,
      'the storage library does not silently pull in its development command');
    const library=spawnSync(process.execPath,['--input-type=module','-e',
      "const library=await import('@cyberalchemy/evolution-runtime/research-storage'); console.log(JSON.stringify(Object.keys(library).sort()));"],
    {cwd:evolution,encoding:'utf8',timeout:30000});
    assert.equal(library.status,0,`${library.stdout}\n${library.stderr}`);
    assert.ok(JSON.parse(library.stdout).includes('createResearchStorageLifecycle'));
    assert.ok(JSON.parse(library.stdout).includes('runResearchStorageCanary'));
    const validClosure=isolated.materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS);
    assert.equal(validClosure.closure_digest,receipt.closure_digest);
    const dangling={...manifest,exports:{...manifest.exports,'./unselected':'./omitted-export.mjs'}};
    writeFileSync(manifestPath,JSON.stringify(dangling));
    assert.throws(()=>isolated.materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS),
      /product.source-view-export-unavailable:omitted-export.mjs/u);
    assert.equal(isolated.inspectProduct(COMPANION_RUNTIME_SOURCE_OPTIONS).status,'FAIL');
    assert.equal(isolated.inspectProduct().status,'PASS','an optional manifest defect must not block unselected Core');
    writeFileSync(manifestPath,manifestBytes);
    const exported=resolve(evolution,'research-storage.mjs'),exportBytes=readFileSync(exported);
    rmSync(exported);symlinkSync(resolve(evolution,'index.mjs'),exported);
    assert.throws(()=>isolated.materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS),
      /product.component-source-file-invalid/u,'portable exports cannot be replaced by links');
    rmSync(exported);writeFileSync(exported,exportBytes);
    assert.equal(isolated.materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS).closure_digest,receipt.closure_digest);
    assert.throws(()=>isolated.materializeProductClosure({include:['evolution-runtime'],development:true}),
      'the reduced source view cannot masquerade as the full research package');
    const observed=spawnSync(process.execPath,[resolve(evolution,'bin/observe.mjs'),'--json','--registry-only'],{
      cwd:root,encoding:'utf8',timeout:30000,
    });
    assert.equal(observed.status,0,observed.stderr);const report=JSON.parse(observed.stdout);
    assert.equal(report.source,'candidate-registry-only');assert.equal(report.evidence_status,'not-observed');
    assert.equal(report.root_status,'not-configured');assert.equal(report.cycle_count,0);assert.equal(report.authority_effect,'none');
    const registry=JSON.parse(readFileSync(resolve(evolution,'registry/cycle-definitions.v1.json')));
    assert.ok(registry.definitions.every(row=>row.admission.enabled===false && row.admission.admitted===false));
    const privateRoot=resolve(temporary,'disposable-evolution-owner');
    const coordinated=spawnSync(process.execPath,[resolve(evolution,'bin/coordinate.mjs'),'--root',privateRoot],{
      cwd:root,encoding:'utf8',timeout:30000,input:JSON.stringify({schema_version:'are.evolution-coordination-cli-request/v1',operation:'inspect',input:{}}),
    });
    assert.equal(coordinated.status,0,`${coordinated.stdout}\n${coordinated.stderr}`);
    assert.equal(JSON.parse(coordinated.stdout).ok,true);
    const sourceView=JSON.parse(readFileSync(resolve(root,'product.json'))).components.find(row=>row.component_id==='evolution-supplied-evidence-source');
    const missing=resolve(evolution,'SOURCE-VIEWS.md');rmSync(missing);
    assert.equal(isolated.inspectProduct(COMPANION_RUNTIME_SOURCE_OPTIONS).status,'FAIL');
    assert.throws(()=>isolated.materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS));
    assert.equal(isolated.inspectProduct().status,'PASS','missing optional seed cannot block unselected Core');
    assert.ok(sourceView.source_files.includes('SOURCE-VIEWS.md'));
    mkdirSync(missing);
    assert.throws(()=>isolated.materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS),/product.component-source-file-invalid/u);
    rmSync(missing,{recursive:true,force:true});
    const outside=resolve(temporary,'outside-view.md');writeFileSync(outside,'outside the component');
    symlinkSync(outside,missing);
    assert.throws(()=>isolated.materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS),/product.component-source-file-invalid/u);
    rmSync(missing);symlinkSync(resolve(evolution,'package.json'),missing);
    assert.throws(()=>isolated.materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS),/product.component-source-file-invalid/u,
      'even a contained absolute symlink is not a portable regular seed file');
  } finally {rmSync(temporary,{recursive:true,force:true});}
});

test('extracted Companion source declares its development dependencies and refuses invalid native identity', {
  skip: !existsSync(resolve(productRoot, 'apps/desktop-companion/src-tauri/tauri.conf.json'))
    && 'optional Companion source is absent from this extracted minimum-Core package',
}, async () => {
  const temporary = mkdtempSync(resolve(tmpdir(), 'are-companion-composition-'));
  const options = {include: ['desktop-companion'], development: true};
  try {
    const output = resolve(temporary, 'distribution');
    const receipt = materializeStandaloneDistribution(output, options);
    assert.equal(receipt.mode, 'development');
    for (const id of ['desktop-companion', 'dsh-gateway-backend-adapter', 'evolution-supplied-evidence-source']) {
      assert.ok(receipt.selection.includes(id), id);
    }
    assert.deepEqual(receipt.install_contracts.map(record => record.component_id), ['dsh-gateway-backend-adapter']);
    const root = resolve(output, 'cyberAlchemy-v2/implementation/agent-reasoning-engine');
    const companion = resolve(root, 'apps/desktop-companion');
    const native = resolve(companion, 'src-tauri/tauri.conf.json');
    for (const name of ['dist', 'src-tauri/target', 'node_modules']) assert.equal(existsSync(resolve(companion, name)), false);
    assert.equal(existsSync(resolve(root, 'packages/dsh-gateway-backend-adapter/node_modules')), false);
    const isolated = await import(pathToFileURL(resolve(root, 'src/product.mjs')).href);
    assert.equal(isolated.inspectProduct().status, 'PASS');
    assert.equal(isolated.inspectProduct(options).status, 'PASS');
    assert.equal(isolated.materializeProductClosure({include: ['desktop-companion']}).mode,'product');
    assert.equal(receipt.selection.includes('evolution-runtime'),false);
    const original = readFileSync(native);
    for (const invalid of ['{', JSON.stringify({productName: '', version: '0.1.0'}),
      JSON.stringify({productName: 'ARE Companion'}), ' '.repeat(65537)]) {
      writeFileSync(native, invalid);
      const health = isolated.inspectProduct(options);
      assert.equal(health.status, 'FAIL');
      assert.ok(health.reason_codes.includes('product.component-package-invalid:desktop-companion'));
      assert.throws(() => isolated.materializeProductClosure(options));
    }
    rmSync(native);
    assert.equal(isolated.inspectProduct(options).status, 'FAIL');
    assert.throws(() => isolated.materializeProductClosure(options));
    // Broken, absent and generated optional native metadata do not contaminate Core.
    assert.equal(isolated.inspectProduct().status, 'PASS');
    writeFileSync(native, original);
    mkdirSync(resolve(companion, 'dist'), {recursive: true});
    writeFileSync(resolve(companion, 'dist/disposable-generated.js'), 'not a product source');
    const closure = isolated.materializeProductClosure(options);
    assert.equal(closure.files.some(row => row.path.includes('/apps/desktop-companion/dist/')), false);
    assert.equal(isolated.inspectProduct(options).status, 'PASS');
  } finally {rmSync(temporary, {recursive: true, force: true});}
});

test('extracted Core runs reusable owner contracts and imports the optional browser test without Companion or DSH fixtures', () => {
  const temporary = mkdtempSync(resolve(tmpdir(), 'are-core-owner-contract-'));
  try {
    const output = resolve(temporary, 'distribution');
    materializeStandaloneDistribution(output);
    const product = resolve(output, 'cyberAlchemy-v2/implementation/agent-reasoning-engine');
    assert.equal(existsSync(resolve(product, 'apps/desktop-companion')), false);
    assert.equal(existsSync(resolve(product, 'packages/dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json')), false);
    const env = {...process.env};
    for (const key of ['ARE_OBSERVE_NATIVE_UI_JOIN', 'ARE_OBSERVE_COMPANION_BROWSER_JOIN',
      'ARE_NATIVE_GUI_AUTHORIZED', 'ARE_PLAYWRIGHT_ROOT', 'ARE_CHROMIUM', 'NODE_TEST_CONTEXT']) delete env[key];
    const contract = spawnSync(process.execPath, ['--test', '--test-reporter=tap',
      resolve(product, 'packages/codex-app-server-wrapper/test/observe-owner-probe-contract.test.mjs')], {
      cwd: product, env, encoding: 'utf8', timeout: 30_000,
    });
    assert.equal(contract.status, 0, `${contract.stdout}\n${contract.stderr}`);
    assert.match(contract.stdout, /# pass 6\b/); assert.match(contract.stdout, /# skipped 0\b/);
    const optional = spawnSync(process.execPath, ['--test', '--test-reporter=tap',
      resolve(product, 'packages/codex-app-server-wrapper/test/owned-observe-browser.test.mjs')], {
      cwd: product, env, encoding: 'utf8', timeout: 30_000,
    });
    assert.equal(optional.status, 0, `${optional.stdout}\n${optional.stderr}`);
    assert.match(optional.stdout, /# pass 0\b/); assert.match(optional.stdout, /# skipped 1\b/);
  } finally {rmSync(temporary, {recursive: true, force: true});}
});
