import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {classifyProviderWriterIdentity, createProviderWriterMarker, observeProviderWriterIdentity,
  providerWriterBindingMatches, validProviderWriterIdentity, validProviderWriterMarker} from '../src/provider-writer-identity.mjs';

const binding = {selection_digest: 'a'.repeat(64), selection_sha256: 'b'.repeat(64), backend_agent: 'codex', binding_digest: 'c'.repeat(64)};
const owner = {platform: 'linux', pid: 1234, boot_id: '12345678-1234-1234-1234-123456789abc',
  pid_namespace: 'pid:[123456]', birth_ref: 'd'.repeat(64)};
const marker = {schema_version: 'are.gateway-provider-writer/v2', nonce: 'e'.repeat(64), journal_binding: binding, owner};
const observation = {platform: 'linux', boot_id: owner.boot_id, pid_namespace: owner.pid_namespace,
  process_state: 'alive', birth_ref: owner.birth_ref};
const clone = value => JSON.parse(JSON.stringify(value));

test('actual marker captures only local identity and exact journal binding without a subprocess', () => {
  const current = createProviderWriterMarker({binding, nonce: 'e'.repeat(64)});
  assert.equal(current.schema_version, 'are.gateway-provider-writer/v2'); assert.ok(validProviderWriterMarker(current));
  assert.deepEqual(current.journal_binding, binding); assert.ok(Object.isFrozen(current));
  assert.ok(Object.isFrozen(current.journal_binding));
  if (process.platform === 'linux') {
    assert.equal(current.owner.pid, process.pid); assert.ok(validProviderWriterIdentity(current.owner));
    assert.equal(observeProviderWriterIdentity(current), 'alive-at-inspection');
  } else {
    assert.equal(current.owner, null); assert.equal(observeProviderWriterIdentity(current), 'unavailable');
  }
  const source = readFileSync(new URL('../src/provider-writer-identity.mjs', import.meta.url), 'utf8');
  assert.ok(!/spawnSync\s*\(|execSync\s*\(/.test(source));
});

for (const [name, change, expected] of [
  ['same process', () => {}, 'alive-at-inspection'],
  ['confirmed absence in same local context', row => {row.process_state = 'dead'; row.birth_ref = null;}, 'dead-at-inspection'],
  ['PID reuse', row => {row.birth_ref = 'f'.repeat(64);}, 'pid-reused'],
  ['foreign boot', row => {row.boot_id = '87654321-1234-1234-1234-123456789abc'; row.process_state = 'dead'; row.birth_ref = null;}, 'foreign-context'],
  ['foreign namespace', row => {row.pid_namespace = 'pid:[654321]'; row.process_state = 'dead'; row.birth_ref = null;}, 'foreign-context'],
  ['uninspectable process', row => {row.process_state = 'unknown'; row.birth_ref = null;}, 'unknown'],
  ['missing birth', row => {row.birth_ref = null;}, 'unknown'],
  ['dead with inconsistent birth', row => {row.process_state = 'dead';}, 'unknown'],
  ['unknown process state', row => {row.process_state = 'stale';}, 'unknown'],
  ['foreign OS', row => {row.platform = 'win32';}, 'unknown'],
  ['coerced namespace', row => {row.pid_namespace = [owner.pid_namespace];}, 'unknown'],
  ['extra observation authority', row => {row.approved = true;}, 'unknown'],
]) test('supplied classification cannot infer reclamation from ' + name, () => {
  const observed = clone(observation); change(observed);
  assert.equal(classifyProviderWriterIdentity(owner, observed), expected);
});

for (const [name, change] of [
  ['unknown owner key', row => {row.owner.approved = true;}],
  ['missing owner key', row => {delete row.owner.birth_ref;}],
  ['zero PID', row => {row.owner.pid = 0;}],
  ['huge PID', row => {row.owner.pid = 2147483648;}],
  ['string PID', row => {row.owner.pid = '1234';}],
  ['coerced birth', row => {row.owner.birth_ref = [owner.birth_ref];}],
  ['coerced boot', row => {row.owner.boot_id = [owner.boot_id];}],
  ['coerced namespace', row => {row.owner.pid_namespace = [owner.pid_namespace];}],
  ['unsupported owner OS', row => {row.owner.platform = 'win32';}],
  ['unknown marker key', row => {row.reclaim = true;}],
  ['missing binding', row => {delete row.journal_binding;}],
  ['unknown binding key', row => {row.journal_binding.authority = 'approved';}],
  ['coerced binding', row => {row.journal_binding.binding_digest = [binding.binding_digest];}],
  ['coerced nonce', row => {row.nonce = [marker.nonce];}],
  ['foreign backend', row => {row.journal_binding.backend_agent = 'foreign';}],
]) test('writer marker refuses ' + name, () => {
  const changed = clone(marker); change(changed);
  assert.equal(validProviderWriterMarker(changed), false);
  assert.equal(observeProviderWriterIdentity(changed), 'unknown');
});

test('every exact binding field is required even when valid owner bytes are copied', () => {
  assert.equal(providerWriterBindingMatches(marker, binding), true);
  for (const key of Object.keys(binding)) {
    assert.equal(providerWriterBindingMatches(marker, {...binding, [key]: key === 'backend_agent' ? 'dsh' : 'f'.repeat(64)}), false);
  }
});

test('legacy and unavailable identities remain explicit, never assumed dead', () => {
  const legacy = {schema_version: 'are.gateway-provider-writer/v1', nonce: 'e'.repeat(64)};
  assert.equal(validProviderWriterMarker(legacy), true); assert.equal(observeProviderWriterIdentity(legacy), 'legacy-unverifiable');
  assert.equal(observeProviderWriterIdentity({...marker, owner: null}), 'unavailable');
  assert.equal(classifyProviderWriterIdentity(null, observation), 'unknown');
});

test('actual foreign-context inspection does not probe an unrelated PID', () => {
  const current = createProviderWriterMarker({binding, nonce: 'e'.repeat(64)});
  if (!current.owner) {assert.equal(observeProviderWriterIdentity(current), 'unavailable'); return;}
  const changed = clone(current); changed.owner.boot_id = '00000000-0000-0000-0000-000000000000';
  assert.equal(observeProviderWriterIdentity(changed), 'foreign-context');
  changed.owner.boot_id = current.owner.boot_id; changed.owner.pid_namespace = 'pid:[0]';
  assert.equal(observeProviderWriterIdentity(changed), 'foreign-context');
});

// Open Questions: actual reclamation and outcome settlement need independently
// qualified effects; supplied unit facts are not operational dead-owner proof.
