# Controlled-Codex semantic checkpoint observation — source unit 245

## Scope and context pack

Approval175 covers source changes and offline deterministic tests in the wrapper,
Companion, DSH adapter, semantic-input runtime and finishing completion ledger.
It does not authorize real providers/model calls, native backends, GUI/browser
launches, native builds, installers, activation, release, default promotion or
publication. The previously consumed native218 permission is not reused.

Owner selectors and obligations:

| Owner selector | Obligation |
| --- | --- |
| [wrapper.mjs](../src/wrapper.mjs): prepareModelDispatch/checkpointBoundary/assessSemanticCompletion/observeReasoningThreads | Read retained preparation and completion, never compute semantic judgments during a read |
| [codex-semantic-observation.mjs](../src/codex-semantic-observation.mjs) | Join the current projected thread checkpoint to owner evidence; content-free closed optional contract |
| [thread-observation.mjs](../src/thread-observation.mjs): wrapper/gateway projections | Preserve exact backend-thread association, phase and existing plan/objective/learning facts |
| [thread-observation-client.mjs](../src/thread-observation-client.mjs) | Reject extra fields, foreign thread joins and invented activity |
| [native bridge](../../../apps/desktop-companion/src-tauri/src/main.rs): project_codex_semantic | Validate the optional wire row before returning it to the dashboard; source-only qualification |
| [dashboard](../../../apps/desktop-companion/ui/app.js): paintThreadRows/refreshThreadSnapshot | Show checkpoint stages in existing Threads; withdraw outcomes on stale/unavailable evidence |

Task Session and Context Builder keep this unit within those selectors and
approval boundaries. The full CAV2-D65 construction/finishing chain remains
open; a completed source slice does not redefine product or release admission.

The local DAG is owner projection → closed transport → native/UI projection →
offline regression and explicit reviewed source graph → evidence/ledger.

## Implemented behavior

- Optional `are.codex-semantic-observation/v1` uses exactly ten content-free
  fields. Only hashes, bounded evaluator counts and closed dispositions leave
  the owner. Raw requests, thread IDs, prompts and reasoning are not returned.
- Disabled, unavailable and not-retained rows carry no checkpoint/result facts.
  Older peers may omit the field or return null.
- Preparation requires the exact projected reasoning checkpoint, verified state
  digest, before-model checkpoint and sealed event membership.
- Result requires the exact retained completion frontier and checkpoint for the
  same thread, plus a valid retained semantic summary digest. Computed in-memory
  results are not read evidence.
- An admitted turn state is retained until the completion frontier is durable.
  Async completion callbacks or failed persistence cannot expose an earlier
  turn's frontier as the current semantic result.
- Recovery-unverified may report preparation, not evaluator activity or
  success. Recovery-terminal is not an ARE semantic completion frontier.
- The dashboard uses existing Threads cards and their expandable receipts.
  It labels checkpoint retention, not private chain-of-thought, current native
  execution, product qualification, improvement or operational authority.

## Verification

Final terminal regression counts, reviewed source identities and routing
receipts are recorded below and in the completion ledger after verification.
New tests exercise the actual wrapper lifecycle and actual dashboard source in
a Node VM; these are not native or GUI smoke tests.

Terminal results already verified (overlapping preliminary/focused runs are
not added to the final total):

| Regression | Passed | Skipped | Duration ms |
| --- | ---: | ---: | ---: |
| Wrapper lifecycle, semantic completion, full-feature composition | 115 | 0 | 42554.160990 |
| Semantic/thread/adapter/private-provider read contracts | 75 | 0 | 1502.728615 |
| Actual dashboard VM and existing seven-UI journeys | 144 | 0 | 1885.604118 |
| DSH Host, worker, semantic owner and private process | 101 | 0 | 26488.308759 |
| Corrected full DSH preparation suite | 63 | 0 | 233003.747286 |
| Explicit reviewed graph successor | 27 | 2 | 48049.741620 |

The two skips require separate explicit native/copy-test permission. No native
opt-in was supplied. The final non-overlapping runs total 525 passes across
527 cases, two skips, zero failures and zero cancellations. Every test process
and its disposable fixture finalizers completed; no running test is counted.

The expanded DSH regression exposed four pre-existing mode-preflight fixture
failures: the fixtures passed an empty session store to the shared completion
source reader. The fixtures now provide the required `getSession` interface
and throw if it is used during preflight, preserving the no-source-read and
unchanged durable-policy assertions. Runtime admission is not relaxed. Both
enabled and disabled fixture construction are covered. The corrected test
file is an explicit fourth reviewed replacement, not an implicit repin.
The earlier aggregate run finished with 160 passes and those four failures;
it is not misreported as a clean run. The focused corrected cases passed 4/4.

The native Rust bridge also has a source unit test for optional peers, exact
thread association, closed fields and bounded counts. That Rust test is written
but not executed: no native compilation is authorized in this source unit.

Reviewed source-only identity: parent244 file SHA
`a4d1055eae108804ca2496663371696f87c6e9945dd41c5c45ef9629fe91c406`,
parent material `701f4fda46da950ea3de01d2021a57c5bd50bb79e8c7df157f2cf8631357c9ca`.
Successor245 review SHA
`764f69a7cce37438d3dcc8d3b7d37f08e7d7898708395743f34aee5ceb0cae89`,
material `7e678688f3c17cf59c11c7f132e5c305fe0adb8a9ca564cd5fa882863b7e4d44`.
Four exact replacements and one addition stay within the unchanged 16-row
bound. The immutable236–244 ancestry and all 20 retained profile/default/
parent/review files are unchanged; these are separate from 12 frozen plan refs.
The read-only graph verification found 410 pins, 236 modules, 715 literal-local
imports and 3,587,533 source bytes; the installed package set retains 523 package
instances, 25,509 files, 224,470,900 bytes and 14 native hashes. It performs zero
writes/downloads and leaves callback origin unproved, serving lock not
established and qualification unqualified. Defaults are not promoted.

Full-feature composition still refuses 25,519 inline bytes plus 12,473 plan
bytes against the unchanged 32,768-byte limit, retains all 35 obligations,
11 decisions and 12 sources across restart, and records zero actual model
entries. It is `blocked-not-qualified`, not a completed product journey.

## Full-goal ceiling

Routing receipt245:

- Route: `09e244710b6ff9a116ebd1a38e8f911d37904862cc731cf894d9c5330f280f70`.
- Context: `c111bc53ad869e581a83e4d57f2cb7cdee01847cac7e5981baf2d65a0f60b28b`.
- Effect: `84b08ae5ee67cbd6e887038b787de681c56ac383b23743354fc1ac4cf8d1a603`.
- Continue result: `b273938487c5d3b389f5dc582829cec745a43f6f87d90bc0749601cfecf035ef`.
- Emitted handoff: `38cd5727085481f995a767e6af440de00d6a2820746fed73b15d8b25d0a7f046`.

Effect and Continue return nonexecuting gates, not new effects. Existing human
source approval governs. The exact five-target continuation scope is unchanged;
finite-unit completion has `continuation_required: true`.

Final source checks pass for 15 scoped files, ten JavaScript syntax checks,
two JSON documents, seven local report links, unique report/ledger headings,
scoped whitespace/diff checks and 20 unchanged frozen source files. The final
finishing inspector passes 40 source identities, 35 obligations, 11 decisions
and five OPEN milestones, with `product_qualified: false`.

The B-D-C-P-F-E-U-R-O-S-Q-A roadmap is unchanged: 35 obligations, 11 decisions,
12 frozen plan references, seven UI destinations and five OPEN milestones.
Source graph replay remains unqualified; stock Desktop is separately qualified.
Observe remains inactive and Evolution remains supplied-evidence-first.
Security remains last. The sixth-owner context-basis packing proposal remains
unanswered and outside this source unit.

## Open Questions

- Codex has no independently retained semantic-attempt record. Preparation is
  not proof that evaluation is running; no such activity claim is added.
- Native Rust compilation and visual qualification require separate permission
  and have not been performed by this unit.
- Whole-product qualification, context packing and remaining release milestones
  remain owned by the [finishing ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).
