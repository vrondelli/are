import assert from "node:assert/strict";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
import {spawnSync} from "node:child_process";
import test from "node:test";

import {emitCompletionImprovementSignals} from "../../codex-app-server-wrapper/src/evolution-signals.mjs";
import {createGatewayEvolutionSignalIntake} from "../src/gateway-signal-intake.mjs";
import {observeGatewayEvolutionSignals} from "../src/gateway-signal-observer.mjs";
import {createImprovementSignal} from "../index.mjs";
import {recoverReasoningStateLedger} from "../../reasoning-state-runtime/index.mjs";

test("checkpointed generic semantic-shaped records do not become verified gateway candidates", () => {
  const directory = mkdtempSync(resolve(tmpdir(), "are-signal-observer-foreign-"));
  const logPath = resolve(directory, "signals.jsonl");
  let ledger, intake;
  try {
    const signal = createImprovementSignal({kind: "semantic-evaluation-blocked", scope: "other-domain",
      source_result_ref: "private source", observed_value: "private answer", provenance_refs: ["private path"]});
    const recovered = recoverReasoningStateLedger({path: logPath, ledger_id: "are-evolution-gateway-signal-inbox/v1"});
    assert.equal(recovered.ok, true); ledger = recovered.ledger;
    const appended = ledger.append({event_kind: "evolution.improvement-signal-candidate",
      idempotency_key: signal.record_id, content: signal, provenance_refs: signal.provenance_refs});
    assert.equal(appended.ok, true);
    const epoch = ledger.seal({event_digests: [appended.event.event_digest], consumer_ref: "are-gateway-evolution-signals",
      request_ref: signal.record_id, frontier: {kind: "candidate-signal-only"}});
    assert.equal(epoch.ok, true);
    assert.equal(ledger.checkpoint({checkpoint_kind: "manual", epoch: epoch.value,
      subject_digest: signal.record_digest}).ok, true);
    ledger.close(); ledger = null;
    const before = readFileSync(logPath, "utf8");
    const observed = observeGatewayEvolutionSignals({log_path: logPath});
    assert.equal(observed.evidence_status, "unavailable");
    assert.deepEqual(observed.reason_codes, ["evolution.signal-log-record-invalid"]);
    assert.equal(observed.candidate_count, null); assert.deepEqual(observed.candidates, []);
    assert.doesNotMatch(JSON.stringify(observed), /private source|private answer|private path/);
    assert.equal(readFileSync(logPath, "utf8"), before);
    assert.throws(() => {intake = createGatewayEvolutionSignalIntake({log_path: logPath});},
      /invalid candidate record/);
    assert.equal(readFileSync(logPath, "utf8"), before, "Recovery must not migrate or remove unsupported evidence.");
  } finally {
    ledger?.close(); intake?.close(); rmSync(directory, {recursive: true, force: true});
  }
});

test("gateway candidate observer reads a checkpointed inbox without exposing turn content or opening a writer", async () => {
  const directory = mkdtempSync(resolve(tmpdir(), "are-signal-observer-"));
  const logPath = resolve(directory, "signals.jsonl");
  try {
    const intake = createGatewayEvolutionSignalIntake({log_path: logPath});
    const result = await emitCompletionImprovementSignals({configuration: {enabled: true, trigger: "turn/completed"},
      completion_message: {params: {turn: {status: "completed", items: [{text: "private answer"}]}}},
      completion_digest: "a".repeat(64), semantic_completion: {ok: false, disposition: "block", summary_digest: "b".repeat(64)},
      ...intake});
    assert.equal(result.disposition, "emitted");
    const before = readFileSync(logPath, "utf8");
    const observed = observeGatewayEvolutionSignals({log_path: logPath});
    assert.equal(observed.evidence_status, "verified");
    assert.equal(observed.candidate_count, 1);
    assert.equal(observed.candidates[0].kind, "semantic-evaluation-blocked");
    assert.match(observed.candidates[0].record_digest, /^[a-f0-9]{64}$/);
    assert.doesNotMatch(JSON.stringify(observed), /private answer|signals\.jsonl|source_result_ref|provenance_refs/);
    assert.equal(readFileSync(logPath, "utf8"), before);
    assert.equal(intake.close().ok, true);

    const cli = spawnSync(process.execPath, [new URL("../bin/observe-gateway-signals.mjs", import.meta.url).pathname,
      "--json", "--log", logPath], {encoding: "utf8"});
    assert.equal(cli.status, 0);
    assert.equal(JSON.parse(cli.stdout).candidate_count, 1);
  } finally {
    rmSync(directory, {recursive: true, force: true});
  }
});

test("gateway candidate observer fails closed for missing and torn evidence", () => {
  const directory = mkdtempSync(resolve(tmpdir(), "are-signal-observer-invalid-"));
  const logPath = resolve(directory, "signals.jsonl");
  try {
    assert.equal(observeGatewayEvolutionSignals({log_path: logPath}).evidence_status, "unavailable");
    writeFileSync(logPath, "{\"partial\":true}");
    assert.equal(observeGatewayEvolutionSignals({log_path: logPath}).evidence_status, "unavailable");
  } finally {
    rmSync(directory, {recursive: true, force: true});
  }
});

test("a valid new signal tail cannot borrow the older candidate's checkpoint", async () => {
  const directory = mkdtempSync(resolve(tmpdir(), "are-signal-observer-tail-"));
  const logPath = resolve(directory, "signals.jsonl");
  let intake, ledger;
  try {
    intake = createGatewayEvolutionSignalIntake({log_path: logPath});
    const emitted = await emitCompletionImprovementSignals({configuration: {enabled: true, trigger: "turn/completed"},
      completion_message: {params: {turn: {status: "completed"}}}, completion_digest: "a".repeat(64),
      semantic_completion: {ok: false, disposition: "block", summary_digest: "b".repeat(64)}, ...intake});
    assert.equal(emitted.disposition, "emitted"); intake.close(); intake = null;
    const recovered = recoverReasoningStateLedger({path: logPath, ledger_id: "are-evolution-gateway-signal-inbox/v1"});
    assert.equal(recovered.ok, true); ledger = recovered.ledger;
    const signal = createImprovementSignal({kind: "semantic-evaluation-blocked", scope: "are.codex-wrapper.semantic-completion",
      observed_value: 1, expected_value: 0, metric: "blocked_completion_count",
      source_result_ref: `codex-turn-completed:${"c".repeat(64)}`,
      provenance_refs: [`codex-completion:${"c".repeat(64)}`, `semantic-summary:${"d".repeat(64)}`]});
    assert.equal(ledger.append({event_kind: "evolution.improvement-signal-candidate", idempotency_key: signal.record_id,
      content: signal, provenance_refs: signal.provenance_refs}).ok, true);
    ledger.close(); ledger = null; // Deliberately no new seal/checkpoint.
    const before = readFileSync(logPath, "utf8");
    const observed = observeGatewayEvolutionSignals({log_path: logPath});
    assert.equal(observed.evidence_status, "unavailable");
    assert.equal(observed.candidate_count, null); assert.deepEqual(observed.candidates, []);
    assert.deepEqual(observed.reason_codes, ["evolution.signal-log-uncheckpointed"]);
    assert.throws(() => {intake = createGatewayEvolutionSignalIntake({log_path: logPath});}, /recovery failed/);
    assert.equal(readFileSync(logPath, "utf8"), before);
  } finally {
    intake?.close(); ledger?.close(); rmSync(directory, {recursive: true, force: true});
  }
});
