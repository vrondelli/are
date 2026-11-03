# Observe owner feedback: Companion construction witness

Date: 2026-10-08. Source construction only; authority effect none.
Parent scope and unresolved work remain in the
[finishing ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md)
and [whole UI plan](WHOLE-UI-IMPLEMENTATION-PLAN.md).

## Outcome and boundary

Threads and Evolution now explain the actual owner mode instead of displaying
only its technical name. Observe says “records only; lesson reuse paused”; off
says “lesson reuse paused”; apply-scoped says “reviewed scoped reuse allowed”.
The latter is permission within that mode, not evidence that an application
occurred. Historical lesson/application counts do not mean reuse is enabled
now. A supported owner with no records still shows its known policy; an absent,
unavailable, malformed or stale owner does not imply disabled or empty learning.

The user-selected first-release default is Observe. The existing release-choice
record remains unchanged and inactive. No learning policy or live session was
activated. No new feedback endpoint, owner journal, runtime mirror, operational
control, Evolution worker or Rust production protocol was introduced.

## Actual vertical proof

Each disposable native Host's authenticated production observation client reads
its real owner. The shared optional test observer executes the compiled
Companion's existing Rust projection probe, then delivers that exact projection
to the shipped dashboard in headless Chromium. Only Tauri invoke transport is
simulated. The projection, owner reads and DOM are real; an installed
WebView/AppHandle/GUI transport is not tested by this witness.

| Source | Real owner journey | Browser checks | Local model calls |
| --- | --- | --- | --- |
| Controlled Codex 0.162.0-alpha.2 | completed → pending → fresh Host/rejoined pending → dismissed → continued | 31, five stages | 2 |
| Pinned DSH Web Host | active → verified/drift/restored → pending → fresh Host verified/drift/restored → retracted | 51, nine stages | 3 |

All model responses come from a loopback fixed-response provider; zero external
provider calls. Observe retains zero lessons and zero dispatched/evaluated
applications in these journeys. Every stage retains all35 finishing obligations
and11 open decisions. Codex retains12 declared sources. DSH verifies12 private
source copies, showing deliberate copy drift as unverified-at-read and recovery
as verified-at-read; those reads do not rewrite the retained plan.

Both browser journeys assert exact owner mode/counts/provenance in Threads and
Evolution, narrow340px layout, keyboard opening of the outer feedback disclosure
and (Codex) nested owner evidence, and zero Companion page errors. DSH feedback
remains independent of the unconfigured gateway-thread owner source.

Synthetic negative derivatives of actual reads test private feedback fields,
unknown modes and missing owner checkpoints through production Rust refusal.
Expired reads and transport loss remove current counts; loss never becomes
“zero pending”. A new authenticated owner read restores the view. Exact private
owner-journal bytes and model-call counts remain unchanged across the read-only
joins. Sources and the compiled projection executable are held unchanged for
each complete witness. These tests do not infer hidden model reasoning,
Evolution cycle admission, lesson quality or global feedback totals.

## Reproduction

Reuse the repository desktop toolchain and the installed Chromium/Playwright
paths; do not install a temporary compiler/browser to manufacture a pass.
Set ARE_PLAYWRIGHT_ROOT, ARE_CHROMIUM and the browser's required LD_LIBRARY_PATH.
Then, from the repository root:

```bash
ARE_OBSERVE_COMPANION_BROWSER_JOIN=1 node --test implementation/agent-reasoning-engine/packages/codex-app-server-wrapper/test/owned-observe-browser.test.mjs
ARE_DSH_COMPANION_BROWSER_JOIN=1 node --test --test-name-pattern='with native Observe feedback across restart and retraction' implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter/test/web-host-owned-native-turn.test.mjs
node --test implementation/agent-reasoning-engine/apps/desktop-companion/scripts/test-observe-owner-browser.test.mjs implementation/agent-reasoning-engine/apps/desktop-companion/ui/dashboard.test.mjs
```

Join flags require the explicit value1. The helper uses
tools/toolchain/run-desktop cargo test --offline --locked to build the existing
Rust probe executable. Hosts, observation tokens, browser servers and loopback
providers are disposable/private. Test cleanup closes only their own resources
and removes their uniquely created test directories. No native GUI is launched.

## Verification and identity

- Dashboard/guard:93/93,0 skips/failures,594.374763ms (90 dashboard +3 guard).
- Rust:21 passed,2 intentionally ignored explicit stdin probes. Both ignored
  probes are exercised separately by their actual-owner browser joins.
- Finishing baseline suite:36/36,0 skips/failures,282.060462ms.
- Codex actual join:1/1,0 skips/failures,34570.576058ms test time.
- DSH actual join:1/1,0 skips/failures,132819.816608ms test time.
- Three DSH manifest pin/closure verifiers pass. Only the native case's
  byte-count/hash row and each material digest changed; restoring that old row
  reproduces the prior full manifest digest. No mandatory Companion import was
  added to the standalone DSH graph.
- Candidate baseline PASS remains structural only: product_qualified false,
  35 obligations/11 decisions/40 source reads, all12 frozen hashes matching,
  five milestones OPEN. Declared source digest
  ed1c8c83994acd0345c5de8d857c4c6de85af7fa64b346854cb6d7f20276d506.

Exact shared source identities used by both successful joins:

- ui/app.js:177672 bytes, SHA256
  721fc7692a55a2545390f29bcc17b6b78a371e1daef0449c6012d81f7d072bce.
- scripts/test-observe-owner-browser.mjs:16989 bytes, SHA256
  0d54081971b658ccc584874a95c82dedda7b5d9b7e20dc1e70e25bdc3555a499.
- Rust source unchanged:SHA256
  23d8d462ff28d22356cba4f8b939b8b12f2f5ad88f697b0acbec72f6b87a2102.
- Compiled existing test executable:SHA256
  0c7ffc6d974d73da76df8d55df2023fad3e93afa5e18867a2819a8500bb5d6bc.
- CSS and dashboard HTML retain their previous SHA256 identities
  78d00b6d52c54afab52f35aa740a3930dd8e30505fd145fd3a4f6fac5ba709a2
  and3d65291418aee556cbb48eab47a96a7b6a672107d1b04e983ce696c382c5949e.

Initial browser runs failed on test assumptions: a hidden Threads badge was
expected visible in Evolution; nested keyboard evidence was targeted while its
outer disclosure remained collapsed. The harness now verifies source state
independently of panel visibility and opens the real outer disclosure first.
No production disclosure behavior or refusal boundary was weakened. Codex
restart polling can return the expected409 Rejoin conflict; that HTTP/console
diagnostic is not mislabeled as zero console errors. Companion page errors are
zero in both successful joins.

Task-session/context-builder kept the whole roadmap present while restricting
this source unit to existing owner→projection→UI integration. Playwright extended
the existing real-browser Node harness. No subagent or runtime delegation.

## Open Questions

The ledger owns installed native transport and seven-destination product
acceptance, concrete Windows/Linux lifecycle/accessibility/resource budgets,
multi-adapter/multi-Agent behavior, semantic interpreter/rejection UX,
operational Evolution admission and real validators, owner import/move binding,
recovery/retention/rollback and delivery. First release uses the ARE-owned
controlled client; stock Desktop stays separately qualified. Security is last;
Q qualification and A activation remain separate. No complete milestone, live
activation, Candidate020 replacement, commit/push or installed UI claim follows
from this source witness.
