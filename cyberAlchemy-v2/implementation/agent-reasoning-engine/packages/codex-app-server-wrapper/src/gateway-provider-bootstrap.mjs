import {createHash, randomUUID} from 'node:crypto';
import {closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync} from 'node:fs';
import {dirname, isAbsolute, join, resolve} from 'node:path';
import {assertGatewayProviderServiceOwner, encodeGatewayProviderFrame} from './gateway-provider-endpoint.mjs';
import {digestValue, freezeResult} from './canonical.mjs';

const HEX = /^[a-f0-9]{64}$/;
const keys = (value, expected) => value && typeof value === 'object' && !Array.isArray(value)
  && Reflect.ownKeys(value).length === expected.length
  && expected.every(key => Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'));
const fail = suffix => {throw new Error('gateway.bootstrap-' + suffix);};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const privateOwned = info => process.platform === 'win32'
  || (info.mode & 0o077) === 0 && info.uid === process.getuid();

function privateRead(path, maximum) {
  let fd;
  try {
    if (typeof path !== 'string' || !isAbsolute(path) || resolve(path) !== path || path.includes('\0')) fail('file-invalid');
    const parent = dirname(path), directory = lstatSync(parent), before = lstatSync(path);
    if (!directory.isDirectory() || !privateOwned(directory) || realpathSync(parent) !== parent
      || !before.isFile() || !privateOwned(before) || before.nlink !== 1 || realpathSync(path) !== path) fail('file-invalid');
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile() || !privateOwned(info) || info.nlink !== 1 || info.dev !== before.dev || info.ino !== before.ino
      || info.size < 1 || info.size > maximum) fail('file-invalid');
    const bytes = Buffer.alloc(info.size + 1); let count = 0;
    while (count < bytes.length) {const n = readSync(fd, bytes, count, bytes.length - count, null); if (!n) break; count += n;}
    const after = fstatSync(fd), current = lstatSync(path), currentParent = lstatSync(parent);
    if (count !== info.size || after.size !== info.size || after.mtimeMs !== info.mtimeMs || after.ctimeMs !== info.ctimeMs
      || current.dev !== info.dev || current.ino !== info.ino || !current.isFile() || !privateOwned(current) || current.nlink !== 1
      || !currentParent.isDirectory() || !privateOwned(currentParent) || currentParent.dev !== directory.dev
      || currentParent.ino !== directory.ino || realpathSync(parent) !== parent) fail('file-changed');
    return bytes.subarray(0, count);
  } catch {fail('file-invalid-or-changed');}
  finally {if (fd !== undefined) closeSync(fd);}
}

// Explicit trusted-code selection only. Reading/inspection never evaluates the
// module. Exact-byte evaluation is not a sandbox, approval, closure proof or a
// qualified semantic interpreter. Native/provider execution needs its own scope.
export function loadGatewayProviderBootstrap({descriptor, selected, token}) {
  assertGatewayProviderServiceOwner(selected, token);
  if (!keys(descriptor, ['selection_path', 'selection_sha256'])
    || typeof descriptor.selection_sha256 !== 'string' || !HEX.test(descriptor.selection_sha256)) fail('selection-invalid');
  const path = descriptor.selection_path, pin = descriptor.selection_sha256;
  const bytes = privateRead(path, 65536);
  if (hash(bytes) !== pin) fail('selection-drift');
  let value;
  try {value = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));} catch {fail('selection-invalid');}
  if (!keys(value, ['schema_version', 'backend_agent', 'bindings', 'entry_file', 'entry_sha256',
    'configuration', 'review_ref', 'open_questions_ref', 'qualification', 'authority_effect'])
    || value.schema_version !== 'are.gateway-provider-bootstrap-selection/v1'
    || value.backend_agent !== selected.value.backend_agent
    || !Array.isArray(value.bindings)
    || digestValue(value.bindings) !== digestValue(selected.value.bindings)
    || typeof value.entry_file !== 'string' || value.entry_file.length > 128
    || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.mjs$/.test(value.entry_file)
    || typeof value.entry_sha256 !== 'string' || !HEX.test(value.entry_sha256)
    || !value.configuration || typeof value.configuration !== 'object' || Array.isArray(value.configuration)
    || ['review_ref', 'open_questions_ref'].some(key => typeof value[key] !== 'string' || !value[key] || value[key].length > 512)
    || value.qualification !== 'unqualified' || value.authority_effect !== 'none') fail('selection-invalid');
  encodeGatewayProviderFrame(value.configuration, 32768);
  const modulePath = join(dirname(path), value.entry_file), source = privateRead(modulePath, 1048576);
  if (hash(source) !== value.entry_sha256) fail('source-drift');
  try {new TextDecoder('utf-8', {fatal: true}).decode(source);} catch {fail('source-invalid');}
  const configuration = freezeResult(value.configuration), bindings = freezeResult(value.bindings);
  const binding_digest = digestValue({schema_version: 'are.gateway-provider-bootstrap-binding/v1',
    bootstrap_selection_sha256: pin, module_sha256: value.entry_sha256,
    configuration_digest: digestValue(configuration), backend_agent: value.backend_agent,
    endpoint_selection_sha256: selected.selection_sha256, endpoint_selection_digest: selected.selection_digest,
    bindings});
  let status = 'prepared', attempt = null;
  const current = () => {
    if (hash(privateRead(path, 65536)) !== pin) fail('selection-drift');
    if (hash(privateRead(modulePath, 1048576)) !== value.entry_sha256) fail('source-drift');
  };
  const inspect = () => freezeResult({schema_version: 'are.gateway-provider-bootstrap/v1', status,
    selection_sha256: pin, module_sha256: value.entry_sha256, binding_digest,
    backend_agent: value.backend_agent, binding_count: bindings.length,
    initialization: 'explicit-host-start-only', source_origin: 'exact-entry-bytes',
    dependency_closure: 'unproved', interpreter_quality: 'unproved', sandbox: false,
    qualification: 'unqualified', authority_effect: 'none'});
  function instantiate({signal} = {}) {
    if (attempt) return attempt;
    status = 'initializing';
    attempt = (async () => {
      if (signal?.aborted) fail('closed'); current();
      // A fresh namespace per explicit owner prevents accidental module-local
      // reuse. Process globals/dependencies remain trusted code, not isolation.
      const namespace = await import('data:text/javascript;base64,' + source.toString('base64') + '#are-owner=' + randomUUID());
      if (signal?.aborted) fail('closed'); current();
      if (typeof namespace.createAreGatewayProviders !== 'function') fail('factory-invalid');
      const provider_bindings = await namespace.createAreGatewayProviders(configuration,
        Object.freeze({backend_agent: value.backend_agent, bindings, signal}));
      if (signal?.aborted) fail('closed'); current();
      if (!(provider_bindings instanceof Map)) fail('factory-invalid');
      status = 'initialized'; return {provider_bindings, binding_digest};
    })().catch(() => {status = 'failed'; fail('initialization-failed');});
    return attempt;
  }
  return Object.freeze({inspect, instantiate, binding_digest});
}

// Open Questions: real interpreter choice/review, full module dependency
// provenance, hostile/hung initialization isolation, native acceptance and
// Windows ACL/resource measurements remain with the whole finishing roadmap.
