import {randomBytes} from 'node:crypto';
import {closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, realpathSync, unlinkSync, writeSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {canonicalJson, digestValue} from './canonical.mjs';
import {createProviderWriterMarker} from './provider-writer-identity.mjs';

const fail = suffix => {throw new Error('gateway.provider-journal-recovery-' + suffix);};
export const providerRecoveryStateFence = root => join(root, 'provider-recovery.lock');
export const providerRecoverySocketFence = path => path + '.recovery.lock';
export const privateRecoveryOwner = info => (info.mode & 0o077) === 0 && info.uid === process.getuid();
export const sameRecoveryOwner = (a, b) => a?.dev === b?.dev && a?.ino === b?.ino;
export function assertNoProviderRecoveryFence({state_dir = null, socket_path = null}) {
  if (process.platform === 'win32') return;
  for (const path of [state_dir && providerRecoveryStateFence(state_dir), socket_path && providerRecoverySocketFence(socket_path)].filter(Boolean)) {
    if (lstatSync(path, {throwIfNoEntry: false})) fail('held');
  }
}
export function syncRecoveryDirectory(path, expected) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const info = fstatSync(fd);
    if (!info.isDirectory() || !privateRecoveryOwner(info) || !sameRecoveryOwner(info, expected) || realpathSync(path) !== path) fail('owner-changed');
    fsyncSync(fd);
  } finally {closeSync(fd);}
}
export function acquireProviderRecoveryFence(path, {transaction = null, role = null} = {}) {
  const parent = dirname(path), directory = lstatSync(parent);
  if (!directory.isDirectory() || !privateRecoveryOwner(directory) || realpathSync(parent) !== parent) fail('directory-invalid');
  let fd;
  try {fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);}
  catch {fail('held');}
  let identity = fstatSync(fd), closed = false;
  const verify = () => {
    const named = lstatSync(path), root = lstatSync(parent);
    if (!named.isFile() || !privateRecoveryOwner(named) || named.nlink !== 1 || !sameRecoveryOwner(named, identity)
      || named.size !== identity.size || named.mtimeMs !== identity.mtimeMs || named.ctimeMs !== identity.ctimeMs
      || !root.isDirectory() || !privateRecoveryOwner(root) || !sameRecoveryOwner(root, directory) || realpathSync(parent) !== parent) fail('owner-changed');
  };
  try {
    const nonce = randomBytes(32).toString('hex');
    const value = transaction === null ? {schema_version: 'are.provider-recovery-fence/v1', nonce}
      : {schema_version: 'are.provider-recovery-fence/v2', nonce,
        marker: createProviderWriterMarker({binding: transaction.binding, nonce}),
        archive_id: transaction.archive_id, transaction_sha256: digestValue(transaction),
        namespace: transaction.lease_namespace, role, authority_effect: 'none'};
    const bytes = Buffer.from(canonicalJson(value) + '\n');
    if (writeSync(fd, bytes) !== bytes.length) fail('write-incomplete');
    fsyncSync(fd); identity = fstatSync(fd); verify(); syncRecoveryDirectory(parent, directory);
  } catch (error) {closeSync(fd); throw error;} // Preserve an uncertain fence, never steal it.
  return Object.freeze({verify,
    retain() {if (!closed) {closed = true; closeSync(fd);}},
    release() {
      if (closed) fail('unavailable');
      try {verify(); unlinkSync(path); syncRecoveryDirectory(parent, directory);}
      finally {closed = true; closeSync(fd);}
    }});
}

// Open Questions: crashed recovery fences and hostile same-user pathname races
// need separate reconciliation/security qualification. No automatic takeover.
