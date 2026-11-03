import {decide} from './decision-cli.mjs';
import {createOwnedHostedHistoryBatchOwner} from '../packages/codex-app-server-wrapper/src/hosted-history-owner-capability.mjs';
export {createOwnedHeldHistoryOwner as createHeldRecoveryHistoryOwner, isOwnedHeldHistoryOwner}
  from '../packages/codex-app-server-wrapper/src/held-history-owner-capability.mjs';
export {isOwnedHostedHistoryBatch,isOwnedHostedHistoryReservation,isOwnedHostedHistoryOwner}
  from '../packages/codex-app-server-wrapper/src/hosted-history-owner-capability.mjs';
export function createHostedHistoryBatchOwner({recovery_state,rpc_client}={}) {
  return createOwnedHostedHistoryBatchOwner({recovery_state,rpc_client,evaluate_source_route:source=>decide('route',source)});
}
// Fixed implementation/registrar authority resides inside the actual bridge
// constructor; no generic registrar is exported. Open Questions: R.3c/R.3d.
