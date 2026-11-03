import assert from "node:assert/strict";
import test from "node:test";
import {digestValue} from "../../codex-app-server-wrapper/src/canonical.mjs";
import {createImprovementSignal, IMPROVEMENT_SIGNAL_SCHEMA, verifyEvolutionRecord} from "../index.mjs";
import {validGatewayCompletionSignal} from "../src/gateway-signal-record.mjs";

const completion = "a".repeat(64), semantic = "b".repeat(64);
const input = {kind: "semantic-evaluation-blocked", scope: "are.codex-wrapper.semantic-completion",
  observed_value: 1, expected_value: 0, metric: "blocked_completion_count",
  source_result_ref: `codex-turn-completed:${completion}`,
  provenance_refs: [`codex-completion:${completion}`, `semantic-summary:${semantic}`]};
const seal = signal => {
  const {record_id, record_digest, ...material} = signal;
  const digest = digestValue(material);
  return {...material, record_id: `improvement-signal:${digest}`, record_digest: digest};
};

test("gateway candidate contract accepts exactly the current producer's digest-only references", () => {
  for (let mask = 0; mask < 8; mask++) {
    const optional = ["context-envelope", "reasoning-receipt", "continuation-decision"]
      .filter((_, index) => mask & (1 << index)).map(kind => `${kind}:${"c".repeat(64)}`);
    const signal = createImprovementSignal({...input, provenance_refs: [...input.provenance_refs, ...optional]});
    assert.equal(validGatewayCompletionSignal(signal), true);
    assert.equal(JSON.stringify(signal).includes("private"), false);
  }
});

const cases = [
  ["extra private field", value => {value.private_text = "private message";}],
  ["wrong kind", value => {value.kind = "other";}],
  ["wrong scope", value => {value.scope = "private scope";}],
  ["text observed value", value => {value.observed_value = "private answer";}],
  ["wrong observed count", value => {value.observed_value = 2;}],
  ["wrong expected count", value => {value.expected_value = 1;}],
  ["wrong metric", value => {value.metric = "private metric";}],
  ["private timestamp", value => {value.occurred_at = "private date";}],
  ["unselected confidence", value => {value.confidence = 0.8;}],
  ["private source", value => {value.source_result_ref = "private source";}],
  ["noncanonical source hash", value => {value.source_result_ref = `codex-turn-completed:${"A".repeat(64)}`;}],
  ["missing completion link", value => {value.provenance_refs = [`semantic-summary:${semantic}`];}],
  ["missing semantic link", value => {value.provenance_refs = [`codex-completion:${completion}`];}],
  ["crossed completion link", value => {value.provenance_refs[0] = `codex-completion:${"c".repeat(64)}`;}],
  ["duplicate semantic category", value => {value.provenance_refs.push(`semantic-summary:${"d".repeat(64)}`);}],
  ["private provenance", value => {value.provenance_refs.push("private path");}],
  ["unknown provenance kind", value => {value.provenance_refs.push(`unknown:${"d".repeat(64)}`);}],
  ["invalid optional digest", value => {value.provenance_refs.push("context-envelope:short");}],
  ["non-array provenance", value => {value.provenance_refs = "private references";}],
  ["more than five references", value => {value.provenance_refs = [...input.provenance_refs,
    ...["c", "d", "e", "f"].map(digit => `context-envelope:${digit.repeat(64)}`)];}],
];
for (const [name, mutate] of cases) test(`gateway candidate refuses resealed ${name}`, () => {
  const material = structuredClone(createImprovementSignal(input)); mutate(material);
  const candidate = seal(material);
  assert.equal(verifyEvolutionRecord(candidate, IMPROVEMENT_SIGNAL_SCHEMA).ok, true,
    "The negative must have valid generic integrity rather than an accidental bad hash.");
  assert.equal(validGatewayCompletionSignal(candidate), false);
});

test("gateway contract refuses altered hashes, missing keys, non-JSON and oversized records without throwing", () => {
  const good = createImprovementSignal(input), missing = {...good}; delete missing.metric;
  for (const bad of [null, [], 1, "private", missing, {...good, record_digest: "0".repeat(64)},
    {...good, extra: "x".repeat(2048)}, {...good, [Symbol("private")]: "private"}])
    assert.equal(validGatewayCompletionSignal(bad), false);
  const cyclic = {...good}; cyclic.provenance_refs = [cyclic];
  assert.equal(validGatewayCompletionSignal(cyclic), false);
});
