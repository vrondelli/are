import assert from 'node:assert/strict';
import test from 'node:test';
import {closedNativeResponseEnvelope} from '../src/native-response-envelope.mjs';
for (const jsonrpc of [undefined, '2.0']) for (const payload of ['result', 'error'])
  test(`native correlated envelope retains exact ${payload} shape with version ${jsonrpc ?? 'omitted'}`, () => {
    assert.equal(closedNativeResponseEnvelope({id: 'owned-read', [payload]: {}, ...(jsonrpc ? {jsonrpc} : {})}), true);
    assert.equal(closedNativeResponseEnvelope({id: 1, [payload]: {}, ...(jsonrpc ? {jsonrpc} : {})}), true);
  });
test('native envelope checker does not accept versions, extra fields, methods, two payloads or accessors', () => {
  for (const value of [null, [], {id: true, result: {}}, {id: {}, result: {}}, {id: 1.5, result: {}},
    {id: 1, result: {}, jsonrpc: '1.0'}, {id: 1, result: {}, jsonrpc: undefined}, {id: 1, result: {}, method: 'thread/read'},
    {id: 1, result: {}, error: {}}, {id: 1, result: {}, authority_effect: 'none'}, {id: 1}, {result: {}},
    {id: 1, get result() {throw Error('do not execute an accessor');}}])
    assert.equal(closedNativeResponseEnvelope(value), false);
});

// Open Questions: payload/source/correlation/currentness checks belong to their
// actual owners; these offline fixtures do not qualify a native session.
