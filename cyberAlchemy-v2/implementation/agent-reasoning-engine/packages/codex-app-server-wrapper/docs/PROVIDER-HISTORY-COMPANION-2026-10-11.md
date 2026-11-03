# Manual provider history in Companion — source unit 265

Status: source/offline construction; native compilation, GUI and installed
acceptance remain unproved. Full finishing goal remains active.

## Parent and bounded task

Parent: [whole finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md).
[Completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md)
retains B-D-C-P-F-E-U-R-O-S-Q-A, 35 obligations, 11 decisions, 12 frozen plan
sources, all seven UI features, five OPEN milestones and the 32,768-byte cap.
This is a ready U/F/R dependency, not a smaller replacement finishing plan.

Actual human six-owner source/offline approval:
call_20a89665194b4aafabf7bd8a2a859c2a. Nine exact files: collector and test,
Companion main.rs/app.js/dashboard.html/app.css and new UI test, this report,
completion ledger. No provider/model APIs, native Codex/DSH or GUI launches,
native/Cargo builds, installers/install, activation, release/default promotion,
publication, live private-state repair or WSL restart. No delegation.

## Gap and implementation

[History runtime264](PROVIDER-HISTORY-RUNTIME-2026-10-11.md) verifies retained
files but previously had no fresh-dashboard caller. The new
[collector](../bin/are-provider-history.mjs) is a one-shot owning-runtime read:
--config <absolute-private-file> --config-sha256 <exact-file-hash>.
It never connects to the provider socket, imports selected provider code,
starts a service, creates state or performs reconciliation.

[Native bridge](../../../apps/desktop-companion/src-tauri/src/main.rs),
get_provider_history_snapshot, accepts no renderer source/path/credential
arguments. Backend configuration supplies ARE_COMPANION_PROVIDER_HISTORY_CONFIG
and ARE_COMPANION_PROVIDER_HISTORY_CONFIG_SHA256. Existing backend_paths selects
Node and resolves the collector within the ARE package, not an ambient checkout
or executable search. No installation configuration was created or changed.

The collector consumes closed are.provider-history-source/v1 JSON:
schema_version, backend_agent, selection_path, selection_sha256, allowed_clients,
state_dir, binding_digest, token_file, token_sha256, qualification, authority_effect.
All paths must resolve to the selected private files/root. Configuration is
limited to 32,768 bytes; credential file is exactly 64 lowercase hexadecimal
bytes, separately byte-pinned. The private allowed_clients array has 1..128
unique consumer_id/lane pairs, with interaction-bound or plan-bound lanes.
The config and credential remain open read-only during inspection, then their
private ownership, inode, timestamps, parent identity and bytes/pins are checked
before reporting success. Source selection and journal/output witnesses are
verified by the existing owning-runtime API, not a duplicate history parser.

The private config is explicit caller/operator-owned data, not authenticated
host identity, a semantic interpreter, a provider credential authorization
grant, or proof of actual gateway policy admission. Existing history inspection
checks token format, not authentication against a live provider. Operators must
obtain exact selection, allowlist, state and binding values from the selected
owner; no plausible defaults or fabricated operational config are supplied.

Collector output is closed are.provider-history-read/v1:
schema_version, configuration_digest, observation. Observation is the existing
16-field count-only are.provider-history-observation/v1. Configuration digest
identifies the explicit read source; provider source digest binds selection and
durable binding; snapshot digest identifies the verified capture. These are
integrity/correlation bindings, not signatures, authenticated history or replay
prevention. No private paths, credentials, prompts, requests or return content
reach the result. Errors emit only fixed codes, never arbitrary exception text.

Native source uses closed typed deserialization, requires explicit nullable
fields, binds configuration_digest to the backend pin, verifies hash/count/
basis/permission relations and rejects observations older than five seconds at
adoption. Existing four-second process deadline/16-KiB stdout bound apply; a
process-wide atomic guard admits only one concurrent history read. This source
is not compiled transport or confirmed process-termination evidence.

## Minimal read-only journey

Adapters has a collapsed Verified provider history disclosure, independent of
live status and the separate last-seen dashboard-memory disclosure. Its only
action is Read verified history. Opening the panel or normal Refresh does not
invoke it; no new polling or timer is installed. Existing six-second UI deadline
and one-unresolved-invoke guard apply, including after timeout. Late results are
not adopted and repeated clicks cannot multiply an unresolved native request.

At explicit read start, previous verified counts are withdrawn and the button
is disabled. Success shows backend, read time, exact configuration/provider/
snapshot digests and four bounded counts. It remains labelled a historical
reading, not live service status. Digest text wraps on narrow layouts.

Unconfigured, invalid, incompatible or unavailable reads show no counts, never
fabricated zero or raw error text. Verified empty scope may explicitly show
zero. Unsupported observation uses null counts; it cannot replace missing
evidence with zero. The collector presently refuses non-Linux platforms before
reading private files; Windows ACL/retention support remains unqualified.
The generic unavailable presentation makes no Windows-support claim.

History covers the configured active journal and linked returns, not all
archives/epochs. Unfinished rows may still have active owners. A verified reading
does not prove owner death, current work, answer delivery, external effects,
power-loss durability or permission to retry/repair/adopt an outcome.
All three permissions remain false; qualification unqualified/authority none.
No operational controls or private configuration form were added.

## Context, choices and validation

ArcanumOrchestrate -> TaskSession/ContextBuilder, native local source/offline.
Selected whole-roadmap/current-ledger selectors preserve the full DAG; runtime264,
issued selection/private file contracts, native backend/deadline owner and
existing UI/history tests cover source identity, cost, privacy, status semantics
and validation. No runtime delegation/global telemetry or reusable-sigil
qualification. Non-blocking choice: explicit one-shot read instead of adding
expensive full-witness verification to background refresh.

[Collector tests](../test/provider-history-collector.test.mjs) exercise completed
local callback returns on both backends, fresh independent processes, four actual
Node-owner SIGKILL windows with/without retained output, private empty roots,
missing roots, valid foreign journal binding, configuration/source/credential
pin drift, wrong allowlists/backend/authority/keys, nonprivate files/parents,
symlinks, hardlinks, over-budget and non-UTF8 credentials, closed CLI failures,
unchanged evidence trees and actual collector-to-real-renderer joins.
These are private disposable Node actors, not real native/model/provider calls.

[UI tests](../../../apps/desktop-companion/ui/verified-provider-history.test.mjs)
exercise manual-only reads, zeros/unsupported/unconfigured, count withdrawal,
pending/timeout/late results, stale/future timestamps, authority/private extras,
accessor/symbol refusal and typed bridge source/closed disclosure/wrapping.
Node VM/source assertions do not prove native compilation, visible pixels,
screen-reader interaction or installed transport.

Initial focused UI fixtures counted existing get_preferences as a history read;
fixture isolation was corrected. Existing last-seen tests exposed overly broad
HTML/source windows when the new disclosure/functions sat between their owners;
the new code was separated without weakening those prior assertions.
Preliminary failures and overlapping reruns are not counted as final evidence.

Final terminal-zero suites on stable runtime source: UI170 passes/170 cases
(4821.202781ms); history/API+collector27 passes/27 cases (6029.711239ms);
whole-feature/context/continuation52 passes/52 cases (12420.162996ms);
reviewed graph+finishing baseline71 passes/73 cases, two explicit native skips
(57111.235902ms). Total320 distinct passes/322 cases/zero failures.
The new suites comprise12 collector and9 UI tests; preliminary reruns excluded.
No browser, native backend, GUI or compiler was invoked.

Whole-feature correction/side-question/resume, fresh fsync restart and Observe
feedback to five supplied-evidence Evolution candidates remain covered by the
actual packed whole35 fixtures. All parent obligations/11 decisions/12 sources
and unchanged32,768-byte charge remain intact; no applied lessons/model/research.
The separate nativeRPC framing limit is not a new context budget.

Scoped audit PASS:9files/four JS syntax checks/seven report links/74 immutable
DSH configuration hashes unchanged/zero owned fixture roots/scoped git diff check.
Current baseline PASS40source identities/35obligations/11decisions/fiveOPEN/
product_qualified=false. Reviewed264 graph still439pins/265modules/833local
imports/3,914,362sourcebytes/523packages/25,509files/224,470,900bytes/
14native hashes; outputwrites0/implicitdownloadfalse/unqualified/
callbackoriginunproved/servinggraphlocknotestablished. Native hashes are not
execution. No graph/index/default/profile/version/release-selection changes.

Final source/test SHA-256 identities:

- are-provider-history.mjs: bca26572642429faf105a91412df703dbf75f161736e878c2d4f1e1fdebe86d6
- provider-history-collector.test.mjs: ab10284bc6b088aed881bb20d9fe0e65c5fb207649ba5e1549c325edbf513161
- main.rs: ae5875ef848bbef0aa57df585e90e9a27310cd5cef1b1cd107b938190a5efa87
- app.js: aeffd29934ea79342286e595bee721d33cefaface86e1907db349df7a4496837
- dashboard.html: 717d8c35736212f397e3dc8c37a7fb0e3fbe82221a85d38e67de6491fc0177cc
- verified-provider-history.test.mjs: 2e1f5d790b446796c947f49b22379c3731e5bd66bcfb18e238a1402f7f9729c4
- app.css: b4dbb1cce9c3ada95796c20987361fac25e1149b83ad09a91f3d5a51552c74b3

Route9250ae14e7b31a6b7afaae25e4798a1da737b3465f798d530e5de3a4639c3f7e;
contextb8aee8ebfa4d3c74d83f82ae7babd692be69014ffb080f0f896f50b15d4524af;
nine-file effecta491b6e61b8bc6be831aa8da6b8afe3e05486ca93e29f1041e14eaea851f39ac.
Non-executing receipts grant no effects; actual human source/offline approval
remains controlling. Original approved task retained explicit implementation
posture, as already recorded by context-owner source247; raw approval unchanged.

## Finite completion and exact portable handoff

Completed source265, not the whole product. Continue returned ok=true/kind=gate;
result 29c0402d867e718414a3229363e1b434503e6d3ef79b6611f6bd762ac06046eb;
handoff 266c3923dd84a68a50e3e7227919144a06d30dd1ea5b8e49f7a62005a9a060ca. The gate is non-executing and grants
no effects. Existing six-owner human source/offline scope is unchanged.
The local CLI independently returned the same route receipt as MCP.

The following is the exact returned data-only CLI handoff, retained as task-run
evidence so a later caller can restore it without inventing history. This is not
a durable repository SESSION, authentication, approval or activation record.
Host active/consumed state still belongs to the caller.

```json
{
  "authority_effect": "none",
  "decision_profile_digest": "7f4cc3ae6540383434a37182112cd3077cb9faf9d3483a6f511e66938325b7d3",
  "handoff_digest": "266c3923dd84a68a50e3e7227919144a06d30dd1ea5b8e49f7a62005a9a060ca",
  "issued_request_id": "are-finishing-20261011-265-approved-source",
  "next_action": {
    "action_id": "continue-whole-are-after-manual-history265",
    "authorization_ref": "Actual user call_20a89665194b4aafabf7bd8a2a859c2a six-owner source/offline scope; latest user continues whole finishing plan.",
    "description": "Source265 implements explicit private pinned history collector, native typed backend-only/no renderer-path source bridge with atomic one-read bound, manual read-only Adapters disclosure separate from live/memory states, count withdrawal/no automatic polling/no operational controls. Final320passes322cases2explicitnative skips0failures: UI170/history27/wholecomposition52/graph+baseline71; real disposable Node callbacks/fresh readers/SIGKILL and collector-to-real-renderer joins, no actual native/model calls. Source audit9files4JS7links74immutableDSHconfig hashes unchanged/fixtures0/baselinePASS40identities35obligations11decisionsfiveOPENproductfalse. Preserve full B-D-C-P-F-E-U-R-O-S-Q-A35/11/12/sevenUI32768/fiveOPEN/ownedcontrolledCodexfirst/stockDesktopseparate/Observeinactive/suppliedevidenceEvolution/TUIretired/securitylast; no graph/index/default/version or020 changes. Next source construction: owner-issued explicit private history config/provisioning and packaged collector identity, while compiled native/source-loss/restart/reconnect/Windows/resources require separate acceptance. Continue full interpreter/dependencies/native ingress/writer/answers/history/tools/P/F/E/allsevenUI/accessibility/current LinuxWindows artifacts/lifecycle/resources/operations/security/successor/separateactivation. Whole goal active; no milestone closes. Only exact six-owner source/offline scope; no native/GUI/compiler/model/provider/installation/activation/release/publication/private operational repair/WSL restart or consumed approval reuse.",
    "objective_id": "are-finishing-whole-product",
    "scope": {
      "constraints": [
        "Actual user call_20a89665194b4aafabf7bd8a2a859c2a permits these six owners source/offline only; no provider/model calls, native/GUI launches, builds/installers, installation, activation, release or default promotion.",
        "Preserve whole B-D-C-P-F-E-U-R-O-S-Q-A/35/11/12/seven UI/five OPEN milestones and 32768-byte cap; owned controlled Codex first, stock Desktop separate, Observe inactive, supplied evidence Evolution, TUI retired, security last.",
        "No commit/push, private operational repair, WSL restart or consumed native approval reuse."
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
        "development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md"
      ]
    }
  },
  "schema_version": "are.cli-continuation-handoff/v1",
  "session_id": "are-context-packing-20261010",
  "source_receipt": {
    "authority_effect": "none",
    "decision_profile_digest": "7f4cc3ae6540383434a37182112cd3077cb9faf9d3483a6f511e66938325b7d3",
    "receipt_digest": "9250ae14e7b31a6b7afaae25e4798a1da737b3465f798d530e5de3a4639c3f7e",
    "request_digest": "ce0f1dbd3768be2f77e03e44bbdeeb79af1d7c88100a96671cf592659dddbaa5",
    "request_id": "are-finishing-20261011-265-approved-source",
    "route_decision_digest": "7ddc4585a49ead443363b6a87bc84d4dcce7fe7ac7777f6a1a3de376dd9d13dc",
    "schema_version": "are.cli-route-receipt/v1",
    "session_id": "are-context-packing-20261010"
  },
  "source_request": {
    "constraints": [
      "Actual user call_20a89665194b4aafabf7bd8a2a859c2a permits these six owners source/offline only; no provider/model calls, native/GUI launches, builds/installers, installation, activation, release or default promotion.",
      "Preserve whole B-D-C-P-F-E-U-R-O-S-Q-A/35/11/12/seven UI/five OPEN milestones and 32768-byte cap; owned controlled Codex first, stock Desktop separate, Observe inactive, supplied evidence Evolution, TUI retired, security last.",
      "No commit/push, private operational repair, WSL restart or consumed native approval reuse."
    ],
    "evidence_refs": [
      "implementation/agent-reasoning-engine/packages/codex-app-server-wrapper/docs/PROVIDER-HISTORY-RUNTIME-2026-10-11.md",
      "implementation/agent-reasoning-engine/packages/codex-app-server-wrapper/docs/CONTEXT-OWNER-PACKING-2026-10-10.md"
    ],
    "field_postures": {
      "constraints": "inferred",
      "evidence_refs": "inferred",
      "objective_kind": "explicit",
      "raw_request": "explicit",
      "request_id": "inferred",
      "requested_effects": "explicit",
      "target_refs": "inferred"
    },
    "objective_kind": "implement",
    "raw_request": "<send_user_message_question_reply>\n[{\"questionItemId\":\"[\\\"request_user_input_async\\\",\\\"call_20a89665194b4aafabf7bd8a2a859c2a\\\",0]\",\"question\":\"May I add context-basis-runtime to the existing five-target source scope so I can implement owner-verified lossless context packing and connect the wrapper, receipts and consumers? This permits source changes and offline tests only, keeps the 32,768-byte limit and complete plan, and does not permit model/provider calls, native/GUI launches, builds/installers, installation, activation, release or default promotion.\",\"answer\":\"Approve context-owner source scope (recommended)\"}]\n</send_user_message_question_reply>",
    "requested_effects": [
      "implementation"
    ],
    "target_refs": [
      "implementation/agent-reasoning-engine/packages/codex-app-server-wrapper",
      "implementation/agent-reasoning-engine/apps/desktop-companion",
      "implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter",
      "implementation/agent-reasoning-engine/packages/semantic-input-runtime",
      "implementation/agent-reasoning-engine/packages/context-basis-runtime",
      "development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md"
    ]
  }
}
```

## Open Questions and retained next work

Next: owner-emitted private configuration/provisioning and explicit packaged
collector identity, compiled native bridge and fresh-dashboard restart/source-
loss/reconnect acceptance, Windows private-file support, and measured read
frequency/process lifetime/resource costs. These require their applicable
separate scope; this source work does not activate the installation.

Continue the full remaining DAG: real interpreter/dependency qualification;
native DSH/Codex ingress/writer/visible-answer/history/tools and P/F/E journeys;
remaining partial/corrupt/uncommitted/legacy recovery and external-outcome
boundaries; all seven native UI/accessibility journeys; current Linux/Windows
artifacts/lifecycle/resource/operations; security last; frozen successor; separate
opt-in activation. Owned controlled Codex first, stock Desktop separately
qualified, Observe inactive, supplied-evidence Evolution, TUI retired.
No milestone, installed acceptance or full-product qualification closes.
