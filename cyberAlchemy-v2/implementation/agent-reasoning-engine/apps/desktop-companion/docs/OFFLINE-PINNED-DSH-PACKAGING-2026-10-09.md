# Offline pinned DSH dependency packaging

Snapshot156, 2026-10-09. B/O construction under the
[whole finishing ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).
Whole35 obligations,11 frozen decisions,12 frozen plan sources,seven destinations
and five OPEN milestones remain. No installed/native GUI/activated/frozen release
qualification; Candidate020, private state and concurrent work preserved.

## Implementation and trade-off

Snapshot155 selected DSH source but intentionally excluded `node_modules`.
Consequently the native installer builders could not claim a self-contained
DSH runtime. The existing manifest already owns a complete installed-package
inventory and bounded four-buffer SHA-256 verifier. Reuse that evidence rather
than guessing which dynamic plugins/assets/native libraries can be omitted.

The [shared packaging helper](../scripts/package-dsh-runtime.mjs) checks the
selected native Node/OS/ABI/N-API/libc tuple, existing source pins, literal local
imports and full installed-package hashes before copying. It uses the actual
inventory to retain nested package locators, assets, licenses, empty directories
and executable bits; no npm scripts/downloads or private patch application.
The target tree is exclusively created; existing trees (including empty trees
and symlinks) and source/output overlap refuse. A failed copy removes only its
own exact generated dependency directory. There is no live-service atomic
cutover claim; the native artifact is assembled only after verification.

Copied source pins, imports and every package hash verify independently, then
the copied repository-owned patch script runs `--check` for all twelve patched
files and the unchanged lock digest. Source closure and dependency package-set
digests are separate: generic source assembly still excludes dependencies.
Receipts retain `qualification: unqualified`, `callback_origin: unproved` and
`serving_graph_lock: not-established`; offline checks do not prove serving
ownership, activation, a supported Web journey or an installed product.

Both [Linux](../scripts/build-linux.mjs) and
[Windows](../scripts/build-windows.mjs) builders preflight this evidence before
compilation and join verified dependencies to their staged ARE source.
`runtime-bundle.json` is staged outside the generic ARE source closure on both
platforms; it retains the source selection/digest and dependency receipt with
an unqualified posture. This is an auditable build record, not a signature or
an installed/serving assertion. Adding dependencies or this sidecar does not
change the copied ARE source digest.

Explicit
process-local `ARE_COMPANION_DSH_DEPENDENCY_ROOT` and
`ARE_COMPANION_DSH_DEPENDENCY_MANIFEST` may select existing independently verified
native evidence. The default is this checkout's Linux tuple. Existing Windows
source-only success is not proof of a Windows dependency set; the new preflight
refuses the Linux tuple on native Windows. No manifest is repinned/relabelled
and no dependency installation is inferred. npm's root `.bin` symlinks and
`.package-lock.json` are outside the manifest-owned package trees and not copied;
the adapter launches the checked DSH entry with Node directly.

## Failure found and repaired

The first extracted package passed dependency/patch verification but the existing
headless canary failed. The same canary also failed in the original checkout.
Diagnostic replay identified `dsh-workflow-worker-thread: pending (waiting for
service: subagents)`: the pinned base leaves a workflow worker enabled while the
shared ARE restriction deliberately disables its required service.

The [headless launcher](../../../packages/dsh-gateway-backend-adapter/src/dsh-runner.mjs)
now applies one additional headless-only disabling layer after provider overlays
and the unchanged shared/Web restriction. It disables the dependent worker;
it never re-enables subagents, delegation or tools. The runner is not among the
existing Web manifest pins. The shared restriction, three Web manifests, installed
package tree and twelve private patch projections remain unchanged. Existing
Web evidence is not rewritten to hide the failed headless canary.

Three initial extracted attempts failed (73.682525703s,57.739447107s,51.628742173s
for the owning test); the third diagnostic identified the dependency failure.
A diagnostic-test edit had an initial syntax error and was repaired
before execution. These failures are retained, not counted as passing runtime
proof. All exact extraction/home fixtures were removed; no live/private cleanup.

## Verification

- Before the headless repair, seven source suites passed115/115, zero skips,
  failures/cancellations,9130.610844ms. This did not qualify the failed canary.
- After repair the original existing DSH loopback canary passes: one local
  scripted response, zero tools advertised and no external provider call.
- Headless server/lifecycle regression passes18/18, zero skip/failure/cancel,
  6023.875075ms. Its new test verifies provider/shared/headless patch order,
  preservation of disabled subagents and the worker-only disabling restriction.
- All three unchanged Web source-pin/static-import checks pass377/384/385pins,
  207/211/211modules,629local imports and3277025/3279316/3279316bytes. Offline
  callback-origin/serving-lock ceilings remain unchanged; no repinning.
- Final nine-suite Linux replay passes138tests/137pass/one explicit native
  Windows-only scope skip,zero failure/cancel,204412.239701ms. Physical dependency
  extraction,seven copied private Session checks,local-only real app-server turn,
  independent post-turn verification and corruption refusal pass203207.657748ms.
  Suites:packaging,DSH server,product,distribution,finishing baseline,integration
  surface,decision CLI,semantic-approval CLI and MCP server. The copied source
  identity matches the final909file source below. No external provider request.

The first repaired extracted Linux replay passes5tests/4pass/one explicit native
Windows-only scope skip,zero failure/cancel,133825.668642ms;the physical owning
test133241.949519ms. The copied twelve-patch verifier and seven existing private
Session tests pass before the actual app-server loopback turn. An independent
post-turn graph recheck passes;corrupting only the copied DSH package manifest
then refuses source verification. Receipt:523package instances/25509files/
224470900bytes/14native files,package-set digest
`924fe8d60574f53e5b78ce55d2b0f70f9f1ba014a6909cee5f3ef31e212db49a`,
unchanged lock digest
`8e52aec2c4cf0d598e418b9b6befbcd3521ad2236b8f51f7fda3326d83a099c7`.
This initial repaired source closure was
`a0216f0dde3f367d4e29c9b0ec2125d4e0f698c1f2912da617484b6ec0a4d44e`;
the source documentation update is separately replayed below.

Native Windows Node26.8.1 physically extracts the final909file/13066189byte source
view (no Linux dependencies copied into Windows). Four tests pass and the Linux
positive canary is explicitly skipped:5total/4pass/1skip,zero failure/cancel,
1815.1973ms. It proves actual Windows runtime-tuple refusal,explicit selection and
preservation of existing/empty/junction dependency outputs. It is not Windows DSH
execution or an installed Windows verdict. Owning native child/copy handles
terminate0;exact copy`are-dsh-bundle-156-sbXfyA` removed. Source digest
`2d355286e57570bf20003be4ccbea340a749987b7ff6d669e60f162140c368a3`.

## Context and construction boundary

Native-inline task-session/context-builder used an18-source bounded selector
pack: whole B/O roadmap/ledger, source-closure/install contract, existing package
and lock/private-patch contract, graph inventory/hash/runtime/pin functions,
native builders, headless base/runner/restriction and owning negative/canary tests.
Every source covers packaging completeness, portability, startup or retention.
Trade-off: retain the full verified224470900-byte dependency tree rather than
invent a slim closure. This is packaging cost, not an accepted operating budget.
No runtime handoff, subagents or reusable-sigil experiment; native construction
only under prior implement-all/CAV2-D65 authority. Eleven exact source/test/docs.
CLI route/context/effect receipts and final source identities are recorded below.

Route receipt`916c174425509e10e0b05fcbdb14f7f9347b297910e519e8eabbbfcf3a51bd11`;
context`f81c9766067f31d41c1500f9c804ac1d66c2e4329367f9cbc5bba3bc2e43027e`;
initial effect`1bee15386d9d19bf0f95f46971337b87ffb2906b9c731e2133ee1a8a2238dbbf`;
diagnosis-bound effect`e853e29395baedba7bd8fc4122bef23d1be15e3a2e624fb80ced47920dc6bebc`.
Both effect assessments are admissible/native owner-gated,not new authority.
Raw latest-goal text unchanged;prior explicit implement-all is carried forward.

Final source SHA-256 (relative to ARE root):

```text
39bfe82fd9ebccddb7010e96f9348b6f23784b58e976ac901a3ef0cf157531c3 apps/desktop-companion/scripts/package-dsh-runtime.mjs
fffb51ab2069992c3759ff8464738cda8d48222e05f5c3ba7784454be840fffd apps/desktop-companion/test/package-dsh-runtime.test.mjs
ee6833066b2e65ed0e034706e500628a5ccb416bdc005897469d258fb9e1290b apps/desktop-companion/scripts/build-linux.mjs
bc0d48edf84e8eb5d7edb9c368e53fff8c59adbe1aa637d29eaf31bf9930e3c4 apps/desktop-companion/scripts/build-windows.mjs
3f87e77c11e2bada4e0e54d76a7279bbf6ed87246ca07e4f704a521babad21da packages/dsh-gateway-backend-adapter/src/dsh-runner.mjs
2752bbf8359d1c228b4a6b326e53fd1141bdf992b590ade91efcbed2b4141224 packages/dsh-gateway-backend-adapter/config/headless-read-only.patch.yml
b4cae5ccb15ee731bcbf57b69a3cfc6bade90001dfd49ec61b783ec3ba16d44b packages/dsh-gateway-backend-adapter/test/server.test.mjs
887ca2a79b5deea8fc3a75ad673d54f3c875917857f0a690ead1da31100f6bbf apps/desktop-companion/README.md
c53ad02ad1873d315ba089167a5b9bfa9a044f19703c568e543e6df9a3cc8a5a packages/dsh-gateway-backend-adapter/README.md
```

Actual whole-baseline construction inspection remainsPASS:40reads/35obligations/
11decisions/fiveOPEN,product_qualified:false,validate-supplied-evidence selected
inactive. These nine source identities,local note links,syntax and whitespace
are checked after synchronization;all test/copy handles terminal,exact generated
fixtures removed. No safety budget or installed-verdict inference from timings.

Bounded completion`0015a055f3f9c74f88de2dee88bf491502441ba3a58c9c8902c6a858d9cf1dc6`;
continuation decision`461087eb663795150b882560ab996fac06bc91555004096c1825dc3b4d98d172`;
result`c879944871ee863329b04f76b1ab73d9617a5ffa637fbaff4565c2bb3730d14d`.
CLIexit3/ok:true/continuation_required:true,selected whole-plan native dependency/
artifact/lifecycle construction. This does not complete the active whole goal or
authorize installation. Actual `bin/are-finish-inspect.mjs --json` matches the
owning baseline function exactly;40reads/35obligations/11decisions/fiveOPEN.
After evidence/continuation synchronization,the product/distribution/baseline
replay passes66/66,zero skip/failure/cancel,8137.306658ms. Final source hash9,
note links5,tracked/untracked whitespace11 and exact Windows copy removal checks
pass;source closure remains2d355286e57570bf20003be4ccbea340a749987b7ff6d669e60f162140c368a3.

## Open Questions

- Obtain independently verified native Windows DSH dependencies/graph evidence;
  do not relabel Linux binaries or generate an assumed Windows manifest.
- Build matching current native artifacts, retain source/dependency/runtime
  receipts, and qualify install/startup/reconnect/recovery/backup/restore/rollback/
  uninstall. Neither native compiler/GUI/installer was executed here.
- Measure the complete stack and select resource/storage/startup budgets;
  no invented512MiB budget or artifact cap. GUI/resource questions remain pending.
- Complete all semantics/attribution/recovery/seven UI journeys, final security,
  successor qualification and separately approved delivery/activation. Owned
  Codex first,Observe inactive,supplied evidence first,TUI discontinued,Q/A separate.
