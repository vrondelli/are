# Owned-client Observe feedback and recovery

Construction evidence, not installed acceptance or activation. The first release
remains the ARE-owned controlled Codex client. Observe is the selected release
default, inactive; the general semantic interpreter remains unselected.

The complete scope remains 35 obligations, 11 decisions, 12 frozen sources,
seven UI features and tasks B/D/C/P/F/E/U/R/O/S/Q/A. Five milestones remain OPEN.
This unit follows [managed Observe startup](OBSERVE-MANAGED-STARTUP-2026-10-08.md)
without replacing the [finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md).
Its synchronized evidence owner is
[completion ledger snapshot124](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#progress-snapshot124-owned-observe-feedback-ui-and-digest-recovery-2026-10-08).

## Implemented boundary

1. The private owner restores its learning policy before the wrapper reports
   `cyberalchemy/learning/status`. The response has exactly `available`, `mode`,
   `lesson_application_enabled`, and `authority_effect:"none"`. The policy
   report does not grant operational permission.
2. The hosted client validates this closed report. Missing, inconsistent or
   malformed evidence withdraws feedback availability and applying controls;
   a bare `available:true` is not proof of applying mode. `/api/state` exposes
   a typed `feedback_policy` with verified status, mode and application posture.
3. The UI displays Observe's non-applying posture and retains saving, discovery,
   reload, explicit recovery and dismissal. Applying/revision controls are hidden
   and their handlers disarmed unless the owner explicitly reports applying mode.
   Core still enforces policy when an HTTP caller attempts to apply directly.
4. Observe feedback-only submissions now checkpoint digest-only pending records
   before semantic cue classification. Previously a recognized cue could create
   a lesson and return `applied`, even though Observe excluded that lesson from
   later-turn projection. New Observe feedback-only submissions never materialize
   a reusable lesson. Existing applying-mode behavior and historical receipts
   are preserved; this is not a retrospective rewrite of owner state.
5. New browser feedback keys hash the canonical JSON string, matching Core's
   `digestValue(text)`. Discovery therefore works with the owner's digest.
   Historical local raw-UTF8 keys remain exact-text-verifiable without rewriting
   their identity, digest or owner history. Explicit review looks up the owner's
   canonical digest after validating the entered text. Turn and steer digest
   protocols are unchanged. Neither encoding stores feedback plaintext locally.
6. A connected client with no selected thread now says
   `Connected — choose a thread`, rather than staying at `Connecting`.
   Send remains disabled. A restarted recovered thread still requires the
   existing verified Rejoin acknowledgement; connection is not turn readiness.

Sources: [wrapper](../src/wrapper.mjs),
[owner learning lifecycle](../src/interaction-learning-lifecycle.mjs),
[host](../src/windows-client-host.mjs), [UI](../client/app.js),
[closed policy view](../client/feedback-policy.js), and
[feedback checkpoint helper](../client/pending-feedback.js).

## Native proof and regression evidence

[Owned Observe browser test](../test/owned-observe-browser.test.mjs) passed
1/1 with no skips: 30696.664605ms total, 30541.971465ms case. It used actual
`codex-cli 0.162.0-alpha.2`, the unchanged selected candidate profile, a private
test-only managed state/CODEX_HOME, guarded text-only mode and headless Chromium.
The fixed-response provider was localhost-only: exactly two model requests,
no external provider calls, tools disabled and no current Desktop task control.

The real UI created a disposable owned thread, submitted the full35 requirement
seed, completed a local-provider turn, saved a recognized correction, verified
matching browser/owner digests, refused applying without learning-journal writes,
reloaded, restarted the private Host, explicitly rejoined, discovered/recovered
the pending record and dismissed it. There were zero retained lessons and no
old-prompt redispatch. Both actual model inputs were decoded with the production
native frame restorer: complete 35/11/12 plan arrays matched the frozen selection,
and no interaction-learning context or learned instruction was injected.
No browser page errors or final browser diagnostics were recorded.

A novel ambiguous Research request after restart is explicitly tested as
`objective.transition-evidence-required`, with no additional model request.
The second successful UI turn uses the supported `do next` continuation without
re-seeding requirements. This proves bounded deterministic continuation, not
general language interpretation or automatic objective classification.

Additional terminal verification (overlapping suites, not a unique total):

- Learning/managed-plan/finishing/policy/host: 185/185, 2811.445033ms.
- Shared wrapper: 88/88, 29788.351578ms; candidate profile: 5/5, 2556.633467ms.
- Existing real headless hosted-client browser fixtures: 17/17 in the final
  combined run; that run initially had only the new native case fail because it
  proposed an unresolved objective transition. The native case then passed
  separately with an explicit continuation and a negative ambiguity assertion.
- Policy/digest helper focused suite: 7/7, 116.008608ms.
- Companion/hosted-cues/pending-feedback/policy: 102/102, 1645.236271ms,
  including the unchanged 89-test Companion suite and new canonical/legacy digest test.
- Installed DSH graph/runtime suite: 8/8, 168506.288506ms, no skips.
- All three source-pin and literal-static-import closure checks pass. Only the
  shared wrapper, host and learning lifecycle rows were rebound; restoring their
  old rows reconstructs each complete previous manifest's material digest.
- Finishing baseline PASS, 40 reads/1532445 bytes, `product_qualified:false`,
  digest `2924b93a97480f856fe080c34c9f47e2284d9a9353cff62e4217103facb02922`.
  All 12 frozen source hashes, release selection, plan selection, selected0.162
  profile and four Companion implementation identities remain unchanged.

The test closes its two managed Hosts, browser and local provider and removes
only uniquely-created test directories. No installer/native GUI, live activation,
new Codex Desktop chat, commit/push, paid provider or broad cleanup was used.

## Open Questions

The ledger and whole roadmap own unresolved work: Observe presentation through
DSH/Companion, semantic interpreter selection and rejection/clarification UX,
all seven UI destinations' composed native acceptance, installed Windows/Linux
accessibility and physical/resource tests, multi-adapter/Agent behavior,
operational Evolution, failure recovery, delivery, then security, Q qualification
and separately authorized A activation. Owner moves/imports, policy-change live
refresh and multiuser ownership remain outside this proof. Stock Codex Desktop
is still a separately qualified integration, not implied by this owned-client test.
