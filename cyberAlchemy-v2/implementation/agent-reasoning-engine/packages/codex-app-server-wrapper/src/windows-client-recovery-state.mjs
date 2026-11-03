import {randomUUID,createHmac,timingSafeEqual} from "node:crypto";
import {spawnSync} from "node:child_process";
import {constants, closeSync, existsSync, fstatSync, fsyncSync, lstatSync, openSync, readSync, readFileSync, realpathSync, renameSync, unlinkSync, writeSync} from "node:fs";
import {hostname} from "node:os";
import {performance} from 'node:perf_hooks';
import {dirname, isAbsolute, join, resolve, sep} from "node:path";

import {digestValue, freezeResult, isRecord, nonEmptyString, sha256HexText,canonicalJson} from "./canonical.mjs";
import {backendProcessBirthRef} from './backend-process-birth.mjs';
import {PRIVATE_HISTORY_WRITER_SUCCESS_SCHEMA,validHistorySettlementKey,validPrivateHistoryWriterSuccess}
  from './private-history-writer-success.mjs';
import {GATEWAY_CONNECTED_SCHEMA,isOwnedHeldQuarantine,isHeldQuarantineBindingOwnedBy,
  isHeldReconnectBasisOwnedBy, heldReconnectBasisInputs, isHeldReconnectCommitOwnedBy,
  isHeldReconnectDeliveryOwnedBy, isHeldReconnectAcknowledgementOwnedBy, isHeldControllerAdoptionOwnedBy,
  isNormalRecoveryPreparationOwnedBy, isNormalRecoveryAdmissionOwnedBy,
  isPrivateRootJournalGateway, beginPrivateRootJournalWrite, completePrivateRootJournalWrite,inspectOwnedGatewayCurrentFailure} from "./gateway.mjs";
import {OWNED_NATIVE_REFUSAL_CODES} from './owned-native-refusal-codes.mjs';
import {validHeldReconnectDelivery, heldReconnectReceiptMaterial, validHeldReconnectReceiptRequest,
  validHeldReconnectAcknowledgement} from './held-reconnect-transaction.mjs';
import {MAX_CLIENT_CONTINUATION_HANDOFFS, sealContinuationEntry, validClientContinuationEntry,
  stagedContinuationPacket as stagedPacket, retainedContinuationBinding} from './client-continuation-state.mjs';
import {CONTINUATION_PENDING_TURN_SCHEMA, CONTINUATION_ACCEPTED_TURN_SCHEMA,
  validContinuationDispatchReference, continuationProofMatches} from './prepared-continuation-contract.mjs';
import {ACKNOWLEDGED_RECOVERY_SCHEMA,ACK_PREPARED_ACCEPTED_TURN_SCHEMA,ACK_CONTINUATION_ACCEPTED_TURN_SCHEMA,
  nativeAcknowledgementMatches,validPendingAcknowledgement} from './native-acknowledgement-contract.mjs';
import {RETIRING_RECOVERY_SCHEMA, MAX_RETIRED_TURN_RECEIPTS, validTurnRetirement,
  validUnconsumedRetirementIntent, materializeTurnRetirement} from './no-dispatch-retirement.mjs';
import {turnRejectionMatches, validTurnRejectionProof} from './turn-rejection-proof.mjs';
import {materializePrivateHistoryCoverage} from './private-history-coverage.mjs';
import {ORIGIN_ASSOCIATED_RECOVERY_SCHEMA,plainOriginData,materializePrivateOriginAssociation,
  inheritPrivateOriginAssociation,validPrivateOriginAssociations} from './private-origin-association.mjs';
import {QUALIFIED_HISTORY_RECOVERY_SCHEMA,materializePrivateHistoryQualification,validPrivateHistoryQualifications}
  from './private-history-qualification.mjs';
import {historyBatchOwnedBy,historyReservationOwnedBy,isOwnedHostedHistoryOwner} from './hosted-history-owner-capability.mjs';
import {recoveryHistoryReservationQuery,recoveryHistoryReservationMatches} from './recovery-history-reservation.mjs';
import {recoveryHistoryConfirmationMatches} from './recovery-history-confirmation.mjs';
import {HISTORY_RELEASE_REQUEST_SCHEMA,validHistoryReleaseRequest} from './recovery-history-release.mjs';
import {RECOVERED_OWNER_ADMISSION_SCHEMA,validRecoveredOwnerAdmission} from './recovered-owner-admission.mjs';
const privateRecordStringify = JSON.stringify;
import {validPrivateRootFrontier} from './private-root-frontier.mjs';
import {validEmptyThreadResumeParams} from './empty-thread-retention.mjs';
import {validTerminalThreadResumeParams} from './terminal-thread-resume.mjs';

const ownedHistoryCoverageCaptures=new WeakSet();
const ownedRecoveryStates=new WeakSet(),historyCoverageOwners=new WeakMap(),qualificationOperations=new WeakMap(),qualificationCommits=new WeakMap();
const heldQuarantinePrivateOwners=new WeakMap();
const heldReconnectOperations = new WeakMap();
const privateRootWriteOperations = new WeakMap();
const privateOwnerFailures=new WeakMap(),privateOwnerRefusals=new Set(OWNED_NATIVE_REFUSAL_CODES);
export const inspectOwnedPrivateCurrentFailure=error=>error!==null&&typeof error==='object'?privateOwnerFailures.get(error)??null:null;
export function privateRootWriteOperationInputs(operation, gateway) {
  const owned = privateRootWriteOperations.get(operation);
  if (!owned || owned.gateway !== gateway || !ownedRecoveryStates.has(owned.state))
    throw Error('windows-client.private-root-operation-unverified');
  return owned.read();
}
export const isHeldReconnectOperationOwnedBy = (operation, state) => heldReconnectOperations.get(operation) === state
  && ownedRecoveryStates.has(state);
export const isHeldQuarantinePrivateOwnedBy=(state,quarantine)=>ownedRecoveryStates.has(state)
  && isOwnedHeldQuarantine(quarantine) && heldQuarantinePrivateOwners.get(state)===quarantine;
export const isOwnedHistoryCoverageCapture=value=>ownedHistoryCoverageCaptures.has(value);
export const isOwnedRecoveryState=value=>ownedRecoveryStates.has(value);
export const isHistoryCoverageOwnedBy=(capture,state)=>ownedHistoryCoverageCaptures.has(capture) && historyCoverageOwners.get(capture)===state;
export const isHistoryQualificationOwnedBy=(operation,state)=>qualificationOperations.has(operation) && qualificationOperations.get(operation)===state;
export const isOwnedHistoryQualificationCommit=value=>qualificationCommits.has(value);
export const isHistoryQualificationCommitOwnedBy=(value,state)=>qualificationCommits.has(value) && qualificationCommits.get(value)===state;

export const WINDOWS_CLIENT_RECOVERY_SCHEMA = "are.codex-windows-client-recovery/v8";
const CONTINUATION_RECOVERY_SCHEMA = "are.codex-windows-client-recovery/v7";
const STEER_RECOVERY_SCHEMA = "are.codex-windows-client-recovery/v6";
const LEGACY_RECOVERY_SCHEMA = "are.codex-windows-client-recovery/v1";
const PRIOR_RECOVERY_SCHEMA = "are.codex-windows-client-recovery/v2";
const SINGLE_RECEIPT_RECOVERY_SCHEMA = "are.codex-windows-client-recovery/v3";
const MULTI_RECEIPT_RECOVERY_SCHEMA = "are.codex-windows-client-recovery/v4";
const HOSTED_BINDING_RECOVERY_SCHEMA = "are.codex-windows-client-recovery/v5";
const HOSTED_THREAD_BINDING_SCHEMA = "are.codex-hosted-effect-thread-binding/v1";
const PENDING_TURN_SCHEMA = "are.codex-client-pending-turn/v1";
const BOUND_PENDING_TURN_SCHEMA = "are.codex-client-pending-turn/v2";
export const PREPARED_PENDING_TURN_SCHEMA = "are.codex-client-pending-turn/v3";
const PENDING_STEER_SCHEMA = "are.codex-client-pending-steer/v1";
const ACCEPTED_TURN_SCHEMA = "are.codex-client-accepted-turn/v1";
const BOUND_ACCEPTED_TURN_SCHEMA = "are.codex-client-accepted-turn/v2";
export const PREPARED_ACCEPTED_TURN_SCHEMA = "are.codex-client-accepted-turn/v3";
const RECOVERED_TURN_SCHEMA = "are.codex-client-recovered-turn/v1";
const GATEWAY_TURN_RECOVERY_SCHEMA = "are.gateway-turn-recovery/v1";
const LOCK_SCHEMA = "are.codex-windows-client-recovery-lock/v1";
const SEALED_SCHEMA = "are.codex-windows-client-recovery-sealed/v1";
const MAX_BYTES = 256 * 1024;
// Pure bounded encoding, not an owner/proof/admission constructor. Count exact
// JSON UTF8 before allocating the complete encoding; mutable aliases can grow
// independently of the already bounded physical file. No adjustable wire limit.
export function boundedPrivateRecordEncoding(value) {
  if (JSON.stringify !== privateRecordStringify
    || Object.getOwnPropertyDescriptor(Object.prototype, 'toJSON')
    || Object.getOwnPropertyDescriptor(Array.prototype, 'toJSON') || !plainOriginData(value))
    throw Error('windows-client.held-quarantine-private-owner-drift');
  let size=1; // Existing private-file trailing newline.
  const add=n=>{size+=n;if(size>MAX_BYTES)throw Error('windows-client.held-quarantine-private-owner-drift');};
  const quoted=text=>{
    add(2);
    for(let i=0;i<text.length;i++) {
      const c=text.charCodeAt(i);
      if(c===34 || c===92)add(2);
      else if(c<32)add([8,9,10,12,13].includes(c)?2:6);
      else if(c>=0xd800 && c<=0xdbff && i+1<text.length
        && text.charCodeAt(i+1)>=0xdc00 && text.charCodeAt(i+1)<=0xdfff){add(4);i++;}
      else if(c>=0xd800 && c<=0xdfff)add(6);
      else add(c<128?1:c<2048?2:3);
    }
  };
  const visit=node=>{
    if(node===null){add(4);return;}
    if(typeof node==='string'){quoted(node);return;}
    if(typeof node==='boolean'){add(node?4:5);return;}
    if(typeof node==='number'){add(String(node).length);return;}
    add(2);
    if(Array.isArray(node)){
      for(let i=0;i<node.length;i++){if(i)add(1);visit(Object.getOwnPropertyDescriptor(node,String(i)).value);}
    }else{
      let first=true;
      for(const key of Reflect.ownKeys(node)){
        const field=Object.getOwnPropertyDescriptor(node,key);if(!field.enumerable)continue;
        if(!first)add(1);first=false;quoted(key);add(1);visit(field.value);
      }
    }
  };
  visit(value);
  const encoded=privateRecordStringify(value)+'\n';
  if(Buffer.byteLength(encoded)!==size)throw Error('windows-client.held-quarantine-private-owner-drift');
  return encoded;
}
const MAX_SEALED_BYTES = 512 * 1024;
const MAX_THREADS = 1024;
export const MAX_ACCEPTED_TURN_RECEIPTS = 256;
const DIGEST = /^[0-9a-f]{64}$/;
const WINDOWS_DPAPI_SCRIPT = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$data = [Convert]::FromBase64String([string]$request.data)
$entropy = [Convert]::FromBase64String([string]$request.entropy)
$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
if ($request.operation -eq 'protect') {
  $result = [Security.Cryptography.ProtectedData]::Protect($data, $entropy, $scope)
} elseif ($request.operation -eq 'unprotect') {
  $result = [Security.Cryptography.ProtectedData]::Unprotect($data, $entropy, $scope)
} else { throw 'Unsupported recovery protection operation.' }
[Console]::Out.Write([Convert]::ToBase64String($result))`;

function windowsProtection(operation, bytes, path) {
  const systemRoot = process.env.SystemRoot;
  if (!systemRoot) throw new Error("windows-client.recovery-native-windows-secret-store-unavailable");
  const powershell = join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const entropy = Buffer.from(`are.codex-windows-client-recovery/v1:${digestValue(resolve(path).toLowerCase())}`, "utf8");
  const input = JSON.stringify({operation, data: bytes.toString("base64"), entropy: entropy.toString("base64")});
  const command = Buffer.from(WINDOWS_DPAPI_SCRIPT, "utf16le").toString("base64");
  const result = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-EncodedCommand", command],
    {input, encoding: "utf8", windowsHide: true, timeout: 10_000, maxBuffer: 1024 * 1024});
  if (result.status !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(result.stdout?.trim() ?? "")) {
    throw new Error("windows-client.recovery-protection-failed");
  }
  const encoded = result.stdout.trim();
  const output = Buffer.from(encoded, "base64");
  if (output.toString("base64") !== encoded
    || output.length > (operation === "protect" ? MAX_SEALED_BYTES : MAX_BYTES)) {
    throw new Error("windows-client.recovery-protection-failed");
  }
  return output;
}

function windowsRecoveryParent(path) {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) throw new Error("windows-client.recovery-parent-unsafe");
  const parent = dirname(path);
  const stat = lstatSync(parent);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("windows-client.recovery-parent-unsafe");
  let actualParent;
  let actualLocal;
  try {
    actualParent = realpathSync(parent).toLowerCase();
    actualLocal = realpathSync(localAppData).toLowerCase();
  } catch { throw new Error("windows-client.recovery-parent-unsafe"); }
  if (!actualParent.startsWith(`${actualLocal}${sep}`)) throw new Error("windows-client.recovery-parent-unsafe");
}

function encodeRecord(path, record) {
  const plaintext = Buffer.from(`${JSON.stringify(record)}\n`, "utf8");
  if (plaintext.length > MAX_BYTES) throw new Error("windows-client.recovery-state-unsafe");
  if (process.platform !== "win32") return plaintext;
  const sealed = windowsProtection("protect", plaintext, path);
  return `${JSON.stringify({schema_version: SEALED_SCHEMA, protected_base64: sealed.toString("base64")})}\n`;
}

function decodeRecord(path, bytes) {
  if (process.platform !== "win32") return JSON.parse(bytes.toString("utf8"));
  let envelope;
  try { envelope = JSON.parse(bytes.toString("utf8")); }
  catch { throw new Error("windows-client.recovery-state-unreadable"); }
  if (!isRecord(envelope) || Object.keys(envelope).sort().join(",") !== "protected_base64,schema_version"
    || envelope.schema_version !== SEALED_SCHEMA || typeof envelope.protected_base64 !== "string"
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(envelope.protected_base64)) {
    throw new Error("windows-client.recovery-state-unsafe");
  }
  const sealed = Buffer.from(envelope.protected_base64, "base64");
  if (sealed.toString("base64") !== envelope.protected_base64 || sealed.length > MAX_SEALED_BYTES) {
    throw new Error("windows-client.recovery-state-unsafe");
  }
  return JSON.parse(windowsProtection("unprotect", sealed, path).toString("utf8"));
}

function validPromptAdmission(value) {
  return isRecord(value)
    && Object.keys(value).sort().join(',') === 'event_digest,model_entry_receipt_digest,native_turn_id,prepared_evidence_digest,status'
    && ['consumed', 'invalidated'].includes(value.status)
    && nonEmptyString(value.native_turn_id) && value.native_turn_id === value.native_turn_id.trim()
    && Buffer.byteLength(value.native_turn_id) <= 256
    && ['event_digest', 'model_entry_receipt_digest', 'prepared_evidence_digest']
      .every(key => typeof value[key] === 'string' && DIGEST.test(value[key]));
}

function validPromptCwd(value) {
  return typeof value === 'string' && isAbsolute(value) && resolve(value) === value
    && Buffer.byteLength(value) <= 4096;
}

function validPendingTurn(value, threadIds) {
  const continuation = value?.schema_version === CONTINUATION_PENDING_TURN_SCHEMA;
  const prepared = value?.schema_version === PREPARED_PENDING_TURN_SCHEMA;
  const bound = continuation || prepared || value?.schema_version === BOUND_PENDING_TURN_SCHEMA;
  return isRecord(value)
    && Object.keys(value).sort().join(",") === (continuation
      ? 'continuation_dispatch,created_at,cwd,request_binding_digest,request_key,schema_version,text_digest,thread_id'
      : prepared
      ? 'created_at,cwd,prompt_admission,request_binding_digest,request_key,schema_version,text_digest,thread_id'
      : bound
      ? "created_at,request_binding_digest,request_key,schema_version,text_digest,thread_id"
      : "created_at,request_key,schema_version,text_digest,thread_id")
    && [PENDING_TURN_SCHEMA, BOUND_PENDING_TURN_SCHEMA, PREPARED_PENDING_TURN_SCHEMA, CONTINUATION_PENDING_TURN_SCHEMA].includes(value.schema_version)
    && (!bound || typeof value.request_binding_digest === 'string' && DIGEST.test(value.request_binding_digest))
    && (!prepared || validPromptCwd(value.cwd)
      && (value.prompt_admission === null || validPromptAdmission(value.prompt_admission)))
    && (!continuation || validPromptCwd(value.cwd) && validContinuationDispatchReference(value.continuation_dispatch))
    && threadIds.includes(value.thread_id)
    && nonEmptyString(value.request_key) && value.request_key === value.request_key.trim()
    && Buffer.byteLength(value.request_key) <= 256
    && typeof value.text_digest === 'string' && DIGEST.test(value.text_digest)
    && nonEmptyString(value.created_at) && Number.isFinite(Date.parse(value.created_at));
}

function samePendingTurn(left, right) {
  return left?.schema_version === right?.schema_version && left?.thread_id === right?.thread_id
    && left?.request_key === right?.request_key && left?.text_digest === right?.text_digest
    && left?.created_at === right?.created_at
    && left?.request_binding_digest === right?.request_binding_digest && left?.cwd === right?.cwd
    && digestValue(left?.continuation_dispatch ?? null) === digestValue(right?.continuation_dispatch ?? null);
}

function validPendingSteer(value, threadIds, acceptedTurns) {
  return isRecord(value)
    && Object.keys(value).sort().join(",") === "created_at,request_key,schema_version,text_digest,thread_id,turn_id"
    && value.schema_version === PENDING_STEER_SCHEMA
    && threadIds.includes(value.thread_id)
    && acceptedTurns.some(entry => entry.thread_id === value.thread_id && entry.turn_id === value.turn_id)
    && nonEmptyString(value.turn_id) && value.turn_id === value.turn_id.trim()
    && Buffer.byteLength(value.turn_id) <= 256
    && typeof value.request_key === "string"
    && /^steer:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value.request_key)
    && DIGEST.test(value.text_digest ?? "")
    && nonEmptyString(value.created_at) && Number.isFinite(Date.parse(value.created_at));
}

function samePendingSteer(left, right) {
  return left?.schema_version === right?.schema_version && left?.thread_id === right?.thread_id
    && left?.turn_id === right?.turn_id && left?.request_key === right?.request_key
    && left?.text_digest === right?.text_digest && left?.created_at === right?.created_at;
}

function validGatewayTurnRecovery(value) {
  if (!isRecord(value)
    || Object.keys(value).sort().join(",") !== "authority_effect,host_observation_digest,receipt_digest,request_digest,request_key,schema_version,semantic_receipt_digest,thread_id,turn_id,turn_status"
    || value.schema_version !== GATEWAY_TURN_RECOVERY_SCHEMA || value.authority_effect !== "none"
    || !["completed", "interrupted", "failed"].includes(value.turn_status)
    || !nonEmptyString(value.thread_id) || value.thread_id !== value.thread_id.trim()
    || Buffer.byteLength(value.thread_id) > 256
    || !nonEmptyString(value.turn_id) || value.turn_id !== value.turn_id.trim()
    || Buffer.byteLength(value.turn_id) > 256
    || !nonEmptyString(value.request_key) || value.request_key !== value.request_key.trim()
    || Buffer.byteLength(value.request_key) > 256
    || !["request_digest", "host_observation_digest", "semantic_receipt_digest", "receipt_digest"]
      .every((key) => DIGEST.test(value[key] ?? ""))) return false;
  const {receipt_digest: receiptDigest, ...material} = value;
  return digestValue(material) === receiptDigest;
}

function validAcceptedTurn(value, threadIds) {
  if([ACK_PREPARED_ACCEPTED_TURN_SCHEMA,ACK_CONTINUATION_ACCEPTED_TURN_SCHEMA].includes(value?.schema_version)) {
    const {acknowledgement,...prior}=value;
    const initial=value.schema_version===ACK_PREPARED_ACCEPTED_TURN_SCHEMA;
    return nativeAcknowledgementMatches(acknowledgement,value) && acknowledgement.native_turn_id===value.turn_id
      && (!initial || acknowledgement.model_entry_receipt.receipt_digest===value.prompt_admission?.model_entry_receipt_digest)
      && validAcceptedTurn({...prior,schema_version:initial?PREPARED_ACCEPTED_TURN_SCHEMA:CONTINUATION_ACCEPTED_TURN_SCHEMA},threadIds);
  }
  if (value?.schema_version === CONTINUATION_ACCEPTED_TURN_SCHEMA) {
    const {cwd, continuation_dispatch, continuation_admission_digest, ...bound} = value;
    return Object.keys(value).sort().join(',') === 'accepted_at,continuation_admission_digest,continuation_dispatch,cwd,request_binding_digest,request_key,schema_version,text_digest,thread_id,turn_id'
      && validPromptCwd(cwd) && validContinuationDispatchReference(continuation_dispatch)
      && DIGEST.test(continuation_admission_digest ?? '')
      && validAcceptedTurn({...bound, schema_version: BOUND_ACCEPTED_TURN_SCHEMA}, threadIds);
  }
  if (value?.schema_version === PREPARED_ACCEPTED_TURN_SCHEMA) {
    const {cwd, prompt_admission, ...bound} = value;
    return Object.keys(value).sort().join(',') === 'accepted_at,cwd,prompt_admission,request_binding_digest,request_key,schema_version,text_digest,thread_id,turn_id'
      && validPromptCwd(cwd) && validPromptAdmission(prompt_admission)
      && typeof value.text_digest === 'string' && typeof value.request_binding_digest === 'string'
      && prompt_admission.native_turn_id === value.turn_id
      && validAcceptedTurn({...bound, schema_version: BOUND_ACCEPTED_TURN_SCHEMA}, threadIds);
  }
  if (value?.schema_version === BOUND_ACCEPTED_TURN_SCHEMA) {
    return isRecord(value)
      && Object.keys(value).sort().join(",") === "accepted_at,request_binding_digest,request_key,schema_version,text_digest,thread_id,turn_id"
      && threadIds.includes(value.thread_id) && nonEmptyString(value.turn_id)
      && value.turn_id === value.turn_id.trim() && Buffer.byteLength(value.turn_id) <= 256
      && nonEmptyString(value.request_key) && value.request_key === value.request_key.trim()
      && Buffer.byteLength(value.request_key) <= 256 && DIGEST.test(value.text_digest ?? "")
      && DIGEST.test(value.request_binding_digest ?? "")
      && nonEmptyString(value.accepted_at) && Number.isFinite(Date.parse(value.accepted_at));
  }
  if (value?.schema_version === RECOVERED_TURN_SCHEMA) {
    return isRecord(value)
      && Object.keys(value).sort().join(",") === "accepted_at,gateway_recovery,request_key,schema_version,text_digest,thread_id,turn_id"
      && threadIds.includes(value.thread_id) && nonEmptyString(value.turn_id)
      && value.turn_id === value.turn_id.trim() && Buffer.byteLength(value.turn_id) <= 256
      && nonEmptyString(value.request_key) && value.request_key === value.request_key.trim()
      && Buffer.byteLength(value.request_key) <= 256 && DIGEST.test(value.text_digest ?? "")
      && nonEmptyString(value.accepted_at) && Number.isFinite(Date.parse(value.accepted_at))
      && validGatewayTurnRecovery(value.gateway_recovery)
      && value.gateway_recovery.request_key === value.request_key
      && value.gateway_recovery.thread_id === value.thread_id
      && value.gateway_recovery.turn_id === value.turn_id;
  }
  return isRecord(value)
    && Object.keys(value).sort().join(",") === "accepted_at,request_key,schema_version,text_digest,thread_id,turn_id"
    && value.schema_version === ACCEPTED_TURN_SCHEMA
    && threadIds.includes(value.thread_id)
    && nonEmptyString(value.turn_id) && value.turn_id === value.turn_id.trim() && Buffer.byteLength(value.turn_id) <= 256
    && nonEmptyString(value.request_key) && value.request_key === value.request_key.trim()
    && Buffer.byteLength(value.request_key) <= 256 && DIGEST.test(value.text_digest ?? "")
    && nonEmptyString(value.accepted_at) && Number.isFinite(Date.parse(value.accepted_at));
}

function continuationRow(record, intent) {
  const reference = intent.continuation_dispatch;
  const entry = record.continuation_handoffs.find(item => item.thread_id === intent.thread_id
    && item.handoff.handoff_digest === reference?.handoff_digest);
  if (!entry?.reply) return null;
  try {
    const packet = stagedPacket(entry);
    return packet.input_digest === reference.input_digest && packet.entry_digest === reference.entry_digest
      && reference.semantic_binding_digest === retainedContinuationBinding(entry).binding_digest
      && packet.cwd === intent.cwd && packet.reply_sha256 === intent.text_digest ? entry : null;
  } catch {return null;}
}
function acceptedContinuationMatches(entry, accepted) {
  return [CONTINUATION_ACCEPTED_TURN_SCHEMA,ACK_CONTINUATION_ACCEPTED_TURN_SCHEMA].includes(accepted?.schema_version)
    && accepted.thread_id === entry.thread_id && accepted.turn_id === entry.admission?.native_turn_id
    && accepted.cwd === entry.reply?.cwd && accepted.text_digest === sha256HexText(entry.reply.raw_reply)
    && accepted.continuation_admission_digest === digestValue(entry.admission)
    && (accepted.schema_version!==ACK_CONTINUATION_ACCEPTED_TURN_SCHEMA
      || accepted.acknowledgement.model_entry_receipt.receipt_digest===entry.admission.dispatch_proof?.model_entry_receipt_digest)
    && continuationProofMatches(accepted.continuation_dispatch, entry.admission?.dispatch_proof, accepted.request_binding_digest);
}

function validHostedThreadBinding(value, threadIds) {
  return isRecord(value)
    && Object.keys(value).sort().join(",")
      === "cwd,host_user_agent,request_binding_digest,root_digest,schema_version,thread_id,tool_digest"
    && value.schema_version === HOSTED_THREAD_BINDING_SCHEMA
    && threadIds.includes(value.thread_id)
    && typeof value.cwd === "string" && isAbsolute(value.cwd)
    && Buffer.byteLength(value.cwd, "utf8") <= 4096
    && nonEmptyString(value.host_user_agent)
    && Buffer.byteLength(value.host_user_agent, "utf8") <= 256
    && ["request_binding_digest", "root_digest", "tool_digest"]
      .every(key => DIGEST.test(value[key] ?? ""));
}

function readPrivateRecord(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || (process.platform !== "win32" && (stat.mode & 0o077) !== 0)
    || stat.size > (process.platform === "win32" ? MAX_SEALED_BYTES : MAX_BYTES)) {
    throw new Error("windows-client.recovery-state-unsafe");
  }
  let record;
  try { record = decodeRecord(path, readFileSync(path)); }
  catch (error) {
    if (error?.message?.startsWith("windows-client.recovery-")) throw error;
    throw new Error("windows-client.recovery-state-unreadable");
  }
  return validatePrivateRecord(record);
}
function validatePrivateRecord(record) {
  const legacy = record?.schema_version === LEGACY_RECOVERY_SCHEMA;
  const prior = record?.schema_version === PRIOR_RECOVERY_SCHEMA;
  const singleReceipt = record?.schema_version === SINGLE_RECEIPT_RECOVERY_SCHEMA;
  const multiReceipt = record?.schema_version === MULTI_RECEIPT_RECOVERY_SCHEMA;
  const hostedBinding = record?.schema_version === HOSTED_BINDING_RECOVERY_SCHEMA;
  const steer = record?.schema_version === STEER_RECOVERY_SCHEMA;
  const continuation = record?.schema_version === CONTINUATION_RECOVERY_SCHEMA;
  const current = record?.schema_version === WINDOWS_CLIENT_RECOVERY_SCHEMA;
  const qualifiedHistory=record?.schema_version===QUALIFIED_HISTORY_RECOVERY_SCHEMA;
  const originAssociated = qualifiedHistory || record?.schema_version === ORIGIN_ASSOCIATED_RECOVERY_SCHEMA;
  const retiring = originAssociated || record?.schema_version === RETIRING_RECOVERY_SCHEMA;
  const acknowledged = retiring || record?.schema_version === ACKNOWLEDGED_RECOVERY_SCHEMA;
  const history = continuation || current || acknowledged;
  if (!isRecord(record) || (!legacy && !prior && !singleReceipt && !multiReceipt && !hostedBinding && !steer && !history)
    || Object.keys(record).sort().join(",") !== (legacy
      ? "consumer_id,record_digest,resume_token,resume_token_digest,schema_version,thread_ids"
      : prior ? "consumer_id,pending_turn,record_digest,resume_token,resume_token_digest,schema_version,thread_ids"
        : singleReceipt ? "consumer_id,last_turn_result,pending_turn,record_digest,resume_token,resume_token_digest,schema_version,thread_ids"
          : multiReceipt ? "accepted_turns,consumer_id,last_turn_result,pending_turn,record_digest,resume_token,resume_token_digest,schema_version,thread_ids"
            : hostedBinding
              ? "accepted_turns,consumer_id,last_turn_result,pending_turn,record_digest,resume_token,resume_token_digest,schema_version,thread_bindings,thread_ids"
              : steer ? "accepted_turns,consumer_id,last_turn_result,pending_steer,pending_turn,record_digest,resume_token,resume_token_digest,schema_version,thread_bindings,thread_ids"
                : qualifiedHistory ? "accepted_turns,consumer_id,continuation_handoffs,history_qualifications,last_turn_result,pending_acknowledgement,pending_steer,pending_turn,record_digest,resume_token,resume_token_digest,retired_turns,schema_version,source_origins,thread_bindings,thread_ids"
                : originAssociated ? "accepted_turns,consumer_id,continuation_handoffs,last_turn_result,pending_acknowledgement,pending_steer,pending_turn,record_digest,resume_token,resume_token_digest,retired_turns,schema_version,source_origins,thread_bindings,thread_ids"
                : retiring ? "accepted_turns,consumer_id,continuation_handoffs,last_turn_result,pending_acknowledgement,pending_steer,pending_turn,record_digest,resume_token,resume_token_digest,retired_turns,schema_version,thread_bindings,thread_ids"
                : acknowledged ? "accepted_turns,consumer_id,continuation_handoffs,last_turn_result,pending_acknowledgement,pending_steer,pending_turn,record_digest,resume_token,resume_token_digest,schema_version,thread_bindings,thread_ids"
                : "accepted_turns,consumer_id,continuation_handoffs,last_turn_result,pending_steer,pending_turn,record_digest,resume_token,resume_token_digest,schema_version,thread_bindings,thread_ids")
    || !nonEmptyString(record.consumer_id) || !nonEmptyString(record.resume_token)
    || record.resume_token.length > 256 || !Array.isArray(record.thread_ids)
    || record.thread_ids.length > MAX_THREADS || record.thread_ids.some((id) => !nonEmptyString(id) || id !== id.trim() || Buffer.byteLength(id) > 256)
    || new Set(record.thread_ids).size !== record.thread_ids.length
    || !DIGEST.test(record.resume_token_digest ?? "") || !DIGEST.test(record.record_digest ?? "")
    || (!legacy && record.pending_turn !== null && !validPendingTurn(record.pending_turn, record.thread_ids))
    || (!legacy && !prior && record.last_turn_result !== null && !validAcceptedTurn(record.last_turn_result, record.thread_ids))
    || (!legacy && !prior && !singleReceipt && (!Array.isArray(record.accepted_turns)
      || record.accepted_turns.length > MAX_ACCEPTED_TURN_RECEIPTS
      || record.accepted_turns.some((entry) => !validAcceptedTurn(entry, record.thread_ids))
      || new Set(record.accepted_turns.map((entry) => entry.request_key)).size !== record.accepted_turns.length
      || new Set(record.accepted_turns.map((entry) => entry.turn_id)).size !== record.accepted_turns.length
      || (record.pending_turn !== null && record.accepted_turns.length === MAX_ACCEPTED_TURN_RECEIPTS)
      || digestValue(record.accepted_turns.at(-1) ?? null) !== digestValue(record.last_turn_result)))
    || ((hostedBinding || steer || history) && (!Array.isArray(record.thread_bindings)
      || record.thread_bindings.length > MAX_THREADS
      || record.thread_bindings.some(binding => !validHostedThreadBinding(binding, record.thread_ids))
      || new Set(record.thread_bindings.map(binding => binding.thread_id)).size !== record.thread_bindings.length))
    || ((steer || history) && record.pending_steer !== null
      && !validPendingSteer(record.pending_steer, record.thread_ids, record.accepted_turns))
    || ((steer || history) && record.pending_turn !== null && record.pending_steer !== null)
    || (history && (!Array.isArray(record.continuation_handoffs)
      || record.continuation_handoffs.length > MAX_CLIENT_CONTINUATION_HANDOFFS
      || record.continuation_handoffs.some(entry => !validClientContinuationEntry(entry, record.thread_ids))
      || new Set(record.continuation_handoffs.map(entry => entry.handoff.handoff_digest)).size !== record.continuation_handoffs.length
      || new Set(record.continuation_handoffs.filter(entry => entry.status === 'active').map(entry => entry.thread_id)).size
        !== record.continuation_handoffs.filter(entry => entry.status === 'active').length
      || new Set(record.continuation_handoffs.filter(entry => entry.admission !== null)
        .map(entry => digestValue({thread: entry.thread_id, turn: entry.admission.native_turn_id}))).size
        !== record.continuation_handoffs.filter(entry => entry.admission !== null).length
      || record.continuation_handoffs.some(entry => entry.terminal?.successor_handoff_digest
        && !record.continuation_handoffs.some(next => next.thread_id === entry.thread_id
          && next.handoff.handoff_digest === entry.terminal.successor_handoff_digest))))
    || (!legacy && record.pending_turn && (singleReceipt
      ? record.pending_turn.request_key === record.last_turn_result?.request_key
      : !prior && record.accepted_turns.some((entry) => entry.request_key === record.pending_turn.request_key)))) {
    throw new Error("windows-client.recovery-state-invalid");
  }
  if (!current && !acknowledged && (record.pending_turn?.schema_version === CONTINUATION_PENDING_TURN_SCHEMA
    || record.accepted_turns?.some(entry => entry.schema_version === CONTINUATION_ACCEPTED_TURN_SCHEMA)
    || record.continuation_handoffs?.some(entry => entry.schema_version === 'are.client-continuation-entry/v2'))) {
    throw new Error('windows-client.recovery-continuation-schema-downgrade');
  }
  if(!acknowledged && record.accepted_turns?.some(entry=>[ACK_PREPARED_ACCEPTED_TURN_SCHEMA,ACK_CONTINUATION_ACCEPTED_TURN_SCHEMA].includes(entry.schema_version)))
    throw Error('windows-client.recovery-acknowledgement-schema-downgrade');
  if(acknowledged && record.pending_acknowledgement!==null &&
    (![PREPARED_PENDING_TURN_SCHEMA,CONTINUATION_PENDING_TURN_SCHEMA].includes(record.pending_turn?.schema_version)
      || !validPendingAcknowledgement(record.pending_acknowledgement,record.pending_turn)
      || record.accepted_turns.some(row=>row.turn_id===record.pending_acknowledgement.proof.native_turn_id)))
    throw Error('windows-client.recovery-acknowledgement-invalid');
  if(acknowledged && record.pending_acknowledgement) {
    const ack=record.pending_acknowledgement, pending=record.pending_turn;
    const own=pending.schema_version===CONTINUATION_PENDING_TURN_SCHEMA?continuationRow(record,pending):null;
    const admission=pending.prompt_admission??own?.admission;
    if(record.continuation_handoffs.some(row=>row!==own && row.admission?.native_turn_id===ack.proof.native_turn_id)
      || ack.status==='awaiting-admission' && admission && (admission.native_turn_id!==ack.proof.native_turn_id
        || (admission.model_entry_receipt_digest??admission.dispatch_proof?.model_entry_receipt_digest)!==ack.proof.model_entry_receipt.receipt_digest))
      throw Error('windows-client.recovery-acknowledgement-invalid');
  }
  if (retiring && (record.consumer_id !== 'codex:human-chat' || !Array.isArray(record.retired_turns)
    || record.retired_turns.length > MAX_RETIRED_TURN_RECEIPTS
    || record.retired_turns.some(row => !validTurnRetirement(row) || !validPendingTurn(row.intent, record.thread_ids)
      || row.intent.schema_version === CONTINUATION_PENDING_TURN_SCHEMA && !continuationRow(record, row.intent))
    || new Set(record.retired_turns.map(row => row.intent.request_key)).size !== record.retired_turns.length
    || record.retired_turns.some(row => row.intent.request_key === record.pending_turn?.request_key
      || record.accepted_turns.some(accepted => accepted.request_key === row.intent.request_key))))
    throw Error('windows-client.recovery-retirement-invalid');
  if(originAssociated && !validPrivateOriginAssociations(record))throw Error('windows-client.recovery-origin-association-invalid');
  if(qualifiedHistory && !validPrivateHistoryQualifications(record))throw Error('windows-client.recovery-history-qualification-invalid');
  const material = {...record};
  delete material.record_digest;
  if (digestValue(record.resume_token) !== record.resume_token_digest || digestValue(material) !== record.record_digest) {
    throw new Error("windows-client.recovery-state-digest-invalid");
  }
  if (history) {
    const initialAdmissions = [record.pending_turn, ...record.accepted_turns].filter(entry => entry?.prompt_admission);
    const identities = new Set(initialAdmissions.map(entry => digestValue({thread: entry.thread_id, turn: entry.prompt_admission.native_turn_id})));
    if (identities.size !== initialAdmissions.length
      || record.pending_turn?.prompt_admission && record.accepted_turns.some(entry => entry.turn_id === record.pending_turn.prompt_admission.native_turn_id)
      || record.continuation_handoffs.some(entry => entry.admission
        && identities.has(digestValue({thread: entry.thread_id, turn: entry.admission.native_turn_id})))) {
      throw new Error('windows-client.recovery-native-owner-collision');
    }
  }
  if (current || acknowledged) {
    const pending = record.pending_turn;
    if (pending?.schema_version === CONTINUATION_PENDING_TURN_SCHEMA && !continuationRow(record, pending))
      throw new Error('windows-client.recovery-continuation-link-invalid');
    for (const entry of record.continuation_handoffs.filter(item => item.schema_version === 'are.client-continuation-entry/v2')) {
      const proof = entry.admission.dispatch_proof, packet = stagedPacket(entry);
      if (proof.input_digest !== packet.input_digest || proof.entry_digest !== packet.entry_digest
        || proof.handoff_digest !== packet.continuation_context.handoff.handoff_digest
        || entry.terminal !== null && !record.accepted_turns.some(accepted => acceptedContinuationMatches(entry, accepted)))
        throw new Error('windows-client.recovery-continuation-link-invalid');
    }
    for (const accepted of record.accepted_turns.filter(item => [CONTINUATION_ACCEPTED_TURN_SCHEMA,ACK_CONTINUATION_ACCEPTED_TURN_SCHEMA].includes(item.schema_version))) {
      const entry = continuationRow(record, accepted);
      if (!entry || !acceptedContinuationMatches(entry, accepted))
        throw new Error('windows-client.recovery-continuation-link-invalid');
    }
  }
  return record;
}

function readLock(path) {
  let record;
  try { record = JSON.parse(readFileSync(path, "utf8")); }
  catch { throw new Error("windows-client.recovery-lock-unreadable"); }
  return validateLockRecord(record);
}
export function validateLockRecord(record) {
  if (!isRecord(record) || record.schema_version !== LOCK_SCHEMA || !nonEmptyString(record.path)
    || record.host_name !== hostname() || !Number.isSafeInteger(record.process_id) || record.process_id < 1
    || !nonEmptyString(record.nonce) || !DIGEST.test(record.lock_digest ?? "")) throw new Error("windows-client.recovery-lock-invalid");
  const material = {...record};
  delete material.lock_digest;
  if (digestValue(material) !== record.lock_digest) throw new Error("windows-client.recovery-lock-invalid");
  return record;
}

export const coverageFileIdentity=stat=>digestValue(Object.fromEntries(['dev','ino','size','mode','mtimeNs','ctimeNs'].map(key=>[key,String(stat[key])])));
export function readCoverageFile(path,maximum) {
  let descriptor;
  const identity=coverageFileIdentity;
  const valid=stat=>stat.isFile() && !stat.isSymbolicLink() && (Number(stat.mode)&0o077)===0
    && stat.size>=0n && stat.size<=BigInt(maximum);
  try {
    const before=lstatSync(path,{bigint:true});if(!valid(before))throw Error('unsafe');
    descriptor=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
    const opened=fstatSync(descriptor,{bigint:true});if(!valid(opened) || identity(opened)!==identity(before))throw Error('identity');
    const chunks=[],buffer=Buffer.alloc(4096);let total=0;const size=Number(opened.size);
    while(total<size){const read=readSync(descriptor,buffer,0,Math.min(buffer.length,size-total),null);
      if(read<1)throw Error('short');chunks.push(Buffer.from(buffer.subarray(0,read)));total+=read;}
    if(readSync(descriptor,buffer,0,1,null)!==0)throw Error('grew');
    const after=fstatSync(descriptor,{bigint:true}),named=lstatSync(path,{bigint:true});
    if(!valid(after) || !valid(named) || identity(after)!==identity(opened) || identity(named)!==identity(opened))throw Error('changed');
    return {bytes:Buffer.concat(chunks,total),identity:identity(opened),stat:opened,
      commit_identity:`${opened.dev}:${opened.ino}:${opened.size}:${opened.mode}`};
  }catch{throw Error('windows-client.history-coverage-file-unverified');}
  finally{if(descriptor!==undefined)closeSync(descriptor);}
}

function processMissing(pid) {
  try { process.kill(pid, 0); return false; }
  catch (error) { return error?.code === "ESRCH"; }
}

function acquireLock(path) {
  const lockPath = `${path}.writer.lock`;
  const marker = `${lockPath}.recovery.lock`;
  if (existsSync(marker)) throw new Error("windows-client.recovery-lock-interrupted");
  let descriptor;
  try { descriptor = openSync(lockPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600); }
  catch (error) {
    if (error?.code !== "EEXIST") throw new Error("windows-client.recovery-lock-create-failed");
    const old = readLock(lockPath);
    if (old.path !== path || !processMissing(old.process_id)) throw new Error("windows-client.recovery-lock-held");
    const recovery = openSync(marker, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
    try {
      const current = readLock(lockPath);
      if (current.lock_digest !== old.lock_digest || !processMissing(current.process_id)) throw new Error("windows-client.recovery-lock-held");
      unlinkSync(lockPath);
      descriptor = openSync(lockPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
    } finally {
      closeSync(recovery);
      unlinkSync(marker);
    }
  }
  const material = {schema_version: LOCK_SCHEMA, path, host_name: hostname(), process_id: process.pid, nonce: randomUUID()};
  const record = {...material, lock_digest: digestValue(material)};
  try { writeSync(descriptor, `${JSON.stringify(record)}\n`); fsyncSync(descriptor); }
  catch {
    closeSync(descriptor);
    unlinkSync(lockPath);
    throw new Error("windows-client.recovery-lock-write-failed");
  }
  return {lockPath, descriptor, record};
}

function writeState(path, record, expectedDigest, {commit_guard=null, observer=null, detailed_observer=false, write_phase_guard=null}={}) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  let descriptor, writtenIdentity = null;
  const stage=value=>{write_phase_guard?.(value, writtenIdentity); if(detailed_observer)observer?.(value);
    write_phase_guard?.(value, writtenIdentity);};
  try {
    stage('before-temp-open');
    descriptor = openSync(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
    stage('after-temp-open');
    const bytes=Buffer.from(encodeRecord(path,record));
    for(let offset=0;offset<bytes.length;) {
      const written=writeSync(descriptor,bytes,offset,bytes.length-offset);
      if(!Number.isSafeInteger(written) || written<1 || written>bytes.length-offset)
        throw Error('windows-client.recovery-write-incomplete');
      offset+=written;
    }
    stage('after-temp-write');
    fsyncSync(descriptor);
    stage('after-temp-fsync');
    const writtenStat=fstatSync(descriptor,{bigint:true});
    writtenIdentity=`${writtenStat.dev}:${writtenStat.ino}:${writtenStat.size}:${writtenStat.mode}`;
    closeSync(descriptor);
    descriptor = null;
    stage('after-temp-close');
    const current = existsSync(path) ? readPrivateRecord(path) : null;
    if ((current?.record_digest ?? null) !== expectedDigest) throw new Error("windows-client.recovery-state-drift");
    observer?.('before-commit');commit_guard?.('before-commit');
    renameSync(temporary, path);
    stage('after-rename');
    if (process.platform !== "win32") {
      stage('before-directory-open');
      const directory = openSync(dirname(path), constants.O_RDONLY);
      try {stage('before-directory-fsync');fsyncSync(directory);stage('after-directory-fsync');}
      finally {closeSync(directory);}
    }
    observer?.('after-commit');commit_guard?.('after-commit',writtenIdentity);
  } catch (error) {
    if (descriptor !== undefined && descriptor !== null) closeSync(descriptor);
    if (existsSync(temporary)) unlinkSync(temporary);
    throw error;
  }
}

// Read-only acceptance seam reuses this owner's exact closed/capped validator.
// It establishes record integrity, never live ownership, freshness or authority.
export function verifyAcknowledgedRecoveryRecord(value) {
  try {
    if (value?.schema_version !== ACKNOWLEDGED_RECOVERY_SCHEMA) return false;
    if (Buffer.byteLength(JSON.stringify(value) + '\n', 'utf8') > MAX_BYTES) return false;
    validatePrivateRecord(value);
    return true;
  } catch {return false;}
}

export function verifyRetiringRecoveryRecord(value) {
  try {
    if (value?.schema_version !== RETIRING_RECOVERY_SCHEMA
      || Buffer.byteLength(JSON.stringify(value) + '\n') > MAX_BYTES) return false;
    validatePrivateRecord(value); return true;
  } catch {return false;}
}

export function verifyOriginAssociatedRecoveryRecord(value) {
  try {
    if(!plainOriginData(value) || value.schema_version!==ORIGIN_ASSOCIATED_RECOVERY_SCHEMA
      || Buffer.byteLength(JSON.stringify(value)+'\n')>MAX_BYTES)return false;
    validatePrivateRecord(value);return true;
  }catch{return false;}
}
export function verifyQualifiedHistoryRecoveryRecord(value) {
  try {
    if(!plainOriginData(value) || value.schema_version!==QUALIFIED_HISTORY_RECOVERY_SCHEMA
      || Buffer.byteLength(JSON.stringify(value)+'\n')>MAX_BYTES)return false;
    validatePrivateRecord(value);return true;
  }catch{return false;}
}

export function createWindowsClientRecoveryState({path, consumer_id,acknowledgement_phase=false,
  connection_epoch_digest=null,assert_connection_current=null,require_admission_rendezvous=false,
  defer_connection_binding=false,admission_clock=performance.now.bind(performance),persistence_observer=null,
  retirement_phase=false,read_turn_rejection=null,origin_association_phase=false,
  read_completed_objective=null,evaluate_source_route=null,history_qualification_phase=false,create_history_owner=null,
  history_settlement_key=null,held_quarantine_phase=false,private_root_journal_gateway=null} = {}) {
  if (private_root_journal_gateway !== null && (process.platform !== 'linux' || !history_qualification_phase
    || !history_settlement_key || !isPrivateRootJournalGateway(private_root_journal_gateway)))
    throw Error('windows-client.private-root-journal-selection-invalid');
  if(typeof held_quarantine_phase!=='boolean' || held_quarantine_phase && (process.platform!=='linux'
    || !history_qualification_phase || !defer_connection_binding))throw Error('windows-client.held-quarantine-selection-invalid');
  if(history_settlement_key!==null && (!history_qualification_phase || process.platform!=='linux'
    || !validHistorySettlementKey(history_settlement_key)))throw Error('windows-client.history-settlement-selection-invalid');
  const settlementKey=history_settlement_key===null?null:Buffer.from(history_settlement_key);
  if(typeof history_qualification_phase!=='boolean' || history_qualification_phase && (!origin_association_phase
    || process.platform==='win32' || typeof create_history_owner!=='function')
    || !history_qualification_phase && create_history_owner!==null)throw Error('windows-client.history-qualification-selection-invalid');
  // Explicit source-only reader selection; no uploaded origin or new writer.
  if(typeof origin_association_phase!=='boolean' || origin_association_phase && (!retirement_phase
    || process.platform==='win32' || typeof read_completed_objective!=='function' || typeof evaluate_source_route!=='function')
    || !origin_association_phase && (read_completed_objective!==null || evaluate_source_route!==null))
    throw Error('windows-client.origin-association-selection-invalid');
  // Trusted in-process offline test seams; never CLI/profile inputs, never a
  // replacement writer. Observer receives only a phase, not private contents.
  if (typeof admission_clock!=='function' || persistence_observer!==null && typeof persistence_observer!=='function')
    throw Error('windows-client.admission-test-seam-invalid');
  // Fixed trusted in-process owner reader, never a caller-uploaded proof or
  // CLI/profile function. Host/CLI opt-in and transport wiring are A4.3.
  if (typeof retirement_phase !== 'boolean' || retirement_phase && (!acknowledgement_phase
    || !require_admission_rendezvous || consumer_id !== 'codex:human-chat' || typeof read_turn_rejection !== 'function')
    || !retirement_phase && read_turn_rejection !== null) throw Error('windows-client.retirement-selection-invalid');
  if (typeof require_admission_rendezvous !== 'boolean' || typeof defer_connection_binding !== 'boolean'
    || require_admission_rendezvous && !acknowledgement_phase
    || defer_connection_binding && (!require_admission_rendezvous || connection_epoch_digest !== null
      || assert_connection_current !== null)) throw Error('windows-client.admission-selection-invalid');
  if(typeof acknowledgement_phase!=='boolean' || acknowledgement_phase &&
    !defer_connection_binding && (typeof connection_epoch_digest!=='string' || !DIGEST.test(connection_epoch_digest) || typeof assert_connection_current!=='function')
    || !acknowledgement_phase && (connection_epoch_digest!==null || assert_connection_current!==null))throw Error('windows-client.acknowledgement-selection-invalid');
  const targetSchema=history_qualification_phase?QUALIFIED_HISTORY_RECOVERY_SCHEMA:origin_association_phase?ORIGIN_ASSOCIATED_RECOVERY_SCHEMA:retirement_phase?RETIRING_RECOVERY_SCHEMA:acknowledgement_phase?ACKNOWLEDGED_RECOVERY_SCHEMA:WINDOWS_CLIENT_RECOVERY_SCHEMA;
  if (!nonEmptyString(path) || !nonEmptyString(consumer_id)) throw new TypeError("Recovery path and gateway consumer ID are required.");
  const statePath = resolve(path);
  if (process.platform === "win32") windowsRecoveryParent(statePath);
  else {
    const parent = lstatSync(dirname(statePath));
    if (!parent.isDirectory() || (parent.mode & 0o077) !== 0) throw new Error("windows-client.recovery-parent-unsafe");
  }
  const lock = acquireLock(statePath);
  let record;
  try { record = existsSync(statePath) ? readPrivateRecord(statePath) : null;
    if(held_quarantine_phase && record?.schema_version!==QUALIFIED_HISTORY_RECOVERY_SCHEMA)
      throw Error('windows-client.held-quarantine-existing-v12-required');
    if(record?.schema_version===QUALIFIED_HISTORY_RECOVERY_SCHEMA && !history_qualification_phase)throw Error('windows-client.history-qualification-selection-required');
    if(record?.schema_version===ORIGIN_ASSOCIATED_RECOVERY_SCHEMA && !origin_association_phase)throw Error('windows-client.origin-association-selection-required');
    if (record?.schema_version===RETIRING_RECOVERY_SCHEMA && !retirement_phase) throw Error('windows-client.retirement-selection-required');
    if(record?.schema_version===ACKNOWLEDGED_RECOVERY_SCHEMA && !acknowledgement_phase)throw Error('windows-client.acknowledgement-selection-required'); }
  catch (error) { closeSync(lock.descriptor); unlinkSync(lock.lockPath); throw error; }
  if (record && record.consumer_id !== consumer_id) {
    closeSync(lock.descriptor);
    unlinkSync(lock.lockPath);
    throw new Error("windows-client.recovery-consumer-mismatch");
  }
  let closed = false;
  let bound = false;
  // One owner-local verified encoded representation. Every physical read,
  // descriptor, path, birth, revision and CAS fence remains live. An exact byte
  // match to a previously validated value needs no second JSON parse. Mutable
  // loaded aliases must ALSO match a fresh own-data encoding at every fence.
  let physicalRepresentation = null;
  const deeplyFrozen = value => value === null || typeof value !== 'object'
    || Object.isFrozen(value) && Reflect.ownKeys(value).every(key => {
      const d = Object.getOwnPropertyDescriptor(value, key);
      return Object.hasOwn(d, 'value') && deeplyFrozen(d.value);
    });
  function assertPrivateRepresentation(expectedRecord, bytes) {
    if (JSON.stringify !== privateRecordStringify
      || Object.getOwnPropertyDescriptor(Object.prototype, 'toJSON')
      || Object.getOwnPropertyDescriptor(Array.prototype, 'toJSON')
      || !plainOriginData(expectedRecord))
      throw Error('windows-client.held-quarantine-private-owner-drift');
    const currentEncoding = physicalRepresentation?.record === expectedRecord && physicalRepresentation.immutable
      ? physicalRepresentation.bytes : boundedPrivateRecordEncoding(expectedRecord);
    if (physicalRepresentation?.record !== expectedRecord || physicalRepresentation.bytes !== currentEncoding) {
      validatePrivateRecord(expectedRecord);
      physicalRepresentation = {record: expectedRecord, bytes: currentEncoding,
        immutable: deeplyFrozen(expectedRecord)};
    }
    if (physicalRepresentation && bytes.toString('utf8') === physicalRepresentation.bytes) return;
    // Legacy formatting and every changed physical byte retain full validation.
    if (validatePrivateRecord(JSON.parse(bytes)).record_digest !== expectedRecord.record_digest)
      throw Error('windows-client.held-quarantine-private-owner-drift');
  }
  const acknowledgementHoldCauses=new Map();
  let admissionWindow=null;
  let retirementControl=null,retirementFaulted=false,retirementInFlight=false;
  let activeHistoryCoverage=null;
  let historyQualification=null,activeQualificationCommit=null,historyQualificationBridge=null,qualificationInFlight=false,qualificationFaulted=false;
  let knownRecoveryRelease=null;
  let normalPhase = 'held', adoptedController = null, normalPreparation = null, normalAdmission = null;
  let normalSettlementAttempted = false, normalMutation = null, normalRootIdentity = null;
  let activePrivateRootWrite = null, privateRootWriteFaulted = false;
  let heldQuarantine=null,heldQuarantineBinding=null,heldQuarantineFaulted=false;
  let heldPrivateIdentity=null;
  let reconnectOperation = null, reconnectAttempted = false;
  let reconnectCommit = null, reconnectAckAttempted = false, reconnectReceivedDelivery = null, reconnectReceiptRequest = null;
  let reconnectAcknowledgement = null, reconnectAdoptionAttempted = false;
  function heldPrivateFiles(expectedRecord = record, expectedIdentity = heldPrivateIdentity){
    const parent=lstatSync(dirname(statePath),{bigint:true});
    if(!parent.isDirectory() || parent.isSymbolicLink() || (Number(parent.mode)&0o077)!==0
      || Number(parent.uid)!==process.getuid() || realpathSync(dirname(statePath))!==dirname(statePath)
      || existsSync(lock.lockPath+'.recovery.lock'))throw Error('windows-client.held-quarantine-parent-unverified');
    const named=readCoverageFile(lock.lockPath,16384),root=readCoverageFile(statePath,MAX_BYTES),held=fstatSync(lock.descriptor,{bigint:true});
    const identity={root:root.identity,lock:named.identity,parent:digestValue({dev:String(parent.dev),ino:String(parent.ino),mode:String(parent.mode),uid:String(parent.uid)}),
      birth:backendProcessBirthRef(process.pid)};
    if(!DIGEST.test(identity.birth??'') || [named.stat,root.stat,held].some(s=>s.nlink!==1n || Number(s.uid)!==process.getuid())
      || named.identity!==coverageFileIdentity(held) || lock.record.process_id!==process.pid
      || validateLockRecord(JSON.parse(named.bytes)).lock_digest!==lock.record.lock_digest
      || expectedIdentity && digestValue(identity)!==digestValue(expectedIdentity))
      throw Error('windows-client.held-quarantine-private-owner-drift');
    assertPrivateRepresentation(expectedRecord, root.bytes);
    return identity;
  }
  let originalPrivateFailure=null;
  function rememberPrivateFailure(error,quarantine=heldQuarantine){
    try{
    if(!held_quarantine_phase || error===null || typeof error!=='object')return;
    if(originalPrivateFailure){privateOwnerFailures.set(error,originalPrivateFailure);return;}
    const underlying=inspectOwnedGatewayCurrentFailure(error)??inspectOwnedGatewayCurrentFailure(quarantine);
    if(underlying){originalPrivateFailure=underlying;privateOwnerFailures.set(error,underlying);return;}
    const observed=quarantine?.inspect();
    originalPrivateFailure=freezeResult({schema_version:'are.owned-recovery-failure-observation/v1',
      quarantine_closed:observed?.closed===true,guard_reason:privateOwnerRefusals.has(error.message)?error.message:null,
      stop_reason:null,maximum_retained_bytes:Number.isSafeInteger(observed?.maximum_retained_bytes)?observed.maximum_retained_bytes:null,
      retained_bytes:null,normal_owner_retained_bytes:null,normal_request_retained_bytes:null,authority_effect:'none'});
    privateOwnerFailures.set(error,originalPrivateFailure);
    }catch{/* Diagnostic uncertainty never replaces the original refusal or skips its stop. */}
  }
  function assertHeldQuarantine(quarantine){
    if (reconnectOperation && isHeldReconnectOperationOwnedBy(reconnectOperation, api)) {
      try {
        if (quarantine !== heldQuarantine) throw Error('windows-client.held-reconnect-owner-stale');
        reconnectOperation.assert_current(); quarantine.assert_reconnect_owner_core(reconnectOperation);
        reconnectOperation.assert_current(); return true;
      } catch (error) {rememberPrivateFailure(error,quarantine);stopHeldQuarantine(); throw error;}
    }
    try{requireOpen();if(heldQuarantineFaulted || quarantine!==heldQuarantine || !heldPrivateIdentity
      || !isHeldQuarantinePrivateOwnedBy(api,quarantine) || !isHeldQuarantineBindingOwnedBy(heldQuarantineBinding,quarantine))
        throw Error('windows-client.held-quarantine-owner-stale');
      heldPrivateFiles();heldQuarantineBinding.assert_current();heldPrivateFiles();return true;
    }catch(error){rememberPrivateFailure(error,quarantine);stopHeldQuarantine();throw error;}
  }
  function stopHeldQuarantine(){
    if(!held_quarantine_phase)return;heldQuarantineFaulted=true;
    heldQuarantinePrivateOwners.delete(api);invalidateHistoryCoverage();
    acknowledgementHoldCauses.set('held-quarantine-failed',heldQuarantine);
    try{heldQuarantine?.close().catch(()=>{});}catch{/* Existing gateway owner retains unknown exit/write state. */}
  }
  const requalifiedHistoricalTurns=new Set();
  let historyCoverageRevision=0;
  function invalidateHistoryCoverage() {
    if(activeHistoryCoverage)ownedHistoryCoverageCaptures.delete(activeHistoryCoverage);
    activeHistoryCoverage=null;
    historyCoverageRevision=Number.isSafeInteger(historyCoverageRevision) && historyCoverageRevision<Number.MAX_SAFE_INTEGER
      ? historyCoverageRevision+1:null;
  }
  function holdAcknowledgement(cause='unspecified-fault',owner=null){
    invalidateHistoryCoverage();acknowledgementHoldCauses.set(cause,owner);
    if(knownRecoveryRelease)historyQualificationBridge?.abort_settlement();
  }
  function releaseRetiredRpcHold(control) {
    // Retirement owns ONLY its exact window's known no-dispatch RPC hold.
    // It cannot clear clock/connection/write/ACK or another window's cause.
    if(acknowledgementHoldCauses.get('admission-rpc-failed')!==control.window)
      throw Error('windows-client.retirement-hold-owner-mismatch');
    invalidateHistoryCoverage();acknowledgementHoldCauses.delete('admission-rpc-failed');
  }
  function faultRetirement(){invalidateHistoryCoverage();retirementFaulted=true;}
  function markRetirementInFlight(value){invalidateHistoryCoverage();retirementInFlight=value;}
  // A loaded v3 intent cannot be made actionable merely by recreating its owner.
  const recoveredPreparedIntent = [PREPARED_PENDING_TURN_SCHEMA, CONTINUATION_PENDING_TURN_SCHEMA].includes(record?.pending_turn?.schema_version)
    ? record.pending_turn : null;
  const recoveredAcknowledgementIntent=acknowledgement_phase?record?.pending_turn??null:null;
  // A restarted rendezvous cannot distinguish a fully observed commit from a
  // commit whose post-flush observation/tombstone failed. Historical ACK rows
  // remain evidence, not live admission. Explicit requalification stays open.
  let recoveredRendezvousHistory=require_admission_rendezvous && (record?.accepted_turns?.length??0)>0;
  let recoveredRetirementHistory=retirement_phase && (record?.retired_turns?.length??0)>0;
  let recoveredQualificationHistory=history_qualification_phase && (record?.history_qualifications?.length??0)>0;
  let lastClock=-Infinity;
  function now() {
    let value;try{value=admission_clock();}catch{value=NaN;}
    if(typeof value!=='number' || !Number.isFinite(value) || value<0 || value<lastClock){
      faultRetirement();
      holdAcknowledgement('clock-invalid');admissionWindow?.hold('clock-invalid');throw Error('windows-client.admission-clock-invalid');
    }
    lastClock=value;return value;
  }
  function requireOpen() { if (closed) throw new Error("windows-client.recovery-state-closed"); }
  function tombstoneLateAdmission(original) {
    let changed=false;
    const invalidate=entry=>{
      if (entry?.thread_id!==original.thread_id || entry.request_key!==original.request_key
        || entry.prompt_admission?.status!=='consumed') return entry;
      changed=true;return {...entry,prompt_admission:{...entry.prompt_admission,status:'invalidated'}};
    };
    const pending=invalidate(record.pending_turn),accepted=record.accepted_turns.map(invalidate),last=invalidate(record.last_turn_result);
    const history=record.continuation_handoffs.map(entry=>{
      if (original.schema_version!==CONTINUATION_PENDING_TURN_SCHEMA || entry.thread_id!==original.thread_id
        || entry.handoff.handoff_digest!==original.continuation_dispatch.handoff_digest || entry.status!=='consumed')return entry;
      changed=true;const {entry_digest,...value}=entry;return sealContinuationEntry({...value,status:'replaced'});
    });
    if (changed) {const {record_digest,...value}=record;persist({...value,pending_turn:pending,accepted_turns:accepted,
      last_turn_result:last,continuation_handoffs:history},{guard_window:false});}
  }
  function persist(material,{guard_window=true,commit_guard=null,observer=null,qualification_token=null,write_phase_guard=null}={}) {
    if (activePrivateRootWrite || privateRootWriteFaulted) throw Error('windows-client.private-root-write-held');
    const reconnectWrite = qualification_token !== null && qualification_token === reconnectOperation
      && isHeldReconnectOperationOwnedBy(qualification_token, api);
    if(held_quarantine_phase && normalPhase !== 'admitted' && !reconnectWrite){stopHeldQuarantine();throw Error('windows-client.held-quarantine-read-only');}
    if(qualificationInFlight && (!reconnectWrite && qualification_token!==historyQualification || qualificationFaulted)) {
      failHistoryQualification();throw Error('windows-client.history-qualification-held');
    }
    invalidateHistoryCoverage(); // Every attempt fences ABA, including failed writes.
    if (retirement_phase && record?.retired_turns?.some(prior => !material.retired_turns?.some(row =>
      digestValue(row) === digestValue(prior)))) throw Error('windows-client.retirement-history-loss');
    if(origin_association_phase && record?.source_origins?.some(prior=>!material.source_origins?.some(row=>digestValue(row)===digestValue(prior))))
      throw Error('windows-client.origin-association-history-loss');
    if(history_qualification_phase && record?.history_qualifications?.some(prior=>!material.history_qualifications?.some(row=>digestValue(row)===digestValue(prior))))
      throw Error('windows-client.history-qualification-history-loss');
    const next = freezeResult({...material, record_digest: digestValue(material)});
    validatePrivateRecord(next);
    const window=guard_window && admissionWindow?.inspect().status==='open'?admissionWindow:null;
    let privateWrite = null, privateWritePhase = 'original', privateWriteRoot = null;
    try {
      if (held_quarantine_phase && normalPhase === 'admitted') {
        normalMutation = {candidate: next, phase: 'original', identity: null, root_identity: null,
          candidate_bytes: Buffer.byteLength(JSON.stringify(next) + '\n')};
        reconnectOperation.assert_current(); heldQuarantine.assert_current();
      }
      if (private_root_journal_gateway && knownRecoveryRelease && qualification_token === null) {
        const original = record, before = heldPrivateFiles(original, null), revision = historyCoverageRevision;
        const epoch = connection_epoch_digest, releaseDigest = knownRecoveryRelease.acknowledgement_digest;
        const heldCauses = [...acknowledgementHoldCauses];
        privateWrite = Object.freeze({authority_effect: 'none'}); activePrivateRootWrite = privateWrite;
        privateRootWriteOperations.set(privateWrite, {state: api, gateway: private_root_journal_gateway, read: () => {
          requireOpen();
          if (activePrivateRootWrite !== privateWrite || privateRootWriteFaulted || historyCoverageRevision !== revision
            || connection_epoch_digest !== epoch || knownRecoveryRelease?.acknowledgement_digest !== releaseDigest)
            throw Error('windows-client.private-root-operation-stale');
          // The existing caller/commit guard owns logical admission. Retirement
          // intentionally persists its exact no-dispatch proof while its RPC
          // hold is present; requiring an empty hold set here would disable it.
          // Observe the actual connection and preserve every captured cause.
          if (assert_connection_current?.() !== true || acknowledgementHoldCauses.size !== heldCauses.length
            || heldCauses.some(([cause, owner]) => acknowledgementHoldCauses.get(cause) !== owner))
            throw Error('windows-client.private-root-operation-stale');
          const expected = privateWritePhase === 'original' ? original : next;
          const files = heldPrivateFiles(expected, null);
          if (files.root !== (privateWritePhase === 'original' ? before.root : privateWriteRoot)
            || digestValue({...files, root: before.root}) !== digestValue(before))
            throw Error('windows-client.private-root-operation-drift');
          for (const entry of expected.continuation_handoffs) {
            const h = entry.handoff, r = evaluate_source_route({schema_version: 'are.cli-request/v1',
              session_id: h.source_receipt.session_id, request_id: h.source_receipt.request_id, request: h.source_request});
            if (r?.ok !== true || r.kind !== 'direct' || digestValue(r.receipt) !== digestValue(h.source_receipt))
              throw Error('windows-client.private-root-source-unverified');
          }
          if (heldPrivateFiles(expected, files).root !== files.root) throw Error('windows-client.private-root-operation-drift');
          return freezeResult({consumer_id, resume_token_digest: original.resume_token_digest,
            connection_epoch_digest: epoch, release_acknowledgement_digest: releaseDigest,
            original_private_record_digest: original.record_digest, candidate_private_record_digest: next.record_digest,
            original_private_commit_identity_digest: before.root, private_commit_identity_digest: privateWriteRoot,
            private_process_digest: digestValue({host_name: hostname(), process_id: process.pid, birth_ref: before.birth}),
            known_cas_fsync: privateWritePhase === 'known'});
        }});
        beginPrivateRootJournalWrite(private_root_journal_gateway, privateWrite);
      }
      const existingCommitGuard = commit_guard ?? window?.assert_live;
      writeState(statePath,next,record?.record_digest??null,{commit_guard: privateWrite ? (...args) => {
          privateRootWriteOperationInputs(privateWrite, private_root_journal_gateway); existingCommitGuard?.(...args);
          privateRootWriteOperationInputs(privateWrite, private_root_journal_gateway);
        } : existingCommitGuard,
        observer:observer??(window || privateWrite?persistence_observer:null),detailed_observer:commit_guard!==null || privateWrite!==null,
        write_phase_guard: reconnectWrite ? write_phase_guard : normalMutation || privateWrite ? (stage, identity) => {
          if (stage === 'after-rename') {
            if (normalMutation) {
              normalMutation.phase = 'renamed'; normalMutation.identity = identity;
              if (normalMutation.root_identity === null) normalMutation.root_identity = readCoverageFile(statePath, MAX_BYTES).identity;
            }
            if (privateWrite) {privateWritePhase = 'renamed'; privateWriteRoot = readCoverageFile(statePath, MAX_BYTES).identity;}
          }
          if (normalMutation) {reconnectOperation.assert_current(); heldQuarantine.assert_current(); reconnectOperation.assert_current();}
        } : null});
      if (privateWrite) {
        privateWritePhase = 'known';
        completePrivateRootJournalWrite(private_root_journal_gateway, privateWrite);
        privateRootWriteOperations.delete(privateWrite); activePrivateRootWrite = null;
      }
      record=next;
      if (normalMutation) normalRootIdentity = normalMutation.root_identity;
      normalMutation = null;
      admissionWindow?.observe(); // Only the existing CAS/fsync writer can wake admission.
      const observed=window?.inspect();
      if(observed?.status==='held' && ['timeout','connection-unavailable'].includes(observed.reason))
        throw Error(`windows-client.admission-${observed.reason}`);
    }
    catch(error){
      rememberPrivateFailure(error);
      if (privateWrite) {
        privateRootWriteFaulted = true; privateRootWriteOperations.delete(privateWrite); activePrivateRootWrite = null;
        stopHeldQuarantine();
      }
      normalMutation = null;
      faultRetirement();
      if(acknowledgement_phase)holdAcknowledgement('write-uncertain');
      admissionWindow?.hold('retention-failed');
      // Rename may have committed before late fsync/observer failure. Keep the
      // exact observed commit as evidence, but tombstone consumption using the
      // SAME locked/CAS writer. Never publish late success or fabricate rollback.
      if (window) try {
        const committed=readPrivateRecord(statePath);
        if(committed.record_digest===next.record_digest){record=committed;
          persistence_observer?.('uncertainty-cleanup');tombstoneLateAdmission(window.entry);}
      } catch {/* Cleanup uncertainty stays held; no replay or new writer. */}
      if (commit_guard) try {
        const committed=readPrivateRecord(statePath);
        if(committed.record_digest===next.record_digest)record=committed;
      } catch {/* Exact retirement evidence, if committed, stays held on restart. */}
      throw error;
    }
  }
  function bindGateway(receipt) {
    requireOpen();
    if(held_quarantine_phase){stopHeldQuarantine();throw Error('windows-client.held-quarantine-ordinary-binding-forbidden');}
    if(qualificationInFlight){failHistoryQualification();throw Error('windows-client.history-qualification-held');}
    invalidateHistoryCoverage();
    if (defer_connection_binding && connection_epoch_digest===null) throw Error('windows-client.native-connection-binding-required');
    if (!isRecord(receipt) || receipt.schema_version !== GATEWAY_CONNECTED_SCHEMA || receipt.ok !== true
      || receipt.consumer_id !== consumer_id || !nonEmptyString(receipt.continuity?.resume_token)
      || !DIGEST.test(receipt.continuity?.resume_token_digest ?? "")
      || digestValue(receipt.continuity.resume_token) !== receipt.continuity.resume_token_digest) {
      throw new Error("windows-client.recovery-gateway-invalid");
    }
    if (record) {
      if (receipt.resumed !== true || record.resume_token_digest !== receipt.continuity.resume_token_digest
        || record.resume_token !== receipt.continuity.resume_token) throw new Error("windows-client.recovery-gateway-mismatch");
      if (record.schema_version !== targetSchema) {
        const {record_digest, ...material} = record;
        const singleReceipt = record.schema_version === SINGLE_RECEIPT_RECOVERY_SCHEMA;
        const multiReceipt = record.schema_version === MULTI_RECEIPT_RECOVERY_SCHEMA;
        const modern=[CONTINUATION_RECOVERY_SCHEMA,WINDOWS_CLIENT_RECOVERY_SCHEMA,ACKNOWLEDGED_RECOVERY_SCHEMA,RETIRING_RECOVERY_SCHEMA,
          ORIGIN_ASSOCIATED_RECOVERY_SCHEMA,QUALIFIED_HISTORY_RECOVERY_SCHEMA].includes(record.schema_version);
        persist({...material, schema_version: targetSchema,
          ...(acknowledgement_phase?{pending_acknowledgement:record.pending_acknowledgement??null}:{}),
          ...(retirement_phase?{retired_turns:record.retired_turns??[]}:{}),
          ...(origin_association_phase?{source_origins:record.source_origins??[]}:{}),
          ...(history_qualification_phase?{history_qualifications:record.history_qualifications??[]}:{}),
          pending_turn: record.schema_version === LEGACY_RECOVERY_SCHEMA ? null : record.pending_turn,
          last_turn_result: record.last_turn_result ?? null,
          accepted_turns: Array.isArray(record.accepted_turns) ? record.accepted_turns
            : singleReceipt && record.last_turn_result ? [record.last_turn_result] : [],
          thread_bindings: multiReceipt || singleReceipt || record.schema_version === LEGACY_RECOVERY_SCHEMA
            || record.schema_version === PRIOR_RECOVERY_SCHEMA ? [] : record.thread_bindings,
          pending_steer: modern || record.schema_version===STEER_RECOVERY_SCHEMA ? record.pending_steer : null,
          continuation_handoffs: modern ? record.continuation_handoffs : []});
      }
    } else {
      if (receipt.resumed === true) throw new Error("windows-client.recovery-record-missing");
      persist({schema_version: targetSchema,...(acknowledgement_phase?{pending_acknowledgement:null}:{}), consumer_id, resume_token: receipt.continuity.resume_token,
        ...(retirement_phase?{retired_turns:[]}:{}),
        ...(origin_association_phase?{source_origins:[]}:{}),
        ...(history_qualification_phase?{history_qualifications:[]}:{}),
        resume_token_digest: receipt.continuity.resume_token_digest, thread_ids: [], pending_turn: null,
        last_turn_result: null, accepted_turns: [], thread_bindings: [], pending_steer: null, continuation_handoffs: []});
    }
    bound = true;
  }
  let lastConnectionFailure=null;
  function requireAcknowledgementConnection() {
    if(qualificationInFlight || qualificationFaulted)throw Error('windows-client.history-qualification-held');
    if(!acknowledgement_phase)return;
    let current=false;
    try {current=assert_connection_current()===true;if(current)lastConnectionFailure=null;}
    catch(error){lastConnectionFailure=error;/* Connection uncertainty remains held. */}
    if(!current){faultRetirement();holdAcknowledgement('connection-unavailable');}
    const recoveryHeld=recoveredAcknowledgementIntent!==null || recoveredRendezvousHistory || recoveredRetirementHistory || recoveredQualificationHistory;
    if(record?.pending_acknowledgement?.status==='held')holdAcknowledgement('acknowledgement-conflict');
    if(!current || acknowledgementHoldCauses.size>0 || recoveryHeld
      || record?.pending_acknowledgement?.status==='held') {
      // Merely inspecting restored history is NOT a new fault. Its separate
      // immutable restored-history causes remain held until exact settlement.
      // A read of an already RPC-held owner still refuses, but must not invent
      // a second connection-loss fault when the fixed connection is live.
      if(!retirement_phase || !current || recoveryHeld || record?.pending_acknowledgement?.status==='held')
        admissionWindow?.hold('connection-unavailable');
      throw Error('windows-client.acknowledgement-held',lastConnectionFailure?{cause:lastConnectionFailure}:undefined);
    }
  }
  function bindNativeConnection(epoch, assertCurrent) {
    requireOpen();
    if(held_quarantine_phase){stopHeldQuarantine();throw Error('windows-client.held-quarantine-ordinary-binding-forbidden');}
    if(qualificationInFlight){failHistoryQualification();throw Error('windows-client.history-qualification-held');}
    invalidateHistoryCoverage();
    if (!defer_connection_binding || bound || connection_epoch_digest !== null || assert_connection_current !== null
      || typeof epoch !== 'string' || !DIGEST.test(epoch) || typeof assertCurrent !== 'function'
      || assertCurrent() !== true) throw Error('windows-client.native-connection-binding-invalid');
    connection_epoch_digest=epoch; assert_connection_current=assertCurrent;
  }
  function bindHeldQuarantine(quarantine) {
    requireOpen();invalidateHistoryCoverage();
    if(!held_quarantine_phase || heldQuarantineFaulted || bound || heldQuarantine!==null
      || connection_epoch_digest!==null || assert_connection_current!==null || !isOwnedHeldQuarantine(quarantine))
      throw Error('windows-client.held-quarantine-binding-unavailable');
    // Accept only the actual gateway constructor capability, not a fabricated
    // normal connection receipt. No private migration, root write or release.
    heldQuarantine=quarantine;
    try {
      const capture=quarantine.capture_held_binding();
      if(!isHeldQuarantineBindingOwnedBy(capture,quarantine))throw Error('windows-client.held-quarantine-owner-unverified');
      capture.assert_current();const b=capture.binding;
      const identity=heldPrivateFiles();
      const h=b.original_reservation,candidate=record.record_digest===h.candidate_private_record_digest;
      const frontier = b.schema_version === 'are.held-quarantine-private-binding/v2' ? b.private_root_frontier : null;
      const advanced = frontier !== null;
      const witness=candidate || advanced?record.history_qualifications.find(row=>row.qualification_id===h.qualification_id
        && row.original_private_record_digest===h.original_private_record_digest && row.coverage_digest===h.coverage_digest
        && row.batch_id===h.batch_id && row.batch_digest===h.batch_digest && row.connection_epoch_digest===h.connection_epoch_digest
        && row.gateway_core_digest===h.gateway_core_digest && row.gateway_revision===h.revision):null;
      if(b.consumer_id!==consumer_id || b.backend_adapter_id!=='codex-app-server/v1' || b.lane!=='interaction-bound'
        || record.resume_token_digest!==b.resume_token_digest
        || (advanced ? !validPrivateRootFrontier(frontier) || frontier.private_record_digest !== record.record_digest
          || frontier.private_commit_identity_digest !== identity.root || frontier.original_reservation_digest !== h.reservation_digest
          || frontier.original_candidate_private_record_digest !== h.candidate_private_record_digest
          : ![h.original_private_record_digest,h.candidate_private_record_digest].includes(record.record_digest))
        || (candidate || advanced) && !witness
        || b.thread_refs.length!==record.thread_ids.length
        || record.thread_ids.some(t=>!b.thread_refs.includes('backend-thread:'+digestValue(t))))
        throw Error('windows-client.held-quarantine-private-binding-mismatch');
      capture.assert_current();heldPrivateIdentity=identity;heldPrivateFiles();heldQuarantineBinding=capture;connection_epoch_digest=b.connection_epoch_digest;
      assert_connection_current=()=>assertHeldQuarantine(quarantine);
      bound=true;acknowledgementHoldCauses.set('held-quarantine-binding',quarantine);
      heldQuarantinePrivateOwners.set(api,quarantine);
      if(quarantine.attach_private_owner(api)!==true)throw Error('windows-client.held-quarantine-owner-unverified');
      return freezeResult({connection_epoch_digest,private_record_digest:record.record_digest,binding_digest:b.binding_digest,
        root_posture:advanced?'known-later-root-history':candidate?'candidate-root-history':'original-root',
        historical:true,admission:'held',authority_effect:'none'});
    }catch(error){stopHeldQuarantine();throw error;}
  }
  function assertAdmissionWindow(entry) {
    if (!require_admission_rendezvous) return;
    if (!validPendingTurn(entry,record?.thread_ids??[]) || !admissionWindow
      || !samePendingTurn(admissionWindow.entry,entry)) throw Error('windows-client.admission-window-required');
    admissionWindow.assert_live();
  }
  function beginAdmissionWindow(entry,options={}) {
    invalidateHistoryCoverage();
    requireOpen();requireAcknowledgementConnection();
    if (!isRecord(options) || ![Object.prototype,null].includes(Object.getPrototypeOf(options))
      || Reflect.ownKeys(options).length>2 || Reflect.ownKeys(options).some(key=>!['timeout_ms','signal'].includes(key)
        || !Object.hasOwn(Object.getOwnPropertyDescriptor(options,key),'value')))
      throw Error('windows-client.admission-window-invalid');
    const {timeout_ms=30000,signal=null}=options;
    if (!require_admission_rendezvous || !bound || admissionWindow || !record?.pending_turn
      || !validPendingTurn(entry,record.thread_ids) || !samePendingTurn(record.pending_turn,entry) || record.pending_acknowledgement !== null
      || ![PREPARED_PENDING_TURN_SCHEMA,CONTINUATION_PENDING_TURN_SCHEMA].includes(entry?.schema_version)
      || entry.schema_version===PREPARED_PENDING_TURN_SCHEMA && record.pending_turn.prompt_admission !== null
      || entry.schema_version===CONTINUATION_PENDING_TURN_SCHEMA && continuationRow(record,entry)?.status !== 'active'
      || !Number.isSafeInteger(timeout_ms) || timeout_ms<1 || timeout_ms>60000
      || signal !== null && (!(signal instanceof AbortSignal) || signal.aborted)) throw Error('windows-client.admission-window-invalid');
    const original=freezeResult(structuredClone(entry)), deadline=now()+timeout_ms;
    const staged=original.schema_version===CONTINUATION_PENDING_TURN_SCHEMA?continuationRow(record,original):null;
    const stagedReplyDigest=staged?digestValue(staged.reply):null;
    const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
      promise.catch(()=>{});return {promise,resolve,reject};};
    const ack=deferred(),ready=deferred(),failure=deferred();
    let status='open',reason=null,timer;
    const clean=()=>{clearTimeout(timer);signal?.removeEventListener('abort',onAbort);};
    const allowed=new Set(['timeout','http-disconnected','terminal-before-settlement','native-failed','native-interrupted',
      'rpc-failed','owner-closed','connection-unavailable','admission-invalidated','retention-failed','proof-unavailable','clock-invalid']);
    const error=()=>Error(`windows-client.admission-${reason??'held'}`,
      reason==='connection-unavailable' && lastConnectionFailure?{cause:lastConnectionFailure}:undefined);
    function hold(value) {
      if (status==='settled' || status==='retired') return;
      if (!allowed.has(value)) throw Error('windows-client.admission-hold-reason-invalid');
      if(value!=='rpc-failed')faultRetirement();
      if (status==='held') return;
      status='held';reason=value;holdAcknowledgement(value==='rpc-failed'?'admission-rpc-failed':`admission-${value}`,window);clean();
      ack.reject(error());ready.reject(error());failure.reject(error());
      // Original intent/ACK remain in the locked private record. Restart holds
      // all unresolved work; this observer never invents a new durable writer.
    }
    function assertLive() {
      if (status!=='open') throw error();
      if (now()>=deadline) {hold('timeout');throw error();}
      requireAcknowledgementConnection();
      if (!record?.pending_turn || !samePendingTurn(record.pending_turn,original)) {
        hold('admission-invalidated');throw error();
      }
    }
    function observe() {
      if (status!=='open') return;
      if (now()>=deadline) {hold('timeout');return;}
      try {requireAcknowledgementConnection();}catch{return;}
      const accepted=record?.accepted_turns?.find(row=>row.request_key===original.request_key
        && row.thread_id===original.thread_id && row.request_binding_digest===original.request_binding_digest);
      if (accepted && record.pending_turn===null) {status='settled';clean();admissionWindow=null;return;}
      if (!record?.pending_turn || !samePendingTurn(record.pending_turn,original)) {hold('admission-invalidated');return;}
      const continued=original.schema_version===CONTINUATION_PENDING_TURN_SCHEMA?continuationRow(record,original):null;
      if (staged && (!continued || !['active','consumed'].includes(continued.status) || continued.terminal!==null
        || digestValue(continued.reply)!==stagedReplyDigest)) {hold('admission-invalidated');return;}
      const proof=record.pending_acknowledgement?.proof;
      const admission=original.schema_version===PREPARED_PENDING_TURN_SCHEMA?record.pending_turn.prompt_admission
        : continuationRow(record,original)?.admission;
      if (record.pending_acknowledgement?.status==='held'
        || admission && (original.schema_version===PREPARED_PENDING_TURN_SCHEMA?admission.status!=='consumed'
          : continuationRow(record,original)?.status!=='consumed')) {hold('admission-invalidated');return;}
      if (proof) ack.resolve(proof);
      if (proof && admission) {
        if (admission.native_turn_id!==proof.native_turn_id || (admission.model_entry_receipt_digest
          ?? admission.dispatch_proof?.model_entry_receipt_digest)!==proof.model_entry_receipt.receipt_digest) {
          hold('admission-invalidated');return;
        }
        ready.resolve(freezeResult({acknowledgement:proof,admission,authority_effect:'none'}));
      }
    }
    const onAbort=()=>hold('http-disconnected');
    const window={entry:original,assert_live:assertLive,hold,observe,
      wait_for:async promise=>{try{assertLive();const value=await Promise.race([promise,failure.promise]);assertLive();return value;}
        catch(error){hold('rpc-failed');throw error;}},
      wait_for_acknowledgement:async()=>{assertLive();const value=await Promise.race([ack.promise,failure.promise]);assertLive();return value;},
      wait_for_admission:async()=>{assertLive();const value=await Promise.race([ready.promise,failure.promise]);assertLive();return value;},
      close:()=>{if(status!=='settled')hold('owner-closed');},
      inspect:()=>{let expired;try{expired=now()>=deadline;}catch{expired=null;}
        return freezeResult({status,reason,deadline_expired:expired,authority_effect:'none'});}};
    admissionWindow=window;
    retirementControl={window,
      remaining:()=>Math.max(1,Math.ceil(deadline-now())),
      assert_retirable:()=>{
        if(status!=='held' || reason!=='rpc-failed' || retirementFaulted)throw Error('windows-client.retirement-held');
        if(now()>=deadline){hold('timeout');throw Error('windows-client.retirement-held');}
        let current=false;try{current=assert_connection_current()===true;}catch{/* Uncertain connection refuses. */}
        if(!current){hold('connection-unavailable');throw Error('windows-client.retirement-held');}
        if(staged && digestValue(continuationRow(record,original))!==digestValue(staged)) {
          hold('admission-invalidated');throw Error('windows-client.retirement-held');
        }
      },
      finish:()=>{status='retired';clean();admissionWindow=null;retirementControl=null;}};
    function checkDeadline() {
      if(status!=='open')return;
      let remaining;try{remaining=deadline-now();}catch{return;}
      if(remaining<=0)hold('timeout');
      else timer=setTimeout(checkDeadline,Math.max(1,Math.ceil(remaining)));
    }
    signal?.addEventListener('abort',onAbort,{once:true});timer=setTimeout(checkDeadline,timeout_ms);
    // Register first, THEN reread durable predicate; hook-first wakeups cannot
    // be lost. Every awaited phase uses the same monotonic cumulative deadline.
    observe();assertLive();
    return Object.freeze(window);
  }
  function currentAdmissionWindow(entry) {requireOpen();assertAdmissionWindow(entry);return admissionWindow;}
  function checkAcknowledgedAdmission(nativeId,receiptDigest) {
    requireAcknowledgementConnection();
    const ack=record?.pending_acknowledgement?.proof;
    if(ack && (ack.connection_epoch_digest!==connection_epoch_digest || ack.native_turn_id!==nativeId
      || ack.model_entry_receipt.receipt_digest!==receiptDigest))throw Error('windows-client.acknowledgement-admission-mismatch');
  }
  function nativeTurnHeld(threadId, turnId) {
    if (!acknowledgement_phase) return false;
    try {
      requireOpen(); requireAcknowledgementConnection();
      if(requalifiedHistoricalTurns.has(digestValue({threadId,turnId})))return true;
      if (!bound || record.pending_turn !== null || admissionWindow !== null) return true;
      const accepted = record.accepted_turns.find(row => row.thread_id === threadId && row.turn_id === turnId);
      if (!accepted || !nativeAcknowledgementMatches(accepted.acknowledgement, accepted)
        || accepted.acknowledgement.native_turn_id !== turnId
        || accepted.acknowledgement.connection_epoch_digest !== connection_epoch_digest) return true;
      if (accepted.schema_version === ACK_PREPARED_ACCEPTED_TURN_SCHEMA)
        return accepted.prompt_admission?.status !== 'consumed';
      const entry = record.continuation_handoffs.find(row => row.thread_id === threadId && row.admission?.native_turn_id === turnId);
      return accepted.schema_version !== ACK_CONTINUATION_ACCEPTED_TURN_SCHEMA || entry?.status !== 'consumed'
        || entry.terminal !== null || accepted.continuation_admission_digest !== digestValue(entry.admission);
    } catch {return true;}
  }
  function recordNativeAcknowledgement(entry,proof) {
    requireOpen();
    if(!acknowledgement_phase)throw Error('windows-client.acknowledgement-not-selected');
    requireAcknowledgementConnection();
    if(!bound || !record || !validPendingTurn(entry,record.thread_ids)
      || ![PREPARED_PENDING_TURN_SCHEMA,CONTINUATION_PENDING_TURN_SCHEMA].includes(entry.schema_version)
      || !record.pending_turn || !samePendingTurn(record.pending_turn,entry)
      || recoveredPreparedIntent && samePendingTurn(recoveredPreparedIntent,entry)
      || !nativeAcknowledgementMatches(proof,entry) || proof.connection_epoch_digest!==connection_epoch_digest
      || record.accepted_turns.some(row=>row.turn_id===proof.native_turn_id)
      || record.continuation_handoffs.some(row=>row!==continuationRow(record,entry) && row.admission?.native_turn_id===proof.native_turn_id))
      throw Error('windows-client.acknowledgement-binding-mismatch');
    const prior=record.pending_acknowledgement;
    if(prior && prior.proof.acknowledgement_digest===proof.acknowledgement_digest)return prior;
    const admission=entry.schema_version===PREPARED_PENDING_TURN_SCHEMA?record.pending_turn.prompt_admission
      : continuationRow(record,entry)?.admission;
    const mismatched=admission && (admission.native_turn_id!==proof.native_turn_id || (admission.model_entry_receipt_digest
      ?? admission.dispatch_proof?.model_entry_receipt_digest)!==proof.model_entry_receipt.receipt_digest);
    const reason=prior?'conflicting-acknowledgement':mismatched?'acknowledgement-admission-mismatch':null;
    const value={schema_version:'are.codex-pending-acknowledgement/v1',proof:prior?.proof??proof,
      status:reason?'held':'awaiting-admission',hold_reason:reason};
    const {record_digest,...material}=record;
    persist({...material,pending_acknowledgement:value});
    if(reason){holdAcknowledgement('acknowledgement-conflict');throw Error(`windows-client.${reason}`);}
    return record.pending_acknowledgement;
  }
  function recordThread(threadId, binding = null) {
    requireOpen();
    if (!bound || !record) throw new Error("windows-client.recovery-gateway-unbound");
    if (!nonEmptyString(threadId) || threadId !== threadId.trim() || Buffer.byteLength(threadId) > 256) throw new TypeError("Invalid thread ID.");
    if (binding !== null && (!validHostedThreadBinding(binding, [...record.thread_ids, threadId])
      || binding.thread_id !== threadId)) throw new TypeError("Invalid hosted thread binding.");
    if (record.thread_ids.includes(threadId)) {
      const existing = record.thread_bindings.find(entry => entry.thread_id === threadId) ?? null;
      if (digestValue(existing) !== digestValue(binding)) throw new Error("windows-client.recovery-thread-binding-conflict");
      return;
    }
    if (record.thread_ids.length >= MAX_THREADS) throw new Error("windows-client.recovery-thread-limit");
    const {record_digest, ...material} = record;
    persist({...material, thread_ids: [...record.thread_ids, threadId],
      thread_bindings: binding ? [...record.thread_bindings, binding] : record.thread_bindings});
  }
  function pendingTurnIntent() {
    requireOpen();
    if (!bound) throw new Error("windows-client.recovery-gateway-unbound");
    return record.pending_turn;
  }
  function continuationEntries() {
    requireOpen();
    if (!bound) throw new Error('windows-client.recovery-gateway-unbound');
    return freezeResult(record.continuation_handoffs);
  }
  function retainContinuation(threadId, handoff) {
    requireOpen();
    if (!bound) throw new Error('windows-client.recovery-gateway-unbound');
    const entry = sealContinuationEntry({schema_version: 'are.client-continuation-entry/v1', thread_id: threadId,
      handoff, status: 'active', reply: null, admission: null, terminal: null});
    if (!validClientContinuationEntry(entry, record.thread_ids)) throw new Error('windows-client.continuation-invalid');
    const prior = record.continuation_handoffs.find(item => item.handoff.handoff_digest === handoff.handoff_digest);
    if (prior) {
      if (prior.thread_id !== threadId || prior.status !== 'active') throw new Error('windows-client.continuation-handoff-reused');
      return prior;
    }
    if (record.continuation_handoffs.length >= MAX_CLIENT_CONTINUATION_HANDOFFS) throw new Error('windows-client.continuation-history-limit');
    const history = record.continuation_handoffs.map(item => {
      if (item.thread_id !== threadId || item.status !== 'active') return item;
      const {entry_digest, ...material} = item;
      return sealContinuationEntry({...material, status: 'replaced'});
    });
    const {record_digest, ...material} = record;
    persist({...material, continuation_handoffs: [...history, entry]});
    return entry;
  }
  function originatingState() {
    requireOpen();
    if (!bound) throw new Error('windows-client.recovery-gateway-unbound');
    return freezeResult({consumer_id: record.consumer_id, record_digest: record.record_digest,
      ...(origin_association_phase?{origin_association_selected:true}:{})});
  }
  function retainOriginatingContinuation(threadId, handoff, expected,assert_current=null) {
    requireOpen();
    requireAcknowledgementConnection();
    if (!bound || !isRecord(expected)
      || Object.keys(expected).sort().join(',') !== (origin_association_phase?'accepted_turn_digest,origin_digest,record_digest,request_key':'accepted_turn_digest,record_digest,request_key')
      || record.record_digest !== expected.record_digest || !DIGEST.test(expected.accepted_turn_digest ?? '')
      || !record.thread_ids.includes(threadId) || record.pending_turn !== null || record.pending_steer !== null
      || record.continuation_handoffs.some(entry => entry.thread_id === threadId))
      throw new Error('windows-client.continuation-origin-state-mismatch');
    const accepted = record.accepted_turns.filter(entry => entry.thread_id === threadId && entry.request_key === expected.request_key);
    if (accepted.length !== 1 || accepted[0].schema_version !== (acknowledgement_phase ? ACK_PREPARED_ACCEPTED_TURN_SCHEMA : PREPARED_ACCEPTED_TURN_SCHEMA)
      || acknowledgement_phase && (!nativeAcknowledgementMatches(accepted[0].acknowledgement, accepted[0])
        || accepted[0].acknowledgement.native_turn_id !== accepted[0].turn_id
        || accepted[0].acknowledgement.connection_epoch_digest !== connection_epoch_digest
        || accepted[0].acknowledgement.model_entry_receipt.receipt_digest !== accepted[0].prompt_admission?.model_entry_receipt_digest)
      || accepted[0].prompt_admission?.status !== 'consumed' || digestValue(accepted[0]) !== expected.accepted_turn_digest)
      throw new Error('windows-client.continuation-origin-acceptance-mismatch');
    if(origin_association_phase) {
      if(typeof assert_current!=='function' || !DIGEST.test(expected.origin_digest??'')
        || !plainOriginData(handoff) || Buffer.byteLength(JSON.stringify(handoff))>MAX_BYTES)
        throw Error('windows-client.continuation-origin-reader-required');
      const frozen=freezeResult(structuredClone({handoff,expected})),initial=accepted[0],capture=captureHistoryCoverage();
      const rootIdentity=readCoverageFile(statePath,MAX_BYTES).identity;
      let nextDigest=null,nextBytes=null;
      const guard=(phase,writtenIdentity)=>{requireOpen();requireAcknowledgementConnection();assert_current();
        if(record.record_digest!==frozen.expected.record_digest)throw Error('windows-client.continuation-origin-state-mismatch');
        const named=readCoverageFile(lock.lockPath,16384),held=coverageFileIdentity(fstatSync(lock.descriptor,{bigint:true}));
        const root=readCoverageFile(statePath,MAX_BYTES);
        let marker,durable;try{marker=validateLockRecord(JSON.parse(named.bytes));durable=validatePrivateRecord(JSON.parse(root.bytes));}
        catch{throw Error('windows-client.continuation-origin-owner-drift');}
        if(named.identity!==held || marker.lock_digest!==lock.record.lock_digest
          || durable.record_digest!==(phase==='after-commit'?nextDigest:frozen.expected.record_digest)
          || phase!=='after-commit' && root.identity!==rootIdentity)
          throw Error('windows-client.continuation-origin-owner-drift');
        if(phase==='after-commit') {
          if(root.commit_identity!==writtenIdentity || root.bytes.toString('utf8')!==nextBytes)
            throw Error('windows-client.continuation-origin-owner-drift');
        }
      };
      return (async()=>{
        guard();capture.assert_current();
        const origin=await read_completed_objective({threadId:initial.thread_id,requestKey:initial.request_key,turnId:initial.turn_id,
          requestBindingDigest:initial.request_binding_digest,promptSha256:initial.text_digest});
        guard();capture.assert_current();
        if(!plainOriginData(origin) || origin.origin_digest!==frozen.expected.origin_digest)
          throw Error('windows-client.continuation-origin-proof-changed');
        const {schema_version,request_id,...request}=origin.source_context;
        const source={schema_version:'are.cli-request/v1',session_id:`codex-origin:${digestValue({consumer_id:record.consumer_id,
          thread_id:initial.thread_id,request_key:initial.request_key,request_binding_digest:initial.request_binding_digest})}`,request_id,request};
        const route=evaluate_source_route(source);
        const association=materializePrivateOriginAssociation({accepted:initial,origin,handoff:frozen.handoff,source,route});
        const entry=sealContinuationEntry({schema_version:'are.client-continuation-entry/v1',thread_id:threadId,
          handoff:frozen.handoff,status:'active',reply:null,admission:null,terminal:null});
        if(!validClientContinuationEntry(entry,record.thread_ids))throw Error('windows-client.continuation-invalid');
        guard();capture.assert_current();
        const {record_digest,...material}=record;
        const next={...material,continuation_handoffs:[...record.continuation_handoffs,entry],source_origins:[...record.source_origins,association]};
        nextDigest=digestValue(next);
        nextBytes=JSON.stringify(freezeResult({...next,record_digest:nextDigest}))+'\n';
        persist(next,
          {guard_window:false,commit_guard:guard,observer:persistence_observer});
        return entry;
      })();
    }
    // Existing lock/CAS/fsync writer and finite history limit; never publish a
    // first handoff by replacing earlier history or clearing uncertain work.
    return retainContinuation(threadId, handoff);
  }
  function updateContinuation(threadId, handoffDigest, operation, value) {
    requireOpen();
    if (!bound) throw new Error('windows-client.recovery-gateway-unbound');
    const entry = record.continuation_handoffs.find(item => item.thread_id === threadId && item.handoff.handoff_digest === handoffDigest);
    if (!entry) throw new Error('windows-client.continuation-missing');
    if (operation === 'consume' && [record.pending_turn, ...record.accepted_turns].some(item => item?.thread_id === threadId
      && item.prompt_admission && item.prompt_admission.native_turn_id === value?.native_turn_id)) {
      throw new Error('windows-client.continuation-native-turn-reused');
    }
    const prepared = operation === 'consume' && (value?.dispatch_proof !== undefined
      || record.pending_turn?.schema_version === CONTINUATION_PENDING_TURN_SCHEMA);
    if (operation === 'consume' && !prepared && entry.status === 'consumed' && digestValue(entry.admission) === digestValue(value)) return entry;
    if (entry.status !== 'active') throw new Error('windows-client.continuation-inactive');
    if (prepared) {
      const pending = record.pending_turn;
      assertAdmissionWindow(pending);
      if (pending?.schema_version !== CONTINUATION_PENDING_TURN_SCHEMA
        || pending.thread_id !== threadId || recoveredPreparedIntent && samePendingTurn(recoveredPreparedIntent, pending)
        || continuationRow(record, pending) !== entry
        || !continuationProofMatches(pending.continuation_dispatch, value?.dispatch_proof, pending.request_binding_digest)
        || record.accepted_turns.some(item => item.turn_id === value?.native_turn_id))
        throw new Error('windows-client.continuation-dispatch-mismatch');
      if(acknowledgement_phase)checkAcknowledgedAdmission(value.native_turn_id,value.dispatch_proof.model_entry_receipt_digest);
    }
    if (operation === 'consume' && record.continuation_handoffs.some(item => item.thread_id === threadId
      && item.admission?.native_turn_id === value.native_turn_id)) throw new Error('windows-client.continuation-native-turn-reused');
    if (operation === 'stage' && entry.reply !== null) {
      if (digestValue(entry.reply) !== digestValue(value)) throw new Error('windows-client.continuation-reply-conflict');
      return entry;
    }
    const {entry_digest, ...material} = entry;
    const next = sealContinuationEntry(operation === 'stage' ? {...material, reply: value}
      : {...material, ...(prepared ? {schema_version: 'are.client-continuation-entry/v2'} : {}), status: 'consumed', admission: value});
    if (!validClientContinuationEntry(next, record.thread_ids)) throw new Error('windows-client.continuation-invalid');
    const {record_digest, ...recordMaterial} = record;
    persist({...recordMaterial, continuation_handoffs: record.continuation_handoffs.map(item => item === entry ? next : item)});
    return next;
  }
  function invalidateContinuationAdmission(threadId, nativeTurnId) {
    requireOpen();
    if (!bound) throw new Error('windows-client.recovery-gateway-unbound');
    const entry = record.continuation_handoffs.find(item => item.thread_id === threadId
      && item.admission?.native_turn_id === nativeTurnId);
    if (!entry || entry.terminal !== null || !['consumed','replaced'].includes(entry.status))
      throw new Error('windows-client.continuation-admission-missing');
    if (entry.status === 'replaced') return entry;
    const {entry_digest, ...material} = entry;
    // Reuse the existing non-actionable tombstone. Retain the native tuple
    // and original evidence so restart cannot settle or resurrect it.
    const next = sealContinuationEntry({...material, status: 'replaced'});
    if (!validClientContinuationEntry(next, record.thread_ids)) throw new Error('windows-client.continuation-invalid');
    const {record_digest, ...recordMaterial} = record;
    persist({...recordMaterial, continuation_handoffs: record.continuation_handoffs.map(item => item === entry ? next : item)});
    return next;
  }
  function abandonContinuationAdmission(threadId, handoffDigest, admissionDigest) {
    requireOpen();
    if (!bound) throw new Error('windows-client.recovery-gateway-unbound');
    const entry = record.continuation_handoffs.find(item => item.thread_id === threadId
      && item.handoff.handoff_digest === handoffDigest);
    if (!entry?.admission || entry.terminal !== null || !['consumed','replaced'].includes(entry.status)
      || digestValue(entry.admission) !== admissionDigest) throw new Error('windows-client.continuation-reconciliation-mismatch');
    // No new action or terminal is created. The existing writer commits the
    // exact non-actionable tombstone before the controller can clear its hold.
    if (record.continuation_handoffs.filter(item => item.thread_id === threadId
      && item.admission?.native_turn_id === entry.admission.native_turn_id).length !== 1)
      throw new Error('windows-client.continuation-reconciliation-mismatch');
    if (entry.status === 'replaced') return entry;
    const {entry_digest, ...material} = entry;
    const next = sealContinuationEntry({...material, status: 'replaced'});
    if (!validClientContinuationEntry(next, record.thread_ids)) throw new Error('windows-client.continuation-invalid');
    const {record_digest, ...recordMaterial} = record;
    persist({...recordMaterial, continuation_handoffs: record.continuation_handoffs.map(item => item === entry ? next : item)});
    return next;
  }
  function settleContinuation(threadId, handoffDigest, terminal, successor) {
    requireOpen();
    requireAcknowledgementConnection();
    if (!bound) throw new Error('windows-client.recovery-gateway-unbound');
    const entry = record.continuation_handoffs.find(item => item.thread_id === threadId && item.handoff.handoff_digest === handoffDigest);
    if (!entry || entry.status !== 'consumed') throw new Error('windows-client.continuation-admission-missing');
    if(acknowledgement_phase && entry.terminal===null) {
      const accepted=record.accepted_turns.find(row=>acceptedContinuationMatches(entry,row));
      if(accepted?.schema_version!==ACK_CONTINUATION_ACCEPTED_TURN_SCHEMA
        || accepted.acknowledgement.connection_epoch_digest!==connection_epoch_digest)
        throw Error('windows-client.acknowledgement-terminal-epoch-unverified');
    }
    if (entry.admission.dispatch_proof && !record.accepted_turns.some(accepted => acceptedContinuationMatches(entry, accepted)))
      throw new Error('windows-client.continuation-acceptance-required');
    if (entry.terminal !== null) {
      if (digestValue(entry.terminal) !== digestValue(terminal)
        || (successor?.handoff_digest ?? null) !== terminal.successor_handoff_digest)
        throw new Error('windows-client.continuation-terminal-conflict');
      return entry;
    }
    const {entry_digest, ...material} = entry;
    const settled = sealContinuationEntry({...material, terminal});
    if (!validClientContinuationEntry(settled, record.thread_ids)
      || (successor?.handoff_digest ?? null) !== terminal.successor_handoff_digest) throw new Error('windows-client.continuation-terminal-invalid');
    const history = record.continuation_handoffs.map(item => item === entry ? settled : item);
    if (successor !== null) {
      if (history.some(item => item.thread_id === threadId && item.status === 'active')) throw new Error('windows-client.continuation-successor-conflict');
      if (history.some(item => item.handoff.handoff_digest === successor.handoff_digest)) throw new Error('windows-client.continuation-handoff-reused');
      if (history.length >= MAX_CLIENT_CONTINUATION_HANDOFFS) throw new Error('windows-client.continuation-history-limit');
      const next = sealContinuationEntry({schema_version: 'are.client-continuation-entry/v1', thread_id: threadId,
        handoff: successor, status: 'active', reply: null, admission: null, terminal: null});
      if (!validClientContinuationEntry(next, record.thread_ids)) throw new Error('windows-client.continuation-invalid');
      history.push(next);
    }
    const {record_digest, ...recordMaterial} = record;
    let origins=record.source_origins;
    if(origin_association_phase && successor!==null) {
      const parent=origins.find(row=>row.handoff_digest===entry.handoff.handoff_digest);
      if(parent)origins=[...origins,inheritPrivateOriginAssociation(parent,settled,
        record.accepted_turns.find(row=>acceptedContinuationMatches(entry,row)),successor)];
    }
    persist({...recordMaterial, continuation_handoffs: history,...(origin_association_phase?{source_origins:origins}:{})});
    return settled;
  }
  function lastTurnResult() {
    requireOpen();
    if (!bound) throw new Error("windows-client.recovery-gateway-unbound");
    return record.last_turn_result;
  }
  function acceptedTurnResults() {
    requireOpen();
    if (!bound) throw new Error("windows-client.recovery-gateway-unbound");
    return freezeResult(record.accepted_turns);
  }
  function pendingSteerIntent() {
    requireOpen();
    if (!bound) throw new Error("windows-client.recovery-gateway-unbound");
    return record.pending_steer;
  }
  function recordSteerIntent(entry) {
    requireOpen();
    if (!bound || !record) throw new Error("windows-client.recovery-gateway-unbound");
    if (!validPendingSteer(entry, record.thread_ids, record.accepted_turns)) {
      throw new TypeError("Invalid pending steer intent.");
    }
    if (record.pending_turn) throw new Error("windows-client.recovery-turn-intent-conflict");
    if (record.pending_steer) {
      if (!samePendingSteer(record.pending_steer, entry)) throw new Error("windows-client.recovery-steer-intent-conflict");
      return;
    }
    const {record_digest, ...material} = record;
    persist({...material, pending_steer: entry});
  }
  function clearSteerIntent(entry) {
    requireOpen();
    if (!bound || !record || !validPendingSteer(entry, record.thread_ids, record.accepted_turns)
      || !record.pending_steer || !samePendingSteer(record.pending_steer, entry)) {
      throw new Error("windows-client.recovery-steer-intent-mismatch");
    }
    const {record_digest, ...material} = record;
    persist({...material, pending_steer: null});
  }
  function recordTurnIntent(entry) {
    requireOpen();
    requireAcknowledgementConnection();
    if (!bound || !record) throw new Error("windows-client.recovery-gateway-unbound");
    if (!validPendingTurn(entry, record.thread_ids)) throw new TypeError("Invalid pending turn intent.");
    if(acknowledgement_phase && ![PREPARED_PENDING_TURN_SCHEMA,CONTINUATION_PENDING_TURN_SCHEMA].includes(entry.schema_version))
      throw Error('windows-client.acknowledgement-intent-version-unverified');
    if (entry.schema_version === PREPARED_PENDING_TURN_SCHEMA
      && (entry.prompt_admission !== null || realpathSync(entry.cwd) !== entry.cwd)) {
      throw new Error('windows-client.recovery-prompt-intent-unprepared');
    }
    if (entry.schema_version === CONTINUATION_PENDING_TURN_SCHEMA
      && (realpathSync(entry.cwd) !== entry.cwd || continuationRow(record, entry)?.status !== 'active'))
      throw new Error('windows-client.recovery-continuation-intent-unprepared');
    if (record.pending_steer) throw new Error("windows-client.recovery-steer-intent-conflict");
    if (record.accepted_turns.some((accepted) => accepted.request_key === entry.request_key)) {
      throw new Error("windows-client.recovery-accepted-key-reused");
    }
    if (record.retired_turns?.some(row => row.intent.request_key === entry.request_key))
      throw Error('windows-client.retired-key-reused');
    if (record.pending_turn) {
      if (!samePendingTurn(record.pending_turn, entry)
        || digestValue(record.pending_turn.prompt_admission ?? null) !== digestValue(entry.prompt_admission ?? null)) {
        throw new Error("windows-client.recovery-turn-intent-conflict");
      }
      return;
    }
    if (record.accepted_turns.length >= MAX_ACCEPTED_TURN_RECEIPTS) throw new Error("windows-client.recovery-accepted-receipt-limit");
    const {record_digest, ...material} = record;
    persist({...material, pending_turn: entry});
  }
  function consumePendingPrompt(entry, admission) {
    requireOpen();
    assertAdmissionWindow(entry);
    if (!bound || !record || !validPendingTurn(entry, record.thread_ids)
      || entry.schema_version !== PREPARED_PENDING_TURN_SCHEMA
      || entry.prompt_admission !== null
      || !record.pending_turn || !samePendingTurn(record.pending_turn, entry)
      || recoveredPreparedIntent && samePendingTurn(recoveredPreparedIntent, entry)
      || record.pending_turn.prompt_admission !== null
      || !validPromptAdmission(admission) || admission.status !== 'consumed'
      || record.accepted_turns.some(item => item.turn_id === admission.native_turn_id)
      || record.continuation_handoffs.some(item => item.thread_id === entry.thread_id
        && item.admission?.native_turn_id === admission.native_turn_id)) {
      throw new Error('windows-client.recovery-prompt-admission-mismatch');
    }
    if(acknowledgement_phase)checkAcknowledgedAdmission(admission.native_turn_id,admission.model_entry_receipt_digest);
    const {record_digest, ...material} = record;
    persist({...material, pending_turn: {...record.pending_turn, prompt_admission: admission}});
    return record.pending_turn;
  }
  function invalidatePendingPrompt(threadId, turnId) {
    requireOpen();
    if (!bound || !record) throw new Error('windows-client.recovery-gateway-unbound');
    const matches = entry => entry?.thread_id === threadId && entry.prompt_admission?.native_turn_id === turnId;
    const invalidate = entry => matches(entry)
      ? {...entry, prompt_admission: {...entry.prompt_admission, status: 'invalidated'}} : entry;
    if (!matches(record.pending_turn) && !record.accepted_turns.some(matches)) {
      throw new Error('windows-client.recovery-prompt-invalidation-unbound');
    }
    const {record_digest, ...material} = record;
    persist({...material, pending_turn: invalidate(record.pending_turn),
      last_turn_result: invalidate(record.last_turn_result), accepted_turns: record.accepted_turns.map(invalidate)});
  }
  function settleTurnIntent(entry, turnId, requestBindingDigest = null) {
    requireOpen();
    requireAcknowledgementConnection();
    assertAdmissionWindow(entry);
    if (!bound || !record) throw new Error("windows-client.recovery-gateway-unbound");
    if (!validPendingTurn(entry, record.thread_ids) || !record.pending_turn
      || !samePendingTurn(record.pending_turn, entry)) throw new Error("windows-client.recovery-turn-intent-mismatch");
    if (!nonEmptyString(turnId) || turnId !== turnId.trim() || Buffer.byteLength(turnId) > 256) {
      throw new TypeError("Invalid accepted turn ID.");
    }
    const prepared = entry.schema_version === PREPARED_PENDING_TURN_SCHEMA;
    const continuation = entry.schema_version === CONTINUATION_PENDING_TURN_SCHEMA;
    if (prepared && (recoveredPreparedIntent && samePendingTurn(recoveredPreparedIntent, entry)
      || record.pending_turn.prompt_admission?.status !== 'consumed'
      || record.pending_turn.prompt_admission.native_turn_id !== turnId
      || requestBindingDigest !== entry.request_binding_digest)) {
      throw new Error('windows-client.recovery-prompt-acceptance-mismatch');
    }
    const row = continuation ? continuationRow(record, record.pending_turn) : null;
    if (continuation && (recoveredPreparedIntent && samePendingTurn(recoveredPreparedIntent, entry)
      || row?.status !== 'consumed' || row?.admission?.native_turn_id !== turnId
      || requestBindingDigest !== entry.request_binding_digest
      || !continuationProofMatches(entry.continuation_dispatch, row?.admission?.dispatch_proof, requestBindingDigest)))
      throw new Error('windows-client.recovery-continuation-acceptance-mismatch');
    if(acknowledgement_phase && (prepared || continuation)) {
      if(!record.pending_acknowledgement)throw Error('windows-client.acknowledgement-required');
      checkAcknowledgedAdmission(turnId,prepared?record.pending_turn.prompt_admission.model_entry_receipt_digest:row.admission.dispatch_proof.model_entry_receipt_digest);
    }
    if (requestBindingDigest !== null && (![BOUND_PENDING_TURN_SCHEMA, PREPARED_PENDING_TURN_SCHEMA, CONTINUATION_PENDING_TURN_SCHEMA].includes(entry.schema_version)
      || requestBindingDigest !== entry.request_binding_digest)) {
      throw new Error("windows-client.recovery-accepted-binding-mismatch");
    }
    const accepted = {schema_version: continuation ? CONTINUATION_ACCEPTED_TURN_SCHEMA : prepared ? PREPARED_ACCEPTED_TURN_SCHEMA : requestBindingDigest === null ? ACCEPTED_TURN_SCHEMA
      : BOUND_ACCEPTED_TURN_SCHEMA, thread_id: entry.thread_id,
      request_key: entry.request_key, text_digest: entry.text_digest, turn_id: turnId, accepted_at: new Date().toISOString()};
    if (requestBindingDigest !== null) accepted.request_binding_digest = requestBindingDigest;
    if (prepared) Object.assign(accepted, {cwd: record.pending_turn.cwd, prompt_admission: record.pending_turn.prompt_admission});
    if (continuation) Object.assign(accepted, {cwd: entry.cwd, continuation_dispatch: entry.continuation_dispatch,
      continuation_admission_digest: digestValue(row.admission)});
    if(acknowledgement_phase && (prepared || continuation))Object.assign(accepted,{schema_version:prepared?ACK_PREPARED_ACCEPTED_TURN_SCHEMA:ACK_CONTINUATION_ACCEPTED_TURN_SCHEMA,
      acknowledgement:record.pending_acknowledgement.proof});
    const {record_digest, ...material} = record;
    persist({...material, pending_turn: null,...(acknowledgement_phase?{pending_acknowledgement:null}:{}), last_turn_result: accepted,
      accepted_turns: [...record.accepted_turns, accepted]});
    return record.last_turn_result;
  }
  function settleRecoveredTurnIntent(entry, gatewayRecovery) {
    requireOpen();
    requireAcknowledgementConnection();
    if (!bound || !record || !validPendingTurn(entry, record.thread_ids)
      || entry.schema_version !== BOUND_PENDING_TURN_SCHEMA
      || !record.pending_turn || !samePendingTurn(record.pending_turn, entry)
      || !validGatewayTurnRecovery(gatewayRecovery)
      || gatewayRecovery.thread_id !== entry.thread_id
      || gatewayRecovery.request_key !== entry.request_key
      || gatewayRecovery.request_digest !== entry.request_binding_digest) {
      throw new Error("windows-client.recovery-turn-receipt-mismatch");
    }
    const recovered = {schema_version: RECOVERED_TURN_SCHEMA, thread_id: entry.thread_id,
      request_key: entry.request_key, text_digest: entry.text_digest,
      turn_id: gatewayRecovery.turn_id, gateway_recovery: gatewayRecovery,
      accepted_at: new Date().toISOString()};
    const {record_digest, ...material} = record;
    persist({...material, pending_turn: null, last_turn_result: recovered,
      accepted_turns: [...record.accepted_turns, recovered]});
    return record.last_turn_result;
  }
  function rejectTurnIntent(entry, reasonCode) {
    requireOpen();
    requireAcknowledgementConnection();
    if (!bound || !record) throw new Error("windows-client.recovery-gateway-unbound");
    if (!["reasoning.prior-turn-unsettled", "gateway.restricted-host-config-drift",
      "reasoning.preflight-failed", "gateway.compaction-unsettled"].includes(reasonCode)
      || !validPendingTurn(entry, record.thread_ids)
      || !record.pending_turn || !samePendingTurn(record.pending_turn, entry)
      || recoveredPreparedIntent && samePendingTurn(recoveredPreparedIntent, entry)
      || record.pending_acknowledgement!==undefined && record.pending_acknowledgement!==null
      || record.pending_turn.prompt_admission !== undefined && record.pending_turn.prompt_admission !== null) {
      throw new Error("windows-client.recovery-turn-rejection-unbound");
    }
    if (entry.schema_version === CONTINUATION_PENDING_TURN_SCHEMA
      && continuationRow(record, record.pending_turn)?.status !== 'active')
      throw new Error('windows-client.recovery-turn-rejection-unbound');
    const {record_digest, ...material} = record;
    persist({...material, pending_turn: null});
  }
  async function retireRejectedTurn(entry, responseErrorDigest) {
    requireOpen();
    if (!retirement_phase || !bound || retirementInFlight || !validUnconsumedRetirementIntent(entry)
      || !validPendingTurn(entry, record.thread_ids) || typeof responseErrorDigest !== 'string' || !DIGEST.test(responseErrorDigest)
      || !record.pending_turn || !samePendingTurn(record.pending_turn, entry) || !retirementControl
      || recoveredPreparedIntent || recoveredAcknowledgementIntent || recoveredRendezvousHistory || recoveredRetirementHistory
      || record.pending_acknowledgement !== null || record.pending_steer !== null
      || !validUnconsumedRetirementIntent(record.pending_turn)
      || entry.schema_version === CONTINUATION_PENDING_TURN_SCHEMA && (continuationRow(record, entry)?.status !== 'active'
        || continuationRow(record, entry)?.admission !== null || continuationRow(record, entry)?.terminal !== null)
      || record.accepted_turns.some(row => row.request_key === entry.request_key)
      || record.retired_turns.some(row => row.intent.request_key === entry.request_key)
      || record.retired_turns.length >= MAX_RETIRED_TURN_RECEIPTS)
      throw Error('windows-client.retirement-unbound');
    const control=retirementControl, original=record.pending_turn, originalDigest=record.record_digest;
    const query=freezeResult({threadId:original.thread_id,requestKey:original.request_key,
      requestBindingDigest:original.request_binding_digest,connectionEpochDigest:connection_epoch_digest,
      responseErrorDigest});
    let nextDigest=null;
    const guard=phase=>{
      requireOpen();control.assert_retirable();
      if(control!==retirementControl || control.window!==admissionWindow || retirementFaulted)
        throw Error('windows-client.retirement-held');
      const durable=readPrivateRecord(statePath);
      if(phase==='after-commit') {
        if(durable.record_digest!==nextDigest || durable.pending_turn!==null
          || durable.pending_acknowledgement!==null)throw Error('windows-client.retirement-commit-unverified');
      } else if(record.record_digest!==originalDigest || durable.record_digest!==originalDigest
        || record.pending_acknowledgement!==null || !samePendingTurn(record.pending_turn,original)
        || !validUnconsumedRetirementIntent(record.pending_turn))throw Error('windows-client.retirement-state-drift');
    };
    // Original same-writer root/staged association is checked across the await,
    // immediately before rename, and against the exact committed root afterward.
    guard('before-commit');markRetirementInFlight(true);
    let proofTimer;
    try {
      const supplied=await new Promise((resolveProof,rejectProof)=>{
        proofTimer=setTimeout(()=>{control.window.hold('timeout');rejectProof(Error('windows-client.retirement-held'));},control.remaining());
        Promise.resolve(read_turn_rejection(query)).then(resolveProof,rejectProof);
      });
      clearTimeout(proofTimer);
      if(!validTurnRejectionProof(supplied))throw Error('windows-client.retirement-proof-unverified');
      const proof=freezeResult(supplied);
      if(!turnRejectionMatches(proof,query))throw Error('windows-client.retirement-proof-unverified');
      guard('before-commit');
      const row=materializeTurnRetirement(original,proof),{record_digest,...material}=record;
      const next={...material,pending_turn:null,retired_turns:[...record.retired_turns,row]};
      nextDigest=digestValue(next);
      persist(next,{guard_window:false,commit_guard:guard,observer:persistence_observer});
      guard('after-commit');
      releaseRetiredRpcHold(control);control.finish();
      return row;
    } catch(error) {
      faultRetirement();control.window.hold('proof-unavailable');throw error;
    } finally {clearTimeout(proofTimer);markRetirementInFlight(false);}
  }
  function failHistoryQualification() {
    qualificationFaulted=true;
    if(historyQualification)qualificationOperations.delete(historyQualification);
    if(activeQualificationCommit)qualificationCommits.delete(activeQualificationCommit);
    faultRetirement();holdAcknowledgement('history-qualification-failed');
    try{historyQualificationBridge?.invalidate();}catch{/* Constructor/factory failure never clears private holds. */}
    if(settlementKey)historyQualificationBridge?.abort_settlement();
    admissionWindow?.hold('history-qualification-failed');
  }
  async function qualifyHistory(selection=undefined) {
    requireOpen();
    if(selection!==undefined || !history_qualification_phase || !bound || qualificationInFlight || qualificationFaulted
      || retirementFaulted || retirementInFlight || admissionWindow || acknowledgementHoldCauses.size>0
      || recoveredPreparedIntent || recoveredAcknowledgementIntent
      || record.pending_turn!==null || record.pending_acknowledgement!==null || record.pending_steer!==null
      || !(recoveredRendezvousHistory || recoveredRetirementHistory || recoveredQualificationHistory))
      throw Error('windows-client.history-qualification-unavailable');
    // Exclusive before every await, independent of restored/fault hold flags.
    qualificationInFlight=true;invalidateHistoryCoverage();
    const original=record,epoch=connection_epoch_digest;
    let rootIdentity,deadlineAt;try{deadlineAt=now()+30000;rootIdentity=readCoverageFile(statePath,MAX_BYTES).identity;}
    catch(error){failHistoryQualification();throw error;}
    let expectedRevision=null,candidate=null,candidateBytes=null,writtenCommitIdentity=null,newRootIdentity=null,phase='original';
    function assertDeadline() {
      if(!Number.isFinite(deadlineAt) || now()>=deadlineAt)throw Error('windows-client.history-qualification-timeout');
    }
    function sourceCurrent() {
      if(assert_connection_current?.()!==true || connection_epoch_digest!==epoch)throw Error('windows-client.history-qualification-connection-stale');
      for(const entry of original.continuation_handoffs) {
        const h=entry.handoff,r=evaluate_source_route({schema_version:'are.cli-request/v1',session_id:h.source_receipt.session_id,
          request_id:h.source_receipt.request_id,request:h.source_request});
        if(r.ok!==true || r.kind!=='direct' || digestValue(r.receipt)!==digestValue(h.source_receipt))
          throw Error('windows-client.history-qualification-source-stale');
      }
    }
    function physicalFence(commitPhase=phase,identity=null) {
      requireOpen();
      assertDeadline();
      if(qualificationFaulted || historyQualification!==operation || !isHistoryQualificationOwnedBy(operation,api)
        || retirementFaulted || retirementInFlight || admissionWindow || acknowledgementHoldCauses.size>0 || record.pending_turn!==null
        || record.pending_acknowledgement!==null || record.pending_steer!==null
        || expectedRevision!==null && historyCoverageRevision!==expectedRevision)
        throw Error('windows-client.history-qualification-stale');
      sourceCurrent();
      assertDeadline();
      const named=readCoverageFile(lock.lockPath,16384),held=coverageFileIdentity(fstatSync(lock.descriptor,{bigint:true})),root=readCoverageFile(statePath,MAX_BYTES);
      let marker,durable;try{marker=validateLockRecord(JSON.parse(named.bytes));durable=validatePrivateRecord(JSON.parse(root.bytes));}
      catch{throw Error('windows-client.history-qualification-owner-drift');}
      const committed=commitPhase==='after-commit' || commitPhase==='committed';
      if(named.identity!==held || marker.lock_digest!==lock.record.lock_digest
        || record.record_digest!==(commitPhase==='committed'?candidate?.record_digest:original.record_digest)
        || durable.record_digest!==(committed?candidate?.record_digest:original.record_digest)
        || !committed && root.identity!==rootIdentity
        || committed && (root.commit_identity!==(identity??writtenCommitIdentity) || root.bytes.toString('utf8')!==candidateBytes)
        || commitPhase==='committed' && root.identity!==newRootIdentity)
        throw Error('windows-client.history-qualification-owner-drift');
      if(commitPhase==='after-commit'){writtenCommitIdentity=identity;newRootIdentity=root.identity;}
      assertDeadline();
      return true;
    }
    const operation=Object.freeze({schema_version:'are.private-history-qualification-operation/v1',assert_current:()=>physicalFence()});
    historyQualification=operation;qualificationOperations.set(operation,api);
    let rejectDeadline;
    const deadline=new Promise((_,reject)=>{rejectDeadline=reject;});
    const timer=setTimeout(()=>{failHistoryQualification();rejectDeadline(Error('windows-client.history-qualification-timeout'));},30000);
    const bounded=promise=>Promise.race([promise,deadline]);
    try {
      physicalFence();historyQualificationBridge=create_history_owner(api);
      if(!isOwnedHostedHistoryOwner(historyQualificationBridge,api))throw Error('windows-client.history-qualification-owner-mismatch');
      const batch=await bounded(historyQualificationBridge.capture());
      if(!historyBatchOwnedBy(batch,api) || batch.coverage.private_record_digest!==original.record_digest
        || batch.coverage.current_connection_epoch_digest!==epoch)throw Error('windows-client.history-qualification-owner-mismatch');
      expectedRevision=batch.coverage.owner_revision;physicalFence();batch.assert_private_current();
      const id=digestValue(randomUUID()),qualification=materializePrivateHistoryQualification(original,batch.coverage,batch.proof,id);
      const {record_digest,...old}=original,next={...old,history_qualifications:[...original.history_qualifications,qualification]};
      candidate=freezeResult({...next,record_digest:digestValue(next)});validatePrivateRecord(candidate);
      candidateBytes=JSON.stringify(candidate)+'\n';
      if(Buffer.byteLength(candidateBytes)>MAX_BYTES)throw Error('windows-client.history-qualification-byte-limit');
      const query=recoveryHistoryReservationQuery(batch.proof,{candidate_private_record_digest:candidate.record_digest,qualification_id:id});
      const reserved=await bounded(batch.reserve({candidate_private_record_digest:candidate.record_digest,qualification_id:id}));
      physicalFence();
      if(!historyReservationOwnedBy(reserved,api,batch) || !recoveryHistoryReservationMatches(reserved.reservation,batch.proof,query))
        throw Error('windows-client.history-qualification-owner-mismatch');
      if(await bounded(reserved.check_commit_current(operation))!==true)throw Error('windows-client.history-qualification-stale');
      physicalFence();expectedRevision++;
      // ONLY this closure-owned token may write; ordinary attempts remain held.
      persist(next,{guard_window:false,qualification_token:operation,commit_guard:physicalFence,observer:persistence_observer});
      phase='committed';physicalFence();
      if(await bounded(reserved.check_commit_current(operation))!==true)throw Error('windows-client.history-qualification-stale');
      physicalFence();
      let confirmationAttempted=false,knownConfirmation=null,writerSuccess=null,finishAttempted=false,knownFinishAck=null,releaseAttempted=false;
      const committed=Object.freeze({schema_version:'are.private-history-qualification-commit/v1',qualification,
        reservation:reserved.reservation,private_record_digest:candidate.record_digest,historical:true,admission:'held',
        authority_effect:'none',assert_current:()=>{try{return physicalFence();}catch(error){failHistoryQualification();throw error;}},
        confirm_physical:async()=>{
          try {
            if(confirmationAttempted || !isHistoryQualificationCommitOwnedBy(committed,api))throw Error('windows-client.history-confirmation-unavailable');
            confirmationAttempted=true;physicalFence();
            // The original absolute deadline remains authoritative. A new
            // call does not renew qualification time or clear any barrier.
            const remaining=deadlineAt-now();let confirmationTimer;
            try {
              const timeout=new Promise((_,reject)=>{confirmationTimer=setTimeout(()=>{failHistoryQualification();
                reject(Error('windows-client.history-qualification-timeout'));},Math.max(1,remaining));});
              const confirmation=await Promise.race([reserved.confirm_commit_current(operation),timeout]);physicalFence();
              if(!recoveryHistoryConfirmationMatches(confirmation,reserved.reservation)
                || confirmation.qualification_digest!==qualification.qualification_digest)throw Error('windows-client.history-confirmation-unverified');
              knownConfirmation=confirmation;return confirmation;
            }finally{clearTimeout(confirmationTimer);}
          }catch(error){failHistoryQualification();throw error;}
        },prepare_writer_success:()=>{
          try {
            if(!settlementKey || !knownConfirmation || !isHistoryQualificationCommitOwnedBy(committed,api))
              throw Error('windows-client.history-writer-success-unavailable');
            physicalFence();
            if(writerSuccess)return writerSuccess; // Same immutable proof, never another finish identity.
            const birth=backendProcessBirthRef(process.pid);
            if(!DIGEST.test(birth??'') || knownConfirmation.private_commit_identity_digest!==newRootIdentity)
              throw Error('windows-client.history-writer-success-owner-unverified');
            const material={schema_version:PRIVATE_HISTORY_WRITER_SUCCESS_SCHEMA,finish_id:digestValue(randomUUID()),
              ...Object.fromEntries(['reservation_id','reservation_digest','qualification_id','qualification_digest',
                'private_record_digest','confirmation_digest','connection_epoch_digest','private_commit_identity_digest','batch_digest']
                .map(k=>[k,knownConfirmation[k]])),
              private_process_digest:digestValue({host_name:hostname(),process_id:process.pid,birth_ref:birth}),
              successful_private_cas:true,historical:true,admission:'held',authority_effect:'none'};
            writerSuccess=freezeResult({...material,writer_authentication:createHmac('sha256',settlementKey).update(canonicalJson(material)).digest('hex')});
            if(!validPrivateHistoryWriterSuccess(writerSuccess))throw Error('windows-client.history-writer-success-invalid');
            physicalFence();return writerSuccess;
          }catch(error){failHistoryQualification();throw error;}
        },finish_acknowledged:async(selection)=>{
          try {
            if(selection!==undefined || finishAttempted || !isHistoryQualificationCommitOwnedBy(committed,api))
              throw Error('windows-client.history-finish-unavailable');
            finishAttempted=true;const success=committed.prepare_writer_success();physicalFence();
            let finishTimer;
            try {
              const timeout=new Promise((_,reject)=>{finishTimer=setTimeout(()=>{failHistoryQualification();
                reject(Error('windows-client.history-qualification-timeout'));},Math.max(1,deadlineAt-now()));});
              const ack=await Promise.race([reserved.finish_commit_current(operation,success),timeout]);physicalFence();knownFinishAck=ack;return ack;
            }finally{clearTimeout(finishTimer);}
          }catch(error){failHistoryQualification();throw error;}
          // Known FINISH reply + exact durable delivery ACK are a prerequisite.
          // Cause-specific private/gateway release remains a separate transition.
        },release_recovery:async(selection)=>{
          try {
            if(selection!==undefined || releaseAttempted || !settlementKey || !knownFinishAck || !writerSuccess
              || !isHistoryQualificationCommitOwnedBy(committed,api))throw Error('windows-client.history-release-unavailable');
            releaseAttempted=true;physicalFence();
            const releaseCauses=['qualification-in-flight',...(recoveredRendezvousHistory?['restored-accepted-history']:[]),
              ...(recoveredRetirementHistory?['restored-retired-history']:[]),...(recoveredQualificationHistory?['restored-qualified-history']:[])].sort();
            const material={schema_version:HISTORY_RELEASE_REQUEST_SCHEMA,release_id:digestValue(randomUUID()),
              ...Object.fromEntries(['finish_id','reservation_digest','confirmation_digest','qualification_id','qualification_digest',
                'private_record_digest','private_commit_identity_digest','private_process_digest','batch_digest','connection_epoch_digest']
                .map(k=>[k,writerSuccess[k]])),writer_success_digest:digestValue(writerSuccess),
              finish_receipt_digest:knownFinishAck.finish_receipt_digest,finish_acknowledgement_digest:knownFinishAck.acknowledgement_digest,
              release_causes:releaseCauses,historical:true,admission:'release-pending',authority_effect:'none'};
            const request=freezeResult({...material,release_authentication:createHmac('sha256',settlementKey).update(canonicalJson(material)).digest('hex')});
            if(!validHistoryReleaseRequest(request))throw Error('windows-client.history-release-invalid');physicalFence();
            let releaseTimer;
            try {
              const timeout=new Promise((_,reject)=>{releaseTimer=setTimeout(()=>{failHistoryQualification();
                reject(Error('windows-client.history-qualification-timeout'));},Math.max(1,deadlineAt-now()));});
              const ack=await Promise.race([reserved.release_commit_current(operation,request),timeout]);physicalFence();
              // No await between final exact source/physical/fault checks and
              // clearing ONLY this operation's verified restored-history causes.
              for(const row of original.accepted_turns)requalifiedHistoricalTurns.add(digestValue({threadId:row.thread_id,turnId:row.turn_id}));
              knownRecoveryRelease=ack;recoveredRendezvousHistory=false;recoveredRetirementHistory=false;recoveredQualificationHistory=false;
              qualificationInFlight=false;qualificationOperations.delete(operation);qualificationCommits.delete(committed);
              historyQualification=null;activeQualificationCommit=null;historyQualificationBridge.invalidate();invalidateHistoryCoverage();
              return ack;
            }finally{clearTimeout(releaseTimer);}
          }catch(error){failHistoryQualification();throw error;}
        }});
      activeQualificationCommit=committed;qualificationCommits.set(committed,api);return committed;
    }catch(error){failHistoryQualification();throw error;}finally{clearTimeout(timer);}
    // Successful R.3b also leaves qualificationInFlight true. Only the separate
    // future verified settlement path may clear its barrier; no finally reset.
  }
  function commitHeldReconnect(...args) {
    try {
      requireOpen();
      if (reconnectAttempted) throw Error('windows-client.held-reconnect-already-attempted');
      reconnectAttempted = true;
      let basis = args[0];
      if (args.length !== 1 || !held_quarantine_phase || !settlementKey || !heldQuarantine
        || !isHeldReconnectBasisOwnedBy(basis, heldQuarantine) || qualificationInFlight || qualificationFaulted
        || heldQuarantineFaulted || retirementFaulted || retirementInFlight || admissionWindow
        || recoveredPreparedIntent || recoveredAcknowledgementIntent || record.pending_turn !== null
        || record.pending_acknowledgement !== null || record.pending_steer !== null
        || acknowledgementHoldCauses.size !== 1 || acknowledgementHoldCauses.get('held-quarantine-binding') !== heldQuarantine)
        throw Error('windows-client.held-reconnect-unavailable');
      basis.assert_current();
      const inputs = heldReconnectBasisInputs(basis, heldQuarantine, api);
      if (!plainOriginData(record)) throw Error('windows-client.held-reconnect-loaded-state-unverified');
      validatePrivateRecord(record);
      const originalLoadedDigest = digestValue(record), transactionEpoch=basis.basis.connection_epoch_digest;
      let original = freezeResult(record);
      const originalIdentity = heldPrivateFiles(), originalRevision = historyCoverageRevision;
      const qualification = materializePrivateHistoryQualification(original, inputs.batch.coverage,
        inputs.batch.proof, digestValue(randomUUID()));
      const {record_digest: ignored, ...material} = original;
      const next = {...material, history_qualifications: [...original.history_qualifications, qualification]};
      let candidate = freezeResult({...next, record_digest: digestValue(next)}); validatePrivateRecord(candidate);
      let candidateBytes = JSON.stringify(candidate) + '\n';
      if (Buffer.byteLength(candidateBytes) > MAX_BYTES) throw Error('windows-client.held-reconnect-byte-limit');
      let phase = 'original', expectedRevision = originalRevision, candidateIdentity = null, writtenIdentity = null;
      let successfulPersist = false, operation, historicalArtifactsRetired=false;
      let historicalRetainedBytes=2*Buffer.byteLength(JSON.stringify({original,candidate,qualification}))+8192;
      const assertPhysical = () => {
        requireOpen();
        if (normalPhase !== 'held') {
          if (!['settling', 'admitted'].includes(normalPhase) || heldQuarantineFaulted || qualificationFaulted
            || retirementFaulted || retirementInFlight || acknowledgementHoldCauses.size
            || recoveredRendezvousHistory || recoveredRetirementHistory || recoveredQualificationHistory || qualificationInFlight
            || connection_epoch_digest !== transactionEpoch
            || reconnectOperation !== operation || !isHeldReconnectOperationOwnedBy(operation, api)
            || !isHeldQuarantinePrivateOwnedBy(api, heldQuarantine) || !plainOriginData(record)
            || record.pending_acknowledgement?.status === 'held') throw Error('windows-client.normal-owner-stale');
          const expected = normalMutation?.phase === 'renamed' ? normalMutation.candidate : record;
          const files = heldPrivateFiles(expected, null), root = readCoverageFile(statePath, MAX_BYTES);
          if (root.bytes.toString('utf8') !== JSON.stringify(expected) + '\n'
            || root.identity !== (normalMutation?.phase === 'renamed' ? normalMutation.root_identity : normalRootIdentity)
            || normalMutation?.phase === 'renamed' && root.commit_identity !== normalMutation.identity
            || digestValue({...files, root: originalIdentity.root}) !== digestValue(originalIdentity))
            throw Error('windows-client.normal-owner-physical-drift');
          return true;
        }
        if (historicalArtifactsRetired || heldQuarantineFaulted || qualificationFaulted || retirementFaulted || retirementInFlight || admissionWindow
          || reconnectOperation !== operation || !isHeldReconnectOperationOwnedBy(operation, api)
          || !isHeldQuarantinePrivateOwnedBy(api, heldQuarantine) || historyCoverageRevision !== expectedRevision
          || connection_epoch_digest !== transactionEpoch
          || acknowledgementHoldCauses.size !== 1 || acknowledgementHoldCauses.get('held-quarantine-binding') !== heldQuarantine
          || record.record_digest !== (phase === 'committed' ? candidate.record_digest : original.record_digest))
          throw Error('windows-client.held-reconnect-operation-stale');
        if (!plainOriginData(record) || digestValue(record) !== (phase === 'committed' ? digestValue(candidate) : originalLoadedDigest))
          throw Error('windows-client.held-reconnect-loaded-state-drift');
        if (phase === 'original') heldPrivateFiles(original, originalIdentity);
        else {
          const identity = heldPrivateFiles(candidate, candidateIdentity), root = readCoverageFile(statePath, MAX_BYTES);
          if (root.commit_identity !== writtenIdentity || root.bytes.toString('utf8') !== candidateBytes
            || digestValue({...identity, root: originalIdentity.root}) !== digestValue(originalIdentity))
            throw Error('windows-client.held-reconnect-candidate-drift');
          if (!candidateIdentity) candidateIdentity = identity;
        }
        return true;
      };
      operation = Object.freeze({binding: freezeResult({basis_digest: basis.basis.basis_digest,
        original_private_record_digest: original.record_digest, candidate_private_record_digest: candidate.record_digest, qualification}),
        get retained_bytes(){return historicalRetainedBytes;},
        normal_retained_bytes: () => {
          requireOpen();
          if (normalPhase === 'held') return 0;
          const physical = lstatSync(statePath, {bigint: true});
          if (!physical.isFile() || physical.isSymbolicLink() || physical.size < 0n || physical.size > BigInt(MAX_BYTES))
            throw Error('windows-client.normal-owner-byte-limit');
          // Charge the evolving owner plus a candidate/serialization working
          // copy before opening its temporary file. The same bounded working
          // space covers synchronous physical read/validation; it is not a
          // separately retained buffer for each authenticated request.
          // Before actual normal admission, the historical snapshot objects
          // remain separately retained/charged. Known admission retires them;
          // the evolving live root still receives full physical verification.
          return 2 * Math.max(Number(physical.size), normalMutation?.candidate_bytes ?? 0)
            + (physicalRepresentation ? Buffer.byteLength(physicalRepresentation.bytes) : 0) + 8192;
        },
        assert_current: assertPhysical,
        confirm_successful_commit: () => {
          assertPhysical();
          if (historicalArtifactsRetired || !successfulPersist || phase !== 'committed') throw Error('windows-client.held-reconnect-cas-not-known');
          return freezeResult({candidate_private_record_digest: candidate.record_digest,
            qualification_digest: qualification.qualification_digest, private_commit_identity_digest: candidateIdentity.root,
            private_process_digest: digestValue({host_name: hostname(), process_id: process.pid, birth_ref: candidateIdentity.birth})});
        },
        verify_received_reply: (request, delivered) => {
          assertPhysical();
          if (!successfulPersist || phase !== 'committed' || !reconnectAckAttempted || !reconnectCommit
            || delivered !== reconnectReceivedDelivery || !isHeldReconnectDeliveryOwnedBy(delivered, heldQuarantine, api)
            || !validHeldReconnectReceiptRequest(request, delivered.delivery, reconnectCommit.intent, reconnectCommit.commit)
            || request.request_digest !== reconnectReceiptRequest?.request_digest)
            throw Error('windows-client.held-reconnect-receipt-unverified');
          const material = heldReconnectReceiptMaterial(delivered.delivery);
          const expected = createHmac('sha256', settlementKey).update('are-held-reconnect-receipt/v1\n').update(canonicalJson(material)).digest();
          if (!timingSafeEqual(expected, Buffer.from(request.receipt_authentication, 'hex')))
            throw Error('windows-client.held-reconnect-receipt-authentication');
          assertPhysical(); return true;
        },
        normal_release_causes: () => {
          assertPhysical();
          if (normalPhase !== 'held' || !qualificationInFlight) throw Error('windows-client.normal-settlement-unavailable');
          return ['held-quarantine-binding', 'qualification-in-flight',
            ...(recoveredRendezvousHistory ? ['restored-accepted-history'] : []),
            ...(recoveredRetirementHistory ? ['restored-retired-history'] : []),
            ...(recoveredQualificationHistory ? ['restored-qualified-history'] : [])].sort();
        },
        retire_normal_preparation: receipt => {
          assertPhysical();
          if(normalPhase==='settling')return false;
          if(normalPhase!=='admitted' || !normalAdmission || normalAdmission.receipt!==receipt
            || knownRecoveryRelease!==receipt || !isNormalRecoveryAdmissionOwnedBy(normalAdmission,heldQuarantine,api))
            throw Error('windows-client.normal-settlement-unverified');
          // The known admission now owns this generation. The intermediate
          // preparation is already revoked; keep its evidence in the journal,
          // not another permanently retained constructor capability.
          normalPreparation=null;heldQuarantineBinding=null;
          // These one-shot capabilities have already been revoked by the
          // gateway. Do not keep a second constructor-owned receipt graph in
          // normal mode. Their journal evidence and operation's historical
          // private roots remain intact; attempt flags still reject replay.
          reconnectCommit=null;reconnectReceivedDelivery=null;reconnectReceiptRequest=null;
          reconnectAcknowledgement=null;adoptedController=null;
          // Normal-mode physical verification uses the live owner record,
          // captured epoch and intrinsic original root identity, never these
          // superseded full snapshots. Original/candidate digests, complete
          // history and qualification evidence remain in the durable owners.
          original=null;candidate=null;candidateBytes=null;basis=null;
          historicalArtifactsRetired=true;
          historicalRetainedBytes=2*Buffer.byteLength(JSON.stringify({qualification}))+8192;
          return true;
        },
        confirm_normal_settlement: intent => {
          assertPhysical();
          if (normalPhase !== 'settling' || intent !== normalPreparation?.intent
            || !isNormalRecoveryPreparationOwnedBy(normalPreparation, heldQuarantine, api))
            throw Error('windows-client.normal-settlement-unverified');
          return true;
        },
        normal_request_retained_bytes: () => {
          requireOpen();
          if (normalPhase !== 'admitted') throw Error('windows-client.normal-request-unverified');
          // Normal owner/candidate working space already covers synchronous
          // physical reads. This request retains only intrinsic root identity
          // and record digest, not another complete private-file buffer.
          return 4096;
        },
        verify_normal_request: (value, message, requestKey, receipt) => {
          assertPhysical();
          if (normalPhase !== 'admitted' || !normalAdmission || receipt !== normalAdmission.receipt
            || !isNormalRecoveryAdmissionOwnedBy(normalAdmission, heldQuarantine, api)
            || !validRecoveredOwnerAdmission(value) || !plainOriginData(message)
            || value.release_acknowledgement_digest !== receipt.acknowledgement_digest
            || value.connection_epoch_digest !== connection_epoch_digest || value.private_record_digest !== record.record_digest
            || value.message_digest !== digestValue(message) || value.request_key_digest !== digestValue(requestKey ?? null))
            throw Error('windows-client.normal-request-unverified');
          const {owner_authentication: ignored, ...material} = value;
          const expected = createHmac('sha256', settlementKey).update(canonicalJson(material)).digest();
          const physical = heldPrivateFiles(record, null), processDigest = digestValue({host_name: hostname(), process_id: process.pid, birth_ref: physical.birth});
          if (value.private_process_digest !== processDigest || !timingSafeEqual(expected, Buffer.from(value.owner_authentication, 'hex')))
            throw Error('windows-client.normal-request-authentication');
          const rootIdentity = readCoverageFile(statePath, MAX_BYTES).identity,
            recordDigest=record.record_digest;
          return Object.freeze({retained_bytes: 4096, assert_current: () => {
            assertPhysical(); const after = readCoverageFile(statePath, MAX_BYTES);
            if (record.record_digest!==recordDigest || after.identity!==rootIdentity
              || normalMutation?.phase==='renamed') throw Error('windows-client.normal-request-root-stale');
            // assertPhysical checks all current bytes against this owner's
            // exact canonical record. Matching the intrinsically captured
            // record digest and physical generation makes that the ORIGINAL
            // snapshot too, without a duplicated permanent file buffer.
            assertPrivateRepresentation(record,after.bytes);
            return true;
          }});
        }});
      reconnectOperation = operation; heldReconnectOperations.set(operation, api);
      assertPhysical();
      heldQuarantine.begin_reconnect_commit(basis, operation); assertPhysical();
      qualificationInFlight = true; expectedRevision++;
      const guard = () => {assertPhysical(); heldQuarantine.assert_current(); assertPhysical();};
      const writePhaseGuard = (stage, identity) => {
        if (stage === 'after-rename' && phase === 'original') {
          if (typeof identity !== 'string') throw Error('windows-client.held-reconnect-rename-unverified');
          writtenIdentity = identity; phase = 'renamed';
        }
        guard();
      };
      persist(next, {guard_window: false, qualification_token: operation, commit_guard: guard,
        write_phase_guard: writePhaseGuard, observer: persistence_observer});
      // Only a successful return from the EXISTING writer sets this fact.
      // Matching durable bytes after an exception never reconstruct it.
      phase = 'committed'; successfulPersist = true; heldPrivateIdentity = candidateIdentity; guard();
      const commit = heldQuarantine.finish_reconnect_commit(operation);
      if (!isHeldReconnectCommitOwnedBy(commit, heldQuarantine, api)) throw Error('windows-client.held-reconnect-commit-unverified');
      commit.assert_current(); assertPhysical(); reconnectCommit = commit; return commit;
    } catch (error) {qualificationFaulted = true; stopHeldQuarantine(); throw error;}
  }
  function acknowledgeHeldReconnect(...args) {
    try {
      requireOpen();
      if (reconnectAckAttempted) throw Error('windows-client.held-reconnect-ack-already-attempted');
      reconnectAckAttempted = true;
      const commit = args[0];
      if (args.length !== 1 || !settlementKey || !reconnectOperation || !reconnectCommit || commit !== reconnectCommit
        || !isHeldReconnectCommitOwnedBy(commit, heldQuarantine, api))
        throw Error('windows-client.held-reconnect-ack-unavailable');
      commit.assert_current(); reconnectOperation.assert_current();
      // This assignment happens only AFTER the actual gateway call returned.
      // Durable delivery bytes, copied capabilities and the original ACK do
      // not establish that this live private controller received a fresh reply.
      const delivered = heldQuarantine.deliver_reconnect_commit(reconnectOperation);
      if (!isHeldReconnectDeliveryOwnedBy(delivered, heldQuarantine, api)
        || !validHeldReconnectDelivery(delivered.delivery, commit.intent, commit.commit))
        throw Error('windows-client.held-reconnect-delivery-unverified');
      delivered.assert_current(); reconnectOperation.assert_current(); reconnectReceivedDelivery = delivered;
      const material = heldReconnectReceiptMaterial(delivered.delivery);
      const signed = {...material, receipt_authentication: createHmac('sha256', settlementKey)
        .update('are-held-reconnect-receipt/v1\n').update(canonicalJson(material)).digest('hex')};
      reconnectReceiptRequest = freezeResult({...signed, request_digest: digestValue(signed)});
      const ack = heldQuarantine.acknowledge_reconnect_commit(reconnectOperation, delivered, reconnectReceiptRequest);
      if (!isHeldReconnectAcknowledgementOwnedBy(ack, heldQuarantine, api)
        || !validHeldReconnectAcknowledgement(ack.acknowledgement, reconnectReceiptRequest, delivered.delivery, commit.intent, commit.commit))
        throw Error('windows-client.held-reconnect-ack-unverified');
      ack.assert_current(); reconnectOperation.assert_current();
      // Receipt only: qualification, restored-history and independent fault
      // causes remain held. Same-child controller adoption is a later phase.
      reconnectAcknowledgement = ack; return ack;
    } catch (error) {qualificationFaulted = true; stopHeldQuarantine(); throw error;}
  }
  function adoptHeldReconnect(...args) {
    try {
      requireOpen();
      if (reconnectAdoptionAttempted) throw Error('windows-client.held-adoption-already-attempted');
      reconnectAdoptionAttempted = true;
      const ack = args[0];
      if (args.length !== 1 || !reconnectOperation || !reconnectAcknowledgement || ack !== reconnectAcknowledgement
        || !isHeldReconnectAcknowledgementOwnedBy(ack, heldQuarantine, api))
        throw Error('windows-client.held-adoption-unavailable');
      reconnectOperation.assert_current();
      const adopted = heldQuarantine.adopt_reconnect_controller(reconnectOperation, ack);
      if (!isHeldControllerAdoptionOwnedBy(adopted, heldQuarantine, api))
        throw Error('windows-client.held-adoption-owner-unverified');
      adopted.assert_current(); reconnectOperation.assert_current();
      // Only exclusive I/O custody changes here. The actual q/private/source
      // supervisor and every independent hold stay owned and unchanged.
      adoptedController = adopted; return adopted;
    } catch (error) {qualificationFaulted = true; stopHeldQuarantine(); throw error;}
  }
  function settleHeldReconnect(...args) {
    try {
      requireOpen();
      if (normalSettlementAttempted) throw Error('windows-client.normal-settlement-already-attempted');
      normalSettlementAttempted = true;
      const adopted = args[0];
      if (args.length !== 1 || adopted !== adoptedController || !reconnectOperation
        || !isHeldControllerAdoptionOwnedBy(adopted, heldQuarantine, api) || normalPhase !== 'held')
        throw Error('windows-client.normal-settlement-unavailable');
      reconnectOperation.assert_current(); adopted.assert_current();
      const causes = reconnectOperation.normal_release_causes();
      normalPreparation = heldQuarantine.prepare_normal_admission(reconnectOperation, adopted);
      if (!isNormalRecoveryPreparationOwnedBy(normalPreparation, heldQuarantine, api)
        || digestValue(normalPreparation.intent.release_causes) !== digestValue(causes))
        throw Error('windows-client.normal-preparation-unverified');
      normalPreparation.assert_current(); reconnectOperation.assert_current();
      // Synchronous known-owner transition only; no other cause is cleared.
      if (acknowledgementHoldCauses.size !== 1 || acknowledgementHoldCauses.get('held-quarantine-binding') !== heldQuarantine
        || record.pending_turn || record.pending_acknowledgement || record.pending_steer || admissionWindow
        || qualificationFaulted || heldQuarantineFaulted || retirementFaulted || retirementInFlight)
        throw Error('windows-client.normal-settlement-independent-hold');
      for (const row of record.accepted_turns) requalifiedHistoricalTurns.add(digestValue({threadId: row.thread_id, turnId: row.turn_id}));
      normalRootIdentity = heldPrivateFiles(record, null).root;
      acknowledgementHoldCauses.delete('held-quarantine-binding');
      recoveredRendezvousHistory = false; recoveredRetirementHistory = false; recoveredQualificationHistory = false;
      qualificationInFlight = false; normalPhase = 'settling';
      reconnectOperation.assert_current();
      const admitted = heldQuarantine.commit_normal_admission(reconnectOperation, normalPreparation);
      if (!isNormalRecoveryAdmissionOwnedBy(admitted, heldQuarantine, api)) throw Error('windows-client.normal-admission-unverified');
      normalAdmission = admitted; knownRecoveryRelease = admitted.receipt; normalPhase = 'admitted';
      invalidateHistoryCoverage(); admitted.assert_current(); reconnectOperation.assert_current();
      return admitted;
    } catch (error) {qualificationFaulted = true; stopHeldQuarantine(); throw error;}
  }
  function captureHistoryCoverage(selection=undefined) {
    try {
    if(selection!==undefined && (!plainOriginData(selection) || Reflect.ownKeys(selection).join(',')!=='complete'
      || selection.complete!==true || !origin_association_phase))throw Error('windows-client.complete-history-selection-invalid');
    requireOpen();invalidateHistoryCoverage();
    const posture=()=>({acknowledgement_held:acknowledgementHoldCauses.size>0,retirement_faulted:retirementFaulted,
      restored_acknowledgement_intent:recoveredAcknowledgementIntent!==null,restored_prepared_intent:recoveredPreparedIntent!==null,
      restored_accepted_history:recoveredRendezvousHistory,restored_retired_history:recoveredRetirementHistory,
      retirement_in_flight:retirementInFlight,admission_window_present:admissionWindow!==null});
    const assertOwner=()=>{
      requireOpen();
      if(process.platform==='win32' || historyCoverageRevision===null || !acknowledgement_phase || !require_admission_rendezvous || !bound || consumer_id!=='codex:human-chat'
        || !record || !DIGEST.test(connection_epoch_digest??'') || assert_connection_current?.()!==true)
        throw Error('windows-client.history-coverage-unavailable');
      const lockFile=readCoverageFile(lock.lockPath,16384),rootFile=readCoverageFile(statePath,MAX_BYTES);
      const held=coverageFileIdentity(fstatSync(lock.descriptor,{bigint:true}));
      let namedLock;
      try{namedLock=validateLockRecord(JSON.parse(lockFile.bytes));assertPrivateRepresentation(record,rootFile.bytes);}
      catch{throw Error('windows-client.history-coverage-owner-drift');} // Never echo private parse contents.
      if(lockFile.identity!==held || namedLock.lock_digest!==lock.record.lock_digest)
        throw Error('windows-client.history-coverage-owner-drift');
      return rootFile.identity;
    };
    // Read-only capture deliberately does not call requireAcknowledgementConnection:
    // restored history is expected to remain held while its evidence is collected.
    const fileIdentity=assertOwner(),root=record.record_digest,epoch=connection_epoch_digest,ownerPosture=posture(),revision=historyCoverageRevision;
    const manifest=materializePrivateHistoryCoverage(record,epoch,ownerPosture,revision,{complete:selection?.complete===true});
    if(assertOwner()!==fileIdentity || historyCoverageRevision!==revision || record.record_digest!==root
      || digestValue(posture())!==digestValue(ownerPosture))throw Error('windows-client.history-coverage-stale');
    const capture=Object.freeze({manifest,assert_current:()=>{
      try {
        const currentFile=assertOwner();
        if(activeHistoryCoverage!==capture || !ownedHistoryCoverageCaptures.has(capture)
          || historyCoverageRevision!==revision || currentFile!==fileIdentity || record.record_digest!==root
          || connection_epoch_digest!==epoch || digestValue(posture())!==digestValue(ownerPosture))
          throw Error('windows-client.history-coverage-stale');
        return true;
      }catch(error){if(activeHistoryCoverage===capture)invalidateHistoryCoverage();if(heldQuarantine)stopHeldQuarantine();throw error;}
    }});
    activeHistoryCoverage=capture;ownedHistoryCoverageCaptures.add(capture);historyCoverageOwners.set(capture,api);return capture;
    }catch(error){if(heldQuarantine)stopHeldQuarantine();throw error;}
  }
  function close() {
    if (closed) return;
    admissionWindow?.hold('owner-closed');
    closed = true;
    if (activePrivateRootWrite) privateRootWriteOperations.delete(activePrivateRootWrite);
    activePrivateRootWrite = null;
    physicalRepresentation = null;
    if(heldQuarantine)stopHeldQuarantine();
    if(knownRecoveryRelease)historyQualificationBridge?.abort_settlement();
    settlementKey?.fill(0);
    if(historyQualification)qualificationOperations.delete(historyQualification);
    if(activeQualificationCommit)qualificationCommits.delete(activeQualificationCommit);
    if(reconnectOperation)heldReconnectOperations.delete(reconnectOperation);
    ownedRecoveryStates.delete(api);
    invalidateHistoryCoverage();
    closeSync(lock.descriptor);
    const current = readLock(lock.lockPath);
    if (current.lock_digest === lock.record.lock_digest) unlinkSync(lock.lockPath);
  }
  const api=Object.freeze({bind_gateway: bindGateway, record_thread: recordThread,
    ...(held_quarantine_phase?{bind_held_quarantine:bindHeldQuarantine,assert_held_quarantine_current:assertHeldQuarantine,
      held_representation_retained_bytes:()=>{requireOpen();return normalPhase==='held' && physicalRepresentation
        ? Buffer.byteLength(physicalRepresentation.bytes) : 0;},
      commit_held_reconnect: commitHeldReconnect, acknowledge_held_reconnect: acknowledgeHeldReconnect,
      adopt_held_reconnect: adoptHeldReconnect, settle_held_reconnect: settleHeldReconnect,
      normal_recovery_admitted: () => normalPhase === 'admitted'}:{}),
    sign_recovered_request:(message,requestKey=null)=>{
      try {
      requireOpen();requireAcknowledgementConnection();
      if(!knownRecoveryRelease || !settlementKey || !plainOriginData(message))throw Error('windows-client.recovered-owner-admission-unavailable');
      if(['turn/steer','thread/compact/start'].includes(message.method))throw Error('windows-client.recovered-owner-method-unqualified');
      if(message.method==='thread/resume' && ((!validEmptyThreadResumeParams(message.params) && !validTerminalThreadResumeParams(message.params))
        || !nonEmptyString(requestKey) || !record.thread_ids.includes(message.params.threadId)
        || record.pending_turn || record.pending_acknowledgement || record.pending_steer
        || record.retired_turns.some(r=>r.intent.thread_id===message.params.threadId)
        || (validEmptyThreadResumeParams(message.params)
          ? record.accepted_turns.some(r=>r.thread_id===message.params.threadId)
            || record.continuation_handoffs.some(r=>r.thread_id===message.params.threadId)
          : !record.accepted_turns.some(r=>r.thread_id===message.params.threadId)
            || record.continuation_handoffs.some(r=>r.thread_id===message.params.threadId && r.status==='consumed' && r.terminal===null))))
        throw Error('windows-client.recovered-owner-method-unqualified');
      const referencedTurn=message.params?.turnId??message.params?.expectedTurnId??message.params?.request?.turn_id;
      const referencedThread=message.params?.threadId??message.params?.request?.thread_id;
      if(referencedTurn!==undefined && nativeTurnHeld(referencedThread,referencedTurn))
        throw Error('windows-client.recovered-owner-historical-turn-held');
      if(message.method==='turn/start') {
        if(!record.pending_turn || record.pending_turn.thread_id!==message.params?.threadId || record.pending_turn.request_key!==requestKey
          || !admissionWindow)throw Error('windows-client.recovered-owner-turn-unbound');
        admissionWindow.assert_live();
      }
      const named=readCoverageFile(lock.lockPath,16384),root=readCoverageFile(statePath,MAX_BYTES);
      if(named.identity!==coverageFileIdentity(fstatSync(lock.descriptor,{bigint:true}))
        || validateLockRecord(JSON.parse(named.bytes)).lock_digest!==lock.record.lock_digest)throw Error('windows-client.recovered-owner-admission-stale');
      assertPrivateRepresentation(record,root.bytes);
      for(const entry of record.continuation_handoffs){const h=entry.handoff,r=evaluate_source_route({schema_version:'are.cli-request/v1',
        session_id:h.source_receipt.session_id,request_id:h.source_receipt.request_id,request:h.source_request});
        if(r?.ok!==true || r.kind!=='direct' || digestValue(r.receipt)!==digestValue(h.source_receipt))throw Error('windows-client.recovered-owner-admission-source-stale');}
      const birth=backendProcessBirthRef(process.pid);if(!DIGEST.test(birth??''))throw Error('windows-client.recovered-owner-admission-process-unverified');
      const material={schema_version:RECOVERED_OWNER_ADMISSION_SCHEMA,nonce:digestValue(randomUUID()),
        release_acknowledgement_digest:knownRecoveryRelease.acknowledgement_digest,private_record_digest:record.record_digest,
        private_process_digest:digestValue({host_name:hostname(),process_id:process.pid,birth_ref:birth}),
        connection_epoch_digest:connection_epoch_digest,message_digest:digestValue(message),request_key_digest:digestValue(requestKey??null)};
      const value=freezeResult({...material,owner_authentication:createHmac('sha256',settlementKey).update(canonicalJson(material)).digest('hex')});
      requireAcknowledgementConnection();if(readCoverageFile(statePath,MAX_BYTES).identity!==root.identity || !validRecoveredOwnerAdmission(value))
        throw Error('windows-client.recovered-owner-admission-stale');return value;
      }catch(error){faultRetirement();holdAcknowledgement('recovered-owner-admission-failed');throw error;}
    },
    qualify_history:qualifyHistory,
    capture_history_coverage:captureHistoryCoverage,
    assert_pending_continuation: entry => {
      requireOpen();
      if (!bound || entry?.schema_version !== CONTINUATION_PENDING_TURN_SCHEMA
        || !record.pending_turn || !samePendingTurn(record.pending_turn, entry)
        || recoveredPreparedIntent && samePendingTurn(recoveredPreparedIntent, entry)
        || continuationRow(record, record.pending_turn)?.status !== 'active')
        throw new Error('windows-client.continuation-dispatch-mismatch');
      return freezeResult(record.pending_turn);
    },
    continuation_entries: continuationEntries, retain_continuation: retainContinuation,
    originating_state: originatingState, retain_originating_continuation: retainOriginatingContinuation,
    stage_continuation_reply: (threadId, digest, reply) => updateContinuation(threadId, digest, 'stage', reply),
    consume_continuation: (threadId, digest, admission) => updateContinuation(threadId, digest, 'consume', admission),
    invalidate_continuation_admission: invalidateContinuationAdmission,
    abandon_continuation_admission: abandonContinuationAdmission,
    settle_continuation_terminal: settleContinuation,
    pending_turn_intent: pendingTurnIntent, record_turn_intent: recordTurnIntent,
    record_native_acknowledgement:recordNativeAcknowledgement,
    native_turn_held:nativeTurnHeld,
    assert_native_connection:()=>{requireOpen();requireAcknowledgementConnection();return true;},
    bind_native_connection:bindNativeConnection,
    begin_admission_window:beginAdmissionWindow,current_admission_window:currentAdmissionWindow,
    acknowledgement_mode:()=>freezeResult({selected:acknowledgement_phase,rendezvous_required:require_admission_rendezvous,
      connection_bound:connection_epoch_digest!==null,connection_epoch_digest,
      restored_history_held:recoveredRendezvousHistory||recoveredRetirementHistory||recoveredQualificationHistory,
      ...(retirement_phase?{retirement_selected:true,retired_history_held:recoveredRetirementHistory}:{}),
      ...(origin_association_phase?{origin_associations_selected:true}:{}),
      ...(history_qualification_phase?{history_qualification_selected:true,history_qualification_in_flight:qualificationInFlight,
        ...(held_quarantine_phase?{held_quarantine_selected:true,held_quarantine_bound:heldQuarantineBinding!==null,
          held_quarantine_faulted:heldQuarantineFaulted}:{}),
        hold_causes:[...acknowledgementHoldCauses.keys(),
          ...(retirementFaulted?['retirement-fault']:[]),
          ...(retirementInFlight?['retirement-in-flight']:[]),
          ...(qualificationFaulted?['qualification-fault']:[]),
          ...(admissionWindow?['admission-window-active']:[]),
          ...(recoveredAcknowledgementIntent?['restored-acknowledgement-intent']:[]),
          ...(recoveredPreparedIntent?['restored-prepared-intent']:[]),
          ...(recoveredRendezvousHistory?['restored-accepted-history']:[]),
          ...(recoveredRetirementHistory?['restored-retired-history']:[]),
          ...(recoveredQualificationHistory?['restored-qualified-history']:[]),
          ...(qualificationInFlight?['qualification-in-flight']:[])].sort(),
        history_qualification_faulted:qualificationFaulted,qualified_history_held:recoveredQualificationHistory,
      history_qualification_count:record?.history_qualifications?.length??0,
      writer_success_selected:settlementKey!==null,recovery_released:knownRecoveryRelease!==null}:{}),authority_effect:'none'}),
    pending_native_acknowledgement:()=>{requireOpen();return freezeResult(record?.pending_acknowledgement??null);},
    consume_pending_prompt: consumePendingPrompt, invalidate_pending_prompt: invalidatePendingPrompt,
    pending_steer_intent: pendingSteerIntent, record_steer_intent: recordSteerIntent,
    clear_steer_intent: clearSteerIntent,
    has_unresolved_turn_intent: () => { requireOpen(); return record?.pending_turn !== null && record?.pending_turn !== undefined; },
    last_turn_result: lastTurnResult, accepted_turn_results: acceptedTurnResults,
    settle_turn_intent: settleTurnIntent,
    settle_recovered_turn_intent: settleRecoveredTurnIntent, reject_turn_intent: rejectTurnIntent,
    retire_rejected_turn:retireRejectedTurn,
    retired_turn_results:()=>{requireOpen();return freezeResult(record?.retired_turns??[]);},
    thread_ids: () => [...(record?.thread_ids ?? [])],
    thread_binding: threadId => record?.thread_bindings?.find(entry => entry.thread_id === threadId) ?? null,
    resume_token: () => record?.resume_token ?? null,
    state_path: statePath, close});
  ownedRecoveryStates.add(api);return api;
}
