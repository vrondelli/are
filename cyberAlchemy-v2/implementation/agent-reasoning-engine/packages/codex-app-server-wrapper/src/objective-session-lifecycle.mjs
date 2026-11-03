import {materializeObjectiveState, materializeRequirementSnapshot, resolveObjectiveTransition, verifyObjectiveState, digestIntentMaterial} from "../../request-intent-runtime/index.mjs";
import {createModulePort} from "../../module-port/index.mjs";
import {createSemanticTextFacade, semanticTextOutputValidators} from "../../module-port/semantic-text.mjs";
import {canonicalJson, digestValue, freezeResult, isRecord, nonEmptyString} from "./canonical.mjs";
import {selectObjectiveMeanings} from "./objective-meanings.mjs";
import {prepareObjectiveRequirements, verifyRequirementContinuityReplay,
  getRequirementContinuitySnapshots, verifyRequirementContinuity,
  materializePlanRequirementMigration, normalizePlanMigrationAccounting,
  verifyPlanRequirementMigrationReplay} from "./objective-requirements.mjs";
import {appendReasoningPlanContext, getLatestReasoningPlanContext,
  materializeReasoningPlanContext, verifyReasoningPlanContext} from "../../reasoning-state-runtime/index.mjs";

const EVENT = "objective-transition-resolved";
const MIGRATION = "plan-requirements-migrated";
const closed = (value, keys) => isRecord(value) && Object.keys(value).sort().join(',') === [...keys].sort().join(',');
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const migrationKey = (key, planDigest) => digestValue([key, planDigest]);
const migrationRequestDigest = (input, planDigest) => digestValue({consumer_ref: input.consumer_ref,
  scope_ref: input.scope_ref, thread_ref: input.thread_ref, previous_continuity_digest: input.previous_continuity_digest,
  plan_context_digest: planDigest, source_ref: input.source_ref,
  accounting: normalizePlanMigrationAccounting(input.accounting).rows});
function migrationCheckpoint(ledger, event, planEvent) {
  const epochs = ledger.epochs().filter(epoch => epoch.consumer_ref === event.content.consumer_ref
    && epoch.request_ref === `host-plan-migration:${event.content.migration.plan_context_digest}`
    && epoch.event_digests.length === 2 && epoch.event_digests.includes(event.event_digest)
    && epoch.event_digests.includes(planEvent.event_digest));
  return ledger.checkpoints().find(checkpoint => checkpoint.checkpoint_kind === 'manual'
    && checkpoint.subject_digest === event.content.migration.migration_digest
    && checkpoint.head_event_digest === event.event_digest
    && epochs.some(epoch => epoch.epoch_digest === checkpoint.epoch_digest)) ?? null;
}
const keyFor = (consumer, scope) => canonicalJson([consumer, scope]);
const requestKey = (consumer, scope, request) => digestValue([consumer, scope, request]);
function objectiveCheckpoint(ledger, event) {
  if (!event || typeof ledger.epochs !== 'function' || typeof ledger.checkpoints !== 'function') return null;
  const resolution = event.content?.resolution;
  const epochs = ledger.epochs().filter(epoch => epoch.event_digests.length === 1
    && epoch.event_digests[0] === event.event_digest && epoch.consumer_ref === event.content.consumer_ref
    && epoch.request_ref === resolution?.request_ref);
  return ledger.checkpoints().find(checkpoint => checkpoint.checkpoint_kind === 'manual'
    && checkpoint.subject_digest === resolution?.resolution_digest && checkpoint.head_event_digest === event.event_digest
    && epochs.some(epoch => epoch.epoch_digest === checkpoint.epoch_digest)) ?? null;
}
const continuationFields = ['schema_version', 'input_digest', 'semantic_binding_digest', 'handoff_digest',
  'objective_id', 'previous_state_digest', 'previous_requirement_continuity_digest', 'request_digest', 'authority_effect', 'admission_digest'];
function validContinuationAdmission(admission, resolution, previous, previousContinuity) {
  if (!closed(admission, continuationFields) || admission.schema_version !== 'are.objective-continuation-admission/v1'
    || admission.authority_effect !== 'none' || !nonEmptyString(admission.objective_id)
    || !continuationFields.filter(key => key.endsWith('_digest')).every(key => hex(admission[key]))) return false;
  const {admission_digest, ...material} = admission;
  const snapshot = previousContinuity && getRequirementContinuitySnapshots(previousContinuity)
    .find(item => item.objective_id === previous.active_objective?.objective_id);
  return digestValue(material) === admission_digest && admission.previous_state_digest === previous.state_digest
    && admission.previous_requirement_continuity_digest === previousContinuity?.continuity_digest
    && admission.objective_id === previous.active_objective?.objective_id
    && resolution.transition === 'continue' && resolution.next_state.active_objective?.objective_id === admission.objective_id
    && canonicalJson(resolution.previous_objective) === canonicalJson(previous.active_objective)
    && canonicalJson(resolution.next_state.active_objective) === canonicalJson(previous.active_objective)
    && canonicalJson(resolution.next_state.suspended_objectives) === canonicalJson(previous.suspended_objectives)
    && admission.request_digest === resolution.request_digest && snapshot !== undefined
    && resolution.provider_calls === 0 && resolution.classification_basis === 'caller-supplied-candidate'
    && resolution.requirement_change?.snapshot_digest === snapshot.snapshot_digest
    && canonicalJson(resolution.requirement_change.retained) === canonicalJson(snapshot.requirements)
    && canonicalJson(resolution.requirement_change.added) === '[]'
    && canonicalJson(resolution.requirement_change.removed) === '[]';
}

// Normalized references must come from the owning Host, not raw browser metadata.
function normalizeOwnedObjectiveRequest(input) {
  if (!isRecord(input) || Object.keys(input).sort().join(",") !== "consumer_ref,request,request_ref,scope_ref,thread_ref"
    || !["consumer_ref", "scope_ref", "thread_ref", "request_ref"].every(key => nonEmptyString(input[key]))
    || typeof input.request !== "string" || Buffer.byteLength(input.request) > 256 * 1024) {
    return {ok: false, reason_codes: ["objective.owned-request-invalid"]};
  }
  return {ok: true, value: input};
}

// Interpretation history only: an objective is not a completion or permission.
export function createOwnedObjectiveLifecycle({ledger, configuration = {}, provider, requirement_seed_provider, module_port, normalize_request = normalizeOwnedObjectiveRequest}) {
  if (typeof normalize_request !== "function") throw new TypeError("objective.normalizer-invalid");
  const states = new Map(), requests = new Map(), requirements = new Map(), interpretationHeads = new Map();
  const threads = new Map(), migrations = new Map(), planHeads = new Map(), plans = new Map();
  const preparationsInFlight = new Set();
  const continuationTickets = new WeakMap();
  const semanticText = createSemanticTextFacade(module_port ?? createModulePort({output_validators: semanticTextOutputValidators}), {consumer_id: "request-intent-runtime"});
  let fault = false;
  for (const event of ledger.snapshot()) {
    if (event.event_kind === 'plan-context-recorded') {
      const plan = event.content;
      if (!verifyReasoningPlanContext(plan).ok
        || plan.previous_plan_context_digest !== (planHeads.get(plan.thread_ref)?.content.plan_context_digest ?? null)) {
        throw new TypeError('Recovered objective plan chain diverges');
      }
      planHeads.set(plan.thread_ref, event);
      plans.set(plan.plan_context_digest, event);
      continue;
    }
    if (event.event_kind === MIGRATION) {
      const content = event.content;
      if (!closed(content, ['consumer_ref', 'scope_ref', 'thread_ref', 'plan_event_digest', 'request_digest', 'migration'])) {
        throw new TypeError('Invalid recovered plan requirement migration');
      }
      const key = keyFor(content.consumer_ref, content.scope_ref), planEvent = planHeads.get(content.thread_ref);
      const migration = content.migration, priorPlan = plans.get(planEvent?.content.previous_plan_context_digest);
      const priorContinuity = requirements.get(key), state = states.get(key);
      if (threads.get(key) !== content.thread_ref || !state || !priorContinuity || !priorPlan
        || planEvent.event_digest !== content.plan_event_digest
        || !verifyPlanRequirementMigrationReplay(migration, {previous: priorContinuity, state,
          previous_plan_context: priorPlan.content, plan_context: planEvent.content,
          accounting: migration?.accounting, source_ref: migration?.source_ref})) {
        throw new TypeError('Invalid recovered plan requirement migration');
      }
      const requestDigest = migrationRequestDigest({...content,
        previous_continuity_digest: migration.previous_continuity_digest,
        accounting: migration.accounting, source_ref: migration.source_ref}, migration.plan_context_digest);
      const checkpoint = migrationCheckpoint(ledger, event, planEvent);
      const id = migrationKey(key, migration.plan_context_digest);
      if (content.request_digest !== requestDigest || migrations.has(id) || !checkpoint) {
        throw new TypeError('Recovered plan requirement migration lacks exact checkpoint or identity');
      }
      requirements.set(key, migration.next_continuity);
      migrations.set(id, {request_digest: requestDigest, migration, event_digest: event.event_digest,
        checkpoint_digest: checkpoint.checkpoint_digest});
      continue;
    }
    if (event.event_kind !== EVENT) continue;
    const resolution = event.content?.resolution;
    const next = resolution?.next_state;
    const {resolution_digest, ...material} = resolution ?? {};
    const meaningSelection = event.content?.meaning_selection;
    if (meaningSelection) {
      const {selection_digest, ...selectionMaterial} = meaningSelection;
      if (digestValue(selectionMaterial) !== selection_digest || (event.content.composed_context ? digestValue(event.content.composed_context) : meaningSelection.selected_context_digest) !== resolution?.selected_context_digest
        || meaningSelection.authority_effect !== "none") throw new TypeError("Invalid recovered objective meaning selection");
    }
    if (!verifyObjectiveState(next) || resolution?.disposition !== "resolved" || digestIntentMaterial(material) !== resolution_digest
      || next.last_request?.request_ref !== resolution.request_ref || next.last_request?.request_digest !== resolution.request_digest
      || next.predecessor_state_digest !== resolution.previous_state_digest || resolution.authority_effect !== "none") throw new TypeError("Invalid recovered objective transition");
    const key = keyFor(next.consumer_ref, next.scope_ref);
    if (!nonEmptyString(event.content.thread_id) || (threads.has(key) && threads.get(key) !== event.content.thread_id)) {
      throw new TypeError('Recovered objective thread binding diverges');
    }
    threads.set(key, event.content.thread_id);
    const previous = states.get(key) ?? materializeObjectiveState({consumer_ref: next.consumer_ref, scope_ref: next.scope_ref});
    if (previous.state_digest !== resolution.previous_state_digest) throw new TypeError("Recovered objective transition chain diverges");
    const continuity = event.content?.requirement_continuity;
    if (Object.hasOwn(event.content, 'continuation_admission')
      && !validContinuationAdmission(event.content.continuation_admission, resolution, previous, requirements.get(key))) {
      throw new TypeError('Invalid recovered objective continuation admission');
    }
    if (Object.hasOwn(event.content, 'continuation_admission') && !objectiveCheckpoint(ledger, event)) {
      throw new TypeError('Recovered objective continuation lacks exact checkpoint');
    }
    if (continuity !== undefined) {
      if (!verifyRequirementContinuityReplay(continuity, requirements.get(key) ?? null, resolution)) throw new TypeError("Invalid recovered requirement continuity");
      requirements.set(key, continuity);
    } else if (requirements.has(key)) throw new TypeError("Recovered requirement continuity is missing");
    states.set(key, next);
    interpretationHeads.set(key, event);
    const replayKey = requestKey(next.consumer_ref, next.scope_ref, resolution.request_ref);
    if (requests.has(replayKey)) throw new TypeError("Duplicate recovered objective request");
    requests.set(replayKey, resolution);
  }
  const api = {
    verify_continuation(input_request, objectiveId, evidence) {
      const fail = reason => freezeResult({ok: false, reason_codes: [reason], authority_effect: 'none'});
      if (configuration.enabled !== true) return fail('objective.continuation-owner-required');
      if (configuration.requirement_tracking !== true) return fail('requirements.continuation-tracking-required');
      if (fault) return fail('objective.ledger-write-failed-restart-required');
      const normalized = normalize_request(input_request);
      if (normalized?.ok !== true) return normalized;
      const value = normalized.value, key = keyFor(value.consumer_ref, value.scope_ref), state = states.get(key);
      if (preparationsInFlight.has(key)) return fail('objective.scope-preparation-inflight');
      if (!state?.active_objective) return fail('objective.continuation-active-objective-required');
      if (threads.get(key) !== value.thread_ref) return fail('objective.scope-thread-binding-invalid');
      if (state.active_objective.objective_id !== objectiveId) return fail('objective.continuation-objective-mismatch');
      if (!objectiveCheckpoint(ledger, interpretationHeads.get(key))) return fail('objective.continuation-checkpoint-required');
      const continuity = requirements.get(key);
      if (!continuity || !verifyRequirementContinuity(continuity, state)) return fail('requirements.continuation-history-required');
      if (!closed(evidence, ['input_digest', 'semantic_binding_digest', 'handoff_digest'])
        || !Object.values(evidence).every(hex)) return fail('objective.continuation-evidence-invalid');
      const material = {schema_version: 'are.objective-continuation-admission/v1', ...evidence,
        objective_id: objectiveId, previous_state_digest: state.state_digest,
        previous_requirement_continuity_digest: continuity.continuity_digest,
        request_digest: digestIntentMaterial(value.request), authority_effect: 'none'};
      const admission = freezeResult({...material, admission_digest: digestValue(material)});
      const ticket = freezeResult({ok: true, admission, authority_effect: 'none'});
      continuationTickets.set(ticket, {normalized_digest: digestValue(value), admission, used: false});
      return ticket;
    },
    prepare_continuation(input_request, ticket, loadSources = null, selected_context = [], assert_current = ()=>{}) {
      return api.prepare(input_request, loadSources, selected_context, null, ticket,assert_current);
    },
    migratePlanRequirements(input) {
      const fail = reason => ({ok: false, reason_codes: [reason], authority_effect: 'none'});
      if (configuration.enabled !== true || configuration.requirement_tracking !== true) return fail('requirements.migration-tracking-required');
      if (fault) return fail('objective.ledger-write-failed-restart-required');
      if (!closed(input, ['consumer_ref', 'scope_ref', 'thread_ref', 'previous_continuity_digest',
        'plan_input', 'source_digests', 'accounting', 'source_ref'])
        || !['consumer_ref', 'scope_ref', 'thread_ref', 'source_ref'].every(key =>
          typeof input[key] === 'string' && input[key].trim() === input[key] && input[key].length > 0 && Buffer.byteLength(input[key]) <= 512)
        || !hex(input.previous_continuity_digest)) return fail('requirements.migration-request-invalid');
      const key = keyFor(input.consumer_ref, input.scope_ref);
      if (preparationsInFlight.has(key)) return fail('objective.scope-preparation-inflight');
      if (threads.get(key) !== input.thread_ref) return fail('requirements.migration-thread-binding-invalid');
      preparationsInFlight.add(key);
      let writing = false;
      try {
        if (Buffer.byteLength(canonicalJson(input)) > 32768) return fail('requirements.migration-request-over-budget');
        const built = materializeReasoningPlanContext(input.plan_input,
          {expected_thread_ref: input.thread_ref, source_digests: input.source_digests});
        if (!built.ok) return built;
        const requestDigest = migrationRequestDigest(input, built.value.plan_context_digest);
        const id = migrationKey(key, built.value.plan_context_digest), recorded = migrations.get(id);
        // Retrying a completed Host change must not rewind later real prompts.
        if (recorded) return recorded.request_digest === requestDigest
          ? freezeResult({ok: true, disposition: 'duplicate', ...recorded, authority_effect: 'none'})
          : fail('requirements.migration-identity-conflict');
        const previous = requirements.get(key), state = states.get(key);
        if (!previous || previous.continuity_digest !== input.previous_continuity_digest) return fail('requirements.migration-stale-continuity');
        const priorPlan = getLatestReasoningPlanContext(ledger, input.thread_ref);
        const migration = materializePlanRequirementMigration({previous, state,
          previous_plan_context: priorPlan?.content, plan_context: built.value,
          accounting: input.accounting, source_ref: input.source_ref});
        // No effects until all accounting and source inputs have been checked.
        writing = true;
        const plan = appendReasoningPlanContext(ledger, input.plan_input,
          {expected_thread_ref: input.thread_ref, source_digests: input.source_digests});
        if (!plan.ok) { fault = true; return plan; }
        const appended = ledger.append({event_kind: MIGRATION, idempotency_key: `plan-requirements:${id}`,
          content: {consumer_ref: input.consumer_ref, scope_ref: input.scope_ref, thread_ref: input.thread_ref,
            plan_event_digest: plan.event.event_digest, request_digest: requestDigest, migration}, provenance_refs: [input.source_ref]});
        if (!appended.ok) { fault = true; return appended; }
        const sealed = ledger.seal({event_digests: [plan.event.event_digest, appended.event.event_digest],
          consumer_ref: input.consumer_ref, request_ref: `host-plan-migration:${built.value.plan_context_digest}`});
        if (!sealed.ok) { fault = true; return sealed; }
        const checkpoint = ledger.checkpoint({checkpoint_kind: 'manual', epoch: sealed.value, subject_digest: migration.migration_digest});
        if (!checkpoint.ok) { fault = true; return checkpoint; }
        requirements.set(key, migration.next_continuity);
        const retained = {request_digest: requestDigest, migration, event_digest: appended.event.event_digest,
          checkpoint_digest: checkpoint.digest};
        migrations.set(id, retained);
        return freezeResult({ok: true, disposition: 'migrated', ...retained, authority_effect: 'none'});
      } catch (error) {
        if (writing) fault = true;
        return fail(writing ? 'requirements.migration-write-failed-restart-required'
          : error.message.startsWith('requirements.') ? error.message : 'requirements.migration-request-invalid');
      } finally { preparationsInFlight.delete(key); }
    },
    async prepare(input_request, loadSources = null, selected_context = [], trusted_requirement_seed = null, continuation_ticket = null,assert_current=()=>{}) {
      if(typeof assert_current!=='function')throw TypeError('objective.owner-fence-invalid');
      assert_current();
      const guardProvider=fn=>typeof fn==='function'?(...args)=>{
        assert_current();const value=fn(...args);
        if(value && typeof value.then==='function')return Promise.resolve(value).then(result=>{assert_current();return result;});
        assert_current();return value;
      }:fn;
      const currentProvider=guardProvider(provider);
      const ticket = continuation_ticket === null ? null : continuationTickets.get(continuation_ticket);
      if (continuation_ticket !== null && (!ticket || ticket.used)) return {ok: false, reason_codes: ['objective.continuation-ticket-unverified']};
      if (configuration.enabled !== true) return requirements.size > 0
        ? {ok: false, reason_codes: ["requirements.tracking-disabled-after-history"]}
        : {ok: true, disposition: "disabled", resolution: null};
      if (fault) return {ok: false, reason_codes: ["objective.ledger-write-failed-restart-required"]};
      const normalized = normalize_request(input_request);
      if (normalized?.ok !== true) return normalized;
      const {consumer_ref: consumer, scope_ref: scope, thread_ref: threadId, request_ref: requestRef, request} = normalized.value;
      const replayKey = requestKey(consumer, scope, requestRef);
      const priorRequest = requests.get(replayKey);
      if (priorRequest) return {ok: false, disposition: "replayed", reason_codes: [priorRequest.request_digest === digestIntentMaterial(request)
        ? "objective.request-already-recorded-dispatch-not-retried" : "objective.request-identity-conflict"], resolution: priorRequest};
      const key = keyFor(consumer, scope), state = states.get(key);
      if (threads.has(key) && threads.get(key) !== threadId) return {ok: false, reason_codes: ['objective.scope-thread-binding-invalid']};
      if (requirements.has(key) && configuration.requirement_tracking !== true) return {ok: false, reason_codes: ["requirements.tracking-disabled-after-history"]};
      if (preparationsInFlight.has(key)) return {ok: false, reason_codes: ["objective.scope-preparation-inflight"]};
      preparationsInFlight.add(key);
      try {
        if (ticket) {
          if (trusted_requirement_seed !== null || configuration.requirement_tracking !== true
            || digestValue(normalized.value) !== ticket.normalized_digest
            || state?.active_objective?.objective_id !== ticket.admission.objective_id
            || state?.state_digest !== ticket.admission.previous_state_digest
            || !objectiveCheckpoint(ledger, interpretationHeads.get(key))
            || requirements.get(key)?.continuity_digest !== ticket.admission.previous_requirement_continuity_digest) {
            return {ok: false, reason_codes: ['objective.continuation-ticket-stale']};
          }
          // Consume this process-local capability before the first await. It
          // cannot survive restart, migration, clone, another owner or replay.
          ticket.used = true;
        }
        const input = {request, request_ref: requestRef, consumer_ref: consumer, scope_ref: scope,
          ...(state ? {state, expected_state_digest: state.state_digest} : {}), selected_context, provider_timeout_ms: configuration.provider_timeout_ms ?? 1000,
          ...(ticket ? {candidate: {transition: 'continue', referent_objective_id: ticket.admission.objective_id,
            evidence_span: {start: 0, end: request.length}}} : {})};
        let selection = null;
        let resolution;
        async function resolveWithMeanings(selectedInput) {
          if (configuration.meaning_selection && typeof provider === "function") {
            const local = await resolveObjectiveTransition(selectedInput, null, semanticText);
            assert_current();
            if (!selectedInput.requirement_snapshot && !local.reason_codes.includes("objective.transition-evidence-required")) return local;
            let sources;
            try { sources = typeof loadSources === "function" ? await loadSources() : null; }
            catch { return {disposition: "block", reason_codes: ["objective.meaning-source-load-failed"]}; }
            assert_current();
            selection = selectObjectiveMeanings(sources, configuration.meaning_selection);
            if (!selection.ok) return {...selection, disposition: "block"};
            return resolveObjectiveTransition({...selectedInput, selected_context: [...selected_context, ...selection.selected_context]}, currentProvider, semanticText);
          }
          assert_current();return resolveObjectiveTransition(selectedInput, currentProvider, semanticText);
        }
        let continuity = null;
        if (configuration.requirement_tracking === true) {
          const seedProvider = trusted_requirement_seed === null ? requirement_seed_provider : seedInput =>
            materializeRequirementSnapshot({consumer_ref: seedInput.state.consumer_ref,
              scope_ref: seedInput.state.scope_ref,
              objective_id: seedInput.state.active_objective.objective_id,
              objective_state_digest: seedInput.state.state_digest,
              requirements: trusted_requirement_seed.requirements,
              source_refs: [seedInput.request_ref, trusted_requirement_seed.source_ref]});
          const prepared = await prepareObjectiveRequirements(input, {previous: requirements.get(key) ?? null,
            resolve: resolveWithMeanings,
            resolveLocal: selectedInput => resolveObjectiveTransition(selectedInput, null, semanticText),
            seedProvider:guardProvider(seedProvider), preserve_existing: ticket !== null});
          assert_current();
          if (!prepared.ok) return prepared;
          resolution = prepared.resolution;
          continuity = prepared.continuity;
        } else resolution = await resolveWithMeanings(input);
        assert_current();
        if (resolution.disposition !== "resolved") return {ok: false, disposition: resolution.disposition, reason_codes: resolution.reason_codes, resolution};
        if (fault) return {ok: false, reason_codes: ["objective.ledger-write-failed-restart-required"]};
        if (ticket && !validContinuationAdmission(ticket.admission, resolution, state, requirements.get(key))) {
          return {ok: false, reason_codes: ['objective.continuation-resolution-mismatch']};
        }
        assert_current();
        const appended = ledger.append({event_kind: EVENT, idempotency_key: `objective:${replayKey}`,
          content: {consumer_ref: consumer, thread_id: threadId, resolution,
            ...(ticket ? {continuation_admission: ticket.admission} : {}),
            ...(continuity ? {requirement_continuity: continuity} : {}), ...(selection ? {meaning_selection: selection.receipt, ...(selected_context.length ? {composed_context: [...selected_context, ...selection.selected_context]} : {})} : {})}, provenance_refs: [requestRef]});
        if (!appended.ok) { fault = true; return appended; }
        try{assert_current();}catch(error){fault=true;throw error;}
        const sealed = ledger.seal({event_digests: [appended.event.event_digest], consumer_ref: consumer, request_ref: requestRef});
        if (!sealed.ok) { fault = true; return sealed; }
        try{assert_current();}catch(error){fault=true;throw error;}
        const checkpoint = ledger.checkpoint({checkpoint_kind: "manual", epoch: sealed.value, subject_digest: resolution.resolution_digest});
        if (!checkpoint.ok) { fault = true; return checkpoint; }
        try{assert_current();}catch(error){fault=true;throw error;}
        states.set(key, resolution.next_state);
        interpretationHeads.set(key, appended.event);
        threads.set(key, threadId);
        if (continuity) requirements.set(key, continuity);
        requests.set(replayKey, resolution);
        return {ok: true, disposition: "resolved", resolution, ...(continuity ? {requirement_continuity: continuity} : {}), event_digest: appended.event.event_digest, checkpoint_digest: checkpoint.digest};
      } finally { preparationsInFlight.delete(key); }
    },
    inspect() {
      return [...states.values()].map(state => ({consumer_ref: state.consumer_ref, scope_ref: state.scope_ref, state_digest: state.state_digest,
        active_objective_id: state.active_objective?.objective_id, suspended_count: state.suspended_objectives.length,
        ...(requirements.has(keyFor(state.consumer_ref, state.scope_ref)) ? {requirement_continuity_digest: requirements.get(keyFor(state.consumer_ref, state.scope_ref)).continuity_digest} : {})}));
    },
    // Private owner inventory only; raw IDs are hashed by the read projection.
    retainedThreadRefs() { return [...new Set(threads.values())].sort(); },
    observeInterpretation(thread_ref) {
      if (!nonEmptyString(thread_ref)) throw new TypeError('objective.observation-thread-invalid');
      const matches = [...threads.entries()].filter(([, thread]) => thread === thread_ref);
      const event = matches.length === 1 ? interpretationHeads.get(matches[0][0]) : null;
      const resolution = event?.content.resolution;
      const checkpoint = objectiveCheckpoint(ledger, event);
      const status = configuration.enabled !== true ? 'disabled'
        : fault || matches.length > 1 || event && !checkpoint ? 'unavailable' : event ? 'observed' : 'no-records';
      const value = {schema_version: 'are.objective-interpretation-observation/v1', source: 'objective-owner',
        binding_ref: digestValue(['objective-thread', thread_ref]), status,
        state_digest: status === 'observed' ? resolution.next_state.state_digest : null,
        resolution_digest: status === 'observed' ? resolution.resolution_digest : null,
        checkpoint_digest: status === 'observed' ? checkpoint.checkpoint_digest : null,
        transition: status === 'observed' ? resolution.transition : null, authority_effect: 'none'};
      return freezeResult({...value, observation_digest: digestValue(value)});
    },
    // A thread read never guesses which consumer/scope owns an interpretation.
    // This is retained explicit state, not model liveness or completion.
    observeThread(thread_ref) {
      if (!nonEmptyString(thread_ref)) throw new TypeError('objective.observation-thread-invalid');
      const matches = [...threads.entries()].filter(([, thread]) => thread === thread_ref);
      const key = matches.length === 1 ? matches[0][0] : null;
      const state = key === null ? null : states.get(key);
      const status = configuration.enabled !== true ? 'disabled'
        : fault || matches.length > 1 ? 'unavailable' : state ? 'observed' : 'no-records';
      const value = {schema_version: 'are.objective-continuity-observation/v1', source: 'objective-owner',
        binding_ref: digestValue(['objective-thread', thread_ref]), status,
        state_digest: status === 'observed' ? state.state_digest : null,
        active_count: status === 'observed' ? Number(state.active_objective !== null) : status === 'no-records' ? 0 : null,
        suspended_count: status === 'observed' ? state.suspended_objectives.length : status === 'no-records' ? 0 : null,
        requirement_continuity_digest: status === 'observed' ? requirements.get(key)?.continuity_digest ?? null : null,
        authority_effect: 'none'};
      return freezeResult({...value, observation_digest: digestValue(value)});
    },
  };
  return api;
}
