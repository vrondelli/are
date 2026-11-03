#!/usr/bin/env node
import {inspectFinishingBaseline} from "../src/finishing-baseline.mjs";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== "--json")) {
  process.stderr.write("Usage: node bin/are-finish-inspect.mjs [--json]\n");
  process.exitCode = 2;
} else {
  const report = inspectFinishingBaseline();
  if (args[0] === "--json") process.stdout.write(`${JSON.stringify(report,null,2)}\n`);
  else {
    process.stdout.write(`ARE finishing baseline: ${report.status}; product qualified: false\n`);
    if (report.composition) {
      for (const row of report.composition) process.stdout.write(`${row.component_id}: ${row.source_status}; source version ${row.source_version ?? "unknown"}; installed artifact unqualified\n`);
      if (report.client_selection) process.stdout.write(`First Codex target: ${report.client_selection.selected_client}; construction profile ${report.client_selection.candidate_profile.profile_id}; installed qualification unproved; stock Desktop separate\n`);
      if (report.learning_selection) process.stdout.write(`First-release learning default: ${report.learning_selection.selected_default_mode}; feedback recording only, no lesson application; interpreter unselected; installed startup unqualified; no live activation authorized\n`);
      if (report.evolution_selection) process.stdout.write(`First-release Evolution: ${report.evolution_selection.selected_mode}; supplied inputs only, research/upgrades/application disabled; candidate profile currentness and installed qualification unproved; no live activation authorized\n`);
      process.stdout.write(`${report.obligations.length} obligations; ${report.decisions.length} retained decision records; ${report.milestones.length} open milestones\n`);
    }
    process.stdout.write(`${(report.gaps ?? report.reason_codes ?? []).join("\n")}\n`);
  }
  process.exitCode = report.status === "PASS" ? 0 : 1;
}
