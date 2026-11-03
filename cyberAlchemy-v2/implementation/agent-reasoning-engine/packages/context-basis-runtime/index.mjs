// Candidate API only. These pure functions grant no admission, conformance,
// runtime, publication, deployment, or external-effect authority.
export {resolveDefinitionClosure} from "./src/definition-closure.mjs";
export {lockOntologySelectors} from "./src/ontology-selector-lock.mjs";
export {constructNecessaryContextBasis} from "./src/context-basis.mjs";
export {bindContextWindowView} from "./src/context-window-view.mjs";
export {composeContextBasis} from "./src/compose.mjs";
export {assembleContextEnvelope, reuseContextEnvelopeProjection} from "./src/context-envelope.mjs";
export {verifyContextEnvelopeIntegrity} from './src/context-envelope.mjs';
export {PACKED_CONTEXT_ENVELOPE_SCHEMA, PACKED_CONTEXT_REPRESENTATION,
  restorePackedContextEnvelope} from './src/packed-context-envelope.mjs';
export {CONTEXT_DELIVERY_PROJECTION_SCHEMA, materializeContextDeliveryProjection,
  restoreContextDeliveryProjection} from './src/context-delivery-projection.mjs';
export {OWNER_BOUND_CONTEXT_DELIVERY_SCHEMA, materializeOwnerBoundContextDelivery,
  restoreOwnerBoundContextDelivery} from './src/owner-bound-context-delivery.mjs';
export {SHORT_TEXT_SYMBOLS_SCHEMA, encodeShortTextSymbols,
  restoreShortTextSymbols} from './src/short-text-symbols.mjs';
export {assessContextRefresh} from "./src/context-refresh.mjs";
export {composeContextLifecycle} from "./src/lifecycle.mjs";
export {selectRequestContext} from "./src/request-context-selector.mjs";
export {LOSSLESS_CONTEXT_PACKING_SCHEMA, LOSSLESS_CONTEXT_PACKING_LIMITS,
  packLosslessContext, restoreLosslessContext} from "./src/lossless-context-packing.mjs";
export {
  CONTEXT_COMPACTION_PROJECTION_SCHEMA,
  DEFAULT_CONTEXT_COMPACTION_POLICY,
  projectCompactionAwareContext,
  verifyCompactionProjection,
} from "./src/context-compaction-projection.mjs";
