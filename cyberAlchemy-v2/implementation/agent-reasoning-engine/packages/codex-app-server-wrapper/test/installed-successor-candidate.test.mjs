import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {loadRepositoryProfile} from '../src/config.mjs';
import {createCodexHostMethodPolicy} from '../src/host-method-policy.mjs';
import {createInstalledSuccessorHostMethodPolicy, validateInstalledSuccessorCatalog, checkInstalledSuccessorBinaryIdentity}
  from '../src/host-method-policy.codex-0162-alpha17.candidate.mjs';

const root = resolve(import.meta.dirname, '..');
const repository = resolve(root, '../../../../..');
const profilePath = join(root, 'profiles/repository-codex-0162-alpha17.candidate.json');
const profile = JSON.parse(readFileSync(profilePath));
const predecessorProfile = JSON.parse(readFileSync(join(root, 'profiles/repository-codex-0162.candidate.json')));
const catalog = JSON.parse(readFileSync(join(root, 'src/host-client-method-catalog.codex-0162-alpha17.candidate.json')));
const observationPath = join(root, 'evidence/installed-codex-0162-alpha17-successor.candidate.json');
const observation = JSON.parse(readFileSync(observationPath));
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const VERSION = 'codex-cli 0.162.0-alpha.17.2';

test('new exact source profile loads without selecting a runtime or activating ARE', () => {
  const loaded = loadRepositoryProfile(profilePath, repository);
  assert.equal(loaded.ok, true, JSON.stringify(loaded.reason_codes));
  assert.equal(loaded.value.profile_id, 'are-owned-codex-0162-alpha17-candidate');
  assert.equal(loaded.value.protocol_binding.observed_codex_version, VERSION);
  assert.equal(loaded.value.context_projection.max_inline_bytes, 32768);
  assert.equal(loaded.value.objective_resolution.requirement_tracking, true);
  assert.equal(profile.semantic_evaluation.enabled, false);
  assert.equal(profile.evolution_signals.enabled, false);
  assert.equal(profile.intent_compilation.enabled, false);
  assert.equal(profile.authority_effect, 'none');
  assert.equal(observation.qualification.native_gateway_behavior_qualified, false);
});

test('successor runtime paths and journal identities cannot collide with old profile', () => {
  for (const [next, old] of [[profile.gateway.reasoning_state.directory, predecessorProfile.gateway.reasoning_state.directory],
    [profile.gateway.session_store.path, predecessorProfile.gateway.session_store.path],
    [profile.runtime_journal.journal_id, predecessorProfile.runtime_journal.journal_id],
    [profile.reasoning_state.ledger_id, predecessorProfile.reasoning_state.ledger_id]]) assert.notEqual(next, old);
  assert.equal(existsSync(resolve(repository, profile.gateway.session_store.path)), false);
  assert.equal(existsSync(resolve(repository, profile.gateway.reasoning_state.directory)), false);
});

test('candidate catalog binds installed observation and never invents native acceptance', () => {
  assert.equal(catalog.source_observation_sha256, sha(observationPath));
  for (const [file, stem] of [['ClientRequest.json', 'client_request'], ['ClientNotification.json', 'client_notification'],
    ['ServerRequest.json', 'server_request'], ['ServerNotification.json', 'server_notification']]) {
    assert.equal(catalog[`${stem}_schema_sha256`], observation.generation.selected_source_identities.find(row => row.path === file).sha256);
  }
  assert.equal(catalog.native_behavior_qualified, false);
  assert.equal(validateInstalledSuccessorCatalog(catalog).runtime_policy_selected, false);
});

test('successor binary comparison refuses version, digest and OS substitution without launching', () => {
  const measured = {platform: observation.binary.platform, observed_version: observation.binary.observed_version,
    observed_sha256: observation.binary.sha256_after_generation};
  const matched = checkInstalledSuccessorBinaryIdentity(measured);
  assert.equal(matched.ok, true);
  assert.equal(matched.native_behavior_qualified, false);
  assert.equal(matched.binary_invocation_attempted, false);
  assert.equal(matched.activation_authorized, false);
  for (const [change, reason] of [
    [{platform: 'win32'}, 'host.successor-binary-platform-unobserved'],
    [{platform: 'darwin'}, 'host.successor-binary-platform-unobserved'],
    [{observed_version: 'codex-cli 0.162.0-alpha.2'}, 'host.successor-binary-version-drift'],
    [{observed_sha256: '0'.repeat(64)}, 'host.successor-binary-digest-drift'],
  ]) {
    const result = checkInstalledSuccessorBinaryIdentity({...measured, ...change});
    assert.equal(result.ok, false);
    assert.deepEqual(result.reason_codes, [reason]);
  }
  assert.equal(checkInstalledSuccessorBinaryIdentity().ok, false);
});

test('explicit candidate version changes no default or predecessor policy', () => {
  const policy = createInstalledSuccessorHostMethodPolicy({observed_codex_version: VERSION});
  const old = createCodexHostMethodPolicy({observed_codex_version: 'codex-cli 0.162.0-alpha.2'});
  const legacy = createCodexHostMethodPolicy();
  assert.equal(Object.isFrozen(policy), true);
  assert.notEqual(policy, old);
  assert.equal(policy.catalog_version, VERSION);
  assert.equal(policy.hostMethodCatalogBindingCheck(VERSION), true);
  assert.equal(policy.hostMethodCatalogBindingCheck(old.catalog_version), false);
  assert.equal(old.hostMethodCatalogBindingCheck(VERSION), false);
  assert.equal(legacy.hostMethodCatalogBindingCheck(VERSION), false);
  assert.equal(policy.known_request_count, 170);
  assert.equal(policy.admitted_request_count, 19);
  assert.equal(createCodexHostMethodPolicy({observed_codex_version: VERSION}), policy);
  for (const value of [undefined, null, old.catalog_version, legacy.catalog_version, VERSION + ' '])
    assert.throws(() => createInstalledSuccessorHostMethodPolicy({observed_codex_version: value}), /host.successor-policy-version-required/);
});

test('every candidate client method retains the predecessor closed classification', () => {
  const policy = createInstalledSuccessorHostMethodPolicy({observed_codex_version: VERSION});
  const old = createCodexHostMethodPolicy({observed_codex_version: predecessorProfile.protocol_binding.observed_codex_version});
  for (const method of catalog.client_request_methods) {
    const request = {jsonrpc: '2.0', id: 1, method, params: {}};
    assert.deepEqual(policy.gatewayClientMethodPosture(request), old.gatewayClientMethodPosture(request), method);
  }
  for (const method of ['process/spawn', 'fs/writeFile', 'config/value/write', 'plugin/install', 'remoteControl/enable'])
    assert.equal(policy.gatewayClientMethodPosture({id: 1, method, params: {}}).kind, 'rejected', method);
});

test('every candidate server method retains attribution and rejection behavior', () => {
  const policy = createInstalledSuccessorHostMethodPolicy({observed_codex_version: VERSION});
  const old = createCodexHostMethodPolicy({observed_codex_version: predecessorProfile.protocol_binding.observed_codex_version});
  for (const method of [...catalog.server_notification_methods, ...catalog.server_request_methods]) {
    for (const params of [{}, {threadId: 'owned', turnId: 'active'}, {threadId: 'foreign', turnId: null}]) {
      const message = {method, params, ...(catalog.server_request_methods.includes(method) ? {id: 1} : {})};
      assert.deepEqual(policy.gatewayServerMethodPosture(message), old.gatewayServerMethodPosture(message), method);
      assert.deepEqual(policy.codexServerRequestTurnPosture(message), old.codexServerRequestTurnPosture(message), method);
    }
  }
});

for (const [name, mutate, reason] of [
  ['known request', value => value.client_request_methods.push('future/write'), 'policy-delta-unreviewed'],
  ['admitted request', value => value.admitted_gateway_requests.push('fs/writeFile'), 'policy-delta-unreviewed'],
  ['server required scope', value => value.server_request_required_thread_id_methods.pop(), 'policy-delta-unreviewed'],
  ['optional turn scope', value => value.server_notification_optional_turn_id_methods.pop(), 'policy-delta-unreviewed'],
  ['duplicate method', value => value.client_request_methods.push(value.client_request_methods[0]), 'policy-delta-unreviewed'],
  ['schema identity', value => value.client_request_schema_sha256 = '0'.repeat(64), 'schema-drift'],
  ['version', value => value.observed_codex_version = 'codex-cli 0.162.0-alpha.2', 'identity-invalid'],
  ['borrowed observation', value => value.source_observation_sha256 = '0'.repeat(64), 'identity-invalid'],
  ['invented native pass', value => value.native_behavior_qualified = true, 'identity-invalid'],
]) test(`candidate policy refuses changed ${name}`, () => {
  const changed = structuredClone(catalog); mutate(changed);
  assert.throws(() => validateInstalledSuccessorCatalog(changed), new RegExp(reason));
});

for (const [field, value, reason] of [
  ['observed_codex_version', 'codex-cli 0.162.0-alpha.2', 'config.protocol-observed-version-drift'],
  ['observation_sha256', '0'.repeat(64), 'config.protocol-observation-binding-drift'],
  ['selected_projection_sha256', '0'.repeat(64), 'config.protocol-selected-projection-drift'],
  ['interface_sha256', '0'.repeat(64), 'config.protocol-interface-binding-drift'],
]) test(`production loader refuses successor ${field} drift`, t => {
  const scratch = mkdtempSync(join(tmpdir(), 'are-alpha17-profile-test-'));
  t.after(() => rmSync(scratch, {recursive: true, force: true}));
  const changed = structuredClone(profile); changed.protocol_binding[field] = value;
  const file = join(scratch, 'profile.json'); writeFileSync(file, JSON.stringify(changed), {mode: 0o600});
  const result = loadRepositoryProfile(file, repository);
  assert.equal(result.ok, false);
  assert.ok(result.reason_codes.includes(reason), JSON.stringify(result.reason_codes));
});

test('historical profile and DSH selections retain their actual preceding bytes', () => {
  for (const [path, expected] of [
    ['src/host-client-method-catalog.codex-0162.candidate.json', '32254434739dfabeea5d1e0b801b29d90a813b0492e21ca10c1a6c00836bf61c'],
    ['profiles/repository-codex-0162.candidate.json', '6e005fdfc344a086ce60fe78f0e5430358304ed15835799305337e66009bbb4d'],
    ['../dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json', '1992cf05805d22ac893efe5a81ae0cc0237fa8a717c253ef48b2044cea73c96a'],
    ['../dsh-gateway-backend-adapter/config/dsh-web-are-host-owned-graph-manifest.v1.json', '2c0062d7ae31a8e0bd94f8ea9dcff2050dc590ad5a5205ad102e705d3603c895'],
  ]) assert.equal(sha(resolve(root, path)), expected, path);
});

test('approved current finishing selection names the successor without activation or qualification',()=>{
  const path=resolve(root,'../../src/finishing-release-selections.candidate.json');
  assert.equal(sha(path),'f3be06e68e4ad1c5bae888b5fbef04f70aa5fd791fe043021172f26ab671b84b');
  const selected=JSON.parse(readFileSync(path));
  assert.equal(selected.client.candidate_profile.profile_id,profile.profile_id);
  assert.equal(selected.client.candidate_profile.sha256,sha(profilePath));
  assert.equal(selected.client.qualification,'unqualified');assert.equal(selected.client.current_chat_control,false);
  assert.equal(selected.learning.selected_default_mode,'observe');assert.equal(selected.learning.live_activation_authorized,false);
  assert.equal(selected.evolution.selected_mode,'validate-supplied-evidence');assert.equal(selected.evolution.live_activation_authorized,false);
});

// Open Questions: changed payload contracts and
// native/Windows/installed qualification remain in the candidate bindings report.
