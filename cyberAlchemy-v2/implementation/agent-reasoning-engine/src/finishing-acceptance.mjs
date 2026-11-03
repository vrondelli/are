import {canonicalJson, deepFreeze, sha256HexText} from '../packages/intent-route-resolver/index.mjs';
const digest = value => sha256HexText(canonicalJson(value));
const hash = value => /^[a-f0-9]{64}$/u.test(value ?? '');
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join(',') === [...keys].sort().join(',');
const titles = [
  'DSH controlled ingress', 'Codex controlled ingress', 'Advertised input mediation', 'Writer and identity negatives',
  'Adapter control claims', 'Complete objective and requirements', 'Edited input episode attribution', 'Restart and transitions',
  'Lossless bounded context wire', 'Observe feedback and scoped reuse', 'Supplied evidence settlement', 'Invalid evidence refusal',
  'Evolution recovery', 'Seven-screen nonblank journey', 'Independent degraded screens', 'Orb placement and skins',
  'Native accessibility', 'Closed dashboard traffic', 'Owned process-loss recovery', 'Uncertain ACK and storage faults',
  'Whole-process resource budgets', 'Bounded retention', 'Installation without checkout', 'Upgrade restore rollback',
  'Uninstall and retained state', 'Privilege and renderer boundaries', 'Final security and notices',
  'Complete selected test ownership', 'Immutable successor reconstruction',
];
export const FINISHING_ACCEPTANCE_CASES = deepFreeze(titles.map((title, i) => ({
  case_id: `AT-${String(i + 1).padStart(2, '0')}`, title,
  client: i === 0 ? 'dsh' : i === 1 ? 'codex' : 'both',
  evidence_level: i < 13 ? 'native-harness' : i < 18 ? 'native-gui' : i < 22 ? 'physical-runtime'
    : i < 25 ? 'installed-lifecycle' : i < 27 ? 'security-reviewed' : 'product-composed',
})));
const tupleKeys = ['tuple_id','client','os','backend_sha256','profile_sha256','artifact_sha256','source_closure_digest'];
function validTuple(tuple) {
  return exact(tuple, tupleKeys) && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/u.test(tuple.tuple_id)
    && ['codex','dsh'].includes(tuple.client) && ['linux','windows-native','windows-wsl'].includes(tuple.os)
    && tupleKeys.slice(3).every(key => hash(tuple[key]));
}
export function materializeFinishingAcceptanceMatrix(tuples) {
  if (!Array.isArray(tuples) || !tuples.length || tuples.length > 16 || !tuples.every(validTuple)
    || new Set(tuples.map(t => t.tuple_id)).size !== tuples.length) throw Error('acceptance.tuples-invalid');
  const selected = [...tuples].sort((a,b) => a.tuple_id.localeCompare(b.tuple_id));
  const material = {schema_version:'are.finishing-acceptance-matrix/v1',
    support_contract:{required_platform_families:['linux','windows'],required_clients:['codex','dsh']},tuples:selected,
    required_cases:selected.flatMap(tuple => FINISHING_ACCEPTANCE_CASES.filter(c => c.client === 'both' || c.client === tuple.client)
      .map(c => ({case_id:c.case_id, tuple_id:tuple.tuple_id, evidence_level:c.evidence_level}))), authority_effect:'none'};
  return deepFreeze({...material,matrix_digest:digest(material)});
}
export function verifyFinishingAcceptanceMatrix(matrix) {
  try {
    const expected = materializeFinishingAcceptanceMatrix(matrix?.tuples);
    return {ok:canonicalJson(expected) === canonicalJson(matrix), reason_codes:canonicalJson(expected) === canonicalJson(matrix)
      ? [] : ['acceptance.matrix-invalid']};
  } catch {return {ok:false,reason_codes:['acceptance.matrix-invalid']};}
}
// Exact identity and claim-ceiling checks. Receipt content is caller evidence;
// hashes are integrity bindings, not authentication or permission to run tests.
export function verifyFinishingAcceptance(matrix, receipts) {
  const checked = verifyFinishingAcceptanceMatrix(matrix), reasons = [...checked.reason_codes];
  if (!checked.ok) return deepFreeze({status:'BLOCK',reason_codes:reasons,product_qualified:false,authority_effect:'none'});
  for (const platform of matrix.support_contract.required_platform_families)
    for (const client of matrix.support_contract.required_clients)
      if (!matrix.tuples.some(t => t.client === client && (t.os === 'linux' ? 'linux' : 'windows') === platform))
        reasons.push('acceptance.advertised-platform-client-missing');
  if (!Array.isArray(receipts) || receipts.length !== matrix.required_cases.length) reasons.push('acceptance.case-coverage-incomplete');
  const rows = Array.isArray(receipts) ? receipts : [], seen = new Set();
  for (const row of rows) {
    const keys = ['schema_version','case_id','tuple_id','tuple_digest','matrix_digest','status','evidence_level','evidence_refs','cleanup','authority_effect'];
    if (!exact(row,keys)) {reasons.push('acceptance.receipt-invalid');continue;}
    const key = `${row.tuple_id}/${row.case_id}`;
    const expected = matrix.required_cases.find(c => c.tuple_id === row.tuple_id && c.case_id === row.case_id);
    const tuple = matrix.tuples.find(t => t.tuple_id === row.tuple_id);
    if (!expected || seen.has(key)) reasons.push('acceptance.case-unexpected-or-duplicate');
    seen.add(key);
    if (row.schema_version !== 'are.finishing-acceptance-case/v1' || row.matrix_digest !== matrix.matrix_digest
      || !tuple || row.tuple_digest !== digest(tuple) || row.authority_effect !== 'none') reasons.push('acceptance.identity-mismatch');
    if (row.status !== 'PASS' || row.cleanup !== 'confirmed') reasons.push('acceptance.required-case-unresolved');
    if (row.evidence_level !== expected?.evidence_level) reasons.push('acceptance.evidence-level-mismatch');
    if (!Array.isArray(row.evidence_refs) || !row.evidence_refs.length || row.evidence_refs.length > 32
      || new Set(row.evidence_refs).size !== row.evidence_refs.length || !row.evidence_refs.every(ref => /^sha256:[a-f0-9]{64}$/u.test(ref)))
      reasons.push('acceptance.evidence-missing');
  }
  for (const required of matrix.required_cases) if (!seen.has(`${required.tuple_id}/${required.case_id}`)) reasons.push('acceptance.required-case-missing');
  return deepFreeze({status:reasons.length ? 'BLOCK':'PASS',reason_codes:[...new Set(reasons)].sort(),
    matrix_digest:matrix.matrix_digest,required_cases:matrix.required_cases.length,product_qualified:false,authority_effect:'none'});
}
