import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {parseManagedRestartOptions, validCompanionThreadProbeAck} from '../scripts/managed-restart-options.mjs';

const full = ['--requirement-tracking', '--finishing-plan', '--candidate-codex-0162'];

test('Companion acknowledgement is closed and cannot accept another stage, digest or scope', () => {
  const ack = {schema_version: 'are.companion-thread-probe-ack/v1', stage: 'active', observation_digest: 'a'.repeat(64), ok: true};
  assert.equal(validCompanionThreadProbeAck(ack, 'active', 'a'.repeat(64)), true);
  assert.equal(validCompanionThreadProbeAck({...ack, ok: false}, 'active', 'a'.repeat(64)), true);
  for (const value of [null, [], {...ack, ok: 'yes'}, {...ack, stage: 'completed'},
    {...ack, observation_digest: 'b'.repeat(64)}, {...ack, approval: true}, {...ack, schema_version: 'unknown'}]) {
    assert.equal(validCompanionThreadProbeAck(value, 'active', 'a'.repeat(64)), false);
  }
  assert.equal(validCompanionThreadProbeAck(ack, 'active', 'bad'), false);
});

test('Companion thread observation is an explicit full35 Linux0.162 probe, not another default mode', () => {
  assert.equal(parseManagedRestartOptions([], 'linux').companionThreadsObservation, false);
  assert.equal(parseManagedRestartOptions([...full, '--companion-threads-observation'], 'linux').companionThreadsObservation, true);
  for (const platform of ['win32', 'darwin']) assert.throws(() =>
    parseManagedRestartOptions([...full, '--companion-threads-observation'], platform), /options-invalid/);
  for (const flags of [['--companion-threads-observation'], [...full, '--companion-threads-observation', '--steering'],
    [...full, '--companion-threads-observation', '--compaction'], [...full, '--companion-threads-observation', '--abrupt-active-client-loss'],
    [...full, '--companion-threads-observation', '--abrupt-terminal-client-loss']]) {
    assert.throws(() => parseManagedRestartOptions(flags, 'linux'), /options-invalid/);
  }
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/managed-objective-restart-canary.mjs', import.meta.url)),
    '/no-native-host', ...full, '--companion-threads-observation'], {encoding: 'utf8', timeout: 5000});
  assert.equal(result.status, 2);
  const refusal = JSON.parse(result.stderr);
  assert.equal(refusal.reason, 'managed-restart.companion-probe-ipc-required');
  assert.equal(refusal.local_model_calls, 0);
  assert.equal(refusal.external_model_calls, 0);
});

test('closed native canary selection preserves legacy compaction timing', () => {
  assert.equal(parseManagedRestartOptions([]).compactionRequested, false);
  const selected = parseManagedRestartOptions([...full, '--compaction'], 'linux');
  assert.equal(selected.compactionBeforeRestart, true);
  assert.equal(selected.compactionAfterRestart, false);
  assert.equal(Object.isFrozen(selected), true);
});

test('explicit post-restart compaction does not imply pending steer recovery', () => {
  for (const platform of ['linux', 'win32']) {
    const selected = parseManagedRestartOptions([...full, '--compaction', '--compaction-after-restart'], platform);
    assert.equal(selected.compactionBeforeRestart, false);
    assert.equal(selected.compactionAfterRestart, true);
    assert.equal(selected.pendingSteerRecovery, false);
  }
});

test('Linux terminal client loss has its own narrow crash selection', () => {
  const selected = parseManagedRestartOptions([...full, '--steering', '--compaction',
    '--compaction-after-restart', '--abrupt-terminal-client-loss'], 'linux');
  assert.equal(selected.abruptTerminalClientLoss, true);
  assert.equal(selected.abruptStackLoss, false);
  assert.equal(selected.abruptHostedClientLoss, false);
  assert.equal(selected.pendingSteerRecovery, false);
  assert.throws(() => parseManagedRestartOptions(['--abrupt-terminal-client-loss'], 'win32'), /options-invalid/);
});

test('Linux active client loss cannot masquerade as terminal or pending steer recovery', () => {
  const selected = parseManagedRestartOptions([...full, '--abrupt-active-client-loss'], 'linux');
  assert.equal(selected.abruptActiveClientLoss, true);
  assert.equal(selected.abruptTerminalClientLoss, false);
  assert.equal(selected.pendingSteerRecovery, false);
  assert.equal(parseManagedRestartOptions([...full, '--abrupt-active-client-loss', '--compaction',
    '--compaction-after-restart'], 'linux').compactionAfterRestart, true);
  for (const flags of [['--abrupt-active-client-loss', '--steering'],
    ['--abrupt-active-client-loss', '--abrupt-terminal-client-loss'],
    ['--abrupt-active-client-loss', '--compaction']]) {
    assert.throws(() => parseManagedRestartOptions(flags, 'linux'), /options-invalid/);
  }
  assert.throws(() => parseManagedRestartOptions(['--abrupt-active-client-loss'], 'win32'), /options-invalid/);
});

test('historical native Windows lost-response selections retain guarded recovery', () => {
  for (const response of ['--lost-steer-http-response', '--lost-steer-rpc-response']) {
    for (const crash of ['--abrupt-hosted-client-loss', '--abrupt-stack-loss']) {
      const selected = parseManagedRestartOptions(['--steering', '--windows-guarded-steering',
        '--compaction', response, crash], 'win32');
      assert.equal(selected.compactionAfterRestart, true);
      assert.equal(selected.pendingSteerRecovery, true);
      assert.equal(selected.abruptTerminalClientLoss, false);
    }
  }
});

test('every legacy option combination retains the original platform admission', () => {
  const legacyFlags = ['--requirement-tracking', '--finishing-plan', '--candidate-codex-0162',
    '--compaction', '--steering', '--windows-guarded-steering', '--lost-steer-http-response',
    '--lost-steer-rpc-response', '--abrupt-hosted-client-loss', '--abrupt-stack-loss'];
  for (const platform of ['linux', 'win32', 'darwin']) {
    for (let mask = 0; mask < 2 ** legacyFlags.length; mask++) {
      const flags = legacyFlags.filter((_, index) => mask & (1 << index));
      const [tracking, plan, candidate, compaction, steering, guarded, http, rpc, client, stack]
        = legacyFlags.map(flag => flags.includes(flag));
      const admitted = (!plan || tracking) && (!candidate || plan && tracking)
        && (!guarded || platform === 'win32' && steering) && (!http || guarded)
        && (!rpc || guarded && (client || stack)) && !(http && rpc)
        && (!client || http || rpc) && (!stack || guarded && (http || rpc) && !client);
      const label = `${platform}:${mask}`;
      if (!admitted) assert.throws(() => parseManagedRestartOptions(flags, platform), /options-invalid/, label);
      else {
        const options = parseManagedRestartOptions(flags, platform);
        assert.equal(options.compactionBeforeRestart, compaction && !http && !rpc, label);
        assert.equal(options.compactionAfterRestart, compaction && (http || rpc), label);
        assert.equal(options.abruptTerminalClientLoss, false, label);
      }
    }
  }
});

test('invalid or ambiguous selections cannot launch a native host', () => {
  for (const flags of [null, {}, '--steering', ['--unknown'], ['--compaction', '--compaction'],
    ['--finishing-plan'], ['--candidate-codex-0162'], ['--compaction-after-restart'],
    ['--windows-guarded-steering'], ['--lost-steer-http-response'], ['--lost-steer-rpc-response'],
    ['--abrupt-hosted-client-loss'], ['--abrupt-stack-loss'],
    ['--abrupt-terminal-client-loss', '--abrupt-hosted-client-loss'],
    ['--steering', '--windows-guarded-steering', '--lost-steer-http-response', '--lost-steer-rpc-response'],
    ['--steering', '--windows-guarded-steering', '--lost-steer-http-response', '--abrupt-terminal-client-loss'],
    ['--steering', '--windows-guarded-steering', '--lost-steer-http-response',
      '--abrupt-hosted-client-loss', '--abrupt-stack-loss']]) {
    assert.throws(() => parseManagedRestartOptions(flags, 'win32'), /options-invalid/, JSON.stringify(flags));
  }
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/managed-objective-restart-canary.mjs',
    import.meta.url)), '/no-native-host', '--compaction-after-restart'], {encoding: 'utf8', timeout: 5000});
  assert.equal(result.status, 2);
  const refusal = JSON.parse(result.stderr);
  assert.equal(refusal.reason, 'managed-restart.options-invalid');
  assert.equal(refusal.local_model_calls, 0);
  assert.equal(refusal.external_model_calls, 0);
});
