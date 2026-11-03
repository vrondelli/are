import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {chmodSync, closeSync, constants, lstatSync, mkdirSync, openSync, realpathSync,
  rmSync, rmdirSync, writeFileSync} from 'node:fs';
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import {COMPANION_RUNTIME_SOURCE_OPTIONS, materializeProductClosure, projectRoot} from '../../../src/product.mjs';
import {FINISHING_SOURCES, FINISHING_PLAN_SOURCE_REFS, inspectFinishingBaseline,
  readFinishingSource} from '../../../src/finishing-baseline.mjs';
import {MANAGED_PROTOCOL_SOURCE_REF, bindManagedFinishingProfile, readManagedFinishingProtocol} from './managed-input-preflight.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const within = (root, target) => {
  const rest = relative(root, target);
  return rest === '' || (!isAbsolute(rest) && rest !== '..' && !rest.startsWith(`..${sep}`));
};
const logicalPath = ref => 'cyberAlchemy-v2/' + (ref.startsWith('are:')
  ? 'implementation/agent-reasoning-engine/' + ref.slice(4) : ref.slice(5));
const readSupplementSource = (ref, options = {}) => ref === MANAGED_PROTOCOL_SOURCE_REF
  ? readManagedFinishingProtocol(options) : readFinishingSource(ref, options);

/** Native construction supplement only; generic Core/research selection is unchanged. */
export function inspectFinishingEvidence() {
  const report = inspectFinishingBaseline();
  assert.equal(report.status, 'PASS', 'companion.finishing-source-unverified');
  const allowed = new Set([...Object.values(FINISHING_SOURCES),
    ...FINISHING_PLAN_SOURCE_REFS.map(path => 'repo:' + path)]);
  assert.equal(report.source_identities.length, allowed.size, 'companion.finishing-source-incomplete');
  const source = materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS);
  const selected = new Set(source.files.map(file => file.path));
  const protocolBytes = readManagedFinishingProtocol();
  bindManagedFinishingProfile({inspection: report,
    profile_bytes: readFinishingSource(FINISHING_SOURCES.codex_candidate_profile), protocol_bytes: protocolBytes});
  // Companion's selected-source preflight needs its exact witness outside the
  // checkout. This is a separate fixed supplement, not a new baseline read or
  // admission of the whole excluded research/evidence tree.
  const protocol = {source_ref: MANAGED_PROTOCOL_SOURCE_REF,
    bytes: protocolBytes.length, sha256: hash(protocolBytes), path: logicalPath(MANAGED_PROTOCOL_SOURCE_REF)};
  const files = [...report.source_identities.map(row => {
    assert.ok(allowed.has(row.source_ref), 'companion.finishing-source-not-allowlisted');
    return Object.freeze({...row, path: logicalPath(row.source_ref)});
  }), protocol].filter(row => !selected.has(row.path));
  assert.equal(new Set(files.map(file => file.path)).size, files.length, 'companion.finishing-source-duplicate');
  const material = {schema_version: 'are.companion-finishing-evidence/v1',
    source_closure_digest: source.closure_digest,
    inspection_source_digest: report.declared_source_digest,
    inspection_source_count: report.source_identities.length,
    files, source_file_count: files.length, byte_count: files.reduce((n, row) => n + row.bytes, 0),
    scope: 'allowlisted-construction-sources', qualification: 'unqualified', authority_effect: 'none'};
  return Object.freeze({...material, supplemental_digest: hash(JSON.stringify(material))});
}

function outputRoot(path) {
  const root = resolve(path);
  assert.ok(lstatSync(root).isDirectory() && realpathSync(root) === root, 'companion.finishing-output-invalid');
  assert.ok(!within(projectRoot, root) && !within(root, projectRoot), 'companion.finishing-output-source-overlap');
  return root;
}

function parents(root, path, create = false, created = []) {
  let current = root;
  for (const part of relative(root, dirname(path)).split(sep).filter(Boolean)) {
    current = join(current, part);
    let stat;
    try { stat = lstatSync(current); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      if (!create) continue;
      mkdirSync(current); created.push(current); stat = lstatSync(current);
    }
    assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), 'companion.finishing-output-redirected');
  }
}

/** Verify independently against current owners, never against archive-supplied paths/hashes. */
export function verifyFinishingEvidence(directory) {
  const root = outputRoot(directory), expected = inspectFinishingEvidence();
  const product = join(root, 'cyberAlchemy-v2/implementation/agent-reasoning-engine');
  const repository = join(root, 'cyberAlchemy-v2');
  for (const file of expected.files) {
    const bytes = readSupplementSource(file.source_ref, {product_root: product, repository_root: repository});
    assert.equal(bytes.length, file.bytes, 'companion.finishing-evidence-size');
    assert.equal(hash(bytes), file.sha256, 'companion.finishing-evidence-digest');
  }
  return expected;
}

/** Exclusive supplemental copies into an already materialized, disposable source root. */
export function materializeFinishingEvidence(directory) {
  const root = outputRoot(directory), plan = inspectFinishingEvidence();
  const targets = plan.files.map(file => ({file, path: resolve(root, file.path)}));
  // Preflight every collision/parent before creating anything. Existing bytes survive.
  for (const {path} of targets) {
    assert.ok(path !== root && within(root, path), 'companion.finishing-output-path-invalid');
    parents(root, path);
    try { lstatSync(path); throw Error('companion.finishing-output-exists'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const files = [], directories = [];
  try {
    for (const {file, path} of targets) {
      const bytes = readSupplementSource(file.source_ref);
      assert.equal(bytes.length, file.bytes, 'companion.finishing-source-changed');
      assert.equal(hash(bytes), file.sha256, 'companion.finishing-source-changed');
      parents(root, path, true, directories);
      const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o644);
      files.push(path);
      try { writeFileSync(fd, bytes); } finally { closeSync(fd); }
      chmodSync(path, 0o644);
    }
    const verified = verifyFinishingEvidence(root);
    assert.equal(verified.supplemental_digest, plan.supplemental_digest, 'companion.finishing-source-changed');
    return verified;
  } catch (error) {
    // Only files exclusively created by this call; retain any pre-existing directories.
    for (const file of files.reverse()) rmSync(file, {force: true});
    for (const directory of directories.reverse()) {
      try { rmdirSync(directory); } catch { /* Retain directories with unrelated new contents. */ }
    }
    throw error;
  }
}
