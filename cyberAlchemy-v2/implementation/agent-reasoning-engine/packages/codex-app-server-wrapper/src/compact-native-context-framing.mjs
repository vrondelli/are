import {deepFreeze} from '../../context-basis-runtime/src/canonical.mjs';
import {contextTextCanonicalJson as canonical, contextTextDigest as digest} from '../../context-basis-runtime/src/short-text-symbols.mjs';

export const COMPACT_NATIVE_CONTEXT_SCHEMA = 'are.native-context-manifest/v3';
export const COMPACT_NATIVE_MANIFEST_KEY = 'are.f';
export const COMPACT_NATIVE_DATA_PREFIX = 'are.p.';
const CHUNK_BYTES = 3000, MAX_CHUNKS = 128, SOURCE_BYTES = 262144, TOTAL_BYTES = 524288;
const SOURCES = new Set(['cyberalchemy.are.cache-affinity', 'cyberalchemy.are.context-basis',
  'cyberalchemy.are.context-delivery', 'cyberalchemy.request-context', 'cyberalchemy.are.objective',
  'cyberalchemy.are.request-intent', 'cyberalchemy.are.objective-frontier', 'cyberalchemy.are.continuation']);
const invalid = () => {throw new TypeError('model-entry.compact-native-framing-invalid');};
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = (value, names) => record(value) && canonical(Object.keys(value).sort()) === canonical([...names].sort());
const reserved = key => key === COMPACT_NATIVE_MANIFEST_KEY || key.startsWith(COMPACT_NATIVE_DATA_PREFIX)
  || key === 'cyberalchemy.are.context-manifest' || key.startsWith('cyberalchemy.are.context-chunk.')
  || key.startsWith('cyberalchemy.are.context-data.');
const bytes = value => Buffer.byteLength(value, 'utf8');

// This framing owner allows the existing 256KiB source bound, not the text
// codec's smaller per-string limit. Bound descriptors before reads/hash/cloning.
function validateJson(value) {
  let nodes = 0, total = 0;
  const ancestors = new Set();
  const charge = text => {if (bytes(text) > SOURCE_BYTES || (total += bytes(text)) > TOTAL_BYTES) invalid();};
  const visit = (item, depth) => {
    if (++nodes > 32768 || depth > 32) invalid();
    if (typeof item === 'string') {charge(item); return;}
    if (item === null || typeof item === 'boolean') return;
    if (typeof item === 'number') {if (!Number.isFinite(item) || Object.is(item, -0)) invalid(); return;}
    if (!item || typeof item !== 'object' || ancestors.has(item)) invalid();
    const array = Array.isArray(item), prototype = Object.getPrototypeOf(item);
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) invalid();
    if (Object.getOwnPropertySymbols(item).length) invalid();
    const descriptors = Object.getOwnPropertyDescriptors(item), names = Object.keys(descriptors);
    if (array && (names.length !== item.length + 1 || names.some(key => key !== 'length'
      && (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= item.length)))) invalid();
    ancestors.add(item);
    for (const name of names) {
      if (array && name === 'length') continue;
      const descriptor = descriptors[name];
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) invalid();
      charge(name); visit(descriptor.value, depth + 1);
    }
    ancestors.delete(item);
  };
  visit(value, 0);
}
function application(entry) {
  if (!keys(entry, ['kind', 'value']) || entry.kind !== 'application' || typeof entry.value !== 'string') invalid();
  return entry;
}
function clone(message) {validateJson(message); return JSON.parse(canonical(message));}

export function projectCompactNativeContextMessage(message) {
  const source = clone(message), context = source.params?.additionalContext;
  if (!record(context)) invalid();
  const rows = [], sources = []; let sequence = 0;
  for (const [key, entry] of Object.entries(context)) {
    if (reserved(key)) invalid();
    application(entry);
    if (bytes(entry.value) <= CHUNK_BYTES) {rows.push([key, entry]); continue;}
    if (!SOURCES.has(key) || bytes(entry.value) > SOURCE_BYTES) invalid();
    const chunks = []; let text = '', size = 0;
    for (const character of entry.value) {
      const cost = bytes(character);
      if (size + cost > CHUNK_BYTES) {chunks.push(text); text = ''; size = 0;}
      text += character; size += cost;
    }
    if (text) chunks.push(text);
    if (sequence + chunks.length > MAX_CHUNKS) invalid();
    for (const value of chunks) rows.push([COMPACT_NATIVE_DATA_PREFIX + sequence++, {kind: 'application', value}]);
    sources.push([key, digest(entry.value), chunks.length]);
  }
  const value = canonical({schema_version: COMPACT_NATIVE_CONTEXT_SCHEMA, sources});
  if (bytes(value) > CHUNK_BYTES) invalid();
  rows.push([COMPACT_NATIVE_MANIFEST_KEY, {kind: 'application', value}]);
  const projected = {...source, params: {...source.params, additionalContext: Object.fromEntries(rows)}};
  if (canonical(restoreCompactNativeContextMessage(projected)) !== canonical(source)) invalid();
  return deepFreeze(projected);
}

export function restoreCompactNativeContextMessage(message) {
  const source = clone(message), context = source.params?.additionalContext;
  if (!record(context) || Object.keys(context).length > MAX_CHUNKS + SOURCES.size + 1) invalid();
  const entry = application(context[COMPACT_NATIVE_MANIFEST_KEY]);
  if (bytes(entry.value) > CHUNK_BYTES) invalid();
  let manifest; try {manifest = JSON.parse(entry.value);} catch {return invalid();}
  validateJson(manifest);
  if (!keys(manifest, ['schema_version', 'sources']) || manifest.schema_version !== COMPACT_NATIVE_CONTEXT_SCHEMA
    || canonical(manifest) !== entry.value || !Array.isArray(manifest.sources) || manifest.sources.length > SOURCES.size) invalid();
  const rows = [], sourceKeys = new Set(), used = new Set();
  let sequence = 0, total = bytes(COMPACT_NATIVE_MANIFEST_KEY) + bytes(entry.value);
  for (const row of manifest.sources) {
    if (!Array.isArray(row) || row.length !== 3) invalid();
    const [key, expectedDigest, count] = row;
    if (!SOURCES.has(key) || sourceKeys.has(key) || Object.hasOwn(context, key)
      || typeof expectedDigest !== 'string' || !/^[a-f0-9]{64}$/.test(expectedDigest)
      || !Number.isSafeInteger(count) || count < 2 || sequence + count > MAX_CHUNKS) invalid();
    sourceKeys.add(key);
    const parts = []; let length = 0;
    for (let index = 0; index < count; index++) {
      const name = COMPACT_NATIVE_DATA_PREFIX + sequence++, chunk = application(context[name]);
      const size = bytes(chunk.value);
      if (!size || size > CHUNK_BYTES || (length += size) > SOURCE_BYTES
        || (total += size + bytes(name)) > TOTAL_BYTES) invalid();
      parts.push(chunk.value); used.add(name);
    }
    const value = parts.join('');
    if (length <= CHUNK_BYTES || digest(value) !== expectedDigest) invalid();
    rows.push([key, {kind: 'application', value}]);
  }
  for (const [key, item] of Object.entries(context)) {
    if (key === COMPACT_NATIVE_MANIFEST_KEY || used.has(key)) continue;
    if (reserved(key) || sourceKeys.has(key)) invalid();
    application(item);
    if (bytes(item.value) > CHUNK_BYTES || (total += bytes(key) + bytes(item.value)) > TOTAL_BYTES) invalid();
    rows.push([key, item]);
  }
  const restored = {...source, params: {...source.params, additionalContext: Object.fromEntries(rows)}};
  validateJson(restored);
  return deepFreeze(restored);
}

// Open Questions: this explicitly selected pure frame is not a receipt, writer
// permit, provider-consumption proof or native admission. Consumer joins own those.
