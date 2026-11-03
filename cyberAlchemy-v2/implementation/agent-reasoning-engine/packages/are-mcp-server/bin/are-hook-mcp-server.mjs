#!/usr/bin/env node
import {runHookMcpStdio} from "../src/hook-server.mjs";

const args = process.argv.slice(2);
if (![2,3].includes(args.length) || args[0] !== "--connection-file"
  || args.length===3 && args[2]!=='--fail-closed-bound-prompts') {
  process.stderr.write("Usage: are-hook-mcp-server --connection-file <absolute-private-path> [--fail-closed-bound-prompts]\n");
  process.exit(2);
}
await runHookMcpStdio({connection_path: args[1],fail_closed_bound_prompts:args[2]==='--fail-closed-bound-prompts'});
