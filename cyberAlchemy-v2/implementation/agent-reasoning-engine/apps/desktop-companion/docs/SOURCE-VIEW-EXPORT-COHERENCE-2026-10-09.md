# Source-view export coherence — 2026-10-09

Status: snapshot164 construction evidence; extracted Linux prototype, not an
installed, activated or qualified release.
Parent: [whole finishing ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).
Predecessor: [native loading gaps](LINUX-NATIVE-LOADABILITY-2026-10-09.md).

## Gap and implementation

The concurrent Evolution manifest added `./research-storage`, but the native
source view selected only909 files and omitted that export's target.
The manifest was not wrong in its full development checkout; the partial
distribution was inconsistent with it. Canonical metadata and concurrent
storage implementation were preserved, not reverted or silently projected.

[Product source selection](../../../product.json) now explicitly seeds the
existing `research-storage.mjs`. Its three local storage modules enter the
normal dependency closure. The exported API remains opt-in library code:
importing it does not create a storage owner or execute its synthetic canary.
No research command, campaign, test directory, archive or storage plan is pulled
into the product merely by this seed. The full research component remains
development-only and is not selected by the native runtime options.

[Product materialization](../../../src/product.mjs) checks every literal export
target in partial components against the captured closure. Conditional and
fallback branches must all be present; null blocked exports need no file.
Unsupported patterns/maps, escapes, absent files, symlinks and redirected
targets refuse. Traversal is bounded to512 nodes,16 levels,128 members per
map/array and256-byte target paths. These are construction-parser limits, not
whole-product resource budgets. A new advertised export does not silently seed
new functionality. The source owner must deliberately reconcile the view.

The canonical manifest is copied byte-for-byte. Npm test/research scripts are
development-checkout commands, not installed source-view entrypoints. The
[owning source-view contract](../../../packages/evolution-runtime/SOURCE-VIEWS.md)
names their unsupported status and the four actually shipped observer/kernel/
coordinator commands. This is packaging coherence, not an API/security sandbox
or permission to invoke arbitrary exported functions.

## Fresh artifact and identities

Artifact: `dist/are-companion_0.1.0_amd64-finishing164-exports-20261009.deb`,
77437402 bytes, SHA256
`d50aeda81bb60a94a5f57e008117b1a699708551f7a75a470e459b6c857724aa`.
The existing offline launcher built orb/dashboard with locked dependencies and
the existing exclusive atomic archive delivery. No existing archive was
overwritten, downloaded, installed or removed.

| Binding | Observed identity |
| --- | --- |
| Selected product sources |913 files /13110485 bytes |
| Source closure |`0e9173f9ff66a9e43e226e0d2ebb4cba5e4badbe78d50c528f498d571a42952f` |
| Complete40-source finishing inspection |`ee68eef966db6f93e85ff95513499452b8ae1f910aa52a8ea57c5b8284b67451` |
| Separate finishing supplement |17 files /659356 bytes;`0d942cb3fcb617729a088f81157399c3979e27583826ea241fd9372ef90e6f5c` |
| DSH installed package set |523 instances /25509 files;`924fe8d60574f53e5b78ce55d2b0f70f9f1ba014a6909cee5f3ef31e212db49a` |
| Linux v2 library/ABI material |`4a59ef3c1a21e81973bf79a9d85a012357d7ee880189326ed711f6a482523e01` |
| Frozen roadmap, unchanged |`b9fc976abb5509a9457d9378bda37324e18ec9d91cd271dd8b2fa942b0425579` |

The unchanged canonical manifest is575 bytes,
SHA256`13ef77f3120434884c9baa29d4c63a5d6822cf6ec2c01d0cb0b98fe0624d01f5`.
The four storage-source identities, verified before/after, are respectively
`db78d062c9c675a49be013c96939299b841c29b0559d102e0a2e991c108f7586`,
`49b8afa0bea4eb9aaebfb7b5d98317bc27a40fdb9213eb88ce7a58ae901ca339`,
`b5fdd6a4cf7220fdb59abece87017bc669afdebea0be36e98f293e2b671ab4c6`,
`974c3b45cd9476c02a0b255eb598007b0b7b842cca8d3ab5332be21ed96b59b8`.
They are current source identities, not admission/activation or evidence that
the storage prototype is integrated with production research consumers.

## Verification and claim ceiling

- Product/distribution suites:26/26 pass, no skips/failures,
  13884.966396ms. Actual extracted self-reference imports work; dangling export
  injection fails, optional-source loss does not block unselected Core,
  redirected seed refuses and the restored closure equals the original.
- Baseline/package guard suites:46 pass, four initially unselected artifact
  cases, no failures,2618.865712ms. All four artifact cases were subsequently
  exercised explicitly below; the initial skips were not acceptance evidence.
- Fresh source-only bundle: actual finishing CLI reads40 identities, retains
  all35 obligations/11 decisions/five OPEN milestones. Existing retainedv4
  supplied evidence settles three stages and remains candidate-not-applied;
  v1 preserves negative assessment/two settlements and refuses retention.
  Reopen/recovery and unchanged supplied bytes are verified by the owning
  [packaged lifecycle helper](../scripts/verify-packaged-supplied-evidence.mjs).
- Fresh164 archive:1/1 actual strict package case, no skips/failures,
  60028.898127ms case/60322.865188ms suite. Independent current source/dependency
  digests are checked before archived JavaScript. It verifies913 selected
  sources,17 supplement files,40 reads,12 private patch files,22 system library
  requirements,three native hashes and a local scripted DSH response. Both
  supplied-evidence cases produce18 owning reads through production Rust and
  shipped JavaScript, with four false-claim refusals. Zero external provider
  requests; the local canary has one scripted request, not zero total requests.
- Retained157/158/160b negative cases:3/3 pass, no skips/failures,
  17564.907741ms. Their exact immutable byte counts/hashes remain asserted.
  After canonical metadata drift they correctly refuse at the current-source
  boundary before finishing/ABI qualification. Historical later-stage failures
  are not falsely claimed as fresh executions. The verifier was not weakened.
- Fresh164 native extraction: the archive's bundled Node resolves all seven
  storage library exports without running a canary or creating a storage owner.
  Independent native hashes match the previous dashboard/orb/Node. Actual loader
  diagnostics return incomplete for both normal and explicit-overlay profiles:
  normal dashboard misses WebKit;both profiles miss `libxkbcommon-x11.so.0`.
  The overlay resolves123 dashboard providers/23892 strong symbols,not a GUI.

Source-only import, current-source verification and ELF metadata do not prove
GUI rendering, accessibility, installed lifecycle, platform portability,
resource budget acceptance or full Evolution operational qualification.
Observe stays selected but inactive; ordinary serving stays disabled/Off.
Definitions, profile activation, frozen plan hashes and DSH graph pins were not
changed. TUI remains discontinued; security remains last; Q and A are distinct.
No commit, publication, host setting, cleanup, model call or new chat occurred.

## Open Questions

The whole plan remains35 obligations/11 decisions/12 frozen sources/seven UI
destinations/B-D-C-P-F-E-U-R-O-S-Q-A/five OPEN milestones. Native loading has
explicit fresh incomplete host/overlay evidence;GUI/installed qualification
remains open.
The new archive's native binaries match prior independently bound hashes;
normal-host WebKit and X11 keyboard availability must not be inferred from
backend acceptance. Supported OS tuples, numeric budgets, actual installation/
restart/restore/rollback/uninstall, current Windows artifacts, native UI and
accessibility, remaining operational profile/attribution qualification, final
security and release delivery remain with the parent roadmap and their owners.
