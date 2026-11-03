// Test-only current-source Slint orb + Tauri/WebKit read journey. This module
// never launches merely by being imported. GUI authorization is explicit and
// separate from enabling the owning-runtime browser test.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {isAbsolute, join, resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {OBSERVE_OWNER_STAGES, COMPOSED_SUPPLIED_EVIDENCE_STAGES, validNativeOwnerExpectation,
  validNativeSuppliedOwnerExpectation, validSuppliedEvidenceReadEpoch, bindNativeOwnerExpectation}
  from '../../../packages/codex-app-server-wrapper/scripts/observe-owner-probe-contract.mjs';
import {matchesSuppliedEvidenceReadEpoch}
  from '../../../packages/codex-app-server-wrapper/scripts/observe-owner-probe-contract.mjs';
export {matchesSuppliedEvidenceReadEpoch}
  from '../../../packages/codex-app-server-wrapper/scripts/observe-owner-probe-contract.mjs';
export {validNativeOwnerExpectation, validNativeSuppliedOwnerExpectation,
  validSuppliedEvidenceReadEpoch, bindNativeOwnerExpectation}
  from '../../../packages/codex-app-server-wrapper/scripts/observe-owner-probe-contract.mjs';

const app = resolve(import.meta.dirname, '..'), product = resolve(app, '../..');
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const same = (actual, expected) => assert.deepEqual(actual, expected);

// Existing WebKit inspector owns the native protocol and calls this same
// verification function; do not replace IPC with manufactured snapshots.
export async function verifyNativeOwnerJourney(inspector, expected) {
  assert.equal(validNativeSuppliedOwnerExpectation(expected), true, 'native-owner-expectation-invalid');
  const checks = [];
  const check = (label, condition) => {assert.ok(condition, label); checks.push(label);};
  const read = async expression => JSON.parse(await inspector.evaluate(`JSON.stringify(${expression})`));
  const wait = async (expression, predicate, failure = () => 'native-owner-view-did-not-settle') => {
    let value;
    for (let attempt = 0; attempt < 100; attempt++) {
      value = await read(expression); if (predicate(value)) return value;
      await new Promise(done => setTimeout(done, 100));
    }
    throw Error(failure(value));
  };
  const open = async panel => inspector.evaluate(`document.querySelector('[data-panel="${panel}"]').click(); true`);
  const click = async selector => inspector.evaluate(`document.querySelector(${JSON.stringify(selector)}).focus(); document.querySelector(${JSON.stringify(selector)}).click(); true`);
  const panels = ['overview', 'adapters', 'threads', 'decisions', 'evolution', 'diagnostics', 'appearance'];
  const shell = await read(`({bridge:!!globalThis.__TAURI__?.core?.invoke,panels:[...document.querySelectorAll('[data-panel]')].map(row=>row.dataset.panel)})`);
  check('actual native bridge and all seven destinations', shell.bridge && JSON.stringify(shell.panels) === JSON.stringify(panels));
  for (const panel of panels) {
    await open(panel);
    const shown = await read(`({visible:!document.querySelector('#panel-${panel}').hidden,selected:document.querySelector('[data-panel="${panel}"]').getAttribute('aria-current'),heading:!!document.querySelector('#panel-${panel} h1')})`);
    check(`${panel}: accessible selected destination`, shown.visible && shown.selected === 'page' && shown.heading);
  }
  const productState = await wait(`({status:document.querySelector('#diagnostic-product-posture').textContent,node:document.querySelector('#node-match').textContent})`, value => !value.status.startsWith('Reading'));
  check('owning product diagnostic through AppHandle', productState.status === 'Diagnostic passed' && productState.node === 'Exact');
  await open('adapters');
  const adapter = await wait(`({status:document.querySelector('#adapter-observation-status').textContent,gateway:document.querySelector('#adapter-gateway-state').textContent,backend:document.querySelector('#adapter-backend-state').textContent,client:document.querySelector('#adapter-client-state').textContent,host:document.querySelector('#adapter-host-control-state').textContent})`, value => value.status === 'Observed');
  check('real owned adapter, no current-chat control claim', adapter.gateway === 'running' && adapter.backend === 'ready' && adapter.client === 'connected' && adapter.host === 'unverified');
  await open('threads');
  const threadChecks = value => ({observed:value?.status === 'Observed',one_thread:value?.count === '1',
    correlated:typeof value?.source === 'string' && value.source.includes('same gateway epoch as Adapters'),
    same_thread:typeof value?.row === 'string' && value.row.includes(expected.thread_ref.slice(-8)),
    full_plan:typeof value?.plan === 'string' && value.plan.includes('/35 obligations complete'),
    full_decisions:typeof value?.plan === 'string' && value.plan.includes('11 open decisions')});
  const threadReady = value => Object.values(threadChecks(value)).every(Boolean);
  // Each source refreshes independently. Observed/count is insufficient: wait
  // for all assertions in one DOM reading, never combine separate epochs or
  // accept a transient loss of adapter correlation as a complete native frame.
  const thread = await wait(`({status:document.querySelector('#thread-observation-status').textContent,count:document.querySelector('#thread-count').textContent,source:document.querySelector('#thread-observation-source').textContent,row:document.querySelector('#thread-list .thread-card')?.textContent,plan:document.querySelector('.thread-plan-progress')?.textContent})`, threadReady,
    value => `native-owner-thread-did-not-settle:${JSON.stringify({stage:expected.stage,...threadChecks(value)})}`);
  check('same owned thread and full35/11 plan remain visible', threadReady(thread));
  const alreadyExpanded=await read(`document.querySelector('#thread-list .thread-card .thread-detail-toggle').getAttribute('aria-expanded')`);
  if(alreadyExpanded !== 'true') await click('#thread-list .thread-card .thread-detail-toggle');
  if(!await read(`document.querySelector('#thread-list .thread-evidence-details').open`))
    await click('#thread-list .thread-evidence-details > summary');
  const detail = await read(`({expanded:document.querySelector('.thread-detail-toggle').getAttribute('aria-expanded'),row:document.querySelector('#thread-list .thread-card').innerText})`);
  check('full12 sources and non-applying Observe feedback', detail.expanded === 'true' && detail.row.includes('12 exact selected files') && detail.row.includes(`${expected.pending} pending review`) && detail.row.includes('0 retained lessons') && detail.row.includes('policy observe') && detail.row.includes('records only; lesson reuse paused'));
  await click('#thread-list .thread-card button.text-link');
  await wait(`({status:document.querySelector('#decision-observation-status').textContent,count:document.querySelectorAll('#decision-list .decision-card').length})`, value => value.status === 'Observed' && value.count === expected.decisions.length);
  const decisionRows = await read(`[...document.querySelectorAll('#decision-list .decision-card')].map(card=>{card.querySelector('details').open=true;return card.textContent;})`);
  check('exact owner decision/evidence/sequence, not approval', decisionRows.length === expected.decisions.length && expected.decisions.every((row, index) => decisionRows[index].includes(row.decision_digest) && decisionRows[index].includes(row.evidence_event_digest) && decisionRows[index].includes(`Journal sequence ${row.event_sequence}`) && row.reason_codes.every(code => decisionRows[index].includes(code)) && decisionRows[index].includes('authorization and execution not observed here')));
  await click('#panel-decisions [data-diagnostic-issue="decision"]');
  await wait(`({focus:document.activeElement?.id,status:document.querySelector('#diagnostic-decision-posture').textContent})`, value => value.focus === 'diagnostic-decision-issue' && value.status === 'Observed');
  await click('#diagnostic-back');
  const returned = await wait(`({visible:!document.querySelector('#panel-decisions').hidden,filtered:!document.querySelector('#decision-filter').hidden,focused:document.activeElement?.dataset?.diagnosticIssue})`, value => value.visible && value.focused === 'decision');
  check('Evidence return preserves exact Decisions source and focus', returned.filtered);
  await open('evolution');
  await click('#refresh'); // Real read-only user action, not injected state or a liveness claim.
  if(!await read(`document.querySelector('#evolution-feedback-disclosure').open`))
    await click('#evolution-feedback-disclosure > summary');
  const epoch=expected.supplied_evidence;
  const stage=COMPOSED_SUPPLIED_EVIDENCE_STAGES.find(row=>row.owner_stage===expected.stage);
  const evolution = await wait(`({status:document.querySelector('#evolution-observation-status').textContent,count:document.querySelector('#evolution-cycle-count').textContent,commits:document.querySelector('#evolution-commit-count').textContent,definitions:document.querySelector('#evolution-definition-count').textContent,cycles:document.querySelector('#evolution-cycles').textContent,supplied:document.querySelector('#evolution-supplied-evidence').textContent,feedback:document.querySelector('#evolution-feedback-list').textContent})`, value => value.status === 'Verified ledger' && value.feedback.includes(`${expected.pending} pending review`) && value.count===String(epoch.cycle_count) && value.commits===String(epoch.commit_count) && value.supplied.includes(stage.label));
  check('actual supplied-evidence ledger joins independent owner feedback', evolution.definitions==='5'
    && (!epoch.cycle_count || evolution.cycles.includes(epoch.cycle_ref))
    && evolution.supplied.includes(epoch.profile_ref) && evolution.supplied.includes(epoch.binding_ref)
    && evolution.supplied.includes(epoch.cycle_ref) && (!epoch.cycle_count || evolution.supplied.includes(`Completed ${epoch.completed}/3`))
    && evolution.feedback.includes('policy observe') && evolution.feedback.includes('0 retained lessons')
    && await read(`document.querySelector('#evolution-feedback-list').getBoundingClientRect().height > 0`));
  await inspector.evaluate(`globalThis.__areNativeEvolutionRead=null;globalThis.__TAURI__.core.invoke('get_evolution_snapshot').then(value=>{globalThis.__areNativeEvolutionRead=value;}).catch(()=>{globalThis.__areNativeEvolutionRead={unavailable:true};}); true`);
  const nativeCycle=await wait('globalThis.__areNativeEvolutionRead',value=>value!==null);
  const supplied=nativeCycle.suppliedEvidence,binding=supplied?.bindings?.[0];
  check('actual Tauri supplied binding/profile/state matches the exact read epoch', matchesSuppliedEvidenceReadEpoch(nativeCycle,epoch));
  check('supplied history does not claim applying, enabled definitions or live workers', supplied?.workerLiveness==='not-observed'
    && binding?.workerLiveness==='not-observed' && nativeCycle.authorityEffect==='none'
    && nativeCycle.definitions.length===5 && nativeCycle.definitions.every(row=>!row.enabled&&!row.admitted)
    && !/baseline_digest|response_digest|verdicts|worker:composed-ui-local-evidence/.test(evolution.supplied));
  const recordedCycle=nativeCycle.cycles.find(row=>row.cycleRef===epoch.cycle_ref);
  const bindingRow=await read(`(()=>{const row=[...document.querySelectorAll('#evolution-supplied-evidence .evolution-row')].find(row=>row.textContent.includes(${JSON.stringify(epoch.binding_ref)}));const button=row?.querySelector('button');return {text:row?.textContent??'',label:button?.getAttribute('aria-label')??null};})()`);
  if(recordedCycle) {
    check('supplied row shows only its actual same-epoch recorded cycle disposition',
      bindingRow.text.includes(`Recorded cycle disposition: ${recordedCycle.derivedDisposition??'undetermined'}`)
      && bindingRow.label===`View recorded cycle ${epoch.cycle_ref}`);
    await click('#evolution-supplied-evidence .evolution-row button');
    const navigation=await read(`({definition:document.querySelector('#evolution-cycle-definition').value,open:document.activeElement?.closest('details')?.open===true,focused:document.activeElement?.querySelector('strong')?.textContent??null})`);
    check('supplied history navigation selects the exact cycle and moves native summary focus',
      navigation.definition===recordedCycle.cycleDefinitionRef&&navigation.open&&navigation.focused===epoch.cycle_ref);
  } else {
    check('supplied binding outside the bounded cycle reading has no inferred outcome or navigation',
      bindingRow.label===null&&bindingRow.text.includes('Cycle history is outside this bounded reading')
      && !bindingRow.text.includes('Recorded cycle disposition:'));
  }
  await open('appearance');
  await click('[data-skin-choice="cobalt"]');
  await wait(`({skin:document.documentElement.dataset.skin,selected:document.querySelector('[data-skin-choice="cobalt"]').getAttribute('aria-pressed')})`, value => value.skin === 'cobalt' && value.selected === 'true');
  await click('[data-orb-placement="top-right"]');
  const placement = await wait(`({selected:document.querySelector('[data-orb-placement="top-right"]').getAttribute('aria-pressed'),feedback:document.querySelector('#appearance-feedback').textContent})`, value => value.selected === 'true' || value.feedback.includes('could not'));
  check('native local Appearance placement succeeds', placement.selected === 'true' && !placement.feedback.includes('could not'));
  await inspector.evaluate(`globalThis.__areNativePreferenceRead=null;globalThis.__TAURI__.core.invoke('get_preferences').then(value=>{globalThis.__areNativePreferenceRead=value;}); true`);
  const preferences = await wait('globalThis.__areNativePreferenceRead', value => value !== null);
  check('actual native preference readback matches skin and position', preferences.skin === 'cobalt' && preferences.orbPlacement === 'top-right');
  return {schema_version:'are.native-owner-read-journey/v1',stage:expected.stage,checks:checks.length,panels:7,
    actual_ipc:true,renderer:'WebKitGTK',orb:'Slint-owned-dashboard',observe_applies_lessons:false,
    supplied_evidence:epoch,actual_supplied_evidence_composition:true,historical_research_fixture:false,
    input_evidence:'inspector DOM activation, not physical input or assistive technology',
    installation_posture:'not-assessed-by-ui-probe',authority_effect:'none'};
}

async function execute(command, args, env, timeout = 30_000) {
  const child = spawn(command, args, {env, stdio:['ignore','pipe','pipe']});
  let output='', errors='';
  child.stdout.on('data', data => {output += data; if(output.length > 1024*1024) child.kill('SIGKILL');});
  child.stderr.on('data', data => {errors = (errors + data).slice(-2000);});
  const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
  try {const [code] = await once(child,'close'); assert.equal(code,0,`native fixture command failed: ${errors}`);return output;}
  finally {clearTimeout(timer);}
}

export async function createNativeOwnerUiProbe(options = {}) {
  // All refusals precede scratch allocation, file copies and child processes.
  assert.equal(options.launch_authorized, true, 'Explicit disposable Linux GUI launch authorization is required.');
  assert.equal(process.platform, 'linux', 'This native probe is Linux-only.');
  assert.ok(process.env.DISPLAY, 'A test-authorized X11 display is required.');
  for(const path of [options.companion, options.native_orb]) {
    assert.ok(typeof path === 'string' && isAbsolute(path) && existsSync(path) && statSync(path).isFile(), 'Exact current-source executable required.');
  }
  assert.match(options.token ?? '', /^[A-Za-z0-9_-]{32,128}$/u, 'Private owning-observer token required.');
  const source=options.supplied_evidence_source;
  assert.ok(source && Object.keys(source).sort().join(',')==='read_epoch,root'
    && typeof source.read_epoch==='function' && typeof source.root==='string' && isAbsolute(source.root)
    && existsSync(source.root) && lstatSync(source.root).isDirectory(), 'Exact existing supplied-evidence source required.');
  const scratch = mkdtempSync(join(tmpdir(),'are-native-owner-ui-'));
  const bin = join(scratch,'bin'), runtime = join(scratch,'runtime'), preferencesPath = join(scratch,'companion.json');
  const companion = join(bin,'are-companion'), orb = join(bin,'are-native-orb');
  let identities;
  const evolutionRoot=source.root; // Borrowed read-only; its owning helper cleans it up.
  let child, endpoint, env, closed=false;
  const stages=[];
  const stop = async () => {
    if(!child)return;
    const owned=child;child=null;
    const exited=owned.exitCode !== null || owned.signalCode !== null ? Promise.resolve() : once(owned,'close');
    try{process.kill(-owned.pid,'SIGTERM');}catch(error){if(error.code!=='ESRCH')throw error;}
    const timer=setTimeout(()=>{try{process.kill(-owned.pid,'SIGKILL');}catch{}},5000);
    try {await exited;} finally {
      clearTimeout(timer);
      // Reap the exact detached fixture group even if the orb already exited;
      // never scan/kill another user's Companion, gateway or WebKit process.
      try{process.kill(-owned.pid,'SIGKILL');}catch(error){if(error.code!=='ESRCH')throw error;}
    }
  };
  const close = async () => {if(closed)return;closed=true;await stop();rmSync(scratch,{recursive:true,force:true});};
  try {
    mkdirSync(bin,{mode:0o700}); mkdirSync(runtime,{mode:0o700});
    copyFileSync(options.companion,companion); copyFileSync(options.native_orb,orb);
    identities = {companion:hash(companion),native_orb:hash(orb)};
    same(identities,{companion:hash(options.companion),native_orb:hash(options.native_orb)});
    const reservation=createServer();await new Promise(done=>reservation.listen(0,'127.0.0.1',done));
    const port=reservation.address().port;await new Promise(done=>reservation.close(done));
    const inspectorServer=`127.0.0.1:${port}`;
    env={...process.env,ARE_COMPANION_NODE:process.execPath,ARE_COMPANION_ENTRY:join(product,'bin/are.mjs'),
      ARE_COMPANION_PREFERENCES_PATH:preferencesPath,ARE_COMPANION_EVOLUTION_ROOT:evolutionRoot,
      ARE_ADAPTER_OBSERVATION_TOKEN:options.token,HOME:scratch,XDG_RUNTIME_DIR:runtime,
      WEBKIT_INSPECTOR_HTTP_SERVER:inspectorServer,ARE_LINUX_UI_INSPECTOR_SERVER:inspectorServer,
      WEBKIT_DISABLE_COMPOSITING_MODE:'1',GDK_BACKEND:'x11',SLINT_BACKEND:'winit-x11'};
    // This probe has no manager-issued hosted Rejoin URL or extra owner. Never
    // inherit ambient live sources/credentials into its private source graph.
    for(const key of Object.keys(env)) if(key === 'ARE_COMPANION_EVOLUTION_SIGNAL_LOG'
      || key === 'ARE_COMPANION_ADDITIONAL_OBSERVATION_SOCKETS' || key === 'ARE_COMPANION_HOSTED_REJOIN_URL'
      || key === 'ARE_HOSTED_REJOIN_OBSERVATION_TOKEN' || key.startsWith('ARE_COMPANION_ADAPTER_TOKEN_')) delete env[key];
    const start = async () => {
      child=spawn(orb,['--dashboard',companion],{env:{...env,ARE_COMPANION_OBSERVATION_SOCKET:endpoint},detached:true,stdio:['ignore','pipe','pipe']});
      const lines=createInterface({input:child.stdout});
      let errors='';child.stderr.on('data',data=>{errors=(errors+data).slice(-1000);});
      await new Promise((done,fail)=>{
        const timer=setTimeout(()=>{lines.close();fail(Error('native-orb-ready-timeout'));},15000);
        lines.on('line',line=>{if(line==='ARE_NATIVE_ORB_READY'){clearTimeout(timer);lines.close();done();}});
        child.once('error',error=>{clearTimeout(timer);lines.close();fail(error);});
        child.once('exit',()=>{clearTimeout(timer);lines.close();fail(Error(`native-orb-exited: ${errors}`));});
      });
      await execute(orb,['--dashboard',companion],env,15000);
    };
    const inspect = async (threadSnapshot,stage,pending,decisions,adapterBundle) => {
      const epoch=source.read_epoch(stage);
      assert.equal(validSuppliedEvidenceReadEpoch(epoch,stage),true,'native-supplied-epoch-invalid');
      const expected=bindNativeOwnerExpectation(threadSnapshot,stage,pending,decisions,adapterBundle,epoch);
      assert.equal(stage,OBSERVE_OWNER_STAGES.codex[stages.length],'Native stages must retain the owning journey order.');
      if(endpoint && endpoint!==adapterBundle.endpoint) throw Error('Native restart must preserve the exact private observation endpoint.');
      endpoint=adapterBundle.endpoint;if(!child)await start();
      const output=await execute(process.execPath,[join(app,'scripts/inspect-linux-ui.mjs'),'--verify-owned-observe'],
        {...env,ARE_LINUX_UI_NATIVE_OWNER_EXPECT:JSON.stringify(expected)},60000);
      const result=JSON.parse(output.trim());same([result.stage,result.panels,result.actual_ipc],[stage,7,true]);
      same(result.supplied_evidence,epoch);same(source.read_epoch(stage),epoch);stages.push(result);
    };
    const inspectStoppedOwner = async () => {
      assert.ok(child && child.exitCode===null && child.signalCode===null);
      const stage=stages.at(-1).stage,epoch=source.read_epoch(stage);
      const output=await execute(process.execPath,[join(app,'scripts/inspect-linux-ui.mjs'),'--verify-owned-observe-unavailable'],env,45000);
      assert.equal(JSON.parse(output.trim()).owner_unavailable,true);
      same(source.read_epoch(stage),epoch);
    };
    const finish = async () => {
      same(stages.map(row=>row.stage),OBSERVE_OWNER_STAGES.codex);
      const epoch=source.read_epoch('continued');
      const before=readFileSync(preferencesPath);
      await stop();await start();
      const output=await execute(process.execPath,[join(app,'scripts/inspect-linux-ui.mjs'),'--verify-skin','cobalt'],env);
      assert.equal(JSON.parse(output.trim()).skin,'cobalt');same(readFileSync(preferencesPath),before);
      same(source.read_epoch('continued'),epoch);
      return {schema_version:'are.native-owner-ui-join/v1',stages,identities,
        preference_bytes_unchanged_after_fresh_launch:true,cycle_reads_byte_invariant:true,
        supplied_evidence_mutations:'none-by-native-probe',actual_supplied_evidence_composition:true,
        historical_research_fixture:false,physical_input:'not-assessed',
        installation_posture:'not-assessed-by-ui-harness',authority_effect:'none'};
    };
    return {inspect,inspectStoppedOwner,finish,close};
  } catch(error) {await close();throw error;}
}
