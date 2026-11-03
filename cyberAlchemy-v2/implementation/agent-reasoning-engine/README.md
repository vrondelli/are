# CyberAlchemy Agent Reasoning Engine

For the enduring objective and criteria for selecting future experiments, read
the [project lighthouse](../../agent-reasoning-engine/LIGHTHOUSE.md).
The complete product manual starts at [docs/README.md](docs/README.md); its
[coverage map](docs/DOCUMENTATION-COVERAGE.md) identifies the guide that owns
each reader question and the lifecycle state of each release-readiness guide.
The [0.10.0-rc.1 candidate note](docs/releases/0.10.0-rc.1.md) preserves frozen
`ARE-PRODUCT-CANDIDATE-020` as history. The current working tree is a later,
unfrozen working prototype; it does not replace or mutate Candidate 020. The
[Candidate 018 release note](docs/releases/0.10.0-self-contained-candidate.7.md)
and [changelog](CHANGELOG.md) preserve the earlier private history.

The companion Product identity, Product Capability, and business ontology live at
[`../../agent-reasoning-engine/`](../../agent-reasoning-engine/README.md). This
directory owns the working runtime and exact tested implementation candidates;
the development directory owns research, designs, and historical decisions.

The request-intent vertical compiles user language into immutable Intent
Contracts before model dispatch, separates construction instructions from
visible product requirements, records explicit corrections as successor
reflections, and exposes quiet, explain, inspect, and control projections.
Codex app-server integration is opt-in and defaults to no-op; the intent
benchmark lane measures these distinctions directly.

This directory is the product surface for the integrated ARE working prototype.
It composes deterministic routing, request-aware Context
Envelopes, automatically evolved append-only Reasoning State, an exact-bound
opt-in definition-readiness semantic domain, authenticated restartable Codex
app-server continuity, an ARE-owned conversation runtime, measured
cache-affinity telemetry, and the real-reasoning benchmark.

Use Node `26.8.1` and begin with:

```sh
node bin/are.mjs doctor --json
node bin/are.mjs test
npm run distribution:materialize -- /tmp/are-standalone
```

The product profile now names `desktop-companion` as an optional, disabled
native source component. Its identity comes from the real Tauri JSON manifest,
not an invented Node package. Selecting its source also selects its declared
DSH and Evolution source dependencies. Because the current Evolution package
remains research/development-only, this composition requires the explicit
`development: true` option to `materializeStandaloneDistribution`; selecting
Companion without that option refuses. Minimum Core and separately selected DSH
closures remain unchanged in scope. Source selection does not enable services,
install DSH dependencies, build a native executable or qualify an installer.

Selected native identity is bounded and validated before source assembly.
Malformed, missing or oversized native metadata refuses selected Companion,
while an absent, unselected Companion does not block minimum Core. Generated
Companion `dist`, Rust `target` and `node_modules` are not source-package inputs.
Both native builders now explicitly select the supplied-evidence source view,
DSH and the unregistered MCP relay using one shared source-options constant.
The full research component remains development-only; the complete Companion
source/test component still selects that full development dependency. This is
source packaging, not a built or qualified native artifact. Joined native
artifacts, DSH dependency installation and installed qualification remain open.
See the [Evolution source views](packages/evolution-runtime/SOURCE-VIEWS.md) and
the original
[composition evidence and Open Questions](packages/evolution-runtime/evidence/COMPANION-PRODUCT-COMPOSITION-2026-10-08.md).

Repository sessions can consult the engine without starting a host or model:
`node bin/are.mjs decide route|context|effect|continue < request.json`.
The [CLI contract](../../agent-routing/capabilities/are-cli/README.md) defines
session correlation, receipt bindings, examples, exit codes and open questions.
The local [ARE MCP server](packages/are-mcp-server/README.md) now exposes those
decisions together with evolution status, commands, and content-addressed
evidence retrieval. Client registration and restart are separate operational
steps; MCP availability does not grant effect authority.

One-shot decision input is limited to 1 MiB and one cumulative 30-second
deadline; additional chunks do not renew it. Advisory `hook prompt` and
`hook compact` input uses the same byte limit with a 10-second deadline below
the existing 15-second host timeout. Refusals preserve each command's output
protocol without echoing input. Persistent gateway/MCP streams are not subject
to this EOF contract. See the [control input evidence and open questions](packages/evolution-runtime/evidence/CONTROL-INGRESS-LIFETIME-2026-10-08.md).

`node bin/are.mjs hook prompt` adapts prompt events to advisory routing evidence.
`hook config` prints candidate registration; `hook inspect-host` reports the
selected host's observed feature state. See the
[hook adapter contract](../../agent-routing/capabilities/are-cli/HOOKS.md).

`node bin/are.mjs hook native-test /exact/path/to/codex` runs a pinned native
app-server canary against a loopback response fixture. It tests hook delivery
without an external model; [scope and evidence](../../agent-routing/capabilities/are-cli/NATIVE-HOST-TEST.md)
describe its isolated configuration and test-only trust override.

`node bin/are.mjs hook native-events-test /exact/path/to/codex` additionally tests
request-bound tool and completion events, using one fixed harmless shell command.
The [event adapter contract](../../agent-routing/capabilities/are-cli/EVENT-BINDING.md)
describes the in-memory API, replay rules, limits and native evidence.

The working metadata retains the `0.10.0-rc.1` version label for compatibility,
but the current bytes are not frozen. Candidate inspection addresses historical
frozen evidence and must not be used to claim the successor working tree is a
release candidate:

```sh
node bin/are.mjs candidate inspect --json
npm run release:verify
```

The [release process](RELEASE.md) defines the private candidate boundary,
verification gates, and the separate lifecycle of ContextBench research.

The freeze command materializes a content-addressed source closure, runs the
complete product suite, runs the registered failure-to-learning canary, and
writes immutable candidate, compact canary, and test-receipt records under
`evidence/`. A fixed candidate identity is never overwritten with different
bytes. The inspection command re-materializes the current closure and blocks on
source drift or evidence tampering. These records leave product approval as
`not-requested`; commit, push, activation, publication, release, and deployment
remain separate owner actions.

Start the configured app-server gateway with:

```sh
node bin/are.mjs gateway \
  --listen /run/user/$(id -u)/are-codex/gateway.sock
```

The product default loads the verified
`profiles/repository-runtime-v1.json` policy/context bundle and does not reread
mutable repository authority files. Development-only live reads require the
explicit `--development-live --config ... --repository-root ...` mode.

Minimum Core is the default closure. DSH, MCP, coding-agent and other host
adapters are opt-in extensions; evolution and benchmark machinery are research
or development layers. The generated
[capability matrix](docs/generated/CAPABILITY-MATRIX.md) is the current source
for layer, maturity, default-enable and install posture.

The gateway supports the exported
`are.gateway-backend-adapter/v1` contract in
`packages/codex-app-server-wrapper/src/backend-adapter.mjs`. Codex remains the
default backend. Any agent process that implements the validated JSON-RPC 2.0
over JSON-lines transport can use the same authenticated continuity protocol
through `createJsonLineProcessBackendAdapter`. Adapter selection grants no
effect authority and does not install or deploy an agent process.

`packages/conversation-runtime` is a required product component. It owns
conversation identity, ordered turns, pending-decision gates, internal route
changes, usability observations, and bounded improvement handoff while keeping
the user in one conversation.
For an existing host task, internal runtime ownership is not yet control of
that task's chat. The [activated-session control contract](../../development/agent-reasoning-engine/planning/automatic-thread-integration-v1/SESSION-CONTROL-CONTRACT.md)
defines the conditional one-writer handover and preserved host/user authority;
CLI, MCP, hooks and disposable gateway canaries do not activate a task.
The [integration surface map](../../development/agent-reasoning-engine/planning/automatic-thread-integration-v1/INTEGRATION-MAP.md)
classifies the gateway, proxy, backend, tool, model-transport, UI and Evolution
boundaries; its [registry](src/integration-surface-v1.json) is candidate
architecture evidence, not a live activation registry.

`node bin/are.mjs benchmark --mode core` exposes the benchmark through the same
product entrypoint. Define remains a separate CyberAlchemy workflow and is not
part of the self-contained ARE distribution.
The improvement surface runs the registered failure-to-learning canary and
shows a compact view of any saved result:

```sh
node bin/are.mjs improve run-canary --output /tmp/are-failure-learning.json
node bin/are.mjs improve inspect --report /tmp/are-failure-learning.json
```

Every benchmark result now projects failed checks into exact-bound Improvement
Signals and Research Hypotheses. The canary executes the complete chain from a
real stale-reuse failure through the context-bound implementation pattern,
development replay, disjoint holdout, `KEEP`/`REJECT` comparison, and retained
learning epoch. It does not activate the candidate.

The [evolution lifecycle architecture](packages/evolution-runtime/EVOLUTION-LIFECYCLE.md)
explains how objectives, hypotheses, five separate cycle kinds, durable
coordination, evidence, handoffs, independent evaluation, and controlled
upgrades combine into long-running ARE evolution. It also distinguishes the
implemented runtime from intended production adapters and explains the current
HEN-10 hybrid execution boundary.

Run the fixture-only model-driven coding-agent vertical with explicit
per-action approval:

```sh
node bin/are.mjs coding-agent demo --approve --keep
```

This command uses the scripted model transport, changes only a newly created
temporary fixture, runs its tests in a separate verifier process, and returns
a bounded patch-candidate receipt. The package also exposes a Codex App Server
transport adapter for an already initialized RPC client and thread. Run the
combined live path with `npm run coding-agent:canary`; it invokes one real model
turn through the restartable gateway and applies the captured candidate only to
an ephemeral fixture after authenticated gateway recovery.

The default product performs no semantic evaluation or effects. The configured
definition-readiness domain activates only when explicitly enabled. Cache
affinity is an optimization, provider cache use is reported only from configured
provider fields, and session expiration never truncates an append-only ledger.
Exact-prefix eligibility is bound to the current Context Refresh Assessment;
selected dependency drift creates a successor projection. Its receipt and any
observed provider cache telemetry are checkpointed and recovered together.
Restart recovery replays completed stable requests and blocks unknown crash-time
outcomes instead of redispatching them. This
engineering stability candidate does not itself grant acceptance, publication,
deployment, or external-effect authority. The coding-agent vertical is an L2
live-session candidate with one controlled gateway restart/reconnect canary;
it does not claim general live-model reliability, proxy installation, network
isolation, or a production sandbox.


The reusable `src/gateway-session-client.mjs` client retains gateway credentials,
stable request identities and hook bindings across a transport reconnect. Its
[construction contract](../../agent-routing/capabilities/are-cli/GATEWAY-CONTINUITY.md)
contains the API, verification command and open questions. The [native gateway canary](../../agent-routing/capabilities/are-cli/NATIVE-GATEWAY.md)
now verifies callback delivery through a reusable loopback bridge during client
disconnect and completion recovery after reconnect. Client process restart and
operational installation remain separate.

## Finishing baseline: selection is not qualification

Run `node bin/are-finish-inspect.mjs --json` for the finite35-obligation,
11-retained-decision, five-milestone source/acceptance overview. Each obligation
includes its owner role, task and decision dependencies, acceptance, actual
source hooks, missing artifact proof and remaining gap. PASS means these
construction sources were inspected, not that ARE is installed or release-ready.

The [release selections](src/finishing-release-selections.candidate.json)
preserve the user's ARE-owned-first, Observe-default and supplied-evidence-only
Evolution choices independently in the closed v2 record. The inspector now
projects the selected Evolution mode beside its still-unqualified operational
profile reference. That reference is not followed as an extra source read or
treated as proof of profile currentness; the fixed 40-read budget and full
35-obligation/11-decision/five-milestone scope remain. Research, upgrades and
lesson application are disabled in this selected release posture; recording
the choice does not activate the installation. See the
[selection evidence and open questions](packages/evolution-runtime/evidence/FINISHING-EVOLUTION-SELECTION-2026-10-08.md).
The original [client selection record](src/finishing-client-selection.candidate.json)
is retained as historical construction evidence, not an inspection fallback.
The current0.162 construction
profile is digest-bound and remains unqualified; it does not change the default
historical profile or start a client. The inspector traces the actual owned
launcher, client host, managed session and UI. The stock Desktop JSONL proxy is
listed separately, never substituted for that client or advertised as qualified.
Missing/tampered choices, profile drift or missing owned sources make inspection
incomplete. Inspection does not read credentials, private journals, installed
processes or transcripts and makes no provider requests.

The [completion ledger](../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md)
owns current construction evidence and Open Questions. The user selected Observe
as the first-release default learning mode: record feedback without applying it.
This target decision does not activate the current installation; ordinary
startup remains disabled. Semantic interpreter selection and installed startup
qualification remain open, as do operational Evolution, supported OS/resource
budgets, installed packages and final successor selections and proofs.
The JSON and text inspection project that selected mode, not a configured live
profile. The historical learning decision stays open for its remaining interpreter
and installed-startup proofs; selecting Observe does not select a provider or
permit lesson reuse. Both recorded choices share one bounded, closed source
read; malformed choices cannot direct reads or silently fall back to history.
