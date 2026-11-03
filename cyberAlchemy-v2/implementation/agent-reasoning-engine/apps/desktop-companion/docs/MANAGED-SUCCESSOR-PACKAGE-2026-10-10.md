# Explicit Codex successor package and managed-launch join

2026-10-10. Construction evidence, not installed or full-product qualification.
Parent scope: [finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md)
and [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).
The full B-D-C-P-F-E-U-R-O-S-Q-A, 35 obligations, 11 decisions, 12 frozen
references, seven UI surfaces and five open milestones remain the objective.

## Implemented join

The native package builders now accept one explicit build-time selection:
`ARE_COMPANION_CODEX_RUNTIME_CANDIDATE=installed-alpha17`. Absence selects no
successor supplement. Unknown/empty selections refuse. The canonical alpha.2
finishing selection, default wrapper, DSH selection and release 020 are unchanged.
This environment variable neither launches nor authorizes anything.

[Package construction](../scripts/package-codex-runtime.mjs) compiles the exact
source profile and verified policy/context into a portable runtime bundle, then
adds two files below `<package>/are/managed-runtime/`:

- `codex-0162-alpha17.runtime.json`: fixed-context compiled bundle.
- `codex-0162-alpha17.selection.json`: closed candidate, bundle, executable and
  runtime-module identity record; always unqualified and nonauthorizing.

The supplement also carries exactly three hash-bound modules under the logical
Companion scripts directory: package reader/materializer, managed package
launcher, and shared input preflight. The generic source closure intentionally
does not include Companion build scripts. The first real-copy regression exposed
that missing-module gap; it was corrected by this explicit supplement, not by
borrowing code from the source checkout or broadly admitting all app/build files.

Both builders record the candidate receipt in adjacent `runtime-bundle.json` as
`codex_runtime_candidate`; without opt-in its value is null. Source compilation
and platform checks occur before native compilation/staging. Only Linux x64 has
the measured successor binary. Explicit successor selection on Windows refuses;
the ordinary Windows builder remains on its existing default path. This is not
Windows successor qualification.

[Managed package launcher](../scripts/run-managed-package.mjs) requires the exact
absolute selection path plus the managed launcher's existing explicit arguments.
It verifies the selection, module bytes, compiled context, adjacent artifact
receipt, bundle identity and private state placement, then uses the fixed
byte-only executable verifier. Private state may neither contain nor sit inside
the entire immutable install tree, not merely the bundle's managed-runtime leaf.
`--preflight-only` stops there: no executable
invocation, version command, listener, writer, Companion or model request.
Without that switch the script delegates to the actual `runManagedSession`,
not a parallel session implementation. Such an operational command still needs
appropriate authority; no native launch occurred in this unit.

The package launcher refuses `--config`, `--runtime-bundle`, duplicate selection,
alternate bundle paths, changed candidate/binary/profile/module identities,
unknown selection fields, authority/qualification claims, malformed/oversized
bytes and redirected paths. Even recomputed unsigned digests cannot enable
features by changing the pinned normalized runtime profile. Source and archive
digests provide integrity, not authentication or an atomic filesystem execution
lock. Core/DSH source and native dependencies are not newly authenticated by the
Companion receipt join. DSH dependency verification remains its separate owner;
preflight explicitly reports `dsh_dependencies_verified: false`.

[Shared input preflight](../scripts/managed-input-preflight.mjs) now exposes
`loadManagedPackagedInput` for this explicit portable path. Its existing default
`loadManagedFinishingInput`, Linux compatibility alias, Windows harnesses and
old selected binary expectations are unchanged. The whole-feature GUI harness
has not been relabeled as a minimum-candidate acceptance test.

## Exact candidate and construction identities

| Surface | Identity |
| --- | --- |
| Source profile | `6484e502714ed1eaec7da10b9404b2e1f7124381b47884c737436381a11a3896` |
| Complete normalized runtime profile | `ff3b75a9a2800d19cfa069790129570f584be2334e5fb0e2396ce5aaccd70624` |
| Version/platform | `codex-cli 0.162.0-alpha.17.2`, Linux x64 |
| Measured executable bytes | `73b73b048546993298234a295de01ef2424e7a8b29def9d0ecb1ca7cb77500d4` |
| Compiled bundle | `52fb529e37cb9cd8d7c5cf68f32a527b67a5419e6a4af82cfcb58911db359ba0` |
| Compiled bundle file, 461,504 bytes | `957a0c7e395b1fadc4b2024a28c071c1d0d55358fa688069326aaf0860fd813f` |
| Selection material | `b9ac2c6ec9ebf06bf9bfc93c471f248442205467780bad6916873f056d5d663e` |
| Selection file, 2,420 bytes | `4681ff2e80412596b83d0a13858d07379599215025d3c86d640094ed08aafd15` |

This is the minimum candidate: semantic evaluation, intent compilation,
Evolution signals and profile-level interaction learning remain disabled.
Explicit managed Observe preflight retains recording-only selection with no
lesson application; no installation or activation occurred. The source bundle
contains inactive semantic provenance paths; that is not qualified portability
of a future enabled semantic provider. Full-feature successor composition must
be reviewed explicitly rather than silently changing this record's meaning.

The materializer preflights collisions and redirected parents, uses exclusive
creation, accepts already-present runtime modules only when exact bytes match,
and rolls back only the files/directories this call created. Tests preserve
pre-existing caller files and remove their owned disposable package/state trees.

## Verification

Final four-file run, with no native Codex/DSH launch:

```sh
node --test \
  implementation/agent-reasoning-engine/apps/desktop-companion/scripts/package-codex-runtime.test.mjs \
  implementation/agent-reasoning-engine/apps/desktop-companion/scripts/managed-input-preflight.test.mjs \
  implementation/agent-reasoning-engine/apps/desktop-companion/scripts/managed-linux-input-preflight.test.mjs \
  implementation/agent-reasoning-engine/apps/desktop-companion/test/package-finishing-evidence.test.mjs
```

46/46 pass, zero failed/skipped, 17,545.726802 ms. Includes 16 candidate tests,
legacy defaults/harness regressions and actual physical source/finishing copies.
The real Codex file was only hashed; no `--version` or app-server command ran.
Node-only fixtures and subprocesses tested CLI refusal and no-invocation output.
Measured successor preflight took 9,713.657389 ms in this run; this is a single
test timing, not startup/resource-budget acceptance. No hash cache or increased
production timeout was introduced.

An isolated Node process in an empty unrelated workspace loaded the copied
candidate's context, imported its packaged managed launcher, refused wrong
backend bytes before any launch, and inspected the frozen finishing baseline:
PASS, 35 obligations, 11 decisions, five open milestones, product qualified
false. The copied generic source closure was 969 files,
`64a1272bc945f5d1ee509cd18a511aab8c9a6d37958444e5a489b1d6cf16b29b`;
the finishing and successor supplements are separately identified, not included
in that generic digest. No current installer was built or retained by this unit.

The existing exact DSH 220 review was revalidated without mutation:
26 pass / 28 tests, zero failures, two explicit native/copy skips,
72,735.942165 ms. All 399 pins, 225 static modules and 523 installed packages
verify; review `ba5626afb23e0bcc792499f43607024af11358bd9b40f3ae4d5a4614e84de921`,
material `bdd88ecdb82fd31085e618aef742d50995d8555762c203f3f2f2acdcfa1d6574`.
Callback origin remains unproved and serving graph lock not established.
Across these final runs: 72 pass / 74 tests, zero failures, two operational skips.

Retained diagnostics: the first candidate run was 13/14 with one real-copy
missing-module failure; repaired 14/14 and 15/15 runs preceded the final 16-test
candidate suite, which also verifies the whole-install-tree state boundary.
A separate attempt to parse a truncated large inspector tool result failed;
the inspector was rerun through bounded Node output and verified PASS. Neither
diagnostic is counted as a native/runtime qualification result.

## Task Session Result

- Task: successor package-to-managed-launch join, completion ledger Snapshot221.
- Result: PASS for source construction/preflight; full product remains open.
- Decisions: opt-in compiled supplement versus default repin/raw checkout
  fallback; hash-bound three-module supplement versus broad build-script copy.
  Both selected within standing source authorization; no new product-mode choice.
- Context pack: standard 14 obligation-linked source groups, strict coverage
  pass. Whole roadmap, consumed native authority, builders, finishing supplement,
  profile/compiler, executable binding, shared preflight, actual launcher and
  copied-package regressions controlled this unit.
- Handoff pack: none; local execution, no runtime delegation.
- Strict coverage: pass for the bounded source contract; operational acceptance
  remains explicitly unresolved, not treated as covered by offline tests.
- Fallback search: none; named missing-package-module gap repaired explicitly.
- Runtime: native-inline source work and Node-only fixtures.
- Adapter: none.
- Gate verdict: owner-directed source construction only; route/effect receipts
  grant no effects. Snapshot218's one native-test approval remains consumed.
- Files updated: package-codex-runtime, run-managed-package, shared preflight,
  both builders, candidate regression suite, this report and completion ledger.
- Validation: 46 source/copy passes plus 26 DSH source passes; syntax/whitespace
  and current finishing inspection verified. No native GUI/installer/model test.
- Experiment harness: not applicable; this is not reusable sigil development.
- Synchronized records: completion ledger Snapshot221; frozen owners untouched.
- Follow-up: requirements below, and every still-open whole-roadmap obligation.

## Open Questions

1. Compose the full enabled-feature successor deliberately: reviewed semantic
   and intent/objective resolution, full plan/requirements, feedback trust,
   recording-only learning and supplied-evidence Evolution. Current minimum
   candidate packaging does not finish those systems.
2. Remove or classify inactive semantic absolute provenance paths before
   qualifying portable enabled semantic execution. Fixed context readback here
   does not prove a future provider can operate without repository paths.
3. Fresh appropriate authority is required for actual effective native config,
   owned gateway/client context/tools/questions/history/restart/recovery and
   exclusive writer acceptance. No previous one-run authority is reused.
4. Qualify a native Windows executable observation separately. Do not reuse the
   Linux byte pin or historical 0.151/0.155 evidence.
5. Build current Linux/Windows native artifacts with exact selected DSH graph,
   independently verify source/dependency/supplement joins, and then qualify
   installers, all seven UI surfaces, lifecycle and numeric resource budgets.
   These source/copy tests are not installer-build or installed acceptance.
6. Security/Q stays last; A remains separate. Owned controlled Codex is first,
   stock Desktop separately qualified, Observe inactive by default, Evolution
   validates supplied evidence first, and TUI remains retired.
