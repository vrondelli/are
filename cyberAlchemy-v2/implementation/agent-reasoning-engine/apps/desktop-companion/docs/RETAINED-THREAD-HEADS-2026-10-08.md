# Retained Codex thread heads

Status: source construction and disposable read-path evidence, 2026-10-08.
Authority effect: none. Not installed/native WebView or product qualification.
The [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#up-retained-codex-thread-heads-snapshot-116)
owns the whole finishing scope and remaining questions. Full35 obligations,
11 retained decisions,12 frozen plan sources and five OPEN milestones remain.
ARE-owned client first and Observe default are selected, not activated.

## Gap and implemented read path

The prior Codex thread inventory started from pending/active/completed model
reasoning records. A successfully retained objective interpretation disappeared
from Threads if later context/admission failed. A valid plan-only ledger head
could also be omitted. Retained state is useful before a model request succeeds;
neither its existence nor its checkpoint proves model execution.

- [Shared owner](../../../packages/codex-app-server-wrapper/src/objective-session-lifecycle.mjs)
  retains the latest resolved interpretation event per consumer/scope and offers
  an internal raw thread-reference inventory. Raw IDs never reach the dashboard.
  `observeInterpretation` requires the exact manual checkpoint, resolution
  subject, event head and one-event epoch with matching consumer/request. Another
  model checkpoint, different head/epoch, a fault or competing scope cannot be
  substituted. Reads do not append, reseal, invoke semantic providers or read
  source files. Recovery retains the same observation.
- The [Codex facade](../../../packages/codex-app-server-wrapper/src/objective-lifecycle.mjs)
  and [wrapper](../../../packages/codex-app-server-wrapper/src/wrapper.mjs) pass
  private inventory and content-free interpretation observations to the existing
  [thread projection](../../../packages/codex-app-server-wrapper/src/thread-observation.mjs).
  It unions objective-owner references and verified plan-context records with
  existing model reasoning rows, deduplicated by hashed thread reference. The
  latest plan event sequence wins independently of model-turn completion.
- New `retained-state` rows have null model epoch, admission checkpoint, frontier,
  frontier sequence, completion and recovery-turn reference. They require an
  actual retained owner or plan record. Existing model phases take precedence;
  retained objective counts are not added to ongoing-turn counts. Paging remains
 32 rows, authenticated reads128KiB, and freshness/timeouts unchanged.
- Optional `are.objective-interpretation-observation/v1` carries only source,
  binding/status, state/resolution/checkpoint digests, transition, authority and
  its observation digest. The closed Node validator checks the material digest;
  both projection and [authenticated reader](../../../packages/codex-app-server-wrapper/src/thread-observation-client.mjs)
  bind observed interpretation to the same objective state/owner. Unsupported,
  disabled, no-records and unavailable are not invented observations.
- [Rust](../src-tauri/src/main.rs) validates retained-row nullability and the
  closed interpretation shape/state binding before browser delivery. Its
  production projection is still the same function used by the explicit native
  join probe. The [UI](../ui/app.js) validates the same phase/binding boundary.
  Interpretation checkpoint evidence is separate from model protocol receipts;
  stale/incompatible reads withdraw current interpretation claims.

## Minimal display and claim limits

The first row labels retained state as having no observed model admission and
shows compact `Retained plan declaration` counts. Its evidence disclosure holds
the full caveat: declared status is not independently verified product
completion, and source verification is unavailable at read. This replaces the
overstrong `Checkpointed plan` label; a plan context digest alone is not a
matched interpretation/admission checkpoint or current-source verification.

An initial browser check found that placing the whole caveat in the first row
pushed plan progress below the340px-wide first viewport. The caveat moved into
the existing disclosure; the same viewport assertion was retained. The browser
phase uses the existing uppercase CSS, so the test compares displayed meaning
case-insensitively rather than assuming untransformed text.

This does not inventory arbitrary native Desktop chats, unresolved first prompts
without a retained record, the latest rejected attempt, or a separately selected
plan that has not been recorded by the owning runtime. Older model history is
not recreated from objective state. Counts remain declarations, not proof that
the latest source files still match. Native socket/AppHandle/WebView acceptance
is separate from browser tests with simulated Tauri transport.

## Evidence

- Actual production wrapper preflight refusal: zero forwarded model requests;
  one retained interpretation row; null model epoch/checkpoint/frontier/completion.
- Owner tests: exact latest checkpoint and restart, no observation writes,
  private-content exclusion, competing-owner/disabled handling, and refusal of
  absent/model-kind/different-head/different-epoch checkpoints.
- Projection tests: latest plan-only head, no invented model phase, precedence
  when a real active turn exists, exact objective binding, closed/private-field
  refusal and authenticated loopback retained-row read. Mixed model facts fail.
- Rich32-row authenticated paging includes interpretation plus objective and
  feedback summaries within the unchanged128KiB ceiling; no silent omission.
- Final owner/projection/UI focused suite:125/125. Full wrapper:939 passed,
 29 skipped,968 declared, zero failed. Default Rust suite:20 normal assertions
  and one explicitly ignored join probe; skips are not qualification.
- Existing native Codex0.162 managed join passes28 checks across four actual
  active/completed/restarted/interrupted stages, zero external model calls.
  This regresses the joined model-thread path; it is not an installed retained-
  refusal browser demonstration. The new refusal case uses the production
  wrapper without launching a native model.
- The successor DSH manifests repin exactly five changed shared-wrapper sources
  each, with no new import edges. Direct pin/literal-import verification and
  disposable graph/Host checks are recorded in the ledger.

## Run bounded source tests

```bash
node --test implementation/agent-reasoning-engine/packages/codex-app-server-wrapper/test/objective-lifecycle.test.mjs implementation/agent-reasoning-engine/packages/codex-app-server-wrapper/test/thread-observation.test.mjs implementation/agent-reasoning-engine/apps/desktop-companion/ui/dashboard.test.mjs
tools/toolchain/run-desktop cargo test --offline --locked -j 2 --manifest-path implementation/agent-reasoning-engine/apps/desktop-companion/src-tauri/Cargo.toml
```

Browser probes require explicitly selected existing browser tools. No runtime
defaults, profiles, installer, live session, provider account or frozen plan is
changed by these source tests. Only private test fixtures own their cleanup.

## Open Questions

Continue complete Codex plan-head parity including finite read-time source
verification, unresolved/interpretation-refused first requests, and an actual
retained-only native-client-to-browser join. All seven real-data journeys, DSH
parity, installed Linux/Windows artifacts, native accessibility, interpreter/
Observe startup, operational Evolution, recovery/resources and final security
remain with existing owners. Stock Desktop is separately qualified; activation
and publication are separate. This increment completes no whole task/milestone.
