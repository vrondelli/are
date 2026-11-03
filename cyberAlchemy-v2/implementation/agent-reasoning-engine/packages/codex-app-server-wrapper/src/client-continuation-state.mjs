import {digestValue, freezeResult, isRecord} from './canonical.mjs';
import {validContinuationDispatchProof} from './prepared-continuation-contract.mjs';
import {createHostedContinuationInput, hostedContinuationRequest} from './hosted-continuation-input.mjs';
import {projectContinuationBinding} from '../../request-decision-router/index.mjs';

export const MAX_CLIENT_CONTINUATION_HANDOFFS = 32;
const exact = (value, fields) => isRecord(value) && Object.keys(value).sort().join(',') === [...fields].sort().join(',');
const id = value => typeof value === 'string' && value.trim() === value && value.length > 0 && Buffer.byteLength(value) <= 256;
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export function sealContinuationEntry(material) { return freezeResult({...material, entry_digest: digestValue(material)}); }
// Integrity reconstruction only. This is never an actionable dispatch selector.
export function stagedContinuationPacket(entry) {
  const {entry_digest, ...material} = entry;
  return createHostedContinuationInput(sealContinuationEntry({...material,
    schema_version: 'are.client-continuation-entry/v1', status: 'active', admission: null, terminal: null}));
}
export function retainedContinuationBinding(entry) {
  return projectContinuationBinding(hostedContinuationRequest(stagedContinuationPacket(entry), entry.reply.raw_reply));
}
export function validClientContinuationEntry(entry, threadIds) {
  if (!exact(entry, ['schema_version','thread_id','handoff','status','reply','admission','terminal','entry_digest'])
    || !['are.client-continuation-entry/v1','are.client-continuation-entry/v2'].includes(entry.schema_version) || !threadIds.includes(entry.thread_id)
    || !['active','consumed','replaced'].includes(entry.status) || !sha(entry.entry_digest)) return false;
  const h = entry.handoff;
  if (!exact(h, ['schema_version','session_id','issued_request_id','source_request','source_receipt','next_action',
    'decision_profile_digest','handoff_digest','authority_effect']) || h.schema_version !== 'are.cli-continuation-handoff/v1'
    || h.authority_effect !== 'none' || !id(h.session_id) || !id(h.issued_request_id)
    || !sha(h.handoff_digest) || Buffer.byteLength(JSON.stringify(h)) > 262144) return false;
  const {handoff_digest, ...handoffMaterial} = h;
  if (digestValue(handoffMaterial) !== handoff_digest) return false;
  if (entry.reply !== null && (!exact(entry.reply, ['cwd','raw_reply','reply_request_id','semantic_assessment','continuation_plan'])
    || typeof entry.reply.cwd !== 'string' || typeof entry.reply.raw_reply !== 'string'
    || !entry.reply.raw_reply.trim() || entry.reply.raw_reply.length > 65536 || !id(entry.reply.reply_request_id)
    || !isRecord(entry.reply.semantic_assessment)
    || entry.reply.continuation_plan !== null && !exact(entry.reply.continuation_plan, ['options','next_action']))) return false;
  const prepared = entry.schema_version === 'are.client-continuation-entry/v2';
  if (entry.admission !== null && (!exact(entry.admission, ['native_turn_id','event_digest','binding_digest', ...(prepared ? ['dispatch_proof'] : [])])
    || prepared && !validContinuationDispatchProof(entry.admission.dispatch_proof)
    || !id(entry.admission.native_turn_id) || !sha(entry.admission.event_digest) || !sha(entry.admission.binding_digest))) return false;
  if ((prepared && entry.admission === null) || entry.status === 'active' && entry.admission !== null
    || entry.status === 'consumed' && (entry.reply === null || entry.admission === null)) return false;
  if (prepared) {
    try {
      const packet = stagedContinuationPacket(entry), proof = entry.admission.dispatch_proof;
      if (proof.handoff_digest !== h.handoff_digest || proof.entry_digest !== packet.entry_digest
        || proof.input_digest !== packet.input_digest
        || proof.semantic_binding_digest !== retainedContinuationBinding(entry).binding_digest) return false;
    } catch { return false; }
  }
  if (entry.terminal !== null && (entry.status !== 'consumed'
    || !exact(entry.terminal, ['event_digest','status','decision_digest','successor_handoff_digest'])
    || !sha(entry.terminal.event_digest) || !sha(entry.terminal.decision_digest)
    || !['completed','failed','interrupted'].includes(entry.terminal.status)
    || entry.terminal.successor_handoff_digest !== null && !sha(entry.terminal.successor_handoff_digest)
    || entry.terminal.status !== 'completed' && entry.terminal.successor_handoff_digest !== null)) return false;
  const {entry_digest, ...material} = entry;
  return digestValue(material) === entry_digest;
}
