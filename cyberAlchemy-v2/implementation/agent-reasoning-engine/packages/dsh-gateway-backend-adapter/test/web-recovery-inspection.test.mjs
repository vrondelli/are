import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {chmodSync, existsSync, linkSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {recoverReasoningStateLedger, verifyReasoningStateLog} from '../../reasoning-state-runtime/index.mjs';
import {inspectDshObjectiveRecovery, DSH_RECOVERY_MAX_BYTES, DSH_RECOVERY_MAX_RECORDS} from '../src/web-recovery-inspection.mjs';

const cli = fileURLToPath(new URL('../bin/are-dsh-recovery-status.mjs', import.meta.url));
const ledgerId = 'dsh-objectives:are-gateway-sessions:file';
const pathFor = home => join(home, 'are-web-gateway.jsonl.objectives.jsonl');
function fixture(run) {
  const home = mkdtempSync(join(tmpdir(), 'are-dsh-recovery-inspect-'));
  try { return run(home, pathFor(home)); }
  finally { rmSync(home, {recursive: true, force: true}); }
}
function retained(home, {tail = false, id = ledgerId} = {}) {
  const opened = recoverReasoningStateLedger({path: pathFor(home), ledger_id: id});
  assert.equal(opened.ok, true);
  const event = opened.ledger.append({event_kind: 'request-interpreted', content: {
    private_note: 'NEVER-EXPOSE-this-prompt', parent_requirements: Array.from({length: 30}, (_, i) => `obligation-${i + 1}`),
    manual_requirement: 'NEVER-EXPOSE-this-lesson', authority_effect: 'none'}});
  assert.equal(event.ok, true);
  const epoch = opened.ledger.seal({event_digests: [event.event.event_digest], request_ref: 'private-request-id'});
  assert.equal(epoch.ok, true);
  const checkpoint = opened.ledger.checkpoint({checkpoint_kind: 'before-model-request', epoch: epoch.value});
  assert.equal(checkpoint.ok, true);
  if (tail) assert.equal(opened.ledger.append({event_kind: 'request-interpreted',
    content: {private_note: 'NEVER-EXPOSE-tail', authority_effect: 'none'}}).ok, true);
  opened.ledger.close();
  return checkpoint.digest;
}

test('recovery inspection distinguishes absent and empty without creating a journal or lock', () => fixture((home, path) => {
  assert.equal(inspectDshObjectiveRecovery({home}).status, 'not-present');
  assert.equal(existsSync(path), false);
  writeFileSync(path, '', {mode: 0o600});
  const report = inspectDshObjectiveRecovery({home});
  assert.equal(report.status, 'empty');
  assert.equal(report.can_resume, false);
  assert.equal(report.record_count, 0);
  assert.equal(existsSync(`${path}.writer.lock`), false);
}));

test('checkpoint readability never becomes native ownership or resume admission', () => fixture(home => {
  const digest = retained(home);
  const before = readFileSync(pathFor(home));
  const report = inspectDshObjectiveRecovery({home});
  const verified = verifyReasoningStateLog(pathFor(home), {expected_ledger_id: ledgerId});
  assert.equal(report.status, 'checkpoint-readable');
  assert.equal(report.last_verified_checkpoint_digest, digest);
  assert.equal(report.record_count, verified.value.index.record_count);
  assert.equal(report.uncheckpointed_record_count, 0);
  assert.equal(report.can_resume, false);
  assert.equal(report.native_ownership, 'not-assessed');
  assert.equal(report.external_calls, 0);
  assert.equal(report.writes, 0);
  assert.equal(report.authority_effect, 'none');
  assert.doesNotMatch(JSON.stringify(report), /NEVER-EXPOSE|obligation-|private-request-id|parent_requirements|manual_requirement/);
  assert.deepEqual(readFileSync(pathFor(home)), before);
}));

test('a valid uncheckpointed tail retains its checkpoint and every byte but cannot restart', () => fixture(home => {
  const digest = retained(home, {tail: true});
  const before = readFileSync(pathFor(home));
  const report = inspectDshObjectiveRecovery({home});
  assert.equal(report.status, 'checkpoint-gap');
  assert.equal(report.record_count, 4);
  assert.equal(report.last_verified_checkpoint_digest, digest);
  assert.equal(report.uncheckpointed_record_count, 1);
  assert.deepEqual(report.reason_codes, ['reasoning.log-uncheckpointed-tail']);
  assert.equal(report.can_resume, false);
  const refused = recoverReasoningStateLedger({path: pathFor(home), ledger_id: ledgerId});
  assert.equal(refused.ok, false);
  assert.deepEqual(refused.reason_codes, ['reasoning.log-uncheckpointed-tail']);
  assert.deepEqual(readFileSync(pathFor(home)), before);
  assert.doesNotMatch(JSON.stringify(report), /NEVER-EXPOSE/);
}));

test('corrupt and partial records never advertise a previous checkpoint as verified', () => {
  for (const fault of ['torn', 'json', 'digest', 'noncanonical', 'utf8', 'foreign']) fixture(home => {
    retained(home, {id: fault === 'foreign' ? 'foreign-ledger' : ledgerId});
    const path = pathFor(home);
    const lines = readFileSync(path, 'utf8').trimEnd().split('\n');
    if (fault === 'torn') writeFileSync(path, lines.join('\n'));
    if (fault === 'json') writeFileSync(path, 'NEVER-EXPOSE-invalid-json\n');
    if (fault === 'digest') {
      const record = JSON.parse(lines[0]); record.value.content.private_note = 'NEVER-EXPOSE-tampered';
      lines[0] = JSON.stringify(record); writeFileSync(path, lines.join('\n') + '\n');
    }
    if (fault === 'noncanonical') writeFileSync(path, lines.map(line => ' ' + line).join('\n') + '\n');
    if (fault === 'utf8') writeFileSync(path, Buffer.from([0xff, 0x0a]));
    const before = readFileSync(path);
    const report = inspectDshObjectiveRecovery({home});
    assert.equal(report.status, 'invalid', fault);
    assert.equal(report.last_verified_checkpoint_digest, null, fault);
    assert.equal(report.can_resume, false);
    assert.doesNotMatch(JSON.stringify(report), /NEVER-EXPOSE|foreign-ledger/);
    assert.deepEqual(readFileSync(path), before);
  });
});

test('inspection refuses symlink, hardlink, non-private and oversized sources', () => {
  for (const fault of ['symlink', 'hardlink', 'mode', 'bytes', 'records']) fixture((home, path) => {
    const target = join(home, 'private-retained-source');
    writeFileSync(target, 'NEVER-EXPOSE-target\n', {mode: 0o600});
    if (fault === 'symlink') symlinkSync(target, path);
    else if (fault === 'hardlink') linkSync(target, path);
    else {
      writeFileSync(path, '', {mode: 0o600});
      if (fault === 'mode') chmodSync(path, 0o644);
      if (fault === 'bytes') truncateSync(path, DSH_RECOVERY_MAX_BYTES + 1);
      if (fault === 'records') writeFileSync(path, '{}\n'.repeat(DSH_RECOVERY_MAX_RECORDS + 1));
    }
    const size = statSync(target).size;
    const report = inspectDshObjectiveRecovery({home});
    assert.equal(report.can_resume, false);
    assert.equal(report.status, 'source-unavailable', fault);
    assert.ok(report.reason_codes.some(code => code.startsWith('dsh-recovery.')), fault);
    assert.equal(statSync(target).size, size);
    assert.doesNotMatch(JSON.stringify(report), /NEVER-EXPOSE/);
  });
});

test('an existing writer marker is reported as unverified and is never removed', () => fixture(home => {
  retained(home);
  const lock = `${pathFor(home)}.writer.lock`;
  writeFileSync(lock, 'NEVER-EXPOSE-lock-credentials', {mode: 0o600});
  const before = readFileSync(lock);
  const report = inspectDshObjectiveRecovery({home});
  assert.equal(report.status, 'checkpoint-readable');
  assert.equal(report.writer_marker, 'present-unverified');
  assert.equal(report.can_resume, false);
  assert.deepEqual(readFileSync(lock), before);
  assert.doesNotMatch(JSON.stringify(report), /credentials/);
}));

test('invalid home selectors and extra fields cannot expand the read scope', () => fixture(home => {
  for (const input of [null, [], {home, path: '/not-authorized'}, {home: 'relative-home'}]) {
    const report = inspectDshObjectiveRecovery(input);
    assert.equal(report.status, 'source-unavailable');
    assert.equal(report.can_resume, false);
    assert.equal(report.source_digest, null);
    assert.doesNotMatch(JSON.stringify(report), /not-authorized|relative-home/);
  }
  const alias = join(home, 'home-alias');
  symlinkSync(home, alias);
  assert.deepEqual(inspectDshObjectiveRecovery({home: alias}).reason_codes, ['dsh-recovery.home-type-invalid']);
}));

test('a concurrent writer append is classified as changing, not corruption or a verified checkpoint', () => fixture(home => {
  retained(home);
  const path = pathFor(home);
  const before = readFileSync(path);
  const moduleUrl = new URL('../src/web-recovery-inspection.mjs', import.meta.url).href;
  // Simulate a separate writer exactly after the first file read; no private
  // production hook is needed, and only this disposable fixture is modified.
  const script = `import fs from 'node:fs'; import {syncBuiltinESMExports} from 'node:module';
    const {inspectDshObjectiveRecovery} = await import(${JSON.stringify(moduleUrl)});
    const read = fs.readSync; let appended = false;
    fs.readSync = (...args) => { const size = read(...args); if (!appended) {
      appended = true; fs.appendFileSync(${JSON.stringify(path)}, '{}\\n'); } return size; };
    syncBuiltinESMExports();
    process.stdout.write(JSON.stringify(inspectDshObjectiveRecovery({home: ${JSON.stringify(home)}})));`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {encoding: 'utf8', timeout: 5000});
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, 'source-changing');
  assert.equal(report.last_verified_checkpoint_digest, null);
  assert.equal(report.can_resume, false);
  assert.equal(report.writes, 0);
  assert.deepEqual(readFileSync(path), Buffer.concat([before, Buffer.from('{}\n')]));
}));

test('the standalone CLI emits only the redacted assessment and never starts the Host', () => fixture(home => {
  retained(home, {tail: true});
  const before = readFileSync(pathFor(home));
  const result = spawnSync(process.execPath, [cli, '--home', home], {encoding: 'utf8', timeout: 5000});
  assert.equal(result.status, 2, result.stderr);
  assert.equal(result.stderr, '');
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, 'checkpoint-gap');
  assert.equal(report.can_resume, false);
  assert.equal(report.writes, 0);
  assert.deepEqual(readFileSync(pathFor(home)), before);
  assert.equal(existsSync(join(home, 'are-web-gateway.jsonl')), false);
  assert.equal(existsSync(`${pathFor(home)}.writer.lock`), false);
  const invalid = spawnSync(process.execPath, [cli, '--home', home, '--resume-session', 'private-id'], {encoding: 'utf8'});
  assert.equal(invalid.status, 2);
  assert.deepEqual(JSON.parse(invalid.stdout).reason_codes, ['dsh-recovery.arguments-invalid']);
  assert.doesNotMatch(invalid.stdout + result.stdout, /private-id|NEVER-EXPOSE/);
}));
