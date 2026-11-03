import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {nativeDshTestsSelected} from './fixtures/native-test-policy.mjs';
import {partialProjectionWriteFault} from './fixtures/partial-projection-write.mjs';

const policy = new URL('./fixtures/native-test-policy.mjs', import.meta.url).href;

test('native effect selection is exact and offline-copy selection cannot enable it', () => {
  assert.equal(nativeDshTestsSelected({}), false);
  assert.equal(nativeDshTestsSelected({ARE_DSH_SUCCESSOR_OFFLINE_TESTS: '1'}), false);
  for (const value of [null, true, 1, 'true', '0', 'yes'])
    assert.equal(nativeDshTestsSelected({ARE_DSH_SUCCESSOR_NATIVE_TESTS: value}), false);
  assert.equal(nativeDshTestsSelected({ARE_DSH_SUCCESSOR_NATIVE_TESTS: '1'}), true);
});

test('unselected real registrar skips poison callbacks and defers module loaders, even after env mutation', () => {
  const code = `import assert from 'node:assert/strict';
    const p = await import(${JSON.stringify(policy)});
    let calls = 0;
    assert.deepEqual(await p.deferNativeDshModule(() => { calls++; throw Error('must-not-import'); }), {});
    assert.throws(p.requireNativeDshTests, /native-selection-required/);
    process.env.ARE_DSH_SUCCESSOR_NATIVE_TESTS='1';
    assert.deepEqual(await p.deferNativeDshModule(() => { calls++; throw Error('must-not-import'); }), {});
    assert.throws(p.requireNativeDshTests, /native-selection-required/);
    assert.equal(calls, 0);
    p.nativeTest('unselected poison two-argument body', () => { throw Error('must-not-run'); });
    p.nativeTest('unselected poison options body', {skip:false, timeout:10}, () => { throw Error('must-not-run'); });`;
  const env = {...process.env, ARE_DSH_SUCCESSOR_NATIVE_TESTS:'0'};
  delete env.NODE_OPTIONS; delete env.NODE_PATH; delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ['--test-reporter=tap', '--input-type=module', '--eval', code], {env, encoding:'utf8', timeout:10000});
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /# skipped 2/);
  assert.match(result.stdout, /# pass 0/);
});

test('selected synthetic registrar retains failure semantics and platform skips without launching DSH', () => {
  const code = `import assert from 'node:assert/strict';
    const p = await import(${JSON.stringify(policy)});
    p.requireNativeDshTests();
    assert.equal(await p.deferNativeDshModule(() => 42), 42);
    p.nativeTest('synthetic failure must not be hidden', () => { assert.equal(1, 2); });
    p.nativeTest('synthetic retained platform skip', {skip:'platform-selection'}, () => { throw Error('must-not-run'); });`;
  const env = {...process.env, ARE_DSH_SUCCESSOR_NATIVE_TESTS:'1'};
  delete env.NODE_OPTIONS; delete env.NODE_PATH; delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ['--test-reporter=tap', '--input-type=module', '--eval', code], {env, encoding:'utf8', timeout:10000});
  assert.equal(result.status, 1, result.stderr + result.stdout);
  assert.match(result.stdout, /# fail 1/);
  assert.match(result.stdout, /# skipped 1/);
});

for (const kind of ['buffer', 'string']) test(`partial projection fault targets actual ${kind} writes and proves ten bytes reached the writer`, () => {
  const value = '{"event_kind":"dsh-learning-feedback-projected","content":{}}\n';
  const calls = [];
  const fault = partialProjectionWriteFault((...args) => {calls.push(args); return args[3];});
  const input = kind === 'buffer' ? Buffer.from(value) : value;
  assert.throws(() => kind === 'buffer' ? fault.write(7, input, 0, input.length, null) : fault.write(7, input, null, 'utf8'),
    /NEVER-EXPOSE-partial-projection/);
  assert.equal(fault.count, 1); assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 7); assert.deepEqual(calls[0][1], Buffer.from(value).subarray(0,10));
  assert.deepEqual(calls[0].slice(2), [0,10,null]);
});

test('fault injector passes through unrelated writes and ignores a marker outside the actual Buffer window', () => {
  const marker = Buffer.from('prefix"event_kind":"dsh-learning-feedback-projected"');
  const calls = [], fault = partialProjectionWriteFault((...args) => {calls.push(args); return 6;});
  assert.equal(fault.write(8, marker, 0, 6, null), 6);
  assert.deepEqual(calls[0], [8,marker,0,6,null]); assert.equal(fault.count, 0);
  const tail = Buffer.concat([Buffer.from('unused'),marker.subarray(6)]);
  assert.throws(() => fault.write(9,tail,6,tail.length-6,null), /partial-projection/);
  assert.equal(fault.count,1);
});

test('native workflow test wires the exact tested injector and requires a fired control', () => {
  const source = readFileSync(fileURLToPath(new URL('./web-feedback-recovery-workflow.test.mjs', import.meta.url)), 'utf8');
  assert.match(source, /const fault = partialProjectionWriteFault\(write\)/);
  assert.match(source, /fs\.writeSync = fault\.write/);
  assert.match(source, /assert\.equal\(fault\.count, 1/);
});

test('source-only diagnostic guard denies DSH evaluation, native process calls and listener startup', () => {
  const guard = new URL('./fixtures/source-only-native-guard.mjs', import.meta.url).href;
  const nativeEntry = new URL('../node_modules/@deepseek-ai/dsh/lib/bin.js', import.meta.url).href;
  const code = `import assert from 'node:assert/strict';
    import childProcess from 'node:child_process'; import net from 'node:net';
    await assert.rejects(import(${JSON.stringify(nativeEntry)}), /source-only-native-import-denied/);
    for(const name of ['spawn','spawnSync','fork','exec','execSync','execFile','execFileSync'])
      assert.throws(() => childProcess[name]('must-not-execute'), /source-only-native-process-or-listener-denied/);
    assert.throws(() => net.createServer().listen(0), /source-only-native-process-or-listener-denied/);
    assert.throws(() => process.dlopen({}, 'must-not-load'), /source-only-native-process-or-listener-denied/);`;
  const env = {...process.env, NODE_TEST_CONTEXT:'child-v8', ARE_DSH_SUCCESSOR_NATIVE_TESTS:'0'};
  delete env.NODE_OPTIONS; delete env.NODE_PATH;
  const result = spawnSync(process.execPath, ['--import',guard,'--input-type=module','--eval',code],
    {env,encoding:'utf8',timeout:10000});
  assert.equal(result.status,0,result.stderr+result.stdout);
});

// Open Questions: native fixture behavior and full product acceptance remain
// required; these synthetic tests never import DSH or start a Host/provider.
