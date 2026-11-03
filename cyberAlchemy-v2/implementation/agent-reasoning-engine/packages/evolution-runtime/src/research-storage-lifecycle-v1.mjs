import {createHash} from "node:crypto";
import {existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, readdirSync, rmSync, statfsSync, writeFileSync} from "node:fs";
import {join, resolve, dirname, parse} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {canonicalJson, deepFreeze, digest} from "../../request-intent-runtime/src/canonical.mjs";
import {assessResearchStorage, storageBytes, storageHash, storageIdentifier, verifyResearchStorageDescriptor} from "./research-storage-policy-v1.mjs";

export const RESEARCH_STORAGE_LIFECYCLE_VERSION = "are.research-storage-lifecycle/v1";
const check = (ok, reason) => {if (!ok) throw Error(reason);};
const hashBytes = bytes => createHash("sha256").update(bytes).digest("hex");
const canonicalBinding = sha => ({cycle_ref: "storage:shared-content-v1", cycle_definition_digest: digest({schema: RESEARCH_STORAGE_LIFECYCLE_VERSION}),
  role: "storage:shared-content", provenance_refs: [`sha256:${sha}`], claim_ceiling: "Content identity only; consumer provenance is in separate storage references."});

function safeDirectory(path) {
  // The root is host configured. Fail on symlinks in its entire existing ancestry.
  for (let p = path; ; p = dirname(p)) {
    try {const stat=lstatSync(p);check(stat.isDirectory() && !stat.isSymbolicLink(), "storage.root-unsafe");}
    catch(e) {if(e.code!=="ENOENT") throw e;}
    if (p === dirname(p)) break;
  }
  mkdirSync(path, {recursive: true, mode: 0o700});
  check(realpathSync(path) === path, "storage.root-unsafe");
}

/** Opt-in small-artifact facade. This index owns storage mechanics, not cycle or
 * evidence authority. The existing kernel remains the sole durable artifact owner.
 * Host callbacks must be synchronous and private to the adapter, not caller JSON.
 */
export function createResearchStorageLifecycle({root, kernel, resolve_requirement, verify_workspace_owner,
  verify_workspace_inactive, resolve_workspace_requirements, limits, now = Date.now, fault_injector = () => {},
  allow_opaque_workspace_symlinks = false} = {}) {
  check(typeof allow_opaque_workspace_symlinks === "boolean","storage.symlink-mode-invalid");
  check(typeof root === "string" && root.length > 0 && resolve(root) !== parse(resolve(root)).root, "storage.root-required");
  check(kernel && typeof kernel.putArtifact === "function" && typeof kernel.readArtifact === "function"
    && typeof kernel.paths?.root === "string", "storage.kernel-required");
  check([resolve_requirement, verify_workspace_owner, verify_workspace_inactive, resolve_workspace_requirements, now, fault_injector].every(f => typeof f === "function"), "storage.host-resolvers-required");
  const keys = ["durable_bytes", "scratch_bytes", "metadata_bytes", "maximum_artifact_bytes", "minimum_free_bytes", "maximum_records"];
  check(limits && Object.keys(limits).length === keys.length && keys.every(k => storageBytes(limits[k]))
    && limits.maximum_artifact_bytes > 0 && limits.maximum_artifact_bytes <= 1024 * 1024
    && limits.metadata_bytes >= 32 * 1024 && limits.maximum_records > 0, "storage.limits-invalid");
  const home = resolve(root), scratch = join(home, "scratch"), dbPath = join(home, "storage-state.sqlite");
  safeDirectory(home); safeDirectory(scratch);
  for (const path of [dbPath,`${dbPath}-journal`,`${dbPath}-wal`,`${dbPath}-shm`]) {
    try {const stat=lstatSync(path);check(stat.isFile() && !stat.isSymbolicLink(),"storage.index-unsafe");}
    catch(e) {if(e.code!=="ENOENT") throw e;}
  }
  const db = new DatabaseSync(dbPath);
  // Preserve old default configuration identities. Opt-in requires its own
  // exact configuration binding and cannot reopen a strict index silently.
  const configurationDigest=digest({limits,kernel_root:resolve(kernel.paths.root),
    ...(allow_opaque_workspace_symlinks?{workspace_symlinks:"opaque-no-follow"}:{})});
  try {
    db.exec("PRAGMA busy_timeout=1000; PRAGMA synchronous=FULL; PRAGMA journal_mode=DELETE;");
    db.exec("CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);");
    db.prepare("INSERT OR IGNORE INTO state VALUES (1, ?)").run(canonicalJson({schema_version: RESEARCH_STORAGE_LIFECYCLE_VERSION,
      configuration_digest:configurationDigest,generation:0,durable_bytes:0,scratch_high_water_bytes:0,objects:{},commands:{},leases:{}}));
    const initial=JSON.parse(db.prepare("SELECT value FROM state WHERE id=1").get().value);
    check(initial.configuration_digest===configurationDigest,"storage.configuration-conflict");
    const pageSize=Number(db.prepare("PRAGMA page_size").get().page_size);
    db.exec(`PRAGMA max_page_count=${Math.floor(limits.metadata_bytes/pageSize)};`);
  } catch(e) {db.close();throw e;}
  let closed = false;
  const get = () => {
    const s = JSON.parse(db.prepare("SELECT value FROM state WHERE id=1").get().value);
    check(s.schema_version === RESEARCH_STORAGE_LIFECYCLE_VERSION && storageBytes(s.generation)
      && s.configuration_digest===configurationDigest
      && storageBytes(s.durable_bytes) && storageBytes(s.scratch_high_water_bytes)
      && [s.objects, s.commands, s.leases].every(x => x && typeof x === "object" && !Array.isArray(x)), "storage.index-invalid");
    check(Object.entries(s.objects).every(([sha,n])=>storageHash(sha) && storageBytes(n))
      && Object.values(s.objects).reduce((sum,n)=>sum+n,0)===s.durable_bytes
      && s.durable_bytes<=limits.durable_bytes,"storage.index-accounting-invalid");
    return s;
  };
  const save = s => {
    s.generation++;
    const value = canonicalJson(s);
    check(Buffer.byteLength(value) <= limits.metadata_bytes / 2, "storage.metadata-budget-exceeded");
    check(Object.keys(s.commands).length + Object.keys(s.leases).length <= limits.maximum_records, "storage.record-budget-exceeded");
    db.prepare("UPDATE state SET value=? WHERE id=1").run(value);
  };
  function transaction(fn) {
    check(!closed, "storage.closed");
    db.exec("BEGIN IMMEDIATE");
    try {const value = fn(get()); db.exec("COMMIT"); return deepFreeze(value);}
    catch (e) {db.exec("ROLLBACK"); throw e;}
  }
  const owner = l => verify_workspace_owner({producer_ref:l.producer_ref, consumer_ref:l.consumer_ref}) === true;
  const inactive = l => verify_workspace_inactive({lease_id:l.lease_id, producer_ref:l.producer_ref, consumer_ref:l.consumer_ref}) === true;
  const leasePath = l => join(scratch, digest(l.lease_id));
  function validLease(s, lease_id) {
    const l = s.leases[digest(lease_id)];
    check(l && l.lease_id === lease_id, "storage.lease-not-found");
    return l;
  }
  function workspaceTreeBytes(path,workspaceRoot=true) {
    // existsSync follows links and incorrectly hides dangling link entries.
    let stat;
    try {stat=lstatSync(path);}catch(e){if(e.code==="ENOENT")return 0;throw e;}
    if(stat.isSymbolicLink()) {
      check(allow_opaque_workspace_symlinks && !workspaceRoot,"storage.workspace-symlink");
      return stat.size; // Count only the owned directory entry, never its target.
    }
    if (stat.isFile()) return stat.size;
    check(stat.isDirectory(), "storage.workspace-special-file");
    return readdirSync(path).reduce((n, name) => n + workspaceTreeBytes(join(path, name),false), 0);
  }
  const snapshot = s => ({schema_version: RESEARCH_STORAGE_LIFECYCLE_VERSION, generation:s.generation,
    durable_bytes:s.durable_bytes, managed_object_count:Object.keys(s.objects).length,
    command_count:Object.keys(s.commands).length, scratch_reserved_bytes:Object.values(s.leases)
      .filter(l => l.state !== "released").reduce((n,l) => n+l.reserved_bytes,0),
    scratch_high_water_bytes:s.scratch_high_water_bytes, leases:structuredClone(Object.values(s.leases)), authority_effect:"none"});
  function decision(descriptor) {
    check(verifyResearchStorageDescriptor(descriptor), "storage.descriptor-invalid-or-prohibited");
    const requirement = resolve_requirement(structuredClone(descriptor));
    return requirement;
  }
  function readExisting(descriptor) {
    if (!storageHash(descriptor.expected_sha256)) return null;
    const r = kernel.readArtifact({artifact_ref:`sha256:${descriptor.expected_sha256}`, maximum_bytes:limits.maximum_artifact_bytes});
    return r.ok ? r.value.identity : null;
  }
  function checkedBytes(produce_bytes, descriptor) {
    check(typeof produce_bytes === "function", "storage.producer-required");
    const bytes = produce_bytes();
    check(Buffer.isBuffer(bytes) && bytes.length === descriptor.expected_bytes, "storage.payload-size-mismatch");
    check(descriptor.expected_sha256 === null || hashBytes(bytes) === descriptor.expected_sha256, "storage.payload-hash-mismatch");
    return bytes;
  }
  function stored(bytes, media_type) {
    const sha = hashBytes(bytes), already = kernel.readArtifact({artifact_ref:`sha256:${sha}`,maximum_bytes:limits.maximum_artifact_bytes});
    if (already.ok) return already.value.identity; // Preserve old semantic bindings; never rewrite them.
    const r = kernel.putArtifact({bytes,media_type,semantic_binding:canonicalBinding(sha)});
    check(r.ok, `storage.kernel-write-rejected:${r.reason_codes?.join(",")}`);
    return r.value;
  }
  const api = {
    version: RESEARCH_STORAGE_LIFECYCLE_VERSION,
    readCommand({command_id} = {}) {
      check(storageIdentifier(command_id), "storage.command-id-invalid");
      return transaction(s => {
        const c = s.commands[digest(command_id)];
        if (!c) return {state:"absent",command_id,authority_effect:"none"};
        if (c.state === "completed") check(
          kernel.readArtifact({artifact_ref:c.artifact_ref,maximum_bytes:limits.maximum_artifact_bytes}).ok
          && kernel.readArtifact({artifact_ref:c.reference_ref,maximum_bytes:limits.maximum_artifact_bytes}).ok,
          "storage.replay-artifact-unavailable");
        // Reference JSON and private payload bytes are not an index projection.
        const {reference_json, ...projection} = c;
        return {...projection,authority_effect:"none"};
      });
    },
    assess(descriptor) {
      return transaction(s => assessResearchStorage({descriptor, requirement:decision(descriptor),existing:readExisting(descriptor),
        available_bytes:Math.max(0,limits.durable_bytes-s.durable_bytes),maximum_artifact_bytes:limits.maximum_artifact_bytes}));
    },
    persist({command_id, descriptor, produce_bytes} = {}) {
      check(storageIdentifier(command_id), "storage.command-id-invalid");
      check(verifyResearchStorageDescriptor(descriptor),"storage.descriptor-invalid-or-prohibited");
      descriptor=deepFreeze(structuredClone(descriptor));
      const prepared = transaction(s => {
        const key = digest(command_id), inputDigest = digest({command_id, descriptor});
        const previous = s.commands[key];
        if (previous) {
          check(previous.input_digest === inputDigest, "storage.command-conflict");
          if (previous.state === "pending") return {...previous,authority_effect:"none"};
          // Even a replay may not falsely report success after artifact loss.
          check(kernel.readArtifact({artifact_ref:previous.artifact_ref,maximum_bytes:limits.maximum_artifact_bytes}).ok
            && kernel.readArtifact({artifact_ref:previous.reference_ref,maximum_bytes:limits.maximum_artifact_bytes}).ok, "storage.replay-artifact-unavailable");
          return {...previous, disposition:"replayed",authority_effect:"none"};
        }
        const requirement = decision(descriptor), existing = readExisting(descriptor);
        const policy = assessResearchStorage({descriptor,requirement,existing,available_bytes:Math.max(0,limits.durable_bytes-s.durable_bytes),maximum_artifact_bytes:limits.maximum_artifact_bytes});
        if (["reject","temporary"].includes(policy.decision)) return policy; // Payload callback is not called.
        const referenceBytes = Buffer.from(canonicalJson({schema_version:"are.research-storage-reference/v1",command_id,
          input_digest:inputDigest, artifact_ref:`sha256:${descriptor.expected_sha256}`, ...policy.binding, authority_effect:"none"}));
        check(referenceBytes.length <= limits.maximum_artifact_bytes, "storage.reference-too-large");
        const referenceSha = hashBytes(referenceBytes);
        const payloadCharge = Object.hasOwn(s.objects,descriptor.expected_sha256) ? 0 : descriptor.expected_bytes;
        const referenceCharge = Object.hasOwn(s.objects,referenceSha) ? 0 : referenceBytes.length;
        check(s.durable_bytes + payloadCharge + referenceCharge <= limits.durable_bytes, "storage.durable-budget-exceeded");
        const capacity=statfsSync(kernel.paths.root,{bigint:true});
        check(capacity.bavail*capacity.bsize>=BigInt(limits.minimum_free_bytes)+BigInt(payloadCharge+referenceCharge),"storage.free-space-insufficient");
        // Commit the intent and byte reservation before touching the artifact owner.
        // Failed writes stay accounted for; unknown orphan bytes cannot evade quotas.
        check(Object.keys(s.commands).length+Object.keys(s.leases).length < limits.maximum_records, "storage.record-budget-exceeded");
        const record = {command_id,input_digest:inputDigest,artifact_ref:`sha256:${descriptor.expected_sha256}`,
          reference_ref:`sha256:${referenceSha}`,producer_ref:descriptor.producer_ref,consumer_ref:descriptor.consumer_ref,requirement_ref:descriptor.requirement_ref,
          disposition:policy.decision,state:"pending",reference_json:referenceBytes.toString("utf8")};
        s.commands[key] = record;
        s.objects[descriptor.expected_sha256] = descriptor.expected_bytes;
        s.objects[referenceSha] = referenceBytes.length;
        s.durable_bytes += payloadCharge+referenceCharge;
        save(s);
        return {...record,authority_effect:"none"};
      });
      if (prepared.state !== "pending") return prepared;
      fault_injector("after-persistence-intent");
      return transaction(s => {
        const record=s.commands[digest(command_id)];
        if (record.state === "completed") return {...record,disposition:"replayed",authority_effect:"none"};
        const requirement=decision(descriptor),existing=readExisting(descriptor);
        const policy=assessResearchStorage({descriptor,requirement,existing,available_bytes:descriptor.expected_bytes,maximum_artifact_bytes:limits.maximum_artifact_bytes});
        check(["reuse","persist"].includes(policy.decision),"storage.pending-requirement-unresolved");
        const referenceBytes=Buffer.from(record.reference_json);
        const expectedReference=Buffer.from(canonicalJson({schema_version:"are.research-storage-reference/v1",command_id,
          input_digest:record.input_digest,artifact_ref:record.artifact_ref,...policy.binding,authority_effect:"none"}));
        check(referenceBytes.equals(expectedReference),"storage.pending-requirement-changed");
        const identity = existing ?? stored(checkedBytes(produce_bytes, descriptor), "application/octet-stream");
        check(identity.sha256 === descriptor.expected_sha256 && identity.byte_length === descriptor.expected_bytes, "storage.identity-mismatch");
        fault_injector("after-payload");
        stored(referenceBytes, "application/json");
        fault_injector("after-reference");
        record.state="completed";delete record.reference_json;save(s);
        return {...record,disposition:policy.decision,authority_effect:"none"};
      });
    },
    reserveWorkspace({lease_id,producer_ref,consumer_ref,reserved_bytes,expires_at} = {}) {
      check([lease_id,producer_ref,consumer_ref].every(storageIdentifier) && storageBytes(reserved_bytes)
        && Number.isSafeInteger(expires_at), "storage.lease-invalid");
      return transaction(s => {
        const key=digest(lease_id), request={lease_id,producer_ref,consumer_ref,reserved_bytes,expires_at};
        if (s.leases[key]) {check(s.leases[key].request_digest===digest(request),"storage.lease-conflict");return s.leases[key];}
        check(expires_at>now(),"storage.lease-expired");
        const l={...request,request_digest:digest(request),state:"active",written_bytes:0,required_commands:[],settlement_ref:null};
        check(owner(l),"storage.workspace-owner-unverified");
        const reserved=Object.values(s.leases).filter(x=>x.state!=="released").reduce((n,x)=>n+x.reserved_bytes,0);
        check(reserved+reserved_bytes<=limits.scratch_bytes,"storage.scratch-budget-exceeded");
        const fs=statfsSync(home,{bigint:true});
        check(fs.bavail*fs.bsize>=BigInt(limits.minimum_free_bytes)+BigInt(reserved+reserved_bytes),"storage.free-space-insufficient");
        s.leases[key]=l; save(s);
        safeDirectory(leasePath(l));
        return l;
      });
    },
    writeTemporary({lease_id,entry_id,descriptor,produce_bytes} = {}) {
      check(storageIdentifier(entry_id),"storage.entry-id-invalid");
      check(verifyResearchStorageDescriptor(descriptor),"storage.descriptor-invalid-or-prohibited");
      descriptor=deepFreeze(structuredClone(descriptor));
      return transaction(s => {
        const requirement=decision(descriptor);
        const policy=assessResearchStorage({descriptor,requirement,available_bytes:Math.max(0,limits.durable_bytes-s.durable_bytes),maximum_artifact_bytes:limits.maximum_artifact_bytes});
        check(policy.decision==="temporary","storage.temporary-only");
        const l=validLease(s,lease_id);
        check(l.state==="active" && l.expires_at>now() && owner(l) && l.producer_ref===descriptor.producer_ref
          && l.consumer_ref===descriptor.consumer_ref,"storage.lease-not-active");
        const path=join(leasePath(l),digest(entry_id));
        const actual=workspaceTreeBytes(leasePath(l));
        let priorStat;
        try {priorStat=lstatSync(path);}catch(e){if(e.code!=="ENOENT")throw e;}
        if(priorStat)check(priorStat.isFile() && !priorStat.isSymbolicLink(),"storage.temporary-entry-unsafe");
        const prior=existsSync(path) ? lstatSync(path).size : 0;
        check(actual-prior+descriptor.expected_bytes<=l.reserved_bytes,"storage.scratch-reservation-exceeded");
        const bytes=checkedBytes(produce_bytes,descriptor);
        if (existsSync(path)) {check(readFileSync(path).equals(bytes),"storage.temporary-entry-conflict");}
        else writeFileSync(path,bytes,{flag:"wx",mode:0o600});
        l.written_bytes=workspaceTreeBytes(leasePath(l));
        s.scratch_high_water_bytes=Math.max(s.scratch_high_water_bytes,Object.values(s.leases).filter(x=>x.state!=="released").reduce((n,x)=>n+x.written_bytes,0));
        save(s); return {decision:"temporary",byte_length:bytes.length,entry_ref:digest(entry_id),authority_effect:"none"};
      });
    },
    settleWorkspace({lease_id,required_commands = []} = {}) {
      check(Array.isArray(required_commands) && required_commands.length<=limits.maximum_records && required_commands.every(storageIdentifier)
        && new Set(required_commands).size===required_commands.length,"storage.settlement-invalid");
      const expected=[...required_commands].sort();
      function verifyOutputs(s,l) {
        const required=resolve_workspace_requirements({lease_id:l.lease_id,producer_ref:l.producer_ref,consumer_ref:l.consumer_ref});
        check(Array.isArray(required) && required.every(storageIdentifier) && new Set(required).size===required.length
          && canonicalJson([...required].sort())===canonicalJson(expected),"storage.host-settlement-requirements-mismatch");
        for (const command of expected) {
          const c=s.commands[digest(command)];
          check(c && c.state==="completed" && c.consumer_ref===l.consumer_ref && c.producer_ref===l.producer_ref
            && kernel.readArtifact({artifact_ref:c.artifact_ref,maximum_bytes:limits.maximum_artifact_bytes}).ok
            && kernel.readArtifact({artifact_ref:c.reference_ref,maximum_bytes:limits.maximum_artifact_bytes}).ok,"storage.required-output-unsettled");
        }
      }
      const receiptFor=(s,l)=>Buffer.from(canonicalJson({schema_version:"are.research-storage-settlement/v1",lease_id:l.lease_id,
        consumer_ref:l.consumer_ref,required_reference_refs:l.required_commands.map(c=>s.commands[digest(c)].reference_ref),authority_effect:"none"}));
      // Commit the intent before removal; a crash leaves a diagnosable settlement.
      transaction(s => {
        const l=validLease(s,lease_id);
        if (l.state!=="active") {check(canonicalJson(l.required_commands)===canonicalJson(expected),"storage.settlement-conflict");return l;}
        check(inactive(l),"storage.workspace-still-active-or-unknown");
        verifyOutputs(s,l);
        l.required_commands=expected;
        const receiptBytes=receiptFor(s,l),sha=hashBytes(receiptBytes);
        const charge=Object.hasOwn(s.objects,sha) ? 0 : receiptBytes.length;
        check(receiptBytes.length<=limits.maximum_artifact_bytes && s.durable_bytes+charge<=limits.durable_bytes,"storage.settlement-budget-exceeded");
        l.settlement_ref=`sha256:${sha}`;s.objects[sha]=receiptBytes.length;s.durable_bytes+=charge;
        l.state="settling"; save(s); return l;
      });
      fault_injector("after-settlement-intent");
      return transaction(s => {
        const l=validLease(s,lease_id);
        if (l.state==="released") return l;
        check(l.state==="settling" && inactive(l),"storage.workspace-still-active-or-unknown");
        verifyOutputs(s,l);
        workspaceTreeBytes(leasePath(l)); // Opaque links are counted only under explicit opt-in; no target traversal.
        const receiptBytes=receiptFor(s,l),sha=hashBytes(receiptBytes);
        check(l.settlement_ref===`sha256:${sha}` && s.objects[sha]===receiptBytes.length,"storage.settlement-reservation-invalid");
        // This proves outputs settled, not removal completed. Index state records removal outcome.
        stored(receiptBytes,"application/json");
        const target=leasePath(l);
        check(dirname(target)===scratch && /^[a-f0-9]{64}$/.test(target.slice(scratch.length+1)),"storage.workspace-path-unsafe");
        safeDirectory(home); safeDirectory(scratch);
        rmSync(target,{recursive:true,force:true});
        fault_injector("after-workspace-removal");
        l.state="released";l.written_bytes=0;save(s);return l;
      });
    },
    diagnose() {
      return transaction(s => ({...snapshot(s),recovery_required:Object.values(s.leases).filter(l=>l.state==="settling").map(l=>l.lease_id),
        pending_commands:Object.values(s.commands).filter(c=>c.state==="pending").map(c=>c.command_id),
        expired_active:Object.values(s.leases).filter(l=>l.state==="active" && l.expires_at<=now()).map(l=>l.lease_id)}));
    },
    recover() {
      // Expired active leases stay active. Only existing settlement intents resume.
      const pending=api.diagnose().recovery_required;
      const results=pending.map(lease_id=>{try {
        const l=api.diagnose().leases.find(x=>x.lease_id===lease_id);
        return {lease_id,state:api.settleWorkspace({lease_id,required_commands:l.required_commands}).state};
      } catch(e) {return {lease_id,state:"held",reason:e.message};}});
      return deepFreeze({results,authority_effect:"none"});
    },
    close() {if (!closed) {db.close();closed=true;}},
  };
  return Object.freeze(api);
}
