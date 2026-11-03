# Managed BEAM event runner integration

The first real benchmark migration is the G03 BEAM event-generation producer.
Its eight sealed development wires and bounded responses fit the existing small
artifact facade. The owner requested plan review and implementation on 2026-10-09.
This construction slice includes offline execution and recovery tests, not live
provider calls, deployment, historical archive deletion or scientific claims.

## Design and reviewed DAG

`inspect → select producer → review → command lookup → managed runner → tests → receipt`

| Task | Depends on | Completion condition |
| --- | --- | --- |
| Inspect | none | Storage facade and actual G01 and G03 write boundaries identified |
| Select producer | inspect | Bounded BEAM event inputs; no large Git checkout migration |
| Review | select producer | Recovery and retention obligations identified before code |
| Command lookup | review | Existing storage index exposes bounded verified command references |
| Managed runner | command lookup | Inputs reused, dispatch marked, attempts retained and scratch settled |
| Verify | managed runner | Success, failure, interruption, restart, scope and budget tests pass |
| Evidence | verify | Source hashes, measurements and limitations retained compactly |

## Plan review

Self-review is source/test review, not independent product approval.

- Preserve historical runner bytes and frozen campaigns. Add a versioned managed
  event producer using the same event request/validity and zero-retry rules.
- Keep source wires and tokenizer preflight once through content-addressed reuse.
  Do not store a new source environment or compressed backup per execution.
- Retain every attempted final answer, usage, request identity and failure record,
  including invalid responses. Project only final content and numeric usage;
  provider reasoning text, tool calls, credentials and transport headers are excluded.
- Reserve a dedicated storage envelope before dispatch. All managed writes pass
  through the storage facade. Limits are host configuration, not agent justifications.
- Record dispatch intent before a provider call. A marker without a saved attempt
  is terminal interruption on restart, never permission to repeat the paid call.
- Recover pending evidence writes from already-stored bytes where possible.
  Missing payloads remain held. Cleanup requires settled required commands and
  host-confirmed inactivity; expiry alone does not prove that a worker stopped.
- Use bounded command lookup in the existing storage index. Do not introduce a
  second cycle ontology, campaign state database or provider retry mechanism.
- Cleanup removes only newly registered hashed scratch. Existing source files,
  archives, historical results and last-copy durable evidence are not targets.

## Product frontier and operational residue

Runnable frontier: the opt-in producer API and offline tests. Exact dependencies
are the storage facade, durable artifact kernel and the inspected BEAM event wire
contract. No ontology selector changes or ontology runtime prerequisite.

The VPS operator later selects real roots and measured capacity limits, verifies
inactivity on restart, and launches a newly pinned managed campaign. The benchmark
owner must connect retained artifacts to scoring/reviewer consumers before any
result claim. These operational tasks do not block offline construction. G01 bulk
checkouts, other direct writers, legacy archives and VHD maintenance remain outside
this integration. The adapter is not archive-wide enforcement.

## Benchmark resumption integration

The reviewed next DAG is `campaign status → host configuration → no-spend
preflight → managed launch or recovery → artifact review → verification`.
The product frontier is the opt-in [VPS host](../../research/g03-beam-r1/managed-event-host-v1.mjs)
and [verified final-answer reader](../../research/g03-beam-r1/managed-event-reader-v1.mjs).
There are no ontology selector dependencies or new cycle state database.

Preimplementation review keeps configuration closed and hash-pinned, assigns one
fixed host storage namespace, preserves the existing container-owned credential
bridge, and excludes credentials from caller input. Production budgets are
64 MiB durable payload accounting, 1 MiB scratch, 8 MiB metadata, 10,000 records
and 256 MiB minimum free disk; physical capacity is checked separately. The
host, provider adapter and reader hashes enter the immutable run freeze.
These bounded budgets cover this eight-answer producer, not bulk source archives.

Recovery is a separate mode with no live provider. It requires an existing run
freeze and an inactive fixed supervisor with zero main PID; the producer also
checks its exclusive lock. Expiry, a reply's wording, or a successful unrelated
service is not an inactivity proof. Review checks every source, freeze, dispatch,
attempt, answer hash, denominator and known usage total before projecting final
answers. Review is unscored exposed-development evidence, not a gold/judge adapter.

Operational support remains separate: select exact scientific inputs and a new
campaign identity, freeze their tokenizer evidence, stage a tested source version
on the VPS and select its launch unit. Existing failed or uncertain campaigns
remain immutable. These tasks affect real dispatch, not offline construction;
benchmark operation and deployment retain their distinct route boundaries.

## Open Questions

Which deployment quotas and live campaign inputs should the VPS operator bind?
The final-answer reviewer consumer is now implemented; calibrated scoring and
gold access still require a separately selected scientific evaluator. Which
newly selected development hypothesis justifies another BEAM event execution?
See [RUNNER-RESULT.md](RUNNER-RESULT.md) for implementation verification, and the
[parent plan](PLAN.md#open-questions) for bulk migration and retained-claim retirement.
