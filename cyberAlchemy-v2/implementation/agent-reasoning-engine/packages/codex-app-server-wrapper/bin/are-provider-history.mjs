import {createHash} from 'node:crypto';
import {closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync} from 'node:fs';
import {dirname, isAbsolute, resolve} from 'node:path';
import {loadGatewayProviderSelection} from '../src/gateway-provider-endpoint.mjs';
import {readProviderHistoryObservation} from '../src/provider-history-observation.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const closed = (v, keys) => v && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const privateOwned = info => (info.mode & 0o077) === 0 && info.uid === process.getuid();
const fail = () => {throw new Error('history.read-failed');};

// Explicit private, bounded, data-only reads. Never imports selected user code,
// creates state, starts a provider, opens its socket or performs recovery.
function capture(path, maximum) {
  let fd;
  try {
    if (typeof path !== 'string' || !isAbsolute(path) || resolve(path) !== path || path.includes('\0')) fail();
    const parent = dirname(path), directory = lstatSync(parent), before = lstatSync(path);
    if (!directory.isDirectory() || !privateOwned(directory) || realpathSync(parent) !== parent
      || !before.isFile() || !privateOwned(before) || before.nlink !== 1 || realpathSync(path) !== path) fail();
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile() || !privateOwned(info) || info.nlink !== 1 || info.dev !== before.dev || info.ino !== before.ino
      || info.size < 1 || info.size > maximum) fail();
    const buffer = Buffer.alloc(info.size + 1); let count = 0;
    while (count < buffer.length) {const n = readSync(fd, buffer, count, buffer.length - count, null); if (!n) break; count += n;}
    if (count !== info.size) fail();
    const verify = () => {
      const after = fstatSync(fd), current = lstatSync(path), currentParent = lstatSync(parent);
      if (after.size !== info.size || after.mtimeMs !== info.mtimeMs || after.ctimeMs !== info.ctimeMs
        || !current.isFile() || !privateOwned(current) || current.nlink !== 1 || current.dev !== info.dev || current.ino !== info.ino
        || current.size !== info.size || current.mtimeMs !== info.mtimeMs || current.ctimeMs !== info.ctimeMs
        || !currentParent.isDirectory() || !privateOwned(currentParent) || currentParent.dev !== directory.dev
        || currentParent.ino !== directory.ino || realpathSync(parent) !== parent) fail();
    };
    verify(); return {bytes: buffer.subarray(0, count), verify, close: () => {if (fd !== undefined) {closeSync(fd); fd = undefined;}}};
  } catch {if (fd !== undefined) closeSync(fd); fail();}
}

let configuration, credential;
try {
  const args = process.argv.slice(2);
  if (args.length !== 4 || args[0] !== '--config' || args[2] !== '--config-sha256' || !hex(args[3])) fail();
  // Windows ACL and native retention qualification are separate unfinished work.
  if (process.platform !== 'linux') throw new Error('history.unsupported-platform');
  configuration = capture(args[1], 32768);
  if (hash(configuration.bytes) !== args[3]) fail();
  const config = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(configuration.bytes));
  if (!closed(config, ['schema_version', 'backend_agent', 'selection_path', 'selection_sha256', 'allowed_clients',
    'state_dir', 'binding_digest', 'token_file', 'token_sha256', 'qualification', 'authority_effect'])
    || config.schema_version !== 'are.provider-history-source/v1' || !['codex', 'dsh'].includes(config.backend_agent)
    || ![config.selection_sha256, config.binding_digest, config.token_sha256].every(hex)
    || config.qualification !== 'unqualified' || config.authority_effect !== 'none'
    || !Array.isArray(config.allowed_clients) || config.allowed_clients.length < 1 || config.allowed_clients.length > 128
    || config.allowed_clients.some(row => !closed(row, ['consumer_id', 'lane']) || typeof row.consumer_id !== 'string'
      || row.consumer_id.length < 1 || row.consumer_id.length > 256 || !['interaction-bound', 'plan-bound'].includes(row.lane))
    || new Set(config.allowed_clients.map(row => row.consumer_id)).size !== config.allowed_clients.length) fail();
  credential = capture(config.token_file, 64);
  if (hash(credential.bytes) !== config.token_sha256) fail();
  const token = new TextDecoder('utf-8', {fatal: true}).decode(credential.bytes); if (!hex(token)) fail();
  const selected = loadGatewayProviderSelection({selection_path: config.selection_path, selection_sha256: config.selection_sha256,
    backend_agent: config.backend_agent, loaded_profile: {gateway: {allowed_clients: config.allowed_clients}}});
  const observation = readProviderHistoryObservation({selected, token,
    durable_state: {state_dir: config.state_dir, binding_digest: config.binding_digest}});
  configuration.verify(); credential.verify();
  process.stdout.write(JSON.stringify({schema_version: 'are.provider-history-read/v1', configuration_digest: args[3], observation}) + '\n');
} catch (error) {
  // Never return arbitrary exception messages, private paths, input or contents.
  process.stderr.write(error?.message === 'history.unsupported-platform' ? 'history.unsupported-platform\n' : 'history.read-failed\n');
  process.exitCode = 2;
} finally {credential?.close(); configuration?.close();}

// Open Questions: config allowlists/pins are caller-owned integrity bindings, not
// authenticated host identity. Installed selection, Windows ACLs, resource cost
// and native transport acceptance belong to the full finishing roadmap.
