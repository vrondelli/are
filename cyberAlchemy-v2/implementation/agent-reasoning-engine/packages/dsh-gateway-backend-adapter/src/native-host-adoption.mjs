import {DSH_OWNED_PROFILE_SELECTOR, DSH_OWNED_PROFILE_SHA256, DSH_OWNED_PROFILE_BYTE_COUNT} from './native-owned-profile-patch.mjs';

const data = (value, keys, reason) => {
  const d = value && typeof value === 'object' && Object.getOwnPropertyDescriptors(value);
  if (!d || Reflect.ownKeys(d).length !== keys.length
    || !keys.every(key => d[key]?.enumerable && Object.hasOwn(d[key], 'value'))) throw Error(reason);
  return Object.fromEntries(keys.map(key => [key, d[key].value]));
};
const invalid = 'dsh-web-host.native-owner-contract-invalid';

// A verified graph must select the exact owned variant, never a legacy pin or
// a function-property claim alone. This checks selection, not installation.
export function assertDshOwnedNativeManifest(manifest) {
  const matches = manifest?.source_pins?.filter(row => row.selector === DSH_OWNED_PROFILE_SELECTOR);
  const pin = matches?.[0];
  if (matches?.length !== 1 || pin.sha256 !== DSH_OWNED_PROFILE_SHA256 || pin.byte_count !== DSH_OWNED_PROFILE_BYTE_COUNT
    || pin.package_name !== '@deepseek-ai/dsh' || pin.package_version !== '0.1.5-rc.2'
    || pin.resolution !== 'dsh-relative' || pin.reference !== 'lib/profile-boot-Dk-7KqJc.js'
    || pin.relative_path !== pin.reference) throw Error('dsh-web-host.native-owned-profile-unavailable');
}

export function createDshNativeHostAdoption({parentStop, disposeTimeoutMs = 30_000,
  setTimer = setTimeout, clearTimer = clearTimeout}) {
  if (!parentStop || typeof parentStop.assertRunning !== 'function' || typeof parentStop.reason !== 'function'
    || !Number.isSafeInteger(disposeTimeoutMs) || disposeTimeoutMs <= 0 || disposeTimeoutMs > 30_000
    || typeof setTimer !== 'function' || typeof clearTimer !== 'function') throw Error(invalid);
  let handle = null, handoffFailure = null, stopRecord = null, resolveStop, closing, attempted = false;
  let cleanup = 'not-started';
  const stopped = new Promise(resolve => {resolveStop = resolve;});
  const signalParentStop = () => {if (handle) handle.requestStop(0, 'owner-stop');};
  // The existing parent owner captured signals before validation. Propagate
  // intent into native construction without racing away a late-created handle.
  Promise.prototype.then.call(parentStop.stopped, signalParentStop, signalParentStop).catch(() => {});
  const assertRunning = () => {
    parentStop.assertRunning();
    if (stopRecord) throw Error(stopRecord.reason === 'native-fatal' || stopRecord.exit_code !== 0
      ? 'dsh-web-host.native-fatal' : 'dsh-web-host.native-stop-requested');
  };
  const contract = Object.freeze({schema_version: 'are.dsh-native-owner-lifecycle/v1',
    onCreate(value) {
      try {
      if (handle !== null) throw Error(invalid);
      const fields = data(value, ['schema_version', 'dispose', 'requestStop', 'assertRunning', 'inspect', 'stopped'], invalid);
      if (fields.schema_version !== 'are.dsh-native-owned-handle/v1'
        || !['dispose', 'requestStop', 'assertRunning', 'inspect'].every(key => typeof fields[key] === 'function')) throw Error(invalid);
      try {Promise.prototype.then.call(fields.stopped, () => {}, () => {});} catch {throw Error(invalid);}
      handle = value;
      if (parentStop.reason() !== null) signalParentStop();
      return value;
      } catch (error) {handoffFailure = error;throw error;}
    },
    onStopRequest(value) {
      const record = data(value, ['schema_version', 'exit_code', 'reason', 'authority_effect'], invalid);
      if (record.schema_version !== 'are.dsh-native-stop-request/v1' || record.authority_effect !== 'none'
        || !Number.isSafeInteger(record.exit_code) || record.exit_code < 0 || record.exit_code > 255
        || !['native-stop', 'native-fatal', 'owner-stop'].includes(record.reason)) throw Error(invalid);
      if (stopRecord === null) {stopRecord = Object.freeze(record);resolveStop(stopRecord);}
    }});
  const inspect = () => {
    let fatal = false;
    if (handle) {
      const facts = data(handle.inspect(), ['schema_version', 'phase', 'construction_finished', 'stop_reason',
        'native_fatal_observed', 'fatal_handler_installed', 'callback_failed', 'authority_effect'], invalid);
      if (facts.schema_version !== 'are.dsh-native-owned-lifetime/v1' || facts.authority_effect !== 'none'
        || typeof facts.native_fatal_observed !== 'boolean') throw Error(invalid);
      fatal = facts.native_fatal_observed;
    }
    return Object.freeze({schema_version: 'are.dsh-native-host-adoption/v1', handle_captured: handle !== null,
      native_fatal_observed: fatal, cleanup_status: cleanup, authority_effect: 'none'});
  };
  return Object.freeze({stopped, assertRunning, inspect,
    async construct(runProfile, options, manifest) {
      if (attempted) throw Error(invalid);attempted = true;
      assertDshOwnedNativeManifest(manifest);
      const feature = typeof runProfile === 'function' && Object.getOwnPropertyDescriptor(runProfile, 'areOwnerLifecycleSchema');
      if (!feature || !Object.hasOwn(feature, 'value') || feature.value !== contract.schema_version)
        throw Error('dsh-web-host.native-owned-hook-unavailable');
      assertRunning();
      const pending = runProfile({...options, areOwnerLifecycle: contract});
      // The pinned hook acknowledges synchronously, before any native await.
      // Retain the promise's eventual rejection without evaluating then getters.
      try {Promise.prototype.then.call(pending, () => {}, () => {});} catch {throw Error(invalid);}
      if (handoffFailure !== null) throw handoffFailure;
      if (!handle) throw Error('dsh-web-host.native-owned-handoff-missing');
      // Unlike the legacy returned-handle path, early ownership permits stop to
      // enter the Host's cleanup finally while construction is still pending.
      // The native disposer retains/waits for late resources; close bounds its
      // attempt without claiming that a non-cooperative constructor has ended.
      const result = await Promise.race([pending,
        parentStop.stopped.then(() => {assertRunning();}), stopped.then(() => {assertRunning();})]);
      assertRunning();handle.assertRunning();return result;
    },
    close() {
      if (closing) return closing;
      if (!handle) return closing = Promise.resolve();
      cleanup = 'pending';
      closing = Promise.resolve().then(async () => {
        let timer;
        try {
          await Promise.race([Promise.resolve().then(() => handle.dispose()), new Promise((_, reject) => {
            timer = setTimer(() => {cleanup = 'unconfirmed';reject(Error('dsh-web-host.native-stop-unconfirmed'));}, disposeTimeoutMs);
          })]);
          cleanup = 'completed';
        } catch (error) {
          if (cleanup === 'unconfirmed') throw error;
          cleanup = 'failed';throw Error('dsh-web-host.native-disposal-failed', {cause: error});
        } finally {if (timer !== undefined) clearTimer(timer);}
      });
      closing.catch(() => {});return closing;
    }});
}

// Call every captured owner even after failure, preserving the first error.
// Awaited steps remain live ownership: no detach, unref or OS-death claim.
export async function settleDshHostCleanup(steps) {
  let firstError = null;
  for (const step of steps) {try {await step();} catch (error) {
    firstError ??= error || Error('dsh-web-host.stage-failed', {cause: error});
  }}
  return firstError;
}

// Open Questions: exact installed/successor graph admission, non-cooperative
// resources, journal child ownership, OS death and native journeys are separate.
