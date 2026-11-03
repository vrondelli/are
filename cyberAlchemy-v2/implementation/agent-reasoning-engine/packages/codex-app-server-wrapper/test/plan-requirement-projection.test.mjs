import assert from 'node:assert/strict';
import test from 'node:test';
import {projectNativeContextMessage, restoreNativeContextMessage, NATIVE_CONTEXT_MANIFEST_KEY,
  NATIVE_CONTEXT_DATA_PREFIX, MAX_NATIVE_CONTEXT_CHUNK_BYTES} from '../src/plan-requirement-projection.mjs';

const selected = {framing_schema: 'are.native-context-manifest/v2'};
const message = () => ({jsonrpc: '2.0', id: 7, method: 'turn/start', params: {threadId: 'native-text-test',
  additionalContext: {'cyberalchemy.are.context-delivery': {kind: 'application',
    value: JSON.stringify({literal: '日本語 🦉 "quoted" \\ exact text\n'.repeat(240)})},
  'cyberalchemy.request-context': {kind: 'application', value: '{"raw_request":"exact  original"}'}}}});

test('explicit raw text framing avoids nested escaping and restores the exact application bytes', () => {
  const source = message(), old = projectNativeContextMessage(source), projected = projectNativeContextMessage(source, selected);
  assert.deepEqual(restoreNativeContextMessage(projected, selected), source);
  assert.deepEqual(projectNativeContextMessage(source, selected), projected);
  assert.ok(Buffer.byteLength(JSON.stringify(projected)) < Buffer.byteLength(JSON.stringify(old)));
  for (const entry of Object.values(projected.params.additionalContext)) assert.ok(Buffer.byteLength(entry.value) <= MAX_NATIVE_CONTEXT_CHUNK_BYTES);
  assert.throws(() => restoreNativeContextMessage(projected), /projection-invalid/);
  assert.throws(() => restoreNativeContextMessage(old, selected), /projection-invalid/);
});

for (const mutate of [
  (context, manifest) => {manifest.extra = true;},
  (context, manifest) => {manifest.schema_version = 'are.native-context-chunk/v1';},
  (context, manifest) => {manifest.sources.push(manifest.sources[0]);},
  (context, manifest) => {manifest.sources[0].chunk_keys.reverse();},
  (context, manifest) => {manifest.sources[0].chunk_keys[1] = manifest.sources[0].chunk_keys[0];},
  (context, manifest) => {manifest.sources[0].source_key = 'unknown-source';},
  (context, manifest) => {manifest.sources[0].source_value_digest = {fake: true};},
  (context, manifest) => {delete context[manifest.sources[0].chunk_keys[0]];},
  (context, manifest) => {context[manifest.sources[0].chunk_keys[0]].value += 'substituted';},
  (context, manifest) => {context[manifest.sources[0].chunk_keys[0]].value = 'a'.repeat(3001);},
  (context, manifest) => {context[manifest.sources[0].chunk_keys[0]].extra = true;},
  (context, manifest) => {context[NATIVE_CONTEXT_DATA_PREFIX + '9999'] = {kind: 'application', value: 'orphan'};},
  (context, manifest) => {context[manifest.sources[0].source_key] = {kind: 'application', value: 'conflicting original'};},
  (context, manifest) => {context['cyberalchemy.are.context-chunk.0000'] = {kind: 'application', value: 'mixed-version'};},
  (context, manifest) => {context['cyberalchemy.request-context'].extra = {secret: 'must not copy'};},
  (context, manifest) => {for (let n = 0; n < 150; n++) context['extra:' + n] = {kind: 'application', value: 'small'};},
  (context, manifest) => {context['x'.repeat(524289)] = {kind: 'application', value: 'small'};},
]) test('closed raw text framing refuses missing, reordered, substituted or mixed material: ' + mutate.toString(), () => {
  const projected = structuredClone(projectNativeContextMessage(message(), selected));
  const context = projected.params.additionalContext, manifest = JSON.parse(context[NATIVE_CONTEXT_MANIFEST_KEY].value);
  mutate(context, manifest); context[NATIVE_CONTEXT_MANIFEST_KEY].value = JSON.stringify(manifest);
  assert.throws(() => restoreNativeContextMessage(projected, selected), /projection-invalid/);
});

test('source framing rejects reserved keys, unknown versions, oversized sources and excessive chunk count', () => {
  assert.throws(() => projectNativeContextMessage(message(), {framing_schema: 'unknown'}));
  for (const key of [NATIVE_CONTEXT_MANIFEST_KEY, NATIVE_CONTEXT_DATA_PREFIX + '0000', 'cyberalchemy.are.context-chunk.0000']) {
    const source = message(); source.params.additionalContext[key] = {kind: 'application', value: 'foreign'};
    assert.throws(() => projectNativeContextMessage(source, selected));
  }
  const source = message(); source.params.additionalContext['cyberalchemy.are.context-delivery'].value = 'x'.repeat(262145);
  assert.throws(() => projectNativeContextMessage(source, selected));
});

// Open Questions: native provider interpretation and activation remain separate
// from this exact bounded source representation and independently bound receipt.
