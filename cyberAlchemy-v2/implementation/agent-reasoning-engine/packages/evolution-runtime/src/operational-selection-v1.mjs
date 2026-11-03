import {closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import profile from '../profiles/supplied-evidence-v1.json' with {type: 'json'};
import {canonicalizeJson, deepFreeze} from '../../intent-route-resolver/index.mjs';
import {evolutionProtocolDigest, loadCandidateCycleDefinitionRegistry} from './protocol-v1.mjs';

export const OPERATIONAL_SELECTION_SCHEMA = 'are.evolution-operational-selection/v1';
const HASH = /^[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/;
const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).sort().join(',') === [...keys].sort().join(',');
const freeze = v => deepFreeze(canonicalizeJson(v));
const failure = code => freeze({ok: false, reason_codes: [code], authority_effect: 'none'});
const keys = ['schema_version', 'selection_digest', 'owner_digest', 'root_digest', 'cycle_ref',
  'cycle_definition_ref', 'cycle_definition_digest', 'execution_profile', 'user_decision', 'enabled', 'authority_effect'];

// These records describe an explicit local operator selection, not a signature,
// an ARE receipt, or permission to act. The caller still owns authorization.
// No defaults, candidate registry admission bits, or research modes change.
export function operationalRootDigest(root) {
  if (typeof root !== 'string' || !isAbsolute(root) || lstatSync(root).isSymbolicLink()
    || !lstatSync(root).isDirectory()) throw Error('selection.root-invalid');
  return evolutionProtocolDigest({evolution_root: realpathSync(root)});
}

export function sealOperationalSelection(input) {
  const {selection_digest: _digest, ...material} = input;
  return freeze({...material, selection_digest: evolutionProtocolDigest(material)});
}

export function verifyOperationalSelection(selection, {root = null, owner_digest = null, cycle_ref = null,
  registry = loadCandidateCycleDefinitionRegistry()} = {}) {
  try {
    if (!exact(selection, keys) || selection.schema_version !== OPERATIONAL_SELECTION_SCHEMA
      || selection.enabled !== true || selection.authority_effect !== 'none'
      || !HASH.test(selection.owner_digest ?? '') || !HASH.test(selection.root_digest ?? '')
      || !ID.test(selection.cycle_ref ?? '')
      || !exact(selection.user_decision, ['actor_id', 'actor_kind', 'decision_ref'])
      || selection.user_decision.actor_kind !== 'user' || !ID.test(selection.user_decision.actor_id ?? '')
      || !ID.test(selection.user_decision.decision_ref ?? '')
      || !HASH.test(selection.selection_digest ?? '')
      || sealOperationalSelection(selection).selection_digest !== selection.selection_digest)
      return failure('selection.record-invalid');
    const definition = registry.definitions.find(d => d.definition_ref === 'interaction-learning/v1');
    if (selection.cycle_definition_ref !== definition?.definition_ref
      || selection.cycle_definition_digest !== definition?.definition_digest)
      return failure('selection.definition-mismatch');
    if (!exact(selection.execution_profile, ['profile_ref', 'profile_digest'])
      || selection.execution_profile.profile_ref !== 'are.evolution.supplied-evidence-v1'
      || selection.execution_profile.profile_digest !== evolutionProtocolDigest(profile))
      return failure('selection.profile-mismatch');
    if (root !== null && selection.root_digest !== operationalRootDigest(root)) return failure('selection.root-mismatch');
    if (owner_digest !== null && selection.owner_digest !== owner_digest) return failure('selection.owner-mismatch');
    if (cycle_ref !== null && selection.cycle_ref !== cycle_ref) return failure('selection.cycle-mismatch');
    return freeze({ok: true, value: selection, authority_effect: 'none'});
  } catch {return failure('selection.record-invalid');}
}

export function readOperationalSelection(path, options) {
  // Explicit local file only; bounded and owned. No ambient configuration or
  // URI fetch, and never echo the supplied bytes in diagnostics.
  let fd;
  try {
    if (!isAbsolute(path)) return failure('selection.file-invalid');
    if (lstatSync(path).isSymbolicLink()) return failure('selection.file-invalid');
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 16 * 1024
      || process.platform !== 'win32' && ((stat.mode & 0o077) !== 0
        || typeof process.getuid === 'function' && stat.uid !== process.getuid()))
      return failure('selection.file-invalid');
    const bytes = Buffer.alloc(16 * 1024 + 1);
    let length = 0, count;
    while (length < bytes.length && (count = readSync(fd, bytes, length, bytes.length - length, null)) > 0) length += count;
    if (length > 16 * 1024) return failure('selection.file-invalid');
    return verifyOperationalSelection(JSON.parse(bytes.subarray(0, length).toString('utf8')), options);
  } catch {return failure('selection.file-invalid');}
  finally {if (fd !== undefined) closeSync(fd);}
}

// Additive admission over the UNCHANGED v1 verifier. Only its exact disabled-
// definition refusal is eligible. Structural, revision, digest and declaration
// failures are never replaced. require_enabled stays true in ordinary kernels.
export function qualifyOperationalCommandAdmission(checked, {command, selection, root, owner_digest, registry}) {
  if (selection === null || selection === undefined) return checked;
  const verified = verifyOperationalSelection(selection, {root, owner_digest, registry, cycle_ref: command?.cycle_ref});
  if (!verified.ok) return verified;
  if (command?.schema_version !== 'are.evolution-coordination-command/v1'
    || command.cycle_definition_ref !== selection.cycle_definition_ref
    || command.cycle_definition_digest !== selection.cycle_definition_digest
    || !['phase.admit', 'work.lease', 'work.settle', 'coordination.recover'].includes(command.operation)
    || (command.operation === 'phase.admit' ? command.payload?.admission?.phase : command.payload?.phase)
      !== 'interaction-evidence') return failure('selection.command-scope-invalid');
  if (command.operation === 'phase.admit'
    && command.payload.plan?.operational_selection_digest !== selection.selection_digest)
    return failure('selection.plan-mismatch');
  if (checked.ok) return checked;
  if (checked.reason_codes.length !== 1 || checked.reason_codes[0] !== 'command.definition-not-enabled') return checked;
  return freeze({...checked, ok: true, reason_codes: [], value: command,
    operational_selection_digest: selection.selection_digest});
}
