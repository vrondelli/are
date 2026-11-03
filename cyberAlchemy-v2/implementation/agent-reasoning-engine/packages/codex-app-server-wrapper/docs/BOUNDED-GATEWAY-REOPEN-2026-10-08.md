# Bounded retained gateway journal reopening

Working-tree source-construction evidence for finishing snapshot129, verified
2026-10-08. Parent: [whole finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md)
and [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).
All35 obligations/11 decisions/12 frozen sources/7 UI destinations and tasks
B/D/C/P/F/E/U/R/O/S/Q/A remain in scope. All five milestones remain OPEN.
This is not installed qualification, release activation or a whole-product budget.

## Finding and construction

The shared [file store](../src/gateway-session-store.mjs) already checked its
configured `maximum_bytes` on append and compaction, with a16MiB default and
minimum1024 bytes. Reopening previously used unbounded `readFileSync` before
decoding/JSON parsing/replay. Oversized retained input could therefore bypass
that existing physical-byte budget at startup. Both persistent Codex and DSH
gateway paths use this store; this is not an adapter-specific policy change.

The private reader now opens one descriptor, checks its regular-file type and
physical size against the existing configured ceiling before buffer allocation,
reads at most64KiB per call, and handles legal partial reads. A one-byte EOF
probe and a second descriptor stat detect growth, truncation and observed
metadata changes before decoding or replay. The descriptor closes in `finally`;
the existing failed-startup path releases its acquired writer lock.

Oversized input or growth beyond the ceiling returns
`gateway.session-store-byte-limit`. Growth within the ceiling, an early EOF or
observed metadata change returns `gateway.session-store-read-changed`.
Non-regular input returns `gateway.session-store-file-type-invalid` after open.
Empty files and exact-ceiling files remain accepted. Physical UTF-8 bytes, not
JavaScript string length, determine the input bound. Existing decode, newline,
JSON/hash/sequence replay, append, compaction and writer-lock policy remain.

The reader does not truncate, compact, retry, repair, discard history or dispatch
anything. An unfinished retained dispatch remains `outcome-unknown`; readable
retained deliveries remain present. In mutation tests, only the deliberately
external test mutation remains: refusal itself does not rewrite the journal.

## Verification

[Seven focused tests](../test/gateway-session-store.test.mjs) pass7/7,
3023.253626ms: pre-read oversized refusal, Unicode physical counts, exact and
empty boundaries, partial reads across a greater-than64KiB file, and growth,
within-budget growth, truncation and same-content rewriting during read.
The partial-read fixture retains66 events/64 deliveries and one unknown request.
Instrumented subprocesses verify finite requests, all tracked descriptors closed,
writer lock missing and unchanged bytes except deliberate test mutations. No
production injection hook was introduced.

| Current terminal check | Result |
| --- | --- |
| Shared store, conversation binding, managed learning and wrapper |158/158,89079.398631ms |
| Dashboard/Observe guards plus finishing baseline |131/131,2935.284047ms |
| Complete installed DSH graph/runtime suite |10/10,240289.335454ms |
| Actual owned Codex Observe browser journey |1/1,79753.522095ms total,78695.495665ms test;31 checks/five stages |
| Actual DSH Observe restart/retraction browser journey |1/1,143605.573755ms total,142869.758661ms test;51 checks/nine stages |
| Three source-pin and literal-local static closures |PASS355/363/362 pins;186/190/190 modules;571 imports each |

Total301 tests and82 browser checks, zero failures/skips/cancellations in the
named terminal runs. The seven focused tests are included in158, not added again.
These are selected proofs, not all possible profiles, stressors or failure modes.

The shared managed-learning suite starts actual `codex-cli 0.162.0-alpha.2`
three times (Observe, Observe restart, off) in private disposable state and
`CODEX_HOME`, with zero model requests. Its source profile remains unchanged.
The owned Codex browser journey records pending feedback, restarts, dismisses
it and continues without replaying the old prompt. Its two model calls use
only a local fixed-response provider; applying is refused without journal writes.

DSH retains the whole35/11/12 fixture across ACK loss and fresh Host generation2.
Its current model-context sizes30429/30521 bytes remain within32768. Pending
Observe feedback survives restart and is retracted; retained lessons and
evaluated/dispatched applications remain zero. Three local fixed-response model
calls, zero external. Verified/drift/restored reads on each Host leave exact
owner journal bytes unchanged and make zero provider calls. The graph suite
also exercises an independent fresh Host unauthorized-registration refusal.

Both browser joins use actual authenticated owner reads, the production Rust
projection and installed Chromium. Tauri invoke transport is simulated,
`installed_native_ui:false`, errors empty. They are not installed Windows/Linux
WebView, floating-window or composed all-seven-destination acceptance. UI/Rust/
browser helper/compiled-probe identities match snapshot128; none changed here.

Initial RED5/5 included two actual byte-limit acceptance defects and three
draft-probe failures, not five independently established product bugs. The
first patched run2/5 exposed probe instrumentation of module-loader reads and
mutation before the target reader. Import-before-hook and target-descriptor
tracking repaired the tests, not admission. The next4/5 run exposed the test's
own truncate descriptor; requiring every opened descriptor closed corrected
that accounting. Adding within-budget growth and rewrite yields final7/7.
A separate verification script initially asserted nonexistent result `status`;
rerunning against the real `ok` field passes. No verifier/source policy was
changed to conceal these harness mistakes.

## Exact identities and projection

Shared source81845 bytes,
SHA256 `7b84904d62a4f3e49650b6314406dd4d30e204e6ed0dad3fdfabfdb359082e0a`.
Shared test124926 bytes,
SHA256 `c964075c18e85e7f6d80a42d3ba51a3ace29876d5452f6563e2286d6895aceae`.
Only the existing shared-source row and consequent material digest changed in
each of the three DSH manifests. Restoring that prior row in memory reproduces
each snapshot128 material and whole pretty-JSON SHA256, proving no unrelated
pin change in this unit. Source/import totals2882025/2884316/2884316 bytes.

Current materials: read-only
`042303844b6dd0be81071408d99a02c49b60200ba8c813657d8645aed7c703ac`;
canary `e77c69685a46711c32c06d8e8d873424597922e0d2a4dd2e217033aa5e663db2`;
owned `f1a865ed0fda14de8fa09a40a672e600df0a5c0bd98c5b2a452ecaf14b0ae58f`.
Installed package digest remains
`924fe8d60574f53e5b78ce55d2b0f70f9f1ba014a6909cee5f3ef31e212db49a`,
523 package instances/25509 files/224470900 bytes. Closure proof is literal-local
static ESM only; it does not establish dynamic/plugin edges or serving ownership.

Current finishing inspection PASS,40 source identities/all12 frozen parent
hashes match,35 obligations/11 decisions/fiveOPEN, `product_qualified:false`.
Declared source digest
`6cb8c4ec0036130d189fd0a5bccb50a1a9902e2c4670af78fda93f3b53b864d6`.
Observe remains the selected inactive release default, interpreter null and
qualification unqualified. No profile/choice/frozen parent selection changed.

## Context, authority and Open Questions

Task-session/context-builder selected a standard compact pack with six covered
groups and strictPASS: whole baseline, existing physical budget, replay/cleanup,
isolated refusal/continuity tests, exact pin restoration, and current native
regressions. Native-inline CAV2-D65 under prior implement-all; no delegation or
fallback search. Playwright reused existing joined harness/browser; no compiler,
browser, plugin or new dependency installed. No experiment/sigil promotion.
Exactly seven write targets: shared source/test, three existing manifests,
this note and the ledger. Request
`are-clear-roadmap-20261008-implementation-49-bounded-gateway-reopen-exact`;
receipt `9e48f05c9ff183f49c6d6291e26a7c01add7c29254c21762444def502dccf01a`;
context `b167c9e8abaeb5ba59da01dd59727ad9e0ce1ac29db9d046fd9796eb3130ede3`;
effect `cff499833d69677aa22a95db30e5adab192bc901b75dd02c357a4a72c081c9e0`.
CLI grants no effects. No commit/push, activation, install, native GUI, Desktop
chat/message, external provider, live user-journal change or broad cleanup.
Only uniquely test-owned temporary resources close/remove; unrelated dirty
Auth/router/benchmark work is preserved.

The roadmap/ledger own unresolved release criteria. Specific remaining gaps:

- [Reasoning-state verification](../../reasoning-state-runtime/index.mjs)
  independently reads its file unbounded; its current API has no selected input
  ceiling. This unit does not invent that policy or claim to bound every ledger.
- Raw input allocation is bounded by the configured ceiling plus a one-byte
  probe, not total heap: decoded strings, parsed objects and replay still use
  additional memory. Replay/append CPU growth and numeric total-stack budgets
  remain unqualified.
- Descriptor metadata checks do not prove adversarial same-size/same-metadata
  mutation resistance, FIFO-safe open, symlink/path-substitution protection or
  a complete security race protocol. Final security remains separately scoped;
  existing permission/ownership safeguards are not removed.
- Windows physical filesystem behavior, installed seven-feature native
  acceptance, general semantic interpretation, operational Evolution, complete
  recovery/retention/rollback and supported OS/resource targets remain open.

No universal startup reliability/load/SLA claim follows from these timings.
Qualification Q and activation A remain separate. The whole goal stays active.
