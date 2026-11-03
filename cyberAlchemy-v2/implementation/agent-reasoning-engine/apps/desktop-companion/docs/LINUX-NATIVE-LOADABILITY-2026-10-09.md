# Linux native loadability — 2026-10-09

Status: snapshot163 source/diagnostic evidence; native readiness **incomplete**.
Parent: [whole finishing ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).
Predecessor: [system-library package metadata](LINUX-SYSTEM-DEPENDENCIES-2026-10-09.md).

## Actual gaps

The uninstalled snapshot162 dashboard cannot resolve `libwebkit2gtk-4.1.so.0`
using normal host paths. The explicit desktop build overlay resolves its
load-time dependency graph. Passing archived backend/Node tests did not establish
native dashboard startup on the normal host.

The enabled X11 orb backend additionally needs `libxkbcommon-x11.so.0` at runtime.
It is absent from both host and overlay and invisible in the orb's DT_NEEDED
table. The existing installer dependency must therefore stay; removing it based
on an ELF-only scan would be incorrect. These findings do not prove an installed
package's dependencies are broken: the package has not been installed.

Source evidence: [orb feature selection](../experiments/native-orb/Cargo.toml)
and [locked dependency versions](../experiments/native-orb/Cargo.lock): winit
0.30.13, xkbcommon-dl0.4.2, x11-dl2.21.0 and wayland-sys0.31.11. Selected local
Cargo source files were compared byte-for-byte with existing cached `.crate`
archives; archive SHA256 matches each owning Cargo.lock checksum. No network
lookup, dependency patch/download or installation was performed.

Local cache selectors, under
`/home/vlad_/.cargo/registry/src/index.crates.io-1949cf8c6b5b557f/`:

- `winit-0.30.13/src/platform_impl/linux/common/xkb/mod.rs`: X11 handle/from_x11_xkb,
  SHA4ae8efa819657fa6cd8c38543f8638d7c7c67af18ff3a8b871919252d87c2400.
- `xkbcommon-dl-0.4.2/src/x11.rs`: open_with_sonames and required X11 keyboard functions,
  SHA7df4c70ca277d025923926d76bfe4a01cc65ca398886af538bd245f4bbe1ae0a.
- `xkbcommon-dl-0.4.2/src/lib.rs`: base/compose sonames,
  SHA0b41b9c6b2989bb8bcdfff879685edafc50d860d888d0462d209831013a7754a.
- `x11-dl-2.21.0/src/xlib_xcb.rs`: Xlib/XCB bridge symbols,
  SHA715e1f6316fe850b91f52040377c90a104b9c4fa1898bcc6fad2a299487a5d9b.
- `x11-dl-2.21.0/src/xlib.rs`: Xlib sonames,
  SHA0586eae7707caf3cc5f7ed9fba5fa1fbaeec8bb73c88acafcb0570c1a863af0d.
- `wayland-sys-0.31.11/src/client.rs`: client sonames,
  SHA710cf2eef09b2a51998c110a8e23ce211bd8b1293042ef89933ad39047931180.

Initial assumed `.cargo-checksum.json` files are absent; that lookup failed and
did not become fabricated provenance. Existing crate archives supplied actual
byte comparison. A web documentation lookup also failed; installed glibc's own
`--help` supplied the exact `--list`/`--library-path` operation contract.

## Implemented diagnostic

[Native loadability module/operator CLI](../scripts/linux-native-loadability.mjs)
requires independently supplied artifact SHA256 before invoking the host loader
in `--list` mode. It does not invoke application entry points, create a window,
install, connect a session or activate ARE. Hashes supplied by callers are
integrity evidence, not authentication or permission. Only trusted artifacts
belong in this operation; it is not an arbitrary untrusted-ELF execution sandbox.

Inherited `LD_*` variables are ignored. Library paths are explicit; there is no
silent build-overlay fallback. Nonempty host preload and audited/filter target
ELFs refuse. The diagnostic hashes actual canonical providers, checks transitive
strong dynamic-symbol export presence (including version/default distinctions),
and reports weak imports separately. It checks selected X11/Wayland keyboard,
display and bridge symbols independently of load-time dependencies.

This proves symbol presence, not relocation, IFUNC execution, symbol ABI behavior,
all dlopen APIs/plugins, display availability, browser rendering or GUI readiness.
Three primary binaries are inspected; all bundled addon execution contexts remain
a separate frontier. `status: pass` would mean only the selected diagnostic
checks passed. Qualification stays unqualified and installed acceptance unproved.
The selected window probes do not represent every X11/Wayland API declared by
the upstream crates.

Limits: up to16 independently bound targets/16 explicit library paths/32 selected
window libraries,256 memoized provider tables; ELF256MiB/symbol output8MiB,
200000 symbols per table. Diagnostic deadline60seconds, per command at most10s.
CLI JSON stdin is at most65536 bytes/10seconds; these are internal diagnostic
ceilings, not selected whole-product resource budgets.

CLI receives one JSON object on stdin with `executables:[{path,sha256}]`, optional
`library_paths` and optional `window_libraries`. Expected hashes must come from
outside an archive's self-asserted sidecar. Exit0 means selected checks pass;
exit3 means readiness incomplete; exit2 is invalid input/tool/identity refusal.
Unknown input effects/arguments are rejected. API imports use the same checks.

## Verified result

[Tests](../test/linux-native-loadability.test.mjs) unpack the exact independently
hash-bound snapshot162 archive into an owning disposable directory and verify
its three primary binary hashes before inspection. No archived JS is executed.
Archive77423626bytes/SHAef2df577605773d0721a544e7420fd7313cf0bf7af2dd9a447444765fec59ca5
remains unchanged; own extraction directories are removed after inspection.

Normal host: dashboard refuses missing WebKit; orb and Node have respectively
12/8 resolved providers and530/933 strong symbol requirements satisfied.
Explicit overlay: dashboard resolves123 providers and23892 strong requirements;
orb/Node counts remain530/933. Weak imports553/52/50 are reported, not required
as strong exports. No missing strong symbols in these observed graphs. In both
profiles selected X11 keyboard library is absent; all four other selected window
probes have exports present. Thus both profiles correctly remain **incomplete**.

Final actual native/ABI/metadata run56302:14/14pass,zero failures/skips/cancellations,
23618.038502ms; actual archive case22673.181095ms. Earlier14/14 run also passed
before adding diagnostic deadlines. Initial parser tests failed on canonical
interpreter mappings and readelf's trailing empty symbol row; both repaired with
regressions,not hidden or counted as successful tests. Separate earlier actual
native run4/4pass is duplicate scope,not additional unique coverage.

Per-run digest binds canonical/owning extraction paths and provider bytes, not
a portable archive identity. Final profiles: normal73b226e89928919a0087604f626d71139a9939f7e4cbd1dbe33a5d470bcffd22;
overlayef221a2197b17ca4caded5f87e5472d6e075a5d58181eb0f88b764a1d3888817.

## Concurrent source currentness and Open Questions

Current whole inspection still reads40 sources/35 obligations/11 decisions/five
OPEN milestones,product_qualifiedfalse. It now reports source digest
c17fe47a7f28c5e3f040268ad9c9f2c978c3637a4c2f3b75c2116e92f8f647a1;
generic909 digest is c9a1e7e230f0012eb39f418c2f544ef0314397adf5c8cbe93e0bd5eba64161fa.
An exact comparison of all40 current files against archived bytes isolates one
unrelated change: Evolution package.json461to575bytes, adding `storage:canary`
and `./research-storage`. Archive SHA b39a54003e1ba5854f75a9b0bc80cbb6319a9c1649af744d2d907fc0bc4d5891;
current13ef77f3120434884c9baa29d4c63a5d6822cf6ec2c01d0cb0b98fe0624d01f5.
The other39 bytes/hashes match; same-order archived digest remains884c. This unit
did not make/revert/adopt that unrelated edit. Frozen roadmap/12 selection remain
unchanged. Snapshot162 full-source acceptance is historical; these native bytes
remain independently bound,not requalified as current whole-source composition.

Actual current-source verification of162 now refuses at
`package.source-size:.../packages/evolution-runtime/package.json` before any
archived JavaScript executes (terminal42151). This negative result is expected
currentness protection,not an implicit rebuild/requalification or native-byte
failure. No changes to that package manifest or its new storage sources occurred.

- Reconcile the concurrent export/script change with native source-view packaging
  under its owning scope before claiming a fresh whole artifact; do not repin or
  overwrite old receipts. Keep full research development-only as selected.
- Prepare dependency-complete disposable runtime/installed/native GUI evidence
  under exact operational authority; do not infer approval from these diagnostics.
- Cover every advertised backend/addon dynamic API and execution context; selected
  probes alone cannot establish complete dlopen or GUI compatibility.
- Resolve supported distribution/resource choices and independent native Windows
  graph/artifact. Preserve B/D/C/P/F/E/U/R/O/S/Q/A,five OPEN,Q/A separate.

Task-session/context-builder kept native symbol/pinned-source proof distinct from
installed/UI acceptance. Native-inline,no delegation/handoff/reusable-sigil
experiment; no profile/provider/research/application or activation. Full goal open.
