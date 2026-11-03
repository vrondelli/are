# Linux composition resource measurement

Status: source diagnostic, not installed-product or budget qualification.
Owner: runtime/Companion operations. Parent acceptance:
[finishing milestone 4](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md#milestone-4-make-the-local-product-dependable-on-linux-and-windows).

The read-only `scripts/measure-linux-resources.mjs` samples explicitly supplied
live Linux processes and their observed descendants. It does not launch or stop
applications, install libraries, change profiles, write reports, read process
arguments/environment, select performance budgets or activate ARE. Use it only
after the intended launch has its own authorization and exact process identity.

## Use

From the Companion directory, provide real PIDs and exact `/proc/PID/exe` paths
for the composition you intend to measure. This example is deliberately not
runnable with invented identities:

```bash
node scripts/measure-linux-resources.mjs --roots-json '[{"role":"orb","pid":12345,"exe":"/absolute/path/are-native-orb"},{"role":"dashboard","pid":12346,"exe":"/absolute/path/are-companion"},{"role":"gateway","pid":12347,"exe":"/absolute/path/node"},{"role":"backend","pid":12348,"exe":"/absolute/path/dsh"},{"role":"observer","pid":12349,"exe":"/absolute/path/node"}]' --samples 11 --interval-ms 1000
```

Select at most six unique roots, with distinct roles from `orb`, `dashboard`,
`gateway`, `backend`, `observer`, `supervisor`. Child roots may overlap another root's tree;
the total deduplicates by PID and Linux start ticks. Processes must stay alive
and keep their bound executable throughout this observation. Capture roles
outside the orb tree separately; no process-name scan guesses membership.
Missing explicit component-root labels are reported, not silently presented as
whole-product coverage. Descendants are accounted for without guessed component
labels; an absent explicit root label does not prove that component is absent
from the measured tree. The optional `supervisor` label is not a required component.
For orb-only or dashboard-closed observations, explicitly omit absent roles and
retain that phase's qualification ceiling. A sequence cannot prove shutdown
cleanup merely by starting a new sampler that has forgotten earlier children.

## Managed dashboard-open attachment

The existing `scripts/test-managed-session-linux.mjs` accepts optional
`--resource-sample`. Without this flag its resource observation is `null`; with
the flag it samples 11 times at 1-second intervals after all seven dashboard
panels and the managed gateway/backend/client displays have passed inspection,
and before the intentional Companion termination drill. Duplicate flags and
unsupported `--resource-sample=value` forms are refused before launch.

For an independently authorized future native test, from this directory:

```bash
node scripts/test-managed-session-linux.mjs /absolute/path/to/codex /absolute/path/to/are-companion --resource-sample
```

This command launches the managed runtime and native GUI: the sampler's passive
behavior is not authorization to run the harness. Extracted-package mode also
requires the adjacent packaged Node executable and existing `--package-root`
contract. This source addition does not update or qualify the retained package.

`managed-linux-resource-observation.mjs` accepts the harness's actual live
`ChildProcess` handle, not a guessed PID. It checks typed managed readiness and
the inspected UI state, binds the selected spawn executable and Linux start
ticks, observes only that supervisor and observed descendants, and refuses
supervisor loss or identity changes. It launches or stops nothing. The existing
harness owns teardown; the observation helper removes its exit listener on
success or failure. The report retains only selected phase metadata, never the
ready record's private launch URL/token or process arguments/environment.

The smoke result's `resource_observation` is
`are.managed-linux-resource-observation/v1`, with phase `dashboard-open` and its
nested `are.linux-resource-observation/v1`. Dashboard visibility/readiness is
verified immediately before sampling, not continuously revalidated. A changing
descendant set downgrades accounting under the existing sampler rules. The
supervisor tree includes the manager, gateway, hosted client, backend, native UI
and WebView/observer descendants **if they are observed in that tree**. No label
inventories those components, and independently launched/shared backend or
observer processes outside it remain unmeasured. The sampler itself runs in the
UI harness, outside the selected supervisor tree.

This is a bounded open-dashboard observation, not startup, closed-dashboard,
active-model workload, sustained stability, general cleanup/orphan or installed-product
acceptance. `budget_verdict` remains `not-evaluated`; resource collection success
does not make this smoke test or the whole product budget-qualified.

The observation includes `observed_process_identities`: at most 4,096 distinct
PID/start-tick pairs seen across the run, including descendants that detached or
exited before the last sample. It contains no arguments, environment or process
names. Reused PIDs retain distinct historical births rather than replacing an
old child's identity. This manifest supports a later passive exit check; counts
alone cannot establish cleanup.

The script returns one JSON document on stdout. Errors return `ok:false` and
exit 2; an observed interval returns exit 0, but `ok:true` means the diagnostic
ran, not that resource acceptance passed. Root loss/reuse or a changed executable
refuses rather than reporting zero usage. Descendants already observed remain
tracked after reparenting; PID reuse never adopts an unrelated replacement.

## Managed test input currentness

The managed Linux UI harness now loads the ARE-owned client chosen by the
canonical finishing inspector, rather than its former hardcoded 0.155 canary.
It requires a verified client-selection record, copies the selected profile's
exact bytes into its private scratch directory and binds its known protocol
observation by path, digest and version. A structural PASS without a validated
client selection cannot admit the test. No profile or protocol fallback is used.
The selection/binding/CLI owner is `scripts/managed-input-preflight.mjs`.
The original `managed-linux-input-preflight.mjs` path is a thin reexport/CLI
compatibility entry, not a second profile selector.

Before checking the display or launching Companion/app-server, the harness
invokes only the explicitly supplied executable's `--version` (5-second timeout,
1-KiB output cap). Both that exact version and a streamed SHA-256 of the binary
must match the selected protocol observation. The binary read is bounded to
512 MiB with 64-KiB buffers; changed or unavailable files refuse. These checks
are preflight evidence, not a binding of future executable use or a security
qualification. An explicit Evolution signal fixture uses a private derivative;
the source and effective profile hashes and derivative flag remain distinct.

For read-only preflight without a display or GUI launch:

```bash
node scripts/managed-input-preflight.mjs --codex-command /absolute/path/to/codex
```

Optional `--product-root` and `--repository-root` must be absolute and refer to
the selected product and containing `cyberAlchemy-v2` tree. Only the canonical
finishing allowlist and exact known protocol-observation file are read.
The CLI exits 2 on refusal, 0 on matching inputs; neither grants operational
authority. Success/failure smoke records retain `codex_test_input` metadata,
without copying profile content, credentials, arguments or environment.

As inspected on 2026-10-10 (snapshot211), the recorded 0.162.0-alpha.2 executable
at `/mnt/c/Users/vlad_/.codex/bin/wsl/a9192f889b509711/codex` is absent. The explicit
installed path at `d04c9d9044dd4815/codex` reports 0.162.0-alpha.17.2 and is refused
before native launch. This bounded inspection does not rule out an exact retained
copy elsewhere. Qualifying a successor, restoring an exact retained copy or
deferring native tests is a pending user choice; no frozen selection is changed.
That choice alone would not authorize a GUI test, installation or model calls.

### Windows managed input parity

Both `test-managed-session-windows.mjs` and
`test-managed-parent-loss-windows.mjs` now load the same canonical selected
profile before Evolution probes, fixture-provider creation, managed launch or
parent-loss effects. They no longer substitute the historical 0.155 canary.
Source-manager overlay mode remains explicitly reported, not a package identity
claim. Success/failure reports retain selection, binary-preflight and effective
staged-profile digest metadata. Exact-byte staging exclusively creates one file
in caller-owned test scratch, never overwrites an existing file, and verifies a
bounded readback from the same descriptor. The scratch owner retains cleanup.

There is no selected Windows binary observation for the 0.162.0-alpha.2
candidate. The selected v5 SHA belongs to the historical WSL/Linux executable;
a Windows PE executable requires its own observed byte identity. The older
Windows 0.151 observation and 0.155 test artifact are neither selected nor proof
for this candidate. `selectManagedNativeExpectation` therefore returns
`managed-input.windows-binary-observation-unselected` before invoking `codex.exe`
or a GUI. Its platform report has no expected Windows SHA and explicitly says
no binary invocation was attempted. Production verification uses the actual
host platform, not an environment/caller override. Other unselected OSes refuse.

Windows native testing remains blocked only on this exact input prerequisite
and the applicable launch authority; it is not covered by the Linux GUI approval.
No Windows observation, successor choice, installation or model permission is
invented. The shared source/refusal tests are fixture evidence, not native
Windows filesystem, ACL, runtime, UI or recovery qualification. The existing
Linux selection metadata schema name is retained for snapshot211 compatibility;
the separate platform record, not that name, owns native-platform eligibility.

## Passive shutdown verification

With `--resource-sample`, after the existing intentional Companion termination
drill and terminal supervisor receipt, the managed UI harness calls
`waitForManagedLinuxResourceShutdown`. It checks the report against that same
owned child PID/spawn executable, then passively checks every prior observed
identity for up to 2 seconds at 100-ms intervals. Optional source API bounds are
0–5,000 ms waiting and 10–1,000 ms intervals. No additional process is stopped,
restarted or adopted. `ok:true` means the exit inspection ran, not that it passed.

Each `are.linux-process-exit-observation/v1` row is:

- `confirmed-absent`: the recorded PID no longer exists;
- `confirmed-reused`: that PID now has a different start tick, so the recorded
  process exited; the replacement is not touched;
- `still-present`: the original identity remains in `/proc`, including a zombie
  not yet reaped; cleanup is not confirmed;
- `unverified`: the identity cannot be read; cleanup is not confirmed.

The smoke result adds `resource_shutdown` with an
`are.managed-linux-resource-shutdown/v1` record. The harness passes this check
only when `observed_cleanup_confirmed:true`; on failure it retains the shutdown
record in its existing failure JSON. Without resource sampling this record is
`null`, not a claim of verified cleanup. Invalid/missing identity manifests and
nonterminal or mismatched child handles refuse rather than reporting green.

This verifies **only the retained observed identity set**. Processes that lived
entirely between samples, new descendants born after the last sample and
external/shared services remain outside it. Caller-carried observations are not
authenticated process-ownership evidence. Reports explicitly retain
`unobserved_process_cleanup:unproved` and whole-product/installed qualification
false. Neither these Node fixtures nor a passing count/exit check replaces the
native close/reopen/orphan-services and installed lifecycle requirements.

## Measurement limits

- RSS totals include shared pages: they are not unique physical RAM or PSS.
- CPU deltas use `getconf CLK_TCK` and monotonic elapsed time, with 100% meaning
  one fully occupied core. Multiple cores can exceed 100%.
- Process arrivals/departures between samples, unreadable/disappearing catalog
  entries and descendant executable changes mark accounting incomplete. The
  diagnostic retains observed deltas, never substitutes a false zero for losses.
- A process born and exited entirely between scans is unobserved. Sequential
  `/proc` reads are not atomic snapshots. Even `accounting_complete:true` only
  describes the observed identities and diagnostics, not all possible work.
- Each run is bounded to 2–120 samples, 100–10,000 ms intervals, at most 60 seconds
  nominal waiting, 16,384 catalog entries and 4,096 tracked identities. This is
  a short diagnostic, not long-duration stability proof. The sampler's own cost
  is outside the selected application roots unless explicitly selected.

No CPU/memory/startup/freshness/storage budget is inferred. Every report keeps
`budget_verdict:not-evaluated`, `installed_qualification:false` and
`whole_product_qualified:false`. Qualification must join selected package hashes,
profile/configuration, phase/readiness evidence, explicit numeric limits and
the remaining lifecycle/GUI tests. Source-only Node fixtures do not qualify
Companion/WebKit or the selected DSH/Codex composition.

## Validation

```bash
node --test scripts/measure-linux-resources.test.mjs scripts/managed-linux-resource-observation.test.mjs scripts/managed-linux-input-preflight.test.mjs scripts/managed-input-preflight.test.mjs
```

Synthetic identity, overlap, detached-child, race/loss/counter and bound checks
join actual Linux samples of disposable owned Node fixtures. The managed helper
adds a live three-level tree plus an unrelated live fixture, supervisor-loss,
readiness/identity/duration negatives and source wiring/argument checks. They
also join an actual three-level orderly exit, retained identity history, PID
reuse/unreadable classification and a still-live recorded identity that prevents
confirmation without being killed. The survivor case supplies an independent
fixture identity; it is not claimed as a physically orphaned native tree. These
fixtures are the only processes launched and are closed afterward; ARE, native
GUI, live services, providers and system packages are not launched or modified.
Input-binding tests also verify actual source selection, byte/semantic drift
refusals, bounded executable version/hash checks against Node fixtures, argument
refusals and the harness's typed pre-GUI mismatch. A Node version/hash match is
not Codex behavioral qualification; source-wiring assertions do not prove a
native managed session. Current Codex metadata checks invoke only `--version`.
Shared-owner checks add exact private staging/no-overwrite/drift refusal, Linux
CLI compatibility, pure Windows/unselected-OS refusal and both Windows harnesses'
prelaunch/source-report wiring. No Windows script or Windows executable is run
by those WSL tests; source syntax/branch checks do not qualify Windows behavior.

## Open Questions

The [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#open-questions)
owns remaining whole-product resource budgets and qualification. The exact
66-package Linux prerequisites and one extracted native smoke were authorized
and completed in
[snapshot208](CURRENT-LINUX-PUBLICATION-2026-10-10.md#authorized-native-prerequisites-and-smoke--snapshot208);
that one-test GUI authorization has been used. Native Codex version selection
is pending after the recorded binary disappeared; no successor is inferred.
Windows needs a selected matching native observation rather than a Linux hash.
We still need separately authorized
current native/installed Linux and Windows phase measurements, exact external
backend/observer root declarations, long-duration and startup/freshness/storage
measurements, and a qualified shutdown/orphan check. This sampler is measurement
infrastructure, not resolution of those acceptance requirements.
