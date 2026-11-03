// Exact owner-approved WSL r15 consolidation only. Caller evidence is not
// verification or permission: the native verifier must enforce every check.
export const R15_ARCHIVE_ROOT = "/home/vlad_/are-benchmark-archive/g01-r15-r2-scratch-layout-probe-r1-20261002";
export const R15_CHECKOUTS = Object.freeze(["control/base", "control/work", "candidate/base", "candidate/work"].map(p => `${R15_ARCHIVE_ROOT}/scratch/${p}`));
export const R15_RECOVERY_SCOPE = Object.freeze({
  scope_id: "r15-four-rehearsal-checkouts-recoverable-cleanup",
  operation: "remove-exact-rehearsal-checkouts",
  targets: R15_CHECKOUTS,
  recovery_path: `${R15_ARCHIVE_ROOT}/R15-RECOVERY.tar.gz`,
  probe_sha256: "9e501a97e22d708096a6479b7142f16677d30b3468b4200485e6ea780f9fd740",
  cold_verify_sha256: "c6fcafc3e53d4d96f3085d1ea8865d6efadf39504198845b538eab04671ce117",
  full_member_comparison_passed: true,
  restore_test_passed: true,
  dependency_check_passed: true,
  mount_check_passed: true,
  active_user_check_passed: true,
  preserve_receipts: true,
});

export function isR15RecoveryEffectScope(routeId, effects, proposal) {
  if (routeId !== "CA2-ROUTE-IMPLEMENT" || !Array.isArray(effects)
    || effects.length !== 2 || !effects.includes("destructive") || !effects.includes("persistent-mutation")) return false;
  if (!proposal || typeof proposal !== "object" || Array.isArray(proposal)) return false;
  const digests = ["recovery_sha256", "member_manifest_sha256", "verifier_sha256"];
  const keys = [...Object.keys(R15_RECOVERY_SCOPE), ...digests].sort();
  if (JSON.stringify(Object.keys(proposal).sort()) !== JSON.stringify(keys)) return false;
  return Object.entries(R15_RECOVERY_SCOPE).every(([k, v]) => JSON.stringify(proposal[k]) === JSON.stringify(v))
    && digests.every(k => typeof proposal[k] === "string" && /^[0-9a-f]{64}$/.test(proposal[k]));
}
