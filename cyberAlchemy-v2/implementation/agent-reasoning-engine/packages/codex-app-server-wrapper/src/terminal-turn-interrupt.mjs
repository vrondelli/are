import {digestValue,isRecord,nonEmptyString} from './canonical.mjs';
import {plainOriginData} from './private-origin-association.mjs';
import {verifyCodexModelEntryReceipt} from './model-entry-receipt.mjs';
import {nativeDispatchProvenanceMatches} from './native-dispatch-provenance.mjs';

const sealed=observation=>{if(!plainOriginData(observation))return false;
  const {observation_digest,...material}=observation;return observation_digest===digestValue(material);};
// Original-history integrity ONLY,not an owner,live admission or replay proof.
// The existing recovery owner must STILL join fresh complete native history,
// the private consumed ACK,semantic checkpoint,current source and connection.
export function isKnownTerminalTurnInterrupt(row,requests,observations,threadIds){
  try{
    if(!plainOriginData(row,0,{left:65536}) || row.method!=='turn/interrupt' || row.generated
      || row.status!=='complete' || row.response?.error || !isRecord(row.response?.result)
      || Object.keys(row.response.result).length!==0 || row.response_digest!==digestValue(row.response)
      || !Array.isArray(requests) || !Array.isArray(observations) || !Array.isArray(threadIds))return false;
    const threads=threadIds.filter(id=>nonEmptyString(id) && id===id.trim() && Buffer.byteLength(id)<=256
      && row.thread_ref==='backend-thread:'+digestValue(id));
    if(threads.length!==1)return false;
    const matches=requests.filter(request=>{
      if(!plainOriginData(request,0,{left:65536}) || request.method!=='turn/start' || request.thread_ref!==row.thread_ref
        || request.generated || request.pre_dispatch_rejection || request.status!=='complete' || request.response?.error
        || request.response_digest!==digestValue(request.response))return false;
      const turnId=request.response?.result?.turn?.id,receipt=request.model_entry_proof?.receipt;
      if(!nonEmptyString(turnId) || turnId!==turnId.trim() || Buffer.byteLength(turnId)>256
        || !verifyCodexModelEntryReceipt(receipt,{request_binding_digest:request.binding_digest})
        || receipt.source!=='direct' || receipt.thread_ref!==row.thread_ref
        || !nativeDispatchProvenanceMatches(request.native_dispatch_provenance,request,'codex:human-chat','codex-app-server/v1','interaction-bound'))return false;
      const binding=digestValue({method:'turn/interrupt',params:{threadId:threads[0],turnId}});
      if(row.binding_digest!==binding || row.request_key!=='turn-interrupt:'+binding)return false;
      const accepted=observations.filter(o=>plainOriginData(o) && o.kind==='turn-start-accepted'
        && o.thread_ref===row.thread_ref && o.turn_ref===digestValue(turnId)
        && o.request_key_digest===digestValue(request.request_key) && o.request_digest===request.binding_digest);
      // The host observation seals the upstream response; the journal response
      // may have its client ID restored. Join request/turn identities,never
      // equate digests from two different transport-ID domains.
      if(accepted.length!==1 || !sealed(accepted[0]))return false;
      const terminals=observations.filter(o=>plainOriginData(o) && ['turn-completion-observed','turn-history-verified'].includes(o.kind)
        && o.thread_ref===row.thread_ref && o.turn_ref===accepted[0].turn_ref);
      return terminals.some(o=>o.kind==='turn-completion-observed' && o.turn_status==='interrupted')
        && terminals.every(o=>sealed(o) && o.request_key_digest===accepted[0].request_key_digest
          && o.request_digest===accepted[0].request_digest && (o.turn_status==='interrupted'
            || o.kind==='turn-history-verified' && o.turn_status==='inProgress'));
    });
    return matches.length===1;
  }catch{return false;}
}
// Open Questions: unknown/errored controls,steering,compaction and no-op controls
// are not qualified here. A merely successful control response is insufficient.
