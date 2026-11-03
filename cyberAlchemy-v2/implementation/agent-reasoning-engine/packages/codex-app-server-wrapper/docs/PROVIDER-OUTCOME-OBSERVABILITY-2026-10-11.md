# Returned-output observability — source unit 262

Status: verified source/offline construction; synchronized artifact audit PASS.
Full product goal open.

## Scope and product dependency

Parent: [whole finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md).
The [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md)
owns remaining work. This is the ready U/F/R observation dependency after
[retained outputs260](PROVIDER-OUTCOME-WITNESS-2026-10-11.md) and
[explicit reconciliation261](PROVIDER-OUTCOME-RECONCILIATION-2026-10-11.md),
not another replacement plan. Preserve B-D-C-P-F-E-U-R-O-S-Q-A/35 obligations/
11 decisions/12 frozen sources/seven UI features/five OPEN milestones/32768-byte
shared-content cap. Owned controlled Codex first; stock Desktop separately
qualified; Observe inactive; supplied-evidence-first Evolution; TUI retired;
Qsecurity last; Aactivation separately authorized.

Actual six-owner source/offline approval call_20a89665194b4aafabf7bd8a2a859c2a.
Thirteen exact files/six runtime sources, two new offline tests, reviewed graph
parent/review/test, report and ledger. No live/private operational repair, real
provider/model API, native Codex/DSH, GUI/browser, native/Cargo build, installer/
install, activation, release/default promotion, commit/push/publication, WSL
restart or consumed218 reuse. Installed bytes unchanged; full goal active.

## Gap and implementation choice

The provider view previously counted unconfirmed requests without showing whether
exact returned outputs had been retained. This left the person unable to
distinguish missing returns from returned-but-uncompleted journal work.
Expose bounded content-free counts through the existing owner observation path.

Selected non-blocking choice: use the already validated owner capture and bounded
file-metadata checks. This avoids rereading full callback outputs or journals on
dashboard refresh, at the cost of deliberately weaker evidence than a fresh
complete-content recovery inspection. Direct UI filesystem reads, an additional
observer/control service, automatic reconciliation and a retry button are excluded.
The choice improves the existing interface without claiming recovery permission.

[Shared schema owner](../src/provider-outcome-observation.mjs) defines the frozen
are.provider-outcome-retention-observation/v1 factory and Node validator.
[Witness owner](../src/provider-outcome-witness.mjs) verifies bounded directory
names/private identity/file metadata over its existing validated capture before
reporting counts. [Journal owner](../src/gateway-provider-journal.mjs) joins
these counts to its actual in-memory request states; no callback or write.

Nine closed fields: schema_version, status, retained_output_count,
unfinished_with_output_count, unfinished_without_output_count, evidence_basis,
provider_redispatch_allowed, qualification, authority_effect.
Status observed uses owner-memory-and-file-metadata; unavailable or unsupported
uses null counts/basis, never fabricated zero. Retained includes completed and
unfinished returned outputs. Unfinished includes active callbacks as well as
unconfirmed journal requests; it is not the service's narrower uncertain count.

Counts<=128; active service count<=16; unfinished with output<=retained;
unfinished total<=journal/service retained records and<=active+uncertain service
requests; completed retained outputs cannot exceed completed records. The closed
Node/UI/Rust validators enforce the same relations. Rust checks bounded outer
counts before arithmetic to avoid overflow; its source is not compiled here.

All results unqualified/authoritynone/redispatchfalse. Owner memory and file
metadata do not prove current full contents, external-effect success, delivered
answer, fsync/power-loss durability, semantic quality, original-writer death or
eligibility for reconciliation. A directory-sync failure can leave readable
output bytes: this view is not a durability verdict. Existing explicit recovery
APIs remain the only source contracts for their own checks; they are not exposed
as dashboard actions.

## Existing channels and UI

[Lifetime observation owner](../src/provider-lifetime-observation.mjs) carries
outcome_retention as one optional closed child of its existing v1 observation.
Legacy absence remains valid and means not reported, not zero. External,
unavailable and unstarted owners do not invent retained-output facts.
Existing inherited Codex IPC and DSH direct Host observation/observer socket
carry the same bounded read-only object; no new endpoint, identity policy,
background polling or provider initialization.

The source-only typed Companion bridge accepts the optional snake-case input,
validates it and serializes camelCase. None is omitted rather than emitted as a
fake child. Older consumers lacking the extension may fail closed; this source
candidate does not certify installed version compatibility.

Primary and additional adapter provider disclosures show locally retained returns,
unfinished with output and unfinished without output, alongside existing active/
uncertain requests and service/transport/qualification distinctions. Adapter
counts are not per-thread reasoning or hidden chain-of-thought. No automatic retry
or repair. Reading, stale, missing, malformed, source-loss and failed reads
withdraw earlier facts; independent adapters retain independent counts.
All seven destinations and existing scoped navigation remain intact.

Costs are bounded names/stat checks over at most128 retained files; no full output/
journal-content read on observation. No new timer, transcript, writer, archive,
credential exposure or service startup. Existing128 requests/4MiB retained results/
8MiB journal/frame/32768 observation and context limits remain unchanged.
The entire product's measured CPU/memory/OS/resource acceptance is still open.

## Final tests and candidate binding

[Owner tests](../test/provider-outcome-observation.test.mjs) exercise actual
managed Codex and DSH owners, configured callback returns, pending work, failed
completion append and changed evidence. Codex uses allfour callback kinds;
DSH uses its allowed three without a semantic owner. The DSH semantic path
continues to require a separately verified portable semantic selection; this
fixture does not fake one. Existing whole-feature/semantic regressions remain.
Actual Codex gateway and DSH observer sockets preserve counts and withdraw
changed evidence without constructing a backend or calling a provider again.

UI tests use the complete app in Node VM: Node/UI schema parity, bounded/negative/
malformed/accessor/null/private/authority/permission cases, legacy absence,
pending/retained/unavailable/unsupported views, primary refresh/staleness/error
withdrawal and separate additional adapters. Typed Rust/source checks only:
no compilation, Tauri/browser/native accessibility or installed acceptance.

| Final suite, terminal exit0 | Distinct evidence |
| --- | --- |
| Writer/inspection/reclamation/transaction/outcome/reconciliation |178 passes,174226.285655ms |
| Durability/endpoint/service |58 passes,49189.760149ms |
| Bootstrap/lifetime/observations/DSH/full-feature plus new owner10 |109 passes,29190.275696ms |
| Dashboard/provider/semantic plus new UI5 |154 passes,7249.58081ms |
| Reviewed source graph |27 passes/29 cases/two explicit native skips,83327.544646ms |

Total526 distinct passes/528 cases/two native skips/zero final failures.
Initial tests wrongly included DSH semantic input without its required owner and
conflated journal unfinished with service uncertain work; those assumptions were
corrected, not used to weaken DSH admission. The graph test reused an ancestor
variable name; its syntax was corrected before the final graph pass. Early and
overlapping runs are excluded. Existing120ms fixture deadlines unchanged.
Four failed disposable fixture directories were validated and removed; final
fixture-prefix scan empty. No operational data/build/archive was removed.

Full-feature tests retain35+added1/all11/12/correction/side-question/resume/five
supplied Observe/Evolution candidates; charged31496/32341/24810/31668<=32768,
nativeRPC116257 separate, no applied lessons/research/model. Current source test
results are not native or installed product proof.

Frozen parent261 derives only immutable parent260/review261:
SHA b76d7657edf4727a200686df52daa898cbc1d6bb5f7e1accfe7f94793b8a83be,
material 82fbbb74f743fef11df85072573697d13c10b541a504b6245de8e3585444d7ac.
Review SHA 2c404c89946e3a0e752968eb1274967bc8e32059b393ebc3550d870298664248;
successor material 746d3f521a9c7541c45371fd1f34f01bbf182da774c67302ddd21dd477da34df.
Exact three replacements/one addition, unchanged16-delta cap; immutable236–261
ancestry/defaults/release/020 preserved. Read-only438pins/264modules/830imports/
3909909sourcebytes/523packages/25509files/224470900bytes/14native hashes/outputwrites0/
nodownload; callback origin unproved, serving graph lock not established,
qualification unqualified. Native file hashing is not native execution.

Final artifact audit PASS:13files/eight JS/one Rust/two JSON/nine local report links/
manual whitespace/scoped git diff check/54 prior-default hashes unchanged;
baseline PASS40identities/35obligations/11decisions/fiveOPEN/productfalse.
Synchronized artifact audit and scoped git diff check returned terminal exit0.
Rust is source-reviewed/whitespace-checked only, not compiler-verified.

Route receipt ad30b9c70402f41d22a745bf608e420f420e6c75c2de772ed80fcb2a7e9ad148;
context result 92ef96b77b288f520b92e41727fb23dbf1075030ceac7a39f3e932ba22eeb421;
final thirteen-file effect result 58c522e9685548691112088c547a0feb5d594fa365074d2e6500adcb9bdcef12.
Nonexecuting CLI gate grants no effects; existing source approval is unchanged.

Finite262 continuation returned ok=true/exit3, a non-executing gate;
result 126e9fef1a56c713001a6741c638f04b251002c892be9cb98e271592a7d18f79,
handoff 287b4a09fc8950f37210c53a298c745cfaff357658a10cccdb9f88b50c4bf253.
Actual returned six-owner scope unchanged; no effects or milestone closure.
Initial completed stdout was truncated; repeating the same non-executing
decision returned the same digest and full handoff, not a provider/runtime retry.

## Context Pack and Task Session Result

ArcanumOrchestrate -> TaskSession/ContextBuilder, local execution, no delegation
or runtime handoff/global telemetry/reusable-sigil qualification.
Deep source-selector pack; extra targeted test/code review was necessary to
resolve service pending/uncertain versus journal unfinished semantics and DSH's
semantic-owner requirement. No global repository scan or router fallback.

Controlling selectors: roadmap ready U/F/R tracks and milestones1–5; ledger261/
whole completion rule; journal completed/inspect states; witness capture/verify/
retention; service pending/unknown distinction; managed owner inspect; existing
lifetime schema/IPC; adapter and DSH observation pass-through; Companion validator/
provider disclosures/refresh withdrawal; typed Rust projection; new owner/UI
tests and graph ancestry. Dependencies are linked owning sources, not claims
that CLI consultation controls this chat.

Strict obligations: content-free bounded counts, no result reread/new callback/
write, retained versus unfinished versus external effects, legacy absence/OS
unsupported/unavailable distinction, real owner/observer joins, primary/additional
staleness withdrawal, closed Node/UI/Rust schema, full plan/graph/default preservation.
Source tests and artifact audit verified. Native/installed/security/activation
are explicitly deferred, not silently removed.

Task source262 U/F/R outcome observability; result final offline tests PASS,
artifact synchronization audit PASS; product open. One non-blocking metadata
observation choice, no new blocker or effect grant. Thirteen exact files;
six runtime sources; runtime local Node/VM, adapter none; no experiment harness
because this is product source work, not reusable-sigil development.
Records synchronized in this report and the existing completion ledger.

## Next DAG and Open Questions

Retained output260 -> explicit reconciliation261 -> read-only visibility262 ->
native/installed owner-observation and callback-recovery journeys.
Alongside: verified partial/corrupt/uncommitted/legacy repair and external outcomes;
reviewed interpreter/dependency provisioning -> native ingress/writer/history/tools/
recovery -> allseven native UI/accessibility -> Linux/Windows artifacts/resources/
operations -> Qsecuritylast -> successor qualification -> separate Aactivation.

- Which read-only owner observation remains available after owner process death,
  without implying that retained historical output is a live provider?
- Which native/installed bridge and resource evidence qualifies these new source bytes?
- Which incomplete/corrupt/legacy outcomes need verified repair rather than guessed retry?
- Which reviewed interpreter/dependency profiles complete the remaining full-plan journeys?

The whole roadmap/ledger owns these questions and all five OPEN product milestones.
