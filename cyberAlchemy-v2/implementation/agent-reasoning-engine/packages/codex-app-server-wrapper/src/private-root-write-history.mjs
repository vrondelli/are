import {digestValue, freezeResult} from './canonical.mjs';
import {plainOriginData} from './private-origin-association.mjs';
import {completeOriginalHeldSettlement} from './held-reconnect-basis.mjs';
import {validHeldNormalAdmissionCommit} from './held-normal-admission.mjs';
import {validPrivateRootFrontier} from './private-root-frontier.mjs';

// Historical integrity projections, not writer capabilities. Neither a copied
// intent nor a resealed known outcome proves that the CAS/fsync owner ran.
export const MAX_PRIVATE_ROOT_WRITE_ROWS = 512;
export const MAX_PRIVATE_ROOT_WRITE_HISTORY_BYTES = 1024 * 1024;
const hash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const exact = (v, keys) => plainOriginData(v) && v !== null && !Array.isArray(v)
  && typeof v === 'object' && Reflect.ownKeys(v).length === keys.length
  && keys.every(k => Object.hasOwn(v, k));
const anchorKeys = ['kind', 'reservation_digest', 'settlement_digest', 'private_record_digest',
  'private_commit_identity_digest', 'connection_epoch_digest'];
const intentKeys = ['schema_version', 'consumer_id', 'resume_token_digest', 'write_id', 'sequence',
  'anchor', 'previous_commit_digest', 'original_private_record_digest', 'candidate_private_record_digest',
  'original_private_commit_identity_digest',
  'historical', 'admission', 'authority_effect', 'intent_digest'];
const knownKeys = ['schema_version', 'intent_digest', 'private_commit_identity_digest',
  'private_process_digest', 'successful_private_cas', 'known_directory_fsync',
  'historical', 'admission', 'authority_effect', 'commit_digest'];
function sealed(v, keys, schema, digestKey) {
  if (!exact(v, keys) || v.schema_version !== schema || !hash(v[digestKey])
    || v.historical !== true || v.admission !== 'held' || v.authority_effect !== 'none'
    || Buffer.byteLength(JSON.stringify(v)) > 4096) return false;
  const {[digestKey]: ignored, ...material} = v;
  return digestValue(material) === v[digestKey];
}
export function validPrivateRootWriteIntent(v) {
  try {
    return sealed(v, intentKeys, 'are.private-root-write-intent/v1', 'intent_digest')
      && v.consumer_id === 'codex:human-chat'
      && ['resume_token_digest', 'write_id', 'original_private_record_digest',
        'candidate_private_record_digest', 'original_private_commit_identity_digest'].every(k => hash(v[k]))
      && Number.isSafeInteger(v.sequence) && v.sequence >= 1 && v.sequence <= MAX_PRIVATE_ROOT_WRITE_ROWS
      && (v.previous_commit_digest === null || hash(v.previous_commit_digest))
      && exact(v.anchor, anchorKeys) && ['ordinary-release', 'held-admitted'].includes(v.anchor.kind)
      && anchorKeys.filter(k => k !== 'kind').every(k => hash(v.anchor[k]));
  } catch {return false;}
}
export function validPrivateRootWriteKnown(v, intent) {
  try {
    return sealed(v, knownKeys, 'are.private-root-write-known/v1', 'commit_digest')
      && validPrivateRootWriteIntent(intent) && v.intent_digest === intent.intent_digest
      && hash(v.private_commit_identity_digest) && hash(v.private_process_digest)
      && v.private_commit_identity_digest !== intent.original_private_commit_identity_digest
      && v.successful_private_cas === true && v.known_directory_fsync === true;
  } catch {return false;}
}
export function materializePrivateRootWriteIntent(material) {
  const v = {...material, intent_digest: digestValue(material)};
  if (!validPrivateRootWriteIntent(v)) throw Error('gateway.private-root-write-intent-invalid');
  return freezeResult(v);
}
export function materializePrivateRootWriteKnown(material, intent) {
  const v = {...material, commit_digest: digestValue(material)};
  if (!validPrivateRootWriteKnown(v, intent)) throw Error('gateway.private-root-write-known-invalid');
  return freezeResult(v);
}
function anchorMatches(anchor, session) {
  const hold = session.recovery_history_hold;
  if (session.consumer_id !== 'codex:human-chat' || session.backend_adapter_id !== 'codex-app-server/v1'
    || session.lane !== 'interaction-bound' || !hold
    || !completeOriginalHeldSettlement(session, hold.candidate_private_record_digest)
    || anchor.reservation_digest !== hold.reservation_digest) return false;
  if (anchor.kind === 'ordinary-release') return anchor.settlement_digest ===
    session.recovery_history_release_acknowledgement.acknowledgement_digest
    && anchor.private_record_digest === hold.candidate_private_record_digest
    && anchor.private_commit_identity_digest === session.recovery_history_confirmation.private_commit_identity_digest
    && anchor.connection_epoch_digest === hold.connection_epoch_digest;
  const rows = session.recovery_history_reconnects ?? [];
  return rows.some(row => row.admission?.commit
    && validHeldNormalAdmissionCommit(row.admission.commit, row.admission.intent, row)
    && anchor.settlement_digest === row.admission.commit.acknowledgement_digest
    && anchor.private_record_digest === row.commit.candidate_private_record_digest
    && anchor.private_commit_identity_digest === row.commit.private_commit_identity_digest
    && anchor.connection_epoch_digest === row.intent.connection_epoch_digest);
}
export function validPrivateRootWriteHistory(rows, session) {
  try {
    if (!Array.isArray(rows) || rows.length > MAX_PRIVATE_ROOT_WRITE_ROWS
      || !plainOriginData(rows, 0, {left: 65536})
      || Buffer.byteLength(JSON.stringify(rows)) > MAX_PRIVATE_ROOT_WRITE_HISTORY_BYTES)
      return false;
    const ids = new Set(); let previous = null;
    for (const row of rows) {
      if (!exact(row, ['intent', 'commit']) || !validPrivateRootWriteIntent(row.intent)
        || !anchorMatches(row.intent.anchor, session) || row.intent.consumer_id !== session.consumer_id
        || row.intent.resume_token_digest !== session.resume_token_digest
        || row.intent.sequence !== ids.size + 1 || ids.has(row.intent.write_id)) return false;
      const bridged = previous && digestValue(row.intent.anchor) !== digestValue(previous.intent.anchor);
      if (previous && (!previous.commit || row.intent.previous_commit_digest !== previous.commit.commit_digest)) return false;
      if (previous && !bridged && (row.intent.original_private_record_digest !== previous.intent.candidate_private_record_digest
        || row.intent.original_private_commit_identity_digest !== previous.commit.private_commit_identity_digest)) return false;
      if (!previous && (row.intent.previous_commit_digest !== null
        || row.intent.original_private_record_digest !== row.intent.anchor.private_record_digest
        || row.intent.original_private_commit_identity_digest !== row.intent.anchor.private_commit_identity_digest)) return false;
      if (bridged) {
        const cycles = session.recovery_history_reconnects ?? [];
        const cycleIndex = cycles.findIndex(r => r.admission?.commit?.acknowledgement_digest === row.intent.anchor.settlement_digest);
        const priorCycle = previous.intent.anchor.kind === 'ordinary-release' ? -1
          : cycles.findIndex(r => r.admission?.commit?.acknowledgement_digest === previous.intent.anchor.settlement_digest);
        if (row.intent.anchor.kind !== 'held-admitted' || cycleIndex <= priorCycle
          || previous.intent.anchor.kind !== 'ordinary-release' && priorCycle < 0) return false;
        let root = previous.intent.candidate_private_record_digest, physical = previous.commit.private_commit_identity_digest;
        // Some known cycles perform only qualification CAS, with no later
        // generic persist. Fold those explicit owned qualification bridges too;
        // never skip a root transition or invent an intermediate write row.
        for (let i = priorCycle + 1; i <= cycleIndex; i++) {
          const cycle = cycles[i], f = cycle?.intent.basis.private_root_frontier;
          if (!cycle?.admission?.commit || !validHeldNormalAdmissionCommit(cycle.admission.commit, cycle.admission.intent, cycle)
            || !validPrivateRootFrontier(f) || f.completed_write_count !== ids.size || f.completed_cycle_count !== i
            || f.private_record_digest !== root || f.private_commit_identity_digest !== physical
            || f.original_reservation_digest !== session.recovery_history_hold.reservation_digest
            || f.original_candidate_private_record_digest !== session.recovery_history_hold.candidate_private_record_digest
            || f.private_write_prefix_digest !== digestValue(rows.slice(0, ids.size))
            || f.reconnect_prefix_digest !== digestValue(cycles.slice(0, i))) return false;
          root = cycle.commit.candidate_private_record_digest; physical = cycle.commit.private_commit_identity_digest;
        }
        if (row.intent.original_private_record_digest !== row.intent.anchor.private_record_digest
          || row.intent.original_private_commit_identity_digest !== row.intent.anchor.private_commit_identity_digest) return false;
      }
      if (row.commit !== null && !validPrivateRootWriteKnown(row.commit, row.intent)) return false;
      const writerDigest = row.intent.anchor.kind === 'ordinary-release'
        ? session.recovery_history_writer_success.private_process_digest
        : session.recovery_history_reconnects.find(r => r.admission?.commit?.acknowledgement_digest ===
          row.intent.anchor.settlement_digest)?.commit.private_process_digest;
      if (row.commit !== null && row.commit.private_process_digest !== writerDigest) return false;
      ids.add(row.intent.write_id); previous = row;
    }
    return true;
  } catch {return false;}
}

// Open Questions: the finishing DAG owns actual ordinary and held CAS/fsync
// producer wiring, uncertain-outcome retention and typed multi-epoch bridging.
// Validation alone never admits a new cold basis or releases an existing hold.
