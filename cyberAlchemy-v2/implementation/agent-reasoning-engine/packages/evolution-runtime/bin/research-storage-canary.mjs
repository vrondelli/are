#!/usr/bin/env node
import {runResearchStorageCanary} from "../src/research-storage-canary-v1.mjs";
try {
  const args=process.argv.slice(2);
  if (args.length && !(args.length===2 && args[0]==="--runs" && /^[1-9][0-9]*$/.test(args[1]))) throw Error("Usage: research-storage-canary.mjs [--runs 100]");
  const result=runResearchStorageCanary({runs:args.length ? Number(args[1]) : 100});
  process.stdout.write(`${JSON.stringify(result,null,2)}\n`);
} catch(e) {process.stderr.write(`${e.message}\n`);process.exitCode=2;}
