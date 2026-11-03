import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {deriveReviewedDshGraphSuccessor} from '../../scripts/prepare-graph-successor.mjs';

const adapterRoot = fileURLToPath(new URL('../../', import.meta.url));
const runtimeDigest = '1796fbb5e7e87ebf2aab4470d1749f1fc8c1c28dbdfcdfdd1f5fd82d5fd0715b';

// Test inputs only. No environment discovery, default promotion, verification
// bypass, listener, native module, provider or process is started by this reader.
export function loadDshSuccessorTestSelection(selector) {
  if (!['evolution-selection385b','ordinary-context394','owner-text406','test-effects409'].includes(selector)) throw Error('test.successor-selection-required');
  const ordinary=selector==='ordinary-context394';
  const ownerText=selector==='owner-text406';
  const testEffects=selector==='test-effects409';
  const read = ref => readFileSync(join(adapterRoot, ref));
  const runtime_selection = {adapter_root: adapterRoot,
    manifest_path: join(adapterRoot, testEffects?'config/dsh-test-effects409-runtime.parent.candidate.json'
      :ownerText?'config/dsh-owner-text406-runtime.parent.candidate.json'
      :'config/dsh-web-host-owned-runtime-finishing379.candidate.json'),
    review_path: join(adapterRoot, testEffects?'config/dsh-test-effects409-runtime.review.candidate.json'
      :ownerText?'config/dsh-owner-text406-runtime.review.candidate.json'
      :ordinary?'config/dsh-ordinary-context394-runtime.review.candidate.json'
      :'config/dsh-evolution-selection384-runtime.review.candidate.json')};
  const runtime_manifest = deriveReviewedDshGraphSuccessor(readFileSync(runtime_selection.manifest_path),
    readFileSync(runtime_selection.review_path)).manifest;
  if (runtime_manifest.material_digest !== (testEffects?'fc0dcdda2bd026f46dd3c584121a66c1da8593d874a410e1df3e786af9d42882'
    :ownerText?'9dd834e19c08a734b743ce31ba6800eda500e49331ff07ba6656a16014907b2e'
    :ordinary?'d32a3c912b1fbc07c1ce72efa2e3902e1067678f250ef795a202ae2318bf888a':runtimeDigest)
    || runtime_manifest.source_pins.length !== (testEffects?505:ownerText?504:501))
    throw Error('test.runtime-successor-substitution');
  const qualification = {
    parent_path: join(adapterRoot, testEffects?'config/dsh-test-effects409-consumers.parent.candidate.json'
      :ownerText?'config/dsh-owner-text406-consumers.parent.candidate.json'
      :'config/dsh-host-owned-finishing380.parent.candidate.json'),
    review_path: join(adapterRoot, testEffects?'config/dsh-test-effects409-consumers.review.candidate.json'
      :ownerText?'config/dsh-owner-text406-consumers.review.candidate.json'
      :ordinary?'config/dsh-ordinary-context394-qualification.review.candidate.json'
      :'config/dsh-evolution-selection385b-qualification.review.candidate.json')};
  const qualification_review = JSON.parse(readFileSync(qualification.review_path));
  const qualification_manifest = deriveReviewedDshGraphSuccessor(readFileSync(qualification.parent_path), qualification_review).manifest;
  if (qualification_manifest.manifest_id !== (testEffects?'dsh-web-host-owned-test-effects409-qualification-consumers-2026-10-15'
    :ownerText?'dsh-web-host-owned-owner-text406-qualification-consumers-2026-10-15'
    :ordinary?'dsh-web-host-owned-ordinary-context394-qualification-2026-10-15'
      :'dsh-web-host-owned-evolution-selection385b-qualification-2026-10-15')
    || qualification_manifest.source_pins.length !== (testEffects?513:ownerText?512:509)) throw Error('test.qualification-successor-substitution');
  const inherited = JSON.parse(read('config/dsh-source-roles-finishing380.candidate.json'));
  const runtimePins = new Set(runtime_manifest.source_pins.map(p => p.selector));
  const source_roles = {schema_version: 'are.dsh-test-source-role-selection/v1',
    inherited_projection_ref: 'config/dsh-source-roles-finishing380.candidate.json',
    qualification: 'unqualified', authority_effect: 'none',
    parent_manifest_id: qualification_manifest.manifest_id, parent_manifest_digest: qualification_manifest.material_digest,
    runtime_manifest_digest: runtime_manifest.material_digest,
    // Test-only projection of the actual tuples. Do not relabel the retained
    // 380 recipe as this candidate or pass the runtime parent without its review.
    source_contract: {...inherited.source_contract,
      profile_sha256: '80c14f0665a0109e0f4bbb35cc3f0a60a9282e84bf67094232d57a1ee6a27e33'},
    qualification_source_pins: qualification_manifest.source_pins.filter(p => !runtimePins.has(p.selector))};
  return Object.freeze({selector, runtime_selection: Object.freeze(runtime_selection), runtime_manifest,
    qualification: Object.freeze(qualification), qualification_manifest, source_roles,
    qualification_posture: 'unqualified', authority_effect: 'none'});
}
