// Self-contained: the exact function is embedded into the pinned native patch.
// No process exit, signal delivery, timer, model call or global monkey-patch.
export function createOwnedDshNativeLifecycle(owner, disposeResources) {
  const keys = ['schema_version', 'onCreate', 'onStopRequest'];
  const descriptors = owner && typeof owner === 'object' && Object.getOwnPropertyDescriptors(owner);
  if (!descriptors || Reflect.ownKeys(descriptors).length !== keys.length
    || !keys.every(key => descriptors[key]?.enumerable && Object.hasOwn(descriptors[key], 'value'))
    || descriptors.schema_version.value !== 'are.dsh-native-owner-lifecycle/v1'
    || typeof descriptors.onCreate.value !== 'function' || typeof descriptors.onStopRequest.value !== 'function'
    || typeof disposeResources !== 'function') throw Error('dsh-native-owner.contract-invalid');
  const onCreate = descriptors.onCreate.value, onStopRequest = descriptors.onStopRequest.value;
  const signalController = new AbortController();
  let phase = 'constructing', finished = false, published = false, callbackFailed = false;
  let stop = null, nativeFatalObserved = false, finish, notifyStop, closing;
  let fatalHandler = null, nativeFatalHandler = null, fatalProcess, uninstallFatal;
  const construction = new Promise(resolve => {finish = resolve;});
  const stopped = new Promise(resolve => {notifyStop = resolve;});
  const silencePromise = value => {
    // Brand-check via the intrinsic: do not execute a returned then getter.
    try {Promise.prototype.then.call(value, () => {}, () => {});} catch {}
  };
  const requestStop = (code, reason = 'native-stop') => {
    if (!Number.isSafeInteger(code) || code < 0 || code > 255
      || !['native-stop', 'native-fatal', 'owner-stop'].includes(reason)) throw Error('dsh-native-owner.stop-invalid');
    // First intent stays immutable, but a later fatal event is not erased by
    // an ordinary stop. The owning host must inspect this distinct outcome.
    if (reason === 'native-fatal') nativeFatalObserved = true;
    if (stop !== null) return;
    stop = Object.freeze({schema_version: 'are.dsh-native-stop-request/v1', exit_code: code, reason, authority_effect: 'none'});
    signalController.abort();notifyStop(stop);
    try {
      const returned = onStopRequest(stop);
      if (returned !== undefined) {silencePromise(returned);callbackFailed = true;}
    } catch {callbackFailed = true;}
  };
  const assertRunning = () => {
    if (stop !== null) {
      const error = Error('managed-session.owner-stopped');error.code = 'ARE_OWNER_STOPPED';throw error;
    }
    if (callbackFailed) throw Error('dsh-native-owner.callback-failed');
  };
  const inspect = () => Object.freeze({schema_version: 'are.dsh-native-owned-lifetime/v1', phase,
    construction_finished: finished, stop_reason: stop?.reason ?? null,
    native_fatal_observed: nativeFatalObserved, fatal_handler_installed: fatalHandler !== null,
    callback_failed: callbackFailed, authority_effect: 'none'});
  const dispose = () => {
    if (closing) return closing;
    phase = 'disposing';
    // Capture the promise before stop callbacks can request disposal recursively.
    // Await constructors rather than racing away a handle that may appear later.
    closing = Promise.resolve().then(async () => {
      await construction;
      try {
        await disposeResources();
        if (uninstallFatal) {
          try {uninstallFatal();}
          finally {if (fatalHandler !== null) {fatalProcess.off('unhandledRejection', fatalHandler);fatalHandler = null;nativeFatalHandler = null;}}
        }
        if (callbackFailed) throw Error('dsh-native-owner.callback-failed');
        phase = 'disposed';
      } catch (error) {phase = 'dispose-failed';throw error;}
    });
    // Publishers may retain this promise and await after construction settles.
    closing.catch(() => {});
    requestStop(0, 'owner-stop');return closing;
  };
  const handle = Object.freeze({schema_version: 'are.dsh-native-owned-handle/v1', dispose,
    requestStop, assertRunning, inspect, stopped});
  return Object.freeze({handle, signalController, assertRunning,
    shutdown: Object.freeze({shutdown(code) {requestStop(code);return Promise.resolve();},
      interrupt(code) {requestStop(code);}}),
    publish() {
      if (published) throw Error('dsh-native-owner.handoff-repeated');
      published = true;
      const result = onCreate(handle);
      if (result !== handle) {silencePromise(result);throw Error('dsh-native-owner.handoff-unconfirmed');}
    },
    installFatal(proc, installFailLoud, name) {
      if (fatalProcess || typeof proc?.on !== 'function' || typeof proc?.off !== 'function'
        || typeof installFailLoud !== 'function') throw Error('dsh-native-owner.fatal-owner-invalid');
      fatalProcess = proc;
      // Preserve native assembled-activation rejection filtering in its existing
      // installer. Supply a closed process facade, not the real process exit.
      const facade = Object.freeze({stderr: Object.freeze({write() {return true;}}),
        exit() {requestStop(1, 'native-fatal');},
        on(event, handler) {
          if (event !== 'unhandledRejection' || fatalHandler !== null || typeof handler !== 'function')
            throw Error('dsh-native-owner.fatal-protocol-invalid');
          nativeFatalHandler = handler;
          // Native diagnostic rendering can itself throw (e.g. an error stack
          // getter). Keep that inside the same owned fatal boundary.
          fatalHandler = error => {try {handler(error);} catch {requestStop(1, 'native-fatal');}};
          proc.on(event, fatalHandler);return facade;
        },
        off(event, handler) {
          if (event === 'unhandledRejection' && handler === nativeFatalHandler) {
            proc.off(event, fatalHandler);fatalHandler = null;nativeFatalHandler = null;
          }
          return facade;
        }});
      try {
        uninstallFatal = installFailLoud(name, facade);
        if (typeof uninstallFatal !== 'function' || fatalHandler === null)
          throw Error('dsh-native-owner.fatal-protocol-invalid');
      } catch (error) {
        if (fatalHandler !== null) {proc.off('unhandledRejection', fatalHandler);fatalHandler = null;nativeFatalHandler = null;}
        throw error;
      }
    },
    finishConstruction() {
      if (finished) return;
      finished = true;if (phase === 'constructing') phase = 'constructed';finish();
    }});
}

// Open Questions: host adoption, non-cooperative constructors/disposers,
// native/installed/OS qualification and journal-child ownership remain separate.
