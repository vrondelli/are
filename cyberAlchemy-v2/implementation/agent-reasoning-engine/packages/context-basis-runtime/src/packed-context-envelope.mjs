import {canonicalJson, deepFreeze, digestValue, fail, isRecord} from './canonical.mjs';
import {packLosslessContext, restoreLosslessContext} from './lossless-context-packing.mjs';

export const PACKED_CONTEXT_ENVELOPE_SCHEMA = 'are.context-envelope/v2';
export const LOGICAL_CONTEXT_ENVELOPE_SCHEMA = 'are.context-envelope-logical/v1';
export const PACKED_CONTEXT_REPRESENTATION = 'owner-lossless/v1';
const MAX = 32768;
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const bytes = value => Buffer.byteLength(canonicalJson(value), 'utf8');
function keys(value, expected) {
  if (!isRecord(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  return Reflect.ownKeys(descriptors).length === expected.length
    && expected.every(key => Object.hasOwn(descriptors, key)
      && descriptors[key].enumerable && Object.hasOwn(descriptors[key], 'value'));
}
const logicalKeys = ['schema_version', 'request_digest', 'route_decision_digest', 'basis_digest',
  'request_selection_digest', 'view_id', 'view_lane', 'predecessor_view_id', 'source_epoch',
  'authority_posture', 'included_items', 'included_item_digests', 'exclusions', 'contradictions',
  'gaps', 'residue', 'selected_dependencies', 'source_snapshot', 'freshness_state', 'inline_bytes',
  'max_inline_bytes', 'compression_method', 'projection_reuse_receipt', 'claim_ceiling',
  'authority_effect', 'content_projection_digest', 'context_epoch_id'];

function validLogical(value) {
  if (!keys(value, logicalKeys) || value.schema_version !== LOGICAL_CONTEXT_ENVELOPE_SCHEMA
    || value.authority_effect !== 'none' || value.compression_method !== 'owner-lossless-table-prefix-no-summary'
    || !Number.isSafeInteger(value.max_inline_bytes) || value.max_inline_bytes < 1 || value.max_inline_bytes > MAX
    || !Array.isArray(value.included_items) || !value.included_items.every(isRecord) || !Array.isArray(value.included_item_digests)
    || !['exclusions', 'contradictions', 'gaps', 'residue', 'selected_dependencies', 'source_snapshot'].every(key => Array.isArray(value[key]))
    || !['request_digest', 'route_decision_digest', 'basis_digest', 'request_selection_digest', 'content_projection_digest'].every(key => hash(value[key]))
    || new Set(value.included_items.map(item => item.context_item_id)).size !== value.included_items.length
    || value.inline_bytes !== bytes(value.included_items)) return false;
  for (const item of value.included_items) {
    if (!isRecord(item)) return false;
    const {item_digest, ...material} = item;
    if (item.schema_version !== 'are.context-item/v1' || item.authority_effect !== 'none'
      || item.mandatory !== true || digestValue(material) !== item_digest) return false;
  }
  const projection = {schema_version: 'are.context-envelope-content-projection/v1',
    basis_digest: value.basis_digest, request_selection_digest: value.request_selection_digest,
    included_items: value.included_items, included_item_digests: value.included_item_digests,
    exclusions: value.exclusions, contradictions: value.contradictions, gaps: value.gaps,
    residue: value.residue, compression_method: value.compression_method, authority_effect: 'none'};
  const {context_epoch_id, ...material} = value;
  return canonicalJson(value.included_item_digests) === canonicalJson(value.included_items.map(item => item.item_digest))
    && digestValue(projection) === value.content_projection_digest
    && context_epoch_id === `context-epoch:${digestValue(material)}`;
}

// The logical record is evidence, never a v1 admitted envelope. Only the full
// physical v2 value is deliverable; no expanded items are emitted alongside it.
// Audit evidence is a separate portable owner read model, integrity-bound in
// the delivery header. It is not selected/model context or charged as such.
export function sealPackedContextEnvelope(logical) {
  try {
  const {included_items, ...evidence} = logical;
  const packed = packLosslessContext(included_items);
  if (!packed.ok) return packed;
  if (!validLogical(logical)) return fail('packed-context-envelope', ['context.packed-logical-invalid']);
  const value = {schema_version: PACKED_CONTEXT_ENVELOPE_SCHEMA,
    representation: PACKED_CONTEXT_REPRESENTATION, context_epoch_id: logical.context_epoch_id,
    packed: packed.value, packed_digest: packed.digest, expanded_digest: packed.expanded_digest,
    evidence_digest: digestValue(evidence),
    max_inline_bytes: logical.max_inline_bytes, authority_effect: 'none'};
  const inlineBytes = bytes(value);
  if (inlineBytes > logical.max_inline_bytes) return fail('packed-context-envelope', ['context.packed-envelope-budget-exceeded'],
    [{inline_bytes: inlineBytes, max_inline_bytes: logical.max_inline_bytes, expanded_bytes: packed.expanded_bytes}]);
  const result = {schema_version: PACKED_CONTEXT_ENVELOPE_SCHEMA, ok: true, value,
    evidence, digest: digestValue(value), inline_bytes: inlineBytes, expanded_bytes: bytes(logical), authority_effect: 'none'};
  const restored = restorePackedContextEnvelope(result, result.digest);
  return restored.ok ? deepFreeze(result) : restored;
  } catch {return fail('packed-context-envelope', ['context.packed-logical-invalid']);}
}

export function restorePackedContextEnvelope(result, expectedDigest) {
  try {
    if (!hash(expectedDigest) || !keys(result, ['schema_version', 'ok', 'value', 'evidence', 'digest', 'inline_bytes', 'expanded_bytes', 'authority_effect'])
      || result.schema_version !== PACKED_CONTEXT_ENVELOPE_SCHEMA || result.ok !== true
      || result.authority_effect !== 'none' || result.digest !== expectedDigest
      || !keys(result.value, ['schema_version', 'representation', 'context_epoch_id', 'packed', 'packed_digest', 'expanded_digest', 'evidence_digest', 'max_inline_bytes', 'authority_effect'])) {
      return fail('packed-context-envelope', ['context.packed-envelope-binding-invalid']);
    }
    const value = result.value;
    if (value.schema_version !== PACKED_CONTEXT_ENVELOPE_SCHEMA || value.representation !== PACKED_CONTEXT_REPRESENTATION
      || value.authority_effect !== 'none' || !hash(value.packed_digest) || !hash(value.expanded_digest) || !hash(value.evidence_digest)
      || !Number.isSafeInteger(value.max_inline_bytes) || value.max_inline_bytes < 1 || value.max_inline_bytes > MAX
      || !Number.isSafeInteger(result.inline_bytes) || result.inline_bytes < 1 || result.inline_bytes > value.max_inline_bytes) {
      return fail('packed-context-envelope', ['context.packed-envelope-policy-invalid']);
    }
    // Decode the bounded child before recursive hashing of untrusted content.
    const restored = restoreLosslessContext(value.packed, {
      expected_projection_digest: value.packed_digest, expected_expanded_digest: value.expanded_digest});
    if (!restored.ok) return restored;
    const audit = packLosslessContext(result.evidence);
    if (!audit.ok) return audit;
    const logical = {...result.evidence, included_items: restored.value};
    if (digestValue(value) !== expectedDigest || bytes(value) !== result.inline_bytes
      || audit.expanded_digest !== value.evidence_digest || bytes(logical) !== result.expanded_bytes || !validLogical(logical)
      || logical.context_epoch_id !== value.context_epoch_id
      || logical.max_inline_bytes !== value.max_inline_bytes) {
      return fail('packed-context-envelope', ['context.packed-envelope-integrity-invalid']);
    }
    return deepFreeze({ok: true, value: logical, digest: expectedDigest,
      inline_bytes: result.inline_bytes, expanded_bytes: result.expanded_bytes, authority_effect: 'none'});
  } catch {return fail('packed-context-envelope', ['context.packed-envelope-invalid']);}
}

// Open Questions: external harness reader admission and native/installed
// acceptance are separately qualified; these hashes do not authenticate owners.
