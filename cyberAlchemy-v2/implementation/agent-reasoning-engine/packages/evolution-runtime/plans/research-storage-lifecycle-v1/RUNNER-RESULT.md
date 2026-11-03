# Managed BEAM event integration results

The opt-in G03 BEAM event-generation adapter is implemented and verified offline
on 2026-10-09. Its [reviewed plan and DAG](RUNNER-INTEGRATION.md) separate local
construction from VPS activation, scoring and historical archive migration.

## What changed

The [managed runner](../../research/g03-beam-r1/managed-event-runner-v1.mjs) validates
the existing eight-event wire and tokenizer-preflight contracts, keeps the same
8K window, 1,024-token output cap and zero-retry generation policy, and stores
scientific outputs through the existing research storage facade. Historical
runner scripts, frozen campaigns and the main package facade remain untouched.

Sealed wires and tokenizer evidence are retained once by content identity. Each
run has its own compact provenance references. Temporary request copies use one
bounded lease; successful settlement releases that lease after required evidence
is readable. Invalid final answers and transport failures retain their attempt
record before stopping. The response projection excludes raw reasoning text,
tool calls, transport headers and unrelated provider fields; numeric token usage
and final answers remain available for evaluation.

An immutable dispatch marker is stored before every call. A restart never issues
another call for an uncertain dispatch or silently completes the remaining queue.
Already-stored pending payloads can finish persistence; missing payloads stay
held. A host must verify inactivity before resumed settlement. A single producer
lock serializes this dedicated storage root, and exhausted capacity refuses a new
run before dispatch. This is storage/producer mechanics, not a second cycle ledger.

## Verification

The 34 focused tests cover the existing policy/lifecycle canary and 13 new managed
runner tests. They include normal execution, shared inputs, counterevidence,
forbidden response-field exclusion, interruption around dispatch, pending writes,
settlement recovery, fresh-process restart, capacity, input changes, concurrent
calls, corrupt artifacts and symlink refusal. All pass.

The earlier runtime package run had 639 tests: 629 pass, eight fail, two skip. The
eight failures are the pre-existing H-EN source-pin checks. The implicated workflow
and main package facade still match committed HEAD; historical evidence pins were
not rewritten. This is not an all-green product-release receipt.

Ten disposable offline runs through the actual managed event loop produced 80
fake-provider dispatches and zero external requests. They retained two shared
input objects, released all ten workspaces, and left no pending commands or
scratch directories. Logical durable accounting was 207,390 bytes; the complete
fixture occupied 2,940,928 allocated Linux bytes, including artifact identities
and SQLite metadata. The request-scratch high-water mark was 1,576 bytes.
These are synthetic integration measurements, not BEAM accuracy or VHD reclamation.
The generated disposable fixture was removed; only compact verification evidence
is retained in [the receipt](../../evidence/MANAGED-BEAM-STORAGE-INTEGRATION.v1.json).

## Using the adapter

From the package root, run the offline canary:

```sh
npm run storage:benchmark-canary -- 10
```

For a future real run, a VPS host imports `createManagedBeamEventRunner` from
`./research-storage.mjs`, binds a dedicated storage root, the existing durable
kernel, measured limits and an inactivity verifier, then calls `runner.run` with
`run_id`, pinned `wire_bytes`/`wire_sha256`, pinned
`preflight_bytes`/`preflight_sha256`, an `AbortSignal`, and its existing bounded
VPS `post` adapter. There is no default provider. Results expose `summary_ref`,
source references, dispatch references, attempt references and the storage
settlement. Read retained bytes with the kernel's `readArtifact` API, rather than
creating another archived checkout. `runner.close()` closes only when inactive.

The fixture byte limits are test configuration, not production recommendations.
This adapter requires a newly pinned managed producer campaign; it does not
retroactively resume or mutate an old frozen run. Existing benchmark launch commands
and scorer/reviewer file readers are not automatically switched to this manifest.

## Host and reader integration

The opt-in host CLI now provides `check`, `run`, `recover` and `review`. From the
package root, use `npm run storage:benchmark-host -- check CONFIG_PATH CONFIG_SHA256`.
Configuration and both inputs must be regular, nonsymlink files beneath
`/opt/are/evolution-runtime`; the exact JSON contract is:

```json
{
  "schema_version": "are.g03-beam-managed-host-config/v1",
  "run_id": "NEW_MANAGED_DEVELOPMENT_RUN_ID",
  "wire_path": "/opt/are/evolution-runtime/SELECTED/DEV-EVENT-WIRES.json",
  "wire_sha256": "EXACT_64_HEX_DIGEST",
  "preflight_path": "/opt/are/evolution-runtime/SELECTED/TOKENIZER-PREFLIGHT.json",
  "preflight_sha256": "EXACT_64_HEX_DIGEST"
}
```

Placeholders are not runnable inputs. `check` reads pins, verifies the existing
VPS identity/runtime/container and checks filesystem headroom without writes or
provider requests. `run` uses the same two configuration arguments, binds fixed
host quotas under `/opt/are/managed-benchmarks/g03-event-v1`, and returns a retained
summary reference after downstream readability verification. SIGINT/SIGTERM
abort the provider transport and preserve attempted evidence.

`recover` uses the same arguments but cannot create a new run or dispatch. Stop
the exact `are-managed-g03-event-v1.service` first; no other unit or expired lease
proves inactivity. Recovery conservatively seals saved attempts and uncertain
dispatches without completing the remaining queue. `review SUMMARY_REF` projects
verified final answers and numeric usage directly from kernel artifacts; it does
not copy an archived source checkout or read evaluator values. The original pinned
Python review scripts remain unchanged and are not compatible with this manifest.

On 2026-10-09 the focused integration suite passes 42 tests, including eight new
host/reader controls. The current shared-worktree full suite has 676 tests:
666 pass, eight inherited H-EN source-pin failures and two skips. The count
includes concurrent work outside this integration. Ten offline managed runs
make 80 synthetic dispatches and zero external requests, retain two input objects,
release all scratch and leave no pending commands. They occupy 2,957,312 allocated
Linux bytes; this is not VHD reclamation or scientific performance evidence.
Read-only VPS diagnostics found 36 GB free on its root disk,
3.1 GB free on `/tmp`, 4.0 GB free on `/dev/shm`, the pinned Node v24.10.0 and the
expected running provider container. This is host availability, not a deployed
managed campaign or a successful provider request.

The actual G01 r287 WSL user supervisor is inactive with zero main PID and zero
restarts. Saved files contain 21/32 completed episodes, 20 valid, no terminal
result and no prediction seal. Its retained invalid result and original no-replay
rule prevent restarting it as a valid complete campaign. G02's comparator pilot
still needs execution-adapter qualification; G03 r194 remains a failed source
gate. None was resumed by adding the BEAM host. Next operational work is G01
interruption closeout, G02 provider-free adapter qualification, and a distinct
source-blind G03 hypothesis, not replaying historical calls.

The compact [host integration receipt](../../evidence/MANAGED-BEAM-HOST-INTEGRATION.v1.json)
binds the new sources and offline measurements. Historical source pins and old
integration receipts are retained as their original snapshots, not refreshed
to authorize changed code.

## Open Questions

The VPS operator still needs to bind real roots, quotas and newly selected
campaign inputs. The benchmark owner needs a named scorer/reviewer consumer for
the manifest before making result claims. Bulk G01 checkouts, other direct
writers, durable evidence retirement and archive-wide collection remain separate
work in [the parent plan](PLAN.md#open-questions). No live GLM request, existing
archive deletion, deployment or desktop activation occurred in this step.
