import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtempSync,writeFileSync,rmSync,symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createDurableEvolutionKernel} from "../src/durable-kernel-v1.mjs";
import {createManagedBeamEventRunner} from "../research/g03-beam-r1/managed-event-runner-v1.mjs";
import {readManagedBeamReview} from "../research/g03-beam-r1/managed-event-reader-v1.mjs";
import {readPinnedManagedFile,readManagedBeamHostConfig,managedBeamSupervisorInactive} from "../research/g03-beam-r1/managed-event-host-v1.mjs";
import {managedBeamFixtureInputs,managedBeamFixtureLimits as limits,managedBeamFixtureResponse} from "./managed-beam-event-fixture.mjs";
const sha=b=>createHash("sha256").update(b).digest("hex");
function fixture(options={}) {
  const root=mkdtempSync(join(tmpdir(),"are-managed-host-test-"));
  const kernel=createDurableEvolutionKernel({root:join(root,"kernel"),require_enabled:false});
  const runner=createManagedBeamEventRunner({root:join(root,"storage"),kernel,limits,verify_inactive:()=>true,...options});
  return {root,kernel,runner,input:{...managedBeamFixtureInputs(),run_id:"host-fixture",signal:new AbortController().signal,
    post:async()=>managedBeamFixtureResponse()},clean(){runner.close();rmSync(root,{recursive:true,force:true});}};
}
test("verified review consumes all eight final answers without source/environment copies",async()=>{
  const f=fixture();try {const r=await f.runner.run(f.input),p=readManagedBeamReview({kernel:f.kernel,summary_ref:r.summary_ref});
    assert.equal(p.cases.length,8);assert.equal(p.attempted,8);assert.equal(p.reasoning_content_exported,false);
    assert.equal(p.status,"development-final-answer-review-not-scored");assert.equal(p.cases[0].answer,"Event one precedes event two.");
    assert.equal(r.storage.scratch_reserved_bytes,0);
  }finally{f.clean();}
});
test("invalid answer remains readable counterevidence, not silently excluded",async()=>{
  const f=fixture();try {const r=await f.runner.run({...f.input,post:async()=>{const r=managedBeamFixtureResponse();r.payload.choices[0].message.content="";return r;}});
    const p=readManagedBeamReview({kernel:f.kernel,summary_ref:r.summary_ref});assert.equal(p.recorded_cases,1);
    assert.equal(p.cases[0].valid,false);assert.equal(p.cases[0].answer,"");assert.equal(p.expected_cases,8);
  }finally{f.clean();}
});
test("reader rejects mutated row bindings even when underlying artifacts are available",async()=>{
  const f=fixture();try {const r=await f.runner.run(f.input);
    const fake={...r.summary,rows:r.summary.rows.map((v,i)=>({...v,answer_sha256:i===0?"0".repeat(64):v.answer_sha256}))};
    const bytes=Buffer.from(JSON.stringify(fake)),ref=`sha256:${sha(bytes)}`;
    const kernel={readArtifact:q=>q.artifact_ref===ref?{ok:true,value:{bytes_base64:bytes.toString("base64")}}:f.kernel.readArtifact(q)};
    assert.throws(()=>readManagedBeamReview({kernel,summary_ref:ref}),/answer-binding/);
    assert.throws(()=>readManagedBeamReview({kernel:f.kernel,summary_ref:`sha256:${"0".repeat(64)}`}),/artifact-unavailable/);
  }finally{f.clean();}
});
test("recovery of nonexistent run fails before any dispatch intent",async()=>{
  const f=fixture();try {await assert.rejects(f.runner.run({...f.input,recovery_only:true,post:()=>assert.fail("dispatch")}),/recovery-run-unavailable/);
    assert.equal(f.runner.diagnose().command_count,0);
  }finally{f.clean();}
});
test("recovery of uncertain dispatch preserves denominator and review without retry",async()=>{
  const f=fixture({fault_injector:s=>{if(s==="after-dispatch-intent")throw Error("crash");}});try {
    await assert.rejects(f.runner.run(f.input),/crash/);
    const r=await f.runner.run({...f.input,recovery_only:true,post:()=>assert.fail("replay")});
    const p=readManagedBeamReview({kernel:f.kernel,summary_ref:r.summary_ref});
    assert.equal(p.recorded_cases,0);assert.equal(p.attempted,1);assert.equal(p.dispatch_without_attempt,true);
  }finally{f.clean();}
});
test("host source changes reject recovery rather than launder historical freeze",async()=>{
  const f=fixture();try {const binding={host_sha256:"1".repeat(64),provider_sha256:"2".repeat(64),reader_sha256:"3".repeat(64)};
    await f.runner.run({...f.input,execution_binding:binding});
    await assert.rejects(f.runner.run({...f.input,recovery_only:true,execution_binding:{...binding,host_sha256:"4".repeat(64)}}),/source-conflict/);
  }finally{f.clean();}
});
test("pinned host config is closed, bounded and refuses symlinks/drift/outside paths",()=>{
  const f=fixture();try {const i=f.input,wire=join(f.root,"wire.json"),preflight=join(f.root,"preflight.json"),config=join(f.root,"config.json");
    writeFileSync(wire,i.wire_bytes);writeFileSync(preflight,i.preflight_bytes);
    const c={schema_version:"are.g03-beam-managed-host-config/v1",run_id:i.run_id,wire_path:wire,wire_sha256:i.wire_sha256,
      preflight_path:preflight,preflight_sha256:i.preflight_sha256};
    const bytes=Buffer.from(JSON.stringify(c));writeFileSync(config,bytes);
    const opts={prefix:f.root};assert.equal(readManagedBeamHostConfig(config,sha(bytes),opts).run_id,i.run_id);
    assert.throws(()=>readPinnedManagedFile(wire,"0".repeat(64),opts),/input-drift/);
    assert.throws(()=>readPinnedManagedFile(wire,i.wire_sha256,{prefix:"/elsewhere"}),/input-locator/);
    assert.throws(()=>readPinnedManagedFile(wire,i.wire_sha256,{...opts,maximum_bytes:1}),/input-cap/);
    symlinkSync(wire,join(f.root,"alias.json"));assert.throws(()=>readPinnedManagedFile(join(f.root,"alias.json"),i.wire_sha256,opts),/input-symlink/);
    const bad=Buffer.from(JSON.stringify({...c,root:"/tmp/other"}));writeFileSync(config,bad);
    assert.throws(()=>readManagedBeamHostConfig(config,sha(bad),opts),/config-contract/);
  }finally{f.clean();}
});
test("supervisor inactivity requires a stopped unit and zero main pid, not expiry",()=>{
  const run=stdout=>()=>({status:0,stdout});
  assert.equal(managedBeamSupervisorInactive({run:run("ActiveState=inactive\nMainPID=0\n")}),true);
  assert.equal(managedBeamSupervisorInactive({run:run("ActiveState=failed\nMainPID=0\n")}),true);
  for(const s of ["ActiveState=active\nMainPID=0","ActiveState=inactive\nMainPID=45",""])
    assert.equal(managedBeamSupervisorInactive({run:run(s)}),false);
  assert.equal(managedBeamSupervisorInactive({run:()=>({status:1,stdout:"ActiveState=inactive\nMainPID=0"})}),false);
});
