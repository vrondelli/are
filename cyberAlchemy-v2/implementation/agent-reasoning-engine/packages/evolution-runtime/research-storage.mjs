// Separate opt-in entry preserves historical benchmark-pinned index.mjs bytes.
export {RESEARCH_STORAGE_DESCRIPTOR_SCHEMA, RESEARCH_STORAGE_POLICY_VERSION,
  verifyResearchStorageDescriptor, assessResearchStorage} from "./src/research-storage-policy-v1.mjs";
export {RESEARCH_STORAGE_LIFECYCLE_VERSION, createResearchStorageLifecycle} from "./src/research-storage-lifecycle-v1.mjs";
export {runResearchStorageCanary} from "./src/research-storage-canary-v1.mjs";
export {createManagedBeamEventRunner, validateManagedBeamEventInputs} from "./research/g03-beam-r1/managed-event-runner-v1.mjs";
export {readManagedBeamReview} from "./research/g03-beam-r1/managed-event-reader-v1.mjs";
