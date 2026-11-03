import test from 'node:test';
import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import {readBoundedStdin, STDIN_MAX_BYTES, STDIN_TIMEOUT_MS} from '../src/bounded-stdin.mjs';

function released(stream) {
  for (const event of ['data', 'end', 'error', 'close']) assert.equal(stream.listenerCount(event), 0);
}

test('split UTF-8 and exact byte ceiling are preserved without parsing', async () => {
  const input = new PassThrough();
  const expected = Buffer.alloc(STDIN_MAX_BYTES, 32);
  Buffer.from('🌱').copy(expected);
  const result = readBoundedStdin(input);
  input.write(expected.subarray(0, 2)); input.end(expected.subarray(2));
  assert.deepEqual(await result, expected); released(input);
});

test('empty EOF returns bytes, not a fabricated JSON request', async () => {
  const input = new PassThrough(); const result = readBoundedStdin(input);
  input.end(); assert.deepEqual(await result, Buffer.alloc(0)); released(input);
});

test('a caller can narrow the byte ceiling but not expand it', async () => {
  const input = new PassThrough(); const result = readBoundedStdin(input, {maximum_bytes: 2});
  input.end('ab'); assert.equal((await result).toString(), 'ab'); released(input);
  await assert.rejects(readBoundedStdin(new PassThrough(), {maximum_bytes: STDIN_MAX_BYTES + 1}), {code: 'stdin.input-limit-invalid'});
});

test('cumulative overflow refuses before EOF and destroys the pipe', async () => {
  const input = new PassThrough(); const result = readBoundedStdin(input, {maximum_bytes: 2});
  const refused = assert.rejects(result, {code: 'stdin.input-limit-exceeded'});
  input.write('a'); input.write('bc'); await refused;
  assert.equal(input.destroyed, true); released(input);
});

test('dripping input does not renew the cumulative deadline', async () => {
  const input = new PassThrough(); const result = readBoundedStdin(input, {timeout_ms: 60});
  const refused = assert.rejects(result, {code: 'stdin.input-timeout'});
  const drip = setInterval(() => input.write('x'), 10);
  try {await refused;} finally {clearInterval(drip);}
  assert.equal(input.destroyed, true); released(input);
});

test('transport errors do not expose their private messages', async () => {
  const input = new PassThrough(); const result = readBoundedStdin(input);
  const refused = assert.rejects(result, error => {
    assert.equal(error.code, 'stdin.input-interrupted');
    assert.equal(error.message, 'stdin.input-interrupted'); return true;
  });
  input.destroy(Error('PRIVATE_TRANSPORT_MARKER')); await refused; released(input);
});

test('premature close and already-destroyed input refuse', async () => {
  for (const destroyedFirst of [false, true]) {
    const input = new PassThrough(); if (destroyedFirst) input.destroy();
    const refused = assert.rejects(readBoundedStdin(input), {code: 'stdin.input-interrupted'});
    if (!destroyedFirst) input.destroy(); await refused; released(input);
  }
});

test('invalid or expanded deadlines and byte limits refuse without listeners', async () => {
  for (const timeout_ms of [0, -1, 1.5, NaN, STDIN_TIMEOUT_MS + 1]) {
    const input = new PassThrough();
    await assert.rejects(readBoundedStdin(input, {timeout_ms}), {code: 'stdin.input-deadline-invalid'}); released(input);
  }
  for (const maximum_bytes of [0, -1, 1.5, NaN]) {
    const input = new PassThrough();
    await assert.rejects(readBoundedStdin(input, {maximum_bytes}), {code: 'stdin.input-limit-invalid'}); released(input);
  }
  await assert.rejects(readBoundedStdin({}), {code: 'stdin.input-stream-invalid'});
});
