# Managed Companion lifecycle visibility — source279

Status: source/offline PASS; final evidence below. Native/GUI/installed
acceptance and all five product milestones remain OPEN. Date:2026-10-11.
Parent: [whole roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md).
Tracking: [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).
Predecessor: [shared lifecycle278](MANAGED-COMPANION-LIFECYCLE-2026-10-11.md).

## Outcome and scope

The existing owning-host observer path carries a closed managed_companion
read model to primary/additional Adapters and read-only disclosures in Threads
and Diagnostics. It distinguishes selection/startup, direct process spawn,
native-orb marker, unexpected exit, stopping, confirmed child exit, unconfirmed
stop and unavailable owner reading. Rendering, descendants and chat control are
always not-verified; process liveness is not per-thread Reasoning State.

Full B-D-C-P-F-E-U-R-O-S-Q-A/35 obligations/11 decisions/12 plan sources/seven
UI areas/five OPEN milestones/32768-byte cap remain. Controlled owned Codex first;
stock Desktop separately qualified; Observe inactive default; supplied-evidence
Evolution first; TUI retired; security last. Same actual human13refs/four constraints.
No provider/model calls, actual native/GUI backend, source copy/build/compilation,
installation/activation/default promotion, publication, commit/push or private
operational repair. A Rust formatter parsed source into discarded stdout only;
it did not build/type-check Tauri, install tools or write formatted source.

## Source and UX decisions

- [Shared controller](../../../packages/codex-app-server-wrapper/src/managed-companion-lifecycle.mjs)
  now exposes fixed content-free state from captured process events. Spawn
  failure has no observed-exit claim; a bounded failed stop is not closed success.
- [Closed observation owner](../../../packages/codex-app-server-wrapper/src/managed-companion-observation.mjs)
  validates11 fixed fields and invariant combinations. No PID, path, prompt,
  credential, provider callback, process probe or repair action is exposed.
- [Existing IPC bridge](../../../packages/codex-app-server-wrapper/src/provider-lifetime-observation.mjs)
  retains exact legacy provider-only read. Explicit include_companion/readManagedHost
  asks for both facts in one response on the same inherited channel, with original
  nonce/selection identity, four-pending/timeout bounds and backend-bound Companion
  data. Missing/foreign/invalid extended reply or disconnect yields unavailable,
  never cached readiness; no extra endpoint, periodic timer or writer is added.
- [Codex gateway](../../../packages/codex-app-server-wrapper/src/gateway.mjs)
  uses one combined read, mutually exclusive with the legacy reader, then the
  existing adapter projector. [DSH Host](../../../packages/dsh-gateway-backend-adapter/bin/are-dsh-web-host.mjs)
  reads its captured Companion controller in the existing observer closure.
  Absence of selected child reports disabled rather than an inferred death.
- [Native source projection](../src-tauri/src/main.rs) carries an optional,
  typed/closed field, validates schema/invariants/backend, and includes it in
  primary snapshots and inventory rows. This is source/parser evidence only,
  not Rust type checking, ABI compatibility or running Tauri acceptance.
- [Renderer](../ui/app.js) and [dashboard](../ui/dashboard.html) add a small
  process summary with expandable facts. Threads and Diagnostics reuse the same
  primary-source reading; additional observers retain independent rows/freshness.
  Pending, malformed, foreign, absent, expired and failed readings withdraw live
  process evidence. No operational control is added. Existing per-thread reasoning,
  host admission/control and service readiness remain independent.

TaskSession retained the exact implementation ceiling and original actual approval;
ContextBuilder restored24 mandatory items and exact raw request at27607 physical
bytes/32768. Explicit selector-limited deeper inspection crossed ordinary excerpt
budgets to trace IPC, native projection and three renderer states; no context cap,
route, authority, delegation or installed state was widened. Runtime handoff
adapter/session store/spell experiment and ontology enforcement are not invoked.

## Current offline evidence

Current seven full offline groups:661 distinct passes/663 cases/two native-copy
skips/zero failures or cancellations. Eight separately filtered safe Codex launcher
cases pass; its one native-client case is excluded, not executed. Combined669
distinct passes/672 cases/three classified skips. Actual provider/model/native
Codex/DSH/Tauri/GUI acceptance was not run.

| Current terminal suite | Pass / cases | Skips | Duration ms |
|---|---:|---:|---:|
| Owner/adoption/package/reader/profile/lifetime | 49 / 49 | 0 | 60937.523188 |
| All seven UI areas | 175 / 175 | 0 | 6138.475881 |
| History/whole-product composition | 111 / 111 | 0 | 65557.667047 |
| Context/budget | 142 / 142 | 0 | 47393.724999 |
| DSH successor/whole baseline | 81 / 83 | 2 | 59435.649646 |
| DSH lifetime/observation/portable bundle | 70 / 70 | 0 | 19474.850364 |
| Explicit source bootstrap | 33 / 33 | 0 | 2475.619362 |

Closed Node/UI matrix and actual Node IPC/private observer/gateway fixtures cover
captured controller startup, immediate marker, unexpected exit, failed spawn,
confirmed exit versus unconfirmed stop, one combined source read, exact legacy
provider reply, omitted/foreign/private extended data, timeout and disconnect.
Renderer tests cover all three primary-source disclosures and independent
additional adapters: pending, expiry, malformed data, backend mismatch, absence
and read failure all withdraw process claims. Source-only Rust projection wiring
and HTML disclosures are checked. Rustfmt parser accepted unchanged source into
258883 discarded stdout bytes; no build, type check, installer, auto-install,
formatted source write or native runtime follows.

Initial DSH/observation group had one obsolete source-shape assertion expecting
the provider-only wiring. It now verifies readManagedHost and owning Companion
inspection without removing consumer cleanup checks; full affected group passed70/70.
Initial history/composition group had one failure in the codex/before-witness
crash-history case. That exact isolated case passed and the entire group then
passed111/111 serially, with no production-limit, fixture or history-source change.
The initial failure cause is not established; repeatability under load remains
an explicit validation question, not a falsely diagnosed or silently erased fault.

Explicit graph279: eight reviewed replacements/one addition,450 source pins/
276 static modules/863 static imports/4009054 static bytes. Frozen278 parent SHA
`b50a9b73226763518dd67b3e7e9f0632bf1af8628d3286659daf963c53e11808`; material `2facf9f9a23790fd052b1b06dbd9d3460ef1f283b2b7d2def5b141c7406d8892`;
review SHA `f2979764575d95607d2d6ea71c67ac89a7eddcb27779db87a5e05711cfe42d2e`;
successor material `f1a5458f858978517f8c69cafc27388e41b05596e501ed50c5d9e1dd655b0257`.
Unchanged package set `924fe8d60574f53e5b78ce55d2b0f70f9f1ba014a6909cee5f3ef31e212db49a`:
523packages/25509files/224470900bytes/14native files inventoried, not executed.
Zero output writes/downloads; unqualified/no authority, callback origin unproved
and serving graph lock not established. Default manifest/profile remains unchanged.

Seventeen selected current source/test/renderer/native/HTML hashes recorded;
fifteen MJS/JS syntax checks pass;103 prior hash rows preserved. Scoped diff checks
are clean. Native reader/history projections and unrelated dirty work are untouched;
the native Rust adapter projection is intentionally source-changed, not qualified.

| Current source/test/renderer/native/HTML | Bytes | SHA256 |
|---|---:|---|
| `packages/codex-app-server-wrapper/src/managed-companion-observation.mjs` | 5496 | `e863b8f329d1d059d8e6fa30ca305ec8aeda299aa552b7fefe0e4a7a8c9c107d` |
| `packages/codex-app-server-wrapper/src/managed-companion-lifecycle.mjs` | 6935 | `4e2c26a0c8887c37b2ebd28e5708c148b0b4be849e40235d243be8e7e9696114` |
| `packages/codex-app-server-wrapper/src/provider-lifetime-observation.mjs` | 10615 | `8bcf9385fd2ac8ce71ebe61a4cd1fbd78555ec81e8f39210aa9bee0e6c495161` |
| `packages/codex-app-server-wrapper/src/gateway.mjs` | 216147 | `63b6953861aa386179f26951ba205804bda7f1979bcadd9494cda0b9ea52c24e` |
| `packages/codex-app-server-wrapper/src/adapter-observation.mjs` | 14045 | `4120d291cc247d3e62477a4ec33e4958a07083f8589e3b6eb598e1bf84026250` |
| `packages/codex-app-server-wrapper/bin/are-managed-session.mjs` | 57579 | `2d86016073f8ab768c567afd686823812ce8b391b9a7ddb584446913b940f767` |
| `packages/codex-app-server-wrapper/bin/are-codex-gateway.mjs` | 32835 | `badc86d004af184c11e59a0dd41c922b983c5e966848655b04cd4fc995e552cd` |
| `packages/codex-app-server-wrapper/test/managed-companion-observation.test.mjs` | 9366 | `e8c8e0d9a5ff5009a9755c4b5db36361a6c9d14d316a1815428a2d51eee8f9bd` |
| `packages/codex-app-server-wrapper/test/managed-companion-lifecycle.test.mjs` | 6251 | `3a34f628cedd751b08df1005b8458dc3d9953c37e9c97e0aa96322a908565b97` |
| `packages/dsh-gateway-backend-adapter/src/web-adapter-observation.mjs` | 19385 | `b8a9e08fcb43e23857fcab5eb5d264c56c5cd4d6cbb3106fc9e38f60c5809ad8` |
| `packages/dsh-gateway-backend-adapter/bin/are-dsh-web-host.mjs` | 33823 | `d5488a87f17141dcf81fd036f6f7dec278564da7097ff5d557b002c9ffd617b8` |
| `apps/desktop-companion/ui/app.js` | 233919 | `e0e8d44ffbd896c8f42778eb6b7e3ae06663dac0c2e2a5809881834dfa754de5` |
| `apps/desktop-companion/ui/dashboard.html` | 44282 | `f6eaad1aaa2e473d3e223752aeb048122abc92ad206fd2d9578f7d7e38d75cde` |
| `apps/desktop-companion/src-tauri/src/main.rs` | 234326 | `5e0d347ba588074e5998a4f1c91cc8fb33bb665710ed8755b9ccb422beabcbc8` |
| `apps/desktop-companion/ui/managed-companion.test.mjs` | 8513 | `58c3b08284afcbfcdc6a115bc7c4d6d7a355711fc4e25815597d54e7aa4b0ce8` |
| `packages/dsh-gateway-backend-adapter/test/dsh-graph-successor.test.mjs` | 52562 | `9c321f6219da8f4238f52baff3b72a1ac4936e6b3cfb01f7a1b44990b46f6999` |
| `packages/codex-app-server-wrapper/test/provider-lifetime-observation.test.mjs` | 14742 | `d31713a48e2f02662d3386aea5f318625e36a8b30121b6d35bdcb82186505f56` |

## Continuation receipt and actual handoff

ARE route `3f951765a59d0155141da7afea9c24e7955f7d7808757229c2669f0e3b2e39ac`;
context `83da62cc25013bdbde6ab389be7c8fa53c6ac1dd440ac22fbe1cf7af836c25ea`;
effect `cbddcd6c8c8a6d992bfde6400d2f0250f4ecada75c6d4e3f2d0fe0f307f8d746`;
continue `0856ee43c6c53c4d1d8e1b4ceeeceb3c0fe76ead6b6824b99cc021acd3ea356a`;
handoff `c6d6b99dadc98f54a6534eada1547b5f5f1e2a4efe02257c14281a5213c09a90`.
Local/MCP agree; documented local gate exit3 is not a test failure. Only finite
source279 is complete. Original actual human approval anchor,13 reference/four
constraint scope and whole product goal are retained, not a new authorization.
Next source frontier: parent-stop/startup admission and interrupted-start lifecycle
gaps before separately authorized native/installed complete joins. Exact emitted
handoff, not a reconstructed substitute:

```json
{
  "authority_effect": "none",
  "decision_profile_digest": "7f4cc3ae6540383434a37182112cd3077cb9faf9d3483a6f511e66938325b7d3",
  "handoff_digest": "c6d6b99dadc98f54a6534eada1547b5f5f1e2a4efe02257c14281a5213c09a90",
  "issued_request_id": "are-finishing-20261011-279-companion-lifecycle-observation",
  "next_action": {
    "action_id": "continue-whole-are-after-companion-observation279",
    "authorization_ref": "Actual human call_12fa755354264e0893d50ad00e4e23fa plus original six-owner approval; source/offline only, no protected runtime effects.",
    "description": "Source279 read-only managed Companion lifecycle facts flow through existing owning Codex IPC/DSH observer, optional typed native source and Adapters/Threads/Diagnostics disclosures. Closed backend-bound process/marker/exit facts never imply GUI/descendant/chat control; legacy provider-only reads remain exact, explicit combined reads share nonce/selection/pending limits and return unavailable on loss/malformed/foreign data; no new endpoint/writer/polling/control. Explicit279graph retains278parent/eight replacements/one addition450pins863imports, inventory/default unchanged. Source/parser/offline fixtures only; no actual provider/model/native/GUI, copying/build/compile/install/activation/publication/commit/push. Next close parent-stop/startup admission and interrupted-start lifecycle source gaps before separately authorized native/installed full managed joins. Keep whole B-D-C-P-F-E-U-R-O-S-Q-A35/11/12/sevenUI/fiveOPEN/32768, OS/resources/recovery/operations/semanticquality/securitylast/successor/separateactivation and exact13source refs/four constraints.",
    "objective_id": "are-finishing-whole-product",
    "scope": {
      "constraints": [
        "Actual user call_20a89665194b4aafabf7bd8a2a859c2a permits these six owners source/offline only; no provider/model calls, native/GUI launches, builds/installers, installation, activation, release or default promotion.",
        "Preserve whole B-D-C-P-F-E-U-R-O-S-Q-A/35/11/12/seven UI/five OPEN milestones and 32768-byte cap; owned controlled Codex first, stock Desktop separate, Observe inactive, supplied evidence Evolution, TUI retired, security last.",
        "No commit/push, private operational repair, WSL restart or consumed native approval reuse.",
        "Shared CLI/context repair only: add an explicit owner-verified lossless context/delivery path before literal overflow; preserve the exact raw request, selected mandatory items, full scope and 32768-byte limit. Source/offline validation only; no default/profile promotion or protected runtime effects."
      ],
      "objective_kind": "implement",
      "requested_effects": [
        "implementation"
      ],
      "target_refs": [
        "implementation/agent-reasoning-engine/packages/codex-app-server-wrapper",
        "implementation/agent-reasoning-engine/apps/desktop-companion",
        "implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter",
        "implementation/agent-reasoning-engine/packages/semantic-input-runtime",
        "implementation/agent-reasoning-engine/packages/context-basis-runtime",
        "development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md",
        "implementation/agent-reasoning-engine/src/decision-cli.mjs",
        "implementation/agent-reasoning-engine/schemas/cli-request.schema.json",
        "implementation/agent-reasoning-engine/test/decision-cli.test.mjs",
        "implementation/agent-reasoning-engine/test/continuation-context-cli.test.mjs",
        "implementation/agent-reasoning-engine/test/context-delivery-cli.test.mjs",
        "agent-routing/capabilities/are-cli/request.schema.json",
        "agent-routing/capabilities/are-cli/README.md"
      ]
    }
  },
  "schema_version": "are.cli-continuation-handoff/v1",
  "session_id": "are-context-packing-20261010",
  "source_receipt": {
    "authority_effect": "none",
    "decision_profile_digest": "7f4cc3ae6540383434a37182112cd3077cb9faf9d3483a6f511e66938325b7d3",
    "receipt_digest": "e5167697b5e78eaafcbbf26070acf528ec2756321ac097e6a8c95dbf82fc299e",
    "request_digest": "6ee6c487444f58d5961b0bb5bd786d40d26bbf520b4335e83469e905b8a88f1d",
    "request_id": "are-finishing-20261011-270-shared-cli-source-approved",
    "route_decision_digest": "5e747f4fa96cf9b81c6b0d94c09152b9cd51530ecfe1417154060e30a0adc520",
    "schema_version": "are.cli-route-receipt/v1",
    "session_id": "are-context-packing-20261010"
  },
  "source_request": {
    "approval_context": {
      "host_state": {
        "active_proposal_digests": [
          "1d8bd7edecd6d122715f647ae6379e459aa1df5ef708b667d984efce5ab2c063"
        ],
        "session_id": "are-context-packing-20261010",
        "status": "pending"
      },
      "pending_proposal": {
        "authority_effect": "none",
        "created_request_id": "are-finishing-20261011-266-cli-context-scope-proposal",
        "decision_profile_digest": "7f4cc3ae6540383434a37182112cd3077cb9faf9d3483a6f511e66938325b7d3",
        "proposal_digest": "1d8bd7edecd6d122715f647ae6379e459aa1df5ef708b667d984efce5ab2c063",
        "proposal_id": "are-cli-context-owner-scope266",
        "question": "May I add the shared ARE CLI context bridge (src/decision-cli.mjs), its request-schema/contract mirrors and directly required offline tests to the existing six-owner source scope, so I can connect owner-verified lossless delivery before the 32,768-byte literal overflow check? This allows source changes and offline tests only, preserves the full plan and byte limit, and does not permit model/provider calls, native/GUI launches, builds/installers, installation, activation, release, publication or default promotion.",
        "route_id": "CA2-ROUTE-IMPLEMENT",
        "schema_version": "are.pending-approval/v1",
        "scope": {
          "constraints": [
            "Actual user call_20a89665194b4aafabf7bd8a2a859c2a permits these six owners source/offline only; no provider/model calls, native/GUI launches, builds/installers, installation, activation, release or default promotion.",
            "Preserve whole B-D-C-P-F-E-U-R-O-S-Q-A/35/11/12/seven UI/five OPEN milestones and 32768-byte cap; owned controlled Codex first, stock Desktop separate, Observe inactive, supplied evidence Evolution, TUI retired, security last.",
            "No commit/push, private operational repair, WSL restart or consumed native approval reuse.",
            "Shared CLI/context repair only: add an explicit owner-verified lossless context/delivery path before literal overflow; preserve the exact raw request, selected mandatory items, full scope and 32768-byte limit. Source/offline validation only; no default/profile promotion or protected runtime effects."
          ],
          "objective_kind": "implement",
          "requested_effects": [
            "implementation"
          ],
          "target_refs": [
            "implementation/agent-reasoning-engine/packages/codex-app-server-wrapper",
            "implementation/agent-reasoning-engine/apps/desktop-companion",
            "implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter",
            "implementation/agent-reasoning-engine/packages/semantic-input-runtime",
            "implementation/agent-reasoning-engine/packages/context-basis-runtime",
            "development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md",
            "implementation/agent-reasoning-engine/src/decision-cli.mjs",
            "implementation/agent-reasoning-engine/schemas/cli-request.schema.json",
            "implementation/agent-reasoning-engine/test/decision-cli.test.mjs",
            "implementation/agent-reasoning-engine/test/continuation-context-cli.test.mjs",
            "implementation/agent-reasoning-engine/test/context-delivery-cli.test.mjs",
            "agent-routing/capabilities/are-cli/request.schema.json",
            "agent-routing/capabilities/are-cli/README.md"
          ]
        },
        "session_id": "are-context-packing-20261010",
        "source_request_digest": "cf3d8e23a6922a771438b7f27f9417e4ca4066a213e8abae05982acfb4e87ec3"
      },
      "semantic_assessment": {
        "assessment_source": "caller-semantic",
        "decision": "approve",
        "proposal_digest": "1d8bd7edecd6d122715f647ae6379e459aa1df5ef708b667d984efce5ab2c063",
        "reply_request_id": "are-finishing-20261011-270-shared-cli-source-approved",
        "reply_sha256": "cb813ff0b09c0f6c320f14b2ba72c8132873546ea42fa5f9d56ba2f17f7b5e34",
        "schema_version": "are.semantic-approval-assessment/v1",
        "scope_changed": false,
        "session_id": "are-context-packing-20261010"
      }
    },
    "field_postures": {
      "constraints": "absent",
      "evidence_refs": "absent",
      "objective_kind": "absent",
      "raw_request": "explicit",
      "request_id": "inferred",
      "requested_effects": "absent",
      "target_refs": "absent"
    },
    "raw_request": "<send_user_message_question_reply>\n[{\"questionItemId\":\"[\\\"request_user_input_async\\\",\\\"call_12fa755354264e0893d50ad00e4e23fa\\\",0]\",\"question\":\"May I add the shared ARE CLI context bridge (src/decision-cli.mjs), its request-schema/contract mirrors and directly required offline tests to the existing six-owner source scope, so I can connect owner-verified lossless delivery before the 32,768-byte literal overflow check? This allows source changes and offline tests only, preserves the full plan and byte limit, and does not permit model/provider calls, native/GUI launches, builds/installers, installation, activation, release, publication or default promotion.\",\"answer\":\"Approve shared CLI/context source scope (recommended)\"}]\n</send_user_message_question_reply>"
  }
}
```

## Open Questions

The [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#open-questions)
owns native/GUI/OS layout/accessibility and complete managed runtime joins,
authentication/freshness, abrupt parent loss/descendant cleanup, semantic quality,
resources/recovery/operations and final security/release. An old binary/MCP/native
process is not claimed to acquire these fields without separate qualification.
