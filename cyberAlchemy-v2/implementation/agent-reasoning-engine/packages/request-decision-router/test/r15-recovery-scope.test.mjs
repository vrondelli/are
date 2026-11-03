import assert from "node:assert/strict";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {resolve} from "node:path";
import {evaluateContinuation, loadVerifiedDecisionProfile} from "../index.mjs";
import {R15_RECOVERY_SCOPE} from "../src/r15-recovery-effect-scope.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
const profile = loadVerifiedDecisionProfile(resolve(root, "profiles/cyberalchemy-v1.json"), resolve(root, "../../../../..")).value;
const proposal = {...R15_RECOVERY_SCOPE, recovery_sha256: "a".repeat(64), member_manifest_sha256: "b".repeat(64), verifier_sha256: "c".repeat(64)};
const assess = (p = proposal, changes = {}) => evaluateContinuation({completion: {completion_id: "r15-test", status: "completed", continuation_required: true, evidence_refs: []}, options: [{option_id: "r15", route_id: "CA2-ROUTE-IMPLEMENT", effect_classes: ["destructive", "persistent-mutation"], reversible: true, owner_gate_ref: "Owner of the exact destructive scope", proposal: p, ...changes}]}, profile);
test("exact recoverable r15 proposal remains owner-gated, not globally destructive", () => {
  const result = assess();
  assert.equal(result.kind, "gate");
  assert.equal(result.options[0].posture, "admissible");
  assert.ok(result.owner_gate_refs.includes("Owner of the exact destructive scope"));
  assert.equal(result.options[0].route_constraints.exact_scope_exception, proposal.scope_id);
  assert.ok(!result.options[0].route_constraints.allowed_effect_classes.includes("destructive"));
});
for (const key of Object.keys(proposal)) test(`r15 rejects missing or changed ${key}`, () => {
  const missing = {...proposal}; delete missing[key];
  assert.equal(assess(missing).kind, "block");
  const changed = {...proposal, [key]: Array.isArray(proposal[key]) ? [...proposal[key], "/tmp/other"] : typeof proposal[key] === "boolean" ? false : "invalid"};
  assert.equal(assess(changed).kind, "block");
});
test("r15 rejects extra fields, parent/prefix targets, wrong routes, effects and irreversibility", () => {
  for (const p of [{...proposal, extra: true}, {...proposal, targets: proposal.targets.slice(0, 3)}, {...proposal, targets: proposal.targets.map(x => x + "/")}, {...proposal, targets: proposal.targets.map(x => x.replace(/\/base$/, ""))}, null]) assert.equal(assess(p).kind, "block");
  for (const changes of [{route_id: "CA2-ROUTE-BENCHMARK-RUN"}, {reversible: false}, {effect_classes: ["destructive"]}, {effect_classes: ["destructive", "persistent-mutation", "spend"]}]) assert.equal(assess(proposal, changes).kind, "block");
});
