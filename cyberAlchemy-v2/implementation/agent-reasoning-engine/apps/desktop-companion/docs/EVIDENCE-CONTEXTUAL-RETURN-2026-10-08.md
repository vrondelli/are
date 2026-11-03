# Evidence contextual return

Status: source/browser construction evidence, 2026-10-08; not native or
installed-release qualification. Owner: Companion/read-model.
Parent acceptance: [finishing roadmap milestone 3](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md#milestone-3-complete-the-are-observatory).
Current evidence index: [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#u-contextual-evidence-return-snapshot-112).

## Gap and behavior

The existing thread-to-Decisions link correctly filtered by gateway epoch,
consumer and backend thread. But visiting Evidence and using its generic
Decisions source link cleared that filter and showed all recent consumers.
This lost the investigation context promised by the Evidence/Decisions briefs.

The [dashboard](../ui/dashboard.html) now provides one contextual Back button
when Evidence is entered through an exact source-explanation link. It remembers
the originating page and static keyboard trigger, not evidence, a transcript or
a navigation history. Returning preserves the current Decisions filter and
uses the existing bounded source reads, age checks and gateway-epoch guards.
For unchanged current decision identity, the existing disclosure preservation
keeps requested detail open. A missing or failed read does not restore old
current records; a changed gateway does not silently rebind the thread filter.

Back focuses the originating trigger when it still belongs to the page. If
that trigger was removed, normal panel-heading focus remains. Independent
navigation clears the origin; global Decisions and Evidence source-row links
retain their global semantics. Overview explanation links return to Overview,
even when they explain a different source's status. No ARE actions are added.

## Verification

- `node --test ui/dashboard.test.mjs`: 85/85, no failures or skips. Three new
  deterministic tests cover all allowed origins, exact focus, scoped filters,
  failed reads, changed epochs, removed triggers and independent navigation.
- The existing [browser journey](../scripts/test-navigation-browser.mjs), using
  installed headless Chromium and local mock desktop reads, passes 193 checks
  with zero uncaught errors. Added journeys include keyboard-scoped Decisions
  -> exact Evidence -> Back, retained open detail and filter, a 340-pixel
  viewport, changed-source refusal and five exact-origin returns. These are
  rendered browser checks, not a physical screen-reader or native IPC test.
- ARE root tests pass 162/162; repository finishing-baseline checks pass 4/4.
  The read-only inspector still retains all 35 obligations, 11 decisions,
  12 selected source-plan identities and five OPEN milestones, with no product
  qualification claim.

The frozen UX briefs and selected parent plans are unchanged. This dated note
records implementation evidence without invalidating their retained digests.
No desktop executable/installer was built or launched; no live learning/profile,
provider, authority, current chat, private journal or benchmark state changed.

## Open Questions

Exact-source native Linux/Windows interaction and assistive-technology
qualification, real-data joins for all seven destinations, installed lifecycle,
whole-product resources and final security/release remain with the parent
roadmap and [completion ledger Open Questions](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#open-questions).
