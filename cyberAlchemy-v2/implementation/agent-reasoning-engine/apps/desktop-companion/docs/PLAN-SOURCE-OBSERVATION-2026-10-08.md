# Read-time Codex plan source observation

Status: bounded source construction and disposable read-path evidence, 2026-10-08.
Authority effect: none. The [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#up-read-time-codex-plan-source-observation-snapshot-117)
owns full finishing scope and unresolved questions. All35 obligations,11 retained
decisions,12 frozen plan sources and five OPEN milestones remain. ARE-owned
controlled client first; Observe default selected, not activated.

## What changed

The [retained thread inventory](RETAINED-THREAD-HEADS-2026-10-08.md) showed plan
declarations but could not report whether their source bytes were still current.
The managed client already checks owner-selected sources before dispatch. Its
[plan provider](../../../packages/codex-app-server-wrapper/src/managed-plan-context.mjs)
now offers a separate process-local `observeSources` callback, selected by the
[gateway launcher](../../../packages/codex-app-server-wrapper/bin/are-codex-gateway.mjs).
It reuses the exact pinned selection reader, not browser-supplied file references.

The [gateway](../../../packages/codex-app-server-wrapper/src/gateway.mjs) creates
one fresh private read-context identity for each observation request. All its
consumer wrappers share that identity. The provider uses a WeakMap to share a
consistent source snapshot within this read only; the next read rechecks files,
even at the same timestamp. No TTL cache, filesystem watcher, background worker,
new dependency or durable record is introduced. A wrapper with no retained plan
does not call the source observer. A legacy/unconfigured owner remains supported.

The existing reader retains16KiB selection, at most16 source files,1MiB per file
and4MiB total source limits. It checks realpaths, rejects aliases/symlinks and
nonregular files, uses no-follow/nonblocking opens, and verifies the same file
descriptor's size/mtime/ctime/inode/device before and after reading. This is a
bounded per-file read witness, not an atomic multi-file filesystem transaction.
Reads are synchronous and bounded, not a measured installed resource budget.
Source or selection loss, replacement, drift or reader failure produces an
unverified observation. Dispatch retains its existing refusal behavior.

## Public contract and presentation

The [thread projection](../../../packages/codex-app-server-wrapper/src/thread-observation.mjs)
adds optional `plan_sources` with closed schema `are.plan-source-observation/v1`.
Its eight fields are schema version, `plan-owner` source, exact retained plan
context digest, status, declared source count, pinned selection digest or null,
`none` authority effect, and observation material digest. No source paths,
workspace paths, file bytes, prompts, requirements or raw identity are exposed.
Plans with absent owners get an explicit not-reported summary; threads without
retained plans get null. Legacy producers may omit this field.

| Status | Meaning | What it does not establish |
| --- | --- | --- |
| `verified-at-read` | Current pinned selection loaded successfully and every exact retained source digest matched the owner's bounded source map. | Product completion, source approval, model admission, installed qualification or continuing validity. |
| `unverified-at-read` | Owner read failed, or its snapshot could not verify the retained plan's sources. Counts remain declared. | Zero obligations, lost plan, safe retry or permission to bypass admission. |
| `not-reported` | This source does not provide an owner verification snapshot. | Verified sources or an operational failure. |

Node projection and the [authenticated reader](../../../packages/codex-app-server-wrapper/src/thread-observation-client.mjs)
verify closed fields, ranges, retained-plan binding and the material digest.
Status changes participate in the existing whole-snapshot digest; pagination
against an older source status is refused even when identities/counts are equal.
Full32 rich rows still fit the existing128KiB authenticated-read ceiling.

The production [Rust projection](../src-tauri/src/main.rs) and [dashboard](../ui/app.js)
check closed shape, ranges, status and retained-plan binding. They do not
independently recompute the Node observation material digest. The source label
and its bounded provenance live inside the existing per-thread evidence
disclosure, leaving the compact/narrow first view unchanged. Unverified sources
retain all declared progress counts. Pending, stale, incompatible or unavailable
thread reads show last-seen-only status and remove current source provenance.
An older source returning after refusal shows not reported, not cached success.

## Evidence and ceiling

- Provider/source/projection/candidate/UI focused suite:123/123,0 skipped.
- Full wrapper suite:944 passed,29 explicit skips,973 declared,0 failed.
- ARE root plus UI and DSH objective-owner binding suite:261/261 final serial
  rerun. The first overlapping wrapper/root run exposed a disappearing temporary
  test profile in product closure traversal; this concurrency gap remains open.
- Rust suite:20 passed,1 explicitly ignored join probe,21 declared. New
  assertions cover verified/unverified/unreported/absent, foreign plan binding,
  private fields, invalid count/status/digest shape and absent model receipts.
- Real Chromium navigation regression:206 checks,0 errors, including verified
  and unverified labels, retained counts, foreign-plan refusal, legacy recovery,
  source provenance withdrawal and unchanged340px overflow/first-view checks.
  Browser native transport is simulated; this is not installed WebView evidence.
- Existing actual managed client -> authenticated Node read -> production Rust
  projection -> real browser join:28 checks across active, completed, restarted
  and interrupted-objective stages,3 local fixed fixture calls,0 external calls.
  This is a current-source regression for existing joins, not a new dedicated
  source-status or retained-only native-join assertion. Its native browser
  transport is simulated and does not qualify an installed Companion.
- DSH disposable source-pinned graph and Host suite:9/9,0 skips. All three
  manifests pass source pin and literal-local static import closure checks;
  only the four changed shared-wrapper files in each graph were repinned.
  The managed Codex provider is not in the DSH import graph. Historical symbolic
  IDs remain unchanged; callback origin and serving graph lock remain unproved.

The ledger records exact final source identities, receipts, DSH graph repins and
terminal validation results. No live profile/installation, default activation,
current Desktop chat, external provider, publication, benchmark/archive state
or unrelated concurrent work was changed.

## Open Questions

The parent ledger owns remaining full-release work. In particular:

- Add a composed native/browser witness that explicitly asserts source status
  and source drift for retained-only states, not only independent layer checks.
- Unresolved/interpretation-refused first requests have no retained owner
  interpretation event today. They need a separate durable-state contract; this
  source summary does not invent them or include every Desktop chat.
- Product closure traversal can include concurrent disposable test files and
  then fail when they disappear. Serial rerun success is not concurrency repair.
- DSH keeps its own selected provider; shared source shapes are compatible, but
  this change does not add DSH read-time source verification or a serving lock.
- Complete all seven real-data UI journeys, Observe/interpreter startup,
  operational Evolution, recovery/resource budgets and installed OS delivery.
  Final security remains last; successor qualification and activation separate.
