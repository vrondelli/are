import {runBoundedAgentLoop} from './bounded-agent-loop.mjs';
import {parseBusinessAgentEvent} from './agent-events.mjs';

/** Business adapter over the extracted original bounded loop. Native owners
 * supply durable checkpoints, original Query tools and release/authority checks.
 * This module creates no journal, queue, provider client or business mutation.
 * Open Questions: Craft native/agent/README.md. */
export async function runBusinessAgentTask({state,maximumSteps,model,tool,checkpoint,assertCurrent,checkRelease,validateProposal=async value=>value,signal,onLimit}) {
 if(!state||!Array.isArray(state.history)||typeof model!=='function'||typeof tool!=='function'||typeof checkpoint!=='function'||typeof assertCurrent!=='function'||typeof checkRelease!=='function')throw new Error('BUSINESS_AGENT_PORTS_REQUIRED');
 const live=()=>{if(signal?.aborted)throw new Error('BUSINESS_AGENT_CANCELLED');if(assertCurrent()!==true)throw new Error('BUSINESS_AGENT_STALE');};
 const seen=new Set(state.history.map(h=>h.event?.event_id).filter(Boolean));
 return runBoundedAgentLoop({initialStep:state.modelAttempts+1,maximumSteps,
  async step(step){
   live();await checkRelease({phase:'model-input',history:state.history});live();
   await checkpoint({kind:'model-intent',step});live();
   const generated=await model({step,history:state.history});live();
   const parsed=parseBusinessAgentEvent(generated);if(!parsed.ok)throw new Error(parsed.reason_codes.join(','));
   const event=parsed.value;if(seen.has(event.event_id))throw new Error('BUSINESS_AGENT_DUPLICATE_EVENT');seen.add(event.event_id);
   if(event.kind==='tool-request'){
    live();await checkpoint({kind:'tool-intent',step,event});live();
    const result=await tool({step,event});live();
    await checkRelease({phase:'tool-checkpoint',result,event});live();
    state.history.push({step,event,result});await checkpoint({kind:'tool-complete',step,event,result,history:state.history});live();return {kind:'continue-loop'};
   }
   const proposal=await validateProposal(event.proposal);live();
   await checkRelease({phase:'final-proposal',proposal});live();
   const checkedEvent={...event,proposal};state.history.push({step,event:checkedEvent});await checkpoint({kind:'final-proposal',step,event:checkedEvent,history:state.history});live();
   return {kind:'proposal',proposal,history:state.history,steps:step};
  },onLimit:()=>typeof onLimit==='function'?onLimit():{kind:'limit',history:state.history}});
}
