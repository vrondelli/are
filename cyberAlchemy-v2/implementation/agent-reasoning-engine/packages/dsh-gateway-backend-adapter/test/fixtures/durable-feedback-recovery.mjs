import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {digestValue} from '../../../codex-app-server-wrapper/src/canonical.mjs';
import {createFileGatewaySessionStore} from '../../../codex-app-server-wrapper/src/gateway-session-store.mjs';
import {createGatewayBackedConversationBindingContract} from '../../../codex-app-server-wrapper/src/conversation-binding-contract.mjs';
import {acquireReasoningStateWriterLock, recoverReasoningStateLedger} from '../../../reasoning-state-runtime/index.mjs';
import {createDshOwnedBindingReader} from '../../src/web-objective-binding.mjs';
import {createDshOwnedLearningRuntime} from '../../src/web-owned-learning.mjs';
import {deferNativeDshModule, requireNativeDshTests} from './native-test-policy.mjs';

const require = createRequire(import.meta.url);
const dshRequire = createRequire(require.resolve('@deepseek-ai/dsh/package.json'));
const {Session} = await deferNativeDshModule(() => import(pathToFileURL(dshRequire.resolve('@deepseek-ai/dsh-session')).href));
const {Context} = await deferNativeDshModule(() => import(pathToFileURL(dshRequire.resolve('@deepseek-ai/cordis')).href));
const {default: Persistence} = await deferNativeDshModule(() => import(pathToFileURL(dshRequire.resolve('@deepseek-ai/dsh-session-persistence-jsonl')).href));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const adapter = 'deepseek-harness-web/are-v1';
const ledgerId = 'dsh-objectives:are-gateway-sessions:file';

export async function createDurableFeedbackRecoveryFixture({compression = 'zstd', materialize = true, headerFault = null, nativeFault = null, preserve_home = false} = {}) {
  requireNativeDshTests();
  const home = mkdtempSync(join(tmpdir(), 'are-dsh-durable-feedback-recovery-'));
  const path = join(home, 'are-web-gateway.jsonl.objectives.jsonl');
  const gatewayPath = join(home, 'are-web-gateway.jsonl');
  const nativeRoot = join(home, 'sessions');
  const workspace = home;
  const preset_id = 'are-read-only';
  const nativeCtx = new Context();
  const persisted = new Persistence(nativeCtx, {root: nativeRoot, compression});
  const sessionId = 'native-recovery-session';
  const header = {version: 3, id: sessionId, createdAt: Date.now(), cwd: workspace,
    isSeeded: false, delegationDepth: 0, agentPreset: preset_id,
    ...(headerFault === 'workspace' ? {cwd: join(home, 'foreign-workspace')} : {}),
    ...(headerFault === 'preset' ? {agentPreset: 'foreign-preset'} : {})};
  const session = Session.create(sessionId);
  let nativeWriter = await persisted.create(header);
  let gateway = createFileGatewaySessionStore({path: gatewayPath});
  let ledger = recoverReasoningStateLedger({path, ledger_id: ledgerId}).ledger;
  const consumer = 'dsh:web-host';
  const assertion = {backend_adapter_id: adapter, backend_thread_ref: digestValue({adapter, session_id: sessionId}),
    principal_kind: 'local-host', principal_ref: digestValue('principal'), workspace_ref: digestValue({workspace, preset_id}),
    host_instance_ref: digestValue('host'), client_instance_ref: digestValue('client'), writer_ref: digestValue('writer'),
    creation_receipt_digest: digestValue('creation')};
  const owner = {};
  assert.equal(gateway.append({event_kind: 'session-started', consumer_id: consumer,
    content: {lane: 'interaction-bound', backend_adapter_id: adapter, resume_token_digest: digestValue('capability')}}).ok, true);
  assert.equal(gateway.append({event_kind: 'thread-bound', consumer_id: consumer,
    content: {thread_ref: `backend-thread:${assertion.backend_thread_ref}`}}).ok, true);
  const releaseProof = (_, binding) => ({backend_thread_ref: binding.backend_thread_ref,
    writer_ref: binding.writer_ref, outcome_reconciled: true, proof_digest: digestValue('release')});
  const bindingContract = createGatewayBackedConversationBindingContract({session_store: gateway, consumer_id: consumer,
    verify_host_context: context => context === owner ? assertion : null, verify_release: releaseProof});
  const bound = await bindingContract.bindNewThread({host_context: owner, ttl_ms: 60_000});
  await bindingContract.activate({binding_id: bound.binding_id, host_context: owner});
  const input = {session_id: sessionId, owned_binding: {consumer_id: consumer, binding_id: bound.binding_id,
    generation: 1, writer_ref: assertion.writer_ref}};
  const root = ledger.append({event_kind: 'request-interpreted', content: {requirements:
    Array.from({length: 30}, (_, i) => `retain-full-obligation-${i + 1}`), manual: 'retain-manual', authority_effect: 'none'}});
  const epoch = ledger.seal({event_digests: [root.event.event_digest]});
  assert.equal(ledger.checkpoint({checkpoint_kind: 'before-model-request', epoch: epoch.value}).ok, true);
  const readBinding = createDshOwnedBindingReader({session_store: gateway, backend_adapter_id: adapter,
    expected_workspace_ref: assertion.workspace_ref});
  const configuration = {enabled: true, product_ref: 'ARE', policy: {mode: 'observe'},
    participant_ref: readBinding({...input.owned_binding, session_id: sessionId}).identity.consumer_ref};
  let fail = false;
  const learning = createDshOwnedLearningRuntime({configuration, session_store: gateway, read_binding: readBinding,
    ledger: {...ledger, checkpoint: value => fail ? {ok: false} : ledger.checkpoint(value)}});
  const event = session.append('feedback/message-put', {sessionId, item: {
    messageId: 'native-message', version: 'v1', rating: 'negative', note: 'NEVER-EXPOSE-durable-note'}});
  if (materialize) {
    if (nativeFault !== 'missing') await nativeWriter.append(nativeFault === 'mismatch' ? [{...event,
      data: {...event.data, item: {...event.data.item, note: 'NEVER-EXPOSE-durable-mismatch'}}}] : session.snapshotEvents());
    await nativeWriter.flush(); await nativeWriter.close(); nativeWriter = null;
  }
  for (const kind of ['dsh-message-feedback-admitted', 'dsh-message-feedback-committed']) {
    const material = {kind, thread_ref: `backend-thread:${assertion.backend_thread_ref}`, turn_ref: null,
      binding_id_digest: digestValue(bound.binding_id), generation: 1, native_event_seq: event.seq, event_digest: digestValue(event)};
    assert.equal(gateway.append({event_kind: 'host-observation', consumer_id: consumer,
      content: {observation: {...material, observation_digest: digestValue(material)}}}).ok, true);
  }
  fail = true;
  assert.throws(() => learning.ingestFeedback({...input, event}), /owner-write-failed/u);
  const before = readFileSync(path);
  ledger.close(); ledger = null;
  gateway.close(); gateway = createFileGatewaySessionStore({path: gatewayPath});
  const lock = acquireReasoningStateWriterLock({path, owner_id: 'disposable-recovery-owner'}).lock;
  const freshCtx = new Context();
  // A fresh backend reads actual files, not the first backend's event memory.
  const fresh = new Persistence(freshCtx, {root: nativeRoot, compression});
  const native = materialize ? fresh : persisted;
  const request = {home, expected_source_digest: hash(before), ...input, writer_lock: lock};
  return {home, path, gatewayPath, before, input, event, request, gateway, bindingContract, owner,
    configuration, native, persisted, fresh, header, session, nativePath: materialize ? fresh.locate(header).path : null,
    workspace, preset_id, bindings() { return createGatewayBackedConversationBindingContract({session_store: gateway,
      consumer_id: consumer, verify_host_context: context => context === owner ? assertion : null,
      verify_release: releaseProof}); },
    reopen() { ledger = recoverReasoningStateLedger({path, ledger_id: ledgerId}).ledger; return ledger; },
    async close() { ledger?.close(); lock.release(); gateway.close(); await nativeWriter?.close();
      try { await freshCtx.fiber.dispose(); await nativeCtx.fiber.dispose(); }
      finally { if (!preserve_home) rmSync(home, {recursive: true, force: true}); } }};
}
