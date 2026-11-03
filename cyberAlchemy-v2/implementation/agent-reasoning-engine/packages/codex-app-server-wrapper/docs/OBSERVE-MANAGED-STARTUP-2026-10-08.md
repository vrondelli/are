# Explicit Observe startup for the owned Codex client

Source-construction evidence for finishing snapshot123. This does not activate
the installed client, change the first-release selection record, select a
general feedback interpreter, qualify stock Codex Desktop, or finish ARE.
The whole finishing scope remains35 obligations,11 decisions,12 frozen sources,
7 UI features and tasks B/D/C/P/F/E/U/R/O/S/Q/A; five milestones remain open.

## Production path

The [managed launcher](../bin/are-managed-session.mjs) accepts an optional
`--learning-mode off|observe`. Without it, existing profile behavior is unchanged.
The selected0.162 candidate profile still has learning disabled. No launcher
can select applying mode through this new option; invalid modes, missing values
and duplicates fail before child launch.

[Selection construction](../src/managed-learning-selection.mjs) binds Observe
to the canonical workspace and private managed state directory. The participant
is a content-free `codex-owned-host:` digest, not a browser identity or an
authenticated human/account. Different state directories identify different
local Hosts. The same directory and workspace preserve identity across restart;
path migration, imported learning state and multiuser ownership are unqualified.
The existing managed preflight remains responsible for private directory checks.

The managed launcher passes the explicit option and owner directory through its
existing private child/IPC boundary. The [gateway](../bin/are-codex-gateway.mjs)
rejects unmanaged, incomplete, duplicate or non-Codex selections. It derives the
same selection and applies the runtime overlay only to `codex:human-chat` in the
interaction-bound lane. The base profile and its provenance are not rewritten;
plan-bound and other consumers do not inherit the owned-client override.
The existing hosted-input attestation key is still required for learning.

Startup readiness exposes a content-free selection digest and explicitly says
`selected-not-restored`. The launcher compares that readiness with its own exact
selection. This is configured startup evidence, not proof of a saved mode,
working interpreter, learning result or product readiness.

When the actual private consumer is constructed, the
[wrapper](../src/wrapper.mjs) restores its learning state and refuses a selected
Observe mode conflicting with saved policy. It closes its ledger/writer before
throwing `learning.owner-mode-conflict`; it never overwrites retained policy.
Without this explicit owner expectation, Core's existing durable-policy restore
semantics remain unchanged. Its learning-status response for this explicit
owner reports restored mode and `lesson_application_enabled:false`.

The hosted client already uses that private learning-status method to decide
whether feedback is available. This unit creates no browser write path, new
model request method or second feedback owner. The existing deterministic
feedback-cue candidate is unchanged and is not a general semantic interpreter.

## Verification

[Focused tests](../test/managed-learning-selection.test.mjs):6/6 pass,
35784.7686ms, no skips. They cover closed/default inputs, canonical ownership,
independent Host identity, exact durable-policy conflict without journal writes,
writer release, restored Observe status, unmanaged process refusal, and actual
selected Codex startup.

The native test uses installed `codex-cli 0.162.0-alpha.2`, the unchanged selected
candidate profile, a disposable private state directory and disposable
`CODEX_HOME`. A local provider fails and counts any request. Three real managed
starts (Observe, Observe restart, explicit off) initialize the backend and owned
HTTP client, verify selection identity, read authenticated client state, and
close the stack. Observe exposes feedback; explicit off does not. No backend
threads are created and the local provider receives zero requests. No GUI,
installer, new Desktop chat, current-session control or paid/external model
request is part of this proof. Observe restart is startup/identity evidence,
not a native feedback-turn or pending-feedback recovery proof.

Existing learning/managed-plan/finishing tests:87/87 pass,2733.189193ms.
Candidate-profile/shared-wrapper tests:93/93 pass,26597.803156ms.
Managed default parser/private-state regression:2/2 pass,321.218403ms.
Companion dashboard tests:89/89 pass,486.39165ms; no Companion sources changed.

All three DSH manifests change only the shared wrapper pin and consequent
material digest. Reconstructing that old pin reproduces each previous manifest.
Source pins and literal static closure verify for355/363/362 pins and
186/190/190 modules,570 imports each. Closure covers literal local imports only;
structural verification is not serving-graph ownership or release qualification.
Installed DSH graph/runtime suite:8/8 pass,131758.663281ms, no skips.

The finishing baseline remains PASS with `product_qualified:false`,40 source
reads,1529704 source bytes, digest
`5df2a29f27a98842688b731e123dee67ecebae3fa535d51170b5f4ed78b32bc6`.
All12 frozen hashes match, and plan selection, first-release selection and base
candidate profile are unchanged.

Initial tests intentionally failed for the missing helper. The first production
pass had two test-harness errors (missing parsed defaults and wrong wrapper
method); both were repaired in tests. The first native run successfully started
Observe but asserted nonexistent `state.threads`; the real field is `thread_ids`.
The corrected three-start native run passes. An exploratory structural check
forgot to await async manifest/loading verification and was rerun correctly;
no verifier behavior or admission assertion was changed to conceal these errors.

## Context and authority

Native-inline task-session/context-builder, no delegation. Selected source
windows cover launcher parse/preflight/launch/readiness, gateway IPC/profile/
consumer factory, loader configuration, wrapper/lifecycle restore/status,
durable-learning tests, selected0.162 profile, existing native managed fixtures,
the three DSH pins, release selection, roadmap and snapshot122. Strict bounded
obligations are: preserve whole scope; explicit closed owned selection; fail
saved-mode conflict without writes; genuine native startup/zero model calls;
narrow pin/evidence synchronization. Native feedback/UI/interpreter/installed
qualification are explicitly unresolved, not silently removed.

CA2-ROUTE-IMPLEMENT candidate source construction, exact CAV2-D65 scope and prior
implement-all authorization. The CLI assesses but grants no effects. Exact
receipt `2885de18e6be78956904112f648def215e551fe6ab75f1f3aa434d90a8b62359`,
context result `7507b0db37b3bcbfd32f4c7d1557e68e7f4ee7000ace5fbbb8c61ce9b0392698`,
effect result `1f031cc7f93f5c57f4140f801d809f0cef00ff6996ec837a7f7034982db72719`.
Only ten declared source/test/pin/document paths are touched. Concurrent
Auth/compiler/router/benchmark work and installed/private user state are kept.

## Open Questions

The [completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md)
and [whole roadmap](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md)
own remaining work. Next: actual owned-Codex Observe feedback turns/recovery and
both Hosts' Observe feedback through frontend projection/rendering, including
non-applying controls. Keep the complete UI, installed/native accessibility and
physical interaction, multiple adapters/agents, continuity failure composition,
semantic interpretation, operational Evolution, recovery/resource/portability,
OS/version/delivery acceptance open. Security remains last; qualification and
activation remain separately evidenced and authorized. The complete goal is
active.
