import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtempSync,rmSync,readdirSync,readFileSync,writeFileSync,symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {createDurableEvolutionKernel} from "../src/durable-kernel-v1.mjs";
import {createManagedBeamEventRunner} from "../research/g03-beam-r1/managed-event-runner-v1.mjs";
import {managedBeamFixtureInputs,managedBeamFixtureLimits as limits,managedBeamFixtureResponse} from "./managed-beam-event-fixture.mjs";
const sha=b=>createHash("sha256").update(b).digest("hex");
function fixture(options={}) {
  const root=mkdtempSync(join(tmpdir(),"are-managed-beam-"));
  const kernel=createDurableEvolutionKernel({root:join(root,"kernel"),require_enabled:false});
  const args={root:join(root,"storage"),kernel,limits,verify_inactive:()=>true,...options};
  let runner=createManagedBeamEventRunner(args),calls=0;
  return {root,kernel,args,get runner(){return runner;},get calls(){return calls;},
    input:{...managedBeamFixtureInputs(),run_id:"fixture-r1",signal:new AbortController().signal,
      post:async()=>{calls++;return managedBeamFixtureResponse();}},
    reopen(){runner.close();runner=createManagedBeamEventRunner(args);},
    clean(){runner.close();rmSync(root,{recursive:true,force:true});}};
}
const load=(f,ref)=>JSON.parse(Buffer.from(f.kernel.readArtifact({artifact_ref:ref}).value.bytes_base64,"base64"));

test("real managed BEAM event loop settles eight attempts and removes only owned scratch",async()=>{
  const f=fixture();try {
    const result=await f.runner.run(f.input);
    assert.equal(f.calls,8);assert.equal(result.summary.status,"completed-eight-development-answers");
    assert.equal(result.summary.automatic_retries,0);assert.equal(result.summary.known_prompt_tokens,800);
    assert.equal(result.storage.scratch_reserved_bytes,0);assert.equal(result.storage_settlement.state,"released");
    assert.deepEqual(readdirSync(join(f.root,"storage","scratch")),[]);
    for(const row of result.summary.rows) assert.equal(load(f,row.attempt_ref).answer,"Event one precedes event two.");
    f.reopen();const replay=await f.runner.run({...f.input,post:()=>assert.fail("replay dispatched")});
    assert.equal(replay.summary_ref,result.summary_ref);assert.equal(replay.storage.durable_bytes,result.storage.durable_bytes);
  } finally {f.clean();}
});

test("repeated runs share two source objects and leave no temporary request copies",async()=>{
  const f=fixture();try {
    const first=await f.runner.run(f.input);
    const second=await f.runner.run({...f.input,run_id:"fixture-r2"});
    assert.equal(first.summary.wire_ref,second.summary.wire_ref);assert.equal(first.summary.preflight_ref,second.summary.preflight_ref);
    assert.equal(second.storage.leases.length,2);assert.equal(second.storage.scratch_reserved_bytes,0);
    const objects=join(f.root,"kernel","objects","sha256");
    const names=readdirSync(objects).flatMap(b=>readdirSync(join(objects,b)).map(n=>b+n));
    assert.equal(names.filter(n=>n===f.input.wire_sha256).length,1);
    assert.equal(names.filter(n=>n===f.input.preflight_sha256).length,1);
  } finally {f.clean();}
});

test("invalid and transport-failed samples remain durable and stop without retry",async()=>{
  for(const failure of ["invalid","transport"]) {
    const f=fixture();let calls=0;try {
      const result=await f.runner.run({...f.input,post:async()=>{calls++;if(failure==="transport")throw Object.assign(Error("private-error-details"),{code:"ETIME"});
        const response=managedBeamFixtureResponse();response.payload.choices[0].message.content="";return response;}});
      assert.equal(calls,1);assert.equal(result.summary.status,"terminal-incomplete");assert.equal(result.summary.recorded_attempts,1);
      const evidence=load(f,result.summary.rows[0].attempt_ref);assert.equal(evidence.valid,false);
      assert.equal(evidence.transport_error_code,failure==="transport"?"ETIME":null);
      assert.equal(result.storage_settlement.state,"released");
      f.reopen();await f.runner.run({...f.input,post:()=>assert.fail("failed sample rerun")});
    } finally {f.clean();}
  }
});

test("raw reasoning, tool calls, headers and extra provider fields never enter retained payloads",async()=>{
  const f=fixture();const marker="excluded-private-provider-material";try {
    const result=await f.runner.run({...f.input,post:async()=>{const r=managedBeamFixtureResponse();
      r.payload.choices[0].message.reasoning_content=marker;r.payload.choices[0].message.tool_calls=[marker];
      r.headers={authorization:marker};r.payload.debug=marker;return r;}});
    for(const row of result.summary.rows) assert.ok(!JSON.stringify(load(f,row.attempt_ref)).includes(marker));
    assert.equal(load(f,result.summary.rows[0].attempt_ref).reasoning_tokens,3);
  } finally {f.clean();}
});

test("interruption around dispatch never repeats a possibly paid provider call",async()=>{
  for(const stage of ["after-dispatch-intent","after-provider-response","after-attempt-persistence"]) {
    let crash=true;const f=fixture({fault_injector:s=>{if(s===stage&&crash){crash=false;throw Error("fixture-crash");}}});try {
      await assert.rejects(f.runner.run(f.input),/fixture-crash/);
      const before=f.calls;f.reopen();
      const result=await f.runner.run({...f.input,post:()=>assert.fail("recovery dispatched")});
      assert.equal(f.calls,before);assert.equal(result.summary.status,"terminal-incomplete");
      assert.equal(result.summary.attempted,1);assert.equal(result.storage_settlement.state,"released");
      assert.equal(result.summary.recorded_attempts,stage==="after-attempt-persistence"?1:0);
    } finally {f.clean();}
  }
});

test("pending attempt payload and interrupted settlement recover without provider calls",async()=>{
  for(const stage of ["after-payload","after-settlement-intent","after-workspace-removal"]) {
    let crash=false,used=false;
    const f=fixture({storage_fault_injector:s=>{if(crash&&!used&&s===stage){used=true;throw Error("storage-crash");}}});
    try {
      const post=async()=>{if(stage==="after-payload")crash=true;return managedBeamFixtureResponse();};
      if(stage!=="after-payload") {
        f.args.storage_fault_injector=s=>{if(!used&&s===stage){used=true;throw Error("storage-crash");}};
        f.reopen();
      }
      await assert.rejects(f.runner.run({...f.input,post}),/storage-crash/);f.reopen();
      const result=await f.runner.run({...f.input,post:()=>assert.fail("recovery dispatched")});
      assert.equal(result.storage_settlement.state,"released");assert.equal(result.storage.pending_commands.length,0);
      assert.equal(result.summary.status,stage==="after-payload"?"terminal-incomplete":"completed-eight-development-answers");
    } finally {f.clean();}
  }
});

test("unproved inactivity, malformed pins and insufficient capacity block before dispatch",async()=>{
  const cases=[
    {limits:{...limits,durable_bytes:100}}, {limits:{...limits,scratch_bytes:10}},
    {limits:{...limits,maximum_artifact_bytes:1024}}, {limits:{...limits,maximum_records:5}},
  ];
  for(const options of cases) {const f=fixture(options);try {await assert.rejects(f.runner.run(f.input));assert.equal(f.calls,0);} finally {f.clean();}}
  const f=fixture({verify_inactive:()=>false,fault_injector:s=>{if(s==="after-dispatch-intent")throw Error("crash");}});
  try {await assert.rejects(f.runner.run(f.input));f.reopen();await assert.rejects(f.runner.run(f.input),/inactivity-unverified/);assert.equal(f.calls,0);} finally {f.clean();}
  const g=fixture();try {await assert.rejects(g.runner.run({...g.input,wire_sha256:"0".repeat(64)}),/input-drift/);assert.equal(g.calls,0);} finally {g.clean();}
});

test("changed inputs cannot reuse a run identity or erase its earlier evidence",async()=>{
  const f=fixture();try {
    const first=await f.runner.run(f.input),wire=JSON.parse(f.input.wire_bytes);wire.wires[0].request.messages[0].content="changed";
    const wire_bytes=Buffer.from(JSON.stringify(wire)),wire_sha256=sha(wire_bytes),preflight=JSON.parse(f.input.preflight_bytes);
    preflight.wire_sha256=wire_sha256;const preflight_bytes=Buffer.from(JSON.stringify(preflight));
    await assert.rejects(f.runner.run({...f.input,wire_bytes,wire_sha256,preflight_bytes,preflight_sha256:sha(preflight_bytes)}),/run-input-or-source-conflict/);
    assert.equal(f.calls,8);assert.equal(load(f,first.summary_ref).status,"completed-eight-development-answers");
  } finally {f.clean();}
});

test("undeclared request fields and broken completed evidence stop before dispatch",async()=>{
  const f=fixture();try {
    const wire=JSON.parse(f.input.wire_bytes);wire.wires[0].request.extra="not part of the sealed generation contract";
    const wire_bytes=Buffer.from(JSON.stringify(wire)),wire_sha256=sha(wire_bytes),p=JSON.parse(f.input.preflight_bytes);
    p.wire_sha256=wire_sha256;const preflight_bytes=Buffer.from(JSON.stringify(p));
    await assert.rejects(f.runner.run({...f.input,wire_bytes,wire_sha256,preflight_bytes,preflight_sha256:sha(preflight_bytes)}),/request-fields/);
    assert.equal(f.calls,0);
    const result=await f.runner.run(f.input),ref=result.summary.rows[0].attempt_ref.slice(7);
    writeFileSync(join(f.root,"kernel","objects","sha256",ref.slice(0,2),ref.slice(2)),"corrupt");
    f.reopen();await assert.rejects(f.runner.run({...f.input,post:()=>assert.fail()}),/artifact-unavailable/);
  } finally {f.clean();}
});

test("pinned pending inputs reconstruct while missing attempt bytes stay held",async()=>{
  let fail=true;const f=fixture({storage_fault_injector:s=>{if(s==="after-persistence-intent"&&fail){fail=false;throw Error("intent-crash");}}});
  try {
    await assert.rejects(f.runner.run(f.input),/intent-crash/);assert.equal(f.calls,0);
    f.reopen(); // Reconstructable pinned source input can finish its pending write.
    const result=await f.runner.run(f.input);assert.equal(result.summary.status,"completed-eight-development-answers");
    assert.equal(result.storage.pending_commands.length,0);
  } finally {f.clean();}
  let armed=false,used=false;const g=fixture({storage_fault_injector:s=>{if(armed&&!used&&s==="after-persistence-intent"){used=true;throw Error("missing-attempt");}}});
  try {
    await assert.rejects(g.runner.run({...g.input,post:async()=>{armed=true;return managedBeamFixtureResponse();}}),/missing-attempt/);
    g.reopen();await assert.rejects(g.runner.run({...g.input,post:()=>assert.fail("provider recovery")}),/pending-evidence-payload-unavailable/);
    assert.equal(g.runner.diagnose().pending_commands.length,1);
    assert.ok(g.runner.diagnose().scratch_reserved_bytes>0);
  } finally {g.clean();}
});

test("concurrent calls and closing an active producer fail closed",async()=>{
  const f=fixture();let release,started;
  const ready=new Promise(r=>started=r);try {
    let n=0;const pending=f.runner.run({...f.input,post:async()=>{if(++n===1){started();await new Promise(r=>release=r);}return managedBeamFixtureResponse();}});
    await ready;await assert.rejects(f.runner.run(f.input),/run-active/);
    await assert.rejects(f.runner.run({...f.input,run_id:"another"}),/run-active-or-unverified|lock-invalid/);
    assert.throws(()=>f.runner.close(),/close-while-active/);release();await pending;
  } finally {f.clean();}
});

test("symlink scratch remains held and recovery ignores outside data",async()=>{
  let stop=true;const f=fixture({fault_injector:s=>{if(s==="after-attempt-persistence"&&stop){stop=false;throw Error("crash");}}});
  try {
    await assert.rejects(f.runner.run(f.input));const scratch=join(f.root,"storage","scratch"),lease=join(scratch,readdirSync(scratch)[0]);
    const outside=join(f.root,"outside.txt");writeFileSync(outside,"preserve");symlinkSync(outside,join(lease,"escape"));
    f.reopen();await assert.rejects(f.runner.run({...f.input,post:()=>assert.fail()}),/symlink/);
    assert.equal(readFileSync(outside,"utf8"),"preserve");
  } finally {f.clean();}
});

test("fresh process restart loads results and settles without provider dispatch",async()=>{
  const f=fixture({fault_injector:s=>{if(s==="after-provider-response")throw Error("crash");}});try {
    await assert.rejects(f.runner.run(f.input));f.runner.close();
    const source=`import {createDurableEvolutionKernel} from ${JSON.stringify(new URL("../src/durable-kernel-v1.mjs",import.meta.url).href)};
      import {createManagedBeamEventRunner} from ${JSON.stringify(new URL("../research/g03-beam-r1/managed-event-runner-v1.mjs",import.meta.url).href)};
      import {managedBeamFixtureInputs} from ${JSON.stringify(new URL("./managed-beam-event-fixture.mjs",import.meta.url).href)};
      const kernel=createDurableEvolutionKernel({root:${JSON.stringify(join(f.root,"kernel"))},require_enabled:false});
      const runner=createManagedBeamEventRunner({root:${JSON.stringify(join(f.root,"storage"))},kernel,limits:${JSON.stringify(limits)},verify_inactive:()=>true});
      const result=await runner.run({...managedBeamFixtureInputs(),run_id:"fixture-r1",signal:new AbortController().signal,post:()=>{throw Error("no provider");}});
      process.stdout.write(JSON.stringify({status:result.summary.status,attempted:result.summary.attempted,scratch:result.storage.scratch_reserved_bytes}));runner.close();`;
    const p=spawnSync(process.execPath,["--input-type=module","-e",source],{encoding:"utf8",timeout:30000});
    assert.equal(p.status,0,p.stderr);assert.deepEqual(JSON.parse(p.stdout),{status:"terminal-incomplete",attempted:1,scratch:0});
  } finally {f.clean();}
});
