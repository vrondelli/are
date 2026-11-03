import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
import test from "node:test";

import {compileRepositoryRuntimeBundle, computeRepositoryRuntimeBundleDigest, loadVerifiedRepositoryRuntimeBundle} from "../index.mjs";
import {selectSemanticDomain} from "../../semantic-input-runtime/index.mjs";
import {materializeStandaloneDistribution} from "../../../src/distribution.mjs";
import {COMPANION_RUNTIME_SOURCE_OPTIONS} from "../../../src/product.mjs";

const bundlePath = new URL("../profiles/repository-runtime-v1.json", import.meta.url).pathname;

function semanticBundleFixture(t) {
  const root = mkdtempSync(resolve(tmpdir(), 'are-semantic-bundle230-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const profile = JSON.parse(readFileSync(new URL('../profiles/repository-codex-0162-alpha17.candidate.json', import.meta.url)));
  profile.semantic_evaluation.enabled = true; // Source-only fixture, never a promoted profile.
  const profilePath = resolve(root, 'source-profile.json');
  writeFileSync(profilePath, JSON.stringify(profile));
  const compiled = compileRepositoryRuntimeBundle({profile_path: profilePath,
    policy_bundle_path: new URL('../../request-decision-router/profiles/cyberalchemy-route-pack-v1.json', import.meta.url).pathname,
    repository_root: new URL('../../../../../../', import.meta.url).pathname});
  assert.equal(compiled.ok, true, JSON.stringify(compiled.reason_codes));
  const path = resolve(root, 'runtime.json');
  writeFileSync(path, JSON.stringify(compiled.value));
  return {root, path, compiled: compiled.value};
}

test('enabled semantic runtime bundle restores an owner-verified profile, not a JSON clone', t => {
  const f = semanticBundleFixture(t);
  const loaded = loadVerifiedRepositoryRuntimeBundle(f.path, {runtime_root: f.root});
  assert.equal(loaded.ok, true, JSON.stringify(loaded.reason_codes));
  const selected = selectSemanticDomain({objective_kind: 'define'},
    {selected: {route_id: 'CA2-ROUTE-DEFINE'}}, loaded.semantic_profile);
  assert.equal(selected.ok, true, JSON.stringify(selected.reason_codes));
  assert.equal(f.compiled.semantic_profile.schema_version, 'are.semantic-input-capsule/v1');
});

test('enabled semantic runtime bundle refuses legacy serialized profile rather than borrowing checkout', t => {
  const f = semanticBundleFixture(t);
  const old = JSON.parse(readFileSync(bundlePath, 'utf8'));
  const changed = structuredClone(f.compiled);
  changed.semantic_profile = old.semantic_profile;
  changed.bundle_digest = computeRepositoryRuntimeBundleDigest(changed);
  writeFileSync(f.path, JSON.stringify(changed));
  const loaded = loadVerifiedRepositoryRuntimeBundle(f.path);
  assert.equal(loaded.ok, false);
  assert.ok(loaded.reason_codes.includes('runtime-bundle.semantic-capsule-required'));
});

test('enabled semantic runtime bundle refuses nested corruption after outer resealing', t => {
  const f = semanticBundleFixture(t);
  const changed = structuredClone(f.compiled);
  changed.semantic_profile.providers[0].content_utf8 += ' ';
  changed.bundle_digest = computeRepositoryRuntimeBundleDigest(changed);
  writeFileSync(f.path, JSON.stringify(changed));
  const loaded = loadVerifiedRepositoryRuntimeBundle(f.path);
  assert.equal(loaded.ok, false);
  assert.ok(loaded.reason_codes.some(code => code.startsWith('semantic.capsule-')));
});

test('enabled semantic runtime bundle loads in a copied package with original checkout reads forbidden', t => {
  const f = semanticBundleFixture(t);
  const fullPlan = JSON.parse(readFileSync(new URL('../../dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json', import.meta.url)));
  assert.equal(fullPlan.feature_obligations.length,35);
  assert.equal(fullPlan.unresolved_decisions.length,11);
  assert.equal(fullPlan.source_refs.length,12);
  const planPath = resolve(f.root,'full-plan.json');
  writeFileSync(planPath,JSON.stringify(fullPlan));
  const distribution = materializeStandaloneDistribution(resolve(f.root, 'copy'), COMPANION_RUNTIME_SOURCE_OPTIONS);
  const copied = resolve(distribution.output_root, 'cyberAlchemy-v2/implementation/agent-reasoning-engine/packages');
  const sourceRoot = new URL('../../../../../', import.meta.url).pathname;
  const script = `
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import {createHash} from 'node:crypto';
    import {createServer} from 'node:net';
    import {syncBuiltinESMExports} from 'node:module';
    import {resolve} from 'node:path';
    import {fileURLToPath, pathToFileURL} from 'node:url';
    const original = fs.readFileSync;
    const originalOpen = fs.openSync;
    fs.readFileSync = function(path, ...args) {
      const actual = path instanceof URL ? fileURLToPath(path) : typeof path === 'string' ? resolve(path) : '';
      if (actual.startsWith(${JSON.stringify(sourceRoot)})) throw new Error('original-checkout-read-forbidden');
      return original.call(this, path, ...args);
    };
    fs.openSync = function(path, ...args) {
      const actual = path instanceof URL ? fileURLToPath(path) : typeof path === 'string' ? resolve(path) : '';
      if (actual.startsWith(${JSON.stringify(sourceRoot)})) throw new Error('original-checkout-open-forbidden');
      return originalOpen.call(this, path, ...args);
    };
    syncBuiltinESMExports();
    const runtime = await import(pathToFileURL(${JSON.stringify(resolve(copied, 'codex-app-server-wrapper/src/repository-runtime-bundle.mjs'))}));
    const owner = await import(pathToFileURL(${JSON.stringify(resolve(copied, 'semantic-input-runtime/index.mjs'))}));
    const loaded = runtime.loadVerifiedRepositoryRuntimeBundle(${JSON.stringify(f.path)});
    assert.equal(loaded.ok, true, JSON.stringify(loaded.reason_codes));
    const selection = owner.selectSemanticDomain({objective_kind:'define'},
      {selected:{route_id:'CA2-ROUTE-DEFINE'}}, loaded.semantic_profile);
    assert.equal(selection.ok, true, JSON.stringify(selection.reason_codes));
    assert.equal(loaded.context_source_provider().ok, true);
    const api = await import(pathToFileURL(${JSON.stringify(resolve(copied, 'codex-app-server-wrapper/index.mjs'))}));
    // Decoder/factory portability only: not the full-feature Host journey or native acceptance.
    const contextOwner = await import(pathToFileURL(${JSON.stringify(resolve(copied, 'context-basis-runtime/index.mjs'))}));
    const nativeSemantic = await import(pathToFileURL(${JSON.stringify(resolve(copied, 'module-port/native-semantic-adapter.mjs'))}));
    const framing = await import(pathToFileURL(${JSON.stringify(resolve(copied, 'codex-app-server-wrapper/src/plan-requirement-projection.mjs'))}));
    const preflight = api.evaluateTurnPreflight({message:{id:1,method:'turn/start',params:{threadId:'portable-owner-text',
      input:[{type:'text',text:'Define a bounded reasoning epoch.'}]}},
      turn_binding:loaded.value.turn_bindings.default,decision_profile:loaded.decision_profile,
      definition_catalog:loaded.definition_catalog,ontology_snapshot:loaded.ontology_snapshot,
      instructions:loaded.instructions,supplemental_context_items:loaded.supplemental_context_items,
      context:loaded.value.context,current_sources:loaded.source_snapshot,projection_policy:loaded.value.context_projection},
      {module_port:nativeSemantic.createNativeSemanticModulePort()});
    assert.equal(preflight.action,'forward',JSON.stringify(preflight.directive));
    const envelope=preflight.context_envelope;
    assert.ok(envelope.value.included_items.length>0);
    const plan=JSON.parse(fs.readFileSync(${JSON.stringify(planPath)},'utf8'));
    const fragments={portable:{kind:'application',value:{text:'Preserve café 日本語 🦉 literal ^ and |',authority_effect:'none'}}};
    const delivery=contextOwner.materializeOwnerBoundContextDelivery(envelope,{expected_envelope_digest:envelope.digest,
      parent_plan:plan,semantic_fragments:fragments});
    assert.equal(delivery.ok,true,JSON.stringify(delivery.reason_codes));
    assert.equal(delivery.binding.schema_version,'are.context-delivery-binding/v4');
    const message={params:{additionalContext:{'cyberalchemy.are.context-basis':{kind:'application',
      value:JSON.stringify({schema_version:'are.codex-context-fragment/v7',context_envelope_digest:envelope.digest})},
      'cyberalchemy.are.context-delivery':{kind:'application',value:JSON.stringify(delivery.value)}}}};
    const frameOptions={framing_schema:'are.native-context-manifest/v3'};
    const wire=framing.projectNativeContextMessage(message,frameOptions);
    const restored=framing.restoreNativeContextMessage(wire,frameOptions);
    assert.deepEqual(restored,message);
    const decoded=contextOwner.restoreOwnerBoundContextDelivery(JSON.parse(restored.params.additionalContext[
      'cyberalchemy.are.context-delivery'].value),delivery.binding,{envelope,expected_envelope_digest:envelope.digest});
    assert.equal(decoded.ok,true,JSON.stringify(decoded.reason_codes));
    assert.deepEqual(decoded.value.selected_context_items,envelope.value.included_items);
    assert.deepEqual(decoded.value.parent_plan,plan);
    assert.deepEqual(decoded.value.semantic_fragments,fragments);
    assert.equal(decoded.value.parent_plan.feature_obligations.length,35);
    assert.equal(decoded.value.parent_plan.unresolved_decisions.length,11);
    assert.equal(decoded.value.parent_plan.source_refs.length,12);
    assert.equal(contextOwner.restoreOwnerBoundContextDelivery(delivery.value,delivery.binding,
      {envelope,expected_envelope_digest:'0'.repeat(64)}).ok,false);
    assert.equal(contextOwner.restoreContextDeliveryProjection(delivery.value,delivery.binding).ok,false);
    assert.throws(()=>framing.restoreNativeContextMessage(wire,{framing_schema:'are.native-context-manifest/v2'}));
    const damaged=structuredClone(wire);
    delete damaged.params.additionalContext['are.p.0'];
    assert.throws(()=>framing.restoreNativeContextMessage(damaged,frameOptions));
    const selectedFactory=api.createGatewayWrapperFactory({loaded,effective_profile:loaded.value,backend_agent:'codex',
      allow_prepared_continuations:true,allow_acknowledged_prepared_prompts:true,allow_compact_prepared_context:true,
      allow_owner_text_context:true,wrapper_constructor:input=>input});
    assert.equal(selectedFactory({consumer_id:'codex:human-chat',lane:'interaction-bound'}).allow_owner_text_context,true);
    const origin = await import(pathToFileURL(${JSON.stringify(resolve(copied, 'codex-app-server-wrapper/src/completed-objective-origin.mjs'))}));
    const rootOriginOwner = await import(pathToFileURL(${JSON.stringify(resolve(copied, '../src/hosted-continuation-owner.mjs'))}));
    const initialPromptOwner = await import(pathToFileURL(${JSON.stringify(resolve(copied, '../src/hosted-prepared-prompt-owner.mjs'))}));
    assert.equal(typeof rootOriginOwner.createHostedContinuationOwner,'function');
    assert.equal(typeof initialPromptOwner.createHostedPreparedPromptOwner,'function');
    assert.equal(origin.validOriginatingSourceContext({objective_kind:'implement',field_postures:{objective_kind:'inferred'}}),false);
    assert.equal(origin.GATEWAY_COMPLETED_OBJECTIVE_GET,'cyberalchemy/gateway/completedObjective/get');
    const callback = () => {throw Error('construction-must-not-invoke-provider');};
    const factory = api.createGatewayWrapperFactory({loaded, effective_profile: loaded.value,
      backend_agent:'codex', wrapper_constructor: input => input,
      allow_prepared_continuations:true,
      provider_bindings:new Map([['codex:human-chat',{lane:'interaction-bound',
        providers:{semantic_input_provider:callback}}]])});
    const wrapperInput = factory({consumer_id:'codex:human-chat',lane:'interaction-bound'});
    assert.equal(wrapperInput.allow_prepared_continuations,true);
    assert.equal(wrapperInput.require_hosted_input_attestation,true);
    assert.equal(wrapperInput.semantic_profile, loaded.semantic_profile);
    assert.equal(wrapperInput.decision_profile, loaded.decision_profile);
    assert.equal(wrapperInput.semantic_input_provider, callback);
    const bindingObservation = factory.inspectProviderBindings();
    assert.equal(bindingObservation.status, 'explicit-bindings-present');
    assert.equal(bindingObservation.qualification, 'unqualified');
    assert.equal(bindingObservation.invocation_posture, 'not-observed');
    assert.deepEqual(bindingObservation.consumers.find(row => row.consumer_id === 'codex:human-chat')
      .explicit_providers, ['semantic_input_provider']);
    assert.equal(owner.selectSemanticDomain({objective_kind:'define'},
      {selected:{route_id:'CA2-ROUTE-DEFINE'}}, wrapperInput.semantic_profile).ok, true);
    const ipc = await import(pathToFileURL(${JSON.stringify(resolve(copied, 'codex-app-server-wrapper/src/gateway-provider-endpoint.mjs'))}));
    const path = resolve(${JSON.stringify(f.root)}, 'provider.json');
    const socketPath = process.platform === 'win32' ? '\\\\\\\\.\\\\pipe\\\\are-copy235-' + process.pid
      : resolve(${JSON.stringify(f.root)}, 'provider.sock');
    const endpointSelection = {schema_version:'are.gateway-provider-endpoint-selection/v1',backend_agent:'codex',
      socket_path:socketPath,bindings:[{consumer_id:'codex:human-chat',lane:'interaction-bound',
        providers:['semantic_input_provider'],requirement_seed:'none'}],
      limits:{timeout_ms:1000,max_frame_bytes:8192,max_in_flight:1}};
    fs.writeFileSync(path, JSON.stringify(endpointSelection), {mode:0o600});
    const pin = createHash('sha256').update(fs.readFileSync(path)).digest('hex');
    const selected = api.loadGatewayProviderSelection({selection_path:path,selection_sha256:pin,
      loaded_profile:loaded.value,backend_agent:'codex'});
    const token = 'c'.repeat(64);
    const server = createServer(socket => {
      let hello, buffer = '';
      socket.on('error', () => {});
      socket.on('data', chunk => {
        buffer += chunk.toString('utf8');
        if (!buffer.endsWith('\\n')) return;
        const frame = JSON.parse(buffer); buffer = '';
        if (!hello) {
          assert.equal(ipc.verifyGatewayProviderHello(frame, {token,selection_digest:selected.selection_digest,
            consumer_id:'codex:human-chat',lane:'interaction-bound',provider_kind:'semantic_input_provider'}), true);
          assert.equal(Object.hasOwn(frame,'input'),false);
          hello = frame; socket.write(ipc.encodeGatewayProviderFrame(ipc.createGatewayProviderHelloResponse(frame,token)));
        } else {
          assert.equal(ipc.verifyGatewayProviderRequest(frame,{hello,token}),true);
          socket.end(ipc.encodeGatewayProviderFrame(ipc.createGatewayProviderResponse(frame,{},token)));
        }
      });
    });
    await new Promise(resolveReady => server.listen(socketPath,resolveReady));
    if (process.platform !== 'win32') fs.chmodSync(socketPath,0o600);
    const client = api.createGatewayProviderEndpointClient({selected,token});
    try {
      const portableFactory = api.createGatewayWrapperFactory({loaded,effective_profile:loaded.value,
        backend_agent:'codex',provider_bindings:client.bindings(),wrapper_constructor:input=>input});
      const portableInput = portableFactory({consumer_id:'codex:human-chat',lane:'interaction-bound'});
      assert.equal(portableInput.semantic_profile,loaded.semantic_profile);
      assert.deepEqual(await portableInput.semantic_input_provider({completion_message:{params:{threadId:'portable235'}},
        turn_state:{request_ref:'portable-fixture'}}),{});
    } finally {client.close();await new Promise(resolveClosed=>server.close(resolveClosed));}
    console.log(JSON.stringify({portable:true,owner_verified:true,gateway_factory:true,provider_ipc:true,
      owner_text_portable:true,source_mode:loaded.source_mode}));
  `;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: f.root, encoding: 'utf8', timeout: 30_000, env: {PATH: process.env.PATH}});
  assert.equal(child.status, 0, child.stderr || child.error?.message);
  assert.deepEqual(JSON.parse(child.stdout), {portable: true, owner_verified: true, gateway_factory: true, provider_ipc: true,
    owner_text_portable:true, source_mode: 'product-bundle'});
});

test("repository runtime bundle supplies a fixed product context epoch", () => {
  const loaded = loadVerifiedRepositoryRuntimeBundle(bundlePath);
  assert.equal(loaded.ok, true, JSON.stringify(loaded));
  assert.equal(loaded.source_mode, "product-bundle");
  assert.equal(loaded.context_source_provider().source_snapshot.length > 0, true);
  assert.deepEqual(loaded.context_source_provider().source_snapshot, loaded.source_snapshot);
  assert.equal(loaded.decision_profile.profile_digest, loaded.context_source_provider().decision_profile.profile_digest);
  assert.equal(loaded.context_source_provider().decision_profile, loaded.decision_profile,
    "the fixed context must retain the admitted profile's verification identity");
  assert.match(loaded.value.gateway.session_store.path, /codex-app-server-wrapper\/\.runtime\/gateway-sessions\.jsonl$/u);
  const interactionConsumers = loaded.value.gateway.allowed_clients
    .filter((client) => client.lane === "interaction-bound").map((client) => client.consumer_id);
  assert.ok(interactionConsumers.includes("codex:define-cli"));
  assert.ok(interactionConsumers.includes("codex:desktop-wsl"));
  assert.ok(interactionConsumers.includes("codex:human-chat"));
  assert.notEqual(interactionConsumers.indexOf("codex:define-cli"), interactionConsumers.indexOf("codex:human-chat"));
});

test("repository runtime bundle rejects tampering without a live-source fallback", () => {
  const temporary = mkdtempSync(resolve(tmpdir(), "are-runtime-bundle-test-"));
  try {
    const value = JSON.parse(readFileSync(bundlePath, "utf8"));
    value.instructions[0].content += " tampered";
    const copy = resolve(temporary, "tampered.json");
    writeFileSync(copy, JSON.stringify(value));
    const loaded = loadVerifiedRepositoryRuntimeBundle(copy);
    assert.equal(loaded.ok, false);
    assert.match(loaded.reason_codes.join(), /runtime-bundle.digest-mismatch/u);
  } finally {
    rmSync(temporary, {recursive: true, force: true});
  }
});

test("repository runtime bundle rejects an unavailable compiled policy artifact", () => {
  const temporary = mkdtempSync(resolve(tmpdir(), "are-runtime-policy-missing-"));
  try {
    const loaded = loadVerifiedRepositoryRuntimeBundle(bundlePath, {
      policy_bundle_path: resolve(temporary, "missing.json"),
    });
    assert.equal(loaded.ok, false);
    assert.ok(loaded.reason_codes.includes("runtime-bundle.policy-bundle-unverified"));
  } finally {
    rmSync(temporary, {recursive: true, force: true});
  }
});

test("repository runtime bundle rejects policy digest drift even with a resealed runtime bundle", () => {
  const temporary = mkdtempSync(resolve(tmpdir(), "are-runtime-policy-drift-"));
  try {
    const bundle = JSON.parse(readFileSync(bundlePath, "utf8"));
    bundle.policy_bundle_digest = "f".repeat(64);
    bundle.bundle_digest = computeRepositoryRuntimeBundleDigest(bundle);
    const copy = resolve(temporary, "drifted-runtime.json");
    writeFileSync(copy, JSON.stringify(bundle));
    const loaded = loadVerifiedRepositoryRuntimeBundle(copy);
    assert.equal(loaded.ok, false);
    assert.ok(loaded.reason_codes.includes("runtime-bundle.policy-bundle-digest-mismatch"));
  } finally {
    rmSync(temporary, {recursive: true, force: true});
  }
});
