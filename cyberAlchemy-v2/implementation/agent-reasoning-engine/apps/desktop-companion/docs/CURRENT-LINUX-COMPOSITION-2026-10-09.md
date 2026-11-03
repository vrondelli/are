# Current Linux construction package

Status: snapshot170 construction evidence, 2026-10-09. Extracted backend and
Companion projection acceptance only; not installed, native-GUI or release
qualification. Parent: [finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md);
tracking: [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#snapshot170--current-linux-package-and-source-first-refusal).

## Result and identity

An exclusive fresh archive carries the latest Appearance ordering and Evolution
writer/store cleanup changes. Candidate 020 and every historical archive are
unchanged. The selected first client is ARE-owned; stock Desktop is separate.
Observe remains selected and inactive. Evolution validates supplied evidence
first: automatic research, upgrades and lesson application remain disabled.

- Archive: `dist/are-companion_0.1.0_amd64-finishing170-current-20261009.deb`,
  77,490,934 bytes, SHA-256
  `f95d966304b8cdfc27731c5ddf63f1aa61c7c13c5ffb432fa32d60ed816303e6`.
- Independently selected generic source: 913 files / 13,114,502 bytes, digest
  `2436a87c19c628a568443200da7d6fc711205a7475589d1b7d67abffa2996969`.
- Finishing inspection: 40 source reads, digest
  `97be9f72f842ad3afaddffd8266a0afaf6b8fc8e3dc2b3396a92368dec8b87f5`.
- Separate owner-allowlisted supplement: 17 files / 666,056 bytes, digest
  `a4af453559d1e58ecd302330ad94c8bcc1699e86bc9191fd2591817692c38f79`.
- Pinned offline DSH dependencies: 523 package instances / 25,509 files /
  224,470,900 bytes / 14 native files / 12 private-patch files; package set
  `924fe8d60574f53e5b78ce55d2b0f70f9f1ba014a6909cee5f3ef31e212db49a`.

Actual extracted native hashes equal the independently observed build inputs:

| Artifact | Bytes | SHA-256 |
| --- | ---: | --- |
| Dashboard | 12,387,552 | `cfd39c355181c8c09448d90ff456955cb9665ff07d26989b23ec082731f5db21` |
| Native orb | 24,355,136 | `3a0fa45fb32c99014fbff2cc132475a9ee3674ee656fdf5b007551fa5c30208f` |
| Node 26.8.1 | 150,425,704 | `19235a9b678f84729464c52623f92de130a165452747c6826d3fdc13df3abcc3` |

## Acceptance performed

`build-linux.mjs` ran through `tools/toolchain/run-desktop`, with both Cargo
builds locked, offline and release-mode. The dashboard actually recompiled its
embedded assets. Successful exclusive publication cleaned only its owned staging
directories. No package installation, dependency download or host setting changed.

The final [Linux artifact suite](../test/linux-runtime-package.test.mjs) passed
9/9, no failures/skips/cancellations, 116,194.294415 ms. All four archive paths
were explicitly supplied; ABI and Debian dependency checks were required.
The verifier independently checked current source before executing archived JS,
recomputed v2 native ABI/dependency evidence, joined the actual source inspection,
and checked the archive digest again after execution.

The extracted bundled Node performed doctor, disabled candidate-registry and
private-patch checks. Its DSH canary made exactly one scripted local-loopback
provider request and advertised zero tools; external provider requests were zero.
It did not qualify native DSH callback ownership or a serving graph lock.

Two explicitly supplied retained construction fixtures traversed preparation,
admission, leases, validation, candidate learning-package and owner-decision
stages. The eligible case settled and reopened; the ineligible case retained its
negative validation and refused retention. All supplied bytes remained unchanged.
Candidate materialization is not lesson application. Production stayed disabled,
worker liveness remained not observed, and there was no operational activation.

Eighteen owning observations crossed the current compiled production Rust
projection and shipped JS rendering functions. Four incompatible worker/authority
claims were refused. This is a non-GUI projection join, not an actual WebView
journey or acceptance of every dashboard destination.

Other final disjoint runs: baseline/physical-supplement 46/46; ABI/Debian/native
diagnostic controls 13 passed with one unsupplied historical162 archive check
skipped; dashboard native unit harness 31 passed with four explicit stdin probes
ignored by its default run. The Evolution stdin probe was invoked explicitly in
the package join above. Aggregate 104 tests: 99 passed and five stated default
skips/ignores. Overlapping exploratory runs are not additional acceptance.

## Historical refusal repair

The first artifact run passed the fresh package but failed three negative test
expectations; the tests required the obsolete first mismatch to be Evolution's
package metadata. A separate red run confirmed all three immutable old archives
instead refused the current DSH canary graph digest before runtime execution.
The earlier working hypothesis of a UI-first mismatch was incorrect.

Only the test assertion was repaired: a refusal must be `ERR_ASSERTION`,
`strictEqual`, a source-size/digest diagnostic for an exact independently declared
regular file, an expected value equal to that file's current size/SHA, and a
well-typed actual mismatch. Controls refuse undeclared paths, unrelated stages,
wrong expected identities, non-digest values and equal values. Exact historical
archive lengths and hashes remain pinned; no archive was modified or requalified.
The test file is not in the selected runtime closure, whose identity is unchanged.

## Native and portability ceiling

Fresh hash-bound non-executing loader checks used the same native bytes later
verified in the archive. Normal host readiness is incomplete: the dashboard
cannot resolve `libwebkit2gtk-4.1.so.0`. The explicit existing build overlay finds
all load-time exports, but both profiles lack orb X11
`libxkbcommon-x11.so.0`. Application entry points were not invoked. These libraries
remain declared prerequisites; they were not installed or removed to force a pass.

The archive requires glibc **2.43**, inspects 12 selected ELF files, and maps all
22 required system SONAMEs to 13 conservative versioned provider packages plus
four explicit window-system declarations. This is a narrow construction artifact,
not a universal Linux/any-OS installer. Its compressed size is not evidence of
low resident memory, CPU, startup or sustained resource acceptance.

Whole scope remains 35 obligations / 11 decisions / 12 frozen selections /
seven UI destinations / five OPEN milestones, `product_qualified:false`.
Frozen parent and selections, concurrent Evolution metadata/storage sources and
historical165 archive hash were rechecked unchanged. No live chat control,
installation, GUI, provider/campaign call, publication, new chat or broad cleanup.

## Reproduction

Build a new, non-existing output using:

```sh
tools/toolchain/run-desktop node implementation/agent-reasoning-engine/apps/desktop-companion/scripts/build-linux.mjs <new-output.deb>
tools/toolchain/run-desktop cargo test --release --no-run --locked --offline -j 2 --manifest-path implementation/agent-reasoning-engine/apps/desktop-companion/src-tauri/Cargo.toml
```

For the artifact suite, explicitly set `ARE_TEST_LINUX_PACKAGE` to the170 archive,
`ARE_TEST_COMPANION_PROJECTION_BINARY` to the test executable Cargo reports,
`ARE_TEST_REQUIRE_LINUX_ABI=1` and `ARE_TEST_REQUIRE_LINUX_DEBIAN=1`. Also supply
`ARE_TEST_LINUX_FAILED_PACKAGE` (157), `ARE_TEST_LINUX_PRE_ABI_PACKAGE` (158) and
`ARE_TEST_LINUX_V1_ABI_PACKAGE` (160b) to their exact retained archives; then run
the linked test with `tools/toolchain/run-desktop node --test`. These are test
inputs, not application activation settings. Never substitute a main GUI
executable for the Rust test harness.

## Open Questions

The parent owns remaining product choices: supported OS versions, numeric
resources, installed lifecycle/rollback, signing, qualification and delivery.
Next O/R/U acceptance needs approved native dependencies/GUI and exact installed
profiles; source/projection passes cannot replace it. All seven native UI
journeys and each advertised client still need joined acceptance. Final security
remains last; Q qualification and A delivery remain distinct. Constructor/index/
observer cleanup questions stay with the [Evolution store-close note](../../../packages/evolution-runtime/evidence/KERNEL-STORE-CLOSE-2026-10-09.md).
