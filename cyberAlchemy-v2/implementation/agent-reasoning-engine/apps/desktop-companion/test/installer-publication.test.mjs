import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

const helper = new URL('../scripts/publish-installer.mjs', import.meta.url);
let publishInstaller;
try {({publishInstaller} = await import(helper));}
catch (error) {if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;}
const hash = value => createHash('sha256').update(value).digest('hex');
const payload = Buffer.from('complete disposable installer fixture\n');

function fixture(t) {
  assert.equal(typeof publishInstaller, 'function', 'shared installer publisher must be implemented');
  const root = fs.mkdtempSync(join(tmpdir(), 'are-installer-publication-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const source = join(root, 'source.exe'), output = join(root, 'result.exe');
  fs.writeFileSync(source, payload);
  return {root, source, output};
}
function clean(root) {assert.deepEqual(fs.readdirSync(root).filter(name => name.startsWith('.are-installer-complete-')), []);}
function refusal(code) {return error => error.code === code;}

for (const name of ['linux', 'windows']) test(`${name} builder delegates final output to the shared exclusive publisher`, () => {
  const source = fs.readFileSync(new URL(`../scripts/build-${name}.mjs`, import.meta.url), 'utf8');
  assert.match(source, /import \{publishInstaller\} from ['"]\.\/publish-installer\.mjs['"]/u);
  assert.match(source, /publishInstaller\([^\n]+, output\)/u);
  assert.doesNotMatch(source, /copyFileSync\(join\(bundleDir, installers\[0\]\), output\)/u);
  assert.match(source, /Refusing to overwrite existing installer/u);
});

test('only a complete byte-bound copy becomes visible at the final name', t => {
  const {root, source, output} = fixture(t), copy = fs.copyFileSync;
  t.mock.method(fs, 'copyFileSync', (from, to, flags) => {
    assert.equal(fs.existsSync(output), false); assert.equal(flags, fs.constants.COPYFILE_EXCL);
    copy(from, to, flags); assert.equal(fs.existsSync(output), false);
  });
  const receipt = publishInstaller(source, output);
  assert.deepEqual(receipt, {schema_version: 'are.installer-publication/v1', output,
    bytes: payload.length, sha256: hash(payload), method: 'complete-copy-exclusive-hardlink',
    qualification: 'unqualified', authority_effect: 'none'});
  assert.deepEqual(fs.readFileSync(output), payload); assert.deepEqual(fs.readFileSync(source), payload); clean(root);
});

test('an existing output is preserved', t => {
  const {root, source, output} = fixture(t); fs.writeFileSync(output, 'retained installer');
  assert.throws(() => publishInstaller(source, output), refusal('EEXIST'));
  assert.equal(fs.readFileSync(output, 'utf8'), 'retained installer'); clean(root);
});

for (const kind of ['file', 'directory']) test(`a raced ${kind} is preserved at final publication`, t => {
  const {root, source, output} = fixture(t), link = fs.linkSync;
  t.mock.method(fs, 'linkSync', (from, to) => {
    if (kind === 'file') fs.writeFileSync(to, 'other publisher', {flag: 'wx'});
    else {fs.mkdirSync(to); fs.writeFileSync(join(to, 'keep'), 'retained child');}
    return link(from, to);
  });
  assert.throws(() => publishInstaller(source, output), refusal('EEXIST'));
  assert.equal(fs.readFileSync(kind === 'file' ? output : join(output, 'keep'), 'utf8'),
    kind === 'file' ? 'other publisher' : 'retained child'); clean(root);
});

test('a dangling destination symlink is never overwritten', t => {
  const {root, source, output} = fixture(t);
  try {fs.symlinkSync(join(root, 'absent-target'), output, 'file');}
  catch (error) {if (process.platform === 'win32' && error.code === 'EPERM') return t.skip('Windows symlink privilege unavailable; no settings changed'); throw error;}
  assert.throws(() => publishInstaller(source, output), refusal('EEXIST'));
  assert.equal(fs.lstatSync(output).isSymbolicLink(), true); clean(root);
});

test('source and final output cannot be the same path', t => {
  const {root, source} = fixture(t);
  assert.throws(() => publishInstaller(source, source), refusal('installer.publication-source-overlap'));
  assert.deepEqual(fs.readFileSync(source), payload); clean(root);
});

test('empty and directory sources refuse before creating staging', t => {
  const {root, source, output} = fixture(t);
  fs.writeFileSync(source, '');
  assert.throws(() => publishInstaller(source, output), refusal('installer.publication-source-invalid'));
  assert.throws(() => publishInstaller(root, output), refusal('installer.publication-source-invalid'));
  assert.equal(fs.existsSync(output), false); clean(root);
});

test('a symlink source is not accepted as a completed build artifact', t => {
  const {root, source, output} = fixture(t), alias = join(root, 'alias.exe');
  try {fs.symlinkSync(source, alias, 'file');}
  catch (error) {if (process.platform === 'win32' && error.code === 'EPERM') return t.skip('Windows symlink privilege unavailable; no settings changed'); throw error;}
  assert.throws(() => publishInstaller(alias, output), refusal('installer.publication-source-invalid'));
  assert.equal(fs.existsSync(output), false); clean(root);
});

test('a failed partial copy never appears at the final name', t => {
  const {root, source, output} = fixture(t);
  t.mock.method(fs, 'copyFileSync', (_from, to) => {
    fs.writeFileSync(to, 'partial'); throw Object.assign(Error('injected disk-full copy'), {code: 'ENOSPC'});
  });
  assert.throws(() => publishInstaller(source, output), refusal('ENOSPC'));
  assert.equal(fs.existsSync(output), false); assert.deepEqual(fs.readFileSync(source), payload); clean(root);
});

test('a silently corrupted private copy is refused', t => {
  const {root, source, output} = fixture(t), copy = fs.copyFileSync;
  t.mock.method(fs, 'copyFileSync', (from, to, flags) => {copy(from, to, flags); fs.writeFileSync(to, 'corrupted');});
  assert.throws(() => publishInstaller(source, output), refusal('installer.publication-source-changed'));
  assert.equal(fs.existsSync(output), false); assert.deepEqual(fs.readFileSync(source), payload); clean(root);
});

test('source drift during a copy is refused rather than publishing stale bytes', t => {
  const {root, source, output} = fixture(t), copy = fs.copyFileSync;
  t.mock.method(fs, 'copyFileSync', (from, to, flags) => {copy(from, to, flags); fs.writeFileSync(from, 'new build bytes');});
  assert.throws(() => publishInstaller(source, output), refusal('installer.publication-source-changed'));
  assert.equal(fs.existsSync(output), false); assert.equal(fs.readFileSync(source, 'utf8'), 'new build bytes'); clean(root);
});

test('unsupported hard links fail closed without a copy-to-final fallback', t => {
  const {root, source, output} = fixture(t);
  t.mock.method(fs, 'linkSync', () => {throw Object.assign(Error('injected unsupported filesystem'), {code: 'ENOTSUP'});});
  assert.throws(() => publishInstaller(source, output), refusal('ENOTSUP'));
  assert.equal(fs.existsSync(output), false); clean(root);
});

test('cleanup failure after publication explicitly reports complete output with owned residue', t => {
  const {root, source, output} = fixture(t), remove = fs.rmSync;
  t.mock.method(fs, 'rmSync', (path, options) => {
    if (path !== root) throw Object.assign(Error('injected cleanup refusal'), {code: 'EACCES'});
    return remove(path, options);
  });
  assert.throws(() => publishInstaller(source, output), error => {
    assert.equal(error.code, 'installer.publication-cleanup-failed');
    assert.equal(error.publication.output, output); assert.equal(error.publication.sha256, hash(payload));
    assert.equal(error.cleanup_error_code, 'EACCES'); return true;
  });
  assert.deepEqual(fs.readFileSync(output), payload);
  assert.equal(fs.readdirSync(root).filter(name => name.startsWith('.are-installer-complete-')).length, 1);
});
