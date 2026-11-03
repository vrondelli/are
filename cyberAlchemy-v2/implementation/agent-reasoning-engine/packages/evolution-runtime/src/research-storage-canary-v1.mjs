import {createHash} from "node:crypto";
import {lstatSync, mkdtempSync, readdirSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {canonicalJson, deepFreeze} from "../../request-intent-runtime/src/canonical.mjs";
import {createDurableEvolutionKernel} from "./durable-kernel-v1.mjs";
import {createResearchStorageLifecycle} from "./research-storage-lifecycle-v1.mjs";
import {RESEARCH_STORAGE_DESCRIPTOR_SCHEMA} from "./research-storage-policy-v1.mjs";

// First migrated producer: a synthetic storage rehearsal, not a scientific
// benchmark campaign. Never reads existing archives or invokes a provider.
export function runResearchStorageCanary({runs = 100} = {}) {
  if (!Number.isSafeInteger(runs) || runs < 1 || runs > 1000) throw Error("storage.canary-runs-invalid");
  const root=mkdtempSync(join(tmpdir(),"are-storage-canary-"));
  let storage;
  try {
    const kernel=createDurableEvolutionKernel({root:join(root,"kernel"),require_enabled:false});
    const consumers=new Map(),workspaces=new Map(),sourceRefs=new Set();
    let sourceMaterializations=0,unnecessaryPayloadCalls=0;
    const limits={durable_bytes:16*1024*1024,scratch_bytes:16*1024,metadata_bytes:16*1024*1024,
      maximum_artifact_bytes:64*1024,minimum_free_bytes:0,maximum_records:3*runs+10};
    storage=createResearchStorageLifecycle({root:join(root,"storage"),kernel,limits,
      resolve_requirement:d=>{
        const consumer=consumers.get(d.consumer_ref);
        if (!consumer || d.producer_ref!=="producer:offline-storage-rehearsal"
          || !consumer.requirements.includes(d.requirement_ref)) return null;
        return {verified:true,producer_ref:d.producer_ref,consumer_ref:d.consumer_ref,requirement_ref:d.requirement_ref,
          state:"active",allowed_categories:consumer.categories,bytes_needed:true};
      },
      verify_workspace_owner:l=>consumers.has(l.consumer_ref) && l.producer_ref==="producer:offline-storage-rehearsal",
      verify_workspace_inactive:l=>workspaces.get(l.lease_id)?.active===false,
      resolve_workspace_requirements:l=>workspaces.get(l.lease_id)?.required_commands,
    });
    const describe=(bytes,consumer_ref,category,requirement_ref,durable_required=true)=>({schema_version:RESEARCH_STORAGE_DESCRIPTOR_SCHEMA,
      producer_ref:"producer:offline-storage-rehearsal",consumer_ref,category,requirement_ref,
      expected_sha256:createHash("sha256").update(bytes).digest("hex"),expected_bytes:bytes.length,durable_required});
    const source=Buffer.from("shared synthetic research input v1\n");
    for(let i=0;i<runs;i++) {
      const consumer=`task:rehearsal-${i}`,lease_id=`lease:rehearsal-${i}`,sourceCommand=`source:${i}`,receiptCommand=`receipt:${i}`;
      consumers.set(consumer,{requirements:["requirement:source","requirement:receipt"],categories:["source","receipt"]});
      workspaces.set(lease_id,{active:true,required_commands:[sourceCommand,receiptCommand]});
      storage.reserveWorkspace({lease_id,producer_ref:"producer:offline-storage-rehearsal",consumer_ref:consumer,
        reserved_bytes:8192,expires_at:Date.now()+60000});
      const retainedSource=storage.persist({command_id:sourceCommand,descriptor:describe(source,consumer,"source","requirement:source"),
        produce_bytes:()=>{sourceMaterializations++;return source;}});
      sourceRefs.add(retainedSource.artifact_ref);
      const scratch=Buffer.alloc(4096,i%256);
      storage.writeTemporary({lease_id,entry_id:"rehearsal-copy",descriptor:describe(scratch,consumer,"scratch",null,false),produce_bytes:()=>scratch});
      const junk=Buffer.from(`unnecessary unique output ${i}`);
      const filtered=storage.persist({command_id:`unnecessary:${i}`,descriptor:describe(junk,consumer,"source",null,false),
        produce_bytes:()=>{unnecessaryPayloadCalls++;return junk;}});
      if (filtered.decision!=="temporary") throw Error("storage.canary-unnecessary-write-admitted");
      const receipt=Buffer.from(canonicalJson({schema_version:"are.offline-storage-rehearsal-receipt/v1",consumer_ref:consumer,
        source_ref:retainedSource.artifact_ref,scratch_bytes:4096,outcome:"completed",authority_effect:"none"}));
      storage.persist({command_id:receiptCommand,descriptor:describe(receipt,consumer,"receipt","requirement:receipt"),produce_bytes:()=>receipt});
      workspaces.get(lease_id).active=false;
      storage.settleWorkspace({lease_id,required_commands:[sourceCommand,receiptCommand]});
    }
    const final=storage.diagnose();
    function measure(path) {
      const stat=lstatSync(path);
      const own={file_bytes:stat.isFile()?stat.size:0,allocated_bytes:typeof stat.blocks==="number"?stat.blocks*512:null};
      if (!stat.isDirectory()) return own;
      for(const child of readdirSync(path)) {
        const m=measure(join(path,child));own.file_bytes+=m.file_bytes;
        own.allocated_bytes=own.allocated_bytes===null || m.allocated_bytes===null ? null : own.allocated_bytes+m.allocated_bytes;
      }
      return own;
    }
    const footprint=measure(root),indexBytes=lstatSync(join(root,"storage","storage-state.sqlite")).size;
    return deepFreeze({schema_version:"are.research-storage-canary-result/v1",scope:"offline synthetic storage producer only",runs,
      source_object_count:sourceRefs.size,source_materializations:sourceMaterializations,
      unnecessary_payload_callbacks:unnecessaryPayloadCalls,unnecessary_durable_payload_bytes:0,
      durable_accounted_bytes:final.durable_bytes,managed_object_count:final.managed_object_count,
      fixture_file_bytes:footprint.file_bytes,fixture_allocated_bytes:footprint.allocated_bytes,storage_index_file_bytes:indexBytes,
      retained_command_count:final.command_count,scratch_reserved_bytes:final.scratch_reserved_bytes,
      scratch_high_water_bytes:final.scratch_high_water_bytes,scratch_directories_remaining:readdirSync(join(root,"storage","scratch")).length,
      released_workspace_count:final.leases.filter(l=>l.state==="released").length,
      pending_command_count:final.pending_commands.length,provider_requests:0,
      authority_effect:"none",open_questions_ref:"plans/research-storage-lifecycle-v1/PLAN.md#open-questions"});
  } finally {
    storage?.close();
    rmSync(root,{recursive:true,force:true}); // Exact fresh fixture root, never caller storage.
  }
}
