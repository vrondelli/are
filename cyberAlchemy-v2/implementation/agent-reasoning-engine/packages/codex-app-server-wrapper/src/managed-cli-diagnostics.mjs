// Diagnostic argv only; no bootstrap, owner/proof or execution authority.
import {isAbsolute,resolve} from 'node:path';
import {lstatSync,realpathSync} from 'node:fs';
export function managedCliDiagnosticArgs(args,execArgv=process.execArgv){
  if(!Array.isArray(execArgv) || !execArgv.includes('--cpu-prof'))return [];
  const i=Array.isArray(args)?args.indexOf('--state-dir'):-1,dir=i>=0?args[i+1]:null;
  if(process.platform!=='linux' || typeof dir!=='string' || !isAbsolute(dir) || resolve(dir)!==dir
    || args.filter(x=>x==='--state-dir').length!==1
    || execArgv.filter(x=>x.startsWith('--cpu-prof-dir=')).length!==1
    || !execArgv.includes('--cpu-prof-dir='+dir))throw Error('managed-cli.profile-binding-invalid');
  const s=lstatSync(dir);
  if(!s.isDirectory() || s.isSymbolicLink() || s.uid!==process.getuid() || (s.mode&0o077)!==0
    || realpathSync(dir)!==dir)throw Error('managed-cli.profile-directory-unverified');
  // Fixed flags only; never inherit inspect/require/loaders or a profile name.
  return ['--cpu-prof','--cpu-prof-dir='+dir];
}
