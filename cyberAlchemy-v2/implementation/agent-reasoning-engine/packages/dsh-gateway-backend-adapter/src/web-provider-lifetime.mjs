import {createManagedProviderServiceLifetime} from '../../codex-app-server-wrapper/src/managed-provider-lifetime.mjs';
import {parseDshGraphManifest} from './dsh-graph-manifest.mjs';
import {loadDshOwnedProviderSelection} from './web-provider-selection.mjs';

// Bind actual Host-local identity and the exact declared graph, not a browser
// or Codex capsule. Construction is inactive. The Host must complete its real
// runtime/source/package verification before start; parsing is not qualification.
export function createDshOwnedProviderLifetime({selected, manifest, token, options = {}}) {
  const graph = parseDshGraphManifest(JSON.stringify(manifest));
  if (graph.profile_id !== 'dsh-web-are-host-owned') throw new Error('dsh-web-host.profile-not-qualified');
  const provider = selected.providerSelection === null ? null
    : loadDshOwnedProviderSelection(selected.providerSelection,
      {semantic_selection: selected.semanticSelection}).selected;
  return createManagedProviderServiceLifetime({selected: provider, token,
    state_dir: selected.home, options, source_binding: provider === null ? null
      : {kind: 'dsh-runtime-graph', digest: graph.material_digest}});
}

// Open Questions: reviewed interpreter provisioning, native DSH lifecycle,
// unknown/stale reconciliation and Windows remain in the whole finishing ledger.
