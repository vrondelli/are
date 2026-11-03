import {randomBytes} from 'node:crypto';
import {linkSync, lstatSync, mkdirSync, opendirSync, realpathSync, unlinkSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {canonicalJson, freezeResult} from './canonical.mjs';
import {inspectGatewayProviderJournalRecovery, validGatewayProviderDurableState} from './gateway-provider-journal.mjs';
import {observeProviderWriterIdentity, providerWriterBindingMatches} from './provider-writer-identity.mjs';
import {acquireProviderRecoveryFence, privateRecoveryOwner, providerRecoverySocketFence,
  providerRecoveryStateFence, sameRecoveryOwner, syncRecoveryDirectory} from './provider-recovery-fence.mjs';
import {captureProviderSocketIdentity, hashProviderEvidence, providerSocketWitnessPath,
  readProviderEvidence, readProviderSocketWitness, writeProviderEvidence} from './provider-socket-witness.mjs';
import {createProviderRecoveryTransaction} from './provider-recovery-transaction.mjs';

const fail = suffix => {throw new Error('gateway.provider-journal-recovery-' + suffix);};
const eligible = v => v?.schema_version === 'are.gateway-provider-recovery-inspection/v2'
  && v.journal_status === 'completed-only' && v.uncertain_request_count === 0
  && v.writer_status === 'present-unverified' && v.writer_owner_state === 'dead-at-inspection';
function archiveBudget(root) {
  const dir = opendirSync(root); let entries = 0, archives = 0;
  try {let entry; while ((entry = dir.readSync())) {
    if (++entries > 128 || (entry.name.startsWith('provider-recovery-') && ++archives >= 16)) fail('capacity-exceeded');
  }} finally {dir.closeSync();}
}

// Internal trusted source composition, never a callback from an external client.
// Endpoint owner checks/JSON budget precede this call. No provider is invoked.
export function reclaimGatewayProviderJournalWriter(options) {
  const {durable_state, selected, expected_inspection, verify_selection} = options;
  if (process.platform !== 'linux') fail('platform-unsupported');
  if (!validGatewayProviderDurableState(durable_state)) fail('selection-invalid');
  const root = durable_state.state_dir, socketPath = selected.value.socket_path;
  let fences = [], archive = null, touched = false;
  const inspection = () => inspectGatewayProviderJournalRecovery(options);
  try {
    verify_selection();
    const initial = inspection();
    if (!eligible(initial)) fail('ineligible');
    if (canonicalJson(initial) !== canonicalJson(expected_inspection)) fail('snapshot-mismatch');
    const directory = lstatSync(root), socket = captureProviderSocketIdentity(socketPath);
    if (directory.dev !== socket.directory.dev) fail('cross-device');
    const lockPath = join(root, 'provider-writer.lock'), journalPath = join(root, 'provider-requests.jsonl');
    const lock = readProviderEvidence(lockPath, 4096), journal = readProviderEvidence(journalPath, 8 * 1024 * 1024);
    const witness = readProviderSocketWitness(root), marker = JSON.parse(lock.bytes);
    if (!providerWriterBindingMatches(marker, {selection_digest: selected.selection_digest, selection_sha256: selected.selection_sha256,
      backend_agent: selected.value.backend_agent, binding_digest: durable_state.binding_digest})
      || witness.value.writer_sha256 !== initial.writer_sha256 || witness.value.selection_digest !== selected.selection_digest
      || witness.value.selection_sha256 !== selected.selection_sha256 || witness.value.binding_digest !== durable_state.binding_digest
      || canonicalJson(witness.value.socket) !== canonicalJson(socket.value)
      || hashProviderEvidence(lock.bytes) !== initial.writer_sha256 || hashProviderEvidence(journal.bytes) !== initial.journal_sha256) fail('witness-mismatch');
    archiveBudget(root);
    const archiveId = randomBytes(16).toString('hex');
    const transaction = createProviderRecoveryTransaction({archive_id: archiveId, selected, durable_state,
      initial, directory, socket, journal, lock, witness});
    fences.push(acquireProviderRecoveryFence(providerRecoveryStateFence(root), {transaction, role: 'state'}));
    fences.push(acquireProviderRecoveryFence(providerRecoverySocketFence(socketPath), {transaction, role: 'socket'}));
    const current = inspection();
    if (!eligible(current) || canonicalJson(current) !== canonicalJson(initial)) fail('snapshot-mismatch');
    const check = (linked = false) => {
      verify_selection(); for (const fence of fences) fence.verify();
      const parent = lstatSync(root), socketParent = lstatSync(dirname(socketPath));
      if (!sameRecoveryOwner(parent, directory) || !parent.isDirectory() || !privateRecoveryOwner(parent) || realpathSync(root) !== root
        || !sameRecoveryOwner(socketParent, socket.directory) || !socketParent.isDirectory()
        || !privateRecoveryOwner(socketParent) || realpathSync(dirname(socketPath)) !== dirname(socketPath)) fail('owner-changed');
      const currentLock = lstatSync(lockPath), currentSocket = lstatSync(socketPath);
      if (!currentLock.isFile() || !currentSocket.isSocket() || !privateRecoveryOwner(currentLock) || !privateRecoveryOwner(currentSocket)
        || !sameRecoveryOwner(currentLock, lock.info) || !sameRecoveryOwner(currentSocket, socket.info)
        || currentLock.nlink !== (linked ? 2 : 1) || currentSocket.nlink !== (linked ? 2 : 1)
        || currentLock.size !== lock.info.size || currentLock.mtimeMs !== lock.info.mtimeMs) fail('owner-changed');
      const actualJournal = readProviderEvidence(journalPath, 8 * 1024 * 1024), actualWitness = readProviderSocketWitness(root);
      if (!sameRecoveryOwner(actualJournal.info, journal.info) || hashProviderEvidence(actualJournal.bytes) !== initial.journal_sha256
        || !sameRecoveryOwner(actualWitness.info, witness.info) || hashProviderEvidence(actualWitness.bytes) !== hashProviderEvidence(witness.bytes)
        || observeProviderWriterIdentity(marker) !== 'dead-at-inspection') fail('owner-changed');
    };
    check();
    archive = join(root, 'provider-recovery-' + archiveId);
    mkdirSync(archive, {mode: 0o700}); touched = true;
    const archiveOwner = lstatSync(archive);
    if (!archiveOwner.isDirectory() || !privateRecoveryOwner(archiveOwner) || realpathSync(archive) !== archive) fail('owner-changed');
    syncRecoveryDirectory(root, directory);
    writeProviderEvidence(join(archive, 'transaction.json'), Buffer.from(canonicalJson(transaction) + '\n'));
    syncRecoveryDirectory(archive, archiveOwner);
    writeProviderEvidence(join(archive, 'provider-requests.jsonl'), journal.bytes);
    writeProviderEvidence(join(archive, 'provider-socket-owner.json'), witness.bytes);
    writeProviderEvidence(join(archive, 'inspection.json'), Buffer.from(canonicalJson(initial) + '\n'));
    syncRecoveryDirectory(archive, archiveOwner); check();
    // Exclusive hard links cannot overwrite an archive entry. Original names
    // are unlinked only under the cooperating state/socket fences after checks.
    linkSync(lockPath, join(archive, 'provider-writer.lock'));
    linkSync(socketPath, join(archive, 'provider.sock'));
    check(true); syncRecoveryDirectory(archive, archiveOwner);
    if (!sameRecoveryOwner(lstatSync(join(archive, 'provider-writer.lock')), lock.info)
      || !sameRecoveryOwner(lstatSync(join(archive, 'provider.sock')), socket.info)) fail('owner-changed');
    unlinkSync(socketPath); syncRecoveryDirectory(dirname(socketPath), socket.directory);
    const namedLock = lstatSync(lockPath), namedWitness = readProviderSocketWitness(root);
    if (!sameRecoveryOwner(namedLock, lock.info) || namedLock.nlink !== 2
      || !sameRecoveryOwner(namedWitness.info, witness.info)) fail('owner-changed');
    for (const fence of fences) fence.verify(); verify_selection();
    unlinkSync(lockPath); unlinkSync(providerSocketWitnessPath(root)); syncRecoveryDirectory(root, directory);
    const preserved = readProviderEvidence(journalPath, 8 * 1024 * 1024);
    if (!sameRecoveryOwner(preserved.info, journal.info) || hashProviderEvidence(preserved.bytes) !== initial.journal_sha256) fail('owner-changed');
    const result = freezeResult({schema_version: 'are.gateway-provider-reclamation/v1', status: 'reclaimed', archive_id: archiveId,
      selection_digest: selected.selection_digest, selection_sha256: selected.selection_sha256,
      binding_digest: durable_state.binding_digest, journal_sha256: initial.journal_sha256,
      writer_sha256: initial.writer_sha256, record_count: initial.record_count,
      retained_result_bytes: initial.retained_result_bytes, provider_redispatch_allowed: false,
      qualification: 'unqualified', authority_effect: 'none'});
    // This persisted record proves archival, not successful fence release.
    // Only the returned receipt below reports the completed operation.
    writeProviderEvidence(join(archive, 'result.json'), Buffer.from(canonicalJson({...result, status: 'archived'}) + '\n'));
    syncRecoveryDirectory(archive, archiveOwner);
    for (const fence of fences) fence.release(); fences = [];
    return result;
  } catch (error) {
    for (const fence of fences) {try {touched ? fence.retain() : fence.release();} catch { /* Keep an uncertain fence. */ }}
    if (error.message?.startsWith('gateway.provider-')) throw error;
    fail(archive ? 'uncertain' : 'refused');
  }
}

// Open Questions: hostile same-user TOCTOU (no inode-CAS unlink), mixed old
// unfenced writers, partial recovery/crashed fences, Windows and unknown outcome
// reconciliation remain unqualified. No automatic retry or rollback after effects.
