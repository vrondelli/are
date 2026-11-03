# Journal child lifecycle — source285

Status: NS3 source/offline implementation complete, 2026-10-11.
Native, composed successor, installed and whole-product acceptance remain OPEN.
Parent: [finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md);
[completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).
This is working-tree construction evidence, not product approval.

## What changed at the existing owner

[Child lifecycle](../../../packages/dsh-gateway-backend-adapter/src/web-journal-child-lifecycle.mjs)
captures the existing shared
[child shutdown controller](../../../packages/codex-app-server-wrapper/src/managed-companion-lifecycle.mjs)
immediately at the actual fork in the
[existing journal Worker](../../../packages/dsh-gateway-backend-adapter/src/web-gateway-journal-worker.mjs).
No new launcher, journal writer, PID lookup, reparenting or automatic repair.

Graceful journal close sends its existing IPC close method. A successful close
response records checkpoint completion, but does not resolve shutdown without a
captured child exit event. Missing/failed response, failed exit, failed spawn and
unconfirmed exit are separate closed facts. TERM and KILL escalate only through
the captured child handle; an error after spawn is not an exit witness. The
graceful deadline is the existing timeout_ms (default30000, maximum120000);
TERM and KILL waits are3000 each. These are shutdown-attempt deadlines, not
whole-product resource acceptance.

The main Host-side facade waits for validated child cleanup facts before
terminating the Worker. Worker termination's returned promise is not itself an
exit witness: the facade observes its exit event, bounded by3000ms.
Startup failure preserves its primary error with separate cleanup error/facts.
A throwing fatal observer cannot prevent cleanup. Aborts work before readiness
and after failure, reject pending preparation/semantic work, and notify blocked
journal callers with failure rather than fake successful settlement.

Missing Worker cleanup observation is bounded by timeout_ms+7000. It requests
abort and retains the live owner; it does not terminate that owner without child
exit evidence. Unconfirmed child cleanup retains ownership and denies admission.
Worker loss without prior child evidence is explicitly unconfirmed, never a
claim that no orphan exists. This does not prevent arbitrary Worker death or
supply an independent child witness after the spawning owner has died.

A later actual child exit is a separate witness. It permits remaining Worker
disposal while preserving the failed bounded attempt. Likewise a late validated
cleanup response after the observation deadline permits safe Worker disposal
without erasing that deadline failure. Repeated close calls retain the original
attempt's failure. Failed close-message delivery cannot become successful close
merely because failure changed the facade's state.

Private delivery exceptions are converted to fixed reasons. Failed synchronous
delivery closes its local MessagePorts; failed asynchronous delivery clears its
timer and pending entry, requests abort and retains cleanup ownership.
Content-free inspectLifecycle exposes original cleanup, independent late exit,
deadline and actual Worker-exit facts. It grants no effect authority and is not
yet a qualified native/UI join.

Cleanup publishes its memoized promise before any synchronous send callback can
re-enter failure/abort handling. This prevents duplicate cleanup attempts or
notifications. A pre-existing abort also prevents a newly scheduled graceful
close delivery; it does not manufacture checkpoint completion.

## Current verification

361 distinct selected current offline passes, no final failures/skips/cancels:

| Surface | Passes | Evidence ceiling |
| --- | ---: | --- |
| New journal lifecycle/source-owning fixtures | 40 | Fake child/Worker/parent/descriptor objects only |
| Native Host adoption | 23 | Owning function with fake native imports/FS/process |
| Prospective native contract | 27 | Pinned native source as data, fake callbacks |
| Retained default-native defect audit | 7 | Default defects remain characterized |
| Whole finishing baseline | 44 | Whole35/11/12/sevenUI invariants, not acceptance |
| Managed history profile | 11 | Explicit VM-enabled offline fixtures |
| Provider lifetime | 7 | Local fake-provider/IPC fixtures, no real providers |
| All Companion headless UI tests | 175 | Seven-area renderer/source behavior, not GUI UX |
| CLI delivery/continuation | 26 | Actual offline CLI processes |
| Retained pre-notified journal response | 1 | MessageChannel/Atomics ordering, no fork/Worker launch |

Final lifecycle/baseline regression159/159 in23393.665849ms with
`--experimental-vm-modules --test --test-concurrency=1`.
Final UI/CLI201/201 in21921.161619ms. Filtered retained response case1/1.
Intermediate26,31,37,152 and156-case runs are not added to the total.

[New tests](../../../packages/dsh-gateway-backend-adapter/test/web-journal-child-lifecycle.test.mjs)
evaluate the exact existing journal owning module in a VM. All imported fork,
Worker, parent and descriptor boundaries are fake; the original module bytes are
not rewritten or copied to a runtime. Helper unit tests use the actual shared
controller with fake child events/signals. Main-facade timer bounds and child
controller waits are shortened only by fixture stubs, not production changes.
No actual Worker, gateway backend, native DSH/Codex/GUI or real provider/model
was launched. The unfiltered real-process journal suite was not run.

Self-review found and fixed pending-work cancellation, close-failure masking,
late-witness ownership, send-failure cleanup and synchronous callback re-entry.
An intermediate syntax check
caught a missing branch brace; it was repaired before any tests could execute.
A too-large shell argument prevented a read-only audit process from starting;
the audit was rerun with source recomputation instead of embedding the whole
context response. The initial continuation binding was correctly rejected for
a stale retained handoff digest; its host/semantic binding was corrected to the
actual emitted source284 record. None is an engine bypass or passing evidence.

Three selected MJS syntax checks pass;132 prior selected rows and twelve
whole-plan source identities are unchanged. Only these five selected source/
test/report/ledger files change this turn. Existing unrelated dirty/private work
is retained; src/product.mjs, defaults and historical reviews are untouched.

## Context, scope and prospective graph

Task Session carries NS3 source criteria without shrinking the whole goal.
Context Builder uses deeper owning construction/failure/disposal selectors; its
excerpt budget expands to cover both branches and the shared controller, not
the32768-byte wire limit. No delegated runtime or reusable-sigil experiment lane.

Current local owner-lossless preflight independently restores all fourteen
selected mandatory items and the exact short goal reply at12895/32768bytes.
Running MCP's older literal reader also fits this current request at16812bytes.
It was not refreshed, activated or claimed to support the packed reader.
The prior source284 overflow result remains historical; neither it nor its
24-item count is substituted for this current fourteen-item envelope. Original
thirteen target refs/four constraints and complete35/11/12/sevenUI/fiveOPEN scope
remain unchanged.

Route `fac4b59314070ec0566bc6366af0fa068b71b88ed0fab0aa9332923a5e8e0915`;
local context `7540d1001c3e0f1dd920b27bd5ef99dd25a9b9b07ee36158d2c0f84d4e463096`;
MCP literal context `db39423d7aed8beffbe953bc69551b21753140a382cbebbb60a4f7d367b18a9a`;
effect `936f97fc589a4869e3a2618214fdf27c3de4bae83c9b64b22b04079d3a98ca30`.
MCP/local route/effect agree; effect gate CLI exit3 is non-authorizing. Actual
human shared-CLI plus six-owner source/offline approval remains controlling.

Read-only default private-patch checking retains twelve targets. Installed
native14798bytes/c088 and prospective uninstalled22296bytes/0342 remain exactly
as [source284](NATIVE-HOST-ADOPTION-2026-10-11.md); no native patch edit/application.
Old source-closure graph reviews are not repinned or promoted. This changed
journal module/helper now requires NS4's explicit fresh composed-source review.

No provider/model/native/GUI/backend launch, extraction/copy, dependency patch
application, build/installers/install, activation/default promotion/release/
publication/private repair/WSL restart/commit/push/consumed native approval reuse.

## Full DAG and Open Questions

The same B-D-C-P-F-E-U-R-O-S-Q-A/35 obligations/11 decisions/12 linked sources/
seven UI areas/five OPEN milestones/32768-byte limit remains. Owned controlled
Codex first, stock Desktop separately qualified, Observe inactive, supplied
evidence Evolution first, TUI retired and security last. Candidate020 stays
historical; alpha17 is a separately qualified successor, not alpha2 substitution.

Next NS4: independently derive/review the complete current changed static graph,
consumer and package boundaries, keeping prospective native bytes separate from
installed bytes. Run bounded full composed offline regressions. Do not rewrite
old reviews to hide drift, apply the native patch, extract/copy native runtime,
build or claim installed qualification under source-only authority.

Roadmap/ledger retain actual native/installed Linux/Windows journeys, abrupt
Worker-loss/unknown-child reconciliation, non-cooperative resources/OS
descendants, durability after forced stop, real semantic quality/feedback,
Evolution/UI/native accessibility, resources, recovery/retention/backup/rollback,
final security/release and separately approved delivery/activation. Writer locks
and unknown work are retained; these changes authorize no operational repair.
NS3 source completion closes none of the five whole-product milestones.

## Selected source identities

| DSH relative source | Bytes | SHA-256 |
| --- | ---: | --- |
| `src/web-journal-child-lifecycle.mjs` | 5493 | `2c830554034fe6480ad758259d8cf0e04963a7a8c2d44e5c8f442dad0b6856f9` |
| `src/web-gateway-journal-worker.mjs` | 22789 | `0059be79dc74ae0bbf957e636f25a8f427f946018ba7ef7691b2c6edfdbc9e4f` |
| `test/web-journal-child-lifecycle.test.mjs` | 25618 | `cd00c784287045da50a0596df59f896c0d5d788a916e18131115550cf0f21922` |

## Actual continuation

Final read-only audit passes132 retained hashes/three current source identities/
three syntax checks/seven report links/exact emitted handoff/exact original
continuation scope/twelve whole-plan sources/scoped whitespace. Selection keeps
35 obligations/11 decisions/12 sources. All own test/CLI handles are terminal.
No native/installed/product milestone is qualified.

Local/MCP result `642e2842b5a1da7e36ace708441d73a956f5b800f93f006a332ce4d6df5b0329` agrees.
Handoff `90cfc1ca28903e674014624b87595db58666f130aff4bb9149762f3f4ef13664` retains original human source approval,
exact thirteen refs/four constraints and complete objective. CLI gate exit3
is non-authorizing. The following is the actual emitted handoff:

```json
{
  "authority_effect": "none",
  "decision_profile_digest": "7f4cc3ae6540383434a37182112cd3077cb9faf9d3483a6f511e66938325b7d3",
  "handoff_digest": "90cfc1ca28903e674014624b87595db58666f130aff4bb9149762f3f4ef13664",
  "issued_request_id": "are-finishing-20261011-285-journal-child-lifecycle",
  "next_action": {
    "action_id": "continue-whole-are-after-journal-lifecycle285-final",
    "authorization_ref": "Actual human call_12fa755354264e0893d50ad00e4e23fa plus original six-owner approval; source/offline only, no protected runtime effects.",
    "description": "NS3 journal child lifecycle at existing fork/Worker/Host owner is source/offline complete: captured shared child controller, separate checkpoint/actual child exit/Worker exit facts, graceful IPC then bounded TERM/KILL, early abort and pending-work settlement, startup primary error plus cleanup facts, unconfirmed ownership retained, late actual child exit/late cleanup separately permit Worker disposal without rewriting failed attempt, close/send failure preserved with port/timer cleanup; memoized cleanup is published before synchronous send re-entry, single notification retained and pre-abort blocks new graceful delivery. Worker loss remains unknown child, no PID scan/new launcher/writer/automatic repair or fabricated OS death. Current361 distinct selected offline passes/three syntax/132prior rows/12plan identities preserved; local owner-lossless all14selected/exact short goal reply12895/32768, running older MCP literal alsofits16812 without refresh or packed qualification. Exact13refs/fourconstraints/whole B-D-C-P-F-E-U-R-O-S-Q-A35/11/12/sevenUI/fiveOPEN/32768 remain. Installed14798/c088 and prospective uninstalled22296/0342/native defaults unchanged. Next safe NS4 source step: derive and independently review complete current changed static graph, consumers including diagnostic/Adapters/Threads lifecycle projections and package boundaries; run full bounded composed offline regressions and explicitly account for prospective native bytes without applying dependencies or rewriting old reviews. Then separately authorized native/GUI/provider/installed/full-product journeys, finalsecurity/successor and separate activation. No native/backend/GUI/model/provider launch, extraction/copy, patch application/build/installers/install/activation/default promotion/release/publication/private repair/WSL restart/commit/push/consumed native approval reuse. Actual OSdescendants/noncooperative resources/abrupt Worker-loss reconciliation/durability/semanticquality/feedback/Evolution/wholeUI/accessibility/resources/recovery/retention/backup/rollback/security/release/activation remain open. Keep full roadmap, not only current lifecycle slice.",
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


