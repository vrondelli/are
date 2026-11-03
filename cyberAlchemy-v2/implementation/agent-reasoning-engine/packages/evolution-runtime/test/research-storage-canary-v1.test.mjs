import test from "node:test";
import assert from "node:assert/strict";
import {existsSync,readFileSync} from "node:fs";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {runResearchStorageCanary} from "../src/research-storage-canary-v1.mjs";
test("offline rehearsal producer runs 100 experiments with a single shared input and no archived workspaces",()=>{
  const r=runResearchStorageCanary();
  assert.equal(r.runs,100);assert.equal(r.source_object_count,1);assert.equal(r.source_materializations,1);
  assert.equal(r.unnecessary_payload_callbacks,0);assert.equal(r.unnecessary_durable_payload_bytes,0);
  assert.equal(r.scratch_reserved_bytes,0);assert.equal(r.scratch_directories_remaining,0);
  assert.equal(r.released_workspace_count,100);assert.equal(r.pending_command_count,0);
  assert.equal(r.retained_command_count,200);assert.equal(r.managed_object_count,401);
  assert.equal(r.provider_requests,0);assert.equal(r.scratch_high_water_bytes,4096);
  assert.ok(r.durable_accounted_bytes<200*1024);
  assert.ok(r.fixture_file_bytes<1024*1024);
  assert.ok(r.fixture_allocated_bytes===null || r.fixture_allocated_bytes<10*1024*1024);
});
test("reviewed construction DAG has exact dependencies, valid links and separate deferred operations",()=>{
  const path=fileURLToPath(new URL("../plans/research-storage-lifecycle-v1/DAG.json",import.meta.url));
  const dag=JSON.parse(readFileSync(path)),seen=new Set();
  for(const id of dag.topological_order) {
    const task=dag.tasks.find(t=>t.task_id===id);assert.ok(task);assert.ok(!seen.has(id));
    assert.ok(task.depends_on.every(dep=>seen.has(dep)));seen.add(id);
    for(const ref of task.evidence_refs??[]) assert.ok(existsSync(resolve(dirname(path),ref)),ref);
  }
  assert.equal(seen.size,dag.tasks.length);assert.equal(dag.admitted_execution_state,false);
  assert.ok(dag.operational_residue.every(op=>op.owner && !op.blocks_current_prototype));
  assert.deepEqual(dag.dependency_layers.flat().sort(),[...seen].sort());
});
test("separate package subpath exposes storage without changing the historical main facade",async()=>{
  const api=await import("@cyberalchemy/evolution-runtime/research-storage");
  assert.equal(typeof api.createResearchStorageLifecycle,"function");assert.equal(typeof api.runResearchStorageCanary,"function");
  const source=readFileSync(new URL("../index.mjs",import.meta.url),"utf8");
  assert.equal(source.includes("research-storage"),false);
});
test("canary caps and closed descriptor schema agree with prototype scope",()=>{
  for(const runs of [0,-1,1.5,1001]) assert.throws(()=>runResearchStorageCanary({runs}),/runs-invalid/);
  const schema=JSON.parse(readFileSync(new URL("../schemas/research-storage-descriptor-v1.schema.json",import.meta.url)));
  assert.equal(schema.additionalProperties,false);assert.equal(schema.required.length,8);
});
