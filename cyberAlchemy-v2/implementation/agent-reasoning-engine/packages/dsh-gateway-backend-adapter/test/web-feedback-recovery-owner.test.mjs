import assert from 'node:assert/strict';
import {appendFileSync, readFileSync} from 'node:fs';
import {zstdCompressSync} from 'node:zlib';
import {nativeTest as test, deferNativeDshModule} from './fixtures/native-test-policy.mjs';
import {recoverReasoningStateLedger} from '../../reasoning-state-runtime/index.mjs';
import {createDshOwnedBindingReader} from '../src/web-objective-binding.mjs';
import {createDshOwnedLearningRuntime} from '../src/web-owned-learning.mjs';
import {createDshFeedbackRecoveryOwner} from '../src/web-feedback-recovery-owner.mjs';
import {createDurableFeedbackRecoveryFixture as fixture} from './fixtures/durable-feedback-recovery.mjs';

const adapter = 'deepseek-harness-web/are-v1';
const ledgerId = 'dsh-objectives:are-gateway-sessions:file';

for (const compression of ['zstd', 'none']) test(`actual ${compression} DSH history and reopened gateway join an exact source repair`, async () => {
  const h = await fixture({compression});
  try {
    const nativeBefore = readFileSync(h.nativePath);
    const gatewayBefore = readFileSync(h.gatewayPath);
    const recover = createDshFeedbackRecoveryOwner({session_store: h.gateway, native_persistence: h.native,
      workspace: h.workspace, preset_id: h.preset_id});
    const result = await recover.reconcile(h.request);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.disposition, 'checkpoint-retained');
    assert.equal(result.model_requests_dispatched, 0);
    assert.deepEqual(readFileSync(h.path).subarray(0, h.before.length), h.before);
    assert.deepEqual(readFileSync(h.nativePath), nativeBefore, 'Native evidence is read-only.');
    assert.deepEqual(readFileSync(h.gatewayPath), gatewayBefore, 'Gateway evidence is read-only.');
    const after = readFileSync(h.path);
    assert.equal((await recover.reconcile(h.request)).disposition, 'already-retained');
    assert.deepEqual(readFileSync(h.path), after);
    const ledger = h.reopen(); assert.ok(ledger);
    const learning = createDshOwnedLearningRuntime({ledger, configuration: h.configuration, session_store: h.gateway,
      read_binding: createDshOwnedBindingReader({session_store: h.gateway, backend_adapter_id: adapter})});
    assert.equal(learning.readFeedback(h.input).status, 'unavailable');
    assert.equal(learning.ingestFeedback({...h.input, event: h.event}).ok, true);
    assert.equal(learning.readFeedback(h.input).pending_feedback_count, 1);
    assert.equal(learning.readFeedback(h.input).retained_lesson_count, 0);
    assert.doesNotMatch(JSON.stringify(result), /NEVER-EXPOSE|native-recovery-session|native-message|retain-full-obligation/u);
  } finally { await h.close(); }
});

test('pending native memory, wrong stored workspace and wrong preset never adopt a source', async () => {
  for (const fault of ['memory', 'workspace', 'preset']) {
    const h = await fixture({materialize: fault !== 'memory', headerFault: fault});
    try {
      const result = await createDshFeedbackRecoveryOwner({session_store: h.gateway, native_persistence: h.native,
        workspace: h.workspace, preset_id: h.preset_id}).reconcile(h.request);
      assert.equal(result.ok, false, fault);
      assert.equal(result.checkpoint_append_status, 'not-started');
      assert.deepEqual(readFileSync(h.path), h.before);
    } finally { await h.close(); }
  }
});

test('historical activation permits only old source retention after draining, not current authority', async () => {
  const h = await fixture();
  try {
    await h.bindings().drain({binding_id: h.input.owned_binding.binding_id, host_context: h.owner});
    assert.throws(() => createDshOwnedBindingReader({session_store: h.gateway, backend_adapter_id: adapter})
      ({...h.input.owned_binding, session_id: h.input.session_id}), /binding-not-current/u);
    const result = await createDshFeedbackRecoveryOwner({session_store: h.gateway, native_persistence: h.native,
      workspace: h.workspace, preset_id: h.preset_id}).reconcile(h.request);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(h.gateway.getSession(h.input.owned_binding.consumer_id).conversation_binding_events.at(-1).kind, 'draining');
    assert.throws(() => createDshOwnedBindingReader({session_store: h.gateway, backend_adapter_id: adapter})
      ({...h.input.owned_binding, session_id: h.input.session_id}), /binding-not-current/u);
  } finally { await h.close(); }
});

test('released historical ownership can retain a source but never becomes current ownership', async () => {
  const h = await fixture();
  try {
    const bindings = h.bindings();
    await bindings.drain({binding_id: h.input.owned_binding.binding_id, host_context: h.owner});
    await bindings.release({binding_id: h.input.owned_binding.binding_id, host_context: h.owner, release_context: {}});
    const result = await createDshFeedbackRecoveryOwner({session_store: h.gateway, native_persistence: h.native,
      workspace: h.workspace, preset_id: h.preset_id}).reconcile(h.request);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(h.gateway.getSession(h.input.owned_binding.consumer_id).conversation_binding_events.at(-1).kind, 'released');
    assert.throws(() => createDshOwnedBindingReader({session_store: h.gateway, backend_adapter_id: adapter})
      ({...h.input.owned_binding, session_id: h.input.session_id}), /binding-not-current/u);
  } finally { await h.close(); }
});

test('missing and mismatched actual stored feedback cannot complete the ARE checkpoint', async () => {
  for (const compression of ['zstd', 'none']) for (const nativeFault of ['missing', 'mismatch']) {
    const h = await fixture({compression, nativeFault});
    try {
      const nativeBefore = readFileSync(h.nativePath);
      const result = await createDshFeedbackRecoveryOwner({session_store: h.gateway, native_persistence: h.native,
        workspace: h.workspace, preset_id: h.preset_id}).reconcile(h.request);
      assert.equal(result.ok, false, `${compression}:${nativeFault}`);
      assert.equal(result.checkpoint_append_status, 'not-started');
      assert.deepEqual(readFileSync(h.path), h.before);
      assert.deepEqual(readFileSync(h.nativePath), nativeBefore);
    } finally { await h.close(); }
  }
});

test('a real native append while evidence is read refuses the changed revision', async () => {
  const h = await fixture();
  try {
    const selected = {name: h.native.name, compression: h.native.compression,
      requireStoredLog: (...args) => h.native.requireStoredLog(...args),
      stat: (...args) => h.native.stat(...args), open: async (...args) => {
        assert.equal(args[1], 'read');
        const handle = await h.native.open(...args);
        return {header: handle.header, inheritedEventCount: handle.inheritedEventCount,
          close: () => handle.close(), read: async (...readArgs) => {
            const result = await handle.read(...readArgs);
            const writer = await h.persisted.open(h.input.session_id, 'write');
            try {
              const replacement = h.session.append('feedback/message-delete', {sessionId: h.input.session_id, messageId: 'native-message'});
              await writer.append([replacement]); await writer.flush();
            } finally { await writer.close(); }
            return result;
          }};
      }};
    const result = await createDshFeedbackRecoveryOwner({session_store: h.gateway, native_persistence: selected,
      workspace: h.workspace, preset_id: h.preset_id}).reconcile(h.request);
    assert.equal(result.ok, false);
    assert.ok(result.reason_codes.includes('dsh-learning-recovery.native-source-changing'));
    assert.equal(result.checkpoint_append_status, 'not-started');
    assert.deepEqual(readFileSync(h.path), h.before);
  } finally { await h.close(); }
});

test('quarantined history is not downgraded to an earlier active binding for repair', async () => {
  const h = await fixture();
  try {
    await h.bindings().quarantine({binding_id: h.input.owned_binding.binding_id,
      host_context: h.owner, reason_code: 'test-quarantine'});
    const result = await createDshFeedbackRecoveryOwner({session_store: h.gateway, native_persistence: h.native,
      workspace: h.workspace, preset_id: h.preset_id}).reconcile(h.request);
    assert.equal(result.ok, false);
    assert.deepEqual(readFileSync(h.path), h.before);
  } finally { await h.close(); }
});

test('hidden native physical recovery residue is refused in both storage formats, never silently repaired', async () => {
  for (const compression of ['none', 'zstd']) {
    const h = await fixture({compression});
    try {
      const corrupt = Buffer.from('{"corrupt":"NEVER-EXPOSE-invalid-record"}\n');
      appendFileSync(h.nativePath, compression === 'zstd' ? zstdCompressSync(corrupt) : corrupt);
      const nativeBefore = readFileSync(h.nativePath);
      const result = await createDshFeedbackRecoveryOwner({session_store: h.gateway, native_persistence: h.native,
        workspace: h.workspace, preset_id: h.preset_id}).reconcile(h.request);
      assert.equal(result.ok, false);
      assert.equal(result.checkpoint_append_status, 'not-started');
      assert.deepEqual(readFileSync(h.path), h.before);
      assert.deepEqual(readFileSync(h.nativePath), nativeBefore);
      assert.doesNotMatch(JSON.stringify(result), /NEVER-EXPOSE/u);
    } finally { await h.close(); }
  }
});
