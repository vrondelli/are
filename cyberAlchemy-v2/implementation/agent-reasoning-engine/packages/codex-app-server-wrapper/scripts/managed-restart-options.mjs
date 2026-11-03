// Closed disposable-canary selections, not managed-client configuration.
const FLAGS = new Set([
  '--requirement-tracking', '--finishing-plan', '--candidate-codex-0162',
  '--compaction', '--compaction-after-restart', '--steering',
  '--windows-guarded-steering', '--lost-steer-http-response', '--lost-steer-rpc-response',
  '--abrupt-hosted-client-loss', '--abrupt-stack-loss', '--abrupt-terminal-client-loss',
  '--abrupt-active-client-loss',
  '--companion-threads-observation',
]);

export function validCompanionThreadProbeAck(value, stage, observationDigest) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === 'observation_digest,ok,schema_version,stage'
    && value.schema_version === 'are.companion-thread-probe-ack/v1' && value.stage === stage
    && typeof observationDigest === 'string' && /^[a-f0-9]{64}$/.test(observationDigest)
    && value.observation_digest === observationDigest && typeof value.ok === 'boolean';
}

export function parseManagedRestartOptions(flags, platform = process.platform) {
  const has = flag => flags.includes(flag);
  if (!Array.isArray(flags) || flags.length > FLAGS.size
    || new Set(flags).size !== flags.length || flags.some(flag => !FLAGS.has(flag))) {
    throw new Error('managed-restart.options-invalid');
  }
  const requirementTracking = has('--requirement-tracking');
  const finishingPlanRequested = has('--finishing-plan');
  const candidateCodex0162 = has('--candidate-codex-0162');
  const compactionRequested = has('--compaction');
  const explicitCompactionAfterRestart = has('--compaction-after-restart');
  const steeringBeforeRestart = has('--steering');
  const guardedWindowsSteering = has('--windows-guarded-steering');
  const lostSteerHttpResponse = has('--lost-steer-http-response');
  const lostSteerRpcResponse = has('--lost-steer-rpc-response');
  const abruptHostedClientLoss = has('--abrupt-hosted-client-loss');
  const abruptStackLoss = has('--abrupt-stack-loss');
  const abruptTerminalClientLoss = has('--abrupt-terminal-client-loss');
  const abruptActiveClientLoss = has('--abrupt-active-client-loss');
  const companionThreadsObservation = has('--companion-threads-observation');
  if (finishingPlanRequested && !requirementTracking
    || candidateCodex0162 && !(finishingPlanRequested && requirementTracking)
    || explicitCompactionAfterRestart && !compactionRequested
    || guardedWindowsSteering && !(platform === 'win32' && steeringBeforeRestart)
    || lostSteerHttpResponse && !guardedWindowsSteering
    || lostSteerRpcResponse && !(guardedWindowsSteering && (abruptHostedClientLoss || abruptStackLoss))
    || lostSteerHttpResponse && lostSteerRpcResponse
    || abruptHostedClientLoss && !(lostSteerHttpResponse || lostSteerRpcResponse)
    || abruptStackLoss && !(guardedWindowsSteering
      && (lostSteerHttpResponse || lostSteerRpcResponse) && !abruptHostedClientLoss)
    || abruptTerminalClientLoss && (platform !== 'linux' || abruptHostedClientLoss || abruptStackLoss
      || lostSteerHttpResponse || lostSteerRpcResponse || guardedWindowsSteering || abruptActiveClientLoss)
    || abruptActiveClientLoss && (platform !== 'linux' || abruptHostedClientLoss || abruptStackLoss
      || lostSteerHttpResponse || lostSteerRpcResponse || guardedWindowsSteering || steeringBeforeRestart
      || compactionRequested && !explicitCompactionAfterRestart)
    || companionThreadsObservation && (platform !== 'linux' || !candidateCodex0162
      || compactionRequested || steeringBeforeRestart || abruptHostedClientLoss || abruptStackLoss
      || abruptTerminalClientLoss || abruptActiveClientLoss)) {
    throw new Error('managed-restart.options-invalid');
  }
  const pendingSteerRecovery = lostSteerHttpResponse || lostSteerRpcResponse;
  const compactionAfterRestart = compactionRequested && (explicitCompactionAfterRestart || pendingSteerRecovery);
  return Object.freeze({requirementTracking, finishingPlanRequested, candidateCodex0162,
    compactionRequested, compactionBeforeRestart: compactionRequested && !compactionAfterRestart,
    compactionAfterRestart, pendingSteerRecovery, steeringBeforeRestart, guardedWindowsSteering,
    lostSteerHttpResponse, lostSteerRpcResponse, abruptHostedClientLoss, abruptStackLoss,
    abruptTerminalClientLoss, abruptActiveClientLoss, companionThreadsObservation});
}
