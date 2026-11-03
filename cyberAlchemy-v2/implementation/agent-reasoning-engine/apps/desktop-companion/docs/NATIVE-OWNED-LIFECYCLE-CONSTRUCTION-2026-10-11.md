# Owned DSH native lifecycle construction — source283

Status: NS1 source/offline contract completed; uninstalled and unqualified.
The full ARE finishing objective and all five milestones remain OPEN.

## Outcome

The [source282 audit](NATIVE-SHUTDOWN-QUALIFICATION-READINESS-2026-10-11.md)
found native forced exit0 on disposal failure/grace expiry and a startup window
before ARE receives a cleanup handle. The durable private patch now has an
explicit `owned-native-lifecycle/v1` variant, not a new launcher or default.
Its prospective native function publishes a synchronous owner-acknowledged
cleanup handle before proxy/profile/boot awaits. Stops prevent later startup
admission; late resources remain captured for cleanup after construction settles.

Owned native command/fatal events request owner stop; they never call the real
process exit. Native signal handlers are not registered for this variant.
The existing fatal installer still filters assembled-activation rejections;
a closed process facade captures its own handler and withholds private stack
text. Successful cleanup removes only that handler. Failed disposal retains
failed/live ownership, attempts proxy cleanup even after app disposal fails,
and never falsely closes the graph or forces an exit. First stop intent stays
immutable; a later fatal event remains separately visible as
`native_fatal_observed`, for the owning host to inspect before its final outcome.
Successful resource disposal alone does not mean the native turn succeeded.

No native dependency has been patched or launched. The installed/default path
still has the source282 defects. NS2 owning-host adoption and NS3 journal-child
ownership are not implemented by this step. Native/installed acceptance is not
inferred from fake VM callbacks or source hashes.

## Source and exact projection

- [Self-contained owner contract](../../../packages/dsh-gateway-backend-adapter/src/native-owned-lifecycle.mjs): descriptor-checked closed callbacks, exact synchronous handle acknowledgement, abort/stop facts, construction-aware idempotent disposer, fixed fatal outcome and listener ownership.
- [Pure pinned renderer](../../../packages/dsh-gateway-backend-adapter/src/native-owned-profile-patch.mjs): seven unique edits over the current six-edit native projection; exact input/output digests and reverse round trip.
- [Durable patch CLI](../../../packages/dsh-gateway-backend-adapter/scripts/apply-private-dsh-session-patch.mjs): explicit variant selection, all-target preflight/output checks, closed arguments; historical/default target definitions remain unchanged.
- [Offline contract tests](../../../packages/dsh-gateway-backend-adapter/test/native-owned-profile-patch.test.mjs): prospective function and exact native fatal/shutdown regions evaluated with fake process, boot, resource, timers and exit callbacks; no import/boot of the native bundle.

| Identity | Bytes | SHA256 |
| --- | ---: | --- |
| Installed/default native profile, unchanged | 14798 | `c08849032d75fcf233b1d1c50878e6924af8cde9032d33b8062b2ee94d6271c9` |
| Prospective owned variant, memory only | 22184 | `4e78d2f9ea70464b618d106b4d6340bb7f64f8c2f006e309dc3b6c56a3c851e9` |
| Existing native app-boot fatal installer, unchanged | source data only | `0229241d76bd41f748485b4243cb02681120f60b3b36a9bd4ca3c4691c3cfc6a` |
| Existing package lock, unchanged | source data only | `8e52aec2c4cf0d598e418b9b6befbcd3521ad2236b8f51f7fda3326d83a099c7` |

The prospective digest was recalculated from the actual in-memory output after
self-review added the late-fatal fact and caught throwing native diagnostic
formatting inside the same owned fatal boundary. No installed pin, parent, old review or
default was repinned to conceal drift. Unknown source bytes refuse rendering.

Read-only command distinctions:

```sh
node implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter/scripts/apply-private-dsh-session-patch.mjs --check
node implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter/scripts/apply-private-dsh-session-patch.mjs --plan --owned-native-lifecycle
node implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter/scripts/apply-private-dsh-session-patch.mjs --check --owned-native-lifecycle
```

The first passes all12 installed/default targets. The second derives the new
profile in memory, labels it unqualified, and leaves the other11 target outputs
unchanged. The third intentionally refuses: this variant is **not installed**.
Apply mode was not executed. Adding an apply-capable source definition grants
no installation permission or native qualification.

## Current verification

278 distinct offline passes, zero skips/failures in the final selected runs:

| Surface | Passes | Claim ceiling |
| --- | ---: | --- |
| New native-owned contract | 26 | Exact source transform/fake lifecycle boundaries, not native boot |
| Retained native shutdown audit | 7 | Current default defects remain characterized, not repaired in installation |
| Whole finishing baseline | 44 | Full selection/invariant coverage, not product acceptance |
| Shared CLI delivery/continuation | 26 | Lossless scope/context preservation through actual offline CLI processes |
| All Companion headless UI tests | 175 | Seven-area renderer/source behavior, not browser/native GUI or installed UX |

The first new test run passed21/22 and failed a fixture timing assumption before
qualification had been entered. It was corrected to await the actual callback,
not by weakening an assertion or changing production deadlines. Final rerun
passes26/26, including four further failure/pending/late-fatal/formatting cases. Self-review
also preserved the fatal-after-normal-stop outcome instead of silently ignoring
it. No failed run is counted as passing evidence.

Fixtures cover startup stop before proxy; late proxy/app handles; proxy, compose,
prepare, boot and qualification failures; stop during qualification; repeated
shutdown; app/proxy cleanup failures and preserved first cause; non-cooperative
disposer pending state; invalid/async/throwing handoffs and stop callbacks; fatal
filtering/private payload suppression; listener hygiene; and unchanged standalone
native signal/disposal behavior. Tests invoke only read-only/rejected-argument
patch CLI modes, never bare/variant apply.

Four selected MJS syntax checks pass. All125 prior selected source/hash rows
remain unchanged; all12 linked plan identities still match the selection.
Historical native/default/profile/review state is retained. The large unrelated
dirty worktree and private operational data were not changed or published.

## Scope and context fidelity

Arcanum orchestration retains the IMPLEMENT route and exact owner source ceiling.
Task Session names only NS1 source completion, not whole-product completion.
Context Builder uses deeper lifecycle evidence across construction/fatal/disposal
selectors; this does not increase the CLI delivery limit. Independent restore
retains all24 mandatory context items and the exact raw continuation request at
27589 physical bytes, below the unchanged32768-byte limit. The whole decision
response/audit is not the selected context envelope.

Original13 refs/four constraints and actual human shared-CLI plus six-owner
source/offline approval stay controlling. Six selected source/evidence files
change; no source extraction/copy, dependency patch application, native/GUI
launch, model/provider call, build/install/activation/default promotion/release/
publication/private repair/WSL restart/commit/push or consumed approval reuse.
MCP/local route/effect agree; effect is a non-authorizing gate (CLI exit3), not
a replacement approval. Source `src/product.mjs` is untouched.

Route `9309b4b0c7a1cf8c96c7b4666c3d8fb0176746d17e42df8e916cd1f9a48011e0`;
context `272bc9f6ac3cf222299762cd89787fa327f8ec8536def3c452b086751273ebdf`;
effect `530e04336b2c8ad599b22bb0976c6637ea0133671fa71065039260c4e7c30c69`.

## Full DAG and Open Questions

The [finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md)
and [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md)
retain B-D-C-P-F-E-U-R-O-S-Q-A/35 obligations/11 decisions/12 linked plan sources/
seven UI areas/five OPEN milestones. Owned controlled Codex first; stock Desktop
separate; Observe inactive; supplied-evidence Evolution first; TUI retired;
security last. Candidate020 is historical; alpha17 successor is separately
qualified, not silently substituted for alpha2 or promoted.

Next: NS2 existing DSH Host must select/reject the exact new hook/pins, capture
the handle before await, route native intent to its existing owner, inspect the
late-fatal fact, and attempt all remaining owners even if native disposal fails.
Do not call native `shutdown()` as if it were owned disposal or proof of exit.
NS3 journal-fork ownership must distinguish response/checkpoint, Worker stop and
actual child exit. NS4 then composes all affected source/consumer regressions.
Any new explicit successor remains unqualified and historical/defaults stay
immutable. Applying the patch or native/installed qualification needs separate
human authority; none is carried by this report or its continuation.

Non-cooperative constructors/disposers remain pending, with no fabricated clean
close, detached resource or OS-death guarantee. Broader OPEN work includes actual
conversational/semantic quality, all seven native UX journeys, Linux/Windows
packages/install/reconnect/restart/backup/restore/rollback/uninstall, descendants,
resource budgets, diagnostics/recovery/retention/accessibility, final security,
release acceptance and independent activation. The source282 readiness DAG owns
the detailed lifecycle qualification steps; the roadmap owns milestone acceptance.


## Final source identities and actual continuation

| Adapter-owned file | Bytes | SHA256 |
| --- | ---: | --- |
| `src/native-owned-lifecycle.mjs` | 6627 | `e5a3536c4be26d2f1290f5263d45b3ae08467a6efb6c4ec58c8dd23bd1180281` |
| `src/native-owned-profile-patch.mjs` | 4609 | `0b5efaae6f90ef8acddf89c9443f66e05bb25d09741281d16a3a8d18fbe2d30a` |
| `scripts/apply-private-dsh-session-patch.mjs` | 42508 | `4f8c91612a5324d94726beb94ab3192369a5e829c51c68a0a6038b0e033fde6b` |
| `test/native-owned-profile-patch.test.mjs` | 21373 | `1097af4b2e78041735e787d6a0a7188a57c489a893d41520afc15a9882b38d02` |

Actual local/MCP continuation agrees: result `1f684dca6cde09374bce473f16adf9bd1b32e584177538fa18a2a7f519db1d90`;
handoff `7e7a5d3a3ca944cf5daada1b090f89ea863557136500d05b99c7f148bd43c8d0`. CLI exit3 is a non-authorizing gate.
The full emitted JSON below preserves the original human approval anchor and
exact13 refs/four constraints, not a synthesized native authority grant:

```json
{
  "authority_effect": "none",
  "decision_profile_digest": "7f4cc3ae6540383434a37182112cd3077cb9faf9d3483a6f511e66938325b7d3",
  "handoff_digest": "7e7a5d3a3ca944cf5daada1b090f89ea863557136500d05b99c7f148bd43c8d0",
  "issued_request_id": "are-finishing-20261011-283-owned-native-lifecycle",
  "next_action": {
    "action_id": "continue-whole-are-after-owned-native-contract283",
    "authorization_ref": "Actual human call_12fa755354264e0893d50ad00e4e23fa plus original six-owner approval; source/offline only, no protected runtime effects.",
    "description": "NS1 durable native-owned contract is source/offline complete: exact early cleanup handoff, construction-aware disposal, fixed stop/fatal facts including later-fatal and diagnostic-formatting failure, no native forced exit, retained standalone behavior. Prospective native22184bytes/4e78d2f9ea70464b618d106b4d6340bb7f64f8c2f006e309dc3b6c56a3c851e9 is in-memory/uninstalled/unqualified; current default12targets and installedc088 unchanged, explicit variant check refuses pending. Current278disjoint offline passes/four syntax/125prior hashes/12plan identities preserved, all24context items/exactraw restored27589bytes/32768. Next safe source step NS2: existing DSH Host must admit/reject exact owned hook and future pins, capture cleanup before await, route native intent to existing owner, inspect late-fatal before outcome, and continue other cleanup on native failure; no new launcher/writer or reliance on native shutdown intent as disposal. Then NS3journal-fork response versus actual child-exit ownership -> NS4full composed source regression -> separately authorized native/GUI/provider/installed journeys -> final security/successor. No dependency patch application/source copy/build/native execution or protected effect is authorized. Exact13refs/fourconstraints and whole B-D-C-P-F-E-U-R-O-S-Q-A35/11/12/sevenUI/fiveOPEN/32768 remain; actualsemanticquality, OS/descendants/resources/recovery/retention/accessibility/release/activation open.",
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

