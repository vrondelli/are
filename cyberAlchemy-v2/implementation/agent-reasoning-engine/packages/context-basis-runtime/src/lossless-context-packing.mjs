import {createHash} from 'node:crypto';
import {deepFreeze, fail, isRecord} from './canonical.mjs';

// Candidate pure owner projection. No admission or default selection changes.
export const LOSSLESS_CONTEXT_PACKING_SCHEMA = 'are.lossless-context-packing/v1';
export const LOSSLESS_SYMBOL_PACKING_SCHEMA = 'are.lossless-context-packing/v2';
export const LOSSLESS_COMPACT_PACKING_SCHEMA = 'are.lossless-context-packing/v3';
export const LOSSLESS_CONTEXT_PACKING_LIMITS = Object.freeze({
  packed_bytes: 32768, expanded_bytes: 524288, nodes: 32768, depth: 32,
  string_bytes: 65536, rows: 256, columns: 64, prefix_candidates: 64,
  prefixes: 32, sampled_strings: 1024, prefix_length: 512,
});
const L = LOSSLESS_CONTEXT_PACKING_LIMITS;
const TABLE = '@table', ARRAY = '@array';
// V2's negative integer tags avoid repeated quoted tag names on the JSON wire.
// Literal arrays beginning with these tags are escaped by their owning layer.
const KEYED = -1, HEX = -2, LITERAL = -3, MAX_KEYS = 512;
const STRING = -4, STRING_ARRAY = -5, STRING_TEXT = -6, MAX_SHARED_STRINGS = 1024;
const TEXT = -7;
const HASH_TEXT = -10, KEY_TEXT = -11;
// Build sorted objects with data properties: assignment to __proto__ would
// otherwise mutate the clone's prototype or silently lose a logical JSON key.
const canonicalJson = value => JSON.stringify((function visit(item) {
  if (Array.isArray(item)) return item.map(visit);
  return isRecord(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, visit(item[key])])) : item;
})(value));
const digestValue = value => createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
const bytes = value => Buffer.byteLength(canonicalJson(value), 'utf8');
const sorted = values => values.sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function reject(code) {throw new TypeError(code);}

// Validate before recursive canonicalization/hash/allocation. Accessors, cycles,
// non-JSON values and excessive expansion are never silently normalized.
function validate(value, limit = L.expanded_bytes) {
  let nodes = 0, strings = 0;
  const ancestors = new Set();
  const visit = (item, depth) => {
    if (++nodes > L.nodes || depth > L.depth) reject('context.packing-structure-limit');
    if (typeof item === 'string') {
      const size = Buffer.byteLength(item, 'utf8');
      if (size > L.string_bytes || (strings += size) > limit) reject('context.packing-string-limit');
      return;
    }
    if (item === null || typeof item === 'boolean') return;
    if (typeof item === 'number') {
      if (!Number.isFinite(item) || Object.is(item, -0)) reject('context.packing-json-required');
      return;
    }
    if (typeof item !== 'object' || ancestors.has(item)) reject('context.packing-json-required');
    if (!Array.isArray(item) && ![Object.prototype, null].includes(Object.getPrototypeOf(item))) reject('context.packing-json-required');
    const descriptors = Object.getOwnPropertyDescriptors(item);
    if (Object.getOwnPropertySymbols(item).length) reject('context.packing-json-required');
    if (Array.isArray(item) && (Object.getPrototypeOf(item) !== Array.prototype
      || Object.keys(item).length !== item.length
      || Object.keys(item).some(key => !/^(0|[1-9][0-9]*)$/.test(key)
        || Number(key) >= item.length))) reject('context.packing-json-required');
    ancestors.add(item);
    for (const key of Object.keys(descriptors)) {
      if (Array.isArray(item) && key === 'length') continue;
      const property = descriptors[key];
      if (!property.enumerable || !Object.hasOwn(property, 'value')) reject('context.packing-json-required');
      const keyBytes = Buffer.byteLength(key, 'utf8');
      if (keyBytes > L.string_bytes || (strings += keyBytes) > limit) reject('context.packing-string-limit');
      visit(property.value, depth + 1);
    }
    ancestors.delete(item);
  };
  visit(value, 0);
  if (bytes(value) > limit) reject('context.packing-byte-limit');
}

function tableFor(items, encode) {
  if (items.length < 2 || items.length > L.rows || !items.every(isRecord)) return null;
  const keys = sorted(Object.keys(items[0]));
  if (!keys.length || keys.length > L.columns || items.some(item => canonicalJson(sorted(Object.keys(item))) !== canonicalJson(keys))) return null;
  const constants = {}, dictionaries = {}, columns = [], columnValues = new Map();
  for (const key of keys) {
    const values = items.map(item => item[key]);
    const identities = values.map(canonicalJson);
    if (identities.every(value => value === identities[0])) {
      Object.defineProperty(constants, key, {value: encode(values[0]), enumerable: true});
      continue;
    }
    columns.push(key);
    const unique = [...new Map(values.map((value, index) => [identities[index], value])).values()];
    const index = new Map(unique.map((value, position) => [canonicalJson(value), position]));
    const positions = identities.map(value => index.get(value));
    const encoded = values.map(encode), dictionary = unique.map(encode);
    if (bytes({dictionary, indices: positions}) < bytes(encoded)) {
      Object.defineProperty(dictionaries, key, {value: dictionary, enumerable: true});
      columnValues.set(key, positions);
    } else columnValues.set(key, encoded);
  }
  return [TABLE, constants, columns, dictionaries,
    items.map((_, row) => columns.map(key => columnValues.get(key)[row]))];
}

function encodeTables(value) {
  if (Array.isArray(value)) {
    const literal = value.map(encodeTables);
    const escaped = value[0] === TABLE || value[0] === ARRAY ? [ARRAY, literal] : literal;
    const table = tableFor(value, encodeTables);
    return table && bytes(table) < bytes(escaped) ? table : escaped;
  }
  return isRecord(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encodeTables(item)])) : value;
}

function prefixEncode(value, prefixes, fragments = false, typedHashes = false) {
  if (typeof value === 'string') {
    // Preserve complete suffix identities for the v3 canonical hash symbol;
    // a generic prefix split can otherwise leave an uncompressible 62-char tail.
    if (typedHashes && /^([\s\S]{1,256})([a-f0-9]{64})$/.test(value)) return value;
    let best = -1;
    for (let i = 0; i < prefixes.length; i++) if (value.startsWith(prefixes[i])
      && (best < 0 || prefixes[i].length > prefixes[best].length)) best = i;
    const plain = best < 0 ? value : [best, value.slice(prefixes[best].length)];
    if (!fragments || !prefixes.length) return plain;
    const parts = []; let offset = 0;
    while (offset < value.length) {
      let index = -1, position = value.length;
      for (let i = 0; i < prefixes.length; i++) {
        const found = value.indexOf(prefixes[i], offset);
        if (found >= 0 && (found < position || found === position && (index < 0 || prefixes[i].length > prefixes[index].length))) {
          index = i; position = found;
        }
      }
      if (index < 0) {parts.push(value.slice(offset)); break;}
      if (position > offset) parts.push(value.slice(offset, position));
      parts.push(index); offset = position + prefixes[index].length;
    }
    const shared = [TEXT, parts];
    return bytes(shared) < bytes(plain) ? shared : plain;
  }
  if (Array.isArray(value)) {
    const encoded = value.map(item => prefixEncode(item, prefixes, fragments, typedHashes));
    // Prefix layer escapes its own markers and literal number/string tuples.
    return value[0] === ARRAY || fragments && value[0] === TEXT || (value.length === 2 && typeof value[0] === 'number'
      && typeof value[1] === 'string') ? [ARRAY, encoded] : encoded;
  }
  return isRecord(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, prefixEncode(item, prefixes, fragments, typedHashes)])) : value;
}

function candidatePrefixes(value, fragments = false) {
  const strings = new Map();
  const tokens = new Map();
  const visit = item => {
    if (typeof item === 'string') {
      // Count repeats of already sampled strings even after the distinct-value
      // cap. Unseen/unsampled values stay literal; sampling never drops data.
      if (strings.has(item)) strings.set(item, strings.get(item) + 1);
      else if (strings.size < L.sampled_strings) strings.set(item, 1);
      if (fragments) for (const [token] of item.matchAll(/[A-Za-z0-9_./:-]{16,}/g)) {
        if (tokens.has(token)) tokens.set(token, tokens.get(token) + 1);
        else if (tokens.size < L.sampled_strings) tokens.set(token, 1);
      }
    }
    else if (item && typeof item === 'object') Object.values(item).forEach(visit);
  };
  visit(value);
  const ordered = sorted([...strings.keys()]), candidates = new Set();
  if (fragments) {
    const orderedTokens = sorted([...tokens.keys()]);
    for (const token of orderedTokens) if (tokens.get(token) > 1) candidates.add(token.slice(0, L.prefix_length));
    for (let i = 1; i < orderedTokens.length; i++) {
      let n = 0;
      while (n < Math.min(orderedTokens[i - 1].length, orderedTokens[i].length, L.prefix_length)
        && orderedTokens[i - 1][n] === orderedTokens[i][n]) n++;
      if (n >= 16) candidates.add(orderedTokens[i].slice(0, n));
    }
  }
  // Full repeated identities have no distinct adjacent peer, so a Set-only
  // sample missed them. Add bounded prefixes of those exact values as well.
  // At most 1024 repeat candidates plus 1023 adjacent candidates are scored;
  // the existing 64-candidate/32-selected and all decode bounds are unchanged.
  for (const text of ordered) if (strings.get(text) > 1) {
    let n = Math.min(text.length, L.prefix_length);
    if (n && /[\uD800-\uDBFF]/.test(text[n - 1])) n--;
    if (n >= 16) candidates.add(text.slice(0, n));
  }
  // Adjacent sorted strings supply common prefixes without all-pairs search.
  for (let i = 1; i < ordered.length; i++) {
    const left = ordered[i - 1], right = ordered[i];
    let n = 0;
    while (n < Math.min(left.length, right.length, L.prefix_length) && left[n] === right[n]) n++;
    if (n && /[\uD800-\uDBFF]/.test(left[n - 1])) n--;
    if (n >= 16) candidates.add(left.slice(0, n));
  }
  const occurrences = (text, prefix) => {
    if (!fragments) return text.startsWith(prefix) ? 1 : 0;
    let count = 0, offset = 0;
    while ((offset = text.indexOf(prefix, offset)) >= 0) {count++; offset += prefix.length;}
    return count;
  };
  const score = prefix => ordered.reduce((sum, text) => sum + occurrences(text, prefix)
    * strings.get(text) * Math.max(0, Buffer.byteLength(prefix, 'utf8') - 16), 0) - bytes(prefix);
  return [...candidates].map(prefix => ({prefix, score: score(prefix)}))
    .sort((a, b) => b.score - a.score || (a.prefix < b.prefix ? -1 : a.prefix > b.prefix ? 1 : 0))
    .slice(0, L.prefix_candidates).map(row => row.prefix);
}

function prefixDecode(value, prefixes, state = {bytes: 0}, fragments = false) {
  const charge = text => {
    if ((state.bytes += Buffer.byteLength(text, 'utf8')) > L.expanded_bytes) reject('context.packing-byte-limit');
    return text;
  };
  if (typeof value === 'string') return charge(value);
  if (Array.isArray(value)) {
    if (fragments && value[0] === TEXT) {
      if (value.length !== 2 || !Array.isArray(value[1]) || !value[1].length) reject('context.packing-text-invalid');
      let size = 0;
      const parts = value[1].map(part => {
        const text = typeof part === 'string' ? part : Number.isSafeInteger(part) && part >= 0 && part < prefixes.length ? prefixes[part] : null;
        if (text === null) reject('context.packing-text-invalid');
        if ((size += Buffer.byteLength(text)) > L.string_bytes) reject('context.packing-string-limit');
        return charge(text);
      });
      return parts.join('');
    }
    if (value.length === 2 && typeof value[0] === 'number' && typeof value[1] === 'string') {
      if (!Number.isSafeInteger(value[0]) || value[0] < 0 || value[0] >= prefixes.length) reject('context.packing-prefix-invalid');
      return charge(prefixes[value[0]] + value[1]);
    }
    if (value[0] === ARRAY) {
      if (value.length !== 2 || !Array.isArray(value[1])) reject('context.packing-array-invalid');
      return value[1].map(item => prefixDecode(item, prefixes, state, fragments));
    }
    return value.map(item => prefixDecode(item, prefixes, state, fragments));
  }
  return isRecord(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [charge(key), prefixDecode(item, prefixes, state, fragments)])) : value;
}

function decodeTables(value, state = {nodes: 0, bytes: 0}, depth = 0) {
  if (++state.nodes > L.nodes || depth > L.depth) reject('context.packing-structure-limit');
  const charge = text => {
    if ((state.bytes += Buffer.byteLength(text, 'utf8')) > L.expanded_bytes) reject('context.packing-byte-limit');
    return text;
  };
  if (typeof value === 'string') return charge(value);
  const decode = item => decodeTables(item, state, depth + 1);
  if (Array.isArray(value)) {
    if (value[0] === ARRAY) {
      if (value.length !== 2 || !Array.isArray(value[1])) reject('context.packing-array-invalid');
      return value[1].map(decode);
    }
    if (value[0] !== TABLE) return value.map(decode);
    if (value.length !== 5) reject('context.packing-table-invalid');
    const [, constants, columns, dictionaries, rows] = value;
    if (!isRecord(constants) || !isRecord(dictionaries) || !Array.isArray(columns)
      || columns.length + Object.keys(constants).length > L.columns
      || columns.some(key => typeof key !== 'string' || Object.hasOwn(constants, key))
      || new Set(columns).size !== columns.length || !Array.isArray(rows)
      || rows.length < 2 || rows.length > L.rows
      || Object.keys(dictionaries).some(key => !columns.includes(key))) reject('context.packing-table-invalid');
    for (const dictionary of Object.values(dictionaries)) if (!Array.isArray(dictionary)
      || dictionary.length < 1 || dictionary.length > L.rows) reject('context.packing-dictionary-invalid');
    return rows.map(row => {
      // Each expanded row is a real output node, even with no columns/keys.
      // Charge it before allocating; constant tables can otherwise multiply
      // empty objects without ever reaching the byte counter.
      if (++state.nodes > L.nodes || depth + 1 > L.depth) reject('context.packing-structure-limit');
      const decodeCell = item => decodeTables(item, state, depth + 2);
      if (!Array.isArray(row) || row.length !== columns.length) reject('context.packing-row-invalid');
      return Object.fromEntries([...Object.entries(constants).map(([key, item]) => [charge(key), decodeCell(item)]),
        ...columns.map((key, i) => {
          charge(key);
          if (!Object.hasOwn(dictionaries, key)) return [key, decodeCell(row[i])];
          const position = row[i], dictionary = dictionaries[key];
          if (!Number.isSafeInteger(position) || position < 0 || position >= dictionary.length) reject('context.packing-dictionary-index-invalid');
          return [key, decodeCell(dictionary[position])];
        })]);
    });
  }
  return isRecord(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [charge(key), decode(item)])) : value;
}

// Explicit v2 representation only. These are reversible symbols, not opaque
// compression, summaries, or references to files a consumer must fetch.
function symbolEncode(value, keys, compact = false) {
  if (typeof value === 'string' && digest(value)) return [HEX, Buffer.from(value, 'hex').toString('base64url')];
  if (compact && typeof value === 'string') {
    const match = value.match(/^([\s\S]{1,256})([a-f0-9]{64})$/);
    if (match) return [HASH_TEXT, match[1], Buffer.from(match[2], 'hex').toString('base64url')];
    const index = keys.indexOf(value); if (index >= 0) return [KEY_TEXT, index];
  }
  if (Array.isArray(value)) {
    const encoded = value.map(item => symbolEncode(item, keys, compact));
    return [KEYED, HEX, LITERAL, ...(compact ? [HASH_TEXT, KEY_TEXT] : [])].includes(value[0]) ? [LITERAL, encoded] : encoded;
  }
  return isRecord(value) ? [KEYED, Object.entries(value).flatMap(([key, item]) => [keys.indexOf(key), symbolEncode(item, keys, compact)])] : value;
}
function symbolKeys(value) {
  const keys = new Set();
  const visit = item => {
    if (Array.isArray(item)) item.forEach(visit);
    else if (isRecord(item)) for (const [key, child] of Object.entries(item)) {
      keys.add(key); if (keys.size > MAX_KEYS) reject('context.packing-key-limit'); visit(child);
    }
  };
  visit(value); return sorted([...keys]);
}
function sharedStrings(value) {
  const counts = new Map();
  const visit = item => {
    if (typeof item === 'string') {
      if (counts.has(item)) counts.set(item, counts.get(item) + 1);
      else if (counts.size < MAX_SHARED_STRINGS) counts.set(item, 1);
    } else if (item && typeof item === 'object') Object.values(item).forEach(visit);
  };
  visit(value);
  return sorted([...counts].filter(([text, count]) => count > 1 && (bytes(text) - 16) * count > bytes(text)).map(([text]) => text));
}
function stringEncode(value, strings) {
  if (typeof value === 'string') {
    const exact = strings.indexOf(value); if (exact >= 0) return [STRING, exact];
    if (value.length < 256) return value;
    const parts = []; let offset = 0;
    while (offset < value.length) {
      let index = -1, position = value.length;
      for (let i = 0; i < strings.length; i++) {
        const found = value.indexOf(strings[i], offset);
        if (found >= 0 && (found < position || found === position && (index < 0 || strings[i].length > strings[index].length))) {
          index = i; position = found;
        }
      }
      if (index < 0) {parts.push(value.slice(offset)); break;}
      if (position > offset) parts.push(value.slice(offset, position));
      parts.push(index); offset = position + strings[index].length;
    }
    const shared = [STRING_TEXT, parts]; return bytes(shared) < bytes(value) ? shared : value;
  }
  if (Array.isArray(value)) {
    const encoded = value.map(child => stringEncode(child, strings));
    return [STRING, STRING_ARRAY, STRING_TEXT].includes(value[0]) ? [STRING_ARRAY, encoded] : encoded;
  }
  return isRecord(value) ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key, stringEncode(child, strings)])) : value;
}
function stringDecode(value, strings, state = {bytes: 0, nodes: 0}, depth = 0) {
  if (++state.nodes > L.nodes || depth > L.depth) reject('context.packing-structure-limit');
  const charge = text => {
    if ((state.bytes += Buffer.byteLength(text, 'utf8')) > L.expanded_bytes) reject('context.packing-byte-limit');
    return text;
  };
  const decode = child => stringDecode(child, strings, state, depth + 1);
  if (typeof value === 'string') return charge(value);
  if (Array.isArray(value)) {
    if (value[0] === STRING_TEXT) {
      if (value.length !== 2 || !Array.isArray(value[1]) || !value[1].length) reject('context.packing-string-text-invalid');
      let size = 0;
      const parts = value[1].map(part => {
        const text = typeof part === 'string' ? part : Number.isSafeInteger(part) && part >= 0 && part < strings.length ? strings[part] : null;
        if (text === null) reject('context.packing-string-index-invalid');
        if ((size += Buffer.byteLength(text)) > L.string_bytes) reject('context.packing-string-limit');
        return charge(text);
      });
      return parts.join('');
    }
    if (value[0] === STRING) {
      if (value.length !== 2 || !Number.isSafeInteger(value[1]) || value[1] < 0 || value[1] >= strings.length) reject('context.packing-string-index-invalid');
      return charge(strings[value[1]]);
    }
    if (value[0] === STRING_ARRAY) {
      if (value.length !== 2 || !Array.isArray(value[1]) || ![STRING, STRING_ARRAY, STRING_TEXT].includes(value[1][0])) reject('context.packing-string-array-invalid');
      return value[1].map(decode);
    }
    return value.map(decode);
  }
  return isRecord(value) ? Object.fromEntries(Object.entries(value).map(([key, child]) => [charge(key), decode(child)])) : value;
}
function symbolDecode(value, keys, state = {nodes: 0, bytes: 0}, depth = 0, compact = false) {
  if (++state.nodes > L.nodes || depth > L.depth) reject('context.packing-structure-limit');
  const charge = text => {
    if ((state.bytes += Buffer.byteLength(text, 'utf8')) > L.expanded_bytes) reject('context.packing-byte-limit');
    return text;
  };
  const decode = child => symbolDecode(child, keys, state, depth + 1, compact);
  if (typeof value === 'string') return charge(value);
  if (Array.isArray(value)) {
    if (compact && value[0] === KEY_TEXT) {
      if (value.length !== 2 || !Number.isSafeInteger(value[1]) || value[1] < 0 || value[1] >= keys.length) reject('context.packing-key-index-invalid');
      return charge(keys[value[1]]);
    }
    if (compact && value[0] === HASH_TEXT) {
      if (value.length !== 3 || typeof value[1] !== 'string' || value[1].length < 1 || value[1].length > 256
        || typeof value[2] !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value[2])) reject('context.packing-hex-invalid');
      const decoded = Buffer.from(value[2], 'base64url');
      if (decoded.length !== 32 || decoded.toString('base64url') !== value[2]) reject('context.packing-hex-invalid');
      return charge(value[1] + decoded.toString('hex'));
    }
    if (value[0] === HEX) {
      if (value.length !== 2 || typeof value[1] !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value[1])) reject('context.packing-hex-invalid');
      const decoded = Buffer.from(value[1], 'base64url');
      if (decoded.length !== 32 || decoded.toString('base64url') !== value[1]) reject('context.packing-hex-invalid');
      return charge(decoded.toString('hex'));
    }
    if (value[0] === LITERAL) {
      if (value.length !== 2 || !Array.isArray(value[1]) || ![KEYED, HEX, LITERAL, ...(compact ? [HASH_TEXT, KEY_TEXT] : [])].includes(value[1][0])) reject('context.packing-literal-invalid');
      return value[1].map(decode);
    }
    if (value[0] === KEYED) {
      if (value.length !== 2 || !Array.isArray(value[1]) || value[1].length % 2) reject('context.packing-keys-invalid');
      const rows = [], seen = new Set();
      for (let i = 0; i < value[1].length; i += 2) {
        const index = value[1][i];
        if (!Number.isSafeInteger(index) || index < 0 || index >= keys.length || seen.has(index)) reject('context.packing-key-index-invalid');
        seen.add(index); rows.push([charge(keys[index]), decode(value[1][i + 1])]);
      }
      return Object.fromEntries(rows);
    }
    return value.map(decode);
  }
  if (isRecord(value)) reject('context.packing-keys-invalid');
  return value;
}

export function restoreLosslessContext(packed, expectations = {}) {
  try {
    validate(packed, L.packed_bytes);
    const schema = expectations.packing_schema ?? LOSSLESS_CONTEXT_PACKING_SCHEMA;
    const compact = schema === LOSSLESS_COMPACT_PACKING_SCHEMA;
    const symbols = compact || schema === LOSSLESS_SYMBOL_PACKING_SCHEMA;
    if (!isRecord(packed) || canonicalJson(sorted(Object.keys(packed))) !== canonicalJson([
      'authority_effect', 'body', 'expanded_digest', ...(symbols ? ['keys'] : []), 'prefixes', 'schema_version', ...(symbols ? ['strings'] : [])])) reject('context.packing-schema-invalid');
    if (![LOSSLESS_CONTEXT_PACKING_SCHEMA, LOSSLESS_SYMBOL_PACKING_SCHEMA, LOSSLESS_COMPACT_PACKING_SCHEMA].includes(schema)
      || packed.schema_version !== schema || packed.authority_effect !== 'none'
      || !digest(expectations.expected_projection_digest) || !digest(expectations.expected_expanded_digest)
      || !digest(packed.expanded_digest) || !Array.isArray(packed.prefixes)
      || packed.prefixes.length > L.prefixes || new Set(packed.prefixes).size !== packed.prefixes.length
      || packed.prefixes.some(prefix => typeof prefix !== 'string' || prefix.length < 16 || prefix.length > L.prefix_length)) reject('context.packing-binding-required');
    if (symbols && (!Array.isArray(packed.keys) || packed.keys.length > MAX_KEYS
      || packed.keys.some(key => typeof key !== 'string') || new Set(packed.keys).size !== packed.keys.length
      || canonicalJson(packed.keys) !== canonicalJson(sorted([...packed.keys])))) reject('context.packing-keys-invalid');
    if (symbols && (!Array.isArray(packed.strings) || packed.strings.length > MAX_SHARED_STRINGS)) reject('context.packing-strings-invalid');
    if (digestValue(packed) !== expectations.expected_projection_digest
      || packed.expanded_digest !== expectations.expected_expanded_digest) reject('context.packing-binding-mismatch');
    const body = symbols ? symbolDecode(packed.body, packed.keys, {nodes:0,bytes:0}, 0, compact) : packed.body;
    const decodedStrings = symbols ? prefixDecode(symbolDecode(packed.strings, [], {nodes:0,bytes:0}, 0, compact), packed.prefixes, {bytes: 0}, true) : null;
    const strings = decodedStrings;
    if (symbols && (!Array.isArray(strings) || strings.length > MAX_SHARED_STRINGS
      || strings.some(text => typeof text !== 'string') || new Set(strings).size !== strings.length
      || canonicalJson(strings) !== canonicalJson(sorted([...strings])))) reject('context.packing-strings-invalid');
    if (symbols) validate(strings);
    validate(body);
    const prefixesRestored = prefixDecode(body, packed.prefixes, {bytes: 0}, symbols);
    validate(prefixesRestored);
    const prefixed = prefixesRestored;
    validate(prefixed);
    const shared = symbols ? stringDecode(prefixed, strings) : prefixed;
    validate(shared);
    const value = decodeTables(shared);
    validate(value);
    if (digestValue(value) !== expectations.expected_expanded_digest) reject('context.packing-expanded-mismatch');
    return deepFreeze({ok: true, value, digest: digestValue(value), expanded_bytes: bytes(value), authority_effect: 'none'});
  } catch (error) {return fail('lossless-context-restore', [error.message]);}
}

export function packLosslessContext(value, {packing_schema = LOSSLESS_CONTEXT_PACKING_SCHEMA} = {}) {
  try {
    if (![LOSSLESS_CONTEXT_PACKING_SCHEMA, LOSSLESS_SYMBOL_PACKING_SCHEMA, LOSSLESS_COMPACT_PACKING_SCHEMA].includes(packing_schema)) reject('context.packing-schema-invalid');
    validate(value);
    const logical = JSON.parse(canonicalJson(value));
    const compact = packing_schema === LOSSLESS_COMPACT_PACKING_SCHEMA;
    const symbols = compact || packing_schema === LOSSLESS_SYMBOL_PACKING_SCHEMA;
    const body = encodeTables(logical), expandedDigest = digestValue(value);
    // This consumer nests the canonical packed JSON in an application string.
    // Charge its actual UTF8 escaping, not only the unescaped owner payload.
    // Inline-byte counters and the hard owner cap still use canonical bytes.
    const cost = packed => compact ? Buffer.byteLength(JSON.stringify(canonicalJson(packed)), 'utf8') : bytes(packed);
    const candidateFor = () => {
      const strings = symbols ? sharedStrings(body) : null;
      const shared = symbols ? stringEncode(body, strings) : body;
      const material = {body:shared,strings};
      const make = prefixes => {
        const prefixed = prefixEncode(material.body, prefixes, symbols, compact);
        const keys = symbols ? symbolKeys(prefixed) : null;
        return {schema_version: packing_schema, prefixes,
          ...(symbols ? {keys, strings: symbolEncode(prefixEncode(material.strings, prefixes, true, compact), [], compact)} : {}),
          body: symbols ? symbolEncode(prefixed, keys, compact) : prefixed,
          expanded_digest: expandedDigest, authority_effect: 'none'};
      };
      let selected = [], packed = make(selected), size = bytes(packed), physical = cost(packed);
      for (const prefix of candidatePrefixes(symbols ? material : shared, symbols)) {
        if (selected.length === L.prefixes) break;
        const candidate = make([...selected, prefix]), candidateSize = bytes(candidate), candidateCost = cost(candidate);
        if (candidateCost < physical && (candidateSize <= L.packed_bytes || size > L.packed_bytes)) {
          selected.push(prefix); packed = candidate; size = candidateSize; physical = candidateCost;
        }
      }
      return {packed, size, physical};
    };
    const selected = candidateFor();
    const {packed, size} = selected;
    if (size > L.packed_bytes) return fail('lossless-context-packing', ['context.packing-budget-exceeded'],
      [{packed_bytes: size, max_inline_bytes: L.packed_bytes, expanded_bytes: bytes(value)}]);
    const packedDigest = digestValue(packed);
    const verified = restoreLosslessContext(packed, {packing_schema, expected_projection_digest: packedDigest, expected_expanded_digest: expandedDigest});
    if (!verified.ok) return verified;
    return deepFreeze({ok: true, value: packed, digest: packedDigest, expanded_digest: expandedDigest,
      inline_bytes: size, expanded_bytes: verified.expanded_bytes, authority_effect: 'none'});
  } catch (error) {return fail('lossless-context-packing', [error.message]);}
}
