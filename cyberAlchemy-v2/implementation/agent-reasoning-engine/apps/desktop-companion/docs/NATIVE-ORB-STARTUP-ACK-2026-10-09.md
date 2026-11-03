# Native orb startup acknowledgment — 2026-10-09

Status: snapshot165 construction evidence; no installed, activated, native-GUI
or release qualification. Parent: [whole finishing ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).
Predecessors: [native dependency gaps](LINUX-NATIVE-LOADABILITY-2026-10-09.md)
and [source-view package coherence](SOURCE-VIEW-EXPORT-COHERENCE-2026-10-09.md).

## Gap and bounded implementation

The [real launcher](../src-tauri/src/main.rs) previously returned success when
spawning the bundled orb succeeded. The child could then fail inside Slint
window initialization, while its stderr was discarded. Process creation did
not establish that a floating icon had opened. The no-argument launcher already
selected the native orb; a missing `--native-orb` desktop-entry flag was not the
cause and has not been added.

The launcher now listens temporarily on an ephemeral IPv4 loopback socket.
It supplies an address and a per-launch 32-character correlation token only to
its child. The [orb producer](../experiments/native-orb/src/main.rs) sends an
exact versioned receipt after `orb.show()` succeeds, or after successful
signaling of an existing instance. These outcomes are named `initialized` and
`forwarded`: neither means first pixels, accessibility, stable liveness,
dashboard readiness, session ownership or a successful model request.

The one-shot socket is not an adapter, model gateway or authority transport.
The token is correlation, not authentication or a tenant/security boundary.
The existing orb instance guard and dashboard ownership remain unchanged.
Receipt variables are explicitly removed from a spawned dashboard's environment;
no global environment or host settings are modified. Direct orb launch with
neither variable retains its previous behavior. Invalid or half-configured
receipt settings refuse rather than making a remote connection.

The launcher waits at most 10 seconds for a receipt, retains stderr, and exits 2
on early exit, timeout or protocol failure. Frame reads are capped at 129 bytes,
50 ms per connection and 32 rejected connections, within the remaining deadline.
At most one additional second is used to terminate and observe its exact owned
startup child on refusal. Confirmed versus unproved termination is reported;
arbitrary process trees are not killed. Queued receipts are checked even when a
forwarding process has already exited, including after unrelated input. The
socket closes on return. Stdout stays null, avoiding a closed readiness pipe
that would break the orb's later output. These are internal diagnostic limits,
not the still-unselected whole-product resource/startup budgets.

Errors are available on stderr and through the exit code; a graphical error
dialog from a `Terminal=false` launcher is not implemented or claimed. A missing
WebKit library can prevent the launcher itself from reaching this code. This
change does not install libraries or fix normal-host WebKit/X11 availability.

## Verification

[Startup tests](../test/native-orb-startup.test.mjs) compile the exact marked
production owner module and producer function with the repository Rust
toolchain. They invoke only disposable standard-library test children: no
Slint/Tauri entrypoint, real orb, dashboard or window is linked or launched.
The fixture directory is exclusively created by the test and removed afterward.

- Two Node checks pass, no skips: actual Rust protocol behavior and production
  call-site bindings. Ten Rust driver cases pass; the private ignored child
  probe is explicitly invoked by those cases, not counted as GUI acceptance.
- Initialization, forwarding with immediate exit (20 repetitions), wrong token
  followed by valid forwarding (20 repetitions), exit17, silent timeout,
  partial connection timeout, correlated malformed/oversize input, unrelated
  input flood, invalid budgets, absent executable, direct launch and invalid
  producer configuration are checked. Refusals verify termination of the
  exact owned child. No external address is contacted.
- The first run exposed a real queued-receipt/child-exit race. It failed before
  the fix; the rerun passes. This failed result is not omitted or relabeled.
- Actual locked/offline release-mode dashboard tests: 31 pass/four explicitly
  opt-in projection probes ignored. Orb regressions: 3 pass, none ignored.
- Combined startup/baseline/package guards: 48 pass/four absent-artifact cases
  skipped, no failures; 2779.441362 ms. Those skips are not artifact acceptance.

## Current source identity

The generic product view stays 913 files/13110485 bytes, digest
`0e9173f9ff66a9e43e226e0d2ebb4cba5e4badbe78d50c528f498d571a42952f`.
The whole 40-source finishing inspection now has digest
`71f12f8e7a41e4d72fa7d2cac5dde0ab8abe9814a4c2a2395466a1a2032b088e`.
The separate 17-file/665238-byte supplement has digest
`c6eab574e942a94451db388aad26dc9a85120006b9449c8712b31c9be8a222a7`.
The production Rust UI projection test binary is 2211400 bytes, SHA256
`3e3c17dfc668e1aa7e6ef3ea01a71ceea145538ee35b2eaf4b19afc25a310c81`.

The older 164 artifact remains immutable historical evidence after these Rust
changes, not current whole-source acceptance. Frozen parent/12 selection
sources, DSH pins/private patches, Evolution manifest/four storage modules,
Observe selection and supplied-first decision remain unchanged.

## Fresh archive and actual package checks

[Distinct Linux archive](../dist/are-companion_0.1.0_amd64-finishing165-startup-20261009.deb):
77454006 bytes, SHA256
`978a1754a2a80557a19fd00aaf45e32809fdea0cf5e153c59f2b412193309ece`.
Locked/offline orb and dashboard builds terminate successfully; complete output
is exposed exclusively and the owning success-stage directory is removed.
No predecessor archive is overwritten. Core remains 0.10.0-rc.1, Companion
0.1.0 and DSH 0.1.5-rc.2; this is an unqualified prototype, not a release.

The actual extracted package case passes 1/1 with no skips or failures:
73229.988289 ms case/73481.754154 ms suite. Independently supplied current
digests verify 913 source files, 17 supplement files, 40 finishing reads, 523 DSH
instances/25509 files, 12 private patch projections and the v2 ABI/library/control
receipt. All 35 obligations/11 decisions/five OPEN milestones remain present.
Actual supplied v4 evidence settles three stages and retains a not-applied
candidate; v1 settles two and refuses ineligible retention. Reopen/recovery
preserve input bytes. Eighteen owning observations pass production Rust and
shipped JavaScript projection; four false liveness/application claims refuse.
This is headless read/render-contract proof, not a native window/browser test.
One scripted local DSH request runs; external provider requests are zero.

| Bundled binary | Bytes | SHA256 |
| --- | ---: | --- |
| Dashboard |12386784|`48b3c968b3de1aa7e627e4bba5bd8a963b81f1afb240a632e938fc35ba8565bc`|
| Orb |24355136|`3a0fa45fb32c99014fbff2cc132475a9ee3674ee656fdf5b007551fa5c30208f`|
| Node |150425704|`19235a9b678f84729464c52623f92de130a165452747c6826d3fdc13df3abcc3`|

The current v2 library material digest is
`043bbccdc05131d4f0817b88cd88bd970812447880a55d6dea37db23ac7f07ff`;
the measured GLIBC minimum remains 2.43. It is not portable-distro proof.
Fresh independently bound native loader diagnostics execute no application
entrypoint. Normal paths refuse the dashboard for missing WebKitGTK; both
normal and explicit overlay lack `libxkbcommon-x11.so.0`. The overlay resolves
123 dashboard providers/23899 strong symbols; both profiles correctly remain
incomplete. Native rendering and installed readiness are not inferred.

The retained 164 archive keeps its 77437402-byte/SHA d50aeda8 identity but now
refuses at `package.finishing-evidence-incomplete` before any archived JavaScript:
its launcher source is 198881 bytes versus current 204763. The first diagnostic
harness wrongly expected Node's assertion message without its appended actual/
expected detail. It was corrected to assert the error code and exact sizes;
the verifier was not changed. The rerun passes and reconfirms unchanged archive
bytes. This harness failure is separate from the production queued-receipt race.

## Open Questions

All 35 obligations, 11 decisions, 12 frozen sources, seven UI destinations and five
OPEN milestones remain visible. Supported OS versions/numeric budgets, actual
Linux window/keyboard/accessibility and installed lifecycle, current Windows
native artifact/graph, remaining operational qualification and final security/
release exits remain with the parent roadmap. Evolution validates supplied
evidence first; Observe stays selected inactive. No new research, lesson
application, model-provider request or live activation was authorized here.
