import {createHash} from "node:crypto";
const sha = b => createHash("sha256").update(b).digest("hex");
export const managedBeamFixtureLimits = {durable_bytes:32*1024*1024,scratch_bytes:1024*1024,
  metadata_bytes:8*1024*1024,maximum_artifact_bytes:1024*1024,minimum_free_bytes:0,maximum_records:10000};
export function managedBeamFixtureInputs() {
  const wire = {schema_version:"are.g03-beam-dev-event-wire-r4/v1",status:"source-only-r4-unqualified-wire",
    evaluator_fields_read:false,event_ordering_wires:8,output_reserve_tokens:1024,
    wires:Array.from({length:8},(_,i)=>({probe_id:`fixture-${i+1}`,request:{model:"glm-5.3-flash",max_tokens:1024,
      reasoning_effort:"low",thinking:{type:"enabled"},stream:false,
      messages:[{role:"user",content:`Synthetic source: event ${i+1}. Give its order.`}]}}))};
  const wire_bytes=Buffer.from(JSON.stringify(wire));
  const preflight_bytes=Buffer.from(JSON.stringify({schema_version:"are.g03-beam-dev-event-wire-preflight-r4/v1",
    status:"passed-eight-development-wires",wire_sha256:sha(wire_bytes),generation_calls:0,
    results:wire.wires.map(w=>({probe_id:w.probe_id,admitted_8k:true,prompt_tokens:100}))}));
  return {wire_bytes,wire_sha256:sha(wire_bytes),preflight_bytes,preflight_sha256:sha(preflight_bytes)};
}
export const managedBeamFixtureResponse = () => ({status:200,bytes:128,payload:{choices:[{message:{content:"Event one precedes event two."},finish_reason:"stop"}],
  usage:{prompt_tokens:100,completion_tokens:20,completion_tokens_details:{reasoning_tokens:3}}}});
