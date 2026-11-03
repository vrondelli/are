#!/usr/bin/env node
import {readBoundedStdin} from '../src/bounded-stdin.mjs';
import {ownedContinuationOperations,ownedContinuationFailure,callOwnedCodexContinuation} from '../src/owned-codex-continuation-client.mjs';
const [operation,...extra]=process.argv.slice(2);let result;
try {
  if(!ownedContinuationOperations.includes(operation) || extra.length)throw Error('usage');
  const bytes=await readBoundedStdin(process.stdin);
  const input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  result=await callOwnedCodexContinuation(operation,input);
}catch(error){result=ownedContinuationFailure(operation,error?.code?.startsWith('stdin.')?'stdin-unavailable':'input-invalid');}
process.stdout.write(JSON.stringify(result)+'\n');process.exitCode=result.ok?0:2;
