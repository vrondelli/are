# Durable Codex thread intent and explicit control

Status: source construction candidate, 2026-10-10. Authority effect: none.
Parent: [whole finishing roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md).

## Scope and evidence boundary

This unit addresses Milestone 2 restart/correction requirements inside the already
authorized Codex wrapper and DSH source-review targets. It does not narrow the
whole B-D-C-P-F-E-U-R-O-S-Q-A / 35 obligations / 11 decisions / 12 frozen references /
seven UI surfaces / five OPEN milestones. No semantic-input-runtime source edit,
native Codex/DSH launch, provider/model request, GUI, build, installer, activation,
publication or default selection change is included. The one approved no-model
native run completed in Snapshot218; that approval is consumed.

## Reproduced gaps and implemented boundary

Seven initial pure-wrapper regressions failed against the existing source:
completed-thread intent disappeared after fsync restart; control left an
uncheckpointed tail; append/seal/checkpoint failures still replied success; and
generated successor intent was absent from the current thread view.

The wrapper now restores prepared intent in event order for completed, active
and pending turns. Contract integrity, exact RPC identity and the owning
before-model checkpoint are required. Rehydrating an older active turn does not
overwrite a newer explicit control. This restores prepared interpretation; it
does not establish host acceptance or redispatch anything.

An explicit control uses the existing Intent owner operation and persists a
typed thread-bound record, seals an epoch and obtains its own manual checkpoint
before updating memory or returning success. Replay reconstructs the same owner
operation against the thread's current predecessor, compares the complete
successor and receipt, and requires that exact event/subject checkpoint. A valid
outer journal or later unrelated checkpoint cannot commit a failed edit.
Only understood operation fields are persisted. Failed persistence leaves the
current intent unchanged and returns `-32078`; unknown disk outcomes remain
uncertain rather than retried. Existing journal recovery still rejects a tail
without a checkpoint. No runtime owner or persistence format is replaced.

Prepared-state publication happens after its successful durable checkpoint in
the shared `rememberTurnStart` path, covering both human and generated turns.
No Intent module, profile, policy or semantic provider is activated by this fix.
Inspection also found literal `undefined:undefined` intent provenance: the old
caller used nonexistent selected-dependency fields. Human and generated turns
now share one preparation path with actual `dependency_id`/`digest`, current
route, context/epoch, previous thread contract and the same injected providers.
Tests compare these references with the actual prepared Context Envelope; a
digest records source identity, not the truth of an inferred interpretation.

## Separate shared DSH source review

[Intent223 review](../../dsh-gateway-backend-adapter/config/dsh-host-owned-successor-review-2026-10-10-intent223.candidate.json)
retains the exact three model-wire220 replacements and one added module against
the same retained217 parent, then adds one explicit wrapper replacement.
The old220 review, retained parent and frozen product selections are not rewritten.
Only the source regression selects this new review; existing installers remain
historical and unqualified for these bytes. Integrity is not authentication or
an atomic executing-graph lock. Native DSH behavior requires separate evidence.

## Validation

Initial reproduction: 0/7 pass, 7 failures, 6,993.923681 ms.
First implementation replay: 6/7 pass; one test used a nonexistent inspection
field and was corrected to the real `active_semantic_turn_ids` contract. That
failed assertion is retained as fixture failure, not runtime qualification.
Final results: wrapper/intent/learning155/155pass,0fail/skip,60,453.135635ms;
package/runtime-bundle20/20pass,0fail/skip,20,076.207433ms;
finishing-baseline44/44pass,0fail/skip,1,259.134994ms;
reviewed DSH27pass/29tests,0fail/two explicit native skips,56,078.967601ms.
Aggregate246pass/248tests/0fail/two native skips. These are source and copied
Node tests, not full product or backend-native qualification.

Commands:

```sh
node --test implementation/agent-reasoning-engine/packages/codex-app-server-wrapper/test/intent-recovery.test.mjs implementation/agent-reasoning-engine/packages/codex-app-server-wrapper/test/intent-lifecycle.test.mjs implementation/agent-reasoning-engine/packages/codex-app-server-wrapper/test/interaction-learning.test.mjs implementation/agent-reasoning-engine/packages/codex-app-server-wrapper/test/wrapper.test.mjs
node --test implementation/agent-reasoning-engine/apps/desktop-companion/scripts/package-codex-runtime.test.mjs implementation/agent-reasoning-engine/packages/codex-app-server-wrapper/test/repository-runtime-bundle.test.mjs
node --test implementation/agent-reasoning-engine/test/finishing-baseline.test.mjs
ARE_DSH_SUCCESSOR_NATIVE_TESTS=0 node --test implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter/test/dsh-graph-successor.test.mjs
```

Wrapper145,323bytes/SHA0e524fdccbdc758b1e5f9586b02b438d18d890461d4b8f45c92be3eda66fe0b1.
Review SHA0bfb12b7d5f092da179c9f36cd2d35b84524cc56c1d8d9641e39fe21f2fa0472;
derived DSH materialbb40b1683857d053830851177128723c5321c3837e89ddafe67525df347bb992.
Actual all-source/package verification:399pins/225staticmodules/665imports/
3,445,235literal bytes/523packages/25,509files/224,470,900packagebytes/14native files.
No graph write/download; callback origin unproved, serving graph lock
not-established, qualification unqualified. Native dependencies were hashed,
not loaded as a DSH session.

Actual isolated source copy972files/digest5626b4462e22f43511765e7ef8e907b8dbf4c296ed406c3ee835e9284a09c016
was measured before final report/ledger synchronization; it is not a current
installer or a post-sync closure claim. Minimum runtime bundle identity remains
52fb529e37cb9cd8d7c5cf68f32a527b67a5419e6a4af82cfcb58911db359ba0.
Current finishing owner inspection PASS/product_qualifiedfalse/35/11/fiveOPEN.
The first package suite passed19/20 and correctly refused an unreadable fixed
Codex file during a byte-only check. Read-only descriptor inspection then found
the file present; isolated measured preflight passed1/1 in10,140.662362ms without
invocation. The original failure is retained; its underlying OS cause is not
established. No pin, expected hash, path or refusal was weakened to obtain a pass.
An initial finishing diagnostic used an unsupported CLI spelling and refused;
the actual `inspectFinishingBaseline` owner API then returned PASS/35/11/fiveOPEN/
product_qualifiedfalse. Neither diagnostic invoked a native backend.

## Task Session Result

- Task: finishing Milestone2 durable thread intent and control.
- Result: PASS for this bounded source task; not whole-product completion.
- Context pack: standard, 13 selector groups, strict obligation coverage; roadmap
  Milestone2, wrapper replay/control/preparation/successor, Intent owner contracts,
  Reasoning State checkpoints, Context Envelope dependency identity, retained
  DSH review, source tests and ledger221.
- Decisions: existing owner/checkpoint APIs, ordered replay, explicit cumulative
  DSH delta; no new runtime or ambient checkout fallback.
- Handoff pack: none; local execution, no runtime delegation.
- Strict coverage: pass for the bounded source task; broader milestones open.
- Fallback search: none; named source lookup diagnostics do not change routing.
- Runtime/adapter: local native-inline; no delegated adapter.
- Gate verdict: source IMPLEMENT with existing owner authorization; semantic-owner
  scope remains outside the current bound continuation. The first effect proposal
  incorrectly used child paths as target identity and refused; corrected proposal
  carries the four exact bound targets plus the explicit file list. No new scope
  or native authority was inferred.
- Files: wrapper, new regression suite, exact DSH review and source regression,
  this report and completion ledger.
- Experiment harness: not applicable to reusable sigil qualification.
- Synchronized records: finishing ledger after verified source results.
- Validation:246pass/248tests/0fail/two native skips; syntax/whitespace and both
  local report links pass. All owned test processes terminal and scratch removed.
- Routing:request167 receipt93fbdaa7313e84e2b35140f334e9f3fe82a4b167c01e294a1f1a711cadba9476;
  contextb40c653a11c27ba4c675a35b7cf85854631c5b35657a844023ed51e082369536;
  effect785fc2f6746ec9a5ab225b82128f00c33537f3707b0d39c1dac5cb9636b670ca.
  Assessments grant no effects; standing owner-directed source authorization
  applies. Existing dirty work preserved; no commit or push.

## Open Questions

- Portable semantic provider packaging and verified-profile identity require the
  separate semantic owner boundary; source scope question remains open.
- Old untyped control events carry no exact thread/operation commitment. This
  fix does not invent that missing attribution or claim their replay qualified.
- General intent interpretation, full-feature successor composition, edited
  feedback trust/recording-only Observe and supplied-evidence Evolution joins
  remain part of the same finishing goal.
- Native effective configuration and owned-client/writer/context/tools/questions/
  history/recovery; current Linux/Windows installers, all seven native UI journeys
  and numeric resource budgets remain unqualified. Security/Q remains last and
  activation A separate; stock Desktop separate, TUI retired.
