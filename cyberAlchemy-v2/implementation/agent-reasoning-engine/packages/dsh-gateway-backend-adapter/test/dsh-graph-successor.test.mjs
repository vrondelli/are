import assert from 'node:assert/strict';
import {fork, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {deriveReviewedDshGraphSuccessor, prepareDshGraphSuccessor} from '../scripts/prepare-graph-successor.mjs';
import {canonicalJson, materialDigest, sha256, verifyDshGraphManifest, verifyLocalStaticImportClosure}
  from '../src/dsh-graph-manifest.mjs';
import {materializeStandaloneDistribution} from '../../../src/distribution.mjs';
import {COMPANION_RUNTIME_SOURCE_OPTIONS, COMPANION_TEST_SOURCE_OPTIONS, materializeProductClosure} from '../../../src/product.mjs';
import {inspectDshRuntimeSource, inspectPackagedDshRuntime, materializeDshRuntimeDependencies}
  from '../../../apps/desktop-companion/scripts/package-dsh-runtime.mjs';
import {loadDshSuccessorTestSelection} from './fixtures/source-successor-selection.mjs';

const adapterRoot = fileURLToPath(new URL('../', import.meta.url));
// Test the explicitly reviewed source successor, not whichever bytes happen
// to be current. Production/frozen default selections remain unchanged.
const parentPath = join(adapterRoot, 'config/dsh-host-owned-companion-observation279.parent.candidate.json');
const reviewPath = join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-child-cleanup281.candidate.json');
const parentBytes = readFileSync(parentPath);
const parent = JSON.parse(parentBytes);
const review = JSON.parse(readFileSync(reviewPath, 'utf8'));
// Frozen ancestry assertions below retain the exact historical281 pair. Only
// actual current-source verification uses the explicit unqualified recipe.
const currentRecipe = JSON.parse(readFileSync(join(adapterRoot, 'config/dsh-finishing-source-recipe380.candidate.json')));
const currentStep = currentRecipe.steps.at(-1);
const frozenCurrentReview = JSON.parse(readFileSync(join(adapterRoot, currentStep.review_ref)));
const frozenRuntimePath = join(adapterRoot, currentRecipe.runtime_manifest_ref);
const selectedSource = loadDshSuccessorTestSelection('test-effects409');
const currentParentPath = selectedSource.qualification.parent_path;
const currentReviewPath = selectedSource.qualification.review_path;
const currentParentBytes = readFileSync(currentParentPath);
const currentParent = JSON.parse(currentParentBytes);
const currentReview = JSON.parse(readFileSync(currentReviewPath));
const runtimeSelection = selectedSource.runtime_selection;
const runtimeManifest = selectedSource.runtime_manifest;
const sourceRoles = selectedSource.source_roles;
const roots = {adapter_root: adapterRoot, node_modules_root: join(adapterRoot, 'node_modules'),
  dsh_package_json: join(adapterRoot, 'node_modules/@deepseek-ai/dsh/package.json')};
const fixture = () => mkdtempSync(join(tmpdir(), 'are-dsh-reviewed-successor-'));
const clone = value => JSON.parse(JSON.stringify(value));
const code = expected => error => error.code === expected;
let prepared;
const prepare = () => prepared ??= prepareDshGraphSuccessor({parent_path: currentParentPath, review_path: currentReviewPath, roots});

test('finishing source recipe preserves every ancestor and unchanged graph field under existing review bounds', () => {
  assert.equal(currentRecipe.schema_version, 'are.dsh-finishing-source-recipe/v1');
  assert.equal(currentRecipe.authority_effect, 'none');
  assert.equal(currentRecipe.qualification, 'unqualified');
  assert.equal(currentRecipe.source_admission, 'explicit-reviewed-deltas-only');
  let prior = deriveReviewedDshGraphSuccessor(parentBytes, readFileSync(reviewPath)).manifest;
  for (const step of currentRecipe.steps) {
    const bytes = readFileSync(join(adapterRoot, step.parent_ref));
    const record = JSON.parse(readFileSync(join(adapterRoot, step.review_ref)));
    assert.deepEqual(JSON.parse(bytes), prior);
    assert.ok(record.replacements.length + record.additions.length <= 16);
    assert.ok(Buffer.byteLength(JSON.stringify(record)) <= 65536);
    const next = deriveReviewedDshGraphSuccessor(bytes, record).manifest;
    for (const key of Object.keys(prior)) if (!['manifest_id', 'material_digest', 'source_pins'].includes(key))
      assert.deepEqual(next[key], prior[key], key);
    prior = next;
  }
  assert.equal(prior.material_digest, currentRecipe.final_material_digest);
  assert.equal(prior.source_pins.length, currentRecipe.final_source_pin_count);
});

test('qualification-only packaged fixture successor leaves the separately pinned runtime bytes unchanged', () => {
  const prior = JSON.parse(readFileSync(join(adapterRoot, 'config/dsh-finishing-source-recipe379.candidate.json')));
  assert.deepEqual(currentRecipe.steps.slice(0, -1), prior.steps);
  assert.equal(currentRecipe.runtime_manifest_ref, prior.runtime_manifest_ref);
  assert.equal(sha256(readFileSync(frozenRuntimePath)),
    '91cceebaeff15090d90e86469911caf134686a36203d3b46c6912a4e0915ad59');
  assert.equal(frozenCurrentReview.replacements.length, 1);
  assert.equal(frozenCurrentReview.additions.length, 0);
  const replacement = frozenCurrentReview.replacements[0];
  assert.equal(replacement.before.selector, 'adapter:test/fixtures/packaged-web-host.mjs');
  // The retained380 review describes the former fixture, not current source.
  // Current409 fixture bytes are independently pinned and verified below.
  assert.equal(replacement.after.sha256, '8eceed090ff8e2ed6cbc1c00ea391e5635c91d0863fe7b0c9cb4562732cbb911');
  const currentFixture = currentReview.replacements.find(r => r.before.selector === replacement.before.selector);
  assert.equal(currentFixture.after.sha256, sha256(readFileSync(join(adapterRoot, currentFixture.after.reference))));
  const frozen380Parent=JSON.parse(readFileSync(join(adapterRoot,'config/dsh-host-owned-finishing380.parent.candidate.json')));
  assert.equal(frozen380Parent.material_digest, prior.final_material_digest);
  const frozen406Parent=JSON.parse(readFileSync(join(adapterRoot,'config/dsh-owner-text406-consumers.parent.candidate.json')));
  assert.equal(frozen406Parent.material_digest,'334ae36974b6c8811d0bc63d965bbd6a93d8de741274174306ca178a3251f2bf');
  assert.equal(currentParent.material_digest,'325da8cc7202d649391d3bbd2a4a8dd8a48cd24bff94f657c362f195c32af114');
});

test('historical-read successor retains exact reviewed262 parent and immutable236 through262 ancestry', () => {
  const parent = JSON.parse(readFileSync(join(adapterRoot, 'config/dsh-host-owned-provider-reclamation258.parent.candidate.json')));
  const review = JSON.parse(readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-recovery-transaction259.candidate.json')));
  const previousBytes = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-10-observer236.candidate.json'));
  assert.equal(sha256(previousBytes), 'fe02174fdb9f067675fd35511c48ab0d0263485e3469af1e5dea020f5ae6ea19');
  const previous = JSON.parse(previousBytes);
  const ancestor = readFileSync(join(adapterRoot, 'config/dsh-host-owned-codex-alpha17-217.parent.candidate.json'));
  assert.equal(sha256(ancestor), previous.parent.file_sha256);
  const foundation = readFileSync(join(adapterRoot, 'config/dsh-host-owned-observer236.parent.candidate.json'));
  assert.equal(sha256(foundation), 'fe53f7994d453419efcd0bad134837f4b175961ff11628df6afabf39bcde4c0a');
  assert.deepEqual(JSON.parse(foundation), deriveReviewedDshGraphSuccessor(ancestor, previous).manifest);
  for (const row of [{"file":"dsh-host-owned-successor-review-2026-10-10-observer237.candidate.json","sha":"3547e6cef250050fd4e13106fe6b0d0eb39c24e38205b4481b22f6b1a69d3069"},{"file":"dsh-host-owned-successor-review-2026-10-10-providers238.candidate.json","sha":"362e1006207c9d4706de051190eaa209aa0f3a45ed897998879659f403a4ae6f"},{"file":"dsh-host-owned-successor-review-2026-10-10-provider-process239.candidate.json","sha":"9a004179a477e789825218fb119679b199d91683df5b4f84b68e4b6afb55dcbc"},{"file":"dsh-host-owned-successor-review-2026-10-10-intent240.candidate.json","sha":"ca7b138cc5673315d6cfcc8dec2a892786dd0e248596d463b99a28f63c421143"},{"file":"dsh-host-owned-successor-review-2026-10-10-completion241.candidate.json","sha":"b3923c313eb4a2edbef93668517ad4fda34f6f644853f164ae64e4430c655028"},{"file":"dsh-host-owned-successor-review-2026-10-10-semantic242.candidate.json","sha":"b8d977a6c6ec2a28ac9f6ce7671c51803a5057c4a42f385ec20202a2329c4872"}]) {
    assert.equal(sha256(readFileSync(join(adapterRoot, 'config', row.file))), row.sha);
  }
  const semanticBytes = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-10-semantic242.candidate.json'));
  const priorParent = readFileSync(join(adapterRoot, 'config/dsh-host-owned-semantic242.parent.candidate.json'));
  assert.equal(sha256(priorParent), 'c0361f30c854e26568d7faab6aaa5ad2723967b13b9049d00cbc0a2257ea0d90');
  assert.deepEqual(JSON.parse(priorParent), deriveReviewedDshGraphSuccessor(foundation, semanticBytes).manifest);
  const processReview = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-10-semantic-process243.candidate.json'));
  assert.equal(sha256(processReview), '0cbb4a7bd78c2ccd833a62f65516d4ca4e5fc18b85aa599358a38b347d25c10e');
  const parent243 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-semantic-process243.parent.candidate.json'));
  assert.equal(sha256(parent243), 'aaecfc657187167bca141319ea19994ec3e13895f1c45b7dfdbecfa80b94d656');
  assert.deepEqual(JSON.parse(parent243), deriveReviewedDshGraphSuccessor(priorParent, processReview).manifest);
  const observationReview = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-10-semantic-observation244.candidate.json'));
  assert.equal(sha256(observationReview), '1a6ab53d0844c72e3d0ef10f49693c4813e11c2b218e186b6da733c4ced1d7e5');
  const parent244 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-semantic-observation244.parent.candidate.json'));
  assert.equal(sha256(parent244), 'a4d1055eae108804ca2496663371696f87c6e9945dd41c5c45ef9629fe91c406');
  assert.deepEqual(JSON.parse(parent244), deriveReviewedDshGraphSuccessor(parent243, observationReview).manifest);
  const codexReview = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-10-codex-semantic245.candidate.json'));
  assert.equal(sha256(codexReview), '764f69a7cce37438d3dcc8d3b7d37f08e7d7898708395743f34aee5ceb0cae89');
  const parent245 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-codex-semantic245.parent.candidate.json'));
  assert.equal(sha256(parent245), '5743ba87a27cefcb11f7b6c20f7c0512b6beaa1d8820270871c2ffb85f771f3c');
  assert.deepEqual(JSON.parse(parent245), deriveReviewedDshGraphSuccessor(parent244, codexReview).manifest);
  const recoveryReview = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-10-semantic-recovery246.candidate.json'));
  assert.equal(sha256(recoveryReview), '06fccf125de1c1f8beae55f324fc38ae3a7791bb8fdd6e20d384706eb4e4868f');
  const parent246 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-semantic-recovery246.parent.candidate.json'));
  assert.equal(sha256(parent246), '8a2f302ec34e3278f8cc8cd26b3c5f7ab695f66c61dda2bb0937d9b1f206b92d');
  assert.deepEqual(JSON.parse(parent246), deriveReviewedDshGraphSuccessor(parent245, recoveryReview).manifest);
  const packingReview = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-10-context-packing247.candidate.json'));
  assert.equal(sha256(packingReview), 'c1ae32f35ec064e2e75107771c7a6df8bfae8ce2cfce920c39424d91c3b03081');
  const parent247 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-context-packing247.parent.candidate.json'));
  assert.equal(sha256(parent247), '01d3efda5143635dc643c3cc0290d5105c817096bdeac17af88d76135ddb84d2');
  assert.deepEqual(JSON.parse(parent247), deriveReviewedDshGraphSuccessor(parent246, packingReview).manifest);
  const deliveryReview = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-10-context-delivery248.candidate.json'));
  assert.equal(sha256(deliveryReview), '76f6d5fbc387741301249695ebacefe0c9adc8964d75e1db9cadedc338d61f62');
  const parent248 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-context-delivery248.parent.candidate.json'));
  assert.equal(sha256(parent248), '69cd345b5137a3ccfd469cde214898689f37bbb4646d582f6f560d9a6059d0e0');
  assert.deepEqual(JSON.parse(parent248), deriveReviewedDshGraphSuccessor(parent247, deliveryReview).manifest);
  const interactionReview = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-10-whole-interactions249.candidate.json'));
  assert.equal(sha256(interactionReview), '7be890fdb41c965abcb4a3890eab1bb4ca66db65be40a8c9a4573ce2e42767ae');
  const parent249 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-whole-interactions249.parent.candidate.json'));
  assert.equal(sha256(parent249), '96b4af6990d770c38c92a45453b02a3fc47d2255ab61108dc4671860259ccab7');
  assert.deepEqual(JSON.parse(parent249), deriveReviewedDshGraphSuccessor(parent248, interactionReview).manifest);
  const serviceReview = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-10-provider-service250.candidate.json'));
  assert.equal(sha256(serviceReview), 'f4922cda3bd3ef1a394dda7855d03bb956a184e226c514dcdf4b7505b1406b70');
  const parent250 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-provider-service250.parent.candidate.json'));
  assert.equal(sha256(parent250), '53a40d2019c5b00fb9e4af8e120ac962b49d78a1cbb93fd36172f98dcfbefa0b');
  assert.deepEqual(JSON.parse(parent250), deriveReviewedDshGraphSuccessor(parent249, serviceReview).manifest);
  const durableReview = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-10-provider-durability251.candidate.json'));
  assert.equal(sha256(durableReview), '299a1362fc6c823e8fbce69beda0be2613428230b2cbb123063c6bed83a9d0bb');
  const parent251 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-provider-durability251.parent.candidate.json'));
  assert.equal(sha256(parent251), 'c1eb1698970cf91a6d07a9d984bd79d183a62b043ed5a35c91f58715c5fe9239');
  assert.deepEqual(JSON.parse(parent251), deriveReviewedDshGraphSuccessor(parent250, durableReview).manifest);
  const lifetimeReview = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-10-managed-provider252.candidate.json'));
  assert.equal(sha256(lifetimeReview), '5abb91c4c3a7d8400cdec2a408c3cc93996a0cf4a6da2ca98f78821ddd1d3767');
  const parent252 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-managed-provider252.parent.candidate.json'));
  assert.equal(sha256(parent252), 'c3257a0c122aa6fb163c9eaa2fc0a6639b64cd6c6e5f80216ecfe45024edf669');
  assert.deepEqual(JSON.parse(parent252), deriveReviewedDshGraphSuccessor(parent251, lifetimeReview).manifest);
  const dshLifetimeReview = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-dsh-lifetime253.candidate.json'));
  assert.equal(sha256(dshLifetimeReview), '6ba32e9774ad10691ca0b15763f7b424d67881a181498230aa023384c8c3afbc');
  const parent253 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-dsh-lifetime253.parent.candidate.json'));
  assert.equal(sha256(parent253), '01f897a6dba6fc8979db4ed3b3f6341b3bd699ca64f9bfccd75796aea0d7c975');
  assert.deepEqual(JSON.parse(parent253), deriveReviewedDshGraphSuccessor(parent252, JSON.parse(dshLifetimeReview)).manifest);
  const bootstrapReview = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-provider-bootstrap254.candidate.json'));
  assert.equal(sha256(bootstrapReview), '6763aecc40edce86d1aee4bc848e6601d635d72d9744ac58141ff66d91d1c289');
  const parent254 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-provider-bootstrap254.parent.candidate.json'));
  assert.equal(sha256(parent254), '653b962f32aa88042341c1592d7c42663e37781c79f00d77f9ac66a4c11e468d');
  assert.deepEqual(JSON.parse(parent254), deriveReviewedDshGraphSuccessor(parent253, JSON.parse(bootstrapReview)).manifest);
  const uiReview = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-provider-ui255.candidate.json'));
  assert.equal(sha256(uiReview), '1c16849895eca1089cdb83b53b6fb9a28cba95726b99332d6a1a13d8b1f9f9f0');
  const parent255 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-provider-ui255.parent.candidate.json'));
  assert.equal(sha256(parent255), 'c4b8cad222d417419804c64b2a52c4cfd866055e981184ee915a8741ec7f5a96');
  assert.deepEqual(JSON.parse(parent255), deriveReviewedDshGraphSuccessor(parent254, JSON.parse(uiReview)).manifest);
  const recovery256 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-provider-recovery256.candidate.json'));
  assert.equal(sha256(recovery256), 'b534c6e5cde15b362543efa151558ab41df76b17080b11b5be44c695c6549a50');
  const parent256 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-provider-recovery256.parent.candidate.json'));
  assert.equal(sha256(parent256), 'feb7555e1220b56e349b5f2083a011134dbbf23d03ad5e9bc286ea8edf9038e5');
  assert.deepEqual(JSON.parse(parent256), deriveReviewedDshGraphSuccessor(parent255, JSON.parse(recovery256)).manifest);
  const writer257 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-provider-writer257.candidate.json'));
  assert.equal(sha256(writer257), '9246b9ab275329622916165ab3ea6fea73877df1e397e465541eb67ac0d57697');
  const writerReview = JSON.parse(writer257);
  assert.equal(writerReview.parent.file_sha256, 'feb7555e1220b56e349b5f2083a011134dbbf23d03ad5e9bc286ea8edf9038e5');
  assert.equal(writerReview.parent.material_digest, 'cfca614328717cde93408fc8f5f75694e5ab5fdd2c909e5fd41349b5f1b42dc4');
  assert.equal(writerReview.replacements.length, 1); assert.equal(writerReview.additions.length, 1);
  assert.deepEqual(writerReview.replacements.map(row => row.before.selector), ['are:packages/codex-app-server-wrapper/src/gateway-provider-journal.mjs']);
  assert.deepEqual(writerReview.additions.map(row => row.pin.selector), ['are:packages/codex-app-server-wrapper/src/provider-writer-identity.mjs']);
  const parent257 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-provider-writer257.parent.candidate.json'));
  assert.equal(sha256(parent257), 'c37a01406b12f3922af47f7a894bf4e93ebcb8f71a1448c3a3f529810e626e47');
  assert.deepEqual(JSON.parse(parent257), deriveReviewedDshGraphSuccessor(parent256, writerReview).manifest);
  const reclamation258 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-provider-reclamation258.candidate.json'));
  assert.equal(sha256(reclamation258), '321378e3e8480319a00163435c622b57b1192ab488c21a12b8b0d5407b4be1a8');
  const reclamationReview = JSON.parse(reclamation258);
  assert.equal(reclamationReview.parent.file_sha256, 'c37a01406b12f3922af47f7a894bf4e93ebcb8f71a1448c3a3f529810e626e47');
  assert.equal(reclamationReview.parent.material_digest, 'bf7698dd89aadd3b60aac28857e137287ad13146e8985b2ac6b20ec32fe38113');
  assert.equal(reclamationReview.replacements.length, 3); assert.equal(reclamationReview.additions.length, 3);
  assert.deepEqual(reclamationReview.replacements.map(row => row.before.selector).sort(), [
    'are:packages/codex-app-server-wrapper/index.mjs', 'are:packages/codex-app-server-wrapper/src/gateway-provider-endpoint.mjs',
    'are:packages/codex-app-server-wrapper/src/gateway-provider-journal.mjs'].sort());
  assert.deepEqual(reclamationReview.additions.map(row => row.pin.selector).sort(), [
    'are:packages/codex-app-server-wrapper/src/provider-recovery-fence.mjs', 'are:packages/codex-app-server-wrapper/src/provider-socket-witness.mjs',
    'are:packages/codex-app-server-wrapper/src/gateway-provider-reclamation.mjs'].sort());
  assert.deepEqual(parent, deriveReviewedDshGraphSuccessor(parent257, reclamationReview).manifest);
  assert.equal(review.parent.file_sha256, '8face778005444c7f33c3f6ee892e8dfc634c7fea43c0aa5836f28d853a58af8');
  assert.equal(review.parent.material_digest, 'a96354ff1d115a771e71ba460caa24d60828e305006c4afb6926a3c6f2cf4568');
  assert.equal(review.replacements.length, 6); assert.equal(review.additions.length, 1);
  assert.deepEqual(review.replacements.map(row => row.before.selector).sort(), [
    'are:packages/codex-app-server-wrapper/index.mjs',
    'are:packages/codex-app-server-wrapper/src/gateway-provider-endpoint.mjs',
    'are:packages/codex-app-server-wrapper/src/gateway-provider-journal.mjs',
    'are:packages/codex-app-server-wrapper/src/provider-recovery-fence.mjs',
    'are:packages/codex-app-server-wrapper/src/provider-socket-witness.mjs',
    'are:packages/codex-app-server-wrapper/src/gateway-provider-reclamation.mjs'].sort());
  assert.deepEqual(review.additions.map(row => row.pin.selector), [
    'are:packages/codex-app-server-wrapper/src/provider-recovery-transaction.mjs']);
  for (const replacement of review.replacements) {
    assert.deepEqual(replacement.before, parent.source_pins.find(row => row.selector === replacement.before.selector));
  }
  assert.equal(sha256(readFileSync(join(adapterRoot, 'config/dsh-host-owned-provider-reclamation258.parent.candidate.json'))), '8face778005444c7f33c3f6ee892e8dfc634c7fea43c0aa5836f28d853a58af8');
  assert.equal(sha256(readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-recovery-transaction259.candidate.json'))), '0c8bf1218c7282ed91c3f19b8ca6a253ad53f89aafe551e3dba88ce1a02c4675');
  const currentParent = readFileSync(join(adapterRoot, 'config/dsh-host-owned-recovery-transaction259.parent.candidate.json'));
  const currentReviewBytes = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-outcome-witness260.candidate.json'));
  assert.equal(sha256(currentReviewBytes), 'd9128da60506b42722c2e594ec4cf8db850133256719d8e98a0be099ea2810b1');
  const currentReview = JSON.parse(currentReviewBytes);
  assert.equal(sha256(currentParent), 'de7aa6f597108e44fa0143899b9c34c4221d13e12ca80b7b2ff3530d424f0690');
  assert.deepEqual(JSON.parse(currentParent), deriveReviewedDshGraphSuccessor(Buffer.from(JSON.stringify(parent, null, 2) + '\n'), review).manifest);
  assert.equal(currentReview.parent.material_digest, 'db3f17d6c99c58d63b6665941fc22e316392243108f7a728d2be344ff183ad6b');
  assert.equal(currentReview.replacements.length, 3); assert.equal(currentReview.additions.length, 1);
  assert.deepEqual(currentReview.replacements.map(row => row.before.selector).sort(), [
    'are:packages/codex-app-server-wrapper/index.mjs', 'are:packages/codex-app-server-wrapper/src/gateway-provider-endpoint.mjs',
    'are:packages/codex-app-server-wrapper/src/gateway-provider-journal.mjs'].sort());
  assert.deepEqual(currentReview.additions.map(row => row.pin.selector), ['are:packages/codex-app-server-wrapper/src/provider-outcome-witness.mjs']);
  const successorParent = readFileSync(join(adapterRoot, 'config/dsh-host-owned-outcome-witness260.parent.candidate.json'));
  const successorReview = JSON.parse(readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-outcome-reconciliation261.candidate.json')));
  assert.equal(sha256(readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-outcome-reconciliation261.candidate.json'))), 'c2bf5dbd17934d2483956f9027af8945c1d152ebd919ee35749e3a999e570cfa');
  assert.equal(sha256(successorParent), '8be94d600ebbd5593842a35e0164d62f73aa19dfbabf523e8c7e51b2d0c61c10');
  assert.deepEqual(JSON.parse(successorParent), deriveReviewedDshGraphSuccessor(currentParent, currentReview).manifest);
  assert.equal(successorReview.parent.material_digest, 'e65d959cf5a90a9d5e0b2887e1998b85727f9aa49b721e81625cf2549fede68b');
  assert.equal(successorReview.replacements.length, 5); assert.equal(successorReview.additions.length, 1);
  assert.deepEqual(successorReview.replacements.map(row => row.before.selector).sort(), [
    'are:packages/codex-app-server-wrapper/index.mjs',
    'are:packages/codex-app-server-wrapper/src/gateway-provider-endpoint.mjs',
    'are:packages/codex-app-server-wrapper/src/gateway-provider-journal.mjs',
    'are:packages/codex-app-server-wrapper/src/provider-outcome-witness.mjs',
    'are:packages/codex-app-server-wrapper/src/provider-recovery-transaction.mjs'].sort());
  assert.deepEqual(successorReview.additions.map(row => row.pin.selector),
    ['are:packages/codex-app-server-wrapper/src/provider-outcome-reconciliation.mjs']);
  for (const replacement of successorReview.replacements) {
    assert.deepEqual(replacement.before, JSON.parse(successorParent).source_pins.find(row => row.selector === replacement.before.selector));
  }
  const retentionParent262 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-outcome-reconciliation261.parent.candidate.json'));
  const retentionReviewBytes262 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-outcome-observability262.candidate.json'));
  const retentionReview262 = JSON.parse(retentionReviewBytes262);
  assert.equal(sha256(retentionReviewBytes262), '2c404c89946e3a0e752968eb1274967bc8e32059b393ebc3550d870298664248');
  assert.equal(sha256(retentionParent262), 'b76d7657edf4727a200686df52daa898cbc1d6bb5f7e1accfe7f94793b8a83be');
  assert.deepEqual(JSON.parse(retentionParent262), deriveReviewedDshGraphSuccessor(successorParent, successorReview).manifest);
  assert.equal(retentionReview262.parent.material_digest, '82fbbb74f743fef11df85072573697d13c10b541a504b6245de8e3585444d7ac');
  assert.equal(retentionReview262.replacements.length, 3); assert.equal(retentionReview262.additions.length, 1);
  assert.deepEqual(retentionReview262.replacements.map(row => row.before.selector).sort(), [
    'are:packages/codex-app-server-wrapper/src/gateway-provider-journal.mjs',
    'are:packages/codex-app-server-wrapper/src/provider-outcome-witness.mjs',
    'are:packages/codex-app-server-wrapper/src/provider-lifetime-observation.mjs'].sort());
  assert.deepEqual(retentionReview262.additions.map(row => row.pin.selector),
    ['are:packages/codex-app-server-wrapper/src/provider-outcome-observation.mjs']);
  for (const replacement of retentionReview262.replacements) {
    assert.deepEqual(replacement.before, JSON.parse(retentionParent262).source_pins.find(row => row.selector === replacement.before.selector));
  }
  const historyParent264 = readFileSync(join(adapterRoot, 'config/dsh-host-owned-outcome-observability262.parent.candidate.json'));
  const historyReview264 = JSON.parse(readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-provider-history264.candidate.json')));
  assert.equal(sha256(historyParent264), '987057b1cc3af9ef2c4a5dce1c97c3680b4a627efb52c5d6700baa54bdb810f4');
  assert.deepEqual(JSON.parse(historyParent264), deriveReviewedDshGraphSuccessor(retentionParent262, retentionReview262).manifest);
  assert.equal(historyReview264.parent.material_digest, '746d3f521a9c7541c45371fd1f34f01bbf182da774c67302ddd21dd477da34df');
  assert.equal(historyReview264.replacements.length, 1); assert.equal(historyReview264.additions.length, 1);
  assert.deepEqual(historyReview264.replacements.map(row => row.before.selector), ['are:packages/codex-app-server-wrapper/index.mjs']);
  assert.deepEqual(historyReview264.additions.map(row => row.pin.selector), ['are:packages/codex-app-server-wrapper/src/provider-history-observation.mjs']);
  assert.deepEqual(historyReview264.replacements[0].before,
    JSON.parse(historyParent264).source_pins.find(row => row.selector === historyReview264.replacements[0].before.selector));
});

test('CLI context successor preserves exact provider-history264 derivation and reviewed delta', () => {
  // Preserve the independently pinned older review; do not reinterpret it as
  // the new current source or rewrite its ancestry to conceal source drift.
  const parentPath = join(adapterRoot, 'config/dsh-host-owned-provider-history264.parent.candidate.json');
  const reviewPath = join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-cli-context271.candidate.json');
  const parentBytes = readFileSync(parentPath), parent = JSON.parse(parentBytes);
  const review = JSON.parse(readFileSync(reviewPath));
  const previousParent = readFileSync(join(adapterRoot, 'config/dsh-host-owned-outcome-observability262.parent.candidate.json'));
  const previousReview = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-provider-history264.candidate.json'));
  assert.equal(sha256(parentBytes), 'a4a1ca879027bffc3b26c1e057dd1244b0a93387f9ec798855f74651a6e3ed3e');
  assert.equal(sha256(readFileSync(reviewPath)), '383ce4c76236aaeac8eda9d54c792432d984434a53856ff9f5c35e7de3583379');
  assert.deepEqual(parent, deriveReviewedDshGraphSuccessor(previousParent, previousReview).manifest);
  assert.equal(parent.material_digest, 'b4717f1919cbef48de37e66feeb2d8d1b62e11c183d467cb8ecb1fa1c4e3738d');
  assert.equal(parent.source_pins.length, 439);
  assert.equal(review.replacements.length, 6);
  assert.deepEqual(review.replacements.map(row => row.before.selector).sort(), [
    'are:packages/codex-app-server-wrapper/src/preflight.mjs',
    'are:packages/context-basis-runtime/index.mjs',
    'are:packages/context-basis-runtime/src/context-envelope.mjs',
    'are:packages/context-basis-runtime/src/lifecycle.mjs',
    'are:schemas/cli-request.schema.json', 'are:src/decision-cli.mjs'].sort());
  assert.equal(review.additions.length, 1);
  assert.equal(review.additions[0].pin.selector, 'are:packages/context-basis-runtime/src/packed-context-envelope.mjs');
  assert.equal(review.additions[0].pin.sha256, '3ae6eeb1c213381921e6530cfdf506f0d79afb35354155cac57e7904dfa72350');
  for (const row of review.replacements) {
    assert.deepEqual(row.before, parent.source_pins.find(pin => pin.selector === row.before.selector));
  }
  const codec = parent.source_pins.find(pin => pin.selector === 'are:packages/context-basis-runtime/src/lossless-context-packing.mjs');
  assert.equal(codec.sha256, 'a72d61502397d9917b3cb8de31e80702f31c4bc3860088d30d5efbb0ce850827');
  const {manifest} = deriveReviewedDshGraphSuccessor(parentBytes, review);
  assert.deepEqual(manifest.source_pins.find(pin => pin.selector === codec.selector), codec);
  assert.equal(manifest.source_pins.length, 440);
});

test('frozen279 predecessor graph refuses current child-cleanup281 source without adoption or promotion', async () => {
  const result = await verifyDshGraphManifest(parent, {roots});
  assert.equal(result.ok, false);
  assert.ok(result.reason_codes.includes('source.pin-mismatch'));
  assert.equal(result.authority_effect, 'none');
  assert.equal(result.serving_graph_lock, 'not-established');
  assert.equal(sha256(readFileSync(parentPath)), review.parent.file_sha256);
});

test('omitting the inherited history-source pin still refuses its required static import', async () => {
  // Exercise the missing-import boundary on the complete current candidate;
  // the historical281 source already has unrelated byte drift and cannot
  // establish this particular refusal. Historical ancestry stays frozen above.
  const {manifest} = deriveReviewedDshGraphSuccessor(currentParentBytes, currentReview);
  const incomplete = manifest.source_pins.filter(pin =>
    pin.selector !== 'are:packages/codex-app-server-wrapper/src/provider-history-source.mjs');
  const result = await verifyLocalStaticImportClosure(incomplete, roots);
  assert.equal(result.ok, false);
  assert.deepEqual(result.reason_codes, ['source.static-import-unpinned']);
  assert.deepEqual(result.missing_source_refs, ['packages/codex-app-server-wrapper/src/provider-history-source.mjs']);
  assert.equal(result.authority_effect, 'none');
});

test('current managed-history successor cannot restore its obsolete managed-lifetime pin', async () => {
  const partial = clone(review); partial.replacements.shift();
  const {manifest} = deriveReviewedDshGraphSuccessor(parentBytes, partial);
  const result = await verifyDshGraphManifest(manifest, {roots});
  assert.equal(result.ok, false);
  assert.ok(result.reason_codes.includes('source.pin-mismatch'));
  assert.equal(sha256(readFileSync(parentPath)), review.parent.file_sha256);
});

test('history-source successor preserves exact CLI271 ancestry and owner-only reviewed scope', () => {
  const parentBytes = readFileSync(join(adapterRoot, 'config/dsh-host-owned-cli-context271.parent.candidate.json'));
  const parent = JSON.parse(parentBytes);
  const reviewPath = join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-history-source272.candidate.json');
  const review = JSON.parse(readFileSync(reviewPath));
  const priorParent = readFileSync(join(adapterRoot, 'config/dsh-host-owned-provider-history264.parent.candidate.json'));
  const priorReview = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-cli-context271.candidate.json'));
  assert.equal(sha256(parentBytes), '3b2313abcab8fa81c13345ca721bc183dcefa21417b6b561ee26b6a748e79b94');
  assert.equal(sha256(readFileSync(reviewPath)), '8e60ea88eb6578f235772a5a0c2ae57fff159d30b3af20266f9ff97f5253cf69');
  assert.deepEqual(parent, deriveReviewedDshGraphSuccessor(priorParent, priorReview).manifest);
  assert.equal(parent.source_pins.length, 440);
  assert.equal(review.replacements.length, 1); assert.equal(review.additions.length, 1);
  assert.equal(review.replacements[0].before.selector, 'are:packages/codex-app-server-wrapper/src/gateway-provider-endpoint.mjs');
  assert.equal(review.replacements[0].after.sha256, 'f5b272a39304b7bc0450f8b9aa8fe1500e326cf1d47f3303ab7b5bbc102a1326');
  assert.equal(review.additions[0].pin.selector, 'are:packages/codex-app-server-wrapper/src/provider-history-source.mjs');
  assert.equal(review.additions[0].pin.sha256, '388481d96b0db43af575e56f3474f91a209a6a3864f75e6c020bb3675196455a');
  const {manifest} = deriveReviewedDshGraphSuccessor(parentBytes, review);
  assert.equal(manifest.source_pins.length, 441);
});

test('managed-history successor retains exact272 parent and only two explicitly reviewed host/lifetime changes', () => {
  const parentBytes = readFileSync(join(adapterRoot, 'config/dsh-host-owned-history-source272.parent.candidate.json'));
  const parent = JSON.parse(parentBytes);
  const review = JSON.parse(readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-managed-history275.candidate.json')));
  const priorParent = readFileSync(join(adapterRoot, 'config/dsh-host-owned-cli-context271.parent.candidate.json'));
  const priorReview = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-history-source272.candidate.json'));
  assert.equal(sha256(parentBytes), 'af8e63238753ec7e8af29ad397d813fe4fc3b671c58035c7778a658adfb4a43d');
  assert.deepEqual(parent, deriveReviewedDshGraphSuccessor(priorParent, priorReview).manifest);
  assert.equal(parent.source_pins.length, 441);
  assert.equal(review.replacements.length, 2); assert.equal(review.additions.length, 0);
  assert.deepEqual(review.replacements.map(row => row.before.selector).sort(), [
    'are:packages/codex-app-server-wrapper/bin/are-managed-session.mjs',
    'are:packages/codex-app-server-wrapper/src/managed-provider-lifetime.mjs',
  ]);
  const {manifest} = deriveReviewedDshGraphSuccessor(parentBytes, review);
  assert.equal(manifest.source_pins.length, 441);
  assert.equal(manifest.authority_effect, 'none');
});

test('packaged-history successor preserves exact275 ancestry with four replacements and five package-owned additions', () => {
  const parentBytes = readFileSync(join(adapterRoot, 'config/dsh-host-owned-managed-history275.parent.candidate.json'));
  const parent = JSON.parse(parentBytes);
  const review = JSON.parse(readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-packaged-history276.candidate.json')));
  const priorParent = readFileSync(join(adapterRoot, 'config/dsh-host-owned-history-source272.parent.candidate.json'));
  const priorReview = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-managed-history275.candidate.json'));
  assert.deepEqual(parent, deriveReviewedDshGraphSuccessor(priorParent, priorReview).manifest);
  assert.equal(parent.source_pins.length, 441);
  assert.equal(review.replacements.length, 4); assert.equal(review.additions.length, 5);
  assert.deepEqual(review.replacements.map(r => r.before.selector).sort(), [
    'are:packages/codex-app-server-wrapper/bin/are-managed-session.mjs',
    'are:packages/codex-app-server-wrapper/src/gateway-provider-endpoint.mjs',
    'are:packages/codex-app-server-wrapper/src/managed-provider-lifetime.mjs',
    'are:packages/codex-app-server-wrapper/src/provider-history-source.mjs',
  ]);
  assert.deepEqual(review.additions.map(r => r.pin.relative_path).sort(), [
    'src/managed-companion-history-profile.mjs', 'src/managed-companion-history.mjs',
    'src/provider-history-launch.mjs', 'src/provider-history-package.mjs', 'src/provider-history-reader.mjs',
  ]);
  assert.equal(deriveReviewedDshGraphSuccessor(parentBytes, review).manifest.source_pins.length, 446);
});

test('DSH host-profile successor retains exact276 ancestry and only one launch replacement and owned helper addition', () => {
  const parentBytes = readFileSync(join(adapterRoot, 'config/dsh-host-owned-packaged-history276.parent.candidate.json'));
  const parent = JSON.parse(parentBytes);
  const review = JSON.parse(readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-dsh-history277.candidate.json')));
  const previousParent = readFileSync(join(adapterRoot, 'config/dsh-host-owned-managed-history275.parent.candidate.json'));
  const previousReview = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-packaged-history276.candidate.json'));
  assert.deepEqual(parent, deriveReviewedDshGraphSuccessor(previousParent, previousReview).manifest);
  assert.equal(parent.source_pins.length, 446);
  assert.equal(review.replacements.length, 1); assert.equal(review.additions.length, 1);
  assert.equal(review.replacements[0].before.selector, 'adapter:bin/are-dsh-web-host.mjs');
  assert.equal(review.additions[0].pin.selector, 'adapter:src/managed-host-profile.mjs');
  assert.equal(deriveReviewedDshGraphSuccessor(parentBytes, review).manifest.source_pins.length, 447);
});

test('shared Companion successor retains exact277 parent with only two owning-host replacements and two helpers', () => {
  const parentBytes = readFileSync(join(adapterRoot, 'config/dsh-host-owned-dsh-history277.parent.candidate.json'));
  const parent = JSON.parse(parentBytes);
  const review = JSON.parse(readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-companion-lifecycle278.candidate.json')));
  const priorParent = readFileSync(join(adapterRoot, 'config/dsh-host-owned-packaged-history276.parent.candidate.json'));
  const priorReview = JSON.parse(readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-dsh-history277.candidate.json')));
  assert.deepEqual(parent, deriveReviewedDshGraphSuccessor(priorParent, priorReview).manifest);
  assert.equal(parent.source_pins.length, 447);
  assert.deepEqual(review.replacements.map(r=>r.before.selector).sort(), [
    'adapter:bin/are-dsh-web-host.mjs', 'are:packages/codex-app-server-wrapper/bin/are-managed-session.mjs'].sort());
  assert.deepEqual(review.additions.map(r=>r.pin.selector).sort(), [
    'adapter:src/managed-companion.mjs', 'are:packages/codex-app-server-wrapper/src/managed-companion-lifecycle.mjs'].sort());
  assert.equal(deriveReviewedDshGraphSuccessor(parentBytes, review).manifest.source_pins.length, 449);
});

test('Companion observation successor preserves exact278 ancestry with eight reviewed replacements and one observation module', () => {
  const parentBytes = readFileSync(join(adapterRoot, 'config/dsh-host-owned-companion-lifecycle278.parent.candidate.json'));
  const parent = JSON.parse(parentBytes);
  const review = JSON.parse(readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-companion-observation279.candidate.json')));
  const priorParent = readFileSync(join(adapterRoot, 'config/dsh-host-owned-dsh-history277.parent.candidate.json'));
  const priorReview = JSON.parse(readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-companion-lifecycle278.candidate.json')));
  assert.deepEqual(parent, deriveReviewedDshGraphSuccessor(priorParent, priorReview).manifest);
  assert.equal(parent.source_pins.length, 449);
  assert.equal(review.replacements.length, 8); assert.equal(review.additions.length, 1);
  assert.equal(review.additions[0].pin.selector, 'are:packages/codex-app-server-wrapper/src/managed-companion-observation.mjs');
  assert.equal(deriveReviewedDshGraphSuccessor(parentBytes, review).manifest.source_pins.length, 450);
});

test('early owner stop successor retains exact279 parent and only three existing owner replacements', () => {
  const review = JSON.parse(readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-early-owner-stop280.candidate.json')));
  const priorParent = readFileSync(join(adapterRoot, 'config/dsh-host-owned-companion-lifecycle278.parent.candidate.json'));
  const priorReview = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-companion-observation279.candidate.json'));
  assert.deepEqual(parent, deriveReviewedDshGraphSuccessor(priorParent, priorReview).manifest);
  assert.equal(parent.source_pins.length, 450);
  assert.equal(review.replacements.length, 3); assert.equal(review.additions.length, 0);
  assert.deepEqual(review.replacements.map(r => r.before.selector).sort(), [
    'adapter:bin/are-dsh-web-host.mjs', 'are:packages/codex-app-server-wrapper/bin/are-managed-session.mjs',
    'are:packages/codex-app-server-wrapper/src/managed-companion-lifecycle.mjs'].sort());
  assert.equal(deriveReviewedDshGraphSuccessor(parentBytes, review).manifest.source_pins.length, 450);
});

test('cleanup281 review retains immutable280 review and exact279 parent without copying another parent', async () => {
  const earlier = readFileSync(join(adapterRoot, 'config/dsh-host-owned-successor-review-2026-10-11-early-owner-stop280.candidate.json'));
  assert.equal(sha256(earlier), 'df87dd3777ebbf379b3a35d50129c78dbf4b21efab06ba2dead6f436090fbcd4');
  assert.equal(sha256(parentBytes), 'c6911aae3b10ee1596a664afbf9e146ca358e839ed053ebdb2896e3f2871f554');
  assert.equal(review.replacements.length, 3);assert.equal(review.additions.length, 0);
  assert.deepEqual(review.parent, JSON.parse(earlier).parent);
  assert.deepEqual(review.replacements.map(r=>r.before), JSON.parse(earlier).replacements.map(r=>r.before));
  const prior = deriveReviewedDshGraphSuccessor(parentBytes, earlier).manifest;
  const verified = await verifyDshGraphManifest(prior, {roots});
  assert.equal(verified.ok, false);assert.ok(verified.reason_codes.includes('source.pin-mismatch'));
});

test('reviewed local runtime sources are all present in the standalone source closure', () => {
  const files = new Set(materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS).files.map(row => row.path));
  for (const pin of runtimeManifest.source_pins) {
    if (!['are-relative', 'adapter-relative'].includes(pin.resolution)) continue;
    const prefix = 'cyberAlchemy-v2/implementation/agent-reasoning-engine/';
    const path = prefix + (pin.resolution === 'adapter-relative'
      ? 'packages/dsh-gateway-backend-adapter/' : '') + pin.reference;
    assert.ok(files.has(path), 'Missing selected distribution source: ' + path);
  }
});

test('runtime source projection preserves every qualification pin and the registered source-view boundary', () => {
  const full = deriveReviewedDshGraphSuccessor(currentParentBytes, currentReview).manifest;
  const runtimeFiles = new Set(materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS).files.map(row => row.path));
  const testFiles = new Set(materializeProductClosure(COMPANION_TEST_SOURCE_OPTIONS).files.map(row => row.path));
  const local = pin => ['are-relative', 'adapter-relative'].includes(pin.resolution);
  const path = pin => 'cyberAlchemy-v2/implementation/agent-reasoning-engine/'
    + (pin.resolution === 'adapter-relative' ? 'packages/dsh-gateway-backend-adapter/' : '') + pin.reference;
  const qualification = full.source_pins.filter(pin => local(pin) && !runtimeFiles.has(path(pin)));
  assert.equal(sourceRoles.schema_version, 'are.dsh-test-source-role-selection/v1');
  assert.equal(sourceRoles.inherited_projection_ref, 'config/dsh-source-roles-finishing380.candidate.json');
  assert.equal(sourceRoles.authority_effect, 'none'); assert.equal(sourceRoles.qualification, 'unqualified');
  assert.equal(sourceRoles.parent_manifest_digest, full.material_digest);
  assert.deepEqual(sourceRoles.qualification_source_pins, qualification);
  assert.equal(qualification.length, 8);
  for (const pin of full.source_pins.filter(local)) assert.ok(testFiles.has(path(pin)), path(pin));
  assert.deepEqual(runtimeManifest.source_pins,
    full.source_pins.filter(pin => !local(pin) || runtimeFiles.has(path(pin))));
  assert.equal(runtimeManifest.source_pins.length, 505);
  assert.notEqual(runtimeManifest.manifest_id, full.manifest_id);
  assert.equal(runtimeManifest.material_digest, materialDigest(runtimeManifest));
  assert.equal(sourceRoles.runtime_manifest_digest, runtimeManifest.material_digest);
  for (const key of Object.keys(full)) if (!['manifest_id', 'material_digest', 'source_pins'].includes(key))
    assert.deepEqual(runtimeManifest[key], full[key], key);
  assert.deepEqual(sourceRoles.source_contract.runtime_options, COMPANION_RUNTIME_SOURCE_OPTIONS);
  assert.deepEqual(sourceRoles.source_contract.qualification_options, COMPANION_TEST_SOURCE_OPTIONS);
  for (const [ref, expected] of [[sourceRoles.source_contract.profile_ref, sourceRoles.source_contract.profile_sha256],
    [sourceRoles.source_contract.reader_ref, sourceRoles.source_contract.reader_sha256]]) {
    assert.ok(ref.startsWith('are:'));
    assert.equal(sha256(readFileSync(join(adapterRoot, '../..', ref.slice(4)))), expected);
  }
});

test('reviewed derivation preserves all ancestor material except explicit pins and fresh identity', () => {
  const {manifest} = deriveReviewedDshGraphSuccessor(parentBytes, review);
  assert.equal(manifest.source_pins.length, parent.source_pins.length + review.additions.length);
  assert.equal(manifest.material_digest, materialDigest(manifest));
  assert.notEqual(manifest.material_digest, parent.material_digest);
  assert.equal(manifest.manifest_id, review.successor_manifest_id);
  for (const key of Object.keys(parent)) {
    if (!['manifest_id', 'material_digest', 'source_pins'].includes(key)) assert.deepEqual(manifest[key], parent[key]);
  }
  const replacements = new Map(review.replacements.map(row => [row.before.selector, row.after]));
  for (const pin of parent.source_pins) {
    assert.deepEqual(manifest.source_pins.find(row => row.selector === pin.selector), replacements.get(pin.selector) ?? pin);
  }
  for (const {pin} of review.additions) assert.deepEqual(manifest.source_pins.find(row => row.selector === pin.selector), pin);
  assert.equal(sha256(readFileSync(parentPath)), review.parent.file_sha256);
});

// Negative-only hypothetical addition, never a production source selection.
const additionFixture = {pin: {...review.replacements[0].before, selector: 'adapter:src/test-only-addition.mjs',
  reference: 'src/test-only-addition.mjs', relative_path: 'src/test-only-addition.mjs'}, reason: 'Negative fixture only'};
const invalidReviews = [
  ['unknown review key', r => {r.accept_current = true;}, 'successor.review-invalid'],
  ['authority claim', r => {r.authority_effect = 'approved';}, 'successor.review-invalid'],
  ['qualification claim', r => {r.qualification = 'qualified';}, 'successor.review-invalid'],
  ['parent file digest', r => {r.parent.file_sha256 = '0'.repeat(64);}, 'successor.parent-file-mismatch'],
  ['parent material identity', r => {r.parent.material_digest = '0'.repeat(64);}, 'successor.parent-identity-mismatch'],
  ['parent name', r => {r.parent.manifest_id += '-wrong';}, 'successor.parent-identity-mismatch'],
  ['reused identity', r => {r.successor_manifest_id = r.parent.manifest_id;}, 'successor.identity-not-fresh'],
  ['wrong old bytes', r => {r.replacements[0].before.byte_count++;}, 'successor.before-pin-mismatch'],
  ['unlisted old selector', r => {r.replacements[0].before.selector += '-wrong';}, 'successor.before-pin-mismatch'],
  ['package version relabel', r => {r.replacements[0].after.package_version = '2';}, 'successor.replacement-invalid'],
  ['replacement source move', r => {r.replacements[0].after.reference += '-wrong';}, 'successor.replacement-invalid'],
  ['replacement extra key', r => {r.replacements[0].after.skip = true;}, 'successor.replacement-invalid'],
  ['no-op replacement', r => {r.replacements[0].after = clone(r.replacements[0].before);}, 'successor.replacement-invalid'],
  // Duplicate identity and over-budget cardinality are separate boundaries.
  // Keep the same row count even when the current review fills its budget.
  ['duplicate replacement', r => {r.replacements[1] = clone(r.replacements[0]);}, 'successor.selector-duplicate'],
  ['duplicate addition', r => {r.additions = [clone(additionFixture), clone(additionFixture)];}, 'successor.selector-duplicate'],
  ['addition replaces old pin', r => {r.additions = [{...clone(additionFixture), pin: clone(r.replacements[0].before)}];}, 'successor.selector-duplicate'],
  ['dependency resolution relabel', r => {r.additions = [clone(additionFixture)]; r.additions[0].pin.resolution = 'dsh-module';}, 'successor.addition-invalid'],
  ['missing review explanation', r => {r.additions = [clone(additionFixture)];r.additions[0].reason = '';}, 'successor.addition-invalid'],
  ['empty delta', r => {r.additions = [];r.replacements = [];}, 'successor.review-invalid'],
  ['oversized delta', r => {r.additions = Array(17).fill(additionFixture);}, 'successor.review-invalid'],
];
for (const [name, change, expected] of invalidReviews) test(`review refuses ${name}`, () => {
  const changed = clone(review); change(changed);
  assert.throws(() => deriveReviewedDshGraphSuccessor(parentBytes, changed), code(expected));
});

test('review and parent input bytes are bounded and malformed review data refuses', () => {
  assert.throws(() => deriveReviewedDshGraphSuccessor(parentBytes, 'x'.repeat(65537)), code('successor.review-too-large'));
  assert.throws(() => deriveReviewedDshGraphSuccessor(parentBytes, '{'), code('successor.review-invalid'));
  assert.throws(() => deriveReviewedDshGraphSuccessor(Buffer.alloc(1048577), review), code('manifest.too-large'));
});

test('candidate cannot accept different local bytes or omit a required inherited static import', async () => {
  const home = fixture();
  try {
    for (const [kind, mutate, reason] of [
      ['changed', r => {(r.replacements[0]?.after ?? r.additions[0].pin).sha256 = '0'.repeat(64);}, 'source.pin-mismatch'],
      ['omitted', () => {}, 'source.static-import-unpinned'],
    ]) {
      const changed = clone(currentReview); mutate(changed);
      let selectedParentPath = currentParentPath;
      const required = 'packages/codex-app-server-wrapper/src/provider-handoff-observation.mjs';
      if (kind === 'omitted') {
        const fixtureParent = clone(currentParent);
        fixtureParent.source_pins = fixtureParent.source_pins.filter(pin => pin.reference !== required);
        // A missing inherited dependency is distinct from an invalid old pin.
        // Remove its replacement too, so static closure verification owns refusal.
        changed.replacements = changed.replacements.filter(row => row.before.reference !== required);
        fixtureParent.material_digest = materialDigest(fixtureParent);
        const fixtureBytes = JSON.stringify(fixtureParent);
        selectedParentPath = join(home, 'omitted.parent.json'); writeFileSync(selectedParentPath, fixtureBytes);
        changed.parent.file_sha256 = sha256(Buffer.from(fixtureBytes));
        changed.parent.material_digest = fixtureParent.material_digest;
      }
      const path = join(home, `${kind}.json`); writeFileSync(path, JSON.stringify(changed));
      await assert.rejects(() => prepareDshGraphSuccessor({parent_path: selectedParentPath, review_path: path, roots}),
        error => error.code === 'successor.source-unverified' && error.reason_codes.includes(reason)
          && (kind !== 'omitted' || error.missing_source_refs.includes(required)));
    }
    assert.equal(sha256(readFileSync(parentPath)), review.parent.file_sha256);
  } finally {rmSync(home, {recursive: true, force: true});}
});

test('file inputs refuse oversized reviews, directories and redirected inputs before graph traversal', async () => {
  const home = fixture();
  try {
    const oversized = join(home, 'oversized.json');writeFileSync(oversized, 'x'.repeat(65537));
    for (const path of [oversized, home]) {
      await assert.rejects(() => prepareDshGraphSuccessor({parent_path: parentPath, review_path: path, roots}),
        code('successor.input-file-invalid'));
    }
    const redirected = join(home, 'redirected.json');symlinkSync(reviewPath, redirected);
    await assert.rejects(() => prepareDshGraphSuccessor({parent_path: parentPath, review_path: redirected, roots}),
      code('successor.input-file-invalid'));
    assert.equal(sha256(readFileSync(parentPath)), review.parent.file_sha256);
  } finally {rmSync(home, {recursive: true, force: true});}
});

test('actual reviewed successor verifies every source, static import and installed package without writes', async () => {
  const {manifest, receipt} = await prepare();
  assert.equal(receipt.verification.ok, true);
  assert.equal(receipt.verification.source_pin_count, currentParent.source_pins.length + currentReview.additions.length);
  assert.equal(receipt.verification.package_instances, 523);
  assert.equal(receipt.verification.file_count, 25509);
  assert.equal(receipt.verification.byte_count, 224470900);
  assert.equal(receipt.verification.native_file_count, 14);
  assert.equal(receipt.output_writes, 0);
  assert.equal(receipt.implicit_download, false);
  assert.equal(receipt.qualification, 'unqualified');
  assert.equal(receipt.authority_effect, 'none');
  assert.equal(canonicalJson(manifest.runtime), canonicalJson(parent.runtime));
  console.log(JSON.stringify(receipt));
});

test('explicit source-only Companion selection consumes the current recipe without a launcher or default promotion', async () => {
  const selected = await inspectDshRuntimeSource(runtimeSelection);
  assert.equal(selected.manifest.material_digest, runtimeManifest.material_digest);
  assert.equal(selected.source_provenance.kind, 'reviewed-successor');
  assert.equal(selected.verified.ok, true);
  assert.equal(selected.verified.callback_origin, 'unproved');
  assert.equal(selected.verified.serving_graph_lock, 'not-established');
  assert.equal(sha256(readFileSync(parentPath)), review.parent.file_sha256);
});

test('explicit successor copies offline, executes the pinned headless canary and rejects copied corruption', {
  skip: process.env.ARE_DSH_SUCCESSOR_NATIVE_TESTS !== '1' ? 'Explicit native/copy test opt-in required'
    : process.platform !== 'linux' ? 'exact review is Linux only' : false, timeout: 240000,
}, async () => {
  const home = fixture();
  try {
    await prepare();
    const manifest = runtimeManifest;
    const candidatePath = join(home, 'successor.json'); writeFileSync(candidatePath, JSON.stringify(manifest));
    // Default ancestor still refuses. No fallback or mutable default selection.
    await assert.rejects(() => inspectDshRuntimeSource({adapter_root: adapterRoot, manifest_path: parentPath}),
      /companion.dsh-source-unverified:source.pin-mismatch/u);
    const distribution = materializeStandaloneDistribution(join(home, 'distribution'), COMPANION_RUNTIME_SOURCE_OPTIONS);
    const target = join(home, 'distribution/cyberAlchemy-v2/implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter');
    const receipt = await materializeDshRuntimeDependencies(target,
      runtimeSelection);
    assert.equal(receipt.manifest_digest, manifest.material_digest);
    assert.equal(receipt.private_patch_file_count, 12);
    assert.equal(receipt.package_set_sha256, parent.installed_package_set.package_set_sha256);
    const extracted = await inspectPackagedDshRuntime({adapter_root: target,
      bundle_root: home, dependency_receipt: receipt});
    assert.equal(extracted.verified.source_pin_count, runtimeManifest.source_pins.length);
    const env = {...process.env};
    for (const key of ['NODE_TEST_CONTEXT', 'NODE_OPTIONS', 'NODE_PATH', 'ARE_DSH_ENTRY']) delete env[key];
    const canary = spawnSync(process.execPath, [join(target, 'scripts/canary.mjs')], {
      cwd: target, env, encoding: 'utf8', timeout: 150000, maxBuffer: 1024 * 1024,
    });
    assert.equal(canary.status, 0, `${canary.error?.code ?? ''}\n${canary.stdout}\n${canary.stderr}`);
    const result = JSON.parse(canary.stdout);
    assert.equal(result.ok, true);assert.equal(result.provider_requests, 1);assert.equal(result.tools_advertised, 0);
    assert.equal(result.authority_effect, 'none');
    assert.equal(existsSync(join(target, 'node_modules/.bin')), false);
    const diagnostic = join(target, '../codex-app-server-wrapper/client/read-diagnostic.js');
    writeFileSync(diagnostic, `${readFileSync(diagnostic, 'utf8')}\n`);
    await assert.rejects(() => inspectPackagedDshRuntime({adapter_root: target,
      bundle_root: home, dependency_receipt: receipt}), /companion.dsh-copy-unverified:source.pin-mismatch/u);
    console.log(JSON.stringify({schema_version: 'are.dsh-reviewed-offline-copy-test/v1',
      source_closure_digest: distribution.closure_digest, dsh_dependencies: receipt,
      local_canary: result, external_provider_requests: 0, native_gui: 'not-launched'}));
  } finally {rmSync(home, {recursive: true, force: true});}
});

test('native disposable Web Host consumes the successor, qualifies and binds distinct Agents', {
  skip: process.env.ARE_DSH_SUCCESSOR_NATIVE_TESTS !== '1' ? 'Explicit native/copy test opt-in required'
    : process.platform !== 'linux' ? 'exact review is Linux only' : false, timeout: 240000,
}, async () => {
  const home = fixture();
  let child;
  try {
    await prepare();
    const manifest = runtimeManifest;
    const candidatePath = join(home, 'successor.json');writeFileSync(candidatePath, JSON.stringify(manifest));
    const schema = 'are.dsh-host-owned-graph-probe/v1';
    child = fork(fileURLToPath(new URL('./fixtures/web-host-owned-graph-probe.mjs', import.meta.url)), [], {
      execArgv: [], stdio: ['ignore', 'pipe', 'pipe', 'ipc'], detached: true,
      env: {...process.env, DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1', NO_COLOR: '1',
        ARE_DSH_HOST_MANIFEST: candidatePath, ARE_DSH_HOST_DISCOVERY: '0'},
    });
    let stderr = '';child.stderr.on('data', bytes => {stderr = (stderr + bytes).slice(-2048);});
    child.stdout.resume();
    const messages = [];let waiter;let failure;
    child.on('message', message => {
      if (message?.schema_version !== schema || message.kind === 'verification-stage') return;
      if (waiter) {const resolve = waiter.resolve;waiter = null;resolve(message);} else messages.push(message);
    });
    const failed = error => {failure = error;if (waiter) {waiter.reject(error);waiter = null;}};
    child.on('error', failed);
    child.on('exit', (status, signal) => failed(new Error(`Host exited:${status ?? signal}:${stderr}`)));
    const next = () => new Promise((resolve, reject) => {
      if (messages.length) resolve(messages.shift());else if (failure) reject(failure);else waiter = {resolve, reject};
    });
    const send = async (request_key, command, request) => {
      child.send({schema_version: schema, request_key, command, request});
      const reply = await next();assert.equal(reply.kind, 'response');assert.equal(reply.request_key, request_key);
      return reply.result;
    };
    const timeout = setTimeout(() => {
      failed(new Error('Reviewed successor Host timeout'));
      try {process.kill(-child.pid, 'SIGTERM');} catch (error) {if (error.code !== 'ESRCH') throw error;}
    }, 180000);
    try {
      const ready = await next();assert.equal(ready.kind, 'ready', stderr);
      assert.equal(ready.receipt.state, 'qualified');assert.equal(ready.receipt.epoch, 1);
      assert.equal(ready.host_observation.structure.counts.unknown, 0);
      const alternate = await send('alternate', 'alternate-writer-services');
      assert.equal(alternate.subagents, false);assert.equal(alternate.dynamic_cordis_runner, false);
      const denied = await send('identity', 'create', {sessionId: 'caller-chosen'});
      assert.equal(denied.reason_code, 'dsh-web.create-request-not-fresh');
      const first = await send('first', 'create', {});const second = await send('second', 'create', {});
      assert.equal(first.binding.status, 'active');assert.equal(second.binding.status, 'active');
      assert.notEqual(first.created.sessionId, second.created.sessionId);
      assert.equal(first.graph.epoch, 2);assert.equal(second.graph.epoch, 3);
      assert.equal(second.observation.structure.counts.unknown, 0);
      assert.deepEqual(await send('stop', 'dispose'), {disposed: true});
      console.log(JSON.stringify({schema_version: 'are.dsh-reviewed-native-host-test/v1',
        manifest_id: manifest.manifest_id, material_digest: manifest.material_digest,
        graph_epochs: [ready.receipt.epoch, first.graph.epoch, second.graph.epoch],
        distinct_agents: 2, unrecognized_graph_nodes: 0, external_provider_requests: 0,
        live_activation: false, authority_effect: 'none'}));
    } finally {clearTimeout(timeout);}
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      try {process.kill(-child.pid, 'SIGTERM');} catch (error) {if (error.code !== 'ESRCH') throw error;}
      const force = setTimeout(() => {try {process.kill(-child.pid, 'SIGKILL');} catch {}}, 3000);
      try {await exited;} finally {clearTimeout(force);}
    }
    rmSync(home, {recursive: true, force: true});
  }
});
