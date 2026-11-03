// Diagnostic-only: trusted, independently hash-bound native artifacts. Never
// invokes their application entry point or starts a display/session/provider.
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream, existsSync, lstatSync, readFileSync, realpathSync} from 'node:fs';
import {isAbsolute, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const fail = code => {throw Object.assign(new Error(code), {code});};
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validSoname = name => typeof name === 'string' && /^[A-Za-z0-9_.+-]{1,128}$/u.test(name);
const validPath = path => typeof path === 'string' && isAbsolute(path) && path.length <= 4096 && !/[\r\n\0:]/u.test(path);
export const NATIVE_WINDOW_LIBRARIES = Object.freeze([
  {soname: 'libX11.so.6', backend: 'x11', symbols: ['XOpenDisplay', 'XCloseDisplay']},
  {soname: 'libX11-xcb.so.1', backend: 'x11', symbols: ['XGetXCBConnection', 'XSetEventQueueOwner']},
  {soname: 'libxkbcommon.so.0', backend: 'both', symbols: ['xkb_context_new', 'xkb_keymap_new_from_names', 'xkb_state_new']},
  {soname: 'libxkbcommon-x11.so.0', backend: 'x11', symbols: ['xkb_x11_setup_xkb_extension',
    'xkb_x11_get_core_keyboard_device_id', 'xkb_x11_keymap_new_from_device', 'xkb_x11_state_new_from_device']},
  {soname: 'libwayland-client.so.0', backend: 'wayland', symbols: ['wl_display_connect', 'wl_display_disconnect', 'wl_proxy_marshal_flags']},
]);

function environment() {
  const env = {...process.env, LC_ALL: 'C', LANG: 'C'};
  for (const key of Object.keys(env)) if (key.startsWith('LD_')) delete env[key];
  return env;
}
function run(program, args, maxBuffer = 2 * 1024 * 1024, deadline = Infinity) {
  if (Date.now() >= deadline) fail('linux.native-diagnostic-deadline');
  const result = spawnSync(program, args, {encoding: 'utf8', env: environment(),
    timeout: Math.max(1, Math.min(10_000, deadline - Date.now())), maxBuffer});
  if (result.error || result.signal) fail('linux.native-diagnostic-tool-unavailable');
  return result;
}
async function identity(path, deadline = Infinity) {
  const canonical = realpathSync(path), stat = lstatSync(canonical);
  if (!stat.isFile() || stat.size > 256 * 1024 * 1024) fail('linux.native-file-invalid');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(canonical)) {
    if (Date.now() >= deadline) fail('linux.native-diagnostic-deadline'); hash.update(chunk);
  }
  return {path: canonical, bytes: stat.size, sha256: hash.digest('hex')};
}

export function parseNativeLoaderList(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 2 * 1024 * 1024) fail('linux.native-loader-output-limit');
  const providers = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim(); if (!line) continue;
    if (/^linux-vdso\.so\.\d+ \(0x[a-f0-9]+\)$/u.test(line)) continue;
    if (line.includes('=> not found')) fail('linux.native-provider-missing');
    const linked = /^(\S+) => (.+) \(0x[a-f0-9]+\)$/u.exec(line);
    const interpreter = /^(\/[^\r\n]+) \(0x[a-f0-9]+\)$/u.exec(line);
    if (linked && validSoname(linked[1]) && validPath(linked[2])) providers.push({soname: linked[1], path: linked[2]});
    else if (linked && /^\/(?:usr\/)?lib(?:64|\/x86_64-linux-gnu)\/ld-linux-x86-64\.so\.2$/u.test(linked[1])
      && validPath(linked[2])) providers.push({soname: 'ld-linux-x86-64.so.2', path: linked[2]});
    else if (!linked && interpreter && validPath(interpreter[1])) providers.push({soname: 'ld-linux-x86-64.so.2', path: interpreter[1]});
    else fail('linux.native-loader-output-invalid');
    if (providers.length > 256) fail('linux.native-provider-limit');
  }
  if (!providers.length || new Set(providers.map(row => row.soname)).size !== providers.length) fail('linux.native-loader-output-invalid');
  return providers;
}

export function parseDynamicSymbols(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 8 * 1024 * 1024) fail('linux.native-symbol-output-limit');
  const defined = [], required = []; let weak = 0, declared = null, read = 0;
  for (const line of text.split('\n')) {
    const header = /^Symbol table '\.dynsym' contains (\d+) entries:/u.exec(line);
    if (header) {if (declared !== null) fail('linux.native-symbol-table-invalid'); declared = Number(header[1]);}
    const row = /^\s*\d+:\s+[a-f0-9]+\s+(?:\d+|0x[a-f0-9]+)\s+\S+\s+(\S+)\s+(\S+)\s+(\S+)(?:\s+(.+))?$/u.exec(line.trimEnd());
    if (!row) continue; read++;
    if (!['GLOBAL', 'WEAK', 'UNIQUE'].includes(row[1]) || !['DEFAULT', 'PROTECTED'].includes(row[2])) continue;
    const name = (row[4] ?? '').replace(/ \(\d+\)$/u, '');
    if (!name || name.length > 4096 || /[\s\0]/u.test(name)) fail('linux.native-symbol-name-invalid');
    if (row[3] === 'UND') {if (row[1] === 'WEAK') weak++; else required.push(name.replace('@@', '@'));}
    else {
      defined.push(name.replace('@@', '@'));
      if (!name.includes('@') || name.includes('@@')) defined.push(name.split('@')[0]);
    }
  }
  if (declared === null || declared > 200_000 || read !== declared) fail('linux.native-symbol-table-invalid');
  return {defined: [...new Set(defined)], required: [...new Set(required)], weak_undefined: weak};
}

export function assessDynamicSymbolPresence(tables) {
  const available = new Set(tables.flatMap(row => row.symbols.defined));
  let checked = 0, weak = 0; const missing = [];
  for (const table of tables) {
    weak += table.symbols.weak_undefined;
    for (const symbol of table.symbols.required) {checked++; if (!available.has(symbol)) missing.push({path: table.path, symbol});}
  }
  return {strong_symbols_checked: checked, weak_undefined_not_required: weak, missing_symbols: missing,
    symbol_scope: 'dynamic-export-presence-not-relocation-IFUNC-or-ABI-behavior'};
}

export async function inspectLinuxNativeLoadability({executables, library_paths = [], window_libraries = NATIVE_WINDOW_LIBRARIES} = {}) {
  const deadline = Date.now() + 60_000;
  const invoke = (program, args, maxBuffer) => run(program, args, maxBuffer, deadline);
  const identify = path => identity(path, deadline);
  if (process.platform !== 'linux' || process.arch !== 'x64') fail('linux.native-host-required');
  if (!Array.isArray(executables) || !executables.length || executables.length > 16
    || !Array.isArray(library_paths) || library_paths.length > 16 || library_paths.some(path => !validPath(path))
    || !Array.isArray(window_libraries) || window_libraries.length > 32
    || window_libraries.some(row => !validSoname(row.soname) || !Array.isArray(row.symbols) || row.symbols.length > 1024))
    fail('linux.native-selection-invalid');
  // Never inherit build overlay, preload or audit state implicitly.
  if (existsSync('/etc/ld.so.preload') && readFileSync('/etc/ld.so.preload', 'utf8').trim()) fail('linux.native-host-preload-refused');
  const paths = library_paths.map(path => realpathSync(path));
  for (const path of paths) if (!lstatSync(path).isDirectory()) fail('linux.native-library-path-invalid');
  const loader = await identify('/lib64/ld-linux-x86-64.so.2');
  const memo = new Map();
  const symbolsFor = async path => {
    const id = await identify(path);
    if (!memo.has(id.path)) {
      if (memo.size >= 256) fail('linux.native-provider-limit');
      const out = invoke('readelf', ['--dyn-syms', '--wide', id.path], 8 * 1024 * 1024);
      if (out.status !== 0) fail('linux.native-symbol-reader-failed');
      memo.set(id.path, {...id, symbols: parseDynamicSymbols(out.stdout)});
    }
    return memo.get(id.path);
  };
  const results = [];
  for (const selected of executables) {
    if (!validPath(selected.path) || !/^[a-f0-9]{64}$/u.test(selected.sha256 ?? '')) fail('linux.native-independent-identity-required');
    const id = await identify(selected.path);
    if (id.sha256 !== selected.sha256) fail('linux.native-artifact-identity-mismatch');
    const metadata = invoke('readelf', ['--dynamic', '--file-header', '--wide', id.path]);
    if (metadata.status !== 0 || !metadata.stdout.includes('Class:                             ELF64')
      || /\((?:AUDIT|DEPAUDIT|FILTER|AUXILIARY)\)/u.test(metadata.stdout)) fail('linux.native-loader-input-refused');
    const out = invoke(loader.path, ['--library-path', paths.join(':'), '--list', id.path]);
    if (out.status !== 0) {
      const absent = /error while loading shared libraries: ([A-Za-z0-9_.+-]+):/u.exec(out.stderr)?.[1];
      results.push({...id, status: 'loader-refused', missing_soname: absent ?? null, loader_exit: out.status}); continue;
    }
    const providers = [];
    for (const row of parseNativeLoaderList(out.stdout)) providers.push({soname: row.soname, ...await identify(row.path)});
    const tables = [await symbolsFor(id.path)];
    for (const provider of providers) tables.push(await symbolsFor(provider.path));
    const assessment = assessDynamicSymbolPresence(tables);
    results.push({...id, status: assessment.missing_symbols.length ? 'symbols-missing' : 'symbols-present', providers, ...assessment});
  }
  const cached = invoke('ldconfig', ['-p']); if (cached.status !== 0) fail('linux.native-provider-cache-unavailable');
  const window = [];
  for (const selected of window_libraries) {
    let path = paths.map(root => join(root, selected.soname)).find(path => existsSync(path));
    if (!path) for (const line of cached.stdout.split('\n')) {
      const match = /^\s*(\S+) \(libc6,x86-64[^)]*\) => (.+)$/u.exec(line);
      if (match?.[1] === selected.soname && validPath(match[2])) {path = match[2]; break;}
    }
    if (!path) {window.push({...selected, status: 'not-found'}); continue;}
    const table = await symbolsFor(path), available = new Set(table.symbols.defined);
    const absent = selected.symbols.filter(symbol => !available.has(symbol));
    window.push({...selected, ...await identify(path), status: absent.length ? 'symbols-missing' : 'symbols-present', missing_symbols: absent});
  }
  const material = {schema_version: 'are.companion-linux-native-loadability/v1', platform: 'linux', arch: 'x64',
    status: results.every(row => row.status === 'symbols-present') && window.every(row => row.status === 'symbols-present') ? 'pass' : 'incomplete',
    library_paths: paths, inherited_ld_environment: 'ignored', loader, executables: results, window_libraries: window,
    diagnostic_deadline_ms: 60_000, inspection_scope: 'load-time-transitive-and-selected-window-symbol-presence', application_entry: 'not-invoked',
    native_gui: 'not-launched', installed_acceptance: 'unproved', qualification: 'unqualified', authority_effect: 'none'};
  return {...material, material_digest: digest(material)};
}

// One bounded JSON stdin input. Expected hashes are independent caller evidence,
// not derived from an archive's self-asserted sidecar and not authentication.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) fail('linux.native-cli-arguments-invalid');
    const chunks = []; let bytes = 0;
    const timer = setTimeout(() => process.stdin.destroy(Object.assign(new Error('linux.native-cli-input-deadline'),
      {code: 'linux.native-cli-input-deadline'})), 10_000);
    try {
      for await (const chunk of process.stdin) {
        bytes += chunk.length; if (bytes > 65_536) fail('linux.native-cli-input-limit'); chunks.push(chunk);
      }
    } finally {clearTimeout(timer);}
    const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!request || typeof request !== 'object' || Array.isArray(request)
      || Object.keys(request).some(key => !['executables', 'library_paths', 'window_libraries'].includes(key))
      || !Array.isArray(request.executables)
      || request.executables.some(row => !row || typeof row !== 'object'
        || Object.keys(row).some(key => !['path', 'sha256'].includes(key)))) fail('linux.native-cli-request-invalid');
    const result = await inspectLinuxNativeLoadability(request);
    process.stdout.write(`${JSON.stringify(result)}\n`);
    if (result.status !== 'pass') process.exitCode = 3;
  } catch (error) {
    process.stdout.write(`${JSON.stringify({ok: false, reason: error.code ?? 'linux.native-cli-input-invalid', authority_effect: 'none'})}\n`);
    process.exitCode = 2;
  }
}
