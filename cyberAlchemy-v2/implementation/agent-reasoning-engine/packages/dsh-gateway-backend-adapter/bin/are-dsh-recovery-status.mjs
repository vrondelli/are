#!/usr/bin/env node
import {inspectDshObjectiveRecovery} from '../src/web-recovery-inspection.mjs';

const args = process.argv.slice(2);
const report = inspectDshObjectiveRecovery(args.length === 2 && args[0] === '--home'
  && typeof args[1] === 'string' ? {home: args[1]} : null);
process.stdout.write(`${JSON.stringify(report)}\n`);
process.exitCode = ['empty', 'checkpoint-readable'].includes(report.status) ? 0 : 2;
