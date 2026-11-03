import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inspectDebianLibraryMetadata, parseDebianShlibs, resolveDebianLibraryDependencies} from '../scripts/linux-debian-dependencies.mjs';

const identity = {package: 'libatomic1', package_version: '16-20260322-1ubuntu1',
  source_kind: 'installed-dpkg', source_ref: 'dpkg-info/libatomic1:amd64.shlibs', source_sha256: 'a'.repeat(64)};
test('bare shlibs uses the conservative observed package version, never an ABI marker minimum', () => {
  const rows = parseDebianShlibs('libatomic 1 libatomic1\nudeb: libatomic 1 libatomic-udeb\n', identity);
  assert.equal(rows.length, 1); assert.equal(rows[0].soname, 'libatomic.so.1');
  assert.equal(rows[0].minimum, identity.package_version);
  assert.equal(rows[0].floor_method, 'conservative-observed-package-version');
  assert.match(rows[0].metadata.shlibs_sha256, /^[a-f0-9]{64}$/u);
});
test('every required SONAME maps once, package floors merge using Debian epoch-aware comparison', () => {
  const lib = {...identity, package: 'libfixture1'};
  const rows = parseDebianShlibs('libfixture 1 libfixture1 (>= 1:2.9)\nlibfixture-extra 1 libfixture1 (>= 2.99)\n', lib);
  const out = resolveDebianLibraryDependencies(['libfixture.so.1', 'libfixture-extra.so.1'], rows,
    {glibc_minimum: '2.43', supplemental: ['libfixture1', 'libwindow1']});
  assert.deepEqual(out.debian_dependencies, ['libc6 (>= 2.43)', 'libfixture1 (>= 1:2.9)', 'libwindow1']);
  assert.deepEqual(out.explicit_supplemental_dependencies, ['libwindow1']);
  assert.equal(out.system_library_dependencies.length, 2);
  assert.equal(out.package_floor_scope, 'conservative-shlibs-and-observed-package-versions-not-symbol-minima');
});
test('unknown, ambiguous, unsupported or malformed metadata cannot produce a dependency receipt', () => {
  const rows = parseDebianShlibs('libatomic 1 libatomic1\n', identity);
  const options = {glibc_minimum: '2.43'};
  assert.throws(() => resolveDebianLibraryDependencies(['libunknown.so.1'], rows, options), /soname-unresolved/u);
  assert.throws(() => resolveDebianLibraryDependencies(['libatomic.so.1'], [...rows, {...rows[0], minimum: '15'}], options), /soname-ambiguous/u);
  const unsupported = parseDebianShlibs('libatomic 1 libatomic1 | libalternative1\n', identity);
  assert.throws(() => resolveDebianLibraryDependencies(['libatomic.so.1'], unsupported, options), /shlibs-unsupported/u);
  assert.throws(() => parseDebianShlibs('bad metadata', identity), /shlibs-invalid/u);
  assert.throws(() => parseDebianShlibs('libatomic 1 libatomic1', {...identity, source_sha256: null}), /metadata-invalid/u);
  assert.throws(() => resolveDebianLibraryDependencies(['../lib.so.1'], rows, options), /selection-invalid/u);
  assert.throws(() => resolveDebianLibraryDependencies(['libatomic.so.1', 'libatomic.so.1'], rows, options), /selection-invalid/u);
});
test('cached metadata cannot be read from an archive that differs from the pinned hash', async () => {
  const root = mkdtempSync(join(tmpdir(), 'are-debian-cache-negative-'));
  try {
    for (const path of ['tools/toolchain', 'cache', 'info']) mkdirSync(join(root, path), {recursive: true});
    writeFileSync(join(root, 'cache/libfixture1.deb'), 'not a package');
    writeFileSync(join(root, 'tools/toolchain/desktop-lock.json'), JSON.stringify({packages: [{package: 'libfixture1',
      version: '1.0', filename: 'libfixture1.deb', size: 13, sha256: 'b'.repeat(64)}]}));
    await assert.rejects(() => inspectDebianLibraryMetadata(['libfixture.so.1'],
      {repository_root: root, cache_root: join(root, 'cache'), info_root: join(root, 'info')}),
    /cache-identity-mismatch/u);
  } finally {rmSync(root, {recursive: true, force: true});}
});
