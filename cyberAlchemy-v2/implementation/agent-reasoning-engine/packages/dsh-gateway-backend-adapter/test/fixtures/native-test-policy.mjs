import test from 'node:test';

// A test-process selection, never user approval or runtime activation. Capture
// once so mutating process.env after import cannot enable prepared fixtures.
export const nativeDshTestsSelected = (env = process.env) =>
  env.ARE_DSH_SUCCESSOR_NATIVE_TESTS === '1';
const selected = nativeDshTestsSelected();
export const NATIVE_DSH_TEST_SKIP = 'Explicit native DSH test authority and ARE_DSH_SUCCESSOR_NATIVE_TESTS=1 required';

export function requireNativeDshTests() {
  if (!selected) throw new Error('test.dsh-native-selection-required');
}

// The loader callback itself must be deferred: importing real DSH packages can
// evaluate native code even if every subsequently registered test is skipped.
export async function deferNativeDshModule(load) {
  return selected ? load() : Object.freeze({});
}

export function nativeDshTestOptions(options = {}) {
  return selected ? options : {...options, skip: NATIVE_DSH_TEST_SKIP};
}

// Keep the original case name, body and platform/timeout constraints. Skipped
// cases remain unexecuted requirements in the product accounting, not passes.
export function nativeTest(name, options, body) {
  if (typeof options === 'function') return test(name, nativeDshTestOptions(), options);
  return test(name, nativeDshTestOptions(options), body);
}

// Open Questions: standalone fixture scripts are not an authorization surface;
// exact native scopes, source candidates and platform acceptance remain with
// the finishing ledger. This policy is not a sandbox or test-effect discovery.
