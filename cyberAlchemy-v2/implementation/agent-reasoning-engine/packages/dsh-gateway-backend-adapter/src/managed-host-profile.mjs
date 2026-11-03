import {dirname, isAbsolute, resolve} from 'node:path';
import {loadManagedSessionHostOptions, prepareManagedCompanionHistorySelection,
  splitManagedCompanionHistoryOptions} from '../../codex-app-server-wrapper/bin/are-managed-session.mjs';

const fail = suffix => {throw Error('dsh-web-host.' + suffix);};
const preparedHistory = new WeakMap();
const field = (input, name) => {
  const descriptor = Object.getOwnPropertyDescriptor(input, name);
  if (descriptor && (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value'))) fail('host-profile-source-invalid');
  return descriptor?.value ?? null;
};

// Optional source profiles only; no native import, discovery, service start,
// credential extraction or environment mutation. Default input remains unchanged.
export function validateDshManagedHostProfileInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('host-profile-source-invalid');
  for (const prefix of ['provider_bootstrap_selection', 'companion_history_profile']) {
    const path = field(input, prefix), pin = field(input, prefix + '_sha256');
    if ((path !== null) !== (pin !== null) || path !== null && (process.platform !== 'linux'
      || typeof path !== 'string' || !isAbsolute(path) || resolve(path) !== path || path.length > 4096
      || path.includes('\0') || typeof pin !== 'string' || !/^[a-f0-9]{64}$/.test(pin)
      || field(input, 'runtime_bundle') === null || field(input, 'provider_endpoint_selection') === null
      || field(input, 'provider_endpoint_selection_sha256') === null)) fail('host-profile-source-invalid');
  }
  if (field(input, 'companion_history_profile') !== null && (field(input, 'provider_bootstrap_selection') === null
    || !process.execArgv.includes('--experimental-vm-modules'))) fail('history-profile-requires-flagged-owned-host');
}

export async function loadDshManagedHostOptions(input, options = {}) {
  validateDshManagedHostProfileInput(input);
  try {
    splitManagedCompanionHistoryOptions(options);
    const selected = await loadManagedSessionHostOptions(input);
    if (Object.keys(selected).some(key => Object.hasOwn(options, key))) fail('host-profile-options-conflict');
    return splitManagedCompanionHistoryOptions({...options, ...selected});
  } catch {fail('host-profile-options-unverified');}
}

// Existing ready handoff carries this selected data to an owning Companion
// launcher. Do not spawn a second app, add a chat writer or touch native env.
export async function prepareDshManagedHistorySelection(owner, provision) {
  if (provision === null) return null;
  try {
    if (owner.inspect().backend_agent !== 'dsh') fail('history-selection-unverified');
    const selected = await prepareManagedCompanionHistorySelection(owner, provision);
    const identity = await captureDshHistorySelection(owner, selected);
    owner.assertReady();
    preparedHistory.set(selected, {owner, ...identity}); return selected;
  }
  catch {fail('history-selection-unverified');}
}

async function captureDshHistorySelection(owner, selected) {
  // Keep default unflagged imports unchanged. Explicit history requires the
  // independently pinned reader and actual captured owner, not a copied receipt.
  const {captureHistoryReaderFile, captureProviderHistoryReader} = await import('../../codex-app-server-wrapper/src/provider-history-reader.mjs');
  const env = selected.environment, root = resolve(dirname(env.ARE_COMPANION_ENTRY), '..');
  if (env.ARE_COMPANION_ENTRY !== resolve(root, 'bin/are.mjs')) fail('history-selection-unverified');
  const reader = captureProviderHistoryReader({root, selection_path: env.ARE_COMPANION_PROVIDER_HISTORY_READER_SELECTION,
    selection_sha256: env.ARE_COMPANION_PROVIDER_HISTORY_READER_SELECTION_SHA256});
  if (captureHistoryReaderFile(env.ARE_COMPANION_NODE, 268435456, false, true).sha256 !== reader.node_sha256) fail('history-selection-unverified');
  const config = captureHistoryReaderFile(env.ARE_COMPANION_PROVIDER_HISTORY_CONFIG, 32768, true);
  if (config.sha256 !== env.ARE_COMPANION_PROVIDER_HISTORY_CONFIG_SHA256) fail('history-selection-unverified');
  const value = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(config.bytes));
  owner.assertReady();
  if (owner.inspect().backend_agent !== 'dsh') fail('history-selection-unverified');
  const verified = owner.verifyRetainedHistorySource({configuration_path: env.ARE_COMPANION_PROVIDER_HISTORY_CONFIG,
    configuration_digest: config.sha256, token_file: value.token_file, token_sha256: value.token_sha256});
  return {entry_sha256: captureHistoryReaderFile(env.ARE_COMPANION_ENTRY, 1048576).sha256,
    owner_source_digest: verified.owner_source_digest};
}

// Readiness may follow yielding native construction. Recheck all current pins,
// actual owner, credential/configuration and captured entry before publishing.
export async function verifyDshManagedHistorySelection(owner, selected) {
  if (selected === null) return null;
  try {
    const captured = preparedHistory.get(selected);
    if (!captured || captured.owner !== owner) fail('history-selection-unverified');
    const current = await captureDshHistorySelection(owner, selected);
    if (current.entry_sha256 !== captured.entry_sha256 || current.owner_source_digest !== captured.owner_source_digest) fail('history-selection-unverified');
    owner.assertReady(); return selected;
  } catch {fail('history-selection-unverified');}
}

// Open Questions: actual installed Host/Companion join, source interpreter and
// authenticated launcher identity remain in the whole finishing ledger.
