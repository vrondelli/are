import {createOwnedHeldHistoryOwner} from './held-history-owner-capability.mjs';
import {isOwnedHeldQuarantine, isNormalRecoveryAdmissionOwnedBy, GATEWAY_CONNECTION_EPOCH_GET,inspectOwnedGatewayCurrentFailure} from './gateway.mjs';
import {isOwnedRecoveryState, isHeldQuarantinePrivateOwnedBy,inspectOwnedPrivateCurrentFailure} from './windows-client-recovery-state.mjs';
import {isCodexAppServerWrapper} from './wrapper.mjs';
import {createAppServerRpcClient} from './rpc-client.mjs';
import {OWNED_NATIVE_REFUSAL_CODES} from './owned-native-refusal-codes.mjs';
import {CONTROLLED_HOST_INITIALIZE_PARAMS} from './host-backend-identity.mjs';
import {freezeResult, digestValue} from './canonical.mjs';
import {validHostedInputAttestationKey} from './hosted-input-attestation.mjs';

const attempts = new WeakSet(), clients = new WeakMap();
const failureObservations = new WeakMap();
const refusalCodes = new Set(OWNED_NATIVE_REFUSAL_CODES);
export function inspectOwnedRecoveredGatewayFailure(error) {
  const seen=new Set();
  for(let depth=0;depth<4 && error!==null && typeof error==='object' && !seen.has(error);depth++) {
    seen.add(error);
    const observed=failureObservations.get(error)??inspectOwnedGatewayCurrentFailure(error)??inspectOwnedPrivateCurrentFailure(error);
    if(observed)return observed;
    // Only own data causes; never invoke a caller's accessor or inspect its text.
    let cause;try{cause=Object.getOwnPropertyDescriptor(error,'cause');}catch{return null;}
    if(!cause || !Object.hasOwn(cause,'value'))break;
    error=cause.value;
  }
  return null;
}
export const isOwnedRecoveredGatewayClient = (client, state) => {
  const owned = clients.get(client);
  return Boolean(owned && owned.state === state && isOwnedHeldQuarantine(owned.quarantine)
    && isHeldQuarantinePrivateOwnedBy(state, owned.quarantine));
};

// Co-located startup: constructor ancestry never crosses JSON/IPC. No path,
// signing key, provider, uploaded receipt or replacement writer is accepted.
export async function openOwnedRecoveredGatewayClient(options) {
  const keys = ['recovery_state', 'quarantine', 'wrapper', 'rpc_bindings'];
  if (!options || ![Object.prototype, null].includes(Object.getPrototypeOf(options))
    || !keys.slice(0, 3).every(key => Object.hasOwn(options, key)) || Reflect.ownKeys(options).some(key => !keys.includes(key)
      || !Object.hasOwn(Object.getOwnPropertyDescriptor(options, key), 'value')))
    throw Error('recovered-client.input-invalid');
  const bindings = options.rpc_bindings ?? {};
  const bindingKeys = ['approval_handler', 'user_input_handler', 'elicitation_handler', 'dynamic_tool_name',
    'dynamic_tool_handler', 'hosted_input_attestation_key', 'hosted_input_consumer_id'];
  if (!bindings || ![Object.prototype, null].includes(Object.getPrototypeOf(bindings))
    || Reflect.ownKeys(bindings).some(key => !bindingKeys.includes(key)
      || !Object.hasOwn(Object.getOwnPropertyDescriptor(bindings, key), 'value')))
    throw Error('recovered-client.rpc-bindings-invalid');
  if (['approval_handler', 'user_input_handler', 'elicitation_handler'].some(key => bindings[key] != null && typeof bindings[key] !== 'function')
    || (bindings.dynamic_tool_name != null || bindings.dynamic_tool_handler != null)
      && (typeof bindings.dynamic_tool_handler !== 'function' || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(bindings.dynamic_tool_name ?? ''))
    || bindings.hosted_input_attestation_key != null && (!validHostedInputAttestationKey(bindings.hosted_input_attestation_key)
      || typeof bindings.hosted_input_consumer_id !== 'string' || !bindings.hosted_input_consumer_id.trim()))
    throw Error('recovered-client.rpc-bindings-invalid');
  const {recovery_state: state, quarantine, wrapper} = options;
  if (!isOwnedRecoveryState(state) || !isOwnedHeldQuarantine(quarantine)
    || !isHeldQuarantinePrivateOwnedBy(state, quarantine) || !isCodexAppServerWrapper(wrapper))
    throw Error('recovered-client.owner-unverified');
  if (attempts.has(quarantine)) throw Error('recovered-client.already-attempted');
  attempts.add(quarantine);
  let transport, rpc, client, closing = null, admission;
  const close = () => {
    if (closing) return closing;
    if (client) clients.delete(client);
    closing = (async () => {
      const failures = [];
      for (const stop of [() => rpc?.close(), () => transport?.close(), () => quarantine.close(), () => wrapper.close(), () => state.close()])
        try {
          const outcome = await stop();
          if (outcome?.ok === false) throw Error('recovered-client.cleanup-refused');
        } catch (error) {failures.push(error);}
      if (failures.length) throw new AggregateError(failures, 'recovered-client.cleanup-unconfirmed');
    })();
    return closing;
  };
  const assertCurrent = () => {
    if (closing || !admission || !isNormalRecoveryAdmissionOwnedBy(admission, quarantine, state))
      throw Error('recovered-client.owner-stale');
    admission.assert_current(); state.assert_native_connection();
    if (transport) {
      const observed = transport.inspect();
      if (observed.failed || observed.closing || !observed.connected || rpc?.inspect().closed)
        throw Error('recovered-client.transport-unavailable');
    }
    return true;
  };
  try {
    // Refuse missing real constructor controls before source capture/private
    // CAS/admission. This is a prerequisite, never a flag that grants readiness.
    quarantine.assert_controlled_client_configuration(state);
    const owner = createOwnedHeldHistoryOwner({recovery_state: state, quarantine, wrapper});
    const batch = await owner.capture(); batch.assert_current();
    const basis = quarantine.capture_reconnect_basis(batch);
    const commit = state.commit_held_reconnect(basis);
    const acknowledgement = state.acknowledge_held_reconnect(commit);
    const adopted = state.adopt_held_reconnect(acknowledgement);
    admission = state.settle_held_reconnect(adopted); assertCurrent();
    transport = quarantine.open_normal_transport(state);
    const connected = await transport.ready; assertCurrent();
    if (connected.session_control?.mode !== 'normal-reconnected-controller/v1'
      || connected.session_control?.admission !== 'admitted') throw Error('recovered-client.readiness-unverified');
    // This is now the normal hosted RPC owner, not a five-second probe client.
    // Preserve the existing hosted-client runtime deadline; keep the startup
    // epoch probe explicitly bounded and do not widen the recovery deadline.
    rpc = createAppServerRpcClient({...bindings, transport,
      recovered_owner_admission_signer: (message, key) => {assertCurrent(); return state.sign_recovered_request(message, key);}});
    const initialization = await rpc.initialize(CONTROLLED_HOST_INITIALIZE_PARAMS); assertCurrent();
    const epoch = await rpc.request(GATEWAY_CONNECTION_EPOCH_GET, {}, {timeout_ms: 5000}); assertCurrent();
    if (epoch.connection_epoch_digest !== quarantine.inspect().connection_epoch_digest
      || epoch.authority_effect !== 'none') throw Error('recovered-client.epoch-unverified');
    const readiness = freezeResult({schema_version: 'are.owned-recovered-gateway-client-ready/v1',
      mode: connected.session_control.mode, admission: 'admitted', consumer_id: 'codex:human-chat',
      connection_epoch_digest: epoch.connection_epoch_digest, initialization_digest: digestValue(initialization),
      managed_cli_selected: false, hosted_owners_started: false, authority_effect: 'none'});
    client = Object.freeze({rpc, readiness, assert_current: assertCurrent, close});
    clients.set(client, {state, quarantine});
    rpc.events.on('failure', error => {
      if (!error || typeof error !== 'object' || !clients.has(client)) return;
      try {
        const currentFailure=inspectOwnedGatewayCurrentFailure(quarantine);
        if(currentFailure){failureObservations.set(error,currentFailure);return;}
        const observed = quarantine.inspect();
        const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
        failureObservations.set(error, freezeResult({schema_version: 'are.owned-recovery-failure-observation/v1',
          quarantine_closed: observed.closed === true,
          guard_reason: refusalCodes.has(observed.last_guard_failure) ? observed.last_guard_failure : null,
          stop_reason: ['deadline', 'stale-owner', 'protocol-failure', 'read-failure', 'owner-close', 'owner-stop', 'gateway-shutdown']
            .includes(observed.reason) ? observed.reason : null,
          maximum_retained_bytes: count(observed.maximum_retained_bytes), retained_bytes: count(observed.retained_bytes),
          normal_owner_retained_bytes: count(observed.normal_owner_retained_bytes),
          normal_request_retained_bytes: count(observed.normal_request_retained_bytes), authority_effect: 'none'}));
      } catch {/* A failed read is unknown diagnostics, never permission or readiness. */}
    });
    return client;
  } catch (error) {
    try {await close();} catch (cleanup) {throw new AggregateError([error, cleanup], 'recovered-client.start-and-cleanup-failed');}
    throw error;
  }
}

// Open Questions: manager/CLI must construct these owners together and install
// hosted owners only after this readiness; this API is not a CLI selection.
