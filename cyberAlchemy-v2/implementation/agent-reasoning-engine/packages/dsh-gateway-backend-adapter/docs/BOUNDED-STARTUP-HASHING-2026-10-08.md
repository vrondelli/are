# Bounded dependency hashing at DSH startup

Date: 2026-10-08. Source-construction evidence; authority effect none.
Parent: [whole finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md)
and [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md).
This is one R/O construction unit, not a new parent plan or release qualification.

## Finding and change

Snapshot126 preserved a failed fresh-Host readiness check, followed by a passing
unchanged-source rerun. This investigation measured the real startup verifier
without starting a provider or reading user journals:

| Existing step | Measured time |
| --- | --- |
| Production Host module import | 447.571889ms |
| Source-pin verification | 1471.579561ms |
| Literal local import closure | 755.253077ms |
| Full installed-package verification, serial | 48020.19568ms |

A separate in-memory CPU profile split package inventory7209.925994ms and content
hashing29488.535382ms. Its largest sampled category was idle; filesystem lstat,
open/read/close operations were prominent. This established a costly serialized
filesystem pass, not the exact cause of the historical readiness timeout. No
profiler port was opened and no profile file or dependency cache was written.

The verifier now uses a fixed four-worker pool, with one reusable read buffer per
worker, at most1MiB each and4MiB total. Workers process the existing inventory;
completion order cannot alter the tree rows or final canonical digest. Each
existing regular-file type/size/executable precheck, content hash and postcheck
remains. Inventory counts, symlink/special-file rejection, runtime/source pins and
static import closure remain. There is no trusted filesystem cache, reduced
hash coverage, unbounded Promise fan-out, extra configuration knob or timeout
increase. Default/off and opt-in Observe policies are unchanged.

On the first failure, no additional files are scheduled. Already in-flight reads
settle and their existing finally blocks close descriptors before rejection.
The original failure is preserved. Hash workers reuse four buffers across package
trees, not four new buffers for every file. The bounded memory trade-off is up
to3MiB more hashing buffers during startup than the old single-buffer pass;
it is not a whole-product memory measurement or accepted OS resource budget.

## Integrity and verification

All523 package instances,25509 files and224470900 bytes still verify to the exact
unchanged installed-package digest:

```text
924fe8d60574f53e5b78ce55d2b0f70f9f1ba014a6909cee5f3ef31e212db49a
```

The new full verification measured21184.423695ms while the separate graph suite
was active. These are local timing samples, not a controlled benchmark, cold-cache
comparison, accepted startup SLA or cross-OS resource result.

| Check | Result |
| --- | --- |
| New pool/parity and failure-drain tests | Two behavioral RED failures (one serial worker vs required four), then2/2 PASS |
| Complete graph suite |10/10, no skips/failures;109267.987287ms total |
| Graph suite disposable Host journeys | Positive13667.355265ms; independent unauthorized-registration refusal11958.144125ms |
| Dashboard plus Observe guard |95/95, no skips/failures;1166.8497ms total |
| Finishing baseline suite |36/36, no skips/failures;535.215015ms total |
| DSH Observe/restart → actual Rust → Chromium, first run |1/1,51 checks/nine stages;97038.421958ms test /97583.110328ms total |
| Same exact native journey, serial repeat |1/1,51 checks/nine stages;90460.502809ms test /90982.43277ms total |
| All three current manifest pins/import closure | PASS355/363/362 pins;186/190/190 modules;570 local imports each |

The pool tests observe exactly four concurrent callbacks and four distinct reused
buffers. They compare resulting rows and canonical digest to an independently
serially read synthetic tree. A deliberate first-callback failure holds the other
three in flight, verifies no fifth read starts, then checks zero active reads on
rejection. Existing real-tree mismatch/count/version/digest, nested-package,
filesystem and hashing-bound negatives remain in the full suite. An initial
test draft imported a nonexistent public constant; the corrected tests assert
actual fixed-pool behavior without adding a new public API, and were RED before
the implementation change.

Both passing native Observe journeys retain all35 obligations/11 decisions/12
source references, uses a fresh Host after lost acknowledgement without
redispatching old work, preserves pending feedback across restart, then retracts
it. Both Hosts exercise verified/drift/restored read parity. The actual
authenticated owner feeds the unchanged production Rust projector and shipped
Chromium dashboard. Owner journal bytes remain unchanged during reads;
read-provider requests0, loopback fixed-response model requests3 per journey, external0,
lessons/applications0. Companion page errors are empty.

Tauri invoke transport is simulated: no installed native WebView/AppHandle/GUI
claim. The native case, UI, Rust and shared browser helper are unchanged from126.
Current successful timing is lower than the historical239914.344459ms rerun,
but the earlier failed readiness result remains historical evidence. Neither
timing nor successful repetition proves its original cause or deterministic
restart behavior across machines, long journals, load or failure conditions.

## Source projection and reproduction

Exactly seven write paths: verifier, its existing tests, three graph manifests,
this evidence document and the completion ledger. Source identities:

- src/dsh-graph-manifest.mjs:57126 bytes, SHA256
  d957cc888e261fdfceee753ce969714953e9a9603aa3d24ed16acb5ccc3a35a6.
- test/dsh-graph-manifest.test.mjs:25016 bytes, SHA256
  04f9009364d36e6bdea1f672dc1f298d6817ef09cb4a9bf82860712b8bc68383.

Each manifest changed only these two pins' byte/hash fields and its material
digest. Restoring both exact prior pin rows reproduces each prior material
digest, proving no unrelated manifest field changed in this unit. New materials:

- Read-only:49e4de74f9cab622e4fc160b573795ee60bb6d540e92b5cc85b4e4618f2649a0.
- Owned canary:cefc2d0d2e4458102dc2dba0c10eb665b61938c0e13a6a9381465e5945c2ee99.
- Owned:198cd6d5726e68ffbc6674f0e26caa35d30e242b60c0bbf0c86654e015e0c3bc.

Structural graph evidence alone does not establish serving callbacks or control.
Candidate finishing inspection remains PASS/product_qualified:false,40 reads,
35/11, all12 frozen source hashes matching and five OPEN milestones. Declared
source digest4e5a8aa0076fa9ee058c8d15d81bfc3a679d7a52913dcf1b34ff5bf5d285699b.
No profile, release choice, parent selection or frozen source changed.

From the root, reuse the repository desktop toolchain and existing installed
Playwright/Chromium, setting ARE_PLAYWRIGHT_ROOT, ARE_CHROMIUM and LD_LIBRARY_PATH:

```bash
node --test implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter/test/dsh-graph-manifest.test.mjs
ARE_DSH_COMPANION_BROWSER_JOIN=1 node --test --test-name-pattern='with native Observe feedback across restart and retraction' implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter/test/web-host-owned-native-turn.test.mjs
node --test implementation/agent-reasoning-engine/test/finishing-baseline.test.mjs
```

Task-session/context-builder kept the complete roadmap while selecting this
causal startup-cost unit; Playwright reused the existing owner→Rust→browser
harness. Native-inline construction under prior implement-all/CAV2-D65, no
subagent/delegation. No commit/push, installed GUI/installer, new Desktop chat or
message, live activation, paid provider, user-state changes or broad cleanup.
Disposable test resources alone are closed/removed. Unrelated dirty work remains.

## Open Questions

The ledger/whole roadmap own the remaining release conditions: stage-specific
startup/restart diagnostics and qualification under load/retained-state sizes;
installed Linux/Windows lifecycle and numeric whole-product budgets; all seven
real-data/native/assistive-technology journeys; semantic interpretation/rejection,
multi-adapter/Agent behavior, operational Evolution validators/admission,
continuity failure/recovery, retention/rollback, owner moves/imports/live policy
and delivery. The four-buffer bound is not total memory or CPU qualification.
First release uses ARE-owned controlled Codex; stock Desktop remains separate.
Observe selected/inactive, security last, Q qualification/A activation separate.
All five milestones and the full goal remain open.
