// Read retained final answers without legacy checkout/raw-response projections.
// Open questions: ../../plans/research-storage-lifecycle-v1/RUNNER-INTEGRATION.md
import {createHash} from "node:crypto";
import {validateManagedBeamEventInputs} from "./managed-event-runner-v1.mjs";
const sha = b => createHash("sha256").update(b).digest("hex");
const need = (v,r) => {if(!v)throw Error(`managed-beam-reader.${r}`);};

export function readManagedBeamReview({kernel, summary_ref}) {
  const read = ref => {
    const r=kernel.readArtifact({artifact_ref:ref,maximum_bytes:1024*1024});
    need(r.ok,"artifact-unavailable");
    const bytes=Buffer.from(r.value.bytes_base64,"base64");
    need(ref===`sha256:${sha(bytes)}`,"artifact-drift");
    return {bytes,value:JSON.parse(bytes)};
  };
  const s=read(summary_ref).value;
  need(s.schema_version==="are.g03-beam-managed-event-result/v1" && s.automatic_retries===0
    && s.evaluator_fields_read===false && Array.isArray(s.rows) && s.rows.length<=8
    && s.recorded_attempts===s.rows.length && Array.isArray(s.dispatch_refs)
    && Number.isSafeInteger(s.attempted) && s.attempted===s.dispatch_refs.length && s.attempted<=8
    && typeof s.dispatch_without_attempt==="boolean","summary-contract");
  const f=read(s.freeze_ref).value, wire=read(s.wire_ref), preflight=read(s.preflight_ref);
  const inputs={wire_bytes:wire.bytes,wire_sha256:s.wire_ref.slice(7),
    preflight_bytes:preflight.bytes,preflight_sha256:s.preflight_ref.slice(7)};
  validateManagedBeamEventInputs(inputs);
  need(f.schema_version==="are.g03-beam-managed-event-freeze/v1" && f.run_id===s.run_id
    && f.wire_sha256===inputs.wire_sha256 && f.preflight_sha256===inputs.preflight_sha256
    && f.automatic_retries===0 && f.maximum_generation_calls===8 && f.max_tokens===1024 && f.context_window_tokens===8192
    && JSON.stringify(f.ordered_probe_ids)===JSON.stringify(wire.value.wires.map(w=>w.probe_id)),"freeze-binding");
  need(s.attempted===s.rows.length+(s.dispatch_without_attempt?1:0),"dispatch-accounting");
  for(const [i,ref] of s.dispatch_refs.entries()) {
    const d=read(ref).value,w=wire.value.wires[i];
    need(d.schema_version==="are.g03-beam-dispatch-intent/v1" && d.probe_id===w.probe_id
      && d.request_sha256===sha(JSON.stringify(w.request)) && d.freeze_ref===s.freeze_ref
      && d.automatic_retries===0,"dispatch-binding");
  }
  const cases=s.rows.map((row,i)=>{
    const w=wire.value.wires[i],a=read(row.attempt_ref).value;
    need(a.schema_version==="are.g03-beam-managed-event-attempt/v1" && row.ordinal===i+1
      && a.probe_id===w.probe_id && row.probe_id===w.probe_id
      && a.request_sha256===sha(JSON.stringify(w.request))
      && a.response_projection==="final-answer-and-numeric-usage-only"
      && (a.answer===null || typeof a.answer==="string"),"attempt-binding");
    for(const k of ["valid","status","finish_reason","prompt_tokens","completion_tokens","reasoning_tokens","elapsed_ms"])
      need(a[k]===row[k],"row-binding");
    need(row.answer_sha256===(a.answer===null?null:sha(a.answer)),"answer-binding");
    const valid=a.status===200 && typeof a.answer==="string" && a.answer.trim().length>0
      && Number.isSafeInteger(a.prompt_tokens) && a.prompt_tokens>0
      && Number.isSafeInteger(a.completion_tokens) && a.completion_tokens>0 && a.completion_tokens<=1024
      && a.prompt_tokens+a.completion_tokens<=8192 && a.finish_reason!=="length";
    need(a.valid===valid,"attempt-validity");
    // Explicit projection, never spread provider/artifact fields into review output.
    return {ordinal:i+1,probe_id:w.probe_id,answer:a.answer,valid:a.valid,
      attempt_ref:row.attempt_ref,answer_sha256:row.answer_sha256,
      usage:{prompt_tokens:a.prompt_tokens,completion_tokens:a.completion_tokens,reasoning_tokens:a.reasoning_tokens}};
  });
  const valid=cases.filter(c=>c.valid===true).length;
  need(s.valid===valid && s.status===(valid===8?"completed-eight-development-answers":"terminal-incomplete"),"validity-accounting");
  for(const k of ["prompt_tokens","completion_tokens","reasoning_tokens"])
    need(s[`known_${k}`]===s.rows.reduce((n,r)=>n+(r[k]??0),0),"usage-accounting");
  return {schema_version:"are.g03-beam-managed-review-packet/v1",run_id:s.run_id,summary_ref,
    freeze_ref:s.freeze_ref,wire_ref:s.wire_ref,preflight_ref:s.preflight_ref,
    status:"development-final-answer-review-not-scored",expected_cases:8,recorded_cases:cases.length,
    attempted:s.attempted,dispatch_without_attempt:s.dispatch_without_attempt,cases,
    reasoning_content_exported:false,evaluator_values_read:false,
    claim_ceiling:"Exposed development final answers only; no native score, holdout or superiority",authority_effect:"none"};
}
