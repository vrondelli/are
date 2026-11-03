import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {loadDshSuccessorTestSelection} from './fixtures/source-successor-selection.mjs';
import {sha256} from '../src/dsh-graph-manifest.mjs';
import {deriveReviewedDshGraphSuccessor} from '../scripts/prepare-graph-successor.mjs';

test('source test selection requires an exact name, never ambient current/default discovery', () => {
  for (const selector of [undefined, null, {}, 'current', 'latest', 'evolution-selection384', 'evolution-selection385'])
    assert.throws(() => loadDshSuccessorTestSelection(selector), /test.successor-selection-required/);
});

test('explicit source selection preserves reviewed runtime384 and adds only qualification test inputs', () => {
  const selected = loadDshSuccessorTestSelection('evolution-selection385b');
  assert.equal(selected.runtime_manifest.material_digest, '1796fbb5e7e87ebf2aab4470d1749f1fc8c1c28dbdfcdfdd1f5fd82d5fd0715b');
  assert.equal(selected.runtime_manifest.source_pins.length, 501);
  assert.equal(selected.qualification_manifest.source_pins.length, 509);
  assert.equal(selected.qualification_manifest.material_digest, 'e05551aaf98c3a656e1068fbf821151eb5ded75c7451a6c5099c0267abd2cdf4');
  assert.equal(selected.source_roles.qualification_source_pins.length, 8);
  assert.ok(selected.source_roles.qualification_source_pins.some(p => p.selector === 'adapter:test/fixtures/source-successor-selection.mjs'));
  const runtime = new Map(selected.runtime_manifest.source_pins.map(p => [p.selector, p]));
  for (const pin of selected.qualification_manifest.source_pins.filter(p => runtime.has(p.selector)))
    assert.deepEqual(pin, runtime.get(pin.selector));
  assert.equal(selected.qualification_posture, 'unqualified'); assert.equal(selected.authority_effect, 'none');
  assert.equal(selected.runtime_manifest.callback_origin, 'unproved');
  assert.equal(selected.runtime_manifest.serving_graph_lock, 'not-established');
});

test('retained defaults, runtime379 and review384 remain immutable source inputs', () => {
  const adapter = fileURLToPath(new URL('../', import.meta.url));
  const defaultPath = join(adapter, 'config/dsh-web-are-host-owned-graph-manifest.v1.json');
  const defaultBefore = sha256(readFileSync(defaultPath));
  loadDshSuccessorTestSelection('evolution-selection385b');
  assert.equal(sha256(readFileSync(defaultPath)), defaultBefore);
  assert.equal(sha256(readFileSync(join(adapter, 'config/dsh-web-host-owned-runtime-finishing379.candidate.json'))),
    '91cceebaeff15090d90e86469911caf134686a36203d3b46c6912a4e0915ad59');
  assert.equal(sha256(readFileSync(join(adapter, 'config/dsh-evolution-selection384-runtime.review.candidate.json'))),
    'a853c450b0945d1c16279d35aa697e923648f11cf635a66d508e1c144cde1e44');
  assert.equal(sha256(readFileSync(join(adapter, 'config/dsh-evolution-selection384-qualification.review.candidate.json'))),
    '7f7bdc81471746ed560ac8e8e5bd3fdad2c8e430e511814e7e8c34d142988b0a');
});

test('explicit ordinary-context394 source selection changes only the seven reviewed production pins and qualification helpers',()=>{
  const prior=loadDshSuccessorTestSelection('evolution-selection385b');
  const selected=loadDshSuccessorTestSelection('ordinary-context394');
  assert.equal(selected.runtime_manifest.material_digest,'d32a3c912b1fbc07c1ce72efa2e3902e1067678f250ef795a202ae2318bf888a');
  assert.equal(selected.runtime_manifest.source_pins.length,501);
  assert.equal(selected.qualification_manifest.source_pins.length,509);
  assert.equal(selected.qualification_manifest.material_digest,'c66424bfcce506ca4b1706907a0e1123ecef4b9d10a4a030eac31174a048feac');
  assert.equal(selected.qualification_manifest.manifest_id,'dsh-web-host-owned-ordinary-context394-qualification-2026-10-15');
  const oldPins=new Map(prior.runtime_manifest.source_pins.map(p=>[p.selector,p]));
  const differences=selected.runtime_manifest.source_pins.filter(pin=>JSON.stringify(pin)!==JSON.stringify(oldPins.get(pin.selector)));
  assert.deepEqual(differences.map(p=>p.reference).sort(),[
    'packages/codex-app-server-wrapper/src/wrapper.mjs','packages/codex-app-server-wrapper/src/gateway-wrapper-factory.mjs',
    'packages/codex-app-server-wrapper/src/managed-hook-selection.mjs','packages/codex-app-server-wrapper/bin/are-managed-session.mjs',
    'packages/codex-app-server-wrapper/bin/are-codex-gateway.mjs','packages/codex-app-server-wrapper/src/windows-client-host.mjs',
    'packages/codex-app-server-wrapper/client/read-diagnostic.js'].sort());
  const current=new Map(selected.runtime_manifest.source_pins.map(pin=>[pin.selector,pin]));
  for(const pin of selected.qualification_manifest.source_pins.filter(pin=>current.has(pin.selector)))
    assert.deepEqual(pin,current.get(pin.selector));
  assert.equal(selected.source_roles.qualification_source_pins.length,8);
  assert.equal(selected.authority_effect,'none');assert.equal(selected.qualification_posture,'unqualified');
  assert.equal(selected.runtime_manifest.callback_origin,'unproved');
  assert.equal(selected.runtime_manifest.serving_graph_lock,'not-established');
  for(const key of Object.keys(prior.runtime_manifest).filter(key=>!['manifest_id','material_digest','source_pins'].includes(key)))
    assert.deepEqual(selected.runtime_manifest[key],prior.runtime_manifest[key],key);
  const oldQualification=new Map(prior.qualification_manifest.source_pins.map(pin=>[pin.selector,pin]));
  const qualifiedChanges=selected.qualification_manifest.source_pins.filter(pin=>
    JSON.stringify(pin)!==JSON.stringify(oldQualification.get(pin.selector)));
  assert.deepEqual(qualifiedChanges.map(pin=>pin.selector).sort(),[...differences.map(pin=>pin.selector),
    'adapter:test/fixtures/packaged-web-host.mjs','adapter:test/fixtures/source-successor-selection.mjs'].sort());
});

test('owner-text406 uses exact bounded runtime/qualification stages and preserves frozen394 parents',()=>{
  const adapter=fileURLToPath(new URL('../',import.meta.url)),read=ref=>readFileSync(join(adapter,ref));
  const prior=loadDshSuccessorTestSelection('ordinary-context394');
  const selected=loadDshSuccessorTestSelection('owner-text406');
  assert.equal(selected.runtime_manifest.material_digest,'9dd834e19c08a734b743ce31ba6800eda500e49331ff07ba6656a16014907b2e');
  assert.equal(selected.qualification_manifest.material_digest,'84c1494ebb70f75b0bf67cfe4351d73e445c87b666d622e4aa79b8fb31b240ec');
  assert.equal(selected.runtime_manifest.source_pins.length,504);
  assert.equal(selected.qualification_manifest.source_pins.length,512);
  const added=['are:packages/context-basis-runtime/src/short-text-symbols.mjs',
    'are:packages/context-basis-runtime/src/owner-bound-context-delivery.mjs',
    'are:packages/codex-app-server-wrapper/src/compact-native-context-framing.mjs'].sort();
  let firstQualification;
  for(const kind of ['runtime','qualification']){
    const parentBytes=read(`config/dsh-owner-text406-${kind}.parent.candidate.json`);
    assert.deepEqual(JSON.parse(parentBytes),prior[`${kind}_manifest`]);
    const review=JSON.parse(read(`config/dsh-owner-text406-${kind}.review.candidate.json`));
    assert.equal(review.replacements.length,13);assert.equal(review.additions.length,3);
    assert.ok(Buffer.byteLength(JSON.stringify(review))<=65536);
    assert.deepEqual(review.additions.map(row=>row.pin.selector).sort(),added);
    const {manifest}=deriveReviewedDshGraphSuccessor(parentBytes,review);
    for(const key of Object.keys(manifest).filter(k=>!['manifest_id','material_digest','source_pins'].includes(k)))
      assert.deepEqual(manifest[key],prior[`${kind}_manifest`][key],key);
    if(kind==='runtime')assert.deepEqual(manifest,selected.runtime_manifest);else firstQualification=manifest;
  }
  const parentBytes=read('config/dsh-owner-text406-consumers.parent.candidate.json');
  assert.deepEqual(JSON.parse(parentBytes),firstQualification);
  const review=JSON.parse(read('config/dsh-owner-text406-consumers.review.candidate.json'));
  assert.equal(review.replacements.length,2);assert.equal(review.additions.length,0);
  assert.deepEqual(review.replacements.map(row=>row.before.selector).sort(),[
    'adapter:test/fixtures/packaged-web-host.mjs','adapter:test/fixtures/source-successor-selection.mjs']);
  assert.deepEqual(deriveReviewedDshGraphSuccessor(parentBytes,review).manifest,selected.qualification_manifest);
  const runtime=new Map(selected.runtime_manifest.source_pins.map(pin=>[pin.selector,pin]));
  for(const pin of selected.qualification_manifest.source_pins.filter(pin=>runtime.has(pin.selector)))
    assert.deepEqual(pin,runtime.get(pin.selector));
  assert.equal(selected.source_roles.qualification_source_pins.length,8);
  assert.equal(selected.qualification_posture,'unqualified');assert.equal(selected.authority_effect,'none');
  assert.equal(selected.runtime_manifest.callback_origin,'unproved');
  assert.equal(selected.runtime_manifest.serving_graph_lock,'not-established');
});

test('test-effects409 keeps bounded exact test deltas and preserves older reviewed/default records', async () => {
  const adapter=fileURLToPath(new URL('../',import.meta.url)), read=ref=>readFileSync(join(adapter,ref));
  const prior=loadDshSuccessorTestSelection('owner-text406');
  const selected=loadDshSuccessorTestSelection('test-effects409');
  assert.equal(selected.runtime_manifest.material_digest,'fc0dcdda2bd026f46dd3c584121a66c1da8593d874a410e1df3e786af9d42882');
  assert.equal(selected.qualification_manifest.material_digest,'030e8b084169fc9c61f203a6f8d7a81f0d5b53b827a361a1906584a3df57489e');
  assert.equal(selected.runtime_manifest.source_pins.length,505);
  assert.equal(selected.qualification_manifest.source_pins.length,513);
  let firstQualification;
  for(const kind of ['runtime','qualification']){
    const bytes=read(`config/dsh-test-effects409-${kind}.parent.candidate.json`);
    const parent=JSON.parse(bytes),review=JSON.parse(read(`config/dsh-test-effects409-${kind}.review.candidate.json`));
    assert.deepEqual(parent,prior[`${kind}_manifest`]);
    assert.equal(review.parent.file_sha256,sha256(bytes));
    assert.equal(review.replacements.length,15); assert.equal(review.additions.length,1);
    assert.ok(Buffer.byteLength(JSON.stringify(review))<=65536);
    assert.ok(review.replacements.every(row=>row.before.selector.startsWith('adapter:test/')
      && row.before.selector===row.after.selector && row.before.sha256!==row.after.sha256));
    assert.equal(review.additions[0].pin.selector,'adapter:test/fixtures/native-test-policy.mjs');
    const derived=deriveReviewedDshGraphSuccessor(bytes,review).manifest;
    for(const key of Object.keys(parent).filter(k=>!['manifest_id','material_digest','source_pins'].includes(k)))
      assert.deepEqual(derived[key],parent[key],key);
    if(kind==='runtime')assert.deepEqual(derived,selected.runtime_manifest);else firstQualification=derived;
  }
  const bytes=read('config/dsh-test-effects409-consumers.parent.candidate.json');
  assert.deepEqual(JSON.parse(bytes),firstQualification);
  const review=JSON.parse(read('config/dsh-test-effects409-consumers.review.candidate.json'));
  assert.equal(review.replacements.length,4); assert.equal(review.additions.length,0);
  assert.deepEqual(review.replacements.map(r=>r.before.selector).sort(),[
    'adapter:test/fixtures/packaged-web-host.mjs','adapter:test/fixtures/source-successor-selection.mjs',
    'adapter:test/web-host-cli-gateway-loss.test.mjs','adapter:test/web-host-cli.test.mjs']);
  assert.deepEqual(deriveReviewedDshGraphSuccessor(bytes,review).manifest,selected.qualification_manifest);
  const runtime=new Map(selected.runtime_manifest.source_pins.map(p=>[p.selector,p]));
  for(const pin of selected.qualification_manifest.source_pins.filter(p=>runtime.has(p.selector)))
    assert.deepEqual(pin,runtime.get(pin.selector));
  assert.equal(selected.source_roles.qualification_source_pins.length,8);
  assert.equal(selected.qualification_posture,'unqualified'); assert.equal(selected.authority_effect,'none');
  assert.equal(selected.runtime_manifest.callback_origin,'unproved');
  assert.equal(selected.runtime_manifest.serving_graph_lock,'not-established');
  assert.equal(prior.runtime_manifest.material_digest,'9dd834e19c08a734b743ce31ba6800eda500e49331ff07ba6656a16014907b2e');
});

test('test-only fixture entry checks refuse native work before launch or persistence construction', () => {
  // This owning file is already an explicit test-source selection. Keeping the
  // integration here prevents runtime source closure from pulling its excluded
  // qualification-only helpers in through an ordinary runtime test module.
  const guard = new URL('./fixtures/source-only-native-guard.mjs', import.meta.url).href;
  const packaged = new URL('./fixtures/packaged-web-host.mjs', import.meta.url).href;
  const durable = new URL('./fixtures/durable-feedback-recovery.mjs', import.meta.url).href;
  const code = `import assert from 'node:assert/strict';
    const p = await import(${JSON.stringify(packaged)});
    assert.throws(() => p.spawnPackagedDshHost(null, []), /native-selection-required/);
    const d = await import(${JSON.stringify(durable)});
    await assert.rejects(d.createDurableFeedbackRecoveryFixture(), /native-selection-required/);`;
  const env = {...process.env, NODE_TEST_CONTEXT:'child-v8', ARE_DSH_SUCCESSOR_NATIVE_TESTS:'0'};
  delete env.NODE_OPTIONS; delete env.NODE_PATH;
  const result = spawnSync(process.execPath, ['--import',guard,'--input-type=module','--eval',code],
    {env,encoding:'utf8',timeout:10000});
  assert.equal(result.status,0,result.stderr+result.stdout);
});

test('actual packaged Host fixture constructs current reviewed source without starting its Host', {
  skip: process.env.ARE_DSH_SUCCESSOR_OFFLINE_TESTS !== '1' ? 'Offline copy cost opt-in required' :
    process.platform !== 'linux' ? 'Recorded dependency graph is Linux only' : false,
  timeout: 240_000,
}, async () => {
  // Construction only. Never call spawnPackagedDshHost. Its existing after hook
  // removes this test-process-owned extraction, including on assertion failure.
  const {packagedDshHostFixture} = await import('./fixtures/packaged-web-host.mjs');
  const fixture = await packagedDshHostFixture();
  assert.equal(fixture.manifest.material_digest, 'fc0dcdda2bd026f46dd3c584121a66c1da8593d874a410e1df3e786af9d42882');
  assert.equal(fixture.dependencies.source_provenance.kind, 'reviewed-successor');
  assert.equal(fixture.dependencies.private_patch_file_count, 12);
  assert.equal(fixture.dependencies.implicit_download, false);
  assert.equal(fixture.dependencies.qualification, 'unqualified');
  assert.equal(existsSync(fixture.runtimeBundle), true);
  assert.equal(existsSync(join(fixture.adapter, 'test/fixtures/source-successor-selection.mjs')), false);
  const bundle = JSON.parse(readFileSync(fixture.runtimeBundle));
  assert.equal(bundle.dsh_dependencies.manifest_digest, fixture.manifest.material_digest);
  assert.equal(bundle.qualification, 'unqualified'); assert.equal(bundle.authority_effect, 'none');
});
