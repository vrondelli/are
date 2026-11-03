// A one-shot transport reader, not a parser, authority gate or persistence owner.
// Long-lived gateway/MCP protocols must not use this EOF/deadline contract.
export const STDIN_MAX_BYTES = 1024 * 1024;
export const STDIN_TIMEOUT_MS = 30_000;
const failure = code => Object.assign(Error(code), {code});

export function readBoundedStdin(input, {maximum_bytes = STDIN_MAX_BYTES, timeout_ms = STDIN_TIMEOUT_MS} = {}) {
  if (!Number.isSafeInteger(maximum_bytes) || maximum_bytes < 1 || maximum_bytes > STDIN_MAX_BYTES)
    return Promise.reject(failure('stdin.input-limit-invalid'));
  if (!Number.isSafeInteger(timeout_ms) || timeout_ms < 1 || timeout_ms > STDIN_TIMEOUT_MS)
    return Promise.reject(failure('stdin.input-deadline-invalid'));
  if (!input || ['on', 'once', 'off', 'pause', 'destroy'].some(name => typeof input[name] !== 'function'))
    return Promise.reject(failure('stdin.input-stream-invalid'));
  return new Promise((accept, reject) => {
    const bytes = Buffer.alloc(maximum_bytes); let size = 0, finished = false;
    const finish = error => {
      if (finished) return;
      finished = true; clearTimeout(timer);
      input.off('data', data); input.off('end', end); input.off('error', failed); input.off('close', closed);
      input.pause();
      if (error) {input.destroy(); reject(error);} else accept(bytes.subarray(0, size));
    };
    const data = chunk => {
      try {
        const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (value.length > maximum_bytes - size) return finish(failure('stdin.input-limit-exceeded'));
        value.copy(bytes, size); size += value.length;
      } catch {finish(failure('stdin.input-invalid'));}
    };
    const end = () => finish();
    const failed = () => finish(failure('stdin.input-interrupted'));
    const closed = () => finish(failure('stdin.input-interrupted'));
    // One cumulative deadline. Receiving more input does not extend it.
    const timer = setTimeout(() => finish(failure('stdin.input-timeout')), timeout_ms);
    input.on('data', data); input.once('end', end); input.once('error', failed); input.once('close', closed);
    if (input.readableEnded) finish();
    else if (input.destroyed) closed();
  });
}
