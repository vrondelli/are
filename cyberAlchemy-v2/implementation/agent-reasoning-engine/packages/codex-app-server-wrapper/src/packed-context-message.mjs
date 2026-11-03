import {canonicalJson, digestValue, freezeResult, isRecord} from './canonical.mjs';
import {materializeContextDeliveryProjection, restoreContextDeliveryProjection, packLosslessContext,
  materializeOwnerBoundContextDelivery, restoreOwnerBoundContextDelivery} from '../../context-basis-runtime/index.mjs';
import {verifyReasoningPlanContext} from '../../reasoning-state-runtime/plan-context.mjs';
import {CONTEXT_KEY, CACHE_AFFINITY_KEY} from './protocol.mjs';

export const PACKED_CONTEXT_KEY = 'cyberalchemy.are.context-delivery';
const FRAGMENTS = new Set(['cyberalchemy.are.objective', 'cyberalchemy.are.request-intent',
  'cyberalchemy.are.interaction-learning', 'cyberalchemy.are.interaction-learning-precedence',
  'cyberalchemy.are.interaction-host', 'cyberalchemy.are.continuity', 'cyberalchemy.are.objective-frontier', 'cyberalchemy.are.continuation']);
const invalid = () => {throw new TypeError('model-entry.context-delivery-invalid');};
const AUDIT_FIELDS = ['exclusions','contradictions','gaps','residue'];
// Only these repeated audit/correlation fields may be detached. Unknown fields
// remain model-visible: an owner-side roundtrip cannot deliver missing controls.
const DETACHED_HEADER_FIELDS = new Set(['schema_version', 'request_context_digest',
  'decision_profile_digest', 'decision_digest', 'basis_digest', 'view_id',
  'context_epoch_id', 'context_envelope_digest', 'content_projection_digest',
  'projection_reuse_receipt', 'inline_bytes', 'max_inline_bytes', ...AUDIT_FIELDS]);
function inlineModelControls(fragment) {
  return Object.fromEntries(Object.entries(fragment.value).filter(([key]) => !DETACHED_HEADER_FIELDS.has(key)));
}
const CACHE_AUDIT_FIELDS = [
  new Set(['schema_version','protocol','method','provider_ref','model_ref','system_digest','tools_digest',
    'configuration_digest','request_header_digest','authority_effect']),
  new Set(['route_id','capability_ref','selected_dependencies_digest','plan_context','selected_dependencies','included_items',
    ...AUDIT_FIELDS,'claim_ceiling','authority_effect']),
  new Set(['request_id','request_context_digest','decision_digest','view_id','context_epoch_id','context_envelope_digest',
    'freshness_state','refresh_disposition','request_items','intent_contract_digest','authority_effect']),
];
function assertDetachableCache(fragment) {
  if (!isRecord(fragment) || fragment.encoding !== 'context-owner-json-lines/v1'
    || !Array.isArray(fragment.value) || fragment.value.length !== 3
    || fragment.value.some((row,index) => !isRecord(row)
      || Object.keys(row).some(key => !CACHE_AUDIT_FIELDS[index].has(key)))) return invalid();
}
const REQUEST_HINT = 'cyberalchemy.request-context';
function orderedJson(value, depth = 0, state = {nodes: 0}) {
  if (++state.nodes > 32768 || depth > 32) return invalid();
  const encode = child => orderedJson(child, depth + 1, state);
  if (Array.isArray(value)) return {type: 'array', values: value.map(encode)};
  return isRecord(value) ? {type: 'object', entries: Object.entries(value).map(([key, child]) => [key, encode(child)])} : value;
}
function restoreOrderedJson(value, depth = 0, state = {nodes: 0}) {
  if (++state.nodes > 32768 || depth > 32) return invalid();
  const restore = child => restoreOrderedJson(child, depth + 1, state);
  if (!isRecord(value)) {
    if (Array.isArray(value) || value !== null && !['string','number','boolean'].includes(typeof value)) return invalid();
    return value;
  }
  if (value.type === 'array' && Object.keys(value).sort().join(',') === 'type,values' && Array.isArray(value.values)) return value.values.map(restore);
  if (value.type !== 'object' || Object.keys(value).sort().join(',') !== 'entries,type' || !Array.isArray(value.entries)) return invalid();
  const keys = new Set();
  return Object.fromEntries(value.entries.map(row => {
    if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== 'string' || keys.has(row[0])) return invalid();
    keys.add(row[0]); return [row[0], restore(row[1])];
  }));
}
function metadataValue(envelope, field, scope) {
  return field === 'selected_dependencies' && scope === 'cache-reusable'
    ? envelope.value.selected_dependencies.filter(dependency => !['request','selection','route'].includes(dependency.dependency_kind))
    : envelope.value[field];
}
function compactMetadata(value, envelope, scope) {
  const result = {...value};
  for (const field of [...AUDIT_FIELDS, ...(scope === 'cache-reusable' ? ['selected_dependencies'] : [])]) {
    if (!Object.hasOwn(result, field)) continue;
    const owned = metadataValue(envelope, field, scope);
    if (digestValue(owned) !== digestValue(result[field])) return invalid();
    // Diagnostic audit is independently retained in the envelope owner, not
    // selected model context. Full selected items/plan remain in the payload.
    result[field] = {schema_version: 'are.context-owner-metadata-reference/v1', field,
      scope, envelope_digest: envelope.digest, value_digest: digestValue(owned)};
  }
  return result;
}
function restoreMetadata(value, envelope, scope) {
  const result = {...value};
  for (const field of [...AUDIT_FIELDS, ...(scope === 'cache-reusable' ? ['selected_dependencies'] : [])]) {
    if (!Object.hasOwn(result, field)) continue;
    const reference = result[field], owned = metadataValue(envelope, field, scope);
    if (!isRecord(reference) || Object.keys(reference).sort().join(',') !== 'envelope_digest,field,schema_version,scope,value_digest'
      || reference.schema_version !== 'are.context-owner-metadata-reference/v1' || reference.field !== field
      || reference.scope !== scope || reference.envelope_digest !== envelope.digest || reference.value_digest !== digestValue(owned)) return invalid();
    result[field] = owned;
  }
  return result;
}

export function projectPackedContextMessage(message, envelope, plan, budget, {complete_wire_metadata = false, symbol_dictionary = false, compact_evidence = false, owner_text_delivery = false} = {}) {
  if (typeof complete_wire_metadata !== 'boolean' || typeof symbol_dictionary !== 'boolean'
    || symbol_dictionary && !complete_wire_metadata || typeof compact_evidence !== 'boolean' || compact_evidence && !symbol_dictionary
    || typeof owner_text_delivery !== 'boolean' || owner_text_delivery && !compact_evidence) return invalid();
  const context = message.params?.additionalContext;
  if (!isRecord(context) || Object.hasOwn(context, PACKED_CONTEXT_KEY)) return invalid();
  if (plan !== null && (!verifyReasoningPlanContext(plan).ok || plan.thread_ref !== message.params.threadId)) return invalid();
  const fragments = {}, remaining = {};
  for (const [key, entry] of Object.entries(context)) {
    if (symbol_dictionary && key === REQUEST_HINT) {
      if (!isRecord(entry) || entry.kind !== 'application' || typeof entry.value !== 'string'
        || Buffer.byteLength(entry.value) > 16384) return invalid();
      let parsed; try {parsed = JSON.parse(entry.value);} catch {return invalid();}
      const ordered = orderedJson(parsed);
      // Preserve lexical bytes as well as meaning. Compact only JSON.stringify
      // input whose original key order can be represented exactly; arbitrary
      // whitespace/duplicate keys remain an unmodified literal string.
      fragments[key] = {kind: entry.kind, encoding: JSON.stringify(parsed) === entry.value ? 'ordered-json/v1' : 'literal-text/v1',
        value: JSON.stringify(parsed) === entry.value ? ordered : entry.value};
      continue;
    }
    if (complete_wire_metadata && [CONTEXT_KEY, CACHE_AFFINITY_KEY].includes(key)) {
      if (!isRecord(entry) || entry.kind !== 'application' || typeof entry.value !== 'string') return invalid();
      if (key === CACHE_AFFINITY_KEY) {
        const rows = entry.value.split('\n').map(row => JSON.parse(row));
        if (rows.length !== 3 || rows.map(canonicalJson).join('\n') !== entry.value) return invalid();
        fragments[key] = {kind: entry.kind, encoding: 'context-owner-json-lines/v1',
          value: [rows[0], compactMetadata(rows[1], envelope, 'cache-reusable'), rows[2]]};
      } else {
        const parsed = JSON.parse(entry.value);
        if (canonicalJson(parsed) !== entry.value || parsed.schema_version !== 'are.codex-context-fragment/v3') return invalid();
        fragments[key] = {kind: entry.kind, encoding: 'context-owner-metadata/v1', value: compactMetadata(parsed, envelope, 'context-header')};
      }
      continue;
    }
    if (!FRAGMENTS.has(key)) {remaining[key] = entry; continue;}
    if (!isRecord(entry) || entry.kind !== 'application' || typeof entry.value !== 'string') return invalid();
    const parsed = JSON.parse(entry.value);
    if (canonicalJson(parsed) !== entry.value) return invalid();
    fragments[key] = {kind: entry.kind, value: parsed};
  }
  let evidence = null;
  if (compact_evidence) {
    const metadata = Object.fromEntries([CONTEXT_KEY,CACHE_AFFINITY_KEY].map(key=>[key,fragments[key]]));
    // Future cache controls are not implicitly audit-only. Hold until their
    // model-visible representation is explicitly classified and implemented.
    assertDetachableCache(metadata[CACHE_AFFINITY_KEY]);
    const value = {schema_version:'are.context-delivery-evidence/v1', context_envelope_digest:envelope.digest,
      context_epoch_id:envelope.value.context_epoch_id, fragments:metadata, authority_effect:'none'};
    const bounded = packLosslessContext(value);
    if (!bounded.ok || bounded.expanded_bytes > 16384) return invalid();
    evidence = freezeResult({value,digest:digestValue(value)});
    if (Buffer.byteLength(canonicalJson(evidence)) > 16384) return invalid();
    for (const key of [CONTEXT_KEY,CACHE_AFFINITY_KEY]) fragments[key] = {kind:'application',encoding:'owner-fragment-reference/v1',
      value:{evidence_digest:evidence.digest,fragment_digest:digestValue(metadata[key]),
        ...(key === CONTEXT_KEY ? {model_controls:inlineModelControls(metadata[key])} : {})}};
  }
  const delivery = (owner_text_delivery ? materializeOwnerBoundContextDelivery : materializeContextDeliveryProjection)(envelope, {expected_envelope_digest: envelope.digest,
    parent_plan: plan, semantic_fragments: fragments, max_inline_bytes: budget,
    packing_schema: compact_evidence ? 'are.lossless-context-packing/v3' : symbol_dictionary ? 'are.lossless-context-packing/v2' : 'are.lossless-context-packing/v1'});
  if (!delivery.ok) return {ok: false, failure: delivery};
  if (complete_wire_metadata && (!fragments[CONTEXT_KEY] || !fragments[CACHE_AFFINITY_KEY])) return invalid();
  const header = complete_wire_metadata ? {schema_version: owner_text_delivery ? 'are.codex-context-fragment/v7' : compact_evidence ? 'are.codex-context-fragment/v6' : symbol_dictionary ? 'are.codex-context-fragment/v5' : 'are.codex-context-fragment/v4',
    context_envelope_digest: envelope.digest, context_epoch_id: envelope.value.context_epoch_id, authority_effect: 'none'}
    : JSON.parse(remaining[CONTEXT_KEY].value);
  remaining[CONTEXT_KEY] = {kind: 'application', value: canonicalJson({...header,
    ...(compact_evidence ? {delivery_binding_digest:digestValue(delivery.binding)} : {delivery_binding: delivery.binding}),
    delivery_inline_bytes: delivery.inline_bytes})};
  const projected = freezeResult({...message, params: {...message.params, additionalContext: {
    ...remaining, [PACKED_CONTEXT_KEY]: {kind: 'application', value: canonicalJson(delivery.value)}}}});
  // Validate against independently held state before any caller dispatch.
  restorePackedContextMessage(projected, delivery.binding, envelope, plan?.plan_context_digest ?? null, evidence);
  return freezeResult({ok: true, message: projected, binding: delivery.binding, inline_bytes: delivery.inline_bytes,
    ...(evidence ? {evidence} : {})});
}

export function restorePackedContextMessage(message, binding = null, envelope = null, planDigest = null, evidence = null) {
  const context = message.params?.additionalContext;
  const entry = context?.[PACKED_CONTEXT_KEY];
  if (!entry) {if (binding !== null) return invalid(); return {message, plan: null, payload: null};}
  if (!binding || !envelope || entry.kind !== 'application' || typeof entry.value !== 'string'
    || Buffer.byteLength(entry.value) !== binding.inline_bytes || binding.context_envelope_digest !== envelope.digest
    || binding.context_epoch_id !== envelope.value?.context_epoch_id
    || binding.included_items_digest !== digestValue(envelope.value?.included_items)) return invalid();
  const ownerText = binding.schema_version === 'are.context-delivery-binding/v4';
  const restored = ownerText
    ? restoreOwnerBoundContextDelivery(JSON.parse(entry.value), binding, {envelope, expected_envelope_digest: envelope.digest})
    : restoreContextDeliveryProjection(JSON.parse(entry.value), binding);
  if (!restored.ok) return invalid();
  const {selected_context_items, parent_plan: plan, semantic_fragments: fragments} = restored.value;
  if (planDigest === null ? plan !== null : (!verifyReasoningPlanContext(plan).ok
    || plan.thread_ref !== message.params.threadId || plan.plan_context_digest !== planDigest)) return invalid();
  const { [PACKED_CONTEXT_KEY]: _packed, ...additionalContext } = context;
  const wireHeader = JSON.parse(additionalContext[CONTEXT_KEY].value);
  const ownerHeader = wireHeader.schema_version === 'are.codex-context-fragment/v7';
  const compact = ownerHeader || wireHeader.schema_version === 'are.codex-context-fragment/v6';
  const symbols = compact || wireHeader.schema_version === 'are.codex-context-fragment/v5';
  if (ownerText !== ownerHeader || (binding.schema_version === 'are.context-delivery-binding/v3') !== (compact && !ownerHeader)
    || (binding.schema_version === 'are.context-delivery-binding/v2') !== (symbols && !compact)) return invalid();
  const completeMetadata = symbols || wireHeader.schema_version === 'are.codex-context-fragment/v4';
  if (compact) {
    if (!isRecord(evidence) || Object.keys(evidence).sort().join(',') !== 'digest,value') return invalid();
    // Validate the independently held evidence before any recursive parent hash.
    const bounded = packLosslessContext(evidence);
    if (!bounded.ok || bounded.expanded_bytes > 16384
      || typeof evidence.digest !== 'string' || !/^[a-f0-9]{64}$/.test(evidence.digest)
      || !isRecord(evidence.value) || Object.keys(evidence.value).sort().join(',') !== 'authority_effect,context_envelope_digest,context_epoch_id,fragments,schema_version'
      || evidence.value.schema_version !== 'are.context-delivery-evidence/v1' || evidence.value.authority_effect !== 'none'
      || evidence.value.context_envelope_digest !== envelope.digest || evidence.value.context_epoch_id !== envelope.value.context_epoch_id
      || !isRecord(evidence.value.fragments) || Object.keys(evidence.value.fragments).sort().join(',') !== [CONTEXT_KEY,CACHE_AFFINITY_KEY].sort().join(',')
      || digestValue(evidence.value) !== evidence.digest) return invalid();
    assertDetachableCache(evidence.value.fragments[CACHE_AFFINITY_KEY]);
  } else if (evidence !== null) return invalid();
  if (completeMetadata && (Object.keys(wireHeader).sort().join(',') !== (compact
    ? 'authority_effect,context_envelope_digest,context_epoch_id,delivery_binding_digest,delivery_inline_bytes,schema_version'
    : 'authority_effect,context_envelope_digest,context_epoch_id,delivery_binding,delivery_inline_bytes,schema_version')
    || wireHeader.authority_effect !== 'none' || wireHeader.context_epoch_id !== envelope.value.context_epoch_id
    || !fragments[CONTEXT_KEY] || !fragments[CACHE_AFFINITY_KEY])) return invalid();
  for (const [key, projectedValue] of Object.entries(fragments)) {
    let value = projectedValue;
    if (compact && [CONTEXT_KEY,CACHE_AFFINITY_KEY].includes(key)) {
      if (!isRecord(value) || Object.keys(value).sort().join(',') !== 'encoding,kind,value'
        || value.kind !== 'application' || value.encoding !== 'owner-fragment-reference/v1' || !isRecord(value.value)
        || Object.keys(value.value).sort().join(',') !== (key === CONTEXT_KEY
          ? 'evidence_digest,fragment_digest,model_controls' : 'evidence_digest,fragment_digest')
        || value.value.evidence_digest !== evidence.digest
        || value.value.fragment_digest !== digestValue(evidence.value.fragments[key])) return invalid();
      if (key === CONTEXT_KEY && digestValue(value.value.model_controls)
        !== digestValue(inlineModelControls(evidence.value.fragments[key]))) return invalid();
      value = evidence.value.fragments[key];
    }
    if (symbols && key === REQUEST_HINT) {
      if (Object.hasOwn(additionalContext, key) || !isRecord(value) || value.kind !== 'application'
        || Object.keys(value).sort().join(',') !== 'encoding,kind,value') return invalid();
      const text = value.encoding === 'ordered-json/v1' ? JSON.stringify(restoreOrderedJson(value.value))
        : value.encoding === 'literal-text/v1' && typeof value.value === 'string' ? value.value : invalid();
      if (Buffer.byteLength(text) > 16384) return invalid();
      additionalContext[key] = {kind: value.kind, value: text}; continue;
    }
    if (completeMetadata && [CONTEXT_KEY, CACHE_AFFINITY_KEY].includes(key)) {
      if (!isRecord(value) || value.kind !== 'application') return invalid();
      if (key === CACHE_AFFINITY_KEY) {
        if (Object.hasOwn(additionalContext, key) || Object.keys(value).sort().join(',') !== 'encoding,kind,value'
          || value.encoding !== 'context-owner-json-lines/v1' || !Array.isArray(value.value) || value.value.length !== 3
          || value.value.some(row => !isRecord(row))) return invalid();
        const rows = [value.value[0], restoreMetadata(value.value[1], envelope, 'cache-reusable'), value.value[2]];
        if (rows[2].context_envelope_digest !== envelope.digest || rows[2].context_epoch_id !== envelope.value.context_epoch_id
          || rows[1].selected_dependencies_digest !== digestValue(envelope.value.selected_dependencies)
          || (planDigest === null ? rows[1].plan_context !== null : rows[1].plan_context?.plan_context_digest !== planDigest)
          || rows[1].included_items?.included_items_digest !== digestValue(selected_context_items.filter(item => item.item_kind !== 'request'))
          || rows[2].request_items?.included_items_digest !== digestValue(selected_context_items.filter(item => item.item_kind === 'request'))) return invalid();
        additionalContext[key] = {kind: value.kind, value: rows.map(canonicalJson).join('\n')};
      } else {
        if (Object.keys(value).sort().join(',') !== 'encoding,kind,value' || value.encoding !== 'context-owner-metadata/v1' || !isRecord(value.value)
          || value.value.schema_version !== 'are.codex-context-fragment/v3'
          || value.value.context_envelope_digest !== envelope.digest) return invalid();
        const header = restoreMetadata(value.value, envelope, 'context-header');
        if (header.context_epoch_id !== envelope.value.context_epoch_id || header.route_id !== (compact
          ? evidence.value.fragments[CACHE_AFFINITY_KEY] : fragments[CACHE_AFFINITY_KEY]).value[1].route_id) return invalid();
        additionalContext[key] = {kind: value.kind, value: canonicalJson({...header,
          schema_version: 'are.codex-context-fragment/v2', included_items: selected_context_items})};
      }
      continue;
    }
    if (!FRAGMENTS.has(key) || Object.hasOwn(additionalContext, key) || !isRecord(value)
      || Object.keys(value).sort().join(',') !== 'kind,value' || value.kind !== 'application') return invalid();
    additionalContext[key] = {kind: value.kind, value: canonicalJson(value.value)};
  }
  if ((!completeMetadata && wireHeader.schema_version !== 'are.codex-context-fragment/v3')
    || (compact ? wireHeader.delivery_binding_digest : digestValue(wireHeader.delivery_binding)) !== digestValue(binding)
    || wireHeader.delivery_inline_bytes !== binding.inline_bytes || wireHeader.context_envelope_digest !== envelope.digest) return invalid();
  if (!completeMetadata) {
    const {delivery_binding: _binding, delivery_inline_bytes: _bytes, ...material} = wireHeader;
    additionalContext[CONTEXT_KEY] = {kind: 'application', value: canonicalJson({...material,
      schema_version: 'are.codex-context-fragment/v2', included_items: selected_context_items})};
  }
  return freezeResult({message: {...message, params: {...message.params, additionalContext}}, plan, payload: restored.value});
}

// Open Questions: this opt-in source path does not qualify native model use of
// readable tables; backend/platform acceptance and activation stay separate.
