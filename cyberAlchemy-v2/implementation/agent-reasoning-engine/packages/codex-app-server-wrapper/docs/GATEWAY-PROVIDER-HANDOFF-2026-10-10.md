# Gateway provider handoff — source construction

Status: Snapshot233, 2026-10-10; offline construction evidence only. Full ARE finishing goal remains open. Parent: [whole finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md).

## Outcome and boundary

The real [gateway CLI](../bin/are-codex-gateway.mjs) now uses the exported [shared factory](../src/gateway-wrapper-factory.mjs). It replaces the inline builder, rather than adding a competing writer or entry point. Trusted in-process hosts can explicitly register five existing wrapper callbacks per declared consumer/lane: intent, correction, semantic input, objective and requirement seed.

This is a reusable construction seam, **not operational provider selection**. The CLI supplies no new bindings. No provider path/module loader, default interpreter, model-assisted provider, activation or external call was added. Registering a function neither verifies its implementation nor authorizes effects it might perform later. Existing gateway client authorization remains in place; defensive factory scoping does not authenticate a caller or sandbox callbacks.

Actual user approval175 covers source/offline work in wrapper, Companion, DSH adapter, semantic-input-runtime and completion ledger only. Pending context-basis-runtime proposal178 is not approved by continuing this independent work. No mutation of that owner, native Codex/DSH process, GUI, model/provider request, build, installer, install, release, publication or default promotion occurred.

## Implementation and preserved behavior

- Bindings require a Map of declared consumer IDs with exact lane and closed function-only provider keys. Unknown consumers, wrong lanes, arbitrary properties and non-functions refuse before wrapper construction.
- Registration captures callback references and configuration. Later mutation of the caller's Map/profile/learning/effect-root objects cannot retarget the captured inputs. Each wrapper receives a separate profile/learning clone.
- Owner-loaded decision and semantic profiles retain their original identity; JSON cloning would lose private owner verification. Context provider and callback function references are preserved.
- Existing lane purpose/window/request binding, per-consumer reasoning state, selected plan provider/source observer, managed Observe overlay, hosted input attestation and hosted effect options remain. No lesson application is newly enabled.
- Evolution uses a late intake getter because the CLI initializes the intake after gateway construction. The five registered provider callbacks are not called by registration/construction; the intake getter is deliberately read when constructing a wrapper.
- An absent module-port argument is omitted, preserving the wrapper's existing pure-JavaScript local module default. The CLI still passes its explicit port. An explicit supplied port is not replaced.

The frozen alpha2/alpha17 profiles and release/plan selections are unchanged. The actual CLI still requires its existing launch/catalog/continuity/managed-host checks. Its startup/readiness provider selection remains unfinished; this factory does not claim otherwise.

## Evidence and defects found

[Factory fixtures](../test/gateway-wrapper-factory.test.mjs) cover the actual CLI seam, closed/scoped bindings, callback/configuration capture, verified-profile identity, plan/Observe/late Evolution wiring, DSH attestation posture and the actual whole35 wrapper refusal. Initial six tests failed because the export/factory did not exist; after extraction all six passed. Adding the real wrapper caught an undefined module-port argument suppressing its local default; corrected by omitting an absent argument, not bypassing module admission.

[Portable bundle fixture](../test/repository-runtime-bundle.test.mjs) now imports the public factory from a copied standalone source distribution with original checkout reads forbidden. A constructor spy receives the exact owner-verified semantic profile; the copied semantic owner successfully selects its domain using that identity. No semantic provider is invoked by this construction proof. A copied source fixture is not a built/installed application or native consumer qualification.

The real factory/default wrapper fixture compiles and restores an explicitly enabled semantic/intent capsule, uses the complete managed plan and supplies pure local intent/requirement callbacks. The explicit intent runs once; semantic evidence is not evaluated because the unchanged 32,768-byte shared-budget guard refuses before dispatch. Observation retains all35 plan obligations/11 decisions; no reasoning epoch/model request is created. The independent full-feature Observe/fsync restart regression remains a negative budget test, not a positive complete journey.

### DSH source successor

The separate [provider233 review](../../dsh-gateway-backend-adapter/config/dsh-host-owned-successor-review-2026-10-10-provider233.candidate.json) retains all composition231 replacements/additions exactly, then replaces the index export pin and adds factory plus existing hosted-feedback-cue pins. The graph checker first found that newly reachable helper unpinned; its exact unchanged bytes were added explicitly. Frozen parent/default/previous reviews are not rewritten.

Actual verification: 401 source pins, 227 static modules, 670 literal local imports, 3,463,953 source bytes; 523 installed package instances, 25,509 files, 224,470,900 package bytes, 14 native files hashed. Zero output writes/downloads. Callback origin unproved, serving graph lock not established, qualification unqualified, authority effect none. Source manifest material digest: `0cae7d276116ca000223446580d3a31820df41b8967de8d7d43f89b1827f5cee`.

The DSH graph does not pin the CLI entry file. The factory-seam test, standalone source closure and the entry-file digest below separately bind that source claim; graph PASS does not qualify CLI launch behavior or select providers for DSH Host.

## Validation

- Factory: final 8/8 pass, zero failures/skips/cancellations, 3,231.635264 ms.
- Supporting offline suite: 82/83 pass, zero failures, one unavailable exact historical-native test skipped, 13,135.557963 ms. Includes seven earlier factory cases, portable bundle, managed plan/learning, hosted cues, intent, whole-feature refusal and finishing baseline; do not add overlapping counts.
- Reviewed DSH source suite: 27/29 pass, zero failures; two explicit native/copy opt-ins skipped, 123,019.996215 ms. No native flags enabled.
- Existing wrapper suite: 91/91 pass, zero failures/skips/cancellations, 105,889.590918 ms. Local module/semantic/completion/intent/recovery/effect fixtures only; no native backend or model launch.
- Distinct union of these executed cases: 201 pass, three skipped native cases, zero failures/cancellations (204 cases). Seven factory cases overlap the supporting suite; counted once. No broad product qualification follows from this union.
- Syntax and scoped whitespace checks pass. Actual finishing inspector: PASS/40 declared sources/35 obligations/11 decisions/five open milestones/product_qualified false. Structural PASS is not product completion.

## Exact source identities

- `packages/codex-app-server-wrapper/src/gateway-wrapper-factory.mjs`: 5687 bytes, SHA256 `5f4014c9ffea567c004accf76089c096c45a9605835ebe07a31527289da3d783`.
- `packages/codex-app-server-wrapper/index.mjs`: 8537 bytes, SHA256 `0f7efe4d584b05f1e1339596865b00650e3bbb0f29ccb6c845c31b37b60c701d`.
- `packages/codex-app-server-wrapper/bin/are-codex-gateway.mjs`: 29567 bytes, SHA256 `98e3c2b200a4cc88d271d9c581ac613494a68b19c8f0485a9a1deeb4ac880525`.
- `packages/dsh-gateway-backend-adapter/config/dsh-host-owned-successor-review-2026-10-10-provider233.candidate.json`: 11995 bytes, SHA256 `efb3525dae4bdd400a4250ae08b0a8414eb103f8228773ee5b27e9216835c4e4`.

## Next implementation dependencies

1. Actual approval of the context owner expansion, then bounded lossless owner projection, refresh/reuse/portability and real consumer/receipt integration under the unchanged cap.
2. Explicit operational provider selection and trusted host binding through actual owned Codex/DSH consumers; no ambient interpreter fallback or fabricated semantic verification.
3. Positive whole-feature intent/correction/completion/feedback/trust/Observe/supplied-evidence Evolution journeys, then exact successor graph reconciliation.
4. Separately authorized native writer/tools/history/config/recovery evidence, Linux/Windows artifacts, seven UI surfaces and resource/operations acceptance; security Q last and activation A separate.

These dependencies preserve the complete B-D-C-P-F-E-U-R-O-S-Q-A plan, all35/11/12, seven UI surfaces and five open milestones. Owned Codex first, stock Desktop separate, TUI retired, Observe inactive, supplied-evidence-first Evolution. This finite source unit closes no product milestone.

## Open Questions

- Which explicit startup selection and trusted ownership contract binds real interpreter/semantic callbacks to each operational consumer? The CLI currently selects none.
- Can the owner-supported lossless projection admit the complete wire context without changing the cap or removing requirements? Pending178 approval is owned by [packing decision](decisions/FULL-FEATURE-CONTEXT-PACKING-2026-10-10.md).
- Which joined positive journeys prove provider evaluation, durable completion/correction/feedback and evolution receipts rather than constructor forwarding or a safe refusal?
- What separately approved native/OS artifact evidence qualifies this exact source successor and its exclusive writer boundary?

The [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md) and parent roadmap own remaining acceptance questions.
