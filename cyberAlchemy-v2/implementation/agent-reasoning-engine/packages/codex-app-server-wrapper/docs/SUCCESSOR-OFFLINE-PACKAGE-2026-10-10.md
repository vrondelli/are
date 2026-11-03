# Installed Codex successor: offline package and no-model native checks

Status: snapshot218 construction/qualification evidence, 2026-10-10.
Offline copied sources and one isolated native no-model roundtrip pass.
Full native behavior, installers and whole-product qualification remain
unqualified. Authority effect: none. Defaults and frozen release selections
remain unchanged.

## Offline package boundary

The separate
[offline test](../../dsh-gateway-backend-adapter/test/dsh-offline-successor-package.test.mjs)
never imports a native Host/canary fixture. Its cost opt-in is
`ARE_DSH_SUCCESSOR_OFFLINE_TESTS=1`, independent of the existing native DSH
opt-in. The flag is not authorization. The test uses the actual standalone
materializer, copies existing pinned dependencies without npm/network install,
runs the existing private patch verifier with `--check`, then inspects the
copied graph and loads an explicit compiled Codex successor bundle in an
isolated Node process.

Actual copied verification passes:

- 398 source pins,224 literal-local modules; reviewed material digest
  `b4b323cb01933f417d8ae1c6be8449ea898537082deca55169d6320bc321851d`.
- 523 packages,25,509 files,224,470,900 package bytes,14 native dependency files
  and12 verified private patch files.
- Package-set SHA256
  `924fe8d60574f53e5b78ce55d2b0f70f9f1ba014a6909cee5f3ef31e212db49a`.
- Generated graph-file SHA256
  `fe837f9273371127978ed87cb187fc3b6de28e10097b7e4dfb69a7000a13476f`.

The source and dependency receipt remain unqualified; callback origin remains
unproved and serving graph lock not established. This test does not start DSH.
The compiled minimal observation binding added in snapshot217 now works from
the actual copied graph; it no longer depends on the excluded evidence tree.
Corrupting that copied binding causes `source.pin-mismatch`, not automatic
repinning. Corrupting the compiled bundle causes `runtime-bundle.digest-mismatch`.

At the time of this test,960 selected source files had closure digest
`6befe2c5fad742363be404e0774062c8943ba9d0aded5762ecd5198c802571cc`.
This is the tested pre-report/pre-native-test source snapshot, not a claim
about current closure identity after evidence synchronization. The compiled
candidate bundle digest was
`bc514ac2ed67558a4fe31ee3d8d29a0051c7348cac4bd04db0d41f1c6baef7f0`.
Both generated trees and the test-only candidate artifact were removed by the
test's owned-directory cleanup. No installer/archive/default bundle was replaced.

## Repository profile versus portable runtime

`repository-codex-0162-alpha17.candidate.json` remains a **repository construction
profile**: its loader verifies linked source/evidence documents. It intentionally
does not load from the standalone copy when those checkout documents are absent.
The test proves that refusal; it does not add the evidence tree to distribution
or borrow an absolute path from the original checkout.

The existing `compileRepositoryRuntimeBundle` compiles the explicit profile and
verified policy while those sources are available. Its verified fixed-context
bundle then loads inside the copied runtime, with runtime paths relocated into
the isolated test home. The actual wrapper constructs in memory-only mode.
The copied factory selects alpha17 explicitly, retains170 known/19 admitted
requests, rejects `process/spawn`, and leaves the legacy default unchanged.
Semantic evaluation, intent compilation and Evolution signals stay disabled.

This proves a portable **candidate construction path**, not automatic installer
selection. Build/managed-launch defaults still bind their retained candidate.
A future explicit successor package/profile selection must join the candidate
bundle, native binary, gateway/client, dependencies and finishing evidence.
The raw repository profile must not be advertised as a standalone runtime.

## Protocol source review

The fixed measured executable was checked before and after schema-only generation;
only `--version` and `app-server generate-json-schema --experimental` were used
for this source inspection. All four current catalog digests matched.447 generated
files/4,350,596 bytes, bundle-manifest SHA256
`97d9ed289922fe41f0517ddbb052c0becab7ff7e259f5d6133b53619a26ea10e`
and aggregate SHA256
`bff504aada804072a51f42c94478375c46273cf30195069ec4514f56a913663c`
reproduce the earlier observation. Generated scratch was removed.

`ClientNotification.json` and `ServerRequest.json` are byte-identical to their
recorded predecessor digests; `ClientRequest.json` and `ServerNotification.json`
changed. Full predecessor leaf schemas were not found in the bounded wrapper
evidence, Codex integration evidence and test search. No full old/new nested,
result/default/error comparison is claimed.

The current source review covers all19 admitted request parameter property/required
sets,11 server-request shapes,8 selected notification shapes,8 response leaf
shapes, and selected nested definitions:

- All six top-level client parameter compositions belong to unadmitted methods:
  remoteControl enable/disable, account login/Bedrock setup/rateLimits/usage.
  They do not widen this gateway's admitted set. Nested compositions still need
  consumer-specific checks; top-level absence of a union is not full compatibility.
- Text `UserInput` requires `type` and `text`; `text_elements` is optional.
  `on-request`, `read-only` and the `readOnly` policy variant remain declared.
  The hosted function declaration requires type/name/description/inputSchema.
  These observations support existing narrowed inputs, not admission of all variants.
- The generated `Turn` requires id/items/status; its four status values match
  the policy's started/terminal lifecycle values. Thread responses require a
  `thread`; turn-start requires `turn`; steer requires `turnId`; interrupt has
  an empty object result. These match the observed consumer access paths in
  `host-method-policy.mjs`, `gateway.mjs` and `wrapper.mjs#settleSteer`.
- Initialization requires `userAgent`; `host-backend-identity.mjs` uses it only
  as a self-reported transport-version witness. It does not prove execution lock.
- MCP elicitation combines required serverName/threadId, optional turnId, and five
  payload alternatives. Existing ownership/critical-shape checks are not a full
  elicitation payload validator. Unattributed requests remain unsupported.

Detailed arbitrary variants, nullable/default behavior, errors, reasoning/item
rendering and all result consumers remain separate acceptance work. Version-specific
schema generation and the initialize/initialized/thread lifecycle are described in
the [official App Server documentation](https://learn.chatgpt.com/docs/app-server).

## Approved disposable native test

After the offline pass the user explicitly approved one disposable no-model test.
The new [native test](../test/installed-successor-native-no-model.test.mjs)
requires `ARE_CODEX_SUCCESSOR_NATIVE_NO_MODEL=1` and Linux, and otherwise skips.
It runs the real `spawnCodexBackend` fixed-binary guard and direct-stdio process.
The child environment is a whitelist with temporary HOME/CODEX_HOME/XDG/TMPDIR;
it does not inherit credentials, ARE flags, provider overrides or Node hooks.

Actual test result:1/1 pass,0 fail/skip,10,535.791932ms. Exactly these methods
were sent: initialize, initialized, thread/start, thread/read. Initialization
version binding passed, a read-only/on-request thread was created, and matching
thread readback returned zero turns. Observed notifications were
remoteControl/status/changed and thread/started; stderr contained0 bytes.
No model turn was requested. The owned process group was stopped, process close
confirmed and the test home removed. Its one-run approval is consumed; the
opt-in flag does not authorize another operational test.

This is a live **backend no-model roundtrip**, not a native ARE gateway/client
conversation or full context/tools/questions/history/restart/writer-boundary proof.
No GUI, installer, ARE activation, default promotion or publication occurred.
Prelaunch descriptor measurement still does not provide an atomic execution lock.

## Verification and diagnostics

Offline suite:2/2 pass,0 fail/skip,102,869.259792ms. Existing candidate/compiled
bundle regression suites:25/25 pass,0 fail/skip,922.275675ms. Frozen byte assertions
pass. Default native test invocation skips rather than starting a process.
The final combined source suites pass29/31 with0 failures and2 explicit cost/native
skips,989.384273ms. The native opt-in was not reused in that source-only run.

Retained harness-development failures: the first compile assertion incorrectly
expected a non-null journal path (the candidate uses null); it was corrected to
the actual contract. The first copy test then used the source directory as bundle
root and failed to locate the graph. Native package layout puts source under
`<bundle>/are` and the graph beside it; the fixture was corrected, not the runtime.
Both scratch directories were cleaned. An ad-hoc schema report also referenced a
nonexistent returned manifest field; its scratch was cleaned and the corrected
source report succeeded. These failures are not hidden or called native passes.

## Task Session Result

- Task: snapshot218, successor offline package and approved no-model boundary.
- Result: PASS for copied source/dependencies, explicit portable candidate and the
  one approved backend roundtrip. Whole product remains unfinished.
- Context Builder: standard obligation-linked local context; native-inline,
  strict local coverage, no delegation/runtime handoff. Added exact approval,
  isolated environment and teardown obligations after the user's native reply.
- Task Session kept package, backend and whole-product acceptance separate.
  OpenAI Docs supplied version-specific protocol evidence, not native authority.
- Changed: two regression test files, this report and the completion ledger.
  No production source/default/frozen candidate or retained205 archive changed.
- Reusable-sigil experiment qualification: not applicable.

## Open Questions

The [finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md)
and [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md)
retain the whole B-D-C-P-F-E-U-R-O-S-Q-A/35 obligations/11 decisions/12 frozen
references/seven UI/five OPEN milestones. This unit closes none of those milestones.

- Finish consumer-specific nested/result/enum/default/error contract checks.
- With fresh appropriate authority, test the actual ARE-owned gateway/client:
  context/tools/questions/full35, restart/history/recovery and exclusive writer.
  Stock Codex Desktop remains separately qualified; this chat is not activated.
- Join explicit successor package/profile selection and current Linux/Windows
  installers, all seven UI journeys, lifecycle and phase-specific resource budgets.
- Continue semantic/edited/uncertain/feedback/recovery joins, feedback trust and
  supplied-evidence Evolution. Observe remains inactive and TUI retired.
- Security and Q remain last; A is distinct. Preserve frozen selections until an
  actual owner release decision and current composed acceptance exist.
