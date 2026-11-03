import {canonicalJson, digestValue, freezeResult, isRecord} from './canonical.mjs';
import {verifyReasoningPlanContext} from '../../reasoning-state-runtime/plan-context.mjs';
import {verifyRequirementSnapshot} from '../../request-intent-runtime/index.mjs';
import {COMPACT_NATIVE_CONTEXT_SCHEMA, COMPACT_NATIVE_MANIFEST_KEY, COMPACT_NATIVE_DATA_PREFIX,
  projectCompactNativeContextMessage, restoreCompactNativeContextMessage} from './compact-native-context-framing.mjs';
export {COMPACT_NATIVE_CONTEXT_SCHEMA, COMPACT_NATIVE_MANIFEST_KEY, COMPACT_NATIVE_DATA_PREFIX};

const KEY = 'cyberalchemy.are.objective';
const SHARED = 'are.codex-objective-fragment/v3';
const METHOD = 'plan-obligation-summary-indices/v1';
const MIXED = 'are.codex-objective-fragment/v4';
const MIXED_METHOD = 'plan-obligation-summary-indices-and-literals/v1';
export const NATIVE_CONTEXT_CHUNK_SCHEMA = 'are.native-context-chunk/v1';
export const NATIVE_CONTEXT_CHUNK_PREFIX = 'cyberalchemy.are.context-chunk.';
export const NATIVE_CONTEXT_MANIFEST_KEY = 'cyberalchemy.are.context-manifest';
export const NATIVE_CONTEXT_DATA_PREFIX = 'cyberalchemy.are.context-data.';
const FRAMING_V2 = 'are.native-context-manifest/v2';
export const MAX_NATIVE_CONTEXT_CHUNK_BYTES = 3000;
const MAX_CHUNKS = 128;
const SOURCES = new Set(['cyberalchemy.are.cache-affinity', 'cyberalchemy.are.context-basis',
  'cyberalchemy.are.context-delivery',
  'cyberalchemy.request-context', 'cyberalchemy.are.objective', 'cyberalchemy.are.request-intent',
  'cyberalchemy.are.objective-frontier', 'cyberalchemy.are.continuation']);
const invalid = () => {throw new TypeError('model-entry.shared-requirement-projection-invalid');};

// Representation only: identity, source refs, digests, order and every exact
// requirement survive reconstruction. Neither subset matching nor shared text
// asserts that a plan is authority or that objectives equal the whole plan.
export function expandPlanRequirementFragment(fragment, plan, threadRef) {
  if (!isRecord(fragment)) return invalid();
  let expanded = fragment;
  if ([SHARED, MIXED].includes(fragment.schema_version)) {
    const encoding = fragment.requirement_encoding;
    const indices = fragment.requirement_snapshot?.requirements;
    if (!verifyReasoningPlanContext(plan).ok || plan.thread_ref !== threadRef
      || !isRecord(encoding) || Object.keys(encoding).sort().join(',') !== 'method,plan_context_digest'
      || encoding.method !== (fragment.schema_version === MIXED ? MIXED_METHOD : METHOD)
      || encoding.plan_context_digest !== plan.plan_context_digest
      || !Array.isArray(indices) || indices.length > 64 || new Set(indices).size !== indices.length
      || indices.some(index => fragment.schema_version === MIXED && typeof index === 'string'
        ? false : !Number.isSafeInteger(index) || index < 0 || index >= plan.feature_obligations.length)) return invalid();
    const {requirement_encoding: _encoding, ...material} = fragment;
    expanded = {...material, schema_version: 'are.codex-objective-fragment/v2',
      requirement_snapshot: {...fragment.requirement_snapshot,
        requirements: indices.map(index => typeof index === 'string' ? index : plan.feature_obligations[index].summary)}};
  }
  if (expanded.schema_version !== 'are.codex-objective-fragment/v2'
    || !verifyRequirementSnapshot(expanded.requirement_snapshot)
    || expanded.requirement_snapshot.objective_id !== expanded.active_objective?.objective_id
    || expanded.requirement_snapshot.objective_state_digest !== expanded.state_digest) return invalid();
  return freezeResult(expanded);
}

export function projectPlanRequirementMessage(message, plan) {
  const entry = message.params?.additionalContext?.[KEY];
  if (!entry) return message;
  let fragment;
  try {fragment = JSON.parse(entry.value);} catch {return invalid();}
  if (fragment.schema_version !== 'are.codex-objective-fragment/v2') return message;
  const expanded = expandPlanRequirementFragment(fragment, plan, message.params.threadId);
  if (!verifyReasoningPlanContext(plan).ok || plan.thread_ref !== message.params.threadId) return invalid();
  const indices = expanded.requirement_snapshot.requirements.map(text => {
    const matches = plan.feature_obligations.flatMap((row, index) => row.summary === text ? [index] : []);
    return matches.length === 1 ? matches[0] : text;
  });
  // New/ambiguous requirements remain exact literals, never assumed plan items.
  // Keep v3 for all-index projections; v4 explicitly declares mixed entries.
  if (!indices.some(index => typeof index === 'number')) return message;
  const mixed = indices.some(index => typeof index === 'string');
  const shared = {...expanded, schema_version: mixed ? MIXED : SHARED,
    requirement_snapshot: {...expanded.requirement_snapshot, requirements: indices},
    requirement_encoding: {method: mixed ? MIXED_METHOD : METHOD, plan_context_digest: plan.plan_context_digest}};
  const value = canonicalJson(shared);
  if (Buffer.byteLength(value) >= Buffer.byteLength(entry.value)) return message;
  if (canonicalJson(expandPlanRequirementFragment(shared, plan, message.params.threadId)) !== canonicalJson(expanded)) return invalid();
  return freezeResult({...message, params: {...message.params, additionalContext: {
    ...message.params.additionalContext, [KEY]: {...entry, value},
  }}});
}

// Native additionalContext is individually truncated by the host. This opt-in
// framing preserves complete application values without raising the semantic
// budget. Every JSON frame is small, human-readable and self-identifying.
export function projectNativeContextMessage(message, {framing_schema = NATIVE_CONTEXT_CHUNK_SCHEMA} = {}) {
  if (framing_schema === COMPACT_NATIVE_CONTEXT_SCHEMA) return projectCompactNativeContextMessage(message);
  if (hasCompactNativeFrames(message)) return invalid();
  if (framing_schema === FRAMING_V2) return projectNativeTextContext(message);
  if (framing_schema !== NATIVE_CONTEXT_CHUNK_SCHEMA) return invalid();
  const context = message.params?.additionalContext;
  if (!isRecord(context)) return message;
  const projected = {};
  let sequence = 0;
  for (const [source_key, entry] of Object.entries(context)) {
    if (source_key.startsWith(NATIVE_CONTEXT_CHUNK_PREFIX) || source_key.startsWith(NATIVE_CONTEXT_DATA_PREFIX)
      || source_key === NATIVE_CONTEXT_MANIFEST_KEY) return invalid();
    if (!isRecord(entry) || entry.kind !== 'application' || typeof entry.value !== 'string') return invalid();
    if (Buffer.byteLength(entry.value) <= MAX_NATIVE_CONTEXT_CHUNK_BYTES) {projected[source_key] = entry; continue;}
    if (!SOURCES.has(source_key) || Buffer.byteLength(entry.value) > 262144) return invalid();
    const base = {schema_version: NATIVE_CONTEXT_CHUNK_SCHEMA, source_key,
      source_value_digest: digestValue(entry.value), chunk_index: 127, chunk_count: 128, text: ''};
    const capacity = MAX_NATIVE_CONTEXT_CHUNK_BYTES - Buffer.byteLength(canonicalJson(base));
    const texts = [];
    let text = '', bytes = 0;
    for (const character of entry.value) {
      const cost = Buffer.byteLength(JSON.stringify(character)) - 2;
      if (bytes + cost > capacity) {texts.push(text); text = ''; bytes = 0;}
      text += character; bytes += cost;
    }
    if (text) texts.push(text);
    if (texts.length > MAX_CHUNKS || sequence + texts.length > MAX_CHUNKS) return invalid();
    for (const [chunk_index, text] of texts.entries()) {
      const value = canonicalJson({...base, chunk_index, chunk_count: texts.length, text});
      if (Buffer.byteLength(value) > MAX_NATIVE_CONTEXT_CHUNK_BYTES) return invalid();
      projected[NATIVE_CONTEXT_CHUNK_PREFIX + String(sequence++).padStart(4, '0')] = {kind: 'application', value};
    }
  }
  const result = freezeResult({...message, params: {...message.params, additionalContext: projected}});
  if (canonicalJson(restoreNativeContextMessage(result)) !== canonicalJson(message)) return invalid();
  return result;
}

export function restoreNativeContextMessage(message, {framing_schema = NATIVE_CONTEXT_CHUNK_SCHEMA} = {}) {
  if (framing_schema === COMPACT_NATIVE_CONTEXT_SCHEMA) return restoreCompactNativeContextMessage(message);
  if (hasCompactNativeFrames(message)) return invalid();
  if (framing_schema === FRAMING_V2) return restoreNativeTextContext(message);
  if (framing_schema !== NATIVE_CONTEXT_CHUNK_SCHEMA) return invalid();
  const context = message.params?.additionalContext;
  if (!isRecord(context)) return message;
  if (Object.hasOwn(context, NATIVE_CONTEXT_MANIFEST_KEY)
    || Object.keys(context).some(key => key.startsWith(NATIVE_CONTEXT_DATA_PREFIX))) return invalid();
  const restored = {}, groups = new Map();
  let count = 0;
  for (const [key, entry] of Object.entries(context)) {
    if (!key.startsWith(NATIVE_CONTEXT_CHUNK_PREFIX)) {restored[key] = entry; continue;}
    if (!/^cyberalchemy\.are\.context-chunk\.\d{4}$/.test(key) || ++count > MAX_CHUNKS
      || entry?.kind !== 'application' || typeof entry.value !== 'string'
      || Buffer.byteLength(entry.value) > MAX_NATIVE_CONTEXT_CHUNK_BYTES) return invalid();
    let row;
    try {row = JSON.parse(entry.value);} catch {return invalid();}
    if (!isRecord(row) || Object.keys(row).sort().join(',') !== 'chunk_count,chunk_index,schema_version,source_key,source_value_digest,text'
      || row.schema_version !== NATIVE_CONTEXT_CHUNK_SCHEMA || !SOURCES.has(row.source_key)
      || !/^[0-9a-f]{64}$/.test(row.source_value_digest ?? '')
      || !Number.isSafeInteger(row.chunk_count) || row.chunk_count < 1 || row.chunk_count > MAX_CHUNKS
      || !Number.isSafeInteger(row.chunk_index) || row.chunk_index < 0 || row.chunk_index >= row.chunk_count
      || typeof row.text !== 'string' || !row.text) return invalid();
    const group = groups.get(row.source_key) ?? {digest: row.source_value_digest, count: row.chunk_count, parts: new Map()};
    if (group.digest !== row.source_value_digest || group.count !== row.chunk_count
      || group.parts.has(row.chunk_index)) return invalid();
    group.parts.set(row.chunk_index, row.text); groups.set(row.source_key, group);
  }
  for (const [key, group] of groups) {
    if (Object.hasOwn(restored, key) || group.parts.size !== group.count) return invalid();
    const value = Array.from({length: group.count}, (_, index) => group.parts.get(index)).join('');
    if (digestValue(value) !== group.digest || Buffer.byteLength(value) > 262144) return invalid();
    restored[key] = {kind: 'application', value};
  }
  return freezeResult({...message, params: {...message.params, additionalContext: restored}});
}

function hasCompactNativeFrames(message) {
  const context = message.params?.additionalContext;
  return isRecord(context) && Object.keys(context).some(key => key === COMPACT_NATIVE_MANIFEST_KEY || key.startsWith(COMPACT_NATIVE_DATA_PREFIX));
}

// V2 moves framing metadata out of raw application text. Outer RPC JSON still
// escapes the text once; no payload JSON is nested inside per-chunk JSON.
function projectNativeTextContext(message) {
  const context = message.params?.additionalContext;
  if (!isRecord(context)) return message;
  const projected = {}, sources = []; let sequence = 0;
  for (const [source_key, entry] of Object.entries(context)) {
    if (source_key.startsWith(NATIVE_CONTEXT_CHUNK_PREFIX) || source_key.startsWith(NATIVE_CONTEXT_DATA_PREFIX)
      || source_key === NATIVE_CONTEXT_MANIFEST_KEY || !isRecord(entry) || entry.kind !== 'application'
      || typeof entry.value !== 'string') return invalid();
    if (Buffer.byteLength(entry.value) <= MAX_NATIVE_CONTEXT_CHUNK_BYTES) {projected[source_key] = entry; continue;}
    if (!SOURCES.has(source_key) || Buffer.byteLength(entry.value) > 262144) return invalid();
    const chunks = []; let text = '', size = 0;
    for (const character of entry.value) {
      const cost = Buffer.byteLength(character);
      if (size + cost > MAX_NATIVE_CONTEXT_CHUNK_BYTES) {chunks.push(text); text = ''; size = 0;}
      text += character; size += cost;
    }
    if (text) chunks.push(text);
    if (sequence + chunks.length > MAX_CHUNKS) return invalid();
    const chunk_keys = chunks.map(value => {
      const key = NATIVE_CONTEXT_DATA_PREFIX + String(sequence++).padStart(4, '0');
      projected[key] = {kind: 'application', value}; return key;
    });
    sources.push({source_key, source_value_digest: digestValue(entry.value), chunk_keys});
  }
  const value = canonicalJson({schema_version: FRAMING_V2, sources});
  if (Buffer.byteLength(value) > MAX_NATIVE_CONTEXT_CHUNK_BYTES) return invalid();
  projected[NATIVE_CONTEXT_MANIFEST_KEY] = {kind: 'application', value};
  const result = freezeResult({...message, params: {...message.params, additionalContext: projected}});
  if (canonicalJson(restoreNativeContextMessage(result, {framing_schema: FRAMING_V2})) !== canonicalJson(message)) return invalid();
  return result;
}

function restoreNativeTextContext(message) {
  const context = message.params?.additionalContext;
  if (!isRecord(context)) return message;
  const entry = context[NATIVE_CONTEXT_MANIFEST_KEY];
  if (Object.keys(context).length > MAX_CHUNKS + SOURCES.size + 1) return invalid();
  if (!isRecord(entry) || Object.keys(entry).sort().join(',') !== 'kind,value' || entry.kind !== 'application'
    || typeof entry.value !== 'string' || Buffer.byteLength(entry.value) > MAX_NATIVE_CONTEXT_CHUNK_BYTES) return invalid();
  let manifest; try {manifest = JSON.parse(entry.value);} catch {return invalid();}
  if (!isRecord(manifest) || Object.keys(manifest).sort().join(',') !== 'schema_version,sources'
    || manifest.schema_version !== FRAMING_V2 || !Array.isArray(manifest.sources) || manifest.sources.length > SOURCES.size) return invalid();
  const rows = [], used = new Set(), sourceKeys = new Set();
  let totalBytes = Buffer.byteLength(entry.value) + Buffer.byteLength(NATIVE_CONTEXT_MANIFEST_KEY);
  for (const row of manifest.sources) {
    if (!isRecord(row) || Object.keys(row).sort().join(',') !== 'chunk_keys,source_key,source_value_digest'
      || !SOURCES.has(row.source_key) || sourceKeys.has(row.source_key) || Object.hasOwn(context, row.source_key)
      || typeof row.source_value_digest !== 'string' || !/^[a-f0-9]{64}$/.test(row.source_value_digest)
      || !Array.isArray(row.chunk_keys) || row.chunk_keys.length < 2 || row.chunk_keys.length > MAX_CHUNKS) return invalid();
    sourceKeys.add(row.source_key); const parts = []; let bytes = 0;
    for (const key of row.chunk_keys) {
      if (typeof key !== 'string' || key !== NATIVE_CONTEXT_DATA_PREFIX + String(used.size).padStart(4, '0')
        || used.has(key) || used.size >= MAX_CHUNKS) return invalid();
      const chunk = context[key];
      if (!isRecord(chunk) || Object.keys(chunk).sort().join(',') !== 'kind,value' || chunk.kind !== 'application'
        || typeof chunk.value !== 'string' || !chunk.value || Buffer.byteLength(chunk.value) > MAX_NATIVE_CONTEXT_CHUNK_BYTES) return invalid();
      bytes += Buffer.byteLength(chunk.value); totalBytes += Buffer.byteLength(chunk.value) + Buffer.byteLength(key);
      if (bytes > 262144 || totalBytes > 524288) return invalid();
      used.add(key); parts.push(chunk.value);
    }
    const value = parts.join('');
    if (bytes <= MAX_NATIVE_CONTEXT_CHUNK_BYTES || digestValue(value) !== row.source_value_digest) return invalid();
    rows.push([row.source_key, {kind: 'application', value}]);
  }
  for (const [key, item] of Object.entries(context)) {
    if (key.startsWith(NATIVE_CONTEXT_CHUNK_PREFIX) || key.startsWith(NATIVE_CONTEXT_DATA_PREFIX) && !used.has(key)) return invalid();
    if (key === NATIVE_CONTEXT_MANIFEST_KEY || used.has(key)) continue;
    if (!isRecord(item) || Object.keys(item).sort().join(',') !== 'kind,value' || item.kind !== 'application' || typeof item.value !== 'string'
      || Buffer.byteLength(item.value) > MAX_NATIVE_CONTEXT_CHUNK_BYTES) return invalid();
    totalBytes += Buffer.byteLength(key) + Buffer.byteLength(item.value);
    if (totalBytes > 524288) return invalid();
    rows.push([key, item]);
  }
  return freezeResult({...message, params: {...message.params, additionalContext: Object.fromEntries(rows)}});
}

// Open Questions: broader plan migration and objective admission remain owned
// by objective-requirements.mjs; this wire projection does not implement them.
