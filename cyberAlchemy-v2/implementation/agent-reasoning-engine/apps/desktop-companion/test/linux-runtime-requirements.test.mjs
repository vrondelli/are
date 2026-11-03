import assert from 'node:assert/strict';
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {assertDebianRuntimeDependencies, assertLinuxRuntimeHost, compareAbiVersions,
  inspectLinuxRuntimeRequirements, LINUX_DESKTOP_DEPENDENCIES, parseElfRuntimeRequirements}
  from '../scripts/linux-runtime-requirements.mjs';

const fixtureText = `Version definition section '.gnu.version_d' contains 1 entry:
  Name: GLIBC_999.0
Version needs section '.gnu.version_r' contains 3 entries:
  Name: GLIBC_2.9 Flags: none
  Name: GLIBC_2.43 Flags: none
  Name: GLIBCXX_3.4.22 Flags: none
  Name: CXXABI_1.3.11 Flags: none
  Name: LIBATOMIC_1.0 Flags: none
Dynamic section contains 2 entries:
 (NEEDED) Shared library: [libc.so.6]
 (SONAME) Library soname: [libfixture.so.1]
`;
test('ELF needs, not exported definitions, determine numeric ABI floors', () => {
  const out = parseElfRuntimeRequirements(fixtureText);
  assert.deepEqual(out.versions.GLIBC, ['2.9', '2.43']);
  assert.deepEqual(out.versions.GLIBCXX, ['3.4.22']);
  assert.deepEqual(out.versions.LIBATOMIC, ['1.0']);
  assert.equal(parseElfRuntimeRequirements(fixtureText, {legacy_v1: true}).versions.LIBATOMIC, undefined);
  assert.deepEqual(out.needed, ['libc.so.6']); assert.equal(out.soname, 'libfixture.so.1');
  assert.equal(compareAbiVersions('2.9', '2.43'), -1); assert.equal(compareAbiVersions('2.43', '2.43.0'), 0);
  assert.throws(() => compareAbiVersions('unknown', '2.43'), /abi-version-invalid/u);
});
test('unsupported ABI names and path-like SONAMEs fail closed', () => {
  for (const text of [fixtureText.replace('GLIBC_2.43', 'GLIBC_PRIVATE'),
    fixtureText.replace('GLIBC_2.43', 'GLIBC_ABI_DT_RELR'), fixtureText.replace('[libc.so.6]', '[/private/libc.so.6]')])
    assert.throws(() => parseElfRuntimeRequirements(text), /linux\.(abi-symbol-version-unsupported|elf-soname-invalid)/u);
});
test('old, unknown and foreign hosts refuse without treating a metadata floor as support qualification', () => {
  const r = {schema_version: 'are.companion-linux-runtime-requirements/v1', platform: 'linux', arch: 'x64', libc_family: 'glibc', glibc_minimum: '2.43'};
  assert.doesNotThrow(() => assertLinuxRuntimeHost(r, {platform: 'linux', arch: 'x64', glibc: '2.43'}));
  assert.throws(() => assertLinuxRuntimeHost(r, {platform: 'linux', arch: 'x64', glibc: '2.42'}), /glibc-too-old/u);
  for (const host of [{platform: 'win32', arch: 'x64', glibc: '2.43'}, {platform: 'linux', arch: 'arm64', glibc: '2.43'},
    {platform: 'linux', arch: 'x64', glibc: null}]) assert.throws(() => assertLinuxRuntimeHost(r, host), /abi-host-unconfirmed/u);
});
test('Debian control cannot omit, lower, duplicate or reorder actual declared runtime prerequisites', () => {
  const r = {debian_dependencies: ['libc6 (>= 2.43)', 'libatomic1 (>= 16-20260322-1ubuntu1)', ...LINUX_DESKTOP_DEPENDENCIES]};
  const good = `Package: are-companion\nDepends: ${r.debian_dependencies.join(', ')}\n`;
  assert.doesNotThrow(() => assertDebianRuntimeDependencies(good, r));
  for (const bad of [good.replace('2.43', '2.39'), good.replace('libatomic1 (>= 16-20260322-1ubuntu1)', 'libatomic1 (>= 4.8)'),
    good.replace('libatomic1 (>= 16-20260322-1ubuntu1), ', ''),
    good.replace('libstdc++6', 'libc6'), good.replace('libc6 (>= 2.43), ', ''),
    good + 'Depends: libc6\n']) assert.throws(() => assertDebianRuntimeDependencies(bad, r), /linux.debian-dependencies-/u);
});
test('native bundle scanner includes extensionless ELF and .so assets, not only .node counts', {
  skip: process.platform !== 'linux' || process.arch !== 'x64' ? 'native Linux x64 inspection only' : false,
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'are-abi-inspect-'));
  try {
    for (const path of ['bin/are-companion', 'bin/native-orb/are-native-orb', 'node/bin/node', 'addons/libfixture.so.1']) {
      mkdirSync(join(root, path, '..'), {recursive: true}); copyFileSync(realpathSync('/usr/bin/true'), join(root, path));
    }
    writeFileSync(join(root, 'data.json'), '{}');
    const first = await inspectLinuxRuntimeRequirements(root);
    assert.equal(first.schema_version, 'are.companion-linux-runtime-requirements/v2');
    assert.equal(first.system_library_dependencies.length, first.required_system_sonames.length);
    assert.equal(first.selected_elf_count, 4); assert.equal(first.qualification, 'unqualified');
    assert.equal(first.authority_effect, 'none'); assert.ok(first.elf_files.some(row => row.path === 'addons/libfixture.so.1'));
    writeFileSync(join(root, 'receipt.json'), '{}');
    assert.deepEqual(await inspectLinuxRuntimeRequirements(root), first, 'New non-ELF data cannot perturb ABI identity.');
    const foreign = Buffer.from(readFileSync('/usr/bin/true')); foreign.writeUInt16LE(183, 18);
    writeFileSync(join(root, 'addons/foreign.node'), foreign);
    const second = await inspectLinuxRuntimeRequirements(root);
    assert.equal(second.foreign_elf_count, 1); assert.equal(second.glibc_minimum, first.glibc_minimum);
    assert.equal(second.foreign_elf_assets[0].posture, 'foreign-architecture-not-qualified');
    symlinkSync(join(root, 'data.json'), join(root, 'redirected'));
    await assert.rejects(() => inspectLinuxRuntimeRequirements(root), /abi-special-file-refused/u);
  } finally {rmSync(root, {recursive: true, force: true});}
});
