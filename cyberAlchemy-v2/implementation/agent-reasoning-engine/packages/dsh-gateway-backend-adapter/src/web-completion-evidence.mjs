import {createHash} from 'node:crypto';
import {digestValue, freezeResult} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {dshNativeAnswerEvidence, dshNativeLearningCompletion, dshNativeSemanticCompletion} from './web-history-projection.mjs';

const wireDigest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const pending = reason => freezeResult({ok: false, disposition: 'pending', reason_codes: [reason], authority_effect: 'none'});

/** Pure evidence join shared by completion consumers, independent of learning
 * policy. The private caller must first verify current writer ownership and
 * select checkpointed preparation/admission/edit/model-entry sources. Digests
 * here do not authenticate a native graph or authorize a successor/model call.
 * Open Questions: wrapper/docs/SEMANTIC-COMPLETION-BINDING-2026-10-10.md.
 */
export function verifyDshCompletionEvidence({input, identity, origin, selected, episode_kind = 'learning'}) {
  if (!['learning', 'semantic'].includes(episode_kind)) return pending('dsh-learning.native-episode-kind-invalid');
  if (!Array.isArray(input?.events) || input.events.length < 2 || input.events.length > 8193
    || Buffer.byteLength(JSON.stringify(input.events)) > 512 * 1024) return pending('dsh-learning.native-range-invalid');
  const terminal = input.events.at(-1), nativeTurn = terminal.data?.turn;
  const {source, request, journal} = selected;
  if (source.binding_id !== input.owned_binding.binding_id || source.thread_ref !== identity.thread_ref
    || request.thread_ref !== identity.thread_ref || source.session_id !== input.session_id) {
    return pending('dsh-learning.native-preparation-binding-mismatch');
  }
  const observed = journal.host_observations.filter(row => row.kind === 'dsh-turn-terminal-observed'
    && row.request_key_digest === digestValue(origin.request.request_key) && row.request_digest === origin.request.binding_digest
    && row.event_digest === digestValue(terminal) && row.thread_ref === identity.thread_ref);
  if (observed.length !== 1 || wireDigest(input.events[0]?.data?.content) !== source.preparation.content_digest) {
    return pending('dsh-learning.native-terminal-unverified');
  }
  const decode = episode_kind === 'semantic' ? dshNativeSemanticCompletion : dshNativeLearningCompletion;
  const decoded = decode({id: input.session_id, snapshotEvents: () => input.events}, {
    request_id: input.request_id, request_ref: source.request_ref,
    ...(source.request_id !== input.request_id ? {preparation_request_id: source.request_id} : {}),
    thread_ref: identity.thread_ref, prompt_seq: input.events[0].seq, native_turn: nativeTurn, terminal});
  if (!decoded.ok) return decoded;
  const status = terminal.data.reason.kind === 'completed' ? 'completed'
    : terminal.data.reason.kind === 'aborted' ? 'interrupted' : 'failed';
  const answerEvidence = dshNativeAnswerEvidence({snapshotEvents: () => input.events}, {
    prompt_seq: input.events[0].seq, native_turn: nativeTurn, terminal});
  if (observed[0].turn_ref !== decoded.completion.turn_id || observed[0].turn_status !== status
    || digestValue(observed[0].answer_evidence ?? null) !== digestValue(answerEvidence)) {
    return pending('dsh-learning.native-terminal-evidence-mismatch');
  }
  const answer = input.events.find(row => row.seq === answerEvidence.native_answer_event_seq);
  if (decoded.completion.output !== null && (!answer || !journal.host_observations.some(row =>
    row.kind === 'dsh-model-entry-intent' && row.thread_ref === identity.thread_ref
    && row.turn_ref === decoded.completion.turn_id && row.binding_id_digest === digestValue(source.binding_id)
    && /^[a-f0-9]{64}$/.test(row.model_messages_digest ?? '')
    && row.native_event_seq >= input.events[0].seq && row.native_event_seq < answer.seq
    && row.preparation_bindings?.some(item => item.request_key_digest === digestValue(request.request_key)
      && item.request_digest === request.binding_digest)))) return pending('dsh-learning.native-model-entry-unverified');
  const material = {schema_version: 'are.dsh-owned-completion-evidence/v1',
    completion: decoded.completion, session_id: input.session_id, request_id: input.request_id,
    preparation_request_id: source.request_id, binding_id_digest: digestValue(source.binding_id),
    context_envelope_digest: source.preparation.context_envelope_digest,
    model_context_digest: source.preparation.model_context_digest,
    dispatch_digest: request.binding_digest,
    terminal_observation_digest: observed[0].observation_digest,
    answer_message_id_digest: answer ? digestValue(answer.data.message.id) : null,
    answer_event_digest: answerEvidence.answer_event_digest,
    native_source_digest: decoded.completion.source_digest, authority_effect: 'none'};
  return freezeResult({ok: true, evidence: {...material, evidence_digest: digestValue(material)}, authority_effect: 'none'});
}

/** Shared read-only source joins. A caller supplies its checkpointed preparation
 * reader and first validates current binding ownership; no policy/mode or writes.
 */
export function createDshCompletionSourceReader({session_store, prepared_source}) {
  if (typeof session_store?.getSession !== 'function' || typeof prepared_source !== 'function') {
    throw new TypeError('dsh-completion.source-reader-invalid');
  }
  const preparedSource = prepared_source;
  function promptSource(input, joined) {
    const source = preparedSource(input, joined, input.request_id);
    const journal = session_store.getSession(input.owned_binding.consumer_id);
    const request = journal.requests.find(row => row.request_key === `${input.session_id}:${input.request_id}`);
    const p = source.preparation;
    const expected = digestValue({session_id: input.session_id, request_id: input.request_id,
      content_digest: p.content_digest, route_receipt_digest: p.route_receipt_digest,
      context_result_digest: p.context_result_digest, context_envelope_digest: p.context_envelope_digest,
      model_context_digest: p.model_context_digest, binding_id: source.binding_id});
    if (!request || request.method !== 'dsh/web-prompt' || request.thread_ref !== joined.identity.thread_ref
      || request.binding_digest !== expected
      || !journal.host_observations.some(row => row.kind === 'dsh-are-preparation-observed'
        && row.request_key_digest === digestValue(request.request_key) && row.request_digest === expected
        && row.model_context_digest === p.model_context_digest && row.context_result_digest === p.context_result_digest)) {
      throw new Error('dsh-learning.dispatch-unverified');
    }
    return {source, request, journal};
  }
  function modelSource(input, joined, frontier = null, required = true) {
    const origin = promptSource(input, joined);
    const key = digestValue(origin.request.request_key);
    const entries = origin.journal.host_observations.filter(row => row.kind === 'dsh-model-entry-intent'
      && row.thread_ref === joined.identity.thread_ref && row.binding_id_digest === digestValue(origin.source.binding_id)
      && /^[a-f0-9]{64}$/.test(row.model_messages_digest ?? '')
      && row.request_key_digests?.some((value, index) => value === key && row.request_digests[index] === origin.request.binding_digest)
      && (!frontier || row.turn_ref === frontier.turn_ref && row.native_event_seq >= frontier.from
        && row.native_event_seq < frontier.to));
    const entry = entries.at(-1);
    if (!entry) {
      if (required) throw new Error('dsh-learning.model-entry-unverified');
      return {...origin, origin_request: origin.request, entry: null};
    }
    const index = entry.request_key_digests.indexOf(key);
    const selected = entry.preparation_bindings?.[index];
    const appliedEdit = origin.journal.host_observations.filter(row => row.kind === 'dsh-queue-edit-observed'
      && row.thread_ref === joined.identity.thread_ref && row.target_request_key_digest === key
      && row.target_request_digest === origin.request.binding_digest && row.native_event_seq <= entry.native_event_seq)
      .sort((left, right) => left.native_event_seq - right.native_event_seq).at(-1);
    if (!selected || selected.request_key_digest !== (appliedEdit?.request_key_digest ?? key)
      || selected.request_digest !== (appliedEdit?.request_digest ?? origin.request.binding_digest)) {
      throw new Error('dsh-learning.model-entry-preparation-unverified');
    }
    if (!appliedEdit) return {...origin, origin_request: origin.request, entry};
    const edit = origin.journal.requests.find(row => digestValue(row.request_key) === selected.request_key_digest);
    if (!edit || edit.method !== 'dsh/web-queue-edit' || edit.thread_ref !== joined.identity.thread_ref
      || edit.target_request_key !== origin.request.request_key || edit.target_request_digest !== origin.request.binding_digest
      || edit.binding_digest !== selected.request_digest || digestValue(edit.item_id) !== appliedEdit.item_id_digest) {
      throw new Error('dsh-learning.edited-preparation-unverified');
    }
    // The native message retains the origin RPC ID; the private edit key is
    // the distinct, immutable preparation/learning episode identity.
    const source = preparedSource(input, joined, edit.request_key);
    const p = source.preparation;
    const expected = digestValue({binding_id: source.binding_id,
      target_request_key: origin.request.request_key, target_request_digest: origin.request.binding_digest,
      item_id_digest: digestValue(edit.item_id), request_key: edit.request_key,
      content_digest: p.content_digest, route_receipt_digest: p.route_receipt_digest,
      context_result_digest: p.context_result_digest, context_envelope_digest: p.context_envelope_digest,
      model_context_digest: p.model_context_digest});
    if (source.binding_id !== origin.source.binding_id || expected !== edit.binding_digest
      || p.content_digest !== edit.content_digest || p.content_digest !== appliedEdit.content_digest
      || !origin.journal.host_observations.some(row => row.kind === 'dsh-are-preparation-observed'
        && row.thread_ref === joined.identity.thread_ref && row.request_key_digest === selected.request_key_digest
        && row.request_digest === expected && row.model_context_digest === p.model_context_digest
        && row.context_result_digest === p.context_result_digest)) {
      throw new Error('dsh-learning.edited-preparation-unverified');
    }
    return {...origin, source, request: edit, origin_request: origin.request, entry};
  }
  return Object.freeze({promptSource, modelSource});
}
