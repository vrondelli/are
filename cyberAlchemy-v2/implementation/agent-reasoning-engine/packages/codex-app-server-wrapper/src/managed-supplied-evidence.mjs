import {spawnSync} from 'node:child_process';
import {existsSync, lstatSync, realpathSync, statSync} from 'node:fs';
import {isAbsolute, relative, resolve, sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {digestValue, freezeResult, isRecord} from './canonical.mjs';
import {readBoundedStdin, STDIN_TIMEOUT_MS} from '../../../src/bounded-stdin.mjs';

const PROFILE = 'are.evolution.supplied-evidence-v1';
const INPUT_KEYS = ['baseline', 'hypothesis', 'offline_screen', 'run_manifest', 'verdicts', 'decision_ref'];
// This control entry belongs to the explicitly selected Evolution component,
// not the minimum Core closure. Verify its availability before any delegation.
const coordinate = resolve(import.meta.dirname, '../../evolution-runtime/bin/coordinate.mjs');
const protocol = resolve(import.meta.dirname, '../../evolution-runtime/src/protocol-v1.mjs');
const operationalSelection = resolve(import.meta.dirname, '../../evolution-runtime/src/operational-selection-v1.mjs');
const within = (parent, child) => {
  const tail = relative(parent, child);
  return tail === '' || (tail !== '..' && !tail.startsWith(`..${sep}`) && !isAbsolute(tail));
};
const failure = (code, selection = null, preparation = null) => freezeResult({
  schema_version: 'are.managed-supplied-evidence-result/v1', ok: false,
  reason_codes: [code], selection, preparation, authority_effect: 'none'});

export function parseManagedEvidenceArgs(argv) {
  const values = new Map(), fields = new Map([['--repository-root', 'repository_root'], ['--state-dir', 'state_dir'],
    ['--evolution-root', 'evolution_root'], ['--profile', 'profile'], ['--operational-selection', 'operational_selection_path']]);
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i];
    if (values.has(name) || !fields.has(name) && name !== '--construction-disabled-definitions') throw Error('managed-evidence.argument-invalid');
    if (name === '--construction-disabled-definitions') {values.set(name, true); continue;}
    const value = argv[++i];
    if (!value || value.startsWith('--')) throw Error('managed-evidence.argument-value-required');
    values.set(name, value);
  }
  if ([...fields.keys()].filter(k => k !== '--operational-selection').some(k => !values.has(k))) throw Error('managed-evidence.required-argument-missing');
  return Object.fromEntries([...fields].filter(([flag]) => values.has(flag)).map(([flag, field]) => [field, values.get(flag)])
    .concat([['construction', values.has('--construction-disabled-definitions')]]));
}

export function preflightManagedEvidence(input) {
  if (!isRecord(input) || Object.keys(input).filter(k => k !== 'operational_selection_path').sort().join(',') !== 'construction,evolution_root,profile,repository_root,state_dir'
    || typeof input.construction !== 'boolean') throw Error('managed-evidence.selection-invalid');
  if (Object.hasOwn(input, 'operational_selection_path') && (input.construction
    || typeof input.operational_selection_path !== 'string' || !isAbsolute(input.operational_selection_path)))
    throw Error('managed-evidence.selection-invalid');
  if (input.profile !== PROFILE) throw Error('managed-evidence.profile-invalid');
  if (input.construction && process.env.ARE_INTEGRATION_TEST_MODE !== '1') throw Error('managed-evidence.construction-test-only');
  const directory = (value, privateOwner = false) => {
    if (typeof value !== 'string' || !isAbsolute(value)) throw Error('managed-evidence.absolute-path-required');
    let path, stat;
    try {
      if (lstatSync(value).isSymbolicLink()) throw Error('symlink');
      path = realpathSync(value); stat = statSync(path);
      if (!stat.isDirectory()) throw Error('not-directory');
    } catch {throw Error('managed-evidence.directory-invalid');}
    if (privateOwner && process.platform !== 'win32') {
      if ((stat.mode & 0o077) !== 0) throw Error('managed-evidence.directory-not-private');
      if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) throw Error('managed-evidence.directory-not-owned');
    }
    return path;
  };
  const workspace = directory(input.repository_root), state = directory(input.state_dir, true), root = directory(input.evolution_root, true);
  if (within(workspace, state)) throw Error('managed-evidence.state-inside-repository');
  if (root === state || !within(state, root)) throw Error('managed-evidence.root-outside-private-state');
  if (within(workspace, root) || within(root, workspace)) throw Error('managed-evidence.root-overlaps-repository');
  const material = {schema_version: 'are.managed-supplied-evidence-selection/v1', owner_kind: 'single-local-owned-host',
    owner_digest: digestValue({adapter: 'codex-app-server/v1', workspace, owner_state_dir: state}),
    root_digest: digestValue({owner_state_dir: state, evolution_root: root}), profile_ref: PROFILE,
    definition_posture: input.construction ? 'construction-disabled'
      : input.operational_selection_path ? 'explicit-operational-selection' : 'operational-admission-required', authority_effect: 'none'};
  return freezeResult({evolution_root: root, construction: input.construction,
    ...(input.operational_selection_path ? {operational_selection_path: input.operational_selection_path} : {}),
    selection: {...material, selection_digest: digestValue(material)}});
}

// One cumulative deadline, not a sliding idle timeout. The caller owns this
// one-shot input stream; terminal refusal closes it, so an open pipe cannot
// keep the operator process alive. No input bytes reach diagnostics or owners.
export async function readManagedEvidenceInput(input, {timeout_ms = STDIN_TIMEOUT_MS} = {}) {
  try {return await readBoundedStdin(input, {timeout_ms});}
  catch (error) {
    throw Error(typeof error?.code === 'string' && error.code.startsWith('stdin.')
      ? error.code.replace('stdin.', 'managed-evidence.') : 'managed-evidence.input-invalid');
  }
}

// One bounded explicit operator request. No gateway/browser admission, model
// turn, worker, feedback conversion, ambient root or second persistence owner.
export async function runManagedEvidence(argv, output = process.stdout) {
  let selection = null, result;
  try {
    const selectedOwner = preflightManagedEvidence(parseManagedEvidenceArgs(argv)); selection = selectedOwner.selection;
    const bytes = await readManagedEvidenceInput(process.stdin);
    let input;
    try {input = JSON.parse(bytes.toString('utf8'));} catch {throw Error('managed-evidence.input-invalid');}
    if (!isRecord(input) || Object.keys(input).sort().join(',') !== [...INPUT_KEYS].sort().join(',')) throw Error('interaction.preparation-input-invalid');
    if ([coordinate, protocol].some(path => !existsSync(path) || !statSync(path).isFile())) throw Error('managed-evidence.runtime-not-packaged');
    // Optional execution must not pull its registry/protocol into minimum Core
    // or make ordinary startup depend on an unselected Evolution component.
    // The fixed component-local URL is intentional: its source view is selected
    // by the product profile, not transitively bundled by the Core importer.
    const {loadCandidateCycleDefinitionRegistry} = await import(pathToFileURL(protocol).href);
    const definition = loadCandidateCycleDefinitionRegistry().definitions.find(d => d.definition_ref === 'interaction-learning/v1');
    let selected = null;
    if (selectedOwner.operational_selection_path) {
      if (!existsSync(operationalSelection)) throw Error('managed-evidence.runtime-not-packaged');
      const {readOperationalSelection} = await import(pathToFileURL(operationalSelection).href);
      const checked = readOperationalSelection(selectedOwner.operational_selection_path, {root: selectedOwner.evolution_root,
        owner_digest: selection.owner_digest, cycle_ref: input.hypothesis?.cycle_id});
      if (!checked.ok) throw Error(`managed-evidence.${checked.reason_codes[0]}`);
      selected = checked.value;
      const {selection_digest: _previousDigest, ...material} = selection;
      const bound = {...material, operational_selection_digest: selected.selection_digest};
      selection = freezeResult({...bound, selection_digest: digestValue(bound)});
    }
    // The existing control CLI initializes its owner. Refuse a disabled
    // definition before delegating so ordinary intake creates no ledger/layout.
    if (!definition || !selectedOwner.construction && !selected && (!definition.admission.admitted || !definition.admission.enabled)) {
      throw Error('command.definition-not-enabled');
    }
    const child = spawnSync(process.execPath, [coordinate, '--root', selectedOwner.evolution_root, '--profile', PROFILE,
      ...(selectedOwner.construction ? ['--construction-disabled-definitions'] : []),
      ...(selected ? ['--operational-selection', selectedOwner.operational_selection_path, '--owner-digest', selection.owner_digest,
        '--selection-digest', selected.selection_digest] : [])], {
      input: JSON.stringify({schema_version: 'are.evolution-coordination-cli-request/v1', operation: 'prepare-interaction-evidence', input}),
      encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024, windowsHide: true,
    });
    if (child.error || child.signal || child.status === null) throw Error('managed-evidence.delivery-unconfirmed');
    let preparation;
    try {preparation = JSON.parse(child.stdout);} catch {throw Error('managed-evidence.delivery-unconfirmed');}
    if (preparation.ok === true && child.status === 0 && preparation.schema_version === 'are.interaction-evidence-preparation/v1'
      && preparation.status === 'binding-prepared' && preparation.admission === 'not-requested' && preparation.execution === 'not-started'
      && preparation.authority_effect === 'none' && preparation.execution_profile?.profile_ref === PROFILE
      && (preparation.plan?.operational_selection_digest ?? null) === (selected?.selection_digest ?? null)) {
      result = freezeResult({schema_version: 'are.managed-supplied-evidence-result/v1', ok: true,
        selection, preparation, authority_effect: 'none'});
    } else if (preparation.ok === false && child.status === 2 && preparation.authority_effect === 'none'
      && Array.isArray(preparation.reason_codes) && preparation.reason_codes.length > 0 && preparation.reason_codes.length <= 16
      && preparation.reason_codes.every(code => typeof code === 'string' && /^[a-z0-9.-]{1,96}$/.test(code))) {
      // Retain the owner's verified-prefix uncertainty on partial registration.
      result = freezeResult({...failure(preparation.reason_codes[0], selection, preparation), reason_codes: preparation.reason_codes});
    } else throw Error('managed-evidence.delivery-unconfirmed');
  } catch (error) {
    const code = /^(managed-evidence\.[a-z.-]+|interaction.preparation-input-invalid|command.definition-not-enabled)$/.test(error?.message ?? '')
      ? error.message : 'managed-evidence.failed';
    result = failure(code, selection);
  }
  output.write(`${JSON.stringify(result)}\n`);
  return result.ok ? 0 : 2;
}
