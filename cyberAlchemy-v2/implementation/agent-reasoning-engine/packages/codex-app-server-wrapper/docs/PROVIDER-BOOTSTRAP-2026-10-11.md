# Explicit provider source bootstrap — source unit 254

2026-10-11. Implemented source capability and offline evidence only. No real
interpreter selected, provider/model API invoked, native harness launched or
desktop session activated.

The [whole roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md)
and [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md)
retain B-D-C-P-F-E-U-R-O-S-Q-A, all 35 obligations, 11 decisions, 12 frozen plan
references, seven UI surfaces and five OPEN milestones. Owned controlled Codex
first; stock Desktop separately qualified; Observe inactive; Evolution validates
supplied evidence first; TUI retired; security Q last; activation A separate.

## Scope and context pack

Actual human reply call_20a89665194b4aafabf7bd8a2a859c2a supplies the existing
six-owner source/offline scope. Nine files: new loader and tests, existing owner
assertion/lifetime core, immutable successor parent/review and graph test, this
report and ledger. No real provider/model API, native Codex/DSH, GUI/browser,
native build, installer/install, activation, release/default promotion,
commit/push/publication, WSL restart or consumed218 native approval reuse.

Task Session and Context Builder use a standard selector pack of at most 14
sources: whole roadmap/ledger; previous lifetime report; shared lifetime;
endpoint owner/selection and journal; both launchers' verification/start/cleanup
selectors; DSH lifetime adapter; bootstrap/test; successor review/graph test.
Direct local execution, no delegation, sibling runtime or global telemetry.
Decision: supply one explicit trusted source factory through the existing shared
lifetime, not a second gateway, ambient interpreter or enabled default.

## Source contract

[The loader](../src/gateway-provider-bootstrap.mjs) prepares but does not evaluate
source. [The existing lifetime](../src/managed-provider-lifetime.mjs) accepts
exactly one optional source-owned option:

```js
{provider_bootstrap: {selection_path: absolutePrivateManifestPath,
                     selection_sha256: exactManifestSha256}}
```

It is mutually exclusive with `provider_service`; absent/null ownership keeps
the existing disabled/external-unprobed behavior. This is a programmatic source
API, not a CLI flag, installed bootstrap profile or active interpreter. The
actual Codex launcher still requires its verified portable runtime bundle; the
[DSH adapter](../../dsh-gateway-backend-adapter/src/web-provider-lifetime.mjs)
still binds its own Host-issued consumer and declared graph. Actual launcher
source verification must complete before explicit lifetime start.

The manifest has exactly these fields:

```text
schema_version = are.gateway-provider-bootstrap-selection/v1
backend_agent = exact selected codex or dsh
bindings = exact endpoint-selection bindings, including consumer/lane/kinds
entry_file = safe single .mjs filename in the manifest's private directory
entry_sha256 = SHA-256 of exact entry bytes
configuration = bounded JSON object (32,768-byte encoded frame maximum)
review_ref, open_questions_ref = nonempty bounded references
qualification = unqualified
authority_effect = none
```

References describe provenance, not proof someone approved interpreter quality.
The real issued endpoint selection and valid token are checked before reading
or evaluating code; JSON cloning cannot manufacture that owner. Manifest/source
are bounded regular private owner files (64 KiB/1 MiB), no hardlinks or symlinks,
with descriptor/parent identity and bounded growth checks. UTF-8 and pins must
match. Windows mode bypass is not Windows ACL qualification.

On explicit start only, captured entry bytes are evaluated as a fresh data-URL
module namespace. The module must export:

```js
export async function createAreGatewayProviders(configuration, context) {
  // context: {backend_agent, bindings, signal}; exact bindings are immutable.
  // Return the existing Map<consumer_id, {lane, providers}> callback ABI.
}
```

Configuration and bindings are immutable. The factory receives no token
argument. Existing [endpoint service validation](../src/gateway-provider-endpoint.mjs)
captures exact supported functions, lanes and consumers before listening. No
provider callback is invoked merely to register or inspect the service. Module
top-level/factory initialization is trusted code execution and may have effects.

The computed durable binding digest covers manifest/module SHA, configuration
digest, exact backend, endpoint selection SHA/material digest and all bindings.
It is not an arbitrary caller label. The existing journal keeps that identity;
changed configuration/source cannot silently reuse completed results. No schema
rewrite, history eviction, stale-writer takeover or automatic unknown retry.

One initialization attempt is retained per owner. Pins are rechecked before and
after import/factory; source change during initialization refuses readiness but
does not undo code already executed. Closing aborts the cooperative signal and
prevents resurrection; it awaits initialization settlement. The private captured
state parent is checked again after asynchronous initialization, before journal
creation. Content-free diagnostics distinguish prepared/initializing/initialized/
failed bootstrap from service readiness, with source/config identity hashes and
explicit unqualified/unproved fields, not raw paths/configuration/errors/tokens.

## Important limits

This is not a sandbox. Trusted modules can access process globals/environment,
including ambient secrets, or import absolute/dynamic dependencies. Fresh
namespace prevents module-local reuse only; process globals and dependencies are
not isolated. Relative imports from a data URL are unsupported. The static
candidate graph verifies the loader itself, not a future selected interpreter's
dynamic dependency closure. No full dependency/semantic quality claim is made.

Trusted initialization currently precedes durable journal readiness. A held
writer, changed durable identity or unresolved history may reject startup after
initialization ran, but before callback admission. Tests distinguish those
events explicitly. Bootstrap implementations must not begin external work at
import/factory time; enforcement/isolation is not proved by that instruction.

An uncooperative factory/top-level await cannot be cancelled by AbortSignal and
may delay close indefinitely. A fresh data URL remains in Node's module cache;
this is not unloadable process isolation or measured long-lived resource
qualification. Native initialization/recovery/platform/security acceptance
remains on the whole roadmap, not hidden by a passing source test.

## Verification

[Bootstrap tests](../test/gateway-provider-bootstrap.test.mjs): 33 pass, zero
fail/skip, 2986.43067 ms. Exact Codex four-handler and DSH Host objective-handler
factory mechanics; inactive construction, durable restart, private reads,
malformed selections/module/factory, drift, configuration identity, held writer,
cooperative close, parent replacement. Actual managed Codex entry uses a real
compiled portable bundle and refuses broken bootstrap before children/model
guard. Actual DSH entry refuses wrong pin and consumes the private token before
native imports. The DSH fixture uses an exact declared ancestor graph, not proof
that this graph is current or a native Host runs successfully.

Existing service/transport/durability/lifetime/DSH binding/process tests: 101
pass, zero fail/skip, 45357.289835 ms; serial files, unchanged deadlines. Whole
composition/interactions/managed/factory/handoff: 43 pass, zero fail/skip,
17733.094867 ms. Retains original35 plus added1, all11 decisions/12 references,
correction/side-question/resume and five Observe/Evolution candidate records.
Charged contexts31496/32341/24810/31668<=32768; separate native RPC116257.
No applied lessons, new research or model turn. Selected offline CLI: eight
pass, zero fail/skip, 9395.364588 ms; native test bodies excluded by name.

[Exact graph tests](../../dsh-gateway-backend-adapter/test/dsh-graph-successor.test.mjs):
27 pass/29 cases/two explicit native skips/zero fail, 71598.03024 ms. New frozen
parent253 SHA01f897a6dba6fc8979db4ed3b3f6341b3bd699ca64f9bfccd75796aea0d7c975,
material74e5e89e6ad63bf56637882dc9f098be9b27814b4c4b6a13169c327816925f63.
Two replacements/one addition, unchanged 16-delta ceiling; review
6763aecc40edce86d1aee4bc848e6601d635d72d9744ac58141ff66d91d1c289;
successor material033ad840bfa2cddb30fbc27940d9030eed7f3858ed7a01ff994982f2ece94631.
425 source pins/251 static modules/766 local imports/3761187 source bytes;
523 installed packages/25509 files/224470900 bytes/14 native-file hashes
verified read-only. No downloads/output writes; unqualified, callback origin
unproved, serving lock not established. Frozen defaults and020 untouched.

Final212 distinct passes/214 cases/two native skips; overlapping early31/20
fixture runs excluded. This proves named source behavior, not installed product
acceptance or active control of this chat. Final audit: nine scoped files, five
JS syntax/two JSON checks, eight resolved links, manual whitespace clean and 38
protected earlier hashes unchanged. Inspector PASS/40 source identities/35
obligations/11 decisions/five OPEN/product_qualified:false.

Route receipt f48bc571af2f99676ac4c8ecb0100c9285f3cde225dd043b33a1b51c596ee318;
context b9f70b3290fd7d87b0d2266b6af0979cd815e233b32df7275971189a4740c165;
effect728a6c3743af3d2b7116e91cb906bfb1bf416d71adc5e99ca4284ae1a457ab15.
CLI assessments grant no effects; existing actual human approval supplies
source/offline authority. Finite completion continuation oktrue/exit3 gate,
result 2439849ebc3e8a48c4652b58c48e20c6d0a77efd6ba741b1b00c75b04e62df5d;
handoff 8564a66d31f396587d3d41f7309a7158a91239f3911cee4fe5b9c2b4e093940f.
Returned six-owner scope equals the predecessor; whole goal active, not
complete/blocked/paused. This records a source step, not a product finish.

## Remaining DAG and Open Questions

This ready source node does not replace any parent plan. Next: independently
review real interpreter provisioning/dependency closure and join the bootstrap,
consumer and UI diagnostics; implement explicit stale-writer/unknown-outcome
reconciliation without redispatching uncertain work. These feed the remaining
native writer/history/tools/recovery qualification and all seven UI surfaces,
then Linux/Windows artifact/resource/operations acceptance, Q security last,
and separately authorized A activation. The complete whole goal remains active.

- Which explicit interpreter/dependencies/configuration can be independently
  reviewed and qualified without starting external work during initialization?
- How should journal ownership be acquired before arbitrary trusted
  initialization without creating competing journal writers or false holds?
- What process/resource isolation and cleanup evidence handles hostile/hung
  initialization and repeated owner restarts on Linux and Windows?
- Which runtime/UI join proves provider readiness versus interpreter quality,
  admitted invocation, reasoning state and Evolution progression?
- Which retained witnesses permit explicit stale-lock/unknown reconciliation,
  and which must remain held pending independent evidence?

The whole roadmap and ledger own these unresolved product/acceptance decisions.
