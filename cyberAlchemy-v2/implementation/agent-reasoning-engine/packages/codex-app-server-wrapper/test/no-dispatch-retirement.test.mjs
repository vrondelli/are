import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createWindowsClientRecoveryState, verifyRetiringRecoveryRecord,
  verifyAcknowledgedRecoveryRecord} from '../src/windows-client-recovery-state.mjs';
import {materializeTurnRejectionProof} from '../src/turn-rejection-proof.mjs';
import {RETIRING_RECOVERY_SCHEMA, validTurnRetirement, validUnconsumedRetirementIntent,
  MAX_RETIRED_TURN_RECEIPTS} from '../src/no-dispatch-retirement.mjs';
import {digestValue, sha256HexText} from '../src/canonical.mjs';
import {materializeNativeAcknowledgement} from '../src/native-acknowledgement-contract.mjs';
import {GATEWAY_CONNECTED_SCHEMA} from '../src/gateway.mjs';
import {stagedContinuationPacket, retainedContinuationBinding} from '../src/client-continuation-state.mjs';
import {decide} from '../../../src/decision-cli.mjs';

const sourceTest = process.platform === 'win32' ? test.skip : test;
const hash = c => c.repeat(64), epoch = hash('1'), errorDigest = hash('2');
const gateway = resumed => ({schema_version: GATEWAY_CONNECTED_SCHEMA, ok: true, consumer_id: 'codex:human-chat', resumed,
  continuity: {resume_token: 'retirement-fixture', resume_token_digest: digestValue('retirement-fixture')}});
const rejection = query => materializeTurnRejectionProof({consumer_id: 'codex:human-chat', thread_id: query.threadId,
  request_key: query.requestKey, request_binding_digest: query.requestBindingDigest,
  connection_epoch_digest: query.connectionEpochDigest, response_digest: hash('3'), response_error_digest: query.responseErrorDigest});

// Real locked CAS/fsync owner; injected trusted reader is an offline seam, NOT
// a gateway/native provenance qualification. Actual host/CLI join is A4.3.
function fixture(t, {reader = rejection, observer = null} = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'are-turn-retirement-')), path = join(directory, 'state.json'), states = [];
  let current = true, time = 0, calls = 0;
  const options = {path, consumer_id: 'codex:human-chat', acknowledgement_phase: true, require_admission_rendezvous: true,
    retirement_phase: true, connection_epoch_digest: epoch, assert_connection_current: () => current,
    admission_clock: () => time, persistence_observer: observer,
    read_turn_rejection: async query => {calls += 1; assert.ok(Object.isFrozen(query)); return reader(query);}};
  const state = createWindowsClientRecoveryState(options); states.push(state);
  t.after(() => {for (const owner of states) owner.close(); rmSync(directory, {recursive: true, force: true});});
  state.bind_gateway(gateway(false)); state.record_thread('thread-a');
  const intent = {schema_version: 'are.codex-client-pending-turn/v3', thread_id: 'thread-a', request_key: 'first',
    text_digest: hash('a'), request_binding_digest: hash('b'), cwd: directory,
    created_at: '2026-10-12T00:00:00Z', prompt_admission: null};
  const read = () => JSON.parse(readFileSync(path, 'utf8'));
  return {directory, path, state, options, intent, read, calls: () => calls,
    setTime: value => {time = value;}, loseConnection: () => {current = false;},
    track: owner => states.push(owner),
    begin: (entry = intent, options = {}) => {state.record_turn_intent(entry); return state.begin_admission_window(entry, options);}};
}
async function failRpc(window) {
  await assert.rejects(window.wait_for(Promise.reject(Error('fixture RPC rejected'))), /fixture RPC rejected/);
  assert.equal(window.inspect().reason, 'rpc-failed');
}
function ackFor(intent) {
  const material = {schema_version: 'are.codex-model-entry-receipt/v1', source: 'direct',
    thread_ref: `backend-thread:${digestValue(intent.thread_id)}`, request_binding_digest: intent.request_binding_digest,
    route_id: 'CA2-ROUTE-IMPLEMENT', plan_context_digest: null, authority_effect: 'none'};
  for (const key of ['forwarded_message_digest','objective_resolution_digest','objective_state_digest','objective_id_digest',
    'requirement_continuity_digest','route_decision_digest','context_envelope_digest','semantic_state_digest','reasoning_checkpoint_digest']) material[key] = hash('e');
  const receipt = {...material, receipt_digest: digestValue(material)}, nativeId = 'native-turn';
  const observation = {kind: 'turn-start-accepted', thread_ref: material.thread_ref, turn_ref: digestValue(nativeId),
    request_key_digest: digestValue(intent.request_key), request_digest: intent.request_binding_digest, response_digest: hash('f')};
  return materializeNativeAcknowledgement({thread_id: intent.thread_id, request_key: intent.request_key,
    request_binding_digest: intent.request_binding_digest, prompt_sha256: intent.text_digest, connection_epoch_digest: epoch,
    native_turn_id: nativeId, host_observation: {...observation, observation_digest: digestValue(observation)}, model_entry_receipt: receipt});
}
function continued(f) {
  const scope = {objective_kind: 'implement', requested_effects: ['implementation'], target_refs: ['bounded-tests'], constraints: ['Offline fixtures only']};
  const source = {schema_version: 'are.cli-request/v1', session_id: 'retirement-source', request_id: 'original', request: {
    raw_request: 'Implement bounded tests', ...scope, field_postures: {request_id: 'inferred', raw_request: 'explicit', objective_kind: 'explicit',
      requested_effects: 'inferred', target_refs: 'inferred', constraints: 'inferred', evidence_refs: 'absent'}}};
  const route = decide('route', source); assert.equal(route.kind, 'direct');
  const h = decide('continue', {...source, previous_receipt: route.receipt, continuation: {
    completion: {completion_id: 'step', status: 'completed', continuation_required: true, evidence_refs: ['offline']},
    options: [{option_id: 'next', route_id: 'CA2-ROUTE-IMPLEMENT', effect_classes: ['implementation'], reversible: true, owner_gate_ref: 'fixture'}],
    next_action: {objective_id: 'bounded-objective', action_id: 'next', description: 'Continue bounded tests', scope, authorization_ref: 'fixture'}}}).result.handoff;
  assert.ok(h); f.state.retain_continuation('thread-a', h);
  const raw_reply = 'continue', reply_request_id = 'original-reply';
  f.state.stage_continuation_reply('thread-a', h.handoff_digest, {cwd: f.directory, raw_reply, reply_request_id, continuation_plan: null,
    semantic_assessment: {schema_version: 'are.semantic-continuation-assessment/v1', session_id: h.session_id,
      reply_request_id, reply_sha256: sha256HexText(raw_reply), handoff_digest: h.handoff_digest,
      decision: 'continue', scope_changed: false, assessment_source: 'caller-semantic'}});
  const row = f.state.continuation_entries()[0], packet = stagedContinuationPacket(row);
  const {prompt_admission, ...original} = f.intent;
  return {...original, schema_version: 'are.codex-client-pending-turn/v4', text_digest: packet.reply_sha256,
    continuation_dispatch: {schema_version: 'are.continuation-dispatch-reference/v1', input_digest: packet.input_digest,
      entry_digest: packet.entry_digest, handoff_digest: h.handoff_digest, semantic_binding_digest: retainedContinuationBinding(row).binding_digest}};
}

for (const mode of ['initial', 'continued']) sourceTest(`atomic retirement preserves exact ${mode} association and never creates acceptance`, async t => {
  const f = fixture(t), intent = mode === 'continued' ? continued(f) : f.intent, window = f.begin(intent);
  const history = f.state.continuation_entries();
  await failRpc(window);
  assert.throws(() => f.state.assert_native_connection(), /held/);
  assert.equal(f.state.native_turn_held(intent.thread_id, 'unverified-native'), true);
  const row = await f.state.retire_rejected_turn(intent, errorDigest);
  assert.equal(validTurnRetirement(row), true); assert.deepEqual(row.intent, intent);
  assert.equal(verifyRetiringRecoveryRecord(f.read()), true);
  assert.equal(verifyAcknowledgedRecoveryRecord(f.read()), false, 'old v9 reader cannot silently admit v10');
  assert.equal(f.read().schema_version, RETIRING_RECOVERY_SCHEMA);
  assert.equal(f.state.pending_turn_intent(), null); assert.equal(f.read().pending_acknowledgement, null);
  assert.equal(f.read().last_turn_result, null); assert.deepEqual(f.state.accepted_turn_results(), []);
  assert.deepEqual(f.state.continuation_entries(), history, 'retirement never rolls back or consumes the staged reply');
  assert.equal(window.inspect().status, 'retired'); window.close();
  assert.equal(f.state.assert_native_connection(), true, 'only this sole local RPC hold was released');
  assert.throws(() => f.state.record_turn_intent(intent), /retired-key-reused/);
  await assert.rejects(f.state.retire_rejected_turn(intent, errorDigest), /retirement-unbound/);
  assert.equal(f.calls(), 1);
});

sourceTest('retirement is explicit, cannot accept an uploaded proof and requires a fixed owner reader', async t => {
  const f = fixture(t);
  for (const change of [{retirement_phase: false}, {retirement_phase: 'yes'}, {read_turn_rejection: null},
    {acknowledgement_phase: false}, {require_admission_rendezvous: false}, {consumer_id: 'codex:foreign'}]) {
    assert.throws(() => createWindowsClientRecoveryState({...f.options, path: join(f.directory, 'invalid.json'), ...change}), /retirement-selection-invalid/);
  }
  const w = f.begin(); await failRpc(w);
  await assert.rejects(f.state.retire_rejected_turn(f.intent, rejection({threadId: 'thread-a', requestKey: 'first',
    requestBindingDigest: hash('b'), connectionEpochDigest: epoch, responseErrorDigest: errorDigest})), /retirement-unbound/);
  assert.equal(f.calls(), 0); assert.ok(f.state.pending_turn_intent());
});

for (const reason of ['timeout','http-disconnected','terminal-before-settlement','native-failed','native-interrupted',
  'owner-closed','connection-unavailable','admission-invalidated','retention-failed','proof-unavailable','clock-invalid']) {
  sourceTest(`a later ${reason} cannot hide behind the first rpc-failed hold`, async t => {
    const f = fixture(t), w = f.begin(); await failRpc(w); w.hold(reason);
    assert.equal(w.inspect().reason, 'rpc-failed');
    await assert.rejects(f.state.retire_rejected_turn(f.intent, errorDigest), /retirement-held/);
    assert.equal(f.calls(), 0); assert.deepEqual(f.state.pending_turn_intent(), f.intent);
  });
}

for (const change of [{thread_id: 'foreign'}, {request_key: 'foreign'}, {request_binding_digest: hash('c')},
  {connection_epoch_digest: hash('c')}, {response_error_digest: hash('c')}]) {
  sourceTest(`retirement refuses mismatching trusted-reader evidence ${Object.keys(change)[0]}`, async t => {
    const f = fixture(t, {reader: query => {
      const {rejection_digest, ...fields} = rejection(query);
      return materializeTurnRejectionProof({...fields, ...change});
    }}), w = f.begin();
    await failRpc(w); await assert.rejects(f.state.retire_rejected_turn(f.intent, errorDigest), /proof-unverified/);
    assert.deepEqual(f.state.pending_turn_intent(), f.intent); assert.deepEqual(f.state.retired_turn_results(), []);
    assert.throws(() => f.state.assert_native_connection(), /held/);
  });
}

for (const situation of ['ACK', 'consumed']) sourceTest(`${situation} evidence cannot be retired`, async t => {
  const f = fixture(t), w = f.begin(), ack = ackFor(f.intent);
  if (situation === 'ACK') f.state.record_native_acknowledgement(f.intent, ack);
  else f.state.consume_pending_prompt(f.intent, {native_turn_id: ack.native_turn_id, event_digest: hash('c'),
    prepared_evidence_digest: hash('d'), model_entry_receipt_digest: ack.model_entry_receipt.receipt_digest, status: 'consumed'});
  await failRpc(w); const before = readFileSync(f.path, 'utf8');
  await assert.rejects(f.state.retire_rejected_turn(f.intent, errorDigest), /retirement-unbound/);
  assert.equal(readFileSync(f.path, 'utf8'), before); assert.equal(f.calls(), 0);
});

for (const phase of ['before-commit', 'after-commit']) for (const fault of ['write', 'connection', 'deadline']) {
  sourceTest(`retirement ${fault} at ${phase} retains exact uncertainty across restart`, async t => {
    let armed = false, f;
    f = fixture(t, {observer: observed => {
      if (!armed || observed !== phase) return;
      if (fault === 'write') throw Error('fixture-write-failure');
      if (fault === 'connection') f.loseConnection(); else f.setTime(30000);
    }});
    const w = f.begin(); await failRpc(w); armed = true;
    await assert.rejects(f.state.retire_rejected_turn(f.intent, errorDigest));
    const disk = f.read(); assert.equal(verifyRetiringRecoveryRecord(disk), true);
    assert.equal(disk.pending_turn === null, phase === 'after-commit');
    assert.equal(disk.retired_turns.length, phase === 'after-commit' ? 1 : 0);
    if (phase === 'after-commit') assert.deepEqual(disk.retired_turns[0].intent, f.intent);
    else assert.deepEqual(disk.pending_turn, f.intent);
    assert.deepEqual(disk.accepted_turns, []); assert.throws(() => f.state.assert_native_connection(), /held/);
    f.state.close();
    const next = createWindowsClientRecoveryState({...f.options, persistence_observer: null,
      admission_clock: () => 0, assert_connection_current: () => true}); f.track(next); next.bind_gateway(gateway(true));
    assert.throws(() => next.assert_native_connection(), /held/, 'restart cannot reconstruct permission from pending=null');
    await assert.rejects(next.retire_rejected_turn(f.intent, errorDigest), /retirement-unbound/);
  });
}

sourceTest('successful retirement restart still requires actual owner history requalification and explicit v10 selection', async t => {
  const f = fixture(t), w = f.begin(); await failRpc(w); await f.state.retire_rejected_turn(f.intent, errorDigest); f.state.close();
  assert.throws(() => createWindowsClientRecoveryState({...f.options, retirement_phase: false, read_turn_rejection: null}), /retirement-selection-required/);
  const next = createWindowsClientRecoveryState(f.options); f.track(next); next.bind_gateway(gateway(true));
  assert.equal(next.pending_turn_intent(), null); assert.equal(next.retired_turn_results().length, 1);
  assert.equal(next.acknowledgement_mode().retirement_selected, true);
  assert.equal(next.acknowledgement_mode().retired_history_held, true);
  assert.equal(next.acknowledgement_mode().restored_history_held, true);
  assert.throws(() => next.record_turn_intent({...f.intent, request_key: 'next'}), /held/);
});

for (const phase of ['before-temp-open','after-temp-open','after-temp-write','after-temp-fsync','after-temp-close',
  'after-rename','before-directory-open','before-directory-fsync','after-directory-fsync']) {
  sourceTest(`retirement storage failure at ${phase} preserves pending or committed association without temp debris`, async t => {
    let armed = false;
    const f = fixture(t, {observer: observed => {if (armed && observed === phase) throw Error('fixture-storage-failure');}});
    const w = f.begin(); await failRpc(w); armed = true;
    await assert.rejects(f.state.retire_rejected_turn(f.intent, errorDigest), /fixture-storage-failure/);
    const committed = ['after-rename','before-directory-open','before-directory-fsync','after-directory-fsync'].includes(phase);
    assert.equal(verifyRetiringRecoveryRecord(f.read()), true);
    assert.equal(f.read().retired_turns.length, committed ? 1 : 0);
    assert.deepEqual(committed ? f.read().retired_turns[0].intent : f.read().pending_turn, f.intent);
    assert.equal(fs.readdirSync(f.directory).some(name => name.endsWith('.tmp')), false);
    assert.throws(() => f.state.assert_native_connection(), /held/);
    f.state.close();
    const next = createWindowsClientRecoveryState({...f.options, persistence_observer: null}); f.track(next); next.bind_gateway(gateway(true));
    assert.throws(() => next.assert_native_connection(), /held/);
  });
}

for (const shortWrite of ['partial','zero']) sourceTest(`actual locked writer handles ${shortWrite} syscall writes without publishing a truncated retirement`, async t => {
  const f = fixture(t), w = f.begin(); await failRpc(w);
  const write = fs.writeSync; let calls = 0;
  fs.writeSync = (fd, buffer, offset, length) => {
    calls += 1;
    return shortWrite === 'zero' ? 0 : write(fd, buffer, offset, Math.min(length, 7));
  };
  syncBuiltinESMExports();
  try {
    if (shortWrite === 'zero') await assert.rejects(f.state.retire_rejected_turn(f.intent, errorDigest), /write-incomplete/);
    else await f.state.retire_rejected_turn(f.intent, errorDigest);
  } finally {fs.writeSync = write; syncBuiltinESMExports();}
  assert.equal(verifyRetiringRecoveryRecord(f.read()), true);
  assert.equal(f.read().retired_turns.length, shortWrite === 'zero' ? 0 : 1);
  if (shortWrite === 'zero') assert.deepEqual(f.state.pending_turn_intent(), f.intent);
  else assert.ok(calls > 1, 'same owned writer completes actual short writes before rename');
  assert.equal(fs.readdirSync(f.directory).some(name => name.endsWith('.tmp')), false);
});

for (const oldVersion of ['v8', 'v9']) sourceTest(`explicit ${oldVersion} to v10 migration preserves pending work and ACK evidence without release`, t => {
  const f = fixture(t), path = join(f.directory, 'older.json');
  const oldOptions = oldVersion === 'v8' ? {path, consumer_id: 'codex:human-chat'}
    : {...f.options, path, retirement_phase: false, read_turn_rejection: null};
  const old = createWindowsClientRecoveryState(oldOptions); f.track(old); old.bind_gateway(gateway(false));
  old.record_thread('thread-a'); old.record_turn_intent(f.intent);
  let proof = null;
  if (oldVersion === 'v9') {
    old.begin_admission_window(f.intent); proof = ackFor(f.intent); old.record_native_acknowledgement(f.intent, proof);
  }
  assert.equal(JSON.parse(readFileSync(path)).schema_version, `are.codex-windows-client-recovery/${oldVersion}`);
  old.close();
  const next = createWindowsClientRecoveryState({...f.options, path}); f.track(next); next.bind_gateway(gateway(true));
  assert.deepEqual(next.pending_turn_intent(), f.intent);
  assert.deepEqual(next.pending_native_acknowledgement()?.proof ?? null, proof);
  const saved = JSON.parse(readFileSync(path)); assert.equal(verifyRetiringRecoveryRecord(saved), true);
  assert.deepEqual(saved.retired_turns, []); assert.throws(() => next.assert_native_connection(), /held/);
});

sourceTest('an asynchronous reader cannot retire after private-root drift, and concurrent retirement is refused', async t => {
  let resolveProof;
  const f = fixture(t, {reader: query => new Promise(resolve => {resolveProof = () => resolve(rejection(query));})}), w = f.begin();
  await failRpc(w);
  const pending = f.state.retire_rejected_turn(f.intent, errorDigest);
  await assert.rejects(f.state.retire_rejected_turn(f.intent, errorDigest), /retirement-unbound/);
  f.state.record_thread('thread-b'); resolveProof();
  await assert.rejects(pending, /retirement-state-drift/);
  assert.deepEqual(f.state.pending_turn_intent(), f.intent); assert.deepEqual(f.state.retired_turn_results(), []);
});

sourceTest('reader await rechecks the cleaned deadline and current connection', async t => {
  for (const cause of ['deadline', 'connection']) {
    let resolveProof;
    const f = fixture(t, {reader: query => new Promise(resolve => {resolveProof = () => resolve(rejection(query));})}), w = f.begin();
    await failRpc(w); const pending = f.state.retire_rejected_turn(f.intent, errorDigest);
    if (cause === 'deadline') f.setTime(30000); else f.loseConnection();
    resolveProof(); await assert.rejects(pending, /retirement-held/); assert.ok(f.state.pending_turn_intent());
  }
});

sourceTest('a reader that never returns is bounded by the original remaining deadline, and its late proof cannot commit', async t => {
  let resolveProof;
  const f = fixture(t, {reader: query => new Promise(resolve => {resolveProof = () => resolve(rejection(query));})});
  const w = f.begin(f.intent, {timeout_ms: 20}); await failRpc(w);
  await assert.rejects(f.state.retire_rejected_turn(f.intent, errorDigest), /retirement-held/);
  const before = readFileSync(f.path, 'utf8'); resolveProof(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(readFileSync(f.path, 'utf8'), before); assert.deepEqual(f.state.pending_turn_intent(), f.intent);
  assert.equal(f.state.retired_turn_results().length, 0);
});

sourceTest('CAS corruption refuses retirement without repairing or overwriting foreign private bytes', async t => {
  let resolveProof;
  const f = fixture(t, {reader: query => new Promise(resolve => {resolveProof = () => resolve(rejection(query));})}), w = f.begin();
  await failRpc(w); const pending = f.state.retire_rejected_turn(f.intent, errorDigest);
  writeFileSync(f.path, '{}', {mode: 0o600}); resolveProof();
  await assert.rejects(pending, /recovery-state-invalid/);
  assert.equal(readFileSync(f.path, 'utf8'), '{}'); assert.deepEqual(f.state.pending_turn_intent(), f.intent);
  assert.throws(() => f.state.assert_native_connection(), /held/);
});

sourceTest('retired root rejects resealed key collisions, cap, association changes and downgrade', async t => {
  const f = fixture(t), w = f.begin(); await failRpc(w); await f.state.retire_rejected_turn(f.intent, errorDigest);
  const original = f.read();
  for (const edit of [r => r.retired_turns.push(r.retired_turns[0]), r => r.pending_turn = f.intent,
    r => r.retired_turns = Array(MAX_RETIRED_TURN_RECEIPTS + 1).fill(r.retired_turns[0]),
    r => r.retired_turns[0].intent.text_digest = hash('f'),
    r => {r.schema_version = 'are.codex-windows-client-recovery/v9';}]) {
    const copy = structuredClone(original); edit(copy); const {record_digest, ...material} = copy;
    copy.record_digest = digestValue(material); assert.equal(verifyRetiringRecoveryRecord(copy), false);
    if (copy.schema_version.endsWith('/v9')) assert.equal(verifyAcknowledgedRecoveryRecord(copy), false);
  }
  const acceptedConflict = structuredClone(original);
  const accepted = {schema_version: 'are.codex-client-accepted-turn/v2', thread_id: f.intent.thread_id,
    request_key: f.intent.request_key, turn_id: 'native-accepted', text_digest: f.intent.text_digest,
    request_binding_digest: f.intent.request_binding_digest, accepted_at: '2026-10-12T00:00:00Z'};
  acceptedConflict.accepted_turns = [accepted]; acceptedConflict.last_turn_result = accepted;
  const {record_digest, ...conflictingMaterial} = acceptedConflict;
  acceptedConflict.record_digest = digestValue(conflictingMaterial);
  assert.equal(verifyRetiringRecoveryRecord(acceptedConflict), false);
  assert.equal(validUnconsumedRetirementIntent({...f.intent, prompt_admission: {status: 'consumed'}}), false);
  let reads = 0; const hostile = {...f.intent};
  Object.defineProperty(hostile, 'cwd', {get() {reads += 1; return f.directory;}});
  assert.equal(validUnconsumedRetirementIntent(hostile), false); assert.equal(reads, 0);
});

sourceTest('continued retirement root refuses loss or revision of its exact staged history', async t => {
  const f = fixture(t), intent = continued(f), w = f.begin(intent); await failRpc(w);
  await f.state.retire_rejected_turn(intent, errorDigest);
  for (const edit of [r => r.continuation_handoffs = [], r => {
    const row = r.continuation_handoffs[0]; row.reply.raw_reply = 'revised';
    const {entry_digest, ...material} = row; row.entry_digest = digestValue(material);
  }]) {
    const root = f.read(); edit(root); const {record_digest, ...material} = root; root.record_digest = digestValue(material);
    assert.equal(verifyRetiringRecoveryRecord(root), false);
  }
});

// Open Questions: actual gateway/HTTP/CLI joins, old-reader migration and real
// restored-history requalification remain HC-04.A4.3/full A4; no native launch.
