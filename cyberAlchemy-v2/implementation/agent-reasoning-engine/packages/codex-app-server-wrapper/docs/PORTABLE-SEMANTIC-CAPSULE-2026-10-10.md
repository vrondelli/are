# Portable semantic input capsule — Snapshot230

2026-10-10. Status: implemented and offline-tested source construction;
not installed, activated, native-qualified or release-qualified.

Parent: [whole finishing completion ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#snapshot230-portable-owner-verified-semantic-input).
The whole B-D-C-P-F-E-U-R-O-S-Q-A roadmap remains the objective:35 obligations,
11 decisions,12 frozen references,seven UI surfaces and five OPEN milestones.
This document closes one source portability gap, not a product milestone.

## Problem and implementation

The JSON runtime bundle previously cloned a verified semantic profile, losing
the semantic owner's private in-process verification identity. Provider reads
also depended on original checkout paths. Enabling semantic evaluation in an
otherwise copied runtime therefore did not provide a verified portable input.

The [semantic owner](../../semantic-input-runtime/index.mjs) now exports:

- `compileSemanticInputCapsule(profile)`: accepts an owner-verified profile and
  collects its exact pinned authority/catalog/validator bytes into a snapshot.
- `loadSemanticInputCapsule(capsule)`: checks the closed schema, profile digest,
  exact provider set and nested byte pins; defensively clones and freezes the
  snapshot, then issues its own private verified-profile identity.
- `computeSemanticInputCapsuleDigest(capsule)` and
  `SEMANTIC_INPUT_CAPSULE_SCHEMA` for the explicit versioned envelope.

The [runtime bundle consumer](../src/repository-runtime-bundle.mjs) compiles the
capsule only for a profile with semantic evaluation explicitly enabled. Loading
such a bundle must restore verification through the semantic owner. Enabled
legacy bundles without a capsule refuse with
`runtime-bundle.semantic-capsule-required`; there is no checkout fallback.
Disabled legacy/minimum profiles retain their existing representation and are
not enabled or promoted by this change.

Portable materialization uses the owner's private provider map and the exact
selected binding identity. It never rereads original provider paths. Cloned
profiles and substituted bindings remain unverified. Existing per-turn owner,
context, observation, provider-shape, expiry, revocation, challenge and journal
gates still apply before semantic evaluation. A capsule is not a new evaluator,
intent interpreter, authorization, provider call or applied learning lesson.

## Snapshot contract and limits

Schema: `are.semantic-input-capsule/v1`. Source mode is exactly
`compiled-pinned-snapshot`; authority effect is `none`.
The six top-level keys are `schema_version`, `profile`, `providers`,
`source_mode`, `authority_effect` and `capsule_digest`.
The embedded profile excludes `repository_root` and `profile_path`. Each provider
contains its ID, kind, canonical relative provenance path, SHA256, byte count and
original UTF-8 JSON content. Relative paths are provenance, not runtime lookups.
Duplicate, missing, extra or conflicting provider references refuse; changing
the outer digest cannot hide mismatched nested bytes or profile pins.

| Surface | Owner limit |
| --- | --- |
| Profile | 32 bindings;262,144 UTF-8 JSON bytes |
| Providers | 96 rows;1,048,576 bytes each;4,194,304 bytes total |
| Capsule | 6,291,456 serialized UTF-8 JSON bytes |

Compilation resolves real-path containment, opens a nonblocking no-follow
descriptor where supported, verifies a regular file and size before allocation,
reads bounded bytes, and checks descriptor/named-path identity and timestamps
afterward. Redirects outside the verified root, invalid UTF-8, changed files and
digest mismatch refuse. No retry or ambient provider substitution is introduced.
These checks do not establish a global filesystem transaction or serving lock.
The capsule loader bounds its own envelope; this does not claim bounded physical
I/O for every existing outer runtime-bundle consumer.

This is a frozen pinned snapshot, not proof of live provider currentness. Hashes
prove consistency with supplied pins, not authentication of an arbitrary bundle
or new policy authority. Qualification must bind a reviewed composition and
its snapshot lifecycle separately.

## Actual validation

All commands below are offline Node/source fixture tests. No native Codex/DSH
backend, GUI, model/provider request, installer, activation or release was run.

1. Initial red tests reproduced the missing owner API and bundle restore gap:
   semantic4/4 failed;bundle3/3 failed. The bundle failure explicitly included
   `semantic.profile-not-verified` and acceptance of an enabled legacy profile.
2. Final owner/bundle/managed-runtime/wrapper suite:137/137 passed,0 failures,
   skips or cancellations;115,799.478155ms. Six new owner tests and four new
   bundle tests cover deleted original provider files, cloned verification,
   resealed tampering, duplicate/missing providers, an oversized provider,
   same-byte symlink escape, substituted binding and an actual copied runtime.
3. The copied source package was materialized with the real Companion runtime
   source closure. A child Node process ran in its isolated directory with only
   PATH supplied; reads from the original checkout were explicitly forbidden.
   The copied semantic owner verified and selected the copied bundle's profile.
   This is source-package portability, not a Windows/native installer test.
4. An additional actual wrapper `turn/completed` fixture passed1/1 in
   3,027.295475ms. The owner-restored capsule evaluates once and binds the
   reasoning receipt before continuation; a cloned profile blocks with zero
   evaluator calls. Combined with the prior suite:138 distinct passing cases.
5. DSH graph successor + whole finishing baseline:71 passed/73 tests,0 failures,
   two explicit native/copy opt-in skips;118,053.913622ms. The new closed review
   retained the prior225 changes byte-for-byte and added exactly the semantic
   owner and bundle consumer replacements. An initially generated unsupported
   `evidence_refs` review key was removed against the closed schema before this
   final run; it was not an accepted review field.

Unique final validation total:209 passed/211 tests,0 failures,two native skips.
Pure owner warm250-evaluation p95 was30.030ms; this is not a whole-stack CPU,
memory, startup, latency or resource acceptance measurement.

Source tests:
[semantic owner](../../semantic-input-runtime/test/semantic-input.test.mjs),
[runtime bundle](../test/repository-runtime-bundle.test.mjs),
[managed runtime](../test/managed-session-runtime-bundle.test.mjs),
[wrapper](../test/wrapper.test.mjs),
[DSH graph](../../dsh-gateway-backend-adapter/test/dsh-graph-successor.test.mjs).

## Exact identities and DSH posture

Semantic owner:index.mjs37,402 bytes/SHA256
`700f13ed65af2d6cab514e6f0b0be3e934c0147e47639f4fcebf068e42e65a29`.
Bundle consumer:7,552 bytes/SHA256
`8a78853c6f457c78cdd0a33393fc75dc3fe338f08b1db17c2c688f8723a33a61`.

Explicit [semantic230 review](../../dsh-gateway-backend-adapter/config/dsh-host-owned-successor-review-2026-10-10-semantic230.candidate.json):
SHA256 `a0bddbf9478ea6bf8b5ef22fd1473639865e0a4f5fc94bc7657a4104d6b5ac78`;
derived material `2d570dd1b2aaf77b2f7afa39f1acda483012ef2f3f793f7dfbac06c70280146b`.
Parent217SHA256
`fe837f9273371127978ed87cb187fc3b6de28e10097b7e4dfb69a7000a13476f`.
Six cumulative source replacements plus the retained one addition;399 pins,
225 modules,666 literal local static imports,3,456,269 source bytes;
523 package instances/25,509 files/224,470,900 bytes/14 native files hashed only.
Verification produced no graph writes or downloads. Callback origin remains
unproved; serving graph lock not established; candidate unqualified. Historical
225/223 reviews,217parent,frozen alpha.2/default selections and020 were not edited.
No new source-package build or current installed artifact is claimed.

## Task session result and approval

The actual human approved the source expansion to the semantic owner in the
wrapper/Companion/DSH/ledger implementation scope. It supersedes the unresolved
222/226 source question only. Source construction and offline regressions are
authorized; prior218 native no-model approval is consumed and not reused.

TaskSession and ContextBuilder kept owner APIs, verification identity, portable
consumer joins, negative cases and the whole finishing objective in one bounded
source unit. Context remained local/strict with no delegated or runtime handoff
execution. Read-only distribution/consumer/test evidence was selected for the
copied-source and actual wrapper proof; no unrelated authority files were edited.
CAV2-D65 construction boundary: owner-verified inputs -> closed pinned snapshot
-> owning bundle consumer -> refusal/evaluation fixtures -> source evidence.
No fixture result is promoted into live admission or installed acceptance.

Request:`are-finishing-20261010-175-portable-semantic-approved`.
Actual human reply SHA256
`dabc90ac6a8f4ee9318286c5281e2bec8bde5b7609c2acaf7e11c08150fb4e35`;
five-target scope digest
`a5ddd33448f3bbb76311bda5872cd477e3d2c3955fbfe61a13706bc1eee77b05`.
Route receipt
`1afe893e63af4835e154dade047ca5f0e630bbe239d54d1cd269dfd8f4d2a11d`;
context result
`40e9344ae94d8b2838c6085fac023a40597df53ad12bd550e724d29eb26e7c94`;
expanded file-list effect result
`0bbbe7f02617ce41c2f734b418ab5d8f249ba5f960d107044629eb1a6c752de7`.
The effect CLI returned exit3/ok:true/admissible owner gate and grants no effects;
the actual user's approval supplies source authority. This finite unit is
complete; the parent product remains open. Unrelated dirty work was preserved.

Finite-unit continuation returned exit3/ok:true/consequential owner gate;
result `687590f9ee4e277d6e47762c3ef7532d23566ac006de9fe62de143004df17fb1`;
retained handoff
`22869d026209184073dd249763aa8d74c1bc4875c9851f55eabaae260d1655d4`.
The handoff carries the actual five-target source scope and the whole objective;
it grants no additional effects. The native goal was not privately resumed or
completed. Post-sync source inspector:PASS/40 identities/35 obligations/11
decisions/five OPEN/product_qualified:false. All owned test/CLI handles terminal.

## Open Questions

The [parent ledger](../../../../../development/agent-reasoning-engine/planning/ARE-FINISHING-COMPLETION-LEDGER-2026-10-07.md#open-questions)
and roadmap retain all unresolved decisions. Next source frontier:

- Join this capsule into the full selected feature composition with intent,
  plans/requirements/feedback/trust, record-only Observe and supplied-evidence
  Evolution. A real model-assisted intent interpreter remains unselected; this
  capsule neither selects nor runs one.
- Establish the reviewed snapshot refresh/expiry/revocation lifecycle and
  explicit artifact/profile identity; a portable snapshot is not a live update.
- Bind the actual managed owned-client/native writer, tools/questions/history,
  restart/failure recovery and effective configuration to that composition.
  New native/provider/GUI work needs its own applicable authority.
- Produce and accept current Linux/Windows artifacts, all seven native UI
  journeys and numeric resource/operations evidence after composition is ready.
  Stock Desktop is separately qualified; TUI stays retired. Security/Q remains
  last and A separately scoped. Observe is inactive; Evolution validates supplied
  evidence first. No whole milestone or goal can be closed from these tests.
