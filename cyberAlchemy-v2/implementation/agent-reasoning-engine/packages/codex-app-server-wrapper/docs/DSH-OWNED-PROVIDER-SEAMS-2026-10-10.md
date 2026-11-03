# DSH owned provider seams — source candidate 238

This is implementation evidence, not a selected interpreter, installed profile,
native-client qualification, activation or release. The entire finishing roadmap
remains in scope: B-D-C-P-F-E-U-R-O-S-Q-A, 35 obligations, 11 decisions, 12 frozen
references, seven UI surfaces and five OPEN milestones. Approval175 permits only
the five approved source targets and offline tests; pending178 does not authorize
context-basis-runtime changes. Prior218 native-test permission is consumed.

## Task-ready source context and owner analysis

The Task Session and Context Builder skills influenced this work by keeping the
actual owner APIs, verification surface and unresolved joins explicit. No native
handoff, subagent, global telemetry write, default promotion or live effect ran.

| Callback | Actual consumer and current DSH gap |
| --- | --- |
| `objective_provider` | [Owned objective lifecycle](../src/objective-session-lifecycle.mjs) accepts `provider`; [DSH preparation](../../dsh-gateway-backend-adapter/src/web-owned-preparation.mjs) previously omitted it. This candidate adds actual trusted in-process injection. |
| `intent_provider` | [Intent lifecycle](../src/intent-lifecycle.mjs) compiles a request and projects a validated contract. DSH needs durable predecessor/recovery and a validated, budgeted model-context join; its learning runtime's synthetic contract is not evidence of this callback executing. |
| `correction_provider` | The same intent owner requires the preceding verified contract. DSH must preserve correction provenance, user control and intent history; callback registration alone cannot supply that history. |
| `semantic_input_provider` | [Semantic completion](../src/semantic-completion.mjs) runs after completion and requires a verified runtime-journal cut, bound turn/context, domain selection and verified semantic profile. [Owned preflight](../src/preflight.mjs) is synchronous context composition, not this consumer. DSH learning completion cannot substitute for the semantic evaluator's turn/journal evidence. |

DSH does not use the Codex wrapper factory. Constructing that factory only to
obtain positive diagnostics would leave the real DSH request path disconnected.
The [actual DSH process](../../dsh-gateway-backend-adapter/src/web-are-gateway-process.mjs)
still does not provision named remote endpoint callbacks; its provider observer
continues to report that absence without claiming zero local reasoning activity.

## Implemented dependency step

[Capture](../../dsh-gateway-backend-adapter/src/web-owned-provider-bindings.mjs)
accepts an explicit nonempty Map with at most 128 trusted owner entries:

```js
new Map([[journalDerivedOwnerRef, {
  lane: 'interaction-bound',
  providers: {objective_provider: trustedObjectiveCallback},
}]])
```

Pass it as `provider_bindings` to `createDshOwnedPreparationRuntime`. The owner
reference is the normalized `dsh-host:` identity derived from the verified
principal/workspace/adapter join, not a browser label or the separate journal
queue-consumer ID. Rows and callback descriptors are copied without invoking
accessor getters. Later Map/row mutation cannot retarget the captured callback.
Invalid owners/lanes, accessors, symbols, empty maps, unknown callbacks and
unsupported intent/correction/semantic/seed callbacks fail at construction.

The real preparation normalizes the current owned binding, requires a selected
matching owner before loading sources or recording a plan, and delegates to the
existing objective lifecycle. Its provider receives the actual owner-materialized
state, exact request, context, optional requirement snapshot and AbortSignal.
The existing owner validates proposals, enforces deadlines (default1000ms,
explicit1–30000ms), records/checkpoints interpretations and refuses replay.
Supported deterministic cues remain local; callback selection does not force a
model call. Null/default bindings preserve the previous path.

The existing post-interpretation binding recheck remains necessary: withdrawing
the writer during the callback retains a checkpointed interpretation but returns
no preparation/admission. In the draining-writer fixture, the journal refuses the
interpretation observation even before that recheck; the runtime faults and
refuses successors. Its durable interpretation is retained, not erased or
treated as dispatch. This seam has no second writer or direct model path.

## Verification surface

[Actual-owner fixtures](../../dsh-gateway-backend-adapter/test/web-owned-provider-bindings.test.mjs)
use disposable file-backed gateway/objective journals and verified conversation
bindings, not a substitute objective resolver. They cover callback execution,
exact identity/ABI, captured-map mutation, returned context-to-resolution join,
durable replay refusal, invalid proposal, provider failure, deadline/abort,
owner mismatch before source loads/writes, unsupported callbacks at construction,
writer withdrawal during interpretation and deterministic-cue preservation.
Fixtures make no real provider/model request and launch no DSH/Codex backend.

The same actual DSH preparation also consumes a callback returned by the real
owner-verified, pinned `backend_agent: dsh` endpoint client, through the existing
disposable Node-only authenticated protocol peer. The peer returns an explicit
deterministic test proposal, not an interpreter/model result. Request identity,
exact input and callback kind reach the peer only after authentication; no token
is on the wire. Bad peer authentication delivers no context or objective event.
A mismatched reply quarantines uncertain delivery, denies preparation and makes
a successor request send no second transport request. The successfully joined
transport remains `unqualified`; this does not provision the production Host.
Peer/client/socket cleanup completes before fixture journals/directories removal.

The [238 graph review](../../dsh-gateway-backend-adapter/config/dsh-host-owned-successor-review-2026-10-10-providers238.candidate.json)
retains all four immutable237 replacements, adds one explicit preparation
replacement and one capture-module addition to the exact derived236 parent.
The existing 16-row review budget is unchanged. Prior reviews, frozen source
profiles, release020 and runtime/native/package identities remain unchanged.
Graph verification is static/source evidence; no serving lock or provider/native
semantic qualification follows from it. Test results are recorded below only
after execution and in the completion ledger.

Terminal verification: the final DSH callback plus existing endpoint suite passed
39/39 (13 new DSH cases, 26 existing IPC cases),19621.009121ms. The separate
core/whole-feature/UI/observer/endpoint suite passed95/95,24691.934682ms;26 IPC
cases overlap and are not counted twice. Graph tests passed27/29 with2 explicitly
skipped native cases,184371.287297ms. Actual graph:404 pins,230 literal-static
modules,682 local imports,3499953 source bytes;523 packages,25509 files,
224470900 package bytes and14 native file hashes. Zero output writes/downloads,
callback origin unproved, serving graph lock not established, unqualified/none.

Review SHA256 `362e1006207c9d4706de051190eaa209aa0f3a45ed897998879659f403a4ae6f`;
derived material `06e9ddb493ed8cec5dffd2956b4fdf8e6d4558d54601e35a633e120d0e0463df`.
Preparation source22293bytes/SHA256
`65ecf307cb7f797e3ed46500ef75d7622d0994f8fc38370fc2d7e7a1b8508648`;
capture source2314bytes/SHA256
`57ed0c82d7b5cb7555e1fe14bff8aa7116b26fb05dfc5f5796b2a085b0816d9f`.
Five JavaScript syntax checks and nine report links passed. Current finishing
inspection passed40 source reads while retaining35 obligations,11 decisions and
five OPEN milestones; product_qualified remainsfalse. The full-feature regression
still refuses25519+12473>32768bytes, retains35/11/12 across Observe/fsync restart
and makes zero model entries, dispatch/publication or Evolution signals.

Initial assertions wrongly read a nonexistent nested model-context resolution
and expected the later binding refusal for writer withdrawal. Inspection of the
actual flattened digest join and earlier journal refusal corrected the tests,
not production boundaries. The final39-case run includes both corrected cases.

The broader five-file run reached terminal state:91/94 passed,3 failures,
736151.134054ms. One was the already-corrected writer-drain assertion in its
earlier loaded test worker. Two were the long finishing35 round-trip cases
(90755.014777ms and91002.056555ms). They successfully encoded/recovered ordinary
three-row batches at32756/32737bytes, then the private worker denied preparation.
The fixture's binding lease was only60000ms; its final fresh-worker continuation
occurs after lengthy collision/negative protocol witnesses and therefore after
expiry. The normalizer correctly refuses expired bindings. This is not evidence
for raising the byte cap or bypassing expiry.

Only those three long positive offline cases now request a600000ms disposable
fixture lease and assert it remains current before restart. The fixture helper's
default remains60000ms; production leases/expiry/caps and explicit expired-owner
negative cases are unchanged. The filtered rerun passed3/3,218080.579915ms;
finishing35 cases took94305.524338/99300.119139ms and passed their final restart/
continue requests without erasing requirements, changing prepared bytes or
raising the cap. Filtering supplies no fresh evidence for unrelated cases.

Final composite verification covers219 distinct passing cases and2 explicitly
skipped native cases. This combines the95-case suite,13 new DSH cases,84 other
owned/default/restart cases (the two lease failures repaired by the3-case rerun)
and27 graph cases; repeated IPC and already-passing filtered cases are counted
once. It is not a claim that the original94-case run was clean. All recorded
process handles reached terminal state and fixture finalizers completed. Six
syntax checks, nine report links and scoped whitespace checks pass. This finite
source step is complete; the full product and provider integration are not.

## Remaining dependency DAG

1. Closed trusted objective owner injection (this source step) precedes explicit
   DSH endpoint/profile provisioning and process-boundary re-verification.
2. Durable DSH intent predecessor/recovery precedes correction handling; both
   precede a validated shared-budget intent-to-model-context join.
3. DSH completion-to-turn/context/journal-cut witnesses plus verified portable
   semantic profile precede semantic callback/evaluator/receipt binding.
4. All real consumer joins precede honest active-binding observation and positive
   whole-feature journeys. A registered endpoint is not a qualified interpreter.
5. Lossless full-context packing remains separately blocked on unanswered178;
   do not shrink 35/11/12 or increase the32,768-byte cap to manufacture success.
6. Native GUI/Rust, writer/history/tools/recovery, Linux/Windows artifacts,
   resource/operations, securityQlast and activationA retain their original
   requirements and authorization boundaries.

## Open Questions

- How should the verified DSH Host owner ID map to explicitly pinned endpoint
  selections while preserving gateway-only credentials across its existing
  private worker/process boundary? No token-in-argv/browser/backend forwarding.
- Which exact DSH native events can supply the semantic owner's verified journal
  cut and context-bound completion without synthesizing receipt authority?
- Which durable intent schema/context budget join preserves the entire plan and
  correction lineage, including restart and uncertain delivery?
- Which real interpreter will be explicitly selected and independently qualified?
- When will pending178's exact owner expansion be answered? No approval inferred.

Uncertain-delivery recovery, interpreter selection, packaging and full release
completion remain owned by the finishing roadmap/completion ledger.
