#!/usr/bin/env node
import {realpathSync} from "node:fs";
import {isAbsolute} from "node:path";

import {verifyHostMethodCatalog} from "../src/host-catalog-verification.mjs";

const binaryArg = process.argv[2];
const expectedVersion = process.argv.length === 5 && process.argv[3] === "--expected-version"
  ? process.argv[4] : null;
if (!binaryArg || !isAbsolute(binaryArg) || ![3,5].includes(process.argv.length)
  || (process.argv.length === 5 && (process.argv[3] !== "--expected-version" || !process.argv[4]))) {
  process.stderr.write("Usage: node scripts/verify-host-method-catalog.mjs /absolute/path/to/codex [--expected-version <exact-catalog-version>]\n");
  process.exitCode = 2;
} else {
  let binary;
  try { binary = realpathSync(binaryArg); }
  catch { binary = binaryArg; }
  const result = verifyHostMethodCatalog({command: binary,
    ...(expectedVersion === null ? {} : {expected_version: expectedVersion})});
  (result.ok ? process.stdout : process.stderr).write(`${JSON.stringify(result)}\n`);
  if (!result.ok) process.exitCode = 1;
}
