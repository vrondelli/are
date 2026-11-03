import test from 'node:test';import assert from 'node:assert/strict';
import {resolve} from 'node:path';import {fileURLToPath} from 'node:url';
import {evaluateContinuation,loadVerifiedDecisionProfile} from '../index.mjs';
import {G02_R2_REPLICA_SCOPE,COLD_REPLICA_SCOPES,isG02R2ReplicaEffectScope} from '../src/g02-r2-replica-effect-scope.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const profile=loadVerifiedDecisionProfile(resolve(root,'profiles/cyberalchemy-v1.json'),resolve(root,'../../../../..')).value;
const p={...G02_R2_REPLICA_SCOPE,verification_receipt_sha256:'a'.repeat(64),native_verifier_sha256:'b'.repeat(64)},effects=['destructive','persistent-mutation'];
test('one verified replica is gated and general destructive capability stays absent',()=>{
 const d=evaluateContinuation({completion:{completion_id:'replica',status:'completed',continuation_required:true,evidence_refs:[]},options:[{option_id:'replica',route_id:'CA2-ROUTE-IMPLEMENT',effect_classes:effects,reversible:true,owner_gate_ref:'Owner-approved archive cleanup',proposal:p}]},profile);
 assert.equal(d.kind,'gate');assert.equal(d.options[0].posture,'admissible');assert.ok(!d.options[0].route_constraints.allowed_effect_classes.includes('destructive'));
});
test('replica scope rejects every changed/missing field and broader effects',()=>{
 for(const k of Object.keys(p)){const missing={...p};delete missing[k];assert.equal(isG02R2ReplicaEffectScope('CA2-ROUTE-IMPLEMENT',effects,missing),false);assert.equal(isG02R2ReplicaEffectScope('CA2-ROUTE-IMPLEMENT',effects,{...p,[k]:null}),false);}
 assert.equal(isG02R2ReplicaEffectScope('CA2-ROUTE-BENCHMARK-RUN',effects,p),false);assert.equal(isG02R2ReplicaEffectScope('CA2-ROUTE-IMPLEMENT',[...effects,'spend'],p),false);
});
test('only the three literal verified cold-replica tuples match; no cross-copy proof',()=>{
 assert.equal(COLD_REPLICA_SCOPES.length,3);
 for(const scope of COLD_REPLICA_SCOPES){assert.equal(isG02R2ReplicaEffectScope('CA2-ROUTE-IMPLEMENT',effects,{...p,...scope}),true);assert.equal(isG02R2ReplicaEffectScope('CA2-ROUTE-IMPLEMENT',effects,{...p,...scope,target:scope.target+'/other'}),false);}
 assert.equal(isG02R2ReplicaEffectScope('CA2-ROUTE-IMPLEMENT',effects,{...p,target:COLD_REPLICA_SCOPES[1].target}),false);
});
