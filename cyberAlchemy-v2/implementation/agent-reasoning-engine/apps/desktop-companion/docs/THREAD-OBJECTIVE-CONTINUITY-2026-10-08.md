# Threads objective continuity construction

Status: source/browser/native-bridge construction, 2026-10-08; not installed
qualification or activation. The frozen [Threads UX brief](ux/THREADS.md) and
[whole UI plan](WHOLE-UI-IMPLEMENTATION-PLAN.md) remain unchanged. This dated
note explains the implementation increment, not a replacement plan.

## User reading

An observed Codex gateway backend-thread card now shows retained objective
continuity beside its independent model-turn phase and declared plan progress:
`Objectives · 1 active · 2 suspended`. The accompanying sentence explicitly
distinguishes interpretation from running turns and completed work. A completed
model turn does not complete the retained objective. A suspended objective does
not establish a running, paused, or recoverable model turn.

The card's existing protocol/evidence disclosure contains the objective state,
observation, and optional requirement-continuity digests. It contains no objective
description, requirement text, objective ID, transcript, source path, consumer
identity, or hidden model reasoning. No additional control or mutation is offered.

## Owning read path

1. The shared [objective lifecycle](../../../packages/codex-app-server-wrapper/src/objective-session-lifecycle.mjs)
   reads its validated retained state, thread binding, and requirement-continuity
   maps. `observeThread` does not interpret a request, append a journal event,
   reseal a checkpoint, call a provider, or read another file.
2. The [Codex facade](../../../packages/codex-app-server-wrapper/src/objective-lifecycle.mjs)
   exposes that read to the wrapper. One unique retained consumer/scope binding
   must match the exact raw backend thread; competing scopes return unavailable.
3. The [wrapper projection](../../../packages/codex-app-server-wrapper/src/thread-observation.mjs)
   checks the closed summary, content digest and exact private thread binding
   before the gateway hashes identities. The gateway includes the summary in
   its snapshot digest, so objective changes invalidate existing pagination.
4. The authenticated Node reader rechecks the closed digest-bound record. The
   Rust bridge and UI validate its closed shape, bounds, and state relationships;
   they rely on the Node read for content-digest verification, not a new signature
   or authentication guarantee.
5. The existing source/freshness watchdog withdraws current objective counts
   while a read is pending, stale, incompatible, or unavailable. Historical rows
   remain inspectable without presenting old digests as current owner evidence.

The closed `are.objective-continuity-observation/v1` record distinguishes:

| Posture | Meaning |
| --- | --- |
| Missing/null | Older or unsupported owner; not reported, never zero. |
| Disabled | Objective interpretation is disabled; counts/digests are null. |
| No records | Enabled owner has no retained interpretation for this thread; zero counts, null state. |
| Unavailable | Ledger fault or ambiguous owner binding; counts/digests are null. |
| Observed | Verified retained state with active count 0–1, suspended count 0–16, and optional exact requirement-continuity digest. |

The suspended limit comes from the owning objective-state contract. These are
content-free products of explicit interpretation, not a chain-of-thought feed.

## Resource and compatibility boundary

Paging stays at 32 backend threads. Thread reads alone now allow at most 128 KiB
through Node and Rust, with unchanged bounded timeouts. A fully populated old
32-row page already measured 65,041 bytes before this increment; preserving all
rows and their independent learning/plan/recovery evidence needs the larger
finite ceiling. Tests exercise a rich page above 64 KiB and reject a response
above 128 KiB. Other read limits and live profiles are unchanged.

The new field is optional within the existing gateway/Companion observation
schemas. Malformed supported records refuse the read; omitted legacy records
remain explicitly unreported. Shared DSH graph manifests repin only the five
changed existing Codex/shared-runtime selectors, without new modules/imports or
changes to DSH serving/ingress claims.

## Evidence and claim ceiling

The [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#up-thread-objective-continuity-projection-snapshot-114)
owns exact terminal test results, current source identities, and route receipts.
Coverage includes real owner transitions, file-backed restart, requirement
continuity, checkpoint fault, competing scopes, private association, digest
tampering, authenticated disposable socket paging, UI source failures, native
Rust assertions, and the real headless Chromium navigation/narrow journey.
Fixture/browser/native-function passes are not disposable installed release
acceptance or an end-to-end live native client-to-Companion demonstration.

## Open Questions

The existing [finishing ledger questions](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#open-questions)
retain ownership. This view still lists only backend threads with recoverable
reasoning rows, not every objective-only interpretation or recognizable host
task. Full Codex interpretation/plan-head parity, all side-question/transitions,
DSH parity, installed real-data joins, native accessibility, recovery/resource
qualification, operational Evolution, and final release remain open. Observe
is the selected release default, not activated here.
