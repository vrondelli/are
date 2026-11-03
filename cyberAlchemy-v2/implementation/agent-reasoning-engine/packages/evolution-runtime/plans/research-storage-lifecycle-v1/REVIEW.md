# Research storage prototype review

Status: local candidate construction, 2026-10-09. Reviewer: implementation agent.
This is a source and test review, not an independent reviewer approval or runtime activation.

## Plan review before implementation

The bounded [DAG](DAG.json) starts with policy and shared persistence, then scratch
settlement and an offline producer. Archive-wide collection and a bulk source store
are not prerequisites. The current frontier is the P1–P4 prevention prototype,
followed by local regression verification. Operational archive cleanup and VHD work
remain separate, with their owners and affected stages listed in the DAG.

| Finding | Implementation choice |
| --- | --- |
| A caller supplied retention reason is not evidence of necessity. | A closed descriptor carries identifiers only. Host callbacks resolve a permitted producer and a real active, pending, retained, recovery or incident requirement. |
| Same content with different `semantic_binding` values can conflict in the current owner. | Reuse the verified existing identity unchanged. New content has one stable storage binding; separate compact reference artifacts bind each consumer and requirement. No kernel protocol migration is required for the prototype. |
| Workspace expiry does not prove inactivity. | Diagnose expired leases without deleting them. Release requires a trusted host inactivity check and the host's complete required-output list. |
| An interrupted write can leave data outside a rolled-back quota. | Commit an intent and logical byte reservation before artifact creation. Keep interrupted commands pending and charged until reconciliation; exact retries reuse stored bytes. |
| Ordinary scratch cleanup must not become another full backup. | Persist the required source references, measurements and output-settlement receipt, then release only the exact managed scratch directory. |
| A second workflow engine or full campaign ledger would duplicate existing state. | Use the current kernel for artifacts and references. SQLite holds a bounded storage operations index only; no cycle state, evidence validity or execution authority is inferred from it. |
| Historical H-EN evidence pins the main facade's exact bytes. | Expose an additive `./research-storage` package entry. Preserve `index.mjs` and historical freeze/continuity bindings unchanged. |

## Implemented scope

- [Policy](../../src/research-storage-policy-v1.mjs) and
  [descriptor schema](../../schemas/research-storage-descriptor-v1.schema.json).
- [Managed persistence and scratch lifecycle](../../src/research-storage-lifecycle-v1.mjs).
- [Offline producer](../../src/research-storage-canary-v1.mjs) and
  [CLI](../../bin/research-storage-canary.mjs).
- The additive [storage entry](../../research-storage.mjs) and `storage:canary`
  command expose the opt-in adapter without changing the pinned main facade.

The host, not agent JSON, configures roots, byte limits, callbacks and producers.
Payload callbacks are invoked only for admitted missing content or permitted
temporary writes. References preserve the requirement digest and consumer binding.
Completed command retries verify that their artifacts remain readable. Pending
writes are visible in diagnosis and must be retried explicitly with their exact
descriptor; generic recovery never manufactures payloads or calls a provider.

Storage index transactions serialize adapters sharing one root. Its SQLite page
limit, compact-state byte limit and record cap bound operational metadata. Logical
durable accounting includes unique referenced payloads and compact references plus
pending reservations; it is not a measurement of total filesystem allocation.
Artifact-owner identity files, SQLite transaction overhead and backing-VHD growth
need deployment headroom in a real host adapter. A byte budget alone does not infer
Windows free space or authorize VHD operations.

The initial prototype migrated only the synthetic rehearsal producer. The later
[managed BEAM event adapter](RUNNER-INTEGRATION.md) is an opt-in real producer
integration with offline verification, not live activation. Existing benchmark launchers,
direct filesystem writers, Git worktree removal and large archives are not covered
by this prototype. The current facade caps small artifacts at the kernel's bounded
read limit. It does not stream multi-gigabyte payloads or collect last-copy durable
evidence. Required failed samples remain readable; no scientific result, freeze,
exposure history or benchmark accounting is changed.

## Verification

Focused tests exercise shared content, unchanged legacy identities, descriptor and
budget rejection before payload creation, required failed evidence, command
conflicts, interruption after payload/reference creation, bounded scratch,
host-required settlement, active/expired leases, two-adapter reservation conflicts,
symlink refusal and interrupted removal recovery. The offline producer fixture runs
100 rounds and checks a single source object, zero unnecessary durable payload bytes,
100 released workspaces, no pending commands and no provider calls.

Run the checks from the package root:

```sh
node --test test/research-storage-*.test.mjs
npm run storage:canary -- --runs 100
npm test
```

The [implementation receipt](../../evidence/RESEARCH-STORAGE-PROTOTYPE.v1.json)
records 20/20 passing storage tests and the 100-round canary: one shared source,
zero unnecessary durable payload bytes, 100 released workspaces and zero provider
requests. Logical durable accounting is 159,865 bytes; the whole disposable fixture,
including artifact identities and SQLite metadata, occupies 3,653,632 allocated Linux
bytes. These measurements are not real benchmark results or VHD reclamation.

The full package run has 388 passes, eight failures and two platform skips. All eight
failures are historical H-EN source-pin checks. The workflow document and main facade
already differ from their historical pins in committed HEAD; their current SHA-256
values equal HEAD. The receipt records those exact mismatches. No historical pin is
rewritten to hide the failures, and this prototype does not claim an all-green product
release. The separate storage entry preserves the current main facade unchanged.

The canary's generated fixture directories are removed by its owner on completion;
its small result is retained in the receipt. It never targets existing research archives.

## Open Questions

Deployment budgets, first real producer migration, retained-claim retirement,
offline recovery guarantees and later bulk/collection work are owned by
[the plan](PLAN.md#open-questions). No repeated per-file human confirmations are
introduced within an activated managed scratch scope.
