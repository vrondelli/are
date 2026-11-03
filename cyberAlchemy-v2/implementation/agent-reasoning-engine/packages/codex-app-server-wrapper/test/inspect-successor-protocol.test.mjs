import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inspectProtocolSchemas, inspectSuccessorDirectory} from '../scripts/inspect-successor-protocol.mjs';
import {createCodexHostMethodPolicy} from '../src/host-method-policy.mjs';

function fixture() {
  const branch = (method, params = {properties: {threadId: {type: 'string'}}, required: ['threadId']}) => ({
    properties: {method: {enum: [method]}, params}, required: ['method', 'params']});
  const schemas = {'ClientRequest.json': {oneOf: [branch('turn/start')]},
    'ClientNotification.json': {oneOf: [branch('initialized')]},
    'ServerRequest.json': {oneOf: [branch('item/tool/requestUserInput')]},
    'ServerNotification.json': {oneOf: [branch('turn/completed')]}};
  const predecessor = {schema_version: 'are.codex-host-client-method-catalog/v1',
    client_request_methods: ['turn/start'], client_notification_methods: ['initialized'],
    server_request_methods: ['item/tool/requestUserInput'], server_notification_methods: ['turn/completed'],
    admitted_gateway_requests: ['turn/start'], admitted_gateway_notifications: ['initialized']};
  for (const kind of ['server_request', 'server_notification']) {
    predecessor[`${kind}_required_thread_id_methods`] = predecessor[`${kind}_methods`];
    predecessor[`${kind}_optional_thread_id_methods`] = [];
    predecessor[`${kind}_required_turn_id_methods`] = [];
    predecessor[`${kind}_optional_turn_id_methods`] = [];
  }
  return {schemas, predecessor, selectors: {client_requests: ['turn/start'], server_requests: ['item/tool/requestUserInput']}};
}
test('matching schema presence never qualifies or selects the native successor', () => {
  const result = inspectProtocolSchemas(fixture());
  assert.equal(result.selected_surfaces_present, true);
  assert.equal(result.method_catalog_review_required, false);
  assert.equal(result.policy_review_required, true, 'Names and scopes alone do not qualify parameter compatibility');
  assert.equal(result.native_behavior_qualified, false);
  assert.equal(result.runtime_policy_selected, false);
});
test('protocol inspection does not silently admit the installed successor version', () => {
  const before = createCodexHostMethodPolicy();
  inspectProtocolSchemas(fixture());
  assert.equal(createCodexHostMethodPolicy(), before);
  assert.equal(before.hostMethodCatalogBindingCheck('codex-cli 0.162.0-alpha.17.2'), false);
  assert.equal(createCodexHostMethodPolicy({observed_codex_version: 'codex-cli 0.162.0-alpha.17.2'})
    .hostMethodCatalogBindingCheck('codex-cli 0.162.0-alpha.17.2'), true);
});
test('new methods are observed without widening the admitted set', () => {
  const value = fixture();
  value.schemas['ClientRequest.json'].oneOf.push({properties: {method: {enum: ['process/spawn']}}, required: ['method']});
  const result = inspectProtocolSchemas(value);
  assert.deepEqual(result.method_delta.client_requests.added, ['process/spawn']);
  assert.deepEqual(value.predecessor.admitted_gateway_requests, ['turn/start']);
  assert.equal(result.policy_review_required, true);
});
test('removed admitted methods withdraw the corresponding presence claim', () => {
  const value = fixture(); value.predecessor.client_request_methods.push('thread/start');
  value.predecessor.admitted_gateway_requests.push('thread/start');
  assert.equal(inspectProtocolSchemas(value).previously_admitted_surfaces_present, false);
});
test('optional attribution is not retained as the former required scope', () => {
  const value = fixture(); value.schemas['ServerRequest.json'].oneOf[0].properties.params.required = [];
  assert.deepEqual(inspectProtocolSchemas(value).method_delta.server_requests.scope_changes,
    [{method: 'item/tool/requestUserInput', field: 'thread_id', previous: 'required', observed: 'optional'}]);
});
for (const [name, mutate, reason] of [
  ['duplicate method', value => value.schemas['ClientRequest.json'].oneOf.push(value.schemas['ClientRequest.json'].oneOf[0]), 'method-duplicate'],
  ['missing local ref', value => value.schemas['ClientRequest.json'].oneOf[0].properties.params = {$ref: '#/definitions/Missing'}, 'reference-missing'],
  ['external ref', value => value.schemas['ClientRequest.json'].oneOf[0].properties.params = {$ref: 'https://example.invalid/schema'}, 'reference-invalid'],
  ['cyclic ref', value => {value.schemas['ClientRequest.json'].definitions = {Loop: {$ref: '#/definitions/Loop'}};
    value.schemas['ClientRequest.json'].oneOf[0].properties.params = {$ref: '#/definitions/Loop'};}, 'reference-invalid'],
  ['required unknown property', value => value.schemas['ClientRequest.json'].oneOf[0].properties.params.required.push('missing'), 'parameters-invalid'],
  ['malformed parameter union', value => value.schemas['ClientRequest.json'].oneOf[0].properties.params = {anyOf: 'invalid'}, 'parameters-composition-invalid'],
  ['malformed branch required', value => value.schemas['ClientRequest.json'].oneOf[0].required = 'method', 'branch-invalid'],
]) test(`schema inspection refuses ${name}`, () => {
  const value = fixture(); mutate(value); assert.throws(() => inspectProtocolSchemas(value), new RegExp(reason));
});

test('union parameters remain explicitly unanalysed, never flattened to an empty object', () => {
  const value = fixture();
  value.schemas['ClientRequest.json'].oneOf[0].properties.params = {anyOf: [{type: 'object'}, {type: 'null'}]};
  const result = inspectProtocolSchemas(value);
  assert.deepEqual(result.method_delta.client_requests.unanalysed_parameter_compositions,
    [{method: 'turn/start', keywords: ['anyOf']}]);
  assert.equal(result.selected_parameter_shapes.client_requests['turn/start'].thread_id, 'unknown');
  assert.equal(result.policy_review_required, true);
  assert.equal(result.native_behavior_qualified, false);
});

function directoryFixture(t) {
  const value = fixture(), directory = mkdtempSync(join(tmpdir(), 'are-successor-inspector-test-'));
  t.after(() => rmSync(directory, {recursive: true, force: true}));
  for (const [name, schema] of Object.entries(value.schemas)) writeFileSync(join(directory, name), JSON.stringify(schema));
  writeFileSync(join(directory, 'codex_app_server_protocol.v2.schemas.json'), '{}');
  return {...value, directory};
}
test('directory observation binds source bytes and never invents absent predecessor digests', t => {
  const result = inspectSuccessorDirectory(directoryFixture(t));
  assert.equal(result.generated_file_count, 5);
  assert.match(result.generated_bundle_sha256, /^[a-f0-9]{64}$/u);
  assert.equal(result.predecessor_source_comparison.every(row => row.content_comparison === 'unavailable'), true);
  assert.equal(result.inspection.native_behavior_qualified, false);
});
test('directory inspector refuses symlink files', t => {
  const value = directoryFixture(t);
  symlinkSync(join(value.directory, 'ClientRequest.json'), join(value.directory, 'linked.json'));
  assert.throws(() => inspectSuccessorDirectory(value), /file-invalid/);
});
test('directory inspector refuses oversized files before reading them', t => {
  const value = directoryFixture(t);
  truncateSync(join(value.directory, 'ClientRequest.json'), 16 * 1024 * 1024 + 1);
  assert.throws(() => inspectSuccessorDirectory(value), /file-invalid/);
});
