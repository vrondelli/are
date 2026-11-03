import {createHash} from 'node:crypto';
import {realpathSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {decide} from './decision-cli.mjs';
import {preparePromptRequest, checkoutRoot as defaultCheckoutRoot} from './prompt-hook.mjs';
import {digestValue, freezeResult, isRecord} from '../packages/codex-app-server-wrapper/src/canonical.mjs';
import {validateContinuationPlanScope} from '../packages/request-decision-router/index.mjs';
import {bindHookFileChange} from './hook-file-change-binding.mjs';
import {createHostedContinuationInput, hostedContinuationRequest} from '../packages/codex-app-server-wrapper/src/hosted-continuation-input.mjs';
import {readPreparedAdmissionEvidence, assertPreparedAdmissionCurrent} from '../packages/codex-app-server-wrapper/src/prepared-admission-query.mjs';
import {ACK_PREPARED_ACCEPTED_TURN_SCHEMA, ACK_CONTINUATION_ACCEPTED_TURN_SCHEMA,
  nativeAcknowledgementMatches} from '../packages/codex-app-server-wrapper/src/native-acknowledgement-contract.mjs';
import {GATEWAY_COMPLETED_OBJECTIVE_GET, verifyCompletedObjectiveOrigin} from '../packages/codex-app-server-wrapper/src/completed-objective-origin.mjs';
import {PREPARED_ACCEPTED_TURN_SCHEMA} from '../packages/codex-app-server-wrapper/src/windows-client-recovery-state.mjs';
import {CONTINUATION_PENDING_TURN_SCHEMA, CONTINUATION_ACCEPTED_TURN_SCHEMA, continuationDigestKeys,
  continuationDispatchReference, continuationDispatchProof, continuationProofMatches} from '../packages/codex-app-server-wrapper/src/prepared-continuation-contract.mjs';

const exact = (value, fields) => isRecord(value) && Object.keys(value).sort().join(',') === [...fields].sort().join(',');
const fail = reason => { throw new Error(`host-continuation.${reason}`); };
const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');
export function createHostedContinuationOwner({recovery_state: state, decide: engine = decide, bind_file_change_tools: bindFiles = false,
  require_prepared_dispatch: requirePrepared = false, rpc_client: rpc, initial_prompt_owner: initialOwner = null,
  checkoutRoot = defaultCheckoutRoot} = {}) {
  if (typeof checkoutRoot !== 'string' || !isAbsolute(checkoutRoot)) fail('checkout-root-invalid');
  const root = realpathSync(checkoutRoot);
  if(typeof bindFiles!=='boolean')fail('file-binding-mode-invalid');
  if (typeof requirePrepared !== 'boolean') fail('prepared-mode-invalid');
  if (!state?.continuation_entries || !state?.retain_continuation || !state?.stage_continuation_reply
    || !state?.consume_continuation || !state?.settle_continuation_terminal || !state?.invalidate_continuation_admission
    || !state?.abandon_continuation_admission) fail('durable-owner-required');
  if (requirePrepared && (['assert_pending_continuation','pending_turn_intent','accepted_turn_results']
    .some(name => typeof state[name] !== 'function') || typeof rpc?.request !== 'function' || typeof rpc?.inspect !== 'function'
    || typeof rpc?.events?.on !== 'function' || typeof rpc?.events?.off !== 'function')) fail('prepared-rpc-owner-required');
  let closed = false, failed = false, busy = false, prepared = null, originating = false;
  const recoveredAcceptedOrigins = new Set(requirePrepared ? state.accepted_turn_results().map(digestValue) : []);
  const onFailure = () => {failed = true; prepared = null;};
  if (requirePrepared) rpc.events.on('failure', onFailure);
  const unavailable = () => {
    const status = rpc.inspect();
    return closed || failed || status.closed || status.failure || status.transport?.failed
      || status.transport?.closing || status.transport?.connected !== true;
  };
  const refusePrepared = reason => freezeResult({ok: false, kind: 'block', reason_codes: [`host-continuation.${reason}`],
    stdout: {decision: 'block', reason: 'ARE continuation preparation is not verified.'}, authority_effect: 'none'});
  const active = thread => state.continuation_entries().find(entry => entry.thread_id === thread && entry.status === 'active');
  const terminalErrors = new Map();
  const invalidatedAdmissions = new Set();
  // Absence of a tombstone is not proof that an earlier writer never tried
  // to invalidate. Startup cannot reconstruct unsaved events from a terminal
  // notification. Keep all recovered unsettled admissions non-actionable.
  const recoveryHolds = new Set(state.continuation_entries()
    .filter(entry => entry.status === 'consumed' && entry.terminal === null)
    .map(entry => digestValue({thread: entry.thread_id, turn: entry.admission.native_turn_id})));
  function invalidated({event, reason}) {
    if (originating) failed = true; // Retain invalidation; abort the issuing snapshot.
    const identity = digestValue({thread: event.session_id, turn: event.turn_id});
    invalidatedAdmissions.add(identity);
    terminalErrors.set(event.session_id, reason);
    state.invalidate_continuation_admission(event.session_id, event.turn_id);
  }
  function binding(entry, event) {
    if (!entry?.reply) fail('assessed-reply-required');
    const material = {schema_version: 'are.prompt-continuation-binding/v1', authority_effect: 'none',
      session_id: entry.thread_id, turn_id: event.turn_id, cwd: entry.reply.cwd,
      cli_session_id: entry.handoff.session_id, reply_request_id: entry.reply.reply_request_id,
      reply_sha256: sha(entry.reply.raw_reply), continuation_context: {
        handoff: entry.handoff, host_state: {session_id: entry.handoff.session_id, status: 'active',
          active_handoff_digests: [entry.handoff.handoff_digest]}, semantic_assessment: entry.reply.semantic_assessment}};
    return freezeResult({...material, binding_digest: digestValue(material)});
  }
  function verify(event, entry) {
    const bound = binding(entry, event), request = preparePromptRequest(event, {prompt_context: bound, checkoutRoot: root});
    const routed = engine('route', request);
    if (!routed.ok || routed.kind !== 'direct' || routed.result?.continuation_resolution?.accepted !== true) fail('reply-routing-refused');
    const context = engine('context', {...request, previous_receipt: routed.receipt});
    if (!context.ok || context.kind !== 'direct') fail('reply-context-refused');
    return {bound, route: routed};
  }
  function retain(input) {
    if (originating) fail('originating-in-progress');
    if (!exact(input, ['thread_id','handoff'])) fail('retain-input-invalid');
    // Retention verifies record integrity, not intent. Current source/profile,
    // scope and actual reply semantics are admitted separately before delivery.
    const entry = state.retain_continuation(input.thread_id, input.handoff);
    return freezeResult({kind: 'retained', handoff_digest: entry.handoff.handoff_digest, authority_effect: 'none'});
  }
  function reconcile(input) {
    if (originating) fail('originating-in-progress');
    if (!exact(input, ['thread_id','handoff_digest','admission_digest','disposition'])
      || input.disposition !== 'abandon') fail('reconciliation-input-invalid');
    const entry = state.continuation_entries().find(item => item.thread_id === input.thread_id
      && item.handoff.handoff_digest === input.handoff_digest);
    if (!entry?.admission || entry.terminal !== null || digestValue(entry.admission) !== input.admission_digest)
      fail('reconciliation-admission-mismatch');
    const identity = digestValue({thread: entry.thread_id, turn: entry.admission.native_turn_id});
    if (entry.status !== 'replaced' && (entry.status !== 'consumed'
      || !recoveryHolds.has(identity) && !invalidatedAdmissions.has(identity))) fail('reconciliation-hold-required');
    const alreadyNonActionable = entry.status === 'replaced';
    state.abandon_continuation_admission(entry.thread_id, input.handoff_digest, input.admission_digest);
    recoveryHolds.delete(identity); invalidatedAdmissions.delete(identity);
    terminalErrors.delete(entry.thread_id);
    return freezeResult({kind: 'abandoned', handoff_digest: input.handoff_digest, admission_digest: input.admission_digest,
      native_turn_interrupted: false, successor_issued: false, already_non_actionable: alreadyNonActionable, authority_effect: 'none'});
  }
  function stageReply(input) {
    if (originating) fail('originating-in-progress');
    if (!exact(input, ['thread_id','handoff_digest','cwd','raw_reply','reply_request_id','semantic_assessment','continuation_plan'])) fail('stage-input-invalid');
    const entry = active(input.thread_id);
    if (!entry || entry.handoff.handoff_digest !== input.handoff_digest) fail('active-handoff-mismatch');
    if (input.continuation_plan !== null && (!exact(input.continuation_plan, ['options','next_action'])
      || !Array.isArray(input.continuation_plan.options) || input.continuation_plan.options.length !== 1
      || !isRecord(input.continuation_plan.next_action))) fail('continuation-plan-invalid');
    const reply = {cwd: realpathSync(input.cwd), raw_reply: input.raw_reply, reply_request_id: input.reply_request_id,
      semantic_assessment: input.semantic_assessment, continuation_plan: input.continuation_plan};
    // The staging turn is only a validation probe; no native turn is invented,
    // retained, consumed, started or completed by this preflight.
    const checked = verify({hook_event_name: 'UserPromptSubmit', session_id: input.thread_id, turn_id: 'host-staging-preflight',
      cwd: reply.cwd, prompt: reply.raw_reply}, {...entry, reply});
    if (reply.continuation_plan !== null) {
      try { validateContinuationPlanScope({handoff: entry.handoff, plan: reply.continuation_plan, route_id: checked.route.route_contract.route_id}); }
      catch { fail('continuation-plan-scope-invalid'); }
    }
    state.stage_continuation_reply(input.thread_id, input.handoff_digest, reply);
    return freezeResult({kind: 'staged', handoff_digest: input.handoff_digest, authority_effect: 'none'});
  }
  function forPrompt(event) {
    const entry = active(event.session_id);
    if (!entry) fail('active-handoff-missing');
    return verify(event, entry).bound;
  }
  function dispatchInput(input) {
    if (!exact(input, ['thread_id', 'raw_reply'])) fail('dispatch-selector-invalid');
    const history = state.continuation_entries().filter(entry => entry.thread_id === input.thread_id);
    if (history.length === 0) return null;
    const entry = history.find(item => item.status === 'active');
    if (!entry?.reply) fail('dispatch-active-reply-required');
    if (input.raw_reply !== entry.reply.raw_reply || realpathSync(entry.reply.cwd) !== entry.reply.cwd) fail('dispatch-reply-mismatch');
    const packet = createHostedContinuationInput(entry), context = hostedContinuationRequest(packet, input.raw_reply);
    const {schema_version: ignored, session_id, request_id, ...request} = context;
    const routed = engine('route', {schema_version: 'are.cli-request/v1', session_id, request_id, request});
    if (!routed.ok || routed.kind !== 'direct' || routed.result?.continuation_resolution?.accepted !== true) fail('dispatch-routing-refused');
    return packet;
  }
  function assertDispatchCurrent(packet) {
    const entry = active(packet?.thread_id);
    if (!entry?.reply) fail('dispatch-active-reply-required');
    const current = dispatchInput({thread_id: entry.thread_id, raw_reply: entry.reply.raw_reply});
    if (digestValue(current) !== digestValue(packet)) fail('dispatch-row-changed');
    return freezeResult({ok: true, authority_effect: 'none'});
  }
  function dispatchReference(packet) {
    assertDispatchCurrent(packet);
    const context = hostedContinuationRequest(packet, active(packet.thread_id).reply.raw_reply);
    const {schema_version, session_id, request_id, ...request} = context;
    const routed = engine('route', {schema_version: 'are.cli-request/v1', session_id, request_id, request});
    if (!routed.ok || routed.kind !== 'direct' || routed.result?.continuation_resolution?.accepted !== true) fail('dispatch-routing-refused');
    return continuationDispatchReference(packet, routed.result.continuation_resolution.binding.binding_digest);
  }
  async function preparePromptAdmission(input) {
    try {
      if (originating) {failed = true; return refusePrepared('originating-in-progress');}
      if (!requirePrepared || !isRecord(input) || Buffer.byteLength(JSON.stringify(input)) > 96 * 1024) return refusePrepared('prepared-event-invalid');
      const event = freezeResult(structuredClone(input));
      // A revision must tombstone the old native tuple even after it ceased
      // being active; refusal alone would leave it eligible for settlement.
      const prior = state.continuation_entries().find(entry => entry.thread_id === event.session_id
        && entry.admission?.native_turn_id === event.turn_id);
      if (prior) {
        if (prior.admission.event_digest !== digestValue(event)) {
          invalidated({event, reason: 'host-continuation.prompt-revision-conflict'});
          return refusePrepared('prompt-revision-conflict');
        }
        return refusePrepared('admission-already-consumed');
      }
      const entry = active(event.session_id);
      if (!entry?.reply) return refusePrepared('dispatch-active-reply-required');
      verify(event, entry); // Validates the closed native event and actual CLI mapping.
      if (event.cwd !== entry.reply.cwd || event.prompt !== entry.reply.raw_reply) return refusePrepared('pending-tuple-mismatch');
      if (busy || prepared !== null) {failed = true; return refusePrepared('concurrent-admission-held');}
      if (unavailable()) return refusePrepared('prepared-gateway-unavailable');
      const pending = state.assert_pending_continuation(state.pending_turn_intent());
      if (pending.thread_id !== event.session_id || pending.cwd !== event.cwd || pending.text_digest !== sha(event.prompt)) return refusePrepared('pending-tuple-mismatch');
      const packet = dispatchInput({thread_id: event.session_id, raw_reply: event.prompt}), reference = dispatchReference(packet);
      if (digestValue(reference) !== digestValue(pending.continuation_dispatch)) return refusePrepared('dispatch-binding-mismatch');
      busy = true;
      try {
        const expected = {thread_id: pending.thread_id, request_key: pending.request_key,
          request_binding_digest: pending.request_binding_digest, prompt_sha256: pending.text_digest,
          ...Object.fromEntries(continuationDigestKeys.map(key => [key, reference[key]]))};
        const evidence = await readPreparedAdmissionEvidence({state, rpc, pending, native_turn_id: event.turn_id, expected});
        if (unavailable()) return refusePrepared('prepared-gateway-unavailable');
        state.assert_pending_continuation(pending); assertDispatchCurrent(packet);
        prepared = freezeResult({event_digest: digestValue(event), pending, reference,
          evidence, dispatch_proof: continuationDispatchProof(reference, evidence)});
        return freezeResult({ok: true, kind: 'prepared', authority_effect: 'none'});
      } finally {busy = false;}
    } catch (error) {failed = true; prepared = null; return refusePrepared(error.message === 'prepared-admission.evidence-invalid'
      ? 'prepared-evidence-invalid' : 'prepared-proof-or-retention-unavailable');}
  }
  function admitted({event, request, route, binding_digest}) {
    const entry = active(event.session_id);
    if (!entry || request.request.continuation_context?.handoff?.handoff_digest !== entry.handoff.handoff_digest
      || route.result?.continuation_resolution?.accepted !== true) fail('admission-mismatch');
    if (requirePrepared) {
      if (unavailable() || prepared?.event_digest !== digestValue(event)
        || route.result.continuation_resolution.binding.binding_digest !== prepared.reference.semantic_binding_digest) fail('prepared-admission-mismatch');
      state.assert_pending_continuation(prepared.pending);
      assertPreparedAdmissionCurrent(state, prepared.pending, prepared.evidence, event.turn_id);
    }
    state.consume_continuation(event.session_id, entry.handoff.handoff_digest,
      {native_turn_id: event.turn_id, event_digest: digestValue(event), binding_digest,
        ...(requirePrepared ? {dispatch_proof: prepared.dispatch_proof} : {})});
  }
  function preparedObservation(event, hookResult) {
    const current = prepared; prepared = null;
    const entry = state.continuation_entries().find(item => item.thread_id === event.session_id
      && item.status === 'consumed' && item.admission?.native_turn_id === event.turn_id);
    if (!requirePrepared || hookResult?.ok !== true || !current || current.event_digest !== digestValue(event)
      || entry?.admission?.event_digest !== current.event_digest
      || digestValue(entry.admission.dispatch_proof) !== digestValue(current.dispatch_proof)) return refusePrepared('prepared-admission-unavailable');
    return freezeResult({ok: true, kind: 'prepared-continuation', evidence: current.evidence,
      event_digest: current.event_digest, hook_binding_digest: entry.admission.binding_digest,
      admission_digest: digestValue(entry.admission), authority_effect: 'none'});
  }
  function completionPlan({event, request}) {
    const entry = state.continuation_entries().find(item => item.thread_id === event.params?.threadId
      && item.status === 'consumed' && item.admission.native_turn_id === event.params?.turn?.id
      && item.handoff.handoff_digest === request.request.continuation_context?.handoff?.handoff_digest);
    if (!entry) fail('completion-admission-missing');
    requireAccepted(entry);
    return entry.reply.continuation_plan;
  }
  function requireAccepted(entry) {
    if (entry.admission.dispatch_proof && !state.accepted_turn_results().some(accepted =>
      acceptedPhase(accepted, false) && accepted.thread_id === entry.thread_id
      && accepted.turn_id === entry.admission.native_turn_id && accepted.cwd === entry.reply.cwd
      && accepted.text_digest === sha(entry.reply.raw_reply)
      && accepted.continuation_admission_digest === digestValue(entry.admission)
      && continuationProofMatches(accepted.continuation_dispatch, entry.admission.dispatch_proof, accepted.request_binding_digest)))
      fail('durable-native-acceptance-required');
  }
  function acceptedPhase(accepted, initial) {
    const mode = state.acknowledgement_mode?.();
    if (mode?.selected !== true) return accepted.schema_version === (initial ? PREPARED_ACCEPTED_TURN_SCHEMA : CONTINUATION_ACCEPTED_TURN_SCHEMA);
    return mode.connection_bound === true && mode.restored_history_held === false
      && accepted.schema_version === (initial ? ACK_PREPARED_ACCEPTED_TURN_SCHEMA : ACK_CONTINUATION_ACCEPTED_TURN_SCHEMA)
      && nativeAcknowledgementMatches(accepted.acknowledgement, accepted)
      && accepted.acknowledgement.native_turn_id === accepted.turn_id
      && accepted.acknowledgement.connection_epoch_digest === mode.connection_epoch_digest
      && (!initial || accepted.acknowledgement.model_entry_receipt.receipt_digest === accepted.prompt_admission?.model_entry_receipt_digest);
  }
  function continued({event, decision}) {
    const handoff = decision.result?.handoff ?? null;
    if (handoff && (event.params?.turn?.status !== 'completed' || !decision.ok || !['direct','gate'].includes(decision.kind))) fail('successful-terminal-required');
    const entry = state.continuation_entries().find(item => item.thread_id === event.params?.threadId
      && item.status === 'consumed' && item.admission.native_turn_id === event.params?.turn?.id);
    if (!entry) fail('completion-admission-missing');
    state.settle_continuation_terminal(entry.thread_id, entry.handoff.handoff_digest,
      {event_digest: digestValue(event), status: event.params.turn.status, decision_digest: decision.result_digest ?? digestValue(decision),
        successor_handoff_digest: handoff?.handoff_digest ?? null}, handoff);
  }
  function observeTerminal(event) {
    try {
      if (event?.method !== 'turn/completed' || !['completed','failed','interrupted'].includes(event.params?.turn?.status)) fail('terminal-invalid');
      if (invalidatedAdmissions.has(digestValue({thread: event.params.threadId, turn: event.params.turn.id}))) fail('admission-invalidated');
      if (recoveryHolds.has(digestValue({thread: event.params.threadId, turn: event.params.turn.id}))) fail('restart-reconciliation-required');
      const entry = state.continuation_entries().find(item => item.thread_id === event.params.threadId
        && item.status === 'consumed' && item.admission.native_turn_id === event.params.turn.id);
      if (!entry) fail('completion-admission-missing');
      if (entry.terminal !== null) {
        if (entry.terminal.event_digest !== digestValue(event)) fail('terminal-conflict');
        terminalErrors.delete(entry.thread_id);
        return freezeResult({ok: true, kind: 'observed', phase: 'completion', completion_scope: 'native-turn-only',
          event_digest: digestValue(event), replayed: true, stdout: {}, authority_effect: 'none'});
      }
      if (state.native_turn_held?.(entry.thread_id, entry.admission.native_turn_id) === true) fail('native-admission-held');
      requireAccepted(entry);
      const originalEvent = {hook_event_name: 'UserPromptSubmit', session_id: entry.thread_id,
        turn_id: entry.admission.native_turn_id, cwd: entry.reply.cwd, prompt: entry.reply.raw_reply};
      // Reconstruct only settlement evidence. Never readmit a consumed prompt
      // or project historical active-state context to a new model turn.
      const request = preparePromptRequest(originalEvent, {prompt_context: binding(entry, originalEvent), checkoutRoot: root});
      const route = engine('route', request);
      if (!route.ok || route.kind !== 'direct' || digestValue({identity: digestValue({session: entry.thread_id,
        turn: entry.admission.native_turn_id}), cwd: realpathSync(entry.reply.cwd), request, receipt: route.receipt})
        !== entry.admission.binding_digest) fail('admitted-source-drift');
      const plan = event.params.turn.status === 'completed' ? entry.reply.continuation_plan : null;
      const decision = engine('continue', {...request, previous_receipt: route.receipt, continuation: {
        completion: {completion_id: `native-turn:${digestValue({session: entry.thread_id, turn: entry.admission.native_turn_id})}`,
          status: event.params.turn.status === 'interrupted' ? 'cancelled' : event.params.turn.status,
          continuation_required: plan !== null, evidence_refs: [`native-turn-completed:${digestValue(event)}`]},
        options: plan?.options ?? [], ...(plan ? {next_action: plan.next_action} : {})}});
      if (!decision.ok) fail('terminal-decision-unavailable');
      continued({event, decision});
      terminalErrors.delete(entry.thread_id);
      return freezeResult({ok: true, kind: decision.kind, phase: 'completion', completion_scope: 'native-turn-only',
        event_digest: digestValue(event), replayed: false, stdout: {}, authority_effect: 'none'});
    } catch (error) {
      const reason = error.message?.startsWith('host-continuation.') || error.message?.startsWith('windows-client.continuation-')
        ? error.message : 'host-continuation.terminal-unavailable';
      try { if (state.continuation_entries().some(entry => entry.thread_id === event?.params?.threadId)) terminalErrors.set(event.params.threadId, reason); }
      catch { /* A closed/unavailable owner still returns a bounded refusal. */ }
      return freezeResult({ok: false, kind: 'block', reason_codes: [reason], stdout: {}, authority_effect: 'none'});
    }
  }
  function inspect(threadId) {
    return freezeResult({authority_effect: 'none', entries: state.continuation_entries()
      .filter(entry => threadId === undefined || entry.thread_id === threadId)
      .map(entry => ({thread_id: entry.thread_id, handoff_digest: entry.handoff.handoff_digest,
        status: entry.status, reply_staged: entry.reply !== null, admission_digest: entry.admission ? digestValue(entry.admission) : null,
        terminal_status: entry.terminal?.status ?? null,
        hold_reason: entry.admission && recoveryHolds.has(digestValue({thread: entry.thread_id, turn: entry.admission.native_turn_id}))
          ? 'host-continuation.restart-reconciliation-required'
          : entry.admission && invalidatedAdmissions.has(digestValue({thread: entry.thread_id, turn: entry.admission.native_turn_id}))
            ? 'host-continuation.admission-invalidated' : terminalErrors.get(entry.thread_id) ?? null}))});
  }
  async function originate(input, {assert_current: assertCurrent = () => true} = {}) {
    if (!requirePrepared || ['originating_state','retain_originating_continuation','pending_steer_intent','thread_ids']
      .some(name => typeof state[name] !== 'function')) fail('originating-owner-required');
    if (['inspect','owns_native_turn'].some(name => typeof initialOwner?.[name] !== 'function'))
      fail('originating-initial-owner-required');
    if (originating || busy || prepared !== null) fail('originating-in-progress');
    if (typeof assertCurrent !== 'function' || !exact(input, ['thread_id','request_key','plan'])
      || Buffer.byteLength(JSON.stringify(input)) > 65536 || !exact(input.plan, ['options','next_action'])
      || !Array.isArray(input.plan.options) || input.plan.options.length !== 1
      || !exact(input.plan.next_action, ['action_id','description','scope','authorization_ref'])) fail('originating-input-invalid');
    const selected = freezeResult(structuredClone(input));
    const privateState = state.originating_state();
    const accepted = state.accepted_turn_results().filter(entry => entry.thread_id === selected.thread_id && entry.request_key === selected.request_key);
    if (accepted.length !== 1 || !acceptedPhase(accepted[0], true)
      || accepted[0].prompt_admission?.status !== 'consumed' || recoveredAcceptedOrigins.has(digestValue(accepted[0])))
      fail('originating-fresh-initial-acceptance-required');
    const initial = accepted[0], acceptedDigest = digestValue(initial);
    const expected = {thread_id: initial.thread_id, request_key: initial.request_key, turn_id: initial.turn_id,
      request_binding_digest: initial.request_binding_digest, prompt_sha256: initial.text_digest};
    const assertPrivate = () => {
      // A failed invalidation write can leave the private row consumed while
      // the original prompt owner holds locally. Its live state is mandatory,
      // including for library callers that bypass the HTTP host's guard.
      const initialStatus = initialOwner.inspect();
      if (!initialStatus || initialStatus.closed !== false || initialStatus.failed !== false
        || initialStatus.busy !== false || initialStatus.held !== false || initialStatus.recovered_pending !== false
        || initialOwner.owns_native_turn(initial.thread_id, initial.turn_id) !== true)
        fail('originating-initial-owner-held');
      const currentAccepted = state.accepted_turn_results().filter(entry => entry.thread_id === initial.thread_id && entry.request_key === initial.request_key);
      if (unavailable() || assertCurrent() !== true || !state.thread_ids().includes(initial.thread_id)
        || state.pending_turn_intent() !== null || state.pending_steer_intent() !== null
        || state.continuation_entries().some(entry => entry.thread_id === initial.thread_id)
        || state.originating_state().record_digest !== privateState.record_digest
        || currentAccepted.length !== 1 || digestValue(currentAccepted[0]) !== acceptedDigest) fail('originating-state-changed');
    };
    const read = async () => {
      assertPrivate();
      const proof = await rpc.request(GATEWAY_COMPLETED_OBJECTIVE_GET, {threadId: expected.thread_id, requestKey: expected.request_key,
        requestBindingDigest: expected.request_binding_digest, promptSha256: expected.prompt_sha256, turnId: expected.turn_id});
      assertPrivate();
      if (!verifyCompletedObjectiveOrigin(proof, expected)
        || proof.model_entry_receipt.receipt_digest !== initial.prompt_admission.model_entry_receipt_digest)
        fail('originating-proof-unverified');
      return freezeResult(structuredClone(proof));
    };
    originating = true;
    try {
      assertPrivate();
      const first = await read();
      const {schema_version, request_id, ...request} = first.source_context;
      const source = {schema_version: 'are.cli-request/v1', session_id: `codex-origin:${digestValue({consumer_id: privateState.consumer_id,
        thread_id: initial.thread_id, request_key: initial.request_key, request_binding_digest: initial.request_binding_digest})}`,
        request_id, request};
      const route = engine('route', source);
      if (!route.ok || route.kind !== 'direct' || route.receipt.decision_profile_digest !== first.decision_profile_digest
        || route.route_contract.route_id !== first.model_entry_receipt.route_id) fail('originating-source-route-mismatch');
      const nextAction = {...selected.plan.next_action, objective_id: first.native_objective_id};
      const decision = engine('continue', {...source, previous_receipt: route.receipt, continuation: {
        completion: {completion_id: `native-origin:${digestValue(expected)}`, status: 'completed', continuation_required: true,
          evidence_refs: [`native-turn-only:${first.origin_digest}`, `native-frontier:${first.completion_frontier_digest}`,
            `native-completion:${first.completion_message_digest}`]}, options: selected.plan.options, next_action: nextAction}});
      if (!decision.ok || !['direct','gate'].includes(decision.kind) || !decision.result?.handoff) fail('originating-action-refused');
      const current = await read();
      if (current.origin_digest !== first.origin_digest) fail('originating-proof-changed');
      const currentRoute = engine('route', source);
      if (!currentRoute.ok || currentRoute.kind !== 'direct' || digestValue(currentRoute.receipt) !== digestValue(route.receipt))
        fail('originating-source-route-changed');
      assertPrivate();
      const retained = await state.retain_originating_continuation(initial.thread_id, decision.result.handoff,
        {record_digest: privateState.record_digest, accepted_turn_digest: acceptedDigest, request_key: initial.request_key,
          ...(privateState.origin_association_selected?{origin_digest:first.origin_digest}:{})},
        privateState.origin_association_selected?assertPrivate:null);
      return freezeResult({ok: true, kind: 'originated', handoff: retained.handoff, origin_digest: first.origin_digest,
        decision_kind: decision.kind, completion_scope: 'native-turn-only', authority_effect: 'none'});
    } finally {originating = false;}
  }
  return Object.freeze({retain, reconcile, stage_reply: stageReply, inspect, originate, prompt_context_for_event: forPrompt,
    native_turn_held: (thread, turn) => {
      const identity = digestValue({thread, turn});
      if (closed || requirePrepared && failed || invalidatedAdmissions.has(identity) || recoveryHolds.has(identity)) return true;
      if (state.native_turn_held?.(thread, turn) === true) return true;
      const entry = state.continuation_entries().find(item => item.thread_id === thread && item.admission?.native_turn_id === turn);
      return !!entry && (entry.status !== 'consumed' || entry.terminal !== null);
    },
    dispatch_input: dispatchInput, dispatch_reference: dispatchReference, assert_dispatch_current: assertDispatchCurrent,
    ...(requirePrepared ? {prepare_prompt_admission: preparePromptAdmission, prepared_prompt_observation: preparedObservation} : {}),
    on_prompt_admitted: admitted, continuation_for_completion: completionPlan, on_continuation: continued,
    on_turn_invalidated: invalidated,
    observe_terminal: observeTerminal, close: () => {closed = true; prepared = null; if (requirePrepared) rpc.events.off('failure', onFailure);},
    ...(bindFiles ? {tool_effect_for_event:input=>bindHookFileChange(input,root)} : {})});
}
