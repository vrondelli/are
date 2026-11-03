// Isolated headless CLI fixture. No native Tauri or real preferences are changed.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync, mkdirSync, mkdtempSync, writeFileSync, rmSync, readdirSync, lstatSync, createWriteStream} from 'node:fs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {resolve, join} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {fileURLToPath} from 'node:url';

const app = fileURLToPath(new URL('../', import.meta.url));
const repo = fileURLToPath(new URL('../../../../../', import.meta.url));
const cli = process.env.ARE_PLAYWRIGHT_CLI;
const chromium = process.env.ARE_CHROMIUM;
const playwrightRoot = process.env.ARE_PLAYWRIGHT_ROOT;
assert.ok(cli && chromium && playwrightRoot, 'Select an existing CLI wrapper, Playwright core and Chromium; no download is performed.');
const {yazl} = createRequire(import.meta.url)(join(resolve(playwrightRoot), 'lib/utilsBundle.js'));
const outputRoot = resolve(repo, 'output/playwright/ux-validator');
mkdirSync(outputRoot, {recursive: true});
const output = mkdtempSync(join(outputRoot, 'are-appearance168-'));
for (const directory of ['aria', 'screenshots', 'accessibility', 'measurements', 'traces']) mkdirSync(join(output, directory));
const scratch = mkdtempSync(join(tmpdir(), 'are-appearance-cli-'));
const session = 'are-appearance-' + scratch.split('/').at(-1);
const config = join(scratch, 'config.json');
writeFileSync(config, JSON.stringify({browser: {browserName: 'chromium', isolated: true,
  launchOptions: {headless: true, executablePath: chromium, args: ['--no-sandbox']},
  contextOptions: {viewport: {width: 1200, height: 850}}}, outputDir: output}));
const fixture = `<script>
globalThis.__APPEARANCE_FIXTURE__={writes:[],pending:[],preferences:{skin:'verdant',orbPlacement:'center'}};
const f=globalThis.__APPEARANCE_FIXTURE__;
globalThis.__TAURI__={core:{invoke(name,args){
 if(name==='get_preferences')return new Promise(resolve=>{f.initial=()=>resolve({skin:'verdant',orbPlacement:'center'});});
 if(name==='set_skin'||name==='set_orb_placement'){
  f.writes.push({name,args});return new Promise((resolve,reject)=>f.pending.push({resolve(){
   if(name==='set_skin')f.preferences.skin=args.skin;else f.preferences.orbPlacement=args.placement;
   resolve({...f.preferences});},reject}));
 }
 return Promise.reject(Error('not-configured'));
}}};
</script>`;
const server = createServer((request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  const assets = {'/': ['dashboard.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/app.css': ['app.css', 'text/css']};
  if (!assets[path]) {response.writeHead(404).end(); return;}
  let bytes = readFileSync(resolve(app, 'ui', assets[path][0]));
  if (path === '/') bytes = Buffer.from(bytes.toString().replace('<head>', '<head>' + fixture));
  response.writeHead(200, {'content-type': assets[path][1]}).end(bytes);
});
function command(args, timeout = 30000) {
  return new Promise((done, reject) => {
    const child = spawn(cli, ['-s=' + session, ...args], {cwd: scratch,
      env: {...process.env, NPM_CONFIG_OFFLINE: 'true', NPM_CONFIG_UPDATE_NOTIFIER: 'false'}, stdio: ['ignore', 'pipe', 'pipe']});
    let stdout = '', stderr = '', failure;
    const timer = setTimeout(() => {failure = Error('CLI timeout'); child.kill();}, timeout);
    child.stdout.on('data', bytes => {stdout += bytes; if (stdout.length > 1024 * 1024) {failure = Error('CLI output limit'); child.kill();}});
    child.stderr.on('data', bytes => {stderr = (stderr + bytes).slice(-8000);});
    child.once('error', error => {clearTimeout(timer); reject(error);});
    child.once('close', code => {
      clearTimeout(timer);
      if (failure || code !== 0 || /^### Error/m.test(stdout)) reject(failure ?? Error(`CLI ${code}: ${stdout}\n${stderr}`));
      else done(stdout);
    });
  });
}
let opened = false, failure;
const hashes = Object.fromEntries(['app.js', 'app.css', 'dashboard.html'].map(name =>
  [name, createHash('sha256').update(readFileSync(resolve(app, 'ui', name))).digest('hex')]));
hashes.harness = createHash('sha256').update(readFileSync(fileURLToPath(import.meta.url))).digest('hex');
let observed, traceArchive;
async function archiveTrace() {
  const root = join(output, 'traces'), entries = [];
  let bytes = 0;
  const walk = (directory, prefix = '') => {
    for (const name of readdirSync(directory).sort()) {
      const path = join(directory, name), entry = prefix + name, stat = lstatSync(path);
      assert.ok(!stat.isSymbolicLink(), 'Trace evidence must not follow redirected files.');
      if (stat.isDirectory()) walk(path, entry + '/');
      else {
        assert.ok(stat.isFile(), 'Trace evidence must be regular files.');
        entries.push({path, entry});bytes += stat.size;
        assert.ok(entries.length <= 2000 && bytes <= 128 * 1024 * 1024, 'Trace archive exceeded its evidence budget.');
      }
    }
  };
  walk(root);
  assert.ok(entries.some(row => row.entry.endsWith('.trace')), 'No interaction trace was captured.');
  const zip = new yazl.ZipFile(), target = join(root, 'appearance.zip');
  for (const row of entries) zip.addFile(row.path, row.entry);
  const copied = pipeline(zip.outputStream, createWriteStream(target, {flags:'wx',mode:0o600}));
  zip.end();await copied;
  const archive = readFileSync(target);
  return {path:'traces/appearance.zip',entries:entries.length,source_bytes:bytes,bytes:archive.length,
    sha256:createHash('sha256').update(archive).digest('hex')};
}
try {
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  opened = true;
  await command(['open', `http://127.0.0.1:${server.address().port}/`, '--config=' + config, '--idle-timeout=60000']);
  writeFileSync(join(output, 'initial-cli.txt'), await command(['snapshot', '--filename=' + join(output, 'aria/initial.yml')]));
  await command(['tracing-start']);
  const journey = await command(['run-code', `async (page) => {
    const check=(name,ok)=>{if(!ok)throw Error(name);};
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.locator('.nav-item[data-panel="appearance"]').click();
    await page.locator('[data-skin-choice="cobalt"]').click();
    await page.waitForFunction(()=>__APPEARANCE_FIXTURE__.writes.length===1);
    check('all appearance writes are disabled while outcome is pending',
      await page.locator('[data-skin-choice], [data-orb-placement]').evaluateAll(nodes=>nodes.every(n=>n.disabled)));
    check('pending save is explained locally', /saving|pending|unconfirmed/i.test(await page.locator('#appearance-feedback').innerText()));
    await page.locator('[data-orb-placement="top-left"]').evaluate(n=>n.click());
    check('disabled placement adds no concurrent native request',await page.evaluate(()=>__APPEARANCE_FIXTURE__.writes.length===1));
    await page.evaluate(()=>__APPEARANCE_FIXTURE__.pending.shift().resolve());
    await page.waitForFunction(()=>document.documentElement.dataset.skin==='cobalt');
    await page.evaluate(()=>__APPEARANCE_FIXTURE__.initial());
    await page.waitForTimeout(100);
    check('late initial read cannot overwrite confirmed skin',await page.evaluate(()=>document.documentElement.dataset.skin==='cobalt'));
    await page.locator('[data-orb-placement="top-left"]').click();
    await page.waitForFunction(()=>__APPEARANCE_FIXTURE__.writes.length===2);
    await page.evaluate(()=>__APPEARANCE_FIXTURE__.pending.shift().resolve());
    await page.waitForFunction(()=>document.querySelector('[data-orb-placement="top-left"]').getAttribute('aria-pressed')==='true');
    await page.locator('[data-skin-choice="ember"]').click();
    await page.waitForFunction(()=>__APPEARANCE_FIXTURE__.writes.length===3);
    await page.evaluate(()=>__APPEARANCE_FIXTURE__.pending.shift().reject(Error('private DO_NOT_RENDER_UI_SECRET')));
    await page.waitForFunction(()=>!document.querySelector('[data-skin-choice="ember"]').disabled);
    check('unconfirmed failure is not claimed as rollback',/could not be confirmed/.test(await page.locator('#appearance-feedback').innerText()));
    check('failure does not paint the unconfirmed skin',await page.evaluate(()=>document.documentElement.dataset.skin==='cobalt'));
    check('private exception is withheld',!(await page.locator('body').innerText()).includes('DO_NOT_RENDER_UI_SECRET'));
    for(const name of ['overview','adapters','threads','decisions','evolution','diagnostics','appearance']){
      await page.locator('.nav-item[data-panel="'+name+'"]').focus();await page.keyboard.press('Enter');
      check(name+': real panel and heading focus',await page.locator('#panel-'+name).isVisible()
        &&await page.locator('#panel-'+name+' h1').evaluate(n=>n===document.activeElement));
    }
    await page.setViewportSize({width:340,height:740});
    check('narrow Appearance has no document overflow',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    check('browser has no uncaught journey errors',errors.length===0);
    await page.screenshot({path:${JSON.stringify(join(output, 'screenshots/appearance-narrow.png'))},fullPage:true});
    return {status:'PASS',scope:'fixture-browser-not-native-or-installed',errors,panels:7,
      browser_version:page.context().browser().version(),measurements:await page.evaluate(()=>({viewport:innerWidth,document_width:document.documentElement.scrollWidth})),
      accessibility:await page.locator('[data-skin-choice], [data-orb-placement]').evaluateAll(nodes=>nodes.map(n=>({name:n.innerText,disabled:n.disabled,pressed:n.getAttribute('aria-pressed')})))};
  }`]);
  writeFileSync(join(output, 'journey-cli.txt'), journey);
  const result = /^### Result\n([^\n]+)/m.exec(journey);
  assert.ok(result, 'CLI returned no structured journey result');
  observed = JSON.parse(result[1]);assert.equal(observed.status, 'PASS');
  writeFileSync(join(output, 'measurements/appearance.json'), JSON.stringify(observed.measurements));
  writeFileSync(join(output, 'accessibility/appearance.json'), JSON.stringify({scope:'DOM states, not a screen-reader audit',controls:observed.accessibility}));
  writeFileSync(join(output, 'aria-final-cli.txt'), await command(['snapshot', '--filename=' + join(output, 'aria/final.yml')]));
} catch (error) {failure = error;}
finally {
  if (opened) {
    for (const [name, args] of [['console-cli.txt', ['console']], ['network.txt', ['requests']], ['trace-cli.txt', ['tracing-stop']],
      ['final-screenshot-cli.txt', ['screenshot', '--filename=' + join(output, 'screenshots/final.png')]]]) {
      try {writeFileSync(join(output, name), await command(args));} catch {}
    }
    try {await command(['close']);} catch (error) {failure ??= error;}
  }
  try {traceArchive = await archiveTrace();} catch (error) {failure ??= error;}
  await new Promise(done => server.close(done));
  rmSync(scratch, {recursive: true, force: true});
  writeFileSync(join(output, 'run-metadata.json'), JSON.stringify({schema_version:'are.appearance-browser-evidence/v1',
    status:failure?'FAIL':'PASS',headless:true,offline:true,source_hashes:hashes,
    browser_version:observed?.browser_version??null,library_overlay:process.env.LD_LIBRARY_PATH??null,
    trace_archive:traceArchive??null,
    native_tauri:false,real_preferences:false,fixture_calibration:'project regression, not reusable UX promotion',
    residue:['native input','screen readers','contrast','subjective usability','installed persistence'],
    failure:failure?.message??null},null,2));
  const captured = name => {try{return readFileSync(join(output,name),'utf8');}catch{return null;}};
  writeFileSync(join(output, 'console-network.json'), JSON.stringify({console:captured('console-cli.txt'),network:captured('network.txt')}));
  writeFileSync(join(output, 'findings.json'), JSON.stringify({status:failure?'FAIL':'PASS',observed,
    source_card:'apps/desktop-companion/docs/ux/APPEARANCE.md#state-contract',
    claim_class:'deterministic project state checks, not universal UX or WCAG certification',failure:failure?.message??null},null,2));
  writeFileSync(join(output, 'summary.md'), '# Appearance browser evidence\n\nStatus: '+(failure?'FAIL':'PASS')+
    '. Isolated fixture, not native/installed acceptance.\n\nThe source card is the Appearance UX state contract. No real preferences are changed.\n\n## Open Questions\n\nNative input, screen readers, contrast, installed persistence and subjective usability remain unqualified.\n');
  writeFileSync(join(output, 'residue-ledger.yml'), 'native_input: not_run\nscreen_reader: not_run\ncontrast: not_run\ninstalled_persistence: not_run\nsubjective_usability: human_study\nreusable_validator_promotion: not_claimed\n');
}
console.log(JSON.stringify({status:failure?'FAIL':'PASS',output,source_hashes:hashes}));
if (failure) throw failure;
