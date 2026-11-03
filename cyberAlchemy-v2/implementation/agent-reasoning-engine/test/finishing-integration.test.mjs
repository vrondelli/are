import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {canonicalJson, sha256HexText} from '../packages/intent-route-resolver/index.mjs';
import {COMPANION_TEST_SOURCE_OPTIONS, COMPANION_RUNTIME_SOURCE_OPTIONS, materializeProductClosure, validateProductProfile} from '../src/product.mjs';
import {materializeProductTestPlan} from '../src/product-test-plan.mjs';
import {parseProductTestArguments, productTestArguments, readProductTestAccounting, verifyProductTestAccounting} from '../src/product-test-accounting.mjs';
import {FINISHING_ACCEPTANCE_CASES, materializeFinishingAcceptanceMatrix, verifyFinishingAcceptance} from '../src/finishing-acceptance.mjs';
import {materializeProductCandidate, productCandidatePaths, productCandidateSelection, parseProductFreezeArguments,
  projectProductTestResult, materializeProductTestReceipt, materializeFailureLearningCanaryEvidence,
  verifyProductCandidate, verifyProductTestReceipt} from '../src/product-candidate.mjs';
import {runIsolatedProductTests} from '../src/product-isolation.mjs';
const digest = value => sha256HexText(canonicalJson(value));
const counts = {tests:1,passed:1,failed:0,cancelled:0,skipped:0,todo:0,filtered:0};
const tap = values => Object.entries(values).filter(([key])=>key!=='filtered').map(([key,value])=>`# ${key==='passed'?'pass':key==='failed'?'fail':key} ${value}`).join('\n');

test('finishing source/test composition owns Companion, Cargo and supplied evidence without research admission',()=>{
  const runtime=materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS);
  const closure=materializeProductClosure(COMPANION_TEST_SOURCE_OPTIONS),plan=materializeProductTestPlan(COMPANION_TEST_SOURCE_OPTIONS);
  assert.equal(closure.mode,'product'); assert.equal(closure.test_sources,true);
  assert.equal(closure.selection.includes('evolution-runtime'),false);
  assert.ok(closure.selection.includes('desktop-companion'));
  assert.equal(plan.unowned_test_files.length,0);
  assert.ok(plan.suites.find(s=>s.target_id==='component:desktop-companion').test_refs.length>0);
  assert.equal(plan.suites.filter(s=>s.target_id.startsWith('component:desktop-companion:cargo:')).length,2);
  const evolutionSuite=plan.suites.find(s=>s.target_id==='component:evolution-supplied-evidence-source');
  assert.equal(evolutionSuite.test_refs.length,11);
  assert.ok(evolutionSuite.test_refs.some(path=>path.endsWith('/test/operational-selection-v1.test.mjs')));
  assert.ok(runtime.files.some(row=>row.path.endsWith('/evolution-runtime/src/operational-selection-v1.mjs')));
  assert.equal(runtime.files.some(row=>row.path.endsWith('/evolution-runtime/test/protocol-v1.test.mjs')),false);
  assert.ok(!closure.files.some(row=>row.path.endsWith('/evolution-runtime/bin/research-dag.mjs')));
  assert.notEqual(runtime.closure_digest,closure.closure_digest);
  assert.throws(()=>materializeProductClosure({test_sources:'yes'}),/test-source-selection-invalid/u);
});
test('test-source file contracts reject escaping and malformed selections',()=>{
  const profile=JSON.parse(readFileSync(new URL('../product.json',import.meta.url)));
  for(const value of [['../private.mjs'],['/private.mjs'],[],['test/a.mjs','test/a.mjs'],'all']){
    const p=structuredClone(profile);p.components.find(c=>c.component_id==='evolution-supplied-evidence-source').test_source_files=value;
    assert.equal(validateProductProfile(p).status,'FAIL');
  }
  const p=structuredClone(profile),view=p.components.find(c=>c.component_id==='evolution-supplied-evidence-source');
  view.export_source_files=[view.test_source_files[0]];
  assert.equal(validateProductProfile(p).status,'FAIL','public exports cannot bypass explicit test-source selection');
});
test('test composition arguments roundtrip explicitly across isolation',()=>{
  assert.deepEqual(parseProductTestArguments(productTestArguments(COMPANION_TEST_SOURCE_OPTIONS)),COMPANION_TEST_SOURCE_OPTIONS);
  for(const args of [['--include'],['--include','../private'],['--include','dsh-gateway-backend-adapter','--include','dsh-gateway-backend-adapter'],['--test-sources','--test-sources'],['--unknown']])
    assert.throws(()=>parseProductTestArguments(args));
  assert.throws(()=>runIsolatedProductTests({closure:materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS)}),/COMPOSITION_MISMATCH/u,
    'wrong isolation composition is rejected before copying files or launching tests');
});
test('Node TAP accounting is complete and retains skip/TODO/cancel instead of exit-zero green',()=>{
  assert.deepEqual(readProductTestAccounting('node-test',tap(counts)),counts);
  assert.equal(verifyProductTestAccounting(counts).status,'PASS');
  for(const key of ['skipped','todo','cancelled','failed']){
    const c={...counts,tests:2,[key]:1};
    assert.equal(verifyProductTestAccounting(readProductTestAccounting('node-test',tap(c))).status,'BLOCK');
  }
  assert.equal(readProductTestAccounting('node-test',tap(counts)+'\n# tests 1'),null);
  assert.equal(readProductTestAccounting('node-test',''),null);
  assert.equal(verifyProductTestAccounting({...counts,tests:0,passed:0}).status,'BLOCK');
  assert.equal(verifyProductTestAccounting({...counts,tests:2}).status,'BLOCK');
});
test('Cargo and Python account ignored, filtered and expected-failure cases honestly',()=>{
  const cargo=readProductTestAccounting('cargo-test','test result: ok. 3 passed; 0 failed; 1 ignored; 0 measured; 2 filtered out\ntest result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out');
  assert.deepEqual(cargo,{...counts,tests:4,passed:3,skipped:1,filtered:2});assert.equal(verifyProductTestAccounting(cargo).status,'BLOCK');
  const python=readProductTestAccounting('python-unittest','','Ran 5 tests in 0.2s\n\nOK (skipped=1, expected failures=1)\n');
  assert.deepEqual(python,{...counts,tests:5,passed:3,skipped:1,todo:1});assert.equal(verifyProductTestAccounting(python).status,'BLOCK');
  assert.equal(readProductTestAccounting('cargo-test','running 3 tests'),null);
  assert.equal(readProductTestAccounting('python-unittest','','Ran 1 test in 0.2s\nOK\n').passed,1);
});

function acceptanceFixture(sourceDigest){
  const tuples=['linux','windows-native'].flatMap(os=>['codex','dsh'].map(client=>({tuple_id:`${os}-${client}-fixture`,client,os,backend_sha256:'a'.repeat(64),
    profile_sha256:'b'.repeat(64),artifact_sha256:'c'.repeat(64),source_closure_digest:sourceDigest})));
  const matrix=materializeFinishingAcceptanceMatrix(tuples);
  const receipts=matrix.required_cases.map(c=>({schema_version:'are.finishing-acceptance-case/v1',...c,
    tuple_digest:digest(tuples.find(t=>t.tuple_id===c.tuple_id)),matrix_digest:matrix.matrix_digest,status:'PASS',
    evidence_refs:['sha256:'+'d'.repeat(64)],cleanup:'confirmed',authority_effect:'none'}));
  return {matrix,receipts};
}
test('finite matrix retains all AT-01..29 and refuses missing, duplicate, skipped, wrong-tuple and offline-only evidence',()=>{
  assert.equal(FINISHING_ACCEPTANCE_CASES.length,29);
  const {matrix,receipts}=acceptanceFixture('e'.repeat(64));assert.equal(matrix.required_cases.length,112);
  assert.equal(verifyFinishingAcceptance(matrix,receipts).status,'PASS');
  assert.equal(verifyFinishingAcceptance(matrix,receipts).product_qualified,false,'fixture integrity does not qualify a product');
  for(const patch of [{status:'SKIP'},{status:'TODO'},{status:'CANCELLED'},{cleanup:'unknown'},{evidence_level:'offline-fixture'},
    {tuple_digest:'f'.repeat(64)},{evidence_refs:[]},{authority_effect:'approved'}]){
    const changed=structuredClone(receipts);Object.assign(changed[0],patch);
    assert.equal(verifyFinishingAcceptance(matrix,changed).status,'BLOCK');
  }
  assert.equal(verifyFinishingAcceptance(matrix,receipts.slice(1)).status,'BLOCK');
  const duplicate=[...receipts];duplicate[1]=duplicate[0];assert.equal(verifyFinishingAcceptance(matrix,duplicate).status,'BLOCK');
  assert.equal(verifyFinishingAcceptance({...matrix,matrix_digest:'f'.repeat(64)},receipts).status,'BLOCK');
  const linuxOnly=materializeFinishingAcceptanceMatrix(matrix.tuples.filter(t=>t.os==='linux'));
  const linuxReceipts=receipts.filter(r=>r.tuple_id.startsWith('linux')).map(r=>({...r,matrix_digest:linuxOnly.matrix_digest}));
  assert.equal(verifyFinishingAcceptance(linuxOnly,linuxReceipts).status,'BLOCK','Linux alone cannot stand in for advertised Windows');
});
test('candidate selection protects020 and distinguishes runtime/test compositions',()=>{
  const selection={candidate_id:'ARE-PRODUCT-CANDIDATE-021',composition:COMPANION_TEST_SOURCE_OPTIONS};
  const candidate=materializeProductCandidate(selection);
  assert.equal(candidate.schema_version,'are.integrated-product-candidate/v2');
  assert.equal(verifyProductCandidate(candidate).status,'PASS');
  assert.equal(candidate.source_closure.closure_digest,materializeProductClosure(COMPANION_TEST_SOURCE_OPTIONS).closure_digest);
  assert.match(productCandidatePaths(selection).candidate_path,/product-candidate\.021\.json$/u);
  assert.match(productCandidatePaths(selection).receipt_path,/product-test-receipt\.021\.json$/u);
  assert.throws(()=>productCandidateSelection({composition:COMPANION_TEST_SOURCE_OPTIONS}),/historical-identity-protected/u);
  for(const args of [[],['--candidate-id','ARE-PRODUCT-CANDIDATE-020'],['--candidate-id','../../private']])assert.throws(()=>parseProductFreezeArguments(args));
  assert.equal(parseProductFreezeArguments(['--candidate-id','ARE-PRODUCT-CANDIDATE-021','--include','desktop-companion','--test-sources']).options.composition.test_sources,true);
  const changed=structuredClone(candidate);changed.selection.composition.test_sources=false;
  const {candidate_digest,...material}=changed;changed.candidate_digest=digest(material);
  assert.equal(verifyProductCandidate(changed).status,'BLOCK');
  assert.throws(()=>productCandidateSelection({candidate_id:'ARE-PRODUCT-CANDIDATE-021',composition:{include:['x','x']}}));
});

function canary(){return materializeFailureLearningCanaryEvidence({schema_version:'are.failure-learning-canary-result/v1',mode:'offline-fixture',status:'KEEP',
  baseline:{status:'FAIL',metrics:{stale_reuse_incidents:1}},treatment:{status:'PASS',metrics:{stale_reuse_incidents:0}},holdout:{status:'PASS'},
  comparison:{outcome:'KEEP'},learning_decision:{disposition:'candidate-supported'}});}
function evidence(candidate,change){
  const plan=materializeProductTestPlan(candidate.selection.composition);
  const result={schema_version:'are.product-test-result/v1',status:'PASS',product_id:candidate.product.product_id,product_version:candidate.product.version,
    source_closure_digest:candidate.source_closure.closure_digest,test_plan_digest:plan.plan_digest,execution_mode:'isolated-source-closure',
    total_test_files:plan.suites.reduce((n,s)=>n+s.test_refs.length,0),total_test_cases:plan.suites.length,
    results:plan.suites.map(s=>({target_ref:s.target_ref,target_id:s.target_id,runner:s.runner,test_files:s.test_refs.length,test_paths:s.test_refs,
      test_cases:1,accounting:counts,status:'PASS'}))};
  change?.(result);return projectProductTestResult(result);
}
test('successor receipt binds the exact composition, runner counts and required tuple evidence (fixture only)',()=>{
  const selection={candidate_id:'ARE-PRODUCT-CANDIDATE-021',composition:COMPANION_TEST_SOURCE_OPTIONS};
  const base=materializeProductCandidate(selection),{matrix,receipts}=acceptanceFixture(base.source_closure.closure_digest);
  const candidate=materializeProductCandidate({...selection,acceptance_matrix:matrix});
  const input={candidate,test_evidence:evidence(candidate),canary_evidence:canary(),acceptance_receipts:receipts};
  const receipt=materializeProductTestReceipt(input);
  assert.equal(receipt.status,'PASS',receipt.reason_codes.join(','));assert.equal(receipt.receipt_id,'ARE-PRODUCT-TEST-RECEIPT-021');
  assert.equal(receipt.product_qualified,false);assert.deepEqual(receipt.product_test_evidence.targets[0].accounting,counts);
  assert.equal(verifyProductTestReceipt(receipt,{candidate,canary_evidence:input.canary_evidence}).status,'PASS');
  assert.equal(materializeProductTestReceipt({...input,acceptance_receipts:[]}).status,'BLOCK');
  for(const change of [r=>{delete r.results[0].accounting;},r=>{r.results[0].accounting={...counts,tests:2,skipped:1};r.results[0].test_cases=2;r.total_test_cases++;},
    r=>{r.results[0].target_id='wrong-owner';},r=>{r.test_plan_digest='f'.repeat(64);},r=>{r.total_test_cases++;}])
    assert.equal(materializeProductTestReceipt({...input,test_evidence:evidence(candidate,change)}).status,'BLOCK');
  const changed=structuredClone(receipt);changed.acceptance_receipts[0].status='SKIP';const {receipt_digest,...material}=changed;changed.receipt_digest=digest(material);
  assert.equal(verifyProductTestReceipt(changed,{candidate,canary_evidence:input.canary_evidence}).status,'BLOCK','resealing is not acceptance');
  changed.schema_version='are.integrated-product-test-receipt/v1';
  const {receipt_digest:downgradedDigest,...downgradedMaterial}=changed;changed.receipt_digest=digest(downgradedMaterial);
  assert.equal(verifyProductTestReceipt(changed,{candidate,canary_evidence:input.canary_evidence}).status,'BLOCK','successor cannot downgrade to legacy receipt checks');
  const malformed=structuredClone(input.test_evidence);malformed.targets=[null];const {evidence_digest,...badMaterial}=malformed;malformed.evidence_digest=digest(badMaterial);
  assert.equal(materializeProductTestReceipt({...input,test_evidence:malformed}).status,'BLOCK');
  assert.equal(materializeProductTestReceipt({candidate:base,test_evidence:evidence(base),canary_evidence:canary()}).status,'BLOCK','Core/offline cannot freeze a finishing successor');
  const development=materializeProductCandidate({candidate_id:'ARE-PRODUCT-CANDIDATE-021',composition:{...COMPANION_TEST_SOURCE_OPTIONS,development:true}});
  assert.ok(materializeProductTestReceipt({candidate:development,test_evidence:evidence(development),canary_evidence:canary()})
    .reason_codes.includes('finishing.test-composition-incomplete'),'development mode cannot serve as the release workaround');
});
