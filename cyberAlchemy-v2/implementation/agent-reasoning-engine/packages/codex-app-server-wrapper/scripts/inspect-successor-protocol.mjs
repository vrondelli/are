// Development evidence only: this never selects a runtime policy or invokes Codex.
import {createHash} from 'node:crypto';
import {closeSync, constants, fstatSync, lstatSync, openSync, readSync, readdirSync} from 'node:fs';
import {isAbsolute, join, relative} from 'node:path';

const fail = code => {throw new Error(`successor-protocol.${code}`);};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const SOURCES = {client_requests: 'ClientRequest.json', client_notifications: 'ClientNotification.json',
  server_requests: 'ServerRequest.json', server_notifications: 'ServerNotification.json'};

function resolve(schema, value, seen = new Set()) {
  if (!record(value)) fail('shape-invalid');
  if (!value.$ref) return value;
  if (typeof value.$ref !== 'string' || !/^#\/definitions\/[^/]+$/u.test(value.$ref)
    || seen.has(value.$ref)) fail('reference-invalid');
  const key = value.$ref.slice('#/definitions/'.length).replaceAll('~1', '/').replaceAll('~0', '~');
  if (!record(schema.definitions) || !Object.hasOwn(schema.definitions, key)) fail('reference-missing');
  return resolve(schema, schema.definitions[key], new Set([...seen, value.$ref]));
}

function methods(schema) {
  if (!record(schema) || !Array.isArray(schema.oneOf) || schema.oneOf.length < 1
    || schema.oneOf.length > 1024) fail('method-union-invalid');
  const result = new Map();
  for (const member of schema.oneOf) {
    const branch = resolve(schema, member), method = branch.properties?.method;
    if (!record(branch.properties) || !Array.isArray(branch.required)
      || branch.required.some(key => typeof key !== 'string' || !Object.hasOwn(branch.properties, key))
      || ['oneOf', 'anyOf', 'allOf'].some(key => Object.hasOwn(branch, key))) fail('branch-invalid');
    if (!Array.isArray(method?.enum) || method.enum.length !== 1
      || typeof method.enum[0] !== 'string' || !method.enum[0] || method.enum[0].length > 160
      || method.enum[0].trim() !== method.enum[0] || !branch.required?.includes('method')) fail('method-invalid');
    const name = method.enum[0];
    if (result.has(name)) fail('method-duplicate');
    const params = branch.properties?.params ? resolve(schema, branch.properties.params) : {};
    const compositions = ['oneOf', 'anyOf', 'allOf'].filter(key => Object.hasOwn(params, key));
    if (compositions.some(key => !Array.isArray(params[key]) || params[key].length < 1
      || params[key].length > 1024)) fail('parameters-composition-invalid');
    if (params.properties !== undefined && !record(params.properties)
      || params.required !== undefined && (!Array.isArray(params.required)
        || params.required.some(key => typeof key !== 'string' || !Object.hasOwn(params.properties ?? {}, key))))
      fail('parameters-invalid');
    const properties = Object.keys(params.properties ?? {}).sort(compare);
    const required = [...(params.required ?? [])].sort(compare);
    const scope = key => required.includes(key) ? 'required' : properties.includes(key) ? 'optional'
      : compositions.length ? 'unknown' : 'absent';
    result.set(name, {properties, required, thread_id: scope('threadId'), turn_id: scope('turnId'),
      parameter_composition: compositions, parameter_inspection: compositions.length ? 'top-level-only-unanalysed-composition' : 'top-level-properties-only',
      parameters_required: branch.required.includes('params')});
  }
  return result;
}

export function inspectProtocolSchemas({schemas, predecessor, selectors} = {}) {
  if (!record(schemas) || predecessor?.schema_version !== 'are.codex-host-client-method-catalog/v1'
    || !record(selectors)) fail('input-invalid');
  const delta = {}, selected = {}, shapes = {};
  for (const [kind, file] of Object.entries(SOURCES)) {
    const observed = methods(schemas[file]), old = predecessor[kind.replace(/s$/u, '') + '_methods'];
    if (!Array.isArray(old) || old.some(value => typeof value !== 'string') || new Set(old).size !== old.length)
      fail('predecessor-methods-invalid');
    delta[kind] = {count: observed.size, added: [...observed.keys()].filter(name => !old.includes(name)).sort(compare),
      removed: old.filter(name => !observed.has(name)).sort(compare), scope_changes: []};
    delta[kind].unanalysed_parameter_compositions = [...observed.entries()]
      .filter(([, shape]) => shape.parameter_composition.length).map(([method, shape]) =>
        ({method, keywords: shape.parameter_composition}));
    if (kind.startsWith('server_')) {
      const prefix = kind.replace(/s$/u, '');
      for (const [name, shape] of observed) for (const [field, suffix] of [['thread_id', 'thread_id'], ['turn_id', 'turn_id']]) {
        if (!old.includes(name)) continue;
        const required = predecessor[`${prefix}_required_${suffix}_methods`];
        const optional = predecessor[`${prefix}_optional_${suffix}_methods`];
        if (!Array.isArray(required) || !Array.isArray(optional)) fail('predecessor-scope-invalid');
        const previous = required.includes(name) ? 'required' : optional.includes(name) ? 'optional' : 'absent';
        if (previous !== shape[field]) delta[kind].scope_changes.push({method: name, field, previous, observed: shape[field]});
      }
    }
    const requiredMethods = selectors[kind] ?? [];
    if (!Array.isArray(requiredMethods) || requiredMethods.some(name => typeof name !== 'string')) fail('selectors-invalid');
    selected[kind] = {present: requiredMethods.filter(name => observed.has(name)), missing: requiredMethods.filter(name => !observed.has(name))};
    shapes[kind] = Object.fromEntries(requiredMethods.filter(name => observed.has(name)).map(name => [name, observed.get(name)]));
    const admitted = kind === 'client_requests' ? predecessor.admitted_gateway_requests
      : kind === 'client_notifications' ? predecessor.admitted_gateway_notifications : [];
    if (!Array.isArray(admitted)) fail('admitted-set-invalid');
    delta[kind].missing_previously_admitted = admitted.filter(name => !observed.has(name));
  }
  const selectorsPresent = Object.values(selected).every(row => row.missing.length === 0);
  const policyChanged = Object.values(delta).some(row => row.removed.length || row.scope_changes.length
    || row.missing_previously_admitted.length);
  return {schema_version: 'are.codex-successor-protocol-inspection/v1', status: 'OBSERVED',
    selected_surfaces_present: selectorsPresent, previously_admitted_surfaces_present:
      Object.values(delta).every(row => row.missing_previously_admitted.length === 0),
    method_catalog_review_required: policyChanged || Object.values(delta).some(row => row.added.length),
    policy_review_required: true,
    parameter_compatibility: 'not-compared-with-predecessor-leaf-schemas',
    method_delta: delta, selected_surfaces: selected, selected_parameter_shapes: shapes,
    structural_compatibility: 'not-qualified-by-schema-presence', native_behavior_qualified: false,
    runtime_policy_selected: false, stock_desktop_qualified: false, authority_effect: 'none'};
}

function boundedRead(path, observed) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = fstatSync(fd);
    if (!before.isFile() || before.dev !== observed.dev || before.ino !== observed.ino
      || before.size !== observed.size) fail('file-changed');
    const buffer = Buffer.alloc(before.size + 1);
    let length = 0, count;
    while (length < buffer.length && (count = readSync(fd, buffer, length, buffer.length - length, length)) > 0)
      length += count;
    const after = fstatSync(fd);
    if (length !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs
      || after.ctimeMs !== before.ctimeMs) fail('file-changed');
    return buffer.subarray(0, length);
  } finally {closeSync(fd);}
}

export function inspectSuccessorDirectory({directory, predecessor, selectors} = {}) {
  if (typeof directory !== 'string' || !isAbsolute(directory) || !lstatSync(directory).isDirectory()) fail('directory-invalid');
  const manifest = [], schemas = {};
  let bytes = 0, entries = 0;
  function visit(path, depth = 0) {
    if (depth > 4) fail('directory-depth-exceeded');
    for (const name of readdirSync(path).sort(compare)) {
      if (++entries > 2048) fail('directory-entry-bound-exceeded');
      const absolute = join(path, name), stat = lstatSync(absolute);
      if (stat.isDirectory()) {visit(absolute, depth + 1); continue;}
      if (!stat.isFile() || !name.endsWith('.json') || stat.size > 16 * 1024 * 1024) fail('file-invalid');
      if (manifest.length >= 1024 || (bytes += stat.size) > 64 * 1024 * 1024) fail('bundle-bound-exceeded');
      const content = boundedRead(absolute, stat), local = relative(directory, absolute).split('\\').join('/');
      manifest.push({path: local, sha256: hash(content)});
      if (Object.values(SOURCES).includes(local)) schemas[local] = JSON.parse(content);
    }
  }
  visit(directory); manifest.sort((a, b) => compare(a.path, b.path));
  const aggregate = manifest.find(row => row.path === 'codex_app_server_protocol.v2.schemas.json');
  if (!aggregate) fail('aggregate-missing');
  const sourceComparison = Object.entries(SOURCES).map(([kind, path]) => {
    const previous = predecessor?.[kind.replace(/s$/u, '') + '_schema_sha256'];
    const observed = manifest.find(row => row.path === path)?.sha256;
    if (!observed) fail('source-missing');
    return {path, predecessor_sha256: previous ?? null, observed_sha256: observed,
      content_comparison: typeof previous !== 'string' ? 'unavailable' : previous === observed ? 'identical' : 'changed'};
  });
  return {generated_file_count: manifest.length, generated_bytes: bytes,
    generated_bundle_sha256: hash(JSON.stringify(manifest)),
    generated_bundle_digest_method: 'SHA-256 of compact JSON array of {path,sha256}, sorted by code-point path order',
    selected_source_identities: manifest.filter(row => Object.values(SOURCES).includes(row.path)),
    predecessor_source_comparison: sourceComparison,
    aggregate_schema_sha256: aggregate.sha256,
    inspection: inspectProtocolSchemas({schemas, predecessor, selectors})};
}
