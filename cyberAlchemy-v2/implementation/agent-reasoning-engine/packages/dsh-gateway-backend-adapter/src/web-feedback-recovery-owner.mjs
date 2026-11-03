import {isAbsolute} from 'node:path';
import {canonicalJson, digestValue, freezeResult} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {createConversationBindingContract} from '../../codex-app-server-wrapper/src/conversation-binding-contract.mjs';
import {createDshOwnedBindingReader} from './web-objective-binding.mjs';
import {createDshFeedbackCheckpointRecovery} from './web-feedback-checkpoint-recovery.mjs';

const ADAPTER = 'deepseek-harness-web/are-v1';
const STORE = 'are-gateway-sessions:file';
const MAX_NATIVE_PHYSICAL_BYTES = 8 * 1024 * 1024;
const MAX_NATIVE_EVENTS = 4096;
const text = value => typeof value === 'string' && value.trim().length > 0;
const same = (left, right) => canonicalJson(left) === canonicalJson(right);
function requireProof(condition, code) { if (!condition) throw new Error(`dsh-learning-recovery.${code}`); }

/** Internal same-user owner composition over already-open verified services.
 * No client-supplied identity/persistence facade, acquisition, activation or
 * native write-open is accepted here. Service injection is not authentication
 * against hostile code already running in the owner process.
 */
export function createDshFeedbackRecoveryProofReaders({session_store, native_persistence, workspace, preset_id} = {}) {
  if (process.platform !== 'linux' || !text(workspace) || !isAbsolute(workspace) || !text(preset_id)
    || typeof session_store?.getSession !== 'function' || typeof session_store?.inspect !== 'function'
    || typeof session_store?.hasFaultedSession !== 'function' || typeof session_store?.hasIncompleteHistoryAudit !== 'function'
    || native_persistence?.name !== 'session-persistence-jsonl' || !['zstd', 'none'].includes(native_persistence.compression)
    || typeof native_persistence?.stat !== 'function' || typeof native_persistence?.open !== 'function'
    || typeof native_persistence?.requireStoredLog !== 'function') {
    throw new TypeError('dsh-learning-recovery.owner-services-required');
  }
  const expectedWorkspace = digestValue({workspace, preset_id});
  function ownerSnapshot(consumerId) {
    const index = session_store.inspect();
    requireProof(index.store_id === STORE && index.durability === 'append-only-file-fsync'
      && !session_store.hasFaultedSession() && !session_store.hasIncompleteHistoryAudit(), 'gateway-not-qualified');
    const session = session_store.getSession(consumerId);
    requireProof(session?.status === 'active' && session.backend_adapter_id === ADAPTER, 'gateway-not-qualified');
    return session;
  }
  function readHistoricalBinding(input) {
    const session = ownerSnapshot(input.consumer_id);
    // Verify the complete binding chain first, including any later release or
    // handover. Then reuse the owning identity join at the actual historical
    // activation frontier. Expiry/release is not rewritten as current authority.
    const bindings = createConversationBindingContract({verify_host_context: () => null,
      verify_release: () => null, initial_events: session.conversation_binding_events});
    const binding = bindings.get(input.binding_id);
    requireProof(binding && binding.status !== 'quarantined', 'historical-binding-unverified');
    const activationIndex = session.conversation_binding_events.findIndex(event =>
      event.kind === 'activated' && event.binding_id === input.binding_id);
    requireProof(activationIndex >= 0, 'historical-binding-unverified');
    const activation = session.conversation_binding_events[activationIndex];
    const reader = createDshOwnedBindingReader({backend_adapter_id: ADAPTER,
      expected_workspace_ref: expectedWorkspace, now: () => activation.at_ms,
      session_store: {hasFaultedSession: () => session_store.hasFaultedSession(),
        getSession: () => ({...session, conversation_binding_events:
          session.conversation_binding_events.slice(0, activationIndex + 1)})}});
    return reader(input);
  }
  function storedHeader(header, id) {
    requireProof(header?.id === id && header.cwd === workspace && header.agentPreset === preset_id
      && header.isSeeded === false && header.delegationDepth === 0
      && header.parentSession === undefined && header.origin === undefined, 'native-header-unverified');
  }
  function diskSnapshot(snapshot, id) {
    storedHeader(snapshot?.header, id);
    // Pending create is visible to stat/open before physical materialization:
    // it has a memory revision and no sizeBytes, so it cannot prove retention.
    requireProof(text(snapshot.revision) && !snapshot.revision.startsWith('memory:')
      && Number.isSafeInteger(snapshot.sizeBytes) && snapshot.sizeBytes > 0
      && snapshot.sizeBytes <= MAX_NATIVE_PHYSICAL_BYTES, 'native-not-materialized-or-sized');
  }
  async function readNativeEvent({session_id, native_event_seq}) {
    requireProof(text(session_id) && Number.isSafeInteger(native_event_seq)
      && native_event_seq >= 0 && native_event_seq < MAX_NATIVE_EVENTS, 'native-selector-invalid');
    const options = {signal: AbortSignal.timeout(4000)};
    const before = await native_persistence.stat(session_id, options);
    diskSnapshot(before, session_id);
    // Pinned JSONL backend seam, intentionally stricter than the generic read
    // handle: a read can return a valid prefix while hiding physical recovery
    // residue. Do not adopt a checkpoint from that damaged/prepared source.
    const physical = await native_persistence.requireStoredLog(session_id, options.signal);
    storedHeader(physical?.meta, session_id);
    requireProof(physical.status === 'current' && physical.revision === before.revision
      && physical.tornTruncateTo === undefined && Array.isArray(physical.recoveredTail)
      && physical.recoveredTail.length === 0 && physical.inheritedEventCount === 0
      && same(physical.meta, before.header), 'native-physical-tail-unverified');
    const handle = await native_persistence.open(session_id, 'read', options);
    let events;
    try {
      storedHeader(handle.header, session_id);
      requireProof(same(handle.header, before.header) && handle.inheritedEventCount === 0, 'native-header-unverified');
      ({events} = await handle.read(0, MAX_NATIVE_EVENTS + 1, options));
      requireProof(Array.isArray(events) && events.length <= MAX_NATIVE_EVENTS
        && events.every((event, index) => event.seq === index)
        && events[native_event_seq]?.seq === native_event_seq && Array.isArray(physical.events)
        && same(events, physical.events), 'native-history-unverified');
    } finally { await handle.close(); }
    const after = await native_persistence.stat(session_id, options);
    diskSnapshot(after, session_id);
    requireProof(before.revision === after.revision && before.sizeBytes === after.sizeBytes
      && same(before.header, after.header), 'native-source-changing');
    // Native persistence owns vocabulary, physical format, sequence and event
    // validation. Only this selected immutable event crosses to retention.
    return freezeResult(events[native_event_seq]);
  }
  return Object.freeze({read_historical_binding: readHistoricalBinding,
    read_native_event: readNativeEvent, session_store: Object.freeze({getSession: ownerSnapshot})});
}

export function createDshFeedbackRecoveryOwner(configuration) {
  return createDshFeedbackCheckpointRecovery(createDshFeedbackRecoveryProofReaders(configuration));
}
