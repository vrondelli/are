import {createHash} from 'node:crypto';
import {closeSync, constants, fstatSync, lstatSync, openSync, readSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {installedSuccessorBinaryExpectation, INSTALLED_SUCCESSOR_VERSION} from './installed-successor-binding.mjs';
import {verifyManagedModelWirePrefixArgs} from './managed-model-wire-binding.mjs';

const same = (a, b) => ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs', 'mode'].every(key => a[key] === b[key]);
const guardErrors = new WeakSet(), readFailures = new WeakMap();
const osCodes = new Set(['EIO', 'EINTR', 'EAGAIN', 'ENOENT', 'EACCES', 'EPERM', 'EMFILE', 'ENFILE',
  'EBADF', 'EINVAL', 'ENOMEM', 'ENOSPC', 'ESTALE', 'ELOOP', 'ENOTDIR', 'EISDIR', 'ETXTBSY',
  'ENOTSUP', 'EOPNOTSUPP', 'ENXIO', 'ENODEV', 'EOVERFLOW', 'ENAMETOOLONG', 'EROFS']);
const fail = reason => {const error = new Error(reason); guardErrors.add(error); throw error;};
function readFailure(error, stage, bytesRead) {
  const refusal = new Error('host.successor-binary-unreadable');
  guardErrors.add(refusal);
  readFailures.set(refusal, Object.freeze({schema_version: 'are.executable-read-failure/v1',
    stage, os_code: osCodes.has(error?.code) ? error.code : null, bytes_read: bytesRead,
    binary_invocation_attempted: false, authority_effect: 'none'}));
  return refusal;
}

// Only the actual in-process guard error carries this bounded projection. No
// paths, source content, raw exception text, environment or caller-owned fields.
export function pinnedExecutableReadDiagnostic(error) {return readFailures.get(error) ?? null;}

// No executable invocation. Read from one bounded descriptor and check that
// the pathname still describes it. This is prelaunch evidence, not a lock on
// later execution: a hostile filesystem writer remains outside this proof.
export function inspectPinnedExecutable({command, expected_sha256, platform = process.platform} = {}) {
  if (platform !== 'linux') fail('host.successor-binary-platform-unobserved');
  if (typeof command !== 'string' || !isAbsolute(command)) fail('host.successor-binary-absolute-path-required');
  if (!/^[0-9a-f]{64}$/u.test(expected_sha256 ?? '')) fail('host.successor-binary-expectation-invalid');
  let fd, result, refusal, count = 0, stage = 'pathname-before';
  try {
    const before = lstatSync(command);
    if (!before.isFile() || before.size < 1 || before.size > 512 * 1024 * 1024)
      fail('host.successor-binary-file-invalid');
    stage = 'open';
    fd = openSync(command, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    stage = 'descriptor-before';
    const opened = fstatSync(fd);
    if (!opened.isFile() || !same(before, opened)) fail('host.successor-binary-changed');
    const hash = createHash('sha256');
    // The installed WSL/Windows-mounted candidate completed the same pinned
    // descriptor hash with 4-KiB reads after 64-KiB reads returned ENOMEM.
    // Keep one small buffer, the full byte/hash/stat checks, and no read retry.
    const buffer = Buffer.alloc(4096);
    stage = 'read';
    while (count <= opened.size) {
      const n = readSync(fd, buffer, 0, Math.min(buffer.length, opened.size + 1 - count), null);
      if (n === 0) break;
      hash.update(buffer.subarray(0, n)); count += n;
    }
    if (count !== opened.size) fail('host.successor-binary-changed');
    stage = 'descriptor-after';
    if (!same(opened, fstatSync(fd))) fail('host.successor-binary-changed');
    stage = 'pathname-after';
    if (!same(opened, lstatSync(command))) fail('host.successor-binary-changed');
    const observed_sha256 = hash.digest('hex');
    if (observed_sha256 !== expected_sha256) fail('host.successor-binary-digest-drift');
    result = Object.freeze({ok: true, observed_sha256, platform, evidence_kind: 'bounded-descriptor-prelaunch',
      binary_invocation_attempted: false, later_execution_identity: 'not-locked',
      native_behavior_qualified: false, authority_effect: 'none'});
  } catch (error) {
    refusal = guardErrors.has(error) ? error : readFailure(error, stage, count);
  } finally {
    if (fd !== undefined) {
      try {closeSync(fd);} catch (error) {refusal ??= readFailure(error, 'close', count);}
    }
  }
  if (refusal) throw refusal;
  return result;
}

export function verifyInstalledSuccessorExecutable(configuration = {}) {
  const prefix = configuration.command_prefix_args ?? [];
  if (configuration.managed_model_wire_binding !== undefined) {
    if ((configuration.mode ?? 'direct-stdio') !== 'direct-stdio')
      fail('host.successor-binary-direct-executable-required');
    verifyManagedModelWirePrefixArgs(prefix, configuration.managed_model_wire_binding);
    if (configuration.command_app_server_args !== undefined
      && (!Array.isArray(configuration.command_app_server_args) || configuration.command_app_server_args.length !== 0)) {
      fail('host.successor-binary-direct-executable-required');
    }
  }
  if (configuration.expected_codex_version !== INSTALLED_SUCCESSOR_VERSION) return null;
  if ((configuration.mode ?? 'direct-stdio') !== 'direct-stdio'
    || (configuration.managed_model_wire_binding === undefined && (!Array.isArray(prefix) || prefix.length !== 0))) {
    fail('host.successor-binary-direct-executable-required');
  }
  return inspectPinnedExecutable({command: configuration.command,
    expected_sha256: installedSuccessorBinaryExpectation.sha256});
}
