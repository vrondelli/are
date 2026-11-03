import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname, join, resolve} from 'node:path';

const failure = (code, message = code) => Object.assign(Error(message), {code});
const sameSource = (left, right) => ['bytes', 'sha256', 'dev', 'ino', 'mtime', 'ctime']
  .every(key => left[key] === right[key]);

function identity(path) {
  const named = fs.lstatSync(path, {bigint: true});
  if (!named.isFile() || named.isSymbolicLink() || named.size < 1n || named.size > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw failure('installer.publication-source-invalid');
  }
  const fd = fs.openSync(path, 'r');
  try {
    const before = fs.fstatSync(fd, {bigint: true});
    if (!before.isFile() || before.dev !== named.dev || before.ino !== named.ino || before.size !== named.size) {
      throw failure('installer.publication-source-changed');
    }
    const digest = createHash('sha256'), buffer = Buffer.alloc(64 * 1024);
    const size = Number(before.size);
    // Never chase a growing source indefinitely. Read only its declared length,
    // then verify that both the open file and its named identity stayed stable.
    for (let offset = 0; offset < size;) {
      const read = fs.readSync(fd, buffer, 0, Math.min(buffer.length, size - offset), offset);
      if (read === 0) throw failure('installer.publication-source-changed');
      digest.update(buffer.subarray(0, read)); offset += read;
    }
    const after = fs.fstatSync(fd, {bigint: true}), current = fs.lstatSync(path, {bigint: true});
    if (!current.isFile() || current.isSymbolicLink() || ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs']
      .some(key => before[key] !== after[key] || before[key] !== current[key])) {
      throw failure('installer.publication-source-changed');
    }
    return {bytes: size, sha256: digest.digest('hex'), dev: before.dev, ino: before.ino,
      mtime: before.mtimeNs, ctime: before.ctimeNs};
  } finally {fs.closeSync(fd);}
}

/** Final build-artifact publication only; no installation, signing or qualification. */
export function publishInstaller(sourcePath, outputPath) {
  const source = resolve(sourcePath), output = resolve(outputPath);
  if (source === output) throw failure('installer.publication-source-overlap');
  try {fs.lstatSync(output); throw failure('EEXIST', 'Refusing to overwrite existing installer.');}
  catch (error) {if (error.code !== 'ENOENT') throw error;}
  const expected = identity(source);
  // The only writable intermediate belongs to this call and is a sibling of
  // output: even a cross-filesystem input copy cannot expose a partial final.
  const privateRoot = fs.mkdtempSync(join(dirname(output), '.are-installer-complete-'));
  let receipt, error;
  try {
    const complete = join(privateRoot, 'completed-installer');
    fs.copyFileSync(source, complete, fs.constants.COPYFILE_EXCL);
    const copied = identity(complete), current = identity(source);
    if (!sameSource(expected, current) || copied.bytes !== expected.bytes || copied.sha256 !== expected.sha256) {
      throw failure('installer.publication-source-changed');
    }
    // Exclusive creation of the final name. Unsupported hardlinks fail closed;
    // never fall back to overwrite, rename-replace or copy-to-final semantics.
    fs.linkSync(complete, output);
    receipt = Object.freeze({schema_version: 'are.installer-publication/v1', output,
      bytes: copied.bytes, sha256: copied.sha256, method: 'complete-copy-exclusive-hardlink',
      qualification: 'unqualified', authority_effect: 'none'});
  } catch (caught) {error = caught;}
  try {fs.rmSync(privateRoot, {recursive: true, force: true});}
  catch (cleanup) {
    if (error) error.cleanup_error_code = cleanup.code ?? 'unknown';
    else error = Object.assign(failure('installer.publication-cleanup-failed',
      'Installer publication completed, but owned staging cleanup failed; the complete output is preserved.'),
    {publication: receipt, cleanup_error_code: cleanup.code ?? 'unknown'});
  }
  if (error) throw error;
  return receipt;
}
