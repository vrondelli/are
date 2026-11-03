import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync, readFileSync, writeFileSync, renameSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadVerifiedRepositoryPolicyBundle, computeRepositoryPolicyBundleDigest} from '../../request-decision-router/src/policy-bundle.mjs';
import {loadVerifiedRepositoryRuntimeBundle, computeRepositoryRuntimeBundleDigest} from '../src/repository-runtime-bundle.mjs';
import {boundSourceOwnerWorkspace, SOURCE_OWNER_WORKSPACE_BYTES} from '../src/source-owner-workspace.mjs';

const policySource = new URL('../../request-decision-router/profiles/cyberalchemy-route-pack-v1.json', import.meta.url);
const runtimeSource = new URL('../profiles/repository-runtime-v1.json', import.meta.url);
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'are-verified-source-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const policy = join(root, 'policy.json'), runtime = join(root, 'runtime.json');
  writeFileSync(policy, readFileSync(policySource));
  writeFileSync(runtime, readFileSync(runtimeSource));
  return {root, policy, runtime, options: {policy_bundle_path: policy, runtime_root: root}};
}

test('unchanged verified bytes reuse immutable representation, never mutable results', t => {
  const f = fixture(t);
  const policy = loadVerifiedRepositoryPolicyBundle(f.policy);
  const runtime = loadVerifiedRepositoryRuntimeBundle(f.runtime, f.options);
  assert.equal(policy.ok, true); assert.equal(runtime.ok, true);
  assert.equal(loadVerifiedRepositoryPolicyBundle(f.policy), policy);
  assert.equal(loadVerifiedRepositoryRuntimeBundle(f.runtime, f.options), runtime);
  assert.throws(() => {runtime.definition_catalog.changed = true;}, TypeError);
  assert.throws(() => {policy.value.consequence.max_direct_steps++;}, TypeError);
});

test('policy source tampering, removal and restoration are observed after a warm read', t => {
  const f = fixture(t), original = readFileSync(f.policy, 'utf8');
  assert.equal(loadVerifiedRepositoryPolicyBundle(f.policy).ok, true);
  const changed = JSON.parse(original); changed.authority_effect = 'write';
  writeFileSync(f.policy, JSON.stringify(changed));
  assert.equal(loadVerifiedRepositoryPolicyBundle(f.policy).ok, false);
  renameSync(f.policy, f.policy + '.away');
  assert.equal(loadVerifiedRepositoryPolicyBundle(f.policy).ok, false);
  writeFileSync(f.policy, original);
  assert.equal(loadVerifiedRepositoryPolicyBundle(f.policy).ok, true);
});

test('warm runtime reads still refuse changed, missing and incompatible live policy', t => {
  const f = fixture(t), original = readFileSync(f.policy, 'utf8');
  assert.equal(loadVerifiedRepositoryRuntimeBundle(f.runtime, f.options).ok, true);
  const changed = JSON.parse(original); changed.bundle_id += '-changed';
  changed.bundle_digest = computeRepositoryPolicyBundleDigest(changed);
  writeFileSync(f.policy, JSON.stringify(changed));
  const mismatch = loadVerifiedRepositoryRuntimeBundle(f.runtime, f.options);
  assert.equal(mismatch.ok, false);
  assert.ok(mismatch.reason_codes.includes('runtime-bundle.policy-bundle-digest-mismatch'));
  renameSync(f.policy, f.policy + '.away');
  assert.equal(loadVerifiedRepositoryRuntimeBundle(f.runtime, f.options).ok, false);
  writeFileSync(f.policy, original);
  assert.equal(loadVerifiedRepositoryRuntimeBundle(f.runtime, f.options).ok, true);
});

test('runtime replacement is revalidated; correctly sealed changed context is not stale', t => {
  const f = fixture(t), original = readFileSync(f.runtime, 'utf8');
  const first = loadVerifiedRepositoryRuntimeBundle(f.runtime, f.options);
  assert.equal(first.ok, true);
  const changed = JSON.parse(original); changed.definition_catalog.representation_test = 'new';
  writeFileSync(f.runtime, JSON.stringify(changed));
  assert.equal(loadVerifiedRepositoryRuntimeBundle(f.runtime, f.options).ok, false);
  changed.bundle_digest = computeRepositoryRuntimeBundleDigest(changed);
  writeFileSync(f.runtime + '.next', JSON.stringify(changed));
  renameSync(f.runtime + '.next', f.runtime);
  const next = loadVerifiedRepositoryRuntimeBundle(f.runtime, f.options);
  assert.equal(next.ok, true); assert.notEqual(next, first);
  assert.equal(next.definition_catalog.representation_test, 'new');
  renameSync(f.runtime, f.runtime + '.away');
  assert.equal(loadVerifiedRepositoryRuntimeBundle(f.runtime, f.options).ok, false);
  writeFileSync(f.runtime, '{');
  assert.equal(loadVerifiedRepositoryRuntimeBundle(f.runtime, f.options).ok, false);
});

test('runtime-root selection cannot reuse another destination projection', t => {
  const f = fixture(t);
  const first = loadVerifiedRepositoryRuntimeBundle(f.runtime, f.options);
  const next = loadVerifiedRepositoryRuntimeBundle(f.runtime, {...f.options, runtime_root: join(f.root, 'other')});
  assert.equal(first.ok, true); assert.equal(next.ok, true); assert.notEqual(first, next);
  assert.notDeepEqual(first.value, next.value);
});

test('oversized policy and runtime sources validate normally but are not retained', t => {
  const f = fixture(t);
  writeFileSync(f.policy, readFileSync(f.policy, 'utf8') + ' '.repeat(128 * 1024));
  const a = loadVerifiedRepositoryPolicyBundle(f.policy), b = loadVerifiedRepositoryPolicyBundle(f.policy);
  assert.equal(a.ok, true); assert.equal(b.ok, true); assert.notEqual(a, b);
  writeFileSync(f.runtime, readFileSync(f.runtime, 'utf8') + ' '.repeat(512 * 1024));
  const c = loadVerifiedRepositoryRuntimeBundle(f.runtime, f.options), d = loadVerifiedRepositoryRuntimeBundle(f.runtime, f.options);
  assert.equal(c.ok, true); assert.equal(d.ok, true); assert.notEqual(c, d);
});

test('source work and parsed caches share one unchanged pool; eviction preserves full source semantics', t => {
  const f = fixture(t), first = loadVerifiedRepositoryRuntimeBundle(f.runtime, f.options);
  assert.equal(first.ok, true);
  const warm = boundSourceOwnerWorkspace(128);
  assert.equal(warm.cache_retained_bytes > 0, true);
  assert.equal(warm.total_bytes <= SOURCE_OWNER_WORKSPACE_BYTES, true);
  const full = boundSourceOwnerWorkspace(SOURCE_OWNER_WORKSPACE_BYTES);
  assert.equal(full.cache_retained_bytes, 0); assert.equal(full.total_bytes, SOURCE_OWNER_WORKSPACE_BYTES);
  const fresh = loadVerifiedRepositoryRuntimeBundle(f.runtime, f.options);
  assert.equal(fresh.ok, true); assert.notEqual(fresh, first);
  assert.deepEqual(fresh.source_snapshot, first.source_snapshot);
  assert.equal(fresh.bundle_digest, first.bundle_digest);
  assert.equal(fresh.decision_profile.profile_digest, first.decision_profile.profile_digest);
  for (const size of [-1, 1.5, Infinity, SOURCE_OWNER_WORKSPACE_BYTES + 1])
    assert.throws(() => boundSourceOwnerWorkspace(size), /source-byte-limit/);
});

test('selected source caches leave bounded working headroom without dropping source content', t => {
  const f = fixture(t), first = loadVerifiedRepositoryRuntimeBundle(f.runtime, f.options);
  assert.equal(first.ok, true);
  assert.equal(SOURCE_OWNER_WORKSPACE_BYTES, 1024 * 1024);
  const bounded = boundSourceOwnerWorkspace(32 * 1024);
  assert.ok(bounded.cache_retained_bytes > 0);
  assert.ok(bounded.total_bytes <= SOURCE_OWNER_WORKSPACE_BYTES);
  assert.equal(loadVerifiedRepositoryRuntimeBundle(f.runtime, f.options), first);
  assert.throws(() => boundSourceOwnerWorkspace(SOURCE_OWNER_WORKSPACE_BYTES + 1), /source-byte-limit/);
});

// Open Questions: native admission/load acceptance belongs to the finishing DAG.
// Reusing verified representations is not a cached route decision or authority.
