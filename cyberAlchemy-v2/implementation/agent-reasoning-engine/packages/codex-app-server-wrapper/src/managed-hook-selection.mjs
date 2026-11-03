import {join, isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {freezeResult} from './canonical.mjs';

// Shared by the actual launch path and offline argv verification. This selects
// fixed code/flags; it does not install, trust, start or configure a host.
export function managedHookSelection(config) {
  if(typeof config?.stateDir!=='string' || !isAbsolute(config.stateDir)
    || ['hookBridge','requireMcpHookRelay','hookContinuationState','bindHookFileChanges'].some(key=>typeof config[key]!=='boolean'))
    throw Error('managed-session.hook-selection-invalid');
  if (config.hookPreparedPrompts !== undefined && typeof config.hookPreparedPrompts !== 'boolean') throw Error('managed-session.hook-selection-invalid');
  if (['hookAcknowledgedPrompts','hookCompactContext','hookOwnerTextContext','hookRetireRejectedTurns','hookOriginAssociations','hookHistoryRecovery'].some(key => config[key] !== undefined && typeof config[key] !== 'boolean'))
    throw Error('managed-session.hook-selection-invalid');
  if (config.ordinaryCompactContext !== undefined && typeof config.ordinaryCompactContext !== 'boolean')
    throw Error('managed-session.hook-selection-invalid');
  if(config.requireMcpHookRelay && !config.hookBridge
    || config.hookContinuationState && (!config.hookBridge || !config.requireMcpHookRelay)
    || config.bindHookFileChanges && !config.hookContinuationState
    || config.hookPreparedPrompts && !config.hookContinuationState
    || config.hookAcknowledgedPrompts && !config.hookPreparedPrompts
    || config.hookCompactContext && !config.hookAcknowledgedPrompts
    || config.hookOwnerTextContext && !config.hookCompactContext
    || config.hookRetireRejectedTurns && !config.hookAcknowledgedPrompts
    || config.hookOriginAssociations && (!config.hookRetireRejectedTurns || process.platform==='win32')
    || config.hookHistoryRecovery && (process.platform !== 'linux' || !config.hookOriginAssociations || !config.hookCompactContext)
    || config.ordinaryCompactContext && (config.hookBridge || config.requireMcpHookRelay || config.hookContinuationState
      || config.hookPreparedPrompts || config.hookAcknowledgedPrompts || config.hookCompactContext || config.hookOwnerTextContext
      || config.bindHookFileChanges || config.hookRetireRejectedTurns || config.hookOriginAssociations || config.hookHistoryRecovery))
    throw Error('managed-session.hook-selection-incompatible');
  const path=join(config.stateDir,'hook-connection.json');
  const entry=fileURLToPath(new URL('../../are-mcp-server/bin/are-hook-mcp-server.mjs',import.meta.url));
  return freezeResult({expected_mcp_servers:config.requireMcpHookRelay?[{name:'are_hosted_hook_relay',command:process.execPath,
    args:[entry,'--connection-file',path,...(config.hookContinuationState?['--fail-closed-bound-prompts']:[])],tools:['are_hook_observe']}]:[],
  client_args:[...(config.hookBridge?['--hook-connection-file',path]:[]),...(config.requireMcpHookRelay?['--require-mcp-hook-relay']:[]),
    ...(config.hookContinuationState?['--hook-continuation-state']:[]),...(config.bindHookFileChanges?['--hook-bind-file-changes']:[]),
    ...(config.hookPreparedPrompts?['--hook-prepared-prompts']:[]),
    ...(config.hookAcknowledgedPrompts?['--hook-acknowledged-prompts']:[]),
    ...(config.hookRetireRejectedTurns?['--hook-retire-rejected-turns']:[]),
    ...(config.hookOriginAssociations?['--hook-origin-associations']:[])],
    gateway_args: config.hookPreparedPrompts ? ['--require-model-entry-receipt','--allow-prepared-continuations',
      ...(config.hookAcknowledgedPrompts?['--allow-acknowledged-prepared-prompts']:[]),
      ...(config.hookCompactContext?['--allow-compact-prepared-context']:[]),
      ...(config.hookOwnerTextContext?['--allow-owner-text-context']:[])]
      : config.ordinaryCompactContext ? ['--require-model-entry-receipt','--allow-compact-ordinary-context'] : []});
}
