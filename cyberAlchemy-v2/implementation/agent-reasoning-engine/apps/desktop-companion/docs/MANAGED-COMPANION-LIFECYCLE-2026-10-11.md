# Shared owning-host Companion lifecycle — source278

Status: source/offline PASS; final evidence recorded below. Native/GUI,
installed acceptance and five finishing milestones remain OPEN. Date: 2026-10-11.
Parent: [whole roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md).
Tracking: [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).
Predecessor: [DSH profile277](DSH-MANAGED-HISTORY-PROFILE-2026-10-11.md).

## Outcome and claim ceiling

The existing owning Codex launcher and DSH Host now use one shipped Core
Companion process lifecycle. DSH consumes its independently verified history
selection and private observer in an explicitly selected Companion child; it
does not introduce a second chat writer, browser principal or launcher service.
Without --companion-command, DSH's existing selection remains unchanged.

The full B-D-C-P-F-E-U-R-O-S-Q-A DAG,35 obligations,11 decisions,12 plan sources,
seven UI areas,five OPEN milestones and32,768-byte context cap remain in scope.
Owned controlled Codex first; stock Desktop qualification separate; Observe
inactive by default; supplied-evidence Evolution first; TUI retired; security last.
Actual human source/offline authority remains exactly13 references/four constraints.
No actual provider/model calls, native/GUI launch, source copying/build/install,
activation, default promotion, release/publication, commit/push or operational repair.

## Existing source paths and behavior

- [Shared lifecycle](../../../packages/codex-app-server-wrapper/src/managed-companion-lifecycle.mjs)
  owns launch selection, bounded marker readiness and process termination.
  The existing Codex CLI reexports the selection/environment API for compatibility.
  Orb stdout is observed immediately after spawn invocation, before awaiting a
  spawn event; marker buffering is capped at4096 bytes. Direct mode proves only
  process spawn, never a rendered or authenticated dashboard.
- [Codex launcher](../../../packages/codex-app-server-wrapper/bin/are-managed-session.mjs)
  uses that controller, retains its explicit environment/history selection and
  races Companion exit, provider loss and parent stop alongside existing services.
- [DSH launch boundary](../../../packages/dsh-gateway-backend-adapter/src/managed-companion.mjs)
  requires explicit absolute executable, selected owning-host history profile
  and private observation socket; development TCP is not qualified for this join.
  Before and after readiness it checks the actual captured owner and retained
  history pins. A copied/foreign/changed selection cannot spawn or remain joined.
  Selected Node/ARE entry and all six history environment values pass only to
  the child, with the exact observer token/socket; ambient unrelated Companion,
  hosted, managed, model-wire and gateway-provider selectors/credentials are removed.
- [DSH Host](../../../packages/dsh-gateway-backend-adapter/bin/are-dsh-web-host.mjs)
  launches after workspace/session binding and observation setup. Its existing
  readiness record adds process-start/mode only when explicitly selected. Child
  loss, provider loss, signals or connected-parent IPC disconnect stop the owner;
  child cleanup occurs before observation/runtime/provider disposal.

Parent stop intent is captured before child startup, including a disconnect
before the final readiness wait. Startup constructors are not magically cancelled.
SIGTERM cleanup and SIGKILL fallback each have bounded waits with cleared timers;
unconfirmed child exit is a failure, not fabricated success. Graceful shutdown
and IPC disconnect are covered here; abrupt parent SIGKILL, detached descendants,
actual native-orb/dashboard termination and OS job/process-tree guarantees are OPEN.
The observation credential is not a new authentication/authority claim.

## Construction and verification

TaskSession kept the exact13-reference/four-constraint source ceiling and actual
approval anchor; ContextBuilder used24 selected mandatory items, independently
restored exact request and27,591 physical bytes under32,768. Explicit bounded
lifecycle/graph inspection exceeded the ordinary280-line discovery budget to
trace startup/finally paths and immutable pin metadata; it did not raise context
capacity, change routing or consume a native approval.

One explicit successor preserves frozen277 parent and only two owning-host
replacements plus two helpers. Its review remains unqualified; frozen/default
manifest is untouched. Offline graph verification reads the existing package
inventory, not a native executable or copied runtime.

## Final offline evidence

Current seven complete offline groups:648 distinct passes/650 cases/two native-copy
skips/zero failures or cancellations. Separately filtered Codex launcher regressions
pass8/9 cases; the native-client test is intentionally excluded (one filter skip).
Combined656 distinct passes/659 cases/three precisely classified skips. No GUI
or real Codex/DSH/provider/model backend was launched.

| Current terminal suite | Pass / cases | Skips | Duration ms |
|---|---:|---:|---:|
| Owner/adoption/package/reader/profile/lifetime | 49 / 49 | 0 | 124318.92506 |
| All seven UI areas | 170 / 170 | 0 | 14410.364184 |
| History/whole-product composition | 111 / 111 | 0 | 147020.956216 |
| Context/budget | 142 / 142 | 0 | 114380.03865 |
| DSH successor/whole baseline | 80 / 82 | 2 | 142333.533651 |
| DSH lifetime/observation/portable bundle | 63 / 63 | 0 | 81391.02625 |
| Explicit source bootstrap | 33 / 33 | 0 | 6332.245028 |

The first owner and DSH-lifetime runs failed one source-shape assertion each
after extraction (old inline spawn and signal-handler spelling). Both were
updated to verify shared readiness/parent wait and consumer cleanup ordering;
both full affected suites then passed49/49 and63/63. Behavioral tests include
actual captured DSH owner/verified history with synthetic child, copied selection
refusal before spawn, late history drift and owner loss, parent stop, bounded
marker/error/exit/cleanup, plus one real disposable pure Node marker child.
No adverse runtime/native result is hidden by these assertion updates.

Graph: frozen277 parent SHA `67544e821396eab72e28c553080436b73b7654b013f09c29be59a26a5b3d8def`;
parent material `3e7893353bde34c3612b79e796d2b5ba6c4f51497042c11f28d68e2bf7c91ebd`;
review SHA `ad1f42b5eb01784197975924e7c58f63124e92727db2693ae66b64b83066eb8c`;
successor material `2facf9f9a23790fd052b1b06dbd9d3460ef1f283b2b7d2def5b141c7406d8892`.
Verified449 pins/275 static modules/856 static imports/3,998,174 static bytes.
Installed inventory unchanged523 packages/25,509 files/224,470,900 bytes/14 native
files inventoried, not executed; package set `924fe8d60574f53e5b78ce55d2b0f70f9f1ba014a6909cee5f3ef31e212db49a`.
Zero output writes/downloads; unqualified/no authority; callback origin unproved
and serving graph lock not established. Review-selection successor only; no default
promotion or acceptance of a stale parent source graph.

Ten touched MJS files syntax-check;101 prior pinned rows byte-identical. Native
Rust/renderer/reader projections, default profiles and unrelated dirty work remain
untouched. Scoped diff/ownership/link/handoff checks are recorded in the ledger.

| Current source or offline test | Bytes | SHA256 |
|---|---:|---|
| `packages/codex-app-server-wrapper/src/managed-companion-lifecycle.mjs` | 5852 | `3b755111199295eb0500d4b3b392a987cdfa941bf3b6040c2bc0bf523f0d476a` |
| `packages/codex-app-server-wrapper/test/managed-companion-lifecycle.test.mjs` | 5868 | `b865bbf1cdde0f534336581e3d64d359eb694383c61d83d06beca0d3156e9bc9` |
| `packages/codex-app-server-wrapper/bin/are-managed-session.mjs` | 57364 | `bc648b7bd466be75752f1e9f942175727971c2737050cbf31dca56841658f346` |
| `packages/dsh-gateway-backend-adapter/src/managed-companion.mjs` | 2701 | `4175ac61058249e694df2d021acdb995eca49a7dc3b1c3bb2d8945703b5b49f6` |
| `packages/dsh-gateway-backend-adapter/bin/are-dsh-web-host.mjs` | 33564 | `aee38a933fb88481c228f8b40073df2ac466d4e0b2203a19d629bef03922a52e` |
| `packages/dsh-gateway-backend-adapter/test/managed-companion.test.mjs` | 3079 | `e64cb1d721ffb05b96de0d1dcf082159b9a7e38ae71d0f1228431a999e068648` |
| `packages/dsh-gateway-backend-adapter/test/dsh-graph-successor.test.mjs` | 51354 | `5968d2419cf41aa826d7a52ec3758a82a2a082db652d8afcfbb07884b0eaebc0` |
| `packages/dsh-gateway-backend-adapter/test/managed-host-profile.test.mjs` | 18959 | `3f8b6ed1e305b93d433732ac9c0fcfb05d4fc4af8337e2520129c23e96484f84` |
| `apps/desktop-companion/scripts/managed-companion-history.test.mjs` | 11169 | `0334274d023418dbca5fef34de5782ecf34ad94beb4124d635a28db4cabca47e` |
| `packages/dsh-gateway-backend-adapter/test/web-provider-lifetime.test.mjs` | 10192 | `f50c9fd32b011ab6a947218c617dbfff5a35f1582f65b6c4d33046e84116b8d7` |

## Continuation receipt and exact handoff

ARE route `afeb7226a5101d1e9ecab69ab90a9bb2c88a6355ab82f4df45f226d142f827f7`;
context `bb1aef17a86449ee0a41010b0c75d74b964288ca003349625c7ee265b59c8ea3`;
effect `6444b4e2c917a6f038cc7a6a97ac5792542cd44a519ed0e2e9c245e2f76d1294`;
continue `ef029203a986720ed8cec167b203cfff698aa8e47c35bf8f455ac687337dc634`;
handoff `39cf59e9b7b8707cecca75703890a9333cef98439fa29c37845fa1bcde834570`.
Local replay matches MCP and returns documented gate exit3 (not a test failure).
Only finite source278 is complete. Actual approval anchor,13 references/four
constraints and the full objective remain unchanged; no new approval is created.
Next source-only slice is read-only managed Companion lifecycle visibility through
existing Adapters/Threads/Diagnostics; native/installed joins still need separate
authority. Exact emitted handoff, not a synthesized substitute:

```json
{
  "authority_effect": "none",
  "decision_profile_digest": "7f4cc3ae6540383434a37182112cd3077cb9faf9d3483a6f511e66938325b7d3",
  "handoff_digest": "39cf59e9b7b8707cecca75703890a9333cef98439fa29c37845fa1bcde834570",
  "issued_request_id": "are-finishing-20261011-278-companion-dsh-lifecycle",
  "next_action": {
    "action_id": "continue-whole-are-after-shared-companion278",
    "authorization_ref": "Actual human call_12fa755354264e0893d50ad00e4e23fa plus original six-owner approval; source/offline only, no protected runtime effects.",
    "description": "Source278 existing Codex/DSH owning hosts share one shipped Core Companion lifecycle. DSH explicitly consumes actual owner-verified six-value history and private observer, revalidates before/after readiness and cleans child on drift, owner loss or parent stop. Immediate orb marker, spawn/early exit, bounded termination, IPC disconnect and pure Node-child fixtures verified; explicit278 graph retains277parent/two replacements/two additions449pins856imports with unchanged package inventory/default. No actual provider/model/native/GUI, copy/build/install/activation, publication, commit/push or operational repair. Next source-only read-only managed Companion lifecycle observability projection through existing Adapters/Threads/Diagnostics, then complete owned-client/native/installed full managed joins under separate authority. Retain full B-D-C-P-F-E-U-R-O-S-Q-A35/11/12/sevenUI/fiveOPEN/32768, runtime/resources/OS/recovery/operations/semanticquality/securitylast/successor/separateactivation and exact13-reference/four-constraint source/offline scope.",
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
owns remaining native/installed full managed joins, runtime resources/portability,
recovery, operations, semantic quality, UI/OS acceptance and final security/release.
This source unit does not close any finishing milestone or prove stock Desktop
control, actual GUI readiness, abrupt parent-loss recovery or model quality.
