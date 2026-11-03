# Explicit gateway provider IPC — source candidate235

## Outcome and boundary

The managed launcher can now carry an explicit byte-pinned, data-only provider
selection into the gateway child. The CLI installs those callbacks through the
existing consumer/lane factory. No callbacks are selected by default. This is
transport/source work, not a selected interpreter, running daemon, semantic
qualification, release or activation. Approval175 covers five source targets
and offline Node fixtures only. Context-basis-runtime expansion178 is pending.

Whole product scope remains B-D-C-P-F-E-U-R-O-S-Q-A,35 obligations,11 decisions,
12 frozen references,seven UI surfaces,five OPEN milestones. Owned Codex first;
stock Desktop separately qualified; Observe inactive; supplied-evidence-first
Evolution; TUI retired; securityQlast; delivery/activationAseparate.

## Implementation and dependency sequence

1. Private selection loader validates exact SHA256, closed shape, explicit
   backend, declared consumer/lane, four known callback keys, local path and
   explicit byte/deadline/concurrency bounds. It issues a private verification
   identity; cloning a loaded object does not retain it. No module/code loading.
2. Gateway client authenticates the peer before transmitting the callback input.
   It performs a bounded, correlated, single-request connection and does not
   automatically retry. Owner runtimes still validate the returned input/result.
3. Optional requirement seed remains synchronous in the gateway. Only the
   explicitly selected `selected-plan-obligations` rule materializes every
   obligation summary from the existing verified, re-read plan provider. Missing
   plan, source drift or wrong consumer refuses; there is no remote seed/model.
4. Actual CLI accepts paired `--provider-endpoint-selection` and
   `--provider-endpoint-selection-sha256`; it validates selection/token before
   backend version/catalog inspection and installs the captured bindings. The
   managed launcher only allows this with an explicitly verified runtime bundle,
   passes exact path/pin, and checks selection-only startup metadata before
   client/Companion startup. It neither starts nor discovers the endpoint.
5. Offline tests exercise Node process IPC, copied distribution ownership,
   admission/refusal paths and full35 retention. A separate DSH review advances
   exact source pins only; defaults/frozen parent reviews remain unchanged.

Actual caller research found that the gateway intent lifecycle supplied known
absent options as JavaScript undefined. The new actual-owner IPC fixture first
failed `intent.provider-failed`. The gateway caller now explicitly omits only
its absent objective_hint/context_envelope_digest/reasoning_epoch_digest/
route_candidate/source_refs fields, keeping supplied values and required fields.
Actual intent compilation plus correction detection then passes through a Node
fixture peer. Transport still rejects arbitrary undefined/user data. The
request-intent-runtime owner was inspected, not modified. This compatibility
change also applies to this gateway caller's in-process callbacks: missing
options no longer appear as own undefined properties. It is not provider-quality
or full-feature journey evidence.

## Data contract

Selection schema is `are.gateway-provider-endpoint-selection/v1`, exact keys:
`schema_version`, `backend_agent` (`codex`/`dsh`), `socket_path`, `bindings`,
`limits`. Each binding has `consumer_id`, `lane`, `providers`, `requirement_seed`.
Providers: `intent_provider`, `correction_provider`, `semantic_input_provider`,
`objective_provider`. Requirement seed: `none` or `selected-plan-obligations`.
No arbitrary source path, model choice, loader, browser config or secret field.

Selection is at most65,536 bytes/128 unique bindings/256 identity code units.
Limits are explicit: timeout1..30,000ms, frame1,024..1,048,576 bytes includingLF,
in-flight1..16. JSON traversal separately caps64 depth/32,768 nodes; non-JSON,
cycles, accessors, sparse arrays, undefined fields and nonfinite numbers refuse.
Raw aggregate key/string byte budget is checked before canonicalization/hashing.
The existing canonical owner uses ordinary object assignment: `__proto__` keys
are explicitly refused here, not silently dropped or "fixed" in another owner.
No values are truncated to fit. These are transport bounds, not a change to the
32,768 model-context cap or lossless context-basis owner contract.

POSIX selections must be regular, private, current-UID-owned files in private,
owned, canonical parents; no symlink redirection. Reads use one bounded
descriptor, identity/size/time checks and exact SHA. The file pin is rechecked
at callback start and before context delivery. Unix socket must be local,
absolute,canonical,private and owned,with a private canonical parent. Windows
accepts the existing local named-pipe lexical contract; ACL/OS behavior remains
unqualified. Same-UID/credential-holder compromise is not isolated by this seam.

## Protocol and ownership

All frames are canonical UTF8 JSON plus oneLF; duplicates/noncanonical fields,
unknown keys, multiple/trailing frames, malformed bytes and oversized input or
output refuse. The per-call connection requires a complete response followed
by EOF within one cumulative deadline; idle bytes do not extend it.

Client sends a HMAC-signed `are.gateway-provider-hello/v1`: fresh32-byte nonce,
selection_digest,consumer_id,lane,provider_kind. No provider input or token.
Peer proves key possession with `are.gateway-provider-hello-response/v1` and
the exact same scope. Only then does the client send
`are.gateway-provider-request/v1`, adding request_id,input_digest,input.
Request identity deterministically binds selection/scope/provider/input digest;
nonce binds this connection. Peer response `are.gateway-provider-response/v1`
echoes all correlation fields and includes result. Every stage is HMAC-signed
with the explicit64-hex `ARE_GATEWAY_PROVIDER_TOKEN`; token is never serialized.

An endpoint MUST independently enforce its provisioned selection digest and
allowed consumer/lane/provider, check the current hello/request binding, permit
one request per connection, bound incoming bytes before parsing, and supply its
own interpreter/output validation/cancellation policy. Pure helpers are not a
production server, durable replay/deduplication ledger or authorization grant.
Shared-key proof establishes key possession, not interpreter correctness,
current OS ownership, exclusive writer routing or model/tool authority.

The gateway captures the token and removes it from ambient environment before
any backend preflight/subprocess. Backend environment projection and DSH env
allowlist also exclude gateway-private keys/case aliases. Managed launcher
removes it from shared client/Companion/model-wire launch environment and passes
it only to the gateway; it cannot be selected as a model upstream bearer key.
Secret provisioning for an actual endpoint remains an owner/operator decision.

`objective_provider(input,{signal})` observes the existing resolver AbortSignal;
other three asynchronous callbacks preserve their existing JSON ABI. Existing
semantic/objective/intent owners retain verification, deadline and validation.
The provider cannot substitute runtime journal/context-cut ownership through
this transport. Requirement seeding is a separate local fifth callback.

## Failure, observations and claim ceiling

Client registration does not connect. Readiness says `selected-unprobed` with
exact selection identities/limits, `qualification:unqualified` and
`authority_effect:none`; it is not interpreter readiness. Subsequent inspection
distinguishes authenticated/reply-verified transport at a call from domain
validation. Diagnostics contain no token, endpoint path, callback input/output
or raw OS exception. Returned data still needs owner validation.

No queue/backoff/retry. One cumulative deadline starts at callback entry and
includes bounded local preparation/connection/handshake/
response/EOF. Abort/close settle once, release slots and destroy local sockets.
Any failure after input may have been written is `delivery-unconfirmed`; client
enters process-lifetime `reconciliation-required` and refuses further callbacks.
Closing a socket does not prove peer work cancellation/quiescence. Restart
durability, reconciliation and safe resumption remain unimplemented. Creating
a new client is not evidence that old work has stopped.

## Verification

Final source regressions:113/113 pass27,663.827253ms, plus the existing backend
environment check1/1 pass1,526.253073ms. Coverage:26 provider transport/caller
cases,19 managed launcher,8 portable bundle,12 factory,3 intent lifecycle,
1 full-feature composition refusal and44 finishing baseline cases. Copied Node
package exercises the actual loader/factory/callback with original checkout
readFileSync/openSync denied and semantic owner verification identity retained.
Fixtures supply JSON/candidates, not a real interpreter or proof of language
correctness. The first whole transport run also caught a wrong plan-fixture
filename; copied fixture caught a duplicate identifier; an assertion incorrectly
called an aborted reply verified was corrected to authenticated-only. Actual
caller red case then exposed/fixed the absent optional intent fields described
above. Final runs contain no failures or cancellations.

Full-feature source composition still refuses25,519 selected inline bytes plus
12,473 plan bytes at the unchanged32,768 cap. All35 requirements/obligations,
11 decisions,12 frozen source refs survive Observe/fsynced restart; no model
entry, intent publication, dispatch or Evolution signal is claimed. Actual
finishing inspector PASS/40 source reads/product_qualified:false/five OPEN.

No real provider/native backend/model/GUI/build/install/activation was requested
by these fixtures. DSH native tests remain explicitly disabled. Whole-product
qualification and default selections do not change.

Source identities (bytes / SHA256):

- gateway-provider-endpoint.mjs:19,549 /
  d99c153621cb97b9285cf82a35a11106a4b8e8618d51b7e90292b291bfd88d53.
- intent-lifecycle.mjs:5,631 /
  d15a9b8ca33de2f8901fec51a505f8f0d0eef66e03c7103fe915a7c4dbae093b.
- backend-environment.mjs:794 /
  b2e6d040d2f95de7bac37ccdcd386ea0071c8d906b664f3bd2d19b76ad1b7016.
- index.mjs:8,713 /
  a505a2ca6e2156cb4951d103edeef4daef3bffd7c7b297eb1a3a98acfa9b11ad.
- are-codex-gateway.mjs:32,321 /
  20c7f1bb5da97c061ba2377fab8121e987a6b5568211cb7baceadd7cd98665b6.
- are-managed-session.mjs:52,057 /
  8e0d25afeb7c929ddb714c89dfb8e296f2c8a696cdc2659d8da054109fef4389.

Shared factory unchanged7,719 /
69eb6bc657160c2d37aa171ac93a13ce59ab040c2cec6d0ff180bbe2fd5bc754.
Separate provider235 source review retains every provider234 delta except the
API after-pin, adds backend-environment and intent-lifecycle replacements and
the IPC module addition:9 replacements/4 additions. Parent217 and provider234
remain byte-exact; no default repin. Graph does not pin CLI/managed entry files:
their measured source identities/seam tests are separate from graph evidence.
Review SHA89b00b0c83a33d429d597df3d1291886905573d50b2fda5a09ae4752affce79e.
Final DSH source suite27/29 pass/two explicit native skips123,970.163841ms:
402 pins,228 modules,675 static local imports,3,486,310 source bytes;523 package
instances,25,509 files,224,470,900 package bytes,14 native-file hashes,zero
output writes/downloads. Callback origin unproved/serving lock not established/
qualification unqualified. Material digest
667acc2553edd2ca057a47122a76b2fda213516bee4a8c1807bb3cda9c49ea4e.
Distinct final total141 pass/143 cases/two native skips/zero failures or
cancellations. Source closure/integrity, not DSH Web/provider/native readiness.

Frozen alpha2,alpha17,release-choice,plan-selection,default runtime and retained
parent/provider234 hashes were measured unchanged. Syntax/scoped whitespace
checks apply only to this unit; unrelated dirty work is preserved.

## Open Questions

- Which owned endpoint/interpreter will supply the four callbacks, with what
  verified outputs, provisioned secret and exclusive writer boundary?
- What durable peer delivery ledger, deduplication, cancellation acknowledgement
  and operator reconciliation authorize safe recovery after uncertain delivery?
- Pending178: owner-verified lossless joined context packing, without shrinking
  scope or increasing the32,768 cap. Do not infer that approval from this seam.
- Positive whole-feature journeys, observer/native bridge/UI read joins,
  feedback/trust/Observe/supplied-evidence Evolution and separately authorized
  native recovery/history/writer checks remain on the parent finishing roadmap.
- Linux/Windows artifacts/resources/operations,Windows pipe ACL evidence,
  securityQlast and separate delivery/activationA remain unqualified.

Unresolved whole-product decisions are owned by
[finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md)
and [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).
