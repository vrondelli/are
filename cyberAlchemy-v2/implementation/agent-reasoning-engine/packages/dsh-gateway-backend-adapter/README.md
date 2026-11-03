# ARE DSH gateway backend adapter

This package adapts the pinned DeepSeek Harness headless runtime to the JSONL
app-server lifecycle already consumed by the ARE gateway. It is a bounded first
slice: one DSH process per turn, bounded active turns, bounded replayed
conversation history with durable per-thread restart recovery, no steering, and no effect tools. `turn/interrupt` waits
for the child process tree to settle. ARE `additionalContext` is preserved in a
tagged prompt section rather than being silently discarded.

The dependency is pinned to `@deepseek-ai/dsh@0.1.5-rc.2`. The adapter always
accepts only provider configuration plugin IDs in an optional overlay, then
applies its bundled read-only restrictions last, so the overlay cannot add a custom
plugin or re-enable stock effect tools. The real-runtime canary uses a loopback-only scripted
OpenAI-compatible provider, advertises zero tools, needs no credential, and
does not make an external model call.

The headless launcher adds `config/headless-read-only.patch.yml` after the
unchanged Web/shared `config/read-only.patch.yml`. The pinned base enables a
workflow worker that depends on `subagents`; because ARE deliberately disables
that service, the headless-only layer disables its dependent worker too. It
does not restore delegation, tools or autonomous work to make boot pass. The
existing Web manifests, shared restriction layer and private patch remain
unchanged. See the [offline packaging and startup evidence](../../apps/desktop-companion/docs/OFFLINE-PINNED-DSH-PACKAGING-2026-10-09.md).
Native Companion builders now copy a manifest-verified existing dependency tree
offline, separately from the generic source distribution. They refuse a foreign
native runtime tuple; an npm lockfile alone is not Windows dependency evidence.

The [reviewed successor constructor](scripts/prepare-graph-successor.mjs) accepts
an exact ancestor and an explicit bounded [source review](config/dsh-host-owned-successor-review-2026-10-10.candidate.json).
It changes only the listed local pins and candidate identity, then checks every
pin, static import and installed package through the unchanged graph verifier.
It returns an in-memory candidate and a content-free receipt; it writes nothing,
does not select the candidate as a default, and never accepts newly discovered
drift automatically. The original graph and frozen selections stay unchanged.
See [successor evidence and open delivery work](evidence/REVIEWED-GRAPH-SUCCESSOR-2026-10-10.md).

## Install and test

```sh
cd implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter
npm ci --ignore-scripts --no-audit --no-fund
npm run patch:dsh
npm test
npm run canary
```

`patch:dsh` applies a candidate private patch to the exact pinned, nested
`@deepseek-ai/dsh-session@0.1.5-rc.3` installation. It verifies the lockfile,
package versions, and original source digests before any write, and is
idempotent for the expected patched files. `verify:dsh-patch` runs before tests
and canary; a fresh `npm ci` must be followed by `patch:dsh`. Source drift
fails closed. The repo-owned applicator is the durable source; generated
`node_modules` edits are disposable. Installing the patch alone does not
enable ARE Web admission; the disposable Host-owned Web fixture loads it
explicitly and binds the Session guard before Agent publication.

The candidate `src/web-prompt-permit.mjs` now connects that checkpoint to real
ARE `route` and `context` preparation for direct, text-only requests. The
disposable Host-owned Web profile now binds one local Host, a native Agent
generation, the closed loaded graph, the gateway writer, and the no-tool
preset before admitting Web prompts. It is not installed into the user's
ordinary DSH Web process or the shipped headless adapter. Unknown/ambiguous
ARE requests and image/file content fail closed in this slice. The test-only
`config/presets/are-read-only` root also demonstrates why disabling Host tool
rows alone is insufficient: the stock Web `standard` preset still contributes
model-facing tools. Do not use this prototype preset as a full-Web parity
claim.

The qualified AgentLoop now adds the selected ARE context as a transient,
bounded system message to the model request after its native request is built.
The context is bound to the admitted text and request receipt, and the local
provider test confirms receipt without adding the context to native Session
history or the browser's redacted history. The opt-in `dsh-web-host` command
now sends route/context preparation and durable gateway-journal operations to
one separate ARE process. A proxy thread provides the synchronous facade
required by the pinned native Session append guard; it does not own the file
writer. Loss of the ARE process closes both admission paths without an
in-process fallback. The DSH Host still owns the native Session writer. This
is a DSH Web-specific gateway sidecar, not yet the shared Codex gateway server
or full control of arbitrary DSH Web sessions. A live Host test kills the
sidecar after native Session creation: shutdown reports an unsafe release,
does not checkpoint a release index, and a fresh Host refuses automatic
adoption of that unreleased Session.
The Host-to-sidecar preparation channel rejects inputs over 512 KiB and more
than 16 pending preparations before IPC dispatch. Those rejections leave the
single journal writer healthy; valid requests can proceed when capacity frees.
Immediately before provider-stream invocation, the Host rechecks the exact
prompt or queue-edit intent in that journal and appends a content-free
`dsh-model-entry-intent` observation bound to the native turn, selected
context, and model-facing message digest. It records an attempted dispatch,
not proof that a remote provider received or consumed the request.

The canary should print one JSON object with `"ok":true`, the pinned DSH
version, and `"tools_advertised":0`.

## Adapter use

```js
import {createDshGatewayBackendAdapter} from "./index.mjs";

const adapter = createDshGatewayBackendAdapter({
  dsh_home: "/absolute/private/dsh/home",
  patch_path: "/absolute/provider/profile.patch.yml",
});
```

The returned object implements `are.gateway-backend-adapter/v1` and is
selectable through `are gateway --backend-agent dsh`. `patch_path` is an optional
provider/configuration overlay; the bundled read-only patch is always applied
after it. Configuration may also set `dsh_entry` when the pinned package is
installed outside this package.
The adapter declares `thread_ownership: gateway-created`. The ARE gateway
requires a thread to be bound to its consumer before DSH resume or turn start;
it does not treat knowledge of a durable backend thread ID as ownership. If
gateway ownership records are lost, the backend history remains on disk but
cannot be silently adopted by a new gateway session. A real gateway CLI plus
ARE-wrapper fixture now passes one local turn with ARE-added context; this is
not an installed-client or live-service result.
DSH now declares a closed client-method set separate from the Codex host
catalog. An owned `thread/close` reaches DSH and reclaims its thread, whereas
undeclared `thread/read` fails before dispatch and compaction remains
unsupported. The adapter also declares the six server notification methods
emitted by its shim; each requires a bounded thread ID already owned by the
gateway consumer. Responses must correlate to a forwarded request and any
returned thread ID must match its requested thread. Unknown server methods,
unowned events, and unsolicited responses terminate that gateway session.
This is the shim's event contract, not attestation of an arbitrary DSH process.
The separate DSH Web prompt tracker accepts only its exact `are/redacted`
projection marker as an ignorable unknown journal type; a plugin-supplied
unknown event is rejected even if it claims to be ignorable.

The adapter starts from a minimal inherited environment. Provider credentials
must be passed explicitly through adapter configuration. Configure
`workspace_root`, a private `dsh_home`, `turn_timeout_ms`, `max_threads`, and
`max_active_turns` for
hosted service use. Requests outside the workspace root, excess threads,
oversized prompts, and unsupported non-text inputs fail closed.

The gateway CLI accepts `--dsh-env-allowlist NAME,NAME`; only those named host
variables are forwarded to the DSH adapter. Do not place credential values in
command-line arguments.

## Boundaries and open questions

An opt-in local prototype of the restricted Host-owned DSH Web profile is
available through `node implementation/agent-reasoning-engine/bin/are.mjs
dsh-web-host --home /absolute/private/dsh-home --workspace
/absolute/selected/workspace`. The home must already exist, be owned by the
caller and mode 0700 on Linux. The command verifies the pinned source/graph
manifest, starts Web on a loopback-selected port, prints DSH's tokenized local
URL plus a content-free `are.dsh-web-host-ready/v1` receipt. On SIGINT/SIGTERM,
ARE first closes new Web mutation admission, waits up to 30 seconds for
in-flight admissions to settle, then drains each live owned Agent, verifies durable native history and request
outcomes, releases its writer, and reports the released native IDs in
`are.dsh-web-host-stopped/v1`. An unreconciled release exits nonzero; do not
blindly resume it. Clean shutdown atomically checkpoints the released IDs
against the private gateway journal head, selected workspace and pinned
manifest. A fresh invocation automatically resumes only that verified set;
repeated `--resume-session session-...` arguments provide an explicit recovery
path if no valid index can be used. The owner still checks each native release
cursor before handover. The authenticated Web list then exposes the same native
Session. This was live-tested with a disposable private Home.
The 2026-10-06 Host and canary manifests pin the journal worker after a
pre-notification response race fix. A worker response signalled just before the
Host begins its synchronous wait is now accepted instead of faulting the Host.
Both complete graph manifests verify against the installed pinned DSH tree.
The manifest ID change deliberately prevents an older release index from being
silently resumed under the changed Host source; reconcile and explicitly resume
an older private Home only after checking its native release cursor. The focused
race test and resumed-Host observer test passed. An interrupted serial package
run reached 77 passed, zero test failures and 19 cancellation reports; it is
not a full-suite pass.
The subsequent `-prep1` Host manifest revision adds a content-free
`dsh-are-preparation-observed` event to the same exclusive gateway journal,
after an exact prompt or queue-edit intent and before native insertion. It binds
the backend thread and request digest to the ARE route/context receipts, but
stores no prompt text, plan, goal, or hidden reasoning. Wrong-request and
duplicate observations reject; compaction/reopen preserves the receipt. Both
revised manifests passed full source-pin and 523-package verification, the
separate read-only manifest passed after its source-pin refresh, the gateway
store suite passed 41/41, the Host-owner suite passed 31/31, and an authenticated
Web create/mutation conformance fixture passed. The Companion now projects the
latest retained route/context preparation per active DSH Agent, separately
from native turn state. The projection is content-free and is not a plan,
goal, Reasoning State Frontier, or proof of model context use. The extracted
Windows Companion and disposable DSH Host UI smoke passed 2/2 on 2026-10-06;
the test verified Windows observation plus Adapters and Threads display.
Four focused release/recovery checks subsequently passed against the resealed
profile: the release index rejects mismatched workspace/manifest/journal heads
and unsafe files, an unowned native append blocks resume, and a clean durable
release supports an exact second handover after abrupt exit. These fixtures do
not qualify arbitrary crashed or live Homes for automatic adoption.
The command never changes the default DSH installation or claims
control of a stock Codex task. The selected Home and workspace are explicit;
do not reuse a live DSH Home with unrelated Sessions. This remains a
single-local-Host, read-only, candidate profile. A local DSH client plugin now
adds a compact ARE prompt-outcome indicator to the Session header. It consumes
only the bounded `arePromptOutcomes` projection from the Session list/history
and control baseline; it provides no browser write path and hides itself before
the first prompt. The authenticated Web boot graph, native Session list,
outcome indicator, redacted user/assistant history, and a browser-submitted
second turn were verified in a disposable Firefox visual check with a local
mock provider. The second prompt appeared once and its reply appeared live,
without a reload. The projection retains only bounded user-RPC correlation,
turn/step coordinates, sanitized turn-end reasons, and an empty assistant
stream array needed by the pinned browser client; it does not export raw
reasoning chunks or failure details. A bounded default `modelSelection`
projection shows the one Host-selected model in the Session composer instead
of a perpetual loading label; alternate model selection remains unsupported.
The control stream publishes bounded prompt-outcome replacements after a
journaled acknowledgement and terminal observation, so an open Session header
can advance without a list refresh; native projection values and prompt text
are never forwarded. The check used
user-local Playwright shared libraries and did not modify the system
installation. The qualified overlay also excludes the two stock client-only
dynamic Cordis modules because this profile disables their Host counterpart;
the Firefox check produced no dynamic-runner inventory or inspect-sync calls
and no console errors. This profile is not a general DSH Web rollout.

- This integration does not promote or modify immutable ARE Product Candidate
  020. It is successor-candidate working-tree material.
- DSH reasoning remains private. The operator receives a correlation ID, byte
  count, and digest, never diagnostic text; clients receive bounded adapter
  status, latency, and output-byte telemetry.
- The adapter persists bounded thread/history records with mode `0600` and
  supports `thread/resume` after restart. It does not claim native DSH session
  reuse or steering. Recovery requires the corresponding gateway ownership
  record; orphaned history needs a separately verified migration path.
- Website adoption, tenant isolation, durable provider usage accounting,
  OS/container isolation, and live deployment remain later gates.
- The private Session append guard installs before Agent publication. The
  Host-owned profile admits only its bound text-prompt, model-dispatch, cancel,
  pending-queue-edit, pending-queue-removal, and scoped queued-prompt-steering
  mutation paths. Prompt ACK loss,
  cancel ACK loss, release,
  compaction, and a fresh-Host native resume have disposable live tests.
  Queue edits re-prepare the replacement text with ARE and preserve the exact
  native item identity. Edits, removals, and steering require a pre-append gateway
  intent and durable native event observation. Steering moves one pending item
  into the active native turn; all consumed prompts receive terminal observations. The
  authenticated Web path and fresh-Host resume are covered by a disposable live
  test. Direct `prompt(mode: "steer")` is also admitted only while a bound turn
  is active and the native next-step inbox is empty; a live test consumes it in
  the same turn after queued steering. Cancellation after steering is consumed anchors the native
  turn to its first admitted request; a live Web test verifies both interrupted
  terminal observations and durable release. Uncertain mutations fail closed;
  no blind replay is attempted.
- A lost prompt acknowledgement remains uncertain while the prompt is merely
  queued. If that exact guarded prompt is consumed and its native turn/end is
  durable, the terminal observation reconciles the request without redispatch;
  the live ACK-loss test then releases and resumes it under a fresh Host.
  Authenticated `session/list` and `session/follow` expose the latest 16 owned
  prompt outcomes through the read-only `arePromptOutcomes` projection: an
  opaque request-key digest, `uncertain`/`accepted`/`recovered` disposition,
  and optional terminal status. They do not expose prompt text or raw request
  IDs. A live fresh-Host resume test verifies that the authenticated Web read
  returns the same recovered outcome after handover. The qualified Host
  overlay loads a local browser plugin that renders the bounded outcome as a
  Session-header status; it does not patch DSH's prebuilt frontend in place.
- Headless-adapter steering, approvals/effects, arbitrary browser
  identity, and rollout to a user's normal DSH installation remain unsupported.
  The local Host profile does not control stock Codex desktop tasks. Same-process
  untrusted plugins are not isolated by the JavaScript append hook.

The read-only Companion can observe this restricted Host when it is launched
with `--observation-socket /absolute/private/dsh-home/are-observation.sock`
and a private, random `ARE_ADAPTER_OBSERVATION_TOKEN` of at least 32 bytes in
the Host environment. Set the Companion's `ARE_COMPANION_OBSERVATION_SOCKET`
to that same socket and give it the same token. The socket is mode 0600 and
is removed on clean shutdown. After an abrupt exit, the next Host may remove
only an owner-private stale socket after its journal writer lock is acquired;
an active listener is never replaced. Its projection
checks the ARE sidecar journal and reports Host liveness, but does not claim a
connected browser, an exact ready Session path, or desktop-task control. The
DSH-specific `dsh_web_activity` projection reports the number of active
Host-owned Agents plus retained native model-entry and terminal observations.
It also lists at most 16 active Agents by opaque backend-thread reference,
their latest retained model-entry or terminal event, their in-memory native
turn state at observation (`not-started`, `open-observed`, `closed-observed`, or
`unknown`), and the number omitted. An open native turn is not a current
model-running signal. The journal can remove older events, and the view
contains no prompt or reasoning content.
The disposable no-tool turn test holds its local mock provider response and
observes `open-observed` before native `turn/end`, then `closed-observed` after
completion; it does not assert a remote provider or arbitrary DSH Web profile.
These are bounded counts from this Host and journal, not browser-client identity,
thread reasoning content, or proof that a desktop task uses the Host. The
Companion's selected detail still reads one source, but its additional
read-only inventory can show this DSH Host beside a separately configured
Codex gateway observer. Configure a distinct per-source token as documented
in the Companion README; an inventory row does not claim shared session or
desktop-task control.
For an explicitly selected Windows development Companion reading a DSH Host
in WSL, use `--development-observation-tcp-port 0` instead of
`--observation-socket`. The Host binds only `127.0.0.1` and prints its
`tcp://127.0.0.1:<port>` `observation_endpoint` in the ready receipt; the same
private observation token is still required. Set the Companion's
`ARE_COMPANION_OBSERVATION_SOCKET` to that endpoint. This relies on WSL
localhost forwarding and is a development-only diagnostic, not a public
listener or authenticated browser/session ingress. The Unix socket remains
the default opt-in observation choice on Linux.

From WSL with native Windows `node.exe` and `wslpath` available, the opt-in
`ARE_TEST_WINDOWS_DSH_OBSERVATION=1 node --test --test-name-pattern='DSH Web Host command starts' test/web-host-cli.test.mjs`
check starts a disposable private Host, creates and cleanly releases a native
Session, resumes it under a fresh Host, and reads that Host's authenticated
loopback observation from Windows Node. It does not launch the Companion GUI,
install software, or establish a browser connection or desktop-task control.
The 2026-10-06 rerun against the resealed Host manifests passed this exact
Windows observation test (one test, zero failures); the Companion renderer
remains a separate check.
The same resealed profile also passed three focused authenticated Web tests:
fresh create with rejection of unowned mutations, one native no-tool turn with
an acknowledged prompt, and one native no-tool turn reconciled after prompt
ACK loss. These do not establish arbitrary Web feature parity, a browser
client connection, or installed Companion behavior.
Three preparation-race fixtures also passed after resealing: a settings-default
change, old-Agent substitution, and ARE preparation outage each invalidated
the pending prompt permit before native insertion. Five separate settings/graph
drift fixtures passed: settings-default, extra-tool, preset edit, loader reload,
and preset remount each revoked qualification before Web prompt insertion.
Two queue-steering fixtures also passed: three authenticated Web prompts were
consumed in one native turn and the Session resumed, and cancellation aborted
a turn after steering had been consumed. These are local mock-provider checks,
not arbitrary DSH Web-client or effect-tool parity.
The resealed profile also passed focused clean-handover and queue-removal
fixtures: a fresh Host resumed the old native Session after clean writer
release, and an authenticated Web edit/removal journey dispatched the edited
prompt without restoring the removed pending item on resume.
The qualified two-Agent graph fixture and Host-owner contract suite passed
32/32 after the worker/manifest change. The owner checks include first-claim
failure, unpublished binding, overlapping resume, changed native history,
uncertain writer quarantine, prompt/cancel intent failures, and public-only
history/control projections. This is local contract evidence, not a full
browser or installed-package qualification.

For an explicitly approved GUI smoke test of an already extracted Windows
Companion executable, add
`ARE_TEST_WINDOWS_DSH_UI_EXE=/mnt/c/path/to/are-companion.exe` and
`ARE_TEST_WINDOWS_DSH_UI_PROBE=/absolute/path/to/test-windows-ui.mjs` to the same
command. The test starts the extracted Companion against the disposable
resumed Host, checks the Adapters and Threads DSH read-only views, then closes
the Companion and Host. This does not install the package or prove that the
browser is connected. The executable must contain the current DSH UI source;
later source edits require a matching rebuild before this packaged check can
qualify them.

On Linux, an extracted `.deb` can run the analogous native WebKitGTK check by
setting `ARE_TEST_LINUX_DSH_UI_ROOT` to its `opt/are-companion` directory,
`ARE_TEST_LINUX_DSH_UI_PROBE` to an explicitly selected absolute
`inspect-linux-ui.mjs` file, and
providing an isolated X11 display plus equal, test-only
`WEBKIT_INSPECTOR_HTTP_SERVER` and `ARE_LINUX_UI_INSPECTOR_SERVER` loopback
addresses. The opt-in test opens only that extracted Companion, checks one
resumed Host-owned Agent, its observation time and current-Host-run turn
label, and closes the processes. It does not install the package, connect a
DSH browser client, or observe hidden reasoning.

The optional prepared-turn Windows join instead pairs
`ARE_TEST_WINDOWS_DSH_PREPARED_UI_EXE` with
`ARE_TEST_WINDOWS_DSH_PREPARED_UI_PROBE=/absolute/path/to/test-windows-ui.mjs`.
Each pair is validated before any test Host/GUI starts; missing, relative,
nonregular or symlink probes refuse. No optional GUI script is implicitly
imported into the DSH source closure. Record the explicitly selected probe and
executable identities with a separately approved joined GUI result. Changing
probe selection is not native/package qualification; ordinary source tests
must leave all six GUI selectors unset.

## Explicit Host parent-plan selection

The restricted Linux Host accepts optional `--plan-selection /absolute/selection.json`.
Omitting it does not discover a plan, infer requirements from the workspace, or
select the Companion's seven-panel plan. A retained plan cannot subsequently be
omitted on gateway restart. This is private Host startup configuration, never a
field of a browser prompt, resume request, or observer connection.

The selection is a closed `are.dsh-host-plan-selection/v1` JSON object with
exactly these fields:

```json
{
  "schema_version": "are.dsh-host-plan-selection/v1",
  "parent_plan_ref": "plans/parent.md",
  "parent_plan_digest": "<sha256 of the exact parent file bytes>",
  "active_slice_id": "adapters",
  "source_refs": [
    {"source_ref": "plans/parent.md", "source_digest": "<same sha256>"}
  ],
  "feature_obligations": [
    {"obligation_id": "adapters", "summary": "Show connected and running adapters", "status": "active"},
    {"obligation_id": "evolution", "summary": "Show the Evolution engine", "status": "open"}
  ],
  "unresolved_decisions": [
    {"decision_id": "resource-budget", "question": "What is the accepted memory budget?"}
  ]
}
```

The example is a shape illustration, **not** the full ARE plan or a runnable
selection: replace its placeholders and include every obligation of the selected
parent. Compute source digests from exact bytes, e.g. `sha256sum plans/parent.md`
from the selected workspace. A digest verifies byte identity, not the semantic
completeness of the human-authored obligation list. No Markdown parser pretends
to derive the plan. Use `node bin/are-dsh-web-host.mjs --home /absolute/private/home
--workspace /absolute/workspace --plan-selection /absolute/selection.json` on one
line. Existing observation options remain independent.

Source references are workspace-relative regular files with no traversal or
symlink resolution. Limits are 16 sources, 1 MiB per source, 4 MiB total source
bytes, and 16 KiB selection JSON. The shared plan-context validator bounds 64
obligations and 32 decisions, retains its 16-KiB record limit, requires an existing non-completed active slice, and
rejects duplicate IDs or unknown fields. Every obligation seeds requirement
continuity; declared statuses and questions remain context, not verified progress.

The opt-in `config/are-integration-plan-selection.candidate.json` is checked
against its exact declared repository sources by the full-parent selection
regression. Snapshot 89 explicitly updates the Whole UI plan's digest after its
reviewed bounded desktop-read recovery addition; the 30 obligations, active P3
slice, other source digests and seven open decisions are unchanged. Startup never
refreshes drifted digests automatically. Private preparation fixtures also remove
their own disposable workspace if setup fails. These changes restore current
source selection; they did not repair snapshot 89's over-budget three-entry
learning journey or qualify the installed product. Subsequent readable codec
and native-journey work is recorded separately below. See the
[completion ledger](../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#bf-full-parent-source-currentness-snapshot-89).

The additive opt-in `config/are-finishing-plan-selection.candidate.json` selects
the whole [finishing roadmap](../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md),
not only the older integration DAG. It preserves the exact original 30
integration/UI obligations and seven decisions, adds five explicit finishing
milestones and four product-owned decisions, and verifies all twelve declared
source files. These are 35 obligations and eleven open decisions, not 35
completed features. Final security, installed Linux/Windows acceptance and a
selected operational Evolution path remain required; optional website, tools,
existing-chat handover and discontinued TUI do not become release prerequisites.

This candidate changes neither the original integration candidate nor live
startup configuration. Select it only at the trusted Host boundary in a
separately qualified private workspace. Existing retained threads need an
explicit accounted v3 parent/requirements replacement; a v1 startup selection
does not silently migrate a previous parent. Source changes require reviewed
selection updates and requalification, never automatic digest refresh. Record
subsequent progress in the completion ledger rather than mutating the selected
parent during a qualification run. Dispatch still retains the existing
32,768-byte wire ceiling and lossless context reconstruction; an oversized
combination must not drop obligations or receive a higher implicit budget.
Snapshot-101 results and remaining scope are recorded in the completion ledger.

The Host and private ARE process verify the selection; preparation rechecks its
exact startup digest and source bytes. Reasoning State durably retains the
thread-bound plan before interpretation, independently of whether that prompt
is admitted. A successful native-preflight checkpoint then binds the retained
plan event/digest, selection digest, objective and requirements. Model context
keeps the full bounded plan projection, including inactive obligations and open
decisions, via `are.dsh-objective-binding/v2`; unselected bindings remain v1.
The public observer remains content-free and does not expose plan text.
Successful selected preparations now retain the validated plan-context digest
and content-free declared plan counts in checkpoint observation/summary v3.
Counts include completed/open/active/deferred obligations, open decisions and
the active slice ordinal/status; preparation validation independently derives
them from the exact verified model-context plan before admission. The native
bridge and Threads source label these as checkpointed declarations, not
independently verified product completion. No plan text, obligation ID, path or
private reasoning is exposed. Legacy v2 summaries show a selected-plan reference
without counts; v1 selection remains not reported. These are the latest retained
successful preparation's counts, not necessarily the current plan head. Latest
plan-head and interpreted-but-unadmitted counts are now separate closed projections.
The owning-runtime plan-head read requires an active binding and matching retained
checkpoint; it never creates a prompt or advances the plan. Missing, unreadable
or changed source files report `unverified-at-read`, leaving the retained counts
as checkpoint-time declarations rather than current source or completion proof.

When multiple selected preparations enter one native model call, planned
`are.dsh-web-model-context-batch/v2` shares the complete plan and selected source
items once. Requirement entries use readable one-element `[obligation_id]`
references to the full plan summaries; other requirements remain literal text.
Each request retains its own ordered replacement tree relative to a common
template and the digest of its exact original model-context string. The
composer independently reconstructs every original byte string before dispatch.
This is readable structural sharing, not compressed data requiring a tool,
truncation, one merged objective or a completion verdict. Unknown shapes,
missing sources, invalid references and changed digests refuse. The 32,768-byte
model-context limit and 16-request batch ceiling remain unchanged; a genuinely
oversized union still fails. Unselected batches remain v1 and single selected
preparations that fit remain v2. Oversized selected preparations use readable
single-context v3: full shared plan, requirement-ID references, shared source
values and an exact expanded-context digest. A batch containing such a row uses
v3 with backward-only shared-value references, ordered object/field-delta
projections, literal text fragments and escaped reserved syntax. Every original
wire string is reconstructed and digest-checked before dispatch; mixed v2/v3
rows retain their original schemas. Wire bounds remain 32 KiB; internal
integrity expansion is separately bounded at 64 KiB. Malformed/cyclic references
and genuinely oversized unions refuse. This is local reconstruction evidence,
not proof of model comprehension. See `src/web-model-context-batch.mjs` and the full-plan
owned preparation/native queue-steering tests. Actual local-provider tests
cover three distinct objectives and a new continuing turn after Host restart;
they do not qualify external-model semantic quality or a fresh OS package.

For a selected v3 batch still over budget after ordinary sharing and short
base36 references, the bounded readable fallback factors repeated literal
phrases. Negative integer `-N-1` denotes a backward dictionary reference;
`{n:v}` preserves a literal negative number. `=...` denotes text containing
`@N;` base36 references, with `@@` preserving a literal `@`. Reserved source
syntax remains escaped, including original `=` strings and `{n:...}` objects.
The wire carries literal phrases and reconstruction rules, not an opaque
compressed blob or a reduced requirement set. The search bounds its candidate
pool, shortlist, iterations and dictionary; decoded text and total expansion
remain bounded. Successful composition checks every original prepared string
and digest before dispatch. Already-fitting legacy representations stay unchanged.
The independent provider witness uses its own decoder and re-encoder rather
than importing production codec logic. Source positives and negatives alone
cannot close the composed native feedback/restart/retraction journey; its latest
receipt belongs in the
[completion ledger](../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).

### Open questions

- Checked advancement is available through the explicit v2 startup selection
  described below. Replacing obligation IDs or requirement summaries remains
  explicit v3 accounted migration work below; v2 advancement deliberately rejects it.
- The content-free interpretation projection below covers a retained checkpoint
  with no matching admission retained. Full plan-progress semantics and a fresh
  packaged Companion qualification remain open.
- Bounded semantic fallback and trusted feedback/Evolution attribution remain
  separate integration work. Source tests do not qualify fresh OS packages.

### Interpretation retained before admission

The private gateway now writes `dsh-objective-interpretation-observed` only
after the shared objective lifecycle has sealed and fsync-checkpointed a resolved
interpretation. The closed record binds the exact Host generation/thread and
contains digests and optional bounded declared plan counts, including the manual
checkpoint, interpreted state and selected-plan reference. It precedes subsequent source/preflight and
Host admission checks; unresolved interpretation and plan selection alone do not
produce it. Journal write failure stops preparation rather than fabricating a
successful observation. Journal replay/compaction checks the binding separately
from dispatch requests; this record creates no dispatch intent or native turn.

The observer matches the latest interpreted scope/state/resolution to a retained
admission preparation on the same thread. When no match is retained, it exposes
closed `are.dsh-objective-interpretation-summary/v2` for a selected plan with
counts, or legacy/reference-only v1, as `are_interpretation`,
separate from any older `are_preparation`. Threads source labels this as
`no admission retained for this interpretation at observation` and explicitly
not a rejection verdict or model execution. It may be observed while preparation
is in flight or after a refusal. A later matching admission removes this separate
summary. This is a Host-reported checkpoint reference, not independent replay
of the private objective ledger, completion, hidden reasoning or chat control.
Older producers that omit the field remain readable; omission is not proof
that no interpretation occurred. Selected counts are derived from the verified
plan at the interpretation checkpoint, not a new source read or independently
verified completion; source drift after that checkpoint cannot promote them to
current-source state. The native bridge and Threads retain that distinction.
The 16-row and 16-KiB response ceilings remain;
dual-evidence rows are omitted as whole rows with an explicit omitted count
when their list reaches the existing response budget.

### Accounted replacement of a retained plan

Private startup selection `are.dsh-host-plan-selection/v3` keeps the same base
fields as v1 and adds `plan_transition.kind: "replace"`. Each predecessor has
exactly `thread_ref`, `plan_context_digest`, `continuity_digest`, and `accounting`.
Each compact accounting row has exactly `objective_id`, `snapshot_digest`,
`retained_indices`, `removed_indices`, `added_obligation_ids`, and
`added_requirements`. Indices bind to the exact previous snapshot; added IDs bind
to the verified successor's summaries; manual additions remain literal. Every
retained objective and every old requirement must be accounted for. A browser
or observer cannot provide this operation. The selection file remains bounded
at 16 KiB, with up to 32 distinct thread predecessors and 17 accounting rows per
thread. Receipt/continuity budgets remain 32 KiB. Full-text legacy migration v1
remains readable; v3 startup requires compact accounting.

Before interpreting the next real request, the private lifecycle verifies the
actual thread frontier and jointly checkpoints the new plan and migration.
Only then are resulting requirements published. An exact retry after restart
does not repeat or rewind migration. Failure stops preparation and later writes;
an uncheckpointed crash tail refuses without truncation. Seven-panel and full
30-obligation private-worker tests preserve three objectives and a manual
requirement. A separate native full-30-obligation replacement test now proves
one active objective through lost ACK, fresh-Host resume, an exact successor
local-mock model request and matching observer checkpoint. Native v3 Research
queue/steer batching and fresh-Host continuation now have independent exact-byte
provider evidence with all 30 obligations. A separate native replacement variant
also verifies one migration across all three retained objectives, all 30 successor
requirements and fresh-Host continuation without redispatch. Plan-progress reads,
broader resource stress and the remaining parent scope remain open; the earlier
unreplaced Research-resume fixture has only 12 bytes of
headroom under the unchanged 32-KiB ceiling. See the
[implementation record](../../apps/desktop-companion/docs/DSH-OBJECTIVE-CONTINUITY-IMPLEMENTATION-ANALYSIS-2026-10-06.md#compact-accounting-and-private-dsh-replacement-2026-10-07)
for evidence and full-plan open questions.

### Checked advancement of a retained plan

Use the same private `--plan-selection` option with a closed
`are.dsh-host-plan-selection/v2` file. It has every v1 selection field plus:

```json
"plan_transition": {
  "kind": "advance",
  "predecessors": [
    {"thread_ref": "backend-thread:<64 lowercase hex digits>",
     "plan_context_digest": "<exact retained plan-context digest>"}
  ]
}
```

The placeholders are not runnable identities. Select exact private retained
thread heads; hashes are correlation, not authentication. Up to 32 unique
thread/predecessor rows fit within the unchanged 16-KiB selection limit. The
Host's existing authenticated journal binding must still match the request.
Neither a browser request nor an observer can choose or advance the plan.

Advancement requires an existing selected plan and its exact current predecessor.
The parent reference and ordered obligation IDs/summaries must stay unchanged;
no requirement is silently dropped, renamed or reseeded. Verified source bytes,
the active slice, declared obligation statuses and unresolved questions may
change. These declarations do not prove completion or decision resolution.
The successor is thread-bound, sealed and fsync-checkpointed before prompt
interpretation, using the existing shared plan-context predecessor chain.
An already applied transition can reopen idempotently only with the same
template and recorded predecessor. Stale/foreign/missing predecessors refuse
before interpretation; an advancing profile cannot initialize a new thread.
Keep the same descriptor for recovery, or explicitly select an equivalent v1
template when initializing new threads. Prepare selection changes after draining
the old Host, never by editing its already digest-bound startup file in place.
Mixed-plan model batches remain refused rather than merging plan revisions.

The private seven-panel and full 30-obligation tests preserve an added requirement
through advancement/reopen and reject stale replay. A native lost-ACK/released
Session test resumes in a fresh Host, advances the active slice, preserves all
seven requirements and reaches the local provider exactly once for the new
continuation. No current chat or live Host profile was advanced by these tests.

## Offline objective recovery diagnosis

The development-only, read-only diagnostic can inspect the objective journal
even when the normal Host refuses to start:

```sh
node implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter/bin/are-dsh-recovery-status.mjs --home /absolute/private/dsh-home
```

Run from the repository root against one explicitly selected, same-user private
Linux DSH home. It selects only `are-web-gateway.jsonl.objectives.jsonl`; it does
not start DSH, open the gateway writer, acquire/remove locks, or invoke a model.
It emits one `are.dsh-objective-recovery-inspection/v1` JSON assessment containing
counts, content-free reason codes, a file digest and any structurally verified
checkpoint digest. Prompts, requirements, lessons, identities, paths and raw
records are not projected. The bounded snapshot reader rejects symlinks,
hardlinks, non-private/non-regular sources and concurrent source changes; its
development inspection ceilings are 8 MiB and 4,096 records. These are not
installed-product resource qualification or changes to runtime budgets.

| Status | Meaning / next step |
| --- | --- |
| `not-present` | No objective journal was found; this does not establish a new or resumable native session |
| `empty` | The selected file is empty; native ownership and session history remain unassessed |
| `checkpoint-readable` | The whole canonical record stream and checkpoint verify; native ownership/resume admission still need their independent checks |
| `checkpoint-gap` | The record stream verifies but ends after its last checkpoint; keep every byte and investigate the unfinished transaction, rather than truncating or resending it |
| `invalid` | Canonical/semantic verification rejected the stream; preserve it and inspect its bounded reason codes, not an older checkpoint presented as current |
| `source-changing` | The source changed during inspection; retry after the writer is quiescent, without removing its lock |
| `source-unavailable` / `unsupported` | The selected input could not be safely inspected or this OS is unqualified; no source health is inferred |

Every result keeps `can_resume: false`, `native_ownership: "not-assessed"` and
`authority_effect: "none"`. A writer marker is only present-unverified or absent;
it is not proof of writer liveness or permission to break a lock. Exit 0 means
`empty` or `checkpoint-readable`, not product health or permission to resume;
other statuses exit 2. The default Host still refuses an uncheckpointed tail.
This command is not yet registered as an installed package executable, exposed
to the Companion, or part of the pinned serving graph.

### Candidate feedback-source checkpoint completion

The internal [recovery module](src/web-feedback-checkpoint-recovery.mjs) now
implements one source-construction case, not general recovery or a public
resume command: a previously checkpointed objective journal followed by exactly
one `dsh-learning-feedback-source` event and its single-event epoch. It can
append the missing manual checkpoint only when all of the following agree:

- The caller's expected SHA-256 identifies the exact unfinished file prefix.
- Trusted owner-supplied historical binding and native-event readers reproduce
  the entire retained source content, not just an event label or permission flag.
- The owning gateway store records both admission and durable commit for that
  same native feedback event, thread, binding and generation.
- The caller retains an active, same-process core writer-lock handle whose
  inspected identity matches the actual private lock record. This module never
  acquires, releases, replaces, reclaims or breaks a lock.

The existing reasoning-state verifier validates the whole original stream and
the proposed checkpoint. The bounded reader is reused internally; raw records
and paths never become the recovery result. A write preserves every original
byte, appends one canonical checkpoint and fsyncs the existing file. Exact
retries verify the same source prefix/evidence and fsync without appending a
second checkpoint. Changes during awaited proof reads or lost ownership refuse
before the write. Partial writes or a failed flush report `outcome-unknown`:
there is no truncation, rollback, or success claim for unverified retention.

This retains a source fact; it does not complete its downstream feedback
projection, approve a lesson, dispatch a model, or admit an Agent/session resume.
Normal learning ingestion still owns projection/retirement after the ledger can
reopen. Retirement, projected-feedback, multiple-event, torn and unrelated tails
remain refused, with normal startup's existing refusal unchanged.

Seven source tests use the pinned DSH `Session` event shape, a real fsynced ARE
file and actual core writer lock. Historical binding/native-history/gateway
ports are injected disposable fixtures: their authenticated installed/native
durability and Host integration are **not** qualified by these tests. This is
not exposed by the diagnostic CLI, Host startup, MCP or Companion, nor selected
by the current serving graphs. The module is an internal trusted-owner boundary,
not authentication against hostile code already in the same process/user.

### Durable owner-reader composition (candidate)

The [owner composition](src/web-feedback-recovery-owner.mjs) replaces those
injected identity/native-event fixtures with reads from the already-selected
owning gateway store and pinned DSH JSONL persistence service. It is still an
internal source candidate, not a registered CLI or automatic Host recovery path.
The caller must already own its services and the core objective writer lock.

The gateway's normal file-store replay validates the durable observation and
binding chains. The reader replays the complete conversation binding history,
then reuses the existing owned identity join at its retained activation frontier.
Later expiry, draining or release cannot grant current ownership, but need not
erase a previously committed feedback source. Quarantined/faulted/incomplete-audit
state refuses; source retention never changes a binding's current state.

Native evidence is read by session ID from actual persistence, not an Agent's
in-memory `snapshotEvents`. A materialized disk revision, matching workspace and
read-only preset, unseeded/nondelegated header, contiguous validated history and
unchanged before/after revision are required. Newly created memory-only sessions
are refused. The reader opens only `read` handles and always closes them; it
never calls native create, append, flush, migration publication or write-open.

The generic DSH read handle can hide physical recovery residue while returning
a valid prefix. This candidate additionally uses the **pinned backend-internal
`requireStoredLog` seam**, requiring current-generation, clean physical-tail
metadata at the same revision and the same logical events. Damaged/recoverable
tails and prepared migrations are not promoted. This deliberate internal API
dependency needs an exact selected source/version in any future recovery profile;
it is not a claim of a portable generic persistence API.

Nine tests use real native JSONL files, including the default `zstd` mode and
`none`, a freshly constructed native reader, a fsynced gateway file reopened by
its owning verifier, and an ordinary objective-ledger reopen. They verify source
completion/retry without native/gateway writes, missing/mismatched feedback,
memory-only/foreign headers, draining/released versus current authority,
quarantine, a real append during reading, and damaged physical-tail refusal in
both formats. A regression initially showed that a clean logical prefix was
insufficient; the additional backend tail check closes that source-level gap.

Development eligibility limits are 8 MiB of native **physical** storage, 4,096
returned events and a four-second cancellation signal for native reads. These
do not establish a hard whole-product RAM/decompression bound: the owning
backend decodes internally, and compressed expansion, concurrent growth and
installed OS lifecycle still need their own resource qualification. No Agent
resume, native kernel-lock ownership, joined fresh-Host journey or authenticated
installed operator workflow is established by these file/service tests.

### Explicit source/reopen/projection workflow (candidate)

The internal [workflow](src/web-feedback-recovery-workflow.mjs) composes the
existing exact source repair, ordinary ledger reopen and owning learning
projection. It is Linux private-source construction, not a public operator CLI,
automatic Host recovery, native resume or an enabled serving profile.

`createDshFeedbackRecoveryWorkflow` receives the already-open gateway store and
pinned native persistence service, the exact workspace/preset and an explicitly
selected enabled ARE learning configuration. `reconcileAndProject` requires the
closed source-repair request above plus `native_event_seq` and
`expected_native_event_digest`. The caller already holds the actual core writer
lock. The workflow acquires/releases no caller service or lock; it closes only
the objective ledger that it reopens itself.

1. Verify the whole private objective stream and select the exact original
   feedback-source prefix, event metadata and single-event epoch. The prefix
   digest stays bound even when later reviewed/projected records exist.
2. Check the complete native source content, historical binding and matching
   gateway admission/commit, including on completed-projection retries. Recheck
   the binding after awaited native reads; later quarantine refuses rather than
   hiding behind an earlier activation frontier. Recheck source and lock before
   any write.
3. Complete only the supported missing source checkpoint, then use the ordinary
   core ledger reopen. Unrelated, retirement, projected-feedback and torn tails
   are not adopted by a generic recovery bypass.
4. Re-fsync the identical retained last checkpoint. If the exact projection is
   absent, use normal learning ingestion and verify its retained projection
   metadata/epoch/checkpoint. If already retained, do not ingest it again:
   subsequent dismissal, supersession and retraction remain intact.
5. Return only closed digest/count/status fields. Every result keeps
   `native_resume_admitted: false`, `model_requests_dispatched: 0` and
   `authority_effect: none`. Uncertain writes/flushes withdraw counts; an exact
   complete-checkpoint retry may re-fsync, while a partial append remains held
   without truncation or redispatch.

Fifteen workflow tests include independent setup, repair, retry and ordinary
gateway-reader processes with actual `zstd` and `none` files; original native
and gateway bytes are preserved. A separate live process holds a real native
kernel writer lease throughout repair, and another process is still refused
write ownership until that actual holder releases it. This proves **no native
ownership takeover**, not readiness to resume an Agent. Later review/retirement,
missing commit, changed ownership, counterfeit projection metadata and
projection flush/partial-write failures are covered. The shared disposable
fixture is also reused by the existing nine owner-reader tests.

These proofs preserve a 30-requirement byte fixture and unclassified feedback;
they are not the full parent-plan lifecycle, actual answered-episode learning,
fresh Host/Agent acceptance or authenticated installed operation. The pinned
backend-internal dependency and diagnostic eligibility limits described above
remain explicit. Default Host startup and all current serving graphs are
unchanged; CLI, MCP and Companion do not expose this repair workflow.

#### Private native feedback-gap join: snapshot 96

The additional [native recovery test](test/web-host-feedback-recovery.test.mjs)
passes against the actual pinned Host/Agent, authenticated Web API and native
feedback/persistence services, using a disposable loopback model. It preserves
the complete original objective journal as a reference and simulates only the
exact feedback-source/single-epoch prefix before its checkpoint. Ordinary startup
refuses that gap. Independent repair and retry preserve native/gateway bytes,
retain one pending note, dispatch nothing and grant no resume permission.

The existing released-session ownership path then admits a fresh Host with
generation increment and no old-prompt replay. Explicit review and new turns
prove all30 parent obligations, scoped instruction reuse, retraction and actual
next-turn non-reuse while retaining the disabled historical lesson. Stopping
without the owning release handshake still refuses a subsequent Host with
`dsh-web.prior-writer-unreconciled`. The test uses the production journal basename
through a closed private-fixture choice; the fixture's ordinary basename remains
unchanged. No installed profile or default repair behavior is enabled.

This is **not** a genuine hard-crash/uncertain-consumed-request recovery proof.
The private profile has no general semantic interpreter: broader continuation
wordings remain no-dispatch refusals; separately identified explicit `continue`
requests exercise the supported path. Installed recovery, semantic interpretation,
other tail kinds and current Linux/Windows lifecycle qualification remain open.
Exact successful and failed receipts are in the
[finishing ledger](../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#fr-actual-native-host-feedback-gap-recovery-snapshot-96).

#### Private consumed-request crash recovery: snapshot 97

The internal [consumed-request recovery owner](src/web-consumed-request-recovery.mjs)
adds a separate disconnected-writer proof to the existing binding drain/release
protocol. It does not impersonate retained live-Host identity, activate a writer,
repair objective tails or call a model. Ordinary Host startup remains unchanged.
The owner requires the actual core writer lock, verified fsynced gateway, ordinary
objective-ledger reopen, exact full native history and the pinned JSONL backend's
`acquireWriteLease` kernel primitive. It never write-opens, migrates or edits a
native log. The physical reader refuses prepared generations, torn/recovered
tails, memory-only headers, foreign workspace/preset and changing revisions.

The first closed recovery profile is normal single-prompt completed turns with
exact retained admission, preparation, model-entry, terminal and outcome joins.
Native inbox reconstruction must end empty. Interrupted consumed work remains
paused/outcome-unknown with no journal rewrite or replay. Fully reconciled
completed work can retain a release cursor and release the disconnected binding;
a new Host must still use the existing normal resume/handover checks. The private
[native crash tests](test/web-host-consumed-crash-recovery.test.mjs) pass **2/2**
against actual SIGKILL, not a shortened copy of a journal. Qualification is tracked in the
[finishing ledger](../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#fr-real-consumed-request-crash-recovery-snapshot-97).

This owner is internal, Linux-only, opt-in through disposable test composition,
and not registered in the serving graph or exposed as an installed recovery CLI.
Snapshot 97 did not qualify edited/steered/cancelled or multi-generation crash histories,
missing terminal/outcome transactions, arbitrary source tails, enabled learning
across a hard crash, Windows recovery, or a public recovery/activation profile.

#### Missing terminal/outcome crash windows: snapshot 98

The same internal recovery owner now reconstructs a missing terminal receipt
only from exact verified, durably completed native history, then settles the
unknown outcome against that retained receipt. It validates the complete request
and inbox set before any repair; a pending consumed request prevents repairs and
release. It still holds the actual native kernel lease and core writer lock,
checks source currency between appends, and never edits native/objective logs or
dispatches a model request. An independently reopened retry reuses a receipt
already retained by an interrupted repair rather than duplicating it.

Retained learning histories explicitly refuse with
`dsh-consumed-recovery.learning-profile-unqualified`; transport recovery cannot
silently skip their unresolved learning state. Installed Host behavior is
unchanged. Optional trusted terminal-retention hooks are selected only by the
disposable fixture, never by browser input or a production startup flag.

The [pure planner tests](test/web-consumed-request-recovery.test.mjs) pass 28/28.
The actual native crash suite passes 5/5: incomplete work remains paused; completed
work with existing receipts releases; completed work missing its terminal receipt
survives an interrupted repair and releases on retry; a retained terminal with a
missing outcome settles; learning-enabled history stays held. Positive cases
prove normal generation-advanced resume and new explicit full30 work without
replay. These are private Linux loopback/mock-provider tests, not installed,
external-provider, Windows or whole-product qualification. Broader mutation,
learning recovery and mixed-generation profiles remain open. Exact receipts and
source identities are in the
[snapshot-98 ledger](../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#fr-missing-terminaloutcome-crash-windows-snapshot-98).

#### Retained queued edit/removal recovery: snapshot 99

The internal recovery planner now reconstructs actual next-turn queue chronology
and joins edits/removals to their retained native mutation receipt and gateway
intent. Preparation observations do not contain a content digest: exact original
and edited dispatch identities are reconstructed from native text and the
retained route/context/model fingerprints. Latest edited preparation must own
model entry. Removed unconsumed work is not treated as an answered turn.

The shared gateway binds a recovered queue outcome to its exact retained receipt,
including through durable compaction/reopen. Any unfinished work prevents **all**
recovery writes and release, even when a completed mutation could otherwise be
settled. No model request, native migration, objective rewrite, ordinary startup
activation or new installed recovery command is added.

The final source tests pass 124/124 across the planner, durable gateway and
disconnected binding contract. Final native SIGKILL qualification passes 9/9
(645.023 seconds); the earlier native discovery failures and corrections remain
retained. Host/feedback/graph regressions add 88/88 and 8/8, for 229 targeted
passing tests across separate suites, not whole-product acceptance.
The private lost-queue-outcome hook runs after actual native durability
and retained mutation receipt, before outcome retention; this is not a claim
about a dropped network packet. The final suite includes completed and incomplete
edits/removals, independent retry and new explicit full30 work. Exact results,
source pins and remaining boundaries are owned by the
[snapshot-99 ledger](../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#fr-retained-queued-editremoval-crash-recovery-snapshot-99).

At snapshot 99, missing mutation receipts, steering/cancellation, mixed generations, enabled
learning reconciliation and installed Linux/Windows recovery remain unqualified.
The profile stays private, single local Host, read-only tools and loopback/mock
provider; the whole product and all five milestones remain open.

#### Missing queued mutation receipts: snapshot 100

The internal planner can now reconstruct a missing queue edit/removal receipt
only from one unused exact native-event/intent join. It preserves original
accepted-prompt identity, edited preparation fingerprints and chronological
queue state, and reconstructs the existing removal-intent binding too. Two
indistinguishable intents remain ambiguous; random request-key ordering is not
evidence. A complete outcome without its required retained receipt is refused.

Missing receipts are planned before mutation outcomes, but the recovery owner
still returns before every repair write if any work is pending. Native/core
writer exclusion and exact source selectors remain mandatory. Model-entry
admission still requires the exact edit receipt; source-planner inference is not
permission to dispatch an in-flight edited prompt or resume a native session.
The private test-only callback stops after native queue durability and before
gateway receipt retention; ordinary startup and browser input cannot select it.

Fast planner/shared-gateway/binding checks pass 144/144, Host/feedback and fresh
owned-Host checks pass 87/87 plus 1/1, and the graph suite passes 8/8. The final
actual Host SIGKILL suite passes 13/13 (1,227.907 seconds): completed missing-
receipt removal repairs directly and after an injected durable-repair fault;
unfinished missing-receipt edits/removals retain zero-write holds. Independent
retry and normal new full30 work pass. These are **253 targeted tests**, not
installed or whole-product qualification. A completed missing-receipt edited
model journey is not claimed. The [snapshot-100 construction record](../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#fr-missing-queue-mutation-receipts-snapshot-100)
owns final results, identities and remaining limits. No installed repair command,
live activation, native-history rewrite, model replay or learning enablement is added.

### Open Questions

Which exact native-history/transaction evidence can reconcile each valid tail
without discarding retained work, inventing a checkpoint, adopting uncertain
ownership or blindly redispatching a consumed request? The exact feedback-source
case above now has durable owner-reader and independent-process
source/reopen/projection evidence and a bounded actual native released-Host join,
but still needs a selected, authenticated installed recovery profile. Snapshot 97
adds actual consumed/crash qualification for a separate closed ordinary-prompt
profile; missing transactions and other mutation profiles remain held.
Which owner-operated surface should expose it without implying native resume,
and how will it pin the backend-internal reader dependency? Other tail repairs,
joined crash recovery, Windows qualification and installed integration remain
in the [finishing roadmap](../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md).

### Current packaged Host lifecycle verification

The production CLI startup/restart and gateway-loss tests now construct their own
disposable offline source/dependency bundle, including the allowlisted finishing
supplement, and launch its real Web CLI through `--runtime-bundle`. They no longer
use the frozen ancestor as if it described current edited qualification sources.
The explicit construction review is
`config/dsh-host-owned-successor-review-2026-10-10-lifecycle.candidate.json`;
earlier reviews and the omitted-review ancestor default remain unchanged.

Run `node --test test/web-host-cli.test.mjs test/web-host-cli-gateway-loss.test.mjs`
from this package on the pinned native Linux tuple. The tests exercise clean
native Session release/resume, fresh private/TCP observation epochs, the complete
35-obligation/11-decision/12-source startup selection, explicit Observe and
candidate-only Evolution startup, and gateway-loss refusal without a fabricated
clean release or adoption of an unreleased Session. The fixture sends no model
prompt, performs no npm install/download and changes no live profile. It reaps
owned child processes before removing only its generated temporary resources.
Optional GUI probe settings still require their explicit existing selection.

These are real native construction journeys, not installed/Windows/GUI or general
semantic-interpretation proof. Merely starting with a full plan does not prove
that a submitted work episode retained that plan. See
[packaged lifecycle evidence and Open Questions](evidence/PACKAGED-HOST-LIFECYCLE-2026-10-10.md).
