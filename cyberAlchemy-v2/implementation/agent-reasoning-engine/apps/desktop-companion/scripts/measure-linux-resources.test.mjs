import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {readlinkSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {LinuxResourceTracker, classifyObservedProcessExit, inspectLinuxObservedProcessExit,
  measureLinuxResources, parseProcessStat, parseResourceArguments} from './measure-linux-resources.mjs';

const row = (pid, ppid = 1, start = String(pid), cpu = 10, pages = 2, exe = '/bin/fixture') =>
  ({pid, ppid, start_ticks: start, cpu_ticks: cpu, rss_pages: pages, exe});
const root = (role = 'orb', pid = 10, exe = '/bin/fixture') => ({role, pid, exe});
const tracker = roots => new LinuxResourceTracker({roots: roots ?? [root()], clock_ticks: 100, page_size: 4096});
const snap = (rows, second, diagnostics = []) => ({rows, at_ns: BigInt(second) * 1_000_000_000n, diagnostics});

test('stat parser handles spaces and closing parentheses without exposing process names', () => {
  const fields = Array(50).fill('0'); fields[0] = 'S'; fields[1] = '1'; fields[11] = '19';
  fields[12] = '4'; fields[19] = '9007199254740993'; fields[21] = '7';
  assert.deepEqual(parseProcessStat(`42 (private) name)) ${fields.join(' ')}`),
    {pid: 42, ppid: 1, start_ticks: '9007199254740993', cpu_ticks: 23, rss_pages: 7});
  for (const bad of ['', '1 (x) S 1', `42 (x) ${fields.join(' ').replace('19', '-19')}`, 'a'.repeat(8193)])
    assert.throws(() => parseProcessStat(bad), /resource.stat-invalid/);
});

test('requires explicit unique component roots and safe units', () => {
  for (const roots of [[], [root('other')], [root(), root()], [root('orb', 0)],
    [root('orb', 10, 'relative')], [{...root(), extra: true}], [root('orb', 10), root('gateway', 10)]])
    assert.throws(() => tracker(roots), /resource.selection-invalid/);
  assert.throws(() => new LinuxResourceTracker({roots: [root()], clock_ticks: 0, page_size: 4096}), /selection-invalid/);
});

test('deduplicates overlapping component trees and excludes unrelated machine processes', () => {
  const t = tracker([root(), root('gateway', 11)]);
  t.observe(snap([row(10), row(11, 10), row(12, 11), row(50, 1, '50', 99999, 999)], 1));
  const sample = t.observe(snap([row(10, 1, '10', 20), row(11, 10, '11', 30), row(12, 11, '12', 40)], 3));
  assert.equal(sample.process_count, 3); assert.equal(sample.summed_rss_bytes, 6 * 4096);
  assert.equal(sample.observed_cpu_seconds, .6); assert.equal(sample.observed_cpu_percent_one_core, 30);
  assert.equal(sample.accounting_complete, true);
  assert.deepEqual(t.report().declared_roles_missing, ['dashboard', 'backend', 'observer']);
  assert.equal(t.report().whole_product_qualified, false);
});

test('supervisor root observes descendants without inventing explicit component coverage', () => {
  const t = tracker([root('supervisor')]);
  t.observe(snap([row(10), row(11, 10), row(12, 11)], 1));
  t.observe(snap([row(10), row(11, 10), row(12, 11)], 2));
  const report = t.report();
  assert.equal(report.samples[1].process_count, 3);
  assert.deepEqual(report.declared_roles_missing, ['orb', 'dashboard', 'gateway', 'backend', 'observer']);
  assert.equal(report.declared_roles_missing_semantics, 'explicit-root-labels-only-descendants-unclassified');
  assert.equal(report.whole_product_qualified, false);
  const all = tracker(['orb', 'dashboard', 'gateway', 'backend', 'observer', 'supervisor']
    .map((role, index) => root(role, index + 10)));
  all.observe(snap(Array.from({length: 6}, (_, index) => row(index + 10)), 1));
  assert.deepEqual(all.report().declared_roles_missing, []);
});

test('retained identity manifest includes exited and detached descendants and distinct PID births', () => {
  const t = tracker([root('supervisor')]);
  t.observe(snap([row(10), row(11, 10), row(12, 11)], 1));
  t.observe(snap([row(10), row(12, 1), row(11, 10, '999')], 2));
  assert.deepEqual(new Set(t.report().observed_process_identities.map(item => `${item.pid}:${item.start_ticks}`)),
    new Set(['10:10', '11:11', '12:12', '11:999']));
  assert.ok(t.report().observed_process_identities.every(item => Object.keys(item).length === 2));
});

test('exit classification never treats a survivor or unreadable process as confirmed cleanup', () => {
  const identity = {pid: 10, start_ticks: '10'};
  assert.equal(classifyObservedProcessExit(identity, {kind: 'absent'}), 'confirmed-absent');
  assert.equal(classifyObservedProcessExit(identity, {kind: 'unreadable'}), 'unverified');
  assert.equal(classifyObservedProcessExit(identity, {kind: 'present', row: row(10)}), 'still-present');
  assert.equal(classifyObservedProcessExit(identity, {kind: 'present', row: row(10, 1, '999')}), 'confirmed-reused');
  for (const [selected, reading] of [[{...identity, token: 'private'}, {kind: 'absent'}],
    [identity, {kind: 'unknown'}], [identity, {kind: 'present', row: row(11)}],
    [identity, {kind: 'present', row: {...row(10), start_ticks: 'invalid'}}]])
    assert.throws(() => classifyObservedProcessExit(selected, reading), /resource.exit-identity-invalid/);
});

test('exit inspection refuses missing, malformed, duplicate, unbounded or unbound manifests before reading',
  {skip: process.platform !== 'linux'}, () => {
    const t = tracker(); t.observe(snap([row(10)], 1));
    const report = t.report();
    const cases = [null, {...report, ok: false}, {...report, observed_process_identities: []},
      {...report, observed_process_identities: [{pid: 0, start_ticks: '10'}]},
      {...report, observed_process_identities: [{pid: 10, start_ticks: '10', extra: 'private'}]},
      {...report, observed_process_identities: [{pid: 10, start_ticks: '10'}, {pid: 10, start_ticks: '10'}]},
      {...report, observed_process_identities: Array(4097).fill({pid: 10, start_ticks: '10'})},
      {...report, roots: []}, {...report, roots: [null]}, {...report, roots: [{pid: 11, start_ticks: '11'}]}];
    for (const value of cases) assert.throws(() => inspectLinuxObservedProcessExit(value), /resource.exit-observation-invalid/);
  });

test('retains detached descendants and discovers their later children', () => {
  const t = tracker(); t.observe(snap([row(10), row(11, 10), row(12, 11)], 1));
  const sample = t.observe(snap([row(10), row(11, 1), row(12, 11), row(13, 12)], 2));
  assert.equal(sample.process_count, 4); assert.equal(sample.detached_process_count, 1);
  assert.equal(sample.accounting_complete, false);
  assert.ok(sample.diagnostics.some(note => note.code === 'resource.new-process-partial-cpu'));
});

test('never adopts a recycled detached descendant PID', () => {
  const t = tracker(); t.observe(snap([row(10), row(11, 10)], 1));
  const sample = t.observe(snap([row(10), row(11, 1, '999', 99999, 999)], 2));
  assert.equal(sample.process_count, 1); assert.equal(sample.summed_rss_bytes, 8192);
  assert.ok(sample.diagnostics.some(note => note.code === 'resource.exited-process-partial-cpu'));
});

test('parent PID reuse cannot attach an older unrelated process', () => {
  const t = tracker(); const sample = t.observe(snap([row(10), row(11, 10, '1')], 1));
  assert.equal(sample.process_count, 1);
});

test('missing, recycled or re-executed roots refuse instead of reporting a green zero', () => {
  const t = tracker(); t.observe(snap([row(10)], 1));
  assert.throws(() => t.observe(snap([], 2)), /resource.root-missing/);
  assert.throws(() => t.observe(snap([row(10, 1, '999')], 2)), /resource.root-identity-changed/);
  assert.throws(() => t.observe(snap([row(10, 1, '10', 10, 2, '/bin/other')], 2)), /resource.root-identity-changed/);
});

test('bind race, malformed snapshots, non-increasing time and counter regression refuse', () => {
  assert.throws(() => tracker().observe(snap([row(10)], 1), item => ({...item, start_ticks: '999'})), /identity-race/);
  assert.throws(() => tracker().observe(snap([row(10)], 1), () => {
    throw Object.assign(new Error('private-filesystem-path'), {code: 'ENOENT'});
  }), /resource.identity-unavailable/);
  assert.throws(() => tracker().observe(snap([row(10), row(10)], 1)), /snapshot-invalid/);
  assert.throws(() => tracker().observe(snap([{...row(10), cpu_ticks: -1}], 1)), /snapshot-invalid/);
  const t = tracker(); t.observe(snap([row(10)], 1));
  assert.throws(() => t.observe(snap([row(10)], 1)), /snapshot-invalid/);
  assert.throws(() => t.observe(snap([row(10, 1, '10', 9)], 2)), /cpu-counter-regressed/);
});

test('transitions, scan losses and executable changes explicitly downgrade accounting', () => {
  const t = tracker(); t.observe(snap([row(10), row(11, 10)], 1));
  const sample = t.observe(snap([row(10), row(12, 10)], 2, [{pid: 90, code: 'resource.scan-unreadable'}]));
  assert.equal(sample.accounting_complete, false);
  assert.deepEqual(new Set(sample.diagnostics.map(note => note.code)), new Set([
    'resource.scan-unreadable', 'resource.new-process-partial-cpu', 'resource.exited-process-partial-cpu']));
  const changed = t.observe(snap([row(10), row(12, 10, '12', 10, 2, '/bin/reexec')], 3));
  assert.ok(changed.diagnostics.some(note => note.code === 'resource.descendant-executable-changed'));
  assert.equal(t.report().accounting_complete, false);
});

test('limits selected process count and rejects unsafe RSS totals', () => {
  assert.throws(() => tracker().observe(snap([row(10, 1, '10', 10, Number.MAX_SAFE_INTEGER)], 1)), /counter-overflow/);
  const children = Array.from({length: 4096}, (_, index) => row(index + 20, 10));
  assert.throws(() => tracker().observe(snap([row(10), ...children], 1)), /tree-limit/);
});

test('one baseline or an empty report cannot claim interval accounting', () => {
  const t = tracker(); assert.equal(t.report().accounting_complete, false);
  const first = t.observe(snap([row(10)], 1)); assert.equal(first.observed_cpu_seconds, null);
  assert.equal(t.report().accounting_complete, false); assert.equal(t.report().budget_verdict, 'not-evaluated');
});

test('CLI accepts only explicit bounded options, never broad process discovery selections', () => {
  assert.deepEqual(parseResourceArguments(['--roots-json', JSON.stringify([root()]), '--samples', '3', '--interval-ms', '100']),
    {roots: [root()], samples: 3, interval_ms: 100});
  for (const args of [[], ['--all'], ['--roots-json', '['], ['--samples', '1.2'],
    ['--samples', '2', '--samples', '3'], ['--roots-json', 'x'.repeat(65537)]])
    assert.throws(() => parseResourceArguments(args), /resource\./);
});

test('observation duration is bounded before scanning process state', async () => {
  for (const options of [{samples: 1}, {samples: 121}, {interval_ms: 99}, {samples: 120, interval_ms: 1000}])
    await assert.rejects(measureLinuxResources({roots: [root()], ...options}), /resource.duration-invalid/);
});

test('actual Linux explicit-process CLI observes owned idle fixture and refuses wrong executable',
  {skip: process.platform !== 'linux', timeout: 10000}, async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {stdio: 'ignore'});
    const exited = once(child, 'exit'); await once(child, 'spawn');
    try {
      const roots = [{role: 'gateway', pid: child.pid, exe: readlinkSync(`/proc/${child.pid}/exe`)}];
      const path = fileURLToPath(new URL('./measure-linux-resources.mjs', import.meta.url));
      const result = spawnSync(process.execPath, [path, '--roots-json', JSON.stringify(roots),
        '--samples', '3', '--interval-ms', '100'], {encoding: 'utf8', timeout: 5000, maxBuffer: 256 * 1024});
      assert.equal(result.status, 0, result.stderr); const output = JSON.parse(result.stdout);
      assert.equal(output.ok, true); assert.equal(output.samples.length, 3);
      assert.ok(output.samples.every(sample => sample.process_count === 1 && sample.summed_rss_bytes > 0));
      assert.equal(output.budget_verdict, 'not-evaluated'); assert.equal(output.installed_qualification, false);
      assert.deepEqual(output.declared_roles_missing, ['orb', 'dashboard', 'backend', 'observer']);
      const wrong = spawnSync(process.execPath, [path, '--roots-json', JSON.stringify([{...roots[0], exe: '/bin/wrong'}])],
        {encoding: 'utf8', timeout: 5000});
      assert.equal(wrong.status, 2); assert.equal(JSON.parse(wrong.stdout).reason_code, 'resource.root-identity-changed');
    } finally { child.kill(); await exited; }
  });

test('actual Linux collector includes a live owned child and deduplicates its explicit component root',
  {skip: process.platform !== 'linux', timeout: 10000}, async () => {
    const code = `const {spawn}=require('node:child_process');
      const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
      child.once('spawn',()=>process.send({pid:child.pid}));
      process.on('message',message=>{if(message==='close') child.kill();});
      child.once('exit',()=>process.exit(0));`;
    const parent = spawn(process.execPath, ['-e', code], {stdio: ['ignore', 'ignore', 'ignore', 'ipc']});
    const exited = once(parent, 'exit');
    try {
      const [message] = await once(parent, 'message');
      const roots = [{role: 'gateway', pid: parent.pid, exe: readlinkSync(`/proc/${parent.pid}/exe`)},
        {role: 'backend', pid: message.pid, exe: readlinkSync(`/proc/${message.pid}/exe`)}];
      const observed = await measureLinuxResources({roots, samples: 3, interval_ms: 100});
      assert.ok(observed.samples.every(sample => sample.process_count === 2 && sample.detached_process_count === 0));
      assert.equal(observed.whole_product_qualified, false);
      assert.equal(observed.roots.length, 2);
      assert.ok(observed.roots.every(item => typeof item.start_ticks === 'string'));
    } finally {
      if (parent.connected) parent.send('close');
      await exited;
    }
  });
