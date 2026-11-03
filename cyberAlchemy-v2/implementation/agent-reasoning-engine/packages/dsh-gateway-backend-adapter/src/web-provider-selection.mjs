import {closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, statSync} from 'node:fs';
import {dirname, isAbsolute, resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {loadSemanticInputCapsule} from '../../semantic-input-runtime/index.mjs';
import {digestValue, freezeResult} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {GATEWAY_PROVIDER_TOKEN_ENV, validGatewayProviderToken, loadGatewayProviderSelection,
  createGatewayProviderEndpointClient} from '../../codex-app-server-wrapper/src/gateway-provider-endpoint.mjs';

const adapter = 'deepseek-harness-web/are-v1';
const fail = () => {throw new TypeError('dsh-web.provider-selection-invalid');};

// Data-only portable capsule. Independently verify in Host, worker and child
// before journals; retain the verified snapshot, not an ambient repository path.
export function loadDshOwnedSemanticSelection(descriptor) {
  const invalid = () => {throw new TypeError('dsh-web.semantic-selection-invalid');};
  let fd;
  try {
    if (!descriptor || Object.keys(descriptor).sort().join(',') !== 'capsule_path,capsule_sha256,workspace'
      || typeof descriptor.capsule_path !== 'string' || !isAbsolute(descriptor.capsule_path)
      || resolve(descriptor.capsule_path) !== descriptor.capsule_path || descriptor.capsule_path.includes('\0')
      || !/^[a-f0-9]{64}$/.test(descriptor.capsule_sha256 ?? '')) invalid();
    dshOwnedProviderConsumer(descriptor.workspace);
    const privateOwned = info => process.platform === 'win32' || (info.mode & 0o077) === 0 && info.uid === process.getuid();
    const path = descriptor.capsule_path, parent = dirname(path), directory = lstatSync(parent), before = lstatSync(path);
    if (!directory.isDirectory() || !privateOwned(directory) || realpathSync(parent) !== parent
      || !before.isFile() || !privateOwned(before) || realpathSync(path) !== path) invalid();
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd), limit = 6_291_456;
    if (!info.isFile() || !privateOwned(info) || info.dev !== before.dev || info.ino !== before.ino
      || info.size < 1 || info.size > limit) invalid();
    const bytes = Buffer.alloc(info.size + 1); let count = 0, n;
    while (count < bytes.length && (n = readSync(fd, bytes, count, bytes.length - count, null)) > 0) count += n;
    const after = fstatSync(fd), current = lstatSync(path);
    if (count !== info.size || after.size !== info.size || after.mtimeMs !== info.mtimeMs || after.ctimeMs !== info.ctimeMs
      || current.dev !== info.dev || current.ino !== info.ino || !current.isFile() || !privateOwned(current)
      || createHash('sha256').update(bytes.subarray(0, count)).digest('hex') !== descriptor.capsule_sha256) invalid();
    const capsule = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes.subarray(0, count)));
    const loaded = loadSemanticInputCapsule(capsule); if (!loaded.ok) invalid();
    return Object.freeze({descriptor: freezeResult({...descriptor, workspace: realpathSync(descriptor.workspace)}),
      capsule: freezeResult(capsule)});
  } catch {invalid();}
  finally {if (fd !== undefined) closeSync(fd);}
}

// Same identity formula as the actual Host assertion and objective normalizer;
// valid even with learning off. No browser labels or synthetic queue owner.
export function dshOwnedProviderConsumer(workspace) {
  if (typeof workspace !== 'string' || !isAbsolute(workspace)) fail();
  const canonical = realpathSync(workspace), preset_id = 'are-read-only';
  if (!statSync(canonical).isDirectory()) fail();
  return `dsh-host:${digestValue([adapter,
    digestValue({adapter, workspace: canonical, preset_id}),
    digestValue({workspace: canonical, preset_id})])}`;
}

// Re-run this independently in the dedicated gateway process. The descriptor
// contains no token or callback module and is not an activation/authority grant.
export function loadDshOwnedProviderSelection(descriptor, {semantic_selection = null} = {}) {
  if (!descriptor || typeof descriptor !== 'object' || Array.isArray(descriptor)
    || Object.keys(descriptor).sort().join(',') !== 'selection_path,selection_sha256,workspace') fail();
  const consumer = dshOwnedProviderConsumer(descriptor.workspace);
  const semantic = semantic_selection === null ? null : loadDshOwnedSemanticSelection(semantic_selection);
  if (semantic && semantic.descriptor.workspace !== realpathSync(descriptor.workspace)) fail();
  const selected = loadGatewayProviderSelection({...descriptor, backend_agent: 'dsh',
    loaded_profile: {gateway: {allowed_clients: [{consumer_id: consumer, lane: 'interaction-bound'}]}}});
  const rows = selected.value.bindings;
  // A completion callback requires the independently verified portable owner;
  // an endpoint callback name alone cannot enable semantic evaluation.
  const names = [...rows[0]?.providers ?? []].sort();
  const preflight = names.filter(name => name !== 'semantic_input_provider');
  if (rows.length !== 1 || rows[0].consumer_id !== consumer
    || !['objective_provider', 'correction_provider,intent_provider,objective_provider']
      .includes(preflight.join(',')) || names.includes('semantic_input_provider') !== (semantic !== null)
    || rows[0].requirement_seed !== 'none') fail();
  return Object.freeze({selected, descriptor: freezeResult({...descriptor,
    workspace: realpathSync(descriptor.workspace)})});
}

export function createDshOwnedProviderEndpoint({descriptor, token, semantic_selection = null}) {
  const {selected} = loadDshOwnedProviderSelection(descriptor, {semantic_selection});
  return createGatewayProviderEndpointClient({selected, token});
}

// Remove the private token before any native DSH imports, layered env handling,
// tools or backend creation. Tests can supply a private plain environment object.
export function takeDshProviderToken(environment) {
  const keys = Object.keys(environment).filter(key => key.toUpperCase() === GATEWAY_PROVIDER_TOKEN_ENV);
  const token = keys.length === 1 ? environment[keys[0]] ?? null : null;
  for (const key of keys) delete environment[key];
  if (keys.length > 1) throw new Error('dsh-web-host.provider-credentials-invalid');
  return token;
}

// The native layered environment is an owner-verified snapshot, not a plain
// dictionary we may clone/forge. If a .env layer restores the private token,
// remove it from ambient environment and deny startup before runProfile.
export function rejectDshReintroducedProviderToken(environment) {
  if (takeDshProviderToken(environment) !== null) {
    throw new Error('dsh-web-host.provider-native-environment-rejected');
  }
}

export function validDshProviderCredentials(descriptor, token) {
  return descriptor === null ? token === null : validGatewayProviderToken(token);
}

// Open Questions: wrapper/docs/DSH-SEMANTIC-PROCESS-2026-10-10.md.
