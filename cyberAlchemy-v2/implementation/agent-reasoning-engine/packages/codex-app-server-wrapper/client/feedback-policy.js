// This is a view of the private owner's reported policy, never permission to
// change that policy. Missing/malformed observations withdraw applying controls.
export function feedbackPolicyView(policy) {
  const valid = policy && typeof policy === 'object' && !Array.isArray(policy)
    && Object.keys(policy).sort().join(',') === 'lesson_application_enabled,mode,status'
    && policy.status === 'verified' && ['off', 'observe', 'apply-scoped'].includes(policy.mode)
    && typeof policy.lesson_application_enabled === 'boolean'
    && (!policy.lesson_application_enabled || policy.mode === 'apply-scoped');
  if (!valid) return {mode: null, can_apply: false,
    note: 'Learning mode is unverified; applying feedback is unavailable.'};
  return {mode: policy.mode, can_apply: policy.lesson_application_enabled,
    note: policy.mode === 'observe' ? 'Observe mode: feedback is recorded, never applied.'
      : policy.mode === 'off' ? 'Learning is off.'
        : policy.lesson_application_enabled ? 'Reviewed scoped lessons may be applied.'
          : 'Scoped learning is configured, but applying feedback is unavailable.'};
}
