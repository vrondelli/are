import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,rmSync,chmodSync,symlinkSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {managedCliDiagnosticArgs} from '../src/managed-cli-diagnostics.mjs';
test('managed shared CLI diagnostic selection is default off and forwards only fixed private CPU flags',t=>{
  const dir=mkdtempSync(join(tmpdir(),'are-managed-cli-profile-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  assert.deepEqual(managedCliDiagnosticArgs([],[]),[]);
  assert.deepEqual(managedCliDiagnosticArgs(['--state-dir',dir],['--inspect=0.0.0.0']),[]);
  const flags=['--cpu-prof','--cpu-prof-dir='+dir,'--inspect=0.0.0.0','--require=private-loader','--cpu-prof-name=foreign'];
  assert.deepEqual(managedCliDiagnosticArgs(['--state-dir',dir],flags),['--cpu-prof','--cpu-prof-dir='+dir]);
  for(const args of [[],['--state-dir','relative'],['--state-dir',dir,'--state-dir',dir]])
    assert.throws(()=>managedCliDiagnosticArgs(args,flags),/binding-invalid/);
  assert.throws(()=>managedCliDiagnosticArgs(['--state-dir',dir],['--cpu-prof','--cpu-prof-dir=/foreign']),/binding-invalid/);
  chmodSync(dir,0o755);assert.throws(()=>managedCliDiagnosticArgs(['--state-dir',dir],flags),/directory-unverified/);
  chmodSync(dir,0o700);const link=join(dir,'linked');symlinkSync(dir,link);
  assert.throws(()=>managedCliDiagnosticArgs(['--state-dir',link],['--cpu-prof','--cpu-prof-dir='+link]),/directory-unverified/);
});
// Open Questions: actual inherited manager/worker sampling and native tuple are
// qualified separately; formatted flags are not an owner or approval.
