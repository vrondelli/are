import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {existsSync,mkdtempSync,readFileSync,readdirSync,rmSync,symlinkSync,unlinkSync,writeFileSync,lstatSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {spawnSync} from "node:child_process";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {createDurableEvolutionKernel} from "../src/durable-kernel-v1.mjs";
import {createResearchStorageLifecycle} from "../src/research-storage-lifecycle-v1.mjs";
import {RESEARCH_STORAGE_DESCRIPTOR_SCHEMA} from "../src/research-storage-policy-v1.mjs";
import {digest} from "../../request-intent-runtime/src/canonical.mjs";

const hash=b=>createHash("sha256").update(b).digest("hex");
const descriptor=(bytes,overrides={})=>({schema_version:RESEARCH_STORAGE_DESCRIPTOR_SCHEMA,producer_ref:"producer:offline",
  consumer_ref:"task:1",requirement_ref:"requirement:source",category:"source",expected_sha256:hash(bytes),expected_bytes:bytes.length,durable_required:true,...overrides});
const limits={durable_bytes:2*1024*1024,scratch_bytes:8192,metadata_bytes:2*1024*1024,maximum_artifact_bytes:64*1024,minimum_free_bytes:0,maximum_records:1000};
function fixture(options={}) {
  const parent=mkdtempSync(join(tmpdir(),"are-storage-prototype-")),root=join(parent,"managed");
  const kernel=createDurableEvolutionKernel({root:join(parent,"kernel"),require_enabled:false});
  let active=false,clock=100,needed=[];
  const args={root,kernel,limits,now:()=>clock,
    resolve_requirement:d=>({verified:true,producer_ref:d.producer_ref,consumer_ref:d.consumer_ref,requirement_ref:d.requirement_ref,
      state:"active",allowed_categories:["source","evidence","receipt","scratch"],bytes_needed:d.category!=="scratch"}),
    verify_workspace_owner:()=>true,verify_workspace_inactive:()=>!active,resolve_workspace_requirements:()=>needed,...options};
  let storage=createResearchStorageLifecycle(args);
  return {parent,root,kernel,get storage(){return storage;},args,setActive:v=>active=v,setClock:v=>clock=v,setNeeded:v=>needed=v,
    reopen(){storage.close();storage=createResearchStorageLifecycle(args);return storage;},close(){storage.close();rmSync(parent,{recursive:true,force:true});}};
}
const reserve=(f,overrides={})=>f.storage.reserveWorkspace({lease_id:"lease:1",producer_ref:"producer:offline",consumer_ref:"task:1",reserved_bytes:4096,expires_at:1000,...overrides});

test("opt-in opaque Git links settle without reading or deleting their outside targets",()=>{
  const f=fixture({allow_opaque_workspace_symlinks:true});try {
    reserve(f);const workspace=join(f.root,"scratch",digest("lease:1")),outside=join(f.parent,"outside-source");
    writeFileSync(outside,"protected source");symlinkSync(outside,join(workspace,"git-link"));
    symlinkSync(f.parent,join(workspace,"directory-link"),"dir");
    symlinkSync(join(f.parent,"missing-target"),join(workspace,"dangling-link"));
    const bytes=Buffer.from("temporary"),d=descriptor(bytes,{category:"scratch",durable_required:false});
    f.storage.writeTemporary({lease_id:"lease:1",entry_id:"normal",descriptor:d,produce_bytes:()=>bytes});
    const links=["git-link","directory-link","dangling-link"].reduce((n,p)=>n+lstatSync(join(workspace,p)).size,0);
    assert.equal(f.storage.diagnose().scratch_high_water_bytes,bytes.length+links);
    assert.equal(f.storage.settleWorkspace({lease_id:"lease:1"}).state,"released");
    assert.equal(readFileSync(outside,"utf8"),"protected source");assert.ok(existsSync(f.parent));
    assert.ok(!existsSync(workspace));
  }finally{f.close();}
});

test("opaque mode still rejects aliasing a managed temporary entry or workspace root",()=>{
  const f=fixture({allow_opaque_workspace_symlinks:true});try {
    reserve(f);const workspace=join(f.root,"scratch",digest("lease:1")),outside=join(f.parent,"outside");
    writeFileSync(outside,"protected");const alias=join(workspace,digest("alias"));symlinkSync(outside,alias);
    const bytes=Buffer.from("protected"),d=descriptor(bytes,{category:"scratch",durable_required:false});
    assert.throws(()=>f.storage.writeTemporary({lease_id:"lease:1",entry_id:"alias",descriptor:d,produce_bytes:()=>assert.fail()}),/temporary-entry-unsafe/);
    assert.equal(readFileSync(outside,"utf8"),"protected");unlinkSync(alias);rmSync(workspace,{recursive:true});symlinkSync(f.parent,workspace,"dir");
    assert.throws(()=>f.storage.settleWorkspace({lease_id:"lease:1"}),/workspace-symlink/);
    unlinkSync(workspace);
  }finally{f.close();}
});

test("strict and opaque index configurations cannot silently switch modes",()=>{
  const f=fixture();try {
    assert.throws(()=>createResearchStorageLifecycle({...f.args,allow_opaque_workspace_symlinks:true}),/configuration-conflict/);
  }finally{f.close();}
});

test("bounded command lookup reports absent and pending records without private reference JSON",()=>{
  let crash=true;const f=fixture({fault_injector:s=>{if(s==="after-payload"&&crash){crash=false;throw Error("lookup-crash");}}});try {
    assert.equal(f.storage.readCommand({command_id:"absent"}).state,"absent");
    assert.throws(()=>f.storage.readCommand({command_id:"../bad id"}),/command-id-invalid/);
    const bytes=Buffer.from("lookup payload"),q={command_id:"lookup",descriptor:descriptor(bytes),produce_bytes:()=>bytes};
    assert.throws(()=>f.storage.persist(q),/lookup-crash/);
    const before=f.storage.diagnose().generation,pending=f.storage.readCommand({command_id:"lookup"});
    assert.equal(pending.state,"pending");assert.equal(pending.reference_json,undefined);
    assert.equal(f.storage.diagnose().generation,before);
    f.storage.persist(q);assert.equal(f.storage.readCommand({command_id:"lookup"}).state,"completed");
  } finally {f.close();}
});

test("100 runs share one source object, retain compact references, and never persist unnecessary unique payloads",()=>{
  const f=fixture();try {
    const bytes=Buffer.from("one shared source"),refs=new Set();let producerCalls=0;
    for(let i=0;i<100;i++) {
      const result=f.storage.persist({command_id:`source:${i}`,descriptor:descriptor(bytes,{consumer_ref:`task:${i}`}),produce_bytes:()=>{producerCalls++;return bytes;}});
      assert.equal(result.disposition,i===0?"persist":"reuse");refs.add(result.artifact_ref);
      const unnecessary=f.storage.persist({command_id:`junk:${i}`,descriptor:descriptor(Buffer.from(`unique ${i}`),{durable_required:false,requirement_ref:null}),
        produce_bytes:()=>assert.fail("unnecessary data producer called")});
      assert.equal(unnecessary.decision,"temporary");
    }
    assert.equal(producerCalls,1);assert.equal(refs.size,1);
    assert.equal(f.storage.diagnose().managed_object_count,101);
    const objectRoot=join(f.parent,"kernel","objects","sha256");
    assert.equal(readdirSync(objectRoot).flatMap(bucket=>readdirSync(join(objectRoot,bucket))).length,101);
    assert.equal(f.storage.diagnose().command_count,100);
    const reopen=f.reopen().persist({command_id:"source:0",descriptor:descriptor(bytes,{consumer_ref:"task:0"}),produce_bytes:()=>assert.fail("retry produced bytes")});
    assert.equal(reopen.disposition,"replayed");
  } finally {f.close();}
});

test("legacy identities remain unchanged and two consumers use separate provenance references",()=>{
  const f=fixture();try {
    const bytes=Buffer.from("legacy evidence"),binding={cycle_ref:"cycle:old",cycle_definition_digest:"a".repeat(64),role:"evidence:failed",
      provenance_refs:["experiment:old"],claim_ceiling:"Retained failed sample."};
    const old=f.kernel.putArtifact({bytes,media_type:"text/plain",semantic_binding:binding});assert.equal(old.ok,true);
    const a=f.storage.persist({command_id:"a",descriptor:descriptor(bytes),produce_bytes:()=>assert.fail()});
    const b=f.storage.persist({command_id:"b",descriptor:descriptor(bytes,{consumer_ref:"task:other"}),produce_bytes:()=>assert.fail()});
    assert.equal(a.artifact_ref,b.artifact_ref);assert.notEqual(a.reference_ref,b.reference_ref);
    assert.deepEqual(f.kernel.readArtifact({artifact_ref:a.artifact_ref}).value.identity.semantic_binding,binding);
  } finally {f.close();}
});

test("rejected data and over-budget writes call no payload producer or owner writes",()=>{
  const f=fixture({limits:{...limits,durable_bytes:10}});try {
    const bytes=Buffer.from("some necessary data");let calls=0;
    const rejected=f.storage.persist({command_id:"large",descriptor:descriptor(bytes),produce_bytes:()=>{calls++;return bytes;}});
    assert.equal(rejected.decision,"reject");assert.equal(calls,0);
    assert.throws(()=>f.storage.persist({command_id:"forbidden",descriptor:descriptor(bytes,{category:"credentials"}),produce_bytes:()=>{calls++;return bytes;}}),/prohibited/);
    assert.equal(calls,0);assert.equal(f.storage.diagnose().command_count,0);
  } finally {f.close();}
});

test("retries after payload/reference interruption reuse bytes, while altered commands conflict",()=>{
  for(const stage of ["after-payload","after-reference"]) {
    let crash=true;const f=fixture({fault_injector:s=>{if(s===stage && crash){crash=false;throw Error("injected");}}});try {
      const bytes=Buffer.from("retained failed response");let calls=0;
      const q={command_id:"fail",descriptor:descriptor(bytes,{category:"evidence"}),produce_bytes:()=>{calls++;return bytes;}};
      assert.throws(()=>f.storage.persist(q),/injected/);assert.deepEqual(f.storage.diagnose().pending_commands,["fail"]);
      f.reopen();assert.equal(f.storage.persist(q).disposition,"reuse");assert.equal(calls,1);
      assert.equal(f.storage.persist(q).disposition,"replayed");
      assert.throws(()=>f.storage.persist({...q,descriptor:descriptor(bytes,{consumer_ref:"changed"})}),/command-conflict/);
      assert.ok(f.storage.diagnose().durable_bytes>=bytes.length);
    } finally {f.close();}
  }
});

test("scratch leases enforce reservation, settle required receipts and source references, then return to zero",()=>{
  const f=fixture();try {
    const l=reserve(f);assert.equal(reserve(f).state,"active");
    const bytes=Buffer.alloc(2048,1),d=descriptor(bytes,{category:"scratch",durable_required:false});
    assert.equal(f.storage.writeTemporary({lease_id:l.lease_id,entry_id:"copy",descriptor:d,produce_bytes:()=>bytes}).decision,"temporary");
    assert.throws(()=>f.storage.writeTemporary({lease_id:l.lease_id,entry_id:"too-much",descriptor:descriptor(Buffer.alloc(3000),{category:"scratch",durable_required:false}),produce_bytes:()=>assert.fail()}),/reservation-exceeded/);
    f.setNeeded(["receipt"]);
    assert.throws(()=>f.storage.settleWorkspace({lease_id:l.lease_id,required_commands:[]}),/host-settlement/);
    assert.throws(()=>f.storage.settleWorkspace({lease_id:l.lease_id,required_commands:["receipt"]}),/unsettled/);
    const receipt=Buffer.from('{"measurement":2048}');
    f.storage.persist({command_id:"receipt",descriptor:descriptor(receipt,{category:"receipt"}),produce_bytes:()=>receipt});
    f.setActive(true);assert.throws(()=>f.storage.settleWorkspace({lease_id:l.lease_id,required_commands:["receipt"]}),/still-active/);
    f.setActive(false);const result=f.storage.settleWorkspace({lease_id:l.lease_id,required_commands:["receipt"]});
    assert.equal(result.state,"released");assert.ok(result.settlement_ref);
    assert.equal(f.storage.diagnose().scratch_reserved_bytes,0);assert.deepEqual(readdirSync(join(f.root,"scratch")),[]);
    assert.equal(f.storage.diagnose().scratch_high_water_bytes,2048);
  } finally {f.close();}
});

test("expiry diagnoses only; settlement crash resumes without a model or duplicate removal receipt",()=>{
  for(const stage of ["after-settlement-intent","after-workspace-removal"]) {
    let crash=true;const f=fixture({fault_injector:s=>{if(s===stage && crash){crash=false;throw Error("injected");}}});try {
      reserve(f);f.setClock(1001);
      assert.deepEqual(f.storage.diagnose().expired_active,["lease:1"]);assert.deepEqual(f.storage.recover().results,[]);
      assert.ok(existsSync(join(f.root,"scratch",digest("lease:1"))));
      assert.throws(()=>f.storage.settleWorkspace({lease_id:"lease:1"}),/injected/);
      assert.deepEqual(f.storage.diagnose().recovery_required,["lease:1"]);
      f.reopen();f.setActive(true);assert.equal(f.storage.recover().results[0].state,"held");
      f.setActive(false);assert.equal(f.storage.recover().results[0].state,"released");
      const before=f.storage.diagnose();assert.deepEqual(f.storage.recover().results,[]);
      assert.equal(f.storage.settleWorkspace({lease_id:"lease:1"}).settlement_ref,before.leases[0].settlement_ref);
      assert.equal(f.storage.diagnose().durable_bytes,before.durable_bytes);
    } finally {f.close();}
  }
});

test("two adapters share reservations and symlink workspaces are held rather than traversed",()=>{
  const f=fixture();let other;try {
    reserve(f);other=createResearchStorageLifecycle(f.args);
    assert.throws(()=>other.reserveWorkspace({lease_id:"lease:other",producer_ref:"producer:offline",consumer_ref:"task:1",reserved_bytes:5000,expires_at:1000}),/scratch-budget/);
    const outside=join(f.parent,"outside");
    symlinkSync(f.parent,join(f.root,"scratch",digest("lease:1"),"escape"),"dir");
    assert.throws(()=>f.storage.settleWorkspace({lease_id:"lease:1"}),/symlink/);
    assert.ok(existsSync(f.parent));assert.equal(f.storage.diagnose().leases[0].state,"settling");
    assert.equal(existsSync(outside),false);
  } finally {other?.close();f.close();}
});

test("changed requirement blocks new writes and required evidence never becomes disposable just because an experiment failed",()=>{
  let valid=true;const f=fixture({resolve_requirement:d=>valid ? {verified:true,producer_ref:d.producer_ref,consumer_ref:d.consumer_ref,
    requirement_ref:d.requirement_ref,state:"retained",allowed_categories:["evidence"],bytes_needed:true}:null});try {
    const bytes=Buffer.from("unsuccessful sample required by a comparison"),d=descriptor(bytes,{category:"evidence"});
    const result=f.storage.persist({command_id:"failure-evidence",descriptor:d,produce_bytes:()=>bytes});
    valid=false;assert.equal(f.storage.persist({command_id:"new",descriptor:d,produce_bytes:()=>assert.fail()}).decision,"reject");
    assert.equal(Buffer.from(f.kernel.readArtifact({artifact_ref:result.artifact_ref}).value.bytes_base64,"base64").toString(),bytes.toString());
  } finally {f.close();}
});

test("an interrupted intent reserves its bytes, cannot be laundered through a larger configuration, and needs explicit retry",()=>{
  let crash=true;
  const f=fixture({fault_injector:stage=>{if(stage==="after-persistence-intent" && crash){crash=false;throw Error("injected");}}});
  try {
    const bytes=Buffer.from("known bytes"),q={command_id:"intent",descriptor:descriptor(bytes),produce_bytes:()=>bytes};
    assert.throws(()=>f.storage.persist(q),/injected/);
    const before=f.storage.diagnose();assert.ok(before.durable_bytes>bytes.length);
    assert.deepEqual(before.pending_commands,["intent"]);
    assert.deepEqual(f.storage.recover().results,[]);
    assert.throws(()=>createResearchStorageLifecycle({...f.args,limits:{...limits,durable_bytes:limits.durable_bytes+1}}),/configuration-conflict/);
    assert.equal(f.storage.persist(q).state,"completed");
    assert.equal(f.storage.diagnose().durable_bytes,before.durable_bytes);
  } finally {f.close();}
});

test("record caps and minimum guest headroom refuse before any producer call",()=>{
  const f=fixture({limits:{...limits,maximum_records:1}});try {
    const bytes=Buffer.from("allowed");
    f.storage.persist({command_id:"one",descriptor:descriptor(bytes),produce_bytes:()=>bytes});
    assert.throws(()=>f.storage.persist({command_id:"two",descriptor:descriptor(bytes),produce_bytes:()=>assert.fail()}),/record-budget/);
  } finally {f.close();}
  const held=fixture({limits:{...limits,minimum_free_bytes:Number.MAX_SAFE_INTEGER}});try {
    const bytes=Buffer.from("cannot fit");
    assert.throws(()=>held.storage.persist({command_id:"held",descriptor:descriptor(bytes),produce_bytes:()=>assert.fail()}),/free-space/);
    assert.equal(held.storage.diagnose().command_count,0);
  } finally {held.close();}
});

test("missing retained content and corrupt quota accounting cannot report successful replay",()=>{
  const f=fixture();try {
    const bytes=Buffer.from("must remain readable"),q={command_id:"one",descriptor:descriptor(bytes),produce_bytes:()=>bytes};
    const r=f.storage.persist(q),sha=r.artifact_ref.slice(7);
    unlinkSync(join(f.parent,"kernel","objects","sha256",sha.slice(0,2),sha.slice(2)));
    assert.throws(()=>f.storage.persist(q),/replay-artifact-unavailable/);
    const db=new DatabaseSync(join(f.root,"storage-state.sqlite"));
    const state=JSON.parse(db.prepare("SELECT value FROM state WHERE id=1").get().value);state.durable_bytes=0;
    db.prepare("UPDATE state SET value=? WHERE id=1").run(JSON.stringify(state));db.close();
    assert.throws(()=>f.storage.diagnose(),/accounting-invalid/);
  } finally {f.close();}
});

test("a payload producer cannot mutate an admitted descriptor into a different identity",()=>{
  const f=fixture();try {
    const good=Buffer.from("approved"),bad=Buffer.from("substitute"),d=descriptor(good);
    assert.throws(()=>f.storage.persist({command_id:"immutable",descriptor:d,produce_bytes:()=>{
      d.expected_sha256=hash(bad);d.expected_bytes=bad.length;return bad;
    }}),/size-mismatch/);
    assert.deepEqual(f.storage.diagnose().pending_commands,["immutable"]);
    assert.equal(f.kernel.readArtifact({artifact_ref:`sha256:${hash(bad)}`}).ok,false);
  } finally {f.close();}
});

test("abrupt child exits preserve persistence and settlement intents across SQLite restart",()=>{
  for(const stage of ["after-payload","after-workspace-removal"]) {
    const f=fixture();try {
      const bytes=Buffer.from("abrupt restart fixture"),d=descriptor(bytes);
      if(stage==="after-workspace-removal") reserve(f);
      const child=`
        import {createDurableEvolutionKernel} from ${JSON.stringify(new URL("../src/durable-kernel-v1.mjs",import.meta.url).href)};
        import {createResearchStorageLifecycle} from ${JSON.stringify(new URL("../src/research-storage-lifecycle-v1.mjs",import.meta.url).href)};
        const kernel=createDurableEvolutionKernel({root:${JSON.stringify(join(f.parent,"kernel"))},require_enabled:false});
        const storage=createResearchStorageLifecycle({root:${JSON.stringify(f.root)},kernel,limits:${JSON.stringify(limits)},now:()=>100,
          resolve_requirement:d=>({verified:true,producer_ref:d.producer_ref,consumer_ref:d.consumer_ref,requirement_ref:d.requirement_ref,state:"active",allowed_categories:["source","evidence","receipt","scratch"],bytes_needed:d.category!=="scratch"}),
          verify_workspace_owner:()=>true,verify_workspace_inactive:()=>true,resolve_workspace_requirements:()=>[],
          fault_injector:s=>{if(s===${JSON.stringify(stage)}) process.exit(23);}});
        ${stage==="after-payload" ? `storage.persist({command_id:"abrupt",descriptor:${JSON.stringify(d)},produce_bytes:()=>Buffer.from("abrupt restart fixture")});`
          : `storage.settleWorkspace({lease_id:"lease:1"});`}
      `;
      const result=spawnSync(process.execPath,["--input-type=module","-e",child],{encoding:"utf8",timeout:10000});
      assert.equal(result.status,23,result.stderr);f.reopen();
      if(stage==="after-payload") {
        assert.deepEqual(f.storage.diagnose().pending_commands,["abrupt"]);
        assert.equal(f.storage.persist({command_id:"abrupt",descriptor:d,produce_bytes:()=>assert.fail("reproduced stored bytes")}).state,"completed");
      } else {
        const before=f.storage.diagnose();assert.deepEqual(before.recovery_required,["lease:1"]);
        assert.ok(before.durable_bytes>0);assert.equal(f.storage.recover().results[0].state,"released");
        assert.equal(f.storage.diagnose().durable_bytes,before.durable_bytes);
      }
    } finally {f.close();}
  }
});
