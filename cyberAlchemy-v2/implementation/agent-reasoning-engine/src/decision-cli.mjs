import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {resolve} from "node:path";
import {loadVerifiedDecisionProfile, loadVerifiedRepositoryPolicyBundle, routeRequest, evaluateContinuation, createPendingApproval, createContinuationHandoff} from "../packages/request-decision-router/index.mjs";
import {loadRepositoryProfile, loadVerifiedRepositoryRuntimeBundle, evaluateTurnPreflight, evaluateEffectRequest} from "../packages/codex-app-server-wrapper/index.mjs";
import {deepFreeze, digestValue} from "../packages/codex-app-server-wrapper/src/canonical.mjs";
import {createNativeSemanticModulePort} from "../packages/module-port/native-semantic-adapter.mjs";
import {evaluateCliContextPreflight} from '../packages/codex-app-server-wrapper/src/preflight.mjs';
import {restorePackedContextEnvelope} from '../packages/context-basis-runtime/index.mjs';

const productRoot = fileURLToPath(new URL("../", import.meta.url));
export const repositoryRoot = resolve(productRoot, "../../..");
export const decisionProfilePath = resolve(productRoot, "packages/request-decision-router/profiles/cyberalchemy-v1.json");
export const policyBundlePath = resolve(productRoot, "packages/request-decision-router/profiles/cyberalchemy-route-pack-v1.json");
const wrapperProfilePath = resolve(productRoot, "packages/codex-app-server-wrapper/profiles/repository-v1.json");
export const runtimeBundlePath = resolve(productRoot, "packages/codex-app-server-wrapper/profiles/repository-runtime-v1.json");
const schemaPath = resolve(productRoot, "schemas/cli-request.schema.json");
export const MAX_INPUT_BYTES = 1024 * 1024;
export const operations = ["propose", "route", "context", "effect", "continue"];

// One exact request/profile primitive adapter only. Repeated owner fences can
// reuse the router's bounded pure lexical evidence; decisions, source reads,
// predecessors, approvals and context are ALWAYS reevaluated. Changing either
// input replaces the port, so unrelated requests cannot accumulate cached text.
let lastNativeSourcePort = null;
function nativeSourcePort(input, profile) {
  const key = digestValue({request: input.request, profile_digest: profile.profile_digest});
  if (lastNativeSourcePort?.key !== key)
    lastNativeSourcePort = {key, port: createNativeSemanticModulePort()};
  return lastNativeSourcePort.port;
}

// Deliberately only the JSON Schema keywords used by the local closed contract.
function check(value, schema, root, path = "$") {
  if (schema.$ref) return check(value, root.$defs[schema.$ref.split("/").at(-1)], root, path);
  const type = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (schema.type && ![schema.type].flat().includes(type)) throw new Error(`cli.input-type:${path}`);
  if (schema.const !== undefined && value !== schema.const) throw new Error(`cli.input-const:${path}`);
  if (schema.enum && !schema.enum.includes(value)) throw new Error(`cli.input-enum:${path}`);
  if (type === "string" && ((schema.minLength && !value.trim()) || value.length > (schema.maxLength ?? Infinity))) throw new Error(`cli.input-string:${path}`);
  if (type === "array") {
    if (value.length < (schema.minItems ?? 0) || value.length > (schema.maxItems ?? Infinity)) throw new Error(`cli.input-array:${path}`);
    if (schema.items) value.forEach((item, i) => check(item, schema.items, root, `${path}[${i}]`));
  }
  if (type === "object") {
    for (const key of schema.required ?? []) if (!Object.hasOwn(value, key)) throw new Error(`cli.input-required:${path}.${key}`);
    for (const [key, item] of Object.entries(value)) {
      if (schema.properties && Object.hasOwn(schema.properties, key)) check(item, schema.properties[key], root, `${path}.${key}`);
      else if (schema.additionalProperties === false) throw new Error(`cli.input-unknown:${path}.${key}`);
    }
  }
}

export function failure(reason_codes) {
  return {schema_version: "are.cli-result/v1", ok: false, kind: "block", reason_codes, authority_effect: "none"};
}

// Trusted local source inspection, NOT a model-context delivery operation.
// It verifies the same closed request, current route predecessor and owning
// runtime bundle/profile, but does not repeatedly encode/decode a context packet
// merely to compare source identities. Actual context/turn delivery still uses
// the existing mandatory-item, ownership and unchanged 32,768-byte checks.
export function inspectCliContextSources(input, paths = {}) {
  try {
    if (Buffer.byteLength(JSON.stringify(input)) > MAX_INPUT_BYTES) throw Error('cli.input-too-large');
    const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
    check(input, schema, schema);
    if (!input.previous_receipt || ['effect', 'continuation', 'proposal', 'context_delivery'].some(key => Object.hasOwn(input, key)))
      throw Error('cli.source-inspection-input-invalid');
    const {previous_receipt, ...routeInput} = input;
    const route = decide('route', routeInput, paths);
    if (!route.ok || route.kind !== 'direct' || digestValue(route.receipt) !== digestValue(previous_receipt))
      throw Error('cli.source-inspection-predecessor-unverified');
    const root = paths.repositoryRoot ?? repositoryRoot;
    const bundled = paths.runtimeBundlePath !== undefined || (paths.repositoryRoot === undefined && paths.wrapperProfilePath === undefined);
    const sources = bundled ? loadVerifiedRepositoryRuntimeBundle(paths.runtimeBundlePath ?? runtimeBundlePath)
      : loadRepositoryProfile(paths.wrapperProfilePath ?? wrapperProfilePath, root);
    if (!sources.ok || sources.decision_profile.profile_digest !== route.receipt.decision_profile_digest)
      throw Error('cli.source-inspection-profile-unverified');
    return deepFreeze({schema_version: 'are.cli-source-inspection/v1', ok: true,
      decision_profile_digest: route.receipt.decision_profile_digest,
      source_snapshot: sources.source_snapshot,
      source_epoch_digest: sources.source_epoch_digest ?? digestValue(sources.source_snapshot),
      runtime_profile_digest: digestValue(sources.value),
      context_delivery_qualified: false, model_dispatch_qualified: false, authority_effect: 'none'});
  } catch (error) {
    return {schema_version: 'are.cli-source-inspection/v1', ok: false,
      reason_codes: [error.message], context_delivery_qualified: false, model_dispatch_qualified: false, authority_effect: 'none'};
  }
}

export function decide(operation, input, paths = {}) {
  try {
    if (!operations.includes(operation)) throw new Error("cli.operation-unsupported");
    if (Buffer.byteLength(JSON.stringify(input)) > MAX_INPUT_BYTES) throw new Error("cli.input-too-large");
    const schema = JSON.parse(readFileSync(schemaPath, "utf8"));
    check(input, schema, schema);
    if (input.context_delivery !== undefined && operation !== 'context') throw new Error('cli.context-delivery-operation-forbidden');
    for (const key of ["effect", "continuation", "proposal"]) {
      const required = operation === ({effect: "effect", continuation: "continue", proposal: "propose"}[key]);
      if (required !== Object.hasOwn(input, key)) throw new Error(`cli.operation-payload:${key}`);
    }
    if (["route", "propose"].includes(operation) && input.previous_receipt) throw new Error("cli.route-predecessor-forbidden");
    const root = paths.repositoryRoot ?? repositoryRoot;
    const usePolicyBundle = paths.policyBundlePath !== undefined || (paths.repositoryRoot === undefined && paths.decisionProfilePath === undefined);
    const loaded = usePolicyBundle
      ? loadVerifiedRepositoryPolicyBundle(paths.policyBundlePath ?? policyBundlePath)
      : loadVerifiedDecisionProfile(paths.decisionProfilePath ?? decisionProfilePath, root);
    if (!loaded.ok) return failure(loaded.reason_codes);
    const profile = loaded.value;
    const policySourceMode = usePolicyBundle ? "compiled-bundle" : "development-live";
    const request = {schema_version: "are.request-context/v1", request_id: input.request_id, ...input.request,
      ...(input.request.approval_context || input.request.continuation_context ? {session_id: input.session_id} : {})};
    if (operation === "propose") {
      if (input.request.approval_context || input.request.continuation_context) throw Error("cli.propose-confirmation-forbidden");
      const pending = createPendingApproval({session_id: input.session_id, created_request_id: input.request_id,
        source_request_digest: digestValue(input.request), ...input.proposal}, profile);
      const material = {schema_version: "are.cli-result/v1", ok: true, operation, kind: "gate", session_id: input.session_id,
        request_id: input.request_id, input_digest: digestValue(input), result: {pending_proposal: pending,
          reason_codes: ["approval.semantic-confirmation-required"], authority_effect: "none"}, authority_effect: "none"};
      return {...material, result_digest: digestValue(material)};
    }
    const modulePort = paths.modulePort ?? nativeSourcePort(input, profile);
    const route = routeRequest(request, profile, modulePort);
    const binding = {schema_version: "are.cli-route-receipt/v1", session_id: input.session_id, request_id: input.request_id,
      request_digest: digestValue(input.request), decision_profile_digest: profile.profile_digest,
      route_decision_digest: route.decision_digest, authority_effect: "none"};
    const receipt = {...binding, receipt_digest: digestValue(binding)};
    if (operation !== "route" && digestValue(input.previous_receipt ?? null) !== digestValue(receipt)) throw new Error("cli.predecessor-binding-mismatch");
    let result = route;
    let kind = route.kind;
    if (operation !== "route" && route.kind === "direct") {
      if (operation === "context") {
        const useRuntimeBundle = paths.runtimeBundlePath !== undefined || (paths.repositoryRoot === undefined && paths.wrapperProfilePath === undefined);
        const sources = useRuntimeBundle
          ? loadVerifiedRepositoryRuntimeBundle(paths.runtimeBundlePath ?? runtimeBundlePath)
          : loadRepositoryProfile(paths.wrapperProfilePath ?? wrapperProfilePath, root);
        if (!sources.ok) return failure(sources.reason_codes);
        if (sources.decision_profile.profile_digest !== profile.profile_digest) throw new Error("cli.context-profile-mismatch");
        const packed = input.context_delivery !== undefined;
        const evaluate = packed ? evaluateCliContextPreflight : evaluateTurnPreflight;
        const context = evaluate({
          message: {id: input.request_id, method: "turn/start", params: {
            threadId: input.session_id,
            input: [{type: "text", text: input.request.raw_request}],
            additionalContext: {"cyberalchemy.request-context": {kind: "application", value: JSON.stringify({
              schema_version: "are.request-context-hint/v1",
              raw_request: input.request.raw_request,
              objective_kind: input.request.objective_kind ?? null,
              field_postures: input.request.field_postures ?? {},
              ...(input.request.approval_context ? {approval_context: input.request.approval_context} : {}),
              ...(input.request.continuation_context ? {continuation_context: input.request.continuation_context} : {}),
            })}},
          }},
          turn_binding: {...request, lane: "interaction-bound", consumer_ref: `are-cli:${input.session_id}`, purpose: "repository-request",
            source_epoch: digestValue(sources.source_snapshot), turn_id: input.request_id, interaction_id: input.request_id},
          decision_profile: profile, definition_catalog: sources.definition_catalog, ontology_snapshot: sources.ontology_snapshot,
          context: sources.value.context, instructions: sources.instructions, supplemental_context_items: sources.supplemental_context_items,
          current_sources: sources.source_snapshot,
          projection_policy: packed ? {...sources.value.context_projection, envelope_representation: 'owner-lossless/v1'} : sources.value.context_projection,
          ...(packed ? {context_delivery_consumer: input.context_delivery.consumer} : {}),
        }, {module_port: modulePort});
        kind = context.directive?.directive_kind ?? "block";
        if (kind === "direct" && context.directive.selected_route_or_candidates[0] !== route.selected.route_id) throw new Error("cli.context-route-mismatch");
        result = {directive: context.directive ?? context, context_envelope: context.context_envelope ?? null,
          source_snapshot: sources.source_snapshot, source_mode: sources.source_mode ?? "development-live",
          source_epoch_digest: sources.source_epoch_digest ?? digestValue(sources.source_snapshot), caller_field_postures: input.request.field_postures ?? null,
          ...(packed && kind === 'direct' ? {context_delivery: {schema_version: 'are.cli-context-delivery/v1',
            consumer: 'are-cli-context/v1', authority_effect: 'none'}} : {})};
      } else if (operation === "effect") {
        const confirmed = route.approval_resolution ?? route.continuation_resolution;
        if (confirmed) {
          const scope = confirmed.scope;
          const proposed = input.effect.proposal;
          const scopeDigestKey = route.continuation_resolution ? "continuation_scope_digest" : "approval_scope_digest";
          if (proposed[scopeDigestKey] !== confirmed.binding.scope_digest
            || !Array.isArray(proposed.target_refs)
            || proposed.target_refs.some(t => !scope.target_refs.includes(t))
            || proposed.target_refs.length === 0 && scope.target_refs.length > 0
            || !Array.isArray(input.effect.metadata?.effect_classes)
            || input.effect.metadata.effect_classes.some(e => !scope.requested_effects.includes(e))) {
            throw Error("cli.effect-outside-confirmed-scope");
          }
        }
        result = evaluateEffectRequest({decision_profile: profile,
          message: {method: input.effect.method, id: input.effect.item_id, params: {threadId: input.session_id, turnId: input.request_id, itemId: input.effect.item_id, proposal: input.effect.proposal}},
          effect_metadata: {...input.effect.metadata, route_id: route.selected.route_id}});
        kind = result.value?.directive_kind ?? "block";
      } else {
        const ids = input.continuation.options.map(option => option.option_id);
        if (new Set(ids).size !== ids.length) throw new Error("cli.continuation-duplicate-option");
        result = evaluateContinuation(input.continuation, profile);
        kind = result.kind;
        if (input.continuation.next_action && result.selected_option_id !== null && ["direct", "gate"].includes(kind)) {
          result = {...result, handoff: createContinuationHandoff({session_id: input.session_id,
            request_id: input.request_id, request: input.request, receipt, next_action: input.continuation.next_action,
            route, decision: result}, profile)};
        }
      }
    }
    let routeContracts = loaded.route_contracts;
    if (!routeContracts) {
      const registrySource = profile.provenance.find(source => source.id === "route-registry");
      const registryBytes = readFileSync(resolve(root, registrySource.path));
      if (createHash("sha256").update(registryBytes).digest("hex") !== registrySource.sha256) throw new Error("cli.registry-changed-during-decision");
      routeContracts = JSON.parse(registryBytes.toString("utf8")).routes;
    }
    const material = {schema_version: "are.cli-result/v1", ok: true, operation, kind,
      session_id: input.session_id, request_id: input.request_id, input_digest: digestValue(input),
      receipt, result, route_contract: routeContracts.find(item => item.route_id === route.selected?.route_id) ?? null,
      policy_bundle_digest: loaded.bundle_digest ?? null,
      policy_source: {mode: policySourceMode, source_epoch_digest: loaded.bundle_digest ?? profile.profile_digest},
      authority_effect: "none"};
    return {...material, result_digest: digestValue(material)};
  } catch (error) {
    return failure([error.message?.startsWith("cli.") ? error.message : `cli.unavailable:${error.code ?? error.name}`]);
  }
}

// Bounded local reader. Expected identities and raw request must be retained by
// the caller outside the response; self-sealed wire data is not authentication.
export function restoreCliContextDelivery(output, expected) {
  try {
    const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
    const expectedKeys = ['result_digest', 'input_digest', 'receipt_digest', 'source_epoch_digest', 'raw_request'];
    const dataKeys = (value, names) => value !== null && typeof value === 'object' && !Array.isArray(value)
      && Reflect.ownKeys(value).length === names.length && names.every(key => {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        return descriptor?.enumerable && Object.hasOwn(descriptor, 'value');
      });
    if (!dataKeys(expected, expectedKeys) || !expectedKeys.slice(0, 4).every(key => hash(expected[key]))
      || typeof expected.raw_request !== 'string') return failure(['cli.context-delivery-binding-invalid']);
    // Reject getters/cycles/non-JSON and cap traversal before recursive hashes.
    let nodes = 0, stringBytes = 0;
    const ancestors = new Set();
    const scan = (value, depth = 0) => {
      if (++nodes > 32768 || depth > 40) throw Error('unsafe-json');
      if (typeof value === 'string') {if ((stringBytes += Buffer.byteLength(value)) > MAX_INPUT_BYTES) throw Error('unsafe-json'); return;}
      if (value === null || typeof value === 'boolean') return;
      if (typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0)) return;
      if (typeof value !== 'object' || ancestors.has(value)
        || ![Object.prototype, Array.prototype, null].includes(Object.getPrototypeOf(value))) throw Error('unsafe-json');
      const descriptors = Object.getOwnPropertyDescriptors(value);
      if (Object.getOwnPropertySymbols(value).length) throw Error('unsafe-json');
      if (Array.isArray(value) && (Object.getPrototypeOf(value) !== Array.prototype
        || Object.keys(value).length !== value.length
        || Object.keys(value).some(key => !/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length))) throw Error('unsafe-json');
      ancestors.add(value);
      for (const [key, descriptor] of Object.entries(descriptors)) {
        if (Array.isArray(value) && key === 'length') continue;
        if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) throw Error('unsafe-json');
        if ((stringBytes += Buffer.byteLength(key)) > MAX_INPUT_BYTES) throw Error('unsafe-json');
        scan(descriptor.value, depth + 1);
      }
      ancestors.delete(value);
    };
    scan(output);
    if (Buffer.byteLength(JSON.stringify(output)) > MAX_INPUT_BYTES
      || output.schema_version !== 'are.cli-result/v1' || output.ok !== true
      || output.operation !== 'context' || output.kind !== 'direct' || output.authority_effect !== 'none'
      || output.result_digest !== expected.result_digest || output.input_digest !== expected.input_digest
      || output.receipt?.receipt_digest !== expected.receipt_digest
      || output.result?.source_epoch_digest !== expected.source_epoch_digest
      || !dataKeys(output.result.context_delivery, ['schema_version', 'consumer', 'authority_effect'])
      || output.result.context_delivery.schema_version !== 'are.cli-context-delivery/v1'
      || output.result.context_delivery.consumer !== 'are-cli-context/v1'
      || output.result.context_delivery.authority_effect !== 'none') return failure(['cli.context-delivery-binding-invalid']);
    const {result_digest, ...material} = output;
    const {receipt_digest, ...receiptMaterial} = output.receipt;
    if (digestValue(material) !== expected.result_digest || digestValue(receiptMaterial) !== expected.receipt_digest
      || output.receipt.session_id !== output.session_id || output.receipt.request_id !== output.request_id) return failure(['cli.context-delivery-integrity-invalid']);
    const directive = output.result.directive;
    const restored = restorePackedContextEnvelope(output.result.context_envelope, directive.context_envelope_digest);
    if (!restored.ok) return restored;
    const requests = restored.value.included_items.filter(item => item.item_kind === 'request');
    if (directive.directive_kind !== 'direct' || directive.request_id !== output.request_id
      || directive.context_epoch_id !== restored.value.context_epoch_id
      || directive.context_inline_bytes !== restored.inline_bytes
      || requests.length !== 1 || requests[0].content.request_id !== output.request_id
      || requests[0].content.raw_request !== expected.raw_request) return failure(['cli.context-delivery-request-mismatch']);
    return deepFreeze({...restored, consumer: 'are-cli-context/v1', source_epoch_digest: expected.source_epoch_digest});
  } catch {return failure(['cli.context-delivery-invalid']);}
}
