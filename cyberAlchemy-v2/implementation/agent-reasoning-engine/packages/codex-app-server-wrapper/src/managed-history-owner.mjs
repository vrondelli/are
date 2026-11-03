import {randomBytes} from 'node:crypto';
import {hostname} from 'node:os';
import {isAbsolute, resolve} from 'node:path';
import {backendProcessBirthRef} from './backend-process-birth.mjs';
import {createPrivateHistoryCommitObserver} from './private-history-commit-observer.mjs';
import {createWindowsClientRecoveryState} from './windows-client-recovery-state.mjs';
import {createGatewayTurnRejectionReader} from './turn-rejection-proof.mjs';
import {GATEWAY_COMPLETED_OBJECTIVE_GET} from './completed-objective-origin.mjs';
import {isAppServerRpcClient} from './rpc-client.mjs';
import {isPrivateRootJournalGateway} from './gateway.mjs';
import {createHostedHistoryBatchOwner} from '../../../src/hosted-history-batch-owner.mjs';
import {decide} from '../../../src/decision-cli.mjs';
import {createNativeSemanticModulePort} from '../../module-port/native-semantic-adapter.mjs';

const owners = new WeakSet();
export const isOwnedManagedHistoryConfiguration = value => owners.has(value);

// One worker owns the key, observer, private writer and fixed reader callbacks.
// No key/PID/evaluator/reader can be supplied through a profile, CLI or JSON.
export function createManagedHistoryOwner({state_path} = {}) {
  if (process.platform !== 'linux' || typeof state_path !== 'string' || !isAbsolute(state_path)
    || resolve(state_path) !== state_path) throw Error('managed-history.selection-invalid');
  const birth = backendProcessBirthRef(process.pid);
  if (!/^[a-f0-9]{64}$/.test(birth ?? '')) throw Error('managed-history.process-unverified');
  const key = randomBytes(32);
  // Reuse only the immutable source adapter, never a decision/receipt cache.
  // Every physical/source fence still evaluates its exact current input.
  const sourceDecisionPaths = Object.freeze({modulePort: createNativeSemanticModulePort()});
  const evaluateSource = request => decide('route', request, sourceDecisionPaths);
  let state = null, observer = null, rpc = null, rejectionReader = null, closed = false, stateAttempted = false, journalGateway = null;
  const current = () => {
    if (closed || backendProcessBirthRef(process.pid) !== birth) throw Error('managed-history.owner-stale');
    if (rpc) {
      const transport = rpc.inspect();
      if (transport.closed || transport.failure || !transport.transport?.connected
        || transport.transport.closing || transport.transport.failed) throw Error('managed-history.rpc-stale');
    }
  };
  let owner;
  owner = Object.freeze({
    bind_gateway: value => {
      current();
      if (journalGateway || stateAttempted || !isPrivateRootJournalGateway(value))
        throw Error('managed-history.journal-gateway-unverified');
      journalGateway = value;
    },
    create_observer: () => {
      current(); if (observer) throw Error('managed-history.observer-already-created');
      observer = createPrivateHistoryCommitObserver({path: state_path,
        private_owner: {host_name: hostname(), process_id: process.pid, birth_ref: birth},
        evaluate_source_route: evaluateSource, history_settlement_key: key});
      return observer;
    },
    create_state: mode => {
      current(); if (stateAttempted || !['ordinary', 'held'].includes(mode)) throw Error('managed-history.state-unavailable');
      stateAttempted = true;
      state = createWindowsClientRecoveryState({path: state_path, consumer_id: 'codex:human-chat',
        acknowledgement_phase: true, require_admission_rendezvous: true, defer_connection_binding: true,
        retirement_phase: true, read_turn_rejection: query => {
          current(); if (!rejectionReader) throw Error('managed-history.reader-unbound'); return rejectionReader(query);
        }, origin_association_phase: true, read_completed_objective: query => {
          current(); if (!rpc) throw Error('managed-history.reader-unbound'); return rpc.request(GATEWAY_COMPLETED_OBJECTIVE_GET, query);
        }, evaluate_source_route: evaluateSource, history_qualification_phase: true,
        create_history_owner: () => {
          current(); if (!rpc) throw Error('managed-history.reader-unbound');
          return createHostedHistoryBatchOwner({recovery_state: state, rpc_client: rpc});
        }, history_settlement_key: key, held_quarantine_phase: mode === 'held', private_root_journal_gateway: journalGateway});
      return state;
    },
    bind_rpc: (value, epoch) => {
      current();
      if (!state || rpc || !isAppServerRpcClient(value) || !/^[a-f0-9]{64}$/.test(epoch ?? '')
        || state.acknowledgement_mode().connection_epoch_digest !== epoch) throw Error('managed-history.rpc-unverified');
      rpc = value; current();
      rejectionReader = createGatewayTurnRejectionReader({rpc_client: rpc, connection_epoch_digest: epoch});
    },
    owns_state: value => !closed && state !== null && state === value,
    state_path,
    close: () => {
      if (closed) return;
      closed = true; owners.delete(owner); key.fill(0);
      try {observer?.close();} finally {state?.close();}
    },
  });
  owners.add(owner); return owner;
}

// Open Questions: managed assembly and native full recovery qualification are
// owned by the finishing DAG; this configuration is not a live session receipt.
