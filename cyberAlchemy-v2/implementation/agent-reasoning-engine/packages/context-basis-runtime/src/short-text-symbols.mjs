import {createHash} from 'node:crypto';
import {deepFreeze, fail} from './canonical.mjs';
import {LOSSLESS_CONTEXT_PACKING_LIMITS as L} from './lossless-context-packing.mjs';

export const SHORT_TEXT_SYMBOLS_SCHEMA = 'are.short-text-symbols/v1';
const ESCAPE = '~', BANK_ONE = '^', BANK_TWO = '|';
const REFERENCE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const HASH = /^[a-f0-9]{64}$/;
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const reject = code => {throw new TypeError(code);};
const bytes = value => Buffer.byteLength(value, 'utf8');

// Internal owner helpers: validate descriptors BEFORE traversing values or hashing.
// Do not use the older canonical clone here: __proto__ is a JSON data key too.
export function contextTextCanonicalJson(value) {
  const visit = item => Array.isArray(item) ? item.map(visit)
    : item && typeof item === 'object'
      ? Object.fromEntries(Object.keys(item).sort(compare).map(key => [key, visit(item[key])])) : item;
  return JSON.stringify(visit(value));
}
export const contextTextDigest = value => createHash('sha256').update(contextTextCanonicalJson(value), 'utf8').digest('hex');

export function assertBoundedContextTextJson(value) {
  let nodes = 0, stringBytes = 0;
  const ancestors = new Set();
  const charge = text => {
    const size = bytes(text);
    if (size > L.string_bytes || (stringBytes += size) > L.expanded_bytes) reject('context.text-string-limit');
  };
  const visit = (item, depth) => {
    if (++nodes > L.nodes || depth > L.depth) reject('context.text-structure-limit');
    if (typeof item === 'string') {charge(item); return;}
    if (item === null || typeof item === 'boolean') return;
    if (typeof item === 'number') {
      if (!Number.isFinite(item) || Object.is(item, -0)) reject('context.text-json-required');
      return;
    }
    if (!item || typeof item !== 'object' || ancestors.has(item)) reject('context.text-json-required');
    const array = Array.isArray(item), prototype = Object.getPrototypeOf(item);
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) reject('context.text-json-required');
    if (Object.getOwnPropertySymbols(item).length) reject('context.text-json-required');
    const descriptors = Object.getOwnPropertyDescriptors(item), keys = Object.keys(descriptors);
    if (array && (keys.length !== item.length + 1
      || keys.some(key => key !== 'length' && (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= item.length)))) reject('context.text-json-required');
    ancestors.add(item);
    for (const key of keys) {
      if (array && key === 'length') continue;
      const descriptor = descriptors[key];
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) reject('context.text-json-required');
      charge(key); visit(descriptor.value, depth + 1);
    }
    ancestors.delete(item);
  };
  visit(value, 0);
  if (bytes(contextTextCanonicalJson(value)) > L.expanded_bytes) reject('context.text-byte-limit');
}

function mapStrings(value, transform, keyVisit = () => {}) {
  if (typeof value === 'string') return transform(value);
  if (Array.isArray(value)) return value.map(item => mapStrings(item, transform, keyVisit));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    keyVisit(key); return [key, mapStrings(item, transform, keyVisit)];
  }));
  return value;
}

export function encodeShortTextSymbols(source) {
  try {
    assertBoundedContextTextJson(source);
    const value = JSON.parse(contextTextCanonicalJson(source)), texts = new Set(), counts = new Map();
    mapStrings(value, text => {
      if (texts.has(text) || HASH.test(text)) return text;
      texts.add(text);
      const tokens = [...text.matchAll(/[A-Za-z][A-Za-z0-9_./:-]*/g)];
      for (let start = 0; start < tokens.length; start++) for (let length = 1; length <= 3 && start + length <= tokens.length; length++) {
        const last = tokens[start + length - 1], phrase = text.slice(tokens[start].index, last.index + last[0].length);
        if (phrase.length < 3 || phrase.length > 12 || bytes(phrase) > 48) continue;
        if (counts.has(phrase)) counts.set(phrase, counts.get(phrase) + 1);
        else if (counts.size < 4096) counts.set(phrase, 1);
      }
      return text;
    });
    let words = [...counts].map(([text, count]) => ({text, score: (bytes(text) - 1) * count - bytes(text) - 4}))
      .filter(row => row.score > 0).sort((a, b) => b.score - a.score || compare(a.text, b.text)).slice(0, 144).map(row => row.text);
    const frequency = new Map(), used = new Map(), segments = new Map();
    const literal = text => {for (const character of text) frequency.set(character, (frequency.get(character) ?? 0) + 1); return text;};
    for (const text of texts) {
      const parts = []; let offset = 0;
      while (offset < text.length) {
        let best = -1, position = text.length;
        for (let index = 0; index < words.length; index++) {
          const found = text.indexOf(words[index], offset);
          if (found >= 0 && (found < position || found === position && (best < 0 || words[index].length > words[best].length))) {best = index; position = found;}
        }
        if (best < 0) {parts.push(literal(text.slice(offset))); break;}
        parts.push(literal(text.slice(offset, position)), {word: words[best]});
        used.set(words[best], (used.get(words[best]) ?? 0) + 1); offset = position + words[best].length;
      }
      segments.set(text, parts);
    }
    words = words.filter(word => used.has(word)).sort((a, b) => used.get(b) - used.get(a) || compare(a, b));
    const alphabet = Array.from({length: 95}, (_, index) => String.fromCharCode(index + 32))
      .filter(character => !/[0-9a-f"\\]/.test(character) && ![ESCAPE, BANK_ONE, BANK_TWO].includes(character))
      .sort((a, b) => (frequency.get(a) ?? 0) - (frequency.get(b) ?? 0) || a.charCodeAt(0) - b.charCodeAt(0)).slice(0, 16).join('');
    const quote = text => [...text].map(character => [ESCAPE, BANK_ONE, BANK_TWO].includes(character) || alphabet.includes(character) ? ESCAPE + character : character).join('');
    const reference = index => index < 16 ? alphabet[index]
      : index < 80 ? BANK_ONE + REFERENCE_ALPHABET[index - 16] : BANK_TWO + REFERENCE_ALPHABET[index - 80];
    const coded = mapStrings(value, text => HASH.test(text) ? text
      : segments.get(text).map(part => typeof part === 'string' ? quote(part) : reference(words.indexOf(part.word))).join(''));
    const payload = {schema_version: SHORT_TEXT_SYMBOLS_SCHEMA, alphabet, words, value: coded};
    const logicalDigest = contextTextDigest(value);
    const restored = restoreShortTextSymbols(payload, {expected_logical_digest: logicalDigest});
    if (!restored.ok) return restored;
    return deepFreeze({ok: true, value: payload, digest: contextTextDigest(payload), logical_digest: logicalDigest,
      inline_bytes: bytes(contextTextCanonicalJson(payload)), expanded_bytes: bytes(contextTextCanonicalJson(value)), authority_effect: 'none'});
  } catch {return fail('context-text-encode', ['context.text-input-invalid']);}
}

export function restoreShortTextSymbols(payload, {expected_logical_digest} = {}) {
  try {
    assertBoundedContextTextJson(payload);
    if (typeof expected_logical_digest !== 'string' || !HASH.test(expected_logical_digest) || !payload || Array.isArray(payload)
      || Object.keys(payload).sort().join(',') !== 'alphabet,schema_version,value,words'
      || payload.schema_version !== SHORT_TEXT_SYMBOLS_SCHEMA) reject('context.text-binding-invalid');
    const {alphabet, words} = payload;
    if (typeof alphabet !== 'string' || alphabet.length !== 16 || new Set(alphabet).size !== 16
      || [...alphabet].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) > 126
        || /[0-9a-f"\\]/.test(character) || [ESCAPE, BANK_ONE, BANK_TWO].includes(character))
      || !Array.isArray(words) || words.length > 144 || new Set(words).size !== words.length
      || words.some(word => typeof word !== 'string' || word.length < 3 || word.length > 12 || bytes(word) > 48)) reject('context.text-table-invalid');
    let total = 0;
    const charge = text => {if ((total += bytes(text)) > L.expanded_bytes) reject('context.text-expansion-limit');};
    const decode = text => {
      if (HASH.test(text)) {charge(text); return text;}
      const characters = [...text], parts = []; let size = 0;
      const append = part => {
        if ((size += bytes(part)) > L.string_bytes) reject('context.text-expansion-limit');
        charge(part); parts.push(part);
      };
      for (let index = 0; index < characters.length; index++) {
        const character = characters[index], short = alphabet.indexOf(character);
        if (short >= 0) {if (short >= words.length) reject('context.text-reference-invalid'); append(words[short]);}
        else if (character === ESCAPE) {
          const next = characters[++index];
          if (next === undefined || ![ESCAPE, BANK_ONE, BANK_TWO].includes(next) && !alphabet.includes(next)) reject('context.text-escape-invalid');
          append(next);
        } else if (character === BANK_ONE || character === BANK_TWO) {
          const next = characters[++index], offset = next === undefined ? -1 : REFERENCE_ALPHABET.indexOf(next);
          const reference = 16 + offset + (character === BANK_TWO ? 64 : 0);
          if (offset < 0 || reference >= words.length) reject('context.text-reference-invalid');
          append(words[reference]);
        } else append(character);
      }
      return parts.join('');
    };
    const value = mapStrings(payload.value, decode, charge);
    assertBoundedContextTextJson(value);
    if (contextTextDigest(value) !== expected_logical_digest) return fail('context-text-restore', ['context.text-logical-digest-mismatch']);
    return deepFreeze({ok: true, value, digest: expected_logical_digest, authority_effect: 'none'});
  } catch {return fail('context-text-restore', ['context.text-payload-invalid']);}
}

// Open Questions: native interpretation and consumer admission belong to the
// explicit owner/header/framing integration, not this reversible text codec.
