# Installed Codex successor: protocol observation

Status: candidate evidence, 2026-10-10. Qualification is in progress, not complete.
Owner: Codex integration/runtime. No admission or activation authority.

The human selected **qualify installed Codex as a successor candidate**, rather
than restoring the missing `0.162.0-alpha.2` executable. That resolves the version
direction; it does not authorize a GUI launch, model/provider call, installation,
live activation, publication or a change to the frozen release selection.

## What was actually observed

The existing installed Linux/WSL executable reports `codex-cli 0.162.0-alpha.17.2`.
Its SHA-256 before and after generation is
`73b73b048546993298234a295de01ef2424e7a8b29def9d0ecb1ca7cb77500d4`.
Its own help confirms `app-server generate-json-schema --experimental --out`.
The official [app-server documentation](https://developers.openai.com/codex/app-server)
describes schema generation as specific to the executed Codex version; that is
protocol evidence, not evidence that ARE controls stock Desktop.

The explicit executable generated 447 JSON files, 4,350,596 bytes, in a fresh
owned scratch directory. Generation exited 0 without output. No app-server
listener, chat, GUI, provider or model was started. The exact command, source
hashes, comparison, selected parameter names and test evidence are in the
[separate observation](../evidence/installed-codex-0162-alpha17-successor.candidate.json).
The 447 upstream schemas are not copied into the repository; hashes and bounded
derived observations are retained. Reproduction needs the exact binary bytes.
After independently matching retained evidence to the generated directory, only
that owned scratch directory was removed and confirmed absent. Schema files are
recoverable by regeneration with the exact executable, not from a retained copy.

| Protocol source | Methods | Compared with alpha.2 |
| --- | ---: | --- |
| Client requests | 170 | Same names; schema bytes changed |
| Client notifications | 1 | Identical schema bytes |
| Server requests | 11 | Identical schema bytes |
| Server notifications | 84 | Same names; schema bytes changed |

All 13 previously projected turn/approval/question/lifecycle selectors are
present. Previously admitted native requests/notifications are present, and the
catalogued top-level server thread/turn requiredness has no observed change.
These statements do not compare nested property types, result shapes, defaults,
enum values, error handling or native behavior. The retained predecessor catalog
and projection are not a complete retained predecessor leaf-schema bundle.

Six client parameter compositions and MCP elicitation's `oneOf` are explicitly
reported as unanalysed. The inspector reports only explicit top-level properties;
missing fields inside an unanalysed composition are **unknown**, not absent.
This prevents method presence from becoming a compatibility verdict. In
particular, `method_catalog_review_required: false` is separate from
`policy_review_required: true`.

## Implementation and verification

[Inspector](../scripts/inspect-successor-protocol.mjs) is a development-only,
read-only utility. It never invokes Codex or selects a runtime policy. It refuses
duplicate methods, invalid/missing/external/cyclic direct references and malformed
required/composition shapes. Directory observation rejects symlinks, excessive
depth/entries/files/bytes and changed file identity; reads are bounded on the same
opened descriptor. Those checks are not final security qualification.

Actual selected test run: **42/42 pass**, no failures/skips/cancellations,
1,743.990938 ms: 16 inspector tests, 15 existing method-policy tests and 11 shared
managed-input tests. Coverage includes unions left unanalysed, oversize/symlink
refusals, unchanged closed admission and continued refusal of the unselected
installed version. An initial guessed projection filename failed with ENOENT;
the actual repository `selected-projection.v5` was then located. A strict union
refusal exposed real compositions; it was replaced with explicit partial
observation, not silently flattened or counted as qualification.

The existing alpha.2 catalog/profile, legacy exports, release selections and DSH
manifest remain untouched. Current runtime policy still refuses alpha.17.2.
Fresh finishing inspection remains PASS but `product_qualified: false`, with
35 obligations, 11 retained decisions and all five milestones OPEN. Linux schema
evidence cannot qualify a Windows executable.

## Next dependency order

1. Review changed schema payloads and the admitted request/result/event contract;
   resolve composition coverage and retain independently checked exact identities.
2. Prepare separately named successor catalog, projection, observation and owned
   client profile; preserve the old candidate, closed allowlist and default policy.
3. Test explicit successor policy/profile selection and wrong-version/digest
   refusals; do not select it merely because methods match.
4. With appropriate native-test authority, replay the owned gateway's admission,
   context, tools, multi-question interruption, continuation and recovery against
   this exact executable. Synthetic fixture-provider and real-provider evidence
   must remain distinguishable; no GUI authority is implied.
5. After qualification, review any successor release-selection change separately;
   then join Companion/package/lifecycle/resource evidence for Linux and Windows.
   Stock Desktop remains a separate integration; Q does not imply A.

This order belongs to the existing whole finishing roadmap, not a replacement
Codex-only product plan. Observe stays inactive, Evolution remains supplied-
evidence-first, TUI stays retired and final security/release acceptance stays last.

## Open Questions

- Which changed nested payload/result/enum structures affect ARE's admitted path?
- Which composition variants must be validated before a new catalog is admitted?
- What exact native replay scope is approved without real provider calls or GUI?
- Where is the selected Windows binary observation for this successor version?
- Which current package and installed composition will be qualified after the
  successor passes? The retained snapshot-205 archive predates the UI fix at214.

Whole-product acceptance and remaining decisions are owned by
`development/agent-reasoning-engine/planning/ARE-FINISHING-ROADMAP-2026-10-07.md`
and its completion ledger. This document does not redefine those authorities.
