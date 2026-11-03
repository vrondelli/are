import {createHash} from 'node:crypto';
import {closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync, realpathSync, writeSync} from 'node:fs';
import {basename, dirname, isAbsolute, resolve} from 'node:path';
import {canonicalJson, freezeResult} from './canonical.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const hex = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const fail = () => {throw new Error('history.source-provision-failed');};
const same = (a, b) => a.dev === b.dev && a.ino === b.ino;
const owned = s => s.uid === process.getuid() && (s.mode & 0o077) === 0;
const closed = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && [Object.prototype, null].includes(Object.getPrototypeOf(v))
  && Reflect.ownKeys(v).length === keys.length
  && keys.every(k => {const d = Object.getOwnPropertyDescriptor(v, k); return d?.enumerable && Object.hasOwn(d, 'value');});
function path(value) {
  if (typeof value !== 'string' || value.length > 4096 || !isAbsolute(value)
    || resolve(value) !== value || value.includes('\0')) fail();
  return value;
}
function privateDirectory(value) {
  const s = lstatSync(value);
  if (!s.isDirectory() || !owned(s) || realpathSync(value) !== value) fail();
  return s;
}
function captureCredential(value, expected, token) {
  let fd;
  try {
    const selectedPath = path(value), parent = dirname(selectedPath), directory = privateDirectory(parent);
    const before = lstatSync(selectedPath);
    if (!before.isFile() || !owned(before) || before.nlink !== 1 || before.size !== 64
      || realpathSync(selectedPath) !== selectedPath) fail();
    fd = openSync(selectedPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!same(info, before) || !info.isFile() || !owned(info) || info.nlink !== 1 || info.size !== 64) fail();
    const bytes = Buffer.alloc(65); let offset = 0;
    while (offset < bytes.length) {const n = readSync(fd, bytes, offset, bytes.length - offset, null); if (!n) break; offset += n;}
    if (offset !== 64 || sha(bytes.subarray(0, 64)) !== expected
      || bytes.subarray(0, 64).toString('utf8') !== token) fail();
    const verify = () => {
      const s = fstatSync(fd), current = lstatSync(selectedPath);
      if (!s.isFile() || !owned(s) || s.nlink !== 1 || s.size !== info.size
        || s.mtimeMs !== info.mtimeMs || s.ctimeMs !== info.ctimeMs
        || !current.isFile() || !owned(current) || current.nlink !== 1 || !same(current, info)
        || current.size !== info.size || current.mtimeMs !== info.mtimeMs || current.ctimeMs !== info.ctimeMs
        || !same(privateDirectory(parent), directory) || realpathSync(selectedPath) !== selectedPath) fail();
    };
    verify();
    return {verify, close: () => {if (fd !== undefined) {closeSync(fd); fd = undefined;}}};
  } catch {if (fd !== undefined) closeSync(fd); fail();}
}

function historyConfiguration(owner, input) {
  return {schema_version: 'are.provider-history-source/v1',
    backend_agent: owner.selected.value.backend_agent,
    selection_path: owner.selected.selection_path, selection_sha256: owner.selected.selection_sha256,
    allowed_clients: owner.selected.value.bindings.map(row => ({consumer_id: row.consumer_id, lane: row.lane})),
    state_dir: owner.durable_state.state_dir, binding_digest: owner.durable_state.binding_digest,
    token_file: input.token_file, token_sha256: input.token_sha256, qualification: 'unqualified', authority_effect: 'none'};
}

// Internal data/file helper for the provider instance's explicit method. This
// function alone supplies no authenticated ownership or authority; the service
// captures its original selection/state/token and verifies them before issuance.
export function provisionProviderHistorySource(owner, input) {
  let credential, output, directoryFd;
  try {
    if (process.platform !== 'linux') fail();
    if (!closed(input, ['configuration_path', 'token_file', 'token_sha256']) || !hex(input.token_sha256)) fail();
    const destination = path(input.configuration_path), parent = dirname(destination);
    const directory = privateDirectory(parent);
    credential = captureCredential(input.token_file, input.token_sha256, owner.token);
    const configuration = historyConfiguration(owner, input);
    const bytes = Buffer.from(canonicalJson(configuration), 'utf8');
    if (bytes.length < 1 || bytes.length > 32768) fail();
    directoryFd = openSync(parent, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    if (!same(fstatSync(directoryFd), directory) || !same(privateDirectory(parent), directory)) fail();
    // Exclusive creation: no replacement, recovery, cleanup or implicit retry.
    // A failure after creation retains partial/uncertain evidence for the owner.
    // Anchor creation to the already verified directory descriptor, not a
    // pathname whose ancestors could be replaced between check and open.
    const anchored = '/proc/self/fd/' + directoryFd + '/' + basename(destination);
    output = openSync(anchored, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
    const created = fstatSync(output);
    if (!created.isFile() || !owned(created) || created.nlink !== 1) fail();
    let offset = 0;
    while (offset < bytes.length) {
      const n = writeSync(output, bytes, offset, bytes.length - offset, null);
      if (n < 1) fail(); offset += n;
    }
    fsyncSync(output); fsyncSync(directoryFd);
    const current = lstatSync(destination), descriptor = fstatSync(output);
    if (!current.isFile() || !owned(current) || current.nlink !== 1 || !same(current, created)
      || !same(descriptor, created) || current.size !== bytes.length || descriptor.size !== bytes.length
      || !same(privateDirectory(parent), directory) || realpathSync(destination) !== destination) fail();
    credential.verify();
    return freezeResult({schema_version: 'are.provider-history-source-issued/v1',
      backend_agent: configuration.backend_agent, configuration_path: destination,
      configuration_digest: sha(bytes), configuration_bytes: bytes.length,
      owner_source_digest: owner.source_digest,
      companion_environment: {ARE_COMPANION_PROVIDER_HISTORY_CONFIG: destination,
        ARE_COMPANION_PROVIDER_HISTORY_CONFIG_SHA256: sha(bytes)},
      persistence: 'file-and-parent-fsync-observed', qualification: 'unqualified', authority_effect: 'none'});
  } catch {fail();}
  finally {
    if (output !== undefined) closeSync(output);
    if (directoryFd !== undefined) closeSync(directoryFd);
    credential?.close();
  }
}

// Read-only verification against the current captured owner, not an invented
// prior issuance/fsync receipt. Never adopt unknown work, rewrite files or retry.
export function verifyRetainedProviderHistorySource(owner, input) {
  let credential, fd;
  try {
    if (process.platform !== 'linux' || !closed(input, ['configuration_path', 'configuration_digest',
      'token_file', 'token_sha256']) || !hex(input.configuration_digest) || !hex(input.token_sha256)) fail();
    const selectedPath = path(input.configuration_path), parent = dirname(selectedPath), directory = privateDirectory(parent);
    credential = captureCredential(input.token_file, input.token_sha256, owner.token);
    const expected = Buffer.from(canonicalJson(historyConfiguration(owner, input)));
    if (expected.length < 1 || expected.length > 32768) fail();
    const before = lstatSync(selectedPath);
    if (!before.isFile() || !owned(before) || before.nlink !== 1 || before.size !== expected.length
      || realpathSync(selectedPath) !== selectedPath) fail();
    fd = openSync(selectedPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const initial = fstatSync(fd);
    const stable = s => s.isFile() && owned(s) && s.nlink === 1 && same(s, initial)
      && s.size === initial.size && s.mtimeMs === initial.mtimeMs && s.ctimeMs === initial.ctimeMs;
    if (!same(initial, before) || !stable(initial) || initial.size !== before.size
      || initial.mtimeMs !== before.mtimeMs || initial.ctimeMs !== before.ctimeMs) fail();
    const bytes = Buffer.alloc(initial.size + 1); let offset = 0;
    while (offset < bytes.length) {const n = readSync(fd, bytes, offset, bytes.length - offset, null); if (!n) break; offset += n;}
    if (offset !== expected.length || !bytes.subarray(0, offset).equals(expected)
      || sha(expected) !== input.configuration_digest || !stable(fstatSync(fd)) || !stable(lstatSync(selectedPath))
      || !same(privateDirectory(parent), directory) || realpathSync(selectedPath) !== selectedPath) fail();
    credential.verify();
    return freezeResult({schema_version: 'are.provider-history-source-verified/v1',
      backend_agent: owner.selected.value.backend_agent, configuration_path: selectedPath,
      configuration_digest: input.configuration_digest, configuration_bytes: expected.length,
      owner_source_digest: owner.source_digest,
      companion_environment: {ARE_COMPANION_PROVIDER_HISTORY_CONFIG: selectedPath,
        ARE_COMPANION_PROVIDER_HISTORY_CONFIG_SHA256: input.configuration_digest},
      persistence: 'retained-read-only-verified', qualification: 'unqualified', authority_effect: 'none'});
  } catch {fail();}
  finally {if (fd !== undefined) closeSync(fd); credential?.close();}
}

// Open Questions: local file/parent fsync observation is not power-loss, native,
// installed or authenticated ownership qualification. Packaged collector pins,
// Windows ACLs and operational installation remain in the finishing roadmap.

