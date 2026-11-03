import assert from 'node:assert/strict';
import test from 'node:test';
import {nativeSha256HexText} from '../native-sha256.mjs';
import {sha256HexText, canonicalJson} from '../../intent-route-resolver/src/canonical-json.mjs';

for (const [name, value] of [['empty', ''], ['ASCII', 'abc'], ['Unicode', 'café 🌿 漢字'],
  ['lone high surrogate', '\ud800'], ['lone low surrogate', '\udfff'], ['mixed surrogate', '🌿\ud800tail'],
  ['canonical escapes', canonicalJson({a: '\ud800', b: '\udfff', c: '🌿'})],
  ['padding boundary 55', 'x'.repeat(55)], ['padding boundary 56', 'x'.repeat(56)],
  ['padding boundary 64', 'x'.repeat(64)], ['ledger-sized', canonicalJson({rows: Array.from({length: 1000}, (_, i) => ({i, text: 'full35 café 🌿'}))})]])
  test(`Node digest is byte-identical to portable evidence for ${name}`, () => {
    assert.equal(nativeSha256HexText(value), sha256HexText(value));
  });

test('Node acceleration preserves every UTF16 code unit encoding, including unpaired surrogates', () => {
  let value = '';
  for (let code = 0; code <= 0xffff; code++) value += String.fromCharCode(code);
  assert.equal(nativeSha256HexText(value), sha256HexText(value));
});

// Open Questions: native acceptance and sustained resource limits are owned by
// the finishing DAG; these are offline identity checks, not release approval.
