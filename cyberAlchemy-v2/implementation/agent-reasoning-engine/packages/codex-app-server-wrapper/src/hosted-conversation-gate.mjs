import {randomUUID} from 'node:crypto';
import {realpathSync, statSync} from 'node:fs';
import {hostname, userInfo} from 'node:os';
import {join, isAbsolute} from 'node:path';
import {digestValue, freezeResult, isRecord} from './canonical.mjs';
import {validateHostedHookConnectionPath} from '../../../src/hosted-hook-control.mjs';

const consumer = 'codex:human-chat';
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = value => typeof value === 'string' && value.trim() === value && value.length > 0 && Buffer.byteLength(value) <= 256;
function validAcceptance(value) {
  if (!isRecord(value) || Object.keys(value).sort().join(',') !== 'acceptance_digest,request_digest,request_key,response_digest,thread_id'
    || !id(value.thread_id) || !id(value.request_key)
    || !['acceptance_digest','request_digest','response_digest'].every(key => sha(value[key]))) return false;
  const {acceptance_digest, ...material} = value;
  return digestValue(material) === acceptance_digest;
}

// Trusted internal callback owner. Not an RPC endpoint or identity credential:
// only the owned gateway may supply its observed creation acceptance. Its IPC
// authentication, exclusive consumer/resume ownership and fsynced journal remain
// mandatory. Checksums alone cannot authenticate an external creation record.
export function createHostedConversationGate({repository_root: root, state_directory: directory} = {}) {
  if (typeof root !== 'string' || !isAbsolute(root) || realpathSync(root) !== root || !statSync(root).isDirectory()
    || typeof directory !== 'string' || !isAbsolute(directory) || realpathSync(directory) !== directory) {
    throw Error('hosted-binding.canonical-roots-required');
  }
  validateHostedHookConnectionPath(join(directory, 'owner-path-validation-only.json'));
  const contexts = new Map(), assertions = new WeakMap(), epoch = randomUUID();
  const user = userInfo();
  const principalRef = digestValue({platform: process.platform, host: hostname(), uid: user.uid, username: user.username});
  const hostRef = digestValue({epoch, principal: principalRef, state_directory: directory});
  // This is the fixed logical ARE-owned consumer, not a browser/account identity
  // or an attestation of a separate UI process.
  const clientRef = digestValue({consumer, host: hostRef});
  const workspaceRef = digestValue(root);
  const writerRef = digestValue({host: hostRef, client: clientRef, workspace: workspaceRef});
  return Object.freeze({ttl_ms: 86_400_000,
    host_context_for(input) {
      if (!isRecord(input) || input.consumer_id !== consumer || !sha(input.backend_thread_ref)
        || Object.keys(input).some(key => !['consumer_id','backend_thread_ref','creation_acceptance'].includes(key))) {
        throw Error('hosted-binding.owned-consumer-required');
      }
      const prior = contexts.get(input.backend_thread_ref);
      if (input.creation_acceptance === undefined) {
        if (!prior) throw Error('hosted-binding.creation-required');
        return prior.context;
      }
      const acceptance = input.creation_acceptance;
      if (!validAcceptance(acceptance) || digestValue(acceptance.thread_id) !== input.backend_thread_ref) throw Error('hosted-binding.creation-mismatch');
      if (prior) {
        if (prior.acceptance_digest !== acceptance.acceptance_digest) throw Error('hosted-binding.creation-conflict');
        return prior.context;
      }
      if (contexts.size >= 1024) throw Error('hosted-binding.thread-limit');
      const context = Object.freeze({});
      assertions.set(context, freezeResult({principal_kind: 'local-host', principal_ref: principalRef,
        host_instance_ref: hostRef, client_instance_ref: clientRef, workspace_ref: workspaceRef,
        backend_adapter_id: 'codex-app-server/v1', backend_thread_ref: input.backend_thread_ref,
        writer_ref: writerRef, creation_receipt_digest: acceptance.acceptance_digest}));
      contexts.set(input.backend_thread_ref, {context, acceptance_digest: acceptance.acceptance_digest});
      return context;
    },
    verify_host_context: context => isRecord(context) ? assertions.get(context) ?? null : null,
    // No release, handover, auto-renewal or new-epoch adoption is manufactured.
    verify_release: () => null});
}
