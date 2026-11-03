import predecessorSource from './host-client-method-catalog.codex-0162.candidate.json' with {type: 'json'};

const VERSION = 'codex-cli 0.162.0-alpha.17.2';
const predecessor = structuredClone(predecessorSource);
// Minimal compiled observation binding, not the excluded research/evidence tree.
// Tests bind these values to the exact measured215 artifact and its file digest.
const observation = {"status":"OBSERVED_NOT_QUALIFIED","binary":{"platform":"linux","observed_version":"codex-cli 0.162.0-alpha.17.2","sha256_after_generation":"73b73b048546993298234a295de01ef2424e7a8b29def9d0ecb1ca7cb77500d4"},"generation":{"inspection":{"method_catalog_review_required":false,"selected_surfaces_present":true,"previously_admitted_surfaces_present":true},"selected_source_identities":[{"path":"ClientNotification.json","sha256":"706cf248d75027c84a3c63348d0ed507182e8eba40069dd17541793de029145a"},{"path":"ClientRequest.json","sha256":"fd400e7c7daed7e3103e08093e7b1576439fe5ebc39a494f8e2696656e5a3cbe"},{"path":"ServerNotification.json","sha256":"a1abf9d6cf183c865447e7ac3ea5c09f0d1a386d34ee4bc59ef26968fe8c7653"},{"path":"ServerRequest.json","sha256":"3d7bc481f84dc042984a74420e65c5a8d3c423f37a91b7d5df2365c903a12ac6"}]}};
const lists = Object.keys(predecessor).filter(key => Array.isArray(predecessor[key])).sort();
const sources = {client_request: 'ClientRequest.json', client_notification: 'ClientNotification.json',
  server_request: 'ServerRequest.json', server_notification: 'ServerNotification.json'};

export function validateInstalledSuccessorCatalog(catalog) {
  if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)
    || catalog.schema_version !== predecessor.schema_version || catalog.observed_codex_version !== VERSION
    || catalog.native_behavior_qualified !== false
    || catalog.source_observation_sha256 !== 'f14c27e605c83fb5de550452de8c2cd43f34cf57d4adec119243a8ad1cdca908'
    || observation.status !== 'OBSERVED_NOT_QUALIFIED' || observation.binary.observed_version !== VERSION
    || observation.generation.inspection.method_catalog_review_required !== false
    || observation.generation.inspection.selected_surfaces_present !== true
    || observation.generation.inspection.previously_admitted_surfaces_present !== true)
    throw new Error('host.successor-catalog-identity-invalid');
  const actualLists = Object.keys(catalog).filter(key => Array.isArray(catalog[key])).sort();
  if (JSON.stringify(actualLists) !== JSON.stringify(lists)
    || lists.some(key => JSON.stringify(catalog[key]) !== JSON.stringify(predecessor[key])))
    throw new Error('host.successor-catalog-policy-delta-unreviewed');
  for (const [stem, path] of Object.entries(sources)) {
    const observed = observation.generation.selected_source_identities.find(row => row.path === path);
    if (!observed || catalog[`${stem}_schema_sha256`] !== observed.sha256)
      throw new Error('host.successor-catalog-schema-drift');
  }
  return Object.freeze({observed_codex_version: VERSION, method_scope_lists_equal: true,
    native_behavior_qualified: false, runtime_policy_selected: false, authority_effect: 'none'});
}


// Pure comparison of supplied observations. The caller must actually measure
// the executable; this does not hash, launch, authenticate or qualify it.
export function checkInstalledSuccessorBinaryIdentity({platform, observed_version, observed_sha256} = {}) {
  const reasons = [];
  if (platform !== observation.binary.platform) reasons.push('host.successor-binary-platform-unobserved');
  if (observed_version !== VERSION) reasons.push('host.successor-binary-version-drift');
  if (observed_sha256 !== observation.binary.sha256_after_generation) reasons.push('host.successor-binary-digest-drift');
  return Object.freeze({ok: reasons.length === 0, reason_codes: Object.freeze(reasons),
    expected_version: VERSION, expected_sha256: observation.binary.sha256_after_generation,
    evidence_kind: 'supplied-identity-comparison-only', binary_invocation_attempted: false,
    native_behavior_qualified: false, activation_authorized: false, authority_effect: 'none'});
}

export const INSTALLED_SUCCESSOR_VERSION = VERSION;
export const installedSuccessorBinaryExpectation = Object.freeze({platform: observation.binary.platform,
  version: VERSION, sha256: observation.binary.sha256_after_generation});
