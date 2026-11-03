import {canonicalJson, deepFreeze, digestValue, freezeResult, isRecord} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {composeSemanticLifecycle, loadSemanticInputCapsule, selectSemanticDomain} from '../../semantic-input-runtime/index.mjs';
import {verifyFrozenContextEnvelope, verifyRecordDigest} from '../../semantic-judgment-evaluator/index.mjs';
import {createInMemoryRuntimeJournal, verifyRuntimeJournalCut} from '../../runtime-journal/index.mjs';
import {createDshCompletionSourceReader, verifyDshCompletionEvidence} from './web-completion-evidence.mjs';
import {emptyDshSemanticObservation, validDshSemanticObservation} from '../../codex-app-server-wrapper/src/dsh-semantic-observation.mjs';

const PREPARED = 'dsh-semantic-preparation', ATTEMPT = 'dsh-semantic-attempt', COMPLETED = 'dsh-semantic-completion';
const kinds = new Set([PREPARED, ATTEMPT, COMPLETED]);
const pending = reason => freezeResult({ok: false, disposition: 'pending', reason_codes: [reason], evaluator_calls: 0, authority_effect: 'none'});
const keys = (v, names) => isRecord(v) && Object.keys(v).sort().join(',') === names.sort().join(',');
const validDigest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const same = (a, b) => digestValue(a) === digestValue(b);
const block = reason => freezeResult({ok: false, disposition: 'block', reason_codes: [reason], evaluator_calls: 0, authority_effect: 'none'});

/** Explicit trusted composition, also consumed by the opt-in private process.
 * Default off. Open Questions: wrapper/docs/DSH-SEMANTIC-OBSERVATION-2026-10-10.md.
 */
export function createDshOwnedSemanticRuntime({ledger, session_store, read_binding, providers,
  configuration = {enabled: false}, capsule = null}) {
  configuration = deepFreeze(structuredClone(configuration));
  const enabled = configuration?.enabled === true;
  if (ledger?.inspect().durability !== 'append-only-file-fsync' || typeof read_binding !== 'function'
    || !keys(configuration, enabled ? ['enabled', 'trigger', 'provider_timeout_ms'] : ['enabled'])
    || typeof configuration.enabled !== 'boolean' || enabled && (configuration.trigger !== 'turn/end'
      || !Number.isSafeInteger(configuration.provider_timeout_ms) || configuration.provider_timeout_ms < 1
      || configuration.provider_timeout_ms > 30000)) throw new TypeError('dsh-semantic.configuration-invalid');
  const loaded = enabled ? loadSemanticInputCapsule(capsule) : null;
  if (enabled && (!loaded?.ok || !providers || providers.inspect().consumers.some(row =>
    typeof providers.semanticProvider(row.consumer_id) !== 'function')) || !enabled && capsule !== null) {
    throw new TypeError('dsh-semantic.profile-or-provider-invalid');
  }
  const profile = loaded?.value, profileDigest = enabled ? capsule.capsule_digest : null;
  let faulted = false;
  const active = new Set();
  function retained(row) {
    return ledger.checkpoints().some(cp => cp.subject_digest === digestValue(row.content)
      && ledger.getEpoch(cp.epoch_digest)?.consumer_ref === row.content.participant_ref
      && ledger.getEpoch(cp.epoch_digest)?.request_ref === row.idempotency_key
      && ledger.getEpoch(cp.epoch_digest)?.event_digests.includes(row.event_digest));
  }
  function validPreparation(s) {
    if (!keys(s, ['schema_version', 'participant_ref', 'thread_ref', 'scope_ref', 'session_id', 'request_id',
      'request_ref', 'binding_id', 'generation', 'preparation', 'request_context', 'route_decision',
      'context_envelope', 'profile_digest', 'authority_effect', 'record_digest'])
      || s.schema_version !== 'are.dsh-semantic-preparation/v1'
      || ['participant_ref', 'thread_ref', 'scope_ref', 'session_id', 'request_id', 'binding_id'].some(k =>
        typeof s[k] !== 'string' || !s[k].trim()) || !Number.isSafeInteger(s.generation) || s.generation < 1
      || s.request_ref !== `semantic:${canonicalJson([s.thread_ref, s.request_id])}`
      || !keys(s.preparation, ['content_digest', 'route_receipt_digest', 'context_result_digest', 'context_envelope_digest', 'model_context_digest'])
      || Object.values(s.preparation).some(v => !validDigest(v))) return false;
    const e = verifyFrozenContextEnvelope(s.context_envelope);
    const requests = e.ok ? e.value.included_items.filter(item => item.item_kind === 'request') : [];
    return e.ok && e.digest === s.preparation.context_envelope_digest && requests.length === 1
      && ['request_id', 'raw_request', 'objective_kind'].every(k => requests[0].content?.[k] === s.request_context?.[k])
      && typeof providers.semanticProvider(s.participant_ref) === 'function';
  }
  function checkEvaluation(result, source, attempt) {
    if (!isRecord(result) || result.authority_effect !== 'none') return false;
    if (result?.disposition !== 'evaluated') return isRecord(result)
      && result.authority_effect === 'none' && ['block', 'not-applicable'].includes(result.disposition)
      && [0, 1].includes(result.evaluator_calls);
    const receipt = result.reasoning_receipt, m = result.semantic_input_materialization;
    const selection = selectSemanticDomain(source.request_context, source.route_decision, profile);
    return result.ok === true && result.evaluator_calls === 1 && selection.disposition === 'selected'
      && result.binding_id === selection.binding.binding_id && verifyRecordDigest(receipt)
      && digestValue(receipt) === result.reasoning_receipt_exact_bytes_digest
      && receipt.terminal_outcome === result.semantic_outcome?.outcome
      && receipt.context_epoch_id === source.context_envelope.value.context_epoch_id
      && receipt.context_envelope_digest === source.preparation.context_envelope_digest
      && receipt.input_digests?.context_envelope === source.preparation.context_envelope_digest
      && m?.context_epoch_id === receipt.context_epoch_id && m?.context_envelope_digest === receipt.context_envelope_digest
      && result.runtime_journal_source_cut_digest === attempt.runtime_journal_cut.cut_digest;
  }
  function validAttempt(c, source, key) {
    const evidence = c.evidence, cut = c.runtime_journal_cut;
    if (!keys(c, ['schema_version', 'participant_ref', 'source_event_digest', 'evidence', 'runtime_journal_cut',
      'profile_digest', 'authority_effect', 'record_digest']) || c.schema_version !== 'are.dsh-semantic-attempt/v1'
      || c.participant_ref !== source.content.participant_ref || !isRecord(evidence)
      || evidence.schema_version !== 'are.dsh-owned-completion-evidence/v1' || evidence.authority_effect !== 'none'
      || !isRecord(evidence.completion) || evidence.completion.request_ref !== source.content.request_ref
      || evidence.completion.thread_id !== source.content.thread_ref || !validDigest(evidence.completion.turn_id)
      || !['completed', 'noncompleted'].includes(evidence.completion.completion_status)
      || evidence.session_id !== source.content.session_id || evidence.preparation_request_id !== source.content.request_id
      || evidence.binding_id_digest !== digestValue(source.content.binding_id)
      || evidence.context_envelope_digest !== source.content.preparation.context_envelope_digest
      || evidence.model_context_digest !== source.content.preparation.model_context_digest
      || key !== `dsh-semantic-turn:${digestValue([source.content.thread_ref, evidence.completion.turn_id])}`) return false;
    const {evidence_digest, ...material} = evidence;
    if (digestValue(material) !== evidence_digest || !verifyRuntimeJournalCut(cut).ok || cut.journal_id !== key
      || cut.events.length !== 3 || cut.events.some(event => !isRecord(event.content)
        || event.thread_id !== source.content.thread_ref || event.turn_id !== evidence.completion.turn_id
        || event.content.thread_id !== event.thread_id || event.content.turn_id !== event.turn_id)
      || cut.events.map(event => event.event_kind).join(',') !==
        'turn-state-bound,dsh-native-model-entry-observed,turn-completed-observed') return false;
    const [bound, model, terminal] = cut.events.map(event => event.content);
    return bound.context_epoch_id === source.content.context_envelope.value.context_epoch_id
      && bound.context_envelope_digest === source.content.preparation.context_envelope_digest
      && bound.source_event_digest === source.event_digest && model.dispatch_digest === evidence.dispatch_digest
      && (evidence.completion.completion_status !== 'completed' || validDigest(model.model_messages_digest))
      && terminal.method === 'turn/end' && validDigest(terminal.native_terminal_digest)
      && terminal.native_evidence_digest === evidence.evidence_digest;
  }
  function assertReady(thread = null, participant = null) {
    if (faulted) throw new Error('dsh-semantic.ledger-faulted');
    const rows = ledger.snapshot().filter(row => kinds.has(row.event_kind));
    if (rows.length && !enabled) throw new Error('dsh-semantic.retained-configuration-required');
    for (const row of rows) {
      const c = row.content;
      if (!isRecord(c)) throw new Error('dsh-semantic.retained-record-unverified');
      const {record_digest: digest, ...material} = c;
      if (c.authority_effect !== 'none' || c.profile_digest !== profileDigest || digestValue(material) !== digest
        || !retained(row)) throw new Error('dsh-semantic.retained-record-unverified');
      if (row.event_kind === PREPARED && (!validPreparation(c)
        || row.idempotency_key !== `dsh-semantic-prepared:${digestValue([c.thread_ref, c.request_id])}`)) {
        throw new Error('dsh-semantic.retained-preparation-unverified');
      }
      if (row.event_kind === ATTEMPT) {
        const source = rows.find(r => r.event_kind === PREPARED && r.event_digest === c.source_event_digest);
        if (!source || !validAttempt(c, source, row.idempotency_key)) {
          throw new Error('dsh-semantic.retained-attempt-unverified');
        }
        if ((thread === source.content.thread_ref || participant === source.content.participant_ref)
          && !rows.some(r => r.event_kind === COMPLETED
          && r.content.attempt_event_digest === row.event_digest)) throw new Error('dsh-semantic.delivery-unresolved');
      }
      if (row.event_kind === COMPLETED) {
        const attempt = rows.find(r => r.event_kind === ATTEMPT && r.event_digest === c.attempt_event_digest);
        const source = attempt && rows.find(r => r.event_kind === PREPARED && r.event_digest === attempt.content.source_event_digest);
        if (!keys(c, ['schema_version', 'participant_ref', 'attempt_event_digest', 'result', 'profile_digest',
          'authority_effect', 'record_digest']) || c.schema_version !== 'are.dsh-semantic-completion/v1'
          || !source || attempt.content.participant_ref !== c.participant_ref
          || row.idempotency_key !== `dsh-semantic-result:${attempt.event_digest}`
          || !checkEvaluation(c.result, source.content, attempt.content)) throw new Error('dsh-semantic.retained-completion-unverified');
      }
    }
  }
  function write(kind, key, material) {
    const content = freezeResult({...material, record_digest: digestValue(material)});
    if (Buffer.byteLength(JSON.stringify(content)) > 128 * 1024) throw new Error('dsh-semantic.record-budget-exceeded');
    try {
      const row = ledger.append({event_kind: kind, idempotency_key: key, content, provenance_refs: [key]});
      if (!row.ok) throw Error('append');
      const epoch = ledger.seal({event_digests: [row.event.event_digest], consumer_ref: material.participant_ref, request_ref: key});
      if (!epoch.ok || !ledger.checkpoint({checkpoint_kind: 'manual', epoch: epoch.value,
        subject_digest: digestValue(content)}).ok) throw Error('checkpoint');
      return row.event;
    } catch {faulted = true; throw new Error('dsh-semantic.checkpoint-failed');}
  }
  function join(input, extra) {
    if (!keys(input, ['session_id', 'owned_binding', ...extra])
      || !keys(input.owned_binding, ['consumer_id', 'binding_id', 'generation', 'writer_ref'])) {
      throw new Error('dsh-semantic.owned-input-required');
    }
    const joined = read_binding({...input.owned_binding, session_id: input.session_id});
    if (enabled && !providers.semanticProvider(joined.identity.consumer_ref)) throw new Error('dsh-semantic.provider-owner-unbound');
    return joined;
  }
  const sourceReader = createDshCompletionSourceReader({session_store, prepared_source(input, joined, id) {
    const found = ledger.snapshot().filter(row => row.event_kind === PREPARED
      && row.content.participant_ref === joined.identity.consumer_ref && row.content.thread_ref === joined.identity.thread_ref
      && row.content.session_id === input.session_id && row.content.request_id === id);
    if (found.length !== 1 || !retained(found[0]) || !validPreparation(found[0].content)) {
      throw new Error('dsh-semantic.preparation-unverified');
    }
    return found[0].content;
  }});
  assertReady();
  return Object.freeze({
    assertReady,
    readObservation(input) {
      const joined = join(input, []);
      const identity = {thread_ref: joined.identity.thread_ref, binding_id: input.owned_binding.binding_id,
        generation: input.owned_binding.generation};
      const empty = emptyDshSemanticObservation(identity, enabled ? 'not-retained' : 'disabled');
      // Validate every retained semantic record/checkpoint, without invoking a
      // provider or demanding settlement of an already-delivered attempt.
      assertReady();
      if (!enabled) return empty;
      const rows = ledger.snapshot();
      const source = rows.findLast(row => row.event_kind === PREPARED
        && row.content.thread_ref === identity.thread_ref && row.content.binding_id === identity.binding_id
        && row.content.generation === identity.generation && row.content.participant_ref === joined.identity.consumer_ref);
      if (!source) return empty;
      const attempt = rows.findLast(row => row.event_kind === ATTEMPT && row.content.source_event_digest === source.event_digest);
      const done = attempt && rows.findLast(row => row.event_kind === COMPLETED && row.content.attempt_event_digest === attempt.event_digest);
      const latest = done ?? attempt ?? source;
      const checkpoint = ledger.checkpoints().findLast(cp => cp.subject_digest === digestValue(latest.content)
        && ledger.getEpoch(cp.epoch_digest)?.consumer_ref === joined.identity.consumer_ref
        && ledger.getEpoch(cp.epoch_digest)?.request_ref === latest.idempotency_key
        && ledger.getEpoch(cp.epoch_digest)?.event_digests.includes(latest.event_digest));
      const result = freezeResult({...empty, status: done ? 'result-retained' : attempt ? 'attempt-retained' : 'preparation-retained',
        checkpoint_digest: checkpoint?.checkpoint_digest, preparation_event_digest: source.event_digest,
        attempt_event_digest: attempt?.event_digest ?? null, completion_event_digest: done?.event_digest ?? null,
        outcome: done?.content.result.disposition ?? null, evaluator_calls: done?.content.result.evaluator_calls ?? null});
      if (!validDshSemanticObservation(result)) throw new Error('dsh-semantic.observation-unverified');
      return result;
    },
    capturePreparation(input, joined, preparation, preflight) {
      if (!enabled) return;
      assertReady(joined.objective_request.thread_ref, joined.objective_request.consumer_ref);
      const current = join({session_id: input.session_id, owned_binding: input.owned_binding}, []);
      if (current.identity.thread_ref !== joined.objective_request.thread_ref
        || current.identity.consumer_ref !== joined.objective_request.consumer_ref) throw new Error('dsh-semantic.preparation-owner-mismatch');
      const material = {schema_version: 'are.dsh-semantic-preparation/v1', participant_ref: current.identity.consumer_ref,
        thread_ref: current.identity.thread_ref, scope_ref: current.identity.scope_ref, session_id: input.session_id,
        request_id: input.request_id, request_ref: `semantic:${canonicalJson([current.identity.thread_ref, input.request_id])}`,
        binding_id: input.owned_binding.binding_id, generation: input.owned_binding.generation,
        preparation: Object.fromEntries(['content_digest', 'route_receipt_digest', 'context_result_digest',
          'context_envelope_digest', 'model_context_digest'].map(k => [k, preparation[k]])),
        request_context: preflight.request_context, route_decision: preflight.composition.value.route_decision,
        context_envelope: preflight.context_envelope, profile_digest: profileDigest, authority_effect: 'none'};
      if (!validPreparation({...material, record_digest: digestValue(material)})) throw new Error('dsh-semantic.preparation-invalid');
      write(PREPARED, `dsh-semantic-prepared:${digestValue([material.thread_ref, input.request_id])}`, material);
    },
    async completeTurn(original) {
      // Preserve native wire property order: preparation.content_digest binds
      // JSON bytes, whereas canonical freezeResult would reorder those bytes.
      const input = deepFreeze(structuredClone(original)), joined = join(input, ['request_id', 'events']);
      if (!enabled) return freezeResult({ok: true, disposition: 'disabled', evaluator_calls: 0, authority_effect: 'none'});
      assertReady();
      if (!Array.isArray(input.events) || input.events.length < 2 || input.events.length > 8193
        || Buffer.byteLength(JSON.stringify(input.events)) > 512 * 1024) return pending('dsh-semantic.native-range-invalid');
      const terminal = input.events.at(-1), turn = digestValue({session_id: input.session_id, turn: terminal.data?.turn ?? null});
      let selected, origin;
      try {
        origin = sourceReader.promptSource(input, joined);
        selected = sourceReader.modelSource(input, joined, {turn_ref: turn, from: input.events[0].seq, to: terminal.seq}, false);
      } catch (e) {return pending(e.message);}
      const checked = verifyDshCompletionEvidence({input, identity: joined.identity, origin, selected, episode_kind: 'semantic'});
      if (!checked.ok) return checked;
      const sourceRow = ledger.snapshot().find(row => row.event_kind === PREPARED && same(row.content, selected.source));
      if (!sourceRow || selected.source.generation !== input.owned_binding.generation) return pending('dsh-semantic.preparation-generation-mismatch');
      const key = `dsh-semantic-turn:${digestValue([joined.identity.thread_ref, turn])}`;
      const prior = ledger.snapshot().find(row => row.event_kind === ATTEMPT && row.idempotency_key === key);
      if (prior) {
        if (prior.content.source_event_digest !== sourceRow.event_digest || !same(prior.content.evidence, checked.evidence)) {
          return pending('dsh-semantic.completion-conflict');
        }
        const done = ledger.snapshot().find(row => row.event_kind === COMPLETED && row.content.attempt_event_digest === prior.event_digest);
        return done ? freezeResult({ok: done.content.result.ok, disposition: 'replayed', result: done.content.result,
          completion_event_digest: done.event_digest, evaluator_calls: 0, authority_effect: 'none'}) : pending('dsh-semantic.delivery-unresolved');
      }
      // Also cover preparations that were already admitted on another Agent
      // before this participant's first delivered attempt became uncertain.
      // Read/replay of the same attempt remains available above.
      assertReady(joined.identity.thread_ref, joined.identity.consumer_ref);
      if (active.has(key)) return pending('dsh-semantic.completion-in-flight');
      if (checked.evidence.completion.completion_status === 'completed' && (!selected.entry
        || checked.evidence.completion.output === null)) return pending('dsh-semantic.model-completion-unverified');
      active.add(key);
      const source = selected.source, journal = createInMemoryRuntimeJournal({journal_id: key});
      journal.append({event_kind: 'turn-state-bound', thread_id: source.thread_ref, turn_id: turn,
        context_epoch_id: source.context_envelope.value.context_epoch_id, context_envelope_digest: source.preparation.context_envelope_digest,
        source_event_digest: sourceRow.event_digest});
      journal.append({event_kind: 'dsh-native-model-entry-observed', thread_id: source.thread_ref, turn_id: turn,
        model_messages_digest: selected.entry?.model_messages_digest ?? null, dispatch_digest: checked.evidence.dispatch_digest});
      journal.append({event_kind: 'turn-completed-observed', method: 'turn/end', thread_id: source.thread_ref, turn_id: turn,
        native_terminal_digest: digestValue(terminal), native_evidence_digest: checked.evidence.evidence_digest});
      const cut = journal.cut({thread_id: source.thread_ref, turn_id: turn}).value;
      let attempt, controller = new AbortController(), timer;
      try {
        attempt = write(ATTEMPT, key, {schema_version: 'are.dsh-semantic-attempt/v1', participant_ref: joined.identity.consumer_ref,
          source_event_digest: sourceRow.event_digest, evidence: checked.evidence, runtime_journal_cut: cut,
          profile_digest: profileDigest, authority_effect: 'none'});
        const selection = selectSemanticDomain(source.request_context, source.route_decision, profile);
        let result;
        if (!selection.ok) result = {...selection, disposition: 'block', evaluator_calls: 0};
        else if (selection.disposition === 'not-applicable' || checked.evidence.completion.completion_status !== 'completed') {
          result = {ok: true, disposition: 'not-applicable', evaluator_calls: 0, authority_effect: 'none'};
        } else {
          const turnState = freezeResult({schema_version: 'are.dsh-semantic-turn-state/v1', thread_id: source.thread_ref, turn_id: turn,
            request_context: source.request_context, route_decision: source.route_decision, context_envelope: source.context_envelope,
            context_epoch_id: source.context_envelope.value.context_epoch_id, context_envelope_digest: source.preparation.context_envelope_digest,
            native_completion: checked.evidence.completion});
          let supplied;
          try {
            const deadline = new Promise((_, reject) => {timer = setTimeout(() => {
              controller.abort(); reject(new Error('dsh-semantic.provider-deadline'));}, configuration.provider_timeout_ms);});
            supplied = await Promise.race([Promise.resolve().then(() => providers.semanticProvider(source.participant_ref)({
              completion_message: terminal, turn_state: turnState}, {signal: controller.signal})), deadline]);
          } catch (e) {
            // Local cancellation/deadline and an unconfirmed delivered endpoint
            // request do not prove peer quiescence. The sealed attempt remains
            // unresolved: no completion record, evaluator call or automatic
            // redelivery. This barrier survives a fresh owner/endpoint process.
            if (e?.message === 'dsh-semantic.provider-deadline'
              || e?.code === 'gateway.provider-delivery-unconfirmed') return pending('dsh-semantic.delivery-unresolved');
            result = block('dsh-semantic.input-provider-failed');
          }
          const current = join(input, ['request_id', 'events']);
          if (!same(current.binding_evidence, joined.binding_evidence)
            || !same(sourceReader.modelSource(input, current, {turn_ref: turn, from: input.events[0].seq, to: terminal.seq}, false).source, source)) {
            return pending('dsh-semantic.owner-or-source-changed');
          }
          if (!result) {
            const allowed = ['owner_ref', 'as_of', 'created_at', 'mode', 'observation_candidates', 'observation_sources',
              'challenge_state', 'previous_materialization', 'current_sources'];
            if (!isRecord(supplied) || Object.keys(supplied).some(k => !allowed.includes(k))
              || supplied.owner_ref !== undefined && supplied.owner_ref !== selection.binding.owner_ref) {
              result = block('dsh-semantic.input-provider-result-invalid');
            } else {
              result = composeSemanticLifecycle({...supplied, request_context: {...source.request_context, owner_ref: selection.binding.owner_ref},
                route_decision: source.route_decision, context_envelope: source.context_envelope, profile, runtime_journal_cut: cut});
              if (!result.ok) result = {...result, disposition: 'block', evaluator_calls: result.evaluator_calls ?? 0};
            }
          }
        }
        if (!checkEvaluation(result, source, attempt.content)) return freezeResult({
          ...pending('dsh-semantic.receipt-binding-invalid'), evaluator_calls: result?.evaluator_calls ?? 0});
        const done = write(COMPLETED, `dsh-semantic-result:${attempt.event_digest}`, {
          schema_version: 'are.dsh-semantic-completion/v1', participant_ref: joined.identity.consumer_ref,
          attempt_event_digest: attempt.event_digest, result, profile_digest: profileDigest, authority_effect: 'none'});
        return freezeResult({ok: result.ok, disposition: result.disposition, result,
          completion_event_digest: done.event_digest, evaluator_calls: result.evaluator_calls, authority_effect: 'none'});
      } finally {clearTimeout(timer); controller.abort(); active.delete(key);}
    },
  });
}
