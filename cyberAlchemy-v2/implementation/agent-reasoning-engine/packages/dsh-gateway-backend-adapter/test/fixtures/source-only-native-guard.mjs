import {registerHooks, syncBuiltinESMExports} from 'node:module';
import childProcess from 'node:child_process';
import net from 'node:net';

// Extra diagnostic guard for the native-only case-registration check, not a
// general sandbox or a substitute for native acceptance. Node test workers
// must only register skipped native cases under this check.
registerHooks({load(url, context, next) {
  if (url.endsWith('.node') || /\/node_modules\/(?:[^/]+\/)*@deepseek-ai\//u.test(url))
    throw new Error('test.source-only-native-import-denied');
  return next(url, context);
}});
if (process.env.NODE_TEST_CONTEXT) {
  const deny = () => { throw new Error('test.source-only-native-process-or-listener-denied'); };
  for (const name of ['spawn','spawnSync','fork','exec','execSync','execFile','execFileSync']) childProcess[name] = deny;
  net.Server.prototype.listen = deny;
  process.dlopen = deny;
  syncBuiltinESMExports();
}

// Open Questions: directly running a native fixture outside this diagnostic is
// separately scoped. No success here qualifies a Host, backend, model or GUI.
