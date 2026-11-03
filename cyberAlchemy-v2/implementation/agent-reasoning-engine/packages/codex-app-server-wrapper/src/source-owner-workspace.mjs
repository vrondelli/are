import {policyRepresentationRetainedBytes, releasePolicyRepresentation} from '../../request-decision-router/src/policy-bundle.mjs';
import {runtimeRepresentationRetainedBytes, releaseRuntimeRepresentation} from './repository-runtime-bundle.mjs';

// The existing source-owner reservation is a shared ENCODED working/cache pool,
// not an added per-cache allowance or an RSS measurement. Evict only these
// recomputable parsed representations, never history, context or mandatory items.
export const SOURCE_OWNER_WORKSPACE_BYTES = 1024 * 1024;
export function boundSourceOwnerWorkspace(workingBytes) {
  if (!Number.isSafeInteger(workingBytes) || workingBytes < 0 || workingBytes > SOURCE_OWNER_WORKSPACE_BYTES)
    throw Error('held-history.source-byte-limit');
  let retained = policyRepresentationRetainedBytes() + runtimeRepresentationRetainedBytes();
  if (retained + workingBytes > SOURCE_OWNER_WORKSPACE_BYTES) {
    releaseRuntimeRepresentation(); releasePolicyRepresentation(); retained = 0;
  }
  return Object.freeze({working_bytes: workingBytes, cache_retained_bytes: retained,
    total_bytes: workingBytes + retained, maximum_bytes: SOURCE_OWNER_WORKSPACE_BYTES, authority_effect: 'none'});
}

// Open Questions: supported-load RSS/latency and native acceptance remain in the
// finishing DAG. Cache eviction neither grants admission nor changes a source.
