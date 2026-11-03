#!/usr/bin/env node
// Offline integration canary; no default/live provider or credential access.
import {mkdtempSync,lstatSync,readdirSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {createDurableEvolutionKernel} from "../src/durable-kernel-v1.mjs";
import {createManagedBeamEventRunner} from "../research/g03-beam-r1/managed-event-runner-v1.mjs";
import {managedBeamFixtureInputs,managedBeamFixtureLimits,managedBeamFixtureResponse} from "../test/managed-beam-event-fixture.mjs";

export async function runManagedBeamStorageCanary({runs=10}={}) {
  if(!Number.isSafeInteger(runs)||runs<1||runs>100)throw Error("managed-beam.canary-runs");
  const root=mkdtempSync(join(tmpdir(),"are-managed-beam-canary-"));let runner;
  try {
    const kernel=createDurableEvolutionKernel({root:join(root,"kernel"),require_enabled:false});
    runner=createManagedBeamEventRunner({root:join(root,"storage"),kernel,limits:managedBeamFixtureLimits,verify_inactive:()=>true});
    const input=managedBeamFixtureInputs(),sources=new Set();let fixtureDispatches=0,latest;
    for(let i=0;i<runs;i++) {
      latest=await runner.run({...input,run_id:`offline-${i+1}`,signal:new AbortController().signal,
        post:async()=>{fixtureDispatches++;return managedBeamFixtureResponse();}});
      sources.add(latest.summary.wire_ref);sources.add(latest.summary.preflight_ref);
    }
    function measure(p) {
      const s=lstatSync(p);let file_bytes=s.isFile()?s.size:0,allocated_bytes=s.blocks*512;
      if(s.isDirectory())for(const n of readdirSync(p)){const m=measure(join(p,n));file_bytes+=m.file_bytes;allocated_bytes+=m.allocated_bytes;}
      return {file_bytes,allocated_bytes};
    }
    return {schema_version:"are.managed-beam-storage-canary/v1",scope:"Offline synthetic responses through the managed BEAM event runner",
      runs,fixture_dispatches:fixtureDispatches,provider_requests:0,retained_source_object_count:sources.size,
      scratch_reserved_bytes:latest.storage.scratch_reserved_bytes,scratch_high_water_bytes:latest.storage.scratch_high_water_bytes,
      scratch_directories_remaining:readdirSync(join(root,"storage","scratch")).length,
      released_workspaces:latest.storage.leases.filter(l=>l.state==="released").length,
      pending_commands:latest.storage.pending_commands.length,durable_accounted_bytes:latest.storage.durable_bytes,
      managed_object_count:latest.storage.managed_object_count,footprint:measure(root),authority_effect:"none",
      open_questions_ref:"plans/research-storage-lifecycle-v1/RUNNER-INTEGRATION.md#open-questions"};
  } finally {runner?.close();rmSync(root,{recursive:true,force:true});}
}
if(process.argv[1]===import.meta.filename) {
  try {console.log(JSON.stringify(await runManagedBeamStorageCanary({runs:process.argv[2]===undefined?10:Number(process.argv[2])})));}
  catch(e){console.error(JSON.stringify({status:"failed",reason:String(e.message)}));process.exitCode=2;}
}
