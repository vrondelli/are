import assert from 'node:assert/strict';
import test from 'node:test';
import {feedbackPolicyView} from '../client/feedback-policy.js';

test('Observe and off never advertise applying controls', () => {
  for (const mode of ['observe', 'off']) {
    const value = feedbackPolicyView({status: 'verified', mode, lesson_application_enabled: false});
    assert.equal(value.mode, mode); assert.equal(value.can_apply, false);
  }
  assert.match(feedbackPolicyView({status: 'verified', mode: 'observe',
    lesson_application_enabled: false}).note, /recorded, never applied/);
});

test('only an explicit verified applying policy offers applying controls', () => {
  assert.equal(feedbackPolicyView({status: 'verified', mode: 'apply-scoped',
    lesson_application_enabled: true}).can_apply, true);
  assert.equal(feedbackPolicyView({status: 'verified', mode: 'apply-scoped',
    lesson_application_enabled: false}).can_apply, false);
  for (const value of [undefined, null, {}, [], {available: true},
    {status: 'unverified', mode: 'apply-scoped', lesson_application_enabled: true},
    {status: 'verified', mode: 'observe', lesson_application_enabled: true},
    {status: 'verified', mode: 'apply-scoped', lesson_application_enabled: 'true'},
    {status: 'verified', mode: 'apply-scoped', lesson_application_enabled: true, extra: true}]) {
    assert.deepEqual(feedbackPolicyView(value), {mode: null, can_apply: false,
      note: 'Learning mode is unverified; applying feedback is unavailable.'});
  }
});
