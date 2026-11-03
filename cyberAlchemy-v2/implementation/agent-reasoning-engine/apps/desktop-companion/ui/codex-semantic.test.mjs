import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {emptyCodexSemanticObservation, validCodexSemanticObservation} from '../../../packages/codex-app-server-wrapper/src/codex-semantic-observation.mjs';

const app = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const rust = readFileSync(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
const ref = `backend-thread:${'a'.repeat(64)}`;
const summary = status => ({...emptyCodexSemanticObservation(ref, status),
  checkpoint_digest: 'b'.repeat(64), event_digest: 'c'.repeat(64),
  ...(status === 'result-retained' ? {result_digest: 'd'.repeat(64), disposition: 'evaluated', evaluator_calls: 1} : {})});
function fixture() {
  const nodes = new Map();
  const node = () => ({hidden: false, textContent: '', children: [], dataset: {}, classList: {toggle() {}, remove() {}},
    setAttribute() {}, addEventListener() {}, focus() {}, replaceChildren(...children) {this.children = children;},
    append(...children) {this.children.push(...children);}});
  const document = {documentElement: {dataset: {page: 'test'}}, createElement: node,
    getElementById(id) {if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id);}};
  const context = vm.createContext({document, setTimeout, clearTimeout, TextEncoder,
    globalThis: {__TAURI__: {core: {invoke: async () => ({})}}}});
  vm.runInContext(app, context);
  return {context, nodes};
}
const text = node => [node.textContent, ...(node.children ?? []).map(text)].join(' ');

test('actual Node and dashboard readers agree on the closed optional semantic contract', () => {
  const {context} = fixture();
  for (const value of [undefined, null, ...['disabled', 'not-retained', 'unavailable'].map(status => emptyCodexSemanticObservation(ref, status)),
    summary('preparation-retained'), summary('result-retained'), {...summary('result-retained'), disposition: 'block', evaluator_calls: 0}]) {
    assert.equal(validCodexSemanticObservation(value, ref), true);
    assert.equal(context.validCodexSemanticObservation(value, ref), true);
  }
  for (const patch of [{prompt: 'private'}, {raw_reasoning: 'private'}, {status: 'running'}, {source: 'transport'},
    {thread_ref: `backend-thread:${'f'.repeat(64)}`}, {checkpoint_digest: null}, {authority_effect: 'grant'}, {evaluator_calls: 2}]) {
    const value = {...summary('result-retained'), ...patch};
    assert.equal(validCodexSemanticObservation(value, ref), false);
    assert.equal(context.validCodexSemanticObservation(value, ref), false);
  }
});

test('actual dashboard thread cards show retained checkpoints and remove outcome claims when stale or unsupported', () => {
  const {context, nodes} = fixture();
  const thread = {threadRef: ref, consumerRef: `gateway-consumer:${'e'.repeat(64)}`, phase: 'turn-active',
    reasoningEpochDigest: 'a'.repeat(64), checkpointDigest: 'b'.repeat(64), learningFeedback: null};
  const paint = (semanticEvaluation, stale = false) => {
    context.paintThreadRows([{...thread, semanticEvaluation}], Date.now(), stale);
    return text(nodes.get('thread-list'));
  };
  assert.match(paint(summary('preparation-retained')), /preparation checkpoint retained; evaluation activity is not observed/);
  assert.match(paint(summary('result-retained')), /result checkpoint retained: evaluated · 1 evaluator calls/);
  const stale = paint(summary('result-retained'), true);
  assert.match(stale, /Semantic checkpoints unavailable: observation is stale/);
  assert.doesNotMatch(stale, /Semantic result|evaluated ·/);
  assert.match(paint(undefined), /unavailable from this peer/);
  assert.match(paint({...summary('result-retained'), raw_reasoning: 'PRIVATE'}), /unavailable from this peer/);
  assert.doesNotMatch(paint({...summary('result-retained'), raw_reasoning: 'PRIVATE'}), /PRIVATE/);
  const foreign = paint({...summary('result-retained'), thread_ref: `backend-thread:${'f'.repeat(64)}`});
  assert.match(foreign, /unavailable from this peer/);
  assert.doesNotMatch(foreign, /Semantic result|evaluated ·/);
});

test('native source bridge validates and joins the optional wire row without invoking operational commands', () => {
  assert.match(rust, /fn project_codex_semantic\(value: Option<&Value>, thread_ref: &Value\)/);
  assert.match(rust, /"semanticEvaluation": project_codex_semantic\(thread.get\("semantic_evaluation"\), &thread\["thread_ref"\]/);
  const fn = rust.slice(rust.indexOf('fn project_codex_semantic'), rust.indexOf('fn project_learning_feedback'));
  assert.match(fn, /row.len\(\) != keys.len\(\)/);
  assert.match(fn, /&value\["thread_ref"\] != thread_ref/);
  assert.doesNotMatch(fn, /Command::|invoke\(|turn\/start|install|activate/);
});
