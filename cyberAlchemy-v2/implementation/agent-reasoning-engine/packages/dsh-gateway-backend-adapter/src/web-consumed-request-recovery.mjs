import {isAbsolute, join} from 'node:path';
import {createHash} from 'node:crypto';
import {canonicalJson, digestValue, freezeResult, isRecord} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {createConversationBindingContract, createGatewayBackedConversationBindingContract}
  from '../../codex-app-server-wrapper/src/conversation-binding-contract.mjs';
import {recoverReasoningStateLedger} from '../../reasoning-state-runtime/index.mjs';
import {assertDshFeedbackRecoveryWriterLock} from './web-feedback-checkpoint-recovery.mjs';
import {readDshObjectiveRecoverySnapshot} from './web-recovery-inspection.mjs';
import {dshNativeAnswerEvidence} from './web-history-projection.mjs';

const ADAPTER = 'deepseek-harness-web/are-v1';
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_EVENTS = 4096;
const DIGEST = /^[a-f0-9]{64}$/u;
const same = (left, right) => canonicalJson(left) === canonicalJson(right);
function requireProof(value, code) { if (!value) throw new Error(`dsh-consumed-recovery.${code}`); }
function headerMatches(header, id, workspace, preset) {
  return header?.id === id && header.cwd === workspace && header.agentPreset === preset
    && header.isSeeded === false && header.delegationDepth === 0
    && header.parentSession === undefined && header.origin === undefined;
}

/** Private pinned JSONL reader. Generic read handles can hide torn recovery
 * residue; inspect the physical seam as well. Never write-open or migrate.
 * The selecting owner must hold the native kernel lease during reconciliation.
 */
export async function readDshConsumedRecoveryHistory(native, id, workspace, preset) {
  const options = {signal: AbortSignal.timeout(4000)};
  const before = await native.stat(id, options);
  requireProof(headerMatches(before?.header, id, workspace, preset)
    && typeof before.revision === 'string' && !before.revision.startsWith('memory:')
    && Number.isSafeInteger(before.sizeBytes) && before.sizeBytes > 0 && before.sizeBytes <= MAX_BYTES,
  'native-not-retained');
  const physical = await native.requireStoredLog(id, options.signal);
  requireProof(physical.status === 'current' && physical.revision === before.revision
    && physical.tornTruncateTo === undefined && physical.recoveredTail?.length === 0
    && physical.inheritedEventCount === 0 && same(physical.meta, before.header), 'native-tail-unverified');
  const handle = await native.open(id, 'read', options);
  let events;
  try {
    ({events} = await handle.read(0, MAX_EVENTS + 1, options));
    requireProof(same(handle.header, before.header) && handle.inheritedEventCount === 0
      && Array.isArray(events) && events.length <= MAX_EVENTS
      && events.every((event, index) => event.seq === index) && same(events, physical.events), 'native-history-unverified');
  } finally { await handle.close(); }
  const after = await native.stat(id, options);
  requireProof(before.revision === after.revision && before.sizeBytes === after.sizeBytes
    && same(before.header, after.header), 'native-source-changing');
  return freezeResult({header: before.header, events, revision: before.revision,
    history_digest: digestValue(events), size_bytes: before.sizeBytes});
}

function contentDigest(content) {
  requireProof(Array.isArray(content) && content.length > 0 && content.length <= 64
    && content.every(block => isRecord(block) && Object.keys(block).sort().join(',') === 'text,type'
      && block.type === 'text' && typeof block.text === 'string'), 'mutation-content-unverified');
  // Native preparation uses ordered normalized text blocks, not canonical JSON.
  return createHash('sha256').update(JSON.stringify(content.map(block => ({type: block.type, text: block.text})))).digest('hex');
}

function preparationMaterial(prepared) {
  requireProof(['route_receipt_digest', 'context_result_digest', 'context_envelope_digest', 'model_context_digest']
    .every(key => DIGEST.test(prepared[key] ?? '')), 'preparation-material-unverified');
  return {route_receipt_digest: prepared.route_receipt_digest,
    context_result_digest: prepared.context_result_digest,
    context_envelope_digest: prepared.context_envelope_digest,
    model_context_digest: prepared.model_context_digest};
}

/** Reconstruct actual queue state before joining consumed user messages. An
 * insertion is not another admission when it is an exact retained edit. */
function inspectQueueHistory(session, requests, binding, id, thread, events) {
  const admissions = new Map(), queues = new Map([['next-turn', []], ['next-step', []]]);
  const mutations = requests.filter(row => row.method !== 'dsh/web-prompt');
  const retainedObservations = session.host_observations.filter(row => row.thread_ref === thread
    && ['dsh-queue-edit-observed', 'dsh-queue-remove-observed'].includes(row.kind));
  const used = new Set(), observations = [], missingObservations = [];
  for (const event of events.filter(row => row.type === 'agent/inbox/spliced')) {
    const data = event.data, queue = queues.get(data.target), removedCount = data.removedCount ?? 0;
    requireProof(queue && Number.isSafeInteger(data.start) && data.start >= 0 && data.start <= queue.length
      && Number.isSafeInteger(removedCount) && removedCount >= 0 && removedCount <= queue.length - data.start
      && Array.isArray(data.inserted) && data.inserted.every(item => item.source?.kind === 'user'
        && requests.some(row => row.method === 'dsh/web-prompt' && row.request_key === `${id}:${item.source.rpcId}`)),
    'native-inbox-unverified');
    const removed = queue.slice(data.start, data.start + removedCount);
    if (data.outcome === 'canceled') {
      requireProof(data.target === 'next-turn' && removedCount === 1 && data.inserted.length <= 1,
        'mutation-native-event-unverified');
      const before = removed[0], admission = admissions.get(`${id}:${before.source.rpcId}`);
      const candidates = retainedObservations.filter(row => row.native_event_seq === event.seq);
      requireProof(candidates.length <= 1 && admission && !admission.consumed && !admission.removal,
        'mutation-observation-unverified');
      const retained = candidates[0], edit = data.inserted.length === 1;
      const target = requests.find(row => row.request_key === `${id}:${before.source.rpcId}`);
      // Native queue events retain the original prompt identity, not the edit
      // RPC key. Without a receipt, infer only one unused exact intent. Never
      // choose by random-key ordering or manufacture a join for ambiguous work.
      const intents = retained ? mutations.filter(row => digestValue(row.request_key) === retained.request_key_digest)
        : mutations.filter(row => !used.has(row.request_key)
          && row.method === `dsh/web-queue-${edit ? 'edit' : 'remove'}`
          && row.target_request_key === target?.request_key && row.target_request_digest === target?.binding_digest
          && row.item_id === before.id && (!edit || row.content_digest === contentDigest(data.inserted[0].content)));
      requireProof(intents.length === 1, 'mutation-intent-ambiguous');
      const request = intents[0];
      requireProof(request && !used.has(request.request_key) && request.method === `dsh/web-queue-${edit ? 'edit' : 'remove'}`
        && request.target_request_key === target.request_key && request.target_request_digest === target.binding_digest
        && request.item_id === before.id && target.status === 'complete' && target.response?.accepted === true,
      'mutation-target-unverified');
      const material = {kind: `dsh-queue-${edit ? 'edit' : 'remove'}-observed`, thread_ref: thread,
        turn_ref: null, request_key_digest: digestValue(request.request_key), request_digest: request.binding_digest,
        target_request_key_digest: digestValue(target.request_key), target_request_digest: target.binding_digest,
        item_id_digest: digestValue(before.id), ...(edit ? {content_digest: request.content_digest} : {}),
        event_digest: digestValue(event), native_event_seq: event.seq};
      const observation = {...material, observation_digest: digestValue(material)};
      if (retained) requireProof(same(retained, observation), 'mutation-observation-unverified');
      else requireProof(request.status === 'outcome-unknown'
        && (request.response === undefined || request.response === null), 'missing-mutation-outcome-unverified');
      if (edit) {
        const after = data.inserted[0];
        requireProof(Object.keys(before).sort().join(',') === Object.keys(after).sort().join(',')
          && Object.keys(before).every(key => key === 'content' || same(before[key], after[key]))
          && contentDigest(after.content) === request.content_digest, 'mutation-content-unverified');
        const prepared = session.host_observations.filter(row => row.kind === 'dsh-are-preparation-observed'
          && row.thread_ref === thread && row.request_key_digest === observation.request_key_digest
          && row.request_digest === request.binding_digest);
        requireProof(prepared.length === 1 && request.binding_digest === digestValue({binding_id: binding.binding_id,
          target_request_key: target.request_key, target_request_digest: target.binding_digest,
          item_id_digest: digestValue(before.id), request_key: request.request_key,
          content_digest: contentDigest(after.content), ...preparationMaterial(prepared[0])}), 'mutation-preparation-unverified');
        admission.edits.push({request, observation});
      } else {
        requireProof(request.binding_digest === digestValue({binding_id: binding.binding_id,
          target_request_key: target.request_key, target_request_digest: target.binding_digest,
          item_id_digest: digestValue(before.id), request_key: request.request_key}), 'mutation-intent-unverified');
        admission.removal = observation;
      }
      observations.push(observation);
      if (!retained) missingObservations.push(observation);
      used.add(request.request_key);
    } else {
      requireProof(data.outcome === undefined, 'native-inbox-unverified');
      if (data.inserted.length) {
        requireProof(data.target === 'next-turn' && removedCount === 0, 'request-profile-unqualified');
        for (const message of data.inserted) {
          const key = `${id}:${message.source.rpcId}`;
          requireProof(!admissions.has(key), 'native-admission-unverified');
          admissions.set(key, {initial: message, edits: [], consumed: null, removal: null});
        }
      }
      for (const message of removed) {
        const admission = admissions.get(`${id}:${message.source.rpcId}`);
        requireProof(admission && !admission.consumed && !admission.removal, 'native-admission-unverified');
        admission.consumed = message;
      }
    }
    queue.splice(data.start, removedCount, ...data.inserted);
  }
  requireProof(used.size === mutations.length && observations.length === mutations.length
    && retainedObservations.length + missingObservations.length === mutations.length, 'mutation-set-unverified');
  return {admissions, queues, mutations, observations, missingObservations};
}

/** Internal pure evidence planner, never ownership or an execution permit. */
export function planDshConsumedRequestRecovery(session, binding, id, events) {
  const thread = `backend-thread:${binding.backend_thread_ref}`;
  const requests = session.requests.filter(row => row.thread_ref === thread);
  requireProof(requests.length > 0 && requests.length <= 1024, 'request-set-unverified');
  // Steered/cancelled/multi-prompt turns need separate native receipt joins.
  requireProof(requests.every(row => ['dsh/web-prompt', 'dsh/web-queue-edit', 'dsh/web-queue-remove'].includes(row.method)), 'request-profile-unqualified');
  const queueProof = inspectQueueHistory(session, requests, binding, id, thread, events);
  const promptRequests = requests.filter(row => row.method === 'dsh/web-prompt');
  const matched = [], actions = queueProof.missingObservations.map(observation =>
    ({event_kind: 'host-observation', content: {observation}}));
  const mutationDigests = [];
  for (const request of queueProof.mutations) {
    requireProof(request.request_key.startsWith(`${id}:`), 'request-session-mismatch');
    const observation = queueProof.observations.find(row => row.request_key_digest === digestValue(request.request_key));
    if (request.status === 'outcome-unknown') {
      requireProof(request.response === undefined || request.response === null, 'unknown-response-conflict');
      actions.push({event_kind: 'dispatch-outcome', content: {request_key: request.request_key,
        response: {accepted: true, recovered_from_queue_observation_digest: observation.observation_digest}}});
    } else requireProof(request.status === 'complete' && request.response?.accepted === true
      && (request.response.recovered_from_queue_observation_digest === undefined
        || request.response.recovered_from_queue_observation_digest === observation.observation_digest), 'mutation-outcome-unreconciled');
    mutationDigests.push(observation.observation_digest);
  }
  let pending = 0, removedPrompts = 0;
  for (const request of promptRequests) {
    requireProof(request.request_key.startsWith(`${id}:`), 'request-session-mismatch');
    const rpcId = request.request_key.slice(id.length + 1);
    const prompts = events.filter(event => event.type === 'user/message'
      && event.data?.source?.kind === 'user' && event.data.source.rpcId === rpcId);
    const admission = queueProof.admissions.get(request.request_key);
    requireProof(admission && prompts.length <= 1, 'native-admission-unverified');
    const preparations = session.host_observations.filter(row => row.kind === 'dsh-are-preparation-observed'
      && row.thread_ref === thread && row.request_key_digest === digestValue(request.request_key)
      && row.request_digest === request.binding_digest);
    requireProof(preparations.length === 1, 'preparation-unverified');
    if (admission.edits.length || admission.removal) requireProof(
      request.binding_digest === digestValue({session_id: id, request_id: rpcId,
        content_digest: contentDigest(admission.initial.content), ...preparationMaterial(preparations[0]),
        binding_id: binding.binding_id}), 'preparation-content-unverified');
    if (admission.removal) {
      requireProof(prompts.length === 0 && request.status === 'complete' && request.response?.accepted === true,
        'removed-prompt-unverified');
      matched.push(admission.removal.observation_digest); removedPrompts++; continue;
    }
    if (!prompts.length) { pending++; continue; }
    const prompt = prompts[0];
    requireProof(admission.consumed && same(prompt.data, admission.consumed), 'native-prompt-changed');
    const start = events.slice(0, prompt.seq).findLast(event => event.type === 'turn/start');
    requireProof(start && !events.slice(start.seq + 1, prompt.seq).some(event => event.type === 'turn/end'), 'native-turn-unverified');
    const terminal = events.slice(prompt.seq + 1).find(event => ['turn/end', 'turn/start'].includes(event.type));
    const entries = session.host_observations.filter(row => row.kind === 'dsh-model-entry-intent'
      && row.thread_ref === thread && row.binding_id_digest === digestValue(binding.binding_id)
      && row.turn_ref === digestValue({session_id: id, turn: start.data.turn}));
    const selected = admission.edits.at(-1)?.request ?? request;
    requireProof(entries.length === 1 && same(entries[0].request_key_digests, [digestValue(request.request_key)])
      && same(entries[0].request_digests, [request.binding_digest])
      && same(entries[0].preparation_bindings, [{request_key_digest: digestValue(selected.request_key), request_digest: selected.binding_digest}])
      && entries[0].native_event_seq >= prompt.seq && events[entries[0].native_event_seq], 'model-entry-unverified');
    if (!terminal || terminal.type !== 'turn/end') { pending++; continue; }
    requireProof(terminal.data.turn === start.data.turn && terminal.data.reason?.kind === 'completed'
      && entries[0].native_event_seq < terminal.seq, 'terminal-unverified');
    const observed = session.host_observations.filter(row => row.kind === 'dsh-turn-terminal-observed'
      && row.thread_ref === thread && row.request_key_digest === digestValue(request.request_key)
      && row.request_digest === request.binding_digest);
    const answer = dshNativeAnswerEvidence({snapshotEvents: (from, through) => events.slice(from, through)},
      {prompt_seq: prompt.seq, native_turn: start.data.turn, terminal});
    requireProof(answer.response_present !== null, 'native-answer-unverified');
    const material = {kind: 'dsh-turn-terminal-observed', thread_ref: thread,
      turn_ref: entries[0].turn_ref, request_key_digest: digestValue(request.request_key),
      request_digest: request.binding_digest, event_digest: digestValue(terminal),
      turn_status: 'completed', answer_evidence: answer};
    const observation = {...material, observation_digest: digestValue(material)};
    requireProof(observed.length <= 1 && (!observed.length || same(observed[0], observation)), 'terminal-observation-unverified');
    if (!observed.length) actions.push({event_kind: 'host-observation', content: {observation}});
    if (request.status === 'outcome-unknown') {
      requireProof(request.response === undefined || request.response === null, 'unknown-response-conflict');
      actions.push({event_kind: 'dispatch-outcome', content: {request_key: request.request_key,
        response: {accepted: true, recovered_from_terminal_observation_digest: observation.observation_digest}}});
    } else requireProof(request.status === 'complete' && request.response?.accepted === true
      && (request.response.recovered_from_terminal_observation_digest === undefined
        || request.response.recovered_from_terminal_observation_digest === observation.observation_digest), 'outcome-unreconciled');
    matched.push(observation.observation_digest);
  }
  const users = events.filter(event => event.type === 'user/message' && event.data?.source?.kind === 'user');
  requireProof(users.length === promptRequests.filter(row => events.some(event => event.type === 'user/message'
    && `${id}:${event.data?.source?.rpcId}` === row.request_key)).length, 'native-extra-request');
  const starts = events.filter(event => event.type === 'turn/start');
  const ends = events.filter(event => event.type === 'turn/end');
  requireProof(starts.length >= ends.length && starts.length <= ends.length + 1, 'native-turn-set-unverified');
  requireProof(starts.length === users.length, 'native-extra-turn');
  if (pending === 0) requireProof([...queueProof.queues.values()].every(queue => queue.length === 0)
    && ends.length === matched.length - removedPrompts, 'native-unreconciled-inbox');
  if (starts.length !== ends.length && pending === 0) pending++;
  return freezeResult({matched, mutation_observation_digests: mutationDigests, pending, actions});
}

/** Explicit same-user, offline recovery composition. Already-open fsynced
 * gateway and core lock plus a real pinned native kernel lease are mandatory.
 * No Host identity impersonation, source repair, model port or activation.
 */
export function createDshConsumedRequestRecoveryOwner({session_store: store, native_persistence: native, workspace, preset_id} = {}) {
  if (process.platform !== 'linux' || !isAbsolute(workspace ?? '') || typeof preset_id !== 'string'
    || typeof store?.append !== 'function' || typeof store?.getSession !== 'function'
    || typeof store?.hasFaultedSession !== 'function' || typeof store?.hasIncompleteHistoryAudit !== 'function'
    || native?.name !== 'session-persistence-jsonl' || !['zstd', 'none'].includes(native.compression)
    || ['stat', 'open', 'requireStoredLog', 'acquireWriteLease'].some(key => typeof native[key] !== 'function')) {
    throw new TypeError('dsh-consumed-recovery.owner-services-required');
  }
  return Object.freeze({async reconcile(input) {
    let lease, ledger, leaseHeld = false, uncertain = false;
    const finish = fields => freezeResult({schema_version: 'are.dsh-consumed-request-recovery/v1', ok: false,
      disposition: uncertain ? 'outcome-unknown' : 'held', reason_codes: [], matched_request_count: 0,
      pending_request_count: null, native_resume_admitted: false, model_requests_dispatched: 0,
      terminal_receipts_retained: 0, mutation_receipts_retained: 0, outcomes_reconciled: 0,
      matched_mutation_count: 0,
      authority_effect: 'none', ...fields});
    try {
      requireProof(isRecord(input) && Object.keys(input).sort().join(',') ===
        'expected_gateway_head_digest,expected_native_history_digest,home,owned_binding,session_id,writer_lock'
        && isAbsolute(input.home ?? '') && /^session-[a-f0-9-]{36}$/u.test(input.session_id ?? '')
        && DIGEST.test(input.expected_native_history_digest ?? '') && DIGEST.test(input.expected_gateway_head_digest ?? '')
        && isRecord(input.owned_binding) && Object.keys(input.owned_binding).sort().join(',') === 'binding_id,consumer_id,generation,writer_ref',
      'arguments-invalid');
      const selected = input.owned_binding;
      const path = join(input.home, 'are-web-gateway.jsonl.objectives.jsonl');
      const source = readDshObjectiveRecoverySnapshot(input.home);
      requireProof(!source.missing, 'objective-source-missing');
      assertDshFeedbackRecoveryWriterLock(path, input.writer_lock);
      const reopened = recoverReasoningStateLedger({path, ledger_id: 'dsh-objectives:are-gateway-sessions:file', create_if_missing: false});
      requireProof(reopened.ok, 'objective-reopen-refused'); ledger = reopened.ledger;
      // Transport settlement cannot silently skip an unqualified retained
      // learning episode. Disabled-history-only is the selected first profile.
      requireProof(!ledger.snapshot().some(row => row.event_kind.startsWith('dsh-learning-')
        || row.event_kind === 'interaction-learning-transition'), 'learning-profile-unqualified');
      function currentSession() {
        const index = store.inspect();
        requireProof(index.store_id === 'are-gateway-sessions:file' && index.durability === 'append-only-file-fsync'
          && !store.hasFaultedSession() && !store.hasIncompleteHistoryAudit(), 'gateway-unqualified');
        const session = store.getSession(selected.consumer_id);
        requireProof(session?.status === 'active' && session.backend_adapter_id === ADAPTER, 'gateway-unqualified');
        return session;
      }
      const session = currentSession();
      const replay = createConversationBindingContract({verify_host_context: () => null, verify_release: () => null,
        initial_events: session.conversation_binding_events});
      const binding = replay.get(selected.binding_id);
      requireProof(binding && ['active', 'draining', 'released'].includes(binding.status)
        && binding.backend_adapter_id === ADAPTER && binding.principal_kind === 'local-host'
        && binding.backend_thread_ref === digestValue({adapter: ADAPTER, session_id: input.session_id})
        && binding.workspace_ref === digestValue({workspace, preset_id})
        && binding.generation === selected.generation && binding.writer_ref === selected.writer_ref
        && session.thread_refs.includes(`backend-thread:${binding.backend_thread_ref}`), 'binding-unverified');
      requireProof(store.inspect().head_event_digest === input.expected_gateway_head_digest, 'gateway-source-changed');
      const before = await readDshConsumedRecoveryHistory(native, input.session_id, workspace, preset_id);
      requireProof(before.history_digest === input.expected_native_history_digest, 'native-selector-changed');
      // Acquire the existing backend's native kernel primitive directly. A
      // write-open may publish migrations; this recovery never does so.
      lease = await native.acquireWriteLease(before.header); leaseHeld = true;
      const retained = await readDshConsumedRecoveryHistory(native, input.session_id, workspace, preset_id);
      requireProof(same(before, retained), 'native-source-changing');
      let expectedHead = input.expected_gateway_head_digest;
      function assertCurrent() {
        assertDshFeedbackRecoveryWriterLock(path, input.writer_lock);
        const now = readDshObjectiveRecoverySnapshot(input.home);
        requireProof(now.fingerprint === source.fingerprint && now.bytes.equals(source.bytes), 'objective-source-changed');
        currentSession();
        requireProof(leaseHeld && store.inspect().head_event_digest === expectedHead, 'owner-proof-stale');
        return true;
      }
      assertCurrent();
      const proof = planDshConsumedRequestRecovery(session, binding, input.session_id, retained.events);
      if (proof.pending > 0) return finish({disposition: 'outcome-unknown',
        reason_codes: ['dsh-consumed-recovery.consumed-outcome-unknown'],
        matched_request_count: proof.matched.length, pending_request_count: proof.pending});
      const material = {kind: 'dsh-session-release-observed', thread_ref: `backend-thread:${binding.backend_thread_ref}`,
        turn_ref: null, binding_id_digest: digestValue(binding.binding_id), native_session_id_digest: digestValue(input.session_id),
        native_header_digest: digestValue(retained.header), native_event_count: retained.events.length,
        native_history_digest: retained.history_digest, native_tail_digest: digestValue(retained.events.at(-1) ?? null)};
      const cursor = {...material, observation_digest: digestValue(material)};
      const existing = session.host_observations.filter(row => row.kind === material.kind
        && row.binding_id_digest === material.binding_id_digest);
      requireProof(existing.length <= 1 && (!existing.length || same(existing[0], cursor)), 'release-cursor-conflict');
      if (binding.status === 'released') {
        requireProof(existing.length === 1 && proof.actions.length === 0, 'released-cursor-missing');
        return finish({ok: true, disposition: 'already-released', matched_request_count: proof.matched.length,
          matched_mutation_count: proof.mutation_observation_digests.length, pending_request_count: 0});
      }
      let terminalReceipts = 0, mutationReceipts = 0, outcomes = 0;
      // Plan and validate every completed request/inbox first. A mixed pending
      // set returned above cannot partially authorize repairs or release.
      for (const action of proof.actions) {
        assertCurrent(); uncertain = true;
        const appended = store.append({...action, consumer_id: selected.consumer_id});
        requireProof(appended.ok, 'terminal-recovery-not-retained');
        expectedHead = store.inspect().head_event_digest;
        if (action.event_kind !== 'host-observation') outcomes++;
        else if (action.content.observation.kind === 'dsh-turn-terminal-observed') terminalReceipts++;
        else mutationReceipts++;
      }
      assertCurrent();
      const rechecked = planDshConsumedRequestRecovery(currentSession(), binding, input.session_id, retained.events);
      requireProof(rechecked.pending === 0 && rechecked.actions.length === 0
        && same(rechecked.matched, proof.matched)
        && same(rechecked.mutation_observation_digests, proof.mutation_observation_digests), 'terminal-recovery-unverified');
      const capability = Object.freeze({});
      const recoveryProof = {binding_id: binding.binding_id, generation: binding.generation,
        backend_thread_ref: binding.backend_thread_ref, writer_ref: binding.writer_ref, outcome_reconciled: true,
        proof_digest: digestValue({cursor, terminal_observation_digests: proof.matched,
          mutation_observation_digests: proof.mutation_observation_digests,
          gateway_head_digest: input.expected_gateway_head_digest, writer: 'native-kernel-excluded-offline-owner/v1'})};
      const contract = createGatewayBackedConversationBindingContract({session_store: store, consumer_id: selected.consumer_id,
        verify_host_context: () => null, verify_release: () => null,
        verify_disconnected_writer: token => token === capability ? recoveryProof : null,
        verify_disconnected_writer_current: token => token === capability && assertCurrent()});
      uncertain = true;
      await contract.drainDisconnectedWriter({binding_id: binding.binding_id, recovery_context: capability});
      expectedHead = store.inspect().head_event_digest;
      assertCurrent();
      if (!existing.length) {
        const appended = store.append({event_kind: 'host-observation', consumer_id: selected.consumer_id, content: {observation: cursor}});
        requireProof(appended.ok, 'release-cursor-not-retained'); expectedHead = store.inspect().head_event_digest;
      }
      await contract.releaseDisconnectedWriter({binding_id: binding.binding_id, recovery_context: capability});
      expectedHead = store.inspect().head_event_digest;
      assertCurrent(); uncertain = false;
      return finish({ok: true, disposition: 'released', matched_request_count: proof.matched.length,
        matched_mutation_count: proof.mutation_observation_digests.length,
        pending_request_count: 0, terminal_receipts_retained: terminalReceipts,
        mutation_receipts_retained: mutationReceipts, outcomes_reconciled: outcomes});
    } catch (error) {
      const code = error?.name === 'SessionAlreadyOwnedError' ? 'dsh-consumed-recovery.native-writer-still-held'
        : /^dsh-consumed-recovery\.[a-z0-9-]+$/u.test(error?.message ?? '') ? error.message
          : 'dsh-consumed-recovery.owner-unavailable';
      return finish({reason_codes: [code]});
    } finally { try { ledger?.close(); } finally { leaseHeld = false; await lease?.release(); } }
  }});
}
