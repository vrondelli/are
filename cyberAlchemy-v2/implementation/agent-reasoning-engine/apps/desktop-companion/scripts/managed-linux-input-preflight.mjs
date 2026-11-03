#!/usr/bin/env node
// Snapshot211 CLI/import compatibility. Selection and checking have one owner.
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {runManagedInputPreflightCli} from "./managed-input-preflight.mjs";
export * from "./managed-input-preflight.mjs";

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  runManagedInputPreflightCli();
