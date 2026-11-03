# Explicit completed-only provider recovery — source unit 258

2026-10-11. Source/offline evidence only. No operational state was reclaimed,
installation changed, native backend launched or ARE activation performed.

## Scope and bounded context

Actual six-owner source/offline approval call_20a89665194b4aafabf7bd8a2a859c2a
remains controlling. Thirteen exact files: six runtime sources, recovery and
durability tests, immutable graph parent/review/test, this report and ledger.
No real provider/model API, native Codex/DSH, GUI/browser, native build,
installer/install, activation, release/default promotion, commit/push/publication,
WSL restart or reuse of consumed218 native approval. Only private disposable
Node fixtures invoke reclamation; source authority is not live repair authority.

Task Session and Context Builder select the ready recovery frontier under the
[whole roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md).
Standard context: whole queue/milestones; latest ledger/questions; 257 identity
and 256 inspection contracts; exact journal marker/replay/current-owner checks;
endpoint start/readiness/cleanup; new socket witness/fences/archive transaction;
independent Node crash fixtures; frozen graph ancestry and full-feature/UI tests.
Evidence links below connect preservation, exclusion, replay, uncertainty,
resource ceilings, portability and claim limits to their owning implementation.
Local execution only; no delegation, runtime handoff, global telemetry or
reusable-sigil qualification.

Whole B-D-C-P-F-E-U-R-O-S-Q-A/35 obligations/11 decisions/12 frozen plan references/
seven UI surfaces/five OPEN milestones/32768 shared-content limit retained.
Owned controlled Codex first; stock Desktop separately qualified; Observe inactive;
Evolution validates supplied evidence first; TUI retired; Qsecurity last;
Aactivation separately authorized. Installed app remains previously built bytes.

## Owner-issued operation and readiness

The [endpoint source](../src/gateway-provider-endpoint.mjs) exports
`reclaimGatewayProviderEndpointWriter({selected,token,durable_state,expected_inspection})`.
Exact issued selection identity and current source SHA, valid token and a
32768-byte JSON-data ceiling precede recovery effects. This trusted owner-local
source API is not a transport request, dashboard control, background worker,
startup hook or automatic action. No handler or provider/model is called.

[Recovery transaction](../src/gateway-provider-reclamation.mjs) shares the actual
[journal inspection/replay decoder](../src/gateway-provider-journal.mjs) and
response-frame validation. It requires a fresh inspection exactly matching the
owner's expected v2 snapshot: completed-only history, zero uncertain outcomes,
held writer and dead-at-inspection in the same verified Linux context. It refuses
legacy, live, reused, foreign, unknown/unavailable owners and uncertain results.
Death is a prerequisite, not authentication, a lease or independent outcome proof.

A dead journal writer does not own whatever socket currently has its old name.
The new [socket witness](../src/provider-socket-witness.mjs) is private, exclusive,
closed-schema, bounded4096bytes, canonical and fsynced before service readiness.
It binds the exact writer marker hash, backend selection/material/interpreter
digests and socket device/inode plus parent device/inode to recovery protocol
`exclusive-state-and-socket/v1`. Missing, malformed, replaced, non-private,
hardlinked or mismatched witness/socket refuses; legacy witnesses are never
fabricated or overwritten. Unconfirmed witness persistence prevents readiness.
Normal close removes only its own unchanged witness; a replacement is retained.

Both cooperating durable writers and every endpoint listener, including
non-durable ones, honor [exclusive recovery fences](../src/provider-recovery-fence.mjs).
The state fence is `state_dir/provider-recovery.lock`; the socket fence is the
selected socket path plus `.recovery.lock`. Journal checks occur before/after
exclusive writer acquisition and on current-owner verification/appends. Listener
checks occur before start/listen and after listen/witness before reporting ready.
No callback is admitted while starting. Held or malformed existing fences are
not stolen. These source participants exclude cooperating writers; older mixed
versions and hostile same-user pathname races are not qualified by this proof.

## Retained-evidence transaction

1. Revalidate exact selection, private real directories, bounded journal/marker/
   witness, dead writer, witness/socket/parent identity and same filesystem.
2. Refuse at16 retained recovery archive names or more than128 current root
   entries. Keep existing8MiB journal/128requests/4MiB retained-result limits.
3. Acquire both private0600 exclusive fences; reread the exact eligible snapshot
   and selected ownership. No provider is invoked and no history is truncated.
4. Create a fresh exclusive0700 `provider-recovery-<random128bitid>` directory.
   Copy exact journal, witness and content-free inspection with0600/fsync; sync
   directories. Hard-link the original writer marker and stale socket into that
   archive without overwriting a destination; recheck their identities/links.
5. Only under both cooperating fences, remove the verified stale socket name,
   writer name and witness name. Keep original journal bytes/inode/mtime/ctime
   unchanged. Persist a content-free `status:archived` evidence record and sync.
6. Release both owned fences. Only successful completion returns the frozen
   content-free `are.gateway-provider-reclamation/v1` receipt, `status:reclaimed`,
   archive id, existing digests/counts, `provider_redispatch_allowed:false`,
   `qualification:unqualified`, `authority_effect:none`.

The archived record deliberately does not prove fence release: a failure during
release can leave a fully archived operation still excluded. Any failure after
archive creation preserves partial archive and remaining fences; there is no
automatic rollback, retry or removal of uncertain guards. A pre-archive failure
releases only guards whose ownership can still be verified. Never overwrite or
adopt uncertain results. No automatic restart; an explicit newly started service
reuses unchanged completed history, and exact replay does not invoke its handler.
Directory sync can fail after the final guard name has already been removed.
That operation refuses with an uncertain result and retains the completed archive,
but cannot promise exclusion is still held or durable guard deletion. It does
not recreate guards across a potentially new writer or return a completed receipt.
The archived record alone never authorizes replay, completion or retry.

## Verification

[Recovery tests](../test/gateway-provider-reclamation.test.mjs) exercise actual
public composition using independent killed/reaped disposable Node services for
both Codex and DSH, all four callbacks, retained evidence and exact replay without
a successor callback. Refusal cases cover live/uncertain/legacy/reused/foreign
writers, missing/mismatched/invalid/private/hardlink witnesses, replaced live
socket, malformed/partial/hardlink journal, stale snapshot, copied owner, invalid
token, binding/source drift, input budget, held fences and bounded storage.
Cooperating independent Node writer is refused while archival holds both guards.
Faults at copy, second hard link, socket unlink and fence release preserve guards
and available evidence. Writer-acquisition and post-listen race fixtures and
failed witness sync refuse before readiness; replacement witness is retained.

Final writer/recovery/reclamation88pass,0fail/skip,84284.354806ms; existing
durability/endpoint/service58pass,0fail/skip,53128.757898ms. Initial31-case run
had one fixture mistake (unknown namespace field, correctly refused as invalid
marker); fixed to a valid foreign namespace and added PID reuse. That overlapping
preliminary run is excluded from final counts. No production refusal was relaxed.
Existing120ms endpoint fixture deadlines are unchanged. Older crash fixture moves
its own witness to a retained fixture-only name after the child is reaped;
production still refuses missing legacy witness and has no automatic clearance.

Runtime/bootstrap/owner lifetimes/observations/DSH processes/full-feature99pass,
0fail/skip,50288.334984ms. Whole35+added1/all11/12 correction/side-question/resume
and five Observe/Evolution candidates retained; charged31496/32341/24810/31668
<=32768, nativeRPC116257 separate, no lessons applied, research or real model.
UI five-file149pass,0fail/skip,10119.32183ms: NodeVM/source contracts only,
not Rust/Tauri compilation, native rendering/accessibility or installed acceptance.
Seven destinations, Reasoning State, Evolution and read-only degraded/stale behavior
retained. No new UI wire or repair control.

Final reviewed graph27pass/29cases/two explicit native skips,0fail,
176617.1204ms:434pins/260static modules/806local imports/3847832source bytes;
523packages/25509files/224470900bytes/14native-file hashes verified read-only.
Callback origin unproved, serving graph lock not established, unqualified;
no downloads/output writes. Exact three replacements/three additions under
unchanged16delta ceiling. Frozen parent257 SHA
`c37a01406b12f3922af47f7a894bf4e93ebcb8f71a1448c3a3f529810e626e47`,
material`bf7698dd89aadd3b60aac28857e137287ad13146e8985b2ac6b20ec32fe38113`;
review SHA`321378e3e8480319a00163435c622b57b1192ab488c21a12b8b0d5407b4be1a8`;
successor material`a96354ff1d115a771e71ba460caa24d60828e305006c4afb6926a3c6f2cf4568`.
Previous parents/reviews/defaults/release selections/020 are not promoted.

Additional final directory-sync fault1pass,0fail/skip,4506.888756ms:
after the last guard unlink, failed directory sync returns recovery-uncertain,
keeps journal/archive and its archived-only record, and does not claim held
guards or completion. Repeating the old snapshot refuses; no callback occurs.
Total422distinct passes/424cases/two native skips/zero final failures. The88-case
run plus this additional case contain89 distinct writer/recovery/reclamation
checks; no preliminary or overlapping case is double-counted.
Thirteen-file final audit: nine JS syntax/two JSON/seven linked paths/manual
whitespace including untracked sources;46earlier/default hashes unchanged.
Fresh finishing inspector PASS40source identities/35obligations/11decisions/
allfiveOPEN/productfalse. This is source evidence, not product qualification.

## Remaining DAG and claim ceiling

Writer identity257 -> socket witness/exclusive retained-evidence transaction258
-> explicit completed-only source recovery/replay fixture acceptance.
This branch has source evidence, not native/installed/platform acceptance.
Unknown outcomes -> independent exact trusted outcome witness -> separately
owned reconciliation; absent that proof, unknown work stays paused, never retried.
Interrupted archives/held fences -> explicit verified reconciliation protocol
-> recovery-after-interruption acceptance, not blind cleanup or rollback.

In parallel: reviewed interpreter/dependency provisioning -> remaining native
input/writer/history/tools/recovery and allseven UI journeys -> Linux/Windows
artifacts/resources/operations -> Qsecurity last -> separately authorized
Aactivation. OS effects are separately owned, not prerequisites for this source
frontier. No product milestone or whole goal closes from this unit.

Route6ddeb6fab373691587be2b05a9c68271682204bccc78a7daee192c804cd485d2;
contexte52998363da32122a39257c78e073349ea02634da533e3ffdb27c29bd07f1f2a;
effectb2fb23818543852b8b081a08fd0e88f6868d1d1aa98cf75ab7946f0f97004b39.
Non-executing CLI gate grants no effects; actual human approval supplies exact
source/offline construction authority, not live operational repair permission.

Finite258 continuation oktrue/exit3 non-executing gate; result
`218b445b4dbe12209c8f4ffaa0d6e04816f37d63c2b9b49377628f2bef86dc8f`,
handoff`cb57206a9c71ef1f5f249816b3d0f11f94f1c31222e56651f2d305064543d4e9`.
Actual returned six-owner scope unchanged; no new effects or milestone closure.

## Open Questions

- How should exact independently trusted outcome witnesses settle uncertain
  requests without provider claims, fabricated completion or redispatch?
- Which explicit recovery-of-recovery protocol verifies partially archived
  operations and crashed fences without replacing new/live ownership?
- How will mixed old/unfenced participants and hostile same-user TOCTOU be
  qualified? Node exposes no inode-CAS unlink; this transaction is cooperative,
  not universal atomic pathname ownership. Hashes/PID/witness are not signatures.
- Which Windows/macOS socket/pipe, identity, ACL and directory durability
  mechanisms plus native/installed/resource evidence qualify portability?
- Interpreter provisioning and remaining complete-product/security/activation
  questions stay with the whole roadmap and completion ledger.
