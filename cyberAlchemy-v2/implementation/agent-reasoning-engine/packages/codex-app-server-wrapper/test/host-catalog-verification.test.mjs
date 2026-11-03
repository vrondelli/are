import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import test from "node:test";

import {verifyHostMethodCatalog} from "../src/host-catalog-verification.mjs";
import legacyCatalog from "../src/host-client-method-catalog.v1.json" with {type: "json"};
import candidateCatalog from "../src/host-client-method-catalog.codex-0162.candidate.json" with {type: "json"};
import {gatewayClientMethodPosture, hostMethodCatalogBindingCheck} from "../src/host-method-policy.mjs";

const catalogFixtureBinary = process.env.ARE_TEST_CODEX_BINARY ?? "/mnt/c/Users/vlad_/.codex/bin/wsl/9cc1f56409152293/codex";
const candidateFixtureBinary = process.env.ARE_TEST_CANDIDATE_CODEX_BINARY
  ?? "/mnt/c/Users/vlad_/.codex/bin/wsl/a9192f889b509711/codex";

test("candidate host catalog preserves the closed admission policy without replacing the default binding", () => {
  assert.equal(candidateCatalog.observed_codex_version, "codex-cli 0.162.0-alpha.2");
  assert.equal(candidateCatalog.client_request_methods.length, 170);
  assert.equal(candidateCatalog.server_notification_methods.length, 84);
  assert.equal(candidateCatalog.server_request_methods.length, 11);
  for (const key of ["admitted_gateway_requests", "admitted_gateway_notifications", "admitted_wrapper_local_requests"]) {
    assert.deepEqual(candidateCatalog[key], legacyCatalog[key]);
  }
  const added = candidateCatalog.client_request_methods.filter(method => !legacyCatalog.client_request_methods.includes(method));
  assert.equal(added.length, 6);
  for (const method of added) {
    assert.equal(candidateCatalog.admitted_gateway_requests.includes(method), false);
    assert.equal(gatewayClientMethodPosture({id: 1, method}).kind, "rejected");
  }
  assert.equal(hostMethodCatalogBindingCheck(candidateCatalog.observed_codex_version), false);
  assert.equal(hostMethodCatalogBindingCheck(legacyCatalog.observed_codex_version), true);
});

test("unsupported catalog selections fail before executing the configured command", () => {
  for (const expected_version of ["latest", "codex-cli 0.162.0-alpha.3", {}, null]) {
    const r = verifyHostMethodCatalog({command: "/absent/should-not-execute", expected_version});
    assert.equal(r.ok, false);
    assert.equal(r.reason, "host.method-catalog-selection-unsupported");
  }
});

test('catalog propagates only the actual pinned executable owner read diagnostic', t => {
  const directory = mkdtempSync(join(tmpdir(), 'are-catalog-absent-binary-'));
  t.after(() => rmSync(directory, {recursive: true, force: true}));
  const result = verifyHostMethodCatalog({command: join(directory, 'absent'),
    expected_version: 'codex-cli 0.162.0-alpha.17.2'});
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'host.successor-binary-unreadable');
  assert.deepEqual(result.executable_read_diagnostic, {schema_version: 'are.executable-read-failure/v1',
    stage: 'pathname-before', os_code: 'ENOENT', bytes_read: 0,
    binary_invocation_attempted: false, authority_effect: 'none'});
  assert.doesNotMatch(JSON.stringify(result), /absent|are-catalog-absent-binary/);
});

test('actual gateway preserves failed successor identity instead of reporting unobserved version drift', t => {
  const directory = mkdtempSync(join(tmpdir(), 'are-catalog-startup-refusal-'));
  t.after(() => rmSync(directory, {recursive: true, force: true}));
  const packageRoot = fileURLToPath(new URL('../', import.meta.url));
  // Node is intentionally not the pinned Codex executable. Identity verification
  // must refuse BEFORE version/schema/native backend execution or socket creation.
  const result = spawnSync(process.execPath, [join(packageRoot, 'bin/are-codex-gateway.mjs'),
    '--development-live', '--config', join(packageRoot, 'profiles/repository-codex-0162-alpha17.candidate.json'),
    '--repository-root', resolve(packageRoot, '../../../../..'), '--backend', 'direct-stdio',
    '--codex-command', process.execPath, '--listen', join(directory, 'gateway.sock')],
    {encoding: 'utf8', timeout: 30000});
  assert.equal(result.status, 4, result.stderr);
  const records = result.stderr.trim().split('\n').map(line => JSON.parse(line));
  const failure = records.find(row => row.schema_version === 'are.gateway-start-failure/v1');
  assert.equal(failure?.reason, 'gateway.host-method-catalog-verification-failed');
  assert.match(failure.detail, /^host\.successor-binary-/);
  assert.equal(failure.detail, failure.verification.reason);
  assert.equal(failure.verification.observed_codex_version, null);
  assert.equal(failure.verification.ok, false);
  assert.equal(records.some(row => row.reason_codes?.includes('protocol.codex-version-drift')), false);
  assert.equal(existsSync(join(directory, 'gateway.sock')), false);
});

test('actual gateway retains uppercase schema names in bounded catalog diagnostics', t => {
  const directory = mkdtempSync(join(tmpdir(), 'are-catalog-schema-refusal-'));
  t.after(() => rmSync(directory, {recursive: true, force: true}));
  const shim = join(directory, 'host.mjs');
  writeFileSync(shim, `import {writeFileSync} from 'node:fs';
if(process.argv.includes('--version'))process.stdout.write('codex-cli 0.162.0-alpha.2\\n');
else writeFileSync(process.argv[process.argv.indexOf('--out')+1]+'/ClientRequest.json','{}');`);
  const packageRoot = fileURLToPath(new URL('../', import.meta.url));
  const result = spawnSync(process.execPath, [join(packageRoot, 'bin/are-codex-gateway.mjs'),
    '--development-live', '--config', join(packageRoot, 'profiles/repository-codex-0162.candidate.json'),
    '--repository-root', resolve(packageRoot, '../../../../..'), '--backend', 'direct-stdio',
    '--codex-command', process.execPath, '--codex-prefix-arg', shim, '--listen', join(directory, 'gateway.sock')],
    {encoding: 'utf8', timeout: 30000});
  assert.equal(result.status, 4, result.stderr);
  const failure = result.stderr.trim().split('\n').map(line => JSON.parse(line))
    .find(row => row.schema_version === 'are.gateway-start-failure/v1');
  assert.equal(failure?.detail, 'host.method-catalog-schema-drift:ClientRequest.json');
  assert.equal(failure.verification.reason, failure.detail);
  assert.equal(existsSync(join(directory, 'gateway.sock')), false);
});

test("explicit candidate selection still refuses wrong version and changed same-version schemas", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "are-candidate-catalog-negative-"));
  t.after(() => rmSync(directory, {recursive: true, force: true}));
  const shim = join(directory, "host.mjs"), marker = join(directory, "generated");
  for (const version of [legacyCatalog.observed_codex_version, candidateCatalog.observed_codex_version]) {
    writeFileSync(shim, `import {writeFileSync} from "node:fs";
if (process.argv.includes("--version")) process.stdout.write(${JSON.stringify(version)} + "\\n");
else {writeFileSync(${JSON.stringify(marker)}, "generated");
const out = process.argv[process.argv.indexOf("--out") + 1];writeFileSync(out + "/ClientRequest.json", "{}\\n");}
`);
    const r = verifyHostMethodCatalog({command: process.execPath, prefix_args: [shim],
      expected_version: candidateCatalog.observed_codex_version});
    assert.equal(r.ok, false);
    assert.equal(r.reason, version === legacyCatalog.observed_codex_version
      ? "host.method-catalog-version-drift" : "host.method-catalog-schema-drift:ClientRequest.json");
    assert.equal(existsSync(marker), version === candidateCatalog.observed_codex_version);
  }
});

test("installed candidate verifies all four exact schemas only with explicit version selection",
  {skip: !existsSync(candidateFixtureBinary) && "Candidate native Codex binary unavailable"}, () => {
    const defaultResult = verifyHostMethodCatalog({command: candidateFixtureBinary});
    assert.equal(defaultResult.ok, false);
    assert.equal(defaultResult.reason, "host.method-catalog-version-drift");
    const selected = verifyHostMethodCatalog({command: candidateFixtureBinary,
      expected_version: candidateCatalog.observed_codex_version});
    assert.equal(selected.ok, true, JSON.stringify(selected));
    assert.equal(selected.request_methods, 170);
    assert.equal(selected.server_notification_methods, 84);
    assert.equal(selected.server_request_methods, 11);
    assert.deepEqual(selected.schema_fields, {thread_start_dynamic_tools_declared: true,
      thread_resume_dynamic_tools_declared: false});
  });

test("catalog diagnostic CLI parses a closed explicit selection and never silently upgrades",
  {skip: !existsSync(candidateFixtureBinary) && "Candidate native Codex binary unavailable"}, () => {
    const script = new URL("../scripts/verify-host-method-catalog.mjs", import.meta.url).pathname;
    const explicit = spawnSync(process.execPath, [script, candidateFixtureBinary,
      "--expected-version", candidateCatalog.observed_codex_version], {encoding: "utf8"});
    assert.equal(explicit.status, 0, explicit.stderr);
    assert.equal(JSON.parse(explicit.stdout).ok, true);
    const implicit = spawnSync(process.execPath, [script, candidateFixtureBinary], {encoding: "utf8"});
    assert.equal(implicit.status, 1);
    assert.equal(JSON.parse(implicit.stderr).reason, "host.method-catalog-version-drift");
    for (const args of [["--expected-version"], ["--expected-version", "latest"],
      ["--unexpected", candidateCatalog.observed_codex_version],
      ["--expected-version", candidateCatalog.observed_codex_version, "--extra"]]) {
      const result = spawnSync(process.execPath, [script, candidateFixtureBinary, ...args], {encoding: "utf8"});
      assert.notEqual(result.status, 0);
      assert.equal(result.stdout, "");
    }
  });

test("configured command prefix verifies all four pinned host schemas", {skip: !existsSync(catalogFixtureBinary) && "Pinned Codex schema fixture unavailable"}, () => {
  const directory = mkdtempSync(join(tmpdir(), "are-catalog-prefix-"));
  const shim = join(directory, "host-shim.mjs");
  const argumentLog = join(directory, "arguments.jsonl");
  writeFileSync(shim, `import {execFileSync} from "node:child_process";
import {appendFileSync} from "node:fs";
appendFileSync(${JSON.stringify(argumentLog)}, JSON.stringify(process.argv.slice(2)) + "\\n");
process.stdout.write(execFileSync(${JSON.stringify(catalogFixtureBinary)}, process.argv.slice(2), {encoding: "utf8"}));
`);
  try {
    const result = verifyHostMethodCatalog({command: process.execPath, prefix_args: [shim]});
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.server_notification_methods, 82);
    assert.equal(result.server_request_methods, 11);
    assert.deepEqual(result.schema_fields, {
      thread_start_dynamic_tools_declared: true,
      thread_resume_dynamic_tools_declared: false,
    });
    const calls = readFileSync(argumentLog, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(calls[0], ["--version"]);
    assert.deepEqual(calls[1].slice(0, 3), ["app-server", "generate-json-schema", "--experimental"]);
  } finally {
    rmSync(directory, {recursive: true, force: true});
  }
});

test("same-version host with changed schemas fails closed", () => {
  const directory = mkdtempSync(join(tmpdir(), "are-catalog-drift-"));
  const shim = join(directory, "host-shim.mjs");
  writeFileSync(shim, `import {writeFileSync} from "node:fs";
if (process.argv.includes("--version")) process.stdout.write("codex-cli 0.155.0-alpha.16.4\\n");
else if (process.argv.includes("generate-json-schema")) {
  const output = process.argv[process.argv.indexOf("--out") + 1];
  writeFileSync(output + "/ClientRequest.json", "{}\\n");
}
`);
  try {
    const result = verifyHostMethodCatalog({command: process.execPath, prefix_args: [shim]});
    assert.equal(result.ok, false);
    assert.equal(result.observed_codex_version, "codex-cli 0.155.0-alpha.16.4");
    assert.equal(result.reason, "host.method-catalog-schema-drift:ClientRequest.json");
  } finally {
    rmSync(directory, {recursive: true, force: true});
  }
});

test("version drift stops before schema generation", () => {
  const directory = mkdtempSync(join(tmpdir(), "are-catalog-version-"));
  const shim = join(directory, "host-shim.mjs");
  const generationMarker = join(directory, "generated");
  writeFileSync(shim, `import {writeFileSync} from "node:fs";
if (process.argv.includes("--version")) process.stdout.write("codex-cli 0.0.0\\n");
else writeFileSync(${JSON.stringify(generationMarker)}, "unexpected");
`);
  try {
    const result = verifyHostMethodCatalog({command: process.execPath, prefix_args: [shim]});
    assert.equal(result.ok, false);
    assert.equal(result.reason, "host.method-catalog-version-drift");
    assert.equal(existsSync(generationMarker), false);
  } finally {
    rmSync(directory, {recursive: true, force: true});
  }
});
