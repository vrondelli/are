import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {createCodexHostMethodPolicy} from '../src/host-method-policy.mjs';
import {loadRepositoryProfile} from '../src/config.mjs';
import {selectObserveCodexFixture, deriveObserveFixtureProfile} from './fixtures/observe-codex-selection.mjs';

const read = selection => readFileSync(new URL('../' + selection.profile_ref, import.meta.url));
const current = () => selectObserveCodexFixture({ARE_OBSERVE_CODEX_CANDIDATE: 'alpha17',
  ARE_TEST_OWNED_CODEX_BINARY: '/explicit/offline-fixture/codex'});

test('historical Observe selection stays alpha2, even when a binary override is supplied', () => {
  const selected = selectObserveCodexFixture();
  assert.equal(selected.candidate, 'historical-alpha2');
  assert.equal(selected.expected_version, 'codex-cli 0.162.0-alpha.2');
  assert.equal(selected.profile_ref, 'profiles/repository-codex-0162.candidate.json');
  assert.equal(selected.lossless_context, false);
  assert.equal(selected.compact_ordinary_context,false);
  assert.equal(selectObserveCodexFixture({ARE_TEST_OWNED_CODEX_BINARY: '/different/codex'}).candidate,
    'historical-alpha2', 'Never infer profile/version from a path or discover a successor.');
  const {source, profile} = deriveObserveFixtureProfile(selected, read(selected));
  assert.deepEqual({...profile, evolution_signals: source.evolution_signals}, source);
});

test('explicit alpha17 Observe fixture binds current profile and unchanged32KiB lossless delivery without promotion', () => {
  const selected = current(), bytes = read(selected), before = Buffer.from(bytes);
  const {source, profile} = deriveObserveFixtureProfile(selected, bytes);
  assert.equal(selected.expected_version, 'codex-cli 0.162.0-alpha.17.2');
  assert.equal(selected.compact_ordinary_context,false);
  assert.equal(selected.profile_ref, 'profiles/repository-codex-0162-alpha17.candidate.json');
  assert.equal(createHash('sha256').update(bytes).digest('hex'), selected.profile_sha256);
  assert.equal(Object.hasOwn(source.context_projection, 'lossless_delivery_projection'), false,
    'The pinned source omits this default-off option; do not rewrite it.');
  assert.equal(profile.context_projection.lossless_delivery_projection, true);
  assert.equal(profile.context_projection.max_inline_bytes, 32768);
  assert.equal(profile.evolution_signals.enabled, true);
  assert.equal(profile.semantic_evaluation.enabled, false);
  assert.equal(profile.intent_compilation.enabled, false);
  assert.deepEqual({...profile, evolution_signals: source.evolution_signals, context_projection: source.context_projection}, source);
  assert.deepEqual(bytes, before); assert.deepEqual(read(selected), before);
  assert.equal(Object.isFrozen(selected), true); assert.equal(selected.authority_effect, 'none');
  assert.equal(Object.hasOwn(selected, 'launch_authorized'), false);
  assert.equal(Object.hasOwn(selected, 'ARE_NATIVE_GUI_AUTHORIZED'), false);
  const policy = createCodexHostMethodPolicy({observed_codex_version: selected.expected_version});
  assert.equal(policy.known_request_count, 170); assert.equal(policy.admitted_request_count, 19);
  assert.equal(policy.gatewayClientMethodPosture({id: 1, method: 'process/spawn', params: {}}).kind, 'rejected');
});

test('ordinary compact native fixture is a separate explicit alpha17 selection, not hook or launch authority',()=>{
  const selected=selectObserveCodexFixture({ARE_OBSERVE_CODEX_CANDIDATE:'alpha17',
    ARE_TEST_OWNED_CODEX_BINARY:'/explicit/codex',ARE_OBSERVE_CONTEXT_DELIVERY:'compact-ordinary-v1'});
  assert.equal(selected.compact_ordinary_context,true);
  assert.equal(Object.hasOwn(selected,'launch_authorized'),false);
  for(const value of ['','1','compact-ordinary-v2',true,null])
    assert.throws(()=>selectObserveCodexFixture({ARE_OBSERVE_CODEX_CANDIDATE:'alpha17',
      ARE_TEST_OWNED_CODEX_BINARY:'/explicit/codex',ARE_OBSERVE_CONTEXT_DELIVERY:value}),/context-delivery-selection-invalid/);
  assert.throws(()=>selectObserveCodexFixture({ARE_OBSERVE_CONTEXT_DELIVERY:'compact-ordinary-v1'}),/context-delivery-selection-invalid/);
});

for (const flag of ['', '1', 'alpha2', 'ALPHA17', null, false]) test(`Observe refuses unknown explicit candidate ${JSON.stringify(flag)}`, () => {
  assert.throws(() => selectObserveCodexFixture({ARE_OBSERVE_CODEX_CANDIDATE: flag}), /observe.codex-candidate-invalid/);
});

for (const command of [undefined, null, '', 'relative/codex', '/codex\nprivate']) test(`alpha17 requires an explicit absolute binary: ${JSON.stringify(command)}`, () => {
  assert.throws(() => selectObserveCodexFixture({ARE_OBSERVE_CODEX_CANDIDATE: 'alpha17',
    ARE_TEST_OWNED_CODEX_BINARY: command}), /observe.successor-explicit-binary-required/);
});

test('Observe source derivation rejects tampering and unexpected enabled/protocol/budget selections', () => {
  const selected = current(), bytes = read(selected);
  assert.throws(() => deriveObserveFixtureProfile(selected, Buffer.concat([bytes, Buffer.from('\n')])),
    /observe.source-profile-digest-mismatch/);
  const historical = selectObserveCodexFixture(), source = JSON.parse(read(historical));
  for (const mutate of [p => {p.protocol_binding.observed_codex_version = 'different';},
    p => {p.semantic_evaluation.enabled = true;}, p => {p.evolution_signals.enabled = true;},
    p => {p.context_projection.max_inline_bytes = 65536;}]) {
    const bad = structuredClone(source); mutate(bad);
    assert.throws(() => deriveObserveFixtureProfile(historical, JSON.stringify(bad)), /observe.source-profile-invalid/);
  }
});

test('alpha17 selection never supplies native GUI launch authority', () => {
  const env = {...process.env, ARE_OBSERVE_CODEX_CANDIDATE: 'alpha17',
    ARE_TEST_OWNED_CODEX_BINARY: '/explicit/absent/codex', ARE_OBSERVE_NATIVE_UI_JOIN: '1'};
  delete env.ARE_NATIVE_GUI_AUTHORIZED;
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./owned-observe-browser.test.mjs', import.meta.url))],
    {env, encoding: 'utf8', timeout: 10000});
  assert.notEqual(result.status, 0); assert.match(result.stderr, /requires separate user authorization/);
});

test('derived alpha17 Observe profile loads through the actual repository owner with all protocol/context checks', t => {
  const selected = current(), bytes = read(selected), {profile} = deriveObserveFixtureProfile(selected, bytes);
  const scratch = mkdtempSync(join(tmpdir(), 'are-observe-selection-offline-'));
  t.after(() => rmSync(scratch, {recursive: true, force: true}));
  const path = join(scratch, 'profile.json'); writeFileSync(path, JSON.stringify(profile), {mode: 0o600});
  const root = resolve(import.meta.dirname, '..');
  const loaded = loadRepositoryProfile(path, resolve(root, '../../../../..'));
  assert.equal(loaded.ok, true, JSON.stringify(loaded.reason_codes));
  assert.equal(loaded.value.protocol_binding.observed_codex_version, selected.expected_version);
  assert.equal(loaded.value.context_projection.lossless_delivery_projection, true);
  assert.equal(loaded.value.context_projection.max_inline_bytes, 32768);
  assert.equal(loaded.value.evolution_signals.enabled, true);
  assert.equal(loaded.value.semantic_evaluation.enabled, false);
  assert.deepEqual(read(selected), bytes);
});

test('native Observe refuses missing browser prerequisites before allocating the provider or invoking a backend', () => {
  const path = fileURLToPath(import.meta.url);
  const env = {...process.env, ARE_OBSERVE_CODEX_CANDIDATE: 'alpha17', ARE_TEST_OWNED_CODEX_BINARY: '/explicit/absent/codex',
    ARE_OBSERVE_NATIVE_UI_JOIN: '1', ARE_NATIVE_GUI_AUTHORIZED: '1', ARE_NATIVE_COMPANION: path, ARE_NATIVE_ORB: path};
  delete env.ARE_PLAYWRIGHT_ROOT; delete env.ARE_CHROMIUM;
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./owned-observe-browser.test.mjs', import.meta.url))],
    {env, encoding: 'utf8', timeout: 10000});
  assert.notEqual(result.status, 0); assert.match(result.stderr, /browser prerequisites required before native fixture allocation/);
  assert.doesNotMatch(result.stderr, /ENOENT|owned startup|readiness timeout/);
});
