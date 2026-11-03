// Packaging diagnostics only. Reads ELF metadata; never invokes inspected code.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {closeSync, constants, createReadStream, lstatSync, openSync, readSync, readdirSync, realpathSync} from 'node:fs';
import {join, relative, resolve} from 'node:path';
import {inspectDebianLibraryMetadata, resolveDebianLibraryDependencies} from './linux-debian-dependencies.mjs';

const MAX_FILES = 40_000, MAX_ELF_FILES = 128, MAX_FILE_BYTES = 256 * 1024 * 1024;
const FAMILIES = ['GLIBC', 'GLIBCXX', 'CXXABI', 'GCC'];
const V2_FAMILIES = [...FAMILIES, 'LIBATOMIC'];
const REQUIRED_BINARIES = ['bin/are-companion', 'bin/native-orb/are-native-orb', 'node/bin/node'];
export const LINUX_DESKTOP_DEPENDENCIES = Object.freeze(['libwebkit2gtk-4.1-0', 'libgtk-3-0t64',
  'libfontconfig1', 'libxkbcommon0', 'libxkbcommon-x11-0', 'libwayland-client0', 'libx11-6', 'libgcc-s1', 'libstdc++6']);
const fail = code => {throw Object.assign(new Error(code), {code});};
const hashJson = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validVersion = value => typeof value === 'string' && /^\d{1,3}(?:\.\d{1,3}){1,3}$/u.test(value);
export function compareAbiVersions(a, b) {
  assert.ok(validVersion(a) && validVersion(b), 'linux.abi-version-invalid');
  const left = a.split('.').map(Number), right = b.split('.').map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const delta = (left[i] ?? 0) - (right[i] ?? 0); if (delta) return Math.sign(delta);
  }
  return 0;
}
const maximum = values => values.length ? [...values].sort(compareAbiVersions).at(-1) : null;

export function parseElfRuntimeRequirements(text, {legacy_v1 = false} = {}) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 2 * 1024 * 1024) fail('linux.elf-metadata-limit');
  const families = legacy_v1 ? FAMILIES : V2_FAMILIES;
  const versions = Object.fromEntries(families.map(family => [family, []]));
  let inNeeds = false;
  for (const line of text.split('\n')) {
    if (/^Version .*section/u.test(line)) inNeeds = /^Version needs section/u.test(line);
    else if (/^Dynamic section/u.test(line)) inNeeds = false;
    if (!inNeeds) continue;
    const name = /\bName: (\S+)/u.exec(line)?.[1];
    if (!name) continue;
    for (const family of families) if (name.startsWith(`${family}_`)) {
      const version = name.slice(family.length + 1);
      if (!validVersion(version)) fail('linux.abi-symbol-version-unsupported');
      versions[family].push(version);
    }
  }
  const needed = [...new Set([...text.matchAll(/\(NEEDED\).*Shared library: \[([^\]]+)\]/gu)].map(m => m[1]))].sort();
  const sonames = [...text.matchAll(/\(SONAME\).*Library soname: \[([^\]]+)\]/gu)].map(m => m[1]);
  if (sonames.length > 1 || [...needed, ...sonames].some(name => !/^[A-Za-z0-9_.+-]{1,128}$/u.test(name))) fail('linux.elf-soname-invalid');
  for (const family of families) versions[family] = [...new Set(versions[family])].sort(compareAbiVersions);
  return {needed, soname: sonames[0] ?? null, versions};
}

async function shaFile(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path, {highWaterMark: 512 * 1024})) hash.update(bytes);
  return hash.digest('hex');
}

export async function inspectLinuxRuntimeRequirements(installRoot, {schema_version = 'are.companion-linux-runtime-requirements/v2'} = {}) {
  if (!['are.companion-linux-runtime-requirements/v1', 'are.companion-linux-runtime-requirements/v2'].includes(schema_version))
    fail('linux.abi-schema-unsupported');
  const legacy_v1 = schema_version.endsWith('/v1'), families = legacy_v1 ? FAMILIES : V2_FAMILIES;
  if (process.platform !== 'linux' || process.arch !== 'x64') fail('linux.abi-native-host-required');
  const root = resolve(installRoot);
  if (!lstatSync(root).isDirectory() || realpathSync(root) !== root) fail('linux.abi-root-invalid');
  const selected = [], foreign = []; let fileCount = 0;
  const files = [];
  const visit = directory => {
    for (const entry of readdirSync(directory, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(directory, entry.name), stat = lstatSync(path);
      if (stat.isSymbolicLink() || !stat.isDirectory() && !stat.isFile()) fail('linux.abi-special-file-refused');
      if (stat.isDirectory()) visit(path);
      else {
        if (++fileCount > MAX_FILES || stat.size > MAX_FILE_BYTES) fail('linux.abi-input-limit');
        files.push({path, bytes: stat.size});
      }
    }
  }; visit(root);
  for (const file of files) {
    const fd = openSync(file.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const header = Buffer.alloc(20); let count;
    try {count = readSync(fd, header, 0, header.length, 0);} finally {closeSync(fd);}
    if (count < 4 || header.subarray(0, 4).toString('hex') !== '7f454c46') continue;
    if (selected.length + foreign.length >= MAX_ELF_FILES || count < 20) fail('linux.elf-input-invalid');
    const path = relative(root, file.path).split('\\').join('/');
    const identity = {path, bytes: file.bytes, sha256: await shaFile(file.path)};
    if (header[4] !== 2 || header[5] !== 1 || header.readUInt16LE(18) !== 62) {
      foreign.push({...identity, posture: 'foreign-architecture-not-qualified'}); continue;
    }
    const output = spawnSync('readelf', ['--version-info', '--dynamic', '--wide', file.path], {
      encoding: 'utf8', timeout: 5000, maxBuffer: 2 * 1024 * 1024, env: {...process.env, LC_ALL: 'C', LANG: 'C'}});
    if (output.error || output.signal || output.status !== 0) fail('linux.elf-reader-unavailable');
    const metadata = parseElfRuntimeRequirements(output.stdout, {legacy_v1});
    if (metadata.needed.some(name => /^libc(?:\.musl[^/]*|\.so)$/u.test(name))) {
      foreign.push({...identity, posture: 'foreign-libc-not-qualified'}); continue;
    }
    if (metadata.needed.includes('libc.so.6') && !metadata.versions.GLIBC.length) fail('linux.glibc-version-unconfirmed');
    selected.push({...identity, ...metadata, linkage: metadata.needed.length ? 'dynamic' : 'static'});
  }
  selected.sort((a, b) => a.path.localeCompare(b.path)); foreign.sort((a, b) => a.path.localeCompare(b.path));
  for (const path of REQUIRED_BINARIES) if (!selected.some(row => row.path === path && row.versions.GLIBC.length)) fail('linux.abi-required-binary-missing');
  const abi = Object.fromEntries(families.map(family => [family, maximum(selected.flatMap(row => row.versions[family]))]));
  if (!abi.GLIBC) fail('linux.glibc-version-unconfirmed');
  const provided = new Set(selected.map(row => row.soname).filter(Boolean));
  const material = {schema_version, platform: 'linux', arch: 'x64',
    libc_family: 'glibc', glibc_minimum: abi.GLIBC, abi_version_needs: abi,
    inspected_file_count: fileCount, selected_elf_count: selected.length, foreign_elf_count: foreign.length,
    elf_files: selected, foreign_elf_assets: foreign,
    required_system_sonames: [...new Set(selected.flatMap(row => row.needed).filter(name => !provided.has(name)))].sort(),
    debian_dependencies: [`libc6 (>= ${abi.GLIBC})`, ...LINUX_DESKTOP_DEPENDENCIES],
    inspection_scope: 'complete-bundled-ELF-not-host-library-transitive-closure',
    non_glibc_package_version_floors: 'unqualified', qualification: 'unqualified', authority_effect: 'none'};
  // Data/receipt files added after inspection are not ABI inputs.
  delete material.inspected_file_count;
  if (!legacy_v1) {
    const metadata = await inspectDebianLibraryMetadata(material.required_system_sonames);
    Object.assign(material, resolveDebianLibraryDependencies(material.required_system_sonames, metadata,
      {glibc_minimum: abi.GLIBC, supplemental: LINUX_DESKTOP_DEPENDENCIES}));
    material.non_glibc_package_version_floors = 'conservative-metadata-derived-not-support-qualification';
  }
  return {...material, material_digest: hashJson(material)};
}

export function assertLinuxRuntimeHost(requirements, host = {platform: process.platform, arch: process.arch,
  glibc: process.report?.getReport()?.header?.glibcVersionRuntime}) {
  if (!['are.companion-linux-runtime-requirements/v1', 'are.companion-linux-runtime-requirements/v2'].includes(requirements?.schema_version)
    || requirements.platform !== 'linux' || requirements.arch !== 'x64' || requirements.libc_family !== 'glibc'
    || !validVersion(requirements.glibc_minimum)) fail('linux.abi-requirements-invalid');
  if (host.platform !== 'linux' || host.arch !== 'x64' || !validVersion(host.glibc)) fail('linux.abi-host-unconfirmed');
  if (compareAbiVersions(host.glibc, requirements.glibc_minimum) < 0) fail('linux.glibc-too-old');
}

export function assertDebianRuntimeDependencies(controlText, requirements) {
  if (typeof controlText !== 'string') fail('linux.debian-control-invalid');
  const rows = controlText.split(/\r?\n/u), depends = rows.filter(line => line.startsWith('Depends:'));
  if (depends.length !== 1) fail('linux.debian-dependencies-missing');
  const actual = depends[0].slice('Depends:'.length).split(',').map(value => value.trim());
  if (actual.length !== requirements.debian_dependencies.length
    || actual.some((value, i) => value !== requirements.debian_dependencies[i])) fail('linux.debian-dependencies-mismatch');
}
