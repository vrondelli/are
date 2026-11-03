# Full-feature composition — Snapshot231

2026-10-10. Status: two source defects repaired; full-feature journey still
incomplete. Offline regression evidence is not native or product qualification.

Parent: [whole finishing completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#snapshot231-full-feature-budget-refusal-and-interpreter-selection).
The entire B-D-C-P-F-E-U-R-O-S-Q-A scope remains:35 obligations,11 decisions,
12 frozen references,seven UI surfaces and five OPEN milestones. The previous
[portable semantic capsule](PORTABLE-SEMANTIC-CAPSULE-2026-10-10.md) supplies an
owner-verified snapshot, not a qualified intent interpreter or installation.

## Actual source changes

The [wrapper](../src/wrapper.mjs) previously suppressed explicitly supplied
`intent_provider` and `correction_provider` whenever learning mode was Observe.
Learning policy governs recording and applying lessons; it does not select the
request interpreter. The wrapper now preserves those supplied callbacks while
keeping Observe's no-application policy and all existing admission checks.
There is still no newly selected default interpreter or model/provider call.

The shared context guard previously ran for plans, requirements, learning and
other feature fragments, but not an intent-only request. It now also runs when
an intent contract is present, charging that fragment to the unchanged shared
limit. Oversized intent-only input is refused before model dispatch. Neither
the cap nor feature scope was weakened to make a test pass.

## Composed journey and the remaining gap

The [composed source regression](../test/full-feature-composition.test.mjs)
uses a temporary, explicitly enabled alpha.17.2 profile and the real portable
bundle loader, semantic capsule, managed full35 plan provider, explicit all35
requirement seed, Observe selection, fsync reasoning ledger and Evolution
signal intake. Intent/correction callbacks and semantic evidence are supplied
offline fixtures, not qualified language interpretation or live evidence.

The attempted positive journey does **not** reach dispatch:

| Charged material | UTF-8 bytes |
| --- | ---: |
| Selected context | 25,519 |
| Complete validated parent plan | 12,473 |
| Subtotal before later feature fragments | 37,992 |
| Unchanged shared limit | 32,768 |
| Minimum overrun at this boundary | 5,224 |

The actual result is `requirements.shared-context-budget-exceeded`. The final
test explicitly asserts that refusal; a green refusal regression must not be
reported as a passing full-feature journey. Semantic completion, correction,
feedback-to-cycle and Evolution acceptance are not reached by this composition.

After closing and reconstructing the wrapper and intake against the same owned
fsync files, the test compares every retained requirement, plan obligation,
decision and source reference to the selected source. All35 requirements,
35 obligations,11 decisions and12 references survive. Threads observation says
`retained-state`, with no model epoch. There is no published intent, dispatch
event or Evolution signal. This proves durable refusal residue, not completion.

## Validation and identities

All execution here is offline Node/source fixture work. No native Codex/DSH
backend, GUI, external model/provider request, build, installer, installation,
activation, release or default promotion occurred.

- Initial focused defect tests:0/2 passed, reproducing ignored explicit
  interpretation and an oversized intent-only forwarded request.
- Final focused defect tests:2/2 passed;4,276.440629ms.
- Final full35 refusal/restart regression:1/1 passed;3,325.168096ms.
- DSH graph plus finishing baseline:71 passed/73 tests,0 failures,two explicit
  native/copy opt-in skips;125,965.92929ms. Its real graph check made no output
  writes or downloads; callback origin remains unproved, serving lock not
  established and qualification unqualified.
- Broader wrapper/intent-recovery/interaction-learning/objective-requirements
  suite:176/176 passed,0 failures,skips or cancellations;163,533.413834ms.
  The first broad handle was confirmed missing with its final output unavailable;
  this recorded result is a fresh completed offline run, not inferred success.
  The two focused defect cases overlap these176. Together with the separate
  composed refusal and DSH/baseline cases:248 unique passes/250 tests/zero
  failures/two native opt-in skips. These counts do not qualify the full journey.

Wrapper:145,458bytes;
SHA256 `1c6ca9931d41b9d6911f2d246228b48439a6a27cf004458946ef2d933a22680b`.
The separate [composition231 DSH review](../../dsh-gateway-backend-adapter/config/dsh-host-owned-successor-review-2026-10-10-composition231.candidate.json)
retains the preceding semantic230 replacements/addition, changing only the
wrapper's replacement pin and explanation. Review SHA256
`1949fa9a55a4251c52443ae230d20a426a65cf5af70c7639c3c00079fcc088be`;
derived material digest
`2e4ae41ae8fd1658c581bb1bca6987ca5c96fd0c67f240e7fafccb2854566c12`.
Verified399 source pins,225 modules,666 literal local static imports and
3,456,404 source bytes;523 packages/25,509 files/224,470,900 package bytes/
14 native-file hashes. Hashing native files is not launching them.

The current finishing inspector reports PASS,40 source identities,35 obligations,
11 decisions,five OPEN milestones and `product_qualified:false`. Frozen alpha.2,
alpha.17.2 source profiles, release selections and the full plan selection retain
their prior hashes. The review is separate, not a default/candidate promotion.

## Implementation analysis and next frontier

Existing [shared plan/requirement projection](../src/plan-requirement-projection.mjs)
losslessly indexes exact matching requirements against the retained plan.
It does not solve the earlier selected-context-plus-full-plan overrun. Native
chunk framing solves per-value host truncation, not total context admission.
The context owner's existing compaction folds historical previews; required
pinned content still refuses when it cannot fit. A source locator or digest
alone is not a substitute for required content reaching its actual consumer.

Next, inspect a lossless packing/consumer contract for the complete selected
context and parent, with the actual charged byte representation and verified
round-trip bound to dispatch. Keep all35 obligations/11 decisions/12 references
and the existing cap. Do not count compressed bytes against unchanged expanded
wire material, trim the plan to a passing subset, or invent owner verification.
If the exact owner implementation lies outside the five approved targets,
obtain the smallest necessary scope expansion before editing that owner.

Separately, [the gateway entry point](../bin/are-codex-gateway.mjs) does not yet
select intent or semantic-input providers for a full operational composition.
The request-intent owner still has deterministic default inference/correction
paths. Explicit callback source tests do not qualify those defaults or select a
model-assisted interpreter. Finish supplied-input selection and the feedback/
trust/Observe/supplied-evidence Evolution joins before native acceptance.

TaskSession and ContextBuilder kept this bounded repair connected to the whole
goal, with local owner/consumer evidence and named read-only context-owner
expansions. No delegation, execution handoff or new governance authority was
introduced. Actual human approval supplies source authority; CLI receipts do not.

## Open Questions

- Which lossless representation and consumer boundary fit the full composition
  under32,768 bytes, including later intent/requirement/learning fragments?
- Which owner surfaces need explicit source-scope expansion for that contract?
- How will the actual owned-client launcher select and bind supplied interpreters
  and semantic inputs without ambient fallback or unauthorized provider calls?
- What remaining feedback/trust/Observe/Evolution joins fail once dispatch is
  genuinely admitted, rather than hidden behind this first budget refusal?

Native exclusive writer/tools/questions/history/restart/failure/configuration,
Linux/Windows delivery,all seven UI surfaces and numeric resource acceptance
remain with the whole roadmap. Owned Codex first; stock Desktop separately
qualified; TUI retired; Observe inactive; supplied-evidence Evolution first;
security/Q last and A separate. No milestone or full-goal completion claimed.
