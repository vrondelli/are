// Runner accounting is evidence, not product/installed/native qualification.
const integer = value => Number.isSafeInteger(value) && value >= 0;
export function verifyProductTestAccounting(counts) {
  const keys = ['tests', 'passed', 'failed', 'cancelled', 'skipped', 'todo', 'filtered'];
  const valid = counts && Object.keys(counts).length === keys.length && keys.every(key => integer(counts[key]));
  const reasons = [];
  if (!valid || counts.tests !== counts.passed + counts.failed + counts.cancelled + counts.skipped + counts.todo)
    reasons.push('product-tests.accounting-invalid');
  else {
    if (counts.tests === 0 || counts.passed === 0) reasons.push('product-tests.empty');
    if (counts.failed) reasons.push('product-tests.failed');
    if (counts.cancelled || counts.skipped || counts.todo || counts.filtered) reasons.push('product-tests.required-cases-unexecuted');
  }
  return Object.freeze({status: reasons.length ? 'BLOCK' : 'PASS', reason_codes: reasons});
}

export function readProductTestAccounting(runner, stdout = '', stderr = '') {
  const counts = {tests: 0, passed: 0, failed: 0, cancelled: 0, skipped: 0, todo: 0, filtered: 0};
  const output = `${stdout}\n${stderr}`;
  if (runner === 'node-test') {
    for (const [key, label] of [['tests','tests'],['passed','pass'],['failed','fail'],['cancelled','cancelled'],['skipped','skipped'],['todo','todo']]) {
      const matches = [...stdout.matchAll(new RegExp(`^# ${label} (\\d+)$`, 'gm'))];
      if (matches.length !== 1) return null;
      counts[key] = Number(matches[0][1]);
    }
  } else if (runner === 'cargo-test') {
    const summaries = [...output.matchAll(/test result: (?:ok|FAILED)\. (\d+) passed; (\d+) failed; (\d+) ignored; (\d+) measured; (\d+) filtered out/gu)];
    if (!summaries.length) return null;
    for (const row of summaries) {
      counts.passed += Number(row[1]); counts.failed += Number(row[2]);
      counts.skipped += Number(row[3]) + Number(row[4]); counts.filtered += Number(row[5]);
    }
    counts.tests = counts.passed + counts.failed + counts.skipped;
  } else if (runner === 'python-unittest') {
    const summaries = [...output.matchAll(/^Ran (\d+) tests? in /gm)];
    const terminals = [...output.matchAll(/^(OK|FAILED)(?: \(([^\n]*)\))?\s*$/gm)];
    if (summaries.length !== 1 || terminals.length !== 1) return null;
    counts.tests = Number(summaries[0][1]);
    const detail = terminals[0][2] ?? '';
    counts.skipped = Number(detail.match(/skipped=(\d+)/u)?.[1] ?? 0);
    counts.todo = Number(detail.match(/expected failures=(\d+)/u)?.[1] ?? 0);
    counts.failed = Number(detail.match(/(?:^|, )failures=(\d+)/u)?.[1] ?? 0)
      + Number(detail.match(/(?:^|, )errors=(\d+)/u)?.[1] ?? 0)
      + Number(detail.match(/(?:^|, )unexpected successes=(\d+)/u)?.[1] ?? 0);
    if (terminals[0][1] === 'FAILED' && !counts.failed) return null;
    counts.passed = counts.tests - counts.skipped - counts.todo - counts.failed;
  } else return null;
  return Object.freeze(counts);
}

// Explicit options survive isolation and freezing. No environment/default
// selection may turn a Core run into advertised finishing-product evidence.
export function parseProductTestArguments(args) {
  const options = {include: []};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--include') {
      const value = args[++i];
      if (!/^[a-z][a-z0-9-]{0,127}$/u.test(value ?? '') || options.include.includes(value)) throw Error('product-tests.selection-invalid');
      options.include.push(value);
    } else if (arg === '--test-sources' && options.test_sources === undefined) options.test_sources = true;
    else if (arg === '--development' && options.development === undefined) options.development = true;
    else throw Error('product-tests.argument-invalid');
  }
  return options;
}

export function productTestArguments(options = {}) {
  return [...(options.include ?? []).flatMap(id => ['--include', id]),
    ...(options.test_sources === true ? ['--test-sources'] : []), ...(options.development === true ? ['--development'] : [])];
}
