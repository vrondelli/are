import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {WINDOWS_EFFECT_CONTRACTS, runNativeWindowsEffectContracts, validateWindowsEffectTap}
  from '../scripts/test-native-windows-effect-contracts.mjs';

const tap = ['TAP version 13', ...WINDOWS_EFFECT_CONTRACTS.flatMap((name, index) =>
  [`# Subtest: ${name}`, `ok ${index + 1} - ${name}`, '  ---', '  duration_ms: 1', '  ...']),
'1..2', '# tests 2', '# suites 0', '# pass 2', '# fail 0', '# cancelled 0', '# skipped 0', '# todo 0',
'# duration_ms 2', ''].join('\n');
const result = {status: 0, signal: null, stdout: tap};

test('Windows effect runner accepts exactly its two executed contracts and CRLF output', () => {
  for (const stdout of [tap, tap.replaceAll('\n', '\r\n')]) {
    const checked = validateWindowsEffectTap({...result, stdout});
    assert.equal(checked.passed, 2); assert.equal(checked.skipped, 0);
    assert.match(checked.test_output_sha256, /^[a-f0-9]{64}$/);
  }
});

for (const [name, change] of [
  ['nonzero exit', r => {r.status = 1;}], ['signal', r => {r.signal = 'SIGTERM';}],
  ['missing status', r => {delete r.status;}], ['timeout', r => {r.error = {code: 'ETIMEDOUT'};}],
  ['missing output', r => {delete r.stdout;}], ['oversized output', r => {r.stdout = 'x'.repeat(1_048_577);}],
  ['empty success', r => {r.stdout = '';}], ['skipped native cases', r => {r.stdout = r.stdout.replace('# pass 2', '# pass 0').replace('# skipped 0', '# skipped 2');}],
  ['skip directive', r => {r.stdout = r.stdout.replace('ok 1 - ', 'ok 1 - # SKIP ');}],
  ['TODO directive', r => {r.stdout = r.stdout.replace('ok 1 - ', 'ok 1 - # TODO ');}],
  ['wrong contract', r => {r.stdout = r.stdout.replace(WINDOWS_EFFECT_CONTRACTS[0], 'different case');}],
  ['wrong passed name', r => {r.stdout = r.stdout.replace(`ok 1 - ${WINDOWS_EFFECT_CONTRACTS[0]}`, 'ok 1 - different case');}],
  ['duplicate counter', r => {r.stdout += '# pass 2\n';}], ['wrong plan', r => {r.stdout = r.stdout.replace('1..2', '1..3');}],
  ['duplicate plan', r => {r.stdout += '1..2\n';}], ['bailout', r => {r.stdout += 'Bail out!\n';}],
  ['failed test', r => {r.stdout = r.stdout.replace('ok 1 - ', 'not ok 1 - ');}],
]) test(`Windows effect runner refuses ${name}`, () => {
  const changed = {...result}; change(changed);
  assert.throws(() => validateWindowsEffectTap(changed), /native-windows-effect\.(test-process-failed|test-result-invalid)/);
});

test('Linux cannot manufacture native Windows proof', {skip: process.platform === 'win32'}, async () => {
  await assert.rejects(runNativeWindowsEffectContracts(), /native-windows-effect.wrong-platform/);
  const checked = spawnSync(process.execPath,
    [fileURLToPath(new URL('../scripts/test-native-windows-effect-contracts.mjs', import.meta.url))], {encoding: 'utf8'});
  assert.equal(checked.status, 2);
  assert.equal(JSON.parse(checked.stdout).reason_code, 'native-windows-effect.wrong-platform');
});
