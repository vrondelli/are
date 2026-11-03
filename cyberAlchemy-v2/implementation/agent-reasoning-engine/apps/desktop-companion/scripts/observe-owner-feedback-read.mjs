// Construction-browser observation only: capture one current rendered owner
// display atomically. This neither reads an owner nor restamps its evidence.
export async function waitObserverBridgeIdle(page, commands, {timeout = 6000} = {}) {
  const allowed = ['get_snapshot', 'get_adapter_snapshot', 'get_thread_snapshot',
    'get_decision_snapshot', 'get_evolution_snapshot', 'get_evolution_signal_snapshot'];
  if (!Array.isArray(commands) || !commands.length || commands.some(name => !allowed.includes(name))) {
    throw new TypeError('Invalid observer bridge read set.');
  }
  await page.waitForFunction(commands => {
    const pending = globalThis.__ARE_OBSERVER_BRIDGE__?.pending;
    return pending && commands.every(name => (pending[name] ?? 0) === 0);
  }, commands, {timeout});
}

export async function readCurrentOwnerFeedback(page, {
  source, pending, threadRef, bindingRef, checkpointDigest, timeout = 6000,
}) {
  if (!['codex', 'dsh'].includes(source) || !Number.isSafeInteger(pending) || pending < 0
    || !/^backend-thread:[a-f0-9]{64}$/.test(threadRef ?? '')
    || ![bindingRef, checkpointDigest].every(value => /^[a-f0-9]{64}$/.test(value ?? ''))) {
    throw new TypeError('Invalid bounded owner-feedback expectation.');
  }
  const codex = source === 'codex';
  const handle = await page.waitForFunction(({list, status, posture, owner, pending, bindingRef, checkpointDigest}) => {
    if (document.querySelector(status)?.textContent !== posture) return false;
    const text = document.querySelector(list)?.textContent;
    return text?.includes(owner) && text.includes(`${pending} pending review`)
      && text.includes('policy observe · records only; lesson reuse paused')
      && text.includes(bindingRef) && text.includes(checkpointDigest) ? text : false;
  }, {
    list: codex ? '#evolution-feedback-list' : '#evolution-dsh-feedback-list',
    status: codex ? '#evolution-feedback-status' : '#evolution-dsh-feedback-status',
    posture: codex ? 'Observed page' : 'Observed Agents',
    owner: codex ? threadRef : `Agent ${threadRef.slice(-8)} ·`,
    pending, bindingRef, checkpointDigest,
  }, {timeout});
  try {return await handle.jsonValue();} finally {await handle.dispose();}
}
