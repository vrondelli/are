import {writeSync} from 'node:fs';

// Fixture-only last observation before the DEFAULT signal termination. Never
// suppress/retry a signal,claim teardown,or turn interrupted work into success.
export function installPreparedInterruptionDiagnostic(read) {
  if(typeof read!=='function')throw Error('prepared-interruption.reader-required');
  const signals=['SIGTERM','SIGINT'],handlers=new Map();
  for(const signal of signals){
    const handler=()=>{
      for(const [name,fn]of handlers)process.removeListener(name,fn);
      let observed=null;try{observed=read();}catch{/* No private error text. */}
      const record={schema_version:'are.prepared-native-interruption/v1',signal,process_id:process.pid,
        parent_process_id:process.ppid,signal_origin_verified:false,completion_verified:false,
        cleanup_verified:false,observed,authority_effect:'none'};
      try{let text=JSON.stringify(record);if(Buffer.byteLength(text)>8192)text=JSON.stringify({...record,observed:null});
        writeSync(2,text+'\n');}catch{/* Diagnostics do not change default termination. */}
      process.kill(process.pid,signal);
    };
    handlers.set(signal,handler);process.once(signal,handler);
  }
  return ()=>{for(const [signal,handler]of handlers)process.removeListener(signal,handler);};
}

// Open Questions: a received signal does not establish its external sender,
// full process closure,or the cause of an earlier unobserved interruption.
