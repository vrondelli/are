# CyberAlchemy v2 Agent Instructions

This project is a standalone private checkout. Its selected DomainSpec v2 and
Node/TypeScript sources live under `craft/`; no `domainspec-core` checkout is a
runtime or validation prerequisite.

## Local Authority Model

- Canonical local definitions source:
  [authority/definitions/DEFINITIONS.md](authority/definitions/DEFINITIONS.md)
- Definitions lookup:
  [authority/definitions/DEFINITIONS-INDEX.md](authority/definitions/DEFINITIONS-INDEX.md)
- Authority import ledgers:
  [authority/imports/README.md](authority/imports/README.md)
- Stable repository constitution:
  [authority/constitutions/STABLE-REPOSITORY-CONSTITUTION.md](authority/constitutions/STABLE-REPOSITORY-CONSTITUTION.md)
- Project discipline catalog:
  [disciplines/DISCIPLINES.md](disciplines/DISCIPLINES.md)
- Source map:
  [SOURCE-MAP.md](SOURCE-MAP.md)

Narrative, research, observability, inventory, ontology, and ops artifacts may
explain these surfaces, but they do not redefine them.

## Working Rules

### Craft and AlchLang: reuse before implementation

For every Craft/AlchLang explanation, audit, design, plan, implementation and
subagent brief, start with the relevant records in the
[development capability registry](product/craft/capabilities/development-registry/README.md).
Query its local JSON/module API for the active slice, reuse that context while
its inputs remain applicable, and refresh it when relevant inputs change; the
[capability map](product/craft/capabilities/development-registry/CAPABILITY-MAP.md)
is a generated readable view, not a separate source of truth.

- State **required behavior → existing capability/profile/example → specific
  delta**, and classify each item as **reuse**, **configure**, **extend**,
  **new**, or **unverified** before proposing implementation tasks.
- Inspect actual source, executable examples and the latest applicable test
  result. Keep working-tree changes, installed releases and historical test
  pairs distinct. A limitation of one older profile is not a system-wide gap;
  inspect the other supported generation paths.
- An absent registry entry, stale document or unavailable verification means
  **inspect/unverified**, not missing implementation. Reuse the already generated
  protected HTTP/Auth/SQLite foundation; require a concrete unsupported behavior
  before extending it. Demonstrate that delta with the smallest useful case
  when practical. Do not rebuild the foundation to verify a new application.
- Give delegated workers and reviewers the same capability IDs, baseline,
  evidence scope and deltas. Reviewers must challenge duplicated completed work.
- When creating or meaningfully changing a capability, update its registry
  record through the revision-checked API in the same change; refresh its source,
  example/profile links, limits and applicable verification status, and regenerate
  the readable map. Preserve prior results/history; changed source must not
  inherit passing evidence from another tuple. This is normal implementation
  bookkeeping, not a new approval, routing, proof or per-edit gate.
- Use `affected` for changed paths and `assess` for a proposed work list. The
  registry records evidence and caller assessments; it does not grant runtime,
  implementation or publication authority. Keep one accumulating implementation
  and the existing build-mode cadence.
- Inspect dependency integrity as well as direct references. Preserve separate
  local/fixture, wire, provider and measured-model result scopes; a partial app
  stays partial, and fixture success cannot qualify a real provider/model.
  Shared application files and central schema/SDK/export joins have one writer
  per owner, with serial handoff when that owner changes.

### Craft and AlchLang integration development

For humans and agents changing integrations, adapters, profiles, transports,
storage, source connectors or recovery behavior, follow the
[integration development process](product/craft/development/integrations/README.md).
Record the neutral business contract, inspected reuse and exact delta; separate
profile/adapter/resource identities, completion guarantees and evidence scope.
Cover setup/credentials, compatibility, synchronization, migration/rebuild,
retention/retirement and per-operation retry/unknown/failover policy. Default to
no fallback; an unknown write/delivery/paid effect cannot be repeated through a
different provider merely because a health check fails. Reuse original owners.

Update the current assessment/DAG only when the specific behavior changes, and
batch registry CAS/source/dependency updates at a meaningful change or finalization.
Do not stop each coding step for metadata. Use the integration checker in default
work mode with `--family` or `--changed` for the active slice and focused functional
checks. Draft metadata, unclassified new helper files, affected dependencies and
working source drift are inspection notes, not approval or assessment-expansion
gates. Final mode requires the selected integration metadata and relevant input
closure to be current; unrelated drift remains advisory. Give workers the same capability IDs, baseline, assessment,
delta and source owner. Source/formation/fixture/provider/quality remain separate;
no new profile is implemented merely because it has a descriptor. This is normal
development bookkeeping, not a new approval, independent-review, sealed-candidate
or per-step proof gate. Keep the build-mode cadence below. The process is also
linked from CONTRIBUTING.md; no Git hook or hosted CI is activated by it.

### Craft and AlchLang cumulative implementation

After the owner authorizes a selected Craft/AlchLang implementation objective,
that authorization covers its ordinary coding, debugging, testing, integration
and dependency-ready continuation steps. Apply this cadence to the current
reference-app/integration DAG as well as C01–C15; a task ID is not a new objective
or a new governance boundary. Keep one mutable working implementation. Move to
the next functional dependency when its required interface/behavior works; a
completed assessment, registry refresh, package receipt or formal task-closeout
is not a prerequisite to continuing development.

Do not repeat routing, ARE context/effect/continuation calls, governance admission,
approvals, sealed candidates, independent reviews, evidence receipts or formal
proofs between capabilities. Use focused functional checks and repair the same
source; avoid full-suite reruns after every small edit. Batch ordinary notes,
assessment/registry updates and map rendering at meaningful changes or before
finalization. Working drift must not inherit a current pass, but it does not
mean missing implementation or require a new candidate. The checker defaults to
work diagnostics; `--final` checks only the selected advertised closure strictly.
Historical review audits are opt-in, never an implementation dependency.

Produce **one consolidated proof after the complete selected objective works**.
At that point run the selected end-to-end/regression/negative cases, finalize
actual package identities and evidence, and state unsupported/unrun facets.
The prior [C01–C15 build-mode instruction](goals/plans/craft-alchlang-generic-applications-2026-10-18-r5/BUILD-MODE.md)
remains the historical detailed scope for that chain. This cadence does not grant
new implementation/effect authority: the current flow-blocker repair request does
not start all planned application/provider work. Genuinely new objectives and
external/destructive effects still require their own existing authorization.
Publication, deployment, live activation, local hosting, TDE and EVF stay deferred.

- Keep source evidence linked by path. Do not copy large upstream documents into
  this project unless a later import plan requires it.
- Stage scattered definitions, glossaries, constitutions, axioms, quality rules,
  and anti-patterns under `authority/imports/` before promoting them.
Legacy umbrella inventory and ontology read models retained under `craft/support/core` are
provenance only, not active routing or authority dependencies.
- Keep public Arcanum patterns separate from private DomainSpec evidence.
- Generated runtime mirrors are evidence of projection, not canonical source.
- Research may propose; authority decides; implementation waits for a gate
  unless the owner has already authorized the exact local work. Owner-authorized
  Craft/AlchLang objectives follow the cumulative cadence above without repeated
  intermediate gates.
- Every durable informational artifact should carry an Open Questions section or
  link to the artifact that owns its unresolved questions.

## Agent Routing

These rules apply once to genuinely new repository objectives. Already-authorized
Craft/AlchLang implementation objectives, including the reference-app/integration
DAG, follow the cumulative exception above: ordinary coding, debugging, testing
and integration are continuations, not new routing/governance requests.

For a new objective, begin at `CA2-ROUTE-ENTRY` and load these three bootstrap
files:

- [Routing profile](agent-routing/profile.json)
- [Route registry](agent-routing/routes.json)
- [Router contract](agent-routing/ROUTER.md)

The registry is the single repository objective router. Select exactly one
non-entry route and announce its `read_first` list before reading it. Follow
its lifecycle state, authorization requirements, write ceiling, and blockers.
If the objective cannot be resolved unambiguously, use `CA2-ROUTE-AMBIGUOUS`
and ask for the smallest missing decision. Do not introduce routing fallbacks.

After the bootstrap reads, call the local ARE CLI to evaluate the request:
`node implementation/agent-reasoning-engine/bin/are.mjs decide route`, with
one JSON request on stdin. Follow the exact
[CLI contract](agent-routing/capabilities/are-cli/README.md) and
[request schema](agent-routing/capabilities/are-cli/request.schema.json).
Preserve the user's raw text, mark inferred objective fields, and use distinct
caller session/request IDs. ARE evaluates the registry; it does not replace it.
Use the returned route contract for selection. Carry its receipt into `context`,
`effect` at consequential boundaries, and `continue` at completion boundaries.
These calls grant no effects and do not erase existing user authorization.
Engine/source failures are explicit diagnostics, never alternate routing.

When the user expresses an intention to start an unbounded new product,
project, system, capability, workflow, or initiative, label the objective
`define-intake` rather than inferring Plan or Implement. Route it through
`CA2-ROUTE-DEFINE` and use the Define process to elicit and confirm the user's
domain language, scope, desired outcome, consumers, distinctions, constraints,
owners, and open questions. Do not relabel an explicit implementation request
for an already-bounded target. A Definition Pack remains candidate evidence;
route any later Plan or Implement request separately.

Use `CA2-ROUTE-LOCATE` and the [project index](agent-routing/project-index.json)
to resolve user-cited names before asking for paths. For explicitly scoped `../domainspec-core` lookup, use
`CA2-ROUTE-DOMAINSPEC-CORE` and its
[sibling inventory](agent-routing/DOMAINSPEC-CORE-INDEX.md). When recent work is
relevant, use `CA2-ROUTE-RECENT` for bounded committed context, then return to
the original objective route. Keep uncommitted work distinct from that history.

Route availability, runtime availability, and governance admission are separate.
Carry forward the `CAV2-D65` construction chain for implementation-bearing work;
route selection does not grant authority or authorize effects.

### Ontology-runtime enforcement suspension

The candidate ontology runtime is not a mandatory repository prerequisite.
Direct diagnostic calls use `CA2-ROUTE-ONTOLOGY`; other work declares its exact
record and selector dependencies under the selected objective route. Mandatory
enforcement requires a separately selected and validated Rust governance binding.

## Native development toolchain

For Rust/C/C++ builds, use `tools/toolchain/run <command>` from this checkout,
or its absolute path from another working directory. The launcher supplies
Cargo, GCC and the linker without relying on login-shell configuration. See
[tools/toolchain/README.md](tools/toolchain/README.md) for the version lock,
installation and `doctor.py` verification. Preserve nested Rust toolchain pins;
do not invent per-test paths or install another temporary compiler.

## Open Questions

Routing questions are owned by the [router package](agent-routing/README.md),
[project lookup contract](agent-routing/PROJECT-LOOKUP.md), and
[recent-context capability](agent-routing/capabilities/recent-context/README.md).
