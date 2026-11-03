#!/usr/bin/env node
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {promptHook} from "../src/prompt-hook.mjs";
import {loadPromptContinuationBinding} from "../src/prompt-continuation-binding.mjs";
import {compactContextHook, loadCompactContextBinding} from "../src/compact-context-hook.mjs";
import {MAX_INPUT_BYTES} from "../src/decision-cli.mjs";
import {readBoundedStdin} from '../src/bounded-stdin.mjs';
import {validateHostedHookConnectionPath} from '../src/hosted-hook-control.mjs';

const [command, ...args] = process.argv.slice(2);
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
function inspectHooksFeature(output) {
  const rows = new Map();
  for (const line of output.split("\n")) {
    const fields = line.trim().split(/\s+/);
    if (!["hooks", "codex_hooks"].includes(fields[0])) continue;
    if (fields.length < 3 || !["true", "false"].includes(fields.at(-1)) || rows.has(fields[0])) return {line: null, key: null, enabled: null};
    rows.set(fields[0], {line: line.trim(), key: fields[0], enabled: fields.at(-1) === "true"});
  }
  const canonical = rows.get("hooks"), legacy = rows.get("codex_hooks");
  if (canonical && legacy && canonical.enabled !== legacy.enabled) return {line: null, key: null, enabled: null};
  return canonical ?? legacy ?? {line: null, key: null, enabled: null};
}
try {
  if(command==='callback-config' && args.length===1){
    if(process.platform==='win32')throw Error('hook.callback-config-posix-required');
    const connection=validateHostedHookConnectionPath(args[0]);
    const runner=fileURLToPath(new URL('./are-hook-callback.mjs',import.meta.url));
    const candidate={type:'command',command:`${quote(process.execPath)} ${quote(runner)} ${quote(connection)} --fail-closed-tools --fail-closed-bound-prompts`,timeout:15};
    process.stdout.write(JSON.stringify({description:'ARE strict owned POSIX callback candidate; renders only, never installs/trusts; native coverage unqualified',
      hooks:Object.fromEntries(['UserPromptSubmit','PreToolUse','Stop'].map(name=>[name,[{hooks:[candidate]}]]))},null,2)+'\n');
  }else if (command === "config" && args.length <= 1) {
    if (args.length) loadPromptContinuationBinding(args[0]);
    const script = fileURLToPath(import.meta.url);
    process.stdout.write(JSON.stringify({description: args.length ? "ARE exact-turn continuation candidate; offline tested only; not activated" : "ARE advisory prompt routing candidate; pinned native fixture tested; not activated",
      hooks: {UserPromptSubmit: [{hooks: [{type: "command", command: `${quote(process.execPath)} ${quote(script)} prompt${args.length ? ` ${quote(args[0])}` : ""}`, timeout: 15}]}]}}, null, 2) + "\n");
  } else if (command === "compact-config" && args.length === 1) {
    loadCompactContextBinding(args[0]);
    const script = fileURLToPath(import.meta.url);
    process.stdout.write(JSON.stringify({description: "ARE exact-session C1 compaction recovery candidate; not installed or activated",
      hooks: {SessionStart: [{matcher: "^compact$", hooks: [{type: "command", command: `${quote(process.execPath)} ${quote(script)} compact ${quote(args[0])}`, timeout: 15, additionalContextLimit: 6000}]}]}}, null, 2) + "\n");
  } else if (command === "inspect-host" && args.length <= 1) {
    const executable = args[0] ?? "codex";
    const version = spawnSync(executable, ["--version"], {encoding: "utf8", timeout: 5000, maxBuffer: 65536});
    const features = spawnSync(executable, ["features", "list"], {encoding: "utf8", timeout: 5000, maxBuffer: 65536});
    const feature = inspectHooksFeature(features.stdout ?? "");
    const ok = version.status === 0 && features.status === 0;
    process.stdout.write(JSON.stringify({schema_version: "are.hook-host-observation/v2", command: executable,
      version: version.status === 0 ? version.stdout.trim() : null, hooks_feature: feature.line,
      hooks_feature_key: feature.key,
      readiness: !ok ? "host-unavailable" : feature.enabled === null ? "feature-unknown" : feature.enabled === false ? "feature-disabled" : "native-canary-required",
      native_delivery_verified: false, installed: null, installation_inspected: false, authority_effect: "none"}, null, 2) + "\n");
    process.exitCode = ok ? 0 : 1;
  } else if ((command === "prompt" && args.length <= 1) || (command === "compact" && args.length === 1)) {
    let bytes;
    try {bytes = await readBoundedStdin(process.stdin, {maximum_bytes: MAX_INPUT_BYTES, timeout_ms: 10_000});}
    catch (error) {
      const codes = {'stdin.input-limit-exceeded': 'hook.input-too-large', 'stdin.input-timeout': 'hook.input-timeout',
        'stdin.input-interrupted': 'hook.input-interrupted'};
      throw Error(codes[error?.code] ?? 'hook.input-invalid-json');
    }
    let event;
    try { event = JSON.parse(bytes.toString("utf8")); } catch { throw new Error("hook.input-invalid-json"); }
    const result = command === "prompt" ? promptHook(event, args.length ? {prompt_context: loadPromptContinuationBinding(args[0])} : {})
      : compactContextHook(event, loadCompactContextBinding(args[0]));
    process.stdout.write(JSON.stringify(result.stdout) + "\n");
    process.stderr.write(result.stderr);
    process.exitCode = result.exit_code;
  } else throw new Error("hook.usage:are hook prompt|config [continuation-binding.json]|callback-config <absolute-private-connection-path>|compact <binding.json>|compact-config <binding.json>|inspect-host [codex-command]");
} catch (error) {
  const boundPrompt = command === "prompt" && args.length === 1;
  process.stdout.write(JSON.stringify(boundPrompt ? {decision: "block", reason: "ARE host continuation binding is unavailable."} : {}) + "\n");
  process.stderr.write((error.message?.startsWith("hook.") ? error.message : "hook.runtime-unavailable") + "\n");
  process.exitCode = boundPrompt ? 2 : 1;
}
