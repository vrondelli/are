import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import test from "node:test";
import {canonicalJson, canonicalizeJson} from "../../intent-route-resolver/index.mjs";
import {materializeInteractionHypothesis, materializeInteractionLearningPackage,
  materializeInteractionLiveValidation, materializeInteractionOfflineScreen,
  materializeInteractionOwnerDecision, verifyInteractionHypothesis} from "../src/interaction-learning-cycle-v1.mjs";

const digest = value => createHash("sha256").update(canonicalJson(canonicalizeJson(value))).digest("hex");
function seal(value, key) {
  const copy = structuredClone(value); delete copy[key];
  return {...copy, [key]: digest(copy)};
}
function inputs() {
  const baseline = seal({schema_version: "are.interaction-learning-baseline/v1", status: "BASELINE_MEASURED",
    overall: {episode_success_rate: 0.5}, diagnostic_counts: {scope_transition: 1},
    partition_policy: {discovery: 0.6, validation: 0.2, holdout: 0.2},
    partitions: {validation: {episode_refs: ["episode-1"]}}}, "baseline_digest");
  const hypothesis = materializeInteractionHypothesis({cycle_id: "binding-cycle", baseline});
  const offline_screen = materializeInteractionOfflineScreen({baseline, hypothesis,
    labels: [{episode_id: "episode-1", outcome: "failure", primary_category: "scope_transition", contributing_categories: []}]});
  const run_manifest = seal({schema_version: "are.interaction-learning-live-run/v1", cycle_id: hypothesis.cycle_id,
    authority_effect: "none", hypothesis_digest: hypothesis.hypothesis_digest, scenario_count: 20,
    scenarios: Array.from({length: 20}, (_, i) => ({scenario_id: `scenario-${i}`, response_digest: "a".repeat(64)}))}, "run_digest");
  const verdicts = run_manifest.scenarios.map(s => ({scenario_id: s.scenario_id, outcome: "success",
    primary_category: "none", evaluator_id: "independent:test", evidence_note: "Bounded fixture review.", critical_regression: false}));
  const validation = materializeInteractionLiveValidation({hypothesis, run_manifest, verdicts});
  return {baseline, hypothesis, offline_screen, run_manifest, verdicts, validation};
}

for (const [name, mutate, reseal] of [
  ["changed response bytes with retained digest", r => {r.scenarios[0].response_digest = "b".repeat(64);}, false],
  ["foreign cycle", r => {r.cycle_id = "foreign-cycle";}, true],
  ["wrong scenario count", r => {r.scenario_count = 19;}, true],
  ["missing scenario identity", r => {delete r.scenarios[0].scenario_id;}, true],
  ["invalid response digest", r => {r.scenarios[0].response_digest = "not-a-digest";}, true],
]) test(`prospective assessment refuses ${name}`, () => {
  const v = inputs(); let r = structuredClone(v.run_manifest); mutate(r);
  if (reseal) r = seal(r, "run_digest");
  assert.throws(() => materializeInteractionLiveValidation({...v, run_manifest: r}), /interaction-validation/);
});

for (const [name, mutate] of [
  ["missing critical regression", v => {delete v.critical_regression;}],
  ["text critical regression", v => {v.critical_regression = "false";}],
  ["empty evaluator", v => {v.evaluator_id = "";}],
  ["empty evidence", v => {v.evidence_note = "";}],
  ["unknown verdict field", v => {v.unreviewed_content = "not settlement evidence";}],
]) test(`prospective assessment refuses ${name}`, () => {
  const v = inputs(); mutate(v.verdicts[0]);
  assert.throws(() => materializeInteractionLiveValidation(v), /interaction-validation.verdict-invalid/);
});

test("a correctly sealed success label cannot overrule a failed numerical comparison", () => {
  const v = inputs(); v.verdicts.slice(0, 12).forEach(row => {row.outcome = "failure"; row.primary_category = "scope_transition";});
  const rejected = materializeInteractionLiveValidation(v);
  assert.equal(rejected.disposition, "candidate-rejected");
  const forged = seal({...rejected, disposition: "candidate-supported", reason_codes: []}, "validation_digest");
  assert.throws(() => materializeInteractionLearningPackage({...v, validation: forged}), /interaction-package/);
});

for (const [name, mutate] of [
  ["foreign validation cycle", v => {v.cycle_id = "foreign-cycle";}],
  ["invented support statistics", v => {v.counts.success = 21;}],
  ["invented confidence interval", v => {v.wilson_95.lower = 1;}],
  ["removed critical verdict", v => {delete v.verdicts[0].critical_regression;}],
]) test(`packaging refuses resealed ${name}`, () => {
  const v = inputs(); let changed = structuredClone(v.validation); mutate(changed);
  changed = seal(changed, "validation_digest");
  assert.throws(() => materializeInteractionLearningPackage({...v, validation: changed}), /interaction-package/);
});

test("screen and hypothesis cannot borrow a foreign cycle or historical baseline", () => {
  const v = inputs();
  for (const fields of [{cycle_id: "foreign-cycle"}, {baseline_digest: "b".repeat(64)}]) {
    const offline_screen = seal({...v.offline_screen, ...fields}, "screen_digest");
    assert.throws(() => materializeInteractionLearningPackage({...v, offline_screen}), /interaction-package/);
  }
});

test("revised hypotheses require sealed same-cycle predecessor counterevidence", () => {
  const v = inputs(); v.verdicts.forEach(row => {row.outcome = "failure"; row.primary_category = "scope_transition";});
  const prior = materializeInteractionLiveValidation(v);
  const revised = materializeInteractionHypothesis({cycle_id: v.hypothesis.cycle_id, baseline: v.baseline, revision: 2, prior_validation: prior});
  assert.equal(revised.prior_counterevidence.validation_digest, prior.validation_digest);
  for (const bad of [
    {...prior, reason_codes: ["invented-counterevidence"]},
    seal({...prior, cycle_id: "foreign-cycle"}, "validation_digest"),
    seal({...prior, hypothesis_id: "unrelated-hypothesis"}, "validation_digest"),
    seal({...prior, historical_baseline_rate: 0.1}, "validation_digest"),
  ]) assert.throws(() => materializeInteractionHypothesis({cycle_id: v.hypothesis.cycle_id, baseline: v.baseline, revision: 2, prior_validation: bad}), /interaction-hypothesis.revision-invalid/);
});

test("the frozen hypothesis cannot relax its empirical acceptance contract by resealing", () => {
  const v = inputs();
  const hypothesis = seal({...v.hypothesis, experiment: {...v.hypothesis.experiment, minimum_live_sample: 1, numeric_completion_target: 0}}, "hypothesis_digest");
  assert.equal(verifyInteractionHypothesis(hypothesis), false);
});

test("packaging requires the original sealed prospective run, not only a validation reference", () => {
  const v = inputs(); const {run_manifest, ...withoutRun} = v;
  assert.throws(() => materializeInteractionLearningPackage(withoutRun), /interaction-package/);
  const changed = seal({...run_manifest, model: "substituted-model"}, "run_digest");
  assert.throws(() => materializeInteractionLearningPackage({...v, run_manifest: changed}), /interaction-package/);
});

test("retention requires the complete matching evidence bundle and refuses a resealed package substitute", () => {
  const v = inputs(), learning_package = materializeInteractionLearningPackage(v);
  assert.throws(() => materializeInteractionOwnerDecision({learning_package, decision_ref: "fixture:review"}), /package-evidence-invalid/);
  const forged = seal({...learning_package, candidate_change: {...learning_package.candidate_change, candidate_ref: "substituted-candidate"}}, "package_digest");
  assert.throws(() => materializeInteractionOwnerDecision({learning_package: forged, decision_ref: "fixture:review", evidence: v}), /package-evidence-invalid/);
  const decision = materializeInteractionOwnerDecision({learning_package, decision_ref: "fixture:review", evidence: v});
  assert.equal(decision.retained_package_digest, learning_package.package_digest);
  assert.equal(decision.activation, "none");
});

test("valid positive, indeterminate, and critical negative results keep their distinct meanings", () => {
  const v = inputs();
  const supported = materializeInteractionLearningPackage(v);
  assert.equal(materializeInteractionOwnerDecision({learning_package: supported, decision_ref: "fixture:review", evidence: v}).activation, "none");
  for (const [field, value, code] of [["outcome", "indeterminate", "live-sample-below-minimum"], ["critical_regression", true, "critical-regression"]]) {
    const verdicts = structuredClone(v.verdicts); verdicts[0][field] = value;
    const validation = materializeInteractionLiveValidation({...v, verdicts});
    assert.equal(validation.disposition, "candidate-rejected");
    assert.ok(validation.reason_codes.includes(code));
    const negative = materializeInteractionLearningPackage({...v, validation});
    assert.equal(negative.decision, "preserve-negative-result");
    assert.throws(() => materializeInteractionOwnerDecision({learning_package: negative, decision_ref: "fixture:review"}), /package-not-retainable/);
  }
});

test("production assess/package CLI refuses invalid evidence before creating or replacing stage artifacts", () => {
  const root = mkdtempSync(join(tmpdir(), "are-cycle-boundary-"));
  try {
    const v = inputs(), dir = join(root, "cycles", v.hypothesis.cycle_id);
    mkdirSync(dir, {recursive: true});
    const write = (n, value) => {const path = join(dir, n); writeFileSync(path, JSON.stringify(value), {mode: 0o600}); return path;};
    const hypothesis_path = write("hypothesis.json", v.hypothesis);
    const baseline_path = write("baseline.json", v.baseline);
    const offline_screen_path = write("offline-screen.json", v.offline_screen);
    const bad = structuredClone(v.run_manifest); bad.scenarios[0].response_digest = "b".repeat(64);
    const run_manifest_path = write("live-run.json", bad);
    const cli = fileURLToPath(new URL("../bin/interaction-learning.mjs", import.meta.url));
    const invoke = (operation, input) => {
      const out = spawnSync(process.execPath, [cli, "--root", root], {input: JSON.stringify({schema_version: "are.interaction-learning-cli-request/v1", operation, cycle_id: v.hypothesis.cycle_id, input}), encoding: "utf8"});
      assert.equal(out.status, 2, out.stdout); const result = JSON.parse(out.stdout);
      assert.equal(result.ok, false); assert.equal(result.authority_effect, "none");
    };
    const before = readdirSync(dir).sort();
    invoke("assess", {hypothesis_path, run_manifest_path, verdicts: v.verdicts});
    assert.deepEqual(readdirSync(dir).sort(), before); assert.equal(existsSync(join(dir, "receipts")), false);
    write("validation.json", v.validation);
    const validation_path = join(dir, "validation.json");
    write("learning-package.json", {retained_marker: "unchanged"});
    const retained = readFileSync(join(dir, "learning-package.json"));
    write("validation.json", seal({...v.validation, counts: {...v.validation.counts, success: 21}}, "validation_digest"));
    invoke("package", {hypothesis_path, baseline_path, offline_screen_path, validation_path});
    assert.deepEqual(readFileSync(join(dir, "learning-package.json")), retained);
    assert.equal(existsSync(join(dir, "receipts")), false);
  } finally {rmSync(root, {recursive: true, force: true});}
});

function retainedArtifacts() {
  const root = fileURLToPath(new URL("../evidence/interaction-learning-objective-cycle-v1/runtime/cycles/interaction-learning-objective-cycle-v1/", import.meta.url));
  const names = ["baseline.json", "owner-decision.json", ...[1, 2, 3, 4].flatMap(revision => {
    const suffix = revision === 1 ? "" : `-v${revision}`;
    return ["hypothesis", "offline-screen", "live-run", "validation", "learning-package"].map(name => `${name}${suffix}.json`);
  })];
  const bytes = new Map(names.map(name => [name, readFileSync(join(root, name))]));
  const value = name => JSON.parse(bytes.get(name));
  const evidence = revision => {
    const suffix = revision === 1 ? "" : `-v${revision}`;
    return {baseline: value("baseline.json"), hypothesis: value(`hypothesis${suffix}.json`),
      offline_screen: value(`offline-screen${suffix}.json`), run_manifest: value(`live-run${suffix}.json`), validation: value(`validation${suffix}.json`)};
  };
  return {root, bytes, value, evidence, assertUnchanged: () => {for (const [name, before] of bytes) assert.deepEqual(readFileSync(join(root, name)), before, name);}};
}

test("all four retained cycle revisions replay exactly without rewriting historical evidence", () => {
  const saved = retainedArtifacts();
  for (const revision of [1, 2, 3, 4]) {
    const v = saved.evidence(revision), suffix = revision === 1 ? "" : `-v${revision}`;
    const rebuilt = materializeInteractionHypothesis({cycle_id: v.hypothesis.cycle_id, baseline: v.baseline,
      revision, prior_validation: revision === 1 ? null : saved.evidence(revision - 1).validation});
    assert.deepEqual(rebuilt, v.hypothesis);
    assert.deepEqual(materializeInteractionLiveValidation({...v, verdicts: v.validation.verdicts}), v.validation);
    assert.deepEqual(materializeInteractionLearningPackage(v), saved.value(`learning-package${suffix}.json`));
    assert.equal(v.validation.disposition, revision === 4 ? "candidate-supported" : "candidate-rejected");
  }
  const evidence = saved.evidence(4), learning_package = saved.value("learning-package-v4.json");
  assert.deepEqual(materializeInteractionOwnerDecision({learning_package, evidence,
    decision_ref: saved.value("owner-decision.json").decision_ref}), saved.value("owner-decision.json"));
  saved.assertUnchanged();
});

test("production CLI packages all retained revisions and closes only matching evidence, on disposable copies", () => {
  const saved = retainedArtifacts(), root = mkdtempSync(join(tmpdir(), "are-cycle-cli-replay-"));
  try {
    const cycle_id = saved.evidence(4).hypothesis.cycle_id, dir = join(root, "cycles", cycle_id);
    mkdirSync(dir, {recursive: true});
    for (const [name, bytes] of saved.bytes) writeFileSync(join(dir, name), bytes, {mode: 0o600});
    const cli = fileURLToPath(new URL("../bin/interaction-learning.mjs", import.meta.url));
    const invoke = (operation, input, status = 0) => {
      const out = spawnSync(process.execPath, [cli, "--root", root], {input: JSON.stringify({schema_version: "are.interaction-learning-cli-request/v1", operation, cycle_id, input}), encoding: "utf8"});
      assert.equal(out.status, status, out.stdout); const result = JSON.parse(out.stdout);
      assert.equal(result.ok, status === 0); assert.equal(result.authority_effect, "none"); return result;
    };
    for (const revision of [1, 2, 3, 4]) {
      const suffix = revision === 1 ? "" : `-v${revision}`;
      const out = invoke(`package${suffix}`, {baseline_path: join(dir, "baseline.json"), hypothesis_path: join(dir, `hypothesis${suffix}.json`),
        offline_screen_path: join(dir, `offline-screen${suffix}.json`), validation_path: join(dir, `validation${suffix}.json`)});
      assert.deepEqual(out.value, saved.value(`learning-package${suffix}.json`));
      assert.equal(existsSync(out.receipt_path), true);
    }
    const closeInput = {learning_package_path: join(dir, "learning-package-v4.json"), decision_ref: saved.value("owner-decision.json").decision_ref};
    assert.deepEqual(invoke("close", closeInput).value, saved.value("owner-decision.json"));
    const decisionBefore = readFileSync(join(dir, "owner-decision.json")), receiptBefore = readFileSync(join(dir, "receipts", "close.json"));
    const badRun = saved.value("live-run-v4.json"); badRun.scenarios[0].response_digest = "b".repeat(64);
    writeFileSync(join(dir, "live-run-v4.json"), JSON.stringify(badRun), {mode: 0o600});
    invoke("close", closeInput, 2);
    assert.deepEqual(readFileSync(join(dir, "owner-decision.json")), decisionBefore);
    assert.deepEqual(readFileSync(join(dir, "receipts", "close.json")), receiptBefore);
    saved.assertUnchanged();
  } finally {rmSync(root, {recursive: true, force: true});}
});
