import {constants,openSync,closeSync,lstatSync,fstatSync,statSync,readFileSync,readdirSync,realpathSync,existsSync} from 'node:fs';
import {hostname} from 'node:os';
import {dirname,isAbsolute,resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import {digestValue,freezeResult} from './canonical.mjs';
import {backendProcessBirthRef} from './backend-process-birth.mjs';
import {readCoverageFile,coverageFileIdentity,validateLockRecord,verifyQualifiedHistoryRecoveryRecord}
  from './windows-client-recovery-state.mjs';
import {materializePrivateHistoryCoverage,COMPLETE_HISTORY_COVERAGE_SCHEMA} from './private-history-coverage.mjs';
import {materializePrivateHistoryQualification} from './private-history-qualification.mjs';
import {recoveryHistoryReservationMatches} from './recovery-history-reservation.mjs';
import {validHistorySettlementKey,verifyPrivateWriterSuccess} from './private-history-writer-success.mjs';
import {recoveryHistoryConfirmationMatches} from './recovery-history-confirmation.mjs';
import {verifyHistoryReleaseRequest,validHistoryReleaseAck} from './recovery-history-release.mjs';
import {verifyRecoveredOwnerAdmission} from './recovered-owner-admission.mjs';

const observers=new WeakSet(),captures=new WeakSet();
const hash=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const parentIdentity=s=>digestValue({dev:String(s.dev),ino:String(s.ino),mode:String(s.mode),uid:String(s.uid)});
export const isPrivateHistoryCommitObserver=v=>observers.has(v);
export const isPrivateHistoryCommitCapture=v=>captures.has(v);

// Trusted construction only. No wire path, PID, evaluator, uploaded root or
// checksum is an observer. Linux /proc evidence is mandatory, never guessed.
export function createPrivateHistoryCommitObserver({path,consumer_id='codex:human-chat',private_owner,
  evaluate_source_route:evaluateSource,clock=()=>performance.now(),history_settlement_key=null}={}) {
  if(process.platform!=='linux' || typeof path!=='string' || !isAbsolute(path) || resolve(path)!==path
    || consumer_id!=='codex:human-chat' || private_owner?.host_name!==hostname()
    || !Number.isSafeInteger(private_owner.process_id) || private_owner.process_id<1 || !hash(private_owner.birth_ref)
    || Reflect.ownKeys(private_owner).sort().join(',')!=='birth_ref,host_name,process_id'
    || typeof evaluateSource!=='function' || typeof clock!=='function'
    || history_settlement_key!==null && !validHistorySettlementKey(history_settlement_key))throw Error('private-history.observer-config-invalid');
  const settlementKey=history_settlement_key===null?null:Buffer.from(history_settlement_key);
  const owner=freezeResult({...private_owner}),parent=dirname(path),lockPath=path+'.writer.lock';
  let active=null,ownerClosed=false;
  function capture({coverage,proof,reservation,resume_token_digest}={}) {
    if(active || ownerClosed)throw Error('private-history.observer-busy');
    let parentFD,lockFD,cap,closed=false,committed=null,lastClock=-Infinity;
    const start=clock(),deadline=start+30000;lastClock=start;
    const deadlineFence=(live=false,liveDeadline=null)=>{const n=clock();if(!Number.isFinite(n) || !Number.isFinite(deadline) || n<lastClock || !live && n>=deadline
      || liveDeadline!==null && (!Number.isFinite(liveDeadline) || n>=liveDeadline))
      throw Error('private-history.observer-deadline');lastClock=n;};
    const close=()=>{if(closed)return;closed=true;if(cap)captures.delete(cap);if(active===cap)active=null;
      if(lockFD!==undefined){closeSync(lockFD);lockFD=undefined;}if(parentFD!==undefined){closeSync(parentFD);parentFD=undefined;}};
    try {
      deadlineFence();
      if(coverage?.schema_version!==COMPLETE_HISTORY_COVERAGE_SCHEMA || !hash(resume_token_digest)
        || !recoveryHistoryReservationMatches(reservation,proof,{batch_id:proof?.batch_id,batch_digest:proof?.batch_digest,
          connection_epoch_digest:proof?.connection_epoch_digest,candidate_private_record_digest:reservation?.candidate_private_record_digest,
          qualification_id:reservation?.qualification_id}))throw Error('private-history.observer-binding-invalid');
      const owned=s=>s.uid===BigInt(process.getuid()) && (Number(s.mode)&0o077)===0 && s.nlink===1n;
      if(realpathSync(parent)!==parent)throw Error('private-history.observer-parent-unverified');
      parentFD=openSync(parent,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
      const directory=fstatSync(parentFD,{bigint:true}),directoryIdentity=parentIdentity(directory);
      if(!directory.isDirectory() || directory.uid!==BigInt(process.getuid()) || (Number(directory.mode)&0o077)!==0)
        throw Error('private-history.observer-parent-unverified');
      const original=readCoverageFile(path,262144),lock=readCoverageFile(lockPath,16384);
      if(!owned(original.stat) || !owned(lock.stat))throw Error('private-history.observer-file-unverified');
      const record=JSON.parse(original.bytes),marker=validateLockRecord(JSON.parse(lock.bytes));
      if(Reflect.ownKeys(marker).sort().join(',')!=='host_name,lock_digest,nonce,path,process_id,schema_version'
        || marker.path!==path || marker.process_id!==owner.process_id || marker.host_name!==owner.host_name
        || !verifyQualifiedHistoryRecoveryRecord(record) || original.bytes.toString('utf8')!==JSON.stringify(record)+'\n'
        || record.consumer_id!==consumer_id || record.resume_token_digest!==resume_token_digest
        || record.pending_turn!==null || record.pending_acknowledgement!==null || record.pending_steer!==null)
        throw Error('private-history.observer-owner-unverified');
      const actual=materializePrivateHistoryCoverage(record,coverage.current_connection_epoch_digest,coverage.owner_posture,coverage.owner_revision,{complete:true});
      if(digestValue(actual)!==digestValue(coverage))throw Error('private-history.observer-coverage-unverified');
      const qualification=materializePrivateHistoryQualification(record,coverage,proof,reservation.qualification_id);
      const {record_digest,...old}=record,next={...old,history_qualifications:[...record.history_qualifications,qualification]},
        candidate=freezeResult({...next,record_digest:digestValue(next)}),candidateBytes=Buffer.from(JSON.stringify(candidate)+'\n');
      if(candidateBytes.length>262144 || !verifyQualifiedHistoryRecoveryRecord(candidate)
        || candidate.record_digest!==reservation.candidate_private_record_digest)throw Error('private-history.observer-candidate-unverified');
      lockFD=openSync(lockPath,constants.O_RDONLY|constants.O_NOFOLLOW);
      if(coverageFileIdentity(fstatSync(lockFD,{bigint:true}))!==lock.identity)throw Error('private-history.observer-lock-unverified');
      function writerFDs() {
        if(backendProcessBirthRef(owner.process_id)!==owner.birth_ref)throw Error('private-history.observer-process-unverified');
        const names=readdirSync(`/proc/${owner.process_id}/fd`);if(names.length>4096)throw Error('private-history.observer-fd-limit');
        const result=[];
        for(const name of names) {
          if(!/^\d+$/.test(name))continue;
          try {
            const s=statSync(`/proc/${owner.process_id}/fd/${name}`,{bigint:true});
            if(s.dev!==lock.stat.dev || s.ino!==lock.stat.ino)continue;
            const info=readFileSync(`/proc/${owner.process_id}/fdinfo/${name}`,'utf8');
            if(Buffer.byteLength(info)>4096)throw Error('limit');
            const flags=/^flags:\s+([0-7]+)$/m.exec(info)?.[1];if(!flags)throw Error('flags');
            const mode=parseInt(flags,8)&3;
            if(mode===constants.O_WRONLY || mode===constants.O_RDWR) {
              if(!owned(s) || coverageFileIdentity(s)!==lock.identity)throw Error('identity');result.push({fd:name,flags});
            }
          }catch(error) {
            // Other transient FDs may disappear. An associated lock FD may not.
            if(error?.code!=='ENOENT')throw Error('private-history.observer-fd-unverified');
          }
        }
        if(result.length!==1)throw Error('private-history.observer-writer-unverified');return result[0];
      }
      const writer=writerFDs();
      function fence(phase,liveDeadline=null) {
        const live=phase==='live';deadlineFence(live,liveDeadline);if(closed)throw Error('private-history.observer-closed');
        if(realpathSync(parent)!==parent || parentIdentity(lstatSync(parent,{bigint:true}))!==directoryIdentity
          || parentIdentity(fstatSync(parentFD,{bigint:true}))!==directoryIdentity
          || existsSync(lockPath+'.recovery.lock'))throw Error('private-history.observer-parent-unverified');
        const named=readCoverageFile(lockPath,16384);
        if(!owned(named.stat) || named.identity!==lock.identity || !named.bytes.equals(lock.bytes)
          || coverageFileIdentity(fstatSync(lockFD,{bigint:true}))!==lock.identity
          || digestValue(writerFDs())!==digestValue(writer))throw Error('private-history.observer-lock-unverified');
        for(const entry of record.continuation_handoffs) {
          const h=entry.handoff,r=evaluateSource({schema_version:'are.cli-request/v1',session_id:h.source_receipt.session_id,
            request_id:h.source_receipt.request_id,request:h.source_request});
          if(r?.ok!==true || r.kind!=='direct' || digestValue(r.receipt)!==digestValue(h.source_receipt))
            throw Error('private-history.observer-source-unverified');
          deadlineFence(live,liveDeadline);
        }
        deadlineFence(live,liveDeadline);const root=readCoverageFile(path,262144);if(!owned(root.stat))throw Error('private-history.observer-file-unverified');
        if(live) {
          const current=JSON.parse(root.bytes);
          if(!verifyQualifiedHistoryRecoveryRecord(current) || root.bytes.toString('utf8')!==JSON.stringify(current)+'\n'
            || current.consumer_id!==consumer_id || current.resume_token_digest!==resume_token_digest
            || !current.history_qualifications.some(q=>digestValue(q)===digestValue(qualification)))
            throw Error('private-history.observer-live-root-unverified');
          for(const entry of current.continuation_handoffs){const h=entry.handoff,r=evaluateSource({schema_version:'are.cli-request/v1',
            session_id:h.source_receipt.session_id,request_id:h.source_receipt.request_id,request:h.source_request});
            if(r?.ok!==true || r.kind!=='direct' || digestValue(r.receipt)!==digestValue(h.source_receipt))throw Error('private-history.observer-source-unverified');
            deadlineFence(live,liveDeadline);}
        }
        else if(phase==='original' ? root.identity!==original.identity || !root.bytes.equals(original.bytes)
          : root.stat.dev!==original.stat.dev || root.stat.ino===original.stat.ino || !root.bytes.equals(candidateBytes)
            || committed!==null && root.identity!==committed)throw Error('private-history.observer-root-unverified');
        // Recheck the immutable owner AFTER source callbacks and the root
        // read, not just before them. Parent timestamp changes are expected.
        const afterLock=readCoverageFile(lockPath,16384);
        if(afterLock.identity!==lock.identity || !afterLock.bytes.equals(lock.bytes)
          || digestValue(writerFDs())!==digestValue(writer) || parentIdentity(lstatSync(parent,{bigint:true}))!==directoryIdentity
          || parentIdentity(fstatSync(parentFD,{bigint:true}))!==directoryIdentity)
          throw Error('private-history.observer-owner-unverified');
        deadlineFence(live,liveDeadline);return root;
      }
      const safe=fn=>{try{return fn();}catch(error){close();throw error;}};
      // Conservatively account retained parsed objects as well as byte buffers
      // and metadata in the gateway's EXISTING total protocol byte ceiling.
      cap=Object.freeze({retained_bytes:4*original.bytes.length+2*candidateBytes.length+2*lock.bytes.length
        +2*Buffer.byteLength(JSON.stringify(qualification))+4096,
        assert_original:()=>safe(()=>{fence('original');return true;}),
        verify_committed:()=>safe(()=>{
          const root=fence('committed');committed=root.identity;fence('committed');
          return freezeResult({private_owner_digest:digestValue({owner,lock_digest:marker.lock_digest,writer,directory:directoryIdentity}),
            private_commit_identity_digest:root.identity,qualification_digest:qualification.qualification_digest});
        }),assert_committed:()=>safe(()=>{if(!committed)throw Error('private-history.observer-not-confirmed');fence('committed');return true;}),
        verify_writer_success:(value,confirmation)=>safe(()=>{
          if(!committed || !settlementKey || !recoveryHistoryConfirmationMatches(confirmation,reservation)
            || confirmation.private_commit_identity_digest!==committed || confirmation.qualification_digest!==qualification.qualification_digest
            || !verifyPrivateWriterSuccess(value,settlementKey,confirmation,digestValue(owner)))
            throw Error('private-history.writer-success-unverified');
          fence('committed');return true;
        }),verify_release:(value,success,ack)=>safe(()=>{
          const expected=['qualification-in-flight',...(record.accepted_turns.length?['restored-accepted-history']:[]),
            ...(record.retired_turns.length?['restored-retired-history']:[]),...(record.history_qualifications.length?['restored-qualified-history']:[])].sort();
          if(!committed || !verifyHistoryReleaseRequest(value,settlementKey,success,ack,expected)
            || value.private_process_digest!==digestValue(owner) || value.private_commit_identity_digest!==committed)
            throw Error('private-history.release-unverified');
          fence('committed');return true;
        }),capture_live_admission:(value,message,requestKey,ack)=>safe(()=>{
          deadlineFence(true);const admissionDeadline=lastClock+30000;
          if(!validHistoryReleaseAck(ack) || ack.private_record_digest!==candidate.record_digest
            || ack.connection_epoch_digest!==proof.connection_epoch_digest)throw Error('private-history.release-unverified');
          const root=fence('live',admissionDeadline),current=JSON.parse(root.bytes);
          if(!verifyRecoveredOwnerAdmission(value,settlementKey,message,requestKey,ack,digestValue(owner),current.record_digest))
            throw Error('private-history.live-admission-unverified');
          const after=fence('live',admissionDeadline);if(after.identity!==root.identity)throw Error('private-history.live-admission-stale');
          // The constructor-owned capture pins this request's root across all
          // asynchronous work. Rechecking only the MAC at arrival is not a
          // dispatch fence. A new request gets its own cumulative deadline.
          const messageDigest=digestValue(message);
          let admissionClosed=false;
          return Object.freeze({retained_bytes:2*root.bytes.length+Buffer.byteLength(JSON.stringify(message))+4096,
            assert_current:()=>safe(()=>{
              if(admissionClosed || digestValue(message)!==messageDigest)throw Error('private-history.live-admission-stale');
              const observed=fence('live',admissionDeadline);
              if(lastClock>=admissionDeadline || observed.identity!==root.identity || !observed.bytes.equals(root.bytes))
                throw Error('private-history.live-admission-stale');
              return true;
            }),close:()=>{admissionClosed=true;}});
        }),close});
      active=cap;captures.add(cap);cap.assert_original();return cap;
    }catch(error){close();throw error;}
  }
  const api=Object.freeze({capture,close:()=>{ownerClosed=true;active?.close();settlementKey?.fill(0);observers.delete(api);}});observers.add(api);return api;
}
// Physical observation is HELD evidence, not proof of completed writer fsync,
// successful CAS publication, delivery ACK or authorization to resume.
// Open Questions: real private commit capability + FINISH/ACK and held reconnect.
