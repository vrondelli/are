# Explicit retained-output reconciliation — source unit 261

Status: verified source/offline construction. Product goal open.

## Scope and whole-product binding

Parent: [whole finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md).
The [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md)
owns product progress, not completion by fixture count. Unit261 advances F/R after
[retained outputs260](PROVIDER-OUTCOME-WITNESS-2026-10-11.md) and
[completed-only recovery259](PROVIDER-RECOVERY-TRANSACTION-2026-10-11.md).
It retains the entire B-D-C-P-F-E-U-R-O-S-Q-A plan:35 obligations/11 decisions/
12 frozen sources/seven UI features/five OPEN milestones/32768-byte shared-content
limit. Owned controlled Codex first; stock Desktop separately qualified; Observe
inactive; Evolution supplied-evidence-first; TUI retired; Qsecurity last;
Aactivation separately authorized.

Actual six-owner source/offline approval call_20a89665194b4aafabf7bd8a2a859c2a
applies. Thirteen exact source/test/graph/report/ledger files, including six
runtime sources. No operational state repaired. No real provider/model API,
native Codex/DSH, GUI/browser, native/Cargo build, installer/install, activation,
release/default promotion, commit/push/publication, WSL restart or consumed218
approval reuse. Installed bytes unchanged; the full goal is active.

## Implementation choice and evidence ceiling

A callback may return a validated output before its completion append fails.
Unit260 retains that exact output but deliberately leaves the journal unknown.
This unit adds a separate explicit operation to reconcile that local return.
The shared Codex/DSH implementation never calls or asks the provider again.

| Choice | Trade-off |
| --- | --- |
| Preserve original and intended bytes, then append exact missing completion bytes — selected | Bounded extra copies and fsync cost; explicit crash resumption and original journal inode/history preserved |
| Replace or truncate the journal — rejected | Would discard original evidence or conceal a changed tail |
| Infer external success or redispatch uncertain callbacks — rejected | Local return cannot prove external effects; repeated callbacks can duplicate work |

This is proof of an exact retained local callback return, not independently
trusted external-effect success, semantic accuracy, delivered answer, signed
history, power-loss durability or installed-product acceptance. Every result
states completion_basis=retained-local-callback-output, qualification=unqualified,
authority_effect=none and provider_redispatch_allowed=false.

## Explicit owner APIs and admission

[Endpoint owner](../src/gateway-provider-endpoint.mjs) and
[public exports](../index.mjs) add:
inspectGatewayProviderEndpointOutcomeReconciliation,
reconcileGatewayProviderEndpointOutcomes and
resumeGatewayProviderEndpointOutcomeReconciliation.
They require the existing issued selection, current selection SHA, token,
private durable state/binding and a fresh exact expected_snapshot for effects.
Archive IDs are32 lowercase hexadecimal characters; no caller-selected paths.
Expected snapshots and inspection responses remain encoded under32768 bytes.
No new transport command, startup default, dashboard mutation or automatic repair.

[Reconciliation owner](../src/provider-outcome-reconciliation.mjs) admits only:
a locally observed dead original v2 writer, its exact selected binding and socket
witness/inode/private parent, a valid shared journal, and exact retained outcomes
for every unknown request. The shared decoder validates request/start/binding
digests, retained result limits and the actual response frame. Changed source,
owner, inode, result, private permissions/link count, metadata, namespace or
history refuses without replacement or repair. Missing output, live/reused/
foreign/unknown owner and unverified guards do not grant reconciliation.

The frozen content-free inspection exposes counts, hashes, original-writer
liveness, journal original/intended-prefix/intended-complete, guard ownership
and point-in-time eligibility. It never returns callback contents, raw inputs,
paths, credentials or process marker details. It creates no archive/writer,
starts no provider, and grants no retry.

## Preservation, append and explicit resume

Before acquiring state/socket recovery guards, exclusively create and fsync a
private provider-reconciliation-<id> directory containing original.jsonl,
intended.jsonl, writer.json and socket-owner.json. Then exclusively write/fsync
closed canonical transaction.json and sync its directory. The transaction binds
source/backend/interpreter selection, original journal device/inode and hashes,
both directory identities, original marker/socket witness identities and hashes,
network namespace, archive ID, intended bytes and exact result witness pins.

A crash before committed metadata retains the incomplete archive and original
journal without newly held recovery guards. It cannot be resumed by guessing
metadata. Partial/corrupt originals, copies, results or legacy guards are retained
and refused. No overwrite, rollback, eviction or implicit deletion.

The Linux same-network-namespace abstract kernel claim is shared by all
reconciliation attempts for the original journal identity, including different
archive IDs. It excludes competing actors and releases on process death/close;
it leaves no stale pathname claim. It reuses the existing recovery claim owner,
not a second invented mechanism. Bound v2 state/socket guards exclude cooperating
writers; live recovery owners cannot be stolen.

Under the claim, recheck the exact snapshot after the async boundary and recapture
sources/evidence/guards before each append/release boundary. Open the original
journal with O_APPEND/no-follow; preserve its inode and complete original prefix.
Append only the missing suffix of the fully derived intended bytes. Fsync the
journal and directory, decode the complete result with the actual shared decoder,
and exclusively retain/fsync result.json before releasing checked guards.

An interrupted attempt can explicitly resume only from its committed transaction
and an exact original-or-intended prefix on the original inode. A partial frame
is acceptable only as that verified prefix; foreign bytes or changed copies refuse.
No second callback, journal replacement, truncation or automatic retry.
Existing full intended bytes are synced/verified, not appended twice.

The archive result status journal-reconciled proves the verified journal, not
guard release. Return status reconciled only after verifying the retained result,
complete journal and absent guards. Final guard-directory sync uncertainty
returns failure even if guards were unlinked; a fresh inspection/explicit resume
is required and never repeats completion bytes.

Original writer marker and socket remain retained after reconciliation.
Existing completed-only explicit writer reclamation is a separate step, followed
by explicit service startup/replay. Tests verify exact replay with zero successor
handler calls. A new live owner is not inferred from or removed by old evidence.

## Bounds and limitations

Existing128 requests/4MiB retained results/8MiB journal/response-frame limits stay
unchanged. Each reconciliation archive has at most six allowed entries, original
and intended journals each<=8MiB, transaction<=64KiB, original marker/witness each
<=4096 bytes, result<=32768 bytes. Creating an archive checks a bounded128-entry
state directory and refuses when16 reconciliation archives already exist.
These private disk bounds do not enlarge the model-facing32768-byte limit.
There is no archival retention/cleanup policy or automatic pruning added here.

Linux local marker/network namespace behavior only. Node syntax does not prove
Windows/macOS process identity, ACLs, append/crash durability or native acceptance.
Same-user hashes/markers are integrity bindings, not signatures or a hostile-user
inode-CAS guarantee. Cross-namespace exclusion, real power loss, native provider
effect witnesses and operational repair remain unqualified.

## Final offline validation

[Tests](../test/provider-outcome-reconciliation.test.mjs) and
[independent Node actor](../test/fixtures/provider-outcome-reconciliation.mjs)
use only private disposable fixtures. No model/native backend/provider executes.

| Selected suite | Terminal exit0 evidence |
| --- | --- |
| New reconciliation |30 passes,68155.681525ms |
| Existing writer/inspection/reclamation/transaction/outcome |148 passes,128115.57616ms |
| Durability/endpoint/service |58 passes,42117.588463ms |
| Bootstrap/lifetimes/observations/DSH/full-feature |99 passes,34813.092578ms |
| Read-only dashboard/provider/semantic UI |149 passes,7642.201641ms; Node/VM/source only |
| Reviewed source graph |27 passes/29 cases/two explicit native skips,77435.782631ms |

Total511 distinct passes/513 cases/two native skips/zero final failures.
Both backends/all four callback kinds; all four uncertain returns together;
eight SIGKILL metadata/append/sync/result/guard-release windows; second killed
resumer; independent competing claimant; live original/recovery owners; no-return
ineligibility; missing metadata; changed journal bytes/inode/intended bytes/
closed plan/legacy guard; copied owner, wrong token/binding/source, invalid archive,
stale/oversized snapshots; last guard sync uncertainty; exact replay without a
second callback. Original copies/bytes/inodes preserved. Existing120ms fixture
deadlines unchanged.

Preliminary actor failures came from a missing fixture brace; the competing
claim test initially intercepted after guards instead of the intended pre-guard
claim window. Both fixtures were corrected and final full runs passed. Review
added the previously missing changed-binding assertion. Preliminary failures,
earlier overlapping30-case run and five-case smoke run are excluded from final
counts. No acceptance claim is derived from those preliminary runs.

Whole-feature regressions retain35+added1 obligations/all11 decisions/12 bindings,
correction/side-question/resume and five supplied Observe/Evolution candidates.
Charged31496/32341/24810/31668<=32768; separate nativeRPC116257 is not context
allowance. No applied lessons, research execution or model calls. Allseven UI
features stay in scope; VM/source rendering is not native/Tauri/accessibility proof.

## Frozen successor and source audit

Parent260 derived only from immutable parent259/review260, never live pins:
SHA 8be94d600ebbd5593842a35e0164d62f73aa19dfbabf523e8c7e51b2d0c61c10,
material e65d959cf5a90a9d5e0b2887e1998b85727f9aa49b721e81625cf2549fede68b.
Review SHA c2bf5dbd17934d2483956f9027af8945c1d152ebd919ee35749e3a999e570cfa;
successor material 82fbbb74f743fef11df85072573697d13c10b541a504b6245de8e3585444d7ac.
Exact five replacements/one addition within unchanged16-delta cap.
All immutable236–260 assertions retained; defaults/release/020 unchanged.

Read-only graph evidence:437 pins/263 modules/827 local imports/3906116 source
bytes/523 packages/25509 files/224470900 bytes/14 native file hashes; outputwrites0,
implicit_download=false, callback origin unproved, serving graph lock not
established, qualification unqualified. Hashing native files is not execution.

Final audit passed:13 exact files/nine JS/two JSON/nine local report links/manual
whitespace/scoped git diff check;52 earlier/default hashes unchanged; fresh
baseline PASS40 identities/35 obligations/11 decisions/five OPEN/productfalse.
Synchronized artifact audit and scoped git diff check returned terminal exit0.

Actual route receipt 0b279dac5e1750fd6d51e09a75a0bc3d039a1afb94117735349c4d795c33ad21;
context result 418339ed05aef1422ed7ce4aa7a68987992db9077ad96d3832d6769476d3356c;
effect result d8dadce1752cc83660bbcfd79c63ed00456496f5dff70a26747a96b5b6b5487f.
CLI gate is non-executing and grants no effects; existing actual source approval
remains the authority boundary.

Finite261 continuation returned ok=true/exit3, a non-executing gate; result
89de887435a8c5cbc9be3161130306766abbbbdf70b314ae6f4e2456d5e7684b,
handoff 30a2f0aca468f17bf1c4fb6f696e5e08634486b1b5b20e4c1f001a59ad27754d.
Actual returned six-owner scope is unchanged; no effects or milestone closure.

## Context Pack Summary

- Task: roadmap F/R explicit original-owner retained-output reconciliation261.
- Mode: standard selector pack, local execution, no runtime delegation.
- Controlling selectors: whole roadmap queue/milestones, ledger260 frontier;
  shared journal decoder/binding/start/completion path; outcome witnesses;
  original marker/liveness, socket evidence/fences; recovery transaction claim;
  endpoint issued-owner validation; new transaction/test/actor and frozen graph.
- Obligations: exact retained local return, all unknown rows matched, preservation,
  original inode/prefix, bounded private metadata/storage, explicit crash resumption,
  competing-owner exclusion, no redispatch, content-free inspection, whole-plan
  regression and unchanged effects ceiling.
- Source coverage: final tests and artifact audit verified. Native/installed/
  power-loss/security/activation deferred, not source completion claims.
- Excluded: unrelated dirty work, discontinued TUI, real providers/native launch,
  build/install/default promotion, global telemetry and publication.
- Fallback exploration: named recovery gap only; no router fallback/global scan.

## Task Session Result

- Task: source261 F/R explicit retained-output reconciliation.
- Result: PASS for the exact source/offline task; whole product goal open.
- Decision: one non-blocking preserve-original/exact-prefix append choice.
- Context: controlling selectors above, actual CLI preflight and existing approval.
- Handoff: none; local Node, no runtime adapter/delegation.
- Files:13 exact source/test/graph/report/ledger files.
- Validation:511 distinct passes/two native skips; source and frozen-scope audit PASS.
- Experiment harness: not reusable-sigil development; no global telemetry.
- Synchronized records: this report and completion ledger.
- Follow-up: remaining complete-plan acceptance, not automatic activation.

## Next DAG and Open Questions

Retained outputs260 -> explicit reconciliation261 -> separately explicit writer
reclamation -> exact replay -> native/installed callback/uncertain-tail acceptance.
Missing/partial/corrupt/uncommitted/legacy evidence -> retained diagnostics ->
independently verified repair/outcome proof; never guessed metadata or redispatch.
Reviewed interpreter/dependency provisioning -> native ingress/writer/history/tools/
recovery -> allseven UI native acceptance -> Linux/Windows artifacts/resources/
operations -> Qsecuritylast -> successor qualification -> separately authorized
Aactivation. Preserve the whole roadmap, not only this recovery chain.

- Which native/external effect witnesses are required when local return is insufficient?
- Which retained incomplete/corrupt/legacy archives can be safely repaired without
  guessing original outcomes or losing evidence?
- Which reviewed provider/interpreter/dependency profiles can satisfy remaining
  native whole-product journeys without changing the frozen defaults?
- Which Windows/macOS recovery contracts and actual power-loss/resource evidence
  are needed before claiming portable recovery?
- Which final security and installed-release evidence closes each roadmap milestone?

These questions are owned by the whole finishing roadmap and completion ledger.
All five product milestones remain OPEN; full goal active, not complete/blocked/paused.
