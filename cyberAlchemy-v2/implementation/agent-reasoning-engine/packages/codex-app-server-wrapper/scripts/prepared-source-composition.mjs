// DEFAULT-OFF source-checkout fixture evidence; not an installed artifact or
// an execution trace. Reuse product-owned closure and test ownership rules.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {materializeProductClosure,packagedProductPath,productRoot} from '../../../src/product.mjs';
import {materializeProductTestPlan} from '../../../src/product-test-plan.mjs';
import {FINISHING_PLAN_SOURCE_REFS,readFinishingSource} from '../../../src/finishing-baseline.mjs';
import {installedSuccessorBinaryExpectation,INSTALLED_SUCCESSOR_VERSION} from '../src/installed-successor-binding.mjs';
import {OWNER_BOUND_CONTEXT_DELIVERY_SCHEMA} from '../../context-basis-runtime/index.mjs';
import {COMPACT_NATIVE_CONTEXT_SCHEMA} from '../src/compact-native-context-framing.mjs';
import {digestValue} from '../src/canonical.mjs';
import {preparedOwnerTextCanarySelection} from './prepared-hooks-cli-journey.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const CODEX='packages/codex-app-server-wrapper';
const PROFILE=`${CODEX}/profiles/repository-codex-0162-alpha17.candidate.json`;
const PLAN='packages/dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json';
const DRIVER=`${CODEX}/scripts/hosted-hook-denial-canary.mjs`;
const closureOptions=Object.freeze({include:['codex-app-server-wrapper']});

function ownerTextSelection(args){
  assert.equal(preparedOwnerTextCanarySelection(args,'linux'),true,
    'source-composition.owner-text-selection-required');
  return Object.freeze({schema_version:'are.prepared-owner-text-source-selection/v1',
    canary_arguments:Object.freeze([...args]),required_managed_flag:'--hook-owner-text-context',
    context_delivery_representation:'owner-text/v1',context_delivery_schema:OWNER_BOUND_CONTEXT_DELIVERY_SCHEMA,
    native_framing_schema:COMPACT_NATIVE_CONTEXT_SCHEMA});
}
function requireManifestSelection(manifest){
  assert.ok(['are.prepared-source-composition/v1','are.prepared-source-composition/v2'].includes(manifest?.schema_version),
    'source-composition.capture-required');
  if(manifest.schema_version==='are.prepared-source-composition/v1'){
    assert.equal(Object.hasOwn(manifest,'execution_selection'),false,'source-composition.legacy-selection-mixed');
    return null;
  }
  const expected=ownerTextSelection(manifest.execution_selection?.canary_arguments);
  assert.deepEqual(manifest.execution_selection,expected,'source-composition.owner-text-selection-drift');
  return expected;
}

export function preparedSourceCompositionSelection(args,platform=process.platform){
  if(!args?.includes('--prepared-source-composition'))return false;
  assert.deepEqual(args,['--prepared-source-composition','--origin-associations','--history-recovery'],
    'source-composition.exact-selection-required');
  assert.equal(platform,'linux','source-composition.linux-only');return true;
}

function entry(closure,relative){
  const path=packagedProductPath(join(productRoot,relative));
  const file=closure.files.find(row=>row.path===path);
  assert.ok(file && !file.link_target,'source-composition.required-source-missing');return file;
}
function readBound(closure,relative){
  const file=entry(closure,relative),bytes=readFileSync(join(productRoot,relative));
  assert.equal(bytes.length,file.bytes,'source-composition.data-size-drift');
  assert.equal(hash(bytes),file.sha256,'source-composition.data-digest-drift');return bytes;
}

export function capturePreparedSourceComposition({selected_profile_bytes,executable_identity,owner_text_canary_arguments=null}={}){
  assert.ok(Buffer.isBuffer(selected_profile_bytes),'source-composition.disposable-profile-bytes-required');
  const selection=owner_text_canary_arguments===null?null:ownerTextSelection(owner_text_canary_arguments);
  assert.ok(executable_identity?.ok===true && executable_identity.observed_sha256===installedSuccessorBinaryExpectation.sha256
    && executable_identity.platform==='linux' && executable_identity.binary_invocation_attempted===false
    && executable_identity.evidence_kind==='bounded-descriptor-prelaunch'
    && executable_identity.later_execution_identity==='not-locked'
    && executable_identity.native_behavior_qualified===false && executable_identity.authority_effect==='none',
    'source-composition.existing-prelaunch-guard-required');
  const runtime=materializeProductClosure(closureOptions);
  const tests=materializeProductClosure({...closureOptions,test_sources:true});
  const {runtime_suites,...testPlan}=materializeProductTestPlan({...closureOptions,test_sources:true});
  assert.equal(testPlan.source_closure_digest,tests.closure_digest,'source-composition.test-plan-drift');
  assert.deepEqual(testPlan.unowned_test_files,[],'source-composition.unowned-tests');
  const profileBytes=readBound(runtime,PROFILE),profile=JSON.parse(profileBytes);
  assert.equal(profile.protocol_binding.observed_codex_version,INSTALLED_SUCCESSOR_VERSION);
  assert.equal(profile.context_projection.max_inline_bytes,32768);
  if(selection)assert.equal(profile.context_projection.native_context_chunks,true,
    'source-composition.owner-text-native-framing-required');
  profile.context_projection.lossless_delivery_projection=true;
  assert.deepEqual(JSON.parse(selected_profile_bytes),profile,'source-composition.disposable-profile-drift');
  const planBytes=readBound(runtime,PLAN),plan=JSON.parse(planBytes);
  assert.equal(plan.feature_obligations.length,35);assert.equal(plan.unresolved_decisions.length,11);
  assert.equal(plan.source_refs.length,12);
  // Context documents are not necessarily product runtime/test sources. Bind
  // their exact existing owner allowlist separately; do not invent discovery
  // rules or promote optional UI sources into the selected runtime closure.
  assert.deepEqual(plan.source_refs.map(row=>row.source_ref).sort(),[...FINISHING_PLAN_SOURCE_REFS].sort(),
    'source-composition.plan-source-set-drift');
  const planSources=plan.source_refs.map(source=>{
    const bytes=readFinishingSource(`repo:${source.source_ref}`),sha256=hash(bytes);
    assert.equal(sha256,source.source_digest,'source-composition.plan-source-drift');
    return {source_ref:source.source_ref,bytes:bytes.length,sha256};
  });
  return Object.freeze({schema_version:selection?'are.prepared-source-composition/v2':'are.prepared-source-composition/v1',
    ...(selection?{execution_selection:selection}:{}),
    runtime_source_closure:runtime,test_source_closure:tests,test_plan:testPlan,
    driver:entry(tests,DRIVER),plan_selection:entry(runtime,PLAN),plan_sources:planSources,
    base_profile:entry(runtime,PROFILE),
    selected_profile:{sha256:hash(selected_profile_bytes),bytes:selected_profile_bytes.length,
      derivation:'source-profile-with-explicit-disposable-lossless-delivery'},
    backend_prelaunch:executable_identity,node:{version:process.version,executable:process.execPath,content_identity_qualified:false},
    artifact_sha256:null,test_plan_executed:false,runtime_execution_trace_qualified:false,
    installed_product_qualified:false,product_qualified:false,authority_effect:'none'});
}

export function requirePreparedSourceCompositionStable(before,after,{owner_text_canary_arguments=null}={}){
  const selection=requireManifestSelection(before);
  requireManifestSelection(after);
  assert.equal(after.schema_version,before.schema_version,'source-composition.capture-required');
  const expected=owner_text_canary_arguments===null?null:ownerTextSelection(owner_text_canary_arguments);
  assert.deepEqual(selection,expected,'source-composition.expected-selection-mismatch');
  assert.deepEqual(after,before,'source-composition.before-after-drift');
  return Object.freeze({schema_version:selection?'are.prepared-source-composition-observation/v2':'are.prepared-source-composition-observation/v1',
    ...(selection?{execution_selection_digest:digestValue(selection),
      context_delivery_representation:selection.context_delivery_representation}:{}),
    source_stable:true,runtime_source_closure_digest:before.runtime_source_closure.closure_digest,
    test_source_closure_digest:before.test_source_closure.closure_digest,test_plan_digest:before.test_plan.plan_digest,
    selected_profile_sha256:before.selected_profile.sha256,backend_sha256:before.backend_prelaunch.observed_sha256,
    driver_sha256:before.driver.sha256,artifact_sha256:null,test_plan_executed:false,
    runtime_execution_trace_qualified:false,installed_product_qualified:false,product_qualified:false,authority_effect:'none'});
}

export function persistPreparedSourceComposition(manifest){
  requireManifestSelection(manifest);
  const directory=mkdtempSync(join(tmpdir(),'are-source-composition-evidence-'));
  const path=join(directory,'source-composition.json'),bytes=Buffer.from(JSON.stringify(manifest)+'\n');
  writeFileSync(path,bytes,{mode:0o600,flag:'wx'});
  return Object.freeze({path,sha256:hash(bytes),bytes:bytes.length,evidence_only:true,authority_effect:'none'});
}
