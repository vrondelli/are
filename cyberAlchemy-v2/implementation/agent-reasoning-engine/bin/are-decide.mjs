#!/usr/bin/env node
import {decide, failure, MAX_INPUT_BYTES, operations} from "../src/decision-cli.mjs";
import {createNativeSemanticModulePort} from "../packages/module-port/native-semantic-adapter.mjs";
import {readBoundedStdin} from '../src/bounded-stdin.mjs';

let output;
try {
  const [operation, ...extra] = process.argv.slice(2);
  if (!operations.includes(operation) || extra.length) throw new Error("cli.usage:are decide propose|route|context|effect|continue < request.json");
  let bytes;
  try {bytes = await readBoundedStdin(process.stdin, {maximum_bytes: MAX_INPUT_BYTES});}
  catch (error) {
    const codes = {'stdin.input-limit-exceeded': 'cli.input-too-large', 'stdin.input-timeout': 'cli.input-timeout',
      'stdin.input-interrupted': 'cli.input-interrupted'};
    throw Error(codes[error?.code] ?? 'cli.input-invalid-json');
  }
  let input;
  try { input = JSON.parse(bytes.toString("utf8")); }
  catch { throw new Error("cli.input-invalid-json"); }
  output = decide(operation, input, {modulePort: createNativeSemanticModulePort()});
} catch (error) { output = failure([error.message]); }
process.stdout.write(`${JSON.stringify(output)}\n`);
process.exitCode = !output.ok || output.kind === "block" ? 2 : output.kind === "gate" ? 3 : 0;
