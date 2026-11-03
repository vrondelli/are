import {deepFreeze, digest, isRecord} from "../../request-intent-runtime/src/canonical.mjs";

export const RESEARCH_STORAGE_DESCRIPTOR_SCHEMA = "are.research-storage-descriptor/v1";
export const RESEARCH_STORAGE_POLICY_VERSION = "are.research-storage-policy/v1";
const fields = ["schema_version", "producer_ref", "consumer_ref", "requirement_ref", "category", "expected_sha256", "expected_bytes", "durable_required"];
const categories = ["source", "evidence", "receipt", "cache", "scratch"];
const id = x => typeof x === "string" && /^[A-Za-z0-9][A-Za-z0-9:._/-]{0,255}$/.test(x);
export const storageHash = x => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
export const storageIdentifier = id;
export const storageBytes = x => Number.isSafeInteger(x) && x >= 0;

export function verifyResearchStorageDescriptor(x) {
  return isRecord(x) && Object.keys(x).length === fields.length && Object.keys(x).every(k => fields.includes(k))
    && x.schema_version === RESEARCH_STORAGE_DESCRIPTOR_SCHEMA && id(x.producer_ref)
    && (x.consumer_ref === null || id(x.consumer_ref)) && (x.requirement_ref === null || id(x.requirement_ref))
    && categories.includes(x.category) && (x.expected_sha256 === null || storageHash(x.expected_sha256))
    && storageBytes(x.expected_bytes) && typeof x.durable_required === "boolean";
}

// Resolution is host evidence, never part of an agent's JSON descriptor. The host
// must resolve the actual task/retained claim/incident and permitted producer.
export function assessResearchStorage({descriptor, requirement = null, existing = null, available_bytes, maximum_artifact_bytes} = {}) {
  const result = (decision, reason, extra = {}) => deepFreeze({schema_version: RESEARCH_STORAGE_POLICY_VERSION,
    decision, reason, ...extra, authority_effect: "none"});
  if (!verifyResearchStorageDescriptor(descriptor)) return result("reject", "storage.descriptor-invalid-or-prohibited");
  if (!storageBytes(available_bytes) || !storageBytes(maximum_artifact_bytes)) return result("reject", "storage.capacity-unresolved");
  if (descriptor.expected_bytes > maximum_artifact_bytes) return result("reject", "storage.bulk-adapter-required");
  const requirementFields=["verified","producer_ref","consumer_ref","requirement_ref","state","allowed_categories","bytes_needed"];
  const resolved = isRecord(requirement) && Object.keys(requirement).length===requirementFields.length
    && Object.keys(requirement).every(k=>requirementFields.includes(k)) && requirement.verified === true
    && requirement.producer_ref === descriptor.producer_ref && requirement.consumer_ref === descriptor.consumer_ref
    && requirement.requirement_ref === descriptor.requirement_ref && descriptor.consumer_ref !== null && descriptor.requirement_ref !== null
    && ["active", "pending", "retained", "recovery", "incident"].includes(requirement.state)
    && Array.isArray(requirement.allowed_categories) && requirement.allowed_categories.every(c=>categories.includes(c))
    && new Set(requirement.allowed_categories).size===requirement.allowed_categories.length
    && requirement.allowed_categories.includes(descriptor.category)
    && typeof requirement.bytes_needed === "boolean";
  if (!resolved || !requirement.bytes_needed || ["cache", "scratch"].includes(descriptor.category)) {
    return descriptor.durable_required ? result("reject", "storage.required-evidence-unresolved")
      : result("temporary", resolved ? "storage.bytes-not-required" : "storage.consumer-unresolved");
  }
  if (!storageHash(descriptor.expected_sha256)) return result("reject", "storage.exact-identity-required");
  const binding = {producer_ref: descriptor.producer_ref, consumer_ref: descriptor.consumer_ref,
    requirement_ref: descriptor.requirement_ref, category: descriptor.category,
    requirement_digest: digest(requirement)};
  if (existing !== null) {
    if (existing?.sha256 !== descriptor.expected_sha256 || existing?.byte_length !== descriptor.expected_bytes)
      return result("reject", "storage.existing-object-mismatch");
    return result("reuse", "storage.verified-object-available", {binding});
  }
  if (descriptor.expected_bytes > available_bytes) return result("reject", "storage.durable-budget-exceeded");
  return result("persist", "storage.verified-consumer-requires-bytes", {binding});
}
