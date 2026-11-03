import test from "node:test";
import assert from "node:assert/strict";
import {assessResearchStorage,RESEARCH_STORAGE_DESCRIPTOR_SCHEMA,verifyResearchStorageDescriptor} from "../src/research-storage-policy-v1.mjs";
const descriptor={schema_version:RESEARCH_STORAGE_DESCRIPTOR_SCHEMA,producer_ref:"producer:rehearsal",consumer_ref:"task:1",
  requirement_ref:"requirement:source",category:"source",expected_sha256:"a".repeat(64),expected_bytes:100,durable_required:true};
const requirement={verified:true,producer_ref:descriptor.producer_ref,consumer_ref:descriptor.consumer_ref,
  requirement_ref:descriptor.requirement_ref,state:"active",allowed_categories:["source","scratch"],bytes_needed:true};
const policy=(overrides={})=>assessResearchStorage({descriptor,requirement,available_bytes:1000,maximum_artifact_bytes:1024,...overrides});
test("required bytes persist, exact verified content reuses, and insufficient capacity rejects",()=>{
  assert.equal(policy().decision,"persist");
  assert.equal(policy({existing:{sha256:descriptor.expected_sha256,byte_length:100},available_bytes:0}).decision,"reuse");
  assert.equal(policy({available_bytes:99}).reason,"storage.durable-budget-exceeded");
  assert.equal(policy({existing:{sha256:"b".repeat(64),byte_length:100}}).decision,"reject");
});
test("self supplied reasons, unknown consumers and forbidden categories never authorize persistence",()=>{
  assert.equal(policy({requirement:{...requirement,consumer_ref:"other"}}).decision,"reject");
  assert.equal(policy({requirement:{...requirement,verified:false}}).decision,"reject");
  assert.equal(policy({requirement:{...requirement,private_payload:"unapproved material"}}).decision,"reject");
  assert.equal(policy({descriptor:{...descriptor,durable_required:false},requirement:null}).decision,"temporary");
  for(const category of ["credentials","environment-dump","reasoning-record","tool-output","session", "arbitrary"])
    assert.equal(policy({descriptor:{...descriptor,category}}).decision,"reject");
  assert.equal(verifyResearchStorageDescriptor({...descriptor,retention_reason:"important"}),false);
});
test("unique unnecessary payloads and rebuildable cache stay temporary; counterevidence is independent of success",()=>{
  assert.equal(policy({descriptor:{...descriptor,durable_required:false},requirement:{...requirement,bytes_needed:false}}).decision,"temporary");
  assert.equal(policy({descriptor:{...descriptor,category:"scratch",durable_required:false}}).decision,"temporary");
  assert.equal(policy({descriptor:{...descriptor,category:"cache",durable_required:false},requirement:{...requirement,allowed_categories:["cache"]}}).decision,"temporary");
  for(const state of ["pending","retained","recovery","incident"])
    assert.equal(policy({requirement:{...requirement,state}}).decision,"persist");
  assert.equal(policy({descriptor:{...descriptor,expected_sha256:null}}).reason,"storage.exact-identity-required");
  assert.equal(policy({maximum_artifact_bytes:99}).reason,"storage.bulk-adapter-required");
  assert.ok(Object.isFrozen(policy()));
});
