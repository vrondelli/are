# Successor managed model-wire launch binding

Status: snapshot220 source construction and offline validation, 2026-10-10.
Authority effect: none. Native/installed qualification remains open. No native
Codex/DSH process, model/provider request, GUI, installer, live activation or
default promotion was performed in this unit. Snapshot218's one native approval
was consumed there and is not reused.

## Contract review and implementation

The [previous source unit](MANAGED-PORTABLE-SUCCESSOR-2026-10-10.md) identified a
real mismatch: the successor executable guard rejected all prefix arguments,
while the managed model-wire launcher needed two provider configuration overrides.
The selected resolution adds a closed **structured binding**, not arbitrary
prefix support, a second model writer or a private config-file rewrite.

Official documentation confirms invocation-scoped `-c` configuration overrides
and environment-backed provider headers:
[CLI reference](https://learn.chatgpt.com/docs/cli/reference),
[configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference).
This supports the source technique; current documentation is not version-specific
native evidence for alpha.17.2. That acceptance remains separate.

[The pure binding module](../src/managed-model-wire-binding.mjs) accepts only a
bounded provider identifier and canonical `http://127.0.0.1:<1..65535>/v1` URL.
It fixes the header to `X-ARE-Guard-Token` and environment-variable name to
`ARE_MODEL_WIRE_CLIENT_TOKEN`. The exact generated arguments are:

```text
-c model_providers.<id>.base_url="http://127.0.0.1:<port>/v1"
-c model_providers.<id>.env_http_headers={"X-ARE-Guard-Token"="ARE_MODEL_WIRE_CLIENT_TOKEN"}
```

The binding has a closed schema, integrity digest and `authority_effect: none`.
It carries no token bytes and grants no authority. Altered fields, header names,
variable names, ports, providers, missing/reordered/extra flags, remote URLs,
alternate loopback spelling, credentials, query/fragment/path variants and extra
App Server arguments are refused. A caller-created digest is not authenticated
history or proof that a guard is listening.

The production managed launcher constructs the binding from the actual guard URL,
uses its exact argument generator and passes the same expectation to restricted
preflight, gateway CLI and startup readiness. Bundle preflight retains the explicit
successor version; the former blanket prefix-conflict refusal is replaced by the
strict binding path. Live profiles keep their existing version-preflight behavior;
portable selected successor is the version-bound construction path here.

Gateway CLI admission additionally requires bound parent IPC, a real parent
channel, guard expectation, restricted MCP/home metadata, a scoped token and
exact nonduplicated binding flags/arguments. The gateway constructor also refuses
binding-bearing backend configuration without guard expectation and restricted
configuration. Existing effective provider/config checks, configuration digest
rechecks, guard-heartbeat model-entry protection and restricted tool-catalog
checks remain. Their full operational behavior is not qualified by these tests.

The executable verifier still reads the **fixed measured successor SHA256** before
launch; a structured binding cannot substitute the executable, wrap it in a shim
or select a remote backend. The same binding is passed to catalog verification,
gateway construction and the backend configuration used for each session spawn.
Restricted native preflight now verifies successor bytes before its own spawn and
uses the existing `app-server --listen stdio://` transport for the explicit
successor. Its former `--stdio` legacy path is retained for other profiles.
This preflight change was validated negatively without launching native Codex.

Binding-bearing arguments are validated even for a non-successor version; the
legacy path with no binding remains unchanged. The fixed successor SHA applies
only to the explicitly selected successor. There is no automatic repinning,
authentication claim or default version upgrade.

Gateway readiness returns the launch-binding digest. The managed parent compares
it to its own binding before starting the owned client or Companion and carries
the digest into managed readiness. A mismatch stops startup. The variable name,
not the token value, is included in the binding. Filesystem replacement between
verification and execution is still not atomically locked.

## DSH exact source successor

The [retained 217 parent](../../dsh-gateway-backend-adapter/config/dsh-host-owned-codex-alpha17-217.parent.candidate.json)
is the exact derived prior398-pin material, not a refresh of current source.
Its SHA256 is
`fe837f9273371127978ed87cb187fc3b6de28e10097b7e4dfb69a7000a13476f`.
Its material digest remains
`b4b323cb01933f417d8ae1c6be8449ea898537082deca55169d6320bc321851d`.

The [220 review](../../dsh-gateway-backend-adapter/config/dsh-host-owned-successor-review-2026-10-10-model-wire220.candidate.json)
replaces exactly three literal source pins: executable verifier, restricted
preflight and gateway. It adds only the pure binding module. Catalog verifier
and launcher CLIs are outside this literal DSH source-pin closure, so they are
not fabricated as replacements. Other source pins and all package rows are kept.
The previous review/default selection is untouched; it is historical and no
longer a witness for these newly modified shared source bytes.

Review SHA256:
`ba5626afb23e0bcc792499f43607024af11358bd9b40f3ae4d5a4614e84de921`.
New material digest:
`bdd88ecdb82fd31085e618aef742d50995d8555762c203f3f2f2acdcfa1d6574`.
Actual graph verification:399 source pins,225 modules,665 local imports,
3,442,335 literal-source bytes and523 existing packages/25,509 files/
224,470,900 package bytes/14 native dependency files. Output writes zero.
Callback origin remains unproved; serving graph lock not established; qualification
unqualified. This is a new explicitly selected construction graph, not a new
frozen release or active DSH Host.

## Tests and evidence ceiling

[New binding tests](../test/managed-model-wire-binding.test.mjs) cover closed data,
exact argv, injection/refusal matrix, fixed binary failure before backend/catalog/
restricted preflight effects, required gateway guard/restricted binding, repeated
production spawn recorder invocation and real CLI admission/refusal.

The production spawn recorder hashes the actual measured executable but **never
calls OS spawn**. Two recorded invocations prove repeated validation/argv formation,
not a real restarted session. CLI probes run Node only with deliberately invalid
backend selection and stop before host inspection/listeners/stores/provider calls.
One gateway construction uses the measured bytes and valid private restricted
configuration without starting a listener, backend or wrapper. Owned temporary
fixtures are removed by their own cleanup.

Actual final source regression: eight explicitly named test files,73 tests,
**72 pass/zero fail/one native skip**,35034.74317ms. Includes binding, portable
launcher, installed successor runtime, host backend identity, restricted profile,
managed CLI, candidate and verified bundle tests. Native flags were explicitly off.
The earlier run before the final cross-version binding refinement passed47/48,
one skip; it is not substituted for the final source result.

Actual DSH reviewed source regression:28 tests,**26 pass/zero fail/two native/copy
skips**,52488.207788ms. It also refuses changed pinned bytes and omission of the
new literal module, rather than implicitly accepting current checkout hashes.

Actual separate copied-package regression: **2 pass/zero fail/zero skip**,
145433.329585ms. The existing standalone materializer copied the reviewed399-pin
graph and523-package dependency set; all12 private patch files verified with
`--check`, no install/download. Isolated Node loaded the explicit compiled bundle
and real memory wrapper, retained170 known/19 admitted requests, rejected raw
checkout-dependent profile loading, and refused bundle/source corruption. No
native Host or model request ran. Owned package/test artifacts were removed.

The copied pre-report source snapshot had968 files and closure digest
`60f11a61f381390e7d44905d362a06105fe70f397ef0cd3cce94afa91cbfd09a`.
Generated graph file SHA256:
`20a65ffd5c52bf3cc50aea9f0861df9cf88fd9dcb78cc14275735b30004e5a80`.
The test-only compiled bundle digest remains
`bc514ac2ed67558a4fe31ee3d8d29a0051c7348cac4bd04db0d41f1c6baef7f0`.
It is unchanged because no profile/policy source changed. This test proves the
current copied dependency closure and isolated memory-wrapper construction,
not a built installer or positive native managed-model-wire operation.

Across these three final runs: **100 pass/103 tests/zero failures/three explicit
operational skips**. These counts establish only the surfaces described above.

Coverage correction: snapshot219's43-test result was genuine but comprised four
existing test files, not five. Its command named a nonexistent
`installed-successor-backend-identity.test.mjs`; Node did not run that file.
The actual identity/runtime tests are `host-backend-identity.test.mjs` and
`installed-successor-runtime.test.mjs`. Both ran in this unit's final source suite.
Prior claimed coverage is corrected here, without inventing a prior run.

Finishing baseline remains PASS/product qualified false,35 obligations/11 decisions/
five OPEN milestones. Default runtime and frozen release/DSH selections remain
their retained bytes. No installer, native binary or operational profile was changed.
Source tests that hash the executable took several seconds per read on this host;
they are not phase/resource acceptance or a numeric whole-product budget.

## Task Session Result

- Task: resolve successor managed model-wire launch incompatibility within the
  full finishing roadmap B-D-C-P-F-E-U-R-O-S-Q-A/35/11/12/seven UI/five OPEN.
- Result: PASS for source construction and offline checks only; native/installed
  acceptance remains unqualified.
- Context pack: standard/14 controlling selector groups, strict coverage pass;
  launcher/CLI, executable/catalog/restricted/gateway joins, tests, exact DSH
  review/deriver, full ledger/roadmap and official configuration documentation.
- Decisions: structured two-override binding instead of arbitrary prefixes or
  rewriting a second private configuration; separate retained-parent DSH successor.
- Gate: exact standing owner source implementation; route/effect records confer
  no effects. No new native authority is inferred from consumed218 approval.
- Runtime: local bounded edits and Node-only fixtures; no delegation/fallback.
- Files: binding, four shared runtime modules, two CLIs, two Codex tests, retained
  parent/new review, two DSH tests, report and ledger. Unrelated dirty work kept.
- Handoff pack: none; no runtime delegation. Experiment harness: not applicable.
- Synchronized record: snapshot220 finishing ledger and current-source index.
- Follow-up: explicit candidate package/finishing joins, consumer wire contracts
  and fresh native/installed acceptance; no product milestone declared complete.

## Open Questions

- Can a freshly authorized native no-model initialize/config-read verify the
  effective two overrides and disabled native tools with this exact pinned
  successor? Current official docs and recorder tests do not prove that behavior.
- Can the complete owned gateway/client preserve the exact binding through
  actual session/restart/history/recovery, without a second model writer? Native
  model turns, tools/questions and full35 acceptance need their own authority.
- How do explicit bundle/dependency/native-binary/finishing selections join into
  current Linux/Windows artifacts, Observe startup, plan and supplied-evidence
  Evolution? The minimal candidate remains semantic/intent/Evolution-disabled.
- What numeric budgets and phase startup limits are appropriate for actual
  executable verification and the joined product? No unsafe identity cache or
  increased timeout was introduced to conceal unmeasured startup cost.
- The [parent ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md)
  retains all remaining UI/lifecycle/resources/semantic/edited/uncertain/feedback
  trust/Evolution work. Observe inactive; TUI retired; stock Desktop separately
  qualified; security/Q last; delivery/activation A distinct.
