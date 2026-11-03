// Opt-in successor to run-beam-dev-event-r4.mjs. Historical runner stays intact.
// Open questions: ../../plans/research-storage-lifecycle-v1/RUNNER-INTEGRATION.md
import {createHash, randomUUID} from "node:crypto";
import {existsSync, lstatSync, openSync, closeSync, readFileSync, writeFileSync, fsyncSync, unlinkSync, statfsSync} from "node:fs";
import {join, resolve} from "node:path";
import {canonicalJson, digest, deepFreeze} from "../../../request-intent-runtime/src/canonical.mjs";
import {createResearchStorageLifecycle} from "../../src/research-storage-lifecycle-v1.mjs";
import {RESEARCH_STORAGE_DESCRIPTOR_SCHEMA} from "../../src/research-storage-policy-v1.mjs";

const PRODUCER = "producer:g03-beam-event-managed-v1";
const ENDPOINT = "https://api.z.ai/api/paas/v4/chat/completions";
const RESPONSE_CAP = 262144, ATTEMPT_CAP = 2 * RESPONSE_CAP + 16384;
const sha = b => createHash("sha256").update(b).digest("hex");
const bytes = x => Buffer.from(`${canonicalJson(x)}\n`);
const need = (v, r) => {if (!v) throw Error(`managed-beam.${r}`);};
const hash = x => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);

export function validateManagedBeamEventInputs({wire_bytes, wire_sha256, preflight_bytes, preflight_sha256}) {
  need(Buffer.isBuffer(wire_bytes) && Buffer.isBuffer(preflight_bytes) && hash(wire_sha256) && hash(preflight_sha256)
    && sha(wire_bytes) === wire_sha256 && sha(preflight_bytes) === preflight_sha256, "input-drift");
  need(wire_bytes.length <= 1024 * 1024 && preflight_bytes.length <= 1024 * 1024, "input-cap");
  const wire = JSON.parse(wire_bytes), preflight = JSON.parse(preflight_bytes);
  need(wire.schema_version === "are.g03-beam-dev-event-wire-r4/v1" && wire.status === "source-only-r4-unqualified-wire"
    && wire.evaluator_fields_read === false && wire.event_ordering_wires === 8 && wire.output_reserve_tokens === 1024
    && wire.wires?.length === 8 && preflight.schema_version === "are.g03-beam-dev-event-wire-preflight-r4/v1"
    && preflight.status === "passed-eight-development-wires" && preflight.wire_sha256 === wire_sha256
    && preflight.generation_calls === 0 && preflight.results?.length === 8, "preflight-boundary");
  const ids = new Set();
  wire.wires.forEach((entry, i) => {
    const row = preflight.results[i], q = entry.request;
    need(typeof entry.probe_id === "string" && /^[A-Za-z0-9_.:-]{1,128}$/.test(entry.probe_id)
      && !ids.has(entry.probe_id) && row.probe_id === entry.probe_id && row.admitted_8k === true
      && Number.isSafeInteger(row.prompt_tokens) && row.prompt_tokens > 0 && row.prompt_tokens + 1024 <= 8192, "probe-boundary");
    ids.add(entry.probe_id);
    need(q?.model === "glm-5.3-flash" && q.max_tokens === 1024 && q.reasoning_effort === "low"
      && q.thinking?.type === "enabled" && q.stream === false && Array.isArray(q.messages)
      && q.messages.length > 0 && q.messages.every(m => Object.keys(m).sort().join(",") === "content,role"
        && ["system", "user"].includes(m.role) && typeof m.content === "string"), "generation-parameters");
    need(Object.keys(q).sort().join(",") === "max_tokens,messages,model,reasoning_effort,stream,thinking"
      && Object.keys(q.thinking).join(",") === "type", "request-fields");
  });
  return {wire, preflight};
}

// Never serialize the raw response, reasoning text, tool calls or headers.
function projectAttempt(response, entry, body, elapsed_ms, error = null) {
  const content = response?.payload?.choices?.[0]?.message?.content;
  const usage = response?.payload?.usage, number = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
  const prompt_tokens = number(usage?.prompt_tokens), completion_tokens = number(usage?.completion_tokens);
  const finish = response?.payload?.choices?.[0]?.finish_reason;
  const finish_reason = typeof finish === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(finish) ? finish : null;
  const answer = typeof content === "string" && Buffer.byteLength(content) <= RESPONSE_CAP ? content : null;
  const status = Number.isSafeInteger(response?.status) ? response.status : null;
  const valid = status === 200 && answer !== null && answer.trim().length > 0 && prompt_tokens > 0
    && completion_tokens > 0 && completion_tokens <= 1024 && prompt_tokens + completion_tokens <= 8192 && finish_reason !== "length";
  const code = error?.code;
  return {schema_version:"are.g03-beam-managed-event-attempt/v1", probe_id:entry.probe_id,
    request_sha256:sha(body), elapsed_ms, status, answer, valid, finish_reason,
    prompt_tokens, completion_tokens, reasoning_tokens:number(usage?.completion_tokens_details?.reasoning_tokens),
    transport_error_code:error ? (typeof code === "string" && /^[A-Za-z0-9_.-]{1,40}$/.test(code) ? code : "transport-error") : null,
    response_projection:"final-answer-and-numeric-usage-only", authority_effect:"none"};
}

/** Host binds a dedicated root, kernel and capacity. No provider is installed.
 * Existing inactive runs require a host proof; expiry is not a proof. */
export function createManagedBeamEventRunner({root, kernel, limits, verify_inactive = () => false,
  now = Date.now, fault_injector = () => {}, storage_fault_injector = () => {}}) {
  need(typeof verify_inactive === "function" && typeof now === "function" && typeof fault_injector === "function", "host-hooks");
  const consumers = new Map(), active = new Set(), knownInactive = new Set(), required = new Map();
  const storage = createResearchStorageLifecycle({root, kernel, limits, now, fault_injector:storage_fault_injector,
    resolve_requirement:d => {
      const categories = consumers.get(d.consumer_ref)?.get(d.requirement_ref);
      if (d.producer_ref !== PRODUCER || !categories?.includes(d.category)) return null;
      return {verified:true, producer_ref:PRODUCER, consumer_ref:d.consumer_ref, requirement_ref:d.requirement_ref,
        state:"retained",allowed_categories:categories,bytes_needed:true};
    },
    verify_workspace_owner:l => l.producer_ref === PRODUCER && consumers.has(l.consumer_ref),
    verify_workspace_inactive:l => !active.has(l.consumer_ref)
      && (knownInactive.has(l.consumer_ref) || verify_inactive(l) === true),
    resolve_workspace_requirements:l => required.get(l.consumer_ref) ?? null,
  });
  const descriptor = (b, consumer, role, category, durable_required = true) => ({schema_version:RESEARCH_STORAGE_DESCRIPTOR_SCHEMA,
    producer_ref:PRODUCER,consumer_ref:consumer,requirement_ref:role,category,
    expected_sha256:sha(b),expected_bytes:b.length,durable_required});
  function read(command_id, consumer, role, category) {
    consumers.get(consumer).set(role,[category]);
    const c = storage.readCommand({command_id});
    if (c.state === "absent") return null;
    need(c.consumer_ref === consumer && c.producer_ref === PRODUCER && c.requirement_ref === role, "command-binding");
    const payload = kernel.readArtifact({artifact_ref:c.artifact_ref, maximum_bytes:limits.maximum_artifact_bytes});
    need(payload.ok, "pending-evidence-payload-unavailable");
    const b = Buffer.from(payload.value.bytes_base64,"base64");
    if (c.state === "pending") storage.persist({command_id,descriptor:descriptor(b,consumer,role,category),produce_bytes:()=>b});
    required.get(consumer).add(command_id);
    return {artifact_ref:c.artifact_ref,value:JSON.parse(b),bytes:b};
  }
  function persist(command_id, value, consumer, role, category) {
    const b = Buffer.isBuffer(value) ? value : bytes(value);
    consumers.get(consumer).set(role,[category]);
    const result = storage.persist({command_id,descriptor:descriptor(b,consumer,role,category),produce_bytes:()=>b});
    need(result.state === "completed", "required-evidence-not-admitted");
    required.get(consumer).add(command_id);
    return result;
  }
  async function run(input) {
    const {run_id, post, signal, recovery_only = false} = input;
    need(typeof recovery_only === "boolean", "recovery-mode");
    const execution_binding = input.execution_binding ?? null;
    need(execution_binding === null || (Object.keys(execution_binding).sort().join(",") === "host_sha256,provider_sha256,reader_sha256"
      && Object.values(execution_binding).every(hash)), "execution-binding");
    need(typeof run_id === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(run_id), "run-id");
    need(typeof post === "function" && signal instanceof AbortSignal, "execution-dependencies");
    const {wire} = validateManagedBeamEventInputs(input);
    need(limits.maximum_artifact_bytes >= Math.max(ATTEMPT_CAP,input.wire_bytes.length,input.preflight_bytes.length), "artifact-envelope");
    const requestBytes = wire.wires.map(e => Buffer.from(JSON.stringify(e.request)));
    need(requestBytes.every(b => b.length <= limits.maximum_artifact_bytes), "request-envelope");
    const scratchBytes = requestBytes.reduce((n,b) => n+b.length,0);
    need(limits.scratch_bytes >= scratchBytes, "scratch-envelope");
    // Dedicated storage envelope includes worst-case attempts and reference/receipt overhead.
    const worstDurable = input.wire_bytes.length + input.preflight_bytes.length + 8 * (ATTEMPT_CAP + 16384) + 256 * 1024;
    need(limits.durable_bytes >= worstDurable && limits.maximum_records >= 32, "durable-envelope");
    const consumer = `task:g03-event:${run_id}`, lease_id = `lease:g03-event:${run_id}`;
    need(!active.has(consumer), "run-active");
    const prefix = `g03-event:${run_id}:`, command = name => `${prefix}${name}`;
    const lockPath = join(resolve(root),`${digest("managed-beam-event-v1")}.runner-lock`);
    const lockBody = bytes({schema_version:"are.managed-benchmark-lock/v1",consumer_ref:consumer,pid:process.pid,nonce:randomUUID()});
    if (existsSync(lockPath)) {
      const lockStat = lstatSync(lockPath);
      need(lockStat.isFile() && !lockStat.isSymbolicLink() && lockStat.size <= 4096, "lock-unsafe");
      const old = JSON.parse(readFileSync(lockPath));
      need(old.consumer_ref === consumer && Number.isSafeInteger(old.pid) && old.pid > 0, "lock-invalid");
      let alive = true;
      try {process.kill(old.pid,0);} catch(e) {if(e.code === "ESRCH") alive=false;}
      need(!alive && verify_inactive({lease_id,producer_ref:PRODUCER,consumer_ref:consumer}) === true,"run-active-or-unverified");
      unlinkSync(lockPath); // Exact stale owned lock, never a workspace or archive.
    }
    const fd = openSync(lockPath,"wx",0o600);
    try {writeFileSync(fd,lockBody);fsyncSync(fd);} finally {closeSync(fd);}
    consumers.set(consumer,new Map()); required.set(consumer,new Set());
    let entered = false;
    try {
      const diagnosis = storage.diagnose();
      need(!diagnosis.leases.some(l => l.consumer_ref !== consumer && l.state !== "released")
        && !diagnosis.pending_commands.some(id => !id.startsWith(prefix)),"other-run-recovery-required");
      const priorLease = diagnosis.leases.find(l => l.lease_id === lease_id);
      if (priorLease && priorLease.state !== "released") need(verify_inactive(priorLease) === true,"restart-inactivity-unverified");
      const priorFreeze = read(command("freeze"),consumer,"requirement:freeze","receipt");
      need(!recovery_only || priorFreeze, "recovery-run-unavailable");
      const material = {schema_version:"are.g03-beam-managed-event-freeze/v1",run_id,wire_sha256:input.wire_sha256,
        preflight_sha256:input.preflight_sha256,ordered_probe_ids:wire.wires.map(e=>e.probe_id), maximum_generation_calls:8,
        automatic_retries:0, max_tokens:1024, context_window_tokens:8192,
        runner_sha256:sha(readFileSync(new URL(import.meta.url))),execution_binding,
        storage_sources:["research-storage-policy-v1.mjs","research-storage-lifecycle-v1.mjs","durable-kernel-v1.mjs"].map(name=>({
          role:name,sha256:sha(readFileSync(new URL(`../../src/${name}`,import.meta.url)))})),
        claim_ceiling:"Exposed development answers only; no native score, holdout or superiority", authority_effect:"none"};
      if (priorFreeze) {
        const {lease_expires_at, ...priorMaterial} = priorFreeze.value;
        need(canonicalJson(priorMaterial) === canonicalJson(material),"run-input-or-source-conflict");
      } else {
        const usage = storage.diagnose(), fs = statfsSync(root,{bigint:true});
        need(limits.durable_bytes - usage.durable_bytes >= worstDurable,"remaining-durable-envelope");
        need(limits.maximum_records - usage.command_count - usage.leases.length >= 32,"remaining-record-envelope");
        need(fs.bavail * fs.bsize >= BigInt(limits.minimum_free_bytes + 3 * worstDurable + scratchBytes),"free-space-envelope");
        need(!signal.aborted,"cancelled-before-start");
      }
      const freeze = priorFreeze?.value ?? {...material,lease_expires_at:now()+3600000};
      persist(command("wire"),input.wire_bytes,consumer,"requirement:wire","source");
      persist(command("preflight"),input.preflight_bytes,consumer,"requirement:preflight","source");
      const freezeRef = persist(command("freeze"),freeze,consumer,"requirement:freeze","receipt").artifact_ref;
      if (!priorLease) storage.reserveWorkspace({lease_id,producer_ref:PRODUCER,consumer_ref:consumer,
        reserved_bytes:scratchBytes,expires_at:freeze.lease_expires_at});
      const rows = [], dispatchRefs = []; let interrupted = false, dispatchWithoutAttempt = false;
      const previousSummary = read(command("result"),consumer,"requirement:result","receipt");
      active.add(consumer);entered=true;
      for (const [i, entry] of wire.wires.entries()) {
        const intentName = `dispatch-${i+1}`, attemptName = `attempt-${i+1}`;
        let intent = read(command(intentName),consumer,`requirement:${intentName}`,"receipt");
        let attempt = read(command(attemptName),consumer,`requirement:${attemptName}`,"evidence");
        if(intent) dispatchRefs.push(intent.artifact_ref);
        if (attempt) {
          need(intent && attempt.value.probe_id === entry.probe_id && attempt.value.request_sha256 === sha(requestBytes[i]),"attempt-binding");
        } else if (intent) {interrupted=true;dispatchWithoutAttempt=true;break;}
        else {
          if (previousSummary || priorFreeze || signal.aborted) {interrupted=true; break;}
          const d = descriptor(requestBytes[i],consumer,null,"scratch",false);
          storage.writeTemporary({lease_id,entry_id:`request-${i+1}`,descriptor:d,produce_bytes:()=>requestBytes[i]});
          const intentValue = {schema_version:"are.g03-beam-dispatch-intent/v1",probe_id:entry.probe_id,
            request_sha256:sha(requestBytes[i]),freeze_ref:freezeRef,automatic_retries:0,authority_effect:"none"};
          dispatchRefs.push(persist(command(intentName),intentValue,consumer,`requirement:${intentName}`,"receipt").artifact_ref);
          fault_injector("after-dispatch-intent");
          const started = now(); let response, error = null;
          try {response = await post(new URL(ENDPOINT),requestBytes[i].toString(),
            {apiKey:"container-owned-marker",timeout_ms:120000,maximum_response_bytes:RESPONSE_CAP,signal});}
          catch(e) {error=e;}
          fault_injector("after-provider-response");
          const projected = projectAttempt(response,entry,requestBytes[i],Math.max(0,now()-started),error);
          need(bytes(projected).length <= ATTEMPT_CAP,"attempt-envelope");
          const ref = persist(command(attemptName),projected,consumer,`requirement:${attemptName}`,"evidence").artifact_ref;
          attempt = {value:projected,artifact_ref:ref};
          fault_injector("after-attempt-persistence");
        }
        const a = attempt.value;
        rows.push({ordinal:i+1,probe_id:entry.probe_id,valid:a.valid,status:a.status,finish_reason:a.finish_reason,
          prompt_tokens:a.prompt_tokens,completion_tokens:a.completion_tokens,reasoning_tokens:a.reasoning_tokens,
          attempt_ref:attempt.artifact_ref,answer_sha256:a.answer===null?null:sha(a.answer),elapsed_ms:a.elapsed_ms});
        if (!a.valid) break;
      }
      const summary = previousSummary?.value ?? {schema_version:"are.g03-beam-managed-event-result/v1",run_id,
        status:rows.length === 8 && rows.every(r=>r.valid) ? "completed-eight-development-answers" : "terminal-incomplete",
        freeze_ref:freezeRef,wire_ref:`sha256:${input.wire_sha256}`,preflight_ref:`sha256:${input.preflight_sha256}`,
        attempted:dispatchRefs.length,dispatch_refs:dispatchRefs,interrupted,
        recorded_attempts:rows.length,valid:rows.filter(r=>r.valid).length,dispatch_without_attempt:dispatchWithoutAttempt,
        known_prompt_tokens:rows.reduce((n,r)=>n+(r.prompt_tokens??0),0),
        known_completion_tokens:rows.reduce((n,r)=>n+(r.completion_tokens??0),0),
        known_reasoning_tokens:rows.reduce((n,r)=>n+(r.reasoning_tokens??0),0),rows,automatic_retries:0,
        evaluator_fields_read:false,claim_ceiling:material.claim_ceiling,authority_effect:"none"};
      const summaryRef = persist(command("result"),summary,consumer,"requirement:result","receipt").artifact_ref;
      active.delete(consumer);knownInactive.add(consumer);
      const commands = [...required.get(consumer)].sort(); required.set(consumer,commands);
      const settlement = storage.settleWorkspace({lease_id,required_commands:commands});
      return deepFreeze({summary,summary_ref:summaryRef,storage_settlement:settlement,storage:storage.diagnose(),authority_effect:"none"});
    } finally {
      active.delete(consumer);
      if (entered) knownInactive.add(consumer);
      if (existsSync(lockPath)) {
        const stat=lstatSync(lockPath);
        if(stat.isFile() && !stat.isSymbolicLink() && stat.size===lockBody.length && readFileSync(lockPath).equals(lockBody)) unlinkSync(lockPath);
      }
    }
  }
  return Object.freeze({run,diagnose:()=>storage.diagnose(),close:()=>{need(active.size===0,"close-while-active");storage.close();}});
}
