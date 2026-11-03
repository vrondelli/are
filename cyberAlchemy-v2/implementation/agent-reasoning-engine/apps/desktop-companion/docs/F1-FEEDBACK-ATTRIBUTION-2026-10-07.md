# F1 feedback attribution: current implementation and remaining integration

Status: local construction evidence, 2026-10-07; F1 remains incomplete.
Parent: [integration DAG](../../../../../development/agent-reasoning-engine/planning/automatic-thread-integration-v1/REVISED-CODEX-DSH-INTEGRATION-DAG-2026-10-04.md),
F1, and [whole seven-panel UI plan](WHOLE-UI-IMPLEMENTATION-PLAN.md).

## Current implementation

[Interaction learning](../../../packages/codex-app-server-wrapper/src/interaction-learning-lifecycle.mjs)
already checkpoints dispatched episodes, answer presence, attributed lessons,
pending feedback, explicit review and dismissal. The existing private learning
ledger is the owner; there is no reason to add a second feedback database.
Pending feedback records contain a digest and a candidate episode, not correction
text or confirmed attribution. Explicit review checks the exact pending text,
same thread, completed answered episode and revision predecessor. Current lessons
and pending items are bounded reads, not Evolution cycle admission.

[Hosted feedback cues](../../../packages/codex-app-server-wrapper/src/hosted-feedback-cues.mjs)
are opt-in and limited to three anchored communication preferences on the
`codex:human-chat` interaction lane. They refuse quoted/general text and unanswered
episodes. This is not a general semantic correction interpreter.

## Implemented attribution fix

The general learning lifecycle and
[interaction-host boundary](../../../packages/codex-app-server-wrapper/src/interaction-host.mjs)
previously admitted response corrections using an outcome alone, even when that
completed episode contained no answer. Both now require the same-thread episode,
explicit completed posture, recorded answer presence and bound native turn.
The pending-review and hosted-cue paths already had those constraints.

Forty-nine focused lifecycle/host/cue/joined-review tests passed with no failures,
cancellations or skips. Null, empty and whitespace-only answers cannot acquire a
response correction through preparation or feedback-only submission, before or
after replay. Rejection preserves the ledger and creates no lesson. Host tests
also refuse unknown/noncompleted posture, missing turn binding and another thread.
Changed-mind reflection remains ineligible as improvement evidence; its fixture
now uses an actual answered episode instead of an unanswered one.

The existing joined human-chat gateway correction case also passed: answered
same-thread corrections reach the next model-facing context, ambiguous feedback
stays pending, exact review replays, and another consumer cannot read or mutate
the owned thread's feedback. Three focused attribution regressions passed after
adding direct cross-thread preparation/submission negatives; those rejections
preserve the ledger and create no lesson. This remains a disposable gateway/local
provider fixture, not a live desktop or DSH feedback proof.

The two affected source pins were refreshed in all three DSH graph manifests as
snapshot 68. Package pins and graph membership are unchanged. All seven installed-
graph tests passed in 219.966 seconds with no failures, cancellations or skips,
including complete installed-package/source verification, restricted native Host
checks and the separate fresh-Host no-Entry negative. A read-only pin/material-
digest check found no drift in any of the three manifests. This qualifies the
bounded structural witness, not F1's missing DSH correction path or full UI.

## Remaining F1 construction path

1. The owner summary now travels through the authenticated Codex thread read path,
   client validator, native bridge and Threads evidence disclosure (snapshot 70
   below). Retain the same consumer/thread/runtime-epoch and source-snapshot
   bindings; never expose instruction-bearing `lessons/list` responses directly
   to Companion or recover current counters from an older checkpoint.
2. The same owner summaries now have a bounded read-only Evolution disclosure
   (below). Complete trusted candidate-signal/cycle attribution and qualify the
   owned client experience. Keep ambiguous pending feedback distinct from retained
   lessons, dispatched/evaluated applications and candidate Evolution signals.
   A short reference is provenance, not evidence of improved behavior. Threads
   evidence counts do not complete Evolution integration or full F1 qualification.
3. Bind DSH feedback to its native session, prompt and answered terminal event
   through the existing private gateway owner. The pinned protocol recognizes
   `feedback/record` and message-put/delete journal event names, but recognition
   alone provides neither a trusted human correction nor an ARE feedback ingress.
   The answered-terminal eligibility prerequisite and native per-message producer
   admission below are implemented. A qualified DSH correction interpretation,
   private learning path and joined native Host proof remain unfinished.
4. Verify same-thread and cross-thread negatives, quoted/reference text, ambiguous
   feedback remaining pending, exact review/revision, restart, duplicate/lost ACK,
   unavailable source and independent Evolution state. Qualify Codex and DSH
   separately through the real owned client before claiming F1 complete.

These are dependencies of the existing F1 requirement, not replacement scope.
There was no GUI launch, live learning activation, external model/provider call,
live Evolution cycle, installation, deployment or current-chat handover in this
slice. Tests use disposable local providers and deterministic cycle fixtures.

## Owner-side feedback summary: source snapshot 69

The learning lifecycle now owns a closed content-free observation, exposed through
the wrapper's local `observeLearningFeedback({thread_id})` hook. This is not a new
public RPC or Companion feature yet. The existing thread-observation transport,
client validator, native bridge and UI must still carry it under the same
consumer/thread/runtime-epoch binding. DSH has no qualified feedback owner hook.

The summary hashes the participant/product/thread binding and contains no raw
identity, instruction, episode ID, answer or correction text. Counts distinguish
pending review, retained lessons, disabled lessons, dispatched applications and
evaluated applications. Dispatch and outcome rows for one application count once;
evaluation does not imply improvement. Policy `off` preserves retained evidence
instead of claiming erasure or active reuse.

The latest owner event must match a retained checkpoint by head-event and subject
digest. Missing/faulted checkpoints withdraw the state/checkpoint references and
all counts; an older successful read is not a current fallback. Disabled learning
returns null counters, whereas a configured empty owner returns explicit zero
counts without invented checkpoint evidence. Durability distinguishes process-
memory fixtures from append-only-file-fsync storage. Reads append nothing, call
no input/response provider and never trigger Evolution.

Fifty-three final lifecycle/host/cue/joined-review checks passed in 36.826 seconds with no failures,
cancellations or skips. The actual file-backed wrapper test verifies identical
summary recovery after restart and unchanged file bytes around both reads, in
addition to same-thread/cross-thread count separation, disabled/off postures and
checkpoint-failure withdrawal and latest-uncheckpointed-owner refusal. The four
focused summary/restart checks also passed in 4.342 seconds without failures,
cancellations or skips.
The wrapper and lifecycle source pins were refreshed in all three snapshot-69
DSH manifests; package pins and graph membership are unchanged. All seven graph
checks passed in 227.990 seconds without failures, cancellations or skips,
including the complete installed-package/source verification and both native
Host cases. Independent read-only pin/material-digest verification found no drift
in any manifest. This remains structural evidence, not the missing F1 UI path.

At snapshot 69, public transport/UI and DSH feedback integration remained next. No live
learning configuration, package, external provider, deployment or desktop chat
control changed. This owner-side slice does not complete the parent plan.

## Authenticated read path and Threads display: source snapshot 70

The wrapper now obtains each summary from the private learning owner for that
exact backend thread. The existing authenticated thread observation includes it
under the consumer/thread/runtime-epoch binding and snapshot digest. The client
checks the closed summary, content digest, posture and bounded counter relations;
the native bridge checks the same structural constraints before returning the
read-only projection to Companion. Native/UI structural checks do not independently
recompute the owner digest; the authenticated Node client performs that check.
No feedback-write RPC, separate storage or provider call was added.

Threads shows feedback inside its existing evidence disclosure, preserving the
first-view plan/recovery controls. Pending review, retained lessons, disabled
lessons and dispatched/evaluated applications remain distinct. Policy `off` can
retain evidence. Stale rows withdraw current counters; checkpoint-unavailable
and disabled postures use null counts. Legacy and DSH sources without an owner
summary say `not reported`, not `disabled`. This is not a first-view feedback
control, improvement claim or automatic Evolution cycle admission.

The final UI/thread-observation suite passed 86 checks in 1.670 seconds, including
rendered-node fresh/stale/unavailable/unsupported feedback journeys, closed/digest
validation, private thread association and a full 32-row page below the unchanged
64 KiB response bound. All 15 native Rust checks passed; compilation took 8.55
seconds. All 53 lifecycle/host/cue/joined-review checks passed in 32.651 seconds.
The authenticated joined human-chat gateway correction case passed in 3.347
seconds and verified content-free same-thread counters through the real local
observation endpoint. These are disposable source/native test fixtures, not a
new Windows GUI, package, live-provider or current-chat control qualification.

Three changed source pins were refreshed in all three DSH manifests to snapshot
70. Package pins and graph membership are unchanged. Independent source-pin and
material-digest checks found no drift in any manifest. All seven full graph checks
passed in 212.429 seconds, including the complete installed package tree,
restricted native Host cases and separate no-Entry refusal. Structural consistency
is not proof of a running DSH feedback integration.

## Evolution owner-feedback display: current UI source

The [Evolution panel](../ui/dashboard.html) now presents the existing learning
owner's content-free evidence for the current authenticated thread page. A
collapsed disclosure separates pending review, retained and disabled lessons,
dispatched/evaluated applications, policy mode and durability. It preserves the
gateway epoch, page snapshot, consumer/thread references and owner binding,
observation/state/checkpoint digests. No correction, answer, lesson instruction,
raw backend identity or private reasoning text is read or displayed.

The [frontend](../ui/app.js) reuses the same single-flight, bounded thread read
and validators as Threads, rather than adding a transport, owner or storage
path. Evolution refreshes skip the unrelated hosted-client Rejoin lookup; hidden
page polling remains paused. Each page contains at most 32 rows. The displayed
range is explicit, no global feedback total is computed, and paging does not
merge observations. Legacy and DSH rows without an owner summary remain `not
reported`, not disabled. A configured empty owner and an empty thread page have
different postures. Policy `off` can retain earlier evidence.

Pending reads, incompatible/private-field projections, unavailable sources,
expired observations and conflicting gateway epochs withdraw current counts
and links; older checkpoints are not a fallback. Navigation to Threads checks
the exact epoch, snapshot, consumer and thread before opening its existing
Reasoning State disclosure. Focus/expansion survives only the matching source
binding; replacement epochs do not inherit the selected thread or focus target.

The candidate inbox and durable cycle ledger remain independently read and
rendered. No feedback-to-candidate or feedback-to-cycle association is inferred
from matching short references, counts or timing. This implements the missing
read-only owner-evidence display, **not** trusted candidate/cycle attribution,
explicit review controls, an improvement claim, automatic cycle admission, or
completion of F1. The native DSH human-correction ingress below remains next.

### Validation and execution record

- Task-session result: PASS for this bounded display task; parent F1 and the full
  seven-panel/integration plan remain incomplete. Context-builder lean pack:
  six selected source files, seven covered obligation groups, no blocker;
  local execution, no delegated runtime/handoff, strict handoff coverage n/a.
- Non-blocking implementation choice: reuse authenticated owner evidence and
  the existing thread pager. The existing user implementation authorization
  covers the exact source/test/document changes; no new operational approval,
  activation or authority claim was requested. Fallback search: none.
- Dashboard, authenticated thread-observation and candidate-inbox suites:
  **96 passed**, no failures, cancellations or skips. Eight new rendered-node
  feedback journeys cover independent postures, pending/single-flight reads,
  incompatible/private-field rejection and recovery, expiry, cross-epoch/page/
  consumer navigation negatives, bounded pagination, source conflicts and
  keyboard focus. Existing validation verifies digest-bound owner summaries and
  their private thread association; the UI does not independently replay them.
- The joined local human-chat gateway correction case passed separately:
  **one passed**, no failures or skips. This uses disposable providers and proves
  the authenticated content-free read, not a new desktop-session activation.
- The [existing Chromium journey](../scripts/test-navigation-browser.mjs),
  extended with real rendered feedback disclosure/navigation/rejection/recovery
  checks, reports **PASS**, with no uncaught browser errors. It exercises all
  seven panels and bounded visible polling, not a native OS release profile.
- Its old candidate-inbox fixture was missing the now-required log digest;
  the fixture was updated, with no weakening of the production validator.
  Fresh-read waits prevent a retained focus marker from being mistaken for a
  completed refresh. The browser found a narrow-cycle layout defect: reduced
  cycle-card padding now puts the first recorded summary inside the 740px test
  viewport at both 320px and 340px widths, retaining the text size and controls.
  Full feedback provenance also wraps without horizontal overflow at 360px.
- Cached Chromium initially lacked its library search path. The passing run used
  the existing user-library cache; no dependency download or OS change occurred.
- Syntax checks and `git diff --check` pass. No changed file belongs to any of
  the three pinned DSH graph manifests; their snapshot-70 bindings are unchanged.
  Experiment-harness status: not applicable to this product UI task.

Commands:

```sh
node --test implementation/agent-reasoning-engine/apps/desktop-companion/ui/dashboard.test.mjs implementation/agent-reasoning-engine/packages/codex-app-server-wrapper/test/thread-observation.test.mjs implementation/agent-reasoning-engine/packages/evolution-runtime/test/gateway-signal-observer.test.mjs
node --test --test-name-pattern='learning-enabled human-chat gateway forwards an attributed correction as same-thread context' implementation/agent-reasoning-engine/packages/codex-app-server-wrapper/test/gateway.test.mjs
LD_LIBRARY_PATH=/home/vlad_/.cache/ms-playwright/user-libs/usr/lib/x86_64-linux-gnu ARE_PLAYWRIGHT_ROOT=/home/vlad_/.npm/_npx/31e32ef8478fbf80/node_modules/playwright-core node implementation/agent-reasoning-engine/apps/desktop-companion/scripts/test-navigation-browser.mjs
```

The last command is a machine-local cached browser setup, not a portable dependency
contract. The runner still accepts a separately supplied `ARE_PLAYWRIGHT_ROOT`
and `ARE_CHROMIUM`. No desktop executable or installer was rebuilt or launched;
existing packaged UI bytes are not updated by these source edits. Fresh native
Windows/Linux, accessibility/lifecycle/resource-budget and security-last
qualification remain open. Active benchmarks, archive evidence, unrelated Auth
changes, live learning settings and provider/model services were untouched.
No new correction writer, learning database, model call, Evolution cycle,
installation, deployment, publication or current-chat handover occurred.

## Next DSH attribution boundary

The pinned installed `dsh-command-feedback` package already supplies
`sessionFeedback.record`, documented in its
[`types/index.d.ts`](../../../packages/dsh-gateway-backend-adapter/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-command-feedback/lib/types/index.d.ts)
and [`types/types.d.ts`](../../../packages/dsh-gateway-backend-adapter/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-command-feedback/lib/types/types.d.ts).
Its request contains a session ID and optional remark/category, not an answered
turn or episode reference. The acknowledgement means appended but unflushed;
feedback is session-level, log-only and outside model context. Therefore this
existing producer is a possible ingress to investigate, not a qualified ARE
lesson source or durable correction receipt. Do not infer response attribution
from a category, arbitrary journal row, tool output or a session-level remark.
The adapter must bind an explicit human action to its owned native session and
answered terminal event, retaining ambiguity as pending review and independently
qualifying restart/duplicate/lost-ACK behavior before DSH F1 completion.

## Native DSH answered-terminal ownership prerequisite: candidate snapshot 71

The admitted Session broker now binds each consumed human prompt's native event
sequence to its terminal. After the exact terminal is committed, it reads only
that prompt-to-terminal range (at most 8,192 intervening events). It accepts
nonblank public text from a same-turn append-only native model assistant message,
not reasoning, stream/attempt, tools, replacements or earlier turns. An answer
before a later steered prompt does not answer that prompt. Missing/incomplete,
oversized or mismatched native ranges report unknown, not an invented answer.
The qualified installed graph remains the origin boundary; source labels or
this helper alone cannot authenticate an arbitrary same-process plugin.

The Host flushes native persistence before appending the content-free answer
evidence to its existing private gateway terminal receipt. The receipt binds
prompt/answer/terminal sequence positions and the exact answer event digest to
the existing consumer, thread, request and turn evidence. No answer, correction,
private reasoning text, extra feedback database or learning writer was added.
The closed gateway validator preserves legacy receipts and true/false/unknown
answer postures through compaction and reopen; it refuses extra private fields,
invalid answer positions and inconsistent answer-presence fields.

The private Host's `feedbackTargetFor` read requires an explicit prompt-key digest
and terminal-observation digest under the currently active native Agent/graph
binding. It never selects the latest reply. Same-owner exact completed answered
targets are eligible prerequisites, **not confirmed correction attribution**.
Missing targets, another Session, mismatched request/terminal references,
unanswered or legacy receipts, noncompleted turns and unavailable owners remain
pending. These reads change no gateway or learning record. Native producer
identity, stable feedback request keys, durable human acknowledgement, ambiguous
feedback persistence, explicit review/revision and learning-owner episode
binding remain subsequent F1 work. No public feedback RPC or UI action exists.

### Validation, current qualification gap and next work

- Task-session result: FLAG. The prerequisite source and local owner/journal
  implementation passed; full qualified Host proof remains unavailable. The
  context-builder standard pack maps native answer, owner targeting, private
  persistence, legacy/replay, validation and synchronization obligations to the
  exact selected sources. Local execution; no delegated runtime or handoff.
  Required owner authorization is the existing user implementation instruction;
  no live activation or new authority was inferred.
- Final history/admission/Host-owner suite: **64 passed** in 9.044 seconds,
  zero failures, cancellations or skips. Real pinned native Sessions prove the
  answer/event relationship; Host-owner fixtures prove empty, whitespace,
  reasoning-only, aborted, blocked, legacy, cross-Session, unknown target and
  revoked-owner negatives plus no-write reads. These are not qualified native
  Host or browser producer tests.
- Final gateway journal suite: **48 passed** in 5.981 seconds, zero failures,
  cancellations or skips. All four legacy/true/false/unknown answer-evidence
  variants survive compaction and reopen. Closed/private-field/sequence/digest
  negatives preserve existing bindings and unknown-delivery recovery semantics.
- The existing live local Web-admission and direct-Session denial fixtures also
  passed (the combined earlier owner/live run reported 33 passed). They do not
  prove the new answered-target path through the fully qualified native Host.
- The new native Host assertions cover answered versus empty completion,
  explicit/mismatched/cross-Session targets, no retroactive attribution from a
  later reply, inactive-owner refusal and identical target recovery after a
  lost prompt ACK and fresh Host handover. **They have not passed**: all three
  selected profiles stopped before Ready with `source.pin-mismatch`.
- The full graph suite also failed its complete-source check and owned-Host
  launch. Read-only diagnosis found concurrent unrelated edits to
  `packages/request-decision-router/src/consequence.mjs` importing the new
  `r15-recovery-effect-scope.mjs`. The three manifests still pin the earlier
  consequence digest `ba034b6f78724f6f295616c468e4e2548ec90ca5e091271d9272e5cd0047abb3`;
  the inspected edited source digest was
  `0dd216bf59f3c0f459d6281056e6be9728ad0c039fd8089eb2aa89e558f33f55`.
  Do not replace that work or refresh its pin merely to make this test pass.
  Its owning work must finish and receive an explicit source-closure review,
  including the new imported module, before joined graph qualification.
- Only this task's changed source/test pins were updated to candidate snapshot
  71; installed package pins and membership are unchanged. An independent
  read-only check confirmed the known consequence drift remains visible.
  Snapshot 71 is **not a newly qualified installed profile**. Native feedback
  producer construction can continue with isolated tests; joined Host proof
  waits for the exact shared-source closure, not a blanket operational gate.

Commands:

```sh
cd /home/vlad_/projects/cyberAlchemy-v2/implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter
node --test test/web-host-owner.test.mjs test/web-history-projection.test.mjs test/web-prompt-permit.test.mjs
node --test ../codex-app-server-wrapper/test/gateway-session-store.test.mjs
node --test test/web-prompt-permit-live.test.mjs test/web-session-append-admission-probe.test.mjs
node --test --test-name-pattern='without plan selection$|unanswered first completion' test/web-host-owned-native-turn.test.mjs
node --test test/dsh-graph-manifest.test.mjs test/web-host-owned-graph.test.mjs
```

The last two commands currently fail on the shared-source pin mismatch. No live
feedback, Evolution cycle, desktop installer, deployment, publication, external
provider or current-chat handover was performed. Existing UI edits, Auth work,
active benchmark/archive evidence and the concurrent router change were preserved.
F1 and the full integration/seven-panel product plan remain incomplete.

## Native per-message feedback producer: candidate snapshot 72

The pinned DSH browser already calls native `messageFeedback.put/list/delete`
with an explicit assistant message ID and opaque compare-and-swap version. The
native service serializes operations per Session, preserves versions for matching
no-ops and verifies a persisted native prefix after its live-session flush. A
lost initial ACK produces a version conflict carrying the current rating; the
browser controller reconciles it, rather than pretending the retry created a
second judgment. This existing protocol is reused, not replaced by a new
session-level feedback RPC or a feedback database.

The durable private patch source now includes `dsh-message-feedback` version
`0.1.5-rc.3`. Its actual Service constructor registers with the private Host
owner, and its native `withSession` execution passes through that owner. Without
an ARE owner, the native behavior is unchanged. In the ARE profile, read and
write operations require the registered Service, exact active live Agent/Session,
standing mount and current graph. Unowned or cold-session operations cannot take
the native persistence write path. Direct `feedback/*` appends—including the
unqualified session-level `feedback/record` producer—are denied by the existing
synchronous Session guard. The single-event permit is per Session/generation/
epoch, write-only and expired after settlement, even for async resources that
retain the original execution context.

Before native feedback append, the existing private gateway journal fsyncs a
closed `dsh-message-feedback-admitted` receipt. After the native durability
barrier, it appends `dsh-message-feedback-committed`. Both contain only binding,
generation, thread, sequence and immutable native event digests: no note, rating,
message identity or private answer text. Journal validation requires active
ownership, an exact prior admission, consistent event identity and ordered
checkpoint replay. These receipt kinds survive compaction and reopen without a
second persistence owner. Reads, CAS conflicts and matching no-ops add no receipt.

Admission failure prevents native append. Native durability failure, owner
disposal/epoch drift during an operation, or missing completion receipt cannot
become a learned correction. A retained incomplete admission refuses further
feedback mutation for that thread until an exact recovery path reconciles it;
native in-memory ratings can remain visible but do not prove ARE durable
completion. This construction deliberately does not retry the write blindly.

Validation uses the actual pinned `MessageFeedbackService` and native `Session`
with disposable owner/persistence fixtures, plus a real fsync gateway journal.
It covers put/list/update/delete, version conflicts/lost-ACK retry, unchanged
no-op, direct and cross-Session producers, unowned/cold refusal, graph revocation,
both receipt failures, native flush failure, scope expiry and disposal during
durability. Store tests reject foreign generations/bindings, completion without
admission, private fields, altered event digests, omitted/reordered checkpoint
receipts, and verify compaction/reopen. The complete installed native Host is a
separate qualification, not proved by these fixtures.

Final focused command passed **127/127** tests in 5.203 seconds with zero
failures, cancellations or skips:

```sh
cd /home/vlad_/projects/cyberAlchemy-v2/implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter
node --test test/web-host-owner.test.mjs test/web-prompt-permit.test.mjs test/private-dsh-session-patch.test.mjs test/web-history-projection.test.mjs ../codex-app-server-wrapper/test/gateway-session-store.test.mjs
```

Independent full installed-package hashing matched the refreshed snapshot:
523 package instances, 25,509 files and 224,470,861 bytes. All three manifest
material digests matched; direct checks of every listed source pin found only
the same unrelated `consequence.mjs` mismatch described for snapshot 71. No
unknown resolution selectors were skipped. This does not prove the new imported
router module's closure or permit a complete Host/profile qualification claim.

Candidate snapshot 72 refreshes only this task's source/test pins and the exact
generated native module bytes. Package versions/membership and source-pin
membership are unchanged; the installed package set changes only the patched
feedback package's bytes. The concurrent router consequence/new-module drift
remains an explicit source-closure gap, not hidden by a pin refresh.

### Remaining dependencies, unchanged full scope

- Connect committed native feedback receipts to the existing private Reasoning
  State learning lifecycle. Join explicit native message IDs to proved answered
  terminal episodes; several possible episodes, missing evidence and session-level
  remarks remain pending, never a guessed latest answer.
- A native rating/note is not automatically a correction instruction. Preserve
  quoted/reference text, require explicit review/revision, keep policy off/observe/
  apply-scoped distinctions truthful, and do not interpret rating deletion as
  erasing retained lessons.
- Reconcile admission/commit crash gaps using exact native durability and bound
  receipts; qualify restart, lost ACK and unavailable-owner behavior through the
  real Host. Do not ingest arbitrary historical feedback rows as trusted human
  instructions.
- Carry qualified owner summaries through DSH's authenticated read path into the
  full UI; prove scoped application in actual model-facing context and candidate
  Evolution attribution without automatic cycles. Complete named Codex/DSH and
  Linux/Windows lifecycle, resource, accessibility and packaging checks. Security/
  effect-enabled qualification remains the separately ordered final lane.

No live profile, external model/provider, benchmark/archive mutation, installer,
deployment, publication or current-chat handover was performed. The full parent
integration and seven-panel UI plan remains active and incomplete.

## Verified native completion prerequisite: candidate snapshot 73

The existing learning lifecycle's completion decoder assumed Codex packets.
This prerequisite separates that decoder from the shared checkpointed outcome
writer. Codex continues to emit the same outcome event, completion digest and
evidence reference; a regression compares the complete event, not just counters.
The private `completeObservedTurn` entry accepts a closed, bounded decoded
completion with an explicit request/episode reference, exact thread/native-turn
binding, native source digest, completion posture and public output. It is not
a browser RPC or an origin-authentication mechanism. A caller digest alone
cannot make changed decoded output replay: the entire decoded input is hashed.
Two admitted episodes sharing a native turn cannot silently select the first.

The DSH native decoder reads one contiguous committed Session range, requires
the exact user RPC identity, derives the backend-thread and learning episode
identities from the native Session/request, and projects public model text only.
Private reasoning contributes only to the immutable source digest, never to
output or literal outcome checks. It does not fabricate `turn/completed`, an
`agentMessage` item, a placeholder answer or a successful Evolution result.
Multiple prompts/answers, unverified public shapes and oversized output stay
unresolved. Aborted/blocked/error outcomes discard partial text and cannot
become response-correction episode sources. This decoder does not prove native
flush, active ownership or admission by itself; those remain the private Host's
separate binding and durable receipt obligations.

The construction tests use an actual pinned native DSH `Session` and the shared
learning writer, plus a file-fsync learning ledger reopened through its existing
recovery API. They cover exact attribution, pending notes without automatic
lessons, changed-output/source/posture conflicts, cross-thread/turn/episode
refusal, blank/unanswered/failure outcomes, byte budgets, ambiguous prompt/answer
ranges, committed-object identity, checkpoint failure and write-free replay.
The final focused suite passes **168/168**, zero failures/cancellations/skips,
in 10.870 seconds:

```sh
cd /home/vlad_/projects/cyberAlchemy-v2/implementation/agent-reasoning-engine/packages/codex-app-server-wrapper
node --test test/interaction-learning.test.mjs ../dsh-gateway-backend-adapter/test/web-history-projection.test.mjs ../dsh-gateway-backend-adapter/test/web-host-owner.test.mjs ../dsh-gateway-backend-adapter/test/web-prompt-permit.test.mjs ../dsh-gateway-backend-adapter/test/private-dsh-session-patch.test.mjs test/gateway-session-store.test.mjs
```

The graph suite was also run: five subtests pass; its complete-source subtest
and enclosing parent fail with `source.pin-mismatch`. Independent verification
of every source pin in all three manifests (340/351/352 rows) identifies only
the previously recorded concurrent router consequence drift. That source and
its new imported module were not overwritten or silently repinned. Snapshot 73
refreshes only this unit's three changed source/test rows per manifest and the
material digests. Installed package bytes, source-pin membership, versions and
profile activation are unchanged. It is not a fully qualified Host profile.

Current product frontier: wire verified prompt dispatch and terminal completion
through the private DSH gateway's existing objective/Reasoning State ledger,
then ingest exact committed native feedback and support explicit review. The
decoder/shared writer exercised above is **not yet connected to that production
Host learning producer**. Do not infer a DSH lesson count, applied instruction,
authenticated Companion feedback summary or Evolution improvement from these
tests. IPC serialization, opt-in startup configuration, durable receipt joins,
admission/commit crash reconciliation and model-context application are still
required. Full Codex/DSH qualification and all seven UI features, movable skins,
fresh Linux/Windows lifecycle/resource/accessibility/packaging acceptance and
the security-last lane remain the original parent scope.

## Private DSH observation producer: candidate snapshot 74

The native decoder and shared checkpointed writer are now connected to the
private Host's actual prompt-admission, flushed-terminal and committed-feedback
callbacks. `packages/dsh-gateway-backend-adapter/src/web-owned-learning.mjs`
owns this join in the existing objective/Reasoning State ledger; it creates no
second feedback database. Its process/worker calls are closed, byte-bounded and
serialized with owned preparation. Read-only summaries wait for those writes.
No new browser write method or fabricated Codex turn packet was introduced.

Preparation captures the actual resolved objective and context bindings, but
does not record a dispatched learning episode. Dispatch requires the existing
owned prompt intent and preparation receipt. Completion requires the exact
native prompt/terminal range and retained terminal observation; an answered
outcome additionally requires the matching answer digest and actual model-entry
receipt for that request. Failed/unanswered or ambiguous ranges do not become
answered correction sources. Native observation-budget overflow stays pending
rather than converting a completed native reply into failure.

Native notes enter the existing pending-feedback lifecycle only after matching
admission and committed receipts. Their candidate is the exactly attributed
native answer message, or null when no unique proved target exists. The private
candidate option never substitutes the latest answer; legacy Codex callers are
unchanged. Quoted/reference text is retained as a pending note, not an automatic
instruction. Repeated completion/feedback calls replay without new ledger
writes; wrong generation, changed event content and unknown IPC fields are
refused. Neither raw feedback nor private reasoning is exported in the owner
summary. The shared outcome writer receives public text only.

Configuration remains **disabled by default**. Explicit private worker/runtime
composition supports only off/observe for the single local Host participant
and ARE product; apply-scoped is refused until real model-context application
is implemented. The ordinary Host launch path has not been enabled or modified
to select this option. Native rating deletion does not erase retained lessons
or resolve pending notes; current-version/retraction review is still required.

Two distinct construction checks supply the producer evidence: the actual
pinned native `MessageFeedbackService` goes through Host callbacks into the
existing learning ledger, while a real private gateway worker and file-fsync
ledger prove receipt joins, exact attribution, byte bounds and write-free replay
after reopen. The worker test creates native Session events and explicit gateway
receipt fixtures; it is not proof of a complete installed browser/Host graph.
The native-service test uses an explicit named ARE routing request, not a
weakened unresolved-referent check or an external provider.

The current focused suite passes **201/201**, zero failures/cancellations/skips,
in 63.760 seconds:

```sh
cd /home/vlad_/projects/cyberAlchemy-v2/implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter
node --test test/web-owned-preparation.test.mjs test/web-host-owner.test.mjs test/web-history-projection.test.mjs test/web-prompt-permit.test.mjs test/private-dsh-session-patch.test.mjs ../codex-app-server-wrapper/test/interaction-learning.test.mjs ../codex-app-server-wrapper/test/gateway-session-store.test.mjs
```

Snapshot 74 adds the new production owner module to all three candidate source
closures, refreshes only this unit's exact changed rows, and updates the source
count assertions. Counts are **341/352/353**; all three material digests match.
Installed package bytes, versions and activation are unchanged. Independent
verification of every source row now finds seven concurrent, non-unit mismatches
per manifest: `codex-app-server-wrapper/src/request-context.mjs`,
`request-decision-router/index.mjs`, its `src/consequence.mjs`, `src/context.mjs`
and `src/router.mjs`, `schemas/cli-request.schema.json`, and `src/decision-cli.mjs`
(all under `packages/` where applicable). These were not overwritten or silently
repinned. The graph suite passes five subtests; complete-source qualification
and its enclosing parent fail with `source.pin-mismatch`. No complete profile
qualification or dependency closure of concurrent new imports is claimed.

Current product frontier: explicit native-note review/revision and current
version/retraction semantics; owner crash-gap reconciliation; actual scoped
model-context application; and authenticated content-free DSH summaries joined
to the Companion. Partial preparation/attribution checkpoint failures,
committed-feedback/owner-write gaps, queued prompt edits and multi-prompt native
turns still need recovery or explicit pending behavior qualification through the
real composed Host. The source owner above does not by itself deliver these.

Full parent scope is unchanged: Codex and DSH client/backend qualification,
Overview, Adapters, Threads, Decisions, Evolution, Evidence/Diagnostics and
Appearance; movable/skinnable companion; fresh Linux/Windows lifecycle,
resource/accessibility/packaging checks; and the ordered security-last lane.
No live activation, automatic Evolution cycle, external provider/model call,
benchmark/archive mutation, installer/deployment/publication or current-chat
handover occurred. The parent plan remains active and incomplete.

## Authenticated DSH owner summaries in Threads and Evolution: snapshot 75

The existing private DSH owner now exports its closed, content-free learning
summary through the existing authenticated adapter observer. The Host reads only
the exact active Agent object, conversation binding, generation and writer; it
checks the returned owner/thread binding and summary digest. Foreign bindings,
revoked graphs, failed reads and malformed summaries produce **unavailable**
with null counters, never a last-success fallback. Unsupported readers remain
unreported. Disabled summaries now bind the actual authenticated DSH Host/thread,
not the shared lifecycle's unconfigured placeholder participant. Reads introduce
no ledger write, provider request, feedback database or new connection.

Production Host and disposable composed-Host observer callbacks request owner
summaries only for the first sixteen candidate rows. Projection and authenticated
client validation reject unknown/private fields, invalid count relationships,
null summaries and bad digests. The existing 12-KiB row/16-KiB wire budgets remain;
omitted Agents are counted without partial summary truncation. The Rust bridge
preserves the closed payload as optional `learningFeedback`, and Threads shows
disabled, unavailable, no-records and pending/retained counts separately from
native turn state or plan completion. No note or hidden reasoning text is shown.

Evolution has a separate keyboard-accessible DSH disclosure, with Host epoch,
observation time, owner binding/observation/checkpoint references and explicit
omitted-row limits. It does not aggregate DSH rows into the Codex thread page or
join them to the independent candidate inbox or Evolution ledger. Opening,
refreshing and visible polling of Evolution now request this existing adapter
source; hidden-window polling still pauses. Pending, failed, incompatible,
changed-source and expired reads withdraw DSH counts. This does not accept notes
as instructions, prove improvement, apply lessons or admit an Evolution cycle.

The actual pinned native `MessageFeedbackService` test now reaches the owner,
existing private Unix observer and real authenticated client. It proves exact
summary delivery, absence of raw note/answer text, write-free reads, foreign
summary refusal, Agent-object ownership and count withdrawal after graph
revocation. A private-worker test independently proves actual-owner binding for
the default disabled posture. These construction tests do not qualify a complete
installed browser/Host session or turn on learning in the ordinary launcher.

Final current-source verification:

- DSH observer, Host owner and private preparation suite: **88/88**, zero
  failures/cancellations/skips, 100.338 seconds.
- Shared adapter/thread observation suites: **33/33**, zero failures/skips.
- Dashboard source tests: **79/79**, zero failures/skips. Includes pending read,
  source replacement, malformed/private fields, distinct owner postures and
  expiration; polling expectations include Evolution's new adapter dependency.
- All native Rust unit tests: **16/16**, zero failures/ignored tests, using the
  pinned desktop overlay, locked dependencies and offline Cargo. This compiles
  the actual native bridge and checks its UI serialization; it is not a native
  GUI or installed package acceptance test. The first clean test compilation
  took 19m04s and recreated approximately **2.0 GiB** of ignored `src-tauri/target`
  build cache; this is build storage, not measured Companion runtime memory.
- Real Chromium navigation regression: **PASS**, no uncaught browser errors.
  New checks cover keyboard disclosure, 340-pixel count/provenance wrapping,
  pending-read withdrawal, incompatible/private-field refusal without changing
  independent cycle evidence, and the same owner summary in Threads. Uses test
  bridge fixtures, not native Host transport or a Windows/Linux installed GUI.

Reproduction commands (from the checkout unless otherwise indicated):

```sh
cd implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter
node --test test/web-adapter-observation.test.mjs test/web-host-owner.test.mjs test/web-owned-preparation.test.mjs
# From codex-app-server-wrapper:
node --test test/adapter-observation.test.mjs test/thread-observation.test.mjs
# From desktop-companion:
node --test ui/dashboard.test.mjs
# From checkout root:
tools/toolchain/run-desktop cargo test --locked --offline -j 2 --manifest-path implementation/agent-reasoning-engine/apps/desktop-companion/src-tauri/Cargo.toml -- --nocapture
LD_LIBRARY_PATH=/home/vlad_/.cache/ms-playwright/user-libs/usr/lib/x86_64-linux-gnu ARE_PLAYWRIGHT_ROOT=/home/vlad_/.npm/_npx/31e32ef8478fbf80/node_modules/playwright-core node implementation/agent-reasoning-engine/apps/desktop-companion/scripts/test-navigation-browser.mjs
```

The initial browser attempts lacked `libnspr4.so` in the default environment;
the existing user-library directory above restored the browser check without
installation. Browser execution then exposed the missing Evolution adapter
refresh dependency, which was fixed and retested rather than hidden by a fixture
refresh. The first graph run also hit a disposable witness startup timeout; the
rerun completed that witness and all its structural/drift checks.

Snapshot 75 refreshes only this unit's changed source rows. The read-only source
closure now also pins `src/web-adapter-observation.mjs`, used by its updated
native-owner test. Source counts are **342/352/353**, all three material digests
match, and every changed unit row independently verifies. Every-pin verification
still finds exactly the same seven concurrent non-unit mismatches listed under
snapshot 74. They were not repinned or overwritten. The final graph suite passes
five subtests; complete-source qualification and its enclosing parent fail with
`source.pin-mismatch`. New imports in the concurrent router work have not been
qualified as a complete profile closure.

Task-session/context-builder controlled this bounded F1 source unit with the
existing parent DAG and seven-panel scope, owner/journal/observation/bridge/UI
selectors, exact write scope and the checks above. Native-inline execution,
existing source implementation authorization, no helper delegation or fallback
router; no reusable spell/sigil experiment was performed. The source unit is
implemented and tested, while the full product remains incomplete.

Next product frontier: explicit native-note review/revision and retraction,
owner crash-gap reconciliation and actual scoped model-context application;
configured private Host startup and composed-session qualification are still
required. All original Codex/DSH client/backend qualification, seven UI features,
movable skins and fresh Linux/Windows lifecycle/resource/accessibility/package
acceptance remain in scope, with security last. No live activation, provider
call, automatic Evolution cycle, benchmark/archive change, installer/deployment,
publication or current-chat handover occurred in this unit.

## Native pending-note revision and retraction: snapshot 76

This is an F1 source continuation, not completion of the full integration and
seven-panel Companion plan. Native note edits previously created another
pending item, and deletion/rating-only replacement left obsolete notes pending.
The private owner now retires only exact native-message versions, retaining
their immutable pending evidence and source digests. `superseded` and `retracted`
are source lifecycle dispositions, not human dismissal, applied correction,
lesson erasure, model-context application or improvement evidence.

The shared lifecycle adds a closed private `retirePendingFeedback` action with
exact thread, feedback ID, text digest, committed-source digest and disposition.
It checkpoints retirement before removing pending eligibility, rejects changed
identity/digest/disposition and applied lessons, and replays without a second
write. Retired feedback cannot subsequently be submitted as pending, explicitly
applied, or misreported as a human dismissal. An uncheckpointed retirement fails
closed in shared lifecycle replay; arbitrary callers gain no native authority.
The action is not exposed as a new public Codex method or dashboard write control.

The DSH owner validates the existing exact admitted/committed receipts before
retaining a content-free native feedback source in its existing objective ledger.
A separate projected marker follows pending retirement and any new note.
Current heads use native sequence and message digest, never text similarity or
the latest answer. Rating-only replacement clears preceding pending notes;
deletion is exact-message scoped; recreating feedback creates only its new
version. Old/out-of-order delivery cannot resurrect obsolete pending evidence.
Off mode retains source provenance without creating pending learning records.

Reads remain write-free. A missing native-source join, incomplete projection,
or unretained source/marker withdraws counts as `unavailable`, including a native
commit followed by a crash before ARE ingestion. Clean restart can replay and
finish that exact committed input without duplicating feedback. Failed source,
retirement or projected-marker checkpoints instead leave an uncheckpointed file
tail: the existing ledger refuses startup with `reasoning.log-uncheckpointed-tail`.
This unit does not truncate such tails or claim their repair is complete.

Host projection also backfills older same-message native events only when both
receipt kinds match the current owned binding/generation and actual Session
event. This covers pending notes created before snapshot 76, even when their
episode candidate was null. A binding/generation/message-keyed per-Agent cursor
advances only after success, avoiding repeated successful history replay. Lost
cache or failed projection never skips receipt-checked recovery. Unclassified
legacy notes without matching native evidence remain unresolved; no generic
text-to-instruction migration is supplied.

Current-source verification:

- DSH observer, native Host owner and private preparation: **96/96**, zero
  failures/cancellations/skips; 48.969 seconds. Includes actual pinned native
  `MessageFeedbackService` edit/delete, legacy receipt-backed backfill, exact
  cross-message isolation, off mode, out-of-order replay, native-commit crash
  gap, clean fsync restart, and three checkpoint-failure boundaries.
- Shared learning lifecycle plus adapter/thread observation: **75/75**, zero
  failures/cancellations/skips; 2.999 seconds. Includes exact retirement replay,
  rejection of changed inputs and already-applied lessons, no human-dismissal
  conflation, checkpoint withdrawal and legacy Codex behavior.
- Dashboard source regression: **79/79**, zero failures/cancellations/skips;
  1.119 seconds. The UI/native bridge and wire schema were not changed by this
  unit; no new browser, native GUI, installer or OS acceptance claim is made.
- Graph suite: five subtests pass; complete-source qualification and its parent
  fail with `source.pin-mismatch`; 24.969 seconds. Snapshot 76 retains source
  counts **342/352/353**. All three material digests and this unit's source pins
  independently verify. Every-pin checks still find exactly the same seven
  concurrent non-unit mismatches listed under snapshot 74; they were preserved,
  not silently repinned. Complete graph/profile qualification remains open.

Reproduce from the corresponding package directory:

```sh
# dsh-gateway-backend-adapter:
node --test test/web-owned-preparation.test.mjs test/web-host-owner.test.mjs test/web-adapter-observation.test.mjs
node --test test/dsh-graph-manifest.test.mjs
# codex-app-server-wrapper:
node --test test/interaction-learning.test.mjs test/adapter-observation.test.mjs test/thread-observation.test.mjs
# desktop-companion:
node --test ui/dashboard.test.mjs
```

The first shared fault assertion incorrectly expected a usable pending list
after a checkpoint failure; the source correctly returned a fault. The first
three file-backed fault fixtures similarly assumed an incomplete ledger could
reopen; actual recovery refused its uncheckpointed tail. The assertions were
corrected to that existing fail-closed contract and all affected suites rerun.
An independent source review also found and fixed legacy pending-note backfill
and out-of-order backfill eligibility; neither is inferred from only fresh-note
tests.

Task-session/context-builder selected the F1 parent row, snapshot-75 frontier,
shared pending/review/replay/observation selectors, native service CAS/delete,
private source/checkpoint owner, Host admission callback and exact tests above.
Native-inline source work under prior implementation authorization; no helper
delegation, alternative router, reusable-sigil experiment or operational effect.

Next product frontier remains explicit native correction review/revision,
uncheckpointed-tail reconciliation with preserved history, and actual scoped
model-context application. Applied lessons are not automatically revoked by this
pending-only path. Configured private Host startup and composed-session
qualification remain required. All parent Codex/DSH client/backend and seven UI
requirements, movable skins and Linux/Windows lifecycle/resource/accessibility/
package acceptance remain in scope, with security last. No live activation,
provider call, automatic Evolution, benchmark/archive mutation, new native build,
installer/deployment/publication or existing-chat handover occurred in this unit.

## Explicit private native review and checked model-context reuse: snapshot 77

This source unit continues the full integration/seven-panel plan. It does not
complete F1, enable an installed learning profile, or grant dashboard actions.
The private DSH owner now supports explicit review/revision of a current native
note and opt-in `apply-scoped` context construction using the existing objective
ledger and shared learning lifecycle. The ordinary launcher remains disabled.
`off` and `observe`, persisted-policy precedence, legacy Codex records and the
content-free observer schema remain supported without default activation.

### Exact native-source review and retained revisions

The private Host review entry requires its actual live Agent object, qualified
graph and current consumer/thread/writer/generation binding. It crosses only
the existing private gateway worker; there is no public browser feedback-review
RPC, second feedback database or Companion write control. Review requires the
exact current committed/projected native source digest and text digest, a retained
same-message answered episode, quoted span, explicit instruction and
`current-interaction` retention. Unknown fields, changed text, foreign episodes,
obsolete source versions and product-wide retention are refused. Both revision
predecessor fields are required together. Exact review survives fsync restart
and replays without another lesson or acknowledgement write.

Review is explicit Host-attributed interpretation, not automatic conversion of
ratings/notes or independently qualified natural-language semantics. Unreviewed
quoted/reference notes remain pending; the private reviewer selects an exact
nonquoted source span. Source edits, rating-only replacement or deletion disable
future reuse of only lessons currently grounded in that source. Historical
lessons/applications remain retained. A separately reviewed revision grounded in
a newer message is not disabled by deleting its predecessor's source; deleting
the current revision source disables it. No historical evidence is erased.

### Projection and checked dispatch are different frontiers

The exact scoped view is frozen into the owned preparation and system context.
The native validator keeps that optional projection closed, digest-bound,
request/thread-specific and response-only. The view is not exposed to Companion.
Selection/inbox admission creates no application claim in `apply-scoped` mode.
The Host first checks the actual model-request system context and retains its
native model-entry intent with exact preparation bindings. Only then may the
learning owner account dispatched applications. A selected view whose lessons
were revised/disabled before entry is refused; it cannot be silently used or
relabelled as the current view.

Two preparations can share a learning-state snapshot and then enter one native
turn. The shared lifecycle now permits a bookkeeping-only rebase: all semantic
view material, policy, request, instructions and applicability assessments must
remain identical, and the frozen state digest must exist in the owned transition
history. Applications retain the **actual frozen projection digest**, not the
newer bookkeeping view. Unknown options, fabricated historical state and revoked
views are refused without dispatch writes. Legacy records without this optional
projection field retain their exact replay behavior.

The pinned native Session/MessageFeedbackService fixture exercises a completed
answer, explicit note review, next checked model context, answered application,
explicit revision and both predecessor/current-source deletion. Its Host root
and structural graph witness are disposable fixtures, not a fully qualified
installed browser/client profile. Queue plus direct steering records two actual
selected applications idempotently. After the later human message, the earlier
prompt's outcome remains ambiguous under the existing native decoder; only the
unambiguous later episode receives an evaluated outcome. This is not proof that
one answer independently satisfies every prompt in a combined turn.

An additional native edit case confirms the next unfinished dependency: the
checked model context carries the **edited** preparation, while learning currently
joins the original prompt preparation. Entry is refused with
`dsh-learning.model-entry-unverified` and zero false applications. Edited-source
learning/terminal provenance must be implemented before advertising that path;
the test records this gap, not successful edited learning.

### Full-plan resource integration

The added learning projections exposed a real batch overflow: three individually
bounded full-plan preparations composed to **33,894 bytes** in the previous v2
batch. The composer now uses its existing readable, lossless v3 representation
when their combined v2 metadata exceeds the unchanged **32,768-byte** limit,
even if every original preparation is v2. Original schema tags are retained;
independent reconstruction must reproduce every original preparation byte.
Neither obligations, requirements, source items nor learning views are dropped.

Private-worker tests cover all **30 parent integration/UI obligations** with
empty scoped views and with a real reviewed instruction restored after fsync
restart. Three distinct ensuing objectives preserve every requirement and the
instruction through bounded batching. Selection still reports zero dispatched
applications until native model entry. A separate test fills individually
bounded contexts with distinct, nonshared source data: combined overflow is still
refused with an exact size diagnostic. This is a construction/resource proof,
not external-model understanding or installed profile acceptance.

### Verification and scope

Current-source checks (all tool handles terminal before closeout):

- DSH private preparation, native owner, observer and prompt-permit regression:
  **126/126**, zero failures/cancellations/skips; 65.427 seconds, including the
  final edited-preparation refusal case. An earlier 125-check run also passed.
- Shared learning plus adapter/thread observation: **76/76**, zero failures,
  cancellations or skips; 3.657 seconds.
- Intent compiler/reflection: **10/10**, zero failures/cancellations/skips;
  0.321 seconds.
- Dashboard source regression: **79/79**, zero failures/cancellations/skips;
  0.899 seconds. No UI/native bridge edit, new browser/native GUI launch, Rust
  build, installer or Windows/Linux package acceptance is implied.
- Graph suite: five subtests pass; complete-source verification and its parent
  fail `source.pin-mismatch`; 23.441 seconds. Snapshot 77 keeps source counts
  **342/352/353**. All three material digests and this unit's pins independently
  verify. The same seven concurrent non-unit mismatches listed under snapshot 74
  remain, without repinning or concealing unrelated router changes.

Reproduce from the corresponding package directory:

```sh
# dsh-gateway-backend-adapter:
node --test test/web-owned-preparation.test.mjs test/web-host-owner.test.mjs test/web-adapter-observation.test.mjs test/web-prompt-permit.test.mjs
node --test test/dsh-graph-manifest.test.mjs
# codex-app-server-wrapper:
node --test test/interaction-learning.test.mjs test/adapter-observation.test.mjs test/thread-observation.test.mjs
# request-intent-runtime:
node --test test/compiler.test.mjs test/reflection.test.mjs
# desktop-companion:
node --test ui/dashboard.test.mjs
```

Initial targeted tests found a dispatch-replay ordering defect, closed-objective
projection incompatibility and the full-plan batch overflow; source repairs were
followed by reruns. Fixture-only corrections preserved the real objective
continuation protocol, native one-item queue/direct-steer claim semantics,
ambiguous-outcome refusal and the preexisting byte ceiling. No production
objective, native admission or ambiguity guard was loosened to make tests pass.

Task-session/context-builder: native-inline source unit under the existing exact
implementation authorization; strict selector coverage of F1 attribution,
private owner/gateway joins, lifecycle replay, response-only projection, native
entry and full-plan byte limits. No helper delegation or reusable-sigil
experiment; gates admitted the exact source/test/unit-pin/report scope only.
The benchmark/archive handoff was a separate user side request; no benchmark,
archive, Auth or concurrent router mutation occurred in this implementation unit.

Next runnable product work is exact edited-preparation learning provenance and
composed native qualification. Uncheckpointed-tail reconciliation with preserved
history remains open; default startup configuration and installed ownership are
separate operational dependencies. Full Codex/DSH client/backend qualification,
feedback/Evolution provenance and all seven UI panels, floating skins,
Linux/Windows lifecycle/resource/accessibility/package requirements remain in
scope. Security remains last. No live activation, provider call, automatic
Evolution, installer/deployment/publication or existing-chat handover occurred.

## Edited preparation identity and durable replay: snapshot 78

This unit supersedes snapshot 77's edited-preparation refusal for the tested
private native-owner/worker paths only. The complete F1 integration, installed
profiles, Codex branch and seven-feature UI roadmap remain open. Default learning
startup remains disabled; no browser review RPC or dashboard write action was added.

### Actual model-facing episode, unchanged transport identity

The native user message and terminal receipt retain the original prompt RPC ID.
An edit instead owns a separate immutable preparation/learning episode keyed by
the full private queue-edit request key. The learning owner joins the original
dispatch, retained preparation, exact native edit receipt and model-entry
preparation binding. It selects the last applied edit at that model entry's
native event frontier, not the last lexically sorted request. Edit content,
target, item, binding, route/context receipts and model-context digest must agree.
Missing or mismatched edit evidence cannot create a dispatched application.

Completion checks the original terminal receipt against the actual edited user
message and selected preparation. The native decoder accepts the distinct
preparation identity only through its closed optional field; it still requires
the original native RPC ID and exact episode reference. Original and edited
preparations remain in history. An edited answer cannot become an outcome for
the original preparation, and the existing multi-prompt ambiguity refusal is
unchanged. The decoder alone does not authenticate an edit; the private owner
must establish the full source join before calling it.

Admission retries after a checked native entry select the same edited episode
as model-entry retries. Before model entry, apply-scoped admission still returns
`awaiting-model-entry` and creates no application. Observe mode retains evidence
but refuses explicit lesson application with
`learning.feedback-policy-not-applying`; this policy was not relaxed.

### Native and fsync recovery evidence

The pinned native Session/MessageFeedbackService owner fixture covers observe
and apply-scoped modes with one and two edits, a checked model context, missing
edit-evidence refusal without learning writes, duplicate entry, answered edited
attribution and subsequent correction/revision. Its request list is sorted by
random key: the test now resolves the edit from the exact latest native receipt.
The previous intermittent two-edit assertion compared a different preparation,
not the model-facing edit. The observe review assertion was also corrected to
expect the existing non-applying policy rather than weakening that policy.

Two private-worker tests deliberately reverse edit-key lexical order and retain
both actual native edit events. They reopen fsynced stores before model entry,
after retained entry with a lost learning acknowledgement, after the retained
terminal with a lost attribution acknowledgement, and after settled attribution.
They verify origin-ID dispatch/model-entry/completion retries leave objective
ledger bytes unchanged, the final edit alone receives the outcome, changed
original text is refused, and a mismatched model-entry preparation cannot write
learning. These are real private-worker process/reopen and pinned native Session
proofs, not installed browser/profile or external-model acceptance.

### Verification and remaining qualification boundary

All test handles were terminal at closeout:

- DSH preparation, native owner, observer, prompt permit and native history:
  **142/142**, zero failures/cancellations/skips; **44.148 seconds**.
- Shared interaction learning, adapter/thread observations and gateway session
  store: **125/125**, zero failures/cancellations/skips; **3.094 seconds**.
- Dashboard source: **79/79**, zero failures/cancellations/skips;
  **0.710 seconds**. No GUI/build/installer acceptance is implied.
- Graph suite: **5 passing / 2 failing** including its parent;
  **22.009 seconds**. Complete-source qualification still fails
  `source.pin-mismatch`; it is not declared green.
- Snapshot-78 manifests retain **342/352/353** source counts. Independent
  verification confirms all three material digests and this unit's five
  source/test pins. Each manifest still has exactly these seven non-unit drifts:
  `are:packages/codex-app-server-wrapper/src/request-context.mjs`,
  `are:packages/request-decision-router/index.mjs`,
  `are:packages/request-decision-router/src/consequence.mjs`,
  `are:packages/request-decision-router/src/context.mjs`,
  `are:packages/request-decision-router/src/router.mjs`,
  `are:schemas/cli-request.schema.json`, and `are:src/decision-cli.mjs`.
  None was repinned to conceal concurrent work.
- Scoped `git diff --check` and learning-source syntax check pass.

Reproduce from the corresponding package directory:

```sh
# dsh-gateway-backend-adapter:
node --test test/web-owned-preparation.test.mjs test/web-host-owner.test.mjs test/web-adapter-observation.test.mjs test/web-prompt-permit.test.mjs test/web-history-projection.test.mjs
node --test test/dsh-graph-manifest.test.mjs
# codex-app-server-wrapper:
node --test test/interaction-learning.test.mjs test/adapter-observation.test.mjs test/thread-observation.test.mjs test/gateway-session-store.test.mjs
# desktop-companion:
node --test ui/dashboard.test.mjs
```

Task-session/context-builder result: bounded native-inline implementation under
the carried owner authorization. Standard selector pack covers this unit's
identity, native frontier, immutable history, observe/apply distinction, private
worker fsync/replay and exact pin/evidence obligations. Selected sources are the
F1/finishing roadmap, learning owner, history decoder, native-owner/private-worker
tests, shared gateway validation and the three graph manifests. Broader UI,
Evolution, OS and security acceptance remains parent work, not omitted unit
obligations. No delegated handoff, helper or reusable-sigil experiment was used.
The exact source/test/unit-pin/evidence effect was admissible under existing
authorization; no live activation, provider call, benchmark/archive mutation,
Auth/router mutation, installer, publication or current-chat handover occurred.

Next construction frontiers: reconcile reviewed current dependency closure,
prove the composed full-plan DSH journey and complete uncertain-tail recovery
without truncating history. The [finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md)
retains Codex control, operational Evolution, all seven Observatory features,
native Linux/Windows lifecycle/accessibility/resource proof, security last and
stable successor qualification. This source-unit closeout is not goal completion.

## Open Questions

Which explicit private Host startup profile should select off/observe/apply-scoped
learning producer, currently disabled in the ordinary launch path?
How should native ratings/notes be reviewed into explicit scoped correction
instructions without treating arbitrary journal/tool text as a human directive?
The explicit private review and snapshot-78 edited-preparation paths exist, but
general semantic correction interpretation and composed installed-client
qualification remain unfinished. Fresh GUI/package and
whole-parent OS/lifecycle/resource/security-last requirements remain open.
