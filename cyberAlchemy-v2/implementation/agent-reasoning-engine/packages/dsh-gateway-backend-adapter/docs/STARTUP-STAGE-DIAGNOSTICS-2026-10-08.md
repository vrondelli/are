# DSH startup stage diagnostics

Date: 2026-10-08. R/O source-construction evidence; authority effect none.
Parent: [whole finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md)
and [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).
This unit preserves 35 obligations, 11 decisions, 12 frozen sources, seven UI
destinations and B/D/C/P/F/E/U/R/O/S/Q/A. All five milestones remain open.

## Change and meaning

The launcher previously exposed three broad startup labels. Native DSH module
resolution/import ran before its structured failure handler, and a failure after
resource allocation could be obscured by cleanup. The launcher now enters fixed
stage labels at the corresponding lifecycle operations and retains the original
failing stage separately from cleanup. Native DSH resolution/import is inside
the structured startup handler, after argument/input/profile selection.
Static ARE imports still occur before that handler. This is not a guarantee
that every module-loader error is structured, nor an integrity-before-import redesign.

Successful startup and shutdown emit at most 21 stderr records, in this order:

```text
validating-arguments -> validating-input -> loading-native-runtime
-> loading-manifest -> verifying-pinned-graph -> verifying-runtime
-> verifying-source-pins -> verifying-static-imports
-> verifying-installed-packages -> building-source-index
-> pinned-graph-verified -> preparing-gateway -> reading-resume-checkpoint
-> building-host-overlays -> starting-restricted-host
-> configuring-observation -> binding-workspace -> resuming-sessions
-> ready -> stopping -> done
```

The optional trusted verifier callback reports its four actual validation stages.
A runtime mismatch stops at verifying-runtime: later source/package reads do not
run. No callback can make a failed validation successful. Existing source pins,
literal static import closure, complete installed-package checks, four-worker
hash bounds and qualified serving-graph admission remain required.

The existing are.dsh-web-host-startup/v1 schema and three broad labels are kept,
with additive sequence, elapsed_ms and previous_phase_ms fields. Elapsed timings
use a monotonic clock; no estimated percentage or ETA is supplied. Entering a
stage means its operation is being considered, not that it passed. In particular,
configuring-observation and resuming-sessions can have no selected endpoint or
sessions. The separate stdout ready/qualified receipt remains the readiness evidence.
The existing stdout ready/stopped shapes and shutdown/ownership timers are unchanged.

No heartbeat, diagnostic log file, cache, retained history, background polling
or new control endpoint is added. The helper retains one primary failure and
bounded cleanup metadata. It refuses unknown, repeated or backward phase labels,
invalid clocks and backward clock samples. A synchronous diagnostic sink error
does not skip validation or cleanup.

## Failure boundary

Source281 additionally distinguishes an owner-stopped startup as
`are.dsh-web-host-start-interrupted/v1`, retaining the same primary phase/cleanup
metadata plus the closed `stop_reason` (`signal` or `parent-disconnected`). Signal
interruption is exit0 only when cleanup is not-started/completed; failed cleanup
or parent loss remains nonzero. The original failure schema is unchanged for
ordinary failures. This is source/offline evidence, not new native acceptance;
see [cleanup source281](../../../apps/desktop-companion/docs/MANAGED-CHILD-CLEANUP-2026-10-11.md)
and its Open Questions for native force-exit/non-cooperative cleanup limitations.

The final are.dsh-web-host-start-failure/v1 record retains the first failure's
phase, elapsed_ms and phase_elapsed_ms, plus cleanup_status
not-started/pending/completed/failed and a separate cleanup_reason.
Only exact closed reason codes are copied. Missing native-module and input
filesystem codes are classified only in their relevant phase. Unknown payloads,
paths, tokens, stacks and throwing accessors become dsh-web-host.stage-failed.
The classifier reads each error field once: a regression first reproduced a
mutable message accessor leaking its second private value, then passed after repair.
The failure record grants no authority and does not imply that cleanup succeeded.

These claims apply to the new diagnostic/failure records, not every native DSH
log or all existing stdout. Native login URLs and legacy stopped-record errors
are separate surfaces; this unit is not a whole-product secrets/security verdict.
It also does not resolve the historical snapshot126 readiness timeout's cause.

## Verification

All commands ran against the unchanged identities below, except the explicitly
historical RED and initial small-fixture runs. No live user state was read or changed.

| Check | Result / scope |
| --- | --- |
| Original diagnostics tests | Three RED failures before implementation, then passing; historical preparation |
| Mutable error accessor | RED1/1,350.498441ms; then PASS |
| Final focused diagnostic tests |6/6,0 failures/skips,1059.795429ms; ordering/bounds/timing, first-error cleanup, safe classifications, actual argument/input CLI failures, sink/clock refusal, accessor and verifier refusal |
| Initial CLI lifecycle before full fixture |9/9,192120.901171ms; useful small-fixture evidence, not the whole finishing selection |
| Current complete CLI suite |11/11,0 failures/skips,165489.706698ms |
| Current CLI default-off / Observe |78507.620327ms /80154.060722ms; each uses full35/11/12, two real Hosts, authenticated session creation/read, clean release-index restart and all21 stages per Host; no model prompt |
| Complete graph suite |10/10,0 failures/skips,123199.712732ms; full runtime/pin/import/package integrity and independent unauthorized-registration refusal |
| Graph disposable positive / refusal |16064.734704ms /14537.481755ms |
| Actual gateway loss |1/1,79102.610504ms total; unclean stop, no release index, replacement refuses unreleased native session |
| Dashboard and Observe guard |95/95,0 failures/skips,1307.911428ms |
| Finishing baseline |36/36,0 failures/skips,833.117409ms |
| Current Observe owner -> Rust -> Chromium |1/1,105136.597974ms test /105847.864127ms total,51 checks/nine ordered stages,0 page errors; actual owner/production Rust/browser, simulated Tauri invoke, installed native UI false |

The current native Observe journey preserves all35/11/12 through lost ACK and
fresh Host generation2, without old-prompt redispatch. Feedback remains pending
across restart, then is retracted. Both Hosts preserve verified/drift/restored
source reads and exact owner-journal bytes through the read joins. Three local
fixed-response model requests,zero external; observation makes zero model
requests, with zero retained lessons/dispatched/evaluated applications. The
dashboard actually renders the bounded owner-derived state and Observe feedback;
it does not expose hidden chain-of-thought. Shipped UI, Rust, shared browser
helper and compiled Rust probe hashes match snapshot127's unchanged identities.
This is not installed WebView/native accessibility or all-seven joined acceptance.

Local timings are samples with concurrent disposable tests, not cold-cache
benchmarks, accepted resource budgets, deterministic restart reliability or OS SLAs.
The full package digest is unchanged:
924fe8d60574f53e5b78ce55d2b0f70f9f1ba014a6909cee5f3ef31e212db49a
(523 package instances,25509 files,224470900 bytes).

## Source identity and reproduction

Exactly eight write targets: existing launcher, verifier, CLI tests, three graph
manifest projections, this note and ledger. No new runtime/profile/choice or
frozen parent-selection bytes changed.

| Source | Bytes | SHA256 |
| --- | --- | --- |
| bin/are-dsh-web-host.mjs |24557|f0d889ec8ec6ac9e1cab1c17828a9dddf935e1631d0811c48c571d537ffcbf46|
| src/dsh-graph-manifest.mjs |57422|4bd3dc4c204d0179d4d02787d569389a475b877deb2b07397cad7c55c2ed08d4|
| test/web-host-cli.test.mjs |36687|17027766738d12908b1132088c6866900291e9e3f03e7e2bf1c2f9b75c9acb19|

All three source-pin/static import checks pass:355/363/362 pins,
186/190/190 modules,571 literal local imports each,2880554/2882845/2882845
closure source bytes. The extra literal edge is the verifier regression test.
Only the three exact byte/hash rows and material digest changed per manifest.
Restoring their exact snapshot127 rows reproduces both each prior complete
material digest and whole JSON SHA256, not merely the changed selectors.

Current material digests:

- Read-only: fb22138f231b0259ac0fdd29598842c7ba0fd1d16cc27272790624940f08f5e0.
- Owned canary: 57002e7d6989eda7f043fbc0eb5dc8ebe5d7fcbba3cfda3103c81e549b9e53ed.
- Owned: 8cce4c0eb9248761b40b671574a0af2a588b097b52c5c529e47c7454329e9e44.

Current finishing inspection is PASS/product_qualified:false,40 source reads,
all12 frozen hashes matching,35/11 and five OPEN milestones. Declared source
digest3fa966ff3d6af42fbe37130cdf4ab8960297e76eb1240dcee830b4165d2e4fd2.
Structural integrity alone does not establish installed serving control.

From the checkout root:

```bash
node --test implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter/test/web-host-cli.test.mjs
node --test implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter/test/dsh-graph-manifest.test.mjs
node --test implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter/test/web-host-cli-gateway-loss.test.mjs
node --test implementation/agent-reasoning-engine/test/finishing-baseline.test.mjs
```

For the existing native/browser join, use the repository desktop toolchain and
installed Playwright/Chromium with ARE_PLAYWRIGHT_ROOT, ARE_CHROMIUM and
LD_LIBRARY_PATH selected; run web-host-owned-native-turn.test.mjs with
ARE_DSH_COMPANION_BROWSER_JOIN=1 and the exact test-name pattern
'with native Observe feedback across restart and retraction'.

Task-session/context-builder scoped this unit with six covered obligation groups,
standard compact context and no fallback exploration or delegation. Native-inline
CAV2-D65 construction under prior implement-all; CLI receipts grant no effects.
Playwright reuses the existing browser join, not an installer/native GUI.
No commit/push, activation, new Desktop chat/message, paid provider or broad
cleanup. Only uniquely test-owned temporary state/processes are closed/removed.
Concurrent Auth/router/benchmark work is preserved. Experiment harness is not
applicable to this product-source unit; no sigil lifecycle is being promoted.

## Open Questions

Whole roadmap/ledger remain the question owners. Needed beyond this unit:
retained-state/load/startup reliability, total-stack numeric CPU/memory/startup/
freshness/storage budgets, current-source Linux/Windows installed lifecycle and
all-seven native/accessibility journeys; semantic interpretation/rejection,
multi-adapter/Agent composition, operational Evolution validators/bounds,
continuity failure/recovery, retention/rollback and release artifact closure.
The finite diagnostics do not provide operator repair controls or prove recovery
under power loss/disk full. Static ARE import failures, native logging, integrity
ordering and complete secrets handling remain separate qualification surfaces.
Observe is selected/inactive; ARE-owned Codex first, stock Desktop separately
qualified; TUI discontinued, security last, Q qualification/A activation separate.
