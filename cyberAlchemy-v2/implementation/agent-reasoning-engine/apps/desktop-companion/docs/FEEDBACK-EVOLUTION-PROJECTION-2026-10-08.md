# Feedback-to-Evolution projection visibility

Status: snapshot143 source construction and bounded qualification complete,
2026-10-08. Owner roles: learning/Evolution, adapter runtime and Companion.
Whole finishing goal and all five milestones remain OPEN. Authority effect: none.

Parent: [finishing ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).
Predecessor: [DSH source composition](../../../packages/evolution-runtime/evidence/DSH-GATEWAY-COMPOSITION-2026-10-08.md).

## Gap and bounded construction

Committed learning feedback could remain current when its separate candidate
inbox delivery failed. Earlier dashboard feedback counters did not expose that
distinction. A pending review is not proof of delivery to Evolution, admission
to a cycle, an active worker, an applied lesson or improved effectiveness.

The existing learning owner observation now optionally includes a closed
`are.learning-evolution-projection/v1` value. Its fixed source is `learning-owner`,
scope is `owner-feedback-transitions`, and authority effect is `none`. Current
delivery carries a bounded integer count of checkpointed owner-wide feedback
transitions. Disabled and unavailable delivery carry null counts. Unavailable
delivery has exactly one closed source-owned reason; private paths, text and
exception details are not accepted. Older observations without this field stay
compatible and display **not reported**, never invented zero or disabled state.
The Node owner digest binds the optional field. Rust and UI enforce its closed
shape and bounds; they do not independently authenticate or replay owner ledgers.

Read operations use the existing cached delivery disposition. They do not retry,
reconcile, write candidate files, start workers, trigger model requests or admit
cycles. The current count is retained delivery acknowledgement,not continuous
inbox-file integrity or worker health;the separate inbox observer owns read-time
file verification. A failed sink does not roll back committed learning feedback. DSH's
independent native feedback completeness failure withdraws any current delivery
claim as well as the outer learning claim. Owner startup can explicitly repair
missing projections through the existing checkpointed reconciliation path.

Both owners carry the field through their existing authenticated observations,
production Rust projection and the existing Threads/Evolution details. No new
polling endpoint or first-view control is introduced. Stale Codex evidence keeps
only a labelled last-seen status, not a current projection count. Counters remain
owner-wide, not per-thread, adapter aggregates or cycle counts.

Observe is selected for the first release but remains inactive here. Ordinary
startup and repository profiles remain disabled. The native Codex test derives
a disposable copy of the existing 0.162 candidate profile with only
`evolution_signals.enabled` changed to true, supplies a private inbox path, and
asserts the repository profile remains byte-identical. Semantic evaluation,
lesson application and live installation settings are not enabled.

## Qualification and retained failures

| Surface | Result |
| --- | --- |
| Fail-before new owner/Node/UI regressions | 0 pass / 3 fail,381.493634ms; optional observation/UI implementation absent |
| Focused pass-after | 3/3,639.960523ms |
| Final four-file Node replay | 139/139,10625.758873ms,0 skip/cancel |
| Production Rust unit suite | 30 pass / 4 intentionally ignored stdin probes; compile6.93s,test0.01s |
| Actual owned Codex0.162 -> production Rust -> headless Chromium | Final-helper PASS1/1,56667.571991ms suite/56365.621369ms test;167 checks,five retained stages,full35/11/12,two local responses,zero external/read-induced calls,page errors[] |
| Actual DSH -> production Rust -> headless Chromium | PASS1/1,63518.368997ms suite/63219.696083ms test;63 checks,nine stages,full35/11/12,three local responses,zero external/read-induced calls,browser errors[] |
| Final three-manifest source pins and literal-static closure | PASS;374/381/382 pins,205/209/209 modules,621 imports,3209936/3212227/3212227 bytes |
| Full physical package/runtime/graph replay | PASS10/10,83020.186095ms,0 skip/cancel;physical package/runtime/source53929.51016ms,restricted positive10008.381668ms,independent unknown-ingress refusal9634.615137ms within unchanged45000ms deadlines |
| Final adapter/profile/helper compatibility replay | PASS22/22,2432.726636ms,0 skip/cancel |

The first Rust compile failed because the new test used unqualified `Value::Null`;
the test was corrected to `serde_json::Value::Null`. The first native Codex launch
failed1/1,12559.189402ms with `gateway.evolution-signals-disabled`: the candidate
log flag was supplied with the unchanged disabled profile. This was a correct
dual-opt-in refusal, not a production bypass to repair. A private test profile
resolved the fixture mismatch; the guard and repository profile were preserved.

Two DSH native failures are retained: first1/1,49806.384615ms suite/
38347.375518ms test, because identical feedback resubmission was a native no-op
and did not attempt sink delivery. The fixture now genuinely edits the note;
only its one declared manifest row/material is rebound after terminal cleanup.
Second1/1,39343.404762ms suite/28627.148631ms test: actual source reported
unavailable delivery, but Evolution's asynchronous panel refresh had not painted
before assertion. The helper now uses its existing explicit refresh/two-frame
settlement after navigating to Evolution, as its ordinary journey already does.
No production source, assertion requirement or readiness deadline was weakened.
Third1/1,42733.346358ms suite/31582.891778ms test: both failure displays passed,
then the helper attempted to inspect the independent Codex-only cycle fixture
in a DSH-only join. Its existing Codex cycle byte-invariance assertion is retained;
the DSH branch asserts no such fixture is allocated. Two documentation patches
also failed before writes because their hunks were out of file order; the
correctly ordered patch applied. These remain test/tool diagnostics.
Fourth1/1,96813.111265ms suite/96086.383421ms test: fresh Host recovery and
candidate repair passed,then the fixture expected Observe policy refusal for
the now-superseded original feedback review. Native source ownership correctly
refused `dsh-learning.review-source-not-current`. The fixture now requires that
exact old-source refusal and separately constructs a review from the actual
latest retained source to require the unchanged Observe no-application refusal,
with source-byte invariance for both. No review admission rule was changed.

Earlier Codex pass1/1,62670.716913ms suite/62328.805356ms test used the earlier
helper;the final-helper replay above also passes. It recorded one typed
`windows-client.history-unavailable` runtime409 while the first turn was being
loaded,plus the browser's corresponding resource-console diagnostic. Page
errors remain empty,completion/rejoin/journeys pass. This is retained as a
bounded unavailable-history read,not relabelled as restart failure or erased.
Final helper guard6/6,230.534875ms;combined guard/static-import negatives16/16,
2746.866576ms preceded the source-specific fixture guard correction.

Capacity tests extend only their disposable inbox file to the existing16MiB
ceiling, commit actual owner feedback, and check that the dashboard retains
pending feedback while showing unavailable candidate delivery and no current
count. Reads preserve source/inbox bytes and provider request counts. Tests
restore the exact pre-fault prefix; fresh startup repairs missing checkpointed
transitions without redispatching the old conversation. This sparse invalid
capacity specimen is not qualification of a legitimately populated full ledger,
filesystem ENOSPC, durability under disk loss or resource budgets.

The owned Codex replay checks independent failure in both Threads and Evolution,
narrow340px bounds, fresh owner recovery, refusal to apply in Observe, exact
retained decisions, stopped-owner withdrawal and unchanged cycle source bytes.
The existing four ignored Rust stdin probes are exercised by the joined browser
harness, not counted as passing unit tests. Tauri invoke transport is simulated;
production Rust validation and actual owner reads are exercised. No native GUI,
installed artifact, Appearance interaction, Windows/macOS qualification or
exclusive control of this stock Desktop chat is established.

The final DSH capacity journey passes on the final canary material/helper. Actual
edited feedback preserves one pending learning review while delivery is unavailable.
Both failure displays fit340px. Fresh Host generation2 repairs the three distinct
pending/superseded/pending candidates,retains the exact pre-fault candidate prefix,
and never redispatches the old prompt. The original superseded review is refused
by source ownership;the current edited review is refused by Observe policy,both
without durable learning mutation. Exact native deletion creates the fourth
retracted candidate and clears pending feedback,with zero lessons/applications.
Both Hosts' read-time plan drift/restoration checks preserve source bytes and
use zero additional provider requests. Wire sizes30429/30521 remain within32768.

## Candidate source boundaries

Exactly seventeen authorized source/test/manifest/evidence paths. Four reviewed
changed source rows per candidate manifest: DSH learning owner and native test,
shared learning lifecycle and thread observation. No dependencies, pin counts,
runtime tuple, package digest, Loader/controller topology or bounds are changed.
Generation refuses drift outside this exact reviewed source set.

| Profile | Material digest |
| --- | --- |
| Read-only | 9cef2c6a88d5abbceb2a6d2322ca5f80313c539e2b9f3666d7da4752b7d8f3a5 |
| Host-owned | d98bb9e21c1723d5967eb462887aea9a403a6061b8041b3f05659f860bdf4f8a |
| Host-owned canary | ef62f9af57fb5fa8ef7c21be3a249f0050a51b01e3947af862462852d15fbc60 |

These are mutable construction candidates, not a frozen successor or release.
Physical graph replay passes on final read-only material;native DSH passes on
final canary material;direct source/closure checks pass all three. Package tuple
is unchanged:523 instances,25509 files,224470900 bytes,digest
924fe8d60574f53e5b78ce55d2b0f70f9f1ba014a6909cee5f3ef31e212db49a,
Node26.8.1/Linuxx64. Physical check duration includes multiple integrity/negative
checks and is not an individual startup or resource budget. All current143
qualification handles are terminal. Eleven edited code/test syntax checks,
exact seventeen-target whitespace and two local note links pass.
Snapshot142's initial parallel readiness timeouts remain historical failures;
no deadline was increased or resource explanation promoted to a proven cause.

## Task Session Result and context

Task-session/context-builder selected native-inline source construction and
disposable qualification, a deep bounded context pack of at most24 selected
source/contract/test files, no delegation or handoff. Playwright guidance informed
headless browser replay using the existing repository harness, not a new test
framework or native GUI. Preserve concurrent Auth/router/benchmark and private
state. No installation, activation, publication, new chat, external model call,
shared desktop launch or broad cleanup occurred.

Request70a receipt385565c1ef2697d014f855329b8e6ff3d3afd5b0193d179029b704ef1b4cf5f4;
context0f29675669575e5730798490c7e836809cc4eb97f382d707f078b2ffe906b5a1;
effect3cc862d2d102c31416c7939f865171a582364af1d804f03d77eca62f786c8ea0.
Prior user implement-all supplies the exact CAV2-D65 source boundary; CLI
evaluation grants no effects. An initial caller request incorrectly labelled
the carried explicit implementation objective inferred and was gated as Plan.
It was corrected under a distinct request ID before any mutation, without
changing routing rules or adding authorization. A truncated non-effectful context
result was reread with compact internal parsing. An initial direct-manifest
diagnostic wrongly expected an `ok/value` wrapper; the corrected check passed.
These caller diagnostics are not product outcomes.

Selected final source SHA-256 values, relative to `implementation/agent-reasoning-engine`:

| Source | SHA-256 |
| --- | --- |
| packages/codex-app-server-wrapper/src/interaction-learning-lifecycle.mjs | c3f462dbc2964085e02bab21d071db7c12ab52a9d4d25a9c040849e1360d1dbf |
| packages/codex-app-server-wrapper/src/thread-observation.mjs | 7a7690890c9a2bdfb0298665e3c094b2fe930299ed2f9d6a8e59da709da06e83 |
| packages/dsh-gateway-backend-adapter/src/web-owned-learning.mjs | add5ca54540b18371e5aaf50ccf4c2e734f08d7b882a64a13bcb27da12b373a9 |
| packages/dsh-gateway-backend-adapter/test/web-host-owned-native-turn.test.mjs | 76e37978fc49e0c51e8cdda704e7d2302abfdf64999bef623e3c7d8a2363eeb4 |
| apps/desktop-companion/ui/app.js | 05d2c4e28440e0239340ed52d4b782f992e05646e4ed06f0a367f8998df82513 |
| apps/desktop-companion/src-tauri/src/main.rs | 99ca6e968c3ab485b59686ee2fa341a1ca430900572a0bf000985441b79aa364 |
| apps/desktop-companion/scripts/test-observe-owner-browser.mjs | 9260684736d55b702f0db50a02cc05520a5730b0fc3b0a5ffb9633f74cb143af |
| packages/codex-app-server-wrapper/test/owned-observe-browser.test.mjs | 2a4c34dfafd949f8a2ca3a4d18f390e3a2557f69a52e1fe199e4eff86bd2ba6e |

Bounded completion0c2e3c8bcd6b98d16f49dd2c2e9e75ffcf62db8e2ab3bf89ed4541787f65895c;
continuation decisionc829f17fe36176b95483bd93ae9666bec0f861d711aca4498a43cce4904cbc27;
resulta36785945ba17ed6455ceced005cc2fc63c0768194eff68b8ed614059e54acee.
CLI exit3/admissible consequence gate,not activation or engine failure. This
bounded source/read-path unit is completed with continuation_required:true;
the whole finishing goal stays active. Selected next option retains the full
plan and investigates operational Evolution provenance under a fresh exact
source boundary,not a replacement plan or assumed cycle/provider activation.

## Open Questions

- Healthy non-fault DSH inbox startup/restart production cases remain snapshot142
  evidence,not rerun as an entire production CLI suite in this unit.
- Qualify actual native/installed seven-destination journeys, Appearance,
  accessibility, startup/freshness/CPU/memory/state-growth budgets and OS scope.
- Complete operational Evolution cycle execution and semantic attribution;
  recorded candidate delivery alone establishes neither.
- Preserve the parent roadmap's remaining release/package/security decisions,
  successor review and separately authorized delivery/activation. No milestone
  is closed by this observation field or these local tests.
