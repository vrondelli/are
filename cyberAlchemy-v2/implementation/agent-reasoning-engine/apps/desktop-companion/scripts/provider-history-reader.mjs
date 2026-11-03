// Embedded by the native bridge, not loaded from a renderer-selected script.
import {createHash} from 'node:crypto';
import {closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync} from 'node:fs';
import {dirname, isAbsolute, relative, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {SourceTextModule, SyntheticModule} from 'node:vm';

const ENTRY = 'packages/codex-app-server-wrapper/bin/are-provider-history.mjs';
const BUILTINS = new Set(['node:crypto', 'node:fs', 'node:path', 'node:net', 'node:perf_hooks', 'node:child_process']);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const fail = () => {throw Error('history.reader-unverified');};
const same = (a, b) => a.dev === b.dev && a.ino === b.ino && a.size === b.size
  && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
const closed = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value))
  && Reflect.ownKeys(value).length === keys.length && keys.every(key => {
    const d = Object.getOwnPropertyDescriptor(value, key); return d?.enumerable && Object.hasOwn(d, 'value');
  });
function absolute(value) {
  if (typeof value !== 'string' || value.length > 4096 || !isAbsolute(value)
    || resolve(value) !== value || value.includes('\0') || realpathSync(value) !== value) fail();
  return value;
}
export function captureHistoryReaderFile(value, maximum, privateFile = false, digestOnly = false) {
  let fd;
  try {
    const path = absolute(value), before = lstatSync(path), parent = lstatSync(dirname(path));
    const owned = s => s.uid === process.getuid() && (s.mode & 0o077) === 0;
    if (!before.isFile() || before.nlink !== 1 || before.size < 1 || before.size > maximum
      || !parent.isDirectory() || (privateFile && (!owned(before) || !owned(parent)))) fail();
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const initial = fstatSync(fd); if (!same(initial, before) || !initial.isFile()) fail();
    const buffer = Buffer.alloc(digestOnly ? 65536 : initial.size + 1), hash = createHash('sha256');
    let count = 0;
    while (true) {
      const n = readSync(fd, buffer, digestOnly ? 0 : count, digestOnly ? buffer.length : buffer.length - count, null);
      if (!n) break;
      hash.update(buffer.subarray(digestOnly ? 0 : count, digestOnly ? n : count + n)); count += n;
      if (count > initial.size) fail();
    }
    if (count !== initial.size || !same(fstatSync(fd), initial) || !same(lstatSync(path), initial)
      || realpathSync(path) !== path || !same(lstatSync(dirname(path)), parent)) fail();
    return {bytes: digestOnly ? undefined : buffer.subarray(0, count), sha256: hash.digest('hex'), byte_count: count};
  } catch {fail();} finally {if (fd !== undefined) closeSync(fd);}
}

// Pins are supplied by a trusted owning launcher; they are not authentication,
// package signatures or an automatic "accept current bytes" selection.
export function captureProviderHistoryReader(input) {
  try {
    if (process.platform !== 'linux' || typeof SourceTextModule !== 'function'
      || !closed(input, ['root', 'selection_path', 'selection_sha256']) || !hex(input.selection_sha256)) fail();
    const root = absolute(input.root); if (!lstatSync(root).isDirectory()) fail();
    const captured = captureHistoryReaderFile(input.selection_path, 131072, true);
    if (captured.sha256 !== input.selection_sha256) fail();
    const selection = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(captured.bytes));
    if (!closed(selection, ['schema_version', 'entry', 'node_version', 'node_sha256', 'sources', 'qualification', 'authority_effect'])
      || selection.schema_version !== 'are.provider-history-reader-selection/v1' || selection.entry !== ENTRY
      || selection.node_version !== process.version || !hex(selection.node_sha256)
      || selection.qualification !== 'unqualified' || selection.authority_effect !== 'none'
      || !Array.isArray(selection.sources) || selection.sources.length < 1 || selection.sources.length > 128) fail();
    if (captureHistoryReaderFile(realpathSync(process.execPath), 268435456, false, true).sha256 !== selection.node_sha256) fail();
    const modules = new Map(), requests = new Map(); let total = 0;
    for (const row of selection.sources) {
      if (!closed(row, ['path', 'sha256', 'byte_count']) || typeof row.path !== 'string'
        || !row.path.startsWith('packages/') || row.path.includes('\\') || !row.path.endsWith('.mjs')
        || !hex(row.sha256) || !Number.isSafeInteger(row.byte_count) || row.byte_count < 1 || row.byte_count > 1048576) fail();
      const path = resolve(root, row.path);
      if (relative(root, path) !== row.path || modules.has(row.path)) fail();
      const file = captureHistoryReaderFile(path, 1048576);
      if (file.sha256 !== row.sha256 || file.byte_count !== row.byte_count || (total += file.byte_count) > 8388608) fail();
      const source = new TextDecoder('utf-8', {fatal: true}).decode(file.bytes);
      const module = new SourceTextModule(source, {identifier: pathToFileURL(path).href,
        initializeImportMeta(meta) {meta.url = pathToFileURL(path).href;},
        importModuleDynamically() {fail();}});
      modules.set(row.path, module);
      requests.set(row.path, module.moduleRequests.map(request => request.specifier));
    }
    const resolveRequest = (specifier, key) => {
      if (BUILTINS.has(specifier)) return specifier;
      if (!specifier.startsWith('.') || specifier.includes('?') || specifier.includes('#') || specifier.includes('\\')) fail();
      const path = resolve(dirname(resolve(root, key)), specifier), result = relative(root, path);
      if (!modules.has(result)) fail(); return result;
    };
    const seen = new Set(), pending = [ENTRY];
    while (pending.length) {
      const key = pending.pop(); if (seen.has(key)) continue;
      if (!modules.has(key)) fail(); seen.add(key);
      for (const specifier of requests.get(key)) {const next = resolveRequest(specifier, key); if (!BUILTINS.has(next)) pending.push(next);}
    }
    if (seen.size !== modules.size) fail(); // No missing or unrelated source pins.
    return {selection_digest: captured.sha256, source_count: seen.size, source_bytes: total,
      node_sha256: selection.node_sha256, node_version: selection.node_version,
      async evaluate(configuration_path, configuration_digest) {
        if (!hex(configuration_digest)) fail(); absolute(configuration_path);
        const builtins = new Map();
        for (const name of BUILTINS) {
          const namespace = await import(name), keys = Object.keys(namespace);
          builtins.set(name, new SyntheticModule(keys, function () {
            for (const key of keys) this.setExport(key, namespace[key]);
          }, {identifier: name}));
        }
        const entry = modules.get(ENTRY);
        await entry.link((specifier, referring) => {
          const key = relative(root, fileURLToPath(referring.identifier));
          const target = resolveRequest(specifier, key); return builtins.get(target) || modules.get(target);
        });
        // Evaluate the captured bytes, never import their mutable filesystem paths.
        const originalArgv = process.argv;
        process.argv = [process.execPath, resolve(root, ENTRY), '--config', configuration_path, '--config-sha256', configuration_digest];
        try {await entry.evaluate();} finally {process.argv = originalArgv;}
      }};
  } catch {fail();}
}

// Native appends this call to its exact embedded source, with five closed pairs.
export async function runProviderHistoryReader(args) {
  try {
    if (args.length !== 10 || args[0] !== '--root' || args[2] !== '--selection'
      || args[4] !== '--selection-sha256' || args[6] !== '--config' || args[8] !== '--config-sha256') fail();
    const reader = captureProviderHistoryReader({root: args[1], selection_path: args[3], selection_sha256: args[5]});
    await reader.evaluate(args[7], args[9]);
  } catch {process.stderr.write('history.reader-unverified\n'); process.exitCode = 2;}
}

// Open Questions: Linux source/offline only. Interpreter startup precedes its
// own file check; no signed interpreter/OS boundary, dynamic edges, native build,
// Windows ACL or installed acceptance is inferred. Full roadmap remains open.
