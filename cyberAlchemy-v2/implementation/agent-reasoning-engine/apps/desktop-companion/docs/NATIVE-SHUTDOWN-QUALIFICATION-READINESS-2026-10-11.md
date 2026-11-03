# Native shutdown ownership and whole-product qualification readiness — source282

Status: source/offline audit completed; repairs and native/installed acceptance
remain OPEN. This is run evidence, not a replacement finishing plan or approval.

## Outcome

The previous [source281 step](MANAGED-CHILD-CLEANUP-2026-10-11.md) made captured
Codex child cleanup bounded. It does not establish complete host teardown.
The exact pinned DSH shutdown controller requests immediate exit0 when its
disposer rejects or its five-second grace expires. During native startup the
controller's signal handlers exist before ARE receives the returned host handle.
After startup ARE removes those handlers, but normal ARE cleanup still invokes
the native shutdown controller before closing its gateway/provider owners.

Seven isolated characterization tests reproduce the controller's behavior and
an already-aborted headless launch gap using fake timers/exit/spawn callbacks.
They **preserve defects**, not certify safe shutdown. No native bundle was
imported/booted, no OS signal was sent, no installed source was patched.

## Scope and context pack

Task Session selects one readiness audit inside the full finishing objective;
Context Builder expands source selectors across both owners, worker/process
edges and pinned shutdown code, rather than treating source281 as OS proof.
The increased audit excerpt allowance does not increase delivered context.
Current owner-verified CLI restore retains all24 mandatory items and exact raw
goal input at27,595 physical bytes, under the unchanged32,768-byte limit.

Original13 source refs/four constraints are preserved. Only the new adapter
test, this report and completion ledger change. Production source, private patch
definitions, installed dependencies, selections/defaults and frozen reviews stay
unchanged. No provider/model calls, native/GUI launch, source extraction/copy,
build/install/activation/release/publication/private operational repair or
commit/push. No consumed native approval is reused. MCP/local route agree;
receipts are non-authorizing. No delegation, runtime adapter, experiment harness
or ontology enforcement is introduced.

## Concrete gaps and owning evidence

| Gap | Evidence and consequence | Required repair / claim ceiling |
| --- | --- | --- |
| N1 native disposal can force exit0 | Pinned `createProcessShutdown`: rejected disposer and elapsed grace call the supplied force-exit function with the requested0 code; normal host stop invokes it before gateway/provider cleanup | An explicit ARE-owned shutdown path must report unconfirmed/failed cleanup and permit remaining owners to finish; never infer successful cleanup from exit0 |
| N2 startup ownership window | `runProfile` installs signals before awaited boot and qualification; ARE captures the returned host only after the await, then removes newly added signal listeners | Capture a disposer/stop handle before awaited native construction; preserve late handles and failed-boot cleanup, without globally replacing process methods or unrelated listeners |
| N3 fatal-handler bypass | `installFailLoud` installs an unhandled-rejection handler with only native `disposeControlled`; its uninstaller is not retained by current `runProfile`. It calls exit1 after release/failure/grace | Owned fatal handling must join all ARE owners and retain/uninstall only its own listeners; exit1 identifies failure but does not prove gateway/provider quiescence |
| N4 Worker is not its forked gateway child | Journal Worker normal close waits for a successful reply and child exit; failure sends TERM. Host timeout/failure terminates the Worker without an independent captured child-exit witness or KILL escalation | Capture and bound the gateway-process lifecycle at the spawning owner; acknowledge journal settlement and process exit separately. Do not claim Worker termination proves no orphan |
| N5 other await barriers | Provider lifetime awaits service close and pending startup; wire guard awaits server close; native disposer may not cooperate | Inventory precise dependencies and failure behavior, preserve owned handles, and test bounded failure without detaching/unrefing live resources to fabricate completion |
| N6 separate headless cancellation | `createDshRunner.run` spawns before installing an abort listener and never checks an already-aborted signal; fake spawn confirms one launch/no stop | Repair the headless contract separately. It is not a reason to broaden first Host-local Web qualification; cancelled admission must not dispatch |

Selectors:

- [ARE DSH owning entry](../../../packages/dsh-gateway-backend-adapter/bin/are-dsh-web-host.mjs): `host = await runProfile`, listener ownership, `stop`, final resource order.
- [Durable private patch source](../../../packages/dsh-gateway-backend-adapter/scripts/apply-private-dsh-session-patch.mjs): exact profile-boot edits, dependency/lock checks, all-target preflight; node_modules is generated/disposable, not canonical editing authority.
- [Pinned parent](../../../packages/dsh-gateway-backend-adapter/config/dsh-host-owned-companion-observation279.parent.candidate.json): `dsh:lib/profile-boot-Dk-7KqJc.js`, SHA c08849032d75fcf233b1d1c50878e6924af8cde9032d33b8062b2ee94d6271c9,14,798bytes; `@deepseek-ai/dsh`0.1.5-rc.2.
- Installed native source was read only: profile-boot `createProcessShutdown`/`runProfile`, and nested dsh-app-boot `installFailLoud`. The twelve private patch targets pass read-only `--check`; nothing was applied.
- [Journal Worker](../../../packages/dsh-gateway-backend-adapter/src/web-gateway-journal-worker.mjs): private fork/failure and `close`/`worker.terminate` are separate process boundaries.
- [Codex owner](../../../packages/codex-app-server-wrapper/bin/are-managed-session.mjs): consumer-before-owner nested cleanup; [provider lifetime](../../../packages/codex-app-server-wrapper/src/managed-provider-lifetime.mjs) and [wire guard](../../../packages/codex-app-server-wrapper/src/model-wire-guard.mjs) retain awaited resource close.
- [Headless runner](../../../packages/dsh-gateway-backend-adapter/src/dsh-runner.mjs): pre-aborted admission and completion-on-close.
- [Characterization tests](../../../packages/dsh-gateway-backend-adapter/test/native-shutdown-ownership-audit.test.mjs): verify the exact parent/native digest before VM evaluation; fake callbacks only, no process object in VM.

N1/N6 have executable fixture evidence. N2/N3/N4/N5 are source-traced gaps,
not newly demonstrated native crash/orphan or operating-system failure outcomes.
Normal Worker close already requires a successful response and child exit;
the audit does not erase that existing contract. Graceful versus forced exit,
native context disposal and durable journal release remain distinct facts.

## Repair DAG and next source frontier

| Step | Depends on | Exact work | Proof before advancing |
| --- | --- | --- | --- |
| NS1 owned native lifecycle contract | N1/N2/N3 audit | Evolve the existing durable private patch definition with an explicit ARE-owner opt-in and early disposer/fatal-handler ownership; preserve standalone native defaults | Transform exact known bytes in memory; reject unknown pins; fake failed/late construction and repeated stop; no installation or global process monkey-patch |
| NS2 existing DSH owning entry | NS1 | Capture the owned handle before await, route signals/fatal intent through owner stop, retain original failure and attempt remaining cleanup even after native disposal failure | Stop during construction/qualification, disposal error/timeout and listener hygiene; no ready/admission after stop; no fabricated release or exit0 success |
| NS3 journal fork lifecycle | N4 audit; NS1 in parallel | Reuse captured-child shutdown semantics at its actual spawning owner and distinguish response/checkpoint from child exit | IPC failure/stall, TERM/KILL/unconfirmed exit and Worker loss; retained ownership and durable uncertainty remain visible |
| NS4 composed source regression | NS2 and NS3 | Synchronize fixed lifecycle diagnostics/read-only projections and review the exact changed source/package closure | Full affected Core/adapter/Companion/context/history/whole-plan regressions; unchanged historical pins/defaults; no false native acceptance |
| NQ1 disposable no-model native join | NS4 plus separate human authority | One explicitly pinned Linux candidate, private disposable state; startup, stop, failed startup, parent loss, reconnect and process ownership | Actual native identities, diagnostics and all owned process exits agree; no model/provider/GUI/install/activation unless separately authorized |
| NQ2 selected conversational/GUI/installed journeys | NQ1; profile-specific authority and choices | Exact ARE-owned Codex/DSH answer, continuity/learning/Evolution and seven UI journeys, then Linux/Windows installs/recovery/resources | Joined receipts for actual sources/artifacts/OS; source fixtures and Node doubles never substitute |
| NQ3 final security/successor | Full prior milestone evidence | Existing security-last review, complete stable-closure suites, immutable new successor and documentation | All advertised claims supported; 020 remains historical; product approval separate from release/activation |

NS1 can proceed under the existing source/offline scope because the durable
patch definition is adapter-owned. Applying it to dependencies, compiling or
materializing a distribution, or native execution is not authorized by that
scope. If no safe owned hook can preserve native graph/boot semantics, record
that exact construction blocker instead of wrapping an unconfirmed process exit.
N6 may be repaired independently in its existing profile without becoming a
new first-release requirement. This DAG refines lifecycle work, not the parent.

## Complete finishing scope retained

The [roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md)
and [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md)
retain B-D-C-P-F-E-U-R-O-S-Q-A/35 obligations/11 decisions/12 linked plan sources/
seven UI areas/five OPEN milestones. The read-only baseline44/44 confirms
selection/invariant shape, **not** completion. Selected release: owned controlled
Codex first, stock Desktop separately qualified; Observe inactive; supplied-
evidence Evolution first; TUI retired; security hardening/qualification last.

| Parent obligations | Still-required evidence / disposition |
| --- | --- |
| P0/P2 (B) | One current joined source/artifact/OS/client identity and capability matrix; present candidates are unqualified |
| P1/P1g/D0a/D0b/D1/D2 (D) | Actual Host-local Web entry/answer/writer and queue/edit/cancel/crash/recovery receipts; native lifecycle repairs above precede truthful joined qualification |
| P1e/C1/C2 (C) | Exact explicitly selected ARE-owned client/version first answer, writer, interrupt and restart; alpha17 successor is a separately named candidate, not automatic replacement of old alpha2 records |
| C0/C0a (C) | Stock New Chat and task-API ingress remain explicitly distinct/separate under the recorded owned-first choice; neither controls this chat by implication |
| P3 (P) | Full parent/requirements/checkpoint and edited context across restart; 32,768 cap retained; real native joins still unqualified |
| F1 (F) | Attributable actual answered episode/correction/review/retraction; semantic-provider quality is not proved by supplied assessments |
| UI-Overview/UI-Adapters/UI-Threads/UI-Decisions/UI-Evolution/UI-Evidence/UI-Appearance (U) | All seven normal/empty/stale/unconfigured/unavailable/incompatible/native/accessibility/orb/skin journeys; explicit Reasoning State is not hidden chain-of-thought |
| R1/O1 (R/O) | Separate current Linux/Windows empty/active/interrupted/restart/unavailable, install/backup/restore/rollback/uninstall and no-orphan/resource receipts |
| A1/A2/E0/E1/H1/W1 (later D/S/Q/A profiles) | ACP, tool/effect-enabled mediation, existing-chat handover and website retain separately selected later acceptance; no first read-only delivery claims or revived TUI |
| FINISH-M1/M2/M3/M4/M5 | All five composite milestones stay OPEN: controlled clients; continuity/learning/Evolution; seven-feature Observatory; dependable installed product; final security/successor |

Evolution E still needs actual validated supplied-evidence settlement and
projections, not research/upgrade activation or queued intent. Numeric total-
product CPU/memory/startup/freshness/storage budgets and retention/rollback/OS
versions remain owner choices before O acceptance; none are invented here.
Historical Codex/UI/native receipts do not prove this unchanged-but-uninstalled
joined source state. Do not rerun/duplicate an old approval or promote a default
to make a stale package pass. Current retained client-choice references name
the old alpha2 candidate; the explicitly recorded alpha17 successor needs its
own exact selection/identity at qualification, not a silent record rewrite.

## Verification and claim ceiling

- New characterization7/7 and current baseline44/44:51 distinct current checks.
  Source281's607 passes are historical for this report, not added to the count.
- New MJS syntax PASS. Exact native pin verified before fake evaluation;
  read-only private patch checker verifies all12targets/lock/version with no writes.
- 125 prior selected rows unchanged: source281's118 plus its seven owning/test
  hashes. Runtime edits/default adoption/pin replacement: zero. Reviewed281
  remains unqualified; no new graph is needed for a test/report-only audit.
- Local/MCP route6171dac36992cc390c0a73d74ab4bdf3de6c78c9f3618621f29e8510421dd726;
  explicit local packed context2df99a88ee41294a7680880d3963e7890d99a13650f35b756a101991c55cf769;
  effect1e1e5667f901fa53d11b5dca58e4065e8e14c18195550a4a128fc7bd67cf1e7f.
  These do not authorize effects. Original human approval is controlling.

The optional Acorn lookup found no installed parser; no dependency was installed.
Characterization instead selects the uniquely marked exact digest-verified pure
shutdown region and evaluates it using Node VM/fake callbacks. Incorrect guessed
source paths were corrected through bounded discovery; they are not evidence
of missing runtime implementations. No failed test/assertion was hidden.

## Verified continuation and final source audit

MCP/local continuation agrees: result `727672b6e071cb3aab7e87c39d20744ce3a012c3edd1e1ecdde335a6d1296341`;
actual handoff `159335d127b0fb290a69ff99e7e1da5a032f564d99d7e8e580d76171907506d8`.
Local CLI exit3 is the documented non-authorizing gate. Finite readiness audit
is complete; repairs and whole-product goal remain active. Three selected files
fit the unchanged13 approved refs;125 prior hashes and all12 linked plan source
digests remain exact. Twelve report links resolve, new MJS syntax passes, and
scoped Git whitespace is clean. New test SHA-256:
`0f354c5c71336d9e20886c3eecf82b5f76a5037e5fb8758f36dcae812b2db0a1`.

Actual emitted handoff, not a synthesized approval or new native execution grant:

```json
{
  "authority_effect": "none",
  "decision_profile_digest": "7f4cc3ae6540383434a37182112cd3077cb9faf9d3483a6f511e66938325b7d3",
  "handoff_digest": "159335d127b0fb290a69ff99e7e1da5a032f564d99d7e8e580d76171907506d8",
  "issued_request_id": "are-finishing-20261011-282-native-shutdown-readiness",
  "next_action": {
    "action_id": "continue-whole-are-after-native-readiness282",
    "authorization_ref": "Actual human call_12fa755354264e0893d50ad00e4e23fa plus original six-owner approval; source/offline only, no protected runtime effects.",
    "description": "Readiness audit reproduced exact pinned DSH forced-exit0 on disposal error/grace expiry and separate already-aborted headless launch with7fake-callback characterizations; current baseline44/44,125priorselectedhashrows unchanged,12linkedplan source identities retained and12private patch targets read-only checked. These characterize OPEN defects, not native qualification. Production/pins/defaults unchanged, no source extraction or actual native/provider/model/GUI/build/install/activation. Next source frontier NS1: evolve existing adapter-owned durable private patch definition and in-memory offline lifecycle contract tests for early disposer/fatal-handler ownership and no native forced exit inside ARE-managed profile; preserve standalone default behavior, exactpin refusal and graph semantics. Then NS2existingowner/NS3journal-fork lifecycle -> NS4composed source regression -> separately authorized native/GUI/provider/installed acceptance -> finalsecurity/successor. No patch application to dependencies or protected execution is authorized by this handoff. Exact13refs/fourconstraints and whole B-D-C-P-F-E-U-R-O-S-Q-A35/11/12/sevenUI/fiveOPEN/32768 preserved; actualsemanticquality, OS/descendants/resources/recovery/retention/accessibility/securitylast/separateactivation remain open.",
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

The ledger/roadmap own the full product choices and milestones. Specifically:
what earliest owned hook preserves failed-boot disposal and native graph stop
semantics; how does fatal ownership join gateway/provider cleanup; what witness
survives Worker loss without pretending its child died; what bounds are safe
for non-cooperative resources? These require source repair and actual selected
native evidence, not additional passing defect-characterization counters.
OS/descendants, semantic quality, sustained resources, retention/recovery,
accessibility, installed packaging, security-last and release remain unqualified.
