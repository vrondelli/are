import {canonicalJson, digestValue, freezeResult} from "../../codex-app-server-wrapper/src/canonical.mjs";

const MAX_TEXT_BYTES = 256 * 1024;
const REDACTED_TYPE = "are/redacted";

function textBlocks(blocks, {assistant = false} = {}) {
  if (!Array.isArray(blocks) || blocks.length > 64) return null;
  const result = [];
  for (const block of blocks) {
    if (!block || typeof block !== "object" || typeof block.type !== "string") return null;
    if (block.type === "reasoning" && assistant) continue;
    if (block.type !== "text" || typeof block.text !== "string") return null;
    result.push({type: "text", text: block.text});
  }
  if (Buffer.byteLength(JSON.stringify(result)) > MAX_TEXT_BYTES) return null;
  return result;
}

function messageId(value) {
  return typeof value === "string" && value.length > 0
    && Buffer.byteLength(value) <= 256 && !/[\u0000-\u001f\u007f]/u.test(value);
}

function modelLabel(value) {
  return typeof value === "string" && value.length > 0
    && Buffer.byteLength(value) <= 256 && !/[\u0000-\u001f\u007f]/u.test(value);
}

function safeUser(event) {
  const data = event.data;
  if (event.surfaceOp !== "append" || !data || data.role !== "user"
    || data.source?.kind !== "user" || !messageId(data.id)) return null;
  const content = textBlocks(data.content);
  if (!content || content.length === 0) return null;
  return {id: data.id, role: "user", content, source: {kind: "user",
    ...(messageId(data.source.rpcId) ? {rpcId: data.source.rpcId} : {})}};
}

function safeAssistant(event) {
  const data = event.data;
  const message = data?.message;
  if (event.surfaceOp !== "append" || !message || message.role !== "assistant"
    || message.source?.kind !== "model" || !messageId(message.id)
    || !Number.isSafeInteger(data.turn) || data.turn < 0
    || !Number.isSafeInteger(data.step) || data.step < 0
    || !modelLabel(message.source.provider) || !modelLabel(message.source.model)) {
    return null;
  }
  const content = textBlocks(message.content, {assistant: true});
  if (content === null) return null;
  return {turn: data.turn, step: data.step, stream: [],
    message: {id: message.id, role: "assistant", content,
      source: {kind: "model", provider: message.source.provider, model: message.source.model}}};
}

// Only the private Host calls this with its admitted prompt sequence and a
// committed native terminal. Labels alone are not origin authentication: the
// qualified installed graph and Session admission remain required.
export function dshNativeAnswerEvidence(session, {prompt_seq, native_turn, terminal}) {
  return nativeAnswerSlice(session, {prompt_seq, native_turn, terminal}).evidence;
}

function nativeAnswerSlice(session, {prompt_seq, native_turn, terminal}) {
  const base = {schema_version: "are.dsh-native-answer-evidence/v1",
    native_prompt_event_seq: prompt_seq, native_terminal_event_seq: terminal?.seq ?? null,
    response_present: null, native_answer_event_seq: null, answer_event_digest: null};
  const unknown = {evidence: base, events: null, answer: null};
  if (!Number.isSafeInteger(prompt_seq) || prompt_seq < 0
    || !Number.isSafeInteger(terminal?.seq) || terminal.seq <= prompt_seq
    || terminal.type !== "turn/end" || terminal.data?.turn !== native_turn
    || terminal.seq - prompt_seq > 8192) return unknown;
  const events = session.snapshotEvents(prompt_seq, terminal.seq + 1);
  if (events.length !== terminal.seq - prompt_seq + 1 || events.at(-1) !== terminal
    || events[0]?.type !== "user/message" || !safeUser(events[0])
    || events.some((event, index) => event.seq !== prompt_seq + index
      || event.type === "turn/start")) return unknown;
  const answer = events.find(event => event.type === "assistant/message"
    && event.data?.turn === terminal.data.turn
    && safeAssistant(event)?.message.content.some(block => block.text.trim() !== ""));
  return {events, answer: answer ?? null, evidence: {...base, response_present: !!answer,
    native_answer_event_seq: answer?.seq ?? null,
    answer_event_digest: answer ? digestValue(answer) : null}};
}

/** Decode a private owned native slice, never synthesize a Codex completion.
 * The Host must separately prove active ownership, admission and native flush.
 * Unknown/oversized/ambiguous slices cannot be downgraded to "no answer".
 */
export function dshNativeLearningCompletion(session, input) {
  return decodeNativeCompletion(session, input, 'learning');
}

/** Native semantic episode identity, never a Codex turn notification. */
export function dshNativeSemanticCompletion(session, input) {
  return decodeNativeCompletion(session, input, 'semantic');
}

function decodeNativeCompletion(session, input, episodeKind) {
  const pending = reason => freezeResult({ok: false, reason_codes: [reason], authority_effect: 'none'});
  const edited = input && Object.hasOwn(input, 'preparation_request_id');
  const keys = ['native_turn', 'prompt_seq', 'request_id', 'request_ref', 'terminal', 'thread_ref',
    ...(edited ? ['preparation_request_id'] : [])].sort().join(',');
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).sort().join(',') !== keys
    || !messageId(session?.id) || !messageId(input.request_id)
    || edited && (!messageId(input.preparation_request_id) || input.preparation_request_id === input.request_id)
    || !messageId(input.thread_ref) || typeof input.request_ref !== 'string'
    || !input.request_ref.trim() || input.request_ref !== input.request_ref.trim()
    || Buffer.byteLength(input.request_ref) > 1024 || /[\u0000-\u001f\u007f]/u.test(input.request_ref)
    || !Number.isSafeInteger(input.native_turn) || input.native_turn < 0
    || !['completed', 'aborted', 'blocked', 'error'].includes(input.terminal?.data?.reason?.kind)) {
    return pending('dsh-learning.native-completion-input-invalid');
  }
  const slice = nativeAnswerSlice(session, input);
  if (slice.evidence.response_present === null) return pending('dsh-learning.native-completion-unverified');
  if (input.thread_ref !== `backend-thread:${digestValue({adapter: 'deepseek-harness-web/are-v1', session_id: session.id})}`
    || input.request_ref !== `${episodeKind}:${canonicalJson([input.thread_ref, edited ? input.preparation_request_id : input.request_id])}`) {
    return pending('dsh-learning.native-episode-mismatch');
  }
  if (slice.events[0].data.source.rpcId !== input.request_id) return pending('dsh-learning.native-prompt-mismatch');
  if (slice.events.slice(1).some(event => event.type === 'user/message')) {
    return pending('dsh-learning.native-prompt-ambiguous');
  }
  const replies = slice.events.filter(event => event.type === 'assistant/message'
    && event.data?.turn === input.native_turn);
  if (replies.some(event => safeAssistant(event) === null)) {
    return pending('dsh-learning.native-answer-unverified');
  }
  if (replies.filter(event => safeAssistant(event).message.content.some(block => block.text.trim())).length > 1) {
    return pending('dsh-learning.native-answer-ambiguous');
  }
  const completed = input.terminal.data.reason.kind === 'completed';
  const output = completed && slice.answer
    ? safeAssistant(slice.answer).message.content.map(block => block.text).join('\n') : null;
  if (output !== null && Buffer.byteLength(output) > 32768) return pending('dsh-learning.native-output-budget-exceeded');
  // This identity split is decoding only. The private owner must first prove
  // the edit's native receipt and checked preparation/model-entry binding.
  const preparation = edited ? {preparation_request_id: input.preparation_request_id} : {};
  const source_digest = digestValue({prompt: slice.events[0], answer: slice.answer, terminal: input.terminal, ...preparation});
  return freezeResult({ok: true, completion: {
    request_ref: input.request_ref, thread_id: input.thread_ref,
    turn_id: digestValue({session_id: session.id, turn: input.native_turn}), source_digest,
    completion_status: completed ? 'completed' : 'noncompleted', output,
    evidence_ref: `dsh-native:${digestValue({session_id: session.id, request_id: input.request_id, ...preparation})}:${input.terminal.seq}`,
  }, authority_effect: 'none'});
}

function safeBoundary(event) {
  if (!Number.isSafeInteger(event.data?.turn) || event.data.turn < 0) return null;
  const turn = event.data.turn;
  if (event.type === "turn/start") return {turn};
  if (event.type === "step/start" || event.type === "step/end") {
    return Number.isSafeInteger(event.data.step) && event.data.step >= 0
      ? {turn, step: event.data.step} : null;
  }
  if (event.type !== "turn/end") return null;
  const kind = event.data.reason?.kind;
  if (!["completed", "aborted", "blocked", "error"].includes(kind)) return null;
  if (kind === "error") return {turn, reason: {kind,
    error: {code: "ARE_REDACTED", message: "Failure details redacted"}}};
  if (kind === "aborted") {
    const cause = event.data.reason.reason?.kind;
    return {turn, reason: {kind,
      reason: {kind: ["user", "parent", "hook", "disposed", "legacy"].includes(cause)
        ? cause : "legacy"}}};
  }
  return {turn, reason: {kind}};
}

/** Preserve native sequence positions while exporting only this profile's public text. */
export function projectDshWebHistoryEvent(event) {
  if (!event || !Number.isSafeInteger(event.seq) || event.seq < 0
    || !Number.isSafeInteger(event.time) || event.time < 0) {
    throw new Error("dsh-web.history-event-invalid");
  }
  const boundary = ["turn/start", "turn/end", "step/start", "step/end"].includes(event.type);
  const data = event.type === "user/message" ? safeUser(event)
    : event.type === "assistant/message" ? safeAssistant(event)
      : boundary ? safeBoundary(event) : null;
  if (data === null) return {type: REDACTED_TYPE, seq: event.seq,
    time: event.time, data: {turn: null}, ignorable: true};
  return {type: event.type, seq: event.seq, time: event.time, data,
    ...(boundary ? {} : {surfaceOp: "append"})};
}

export function projectDshWebHistoryRecord(record) {
  if (record?.type !== "event") throw new Error("dsh-web.history-record-invalid");
  return {type: "event", event: projectDshWebHistoryEvent(record.event)};
}

export function projectDshWebHistoryPage(page) {
  if (!page || !Array.isArray(page.records) || typeof page.hasMore !== "boolean") {
    throw new Error("dsh-web.history-page-invalid");
  }
  return {records: page.records.map(projectDshWebHistoryRecord), hasMore: page.hasMore};
}

export function projectDshWebHistorySnapshot(frame, sessionId, {assistantStream = false} = {}) {
  if (frame?.type !== "snapshot" || frame.header?.id !== sessionId
    || !Number.isSafeInteger(frame.header.createdAt)
    || !Number.isSafeInteger(frame.cursor) || frame.cursor < -1
    || !Array.isArray(frame.records) || typeof frame.hasMore !== "boolean") {
    throw new Error("dsh-web.history-snapshot-invalid");
  }
  return {type: "snapshot", header: {version: frame.header.version,
    id: sessionId, createdAt: frame.header.createdAt, isSeeded: false},
  cursor: frame.cursor, records: frame.records.map(projectDshWebHistoryRecord),
  hasMore: frame.hasMore, projections: {asOfSeq: frame.cursor,
    values: {modelSelection: {next: null}}},
  ...(assistantStream ? {assistantStream: {revision: 0}} : {})};
}
