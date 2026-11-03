# Provider request durability — source unit 251

Status: bounded source/offline construction, not installed product acceptance.
The [whole finishing ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md)
and [roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md)
retain B-D-C-P-F-E-U-R-O-S-Q-A, all35 obligations,11 decisions,12 frozen
plan references,seven UI surfaces and five OPEN milestones. Owned controlled
Codex first;stock Desktop separately qualified;Observe inactive;Evolution
validates supplied evidence first;TUI discontinued;security Q last;activation A
separate. This journal neither applies lessons nor starts research.

## Task Session and lean context pack

Six approved owners remain unchanged, under actual user reply
call_20a89665194b4aafabf7bd8a2a859c2a. This unit changes only the existing
wrapper owner,DSH source-successor evidence/test and completion ledger.
No model/provider API calls,native Codex/DSH backend or GUI/browser launch,
native build,installer/install,live activation,default promotion,release,
commit/push/publication,WSL restart or consumed native218 approval reuse.
Independent disposable Node fixture processes are not native backend launches.

Task Session and Context Builder selected one source unit, direct local execution,
no delegation/runtime handoff/global telemetry. Lean selector pack,8 sources:

| Obligation | Controlling evidence / selector |
| --- | --- |
| Full scope and exact write ceiling | Whole ledger,Snapshot250 and roadmap B-D-C-P-F-E-U-R-O-S-Q-A; no milestone can close from a fixture pass. |
| Reuse existing transport/selection | [Endpoint owner](../src/gateway-provider-endpoint.mjs),owner-loaded WeakSet,pinned selection,requestId,service admission and result acknowledgement. |
| Private writer/durable ordering | [Hosted effect journal](../src/hosted-effect-journal.mjs),exclusive writer,private ownership and fsync precedents. Its effect-specific event schema is not repurposed for provider results. |
| No blind unknown replay | [Service250 tests](../test/gateway-provider-service.test.mjs),late completion/shutdown/128 records/four-MiB reservations. |
| Offline acceptance | [Durability tests](../test/gateway-provider-durability.test.mjs),new production-source journal and independent deterministic Node fixtures. |
| Frozen historical graph | [Graph successor tests](../../dsh-gateway-backend-adapter/test/dsh-graph-successor.test.mjs),exact parent250 and independently reviewed251 delta. |
| Whole context and learning remain | [Joined interactions](../test/full-feature-interactions.test.mjs),35/11/12 plus correction,receipt-bound fsync resume,Observe/Evolution candidate joins and unchanged32768. |

Every selected source closes one of the above obligations; no ambient ontology,
sibling checkout or upstream research is required for this implementation.
Choice: explicit opt-in private journal rather than automatic ambient persistence.
This keeps defaults unchanged and makes state/identity ownership visible.
Stale-lock refusal is a deliberate conservative construction boundary, not
claimed automatic crash recovery. No unresolved user choice is auto-approved.

## Implementation and user journey

The [new internal journal](../src/gateway-provider-journal.mjs) belongs to the
same wrapper package and is called by the existing service, not a second
gateway,proxy or model loader. Construction remains inactive. A Host may
explicitly provide:

~~~js
const service = createGatewayProviderEndpointService({
  selected, token, provider_bindings,
  durable_state: {state_dir: privateAbsoluteDirectory, binding_digest},
});
~~~

This is an API example, not permission to start a live interpreter.
binding_digest is a caller-supplied digest of the reviewed interpreter/configuration
identity;the runtime does not derive a function's semantic identity or prove review.
Changed declared identity,backend or selected file/material refuses replay.
Token rotation does not relabel a provider or invalidate already-owned results.

Explicit start opens a bounded private journal and exclusive writer lock.
Absolute normalized private owner directory,regular nonsymlink single-link
files,private modes and stable descriptor/path identities are checked.
The fresh POSIX filename and lock are directory-fsynced. No stale writer is
automatically deleted,claimed or ignored. No history is truncated or evicted.
The Windows ACL/directory-durability proof remains separately unqualified.

Each selected consumer/lane/provider/input identity has a strict joined record.
The journal stores the input digest,not the request input;completed result text
is private and never exported in diagnostics. Canonical closed records carry
monotonic sequence and previous/record digests. These integrity hashes are not
authenticated history or authority against someone who controls that directory.

1. Authenticate and validate the existing bounded request before dispatch.
2. Reserve capacity under existing128 records/four-MiB result/reservation caps.
3. Append and fsync the started witness before invoking the supplied handler.
4. Validate the full response;append and fsync completion before acknowledging it.
5. Reopen with the exact selection and declared binding identity after clean close.
   Restore result bytes/counts and replay exact known completion without another
   handler invocation. A fresh client receives a fresh signed response nonce.

Journal maximum8MiB,existing frame limit and closed transition checks bound
read/replay/write. Restored results must fit the actual full response frame,
not only the result payload. Live replay and new requests verify journal/writer
ownership again. File replacement,permission/identity drift or uncertain writes
quarantine admission. Result reservations/counts survive restart without reset.

Started-but-uncompleted records remain unknown even if a handler later claims
success. Restart with such records refuses before opening the listener.
Incomplete tails,corrupt chains,wrong scope joins and changed declared identities
preserve the bytes and refuse;there is no repair-by-truncation or blind retry.
On process crash,the writer lock remains and startup refuses. Tests clear only
their exact disposable lock/socket after observing the child definitively exit,
then prove completed replay or unresolved refusal. That fixture action is not
an implemented operational recovery API.

Service inspect remains content-free: counts,reserved/retained bytes,journal
status,declared binding digest,unknown count and replay scope. No private path,
token,input,result text or callback error. All observations remain unqualified
and authority_effect:none. No provider is called during inspect/startup/replay.
Omitting durable_state preserves current-generation-only behavior/defaults.

An additional synchronous-handler fixture reproduced an existing timing gap:
the client refused late delivery,but the server still marked it completed
before its delayed timer ran. The service now checks monotonic elapsed time
before admission,handler dispatch,completion persistence and acknowledgement,
including around synchronous JSON validation and fsync. The original selected
deadline is unchanged. Work finishing after the handler deadline stays unknown;
if fsync already completed before an acknowledgement overrun,the durable known
result remains available for exact replay,not redispatch.

## Construction DAG and remaining work

| Node | Depends on | Acceptance / current ceiling |
| --- | --- | --- |
| Whole context249 and service250 | Existing reviewed owners and approved source scope | Retained full plan,context receipts and explicit protocol service. |
| Durable request ownership251 | Service250 | Fsync before handler/ack,exact restored results,unknown/drift/corruption refusal. |
| Offline process/recovery251 | Durable source251 | Independent Node restart/crash fixtures;no real backend/interpreter. |
| Reviewed graph251 | Final source and immutable parent250 | One runtime pin replacement,one journal addition;no serving/default reselection. |
| Operational service lifetime and qualified interpreter | Service/durable ownership and B-D-C-P-F-E contracts | Explicit stale-writer recovery/reconciliation,credentials,process lifetime and reviewed interpreter remain. |
| Native writer/history/tools/recovery and seven UI | Qualified joined runtime | Installed acceptance needs separately exact authority;not replaced by journal fixtures. |
| R-O-S then Q then A | Whole runtime/UI acceptance | OS artifacts,resources,recovery/operations;security last;activation/release separate. |

## Verification

Initial14 durability cases passed,including independent graceful and forced-crash
Node processes (20599.136712ms). Strengthened16 durability plus26 unchanged
endpoint plus15 service cases passed together:57pass/0fail/0skip
(61868.811357ms). Preliminary overlap is not added to distinct counts.
Remaining final regressions,graph identity and source audits are recorded below
only after their live test handles reach a terminal result.
The deliberate pre-fix synchronous-overrun probe failed once (4340.766434ms);
this was an actual missing service guard,not a timeout-limit relaxation.
The first graph pass verified the pre-deadline-fix source (27pass/29cases,
two explicit native skips,226151.05569ms) and is not final current-byte evidence.
Its overlapping count is excluded from final distinct totals.

Final current-byte provider regression:17 durability+26 endpoint+15 service
=58pass/0fail/0skip (69054.927014ms). The original deadline remains unchanged,
and the synchronous overrun now preserves only the started witness.
Managed/factory/handoff and complete interaction/composition regression:
51pass/52cases/one explicit native skip/0fail (144783.174228ms).
Whole journeys retain charged31496/32341/24810/31668<=32768,35/11/12,
original35+added1 restored requirements,five Observe/Evolution candidate joins
and no lesson application/model/research calls. Entire native JSON-RPC116257
bytes is separately reported,not mislabeled as the32768 shared-content cap.

All nine scoped files exist;five JavaScript syntax and two JSON parses pass.
Direct whitespace scan covers all nine including untracked sources;no trailing
whitespace. Nine report links resolve. Thirty-two prior frozen ancestor/default
hashes are unchanged. Source inspector PASS40 identities/35 obligations/
11decisions/fiveOPEN/product_qualified:false. That inspector proves declared
candidate structure/source hooks,not installed acceptance or complete closure.

Final parent250 SHA53a40d2019c5b00fb9e4af8e120ac962b49d78a1cbb93fd36172f98dcfbefa0b,
materialecafa12d8bb944b072fd5ff54e46fadac630286f72b5702051c711eaf121405c.
Review251 SHA299a1362fc6c823e8fbce69beda0be2613428230b2cbb123063c6bed83a9d0bb;
materiala70dd854262a2e4f760c43a5a0b499a802f361ade15ad73831bd66b7747ee75c.
One endpoint pin replacement/one internal journal addition;unchanged16-delta
ceiling. Final graph27pass/29cases/two explicit native skips/0fail
(239718.053839ms):414pins/240literal static modules/731local imports/
3642841sourcebytes,523installedpackages/25509files/224470900bytes/14native
hashes verify read-only. Callback origin unproved,serving graph lock not
established,unqualified,no output writes/downloads/default reselection.
**136 distinct passes,139 cases,three explicit native skips,zero final failures.**
Overlapping preliminary runs and the deliberate pre-fix failing probe are not
added to this final distinct total.

ARE CLI route3156465923fea6489ed9c4a1b03953b8824fcd64d87b488f559f035ae6a4b3b1;
context4f3cd2df7e8a1511022368382e485ebfd7c6b1843978f72a6b6d5b9f9924cb96;
source effect93e681752db37d28d8c789b5c1e3868a204f78c8e0c9ed7da48a7beee001b32f.
CLI is nonexecuting;its gate grants no effects. Actual six-owner source approval
supplies the authority. Finite-source continuation follows final graph proof;
the full native goal remains active,not complete,blocked or paused.

Finite source251 continuation returned ok:true/exit3,nonexecuting consequential
gate;result1a793f30f9b2c47257016c09effba4f58382494c5403fa95c4ee1899d14e7038,
handoff532b269614bb77955008047b3ce28a5219811e3d2784474aaac28b4255832e70.
The original exact six-owner scope/constraints remain unchanged. The handoff
grants no model/native/runtime or activation effects. Next construction work
retains the whole roadmap and unresolved operational/product acceptance above.

## Open Questions

- Which separately reviewed interpreter/configuration source will supply the
  explicit binding digest and credentials for a real controlled client?
- What exact operator evidence permits stale writer/socket recovery and unknown
  provider outcome reconciliation without silently retrying external work?
- How should the managed launcher own service start/stop,health and qualification
  without selecting an ambient model or claiming that listener readiness is
  semantic readiness?
- Which native Windows ACL,directory durability and installed acceptance tests
  will qualify the same contract beyond these Linux/offline fixtures?
- Whole native writer/history/tools,recovery,sevenUI,platform artifacts,resources,
  operations,security and activation remain owned by the full roadmap.
