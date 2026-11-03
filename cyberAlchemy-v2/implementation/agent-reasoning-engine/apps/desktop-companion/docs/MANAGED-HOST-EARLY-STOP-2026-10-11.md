# Owning-host early startup stop — source280

Status: source/offline PASS; full ARE product remains OPEN.

## Outcome and scope

Existing Codex and DSH owning entrypoints now capture parent signals/disconnect
before validation/profile loading. Codex's existing private stop IPC contract is
also captured there, rather than only after readiness. An already disconnected
IPC child refuses admission; a standalone process does not invent a parent.
First stop cause is retained. Only owned listeners are removed, after cleanup.

Read-only readiness waits race owner stop and recheck admission after resolution.
Resource-creating constructors are deliberately retained and awaited: once their
handle arrives, stop is checked before another consumer is admitted, and existing
cleanup closes the captured handle. This does not cancel arbitrary constructors,
prove bounded native teardown, or promise cleanup against SIGKILL/force-exit.

No new daemon, endpoint, writer, chat routing, default/profile selection, provider
call, actual Codex/DSH/GUI launch, build, install, activation, publication or
commit/push occurred. The original 13 source targets/four constraints remain.
All B-D-C-P-F-E-U-R-O-S-Q-A/35 obligations/11 decisions/12 plan sources/seven UI
areas/five OPEN milestones and the 32,768-byte limit are retained. Owned controlled
Codex first; stock Desktop separate; Observe inactive; supplied-evidence Evolution
first; TUI retired; security last.

## Implementation evidence

- [Shared owner stop](../../../packages/codex-app-server-wrapper/src/managed-companion-lifecycle.mjs)
- [Codex owning entry](../../../packages/codex-app-server-wrapper/bin/are-managed-session.mjs)
- [DSH owning entry](../../../packages/dsh-gateway-backend-adapter/bin/are-dsh-web-host.mjs)
- [Offline startup-stop tests](../../../packages/codex-app-server-wrapper/test/managed-host-startup-stop.test.mjs)
- [Explicit successor review](../../../packages/dsh-gateway-backend-adapter/config/dsh-host-owned-successor-review-2026-10-11-early-owner-stop280.candidate.json)

The 12 focused tests use fake resources, disposable Node IPC, invalid-input owner
entry calls, and source-selector assertions. They do not run native backends or
prove actual DSH/Codex constructor admission/cleanup. They include closed private
IPC validation, late ready refusal, late handle cleanup, listener preservation,
initial parent loss and content-free stop diagnostics.

## Current offline verification

674 distinct passes/676 cases across the seven original regression surfaces,
split into bounded runs below; zero failures/cancellations in final terminal runs.
Eight safe launcher tests pass, with its one native case excluded. Combined:
**682 distinct passes/685 cases/three classified skips**. The 12 focused startup
tests are included once in lifecycle82, not added twice.

| Regression surface | Pass / cases | Classified skips |
|---|---:|---:|
| Owner/adoption/package/reader/lifetime | 49 / 49 | 0 |
| All seven UI areas | 175 / 175 | 0 |
| History/whole-product composition | 111 / 111 | 0 |
| Context/byte budget | 142 / 142 | 0 |
| DSH successor/whole finishing baseline | 82 / 84 | 2 native/copy |
| DSH lifetime/observation/portable bundle/startup | 82 / 82 | 0 |
| Explicit source bootstrap | 33 / 33 | 0 |
| Separately filtered safe launcher | 8 / 9 | 1 native-client |

Three initial overlapping validation runners hit their 180-second wrapper timeout
(graph/baseline, context and owner/package). Those incomplete executions are not
counted as passes. Their handles became terminal; a read-only process check found
no surviving identified owner/package test processes. The same test surfaces
then passed with at most two runners and smaller groups. No production limit,
fixture or assertion was weakened to convert a timeout into success. Exact cause
of the concurrent slowdown is not established; repeatability under load remains
open. The previous source279 crash-history failure is not erased or retrospectively
diagnosed: the current full111/111 history group passes without history edits.

## Task Session and Context Builder

These skills preserved the whole plan, linked owning selectors and separated
source evidence from installed acceptance. An explicit deeper lifecycle/cleanup
review exceeded the ordinary selector allowance; no selected byte budget changed.
Owner-lossless context independently restored all 24 mandatory items and the
exact current raw human approval: 22,927 physical bytes within 32,768. Total CLI
JSON/audit evidence is not claimed to fit that selected-context budget. Running
MCP was not refreshed or claimed to acquire a new packed reader.

Route: `421d91c50ef73b8464f6bbee25ed40631338d180577653b948bf76584fe3ca6b`.
Local/MCP route agreement checked. Source-qualified local context:
`8eaa4a2415c6fa7018f0b0bbb701f24ece0137e133a23882e7ec0738686f77f1`.
Effect admission remains non-authorizing; original human source approval applies.

## Current source identity and graph

Six changed MJS files pass Node syntax parsing. The following owning runtime
identities are current; all 115 selected prior preservation rows remain unchanged
outside the exact ten selected files. Unrelated dirty work is not reset/staged.

| Owning source | SHA-256 |
|---|---|
| Shared stop lifecycle | `0437900930d1d3072f191b91fe1461c5020cba1f9fbbd34d2e1c28a302553e4e` |
| Codex entry | `fd77e9ca2ce65a6efd512a1cb4a71a964c19a115dc6f66a0b337a69e797b2021` |
| DSH entry | `2c00092f8d1521326aaf63e042ac3836280191e0e257f51710cf349038d736f6` |

The explicit280 successor verifies all 450 pins/276 static modules/863 static
imports/4,011,192 static source bytes. Three existing owner pins are replaced;
no additions. Exact279 frozen parent SHA:
`c6911aae3b10ee1596a664afbf9e146ca358e839ed053ebdb2896e3f2871f554`;
parent material `f1a5458f858978517f8c69cafc27388e41b05596e501ed50c5d9e1dd655b0257`;
review SHA `df87dd3777ebbf379b3a35d50129c78dbf4b21efab06ba2dead6f436090fbcd4`;
successor material `b81622aa9822ca810e506e71d02e5991002945a6404fd32f61a2ae752e90e606`.
Full read-only verification returned success with zero writes/downloads, but
qualification remains **unqualified**, callback origin unproved and serving lock
not established. Installed inventory is unchanged: 523 packages/25,509 files/
224,470,900 bytes/14 native files inventoried, not executed; package set
`924fe8d60574f53e5b78ce55d2b0f70f9f1ba014a6909cee5f3ef31e212db49a`.
Default graph and profiles are not promoted. Native/GUI/installed/product
acceptance does not follow from source pins or inventory verification.

## Actual continuation handoff

Only source280 is complete; the full ARE objective remains active. Next safe
source work is bounded captured-child cleanup and explicit interrupted-start
outcomes, with the whole plan and original source ceiling preserved. Native
force-exit/installed qualification requires separate authority. Local/MCP
continuation agrees; CLI exit3 is the non-authorizing owner gate, not test failure.
Continuation digest: `4a2950ec921e09f3311707d16c4db1c1e29b5121870349a50b7cae527a727a1a`; handoff digest: `9b26bab59d719a4b22b7a00fe674808bca455fb4a996cb85d8094cb249bfbef4`.
The actual emitted JSON below retains the original human approval and exact
13 targets/four constraints; it is integrity evidence, not fresh authority.

```json
{
  "authority_effect": "none",
  "decision_profile_digest": "7f4cc3ae6540383434a37182112cd3077cb9faf9d3483a6f511e66938325b7d3",
  "handoff_digest": "9b26bab59d719a4b22b7a00fe674808bca455fb4a996cb85d8094cb249bfbef4",
  "issued_request_id": "are-finishing-20261011-280-early-owner-stop",
  "next_action": {
    "action_id": "continue-whole-are-after-early-owner-stop280",
    "authorization_ref": "Actual human call_12fa755354264e0893d50ad00e4e23fa plus original six-owner approval; source/offline only, no protected runtime effects.",
    "description": "Existing Codex/DSH owner entries capture parent stop before validation/profile loading, Codex private stop IPC before ready, initial IPC disconnect and no-next-consumer admission at async startup boundaries. Readiness waits are interruptible; resource constructors retained for cleanup. Source/offline fixtures only, no actual native/provider/model/GUI launch, build/install/default promotion. Exact13refs/fourconstraints and whole B-D-C-P-F-E-U-R-O-S-Q-A35/11/12/sevenUI/fiveOPEN/32768 remain. Next safe source frontier: bounded captured-child cleanup and clear interrupted-start outcomes; native DSH startup force-exit/installed joins require separate exact authority and qualification. Preserve prior history repeatability concern, OS/resources/recovery/operations/semanticquality/securitylast/successor/separateactivation.",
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

## Final source audit

Ten selected files are within the original13refs/fourconstraints. Six current
MJS hashes/syntax results and115prior preservation rows verify after final tests;
two candidate JSON documents parse; six owning-report links resolve; the persisted
actual handoff matches the emitted local/MCP result. Scoped whitespace checks are
clean. This is source evidence only: no Rust/native build, running GUI, installed
acceptance, activation, release, publication or whole-product completion.

## Open Questions

The [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#open-questions)
owns product acceptance and the complete remaining plan. Specifically open here:
actual native/installed joins; DSH pinned startup force-exit signal handlers;
non-cooperative constructors; abrupt parent loss/descendant process cleanup;
cleanup deadlines and stop diagnostics; real semantic quality; OS/resources,
recovery/operations and final security/release. Offline tests cannot close these
native/product claims, and consumed native approvals are not reused.
