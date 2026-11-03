import assert from 'node:assert/strict';
import {chmodSync, mkdtempSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createHostedConversationGate} from '../src/hosted-conversation-gate.mjs';
import {createConversationBindingContract} from '../src/conversation-binding-contract.mjs';
import {digestValue} from '../src/canonical.mjs';
const sourceTest = process.platform === 'win32' ? test.skip : test;
const seal = value => {const {acceptance_digest, ...material} = value; return {...material, acceptance_digest: digestValue(material)};};
function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'are-hosted-gate-')));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const gate = createHostedConversationGate({repository_root: root, state_directory: root});
  const acceptance = seal({request_digest: 'a'.repeat(64), request_key: 'thread-request', response_digest: 'b'.repeat(64), thread_id: 'native-thread'});
  const input = {consumer_id: 'codex:human-chat', backend_thread_ref: digestValue(acceptance.thread_id), creation_acceptance: acceptance};
  return {root, gate, acceptance, input};
}
sourceTest('local gate binds only opaque owner contexts for its exact consumer and owned creation', t => {
  const f = fixture(t), context = f.gate.host_context_for(f.input), assertion = f.gate.verify_host_context(context);
  assert.equal(assertion.principal_kind, 'local-host'); assert.equal(assertion.creation_receipt_digest, f.acceptance.acceptance_digest);
  assert.equal(f.gate.verify_host_context({...context}), null); assert.equal(f.gate.verify_host_context(assertion), null);
  assert.equal(f.gate.host_context_for({...f.input, creation_acceptance: undefined}), context);
  assert.throws(() => f.gate.host_context_for({...f.input, consumer_id: 'foreign'}), /owned-consumer/);
  assert.throws(() => f.gate.host_context_for({...f.input, backend_thread_ref: digestValue('foreign')}), /creation-mismatch/);
  assert.throws(() => f.gate.host_context_for({...f.input, creation_acceptance: seal({...f.acceptance, acceptance_digest: undefined, request_key: 'changed'})}), /creation/);
  assert.equal(f.gate.verify_release(context), null);
});
sourceTest('new local epoch cannot verify or silently reacquire old contexts, and TTL expiry holds', async t => {
  const f = fixture(t), context = f.gate.host_context_for(f.input);
  const successor = createHostedConversationGate({repository_root: f.root, state_directory: f.root});
  assert.equal(successor.verify_host_context(context), null);
  assert.throws(() => successor.host_context_for({...f.input, creation_acceptance: undefined}), /creation-required/);
  let now = 1;
  const contract = createConversationBindingContract({now: () => now, verify_host_context: f.gate.verify_host_context,
    verify_release: f.gate.verify_release});
  const bound = await contract.bindNewThread({host_context: context, ttl_ms: f.gate.ttl_ms});
  await contract.activate({binding_id: bound.binding_id, host_context: context});
  await contract.authorizeTurn({binding_id: bound.binding_id, host_context: context});
  now += f.gate.ttl_ms;
  await assert.rejects(contract.authorizeTurn({binding_id: bound.binding_id, host_context: context}), /expired/);
});
sourceTest('local gate refuses noncanonical/unprivate roots and stops at finite thread capacity', t => {
  const f = fixture(t);
  assert.throws(() => createHostedConversationGate({repository_root: 'relative', state_directory: f.root}), /canonical-roots/);
  chmodSync(f.root, 0o755);
  assert.throws(() => createHostedConversationGate({repository_root: f.root, state_directory: f.root}), /parent-unsafe/);
  chmodSync(f.root, 0o700);
  for (let index = 0; index < 1024; index++) {
    const a = seal({request_digest: 'a'.repeat(64), request_key: `request-${index}`, response_digest: 'b'.repeat(64), thread_id: `thread-${index}`});
    f.gate.host_context_for({consumer_id: 'codex:human-chat', backend_thread_ref: digestValue(a.thread_id), creation_acceptance: a});
  }
  assert.throws(() => f.gate.host_context_for(f.input), /thread-limit/);
});
