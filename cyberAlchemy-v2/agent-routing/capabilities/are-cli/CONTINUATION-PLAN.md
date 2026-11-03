# CLI continuation context integration

The CLI must carry the active objective and one bounded next action into a later
reply without treating routine continuation as a new approval. The owner requested
planning, review and implementation on 2026-10-09. This is candidate product
construction under D65, not host activation or a repository session runtime.

## Design

At a successful completion boundary, `continue` may receive `next_action`.
Its action ID must identify the sole admissible selected option. ARE emits a
sealed handoff carrying objective identity, action description, bounded scope,
the original request and route receipt, and a caller reference to existing
authorization. Constraints stay unchanged; targets and effects may only narrow.
The original anchor is retained on repeated continuations so history does not grow.

The caller retains this small JSON record in its existing host state. A later
request supplies `continuation_context` with that handoff, the host's one active
handoff digest, and a semantic assessment bound to the exact reply. ARE checks
the source route against the current profile, validates scope and session,
and routes with a distinct bound-continuation posture. Raw reply and caller
field postures remain unchanged. No phrase list classifies continuation.

These are unsigned caller claims, not authenticated authorization or replay
prevention. A handoff never executes anything. Existing owner and protected
effect checks still apply. The caller must not fabricate an earlier handoff.

## Execution DAG

`inspect → design → review → implement → CLI and regression tests → evidence`

| Task | Depends on | Close condition |
| --- | --- | --- |
| Inspect existing contracts | none | Approval, objective and CLI boundaries identified |
| Design handoff | inspect | Closed bounded record and scope rules specified |
| Review design | design | No inferred-to-explicit relabeling or approval conflation |
| Implement binding and projection | review | Router, context, effects and schema mirrors agree |
| Verify | implement | Fresh-process restart, negatives and existing focused tests pass |
| Record result | verify | Results and remaining operational gap linked |

## Review

Self-review before implementation: retain existing semantic assessment semantics
but use a separate continuation contract; validate the original route receipt
by recomputation, not digest presence alone; require exactly one selected action;
preserve constraints; reject scope expansion and combined approval/continuation;
retain host ownership of consumed and replaced state. Do not add a session store
or model provider. Tests must exercise the real CLI and unchanged effect gates.
This review is not independent product approval.

## Product frontier and operational residue

Runnable frontier: offline CLI binding and tests. No ontology selector changes
or ontology runtime dependency. Exact dependencies are the verified route profile,
existing CLI and wrapper request-context contracts.

Operational residue: a native host must persist and replace the handoff, supply
semantic assessments, and enforce authenticated consumed state. Host activation,
benchmark execution, archive migration/deletion, and external calls are outside
this plan and are not blockers to the local prototype.

## Open Questions

Which separately selected native host will own authenticated persistence and
consumption? The CLI remains an instruction-driven adapter; this implementation
does not automatically control the present chat. Verification results belong in
[CONTINUATION-RESULT.md](CONTINUATION-RESULT.md).
