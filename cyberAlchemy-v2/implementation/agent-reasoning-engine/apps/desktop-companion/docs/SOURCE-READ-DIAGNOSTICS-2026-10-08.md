# Companion source-read diagnostics: construction evidence

Date: 2026-10-08. Bounded source implementation; authority effect none.
Parent scope remains the [finishing ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md)
and [whole UI plan](WHOLE-UI-IMPLEMENTATION-PLAN.md). This presentation catalogue
does not redefine runtime contracts or canonical authority.

## Outcome

Evidence now explains why each of its six independent reads failed, where a
supported boundary code exists. Plain meaning and a safe next step appear first;
the exact technical code stays in a keyboard-accessible, initially collapsed
disclosure. Product, gateway path, gateway threads, decisions, Evolution ledger
and candidate inbox keep their own status. A product PASS does not turn another
source's unavailable reading into healthy service state.

The closed catalogue accepts exact source-family codes, four shared Companion
read codes, and three exact existing product error messages. It does not extract
codes from arbitrary messages or show raw paths, tokens, private payloads or
unknown error text. Unknown failures receive a static explanation: no classified
reason returned; raw details withheld. This is a bounded presentation check,
not whole-product security qualification or proof that every diagnostic surface
is private-field safe.

| Read source | Supported family |
| --- | --- |
| Product | runtime missing, unavailable, incompatible/stale observation, diagnostic timeout |
| Gateway path | not configured, runtime missing, unavailable, incompatible/stale observation |
| Gateway threads | gateway-path family plus source/page change |
| Decisions | gateway-path family plus source change |
| Evolution ledger | runtime missing, unavailable, incompatible/stale observation, invalid explicit root |
| Candidate inbox | Evolution runtime missing; inbox not configured, unavailable, incompatible or stale |

The shared codes are `companion.read-timed-out`, `companion.read-still-pending`,
`companion.read-unavailable` and `companion.read-command-invalid`. The exact
product aliases are `ARE diagnostic timed out`, `Incompatible ARE snapshot.`
and `Open this dashboard through the ARE desktop companion.`. Their technical
display is respectively product diagnostic timeout, incompatible product
observation and unavailable Companion read connection. Runtime families and
wire schemas are unchanged.

## User journey and failure semantics

1. A read fails: withdraw current claims using the existing source rules, explain
   the bounded failure, and optionally inspect its technical code in Evidence.
2. Refresh starts: previous failure remains explicitly **last attempt**, while
   the new observation is pending. Earlier failure is not current service health.
3. A new read succeeds: remove the failure text and close/reset its disclosure.
   If focus was inside the disappearing disclosure, return to that exact issue
   card; other source updates do not steal focus.

At most one content-free failure is held for each of the six sources, in memory
only. Existing native read deadlines and one-unresolved-read-per-command behavior
remain. Timeout does not claim cancellation, stopped service, safe redispatch or
successful retry. Refresh rereads observations; Start fresh replaces a changed
bounded thread page. Neither retries model work, authorizes an effect, changes a
configured root, repairs a journal, admits an Evolution cycle or activates ARE.

Appearance no longer echoes arbitrary native errors. A skin or placement failure
says the change could not be confirmed and asks the user to reopen Companion to
check the saved choice before trying again. It does **not** guarantee rollback
or unchanged saved preferences: native persistence can succeed before an event
or window update fails. These remain local Companion preferences, not ARE policy.
Successful confirmation still uses the existing skin/placement flow.

## Verification

| Check | Current result |
| --- | --- |
| Dashboard, Observe guard and finishing baseline suites | 131/131; 92+3+36; no failures/skips; 1586.564498ms |
| Seven-destination Chromium fixture journey | PASS; 254 checks; page errors empty |
| Native Rust regular suite | 21 passed; two explicitly ignored stdin probes, separately exercised by native owner joins |
| Controlled Codex Observe → production Rust → Chromium | 1/1; five stages, 31 checks; 74286.385465ms test / 74872.728873ms total |
| DSH Observe → production Rust → Chromium, unchanged-source rerun | 1/1; nine stages, 51 checks; 239914.344459ms test / 240541.996104ms total |
| Three DSH graph pin/closure verifiers | PASS; 355/363/362 pins, 186/190/190 modules, 570 local imports each |

The browser fixture covers six-source error explanations, collapsed keyboard
disclosures, 340px layout, independent product health, successful recovery/focus,
pending refresh with a clearly historical failure, unknown-message withholding
and Appearance failure then confirmed success. Native owner joins use real
authenticated observation reads and the actual compiled Rust projector, then
render the shipped dashboard in Chromium. Tauri invoke transport is simulated;
these are not installed WebView/AppHandle/GUI witnesses. The successful joins
retain all35 obligations/11 decisions/12 source references, exact journal bytes,
zero model calls from observation reads and zero lesson applications. Their
fixed-response providers make two Codex and three DSH loopback model calls;
external provider requests are zero.

The first DSH recheck **failed**, despite passing first-Host observation/source
drift/recovery checks: its fresh Host did not publish `ready` within the existing
120-second startup boundary. Test time269557.765571ms, total270218.709854ms;
one failure, no skips. No fatal diagnostic identified the cause. The same exact
case then passed serially without source, profile, timeout or assertion changes.
That successful rerun does not erase the failure or establish deterministic
restart readiness. Restart latency/diagnostic reliability remains open. Available
disk/memory and kernel checks did not establish an exhaustion cause; no guessed
root cause or timeout increase was applied.

The two new dashboard tests were first RED, then passed after implementation.
The extended browser's first pending-refresh assertion failed because the test
fixture held reads only in its pagination mode. Moving that existing test hold
before mode dispatch corrected the fixture; no production refusal or retry
boundary was weakened. Only the terminal successful complete runs count as
passes. All test-owned Hosts/browsers/providers are closed; private fixture
directories are disposable test resources, not retained user/rollback state.

## Reproduction and identities

Use the existing repository desktop toolchain and installed Playwright/Chromium;
do not install a compiler/browser to manufacture a pass. Set `ARE_PLAYWRIGHT_ROOT`,
`ARE_CHROMIUM` and the browser's required `LD_LIBRARY_PATH`, then run from the root:

```bash
node --test implementation/agent-reasoning-engine/apps/desktop-companion/ui/dashboard.test.mjs implementation/agent-reasoning-engine/apps/desktop-companion/scripts/test-observe-owner-browser.test.mjs implementation/agent-reasoning-engine/test/finishing-baseline.test.mjs
node implementation/agent-reasoning-engine/apps/desktop-companion/scripts/test-navigation-browser.mjs
ARE_OBSERVE_COMPANION_BROWSER_JOIN=1 node --test implementation/agent-reasoning-engine/packages/codex-app-server-wrapper/test/owned-observe-browser.test.mjs
ARE_DSH_COMPANION_BROWSER_JOIN=1 node --test --test-name-pattern='with native Observe feedback across restart and retraction' implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter/test/web-host-owned-native-turn.test.mjs
```

Production identities held through both successful native witnesses:

- ui/app.js:185515 bytes, SHA256
  7d484684bf9b362db08065bebf526514318d6619a932bff3a26d57b31de16151.
- ui/app.css:33958 bytes, SHA256
  c70109293d67029abd7bc71bb8d9df32d4f528342b4bd56c4477d884def5c52f.
- ui/dashboard.html:39271 bytes, SHA256
  fc7fdcde406b28f6b7eec259da2e4d9f3ee4159339c40b2786264fdaef5979ce.
- Rust source unchanged:SHA256
  23d8d462ff28d22356cba4f8b939b8b12f2f5ad88f697b0acbec72f6b87a2102.
- Shared actual-owner browser helper unchanged:SHA256
  0d54081971b658ccc584874a95c82dedda7b5d9b7e20dc1e70e25bdc3555a499.
- Compiled existing Rust probe unchanged:SHA256
  0c7ffc6d974d73da76df8d55df2023fad3e93afa5e18867a2819a8500bb5d6bc.

No DSH manifests/pins, frozen release-choice/profile or source selection changed.
The structural candidate inspection remains `product_qualified:false`, with
40 reads, all12 frozen hashes matching and five OPEN milestones. Declared source
digest0c69fd0817afe5a8ede9980795a2d05bcce07584d1ca0b459eb6bd2293cc82b4.

Task-session/context-builder preserved the complete roadmap while restricting
this unit to seven authorized paths. Playwright extended the existing real-browser
harness. No subagent/delegation, commit/push, native GUI/installer launch, new
Desktop chat/message, live activation, paid provider, user-state mutation or broad
cleanup. Concurrent Auth/compiler/router/benchmark work is preserved.

## Open Questions

The [ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#open-questions)
and [finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md)
own the full remaining work: reliable native Host startup/restart diagnostics;
installed transport and complete seven-destination acceptance; Windows/Linux
lifecycle, physical keyboard/screen-reader and numerical resource evidence;
semantic interpretation/rejection UX; multi-adapter/Agent behavior; operational
Evolution admission/validators; continuity failure/recovery, retention/rollback,
owner moves/imports/live policy refresh and delivery. First release qualifies the
ARE-owned controlled Codex client, not stock Desktop. Observe stays selected but
inactive. Security remains last; Q qualification and A activation stay separate.
No milestone or whole-product completion follows from these source passes.
