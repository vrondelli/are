# Gateway explicit-provider binding diagnostics

Status: Snapshot234, 2026-10-10; source/offline evidence, not operational qualification. Parent: [finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md). Previous construction: [factory handoff](GATEWAY-PROVIDER-HANDOFF-2026-10-10.md).

## Outcome and actual gap

The [factory](../src/gateway-wrapper-factory.mjs) now exposes `inspectProviderBindings()`. The actual [gateway CLI](../bin/are-codex-gateway.mjs) creates one factory, uses it for every wrapper and includes its captured binding observation in the existing `are.gateway-ready/v1` record. It no longer leaves readers to infer provider attachment from a profile switch or the word ready.

The inspection found the precise remaining handoff: [managed-session](../bin/are-managed-session.mjs) launches that CLI as a child process. An in-memory Map of callback functions cannot cross that process boundary. The CLI still supplies no bindings. The existing [managed supplied-evidence command](../src/managed-supplied-evidence.mjs) is an Evolution preparation entry, not an intent/correction/semantic-completion provider loader. These are separate components, not redundant working integrations.

This change implements binding diagnostics only. It does not finish operational provider selection, introduce arbitrary module loading, choose an interpreter/model, invoke callbacks, or add a provider daemon. It does not change the observer protocol, native bridge or dashboard: a future UI join must validate and label these facts, not treat a startup record as active-runtime readiness.

## Closed meaning and resource boundary

- Source: captured factory configuration. The immutable observation distinguishes profile feature booleans from each declared consumer/lane's explicit callback keys.
- States: `none-bound`, `explicit-bindings-present`, or `unavailable`. None-bound means no explicitly registered callbacks; it does not claim that all existing deterministic wrapper defaults are absent. Bound means membership, not implementation verification or successful evaluation.
- `invocation_posture: not-observed`, `qualification: unqualified`, `authority_effect: none` always remain. Even a test-invoked callback does not become evidence of qualified semantic interpretation.
- Observation lists only configured identities, lanes and fixed callback names. It never serializes function bodies, inputs, outputs, owner profiles, module port, paths, tokens or private provider error details.
- Inspection calls no wrapper constructor, callback, continuity/plan provider or late Evolution intake getter. Configuration and bindings cannot be retargeted by later caller mutation; observation is static, not a freshness/liveness probe.
- At most128 consumer rows,256 JavaScript code units per identity and128 KiB serialized material. Oversize withholds all rows/counts with `gateway.provider-observation-budget-exceeded`; it neither truncates the scope nor reports a misleading empty set. A material digest binds the metadata, not callback code or authenticated history.

Whole feature context still exceeds the unchanged32,768 limit. The actual factory/default-wrapper and independent Observe/fsync-restart regressions retain all35 obligations/35 requirements/11 decisions/12 references while refusing dispatch. No positive full-feature journey follows from these negative checks.

## Validation and source identity

Initial four focused cases failed on the absent inspection/CLI seam. Final combined source suite:65/65pass,zero failures/skips/cancellations,6,222.947225ms; includes12 factory cases,8 portable bundle cases,actual full-feature refusal/restart and44 whole-baseline cases. The copied package exercises observation without original checkout reads and preserves owner-verified semantic identity.

Separate [provider234 reviewed successor](../../dsh-gateway-backend-adapter/config/dsh-host-owned-successor-review-2026-10-10-provider234.candidate.json) retains all provider233 replacement rows and other additions exactly; only the factory addition's bytes/digest/reason change. Actual DSH suite27/29pass,zero failures/cancellations,two explicit native opt-in skips,83,902.5821ms. Distinct current union92pass/94cases/two skips. No native option was enabled.

Actual source graph:401pins,227staticmodules,671literal-local-imports,3,465,985sourcebytes;523packageinstances/25,509files/224,470,900packagebytes/14native files hashed. Zero output writes/downloads. Callback origin unproved, serving graph lock not established, unqualified. Material digest `a48bbe8b3d031ebace5e80c80214ddb7da93c5a2f65c0b456d12880f8f4c8fa4`.

The graph does not pin the CLI entry; its source-seam fixture, syntax check and exact entry digest separately bind this producer change. No real gateway-ready record or GUI display was produced this turn, because native/backend launches are outside scope. Syntax/scoped whitespace pass; actual finishing inspectorPASS/40sources/35obligations/11decisions/fiveOPEN/product_qualified:false.

- `packages/codex-app-server-wrapper/src/gateway-wrapper-factory.mjs`: 7719bytes, SHA256 `69eb6bc657160c2d37aa171ac93a13ce59ab040c2cec6d0ff180bbe2fd5bc754`.
- `packages/codex-app-server-wrapper/bin/are-codex-gateway.mjs`: 29694bytes, SHA256 `091453cddd9019ad33f10fdc228e59fbfd3fd08f55d5413763182184c0d325de`.
- `packages/codex-app-server-wrapper/index.mjs`: 8537bytes, SHA256 `0f7efe4d584b05f1e1339596865b00650e3bbb0f29ccb6c845c31b37b60c701d`.
- `packages/dsh-gateway-backend-adapter/config/dsh-host-owned-successor-review-2026-10-10-provider234.candidate.json`: 12172bytes, SHA256 `f2d4fb80314c7ea2336da2d887119d898f62aa6c79a86159c52d582a865656c5`.

Frozen alpha2/alpha17/release/plan selections and provider233 review were measured unchanged. Neither prior source evidence nor graph verification becomes an installed verdict for this successor.

## Task and next dependency

TaskSession/ContextBuilder: local bounded provider-diagnostic unit under actual five-target source/offline approval175. Standard14 controlling sources with named provider ABI/owner reads; no delegated/native runtime handoff or global observability mutation. Source producer/fixture unitPASS; operational handoff remains incomplete. Report and [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md) synchronized; no new competing roadmap or milestone closure.

Next operational provider source work must address the actual process boundary, not add another unused constructor seam: an explicitly selected, consumer/lane-bound data protocol to an owned provider endpoint, with bounded requests, identity/correlation, timeout/failure handling and no ambient default/code loader. Such source construction does not choose or launch a real provider or authorize model requests. Its results must still pass the existing intent/objective/semantic owner validation; a transport reply or callback presence is not authority or classification accuracy. The exact real provider/ownership selection and joined journeys remain open.

Pending context-basis-runtime proposal178 still requires the actual human reply before owner packing/refresh/reuse/portability/consumer receipts are changed. Do not reinterpret this goal continuation as that approval. Existing five-target source work can proceed independently. Native218 approval is consumed.

Whole B-D-C-P-F-E-U-R-O-S-Q-A/35/11/12/sevenUI/fiveOPEN remains active: positive full-feature provider/correction/completion/feedback/trust/Observe/supplied-evidence Evolution joins, exclusive native writer/tools/history/config/recovery, Linux/Windows artifacts/UI/resources/operations, final securityQ and separate activationA. OwnedCodex first,stockDesktop separate,TUIretired,Observeinactive. No native Codex/DSH/GUI/model/provider/build/installer/install/activation/release/publication/default promotion.

## Open Questions

- Which owned provider endpoint and explicit process-owner selection carry the five existing callback ABIs without losing scope, verified context or confidential data? Protocol construction and real interpreter qualification are different requirements.
- How should current runtime observations and the UI consume these bounded static facts while withdrawing stale/unsupported data and preserving their non-operational meaning?
- When will pending178 authorize the exact context owner integration needed for a positive whole-feature wire admission?
- Which separately approved native/current OS artifact acceptance proves the joined provider/context/feedback/Evolution experience?

The parent roadmap and [packing decision](decisions/FULL-FEATURE-CONTEXT-PACKING-2026-10-10.md) own their corresponding unresolved decisions.
