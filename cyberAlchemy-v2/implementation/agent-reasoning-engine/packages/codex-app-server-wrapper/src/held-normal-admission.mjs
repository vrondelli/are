// Closed integrity records for the existing owner transition. These records
// cannot mint live ownership, acknowledge a receiver or authorize any effect.
import {digestValue, freezeResult} from './canonical.mjs';
import {plainOriginData} from './private-origin-association.mjs';
import {validHeldControllerAdoptionCommit} from './held-reconnect-transaction.mjs';

const common = ['transaction_id', 'quarantine_id', 'process_digest', 'connection_epoch_digest',
  'candidate_private_record_digest', 'qualification_digest', 'controller_id'];
const hashes = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const exact = (value, keys) => plainOriginData(value) && value && typeof value === 'object'
  && !Array.isArray(value) && Reflect.ownKeys(value).length === keys.length
  && keys.every(key => Object.hasOwn(value, key));
const intentKeys = ['schema_version', ...common, 'adoption_commit_digest', 'ledger_owner_digest',
  'private_process_digest', 'release_causes', 'historical', 'admission', 'authority_effect', 'intent_digest'];
const commitKeys = ['schema_version', ...common, 'intent_digest', 'known_private_settlement',
  'known_ledger_transfer', 'historical', 'admission', 'authority_effect', 'acknowledgement_digest'];

function sealValid(value, keys, schema, digestKey, admission) {
  if (!exact(value, keys) || value.schema_version !== schema || value.admission !== admission
    || value.historical !== true || value.authority_effect !== 'none' || !hashes(value[digestKey])) return false;
  const {[digestKey]: ignored, ...material} = value;
  return common.every(key => hashes(value[key])) && digestValue(material) === value[digestKey];
}
export function validHeldNormalAdmissionIntent(value, row) {
  try {
    return sealValid(value, intentKeys, 'are.held-normal-admission-intent/v1', 'intent_digest', 'admission-pending')
      && plainOriginData(row) && validHeldControllerAdoptionCommit(row.adoption?.commit, row.adoption?.intent, row)
      && common.every(key => value[key] === row.adoption.commit[key])
      && value.adoption_commit_digest === row.adoption.commit.adoption_commit_digest
      && value.private_process_digest === row.commit.private_process_digest && hashes(value.ledger_owner_digest)
      && Array.isArray(value.release_causes) && value.release_causes.length >= 2 && value.release_causes.length <= 5
      && value.release_causes.every(cause => ['held-quarantine-binding', 'qualification-in-flight',
        'restored-accepted-history', 'restored-retired-history', 'restored-qualified-history'].includes(cause))
      && value.release_causes.includes('held-quarantine-binding') && value.release_causes.includes('qualification-in-flight')
      && digestValue(value.release_causes) === digestValue([...new Set(value.release_causes)].sort());
  } catch {return false;}
}
export function materializeHeldNormalAdmissionIntent(row, ledgerDigest, releaseCauses) {
  const material = {schema_version: 'are.held-normal-admission-intent/v1',
    ...Object.fromEntries(common.map(key => [key, row.adoption.commit[key]])),
    adoption_commit_digest: row.adoption.commit.adoption_commit_digest, ledger_owner_digest: ledgerDigest,
    private_process_digest: row.commit.private_process_digest, release_causes: releaseCauses,
    historical: true, admission: 'admission-pending', authority_effect: 'none'};
  const value = {...material, intent_digest: digestValue(material)};
  if (!validHeldNormalAdmissionIntent(value, row)) throw Error('gateway.normal-admission-intent-invalid');
  return freezeResult(value);
}
export function validHeldNormalAdmissionCommit(value, intent, row) {
  try {
    return sealValid(value, commitKeys, 'are.held-normal-admission-commit/v1', 'acknowledgement_digest', 'admitted')
      && validHeldNormalAdmissionIntent(intent, row) && common.every(key => value[key] === intent[key])
      && value.intent_digest === intent.intent_digest && value.known_private_settlement === true
      && value.known_ledger_transfer === true;
  } catch {return false;}
}
export function materializeHeldNormalAdmissionCommit(intent, row) {
  const material = {schema_version: 'are.held-normal-admission-commit/v1',
    ...Object.fromEntries(common.map(key => [key, intent[key]])), intent_digest: intent.intent_digest,
    known_private_settlement: true, known_ledger_transfer: true,
    historical: true, admission: 'admitted', authority_effect: 'none'};
  const value = {...material, acknowledgement_digest: digestValue(material)};
  if (!validHeldNormalAdmissionCommit(value, intent, row)) throw Error('gateway.normal-admission-commit-invalid');
  return freezeResult(value);
}

// Open Questions: native acceptance and managed transport qualification are
// owned by the finishing DAG, not proved by these historical integrity rows.
