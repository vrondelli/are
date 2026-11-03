import {readFileSync} from "node:fs";
import {dirname, resolve} from "node:path";

import {admitDecisionProfile, loadVerifiedRepositoryPolicyBundle} from "../../request-decision-router/index.mjs";
import {compileSemanticInputCapsule, loadSemanticInputCapsule, SEMANTIC_INPUT_CAPSULE_SCHEMA} from "../../semantic-input-runtime/index.mjs";
import {deepFreeze, digestValue, fail, freezeResult, isRecord} from "./canonical.mjs";
import {loadRepositoryProfile} from "./config.mjs";
import {nativeSha256HexText} from '../../intent-route-resolver/src/native-sha256.mjs';

export const REPOSITORY_RUNTIME_BUNDLE_SCHEMA = "are.repository-runtime-bundle/v1";
const REPRESENTATION_LIMIT = 512 * 1024;
let verifiedRepresentation = null;
export const runtimeRepresentationRetainedBytes = () => verifiedRepresentation?.retained_bytes ?? 0;
export const releaseRuntimeRepresentation = () => {verifiedRepresentation = null;};

function bundleMaterial(bundle) {
  const value = structuredClone(bundle);
  delete value.bundle_digest;
  return value;
}

export function computeRepositoryRuntimeBundleDigest(bundle) {
  return digestValue(bundleMaterial(bundle));
}

function portableProfile(value) {
  const profile = structuredClone(value);
  if (profile.reasoning_state?.log_path) profile.reasoning_state.log_path = ".runtime/reasoning-state.jsonl";
  if (profile.gateway?.reasoning_state?.directory) profile.gateway.reasoning_state.directory = ".runtime/reasoning-state";
  if (profile.gateway?.session_store?.path) profile.gateway.session_store.path = ".runtime/gateway-sessions.jsonl";
  return profile;
}

function runtimeProfile(value, runtimeRoot) {
  const profile = structuredClone(value);
  if (profile.reasoning_state?.log_path) profile.reasoning_state.log_path = resolve(runtimeRoot, profile.reasoning_state.log_path);
  if (profile.gateway?.reasoning_state?.directory) profile.gateway.reasoning_state.directory = resolve(runtimeRoot, profile.gateway.reasoning_state.directory);
  if (profile.gateway?.session_store?.path) profile.gateway.session_store.path = resolve(runtimeRoot, profile.gateway.session_store.path);
  return profile;
}

export function compileRepositoryRuntimeBundle({profile_path, policy_bundle_path, repository_root, bundle_id = "cyberalchemy.repository-runtime/v1"}) {
  const loaded = loadRepositoryProfile(profile_path, repository_root);
  if (!loaded.ok) return loaded;
  const policy = loadVerifiedRepositoryPolicyBundle(policy_bundle_path);
  if (!policy.ok) return policy;
  if (policy.value.profile_digest !== loaded.decision_profile.profile_digest) return fail("runtime-bundle", ["runtime-bundle.policy-context-profile-mismatch"]);
  const sourceEpochDigest = digestValue({decision_profile_digest: loaded.decision_profile.profile_digest, source_snapshot: loaded.source_snapshot});
  let semanticProfile = loaded.semantic_profile;
  if (loaded.value.semantic_evaluation?.enabled === true) {
    const compiled = compileSemanticInputCapsule(semanticProfile);
    if (!compiled.ok) return fail('runtime-bundle', compiled.reason_codes);
    semanticProfile = compiled.value;
  }
  const material = {
    schema_version: REPOSITORY_RUNTIME_BUNDLE_SCHEMA,
    bundle_id,
    policy_bundle_digest: policy.bundle_digest,
    decision_profile_digest: loaded.decision_profile.profile_digest,
    source_epoch_digest: sourceEpochDigest,
    runtime_profile: portableProfile(loaded.value),
    decision_profile: loaded.decision_profile,
    definition_catalog: loaded.definition_catalog,
    ontology_snapshot: loaded.ontology_snapshot,
    instructions: loaded.instructions,
    supplemental_context_items: loaded.supplemental_context_items,
    source_snapshot: loaded.source_snapshot,
    semantic_profile: semanticProfile,
    authority_effect: "none",
  };
  return freezeResult({ok: true, value: {...material, bundle_digest: computeRepositoryRuntimeBundleDigest(material)}});
}

export function loadVerifiedRepositoryRuntimeBundle(bundlePath, options = {}) {
  let bundle, source, sourceDigest;
  try {
    source = readFileSync(bundlePath, "utf8");
    sourceDigest = nativeSha256HexText(source);
  }
  catch { verifiedRepresentation = null; return fail("runtime-bundle", ["runtime-bundle.unreadable"]); }
  // Revalidate the live policy dependency even when the runtime bytes match.
  const policy = loadVerifiedRepositoryPolicyBundle(options.policy_bundle_path
    ?? new URL("../../request-decision-router/profiles/cyberalchemy-route-pack-v1.json", import.meta.url));
  const runtimeRoot = resolve(options.runtime_root ?? dirname(bundlePath), options.runtime_subdirectory ?? "..");
  if (policy.ok && verifiedRepresentation?.digest === sourceDigest
    && verifiedRepresentation.policy === policy && verifiedRepresentation.runtimeRoot === runtimeRoot)
    return verifiedRepresentation.result;
  verifiedRepresentation = null;
  try { bundle = JSON.parse(source); }
  catch { return fail("runtime-bundle", ["runtime-bundle.unreadable"]); }
  const reasons = [];
  if (!isRecord(bundle) || bundle.schema_version !== REPOSITORY_RUNTIME_BUNDLE_SCHEMA) reasons.push("runtime-bundle.schema-version-invalid");
  if (bundle?.authority_effect !== "none") reasons.push("runtime-bundle.authority-effect-forbidden");
  if (bundle?.bundle_digest !== computeRepositoryRuntimeBundleDigest(bundle)) reasons.push("runtime-bundle.digest-mismatch");
  const admitted = admitDecisionProfile(bundle?.decision_profile);
  if (!admitted.ok) reasons.push(...admitted.reason_codes);
  if (admitted.ok && admitted.value.profile_digest !== bundle?.decision_profile_digest) reasons.push("runtime-bundle.profile-digest-mismatch");
  if (!policy.ok) reasons.push("runtime-bundle.policy-bundle-unverified");
  else {
    if (policy.bundle_digest !== bundle?.policy_bundle_digest) reasons.push("runtime-bundle.policy-bundle-digest-mismatch");
    if (admitted.ok && digestValue(policy.value) !== digestValue(admitted.value)) {
      reasons.push("runtime-bundle.policy-profile-mismatch");
    }
  }
  const expectedEpoch = digestValue({decision_profile_digest: bundle?.decision_profile_digest, source_snapshot: bundle?.source_snapshot});
  if (bundle?.source_epoch_digest !== expectedEpoch) reasons.push("runtime-bundle.source-epoch-mismatch");
  for (const field of ["runtime_profile", "definition_catalog", "ontology_snapshot"]) if (!isRecord(bundle?.[field])) reasons.push(`runtime-bundle.${field.replaceAll("_", "-")}-required`);
  for (const field of ["instructions", "supplemental_context_items", "source_snapshot"]) if (!Array.isArray(bundle?.[field])) reasons.push(`runtime-bundle.${field.replaceAll("_", "-")}-required`);
  if (reasons.length) return fail("runtime-bundle", reasons);
  let semanticProfile = bundle.semantic_profile === null ? null : freezeResult(bundle.semantic_profile);
  if (bundle.semantic_profile?.schema_version === SEMANTIC_INPUT_CAPSULE_SCHEMA) {
    const loaded = loadSemanticInputCapsule(bundle.semantic_profile);
    if (!loaded.ok) return fail('runtime-bundle', loaded.reason_codes);
    semanticProfile = loaded.value;
  } else if (bundle.runtime_profile.semantic_evaluation?.enabled === true) {
    return fail('runtime-bundle', ['runtime-bundle.semantic-capsule-required']);
  }
  // Verification is an in-process identity mark. Canonicalizing this envelope
  // would clone the policy-verified profile and make every bundled turn fail closed.
  const fixedContext = deepFreeze({ok: true, decision_profile: policy.value, definition_catalog: bundle.definition_catalog, ontology_snapshot: bundle.ontology_snapshot,
    instructions: bundle.instructions, supplemental_context_items: bundle.supplemental_context_items, source_snapshot: bundle.source_snapshot, authority_effect: "none"});
  const result = Object.freeze({
    ok: true,
    value: freezeResult(runtimeProfile(bundle.runtime_profile, runtimeRoot)),
    decision_profile: policy.value,
    definition_catalog: bundle.definition_catalog,
    ontology_snapshot: bundle.ontology_snapshot,
    instructions: bundle.instructions,
    supplemental_context_items: bundle.supplemental_context_items,
    source_snapshot: bundle.source_snapshot,
    context_source_provider: () => fixedContext,
    semantic_profile: semanticProfile,
    bundle_digest: bundle.bundle_digest,
    policy_bundle_digest: bundle.policy_bundle_digest,
    source_epoch_digest: bundle.source_epoch_digest,
    source_mode: "product-bundle",
    authority_effect: "none",
  });
  // Constructor-owned immutable data only; no current decision, owner, context
  // delivery or admission is memoized. Physical source reads/hashes stay live.
  const retainedBytes = Buffer.byteLength(JSON.stringify(result));
  if (Buffer.byteLength(source) <= REPRESENTATION_LIMIT && retainedBytes <= REPRESENTATION_LIMIT)
    verifiedRepresentation = {digest: sourceDigest, policy, runtimeRoot, result, retained_bytes: retainedBytes};
  return result;
}
