import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {spawnCodexBackend} from '../src/backend.mjs';
import {createPersistentGateway} from '../src/gateway.mjs';
import {inspectPinnedExecutable, verifyInstalledSuccessorExecutable} from '../src/installed-successor-executable.mjs';
import * as executableOwner from '../src/installed-successor-executable.mjs';
import {INSTALLED_SUCCESSOR_VERSION as VERSION} from '../src/installed-successor-binding.mjs';
import {createCodexAppServerWrapper} from '../src/wrapper.mjs';
import {loadRepositoryProfile} from '../src/config.mjs';
import {createCodexHostMethodPolicy} from '../src/host-method-policy.mjs';
import {projectNativeContextMessage} from '../src/plan-requirement-projection.mjs';
import {verifyHostMethodCatalog} from '../src/host-catalog-verification.mjs';
import {semanticModulePort} from './semantic-module-fixture.mjs';
import {verifyCodexBackendInitializeVersion} from '../src/host-backend-identity.mjs';

const root = resolve(import.meta.dirname, '..');
const observation = JSON.parse(readFileSync(join(root, 'evidence/installed-codex-0162-alpha17-successor.candidate.json')));
const binary = observation.binary.path;
const sha = value => createHash('sha256').update(value).digest('hex');
const scratch = t => {
  const dir = mkdtempSync(join(tmpdir(), 'are-successor-runtime-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
};

const readDiagnostic = error => executableOwner.pinnedExecutableReadDiagnostic?.(error) ?? null;
function withFsFault(t, method, failAt, code, run) {
  const original = fs[method];
  let calls = 0, unclosed = null;
  t.mock.method(fs, method, (...args) => {
    calls++;
    if (calls === failAt) {
      if (method === 'closeSync') unclosed = args[0];
      throw Object.assign(new Error('private path /secret/owner-file and input must not escape'), {code});
    }
    return Reflect.apply(original, fs, args);
  });
  syncBuiltinESMExports();
  try {return run(() => calls);}
  finally {
    t.mock.restoreAll(); syncBuiltinESMExports();
    if (unclosed !== null) fs.closeSync(unclosed);
  }
}

for (const [stage, method, failAt, bytes] of [
  ['pathname-before', 'lstatSync', 1, 0], ['open', 'openSync', 1, 0],
  ['descriptor-before', 'fstatSync', 1, 0], ['read', 'readSync', 1, 0],
  ['descriptor-after', 'fstatSync', 2, 5], ['pathname-after', 'lstatSync', 2, 5],
  ['close', 'closeSync', 1, 5],
]) test(`descriptor read diagnostics retain closed ${stage} failure without source content`, t => {
  const command = join(scratch(t), 'fixture'); writeFileSync(command, 'bytes');
  withFsFault(t, method, failAt, 'EIO', () => {
    let error;
    try {inspectPinnedExecutable({command, expected_sha256: sha('bytes')});} catch (e) {error = e;}
    assert.ok(error, 'file failure cannot become success');
    assert.equal(error.message, 'host.successor-binary-unreadable');
    const diagnostic = readDiagnostic(error);
    assert.deepEqual(diagnostic, {schema_version: 'are.executable-read-failure/v1',
      stage, os_code: 'EIO', bytes_read: bytes, binary_invocation_attempted: false, authority_effect: 'none'});
    assert.ok(Object.isFrozen(diagnostic));
    assert.doesNotMatch(JSON.stringify({reason: error.message, diagnostic}), /private path|owner-file|\/secret|fixture/);
  });
});

test('descriptor read diagnostics preserve partial count, refuse interrupted reads and never retry', t => {
  const command = join(scratch(t), 'fixture'); writeFileSync(command, 'bytes');
  withFsFault(t, 'readSync', 2, 'EINTR', calls => {
    let error;
    try {inspectPinnedExecutable({command, expected_sha256: sha('bytes')});} catch (e) {error = e;}
    assert.equal(error?.message, 'host.successor-binary-unreadable');
    assert.equal(calls(), 2);
    assert.equal(readDiagnostic(error)?.stage, 'read');
    assert.equal(readDiagnostic(error)?.bytes_read, 5);
    assert.equal(readDiagnostic(error)?.os_code, 'EINTR');
  });
});

test('descriptor read diagnostics do not trust arbitrary errors or raw OS code strings', t => {
  const command = join(scratch(t), 'fixture'); writeFileSync(command, 'bytes');
  const foreign = Object.assign(new Error('host.successor-binary-unreadable'), {
    read_diagnostic: {stage: 'read', os_code: 'EIO'}});
  assert.equal(readDiagnostic(foreign), null);
  for (const code of [undefined, 'private /secret/code', 'A'.repeat(33), 'EPRIVATE']) {
    withFsFault(t, 'readSync', 1, code, () => {
      let error;
      try {inspectPinnedExecutable({command, expected_sha256: sha('bytes')});} catch (e) {error = e;}
      assert.equal(readDiagnostic(error)?.os_code, null);
    });
  }
});

test('descriptor close failure cannot replace the primary identity refusal', t => {
  const command = join(scratch(t), 'fixture'); writeFileSync(command, 'bytes');
  withFsFault(t, 'closeSync', 1, 'EIO', () => {
    let error;
    try {inspectPinnedExecutable({command, expected_sha256: '0'.repeat(64)});} catch (e) {error = e;}
    assert.equal(error?.message, 'host.successor-binary-digest-drift');
    assert.equal(readDiagnostic(error), null);
  });
});

test('descriptor close failure cannot replace an earlier owner read diagnostic', t => {
  const command = join(scratch(t), 'fixture'); writeFileSync(command, 'bytes');
  withFsFault(t, 'closeSync', 1, 'EIO', () => {
    t.mock.method(fs, 'readSync', () => {throw Object.assign(new Error('private input'), {code: 'EACCES'});});
    syncBuiltinESMExports();
    let error;
    try {inspectPinnedExecutable({command, expected_sha256: sha('bytes')});} catch (e) {error = e;}
    assert.equal(error?.message, 'host.successor-binary-unreadable');
    assert.equal(readDiagnostic(error)?.stage, 'read');
    assert.equal(readDiagnostic(error)?.os_code, 'EACCES');
    assert.equal(readDiagnostic(error)?.bytes_read, 0);
  });
});

test('descriptor inspector reads fixed bytes without invoking executable', t => {
  const dir = scratch(t), command = join(dir, 'not-executable');
  writeFileSync(command, 'fixture bytes');
  const result = inspectPinnedExecutable({command, expected_sha256: sha('fixture bytes')});
  assert.equal(result.ok, true);
  assert.equal(result.binary_invocation_attempted, false);
  assert.equal(result.native_behavior_qualified, false);
  assert.equal(result.later_execution_identity, 'not-locked');
  assert.throws(() => inspectPinnedExecutable({command, expected_sha256: '0'.repeat(64)}), /digest-drift/);
  assert.throws(() => inspectPinnedExecutable({command, expected_sha256: sha('fixture bytes'), platform: 'win32'}), /platform-unobserved/);
});

test('pinned descriptor reads stay within 4KiB and still verify every byte, including the final partial chunk', t => {
  const command=join(scratch(t),'bounded-read-fixture');
  const bytes=Buffer.alloc(4096*3+37,0x5a);writeFileSync(command,bytes);
  const actualRead=fs.readSync;let calls=0,total=0,maxLength=0;
  t.mock.method(fs,'readSync',(...args)=>{
    calls++;maxLength=Math.max(maxLength,args[3]);
    if(args[3]>4096)throw Object.assign(Error('fixture large-read allocation refusal'),{code:'ENOMEM'});
    const n=Reflect.apply(actualRead,fs,args);total+=n;return n;
  });syncBuiltinESMExports();
  try {
    assert.equal(inspectPinnedExecutable({command,expected_sha256:sha(bytes)}).ok,true);
    assert.equal(total,bytes.length);assert.equal(calls,5);assert.equal(maxLength,4096);
    const changed=Buffer.from(bytes);changed[changed.length-1]^=1;
    assert.throws(()=>inspectPinnedExecutable({command,expected_sha256:sha(changed)}),/digest-drift/);
  }finally{t.mock.restoreAll();syncBuiltinESMExports();}
});

test('descriptor inspector refuses symlinks, directories, missing, empty and oversized files', t => {
  const dir = scratch(t), file = join(dir, 'bytes'), link = join(dir, 'link');
  writeFileSync(file, 'bytes'); symlinkSync(file, link);
  for (const command of [dir, link, join(dir, 'missing')])
    assert.throws(() => inspectPinnedExecutable({command, expected_sha256: sha('bytes')}), /host.successor-binary-/);
  truncateSync(file, 0);
  assert.throws(() => inspectPinnedExecutable({command: file, expected_sha256: sha('')}), /file-invalid/);
  truncateSync(file, 512 * 1024 * 1024 + 1);
  assert.throws(() => inspectPinnedExecutable({command: file, expected_sha256: sha('')}), /file-invalid/);
});

test('fixed successor guard refuses wrappers and unmeasured remote peers', () => {
  for (const config of [{command: 'codex'}, {command: '/absent'},
    {command: '/absent', mode: 'websocket', url: 'ws://127.0.0.1:1234'},
    {command: '/absent', mode: 'daemon-proxy'}, {command: '/absent', command_prefix_args: ['shim']},
    {command: '/absent', command_prefix_args: 'shim'}])
    assert.throws(() => verifyInstalledSuccessorExecutable({...config, expected_codex_version: VERSION}), /host.successor-binary-/);
  assert.equal(verifyInstalledSuccessorExecutable({expected_codex_version: 'codex-cli 0.162.0-alpha.2'}), null);
});

test('native backend cannot call spawn or websocket constructor on successor identity failure', t => {
  const file = join(scratch(t), 'substitute'); writeFileSync(file, 'wrong binary');
  let spawns = 0, sockets = 0;
  const spawn = () => {spawns++;};
  class Socket {constructor() {sockets++;}}
  assert.throws(() => spawnCodexBackend({command: file, expected_codex_version: VERSION}, spawn, Socket), /digest-drift/);
  assert.throws(() => spawnCodexBackend({mode: 'websocket', url: 'ws://127.0.0.1:1234',
    expected_codex_version: VERSION}, spawn, Socket), /direct-executable-required/);
  assert.equal(spawns, 0); assert.equal(sockets, 0);
});

test('production gateway rejects substituted successor before store/factory/process effects', t => {
  const dir = scratch(t), file = join(dir, 'substitute'), store = join(dir, 'store.jsonl');
  writeFileSync(file, 'wrong binary');
  let factories = 0, spawns = 0;
  assert.throws(() => createPersistentGateway({listen_path: join(dir, 'gateway.sock'),
    backend: {command: file}, expected_codex_version: VERSION, session_store_path: store,
    wrapper_factory: () => {factories++;}, spawn_impl: () => {spawns++;}}), /digest-drift/);
  assert.equal(factories, 0); assert.equal(spawns, 0); assert.equal(existsSync(store), false);
});

test('production catalog preflight refuses wrong successor bytes before --version or generation', t => {
  const file = join(scratch(t), 'not-executable'); writeFileSync(file, 'substitute');
  const result = verifyHostMethodCatalog({command: file, expected_version: VERSION});
  assert.equal(result.ok, false); assert.equal(result.observed_codex_version, null);
  assert.equal(result.reason, 'host.successor-binary-digest-drift');
});

test('loaded successor creates the real wrapper and preserves closed server/tool admission', () => {
  const loaded = loadRepositoryProfile(join(root, 'profiles/repository-codex-0162-alpha17.candidate.json'), resolve(root, '../../../../..'));
  assert.equal(loaded.ok, true, JSON.stringify(loaded.reason_codes));
  const profile = structuredClone(loaded.value);
  profile.reasoning_state = {...profile.reasoning_state, storage_mode: 'memory', single_writer: false};
  const wrapper = createCodexAppServerWrapper({loaded_profile: profile, decision_profile: loaded.decision_profile,
    definition_catalog: loaded.definition_catalog, ontology_snapshot: loaded.ontology_snapshot,
    source_snapshot: loaded.source_snapshot, context_source_provider: loaded.context_source_provider,
    module_port: semanticModulePort()});
  try {assert.ok(wrapper.inspectState());} finally {wrapper.close();}
  const policy = createCodexHostMethodPolicy({observed_codex_version: VERSION});
  assert.equal(policy.admitted_request_count, 19);
  assert.equal(policy.gatewayClientMethodPosture({id: 1, method: 'process/spawn', params: {}}).kind, 'rejected');
  assert.equal(policy.codexServerRequestTurnPosture({id: 1, method: 'mcpServer/elicitation/request',
    params: {threadId: 'owned', turnId: null}}).kind, 'unsupported-unattributed');
});

test('real successor policy restores generated context only at its explicit trusted boundary', () => {
  const message = projectNativeContextMessage({id: 1, method: 'turn/start', params: {threadId: 'owned',
    input: [{type: 'text', text: 'read'}], approvalPolicy: 'on-request', sandboxPolicy: {type: 'readOnly'},
    additionalContext: {'cyberalchemy.are.context-basis': {kind: 'application', value: 'x'.repeat(7000)}}}});
  const policy = createCodexHostMethodPolicy({observed_codex_version: VERSION});
  assert.equal(policy.codexGatewayGeneratedParameterPosture(message).kind, 'rejected');
  assert.equal(policy.codexGatewayGeneratedParameterPosture(message, {allow_objective_context: true}).kind, 'admitted');
  const changed = structuredClone(message);
  changed.params.additionalContext['untrusted'] = {kind: 'application', value: 'unsafe'};
  assert.equal(policy.codexGatewayGeneratedParameterPosture(changed, {allow_objective_context: true}).kind, 'rejected');
  assert.equal(createCodexHostMethodPolicy().codexGatewayGeneratedParameterPosture(message,
    {allow_objective_context: true}).kind, 'rejected');
});

// No native invocation: even when the separately measured binary is available,
// the production spawn callback below is a recorder, not an OS process launch.
test('actual measured successor bytes reach production spawn callback only after the fixed guard',
  {skip: !existsSync(binary) ? 'Measured installed executable unavailable' : false}, () => {
    let calls = 0;
    const marker = {};
    const result = spawnCodexBackend({command: binary, expected_codex_version: VERSION}, (command, args) => {
      calls++; assert.equal(command, binary); assert.deepEqual(args, ['app-server', '--listen', 'stdio://']); return marker;
    });
    assert.equal(result, marker); assert.equal(calls, 1);
  });

test('real gateway explicitly selects successor policy without starting any listener or backend',
  {skip: !existsSync(binary) ? 'Measured installed executable unavailable' : false}, async t => {
    const dir = scratch(t);
    let factories = 0, spawns = 0;
    const gateway = createPersistentGateway({listen_path: join(dir, 'gateway.sock'),
      backend: {command: binary}, expected_codex_version: VERSION,
      wrapper_factory: () => {factories++;}, spawn_impl: () => {spawns++;}});
    try {
      assert.deepEqual(gateway.observeAdapters().host_method_policy, {status: 'pinned-catalog',
        codex_version: VERSION, known_request_count: 170, admitted_request_count: 19});
      assert.equal(existsSync(join(dir, 'gateway.sock')), false);
      assert.equal(factories, 0); assert.equal(spawns, 0);
    } finally {await gateway.close();}
  });

test('successor transport initialize identity cannot borrow predecessor or missing identity', () => {
  assert.equal(verifyCodexBackendInitializeVersion({result: {userAgent: 'Codex Desktop/0.162.0-alpha.17.2 (fixture)'}}, VERSION).ok, true);
  for (const value of [{result: {userAgent: 'Codex Desktop/0.162.0-alpha.2 (fixture)'}},
    {result: {}}, {error: {code: -1, message: 'failed'}}])
    assert.equal(verifyCodexBackendInitializeVersion(value, VERSION).ok, false);
});

// Open Questions: native initialization, full contract compatibility and
// installed/OS behavior remain unqualified in the runtime integration report.
