# Managed portable Codex source selection

Status: snapshot219, source construction evidence, 2026-10-10. Authority effect:
none. This adds a managed-launcher path, not installed or native qualification.
The approved snapshot218 native no-model test already ran and its one-run approval
is consumed. This unit makes no Codex/DSH native, GUI or model launch.

## Implemented path

[Managed session](../bin/are-managed-session.mjs) now requires exactly one explicit
profile source: `--config <absolute-repository-profile>` or
`--runtime-bundle <absolute-compiled-bundle>`. It still requires the selected
workspace (`--repository-root`), executable, private state directory and bounded
working directory. In bundle mode, the workspace is not the ARE source checkout;
it can be an empty unrelated project. Neither option changes a default selection.

Bundle preflight rejects non-files, symlink files, oversized files (16 MiB ceiling),
unverified identities, corrupt or raw repository profiles. Missing files also
stop preflight. State must remain private/owned, outside the selected workspace
and the bundle distribution directory. The existing verified loader supplies
fixed context; no repository source fallback is introduced. Its durable paths
are relocated to private state before loading the child gateway. Bundle digest
is an integrity binding, not an approval or authenticated provenance claim.
These checks do not lock a mutable filesystem against concurrent replacement.

The actual production launcher uses `managedGatewayProfileArgs`, not a separate
test facade. Bundle mode passes the bundle, its verified digest, private runtime
root and selected workspace; it does not pass `--development-live` or `--config`.
The [gateway](../bin/are-codex-gateway.mjs) verifies the same digest before backend
inspection. Gateway readiness exposes `profile_source_mode` and
`runtime_bundle_digest`; the parent checks both before starting the owned client
or Companion, then carries them into managed readiness. Contradictory source
flags and duplicate managed source arguments are refused. Malformed loader
exceptions now produce bounded source diagnostics instead of an internal stack.

## Companion and learning parity

The existing observation IPC/TCP options and `off`/`observe` learning overlays
now admit the explicit portable path **only through the bound managed parent IPC**.
The marker alone is insufficient: the child must actually have a parent channel.
Anonymous standalone bundle observation does not become enabled. Existing
observation tokens, client tokens, hosted-input attestations, bounded learning
modes and all existing startup readiness checks remain in force. The transport
names retain their existing `*-development` spelling for compatibility; those
names do not prove qualification.

Inspection corrected a suspected dependency: `createManagedLearningSelection`
does not read finishing evidence from the repository. It derives the local Host
owner from the canonical workspace and private state directory. Observe records
feedback without applying lessons. It remains an explicit startup choice, not
activation of this installation or a change to the frozen release profile.

The minimal alpha17 candidate still has semantic evaluation, intent compilation
and Evolution signals disabled. A portable source flag does not enable them,
qualify all seven dashboard surfaces, or prove their joined startup. Evolution,
plan context, objective continuity and the complete finishing roadmap remain
separate obligations, not exclusions from the product.

## Remaining model-wire blocker

The fixed alpha17 executable verifier accepts direct executable launch with no
prefix arguments. The managed model-wire route supplies `-c` provider/base URL
and header configuration overrides. Those paths currently conflict.

For an explicitly supplied successor bundle, preflight now refuses that
combination with `managed-session.successor-model-wire-prefixes-unqualified`,
before starting the guard, gateway, client or Companion. The executable guard
has **not** been relaxed or repinned. Legacy live-profile preflight behavior
remains compatible; this early diagnostic is specific to portable successor
selection. A separately reviewed configuration binding is still needed before
claiming successor controlled model turns.

## Validation and evidence ceiling

[Portable launcher tests](../test/managed-session-runtime-bundle.test.mjs) use an
actual explicitly compiled alpha17 bundle and an empty unrelated workspace.
They check exclusive source selection, legacy arguments, private relocation,
Observe/off selections, tamper/raw-profile refusal, symlink/state boundaries,
readiness drift, early model-wire refusal and production CLI admission/refusal.

The CLI probes run **Node only**, deliberately selecting an invalid backend.
Accepted managed arguments reach verified source loading, then exit before host
inspection, listeners, stores, client/Companion creation or any provider request.
That proves argument/source admission, not authenticated observer traffic,
learning feedback persistence, native operation or a full session roundtrip.
Each fixture owns and removes its exact temporary directory.

Actual five-suite source regression: 43 tests, **42 pass, zero fail, one explicit
native skip**, 7065.685819 ms. Suites: portable launcher, managed session CLI,
runtime bundle, successor candidate, successor backend identity. Syntax and
scoped whitespace checks pass. The first portable run had eight passes and one
failure: raw profile loading leaked `CanonicalJsonError`. Launcher diagnostics
were corrected; the combined rerun passed without changing the pinned shared
bundle loader.

The old managed CLI operational test now requires
`ARE_MANAGED_SESSION_NATIVE_TESTS=1` and available POSIX fixtures. The flag is
not authorization. Normal source validation no longer starts a real Codex merely
because an old fixture executable happens to exist. No native opt-in was enabled.

Actual reviewed DSH source suite: 28 tests, **26 pass, zero fail, two explicit
native/copy skips**, 47380.886537 ms. All 398 source pins/224 modules/523 existing
packages verify, output writes zero; material digest remains
`b4b323cb01933f417d8ae1c6be8449ea898537082deca55169d6320bc321851d`.
The modified launcher CLI files are outside those literal source pins; shared
bundle/guard/runtime modules were not changed, so no implicit repinning occurs.

Finishing inspection remains PASS with product qualified **false**: 35
obligations, 11 retained decisions and five OPEN milestones. Frozen release
selections, 020, default runtime and retained installer archives are not replaced.
No new compiled release artifact or installer is produced here. The copied
snapshot218 package test is historical evidence for its exact source snapshot,
not proof that a newly modified installer was built or tested.

## Task Session Result

- Task: one portable managed-session construction unit under the whole finishing
  roadmap; B-D-C-P-F-E-U-R-O-S-Q-A, 35/11/12, seven UI surfaces and five OPEN
  milestones remain carried forward.
- Result: PASS for source unit only; product/native/install acceptance unqualified.
- Decisions: explicit opt-in source instead of default replacement; retain the
  executable prefix restriction and expose its blocker early.
- Context pack: standard, ten selector-level sources; launcher parse/preflight/
  run, gateway admission/load/readiness, verified loader, learning owner,
  executable guard/binding, existing tests, explicit profile and snapshot218.
- Strict coverage: pass for these source obligations. Handoff/delegation: none.
- Fallback search: none. Runtime: local bounded source mutation and Node fixtures.
- Gate: standing owner-directed implementation scope; ARE route/effect receipts
  confer no effects. Native no-model approval was consumed in snapshot218.
- Files: two launcher CLIs, existing native-test guard, new portable regression,
  this report and the finishing ledger; unrelated dirty work preserved.
- Experiment harness: not applicable. Synchronized record: snapshot219 ledger.
- Follow-up: configuration binding, artifact selection and fresh native/installed
  acceptance described below; no milestone completion inferred.

## Open Questions

- Which reviewed configuration binding can preserve the successor executable
  identity while allowing the exact managed model-wire overrides, without
  admitting arbitrary prefix commands or silently losing exclusive routing?
- How should explicit successor bundle/package selection join the native binary,
  plan/Evolution/Observe startup, dependencies and finishing evidence? Builds
  still retain the original frozen selection and must not borrow checkout paths.
- Which consumer-specific nested/result/default/error checks remain before a
  freshly authorized owned gateway/client proof of context, tools, questions,
  history, recovery and exclusive writers? The no-model approval cannot be reused.
- When will both OS installers, all seven UI journeys, lifecycle/phase resources
  and numeric budgets receive joined qualification? Semantic/edited/uncertain/
  feedback trust and supplied-evidence Evolution joins remain open.
- The [parent ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md)
  owns remaining release decisions. Observe stays inactive; stock Desktop is
  separately qualified; TUI retired; security/Q last and A distinct.
