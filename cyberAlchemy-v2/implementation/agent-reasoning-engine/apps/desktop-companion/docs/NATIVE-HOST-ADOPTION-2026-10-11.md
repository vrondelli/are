# DSH owning Host adoption — source284

Status: NS2 source/offline implementation complete, 2026-10-11.
Installed native, composed successor and whole-product acceptance remain OPEN.
Parent: [finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md).
[Completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md)
owns whole-scope accounting, not product approval.

## Implemented at the existing owner

[Host adoption](../../../packages/dsh-gateway-backend-adapter/src/native-host-adoption.mjs)
and the [existing DSH Host](../../../packages/dsh-gateway-backend-adapter/bin/are-dsh-web-host.mjs)
consume NS1's early synchronous cleanup handle before any native startup await.
After whole-graph verification, the Host rejects missing, legacy or drifting
native pins and missing/inherited/accessor hook claims before service startup.
A function-property claim alone is not installation verification.

Existing parent stop capture feeds native stop intent. Pending construction
races parent/native intent only after the cleanup handle has been captured;
late-created resources remain owned by the native disposer. Startup checkpoints,
including the history handoff immediately before readiness, reject stopped work.
No new launcher, writer, endpoint or native signal takeover is introduced.
Native shutdown intent is no longer mistaken for resource disposal.

Cleanup drains admission and releases owned sessions, then attempts Companion,
observer, actual native disposal, journal store, overlay and provider owners.
A failure in one step does not skip the remaining owners. Release-index
checkpointing is reported only when that write succeeded, independently of later
cleanup errors. Native disposal has a bounded 30-second owner attempt: completion,
failure and unconfirmed stop are distinct facts. A failed/unconfirmed native
attempt retains the overlay and captured handle; no detach/unref/forced kill or
false clean-exit claim. Late disposal settlement does not rewrite that attempt.
This deadline does not prove a non-cooperative constructor/disposer or OS process
ended, nor does it bound every other owner's cleanup.

A later native fatal remains visible even after an ordinary parent stop; final
outcome becomes failure. An original boot error, including a thrown null value,
is preserved when cleanup also fails. Content-free fixed diagnostic reasons and
native cleanup facts are recorded rather than publishing private error payloads.
The prospective native resource callback and Host cleanup aggregation also
recognize falsy thrown values as failures; later errors cannot replace the first.

## Prospective native identity, not an installed repair

[Native patch definition](../../../packages/dsh-gateway-backend-adapter/src/native-owned-profile-patch.mjs)
now renders 22,296 bytes with SHA-256
`0342cd10edf135813684b757f92087674e589ba2c9cd82022d147c3e4f6d829e`.
This is a deliberate revision of
[source283's historical uninstalled 22,184-byte candidate](NATIVE-OWNED-LIFECYCLE-CONSTRUCTION-2026-10-11.md),
because falsy native disposal errors must not close the graph as successful.
Historical report/review identities were not rewritten.

Installed DSH 0.1.5-rc.2 native profile remains 14,798 bytes, SHA-256
`c08849032d75fcf233b1d1c50878e6924af8cde9032d33b8062b2ee94d6271c9`.
Its native fatal source, package lock, the lifecycle factory and patch CLI also
remain unchanged. Read-only default patch checking retains twelve targets;
explicit owned planning computes the prospective identity in memory only.
The opt-in installed check deliberately refuses the still-uninstalled variant.
No patch application, source extraction/copy, build, install or native boot.

The old installed/default graph cannot qualify this changed Host. Historical
source-closure reviews were preserved, not repinned to imply successor approval.
NS4 must derive and independently verify an explicit composed successor after
NS3; an installed/native journey requires separate current authorization.

## Current verification

320 distinct passes in selected current offline runs, zero final failures/skips:

| Surface | Passes | Evidence ceiling |
| --- | ---: | --- |
| New Host adoption and owning-function fixtures | 23 | Fake native/process/FS owners, not a launched Host |
| Native-owned prospective patch contract | 27 | Exact pinned source read as data; fake lifecycle callbacks |
| Retained native shutdown audit | 7 | Installed/default defects remain characterized |
| Whole finishing baseline | 44 | Whole-scope invariants, not product acceptance |
| Managed Host history profile | 11 | Explicit VM-enabled offline fixtures |
| Provider lifetime | 7 | Local fake providers/IPC/sockets, not real provider/model calls |
| All Companion headless UI tests | 175 | Seven-area renderer/source behavior, not native GUI UX |
| CLI context delivery and continuation | 26 | Actual offline CLI contract processes |

The final first-six-surface run passed119/119 in25250.961151ms using Node
`--experimental-vm-modules --test --test-concurrency=1`.
Initial unflagged combined runs are failed evidence: seven required VM cases
refused the missing explicit flag; one malformed handoff test found the owning
contract error masked as a missing-handoff error. Production now retains that
handoff failure. The required VM flag was restored without weakening the guard
or assertions. A corrected116-case run passed before the final falsy-error
hardening; it is not added to the119 total.

The owning-function VM harness replaces only its three native dynamic imports
with fake objects and supplies fake FS/process/owners. Prospective native tests
read pinned third-party source as data and evaluate fake callbacks, not its
actual imports or boot. No native-copy/client approval was reused. A route-output
read/poll mistake was corrected with a read-only rerun; it was a caller output
handling error, not an ARE engine/source failure.

Seven current MJS syntax checks pass;125 prior selected source/hash rows and all
twelve linked plan identities are unchanged. Nine selected files change inside
the existing thirteen-ref/four-constraint source scope. Large unrelated dirty
work and private operational data remain outside these changes.

## Scope and context fidelity

Arcanum orchestration retains the selected IMPLEMENT contract; Task Session
distinguishes NS2 source completion from milestone acceptance. Context Builder
uses deeper construction/fatal/disposal/history selectors across24 mandatory
items. Expanded excerpt allowance does not increase the32768-byte wire limit.
Independent owner-lossless CLI restore preserves all24 items and exact raw
continuation at27595 physical bytes.

The running MCP reader still uses the older literal context path and blocks
mandatory overflow; it was not refreshed or activated. Source-qualified local
CLI context repair is explicit, not an alternate route or claim that this chat
has gained runtime control. MCP/local route and effect agree. Effect is a
non-authorizing gate (CLI exit3); the actual human shared-CLI plus six-owner
approval remains controlling. No runtime adapter/delegation/experiment lane.

Current result digests:
- Route: `85a2b9cea7a43fcdf83d1ca60ddeba02325b83cd4b4c35349919a1259c539def`.
- Local context: `9293c9a9d14d718853bf4b10bd239e594b469c683e815e6ecfb4f9d918cf59e7`.
- Older MCP context block: `14d60afa8011bc7422862c5edf44af61683c2eb7f60f5fb631842f6c40955ea0`.
- Effect: `6c48a6a503e6bdeeb0319e82c299883780351f3c6f7c69ad304aca081604e8e5`.

No real model/provider calls, native/GUI/backend launches, extraction/copy,
dependency patch application, builds/installers/install, activation/default
promotion/release/publication/private repair/WSL restart/commit/push or consumed
native approval reuse. Source `src/product.mjs` and defaults remain untouched.

## Full DAG and Open Questions

B-D-C-P-F-E-U-R-O-S-Q-A/35 obligations/11 decisions/12 linked sources/seven UI
areas/five OPEN milestones/32768-byte cap remain intact. Owned controlled Codex
first; stock Desktop separate; Observe inactive; supplied-evidence Evolution
first; TUI retired; security last. Candidate020 remains historical, alpha17 a
separate successor, never silently substituted for alpha2.

Next NS3: inspect and implement graceful journal-fork lifecycle at its actual
spawning owner. Response/checkpoint, Worker stop and actual child exit are
different evidence. Reuse the captured-child controller; do not fabricate
descendant death from a response. Then NS4: full changed-graph/consumer/package
regression and explicit prospective identity review, without dependency patch
application or native qualification authority.

[Host tests](../../../packages/dsh-gateway-backend-adapter/test/native-host-adoption.test.mjs)
and [native patch tests](../../../packages/dsh-gateway-backend-adapter/test/native-owned-profile-patch.test.mjs)
own the current failure fixtures. Roadmap/ledger retain unresolved semantics,
non-cooperative resources, OS/descendant exit, Linux/Windows/native/installed
journeys, resources, recovery, retention, accessibility, final security/release
and separately authorized activation. NS2 completion closes none of the five
whole-product milestones.

## Selected source identities and continuation

Final read-only audit passes:125 prior hashes/seven current identities/seven
syntax checks, all eight report source links, exact embedded emitted handoff,
unchanged thirteen-ref/four-constraint continuation scope and scoped whitespace.
Default twelve-target check passes; owned planning changes exactly one target;
explicit owned installed check refuses the pending variant. All owned test/CLI
handles are terminal. These checks do not establish native/product acceptance.

| DSH relative source | Bytes | SHA-256 |
| --- | ---: | --- |
| `src/native-host-adoption.mjs` | 7537 | `9cf890848925732dd0b8917b06a965033f1b554be4f481883249ee15951cd2ba` |
| `bin/are-dsh-web-host.mjs` | 35396 | `71424189f30cd9a963c85f7fb46cbdcc8c5b785e3dcbdb0105ad83ef29a6b408` |
| `test/native-host-adoption.test.mjs` | 21609 | `e4a031b88492f0104b3a7716929530976da6c432bda434095340767feba32b78` |
| `test/native-shutdown-ownership-audit.test.mjs` | 6995 | `7c204d820e4f686aa1ba0ad7a30fa72efe75330d2a1cd747cc046e7e8d6a2af8` |
| `test/web-provider-lifetime.test.mjs` | 10353 | `a6d8239625dcda7ae9ad050b16e945a451309219d7ba257cdef19ef67320c01d` |
| `src/native-owned-profile-patch.mjs` | 4841 | `899e35d12cb6ddfc0ce491cff3cc699529fbfec174a64d4aa78f5d01189d254a` |
| `test/native-owned-profile-patch.test.mjs` | 22037 | `6148f194a97d60f4b874ee34eb70c996889aab2ab1049f61d95cc24f94d530ab` |

Actual local and MCP continuation result digests agree:
`b95b1130d2a5cf75ddf32234caf767dea4a6ee2b6a96ea4234328765d765c11f`.
Handoff `33b4fee5a64b4d4bdcf727b0aff337f8268aa6321fd41658bc505c182587211b` retains the original human approval,
exact thirteen refs/four constraints and complete objective. CLI exit3 is a
non-authorizing continuation gate, not permission for the next protected effect.
The following is the actual emitted handoff, not a reconstructed approval:

```json
{
  "authority_effect": "none",
  "decision_profile_digest": "7f4cc3ae6540383434a37182112cd3077cb9faf9d3483a6f511e66938325b7d3",
  "handoff_digest": "33b4fee5a64b4d4bdcf727b0aff337f8268aa6321fd41658bc505c182587211b",
  "issued_request_id": "are-finishing-20261011-284-dsh-owned-native-adoption",
  "next_action": {
    "action_id": "continue-whole-are-after-native-host-adoption284",
    "authorization_ref": "Actual human call_12fa755354264e0893d50ad00e4e23fa plus original six-owner approval; source/offline only, no protected runtime effects.",
    "description": "NS2 existing DSH Host adoption is source/offline complete: exact future native pin/hook admission, synchronous cleanup capture before awaits, parent/native startup-stop race, readiness barriers, actual disposal instead of stop intent, bounded native failed/unconfirmed cleanup with retained overlay/handle and remaining-owner attempts, late-fatal outcome and original/falsy boot/cleanup errors preserved. Current320 distinct offline passes/seven syntax/125prior hashes/12plan identities preserved; exactraw/all24context restored27595/32768. Falsy native cleanup hardening revises prospective uninstalled variant to22296bytes/0342cd10edf135813684b757f92087674e589ba2c9cd82022d147c3e4f6d829e; historical28322184/4e78 remains historical, installed14798/c088/default12targets/nativefatal/lock unchanged, opt-in check refuses pending. Old graph is not repinned or qualified. Next safe source step NS3: inspect journal-fork lifecycle at actual spawning owner, distinguish IPC response/checkpoint/Worker stop from actual child exit, reuse existing captured-child controller and preserve primary failure/content-free facts; source/offline only. Then NS4 explicit fresh changed graph/consumer/package regression -> separately authorized native/GUI/provider/installed journeys -> securitylast/successor. No dependency patch application, source extraction/copy, native launch/build/install/activation/promotion/publication/private repair/WSL restart/commit/push or consumed native approval reuse. Exact13refs/fourconstraints and whole B-D-C-P-F-E-U-R-O-S-Q-A35/11/12/sevenUI/fiveOPEN/32768 remain; semanticquality, OS/descendants/noncooperative resources/nativeUX/recovery/retention/accessibility/release/activation remain open. Running MCP context is still older literal overflow-blocking, not activated/refreshed.",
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


