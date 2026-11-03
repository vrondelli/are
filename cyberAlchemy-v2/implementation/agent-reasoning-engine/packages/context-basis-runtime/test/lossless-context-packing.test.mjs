import assert from 'node:assert/strict';
import test from 'node:test';
import {cpSync, mkdirSync, mkdtempSync, rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {packLosslessContext, restoreLosslessContext, LOSSLESS_CONTEXT_PACKING_LIMITS as L} from '../index.mjs';
import {canonicalJson, digestValue} from '../src/canonical.mjs';

const bindings = result => ({expected_projection_digest: result.digest, expected_expanded_digest: result.expanded_digest});
const source = () => ({records: Array.from({length: 35}, (_, n) => ({
  schema_version: 'retained-original-schema/v1', source_ref: `cyberAlchemy-v2/implementation/agent-reasoning-engine/feature-${n}`,
  mandatory: true, authority_effect: 'none', count: n, value: n % 2 ? null : true,
  text: `Preserve exact 日本語 🦉 semantic content ${n}.`,
  marker: [n, 'literal tuple'], reserved: ['@table', ['@array', null]],
}))});

test('owner packing restores all original values, identities and literal markers deterministically', () => {
  const original = source(), packed = packLosslessContext(original);
  assert.equal(packed.ok, true, JSON.stringify(packed.reason_codes));
  assert.ok(packed.inline_bytes < packed.expanded_bytes);
  assert.equal(packed.inline_bytes, Buffer.byteLength(canonicalJson(packed.value)));
  assert.ok(packed.inline_bytes <= 32768);
  assert.deepEqual(restoreLosslessContext(packed.value, bindings(packed)).value, original);
  assert.deepEqual(packLosslessContext(original), packed);
  assert.deepEqual(packLosslessContext({records: original.records.map(row => Object.fromEntries(Object.entries(row).reverse()))}), packed);
  assert.equal(Object.isFrozen(packed.value), true);
  assert.equal(Object.isFrozen(restoreLosslessContext(packed.value, bindings(packed)).value.records), true);
});

test('consumer needs independent expected projection and expanded identities, not a self-sealed hash', () => {
  const packed = packLosslessContext(source());
  assert.equal(restoreLosslessContext(packed.value).ok, false);
  const changed = structuredClone(packed.value);
  changed.body = {substituted: true}; changed.expanded_digest = digestValue({substituted: true});
  assert.equal(restoreLosslessContext(changed, bindings(packed)).ok, false);
  assert.equal(restoreLosslessContext(changed, {expected_projection_digest: digestValue(changed),
    expected_expanded_digest: packed.expanded_digest}).ok, false);
});

test('bounded prefix search accounts for repeated exact identity strings while preserving original digests', () => {
  const shared = digestValue({original_owner_identity: 'repeated independently in several consumer witnesses'});
  const original = {context_digest: shared, envelope_digest: shared,
    semantic_state: {owner_digest: shared}, receipt: {expected_digest: shared},
    literal: [0, 'typed tuple stays literal'], unicode: '日本語 🦉'};
  const packed = packLosslessContext(original);
  assert.equal(packed.ok, true);
  assert.ok(packed.value.prefixes.includes(shared), 'Repeated full identities are candidates, not discarded by a unique-string Set.');
  assert.ok(packed.inline_bytes < Buffer.byteLength(canonicalJson({...packed.value, prefixes: [], body: original})));
  assert.deepEqual(restoreLosslessContext(packed.value, bindings(packed)).value, original);
  assert.deepEqual(packLosslessContext(Object.fromEntries(Object.entries(original).reverse())), packed);
  assert.ok(packed.value.prefixes.length <= L.prefixes);
});

for (const mutate of [
  value => {value.schema_version = 'unknown/v2';},
  value => {value.extra = true;},
  value => {value.authority_effect = 'approved';},
  value => {value.prefixes = ['a'.repeat(16), 'a'.repeat(16)];},
  value => {value.prefixes = Array.from({length: 33}, (_, n) => 'a'.repeat(16) + n);},
  value => {value.body = [99999, 'bad prefix index'];},
  value => {value.body = ['@table', {}, ['column', 'column'], {}, [[1, 2], [3, 4]]];},
  value => {value.body = ['@table', {}, ['column'], {column: ['one']}, [[99], [0]]];},
  value => {value.body = ['@table', {}, ['column'], {}, [[1, 2], [3]]];},
  value => {value.body = ['@table', {}, [], {}, Array.from({length: 257}, () => [])];},
  value => {value.body = ['@array', [], 'extra'];},
]) test('closed decoder refuses malformed or substituted material: ' + mutate.toString(), () => {
  const packed = packLosslessContext(source()), changed = structuredClone(packed.value);
  mutate(changed);
  assert.equal(restoreLosslessContext(changed, {expected_projection_digest: digestValue(changed),
    expected_expanded_digest: packed.expanded_digest}).ok, false);
});

test('bounded decode refuses expansion bombs before constructing an expanded payload', () => {
  const packed = {schema_version: 'are.lossless-context-packing/v1', prefixes: [], authority_effect: 'none',
    expanded_digest: '0'.repeat(64), body: ['@table', {constant: 'x'.repeat(4096)}, [], {}, Array.from({length: 256}, () => [])]};
  const result = restoreLosslessContext(packed, {expected_projection_digest: digestValue(packed), expected_expanded_digest: packed.expanded_digest});
  assert.equal(result.ok, false);
  assert.deepEqual(result.reason_codes, ['context.packing-byte-limit']);
});

test('bound input refuses excessive bytes, depth, cycles, accessors and non-JSON values without getters', () => {
  let getters = 0;
  const getter = {get secret() {getters++; return 'must not read';}}, cyclic = {}; cyclic.self = cyclic;
  const sparse = new Array(1); sparse.extra = 'not a JSON array element';
  const foreignArray = [1]; Object.setPrototypeOf(foreignArray, {map() {getters++; return [];}});
  const deep = []; let cursor = deep; for (let n = 0; n < L.depth + 1; n++) {const next = []; cursor.push(next); cursor = next;}
  for (const value of [getter, cyclic, sparse, foreignArray, deep, {bad: NaN}, {bad: undefined}, {bad: -0}, {bad: BigInt(1)},
    {huge: 'x'.repeat(L.string_bytes + 1)}, Array.from({length: L.nodes + 1}, () => null)]) {
    assert.equal(packLosslessContext(value).ok, false);
  }
  assert.equal(getters, 0);
});

test('hard 32768-byte budget refuses incompressible mandatory payload rather than dropping it', () => {
  const input = Array.from({length: 1000}, (_, n) => digestValue({n}));
  const result = packLosslessContext(input);
  assert.equal(result.ok, false);
  assert.deepEqual(result.reason_codes, ['context.packing-budget-exceeded']);
  assert.equal(result.residue[0].max_inline_bytes, 32768);
  assert.equal(input.length, 1000);
});

test('JSON object keys including prototype names and typed literal arrays survive exactly', () => {
  const value = JSON.parse('{"__proto__":{"injected":true},"constructor":null,"prototype":[3,"literal"],"empty":[],"nil":null}');
  const packed = packLosslessContext(value);
  assert.equal(packed.ok, true);
  assert.deepEqual(restoreLosslessContext(packed.value, bindings(packed)).value, value);
  assert.equal({}.injected, undefined);
});

const symbolOptions = {packing_schema: 'are.lossless-context-packing/v2'};
const symbolBindings = result => ({...bindings(result), ...symbolOptions});
const compactOptions={packing_schema:'are.lossless-context-packing/v3'};
test('explicit compact symbols preserve prefixed hashes, key-name strings, literal collisions and primitive identities',()=>{
  const hash=digestValue({original:'owner'}),original={...source(),source_ref:'source:'+hash,
    key:'source_ref',literal:[[-10,'literal','a'.repeat(43)],[-11,0]],unicode:'Exact 日本語 🦉'};
  const packed=packLosslessContext(original,compactOptions);
  assert.equal(packed.ok,true,JSON.stringify(packed));
  assert.deepEqual(restoreLosslessContext(packed.value,{...bindings(packed),...compactOptions}).value,original);
  assert.deepEqual(packLosslessContext(original,compactOptions),packed);
  assert.equal(restoreLosslessContext(packed.value,{...bindings(packed),...symbolOptions}).ok,false);
  assert.equal(restoreLosslessContext(packed.value,bindings(packed)).ok,false);
  for(const body of [[-10,'prefix','A'.repeat(42)+'B'],[-10,'','A'.repeat(43)],[-10,'x'.repeat(257),'A'.repeat(43)],
    [-10,['prefix'],'A'.repeat(43)],[-11,-1],[-11,999],[-11,'0']]){
    const changed={...packed.value,body};
    assert.equal(restoreLosslessContext(changed,{...compactOptions,expected_projection_digest:digestValue(changed),
      expected_expanded_digest:packed.expanded_digest}).ok,false);
  }
});
for (const symbols of [false,true]) test('nested empty table expansion charges every output row before allocation (' + (symbols?'v2':'v1') + ')', () => {
  const empty = symbols ? [-1, []] : {};
  const table = constants => ['@table', constants, [], empty, Array.from({length: 256}, () => [])];
  const property = value => symbols ? [-1, [0, value]] : {cell: value};
  const body = table(property(table(property(table(empty)))));
  const value = {schema_version: symbols ? symbolOptions.packing_schema : 'are.lossless-context-packing/v1', prefixes: [],
    ...(symbols ? {keys: ['cell'], strings: []} : {}), authority_effect: 'none', expanded_digest: '0'.repeat(64), body};
  const result = restoreLosslessContext(value, {packing_schema: value.schema_version,
    expected_projection_digest: digestValue(value), expected_expanded_digest: value.expanded_digest});
  assert.equal(result.ok, false); assert.deepEqual(result.reason_codes, ['context.packing-structure-limit']);
});
test('explicit v2 dictionary and canonical hex restore every value including collision and prototype names', () => {
  const original = {...source(), distinct: Array.from({length: 35}, (_, n) => ({
    ['unique_row_' + n]: digestValue({n}), repeated_long_property_name: digestValue({n, second: true})})),
  prototype: JSON.parse('{"__proto__":{"injected":true},"constructor":null}'),
  literal: [[-1, [0, true]], [-2, 'literal'], [-3, []], [-4, 0], [-5, []], [-6, []], [-7, []]], unicode: '日本語 🦉'};
  const result = packLosslessContext(original, symbolOptions);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.value.schema_version, symbolOptions.packing_schema);
  assert.deepEqual(restoreLosslessContext(result.value, symbolBindings(result)).value, original);
  assert.deepEqual(packLosslessContext(original, symbolOptions), result);
  assert.equal(restoreLosslessContext(result.value, bindings(result)).ok, false, 'Default v1 reader refuses v2.');
  assert.equal(restoreLosslessContext(packLosslessContext(original).value,
    {...symbolBindings(result)}).ok, false, 'Explicit v2 reader refuses v1.');
  assert.equal({}.injected, undefined);
});

for (const body of [
  [-1, [0, true, 0, false]], [-1, [-1, true]], [-1, [0.5, true]],
  [-1, [512, true]], [-1, [0]], [-1, {}, 'extra'], {literal: 'not encoded'},
  [-2, 'A'.repeat(42) + '='], [-2, 'A'.repeat(42) + 'B'], [-2, 'A'.repeat(44)],
  [-2, null], [-3, []], [-3, ['not-reserved', true]], [-4, -1], [-4, 999999],
  [-5, []], [-6, [999999]], [-7, [999999]],
]) test('explicit v2 refuses malformed typed symbols before accepting a resealed payload: ' + JSON.stringify(body), () => {
  const result = packLosslessContext({key: 'a'.repeat(64)}, symbolOptions), value = {...result.value, body};
  assert.equal(restoreLosslessContext(value, {...symbolBindings(result), expected_projection_digest: digestValue(value)}).ok, false);
});

test('v2 retains decoder limits for repeated keys, dictionary size, depth and incompressible content', () => {
  const result = packLosslessContext({key: true}, symbolOptions);
  for (const keys of [['same', 'same'], ['z', 'a'], [3], Array.from({length: 513}, (_, n) => String(n).padStart(4, '0'))]) {
    const value = {...result.value, keys};
    assert.equal(restoreLosslessContext(value, {...symbolBindings(result), expected_projection_digest: digestValue(value)}).ok, false);
  }
  const bomb = {...result.value, keys: ['x'.repeat(4096)], body: Array.from({length: 256}, () => [-1, [0, null]])};
  const refused = restoreLosslessContext(bomb, {...symbolBindings(result), expected_projection_digest: digestValue(bomb)});
  assert.equal(refused.ok, false); assert.deepEqual(refused.reason_codes, ['context.packing-byte-limit']);
  assert.equal(packLosslessContext(Array.from({length: 1000}, (_, n) => digestValue({n})), symbolOptions).ok, false);
  assert.equal(packLosslessContext({small: true}, {packing_schema: 'unknown'}).ok, false);
});

test('v2 shares exact repeated long strings and fragments while preserving literal numeric markers', () => {
  const phrase = 'An independently retained full semantic requirement must never be omitted.';
  const value = {requirement: phrase, duplicate: phrase, text: ('prefix ' + phrase + ' suffix\n').repeat(20),
    literal: [-6, [0, 'literal fragment']], array: [-7, [0]], unicode: 'Exact 日本語 🦉'};
  const result = packLosslessContext(value, symbolOptions);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(restoreLosslessContext(result.value, symbolBindings(result)).value, value);
  assert.ok(result.inline_bytes < result.expanded_bytes / 2);
  for (const strings of [['same', 'same'], [3]]) {
    const changed = {...result.value, strings};
    assert.equal(restoreLosslessContext(changed, {...symbolBindings(result), expected_projection_digest: digestValue(changed)}).ok, false);
  }
});

test('v2 owner codec runs from a copied source package outside the repository without file lookups', context => {
  const directory = mkdtempSync(join(tmpdir(), 'are-symbol-codec-copy-'));
  context.after(() => rmSync(directory, {recursive: true, force: true}));
  const destination = join(directory, 'context-basis-runtime', 'src'); mkdirSync(destination, {recursive: true});
  for (const file of ['canonical.mjs','lossless-context-packing.mjs']) cpSync(new URL('../src/' + file, import.meta.url), join(destination, file));
  mkdirSync(join(directory, 'intent-route-resolver'));
  cpSync(new URL('../../intent-route-resolver/index.mjs', import.meta.url), join(directory, 'intent-route-resolver', 'index.mjs'));
  cpSync(new URL('../../intent-route-resolver/src/', import.meta.url), join(directory, 'intent-route-resolver', 'src'), {recursive: true});
  const value = {...source(), original: 'retain raw input\n 日本語 🦉'};
  const script = `import assert from 'node:assert/strict';import{packLosslessContext,restoreLosslessContext}from './context-basis-runtime/src/lossless-context-packing.mjs';
    const value=${JSON.stringify(value)};for(const options of [${JSON.stringify(symbolOptions)},${JSON.stringify(compactOptions)}]){
      const result=packLosslessContext(value,options);assert.equal(result.ok,true);
      assert.deepEqual(restoreLosslessContext(result.value,{...options,expected_projection_digest:result.digest,
      expected_expanded_digest:result.expanded_digest}).value,value);}process.stdout.write('copied-v2-v3-owner-PASS');`;
  const run = spawnSync(process.execPath, ['--input-type=module','-e',script], {cwd: directory, encoding: 'utf8', timeout: 10000});
  assert.equal(run.status, 0, run.stderr); assert.equal(run.stdout, 'copied-v2-v3-owner-PASS');
});

// Open Questions: owner envelope/reuse and real consumer receipt binding remain
// separate integration work; this pure projection changes no default admission.
