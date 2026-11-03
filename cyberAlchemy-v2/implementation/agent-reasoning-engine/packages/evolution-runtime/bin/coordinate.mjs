#!/usr/bin/env node
import {resolve} from "node:path";
import {readBoundedStdin} from '../../../src/bounded-stdin.mjs';

import {
  createDurableEvolutionKernel,
  createEvolutionCoordinator,
  evolutionProtocolDigest,
} from "../index.mjs";
import {createInteractionCoordinatorBinding, prepareInteractionCoordinatorEvidence, INTERACTION_SUPPLIED_EVIDENCE_PROFILE_ID} from "../src/interaction-coordinator-binding-v1.mjs";
import {readOperationalSelection} from '../src/operational-selection-v1.mjs';

const args = process.argv.slice(2);
const rootIndex = args.indexOf("--root");
const root = rootIndex >= 0 ? args[rootIndex + 1] : null;
const constructionOverride = args.includes("--construction-disabled-definitions");
const bindingIndex = args.indexOf("--interaction-evidence-binding");
const bindingRef = bindingIndex >= 0 ? args[bindingIndex + 1] : null;
const profileIndex = args.indexOf('--profile');
const executionProfile = profileIndex >= 0 ? args[profileIndex + 1] : null;
const selectionIndex = args.indexOf('--operational-selection');
const selectionPath = selectionIndex >= 0 ? args[selectionIndex + 1] : null;
const ownerIndex = args.indexOf('--owner-digest');
const ownerDigest = ownerIndex >= 0 ? args[ownerIndex + 1] : null;
const digestIndex = args.indexOf('--selection-digest');
const selectionDigest = digestIndex >= 0 ? args[digestIndex + 1] : null;

function output(value, status = 0) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
  process.exitCode = status;
}

function invalid(code = "coordination.request-invalid") {
  output({schema_version: "are.evolution-coordination-cli-result/v1", ok: false, reason_codes: [code], authority_effect: "none"}, 2);
}

if (!root || root.startsWith("--") || ["--root", "--construction-disabled-definitions", "--interaction-evidence-binding", '--profile', '--operational-selection', '--owner-digest', '--selection-digest'].some(flag => args.filter(arg => arg === flag).length > 1)
  || (bindingIndex >= 0 && !/^sha256:[a-f0-9]{64}$/.test(bindingRef ?? ""))
  || (profileIndex >= 0 && executionProfile !== INTERACTION_SUPPLIED_EVIDENCE_PROFILE_ID)
  || (selectionIndex >= 0 && (!selectionPath || selectionPath.startsWith('--') || constructionOverride
    || executionProfile !== INTERACTION_SUPPLIED_EVIDENCE_PROFILE_ID || !/^[a-f0-9]{64}$/.test(ownerDigest ?? '')))
  || (ownerIndex >= 0 && selectionIndex < 0)
  || (digestIndex >= 0 && (selectionIndex < 0 || !/^[a-f0-9]{64}$/.test(selectionDigest ?? '')))
  || args.some((arg, index) => !["--root", "--construction-disabled-definitions", "--interaction-evidence-binding", '--profile', '--operational-selection', '--owner-digest', '--selection-digest', root, bindingRef, executionProfile, selectionPath, ownerDigest, selectionDigest].includes(arg)
    && index !== rootIndex + 1 && index !== bindingIndex + 1 && index !== profileIndex + 1
    && index !== selectionIndex + 1 && index !== ownerIndex + 1 && index !== digestIndex + 1)) {
  invalid();
} else {
  let request;
  try {
    const bytes = await readBoundedStdin(process.stdin);
    request = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    const codes = {'stdin.input-limit-exceeded': 'coordination.request-limit-exceeded',
      'stdin.input-timeout': 'coordination.request-timeout', 'stdin.input-interrupted': 'coordination.request-interrupted'};
    invalid(codes[error?.code]); process.exit(2);
  }
  const operations = new Map([
    ["inspect", []],
    ['prepare-interaction-evidence', ['baseline', 'hypothesis', 'offline_screen', 'run_manifest', 'verdicts', 'decision_ref']],
    ["admit-phase", ["idempotency_key", "expected_event_revision", "actor", "worker_ref", "cycle_ref", "cycle_definition_ref", "cycle_definition_digest", "phase", "plan", "envelope", "prerequisite_receipt_refs"]],
    ["lease-work", ["idempotency_key", "expected_event_revision", "actor", "worker_ref", "cycle_ref", "cycle_definition_ref", "cycle_definition_digest", "phase", "task_ref", "rationale", "effect_class", "resource_request", "lease_seconds"]],
    ["settle-work", ["idempotency_key", "expected_event_revision", "actor", "worker_ref", "cycle_ref", "cycle_definition_ref", "cycle_definition_digest", "phase", "task_ref", "lease_ref", "fencing_token", "outcome", "evidence", "accounting"]],
    ["execute-interaction-work", ["idempotency_key", "expected_event_revision", "actor", "worker_ref", "cycle_ref", "cycle_definition_ref", "cycle_definition_digest", "phase", "task_ref", "lease_ref", "fencing_token"]],
    ["recover", ["idempotency_key", "expected_event_revision", "actor", "worker_ref", "cycle_ref", "cycle_definition_ref", "cycle_definition_digest", "phase"]],
    ["offer-handoff", ["idempotency_key", "expected_event_revision", "actor", "worker_ref", "cycle_ref", "cycle_definition_ref", "cycle_definition_digest", "handoff_ref", "handoff_type", "target_cycle_kind", "artifact_refs", "claim_refs"]],
    ["accept-handoff", ["idempotency_key", "expected_event_revision", "actor", "worker_ref", "cycle_ref", "cycle_definition_ref", "cycle_definition_digest", "handoff_ref", "offer_digest", "accepted_artifact_refs", "accepted_claim_refs"]],
  ]);
  if (!request || Object.keys(request).some((key) => !["schema_version", "operation", "input"].includes(key)) || request.schema_version !== "are.evolution-coordination-cli-request/v1" || !operations.has(request.operation) || typeof request.input !== "object" || request.input === null || Array.isArray(request.input) || Object.keys(request.input).some((key) => !operations.get(request.operation).includes(key))) {
    invalid();
  } else {
    let selectedOptions = {};
    if (selectionPath) {
      const checked = readOperationalSelection(selectionPath, {root: resolve(root), owner_digest: ownerDigest,
        cycle_ref: request.operation === 'prepare-interaction-evidence' ? request.input.hypothesis?.cycle_id
          : request.operation === 'inspect' ? null : request.input.cycle_ref});
      if (!checked.ok) {output(checked, 2); process.exit(2);}
      if (selectionDigest !== null && checked.value.selection_digest !== selectionDigest) {invalid('selection.digest-mismatch'); process.exit(2);}
      selectedOptions = {operational_selection: checked.value, owner_digest: ownerDigest};
    }
    if (request.operation === 'prepare-interaction-evidence') {
      if (executionProfile !== INTERACTION_SUPPLIED_EVIDENCE_PROFILE_ID || bindingRef) {invalid('interaction.preparation-configuration-invalid'); process.exit(2);}
      const kernel = createDurableEvolutionKernel({root: resolve(root), require_enabled: !constructionOverride, ...selectedOptions});
      const result = prepareInteractionCoordinatorEvidence({kernel, input: request.input, execution_profile: executionProfile, require_enabled: !constructionOverride});
      output(result, result.ok ? 0 : 2); process.exit(process.exitCode);
    }
    if (executionProfile && !bindingRef) {invalid(); process.exit(2);}
    const kernel = createDurableEvolutionKernel({root: resolve(root), require_enabled: !constructionOverride, ...selectedOptions});
    if (!bindingRef && request.operation !== 'inspect') {
      const inspected = kernel.inspect();
      const phase = inspected.ok && inspected.value.coordination?.phases.find(p => p.cycle_ref === request.input.cycle_ref && p.phase === request.input.phase);
      if (phase?.plan.execution_profile !== undefined) {invalid('interaction.profile-binding-required'); process.exit(2);}
    }
    const binding = bindingRef ? createInteractionCoordinatorBinding({kernel, binding_ref: bindingRef, require_enabled: !constructionOverride, execution_profile: executionProfile}) : {ok: true, validators: {}, cycle_validators: {}};
    if (!binding.ok) {output(binding, 2); process.exit(2);}
    const coordinator = createEvolutionCoordinator({
      kernel,
      validators: binding.validators,
      cycle_validators: binding.cycle_validators,
      verify_plan(plan) {
        const {plan_digest: planDigest, ...material} = plan ?? {};
        return {ok: /^[a-f0-9]{64}$/.test(planDigest ?? "") && evolutionProtocolDigest(material) === planDigest};
      },
    });
    const methods = {"inspect": "inspect", "admit-phase": "admitPhase", "lease-work": "leaseWork", "settle-work": "settleWork", "recover": "recover", "offer-handoff": "offerHandoff", "accept-handoff": "acceptHandoff"};
    try {
      const permitted = binding.validateOperation?.({operation: request.operation, input: request.input});
      if (permitted?.ok === false) {output(permitted, 2); process.exit(2);}
      const result = request.operation === 'execute-interaction-work'
        ? typeof binding.executeWork === 'function' ? binding.executeWork({coordinator, input: request.input})
          : {ok: false, reason_codes: ['interaction.execution-binding-required'], authority_effect: 'none'}
        : coordinator[methods[request.operation]](request.input);
      output(result, result.ok === false ? 2 : 0);
    } catch (error) {
      output({schema_version: "are.evolution-coordination-cli-result/v1", ok: false, reason_codes: ["coordination.request-failed"], residue: [{message: error.message}], authority_effect: "none"}, 2);
    }
  }
}
