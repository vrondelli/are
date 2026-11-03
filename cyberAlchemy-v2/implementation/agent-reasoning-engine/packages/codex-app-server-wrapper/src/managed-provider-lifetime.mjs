import {createHash} from 'node:crypto';
import {lstatSync, mkdirSync, realpathSync} from 'node:fs';
import {isAbsolute, join, resolve} from 'node:path';
import {createGatewayProviderEndpointService} from './gateway-provider-endpoint.mjs';
import {loadGatewayProviderBootstrap} from './gateway-provider-bootstrap.mjs';
import {freezeResult} from './canonical.mjs';

const HEX = /^[a-f0-9]{64}$/;
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const dataKeys = (value, keys) => record(value) && Reflect.ownKeys(value).length === keys.length
  && keys.every(key => Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'));
const fail = suffix => {throw new Error('managed-session.provider-' + suffix);};
const validOptions = options => dataKeys(options, []) || dataKeys(options, ['provider_service'])
  || dataKeys(options, ['provider_bootstrap']);
const privateOwned = info => process.platform === 'win32'
  || ((info.mode & 0o077) === 0 && info.uid === process.getuid());

export function managedProviderSocketPath(state_dir, platform = process.platform) {
  if (typeof state_dir !== 'string' || !isAbsolute(state_dir) || resolve(state_dir) !== state_dir
    || state_dir.includes('\0')) fail('state-directory-invalid');
  return platform === 'win32' ? '\\\\.\\pipe\\are-managed-provider-'
    + createHash('sha256').update(state_dir).digest('hex').slice(0, 24) : join(state_dir, 'provider.sock');
}

// Explicit Host-supplied handlers or pinned source bootstrap. No discovery,
// default interpreter, qualification or native launch authority is supplied.
export function createManagedGatewayProviderLifetime({config, token, options = {}} = {}) {
  if (!record(config) || !validOptions(options)) fail('lifetime-options-invalid');
  if ((options.provider_service != null || options.provider_bootstrap != null) && (!config.providerSelection || !config.runtimeBundle
    || !HEX.test(config.runtimeBundleDigest ?? ''))) fail('owned-service-requires-pinned-selection');
  return createManagedProviderServiceLifetime({selected: config.providerSelection ?? null,
    token, state_dir: config.stateDir, options,
    source_binding: HEX.test(config.runtimeBundleDigest ?? '')
      ? {kind: 'codex-runtime-bundle', digest: config.runtimeBundleDigest} : null});
}

// Source-neutral lifecycle core. A binding records the caller's exact source
// identity, not proof of verification/qualification. Each launcher must verify
// its owning source contract before start; no fabricated cross-harness capsule.
export function createManagedProviderServiceLifetime({selected = null, token,
  state_dir: stateDir, source_binding = null, options = {}} = {}) {
  if (!validOptions(options)) fail('lifetime-options-invalid');
  if (source_binding !== null && (!dataKeys(source_binding, ['kind', 'digest'])
    || !['codex-runtime-bundle', 'dsh-runtime-graph'].includes(source_binding.kind)
    || !HEX.test(source_binding.digest ?? '')
    || source_binding.kind === 'dsh-runtime-graph' && selected?.value.backend_agent !== 'dsh')) fail('source-binding-invalid');
  const runtimeBundleDigest = source_binding?.kind === 'codex-runtime-bundle' ? source_binding.digest : null;
  const graphObservation = source_binding?.kind === 'dsh-runtime-graph'
    ? {runtime_graph_digest: source_binding.digest} : {};
  const supplied = options.provider_service ?? null;
  const descriptor = options.provider_bootstrap ?? null;
  if (supplied === null && descriptor === null) {
    const inspect = () => freezeResult({schema_version: 'are.managed-provider-lifetime/v1',
      ownership: selected ? 'external' : 'none', status: selected ? 'external-unprobed' : 'disabled',
      backend_agent: selected?.value.backend_agent ?? null,
      selection_digest: selected?.selection_digest ?? null, selection_sha256: selected?.selection_sha256 ?? null,
      runtime_bundle_digest: runtimeBundleDigest, ...graphObservation,
      service: null, qualification: 'unqualified', authority_effect: 'none'});
    return Object.freeze({start: async () => inspect(), inspect, close: async () => inspect(),
      assertReady() {}, wait: async value => value, stopped: null,
      provisionHistorySource() {fail('history-owned-service-required');},
      verifyRetainedHistorySource() {fail('history-owned-service-required');}});
  }
  if (supplied !== null && (!dataKeys(supplied, ['provider_bindings', 'binding_digest'])
    || !HEX.test(supplied.binding_digest ?? ''))) fail('lifetime-options-invalid');
  if (!selected || source_binding === null) fail('owned-service-requires-pinned-selection');
  if (selected.value.socket_path !== managedProviderSocketPath(stateDir)) fail('owned-socket-binding-mismatch');
  let parent;
  try {parent = lstatSync(stateDir);} catch {fail('state-directory-invalid');}
  if (!parent.isDirectory() || !privateOwned(parent) || realpathSync(stateDir) !== stateDir) fail('state-directory-invalid');
  const state_dir = join(stateDir, 'provider-state');
  const bootstrap = descriptor === null ? null : loadGatewayProviderBootstrap({descriptor, selected, token});
  let service = supplied === null ? null : createGatewayProviderEndpointService({selected, token,
    provider_bindings: supplied.provider_bindings, durable_state: {state_dir, binding_digest: supplied.binding_digest}});
  const controller = new AbortController();
  let resolveStopped; const stopped = new Promise(resolve => {resolveStopped = resolve;});
  const supervise = () => {service.stopped.then(() => resolveStopped('provider-service'));};
  if (service) supervise();
  let phase = 'prepared', startPromise = null, closePromise = null;
  function assertParent() {
    const current = lstatSync(stateDir);
    if (!current.isDirectory() || !privateOwned(current) || realpathSync(stateDir) !== stateDir
      || current.dev !== parent.dev || current.ino !== parent.ino) fail('state-directory-changed');
  }
  function inspect() {
    const observed = service?.inspect() ?? null;
    return freezeResult({schema_version: 'are.managed-provider-lifetime/v1', ownership: 'managed',
      status: ['closing', 'closed', 'faulted'].includes(phase) ? phase
        : observed?.reconciliation_required || observed?.status === 'faulted' ? 'faulted' : phase,
      backend_agent: selected.value.backend_agent, selection_digest: selected.selection_digest,
      selection_sha256: selected.selection_sha256, runtime_bundle_digest: runtimeBundleDigest, ...graphObservation,
      service: observed, ...(bootstrap ? {bootstrap: bootstrap.inspect()} : {}),
      qualification: 'unqualified', authority_effect: 'none'});
  }
  function start() {
    if (['closing', 'closed', 'faulted'].includes(phase)) return Promise.reject(new Error('managed-session.provider-lifetime-closed'));
    if (startPromise) return startPromise;
    phase = 'starting';
    startPromise = (async () => {
      assertParent();
      if (bootstrap) {
        const initialized = await bootstrap.instantiate({signal: controller.signal});
        if (phase !== 'starting') fail('lifetime-closed');
        service = createGatewayProviderEndpointService({selected, token,
          provider_bindings: initialized.provider_bindings,
          durable_state: {state_dir, binding_digest: initialized.binding_digest}});
        supervise();
      }
      // Initializers may yield. Recheck the captured owner before any journal
      // directory creation; a later path replacement cannot inherit readiness.
      assertParent();
      try {mkdirSync(state_dir, {mode: 0o700});} catch (error) {if (error.code !== 'EEXIST') throw error;}
      await service.start();
      if (phase !== 'starting') fail('lifetime-closed');
      const ready = service.inspect();
      if (ready.status !== 'listening' || ready.reconciliation_required) fail('service-unavailable');
      phase = 'ready'; return inspect();
    })().catch(async error => {
      if (!['closing', 'closed'].includes(phase)) phase = 'faulted';
      resolveStopped('provider-service'); await service?.close(); throw error;
    });
    return startPromise;
  }
  function close() {
    if (closePromise) return closePromise;
    phase = 'closing';
    controller.abort(); resolveStopped('provider-service');
    // Stop admission synchronously, without claiming pending handlers stopped.
    const closing = service?.close();
    closePromise = (async () => {
      try {await closing; if (startPromise) await startPromise.catch(() => {});}
      finally {phase = 'closed';}
      return inspect();
    })();
    return closePromise;
  }
  function assertReady() {if (inspect().status !== 'ready') fail('service-unavailable');}
  function wait(value) {
    assertReady();
    // Losing child readiness still has its original cleanup; the managed
    // finally block stops that child. Do not pretend to cancel arbitrary work.
    return Promise.race([value, stopped.then(() => fail('service-unavailable'))]);
  }
  function provisionHistorySource(input) {
    assertReady(); assertParent();
    // Delegate to the captured original instance, never a reconstructed owner.
    return service.provisionHistorySource(input);
  }
  function verifyRetainedHistorySource(input) {
    assertReady(); assertParent(); return service.verifyRetainedHistorySource(input);
  }
  return Object.freeze({start, inspect, close, assertReady, wait, stopped, provisionHistorySource, verifyRetainedHistorySource});
}

// Open Questions: reviewed interpreter provisioning, stale-writer/unknown
// reconciliation, native managed acceptance and Windows qualification remain
// with the whole finishing roadmap. Listener readiness is not semantic readiness.
