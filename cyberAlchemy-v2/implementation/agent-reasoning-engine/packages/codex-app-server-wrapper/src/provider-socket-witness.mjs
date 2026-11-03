import {createHash} from 'node:crypto';
import {closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync,
  realpathSync, unlinkSync, writeSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {canonicalJson, freezeResult} from './canonical.mjs';
import {privateRecoveryOwner, sameRecoveryOwner, syncRecoveryDirectory} from './provider-recovery-fence.mjs';

const fail = suffix => {throw new Error('gateway.provider-journal-socket-' + suffix);};
const HEX = /^[a-f0-9]{64}$/;
const closed = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(key => Object.hasOwn(v, key));
export const providerSocketWitnessPath = root => join(root, 'provider-socket-owner.json');
export const hashProviderEvidence = bytes => createHash('sha256').update(bytes).digest('hex');
export function captureProviderSocketIdentity(path) {
  const parent = dirname(path), directory = lstatSync(parent), info = lstatSync(path);
  if (!directory.isDirectory() || !privateRecoveryOwner(directory) || realpathSync(parent) !== parent
    || !info.isSocket() || !privateRecoveryOwner(info) || info.nlink !== 1
    || ![info.dev, info.ino, directory.dev, directory.ino].every(Number.isSafeInteger)) fail('owner-invalid');
  return {info, directory, value: {dev: info.dev, ino: info.ino, parent_dev: directory.dev, parent_ino: directory.ino}};
}
export function readProviderEvidence(path, maximum, {allowed_links = [1]} = {}) {
  const before = lstatSync(path);
  if (!before.isFile() || !privateRecoveryOwner(before) || !allowed_links.includes(before.nlink) || before.size > maximum) fail('file-invalid');
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!sameRecoveryOwner(info, before) || info.size !== before.size) fail('owner-changed');
    const bytes = Buffer.alloc(info.size); let offset = 0;
    while (offset < bytes.length) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (n < 1) fail('read-incomplete'); offset += n;
    }
    const after = fstatSync(fd), named = lstatSync(path);
    if (!sameRecoveryOwner(info, named) || !named.isFile() || !privateRecoveryOwner(named) || !allowed_links.includes(named.nlink)
      || named.nlink !== info.nlink
      || info.size !== after.size || info.mtimeMs !== after.mtimeMs || info.ctimeMs !== after.ctimeMs
      || named.size !== info.size || named.mtimeMs !== info.mtimeMs || named.ctimeMs !== info.ctimeMs) fail('owner-changed');
    return {bytes, info};
  } finally {closeSync(fd);}
}
export function writeProviderEvidence(path, bytes) {
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    let offset = 0;
    while (offset < bytes.length) {const n = writeSync(fd, bytes, offset, bytes.length - offset); if (n < 1) fail('write-incomplete'); offset += n;}
    fsyncSync(fd); return fstatSync(fd);
  } finally {closeSync(fd);}
}
export function readProviderSocketWitness(root) {
  const captured = readProviderEvidence(providerSocketWitnessPath(root), 4096);
  const text = new TextDecoder('utf-8', {fatal: true}).decode(captured.bytes), value = JSON.parse(text);
  if (!closed(value, ['schema_version', 'recovery_protocol', 'selection_digest', 'selection_sha256', 'binding_digest',
    'writer_sha256', 'socket', 'authority_effect']) || value.schema_version !== 'are.provider-socket-owner/v1'
    || value.recovery_protocol !== 'exclusive-state-and-socket/v1' || value.authority_effect !== 'none'
    || !['selection_digest', 'selection_sha256', 'binding_digest', 'writer_sha256'].every(key => typeof value[key] === 'string' && HEX.test(value[key]))
    || !closed(value.socket, ['dev', 'ino', 'parent_dev', 'parent_ino'])
    || !Object.values(value.socket).every(n => Number.isSafeInteger(n) && n >= 0)
    || canonicalJson(value) + '\n' !== text) fail('witness-invalid');
  return {...captured, value: freezeResult(value)};
}
export function recordProviderSocketWitness({root, socket_path, selected, binding_digest, writer_sha256}) {
  if (process.platform !== 'linux') return null;
  const directory = lstatSync(root), socket = captureProviderSocketIdentity(socket_path), path = providerSocketWitnessPath(root);
  if (!directory.isDirectory() || !privateRecoveryOwner(directory) || realpathSync(root) !== root) fail('directory-invalid');
  const value = {schema_version: 'are.provider-socket-owner/v1', recovery_protocol: 'exclusive-state-and-socket/v1',
    selection_digest: selected.selection_digest, selection_sha256: selected.selection_sha256,
    binding_digest, writer_sha256, socket: socket.value, authority_effect: 'none'};
  const identity = writeProviderEvidence(path, Buffer.from(canonicalJson(value) + '\n'));
  syncRecoveryDirectory(root, directory);
  if (canonicalJson(captureProviderSocketIdentity(socket_path).value) !== canonicalJson(socket.value)
    || !sameRecoveryOwner(lstatSync(root), directory)) fail('owner-changed');
  return Object.freeze({release() {
    const named = lstatSync(path, {throwIfNoEntry: false});
    if (named?.isFile() && privateRecoveryOwner(named) && named.nlink === 1 && sameRecoveryOwner(named, identity)
      && named.size === identity.size && named.mtimeMs === identity.mtimeMs && named.ctimeMs === identity.ctimeMs
      && sameRecoveryOwner(lstatSync(root), directory) && realpathSync(root) === root) {
      unlinkSync(path); syncRecoveryDirectory(root, directory);
    }
  }});
}

// Open Questions: Windows socket/pipe identity, hostile same-user races and
// incomplete witness writes require separately qualified reconciliation.
