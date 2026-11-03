# Explicit Observe Host startup and native feedback witness

Date: 2026-10-08. Status: source construction and disposable Linux witnesses,
not installed-product qualification or activation.

## Outcome

The normal DSH Host launcher can now select `--learning-mode observe`.
Previously only private test configuration reached the learning owner. The
installation default stays disabled (`off`); this does not change the separately
recorded first-release default choice of Observe or activate the current install.

The option accepts only `off` and `observe`. Duplicates, missing values,
applying mode, invalid spelling and invalid direct preflight values are refused.
Canonical workspace/principal digests produce the same single local Host
participant as actual native Agent ownership. Browser clients are not promoted
to separate owners. The selected configuration reaches the existing private
gateway process; no new learning endpoint or second writer is introduced.

An enabled DSH learning owner refuses a recovered mode different from its
selected mode before writing learning records. It never changes retained policy
to make startup pass. Core intentionally restores durable policy over a changed
default, and that Core behavior remains unchanged. A disabled Host may retain
historical state without making it current learning.

## Source and execution boundaries

Production: [Host launcher](../bin/are-dsh-web-host.mjs), especially
`parseDshWebHostArgs`, `buildDshWebHostLearningConfiguration`,
`preflightDshWebHost` and `runDshWebHost`;
[learning owner](../src/web-owned-learning.mjs),
`createDshOwnedLearningRuntime`. The existing
[Host owner](../src/web-host-owner.mjs) remains the participant authority.

Tests: [CLI lifecycle](../test/web-host-cli.test.mjs),
[private owner/worker](../test/web-owned-preparation.test.mjs),
[native conversation](../test/web-host-owned-native-turn.test.mjs) and its
[actual Host fixture](../test/fixtures/web-host-owned-graph-probe.mjs).
Observe in that native fixture calls the production configuration builder.
Existing applying-mode fixtures retain their explicitly selected configuration.

The native matrix now has fourteen variants; this unit ran the new Observe
variant and both existing applying-mode variants, not the entire matrix.

Exact eleven-file source scope: two production files, four existing tests/fixture
files, three narrowly repinned manifests, this note and the completion ledger.
Prior explicit implement-all authorization/CAV2-D65 permits this construction,
not profile activation. No installer, installed GUI, external/paid provider,
new desktop chat, publication or broad cleanup was selected. Unrelated dirty
Auth/compiler/router/benchmark work is preserved.

Final route `CA2-ROUTE-IMPLEMENT`:
receipt `95b1f4bc8478af890e718618584d388c7b87d6c337a4472a2ac0cceeb9618b52`;
context result
`c30e63766f0c55b40f97f81b76b39f687b7736bf1a9649d4ba220e826fc9fa34`;
effect result
`70ace15afbb92ec016b7a0e3c6d1b05da8f86c029bf0f90a9ddf85958b39dea0`.
The effect is an admissible owner gate, grants no effects, and honors existing
exact source-construction authorization.

## Actual native Observe evidence

Three authenticated Web/native no-tool turns use a local fixed-response
provider, with zero external provider calls. This is real Host/Agent/session/
gateway execution, not a fake owner summary or generic model-quality result.

After the first answered turn, native human feedback is retained as pending.
An exact review and its repeated delivery are refused with
`learning.feedback-policy-not-applying`, without changing objective-journal
bytes. The note text does not enter the content-free learning ledger or owner
observation.

After lost acknowledgement and owning release, a fresh Host resumes the same
conversation at generation two. Pending feedback remains one; retained lessons,
dispatched applications and evaluated applications remain zero. Repeated review
still refuses without duplicating durable records. The old prompt is not
redispatched.

Observe deliberately omits `objective.learning_context`: no lesson-injection
instructions are emitted for any of the three model requests. Native deletion
retires the exact pending source; the third new turn still has no lesson context.
History is preserved, not erased. Final pending feedback and application counts
are zero.

All thirty-five parent obligations, eleven open decisions and twelve frozen
sources remain. Actual first/fresh-Host source reads pass verified -> drifted ->
restored parity, without gateway/objective writes or additional provider calls.
Reported first/resumed context sizes are 30,429/30,521 bytes; every provider
request is asserted within the unchanged 32,768-byte ceiling.

The configured interpreter in this private native witness supports known test
wording; it is not general semantic-interpreter qualification. Applying-mode
regressions separately exercise reviewed reuse/retraction, but do not enable it
in the production launcher or the Observe release choice.

## Terminal validation

| Witness | Result and limit |
| --- | --- |
| Production CLI, default disabled and explicit Observe | 5/5, 0 skipped/failed, 152881.566837ms; authenticated create/read, owning stop, release-index fresh restart, zero model calls |
| Narrow preflight/identity/mode checks | 6/6, 828.944967ms after source fixes |
| Private worker mode-refusal/restart | Combined four owner-mode checks plus real process refusal: 5/5, 1923.52568ms; both journals unchanged and reusable |
| Actual native Observe finishing35 | 1/1, 82998.654967ms total; three local fixed-response requests, zero external; full feedback/restart/source/retraction checks |
| Recovery and both applying-mode native journeys, serial held-source window | 3/3, 292066.146602ms; independent repair 133361.413412ms, parent30 71007.323148ms, finishing35 87263.34802ms |
| Focused Core learning/managed-plan/finishing | 87/87, 0 skipped/failed, 2391.623435ms; includes unchanged durable-policy semantics |
| Seven-destination dashboard regressions | 89/89, 0 skipped/failed, 630.398218ms; no installed GUI or new actual Observe browser join claimed |
| Final installed DSH graph/tree/restricted disposable Host | 8/8, 0 skipped/failed, 96290.075561ms; complete source/package-tree and bounded graph/drift checks |
| Three final manifests and static closure | 355/363/362 pins; 186/190/190 modules, 570 literal local imports each; 2858560/2860851/2860851 source bytes; narrow six-row delta reconstructs snapshot121 material |

Counts overlap; do not sum them into a product qualification total. CLI runs
preceded the later native-only fixture repins; production launch/owner source
identities remained unchanged. No final installed/composed release is claimed.

The final serial native source window was unchanged:
`6299d1c561a6a7e679969a70fce067553214dfb7a935abc3039763fdf1e0667c`.

From the repository root, reproduce the two launcher modes with:

```sh
node --test --test-concurrency=1 implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter/test/web-host-cli.test.mjs
```

Select only the actual Observe conversation with:

```sh
node --test --test-name-pattern='native Observe feedback across restart and retraction$' implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter/test/web-host-owned-native-turn.test.mjs
```

Keep pinned source/manifests unchanged while these tests run. Do not select
optional GUI probes; the witnesses here did not launch an installed Companion.

### Failures retained

Five new tests first reproduced missing launcher mode and missing owner-mode
refusal. Source fixes made them pass. The worker refusal test initially assumed
an untouched gateway had a physical file; its fixture now appends an explicit
test-owned session before checking exact bytes. No production storage behavior
was changed for that test.

A CLI smoke handle lost its terminal result; a bounded process inspection found
no matching test/Host still running before retry. The missing result is not
counted as a pass.

The first native Observe run failed after fresh resume because the test assumed
an empty lesson view. Actual production projection omits that field in Observe.
The corrected test asserts absence, preserving production behavior.

The initial seven-file DSH regression run declared159:158 passed,1 failed,
236189.549401ms. The native recovery test saw an exit instead of its expected
fatal receipt during a window that overlapped this unit's native source/pin
edits. That output did not retain a failure reason, so an exact cause is not
claimed. With sources held unchanged, its complete independent repair,
released resume, scoped reuse/retraction and unreleased-writer refusal all
passed. Neither its failure assertion nor production admission was weakened.
This is a scoped rerun, not a claim that all159 were rerun green.

The static-pin diagnostic initially passed a manifest rather than its
`source_pins` array. Corrected calls use the exported contract and pass;
no verifier change was needed.

## Final source identities

| Adapter-relative source | Bytes | SHA-256 |
| --- | ---: | --- |
| `bin/are-dsh-web-host.mjs` | 19024 | `8ad95ccc5079d41847bae6fb283958dfa550aad69235a4a8938ec8aeb4bc32ab` |
| `src/web-owned-learning.mjs` | 29306 | `9960510159e3b1b32885f0ab0e38db95c501f4a920a60cba424a656c96b3bf36` |
| `test/web-host-cli.test.mjs` | 27688 | `de86b65f392c344491783d4c8994c522266e04c096b3db5f93f26ba7932095c1` |
| `test/web-owned-preparation.test.mjs` | 132593 | `380c32f91051722e468101b6e53fdfac3d7738d9a7d42fd8069c5bc176edc5dc` |
| `test/fixtures/web-host-owned-graph-probe.mjs` | 33953 | `3cb39f07446652f1eef80b1c29b37ecefcd44678c3c4c587ac5cf518aecfddcf` |
| `test/web-host-owned-native-turn.test.mjs` | 58147 | `cffa72837dce3209486c189d3be6e339c8831a5b5eccf7d73b5e9eece35c5f52` |
| `config/dsh-web-are-read-only-graph-manifest.v1.json` | 380383 | `6cd71fe8ae1659646e1257724b1ef4cd2235505a5d924a8ed481d231d1f8a343` |
| `config/dsh-web-are-host-owned-canary-graph-manifest.v1.json` | 385628 | `f72c285713294ed98f1329d96187482188ee483e2371ea728c00137638b2c465` |
| `config/dsh-web-are-host-owned-graph-manifest.v1.json` | 385004 | `5265c7a82186a04a56496daf8ea43b958f98444f78d8f1d4cb9a9d2209ca95fc` |

Final material digests: read-only
`0df71d31ab54e43be90a32cd159f2d38ec6c2472ba22f8eff7a07c1a29f6baa3`;
canary `6cea3538c7d3b07dc77283d884fde8cbdec1aa578c98d424a1de066536972d4a`;
owned `5345ad60e5695a50878767fe7273d4f370b98e31a0ef98104350a4945ba8806a`.

## Whole-plan preservation

The bounded finishing read passes forty reads/1526860 bytes, with
`product_qualified:false`; declared-source digest
`bbe672b9a4a1498db566698afef6f522d7fc2c53331dae43d23e59f947f25c63`.
All35/11/12 and five OPEN milestones remain. Frozen selection:
14079 bytes/`1992cf05805d22ac893efe5a81ae0cc0237fa8a717c253ef48b2044cea73c96a`.
Observe choice: unchanged2178 bytes/
`a31cd77f8e8534a1ad8707d919ebd2305ea49e1dd3a47c8ed7ac42a0d1352f20`,
unqualified, interpreter unselected, live activation unauthorized.

Companion JS, CSS, dashboard HTML and Rust retain snapshot121 identities.
No first-release client change, roadmap/frozen source rewrite, milestone
promotion, runtime default activation or full ARE completion is claimed.

## Open Questions

The [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#open-questions)
and [whole finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md)
own remaining work.

Next: prove corresponding controlled Codex Observe startup/continuity and
actual Observe feedback through the frontend projection/rendering boundary.
Keep installed native transport, physical/accessibility acceptance, all seven
real-data feature journeys, multiple Agents/adapters, semantic interpretation,
operational Evolution, recovery/resources and exact OS/version/composition/
delivery open. Final security, successor qualification and activation stay later.

