#!/usr/bin/env node
// No deployment or provider call unless explicitly invoked with run.
import {join} from "node:path";
import {createDurableEvolutionKernel} from "../src/durable-kernel-v1.mjs";
import {readManagedBeamReview} from "../research/g03-beam-r1/managed-event-reader-v1.mjs";
import {MANAGED_BEAM_HOST_ROOT,readManagedBeamHostConfig,checkManagedBeamHost,executeManagedBeamHost} from "../research/g03-beam-r1/managed-event-host-v1.mjs";
const controller=new AbortController();
const abort=()=>controller.abort();process.once("SIGTERM",abort);process.once("SIGINT",abort);
try {
  const [mode,path,digest]=process.argv.slice(2);let result;
  if(mode==="review" && process.argv.length===4 && /^sha256:[a-f0-9]{64}$/.test(path??"")) {
    const kernel=createDurableEvolutionKernel({root:join(MANAGED_BEAM_HOST_ROOT,"kernel"),require_enabled:false});
    result=readManagedBeamReview({kernel,summary_ref:path});
  } else {
    if(!["check","run","recover"].includes(mode)||process.argv.length!==5)throw Error("managed-beam-host.arguments");
    const input=readManagedBeamHostConfig(path,digest);
    result=mode==="check"?checkManagedBeamHost(input):await executeManagedBeamHost({input,mode,signal:controller.signal});
  }
  console.log(JSON.stringify(result));
  if(result.status==="terminal-incomplete")process.exitCode=2;
} catch {console.error(JSON.stringify({status:"failed",reason:"managed-beam-host.failed-check-or-execution",provider_retry_permitted:false}));process.exitCode=2;}
finally {process.removeListener("SIGTERM",abort);process.removeListener("SIGINT",abort);}
