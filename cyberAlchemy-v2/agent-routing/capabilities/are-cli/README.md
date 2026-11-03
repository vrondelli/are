# ARE CLI for repository sessions

The local adapter calls ARE through `are decide propose|route|context|effect|continue`.
It is an instruction-driven integration for agents in this checkout. It does
not intercept the host, replace a running chat's transport, start Codex, or
invoke a model. MCP remains the last stage in [PLAN.md](PLAN.md).
This limitation describes the CLI adapter, not the intended post-activation
host integration. An existing host chat becomes ARE-controlled only through
the separately verified
[activated-session control contract](../../../development/agent-reasoning-engine/planning/automatic-thread-integration-v1/SESSION-CONTROL-CONTRACT.md);
calling this CLI or connecting MCP does not activate it.

## Bootstrap contract

After loading the three routing bootstrap files, prepare one JSON request using
[request.schema.json](request.schema.json) and invoke from the checkout root:

```sh
node implementation/agent-reasoning-engine/bin/are.mjs decide route < request.json
```

Use the user's exact text in `request.raw_request`. Carry the active objective,
constraints and prior authorization from the conversation; label interpreted
fields `inferred` in `field_postures`, and user-supplied fields `explicit`.
Unprovided postures remain `unknown`. Never rewrite the request or relabel an
inference as explicit to obtain a preferred decision. Classification is caller
evidence, not independently verified meaning. This adapter does not run ARE's
model-assisted intent resolution.

Choose a session correlation ID once per conversation and a distinct request ID
for each request. Reuse neither another conversation's ID nor its receipt. These
IDs are caller labels, not authenticated Codex thread identities.

For `direct`, announce the returned `route_contract.route_id` and `read_first`
before opening route content; retain all registry ceilings and blockers. A
routing `gate` selects the registry's AMBIGUOUS handling and the smallest missing
decision. A `block` or `ok:false` is a diagnostic: report its reason, and repair
an exact source or runtime defect only within existing authorization. Do not
invent another router or refresh provenance digests to conceal drift.

`context`, `effect`, and `continue` require the same request and the `receipt`
object returned by `route` as `previous_receipt`. The adapter recomputes that
route and compares the whole receipt against current sources. Changed request,
session, profile or route identity requires a fresh route call. Receipts are
unsigned, caller-carried integrity bindings, not approvals, authenticated
history, replay prevention or durable repository sessions.

## Operations and results

| Operation | Additional input | Result |
| --- | --- | --- |
| `propose` | `proposal` with ID, exact question and bounded scope; predecessor forbidden | Sealed candidate pending proposal; no authorization or effects. |
| `route` | None; predecessor forbidden | Verified registry selection and complete route contract. |
| `context` | `previous_receipt` | Actual repository-profile preflight and context envelope, with current source snapshot. |
| `effect` | Predecessor and `effect` | Existing ARE effect-boundary assessment of the exact proposal and caller-supplied metadata. |
| `continue` | Predecessor and `continuation`; optional `next_action` | Existing continuation decision; optional portable handoff for one action within the existing objective. |

Before preparing task context, call `context`. Before a proposed consequential
effect or crossing an authority boundary, use `effect` to assess it. At a
completed work boundary with a possible next objective, use `continue`; route
any selected new objective as a new request before work. Routine tool calls do
not each need an effect assessment. All operations are non-executing.

Effect metadata and completion evidence are caller claims. The adapter never
executes proposals or verifies that completion actually occurred. A `direct`
decision grants no permission. A consequence `gate` identifies evidence or an
authorization boundary; honor authorization already given in the conversation
and ask only when a real missing decision remains. Host approval behavior is
unchanged. The blocked durable SESSION route remains blocked.

The context wrapper adds input evidence and normalizes its projection; the CLI
retains the exact caller-input digest and original field postures separately.
Context files are read locally using the configured source/selector set. There
is no ontology-runtime prerequisite or hidden global context scan.

Stdin is one JSON document, at most 1 MiB; stdout is exactly one JSON result.
Unknown fields and wrong types are rejected at the closed request boundaries;
`effect.proposal` is an opaque JSON object whose bytes are bound into the input
and effect digests. Exit codes: `0` direct/complete, `2` block/error, `3` gate.
Success and failure shapes are in [result.schema.json](result.schema.json).

## Semantic confirmations

Approval follows the meaning of a reply to an exact pending proposal, not an
`implement` keyword or a list of accepted phrases. First use `propose` with
`proposal_id`, the presented `question`, and a `scope` containing
`objective_kind`, `requested_effects`, `target_refs`, and `constraints`.
The scope must select one available registry route and stay within its effects.

Keep the user's reply unchanged in `raw_request`. The agent or host supplies
`request.approval_context`: the returned `pending_proposal`, `host_state`
(session, pending status, single active proposal digest), and a
`semantic_assessment` bound to the exact session, reply request ID, reply SHA-256,
and proposal digest. Assess meaning as `approve`, `decline`, `modify`,
`uncertain`, or `unrelated`, with `scope_changed` and `assessment_source`.
An approved unchanged scope supplies the routing objective without relabeling
the reply's field postures as explicit. Declines block; ambiguity and changed
scope require clarification or a new proposal. Bare confirmations without
pending context do not invent an objective.

For `effect`, carry the binding's `scope_digest` as
`effect.proposal.approval_scope_digest`, include the approved target references,
and keep metadata effect classes within the approved set. Existing owner and
protected-effect gates remain in force. Opaque command bodies are not verified
against filesystem targets by this binding.

The CLI validates bindings; it does not independently classify natural language.
The exported `assessSemanticApproval` adapter accepts an injected semantic
provider, with no default provider or lexical fallback. Pending/consumed state
and assessments remain caller evidence, not authentication or durable replay
protection. Hosts must own that state. This change does not automatically
activate a desktop chat or deploy a provider.

### Short read-only follow-up questions

When the caller classifies a status/explanation question as `understand`, retain
`field_postures.objective_kind: "inferred"`, the exact raw question and no
requested effects. The source Router may select only a registered route with
an exact `none` write ceiling and no authorization requirement. The trace keeps
the inference visible; conflicting user text, exclusions or unavailable semantic
evidence are not overridden. Inferred mutation/planning/validation/publication
objectives remain non-selecting. This is not model-backed intent classification
or permission to perform effects. An already-running MCP process must load the
matching source version before its behavior can be claimed updated. Newly loaded
MCP servers use a bounded subprocess running the fixed internal decision worker,
so subsequent decision calls load the current CLI module graph. Tool requests
cannot select a repository, evaluator or alternate worker. Existing servers need
one reload to acquire this server change; no shared process is restarted here.

The trusted local `inspectCliContextSources` source-owner API is not a public CLI
operation or context envelope. It checks the closed request, current route
predecessor and owning profile/bundle, and returns source identities with both
delivery and model-dispatch qualification explicitly false. Actual context
delivery retains all owner/item/audit checks and the unchanged32,768-byte limit.

Executable protocol examples and scope-negative cases are in
[semantic-approval-cli.test.mjs](../../../implementation/agent-reasoning-engine/test/semantic-approval-cli.test.mjs).
Multilingual examples use supplied assessments; they test the binding protocol,
not standalone language-classification accuracy.

## Continuing an existing objective

Before ending a completed step with an already-authorized next action, pass
`continuation.next_action` to `continue`. Supply `objective_id`, `action_id`,
`description`, `scope` (the same four fields as proposal scope), and
`authorization_ref` pointing to the owner's existing request. The action ID
must match the sole admissible selected continuation option, and its effects
must match that option. It must stay on the same objective route, preserve
constraints, and only narrow targets or effects. New objectives route separately.

Retain `result.handoff` in existing caller/host state before offering the next
action. The record is limited to 256 KiB and keeps one original request/receipt,
not an expanding conversation transcript. An ambiguous or failed completion
emits no handoff. A consequential `gate` may include a handoff, but neither that
record nor an `authorization_ref` resolves the gate; honor actual existing
authorization and all protected-effect boundaries.

On a later reply such as “do next”, leave `raw_request` unchanged and interpreted
fields inferred. Supply `request.continuation_context` with these three objects:

- `handoff`: the previously emitted record, never a retroactively invented one.
- `host_state`: `session_id`, `status: "active"`, and exactly one
  `active_handoff_digests` entry matching the retained record.
- `semantic_assessment`: `schema_version: "are.semantic-continuation-assessment/v1"`,
  `session_id`, `reply_request_id`, `reply_sha256`, `handoff_digest`,
  `decision` (`continue`, `stop`, `change`, `uncertain`, or `unrelated`),
  `scope_changed`, and `assessment_source` (`caller-semantic` or `provider-semantic`).

ARE recomputes the original route receipt with the current profile and checks
the exact reply, session, host state and bounded scope. An unchanged semantic
continuation routes with `bound-continuation` posture; it does not relabel an
inference as explicit or create a fresh approval. Do not combine this context
with `approval_context`. Changed scope needs a fresh objective request;
ambiguity needs the smallest actual missing decision. Without a handoff, a bare
“next” cannot manufacture routing evidence.

Carry the new reply's route receipt into `context`, `effect`, and `continue`.
For effects, include `effect.proposal.continuation_scope_digest` from
`result.continuation_resolution.binding.scope_digest`, target references within
the next action, and metadata effects within its set. Existing owner checks
remain unchanged. Command bodies are still opaque, not filesystem-verified.

The host owns active, replaced and consumed state. Caller-carried hashes supply
integrity, not authenticated history or durable replay protection. JSON survives
a fresh CLI process only when the caller preserves and restores it. No new
session store, provider, desktop activation, or benchmark launch is installed.
Executable examples are in
[continuation-context-cli.test.mjs](../../../implementation/agent-reasoning-engine/test/continuation-context-cli.test.mjs).
See the [design and reviewed DAG](CONTINUATION-PLAN.md) and
[verification results](CONTINUATION-RESULT.md).

## Try it and verify

### Explicit source-qualified packed context reader

The source CLI supports an opt-in `context_delivery` on `context` only:

```json
{
  "schema_version": "are.cli-context-delivery-request/v1",
  "representation": "owner-lossless/v1",
  "consumer": "are-cli-context/v1"
}
```

Add that object alongside the unchanged request and its independently retained
route `previous_receipt`. It is forbidden on `route`, `propose`, `effect` and
`continue`; routing, approvals and handoff scope are unchanged. The context
result/input digest covers the explicit reader selection. Omission retains the
literal v1 path and its existing mandatory-overflow refusal. Unknown readers,
extra fields or a caller-supplied larger budget fail closed.

This path constructs all mandatory items before owner-verified lossless packing,
then charges the complete physical `context_envelope.value` v2 delivery header
and payload against the same maximum32,768bytes. Its portable `evidence` read
model retains the full exclusion/provenance/source/dependency audit and logical
item digests; it is not selected/model context. The delivery header binds that
separate evidence by digest. No expanded selected items are duplicated on the
delivery path. The total JSON CLI response (including receipts, contracts and
audit evidence) is **not** claimed to fit the selected-context budget. Logical
selected-byte counters remain honest and may exceed it; they are never a
larger-budget admitted v1 envelope.

Use `restoreCliContextDelivery` from ARE's `src/decision-cli.mjs` with separately
retained result, input, route-receipt and source-epoch digests plus the exact raw
request. It performs bounded validation and restores every selected item and
the complete audit; it never reads repository files or fetches omitted context.
`restorePackedContextEnvelope` is the lower-level owner reader. Receipt/source
pins are integrity evidence, not authenticated ownership, approval or freshness.
Refresh verifies the predecessor's separately retained physical digest and
issues a new projection instead of reusing a literal v1 projection.

Legacy v1 integrity/delivery readers and ordinary Codex/DSH forwarding explicitly
refuse v2. Only the named local CLI reader is source-qualified here. No provider
call, native harness acceptance, MCP process refresh, installation, activation,
profile/default promotion or product qualification follows from this opt-in.
An already-running older MCP/CLI process is not claimed to acquire new source
behavior until its exact reader version is separately verified.

Tests: `implementation/agent-reasoning-engine/test/context-delivery-cli.test.mjs`
and the context owner's `test/packed-context-envelope.test.mjs`.

```sh
node implementation/agent-reasoning-engine/bin/are.mjs decide route \
  < agent-routing/capabilities/are-cli/route.example.json
node agent-routing/capabilities/are-cli/session-example.mjs demo-session-a
node agent-routing/capabilities/are-cli/session-example.mjs demo-session-b
node --test implementation/agent-reasoning-engine/test/decision-cli.test.mjs
node implementation/agent-reasoning-engine/bin/are.mjs doctor --json
```

The example carries a route receipt through all four operations and prints a
compact result. It evaluates a sample read proposal but performs no proposed
effect. Reuse the same protocol from any other local session; it creates no
shared mutable session store. A new session in this checkout reads `AGENTS.md`;
an already-running session must explicitly adopt these instructions. Other
repositories and VPS clients need their own declared host integration.

## Open Questions

Native hosts still need an explicit integration that records presented proposals,
owns pending/consumed approval state and active/consumed continuation handoffs,
and supplies semantic assessments. Authenticated
host state and durable replay prevention are not supplied by this CLI contract.

Host hooks, the exact Codex binary, VPS continuity and MCP are staged in
[PLAN.md](PLAN.md#open-questions). The project-local STDIO adapter is now
implemented at
`implementation/agent-reasoning-engine/packages/are-mcp-server`; registration
and client restart remain host-specific operational effects.

The next local adapter is implemented in [HOOKS.md](HOOKS.md): advisory prompt
events, a candidate configuration renderer, and a read-only host inspector.
Native delivery passed the [pinned loopback canary](NATIVE-HOST-TEST.md).
Active hook configuration remains unchanged. MCP was implemented last and
reuses these same decision operations.
