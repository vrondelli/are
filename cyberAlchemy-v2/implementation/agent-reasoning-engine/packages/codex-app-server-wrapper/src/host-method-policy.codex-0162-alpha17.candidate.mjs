// Explicit source candidate; shared gateway/wrapper selection is not native qualification.
import {createCodexHostMethodPolicy} from './host-method-policy.mjs';
import {INSTALLED_SUCCESSOR_VERSION} from './installed-successor-binding.mjs';
export {validateInstalledSuccessorCatalog, checkInstalledSuccessorBinaryIdentity}
  from './installed-successor-binding.mjs';

export function createInstalledSuccessorHostMethodPolicy({observed_codex_version} = {}) {
  if (observed_codex_version !== INSTALLED_SUCCESSOR_VERSION)
    throw new Error('host.successor-policy-version-required');
  return createCodexHostMethodPolicy({observed_codex_version});
}
