#!/usr/bin/env node
import {dirname, isAbsolute, relative, resolve, sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseManagedSessionArgs, preflightManagedSession, runManagedSession}
  from '../../../packages/codex-app-server-wrapper/bin/are-managed-session.mjs';
import {pinnedExecutableReadDiagnostic, verifyInstalledSuccessorExecutable}
  from '../../../packages/codex-app-server-wrapper/src/installed-successor-executable.mjs';
import {CODEX_PACKAGE_BUNDLE_REF, CODEX_PACKAGE_SELECTION_REF, loadPackagedCodexRuntime} from './package-codex-runtime.mjs';

/** Package-scoped source selection, followed by the actual managed launcher.
 * --preflight-only never launches Codex, Companion, listeners or model traffic.
 * Running without that switch is an explicit operational command, not authority.
 */
export function preflightManagedPackage(argv) {
  if (!Array.isArray(argv) || argv[0] !== '--runtime-selection'
    || !isAbsolute(argv[1] ?? '')) throw new Error('managed-package.selection-required');
  const selectionPath = argv[1];
  const suffix = '/' + CODEX_PACKAGE_SELECTION_REF;
  const normalized = selectionPath.replaceAll('\\', '/');
  if (!normalized.endsWith(suffix)) throw new Error('managed-package.selection-path-invalid');
  const root = resolve(selectionPath.slice(0, -CODEX_PACKAGE_SELECTION_REF.length - 1));
  const tail = argv.slice(2);
  const preflightOnly = tail.includes('--preflight-only');
  if (tail.filter(arg => arg === '--preflight-only').length > 1
    || tail.includes('--runtime-selection') || tail.includes('--runtime-bundle') || tail.includes('--config'))
    throw new Error('managed-package.source-override-forbidden');
  const managedArgs = tail.filter(arg => arg !== '--preflight-only');
  // Existing closed argument parser remains the authority for every other flag.
  const input = parseManagedSessionArgs([...managedArgs, '--runtime-bundle',
    resolve(root, CODEX_PACKAGE_BUNDLE_REF)]);
  const selection = loadPackagedCodexRuntime({bundle_root: root,
    selection_path: selectionPath, runtime_root: input.state_dir, require_artifact_metadata: true});
  const config = preflightManagedSession(input);
  const within = (parent, path) => {
    const rest = relative(parent, path);
    return rest === '' || (!isAbsolute(rest) && rest !== '..' && !rest.startsWith('..' + sep));
  };
  // The compiled bundle lives in managed-runtime, but the entire install tree
  // is immutable. Private state must be outside it, not just outside that leaf.
  const installRoot = dirname(root);
  if (within(installRoot, config.stateDir) || within(config.stateDir, installRoot))
    throw new Error('managed-package.state-package-overlap');
  if (config.runtimeBundleDigest !== selection.record.runtime_bundle_digest
    || config.expectedCodexVersion !== selection.record.expected_codex_version)
    throw new Error('managed-package.source-binding-mismatch');
  // Byte-only fixed executable guard before even a managed diagnostic process.
  const binary = verifyInstalledSuccessorExecutable({command: input.codex_command,
    expected_codex_version: selection.record.expected_codex_version});
  return {input, config, selection, binary, preflight_only: preflightOnly};
}

export async function runManagedPackage(argv, output = process.stdout) {
  const checked = preflightManagedPackage(argv);
  if (!checked.preflight_only) return runManagedSession(checked.input, output);
  return emitPreflight(checked, output);
}

function emitPreflight(checked, output) {
  output.write(JSON.stringify({schema_version: 'are.managed-package-preflight/v1', ok: true,
    candidate_id: checked.selection.record.candidate_id,
    runtime_bundle_digest: checked.config.runtimeBundleDigest,
    profile_source_mode: 'product-bundle', learning_mode: checked.config.learningSelection.mode,
    companion_artifact_binding_verified: checked.selection.companion_artifact_binding_verified,
    dsh_dependencies_verified: false,
    expected_codex_version: checked.selection.record.expected_codex_version,
    feature_posture: checked.selection.record.feature_posture,
    binary_invocation_attempted: false, native_process_started: false,
    installed_qualification: false, whole_product_qualified: false, authority_effect: 'none'}) + '\n');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let preflightCompleted = false;
  try {
    const args = process.argv.slice(2);
    // Distinguish failures before any possible native launch from failures of
    // the operational launcher. Never label the latter "no process started".
    const checked = preflightManagedPackage(args);
    preflightCompleted = true;
    process.exitCode = checked.preflight_only
      ? emitPreflight(checked, process.stdout) : await runManagedSession(checked.input);
  }
  catch (error) {
    const readDiagnostic = pinnedExecutableReadDiagnostic(error);
    process.stdout.write(JSON.stringify({ok: false, reason: error.message,
      ...(readDiagnostic ? {executable_read_failure: readDiagnostic} : {}),
      native_process_started: preflightCompleted ? 'not-established' : false,
      authority_effect: 'none'}) + '\n');
    process.exitCode = 2;
  }
}

// Open Questions: see docs/MANAGED-SUCCESSOR-PACKAGE-2026-10-10.md. A passing
// no-invocation preflight is not full native gateway/client/GUI qualification.
