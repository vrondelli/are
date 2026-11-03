import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,rmSync,statSync} from 'node:fs';
import {dirname} from 'node:path';
import test from 'node:test';
import {preparedSourceCompositionSelection,capturePreparedSourceComposition,
  requirePreparedSourceCompositionStable,persistPreparedSourceComposition} from '../scripts/prepared-source-composition.mjs';
import {installedSuccessorBinaryExpectation} from '../src/installed-successor-binding.mjs';
import {digestValue} from '../src/canonical.mjs';

const selectedArgs=['--prepared-source-composition','--origin-associations','--history-recovery'];
const clone=value=>JSON.parse(JSON.stringify(value));
// Supplied metadata is ONLY an offline fixture. The native driver, not these
// unit tests or the composition recorder, performs the actual executable read.
const guardFixture={ok:true,observed_sha256:installedSuccessorBinaryExpectation.sha256,platform:'linux',
  evidence_kind:'bounded-descriptor-prelaunch',binary_invocation_attempted:false,
  later_execution_identity:'not-locked',native_behavior_qualified:false,authority_effect:'none'};

test('composition fixture is default-off and accepts only its exact Linux journey',()=>{
  assert.equal(preparedSourceCompositionSelection([],'linux'),false);
  assert.equal(preparedSourceCompositionSelection(['--prepared-hooks-cli'],'linux'),false);
  assert.equal(preparedSourceCompositionSelection(selectedArgs,'linux'),true);
  for(const args of [[selectedArgs[0]],selectedArgs.slice(0,2),[...selectedArgs,'--restart-recovery'],
    [...selectedArgs,'--profile-owned-worker'],[...selectedArgs,selectedArgs[0]],['--prepared-hooks-cli',...selectedArgs],
    [...selectedArgs].reverse()])assert.throws(()=>preparedSourceCompositionSelection(args,'linux'),/source-composition/);
  for(const platform of ['win32','darwin'])assert.throws(()=>preparedSourceCompositionSelection(selectedArgs,platform),/linux-only/);
});

test('composition capture refuses absent profile bytes and invalid supplied guard metadata before discovery',()=>{
  assert.throws(()=>capturePreparedSourceComposition(),/profile-bytes-required/);
  for(const change of [{ok:false},{observed_sha256:'0'.repeat(64)},{platform:'win32'},
    {binary_invocation_attempted:true},{evidence_kind:'supplied-identity-comparison-only'},
    {later_execution_identity:'locked'},{native_behavior_qualified:true},{authority_effect:'grant'}]){
    assert.throws(()=>capturePreparedSourceComposition({selected_profile_bytes:Buffer.from('{}'),
      executable_identity:{...guardFixture,...change}}),/existing-prelaunch-guard-required/);
  }
});

test('offline composition reuses real product closures and owned test plan without asserting execution or installed acceptance',()=>{
  const source=JSON.parse(readFileSync(new URL('../profiles/repository-codex-0162-alpha17.candidate.json',import.meta.url)));
  source.context_projection.lossless_delivery_projection=true;
  const captured=capturePreparedSourceComposition({selected_profile_bytes:Buffer.from(JSON.stringify(source)),executable_identity:guardFixture});
  assert.equal(captured.runtime_source_closure.schema_version,'are.product-source-closure/v2');
  assert.equal(captured.runtime_source_closure.test_sources,undefined);
  assert.equal(captured.test_source_closure.test_sources,true);
  assert.equal(captured.test_plan.source_closure_digest,captured.test_source_closure.closure_digest);
  assert.deepEqual(captured.test_plan.unowned_test_files,[]);
  assert.equal(Object.hasOwn(captured.test_plan,'runtime_suites'),false);
  const suite=captured.test_plan.suites.find(row=>row.target_id==='component:codex-app-server-wrapper');
  assert.ok(suite.test_refs.some(path=>path.endsWith('/test/prepared-source-composition.test.mjs')));
  assert.ok(captured.driver.path.endsWith('/scripts/hosted-hook-denial-canary.mjs'));
  assert.ok(captured.runtime_source_closure.selection.includes('codex-app-server-wrapper'));
  assert.equal(captured.runtime_source_closure.selection.includes('desktop-companion'),false);
  assert.equal(captured.runtime_source_closure.files.some(row=>row.path.includes('/apps/desktop-companion/')),false);
  assert.equal(captured.artifact_sha256,null);assert.equal(captured.product_qualified,false);
  assert.equal(captured.runtime_execution_trace_qualified,false);assert.equal(captured.test_plan_executed,false);
  assert.equal(captured.node.content_identity_qualified,false);
  const stable=requirePreparedSourceCompositionStable(captured,clone(captured));
  assert.equal(stable.source_stable,true);assert.equal(stable.authority_effect,'none');
  // Equal before/after metadata is observational integrity, never an authority
  // check. Changing any captured field must invalidate that observation.
  for(const mutate of [v=>v.driver.sha256='f'.repeat(64),v=>v.test_plan.unowned_test_files.push('unowned'),
    v=>v.test_plan.suites.pop(),v=>v.runtime_source_closure.files.pop(),v=>v.test_source_closure.files[0].sha256='f'.repeat(64),
    v=>v.selected_profile.sha256='f'.repeat(64),v=>v.backend_prelaunch.observed_sha256='f'.repeat(64),
    v=>v.product_qualified=true,v=>v.artifact_sha256='f'.repeat(64),v=>v.node.version='invented']){
    const changed=clone(captured);mutate(changed);
    assert.throws(()=>requirePreparedSourceCompositionStable(captured,changed),/before-after-drift/);
  }
  assert.throws(()=>requirePreparedSourceCompositionStable(null,captured),/capture-required/);
  const artifact=persistPreparedSourceComposition(captured);
  try{
    const bytes=readFileSync(artifact.path);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),artifact.sha256);
    assert.equal(bytes.length,artifact.bytes);assert.deepEqual(JSON.parse(bytes),captured);
    assert.equal(statSync(artifact.path).mode&0o777,0o600);
    assert.equal(statSync(dirname(artifact.path)).mode&0o777,0o700);
    assert.equal(artifact.evidence_only,true);
  }finally{rmSync(dirname(artifact.path),{recursive:true});}
});

function disposableProfile(){
  const source=JSON.parse(readFileSync(new URL('../profiles/repository-codex-0162-alpha17.candidate.json',import.meta.url)));
  source.context_projection.lossless_delivery_projection=true;
  return source;
}
const ownerArgs=['--prepared-owner-text-hooks-cli','--origin-associations','--history-recovery'];
test('owner-text source capture binds actual product closures and a separately versioned explicit selection',()=>{
  const args=[...ownerArgs],profile=disposableProfile();
  const captured=capturePreparedSourceComposition({selected_profile_bytes:Buffer.from(JSON.stringify(profile)),
    executable_identity:guardFixture,owner_text_canary_arguments:args});
  assert.equal(captured.schema_version,'are.prepared-source-composition/v2');
  assert.deepEqual(captured.execution_selection,{schema_version:'are.prepared-owner-text-source-selection/v1',
    canary_arguments:ownerArgs,required_managed_flag:'--hook-owner-text-context',context_delivery_representation:'owner-text/v1',
    context_delivery_schema:'are.context-delivery-projection/v4',native_framing_schema:'are.native-context-manifest/v3'});
  args.push('--restart-recovery');
  assert.deepEqual(captured.execution_selection.canary_arguments,ownerArgs,'Capture neither freezes nor aliases caller argv.');
  assert.equal(captured.test_plan.source_closure_digest,captured.test_source_closure.closure_digest);
  assert.deepEqual(captured.test_plan.unowned_test_files,[]);
  for(const ending of ['/scripts/prepared-source-composition.mjs','/scripts/prepared-hooks-cli-journey.mjs',
    '/src/compact-native-context-framing.mjs'])assert.ok(captured.test_source_closure.files.some(row=>row.path.endsWith(ending)));
  const expected={owner_text_canary_arguments:ownerArgs};
  const stable=requirePreparedSourceCompositionStable(captured,clone(captured),expected);
  assert.throws(()=>requirePreparedSourceCompositionStable(captured,clone(captured)),/expected-selection-mismatch/);
  assert.equal(stable.schema_version,'are.prepared-source-composition-observation/v2');
  assert.equal(stable.execution_selection_digest,digestValue(captured.execution_selection));
  assert.equal(stable.context_delivery_representation,'owner-text/v1');
  assert.equal(stable.product_qualified,false);assert.equal(stable.installed_product_qualified,false);
  assert.equal(stable.test_plan_executed,false);assert.equal(stable.runtime_execution_trace_qualified,false);
  assert.equal(stable.artifact_sha256,null);
  const artifact=persistPreparedSourceComposition(captured);
  try{
    const bytes=readFileSync(artifact.path);
    assert.deepEqual(JSON.parse(bytes),captured);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),artifact.sha256);
    assert.equal(statSync(artifact.path).mode&0o777,0o600);
  }finally{rmSync(dirname(artifact.path),{recursive:true});}
  for(const mutate of [v=>v.execution_selection.native_framing_schema='are.native-context-manifest/v2',
    v=>v.execution_selection.context_delivery_schema='are.context-delivery-projection/v3',
    v=>v.execution_selection.required_managed_flag='--hook-compact-context',
    v=>v.execution_selection.context_delivery_representation='ordinary',
    v=>v.execution_selection.canary_arguments.push('--restart-recovery'),v=>v.execution_selection.extra=true,
    v=>delete v.execution_selection]){
    const changed=clone(captured);mutate(changed);
    // Identical forged before/after metadata cannot bless an unknown/mixed selection.
    assert.throws(()=>requirePreparedSourceCompositionStable(changed,clone(changed),expected),/selection/);
    assert.throws(()=>persistPreparedSourceComposition(changed),/selection/);
  }
  const old=capturePreparedSourceComposition({selected_profile_bytes:Buffer.from(JSON.stringify(profile)),executable_identity:guardFixture});
  assert.equal(old.schema_version,'are.prepared-source-composition/v1');
  assert.equal(Object.hasOwn(old,'execution_selection'),false);
  assert.throws(()=>requirePreparedSourceCompositionStable(old,clone(old),expected),/expected-selection-mismatch/);
  for(const mutate of [v=>v.driver.sha256='f'.repeat(64),v=>v.selected_profile.sha256='f'.repeat(64),
    v=>v.runtime_source_closure.files.pop(),v=>v.plan_sources.pop()]){
    const changed=clone(captured);mutate(changed);
    assert.throws(()=>requirePreparedSourceCompositionStable(captured,changed,expected),/before-after-drift/);
  }
  assert.equal(requirePreparedSourceCompositionStable(old,clone(old)).schema_version,'are.prepared-source-composition-observation/v1');
  assert.throws(()=>requirePreparedSourceCompositionStable(old,captured),/capture-required/);
  const mixed={...old,execution_selection:captured.execution_selection};
  assert.throws(()=>requirePreparedSourceCompositionStable(mixed,clone(mixed)),/legacy-selection-mixed/);
  assert.throws(()=>persistPreparedSourceComposition(mixed),/legacy-selection-mixed/);
});

test('owner-text composition refuses invalid mode and disposable profile drift instead of silently using old selection',()=>{
  for(const args of [false,'true',[],['--prepared-hooks-cli'],ownerArgs.slice(0,2),[...ownerArgs,'--restart-recovery']])
    assert.throws(()=>capturePreparedSourceComposition({selected_profile_bytes:Buffer.from('{}'),
      executable_identity:guardFixture,owner_text_canary_arguments:args}),/selection/);
  for(const mutate of [p=>p.context_projection.max_inline_bytes++,p=>p.context_projection.native_context_chunks=false,
    p=>p.semantic_evaluation.enabled=true,p=>p.context_projection.lossless_delivery_projection=false]){
    const profile=disposableProfile();mutate(profile);
    assert.throws(()=>capturePreparedSourceComposition({selected_profile_bytes:Buffer.from(JSON.stringify(profile)),
      executable_identity:guardFixture,owner_text_canary_arguments:ownerArgs}),/disposable-profile-drift/);
  }
});
