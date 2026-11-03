import {realpathSync, statSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {digestValue, freezeResult, isRecord} from './canonical.mjs';

// Explicit startup overlay, not a profile rewrite or authenticated user
// identity. The local owned Host remains the learning owner; browsers do not.
export function createManagedLearningSelection(input) {
  if (!isRecord(input) || Object.keys(input).some(key =>
    !['mode', 'repository_root', 'owner_state_dir'].includes(key))) {
    throw new TypeError('managed-learning.selection-invalid');
  }
  if (!['off', 'observe'].includes(input.mode)) throw new TypeError('managed-learning.mode-invalid');
  const canonicalDirectory = value => {
    if (typeof value !== 'string' || !isAbsolute(value)) throw new TypeError('managed-learning.owner-path-invalid');
    const path = realpathSync(value);
    if (!statSync(path).isDirectory()) throw new TypeError('managed-learning.owner-path-invalid');
    return path;
  };
  const workspace = canonicalDirectory(input.repository_root);
  const ownerState = canonicalDirectory(input.owner_state_dir);
  const ownerDigest = digestValue({adapter: 'codex-app-server/v1', workspace, owner_state_dir: ownerState});
  const participant = `codex-owned-host:${ownerDigest}`;
  const configuration = input.mode === 'observe'
    ? {enabled: true, participant_ref: participant, product_ref: 'ARE', policy: {mode: 'observe'}}
    : {enabled: false};
  const value = {schema_version: 'are.managed-learning-selection/v1',
    mode: input.mode, consumer_id: 'codex:human-chat', lane: 'interaction-bound',
    owner_kind: 'single-local-owned-host', owner_digest: ownerDigest,
    participant_ref: input.mode === 'observe' ? participant : null,
    configuration, configuration_digest: digestValue(configuration),
    lesson_application_enabled: false, authority_effect: 'none'};
  return freezeResult({...value, selection_digest: digestValue(value)});
}

export function managedLearningReadiness(selection) {
  if (selection === null) return {status: 'profile-default', authority_effect: 'none'};
  return freezeResult({status: 'selected-not-restored', mode: selection.mode,
    consumer_id: selection.consumer_id, lane: selection.lane, owner_kind: selection.owner_kind,
    owner_digest: selection.owner_digest, configuration_digest: selection.configuration_digest,
    selection_digest: selection.selection_digest, lesson_application_enabled: false,
    authority_effect: 'none'});
}
