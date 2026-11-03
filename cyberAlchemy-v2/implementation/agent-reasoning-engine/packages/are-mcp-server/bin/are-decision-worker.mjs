#!/usr/bin/env node
// Internal MCP worker: a fresh module graph for each exact CLI decision.
// Repository selection belongs to the server launch, never the tool request.
import {decide, failure, MAX_INPUT_BYTES, operations} from '../../../src/decision-cli.mjs';
import {readBoundedStdin} from '../../../src/bounded-stdin.mjs';
import {createNativeSemanticModulePort} from '../../module-port/native-semantic-adapter.mjs';

let output;
try {
  const [operation, mode, root, ...extra] = process.argv.slice(2);
  if (!operations.includes(operation) || extra.length
    || mode !== 'compiled-bundle' && !(mode === 'development-live' && root)
    || mode === 'compiled-bundle' && root !== undefined) throw Error('mcp.decision-worker-arguments-invalid');
  const bytes = await readBoundedStdin(process.stdin, {maximum_bytes: MAX_INPUT_BYTES});
  const request = JSON.parse(bytes.toString('utf8'));
  output = decide(operation, request, {modulePort: createNativeSemanticModulePort(),
    ...(mode === 'development-live' ? {repositoryRoot: root} : {})});
} catch (error) {output = failure([error.message]);}
process.stdout.write(JSON.stringify(output) + '\n');
process.exitCode = !output.ok || output.kind === 'block' ? 2 : output.kind === 'gate' ? 3 : 0;

// Open Questions: operational server restart policy is owned by the finishing DAG.
