# Native DSH owner to dashboard construction join

Construction evidence for U/P/D, completion snapshot121, 2026-10-08. The
[finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md)
and [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md)
retain35 obligations,11 decisions,12 frozen source documents and all seven UI
features. This witness does not qualify a release or activate Observe.

## Implementation and ownership

The existing desktop command now calls a shared production Rust projection.
Removing only that function boundary and its cfg(test) probe module reproduces
the previous entire Rust source exactly:166411 bytes, SHA-256
`ecb380fbdd2ffd4fdb863d44c432d23c68a66630e6747e1c4e53a018f4c86a91`.
The parser body, freshness checks,16KiB observation budget, transport launch and
environment-derived launch declarations are unchanged. See the
[Rust command and test-only probe](../src-tauri/src/main.rs).

The [optional browser observer](../scripts/test-dsh-owner-browser.mjs) feeds
actual authenticated DSH owner reads into the compiled Companion test executable.
The ignored cfg(test) probe runs the same projection used by the production
command, not a second parser. It accepts a closed bounded stdin envelope and
emits one machine-readable result. It is not a shipped command, endpoint,
AppHandle or model writer. The disposable probe child has no inherited managed
client launch declaration; no existing application environment is changed.

The observer serves the unchanged dashboard assets to Chromium. Only the
adapter invoke response uses the actual Rust projection. Tauri invoke transport
is simulated; other sources report not-configured. This exercises real DOM
validation, navigation, visible Refresh, source withdrawal, independent Codex
status and340px layout without inventing Codex observations.

The [native Host fixture](../../../packages/dsh-gateway-backend-adapter/test/web-host-owned-native-turn.test.mjs)
loads this observer only with explicit `ARE_DSH_COMPANION_BROWSER_JOIN=1` and
the ordinary finishing35 name filter. The default13 native variants remain
observer-free. The first local fixed-response model request is held only for
this opt-in join so the dashboard can observe a genuinely open native turn.
The optional observer path is resolved from fixed local path segments, following
the existing optional DSH-in-Core test pattern. Its sources are separately
hash-bound in the join result, not declared as mandatory serving dependencies.

## Actual seven-stage journey

| Stage | Native turn evidence | Selected source posture |
| --- | --- | --- |
| First Host, active | open; model entry retained, no later terminal | verified-at-read |
| First Host, completed | closed; terminal retained | verified-at-read |
| First Host, copied file drift | closed; terminal retained | unverified-at-read |
| First Host, copied file restored | closed; terminal retained | verified-at-read |
| Fresh resumed Host, completed new turn | closed; terminal retained | verified-at-read |
| Fresh resumed Host, copied file drift | closed; terminal retained | unverified-at-read |
| Fresh resumed Host, copied file restored | closed; terminal retained | verified-at-read |

All stages pass actual DSH -> compiled production Rust -> browser Adapters,
Threads and Evolution owner-feedback reads. Stable owner and plan identities
survive the changed Host epoch; each checkpoint identity is preserved exactly
from its own authenticated read. The observed plan-context digest is
`d2daabc9135ba690249812176610088f04471fc26ec1261a79d113892bfa816d`.
No current renderer asset changed during this witness.

The selected native test passed1/1:98374.281599ms; overall98673.667382ms.
The join reports67 checks,7 stages,0 uncaught browser errors. The active phase
is a held real native model entry, not an invented renderer fixture. This
proves one observed Host-owned Agent, not complete multi-Agent/per-browser
coverage or private model reasoning.

All35 obligations and11 decisions remain declarations,0 declared completed;
all12 selected source references are retained. Drift only touches a declared
copy in this fixture's disposable private home and is restored in finally.
The exact gateway and objective journal bytes remain unchanged during active,
drift/restoration and negative/recovery observation journeys. Reads make zero
extra model requests. Two local fixed no-tool replies cover the original turn
and a new continuation after actual ACK loss/fresh Host restart, with no old
prompt redispatch or external provider calls. Wire30429/30521 bytes remain
within32768.

Evolution displays the actual disabled-learning owner summary and binding,
not invented lessons, applied learning or an operational cycle. This ordinary
variant has learning disabled. Observe remains the selected first-release
default but this is not an Observe startup or semantic-interpreter proof.

## Refusal and recovery boundaries

Six synthetic negative derivatives of an actual authenticated read exercise
private plan data, malformed foreign thread identity, unknown source posture,
forged completion count, cross-source DSH activity and private Agent data.
Production Rust refuses each as incompatible; real DOM withdraws current
plan and owner-feedback claims. Negative timestamps alone are reset to now so
freshness cannot mask semantic refusal; no actual positive timestamp is changed.

A stale derivative is refused visibly. Oversized input retains the production
byte ceiling. A simulated observation-transport loss is shown as Unavailable
on Threads and withdraws earlier plan rows. Recovery uses a new authenticated
DSH read through Rust, not a rebased old response. This is not a real network
outage, native process-crash or installed WebView failure-recovery qualification.

## Failures encountered and regression evidence

An initial six-stage run reached actual native/Rust/browser observations but
failed the negative journey because it attempted to call an ES-module function
as a browser global. The final observer uses the shipped visible Refresh button;
no production global was exposed and no refusal assertion was weakened.

An over-parallelized run exceeded the240-second Host startup boundary under
observed WSL memory pressure. The parallel graph suite reported a static-import
parser failure; the93-file Core suite had15 failures,1 cancellation,1096 passes
and29 skips. Its stalled, precisely identified test-owned gateway worker was
stopped; no other process was signalled. These failed runs remain failed
evidence, not release passes. Final native and graph reruns were serial, with
unchanged admission/parser/startup limits.

The Core run also exposed a genuine packaging defect: a literal test import
pulled Companion into the DSH-only product closure. The fixed optional local
observer boundary keeps desktop files out of that distribution; its existing
product-closure regression passes. No product profile or closure validator was
weakened.

Final focused UI/finishing/managed-join/new-guard tests134/134,
752.686437ms,0 failed/skipped; counts overlap the broader Core suite.
Rust23 declared,21 passed,2 explicitly ignored probes,0 failed; execution0.00s.
DSH full installed-tree/restricted-Host graph regression8/8,
109609.227797ms,0 failed/skipped. Final Core/Codex93-file run uses concurrency2:
1141 declared,1112 passed,29 skipped,0 failed/cancelled,88359.597979ms.
No fixture deadline or product check changed to obtain that result.

All-three source/static-import checks pass:355/363/362 pins,186/190/190 modules,
568 literal local static imports each. Only the changed native-test pin and
resulting material digests were repinned. Replacing that pin with its previous
51822-byte/`fa3912123d527c6fdf8d016ba06e5a6964c76bdadc99d433740a36ac71e3bd0b`
identity exactly reconstructs all three snapshot120 materials. Optional dynamic
observer imports remain separately source-bound; static closure does not prove
dynamic/plugin ownership or serving-lock coverage.

Final source identities and CLI route/context/effect/continue receipts are
recorded in snapshot121. The compiled test binary is ignored build output,
not a committed release artifact.

## Scope and Open Questions

Fresh construction baseline:40 reads,1525252 bytes,PASS/not-qualified,
declared-source digest
`e5097e3f35de548444cb58f5b2af9573561c9a7afa6c29cbbf665b7605149e68`.
All12 frozen hashes match; five milestones remain OPEN. Observe is selected,
application disabled, semantic interpreter unselected, startup unqualified and
live activation unauthorized. Candidate020, real frozen plans, live profiles,
unrelated working-tree changes and archive data remain unchanged.

This closes the actual DSH owner -> shared production projection -> browser
construction join, including active-turn and refusal/source-loss visibility.
Installed AppHandle/command subprocess/WebView transport, physical interaction,
accessibility tooling, multi-Agent/multi-source coverage, seven full real-data
feature acceptance, Observe startup, operational Evolution, recovery/resources,
exact OS/version/composition and delivery remain separate required work.
A parser validates structure; it does not independently authenticate arbitrary
rewritten well-formed owner digests. The actual read's ownership comes from the
authenticated Host source, not a renderer label.

Task Session/Context Builder retained one exact9-file construction unit with
14 source-selector groups/280 selected-excerpt ceiling and nine obligations.
Prior implement-all authority and CAV2-D65 source-construction limits apply;
no delegation, live activation, GUI/installer launch, external spend or publish.
Continue B/D/C/P/F/E/U/R/O/S/Q/A across the whole product. Final security,
successor qualification and activation remain later separately evidenced steps.

