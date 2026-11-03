// DEFAULT-OFF disposable native fixtures,not a production gateway or owner.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,lstatSync,readFileSync,realpathSync,renameSync,writeFileSync,mkdirSync,readdirSync} from 'node:fs';
import {createServer} from 'node:http';
import {hostname} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {digestValue} from '../src/canonical.mjs';
import {verifyQualifiedHistoryRecoveryRecord} from '../src/windows-client-recovery-state.mjs';
import {preparedCanaryInitialInput,preparedCanaryCleanupObservation,closePreparedCanaryManager,requirePreparedPlanCheckpoint} from './prepared-hooks-cli-journey.mjs';
import {createFileGatewaySessionStore} from '../src/gateway-session-store.mjs';
import {verifyReasoningStateLog} from '../../reasoning-state-runtime/index.mjs';
import {verifyCodexModelEntryReceipt} from '../src/model-entry-receipt.mjs';

export const PREPARED_HOOK_FAULT_CASES=Object.freeze(['callback-missing','hooks-omitted','relay-terminated',
  'callback-timeout','http-disconnected-pending','backend-terminated-pending','owner-terminated-pending']);
export const PREPARED_COLD_FAULT_CASES=Object.freeze(['callback-timeout','owner-terminated-pending']);
const PRE_ADMISSION=new Set(['hooks-omitted','relay-terminated']);
const CRASH=new Set(['backend-terminated-pending','owner-terminated-pending']);
const hash=text=>createHash('sha256').update(text).digest('hex');
export function preparedHookFaultCase(args,platform=process.platform){
  const flag=args?.[0];if(typeof flag!=='string' || !flag.startsWith('--prepared-hook-fault='))return null;
  const name=flag.slice('--prepared-hook-fault='.length);
  assert.ok(platform==='linux' && PREPARED_HOOK_FAULT_CASES.includes(name)
    && (args.length===3 || args.length===4 && (args[3]==='--cold-reinspect' && PREPARED_COLD_FAULT_CASES.includes(name)
      || args[3]==='--concurrent-rejection' && name==='http-disconnected-pending'))
    && args[1]==='--origin-associations' && args[2]==='--history-recovery','prepared-fault.exact-selection-required');
  return name;
}
function privateFile(path,max=4096){
  const s=lstatSync(path);assert.ok(s.isFile() && !s.isSymbolicLink() && s.uid===process.getuid()
    && (s.mode&0o077)===0 && s.nlink===1 && s.size>0 && s.size<=max,'prepared-fault.private-file-required');
  return {identity:{dev:s.dev,ino:s.ino,uid:s.uid,mode:s.mode,size:s.size},bytes:readFileSync(path)};
}
export function retainPreparedFaultFile(path){
  const source=privateFile(path),target=path+'.fault-retained';
  assert.equal(existsSync(target),false,'prepared-fault.retention-target-exists');renameSync(path,target);
  const retained=privateFile(target);assert.deepEqual(retained.identity,source.identity);
  assert.equal(hash(retained.bytes),hash(source.bytes));
  return {retained_path:target,retained_identity:retained.identity,retained_bytes_sha256:hash(retained.bytes)};
}
function proc(pid){
  const raw=readFileSync(`/proc/${pid}/stat`,'utf8'),fields=raw.slice(raw.lastIndexOf(')')+2).split(' ');
  return {pid,parent_pid:Number(fields[1]),start_time:fields[19]};
}
export function selectPreparedActiveNative(observation,ownerPid,binary,readExe=pid=>realpathSync(`/proc/${pid}/exe`)){
  const expected=realpathSync(binary);
  const selected=observation.processes.filter(row=>row.alive_now===true && row.parent_pid===ownerPid).filter(row=>{
    try{return readExe(row.pid)===expected;}catch{return false;}});
  assert.equal(selected.length,1,'prepared-fault.unique-active-native-writer-required');return selected[0];
}
// PIDFD binds the kernel process before the final birth check and signal. No
// fallback to killing a PID/name if pidfd or any ownership check is unavailable.
const PIDFD_SCRIPT=`import os,signal,sys,json
pid=int(sys.argv[1]); expected=sys.argv[2]
fd=os.pidfd_open(pid,0)
try:
    with open('/proc/'+str(pid)+'/stat',encoding='utf8') as source: raw=source.read()
    actual=raw[raw.rfind(')')+2:].split()[19]
    if actual!=expected: raise RuntimeError('birth mismatch')
    signal.pidfd_send_signal(fd,signal.SIGKILL,None,0)
    print(json.dumps({'pid':pid,'start_time':actual,'signal':'SIGKILL','signal_sent':True}))
finally: os.close(fd)
`;
export function signalOwnedPreparedFaultProcess(manager,pid,expectedExe){
  const observation=preparedCanaryCleanupObservation(manager);
  assert.ok(observation?.root_birth_observed && !observation.observation_failed
    && manager.exitCode===null && manager.signalCode===null && pid!==manager.pid && pid!==process.pid,
    'prepared-fault.live-owner-required');
  const matches=observation.processes.filter(row=>row.pid===pid && row.alive_now===true);
  assert.equal(matches.length,1,'prepared-fault.unique-live-owned-birth-required');
  const identity=matches[0],seen=new Set();let cursor=identity;
  while(cursor.pid!==manager.pid){assert.ok(!seen.has(cursor.pid),'prepared-fault.ancestry-cycle');seen.add(cursor.pid);
    const parents=observation.processes.filter(row=>row.pid===cursor.parent_pid);
    assert.equal(parents.length,1,'prepared-fault.manager-ancestry-required');cursor=parents[0];}
  assert.equal(proc(pid).start_time,identity.start_time,'prepared-fault.birth-changed');
  assert.equal(realpathSync(`/proc/${pid}/exe`),realpathSync(expectedExe),'prepared-fault.executable-mismatch');
  const result=spawnSync('/usr/bin/python3',['-I','-S','-c',PIDFD_SCRIPT,String(pid),identity.start_time],
    {encoding:'utf8',timeout:5000,maxBuffer:4096,env:{PATH:'/usr/bin:/bin',LANG:'C.UTF-8'}});
  assert.equal(result.status,0,'prepared-fault.pidfd-signal-unverified');
  const value=JSON.parse(result.stdout);assert.ok(value.pid===pid && value.start_time===identity.start_time
    && value.signal==='SIGKILL' && value.signal_sent===true,'prepared-fault.pidfd-result-invalid');
  return {...value,birth_digest:digestValue(identity),complete_process_closure_verified:false,authority_effect:'none'};
}
const wait=ms=>new Promise(done=>setTimeout(done,ms));
async function until(read,reason,ms=30000){const end=Date.now()+ms;while(Date.now()<end){const value=read();if(value)return value;await wait(25);}throw Error(reason);}
function journalEvents(scratch){const path=join(scratch,'sessions.jsonl');
  assert.ok(lstatSync(path).size<=8*1024*1024,'prepared-fault.journal-bound');
  return readFileSync(path,'utf8').trim().split('\n').map(JSON.parse);}
function messages(events){return events.filter(row=>row.event_kind==='delivery-enqueued').map(row=>row.content?.delivery?.message);}
export function qualifyPreparedHookFault({case_name,status,response,transport_failure,private_record,session,events,
  thread_id,request_key,raw_request,provider_requests,callback_attempts,signal_observation,closure,plan_proof}={}){
  assert.ok(PREPARED_HOOK_FAULT_CASES.includes(case_name),'prepared-fault.case-required');
  assert.equal(provider_requests,0,'prepared-fault.provider-entry-forbidden');
  assert.equal(verifyQualifiedHistoryRecoveryRecord(private_record),true,'prepared-fault.private-owner-required');
  assert.ok(private_record.accepted_turns.length===0 && private_record.retired_turns.length===0
    && private_record.continuation_handoffs.length===0,'prepared-fault.no-acceptance-or-retirement');
  assert.equal(session?.consumer_id,'codex:human-chat','prepared-fault.session-owner-required');
  const turns=session.requests.filter(row=>row.method==='turn/start');
  if(PRE_ADMISSION.has(case_name)){
    assert.equal(status,409,'prepared-fault.catalog-trust-rejection-required');
    assert.equal(response?.reason,case_name==='hooks-omitted'?'windows-client.mcp-hook-trust-unavailable'
      :'windows-client.restricted-mcp-catalog-unavailable','prepared-fault.exact-early-refusal-required');
    assert.equal(private_record.pending_turn,null,'prepared-fault.early-intent-forbidden');
    assert.equal(turns.length,0,'prepared-fault.early-native-intent-forbidden');
  }else{
    const pending=private_record.pending_turn;
    assert.ok(pending?.schema_version==='are.codex-client-pending-turn/v3' && pending.thread_id===thread_id
      && pending.request_key===request_key && pending.text_digest===hash(raw_request) && pending.prompt_admission===null,
      'prepared-fault.exact-unconsumed-intent-required');
    assert.equal(turns.length,1,'prepared-fault.no-retry-required');
    assert.ok(turns[0].request_key===request_key && turns[0].binding_digest===pending.request_binding_digest
      && verifyCodexModelEntryReceipt(turns[0].model_entry_proof?.receipt)
      && turns[0].model_entry_proof?.receipt?.request_binding_digest===pending.request_binding_digest,
      'prepared-fault.actual-preflight-binding-required');
    assert.ok(plan_proof?.plans>=1 && plan_proof.plan_context_digests?.includes(turns[0].model_entry_proof.receipt.plan_context_digest),
      'prepared-fault.full-plan-required');
    if(case_name==='http-disconnected-pending')assert.equal(transport_failure,'caller-aborted','prepared-fault.actual-disconnect-required');
    else if(!CRASH.has(case_name))assert.ok(status===409 && response?.reason==='windows-client.native-admission-held',
      'prepared-fault.admission-held-required');
    else assert.ok(status===409 && response?.reason==='windows-client.native-admission-held' || transport_failure==='fetch-failed',
      'prepared-fault.interrupted-request-required');
    if(case_name==='backend-terminated-pending')assert.ok(messages(events).some(message=>message?.error?.code===-32090
      && message.error.data?.signal==='SIGKILL') || ['rpc.transport-closed','rpc.transport-exited','rpc.transport-failed','rpc.closed']
      .includes(response?.admission_diagnostic?.rpc_failure),'prepared-fault.actual-native-transport-fence-required');
    if(!CRASH.has(case_name))assert.ok(messages(events).some(message=>message?.method==='hook/completed'
      && message.params?.threadId===thread_id && message.params.run?.eventName?.toLowerCase()==='userpromptsubmit'
      && message.params.run.status==='blocked'),'prepared-fault.native-hook-block-required');
  }
  if(case_name!=='callback-missing' && !PRE_ADMISSION.has(case_name))assert.equal(callback_attempts,1,'prepared-fault.exact-sink-attempt-required');
  if(CRASH.has(case_name) || case_name==='relay-terminated')assert.ok(signal_observation?.signal_sent===true
    && signal_observation.signal==='SIGKILL','prepared-fault.actual-owned-signal-required');
  assert.ok(closure?.root_birth_observed && !closure.observation_failed && closure.manager_exit_observed
    && closure.manager_exit_signal===null && closure.observed_owned_processes_closed===true
    && closure.manager_exit_code===(case_name==='owner-terminated-pending'?1:0),'prepared-fault.expected-exit-and-closure-required');
  return {schema_version:'are.prepared-native-hook-fault/v1',ok:true,case_name,expected_failure_verified:true,
    http_status:status,response_reason:response?.reason??null,transport_failure,
    no_native_turn_intent:PRE_ADMISSION.has(case_name),unconsumed_intent_retained:!PRE_ADMISSION.has(case_name),
    native_dispatch_outcome:PRE_ADMISSION.has(case_name)?'not-requested':'not-certified-as-undispatched',
    native_prompt_block_verified:!PRE_ADMISSION.has(case_name) && !CRASH.has(case_name),
    checkpointed_plan_verified:!PRE_ADMISSION.has(case_name),callback_sink_attempts:callback_attempts,
    signal_observation,process_closure_observation:closure,ordinary_successful_shutdown:closure.manager_exit_code===0,
    local_fixture_provider_requests:0,external_model_calls:0,complete_process_tree_qualified:false,
    omission_crash_restart_verified:false,complete_product_qualified:false,authority_effect:'none'};
}

export function readPreparedFaultFinalState(scratch,selected,threadId,providerRequests){
  const path=join(scratch,'sessions.jsonl'),source=privateFile(path,8*1024*1024),events=JSON.parse('['+source.bytes.toString().trim().split('\n').join(',')+']');
  // Read-model replay only. Never acquire/reclaim a lock on failed live state.
  // The existing owner validates an EXACT byte copy; no event is invented and
  // this replay is not a live gateway,admission capability or proof alias.
  const observer=join(scratch,'fault-observation');mkdirSync(observer,{mode:0o700});
  const copy=join(observer,'journal.jsonl');writeFileSync(copy,source.bytes,{flag:'wx',mode:0o600});
  const owner=createFileGatewaySessionStore({path:copy,store_id:events[0].store_id});let session;
  try{session=owner.getSession('codex:human-chat');}finally{owner.close();}
  assert.equal(hash(readFileSync(path)),hash(source.bytes),'prepared-fault.original-journal-changed');
  const directory=join(scratch,'reasoning-state'),files=existsSync(directory)?readdirSync(directory).filter(name=>name.endsWith('.jsonl')):[];
  assert.ok(files.length<=32,'prepared-fault.ledger-count-bound');let bytes=0,planProof=null;
  for(const name of files){const logPath=join(directory,name);bytes+=lstatSync(logPath).size;
    assert.ok(bytes<=64*1024*1024,'prepared-fault.ledger-byte-bound');const log=verifyReasoningStateLog(logPath);
    assert.equal(log.ok,true,'prepared-fault.actual-log-integrity-required');
    if(log.value.records.some(row=>row.record_kind==='reasoning-state-event' && row.value.event_kind==='plan-context-recorded')){
      assert.equal(planProof,null,'prepared-fault.unique-plan-ledger-required');
      planProof=requirePreparedPlanCheckpoint(log.value.records,selected,threadId);
    }
  }
  return {private_record:JSON.parse(privateFile(join(scratch,'client-state.json'),262144).bytes),session,events,
    plan_proof:planProof,provider_requests:providerRequests,journal_observation_sha256:hash(source.bytes)};
}

export async function runPreparedHookFault({case_name,scratch,hook_path,config_root,manager,binary,thread_id,request_key,
  selected_plan,request_turn,read_final,on_observation=null,on_pending=null}={}){
  assert.ok(PREPARED_HOOK_FAULT_CASES.includes(case_name),'prepared-fault.case-required');
  assert.ok(on_pending===null || case_name==='http-disconnected-pending' && typeof on_pending==='function',
    'prepared-fault.pending-probe-selection-required');
  const original=privateFile(hook_path),connection=JSON.parse(original.bytes);
  assert.ok(resolve(dirname(hook_path))===realpathSync(scratch) && connection.owner_process?.platform==='linux'
    && connection.owner_process.hostname===hostname(),'prepared-fault.actual-private-connection-required');
  const input=preparedCanaryInitialInput(selected_plan),abort=new AbortController();
  let sink=null,attempts=0,requestSettled=false,retained=null,signalObservation=null;
  let sinkEntered=false;
  const closeSink=async()=>{if(sink){const current=sink;sink=null;current.closeAllConnections();await new Promise(done=>current.close(done));}};
  try{
    if(case_name==='callback-missing')retained=retainPreparedFaultFile(hook_path);
    else if(case_name==='hooks-omitted'){
      const path=join(config_root,'hooks.json');retained=retainPreparedFaultFile(path);
      writeFileSync(path,JSON.stringify({hooks:{}}),{flag:'wx',mode:0o600});
    }else if(case_name==='relay-terminated'){
      const observed=preparedCanaryCleanupObservation(manager);
      const relays=observed.processes.filter(row=>row.alive_now).filter(row=>{
        try{const args=readFileSync(`/proc/${row.pid}/cmdline`).toString().split('\0');return args.includes(hook_path)
          && args.some(arg=>arg.endsWith('/are-mcp-server/bin/are-hook-mcp-server.mjs'));}catch{return false;}});
      assert.equal(relays.length,1,'prepared-fault.unique-relay-required');
      signalObservation=signalOwnedPreparedFaultProcess(manager,relays[0].pid,process.execPath);
      await until(()=>!existsSync(`/proc/${relays[0].pid}`),'prepared-fault.relay-exit-unobserved',5000);
    }else{
      // Fault sink only: never evaluates/adopts an event,returns context,or
      // supplies a receipt. It makes the real MCP callback unavailable in flight.
      sink=createServer(async(request,response)=>{try{
        assert.equal(++attempts,1);assert.equal(request.method,'POST');assert.equal(request.url,'/hook-events');
        assert.equal(request.headers.authorization,'Bearer '+connection.token);
        const chunks=[];let bytes=0;for await(const chunk of request){bytes+=chunk.length;assert.ok(bytes<=1048576);chunks.push(chunk);}
        const event=JSON.parse(Buffer.concat(chunks));assert.equal(event.session_id,thread_id);
        assert.equal(event.hook_event_name,'UserPromptSubmit');assert.equal(hash(event.prompt),hash(input.raw_request));
        sinkEntered=true; // Intentionally no response/admission or tool call.
      }catch{response.writeHead(500);response.end('disposable fault sink rejected event');}});
      await new Promise(done=>sink.listen(0,'127.0.0.1',done));
      writeFileSync(hook_path,JSON.stringify({...connection,url:`http://127.0.0.1:${sink.address().port}/hook-events`}),{mode:0o600});
    }
    const pending=request_turn(input,abort.signal).then(value=>{requestSettled=true;return {...value,transport_failure:null};},error=>{
      requestSettled=true;return {status:null,response:null,transport_failure:abort.signal.aborted?'caller-aborted':'fetch-failed'};});
    if(!PRE_ADMISSION.has(case_name) && case_name!=='callback-missing'){
      await until(()=>sinkEntered,'prepared-fault.native-callback-not-observed',30000);
      if(case_name==='http-disconnected-pending'){
        if(on_pending)await on_pending();
        assert.equal(requestSettled,false,'prepared-fault.http-disconnect-too-late');abort.abort();
      }else if(CRASH.has(case_name)){
        let pid,exe;
        if(case_name==='owner-terminated-pending'){
          const lock=JSON.parse(readFileSync(join(scratch,'sessions.jsonl.writer.lock'),'utf8'));
          assert.equal(lock.process_id,connection.owner_process.pid,'prepared-fault.co-located-owner-required');
          pid=lock.process_id;exe=process.execPath;
        }else{
          // The journal-bound stable controller identity is NOT necessarily the
          // current writer after controlled history adoption. Select the unique
          // pinned native child of the actual callback/private writer owner.
          const observed=preparedCanaryCleanupObservation(manager);
          const active=selectPreparedActiveNative(observed,connection.owner_process.pid,binary);
          pid=active.pid;exe=binary;
        }
        signalObservation=signalOwnedPreparedFaultProcess(manager,pid,exe);
        signalObservation={...signalObservation,target_role:case_name==='owner-terminated-pending'?'co-located-owner':'active-native-writer',
          callback_owner_pid:connection.owner_process.pid};on_observation?.(signalObservation);
      }
    }
    const response=await pending;await closeSink();
    if(case_name==='owner-terminated-pending')await until(()=>manager.exitCode!==null || manager.signalCode!==null,'prepared-fault.manager-failure-unobserved',45000);
    else if(!CRASH.has(case_name) && !PRE_ADMISSION.has(case_name))await until(()=>messages(journalEvents(scratch)).some(message=>message?.method==='hook/completed'
      && message.params?.threadId===thread_id && message.params.run?.eventName?.toLowerCase()==='userpromptsubmit'
      && message.params.run.status==='blocked'),'prepared-fault.native-hook-block-unobserved',15000);
    try{await closePreparedCanaryManager(manager);}catch(error){if(case_name!=='owner-terminated-pending' || error.message!=='prepared-canary.manager-stop-unconfirmed')throw error;}
    const closure=await until(()=>{const value=preparedCanaryCleanupObservation(manager);return value.observed_owned_processes_closed===true?value:null;},
      'prepared-fault.observed-processes-not-closed',45000);
    const facts=await read_final();
    return {...qualifyPreparedHookFault({...facts,...response,case_name,thread_id,request_key,raw_request:input.raw_request,
      callback_attempts:attempts,signal_observation:signalObservation,closure}),
      journal_observation_sha256:facts.journal_observation_sha256,
      fault_artifact_retention:retained,retained_scratch:scratch,failed_private_state_retained:true};
  }finally{await closeSink();}
}

// Open Questions: uploaded/offline facts do not prove native execution. Each
// case still needs its exact selected native receipt; cold restart/load and
// whole-product qualification are not inferred from these fault drivers.
