import {createHash} from "node:crypto";
import {verifyReasoningPlanContext} from "../../reasoning-state-runtime/plan-context.mjs";
import {verifyRequirementSnapshot} from "../../request-intent-runtime/index.mjs";

const SCHEMA = "are.dsh-web-model-context-batch/v2";
const ENCODING = "shared-plan-requirements-and-source-items/ordered-replacements-v1";
const wireDigest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const copy = value => JSON.parse(JSON.stringify(value));
const exact = (value, keys) => isObject(value)
  && Object.keys(value).sort().join(",") === [...keys].sort().join(",");
const fail = () => {throw new Error("dsh-web.model-context-batch-invalid");};
const LEGACY_SINGLE_RULES = 'Req [id] resolves in shared_plan.feature_obligations; restore objective.plan_context=shared_plan. {are_shared_value:i}=shared_values[i] verbatim (nonrecursive); {are_string_parts:[...]} joins resolved parts without separators. No completion/authority.';
const SINGLE_RULES = 'Req[id]:shared_plan.feature_obligations summary; objective.plan_context=shared_plan; are_shared_value i:literal shared_values[i]. No authority/completion.';
const SINGLE_LEARNING_RULES = 'Decode selected_items/objective/shared_plan:"@N":literal shared_values[N] (nonrecursive); "~BASE64URL":32-byte SHA256 hex; are_json_string v:JSON.stringify(decoded v); are_string_parts p:join decoded p. Req[id]:shared_plan.feature_obligations summary; objective.plan_context=shared_plan. No authority/completion.';
// A distinct opt-in representation for non-learning contexts. Keep the earlier
// learning format closed and preserve every already-bounded prepared byte.
const SINGLE_EXTENDED_RULES = SINGLE_LEARNING_RULES.replace('Req[id]:', '{object:[keys,values]}:ordered fields. Req[id]:')
  .replace('No authority/completion.', 'No authority/completion/learning enablement.');
// Preserve the earlier learning representation when it fits. This separate
// contract requires an actual learning view and shares ordered field names.
const SINGLE_EXTENDED_LEARNING_RULES = SINGLE_LEARNING_RULES.replace('Req[id]:', '{object:[keys,values]}:ordered fields. Req[id]:');
const BATCH_RULES = 'Rows separate; no authority/completion. "@N":shared_values[N], backward recursive refs; "~BASE64URL":32-byte SHA256 hex. {literal:v}:v; {object:[keys,values]}:ordered fields; {delta:[base,[i,v,...]]}:replace field i; {parts:[...]}:join; {json:v}:JSON.stringify(v). Apply replacements; sources:selected_items; req [id]:shared_plan summaries; objective.plan_context=shared_plan.';
const LEGACY_BATCH_RULES = BATCH_RULES.replace('; "~BASE64URL":32-byte SHA256 hex', '');
const SHORT_BATCH_RULES = BATCH_RULES.replace('"@N":shared_values[N]', '"@N":shared_values[base36 N]')
  .replace('{literal:', '{l:').replace('{object:', '{o:').replace('{delta:', '{d:').replace('{parts:', '{p:').replace('{json:', '{j:');
const INLINE_BATCH_RULES = 'Rows separate; no authority/completion. Negative integer -N-1:shared_values[N], backward refs; {n:v}:literal negative number; "~BASE64URL":32-byte SHA256 hex. "=...":text with @N; refs(base36 N), @@ literal @. {l:v}:v; {o:[keys,values]}:ordered fields; {d:[base,[i,v,...]]}:replace field i; {p:[...]}:join; {j:v}:JSON.stringify(v). Apply replacements; sources:selected_items; req[id]:shared_plan summaries; objective.plan_context=shared_plan.';
const COMPACT_TEXT_BATCH_RULES = INLINE_BATCH_RULES.replace('@N; refs(base36 N)',
  '@X refs(0-9a-zA-Z index); @+NN refs(two base36 digits, N>=62)');
const TEXT_REFERENCE_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const isBatchReference = value => typeof value === 'string' && /^@[0-9]+$/.test(value);
const isDigestNotation = value => typeof value === 'string' && /^~[A-Za-z0-9_-]{43}$/.test(value);

const DIGEST_FIELDS = new Set(['item_digest', 'source_digest', 'parent_plan_digest', 'plan_context_digest',
  'previous_plan_context_digest', 'context_envelope_digest', 'model_context_digest', 'state_digest',
  'resolution_digest', 'snapshot_digest', 'objective_state_digest', 'objective_binding_digest', 'requirement_continuity_digest']);
// Batch-only metadata: do not change any earlier prepared single-context byte.
const BATCH_DIGEST_FIELDS = new Set(['request_digest', 'policy_digest', 'record_digest']);
const stringParts = value => {
  if (typeof value !== 'string' || value.length < 512 || !value.includes('\n')) return null;
  const parts = value.match(/[^\n]*\n|[^\n]+$/g);
  return parts.length > 1 ? parts : null;
};
function jsonStringBody(value) {
  if (typeof value !== 'string' || value.length < 512 || !['{', '['].includes(value[0])) return null;
  try {
    const body = JSON.parse(value);
    return JSON.stringify(body) === value ? body : null;
  } catch {return null;}
}
export function validModelContextSizeDiagnostic(value) {
  return exact(value, ['kind', 'expanded_bytes', 'compact_bytes', 'limit_bytes'])
    && value.kind === 'model-context-over-budget' && value.limit_bytes === 32768
    && ['expanded_bytes', 'compact_bytes'].every(key => Number.isSafeInteger(value[key]) && value[key] > 0 && value[key] <= 512 * 1024);
}

function shareSourceValues(items, {segments = false, recursiveTable = false, digestNotation = recursiveTable,
  compactReferences = false, positional = false} = {}) {
  const referenceBytes = compactReferences ? 6 : 26;
  const counts = new Map();
  const strings = new Set();
  const shapes = new Map(), bases = new Map(), building = new Set();
  let visited = 0, encodedNodes = 0;
  const visit = (value, depth = 0) => {
    if (depth > 32 || ++visited > 8192) fail();
    const key = JSON.stringify(value);
    if (key.length >= (recursiveTable ? 12 : 32)) counts.set(key, (counts.get(key) ?? 0) + 1);
    if (recursiveTable && typeof value === 'string' && value.length >= 24) strings.add(value);
    const parts = segments ? stringParts(value) : null;
    if (parts) parts.forEach(part => visit(part, depth + 1));
    const body = segments ? jsonStringBody(value) : null;
    if (body !== null) visit(body, depth + 1);
    if (Array.isArray(value)) value.forEach(item => visit(item, depth + 1));
    else if (isObject(value)) {
      if (recursiveTable && Object.keys(value).length >= 4) {
        const shape = JSON.stringify(Object.keys(value));
        if (!shapes.has(shape)) shapes.set(shape, []);
        shapes.get(shape).push(value);
      }
      if ((recursiveTable || positional) && Object.keys(value).length >= 2) visit(Object.keys(value), depth + 1);
      Object.values(value).forEach(item => visit(item, depth + 1));
    }
  };
  items.forEach(value => visit(value));
  const fragments = new Set();
  // Include path/identifier atoms embedded in prose, such as both copies of a
  // Markdown link. Text remains verbatim; this is not tokenization for a model.
  for (const text of [...strings]) {
    for (const match of text.matchAll(/[A-Za-z0-9_-]+(?:[./:#][A-Za-z0-9_-]+)+/g)) {
      if (match[0].length >= 24 && fragments.size < 256) fragments.add(match[0]);
    }
  }
  for (const reverse of [false, true]) {
    const ordered = [...strings].map(value => reverse ? [...value].reverse().join('') : value).sort();
    for (let i = 1; i < ordered.length && fragments.size < 256; i++) {
      let end = 0;
      while (end < ordered[i].length && end < ordered[i - 1].length && ordered[i][end] === ordered[i - 1][end]) end++;
      if (end >= 24) {
        const text = ordered[i].slice(0, end);
        fragments.add(reverse ? [...text].reverse().join('') : text);
      }
    }
  }
  const orderedFragments = [...fragments].sort((a, b) => b.length - a.length);
  for (const fragment of orderedFragments) {
    const count = [...strings].reduce((sum, text) => sum + (text.includes(fragment) ? counts.get(JSON.stringify(text)) ?? 1 : 0), 0);
    counts.set(JSON.stringify(fragment), Math.max(count, counts.get(JSON.stringify(fragment)) ?? 0));
  }
  const table = [], ids = new Map();
  const encodeValue = (value, depth = 0, allowFragments = true, digestField = false, metadata = true, fragmentDepth = 0) => {
    if (depth > 32 || ++encodedNodes > 8192) fail();
    const key = JSON.stringify(value);
    const count = counts.get(key) ?? 0;
    const literal = ['are_shared_value', 'are_string_parts', 'are_json_string', 'are_literal_value', 'are_object', 'ref', 'literal', 'object', 'parts', 'json', 'delta']
      .some(tag => exact(value, [tag]));
    if (literal || (recursiveTable || compactReferences) && isBatchReference(value) || digestNotation && isDigestNotation(value)) {
      if (recursiveTable) return {literal: copy(value)};
      if (!ids.has(key)) {ids.set(key, table.length); table.push(copy(value));}
      return compactReferences ? `@${ids.get(key)}` : {are_shared_value: ids.get(key)};
    }
    if (!recursiveTable && depth > 0 && (count - 1) * key.length > count * referenceBytes + 1) {
      if (!ids.has(key)) {ids.set(key, table.length); table.push(copy(value));}
      return compactReferences ? `@${ids.get(key)}` : {are_shared_value: ids.get(key)};
    }
    if (recursiveTable && ids.has(key)) return `@${ids.get(key)}`;
    const body = segments ? jsonStringBody(value) : null;
    const parts = segments ? stringParts(value) : null;
    let encoded;
    if (body !== null) encoded = {[recursiveTable ? 'json' : 'are_json_string']: encodeValue(body, depth + 1, true, false, false)};
    else if (parts && parts.some(part => {
      const count = counts.get(JSON.stringify(part)) ?? 0;
      return (count - 1) * JSON.stringify(part).length > count * referenceBytes + 1;
    })) encoded = {[recursiveTable ? 'parts' : 'are_string_parts']: parts.map(part => encodeValue(part, depth + 1, true, false, metadata))};
    else if (Array.isArray(value)) encoded = value.map(item => encodeValue(item, depth + 1, true, false, metadata));
    else if (isObject(value)) {
      const fields = Object.entries(value).map(([key, item]) => [key, encodeValue(item, depth + 1, true,
        metadata && (DIGEST_FIELDS.has(key) || recursiveTable && BATCH_DIGEST_FIELDS.has(key)
          || digestField && key === 'replace'), metadata && key !== 'content')]);
      encoded = Object.fromEntries(fields);
      if ((recursiveTable || positional) && fields.length >= 2) {
        const keys = encodeValue(fields.map(([key]) => key), depth + 1);
        const positional = {object: [keys, fields.map(([, item]) => item)]};
        if (JSON.stringify(positional).length < JSON.stringify(encoded).length) encoded = positional;
      }
      const shape = JSON.stringify(Object.keys(value)), members = shapes.get(shape);
      if (recursiveTable && members?.length >= 3 && !building.has(shape)) {
        if (!bases.has(shape)) {
          const prototype = Object.fromEntries(Object.keys(value).map(key => {
            const variants = new Map();
            for (const member of members) {
              const variant = JSON.stringify(member[key]);
              variants.set(variant, (variants.get(variant) ?? 0) + 1);
            }
            const chosen = [...variants].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
            return [key, JSON.parse(chosen)];
          }));
          building.add(shape);
          const base = encodeValue(prototype, depth + 1, true, false, metadata);
          building.delete(shape);
          bases.set(shape, {index: table.length, prototype}); table.push(base);
        }
        const base = bases.get(shape), changes = [];
        fields.forEach(([key, item], index) => {
          if (JSON.stringify(value[key]) !== JSON.stringify(base.prototype[key])) changes.push(index, item);
        });
        const delta = {delta: [`@${base.index}`, changes]};
        if (JSON.stringify(delta).length < JSON.stringify(encoded).length) encoded = delta;
      }
    }
    else encoded = value;
    // Only known fingerprint fields use this notation. It preserves every bit
    // and never encodes prose, requirements or arbitrary source payload strings.
    const compactDigest = digestNotation && metadata && digestField && typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
    if (compactDigest) encoded = `~${Buffer.from(value, 'hex').toString('base64url')}`;
    if (recursiveTable && allowFragments && depth < 24 && fragmentDepth < 4 && typeof value === 'string' && !compactDigest) {
      const fragment = orderedFragments.find(part => part.length < value.length && value.includes(part));
      if (fragment) {
        const index = value.indexOf(fragment), parts = [value.slice(0, index), fragment, value.slice(index + fragment.length)].filter(Boolean);
        const oldLength = table.length, oldKeys = new Set(ids.keys());
        // Shrinking strings can still contain many repeated atoms. Bound this
        // optional factoring independently, reserving depth for the enclosing
        // wire operators; reaching it keeps the exact unfactored substring.
        // Neither source validation nor decoder depth limits are relaxed.
        const candidate = {parts: parts.map(part => encodeValue(part, depth + 1, true, false, metadata, fragmentDepth + 1))};
        const allocation = table.slice(oldLength).reduce((sum, entry) => sum + JSON.stringify(entry).length + 1, 0);
        // Pay a proportional share of newly introduced dictionary entries.
        // Refuse fragments that increase the readable representation.
        if (JSON.stringify(candidate).length + allocation / Math.max(1, counts.get(JSON.stringify(fragment)) ?? 1)
          < JSON.stringify(encoded).length) encoded = candidate;
        else {
          table.length = oldLength;
          for (const key of ids.keys()) if (!oldKeys.has(key)) ids.delete(key);
        }
      }
    }
    // Intern children first so every dictionary edge points backward. Calculate
    // profitability from the encoded value, not its already-shared expansion.
    if (recursiveTable && depth > 0 && (count - 1) * JSON.stringify(encoded).length > count * 6 + 1) {
      const index = table.length;
      ids.set(key, index); table.push(encoded);
      return `@${index}`;
    }
    return encoded;
  };
  let result = items.map(value => encodeValue(value));
  if (recursiveTable) {
    const used = new Set();
    const mark = value => {
      if (exact(value, ['literal'])) return;
      if (isBatchReference(value)) {
        const index = Number(value.slice(1));
        if (!used.has(index)) {used.add(index); mark(table[index]);}
      } else if (Array.isArray(value)) value.forEach(mark);
      else if (isObject(value)) Object.values(value).forEach(mark);
    };
    result.forEach(mark);
    const mapping = new Map([...used].sort((a, b) => a - b).map((index, next) => [index, next]));
    const remap = value => {
      if (exact(value, ['literal'])) return value;
      if (isBatchReference(value)) return `@${mapping.get(Number(value.slice(1)))}`;
      if (Array.isArray(value)) return value.map(remap);
      if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, remap(item)]));
      return value;
    };
    result = result.map(remap);
    const retained = [...mapping.keys()].map(index => remap(table[index]));
    table.splice(0, table.length, ...retained);
    // Counts collected before encoding overestimate sharing after parent values
    // are interned. Remove entries whose actual incoming references do not pay
    // for their dictionary allocation. Keep literal markers opaque and every
    // remaining edge backward; no source or prepared byte is discarded.
    for (let pass = 0; pass < 512 && table.length; pass++) {
      const incoming = Array(table.length).fill(0);
      const count = value => {
        if (exact(value, ['literal'])) return;
        if (isBatchReference(value)) incoming[Number(value.slice(1))]++;
        else if (Array.isArray(value)) value.forEach(count);
        else if (isObject(value)) Object.values(value).forEach(count);
      };
      result.forEach(count); table.forEach(count);
      const inline = new Set(table.flatMap((value, index) => {
        const bytes = Buffer.byteLength(JSON.stringify(value)), uses = incoming[index];
        const reference = Buffer.byteLength(JSON.stringify(`@${index}`));
        return uses === 0 || bytes + 1 + uses * reference >= uses * bytes ? [index] : [];
      }));
      if (!inline.size) break;
      const mapping = new Map(table.flatMap((_, index) => inline.has(index) ? [] : [index])
        .map((index, next) => [index, next]));
      const rewrite = value => {
        if (exact(value, ['literal'])) return value;
        if (isBatchReference(value)) {
          const index = Number(value.slice(1));
          return inline.has(index) ? rewrite(table[index]) : `@${mapping.get(index)}`;
        }
        if (Array.isArray(value)) return value.map(rewrite);
        if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewrite(item)]));
        return value;
      };
      result = result.map(rewrite);
      const retained = [...mapping.keys()].map(index => rewrite(table[index]));
      table.splice(0, table.length, ...retained);
    }
  }
  if (table.length > 512) fail();
  return {items: result, values: table};
}

function restoreSourceValues(items, values, {recursiveTable = false, digestNotation = recursiveTable,
  compactReferences = false, referenceRadix = 10, shortOperators = false, inlineStrings = false,
  compactText = false, positional = false} = {}) {
  if (!Array.isArray(values) || values.length > 512) fail();
  let nodes = 0;
  const restore = (value, depth = 0, ceiling = values.length) => {
    if (depth > 32 || ++nodes > 8192) fail();
    if (inlineStrings && exact(value, ['n'])) {
      if (typeof value.n !== 'number' || !Number.isFinite(value.n) || value.n >= 0) fail();
      return value.n;
    }
    if (inlineStrings && typeof value === 'number' && value < 0) {
      const index = -value - 1;
      if (!Number.isSafeInteger(index) || index < 0 || index >= ceiling) fail();
      return restore(values[index], depth + 1, index);
    }
    if (inlineStrings && typeof value === 'string' && value.startsWith('=')) {
      let bytes = 0;
      const text = inlineTextParts(value, {compactText}).map(part => {
        if (typeof part !== 'string' && part.index >= ceiling) fail();
        const literal = typeof part === 'string' ? part : restore(values[part.index], depth + 1, part.index);
        if (typeof literal !== 'string') fail();
        bytes += Buffer.byteLength(literal);
        if (bytes > 65536) fail();
        return literal;
      }).join('');
      return text;
    }
    if (shortOperators && isObject(value)) {
      for (const [short, long] of [['l', 'literal'], ['o', 'object'], ['d', 'delta'], ['p', 'parts'], ['j', 'json']]) {
        if (exact(value, [short])) {value = {[long]: value[short]}; break;}
      }
    }
    const reference = !inlineStrings && (referenceRadix === 36 ? typeof value === 'string' && /^@[0-9a-z]+$/.test(value) : isBatchReference(value));
    if (recursiveTable || compactReferences ? reference : exact(value, ['are_shared_value'])) {
      const index = recursiveTable || compactReferences ? Number.parseInt(value.slice(1), referenceRadix) : value.are_shared_value;
      if (!Number.isSafeInteger(index) || index < 0 || index >= ceiling) fail();
      if (referenceRadix === 36 && index.toString(36) !== value.slice(1)) fail();
      return recursiveTable ? restore(values[index], depth + 1, index) : copy(values[index]);
    }
    if (recursiveTable && exact(value, ['literal'])) return copy(value.literal);
    if (digestNotation && isDigestNotation(value)) {
      const bytes = Buffer.from(value.slice(1), 'base64url');
      if (bytes.length !== 32 || bytes.toString('base64url') !== value.slice(1)) fail();
      return bytes.toString('hex');
    }
    if (recursiveTable && exact(value, ['delta'])) {
      if (!Array.isArray(value.delta) || value.delta.length !== 2 || !Array.isArray(value.delta[1])
        || value.delta[1].length % 2 || value.delta[1].length > 256) fail();
      const base = restore(value.delta[0], depth + 1, ceiling);
      if (!isObject(base)) fail();
      const keys = Object.keys(base), seen = new Set();
      for (let i = 0; i < value.delta[1].length; i += 2) {
        const index = value.delta[1][i];
        if (!Number.isSafeInteger(index) || index < 0 || index >= keys.length || seen.has(index)) fail();
        seen.add(index);
        Object.defineProperty(base, keys[index], {value: restore(value.delta[1][i + 1], depth + 1, ceiling),
          enumerable: true, writable: true, configurable: true});
      }
      return base;
    }
    if ((recursiveTable || positional) && exact(value, ['object'])) {
      if (!Array.isArray(value.object) || value.object.length !== 2) fail();
      const [keys, fields] = value.object.map(part => restore(part, depth + 1, ceiling));
      if (!Array.isArray(keys) || !Array.isArray(fields) || keys.length !== fields.length
        || keys.length > 128 || keys.some(key => typeof key !== 'string') || new Set(keys).size !== keys.length) fail();
      return Object.fromEntries(keys.map((key, i) => [key, fields[i]]));
    }
    if (exact(value, [recursiveTable ? 'parts' : 'are_string_parts'])) {
      const sourceParts = value[recursiveTable ? 'parts' : 'are_string_parts'];
      if (!Array.isArray(sourceParts) || sourceParts.length > 4096) fail();
      const parts = sourceParts.map(part => restore(part, depth + 1, ceiling));
      if (parts.some(part => typeof part !== 'string')) fail();
      const text = parts.join('');
      if (Buffer.byteLength(text) > 65536) fail();
      return text;
    }
    if (exact(value, [recursiveTable ? 'json' : 'are_json_string'])) {
      const text = JSON.stringify(restore(value[recursiveTable ? 'json' : 'are_json_string'], depth + 1, ceiling));
      if (Buffer.byteLength(text) > 65536) fail();
      return text;
    }
    if (Array.isArray(value)) return value.map(item => restore(item, depth + 1, ceiling));
    if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, restore(item, depth + 1, ceiling)]));
    return value;
  };
  const result = items.map(value => restore(value));
  // Expansion is internal integrity verification, never a larger wire limit.
  if (Buffer.byteLength(JSON.stringify(result)) > 65536) fail();
  return result;
}

// A bounded, readable fallback for batches that still exceed the existing cap.
// Literal words remain on the wire; templates concatenate them with backward
// dictionary references. No binary/opaque content compression or scope omission.
const BATCH_VALUE_FIELDS = ['selected_items', 'context_template', 'request_contexts', 'shared_plan', 'shared_values'];
const shortReference = value => typeof value === 'string' && /^@[0-9a-z]+$/.test(value);
const inlineText = value => typeof value === 'string' && value.startsWith('=');
const opaqueLiteral = value => exact(value, ['l']);
const jsonBytes = value => Buffer.byteLength(JSON.stringify(value));
function inlineTextParts(value, {compactText = false} = {}) {
  const parts = [];
  let literal = '';
  for (let i = 1; i < value.length;) {
    if (value[i] !== '@') {literal += value[i++]; continue;}
    if (value[i + 1] === '@') {literal += '@'; i += 2; continue;}
    if (compactText) {
      const extended = value[i + 1] === '+';
      const id = extended ? value.slice(i + 2, i + 4) : value[i + 1];
      const index = extended ? Number.parseInt(id, 36) : TEXT_REFERENCE_ALPHABET.indexOf(id);
      if (!Number.isSafeInteger(index) || index < 0 || index >= 512
        || extended && (!/^[0-9a-z]{2}$/.test(id) || index < 62 || index.toString(36).padStart(2, '0') !== id)) fail();
      if (literal) {parts.push(literal); literal = '';}
      parts.push({index}); i += extended ? 4 : 2;
      if (parts.length > 4096) fail();
      continue;
    }
    const end = value.indexOf(';', i + 1), id = value.slice(i + 1, end);
    if (end < 0 || !/^[0-9a-z]+$/.test(id)) fail();
    const index = Number.parseInt(id, 36);
    if (!Number.isSafeInteger(index) || index < 0 || index >= 512 || index.toString(36) !== id) fail();
    if (literal) {parts.push(literal); literal = '';}
    parts.push({index}); i = end + 1;
    if (parts.length > 4096) fail();
  }
  if (literal) parts.push(literal);
  return parts;
}
const renderInlineText = (parts, {compactText = false} = {}) => '=' + parts.map(part => typeof part === 'string'
  ? part.replaceAll('@', '@@') : !compactText ? `@${part.index.toString(36)};`
    : part.index < 62 ? `@${TEXT_REFERENCE_ALPHABET[part.index]}` : `@+${part.index.toString(36).padStart(2, '0')}`).join('');

function factorReadableBatchStrings(batch) {
  let compactText = false;
  // Parsing unchanged templates for every candidate dominates synchronous
  // dispatch work. Cache only within one pass and one grammar, with explicit
  // entry/key-byte bounds; returned parts are never mutated by this encoder.
  const parsedTexts = new Map();
  let parsedTextBytes = 0;
  const parseText = value => {
    if (parsedTexts.has(value)) return parsedTexts.get(value);
    const parts = inlineTextParts(value, {compactText});
    const bytes = Buffer.byteLength(value);
    if (parsedTexts.size < 512 && parsedTextBytes + bytes <= 65536) {
      parsedTexts.set(value, parts); parsedTextBytes += bytes;
    }
    return parts;
  };
  const renderText = parts => renderInlineText(parts, {compactText});
  const walk = (value, string, object) => {
    if (opaqueLiteral(value)) return value;
    if (typeof value === 'string') return string(value);
    if (Array.isArray(value)) return value.map(item => walk(item, string, object));
    if (isObject(value)) {
      const result = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, walk(item, string, object)]));
      return object ? object(result) : result;
    }
    return value;
  };
  const compact = current => {
    if (compactText) {
      // Reorder only the new phrase subgraph, never the original dictionary.
      // Later phrases can factor earlier phrases, so frequency alone is unsafe:
      // choose only entries whose dependencies have already been placed.
      const leaves = current.shared_values.length - batch.shared_values.length;
      const incoming = Array(current.shared_values.length).fill(0);
      const dependencies = Array.from({length: leaves}, () => new Set());
      const reference = (index, consumer) => {
        if (consumer === null) incoming[index]++;
        if (consumer !== null) {
          if (index >= consumer) fail();
          dependencies[consumer].add(index);
        }
      };
      const count = (value, consumer = null) => {
        if (opaqueLiteral(value)) return;
        if (shortReference(value)) reference(Number.parseInt(value.slice(1), 36), consumer);
        else if (inlineText(value)) parseText(value).forEach(part => {if (typeof part !== 'string') reference(part.index, consumer);});
        else if (Array.isArray(value)) value.forEach(part => count(part, consumer));
        else if (isObject(value)) Object.values(value).forEach(part => count(part, consumer));
      };
      BATCH_VALUE_FIELDS.forEach(key => count(current[key]));
      current.shared_values.slice(0, leaves).forEach((value, index) => count(value, index));
      const order = [], placed = new Set();
      while (order.length < leaves) {
        const ready = Array.from({length: leaves}, (_, i) => i).filter(index => !placed.has(index)
          && [...dependencies[index]].every(dependency => placed.has(dependency)))
          .sort((a, b) => incoming[b] - incoming[a] || a - b);
        if (!ready.length) fail();
        placed.add(ready[0]); order.push(ready[0]);
      }
      order.push(...Array.from({length: batch.shared_values.length}, (_, i) => leaves + i));
      const mapping = new Map(order.map((old, index) => [old, index]));
      const rewrite = value => {
        if (opaqueLiteral(value)) return value;
        if (shortReference(value)) return `@${mapping.get(Number.parseInt(value.slice(1), 36)).toString(36)}`;
        if (inlineText(value)) return renderText(parseText(value).map(part => typeof part === 'string' ? part : {index: mapping.get(part.index)}));
        if (Array.isArray(value)) return value.map(rewrite);
        if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewrite(item)]));
        return value;
      };
      const values = current.shared_values;
      current = {...current};
      BATCH_VALUE_FIELDS.forEach(key => {current[key] = rewrite(current[key]);});
      current.shared_values = order.map(index => rewrite(values[index]));
    }
    const convert = value => {
      if (opaqueLiteral(value) || inlineText(value)) return value;
      if (shortReference(value)) return -(Number.parseInt(value.slice(1), 36) + 1);
      if (typeof value === 'number' && value < 0) return {n: value};
      if (Array.isArray(value)) return value.map(convert);
      if (isObject(value)) {
        if (exact(value, ['n'])) return {o: [['n'], [convert(value.n)]]};
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, convert(item)]));
      }
      return value;
    };
    const result = {...current, projection_rules: compactText ? COMPACT_TEXT_BATCH_RULES : INLINE_BATCH_RULES};
    BATCH_VALUE_FIELDS.forEach(key => {result[key] = convert(current[key]);});
    return result;
  };
  let current = {...batch};
  BATCH_VALUE_FIELDS.forEach(key => {current[key] = walk(batch[key], value => inlineText(value) ? {l: value} : value, value => {
    if (!exact(value, ['p']) || !Array.isArray(value.p)) return value;
    const parts = [];
    for (const part of value.p) {
      if (shortReference(part)) parts.push({index: Number.parseInt(part.slice(1), 36)});
      else if (inlineText(part)) parts.push(...parseText(part));
      else if (typeof part === 'string') parts.push(part);
      else return value;
    }
    return renderText(parts);
  });});
  for (let pass = 0; pass <= 96; pass++) {
    parsedTexts.clear(); parsedTextBytes = 0;
    const candidate = compact(current);
    if (jsonBytes(candidate) <= 32768) return candidate;
    if (pass === 96 || current.shared_values.length >= 512) break;
    const texts = [];
    BATCH_VALUE_FIELDS.forEach(key => walk(current[key], value => {
      if (inlineText(value)) parseText(value).forEach(part => {if (typeof part === 'string') texts.push(part);});
      else if (!shortReference(value) && !isDigestNotation(value)) texts.push(value);
      return value;
    }));
    const pool = new Map();
    for (const text of texts) {
      const words = [...text.matchAll(compactText ? /[\p{L}\p{N}_]+|[^\p{L}\p{N}_]+/gu : /\S+\s*/gu)];
      for (let i = 0; i < words.length; i++) for (let n = 1; n <= 12 && i + n <= words.length; n++) {
        const phrase = text.slice(words[i].index, words[i + n - 1].index + words[i + n - 1][0].length);
        if (phrase.length > 256) break;
        if (phrase.length >= (compactText ? 4 : 6) && pool.size < 65536) pool.set(phrase, (pool.get(phrase) ?? 0) + 1);
      }
    }
    for (const reverse of [false, true]) {
      const sorted = [...new Set(texts)].map(text => reverse ? [...text].reverse().join('') : text).sort();
      for (let i = 1; i < sorted.length; i++) {
        let n = 0;
        while (n < sorted[i].length && n < sorted[i - 1].length && sorted[i][n] === sorted[i - 1][n]) n++;
        // Never cut a Unicode surrogate pair into unreadable literal fragments.
        if (n && /[\uD800-\uDBFF]/u.test(sorted[i][n - 1])) n--;
        if (n < 6 || n > 256) continue;
        const prefix = sorted[i].slice(0, n), phrase = reverse ? [...prefix].reverse().join('') : prefix;
        pool.set(phrase, texts.reduce((sum, text) => sum + text.split(phrase).length - 1, 0));
      }
    }
    const shortlist = [...pool].filter(([, count]) => count >= 2).map(([phrase, count]) => ({phrase,
      saving: (jsonBytes(phrase) - (compactText ? 2 : 7)) * count - jsonBytes(phrase) - (compactText ? 4 : 8)}))
      // The shorter grammar's frequency-aware ordering makes its whole-wire
      // trial expensive. Bound that trial frontier as well as the pass count.
      .filter(row => row.saving > 0).sort((a, b) => b.saving - a.saving).slice(0, compactText ? 24 : 96);
    let best = null;
    const currentBytes = compactText ? jsonBytes(compact(current)) : jsonBytes(current);
    // Every candidate prepends the same dictionary slot. Shift once per pass,
    // not once per phrase; candidate rewrites create their own containers.
    const shiftedValues = {};
    BATCH_VALUE_FIELDS.forEach(key => {shiftedValues[key] = walk(current[key], value => shortReference(value)
      ? `@${(Number.parseInt(value.slice(1), 36) + 1).toString(36)}`
      : inlineText(value) ? renderText(parseText(value).map(part => typeof part === 'string' ? part : {index: part.index + 1})) : value);});
    for (const {phrase} of shortlist) {
      const next = {...current};
      BATCH_VALUE_FIELDS.forEach(key => {
        next[key] = walk(shiftedValues[key], value => {
          if (shortReference(value) || !inlineText(value) && isDigestNotation(value)) return value;
          let changed = false;
          const parts = [];
          for (const part of inlineText(value) ? parseText(value) : [value]) {
            if (typeof part !== 'string' || !part.includes(phrase)) {parts.push(part); continue;}
            changed = true;
            part.split(phrase).forEach((literal, index) => {
              if (index) parts.push({index: 0});
              if (literal) parts.push(literal);
            });
          }
          return changed ? renderText(parts) : value;
        });
      });
      next.shared_values.unshift(inlineText(phrase) || shortReference(phrase) || isDigestNotation(phrase) ? {l: phrase} : phrase);
      const bytes = compactText ? jsonBytes(compact(next)) : jsonBytes(next);
      if (bytes < currentBytes && (!best || bytes < best.bytes)) best = {next, bytes};
    }
    if (!best && !compactText) {
      // Preserve the earlier representation whenever it fits. Switch only
      // after its greedy search is exhausted, within the same 96-pass budget.
      BATCH_VALUE_FIELDS.forEach(key => {current[key] = walk(current[key], value => inlineText(value)
        ? renderInlineText(inlineTextParts(value), {compactText: true}) : value);});
      compactText = true;
      continue;
    }
    if (!best) break;
    current = best.next;
  }
  // Retain the best attempted representation for an exact numeric refusal,
  // never as permission to send a larger or partial batch.
  const candidate = compact(current);
  return jsonBytes(candidate) < jsonBytes(batch) ? candidate : null;
}

export function compactDshPlannedModelContext(context, {projection_rules} = {}) {
  const automatic = projection_rules === undefined;
  projection_rules ??= SINGLE_RULES;
  if (![SINGLE_RULES, LEGACY_SINGLE_RULES, SINGLE_LEARNING_RULES, SINGLE_EXTENDED_RULES, SINGLE_EXTENDED_LEARNING_RULES].includes(projection_rules)) fail();
  if (!exact(context, ['schema_version', 'context_envelope_digest', 'route_id', 'selected_items', 'objective'])
    || context.schema_version !== 'are.dsh-web-model-context/v2'
    || !verifyReasoningPlanContext(context.objective?.plan_context).ok
    || !verifyRequirementSnapshot(context.objective?.requirement_snapshot)) fail();
  const compact = copy(context), shared_plan = compact.objective.plan_context;
  const ids = new Map(shared_plan.feature_obligations.map(row => [row.summary, row.obligation_id]));
  delete compact.objective.plan_context;
  compact.objective.requirement_snapshot.requirements = compact.objective.requirement_snapshot.requirements
    .map(value => ids.has(value) ? [ids.get(value)] : value);
  compact.schema_version = 'are.dsh-web-model-context/v3';
  const learningRules = [SINGLE_LEARNING_RULES, SINGLE_EXTENDED_LEARNING_RULES].includes(projection_rules);
  const extendedRules = projection_rules === SINGLE_EXTENDED_RULES;
  const positional = extendedRules || projection_rules === SINGLE_EXTENDED_LEARNING_RULES;
  const sharedRules = learningRules || extendedRules;
  if (learningRules && !isObject(compact.objective.learning_context)) fail();
  if (extendedRules && Object.hasOwn(compact.objective, 'learning_context')) fail();
  const sources = shareSourceValues([...compact.selected_items, ...(sharedRules ? [compact.objective, shared_plan] : [])],
    {segments: sharedRules, digestNotation: sharedRules, compactReferences: sharedRules, positional});
  compact.selected_items = sharedRules ? sources.items.slice(0, -2) : sources.items;
  if (sharedRules) compact.objective = sources.items.at(-2);
  Object.assign(compact, {shared_plan: sharedRules ? sources.items.at(-1) : shared_plan, projection_rules,
    shared_values: sources.values,
    expanded_context_digest: wireDigest(JSON.stringify(context))});
  if (Buffer.byteLength(JSON.stringify(compact)) > 32768) {
    // Preserve earlier prepared bytes unless the existing representation fails.
    // The explicit variant shares readable literal values across the objective
    // and sources, retaining every source, objective and requirement. Select
    // the learning or non-learning contract without inventing a learning view.
    if (automatic) {
      if (!isObject(context.objective.learning_context)) return compactDshPlannedModelContext(context,
        {projection_rules: SINGLE_EXTENDED_RULES});
      try {return compactDshPlannedModelContext(context, {projection_rules: SINGLE_LEARNING_RULES});}
      catch (error) {
        if (error.message !== 'dsh-web.model-context-too-large') throw error;
        return compactDshPlannedModelContext(context, {projection_rules: SINGLE_EXTENDED_LEARNING_RULES});
      }
    }
    throw Object.assign(new Error('dsh-web.model-context-too-large'), {size_diagnostic: {
      kind: 'model-context-over-budget', expanded_bytes: Buffer.byteLength(JSON.stringify(context)),
      compact_bytes: Buffer.byteLength(JSON.stringify(compact)), limit_bytes: 32768}});
  }
  return compact;
}

export function reconstructDshPlannedModelContext(compact) {
  if (Buffer.byteLength(JSON.stringify(compact) ?? '') > 32768
    || !exact(compact, ['schema_version', 'context_envelope_digest', 'route_id', 'selected_items',
      'objective', 'shared_plan', 'projection_rules', 'shared_values', 'expanded_context_digest'])
    || compact.schema_version !== 'are.dsh-web-model-context/v3' || ![SINGLE_RULES, LEGACY_SINGLE_RULES, SINGLE_LEARNING_RULES, SINGLE_EXTENDED_RULES, SINGLE_EXTENDED_LEARNING_RULES].includes(compact.projection_rules)
    || ![SINGLE_LEARNING_RULES, SINGLE_EXTENDED_RULES, SINGLE_EXTENDED_LEARNING_RULES].includes(compact.projection_rules) && !verifyReasoningPlanContext(compact.shared_plan).ok
    || !Array.isArray(compact.selected_items) || compact.selected_items.length > 64) fail();
  const {shared_plan: encoded_plan, shared_values, projection_rules: _rules, expanded_context_digest, ...context} = copy(compact);
  let shared_plan = encoded_plan;
  context.schema_version = 'are.dsh-web-model-context/v2';
  const learningRules = [SINGLE_LEARNING_RULES, SINGLE_EXTENDED_LEARNING_RULES].includes(compact.projection_rules);
  const extendedRules = compact.projection_rules === SINGLE_EXTENDED_RULES;
  const positional = extendedRules || compact.projection_rules === SINGLE_EXTENDED_LEARNING_RULES;
  const sharedRules = learningRules || extendedRules;
  const restored = restoreSourceValues([...context.selected_items, ...(sharedRules ? [context.objective, encoded_plan] : [])], shared_values,
    {digestNotation: sharedRules, compactReferences: sharedRules, positional});
  context.selected_items = sharedRules ? restored.slice(0, -2) : restored;
  if (sharedRules) {
    context.objective = restored.at(-2);
    shared_plan = restored.at(-1);
    if (!verifyReasoningPlanContext(shared_plan).ok) fail();
    if (learningRules && !isObject(context.objective?.learning_context)) fail();
    if (extendedRules && (!isObject(context.objective) || Object.hasOwn(context.objective, 'learning_context'))) fail();
  }
  if (!isObject(context.objective) || Object.hasOwn(context.objective, 'plan_context')) fail();
  const values = new Map(shared_plan.feature_obligations.map(row => [row.obligation_id, row.summary]));
  const snapshot = context.objective.requirement_snapshot;
  if (!isObject(snapshot) || !Array.isArray(snapshot.requirements) || snapshot.requirements.length > 64) fail();
  snapshot.requirements = snapshot.requirements.map(value => {
    if (typeof value === 'string') return value;
    if (!Array.isArray(value) || value.length !== 1 || !values.has(value[0])) fail();
    return values.get(value[0]);
  });
  if (!verifyRequirementSnapshot(snapshot)) fail();
  context.objective.plan_context = shared_plan;
  if (wireDigest(JSON.stringify(context)) !== expanded_context_digest) fail();
  return context;
}

// Replace a whole parent when its key order changes. Otherwise replacements
// retain the original insertion order, including nested snapshot fields.
function replacements(base, next, depth = 0) {
  if (depth > 16) fail();
  if (JSON.stringify(base) === JSON.stringify(next)) return {fields: {}};
  if (isObject(base) && isObject(next)
    && JSON.stringify(Object.keys(base)) === JSON.stringify(Object.keys(next))) {
    const changed = {fields: Object.fromEntries(Object.keys(base)
      .filter(key => JSON.stringify(base[key]) !== JSON.stringify(next[key]))
      .map(key => [key, replacements(base[key], next[key], depth + 1)]))};
    const whole = {replace: next};
    return JSON.stringify(whole).length < JSON.stringify(changed).length ? whole : changed;
  }
  return {replace: next};
}

function applyReplacements(base, changes, depth = 0, budget = {nodes: 0}) {
  if (depth > 16 || ++budget.nodes > 512) fail();
  if (exact(changes, ["replace"])) return copy(changes.replace);
  if (!exact(changes, ["fields"]) || !isObject(changes.fields) || !isObject(base)) fail();
  const value = copy(base);
  for (const [key, change] of Object.entries(changes.fields)) {
    if (!key || Buffer.byteLength(key) > 256 || !Object.hasOwn(value, key)) fail();
    Object.defineProperty(value, key, {value: applyReplacements(value[key], change, depth + 1, budget),
      enumerable: true, writable: true, configurable: true});
  }
  return value;
}

function encode(context, plan) {
  const encoded = copy(context);
  if (JSON.stringify(context.objective?.plan_context) !== JSON.stringify(plan)) fail();
  delete encoded.objective.plan_context;
  const ids = new Map(plan.feature_obligations.map(item => [item.summary, item.obligation_id]));
  const snapshot = encoded.objective.requirement_snapshot;
  if (!verifyRequirementSnapshot(snapshot)) fail();
  snapshot.requirements = snapshot.requirements.map(text => ids.has(text)
    ? [ids.get(text)] : text);
  encoded.selected_items = encoded.selected_items.map(item => item.item_digest);
  return encoded;
}

function decode(encoded, plan, byDigest) {
  const context = copy(encoded);
  if (!exact(context, ["schema_version", "context_envelope_digest", "route_id", "selected_items", "objective"])
    || context.schema_version !== "are.dsh-web-model-context/v2"
    || !isObject(context.objective) || Object.hasOwn(context.objective, "plan_context")
    || !Array.isArray(context.selected_items) || context.selected_items.length > 64) fail();
  context.selected_items = context.selected_items.map(id => {
    if (!byDigest.has(id)) fail();
    return copy(byDigest.get(id));
  });
  const values = new Map(plan.feature_obligations.map(item => [item.obligation_id, item.summary]));
  const snapshot = context.objective.requirement_snapshot;
  if (!isObject(snapshot) || !Array.isArray(snapshot.requirements) || snapshot.requirements.length > 64) fail();
  snapshot.requirements = snapshot.requirements.map(value => {
    if (typeof value === "string") return value;
    if (!Array.isArray(value) || value.length !== 1 || !values.has(value[0])) fail();
    return values.get(value[0]);
  });
  if (!verifyRequirementSnapshot(snapshot)) fail();
  // The closed planned projection emits the plan as its last field. Refuse
  // any input that cannot be exactly reconstructed with that source order.
  context.objective.plan_context = copy(plan);
  return context;
}

/** Structural references, never compression requiring tools or omitted text.
 * All plan/source/requirement values remain readable in the system context.
 * Each replacement tree is relative to the template, not the preceding row;
 * each row remains a separate prepared request, not one merged objective.
 */
export function composeDshPlannedModelContextBatch(modelContexts) {
  if (!Array.isArray(modelContexts) || modelContexts.length < 2 || modelContexts.length > 16
    || modelContexts.some(value => typeof value !== "string" || Buffer.byteLength(value) > 32768)) fail();
  const originals = modelContexts.map(value => JSON.parse(value));
  let compactRows = originals.some(context => context.schema_version === 'are.dsh-web-model-context/v3');
  const contexts = originals.map(context => context.schema_version === 'are.dsh-web-model-context/v3'
    ? reconstructDshPlannedModelContext(context) : context);
  const plan = contexts[0].objective?.plan_context;
  if (!verifyReasoningPlanContext(plan).ok) fail();
  const items = new Map();
  for (const context of contexts) {
    if (context.schema_version !== "are.dsh-web-model-context/v2" || !Array.isArray(context.selected_items)) fail();
    for (const item of context.selected_items) {
      if (typeof item?.item_digest !== "string"
        || items.has(item.item_digest) && JSON.stringify(items.get(item.item_digest)) !== JSON.stringify(item)) fail();
      items.set(item.item_digest, item);
    }
  }
  const template = encode(contexts[0], plan);
  const batch = {schema_version: compactRows ? 'are.dsh-web-model-context-batch/v3' : SCHEMA, context_encoding: ENCODING,
    projection_rules: "Rows are separate requests, not completion or authority. Apply each replacement tree to the template. Source IDs resolve in selected_items; [obligation_id] requirement entries resolve to shared_plan.feature_obligations summaries. Restore shared_plan as objective.plan_context.",
    shared_plan: plan, selected_items: [...items.values()], context_template: template,
    request_contexts: contexts.map((context, index) => ({model_context_digest: wireDigest(modelContexts[index]),
      ...(compactRows ? {source_context_schema: originals[index].schema_version} : {}),
      ...(originals[index].schema_version === 'are.dsh-web-model-context/v3'
        && originals[index].projection_rules === LEGACY_SINGLE_RULES ? {source_rules_version: 'legacy'} : {}),
      ...(originals[index].schema_version === 'are.dsh-web-model-context/v3'
        && originals[index].projection_rules === SINGLE_LEARNING_RULES ? {source_rules_version: 'learning'} : {}),
      ...(originals[index].schema_version === 'are.dsh-web-model-context/v3'
        && originals[index].projection_rules === SINGLE_EXTENDED_RULES ? {source_rules_version: 'extended'} : {}),
      ...(originals[index].schema_version === 'are.dsh-web-model-context/v3'
        && originals[index].projection_rules === SINGLE_EXTENDED_LEARNING_RULES ? {source_rules_version: 'learning-extended'} : {}),
      replacements: replacements(template, encode(context, plan))}))};
  // Even individually bounded readable v2 contexts can overflow in combination,
  // e.g. a full parent plan plus three distinct scoped-learning views. Reuse the
  // same lossless readable representation without changing any prepared bytes.
  if (!compactRows && Buffer.byteLength(JSON.stringify(batch)) > 32768) {
    compactRows = true;
    batch.schema_version = 'are.dsh-web-model-context-batch/v3';
    batch.request_contexts.forEach((row, index) => {row.source_context_schema = originals[index].schema_version;});
  }
  if (compactRows) {
    const roots = [batch.selected_items, batch.context_template, batch.request_contexts, batch.shared_plan];
    const sources = shareSourceValues(roots, {segments: true, recursiveTable: true});
    [batch.selected_items, batch.context_template, batch.request_contexts, batch.shared_plan] = sources.items;
    batch.shared_values = sources.values;
    batch.projection_rules = BATCH_RULES;
    if (Buffer.byteLength(JSON.stringify(batch)) > 32768) {
      const convert = value => {
        if (exact(value, ['literal'])) return {l: value.literal};
        if (isBatchReference(value)) return `@${Number(value.slice(1)).toString(36)}`;
        if (typeof value === 'string' && /^@[0-9a-z]+$/.test(value)) return {l: value};
        if (Array.isArray(value)) return value.map(convert);
        if (isObject(value)) {
          for (const [long, short] of [['object', 'o'], ['delta', 'd'], ['parts', 'p'], ['json', 'j']]) {
            if (exact(value, [long])) return {[short]: convert(value[long])};
          }
          for (const name of ['l', 'o', 'd', 'p', 'j']) {
            if (exact(value, [name])) return {o: [[name], [convert(value[name])]]};
          }
          return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, convert(item)]));
        }
        return value;
      };
      [batch.selected_items, batch.context_template, batch.request_contexts, batch.shared_plan, batch.shared_values] =
        [batch.selected_items, batch.context_template, batch.request_contexts, batch.shared_plan, batch.shared_values].map(convert);
      batch.projection_rules = SHORT_BATCH_RULES;
      if (Buffer.byteLength(JSON.stringify(batch)) > 32768) {
        const readable = factorReadableBatchStrings(batch);
        if (readable) Object.assign(batch, readable);
      }
    }
  }
  if (Buffer.byteLength(JSON.stringify(batch)) > 32768) throw Object.assign(new Error("dsh-web.model-context-too-large"),
    {size_diagnostic: {kind: 'model-context-over-budget', expanded_bytes: modelContexts.reduce((sum, value) => sum + Buffer.byteLength(value), 0),
      compact_bytes: Buffer.byteLength(JSON.stringify(batch)), limit_bytes: 32768}});
  const recovered = reconstructDshPlannedModelContextBatch(batch);
  if (recovered.some((context, index) => JSON.stringify(context) !== modelContexts[index])) fail();
  return batch;
}

/** Integrity decoding for dispatch verification and private tests, not an
 * observer or a public browser admission/configuration API. */
export function reconstructDshPlannedModelContextBatch(batch) {
  const compactRows = batch?.schema_version === 'are.dsh-web-model-context-batch/v3';
  if (Buffer.byteLength(JSON.stringify(batch) ?? "") > 32768
    || !exact(batch, ["schema_version", "context_encoding", "projection_rules", "shared_plan",
    "selected_items", "context_template", "request_contexts", ...(compactRows ? ['shared_values'] : [])])
    || !compactRows && batch.schema_version !== SCHEMA || batch.context_encoding !== ENCODING
    || typeof batch.projection_rules !== "string" || Buffer.byteLength(batch.projection_rules) > 512
    || compactRows && ![BATCH_RULES, LEGACY_BATCH_RULES, SHORT_BATCH_RULES, INLINE_BATCH_RULES, COMPACT_TEXT_BATCH_RULES].includes(batch.projection_rules)
    || !compactRows && !verifyReasoningPlanContext(batch.shared_plan).ok
    || !Array.isArray(batch.selected_items) || batch.selected_items.length > 1024
    || !Array.isArray(batch.request_contexts) || batch.request_contexts.length < 2
    || batch.request_contexts.length > 16) fail();
  const byDigest = new Map();
  const [items, template, requests, sharedPlan] = compactRows
    ? restoreSourceValues([batch.selected_items, batch.context_template, batch.request_contexts, batch.shared_plan], batch.shared_values,
      {recursiveTable: true, digestNotation: batch.projection_rules !== LEGACY_BATCH_RULES,
        referenceRadix: batch.projection_rules === SHORT_BATCH_RULES ? 36 : 10,
        shortOperators: [SHORT_BATCH_RULES, INLINE_BATCH_RULES, COMPACT_TEXT_BATCH_RULES].includes(batch.projection_rules),
        inlineStrings: [INLINE_BATCH_RULES, COMPACT_TEXT_BATCH_RULES].includes(batch.projection_rules),
        compactText: batch.projection_rules === COMPACT_TEXT_BATCH_RULES})
    : [batch.selected_items, batch.context_template, batch.request_contexts, batch.shared_plan];
  if (!verifyReasoningPlanContext(sharedPlan).ok) fail();
  for (const item of items) {
    if (typeof item?.item_digest !== "string" || byDigest.has(item.item_digest)) fail();
    byDigest.set(item.item_digest, item);
  }
  return requests.map(row => {
    const legacyRules = compactRows && (batch.projection_rules === LEGACY_BATCH_RULES || row.source_rules_version === 'legacy');
    if (!exact(row, ["model_context_digest", "replacements", ...(compactRows ? ['source_context_schema'] : []),
      ...(Object.hasOwn(row, 'source_rules_version') ? ['source_rules_version'] : [])])) fail();
    if (Object.hasOwn(row, 'source_rules_version') && (!compactRows || row.source_context_schema !== 'are.dsh-web-model-context/v3'
      || !['legacy', 'learning', 'extended', 'learning-extended'].includes(row.source_rules_version)
      || batch.projection_rules === LEGACY_BATCH_RULES && ['learning', 'extended', 'learning-extended'].includes(row.source_rules_version))) fail();
    if (compactRows && !['are.dsh-web-model-context/v2', 'are.dsh-web-model-context/v3'].includes(row.source_context_schema)) fail();
    const expanded = decode(applyReplacements(template, row.replacements), sharedPlan, byDigest);
    const context = compactRows && row.source_context_schema === 'are.dsh-web-model-context/v3'
      ? compactDshPlannedModelContext(expanded, {projection_rules: row.source_rules_version === 'learning'
        ? SINGLE_LEARNING_RULES : row.source_rules_version === 'learning-extended' ? SINGLE_EXTENDED_LEARNING_RULES
          : row.source_rules_version === 'extended' ? SINGLE_EXTENDED_RULES
          : legacyRules ? LEGACY_SINGLE_RULES : SINGLE_RULES}) : expanded;
    if (wireDigest(JSON.stringify(context)) !== row.model_context_digest) fail();
    return context;
  });
}
