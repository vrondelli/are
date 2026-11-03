import {digestValue, freezeResult} from './canonical.mjs';
import {plainOriginData} from './private-origin-association.mjs';
import {completeOriginalHeldSettlement} from './held-reconnect-basis.mjs';
import {validPrivateRootWriteHistory} from './private-root-write-history.mjs';
import {validHeldNormalAdmissionCommit} from './held-normal-admission.mjs';
import {MAX_HELD_QUARANTINES} from './held-quarantine-contract.mjs';

const hash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const keys = ['schema_version', 'original_reservation_digest', 'original_candidate_private_record_digest',
  'private_record_digest', 'private_commit_identity_digest', 'completed_cycle_count', 'completed_write_count',
  'reconnect_prefix_digest', 'private_write_prefix_digest', 'historical', 'admission', 'authority_effect', 'frontier_digest'];
export function validPrivateRootFrontier(v) {
  try {
    if (!plainOriginData(v) || !v || Array.isArray(v) || Reflect.ownKeys(v).length !== keys.length
      || !keys.every(k => Object.hasOwn(v, k)) || v.schema_version !== 'are.private-root-frontier/v1'
      || v.historical !== true || v.admission !== 'held' || v.authority_effect !== 'none'
      || !['original_reservation_digest', 'original_candidate_private_record_digest', 'private_record_digest',
        'private_commit_identity_digest', 'reconnect_prefix_digest', 'private_write_prefix_digest', 'frontier_digest'].every(k => hash(v[k]))
      || !Number.isSafeInteger(v.completed_cycle_count) || v.completed_cycle_count < 0 || v.completed_cycle_count > MAX_HELD_QUARANTINES
      || !Number.isSafeInteger(v.completed_write_count) || v.completed_write_count < 0 || v.completed_write_count > 512
      || Buffer.byteLength(JSON.stringify(v)) > 4096) return false;
    const {frontier_digest, ...m} = v; return digestValue(m) === frontier_digest;
  } catch {return false;}
}
// A historical, closed lineage projection. The actual journal/private/native
// source owners must independently establish currentness and admission.
export function materializePrivateRootFrontier(session, selection = {}) {
  const fields = ['consumer_id', 'backend_adapter_id', 'lane', 'resume_token_digest', 'recovery_history_hold',
    'recovery_history_confirmation', 'recovery_history_writer_success', 'recovery_history_finish',
    'recovery_history_finish_delivery_digest', 'recovery_history_finish_acknowledgement', 'recovery_history_release',
    'recovery_history_release_request', 'recovery_history_release_delivery_digest', 'recovery_history_release_acknowledgement',
    'acknowledged_through', 'recovery_history_reconnects', 'private_root_writes'];
  if (!session || ![Object.prototype, null].includes(Object.getPrototypeOf(session))
    || fields.some(k => {const d = Object.getOwnPropertyDescriptor(session, k); return d
      && (!Object.hasOwn(d, 'value') || !plainOriginData(d.value, 0, {left: 65536}));})
    || !plainOriginData(selection) || Reflect.ownKeys(selection).some(k => !['cycle_count', 'write_count'].includes(k)))
    throw Error('gateway.private-root-frontier-input-invalid');
  const allCycles = session.recovery_history_reconnects ?? [], allWrites = session.private_root_writes ?? [];
  const cycle_count = selection.cycle_count ?? allCycles.length, write_count = selection.write_count ?? allWrites.length;
  const hold = session.recovery_history_hold;
  if (!Number.isSafeInteger(cycle_count) || cycle_count < 0 || cycle_count > allCycles.length || cycle_count > MAX_HELD_QUARANTINES
    || !Number.isSafeInteger(write_count) || write_count < 0 || write_count > allWrites.length
    || !completeOriginalHeldSettlement(session, hold?.candidate_private_record_digest))
    throw Error('gateway.private-root-frontier-incomplete');
  const cycles = allCycles.slice(0, cycle_count), writes = allWrites.slice(0, write_count);
  if (!validPrivateRootWriteHistory(writes, session)) throw Error('gateway.private-root-frontier-history-invalid');
  let root = hold.candidate_private_record_digest, physical = session.recovery_history_confirmation.private_commit_identity_digest;
  let consumed = 0, anchor = session.recovery_history_release_acknowledgement.acknowledgement_digest;
  function consume(through) {
    if (!Number.isSafeInteger(through) || through < consumed || through > writes.length)
      throw Error('gateway.private-root-frontier-order-invalid');
    while (consumed < through) {
      const row = writes[consumed++];
      if (!row.commit || row.intent.anchor.settlement_digest !== anchor
        || row.intent.original_private_record_digest !== root || row.intent.original_private_commit_identity_digest !== physical)
        throw Error('gateway.private-root-frontier-write-unsettled');
      root = row.intent.candidate_private_record_digest; physical = row.commit.private_commit_identity_digest;
    }
  }
  for (let i = 0; i < cycles.length; i++) {
    const row = cycles[i], basis = row.intent.basis, f = basis.private_root_frontier;
    consume(f ? f.completed_write_count : 0);
    if (!row.admission?.commit || !validHeldNormalAdmissionCommit(row.admission.commit, row.admission.intent, row)
      || basis.private_record_digest !== root || f && (!validPrivateRootFrontier(f)
        || f.completed_cycle_count !== i || f.private_record_digest !== root || f.private_commit_identity_digest !== physical
        || f.original_reservation_digest !== hold.reservation_digest
        || f.original_candidate_private_record_digest !== hold.candidate_private_record_digest
        || f.reconnect_prefix_digest !== digestValue(cycles.slice(0, i))
        || f.private_write_prefix_digest !== digestValue(writes.slice(0, consumed))))
      throw Error('gateway.private-root-frontier-cycle-unsettled');
    root = row.commit.candidate_private_record_digest; physical = row.commit.private_commit_identity_digest;
    anchor = row.admission.commit.acknowledgement_digest;
  }
  consume(writes.length);
  const m = {schema_version: 'are.private-root-frontier/v1', original_reservation_digest: hold.reservation_digest,
    original_candidate_private_record_digest: hold.candidate_private_record_digest, private_record_digest: root,
    private_commit_identity_digest: physical, completed_cycle_count: cycles.length, completed_write_count: writes.length,
    reconnect_prefix_digest: digestValue(cycles), private_write_prefix_digest: digestValue(writes),
    historical: true, admission: 'held', authority_effect: 'none'};
  const v = freezeResult({...m, frontier_digest: digestValue(m)});
  if (!validPrivateRootFrontier(v)) throw Error('gateway.private-root-frontier-invalid'); return v;
}
// Open Questions: live owner/cold-basis/cycle/native acceptance belongs to the
// finishing DAG; this projection never supplies a fresh writer or release.
