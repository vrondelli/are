import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync} from 'node:fs';
import {isAbsolute, posix, relative, resolve, sep} from 'node:path';

const PREFIX = 'cyberAlchemy-v2/implementation/agent-reasoning-engine/';
const ENTRY = 'packages/codex-app-server-wrapper/bin/are-provider-history.mjs';
const BUILTINS = new Set(['node:crypto', 'node:fs', 'node:path', 'node:net', 'node:perf_hooks', 'node:child_process']);
const hash = value => createHash('sha256').update(value).digest('hex');
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const fail = () => {throw Error('history.package-unverified');};
const closed = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value))
  && Reflect.ownKeys(value).length === keys.length && keys.every(key => {
    const d = Object.getOwnPropertyDescriptor(value, key); return d?.enumerable && Object.hasOwn(d, 'value');
  });
function data(value) {
  let count = 0, strings = 0; const active = new Set();
  const visit = (v, depth = 0) => {
    if (++count > 50000 || depth > 24) fail();
    if (typeof v === 'string') {if ((strings += Buffer.byteLength(v)) > 2097152) fail(); return;}
    if (v === null || typeof v === 'boolean' || typeof v === 'number' && Number.isFinite(v) && !Object.is(v, -0)) return;
    if (!v || typeof v !== 'object' || active.has(v) || Object.getOwnPropertySymbols(v).length
      || ![Object.prototype, Array.prototype, null].includes(Object.getPrototypeOf(v))) fail();
    if (Array.isArray(v) && (Object.keys(v).length !== v.length
      || Object.keys(v).some(k => !/^(0|[1-9][0-9]*)$/.test(k) || Number(k) >= v.length))) fail();
    active.add(v);
    for (const [key, d] of Object.entries(Object.getOwnPropertyDescriptors(v))) {
      if (Array.isArray(v) && key === 'length') continue;
      if (!d.enumerable || !Object.hasOwn(d, 'value')) fail();
      if ((strings += Buffer.byteLength(key)) > 2097152) fail(); visit(d.value, depth + 1);
    }
    active.delete(v);
  };
  visit(value); if (Buffer.byteLength(JSON.stringify(value)) > 2097152) fail();
}
function freeze(value) {if (value && typeof value === 'object') {for (const v of Object.values(value)) freeze(v); Object.freeze(value);} return value;}
function capture(path, maximum, digestOnly = false) {
  let fd;
  try {
    if (typeof path !== 'string' || path.length > 4096 || !isAbsolute(path) || resolve(path) !== path
      || path.includes('\0') || realpathSync(path) !== path) fail();
    const before = lstatSync(path);
    if (!before.isFile() || before.nlink !== 1 || before.size < 1 || before.size > maximum) fail();
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
    const same = s => s.isFile() && s.dev === before.dev && s.ino === before.ino && s.nlink === 1
      && s.size === before.size && s.mtimeMs === before.mtimeMs && s.ctimeMs === before.ctimeMs;
    if (!same(fstatSync(fd))) fail();
    const bytes = Buffer.alloc(digestOnly ? 65536 : before.size + 1), digest = createHash('sha256'); let count = 0;
    while (true) {
      const n = readSync(fd, bytes, digestOnly ? 0 : count, digestOnly ? bytes.length : bytes.length - count, null);
      if (!n) break; digest.update(bytes.subarray(digestOnly ? 0 : count, digestOnly ? n : count + n)); count += n;
      if (count > before.size) fail();
    }
    if (count !== before.size || !same(fstatSync(fd)) || !same(lstatSync(path)) || realpathSync(path) !== path) fail();
    return {bytes: digestOnly ? null : bytes.subarray(0, count), sha256: digest.digest('hex'), byte_count: count};
  } catch {fail();} finally {if (fd !== undefined) closeSync(fd);}
}
const PARSER = `import{readFileSync}from'node:fs';import{SourceTextModule}from'node:vm';
try{const rows=JSON.parse(readFileSync(0,'utf8'));process.stdout.write(JSON.stringify(rows.map(source=>new SourceTextModule(source).moduleRequests.map(row=>row.specifier))));}catch{process.exitCode=2;}`;

// Explicit packager preparation, not staging, writing, native launch or promotion.
// Both source closure and interpreter pins must be independently retained inputs.
export function prepareProviderHistoryReaderPackage(input) {
  try {
    if (!closed(input, ['root', 'closure', 'source_closure_digest', 'node_path', 'node_sha256', 'node_version'])) fail();
    data(input);
    if (![input.source_closure_digest, input.node_sha256].every(hex)
      || typeof input.node_version !== 'string' || !/^v\d+\.\d+\.\d+$/.test(input.node_version)) fail();
    const closure = input.closure;
    if (!closed(closure, ['schema_version', 'product_id', 'product_version', 'selection', 'mode', 'install_contracts',
      'files', 'authority_effect', 'closure_digest']) || closure.schema_version !== 'are.product-source-closure/v2'
      || closure.authority_effect !== 'none' || closure.closure_digest !== input.source_closure_digest
      || !Array.isArray(closure.files) || !closure.files.length || closure.files.length > 4000) fail();
    const {closure_digest, ...material} = closure;
    if (hash(JSON.stringify(material)) !== closure_digest) fail();
    if (typeof input.root !== 'string' || !isAbsolute(input.root) || resolve(input.root) !== input.root
      || realpathSync(input.root) !== input.root || !lstatSync(input.root).isDirectory()) fail();
    const rows = new Map();
    for (const row of closure.files) {
      if (typeof row.path !== 'string' || rows.has(row.path) || !Number.isSafeInteger(row.bytes)
        || row.bytes < 0 || !hex(row.sha256)) fail(); rows.set(row.path, row);
    }
    const selectedFile = key => {
      const pin = rows.get(PREFIX + key), path = resolve(input.root, key);
      if (!pin || pin.kind !== undefined || relative(input.root, path).split(sep).join('/') !== key) fail();
      const file = capture(path, 1048576);
      if (file.sha256 !== pin.sha256 || file.byte_count !== pin.bytes) fail(); return file;
    };
    const executable = capture(input.node_path, 268435456, true);
    if (executable.sha256 !== input.node_sha256) fail();
    const are = selectedFile('bin/are.mjs'), sources = [], seen = new Set(); let total = 0, pending = [ENTRY];
    while (pending.length) {
      const batch = [...new Set(pending)].filter(key => !seen.has(key)); pending = [];
      if (!batch.length) break;
      const texts = batch.map(key => {
        if (!/^packages\/[A-Za-z0-9_./-]+\.mjs$/.test(key) || posix.normalize(key) !== key
          || seen.size >= 128) fail(); seen.add(key);
        const file = selectedFile(key); if ((total += file.byte_count) > 8388608) fail();
        sources.push({path: key, sha256: file.sha256, byte_count: file.byte_count});
        return new TextDecoder('utf-8', {fatal: true}).decode(file.bytes);
      });
      const parsed = spawnSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', '--input-type=module', '--eval', PARSER],
        {input: JSON.stringify(texts), encoding: 'utf8', env: {}, timeout: 5000, maxBuffer: 131072, windowsHide: true});
      if (parsed.error || parsed.status !== 0) fail(); const requests = JSON.parse(parsed.stdout);
      if (!Array.isArray(requests) || requests.length !== batch.length) fail();
      for (let i = 0; i < batch.length; i++) for (const specifier of requests[i]) {
        if (BUILTINS.has(specifier)) continue;
        if (typeof specifier !== 'string' || !specifier.startsWith('.') || /[?#\\]/.test(specifier)) fail();
        pending.push(posix.normalize(posix.join(posix.dirname(batch[i]), specifier)));
      }
    }
    const selection = {schema_version: 'are.provider-history-reader-selection/v1', entry: ENTRY,
      node_version: input.node_version, node_sha256: executable.sha256,
      sources: sources.sort((a, b) => a.path.localeCompare(b.path)), qualification: 'unqualified', authority_effect: 'none'};
    const bytes = JSON.stringify(selection); if (Buffer.byteLength(bytes) > 131072) fail();
    const packaged = {schema_version: 'are.companion-provider-history-package/v1', source_closure_digest: closure_digest,
      node_version: input.node_version, node_sha256: executable.sha256, are_entry_sha256: are.sha256,
      selection, selection_digest: hash(bytes), selection_bytes: Buffer.byteLength(bytes),
      qualification: 'unqualified', authority_effect: 'none'};
    return freeze({...packaged, package_digest: hash(JSON.stringify(packaged))});
  } catch {fail();}
}

// Opt-in builder inputs. Absence is not a default reader selection.
export function verifyProviderHistoryReaderPackage(packaged, expectedDigest) {
  try {
    if (!hex(expectedDigest)) fail(); data(packaged);
    if (!closed(packaged, ['schema_version', 'source_closure_digest', 'node_version', 'node_sha256',
      'are_entry_sha256', 'selection', 'selection_digest', 'selection_bytes', 'qualification', 'authority_effect', 'package_digest'])) fail();
    const {package_digest, ...material} = packaged, s = material.selection;
    if (expectedDigest !== package_digest || hash(JSON.stringify(material)) !== package_digest
      || material.schema_version !== 'are.companion-provider-history-package/v1'
      || material.qualification !== 'unqualified' || material.authority_effect !== 'none'
      || ![material.source_closure_digest, material.node_sha256, material.are_entry_sha256].every(hex)
      || !closed(s, ['schema_version', 'entry', 'node_version', 'node_sha256', 'sources', 'qualification', 'authority_effect'])
      || s.schema_version !== 'are.provider-history-reader-selection/v1' || s.entry !== ENTRY
      || s.node_version !== material.node_version || !/^v\d+\.\d+\.\d+$/.test(s.node_version)
      || s.node_sha256 !== material.node_sha256 || s.qualification !== 'unqualified' || s.authority_effect !== 'none'
      || !Array.isArray(s.sources) || !s.sources.length || s.sources.length > 128
      || material.selection_digest !== hash(JSON.stringify(s))
      || material.selection_bytes !== Buffer.byteLength(JSON.stringify(s)) || material.selection_bytes > 131072) fail();
    const paths = new Set(); let total = 0;
    for (const row of s.sources) {
      if (!closed(row, ['path', 'sha256', 'byte_count']) || typeof row.path !== 'string'
        || !/^packages\/[A-Za-z0-9_./-]+\.mjs$/.test(row.path) || posix.normalize(row.path) !== row.path
        || paths.has(row.path) || !hex(row.sha256) || !Number.isSafeInteger(row.byte_count)
        || row.byte_count < 1 || row.byte_count > 1048576 || (total += row.byte_count) > 8388608) fail(); paths.add(row.path);
    }
    if (!paths.has(ENTRY)) fail(); return true;
  } catch {fail();}
}

export function providerHistoryReaderBuildExpectation(env = process.env) {
  const source = env.ARE_COMPANION_HISTORY_READER_SOURCE_CLOSURE_SHA256;
  const node = env.ARE_COMPANION_HISTORY_READER_NODE_SHA256;
  if (source === undefined && node === undefined) return null;
  if (!hex(source) || !hex(node)) fail();
  return Object.freeze({source_closure_digest: source, node_sha256: node, node_version: process.version});
}

// Open Questions: caller pins are integrity evidence, not signed/authenticated
// package approval. Version is packager-declared until the actual reader checks
// it. Windows runtime/private-file support and installed acceptance remain open.
