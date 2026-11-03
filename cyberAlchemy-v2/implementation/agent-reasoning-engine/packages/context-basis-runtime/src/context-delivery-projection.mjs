import {canonicalJson, deepFreeze, digestValue, fail, isRecord} from './canonical.mjs';
import {DEFAULT_MAX_INLINE_BYTES, verifyContextEnvelopeIntegrity} from './context-envelope.mjs';
import {packLosslessContext, restoreLosslessContext, LOSSLESS_CONTEXT_PACKING_SCHEMA, LOSSLESS_SYMBOL_PACKING_SCHEMA, LOSSLESS_COMPACT_PACKING_SCHEMA} from './lossless-context-packing.mjs';

export const CONTEXT_DELIVERY_PROJECTION_SCHEMA = 'are.context-delivery-projection/v1';
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const keys = (value, expected) => isRecord(value)
  && Object.keys(value).sort().join(',') === [...expected].sort().join(',');

export function materializeContextDeliveryProjection(envelope, {
  expected_envelope_digest, parent_plan = null, semantic_fragments = {}, max_inline_bytes = DEFAULT_MAX_INLINE_BYTES,
  packing_schema = LOSSLESS_CONTEXT_PACKING_SCHEMA,
} = {}) {
  if (!verifyContextEnvelopeIntegrity(envelope, expected_envelope_digest)) {
    return fail('context-delivery', ['context.delivery-envelope-invalid']);
  }
  if (!isRecord(semantic_fragments) || (parent_plan !== null && !isRecord(parent_plan))
    || !Number.isSafeInteger(max_inline_bytes) || max_inline_bytes < 1
    || max_inline_bytes > Math.min(DEFAULT_MAX_INLINE_BYTES, envelope.value.max_inline_bytes)) return fail('context-delivery', ['context.delivery-policy-invalid']);
  if (![LOSSLESS_CONTEXT_PACKING_SCHEMA, LOSSLESS_SYMBOL_PACKING_SCHEMA, LOSSLESS_COMPACT_PACKING_SCHEMA].includes(packing_schema)) return fail('context-delivery', ['context.delivery-policy-invalid']);
  const compact = packing_schema === LOSSLESS_COMPACT_PACKING_SCHEMA;
  const version = compact ? 'v3' : packing_schema === LOSSLESS_SYMBOL_PACKING_SCHEMA ? 'v2' : 'v1';
  const packed = packLosslessContext({selected_context_items: envelope.value.included_items, parent_plan, semantic_fragments}, {packing_schema});
  if (!packed.ok) return packed;
  const value = {schema_version: `are.context-delivery-projection/${version}`,
    context_epoch_id: envelope.value.context_epoch_id, context_envelope_digest: envelope.digest,
    packed: packed.value, authority_effect: 'none'};
  const inlineBytes = Buffer.byteLength(canonicalJson(value), 'utf8');
  if (inlineBytes > max_inline_bytes) return fail('context-delivery', ['context.delivery-budget-exceeded'],
    [{inline_bytes: inlineBytes, max_inline_bytes, expanded_bytes: packed.expanded_bytes}]);
  const binding = {schema_version: `are.context-delivery-binding/${version}`,
    projection_digest: digestValue(value), expanded_digest: packed.expanded_digest,
    packed_projection_digest: packed.digest,
    context_envelope_digest: envelope.digest, context_epoch_id: envelope.value.context_epoch_id,
    included_items_digest: digestValue(envelope.value.included_items), inline_bytes: inlineBytes,
    max_inline_bytes, authority_effect: 'none'};
  const restored = restoreContextDeliveryProjection(value, binding);
  if (!restored.ok) return restored;
  return deepFreeze({ok: true, value, digest: binding.projection_digest, binding,
    inline_bytes: inlineBytes, expanded_bytes: packed.expanded_bytes, authority_effect: 'none'});
}

export function restoreContextDeliveryProjection(value, binding) {
  try {
    const version = binding?.schema_version === 'are.context-delivery-binding/v3' ? 'v3'
      : binding?.schema_version === 'are.context-delivery-binding/v2' ? 'v2' : 'v1';
    if (!keys(binding, ['schema_version', 'projection_digest', 'packed_projection_digest', 'expanded_digest', 'context_envelope_digest',
      'context_epoch_id', 'included_items_digest', 'inline_bytes', 'max_inline_bytes', 'authority_effect'])
      || binding.schema_version !== `are.context-delivery-binding/${version}` || binding.authority_effect !== 'none'
      || !['projection_digest', 'packed_projection_digest', 'expanded_digest', 'context_envelope_digest', 'included_items_digest'].every(key => hash(binding[key]))
      || typeof binding.context_epoch_id !== 'string' || !/^context-epoch:[a-f0-9]{64}$/.test(binding.context_epoch_id)
      || !Number.isSafeInteger(binding.inline_bytes) || binding.inline_bytes < 1
      || !Number.isSafeInteger(binding.max_inline_bytes) || binding.max_inline_bytes < 1
      || binding.max_inline_bytes > DEFAULT_MAX_INLINE_BYTES || binding.inline_bytes > binding.max_inline_bytes
      || !keys(value, ['schema_version', 'context_epoch_id', 'context_envelope_digest', 'packed', 'authority_effect'])
      || value.schema_version !== `are.context-delivery-projection/${version}` || value.authority_effect !== 'none'
      || value.context_epoch_id !== binding.context_epoch_id || value.context_envelope_digest !== binding.context_envelope_digest) {
      return fail('context-delivery-restore', ['context.delivery-binding-invalid']);
    }
    // The bounded child decoder validates before any recursive parent hash.
    const restored = restoreLosslessContext(value.packed, {
      packing_schema: `are.lossless-context-packing/${version}`,
      expected_projection_digest: binding.packed_projection_digest, expected_expanded_digest: binding.expanded_digest});
    if (!restored.ok) return restored;
    if (digestValue(value) !== binding.projection_digest
      || Buffer.byteLength(canonicalJson(value), 'utf8') !== binding.inline_bytes
      || !keys(restored.value, ['selected_context_items', 'parent_plan', 'semantic_fragments'])
      || !Array.isArray(restored.value.selected_context_items) || !isRecord(restored.value.semantic_fragments)
      || (restored.value.parent_plan !== null && !isRecord(restored.value.parent_plan))
      || digestValue(restored.value.selected_context_items) !== binding.included_items_digest) {
      return fail('context-delivery-restore', ['context.delivery-projection-mismatch']);
    }
    return deepFreeze({ok: true, value: restored.value, binding, authority_effect: 'none'});
  } catch {return fail('context-delivery-restore', ['context.delivery-projection-invalid']);}
}

// Open Questions: source currentness and consumer admission remain with their
// existing owners; independently retained bindings must not come from the wire.
