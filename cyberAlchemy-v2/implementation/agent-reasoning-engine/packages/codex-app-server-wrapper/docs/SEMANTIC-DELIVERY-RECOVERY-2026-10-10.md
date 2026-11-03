# Semantic delivery uncertainty and recovery — source unit 246

## Scope and context pack

Continue the entire B-D-C-P-F-E-U-R-O-S-Q-A finishing roadmap under approval175:
source/offline deterministic work in the wrapper, Companion, DSH adapter,
semantic-input runtime and completion ledger. No real provider/model calls,
native backends, browser/GUI, native builds, installers, activation, release,
default promotion, publication or reuse of consumed native218 permission.
The sixth-owner context-basis packing approval arrived while this unit was in
progress (call_20a89665194b4aafabf7bd8a2a859c2a). It permits source/offline work
in context-basis-runtime without widening runtime effects or the 32,768-byte
budget. It requires a fresh six-owner route before that separate mutation;
this recovery unit's existing five-owner receipt remains unchanged.

Task Session and Context Builder use a deep, direct-local selector pack. No
delegation, runtime handoff, global telemetry write or ontology prerequisite.

| Selected source/selector | Obligation |
| --- | --- |
| [Endpoint client](../src/gateway-provider-endpoint.mjs): invoke/finish/delivered/EOF | Distinguish pre-delivery failure and verified response from unconfirmed delivery |
| [Semantic owner](../../dsh-gateway-backend-adapter/src/web-owned-semantic.mjs): assertReady/completeSemanticTurn/readObservation | Preserve retained attempts, prevent fabricated terminal settlement and automatic redelivery |
| [Preparation owner](../../dsh-gateway-backend-adapter/src/web-owned-preparation.mjs): prepare/capturePreparation | Stop unresolved participant before sources, interpretation or new preflight records |
| [Actual binding join](../../dsh-gateway-backend-adapter/src/web-objective-binding.mjs): identity.consumer_ref | Apply the barrier across Agent threads sharing the same verified Host participant |
| [Private process](../../dsh-gateway-backend-adapter/src/web-are-gateway-process.mjs): close/preparations | Cancel local calls and release local writers without claiming peer quiescence |
| [Worker](../../dsh-gateway-backend-adapter/src/web-gateway-journal-worker.mjs): semantic-complete/close | Exercise actual Node process IPC, not just a mock return value |
| [Provider selection](../../dsh-gateway-backend-adapter/src/web-provider-selection.mjs) | Preserve explicit pinned composition and existing limits |
| [Owner tests](../../dsh-gateway-backend-adapter/test/web-owned-semantic.test.mjs) | Fsync restart, participant isolation, already-admitted Agent, late settlement, existing refusal cases |
| [Process tests](../../dsh-gateway-backend-adapter/test/web-semantic-process.test.mjs) | Real supplied-peer response loss, shutdown, observer state, restart and no further connections |
| [Supplied peer](../test/fixtures/provider-endpoint-peer.mjs) and [transport tests](../test/gateway-provider-endpoint.test.mjs) | Verify authenticated terminal/EOF vs stalled or unconfirmed delivery without real providers |
| [Reviewed graph tests](../../dsh-gateway-backend-adapter/test/dsh-graph-successor.test.mjs) | Exact immutable predecessor, bounded explicit delta and unchanged default selections |
| [Completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md) | Carry full 35 obligations/11 decisions/12 frozen plan refs/seven UI/five OPEN milestones |

Local DAG: owner uncertainty classification → participant admission barrier →
real private-process and durable-owner regression → explicit source successor →
report/ledger. The full CAV2-D65 construction chain remains open.

## Observed gap and implemented correction

Previously, an endpoint request delivered before response loss, or cancelled
locally during shutdown, became a generic terminal semantic `block`. That
completion survived restart as a settled result, although there was no verified
terminal acknowledgement or proof that the peer stopped. A local provider
deadline had the same issue.

The owner now returns `pending` with `dsh-semantic.delivery-unresolved` for a
local deadline or the endpoint's `gateway.provider-delivery-unconfirmed` error.
The fsync-checkpointed attempt remains retained; no semantic completion or
evaluation receipt is written and the local evaluator is not called. Read and
retry of that exact attempt stay available but never invoke the provider again.
The current observer reports `attempt-retained`, null outcome and null retained
evaluator count, not a terminal result or currently running worker.

Preflight now checks both verified thread and participant. Another Agent thread
under the same Host cannot bypass unresolved delivery, including after restart.
Already-admitted preparations also check participant readiness before writing a
new attempt or invoking a semantic provider. Separate participants are not
blocked by the unrelated owner's record. Source reads and objective/checkpoint
writes do not occur after a denied preparation.

Definitive failures are not all converted to uncertainty: authenticated invalid
semantic evidence/foreign owner, pre-delivery authentication failure, and a
finished callback error remain terminal blocks with replay and zero new calls.
A verified successful response still evaluates once and replays after fsync
restart. No callback protocol, candidate default, capsule or budget is loosened.

Trade-off: unresolved work requires evidence-based reconciliation, not clearing
state by restart, creating another Agent, deadline expiry, local abort or a late
unjoined response. Current source has no supported stored-response/quiescence
query, so none is fabricated. This unit fixes unsafe settlement, not the entire
operational recovery workflow; the remaining product work stays active.

## Verification

Final recovery/process tests: 67 passed; actual Host/worker/observer/UI and whole
composition refusal regressions: 86 passed; reviewed graph: 27 passed, two native
tests explicitly skipped. Total 180 passes in 182 cases, zero failures. Focused
preliminary runs are not added. The first graph/cross-run output was unavailable;
their processes were confirmed terminal before new observed terminal runs.

The graph proof preceded the separately approved context-owner source changes.
Recovery246 review SHA `06fccf125de1c1f8beae55f324fc38ae3a7791bb8fdd6e20d384706eb4e4868f`;
derived material `09624471e0c3d65a14a7fabf655b3163c3af5dd429b07fbe9e427c4c616134f4`.
Two exact runtime replacements, no additions; 410 pins, 236 static modules,
715 local imports. No graph writes/downloads, callback origin unproved, serving
lock not established, qualification unqualified. Subsequent owner changes need
their own reviewed successor, not relabeling this historical proof.

Actual route receipt `d97cbe10e09a6f809cc1f662d05ca8e52ace2c5dfca1a0a68aedd182ad33f558`;
context result `e88b9ccf81a7d7fa50d9bc09a23384c0f283b806edb650621378f007c414217d`;
effect result `0b9ce8f87a8be7462a61f96b4be4cc447cabb029ff5e9cc021c6ee3d57e7c479`.
These are nonexecuting routing evidence; actual user approval controls effects.
These are offline Node fixtures and supplied IPC peers, not real provider calls,
native backend/GUI tests or release qualification. All five milestones remain OPEN.

## Open Questions

- What supported authenticated stored-response or quiescence evidence will
  reconcile an outstanding delivered request without redispatching its input?
- A participant-wide recovery barrier needs owner-wide dashboard diagnostics,
  including old attempts whose Agent no longer appears in the current list.
- Older generic blocked records lack delivery provenance. Do not rewrite or
  reinterpret private/live history as new proof of delivery or quiescence.
- Context packing, remaining correction/control/feedback/Evolution/UI work,
  native writers/history/tools/recovery, packaging/resources/operations,
  security Q last, qualification and separate activation A remain in the
  [full finishing ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).
