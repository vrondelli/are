# Explicit provider endpoint service — source unit 250

Status: source/offline construction; installed ARE remains unqualified.
[Whole finishing ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md)
and [finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md)
retain B-D-C-P-F-E-U-R-O-S-Q-A, all35 obligations,11 decisions,12 frozen plan
references,seven UI surfaces,five OPEN milestones. Owned controlled Codex
first,stock Desktop separately qualified,Observe inactive,supplied-evidence-first
Evolution,TUI discontinued,security Q last,activation A separately authorized.

Actual source authorization remains the six owners from user reply
call_20a89665194b4aafabf7bd8a2a859c2a. Task Session and Context Builder map the
endpoint,managed launch/factory,existing peer fixture,roadmap and acceptance
selectors to ten obligations; standard direct-local pack,no delegation/runtime
handoff/global telemetry. No real provider/model calls,native CodexDSH backend
or GUI/browser launch,native build,installer/install,activation,default promotion,
release,commit/push/publication,WSL restart or reuse of native218 approval.

## Implementation analysis and reuse

Current source already has byte-pinned private endpoint selection,managed-session
argument/ready binding,a scoped gateway client,factory callback registration,
signed hello/request/response frames,cumulative deadlines,frame and concurrency
limits,delivery quarantine and synchronous owner-verified selected-plan seeding.
The gap was not a missing transport or flags: the only listener was a disposable
test peer. No supported production-source endpoint service existed.

The new [service in the existing endpoint owner](../src/gateway-provider-endpoint.mjs)
uses the same protocol and exports through the [public API](../index.mjs).
There is no second gateway,model proxy,dynamic import,credential discovery,
fallback interpreter or automatic activation. Existing client and selection
behavior/defaults are unchanged. The host supplies an exact Map of reviewed
consumer/lane/handler functions for the owner-loaded selection.

- Construction is inactive. Explicit start re-verifies the private file/pin,
  refuses existing paths instead of takeover/deletion,binds local IPC,and sets
  a POSIX socket to0600 inside the required private parent. Windows named-pipe
  ACL qualification remains separate.
- Only selected consumers,lanes and four asynchronous provider kinds are accepted.
  Requirement seeding remains the existing synchronous owner/client path.
  Hello authenticates before any provider input;request scope,input digest,
  ID,canonical JSON and bounded frame validate before handler invocation.
- Each request uses one cumulative service deadline. Maximum connections/calls
  remain bounded by the selected max_in_flight. The service reserves response
  capacity before invocation,retains at most128 request records and at most
  four MiB of results/reservations. No silent eviction of replay evidence.
- Exact completed input replays to a fresh client with a freshly signed matching
  scope and no extra handler call. This promise is **current-generation only**.
  A pending replay is not dispatched again. Handler error,oversized output,
  late reply,changed selection after invocation,timeout or shutdown during
  unresolved work preserve unknown delivery and quarantine new admission.
  A capacity/pre-auth refusal invokes no callback and is not fabricated as
  successful semantic evidence.
- Close synchronously aborts connection owners and records uncertain delivery
  before returning. It stops new admission without claiming an uncooperative
  handler has stopped. Pending handler counts/reservations remain until actual
  settlement. Late success cannot clear unknown delivery or enter the result
  cache. Restarting a closed service instance refuses.
- inspect is content-free and does not include paths,tokens,inputs,result text
  or private callback errors. It separates listener status,in-flight calls,
  bounded retained/reserved bytes and unknown delivery from qualification.
  It never calls handlers or reports a configured interpreter as qualified.

A host integration can explicitly use the source API:

~~~js
// selected is owner-loaded and byte-pinned; token and the exact handler Map
// come from the separately authorized host, never an ambient model loader.
const service = createGatewayProviderEndpointService({
  selected, token, provider_bindings,
});
await service.start();
try {
  // Existing managed/gateway clients use their pinned endpoint selection.
} finally {
  await service.close();
}
~~~

This example is not permission to start a live service or invoke a model.
A managed daemon/launcher still needs explicit ownership,qualified interpreter
bindings,private token provisioning and durable recovery before product
activation. This unit does not silently install or launch one.

## User journey and acceptance evidence

[Actual service fixtures](../test/gateway-provider-service.test.mjs) replace the
fake peer with the production-source listener and deterministic supplied
handlers. Both backend selections work: codex:human-chat and the actual single
local DSH Host identity dsh:web-host. All four callback kinds preserve JSON and
Unicode with frozen inputs. No native DSH/Codex or real interpreter/model runs.

An [actual intent/correction owner](../src/intent-lifecycle.mjs) consumes the
service callbacks to build valid contracts;no fake peer. Exact completed replay
across fresh clients adds no callback. Wrong owner/consumer/lane/handler maps,
forged clones,bad authentication/noncanonical frames,changed pins,existing
paths,capacity overflow,error/oversized results,late completion and shutdown
refuse honestly. The record ceiling and actual four-MiB byte ceiling are tested,
not inferred from constants. Startup/readiness invokes no provider.

[Managed launcher](../bin/are-managed-session.mjs) still passes the exact pinned
selection to the gateway and verifies the gateway **client** as selected-unprobed.
Service-listening status cannot impersonate that client readiness. Tokens remain
gateway-only and are stripped from native backend environment. No launcher
source or serving configuration was changed. A stale exact
[CLI fixture](../test/managed-session-cli.test.mjs) omitted the two null provider
selection fields already returned by the existing parser;the fixture is
synchronized without weakening deep equality or changing runtime parsing.

The initial service test exposed a real close race: socket close callbacks ran
after the returned inspection. Synchronous connection cancellation fixes the
unknown-delivery witness. A preliminary concurrent regression run encountered a
120-ms client deadline before authenticated request delivery,correctly returning
deadline-exceeded rather than delivery-unconfirmed. The unchanged deadline
fixture passed serialized rerun;no runtime guard or timeout limit was relaxed.

The retained [complete context journeys](../test/full-feature-interactions.test.mjs)
and [composition](../test/full-feature-composition.test.mjs) still pass:
35/11/12 retained,original36 requirements restored after interruption/restart,
charged31496/32341/24810/31668<=32768,exact receipts,mandatory overflow refusal,
five verified Observe/Evolution candidate records and no lesson application.
Native JSON-RPC framing116257bytes is separately measured,not a false32768
total-wire claim. These joins remain unqualified source evidence.

## Complete construction DAG and remaining work

| Node | Depends on | State / acceptance |
| --- | --- | --- |
| Whole interactions249 | Context delivery248 | Prior full-plan correction/resume and Observe candidate joins retained. |
| Explicit service250 | Existing pinned client/protocol and approved source scope | Actual listener and exact supplied handlers,bounded current-generation replay and unknown-delivery refusal. |
| Consumer/handoff250 | Service250 and existing managed factory | Codex/DSH protocol and actual intent/correction-owner fixtures;honest client/service readiness distinction. |
| Reviewed source graph250 | Final source and immutable249 parent | Two exact pin replacements,no additions,no serving/default reselection. |
| Managed service lifecycle and interpreter provisioning | Service250 and existing B-D-C-P-F-E contracts | Operational owner/credentials,durable cross-generation reconciliation,qualified interpretation,consumer diagnostics still required. |
| Native writer/history/tools/recovery and seven UI | Provisioning plus existing runtime | Installed acceptance needs exact separate authority;no TUI resurrection. |
| R-O-S platform/resource/operations | Joined runtime/UI | OS artifacts,resource measurements,failure recovery,deployment readiness remain. |
| Q then A | Whole-plan acceptance | Security last;activation/release separately authorized,never inferred from a source pass. |

## Validation and immutable successor

Final service15pass/0fail/0skip (11760.759584ms). Endpoint26cases passed
in serialized39case run (39590.037467ms);its earlier13 service cases overlap
the strengthened15 and are excluded. Factory/observation19pass/0fail/0skip
(6203.115912ms). Managed CLI8pass/9cases/one explicit native skip
(3760.153221ms);portable runtime19pass/0fail/0skip (49605.854502ms).
Whole joined/composition5pass/0fail/0skip (58151.66526ms). Graph27pass/
29cases/two explicit native skips/0fail (229127.052328ms).
**119 distinct passes,122 cases,three explicit native skips,zero final failures.**
Initial failure/overlapping reruns are documented above and not added.

Final review SHA:
f4922cda3bd3ef1a394dda7855d03bb956a184e226c514dcdf4b7505b1406b70.
Successor material:
ecafa12d8bb944b072fd5ff54e46fadac630286f72b5702051c711eaf121405c.
413pins/239literal local static modules/729imports/3628833sourcebytes;
523installedpackages/25509files/224470900bytes/14native hashes verified
read-only. Callback origin unproved,serving graph lock not established,
qualification unqualified,no graph writes/downloads/default reselection.
All nine scoped files exist;five JavaScript syntax/two JSON/scoped whitespace
checks pass. Twelve report links resolve. Thirty frozen hashes unchanged;
source inspector PASS40/35/11/fiveOPEN/product_qualified:false.

The fresh immutable249 parent SHA:
96b4af6990d770c38c92a45453b02a3fc47d2255ab61108dc4671860259ccab7.
Its material remains the actual derived249 material:
ac54f01a18051f5455d488826fb3d078aa58cc29380d62ba1efca01ea0a3fbad.
The [250 review](../../dsh-gateway-backend-adapter/config/dsh-host-owned-successor-review-2026-10-10-provider-service250.candidate.json)
replaces only endpoint owner/public API pins. Immutable248 parent and249 review
are preserved;no historical candidate is repinned. Thirty ancestor/default
hashes verified unchanged. Finishing source inspector retains PASS40 identities,
35 obligations,11 decisions,five OPEN milestones,product_qualified:false.

Routing receipt:
8b8286cb15e337f95c0a9a0390b53efe7d873c3c8231e2740dad4dc5169e1f57.
Context result:
2100d996affd24206355244b80682ef5d22e72aecb03c5c206d2153f4d48ade0.
Final exact-source effect:
5ac1e1bd35ebbb734243311f5bbf5f55e589542c1498958a5fd5741b4b1c81af.
CLI gates grant no effects;existing human source approval supplies authority.
Oversized context stdout was read again with bounded summary projection;
no live task/backend/test was restarted because observation expired.

Actual finite-source continuation:oktrue/exit3 nonexecuting gate; result
5b5a5e03d6a4d9f5acd91a6cb74100a56e6d578db99905df6879247dedb2baae;
handoff20b419570eac6dfe1d69d9876f4d6d003f37ec39fc51b9ba990b7d14c7c5a947.
Canonical six-owner next-action scope equals the inherited approved scope.
This completes only the source step,not the product. Native goal remains active;
all five product milestones stay OPEN,no protected runtime effect granted.

## Open Questions

- Who owns the exact operational provider service lifetime and reviewed
  interpreter bindings under each harness?
- What durable private journal and reconciliation contract preserves delivery
  across service-process crashes/generations? Current in-memory replay is not
  persistent exactly-once execution and must not be advertised as such.
- Which exact authority permits testing native/model/provider invocation and
  Windows named-pipe ACLs,without borrowing the consumed218 approval?
- How should joined client/service/provider diagnostics appear in Adapters and
  Threads without treating listener readiness as semantic qualification?
- Which real OS/resource/framing/recovery and seven-UI acceptances are missing?
- The [whole roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md)
  owns remaining product/release questions;all five milestones remain OPEN.
