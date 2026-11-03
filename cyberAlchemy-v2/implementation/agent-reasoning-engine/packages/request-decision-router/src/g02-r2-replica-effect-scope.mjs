// Exact recoverable archival operation only. Evidence here is caller-carried;
// native execution must verify both copies and current users/mounts itself.
// Open questions: no other replica or historical payload is covered.
export const G02_R2_REPLICA_SCOPE=Object.freeze({
 scope_id:'g02-r2-vps-cold-archive-replica-reclaim',
 operation:'remove-exact-verified-vps-archive-replica',
 host:'root@187.77.163.194',
 target:'/opt/are/evolution-runtime/archives/g02-product-replication-r2-f080561f09ffcff48ee1712ae20ad8aa3c254792fe7ff248b09cb48152d73a25.tar.zst',
 recovery_path:'/home/vlad_/are-benchmark-archive/g02-product-replication-r2-vps-cold-20261003/g02-product-replication-r2-f080561f09ffcff48ee1712ae20ad8aa3c254792fe7ff248b09cb48152d73a25.tar.zst',
 archive_sha256:'f080561f09ffcff48ee1712ae20ad8aa3c254792fe7ff248b09cb48152d73a25',
 archive_bytes:20454719665,
 full_decompression_verified:true,
 exact_copy_hashes_verified:true,
 mount_check_passed:true,
 active_user_check_passed:true,
 preserve_receipts:true,
 preserve_wsl_original:true,
});
export const COLD_REPLICA_SCOPES=Object.freeze([G02_R2_REPLICA_SCOPE,...[
 ['g02-product-replication-r3','305838d4a842d8590aecee7ec6fbb25a8f8adb0c4d6b915931a7d3bca81cd76b',10283234182,'g02-product-replication-r3-vps-cold-20261003'],
 ['g01-product-replication-r2','9c032894c54ca5ce3e1b399bb58cbe605a772d219c42e75be388074cf0f90862',6056098698,'g01-r2'],
].map(([label,hash,bytes,cold])=>Object.freeze({...G02_R2_REPLICA_SCOPE,scope_id:label+'-vps-cold-archive-replica-reclaim',target:'/opt/are/evolution-runtime/archives/'+label+'-'+hash+'.tar.zst',recovery_path:'/home/vlad_/are-benchmark-archive/'+cold+'/'+label+'-'+hash+'.tar.zst',archive_sha256:hash,archive_bytes:bytes}))]);
export function isG02R2ReplicaEffectScope(route,effects,proposal){
 if(route!=='CA2-ROUTE-IMPLEMENT'||!Array.isArray(effects)||effects.length!==2||!effects.includes('destructive')||!effects.includes('persistent-mutation'))return false;
 if(!proposal||typeof proposal!=='object'||Array.isArray(proposal))return false;
 const digests=['verification_receipt_sha256','native_verifier_sha256'];
 if(JSON.stringify(Object.keys(proposal).sort())!==JSON.stringify([...Object.keys(G02_R2_REPLICA_SCOPE),...digests].sort()))return false;
 return COLD_REPLICA_SCOPES.some(scope=>Object.entries(scope).every(([k,v])=>JSON.stringify(proposal[k])===JSON.stringify(v)))&&digests.every(k=>/^[0-9a-f]{64}$/.test(proposal[k]??''));
}
