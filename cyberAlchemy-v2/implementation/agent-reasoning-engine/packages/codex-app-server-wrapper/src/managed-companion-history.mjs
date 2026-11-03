import {closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, realpathSync, writeSync} from 'node:fs';
import {basename, dirname, isAbsolute, resolve} from 'node:path';
import {captureHistoryReaderFile, captureProviderHistoryReader} from './provider-history-reader.mjs';
import {verifyProviderHistoryReaderPackage} from './provider-history-package.mjs';
import {selectPackagedProviderHistoryCompanionSource} from './provider-history-launch.mjs';

const fail = () => {throw Error('history.managed-provision-failed');};
const keys = (v, names) => v && typeof v === 'object' && !Array.isArray(v)
  && [Object.prototype, null].includes(Object.getPrototypeOf(v)) && Reflect.ownKeys(v).length === names.length
  && names.every(key => {const d = Object.getOwnPropertyDescriptor(v, key); return d?.enumerable && Object.hasOwn(d, 'value');});
const owned = s => s.uid === process.getuid() && (s.mode & 0o077) === 0;
const same = (a, b) => a.dev === b.dev && a.ino === b.ino;
function destination(value) {
  if (typeof value !== 'string' || value.length > 4096 || !isAbsolute(value) || resolve(value) !== value || value.includes('\0')) fail();
  const parent = dirname(value), stat = lstatSync(parent);
  if (!stat.isDirectory() || !owned(stat) || realpathSync(parent) !== parent) fail();
  try {lstatSync(value); fail();} catch (error) {if (error.code !== 'ENOENT') fail();}
  return {path: value, parent, stat};
}
function issueSelection(target, bytes) {
  let directory, output;
  try {
    directory = openSync(target.parent, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    if (!same(fstatSync(directory), target.stat) || !same(lstatSync(target.parent), target.stat)
      || realpathSync(target.parent) !== target.parent) fail();
    output = openSync('/proc/self/fd/' + directory + '/' + basename(target.path),
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
    const created = fstatSync(output);
    if (!created.isFile() || !owned(created) || created.nlink !== 1) fail();
    let offset = 0;
    while (offset < bytes.length) {const n = writeSync(output, bytes, offset, bytes.length - offset); if (n < 1) fail(); offset += n;}
    fsyncSync(output); fsyncSync(directory);
    const current = lstatSync(target.path), descriptor = fstatSync(output), parent = lstatSync(target.parent);
    if (!same(current, created) || !same(descriptor, created) || !current.isFile() || !owned(current)
      || current.nlink !== 1 || current.size !== bytes.length || descriptor.size !== bytes.length
      || !same(parent, target.stat) || !owned(parent) || realpathSync(target.path) !== target.path) fail();
  } finally {if (output !== undefined) closeSync(output); if (directory !== undefined) closeSync(directory);}
}

// Explicit trusted Host API preparation: reads only; never selects a default,
// launches Companion, starts providers, writes credentials or authenticates pins.
export function createManagedCompanionHistoryProvisioner(input) {
  try {
    if (process.platform !== 'linux' || !keys(input, ['packaged', 'package_digest', 'root', 'node_path', 'entry_path',
      'selection_path', 'configuration_path', 'token_file', 'token_sha256'])) fail();
    verifyProviderHistoryReaderPackage(input.packaged, input.package_digest);
    const value = {...input, packaged: JSON.parse(JSON.stringify(input.packaged))};
    const selection = destination(value.selection_path), config = destination(value.configuration_path);
    if (selection.path === config.path || value.entry_path !== resolve(value.root, 'bin/are.mjs')
      || realpathSync(value.root) !== value.root || !lstatSync(value.root).isDirectory()) fail();
    if (captureHistoryReaderFile(value.node_path, 268435456, false, true).sha256 !== value.packaged.node_sha256
      || captureHistoryReaderFile(value.entry_path, 1048576).sha256 !== value.packaged.are_entry_sha256
      || captureHistoryReaderFile(value.token_file, 64, true).sha256 !== value.token_sha256) fail();
    let attempted = false;
    return async owner => {
      try {
        if (attempted) fail(); attempted = true;
        owner.assertReady(); if (owner.inspect().ownership !== 'managed' || typeof owner.provisionHistorySource !== 'function') fail();
        // Recheck both absent destinations before the first write. Failed later
        // issuance retains partial/uncertain files; never delete, retry or adopt.
        destination(selection.path); destination(config.path);
        issueSelection(selection, Buffer.from(JSON.stringify(value.packaged.selection)));
        const reader = {root: value.root, selection_path: selection.path, selection_sha256: value.packaged.selection_digest};
        captureProviderHistoryReader(reader); owner.assertReady();
        const issued = owner.provisionHistorySource({configuration_path: config.path,
          token_file: value.token_file, token_sha256: value.token_sha256});
        return selectPackagedProviderHistoryCompanionSource({issued, reader, packaged: value.packaged,
          package_digest: value.package_digest, backend: {node_path: value.node_path, entry_path: value.entry_path}});
      } catch {fail();}
    };
  } catch {fail();}
}

export function createRetainedManagedCompanionHistoryProvisioner(input) {
  try {
    if (process.platform !== 'linux' || !keys(input, ['packaged', 'package_digest', 'root', 'node_path', 'entry_path',
      'selection_path', 'configuration_path', 'configuration_digest', 'token_file', 'token_sha256'])) fail();
    verifyProviderHistoryReaderPackage(input.packaged, input.package_digest);
    const value = {...input, packaged: JSON.parse(JSON.stringify(input.packaged))};
    const reader = {root: value.root, selection_path: value.selection_path, selection_sha256: value.packaged.selection_digest};
    if (value.entry_path !== resolve(value.root, 'bin/are.mjs')
      || captureHistoryReaderFile(value.node_path, 268435456, false, true).sha256 !== value.packaged.node_sha256
      || captureHistoryReaderFile(value.entry_path, 1048576).sha256 !== value.packaged.are_entry_sha256
      || captureHistoryReaderFile(value.token_file, 64, true).sha256 !== value.token_sha256
      || captureHistoryReaderFile(value.configuration_path, 32768, true).sha256 !== value.configuration_digest) fail();
    captureProviderHistoryReader(reader);
    return async owner => {
      try {
        owner.assertReady(); if (owner.inspect().ownership !== 'managed') fail();
        const issued = owner.verifyRetainedHistorySource({configuration_path: value.configuration_path,
          configuration_digest: value.configuration_digest, token_file: value.token_file, token_sha256: value.token_sha256});
        return selectPackagedProviderHistoryCompanionSource({issued, reader, packaged: value.packaged,
          package_digest: value.package_digest, backend: {node_path: value.node_path, entry_path: value.entry_path}});
      } catch {fail();}
    };
  } catch {fail();}
}

// Open Questions: signed package/Host identity, Windows ACL support and installed
// native acceptance remain open. Explicit invocation may create two private files;
// uncertain issuance retains them and grants no cleanup/recovery or retry authority.
