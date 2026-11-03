import {deepFreeze, fail, isRecord} from './canonical.mjs';
import {DEFAULT_MAX_INLINE_BYTES, verifyContextEnvelopeIntegrity} from './context-envelope.mjs';
import {packLosslessContext, restoreLosslessContext, LOSSLESS_COMPACT_PACKING_SCHEMA} from './lossless-context-packing.mjs';
import {SHORT_TEXT_SYMBOLS_SCHEMA, encodeShortTextSymbols, restoreShortTextSymbols,
  assertBoundedContextTextJson, contextTextCanonicalJson, contextTextDigest} from './short-text-symbols.mjs';

export const OWNER_BOUND_CONTEXT_DELIVERY_SCHEMA = 'are.context-delivery-projection/v4';
const BINDING_SCHEMA = 'are.context-delivery-binding/v4';
const IDENTITIES = ['context_item_id', 'item_digest', 'source_digest'];
const BINDING_KEYS = ['schema_version', 'projection_digest', 'packed_projection_digest', 'coded_payload_digest',
  'view_root_digest', 'expanded_digest', 'context_envelope_digest', 'context_epoch_id', 'included_items_digest',
  'packing_schema', 'text_schema', 'inline_bytes', 'max_inline_bytes', 'authority_effect'];
const HASH_KEYS = ['projection_digest', 'packed_projection_digest', 'coded_payload_digest', 'view_root_digest',
  'expanded_digest', 'context_envelope_digest', 'included_items_digest'];
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const keys = (value, expected) => isRecord(value)
  && contextTextCanonicalJson(Object.keys(value).sort()) === contextTextCanonicalJson([...expected].sort());
const itemView = item => Object.fromEntries(Object.entries(item).filter(([key]) => !IDENTITIES.includes(key)));
const policy = (envelope, expected, maximum) => hash(expected)
  && verifyContextEnvelopeIntegrity(envelope, expected)
  && contextTextDigest(envelope.value) === expected
  && Number.isSafeInteger(envelope.value.max_inline_bytes) && envelope.value.max_inline_bytes <= DEFAULT_MAX_INLINE_BYTES
  && Number.isSafeInteger(maximum) && maximum > 0
  && maximum <= Math.min(DEFAULT_MAX_INLINE_BYTES, envelope.value.max_inline_bytes)
  && envelope.value.included_items.every(item => IDENTITIES.every(key => Object.hasOwn(item, key))
    && typeof item.context_item_id === 'string' && item.context_item_id.length > 0 && hash(item.item_digest) && hash(item.source_digest));

// Explicit opt-in API: existing delivery producers/readers retain v1-v3 only.
export function materializeOwnerBoundContextDelivery(envelope, {
  expected_envelope_digest, parent_plan = null, semantic_fragments = {}, max_inline_bytes = DEFAULT_MAX_INLINE_BYTES,
} = {}) {
  try {
    assertBoundedContextTextJson(envelope);
    assertBoundedContextTextJson({parent_plan, semantic_fragments});
    if (!policy(envelope, expected_envelope_digest, max_inline_bytes)) return fail('owner-context-delivery', ['context.owner-delivery-envelope-invalid']);
    if (!isRecord(semantic_fragments) || parent_plan !== null && !isRecord(parent_plan)) return fail('owner-context-delivery', ['context.owner-delivery-policy-invalid']);
    const root = {selected_context_item_views: envelope.value.included_items.map(itemView), parent_plan, semantic_fragments};
    const text = encodeShortTextSymbols(root);
    if (!text.ok) return text;
    const packed = packLosslessContext(text.value, {packing_schema: LOSSLESS_COMPACT_PACKING_SCHEMA});
    if (!packed.ok) return packed;
    const value = {schema_version: OWNER_BOUND_CONTEXT_DELIVERY_SCHEMA, packed: packed.value, authority_effect: 'none'};
    const inlineBytes = Buffer.byteLength(contextTextCanonicalJson(value), 'utf8');
    if (inlineBytes > max_inline_bytes) return fail('owner-context-delivery', ['context.owner-delivery-budget-exceeded'],
      [{inline_bytes: inlineBytes, max_inline_bytes}]);
    const fullRoot = {selected_context_items: envelope.value.included_items, parent_plan, semantic_fragments};
    assertBoundedContextTextJson(fullRoot);
    const binding = {schema_version: BINDING_SCHEMA, projection_digest: contextTextDigest(value),
      packed_projection_digest: packed.digest, coded_payload_digest: packed.expanded_digest,
      view_root_digest: text.logical_digest, expanded_digest: contextTextDigest(fullRoot),
      context_envelope_digest: envelope.digest, context_epoch_id: envelope.value.context_epoch_id,
      included_items_digest: contextTextDigest(envelope.value.included_items),
      packing_schema: LOSSLESS_COMPACT_PACKING_SCHEMA, text_schema: SHORT_TEXT_SYMBOLS_SCHEMA,
      inline_bytes: inlineBytes, max_inline_bytes, authority_effect: 'none'};
    const restored = restoreOwnerBoundContextDelivery(value, binding, {envelope, expected_envelope_digest});
    if (!restored.ok) return restored;
    return deepFreeze({ok: true, value, binding, digest: binding.projection_digest, inline_bytes: inlineBytes,
      expanded_bytes: Buffer.byteLength(contextTextCanonicalJson(fullRoot), 'utf8'), authority_effect: 'none'});
  } catch {return fail('owner-context-delivery', ['context.owner-delivery-input-invalid']);}
}

// The owner and binding MUST be independently retained, not copied from a packet.
// Neither their hashes nor this pure reader authenticate the caller or source age.
export function restoreOwnerBoundContextDelivery(value, binding, {envelope, expected_envelope_digest} = {}) {
  try {
    assertBoundedContextTextJson(value);
    assertBoundedContextTextJson(binding);
    assertBoundedContextTextJson(envelope);
    if (!keys(binding, BINDING_KEYS) || binding.schema_version !== BINDING_SCHEMA || binding.authority_effect !== 'none'
      || !HASH_KEYS.every(key => hash(binding[key]))
      || binding.packing_schema !== LOSSLESS_COMPACT_PACKING_SCHEMA || binding.text_schema !== SHORT_TEXT_SYMBOLS_SCHEMA
      || typeof binding.context_epoch_id !== 'string' || !/^context-epoch:[a-f0-9]{64}$/.test(binding.context_epoch_id)
      || !Number.isSafeInteger(binding.inline_bytes) || binding.inline_bytes < 1
      || !Number.isSafeInteger(binding.max_inline_bytes) || binding.max_inline_bytes < 1
      || binding.max_inline_bytes > DEFAULT_MAX_INLINE_BYTES || binding.inline_bytes > binding.max_inline_bytes
      || !keys(value, ['schema_version', 'packed', 'authority_effect'])
      || value.schema_version !== OWNER_BOUND_CONTEXT_DELIVERY_SCHEMA || value.authority_effect !== 'none') {
      return fail('owner-context-delivery-restore', ['context.owner-delivery-binding-invalid']);
    }
    // Bound child expansion before recursive source/parent hash joins.
    const coded = restoreLosslessContext(value.packed, {packing_schema: LOSSLESS_COMPACT_PACKING_SCHEMA,
      expected_projection_digest: binding.packed_projection_digest, expected_expanded_digest: binding.coded_payload_digest});
    if (!coded.ok) return coded;
    const decoded = restoreShortTextSymbols(coded.value, {expected_logical_digest: binding.view_root_digest});
    if (!decoded.ok) return decoded;
    if (!policy(envelope, expected_envelope_digest, binding.max_inline_bytes)
      || binding.context_envelope_digest !== expected_envelope_digest || binding.context_epoch_id !== envelope.value.context_epoch_id
      || contextTextDigest(value) !== binding.projection_digest
      || Buffer.byteLength(contextTextCanonicalJson(value), 'utf8') !== binding.inline_bytes
      || !keys(decoded.value, ['selected_context_item_views', 'parent_plan', 'semantic_fragments'])
      || !Array.isArray(decoded.value.selected_context_item_views) || !isRecord(decoded.value.semantic_fragments)
      || decoded.value.parent_plan !== null && !isRecord(decoded.value.parent_plan)) {
      return fail('owner-context-delivery-restore', ['context.owner-delivery-projection-mismatch']);
    }
    const views = decoded.value.selected_context_item_views, items = envelope.value.included_items;
    if (views.length !== items.length || views.some((view, index) => !keys(view, Object.keys(itemView(items[index])))
      || contextTextCanonicalJson(view) !== contextTextCanonicalJson(itemView(items[index])))) {
      return fail('owner-context-delivery-restore', ['context.owner-delivery-item-mismatch']);
    }
    const selected_context_items = views.map((view, index) => ({...view,
      ...Object.fromEntries(IDENTITIES.map(key => [key, items[index][key]]))}));
    const restored = {selected_context_items, parent_plan: decoded.value.parent_plan, semantic_fragments: decoded.value.semantic_fragments};
    assertBoundedContextTextJson(restored);
    if (contextTextDigest(selected_context_items) !== binding.included_items_digest
      || contextTextDigest(restored) !== binding.expanded_digest) return fail('owner-context-delivery-restore', ['context.owner-delivery-logical-mismatch']);
    return deepFreeze({ok: true, value: restored, binding: JSON.parse(contextTextCanonicalJson(binding)), authority_effect: 'none'});
  } catch {return fail('owner-context-delivery-restore', ['context.owner-delivery-projection-invalid']);}
}

// Open Questions: consumer/header/framing/receipt and durable recovery joins,
// physical RPC+hook accounting and initial/continued native acceptance are separate.
