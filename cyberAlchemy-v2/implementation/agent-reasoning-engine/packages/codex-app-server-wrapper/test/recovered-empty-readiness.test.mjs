import test from 'node:test';import assert from 'node:assert/strict';
import {digestValue} from '../src/canonical.mjs';
import {materializeRecoveredEmptyReadiness,validRecoveredEmptyReadiness} from '../src/recovered-empty-readiness.mjs';
const fields={thread_id:'owned',...Object.fromEntries(['creation_acceptance_digest','retention_binding_digest','native_history_digest',
  'connection_epoch_digest','session_snapshot_digest','recovered_admission_digest'].map(k=>[k,digestValue(k)]))};
const seal=v=>{const {proof_digest,...m}=v;return {...m,proof_digest:digestValue(m)};};
test('recovered empty readiness is distinct sealed historical current-reader evidence, not fresh creation or permission',()=>{
  const v=materializeRecoveredEmptyReadiness(fields);assert.equal(validRecoveredEmptyReadiness(v,'owned'),true);
  assert.equal(v.disposition,'recovery-first-turn-ready');assert.equal(v.authority_effect,'none');assert.equal(v.historical,true);
  assert.throws(()=>{v.native_turn_count=1;},TypeError);
});
for(const [name,patch] of Object.entries({fresh:{disposition:'first-turn-ready'},wrong_version:{schema_version:'are.gateway-owned-runtime/v1'},
  nonempty:{native_turn_count:1},not_historical:{historical:false},authority:{authority_effect:'resume'},extra:{extra:true},
  no_creation:{creation_acceptance_digest:null},no_name:{retention_binding_digest:null},no_history:{native_history_digest:null},
  no_epoch:{connection_epoch_digest:null},no_session:{session_snapshot_digest:null},no_owner:{recovered_admission_digest:null}}))
test('recovered-empty projection refuses resealed '+name,()=>assert.equal(validRecoveredEmptyReadiness(seal({...materializeRecoveredEmptyReadiness(fields),...patch}),'owned'),false));
test('foreign identity, unsealed mutation and accessors cannot qualify an empty proof',()=>{
  const v=materializeRecoveredEmptyReadiness(fields);assert.equal(validRecoveredEmptyReadiness(v,'other'),false);
  assert.equal(validRecoveredEmptyReadiness({...v,native_history_digest:digestValue('changed')},'owned'),false);
  let n=0;const b={...v};Object.defineProperty(b,'schema_version',{get(){n++;return v.schema_version;}});
  assert.equal(validRecoveredEmptyReadiness(b,'owned'),false);assert.equal(n,0);
});
