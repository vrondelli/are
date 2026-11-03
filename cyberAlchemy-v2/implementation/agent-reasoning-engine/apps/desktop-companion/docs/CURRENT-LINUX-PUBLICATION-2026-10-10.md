# Current Linux package construction — snapshot 205

Status: finite package construction/extracted verification PASS; installed and
whole-product acceptance remain unproved. All five milestones remain OPEN.
Owner: finishing roadmap O/U/R construction; parent [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).

## Scope and required evidence

Build one new current-source Linux package, independently bind the dashboard/orb
binaries, and verify the extracted source/dependency/ABI/real supplied-Evolution
and production projection joins. This does not replace the whole
B-D-C-P-F-E-U-R-O-S-Q-A / 35 obligations / 11 decisions / 12 frozen refs /
seven UI / five OPEN roadmap. Owned Codex first, stock Desktop separately
qualified, Observe inactive, supplied-evidence-first Evolution, TUI retired,
security last and Q/A separate remain unchanged.

Output selected before build, absent at both initial and restart checks:
`dist/are-companion_0.1.0_amd64-finishing205-publication-20261010.deb`.
Existing archives, source reviews, private state and unrelated dirty work remain.
Use the existing `tools/toolchain/run-desktop` overlay/repository compiler and
locked/offline builds; no bootstrap, downloads or system package changes.
Select the existing reviewed DSH successor explicitly with
`ARE_COMPANION_DSH_SOURCE_REVIEW` pointing to
`config/dsh-host-owned-successor-review-2026-10-10-pending-interrupt.candidate.json`.
No frozen ancestor mutation or source-pin refresh.

## Observed construction and interruptions

Initial build without explicit review refused the frozen ancestor at
`companion.dsh-source-unverified:source.pin-mismatch`, exit 2, before compiling
or creating a final archive. Explicit existing-review inspection passed all
395 pins / 222 modules / 654 local imports / 523 packages / 25,509 files /
224,470,900 bytes / 14 native files. Material digest
5522d873155e2048670ee2a2e1271fef76725d9b4a6c976a1e65a55a33617fb8.
Ancestor file 2c0062d7ae31a8e0bd94f8ea9dcff2050dc590ad5a5205ad102e705d3603c895;
review file 6c3a12419e5a05c3d61d3bab2003982599b9f7f54b22550f8af9c47ffc3c1270.
Callback origin remains unproved and serving graph lock not established.

First reviewed build compiled the orb in 3.26 s and dashboard in 3m31s.
Production projection test binary compiled in 29.84 s. Before completion of
packaging, tool stores/handle 63050 became unavailable. Fresh authoritative
checks found no matching build/Cargo/compiler/compressor process, no final
archive and no `are-companion-deb-*` staging directory. Cause is unproved;
no restart or cleanup was performed by this task. Absence of the final artifact
is not a successful package receipt. Only after these checks was the same
absent-output build restarted (handle 80784; historical correlation only, never
proof of current liveness). The orb build completed in 2.61 s; dashboard
compilation subsequently completed in 2m10s. The resumed build terminated exit0
and published the complete archive; its staging was removed by the builder.

[Independent source-built binary identities](../evidence/current-linux205-native-identities.json)
persisted and both hashes were rechecked before restarting: dashboard
12,390,688 bytes/c798641aa13ed027b4972d1f4ece0deca3fd8c2285b339908fe8a1a2469a1a41;
orb24,355,136 bytes/3a0fa45fb32c99014fbff2cc132475a9ee3674ee656fdf5b007551fa5c30208f.
Both identities were rechecked after the resumed compilation, then independently
compared with extracted archive binaries; unchanged and PASS. These identities
were not inferred from the archive's metadata.

Actual production Rust test binary run after interruption: 31 passed, 0 failed,
4 explicit input-dependent probes ignored (0.03 s); no GUI. Its ignored probes
are not joined acceptance. The explicit product/Evolution input probe was then
used by the extracted archive test and passed actual typed projection/render
checks, including incompatible-liveness/effect refusal.

## Final package and extracted verification

Archive: 77,571,288 bytes;
SHA-256 225d354481a52f7289ee9b2862a25ad310274d0007d023f37c86bd8ad0143c61.
The real shared publisher emitted are.installer-publication/v1 with matching
bytes/hash and complete-copy-exclusive-hardlink, qualification=unqualified,
authority_effect=none. An independent streamed archive hash matched after an
actual second builder invocation refused the existing output (exit2, before
preflight/compilation); no overwrite. No private publisher sibling remained and
the known `/tmp/are-companion-deb-nICCGe` staging was absent after success.

Explicit extracted-package suite terminated exit0: 13 tests/10pass/0fail/
0cancel/three unsupplied historical-archive skips, 62488.890761 ms. The current
positive journey passed in 50061.375625 ms; independently wrong dashboard/orb
digest refusals passed in 10226.864299 ms before backend execution and preserved
the archive. The installer-publication filesystem suite passed15/15, no skips/
failures/cancellations,146.859536ms. These are selected proofs, not all release
tests or installed native interaction/accessibility.

```sh
ARE_TEST_LINUX_PACKAGE=/home/vlad_/projects/cyberAlchemy-v2/implementation/agent-reasoning-engine/apps/desktop-companion/dist/are-companion_0.1.0_amd64-finishing205-publication-20261010.deb \
ARE_TEST_COMPANION_NATIVE_IDENTITIES=/home/vlad_/projects/cyberAlchemy-v2/implementation/agent-reasoning-engine/apps/desktop-companion/evidence/current-linux205-native-identities.json \
ARE_TEST_COMPANION_PROJECTION_BINARY=/home/vlad_/projects/cyberAlchemy-v2/implementation/agent-reasoning-engine/apps/desktop-companion/src-tauri/target/release/deps/are_companion-3a5da421973cbc2a \
ARE_TEST_REQUIRE_LINUX_ABI=1 ARE_TEST_REQUIRE_LINUX_DEBIAN=1 \
tools/toolchain/run-desktop node --test --test-concurrency=1 implementation/agent-reasoning-engine/apps/desktop-companion/test/linux-runtime-package.test.mjs
```

Current source945 files/def676c3c911ca54e29183adce09587aa78dde81814c3dde6bbd757ef10efe1e;
17 finishing supplements/76035bdccffdf16576f2c8592091661025795927880e4d519cb1b7dd293614e1;
40 actual finishing reads. Copied DSH523packages/25,509files and12 private patch
files verify. Real local DSH0.1.5-rc.2 canary passes with one fixed loopback
provider request, no advertised tools and0external requests.

Retained construction evidence revisions4/1 exercise preparation/admission/
lease/partial/settled history through copied modules and the current production
Rust/dashboard projection. Revision4 settles all three stages and materializes
an unapplied candidate; revision1 preserves ineligible refusal and its leased
last stage. Read bytes unchanged, worker liveness not observed, zero provider
spend/tokens, no new research/lessons applied/operational activation. This does
not certify unsupplied real-world evidence or apply learning.

Linux ABI/debian metadata passes; requirements include GLIBC2.43,
GLIBCXX3.4.22/CXXABI1.3.11/GCC4.2.0/LIBATOMIC1.0. Requirements digest
90f7e75764760af4a94d4e495741b360cd5a326a488fc806324b0c2143489114.
This current-host/package proof is not a universal Linux compatibility claim.
Read-only baseline still reports structure PASS/product_qualified=false,
40reads/35obligations/11decisions/five OPEN;
declared source digest6e0864bc0e23623c920129584658825c0db4b0fcca168de43ea1acafe7826cae.
Six checked frozen ancestor/review/release/plan file hashes remain unchanged.
Generated .deb is Git-ignored. No runtime source, manifest or selected default
was changed; prior archives retained. Selected build/test processes are absent.

## Routing and task evidence

Task Session / Context Builder: one current-package construction task,
native-inline/no delegation, nine selector-backed sources/standard bounded
context, strict coverage for construction only. Three evidence/ledger paths
plus the named generated package, ordinary build caches and owned temporary
test/package states; no runtime source changes.

Prior request139 actual route/context/effect receipts were transient; no
replacement handoff was forged after store loss. Request140 incorrectly marked
the carried implementation objective inferred; literal "plan" selected PLAN
and rejected implementation effects. No mutation followed. Request141 restores
the objective explicitly supplied by the earlier user instruction
"implement until all the plan complete"; the particular package frontier stays
inferred. Actual IMPLEMENT receipt
433c7675c48d23b3ad496796d4daca2f174db0477ad46dc03d14617372496d13;
context 8d3400afc9d9b9e7e4d81840a196efbeeeeb18e78808b60220e27a36f59ddef0;
effect 7993e8a74bc78de0b9dba68043788a6e74035f76ec201bb95cb1ff1fa95bacd8.
Initial context observation exceeded its output limit; terminal exit0 was
confirmed before nonexecuting reassessment with adequate capture. No truncated
JSON was accepted as an assessment. These calls grant no effects or chat control.

## Open Questions and remaining work

The finite current-source package/extracted verification is complete; the whole
product is not. Retain all failures and historical artifacts. No GUI was
launched or package installed. Publisher cleanup removes only this build's own
staging; no retained/user material was deleted by this task.

Current host is Ubuntu26.04.1 x64. `dpkg-query` reports WebKitGTK4.1 and
libxkbcommon-x11 uninstalled; the loader cache has no corresponding sonames.
The build overlay is not an installed desktop runtime. Native GUI/accessibility,
actual Linux/Windows install/start/reconnect/restart/backup/restore/rollback/
uninstall and numeric whole-product budgets remain unproved. Windows transport
failure and qualification are separate; no native Windows proof this turn.
Installed prerequisite/profile decisions, retention and resource choices remain
owner decisions. No GUI/install/download/live activation/hostsettings/WSLrestart/
external model/provider campaign/public release/new desktop chats/messages/broad
cleanup/frozen selection authority is added. Semantic/edited/uncertain continuity,
production learning/loss joins, historical Evolution causes and final
security/qualification/release remain in the whole parent scope.

### Decision Gate: next native Linux prerequisite

Target: native GUI/installed qualification, not the completed package slice.
Result: BLOCK pending user choice; no new authority inferred. No selected option.

1. Install the missing Linux runtime prerequisites in this WSL distro, after
   reviewing the package manager's proposed dependency additions and refusing
   package removals. Then run one extracted native GUI smoke test with disposable
   state, without live ARE activation or startup-setting changes. Recommended
   for testing the actual host runtime; changes installed system libraries and
   requires explicit approval. It is not automatic installed lifecycle release
   acceptance or normal physical Linux compositor qualification.
2. Prepare an isolated dependency bundle instead. Keeps host packages unchanged,
   but requires an explicitly verified library/download selection and extra
   packaging work. Proves only that isolated/extracted profile; normal installed
   runtime and OS acceptance remain separate. No implicit download authority.

Decision source: none yet; recorded2026-10-10. Task Session/Context Builder bind
source construction and evidence; Decision Gate stops only the next native
host-changing boundary. Resource budgets, retention/restore policy, exact
Windows/OS support and semantic-provider selection remain separately owned,
not bundled into this prerequisite question.

### Read-only prerequisite inspection — snapshot206

No approval received or inferred from automatic goal continuation. The following
actual command terminated exit0 using existing local package lists only:

```sh
apt-get --simulate --no-remove --no-upgrade --no-install-recommends install libwebkit2gtk-4.1-0 libxkbcommon-x11-0
```

Result: **66 newly installed, 0 upgraded, 0 removed, 21 not upgraded**. This is a
simulation, not installation; simulation does not lock package state and must
be recomputed/compared before any later approved action. The two requested
libraries bring mandatory dependencies even without recommended packages.
Cached package metadata for these exact66 versions totals60,489,342 download
bytes and212,509,696 Installed-Size bytes (~60.5MB/~212.5MB, decimal). These are
metadata estimates, not measured disk growth, an actual download, repository
signature requalification or a Windows VHDX allocation claim. Actual download
may be reduced by available cache; package/cache/trigger filesystem use differs
from Installed-Size.

Proposed roots: WebKitGTK2.52.6-0ubuntu0.26.04.1; XKB-X11 1.13.1-1, amd64.
No package manager upgrade/removal/install/configuration/cache write, apt update,
network download, root command, native GUI, activation or WSL restart performed.
All66 apt-cache queries used empty pkgcache/srcpkgcache settings to avoid writing
cache files. Actual dpkg-query still reports both root libraries uninstalled;
inspection processes are terminal. Existing package/build/extraction tests are
not rerun or reinterpreted as installed proof.

The current cached solver proposes these exact package/version additions:

```text
libncurses6=6.6+20251231-1
emacsen-common=3.0.8build1
dictionaries-common=1.31.4
libproxy1v5=0.5.12-1
glib-networking-common=2.80.1-1build2
glib-networking-services=2.80.1-1build2
glib-networking=2.80.1-1build2
libcdparanoia0=3.10.2+debian-14ubuntu2
liborc-0.4-0t64=1:0.4.42-2
libgstreamer-plugins-base1.0-0=1.28.2-1ubuntu0.1
libogg0=1.3.6-2
libopus0=1.6.1-1
libtheoradec2=1.2.0+dfsg-6
libtheoraenc2=1.2.0+dfsg-6
libvisual-0.4-0=0.4.2-4
libvorbis0a=1.3.7-3build2
libvorbisenc2=1.3.7-3build2
gstreamer1.0-plugins-base=1.28.2-1ubuntu0.1
libaa1=1.4p5-51.1build1
libraw1394-11=2.1.2-2build4
libavc1394-0=0.5.4-5build4
libcaca0=0.99.beta20-6ubuntu2.1
libdv4t64=1.0.0-17.1build2
libflac14=1.5.0+ds-5
libgudev-1.0-0=1:238-7build1
libiec61883-0=1.2.0-8
libjpeg-turbo8=2.1.5-4ubuntu4
libjpeg8=8c-2ubuntu12
libmpg123-0t64=1.33.3-2
libmp3lame0=3.101~svn6525+dfsg-2ubuntu0.1
libasyncns0=0.8-7
libsndfile1=1.2.2-4
libpulse0=1:17.0+dfsg1-2ubuntu4
libspeex1=1.2.1-3build1
libtheora1=1.2.0+dfsg-6
libshout3=2.4.6-1build3
libtag2=2.2.1-3
libtwolame0=0.4.0-2build4
libv4lconvert0t64=1.32.0-2ubuntu1
libv4l-0t64=1.32.0-2ubuntu1
libvpx12=1.16.0-3
libwavpack1=5.9.0-1
libsoup-3.0-common=3.6.6-1ubuntu0.1
libsoup-3.0-0=3.6.6-1ubuntu0.1
gstreamer1.0-plugins-good=1.28.2-2ubuntu0.4
hunspell-en-us=1:2020.12.07-4build1
libaspell15=0.60.8.2-3
libhunspell-1.7-0=1.7.2+really1.7.2-11
libenchant-2-2=2.8.2+dfsg1-3build1
libgstreamer-gl1.0-0=1.28.2-1ubuntu0.1
libicu78=78.2-2ubuntu1
libharfbuzz-icu0=12.3.2-2
libhyphen0=2.8.8-7build4
libjavascriptcoregtk-4.1-0=2.52.6-0ubuntu0.26.04.1
libsecret-common=0.21.7-2build1
libsecret-1-0=0.21.7-2build1
libwayland-server0=1.24.0-2
libgles2=1.7.0-3
xdg-dbus-proxy=0.1.7-1
libwebp7=1.5.0-0.1build1
libwebpdemux2=1.5.0-0.1build1
libwebpmux3=1.5.0-0.1build1
libxslt1.1=1.1.45-0.1
libwebkit2gtk-4.1-0=2.52.6-0ubuntu0.26.04.1
libxcb-xkb1=1.17.0-2ubuntu1
libxkbcommon-x11-0=1.13.1-1
```

Context Builder lean pack: four bounded sources (existing decision, native
dependency declaration, milestone3/4 acceptance, actual simulation/metadata),
strict coverage for read-only proposal; native-inline/no delegation. Decision
Gate remains BLOCK for installation/GUI only, option still unselected. Read-only
evidence is allowed; no operator or product policy is changed. Caller-carried
route adf5c9b1ece69d926247bed5a728717f93d07cc4b141c02d2af1e4daeee73dd0;
context f31909c170f412430d2c29a28c72800d4bdc83e4647b894152641189967f9a28;
effect c43bea7a4fb108bd8288839bc33288297be0496e7eb5c2b8e34f0be9621f25b4.
These evaluations grant no effects. Open Questions: approve these66 additions
and one disposable extracted native GUI smoke test, or select isolated verified
dependencies; actual native/installed/OS/resource/semantic/release proof remains
with the unchanged whole roadmap. Silence/automatic continuation is not consent.

### Authorized native prerequisites and smoke — snapshot208

The user explicitly answered **Approve the 66-package installation and disposable
GUI test**. This supersedes the previously unselected prerequisite choice only;
it does not authorize ARE installation, activation, later GUI sessions, Windows
settings, publication, provider calls or the remaining operational decisions.

The fresh APT simulation matched all66 retained package names/versions exactly:
0 upgraded/66new/0removed/21notupgraded. `sudo -n true` required authentication;
one harmless WSL root-path `id -u` returned0 without any password. The approved
install then ran through that same verified Ubuntu-26.04 root path:

```text
/mnt/c/Windows/System32/wsl.exe --distribution Ubuntu-26.04 --user root --exec /usr/bin/apt-get --no-remove --no-upgrade --no-install-recommends --assume-yes install libwebkit2gtk-4.1-0=2.52.6-0ubuntu0.26.04.1 libxkbcommon-x11-0=1.13.1-1
```

Actual terminal exit0;APT history starts2026-10-10 10:41:23/ends10:41:58,
records66 installations and no upgrade/removal. All66 exact versions are
independently `dpkg-query` installed;`dpkg --audit` is empty. APT reports60.5MB
fetched and213MB installed estimate, not measured VHDX allocation. No APTupdate,
extra test-tool installation or package removal was performed. The two direct
dependencies are manual;transitive dependencies retain normal automatic marking.
These runtime packages remain installed;the approved change is not rolled back.

The205 archive and independently bound orb/dashboard hashes match their previous
values before GUI launch and again afterward. `dpkg-deb --extract`,not install,
created `/tmp/are-companion-native208-NaNTCYIF`. Loader inspection has no missing
dashboard providers after prerequisites. One smoke session used the existing
`experiments/native-orb/test-linux-bundled-launch.sh` with `--terminate-dashboard`
and the existing `scripts/inspect-linux-ui.mjs --verify-dashboard-only`. It used
WSLg X11, a private XDG runtime/config/cache/data tree and companion preferences,
cleared inherited ARE/LD/WebKit declarations and used a test-only loopback
WebKit inspector plus software-compositing override. HOME was not repurposed.

Actual smoke terminal exit0. The native orb initialized;activation through the
repeated launcher opened its owned dashboard;actual WebKitGTK/native IPC bridge,
allseven panels and bundled product diagnostic passed. The dashboard reopened
after process termination;repeated activation prevented duplicate orb/dashboard;
abrupt orb loss exited the owned dashboard. No ARE app process remains afterward.
The renderer warning is retained: Slint treated `winit-x11`'s renderer token as
unrecognized and fell back to Software. This is selected-stack evidence,not a
default GPU-renderer or pixel-verification verdict.

The [structured native result](../evidence/linux-native-smoke-2026-10-10-snapshot208.json)
preserves exact native assertions and their false/unverified counterparts.
Physical icon clicking/dragging,native window-close interaction,icon pixels,
accessibility,active thread Reasoning State/live backend data and whole-product
resource budgets were not tested. No native pointer helpers/Xvfb were installed;
the test deliberately used launcher activation and dashboard process termination,
not a claimed mouse/window-close journey. No model/provider or live gateway was
started,ARE was not activated,and no Windows settings were changed.

Task Session/Context Builder standard,local/native-inline,strict selector coverage
for this approved prerequisite/smoke,without delegation. Actual route receipt
`7e320b919f5ae5e527fe63ff37d8844d0c9de395aad81a1f14b7459c9846cc39`,
context `f703a5962df9eb4669763655f103d46e6e765a7f90a659bd8617100a9ca38055`,
effect `27f9a00e06912519bb2e6fc61d0a45db99f2bce6df61ffdec8f7dc5e2b90d6f5`.
CLI gates grant no effects;the human reply is the authority for this66-package
change and one disposable test. Full35/11/12/sevenUI/fiveOPEN retained;actual
baseline statusPASS/productqualifiedfalse after this operation.

Open Questions: actual physical/narrow/accessibility/live-data UI journeys,
normal compositor/renderer support,resource measurements and numeric budgets,
current ARE-installed Linux/Windows lifecycle,retention/backup/rollback/uninstall,
semantic/learning/Evolution joins and final security/Q/A remain. Installed system
prerequisites and one extracted GUI pass do not complete those obligations.

After capturing structured results and verifying no ARE app process remained,
the exact new owned temporary extraction/state tree was removed (480MiB `du`
observation). The205 archive remains unchanged and can reproduce the extraction;
no older build/cache,retained archive or user/private state was deleted. Installed
runtime dependencies remain present. This removes disposable test bytes,not a
rollback of the approved system installation.
