import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {materializeReasoningPlanContext} from '../../reasoning-state-runtime/plan-context.mjs';
import {materializeRequirementSnapshot} from '../../request-intent-runtime/index.mjs';
import {canonicalJson, digestValue} from '../src/canonical.mjs';
import {projectPlanRequirementMessage, expandPlanRequirementFragment} from '../src/plan-requirement-projection.mjs';

const text = 'Retain the exact complete original product requirement without dropping any detail.';
const sha = digestValue('fixture:projection249'), thread = 'mixed249';
function fixture(requirements = [text, 'plain language']) {
  const plan = materializeReasoningPlanContext({thread_ref: thread, parent_plan_ref: 'fixture:parent',
    parent_plan_digest: sha, previous_plan_context_digest: null, active_slice_id: 'one',
    feature_obligations: [{obligation_id: 'one', summary: text, status: 'open'}], unresolved_decisions: [],
    source_refs: [{source_ref: 'fixture:parent', source_digest: sha}]},
  {expected_thread_ref: thread, source_digests: {'fixture:parent': sha}}).value;
  const snapshot = materializeRequirementSnapshot({consumer_ref: thread, scope_ref: 'fixture:scope',
    objective_id: 'fixture:objective', objective_state_digest: sha, requirements: requirements.sort(),
    source_refs: ['fixture:requirements']});
  const fragment = {schema_version: 'are.codex-objective-fragment/v2', active_objective: {objective_id: 'fixture:objective'},
    state_digest: sha, requirement_snapshot: snapshot};
  const message = {params: {threadId: thread, additionalContext: {
    'cyberalchemy.are.objective': {kind: 'application', value: canonicalJson(fragment)}}}};
  return {plan, fragment, message};
}

test('mixed projection retains new literal requirements and independently restores the original snapshot', () => {
  // Enough repeated plan text to make the representation win including its header.
  const h = fixture();
  h.plan = materializeReasoningPlanContext({...Object.fromEntries(Object.entries(h.plan)
    .filter(([key]) => !['schema_version', 'identity_scope', 'authority_effect', 'plan_context_digest'].includes(key))),
    feature_obligations: Array.from({length: 10}, (_, n) => ({obligation_id: n ? 'item' + n : 'one',
      summary: text + n, status: 'open'}))},
  {expected_thread_ref: thread, source_digests: {'fixture:parent': sha}}).value;
  const snapshot = materializeRequirementSnapshot({...Object.fromEntries(Object.entries(h.fragment.requirement_snapshot)
    .filter(([key]) => ['consumer_ref', 'scope_ref', 'objective_id', 'objective_state_digest', 'source_refs'].includes(key))),
    requirements: [...h.plan.feature_obligations.map(row => row.summary), 'plain language'].sort()});
  h.fragment.requirement_snapshot = snapshot;
  h.message.params.additionalContext['cyberalchemy.are.objective'].value = canonicalJson(h.fragment);
  const projected = projectPlanRequirementMessage(h.message, h.plan);
  const mixed = JSON.parse(projected.params.additionalContext['cyberalchemy.are.objective'].value);
  assert.equal(mixed.schema_version, 'are.codex-objective-fragment/v4');
  assert.ok(mixed.requirement_snapshot.requirements.includes('plain language'));
  assert.deepEqual(expandPlanRequirementFragment(mixed, h.plan, thread), h.fragment);
  for (const mutate of [
    v => {v.requirement_encoding.method = 'plan-obligation-summary-indices/v1';},
    v => {v.requirement_encoding.extra = true;},
    v => {v.requirement_encoding.plan_context_digest = '0'.repeat(64);},
    v => {v.requirement_snapshot.requirements[0] = 99;},
    v => {v.requirement_snapshot.requirements[0] = {};},
    v => {v.requirement_snapshot.requirements[0] = 'changed';},
    v => {v.requirement_snapshot.requirements.push(v.requirement_snapshot.requirements[0]);},
    v => {v.schema_version = 'are.codex-objective-fragment/v5';},
  ]) {
    const changed = structuredClone(mixed); mutate(changed);
    assert.throws(() => expandPlanRequirementFragment(changed, h.plan, thread), /projection-invalid/);
  }
  assert.throws(() => expandPlanRequirementFragment(mixed, h.plan, 'foreign'), /projection-invalid/);
  const nativeCanary = readFileSync(new URL('../scripts/managed-objective-restart-canary.mjs', import.meta.url), 'utf8');
  assert.match(nativeCanary, /'are\.codex-objective-fragment\/v4'/);
});

test('unmatched requirements retain v2 without inventing plan identity', () => {
  const h = fixture(['new text only']);
  assert.deepEqual(projectPlanRequirementMessage(h.message, h.plan), h.message);
  assert.deepEqual(expandPlanRequirementFragment(h.fragment, h.plan, thread), h.fragment);
});

// Open Questions: native acceptance is separately authorized; these are pure source fixtures.
