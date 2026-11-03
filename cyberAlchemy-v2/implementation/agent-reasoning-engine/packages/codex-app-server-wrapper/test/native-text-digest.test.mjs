import assert from 'node:assert/strict';
import test from 'node:test';
import {sha256HexText,digestValue,canonicalJson} from '../src/canonical.mjs';
import {sha256HexText as portable} from '../../intent-route-resolver/src/canonical-json.mjs';

test('Node-owned wrapper text digests preserve every portable byte convention',()=>{
  for(const value of ['', 'abc', 'á世界😀', '\ud800', '\udfff', 'a\ud800b\udfffc',
    '\u0000\n\r\t"\\', 'scope'.repeat(32768), canonicalJson({full_scope:['35 obligations','11 decisions'],text:'😀\ud800'})])
    assert.equal(sha256HexText(value),portable(value));
});
test('wrapper canonical object digests retain the same portable source binding',()=>{
  for(const value of [{source:'full',count:35,decisions:11},[null,true,false,-0,'世界'],{text:'\ud800'}])
    assert.equal(digestValue(value),portable(canonicalJson(value)));
});

// Open Questions: native timing and source qualification remain in the finishing DAG.
