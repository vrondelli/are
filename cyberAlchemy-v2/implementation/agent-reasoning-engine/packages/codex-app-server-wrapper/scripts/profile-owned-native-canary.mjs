#!/usr/bin/env node
// Disposable CPU-only observation of the owned third native-canary worker.
// Never reads heap/variables, runs debugger expressions or changes ARE settings.
import {spawn} from 'node:child_process';
import {readFileSync, readdirSync, mkdtempSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {backendProcessBirthRef} from '../src/backend-process-birth.mjs';

const binary = resolve(process.argv[2]);
const root = mkdtempSync(join(tmpdir(), 'are-owned-cpu-observation-'));
const child = spawn(process.execPath, [resolve(import.meta.dirname, 'hosted-hook-denial-canary.mjs'), binary,
  '--prepared-hooks-cli', '--origin-associations', '--history-recovery', '--restart-recovery', '--post-recovery-prompts'], {stdio: ['ignore', 'pipe', 'pipe']});
child.stdout.on('data', value => process.stdout.write(value));
child.stderr.on('data', value => process.stderr.write(value));
let finished = false, socket;
const completion = new Promise(done => child.once('exit', code => {finished = true; done(code);}));
const pause = milliseconds => new Promise(done => setTimeout(done, milliseconds));
const rows = () => readdirSync('/proc').filter(name => /^[0-9]+$/.test(name)).flatMap(name => {
  try {
    const raw = readFileSync(`/proc/${name}/stat`, 'utf8');
    return [{pid: Number(name), ppid: Number(raw.slice(raw.lastIndexOf(')') + 2).split(' ')[1]),
      args: readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0')}];
  } catch {return [];}
});
try {
  let target;
  const deadline = Date.now() + 300000;
  while (!finished && Date.now() < deadline) {
    const processes = rows(), owned = new Set([child.pid]);
    for (let i = 0; i < processes.length; i++) for (const row of processes) if (owned.has(row.ppid)) owned.add(row.pid);
    const worker = processes.find(row => owned.has(row.pid) && row.args[1]?.endsWith('/bin/are-codex-owned-worker.mjs'));
    const manager = worker && processes.find(row => row.pid === worker.ppid);
    const state = manager?.args[manager.args.indexOf('--state-dir') + 1];
    if (worker && state?.startsWith('/tmp/are-hosted-hook-denial-')) {
      try {
        const events = readFileSync(join(state, 'sessions.jsonl'), 'utf8');
        if (events.includes('"event_kind":"held-normal-admitted"') && events.includes('prepared-recovered-initial:')) {
          target = {pid: worker.pid, birth: backendProcessBirthRef(worker.pid)}; break;
        }
      } catch {/* Only the actual owned writer's admitted journal selects the sample. */}
    }
    await pause(250);
  }
  if (target && !finished) {
    // Refuse an occupied inspector port; never attach to another session.
    let occupied = false;
    try {await fetch('http://127.0.0.1:9229/json/list'); occupied = true;} catch {}
    if (occupied) throw Error('owned-profile.inspector-port-occupied');
    if (backendProcessBirthRef(target.pid) !== target.birth) throw Error('owned-profile.worker-stale');
    process.kill(target.pid, 'SIGUSR1');
    let targets;
    for (let attempt = 0; attempt < 40 && !finished; attempt++) {
      try {targets = await (await fetch('http://127.0.0.1:9229/json/list')).json(); break;} catch {await pause(100);}
    }
    if (!Array.isArray(targets) || targets.length !== 1 || !targets[0].title?.includes('are-codex-owned-worker.mjs')
      || backendProcessBirthRef(target.pid) !== target.birth) throw Error('owned-profile.inspector-target-unverified');
    socket = new WebSocket(targets[0].webSocketDebuggerUrl);
    await new Promise((done, fail) => {socket.addEventListener('open', done, {once: true}); socket.addEventListener('error', fail, {once: true});});
    let sequence = 0;
    const pending = new Map();
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data), slot = pending.get(message.id);
      if (!slot) return; pending.delete(message.id); clearTimeout(slot.timer);
      if (message.error) slot.reject(Error('owned-profile.inspector-refused')); else slot.resolve(message.result);
    });
    const request = method => new Promise((resolveResult, reject) => {
      const id = ++sequence, timer = setTimeout(() => {pending.delete(id); reject(Error('owned-profile.inspector-timeout'));}, 20000);
      pending.set(id, {resolve: resolveResult, reject, timer}); socket.send(JSON.stringify({id, method}));
    });
    await request('Profiler.enable'); await request('Profiler.start'); await pause(10000);
    const {profile} = await request('Profiler.stop'); socket.close(); socket = null;
    const path = join(root, 'owned-worker.cpuprofile'); writeFileSync(path, JSON.stringify(profile), {mode: 0o600});
    const hits = new Map(); for (const id of profile.samples ?? []) hits.set(id, (hits.get(id) ?? 0) + 1);
    const hottest = profile.nodes.map(node => ({function: node.callFrame.functionName, file: node.callFrame.url,
      line: node.callFrame.lineNumber + 1, samples: hits.get(node.id) ?? 0})).sort((a, b) => b.samples - a.samples).slice(0, 16);
    process.stdout.write(JSON.stringify({schema_version: 'are.owned-native-cpu-observation/v1', path, hottest,
      authority_effect: 'none', acceptance: false}) + '\n');
  }
} catch (error) {
  process.stderr.write(JSON.stringify({schema_version: 'are.owned-native-cpu-observation-failure/v1', reason: error.message,
    authority_effect: 'none'}) + '\n');
} finally {
  socket?.close();
  process.exitCode = await completion;
}

// Open Questions: latency/load acceptance and optimization stay in the finishing
// DAG; a sampled profile is diagnostic evidence, never native qualification.
