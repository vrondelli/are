// Test-only fault injection. Match the actual write window, not unused bytes
// elsewhere in a Buffer, and preserve all non-target calls byte-for-byte.
export function partialProjectionWriteFault(write) {
  let count = 0;
  return Object.freeze({
    get count() { return count; },
    write(fd, value, ...args) {
      const bytes = Buffer.isBuffer(value)
        ? value.subarray(args[0] ?? 0, (args[0] ?? 0) + (args[1] ?? value.length))
        : typeof value === 'string' ? Buffer.from(value, 'utf8') : null;
      if (count === 0 && bytes?.includes(Buffer.from('"event_kind":"dsh-learning-feedback-projected"'))) {
        const partial = bytes.subarray(0, 10);
        write(fd, partial, 0, partial.length, null);
        count++;
        throw new Error('NEVER-EXPOSE-partial-projection');
      }
      return write(fd, value, ...args);
    },
  });
}

// Open Questions: full native persistence/recovery acceptance is separately
// selected; proving this injector fires is not proof of production recovery.
