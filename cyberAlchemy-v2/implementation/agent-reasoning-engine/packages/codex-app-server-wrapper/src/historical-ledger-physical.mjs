import {constants,openSync,readSync,closeSync,lstatSync,fstatSync,realpathSync} from 'node:fs';
import {dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {backendProcessBirthRef} from './backend-process-birth.mjs';
import {canonicalJson,digestValue,freezeResult} from './canonical.mjs';

const identity=s=>Object.fromEntries(['dev','ino','size','mode','uid','nlink','mtimeNs','ctimeNs'].map(k=>[k,String(s[k])]));
function assertNoRecoveryMarker(path) {
  try {lstatSync(path + '.writer.lock.recovery.lock');}
  catch (error) {if (error.code === 'ENOENT') return; throw error;}
  throw Error('history.ledger-recovery-marker-present');
}
// Read-only fixed descriptor/hash check against the actual canonical ledger
// owner's observation. This helper alone never creates a wrapper capability.
export function observeHistoricalLedgerPhysical(owner) {
  if (process.platform !== 'linux' || typeof process.getuid !== 'function')
    throw Error('history.ledger-platform-unqualified');
  assertNoRecoveryMarker(owner.path);
  const parent=lstatSync(dirname(owner.path),{bigint:true});
  if(!parent.isDirectory() || parent.isSymbolicLink() || (Number(parent.mode)&0o077)!==0
    || Number(parent.uid)!==process.getuid() || realpathSync(dirname(owner.path))!==dirname(owner.path))
    throw Error('history.ledger-parent-unverified');
  const read=(path,expected,max,expectedBytes=null)=>{
    let fd;try {
      const valid=s=>s.isFile() && s.nlink===1n && Number(s.uid)===process.getuid() && (Number(s.mode)&0o077)===0
        && s.size>=0n && s.size<=BigInt(max) && digestValue(identity(s))===digestValue(expected);
      if(!valid(lstatSync(path,{bigint:true})))throw Error('history.ledger-file-unverified');
      fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      const opened=fstatSync(fd,{bigint:true});if(!valid(opened))throw Error('history.ledger-file-unverified');
      const hash=createHash('sha256'),buffer=Buffer.alloc(4096);let total=0;
      while(total<Number(opened.size)){
        const n=readSync(fd,buffer,0,Math.min(buffer.length,Number(opened.size)-total),null);if(n<1)throw Error('history.ledger-read-unverified');
        if(expectedBytes && !buffer.subarray(0,n).equals(expectedBytes.subarray(total,total+n)))throw Error('history.ledger-lock-unverified');
        hash.update(buffer.subarray(0,n));total+=n;
      }
      if(expectedBytes && expectedBytes.length!==total || readSync(fd,buffer,0,1,null)!==0
        || !valid(fstatSync(fd,{bigint:true})) || !valid(lstatSync(path,{bigint:true})))throw Error('history.ledger-file-unverified');
      return hash.digest('hex');
    }finally{if(fd!==undefined)closeSync(fd);}
  };
  const file=read(owner.path,owner.file_identity,64*1024*1024);
  const lock=read(owner.path+'.writer.lock',owner.lock_identity,16384,Buffer.from(canonicalJson(owner.lock_record)+'\n'));
  assertNoRecoveryMarker(owner.path);
  const after = lstatSync(dirname(owner.path), {bigint: true});
  for (const key of ['dev', 'ino', 'uid', 'mode']) {
    if (after[key] !== parent[key]) throw Error('history.ledger-parent-unverified');
  }
  const birth=backendProcessBirthRef(process.pid);if(!/^[a-f0-9]{64}$/.test(birth??''))throw Error('history.ledger-process-unverified');
  return freezeResult({file_digest:file,lock_digest:lock,file_bytes:Number(owner.file_identity.size),file_identity_digest:digestValue(owner.file_identity),
    lock_identity_digest:digestValue(owner.lock_identity),parent_identity_digest:digestValue({dev:String(parent.dev),ino:String(parent.ino),
      uid:String(parent.uid),mode:String(parent.mode)}),process_birth_ref:birth});
}
// Open Questions: installed/native recovery acceptance and durable settlement.
