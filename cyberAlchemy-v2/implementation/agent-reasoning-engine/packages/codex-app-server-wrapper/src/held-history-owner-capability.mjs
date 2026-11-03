import {randomUUID} from 'node:crypto';
import {digestValue, freezeResult} from './canonical.mjs';
import {isOwnedHeldQuarantine} from './gateway.mjs';
import {isOwnedRecoveryState, isHeldQuarantinePrivateOwnedBy, isHistoryCoverageOwnedBy} from './windows-client-recovery-state.mjs';
import {isCodexAppServerWrapper, isWrapperHistoryCaptureOwnedBy, isWrapperNormalRecoveryOwnedBy} from './wrapper.mjs';
import {createNativeSemanticModulePort} from '../../module-port/native-semantic-adapter.mjs';
import {SOURCE_OWNER_WORKSPACE_BYTES, boundSourceOwnerWorkspace} from './source-owner-workspace.mjs';

const owners = new WeakMap(), sources = new WeakMap();
// Reserve bounded source-check working space inside the existing quarantine
// ceiling. Packed request/header bytes can vary without a source-epoch change.
const SOURCE_CHECK_BYTES = SOURCE_OWNER_WORKSPACE_BYTES;
export const isOwnedHeldHistoryOwner = (owner, state) => owners.has(owner) && owners.get(owner) === state;
export function heldHistorySourceOwners(capture, quarantine, state) {
  const owned = sources.get(capture);
  if (!owned || owned.quarantine !== quarantine || owned.state !== state
    || !isHeldQuarantinePrivateOwnedBy(state, quarantine)) throw Error('held-history.source-owner-unverified');
  return owned;
}

// Explicit held-phase constructor only. Source evaluation is the FIXED local
// ARE owner, imported only for this opt-in path: no uploaded evaluator, callback
// registrar, wire proof or default reverse gateway -> CLI runtime dependency.
export function createOwnedHeldHistoryOwner(options = {}) {
  const keys = ['recovery_state', 'quarantine', 'wrapper'];
  if (!options || typeof options !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(options))
    || Reflect.ownKeys(options).length !== keys.length || Reflect.ownKeys(options).some(key => !keys.includes(key)
      || !Object.hasOwn(Object.getOwnPropertyDescriptor(options, key), 'value')))
    throw Error('held-history.owner-input-invalid');
  const {recovery_state: state, quarantine, wrapper} = options;
  if (!isOwnedRecoveryState(state) || !isOwnedHeldQuarantine(quarantine)
    || !isHeldQuarantinePrivateOwnedBy(state, quarantine) || !isCodexAppServerWrapper(wrapper))
    throw Error('held-history.owner-unverified');
  let active = null, busy = false, faulted = false, attempted = false, generation = 0;
  // Reuse only the fixed immutable semantic adapter snapshot. Decisions and
  // repository/context/source evidence are still evaluated at every fence.
  // Recreating this port per call discarded the router's exact-input lexical
  // evidence cache and repeated hundreds of identical pure primitive calls.
  const sourceDecisionPaths = Object.freeze({modulePort: createNativeSemanticModulePort()});
  const invalidate = () => {if (active) sources.delete(active); active = null;};
  const capture = async (...args) => {
    generation = Number.isSafeInteger(generation) && generation < Number.MAX_SAFE_INTEGER ? generation + 1 : null;
    const originalGeneration = generation;
    invalidate();
    if (args.length || busy || faulted || attempted || generation === null) {
      faulted = true; await quarantine.close(); throw Error('held-history.owner-unavailable');
    }
    busy = true; attempted = true;
    const assertGeneration = () => {if (faulted || generation !== originalGeneration)
      throw Error('held-history.owner-attempt-stale');};
    try {
      const {decide, inspectCliContextSources} = await import('../../../src/decision-cli.mjs');
      assertGeneration();
      quarantine.assert_current();
      const coverage = state.capture_history_coverage({complete: true});
      const ledger = wrapper.captureHistoricalRecovery();
      let normalLedger = null;
      const assertLedger = () => {
        if (normalLedger) {
          if (!isWrapperNormalRecoveryOwnedBy(normalLedger, wrapper) || normalLedger.assert_current() !== true)
            throw Error('held-history.normal-ledger-owner-stale');
        } else if (!isWrapperHistoryCaptureOwnedBy(ledger, wrapper) || ledger.assert_current() !== true)
          throw Error('held-history.cold-ledger-owner-stale');
      };
      const bindings = () => {
        assertGeneration();
        if (!isHeldQuarantinePrivateOwnedBy(state, quarantine) || !isHistoryCoverageOwnedBy(coverage, state)
          || !isWrapperHistoryCaptureOwnedBy(ledger, wrapper)
          || coverage.assert_current() !== true || ledger.assert_current() !== true)
          throw Error('held-history.bound-owner-stale');
      };
      const fixedSourceInput = freezeResult({schema_version: 'are.cli-request/v1',
          session_id: 'are-held-history:' + quarantine.inspect().quarantine_id,
          request_id: 'source:' + randomUUID(), request: {
            raw_request: 'Explain the current ARE integration sources.',
            objective_kind: 'understand', requested_effects: [],
            target_refs: ['implementation/agent-reasoning-engine'],
            constraints: ['Read-only source comparison; no effects or model calls'],
            field_postures: {request_id: 'inferred', raw_request: 'explicit', objective_kind: 'inferred',
              requested_effects: 'inferred', target_refs: 'inferred', constraints: 'inferred', evidence_refs: 'absent'}}});
      const fixedSourceReceipt = (() => {
        const initialRoute = decide('route', fixedSourceInput, sourceDecisionPaths);
        if (!initialRoute.ok || initialRoute.kind !== 'direct') throw Error('held-history.current-source-unverified');
        return initialRoute.receipt;
      })();
      const evaluateFixedSource = () => {
        // This inspector independently reroutes against CURRENT policy bytes,
        // checks the entire predecessor receipt and rereads runtime sources.
        // Repeating decide('route') immediately before it added no owner fact.
        // Retain only our immutable request/receipt, never a cached assessment.
        const context = inspectCliContextSources({...fixedSourceInput, previous_receipt: fixedSourceReceipt}, sourceDecisionPaths);
        if (!context.ok || context.context_delivery_qualified !== false || context.model_dispatch_qualified !== false
          || !/^[a-f0-9]{64}$/.test(context.source_epoch_digest ?? ''))
          throw Error('held-history.current-source-unverified');
        let bytes = 2 * Buffer.byteLength(JSON.stringify({input:fixedSourceInput,receipt:fixedSourceReceipt,context}));
        const entries = state.continuation_entries();
        const normal = normalLedger !== null && state.normal_recovery_admitted() === true;
        if (!normal && entries.length !== coverage.manifest.staged.length) throw Error('held-history.staged-source-unverified');
        for (const entry of entries) {
          const row = coverage.manifest.staged.find(item => item.record_digest === digestValue(entry));
          const handoff = entry.handoff;
          const checked = decide('route', {schema_version: 'are.cli-request/v1',
            session_id: handoff.source_receipt.session_id, request_id: handoff.source_receipt.request_id,
            request: handoff.source_request}, sourceDecisionPaths);
          bytes += 2 * Buffer.byteLength(JSON.stringify(checked));
          if ((!normal && !row?.origin_association) || !checked.ok || checked.kind !== 'direct'
            || digestValue(checked.receipt) !== digestValue(handoff.source_receipt)
            || !normal && checked.receipt.decision_profile_digest !== row.origin_association.decision_profile_digest
            || checked.receipt.decision_profile_digest !== fixedSourceReceipt.decision_profile_digest)
            throw Error('held-history.staged-source-unverified');
        }
        boundSourceOwnerWorkspace(bytes);
        return {frame: freezeResult({schema_version: 'are.held-history-current-source/v1',
          decision_profile_digest: fixedSourceReceipt.decision_profile_digest,
          source_epoch_digest: context.source_epoch_digest,
          source_snapshot_digest: digestValue(context.source_snapshot),
          runtime_profile_digest: context.runtime_profile_digest, authority_effect: 'none'}), bytes};
      };
      const source = () => {bindings(); const value = evaluateFixedSource(); bindings(); return value;};
      const initial = source();
      let sourceCapture;
      sourceCapture = Object.freeze({frame: initial.frame,
        retained_bytes: SOURCE_CHECK_BYTES + ledger.retained_bytes + 2 * Buffer.byteLength(JSON.stringify(coverage.manifest)),
        assert_current: () => {
          if (active !== sourceCapture || !sources.has(sourceCapture) || faulted) throw Error('held-history.source-stale');
          try {
            const current = source();
            if (digestValue(current.frame) !== digestValue(initial.frame))
              throw Error('held-history.source-drift');
            return true;
          } catch (error) {faulted = true; invalidate(); throw error;}
        }});
      active = sourceCapture;
      const assertTransactionSource = () => {
        assertGeneration();
        if (faulted || active !== sourceCapture || !sources.has(sourceCapture)
          || !isHeldQuarantinePrivateOwnedBy(state, quarantine)) throw Error('held-history.transaction-source-stale');
        assertLedger();
        const current = evaluateFixedSource();
        assertGeneration(); assertLedger();
        if (digestValue(current.frame) !== digestValue(initial.frame)) throw Error('held-history.source-drift');
        return true;
      };
      sources.set(sourceCapture, Object.freeze({quarantine, state, wrapper, coverage, ledger,
        assert_transaction_source: assertTransactionSource,
        prepare_normal_ledger: adoption => {
          if (normalLedger) throw Error('held-history.normal-ledger-already-prepared');
          assertTransactionSource();
          normalLedger = wrapper.prepareNormalRecoveryOwner(ledger, adoption);
          assertTransactionSource(); return normalLedger;
        }}));
      sourceCapture.assert_current();
      const batch = await quarantine.capture_history_batch(sourceCapture); assertGeneration(); return batch;
    } catch (error) {faulted = true; invalidate(); await quarantine.close(); throw error;}
    finally {busy = false;}
  };
  const owner = Object.freeze({capture, invalidate: () => {
    faulted = true; generation = null; invalidate(); void quarantine.close().catch(() => {});
  }}); owners.set(owner, state); return owner;
}
// Open Questions: exact same-journal reconnect settlement and managed CLI
// selection remain separate; this owner never writes or releases admission.
