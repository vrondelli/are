import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {assessDynamicSymbolPresence, inspectLinuxNativeLoadability, parseDynamicSymbols, parseNativeLoaderList}
  from '../scripts/linux-native-loadability.mjs';

test('loader map excludes ASLR and refuses missing, ambiguous or malformed providers', () => {
  const good = '\tlinux-vdso.so.1 (0x1234)\nlibc.so.6 => /usr/lib/libc.so.6 (0x1234)\n/lib64/ld-linux-x86-64.so.2 (0x4567)\n';
  assert.deepEqual(parseNativeLoaderList(good), [{soname: 'libc.so.6', path: '/usr/lib/libc.so.6'},
    {soname: 'ld-linux-x86-64.so.2', path: '/lib64/ld-linux-x86-64.so.2'}]);
  assert.deepEqual(parseNativeLoaderList('/usr/lib64/ld-linux-x86-64.so.2 => /usr/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2 (0x8)\n'),
    [{soname: 'ld-linux-x86-64.so.2', path: '/usr/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2'}]);
  for (const bad of [good + 'garbage\n', good + 'libc.so.6 => /other/libc.so.6 (0x8)\n',
    'libmissing.so.1 => not found\n', 'libc.so.6 => relative/libc.so.6 (0x8)\n'])
    assert.throws(() => parseNativeLoaderList(bad), /linux.native-(loader-output-invalid|provider-missing)/u);
});
test('symbol presence distinguishes versioned exports, defaults and optional weak imports', () => {
  const provider = parseDynamicSymbols(`Symbol table '.dynsym' contains 3 entries:
     0: 0000000000000000 0 NOTYPE LOCAL DEFAULT UND
     1: 0000000000001000 1 FUNC GLOBAL DEFAULT 12 foo@@LIB_2.0
     2: 0000000000002000 1 FUNC GLOBAL DEFAULT 12 old@LIB_1.0
`.replace('DEFAULT UND\n', 'DEFAULT UND   \n'));
  const consumer = parseDynamicSymbols(`Symbol table '.dynsym' contains 4 entries:
     0: 0000000000000000 0 NOTYPE LOCAL DEFAULT UND
     1: 0000000000000000 0 FUNC GLOBAL DEFAULT UND foo@LIB_2.0 (2)
     2: 0000000000000000 0 FUNC GLOBAL DEFAULT UND foo
     3: 0000000000000000 0 NOTYPE WEAK DEFAULT UND optional
`);
  assert.ok(provider.defined.includes('foo')); assert.ok(!provider.defined.includes('old'));
  const out = assessDynamicSymbolPresence([{path: '/provider', symbols: provider}, {path: '/consumer', symbols: consumer}]);
  assert.equal(out.strong_symbols_checked, 2); assert.equal(out.weak_undefined_not_required, 1);
  assert.deepEqual(out.missing_symbols, []);
  const altered = {...consumer, required: ['foo@LIB_3.0', 'old']};
  assert.equal(assessDynamicSymbolPresence([{path: '/provider', symbols: provider}, {path: '/consumer', symbols: altered}]).missing_symbols.length, 2);
  assert.throws(() => parseDynamicSymbols("Symbol table '.dynsym' contains 2 entries:\n 0: 000000 0 NOTYPE LOCAL DEFAULT UND\n"), /symbol-table-invalid/u);
});

test('actual independently bound162 package distinguishes normal host, explicit overlay and missing X11 dlopen', {
  skip: !process.env.ARE_TEST_NATIVE_PACKAGE || !process.env.ARE_TEST_NATIVE_LIBRARY_PATH
    ? 'exact162 archive and explicit desktop library path required' : false,
  timeout: 180_000,
}, async () => {
  const archive = process.env.ARE_TEST_NATIVE_PACKAGE;
  const bytes = readFileSync(archive);
  assert.equal(bytes.length, 77423626);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'ef2df577605773d0721a544e7420fd7313cf0bf7af2dd9a447444765fec59ca5');
  const root = mkdtempSync(join(tmpdir(), 'are-native-package-loadability-'));
  try {
    const extracted = spawnSync('dpkg-deb', ['--extract', archive, root], {encoding: 'utf8', timeout: 180_000});
    assert.equal(extracted.status, 0, extracted.stderr);
    const installRoot = join(root, 'opt/are-companion');
    const executables = [
      {path: join(installRoot, 'bin/are-companion'), sha256: '273a8a030683a828f3ed998c11cac1c6e4e560a90a0b50b9a82eb99ed7b1e5a9'},
      {path: join(installRoot, 'bin/native-orb/are-native-orb'), sha256: '30152189592d484c61a11b4dfd2f88af299ab93858efc010f6e128665926e8f6'},
      {path: join(installRoot, 'node/bin/node'), sha256: '19235a9b678f84729464c52623f92de130a165452747c6826d3fdc13df3abcc3'},
    ];
    const normal = await inspectLinuxNativeLoadability({executables});
    assert.equal(normal.status, 'incomplete');
    assert.equal(normal.executables[0].status, 'loader-refused');
    assert.equal(normal.executables[0].missing_soname, 'libwebkit2gtk-4.1.so.0');
    assert.ok(normal.executables.slice(1).every(row => row.status === 'symbols-present'));
    const explicit = await inspectLinuxNativeLoadability({executables, library_paths: [process.env.ARE_TEST_NATIVE_LIBRARY_PATH]});
    assert.equal(explicit.status, 'incomplete', 'Build overlay is not installed/native-window acceptance.');
    assert.ok(explicit.executables.every(row => row.status === 'symbols-present'), JSON.stringify(explicit.executables.map(r => ({path: r.path, status: r.status, missing: r.missing_symbols}))));
    for (const row of explicit.executables) {
      assert.ok(row.strong_symbols_checked > 0); assert.deepEqual(row.missing_symbols, []);
      assert.ok(row.providers.length > 0);
    }
    assert.equal(explicit.window_libraries.find(row => row.soname === 'libxkbcommon-x11.so.0').status, 'not-found');
    assert.ok(explicit.window_libraries.filter(row => row.soname !== 'libxkbcommon-x11.so.0').every(row => row.status === 'symbols-present'));
    assert.equal(explicit.native_gui, 'not-launched'); assert.equal(explicit.installed_acceptance, 'unproved');
    assert.equal(explicit.qualification, 'unqualified');
    for (const [profile, result] of [['normal', normal], ['explicit-overlay', explicit]]) console.log(JSON.stringify({profile,
      status: result.status, digest: result.material_digest, executables: result.executables.map(row => ({
        binary: row.path.split('/').at(-1), status: row.status, missing: row.missing_soname,
        providers: row.providers?.length, symbols: row.strong_symbols_checked, weak: row.weak_undefined_not_required})),
      window: result.window_libraries.map(row => ({soname: row.soname, status: row.status}))}));
  } finally {rmSync(root, {recursive: true, force: true});}
});
test('trusted native fixture ignores inherited LD state and reports absent selected dlopen libraries without a GUI', async () => {
  const path = realpathSync('/usr/bin/true'), sha256 = createHash('sha256').update(readFileSync(path)).digest('hex');
  const previous = process.env.LD_LIBRARY_PATH; process.env.LD_LIBRARY_PATH = '/deliberately-invalid-overlay';
  try {
    const out = await inspectLinuxNativeLoadability({executables: [{path, sha256}],
      window_libraries: [{soname: 'libAREDeliberatelyMissing.so.1', backend: 'test', symbols: []}]});
    assert.equal(out.status, 'incomplete'); assert.equal(out.executables[0].status, 'symbols-present');
    assert.equal(out.window_libraries[0].status, 'not-found'); assert.equal(out.inherited_ld_environment, 'ignored');
    assert.deepEqual(out.library_paths, []); assert.equal(out.native_gui, 'not-launched');
    assert.equal(out.application_entry, 'not-invoked'); assert.equal(out.qualification, 'unqualified');
    assert.equal(out.authority_effect, 'none');
    await assert.rejects(() => inspectLinuxNativeLoadability({executables: [{path, sha256: '0'.repeat(64)}]}), /identity-mismatch/u);
    await assert.rejects(() => inspectLinuxNativeLoadability({executables: [{path}]}), /independent-identity-required/u);
  } finally {if (previous === undefined) delete process.env.LD_LIBRARY_PATH; else process.env.LD_LIBRARY_PATH = previous;}
});
test('operator CLI emits a diagnostic, not success or implicit application startup, for incomplete inputs', () => {
  const path = realpathSync('/usr/bin/true'), sha256 = createHash('sha256').update(readFileSync(path)).digest('hex');
  const script = new URL('../scripts/linux-native-loadability.mjs', import.meta.url);
  const command = input => spawnSync(process.execPath, [script.pathname], {encoding: 'utf8', timeout: 10_000,
    input: JSON.stringify(input), maxBuffer: 1024 * 1024});
  const out = command({executables: [{path, sha256}],
    window_libraries: [{soname: 'libAREDeliberatelyMissing.so.1', backend: 'test', symbols: []}]});
  assert.equal(out.status, 3); assert.equal(JSON.parse(out.stdout).status, 'incomplete');
  assert.equal(JSON.parse(out.stdout).native_gui, 'not-launched');
  assert.equal(command({executables: [{path, sha256}], activation: true}).status, 2);
  assert.equal(command({executables: [{path, sha256: '0'.repeat(64)}]}).status, 2);
});
