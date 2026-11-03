import {canonicalJson, digestValue, freezeResult} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {createInteractionLearningLifecycle, validInteractionLearningConfiguration}
  from '../../codex-app-server-wrapper/src/interaction-learning-lifecycle.mjs';
import {materializeIntentContract} from '../../request-intent-runtime/index.mjs';
import {createDshCompletionSourceReader, verifyDshCompletionEvidence} from './web-completion-evidence.mjs';
import {validDshIntentRecord} from './web-owned-intent.mjs';

const PREPARED = 'dsh-learning-preparation';
const ATTRIBUTED = 'dsh-learning-terminal-attribution';
const FEEDBACK_SOURCE = 'dsh-learning-feedback-source';
const FEEDBACK_PROJECTED = 'dsh-learning-feedback-projected';
const fail = reason => freezeResult({ok: false, disposition: 'pending', reason_codes: [reason], authority_effect: 'none'});
const requireOk = result => {if (!result?.ok) throw new Error('dsh-learning.owner-write-failed'); return result;};

/** Private gateway-process owner. Uses the objective ledger, not a feedback DB.
 * Scoped reuse requires an explicit review and checked native model entry.
 * Configuration alone is not installed-client or complete-profile qualification.
 */
export function createDshOwnedLearningRuntime({ledger, session_store, read_binding,
  configuration = {enabled: false}, evolution = {}}) {
  if (ledger?.inspect().durability !== 'append-only-file-fsync' || typeof read_binding !== 'function'
    || !validInteractionLearningConfiguration(configuration)
    || configuration.enabled && (configuration.product_ref !== 'ARE'
      || !['off', 'observe', 'apply-scoped'].includes(configuration.policy?.mode ?? 'observe'))) {
    throw new TypeError('dsh-learning.configuration-invalid');
  }
  if (configuration.enabled && ledger.snapshot().some(row => row.event_kind === 'interaction-learning-transition'
    && (row.content.binding.participant_ref !== configuration.participant_ref
      || row.content.binding.product_ref !== configuration.product_ref))) {
    throw new TypeError('dsh-learning.owner-configuration-conflict');
  }
  const life = createInteractionLearningLifecycle({ledger, configuration, input_provider: () => ({}), evolution});
  // Core intentionally restores durable policy over a changed default. This
  // DSH owner has no mode-control endpoint: its enabled launch profile must not
  // silently run another retained mode. Refuse; never rewrite the journal.
  if (configuration.enabled && life.inspect().mode !== (configuration.policy?.mode ?? 'observe')) {
    throw new TypeError('dsh-learning.owner-mode-conflict');
  }
  function join(input, extra = []) {
    if (!input || Object.keys(input).sort().join(',') !== ['owned_binding', 'session_id', ...extra].sort().join(',')
      || !input.owned_binding || Object.keys(input.owned_binding).sort().join(',') !== 'binding_id,consumer_id,generation,writer_ref') {
      throw new Error('dsh-learning.owned-input-required');
    }
    const joined = read_binding({...input.owned_binding, session_id: input.session_id});
    if (configuration.enabled && joined.identity.consumer_ref !== configuration.participant_ref) {
      throw new Error('dsh-learning.participant-unbound');
    }
    return joined;
  }
  function retained(row) {
    return ledger.checkpoints().some(cp => cp.subject_digest === digestValue(row.content)
      && ledger.getEpoch(cp.epoch_digest)?.event_digests.includes(row.event_digest));
  }
  function store(kind, key, content) {
    const prior = ledger.snapshot().find(row => row.event_kind === kind && row.idempotency_key === key);
    if (prior) {
      if (digestValue(prior.content) !== digestValue(content) || !retained(prior)) {
        throw new Error('dsh-learning.retained-source-conflict');
      }
      return prior;
    }
    const appended = requireOk(ledger.append({event_kind: kind, idempotency_key: key,
      content, provenance_refs: [key]}));
    const epoch = requireOk(ledger.seal({event_digests: [appended.event.event_digest],
      consumer_ref: configuration.participant_ref, request_ref: key}));
    requireOk(ledger.checkpoint({checkpoint_kind: 'manual', epoch: epoch.value, subject_digest: digestValue(content)}));
    return appended.event;
  }
  function feedbackSources(thread_ref) {
    return ledger.snapshot().filter(row => row.event_kind === FEEDBACK_SOURCE
      && row.content.participant_ref === configuration.participant_ref && row.content.thread_ref === thread_ref);
  }
  function feedbackProjectionComplete(joined, input) {
    const sources = feedbackSources(joined.identity.thread_ref);
    if (sources.some(row => !retained(row))) return false;
    const commits = session_store.getSession(input.owned_binding.consumer_id).host_observations.filter(row =>
      row.kind === 'dsh-message-feedback-committed' && row.thread_ref === joined.identity.thread_ref
      && row.binding_id_digest === digestValue(input.owned_binding.binding_id)
      && row.generation === input.owned_binding.generation);
    // A native commit alone is not a completed ARE projection. In particular,
    // a crash before retirement must not leave the previous counts actionable.
    if (commits.some(commit => !sources.some(row => row.content.native_event_seq === commit.native_event_seq
      && row.content.native_event_digest === commit.event_digest))) return false;
    const heads = new Map();
    for (const row of sources) {
      const key = row.content.message_id_digest;
      if (!heads.has(key) || row.content.native_event_seq > heads.get(key).content.native_event_seq) heads.set(key, row);
    }
    const projected = ledger.snapshot().filter(row => row.event_kind === FEEDBACK_PROJECTED);
    return [...heads.values()].every(head => projected.some(row =>
      row.content.source_event_digest === head.event_digest && retained(row)));
  }
  function preparedSource(input, joined, requestId) {
    const sources = ledger.snapshot().filter(row => row.event_kind === PREPARED
      && row.content.thread_ref === joined.identity.thread_ref && row.content.request_id === requestId
      && row.content.session_id === input.session_id
      && row.content.participant_ref === configuration.participant_ref);
    if (sources.length !== 1 || !retained(sources[0])) throw new Error('dsh-learning.preparation-unverified');
    return sources[0].content;
  }
  const {promptSource, modelSource} = createDshCompletionSourceReader({session_store, prepared_source: preparedSource});
  function revokeSourceReuse(source, replacement) {
    const request_ref = `learning:${canonicalJson([source.thread_ref, `feedback-only:${source.feedback_id}`])}`;
    const state = life.inspect({detail: true});
    for (const lesson of Object.values(state.lessons)) {
      if (lesson.preference.grounding.source.request_ref !== request_ref || state.disabled.includes(lesson.lesson_id)) continue;
      requireOk(life.control({action: 'disable-reuse', lesson_id: lesson.lesson_id,
        control_id: `dsh-native-retraction:${digestValue([replacement, lesson.lesson_id, lesson.record_digest])}`}));
    }
  }
  function recordDispatch(input, modelEntry = false) {
    const joined = join(input, ['request_id']);
    if (!configuration.enabled) return {ok: true, disposition: 'disabled'};
    // Admission retries after native entry resolve the same immutable edit
    // episode; before entry the optional join still selects the origin.
    const {source, request} = modelSource(input, joined, null, modelEntry);
    const applying = life.inspect().mode === 'apply-scoped';
    const prior = life.inspect({detail: true}).turns[source.request_ref];
    if (prior) {
      if (prior.dispatch_digest !== request.binding_digest || prior.request_digest !== digestValue(source.request_text)) {
        throw new Error('dsh-learning.dispatch-conflict');
      }
      return {ok: true, disposition: 'replayed'};
    }
    if (applying && !modelEntry) return {ok: true, disposition: 'awaiting-model-entry'};
    if (source.binding_id !== input.owned_binding.binding_id) throw new Error('dsh-learning.dispatch-generation-changed');
    const prepared = requireOk(life.prepare({id: source.request_id, params: {
      threadId: joined.identity.thread_ref, input: [{type: 'text', text: source.request_text}]}}, {allow_feedback: false}));
    if (applying && !source.learning_view) throw new Error('dsh-learning.prepared-projection-missing');
    return requireOk(life.dispatch(prepared, request.binding_digest, source.preparation.model_context_digest,
      source.intent_contract, applying ? {projection_view: source.learning_view} : {}));
  }
  return Object.freeze({
    prepareProjection(input, joined) {
      if (!configuration.enabled || life.inspect().mode !== 'apply-scoped') return null;
      const current = join({session_id: input.session_id, owned_binding: input.owned_binding});
      if (current.identity.thread_ref !== joined.objective_request.thread_ref
        || current.identity.consumer_ref !== joined.objective_request.consumer_ref) throw new Error('dsh-learning.participant-unbound');
      if (!feedbackProjectionComplete(current, input)) throw new Error('dsh-learning.feedback-source-unreconciled');
      const prepared = requireOk(life.prepare({id: input.request_id, params: {
        threadId: current.identity.thread_ref, input: [{type: 'text', text: joined.objective_request.request}]}},
      {allow_feedback: false}));
      return prepared.view;
    },
    capturePreparation(input, joined, preparation, objective, learning_view = null, intent_view = null) {
      if (!configuration.enabled) return;
      if (joined.objective_request.consumer_ref !== configuration.participant_ref) throw new Error('dsh-learning.participant-unbound');
      const thread_ref = joined.objective_request.thread_ref;
      const request_ref = `learning:${canonicalJson([thread_ref, input.request_id])}`;
      const request_text = joined.objective_request.request;
      if (intent_view !== null && (!validDshIntentRecord(intent_view.record)
        || intent_view.record.record_digest !== preparation.objective_binding.intent_record_digest
        || intent_view.record.request_ref !== joined.objective_request.request_ref
        || intent_view.record.context_envelope_digest !== preparation.context_envelope_digest
        || !ledger.snapshot().some(row => row.event_kind === 'dsh-owned-intent-recorded'
          && row.event_digest === intent_view.event_digest && digestValue(row.content) === digestValue(intent_view.record)))) {
        throw new Error('dsh-learning.prepared-intent-unverified');
      }
      const contract = intent_view?.record.intent_contract ?? materializeIntentContract({request_ref, request_digest: digestValue(request_text),
        objective, target: 'response', disposition: 'act', route_candidate: preparation.route_id,
        context_envelope_digest: preparation.context_envelope_digest,
        source_refs: [`objective-resolution:${preparation.objective_binding.resolution_digest}`,
          `dsh-preflight:${preparation.objective_binding.preflight_event_digest}`]});
      store(PREPARED, `dsh-learning-prepared:${digestValue(request_ref)}`, {
        participant_ref: configuration.participant_ref, thread_ref, session_id: input.session_id,
        request_id: input.request_id, request_ref, request_text, binding_id: input.owned_binding.binding_id,
        preparation: Object.fromEntries(['content_digest', 'route_receipt_digest', 'context_result_digest',
          'context_envelope_digest', 'model_context_digest'].map(key => [key, preparation[key]])), intent_contract: contract,
        ...(learning_view !== null ? {learning_view} : {})});
    },
    recordDispatch,
    recordModelEntry: input => recordDispatch(input, true),
    reviewFeedback(input) {
      const joined = join(input, ['review']);
      if (!configuration.enabled) return fail('dsh-learning.disabled');
      const review = input.review;
      const keys = ['native_event_digest', 'text', 'episode_ref', 'quote', 'instruction', 'retention_scope'];
      const revision = review && (Object.hasOwn(review, 'revises_lesson_id') || Object.hasOwn(review, 'expected_lesson_digest'));
      if (revision) keys.push('revises_lesson_id', 'expected_lesson_digest');
      if (!review || Object.keys(review).sort().join(',') !== keys.sort().join(',')
        || review.retention_scope !== 'current-interaction' || typeof review.text !== 'string'
        || typeof review.native_event_digest !== 'string' || !/^[a-f0-9]{64}$/.test(review.native_event_digest)) {
        throw new Error('dsh-learning.review-input-invalid');
      }
      if (!feedbackProjectionComplete(joined, input)) throw new Error('dsh-learning.feedback-source-unreconciled');
      const sources = feedbackSources(joined.identity.thread_ref);
      const source = sources.find(row => row.content.native_event_digest === review.native_event_digest);
      if (!source || !retained(source) || source.content.operation !== 'put'
        || source.content.text_digest !== digestValue(review.text)
        || sources.some(row => row.content.message_id_digest === source.content.message_id_digest
          && row.content.native_event_seq > source.content.native_event_seq)) throw new Error('dsh-learning.review-source-not-current');
      if (!ledger.snapshot().some(row => row.event_kind === ATTRIBUTED && retained(row)
        && row.content.participant_ref === configuration.participant_ref && row.content.thread_ref === joined.identity.thread_ref
        && row.content.request_ref === review.episode_ref
        && row.content.answer_message_id_digest === source.content.message_id_digest)) throw new Error('dsh-learning.review-episode-unbound');
      return life.applyPendingFeedback({thread_id: joined.identity.thread_ref, feedback_id: source.content.feedback_id,
        text: review.text, episode_ref: review.episode_ref, quote: review.quote, instruction: review.instruction,
        ...(revision ? {revises_lesson_id: review.revises_lesson_id, expected_lesson_digest: review.expected_lesson_digest} : {})});
    },
    completeTurn(input) {
      const joined = join(input, ['request_id', 'events']);
      if (!configuration.enabled) return {ok: true, disposition: 'disabled'};
      const origin = promptSource(input, joined);
      if (!Array.isArray(input.events) || input.events.length < 2 || input.events.length > 8193
        || Buffer.byteLength(JSON.stringify(input.events)) > 512 * 1024) return fail('dsh-learning.native-range-invalid');
      const terminal = input.events.at(-1);
      const nativeTurn = terminal.data?.turn;
      let selected;
      try { selected = modelSource(input, joined, {turn_ref: digestValue({session_id: input.session_id, turn: nativeTurn}),
        from: input.events[0]?.seq, to: terminal.seq}, false); }
      catch (error) { return fail(error.message); }
      const {source} = selected;
      const checked = verifyDshCompletionEvidence({input, identity: joined.identity, origin, selected});
      if (!checked.ok) return checked;
      const evidence = checked.evidence;
      const turn = life.inspect({detail: true}).turns[source.request_ref];
      if (!turn) return fail('dsh-learning.native-dispatch-missing');
      requireOk(life.bind(source.request_id, joined.identity.thread_ref, evidence.completion.turn_id));
      requireOk(life.completeObservedTurn(evidence.completion));
      if (evidence.completion.output !== null && evidence.completion.output.trim()) store(ATTRIBUTED,
        `dsh-learning-attributed:${digestValue(source.request_ref)}`, {
          participant_ref: configuration.participant_ref, thread_ref: joined.identity.thread_ref,
          request_ref: source.request_ref, answer_message_id_digest: evidence.answer_message_id_digest,
          answer_event_digest: evidence.answer_event_digest, terminal_observation_digest: evidence.terminal_observation_digest,
          completion_digest: digestValue(evidence.completion)});
      return {ok: true, disposition: 'observed'};
    },
    ingestFeedback(input) {
      const joined = join(input, ['event']);
      if (!configuration.enabled) return {ok: true, disposition: 'disabled'};
      const event = input.event;
      if (!event || event.data?.sessionId !== input.session_id
        || !['feedback/message-put', 'feedback/message-delete'].includes(event.type)
        || !Number.isSafeInteger(event.seq) || event.seq < 0) throw new Error('dsh-learning.feedback-event-invalid');
      const observations = session_store.getSession(input.owned_binding.consumer_id).host_observations;
      const matches = kind => observations.some(row => row.kind === kind && row.thread_ref === joined.identity.thread_ref
        && row.binding_id_digest === digestValue(input.owned_binding.binding_id)
        && row.generation === input.owned_binding.generation && row.native_event_seq === event.seq
        && row.event_digest === digestValue(event));
      if (!matches('dsh-message-feedback-admitted') || !matches('dsh-message-feedback-committed')) {
        throw new Error('dsh-learning.feedback-commit-unverified');
      }
      const item = event.data.item;
      const deleted = event.type === 'feedback/message-delete';
      const messageId = deleted ? event.data.messageId : item?.messageId;
      if (typeof messageId !== 'string' || !messageId.trim() || Buffer.byteLength(messageId) > 4096
        || !deleted && (!['positive', 'negative'].includes(item?.rating)
          || typeof item.version !== 'string' || !item.version.trim()
          || item.note !== undefined && (typeof item.note !== 'string' || !item.note.trim()
            || Buffer.byteLength(item.note) > 4096))) {
        throw new Error('dsh-learning.feedback-item-invalid');
      }
      const native_event_digest = digestValue(event);
      const message_id_digest = digestValue(messageId);
      const priorSources = feedbackSources(joined.identity.thread_ref).filter(row => row.content.message_id_digest === message_id_digest);
      if (priorSources.some(row => !retained(row))) throw new Error('dsh-learning.retained-source-conflict');
      if (priorSources.some(row => row.content.native_event_seq === event.seq
        && row.content.native_event_digest !== native_event_digest)) throw new Error('dsh-learning.feedback-sequence-conflict');
      const source = store(FEEDBACK_SOURCE, `dsh-feedback-source:${native_event_digest}`, {
        participant_ref: configuration.participant_ref, thread_ref: joined.identity.thread_ref,
        message_id_digest, native_event_seq: event.seq, native_event_digest,
        operation: deleted ? 'delete' : 'put', version_digest: deleted ? null : digestValue(item.version),
        text_digest: deleted || item.note === undefined ? null : digestValue(item.note),
        feedback_id: `dsh-native:${native_event_digest}`, authority_effect: 'none'});
      const newer = priorSources.filter(row => row.content.native_event_seq > event.seq)
        .sort((a, b) => b.content.native_event_seq - a.content.native_event_seq)[0];
      if (newer) {
        revokeSourceReuse(source.content, newer.content.native_event_digest);
        const pending = life.listPendingFeedback({thread_id: joined.identity.thread_ref});
        if (!pending.ok) return pending;
        const unresolved = pending.items.find(row => row.feedback_id === source.content.feedback_id);
        if (unresolved) requireOk(life.retirePendingFeedback({thread_id: joined.identity.thread_ref,
          feedback_id: unresolved.feedback_id, text_digest: source.content.text_digest,
          source_digest: newer.content.native_event_digest,
          disposition: newer.content.operation === 'delete' ? 'retracted' : 'superseded'}));
        return freezeResult({ok: true, disposition: 'superseded', lessons_erased: false, authority_effect: 'none'});
      }
      const pending = life.listPendingFeedback({thread_id: joined.identity.thread_ref});
      if (!pending.ok) return pending;
      for (const older of priorSources.filter(row => row.content.native_event_seq < event.seq)) {
        revokeSourceReuse(older.content, native_event_digest);
        const unresolved = pending.items.find(row => row.feedback_id === older.content.feedback_id);
        if (!unresolved) continue;
        requireOk(life.retirePendingFeedback({thread_id: joined.identity.thread_ref,
          feedback_id: unresolved.feedback_id, text_digest: older.content.text_digest,
          source_digest: native_event_digest, disposition: deleted ? 'retracted' : 'superseded'}));
      }
      const finish = result => {
        if (!result.ok) return result;
        store(FEEDBACK_PROJECTED, `dsh-feedback-projected:${native_event_digest}`, {
          source_event_digest: source.event_digest, native_event_digest, authority_effect: 'none'});
        return freezeResult({...result, authority_effect: 'none'});
      };
      if (deleted) return finish({ok: true, disposition: 'rating-retracted', lessons_erased: false});
      if (item.note === undefined) return finish({ok: true, disposition: 'rating-only'});
      if (life.inspect().mode === 'off') return finish({ok: true, disposition: 'learning-off'});
      const targets = ledger.snapshot().filter(row => row.event_kind === ATTRIBUTED
        && row.content.participant_ref === configuration.participant_ref
        && row.content.thread_ref === joined.identity.thread_ref
        && row.content.answer_message_id_digest === message_id_digest && retained(row));
      // Exact native message attribution or null: never a "latest answer" guess.
      const result = life.submitFeedback({thread_id: joined.identity.thread_ref,
        feedback_id: source.content.feedback_id, text: item.note}, {
        candidate_episode_ref: targets.length === 1 ? targets[0].content.request_ref : null});
      return finish({ok: result.ok, disposition: result.disposition ?? 'pending',
        ...(result.reason_codes ? {reason_codes: result.reason_codes} : {}), authority_effect: 'none'});
    },
    // The private process explicitly reconciles after owner/profile validation
    // and inbox acquisition. Reads never open a sink or repair a projection.
    reconcileEvolutionFeedback: life.reconcileEvolutionFeedback,
    readEvolutionFeedback(input) {
      join(input);
      return freezeResult(life.inspect().evolution_feedback ?? {status: 'disabled',
        projected_count: 0, reason_codes: [], authority_effect: 'none'});
    },
    readFeedback(input) {
      const joined = join(input);
      const summary = life.observeFeedback({thread_id: joined.identity.thread_ref});
      if (configuration.enabled) {
        if (feedbackProjectionComplete(joined, input)) return summary;
        const {observation_digest, ...material} = summary;
        for (const key of ['mode', 'durability', 'state_digest', 'checkpoint_digest',
          'pending_feedback_count', 'retained_lesson_count', 'disabled_lesson_count',
          'dispatched_application_count', 'evaluated_application_count']) material[key] = null;
        material.status = 'unavailable';
        if (material.evolution_projection?.status !== 'disabled') {
          material.evolution_projection = {...material.evolution_projection, status: 'unavailable', projected_count: null,
            reason_codes: ['learning.feedback-evolution-observation-unavailable']};
        }
        return freezeResult({...material, observation_digest: digestValue(material)});
      }
      // Disabled is still an observation of this authenticated native owner,
      // not the shared lifecycle's unconfigured placeholder participant.
      const {observation_digest, ...material} = summary;
      material.binding_ref = digestValue({participant_ref: joined.identity.consumer_ref,
        product_ref: 'ARE', interaction_ref: joined.identity.thread_ref});
      return freezeResult({...material, observation_digest: digestValue(material)});
    },
  });
}
