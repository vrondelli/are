import {createHash, createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {chmodSync, closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync} from 'node:fs';
import {connect, createServer} from 'node:net';
import {dirname, isAbsolute, resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import {materializeRequirementSnapshot} from '../../request-intent-runtime/index.mjs';
import {canonicalJson, digestValue, freezeResult} from './canonical.mjs';
import {resolveGatewayIpcPath} from './local-ipc.mjs';
import {inspectGatewayProviderJournalRecovery, openGatewayProviderJournal,
  inspectGatewayProviderJournalOutcomes, validGatewayProviderDurableState} from './gateway-provider-journal.mjs';
import {reclaimGatewayProviderJournalWriter} from './gateway-provider-reclamation.mjs';
import {assertNoProviderRecoveryFence} from './provider-recovery-fence.mjs';
import {inspectProviderRecoveryTransaction, resumeProviderRecoveryTransaction} from './provider-recovery-transaction.mjs';
import {inspectProviderOutcomeReconciliation, reconcileProviderOutcomes, resumeProviderOutcomeReconciliation} from './provider-outcome-reconciliation.mjs';
import {provisionProviderHistorySource, verifyRetainedProviderHistorySource} from './provider-history-source.mjs';

export const GATEWAY_PROVIDER_TOKEN_ENV = 'ARE_GATEWAY_PROVIDER_TOKEN';
const issued = new WeakSet();
const ASYNC_PROVIDERS = new Set(['intent_provider', 'correction_provider', 'semantic_input_provider', 'objective_provider']);
const HEX = /^[a-f0-9]{64}$/;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const closed = (value, keys) => record(value) && Object.keys(value).length === keys.length
  && keys.every(key => Object.hasOwn(value, key));
const bounded = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export class GatewayProviderError extends Error {
  constructor(code) {super(code); this.name = 'GatewayProviderError'; this.code = code;}
}
const fail = code => {throw new GatewayProviderError(`gateway.provider-${code}`);};
export function validGatewayProviderToken(token) {return typeof token === 'string' && HEX.test(token);}

// Reject non-JSON data instead of silently dropping fields/accessors or coercing
// them. Bound traversal independently of the caller's frame-byte limit.
function jsonData(value, depth = 0, budget = {nodes: 32768, bytes: 0, max_bytes: 1048576}, ancestors = new Set()) {
  if (--budget.nodes < 0 || depth > 64) fail('input-budget-exceeded');
  if (typeof value === 'string') {
    budget.bytes += Buffer.byteLength(value);
    if (budget.bytes > budget.max_bytes) fail('frame-budget-exceeded');
    return;
  }
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (typeof value !== 'object' || ancestors.has(value)) fail('json-data-required');
  if (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail('json-data-required');
  ancestors.add(value);
  const keys = Reflect.ownKeys(value);
  if (Array.isArray(value) && (keys.length !== value.length + 1
    || keys.some(key => key !== 'length' && !/^(0|[1-9][0-9]*)$/.test(String(key))))) fail('json-data-required');
  for (const key of keys) {
    if (Array.isArray(value) && key === 'length') continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    // The existing canonical owner uses ordinary object assignment; refuse the
    // prototype setter key rather than let it silently disappear in that owner.
    if (typeof key !== 'string' || key === '__proto__' || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) fail('json-data-required');
    if (!Array.isArray(value)) {
      budget.bytes += Buffer.byteLength(key);
      if (budget.bytes > budget.max_bytes) fail('frame-budget-exceeded');
    }
    jsonData(descriptor.value, depth + 1, budget, ancestors);
  }
  ancestors.delete(value);
}
function privateOwned(info) {
  return process.platform === 'win32' || ((info.mode & 0o077) === 0 && info.uid === process.getuid());
}
function privateParent(path) {
  const parent = dirname(path), info = lstatSync(parent);
  if (!info.isDirectory() || !privateOwned(info) || realpathSync(parent) !== parent) fail('private-path-required');
}
function readSelection(path) {
  let fd;
  try {
    if (typeof path !== 'string' || !isAbsolute(path) || resolve(path) !== path || path.includes('\0')) fail('selection-path-invalid');
    privateParent(path);
    const before = lstatSync(path);
    if (!before.isFile() || !privateOwned(before) || realpathSync(path) !== path) fail('selection-file-invalid');
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile() || !privateOwned(info) || info.dev !== before.dev || info.ino !== before.ino
      || !bounded(info.size, 1, 65536)) fail('selection-file-invalid');
    const buffer = Buffer.alloc(65537);
    let count = 0, n;
    while (count < buffer.length && (n = readSync(fd, buffer, count, buffer.length - count, null)) > 0) count += n;
    const after = fstatSync(fd);
    const current = lstatSync(path);
    if (count !== info.size || after.size !== info.size || after.mtimeMs !== info.mtimeMs
      || after.ctimeMs !== info.ctimeMs || current.dev !== info.dev || current.ino !== info.ino
      || !current.isFile() || !privateOwned(current)) fail('selection-file-invalid');
    return buffer.subarray(0, count);
  } catch (error) {if (error instanceof GatewayProviderError) throw error; fail('selection-file-invalid');}
  finally {if (fd !== undefined) closeSync(fd);}
}
function socketPath(path) {
  if (typeof path !== 'string' || path.includes('\0')) fail('socket-path-invalid');
  if (process.platform !== 'win32' && (!isAbsolute(path) || resolve(path) !== path || Buffer.byteLength(path) > 100)) fail('socket-path-invalid');
  try {if (resolveGatewayIpcPath(path) !== path) fail('socket-path-invalid');}
  catch {fail('socket-path-invalid');}
  return path;
}
function checkSocket(path) {
  if (process.platform === 'win32') return; // Named-pipe ACL qualification remains separate.
  try {
    privateParent(path);
    const info = lstatSync(path);
    if (!info.isSocket() || !privateOwned(info)) fail('socket-private-owned-required');
  } catch (error) {if (error instanceof GatewayProviderError) throw error; fail('socket-unavailable');}
}

// Data-only, explicit and byte-pinned. No dynamic module loader, provider/model
// discovery, ambient configuration or interpretation is hidden in this API.
export function loadGatewayProviderSelection({selection_path, selection_sha256, loaded_profile, backend_agent} = {}) {
  if (typeof selection_sha256 !== 'string' || !HEX.test(selection_sha256)) fail('selection-pin-required');
  const bytes = readSelection(selection_path);
  if (sha(bytes) !== selection_sha256) fail('selection-pin-mismatch');
  let value;
  try {value = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));}
  catch {fail('selection-json-invalid');}
  if (!closed(value, ['schema_version', 'backend_agent', 'socket_path', 'bindings', 'limits'])
    || value.schema_version !== 'are.gateway-provider-endpoint-selection/v1'
    || !['codex', 'dsh'].includes(backend_agent) || value.backend_agent !== backend_agent
    || !Array.isArray(value.bindings) || !bounded(value.bindings.length, 1, 128)
    || !closed(value.limits, ['timeout_ms', 'max_frame_bytes', 'max_in_flight'])
    || !bounded(value.limits.timeout_ms, 1, 30000) || !bounded(value.limits.max_frame_bytes, 1024, 1048576)
    || !bounded(value.limits.max_in_flight, 1, 16)) fail('selection-shape-invalid');
  socketPath(value.socket_path);
  const clients = new Map((loaded_profile?.gateway?.allowed_clients ?? []).map(row => [row.consumer_id, row.lane]));
  const seen = new Set();
  for (const row of value.bindings) {
    if (!closed(row, ['consumer_id', 'lane', 'providers', 'requirement_seed'])
      || typeof row.consumer_id !== 'string' || !bounded(row.consumer_id.length, 1, 256)
      || !['interaction-bound', 'plan-bound'].includes(row.lane) || clients.get(row.consumer_id) !== row.lane
      || seen.has(row.consumer_id) || !Array.isArray(row.providers) || row.providers.length > 4
      || row.providers.some(key => !ASYNC_PROVIDERS.has(key)) || new Set(row.providers).size !== row.providers.length
      || !['none', 'selected-plan-obligations'].includes(row.requirement_seed)
      || (row.providers.length === 0 && row.requirement_seed === 'none')) fail('selection-binding-invalid');
    seen.add(row.consumer_id);
  }
  const selected = freezeResult({selection_path, selection_sha256, selection_digest: digestValue(value), value});
  issued.add(selected);
  return selected;
}

const scopeKeys = ['nonce', 'selection_digest', 'consumer_id', 'lane', 'provider_kind'];
function sign(material, token) {
  if (!validGatewayProviderToken(token)) fail('token-invalid');
  return {...material, signature: createHmac('sha256', token).update(canonicalJson(material)).digest('hex')};
}
function verifySigned(frame, token, schema, extra = []) {
  try {jsonData(frame);} catch {return false;}
  if (!validGatewayProviderToken(token) || !closed(frame, ['schema_version', ...scopeKeys, ...extra, 'signature'])
    || frame.schema_version !== schema || !HEX.test(frame.nonce ?? '') || !HEX.test(frame.selection_digest ?? '')
    || typeof frame.consumer_id !== 'string' || !bounded(frame.consumer_id.length, 1, 256)
    || !['interaction-bound', 'plan-bound'].includes(frame.lane) || !ASYNC_PROVIDERS.has(frame.provider_kind)
    || !HEX.test(frame.signature ?? '')) return false;
  const {signature, ...material} = frame;
  return timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(sign(material, token).signature, 'hex'));
}
function sameScope(frame, expected) {return scopeKeys.every(key => frame[key] === expected[key]);}
export function verifyGatewayProviderHello(frame, {token, selection_digest, consumer_id, lane, provider_kind} = {}) {
  return verifySigned(frame, token, 'are.gateway-provider-hello/v1')
    && frame.selection_digest === selection_digest && frame.consumer_id === consumer_id
    && frame.lane === lane && frame.provider_kind === provider_kind;
}
export function createGatewayProviderHelloResponse(hello, token) {
  if (!verifySigned(hello, token, 'are.gateway-provider-hello/v1')) fail('hello-invalid');
  const {signature, ...material} = hello;
  return freezeResult(sign({...material, schema_version: 'are.gateway-provider-hello-response/v1'}, token));
}
export function verifyGatewayProviderRequest(frame, {hello, token} = {}) {
  try {
    if (!verifySigned(hello, token, 'are.gateway-provider-hello/v1')
      || !verifySigned(frame, token, 'are.gateway-provider-request/v1', ['request_id', 'input_digest', 'input'])
      || !sameScope(frame, hello)) return false;
    jsonData(frame.input);
    return frame.input_digest === digestValue(frame.input) && frame.request_id === requestId(frame, frame.input_digest);
  } catch {return false;}
}
export function createGatewayProviderResponse(request, result, token) {
  if (!verifySigned(request, token, 'are.gateway-provider-request/v1', ['request_id', 'input_digest', 'input'])
    || request.input_digest !== digestValue(request.input) || request.request_id !== requestId(request, request.input_digest)) fail('request-invalid');
  jsonData(result);
  const {signature, input, ...material} = request;
  return freezeResult(sign({...material, schema_version: 'are.gateway-provider-response/v1', result}, token));
}
function requestId(scope, input_digest) {
  return digestValue({selection_digest: scope.selection_digest, consumer_id: scope.consumer_id,
    lane: scope.lane, provider_kind: scope.provider_kind, input_digest});
}
export function encodeGatewayProviderFrame(value, max_bytes = 1048576) {
  if (!bounded(max_bytes, 1, 1048576)) fail('frame-budget-exceeded');
  jsonData(value, 0, {nodes: 32768, bytes: 0, max_bytes});
  const bytes = Buffer.from(canonicalJson(value) + '\n');
  if (bytes.length > max_bytes) fail('frame-budget-exceeded');
  return bytes;
}

export function createGatewayProviderEndpointClient({selected, token} = {}) {
  if (!issued.has(selected)) fail('selection-owner-verification-required');
  if (!validGatewayProviderToken(token)) fail('token-invalid');
  const {value, selection_digest} = selected, {limits} = value;
  const active = new Set();
  let closedClient = false, quarantined = false, transportObservation = 'not-observed';
  const inspect = () => freezeResult({schema_version: 'are.gateway-provider-endpoint/v1',
    status: closedClient ? 'closed' : quarantined ? 'reconciliation-required'
      : transportObservation === 'not-observed' ? 'selected-unprobed' : 'selected-transport-observed',
    selection_digest, selection_sha256: selected.selection_sha256, backend_agent: value.backend_agent,
    active_request_count: active.size, limits, transport_observation: transportObservation,
    qualification: 'unqualified', authority_effect: 'none'});

  function invoke(row, provider_kind, input, {signal} = {}) {
    return new Promise((resolveResult, rejectResult) => {
      const deadline = performance.now() + limits.timeout_ms;
      let socket, timer, delivered = false, settled = false, stage = 'hello', buffer = Buffer.alloc(0), result;
      const finish = (error = null) => {
        if (settled) return;
        if (!error && performance.now() > deadline) error = new GatewayProviderError('gateway.provider-deadline-exceeded');
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        active.delete(cancel);
        socket?.destroy();
        if (error && delivered) {quarantined = true; error = new GatewayProviderError('gateway.provider-delivery-unconfirmed');}
        if (error) rejectResult(error); else {transportObservation = 'reply-verified-at-call'; resolveResult(result);}
      };
      const cancel = () => finish(new GatewayProviderError('gateway.provider-client-closed'));
      const onAbort = () => finish(new GatewayProviderError('gateway.provider-aborted'));
      try {
        if (closedClient) fail('client-closed');
        if (quarantined) fail('reconciliation-required');
        if (active.size >= limits.max_in_flight) fail('in-flight-limit');
        if (signal && (typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) fail('abort-signal-invalid');
        if (signal?.aborted) fail('aborted');
        if (sha(readSelection(selected.selection_path)) !== selected.selection_sha256) fail('selection-pin-mismatch');
        jsonData(input, 0, {nodes: 32768, bytes: 0, max_bytes: limits.max_frame_bytes});
        const scope = {nonce: randomBytes(32).toString('hex'), selection_digest,
          consumer_id: row.consumer_id, lane: row.lane, provider_kind};
        const hello = sign({schema_version: 'are.gateway-provider-hello/v1', ...scope}, token);
        const input_digest = digestValue(input);
        const request = sign({schema_version: 'are.gateway-provider-request/v1', ...scope,
          request_id: requestId(scope, input_digest), input_digest, input}, token);
        const helloBytes = encodeGatewayProviderFrame(hello, limits.max_frame_bytes);
        const requestBytes = encodeGatewayProviderFrame(request, limits.max_frame_bytes);
        checkSocket(value.socket_path);
        const remaining = deadline - performance.now();
        if (remaining <= 0) fail('deadline-exceeded');
        active.add(cancel);
        timer = setTimeout(() => finish(new GatewayProviderError('gateway.provider-deadline-exceeded')), remaining);
        signal?.addEventListener('abort', onAbort, {once: true});
        socket = connect(value.socket_path);
        socket.once('connect', () => {if (!settled) socket.write(helloBytes);});
        socket.on('error', () => finish(new GatewayProviderError('gateway.provider-connection-failed')));
        socket.on('end', () => finish(stage === 'done' && buffer.length === 0 ? null
          : new GatewayProviderError('gateway.provider-response-incomplete')));
        socket.on('close', () => {if (!settled) finish(new GatewayProviderError('gateway.provider-connection-closed'));});
        socket.on('data', chunk => {
          if (settled) return;
          try {
            if (stage === 'done' || buffer.length + chunk.length > limits.max_frame_bytes) fail('frame-budget-exceeded');
            buffer = Buffer.concat([buffer, chunk]);
            const index = buffer.indexOf(10);
            if (index < 0) return;
            if (index !== buffer.length - 1) fail('trailing-frame');
            const text = new TextDecoder('utf-8', {fatal: true}).decode(buffer.subarray(0, index));
            const frame = JSON.parse(text);
            jsonData(frame);
            if (canonicalJson(frame) !== text) fail('noncanonical-frame');
            buffer = Buffer.alloc(0);
            if (stage === 'hello') {
              if (!verifySigned(frame, token, 'are.gateway-provider-hello-response/v1') || !sameScope(frame, hello)) fail('peer-authentication-failed');
              if (sha(readSelection(selected.selection_path)) !== selected.selection_sha256) fail('selection-pin-mismatch');
              if (performance.now() > deadline) fail('deadline-exceeded');
              transportObservation = 'peer-authenticated-at-call';
              stage = 'response';
              delivered = true; // Conservative: write may reach the peer even if acknowledgement is lost.
              socket.write(requestBytes);
            } else {
              if (!verifySigned(frame, token, 'are.gateway-provider-response/v1', ['request_id', 'input_digest', 'result'])
                || !sameScope(frame, request) || frame.request_id !== request.request_id
                || frame.input_digest !== request.input_digest) fail('response-invalid');
              result = freezeResult(frame.result);
              stage = 'done'; // EOF is required: a later duplicate/trailing frame cannot be silently accepted.
            }
          } catch (error) {finish(error instanceof GatewayProviderError ? error : new GatewayProviderError('gateway.provider-frame-invalid'));}
        });
      } catch (error) {finish(error instanceof GatewayProviderError ? error : new GatewayProviderError('gateway.provider-input-invalid'));}
    });
  }
  function bindings({selected_plan = null} = {}) {
    if (closedClient) fail('client-closed');
    const result = new Map();
    for (const row of value.bindings) {
      const providers = Object.fromEntries(row.providers.map(key => [key, (input, options) => invoke(row, key, input, options)]));
      if (row.requirement_seed === 'selected-plan-obligations') {
        if (typeof selected_plan?.provider !== 'function') fail('selected-plan-required');
        providers.requirement_seed_provider = input => {
          const state = input?.state;
          if (state?.consumer_ref !== row.consumer_id || typeof state.scope_ref !== 'string') fail('seed-scope-invalid');
          const selectedPlan = selected_plan.provider({thread_ref: state.scope_ref});
          const obligations = selectedPlan?.input?.feature_obligations;
          if (!Array.isArray(obligations) || obligations.length === 0) fail('selected-plan-required');
          return materializeRequirementSnapshot({consumer_ref: state.consumer_ref, scope_ref: state.scope_ref,
            objective_id: state.active_objective?.objective_id, objective_state_digest: state.state_digest,
            requirements: obligations.map(item => item.summary), source_refs: [input.request_ref, selection_digest]});
        };
      }
      result.set(row.consumer_id, {lane: row.lane, providers});
    }
    return result;
  }
  return Object.freeze({bindings, inspect, close() {closedClient = true; for (const cancel of [...active]) cancel();}});
}

// Explicit Host listener, never a provider/model loader or an activation hook.
// It shares the exact client protocol and private selection owner above.
export const GATEWAY_PROVIDER_SERVICE_LIMITS = Object.freeze({
  request_records: 128, retained_result_bytes: 4 * 1024 * 1024,
});
export function assertGatewayProviderServiceOwner(selected, token) {
  if (!issued.has(selected)) fail('selection-owner-verification-required');
  if (!validGatewayProviderToken(token)) fail('token-invalid');
}
export function inspectGatewayProviderEndpointRecovery({selected, token, durable_state} = {}) {
  assertGatewayProviderServiceOwner(selected, token);
  if (sha(readSelection(selected.selection_path)) !== selected.selection_sha256) fail('selection-pin-mismatch');
  try {
    const result = inspectGatewayProviderJournalRecovery({selected, durable_state,
      limits: GATEWAY_PROVIDER_SERVICE_LIMITS, validate_result: (result, request) =>
        encodeGatewayProviderFrame({schema_version: 'are.gateway-provider-response/v1', nonce: '0'.repeat(64),
          selection_digest: selected.selection_digest, ...request, result, signature: '0'.repeat(64)},
        selected.value.limits.max_frame_bytes)});
    if (sha(readSelection(selected.selection_path)) !== selected.selection_sha256) fail('selection-pin-mismatch');
    return result;
  } catch (error) {
    if (error instanceof GatewayProviderError) throw error;
    throw new GatewayProviderError(error.message?.startsWith('gateway.provider-journal-')
      ? error.message : 'gateway.provider-journal-unavailable');
  }
}
// Explicit owner-issued operation only; never called by start(), the UI or a
// provider request. Completed replay is not authorization to retry unknown work.
export function reclaimGatewayProviderEndpointWriter({selected, token, durable_state, expected_inspection} = {}) {
  assertGatewayProviderServiceOwner(selected, token);
  const verify_selection = () => {
    if (sha(readSelection(selected.selection_path)) !== selected.selection_sha256) fail('selection-pin-mismatch');
  };
  verify_selection();
  encodeGatewayProviderFrame(expected_inspection, 32768);
  try {
    return reclaimGatewayProviderJournalWriter({selected, durable_state, expected_inspection, verify_selection,
      limits: GATEWAY_PROVIDER_SERVICE_LIMITS, validate_result: (result, request) =>
        encodeGatewayProviderFrame({schema_version: 'are.gateway-provider-response/v1', nonce: '0'.repeat(64),
          selection_digest: selected.selection_digest, ...request, result, signature: '0'.repeat(64)},
        selected.value.limits.max_frame_bytes)});
  } catch (error) {
    if (error instanceof GatewayProviderError) throw error;
    throw new GatewayProviderError(error.message?.startsWith('gateway.provider-journal-')
      ? error.message : 'gateway.provider-journal-recovery-unavailable');
  }
}
function recoveryTransactionOptions({selected, token, durable_state, archive_id, expected_snapshot} = {}) {
  assertGatewayProviderServiceOwner(selected, token);
  const verify_selection = () => {
    if (sha(readSelection(selected.selection_path)) !== selected.selection_sha256) fail('selection-pin-mismatch');
  };
  verify_selection();
  if (expected_snapshot !== undefined) encodeGatewayProviderFrame(expected_snapshot, 32768);
  return {selected, durable_state, archive_id, expected_snapshot, verify_selection, limits: GATEWAY_PROVIDER_SERVICE_LIMITS,
    validate_result: (result, request) => encodeGatewayProviderFrame({schema_version: 'are.gateway-provider-response/v1',
      nonce: '0'.repeat(64), selection_digest: selected.selection_digest, ...request, result, signature: '0'.repeat(64)},
    selected.value.limits.max_frame_bytes)};
}
const transactionError = error => error instanceof GatewayProviderError ? error
  : new GatewayProviderError(error.message?.startsWith('gateway.provider-journal-')
    ? error.message : 'gateway.provider-journal-recovery-transaction-unavailable');
export function inspectGatewayProviderEndpointRecoveryTransaction(options) {
  const selected = recoveryTransactionOptions(options);
  try {return inspectProviderRecoveryTransaction(selected);} catch (error) {throw transactionError(error);}
}
export function inspectGatewayProviderEndpointOutcomes(options) {
  const prepared = recoveryTransactionOptions(options);
  try {
    const result = inspectGatewayProviderJournalOutcomes({...prepared, request_id: options?.request_id ?? null});
    prepared.verify_selection(); encodeGatewayProviderFrame(result, 32768); return result;
  } catch (error) {throw transactionError(error);}
}
export function inspectGatewayProviderEndpointOutcomeReconciliation(options) {
  try {const prepared = recoveryTransactionOptions(options), result = inspectProviderOutcomeReconciliation(prepared);
    prepared.verify_selection(); encodeGatewayProviderFrame(result, 32768); return result;
  } catch (error) {throw transactionError(error);}
}
export async function reconcileGatewayProviderEndpointOutcomes(options) {
  try {return await reconcileProviderOutcomes(recoveryTransactionOptions(options));} catch (error) {throw transactionError(error);}
}
export async function resumeGatewayProviderEndpointOutcomeReconciliation(options) {
  try {return await resumeProviderOutcomeReconciliation(recoveryTransactionOptions(options));} catch (error) {throw transactionError(error);}
}
export async function resumeGatewayProviderEndpointRecoveryTransaction(options) {
  const selected = recoveryTransactionOptions(options);
  try {return await resumeProviderRecoveryTransaction(selected);} catch (error) {throw transactionError(error);}
}
export function createGatewayProviderEndpointService({selected, token, provider_bindings, durable_state = null} = {}) {
  assertGatewayProviderServiceOwner(selected, token);
  if (!(provider_bindings instanceof Map)) fail('service-bindings-invalid');
  if (durable_state !== null && !validGatewayProviderDurableState(durable_state)) fail('journal-selection-invalid');
  const durableState = durable_state === null ? null : Object.freeze({...durable_state});
  const {value, selection_digest} = selected, {limits} = value;
  const handlers = new Map();
  for (const row of value.bindings) {
    const binding = provider_bindings.get(row.consumer_id);
    if (!closed(binding, ['lane', 'providers']) || binding.lane !== row.lane
      || !record(binding.providers) || Reflect.ownKeys(binding.providers).length !== row.providers.length
      || row.providers.some(key => typeof Object.getOwnPropertyDescriptor(binding.providers, key)?.value !== 'function')) {
      fail('service-bindings-invalid');
    }
    handlers.set(row.consumer_id, {lane: row.lane,
      providers: Object.freeze(Object.fromEntries(row.providers.map(key => [key, binding.providers[key]])))});
  }
  if (provider_bindings.size !== handlers.size) fail('service-bindings-invalid');
  const sockets = new Set(), connectionClosers = new Map(), requests = new Map();
  let status = 'not-started', server = null, startPromise = null, closePromise = null;
  let activeCalls = 0, reservedBytes = 0, resultBytes = 0, quarantined = false;
  let journal = null;
  let resolveStopped;
  const stopped = new Promise(resolve => {resolveStopped = resolve;});
  const quarantine = () => {quarantined = true; resolveStopped('provider-service');};
  const selectionCurrent = () => {
    if (sha(readSelection(selected.selection_path)) !== selected.selection_sha256) fail('selection-pin-mismatch');
  };
  const recoveryAvailable = () => {
    try {assertNoProviderRecoveryFence({state_dir: durableState?.state_dir, socket_path: value.socket_path});}
    catch {fail('journal-recovery-held');}
  };
  const inspect = () => freezeResult({schema_version: 'are.gateway-provider-service/v1',
    status, backend_agent: value.backend_agent, selection_digest,
    selection_sha256: selected.selection_sha256, consumer_count: handlers.size,
    active_connection_count: sockets.size, active_request_count: activeCalls,
    request_record_count: requests.size, retained_result_bytes: resultBytes,
    reserved_result_bytes: reservedBytes, reconciliation_required: quarantined,
    uncertain_request_count: [...requests.values()].filter(row => row.status === 'unknown').length,
    limits, service_limits: GATEWAY_PROVIDER_SERVICE_LIMITS,
    replay_scope: durableState ? 'owner-bound-durable' : 'current-service-generation-only',
    durability: journal?.inspect() ?? {status: durableState ? 'selected-unopened' : 'not-selected'},
    qualification: 'unqualified', authority_effect: 'none'});
  function accept(socket) {
    if (status !== 'listening' || quarantined || sockets.size >= limits.max_in_flight) {socket.destroy(); return;}
    sockets.add(socket);
    let stage = 'hello', hello = null, buffer = Buffer.alloc(0), requestRecord = null, ended = false;
    const expiresAt = performance.now() + limits.timeout_ms;
    const withinDeadline = () => {if (performance.now() >= expiresAt) fail('service-deadline-exceeded');};
    const controller = new AbortController();
    const finish = () => {
      if (ended) return;
      ended = true; clearTimeout(timer); controller.abort();
      if (requestRecord?.status === 'pending' && requestRecord.started) {
        requestRecord.status = 'unknown'; quarantine();
      }
      socket.destroy();
    };
    const timer = setTimeout(finish, limits.timeout_ms);
    connectionClosers.set(socket, finish);
    socket.on('error', finish); socket.on('end', finish);
    socket.once('close', () => {finish(); sockets.delete(socket); connectionClosers.delete(socket);});
    socket.on('data', chunk => {
      try {
        withinDeadline();
        if (ended || !['hello', 'request'].includes(stage)
          || buffer.length + chunk.length > limits.max_frame_bytes) fail('frame-budget-exceeded');
        buffer = Buffer.concat([buffer, chunk]);
        const index = buffer.indexOf(10);
        if (index < 0) return;
        if (index !== buffer.length - 1) fail('trailing-frame');
        const text = new TextDecoder('utf-8', {fatal: true}).decode(buffer.subarray(0, index));
        const frame = JSON.parse(text);
        // Reuse the existing bounded JSON/canonical frame contract before hashes.
        const canonical = encodeGatewayProviderFrame(frame, limits.max_frame_bytes);
        if (canonical.subarray(0, -1).toString('utf8') !== text) fail('noncanonical-frame');
        buffer = Buffer.alloc(0); selectionCurrent();
        if (stage === 'hello') {
          const binding = handlers.get(frame.consumer_id);
          if (!binding || binding.lane !== frame.lane || !Object.hasOwn(binding.providers, frame.provider_kind)
            || !verifyGatewayProviderHello(frame, {token, selection_digest,
              consumer_id: frame.consumer_id, lane: binding.lane, provider_kind: frame.provider_kind})) fail('hello-invalid');
          hello = frame; stage = 'request';
          socket.write(encodeGatewayProviderFrame(createGatewayProviderHelloResponse(hello, token), limits.max_frame_bytes));
          return;
        }
        if (!verifyGatewayProviderRequest(frame, {hello, token}) || quarantined) fail('request-invalid');
        try {journal?.verify();} catch {quarantine(); fail('journal-owner-changed');}
        const previous = requests.get(frame.request_id);
        if (previous) {
          if (previous.status !== 'completed') fail('service-replay-unresolved');
          const encoded = encodeGatewayProviderFrame(createGatewayProviderResponse(frame, previous.result, token), limits.max_frame_bytes);
          withinDeadline();
          stage = 'done';
          socket.end(encoded);
          return;
        }
        if (activeCalls >= limits.max_in_flight || requests.size >= GATEWAY_PROVIDER_SERVICE_LIMITS.request_records
          || resultBytes + reservedBytes + limits.max_frame_bytes > GATEWAY_PROVIDER_SERVICE_LIMITS.retained_result_bytes) {
          fail('service-capacity-exceeded');
        }
        stage = 'executing';
        const input = freezeResult(frame.input), provider = handlers.get(frame.consumer_id).providers[frame.provider_kind];
        requestRecord = {status: 'pending', started: false}; requests.set(frame.request_id, requestRecord);
        activeCalls++; reservedBytes += limits.max_frame_bytes;
        Promise.resolve().then(() => {
          withinDeadline();
          if (ended) fail('service-request-cancelled-before-call');
          requestRecord.started = true;
          try {journal?.started(frame);} catch {quarantine(); throw new GatewayProviderError('gateway.provider-journal-write-unconfirmed');}
          withinDeadline();
          return provider(input, {signal: controller.signal, consumer_id: frame.consumer_id,
            lane: frame.lane, provider_kind: frame.provider_kind, request_id: frame.request_id});
        }).then(result => {
          if (ended || status !== 'listening' || requestRecord.status !== 'pending') return;
          withinDeadline();
          selectionCurrent();
          const response = createGatewayProviderResponse(frame, result, token);
          const encoded = encodeGatewayProviderFrame(response, limits.max_frame_bytes);
          withinDeadline();
          try {journal?.completed(frame, response.result);} catch {quarantine(); throw new GatewayProviderError('gateway.provider-journal-write-unconfirmed');}
          withinDeadline();
          requestRecord.result = response.result;
          requestRecord.status = 'completed'; resultBytes += Buffer.byteLength(canonicalJson(response.result));
          stage = 'done'; socket.end(encoded);
        }).catch(() => {finish();}).finally(() => {
          activeCalls--; reservedBytes -= limits.max_frame_bytes;
          if (!requestRecord.started) requests.delete(frame.request_id);
        });
      } catch {finish();}
    });
  }
  function start() {
    if (['closed', 'faulted'].includes(status)) return Promise.reject(new GatewayProviderError('gateway.provider-service-closed'));
    if (startPromise) return startPromise;
    if (status !== 'not-started') return Promise.reject(new GatewayProviderError('gateway.provider-service-closed'));
    startPromise = (async () => {
      selectionCurrent();
      recoveryAvailable();
      if (durableState) {
        try {
          journal = openGatewayProviderJournal({durable_state: durableState, selected,
            limits: GATEWAY_PROVIDER_SERVICE_LIMITS, validate_result: (result, request) =>
              encodeGatewayProviderFrame({schema_version: 'are.gateway-provider-response/v1', nonce: '0'.repeat(64),
                selection_digest, ...request, result, signature: '0'.repeat(64)}, limits.max_frame_bytes)});
          const restored = journal.restored();
          for (const [key, row] of restored.requests) requests.set(key, row);
          resultBytes = restored.retained_result_bytes;
          if ([...requests.values()].some(row => row.status === 'unknown')) {
            quarantine(); fail('service-reconciliation-required');
          }
        } catch (error) {
          quarantine();
          if (error instanceof GatewayProviderError) throw error;
          throw new GatewayProviderError(error.message?.startsWith('gateway.provider-journal-') ? error.message : 'gateway.provider-journal-unavailable');
        }
      }
      if (process.platform !== 'win32') {
        privateParent(value.socket_path);
        try {lstatSync(value.socket_path); fail('service-path-exists');}
        catch (error) {if (error.code !== 'ENOENT') throw error;}
      }
      status = 'starting'; server = createServer(accept);
      recoveryAvailable();
      await new Promise((acceptStart, rejectStart) => {
        const reject = error => {server.off('listening', ready); rejectStart(error);};
        const ready = () => {server.off('error', reject); acceptStart();};
        server.once('error', reject); server.once('listening', ready);
        server.listen(value.socket_path);
      });
      server.on('error', () => {status = 'faulted'; quarantine(); for (const cancel of connectionClosers.values()) cancel();});
      if (status !== 'starting') {await new Promise(resolveClose => server.close(resolveClose)); fail('service-closed');}
      if (process.platform !== 'win32') chmodSync(value.socket_path, 0o600);
      recoveryAvailable();
      try {journal?.bindSocket();}
      catch (error) {throw new GatewayProviderError(error.message?.startsWith('gateway.provider-journal-')
        ? error.message : 'gateway.provider-journal-socket-unavailable');}
      recoveryAvailable();
      status = 'listening'; return inspect();
    })().catch(async error => {
      if (server?.listening) await new Promise(resolveClose => server.close(resolveClose));
      journal?.close();
      if (status !== 'closed') status = 'faulted'; resolveStopped('provider-service'); throw error;
    });
    return startPromise;
  }
  function close() {
    if (closePromise) return closePromise;
    status = 'closed'; resolveStopped('provider-service'); for (const cancel of connectionClosers.values()) cancel();
    closePromise = (async () => {
      if (startPromise) await startPromise.catch(() => {});
      if (server?.listening) await new Promise(resolveClose => server.close(resolveClose));
      journal?.close();
      return inspect();
    })();
    return closePromise;
  }
  function currentHistoryOwner() {
    if (status !== 'listening' || !durableState || !journal) fail('history-owner-not-ready');
    selectionCurrent();
    const observed = inspectGatewayProviderEndpointOutcomes({selected, token, durable_state: durableState});
    if (observed.retention_support !== 'linux-private-files') fail('history-source-unsupported');
    return {selected, token, durable_state: durableState,
      source_digest: digestValue({selection_digest, selection_sha256: selected.selection_sha256,
        binding_digest: durableState.binding_digest})};
  }
  return Object.freeze({start, inspect, close, stopped,
    provisionHistorySource(input) {
      // Original instance scope only: never caller-supplied owner/state/token.
      const owner = currentHistoryOwner();
      try {
        return provisionProviderHistorySource(owner, input);
      } catch {fail('history-source-provision-failed');}
    },
    verifyRetainedHistorySource(input) {
      const owner = currentHistoryOwner();
      try {return verifyRetainedProviderHistorySource(owner, input);}
      catch {fail('history-source-verification-failed');}
    },
    inspectRecovery() {
      if (!durableState) fail('journal-selection-required');
      return inspectGatewayProviderEndpointRecovery({selected, token, durable_state: durableState});
    }});
}

// Open Questions: actual interpreter ownership, managed service launch and
// cross-generation durable reconciliation, Windows ACL verification and qualification
// are owned by the finishing roadmap; this transport grants no execution authority.
