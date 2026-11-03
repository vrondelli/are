// Build-time Debian metadata inspection only: no package install or downloads.
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream, lstatSync, readFileSync, readdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const fail = code => {throw Object.assign(new Error(code), {code});};
const hash = value => createHash('sha256').update(value).digest('hex');
const packageName = /^[a-z0-9][a-z0-9+.-]{0,127}$/u;
const version = /^[0-9][A-Za-z0-9.+:~\-]{0,127}$/u;
const soname = /^[A-Za-z0-9_.+-]{1,128}$/u;
function command(executable, args) {
  const out = spawnSync(executable, args, {encoding: 'utf8', timeout: 5000,
    maxBuffer: 2 * 1024 * 1024, env: {...process.env, LC_ALL: 'C', LANG: 'C'}});
  if (out.error || out.signal) fail('linux.debian-metadata-tool-unavailable');
  return out;
}
function success(executable, args) {
  const out = command(executable, args);
  if (out.status !== 0) fail('linux.debian-metadata-read-failed');
  return out.stdout;
}
function metadataFile(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) fail('linux.debian-metadata-file-invalid');
  return readFileSync(path, 'utf8');
}

/** Conservative shlibs declarations, not a replacement for dpkg-shlibdeps. */
export function parseDebianShlibs(text, identity) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 2 * 1024 * 1024
    || !packageName.test(identity?.package ?? '') || !version.test(identity?.package_version ?? '')
    || !['installed-dpkg', 'locked-cache'].includes(identity?.source_kind)
    || !/^[a-f0-9]{64}$/u.test(identity?.source_sha256 ?? '')) fail('linux.debian-metadata-invalid');
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#') || line.startsWith('udeb:')) continue;
    const match = /^([A-Za-z0-9_.+-]+)\s+([A-Za-z0-9_.+-]+)\s+(.+)$/u.exec(line);
    if (!match) fail('linux.debian-shlibs-invalid');
    const name = `${match[1]}.so.${match[2]}`;
    if (!soname.test(name)) fail('linux.debian-shlibs-invalid');
    const dep = /^([a-z0-9][a-z0-9+.-]*)(?: \(>= ([0-9][A-Za-z0-9.+:~\-]*)\))?$/u.exec(match[3]);
    // Keep unsupported dependency grammar visible; never silently treat it as
    // an unversioned package or invent a minimum from an ABI namespace marker.
    if (!dep || dep[1] !== identity.package || dep[2] && !version.test(dep[2])) {
      rows.push({soname: name, unsupported: true}); continue;
    }
    rows.push({soname: name, package: dep[1], minimum: dep[2] ?? identity.package_version,
      floor_method: dep[2] ? 'provider-shlibs' : 'conservative-observed-package-version',
      metadata: {...identity, shlibs_sha256: hash(text)}});
  }
  return rows;
}

function compareDebianVersions(left, right) {
  if (!version.test(left) || !version.test(right)) fail('linux.debian-version-invalid');
  const out = command('dpkg', ['--compare-versions', left, 'ge', right]);
  if (![0, 1].includes(out.status)) fail('linux.debian-version-comparison-failed');
  return out.status === 0;
}

export function resolveDebianLibraryDependencies(required, rows, {glibc_minimum, supplemental = []} = {}) {
  if (!Array.isArray(required) || required.length > 128 || new Set(required).size !== required.length
    || required.some(name => !soname.test(name)) || !version.test(glibc_minimum ?? '')
    || !Array.isArray(rows) || rows.length > 4096
    || !Array.isArray(supplemental) || supplemental.some(name => !packageName.test(name))) fail('linux.debian-selection-invalid');
  const resolved = [];
  for (const name of [...required].sort()) {
    const candidates = rows.filter(row => row.soname === name);
    if (!candidates.length) fail('linux.debian-soname-unresolved');
    if (candidates.some(row => row.unsupported)) fail('linux.debian-shlibs-unsupported');
    for (const row of candidates) if (!packageName.test(row.package ?? '') || !version.test(row.minimum ?? ''))
      fail('linux.debian-metadata-invalid');
    if (new Set(candidates.map(row => `${row.package}:${row.minimum}`)).size !== 1) fail('linux.debian-soname-ambiguous');
    resolved.push(candidates[0]);
  }
  const floors = new Map([['libc6', glibc_minimum]]);
  for (const row of resolved) {
    const previous = floors.get(row.package);
    if (!previous || compareDebianVersions(row.minimum, previous)) floors.set(row.package, row.minimum);
  }
  const dependencies = [...floors].sort(([a], [b]) => a.localeCompare(b))
    .map(([name, minimum]) => `${name} (>= ${minimum})`);
  // Explicit dlopen/window-system support declarations remain separately
  // visible, not falsely labelled as discovered by ELF or qualified metadata.
  const explicit = [...new Set(supplemental)].filter(name => !floors.has(name)).sort();
  return {system_library_dependencies: resolved, debian_dependencies: [...dependencies, ...explicit],
    explicit_supplemental_dependencies: explicit,
    package_floor_scope: 'conservative-shlibs-and-observed-package-versions-not-symbol-minima'};
}

async function shaFile(path) {
  const hashState = createHash('sha256');
  for await (const chunk of createReadStream(path)) hashState.update(chunk);
  return hashState.digest('hex');
}

export async function inspectDebianLibraryMetadata(required, options = {}) {
  if (!Array.isArray(required) || required.length > 128 || required.some(name => !soname.test(name)))
    fail('linux.debian-selection-invalid');
  const repo = options.repository_root ?? resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
  const lockPath = join(repo, 'tools/toolchain/desktop-lock.json');
  const cache = options.cache_root ?? join(process.env.XDG_DATA_HOME || join(homedir(), '.local/share'),
    'cyberalchemy/toolchains/desktop-downloads');
  const info = options.info_root ?? '/var/lib/dpkg/info';
  const rows = [];
  const names = readdirSync(info).filter(name => name.endsWith(':amd64.shlibs')).sort();
  if (names.length > 2000) fail('linux.debian-metadata-limit');
  for (const filename of names) {
    const text = metadataFile(join(info, filename));
    // Avoid querying unrelated package identities. Only selected SONAMEs are
    // dependencies; the bounded catalog is read-only lookup, not runtime input.
    if (!required.some(name => text.includes(name.replace(/\.so\./u, ' ')))) continue;
    const packageId = filename.slice(0, -'.shlibs'.length);
    const fields = success('dpkg-query', ['-W', '-f=${Package}\n${Version}\n${Architecture}\n${Status}\n', packageId]).trim().split('\n');
    if (fields[2] !== 'amd64' || fields[3] !== 'install ok installed') fail('linux.debian-provider-not-installed');
    rows.push(...parseDebianShlibs(text, {package: fields[0], package_version: fields[1],
      source_kind: 'installed-dpkg', source_ref: `dpkg-info/${filename}`, source_sha256: hash(text)})
      .filter(row => required.includes(row.soname)));
  }
  const lockBytes = metadataFile(lockPath), lock = JSON.parse(lockBytes);
  if (!Array.isArray(lock.packages) || lock.packages.length > 512) fail('linux.debian-lock-invalid');
  for (const entry of lock.packages) {
    if (basename(entry.filename ?? '') !== entry.filename || !packageName.test(entry.package ?? '')
      || !version.test(entry.version ?? '') || !/^[a-f0-9]{64}$/u.test(entry.sha256 ?? '')) fail('linux.debian-lock-invalid');
    const path = join(cache, entry.filename), stat = lstatSync(path);
    if (!stat.isFile() || stat.size !== entry.size || stat.size > 256 * 1024 * 1024
      || await shaFile(path) !== entry.sha256) fail('linux.debian-cache-identity-mismatch');
    const out = command('dpkg-deb', ['--info', path, 'shlibs']);
    if (out.status === 2 && out.stderr.includes("contains no control component 'shlibs'")) continue;
    if (out.status !== 0) fail('linux.debian-cache-metadata-invalid');
    const selectedRows = parseDebianShlibs(out.stdout, {package: entry.package, package_version: entry.version,
      source_kind: 'locked-cache', source_ref: `desktop-downloads/${entry.filename}`,
      source_sha256: entry.sha256, lock_sha256: hash(lockBytes)})
      .filter(row => required.includes(row.soname));
    if (!selectedRows.length) continue;
    const fields = success('dpkg-deb', ['--field', path, 'Package', 'Version', 'Architecture']);
    if (!fields.includes(`Package: ${entry.package}\n`) || !fields.includes(`Version: ${entry.version}\n`)
      || !fields.includes('Architecture: amd64\n')) fail('linux.debian-cache-package-mismatch');
    rows.push(...selectedRows);
  }
  return rows;
}
