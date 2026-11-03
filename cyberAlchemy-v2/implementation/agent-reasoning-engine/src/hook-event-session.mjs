import {realpathSync} from "node:fs";
import {isAbsolute} from 'node:path';
import {decide, MAX_INPUT_BYTES} from "./decision-cli.mjs";
import {preparePromptRequest, promptHook} from "./prompt-hook.mjs";
import {digestValue, freezeResult} from "../packages/codex-app-server-wrapper/src/canonical.mjs";

const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const id = value => typeof value === "string" && value.trim().length > 0 && value.length <= 256;
const fail = reason => freezeResult({ok: false, kind: "block", reason_codes: [reason], stdout: {}, authority_effect: "none"});

export function createHookEventSession(options = {}) {
  if (options.checkoutRoot !== undefined && (typeof options.checkoutRoot !== 'string' || !isAbsolute(options.checkoutRoot)))
    throw Error('events.checkout-root-invalid');
  const selectedRoot = options.checkoutRoot === undefined ? undefined : realpathSync(options.checkoutRoot);
  const turns = new Map();
  const engine = options.decide ?? decide;
  if (options.prompt_context_for_event !== undefined && typeof options.prompt_context_for_event !== "function") throw new Error("events.invalid-prompt-context-provider");
  for (const name of ['on_prompt_admitted','continuation_for_completion','on_continuation','tool_effect_for_event','on_turn_invalidated']) {
    if (options[name] !== undefined && typeof options[name] !== 'function') throw new Error('events.invalid-continuation-callback');
  }
  const maxTurns = options.max_turns ?? 32, maxTools = options.max_tools_per_turn ?? 64;
  if (options.enforce_supported_tool_blocks !== undefined
    && typeof options.enforce_supported_tool_blocks !== "boolean") throw new Error("events.invalid-tool-block-mode");
  const enforceSupportedToolBlocks = options.enforce_supported_tool_blocks === true;
  if (!Number.isInteger(maxTurns) || maxTurns < 1 || maxTurns > 128 || !Number.isInteger(maxTools) || maxTools < 1 || maxTools > 128) throw new Error("events.invalid-limits");
  const key = (session, turn) => digestValue({session, turn});
  const result = material => freezeResult({...material, authority_effect: "none", observation_digest: digestValue(material)});
  const invalidate = (state, event, reason) => {
    state.invalidated = true;
    try { options.on_turn_invalidated?.(freezeResult({event, reason})); }
    catch { return fail('events.invalidation-retention-failed'); }
    return fail(reason);
  };

  function observe(event) {
    try {
      if (!record(event) || Buffer.byteLength(JSON.stringify(event)) > MAX_INPUT_BYTES) return fail("events.invalid-input");
      const terminal = event.method === "turn/completed";
      const sessionId = terminal ? event.params?.threadId : event.session_id;
      const turnId = terminal ? event.params?.turn?.id : event.turn_id;
      if (!id(sessionId) || !id(turnId)) return fail("events.identity-required");
      const identity = key(sessionId, turnId), eventDigest = digestValue(event);
      let state = turns.get(identity);
      if (event.hook_event_name === "UserPromptSubmit") {
        if (state && state.prompt_digest !== eventDigest) return invalidate(state, event, 'events.prompt-revision-conflict');
        if (state?.invalidated || state?.terminal) return fail("events.turn-unavailable");
        if (!state && turns.size >= maxTurns) return fail("events.turn-limit");
        // The existing host owns retention and consumption. Snapshot its exact
        // binding once, so replay/tool/completion never reclassify the prompt.
        let promptContext;
        try {
          promptContext = state?.prompt_context;
          if (!state && options.prompt_context_for_event !== undefined) {
            const supplied = options.prompt_context_for_event(freezeResult(structuredClone(event)));
            if (supplied === undefined || supplied === null) throw new Error("events.prompt-context-required");
            promptContext = freezeResult(structuredClone(supplied));
          }
        }
        catch { return result({ok: false, kind: "block", reason_codes: ["events.prompt-context-unavailable"],
          stdout: {decision: "block", reason: "ARE host continuation context is unavailable."}}); }
        const promptOptions = {decide: engine, ...(selectedRoot === undefined ? {} : {checkoutRoot:selectedRoot}),
          ...(promptContext === undefined ? {} : {prompt_context: promptContext})};
        const hook = promptHook(event, promptOptions);
        if (hook.exit_code !== 0) return result({ok: false, kind: "block", reason_codes: ["events.prompt-rejected"], stdout: hook.stdout});
        const request = preparePromptRequest(event, promptOptions);
        const route = engine("route", request);
        if (!route.ok) return fail("events.route-unavailable");
        if (state) {
          if (digestValue(hook.stdout) !== state.hook_digest || digestValue(route.receipt) !== digestValue(state.request.previous_receipt)) return fail("events.prompt-source-drift");
          return result({...state.prompt_result, replayed: true});
        }
        const bindingDigest = digestValue({identity, cwd: realpathSync(event.cwd), request, receipt: route.receipt});
        const promptResult = {ok: true, kind: route.kind, phase: "prompt", binding_digest: bindingDigest, event_digest: eventDigest, stdout: hook.stdout, replayed: false};
        try { options.on_prompt_admitted?.(freezeResult({event, request, route, binding_digest: bindingDigest})); }
        catch { return result({ok: false, kind: 'block', reason_codes: ['events.prompt-retention-failed'],
          stdout: {decision: 'block', reason: 'ARE could not durably consume this continuation.'}}); }
        state = {request: freezeResult({...request, previous_receipt: route.receipt}), cwd: realpathSync(event.cwd), prompt_digest: eventDigest,
          prompt_context: promptContext,
          hook_digest: digestValue(hook.stdout), binding_digest: bindingDigest, prompt_result: promptResult, tools: new Map(), stops: new Map(), terminal: null, invalidated: false};
        turns.set(identity, state);
        return result(promptResult);
      }
      if (!state) return fail("events.prompt-binding-missing");
      if (state.invalidated) return fail("events.turn-invalidated");
      if (terminal) {
        if (state.terminal) return state.terminal.event_digest === eventDigest
          ? result({...state.terminal, replayed: true}) : fail("events.completion-conflict");
        const status = event.params.turn.status;
        if (!["completed", "failed", "interrupted"].includes(status)) return fail("events.terminal-status-required");
        let next = null;
        try { if (status === 'completed') next = options.continuation_for_completion?.(freezeResult({event, request: state.request})) ?? null; }
        catch { return fail('events.completion-context-unavailable'); }
        const continuation = engine("continue", {...state.request, continuation: {
          completion: {completion_id: `native-turn:${identity}`, status: status === "interrupted" ? "cancelled" : status,
            continuation_required: next !== null, evidence_refs: [`native-turn-completed:${eventDigest}`, ...state.stops.keys()].sort()},
          options: next?.options ?? [], ...(next ? {next_action: next.next_action} : {})}});
        try { options.on_continuation?.(freezeResult({event, decision: continuation})); }
        catch { return fail('events.continuation-retention-failed'); }
        // This closes a transport turn, never asserts that the user's goal succeeded.
        state.terminal = {ok: continuation.ok, kind: continuation.kind, phase: "completion", completion_scope: "native-turn-only",
          binding_digest: state.binding_digest, event_digest: eventDigest, decision: continuation, stdout: {}, replayed: false};
        return result(state.terminal);
      }
      if (state.terminal) return fail("events.turn-already-completed");
      if (typeof event.cwd !== "string" || realpathSync(event.cwd) !== state.cwd) return fail("events.cwd-mismatch");
      const common = ["hook_event_name", "session_id", "turn_id", "cwd", "transcript_path", "model", "permission_mode"];
      if (event.hook_event_name === "PreToolUse") {
        if (Object.keys(event).some(name => ![...common, "tool_name", "tool_use_id", "tool_input"].includes(name))) return fail("events.tool-field-unsupported");
        if (!id(event.tool_name) || !id(event.tool_use_id) || !Object.hasOwn(event, "tool_input")) return fail("events.tool-identity-required");
        const previous = state.tools.get(event.tool_use_id);
        if (previous && previous.event_digest !== eventDigest) return invalidate(state, event, 'events.tool-revision-conflict');
        if (!previous && state.tools.size >= maxTools) return fail("events.tool-limit");
        // Retain every validated attempt, including proposals whose binding
        // is refused. A changed body under the same ID is never a new tool.
        state.tools.set(event.tool_use_id, {event_digest: eventDigest});
        let effect;
        try {effect=options.tool_effect_for_event?.(freezeResult({event,request:state.request,binding_digest:state.binding_digest}));}
        catch {return result({ok:false,kind:'block',reason_codes:['events.tool-proposal-unverified'],stdout:{hookSpecificOutput:{hookEventName:'PreToolUse',
          permissionDecision:'deny',permissionDecisionReason:'ARE could not bind the exact file proposal.'}}});}
        const decision = engine("effect", {...state.request, effect: effect ?? {
          method: event.tool_name === "apply_patch" ? "item/fileChange/requestApproval" : "item/commandExecution/requestApproval",
          item_id: event.tool_use_id, proposal: {tool_name: event.tool_name, tool_input: event.tool_input}}});
        const evidence = {schema_version: "are.bound-tool-evidence/v1", binding_digest: state.binding_digest, event_digest: eventDigest,
          kind: decision.kind, result_digest: decision.result_digest ?? null, reason_codes: decision.reason_codes ?? decision.result?.value?.reason_codes ?? [],
          ...(effect ? {effect_proposal_digest:digestValue(effect)} : {}),authority_effect: "none"};
        // A gate is not an approval. Until an exact approval is bound to this
        // proposal, the strict hosted path must not let the host execute it.
        const denied = enforceSupportedToolBlocks && (!decision.ok || decision.kind === "block" || decision.kind === "gate");
        const hookSpecificOutput = {hookEventName: "PreToolUse", additionalContext:
          (denied
            ? "ARE withheld this exact bound tool proposal. The host's supported tool-hook path must enforce the denial; other tool paths remain unverified.\n"
            : "ARE evaluated this exact proposal against its originating request. This is advisory evidence, not permission. Preserve existing user authorization and host approval rules; unavailable bindings never authorize a fallback.\n")
          + JSON.stringify(evidence)};
        if (denied) {
          hookSpecificOutput.permissionDecision = "deny";
          hookSpecificOutput.permissionDecisionReason = decision.kind === "gate"
            ? "ARE requires a separate decision for this bound tool proposal."
            : "ARE blocked this bound tool proposal.";
        }
        const stdout = {hookSpecificOutput};
        const observed = {ok: decision.ok, kind: decision.kind, phase: "tool", binding_digest: state.binding_digest, event_digest: eventDigest,
          decision, stdout, replayed: Boolean(previous)};
        return result(observed);
      }
      if (event.hook_event_name === "Stop") {
        if (Object.keys(event).some(name => ![...common, "stop_hook_active", "last_assistant_message"].includes(name))) return fail("events.stop-field-unsupported");
        if (typeof event.stop_hook_active !== "boolean" || !(event.last_assistant_message === null || typeof event.last_assistant_message === "string")) return fail("events.stop-payload-invalid");
        if (!state.stops.has(eventDigest) && state.stops.size >= maxTools) return fail("events.stop-limit");
        const replayed = state.stops.has(eventDigest); state.stops.set(eventDigest, true);
        return result({ok: true, kind: "observed", phase: "stop", binding_digest: state.binding_digest, event_digest: eventDigest,
          completion_scope: "none-await-native-terminal", stdout: {}, replayed});
      }
      return fail("events.unsupported-event");
    } catch (error) { return fail(error.message?.startsWith("hook.") ? error.message : "events.invalid-or-unavailable"); }
  }

  return Object.freeze({observe, clear: () => turns.clear(), size: () => turns.size,
    // Internal hosted-controller closure only. Its existing durable owner has
    // already settled this exact native notification; do not rerun continue
    // with different in-memory Stop evidence or write a second terminal.
    releaseOwnedCompletion: (event, settlement) => {
      if (!record(event) || event.method !== 'turn/completed' || !id(event.params?.threadId)
        || !id(event.params?.turn?.id) || !['completed','failed','interrupted'].includes(event.params.turn.status)
        || settlement?.ok !== true || settlement.phase !== 'completion'
        || settlement.event_digest !== digestValue(event)
        || settlement.completion_scope !== 'native-turn-only' || settlement.authority_effect !== 'none') return false;
      return turns.delete(key(event.params.threadId, event.params.turn.id));
    },
    releaseCompleted: (sessionId, turnId) => {
      const identity = key(sessionId, turnId);
      return turns.get(identity)?.terminal ? turns.delete(identity) : false;
    }});
}
