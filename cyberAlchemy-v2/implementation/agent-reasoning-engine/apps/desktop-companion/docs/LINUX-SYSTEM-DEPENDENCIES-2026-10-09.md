# Linux system-library dependencies — 2026-10-09

Status: snapshot162 source and extracted-package construction evidence;
not installed, distro-qualified, product-approved or activated.
Parent: [whole finishing ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).
Predecessor: [v1 ABI packaging evidence](LINUX-ABI-PACKAGING-2026-10-09.md).

## Gap and implementation

The v1 inspector measured glibc but omitted Node's `LIBATOMIC_1.0` need and
declared no direct `libatomic1` dependency. WebKit indirectly depended on it;
that did not constitute independently derived coverage for all bundled ELF.
The v1 report explicitly left non-glibc package floors unqualified.

[The v2 inspector](../scripts/linux-runtime-requirements.mjs) retains ELF hashes,
foreign-asset inventory and measured ABI needs, adds LIBATOMIC, and resolves
every unbundled system SONAME through [local Debian metadata](../scripts/linux-debian-dependencies.mjs).
It reads bounded installed `amd64.shlibs` metadata and the existing desktop lock's
188 cached archives, checking archive size/hash before reading control data.
No archive scripts execute; no package is installed, downloaded or bootstrapped.
Installed provider identities/versions and selected metadata hashes are recorded.
Cached providers additionally bind archive identity and exact lock bytes.

Versioned shlibs supplies conservative package floors. Bare shlibs uses the
observed provider package version, not a guessed ABI-marker minimum. Thus the
current GCC/C++/atomic floors are conservatively `16-20260322-1ubuntu1`, and
JavaScriptCore uses `2.52.6-0ubuntu0.26.04.1`. These are not optimal minimums or
claims that earlier versions cannot work. Debian epoch-aware comparison merges
multiple SONAME requirements owned by one package. Missing/ambiguous providers,
unsupported dependency grammar and mismatched cache identities refuse.

The existing builder's default inspection now emits
`are.companion-linux-runtime-requirements/v2` and writes its derived dependencies
into control and receipt. All22 actual system SONAMEs resolve to13 versioned
package dependencies. Four existing explicit window-system/dlopen declarations
remain separately labelled: libwayland-client0, libx11-6, libxkbcommon-x11-0 and
libxkbcommon0. They are not falsely represented as ELF-derived or qualified.

[The verifier](../scripts/verify-linux-runtime-package.mjs) recomputes the schema
actually carried by the archive. Historical v1 proof stays v1; explicit
`require_debian_library_dependencies: true` refuses it. Unknown schemas refuse.
Current v2 receipt/control are checked before archived JavaScript runs.

This bounded implementation is not a full dpkg-shlibdeps/symbol-minimum solver.
That tool and its Perl modules are absent locally. The distinction follows
[Debian shared-library policy](https://www.debian.org/doc/debian-policy/ch-sharedlibs.html)
and [dpkg-shlibdeps documentation](https://manpages.debian.org/trixie/dpkg-dev/dpkg-shlibdeps.1.en.html).
Host-library transitive closure, dynamic loading, provider symbol satisfaction,
installation and distro support still need separate evidence. Metadata changes
can invalidate independent replay on another host; that is visible currentness
drift, not permission to repin an old archive or relabel it compatible.

## Actual artifact and checks

Distinct offline-built prototype:
[snapshot162 archive](../dist/are-companion_0.1.0_amd64-finishing162-dependencies-20261009.deb),
77423626 bytes, SHA256
`ef2df577605773d0721a544e7420fd7313cf0bf7af2dd9a447444765fec59ca5`.
Orb cached build2.17s; dashboard locked/offline rebuild1m06s. Final exposure
remains exclusive after staging completes. Initial caller invocation mistakenly
used `--output`; it refused before building. The documented positional argument
then succeeded. No builder/source workaround, overwrite or installation occurred.

Actual extracted v2 receipt digest:
`4a59ef3c1a21e81973bf79a9d85a012357d7ee880189326ed711f6a482523e01`.
12 selected ELF/3 foreign assets; maximum needs GLIBC2.43, GLIBCXX3.4.22,
CXXABI1.3.11, GCC4.2.0 and LIBATOMIC1.0. Primary native executable bytes/hashes
are identical to snapshot161. All22 system-library records retain provenance.

[Package checks](../test/linux-runtime-package.test.mjs),
[ABI checks](../test/linux-runtime-requirements.test.mjs) and
[metadata checks](../test/linux-debian-dependencies.test.mjs): **17/17 pass**,
no failures/skips/cancellations,125929.440657ms; actual positive101464.56446ms.
Run with explicit current162 archive, retained157 failed archive,158 pre-ABI,
160b v1 ABI, actual production Rust probe, and both strict selectors:
`ARE_TEST_REQUIRE_LINUX_ABI=1` and `ARE_TEST_REQUIRE_LINUX_DEBIAN=1`.

Actual v2 execution joins bundled source/dependency receipts, full40 finishing
reads,35 obligations/11 decisions/five OPEN milestones, doctor and local DSH.
One scripted local canary request/zero advertised tools/zero external requests.
Explicit retained supplied fixtures settle three supported stages; negative
evidence retains two settlements and refuses retention. Eighteen owning readings
pass the production Rust projection and shipped JS guard/renderer; four false
liveness/application claims refuse. This is not browser layout/native GUI proof.
Registry remains disabled/Off; Observe selection inactive; no lessons applied,
new research, experiments, external campaign or activation.

The retained160b archive separately passes its v1 recomputation, digest
`dcbb3cec5285bc7f1449f3ec2d976235231420be899e05713162ddb6e22671b0`,40 reads;
strict v2 selection refuses it as `package.debian-requirements-missing`.
Exact hashes of all retained archives stay unchanged.
Packaging/supplement/supplied-evidence regressions:11 pass/one explicitly
native-Windows-only skip/zero failures,96318.471424ms. That skip is not Windows
qualification. Earlier focused metadata/ABI9/9 also passed; do not sum duplicate
executions into a larger unique coverage claim.

Generic909 source digest stays2d355286e57570bf20003be4ccbea340a749987b7ff6d669e60f162140c368a3;
whole40-read digest stays884c8061e02256740039f60a8d0e944920e4f5228d3af39f47d2c3cae6d6e727.
Frozen parent12 selection bytes are unchanged. No source graph repins, unrelated
Auth/router/benchmark edits, publication, shared GUI or global settings changes.

## Open Questions and next frontier

- Prove actual provider symbols and the transitive/dlopen host closure; derive
  or remove explicit window-system declarations from owning implementation.
- Choose and qualify portable distribution/version targets and whole-product
  resource budgets; the present glibc2.43 artifact is not universal Linux support.
- Independently qualify native Windows graph/artifact; never relabel Linux pins.
- Complete installed lifecycle and native visual/interaction/resource evidence
  under their exact operational authority. Pending GUI choices remain pending.
- Retain the parent B/D/C/P/F/E/U/R/O/S/Q/A roadmap,35/11/12/seven destinations and
  five OPEN milestones. Source construction is neither Q acceptance nor A delivery.

Task-session/context-builder influenced the bounded metadata/ABI/archive scope,
negative evidence and informational join. Native-inline; no handoff/delegation;
reusable-sigil experiment not applicable. Full goal remains active.
