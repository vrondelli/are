# Linux native ABI packaging — 2026-10-09

Status: source construction and disposable checks; not installed or release qualified.
Parent scope: [whole finishing ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).
Current successor: [snapshot162 system-library metadata](LINUX-SYSTEM-DEPENDENCIES-2026-10-09.md)
adds conservative v2 package floors/LIBATOMIC coverage. The v1 results below
remain historical proof, not current dependency or installed qualification.

## Gap and implementation

The current native orb requires GLIBC 2.43, whereas the earlier Debian control
declared no libc minimum. Counting fourteen `.node` files in the pinned DSH
package set also missed extensionless executables and the bundled libvips `.so`.
That count remains a package inventory field, not a complete native ABI inventory.

[The inspector](../scripts/linux-runtime-requirements.mjs) reads ELF headers and
bounded `readelf` metadata without executing inspected files. Numeric version
needs, not exported version definitions, determine the bundled glibc floor.
The report hashes selected ELF assets, inventories foreign architecture/musl
assets without qualifying them, identifies bundled SONAME providers and reports
remaining system SONAMEs. Unknown ABI names and redirected/special files refuse.
The three primary native binaries must be present and have measured GLIBC needs.

[The Linux builder](../scripts/build-linux.mjs) now puts this receipt in
`runtime-bundle.json`, declares the measured `libc6` minimum and explicit GCC/C++
runtime packages, and prints the same dependencies. Compression finishes inside
build staging. A complete copy beside the selected output is then hard-linked
exclusively into the final path; neither compression nor copy exposes a partial
final archive, and existing outputs are never replaced. Abnormal termination can
leave owning temporary staging; this is not automatic cleanup authorization.

[The archive verifier](../scripts/verify-linux-runtime-package.mjs) recomputes
the receipt from extracted bytes and checks Debian control and host glibc before
executing archived JavaScript. A supplied receipt is always checked. Explicit
`require_linux_runtime_requirements: true` refuses historical packages without
it; legacy absence otherwise returns null, not successful ABI qualification.

This is not a complete Debian symbols/shlibs implementation or host-library
transitive closure. Non-glibc package version floors remain explicitly
`unqualified`; dynamic loading, distro support and installed acceptance remain
open. Background: [readelf documentation](https://sourceware.org/binutils/docs/binutils/readelf.html)
and [Debian shared-library dependency policy](https://www.debian.org/doc/debian-policy/ch-sharedlibs.html).

## Current evidence and failures

- Focused ABI/package source checks: nine passed, zero failed, three artifact
  checks skipped because exact artifacts were not supplied in that source run.
- Product/distribution/finishing/supplement regressions: 70/70 passed.
- Separately supplied immutable snapshot158 archive: new strict ABI boundary
  correctly rejects its missing receipt; one physical archive test passed.
- Two early scanner-fixture failures came from `/usr/bin/true` being a symlink
  and Node's recursive-copy behavior. Copying the resolved regular fixture file
  repaired the test; all five focused ABI tests then passed. No inspected binary
  was executed by those scanner tests.
- Original snapshot160 build handle disappeared after cached native compilation.
  Read-only process lookup found no matching builder/compressor; its output was
  only 524 bytes with `debian-binary` and `control.tar.zst`, no data archive.
  SHA-256: `91770a23b14d8ec7de1652da5d675b019ddd5630e7e70fb477025d9713ec5760`.
  This is retained failed evidence, not a usable installer or successful build.
- Distinct snapshot160b replacement completed with build exit0 and independently
  passed the strict ABI/package and supplied-evidence tests described below.
  Initial failed160archive remains unchanged;this success does not repair it.

Retained snapshot157 and158 archive hashes were rechecked unchanged. The whole
inspection retains forty source readings,35 obligations,11 decisions and five
open milestones; the frozen parent roadmap remains unchanged. No activation,
lesson application, research/experiment launch, GUI, installation, provider
request, publication, signing, or native Windows qualification occurred.

## Follow-up verification

The same replacement build handle83673 completed the orb's offline release
compile in5m25s and dashboard in7m38s,then assembled the archive and terminated0.
The previously recorded debug read-projection executable was absent on disk;
historical tests were not used as proof of a currently available probe. Exact
handle20952 rebuilt the existing production projector test in the release profile
with the pinned offline toolchain,queued behind the dashboard build lock,and
terminated0. Ordinary headless Rust checks:31passed,four explicit probes ignored,
zero failures. The actual replacement test executable is
`src-tauri/target/release/deps/are_companion-3a5da421973cbc2a`,2211408bytes,
SHA8502b6976425644b2ac74363e1ded26b8787c20da03a42695fbc0dd605024127.
Neither process launched a native GUI.

Fresh ABI plus supplied-evidence lifecycle suites:8/8passed,zero failures/skips,
36818.629889ms. Actual whole inspector again retains40reads/35obligations/11choices,
fiveOPEN,product_qualified:false;generic909-file digest2d355286e57570bf20003be4ccbea340a749987b7ff6d669e60f162140c368a3
and finishing digest884c8061e02256740039f60a8d0e944920e4f5228d3af39f47d2c3cae6d6e727
remain unchanged.

All three unchanged DSH graph pin/static-import checks pass:377/384/385pins,
207/211/211modules and629local imports each. A first read-only diagnostic used
the wrong DSH package locator and refused resolution; replaying the owning
helper's actual `@deepseek-ai/dsh/package.json` locator repaired only the caller,
not any source or pin. Callback origin remains unproved and serving graph lock
not established. Those source-only checks do not replace operational proof.

## Snapshot161 completed archive composition

Artifact:[distinct Linux prototype](../dist/are-companion_0.1.0_amd64-finishing160b-abi-20261009.deb),
77420830bytes,SHA487fba7141834d98f9accb6a3768cf2bd96cd6fb34903577f39d62e95aacd63b.
Its ABI receipt hashes twelve selected ELF assets and inventories three foreign
ELF assets. This includes the previously overlooked bundled module-port binding
executable,not just the three primary binaries and DSH dependencies. Maximum
needs:GLIBC2.43,GLIBCXX3.4.22,CXXABI1.3.11,GCC4.2.0;
receipt digestdcbb3cec5285bc7f1449f3ec2d976235231420be899e05713162ddb6e22671b0.
The extracted bytes independently reproduce that receipt and exact Debian
dependencies. The dashboard,orb and bundledNode hashes match the retained build.
During compression,the incomplete524-byte staged archive existed while the final
output was absent;the final path appeared only after completion. This physically
exercises the repaired partial-output boundary,not only a source assertion.

Exact artifact tests handle87271 terminated0:12/12passed,no skips/failures or
cancellations,64682.986071ms. Positive archive case47193.36738ms. The failed157
archive refuses its missing finishing sources;the pre-ABI158archive refuses the
new receipt requirement. Supplied supported evidence settles three stages,
negative evidence preserves its assessment and refuses retention,with restart/
recovery and read invariance. Eighteen actual observations pass the production
Rust projector plus shipped JS guard/renderer;four false liveness/application
claims refuse through22explicit probe executions. No live worker or applied
efficacy is inferred. Ordinary Evolution remains disabled and no lesson applied.
The local scripted DSH canary returns one response,advertises zero tools and
makes zero external provider requests. Supplied evidence launches no new research
or experiments. Extracted verification is not browser layout/native GUI/installed
acceptance or release approval. All owning handles are terminal.

## Open Questions

- Qualify the actual installed lifecycle and native visual/interaction behavior
  separately from the completed extracted archive/projection evidence.
- Qualify the successor's conservative non-glibc package floors and actual
  dynamic/transitive host dependencies on chosen supported distributions.
- Decide supported OS/version and whole-product resource budgets; native GUI
  and installed lifecycle evidence remain separate outstanding frontiers.
- Supply an independently verified native Windows dependency graph and artifact;
  do not relabel the Linux graph or claim universal OS support.
