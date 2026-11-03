import {constants} from 'node:fs';
import {lstat, open} from 'node:fs/promises';
import {canonicalJson, DshGraphManifestError, materialDigest, MAX_MANIFEST_BYTES,
  parseDshGraphManifest, sha256, verifyDshGraphManifest} from '../src/dsh-graph-manifest.mjs';

const MAX_REVIEW_BYTES = 64 * 1024;
const MAX_REVIEWED_PINS = 16;
const fail = code => { throw new DshGraphManifestError(code); };
const keys = (value, expected) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join(',') === [...expected].sort().join(',');
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 2048;
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const same = (left, right) => canonicalJson(left) === canonicalJson(right);

function parseReview(input) {
  let bytes;
  try { bytes = Buffer.from(typeof input === 'string' || Buffer.isBuffer(input)
    ? input : JSON.stringify(input)); }
  catch { fail('successor.review-invalid'); }
  if (bytes.length > MAX_REVIEW_BYTES) fail('successor.review-too-large');
  let review;
  try { review = JSON.parse(bytes.toString('utf8')); }
  catch { fail('successor.review-invalid'); }
  if (!keys(review, ['schema_version', 'parent', 'successor_manifest_id', 'replacements',
    'additions', 'review_ref', 'open_questions_ref', 'qualification', 'authority_effect'])
    || review.schema_version !== 'are.dsh-reviewed-source-successor/v1'
    || review.authority_effect !== 'none' || review.qualification !== 'unqualified'
    || !text(review.successor_manifest_id) || review.successor_manifest_id.length > 256
    || !text(review.review_ref) || !text(review.open_questions_ref)
    || !keys(review.parent, ['file_sha256', 'manifest_id', 'material_digest'])
    || !digest(review.parent.file_sha256) || !digest(review.parent.material_digest)
    || !text(review.parent.manifest_id)
    || !Array.isArray(review.replacements) || !Array.isArray(review.additions)
    || review.replacements.length + review.additions.length === 0
    || review.replacements.length + review.additions.length > MAX_REVIEWED_PINS) {
    fail('successor.review-invalid');
  }
  return {review, review_sha256: sha256(bytes)};
}

// Construction only. The caller supplies a reviewed exact delta, never an
// instruction to discover/accept whatever happens to be in the checkout.
// This is an integrity binding, not an approval, activation or live graph lock.
export function deriveReviewedDshGraphSuccessor(parentInput, reviewInput) {
  const parentBytes = Buffer.from(parentInput);
  if (parentBytes.length > MAX_MANIFEST_BYTES) fail('manifest.too-large');
  const {review, review_sha256} = parseReview(reviewInput);
  if (sha256(parentBytes) !== review.parent.file_sha256) fail('successor.parent-file-mismatch');
  const parent = parseDshGraphManifest(parentBytes);
  if (parent.manifest_id !== review.parent.manifest_id
    || parent.material_digest !== review.parent.material_digest) fail('successor.parent-identity-mismatch');
  if (review.successor_manifest_id === parent.manifest_id) fail('successor.identity-not-fresh');
  const candidate = JSON.parse(JSON.stringify(parent));
  const pins = new Map(candidate.source_pins.map(pin => [pin.selector, pin]));
  const reviewed = new Set();
  for (const replacement of review.replacements) {
    if (!keys(replacement, ['before', 'after', 'reason']) || !text(replacement.reason)
      || !replacement.before || !replacement.after) fail('successor.replacement-invalid');
    const {before, after} = replacement;
    if (reviewed.has(before.selector)) fail('successor.selector-duplicate');
    if (!pins.has(before.selector) || !same(pins.get(before.selector), before)) {
      fail('successor.before-pin-mismatch');
    }
    // Moving sources, changing package identities or plugin references is a
    // different graph review, not a hash/byte successor of these local files.
    if (!keys(after, Object.keys(before)) || !['are-relative', 'adapter-relative'].includes(before.resolution)
      || Object.keys(before).some(key => !['byte_count', 'sha256'].includes(key) && before[key] !== after[key])
      || same(before, after)) fail('successor.replacement-invalid');
    reviewed.add(before.selector);
    pins.set(before.selector, after);
  }
  for (const addition of review.additions) {
    if (!keys(addition, ['pin', 'reason']) || !text(addition.reason) || !addition.pin
      || !['are-relative', 'adapter-relative'].includes(addition.pin.resolution)) fail('successor.addition-invalid');
    if (pins.has(addition.pin.selector) || reviewed.has(addition.pin.selector)) fail('successor.selector-duplicate');
    reviewed.add(addition.pin.selector);
    pins.set(addition.pin.selector, addition.pin);
  }
  candidate.manifest_id = review.successor_manifest_id;
  candidate.source_pins = [...pins.values()].sort((a, b) =>
    Buffer.compare(Buffer.from(a.selector), Buffer.from(b.selector)));
  candidate.material_digest = materialDigest(candidate);
  const manifest = parseDshGraphManifest(JSON.stringify(candidate));
  return {manifest, review_sha256, parent_file_sha256: review.parent.file_sha256,
    parent_material_digest: parent.material_digest,
    replaced_selectors: review.replacements.map(row => row.before.selector),
    added_selectors: review.additions.map(row => row.pin.selector)};
}

async function readBoundedRegular(path, maximum) {
  const before = await lstat(path);
  if (!before.isFile() || before.size > maximum) fail('successor.input-file-invalid');
  // Do not block on a replaced FIFO or follow a redirected input between
  // lstat and open. Descriptor identity is checked before any content read.
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)
    | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maximum) fail('successor.input-file-invalid');
    if (stat.dev !== before.dev || stat.ino !== before.ino) fail('successor.input-file-changed');
    // Bound allocation and growth reads even if the file changes after stat.
    const buffer = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const {bytesRead} = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) fail('successor.input-file-changed');
    return buffer.subarray(0, offset);
  } finally { await handle.close(); }
}

export async function prepareDshGraphSuccessor({parent_path, review_path, roots}) {
  const derived = deriveReviewedDshGraphSuccessor(
    await readBoundedRegular(parent_path, MAX_MANIFEST_BYTES),
    await readBoundedRegular(review_path, MAX_REVIEW_BYTES));
  // The parent may intentionally describe old bytes. Only the independently
  // derived candidate is checked, with ALL unchanged pins and package rows.
  const verified = await verifyDshGraphManifest(derived.manifest, {roots});
  if (!verified.ok) {
    throw Object.assign(new DshGraphManifestError('successor.source-unverified'),
      {reason_codes: verified.reason_codes, missing_source_refs: verified.missing_source_refs ?? []});
  }
  return {manifest: derived.manifest, receipt: Object.freeze({
    schema_version: 'are.dsh-reviewed-source-successor-receipt/v1',
    parent_file_sha256: derived.parent_file_sha256,
    parent_material_digest: derived.parent_material_digest,
    review_sha256: derived.review_sha256,
    manifest_id: derived.manifest.manifest_id,
    material_digest: derived.manifest.material_digest,
    replaced_selectors: derived.replaced_selectors, added_selectors: derived.added_selectors,
    verification: verified, output_writes: 0, implicit_download: false,
    qualification: 'unqualified', authority_effect: 'none',
  })};
}
