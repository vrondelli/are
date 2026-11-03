import {constants, closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync} from "node:fs";
import {dirname, isAbsolute, relative, sep} from "node:path";
import {createHash} from "node:crypto";
import {MAX_INPUT_BYTES} from "./decision-cli.mjs";
import {digestValue, freezeResult} from "../packages/codex-app-server-wrapper/src/canonical.mjs";

const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const identifier = value => typeof value === "string" && value.trim() === value && value.length > 0 && Buffer.byteLength(value) <= 256;
const digest = value => /^[a-f0-9]{64}$/.test(value ?? "");
const reject = () => { throw new Error("hook.prompt-continuation-binding-invalid"); };

// This transport record is supplied by the existing conversation owner. Its
// checksum is correlation, not authentication or a replacement session store.
export function validatePromptContinuationBinding(binding) {
  if (!record(binding) || Object.keys(binding).sort().join(",") !== "authority_effect,binding_digest,cli_session_id,continuation_context,cwd,reply_request_id,reply_sha256,schema_version,session_id,turn_id"
    || binding.schema_version !== "are.prompt-continuation-binding/v1" || binding.authority_effect !== "none"
    || !identifier(binding.session_id) || !identifier(binding.turn_id)
    || !identifier(binding.cli_session_id) || !identifier(binding.reply_request_id)
    || typeof binding.cwd !== "string" || !isAbsolute(binding.cwd)
    || !digest(binding.reply_sha256) || !digest(binding.binding_digest)
    || !record(binding.continuation_context) || Buffer.byteLength(JSON.stringify(binding)) > MAX_INPUT_BYTES) reject();
  const {binding_digest, ...material} = binding;
  if (digestValue(material) !== binding_digest) reject();
  return binding;
}

export function bindPromptContinuation(event, input, binding) {
  validatePromptContinuationBinding(binding);
  if (event.session_id !== binding.session_id || event.turn_id !== binding.turn_id
    || realpathSync(event.cwd) !== realpathSync(binding.cwd)
    || createHash("sha256").update(event.prompt).digest("hex") !== binding.reply_sha256) {
    throw new Error("hook.prompt-continuation-event-mismatch");
  }
  // Do not copy objective/effect fields or rename caller inference as explicit.
  // The existing CLI owner verifies source receipt, profile, host state and
  // semantic assessment against the explicit host-owned identity mapping. The
  // handoff/assessment themselves are never rewritten or resealed here.
  return {...input, session_id: binding.cli_session_id, request_id: binding.reply_request_id,
    request: {...input.request,
    continuation_context: structuredClone(binding.continuation_context)}};
}

export function loadPromptContinuationBinding(path) {
  if (typeof path !== "string" || !isAbsolute(path)) throw new Error("hook.prompt-continuation-path-absolute-required");
  let fd;
  try {
    const parent = dirname(path), parentStat = lstatSync(parent), file = lstatSync(path);
    if (!parentStat.isDirectory() || parentStat.isSymbolicLink() || !file.isFile() || file.isSymbolicLink()
      || file.size > MAX_INPUT_BYTES) reject();
    if (process.platform === "win32") {
      if (!process.env.LOCALAPPDATA) reject();
      const rel = relative(realpathSync(process.env.LOCALAPPDATA).toLowerCase(), realpathSync(parent).toLowerCase());
      if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) reject();
    } else if (parentStat.uid !== process.getuid() || (parentStat.mode & 0o077) !== 0
      || file.uid !== process.getuid() || (file.mode & 0o077) !== 0) reject();
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const opened = fstatSync(fd);
    if (opened.dev !== file.dev || opened.ino !== file.ino || !opened.isFile()) reject();
    const bytes = Buffer.alloc(Math.min(opened.size + 1, MAX_INPUT_BYTES + 1));
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length, null);
      if (count === 0) break;
      length += count;
    }
    const after = fstatSync(fd), current = lstatSync(path);
    if (length !== opened.size || after.size !== opened.size || after.mtimeMs !== opened.mtimeMs
      || after.ctimeMs !== opened.ctimeMs || current.dev !== opened.dev || current.ino !== opened.ino
      || current.isSymbolicLink() || length > MAX_INPUT_BYTES) reject();
    return freezeResult(validatePromptContinuationBinding(JSON.parse(bytes.subarray(0, length).toString("utf8"))));
  } catch (error) {
    if (error.message?.startsWith("hook.")) throw error;
    throw new Error("hook.prompt-continuation-file-unavailable");
  } finally { if (fd !== undefined) closeSync(fd); }
}
