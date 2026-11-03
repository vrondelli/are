import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
import test from "node:test";
import {FINISHING_LIMITS, FINISHING_PLAN_SOURCE_REFS, FINISHING_SOURCES, inspectFinishingBaseline, readFinishingSource, validateFinishingBaseline} from "../src/finishing-baseline.mjs";

const load = () => JSON.parse(readFileSync(new URL("../src/finishing-baseline.candidate.json", import.meta.url)));
const loadReleaseSelections = () => JSON.parse(readFileSync(new URL("../src/finishing-release-selections.candidate.json", import.meta.url)));
const loadClientSelection = () => loadReleaseSelections().client;
const digest = (value) => createHash("sha256").update(value).digest("hex");
const bytes = (value) => Buffer.from(JSON.stringify(value));

// Virtual closed source set: Core tests need no optional app, DSH or parent docs.
function fixture() {
  const map = new Map(Object.values(FINISHING_SOURCES).map((reference) => [reference,Buffer.from(reference.endsWith(".json") ? "{}" : "source hook\n")]));
  const document = Buffer.from("# Frozen source fixture\n");
  for (const reference of FINISHING_PLAN_SOURCE_REFS) map.set(`repo:${reference}`,document);
  const baseline = load();
  const selection = {schema_version:"are.dsh-host-plan-selection/v1",parent_plan_ref:FINISHING_PLAN_SOURCE_REFS[2],parent_plan_digest:digest(document),
    feature_obligations:baseline.obligations.map(({obligation_id}) => ({obligation_id,status:"active"})),
    unresolved_decisions:baseline.decisions.map(({decision_id}) => ({decision_id,question:`Question ${decision_id}`})),
    source_refs:FINISHING_PLAN_SOURCE_REFS.map((source_ref) => ({source_ref,source_digest:digest(document)}))};
  const profile = {schema_version:"are.product-profile/v2",version:"test-source",components:[
    {component_id:"codex-app-server-wrapper",path:"packages/codex-app-server-wrapper",required:true,layer:"core",maturity:"candidate",default_enabled:true,install_posture:"required"},
    {component_id:"dsh-gateway-backend-adapter",path:"packages/dsh-gateway-backend-adapter",required:false,layer:"extension",maturity:"experimental",default_enabled:false,install_posture:"optional"},
    {component_id:"evolution-runtime",path:"packages/evolution-runtime",required:false,layer:"research",maturity:"experimental",default_enabled:false,install_posture:"development-only"},
  ],integrations:[]};
  map.set(FINISHING_SOURCES.plan_selection,bytes(selection));
  baseline.plan_selection_digest = digest(map.get(FINISHING_SOURCES.plan_selection));
  map.set(FINISHING_SOURCES.baseline,bytes(baseline)); map.set(FINISHING_SOURCES.product,bytes(profile));
  for (const key of ["core_package","companion_config","dsh_package","codex_package","evolution_package"]) map.set(FINISHING_SOURCES[key],bytes({version:"test-source"}));
  map.set(FINISHING_SOURCES.companion_manifest,Buffer.from('[package]\nversion = "test-source"\n'));
  const selections = loadReleaseSelections(), clientSelection = selections.client;
  const codexProfile = {schema_version:"are.codex-wrapper-repository-profile/v4",profile_id:"are-owned-codex-0162-alpha17-candidate",
    protocol_binding:{observed_codex_version:"codex-cli 0.162.0-alpha.17.2"}};
  map.set(FINISHING_SOURCES.codex_candidate_profile,bytes(codexProfile));
  clientSelection.candidate_profile.sha256=digest(map.get(FINISHING_SOURCES.codex_candidate_profile));
  map.set(FINISHING_SOURCES.release_selections,bytes(selections));
  const calls = [];
  return {map,calls,selection,baseline,reader(reference) { calls.push(reference); if (!map.has(reference)) throw Error("private exception must not escape"); return map.get(reference); },rebindSelection() {
    map.set(FINISHING_SOURCES.plan_selection,bytes(selection));baseline.plan_selection_digest=digest(map.get(FINISHING_SOURCES.plan_selection));map.set(FINISHING_SOURCES.baseline,bytes(baseline));
  }};
}

test("candidate retains the whole 35/11/five/seven scope and closed qualification posture", () => {
  const baseline=load(); assert.equal(validateFinishingBaseline(baseline).status,"PASS");
  assert.equal(baseline.obligations.length,35);assert.equal(baseline.decisions.length,11);assert.equal(baseline.milestones.length,5);
  assert.equal(baseline.obligations.filter((row) => row.obligation_id.startsWith("UI-")).length,7);
  assert.ok(baseline.composition.every((row) => row.artifact===null && row.qualification==="unqualified"));
  assert.ok(baseline.milestones.every((row) => row.status==="open"));
});

const negatives = [
  ["unknown root key",b=>b.secrets={},"baseline-shape"],
  ["omit obligation",b=>b.obligations.pop(),"obligations-coverage"],
  ["duplicate obligation",b=>b.obligations[1]=b.obligations[0],"obligations-coverage"],
  ["omit UI",b=>b.obligations=b.obligations.filter(r=>r.obligation_id!=="UI-Evolution"),"obligations-coverage"],
  ["omit decision",b=>b.decisions.pop(),"decisions-coverage"],
  ["omit component",b=>b.composition.pop(),"composition-coverage"],
  ["fake installed artifact",b=>b.composition[0].artifact="candidate020.exe","artifact-claim"],
  ["fake readiness",b=>b.product_qualified=true,"candidate-posture"],
  ["unsupported OS",b=>b.platforms[0].platform="macOS","platforms-coverage"],
  ["unselected OS version",b=>b.platforms[0].os_version="invented","platform-claim"],
  ["unknown nested key",b=>b.tasks[0].token="private","task-shape"],
  ["fake milestone complete",b=>b.milestones[0].status="complete","milestone-claim"],
  ["silently resolve choice",b=>b.decisions[0].status="resolved","decision-posture"],
  ["invent owner",b=>b.decisions[0].assigned_owner="someone","decision-posture"],
  ["unknown task ref",b=>b.tasks[1].depends_on=["unknown"],"task-reference"],
  ["DAG cycle",b=>b.tasks[0].depends_on=["D"],"dag-cycle"],
  ["weaken DAG",b=>b.tasks.find(r=>r.task_id==="O").depends_on=["U"],"dag-coverage"],
  ["wrong UI owner",b=>b.obligations.find(r=>r.obligation_id==="UI-Threads").task_id="A","ui-owner"],
  ["blank acceptance",b=>b.obligations[0].acceptance="","acceptance-map"],
  ["oversized contract",b=>b.extra="x".repeat(FINISHING_LIMITS.document_bytes),"document-limit"],
];
for (const [name,mutate,reason] of negatives) test(`refuses ${name}`,()=>{const baseline=load();mutate(baseline);assert.throws(()=>validateFinishingBaseline(baseline),new RegExp(`finishing\\.${reason}`));});

test("inspection is deterministic, bounded and content-free; declared active never means qualified",()=>{
  const f=fixture();const first=inspectFinishingBaseline({read_source:f.reader});const count=f.calls.length;
  const second=inspectFinishingBaseline({read_source:f.reader});assert.deepEqual(first,second);
  assert.equal(first.status,"PASS");assert.equal(first.product_qualified,false);assert.equal(first.authority_effect,"none");
  assert.equal(first.obligations.length,35);assert.equal(first.decisions.length,11);
  assert.ok(first.obligations.every(r=>r.declared_plan_status==="active"&&r.qualification_status==="unqualified"&&r.owner_role));
  assert.equal(count,new Set(f.calls.slice(0,count)).size);assert.ok(count<=FINISHING_LIMITS.maximum_reads);
  assert.ok(!JSON.stringify(first).includes("# Frozen source fixture"));
  assert.ok(first.gaps.includes("finishing.companion-not-declared"));
  assert.equal(first.composition.find(r=>r.component_id==="Codex").supported_client,null);
});

test('Companion composition projects its actual optional source contract, not installation or activation', () => {
  const f = fixture(), profile = JSON.parse(f.map.get(FINISHING_SOURCES.product));
  const current = JSON.parse(readFileSync(new URL('../product.json', import.meta.url)));
  const declaration = current.components.find(row => row.component_id === 'desktop-companion');
  assert.ok(declaration, 'the current product must declare Companion without needing its optional source tree');
  profile.components.push(declaration);
  // The selected source view and MCP bridge are real source dependencies,
  // not full Evolution research admission or installed service evidence.
  for (const id of ['evolution-supplied-evidence-source','are-mcp-server'])
    profile.components.push(current.components.find(row => row.component_id === id));
  f.map.set(FINISHING_SOURCES.product, bytes(profile));
  const report = inspectFinishingBaseline({read_source:f.reader});
  const row = report.composition.find(row => row.component_id === 'Companion');
  assert.equal(report.status, 'PASS');assert.equal(f.calls.length, FINISHING_LIMITS.maximum_reads);
  assert.equal(row.current_default_enabled, false);assert.equal(row.install_posture, 'optional');
  assert.deepEqual(row.source_dependencies, ['dsh-gateway-backend-adapter', 'evolution-supplied-evidence-source','are-mcp-server']);
  assert.deepEqual(row.source_manifest, {kind:'tauri-json',path:'src-tauri/tauri.conf.json'});
  assert.equal(row.artifact, null);assert.equal(row.qualification, 'unqualified');
  assert.equal(report.gaps.includes('finishing.companion-not-declared'), false);
  assert.ok(report.gaps.includes('finishing.installed-artifact-unqualified:Companion'));
  assert.equal(report.product_qualified, false);
  assert.ok(report.milestones.every(row => row.status === 'open'));
  assert.equal(report.obligations.length, 35);assert.equal(report.decisions.length, 11);
});

test('Evolution source view is visible without promoting the full research package or extra reads', () => {
  const f=fixture(), profile=JSON.parse(f.map.get(FINISHING_SOURCES.product));
  profile.components.push(JSON.parse(readFileSync(new URL('../product.json',import.meta.url)))
    .components.find(row=>row.component_id==='evolution-supplied-evidence-source'));
  f.map.set(FINISHING_SOURCES.product,bytes(profile));
  const r=inspectFinishingBaseline({read_source:f.reader}), e=r.composition.find(row=>row.component_id==='Evolution');
  assert.equal(r.status,'PASS');assert.equal(f.calls.length,40);assert.equal(e.install_posture,'development-only');
  assert.equal(e.source_view.component_id,'evolution-supplied-evidence-source');
  assert.equal(e.source_view.install_posture,'optional');assert.equal(e.source_view.default_enabled,false);
  assert.ok(e.source_view.source_files.includes('profiles/supplied-evidence-v1.json'));
  assert.equal(e.artifact,null);assert.equal(e.qualification,'unqualified');
  assert.ok(r.milestones.every(row=>row.status==='open'));assert.equal(r.product_qualified,false);
});

test("explicit owned-client choice projects the real launcher, host, manager and UI, not the stock proxy",()=>{
  const f=fixture(), report=inspectFinishingBaseline({read_source:f.reader});
  assert.equal(report.status,"PASS");
  assert.equal(report.client_selection.selected_client,"are-owned-controlled-client");
  assert.equal(report.client_selection.qualification,"unqualified");
  assert.equal(report.client_selection.current_chat_control,false);
  assert.equal(report.client_selection.candidate_profile.sha256,digest(f.map.get(FINISHING_SOURCES.codex_candidate_profile)));
  const codex=report.composition.find(row=>row.component_id==="Codex");
  assert.equal(codex.selected_client,"are-owned-controlled-client");assert.equal(codex.supported_client,null);
  for(const key of ["codex_owned_client","codex_client_host","codex_managed_session","codex_client_ui","codex_candidate_profile"]) {
    assert.ok(codex.source_refs.includes(FINISHING_SOURCES[key]),key);
    assert.ok(report.obligations.find(row=>row.task_id==="C").source_hook_refs.includes(FINISHING_SOURCES[key]),key);
  }
  assert.equal(codex.source_refs.includes(FINISHING_SOURCES.codex_stock_proxy),false);
  assert.deepEqual(report.separate_integrations[0].source_hook_refs,[FINISHING_SOURCES.codex_stock_proxy]);
  assert.equal(report.separate_integrations[0].selected_for_first_release,false);
  assert.equal(report.decisions.find(row=>row.decision_id==="stock-codex").status,"unresolved");
  assert.equal(report.decisions.find(row=>row.decision_id==="stock-codex").current_selection.selected_client,"are-owned-controlled-client");
  assert.equal(report.gaps.includes("finishing.decision-unresolved:stock-codex"),false,
    "first target is chosen; do not ask again or make stock qualification its prerequisite");
  assert.ok(report.gaps.includes("finishing.selected-client-qualification-unproved"));
  assert.ok(report.decisions.filter(row=>!["stock-codex","finishing-learning","finishing-evolution"].includes(row.decision_id)).every(row=>row.current_selection===null));
  for(const row of report.obligations) {
    assert.deepEqual(row.depends_on_task_ids,report.tasks.find(task=>task.task_id===row.task_id).depends_on);
    assert.deepEqual(row.decision_dependency_ids,report.decisions.filter(decision=>decision.affected_tasks.includes(row.task_id)).map(decision=>decision.decision_id));
    assert.equal(row.qualification_status,"unqualified");
  }
  assert.equal(JSON.stringify(report).includes(loadClientSelection().user_answer),false,"raw user reply is not emitted");
});

test("owned-first selection keeps stock Desktop C0 visible but separate from first-release proof", () => {
  const f = fixture(), report = inspectFinishingBaseline({read_source:f.reader});
  const stock = report.obligations.find(row => row.obligation_id === 'C0');
  assert.equal(stock.first_finish_scope, 'separately-qualified-integration');
  assert.equal(stock.qualification_target, 'stock-codex-desktop');
  assert.equal(stock.acceptance, f.baseline.obligations.find(row => row.obligation_id === 'C0').acceptance);
  assert.equal(stock.qualification_status, 'unqualified');
  assert.deepEqual(stock.source_hook_refs, [FINISHING_SOURCES.release_selections, FINISHING_SOURCES.codex_stock_proxy]);
  assert.match(stock.required_evidence, /Stock Desktop New Chat/);
  assert.match(stock.required_evidence, /cannot qualify/);
  assert.match(stock.remaining_gap, /separate integration/);
  assert.deepEqual(report.separate_integrations[0].obligation_ids, ['C0']);
  for (const id of ['P1e', 'C0a', 'C1', 'C2'])
    assert.equal(report.obligations.find(row => row.obligation_id === id).first_finish_scope, 'required', id);
  assert.deepEqual(report.obligations.filter(row => row.first_finish_scope === 'later-separately-scoped')
    .map(row => row.obligation_id), ['A1', 'A2', 'E0', 'E1', 'H1', 'W1']);
  assert.equal(report.obligations.length, 35); assert.equal(report.decisions.length, 11);
  assert.equal(report.source_identities.length, 40); assert.equal(f.calls.length, 40);
  assert.ok(report.milestones.every(row => row.status === 'open'));
  assert.equal(report.product_qualified, false); assert.equal(report.client_selection.current_chat_control, false);
});

test("missing, invalid or drifting owned selection cannot silently defer stock-client qualification", () => {
  for (const mutate of [
    f => f.map.delete(FINISHING_SOURCES.release_selections),
    f => f.map.delete(FINISHING_SOURCES.codex_candidate_profile),
    f => {const bundle = JSON.parse(f.map.get(FINISHING_SOURCES.release_selections));
      bundle.client.selected_client = 'stock-codex-desktop'; f.map.set(FINISHING_SOURCES.release_selections, bytes(bundle));},
    f => {const bundle = JSON.parse(f.map.get(FINISHING_SOURCES.release_selections));
      bundle.client.candidate_profile.sha256 = '0'.repeat(64); f.map.set(FINISHING_SOURCES.release_selections, bytes(bundle));},
    f => {const bundle = JSON.parse(f.map.get(FINISHING_SOURCES.release_selections));
      bundle.client = null; f.map.set(FINISHING_SOURCES.release_selections, bytes(bundle));},
  ]) {
    const f = fixture(); mutate(f);
    const report = inspectFinishingBaseline({read_source:f.reader});
    const stock = report.obligations.find(row => row.obligation_id === 'C0');
    assert.equal(report.status, 'INCOMPLETE'); assert.equal(report.client_selection, null);
    assert.equal(stock.first_finish_scope, 'unresolved-client-selection');
    assert.equal(stock.qualification_target, 'stock-codex-desktop');
    assert.equal(stock.qualification_status, 'unqualified');
    assert.match(stock.remaining_gap, /missing or unverified/);
    assert.equal(report.obligations.find(row => row.obligation_id === 'C1').first_finish_scope, 'required');
    assert.equal(report.product_qualified, false); assert.equal(report.obligations.length, 35);
    assert.equal(report.decisions.length, 11); assert.ok(report.source_identities.length <= 40);
  }
});

test("Observe is a selected release default, not interpreter selection, activation or qualified startup",()=>{
  const f=fixture(), report=inspectFinishingBaseline({read_source:f.reader});
  assert.equal(report.status,"PASS");
  assert.equal(report.learning_selection.selected_default_mode,"observe");
  assert.equal(report.learning_selection.lesson_application,"disabled-in-observe");
  assert.equal(report.learning_selection.semantic_interpreter,null);
  assert.equal(report.learning_selection.live_activation_authorized,false);
  assert.equal(report.learning_selection.qualification,"unqualified");
  assert.equal(report.learning_selection.authority_effect,"none");
  assert.equal(report.decisions.find(row=>row.decision_id==="finishing-learning").status,"unresolved");
  assert.deepEqual(report.decisions.find(row=>row.decision_id==="finishing-learning").current_selection,report.learning_selection);
  assert.deepEqual(report.learning_selection.unresolved_aspects,["semantic-interpreter","installed-startup-qualification"]);
  assert.equal(report.gaps.includes("finishing.decision-unresolved:finishing-learning"),false,"Do not ask again for the already-selected mode.");
  for(const gap of ["finishing.selected-learning-startup-qualification-unproved","finishing.learning-interpreter-unselected","finishing.decision-unresolved:semantic-provider"]) assert.ok(report.gaps.includes(gap),gap);
  assert.ok(report.obligations.find(row=>row.task_id==="F").source_hook_refs.includes(FINISHING_SOURCES.release_selections));
  assert.equal(report.source_identities.length,40);assert.equal(FINISHING_LIMITS.maximum_reads,40);
  assert.equal(JSON.stringify(report).includes("Observe (recommended)"),false,"The raw reply is not public report content.");
  assert.ok(report.milestones.every(row=>row.status==="open"));
});

test("supplied-evidence Evolution is a recorded mode, not profile currentness, activation or resource acceptance",()=>{
  const f=fixture(), report=inspectFinishingBaseline({read_source:f.reader}), selection=report.evolution_selection;
  assert.equal(report.status,"PASS"); assert.equal(selection.selected_mode,"validate-supplied-evidence");
  assert.equal(selection.research,"disabled"); assert.equal(selection.upgrade,"disabled");
  assert.equal(selection.lesson_application,"disabled-in-observe");
  assert.equal(selection.operational_profile_ref,"are:packages/evolution-runtime/profiles/supplied-evidence-v1.json");
  assert.equal(selection.profile_posture,"candidate-reference-not-currentness-proof");
  assert.equal(selection.source_digest,digest(f.map.get(FINISHING_SOURCES.release_selections)));
  assert.equal(selection.qualification,"unqualified"); assert.equal(selection.live_activation_authorized,false);
  assert.equal(selection.authority_effect,"none"); assert.equal(report.product_qualified,false);
  assert.equal(report.composition.find(row=>row.component_id==="Evolution").selected_evolution_mode,selection.selected_mode);
  assert.deepEqual(report.decisions.find(row=>row.decision_id==="finishing-evolution").current_selection,selection);
  assert.equal(report.decisions.find(row=>row.decision_id==="finishing-evolution").status,"unresolved","Frozen parent decision includes broader unresolved qualification.");
  assert.equal(report.gaps.includes("finishing.decision-unresolved:finishing-evolution"),false,"Do not ask again for the selected mode.");
  for(const gap of ["finishing.selected-evolution-profile-qualification-unproved","finishing.evolution-profile-currentness-unproved","finishing.evolution-whole-product-budgets-unselected","finishing.resource-budgets-unselected"])
    assert.ok(report.gaps.includes(gap),gap);
  assert.ok(report.obligations.filter(row=>row.task_id==="E").every(row=>row.source_hook_refs.includes(FINISHING_SOURCES.release_selections)));
  assert.equal(report.source_identities.length,40); assert.equal(f.calls.length,40);
  assert.equal(f.calls.includes(selection.operational_profile_ref),false,"Do not hide a profile read outside the fixed source budget.");
  assert.equal(JSON.stringify(report).includes("Validate supplied evidence first (recommended)"),false);
  assert.ok(report.milestones.every(row=>row.status==="open"));
});

test("the Evolution choice cannot fabricate new research, upgrades, application, private paths or support",()=>{
  for(const mutate of [v=>v.selected_mode="research-and-experiment",v=>v.selected_mode="off",
    v=>v.user_answer="invented",v=>v.research="enabled",v=>v.upgrade="enabled",
    v=>v.lesson_application="enabled",v=>v.live_activation_authorized=true,v=>v.authority_effect="grant",
    v=>v.qualification="qualified",v=>v.profile_posture="current-and-qualified",
    v=>v.selection_scope="current-live-installation",v=>v.decision_id="finishing-learning",
    v=>v.schema_version="unknown",v=>v.operational_profile_ref="repo:private/state.json",
    v=>v.decision_record_ref="repo:private/state.json",v=>v.open_questions_ref="repo:private/secrets.json",
    v=>v.private_note="private sentinel",v=>delete v.operational_profile_ref]) {
    const f=fixture(), bundle=JSON.parse(f.map.get(FINISHING_SOURCES.release_selections));
    mutate(bundle.evolution); f.map.set(FINISHING_SOURCES.release_selections,bytes(bundle));
    const report=inspectFinishingBaseline({read_source:f.reader});
    assert.equal(report.status,"INCOMPLETE"); assert.equal(report.evolution_selection,null);
    assert.equal(report.client_selection.selected_client,"are-owned-controlled-client");
    assert.equal(report.learning_selection.selected_default_mode,"observe");
    assert.equal(report.composition.find(row=>row.component_id==="Evolution").selected_evolution_mode,null);
    assert.equal(report.product_qualified,false); assert.equal(JSON.stringify(report).includes("private sentinel"),false);
    assert.equal(f.calls.some(ref=>ref.startsWith("repo:private/")),false);
    assert.deepEqual([report.obligations.length,report.decisions.length,report.milestones.length],[35,11,5]);
  }
});

test("missing Evolution or historical selection versions cannot fall back to a claimed answer",()=>{
  for(const mutate of [b=>delete b.evolution,b=>b.evolution=null,b=>b.evolution={},b=>b.schema_version="are.finishing-release-selections/v1"]) {
    const f=fixture(), bundle=JSON.parse(f.map.get(FINISHING_SOURCES.release_selections));
    mutate(bundle);f.map.set(FINISHING_SOURCES.release_selections,bytes(bundle));
    const report=inspectFinishingBaseline({read_source:f.reader});
    assert.equal(report.status,"INCOMPLETE");assert.equal(report.evolution_selection,null);
    assert.ok(report.gaps.includes("finishing.decision-unresolved:finishing-evolution"));
    assert.equal(report.product_qualified,false);assert.equal(f.calls.length,40);
  }
});

test("invalid independent client or learning answers do not erase the recorded Evolution choice",()=>{
  for(const section of ["client","learning"]) {
    const f=fixture(), bundle=JSON.parse(f.map.get(FINISHING_SOURCES.release_selections));
    bundle[section].qualification="qualified";f.map.set(FINISHING_SOURCES.release_selections,bytes(bundle));
    const report=inspectFinishingBaseline({read_source:f.reader});
    assert.equal(report.status,"INCOMPLETE");assert.equal(report[`${section}_selection`],null);
    assert.equal(report.evolution_selection.selected_mode,"validate-supplied-evidence");
    assert.equal(report.evolution_selection.live_activation_authorized,false);
  }
});

test("the closed learning choice rejects fabricated modes, application, interpreters and private refs",()=>{
  for(const mutate of [v=>v.selected_default_mode="apply-scoped",v=>v.selected_default_mode="off",
    v=>v.user_answer="invented",v=>v.lesson_application="enabled",v=>v.semantic_interpreter="private sentinel",
    v=>v.qualification="qualified",v=>v.live_activation_authorized=true,v=>v.authority_effect="grant",
    v=>v.selection_scope="current-live-installation",v=>v.decision_id="finishing-evolution",
    v=>v.schema_version="unknown",v=>v.decision_record_ref="repo:private/secrets.json",
    v=>v.open_questions_ref="repo:private/state.json",v=>v.private_note="private sentinel",
    v=>delete v.semantic_interpreter]) {
    const f=fixture(), bundle=loadReleaseSelections();
    bundle.client.candidate_profile.sha256=digest(f.map.get(FINISHING_SOURCES.codex_candidate_profile));
    mutate(bundle.learning);f.map.set(FINISHING_SOURCES.release_selections,bytes(bundle));
    const report=inspectFinishingBaseline({read_source:f.reader});
    assert.equal(report.status,"INCOMPLETE");assert.equal(report.learning_selection,null);
    assert.equal(report.client_selection.selected_client,"are-owned-controlled-client","Independent valid client choice survives a bad learning record.");
    assert.equal(JSON.stringify(report).includes("private sentinel"),false);
    assert.equal(f.calls.some(ref=>ref.startsWith("repo:private/")),false);
    assert.equal(report.product_qualified,false);
  }
});

test("release-selection bundle drift or a missing learning answer cannot silently fall back",()=>{
  for(const mutate of [b=>b.schema_version="old",b=>b.authority_effect="grant",b=>b.private_note="private sentinel",
    b=>b.open_questions_ref="repo:private/state.json",b=>delete b.learning,b=>b.learning=null,b=>b.learning={}]) {
    const f=fixture(), bundle=JSON.parse(f.map.get(FINISHING_SOURCES.release_selections));
    mutate(bundle);f.map.set(FINISHING_SOURCES.release_selections,bytes(bundle));
    const report=inspectFinishingBaseline({read_source:f.reader});
    assert.equal(report.status,"INCOMPLETE");assert.equal(report.learning_selection,null);
    assert.equal(report.product_qualified,false);assert.equal(report.obligations.length,35);assert.equal(report.decisions.length,11);
    assert.equal(JSON.stringify(report).includes("private sentinel"),false);
    assert.equal(f.calls.some(ref=>ref.includes("finishing-client-selection.candidate.json")),false,"Historical record is not an implicit selection fallback.");
  }
});

test("current release selection binds the approved successor without promoting or rewriting historical alpha.2",()=>{
  const selection=loadClientSelection();
  const profile=readFinishingSource(FINISHING_SOURCES.codex_candidate_profile);
  assert.equal(selection.candidate_profile.sha256,digest(profile));
  assert.equal(selection.candidate_profile.profile_id,"are-owned-codex-0162-alpha17-candidate");
  assert.equal(selection.candidate_profile.observed_codex_version,"codex-cli 0.162.0-alpha.17.2");
  assert.equal(selection.qualification,"unqualified");assert.equal(selection.current_chat_control,false);
  const historical=JSON.parse(readFileSync(new URL("../src/finishing-client-selection.candidate.json",import.meta.url)));
  assert.equal(historical.candidate_profile.observed_codex_version,"codex-cli 0.162.0-alpha.2");
  assert.notEqual(historical.candidate_profile.source_ref,FINISHING_SOURCES.codex_candidate_profile);
});

test("a rebound historical alpha.2 profile cannot replace the selected successor",()=>{
  const f=fixture(),profile={schema_version:"are.codex-wrapper-repository-profile/v4",
    profile_id:"are-owned-codex-0162-candidate",protocol_binding:{observed_codex_version:"codex-cli 0.162.0-alpha.2"}};
  f.map.set(FINISHING_SOURCES.codex_candidate_profile,bytes(profile));
  const bundle=JSON.parse(f.map.get(FINISHING_SOURCES.release_selections));
  Object.assign(bundle.client.candidate_profile,{profile_id:profile.profile_id,
    observed_codex_version:profile.protocol_binding.observed_codex_version,sha256:digest(bytes(profile))});
  f.map.set(FINISHING_SOURCES.release_selections,bytes(bundle));
  const report=inspectFinishingBaseline({read_source:f.reader});
  assert.equal(report.status,"INCOMPLETE");assert.equal(report.client_selection,null);
  assert.ok(report.gaps.includes("finishing.client-profile-posture"));
  assert.equal(report.learning_selection.selected_default_mode,"observe");
  assert.equal(report.evolution_selection.selected_mode,"validate-supplied-evidence");
});

test("client qualification drift does not erase the independently recorded Observe decision",()=>{
  const f=fixture(), bundle=JSON.parse(f.map.get(FINISHING_SOURCES.release_selections));
  bundle.client.candidate_profile.sha256="f".repeat(64);
  f.map.set(FINISHING_SOURCES.release_selections,bytes(bundle));
  const report=inspectFinishingBaseline({read_source:f.reader});
  assert.equal(report.status,"INCOMPLETE");assert.equal(report.client_selection,null);
  assert.equal(report.learning_selection.selected_default_mode,"observe");
  assert.equal(report.learning_selection.live_activation_authorized,false);
  assert.ok(report.gaps.includes("finishing.client-profile-drift"));
});

test("a client-choice record cannot fabricate support, activation, stock selection or arbitrary source access",()=>{
  for(const mutate of [v=>v.secret="private sentinel",v=>v.qualification="qualified",v=>v.current_chat_control=true,
    v=>v.authority_effect="grant",v=>v.selected_client="stock-codex-desktop",v=>v.user_answer="invented approval",
    v=>v.stock_desktop="qualified",v=>v.profile_posture="activated",v=>v.decision_id="finishing-evolution",
    v=>v.candidate_profile.source_ref="repo:private/secrets.json",v=>v.candidate_profile.sha256="not-a-digest",
    v=>v.candidate_profile.profile_id="different-profile",v=>v.candidate_profile.observed_codex_version="codex-cli 0.155.0",
    v=>v.candidate_profile.token="private sentinel",v=>v.decision_record_ref="repo:private/state.json"]) {
    const f=fixture(), bundle=JSON.parse(f.map.get(FINISHING_SOURCES.release_selections)), value=bundle.client;mutate(value);
    f.map.set(FINISHING_SOURCES.release_selections,bytes(bundle));const report=inspectFinishingBaseline({read_source:f.reader});
    assert.equal(report.status,"INCOMPLETE",JSON.stringify(value));assert.equal(report.client_selection,null);
    assert.equal(report.product_qualified,false);assert.equal(report.composition.find(row=>row.component_id==="Codex").supported_client,null);
    assert.equal(f.calls.some(ref=>ref.startsWith("repo:private/")),false);
    assert.equal(JSON.stringify(report).includes("private sentinel"),false);
    assert.equal(report.obligations.length,35);assert.equal(report.decisions.length,11);assert.equal(report.milestones.length,5);
  }
});

test("client profile digest and declared native identity must join without silent historical fallback",()=>{
  for(const rebind of [false,true]) {
    const f=fixture();const profile=JSON.parse(f.map.get(FINISHING_SOURCES.codex_candidate_profile));
    profile.protocol_binding.observed_codex_version="codex-cli 0.155.0";
    f.map.set(FINISHING_SOURCES.codex_candidate_profile,bytes(profile));
    if(rebind) {const selection=JSON.parse(f.map.get(FINISHING_SOURCES.release_selections));
      selection.client.candidate_profile.sha256=digest(bytes(profile));f.map.set(FINISHING_SOURCES.release_selections,bytes(selection));}
    const report=inspectFinishingBaseline({read_source:f.reader});assert.equal(report.status,"INCOMPLETE");
    assert.ok(report.gaps.includes("finishing.client-profile-drift"));assert.equal(report.client_selection,null);
    assert.equal(report.composition.find(row=>row.component_id==="Codex").supported_client,null);
  }
});

test("missing owned sources remain unavailable and the choice record obeys physical byte bounds",()=>{
  for(const key of ["release_selections","codex_candidate_profile","codex_owned_client","codex_client_host","codex_managed_session","codex_client_ui"]) {
    const f=fixture();f.map.delete(FINISHING_SOURCES[key]);const report=inspectFinishingBaseline({read_source:f.reader});
    assert.equal(report.status,"INCOMPLETE",key);assert.ok(report.gaps.includes(`finishing.source-unavailable:${key}`));
    assert.equal(report.composition.find(row=>row.component_id==="Codex").source_status,"unavailable");
    assert.equal(report.product_qualified,false);assert.equal(report.composition.find(row=>row.component_id==="Codex").supported_client,null);
  }
  const f=fixture();f.map.set(FINISHING_SOURCES.release_selections,Buffer.alloc(FINISHING_LIMITS.document_bytes+1));
  const report=inspectFinishingBaseline({read_source:f.reader});assert.equal(report.status,"INCOMPLETE");
  assert.equal(report.client_selection,null);assert.ok(report.gaps.includes("finishing.source-unavailable:release_selections"));
  assert.ok(f.calls.length<=FINISHING_LIMITS.maximum_reads);
});

test("changed selection or frozen parent fails closed",()=>{
  for (const reference of [FINISHING_SOURCES.plan_selection,`repo:${FINISHING_PLAN_SOURCE_REFS[2]}`]) {
    const f=fixture();f.map.set(reference,Buffer.concat([f.map.get(reference),Buffer.from("\n")]));
    const result=inspectFinishingBaseline({read_source:f.reader});assert.equal(result.status,"FAIL");assert.equal(result.product_qualified,false);
  }
});

test("rebound selections cannot omit obligations, substitute private sources or hide digest drift",()=>{
  for (const mutate of [s=>s.feature_obligations.pop(),s=>s.unresolved_decisions.pop(),s=>s.source_refs[0].source_ref="private/secrets.json",s=>s.source_refs[0].source_digest="0".repeat(64)]) {
    const f=fixture();mutate(f.selection);f.rebindSelection();const report=inspectFinishingBaseline({read_source:f.reader});assert.equal(report.status,"FAIL");
    assert.ok(!f.calls.includes("repo:private/secrets.json"));
  }
});

test("missing source hook and version mismatch are incomplete, not ready",()=>{
  const f=fixture();f.map.delete(FINISHING_SOURCES.companion_bridge);let result=inspectFinishingBaseline({read_source:f.reader});
  assert.equal(result.status,"INCOMPLETE");assert.ok(result.gaps.includes("finishing.source-unavailable:companion_bridge"));assert.ok(!JSON.stringify(result).includes("private exception"));
  const g=fixture();g.map.set(FINISHING_SOURCES.core_package,bytes({version:"different"}));result=inspectFinishingBaseline({read_source:g.reader});assert.equal(result.status,"INCOMPLETE");assert.ok(result.gaps.includes("finishing.core-version-mismatch"));
});

test("oversized required source stops inspection",()=>{
  const f=fixture();f.map.set(FINISHING_SOURCES.baseline,Buffer.alloc(FINISHING_LIMITS.source_bytes+1));
  assert.deepEqual(inspectFinishingBaseline({read_source:f.reader}).reason_codes,["finishing.source-limit"]);
});

test("physical candidate bytes and remaining total-read budget are enforced",()=>{
  const oversized=fixture();oversized.map.set(FINISHING_SOURCES.baseline,Buffer.concat([oversized.map.get(FINISHING_SOURCES.baseline),Buffer.alloc(FINISHING_LIMITS.document_bytes,32)]));
  assert.deepEqual(inspectFinishingBaseline({read_source:oversized.reader}).reason_codes,["finishing.source-limit"]);
  const f=fixture();for(const reference of Object.values(FINISHING_SOURCES)) if(!reference.endsWith(".json")) f.map.set(reference,Buffer.alloc(FINISHING_LIMITS.source_bytes,120));
  let returned=0;const result=inspectFinishingBaseline({read_source(reference,{maximum_bytes}) {
    const value=f.reader(reference);if(value.length>maximum_bytes)throw Error("bounded refusal");returned+=value.length;return value;
  }});
  assert.equal(result.status,"INCOMPLETE");assert.ok(returned<=FINISHING_LIMITS.total_bytes);assert.equal(result.product_qualified,false);
});

test("filesystem reader allows only known refs and rejects symlink/file limits",()=>{
  const root=mkdtempSync(resolve(tmpdir(),"are-finish-read-"));
  try {
    const options={product_root:root,repository_root:root};
    writeFileSync(resolve(root,"product.json"),"{}");assert.equal(readFinishingSource(FINISHING_SOURCES.product,options).toString(),"{}");
    assert.throws(()=>readFinishingSource(FINISHING_SOURCES.product,{...options,maximum_bytes:1}),/source-limit/u);
    for(const reference of ["repo:.env","are:../outside","are:/absolute","repo:private/state.json"]) assert.throws(()=>readFinishingSource(reference,options),/source-not-allowlisted/u);
    mkdirSync(resolve(root,"src"));symlinkSync(resolve(root,"product.json"),resolve(root,"src/finishing-baseline.candidate.json"));assert.throws(()=>readFinishingSource(FINISHING_SOURCES.baseline,options),/source-symlink/u);
    writeFileSync(resolve(root,"package.json"),Buffer.alloc(FINISHING_LIMITS.source_bytes+1));assert.throws(()=>readFinishingSource(FINISHING_SOURCES.core_package,options),/source-limit/u);
  } finally {rmSync(root,{recursive:true,force:true});}
});
