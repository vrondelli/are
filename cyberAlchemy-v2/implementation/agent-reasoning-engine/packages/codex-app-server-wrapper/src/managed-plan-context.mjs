import {constants, openSync, closeSync, fstatSync, readSync, realpathSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {isAbsolute, relative, resolve, sep} from 'node:path';
import {freezeResult} from './canonical.mjs';
import {materializeReasoningPlanContext} from '../../reasoning-state-runtime/plan-context.mjs';

const KEYS = ['schema_version', 'parent_plan_ref', 'parent_plan_digest', 'active_slice_id',
  'source_refs', 'feature_obligations', 'unresolved_decisions'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = () => {throw new Error('managed-plan.selection-invalid-or-drifted');};

function readRegular(path, limit) {
  let fd;
  try {
    if (realpathSync(path) !== path) fail();
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const before = fstatSync(fd);
    if (!before.isFile() || before.size < 1 || before.size > limit) fail();
    const bytes = Buffer.alloc(before.size + 1);
    let count = 0, n;
    while ((n = readSync(fd, bytes, count, bytes.length - count, null)) > 0) {
      count += n;
      if (count > before.size) fail();
    }
    const after = fstatSync(fd);
    if (count !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs
      || after.ctimeMs !== before.ctimeMs || after.ino !== before.ino || after.dev !== before.dev) fail();
    return bytes.subarray(0, count);
  } catch {fail();} finally {if (fd !== undefined) closeSync(fd);}
}

/** Explicit process-owner selection, never browser data or repository discovery.
 * The frozen DSH v1 envelope is accepted as typed input without a DSH dependency.
 * Advancing/replacing a retained plan needs its separate migration contract.
 */
export function loadManagedPlanSelection({workspace, selection_path, selection_digest = null}) {
  try {
    if (!isAbsolute(workspace ?? '') || !isAbsolute(selection_path ?? '')) fail();
    const root = realpathSync(workspace), path = resolve(selection_path);
    const bytes = readRegular(path, 16384), selectedDigest = sha(bytes);
    if (selection_digest !== null && selection_digest !== selectedDigest) fail();
    const selected = JSON.parse(bytes.toString('utf8'));
    if (!selected || Array.isArray(selected) || Object.keys(selected).sort().join(',') !== [...KEYS].sort().join(',')
      || !['are.gateway-plan-selection/v1', 'are.dsh-host-plan-selection/v1'].includes(selected.schema_version)
      || !Array.isArray(selected.source_refs) || selected.source_refs.length < 1 || selected.source_refs.length > 16) fail();
    const sourceDigests = Object.create(null);
    let total = 0;
    for (const source of selected.source_refs) {
      const ref = source?.source_ref;
      if (!source || Object.keys(source).sort().join(',') !== 'source_digest,source_ref'
        || typeof ref !== 'string' || !ref || ref.includes('\\') || isAbsolute(ref)
        || ref.split('/').some(part => !part || part === '.' || part === '..')
        || Object.hasOwn(sourceDigests, ref)) fail();
      const sourcePath = resolve(root, ref), rel = relative(root, sourcePath);
      if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) fail();
      const content = readRegular(sourcePath, 1024 * 1024);
      total += content.length;
      if (total > 4 * 1024 * 1024 || sha(content) !== source.source_digest) fail();
      sourceDigests[ref] = source.source_digest;
    }
    const {schema_version: _schema, ...template} = selected;
    const checked = materializeReasoningPlanContext({...template, thread_ref: 'managed-plan:shape-check',
      previous_plan_context_digest: null}, {expected_thread_ref: 'managed-plan:shape-check', source_digests: sourceDigests});
    if (!checked.ok || new Set(selected.feature_obligations.map(row => row.summary)).size !== selected.feature_obligations.length) fail();
    return freezeResult({descriptor: {workspace: root, selection_path: path, selection_digest: selectedDigest},
      template, source_digests: {...sourceDigests},
      readiness: {status: 'configured', selection_digest: selectedDigest,
        obligation_count: template.feature_obligations.length, decision_count: template.unresolved_decisions.length,
        source_count: template.source_refs.length, authority_effect: 'none'}});
  } catch {fail();}
}

/** Recheck the pinned selection and each exact source for every dispatch.
 * A static plan reuses its initial digest, including after a durable restart;
 * it cannot silently replace an unrelated retained thread plan.
 */
export function createManagedPlanContextProvider(descriptor) {
  const selected = loadManagedPlanSelection(descriptor);
  const pinned = selected.descriptor;
  const observations = new WeakMap();
  return Object.freeze({readiness: selected.readiness,
    // One shared private read context per gateway observation, never browser
    // data or a timestamp/TTL cache. A new observation rechecks every source.
    observeSources(readContext = {}) {
      if (readContext === null || typeof readContext !== 'object' || Array.isArray(readContext)) throw new TypeError('managed-plan.observation-context-invalid');
      if (observations.has(readContext)) return observations.get(readContext);
      let snapshot;
      try {
        const current = loadManagedPlanSelection(pinned);
        snapshot = {status: 'verified-at-read', selection_digest: pinned.selection_digest, source_digests: current.source_digests};
      } catch {
        snapshot = {status: 'unverified-at-read', selection_digest: pinned.selection_digest, source_digests: null};
      }
      const result = freezeResult(snapshot);
      observations.set(readContext, result);
      return result;
    }, provider({thread_ref}) {
    const current = loadManagedPlanSelection(pinned);
    return freezeResult({input: {...current.template, thread_ref, previous_plan_context_digest: null},
      source_digests: current.source_digests});
  }});
}
