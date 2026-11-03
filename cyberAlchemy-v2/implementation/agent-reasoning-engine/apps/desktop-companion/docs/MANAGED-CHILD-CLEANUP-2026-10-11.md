# Captured-child cleanup and interrupted startup — source281

Status: source/offline PASS for finite source281 only. Whole ARE
product remains OPEN; no native/installed acceptance or activation is claimed.

## Outcome and controlling scope

Existing Codex gateway/client children acquire one shutdown controller at spawn.
Private stop delivery and graceful exit share a 10-second deadline; send success
is not an exit witness. TERM and KILL have separate three-second deadlines. A
failed send or thrown signal retains escalation; no final unlimited exit wait
or silent signal-error success remains. Every grace timer is cleared. Only owned
listeners are removed after confirmed exit/failed spawn; an unconfirmed live child
retains observation/error ownership rather than being abandoned. Failed spawn
does not fabricate process exit. Stop intent survives a late spawn.

Codex captures the original owner-stop interruption before cleanup. Its new
`are.managed-session-start-interrupted/v1` diagnostic reports only fixed reason,
stop cause, and cleanup status (`not-started`, `completed`, or `failed`). A cleanup
exception cannot erase the interruption or become clean success. DSH's existing
content-free startup diagnostics use `are.dsh-web-host-start-interrupted/v1`
when owner stop is the captured primary cause. A requested signal interruption
is exit0 only without failed cleanup; parent disconnect/failed cleanup stays
nonzero. These are startup diagnostics, not readiness or operational authority.

This bounds the captured-child cleanup routine, **not** OS death, owner process
termination, descendants, non-cooperative constructors, provider shutdown or
DSH's native disposer. Unconfirmed live handles remain owned; they are not
unreferenced/detached merely to make the owner exit. Native startup force-exit
handlers and actual installed joins remain separate verification gaps.

Same original13 source refs/four constraints. No actual provider/model calls,
Codex/DSH/GUI launch, build/compiler/install, activation/default promotion,
publication/commit/push or private operational repair occurred. All whole-plan
B-D-C-P-F-E-U-R-O-S-Q-A/35 obligations/11 decisions/12 plan sources/seven UI areas/
five OPEN milestones/32,768-byte cap remain. Owned controlled Codex first; stock
Desktop separate; Observe inactive; supplied-evidence Evolution first; TUI retired;
security last. The [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md)
and [roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md)
retain complete acceptance, operations residue and owner boundaries.

A newly touched delivery test exposed a test-selection failure: two anchored
negative-name filters did not exclude its Linux-only extraction/native case.
That case extracted repository source into a disposable fixture, then failed
stale-pin verification before dependency materialization or the native service
launch. Its finally block removed the temporary source; the subsequent read-only
check found no are-dsh-delivery-* directory. No native/provider/model call,
installer, activation or persistent extracted copy followed. These failed runs
are not passing evidence and the source-extraction attempt is disclosed, not
hidden under a blanket no-copy claim. The case now additionally requires explicit
ARE_DSH_DELIVERY_NATIVE_TESTS opt-in and separate human authority; offline replay
uses a positive safe-name list and forced zero opt-in. Test contents and native
acceptance assertions are retained, not weakened. The exact filter failure cause
is not established here; no new native authority is inferred.

## Owning selectors and decisions

- [Captured-child controller](../../../packages/codex-app-server-wrapper/src/managed-companion-lifecycle.mjs):
  choose bounded escalation with honest unconfirmed failure over silent cleanup;
  no PID lookup, new launcher, daemon, writer or endpoint.
- [Codex owning entry](../../../packages/codex-app-server-wrapper/bin/are-managed-session.mjs):
  launch captures shutdown immediately; existing consumer-before-owner cleanup
  ordering is retained; primary stop cause survives cleanup error.
- [DSH owning entry](../../../packages/dsh-gateway-backend-adapter/bin/are-dsh-web-host.mjs):
  interruption is distinct from generic failure without leaking arbitrary errors.
- [Shutdown matrix](../../../packages/codex-app-server-wrapper/test/managed-child-shutdown.test.mjs)
  and [startup matrix](../../../packages/codex-app-server-wrapper/test/managed-host-startup-stop.test.mjs):
  fake resources and disposable Node IPC only, no actual native/GUI backend.
- [Explicit281 review](../../../packages/dsh-gateway-backend-adapter/config/dsh-host-owned-successor-review-2026-10-11-child-cleanup281.candidate.json):
  same frozen279 parent/three reviewed owning files, including retained280 changes;
  old280 review remains immutable. No redundant427KB parent copy or default adoption.

Task Session retained scope, done criteria and truthful claim ceiling; Context
Builder used deeper selectors for interrupted cleanup/primary cause preservation.
Owner-lossless selected context independently restores24 mandatory items and the
exact current goal request at27,587physical bytes/32,768. Total CLI JSON/audit is
not selected context. No MCP reader refresh, delegation/runtime handoff adapter,
sigil experiment, ontology enforcement or new authority is implied.

Route `df1a371d09a6210b95fc23ecd35e7dc2f0d4aa0533a28285d9529893fc9b97bb`
agrees locally/MCP. Source-qualified local context:
`3f73e7435c5934b10042ab01fe14d8aee7f584d55e625240a8e56d305d0a7f7a`.
Initial effect `2d50bbdb3ecb89c91cf01e92c4c746f7db26997d34dea15d40613de61df34371`
and final11-file effect `5479b2f03e7fb7a125e76433ed5234cfeff4dbf94040fee65e3b3dc5cf165e64`
are non-authorizing; original human source approval remains controlling.

## Current offline evidence

All final selections are terminal exit0; failed selections above are excluded
from passing evidence. Disjoint current test counts:

| Surface | Pass | Cases | Skips |
| --- | ---: | ---: | ---: |
| Cleanup/startup/observation/portable boundaries | 99 | 99 | 0 |
| Explicit reviewed DSH successor | 39 | 41 | 2 native-copy |
| Whole finishing baseline | 44 | 44 | 0 |
| All seven UI areas | 175 | 175 | 0 |
| Host/package/owner/history | 49 | 49 | 0 |
| History and whole-product composition | 111 | 111 | 0 |
| CLI reader/approval/continuation/delivery | 60 | 60 | 0 |
| Safe managed-session CLI selection | 8 | 9 | 1 native-client |
| Delivered graph positive offline allowlist | 22 | 22 | 0 |
| **Total distinct current selection** | **607** | **610** | **3** |

The delivered-graph replay uses `ARE_DSH_DELIVERY_NATIVE_TESTS=0` and positive
test names; its two unselected tests are not fabricated skips or passes. The
16 shutdown cases are included once in99; the final current16/16 rerun verifies
the default-off delivery guard/source consumer assertion without duplicating
counts. This is the affected/whole-UI/composition/CLI source selection, not a
claim that every historical suite was rerun. Earlier context-budget/bootstrap
counts are not added to current evidence.

Initial focused failed-spawn fixture accidentally defaulted an undefined PID to
123; changed to null to represent actual absent PID. Focused41/41 and final16/16
pass, without weakening shutdown assertions or production deadlines. Initial
extraction failures remain explicitly disclosed above. Historical runner/history
uncertainty remains in the ledger; current111/111 composition does not diagnose it.

Seven touched MJS source/test files pass syntax checks;118 prior selected hash
rows remain exact, including the reused279 frozen parent and old280 review.
Reviewed281 closure:450pins/276modules/863imports/4,015,377static bytes. Read-only
verification checks523package instances/25,509files/224,470,900package bytes and
14native files by identity, not native execution. Zero verification writes or
downloads; callback origin unproved/serving graph lock not established;
qualification and authority remain none. Exact identities:

- material: `33feb6c4066908d9ad42d86d05bcaa6a82dd073bd0360fc77ed4b407388ab279`;
- review: `23c2988eeb13fd77db7ee35a8a4ba39db5bf3f7e6a5767e87ef2dc79dce155eb`;
- reused parent file: `c6911aae3b10ee1596a664afbf9e146ca358e839ed053ebdb2896e3f2871f554`;
- package set: `924fe8d60574f53e5b78ce55d2b0f70f9f1ba014a6909cee5f3ef31e212db49a`.

| Current owning source/test | Bytes | SHA-256 |
| --- | ---: | --- |
| C/src/managed-companion-lifecycle.mjs | 10754 | a7b4f487eb5e77b292c17282f666f5c8b74c359099cef41075fc39f72f704398 |
| C/bin/are-managed-session.mjs | 58845 | 3ae353a5a6c9614ffe785ce70b06c719e26848b5ec7ff99e15372c916f61ac6d |
| D/bin/are-dsh-web-host.mjs | 35061 | 8046b8246d28c7dbd16c985b1b467719a24cc1978f1553681bcc476f4c9e2536 |
| C/test/managed-child-shutdown.test.mjs | 7254 | a69662ce3643e3bd6e4eb0fee8e82d5f42db5d42b01113fcd23e09c2516a6aa2 |
| C/test/managed-host-startup-stop.test.mjs | 10755 | 42befc607c03add895c8c143d256b2293c2f1e803ac41f60b2e41212fa7588cf |
| D/test/dsh-graph-successor.test.mjs | 54995 | 784bc05b1883b511f5857436fd51ff465ff569bcf1eeee6af95980bd3aeb2318 |
| A/test/dsh-graph-delivery.test.mjs | 20123 | 635d39f28d81ea3546231081a4fb4a7ce42ad863070df897aa136f6bb26b6e64 |

C/D/A denote the linked owning packages/app above, not alternate source roots.
The next source frontier is a read-only audit of native shutdown/force-exit
ownership and a concrete qualification-readiness list for complete managed joins.
Native/installed verification requires separate exact authority; this source
unit does not activate the candidate or certify OS/process-tree shutdown.

## Verified continuation boundary

MCP/local CLI result agree exactly: `3e4047ac326d0ea44c2ae0cc5835b0be1a9caa02c1215aedf338a7a1c581c153`; actual handoff
`1077ae1454c12fcc2561b62811f03ccb92800ed7ac71f8e827bddd4246da1e5d`. Local CLI exit3 is the documented
non-authorizing gate, not a failed test. Only finite source281 is complete;
the overall whole-product goal remains active. Emitted handoff below retains
the exact original human approval, all13 source refs/four constraints, and
whole-product objective; no synthesized runtime/native approval or scope reset.

```json
{
  "authority_effect": "none",
  "decision_profile_digest": "7f4cc3ae6540383434a37182112cd3077cb9faf9d3483a6f511e66938325b7d3",
  "handoff_digest": "1077ae1454c12fcc2561b62811f03ccb92800ed7ac71f8e827bddd4246da1e5d",
  "issued_request_id": "are-finishing-20261011-281-bounded-child-cleanup",
  "next_action": {
    "action_id": "continue-whole-are-after-child-cleanup281",
    "authorization_ref": "Actual human call_12fa755354264e0893d50ad00e4e23fa plus original six-owner approval; source/offline only, no protected runtime effects.",
    "description": "Existing Codex gateway/client has bounded captured-child IPC/TERM/KILL with explicit unconfirmed exit; Codex/DSH interrupted startup preserves original stop cause and cleanup failure. Source/offline only, current607distinctpasses610cases3native skips,118priorhashrows unchanged, unqualified reviewed281graph450pins863imports. Two misfiltered temporary source extractions refused before native launch and cleaned fixtures; default-off native/copy guard/positive replay retained. No actual native/provider/model/GUI, build/install/default promotion. Exact13refs/fourconstraints and whole B-D-C-P-F-E-U-R-O-S-Q-A35/11/12/sevenUI/fiveOPEN/32768 preserved. Next read-only native shutdown/force-exit ownership audit and concrete qualification-readiness list for complete managed joins. Protected native/installed verification requires separate exact human authority; no authority follows from this handoff. OS/descendants/noncooperative resources/recovery/operations/semanticquality/securitylast/successor/separateactivation and historical repeatability concerns remain open.",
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

Final source audit:11 selected files fit the unchanged13 approved refs; seven
current MJS hashes/syntax and118 prior rows verified after final tests. The review
JSON parses, eight report links resolve, persisted handoff exactly matches the
actual emitted result/original approval and scoped Git whitespace is clean.
These are source checks, not native/product completion or publication.

The ledger/roadmap own native/installed/product acceptance and the full plan.
Here, specifically: failed cleanup/parent loss during native startup, pinned DSH
force-exit, non-cooperative resources, real provider/model semantic quality,
OS/descendant behavior, resources/recovery/operations, packaging/release and final
security. New event diagnostics require native consumer compatibility qualification.
Historical source280 runner timeouts and source279 crash-history uncertainty are
not erased by narrower passing fixtures or reinterpreted as diagnosed defects.
