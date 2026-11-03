import {canonicalJson, digestValue, freezeResult} from '../../codex-app-server-wrapper/src/canonical.mjs';
import {prepareCodexIntentLifecycle} from '../../codex-app-server-wrapper/src/intent-lifecycle.mjs';
import {materializeIntentContract, verifyIntentContract, materializeUserControlProfile,
  projectIntentInspection} from '../../request-intent-runtime/index.mjs';

const KIND = 'dsh-owned-intent-recorded';
const SCHEMA = 'are.dsh-owned-intent-record/v1';
const HEX = /^[a-f0-9]{64}$/u;
const closed = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).sort().join(',') === [...keys].sort().join(',');
const key = identity => canonicalJson([identity.consumer_ref, identity.scope_ref, identity.thread_ref]);
const deny = reason => {throw new Error(`dsh-web.intent-${reason}`);};
const profile = materializeUserControlProfile({});

export function validDshIntentRecord(record) {
  try {
    if (!closed(record, ['schema_version', 'identity', 'request_ref', 'request_digest', 'previous_event_digest',
      'objective_resolution_digest', 'objective_state_digest', 'context_envelope_digest', 'intent_contract',
      'reflection', 'inspection', 'control_profile_digest', 'record_digest', 'authority_effect'])
      || record.schema_version !== SCHEMA || record.authority_effect !== 'none'
      || !closed(record.identity, ['consumer_ref', 'scope_ref', 'thread_ref'])
      || !Object.values(record.identity).every(v => typeof v === 'string' && v.length > 0 && v.length <= 2048)
      || !/^dsh-host:[a-f0-9]{64}$/u.test(record.identity.consumer_ref)
      || !/^backend-thread:[a-f0-9]{64}$/u.test(record.identity.thread_ref)
      || typeof record.request_ref !== 'string' || !record.request_ref.startsWith('dsh-objective:')
      || !['request_digest', 'objective_resolution_digest', 'objective_state_digest', 'context_envelope_digest', 'record_digest']
        .every(k => HEX.test(record[k] ?? ''))
      || record.previous_event_digest !== null && !HEX.test(record.previous_event_digest ?? '')
      || record.control_profile_digest !== profile.control_profile_digest
      || !verifyIntentContract(record.intent_contract).ok
      || digestValue(materializeIntentContract(record.intent_contract)) !== digestValue(record.intent_contract)
      || record.intent_contract.disposition !== 'act'
      || record.intent_contract.request_ref !== record.request_ref
      || record.intent_contract.request_digest !== record.request_digest
      || record.intent_contract.context_envelope_digest !== record.context_envelope_digest) return false;
    const pair = JSON.parse(record.request_ref.slice('dsh-objective:'.length));
    if (!Array.isArray(pair) || pair.length !== 2 || pair.some(v => typeof v !== 'string' || !v || v.length > 256)
      || record.request_ref !== `dsh-objective:${canonicalJson(pair)}`
      || record.identity.scope_ref !== canonicalJson([record.identity.consumer_ref, pair[0]])) return false;
    const reflection = record.reflection;
    if (reflection !== null) {
      const {reflection_digest, ...material} = reflection;
      if (!closed(reflection, ['schema_version', 'correction_digest', 'previous_intent_contract_digest',
        'corrected_intent_contract_digest', 'correction_kind', 'causal_analysis', 'immediate_repair',
        'proposed_scope', 'improvement_eligible', 'benchmark_candidate', 'provenance_refs', 'reflection_digest', 'authority_effect'])
        || reflection.schema_version !== 'are.intent-reflection/v1' || reflection.authority_effect !== 'none'
        || reflection.proposed_scope !== 'current-interaction'
        || !['misinterpretation', 'omitted-constraint', 'wrong-referent', 'unsafe-assumption',
          'execution-defect', 'new-preference', 'changed-mind', 'environment-drift'].includes(reflection.correction_kind)
        || reflection.improvement_eligible !== ['misinterpretation', 'omitted-constraint', 'wrong-referent', 'unsafe-assumption'].includes(reflection.correction_kind)
        || reflection.immediate_repair !== true || reflection.benchmark_candidate !== null
        || !HEX.test(reflection.correction_digest ?? '')
        || !Array.isArray(reflection.causal_analysis) || !Array.isArray(reflection.provenance_refs)
        || reflection.provenance_refs.length !== 1 || reflection.provenance_refs[0] !== `request:${record.request_ref}`
        || reflection.corrected_intent_contract_digest !== record.intent_contract.intent_contract_digest
        || reflection.previous_intent_contract_digest !== record.intent_contract.predecessor_contract_digest
        || digestValue(material) !== reflection_digest || record.previous_event_digest === null) return false;
    } else if (record.intent_contract.predecessor_contract_digest !== null) return false;
    const inspected = projectIntentInspection({contract: record.intent_contract, control_profile: profile, reflection});
    if (!inspected.ok || digestValue(inspected.value) !== digestValue(record.inspection)) return false;
    const {record_digest, ...material} = record;
    return digestValue(material) === record_digest && Buffer.byteLength(JSON.stringify(record)) <= 16384;
  } catch {return false;}
}

/** Admission validates the joined contract, not merely a digest supplied by a provider. */
export function validDshIntentProjection(projection, {binding, objective, context_digest, session_id, request_id, content}) {
  try {
    if (!closed(projection, ['record', 'event_digest', 'checkpoint_digest'])
      || !HEX.test(projection.event_digest ?? '') || !HEX.test(projection.checkpoint_digest ?? '')
      || !validDshIntentRecord(projection.record)) return false;
    const r = projection.record;
    const thread = `backend-thread:${digestValue({adapter: 'deepseek-harness-web/are-v1', session_id})}`;
    const pair = JSON.parse(r.request_ref.slice('dsh-objective:'.length));
    return Array.isArray(pair) && pair.length === 2 && pair[1] === request_id
      && r.identity.scope_ref === canonicalJson([r.identity.consumer_ref, pair[0]])
      && r.identity.thread_ref === thread && digestValue(r.identity.scope_ref) === binding.scope_digest
      && digestValue(r.request_ref) === binding.request_ref_digest
      && r.request_digest === digestValue(content.map(part => part.text).join('\n').trim())
      && r.record_digest === binding.intent_record_digest && r.context_envelope_digest === context_digest
      && r.objective_state_digest === binding.objective_state_digest
      && r.objective_resolution_digest === binding.resolution_digest
      && r.intent_contract.objective === objective.active_objective.description;
  } catch {return false;}
}

/** Same private fsync ledger as objective preparation; no new writer or fallback interpreter. */
export function createDshOwnedIntentRuntime({ledger, providers, timeout_ms}) {
  if (ledger?.inspect().durability !== 'append-only-file-fsync'
    || !Number.isSafeInteger(timeout_ms) || timeout_ms < 1 || timeout_ms > 30000) deny('configuration-invalid');
  let faulted = false;
  function heads() {
    const found = new Map();
    for (const row of ledger.snapshot().filter(event => event.event_kind === KIND)) {
      const record = row.content;
      if (!validDshIntentRecord(record)) deny('retained-record-invalid');
      if (!providers?.intentProviders(record.identity.consumer_ref)) deny('retained-configuration-required');
      const previous = found.get(key(record.identity));
      if (record.previous_event_digest !== (previous?.event.event_digest ?? null)
        || record.reflection && record.intent_contract.predecessor_contract_digest
          !== previous?.record.intent_contract.intent_contract_digest) deny('retained-predecessor-invalid');
      const checkpoint = ledger.checkpoints().find(cp => {
        const epoch = ledger.getEpoch(cp.epoch_digest);
        return cp.subject_digest === digestValue(record) && cp.durability === 'append-only-file-fsync'
          && epoch?.consumer_ref === record.identity.consumer_ref && epoch.request_ref === record.request_ref
          && epoch.event_digests.includes(row.event_digest);
      });
      if (!checkpoint) deny('retained-tail-uncheckpointed');
      found.set(key(record.identity), {record, event: row, checkpoint});
    }
    return found;
  }
  heads(); // Validate even before the first request after a process restart.
  return Object.freeze({
    assertReady() {if (faulted) deny('ledger-faulted'); heads();},
    async prepare({request, resolution, envelope, route_id, assert_current}) {
      if (faulted) deny('ledger-faulted');
      const selected = providers?.intentProviders(request.consumer_ref);
      if (!selected) return null;
      const identity = {consumer_ref: request.consumer_ref, scope_ref: request.scope_ref, thread_ref: request.thread_ref};
      const previous = heads().get(key(identity));
      const controller = new AbortController();
      let timer;
      const deadline = new Promise((_, reject) => {timer = setTimeout(() => {
        controller.abort(); reject(new Error('dsh-web.intent-deadline'));
      }, timeout_ms);});
      const invoke = provider => input => {
        if (controller.signal.aborted) deny('aborted');
        return provider(input, {signal: controller.signal});
      };
      let result;
      try {
        result = await Promise.race([deadline, prepareCodexIntentLifecycle({configuration: {enabled: true},
          message: {params: {input: [{type: 'text', text: request.request}]}}, request_ref: request.request_ref,
          objective_resolution: resolution, context_envelope_digest: envelope.digest,
          reasoning_epoch_digest: previous?.checkpoint.epoch_digest ?? null,
          route_candidate: route_id,
          source_refs: envelope.value.selected_dependencies?.map(row => `${row.dependency_id}:${row.digest}`) ?? [],
          previous_contract: previous?.record.intent_contract ?? null,
          intent_provider: invoke(selected.intent_provider), correction_provider: invoke(selected.correction_provider),
        })]);
      } finally {clearTimeout(timer); controller.abort();}
      if (!result.ok || result.intent_contract?.disposition !== 'act') deny('preparation-denied');
      assert_current();
      const current = heads().get(key(identity));
      if (current?.event.event_digest !== previous?.event.event_digest) deny('predecessor-changed');
      const material = {schema_version: SCHEMA, identity, request_ref: request.request_ref,
        request_digest: digestValue(request.request.trim()), previous_event_digest: previous?.event.event_digest ?? null,
        objective_resolution_digest: resolution.resolution_digest, objective_state_digest: resolution.next_state.state_digest,
        context_envelope_digest: envelope.digest, intent_contract: result.intent_contract, reflection: result.reflection,
        inspection: result.inspection, control_profile_digest: result.control_profile_digest, authority_effect: 'none'};
      const record = freezeResult({...material, record_digest: digestValue(material)});
      if (!validDshIntentRecord(record)) deny('record-invalid');
      try {
        const appended = ledger.append({event_kind: KIND, idempotency_key: `dsh-intent:${digestValue(request.request_ref)}`,
          content: record, provenance_refs: [request.request_ref]});
        if (!appended.ok) throw new Error('append');
        const sealed = ledger.seal({event_digests: [appended.event.event_digest],
          consumer_ref: request.consumer_ref, request_ref: request.request_ref});
        if (!sealed.ok) throw new Error('seal');
        const checkpoint = ledger.checkpoint({checkpoint_kind: 'manual', epoch: sealed.value, subject_digest: digestValue(record)});
        if (!checkpoint.ok) throw new Error('checkpoint');
        return freezeResult({record, event_digest: appended.event.event_digest,
          checkpoint_digest: checkpoint.value.checkpoint_digest});
      } catch {faulted = true; deny('checkpoint-failed');}
    },
  });
}

// Open Questions: wrapper/docs/DSH-DURABLE-INTENT-2026-10-10.md. These private
// interpretations are not model execution, user control endpoints or learned lessons.
