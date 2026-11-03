# Current Linux offline finishing artifact

Snapshot157, 2026-10-09. O construction under the
[whole finishing ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).
This note is construction evidence, not installed qualification or activation.
Whole35 obligations,11 frozen decisions,12 frozen sources,seven destinations
and five OPEN milestones remain;owned Codex first,Observe selected inactive,
Evolution validates supplied evidence first,TUI discontinued,security last,Q/A separate.

## Implementation and boundary

[Linux builder](../scripts/build-linux.mjs) now requires only the libraries used
by its actual floating-only Tauri feature graph: WebKitGTK4.1,GTK3,D-Bus.
The pinned graph has no enabled AppIndicator/tray feature; an optional lockfile
entry is not an enabled dependency. The unnecessary Ayatana preflight prevented
use of the already installed private desktop overlay. No host installation,
toolchain bootstrap,download or settings change was performed.

Both native builds use the repository compiler and locked offline Cargo.
The existing `tools/toolchain/run-desktop` supplies the already installed GTK/
WebKit overlay and delegates to `tools/toolchain/run`. Current overlay versions
are WebKitGTK2.52.6,GTK3.24.52,D-Bus1.16.2. Rust1.98.1 remains repository-owned.

[Independent package verifier](../scripts/verify-linux-runtime-package.mjs)
requires independently supplied source and dependency digests before archive
execution. It extracts only into its own exact disposable directory, compares
all selected source files before running any archived JavaScript, checks the
bundled Node against the current native executable, verifies the entire DSH
package/pin/import graph and copied twelve-file private patch, then runs the
actual doctor,source-closure,registry-only Evolution,finish inspector and one
local scripted DSH canary. It verifies the archive remains byte-identical and
removes only its own extraction. No installer/native GUI/external provider runs.

Source closure and dependency receipts do not cover embedded native/UI bytes.
The native sources/configuration/assets below therefore have separate hashes;
packaged native binary identities must be recorded independently. This is not
a signature, reproducible-build or security verdict. The package remains
`qualification: unqualified`,`authority_effect: none`.

## Current verification

Both locked offline native builds completed:orb1m30s,dashboard9m45s.
The archive builder terminated0 and retained the new package at
`dist/are-companion_0.1.0_amd64-finishing157-offline-20261009.deb`.
Archive77306350bytes/SHA-256
`100e82ec16489533f74d7e3143466d2d364d833aa87ac3e0aa1975888afd3016`.
Debian metadata:are-companion0.1.0/amd64;this remains a prototype,not a frozen
successor. Existing artifacts were not overwritten;generated builder stage
was removed by its owning builder. Existing`dist/`Git ignore applies.
No native GUI or installer was launched.

- New verifier tests:4total/3pass/one explicit missing-current-artifact skip,
  zero failures/cancellations,2456.670882ms. Negative cases require independent
  digests and preserve bytes when current source differs.
- Dashboard headless tests95/95pass,zero skip/failure/cancel,929.801512ms.
  This is not a visual/native GUI journey.
- Native orb release unit tests3/3pass,zero failure/ignored,compiler7.88s;
  exact skin/position parsing and Linux X11/Wayland drag selection,not visual drag.
- Native dashboard release unit tests35total/31pass/four explicitly ignored
  live-observation probes,zero failures,compiler16.99s/test0.02s. Ignored probes
  are not passing join evidence;no GUI/native desktop interaction occurs.
- Product/distribution/finishing baseline66/66pass,zero skip/failure/cancel,
  10988.897224ms;source decomposition and full baseline remain unchanged.
- Actual package test FAIL:4total/3pass/one failure,zero skip/cancel,
  29361.210041ms;owning positive case27617.862372ms. Source byte identities,
  bundled Node,full DSH graph,twelve patch checks,doctor,source recomputation
  and registry-only Evolution pass before the finishing-inspector failure.
  The canary comes after that check and is **not reached in this artifact**.
- First error omitted stdout-only typed diagnostics. The verifier now retains
  JSON reason codes/gaps without echoing unstructured child stdout. Diagnostic
  replay remains FAIL:4total/3pass/one failure,zero skip/cancel,26042.314093ms;
  owning case25562.933012ms;`finishing.required-source-unavailable`.
  Both owning handles terminated1 and removed their exact extraction fixtures.
  Neither failure is replaced with an accepted negative/green qualification.

Selected source909files/13066189bytes,source digest
`2d355286e57570bf20003be4ccbea340a749987b7ff6d669e60f162140c368a3`.
DSH523package instances/25509files/224470900bytes/14native files,package-set
`924fe8d60574f53e5b78ce55d2b0f70f9f1ba014a6909cee5f3ef31e212db49a`.
These are source/dependency construction identities,not installed acceptance.

## Failure frontier: incomplete finishing evidence closure

The selected909-file source closure omits17allowlisted finishing dependencies:
all12frozen parent plan/UX sources,Companion's Tauri configuration/Cargo manifest/
Rust bridge/dashboard JavaScript,and Evolution's lifecycle document. The actual
copied finishing CLI therefore refuses before a complete inspection. A current
checkoutPASS40reads/35obligations/11decisions/fiveOPEN is not a packagePASS.
The standalone source tests did not previously exercise that finishing CLI.

Repair the explicit native artifact evidence closure using existing authoritative
files and closed selections;do not copy a whole development checkout,enable the
research component,change frozen parent bytes or repin manifests to hide drift.
Keep this failed77306350-byte artifact immutable as diagnostic evidence;build
and test a distinct successor construction filename after the repair. Existing
headless source-copy DSH canary evidence remains snapshot156,not this archive.

## Native portability finding

Read-only ELF inspection of the freshly built native orb shows required
`GLIBC_2.43` symbols in libc/libm;dashboard maximum is`GLIBC_2.39`.
Orb24342280bytes/SHA`30152189592d484c61a11b4dfd2f88af299ab93858efc010f6e128665926e8f6`;
dashboard12336512bytes/SHA`273a8a030683a828f3ed998c11cac1c6e4e560a90a0b50b9a82eb99ed7b1e5a9`.
The build therefore does not prove support
on older Linux distributions. Existing Debian metadata does not encode this
minimum;native system dependencies are not bundled. Resolve the declared distro/
libc floor and package dependency metadata before qualification. No foreign-OS
or broad Linux portability claim follows from a current-host build.

## Context and exact construction

Native-inline task-session/context-builder14-source selector pack kept the whole
B/O roadmap while selecting actual Cargo features/toolchain/native sources,
shared source composition,manifest-owned dependency copy and owning tests.
Six exact persistent targets;no agents,reusable-sigil experiment or runtime
handoff. Prior implement-all/CAV2-D65 permits source construction/builds and
disposable backend tests,not operational installation.

Request84 carries the unchanged latest goal and prior explicit implementation.
Route`9f83d078d32b364d4c13f5948bc51aac6ee2c7a29613f361025c93760ea71d02`;
context`e636c6e6ef64e778d1a75efca1ced6350a014b0679eda15668d69fc34f802a40`;
effect`b5243050061b4b7901af9639a3aa3d559efc57bb5d7fb7f95d7b2f5f8df8ebad`.
Assessment admissible/native owner-gated,not new authority.

Native/UI pre-build identities unchanged after compilation;final verifier/build/
test SHA-256,relative to Companion:

```text
a373fcd0e5aa762ab47a6516af48c6055f45ea756c9d4fdfde838040788ce0b2 scripts/build-linux.mjs
5c0f277b9ea847eb48c14b991bac7a9f2d44aa918ac3692432df238a639f6053 scripts/verify-linux-runtime-package.mjs
d21242cd14d6e8b8967c83649b460cb956db3e8ab3d7faa1ef799896623ee0ed test/linux-runtime-package.test.mjs
8d5828a25655db937300989e1573cd789954c5c3f72f44be5e3310d09ef8099f src-tauri/Cargo.toml
baf1888c214a4108266af8854aa849b7e0a25f9256799c913a79e4fd0eb8e33e src-tauri/Cargo.lock
6aeeab41bc35efde4e3c2b644a6248f7fc06d24ae30b75c0d33491cbb0c1fa31 src-tauri/build.rs
e355d5950cbc8e03f6fbbcc24622e6524651e8ba5281ee18abeb53c930409b03 src-tauri/src/main.rs
0a24c29da70ddc90b307daaf73f8bf052d655c2de9fe8142f7947b2363af219d src-tauri/tauri.conf.json
222fb3ffd6914e3453e4ab58068bdccfe5e70535a85e92e47ef697255f429c75 src-tauri/capabilities/default.json
f2c7871c9257c92bc176e367dd667619a0d9e1d6780ad9d41fe46150717c14de experiments/native-orb/Cargo.toml
2a400dd1bab3d5e5dc5022320780fde3143d6458fff3717b6c2f220ef9b66da9 experiments/native-orb/Cargo.lock
133ebf673c8b573f53c9f8f8bb70206ad337f4c6d38eebc8d64d1b7a5168ce87 experiments/native-orb/src/main.rs
c70109293d67029abd7bc71bb8d9df32d4f528342b4bd56c4477d884def5c52f ui/app.css
3d883368559351dc1bcdfb5ce0cb03d8fbb55403c5f349b86a92f19257590d1d ui/app.js
d4b20adc0ca61d25f4d4b7eb3d738019f44376235500ff08b38811362cc2ba42 ui/are-companion.svg
53a21dfcbc61f41085f506bf83a1a2ae490fc5d9859edaf897ecc4fa9f316164 ui/dashboard.html
7229d259f7f6082e88fbd69c7e71840757e135e738b005ca0ea3817d2acd1707 ui/dashboard.test.mjs
944195b192afd85f7700902c668e5e9fe1765a1b43fa991d42f4bd88ad8ffd38 ui/orb.css
b5513952bf26a601dadb7c0bdae6274489bbbc3fc69f6c83bdf365e0dc9847d9 ui/orb.html
0f87d6998d5721bcc726c5556ef7b17751ea1a3749734e18791aaf9392f9fc4c ui/orb.js
```


Final post-document regression66/66pass,zero failure/skip/cancel6346.967584ms.
All three unchanged DSH source/static checks pass377/384/385pins,
207/211/211modules,629imports,3277025/3279316/3279316bytes;no repinning.
Twenty native/UI/build/verifier/test identities match the owning note after
compilation (verifier diagnostic hash updated explicitly). Three syntax checks,
tracked whitespace and three untracked source/doc whitespace/local links pass.

Failed package-qualification completionb8c5d7001751971e4c17390d8dcae7ce236f549fdf8458bdffa0033678c1612b;
decision29c8bb117cc00d5a7dd46c67b79d9c7351605aa98916861ff53b46a8854ee9b1;
resultef648a5288a1df56623cf060fa9bc98d3f71b7493c162e692d11f0fda90d8791.
CLIexit2/ok:true/kind:block,`continuation.completion-not-successful`,no selected
next option. This correctly preserves the failed bounded acceptance;neither
whole goal nor package qualification is marked complete. Prior exact source
implementation authority remains,no new effect is granted. The remaining
repair must be assessed at its exact effect boundary before modifying the
native evidence assembler/builders and constructing a distinct artifact.
This is a named source defect with an available in-scope repair,not a missing
user approval or a stopped/blocked whole goal. All owning handles are terminal.

## Open Questions

- Repair the seventeen missing finishing evidence dependencies,then construct
  and verify a distinct native Linux archive. This archive remains failed
  finishing inspection and unqualified;never overwrite its diagnostic bytes.
- Resolve the Linux distro/libc floor and complete native visual/installed
  start,reconnect,recovery,backup,restore,rollback and uninstall acceptance.
- Independently verify a native Windows dependency graph and matching artifact;
  Linux tuple/refusal evidence is not Windows DSH execution.
- Select and measure whole-stack resource budgets;exact GUI/resource questions
  remain unanswered and are not repeated or treated as approval.
- Complete every remaining parent semantic/attribution/recovery/seven UI journey,
  final security and successor qualification;delivery/activation remain separate.

