import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {dirname, join} from "node:path";
import {nativeTest as test, deferNativeDshModule} from './fixtures/native-test-policy.mjs';
import {pathToFileURL} from "node:url";

import {projectDshWebHistoryEvent, projectDshWebHistoryPage,
  projectDshWebHistorySnapshot, dshNativeAnswerEvidence, dshNativeLearningCompletion} from "../src/web-history-projection.mjs";
import {canonicalJson, digestValue} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {createInteractionLearningLifecycle} from '../../codex-app-server-wrapper/src/interaction-learning-lifecycle.mjs';
import {createReasoningStateLedger} from '../../reasoning-state-runtime/index.mjs';
import {materializeIntentContract} from '../../request-intent-runtime/index.mjs';

const require = createRequire(import.meta.url);
const dshRequire = createRequire(require.resolve("@deepseek-ai/dsh/package.json"));
const sessionControllerEntry = dshRequire.resolve("@deepseek-ai/dsh-api-session-controller");
const {assertSessionWireEvent} = await deferNativeDshModule(() => import(pathToFileURL(join(dirname(sessionControllerEntry),
  "types/client/session-wire-event.js")).href));
const {Session} = await deferNativeDshModule(() => import(pathToFileURL(dshRequire.resolve('@deepseek-ai/dsh-session')).href));

function nativeLearningFixture({content = [{type: 'reasoning', text: 'private chain of thought'},
  {type: 'text', text: 'actual public answer'}], reason = {kind: 'completed'}, secondPrompt = false, secondAnswer = false} = {}) {
  const session = Session.create('native-learning-session');
  session.append('turn/start', {turn: 1});
  const prompt = session.append('user/message', {id: 'prompt-message', role: 'user',
    source: {kind: 'user', rpcId: 'native-request'}, content: [{type: 'text', text: 'Explain context'}]}, {surfaceOp: 'append'});
  if (secondPrompt) session.append('user/message', {id: 'second-prompt', role: 'user',
    source: {kind: 'user', rpcId: 'another-request'}, content: [{type: 'text', text: 'Another question'}]}, {surfaceOp: 'append'});
  session.append('assistant/message', {turn: 1, step: 1, stream: [],
    message: {id: 'answer-message', role: 'assistant', source: {kind: 'model', provider: 'local', model: 'fixture'}, content}},
  {surfaceOp: 'append'});
  if (secondAnswer) session.append('assistant/message', {turn: 1, step: 2, stream: [],
    message: {id: 'later-answer', role: 'assistant', source: {kind: 'model', provider: 'local', model: 'fixture'},
      content: [{type: 'text', text: 'another public answer'}]}}, {surfaceOp: 'append'});
  const terminal = session.append('turn/end', {turn: 1, reason});
  const thread_ref = `backend-thread:${digestValue({adapter: 'deepseek-harness-web/are-v1', session_id: session.id})}`;
  const input = {prompt_seq: prompt.seq, native_turn: 1, terminal, thread_ref,
    request_id: 'native-request', request_ref: `learning:${canonicalJson([thread_ref, 'native-request'])}`};
  return {session, input};
}

test('actual native Session public answer feeds the shared exact-episode learning writer without Codex completion fiction', () => {
  const {session, input} = nativeLearningFixture();
  const before = session.snapshotEvents();
  const decoded = dshNativeLearningCompletion(session, input);
  assert.equal(decoded.ok, true, JSON.stringify(decoded));
  assert.equal(decoded.completion.output, 'actual public answer');
  assert.equal(decoded.completion.completion_status, 'completed');
  assert.equal(decoded.completion.turn_id, digestValue({session_id: session.id, turn: 1}));
  assert.match(decoded.completion.evidence_ref, /^dsh-native:/u);
  assert.equal(Object.isFrozen(decoded.completion), true);
  assert.doesNotMatch(JSON.stringify(decoded), /private chain of thought|turn\/completed|agentMessage/u);
  const ledger = createReasoningStateLedger();
  const life = createInteractionLearningLifecycle({ledger, configuration: {
    enabled: true, participant_ref: 'private-host-fixture', product_ref: 'ARE', policy: {mode: 'observe'}},
  input_provider: () => ({})});
  const prepared = life.prepare({id: input.request_id, params: {threadId: input.thread_ref,
    input: [{type: 'text', text: 'Explain context'}]}});
  assert.equal(prepared.request.request_ref, input.request_ref);
  const intent = materializeIntentContract({request_ref: input.request_ref, request_digest: digestValue('Explain context'),
    objective: 'Explain context', target: 'response', disposition: 'act'});
  assert.equal(life.dispatch(prepared, digestValue('fixture-owned-dispatch'), digestValue('fixture-context'), intent).ok, true);
  assert.equal(life.bind(input.request_id, input.thread_ref, decoded.completion.turn_id).ok, true);
  assert.equal(life.completeObservedTurn(decoded.completion).ok, true);
  assert.equal(life.completeObservedTurn(decoded.completion).disposition, 'replayed');
  const turn = life.inspect({detail: true}).turns[input.request_ref];
  assert.equal(turn.response_present, true); assert.equal(turn.completion_status, 'completed');
  assert.equal(turn.outcome.evidence_ref, decoded.completion.evidence_ref);
  assert.doesNotMatch(JSON.stringify(ledger.snapshot()), /private chain of thought|codex:/u);
  assert.equal(life.submitFeedback({thread_id: input.thread_ref, feedback_id: 'actual-note', text: 'Could be clearer'}).disposition, 'pending');
  assert.equal(life.inspect().lesson_count, 0, 'A note/rating is not a correction instruction.');
  assert.deepEqual(session.snapshotEvents(), before, 'Private decoding must not mutate native history.');
});

test('native edit decoding keeps transport identity separate from the verified preparation episode without mutating history', () => {
  const h = nativeLearningFixture();
  const before = h.session.snapshotEvents();
  const preparation_request_id = `${h.session.id}:queue-edit:private-fixture`;
  const edited = {...h.input, preparation_request_id,
    request_ref: `learning:${canonicalJson([h.input.thread_ref, preparation_request_id])}`};
  const result = dshNativeLearningCompletion(h.session, edited);
  assert.equal(result.ok, true); assert.equal(result.completion.request_ref, edited.request_ref);
  assert.equal(result.completion.output, 'actual public answer');
  assert.notEqual(result.completion.source_digest, dshNativeLearningCompletion(h.session, h.input).completion.source_digest);
  assert.deepEqual(h.session.snapshotEvents(), before);
  assert.equal(before.find(row => row.type === 'user/message').data.source.rpcId, h.input.request_id);
  for (const value of [null, '', h.input.request_id, 'x'.repeat(257), 'private\u0000edit']) {
    assert.deepEqual(dshNativeLearningCompletion(h.session, {...edited, preparation_request_id: value}).reason_codes,
      ['dsh-learning.native-completion-input-invalid']);
  }
  assert.deepEqual(dshNativeLearningCompletion(h.session, {...edited, request_ref: h.input.request_ref}).reason_codes,
    ['dsh-learning.native-episode-mismatch']);
  assert.deepEqual(dshNativeLearningCompletion(h.session, {...edited, request_id: 'foreign-native'}).reason_codes,
    ['dsh-learning.native-prompt-mismatch']);
  assert.equal(dshNativeLearningCompletion(h.session, {...edited, ignored: true}).ok, false);
});

test('DSH native decoder retains honest unanswered and failure postures, never evaluates partial answers', () => {
  for (const content of [[], [{type: 'text', text: '  '}], [{type: 'reasoning', text: 'private chain of thought'}]]) {
    const h = nativeLearningFixture({content});
    const decoded = dshNativeLearningCompletion(h.session, h.input);
    assert.equal(decoded.ok, true); assert.equal(decoded.completion.output, null);
    assert.equal(decoded.completion.completion_status, 'completed');
  }
  for (const reason of [{kind: 'aborted'}, {kind: 'blocked'}, {kind: 'error', error: {code: 'PRIVATE', message: 'private error'}}]) {
    const h = nativeLearningFixture({reason});
    const decoded = dshNativeLearningCompletion(h.session, h.input);
    assert.equal(decoded.ok, true, JSON.stringify(decoded));
    assert.equal(decoded.completion.output, null); assert.equal(decoded.completion.completion_status, 'noncompleted');
    assert.doesNotMatch(JSON.stringify(decoded), /actual public answer|private error|PRIVATE/u);
  }
});

test('native decoding rejects ambiguity, identity drift, uncommitted terminal and output overflow rather than inventing absence', () => {
  const h = nativeLearningFixture(); const run = change => dshNativeLearningCompletion(h.session, {...h.input, ...change});
  assert.deepEqual(run({request_id: 'another-request', request_ref: `learning:${canonicalJson([h.input.thread_ref, 'another-request'])}`}).reason_codes,
    ['dsh-learning.native-prompt-mismatch']);
  for (const change of [{thread_ref: 'foreign-thread'}, {request_ref: 'foreign-episode'}]) {
    assert.deepEqual(run(change).reason_codes, ['dsh-learning.native-episode-mismatch']);
  }
  assert.deepEqual(run({terminal: {...h.input.terminal}}).reason_codes, ['dsh-learning.native-completion-unverified']);
  for (const change of [{prompt_seq: -1}, {prompt_seq: 9000}]) assert.equal(run(change).ok, false);
  for (const change of [{response_present: true}, {terminal: null}, {native_turn: -1}]) assert.equal(run(change).ok, false);
  const ambiguous = nativeLearningFixture({secondPrompt: true});
  assert.deepEqual(dshNativeLearningCompletion(ambiguous.session, ambiguous.input).reason_codes, ['dsh-learning.native-prompt-ambiguous']);
  const overflow = nativeLearningFixture({content: [{type: 'text', text: 'é'.repeat(16385)}]});
  assert.deepEqual(dshNativeLearningCompletion(overflow.session, overflow.input).reason_codes, ['dsh-learning.native-output-budget-exceeded']);
  const huge = nativeLearningFixture({content: [{type: 'text', text: 'x'.repeat(300000)}]});
  assert.deepEqual(dshNativeLearningCompletion(huge.session, huge.input).reason_codes, ['dsh-learning.native-answer-unverified']);
  const multiple = nativeLearningFixture({secondAnswer: true});
  assert.deepEqual(dshNativeLearningCompletion(multiple.session, multiple.input).reason_codes, ['dsh-learning.native-answer-ambiguous']);
  const replay = dshNativeLearningCompletion(h.session, h.input);
  assert.deepEqual(dshNativeLearningCompletion(h.session, h.input), replay);
});

test("answer evidence requires committed same-turn nonblank public model text after the exact prompt", () => {
  const prompt = {type: "user/message", seq: 5, time: 10, surfaceOp: "append",
    data: {id: "prompt", role: "user", source: {kind: "user"},
      content: [{type: "text", text: "question"}]}};
  const reply = {type: "assistant/message", seq: 6, time: 11, surfaceOp: "append",
    data: {turn: 2, step: 1, stream: [], message: {id: "reply", role: "assistant",
      source: {kind: "model", provider: "local", model: "test"},
      content: [{type: "reasoning", text: "private reasoning"}, {type: "text", text: "public answer"}]}}};
  const terminal = {type: "turn/end", seq: 7, time: 12,
    data: {turn: 2, reason: {kind: "completed"}}};
  const read = events => dshNativeAnswerEvidence({snapshotEvents: (start, end) => {
    assert.equal(start, 5); assert.equal(end, 8); return events;
  }}, {prompt_seq: 5, native_turn: 2, terminal});
  const evidence = read([prompt, reply, terminal]);
  assert.equal(evidence.response_present, true);
  assert.equal(evidence.native_answer_event_seq, 6);
  assert.match(evidence.answer_event_digest, /^[0-9a-f]{64}$/u);
  assert.doesNotMatch(JSON.stringify(evidence), /public answer|private reasoning|question|local|reply/u);
  for (const content of [[], [{type: "text", text: " \n"}], [{type: "reasoning", text: "private"}],
    [{type: "tool-call", arguments: "untrusted"}]]) {
    const absent = read([prompt, {...reply, data: {...reply.data,
      message: {...reply.data.message, content}}}, terminal]);
    assert.equal(absent.response_present, false);
    assert.equal(absent.answer_event_digest, null);
  }
  for (const invalid of [
    {...reply, data: {...reply.data, turn: 1}},
    {...reply, surfaceOp: {startSeq: 0, endSeq: 1}},
    {...reply, type: "assistant/attempt"},
    {...reply, data: {...reply.data, message: {...reply.data.message,
      source: {kind: "plugin", provider: "local", model: "test"}}}},
  ]) assert.equal(read([prompt, invalid, terminal]).response_present, false);
  assert.equal(read([prompt, {...reply, type: "turn/start"}, terminal]).response_present, null);
  assert.equal(read([prompt, reply, {...terminal}]).response_present, null, "terminal must be the committed object");
  assert.equal(read([reply, terminal]).response_present, null, "incomplete native range is unknown");
  let readCalled = false;
  const large = dshNativeAnswerEvidence({snapshotEvents: () => {readCalled = true;}},
    {prompt_seq: 5, native_turn: 2, terminal: {...terminal, seq: 9000}});
  assert.equal(large.response_present, null); assert.equal(readCalled, false);
});

test("history exports only public text and preserves every durable cursor position", () => {
  const user = {type: "user/message", seq: 1, time: 10, surfaceOp: "append",
    data: {id: "user-1", role: "user", source: {kind: "user", rpcId: "user-rpc-1"},
      content: [{type: "text", text: "hello"}]}};
  const assistant = {type: "assistant/message", seq: 3, time: 12, surfaceOp: "append",
    data: {turn: 1, step: 1, stream: [{private: "stream"}], usage: {private: true},
      message: {id: "assistant-1", role: "assistant",
        source: {kind: "model", provider: "local", model: "test", replayState: "private"},
        content: [{type: "reasoning", text: "private reasoning"},
          {type: "text", text: "visible reply"}]}}};
  const hidden = {type: "request/context", seq: 2, time: 11,
    data: {secret: "private context"}};
  const page = projectDshWebHistoryPage({records: [user, hidden, assistant]
    .map((event) => ({type: "event", event})), hasMore: false});
  assert.deepEqual(page.records.map((record) => record.event.seq), [1, 2, 3]);
  assert.deepEqual(page.records[1].event, {type: "are/redacted", seq: 2,
    time: 11, data: {turn: null}, ignorable: true});
  const encoded = JSON.stringify(page);
  for (const privateText of ["private context", "private reasoning",
    "private", "replayState"]) assert.equal(encoded.includes(privateText), false);
  assert.deepEqual(page.records[2].event.data.stream, []);
  assert.equal(page.records[0].event.data.source.rpcId, "user-rpc-1");
  assert.match(encoded, /visible reply/u);
  assert.match(encoded, /hello/u);
  assert.deepEqual(projectDshWebHistoryEvent({...user, data: {...user.data,
    source: {kind: "plugin", plugin: "system"}}}),
  {type: "are/redacted", seq: 1, time: 10, data: {turn: null}, ignorable: true});
});

test("history snapshot strips workspace, projections, and assistant stream", () => {
  const snapshot = projectDshWebHistorySnapshot({type: "snapshot",
    header: {version: 3, id: "session-1", createdAt: 10, cwd: "/private/workspace",
      isSeeded: false, agentPreset: "private"}, cursor: 4, records: [], hasMore: false,
    projections: {asOfSeq: 4, values: {secret: "private"}},
    assistantStream: {activeAttempt: {stream: ["private"]}},
  }, "session-1");
  assert.deepEqual(snapshot, {type: "snapshot", header: {version: 3,
    id: "session-1", createdAt: 10, isSeeded: false}, cursor: 4, records: [],
  hasMore: false, projections: {asOfSeq: 4,
    values: {modelSelection: {next: null}}}});
  assert.throws(() => projectDshWebHistorySnapshot({...snapshot,
    header: {...snapshot.header, id: "foreign"}}, "session-1"),
  /history-snapshot-invalid/u);
  assert.deepEqual(projectDshWebHistorySnapshot({type: "snapshot",
    header: {version: 3, id: "session-1", createdAt: 10}, cursor: 0,
    records: [], hasMore: false}, "session-1", {assistantStream: true}).assistantStream,
  {revision: 0});
});

test("unknown content cannot become visible through a text-only history page", () => {
  const event = {type: "assistant/message", seq: 0, time: 1, surfaceOp: "append",
    data: {turn: 1, step: 1, message: {id: "assistant-1", role: "assistant",
      source: {kind: "model", provider: "local", model: "test"},
      content: [{type: "tool-call", arguments: "private"}]}}};
  assert.equal(projectDshWebHistoryEvent(event).type, "are/redacted");
  assert.throws(() => projectDshWebHistoryEvent({...event, seq: -1}),
    /history-event-invalid/u);
});

test("malformed public identifiers and turn boundaries remain redacted", () => {
  const assistant = {type: "assistant/message", seq: 1, time: 10,
    surfaceOp: "append", data: {turn: 1, step: 1, message: {
      id: "reply-1", role: "assistant", source: {kind: "model",
        provider: "local", model: "test"}, content: [{type: "text", text: "visible"}]}}};
  const project = (event) => projectDshWebHistoryEvent(event).type;
  assert.equal(project({...assistant, data: {...assistant.data, turn: -1}}), "are/redacted");
  assert.equal(project({...assistant, data: {...assistant.data, step: -1}}), "are/redacted");
  for (const model of ["", "secret\nheader", "m".repeat(257)]) {
    assert.equal(project({...assistant, data: {...assistant.data, message: {
      ...assistant.data.message, source: {...assistant.data.message.source, model}}}}),
    "are/redacted");
  }
  assert.equal(project({...assistant, data: {...assistant.data, message: {
    ...assistant.data.message, source: {...assistant.data.message.source,
      provider: "provider\u0000private"}}}}), "are/redacted");
  assert.equal(project({...assistant, data: {...assistant.data, message: {
    ...assistant.data.message, id: "reply\nprivate"}}}), "are/redacted");
  assert.equal(project({type: "turn/end", seq: 2, time: 11,
    data: {turn: 1, reason: {kind: "unrecognized-private-reason"}}}), "are/redacted");
});

test("pinned DSH client event validator accepts redacted and visible history events", () => {
  const redacted = projectDshWebHistoryEvent({type: "request/context", seq: 0,
    time: 10, data: {secret: "hidden"}});
  const assistant = projectDshWebHistoryEvent({type: "assistant/message", seq: 1,
    time: 11, surfaceOp: "append", data: {turn: 1, step: 1,
      message: {id: "reply-1", role: "assistant", source: {kind: "model",
        provider: "local", model: "test"}, content: [{type: "text", text: "visible"}]}}});
  const opening = projectDshWebHistorySnapshot({type: "snapshot", header: {
    version: 3, id: "session-1", createdAt: 1}, cursor: 0,
  records: [{type: "event", event: redacted}], hasMore: false}, "session-1",
  {assistantStream: true});
  for (const record of opening.records) assert.doesNotThrow(() => assertSessionWireEvent(record.event));
  assert.doesNotThrow(() => assertSessionWireEvent(assistant));
  assert.deepEqual(opening.assistantStream, {revision: 0});
  assert.equal(assistant.data.message.content[0].text, "visible");
});

test("history retains minimal turn boundaries for live DSH assembly without failure details", () => {
  const input = [
    {type: "turn/start", seq: 0, time: 10, data: {turn: 1, private: "secret"}},
    {type: "step/start", seq: 1, time: 11, data: {turn: 1, step: 1, private: "secret"}},
    {type: "step/end", seq: 2, time: 12, data: {turn: 1, step: 1, private: "secret"}},
    {type: "turn/end", seq: 3, time: 13, data: {turn: 1,
      reason: {kind: "error", error: {code: "PRIVATE", message: "secret"}}}},
  ];
  const projected = input.map(projectDshWebHistoryEvent);
  assert.deepEqual(projected.map(event => event.type), input.map(event => event.type));
  assert.deepEqual(projected.map(event => event.data), [{turn: 1}, {turn: 1, step: 1},
    {turn: 1, step: 1}, {turn: 1, reason: {kind: "error",
      error: {code: "ARE_REDACTED", message: "Failure details redacted"}}}]);
  for (const event of projected) assert.doesNotThrow(() => assertSessionWireEvent(event));
  assert.equal(JSON.stringify(projected).includes("secret"), false);
});
