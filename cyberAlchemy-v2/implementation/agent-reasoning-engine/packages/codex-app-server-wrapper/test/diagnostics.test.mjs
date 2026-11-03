import assert from "node:assert/strict";
import test from "node:test";

import {classifyBackendDiagnostic} from "../index.mjs";
import * as readDiagnostics from "../src/diagnostics.mjs";

test("backend diagnostics redact credentials and retain only a digest of source bytes", () => {
  const diagnostic = classifyBackendDiagnostic("password=hunter2 Bearer abc.def.ghi sk-secret123456 prompt body");
  assert.equal(diagnostic.secret_values_emitted, false);
  assert.equal(diagnostic.source_digest.length, 64);
  assert.doesNotMatch(diagnostic.preview, /hunter2|abc\.def|secret123456/u);
  assert.match(diagnostic.preview, /\[REDACTED\]/u);
});

test("backend diagnostics have an explicit byte ceiling", () => {
  const diagnostic = classifyBackendDiagnostic("x".repeat(4096), {maximum_bytes: 128});
  assert.equal(Buffer.byteLength(diagnostic.preview) <= 128, true);
  assert.equal(diagnostic.truncated, true);
});

test("hosted read diagnostics classify known failures without copying private error content", () => {
  assert.equal(typeof readDiagnostics.classifyHostedReadFailure, "function");
  for (const [error, classification, rpcCode] of [
    [{code: "rpc.request-timeout", message: "private prompt /private/state Bearer secret"}, "rpc-timeout", "rpc.request-timeout"],
    [{code: "rpc.transport-exited", message: "private prompt", details: {diagnostic: {preview: "secret"}}}, "transport-unavailable", "rpc.transport-exited"],
    [{code: "rpc.response-error", message: "private native payload", details: {data: {reason_codes: [
      "gateway.turn-history-not-durable", "private.prompt", "gateway.turn-history-not-durable"]}}}, "rpc-response-rejected", "rpc.response-error"],
    [new Error("windows-client.runtime-response-invalid"), "invalid-response", null],
    [new TypeError("private prompt"), "internal-failure", null],
    [{code: "rpc.private-prompt", message: "secret"}, "internal-failure", null],
  ]) {
    const value = readDiagnostics.classifyHostedReadFailure(error);
    assert.equal(value.classification, classification);
    assert.equal(value.rpc_code, rpcCode);
    assert.equal(value.authority_effect, "none");
    assert.equal(readDiagnostics.isHostedReadFailureDiagnostic(value), true);
    assert.doesNotMatch(JSON.stringify(value), /private|secret|payload|Bearer/);
    assert.deepEqual(Object.keys(value).sort(), ["authority_effect", "classification", "reason_codes", "rpc_code", "schema_version"]);
  }
});

test("hosted read diagnostics reject forged, malformed and oversized classifications", () => {
  assert.equal(typeof readDiagnostics.classifyHostedReadFailure, "function");
  const value = readDiagnostics.classifyHostedReadFailure({code: "rpc.response-error", details: {
    data: {reason_codes: ["gateway.turn-history-stale", "gateway.turn-history-stale"]}}});
  assert.deepEqual(value.reason_codes, ["gateway.turn-history-stale"]);
  for (const malformed of [null, "gateway.turn-history-stale", {}, {some: "not-a-function"},
    Array(9).fill("gateway.turn-history-stale")]) {
    assert.deepEqual(readDiagnostics.classifyHostedReadFailure({code: "rpc.response-error",
      details: {data: {reason_codes: malformed}}}).reason_codes, []);
  }
  for (const forged of [{...value, detail: "private"}, {...value, classification: "safe-to-retry"},
    {...value, rpc_code: "rpc.private"}, {...value, authority_effect: "granted"},
    {...value, reason_codes: ["gateway.private"]}, {...value, reason_codes: Array(9).fill("gateway.turn-history-stale")},
    {...value, reason_codes: ["gateway.turn-history-stale", "gateway.turn-history-stale"]},
    {...value, classification: "rpc-timeout"}, null]) {
    assert.equal(readDiagnostics.isHostedReadFailureDiagnostic(forged), false);
  }
});
