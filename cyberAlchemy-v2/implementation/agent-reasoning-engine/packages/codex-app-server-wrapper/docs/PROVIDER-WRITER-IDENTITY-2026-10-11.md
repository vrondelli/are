# Provider writer identity — source unit 257

2026-10-11. Source/offline evidence only. This supplies missing writer lifecycle
evidence for recovery; it does not reclaim a lock or settle an uncertain request.

## Scope and context

Actual six-owner source/offline approval call_20a89665194b4aafabf7bd8a2a859c2a
remains controlling. Nine exact writes: identity owner,journal,two tests,this
report,immutable graph parent/review/test and completion ledger. No real model/
provider API,native Codex/DSH,GUI/browser,native build,installer/install,
activation,release/default promotion,publication/commit/push,WSL restart or
reuse of consumed218 approval. Disposable Node fixtures and local read-only
process observations are not native Codex/DSH qualification or activation.

Task Session and Context Builder select this ready recovery prerequisite under
the [whole roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md).
Standard context: immediate queue/milestones;ledger latest/questions;256 recovery
contract;journal marker/snapshot/replay/current ownership;existing process-birth
owner;new identity schema/capture/classifier;actual recovery/crash tests;frozen
parent/review/graph ancestry and whole-feature/UI regressions. Selected evidence
covers preservation,actual owner identity,legacy handling,portable boundaries,
resource limits and whole-plan acceptance. Local execution;no delegation,
runtime handoff,global telemetry or reusable-sigil qualification.

B-D-C-P-F-E-U-R-O-S-Q-A/35 obligations/11 decisions/12 frozen plan references/
seven UI surfaces/five OPEN milestones/32768 shared-content limit retained.
Owned controlled Codex first;stock Desktop separately qualified;Observe inactive;
Evolution supplied evidence first;TUI retired;Qsecurity last;Aactivation separate.

## Decision and implementation

[Identity owner](../src/provider-writer-identity.mjs) reuses the existing pinned
[process-birth helper](../src/backend-process-birth.mjs);no duplicate process-birth
algorithm or new subprocess. Pure unit classifications are explicitly supplied
facts,not independently observed proof. Production reads local Linux kernel
boot UUID and PID namespace,uses the existing PID/start-time birth digest and
checks the local context before and after. Windows/macOS do not invoke the
helper's Windows PowerShell path;new markers explicitly carry unavailable owner
identity there. Uninspectable Linux context also yields unavailable,not dead.

The existing opt-in durable journal now writes/fsyncs
`are.gateway-provider-writer/v2`:nonce,exact backend/selection SHA/material/
interpreter binding and owner(platform,PID,boot UUID,PID namespace,birth digest).
No journal record format,hash chain,result ownership,frame ceiling,replay,
unknown-request quarantine or service activation/default changes. Successful
normal close still removes only its owned writer;crash preserves marker/history.
No existing operational marker is upgraded or overwritten by this work.

Explicit owner-issued recovery inspection returns
`are.gateway-provider-recovery-inspection/v2`,adding only a content-free
`writer_owner_state`. Its existing private source API remains explicit,not an
automatic dashboard/observer read or public UI wire field. Closed v1 nonce-only
markers remain accepted as legacy evidence,not retroactively endowed with a PID.
Closed v2 schema validates string types without coercion,bounded PID,UUID,
namespace and64-hex identities;foreign journal binding refuses before probing.

| Reading | Exact meaning |
| --- | --- |
| absent-at-inspection | No marker in the verified snapshot;not service readiness. |
| legacy-unverifiable | v1 nonce-only marker;no process identity can be reconstructed. |
| unavailable / unknown | Unsupported or uninspectable context/facts/errors;not dead. |
| foreign-context | Boot or PID namespace differs;no unrelated PID is probed. |
| alive-at-inspection | Same local context,PID exists and birth digest matches. |
| pid-reused | PID exists but birth differs;do not act on that unrelated process. |
| dead-at-inspection | Same verified local context and signal0 probe returns ESRCH. |

Signal0 is a read-only existence probe,not a termination signal. EPERM and all
other errors stay unknown. Missing birth after a successful probe stays unknown;
zombies/non-reaped processes conservatively remain alive while PID exists.
Final journal/marker/private-directory snapshot identity checks still apply
after the probe. No watcher,poller,cache,deadline reset or automatic process
termination. No PID,boot/namespace/birth values or raw errors leave the private
marker through the summary;only closed state names and prior bounded hashes/
counts are returned. Ordinary proc/filesystem reads are not a performance test.

Point-in-time absence is not a durable lease,authenticated marker provenance,
atomic pathname ownership or permission to mutate. Same-user marker forgery is
not prevented by hashes or a birth field. `writer_status` remains present-
unverified for every held marker,independent of lifecycle. Automatic recovery
and provider redispatch remain false,including dead-at-inspection. In particular,
a dead writer with a started-but-uncompleted request does not prove its outcome.

## Verification

[Identity tests](../test/provider-writer-identity.test.mjs) and
[actual recovery tests](../test/gateway-provider-recovery.test.mjs):53pass,
0fail/skip,10832.981036ms. Actual same-process marker,real killed/reaped Node
child for completed and pending histories,actual owner-issued inspection of
copied PID-reuse/foreign markers,foreign binding/coerced-identity refusal,
legacy/unavailable handling,closed schema and supplied classification matrix.
Crash fixtures retain lock/history bytes/inode/mtime/ctime and refuse service
restart without clearance;uncertain outcomes remain quarantined. No live
operational lock is touched. Preliminary51-case overlap excluded from totals.

Existing durability/endpoint/service58pass,0fail/skip,52692.624449ms;all four
provider kinds,both backends,completed replay,unknown crash/tail refusal and
unchanged120ms protocol test deadlines. UI five-file149pass,0fail/skip,
6149.802956ms:NodeVM/source evidence only,not Rust/Tauri compilation,native
rendering/accessibility or installed acceptance. Seven destinations,Reasoning
State,Evolution,read-only/degraded/stale behavior retained.

One initial route call had a caller-generated reply-hash mismatch because the
inline shell quoting did not preserve the full goal text. It refused before
any source mutation;quoted heredoc hashing restored exact raw text and actual
256 handoff binding. No source/profile refresh or alternative router was used.

Runtime/bootstrap/lifetimes/observations/DSH processes/full-feature99pass,
0fail/skip,55811.916791ms. Whole35+added1/all11/12 correction,side-question,
resume and five Observe/Evolution candidates retained;charged31496/32341/
24810/31668<=32768,nativeRPC116257 separate,no applied lessons/research/model.

Final reviewed graph27pass/29cases/two explicit native skips,0fail,
174369.758073ms.431pins/257static modules/794local imports/3826993source bytes;
523packages/25509files/224470900bytes/14native-file hashes verified read-only.
Callback origin unproved,serving graph lock not established,unqualified,no
downloads/output writes. One replacement/one addition under unchanged16delta
ceiling. Parent256 SHA
`feb7555e1220b56e349b5f2083a011134dbbf23d03ad5e9bc286ea8edf9038e5`,
material`cfca614328717cde93408fc8f5f75694e5ab5fdd2c909e5fd41349b5f1b42dc4`;
review SHA`9246b9ab275329622916165ab3ea6fea73877df1e397e465541eb67ac0d57697`;
successor material`bf7698dd89aadd3b60aac28857e137287ad13146e8985b2ac6b20ec32fe38113`.
Previous parents/reviews/default profiles/release selections/020 not promoted.

Final386distinct passes/388cases/two skips/zero failures. Nine files,five JS
syntax/two JSON/five linked-path/manual whitespace checks pass,including
untracked source.44earlier/default hashes unchanged. Fresh finishing inspector
PASS40source identities/35obligations/11decisions/allfiveOPEN/productfalse.
Source inspection and these timings are not platform resource qualification or
installed acceptance;none closes a product milestone.

## Remaining DAG and operational residue

Writer identity evidence -> retained-evidence/exclusive reclamation transaction
with current ownership recheck -> explicit completed-only recovery/replay
acceptance. Unknown outcomes additionally require an independent exact outcome
witness;without it they remain paused. Legacy/foreign/unavailable/reused owners
must never be automatically reclaimed. This unit closes identity construction,
not operational reclamation or complete recovery.

In parallel,reviewed interpreter/dependency provisioning -> remaining native
input/writer/history/tools/recovery and all seven UI journeys -> Linux/Windows
artifacts/resources/operations -> Qsecurity last -> separately authorized
Aactivation. OS effects have separate owners and are not prerequisites for this
source frontier. Existing installation remains previously built bytes;no product
milestone closes and whole goal stays active.

Route`bd0b95f457531faa89f6b7f751fc78cad8d4097c08291196710e17f585cc02be`;
context`758769cc9c7f6ca7f94c2e3da43cfbcfb92b886aa90020ba1ffa9bd75d43d66c`;
effect`66302bbd13bc025bd58528e0c20682a6afb40d92f87a95de185cac848098d4d0`.
Non-executing CLI gate grants no effects;actual human source approval supplies
the construction authority.
Finite257 continuation ok:true/exit3 non-executing gate;result
`1d692ed94bb5d21703d57de8a43dd6318e56b099daff3d43bdcd35d614218144`,
handoff`60dd97fe715809d5f2a72710656edb3fbc7835f95e5ac73fd66d34572b33a619`.
Actual returned six-owner scope equals256;no new effects or milestone closure.

## Open Questions

- Which retained-evidence transaction/exclusive recovery boundary can reclaim
  a verified dead writer and stale socket without replacing a live/new owner?
- Which independent exact request/result witness can settle uncertain outcomes
  without trusting provider claims,creating completion or redispatching work?
- Which Windows/macOS identity/ACL/durability mechanism and native/installed
  lifecycle/resource acceptance qualify portable recovery?
- Same-user marker authentication and remaining full product/security/activation
  questions stay with the whole roadmap and completion ledger.
