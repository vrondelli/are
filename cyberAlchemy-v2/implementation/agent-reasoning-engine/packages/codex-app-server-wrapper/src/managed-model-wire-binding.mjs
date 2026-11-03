import {digestValue, freezeResult, isRecord} from './canonical.mjs';

const fail = reason => {throw new Error(`managed-model-wire.${reason}`);};
const fields = ['schema_version', 'provider_id', 'base_url', 'env_header_var', 'authority_effect', 'binding_digest'];

// Pure, unsigned launch integrity. No executable, listener, token or provider
// call. Only these two generated TOML overrides are admitted, not arbitrary -c.
export function createManagedModelWireLaunchBinding({provider_id, base_url} = {}) {
  if (typeof provider_id !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(provider_id)) fail('provider-invalid');
  const match = typeof base_url === 'string' && /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/v1$/.exec(base_url);
  if (!match || Number(match[1]) > 65535) fail('loopback-url-required');
  const value = {schema_version: 'are.managed-model-wire-launch-binding/v1', provider_id, base_url,
    env_header_var: 'ARE_MODEL_WIRE_CLIENT_TOKEN', authority_effect: 'none'};
  return freezeResult({...value, binding_digest: digestValue(value)});
}

export function validateManagedModelWireLaunchBinding(binding) {
  if (!isRecord(binding) || Object.keys(binding).sort().join(',') !== [...fields].sort().join(',')) fail('binding-invalid');
  const expected = createManagedModelWireLaunchBinding(binding);
  if (digestValue(binding) !== digestValue(expected)) fail('binding-mismatch');
  return expected;
}

export function managedModelWirePrefixArgs(binding) {
  const b = validateManagedModelWireLaunchBinding(binding);
  return ['-c', `model_providers.${b.provider_id}.base_url=${JSON.stringify(b.base_url)}`,
    '-c', `model_providers.${b.provider_id}.env_http_headers={"X-ARE-Guard-Token"="${b.env_header_var}"}`];
}

export function verifyManagedModelWirePrefixArgs(prefix, binding) {
  const expected = managedModelWirePrefixArgs(binding);
  if (!Array.isArray(prefix) || prefix.length !== expected.length
    || prefix.some((arg, index) => arg !== expected[index])) fail('prefix-binding-mismatch');
  return validateManagedModelWireLaunchBinding(binding);
}
