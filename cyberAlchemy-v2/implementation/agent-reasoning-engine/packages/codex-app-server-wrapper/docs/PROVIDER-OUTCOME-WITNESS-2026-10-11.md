# Retained callback outcomes — source unit 260

Status: verified source/offline construction. Product goal open.

## Scope and whole-product binding

Parent: [whole finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md).
The [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md)
owns progress, not completion by fixture count. Unit260 advances the existing
F/R requirement for independently retained request/outcome evidence. It does
not replace the B-D-C-P-F-E-U-R-O-S-Q-A plan, its35 obligations/11 decisions/
12 frozen sources/seven UI features/five OPEN product milestones or32768-byte
shared-content limit. Owned controlled Codex first; stock Desktop separately
qualified; Observe inactive; Evolution validates supplied evidence first; TUI
retired; Qsecurity last; Aactivation separately authorized.

Actual six-owner source/offline approval
`call_20a89665194b4aafabf7bd8a2a859c2a` applies. Twelve exact files: four runtime
sources, two new tests/actor, existing recovery-test preservation helper, graph
parent/review/test, this report and ledger. No operational state was repaired.
No real provider/model API, native Codex/DSH, GUI/browser, native build, installer,
install, activation, release/default promotion, commit/push/publication, WSL
restart or consumed218 approval reuse. Installed bytes remain unchanged.

## Missing evidence and implementation choice

Previously a crash after a callback returned but before its completion append
left only a started record, indistinguishable from a callback that never
returned. Unit259 preserves completed-only recovery; it correctly refuses this
unknown outcome. This unit records the exact already-validated local return
before appending completion. It does not infer completion from metadata, ask
the provider what happened, or invoke it again.

| Option | Consequence and trade-off |
| --- | --- |
| Retain separate exact result witnesses — selected, non-blocking source choice | Closes this callback-return evidence gap; bounded private storage and additional fsync cost; later explicit reconciliation still required |
| Treat a retained result as automatic completion — rejected | Would conflate callback return, external-effect success and delivery; would bypass existing unknown-outcome refusal |
| Continue with the original journal only | Preserves current safety but leaves this required recovery window without exact returned-result evidence |

This witness is independently retained from the completion append, **not an
independent external-effect oracle**. Same-user hashes/markers are integrity
bindings, not signatures, authenticated history, semantic accuracy or release
qualification. Local source checks cannot prove a provider's claimed real-world
effects. Unknown work remains unknown even when an exact output exists.

## Source contract

[Witness owner](../src/provider-outcome-witness.mjs) writes Linux-only private
`provider-outcomes/<request-id>.json` through exclusive creation, complete writes,
file fsync and directory fsync. No overwrite, eviction, retry or deletion. Parent
identity/private permissions/real paths, names, file identities/link counts and
selection/request limits are checked. Failed writes retain partial evidence and
prevent response/completion. Directory-sync uncertainty is not claimed durable
completion. Windows/macOS retention is explicitly unsupported, not silently
qualified by portable Node syntax; existing journal behavior remains.

The closed canonical `are.provider-outcome-witness/v1` binds:

- Original journal device/inode and binding-record/start-record digests.
- Exact backend, endpoint selection SHA/material and declared interpreter binding.
- Request identity/input digest/consumer/lane/provider kind, not the raw input.
- Exact observed v2 writer marker and its byte hash.
- The already bounded validated result, result digest and whole witness digest.
- `qualification: unqualified`, `authority_effect: none`.

[Shared journal](../src/gateway-provider-journal.mjs) retains each start digest
using the actual existing decoder. It loads witnesses once per writer and then
checks bounded names/file identities on journal operations; it does not reread
the entire result collection on each callback. The service's actual completed
path records the witness before its unchanged completed append and response.
Replay validates an existing completed witness against the exact journal result,
never calls a successor handler, and never treats an unknown witness as completed.
Witness absence remains valid for old completed v1 histories, with no fabricated
upgrade. Changed/corrupt/unbound evidence refuses startup or live replay and stays
retained. Missing evidence is a diagnostic, not permission to reconstruct it.

## Explicit read-only inspection

[Endpoint owner](../src/gateway-provider-endpoint.mjs) exports
`inspectGatewayProviderEndpointOutcomes({selected, token, durable_state,
request_id: null | <64hex>})` through the existing issued-selection/current-source/
token/private-state/result-frame checks. It performs no provider, writer, journal
append, clearing, repair or automatic startup action. No transport command or
dashboard control is added. Original recovery inspection retains its exact v2
schema and semantics.

The closed frozen `are.gateway-provider-outcome-inspection/v1` exposes bounded
counts, hashes, retention support and at most one selected request, never result
contents, raw input, paths, credentials or marker process details. Selection can
distinguish:

- `absent`: no retained witness; this includes a callback that never returned.
- `completed-result-matched`: exact completed journal result independently retained.
- `retained-original-writer-matched`: unknown row plus exact result witness bound
  to the original marker still retained on disk.
- `retained-writer-unlinked`: retained result without the original marker join;
  never guessed to be the current writer.

Writer liveness is separately observed, not inferred from a file. A failed normal
close may leave original evidence; a successful close removes its marker, not the
result witnesses. A new writer cannot implicitly adopt them. `automatic_recovery_allowed`,
`provider_redispatch_allowed` and `outcome_adoption_allowed` are always false.

## Bounds and failure semantics

Existing128 request records/4MiB retained results/8MiB journal and exact response
frame limit are unchanged. Outcome directory has at most128 exact known files,
8MiB total evidence,4MiB aggregate retained results and per-file bound of selected
frame bytes plus8192 metadata bytes. No ambient scan, unbounded listing, symlink
traversal or result transcript in observations. The one-request inspection is
encoded under32768 bytes. Witness disk storage is separate from, and does not
increase, the model-facing32768-byte context budget.

Inspection uses the shared strict hash-chain/request/result decoder. Wrong
source/interpreter/request/start digest/journal inode, result mismatch, invalid
schema/private mode/link count, orphan/unknown entries, partial data, substituted
directory and observation races refuse without repair. A crash before witness
write yields missing evidence; a partial write yields retained corrupt evidence;
a complete witness with no completion append yields an unknown request with
retained output; completion bytes visible after a process crash remain only
point-in-time journal evidence, not a power-loss durability qualification.

## Validation and frozen successor

[New tests](../test/provider-outcome-witness.test.mjs) use the
[disposable independent Node actor](../test/fixtures/provider-outcome-witness.mjs).
They cover Codex/DSH/all four callbacks, six SIGKILL write/sync/completion windows,
partial/disk-full/directory-sync/append failures, late and absent callback returns,
content-free read-only observations, exact inode/owner/source joins, corrupt
evidence and128-record bounded storage. No native backend/provider/model executes.
The existing recovery helper now recurses into retained directories, preserving
all byte/inode/time assertions rather than ignoring new evidence.

Final distinct evidence:481 passes/483 cases/two explicit native skips/zero
failures. Each selected suite returned terminal exit0:

| Selected verification | Final evidence |
| --- | --- |
| Writer/inspection/reclamation/transaction/outcome |148 passes,91384.406424ms;31 identity/22 inspection/36 reclamation/30 transaction/29 outcome |
| Durability/endpoint/service |58 passes,33841.523197ms |
| Bootstrap/lifetime/observations/DSH/full-feature |99 passes,28650.884516ms |
| Dashboard/provider-lifetime/semantic read projections |149 passes,4508.298854ms; Node/VM/source only |
| Reviewed source graph |27 passes/29 cases/two native skips,64699.332646ms |

Full-feature evidence retains35 obligations plus the added requirement, all11
decisions/12 source bindings, correction/side-question/resume and five supplied
Observe/Evolution candidates. Charged31496/32341/24810/31668<=32768; separate
native-RPC116257 bytes is not model-context allowance. No applied lessons,
automatic research, real model/provider or native backend executes. Allseven UI
features and original stale/degraded/read-only journeys remain in scope.

Early failures exposed a wrongly expected fixture refusal code and an existing
flat-files-only preservation helper. The expected refusal now matches the actual
unchanged unknown-outcome contract; the helper preserves nested evidence instead
of ignoring it. Final whole recovery suite passed after those test corrections.
Preliminary failed/overlapping smoke cases are not counted as final passes.
Existing120ms fixture deadlines are not broadened.

Graph parent259 is derived only from frozen parent258/review259, not live pins:
SHA `de7aa6f597108e44fa0143899b9c34c4221d13e12ca80b7b2ff3530d424f0690`,
material `db3f17d6c99c58d63b6665941fc22e316392243108f7a728d2be344ff183ad6b`.
Reviewed successor260 has exactly three replacements and one addition under the
unchanged16-delta cap. All immutable236–259 ancestry assertions are retained.
No default/release/020, installed artifact or serving graph is promoted.

Review SHA `d9128da60506b42722c2e594ec4cf8db850133256719d8e98a0be099ea2810b1`;
successor material `e65d959cf5a90a9d5e0b2887e1998b85727f9aa49b721e81625cf2549fede68b`.
Actual read-only receipt verifies436 source pins/262 modules/819 local imports/
3886629 source bytes/523 installed packages/25509 files/224470900 bytes/14 native
file hashes; callback origin unproved, serving graph lock not established,
qualification unqualified, output writes0/no implicit download. Hashing installed
native files is not native execution or installed-product acceptance.

Final syntax/JSON/relative-link/manual whitespace audit checks twelve exact files,
eight JS/two JSON/seven report links,50 unchanged earlier/default hashes; fresh
finishing inspector PASS40 source identities/35 obligations/11 decisions/five OPEN
milestones/product_qualified=false. Scoped git whitespace check is also required
after the last synchronized ledger/receipt write.

Route `ecac6dac56dc3e6af080ba844ea57fc20695eb2c4ebb8e0de03ef5f4b9bd49a7`;
context `5738f4819062d35b487dfee11e11894bdd6af0c8cc154b7d5f563b0fbbf8086f`;
final twelve-file effect `0fe57fe6458ded5bba4f7a1ca5f0127ce3842ae3c49801ce4560f81aa6c27661`.
These non-executing CLI receipts grant no effects. Actual source approval supplies
only the already approved exact construction scope.

Finite260 continuation returned ok=true/exit3, a non-executing gate; result
`b8b28f2b962797d00e2167110bced7c9be9660bee2ae7f4078d52e297647e599`,
handoff `d584d44a715ac4344400a7f947787566d398522dbf29ac2803ccbb566d516ed0`.
Actual returned six-owner scope is unchanged; no new effects or milestone closure.


## Context Pack Summary

- Task: roadmap F/R independently retained callback-outcome evidence260.
- Mode: standard selector pack; local execution, no runtime handoff.
- Controlling sources: roadmap queue/milestones1–5; ledger completion rule and259
  next frontier; prior recovery report scope/unknown refusal; journal decoder/
  started/completed/inspect ownership; endpoint validation/actual callback path;
  socket evidence read/write; writer-marker/liveness; recovery fences; new
  retention implementation/tests; graph ancestry and successor construction.
- Obligations: exact returned result before completion, no unknown adoption,
  source/owner/inode/request joins, private bounded retention, content-free
  read-only inspection, failure preservation, legacy compatibility, Codex/DSH
  shared behavior, frozen graph/whole-plan regression, no protected effects.
- Coverage: source obligations covered; native/installed/power-loss/security/
  activation explicitly deferred, not counted as source completion.
- Excluded: unrelated dirty work, legacy TUI, real providers, native launch,
  dependency installation, default selections, global telemetry and publication.
- Fallback exploration: named missing callback-outcome evidence only, no router
  fallback or global repository scan. No external-source claim is required.

## Task Session Result

- Task: source260 F/R retained callback outputs.
- Result: PASS for the exact source/offline task; whole product goal open.
- Decisions: one non-blocking retention choice; no automatic adoption.
- Context pack: controlling source selectors/obligations above, existing CLI preflight.
- Handoff pack: none; no runtime delegation.
- Strict coverage: source scope covered; native/installed acceptance deferred.
- Fallback search: named evidence gap only.
- Runtime: local Node; adapter: none.
- Gate verdict: existing actual six-owner approval; CLI gate grants no effects.
- Files updated: twelve exact source/test/graph/report/ledger files.
- Validation:481 distinct passes/two native skips, terminal suites and source audit.
- Experiment harness: not applicable to reusable-sigil development.
- Synchronized records: this report and completion ledger.
- Follow-up: explicit verified outcome reconciliation and whole-plan acceptance.

## Next DAG and Open Questions

Retained local outputs260 -> reviewed explicit original-owner reconciliation
protocol -> native/installed uncertain-tail and callback lifecycle acceptance.
Missing/partial/corrupt/legacy evidence -> retained diagnostics -> separately
verified repair/outcome proof, never guessed completion or blind redispatch.
Alongside: reviewed interpreter/dependency provisioning -> native ingress/writer/
history/tools/recovery and allseven real-data UI journeys -> Linux/Windows
artifacts/resource/operations proof -> Qsecurity last -> successor qualification
-> separately authorized Aactivation. Full goal remains open, not narrowed to260.

- Which exact protocol can safely append/adopt only these retained outputs while
  preserving the original journal, original writer and crash-resumable evidence?
- Which independent external-effect/native-history witnesses are required when
  a callback return alone cannot establish the claimed operation's outcome?
- Which retained-corrupt/partial/legacy repair protocol preserves all originals?
- Which Windows/macOS filesystem/ACL/durability and power-loss/resource proofs
  are required before extending the explicitly Linux-only retention support?
- Product/native/installed/semantic-quality/security/activation decisions remain
  with the complete finishing roadmap and ledger, not this construction report.
