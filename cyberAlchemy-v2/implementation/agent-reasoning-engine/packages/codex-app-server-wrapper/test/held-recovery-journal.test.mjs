import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,readFileSync,writeFileSync,renameSync,chmodSync,rmSync,symlinkSync,linkSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {digestValue} from '../src/canonical.mjs';
import {createFileGatewaySessionStore,createMemoryGatewaySessionStore,captureHeldRecoveryHistory,
  isOwnedHeldRecoveryJournalCapture,isHeldRecoveryJournalOwnedBy} from '../src/gateway-session-store.mjs';
import {validHeldRecoveryJournalEvidence} from '../src/held-recovery-journal.mjs';
import {createPersistentGateway} from '../src/gateway.mjs';
import {materializePrivateRootFrontier, validPrivateRootFrontier} from '../src/private-root-frontier.mjs';
import {validHeldReconnectBasis} from '../src/held-reconnect-basis.mjs';
import {materializeRecoveryHistoryBatch} from '../src/recovery-history-batch.mjs';
import {materializeRecoveryHistoryReservation,recoveryHistoryReservationQuery} from '../src/recovery-history-reservation.mjs';
import {materializeRecoveryHistoryConfirmation} from '../src/recovery-history-confirmation.mjs';
import {PRIVATE_HISTORY_WRITER_SUCCESS_SCHEMA} from '../src/private-history-writer-success.mjs';
import {materializeHistoryFinish,materializeHistoryFinishAck} from '../src/recovery-history-finish.mjs';
import {HISTORY_RELEASE_REQUEST_SCHEMA,materializeHistoryRelease,materializeHistoryReleaseAck} from '../src/recovery-history-release.mjs';
import {materializePrivateRootWriteIntent, materializePrivateRootWriteKnown,
  validPrivateRootWriteHistory, validPrivateRootWriteIntent, validPrivateRootWriteKnown,
  MAX_PRIVATE_ROOT_WRITE_ROWS} from '../src/private-root-write-history.mjs';

const hash=c=>c.repeat(64),consumer='codex:human-chat';
test('reconnect basis validates descriptors before reading version selectors',()=>{
  let calls=0;const input={};Object.defineProperty(input,'schema_version',{enumerable:true,get(){calls++;return 'are.held-reconnect-basis/v2';}});
  assert.equal(validHeldReconnectBasis(input),false);assert.equal(calls,0);
});
function material() {
  const proof=materializeRecoveryHistoryBatch({batch_id:hash('1'),coverage_digest:hash('2'),private_record_digest:hash('3'),
    connection_epoch_digest:hash('4'),gateway_core_digest:hash('5'),revision:1,thread_histories:[],accepted:[],retired:[],staged:[]});
  const hold=materializeRecoveryHistoryReservation(proof,recoveryHistoryReservationQuery(proof,
    {candidate_private_record_digest:hash('6'),qualification_id:hash('7')}),hash('8'));
  const confirmation=materializeRecoveryHistoryConfirmation(hold,{private_owner_digest:hash('9'),
    private_commit_identity_digest:hash('a'),qualification_digest:hash('b')});
  const success={schema_version:PRIVATE_HISTORY_WRITER_SUCCESS_SCHEMA,finish_id:hash('c'),
    ...Object.fromEntries(['reservation_id','reservation_digest','qualification_id','qualification_digest','private_record_digest',
      'confirmation_digest','connection_epoch_digest','private_commit_identity_digest','batch_digest'].map(k=>[k,confirmation[k]])),
    private_process_digest:hash('d'),successful_private_cas:true,historical:true,admission:'held',authority_effect:'none',writer_authentication:hash('e')};
  // Journal integrity fixtures, not a runtime authenticated private writer.
  const finish=materializeHistoryFinish(success,1),finishAck=materializeHistoryFinishAck(finish,1);
  const request={schema_version:HISTORY_RELEASE_REQUEST_SCHEMA,release_id:hash('f'),
    ...Object.fromEntries(['finish_id','reservation_digest','confirmation_digest','qualification_id','qualification_digest','private_record_digest',
      'private_commit_identity_digest','private_process_digest','batch_digest','connection_epoch_digest'].map(k=>[k,success[k]])),
    writer_success_digest:digestValue(success),finish_receipt_digest:finish.finish_receipt_digest,finish_acknowledgement_digest:finishAck.acknowledgement_digest,
    release_causes:['qualification-in-flight','restored-accepted-history'],historical:true,admission:'release-pending',authority_effect:'none',release_authentication:hash('0')};
  const release=materializeHistoryRelease(request,2),releaseAck=materializeHistoryReleaseAck(release,2);
  return {hold,confirmation,success,finish,finishAck,request,release,releaseAck};
}
function fixture(t,{phase='reserved',fault=null,maximum=16*1024*1024}={}) {
  const dir=mkdtempSync(join(tmpdir(),'are-held-journal-')),path=join(dir,'journal.jsonl');
  let now=0,clockOverrun=null,armed=false,store;
  const create=()=>createFileGatewaySessionStore({path,maximum_bytes:maximum,held_recovery_clock:()=>{
    if(clockOverrun!==null && --clockOverrun===0){now+=30001;clockOverrun=null;}return now;},
    write_observer:e=>{if(armed && e.phase===fault)throw Error('offline-held-journal-write-uncertain');}});
  store=create();const append=(kind,content)=>store.append({event_kind:kind,consumer_id:consumer,content}),m=material();
  t.after(()=>{try{store.close();}finally{rmSync(dir,{recursive:true,force:true});}});
  assert.equal(append('session-started',{lane:'interaction-bound',backend_adapter_id:'codex-app-server/v1',resume_token_digest:hash('1')}).ok,true);
  assert.equal(append('dispatch-intent',{request_key:'original',method:'turn/start',binding_digest:hash('2')}).ok,true);
  assert.equal(append('dispatch-outcome',{request_key:'original',response:{result:{}},response_digest:hash('3')}).ok,true);
  const events=[['recovery-history-reserved',{reservation:m.hold}],['recovery-history-confirmed',{confirmation:m.confirmation}],
    ['recovery-history-finish',{finish:m.finish,writer_success:m.success}],
    ['delivery-enqueued',{delivery:{sequence:1,message:{jsonrpc:'2.0',id:'finish',result:m.finish}}}],
    ['delivery-acknowledged',{through_sequence:1}],['recovery-history-finish-acknowledged',{acknowledgement:m.finishAck}],
    ['recovery-history-release',{release:m.release,request:m.request}],
    ['delivery-enqueued',{delivery:{sequence:2,message:{jsonrpc:'2.0',id:'release',result:m.release}}}],
    ['delivery-acknowledged',{through_sequence:2}],['recovery-history-release-acknowledged',{acknowledgement:m.releaseAck}]];
  const end={reserved:0,'physically-confirmed':1,'finish-delivery-unknown':2,'finish-ack-unknown':3,'finish-acknowledged':5,
    'release-delivery-unknown':6,'release-ack-unknown':7,'release-acknowledged-historical':9}[phase];
  for(const [kind,content] of events.slice(0,end+1)){const result=append(kind,content);assert.equal(result.ok,true,kind+':'+JSON.stringify(result.reason_codes));}
  return {dir,path,m,get store(){return store;},append,advance:v=>{now=v;},overrun:()=>{clockOverrun=2;},arm:()=>{armed=true;},
    reopen:()=>{store.close();armed=false;store=create();return store;}};
}
function privateWrite(session, rows = [], changes = {}) {
  const previous = rows.at(-1);
  const anchor = {kind: 'ordinary-release', reservation_digest: session.recovery_history_hold.reservation_digest,
    settlement_digest: session.recovery_history_release_acknowledgement.acknowledgement_digest,
    private_record_digest: session.recovery_history_hold.candidate_private_record_digest,
    private_commit_identity_digest: session.recovery_history_confirmation.private_commit_identity_digest,
    connection_epoch_digest: session.recovery_history_hold.connection_epoch_digest};
  const intent = materializePrivateRootWriteIntent({schema_version: 'are.private-root-write-intent/v1',
    consumer_id: consumer, resume_token_digest: session.resume_token_digest,
    write_id: digestValue(['owned-write-fixture', rows.length]), sequence: rows.length + 1,
    anchor, previous_commit_digest: previous?.commit?.commit_digest ?? null,
    original_private_record_digest: previous?.intent.candidate_private_record_digest ?? anchor.private_record_digest,
    original_private_commit_identity_digest: previous?.commit?.private_commit_identity_digest ?? anchor.private_commit_identity_digest,
    candidate_private_record_digest: digestValue(['candidate-root-fixture', rows.length]),
    historical: true, admission: 'held', authority_effect: 'none', ...changes});
  const commit = materializePrivateRootWriteKnown({schema_version: 'are.private-root-write-known/v1',
    intent_digest: intent.intent_digest, private_commit_identity_digest: digestValue(['physical-root-fixture', rows.length]), private_process_digest: hash('d'),
    successful_private_cas: true, known_directory_fsync: true,
    historical: true, admission: 'held', authority_effect: 'none'}, intent);
  return {intent, commit};
}
test('later ordinary root intent and known outcome survive cold replay and compaction without releasing the hold', t => {
  const f = fixture(t, {phase: 'release-acknowledged-historical'}), original = f.store.getSession(consumer);
  let rows = [];
  for (let i = 0; i < 3; i++) {
    const row = privateWrite(f.store.getSession(consumer), rows);
    assert.equal(f.append('private-root-write-intent', {intent: row.intent}).ok, true);
    assert.equal(f.store.getSession(consumer).private_root_writes.at(-1).commit, null);
    assert.equal(f.append('private-root-write-known', {commit: row.commit}).ok, true);
    rows = [...rows, row];
  }
  assert.equal(validPrivateRootWriteHistory(rows, f.store.getSession(consumer)), true);
  const expected = f.store.getSession(consumer);
  assert.equal(f.store.compact().ok, true); f.reopen();
  assert.deepEqual(f.store.getSession(consumer), expected);
  assert.deepEqual(f.store.getSession(consumer).recovery_history_hold, original.recovery_history_hold);
  assert.equal(f.store.hasRecoveryHistoryHold(), true);
  const capture = captureHeldRecoveryHistory(f.store, consumer);
  assert.equal(capture.assert_current(), true); assert.equal(capture.evidence.admission, 'held');
  assert.deepEqual(capture.read_session().private_root_writes, rows); capture.close();
});
test('unknown later-root intent stays unresolved across close, cold replay and compaction', t => {
  const f = fixture(t, {phase: 'release-acknowledged-historical'});
  const row = privateWrite(f.store.getSession(consumer));
  assert.equal(f.append('private-root-write-intent', {intent: row.intent}).ok, true);
  assert.deepEqual(f.append('dispatch-intent', {request_key: 'after-unknown-write', method: 'turn/start',
    binding_digest: hash('2')}).reason_codes, ['gateway.session-store-private-root-write-unsettled']);
  assert.deepEqual(f.append('private-root-write-intent', {intent: row.intent}).reason_codes,
    ['gateway.session-store-private-root-write-unsettled']);
  assert.equal(f.append('session-closed', {}).ok, true);
  assert.equal(f.store.compact().ok, true); f.reopen();
  const session = f.store.getSession(consumer);
  assert.equal(session.private_root_writes.at(-1).commit, null);
  assert.equal(session.status, 'closed');
  assert.deepEqual(f.append('session-started', {lane: 'interaction-bound', backend_adapter_id: 'codex-app-server/v1',
    resume_token_digest: session.resume_token_digest}).reason_codes, ['gateway.session-store-private-root-write-unsettled']);
  assert.equal(f.append('private-root-write-known', {commit: row.commit}).ok, true);
  assert.deepEqual(f.append('private-root-write-known', {commit: row.commit}).reason_codes,
    ['gateway.session-store-private-root-write-known-invalid']);
  assert.equal(f.store.getSession(consumer).status, 'closed');
});
test('checkpoint cannot erase, complete, reorder or rewrite later-root history', t => {
  const f = fixture(t, {phase: 'release-acknowledged-historical'}), row = privateWrite(f.store.getSession(consumer));
  assert.equal(f.append('private-root-write-intent', {intent: row.intent}).ok, true);
  const snapshot = f.store.getSession(consumer);
  for (const private_root_writes of [[], [row], [{...row, commit: {...row.commit, known_directory_fsync: false}}]]) {
    assert.deepEqual(f.append('session-checkpoint', {session: {...snapshot, private_root_writes}}).reason_codes,
      ['gateway.session-store-private-root-write-checkpoint-invalid']);
    assert.deepEqual(f.store.getSession(consumer), snapshot);
  }
  const without = {...snapshot}; delete without.private_root_writes;
  assert.deepEqual(f.append('session-checkpoint', {session: without}).reason_codes,
    ['gateway.session-store-private-root-write-checkpoint-invalid']);
  assert.equal(f.store.compact().ok, true); f.reopen();
  assert.deepEqual(f.store.getSession(consumer), snapshot);
});
test('later-root history refuses rehashed gaps, wrong roots, foreign session, wrong anchor and no fsync', t => {
  const f = fixture(t, {phase: 'release-acknowledged-historical'}), session = f.store.getSession(consumer);
  const first = privateWrite(session), second = privateWrite(session, [first]);
  const rows = [first, second];
  assert.equal(validPrivateRootWriteHistory(rows, session), true);
  for (const changes of [{sequence: 3}, {previous_commit_digest: hash('e')},
    {original_private_record_digest: hash('e')}, {resume_token_digest: hash('e')}, {write_id: first.intent.write_id},
    {original_private_commit_identity_digest: hash('e')},
    {anchor: {...second.intent.anchor, connection_epoch_digest: hash('e')}},
    {anchor: {...second.intent.anchor, kind: 'held-admitted'}},
    {anchor: {...second.intent.anchor, settlement_digest: hash('e')}}]) {
    const bad = privateWrite(session, [first], changes);
    assert.equal(validPrivateRootWriteHistory([first, bad], session), false, JSON.stringify(changes));
  }
  assert.equal(validPrivateRootWriteHistory([second, first], session), false);
  assert.equal(validPrivateRootWriteHistory([{...first, commit: null}, second], session), false);
  assert.equal(validPrivateRootWriteHistory(rows, {...session, consumer_id: 'foreign'}), false);
  assert.equal(validPrivateRootWriteHistory(rows, {...session, recovery_history_release_acknowledgement: undefined}), false);
  assert.equal(validPrivateRootWriteHistory(rows, {...session, backend_adapter_id: 'deepseek-harness-web/are-v1'}), false);
  assert.equal(validPrivateRootWriteHistory(Array(MAX_PRIVATE_ROOT_WRITE_ROWS + 1).fill(first), session), false);
  for (const changes of [{successful_private_cas: false}, {known_directory_fsync: false}, {authority_effect: 'authorized'},
    {admission: 'admitted'}, {private_process_digest: 'unknown'}, {note: 'private'}]) {
    const {commit_digest, ...material} = {...first.commit, ...changes};
    assert.equal(validPrivateRootWriteKnown({...material, commit_digest: digestValue(material)}, first.intent), false);
  }
  const {commit_digest, ...foreignWriter} = {...first.commit, private_process_digest: hash('e')};
  assert.equal(validPrivateRootWriteHistory([{intent: first.intent,
    commit: {...foreignWriter, commit_digest: digestValue(foreignWriter)}}], session), false);
  const unchangedContent = privateWrite(session, [], {candidate_private_record_digest: first.intent.original_private_record_digest});
  assert.equal(validPrivateRootWriteHistory([unchangedContent], session), true,
    'same-content CAS still changes the physical root and must be retained');
  const accessor = {...first.intent}; Object.defineProperty(accessor, 'write_id', {get() {throw Error('must-not-read');}});
  assert.equal(validPrivateRootWriteIntent(accessor), false);
  assert.equal(Object.isFrozen(first.intent.anchor), true);
});
test('later-root intent cannot precede known original settlement', t => {
  const settled = fixture(t, {phase: 'release-acknowledged-historical'});
  const row = privateWrite(settled.store.getSession(consumer));
  for (const phase of ['reserved', 'physically-confirmed', 'finish-acknowledged', 'release-ack-unknown']) {
    const f = fixture(t, {phase});
    assert.equal(f.append('private-root-write-intent', {intent: row.intent}).ok, false);
    assert.equal(f.store.getSession(consumer).private_root_writes, undefined);
  }
});
for (const eventKind of ['private-root-write-intent', 'private-root-write-known'])
test(`uncertain ${eventKind} append never publishes success and retains exact physical history on reopen`, t => {
  const f = fixture(t, {phase: 'release-acknowledged-historical', fault: 'after-append'});
  const row = privateWrite(f.store.getSession(consumer));
  if (eventKind === 'private-root-write-known')
    assert.equal(f.append('private-root-write-intent', {intent: row.intent}).ok, true);
  const before = f.store.getSession(consumer); f.arm();
  const content = eventKind === 'private-root-write-intent' ? {intent: row.intent} : {commit: row.commit};
  assert.equal(f.append(eventKind, content).ok, false);
  assert.deepEqual(f.store.getSession(consumer), before);
  assert.deepEqual(f.append(eventKind, content).reason_codes, ['gateway.session-store-write-uncertain']);
  f.reopen();
  const retained = f.store.getSession(consumer).private_root_writes;
  assert.deepEqual(retained, [{intent: row.intent, commit: eventKind === 'private-root-write-known' ? row.commit : null}]);
  assert.equal(f.store.hasRecoveryHistoryHold(), true);
  assert.equal(f.store.compact().ok, true); f.reopen();
  assert.deepEqual(f.store.getSession(consumer).private_root_writes, retained);
});
for (const known of [false, true])
test(`later-root history retains independent live admission guards before backend construction (known=${known})`, async t => {
  const f = fixture(t, {phase: 'release-acknowledged-historical'}), row = privateWrite(f.store.getSession(consumer));
  assert.equal(f.append('private-root-write-intent', {intent: row.intent}).ok, true);
  if (known) assert.equal(f.append('private-root-write-known', {commit: row.commit}).ok, true);
  let spawns = 0;
  const gateway = createPersistentGateway({listen_path: join(f.dir, 'gateway.sock'), session_store: f.store,
    backend: {command: process.env.ARE_OFFLINE_PINNED_EXECUTABLE_FIXTURE_PATH ??
      '/mnt/c/Users/vlad_/.codex/bin/wsl/d04c9d9044dd4815/codex'},
    expected_codex_version: 'codex-cli 0.162.0-alpha.17.2', allow_held_recovery_quarantine: true,
    wrapper_factory: () => ({}), spawn_impl: () => {spawns++; throw Error('must-not-spawn');}});
  try {
    await gateway.start();
    const before = readFileSync(f.path), capture = captureHeldRecoveryHistory(f.store, consumer);
    assert.throws(() => gateway.begin_held_recovery_quarantine(capture), known
      ? /^Error: gateway\.held-quarantine-old-owner-unverified$/
      : /^Error: gateway\.private-root-frontier-write-unsettled$/);
    assert.equal(spawns, 0); assert.deepEqual(readFileSync(f.path), before);
    assert.equal(capture.assert_current(), true); capture.close();
  } finally {await gateway.close();}
});
test('current-root frontier preserves original settlement and folds only contiguous known physical writes', t => {
  const f = fixture(t, {phase: 'release-acknowledged-historical'});
  const original = f.store.getSession(consumer), before = materializePrivateRootFrontier(original);
  assert.equal(before.private_record_digest, original.recovery_history_hold.candidate_private_record_digest);
  assert.equal(before.private_commit_identity_digest, original.recovery_history_confirmation.private_commit_identity_digest);
  let rows = [];
  for (let i = 0; i < 3; i++) {
    const row = privateWrite(f.store.getSession(consumer), rows);
    assert.equal(f.append('private-root-write-intent', {intent: row.intent}).ok, true);
    assert.throws(() => materializePrivateRootFrontier(f.store.getSession(consumer)), /write-unsettled/);
    assert.equal(f.append('private-root-write-known', {commit: row.commit}).ok, true); rows = [...rows, row];
  }
  const session = f.store.getSession(consumer), current = materializePrivateRootFrontier(session);
  assert.equal(validPrivateRootFrontier(current), true); assert.equal(Object.isFrozen(current), true);
  assert.equal(current.private_record_digest, rows.at(-1).intent.candidate_private_record_digest);
  assert.equal(current.private_commit_identity_digest, rows.at(-1).commit.private_commit_identity_digest);
  assert.equal(current.completed_write_count, 3); assert.equal(current.completed_cycle_count, 0);
  assert.equal(current.original_candidate_private_record_digest, before.private_record_digest);
  assert.equal(current.private_write_prefix_digest, digestValue(rows));
  assert.deepEqual(materializePrivateRootFrontier(session, {cycle_count: 0, write_count: 0}), before);
  assert.deepEqual(session.recovery_history_hold, original.recovery_history_hold);
  assert.equal(f.store.compact().ok, true); f.reopen();
  assert.deepEqual(materializePrivateRootFrontier(f.store.getSession(consumer)), current);
});
test('root frontier rejects accessors, open selectors, impossible counts and unsealed values without changing history', t => {
  const f = fixture(t, {phase: 'release-acknowledged-historical'}), s = f.store.getSession(consumer);
  const current = materializePrivateRootFrontier(s), bytes = readFileSync(f.path);
  for (const selection of [{cycle_count: -1}, {write_count: 1}, {cycle_count: 0.5}, {write_count: NaN}, {extra: true}])
    assert.throws(() => materializePrivateRootFrontier(s, selection));
  const getters = {...s}; Object.defineProperty(getters, 'private_root_writes', {get() {throw Error('must-not-read-getter');}});
  assert.throws(() => materializePrivateRootFrontier(getters), /frontier-input-invalid/);
  for (const changes of [{completed_write_count: -1}, {completed_cycle_count: 33}, {admission: 'admitted'},
    {authority_effect: 'authorized'}, {private_record_digest: 'not-a-hash'}, {extra: 'private'}]) {
    const {frontier_digest, ...material} = {...current, ...changes};
    assert.equal(validPrivateRootFrontier({...material, frontier_digest: digestValue(material)}), false);
  }
  assert.deepEqual(readFileSync(f.path), bytes);
});
test('fresh capture after a known write matches full cold replay without reviving the old capture', t => {
  const f = fixture(t, {phase: 'release-acknowledged-historical'});
  const first = captureHeldRecoveryHistory(f.store, consumer);
  assert.equal(f.append('delivery-enqueued', {delivery: {sequence: 3,
    message: {jsonrpc: '2.0', method: 'are/owned-projection-test', params: {status: 'read-only'}}}}).ok, true);
  assert.throws(() => first.assert_current());
  const next = captureHeldRecoveryHistory(f.store, consumer);
  const snapshot = next.read_session();
  assert.equal(snapshot.deliveries.length, 1);
  assert.equal(next.evidence.admission, 'held');
  assert.equal(next.evidence.unacknowledged_delivery_count, 1);
  next.close(); f.reopen();
  const cold = captureHeldRecoveryHistory(f.store, consumer);
  assert.deepEqual(cold.read_session(), snapshot);
  assert.equal(cold.evidence.session_digest, next.evidence.session_digest);
  cold.close();
});

test('legacy line formatting takes full physical validation, not the identical-writer fast path', t => {
  const f = fixture(t, {phase: 'release-acknowledged-historical'});
  const snapshot = f.store.getSession(consumer);
  const source = readFileSync(f.path, 'utf8');
  f.store.close();
  writeFileSync(f.path, source.trimEnd().split('\n').map(line => '  ' + line + '  \n').join(''));
  f.reopen();
  const capture = captureHeldRecoveryHistory(f.store, consumer);
  assert.deepEqual(capture.read_session(), snapshot);
  assert.equal(capture.assert_current(), true);
  capture.close();
});
for(const phase of ['reserved','physically-confirmed','finish-delivery-unknown','finish-ack-unknown','finish-acknowledged',
  'release-delivery-unknown','release-ack-unknown','release-acknowledged-historical'])
test(`actual held file journal captures ${phase} as historical HELD, never reconnect release`,t=>{
  const f=fixture(t,{phase}),before=readFileSync(f.path),cap=captureHeldRecoveryHistory(f.store,consumer);
  assert.equal(isOwnedHeldRecoveryJournalCapture(cap),true);assert.equal(isHeldRecoveryJournalOwnedBy(cap,f.store),true);
  assert.equal(isOwnedHeldRecoveryJournalCapture({...cap}),false);assert.equal(validHeldRecoveryJournalEvidence(cap.evidence),true);
  assert.equal(cap.evidence.settlement_phase,phase);assert.equal(cap.evidence.admission,'held');assert.equal(cap.evidence.authority_effect,'none');
  assert.deepEqual(cap.read_session(),f.store.getSession(consumer));assert.equal(cap.assert_current(),true);
  assert.equal(f.store.hasRecoveryHistoryHold(),true);assert.deepEqual(readFileSync(f.path),before);
  assert.equal(Object.hasOwn(cap,'release'),false);assert.equal(Object.hasOwn(cap,'resume'),false);
  const copy={...cap.evidence,admission:'released'};delete copy.evidence_digest;
  assert.equal(validHeldRecoveryJournalEvidence({...copy,evidence_digest:digestValue(copy)}),false);
  cap.close();assert.equal(isOwnedHeldRecoveryJournalCapture(cap),false);assert.throws(cap.assert_current);
  f.reopen();const fresh=captureHeldRecoveryHistory(f.store,consumer);assert.equal(fresh.evidence.settlement_phase,phase);
  assert.equal(fresh.evidence.admission,'held');fresh.close();
});
test('reader is constructor-owned, Linux/private journal only; aliases, memory, another consumer and uploaded evidence are not owners',t=>{
  const f=fixture(t),cap=captureHeldRecoveryHistory(f.store,consumer),other=createMemoryGatewaySessionStore();
  for(const owner of [other,{...f.store},{durability:'append-only-file-fsync'},cap.evidence])assert.throws(()=>captureHeldRecoveryHistory(owner,consumer),/owner-unverified/);
  assert.equal(isHeldRecoveryJournalOwnedBy(cap,other),false);
  assert.equal(isHeldRecoveryJournalOwnedBy({},undefined),false);
  for(const id of [null,'',' padded ',{},'x'.repeat(257),'codex:absent'])assert.throws(()=>captureHeldRecoveryHistory(f.store,id));
  assert.equal(isOwnedHeldRecoveryJournalCapture(cap),false,'a genuine new capture attempt revokes previous cap');
});
for(const operation of ['invalid-append','null-append','throwing-append','valid-other-consumer-append','compact','close','second-capture'])
test(`held journal capability revokes before ${operation}, including rejected no-write attempts`,t=>{
  const f=fixture(t),cap=captureHeldRecoveryHistory(f.store,consumer),before=readFileSync(f.path);
  if(operation==='invalid-append')assert.equal(f.store.append({event_kind:'unknown',consumer_id:consumer,content:{}}).ok,false);
  if(operation==='null-append')assert.equal(f.store.append(null).ok,false);
  if(operation==='throwing-append')assert.throws(()=>f.store.append({get event_kind(){throw Error('fixture-getter');}}));
  if(operation==='valid-other-consumer-append')assert.equal(f.store.append({event_kind:'session-started',consumer_id:'codex:other',
    content:{lane:'interaction-bound',backend_adapter_id:'codex-app-server/v1',resume_token_digest:hash('2')}}).ok,true);
  if(operation==='compact')assert.equal(f.store.compact().ok,true);
  if(operation==='close')f.store.close();
  if(operation==='second-capture')captureHeldRecoveryHistory(f.store,consumer).close();
  assert.equal(isOwnedHeldRecoveryJournalCapture(cap),false);assert.throws(cap.assert_current);
  if(['invalid-append','null-append','throwing-append','close','second-capture'].includes(operation))assert.deepEqual(readFileSync(f.path),before);
});
for(const fault of ['root-copy','root-change','root-symlink','root-hardlink','root-mode','lock-copy','lock-symlink','lock-mode','parent-mode','marker','deadline','initial-deadline'])
test(`physical held journal rejects ${fault} and permanently revokes the capture`,t=>{
  const f=fixture(t),cap=captureHeldRecoveryHistory(f.store,consumer),target=fault.startsWith('lock-')?f.path+'.writer.lock':f.path;
  const before=readFileSync(target),backup=target+'.before';
  if(['root-copy','lock-copy'].includes(fault)){writeFileSync(target+'.copy',before,{mode:0o600});renameSync(target+'.copy',target);}
  if(fault==='root-change')writeFileSync(target,Buffer.concat([before,Buffer.from('\n')]),{mode:0o600});
  if(['root-symlink','lock-symlink'].includes(fault)){renameSync(target,backup);symlinkSync(backup,target);}
  if(fault==='root-hardlink')linkSync(target,target+'.hardlink');
  if(['root-mode','lock-mode'].includes(fault))chmodSync(target,0o644);
  if(fault==='parent-mode')chmodSync(f.dir,0o755);
  if(fault==='marker')writeFileSync(f.path+'.writer.lock.recovery.lock','held',{mode:0o600});
  if(fault==='deadline')f.advance(30000);
  if(fault==='initial-deadline'){cap.close();f.overrun();assert.throws(()=>captureHeldRecoveryHistory(f.store,consumer),/deadline/);}
  else assert.throws(cap.assert_current);
  assert.equal(isOwnedHeldRecoveryJournalCapture(cap),false);
  // Even restoring original bytes/permissions cannot resurrect this cap.
  if(['root-symlink','lock-symlink'].includes(fault)){unlinkSync(target);renameSync(backup,target);}
  if(['root-mode','lock-mode'].includes(fault))chmodSync(target,0o600);
  if(fault==='parent-mode')chmodSync(f.dir,0o700);
  assert.throws(cap.assert_current);
});
for(const fault of ['after-append','after-rename'])test(`uncertain ${fault} revokes held evidence until actual physical reopen`,t=>{
  const f=fixture(t,{phase:'release-acknowledged-historical',fault}),cap=captureHeldRecoveryHistory(f.store,consumer);f.arm();
  const result=fault==='after-rename'?f.store.compact():f.append('dispatch-intent',{request_key:'uncertain',method:'thread/read',binding_digest:hash('3')});
  assert.equal(result.ok,false);assert.equal(f.store.hasWriteUncertainty(),true);assert.throws(cap.assert_current);
  assert.throws(()=>captureHeldRecoveryHistory(f.store,consumer),/owner-unverified/);f.reopen();
  const fresh=captureHeldRecoveryHistory(f.store,consumer);assert.equal(fresh.evidence.admission,'held');
  assert.equal(fresh.evidence.settlement_phase,'release-acknowledged-historical');
  assert.equal(fresh.evidence.unresolved_request_count,fault==='after-append'?1:0);fresh.close();
});
test('held capture memory is bounded by the existing journal ceiling, not an invented larger admission budget',t=>{
  const f=fixture(t,{maximum:4096});assert.throws(()=>captureHeldRecoveryHistory(f.store,consumer),/retained-byte-limit/);
  assert.equal(f.store.hasRecoveryHistoryHold(),true);
});
test('journal quota refusal revokes a capture before any bytes change',t=>{
  const f=fixture(t,{maximum:65536}),cap=captureHeldRecoveryHistory(f.store,consumer),before=readFileSync(f.path);
  const result=f.store.append({event_kind:'session-started',consumer_id:'codex:oversized',content:{lane:'interaction-bound',
    backend_adapter_id:'codex-app-server/v1',resume_token_digest:'x'.repeat(70000)}});
  assert.equal(result.ok,false);assert.deepEqual(readFileSync(f.path),before);
  assert.deepEqual(result.reason_codes,['gateway.session-store-byte-limit']);
  assert.equal(isOwnedHeldRecoveryJournalCapture(cap),false);assert.throws(cap.assert_current);
});
test('even valid all-consumer external records cannot masquerade as the current constructor memory',t=>{
  const f=fixture(t),cap=captureHeldRecoveryHistory(f.store,consumer),records=readFileSync(f.path,'utf8').trim().split('\n').map(JSON.parse);
  const last=records.at(-1),m={schema_version:last.schema_version,store_id:last.store_id,sequence:last.sequence+1,
    previous_event_digest:last.event_digest,event_kind:'session-started',consumer_id:'codex:external',
    content:{lane:'interaction-bound',backend_adapter_id:'codex-app-server/v1',resume_token_digest:hash('2')},authority_effect:'none'};
  writeFileSync(f.path,records.map(v=>JSON.stringify(v)).join('\n')+'\n'+JSON.stringify({...m,event_digest:digestValue(m)})+'\n',{mode:0o600});
  assert.throws(cap.assert_current);assert.throws(()=>captureHeldRecoveryHistory(f.store,consumer),/memory-drift/);
});
test('held read projection preserves unknown new requests and does not infer readiness from an earlier release ACK',t=>{
  const f=fixture(t,{phase:'release-acknowledged-historical'});
  assert.equal(f.append('dispatch-intent',{request_key:'unknown-new-work',method:'turn/start',binding_digest:hash('3')}).ok,true);
  const cap=captureHeldRecoveryHistory(f.store,consumer);assert.equal(cap.evidence.unresolved_request_count,1);
  assert.equal(cap.evidence.admission,'held');assert.ok(cap.read_session().requests.some(r=>r.status==='outcome-unknown'));
  assert.equal(f.store.hasRecoveryHistoryHold(),true);cap.close();
});
test('closed held consumer remains closed historical evidence, not an active writer',t=>{
  const f=fixture(t,{phase:'release-acknowledged-historical'});assert.equal(f.append('session-closed',{}).ok,true);
  const cap=captureHeldRecoveryHistory(f.store,consumer);assert.equal(cap.evidence.session_posture,'closed');
  assert.equal(cap.evidence.admission,'held');cap.close();
});
test('closed evidence validator refuses getters and impossible resealed settlement phase',t=>{
  const f=fixture(t),cap=captureHeldRecoveryHistory(f.store,consumer);let called=0;
  const getter={...cap.evidence};Object.defineProperty(getter,'settlement_phase',{get(){called++;return 'reserved';}});
  assert.equal(validHeldRecoveryJournalEvidence(getter),false);assert.equal(called,0);
  const {evidence_digest,...m}=cap.evidence;
  assert.equal(validHeldRecoveryJournalEvidence({...m,settlement_phase:'release-acknowledged-historical',
    evidence_digest:digestValue({...m,settlement_phase:'release-acknowledged-historical'})}),false);cap.close();
});
test('held parent cannot become a symlink even when original journal and lock bytes/inodes are unchanged',t=>{
  const f=fixture(t),cap=captureHeldRecoveryHistory(f.store,consumer),original=f.dir+'.prior';
  renameSync(f.dir,original);
  try{symlinkSync(original,f.dir);assert.throws(cap.assert_current);}
  finally{unlinkSync(f.dir);renameSync(original,f.dir);}
  assert.equal(isOwnedHeldRecoveryJournalCapture(cap),false);assert.throws(cap.assert_current);
});
test('recorded release ACK cannot permit a second reservation to replace the immutable original hold',t=>{
  const f=fixture(t,{phase:'release-acknowledged-historical'}),cap=captureHeldRecoveryHistory(f.store,consumer),before=readFileSync(f.path);
  const result=f.append('recovery-history-reserved',{reservation:f.m.hold});
  assert.equal(result.ok,false);assert.deepEqual(readFileSync(f.path),before);
  assert.equal(isOwnedHeldRecoveryJournalCapture(cap),false);
  assert.deepEqual(f.store.getSession(consumer).recovery_history_hold,f.m.hold);
});
