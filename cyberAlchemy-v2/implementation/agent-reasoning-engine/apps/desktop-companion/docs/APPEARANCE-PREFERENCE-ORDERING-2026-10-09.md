# Appearance preference ordering and browser evidence

Status: snapshot168 working-tree construction evidence, 2026-10-09. Native,
installed and whole-product acceptance remain open. The
[finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md)
owns the complete product scope; this is one UI child unit, not a replacement plan.

## Gap, repair and trade-off

The [Appearance UX state contract](ux/APPEARANCE.md#state-contract) owns the local
preference journey. Previously, separate skin and placement handlers could issue
overlapping native writes. A delayed initial preference read could also repaint
a newer confirmed local choice when live preference events were unavailable.

The [shipped dashboard source](../ui/app.js) now allows one outstanding Appearance
write at a time. All skin/placement controls are disabled while the reply is
pending, with a local explanation and reopen guidance. Other dashboard navigation
remains available. There is no write queue, timeout, cancellation or guarantee
that an unresolved native operation has stopped. A never-returning operation
continues to hold this window's Appearance write barrier.

Confirmed skin and placement applications advance independent revisions. An
initial read may paint a field only if its captured revision is still current
and no live event has superseded it. Invalid values do not advance a revision.
An unconfirmed save keeps the last displayed confirmed choice and uses the
existing local unknown-outcome message; it does not claim native rollback or
expose raw exception text. These changes do not alter ARE settings, routing,
authority, Evolution or chat ownership.

This is dashboard-window serialization, not global/native transaction isolation.
The native preference commands, other windows and the orb are unchanged.
OS/compositor input, actual preference durability and multi-writer native races
are not proved by the synthetic bridge used below.

## Actual verification

The new [headless browser script](../scripts/test-appearance-browser.mjs) drives
the actual HTML/CSS/JS through the cached Playwright CLI, with a temporary
127.0.0.1 server and a synthetic Tauri preference bridge. It launches an isolated
headless Chromium session, never connects to shared browser sessions, and closes
its own browser/server. Only its owned temporary configuration is removed;
generated evidence is retained under ignored `output/playwright/ux-validator/`.

- Normal launch first failed before loading the UI: Chromium could not load
  `libnspr4.so`. That is not an Appearance regression result.
- Using the already-existing process-local library overlay, the original
  dashboard failed the pending-write control check. Retained red evidence:
  `output/playwright/ux-validator/are-appearance168-bgPUNT/`.
- Repaired dashboard: confirmed Cobalt is not overwritten by the held startup
  read; concurrent placement requests are prevented; confirmed placement is
  selected; a rejected skin write restores enabled controls without painting an
  unconfirmed choice or exposing the synthetic private exception.
- All seven destinations respond to keyboard Enter and focus their named panel
  heading. At width340, measured document width is340; no journey page error.
- Final CLI run: PASS, Chromium155.0.8059.12, with ARIA snapshots, DOM control
  state JSON, measurements, console/network captures and screenshots in
  `output/playwright/ux-validator/are-appearance168-I1D41o/`.
- Interaction ZIP:28 entries,1498199 uncompressed bytes,1139988 archive bytes,
  SHA256 `20d4079ffed270629a88641e0c9f2e2bf04a0d259901e8224aa8fe57fdf0fce1`.
  Independent ZIP decoding matches every entry byte-for-byte to the captured
  raw trace; metadata size/count/hash agree. No tooling was installed/downloaded.
- The existing full navigation browser regression also passes254checks with zero page
  errors on this dashboard source. Its final result is retained as
  `navigation-regression.json` in the same evidence directory.
- Baseline plus native finishing-supplement tests:46/46pass,0skip/fail/cancel,
  6338.912534ms. Both modified JavaScript entry points pass syntax checks.

The first supplement regression run was45pass/oneFAIL because its expected byte
count was a historical659356, not current666056. Only818 of the6700-byte delta
is this dashboard edit; earlier source changes account for the rest. The
[test](../test/package-finishing-evidence.test.mjs) now independently derives
missing sources from the owner's allowlist minus the generic source closure,
and verifies each path, actual byte length and SHA before checking the total.
The fixed17/40/12 source counts, prohibited paths, collision/redirect refusal,
physical isolated bundle and size/same-size corruption checks remain intact.
No historical artifact receipt was rewritten to hide source drift.

## Reproduction and claim ceiling

Supply existing `ARE_PLAYWRIGHT_CLI`, `ARE_PLAYWRIGHT_ROOT` (cached Playwright
core), and `ARE_CHROMIUM`; then run `node scripts/test-appearance-browser.mjs`
from this Companion directory. The root is used only for offline trace ZIP
tooling, not as a production dependency. This WSL run additionally uses the
existing `/home/vlad_/.cache/ms-playwright/user-libs/usr/lib/x86_64-linux-gnu`
as process-local `LD_LIBRARY_PATH`. It is not normal-host loadability proof.
The CLI runs with npm offline and no update notifier; no temporary compiler,
host setting or package installation is introduced.

UX evidence mode:validate-interface/report. Source card:the frozen Appearance
state contract. Deterministic project state checks are regression gates, not a
promoted reusable UX validator or universal UX/WCAG score. One narrow screenshot
was visually inspected:the panel is rendered, choices and local recovery message
are visible, and no blank window is shown in that fixture. This is not subjective
usability, contrast-ratio, screen-reader, physical-pointer or native-GUI proof.
Those residues remain explicit in `residue-ledger.yml`; reusable validator
calibration/promotion is not claimed. Independent late-placement startup
reproduction remains additional coverage, not a result of the skin-only probe.

## Current identities and whole-product continuity

| Source | Bytes | SHA256 |
| --- | ---: | --- |
| Dashboard JS |193878| `4b5af948569b64f1126b6685eec2cc70d4c1f439e9d59a2dda8245406eb11f3c` |
| New browser harness |12994| `73711e8eb4b75a3436f475ba4263e76fb521efad614726665bdeddfbbb19440a` |
| Supplement test |6626| `470dbb7b9922069099bfdffd5021f79b1793561fd11c684c78c22daaea3a676d` |

CSS, HTML, native Rust, frozen plans and candidate selections are unchanged.
No DSH graph manifest selects this dashboard file; no pin/material repin occurs.
Generic closure:913files/13113105bytes, digest
`2740e6ab2e9f7021062fedf98f8f9d16b16ad53515b6fd7ef46b9084baa51ac7`.
Current40-read finishing digest:
`c452472294d4493aa317791655add81bda4d405246bbe865326754a7c6a0dd45`.
Supplement17files/666056bytes, digest
`967dd9998f8e51991ee77ff1e97bd9a2e81b77644452cfbca06cab396c4b4732`.

All35obligations/11decisions/12frozen selections/7destinations/fiveOPEN milestones
remain. Observe is selected but inactive. Evolution validates supplied evidence
first; automatic research, upgrades and lesson application remain disabled.
Stock Desktop stays separately qualified; this chat is not made ARE-controlled.
Snapshot165 and older archives remain immutable historical evidence, not current
whole-source UI acceptance. No new build, install, activation, native/shared GUI,
host setting, provider/campaign request, publication, new chat/message or broad
cleanup occurred. Final security remains last; qualification and delivery differ.

Task-session/context-builder used a bounded selector pack for the whole roadmap,
seven-panel plan, Appearance source/native commands and browser/packaging checks.
Execution was native-inline, without delegation or a replacement parent plan.
Route101 receipt:
`d13b4c5e723136b5f65727874b3240653147d5df6bfbe2667e905b0a63a02f27`.
Exact UI/test/evidence effect:
`88e604a1ff4e6e1e2ae9c2616633e87fe9a1a85d7c1abd9f49558d4707e4e356`.
Causal supplement-test/evidence extension:
`f17d55af9a763daa6b1554b5de45d25bbed95dfecb11134ba0b32f07828060bf`.
These non-executing caller receipts carry prior whole-plan implementation
authorization; they do not grant new operational permission.

## Open Questions

The parent roadmap owns unresolved native/installed journeys, OS/resource
budgets, semantic interpretation, composed product qualification, final security
and delivery. Appearance additionally needs current native persistence/recovery,
multi-window ordering, physical input, screen-reader/contrast and human usability
evidence. The bounded browser repair is complete; the whole goal remains active.
