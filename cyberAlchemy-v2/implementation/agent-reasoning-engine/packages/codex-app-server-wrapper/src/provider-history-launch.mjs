import {captureHistoryReaderFile, captureProviderHistoryReader} from './provider-history-reader.mjs';
import {dirname, resolve} from 'node:path';
import {verifyProviderHistoryReaderPackage} from './provider-history-package.mjs';
const closed = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value))
  && Reflect.ownKeys(value).length === keys.length && keys.every(key => {
    const d = Object.getOwnPropertyDescriptor(value, key); return d?.enumerable && Object.hasOwn(d, 'value');
  });

// Explicit host-side data selection. No environment mutation, app/provider
// launch, configuration writes, renderer paths or automatic reader promotion.
function selectOwnerSource(input) {
  try {
    if (!closed(input, ['issued', 'reader'])) throw Error();
    const {issued, reader} = input;
    if (!closed(issued, ['schema_version', 'backend_agent', 'configuration_path', 'configuration_digest',
      'configuration_bytes', 'owner_source_digest', 'companion_environment', 'persistence', 'qualification', 'authority_effect'])
      || !(issued.schema_version === 'are.provider-history-source-issued/v1' && issued.persistence === 'file-and-parent-fsync-observed'
        || issued.schema_version === 'are.provider-history-source-verified/v1' && issued.persistence === 'retained-read-only-verified')
      || !['codex', 'dsh'].includes(issued.backend_agent) || issued.qualification !== 'unqualified'
      || issued.authority_effect !== 'none'
      || !/^[a-f0-9]{64}$/.test(issued.owner_source_digest || '')
      || !Number.isSafeInteger(issued.configuration_bytes) || issued.configuration_bytes < 1
      || issued.configuration_bytes > 32768) throw Error();
    if (!closed(issued.companion_environment, ['ARE_COMPANION_PROVIDER_HISTORY_CONFIG', 'ARE_COMPANION_PROVIDER_HISTORY_CONFIG_SHA256'])
      || issued.companion_environment.ARE_COMPANION_PROVIDER_HISTORY_CONFIG !== issued.configuration_path
      || issued.companion_environment.ARE_COMPANION_PROVIDER_HISTORY_CONFIG_SHA256 !== issued.configuration_digest) throw Error();
    const file = captureHistoryReaderFile(issued.configuration_path, 32768, true);
    if (file.sha256 !== issued.configuration_digest || file.byte_count !== issued.configuration_bytes) throw Error();
    const verified = captureProviderHistoryReader(reader);
    const selection = Object.freeze({schema_version: 'are.companion-provider-history-selection/v1',
      reader_digest: verified.selection_digest, reader_source_count: verified.source_count,
      environment: Object.freeze({ARE_COMPANION_PROVIDER_HISTORY_CONFIG: issued.configuration_path,
        ARE_COMPANION_PROVIDER_HISTORY_CONFIG_SHA256: file.sha256,
        ARE_COMPANION_PROVIDER_HISTORY_READER_SELECTION: reader.selection_path,
        ARE_COMPANION_PROVIDER_HISTORY_READER_SELECTION_SHA256: verified.selection_digest}),
      qualification: 'unqualified', authority_effect: 'none'});
    return {selection, reader: verified};
  } catch {throw Error('history.launch-selection-unverified');}
}

export function selectProviderHistoryCompanionSource(input) {return selectOwnerSource(input).selection;}

// Complete, explicit backend/history environment for an owning app launcher.
// This prepares data only; it neither invokes spawn nor mutates the environment.
export function selectPackagedProviderHistoryCompanionSource(input) {
  try {
    if (!closed(input, ['issued', 'reader', 'packaged', 'package_digest', 'backend'])
      || !closed(input.backend, ['node_path', 'entry_path'])
      || !closed(input.reader, ['root', 'selection_path', 'selection_sha256'])
      || !closed(input.packaged, ['schema_version', 'source_closure_digest', 'node_version', 'node_sha256',
        'are_entry_sha256', 'selection', 'selection_digest', 'selection_bytes', 'qualification', 'authority_effect', 'package_digest'])) throw Error();
    const {package_digest, ...material} = input.packaged;
    verifyProviderHistoryReaderPackage(input.packaged, input.package_digest);
    if (material.selection_digest !== input.reader.selection_sha256) throw Error();
    const {selection: selected, reader} = selectOwnerSource({issued: input.issued, reader: input.reader});
    if (reader.node_sha256 !== material.node_sha256 || reader.node_version !== material.node_version
      || resolve(dirname(input.backend.entry_path), '..') !== input.reader.root) throw Error();
    const node = captureHistoryReaderFile(input.backend.node_path, 268435456, false, true);
    const entry = captureHistoryReaderFile(input.backend.entry_path, 1048576);
    if (node.sha256 !== material.node_sha256 || entry.sha256 !== material.are_entry_sha256
      || input.backend.entry_path !== resolve(input.reader.root, 'bin/are.mjs')) throw Error();
    return Object.freeze({schema_version: 'are.companion-packaged-history-selection/v1', package_digest,
      source_closure_digest: material.source_closure_digest, reader_digest: selected.reader_digest,
      environment: Object.freeze({...selected.environment, ARE_COMPANION_NODE: input.backend.node_path,
        ARE_COMPANION_ENTRY: input.backend.entry_path}), qualification: 'unqualified', authority_effect: 'none'});
  } catch {throw Error('history.packaged-launch-selection-unverified');}
}

// Open Questions: supplied issuance/pins are caller-carried integrity evidence,
// not authenticated host ownership. Actual launcher adoption, builds, Windows
// ACLs and installed/native journeys remain in the whole finishing roadmap.
