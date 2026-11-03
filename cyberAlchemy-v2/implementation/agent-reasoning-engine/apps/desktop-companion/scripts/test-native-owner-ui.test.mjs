import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {validNativeOwnerExpectation, validNativeSuppliedOwnerExpectation,
  validSuppliedEvidenceReadEpoch, matchesSuppliedEvidenceReadEpoch,
  createNativeOwnerUiProbe, verifyNativeOwnerJourney} from './test-native-owner-ui.mjs';
import {COMPOSED_SUPPLIED_EVIDENCE_STAGES} from '../../../packages/codex-app-server-wrapper/scripts/observe-owner-probe-contract.mjs';

const suppliedEpoch=stage=>{
  const row=COMPOSED_SUPPLIED_EVIDENCE_STAGES.find(value=>value.owner_stage===stage);
  return {owner_stage:stage,status:row.status,completed:row.completed,cycle_count:row.cycles,commit_count:row.revision,
    profile_ref:'are.evolution.supplied-evidence-v1',profile_digest:'4'.repeat(64),binding_ref:'sha256:'+'5'.repeat(64),
    cycle_ref:'cycle:unit-supplied',ledger_digest:'6'.repeat(64),worker_liveness:'not-observed',authority_effect:'none'};
};

const fixture=()=>({stage:'completed',pending:0,thread_ref:`backend-thread:${'1'.repeat(64)}`,
  decisions:[{decision_digest:'2'.repeat(64),evidence_event_digest:'3'.repeat(64),event_sequence:1,
    reason_codes:['continuation.no-successor']} ]});

// Source-only inspector protocol fixture, not a browser/native IPC substitute.
// Stop immediately after the real journey accepts its thread frame so this
// regression cannot claim to have tested subsequent native destinations.
function threadFrameInspector(frames) {
  let reads = 0;
  return {get reads() {return reads;}, async evaluate(expression) {
    if (expression.includes('panels:[...')) return JSON.stringify({bridge:true,
      panels:['overview','adapters','threads','decisions','evolution','diagnostics','appearance']});
    if (expression.startsWith("document.querySelector('[data-panel=")) return true;
    if (expression.includes('visible:!document.querySelector'))
      return JSON.stringify({visible:true,selected:'page',heading:true});
    if (expression.includes('#diagnostic-product-posture')) return JSON.stringify({status:'Diagnostic passed',node:'Exact'});
    if (expression.includes('#adapter-observation-status'))
      return JSON.stringify({status:'Observed',gateway:'running',backend:'ready',client:'connected',host:'unverified'});
    if (expression.includes('#thread-observation-status')) {
      const frame = frames[reads++];
      if (!frame) throw Error('nonmatching-thread-frame-not-accepted');
      return JSON.stringify(frame);
    }
    if (expression.includes('.thread-detail-toggle')) throw Error('matching-thread-frame-accepted');
    throw Error('unexpected-source-inspector-operation');
  }};
}
const matchingThreadFrame = () => ({status:'Observed',count:'1',
  source:'Source: same gateway epoch as Adapters · backend-thread Reasoning State only',
  row:'Owned backend-thread ending 11111111',plan:'0/35 obligations complete · 11 open decisions'});

for (const [name, change] of [
  ['temporarily uncorrelated source', value => {value.source='Source: gateway backend threads · adapter link not correlated';}],
  ['another thread row', value => {value.row='Owned backend-thread ending 22222222';}],
  ['wrong obligation count', value => {value.plan='0/34 obligations complete · 11 open decisions';}],
  ['wrong decision count', value => {value.plan='0/35 obligations complete · 10 open decisions';}],
  ['row still unavailable', value => {delete value.row;}],
  ['plan still unavailable', value => {delete value.plan;}],
]) test(`native journey waits for complete coherent thread frame: ${name}`, async () => {
  const expected={...fixture(),stage:'feedback-pending',pending:1,supplied_evidence:suppliedEpoch('feedback-pending')};
  const early=matchingThreadFrame();change(early);
  const inspector=threadFrameInspector([early,matchingThreadFrame()]);
  await assert.rejects(verifyNativeOwnerJourney(inspector,expected), /^Error: matching-thread-frame-accepted$/u);
  assert.equal(inspector.reads,2,'Observed/count alone must not accept an incomplete or uncorrelated frame.');
  const neverMatches=threadFrameInspector([early]);
  await assert.rejects(verifyNativeOwnerJourney(neverMatches,expected), /^Error: nonmatching-thread-frame-not-accepted$/u);
  assert.equal(neverMatches.reads,2,'Never navigate past a mismatched thread/plan.');
});

test('native UI proof requires the five exact Observe stages and their actual feedback counts',()=>{
  for(const stage of ['completed','feedback-pending','restart-pending','dismissed','continued']) {
    const value={...fixture(),stage,pending:['feedback-pending','restart-pending'].includes(stage)?1:0};
    assert.equal(validNativeOwnerExpectation(value),true);
    value.pending=1-value.pending;assert.equal(validNativeOwnerExpectation(value),false);
  }
});
test('native exact expectation refuses missing, crossed or unbounded proof fields',()=>{
  for(const change of [value=>{value.stage='unknown';},value=>{value.authority_effect='activate';},
    value=>{value.pending=-1;},value=>{value.thread_ref=['backend-thread:'+'1'.repeat(64)];},
    value=>{value.decisions=[];},value=>{value.decisions=Array(33).fill(value.decisions[0]);},
    value=>{value.decisions[0].decision_digest=['2'.repeat(64)];},
    value=>{value.decisions[0].evidence_event_digest=null;},value=>{value.decisions[0].event_sequence=0;},
    value=>{value.decisions[0].reason_codes=['private raw text'];},value=>{value.decisions[0].raw_text='private';}]) {
    const value=fixture();change(value);assert.equal(validNativeOwnerExpectation(value),false);
  }
  for(const value of [null,[],{},false])assert.equal(validNativeOwnerExpectation(value),false);
});
test('unapproved native launch is refused before allocation or process work',async()=>{
  for(const launch_authorized of [undefined,false,'1',1]) {
    await assert.rejects(createNativeOwnerUiProbe({launch_authorized}),/Explicit disposable Linux GUI launch authorization/);
  }
});
test('malformed native proof is refused before the inspector can run',async()=>{
  const inspector={evaluate(){throw Error('must-not-call-inspector');}};
  await assert.rejects(verifyNativeOwnerJourney(inspector,null),/native-owner-expectation-invalid/);
});
test('native supplied owner proof binds all five exact lifecycle epochs, never the historical fixture',()=>{
  for(const row of COMPOSED_SUPPLIED_EVIDENCE_STAGES) {
    const value={...fixture(),stage:row.owner_stage,pending:['feedback-pending','restart-pending'].includes(row.owner_stage)?1:0,
      supplied_evidence:suppliedEpoch(row.owner_stage)};
    assert.equal(validSuppliedEvidenceReadEpoch(value.supplied_evidence,value.stage),true);
    assert.equal(validNativeSuppliedOwnerExpectation(value),true);
    delete value.supplied_evidence;
    assert.equal(validNativeOwnerExpectation(value),true,'Legacy owner-only contracts remain available outside native composition.');
    assert.equal(validNativeSuppliedOwnerExpectation(value),false);
  }
});
test('supplied read epoch refuses crossed stages, altered counts/profile/identity, private data and liveness',()=>{
  for(const change of [v=>{v.owner_stage='continued';},v=>{v.status='settled';},v=>{v.completed=1;},
    v=>{v.cycle_count=1;},v=>{v.commit_count=1;},v=>{v.profile_ref='research';},v=>{v.profile_digest='invalid';},
    v=>{v.binding_ref='private text';},v=>{v.cycle_ref=['cycle:unit'];},v=>{v.cycle_ref='private raw text';},
    v=>{v.ledger_digest=null;},v=>{v.worker_liveness='running';},v=>{v.authority_effect='activate';},
    v=>{v.raw_text='private';},v=>{delete v.ledger_digest;}]) {
    const value=suppliedEpoch('completed');change(value);
    assert.equal(validSuppliedEvidenceReadEpoch(value,'completed'),false);
    assert.equal(validNativeOwnerExpectation({...fixture(),supplied_evidence:value}),false);
  }
  for(const value of [null,[],{},false])assert.equal(validSuppliedEvidenceReadEpoch(value,'completed'),false);
});
test('owner-only or malformed supplied expectation is refused before any inspector operation',async()=>{
  const inspector={evaluate(){throw Error('must-not-call-inspector');}};
  await assert.rejects(verifyNativeOwnerJourney(inspector,fixture()),/native-owner-expectation-invalid/);
  const value={...fixture(),supplied_evidence:suppliedEpoch('completed')};value.supplied_evidence.commit_count=7;
  await assert.rejects(verifyNativeOwnerJourney(inspector,value),/native-owner-expectation-invalid/);
});
test('shared projection assertion binds supplied identity/counts and rejects false worker or definition claims',()=>{
  const projection=epoch=>({evidenceStatus:'verified',authorityEffect:'none',cycleCount:epoch.cycle_count,commitCount:epoch.commit_count,
    definitions:Array.from({length:5},()=>({enabled:false,admitted:false})),suppliedEvidence:{status:'verified',bindingCount:1,
      bindingsTruncated:false,workerLiveness:'not-observed',authorityEffect:'none',bindings:[{bindingRef:epoch.binding_ref,
        cycleRef:epoch.cycle_ref,status:epoch.status,workerLiveness:'not-observed',authorityEffect:'none',
        executionProfile:{profileRef:epoch.profile_ref,profileDigest:epoch.profile_digest},workStateCounts:epoch.cycle_count
          ?{planned:0,ready:3-epoch.completed,leased:0,completed:epoch.completed,blocked:0}:null}]}});
  for(const row of COMPOSED_SUPPLIED_EVIDENCE_STAGES) {
    const epoch=suppliedEpoch(row.owner_stage),value=projection(epoch);
    assert.equal(matchesSuppliedEvidenceReadEpoch(value,epoch),true,'Unit projection fixture, not native IPC proof.');
    for(const mutate of [v=>{v.cycleCount++;},v=>{v.commitCount++;},v=>{v.evidenceStatus='corrupt';},
      v=>{v.authorityEffect='activate';},v=>{v.definitions[0].enabled=true;},v=>{v.definitions[0].admitted=true;},
      v=>{v.suppliedEvidence.bindingCount=2;},v=>{v.suppliedEvidence.bindingsTruncated=true;},
      v=>{v.suppliedEvidence.workerLiveness='running';},v=>{v.suppliedEvidence.bindings[0].bindingRef='sha256:'+'0'.repeat(64);},
      v=>{v.suppliedEvidence.bindings[0].cycleRef='cycle:foreign';},v=>{v.suppliedEvidence.bindings[0].status='inputs-unconfirmed';},
      v=>{v.suppliedEvidence.bindings[0].executionProfile.profileDigest='0'.repeat(64);},
      v=>{v.suppliedEvidence.bindings[0].workerLiveness='running';},v=>{v.extra='x'.repeat(64*1024);}]) {
      const bad=projection(epoch);mutate(bad);assert.equal(matchesSuppliedEvidenceReadEpoch(bad,epoch),false);
    }
    const bad=projection(epoch);bad.suppliedEvidence.bindings[0].workStateCounts={planned:0,ready:0,leased:3,completed:0,blocked:0};
    assert.equal(matchesSuppliedEvidenceReadEpoch(bad,epoch),false);
  }
  assert.equal(matchesSuppliedEvidenceReadEpoch(null,suppliedEpoch('completed')),false);
});
test('native constructor borrows only an exact source and never creates, deletes or advances its cycle',{
  skip:process.platform!=='linux'||!process.env.DISPLAY?'Requires Linux DISPLAY metadata; this unit launches no GUI':false,
},async()=>{
  const root=mkdtempSync(join(tmpdir(),'are-native-source-unit-'));
  const marker=join(root,'marker'),bytes=Buffer.from('borrowed unit root, not Evolution evidence');
  writeFileSync(marker,bytes,{mode:0o600});
  const options={launch_authorized:true,companion:import.meta.filename,native_orb:import.meta.filename,token:'a'.repeat(32)};
  let probe;
  try {
    for(const supplied_evidence_source of [undefined,{}, {root,read_epoch:'not-a-function'},
      {root:'relative',read_epoch(){}},{root,read_epoch(){},extra:'unexpected'},
      {root:join(root,'absent'),read_epoch(){}},{root:marker,read_epoch(){}}])
      await assert.rejects(createNativeOwnerUiProbe({...options,supplied_evidence_source}),/Exact existing supplied-evidence source required/);
    const redirected=join(root,'redirect');symlinkSync(root,redirected);
    await assert.rejects(createNativeOwnerUiProbe({...options,supplied_evidence_source:{root:redirected,read_epoch(){}}}),/Exact existing supplied-evidence source required/);
    let reads=0;
    probe=await createNativeOwnerUiProbe({...options,supplied_evidence_source:{root,read_epoch(){reads++;return {};}}});
    assert.equal(reads,0,'Construction allocates private probe state, not a cycle mutation or native window.');
    await assert.rejects(probe.inspect(null,'completed',0,null,null),/native-supplied-epoch-invalid/);
    assert.equal(reads,1,'Invalid epoch refuses before the native child can start.');
    await probe.close();probe=null;
    assert.deepEqual(readFileSync(marker),bytes);
    assert.deepEqual(readdirSync(root).sort(),['marker','redirect']);
  } finally {await probe?.close();rmSync(root,{recursive:true,force:true});}
});
test('native opt-in cannot be hidden as a skip or imply GUI approval',()=>{
  const path=new URL('../../../packages/codex-app-server-wrapper/test/owned-observe-browser.test.mjs',import.meta.url);
  for(const flag of ['unexpected','1']) {
    const env={...process.env,ARE_OBSERVE_NATIVE_UI_JOIN:flag};delete env.ARE_NATIVE_GUI_AUTHORIZED;
    const result=spawnSync(process.execPath,[path.pathname],{env,encoding:'utf8',timeout:10000});
    assert.notEqual(result.status,0);
    assert.match(result.stderr,flag==='1'?/requires separate user authorization/:/requires the explicit test value 1/);
  }
});
test('native inspector rejects malformed owner proof before connecting to any UI',()=>{
  const path=new URL('./inspect-linux-ui.mjs',import.meta.url);
  const result=spawnSync(process.execPath,[path.pathname,'--verify-owned-observe'],{
    env:{...process.env,ARE_LINUX_UI_INSPECTOR_SERVER:'127.0.0.1:9',ARE_LINUX_UI_NATIVE_OWNER_EXPECT:'{}'},
    encoding:'utf8',timeout:10000});
  assert.notEqual(result.status,0);assert.match(result.stderr,/native-owner-expectation-invalid/);
  assert.doesNotMatch(result.stderr,/WebKit target/);
});
