// Native app-server responses may omit the JSON-RPC version. Correlation,
// backend identity and payload evidence remain the owning reader's checks.
export function closedNativeResponseEnvelope(value) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  const fields = Object.getOwnPropertyDescriptors(value), keys = Reflect.ownKeys(fields);
  const version = Object.hasOwn(fields, 'jsonrpc');
  const payload = Object.hasOwn(fields, 'result') ? 'result' : 'error';
  return keys.length === (version ? 3 : 2) && ['id', payload, ...(version ? ['jsonrpc'] : [])]
    .every(key => Object.hasOwn(fields[key] ?? {}, 'value'))
    && (!version || fields.jsonrpc.value === '2.0')
    && (typeof fields.id.value === 'string' || Number.isSafeInteger(fields.id.value));
}

// Open Questions: decoder/provider-frame and broader native matrix acceptance
// are owned by the finishing DAG; envelope shape grants no admission authority.
