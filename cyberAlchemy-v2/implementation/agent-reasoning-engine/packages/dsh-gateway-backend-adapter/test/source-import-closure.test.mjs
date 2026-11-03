import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {describeSourcePin, verifyLocalStaticImportClosure,
  MAX_STATIC_IMPORT_SOURCE_BYTES, MAX_STATIC_IMPORT_TOTAL_BYTES,
  MAX_STATIC_IMPORT_MODULES} from '../src/dsh-graph-manifest.mjs';

async function fixture(files) {
  const home = await mkdtemp(join(tmpdir(), 'are-static-import-closure-'));
  const areRoot = join(home, 'are');
  const adapterRoot = join(areRoot, 'packages', 'adapter');
  const nodeModules = join(adapterRoot, 'node_modules');
  const dshPackage = join(nodeModules, 'dsh', 'package.json');
  try {
    await mkdir(join(nodeModules, 'dsh'), {recursive: true});
    await writeFile(join(areRoot, 'package.json'), JSON.stringify({name: '@fixture/are', version: '1.0.0'}));
    await writeFile(join(adapterRoot, 'package.json'), JSON.stringify({name: '@fixture/adapter', version: '1.0.0'}));
    await writeFile(dshPackage, JSON.stringify({name: 'dsh', version: '1.0.0'}));
    for (const [path, source] of Object.entries(files)) {
      await mkdir(join(areRoot, path, '..'), {recursive: true});
      await writeFile(join(areRoot, path), source);
    }
    const roots = {adapter_root: adapterRoot, dsh_package_json: dshPackage, node_modules_root: nodeModules};
    const pins = async refs => Promise.all(refs.map(reference => describeSourcePin({
      selector: `are:${reference}`, resolution: 'are-relative', reference}, roots)));
    return {home, areRoot, roots, pins, close: () => rm(home, {recursive: true, force: true})};
  } catch (error) { await rm(home, {recursive: true, force: true}); throw error; }
}

test('static closure includes reexports and JSON without executing modules or treating comments/strings as imports', async () => {
  const files = {
    'entry.mjs': `import './dep.mjs'; export * from './reexport.mjs';
      import data from './data.json' with {type: 'json'};
      const ignored = "import './not-a-module.mjs'";
      // import './also-not-a-module.mjs';
      throw new Error('Input modules must never execute');`,
    'dep.mjs': `import './entry.mjs'; export const value = 1;`,
    'reexport.mjs': `export {value} from './dep.mjs';`,
    'data.json': '{}',
  };
  const h = await fixture(files);
  try {
    const result = await verifyLocalStaticImportClosure(await h.pins(Object.keys(files)), h.roots);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.static_import_module_count, 3);
    assert.equal(result.static_local_import_count, 5);
    assert.equal(result.static_import_scope, 'literal-local-static-esm-only');
  } finally { await h.close(); }
});

test('a missing transitive dependency fails despite every listed pin matching', async () => {
  const h = await fixture({'entry.mjs': `export * from './dep.mjs';`,
    'dep.mjs': `import './leaf.mjs';`, 'leaf.mjs': 'export const value = 1;'});
  try {
    const result = await verifyLocalStaticImportClosure(await h.pins(['entry.mjs', 'dep.mjs']), h.roots);
    assert.deepEqual(result.reason_codes, ['source.static-import-unpinned']);
    assert.deepEqual(result.missing_source_refs, ['leaf.mjs']);
    assert.equal((await verifyLocalStaticImportClosure(await h.pins(['entry.mjs', 'dep.mjs', 'leaf.mjs']), h.roots)).ok, true);
  } finally { await h.close(); }
});

test('escaped literal import names are parsed while dynamic imports retain an explicit separate ceiling', async () => {
  const h = await fixture({'entry.mjs': String.raw`import './de\u0070.mjs'; import('./dynamic-unpinned.mjs');`, 'dep.mjs': ''});
  try {
    const result = await verifyLocalStaticImportClosure(await h.pins(['entry.mjs', 'dep.mjs']), h.roots);
    assert.equal(result.ok, true);
    assert.equal(result.static_local_import_count, 1);
    assert.equal(result.static_import_scope, 'literal-local-static-esm-only');
  } finally { await h.close(); }
});

for (const [name, source, reason] of [
  ['missing file', `import './absent.mjs';`, 'source.static-import-resolution-failed'],
  ['malformed syntax', 'export const = ;', 'source.static-import-parse-failed'],
  ['query alias', `import './dep.mjs?alias';`, 'source.static-import-reference-invalid'],
  ['fragment alias', `import './dep.mjs#alias';`, 'source.static-import-reference-invalid'],
  ['path escape', `import '../outside.mjs';`, 'source.static-import-path-escape'],
]) test(`static closure refuses ${name} without evaluating input`, async () => {
  const h = await fixture({'entry.mjs': source, 'dep.mjs': ''});
  try {
    await writeFile(join(h.home, 'outside.mjs'), 'throw new Error("do not execute");');
    const result = await verifyLocalStaticImportClosure(await h.pins(['entry.mjs', 'dep.mjs']), h.roots);
    assert.deepEqual(result.reason_codes, [reason]);
  } finally { await h.close(); }
});

test('changed source bytes cannot borrow an earlier pin, and duplicate physical pins are refused', async () => {
  const h = await fixture({'entry.mjs': 'export const value = 1;'});
  try {
    const pins = await h.pins(['entry.mjs']);
    assert.deepEqual((await verifyLocalStaticImportClosure([...pins, {...pins[0], selector: 'alias'}], h.roots)).reason_codes,
      ['source.static-import-pin-duplicate']);
    await writeFile(join(h.areRoot, 'entry.mjs'), 'export const value = 2;');
    assert.deepEqual((await verifyLocalStaticImportClosure(pins, h.roots)).reason_codes, ['source.pin-mismatch']);
  } finally { await h.close(); }
});

test('static parsing has bounded source bytes and module count', async () => {
  const h = await fixture({'large.mjs': ' '.repeat(MAX_STATIC_IMPORT_SOURCE_BYTES + 1)});
  try {
    assert.deepEqual((await verifyLocalStaticImportClosure(await h.pins(['large.mjs']), h.roots)).reason_codes,
      ['source.static-import-byte-limit']);
    const refs = [];
    for (let index = 0; index <= MAX_STATIC_IMPORT_MODULES; index++) {
      const ref = `small-${index}.mjs`; refs.push(ref);
      await writeFile(join(h.areRoot, ref), '');
    }
    assert.deepEqual((await verifyLocalStaticImportClosure(await h.pins(refs), h.roots)).reason_codes,
      ['source.static-import-module-limit']);
    const aggregate = [];
    for (let index = 0; index <= MAX_STATIC_IMPORT_TOTAL_BYTES / MAX_STATIC_IMPORT_SOURCE_BYTES; index++) {
      const ref = `aggregate-${index}.mjs`; aggregate.push(ref);
      await writeFile(join(h.areRoot, ref), ' '.repeat(MAX_STATIC_IMPORT_SOURCE_BYTES));
    }
    assert.deepEqual((await verifyLocalStaticImportClosure(await h.pins(aggregate), h.roots)).reason_codes,
      ['source.static-import-byte-limit']);
  } finally { await h.close(); }
});
