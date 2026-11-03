import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

export const WINDOWS_EFFECT_CONTRACTS = Object.freeze([
  'native Windows refuses an approved hosted command before gateway dispatch',
  'native Windows command preparation requires a same-root gateway proof',
]);
const fail = code => {throw new Error(`native-windows-effect.${code}`);};
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const sourceRefs = Object.freeze([
  'scripts/test-native-windows-effect-contracts.mjs', 'test/hosted-effect-execution.test.mjs',
  'src/hosted-effect-execution.mjs', 'src/hosted-effect-command.mjs', 'src/effect-boundary.mjs',
]);

// A zero process exit or a skipped Linux run is not Windows contract proof.
// Parse only the fixed two-test TAP surface, never arbitrary shell output.
export function validateWindowsEffectTap(result) {
  if (!result || result.error || result.signal || result.status !== 0
    || typeof result.stdout !== 'string' || Buffer.byteLength(result.stdout) > 1_048_576) fail('test-process-failed');
  const lines = result.stdout.replaceAll('\r\n', '\n').split('\n');
  if (lines[0] !== 'TAP version 13' || lines.filter(line => line === '1..2').length !== 1
    || lines.some(line => /^not ok\b|^Bail out!|^\s*ok\b.*#\s*(?:SKIP|TODO)\b/i.test(line))) fail('test-result-invalid');
  const passed = lines.filter(line => /^ok \d+ - /.test(line));
  const headers = lines.filter(line => line.startsWith('# Subtest: '));
  if (headers.length !== 2 || headers.some((line, index) => line !== `# Subtest: ${WINDOWS_EFFECT_CONTRACTS[index]}`)) fail('test-result-invalid');
  if (passed.length !== 2 || passed.some((line, index) => line !== `ok ${index + 1} - ${WINDOWS_EFFECT_CONTRACTS[index]}`)) {
    fail('test-result-invalid');
  }
  for (const [name, expected] of Object.entries({tests: 2, pass: 2, fail: 0, cancelled: 0, skipped: 0, todo: 0})) {
    const values = lines.filter(line => line.startsWith(`# ${name} `));
    if (values.length !== 1 || values[0] !== `# ${name} ${expected}`) fail('test-result-invalid');
  }
  return Object.freeze({passed: 2, failed: 0, skipped: 0, cancelled: 0, test_output_sha256: sha256(result.stdout)});
}

async function hashFile(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function runNativeWindowsEffectContracts({timeout_ms: timeoutMs = 30_000} = {}) {
  if (process.platform !== 'win32') fail('wrong-platform');
  if (process.arch !== 'x64' || process.versions.node !== '26.8.1') fail('runtime-not-selected');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) fail('timeout-invalid');
  const packageRoot = fileURLToPath(new URL('../', import.meta.url));
  const bindings = async () => Promise.all(sourceRefs.map(async reference =>
    ({reference, sha256: await hashFile(resolve(packageRoot, reference))})));
  const before = await bindings();
  const binary = await hashFile(process.execPath);
  const env = {...process.env};
  for (const key of ['NODE_OPTIONS', 'NODE_PATH', 'NODE_TEST_CONTEXT']) delete env[key];
  const started = process.hrtime.bigint();
  const result = spawnSync(process.execPath, ['--test', '--test-isolation=none', '--test-reporter=tap',
    '--test-name-pattern=native Windows', resolve(packageRoot, 'test/hosted-effect-execution.test.mjs')],
  {cwd: packageRoot, env, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 1_048_576});
  const tests = validateWindowsEffectTap(result);
  if (JSON.stringify(before) !== JSON.stringify(await bindings()) || binary !== await hashFile(process.execPath)) fail('source-changed');
  return Object.freeze({schema_version: 'are.native-windows-effect-contracts/v1', status: 'PASS',
    runtime: {platform: process.platform, arch: process.arch, node_version: process.versions.node,
      node_module_abi: process.versions.modules, napi_version: process.versions.napi, executable_sha256: binary},
    source_bindings: before, contracts: WINDOWS_EFFECT_CONTRACTS, tests,
    elapsed_ms: Number(process.hrtime.bigint() - started) / 1_000_000,
    hosted_commands_dispatched: 0, model_requests: 0, live_activation: false,
    qualification: 'unqualified', authority_effect: 'none'});
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  // Startup is not success; retain an immediate content-free witness before
  // hashing or child execution so transport loss cannot masquerade as a run.
  process.stderr.write('ARE_NATIVE_WINDOWS_EFFECT_START\n');
  try {process.stdout.write(`${JSON.stringify(await runNativeWindowsEffectContracts())}\n`);}
  catch (error) {
    const reason = /^native-windows-effect\.[a-z-]+$/.test(error?.message ?? '')
      ? error.message : 'native-windows-effect.unavailable';
    process.stdout.write(`${JSON.stringify({schema_version: 'are.native-windows-effect-contracts/v1',
      status: 'FAIL', reason_code: reason, qualification: 'unqualified', authority_effect: 'none'})}\n`);
    process.exitCode = 2;
  }
}
