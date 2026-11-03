import {createHash} from "node:crypto";
import {closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync} from "node:fs";
import {dirname, isAbsolute, relative, resolve, sep} from "node:path";
import {fileURLToPath} from "node:url";
import {validateProductProfile} from "./product.mjs";

// Construction inspection only. No provider, journal, environment or service reads.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = resolve(ROOT, "../..");
const PLAN = ["development", "agent-reasoning-engine", "planning"].join("/");
const DSH = "packages/dsh-gateway-backend-adapter";
const CODEX = "packages/codex-app-server-wrapper";
const APP = "apps/desktop-companion";
const EVO = "packages/evolution-runtime";
const ref = (path) => `are:${path}`;
export const FINISHING_SOURCES = Object.freeze({
  baseline: ref("src/finishing-baseline.candidate.json"),
  release_selections: ref("src/finishing-release-selections.candidate.json"),
  product: ref("product.json"),
  core_package: ref("package.json"),
  core_profile: ref(`${CODEX}/profiles/repository-v1.json`),
  reasoning_state: ref("packages/reasoning-state-runtime/index.mjs"),
  objective_lifecycle: ref(`${CODEX}/src/objective-lifecycle.mjs`),
  interaction_learning: ref(`${CODEX}/src/interaction-learning-lifecycle.mjs`),
  thread_projection: ref(`${CODEX}/src/thread-observation.mjs`),
  plan_selection: ref(`${DSH}/config/are-finishing-plan-selection.candidate.json`),
  companion_config: ref(`${APP}/src-tauri/tauri.conf.json`),
  companion_manifest: ref(`${APP}/src-tauri/Cargo.toml`),
  companion_bridge: ref(`${APP}/src-tauri/src/main.rs`),
  companion_ui: ref(`${APP}/ui/app.js`),
  dsh_package: ref(`${DSH}/package.json`),
  dsh_host: ref(`${DSH}/bin/are-dsh-web-host.mjs`),
  dsh_owned_graph: ref(`${DSH}/config/dsh-web-are-host-owned-graph-manifest.v1.json`),
  codex_package: ref(`${CODEX}/package.json`),
  codex_gateway: ref(`${CODEX}/bin/are-codex-gateway.mjs`),
  codex_owned_client: ref(`${CODEX}/bin/are-codex-windows-client.mjs`),
  codex_stock_proxy: ref(`${CODEX}/bin/are-codex-desktop-gateway-client.mjs`),
  codex_managed_session: ref(`${CODEX}/bin/are-managed-session.mjs`),
  codex_client_host: ref(`${CODEX}/src/windows-client-host.mjs`),
  codex_client_ui: ref(`${CODEX}/client/app.js`),
  codex_candidate_profile: ref(`${CODEX}/profiles/repository-codex-0162-alpha17.candidate.json`),
  evolution_package: ref(`${EVO}/package.json`),
  evolution_observer: ref(`${EVO}/bin/observe.mjs`),
  evolution_lifecycle: ref(`${EVO}/EVOLUTION-LIFECYCLE.md`),
});
export const FINISHING_PLAN_SOURCE_REFS = Object.freeze([
  `${PLAN}/automatic-thread-integration-v1/REVISED-CODEX-DSH-INTEGRATION-DAG-2026-10-04.md`,
  `${PLAN}/automatic-thread-integration-v1/SESSION-CONTROL-CONTRACT.md`,
  `${PLAN}/ARE-FINISHING-ROADMAP-2026-10-07.md`,
  ...["WHOLE-UI-IMPLEMENTATION-PLAN.md","ux/README.md","ux/OVERVIEW.md","ux/ADAPTERS.md","ux/THREADS.md","ux/DECISIONS.md","ux/EVOLUTION.md","ux/EVIDENCE-AND-DIAGNOSTICS.md","ux/APPEARANCE.md"].map((name) => `implementation/agent-reasoning-engine/${APP}/docs/${name}`),
]);
const READ_ALLOWLIST = new Set([...Object.values(FINISHING_SOURCES), ...FINISHING_PLAN_SOURCE_REFS.map((path) => `repo:${path}`)]);
const TASKS = ["B", "D", "C", "P", "F", "E", "U", "R", "O", "S", "Q", "A"];
const COMPONENTS = ["Core", "Companion", "DSH", "Codex", "Evolution"];
const OBLIGATIONS = ["P0","P1","P1e","P1g","P2","C0","C0a","D0a","D0b","P3","C1","D1","A1","C2","D2","A2","F1","R1","E0","E1","O1","H1","W1","UI-Overview","UI-Adapters","UI-Threads","UI-Decisions","UI-Evolution","UI-Evidence","UI-Appearance","FINISH-M1","FINISH-M2","FINISH-M3","FINISH-M4","FINISH-M5"];
const DECISIONS = ["plan-advancement","stock-codex","semantic-provider","rejected-interpretation","feedback-trust","ui-product-acceptance","deferred-operations","finishing-composition","finishing-learning","finishing-evolution","finishing-release"];
export const FINISHING_LIMITS = Object.freeze({document_bytes: 65536, source_bytes: 1048576, total_bytes: 8388608, maximum_reads: 40});
const DIGEST = /^[0-9a-f]{64}$/u;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const fail = (code) => { throw new Error(`finishing.${code}`); };
const object = (value) => value && typeof value === "object" && !Array.isArray(value);
const text = (value) => typeof value === "string" && value.length > 0 && value.length <= 1024;
function closed(value, keys, label) {
  if (!object(value) || Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail(`${label}-shape`);
}
function exactSet(values, expected, label) {
  if (!Array.isArray(values) || values.length !== expected.length || new Set(values).size !== values.length || expected.some((id) => !values.includes(id))) fail(`${label}-coverage`);
}
function rows(value, ids, key, label) {
  if (!Array.isArray(value)) fail(`${label}-shape`);
  exactSet(value.map((row) => row?.[key]), ids, label);
}
function taskRefs(values) {
  if (!Array.isArray(values) || values.length > TASKS.length || new Set(values).size !== values.length || values.some((id) => !TASKS.includes(id))) fail("task-reference");
}

// A recorded target choice is neither activation nor an installed-client proof.
// Do not route reads through untrusted record paths or silently choose another
// profile when this exact construction candidate changes.
function validateClientSelection(value, profileBytes, profile) {
  closed(value, ["schema_version","decision_id","selection_scope","selected_client","user_answer",
    "decision_record_ref","candidate_profile","profile_posture","stock_desktop","qualification",
    "current_chat_control","authority_effect","open_questions_ref"], "client-selection");
  if (value.schema_version !== "are.finishing-client-selection/v1" || value.decision_id !== "stock-codex"
    || value.selection_scope !== "first-local-release-client-target" || value.selected_client !== "are-owned-controlled-client"
    || value.user_answer !== "ARE-owned controlled client first; stock Desktop remains a separately qualified integration"
    || value.decision_record_ref !== `repo:${PLAN}/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#codex-release-target-decision-2026-10-08`
    || value.profile_posture !== "construction-candidate-only" || value.stock_desktop !== "separately-qualified-integration"
    || value.qualification !== "unqualified" || value.current_chat_control !== false || value.authority_effect !== "none"
    || value.open_questions_ref !== `${PLAN}/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#open-questions`) fail("client-selection-posture");
  closed(value.candidate_profile, ["source_ref","sha256","profile_id","observed_codex_version"], "client-profile");
  if (value.candidate_profile.source_ref !== FINISHING_SOURCES.codex_candidate_profile
    || value.candidate_profile.profile_id !== "are-owned-codex-0162-alpha17-candidate"
    || value.candidate_profile.observed_codex_version !== "codex-cli 0.162.0-alpha.17.2"
    || !DIGEST.test(value.candidate_profile.sha256)) fail("client-profile-posture");
  if (!Buffer.isBuffer(profileBytes) || hash(profileBytes) !== value.candidate_profile.sha256
    || profile?.schema_version !== "are.codex-wrapper-repository-profile/v4"
    || profile.profile_id !== value.candidate_profile.profile_id
    || profile.protocol_binding?.observed_codex_version !== value.candidate_profile.observed_codex_version) fail("client-profile-drift");
  return value;
}

function validateReleaseSelections(value) {
  closed(value, ["schema_version","client","learning","evolution","authority_effect","open_questions_ref"], "release-selections");
  if (value.schema_version !== "are.finishing-release-selections/v2" || value.authority_effect !== "none"
    || value.open_questions_ref !== `${PLAN}/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#open-questions`) fail("release-selections-posture");
  return value;
}

function validateLearningSelection(value) {
  closed(value, ["schema_version","decision_id","selection_scope","selected_default_mode","user_answer",
    "decision_record_ref","lesson_application","semantic_interpreter","qualification",
    "live_activation_authorized","authority_effect","open_questions_ref"], "learning-selection");
  if (value.schema_version !== "are.finishing-learning-selection/v1" || value.decision_id !== "finishing-learning"
    || value.selection_scope !== "first-local-release-default-learning-mode" || value.selected_default_mode !== "observe"
    || value.user_answer !== "Observe (recommended)" || value.lesson_application !== "disabled-in-observe"
    || value.decision_record_ref !== `repo:${PLAN}/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#learning-startup-decision-2026-10-08`
    || value.semantic_interpreter !== null || value.qualification !== "unqualified"
    || value.live_activation_authorized !== false || value.authority_effect !== "none"
    || value.open_questions_ref !== `${PLAN}/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#open-questions`) fail("learning-selection-posture");
  return value;
}

// This records the user's mode choice, not profile currentness or operational
// qualification. The optional profile is named, never followed as a read path.
function validateEvolutionSelection(value) {
  closed(value, ["schema_version","decision_id","selection_scope","selected_mode","user_answer",
    "decision_record_ref","research","upgrade","lesson_application","operational_profile_ref",
    "profile_posture","qualification","live_activation_authorized","authority_effect","open_questions_ref"], "evolution-selection");
  if (value.schema_version !== "are.finishing-evolution-selection/v1" || value.decision_id !== "finishing-evolution"
    || value.selection_scope !== "first-local-release-evolution-mode" || value.selected_mode !== "validate-supplied-evidence"
    || value.user_answer !== "Validate supplied evidence first (recommended)"
    || value.decision_record_ref !== `repo:${PLAN}/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#evolution-startup-decision-2026-10-08`
    || value.research !== "disabled" || value.upgrade !== "disabled" || value.lesson_application !== "disabled-in-observe"
    || value.operational_profile_ref !== ref(`${EVO}/profiles/supplied-evidence-v1.json`)
    || value.profile_posture !== "candidate-reference-not-currentness-proof"
    || value.qualification !== "unqualified" || value.live_activation_authorized !== false || value.authority_effect !== "none"
    || value.open_questions_ref !== `${PLAN}/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#open-questions`) fail("evolution-selection-posture");
  return value;
}

/** Closed candidate contract. Structural validity never establishes qualification. */
export function validateFinishingBaseline(baseline) {
  if (Buffer.byteLength(JSON.stringify(baseline) ?? "") > FINISHING_LIMITS.document_bytes) fail("document-limit");
  closed(baseline, ["schema_version","baseline_id","status","authority_effect","product_qualified","plan_selection_digest","composition","platforms","tasks","obligations","decisions","milestones","open_questions_ref"], "baseline");
  if (baseline.schema_version !== "are.finishing-baseline/v1" || baseline.baseline_id !== "are-first-local-finish" || baseline.status !== "candidate" || baseline.authority_effect !== "none" || baseline.product_qualified !== false || !DIGEST.test(baseline.plan_selection_digest)) fail("candidate-posture");
  if (baseline.open_questions_ref !== `${PLAN}/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#open-questions`) fail("questions-owner");
  rows(baseline.composition, COMPONENTS, "component_id", "composition");
  for (const row of baseline.composition) {
    closed(row, ["component_id","artifact","qualification"], "component");
    if (row.artifact !== null || row.qualification !== "unqualified") fail("artifact-claim");
  }
  rows(baseline.platforms, ["Linux","Windows"], "platform", "platforms");
  for (const row of baseline.platforms) {
    closed(row, ["platform","os_version","qualified"], "platform");
    if (row.os_version !== null || row.qualified !== false) fail("platform-claim");
  }
  rows(baseline.tasks, TASKS, "task_id", "tasks");
  for (const row of baseline.tasks) {
    closed(row, ["task_id","depends_on","dependency_scope","owner_role","assigned_owner","acceptance","status"], "task");
    taskRefs(row.depends_on);
    if (![row.dependency_scope,row.owner_role,row.acceptance].every(text) || row.assigned_owner !== null || row.status !== (row.task_id === "A" ? "separately-authorized" : "unqualified")) fail("task-posture");
  }
  const graph = new Map(baseline.tasks.map((row) => [row.task_id, row.depends_on]));
  const visiting = new Set(); const visited = new Set();
  function visit(id) {
    if (visiting.has(id)) fail("dag-cycle");
    if (visited.has(id)) return;
    visiting.add(id); for (const parent of graph.get(id)) visit(parent);
    visiting.delete(id); visited.add(id);
  }
  for (const id of TASKS) visit(id);
  const required = {B:[],D:["B"],C:["B"],P:["D","C"],F:["P"],E:["F"],U:["B","P","F","E"],R:["P","F","E"],O:["D","C","U","R"],S:["O"],Q:["S"],A:["Q"]};
  for (const id of TASKS) exactSet(graph.get(id), required[id], "dag");
  rows(baseline.obligations, OBLIGATIONS, "obligation_id", "obligations");
  for (const row of baseline.obligations) {
    closed(row, ["obligation_id","task_id","acceptance"], "obligation");
    if (!TASKS.includes(row.task_id) || !text(row.acceptance)) fail("acceptance-map");
    if (row.obligation_id.startsWith("UI-") && row.task_id !== "U") fail("ui-owner");
  }
  rows(baseline.decisions, DECISIONS, "decision_id", "decisions");
  for (const row of baseline.decisions) {
    closed(row, ["decision_id","owner_role","assigned_owner","affected_tasks","status"], "decision");
    taskRefs(row.affected_tasks);
    if (!row.affected_tasks.length || !text(row.owner_role) || row.assigned_owner !== null || row.status !== "unresolved") fail("decision-posture");
  }
  rows(baseline.milestones, OBLIGATIONS.slice(-5), "milestone_id", "milestones");
  const milestoneTasks = [["B","D","C"],["P","F","E"],["U"],["R","O"],["S","Q"]];
  for (const row of baseline.milestones) {
    closed(row, ["milestone_id","task_ids","status"], "milestone");
    exactSet(row.task_ids, milestoneTasks[Number(row.milestone_id.at(-1))-1], "milestone-tasks");
    if (row.status !== "open") fail("milestone-claim");
  }
  return {schema_version:"are.finishing-validation/v1",status:"PASS",authority_effect:"none",product_qualified:false};
}

// Reject every symlink segment; bound regular-file reads on the opened descriptor.
export function readFinishingSource(reference, {product_root = ROOT, repository_root = REPO, maximum_bytes = FINISHING_LIMITS.source_bytes} = {}) {
  if (!READ_ALLOWLIST.has(reference)) fail("source-not-allowlisted");
  if (!Number.isSafeInteger(maximum_bytes) || maximum_bytes < 0 || maximum_bytes > FINISHING_LIMITS.source_bytes) fail("source-limit");
  if (typeof reference !== "string" || !/^(are|repo):[A-Za-z0-9_./-]+$/u.test(reference)) fail("source-reference");
  const [kind, path] = reference.split(":");
  if (isAbsolute(path) || path.split("/").some((part) => !part || part === "." || part === "..")) fail("source-reference");
  const root = realpathSync(kind === "are" ? product_root : repository_root);
  const target = resolve(root, path);
  const inside = relative(root, target);
  if (inside.startsWith(`..${sep}`) || isAbsolute(inside)) fail("source-outside-root");
  let current = root;
  for (const part of path.split("/")) { current = resolve(current, part); if (lstatSync(current).isSymbolicLink()) fail("source-symlink"); }
  const fd = openSync(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > maximum_bytes) fail("source-limit");
    const data = Buffer.alloc(stat.size + 1); let count = 0;
    while (count < data.length) { const n = readSync(fd, data, count, data.length-count, null); if (!n) break; count += n; }
    if (count !== stat.size || fstatSync(fd).size !== stat.size || realpathSync(target) !== target) fail("source-changed");
    return data.subarray(0,count);
  } finally { closeSync(fd); }
}

/** Source hooks are not a transitive executable/artifact closure or live telemetry. */
export function inspectFinishingBaseline({read_source = readFinishingSource} = {}) {
  const identities = []; const diagnostics = []; const cache = new Map(); let total = 0;
  function read(reference) {
    if (cache.has(reference)) return cache.get(reference);
    if (cache.size >= FINISHING_LIMITS.maximum_reads) fail("read-count-limit");
    const remaining = FINISHING_LIMITS.total_bytes - total;
    if (remaining <= 0) fail("source-limit");
    const maximumBytes = Math.min(remaining,[FINISHING_SOURCES.baseline,FINISHING_SOURCES.release_selections].includes(reference)
      ? FINISHING_LIMITS.document_bytes : FINISHING_LIMITS.source_bytes);
    const bytes = read_source(reference, {maximum_bytes:maximumBytes});
    if (!Buffer.isBuffer(bytes) || bytes.length > maximumBytes || (total += bytes.length) > FINISHING_LIMITS.total_bytes) fail("source-limit");
    cache.set(reference, bytes); identities.push({source_ref:reference,bytes:bytes.length,sha256:hash(bytes)});
    return bytes;
  }
  const json = (reference) => JSON.parse(read(reference).toString("utf8"));
  let baseline; let selection; let product;
  try {
    baseline = json(FINISHING_SOURCES.baseline); validateFinishingBaseline(baseline);
    selection = json(FINISHING_SOURCES.plan_selection);
    if (hash(read(FINISHING_SOURCES.plan_selection)) !== baseline.plan_selection_digest) fail("selection-drift");
    exactSet(selection.feature_obligations?.map((row) => row.obligation_id), OBLIGATIONS, "selected-obligations");
    exactSet(selection.unresolved_decisions?.map((row) => row.decision_id), DECISIONS, "selected-decisions");
    if (selection.parent_plan_ref !== `${PLAN}/ARE-FINISHING-ROADMAP-2026-10-07.md` || !DIGEST.test(selection.parent_plan_digest) || !Array.isArray(selection.source_refs) || selection.source_refs.length !== 12) fail("selected-parent");
    const parent = `repo:${selection.parent_plan_ref}`;
    if (hash(read(parent)) !== selection.parent_plan_digest) fail("parent-drift");
    exactSet(selection.source_refs.map((row) => row.source_ref), FINISHING_PLAN_SOURCE_REFS, "selected-sources");
    for (const row of selection.source_refs) {
      if (!DIGEST.test(row.source_digest) || hash(read(`repo:${row.source_ref}`)) !== row.source_digest) fail("selected-source-drift");
    }
    product = json(FINISHING_SOURCES.product);
    if (product.schema_version !== "are.product-profile/v2" || validateProductProfile(product).status !== "PASS") fail("product-shape");
  } catch (error) {
    return {schema_version:"are.finishing-inspection/v1",status:"FAIL",product_qualified:false,authority_effect:"none",reason_codes:[error.message?.startsWith("finishing.") ? error.message : "finishing.required-source-unavailable"],source_identities:identities};
  }
  const parsed = {};
  for (const [key, reference] of Object.entries(FINISHING_SOURCES)) {
    if (["baseline","plan_selection","product"].includes(key)) continue;
    try { parsed[key] = reference.endsWith(".json") ? json(reference) : (read(reference), null); }
    catch { diagnostics.push(`finishing.source-unavailable:${key}`); }
  }
  let releaseSelections = null, clientSelection = null, learningSelection = null, evolutionSelection = null;
  try { releaseSelections = validateReleaseSelections(parsed.release_selections); }
  catch (error) { diagnostics.push(error.message?.startsWith("finishing.release-selections")
    ? error.message : "finishing.release-selections-unverified"); }
  try { clientSelection = validateClientSelection(releaseSelections?.client,
    cache.get(FINISHING_SOURCES.codex_candidate_profile), parsed.codex_candidate_profile); }
  catch (error) { diagnostics.push(error.message?.startsWith("finishing.client-")
    ? error.message : "finishing.client-selection-unverified"); }
  const selectedClient = clientSelection ? {
    decision_id:clientSelection.decision_id,selection_scope:clientSelection.selection_scope,
    selected_client:clientSelection.selected_client,source_ref:FINISHING_SOURCES.release_selections,
    source_digest:hash(cache.get(FINISHING_SOURCES.release_selections)),decision_record_ref:clientSelection.decision_record_ref,
    candidate_profile:clientSelection.candidate_profile,profile_posture:clientSelection.profile_posture,
    stock_desktop:clientSelection.stock_desktop,qualification:"unqualified",current_chat_control:false,authority_effect:"none",
  } : null;
  try { learningSelection = validateLearningSelection(releaseSelections?.learning); }
  catch (error) { diagnostics.push(error.message?.startsWith("finishing.learning-selection")
    ? error.message : "finishing.learning-selection-unverified"); }
  const selectedLearning = learningSelection ? {
    decision_id:learningSelection.decision_id,selection_scope:learningSelection.selection_scope,
    selected_default_mode:learningSelection.selected_default_mode,source_ref:FINISHING_SOURCES.release_selections,
    source_digest:hash(cache.get(FINISHING_SOURCES.release_selections)),decision_record_ref:learningSelection.decision_record_ref,
    lesson_application:learningSelection.lesson_application,semantic_interpreter:null,qualification:"unqualified",
    live_activation_authorized:false,authority_effect:"none",
    unresolved_aspects:["semantic-interpreter","installed-startup-qualification"],
  } : null;
  try { evolutionSelection = validateEvolutionSelection(releaseSelections?.evolution); }
  catch (error) { diagnostics.push(error.message?.startsWith("finishing.evolution-selection")
    ? error.message : "finishing.evolution-selection-unverified"); }
  const selectedEvolution = evolutionSelection ? {
    decision_id:evolutionSelection.decision_id,selection_scope:evolutionSelection.selection_scope,
    selected_mode:evolutionSelection.selected_mode,source_ref:FINISHING_SOURCES.release_selections,
    source_digest:hash(cache.get(FINISHING_SOURCES.release_selections)),decision_record_ref:evolutionSelection.decision_record_ref,
    research:"disabled",upgrade:"disabled",lesson_application:"disabled-in-observe",
    operational_profile_ref:evolutionSelection.operational_profile_ref,profile_posture:evolutionSelection.profile_posture,
    qualification:"unqualified",live_activation_authorized:false,authority_effect:"none",
    unresolved_aspects:["candidate-profile-currentness","operational-kind-qualification","installed-startup-qualification","whole-product-resource-budgets"],
  } : null;
  const find = (id) => product.components.find((row) => row.component_id === id);
  const componentSources = {
    Core:["product","core_package","core_profile"],Companion:["companion_config","companion_manifest","companion_bridge","companion_ui"],
    DSH:["dsh_package","dsh_host","dsh_owned_graph"],
    Codex:["codex_package","release_selections","codex_candidate_profile","codex_gateway","codex_managed_session",
      "codex_owned_client","codex_client_host","codex_client_ui"],
    Evolution:["release_selections","evolution_package","evolution_observer","evolution_lifecycle"],
  };
  const composition = baseline.composition.map((row) => {
    const declaration = find({Companion:"desktop-companion",DSH:"dsh-gateway-backend-adapter",Codex:"codex-app-server-wrapper",Evolution:"evolution-runtime"}[row.component_id]);
    const sourceView = row.component_id === 'Evolution' && selectedEvolution
      ? find('evolution-supplied-evidence-source') : null;
    const keys = componentSources[row.component_id];
    const references = keys.map((key) => FINISHING_SOURCES[key]);
    const versionKey = {Core:"core_package",Companion:"companion_config",DSH:"dsh_package",Codex:"codex_package",Evolution:"evolution_package"}[row.component_id];
    return {...row,source_status:references.every((r) => cache.has(r)) ? "present-unqualified" : "unavailable",
      source_version:parsed[versionKey]?.version ?? null,source_refs:references,
      current_default_enabled:row.component_id === "Core" ? "per-core-component" : declaration?.default_enabled ?? null,
      install_posture:row.component_id === "Core" ? "required-core" : declaration?.install_posture ?? "not-in-product-profile",
      source_dependencies:declaration?.source_dependencies ?? [],
      source_manifest:declaration?.source_manifest ?? null,
      source_view:sourceView ? {component_id:sourceView.component_id,path:sourceView.path,
        layer:sourceView.layer,default_enabled:sourceView.default_enabled,
        install_posture:sourceView.install_posture,source_files:sourceView.source_files} : null,
      selected_client:row.component_id === "Codex" ? selectedClient?.selected_client ?? null : null,
      selected_client_qualification:row.component_id === "Codex" ? "unqualified" : null,
      selected_evolution_mode:row.component_id === "Evolution" ? selectedEvolution?.selected_mode ?? null : null,
      supported_client:row.component_id === "Codex" ? null : row.component_id === "DSH" ? "candidate pinned Web/single-local-Host" : null};
  });
  if (parsed.core_package?.version !== product.version) diagnostics.push("finishing.core-version-mismatch");
  const companionVersion = cache.get(FINISHING_SOURCES.companion_manifest)?.toString("utf8").match(/^version\s*=\s*"([^"]+)"/mu)?.[1];
  if (companionVersion !== parsed.companion_config?.version) diagnostics.push("finishing.companion-version-mismatch");
  if (!find("desktop-companion")) diagnostics.push("finishing.companion-not-declared");
  if (find("dsh-gateway-backend-adapter")?.default_enabled === false) diagnostics.push("finishing.dsh-default-disabled");
  if (find("evolution-runtime")?.default_enabled === false) diagnostics.push("finishing.evolution-default-disabled");
  const identitiesSorted = identities.sort((a,b) => a.source_ref.localeCompare(b.source_ref));
  const taskHooks = {
    B:["product","core_profile","plan_selection","release_selections"],D:["dsh_host","dsh_owned_graph"],
    C:["release_selections","codex_candidate_profile","codex_gateway","codex_managed_session","codex_owned_client",
      "codex_client_host","codex_client_ui"],
    P:["reasoning_state","objective_lifecycle"],F:["release_selections","interaction_learning"],E:["release_selections","evolution_lifecycle","evolution_observer"],
    U:["thread_projection","companion_bridge","companion_ui"],R:["objective_lifecycle","interaction_learning","dsh_host"],
    O:["product","companion_config","companion_manifest"],S:["product","companion_bridge"],Q:["product"],A:["product"],
  };
  const laterScope = new Set(["A1","A2","E0","E1","H1","W1"]);
  // Retain the frozen stock-client obligation without substituting an owned
  // client's evidence. Only the validated release choice can separate C0;
  // a missing/drifting choice is unresolved, never an implicit exclusion.
  const obligationScope = (row) => row.obligation_id === "C0"
    ? selectedClient ? "separately-qualified-integration" : "unresolved-client-selection"
    : laterScope.has(row.obligation_id) ? "later-separately-scoped" : "required";
  return {
    schema_version:"are.finishing-inspection/v1",status:diagnostics.some((code) => code.startsWith("finishing.source-unavailable:")
      || code.startsWith("finishing.client-") || code.startsWith("finishing.learning-selection")
      || code.startsWith("finishing.evolution-selection")
      || code.startsWith("finishing.release-selections") || code.endsWith("version-mismatch")) ? "INCOMPLETE" : "PASS",
    interpretation:"PASS means candidate structure and declared source hooks verified; not installed, live, full closure or release qualified.",
    product_qualified:false,authority_effect:"none",baseline_id:baseline.baseline_id,
    baseline_digest:hash(read(FINISHING_SOURCES.baseline)),plan_selection_digest:baseline.plan_selection_digest,
    declared_source_digest:hash(JSON.stringify(identitiesSorted)),source_identities:identitiesSorted,
    core_components:product.components.filter((row) => row.layer === "core").map(({component_id,path,required,default_enabled,install_posture}) => ({component_id,path,required,default_enabled,install_posture})),
    composition,client_selection:selectedClient,learning_selection:selectedLearning,evolution_selection:selectedEvolution,
    separate_integrations:[{integration_id:"stock-codex-desktop",selected_for_first_release:false,
      obligation_ids:["C0"],
      source_hook_refs:[FINISHING_SOURCES.codex_stock_proxy],qualification:"unqualified",authority_effect:"none"}],
    platforms:baseline.platforms,milestones:baseline.milestones,tasks:baseline.tasks,
    obligations:baseline.obligations.map((row) => ({...row,owner_role:baseline.tasks.find((task) => task.task_id === row.task_id).owner_role,assigned_owner:null,
      depends_on_task_ids:baseline.tasks.find((task) => task.task_id === row.task_id).depends_on,
      decision_dependency_ids:baseline.decisions.filter(decision => decision.affected_tasks.includes(row.task_id)).map(decision => decision.decision_id),
      source_hook_refs:row.obligation_id === "C0"
        ? [FINISHING_SOURCES.release_selections, FINISHING_SOURCES.codex_stock_proxy]
        : taskHooks[row.task_id].map((key) => FINISHING_SOURCES[key]),artifact_qualification:"unqualified",
      ...(row.obligation_id === "C0" ? {qualification_target:"stock-codex-desktop"} : {}),
      required_evidence:row.obligation_id === "C0"
        ? "Stock Desktop New Chat requires real launch and exclusive writer proof; owned-client, task-API or proxy/shim evidence cannot qualify this separate integration."
        : "exact selected profile and actual journey/review named by acceptance; source hook presence is insufficient",
      first_finish_scope:obligationScope(row),
      declared_plan_status:selection.feature_obligations.find((item) => item.obligation_id === row.obligation_id).status,qualification_status:"unqualified",
      remaining_gap:row.obligation_id === "C0"
        ? selectedClient ? "stock Desktop separate integration remains unqualified, not an owned-first release prerequisite"
          : "first-release client selection is missing or unverified; stock Desktop qualification scope remains unresolved"
        : laterScope.has(row.obligation_id) ? "later scope, not first-finish construction" : "complete acceptance evidence for selected joined profile is missing"})),
    decisions:baseline.decisions.map((row) => ({...row,question:selection.unresolved_decisions.find((item) => item.decision_id === row.decision_id).question,
      current_selection:row.decision_id === "stock-codex" ? selectedClient
        : row.decision_id === "finishing-learning" ? selectedLearning
          : row.decision_id === "finishing-evolution" ? selectedEvolution : null})),
    gaps:[...diagnostics,...baseline.decisions.map((row) => row.decision_id === "stock-codex" && selectedClient
      ? "finishing.selected-client-qualification-unproved"
      : row.decision_id === "finishing-learning" && selectedLearning
        ? "finishing.selected-learning-startup-qualification-unproved"
        : row.decision_id === "finishing-evolution" && selectedEvolution
          ? "finishing.selected-evolution-profile-qualification-unproved" : `finishing.decision-unresolved:${row.decision_id}`),
      ...(selectedEvolution ? ["finishing.evolution-profile-currentness-unproved","finishing.evolution-whole-product-budgets-unselected"] : []),
      ...(selectedLearning ? ["finishing.learning-interpreter-unselected"] : []),
      ...COMPONENTS.map((id) => `finishing.installed-artifact-unqualified:${id}`),"finishing.os-versions-unselected","finishing.resource-budgets-unselected","finishing.joined-acceptance-unqualified"],
    open_questions_ref:baseline.open_questions_ref,
  };
}
