/** Shared bounded iteration mechanism extracted from the original coding loop.
 * Domain adapters own prompts, tools, state/checkpoints and final proposals.
 * Open Questions: Craft native/agent/README.md. */
export async function runBoundedAgentLoop({initialStep=1,maximumSteps,step,onLimit}) {
 if(!Number.isSafeInteger(initialStep)||initialStep<1||!Number.isSafeInteger(maximumSteps)||maximumSteps<1||maximumSteps>64||typeof step!=='function'||typeof onLimit!=='function')throw new Error('AGENT_LOOP_BOUND');
 for(let index=initialStep;index<=maximumSteps;index++){
  const result=await step(index);if(result?.kind!=='continue-loop')return result;
 }
 return onLimit();
}
