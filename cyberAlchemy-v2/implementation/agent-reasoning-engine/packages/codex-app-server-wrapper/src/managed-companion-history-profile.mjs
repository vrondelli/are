import {captureHistoryReaderFile} from './provider-history-reader.mjs';
import {createManagedCompanionHistoryProvisioner, createRetainedManagedCompanionHistoryProvisioner} from './managed-companion-history.mjs';

const fail = () => {throw Error('managed-session.companion-history-profile-unverified');};
const keys = (v, names) => v && typeof v === 'object' && !Array.isArray(v)
  && [Object.prototype, null].includes(Object.getPrototypeOf(v)) && Reflect.ownKeys(v).length === names.length
  && names.every(key => {const d = Object.getOwnPropertyDescriptor(v, key); return d?.enumerable && Object.hasOwn(d, 'value');});

// Explicit private profile/pin only. Preparation is read-only; factories above
// keep issuance versus retained verification distinct, without a new writer.
export function loadManagedCompanionHistoryProfile(input) {
  try {
    if (!keys(input, ['selection_path', 'selection_sha256']) || typeof input.selection_sha256 !== 'string'
      || !/^[a-f0-9]{64}$/.test(input.selection_sha256)) fail();
    const file = captureHistoryReaderFile(input.selection_path, 262144, true);
    if (file.sha256 !== input.selection_sha256) fail();
    const value = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(file.bytes));
    if (!keys(value, ['schema_version', 'mode', 'configuration', 'qualification', 'authority_effect'])
      || value.schema_version !== 'are.managed-companion-history-profile/v1' || value.qualification !== 'unqualified'
      || value.authority_effect !== 'none' || !['issue', 'retained'].includes(value.mode)) fail();
    const companion_history = value.mode === 'issue' ? createManagedCompanionHistoryProvisioner(value.configuration)
      : createRetainedManagedCompanionHistoryProvisioner(value.configuration);
    return Object.freeze({companion_history, selection_sha256: file.sha256, mode: value.mode,
      qualification: 'unqualified', authority_effect: 'none'});
  } catch {fail();}
}

// Open Questions: trusted source execution/Host identity, native profile startup,
// Windows ACLs and installed/private-profile retention remain unqualified.

