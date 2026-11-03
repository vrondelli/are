# DSH durable intent and correction — source candidate 240

This completes a source/offline dependency step, not the whole ARE product.
B-D-C-P-F-E-U-R-O-S-Q-A,35 obligations/11 decisions/12 frozen plan references/
seven UI surfaces/five OPEN milestones remain in scope. Approval175 covers the
five source owners and offline fixtures only; pending178 context-basis-runtime
expansion remains unanswered/unmodified. Prior218 native approval is consumed.
No native DSH/Codex backend, GUI/browser, real provider/model call, Cargo build,
installer/install, activation, release/default promotion, publication/commit/push.

## Task-ready context and decisions

Task Session and Context Builder kept this implementation attached to the actual
DSH request, existing interpretation owner, durable predecessor and strict
admission consumer. This is local execution; no subagent, native handoff or
global telemetry. The compact context pack uses these obligation-linked selectors:

| Obligation | Controlling source selector |
| --- | --- |
| One supported request path | [Owned preparation](../../dsh-gateway-backend-adapter/src/web-owned-preparation.mjs), `prepare`: verified conversation identity, objective interpretation, preflight envelope and final checkpoint. |
| Existing interpretation semantics | [Intent lifecycle](../src/intent-lifecycle.mjs), `prepareCodexIntentLifecycle`: the actual compiler, correction detection, reflection and inspection pipeline; no Codex factory is constructed. |
| Provider ABI and predecessor | [Compiler](../../request-intent-runtime/src/compiler.mjs), `compileRequestIntent`; [reflection](../../request-intent-runtime/src/reflection.mjs), `detectCorrection`/`materializeIntentReflection`. |
| Contract / control preservation | [Contracts](../../request-intent-runtime/src/contracts.mjs), `materializeIntentContract`/`verifyIntentContract`/`materializeUserControlProfile`; [inspection](../../request-intent-runtime/src/inspection.mjs), `projectIntentInspection`. |
| Durable proof, not a memory-only map | [Reasoning owner](../../reasoning-state-runtime/index.mjs), `recoverReasoningStateLedger`/seal/checkpoint; same append-only fsync objective ledger, no second writer. |
| Exact local owner / callback configuration | [Binding capture](../../dsh-gateway-backend-adapter/src/web-owned-provider-bindings.mjs), `captureDshOwnedProviderBindings`; [selection](../../dsh-gateway-backend-adapter/src/web-provider-selection.mjs), `loadDshOwnedProviderSelection`. |
| Admission joins | [Prompt permit](../../dsh-gateway-backend-adapter/src/web-prompt-permit.mjs), `validPreparationFor`/owned projection: closed request/context/objective shapes, unchanged32768-byte budget. |
| Feedback must use the actual interpretation | [Learning owner](../../dsh-gateway-backend-adapter/src/web-owned-learning.mjs), `capturePreparation`/`recordDispatch`: learning identity remains distinct from intent identity. |
| Whole goal and residue | [Roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md), execution order; [ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md), Snapshot239 and pending178. |

Existing dependencies are present and actual175 authorization permits the source
changes. Source construction is the runnable frontier; real interpreter selection,
native acceptance, resources/operations, security and activation remain separate
residue. No pending operational choice was treated as source implementation
permission. The existing quiet/current-interaction control defaults are retained;
no new retention policy, user-control endpoint, automatic lesson adoption or
benchmark signal is enabled.

The implementation uses the existing shared lifecycle rather than duplicating
interpretation algorithms in DSH. Its Codex-named message adapter reads plain
text input; it neither instantiates Codex nor grants Codex session authority.
The trade-off is an explicitly DSH-owned durable record and admission validator,
while the shared owner retains compilation/correction semantics. A complete
intent/correction pair is required when selected: no half-enabled callback path
or silent fallback. Semantic completion remains a separate post-turn consumer.

## Implemented dependency chain

[DSH intent owner](../../dsh-gateway-backend-adapter/src/web-owned-intent.mjs)
consumes only the verified current request and captured callbacks. The opt-in
endpoint accepts either objective-only or exactly objective+intent+correction,
one actual Host consumer, interaction-bound lane, no remote requirement seed.
Unsupported semantic callbacks still fail at construction. Objective-only and
unselected defaults preserve previous behavior; existing durable intent cannot
silently be reopened under those defaults.

After objective resolution and context preflight, the owner reads the exact
preceding scoped record and calls the existing intent/correction lifecycle.
One cumulative1–30000ms deadline (default1000ms) bounds both phases; callback
AbortSignal reaches the real endpoint and timer cleanup runs on every outcome.
Known deterministic correction cues remain the shared owner's fast path;
otherwise the explicitly selected correction callback sees the recovered
contract. Invalid provider output, objective mismatch, ask/block disposition,
timeout or an oversized record refuses preparation without a fallback contract.

Successful records are closed `are.dsh-owned-intent-record/v1`, bounded16384bytes,
with exact consumer/conversation scope/thread/request, objective state/resolution,
context envelope, contract, reflection, inspection and previous event digest.
Request digest binds the shared lifecycle's normalized text; the original prompt
content remains independently bound by the existing preparation content digest.
Contract rematerialization, reflection shape/digest, fixed control-profile
inspection and record digest are revalidated. Reflection retains current-interaction
scope, not permission to apply lessons or run Evolution.

Before recording, the current writer/binding, selected plan and actual source
verification are checked again after callbacks. Unchanged source-snapshot hashes
cannot hide an `ok:false` verification result. The record is appended, sealed
for its exact consumer/request and manually checkpointed with its exact subject.
The final preflight checkpoint also includes the intent event/digest. Model
context receives the actual record/event/checkpoint; objective binding names its
record digest. These interpretation checkpoints are not model admission/dispatch.
Later context-size refusal can retain interpreted state without delivering a turn.

Recovery scans the closed chain by consumer+scope+thread, validates every scoped
predecessor and finds a matching fsync checkpoint whose epoch contains that
event and exact consumer/request. An uncheckpointed latest tail cannot be
replaced by an older head. The underlying file-ledger owner may reject such a
tail even earlier. A valid generic checkpoint cannot legitimize a foreign
intent predecessor. A partial append/seal/checkpoint failure faults this owner;
successors are refused before source loading or any repeated callback.

Admission validates the full intent projection, not just a supplied transport
hash: exact request/conversation scope/thread, objective description/state/
resolution, context envelope and binding record digest must agree. Intent cannot
be stripped, transplanted or changed by resealing the outer context digest.
Existing plan/learning shapes and lossless planned-context reconstruction remain
closed. No cap raise, scope shrink or special unverified context bypass.

When learning is configured, its preparation now retains the actual validated
compiled contract, including construction directives, instead of making an
objective-only substitute. Learning's episode identity remains distinct; the
existing dispatch/outcome/feedback owners and modes are unchanged. Without the
selected intent path, the old learning behavior remains unchanged.

The same existing Host/worker/process constructs and invokes real endpoint
callbacks without a second transport/model write path. Its shared read-only
provider observation now correctly reports three explicit bindings and intent
enabled for this selected bundle. Semantic evaluation remains disabled and
successful authenticated transport remains unqualified. Existing Companion UI
validation/rendering supports this closed shape; no Rust/native GUI proof is claimed.

## Verification

[Owner fixtures](../../dsh-gateway-backend-adapter/test/web-owned-intent.test.mjs)
exercise actual DSH preparation, file-backed journals and conversation bindings:
exact correction predecessor after restart; admission tampering; lost profile;
uncheckpointed and foreign predecessor tails; throwing/mismatched/ask/oversized
providers; cumulative timeout/abort; writer withdrawal; partial checkpoint fault;
callback-map mutation; source revalidation and actual Observe contract retention.

[Process fixture](../../dsh-gateway-backend-adapter/test/web-provider-process.test.mjs)
selects the three-callback endpoint and invokes it through the real private
worker/sidecar, not a substitute preparation API. A deterministic authenticated
Node protocol peer returns explicit test candidates, not model interpretations.
After process restart it observes objective,intent,objective,correction,intent
calls, the exact preceding contract, accepted bound context and unqualified
transport. Token never appears on the wire. No native harness/model/provider call.

Final core/owner/process/endpoint/observer/Codex lifecycle/wholefeature/UI/baseline
run142/142 pass,40292.955242ms,0fail/cancel/skips. Fifteen new owner cases and one
new actual-process case are included. Five filtered legacy default/plan/restart/
foreign-binding/scoped-learning fixtures pass,20100.735344ms; no native Host body.
Earlier140-case pass is superseded, not double-counted. Preliminary10/12 owner
run exposed test assumptions: file recovery already refused an uncheckpointed
tail before DSH; the writer fixture called a nonexistent release method instead
of actual `drain`. Tests now prove those real owner boundaries without weakening
production checks. Subsequent22-case owner/process pass is also superseded.

Final graph27/29 pass,2explicitnativeSKIP,127567.511139ms. Actual406sourcepins/
232staticmodules/694literal local imports/3525278sourcebytes;523packages/
25509files/224470900bytes/14native-file hashes verified with zero output writes
or downloads. Callback origin unproved, serving graph lock not established,
qualification unqualified. Review SHAca7b138cc5673315d6cfcc8dec2a892786dd0e248596d463b99a28f63c421143;
derived materialb3ba1cdfe8c4383589f945a669792236abc67e29785d57d1be7181d68e54b0df.
Current-unit aggregate174 distinct passes/176 cases/2nativeSKIP,0fail/cancel.
Ten syntax checks,sixteen local report links and scoped whitespace checks pass.
All test handles terminal and fixture finalizers complete. The explicit240 review uses
exact236 ancestry, retains immutable237/238/239 reviews and the recorded238 fixture
lease delta, and lists nine replacements/three additions below unchanged16 rows.
Thirteen retained/default/profile/parent/review file hashes are unchanged.
This does not promote a default profile or install/provision an interpreter.

Wholefeature still refuses25519+12473>unchanged32768, retains35 obligations/
11 decisions/12 references through Observe/fsync restart, and records zero model
entry/dispatch/publication/Evolution signal. Current baseline PASS reads40 sources,
five OPEN milestones and product_qualifiedfalse. These passing tests are bounded
source evidence; the full supported product journey remains unproved.

## Open Questions

The whole roadmap and completion ledger remain the owners of remaining work:

- Verified post-completion turn/context/runtime-journal-cut/domain/portable
  semantic profile and receipt joins; no semantic callback registration yet.
- Pending178 lossless whole-context packing; no shrinking35/11/12 or raising32768.
- Real interpreter provisioning/selection/qualification; durable reconciliation
  of uncertain delivered endpoint requests across process restart.
- Native intent/correction/question/user-control journeys, feedback/trust/Observe/
  supplied-evidence Evolution and full seven-surface data-backed joins.
- Native Rust/GUI/writer/history/tools/recovery, current Linux/Windows artifacts,
  whole-product resource limits/measurements, operations, securityQlast, activationA.

ARE-owned controlled Codex first; stock Desktop separately qualified. Observe
inactive; supplied-evidence Evolution first; TUI retired. No milestone is closed
by a finite source unit or a diagnostic flag.
