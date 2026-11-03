// Shared read-only process accounting. Never launches, stops, or configures ARE.
import {openSync, readSync, closeSync, readdirSync, readlinkSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {isAbsolute, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';

const fail = code => { throw Object.assign(new Error(code), {code}); };
const integer = value => Number.isSafeInteger(value) && value >= 0;
const key = row => `${row.pid}:${row.start_ticks}`;
const MAX_PROCESSES = 4096;
const COMPONENT_ROLES = ['orb', 'dashboard', 'gateway', 'backend', 'observer'];
const ROLES = [...COMPONENT_ROLES, 'supervisor'];
const identityReadFailures = new WeakMap();
const identityReadCodes = new Set(['ENOENT','ESRCH','EACCES','EPERM','EIO','ENOMEM','EMFILE','ENFILE','ELOOP','EINVAL','ESTALE']);
function identityReadFailure(error, stage, row) {
  const failure = Object.assign(new Error('resource.identity-unavailable'), {code:'resource.identity-unavailable'});
  identityReadFailures.set(failure, Object.freeze({schema_version:'are.resource-identity-read-failure/v1',
    stage,pid:row.pid,start_ticks:row.start_ticks,os_code:identityReadCodes.has(error?.code)?error.code:null,
    authority_effect:'none'}));
  return failure;
}
// Only errors created by this owner carry the projection. Never serialize raw
// filesystem exceptions,paths or caller-supplied diagnostic properties.
export function resourceIdentityReadDiagnostic(error) {return identityReadFailures.get(error) ?? null;}

export function parseProcessStat(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 8192) fail('resource.stat-invalid');
  const prefix = /^(\d+) \(/u.exec(text), end = text.lastIndexOf(') ');
  if (!prefix || end < prefix[0].length) fail('resource.stat-invalid');
  const fields = text.slice(end + 2).trim().split(/\s+/u);
  if (fields.length < 22 || !/^[A-Za-z]$/u.test(fields[0])) fail('resource.stat-invalid');
  for (const index of [1, 11, 12, 19, 21]) if (!/^\d+$/u.test(fields[index] ?? '')) fail('resource.stat-invalid');
  const row = {pid: Number(prefix[1]), ppid: Number(fields[1]),
    start_ticks: fields[19], cpu_ticks: Number(fields[11]) + Number(fields[12]), rss_pages: Number(fields[21])};
  if (!row.pid || !integer(row.pid) || !integer(row.ppid) || !integer(row.cpu_ticks) || !integer(row.rss_pages))
    fail('resource.stat-invalid');
  return row;
}

function readStat(pid) {
  const fd = openSync(`/proc/${pid}/stat`, 'r'), buffer = Buffer.alloc(8193);
  try {
    const size = readSync(fd, buffer, 0, buffer.length, null);
    return parseProcessStat(buffer.subarray(0, size).toString('utf8'));
  } finally { closeSync(fd); }
}

function validIdentity(identity) {
  return identity && typeof identity === 'object' && !Array.isArray(identity)
    && Object.keys(identity).length === 2 && integer(identity.pid) && identity.pid > 0
    && typeof identity.start_ticks === 'string' && /^\d{1,32}$/u.test(identity.start_ticks);
}

export function classifyObservedProcessExit(identity, reading) {
  if (!validIdentity(identity) || !reading || !['absent', 'present', 'unreadable'].includes(reading.kind))
    fail('resource.exit-identity-invalid');
  if (reading.kind === 'absent') return 'confirmed-absent';
  if (reading.kind === 'unreadable') return 'unverified';
  if (reading.row?.pid !== identity.pid || typeof reading.row.start_ticks !== 'string'
    || !/^\d{1,32}$/u.test(reading.row.start_ticks)) fail('resource.exit-identity-invalid');
  return reading.row.start_ticks === identity.start_ticks ? 'still-present' : 'confirmed-reused';
}

// Read only the retained observed identities. Never kills a survivor or adopts
// a new process just because Linux reused its PID after the observed one exited.
export function inspectLinuxObservedProcessExit(observation) {
  if (process.platform !== 'linux') fail('resource.linux-required');
  const identities = observation?.observed_process_identities;
  if (observation?.schema_version !== 'are.linux-resource-observation/v1' || observation.ok !== true
    || !Array.isArray(identities) || !identities.length || identities.length > MAX_PROCESSES
    || !identities.every(validIdentity) || new Set(identities.map(key)).size !== identities.length
    || !Array.isArray(observation.roots) || !observation.roots.length || observation.roots.length > ROLES.length
    || !observation.roots.every(root => root && integer(root.pid) && typeof root.start_ticks === 'string'
      && identities.some(identity => key(identity) === key(root))))
    fail('resource.exit-observation-invalid');
  const processes = identities.map(identity => {
    let reading;
    try { reading = {kind: 'present', row: readStat(identity.pid)}; }
    catch (error) { reading = {kind: error.code === 'ENOENT' || error.code === 'ESRCH' ? 'absent' : 'unreadable'}; }
    return {...identity, status: classifyObservedProcessExit(identity, reading)};
  });
  return {schema_version: 'are.linux-process-exit-observation/v1', ok: true,
    scope: 'prior-observed-identity-set-only', processes,
    cleanup_confirmed: processes.every(row => row.status === 'confirmed-absent' || row.status === 'confirmed-reused'),
    snapshot_semantics: 'sequential-proc-reads-not-an-atomic-machine-snapshot',
    unobserved_process_cleanup: 'unproved', whole_product_qualified: false, authority_effect: 'none'};
}

// The second stat read prevents attaching an exe read to a reused PID.
function bindExecutable(row) {
  let exe, after;
  try {exe = readlinkSync(`/proc/${row.pid}/exe`);} catch(error) {throw identityReadFailure(error,'executable-link',row);}
  try {after = readStat(row.pid);} catch(error) {throw identityReadFailure(error,'identity-after-executable',row);}
  if (key(after) !== key(row)) fail('resource.identity-race');
  return {...after, exe};
}

export function readLinuxCatalog() {
  if (process.platform !== 'linux') fail('resource.linux-required');
  const pids = readdirSync('/proc').filter(value => /^[1-9]\d*$/u.test(value));
  if (pids.length > 16384) fail('resource.catalog-limit');
  const rows = [], diagnostics = [];
  for (const pid of pids) {
    try { rows.push(readStat(pid)); }
    catch (error) { diagnostics.push({pid: Number(pid), code: error.code === 'ENOENT'
      || error.code === 'ESRCH' ? 'resource.scan-process-vanished' : 'resource.scan-unreadable'}); }
  }
  return {rows, diagnostics};
}

export class LinuxResourceTracker {
  constructor({roots, clock_ticks, page_size}) {
    if (!Array.isArray(roots) || !roots.length || roots.length > ROLES.length
      || !Number.isSafeInteger(clock_ticks) || clock_ticks < 1 || clock_ticks > 1_000_000
      || !Number.isSafeInteger(page_size) || page_size < 1 || page_size > 1_048_576)
      fail('resource.selection-invalid');
    const roles = new Set(), pids = new Set();
    for (const root of roots) {
      if (!root || Object.keys(root).some(name => !['role', 'pid', 'exe'].includes(name))
        || !ROLES.includes(root.role) || roles.has(root.role) || !integer(root.pid) || !root.pid
        || pids.has(root.pid) || typeof root.exe !== 'string' || !isAbsolute(root.exe)
        || root.exe.length > 4096 || /[\0\r\n]/u.test(root.exe)) fail('resource.selection-invalid');
      roles.add(root.role); pids.add(root.pid);
    }
    this.roots = roots.map(row => ({...row})); this.clock_ticks = clock_ticks; this.page_size = page_size;
    this.tracked = new Map(); this.rootKeys = new Map(); this.previous = null; this.samples = [];
  }

  observe({rows, diagnostics = [], at_ns}, bind = row => row) {
    if (!Array.isArray(rows) || rows.length > 16384 || !Array.isArray(diagnostics)
      || typeof at_ns !== 'bigint' || at_ns < 0n
      || (this.previous && at_ns <= this.previous.at_ns)) fail('resource.snapshot-invalid');
    const catalog = new Map();
    for (const row of rows) {
      if (!row || !integer(row.pid) || !row.pid || !integer(row.ppid)
        || !/^\d+$/u.test(row.start_ticks ?? '') || !integer(row.cpu_ticks) || !integer(row.rss_pages)
        || catalog.has(row.pid)) fail('resource.snapshot-invalid');
      catalog.set(row.pid, row);
    }
    const selected = new Map(), notes = diagnostics.map(row => ({...row}));
    const rootPids = new Set(this.roots.map(root => root.pid)), unavailable = new Set();
    const add = row => {
      if (unavailable.has(key(row))) return null;
      let bound;
      try { bound = bind(row); }
      catch (error) {
        const failure = typeof error?.code === 'string' && error.code.startsWith('resource.')
          ? error : identityReadFailure(error,'custom-bind',row);
        const diagnostic = resourceIdentityReadDiagnostic(failure);
        // A descendant can disappear between the catalog and exe/stat read.
        // Never retry,adopt unbound counters,or treat a missing root as zero.
        // All other identity/permission/read failures remain strict refusals.
        if (!rootPids.has(row.pid) && ['ENOENT','ESRCH'].includes(diagnostic?.os_code)) {
          unavailable.add(key(row));
          notes.push({pid:row.pid,start_ticks:row.start_ticks,code:'resource.descendant-identity-unavailable',
            identity_read_diagnostic:diagnostic});
          return null;
        }
        throw failure;
      }
      if (key(bound) !== key(row) || typeof bound.exe !== 'string' || !isAbsolute(bound.exe))
        fail('resource.identity-race');
      if (selected.size >= MAX_PROCESSES && !selected.has(row.pid)) fail('resource.tree-limit');
      selected.set(row.pid, bound); return bound;
    };
    for (const root of this.roots) {
      const row = catalog.get(root.pid);
      if (!row) fail('resource.root-missing');
      const bound = add(row), pinned = this.rootKeys.get(root.role);
      if (bound.exe !== root.exe || (pinned && pinned !== key(bound))) fail('resource.root-identity-changed');
      this.rootKeys.set(root.role, key(bound));
    }
    // Remember descendants across reparenting, but never adopt a recycled PID.
    for (const [identity, old] of this.tracked) {
      const row = catalog.get(old.pid);
      if (!row || key(row) !== identity) continue;
      const bound = add(row);
      if (bound && bound.exe !== old.exe) notes.push({pid: row.pid, code: 'resource.descendant-executable-changed'});
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (const row of rows) {
        const parent = selected.get(row.ppid);
        if (selected.has(row.pid) || !parent || BigInt(row.start_ticks) < BigInt(parent.start_ticks)) continue;
        if (add(row)) changed = true;
      }
    }
    const identities = new Map([...selected.values()].map(row => [key(row), row]));
    let cpuTicks = 0;
    if (this.previous) {
      for (const [identity, row] of identities) {
        const before = this.previous.identities.get(identity);
        if (!before) { notes.push({pid: row.pid, code: 'resource.new-process-partial-cpu'}); continue; }
        if (row.cpu_ticks < before.cpu_ticks) fail('resource.cpu-counter-regressed');
        cpuTicks += row.cpu_ticks - before.cpu_ticks;
      }
      for (const [identity, row] of this.previous.identities) if (!identities.has(identity))
        notes.push({pid: row.pid, code: unavailable.has(identity)
          ? 'resource.unmeasured-process-partial-cpu' : 'resource.exited-process-partial-cpu'});
    }
    for (const [identity, row] of identities) this.tracked.set(identity, row);
    if (this.tracked.size > MAX_PROCESSES) fail('resource.tracked-limit');
    const elapsed = this.previous ? Number(at_ns - this.previous.at_ns) / 1e9 : null;
    const rss = [...identities.values()].reduce((sum, row) => sum + row.rss_pages * this.page_size, 0);
    if (!Number.isSafeInteger(rss) || !Number.isSafeInteger(cpuTicks)) fail('resource.counter-overflow');
    const sample = {elapsed_seconds: elapsed, process_count: selected.size, summed_rss_bytes: rss,
      observed_cpu_seconds: elapsed === null ? null : cpuTicks / this.clock_ticks,
      observed_cpu_percent_one_core: elapsed === null ? null : 100 * cpuTicks / this.clock_ticks / elapsed,
      detached_process_count: [...selected.values()].filter(row => !rootPids.has(row.pid) && !selected.has(row.ppid)).length,
      accounting_complete: notes.length === 0, diagnostics: notes};
    this.previous = {at_ns, identities}; this.samples.push(sample); return sample;
  }

  report() {
    return {schema_version: 'are.linux-resource-observation/v1', ok: true,
      scope: 'explicit-live-roots-and-observed-descendants', roots: this.roots.map(root => ({...root,
        start_ticks: this.rootKeys.get(root.role)?.split(':')[1] ?? null})),
      declared_roles_missing: COMPONENT_ROLES.filter(role => !this.roots.some(root => root.role === role)),
      declared_roles_missing_semantics: 'explicit-root-labels-only-descendants-unclassified',
      observed_process_identities: [...this.tracked.values()].map(row => ({pid: row.pid, start_ticks: row.start_ticks})),
      samples: this.samples, accounting_complete: this.samples.length >= 2 && this.samples.every(row => row.accounting_complete),
      memory_semantics: 'summed-RSS-includes-shared-pages-not-unique-RAM',
      cpu_semantics: 'observed-interval-deltas-short-lived-unobserved-processes-excluded',
      snapshot_semantics: 'sequential-proc-reads-not-an-atomic-machine-snapshot',
      budget_verdict: 'not-evaluated', installed_qualification: false, whole_product_qualified: false, authority_effect: 'none'};
  }
}

function hostConstant(name) {
  const out = spawnSync('getconf', [name], {encoding: 'utf8', timeout: 2000, maxBuffer: 1024});
  if (out.error || out.signal || out.status !== 0 || !/^\d+\s*$/u.test(out.stdout)) fail('resource.host-constant-unavailable');
  return Number(out.stdout.trim());
}

export async function measureLinuxResources({roots, samples = 5, interval_ms = 1000} = {}) {
  if (process.platform !== 'linux') fail('resource.linux-required');
  if (!Number.isInteger(samples) || samples < 2 || samples > 120 || !Number.isInteger(interval_ms)
    || interval_ms < 100 || interval_ms > 10000 || (samples - 1) * interval_ms > 60000)
    fail('resource.duration-invalid');
  const tracker = new LinuxResourceTracker({roots, clock_ticks: hostConstant('CLK_TCK'), page_size: hostConstant('PAGESIZE')});
  for (let index = 0; index < samples; index++) {
    if (index) await delay(interval_ms);
    const catalog = readLinuxCatalog();
    tracker.observe({...catalog, at_ns: process.hrtime.bigint()}, bindExecutable);
  }
  return tracker.report();
}

export function parseResourceArguments(args) {
  const options = {}, seen = new Set();
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index], value = args[index + 1];
    if (!['--roots-json', '--samples', '--interval-ms'].includes(flag) || value === undefined || seen.has(flag))
      fail('resource.arguments-invalid');
    seen.add(flag);
    if (flag === '--roots-json') {
      if (Buffer.byteLength(value) > 65536) fail('resource.selection-invalid');
      try { options.roots = JSON.parse(value); } catch { fail('resource.selection-invalid'); }
    } else {
      if (!/^\d+$/u.test(value)) fail('resource.arguments-invalid');
      options[flag === '--samples' ? 'samples' : 'interval_ms'] = Number(value);
    }
  }
  if (!options.roots) fail('resource.selection-required');
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { console.log(JSON.stringify(await measureLinuxResources(parseResourceArguments(process.argv.slice(2))))); }
  catch (error) {
    console.log(JSON.stringify({schema_version: 'are.linux-resource-observation/v1', ok: false,
      reason_code: typeof error.code === 'string' && error.code.startsWith('resource.') ? error.code : 'resource.read-failed',
      ...(resourceIdentityReadDiagnostic(error)?{identity_read_diagnostic:resourceIdentityReadDiagnostic(error)}:{}),
      budget_verdict: 'not-evaluated', installed_qualification: false, whole_product_qualified: false, authority_effect: 'none'}));
    process.exitCode = 2;
  }
}
