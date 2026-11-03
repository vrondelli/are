const tauri = globalThis.__TAURI__;
const invoke = tauri?.core?.invoke;
const skinNames = new Set(["verdant", "cobalt", "ember"]);
const placementNames = new Set(["top-left", "top-right", "bottom-left", "bottom-right", "center"]);
const diagnosticIssueTargets = Object.freeze({
  product: "diagnostic-product-issue",
  adapter: "diagnostic-adapter-issue",
  thread: "diagnostic-thread-issue",
  decision: "diagnostic-decision-issue",
  evolution: "diagnostic-evolution-issue",
  "evolution-signal": "diagnostic-evolution-signal-issue",
});

// Development UI deadlines sit above the native 15s doctor / 4s source limits.
// They bound a missing IPC reply, not runtime health or installed performance.
const DESKTOP_READ_DEADLINES_MS = Object.freeze({
  get_snapshot: 20_000,
  get_adapter_snapshot: 6_000,
  get_adapter_inventory: 6_000,
  get_provider_history_snapshot: 6_000,
  get_thread_snapshot: 6_000,
  get_hosted_rejoin_snapshot: 6_000,
  get_decision_snapshot: 6_000,
  get_evolution_snapshot: 6_000,
  get_evolution_signal_snapshot: 6_000,
});
const unresolvedDesktopReads = new Map();

async function readObservation(command, args) {
  if (!Object.hasOwn(DESKTOP_READ_DEADLINES_MS, command)) throw new Error("companion.read-command-invalid");
  if (unresolvedDesktopReads.has(command)) throw new Error("companion.read-still-pending");
  if (!invoke) throw new Error("companion.read-unavailable");
  // A UI timeout cannot cancel a native invoke. Keep one unresolved read per
  // command until it settles, rather than adding processes on every poll/retry.
  const read = {expired: false};
  unresolvedDesktopReads.set(command, read);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      read.expired = true;
      reject(new Error("companion.read-timed-out"));
    }, DESKTOP_READ_DEADLINES_MS[command]);
    const settle = (handler, value) => {
      clearTimeout(timer);
      unresolvedDesktopReads.delete(command);
      if (!read.expired) handler(value);
    };
    try {
      Promise.resolve(invoke(command, args)).then(
        value => settle(resolve, value), error => settle(reject, error));
    } catch (error) {
      settle(reject, error);
    }
  });
}

function desktopReadFailureHint(error) {
  const reason = String(error);
  if (!reason.includes("companion.read-timed-out") && !reason.includes("companion.read-still-pending")) return "";
  return reason.includes("companion.read-timed-out")
    ? "The desktop read did not reply in time; its outcome is unknown. No cancellation is claimed. Wait for it to finish, then use Refresh view; if it remains unavailable, reopen Companion."
    : "The previous desktop read is still unresolved; another read was not launched. Wait for it to finish, then use Refresh view; if it remains unavailable, reopen Companion.";
}

let skinRevision = 0;
let placementRevision = 0;

function applySkin(skin) {
  if (!skinNames.has(skin)) return;
  skinRevision += 1;
  document.documentElement.dataset.skin = skin;
  for (const choice of document.querySelectorAll("[data-skin-choice]")) {
    choice.setAttribute("aria-pressed", String(choice.dataset.skinChoice === skin));
  }
}

function applyOrbPlacement(placement) {
  if (!placementNames.has(placement)) return;
  placementRevision += 1;
  for (const choice of document.querySelectorAll("[data-orb-placement]")) {
    choice.setAttribute("aria-pressed", String(choice.dataset.orbPlacement === placement));
  }
}

async function initialisePreferences() {
  if (!invoke) return;
  const initialSkinRevision = skinRevision;
  const initialPlacementRevision = placementRevision;
  let skinChanged = false;
  let placementChanged = false;
  if (tauri?.event?.listen) {
    try {
      await tauri.event.listen("are-skin-changed", event => {
        if (!skinNames.has(event.payload?.skin)) return;
        skinChanged = true;
        applySkin(event.payload.skin);
      });
    } catch { /* A saved preference read remains available without live events. */ }
    try {
      await tauri.event.listen("are-placement-changed", event => {
        if (!placementNames.has(event.payload?.orbPlacement)) return;
        placementChanged = true;
        applyOrbPlacement(event.payload.orbPlacement);
      });
    } catch { /* A saved preference read remains available without live events. */ }
  }
  try {
    const preferences = await invoke("get_preferences");
    if (!skinChanged && skinRevision === initialSkinRevision) applySkin(preferences.skin);
    if (!placementChanged && placementRevision === initialPlacementRevision) applyOrbPlacement(preferences.orbPlacement);
  } catch { /* The UI remains usable with its bundled default skin. */ }
}

function setText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = String(value);
}

function validDshSemanticObservation(value) {
  const fields = ['schemaVersion', 'source', 'threadRef', 'bindingDigest', 'generation', 'status',
    'checkpointDigest', 'preparationEventDigest', 'attemptEventDigest', 'completionEventDigest', 'outcome', 'evaluatorCalls', 'authorityEffect'];
  const digests = ['checkpointDigest', 'preparationEventDigest', 'attemptEventDigest', 'completionEventDigest'];
  const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join(',') !== fields.sort().join(',')
    || value.schemaVersion !== 'are.dsh-semantic-observation/v1' || value.source !== 'semantic-owner'
    || value.authorityEffect !== 'none' || !/^backend-thread:[a-f0-9]{64}$/.test(value.threadRef ?? '')
    || !digest(value.bindingDigest) || !Number.isSafeInteger(value.generation) || value.generation < 1) return false;
  if (['disabled', 'not-retained', 'unavailable'].includes(value.status)) return digests.every(key => value[key] === null)
    && value.outcome === null && value.evaluatorCalls === null;
  if (!['preparation-retained', 'attempt-retained', 'result-retained'].includes(value.status)
    || !digest(value.checkpointDigest) || !digest(value.preparationEventDigest)) return false;
  if (value.status === 'preparation-retained') return value.attemptEventDigest === null
    && value.completionEventDigest === null && value.outcome === null && value.evaluatorCalls === null;
  if (!digest(value.attemptEventDigest)) return false;
  if (value.status === 'attempt-retained') return value.completionEventDigest === null && value.outcome === null && value.evaluatorCalls === null;
  return digest(value.completionEventDigest) && ['evaluated', 'block', 'not-applicable'].includes(value.outcome)
    && [0, 1].includes(value.evaluatorCalls) && (value.outcome !== 'evaluated' || value.evaluatorCalls === 1)
    && (value.outcome !== 'not-applicable' || value.evaluatorCalls === 0);
}

function dshSemanticLabel(value) {
  if (value === undefined) return 'Semantic · not reported by this owner';
  if (!validDshSemanticObservation(value)) return 'Semantic · unavailable; no checkpoint claim';
  const label = {disabled: 'off for this owner', 'not-retained': 'no records for this binding generation',
    unavailable: 'checkpoint unavailable', 'preparation-retained': 'preparation checkpoint retained; no attempt retained',
    'attempt-retained': 'attempt checkpoint retained; delivery unresolved, not proof of running work',
    'result-retained': `result checkpoint retained · ${value.outcome} · ${value.evaluatorCalls} evaluator call(s) in this result`}[value.status];
  return `Semantic · ${label}` + (value.checkpointDigest
    ? ` · checkpoint ${value.checkpointDigest.slice(0, 8)} · generation ${value.generation} · not native activity or a learning improvement` : '');
}

function paintDshSemantic(snapshot, current, posture) {
  const activity = snapshot?.source === 'dsh-web-host-process' ? snapshot.dshWebActivity : null;
  const summaries = current ? activity.agents.map(agent => agent.semanticEvaluation).filter(validDshSemanticObservation) : [];
  const status = !current ? posture : summaries.some(value => ['preparation-retained', 'attempt-retained', 'result-retained'].includes(value.status))
    ? 'Owner checkpoints observed' : activity.agents.length === 0 ? 'No active Host-owned Agents'
      : summaries.length === 0 ? 'Semantic state not reported' : 'Owner state observed';
  const lines = current && activity?.status === 'observed' ? activity.agents.map(agent =>
    `Agent ${agent.threadRef.slice(-8)} · ${dshSemanticLabel(agent.semanticEvaluation)}`) : [];
  if (current && activity?.omittedAgentCount > 0) lines.push(`${activity.omittedAgentCount} more Agents not shown; no global evaluation total.`);
  for (const prefix of ['adapter-dsh-semantic', 'thread-dsh-semantic']) {
    setText(`${prefix}-status`, status);
    setText(`${prefix}-list`, current ? lines.join('\n') || 'No active Host-owned Agents observed.'
      : 'No current semantic checkpoint reading.');
  }
}

function validDshPlanHeadSummary(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join(',') !== 'checkpointDigest,planContextDigest,planProgress,schemaVersion,selectionRelation,sources,status'
    || value.schemaVersion !== 'are.dsh-plan-head-summary/v1') return false;
  if (['not-retained', 'unavailable'].includes(value.status)) return value.checkpointDigest === null
    && value.planContextDigest === null && value.planProgress === null
    && value.sources === 'not-checked' && value.selectionRelation === 'not-checked';
  return value.status === 'checkpoint-retained'
    && ['checkpointDigest', 'planContextDigest'].every(key => typeof value[key] === 'string' && /^[0-9a-f]{64}$/u.test(value[key]))
    && validDshPlanProgress(value.planProgress)
    && ['verified-at-read', 'unverified-at-read'].includes(value.sources)
    && ['matches-startup', 'different-from-startup'].includes(value.selectionRelation);
}

function validDshInterpretationSummary(value) {
  const progress = value?.schemaVersion === 'are.dsh-objective-interpretation-summary/v2';
  return value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).sort().join(",") === `checkpointDigest,objectiveStateDigest,planContextDigest,${progress ? 'planProgress,' : ''}requirements,schemaVersion,status`
    && ['are.dsh-objective-interpretation-summary/v1', 'are.dsh-objective-interpretation-summary/v2'].includes(value.schemaVersion)
    && (!progress || validDshPlanProgress(value.planProgress)
      && value.planContextDigest !== null && value.requirements === 'continuity-reference-retained')
    && value.status === "checkpoint-retained-no-admission-retained"
    && ["checkpointDigest", "objectiveStateDigest"]
      .every(key => typeof value[key] === "string" && /^[0-9a-f]{64}$/u.test(value[key]))
    && (value.planContextDigest === null
      || typeof value.planContextDigest === "string" && /^[0-9a-f]{64}$/u.test(value.planContextDigest))
    && ["not-selected", "continuity-reference-retained"].includes(value.requirements);
}

function validDshObjectiveCheckpointSummary(value) {
  const progress = value?.schemaVersion === 'are.dsh-objective-checkpoint-summary/v3';
  const selected = progress || value?.schemaVersion === 'are.dsh-objective-checkpoint-summary/v2';
  return value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).sort().join(",")
      === (selected
        ? `bindingDigest,checkpointDigest,objectiveStateDigest,planContextDigest,${progress ? 'planProgress,' : ''}requirements,schemaVersion,status`
        : "bindingDigest,checkpointDigest,objectiveStateDigest,requirements,schemaVersion,status")
    && ["are.dsh-objective-checkpoint-summary/v1", "are.dsh-objective-checkpoint-summary/v2", "are.dsh-objective-checkpoint-summary/v3"].includes(value.schemaVersion)
    && (!selected
      || typeof value.planContextDigest === "string" && /^[0-9a-f]{64}$/u.test(value.planContextDigest))
    && (!progress || validDshPlanProgress(value.planProgress) && value.requirements === 'continuity-reference-retained')
    && value.status === "host-retained-reference"
    && ["checkpointDigest", "objectiveStateDigest", "bindingDigest"]
      .every(key => typeof value[key] === "string" && /^[0-9a-f]{64}$/u.test(value[key]))
    && ["not-selected", "continuity-reference-retained"].includes(value.requirements);
}

function validDshPlanProgress(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === 'activeCount,activeSliceOrdinal,activeSliceStatus,completedCount,deferredCount,obligationCount,openCount,openDecisionCount,posture,schemaVersion'
    && value.schemaVersion === 'are.dsh-plan-progress/v1' && value.posture === 'checkpointed-declaration'
    && ['obligationCount', 'completedCount', 'openCount', 'activeCount', 'deferredCount', 'openDecisionCount', 'activeSliceOrdinal']
      .every(key => Number.isSafeInteger(value[key]) && value[key] >= 0
        && value[key] <= (key === 'openDecisionCount' ? 32 : 64))
    && value.obligationCount > 0 && value.completedCount + value.openCount + value.activeCount + value.deferredCount === value.obligationCount
    && value.activeSliceOrdinal > 0 && value.activeSliceOrdinal <= value.obligationCount
    && ['open', 'active', 'deferred'].includes(value.activeSliceStatus) && value[`${value.activeSliceStatus}Count`] > 0;
}

const SOURCE_DIAGNOSTIC_MEANINGS = Object.freeze({
  product: {
    Reading: "Checking the local product profile; previous values are not current health.",
    "Diagnostic passed": "The local product check passed; it does not test a gateway, backend, or this task.",
    "Diagnostic FAIL": "The local product check failed; inspect its product-scoped findings above.",
    Incompatible: "The product projection does not match the supported read contract; no current health is claimed.",
    Stale: "The product check has expired; an older PASS is not current health.",
    Unavailable: "The local product check could not be read; other sources retain their own status.",
  },
  adapter: {
    Reading: "Checking the selected gateway path; earlier link states are last seen.",
    Observed: "The selected gateway path responded; inspect each link state. This does not verify this task.",
    "Not configured": "No local gateway-path read is configured; product health is separate.",
    Incompatible: "The gateway-path projection has an incompatible contract; no current link state is claimed.",
    Stale: "The gateway-path reading expired; no current connection is claimed.",
    Unavailable: "The gateway-path read failed; no current connection is claimed.",
  },
  thread: {
    Reading: "Checking gateway backend-thread Reasoning State; earlier rows are last seen.",
    Observed: "Gateway backend-thread rows were observed; these are not all host tasks.",
    "No records": "No backend-thread rows were observed in this gateway process; host tasks remain unknown.",
    Attention: "The gateway reports uncertain steer or dispatch outcomes; this is not a safe-retry signal.",
    "Source changed": "The thread and adapter reads refer to different gateway epochs; their states cannot be joined.",
    "Not configured": "No bounded gateway-thread read is configured; this task's state is unknown.",
    Incompatible: "The backend-thread projection has an incompatible contract; no current state is claimed.",
    Stale: "The backend-thread reading expired; old active phases are historical only.",
    Unavailable: "The backend-thread read failed; current Reasoning State is unknown.",
  },
  decision: {
    Reading: "Checking bounded evaluations for current gateway consumers; earlier records are last seen.",
    Observed: "The gateway reported backend-thread evaluations; file-backed consumers may include recovered records. These are not complete host decisions or effects.",
    "No records": "No backend-thread evaluations were observed for current gateway consumers; host history remains unknown.",
    "No matching records": "No evaluation for the selected backend thread appears in this bounded view; older records may be omitted.",
    "Source changed": "The selected thread and decision readings came from different gateway epochs; their records cannot be joined.",
    "Not configured": "No bounded gateway-decision read is configured.",
    Incompatible: "The decision projection has an incompatible contract; no current history is claimed.",
    Stale: "The gateway decision reading expired; older evaluations are not current.",
    Unavailable: "The gateway decision read failed; host decision history remains unknown.",
  },
  evolution: {
    Reading: "Checking bundled candidate definitions and, when configured, the explicit Evolution root; earlier ledger values are last seen.",
    "Registry only": "Bundled candidate definitions were read. No runtime root is configured, so no cycle or worker state was observed.",
    "Verified ledger": "The durable Evolution ledger was verified; this does not prove a worker is executing now.",
    "Invalid evidence": "Evolution ledger evidence did not verify; no cycle outcome is claimed.",
    "Invalid registry": "The bundled candidate-definition registry did not verify; no definition or cycle outcome is claimed.",
    "No runtime evidence": "The explicit root supplied no verified cycle evidence; candidate definitions are not activity.",
    "Not configured": "No explicit Evolution runtime root is configured.",
    Incompatible: "The Evolution projection has an incompatible contract; no current cycle evidence is claimed.",
    Stale: "The Evolution ledger reading expired; previous cycles are last seen.",
    Unavailable: "The explicit-root Evolution read failed; cycle state is unknown.",
  },
  "evolution-signal": {
    Reading: "Checking the separate gateway candidate inbox; earlier counts are last seen.",
    "Verified candidate inbox": "Checkpointed improvement candidates were observed; none is an admitted cycle.",
    "Not configured": "No gateway improvement-candidate inbox is configured.",
    Incompatible: "The candidate-inbox projection has an incompatible contract; no count is claimed.",
    Stale: "The candidate-inbox reading expired; previous counts are last seen.",
    Unavailable: "The candidate-inbox read failed; Evolution ledger state is independent.",
  },
});

const overviewSources = {
  product: {posture: "Reading", observedAt: null, current: false},
  adapter: {posture: "Not observed", observedAt: null, current: false, claim: null},
  thread: {posture: "Not inspected", observedAt: null, current: false},
  decision: {posture: "Not inspected", observedAt: null, current: false},
  evolution: {posture: "Not inspected", observedAt: null, current: false},
  "evolution-signal": {posture: "Not inspected", observedAt: null, current: false},
};

function renderOverviewSummary() {
  const product = overviewSources.product;
  const adapter = overviewSources.adapter;
  const at = source => source.observedAt === null ? "" : ` at ${new Date(source.observedAt).toLocaleTimeString()}`;
  const productText = product.current
    ? product.posture === "Diagnostic passed" ? `Product diagnostic passed${at(product)}`
      : `Product diagnostic failed${at(product)}`
    : product.posture === "Reading" ? "Reading the product diagnostic"
      : product.posture === "Stale" ? `Product diagnostic last seen${at(product)}; not current`
        : "Product diagnostic unavailable";
  const adapterText = adapter.current
    ? adapter.claim === "Gateway stop observed" ? `gateway fault observed${at(adapter)}`
      : adapter.claim === "Backend connected; turns paused" ? `backend connected; model entry paused${at(adapter)}`
      : adapter.claim === "Backend connected; guard unverified" ? `backend connected; managed guard unverified${at(adapter)}`
      : adapter.claim === "Guarded text-only candidate" ? `guarded text-only candidate observed${at(adapter)}`
      : adapter.claim === "Backend path ready" ? `one backend path ready${at(adapter)}`
        : `gateway path observed${at(adapter)}`
    : adapter.posture === "Reading" ? "gateway path being checked"
      : adapter.posture === "Not configured" ? "gateway observation not configured"
        : adapter.posture === "Stale" ? `gateway path last seen${at(adapter)}; not current`
          : adapter.posture === "Not observed" ? "gateway path not observed"
            : "gateway path unavailable";
  setText("overview-summary", `${productText}; ${adapterText}.`);
}

function renderOverviewNextLink() {
  const link = document.getElementById("overview-next-link");
  if (!link?.dataset) return;
  const product = overviewSources.product;
  const adapter = overviewSources.adapter;
  let panel = "adapters";
  let issue = "adapter";
  let label = "Inspect adapter path ↗";
  if (product.posture !== "Diagnostic passed") {
    panel = "diagnostics";
    issue = "product";
    label = "Explain product diagnostic ↗";
  } else if (adapter.current && adapter.posture === "Observed"
    && adapter.claim !== "Gateway stop observed") {
    const attention = [
      ["thread", "Attention", "threads", "", "Inspect thread attention ↗"],
      ["evolution", "Invalid evidence", "diagnostics", "evolution", "Explain Evolution evidence ↗"],
      ["evolution", "Invalid registry", "diagnostics", "evolution", "Explain Evolution registry ↗"],
    ].find(([source, posture]) => overviewSources[source].posture === posture);
    const failedSource = ["thread", "decision", "evolution", "evolution-signal"].find(source =>
      ["Source changed", "Incompatible", "Unavailable"].includes(overviewSources[source].posture));
    if (attention) [, , panel, issue, label] = attention;
    else if (failedSource) {
      panel = "diagnostics";
      issue = failedSource;
      label = `Explain ${failedSource === "evolution-signal" ? "candidate inbox" : failedSource} source ↗`;
    }
  }
  link.dataset.panelLink = panel;
  link.dataset.diagnosticIssue = issue;
  link.textContent = label;
}

function updateOverviewSource(source, posture, observedAt, current, meaning) {
  if (!Object.hasOwn(overviewSources, source)) return;
  overviewSources[source] = {posture, observedAt, current, ...(source === "adapter" ? {claim: null} : {})};
  if (source !== "product" && source !== "adapter") {
    setText(`overview-${source}-posture`, posture);
    const time = observedAt === null ? "No successful read yet."
      : `${current ? "Observed" : "Last observed"} at ${new Date(observedAt).toLocaleTimeString()}.`;
    setText(`overview-${source}-detail`, `${time} ${meaning}`);
    renderOverviewNextLink();
    return;
  }
  setText(`overview-${source}-title`, posture);
  if (source === "product") setText("overview-product-detail", meaning);
  const stamp = ({posture: state, observedAt: time, current: isCurrent}) => time === null
    ? `${state.toLowerCase()}; not observed` : `${isCurrent ? "observed" : "last observed"} at ${new Date(time).toLocaleTimeString()}`;
  const product = overviewSources.product;
  const adapter = overviewSources.adapter;
  setText("overview-freshness-title", product.current && adapter.current ? "Both readings current"
    : product.current || adapter.current ? "One reading current" : "No current readings");
  setText("overview-freshness-detail", `Product: ${stamp(product)}. Adapter: ${stamp(adapter)}. They expire independently.`);
  renderOverviewNextLink();
  renderOverviewSummary();
}

function setOverviewAdapterClaim(claim) {
  overviewSources.adapter.claim = claim;
  renderOverviewNextLink();
  renderOverviewSummary();
}

const READ_BOUNDARY_REASONS = Object.freeze({
  'not-configured': ['This read source is not configured.', 'Check the selected source configuration outside this read-only view; no activation is performed here.'],
  'runtime-missing': ['The selected local observer runtime is missing.', 'Check the configured runtime and matching package version, then use Refresh view. No installation or repair was run.'],
  'unavailable': ['The selected source could not be read; this does not prove that its service stopped.', 'Check the source, then use Refresh view. This rereads observations; it does not retry model work.'],
  'observation-incompatible': ['The source projection does not match the supported read contract.', 'Check matching client/runtime versions, then use Refresh view. No incompatible state was adopted.'],
  'observation-stale': ['The source observation is outside its allowed freshness window.', 'Use Refresh view for a new observation. This does not restart a service or retry work.'],
  'observation-source-changed': ['The source identity or bounded page changed; the readings cannot be joined.', 'Refresh the source; for a changed thread page use Start fresh. This does not retry a turn or authorize an effect.'],
  'root-invalid': ['The configured Evolution root cannot be used by this observer.', 'Check the explicit root configuration outside this read-only view, then use Refresh view. No root was changed.'],
  'signals-not-configured': ['No gateway candidate-inbox read source is configured.', 'Check the selected inbox source outside this view. An inbox read does not admit an Evolution cycle.'],
  'signals-unavailable': ['The separate candidate inbox could not be read; Evolution ledger evidence is independent.', 'Check the inbox source, then use Refresh view. No cycle or model work is retried.'],
  'signals-incompatible': ['The candidate-inbox projection does not match its supported read contract.', 'Check matching observer/runtime versions, then use Refresh view. No candidate count was adopted.'],
  'signals-stale': ['The candidate-inbox observation exceeded its freshness window.', 'Use Refresh view for a new inbox observation; no Evolution cycle is admitted.'],
  'read-timed-out': ['The desktop read did not reply in time; its outcome remains unknown.', 'Wait for the existing read to settle, then use Refresh view. No cancellation or second read is claimed; reopen Companion if it remains unavailable.'],
  'read-still-pending': ['The previous desktop read is still unresolved; another read was not launched.', 'Wait for it to settle, then use Refresh view; reopen Companion if it remains unavailable. No work is redispatched.'],
  'read-unavailable': ['The desktop read connection is unavailable.', 'Open the dashboard through Companion and use Refresh view. This does not activate ARE or control a chat.'],
  'read-command-invalid': ['This is not a supported desktop observation command.', 'Check that the Companion and runtime versions match. No replacement command or repair was run.'],
  'diagnostic-timed-out': ['The local product diagnostic timed out.', 'Use Refresh view after the bounded retry finishes. Product checks remain separate from service readiness.'],
});
const READ_BOUNDARY_CODES = Object.freeze({
  product: ['product.observation-stale', 'product.observation-incompatible', 'product.runtime-missing', 'product.unavailable', 'product.diagnostic-timed-out'],
  adapter: ['adapter.not-configured', 'adapter.runtime-missing', 'adapter.unavailable', 'adapter.observation-incompatible', 'adapter.observation-stale'],
  thread: ['thread.not-configured', 'thread.runtime-missing', 'thread.unavailable', 'thread.observation-incompatible', 'thread.observation-stale', 'thread.observation-source-changed'],
  decision: ['decision.not-configured', 'decision.runtime-missing', 'decision.unavailable', 'decision.observation-incompatible', 'decision.observation-stale', 'decision.observation-source-changed'],
  evolution: ['evolution.runtime-missing', 'evolution.unavailable', 'evolution.observation-incompatible', 'evolution.observation-stale', 'evolution.root-invalid'],
  'evolution-signal': ['evolution.runtime-missing', 'evolution.signals-not-configured', 'evolution.signals-unavailable', 'evolution.signals-incompatible', 'evolution.signals-stale'],
});
const sourceReadFailures = new Map(); // At most one content-free boundary per six sources; never persisted.

function classifiedReadFailure(source, error) {
  if (!Object.hasOwn(READ_BOUNDARY_CODES, source)) return null;
  if (typeof error !== 'string' && Object.prototype.toString.call(error) !== '[object Error]') return null;
  let code = String(error).replace(/^Error: /, '');
  if (source === 'product') {
    if (code === 'ARE diagnostic timed out') code = 'product.diagnostic-timed-out';
    if (code === 'Incompatible ARE snapshot.') code = 'product.observation-incompatible';
    if (code === 'Open this dashboard through the ARE desktop companion.') code = 'companion.read-unavailable';
  }
  const common = ['companion.read-timed-out', 'companion.read-still-pending',
    'companion.read-unavailable', 'companion.read-command-invalid'];
  if (!common.includes(code) && !READ_BOUNDARY_CODES[source].includes(code)) return null;
  const [meaning, next] = READ_BOUNDARY_REASONS[code.slice(code.indexOf('.') + 1)];
  return {code, meaning, next};
}

function paintReadBoundaryReason(source, posture, readError) {
  const reading = posture === 'Reading';
  let failure = sourceReadFailures.get(source);
  if (!reading) {
    const error = readError ?? (posture === 'Stale'
      ? source === 'evolution-signal' ? 'evolution.signals-stale' : `${source}.observation-stale`
      : posture === 'Source changed' ? `${source}.observation-source-changed` : null);
    failure = error === null ? null : classifiedReadFailure(source, error) ?? {
      code: null, meaning: 'No classified read-boundary reason was returned; raw error details are not shown.',
      next: 'Check this source and use Refresh view. No repair, work retry or permission is inferred.',
    };
    if (failure) sourceReadFailures.set(source, failure); else sourceReadFailures.delete(source);
  }
  const details = document.getElementById(`diagnostic-${source}-read-reason`);
  if (details) {
    // If a successful read removes the focused disclosure, return to its exact
    // issue. Updates elsewhere never steal focus or auto-open technical details.
    if (!failure && details.contains?.(document.activeElement))
      document.getElementById(source === 'product' ? 'diagnostic-product-issue' : `diagnostic-${source}-issue`)?.focus({preventScroll: true});
    details.hidden = !failure;
    if (!failure) details.open = false;
  }
  setText(`diagnostic-${source}-read-code`, failure
    ? failure.code ?? 'No classified code; raw details withheld.' : 'No current read-boundary failure.');
  setText(`diagnostic-${source}-read-scope`, reading && failure
    ? 'Last attempt · a new observation read is pending. Read boundary only; not authority, service liveness or safe retry.'
    : 'Read boundary classification only; not authority, service liveness or safe retry.');
  return failure ? `${reading ? 'Previous attempt: ' : ''}${failure.meaning} ${failure.next}` : '';
}

function appearanceFailureMessage(kind) {
  return kind === 'skin'
    ? 'The skin change could not be confirmed. Reopen Companion to check the saved choice before trying again. ARE settings are unaffected.'
    : 'The placement change could not be confirmed. Reopen Companion to check the saved placement, then try a supported corner or Reset position. ARE settings are unaffected.';
}

let appearanceWritePending = false;

async function saveAppearance(kind, args) {
  if (!invoke || appearanceWritePending) return;
  appearanceWritePending = true;
  const controls = document.querySelectorAll('[data-skin-choice], [data-orb-placement]');
  for (const control of controls) control.disabled = true;
  setText('appearance-feedback', 'Saving local appearance. Until the desktop replies, another change is not sent. If it stays pending, reopen Companion to check the saved choice. ARE settings are unaffected.');
  try {
    const preferences = await invoke(kind === 'skin' ? 'set_skin' : 'set_orb_placement', args);
    if (kind === 'skin') {
      applySkin(preferences.skin);
      setText('appearance-feedback', '');
    } else {
      applyOrbPlacement(preferences.orbPlacement);
      setText('appearance-feedback', preferences.orbPlacement === 'center'
        ? 'Floating mark reset to the center of this screen.' : 'Floating mark placement saved.');
    }
  } catch { setText('appearance-feedback', appearanceFailureMessage(kind)); }
  finally {
    appearanceWritePending = false;
    for (const control of controls) control.disabled = false;
  }
}

function setSourceDiagnostic(source, posture, observedAt = null, readError = null) {
  if (!Object.hasOwn(SOURCE_DIAGNOSTIC_MEANINGS, source)) return;
  setText(`diagnostic-${source}-posture`, posture);
  const sourceMeaning = SOURCE_DIAGNOSTIC_MEANINGS[source]?.[posture]
    ?? "This source has no verified explanation for its current posture.";
  const indexMeaning = source === "evolution" && posture === "Verified ledger"
    ? lastEvolutionIndexStatus === "rebuild-required"
      ? " The disposable operational index requires rebuilding; the ledger remains verified."
      : lastEvolutionIndexStatus === "unavailable"
        ? " The operational index could not be safely read; the ledger remains verified."
        : lastEvolutionIndexStatus === "healthy"
          ? " The operational index matches this verified projection."
          : ""
    : "";
  const readHint = paintReadBoundaryReason(source, posture, readError);
  const meaning = `${sourceMeaning}${indexMeaning}${readHint ? ` ${readHint}` : ""}`;
  const current = ["Diagnostic passed", "Diagnostic FAIL", "Observed", "No records", "No matching records", "Attention",
    "Registry only", "Verified ledger", "Invalid evidence", "Invalid registry", "No runtime evidence", "Verified candidate inbox"].includes(posture);
  const time = observedAt === null ? "No successful read yet."
    : `${current ? "Observed" : "Last observed"} at ${new Date(observedAt).toLocaleTimeString()}.`;
  setText(`diagnostic-${source}-detail`, `${meaning} ${time}`);
  updateOverviewSource(source, posture, observedAt, current, meaning);
}

function productReasonMeaning(code) {
  if (code === "product.node-runtime-mismatch") return "The Node runtime differs from the version declared by the ARE product profile.";
  if (code.startsWith("product.component-missing:")) return "A required ARE component directory is missing.";
  if (code.startsWith("product.component-package-invalid:")) return "A required component has no readable package manifest.";
  if (code.startsWith("product.integration-missing:")) return "A required integration directory is missing.";
  if (code === "product.external-language-dependency" || code.startsWith("product.external-language-dependency:")) {
    return "The selected source closure includes a dependency outside this standalone product boundary.";
  }
  if (code === "product.schema-version-invalid" || code === "product.status-invalid"
    || code === "product.authority-effect-invalid" || code.startsWith("product.selection-unknown:")
    || code === "product.research-requires-development-mode" || /^product\.(?:components|integrations|component-id|integration-id|component-path|integration-path|id-duplicate|layer-invalid|maturity-invalid|default-enabled-invalid|install-posture-invalid|install-contract-invalid|core-contract-invalid|optional-layer-required|research-install-posture-invalid)(?::|$)/.test(code)) {
    return "The product profile or selected components do not satisfy their declared contract.";
  }
  return "ARE reported a product diagnostic reason that this Companion does not yet explain. Its scope is not a live-service check.";
}

function safeProductReasonCode(code) {
  return /^[a-z][a-z0-9.-]{0,127}(?::[a-z0-9._-]{1,128})?$/.test(code)
    ? code : "Unclassified product reason (details withheld)";
}

function paintProductReasons(snapshot) {
  const reasons = document.getElementById("reason-codes");
  const meanings = document.getElementById("diagnostic-issue-meanings");
  if (!reasons || !meanings) return;
  reasons.replaceChildren();
  meanings.replaceChildren();
  const codes = Array.isArray(snapshot.reasonCodes)
    ? snapshot.reasonCodes.filter(code => typeof code === "string").slice(0, 32) : [];
  if (codes.length === 0) {
    setText("diagnostic-issue-summary", snapshot.status === "PASS"
      ? "This product diagnostic reported no findings. It does not check gateway or model readiness."
      : "ARE reported a failed product diagnostic without a reason code.");
    const item = document.createElement("li");
    item.textContent = "No reason codes reported.";
    reasons.append(item);
    return;
  }
  setText("diagnostic-issue-summary", `The product diagnostic reported ${codes.length} finding${codes.length === 1 ? "" : "s"}. These do not describe gateway or task readiness.`);
  for (const code of codes) {
    const meaning = document.createElement("li");
    meaning.textContent = productReasonMeaning(code);
    meanings.append(meaning);
    const technical = document.createElement("li");
    technical.textContent = safeProductReasonCode(code);
    reasons.append(technical);
  }
}

const OBSERVATION_MAX_AGE_MS = 10_000;
let lastProductObservationAt = null;
let productObservationCurrent = false;

function freshObservationTime(value, source) {
  const now = Date.now();
  if (!Number.isSafeInteger(value) || value > now + 5_000 || now - value > OBSERVATION_MAX_AGE_MS) {
    throw new Error(`${source}.observation-stale`);
  }
  return value;
}

function keepActiveNavVisible(item) {
  const strip = item?.parentElement;
  if (!strip || strip.scrollWidth <= strip.clientWidth) return;
  const stripBounds = strip.getBoundingClientRect();
  const itemBounds = item.getBoundingClientRect();
  const inset = 8;
  if (itemBounds.left < stripBounds.left + inset) {
    strip.scrollLeft += itemBounds.left - stripBounds.left - inset;
  } else if (itemBounds.right > stripBounds.right - inset) {
    strip.scrollLeft += itemBounds.right - stripBounds.right + inset;
  }
}

function updateNavScrollControls() {
  const strip = document.querySelector?.(".nav-list");
  if (!strip) return;
  const previous = document.getElementById("nav-scroll-prev");
  const next = document.getElementById("nav-scroll-next");
  if (!previous || !next) return;
  const focusedControl = document.activeElement;
  const overflow = strip.scrollWidth > strip.clientWidth + 1;
  previous.hidden = next.hidden = !overflow;
  previous.disabled = !overflow || strip.scrollLeft <= 1;
  next.disabled = !overflow || strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1;
  if (focusedControl === previous && previous.disabled) {
    (overflow ? next : document.querySelector(".nav-item.active"))?.focus({preventScroll: true});
  } else if (focusedControl === next && next.disabled) {
    (overflow ? previous : document.querySelector(".nav-item.active"))?.focus({preventScroll: true});
  }
}

let evidenceReturn = null;
const evidenceOriginLabels = {overview: "Overview", adapters: "Adapters", threads: "Threads",
  decisions: "Decisions", evolution: "Evolution"};

function clearEvidenceReturn() {
  evidenceReturn = null;
  const button = document.getElementById("diagnostic-back");
  if (button) { button.hidden = true; button.textContent = "Back to source ↖"; }
}

function followPanelLink(link) {
  const panel = link.dataset.panelLink;
  const issueTarget = panel === "diagnostics"
    ? diagnosticIssueTargets[link.dataset.diagnosticIssue] : null;
  clearEvidenceReturn();
  const origin = link.closest?.(".panel")?.id?.replace(/^panel-/, "");
  if (issueTarget && Object.hasOwn(evidenceOriginLabels, origin)) {
    // A single local navigation origin, never a saved observation or authority.
    evidenceReturn = {panel: origin, link};
    const button = document.getElementById("diagnostic-back");
    if (button) {
      button.hidden = false;
      button.textContent = `Back to ${evidenceOriginLabels[origin]} ↖`;
    }
  }
  if (panel === "decisions") clearDecisionFilter();
  showPanel(panel);
  if (issueTarget) document.getElementById(issueTarget)?.focus();
}

function returnFromEvidence() {
  const origin = evidenceReturn;
  clearEvidenceReturn();
  if (!origin) return;
  // Keep the existing filter, but re-read through the usual freshness/epoch
  // checks. Returning must never resurrect a saved decision or thread claim.
  showPanel(origin.panel);
  if (origin.link.isConnected && origin.link.closest?.(".panel")?.id === `panel-${origin.panel}`) {
    origin.link.focus({preventScroll: true});
  }
}

function showPanel(name) {
  const target = document.getElementById(`panel-${name}`);
  if (!target) return;
  if (name !== "diagnostics") clearEvidenceReturn();
  for (const panel of document.querySelectorAll(".panel")) panel.hidden = panel.id !== `panel-${name}`;
  let activeItem = null;
  for (const item of document.querySelectorAll(".nav-item")) {
    const active = item.dataset.panel === name;
    item.classList.toggle("active", active);
    if (active) { item.setAttribute("aria-current", "page"); activeItem = item; }
    else item.removeAttribute("aria-current");
  }
  keepActiveNavVisible(activeItem);
  updateNavScrollControls();
  window.scrollTo(0, 0);
  const heading = target.querySelector("h1");
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({preventScroll: true});
  }
  if (name === "adapters") void refreshAdapterSnapshot();
  if (name === "threads") { expireThreadObservation(); void refreshAdapterSnapshot(); void refreshThreadSnapshot(); }
  if (name === "decisions") {
    document.getElementById("decision-live").hidden = true;
    document.getElementById("decision-empty").hidden = false;
    setText("decision-empty-detail", decisionFilter
      ? "Checking recent decisions for this backend thread." : "Checking all recent gateway decisions.");
    void refreshDecisionSnapshot();
  }
  if (name === "evolution") {
    expireThreadObservation();
    void refreshAdapterSnapshot();
    void refreshThreadSnapshot(undefined, undefined, false);
    void refreshEvolutionSnapshot();
    void refreshEvolutionSignals();
  }
  if (name === "diagnostics") {
    void refreshAdapterSnapshot();
    void refreshThreadSnapshot();
    void refreshDecisionSnapshot();
    void refreshEvolutionSnapshot();
    void refreshEvolutionSignals();
  }
}

let adapterReadPending = false;
let lastAdapterObservationAt = null;
let adapterObservationCurrent = false;
let lastAdapterRuntimeEpochId = null;
let adapterInventoryPending = false;
let lastAdapterInventoryObservationAt = null;

let verifiedProviderHistoryPending = false;

function validVerifiedProviderHistory(value) {
  const closed = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
    && Reflect.ownKeys(v).length === keys.length && keys.every(k => Object.hasOwn(Object.getOwnPropertyDescriptor(v, k) ?? {}, 'value'));
  const hash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
  if (!closed(value, ['schema_version', 'configuration_digest', 'observation'])
    || value.schema_version !== 'are.provider-history-read/v1' || !hash(value.configuration_digest)) return false;
  const v = value.observation;
  if (!closed(v, ['schema_version', 'status', 'backend_agent', 'source_digest', 'snapshot_digest', 'observed_at_unix_ms',
    'record_count', 'retained_output_count', 'unfinished_with_output_count', 'unfinished_without_output_count', 'evidence_basis',
    'automatic_recovery_allowed', 'provider_redispatch_allowed', 'outcome_adoption_allowed', 'qualification', 'authority_effect'])
    || v.schema_version !== 'are.provider-history-observation/v1' || !['codex', 'dsh'].includes(v.backend_agent)
    || !hash(v.source_digest) || !hash(v.snapshot_digest) || !Number.isSafeInteger(v.observed_at_unix_ms)
    || v.observed_at_unix_ms < 1 || v.observed_at_unix_ms > Date.now() + 1000 || Date.now() - v.observed_at_unix_ms > 5000
    || v.automatic_recovery_allowed !== false || v.provider_redispatch_allowed !== false || v.outcome_adoption_allowed !== false
    || v.qualification !== 'unqualified' || v.authority_effect !== 'none') return false;
  const counts = [v.record_count, v.retained_output_count, v.unfinished_with_output_count, v.unfinished_without_output_count];
  if (v.status === 'unsupported') return counts.every(n => n === null) && v.evidence_basis === null;
  return v.status === 'observed' && v.evidence_basis === 'verified-private-journal-and-output-witnesses'
    && counts.every(n => Number.isSafeInteger(n) && n >= 0 && n <= 128)
    && v.unfinished_with_output_count <= v.retained_output_count
    && v.unfinished_with_output_count + v.unfinished_without_output_count <= v.record_count
    && v.retained_output_count - v.unfinished_with_output_count
      <= v.record_count - v.unfinished_with_output_count - v.unfinished_without_output_count;
}

async function readVerifiedProviderHistory() {
  if (verifiedProviderHistoryPending) return;
  verifiedProviderHistoryPending = true;
  const button = document.getElementById('verified-provider-history-read');
  const result = document.getElementById('verified-provider-history-result');
  if (button) button.disabled = true;
  if (result) result.replaceChildren();
  setText('verified-provider-history-status', 'Reading the configured private history; previous counts have been withdrawn.');
  try {
    const value = await readObservation('get_provider_history_snapshot');
    if (!validVerifiedProviderHistory(value)) throw new Error('history.observation-incompatible');
    const v = value.observation;
    if (v.status === 'unsupported') {
      setText('verified-provider-history-status', 'History retention is unsupported by this source. No zero count is inferred.');
      return;
    }
    setText('verified-provider-history-status', 'Verified historical reading · not live status');
    if (result) {
      for (const text of [`${v.backend_agent} · read ${new Date(v.observed_at_unix_ms).toISOString()}`,
        `Configured source ${value.configuration_digest} · provider binding ${v.source_digest} · snapshot ${v.snapshot_digest}`,
        `At read: records ${v.record_count} · retained returns ${v.retained_output_count} · unfinished with output ${v.unfinished_with_output_count} · unfinished without output ${v.unfinished_without_output_count}.`]) {
        const line = document.createElement('p'); line.textContent = text; result.append(line);
      }
    }
  } catch (error) {
    // Arbitrary native/exception text may contain private input. Only fixed copy.
    const known = ['history.not-configured', 'history.reader-not-configured'].some(code => String(error).includes(code));
    setText('verified-provider-history-status', known
      ? 'No private history source is configured. No zero count is inferred.'
      : 'History could not be verified. Counts are unavailable; the source was not repaired or retried automatically.');
  } finally {
    verifiedProviderHistoryPending = false;
    if (button) button.disabled = false;
  }
}

// One count-only last reading per configured observer, never a live fallback.
// No persistence: durable recovery history belongs to its owning runtime.
const providerHistory = new Map();
const withdrawnProviderHistory = new Set();
function providerHistoryRecord(value, {backendId, epochId = null, observedAt, slot}) {
  if (!providerLifetimeMatchesAdapter(value, backendId) || value.outcomeRetention?.status !== 'observed') return null;
  const outcome = value.outcomeRetention;
  return Object.freeze({slot, backendId, epochId, observedAt,
    retained: outcome.retainedOutputCount, withOutput: outcome.unfinishedWithOutputCount,
    withoutOutput: outcome.unfinishedWithoutOutputCount});
}
function paintProviderHistory() {
  const section = document.getElementById('provider-history'), list = document.getElementById('provider-history-list');
  if (!section || !list || typeof list.replaceChildren !== 'function') return;
  list.replaceChildren();
  for (const [slot, record] of providerHistory) {
    if (!withdrawnProviderHistory.has(slot)) continue;
    const row = document.createElement('article'); row.className = 'adapter-inventory-row';
    const title = document.createElement('strong');
    title.textContent = slot === 0 ? `Previous primary source · ${record.backendId}`
      : `Previous observer slot ${slot} · ${record.backendId} at capture`;
    const source = document.createElement('small');
    source.textContent = `Last seen ${new Date(record.observedAt).toISOString()} · ${record.epochId === null
      ? 'Owner identity was not reported; this is not the current slot assignment.' : `Previous gateway epoch ${record.epochId}`}`;
    const counts = document.createElement('small');
    counts.textContent = `At capture: retained returns ${record.retained} · unfinished with output ${record.withOutput} · unfinished without output ${record.withoutOutput}. Historical owner memory and file metadata, not current file contents, running work, completed delivery or recovery permission.`;
    row.append(title, source, counts); list.append(row);
  }
  section.hidden = list.children.length === 0;
}
function withdrawProviderHistory(slot) {
  withdrawnProviderHistory.add(slot); paintProviderHistory();
}
function replaceProviderHistory(slot, record) {
  if (record === null) providerHistory.delete(slot); else providerHistory.set(slot, record);
  withdrawnProviderHistory.delete(slot);
}

async function refreshAdapterInventory() {
  if (adapterInventoryPending) return;
  adapterInventoryPending = true;
  lastAdapterInventoryObservationAt = null;
  for (let slot = 1; slot <= 4; slot++) withdrawnProviderHistory.add(slot);
  paintProviderHistory();
  const section = document.getElementById("adapter-inventory");
  const list = document.getElementById("adapter-inventory-list");
  if (!section || !list || typeof list.replaceChildren !== "function") {
    adapterInventoryPending = false;
    return;
  }
  list.replaceChildren();
  section.hidden = false;
  setText("adapter-inventory-summary", "Reading additional adapter sources; previous rows are not current.");
  try {
    if (!invoke) throw new Error("adapter.inventory-unavailable");
    const entries = await readObservation("get_adapter_inventory");
    if (!Array.isArray(entries) || entries.length > 4) throw new Error("adapter.inventory-incompatible");
    list.replaceChildren();
    section.hidden = entries.length === 0;
    let running = 0;
    // Independent sources need their own expiry; a fresh primary (or newer
    // additional row) must not keep an older running/path claim current.
    let oldestObservationAt = Date.now();
    const nextProviderHistory = new Map();
    for (const [index, entry] of entries.entries()) {
      const available = entry?.reasonCode === null;
      const observed = entry?.observedAtUnixMs;
      if (entry?.providerHandoff !== undefined && (!available || !validProviderHandoff(entry.providerHandoff))) {
        throw new Error('adapter.inventory-incompatible');
      }
      if (entry?.providerLifetime !== undefined && (!available || !providerLifetimeMatchesAdapter(entry.providerLifetime, entry.backendAdapterId))) throw new Error('adapter.inventory-incompatible');
      if (entry?.managedCompanion !== undefined && (!available || !managedCompanionMatchesAdapter(entry.managedCompanion, entry.backendAdapterId))) throw new Error('adapter.inventory-incompatible');
      if (entry?.slot !== index + 1
        || !["gateway-in-process", "dsh-web-host-process", null].includes(entry.source)
        || !["running", "unavailable"].includes(entry.gatewayStatus)
        || !["ready", "running", "not-observed"].includes(entry.backendStatus)
        || !["ready", "not-observed", "unknown"].includes(entry.selectedPathStatus)
        || (available ? typeof entry.backendAdapterId !== "string"
          || !entry.backendAdapterId || entry.backendAdapterId.length > 256
          || !Number.isSafeInteger(observed) || Math.abs(Date.now() - observed) > 5000
          || entry.source === null
          || entry.source === "dsh-web-host-process"
            && (entry.backendAdapterId !== "deepseek-harness-web/are-v1"
              || entry.selectedPathStatus !== "not-observed")
          : entry.reasonCode !== "adapter.unavailable" || entry.source !== null
            || entry.backendAdapterId !== null || observed !== null
            || entry.gatewayStatus !== "unavailable" || entry.backendStatus !== "not-observed"
            || entry.selectedPathStatus !== "not-observed")) {
        throw new Error("adapter.inventory-incompatible");
      }
      if (available) oldestObservationAt = Math.min(oldestObservationAt, observed);
      if (available) nextProviderHistory.set(entry.slot, providerHistoryRecord(entry.providerLifetime,
        {slot: entry.slot, backendId: entry.backendAdapterId, observedAt: observed}));
      if (entry.gatewayStatus === "running") running += 1;
      const row = document.createElement("article");
      row.className = "adapter-inventory-row";
      const title = document.createElement("strong");
      title.textContent = available ? entry.backendAdapterId : `Observer ${entry.slot}`;
      const posture = document.createElement("span");
      posture.textContent = available ? `gateway ${entry.gatewayStatus} · backend ${entry.backendStatus}` : "unavailable";
      const detail = document.createElement("small");
      detail.textContent = available
        ? `${entry.source === "dsh-web-host-process" ? "DSH Host" : "ARE gateway"} · selected session path ${entry.selectedPathStatus}`
        : "No current observation; adapter identity and path are not claimed.";
      row.append(title, posture, detail);
      if (available) {
        const provider = document.createElement('details');
        provider.className = 'thread-evidence-details';
        const heading = document.createElement('summary');
        heading.textContent = `Provider handoff · ${entry.providerHandoff === undefined ? 'Not reported by this source' : providerHandoffStatusLabel(entry.providerHandoff)}`;
        const facts = document.createElement('small');
        facts.textContent = entry.providerHandoff === undefined
          ? 'No provider data reported. Absence does not mean no reasoning or zero callbacks.'
          : `IPC calls in flight: ${entry.providerHandoff.activeRequestCount ?? 'Unknown'} · Explicit callback bindings: ${entry.providerHandoff.explicitCallbackCount ?? 'Unknown'} · ${providerHandoffFeaturesLabel(entry.providerHandoff)}. Configuration/client-transport only; local seeding and per-thread reasoning are separate. Reasoning validity remains unqualified.`;
        provider.append(heading, facts); row.append(provider);
        if (entry.providerLifetime !== undefined) {
          const lifetime = document.createElement('details'); lifetime.className = 'thread-evidence-details';
          const summary = document.createElement('summary'); summary.textContent = `Provider service · ${providerLifetimeLabel(entry.providerLifetime)}`;
          const detail = document.createElement('small'); detail.textContent = providerLifetimeFacts(entry.providerLifetime);
          lifetime.append(summary, detail); row.append(lifetime);
        }
        if (entry.managedCompanion !== undefined) {
          const child = document.createElement('details'); child.className = 'thread-evidence-details';
          const summary = document.createElement('summary'); summary.textContent = `Companion child · ${managedCompanionLabel(entry.managedCompanion)}`;
          const detail = document.createElement('small'); detail.textContent = managedCompanionFacts(entry.managedCompanion);
          child.append(summary, detail); row.append(child);
        }
      }
      list.append(row);
    }
    lastAdapterInventoryObservationAt = entries.length ? oldestObservationAt : null;
    // Commit only after the whole bounded batch validates, never partially.
    for (let slot = 1; slot <= 4; slot++) replaceProviderHistory(slot, nextProviderHistory.get(slot) ?? null);
    paintProviderHistory();
    setText("adapter-inventory-summary", `${running} of ${entries.length} additional gateway sources running.`);
  } catch (error) {
    section.hidden = false;
    list.replaceChildren();
    setText("adapter-inventory-summary", `Additional adapter inventory unavailable; no combined status is claimed. ${desktopReadFailureHint(error)}`.trim());
  } finally { adapterInventoryPending = false; }
}

function setSidebarAdapterPosture(posture, label) {
  const footer = document.getElementById("sidebar-adapter");
  if (footer?.dataset) footer.dataset.adapterPosture = posture;
  setText("sidebar-adapter-label", label);
}

function updateThreadAdapterCorrelation() {
  if (threadObservationStale || !lastThreadSnapshot || lastThreadObservationAt === null
    || Date.now() - lastThreadObservationAt > THREAD_OBSERVATION_MAX_AGE_MS) return;
  const sameEpoch = adapterObservationCurrent && lastAdapterObservationAt !== null
    && Date.now() - lastAdapterObservationAt <= OBSERVATION_MAX_AGE_MS
    && lastThreadSnapshot.runtimeEpochId === lastAdapterRuntimeEpochId;
  setText("thread-observation-source", sameEpoch
    ? "Source: same gateway epoch as Adapters · backend-thread Reasoning State only"
    : "Source: gateway backend threads · adapter link not correlated");
}

const PROVIDER_HANDOFF_FEATURES = ['intentCompilationEnabled', 'semanticEvaluationEnabled', 'objectiveResolutionEnabled', 'requirementTrackingEnabled'];
function validProviderOutcomeRetention(v, owner) {
  const keys = ['schemaVersion', 'status', 'retainedOutputCount', 'unfinishedWithOutputCount',
    'unfinishedWithoutOutputCount', 'evidenceBasis', 'providerRedispatchAllowed', 'qualification', 'authorityEffect'];
  const count = n => Number.isSafeInteger(n) && n >= 0 && n <= 128;
  if (!v || typeof v !== 'object' || Array.isArray(v) || Reflect.ownKeys(v).length !== keys.length
    || keys.some(k => !Object.hasOwn(Object.getOwnPropertyDescriptor(v, k) ?? {}, 'value'))
    || v.schemaVersion !== 'are.provider-outcome-retention-observation/v1' || v.providerRedispatchAllowed !== false
    || v.qualification !== 'unqualified' || v.authorityEffect !== 'none' || !owner || owner.ownership !== 'managed'
    || !Number.isSafeInteger(owner.durableRecordCount) || owner.durableRecordCount < 0 || owner.durableRecordCount > 128
    || !Number.isSafeInteger(owner.uncertainRequestCount) || owner.uncertainRequestCount < 0 || owner.uncertainRequestCount > 128
    || !Number.isSafeInteger(owner.activeRequestCount) || owner.activeRequestCount < 0 || owner.activeRequestCount > 16) return false;
  if (v.status !== 'observed') return ['unavailable', 'unsupported'].includes(v.status)
    && v.retainedOutputCount === null && v.unfinishedWithOutputCount === null
    && v.unfinishedWithoutOutputCount === null && v.evidenceBasis === null;
  return v.evidenceBasis === 'owner-memory-and-file-metadata'
    && [v.retainedOutputCount, v.unfinishedWithOutputCount, v.unfinishedWithoutOutputCount].every(count)
    && v.unfinishedWithOutputCount <= v.retainedOutputCount
    && v.unfinishedWithOutputCount + v.unfinishedWithoutOutputCount <= owner.uncertainRequestCount + owner.activeRequestCount
    && v.unfinishedWithOutputCount + v.unfinishedWithoutOutputCount <= owner.durableRecordCount
    && v.retainedOutputCount - v.unfinishedWithOutputCount
      <= owner.durableRecordCount - v.unfinishedWithOutputCount - v.unfinishedWithoutOutputCount;
}
function validProviderLifetime(v) {
  const keys = ['schemaVersion', 'ownership', 'status', 'backendAgent', 'sourceKind', 'bootstrapStatus', 'activeRequestCount', 'uncertainRequestCount', 'durableRecordCount', 'qualification', 'authorityEffect'];
  if (v && Object.hasOwn(v, 'outcomeRetention')) keys.push('outcomeRetention');
  const count = (value, max) => Number.isSafeInteger(value) && value >= 0 && value <= max;
  if (!v || typeof v !== 'object' || Array.isArray(v) || Reflect.ownKeys(v).length !== keys.length
    || keys.some(k => !Object.hasOwn(Object.getOwnPropertyDescriptor(v, k) ?? {}, 'value'))
    || (Object.hasOwn(v, 'outcomeRetention') && !validProviderOutcomeRetention(v.outcomeRetention, v))
    || v.schemaVersion !== 'are.provider-lifetime-observation/v1' || v.qualification !== 'unqualified' || v.authorityEffect !== 'none'
    || !['disabled', 'external-unprobed', 'prepared', 'starting', 'ready', 'faulted', 'closing', 'closed', 'unavailable'].includes(v.status)
    || !['not-selected', 'prepared', 'initializing', 'initialized', 'failed', 'unknown'].includes(v.bootstrapStatus)) return false;
  const absent = v.activeRequestCount === null && v.uncertainRequestCount === null && v.durableRecordCount === null;
  if (v.status === 'unavailable') return v.ownership === 'unknown' && v.backendAgent === null && v.sourceKind === 'unknown' && v.bootstrapStatus === 'unknown' && absent;
  if (!['none', 'external', 'managed'].includes(v.ownership) || !(v.backendAgent === null || ['codex', 'dsh'].includes(v.backendAgent))) return false;
  if (v.ownership !== 'managed') return v.status === (v.ownership === 'none' ? 'disabled' : 'external-unprobed') && v.sourceKind === v.ownership
    && v.bootstrapStatus === 'not-selected' && (v.ownership === 'none' ? v.backendAgent === null : v.backendAgent !== null) && absent;
  if (v.backendAgent === null || ['disabled', 'external-unprobed'].includes(v.status) || !['supplied-handlers', 'pinned-source'].includes(v.sourceKind)
    || (v.sourceKind === 'supplied-handlers' ? v.bootstrapStatus !== 'not-selected' : ['not-selected', 'unknown'].includes(v.bootstrapStatus))) return false;
  if (absent) return v.status !== 'ready';
  return count(v.activeRequestCount, 16) && count(v.uncertainRequestCount, 128) && count(v.durableRecordCount, 128)
    && v.uncertainRequestCount <= v.durableRecordCount && !(v.status === 'ready' && (v.uncertainRequestCount !== 0 || v.sourceKind === 'pinned-source' && v.bootstrapStatus !== 'initialized'));
}
function providerLifetimeLabel(v) {
  return {'disabled': 'No service selected', 'external-unprobed': 'Externally owned · not probed', 'prepared': 'Prepared · inactive',
    'starting': 'Starting', 'ready': 'Listening · interpreter unqualified', 'faulted': 'Unavailable · recovery required',
    'closing': 'Closing admission', 'closed': 'Closed admission', 'unavailable': 'Owner inspection unavailable'}[v.status];
}
function providerLifetimeMatchesAdapter(v, backendId) {
  if (!validProviderLifetime(v)) return false;
  if (v.backendAgent === null) return true;
  return backendId === 'codex-app-server/v1' ? v.backendAgent === 'codex'
    : !backendId?.startsWith('deepseek-harness-') || v.backendAgent === 'dsh';
}
function providerLifetimeFacts(v) {
  const outcomes = v.outcomeRetention === undefined ? 'Returned-output retention is not reported by this source.'
    : v.outcomeRetention.status !== 'observed' ? 'Returned-output retention is unavailable or unsupported; no zero count is inferred.'
    : `Locally retained returns: ${v.outcomeRetention.retainedOutputCount} · Unfinished with output: ${v.outcomeRetention.unfinishedWithOutputCount} · Unfinished without output: ${v.outcomeRetention.unfinishedWithoutOutputCount}. Unfinished includes active callbacks, not only failed requests. Owner memory and file metadata only, not external-effect success, durable delivery or recovery permission.`;
  return `Owner: ${v.ownership} · Source: ${v.sourceKind} · Bootstrap: ${v.bootstrapStatus} · Active requests: ${v.activeRequestCount ?? 'Unknown'} · Uncertain outcomes: ${v.uncertainRequestCount ?? 'Unknown'} · Retained records: ${v.durableRecordCount ?? 'Unknown'}. ${outcomes} Owner-service facts only, not interpreter quality or per-thread reasoning. Closing admission does not prove pending work stopped. No automatic retry or repair.`;
}
function validManagedCompanion(v) {
  const fields = ['schemaVersion', 'status', 'backendAgent', 'launchMode', 'readyBasis',
    'processExitObserved', 'stopReason', 'guiState', 'descendantCleanup', 'qualification', 'authorityEffect'];
  const states = ['disabled', 'starting', 'process-started', 'orb-ready', 'faulted', 'closing', 'closed', 'unavailable'];
  const reasons = ['not-requested', 'owner-stop', 'child-exit', 'spawn-failed', 'ready-timeout', 'output-invalid', 'stop-unconfirmed', 'unknown'];
  const closed = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
    && Reflect.ownKeys(v).length === keys.length && keys.every(k => {
      const d = Object.getOwnPropertyDescriptor(v, k); return d?.enumerable && Object.hasOwn(d, 'value');
    });
  if (!closed(v, fields) || v.schemaVersion !== 'are.managed-companion-observation/v1'
      || !states.includes(v.status) || !reasons.includes(v.stopReason)
      || v.guiState !== 'not-verified' || v.descendantCleanup !== 'not-verified'
      || v.qualification !== 'unqualified' || v.authorityEffect !== 'none') return false;
    if (v.status === 'unavailable') return v.backendAgent === null && v.launchMode === 'unknown'
      && v.readyBasis === 'unknown' && v.processExitObserved === null && v.stopReason === 'unknown';
    if (!['codex', 'dsh'].includes(v.backendAgent) || typeof v.processExitObserved !== 'boolean') return false;
    if (v.status === 'disabled') return v.launchMode === 'none' && v.readyBasis === 'not-observed'
      && !v.processExitObserved && v.stopReason === 'not-requested';
    if (!['direct', 'native-orb'].includes(v.launchMode) || !['not-observed', 'process-spawn', 'native-orb-marker'].includes(v.readyBasis)
      || v.readyBasis === 'native-orb-marker' && v.launchMode !== 'native-orb') return false;
    if (v.status === 'starting') return !v.processExitObserved && v.readyBasis === 'not-observed' && v.stopReason === 'not-requested';
    if (v.status === 'process-started' || v.status === 'orb-ready') return !v.processExitObserved && v.stopReason === 'not-requested'
      && (v.status === 'orb-ready' ? v.launchMode === 'native-orb' && v.readyBasis === 'native-orb-marker'
        : v.launchMode === 'direct' && v.readyBasis === 'process-spawn');
    if (v.status === 'closed') return v.processExitObserved && ['owner-stop', 'stop-unconfirmed'].includes(v.stopReason);
    if (v.status === 'closing') return !v.processExitObserved && v.stopReason === 'owner-stop';
    if (v.status !== 'faulted') return false;
    if (v.stopReason === 'child-exit') return v.processExitObserved;
    if (v.stopReason === 'stop-unconfirmed') return !v.processExitObserved;
    return ['spawn-failed', 'ready-timeout', 'output-invalid'].includes(v.stopReason)
      && !v.processExitObserved && v.readyBasis === 'not-observed';
}
function managedCompanionMatchesAdapter(v, backendId) {
  return validManagedCompanion(v) && (v.backendAgent === null || v.backendAgent ===
    (backendId === 'codex-app-server/v1' ? 'codex' : backendId?.startsWith('deepseek-harness-') ? 'dsh' : 'unknown'));
}
function managedCompanionLabel(v) {
  return ({disabled: 'Not selected', starting: 'Starting child', 'process-started': 'Process started',
    'orb-ready': 'Orb ready · dashboard unverified', closing: 'Stopping child', closed: 'Child exit observed',
    unavailable: 'Unknown · owner reading unavailable'})[v.status] ?? (v.stopReason === 'stop-unconfirmed' ? 'Stop unconfirmed' : 'Child fault observed');
}
function managedCompanionFacts(v) {
  return `Launch: ${v.launchMode} · Basis: ${v.readyBasis} · Child exit observed: ${v.processExitObserved === null ? 'Unknown' : v.processExitObserved ? 'Yes' : 'No'} · Stop reason: ${v.stopReason}. Dashboard rendering, descendant cleanup and control of this chat are not verified. Separate from per-thread reasoning. No retry or repair.`;
}
function paintManagedCompanion(v, posture = 'Observed') {
  const reported = posture === 'Observed' && validManagedCompanion(v);
  const label = reported ? managedCompanionLabel(v) : posture === 'Observed' ? 'Not reported by this source' : posture;
  const facts = reported ? managedCompanionFacts(v)
    : 'No current owning-host child reading. Absence does not prove the child stopped. Dashboard rendering and per-thread reasoning are separate.';
  for (const prefix of ['managed-companion', 'thread-companion', 'diagnostic-companion']) {
    setText(prefix + '-status', label); setText(prefix + '-detail', facts);
  }
}
function paintProviderLifetime(v, posture = 'Observed') {
  const reported = posture === 'Observed' && validProviderLifetime(v);
  setText('provider-lifetime-status', reported ? providerLifetimeLabel(v) : posture === 'Observed' ? 'Not reported by this source' : posture);
  setText('provider-lifetime-detail', reported ? providerLifetimeFacts(v)
    : 'No current owner-service reading. Absence does not mean zero work or a stopped interpreter. Client transport and per-thread reasoning are separate.');
}
function validProviderHandoff(value) {
  const keys = ['schemaVersion', 'endpointStatus', 'transportObservation', 'activeRequestCount', 'bindingStatus',
    'explicitCallbackCount', 'features', 'qualification', 'authorityEffect'];
  const object = input => input && typeof input === 'object' && !Array.isArray(input);
  const count = input => Number.isSafeInteger(input) && input >= 0;
  if (!object(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))
    || value.schemaVersion !== 'are.gateway-provider-observation/v1' || value.qualification !== 'unqualified'
    || value.authorityEffect !== 'none'
    || !['disabled', 'selected-unprobed', 'selected-transport-observed', 'reconciliation-required', 'closed', 'unavailable'].includes(value.endpointStatus)
    || !['not-observed', 'peer-authenticated-at-call', 'reply-verified-at-call', 'unavailable'].includes(value.transportObservation)
    || !(value.features === null || object(value.features) && Object.keys(value.features).length === 4
      && PROVIDER_HANDOFF_FEATURES.every(key => Object.hasOwn(value.features, key) && typeof value.features[key] === 'boolean'))) return false;
  if (value.bindingStatus === 'unavailable' ? value.explicitCallbackCount !== null
    : !['none-bound', 'explicit-bindings-present'].includes(value.bindingStatus)
      || !count(value.explicitCallbackCount) || value.explicitCallbackCount > 640 || value.features === null
      || (value.bindingStatus === 'none-bound') !== (value.explicitCallbackCount === 0)) return false;
  if (value.endpointStatus === 'unavailable') return value.activeRequestCount === null && value.transportObservation === 'unavailable';
  return count(value.activeRequestCount) && value.activeRequestCount <= 16 && value.transportObservation !== 'unavailable'
    && !(value.endpointStatus === 'disabled' && (value.activeRequestCount !== 0 || value.transportObservation !== 'not-observed'))
    && !(value.endpointStatus === 'closed' && value.activeRequestCount !== 0)
    && !(value.endpointStatus === 'selected-unprobed' && value.transportObservation !== 'not-observed')
    && !(['selected-transport-observed', 'reconciliation-required'].includes(value.endpointStatus) && value.transportObservation === 'not-observed');
}

function providerHandoffStatusLabel(value) {
  return {'disabled': 'IPC endpoint not selected', 'selected-unprobed': 'Selected · no transport observed',
    'selected-transport-observed': value.transportObservation === 'reply-verified-at-call' ? 'Transport reply verified' : 'Peer authenticated at a call',
    'reconciliation-required': 'Unconfirmed delivery · reconciliation required', 'closed': 'IPC client closed', 'unavailable': 'Client inspection unavailable'}[value.endpointStatus];
}
function providerHandoffFeaturesLabel(value) {
  return value.features === null ? 'Features not reported'
    : PROVIDER_HANDOFF_FEATURES.map((key, index) => `${['Intent', 'Semantic', 'Objective', 'Requirements'][index]}: ${value.features[key] ? 'on' : 'off'}`).join(' · ');
}

function paintProviderHandoff(value, posture = 'Observed') {
  if (!value || posture !== 'Observed' || !validProviderHandoff(value)) {
    setText('provider-handoff-status', posture === 'Observed' ? 'Not reported by this source' : posture);
    setText('provider-handoff-active', '—'); setText('provider-handoff-bindings', '—');
    setText('provider-handoff-features', 'Not reported');
    setText('provider-handoff-detail', 'No current provider handoff claim. An absent reading does not mean no reasoning or zero callbacks.');
    return;
  }
  setText('provider-handoff-status', providerHandoffStatusLabel(value));
  setText('provider-handoff-active', value.activeRequestCount === null ? 'Unknown' : String(value.activeRequestCount));
  setText('provider-handoff-bindings', value.explicitCallbackCount === null ? 'Unknown' : String(value.explicitCallbackCount));
  setText('provider-handoff-features', value.features === null ? 'Not reported' : providerHandoffFeaturesLabel(value));
  setText('provider-handoff-detail', value.endpointStatus === 'reconciliation-required'
    ? 'Further IPC calls are refused. Socket closure does not prove peer work stopped. Reasoning validity remains unqualified.'
    : 'Configuration and client-transport facts only, not interpreter readiness or reasoning correctness. Counts cover explicit bindings, including local seeding; deterministic defaults and per-thread work are separate.');
}

async function refreshAdapterSnapshot() {
  if (adapterReadPending) return;
  void refreshAdapterInventory();
  adapterReadPending = true;
  adapterObservationCurrent = false;
  paintDshOwnerReadSummaries(null, 'Reading…');
  paintProviderHandoff(null, 'Reading…');
  paintProviderLifetime(null, 'Reading…');
  paintManagedCompanion(null, 'Reading…');
  withdrawProviderHistory(0);
  const dshAgentState = document.getElementById("dsh-agent-state");
  if (dshAgentState) dshAgentState.hidden = true;
  updateThreadAdapterCorrelation();
  setText("adapter-observation-status", "Reading…");
  setSidebarAdapterPosture("reading", "Checking adapter");
  setSourceDiagnostic("adapter", "Reading", lastAdapterObservationAt);
  try {
    if (!invoke) throw new Error("adapter.unavailable");
    const snapshot = await readObservation("get_adapter_snapshot");
    if (snapshot?.providerLifetime !== undefined && !providerLifetimeMatchesAdapter(snapshot.providerLifetime, snapshot.selectedBackendAdapterId)) throw new Error('adapter.observation-incompatible');
    if (snapshot?.managedCompanion !== undefined && !managedCompanionMatchesAdapter(snapshot.managedCompanion, snapshot.selectedBackendAdapterId)) throw new Error('adapter.observation-incompatible');
    if (snapshot?.providerHandoff !== undefined && !validProviderHandoff(snapshot.providerHandoff)) {
      throw new Error('adapter.observation-incompatible');
    }
    const managedIngressStatus = snapshot?.managedTurnIngressStatus ?? "unknown";
    const managedIngressSource = snapshot?.managedTurnIngressSource ?? "none";
    const managedIngressReason = snapshot?.managedTurnIngressReasonCode ?? null;
    const modelEntryBoundary = snapshot?.managedModelEntryBoundary ?? "unverified";
    const modelWireGuardStatus = snapshot?.managedModelWireGuardStatus ?? "unknown";
    const guardedPlanInputStatus = snapshot?.managedGuardedPlanInputStatus ?? "unknown";
    const hostedInputAttestationStatus = snapshot?.hostedInputAttestationStatus ?? "unknown";
    const hostedEffectToolStatus = snapshot?.hostedEffectToolStatus ?? "unknown";
    const windowsBackendSandboxStatus = snapshot?.windowsBackendSandboxStatus ?? "unknown";
    const mcpRelayPreflightStatus = snapshot?.mcpHookRelayPreflightStatus ?? "unknown";
    const observationTransport = snapshot?.observationTransport ?? "unknown";
    const hostMethodPolicy = snapshot?.hostMethodPolicy ?? {status: "unknown",
      codexVersion: null, knownRequestCount: null, admittedRequestCount: null};
    const sessionPaths = snapshot?.sessionPaths === undefined
      ? {status: "unknown", total: null, ready: null, initializing: null,
        backendUnavailable: null, detachedBackend: null, inactive: null} : snapshot.sessionPaths;
    const sessionPathFields = ["total", "ready", "initializing", "backendUnavailable", "detachedBackend", "inactive"];
    const sessionPathsValid = sessionPaths && typeof sessionPaths === "object" && !Array.isArray(sessionPaths)
      && ["observed", "unavailable", "unknown"].includes(sessionPaths.status)
      && (sessionPaths.status === "unknown"
        ? sessionPathFields.every((name) => sessionPaths[name] === null)
        : sessionPathFields.every((name) => Number.isSafeInteger(sessionPaths[name])
          && sessionPaths[name] >= 0 && sessionPaths[name] <= 1024)
          && sessionPaths.total === sessionPaths.ready + sessionPaths.initializing
            + sessionPaths.backendUnavailable + sessionPaths.detachedBackend + sessionPaths.inactive
          && (sessionPaths.status === "unavailable"
            ? snapshot.gatewayStatus === "unavailable" && sessionPaths.total === 0
              && snapshot.backendStatus === "not-observed"
            : snapshot.gatewayStatus === "running"
              && (snapshot.selectedPathStatus === "ready") === (sessionPaths.ready > 0)
              && (snapshot.clientLinkStatus === "connected")
                === (sessionPaths.ready + sessionPaths.initializing + sessionPaths.backendUnavailable > 0)
              && (snapshot.backendStatus !== "not-observed")
                === (sessionPaths.ready + sessionPaths.initializing + sessionPaths.detachedBackend > 0)));
    if (snapshot?.schemaVersion !== "are.companion-adapter-observation/v1" || snapshot.authorityEffect !== "none"
      || ![undefined, "gateway-in-process", "dsh-web-host-process"].includes(snapshot.source)
      || (snapshot.source === "dsh-web-host-process"
        && (snapshot.selectedBackendAdapterId !== "deepseek-harness-web/are-v1"
          || snapshot.clientLinkStatus !== "not-observed"
          || snapshot.selectedPathStatus !== "not-observed"
          || sessionPaths.status !== "unknown"))
      || typeof snapshot.runtimeEpochId !== "string" || !snapshot.runtimeEpochId || snapshot.runtimeEpochId.length > 256
      || snapshot.hostTaskControlStatus !== "unverified"
      || !["ready", "not-observed", "unknown"].includes(snapshot.selectedPathStatus)
      || (snapshot.selectedPathStatus === "ready" && (snapshot.clientLinkStatus !== "connected"
        || snapshot.gatewayStatus !== "running" || snapshot.backendStatus !== "ready"))
      || !sessionPathsValid
      || !["observed", "not-observed", "unknown"].includes(snapshot.sessionFaultStatus)
      || !["observed", "not-observed", "unknown"].includes(snapshot.sessionQuarantineStatus ?? "unknown")
      || !["configured", "not-configured", "unknown"].includes(hostedInputAttestationStatus)
      || !["candidate-enabled", "disabled", "unknown"].includes(hostedEffectToolStatus)
      || !["not-configured", "no-active-backend", "pending-or-mixed",
        "passed-all-active-backends", "failed", "unknown"].includes(windowsBackendSandboxStatus)
      || !["required", "not-required", "unknown"].includes(mcpRelayPreflightStatus)
      || !["local-ipc", "loopback-tcp-development", "unknown"].includes(observationTransport)
      || !["pinned-catalog", "not-applicable", "unknown"].includes(hostMethodPolicy.status)
      || (hostMethodPolicy.status === "pinned-catalog"
        ? snapshot.selectedBackendAdapterId !== "codex-app-server/v1"
          || typeof hostMethodPolicy.codexVersion !== "string" || !hostMethodPolicy.codexVersion
          || hostMethodPolicy.codexVersion.length > 128
          || !Number.isSafeInteger(hostMethodPolicy.knownRequestCount)
          || hostMethodPolicy.knownRequestCount < 1 || hostMethodPolicy.knownRequestCount > 4096
          || !Number.isSafeInteger(hostMethodPolicy.admittedRequestCount)
          || hostMethodPolicy.admittedRequestCount < 0
          || hostMethodPolicy.admittedRequestCount > hostMethodPolicy.knownRequestCount
        : hostMethodPolicy.codexVersion !== null || hostMethodPolicy.knownRequestCount !== null
          || hostMethodPolicy.admittedRequestCount !== null)
      || !["unverified", "guarded-text-only-candidate"].includes(modelEntryBoundary)
      || !["parent-heartbeat-observed", "not-observed", "not-declared", "unknown"].includes(modelWireGuardStatus)
      || !["launch-declared-candidate", "not-declared", "unknown"].includes(guardedPlanInputStatus)
      || (guardedPlanInputStatus === "launch-declared-candidate"
        && (modelEntryBoundary !== "guarded-text-only-candidate" || modelWireGuardStatus === "not-declared"))
      || (modelEntryBoundary === "guarded-text-only-candidate"
        && (managedIngressStatus !== "not-paused" || managedIngressSource !== "gateway-in-process"
          || hostedEffectToolStatus !== "disabled" || snapshot.selectedBackendAdapterId !== "codex-app-server/v1"
          || modelWireGuardStatus === "not-declared"))
      || !((managedIngressStatus === "paused" && ["launch-environment", "gateway-in-process"].includes(managedIngressSource)
        && managedIngressReason === "windows-client.hook-boundary-unverified")
        || (managedIngressStatus === "not-paused" && managedIngressSource === "gateway-in-process"
          && managedIngressReason === null)
        || (managedIngressStatus === "unknown" && managedIngressSource === "none" && managedIngressReason === null))) {
      throw new Error("adapter.observation-incompatible");
    }
    const operationPostures = ["turnStart", "turnInterrupt", "turnSteer", "threadResume", "threadCompact", "effectRequests"];
    if (operationPostures.some((operation) => !["supported", "unsupported", "unknown"].includes(snapshot.backendCapabilities?.[operation]))
      || !["durable", "ephemeral", "unknown"].includes(snapshot.backendCapabilities?.historyPersistence)) {
      throw new Error("adapter.observation-incompatible");
    }
    const retainedReceipts = snapshot.retainedHostReceipts ?? {status: "unknown",
      turnStartAccepted: null, turnHistoryVerified: null, steerAccepted: null,
      compactionTurnAccepted: null, compactionItemCompleted: null, compactionHistoryVerified: null};
    const dshActivity = snapshot.source === "dsh-web-host-process"
      ? snapshot.dshWebActivity ?? {status: "unknown", activeAgentCount: null,
        retainedModelEntryCount: null, retainedTurnTerminalCount: null,
        omittedAgentCount: null, agents: []}
      : null;
    if (dshActivity === null ? snapshot.dshWebActivity != null
      : !dshActivity || typeof dshActivity !== "object" || Array.isArray(dshActivity)
        || Object.keys(dshActivity).sort().join(",")
          !== "activeAgentCount,agents,omittedAgentCount,retainedModelEntryCount,retainedTurnTerminalCount,status"
        || !["observed", "unknown"].includes(dshActivity.status)
        || !Array.isArray(dshActivity.agents) || dshActivity.agents.length > 16
        || dshActivity.agents.some((item, index) => !item || typeof item !== "object"
          || Array.isArray(item) || !["lastTurnEvidence,threadRef",
            "lastTurnEvidence,nativeTurnState,threadRef",
            "arePreparation,lastTurnEvidence,threadRef",
            "arePreparation,lastTurnEvidence,nativeTurnState,threadRef"].includes(Object.keys(item)
              .filter(key => !['areInterpretation', 'arePlanHead', 'learningFeedback', 'semanticEvaluation'].includes(key)).sort().join(","))
          || item.semanticEvaluation !== undefined && (!validDshSemanticObservation(item.semanticEvaluation)
            || item.semanticEvaluation.threadRef !== item.threadRef)
          || item.learningFeedback !== undefined && (!item.learningFeedback || !compatibleLearningFeedback(item.learningFeedback))
          || item.areInterpretation !== undefined && !validDshInterpretationSummary(item.areInterpretation)
          || item.arePlanHead !== undefined && !validDshPlanHeadSummary(item.arePlanHead)
          || !/^backend-thread:[0-9a-f]{64}$/u.test(item.threadRef)
          || !["model-entry-retained", "terminal-retained", "no-retained-turn-event"].includes(item.lastTurnEvidence)
          || item.arePreparation !== undefined && (!item.arePreparation
            || typeof item.arePreparation !== "object" || Array.isArray(item.arePreparation)
            || !["routeId,status", "dispatchRelation,routeId,status",
              "objectiveCheckpoint,routeId,status", "dispatchRelation,objectiveCheckpoint,routeId,status"].includes(
              Object.keys(item.arePreparation).sort().join(","))
            || item.arePreparation.objectiveCheckpoint !== undefined
              && !validDshObjectiveCheckpointSummary(item.arePreparation.objectiveCheckpoint)
            || item.arePreparation.status !== "route-context-prepared"
            || item.arePreparation.dispatchRelation !== undefined
              && !["latest-model-entry", "other-preparation", "not-retained", "legacy-unbound"]
                .includes(item.arePreparation.dispatchRelation)
            || !/^CA2-ROUTE-[A-Z0-9-]{1,80}$/u.test(item.arePreparation.routeId))
          || item.nativeTurnState !== undefined && !["not-started", "open-observed",
            "closed-observed", "unknown"].includes(item.nativeTurnState)
          || index > 0 && dshActivity.agents[index - 1].threadRef >= item.threadRef)
        || (dshActivity.status === "unknown" && (dshActivity.omittedAgentCount !== null
          || dshActivity.agents.length !== 0))
        || (dshActivity.status === "observed" && (!Number.isSafeInteger(dshActivity.omittedAgentCount)
          || dshActivity.omittedAgentCount < 0 || dshActivity.omittedAgentCount > 1024
          || dshActivity.agents.length + dshActivity.omittedAgentCount !== dshActivity.activeAgentCount))
        || ["activeAgentCount", "retainedModelEntryCount", "retainedTurnTerminalCount"].some(field =>
          dshActivity.status === "unknown" ? dshActivity[field] !== null
            : !Number.isSafeInteger(dshActivity[field]) || dshActivity[field] < 0
              || dshActivity[field] > (field === "activeAgentCount" ? 1024 : 262144))) {
      throw new Error("adapter.observation-incompatible");
    }
    const receiptFields = ["turnStartAccepted", "turnHistoryVerified", "steerAccepted",
      "compactionItemCompleted"];
    const compactionTurnCount = retainedReceipts.compactionTurnAccepted ?? null;
    const compactionHistoryCount = retainedReceipts.compactionHistoryVerified ?? null;
    if (!["observed", "not-observed", "unknown"].includes(retainedReceipts.status)
      || receiptFields.some((field) => retainedReceipts.status === "unknown"
        ? retainedReceipts[field] !== null
        : !Number.isSafeInteger(retainedReceipts[field]) || retainedReceipts[field] < 0
          || retainedReceipts[field] > 262_144)
      || (compactionTurnCount !== null
        && (!Number.isSafeInteger(compactionTurnCount) || compactionTurnCount < 0
          || compactionTurnCount > 262_144 || retainedReceipts.status === "unknown"))
      || (compactionHistoryCount !== null
        && (!Number.isSafeInteger(compactionHistoryCount) || compactionHistoryCount < 0
          || compactionHistoryCount > 262_144 || retainedReceipts.status === "unknown"))
      || (retainedReceipts.status !== "unknown" && (retainedReceipts.status === "observed")
        !== (receiptFields.some((field) => retainedReceipts[field] > 0)
          || compactionTurnCount > 0 || compactionHistoryCount > 0))) {
      throw new Error("adapter.observation-incompatible");
    }
    lastAdapterObservationAt = freshObservationTime(snapshot.observedAtUnixMs, "adapter");
    lastAdapterRuntimeEpochId = snapshot.runtimeEpochId;
    adapterObservationCurrent = true;
    replaceProviderHistory(0, providerHistoryRecord(snapshot.providerLifetime,
      {slot: 0, backendId: snapshot.selectedBackendAdapterId, epochId: snapshot.runtimeEpochId,
        observedAt: lastAdapterObservationAt}));
    paintProviderHistory();
    paintDshOwnerReadSummaries(snapshot, 'Observed');
    paintProviderHandoff(snapshot.providerHandoff, 'Observed');
    paintProviderLifetime(snapshot.providerLifetime, 'Observed');
    paintManagedCompanion(snapshot.managedCompanion, 'Observed');
    setText("adapter-observation-status", "Observed");
    setSourceDiagnostic("adapter", "Observed", lastAdapterObservationAt);
    setText("adapter-observation-source", snapshot.source === "dsh-web-host-process"
      ? "Source: restricted DSH Web Host · sidecar journal checked · browser connection not observed"
      : `Source: selected ARE gateway · model-entry ingress ${managedIngressSource === "gateway-in-process" ? "observed at gateway" : managedIngressSource === "launch-environment" ? "declared by Companion launch environment" : "not observed"}`);
    setText("adapter-observation-transport", observationTransport === "loopback-tcp-development"
      ? "Local loopback TCP · development only" : observationTransport === "local-ipc" ? "Local IPC" : "Not reported");
    setText("adapter-observation-transport-detail", snapshot.source === "dsh-web-host-process"
      ? "Read-only observation from the restricted DSH Web Host over a private local socket. It checks its ARE sidecar but does not establish a browser connection or control of this desktop task."
      : observationTransport === "loopback-tcp-development"
      ? "Read-only gateway observation over this machine's loopback. This is not an installed integration, managed turn, or control of this desktop task."
      : observationTransport === "local-ipc"
        ? "Read-only local gateway observation. The transport does not establish host-task control."
        : "This Companion version does not identify the observer transport; no installed-integration claim is made.");
    setText("adapter-id", snapshot.selectedBackendAdapterId);
    setText("adapter-client-state", snapshot.clientLinkStatus);
    setText("adapter-gateway-state", snapshot.gatewayStatus);
    setText("adapter-backend-state", snapshot.backendStatus);
    setText("adapter-selected-path-state", snapshot.selectedPathStatus);
    const unreadyPaths = [[sessionPaths.initializing, "initializing"],
      [sessionPaths.backendUnavailable, "without backend"],
      [sessionPaths.detachedBackend, "detached backend"], [sessionPaths.inactive, "inactive"]]
      .filter(([count]) => count > 0).map(([count, label]) => `${count} ${label}`);
    setText("adapter-session-paths", sessionPaths.status === "observed"
      ? `${sessionPaths.ready} of ${sessionPaths.total} ready${unreadyPaths.length ? ` · ${unreadyPaths.join(" · ")}` : ""}`
      : sessionPaths.status === "unavailable" ? "Gateway unavailable" : "Not reported by this gateway version");
    const dshActivityRow = document.getElementById("adapter-dsh-activity");
    if (dshActivityRow) dshActivityRow.hidden = dshActivity === null;
    if (dshActivity !== null) {
      setText("adapter-dsh-active-agents", dshActivity.status === "observed"
        ? dshActivity.activeAgentCount : "Not reported");
      setText("adapter-dsh-model-entries", dshActivity.status === "observed"
        ? dshActivity.retainedModelEntryCount : "Not reported");
      setText("adapter-dsh-turn-terminals", dshActivity.status === "observed"
        ? dshActivity.retainedTurnTerminalCount : "Not reported");
      if (dshAgentState) dshAgentState.hidden = dshActivity.status !== "observed";
      if (dshActivity.status === "observed") {
        setText("dsh-agent-observed-at", `Host observation · ${new Date(lastAdapterObservationAt).toLocaleTimeString()}`);
        const lines = dshActivity.agents.map(agent => {
          const nativeTurn = agent.nativeTurnState === "open-observed"
            ? "native turn open at observation" : agent.nativeTurnState === "closed-observed"
              ? "native turn closed at observation" : agent.nativeTurnState === "not-started"
                ? "no native turn started in this Host run" : "native turn state not reported";
          const retained = agent.lastTurnEvidence === "model-entry-retained"
            ? "model entry retained; no later terminal retained" : agent.lastTurnEvidence === "terminal-retained"
              ? "terminal event retained" : "no retained turn event";
          const preparation = agent.arePreparation?.status === "route-context-prepared"
            ? `latest retained ARE route/context preparation · ${agent.arePreparation.routeId}`
            : "ARE route/context preparation not retained";
          const correlation = !agent.arePreparation ? "" : ` · ${
            agent.arePreparation.dispatchRelation === "latest-model-entry"
              ? "included in latest retained model entry"
              : agent.arePreparation.dispatchRelation === "other-preparation"
                ? "different from latest retained model entry"
                : agent.arePreparation.dispatchRelation === "not-retained"
                  ? "no retained model entry to correlate"
                  : "model-entry correlation not reported"}`;
          const checkpoint = agent.arePreparation?.objectiveCheckpoint;
          const progress = checkpoint?.planProgress;
          const objectiveReference = !checkpoint ? "" : ` · objective checkpoint reference ${
            checkpoint.checkpointDigest.slice(0, 8)} · ${checkpoint.requirements === "not-selected"
              ? "requirements not selected" : "requirement continuity reference retained"} · ${
            progress
              ? `checkpointed plan declaration · ${progress.completedCount}/${progress.obligationCount} marked completed · ${progress.openCount} open, ${progress.activeCount} active, ${progress.deferredCount} deferred · current slice ${progress.activeSliceOrdinal}/${progress.obligationCount} (${progress.activeSliceStatus}) · ${progress.openDecisionCount} open decisions · not independently verified product completion`
              : checkpoint.planContextDigest
              ? `selected plan reference ${checkpoint.planContextDigest.slice(0, 8)} (not verified progress)`
              : "plan selection not reported"}`;
          const interpretation = agent.areInterpretation;
          const head = agent.arePlanHead;
          const latestPlan = head === undefined ? ' · latest plan-head read not reported'
            : head.status === 'unavailable' ? ' · latest plan-head read unavailable; older references are not current plan state'
              : head.status === 'not-retained' ? ' · no checkpointed plan head retained at observation'
                : ` · latest retained plan head ${head.planContextDigest.slice(0, 8)} · sources ${head.sources === 'verified-at-read' ? 'verified at read' : 'verification failed at read; counts are checkpoint-time evidence only'} · ${head.selectionRelation === 'matches-startup' ? 'matches startup selection' : 'different from startup selection; no advancement inferred'} · ${head.planProgress.completedCount}/${head.planProgress.obligationCount} declared completed · slice ${head.planProgress.activeSliceOrdinal}/${head.planProgress.obligationCount} (${head.planProgress.activeSliceStatus}) · ${head.planProgress.openDecisionCount} open decisions · not independently verified product completion`;
          const interpretedProgress = interpretation?.planProgress;
          const unadmittedReference = !interpretation ? "" : ` · latest ARE interpretation checkpoint reference ${
            interpretation.checkpointDigest.slice(0, 8)} · no admission retained for this interpretation at observation · ${
            interpretation.requirements === "not-selected" ? "requirements not selected" : "requirement continuity reference retained"}${
            interpretedProgress
              ? ` · plan declaration at interpretation checkpoint · ${interpretedProgress.completedCount}/${interpretedProgress.obligationCount} marked completed · ${interpretedProgress.openCount} open, ${interpretedProgress.activeCount} active, ${interpretedProgress.deferredCount} deferred · slice ${interpretedProgress.activeSliceOrdinal}/${interpretedProgress.obligationCount} (${interpretedProgress.activeSliceStatus}) · ${interpretedProgress.openDecisionCount} open decisions · not independently verified product completion or current source state`
              : interpretation.planContextDigest ? ` · selected plan reference ${interpretation.planContextDigest.slice(0, 8)} (not verified progress)` : ""} · not a rejection verdict or model execution`;
          return `Agent ${agent.threadRef.slice(-8)}${latestPlan} · ${preparation}${correlation}${objectiveReference}${unadmittedReference} · ${nativeTurn} · ${retained} · ${dshSemanticLabel(agent.semanticEvaluation)} · ${learningFeedbackLabel(agent.learningFeedback)} · ${learningEvolutionProjectionLabel(agent.learningFeedback?.evolution_projection)}`;
        });
        if (dshActivity.omittedAgentCount > 0) lines.push(`${dshActivity.omittedAgentCount} more active Agents not shown`);
        setText("dsh-agent-state-list", lines.join("\n") || "No active Host-owned Agents observed.");
      }
    }
    setText("adapter-host-method-policy", hostMethodPolicy.status === "pinned-catalog"
      ? `${hostMethodPolicy.admittedRequestCount} of ${hostMethodPolicy.knownRequestCount} known requests admitted`
      : hostMethodPolicy.status === "not-applicable" ? "Not applicable to this backend" : "Not reported");
    setText("adapter-host-method-policy-detail", hostMethodPolicy.status === "pinned-catalog"
      ? `Gateway policy is pinned to ${hostMethodPolicy.codexVersion}. Other known requests are deliberately ungoverned; this count is not desktop compatibility, host-effect coverage, or control of this task.`
      : "This source does not report a Codex host method policy; no desktop compatibility or task-control claim is made.");
    setText("adapter-managed-turn-ingress-state", modelEntryBoundary === "guarded-text-only-candidate"
      ? modelWireGuardStatus === "parent-heartbeat-observed" ? "guarded text-only (candidate)"
        : "guarded text-only (unverified)" : managedIngressStatus);
    setText("adapter-model-wire-guard-state", modelWireGuardStatus);
    setText("adapter-model-wire-guard-detail", modelWireGuardStatus === "parent-heartbeat-observed"
      ? "The gateway received a fresh heartbeat from its managed parent while the guard listener was open. This is not a provider probe or proof of complete host-effect coverage."
      : modelWireGuardStatus === "not-observed"
        ? "The managed guard was declared, but no fresh parent heartbeat reached this gateway. Treat the guarded boundary as unverified."
        : modelWireGuardStatus === "not-declared"
          ? "This gateway did not declare a managed model-wire guard."
          : "This gateway version does not report a managed guard heartbeat.");
    setText("adapter-guarded-plan-input-state", guardedPlanInputStatus === "launch-declared-candidate"
      ? modelWireGuardStatus === "parent-heartbeat-observed" ? "configured at launch (candidate)"
        : "configured at launch (guard unverified)"
      : guardedPlanInputStatus === "not-declared" ? "not declared" : "not reported");
    setText("adapter-guarded-plan-input-detail", guardedPlanInputStatus === "launch-declared-candidate"
      ? modelWireGuardStatus === "parent-heartbeat-observed"
        ? "The managed launcher configured this hosted client for Plan questions. No question is claimed pending; this does not control the current desktop task."
        : "Plan questions were declared at launch, but guard liveness is unverified. Do not assume a question can be delivered."
      : guardedPlanInputStatus === "not-declared"
        ? "This Companion launch did not declare guarded Plan questions. Guarded text-only mode does not imply them."
        : "This Companion version does not report the managed Plan-question setting.");
    setText("adapter-hosted-input-attestation-state", hostedInputAttestationStatus);
    setText("adapter-hosted-effect-tool-state", hostedEffectToolStatus);
    setText("adapter-hosted-effect-tool-detail", hostedEffectToolStatus === "candidate-enabled"
      ? "The gateway opted into the candidate ARE command broker. This does not prove browser approval, a live effect, or control of this desktop task."
      : hostedEffectToolStatus === "disabled"
        ? "The gateway does not admit the candidate hosted command tool."
        : "This gateway version does not report the hosted command setting.");
    setText("adapter-windows-backend-sandbox-state", windowsBackendSandboxStatus);
    setText("adapter-windows-backend-sandbox-detail", windowsBackendSandboxStatus === "passed-all-active-backends"
      ? "Every currently attached backend passed a model-free sandbox probe in its own process. Windows hosted commands remain disabled until the host can bound buffered output; this does not establish control of this desktop task."
      : windowsBackendSandboxStatus === "failed"
        ? "At least one active backend failed its sandbox probe; hosted commands remain denied."
        : windowsBackendSandboxStatus === "pending-or-mixed"
          ? "An active backend is still being checked or active backends disagree; hosted commands remain denied."
          : "No same-backend proof is available; hosted commands remain denied on Windows.");
    setText("adapter-mcp-relay-preflight-state", mcpRelayPreflightStatus);
    setText("adapter-mcp-relay-preflight-detail", mcpRelayPreflightStatus === "required"
      ? "The gateway requires a fresh, one-use backend tool listing before each owned turn. This is not proof that every hook or host effect is covered."
      : mcpRelayPreflightStatus === "not-required"
        ? "This gateway does not require a relay listing before turns."
        : "This gateway version does not report the preflight requirement.");
    setText("adapter-managed-turn-ingress-detail", managedIngressStatus === "paused"
      ? managedIngressSource === "gateway-in-process"
        ? "Gateway blocks model-entry methods before backend dispatch. Relay preflight does not cover later stdin writes or every host tool path; this is not desktop-task control."
        : "Companion launch environment declares Windows hosted sends paused; gateway enforcement is not observed from this version."
      : managedIngressStatus === "not-paused"
        ? modelEntryBoundary === "guarded-text-only-candidate"
          ? "Managed launch declares a guarded text-only candidate; the gateway reports no model-entry pause. The separate guard heartbeat reports only parent/listener liveness, not complete host-effect coverage or control of this desktop task."
          : "No model-entry pause is configured at this gateway. This does not establish a verified effect boundary or permission to control this task."
        : "Gateway model-entry posture is unavailable; backend capability is a separate claim.");
    setText("adapter-host-control-state", snapshot.hostTaskControlStatus);
    setText("adapter-session-fault-state", snapshot.sessionFaultStatus);
    const quarantineStatus = snapshot.sessionQuarantineStatus ?? "unknown";
    setText("adapter-session-quarantine-state", quarantineStatus);
    setText("adapter-turn-start", snapshot.backendCapabilities.turnStart);
    setText("adapter-interrupt", snapshot.backendCapabilities.turnInterrupt);
    setText("adapter-steering", snapshot.backendCapabilities.turnSteer);
    setText("adapter-resume", snapshot.backendCapabilities.threadResume);
    setText("adapter-compaction", snapshot.backendCapabilities.threadCompact);
    setText("adapter-history", snapshot.backendCapabilities.historyPersistence);
    setText("adapter-effects", snapshot.backendCapabilities.effectRequests);
    setText("adapter-receipt-posture", retainedReceipts.status === "unknown" ? "Unknown from this gateway version"
      : retainedReceipts.status === "observed" ? "Retained receipts observed" : "No retained receipts observed");
    setText("adapter-receipt-turn-start", retainedReceipts.turnStartAccepted ?? "—");
    setText("adapter-receipt-history", retainedReceipts.turnHistoryVerified ?? "—");
    setText("adapter-receipt-steer", retainedReceipts.steerAccepted ?? "—");
    setText("adapter-receipt-compaction-turn", retainedReceipts.compactionTurnAccepted ?? "—");
    setText("adapter-receipt-compaction", retainedReceipts.compactionItemCompleted ?? "—");
    setText("adapter-receipt-compaction-history", retainedReceipts.compactionHistoryVerified ?? "—");
    setText("adapter-observed-at", new Date(lastAdapterObservationAt).toLocaleTimeString());
    const livePath = snapshot.selectedPathStatus === "ready" && snapshot.clientLinkStatus === "connected"
      && snapshot.gatewayStatus === "running" && snapshot.backendStatus === "ready";
    const stoppedSessionObserved = snapshot.sessionFaultStatus === "observed" || quarantineStatus === "observed";
    setSidebarAdapterPosture(stoppedSessionObserved ? "stopped" : livePath ? "ready" : "observed",
      stoppedSessionObserved ? "Gateway stop observed" : livePath ? "Adapter path ready" : "Adapter observed");
    const adapterClaim = stoppedSessionObserved ? "Gateway stop observed"
      : livePath && managedIngressStatus === "paused" ? "Backend connected; turns paused"
        : livePath && modelEntryBoundary === "guarded-text-only-candidate"
          ? modelWireGuardStatus === "parent-heartbeat-observed"
            ? "Guarded text-only candidate" : "Backend connected; guard unverified"
        : livePath ? "Backend path ready" : "Path observed";
    setText("overview-adapter-title", adapterClaim);
    setOverviewAdapterClaim(adapterClaim);
    const adapterSummary = stoppedSessionObserved
      ? "Gateway fault or quarantine observed. This chat is not established as ARE-managed."
      : livePath && managedIngressStatus === "paused"
        ? "Backend connected; model-entry turns are paused. This chat is not established as ARE-managed."
        : livePath && modelEntryBoundary === "guarded-text-only-candidate"
          ? modelWireGuardStatus === "parent-heartbeat-observed"
            ? "Guarded text-only launch observed; host-effect coverage remains unverified. This chat is not established as ARE-managed."
            : "Backend connected; guard liveness is unverified. This chat is not established as ARE-managed."
          : livePath
            ? "One same-session backend path is ready. This chat is not established as ARE-managed."
            : "Gateway observed; no ready same-session backend path. This chat is not established as ARE-managed.";
    setText("overview-adapter-detail", adapterSummary);
    setText("overview-adapter-technical", `${snapshot.selectedBackendAdapterId} · client ${snapshot.clientLinkStatus} · gateway ${snapshot.gatewayStatus} · backend ${snapshot.backendStatus}; same-session path ${snapshot.selectedPathStatus}. Observation transport: ${observationTransport === "loopback-tcp-development" ? "local loopback TCP (development-only, read-only)" : observationTransport === "local-ipc" ? "local IPC (read-only)" : "not reported"}. Model-entry ingress: ${managedIngressStatus} (${managedIngressSource}); boundary ${modelEntryBoundary}${modelEntryBoundary === "guarded-text-only-candidate" ? ` (launch-declared); guard heartbeat ${modelWireGuardStatus}` : ""}; Plan questions ${guardedPlanInputStatus} (launch declaration only). Durable fault: ${snapshot.sessionFaultStatus}; history-audit quarantine: ${quarantineStatus}. Desktop task control: ${snapshot.hostTaskControlStatus}. This chat is not established as ARE-managed.`);
    document.getElementById("adapter-empty").hidden = true;
    document.getElementById("adapter-live").hidden = false;
    if (!threadObservationStale && lastThreadSnapshot && lastThreadObservationAt !== null
      && Date.now() - lastThreadObservationAt <= THREAD_OBSERVATION_MAX_AGE_MS
      && lastThreadSnapshot.runtimeEpochId !== lastAdapterRuntimeEpochId) {
      showLastSeenThreads("Source changed");
      setText("thread-observation-source", "Source: gateway process changed since the thread read · refresh Threads");
    } else updateThreadAdapterCorrelation();
    if (decisionObservationCurrent && lastDecisionRuntimeEpochId !== null
      && lastDecisionRuntimeEpochId !== lastAdapterRuntimeEpochId) {
      showDecisionSourceChanged("The selected gateway process changed since these decisions were read. Refresh Decisions to inspect the current process.");
    }
  } catch (error) {
    adapterObservationCurrent = false;
    updateThreadAdapterCorrelation();
    const reason = String(error);
    const posture = reason.includes("adapter.not-configured") ? "Not configured"
      : reason.includes("incompatible") ? "Incompatible"
      : reason.includes("stale") ? "Stale" : "Unavailable";
    paintDshOwnerReadSummaries(null, posture);
    paintProviderHandoff(null, posture);
    paintProviderLifetime(null, posture);
    paintManagedCompanion(null, posture);
    setText("adapter-observation-status", posture);
    setSidebarAdapterPosture(posture.toLowerCase().replaceAll(" ", "-"), `Adapter ${posture.toLowerCase()}`);
    setSourceDiagnostic("adapter", posture, lastAdapterObservationAt, error);
    setText("overview-adapter-title", posture === "Not configured" ? "Not configured" : "Observation unavailable");
    setText("overview-adapter-detail", posture === "Not configured"
      ? "No local adapter observation is configured. Product health is a separate diagnostic."
      : "No current adapter state can be claimed. Open Adapters for the source-specific status.");
    setText("overview-adapter-technical", posture === "Not configured"
      ? "No local adapter observation is configured."
      : "The previous technical path reading is no longer current. Open Adapters for the source-specific status.");
    setText("adapter-observation-source", "Source: selected ARE gateway · no current observation");
    setText("adapter-empty-detail", lastAdapterObservationAt === null
      ? "The development observation path is not currently available. Product health does not establish a live adapter connection."
      : `The previous reading at ${new Date(lastAdapterObservationAt).toLocaleTimeString()} is no longer current. No live state is claimed.`);
    document.getElementById("adapter-live").hidden = true;
    document.getElementById("adapter-empty").hidden = false;
  } finally {
    adapterReadPending = false;
  }
}

let threadReadPending = false;
let queuedThreadFreshStart = false;
let lastThreadObservationAt = null;
let lastThreadSnapshot = null;
let hostedRejoinRows = null;
let threadObservationStale = false;
let threadPageOffset = 0;
let pendingThreadFocus = null;
let selectedThreadDetail = null;
let renderedThreadDetails = [];
const THREAD_OBSERVATION_MAX_AGE_MS = 10_000;
const THREAD_PHASES = new Set(["dispatch-pending", "turn-active", "turn-completed", "recovery-unverified", "recovery-terminal", "retained-state"]);
const THREAD_COMPLETION_LABELS = Object.freeze({
  completed: "Turn completed", failed: "Turn failed", interrupted: "Turn interrupted",
  cancelled: "Turn cancelled", unknown: "Turn outcome unknown",
});

function threadPhaseLabel(thread) {
  if (thread.phase === 'retained-state') return 'Retained ARE state · no model admission observed';
  if (thread.phase === "dispatch-pending") return "Dispatch pending";
  if (thread.phase === "turn-active") return "Turn active";
  if (thread.phase === "recovery-unverified") return "Recovery unverified";
  if (thread.phase === "recovery-terminal") return "Recovered host terminal";
  if (thread.phase === "turn-completed") return Object.hasOwn(THREAD_COMPLETION_LABELS, thread.lastCompletionStatus)
    ? THREAD_COMPLETION_LABELS[thread.lastCompletionStatus] : "Turn outcome unavailable";
  return "Phase unavailable";
}

function updateThreadDetailVisibility() {
  for (const entry of renderedThreadDetails) {
    const expanded = selectedThreadDetail?.runtimeEpochId === entry.runtimeEpochId
      && selectedThreadDetail?.threadRef === entry.threadRef;
    for (const node of entry.detailNodes) node.hidden = !expanded;
    entry.button.textContent = expanded ? "Close state and evidence ↑" : "Inspect state and evidence ↓";
    entry.button.setAttribute?.("aria-expanded", String(expanded));
    entry.button.setAttribute?.("aria-label", `${expanded ? "Close" : "Inspect"} state and evidence for backend thread ${entry.threadRef.slice(-8)}`);
  }
}

function compatibleObjectiveContinuity(value) {
  if (value === null || value === undefined) return true;
  const keys = ['schema_version', 'source', 'binding_ref', 'status', 'state_digest',
    'active_count', 'suspended_count', 'requirement_continuity_digest', 'authority_effect', 'observation_digest'];
  const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  if (typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length
    || !keys.every(key => Object.hasOwn(value, key)) || value.schema_version !== 'are.objective-continuity-observation/v1'
    || value.source !== 'objective-owner' || value.authority_effect !== 'none'
    || !hash(value.binding_ref) || !hash(value.observation_digest)) return false;
  if (['disabled', 'unavailable'].includes(value.status)) return value.state_digest === null
    && value.requirement_continuity_digest === null && value.active_count === null && value.suspended_count === null;
  if (value.status === 'no-records') return value.state_digest === null && value.requirement_continuity_digest === null
    && value.active_count === 0 && value.suspended_count === 0;
  return value.status === 'observed' && hash(value.state_digest) && [0, 1].includes(value.active_count)
    && Number.isSafeInteger(value.suspended_count) && value.suspended_count >= 0 && value.suspended_count <= 16
    && (value.requirement_continuity_digest === null || hash(value.requirement_continuity_digest));
}

function compatibleObjectiveInterpretation(value, objective) {
  if (value === null || value === undefined) return true;
  const keys = ['schema_version', 'source', 'binding_ref', 'status', 'state_digest',
    'resolution_digest', 'checkpoint_digest', 'transition', 'authority_effect', 'observation_digest'];
  const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  if (typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length
    || !keys.every(key => Object.hasOwn(value, key)) || value.schema_version !== 'are.objective-interpretation-observation/v1'
    || value.source !== 'objective-owner' || value.authority_effect !== 'none'
    || !hash(value.binding_ref) || !hash(value.observation_digest)) return false;
  if (['disabled', 'unavailable', 'no-records'].includes(value.status)) return ['state_digest', 'resolution_digest',
    'checkpoint_digest', 'transition'].every(key => value[key] === null);
  return value.status === 'observed' && ['state_digest', 'resolution_digest', 'checkpoint_digest'].every(key => hash(value[key]))
    && ['new', 'continue', 'refine', 'replace', 'interrupt'].includes(value.transition)
    && objective?.status === 'observed' && value.state_digest === objective.state_digest && value.binding_ref === objective.binding_ref;
}

function compatiblePlanSources(value, planDigest) {
  if (value === null || value === undefined) return true;
  const keys = ['schema_version', 'source', 'plan_context_digest', 'status', 'source_count',
    'selection_digest', 'authority_effect', 'observation_digest'];
  const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  return typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length
    && keys.every(key => Object.hasOwn(value, key)) && value.schema_version === 'are.plan-source-observation/v1'
    && value.source === 'plan-owner' && value.authority_effect === 'none' && hash(value.plan_context_digest)
    && value.plan_context_digest === planDigest && hash(value.observation_digest)
    && Number.isSafeInteger(value.source_count) && value.source_count >= 1 && value.source_count <= 16
    && ['verified-at-read', 'unverified-at-read', 'not-reported'].includes(value.status)
    && (value.selection_digest === null || hash(value.selection_digest))
    && (value.status !== 'verified-at-read' || hash(value.selection_digest))
    && (value.status !== 'not-reported' || value.selection_digest === null);
}

function planSourcesLabel(value, stale = false) {
  if (stale) return 'Sources · last seen only; no current verification claim';
  if (!value || value.status === 'not-reported') return 'Sources · not reported; source verification unavailable at read.';
  if (value.status === 'unverified-at-read') return 'Sources · unverified at read; selected file digests cannot currently be confirmed.';
  return `Sources · verified at read · ${value.source_count} exact selected file${value.source_count === 1 ? '' : 's'}. This does not verify product completion or admit a model turn.`;
}

function compatibleRetainedThread(thread) {
  return thread.phase !== 'retained-state' || ['reasoningEpochDigest', 'checkpointDigest', 'latestFrontierDigest',
    'latestFrontierEventSequence', 'lastCompletionStatus'].every(key => thread[key] === null)
    && (thread.planContextDigest != null || ['observed', 'unavailable', 'disabled'].includes(thread.objectiveContinuity?.status));
}

function objectiveInterpretationLabel(value, stale = false) {
  if (!value) return 'Interpretation · not reported by this source';
  if (stale) return 'Interpretation · last seen only; no current checkpoint claim';
  if (value.status !== 'observed') return `Interpretation · ${value.status === 'no-records' ? 'no retained checkpoint' : value.status} · no model admission inferred`;
  return `Interpretation · ${value.transition} · checkpointed owner state. Separate from model admission, execution and product completion.`;
}

function objectiveContinuityLabel(value, stale = false) {
  if (!value) return 'Objectives · not reported by this source';
  if (stale) return 'Objectives · last seen only; no current counts';
  if (value.status === 'disabled') return 'Objectives · interpretation disabled';
  if (value.status === 'unavailable') return 'Objectives · owner state unavailable; no current counts';
  if (value.status === 'no-records') return 'Objectives · no retained interpretation for this backend thread';
  return `Objectives · ${value.active_count} active · ${value.suspended_count} suspended. Retained interpretation, not running turns or completed work.`;
}

function compatibleLearningEvolutionProjection(value) {
  const keys = ['schema_version', 'source', 'scope', 'status', 'projected_count', 'reason_codes', 'authority_effect'];
  const reasons = ['learning.feedback-evolution-source-unavailable', 'learning.feedback-evolution-source-uncheckpointed',
    'learning.feedback-evolution-sink-asynchronous', 'learning.feedback-evolution-sink-unavailable',
    'learning.feedback-evolution-observation-unavailable'];
  if (!value || typeof value !== 'object' || Array.isArray(value) || Reflect.ownKeys(value).length !== keys.length
    || !keys.every(key => Object.hasOwn(value, key)) || value.schema_version !== 'are.learning-evolution-projection/v1'
    || value.source !== 'learning-owner' || value.scope !== 'owner-feedback-transitions'
    || value.authority_effect !== 'none' || !Array.isArray(value.reason_codes)) return false;
  if (value.status === 'current') return Number.isSafeInteger(value.projected_count)
    && value.projected_count >= 0 && value.projected_count <= 1_000_000 && value.reason_codes.length === 0;
  if (value.status === 'disabled') return value.projected_count === null && value.reason_codes.length === 0;
  return value.status === 'unavailable' && value.projected_count === null && value.reason_codes.length === 1
    && reasons.includes(value.reason_codes[0]);
}

function learningEvolutionProjectionLabel(value, stale = false) {
  if (!value) return 'Candidate projection · not reported by this source';
  if (stale) return 'Candidate projection · last seen only; no current count';
  if (value.status === 'disabled') return 'Candidate projection · disabled; no inbox delivery enabled';
  if (value.status === 'unavailable') return `Candidate projection · unavailable (${value.reason_codes[0]}); learning feedback remains separate. No current projection count.`;
  return `Candidate projection · ${value.projected_count} owner-wide feedback transitions checkpointed; not cycles, per-thread totals or proof of improvement.`;
}

function compatibleLearningFeedback(value) {
  if (value === null || value === undefined) return true;
  const counts = ['pending_feedback_count', 'retained_lesson_count', 'disabled_lesson_count',
    'dispatched_application_count', 'evaluated_application_count'];
  const keys = ['schema_version', 'source', 'binding_ref', 'status', 'mode', 'durability', 'state_digest',
    'checkpoint_digest', ...counts, 'authority_effect', 'observation_digest'];
  const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  if (value === null || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).filter(key => key !== 'evolution_projection').length !== keys.length
    || !keys.every(key => Object.hasOwn(value, key)) || value.schema_version !== 'are.learning-feedback-observation/v1'
    || value.source !== 'learning-owner' || value.authority_effect !== 'none'
    || !hash(value.binding_ref) || !hash(value.observation_digest)) return false;
  if (Object.hasOwn(value, 'evolution_projection') && (!compatibleLearningEvolutionProjection(value.evolution_projection)
    || value.evolution_projection.status === 'current' && (['disabled', 'unavailable'].includes(value.status)
      || value.mode === 'off'))) return false;
  if (['disabled', 'unavailable'].includes(value.status)) return value.mode === null && value.durability === null
    && value.state_digest === null && value.checkpoint_digest === null && counts.every(key => value[key] === null);
  if (!['off', 'observe', 'apply-scoped'].includes(value.mode)
    || !counts.every(key => Number.isSafeInteger(value[key]) && value[key] >= 0 && value[key] <= 1_000_000)
    || value.disabled_lesson_count > value.retained_lesson_count
    || value.evaluated_application_count > value.dispatched_application_count) return false;
  if (value.status === 'no-records') return value.durability === null && value.state_digest === null
    && value.checkpoint_digest === null && counts.every(key => value[key] === 0);
  return value.status === 'observed' && ['process-memory', 'append-only-file-fsync'].includes(value.durability)
    && hash(value.state_digest) && hash(value.checkpoint_digest);
}

function validCodexSemanticObservation(value, threadRef = value?.thread_ref) {
  if (value === undefined || value === null) return true;
  const keys = ['schema_version', 'source', 'thread_ref', 'status', 'checkpoint_digest',
    'event_digest', 'result_digest', 'disposition', 'evaluator_calls', 'authority_effect'];
  const hash = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
  if (typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length
    || !keys.every(key => Object.hasOwn(value, key)) || value.schema_version !== 'are.codex-semantic-observation/v1'
    || value.source !== 'codex-semantic-owner' || value.authority_effect !== 'none'
    || !/^backend-thread:[0-9a-f]{64}$/.test(value.thread_ref ?? '') || value.thread_ref !== threadRef) return false;
  const noResult = value.result_digest === null && value.disposition === null && value.evaluator_calls === null;
  if (['disabled', 'not-retained', 'unavailable'].includes(value.status)) {
    return value.checkpoint_digest === null && value.event_digest === null && noResult;
  }
  if (!hash(value.checkpoint_digest) || !hash(value.event_digest)) return false;
  if (value.status === 'preparation-retained') return noResult;
  return value.status === 'result-retained' && hash(value.result_digest)
    && ['disabled', 'block', 'not-applicable', 'evaluated'].includes(value.disposition)
    && [0, 1].includes(value.evaluator_calls) && (value.disposition !== 'evaluated' || value.evaluator_calls === 1)
    && (!['disabled', 'not-applicable'].includes(value.disposition) || value.evaluator_calls === 0);
}

function codexSemanticLabel(value, stale = false) {
  if (stale) return 'Semantic checkpoints unavailable: observation is stale.';
  if (!value || !validCodexSemanticObservation(value)) return 'Semantic checkpoints unavailable from this peer.';
  if (value.status === 'preparation-retained') return 'Semantic preparation checkpoint retained; evaluation activity is not observed.';
  if (value.status === 'result-retained') return `Semantic result checkpoint retained: ${value.disposition} · ${value.evaluator_calls} evaluator calls. Not product qualification.`;
  return {disabled: 'Semantic evaluation disabled.', 'not-retained': 'No matching semantic checkpoint retained.',
    unavailable: 'Semantic checkpoint evidence unavailable.'}[value.status];
}

function learningFeedbackLabel(value, stale = false) {
  if (!value) return 'Feedback · not reported by this source';
  if (stale) return 'Feedback · last seen only; no current counts';
  if (value.status === 'disabled') return 'Feedback · learning disabled';
  if (value.status === 'unavailable') return 'Feedback · checkpoint unavailable; no current counts';
  const policy = `policy ${value.mode} · ${value.mode === 'observe'
    ? 'records only; lesson reuse paused' : value.mode === 'off' ? 'lesson reuse paused' : 'reviewed scoped reuse allowed'}`;
  if (value.status === 'no-records') return `Feedback · no owner records · ${policy}`;
  return `Feedback · ${value.pending_feedback_count} pending review · ${value.retained_lesson_count} retained lessons · ${policy}`;
}

// DSH's authenticated adapter read has a different owner, epoch and row budget
// from the Codex gateway thread page. Never aggregate or silently join them.
function paintDshOwnerReadSummaries(snapshot = null, posture = 'Not inspected') {
  const activity = snapshot?.source === 'dsh-web-host-process' ? snapshot.dshWebActivity : null;
  const current = posture === 'Observed' && adapterObservationCurrent && activity?.status === 'observed';
  paintDshSemantic(snapshot, current, snapshot?.source !== 'dsh-web-host-process' && snapshot ? 'Not reported by this source' : posture);
  const threadSource = document.getElementById('dsh-agent-source-status');
  if (threadSource) {
    if (snapshot) threadSource.hidden = snapshot.source !== 'dsh-web-host-process';
    if (!threadSource.hidden) threadSource.textContent = `DSH Host owner · ${current ? 'Observed'
      : snapshot ? 'Activity not reported' : posture}. Separate from the gateway thread source; no model activity or source verification inferred.`;
  }
  setText('evolution-dsh-feedback-status', current ? 'Observed Agents' : snapshot ? 'Not reported by this source' : posture);
  setText('evolution-dsh-feedback-source', current
    ? `Authenticated DSH Host adapter · observed ${new Date(lastAdapterObservationAt).toLocaleTimeString()} · epoch ${snapshot.runtimeEpochId}`
    : 'No current DSH owner counts. This source is separate from the gateway thread page, candidate inbox and Evolution ledger.');
  if (!current) {setText('evolution-dsh-feedback-list', 'No current DSH owner counts.'); return;}
  const lines = activity.agents.map(agent => {
    const value = agent.learningFeedback;
    const provenance = value ? ` · owner binding ${value.binding_ref} · observation ${value.observation_digest}`
      + (value.checkpoint_digest ? ` · checkpoint ${value.checkpoint_digest}` : '') : '';
    return `Agent ${agent.threadRef.slice(-8)} · ${learningFeedbackLabel(value)} · ${learningEvolutionProjectionLabel(value?.evolution_projection)}${provenance}`;
  });
  if (activity.omittedAgentCount > 0) lines.push(`${activity.omittedAgentCount} more active Agents not shown; no global feedback total.`);
  setText('evolution-dsh-feedback-list', lines.join('\n') || 'No active Host-owned Agents observed.');
}

let evolutionFeedbackRows = [];
let evolutionFeedbackExpanded = new Map();
let pendingEvolutionFeedbackFocus = null;

function openEvolutionFeedbackThread({runtimeEpochId, snapshotDigest, threadRef, consumerRef}) {
  if (threadObservationStale || threadReadPending || lastThreadObservationAt === null
    || Date.now() - lastThreadObservationAt > THREAD_OBSERVATION_MAX_AGE_MS
    || lastThreadSnapshot?.runtimeEpochId !== runtimeEpochId
    || lastThreadSnapshot?.snapshotDigest !== snapshotDigest
    || !lastThreadSnapshot.threads.some(thread => thread.threadRef === threadRef && thread.consumerRef === consumerRef)) return false;
  selectedThreadDetail = {runtimeEpochId, threadRef};
  pendingThreadFocus = {threadRef, consumerRef, runtimeEpochId};
  showPanel("threads");
  return true;
}

// Render only the already-validated shared thread page, never lesson instructions
// or an inferred join to the independent Evolution ledger/candidate inbox.
function paintEvolutionFeedback(posture = "Observed") {
  const parent = document.getElementById("evolution-feedback-list");
  if (!parent || typeof parent.replaceChildren !== "function") return;
  const parking = document.getElementById("evolution-feedback-summary");
  if (evolutionFeedbackRows.length) {
    evolutionFeedbackExpanded = new Map(evolutionFeedbackRows.map(entry => [entry.key, entry.row.open === true]));
    const focused = evolutionFeedbackRows.find(entry => entry.button === document.activeElement
      || entry.summary === document.activeElement);
    if (focused) {
      pendingEvolutionFeedbackFocus = {key: focused.key, button: focused.button === document.activeElement};
      parking?.focus({preventScroll: true});
    }
  }
  parent.replaceChildren();
  evolutionFeedbackRows = [];
  const snapshot = lastThreadSnapshot;
  const current = posture === "Observed" && !threadObservationStale && snapshot
    && lastThreadObservationAt !== null && Date.now() - lastThreadObservationAt <= THREAD_OBSERVATION_MAX_AGE_MS;
  setText("evolution-feedback-status", current ? snapshot.threadCount ? "Observed page" : "No backend threads" : posture);
  setText("evolution-feedback-source", current
    ? `Authenticated gateway thread page · observed ${new Date(lastThreadObservationAt).toLocaleTimeString()}`
    : "No current owner feedback counts; thread, candidate inbox and cycle sources are independent.");
  setText("evolution-feedback-page", !current ? "No current page. Refresh to read the owner; older counts are not a fallback."
    : snapshot.threadCount === 0 ? "The authenticated page contains no backend threads. This is not a claim about all desktop chats."
      : `Threads ${snapshot.pageOffset + 1}–${snapshot.pageOffset + snapshot.threads.length} of ${snapshot.threadCount}. Feedback applies only to this page, not a global total. Browse Threads for other pages.`);
  if (!current) return;
  for (const thread of snapshot.threads) {
    const key = JSON.stringify([snapshot.runtimeEpochId, thread.consumerRef, thread.threadRef]);
    const row = document.createElement("details");
    row.className = "evolution-cycle";
    row.open = evolutionFeedbackExpanded.get(key) === true;
    const summary = document.createElement("summary");
    const title = document.createElement("strong");
    title.textContent = `Backend thread ${thread.threadRef.slice(-8)}`;
    const status = document.createElement("span");
    status.textContent = learningFeedbackLabel(thread.learningFeedback);
    summary.append(title, status);
    const evidence = document.createElement("p");
    const feedback = thread.learningFeedback;
    evidence.textContent = feedback && ["observed", "no-records"].includes(feedback.status)
      ? `${feedback.disabled_lesson_count} disabled lessons · ${feedback.dispatched_application_count} dispatched applications · ${feedback.evaluated_application_count} evaluated applications. ${feedback.status === "no-records" ? "No checkpointed owner records." : `Checkpointed ${feedback.durability} evidence.`} Evaluation is not proof of improvement; policy ${feedback.mode} is not cycle admission.`
      : "No current learning counts are available for this thread. Not reported is not disabled; checkpoint unavailable is not empty.";
    evidence.textContent += ` ${learningEvolutionProjectionLabel(feedback?.evolution_projection)}`;
    const provenance = document.createElement("p");
    provenance.className = "evolution-feedback-provenance";
    provenance.textContent = `Gateway epoch ${snapshot.runtimeEpochId} · page snapshot ${snapshot.snapshotDigest} · ${thread.consumerRef} · ${thread.threadRef}`
      + (feedback ? ` · owner binding ${feedback.binding_ref} · owner observation ${feedback.observation_digest}`
        + (feedback.state_digest ? ` · state ${feedback.state_digest} · checkpoint ${feedback.checkpoint_digest}` : "") : " · owner summary not reported");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "text-link";
    button.textContent = "Inspect this thread's state and evidence ↗";
    button.setAttribute("aria-label", `Inspect state and evidence for backend thread ${thread.threadRef.slice(-8)}`);
    const binding = {runtimeEpochId: snapshot.runtimeEpochId, snapshotDigest: snapshot.snapshotDigest,
      threadRef: thread.threadRef, consumerRef: thread.consumerRef};
    button.onclick = () => openEvolutionFeedbackThread(binding);
    row.append(summary, evidence, provenance, button);
    parent.append(row);
    evolutionFeedbackRows.push({key, row, summary, button});
  }
  if (pendingEvolutionFeedbackFocus) {
    const replacement = evolutionFeedbackRows.find(entry => entry.key === pendingEvolutionFeedbackFocus.key);
    if (document.activeElement === parking && replacement) {
      (pendingEvolutionFeedbackFocus.button ? replacement.button : replacement.summary)?.focus({preventScroll: true});
    }
    pendingEvolutionFeedbackFocus = null;
  }
}

function paintThreadRows(threads, observedAt, stale = false) {
  const parent = document.getElementById("thread-list");
  if (!parent) return;
  const focusedDetail = renderedThreadDetails.find(entry => entry.button === document.activeElement);
  parent.replaceChildren();
  renderedThreadDetails = [];
  const decisionLinks = [];
  for (const [index, thread] of threads.entries()) {
    const card = document.createElement("article");
    card.className = "thread-card";
    card.classList.toggle("stale", stale);
    const name = document.createElement("h2");
    name.id = `thread-card-title-${index}`;
    name.textContent = `Backend thread ${thread.threadRef.slice(-8)}`;
    card.setAttribute?.("aria-labelledby", name.id);
    const phase = document.createElement("span");
    const observedPhase = threadPhaseLabel(thread);
    phase.textContent = stale ? `Last seen · phase was ${observedPhase.toLowerCase()}` : observedPhase;
    const observed = document.createElement("p");
    observed.textContent = `${stale ? "Last observed" : "Observed"} at ${new Date(observedAt).toLocaleTimeString()}`;
    const frontier = document.createElement("p");
    frontier.textContent = thread.latestFrontierDigest
      ? `Verified completion frontier${["recovery-unverified", "recovery-terminal"].includes(thread.phase) ? " (earlier turn)" : ""} · ${thread.lastCompletionStatus ?? "unknown"}`
      : "No completed frontier observed yet";
    const plan = document.createElement("p");
    plan.className = "thread-plan-progress";
    const activeSlice = Number.isSafeInteger(thread.planActiveSliceOrdinal) && thread.planActiveSliceOrdinal > 0
      && ["open", "active", "deferred"].includes(thread.planActiveSliceStatus)
      ? ` · current slice ${thread.planActiveSliceOrdinal}/${thread.planObligationCount} (${thread.planActiveSliceStatus})`
      : "";
    plan.textContent = thread.planContextDigest
      ? `${stale ? "Last seen · " : ""}Retained plan declaration · ${thread.planCompletedCount}/${thread.planObligationCount} obligations complete${activeSlice} · ${thread.planOpenDecisionCount} open decision${thread.planOpenDecisionCount === 1 ? "" : "s"}`
      : "No bounded plan context recorded for this backend thread";
    const host = document.createElement("p");
    host.className = "thread-host-receipts";
    const markedHostCount = Number.isSafeInteger(thread.markedHostTurnCount) && thread.markedHostTurnCount >= 0
      ? thread.markedHostTurnCount : null;
    const acceptedCompactionCount = Number.isSafeInteger(thread.acceptedCompactionTurnCount)
      && thread.acceptedCompactionTurnCount >= 0 ? thread.acceptedCompactionTurnCount : null;
    const recoveredCompactionCount = Number.isSafeInteger(thread.recoveredCompactionCount)
      && thread.recoveredCompactionCount >= 0 ? thread.recoveredCompactionCount : null;
    host.textContent = Number.isSafeInteger(thread.acceptedTurnStartCount) && Number.isSafeInteger(thread.verifiedHostTurnCount)
      && Number.isSafeInteger(thread.acceptedSteerCount) && Number.isSafeInteger(thread.completedCompactionItemCount)
      ? `Host protocol receipts · ${thread.acceptedTurnStartCount} accepted turn start · ${thread.verifiedHostTurnCount} accepted-turn history verification${markedHostCount === null ? "" : ` · ${markedHostCount} marked host-turn observation${markedHostCount === 1 ? "" : "s"}`} · ${thread.acceptedSteerCount} accepted steer${acceptedCompactionCount === null ? "" : ` · ${acceptedCompactionCount} accepted compaction turn${acceptedCompactionCount === 1 ? "" : "s"}`} · ${thread.completedCompactionItemCount} native completed compaction item${thread.completedCompactionItemCount === 1 ? "" : "s"}${recoveredCompactionCount === null ? "" : ` · ${recoveredCompactionCount} recovered completed compaction${recoveredCompactionCount === 1 ? "" : "s"} from host history`}. Acceptance alone does not prove a completed compaction or restored ARE control.`
      : "Complete host protocol receipt summary not available from this gateway version";
    const hostedEffect = document.createElement("p");
    const unknownHostedEffectCount = thread.unknownHostedEffectDispatchCount;
    if (Number.isSafeInteger(unknownHostedEffectCount) && unknownHostedEffectCount > 0) {
      hostedEffect.textContent = `${stale ? "Last seen · " : ""}${unknownHostedEffectCount} hosted-effect dispatch${unknownHostedEffectCount === 1 ? " has" : "es have"} an unresolved gateway outcome for this backend thread. Host execution is unknown; this is not permission to retry.`;
    }
    const relay = document.createElement("p");
    relay.className = "thread-relay-check";
    if (thread.mcpHookRelayCheck) {
      relay.textContent = `Last MCP relay catalog check · ${thread.mcpHookRelayCheck.status} at ${new Date(thread.mcpHookRelayCheck.checkedAtUnixMs).toLocaleTimeString()}. Snapshot only; this does not prove continuing tool availability or effect coverage.`;
    }
    const confirmedRecovery = document.createElement("p");
    confirmedRecovery.className = 'thread-confirmed-recovery';
    const recoveredDispatchCount = thread.recoveredDispatchCount;
    if (Number.isSafeInteger(recoveredDispatchCount) && recoveredDispatchCount > 0) {
      confirmedRecovery.textContent = `${recoveredDispatchCount} gateway dispatch recover${recoveredDispatchCount === 1 ? "y was" : "ies were"} durably confirmed for this backend thread after exact host-marker and ARE-state checks. This is not a new completion frontier or desktop-task activation.`;
    }
    const recovery = document.createElement("p");
    recovery.className = 'thread-recovery-warning';
    if (thread.phase === "recovery-unverified") {
      recovery.textContent = thread.recoveryHostStatus
        ? `Exact host history for this turn: ${thread.recoveryHostStatus}. ARE semantic completion is unverified; new turns remain paused.`
        : "Exact host history for this recovered turn is not verified; new turns remain paused.";
    } else if (thread.phase === "recovery-terminal") {
      recovery.textContent = `${markedHostCount > 0 && thread.verifiedHostTurnCount === 0
        ? "A matching marker was observed in returned host history"
        : "Exact host history for this turn"}: ${thread.recoveryHostStatus ?? "unavailable"}. `
        + (thread.recoveryHostStatus === "completed"
          ? "The host completed this turn, but ARE did not observe its completion notification. No semantic completion, Evolution signal, completion frontier, or automatic successor was inferred. A new request is evaluated separately."
          : "ARE checkpointed the terminal recovery without a completion frontier or automatic retry. A new request is evaluated separately.");
    }
    const details = document.createElement("details");
    details.className = "thread-evidence-details";
    const summary = document.createElement("summary");
    summary.textContent = "Protocol receipts and evidence";
    const identifiers = document.createElement("code");
    identifiers.textContent = (thread.phase === 'retained-state' ? 'No model reasoning epoch or admission checkpoint'
      : `Reasoning epoch ${thread.reasoningEpochDigest}\nCheckpoint ${thread.checkpointDigest}`)
      + `${thread.latestFrontierDigest ? `\nFrontier ${thread.latestFrontierDigest}` : ""}${thread.planContextDigest ? `\nPlan context ${thread.planContextDigest}\nPlan event ${thread.planContextEventSequence}` : ""}${thread.latestHostObservationDigest ? `\nLatest host receipt ${thread.latestHostObservationDigest}` : ""}${thread.recoveryHostObservationDigest ? `\nMatched recovered-turn host receipt ${thread.recoveryHostObservationDigest}` : ""}`;
    if (thread.planSources && !stale) {
      identifiers.textContent += `\nPlan source observation ${thread.planSources.observation_digest}`
        + (thread.planSources.selection_digest ? `\nPinned plan selection ${thread.planSources.selection_digest}` : '');
    }
    details.append(summary, host);
    if (thread.planContextDigest) {
      const limit = document.createElement('p');
      limit.className = 'thread-plan-limit';
      limit.textContent = 'Declared retained plan status, not independently verified product completion.';
      details.append(limit);
      const sources = document.createElement('p');
      sources.className = 'thread-plan-sources';
      sources.textContent = planSourcesLabel(thread.planSources, stale);
      details.append(sources);
    }
    if (relay.textContent) details.append(relay);
    details.append(identifiers);
    const objectiveLine = document.createElement('p');
    objectiveLine.className = 'thread-objective-continuity';
    objectiveLine.textContent = objectiveContinuityLabel(thread.objectiveContinuity, stale);
    if (thread.objectiveContinuity?.status === 'observed' && !stale) {
      const objective = thread.objectiveContinuity;
      identifiers.textContent += `\nObjective state ${objective.state_digest}\nObjective observation ${objective.observation_digest}${objective.requirement_continuity_digest ? `\nRequirement continuity ${objective.requirement_continuity_digest}` : ''}`;
    }
    card.append(name, phase, observed, frontier, plan, objectiveLine);
    const interpretationLine = document.createElement('p');
    interpretationLine.className = 'thread-objective-interpretation';
    interpretationLine.textContent = objectiveInterpretationLabel(thread.objectiveInterpretation, stale);
    if (thread.objectiveInterpretation?.status === 'observed' && !stale) {
      const value = thread.objectiveInterpretation;
      identifiers.textContent += `\nInterpretation checkpoint ${value.checkpoint_digest}\nInterpretation resolution ${value.resolution_digest}\nInterpretation observation ${value.observation_digest}`;
    }
    card.append(interpretationLine);
    const semanticLine = document.createElement('p');
    semanticLine.className = 'thread-semantic-evaluation';
    semanticLine.textContent = codexSemanticLabel(validCodexSemanticObservation(thread.semanticEvaluation, thread.threadRef)
      ? thread.semanticEvaluation : null, stale);
    card.append(semanticLine);
    if (thread.semanticEvaluation?.checkpoint_digest && !stale
      && validCodexSemanticObservation(thread.semanticEvaluation, thread.threadRef)) {
      const value = thread.semanticEvaluation;
      identifiers.textContent += `\nSemantic checkpoint ${value.checkpoint_digest}\nSemantic event ${value.event_digest}`
        + (value.result_digest ? `\nSemantic result ${value.result_digest}` : '');
    }
    const feedbackLine = document.createElement('p');
    feedbackLine.className = 'adapter-claim-limit';
    feedbackLine.textContent = learningFeedbackLabel(thread.learningFeedback, stale);
    const projectionLine = document.createElement('p');
    projectionLine.className = 'adapter-claim-limit';
    projectionLine.textContent = learningEvolutionProjectionLabel(thread.learningFeedback?.evolution_projection, stale);
    details.append(projectionLine);
    if (thread.learningFeedback?.status === 'observed' && !stale) {
      const feedbackEvidence = document.createElement('p');
      const feedback = thread.learningFeedback;
      feedbackEvidence.textContent = `${feedback.disabled_lesson_count} disabled lessons · ${feedback.dispatched_application_count} dispatched applications · ${feedback.evaluated_application_count} evaluated applications. Checkpointed ${feedback.durability} evidence, not improvement or Evolution cycle admission.`;
      details.append(feedbackEvidence);
    }
    const rejoin = !stale ? hostedRejoinRows?.get(thread.threadRef) : null;
    if (rejoin) {
      const rejoinLine = document.createElement("p");
      rejoinLine.className = "adapter-claim-limit";
      const labels = {"hosted-owned": "Owned in this hosted client", rejoined: "Rejoined in this hosted client",
        "rejoin-ready": "Rejoin preflight ready · explicit Rejoin still required",
        blocked: "Rejoin blocked", unverified: "Rejoin unverified"};
      rejoinLine.textContent = `Hosted client · ${labels[rejoin.status]}${rejoin.reasonCode ? ` (${rejoin.reasonCode})` : ""}. This is read-only status, not Send authority.`;
      card.append(rejoinLine);
      if (rejoin.pendingSteerCheckpoint) {
        const steerLine = document.createElement("p");
        steerLine.className = "adapter-claim-limit";
        steerLine.textContent = "Hosted steer checkpoint retained · exact guidance outcome still needs confirmation in the hosted client. No guidance is resent from this view.";
        card.append(steerLine);
      }
    }
    if (hostedEffect.textContent) card.append(hostedEffect);
    if (confirmedRecovery.textContent) card.append(confirmedRecovery);
    if (["recovery-unverified", "recovery-terminal"].includes(thread.phase)) card.append(recovery);
    card.append(details);
    const detailButton = document.createElement("button");
    detailButton.type = "button";
    detailButton.className = "thread-detail-toggle";
    const runtimeEpochId = lastThreadSnapshot?.runtimeEpochId ?? null;
    detailButton.onclick = () => {
      selectedThreadDetail = selectedThreadDetail?.runtimeEpochId === runtimeEpochId
        && selectedThreadDetail?.threadRef === thread.threadRef
        ? null : {runtimeEpochId, threadRef: thread.threadRef};
      updateThreadDetailVisibility();
    };
    card.append(detailButton);
    renderedThreadDetails.push({button: detailButton, runtimeEpochId,
      threadRef: thread.threadRef, detailNodes: [frontier, details, ...(!thread.planContextDigest ? [plan] : [])]});
    if (!stale && /^backend-thread:[0-9a-f]{64}$/.test(thread.threadRef ?? "")
      && /^gateway-consumer:[0-9a-f]{64}$/.test(thread.consumerRef ?? "")
      && typeof lastThreadSnapshot?.runtimeEpochId === "string") {
      const decisions = document.createElement("button");
      decisions.type = "button";
      decisions.className = "text-link";
      decisions.textContent = "View decisions for this backend thread ↗";
      decisions.setAttribute("aria-label", `View decisions for backend thread ${thread.threadRef.slice(-8)}`);
      decisions.addEventListener("click", () => openDecisionsForThread(thread));
      card.append(decisions);
      decisionLinks.push({button: decisions, threadRef: thread.threadRef, consumerRef: thread.consumerRef});
    }
    details.append(feedbackLine);
    parent.append(card);
  }
  updateThreadDetailVisibility();
  if (focusedDetail) {
    const replacement = renderedThreadDetails.find(entry => entry.runtimeEpochId === focusedDetail.runtimeEpochId
      && entry.threadRef === focusedDetail.threadRef)?.button;
    replacement?.focus({preventScroll: true});
    replacement?.scrollIntoView?.({block: "nearest"});
  }
  if (pendingThreadFocus) {
    const sameEpoch = pendingThreadFocus.runtimeEpochId === undefined
      || pendingThreadFocus.runtimeEpochId === lastThreadSnapshot?.runtimeEpochId;
    const link = sameEpoch ? decisionLinks.find(item => item.threadRef === pendingThreadFocus.threadRef
      && item.consumerRef === pendingThreadFocus.consumerRef)?.button : null;
    if (link) {
      link.focus({preventScroll: true});
      link.scrollIntoView?.({block: "nearest"});
      pendingThreadFocus = null;
    }
    if (!sameEpoch) pendingThreadFocus = null;
  }
}

function updateThreadRecoveryDisclosure({current = false, attention = false, partial = false, recovered = 0} = {}) {
  const details = document.getElementById("thread-recovery-details");
  setText("thread-recovery-summary", !current
    ? "Gateway continuity · no current reading"
    : attention
      ? "Gateway continuity needs attention · details shown"
      : partial
        ? "Gateway continuity partly unreported · review details"
        : recovered > 0
          ? `${recovered} confirmed gateway recover${recovered === 1 ? "y" : "ies"} · no unresolved outcomes reported`
          : "Gateway continuity · no unresolved outcomes reported");
  if (!details) return;
  if (attention) details.open = true;
  else if (details.dataset?.autoExpanded === "true") details.open = false;
  if (details.dataset) details.dataset.autoExpanded = attention ? "true" : "false";
}

function showLastSeenThreads(posture, readError = null) {
  threadObservationStale = true;
  paintEvolutionFeedback(posture);
  hostedRejoinRows = null;
  setText("thread-rejoin-status", "Hosted-client Rejoin observation is not current. No Rejoin eligibility is claimed.");
  setText("thread-observation-status", posture);
  setSourceDiagnostic("thread", posture, lastThreadObservationAt, readError);
  setText("thread-observation-source", "Source: gateway backend threads · last observation only");
  setText("thread-continuity-status", "Steer continuity is not currently observed.");
  setText("thread-dispatch-status", "Gateway dispatch recovery is not currently observed.");
  setText("thread-hosted-effect-status", "Hosted-effect dispatch outcomes are not currently observed.");
  setText("thread-creation-status", "Thread-creation outcomes are not currently observed.");
  updateThreadRecoveryDisclosure();
  for (const id of ["thread-page-prev", "thread-page-next"]) {
    const button = document.getElementById(id);
    if (button) button.disabled = true;
  }
  if (!lastThreadSnapshot || lastThreadSnapshot.threadCount === 0) {
    if (lastThreadObservationAt !== null) setText("thread-empty-detail",
      `The last read at ${new Date(lastThreadObservationAt).toLocaleTimeString()} had no backend-thread rows. That observation is no longer current; present state is unknown.`);
    document.getElementById("thread-live").hidden = true;
    document.getElementById("thread-empty").hidden = false;
    return;
  }
  paintThreadRows(lastThreadSnapshot.threads, lastThreadObservationAt, true);
  document.getElementById("thread-live").hidden = false;
  document.getElementById("thread-empty").hidden = true;
}

function expireThreadObservation() {
  if (lastThreadObservationAt === null || threadObservationStale
    || Date.now() - lastThreadObservationAt <= THREAD_OBSERVATION_MAX_AGE_MS) return;
  showLastSeenThreads("Stale");
}

async function refreshThreadSnapshot(pageOffset = threadPageOffset, expectedDigest = pageOffset > 0 ? lastThreadSnapshot?.snapshotDigest : null, readHostedRejoin = true) {
  if (threadReadPending) return;
  threadReadPending = true;
  const focusedPagerAction = ["thread-page-prev", "thread-page-next"]
    .find(id => document.activeElement === document.getElementById(id));
  const focusParkingControl = document.getElementById("thread-page-reset");
  // Keep keyboard focus on an enabled control while the previous page is only last-seen.
  if (focusedPagerAction) focusParkingControl?.focus({preventScroll: true});
  if (lastThreadSnapshot && lastThreadObservationAt !== null) {
    showLastSeenThreads("Reading");
  } else {
    paintEvolutionFeedback("Reading");
    setSourceDiagnostic("thread", "Reading", lastThreadObservationAt);
  }
  setText("thread-observation-status", "Reading…");
  try {
    if (!invoke) throw new Error("thread.unavailable");
    const snapshot = await readObservation("get_thread_snapshot", {offset: pageOffset, snapshotDigest: expectedDigest});
    if (snapshot?.schemaVersion !== "are.companion-thread-observation/v1"
      || snapshot.scope !== "gateway-backend-threads-not-host-activation"
      || snapshot.authorityEffect !== "none" || !Array.isArray(snapshot.threads)
      || !Number.isSafeInteger(snapshot.threadCount) || snapshot.threads.length > 32
      || !Number.isSafeInteger(snapshot.pageOffset) || snapshot.pageOffset !== pageOffset
      || (snapshot.threadCount === 0 ? pageOffset !== 0 : pageOffset >= snapshot.threadCount)
      || !/^[0-9a-f]{64}$/.test(snapshot.snapshotDigest ?? "")
      || (expectedDigest !== null && snapshot.snapshotDigest !== expectedDigest)
      || snapshot.nextOffset !== (pageOffset + 32 < snapshot.threadCount ? pageOffset + 32 : null)
      || snapshot.threads.length !== Math.min(32, snapshot.threadCount - pageOffset)
      || !Number.isSafeInteger(snapshot.ongoingThreadCount) || snapshot.ongoingThreadCount < 0
      || snapshot.ongoingThreadCount > snapshot.threadCount
      || !Number.isSafeInteger(snapshot.omittedOngoingThreadCount) || snapshot.omittedOngoingThreadCount < 0
      || snapshot.omittedOngoingThreadCount !== snapshot.ongoingThreadCount
        - snapshot.threads.filter(thread => ["recovery-unverified", "turn-active", "dispatch-pending"].includes(thread?.phase)).length
      || snapshot.threads.some(thread => !thread || !THREAD_PHASES.has(thread.phase)
        || !compatibleObjectiveContinuity(thread.objectiveContinuity)
        || !compatibleObjectiveInterpretation(thread.objectiveInterpretation, thread.objectiveContinuity)
        || !compatibleRetainedThread(thread)
        || !compatiblePlanSources(thread.planSources, thread.planContextDigest ?? null)
        || !compatibleLearningFeedback(thread.learningFeedback)
        || !validCodexSemanticObservation(thread.semanticEvaluation, thread.threadRef)
        || (thread.unknownHostedEffectDispatchCount !== undefined
          && thread.unknownHostedEffectDispatchCount !== null
          && (!Number.isSafeInteger(thread.unknownHostedEffectDispatchCount)
            || thread.unknownHostedEffectDispatchCount < 0
            || thread.unknownHostedEffectDispatchCount > 1_000_000
            || !Number.isSafeInteger(snapshot.unknownHostedEffectDispatchCount)
            || thread.unknownHostedEffectDispatchCount > snapshot.unknownHostedEffectDispatchCount))
        || (thread.phase === "turn-completed" && thread.lastCompletionStatus !== null
          && !Object.hasOwn(THREAD_COMPLETION_LABELS, thread.lastCompletionStatus))
        || (thread.mcpHookRelayCheck !== undefined && thread.mcpHookRelayCheck !== null
          && (typeof thread.mcpHookRelayCheck !== "object" || Array.isArray(thread.mcpHookRelayCheck)
            || !["listed", "not-ready"].includes(thread.mcpHookRelayCheck.status)
            || !Number.isSafeInteger(thread.mcpHookRelayCheck.checkedAtUnixMs)
            || thread.mcpHookRelayCheck.checkedAtUnixMs < 0
            || thread.mcpHookRelayCheck.checkedAtUnixMs > snapshot.observedAtUnixMs + 1000)))
      || (snapshot.unknownHostedEffectDispatchCount === null
        || snapshot.unknownHostedEffectDispatchCount === undefined
        ? snapshot.threads.some(thread => thread?.unknownHostedEffectDispatchCount !== undefined
          && thread.unknownHostedEffectDispatchCount !== null)
        : snapshot.threads.reduce((count, thread) => count
          + (thread?.unknownHostedEffectDispatchCount ?? 0), 0)
          > snapshot.unknownHostedEffectDispatchCount)
      || (snapshot.degradedSteerThreadCount !== null
        && (!Number.isSafeInteger(snapshot.degradedSteerThreadCount) || snapshot.degradedSteerThreadCount < 0))
      || (snapshot.unknownDispatchCount !== null
        && (!Number.isSafeInteger(snapshot.unknownDispatchCount) || snapshot.unknownDispatchCount < 0))
      || (snapshot.unknownHostedEffectDispatchCount !== undefined
        && snapshot.unknownHostedEffectDispatchCount !== null
        && (!Number.isSafeInteger(snapshot.unknownHostedEffectDispatchCount)
          || snapshot.unknownHostedEffectDispatchCount < 0
          || snapshot.unknownHostedEffectDispatchCount > 1_000_000
          || !Number.isSafeInteger(snapshot.unknownDispatchCount)
          || snapshot.unknownHostedEffectDispatchCount > snapshot.unknownDispatchCount))
      || (snapshot.unknownThreadCreationCount !== undefined && snapshot.unknownThreadCreationCount !== null
        && (!Number.isSafeInteger(snapshot.unknownThreadCreationCount)
          || snapshot.unknownThreadCreationCount < 0 || snapshot.unknownThreadCreationCount > 1_000_000
          || snapshot.unknownDispatchCount !== null && snapshot.unknownThreadCreationCount > snapshot.unknownDispatchCount))
      || (snapshot.acceptedUnresolvedTurnCount !== undefined && snapshot.acceptedUnresolvedTurnCount !== null
        && (!Number.isSafeInteger(snapshot.acceptedUnresolvedTurnCount)
          || snapshot.acceptedUnresolvedTurnCount < 0 || snapshot.acceptedUnresolvedTurnCount > 1_000_000
          || snapshot.unknownDispatchCount === null
          || snapshot.acceptedUnresolvedTurnCount > snapshot.unknownDispatchCount))
      || (snapshot.recoveredDispatchCount !== undefined && snapshot.recoveredDispatchCount !== null
        && (!Number.isSafeInteger(snapshot.recoveredDispatchCount)
          || snapshot.recoveredDispatchCount < 0 || snapshot.recoveredDispatchCount > 1_000_000))) {
      throw new Error("thread.observation-incompatible");
    }
    if (typeof snapshot.runtimeEpochId !== "string" || !snapshot.runtimeEpochId
      || snapshot.runtimeEpochId.length > 256) throw new Error("thread.observation-incompatible");
    const observedAt = Number(snapshot.observedAtUnixMs);
    if (!Number.isSafeInteger(observedAt) || observedAt > Date.now() + 1000
      || Date.now() - observedAt > 5000) throw new Error("thread.observation-stale");
    if (adapterObservationCurrent && lastAdapterObservationAt !== null
      && Date.now() - lastAdapterObservationAt <= OBSERVATION_MAX_AGE_MS
      && snapshot.runtimeEpochId !== lastAdapterRuntimeEpochId) {
      throw new Error("thread.observation-source-changed");
    }
    lastThreadObservationAt = observedAt;
    lastThreadSnapshot = snapshot;
    hostedRejoinRows = null;
    if (readHostedRejoin) try {
      const rejoin = await readObservation("get_hosted_rejoin_snapshot", {threadRefs: snapshot.threads.map(thread => thread.threadRef)});
      const refs = new Set(snapshot.threads.map(thread => thread.threadRef));
      if (rejoin?.schemaVersion !== "are.companion-hosted-rejoin-observation/v1"
        || rejoin.scope !== "managed-hosted-client-only" || rejoin.authorityEffect !== "none"
        || !Number.isSafeInteger(rejoin.observedAtUnixMs) || Math.abs(Date.now() - rejoin.observedAtUnixMs) > 5000
        || !Array.isArray(rejoin.rows) || rejoin.rows.length > refs.size
        || rejoin.rows.some(row => !refs.has(row?.threadRef)
          || !["hosted-owned", "rejoined", "rejoin-ready", "blocked", "unverified"].includes(row.status)
          || typeof row.pendingSteerCheckpoint !== "boolean"
          || !(row.reasonCode === null || typeof row.reasonCode === "string" && /^windows-client\.[a-z0-9-]+$/.test(row.reasonCode)))
        || new Set(rejoin.rows.map(row => row.threadRef)).size !== rejoin.rows.length) {
        throw new Error("hosted-rejoin.observation-incompatible");
      }
      hostedRejoinRows = new Map(rejoin.rows.map(row => [row.threadRef, row]));
      setText("thread-rejoin-status", `Hosted client · ${rejoin.rows.length} of ${snapshot.threads.length} backend threads on this page are owned here. Rejoin preflight is read-only and current only for this managed client.`);
    } catch (error) {
      setText("thread-rejoin-status", String(error).includes("not-configured")
        ? "Hosted-client Rejoin observation is not configured. Gateway Reasoning State remains separate."
        : `Hosted-client Rejoin observation is unavailable. No Rejoin eligibility is claimed. ${desktopReadFailureHint(error)}`.trim());
    } else setText("thread-rejoin-status", "Hosted-client Rejoin was not read for the Evolution view. Its eligibility is separate from owner feedback.");
    // The independently read hosted-client projection may have waited long
    // enough for the gateway snapshot to expire. Do not re-publish it as current.
    freshObservationTime(snapshot.observedAtUnixMs, "thread");
    threadPageOffset = pageOffset;
    threadObservationStale = false;
    paintEvolutionFeedback();
    const degradedCount = snapshot.degradedSteerThreadCount;
    const unknownDispatchCount = snapshot.unknownDispatchCount;
    const unknownHostedEffectDispatchCount = snapshot.unknownHostedEffectDispatchCount ?? null;
    const unknownThreadCreationCount = snapshot.unknownThreadCreationCount ?? null;
    const acceptedUnresolvedTurnCount = snapshot.acceptedUnresolvedTurnCount ?? null;
    const recoveredDispatchCount = snapshot.recoveredDispatchCount;
    const recoveryAttention = degradedCount > 0 || unknownDispatchCount > 0
      || unknownHostedEffectDispatchCount > 0 || unknownThreadCreationCount > 0
      || acceptedUnresolvedTurnCount > 0;
    const threadPosture = recoveryAttention
      || snapshot.omittedOngoingThreadCount > 0
      ? "Attention" : snapshot.threadCount ? "Observed" : "No records";
    setText("thread-observation-status", threadPosture);
    setSourceDiagnostic("thread", threadPosture, lastThreadObservationAt);
    setText("thread-continuity-status", degradedCount === null
      ? "Steer continuity is not reported by this gateway session."
      : degradedCount > 0
        ? `${degradedCount} backend thread${degradedCount === 1 ? " is" : "s are"} paused after uncertain steer delivery. New turns remain blocked pending reconciliation.`
        : "No degraded steer continuity reported for the observed gateway sessions.");
    const unknownDispatchText = unknownDispatchCount === null
      ? "Gateway dispatch recovery is not reported by this version."
      : unknownDispatchCount > 0
        ? `${unknownDispatchCount} gateway mutation request${unknownDispatchCount === 1 ? " has" : "s have"} an unresolved backend outcome. New mutations in affected sessions remain blocked; read-only inspection is available.`
        : "No unresolved gateway mutation requests reported by the durable session index.";
    const confirmedRecoveryText = recoveredDispatchCount === null || recoveredDispatchCount === undefined
      ? "Confirmed dispatch recovery is not reported by this version."
      : recoveredDispatchCount > 0
        ? `${recoveredDispatchCount} gateway dispatch recover${recoveredDispatchCount === 1 ? "y was" : "ies were"} durably confirmed. This does not establish desktop-task activation.`
        : "No confirmed gateway dispatch recoveries reported.";
    const acceptedUnresolvedText = acceptedUnresolvedTurnCount === null
      ? "Host-accepted unresolved turns are not separately reported by this version."
      : acceptedUnresolvedTurnCount > 0
        ? `${acceptedUnresolvedTurnCount} unresolved turn start${acceptedUnresolvedTurnCount === 1 ? " has" : "s have"} a durable host-acceptance receipt. This is not ARE completion or permission to retry.`
        : "No unresolved turn starts have a retained host-acceptance receipt.";
    setText("thread-dispatch-status", `${unknownDispatchText} ${acceptedUnresolvedText} ${confirmedRecoveryText}`);
    setText("thread-hosted-effect-status", unknownHostedEffectDispatchCount === null
      ? "Hosted-effect dispatch outcomes are not reported by this gateway version."
      : unknownHostedEffectDispatchCount > 0
        ? `${unknownHostedEffectDispatchCount} hosted-effect dispatch${unknownHostedEffectDispatchCount === 1 ? " has" : "es have"} an unresolved gateway outcome. The host may or may not have executed it; this is not a safe-retry signal.`
        : "No unresolved hosted-effect dispatches reported by the gateway session index. This does not prove complete host-effect coverage.");
    setText("thread-creation-status", unknownThreadCreationCount === null
      ? "Unresolved thread-creation count is not reported by this gateway version."
      : unknownThreadCreationCount > 0
        ? `${unknownThreadCreationCount} new or forked thread creation request${unknownThreadCreationCount === 1 ? " has" : "s have"} an unknown backend outcome. No thread identity or safe retry can be inferred from this count.`
        : "No unresolved thread creations reported by the durable session index.");
    updateThreadRecoveryDisclosure({current: true, attention: recoveryAttention,
      partial: [degradedCount, unknownDispatchCount, unknownHostedEffectDispatchCount,
        unknownThreadCreationCount, acceptedUnresolvedTurnCount, recoveredDispatchCount]
        .some(count => count === null || count === undefined),
      recovered: recoveredDispatchCount ?? 0});
    setText("thread-observation-source", adapterObservationCurrent && lastAdapterObservationAt !== null
      && Date.now() - lastAdapterObservationAt <= OBSERVATION_MAX_AGE_MS
      && lastAdapterRuntimeEpochId === snapshot.runtimeEpochId
      ? "Source: same gateway epoch as Adapters · backend-thread Reasoning State only"
      : "Source: gateway backend threads · adapter link not correlated");
    setText("thread-count", snapshot.threadCount);
    setText("thread-observed-at", new Date(lastThreadObservationAt).toLocaleTimeString());
    paintThreadRows(snapshot.threads, lastThreadObservationAt);
    document.getElementById("thread-truncation").hidden = !snapshot.truncated;
    if (snapshot.truncated) setText("thread-truncation",
      `Showing ${pageOffset + 1}–${pageOffset + snapshot.threads.length} of ${snapshot.threadCount} backend threads, with ongoing and recovery-paused states first. `
      + (snapshot.omittedOngoingThreadCount > 0
        ? `${snapshot.omittedOngoingThreadCount} ongoing thread${snapshot.omittedOngoingThreadCount === 1 ? " is" : "s are"} on other pages; use page controls to inspect them.`
        : "All observed ongoing threads are on this page; terminal rows may be on other pages."));
    const pager = document.getElementById("thread-pagination");
    const previous = document.getElementById("thread-page-prev");
    const next = document.getElementById("thread-page-next");
    // Capture focus before hiding the pager: a real WebView drops focus as
    // soon as the ancestor becomes hidden. Do not steal another chosen focus.
    const focusWillBeHidden = !snapshot.truncated && [previous, next, focusParkingControl]
      .some(control => control && document.activeElement === control);
    const focusStillParked = focusedPagerAction && !queuedThreadFreshStart
      && document.activeElement === focusParkingControl;
    const focusedPrevious = document.activeElement === previous
      || (focusStillParked && focusedPagerAction === "thread-page-prev");
    const focusedNext = document.activeElement === next
      || (focusStillParked && focusedPagerAction === "thread-page-next");
    if (pager) pager.hidden = !snapshot.truncated;
    if (previous) previous.disabled = pageOffset === 0;
    if (next) next.disabled = snapshot.nextOffset === null;
    const range = document.getElementById("thread-page-range");
    const rangeText = `Showing ${pageOffset + 1}–${pageOffset + snapshot.threads.length} of ${snapshot.threadCount} backend threads`;
    if (range && range.textContent !== rangeText) range.textContent = rangeText;
    if (focusWillBeHidden) document.getElementById("refresh")?.focus({preventScroll: true});
    if (snapshot.truncated && focusedPrevious) (previous?.disabled ? next?.disabled ? focusParkingControl : next : previous)
      ?.focus({preventScroll: true});
    if (snapshot.truncated && focusedNext) (next?.disabled ? previous?.disabled ? focusParkingControl : previous : next)
      ?.focus({preventScroll: true});
    document.getElementById("thread-live").hidden = snapshot.threadCount === 0;
    document.getElementById("thread-empty").hidden = snapshot.threadCount !== 0;
    if (snapshot.threadCount === 0) setText("thread-empty-detail", degradedCount > 0
      ? "No current Reasoning State row is available for the paused backend thread. This does not establish control of this desktop chat."
      : unknownDispatchCount > 0
        ? "No current Reasoning State row is available for the unresolved gateway mutation. This does not establish control of this desktop chat."
        : "No backend-thread Reasoning State is observed in this gateway process. This does not mean there are no host tasks or that this desktop chat is ARE-managed.");
  } catch (error) {
    hostedRejoinRows = null;
    setText("thread-rejoin-status", "Hosted-client Rejoin observation is not current. No Rejoin eligibility is claimed.");
    const reason = String(error);
    const posture = reason.includes("source-changed") ? "Source changed"
      : reason.includes("not-configured") ? "Not configured"
      : reason.includes("incompatible") ? "Incompatible"
      : reason.includes("stale") ? "Stale" : "Unavailable";
    setText("thread-observation-status", posture);
    setSourceDiagnostic("thread", posture, lastThreadObservationAt, error);
    setText("thread-continuity-status", "Steer continuity is not currently observed.");
    setText("thread-dispatch-status", "Gateway dispatch recovery is not currently observed.");
    setText("thread-hosted-effect-status", "Hosted-effect dispatch outcomes are not currently observed.");
    setText("thread-creation-status", "Thread-creation outcomes are not currently observed.");
    setText("thread-empty-detail", lastThreadObservationAt === null
      ? "No bounded gateway-thread read is configured. This page cannot infer this chat's Reasoning State from product health or an adapter connection."
      : `The previous read at ${new Date(lastThreadObservationAt).toLocaleTimeString()} is no longer current. No active thread state is claimed.`);
    showLastSeenThreads(posture, error);
    setText("thread-observation-source", posture === "Source changed"
      ? expectedDigest !== null
        ? "Source: gateway thread snapshot changed while paging · select Start fresh"
        : "Source: adapter and thread readings came from different gateway epochs · refresh Threads"
      : "Source: gateway backend threads · no current observation");
  } finally {
    threadReadPending = false;
    if (queuedThreadFreshStart) {
      queuedThreadFreshStart = false;
      void refreshThreadSnapshot(0, null);
    }
  }
}

function requestThreadFreshStart() {
  if (threadReadPending) {
    queuedThreadFreshStart = true;
    setText("thread-observation-status", "Reading… · Start fresh queued");
    return;
  }
  void refreshThreadSnapshot(0, null);
}

let decisionReadPending = false;
let lastDecisionObservationAt = null;
let decisionObservationCurrent = false;
let lastDecisionRuntimeEpochId = null;
let decisionFilter = null;
let renderedDecisionDetails = [];
let renderedDecisionRuntimeEpochId = null;

function clearDecisionDetails() {
  const focusedDetail = renderedDecisionDetails.some(entry => entry.summary === document.activeElement);
  renderedDecisionDetails = [];
  renderedDecisionRuntimeEpochId = null;
  if (focusedDetail) {
    const heading = document.getElementById("decisions-title");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({preventScroll: true});
    }
  }
}

function showDecisionSourceChanged(detail) {
  clearDecisionDetails();
  decisionObservationCurrent = false;
  setText("decision-observation-status", "Source changed");
  setSourceDiagnostic("decision", "Source changed", lastDecisionObservationAt);
  setText("decision-observation-source", "Source: gateway process changed · no current decision join");
  setText("decision-empty-detail", detail);
  document.getElementById("decision-live").hidden = true;
  document.getElementById("decision-empty").hidden = false;
  if (decisionFilter) showDecisionFilter(`Backend thread ${decisionFilter.threadRef.slice(-8)} · gateway process changed`);
}

function selectDecisions(snapshot, filter) {
  if (!filter) return {kind: "all", rows: snapshot.decisions};
  if (snapshot.runtimeEpochId !== filter.runtimeEpochId) return {kind: "source-changed", rows: []};
  return {kind: "filtered", rows: snapshot.decisions.filter(decision =>
    decision.threadRef === filter.threadRef && decision.consumerRef === filter.consumerRef)};
}

function showDecisionFilter(summary = null) {
  const banner = document.getElementById("decision-filter");
  if (banner) banner.hidden = !decisionFilter;
  if (decisionFilter) setText("decision-filter-label", summary
    ?? `Backend thread ${decisionFilter.threadRef.slice(-8)} · current gateway process only`);
}

function clearDecisionFilter() {
  decisionFilter = null;
  showDecisionFilter();
}

function openDecisionsForThread(thread) {
  if (threadObservationStale || lastThreadObservationAt === null
    || Date.now() - lastThreadObservationAt > THREAD_OBSERVATION_MAX_AGE_MS) {
    showLastSeenThreads("Stale");
    return;
  }
  decisionFilter = {threadRef: thread.threadRef, consumerRef: thread.consumerRef,
    runtimeEpochId: lastThreadSnapshot.runtimeEpochId};
  showDecisionFilter();
  showPanel("decisions");
}

function paintDecisionRows(decisions, runtimeEpochId) {
  const parent = document.getElementById("decision-list");
  if (!parent) return;
  const prior = renderedDecisionRuntimeEpochId === runtimeEpochId ? renderedDecisionDetails : [];
  const expanded = new Set(prior.filter(entry => entry.details.open).map(entry => entry.key));
  const focusedOldDetail = renderedDecisionDetails.some(entry => entry.summary === document.activeElement);
  const focusedKey = prior.find(entry => entry.summary === document.activeElement)?.key;
  renderedDecisionDetails = [];
  renderedDecisionRuntimeEpochId = runtimeEpochId;
  parent.replaceChildren();
  const labels = {"turn-preflight": "Turn preflight", "effect-evaluation": "Effect evaluation", "turn-continuation": "Turn continuation"};
  for (const decision of decisions) {
    const card = document.createElement("article");
    card.className = "thread-card decision-card";
    const title = document.createElement("strong");
    title.textContent = labels[decision.decisionType] ?? "Decision evaluation";
    const outcome = document.createElement("span");
    outcome.textContent = `Evaluated · ${decision.outcome}`;
    const thread = document.createElement("p");
    thread.textContent = `Backend thread ${decision.threadRef.slice(-8)} · ${new Date(decision.eventObservedAtUnixMs).toLocaleTimeString()}`;
    const boundary = document.createElement("p");
    boundary.textContent = "Evaluation only · authorization and execution not observed here";
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Reason and technical evidence";
    const key = JSON.stringify([decision.consumerRef, decision.threadRef, decision.eventSequence,
      decision.decisionDigest, decision.evidenceEventDigest]);
    details.open = expanded.has(key);
    const reason = document.createElement("p");
    reason.textContent = decision.reasonCodes.length
      ? `Reason codes: ${decision.reasonCodes.join(" · ")}`
      : "No reason code recorded for this evaluation";
    const identifiers = document.createElement("code");
    identifiers.textContent = `Decision ${decision.decisionDigest}\nEvidence event ${decision.evidenceEventDigest}\nJournal sequence ${decision.eventSequence}`;
    details.append(summary, reason, identifiers);
    card.append(title, outcome, thread, boundary, details);
    parent.append(card);
    renderedDecisionDetails.push({key, summary, details});
  }
  if (focusedOldDetail) {
    const replacement = focusedKey
      ? renderedDecisionDetails.find(entry => entry.key === focusedKey)?.summary : null;
    if (replacement) replacement.focus({preventScroll: true});
    else {
      const heading = document.getElementById("decisions-title");
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({preventScroll: true});
      }
    }
  }
}

async function refreshDecisionSnapshot() {
  if (decisionReadPending) return;
  decisionReadPending = true;
  setText("decision-observation-status", "Reading…");
  setSourceDiagnostic("decision", "Reading", lastDecisionObservationAt);
  try {
    if (!invoke) throw new Error("decision.unavailable");
    const snapshot = await readObservation("get_decision_snapshot");
    if (snapshot?.schemaVersion !== "are.companion-decision-observation/v1"
      || snapshot.scope !== "gateway-backend-decisions-not-durable-host-history"
      || snapshot.authorityEffect !== "none" || !Array.isArray(snapshot.decisions)
      || !Number.isSafeInteger(snapshot.decisionCount) || snapshot.decisions.length > 32
      || typeof snapshot.runtimeEpochId !== "string" || !snapshot.runtimeEpochId
      || snapshot.runtimeEpochId.length > 256) {
      throw new Error("decision.observation-incompatible");
    }
    lastDecisionObservationAt = freshObservationTime(snapshot.observedAtUnixMs, "decision");
    lastDecisionRuntimeEpochId = snapshot.runtimeEpochId;
    const selected = selectDecisions(snapshot, decisionFilter);
    if (selected.kind === "source-changed") {
      showDecisionSourceChanged("The gateway process changed since this thread was observed. Refresh Threads before linking decisions.");
      return;
    }
    if (adapterObservationCurrent && lastAdapterObservationAt !== null
      && Date.now() - lastAdapterObservationAt <= OBSERVATION_MAX_AGE_MS
      && snapshot.runtimeEpochId !== lastAdapterRuntimeEpochId) {
      throw new Error("decision.observation-source-changed");
    }
    decisionObservationCurrent = true;
    const posture = selected.rows.length ? "Observed" : snapshot.decisionCount ? "No matching records" : "No records";
    setText("decision-observation-status", posture);
    setSourceDiagnostic("decision", posture, lastDecisionObservationAt);
    setText("decision-observation-source", "Source: current gateway consumers · backend-thread evaluations only");
    setText("decision-count", snapshot.decisionCount);
    setText("decision-observed-at", new Date(lastDecisionObservationAt).toLocaleTimeString());
    paintDecisionRows(selected.rows, snapshot.runtimeEpochId);
    document.getElementById("decision-truncation").hidden = !snapshot.truncated;
    document.getElementById("decision-live").hidden = selected.rows.length === 0;
    document.getElementById("decision-empty").hidden = selected.rows.length !== 0;
    if (decisionFilter && selected.rows.length === 0) setText("decision-empty-detail", snapshot.truncated
      ? "No match in the 32 most recent gateway decisions. Older records may be omitted; this does not prove no decisions exist."
      : "No decision for this backend thread appears in this bounded snapshot. Host-task history remains unknown.");
    else if (snapshot.decisionCount === 0) setText("decision-empty-detail", "No backend-thread decisions are observed for current gateway consumers. This does not imply no host task decisions exist.");
    showDecisionFilter(decisionFilter
      ? `Backend thread ${decisionFilter.threadRef.slice(-8)} · ${selected.rows.length} of ${snapshot.decisions.length} recent records` : null);
  } catch (error) {
    decisionObservationCurrent = false;
    const reason = String(error);
    if (reason.includes("source-changed")) {
      showDecisionSourceChanged("The decision and adapter readings came from different gateway processes. Refresh Decisions and Adapters before treating them as one path.");
      return;
    }
    clearDecisionDetails();
    const posture = reason.includes("not-configured") ? "Not configured"
      : reason.includes("incompatible") ? "Incompatible"
      : reason.includes("stale") ? "Stale" : "Unavailable";
    setText("decision-observation-status", posture);
    setSourceDiagnostic("decision", posture, lastDecisionObservationAt, error);
    setText("decision-observation-source", "Source: gateway backend decisions · no current observation");
    setText("decision-empty-detail", lastDecisionObservationAt === null
      ? "No bounded gateway-decision read is configured. This page cannot infer history or authorization from product health."
      : `The previous reading at ${new Date(lastDecisionObservationAt).toLocaleTimeString()} is no longer current. No complete host decision history is claimed.`);
    document.getElementById("decision-live").hidden = true;
    document.getElementById("decision-empty").hidden = false;
  } finally {
    decisionReadPending = false;
  }
}

let evolutionReadPending = false;
let lastEvolutionObservationAt = null;
let evolutionObservationCurrent = false;
let lastEvolutionVerifiedAt = null;
let lastEvolutionIndexStatus = null;

function showEvolutionLastSeen(posture) {
  const retained = lastEvolutionVerifiedAt !== null && (posture === "Stale" || posture === "Unavailable");
  document.getElementById("evolution-live").hidden = !retained;
  document.getElementById("evolution-empty").hidden = retained;
  document.getElementById("evolution-history-note").hidden = !retained;
  if (!retained) return;
  setText("evolution-history-note", `Last verified ledger read at ${new Date(lastEvolutionVerifiedAt).toLocaleTimeString()}. Definitions, counts, supplied-evidence results, cycle events, and coordination below are historical; current cycle and worker state are unknown.`);
  setText("evolution-evidence-status", "Last verified · not current");
  document.getElementById("evolution-index-line").hidden = !retained || lastEvolutionIndexStatus === null;
  if (retained && lastEvolutionIndexStatus !== null) {
    setText("evolution-index-status", `Last seen · ${lastEvolutionIndexStatus === "healthy" ? "matched"
      : lastEvolutionIndexStatus === "rebuild-required" ? "rebuild required" : "unavailable"}`);
    setText("evolution-index-detail", "This is the prior index posture, not a current health check. No recovery was run.");
  }
}

function paintEvolutionRows(id, rows) {
  const parent = document.getElementById(id);
  if (!parent) return;
  parent.replaceChildren();
  for (const [name, detail, posture, navigation] of rows) {
    const row = document.createElement("div");
    row.className = posture ? `evolution-row evolution-phase-row phase-${posture}` : "evolution-row";
    const title = document.createElement("strong");
    title.textContent = name;
    const description = document.createElement("span");
    description.textContent = detail;
    row.append(title, description);
    if (navigation) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "text-link";
      button.textContent = navigation.label;
      button.setAttribute("aria-label", navigation.accessibleLabel ?? navigation.label);
      button.addEventListener("click", navigation.activate);
      row.append(button);
    }
    parent.append(row);
  }
}

function evolutionPhasePosture(states) {
  if (states.blocked > 0) return ["blocked", "Blocked work recorded"];
  if (states.ready > 0) return ["ready", "Ready work recorded"];
  if (states.leased > 0) return ["leased", "Lease recorded; worker status unknown"];
  if (states.planned > 0) return ["planned", "Planned work recorded"];
  if (states.completed > 0) return ["completed", "Recorded work completed"];
  return ["empty", "No work items recorded"];
}

const EVOLUTION_DEFINITION_EXPLANATIONS = Object.freeze({
  "benchmark-research": "Designed to qualify experiments and candidate changes against recorded benchmark results.",
  "research-learning": "Designed to follow a research question through evidence, hypotheses, and findings.",
  "engine-improvement": "Designed to compare technique variants before any recommendation is considered.",
  "interaction-learning": "Designed to record, apply, and revoke lessons from interactions.",
  "controlled-upgrade": "Designed to track separately authorized activation, verification, and rollback.",
});

function paintEvolutionDefinitions(definitions) {
  const parent = document.getElementById("evolution-definitions");
  if (!parent) return;
  parent.replaceChildren();
  if (definitions.length === 0) {
    paintEvolutionRows("evolution-definitions", [["No verified definitions", "Registry unavailable"]]);
    return;
  }
  for (const definition of definitions) {
    const row = document.createElement("article");
    row.className = "evolution-definition";
    const title = document.createElement("h3");
    title.textContent = definition.cycleKind.replaceAll("-", " ").replace(/^./, letter => letter.toUpperCase());
    const status = document.createElement("span");
    status.textContent = `Registry status: ${definition.admissionStatus} · Admission ${definition.admitted ? "yes" : "no"} · Enabled ${definition.enabled ? "yes" : "no"}`;
    const explanation = document.createElement("p");
    explanation.textContent = Object.hasOwn(EVOLUTION_DEFINITION_EXPLANATIONS, definition.cycleKind)
      ? EVOLUTION_DEFINITION_EXPLANATIONS[definition.cycleKind]
      : "Definition purpose is not described in this Companion version; inspect its source registry before drawing a conclusion.";
    const source = document.createElement("small");
    source.textContent = `Registry ref: ${definition.definitionRef}`;
    row.append(title, status, explanation, source);
    parent.append(row);
  }
}

function setEvolutionSummaryMode(verified, registryOnly, definitionCount) {
  document.getElementById("evolution-evidence-line").hidden = registryOnly;
  document.getElementById("evolution-evidence-metrics").hidden = !verified;
  document.getElementById("evolution-registry-summary").hidden = verified;
  if (!verified) {
    setText("evolution-registry-summary", `${definitionCount} registry definition${definitionCount === 1 ? "" : "s"} · ${registryOnly ? "No runtime root configured" : "No verified ledger evidence"}. Cycle and commit counts are not available.`);
  }
}

function prioritizeEvolutionEvidence(hasVerifiedCycles) {
  const metrics = document.getElementById("evolution-evidence-metrics");
  const definitions = document.getElementById("evolution-definition-card");
  const cycles = document.getElementById("evolution-cycle-card");
  const parent = definitions?.parentElement;
  if (!parent || metrics?.parentElement !== parent || cycles?.parentElement !== parent) return;
  const placeBefore = (item, before) => {
    const children = [...parent.children];
    if (children[children.indexOf(item) + 1] !== before) parent.insertBefore(item, before);
  };
  if (hasVerifiedCycles) {
    placeBefore(cycles, metrics);
    placeBefore(metrics, definitions);
  } else {
    placeBefore(metrics, definitions);
    placeBefore(definitions, cycles);
  }
  const panel = document.getElementById("panel-evolution");
  const teaser = document.querySelector("#panel-evolution .evolution-signal-teaser");
  const empty = document.getElementById("evolution-empty");
  const live = document.getElementById("evolution-live");
  if (!panel || !teaser || !empty || !live) return;
  const siblings = [...panel.children];
  const teaserIndex = siblings.indexOf(teaser);
  const anchorIndex = siblings.indexOf(hasVerifiedCycles ? live : empty);
  if (teaserIndex < 0 || anchorIndex < 0
    || (hasVerifiedCycles ? teaserIndex === anchorIndex + 1 : teaserIndex === anchorIndex - 1)) return;
  const focused = teaser.contains(document.activeElement) ? document.activeElement : null;
  panel.insertBefore(teaser, hasVerifiedCycles ? (siblings[anchorIndex + 1] ?? null) : empty);
  focused?.focus({preventScroll: true});
}

let evolutionVisibleCycles = [];
let evolutionLedgerCycleCount = 0;
let evolutionCyclesTruncated = false;
let renderedEvolutionCycles = [];

function paintSelectedEvolutionCycles() {
  const select = document.getElementById("evolution-cycle-definition");
  const selected = select?.value ?? "";
  const rows = selected ? evolutionVisibleCycles.filter(cycle => cycle.cycleDefinitionRef === selected)
    : evolutionVisibleCycles;
  paintEvolutionCycles(rows, true);
  const scope = evolutionCyclesTruncated ? ` of ${evolutionVisibleCycles.length} projected cycles; ledger total ${evolutionLedgerCycleCount}`
    : ` of ${evolutionLedgerCycleCount} verified cycles`;
  setText("evolution-cycle-filter-status", `Showing ${rows.length}${scope}. This filters only the bounded rows shown here, not the ledger or worker state.`);
}

function setEvolutionCycleProjection(cycles, verified, registryOnly, cycleCount = 0, truncated = false) {
  const container = document.getElementById("evolution-cycle-filter");
  const select = document.getElementById("evolution-cycle-definition");
  if (!container || !select) return;
  if (!verified) {
    evolutionVisibleCycles = [];
    evolutionLedgerCycleCount = 0;
    evolutionCyclesTruncated = false;
    select.value = "";
    container.hidden = true;
    paintEvolutionCycles([], false, registryOnly);
    return;
  }
  evolutionVisibleCycles = cycles;
  evolutionLedgerCycleCount = cycleCount;
  evolutionCyclesTruncated = truncated;
  const definitions = [...new Set(cycles.map(cycle => cycle.cycleDefinitionRef))].sort();
  const previous = select.value;
  select.replaceChildren();
  for (const definition of ["", ...definitions]) {
    const option = document.createElement("option");
    option.value = definition;
    option.textContent = definition || "All visible definitions";
    select.append(option);
  }
  container.hidden = definitions.length < 2;
  select.value = !container.hidden && definitions.includes(previous) ? previous : "";
  paintSelectedEvolutionCycles();
}

function paintEvolutionCycles(cycles, verified, registryOnly = false) {
  const parent = document.getElementById("evolution-cycles");
  if (!parent) return;
  const expanded = new Set(renderedEvolutionCycles.filter(entry => entry.details.open).map(entry => entry.key));
  const focusedOldDetail = renderedEvolutionCycles.some(entry => entry.summary === document.activeElement);
  const focusedKey = renderedEvolutionCycles.find(entry => entry.summary === document.activeElement)?.key;
  renderedEvolutionCycles = [];
  parent.replaceChildren();
  if (cycles.length === 0) {
    paintEvolutionRows("evolution-cycles", [["No observed cycles", verified ? "Verified ledger is empty"
      : registryOnly ? "Runtime root not configured; no cycle ledger was read" : "No verified ledger projection"]]);
  }
  for (const cycle of cycles) {
    const details = document.createElement("details");
    details.className = "evolution-cycle";
    const summary = document.createElement("summary");
    const key = JSON.stringify([cycle.cycleRef, cycle.cycleDefinitionRef, cycle.eventRevision,
      cycle.derivedDisposition, cycle.lastEventType, cycle.eventCount, cycle.recentEventTypes, cycle.eventsTruncated]);
    details.open = expanded.has(key);
    const title = document.createElement("strong");
    title.textContent = cycle.cycleRef;
    const meta = document.createElement("span");
    meta.textContent = `${cycle.cycleDefinitionRef} · Recorded disposition: ${cycle.derivedDisposition ?? "undetermined"} · Latest verified event type: ${cycle.lastEventType ?? "none"} · ${cycle.eventCount} verified event${cycle.eventCount === 1 ? "" : "s"}`;
    summary.append(title, meta);
    const timeline = document.createElement("ol");
    timeline.setAttribute("aria-label", `Recent verified events for ${cycle.cycleRef}`);
    const firstEvent = cycle.eventCount - cycle.recentEventTypes.length + 1;
    for (const [index, eventType] of cycle.recentEventTypes.entries()) {
      const item = document.createElement("li");
      item.textContent = `Event ${firstEvent + index} · ${eventType}`;
      timeline.append(item);
    }
    if (cycle.eventsTruncated) {
      const note = document.createElement("p");
      note.textContent = `${cycle.eventCount - cycle.recentEventTypes.length} earlier verified events omitted from this bounded view.`;
      details.append(summary, note, timeline);
    } else {
      details.append(summary, timeline);
    }
    const limit = document.createElement("p");
    limit.textContent = "Event types only; this is ledger history, not proof of a worker running now.";
    details.append(limit);
    parent.append(details);
    renderedEvolutionCycles.push({key, summary, details, cycleRef: cycle.cycleRef});
  }
  if (focusedOldDetail) {
    const replacement = renderedEvolutionCycles.find(entry => entry.key === focusedKey)?.summary;
    if (replacement) replacement.focus({preventScroll: true});
    else {
      const heading = document.getElementById("evolution-title");
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({preventScroll: true});
      }
    }
  }
}

function openRecordedEvolutionCycle(cycleRef) {
  // Read-only navigation within the current bounded projection. Never fetch,
  // admit or infer a cycle outside it, including a removed retained row.
  const cycle = evolutionVisibleCycles.find(row => row.cycleRef === cycleRef);
  const select = document.getElementById("evolution-cycle-definition");
  if (!cycle || !select) return false;
  select.value = cycle.cycleDefinitionRef;
  paintSelectedEvolutionCycles();
  const rendered = renderedEvolutionCycles.find(row => row.cycleRef === cycleRef);
  if (!rendered) return false;
  rendered.details.open = true;
  rendered.summary.focus();
  return true;
}

function compatibleSuppliedEvidence(value, verified) {
  if (value === undefined || value === null) return true; // Older observer: not reported, never zero.
  const exact = (v, fields) => v && typeof v === 'object' && !Array.isArray(v)
    && Object.keys(v).length === fields.length && fields.every(k => Object.hasOwn(v, k));
  if (!verified || !exact(value, ['status', 'bindingCount', 'bindingsTruncated', 'bindings', 'workerLiveness', 'authorityEffect'])
    || value.status !== 'verified' || value.workerLiveness !== 'not-observed' || value.authorityEffect !== 'none'
    || !Number.isSafeInteger(value.bindingCount) || value.bindingCount < 0 || value.bindingCount > 1_000_000
    || !Array.isArray(value.bindings) || value.bindings.length !== Math.min(value.bindingCount, 8)
    || value.bindingsTruncated !== (value.bindingCount > 8)) return false;
  const seen = new Set();
  return value.bindings.every(row => {
    if (!exact(row, ['bindingRef', 'cycleRef', 'executionProfile', 'status', 'workStateCounts', 'workerLiveness', 'authorityEffect'])
      || !/^sha256:[a-f0-9]{64}$/.test(row.bindingRef) || seen.has(row.bindingRef)
      || typeof row.cycleRef !== 'string' || !row.cycleRef.length || row.cycleRef.length > 256
      || row.workerLiveness !== 'not-observed' || row.authorityEffect !== 'none') return false;
    seen.add(row.bindingRef);
    const recorded = row.executionProfile !== null;
    if (recorded && (!exact(row.executionProfile, ['profileRef', 'profileDigest'])
      || row.executionProfile.profileRef !== 'are.evolution.supplied-evidence-v1'
      || row.executionProfile.profileDigest !== '48df792208c33a740c4cac726ba3073e8e3a379929e6490eb4cfe570f34848f0')) return false;
    if (row.workStateCounts === null) return ['profile-not-recorded', 'binding-unconfirmed', 'inputs-unconfirmed', 'prepared', 'plan-conflict', 'settlement-unconfirmed'].includes(row.status)
      && ['profile-not-recorded', 'binding-unconfirmed'].includes(row.status) !== recorded;
    const counts = row.workStateCounts, keys = ['planned', 'ready', 'leased', 'completed', 'blocked'];
    if (!recorded || !exact(counts, keys) || !keys.every(k => Number.isSafeInteger(counts[k]) && counts[k] >= 0 && counts[k] <= 3)
      || keys.reduce((sum, k) => sum + counts[k], 0) !== 3) return false;
    return row.status === (counts.blocked ? 'blocked' : counts.completed === 3 ? 'settled'
      : counts.leased ? 'leased' : counts.completed ? 'partially-settled' : 'admitted');
  });
}

function paintSuppliedEvidence(value, verified, cycles = []) {
  const labels = {'profile-not-recorded': 'Binding profile not recorded', 'binding-unconfirmed': 'Binding unconfirmed',
    'inputs-unconfirmed': 'Inputs unconfirmed', prepared: 'Prepared · not admitted', 'plan-conflict': 'Admitted plan differs',
    'settlement-unconfirmed': 'Settlement unconfirmed', admitted: 'Admitted · no lease recorded',
    leased: 'Lease recorded · worker unknown', 'partially-settled': 'Partially settled · history',
    settled: 'Settled · verified history', blocked: 'Blocked work recorded'};
  const rows = !verified ? [['No current supplied-evidence projection', 'No verified owning-runtime reading.']]
    : !value ? [['Not reported by this observer', 'Older source: preparation/profile state is unknown, not zero.']]
      : value.bindings.map(row => {
        const cycle = cycles.find(cycle => cycle.cycleRef === row.cycleRef);
        const detail = `${row.cycleRef} · ${row.executionProfile?.profileRef ?? 'No recorded profile'} · Source ${row.bindingRef}`
          + (row.workStateCounts ? ` · Completed ${row.workStateCounts.completed}/3 · Leased ${row.workStateCounts.leased} · Blocked ${row.workStateCounts.blocked}` : '')
          + (cycle ? ` · Recorded cycle disposition: ${cycle.derivedDisposition ?? 'undetermined'}`
            : ' · Cycle history is outside this bounded reading; no outcome inferred.');
        return [labels[row.status], detail, undefined, ...(cycle ? [{label: 'View recorded cycle',
          accessibleLabel: `View recorded cycle ${row.cycleRef}`,
          activate: () => openRecordedEvolutionCycle(row.cycleRef)}] : [])];
      });
  if (verified && value && !value.bindingCount) rows.push(['No supplied bindings recorded', 'No prepared input binding is present in this verified root.']);
  if (value?.bindingsTruncated) rows.push(['More bindings omitted', 'First eight bindings in content-identity order; no hidden binding states inferred.']);
  paintEvolutionRows('evolution-supplied-evidence', rows);
}

function compatibleEvolutionSnapshot(snapshot) {
  const registryOnly = snapshot?.source === "candidate-registry-only";
  const rootStatuses = registryOnly ? ["not-configured"] : ["absent", "present", "invalid", "unknown"];
  const evidenceStatuses = ["not-observed", "verified", "corrupt", "unavailable", "registry-invalid"];
  const coordination = snapshot?.coordinationSummary;
  const counts = coordination?.workStateCounts;
  const phaseSummaries = snapshot?.phaseSummaries;
  const phaseDetailsAbsent = phaseSummaries === undefined && snapshot?.phaseSummariesTruncated === undefined;
  const validPhaseDetails = phaseDetailsAbsent || (Array.isArray(phaseSummaries)
    && phaseSummaries.length <= 8
    && typeof snapshot.phaseSummariesTruncated === "boolean"
    && phaseSummaries.length === Math.min(coordination?.phaseCount ?? 0, 8)
    && snapshot.phaseSummariesTruncated === ((coordination?.phaseCount ?? 0) > 8)
    && phaseSummaries.every(row => row !== null && typeof row === "object"
      && (row.cycleRef === null || typeof row.cycleRef === "string"
        && Array.isArray(snapshot.cycles)
        && snapshot.cycles.some(cycle => cycle?.cycleRef === row.cycleRef))
      && typeof row.phase === "string" && row.phase.length > 0 && row.phase.length <= 256
      && Number.isSafeInteger(row.eventCount) && row.eventCount > 0 && row.eventCount <= 1_000_000
      && row.workStateCounts !== null && typeof row.workStateCounts === "object"
      && ["planned", "ready", "leased", "completed", "blocked"].every(key =>
        Number.isSafeInteger(row.workStateCounts[key]) && row.workStateCounts[key] >= 0
        && row.workStateCounts[key] <= 1_000_000))
    && (coordination === null ? phaseSummaries.length === 0 && !snapshot.phaseSummariesTruncated
      : ["planned", "ready", "leased", "completed", "blocked"].every(key => {
      const projected = phaseSummaries.reduce((sum, row) => sum + row.workStateCounts[key], 0);
      const total = coordination?.workStateCounts?.[key];
      return Number.isSafeInteger(total) && (coordination.phaseCount <= 8
        ? projected === total : projected <= total);
    })));
  const validCoordination = snapshot?.evidenceStatus === "verified"
    ? coordination !== null && typeof coordination === "object"
      && Number.isSafeInteger(coordination.phaseCount) && coordination.phaseCount >= 0
      && counts !== null && typeof counts === "object"
      && ["planned", "ready", "leased", "completed", "blocked"].every(key => Number.isSafeInteger(counts[key]) && counts[key] >= 0)
      && (coordination.phaseCount > 0 || ["planned", "ready", "leased", "completed", "blocked"].every(key => counts[key] === 0))
    : coordination === null;
  return snapshot?.schemaVersion === "are.companion-evolution-observation/v1"
    && (registryOnly || snapshot.source === "durable-ledger-and-candidate-registry")
    && snapshot.authorityEffect === "none"
    && rootStatuses.includes(snapshot.rootStatus)
    && evidenceStatuses.includes(snapshot.evidenceStatus)
    && (snapshot.evidenceStatus === "verified"
      ? ["healthy", "rebuild-required", "unavailable"].includes(snapshot.operationalIndexStatus)
      : snapshot.operationalIndexStatus === "not-observed")
    && validCoordination
    && compatibleSuppliedEvidence(snapshot.suppliedEvidence, snapshot.evidenceStatus === 'verified')
    && validPhaseDetails
    && (snapshot.evidenceStatus !== "verified" || snapshot.rootStatus === "present")
    && (!registryOnly || (["not-observed", "registry-invalid"].includes(snapshot.evidenceStatus)
      && snapshot.cycles?.length === 0 && snapshot.cycleCount === 0 && snapshot.commitCount === 0
      && snapshot.cyclesTruncated === false && snapshot.projectionDigest === null))
    && Array.isArray(snapshot.definitions) && snapshot.definitions.length <= 5
    && snapshot.definitions.every(item => typeof item.definitionRef === "string" && item.definitionRef.length > 0
      && item.definitionRef.length <= 128 && typeof item.cycleKind === "string" && item.cycleKind.length > 0
      && item.cycleKind.length <= 128 && typeof item.admissionStatus === "string" && item.admissionStatus.length > 0
      && item.admissionStatus.length <= 32 && typeof item.admitted === "boolean" && typeof item.enabled === "boolean")
    && Array.isArray(snapshot.cycles) && snapshot.cycles.length <= 24
    && Number.isSafeInteger(snapshot.cycleCount) && snapshot.cycleCount >= snapshot.cycles.length
    && Number.isSafeInteger(snapshot.commitCount) && snapshot.commitCount >= 0
    && typeof snapshot.cyclesTruncated === "boolean"
    && snapshot.cyclesTruncated === (snapshot.cycleCount > 24)
    && snapshot.cycles.every(cycle => typeof cycle.cycleRef === "string" && cycle.cycleRef.length > 0
      && cycle.cycleRef.length <= 256 && typeof cycle.cycleDefinitionRef === "string"
      && cycle.cycleDefinitionRef.length > 0 && cycle.cycleDefinitionRef.length <= 128
      && Number.isSafeInteger(cycle.eventRevision) && cycle.eventRevision >= 0
      && (cycle.derivedDisposition === null || (typeof cycle.derivedDisposition === "string"
        && cycle.derivedDisposition.length > 0 && cycle.derivedDisposition.length <= 256))
      && Number.isSafeInteger(cycle.eventCount) && cycle.eventCount >= 0
      && Array.isArray(cycle.recentEventTypes) && cycle.recentEventTypes.length <= 8
      && cycle.recentEventTypes.every(type => typeof type === "string" && type.length > 0 && type.length <= 128)
      && (cycle.lastEventType === null || (typeof cycle.lastEventType === "string"
        && cycle.lastEventType.length > 0 && cycle.lastEventType.length <= 256))
      && typeof cycle.eventsTruncated === "boolean"
      && cycle.eventCount >= cycle.recentEventTypes.length
      && (cycle.eventCount > cycle.recentEventTypes.length) === cycle.eventsTruncated
      && (cycle.eventCount === 0) === (cycle.recentEventTypes.length === 0)
      && (cycle.lastEventType ?? null) === (cycle.recentEventTypes.at(-1) ?? null));
}

function evolutionReadFailureDetail(snapshot, indexOnly = false) {
  const reasons = Array.isArray(snapshot?.reasonCodes) ? snapshot.reasonCodes : [];
  if (indexOnly) return reasons.includes("evolution.index-close-unconfirmed")
    ? "SQLite index reader cleanup could not be confirmed. The index is unavailable; ledger evidence remains verified. No recovery or cleanup retry was run."
    : "The query index could not be safely read without side effects. Ledger evidence remains verified; no recovery was run.";
  if (reasons.some(code => ["evolution.observer-close-unconfirmed", "evolution.ledger-close-unconfirmed",
    "evolution.ledger-startup-close-unconfirmed"].includes(code)))
    return "SQLite reader cleanup could not be confirmed. No current cycle or worker state is claimed; no cleanup retry or recovery was run.";
  if (reasons.includes("evolution.snapshot-unavailable"))
    return "A stable, checkpointed ledger snapshot is unavailable. No current cycle or worker state is claimed; the reader did not checkpoint or repair the ledger.";
  return "The Evolution source could not verify its ledger. No current cycle or worker state is claimed.";
}

async function refreshEvolutionSnapshot() {
  if (evolutionReadPending) return;
  evolutionReadPending = true;
  setText("evolution-observation-status", "Reading…");
  setSourceDiagnostic("evolution", "Reading", lastEvolutionObservationAt);
  if (lastEvolutionVerifiedAt !== null) showEvolutionLastSeen("Stale");
  try {
    if (!invoke) throw new Error("evolution.unavailable");
    const snapshot = await readObservation("get_evolution_snapshot");
    if (!compatibleEvolutionSnapshot(snapshot)) {
      throw new Error("evolution.observation-incompatible");
    }
    lastEvolutionObservationAt = freshObservationTime(snapshot.observedAtUnixMs, "evolution");
    if (snapshot.evidenceStatus === "unavailable") {
      evolutionObservationCurrent = false;
      setText("evolution-observation-status", "Unavailable");
      setSourceDiagnostic("evolution", "Unavailable", lastEvolutionObservationAt);
      setText("evolution-observation-source", "Source: explicit Evolution runtime root · no current observation");
      setText("evolution-empty-detail", evolutionReadFailureDetail(snapshot));
      if (lastEvolutionVerifiedAt === null) setEvolutionCycleProjection([], false, false);
      showEvolutionLastSeen("Unavailable");
      return;
    }
    evolutionObservationCurrent = true;
    const registryOnly = snapshot.source === "candidate-registry-only";
    const verified = snapshot.evidenceStatus === "verified";
    lastEvolutionVerifiedAt = verified ? lastEvolutionObservationAt : null;
    lastEvolutionIndexStatus = verified ? snapshot.operationalIndexStatus : null;
    const posture = snapshot.evidenceStatus === "registry-invalid" ? "Invalid registry"
      : registryOnly ? "Registry only" : verified ? "Verified ledger"
        : snapshot.evidenceStatus === "corrupt" ? "Invalid evidence" : "No runtime evidence";
    setText("evolution-observation-status", posture);
    setSourceDiagnostic("evolution", posture, lastEvolutionObservationAt);
    setText("evolution-observation-source", registryOnly
      ? "Source: bundled candidate registry · runtime root not configured; no worker observed"
      : "Source: explicit Evolution root · durable ledger + candidate registry; no worker liveness observed");
    setText("evolution-evidence-status", registryOnly ? "runtime not configured" : snapshot.evidenceStatus);
    document.getElementById("evolution-index-line").hidden = !verified;
    if (verified) {
      const indexStatus = snapshot.operationalIndexStatus;
      setText("evolution-index-status", indexStatus === "rebuild-required" ? "Rebuild required"
        : indexStatus === "healthy" ? "Matches verified ledger" : "Unavailable");
      setText("evolution-index-detail", indexStatus === "rebuild-required"
        ? "The disposable query index differs from verified ledger history. Ledger evidence remains verified; no recovery was run."
        : indexStatus === "healthy"
          ? "The query index matches this verified ledger projection; this does not prove a worker is running."
          : evolutionReadFailureDetail(snapshot, true));
    }
    setText("evolution-observed-at", new Date(lastEvolutionObservationAt).toLocaleTimeString());
    setText("evolution-definition-count", snapshot.definitions.length);
    setText("evolution-cycle-count", verified ? snapshot.cycleCount : "—");
    setText("evolution-commit-count", verified ? snapshot.commitCount : "—");
    setEvolutionSummaryMode(verified, registryOnly, snapshot.definitions.length);
    paintEvolutionDefinitions(snapshot.definitions);
    paintSuppliedEvidence(snapshot.suppliedEvidence, verified, verified ? snapshot.cycles : []);
    setEvolutionCycleProjection(verified ? snapshot.cycles : [], verified, registryOnly,
      snapshot.cycleCount, snapshot.cyclesTruncated);
    prioritizeEvolutionEvidence(verified && snapshot.cycles.length > 0);
    if (verified) {
      const {phaseCount, workStateCounts: counts} = snapshot.coordinationSummary;
      const rows = [
        ["Phases", `${phaseCount} admitted phase${phaseCount === 1 ? "" : "s"} in the verified ledger`],
        ["Work items", `Planned ${counts.planned} · Ready ${counts.ready} · Leased ${counts.leased} · Completed ${counts.completed} · Blocked ${counts.blocked}`],
      ];
      if (Array.isArray(snapshot.phaseSummaries)) {
        snapshot.phaseSummaries.forEach((phase, index) => {
          const states = phase.workStateCounts;
          const [posture, postureNote] = evolutionPhasePosture(states);
          rows.push([`Phase ${index + 1} · ${phase.phase}`,
            `${phase.cycleRef ?? "Cycle outside this bounded cycle view"} · Planned ${states.planned} · Ready ${states.ready} · Leased ${states.leased} · Completed ${states.completed} · Blocked ${states.blocked} · ${phase.eventCount} recorded event${phase.eventCount === 1 ? "" : "s"} · ${postureNote}`,
            posture]);
        });
        if (snapshot.phaseSummariesTruncated) rows.push(["More phases omitted", "Showing the first eight phases in canonical order; the verified ledger contains more."]);
      } else if (phaseCount > 0) {
        rows.push(["Phase detail unavailable", "This observer version provides only aggregate coordination counts."]);
      }
      paintEvolutionRows("evolution-coordination", rows);
    } else {
      paintEvolutionRows("evolution-coordination", [["No coordination projection", registryOnly
        ? "Runtime root not configured" : "No verified ledger projection"]]);
    }
    document.getElementById("evolution-truncation").hidden = !verified || !snapshot.cyclesTruncated;
    document.getElementById("evolution-history-note").hidden = true;
    document.getElementById("evolution-empty").hidden = true;
    document.getElementById("evolution-live").hidden = false;
  } catch (error) {
    evolutionObservationCurrent = false;
    const reason = String(error);
    const posture = reason.includes("not-configured") ? "Not configured"
      : reason.includes("incompatible") ? "Incompatible"
      : reason.includes("stale") ? "Stale" : "Unavailable";
    if (posture === "Not configured" || posture === "Incompatible") {
      lastEvolutionVerifiedAt = null;
      lastEvolutionIndexStatus = null;
    }
    if (lastEvolutionVerifiedAt === null) setEvolutionCycleProjection([], false, false);
    setText("evolution-observation-status", posture);
    setSourceDiagnostic("evolution", posture, lastEvolutionObservationAt, error);
    setText("evolution-observation-source", "Source: explicit Evolution runtime root · no current observation");
    setText("evolution-empty-detail", lastEvolutionObservationAt === null
      ? "No safe Evolution observation is configured. Candidate definitions are not evidence of an executing cycle."
      : `The previous reading at ${new Date(lastEvolutionObservationAt).toLocaleTimeString()} is no longer current. No live state is claimed.`);
    showEvolutionLastSeen(posture);
  } finally {
    evolutionReadPending = false;
  }
}

let evolutionSignalReadPending = false;
let lastEvolutionSignalObservationAt = null;
let evolutionSignalObservationCurrent = false;

function setEvolutionSignalTeaser(status, count = null) {
  setText("evolution-signal-teaser-status", status);
  setText("evolution-signal-teaser-count", count === null
    ? "No current count" : `${count} recorded candidate${count === 1 ? "" : "s"}`);
}

function compatibleEvolutionSignalSnapshot(snapshot) {
  const keys = ["schemaVersion", "source", "evidenceStatus", "authorityEffect", "observedAtUnixMs",
    "candidateCount", "candidatesTruncated", "candidates", "logDigest"];
  const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
  return snapshot !== null && typeof snapshot === "object" && !Array.isArray(snapshot)
    && Object.keys(snapshot).length === keys.length && keys.every(key => Object.hasOwn(snapshot, key))
    && snapshot.schemaVersion === "are.companion-evolution-signal-observation/v1"
    && snapshot.source === "gateway-candidate-inbox" && snapshot.evidenceStatus === "verified"
    && snapshot.authorityEffect === "none" && hash(snapshot.logDigest)
    && Number.isSafeInteger(snapshot.observedAtUnixMs) && snapshot.observedAtUnixMs >= 0
    && Number.isSafeInteger(snapshot.candidateCount) && snapshot.candidateCount >= 0
    && Array.isArray(snapshot.candidates)
    && snapshot.candidates.length === Math.min(snapshot.candidateCount, 16)
    && snapshot.candidatesTruncated === (snapshot.candidateCount > 16)
    && snapshot.candidates.every(item => item !== null && typeof item === "object" && !Array.isArray(item)
      && Object.keys(item).length === 2 && Object.hasOwn(item, "kind") && Object.hasOwn(item, "recordDigest")
      && typeof item.kind === 'string' && Object.hasOwn(EVOLUTION_SIGNAL_LABELS, item.kind) && hash(item.recordDigest))
    && new Set(snapshot.candidates.map(item => item.recordDigest)).size === snapshot.candidates.length;
}

const EVOLUTION_SIGNAL_LABELS = Object.freeze({
  "semantic-evaluation-blocked": "Semantic evaluation blocked",
  "interaction-feedback-pending": "Feedback pending review · attribution unresolved",
  "interaction-feedback-applied": "Scoped feedback retained · not an effectiveness verdict",
  "interaction-feedback-dismissed": "Feedback dismissed",
  "interaction-feedback-superseded": "Feedback superseded",
  "interaction-feedback-retracted": "Feedback retracted",
});

async function refreshEvolutionSignals() {
  if (evolutionSignalReadPending) return;
  evolutionSignalReadPending = true;
  setText("evolution-signal-status", "Reading…");
  setEvolutionSignalTeaser("Reading…");
  setSourceDiagnostic("evolution-signal", "Reading", lastEvolutionSignalObservationAt);
  try {
    if (!invoke) throw new Error("evolution.signals-unavailable");
    const snapshot = await readObservation("get_evolution_signal_snapshot");
    if (!compatibleEvolutionSignalSnapshot(snapshot)) {
      throw new Error("evolution.signals-incompatible");
    }
    lastEvolutionSignalObservationAt = freshObservationTime(snapshot.observedAtUnixMs, "evolution.signals");
    evolutionSignalObservationCurrent = true;
    setText("evolution-signal-status", "Verified candidate inbox");
    setEvolutionSignalTeaser("Verified candidate inbox", snapshot.candidateCount);
    setSourceDiagnostic("evolution-signal", "Verified candidate inbox", lastEvolutionSignalObservationAt);
    setText("evolution-signal-source", "Separate checkpointed gateway inbox · no cycle admission");
    setText("evolution-signal-count", snapshot.candidateCount);
    setText("evolution-signal-observed-at", new Date(lastEvolutionSignalObservationAt).toLocaleTimeString());
    paintEvolutionRows("evolution-signal-list", snapshot.candidates.length
      ? snapshot.candidates.map(item => [EVOLUTION_SIGNAL_LABELS[item.kind], `Candidate ${item.recordDigest.slice(0, 12)}…`])
      : [["No candidates recorded", "Verified inbox is empty"]]);
    document.getElementById("evolution-signal-truncation").hidden = !snapshot.candidatesTruncated;
  } catch (error) {
    evolutionSignalObservationCurrent = false;
    const reason = String(error);
    const posture = reason.includes("not-configured") ? "Not configured"
      : reason.includes("stale") ? "Stale" : reason.includes("incompatible") ? "Incompatible" : "Unavailable";
    setText("evolution-signal-status", posture);
    setEvolutionSignalTeaser(posture);
    setSourceDiagnostic("evolution-signal", posture, lastEvolutionSignalObservationAt, error);
    setText("evolution-signal-source", lastEvolutionSignalObservationAt === null
      ? "Separate gateway candidate inbox · no current observation"
      : `Previous reading at ${new Date(lastEvolutionSignalObservationAt).toLocaleTimeString()} is no longer current`);
    setText("evolution-signal-count", "—");
    setText("evolution-signal-observed-at", "—");
    paintEvolutionRows("evolution-signal-list", []);
    document.getElementById("evolution-signal-truncation").hidden = true;
  } finally {
    evolutionSignalReadPending = false;
  }
}

function expireOtherObservations() {
  const expired = observedAt => observedAt !== null && Date.now() - observedAt > OBSERVATION_MAX_AGE_MS;
  if (expired(lastAdapterInventoryObservationAt)) {
    lastAdapterInventoryObservationAt = null;
    for (let slot = 1; slot <= 4; slot++) withdrawnProviderHistory.add(slot);
    paintProviderHistory();
    document.getElementById("adapter-inventory-list")?.replaceChildren();
    setText("adapter-inventory-summary", "Additional adapter inventory stale; no current running, backend or selected-path status is claimed. Refresh to read these sources again.");
  }
  if (productObservationCurrent && expired(lastProductObservationAt)) {
    productObservationCurrent = false;
    const banner = document.getElementById("connection-banner");
    banner?.classList.remove("healthy", "unhealthy");
    setText("connection-title", "ARE diagnostic stale");
    setSourceDiagnostic("product", "Stale", lastProductObservationAt);
    setText("connection-detail", "The previous product diagnostic has expired. Values below are last seen, not current health.");
    setText("observed-at", `Last observed ${new Date(lastProductObservationAt).toLocaleTimeString()}`);
    setText("diagnostic-issue-summary", "The product diagnostic has expired. Findings below are last seen, not current health.");
  }
  if (adapterObservationCurrent && expired(lastAdapterObservationAt)) {
    adapterObservationCurrent = false;
    paintDshOwnerReadSummaries(null, 'Stale');
    paintProviderHandoff(null, 'Stale');
    paintProviderLifetime(null, 'Stale');
    paintManagedCompanion(null, 'Stale');
    withdrawProviderHistory(0);
    const dshAgentState = document.getElementById("dsh-agent-state");
    if (dshAgentState) dshAgentState.hidden = true;
    updateThreadAdapterCorrelation();
    setText("adapter-observation-status", "Stale");
    setSidebarAdapterPosture("stale", "Adapter stale");
    setSourceDiagnostic("adapter", "Stale", lastAdapterObservationAt);
    setText("adapter-observation-source", "Source: selected ARE gateway · last observation only");
    setText("adapter-empty-detail", `The previous reading at ${new Date(lastAdapterObservationAt).toLocaleTimeString()} is no longer current. No live state is claimed.`);
    setText("overview-adapter-title", "Observation stale");
    setText("overview-adapter-detail", "The previous adapter reading has expired. Refresh to check the selected path again.");
    setText("overview-adapter-technical", "The previous technical path reading has expired. Refresh to check the selected path again.");
    document.getElementById("adapter-live").hidden = true;
    document.getElementById("adapter-empty").hidden = false;
  }
  if (decisionObservationCurrent && expired(lastDecisionObservationAt)) {
    decisionObservationCurrent = false;
    clearDecisionDetails();
    setText("decision-observation-status", "Stale");
    setSourceDiagnostic("decision", "Stale", lastDecisionObservationAt);
    setText("decision-observation-source", "Source: gateway backend decisions · last observation only");
    setText("decision-empty-detail", `The previous reading at ${new Date(lastDecisionObservationAt).toLocaleTimeString()} is no longer current. No complete host decision history is claimed.`);
    document.getElementById("decision-live").hidden = true;
    document.getElementById("decision-empty").hidden = false;
  }
  if (evolutionObservationCurrent && expired(lastEvolutionObservationAt)) {
    evolutionObservationCurrent = false;
    setText("evolution-observation-status", "Stale");
    setSourceDiagnostic("evolution", "Stale", lastEvolutionObservationAt);
    setText("evolution-observation-source", "Source: explicit Evolution runtime root · last observation only");
    setText("evolution-empty-detail", `The previous reading at ${new Date(lastEvolutionObservationAt).toLocaleTimeString()} is no longer current. No live state is claimed.`);
    showEvolutionLastSeen("Stale");
  }
  if (evolutionSignalObservationCurrent && expired(lastEvolutionSignalObservationAt)) {
    evolutionSignalObservationCurrent = false;
    setText("evolution-signal-status", "Stale");
    setEvolutionSignalTeaser("Stale");
    setSourceDiagnostic("evolution-signal", "Stale", lastEvolutionSignalObservationAt);
    setText("evolution-signal-source", `Previous reading at ${new Date(lastEvolutionSignalObservationAt).toLocaleTimeString()} is no longer current`);
    setText("evolution-signal-count", "—");
    setText("evolution-signal-observed-at", "—");
    paintEvolutionRows("evolution-signal-list", []);
    document.getElementById("evolution-signal-truncation").hidden = true;
  }
}

function refreshVisibleObservations() {
  if (document.hidden) return;
  const visible = name => document.getElementById(`panel-${name}`)?.hidden === false;
  if (visible("overview") || visible("adapters") || visible("threads") || visible("evolution") || visible("diagnostics")) void refreshAdapterSnapshot();
  if (visible("threads") || visible("diagnostics") || visible("evolution")) {
    void refreshThreadSnapshot(undefined, undefined, visible("threads") || visible("diagnostics"));
  }
  if (visible("decisions") || visible("diagnostics")) void refreshDecisionSnapshot();
  if (visible("evolution") || visible("diagnostics")) {
    void refreshEvolutionSnapshot();
    void refreshEvolutionSignals();
  }
}

function compatibleProductSnapshot(snapshot) {
  // Mirror the native HealthSnapshot/project_product_snapshot contract before
  // adopting any displayed field. This validates a read, not product readiness.
  const keys = ["schemaVersion", "status", "productId", "productVersion", "productStatus",
    "nodeVersionMatch", "selectedComponentCount", "componentCount", "integrationCount",
    "closureDigest", "reasonCodes", "observedAtUnixMs", "authorityEffect"];
  const encoder = new TextEncoder();
  const text = (value, maximum) => typeof value === "string" && value.length > 0
    && !/[\u0000-\u001f\u007f]/u.test(value) && encoder.encode(value).length <= maximum;
  return snapshot !== null && typeof snapshot === "object" && !Array.isArray(snapshot)
    && Object.keys(snapshot).length === keys.length && keys.every(key => Object.hasOwn(snapshot, key))
    && snapshot.schemaVersion === "are.companion-health/v1" && snapshot.authorityEffect === "none"
    && ["PASS", "FAIL"].includes(snapshot.status)
    && ["productId", "productVersion", "productStatus"].every(key => text(snapshot[key], 256))
    && typeof snapshot.nodeVersionMatch === "boolean"
    && ["selectedComponentCount", "componentCount", "integrationCount"].every(key =>
      Number.isSafeInteger(snapshot[key]) && snapshot[key] >= 0 && snapshot[key] <= 128)
    && snapshot.selectedComponentCount <= snapshot.componentCount
    && Array.isArray(snapshot.reasonCodes) && snapshot.reasonCodes.length <= 32
    && snapshot.reasonCodes.every(code => text(code, 512))
    && (snapshot.status === "PASS") === (snapshot.reasonCodes.length === 0)
    && (snapshot.closureDigest === null && snapshot.status === "FAIL"
      || typeof snapshot.closureDigest === "string" && /^[0-9a-f]{64}$/iu.test(snapshot.closureDigest))
    && Number.isSafeInteger(snapshot.observedAtUnixMs) && snapshot.observedAtUnixMs >= 0;
}

function paintSnapshot(snapshot) {
  if (!compatibleProductSnapshot(snapshot)) throw new Error("product.observation-incompatible");
  const observedAt = freshObservationTime(snapshot.observedAtUnixMs, "product");
  lastProductObservationAt = observedAt;
  productObservationCurrent = true;
  const healthy = snapshot.status === "PASS";
  const banner = document.getElementById("connection-banner");
  banner?.classList.toggle("healthy", healthy);
  banner?.classList.toggle("unhealthy", !healthy);
  setText("connection-title", healthy ? "ARE diagnostic passed" : `ARE reports ${snapshot.status}`);
  setSourceDiagnostic("product", healthy ? "Diagnostic passed" : `Diagnostic ${snapshot.status}`, lastProductObservationAt);
  setText("connection-detail", "Fresh local product snapshot · no service readiness claim");
  setText("observed-at", new Date(observedAt).toLocaleTimeString());
  setText("product-status", snapshot.productStatus);
  setText("selected-components", snapshot.selectedComponentCount);
  setText("node-match", snapshot.nodeVersionMatch ? "Exact" : "Mismatch");
  setText("product-version", snapshot.productVersion);
  setText("product-id", snapshot.productId);
  setText("component-count", snapshot.componentCount);
  setText("integration-count", snapshot.integrationCount);
  setText("closure-digest", snapshot.closureDigest ?? "Unavailable");
  paintProductReasons(snapshot);
}

let productReadPending = false;

async function refreshSnapshot() {
  if (productReadPending) return;
  productReadPending = true;
  // Product diagnostics do not own the global Refresh view control. Other
  // sources can be reread while this diagnostic waits; each source and native
  // command retains its own in-flight guard, including after a UI deadline.
  document.getElementById("connection-banner")?.classList.remove("healthy", "unhealthy");
  setText("connection-title", "Reading ARE…");
  setSourceDiagnostic("product", "Reading", lastProductObservationAt);
  setText("connection-detail", lastProductObservationAt === null
    ? "Running a bounded local diagnostic" : "Checking again. Previous values are last seen until this read completes.");
  setText("diagnostic-issue-summary", lastProductObservationAt === null
    ? "Waiting for a product diagnostic." : "Checking again. Previous findings are last seen until this read completes.");
  setText("observed-at", lastProductObservationAt === null
    ? "NOT OBSERVED" : `Last observed ${new Date(lastProductObservationAt).toLocaleTimeString()}`);
  try {
    if (!invoke) throw new Error("Open this dashboard through the ARE desktop companion.");
    let snapshot;
    try {
      snapshot = await readObservation("get_snapshot");
    } catch (error) {
      if (!String(error).includes("ARE diagnostic timed out")) throw error;
      setText("connection-detail", "The first diagnostic timed out; retrying once. No current health is claimed yet.");
      setText("diagnostic-issue-summary", "The first product read timed out. A bounded retry is in progress.");
      snapshot = await readObservation("get_snapshot");
    }
    paintSnapshot(snapshot);
  } catch (error) {
    productObservationCurrent = false;
    const stale = String(error).includes("product.observation-stale");
    const incompatible = String(error).includes("product.observation-incompatible");
    const posture = stale ? "Stale" : incompatible ? "Incompatible" : "Unavailable";
    const banner = document.getElementById("connection-banner");
    banner?.classList.toggle("unhealthy", !stale);
    setText("connection-title", stale ? "ARE diagnostic stale"
      : incompatible ? "Product diagnostic incompatible" : "Product diagnostic unavailable");
    setSourceDiagnostic("product", posture, lastProductObservationAt, error);
    const failure = classifiedReadFailure('product', error);
    const detail = failure ? `${failure.meaning} ${failure.next}`
      : 'The product diagnostic could not be read. Raw error details are withheld; use Refresh view to reread this source.';
    setText("connection-detail", `${detail}${lastProductObservationAt === null ? "" : " Previous values are last seen, not current health."}`);
    setText("diagnostic-issue-summary", lastProductObservationAt === null
      ? "The product diagnostic could not be read; there are no current findings."
      : "The product diagnostic could not be refreshed. Findings below are last seen, not current health.");
    setText("observed-at", lastProductObservationAt === null
      ? "NOT OBSERVED" : `Last observed ${new Date(lastProductObservationAt).toLocaleTimeString()}`);
  } finally {
    productReadPending = false;
  }
}

function initialiseDashboard() {
  document.getElementById('verified-provider-history-read')?.addEventListener('click', () => void readVerifiedProviderHistory());
  const navStrip = document.querySelector?.(".nav-list");
  navStrip?.addEventListener("scroll", updateNavScrollControls, {passive: true});
  const syncNavigationViewport = () => {
    keepActiveNavVisible(document.querySelector(".nav-item.active"));
    updateNavScrollControls();
  };
  if (typeof window !== "undefined") window.addEventListener("resize", () => {
    syncNavigationViewport();
    window.requestAnimationFrame(syncNavigationViewport);
  });
  for (const [id, direction] of [["nav-scroll-prev", -1], ["nav-scroll-next", 1]]) {
    document.getElementById(id)?.addEventListener("click", () => {
      navStrip?.scrollBy({left: direction * Math.max(120, navStrip.clientWidth * .75), behavior: "auto"});
      updateNavScrollControls();
    });
  }
  updateNavScrollControls();
  document.getElementById("thread-page-next")?.addEventListener("click", () => {
    if (Number.isSafeInteger(lastThreadSnapshot?.nextOffset) && !threadObservationStale) {
      void refreshThreadSnapshot(lastThreadSnapshot.nextOffset, lastThreadSnapshot.snapshotDigest);
    }
  });
  document.getElementById("thread-page-prev")?.addEventListener("click", () => {
    if (threadPageOffset > 0 && !threadObservationStale) {
      void refreshThreadSnapshot(threadPageOffset - 32, lastThreadSnapshot?.snapshotDigest);
    }
  });
  document.getElementById("thread-page-reset")?.addEventListener("click", () => {
    requestThreadFreshStart();
  });
  setInterval(() => {
    expireThreadObservation();
    expireOtherObservations();
    refreshVisibleObservations();
  }, THREAD_OBSERVATION_MAX_AGE_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    expireThreadObservation();
    expireOtherObservations();
    refreshVisibleObservations();
  });
  for (const item of document.querySelectorAll(".nav-item")) {
    item.addEventListener("click", () => {
      clearEvidenceReturn();
      if (item.dataset.panel === "decisions") clearDecisionFilter();
      showPanel(item.dataset.panel);
    });
  }
  for (const link of document.querySelectorAll("[data-panel-link]")) {
    link.addEventListener("click", () => followPanelLink(link));
  }
  document.getElementById("diagnostic-back")?.addEventListener("click", returnFromEvidence);
  document.getElementById("decision-filter-clear")?.addEventListener("click", () => {
    clearDecisionFilter();
    document.getElementById("decision-live").hidden = true;
    document.getElementById("decision-empty").hidden = false;
    setText("decision-empty-detail", "Checking all recent gateway decisions.");
    void refreshDecisionSnapshot();
  });
  document.getElementById("decision-filter-back")?.addEventListener("click", () => {
    pendingThreadFocus = decisionFilter && {threadRef: decisionFilter.threadRef, consumerRef: decisionFilter.consumerRef};
    showPanel("threads");
  });
  document.getElementById("evolution-cycle-definition")?.addEventListener("change", paintSelectedEvolutionCycles);
  document.getElementById("evolution-signal-jump")?.addEventListener("click", () => {
    const heading = document.getElementById("evolution-signals-title");
    heading?.focus({preventScroll: true});
    heading?.scrollIntoView({block: "start"});
  });
  for (const choice of document.querySelectorAll("[data-skin-choice]")) {
    choice.addEventListener("click", () => void saveAppearance('skin', {skin: choice.dataset.skinChoice}));
  }
  for (const choice of document.querySelectorAll("[data-orb-placement]")) {
    choice.addEventListener("click", () => void saveAppearance('placement', {placement: choice.dataset.orbPlacement}));
  }
  document.getElementById("refresh")?.addEventListener("click", () => {
    void refreshSnapshot();
    const evidenceOpen = !document.getElementById("panel-diagnostics")?.hidden;
    if (evidenceOpen || !document.getElementById("panel-overview")?.hidden
      || !document.getElementById("panel-adapters")?.hidden
      || !document.getElementById("panel-threads")?.hidden
      || !document.getElementById("panel-evolution")?.hidden) void refreshAdapterSnapshot();
    if (evidenceOpen || !document.getElementById("panel-threads")?.hidden
      || !document.getElementById("panel-evolution")?.hidden) {
      void refreshThreadSnapshot(0, null, evidenceOpen || !document.getElementById("panel-threads")?.hidden);
    }
    if (evidenceOpen || !document.getElementById("panel-decisions")?.hidden) void refreshDecisionSnapshot();
    if (evidenceOpen || !document.getElementById("panel-evolution")?.hidden) {
      void refreshEvolutionSnapshot();
      void refreshEvolutionSignals();
    }
  });
  void refreshSnapshot();
  void refreshAdapterSnapshot();
}

void initialisePreferences();
if (document.documentElement.dataset.page === "dashboard") initialiseDashboard();
