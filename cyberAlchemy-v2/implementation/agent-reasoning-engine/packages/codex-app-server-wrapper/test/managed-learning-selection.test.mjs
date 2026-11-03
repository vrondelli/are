import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {createManagedLearningSelection, managedLearningReadiness} from '../src/managed-learning-selection.mjs';
import {parseManagedSessionArgs, preflightManagedSession} from '../bin/are-managed-session.mjs';
import {createCodexAppServerWrapper, loadRepositoryProfile} from '../index.mjs';
import {createInteractionLearningLifecycle} from '../src/interaction-learning-lifecycle.mjs';
import {recoverReasoningStateLedger} from '../../reasoning-state-runtime/index.mjs';

const root = resolve(import.meta.dirname, '..');
const repositoryRoot = resolve(root, '../../../../..');
const profilePath = join(root, 'profiles/repository-codex-0162.candidate.json');
const loaded = loadRepositoryProfile(profilePath, repositoryRoot);
assert.equal(loaded.ok, true);
const args = ['--repository-root', repositoryRoot, '--codex-command', process.execPath,
  '--state-dir', '/private', '--config', profilePath];

function fixture(context) {
  const temporary = mkdtempSync(join(tmpdir(), 'are-managed-observe-'));
  context.after(() => rmSync(temporary, {recursive: true, force: true}));
  const state = join(temporary, 'state'); mkdirSync(state, {mode: 0o700});
  return {temporary, state, select: mode => createManagedLearningSelection({mode,
    repository_root: repositoryRoot, owner_state_dir: state})};
}

test('managed learning selection is explicit, closed and absent by default', context => {
  const f = fixture(context);
  assert.equal(Object.hasOwn(parseManagedSessionArgs(args), 'learning_mode'), false);
  for (const mode of ['off', 'observe']) {
    const input = parseManagedSessionArgs(args.map((arg, index) => index === 5 ? f.state : arg));
    assert.equal(preflightManagedSession({...input, learning_mode: mode}).learningSelection.mode, mode);
    assert.equal(parseManagedSessionArgs([...args, '--learning-mode', mode]).learning_mode, mode);
  }
  for (const mode of ['apply-scoped', 'Observe', '', null, true, {}, 'off ']) {
    assert.throws(() => f.select(mode), /managed-learning.mode-invalid/);
    assert.throws(() => preflightManagedSession({...parseManagedSessionArgs(
      args.map((arg, index) => index === 5 ? f.state : arg)), learning_mode: mode}), /managed-learning.mode-invalid/);
  }
  assert.throws(() => parseManagedSessionArgs([...args, '--learning-mode']), /argument-value-required/);
  assert.throws(() => parseManagedSessionArgs([...args, '--learning-mode', 'observe', '--learning-mode', 'off']), /argument-invalid/);
});

test('Observe binds canonical local Host ownership, not a browser or account', context => {
  const f = fixture(context), selection = f.select('observe');
  assert.deepEqual(selection.configuration, {enabled: true,
    participant_ref: selection.participant_ref, product_ref: 'ARE', policy: {mode: 'observe'}});
  assert.match(selection.participant_ref, /^codex-owned-host:[a-f0-9]{64}$/);
  assert.equal(selection.consumer_id, 'codex:human-chat');
  assert.equal(selection.lesson_application_enabled, false);
  assert.deepEqual(f.select('observe'), selection);
  assert.equal(JSON.stringify(selection).includes(f.state), false);
  const alias = join(f.temporary, 'alias'); symlinkSync(f.state, alias, 'dir');
  assert.deepEqual(createManagedLearningSelection({mode: 'observe',
    repository_root: repositoryRoot, owner_state_dir: alias}), selection);
  const other = join(f.temporary, 'other'); mkdirSync(other, {mode: 0o700});
  assert.notEqual(createManagedLearningSelection({mode: 'observe', repository_root: repositoryRoot,
    owner_state_dir: other}).participant_ref, selection.participant_ref);
  assert.deepEqual(f.select('off').configuration, {enabled: false});
  for (const input of [{}, {mode: 'observe'}, {mode: 'observe', repository_root: repositoryRoot,
    owner_state_dir: 'relative'}, {mode: 'observe', repository_root: repositoryRoot,
    owner_state_dir: f.state, unexpected: true}]) assert.throws(() => createManagedLearningSelection(input));
});

test('owned Observe rejects a retained applying policy without writes and releases its writer', context => {
  const f = fixture(context), selection = f.select('observe');
  const path = join(f.state, 'reasoning.jsonl');
  const ledger = recoverReasoningStateLedger({path, ledger_id: 'managed-observe-test'});
  assert.equal(ledger.ok, true);
  const life = createInteractionLearningLifecycle({ledger: ledger.ledger,
    configuration: {...selection.configuration, policy: {mode: 'apply-scoped'}}});
  assert.equal(life.prepare({jsonrpc: '2.0', id: 'seed', method: 'turn/start',
    params: {threadId: 'private-test-thread', input: [{type: 'text', text: 'Seed private saved policy'}]}}).ok, true);
  ledger.ledger.close();
  const bytes = readFileSync(path);
  const options = {loaded_profile: {...loaded.value, interaction_learning: selection.configuration,
    reasoning_state: {ledger_id: 'managed-observe-test', storage_mode: 'append-only-file-fsync',
      log_path: path, single_writer: true}}, decision_profile: loaded.decision_profile,
    definition_catalog: loaded.definition_catalog, ontology_snapshot: loaded.ontology_snapshot,
    source_snapshot: loaded.source_snapshot, expected_interaction_learning_mode: 'observe'};
  assert.throws(() => createCodexAppServerWrapper(options), /learning.owner-mode-conflict/);
  assert.deepEqual(readFileSync(path), bytes);
  const matching = createCodexAppServerWrapper({...options, expected_interaction_learning_mode: undefined,
    loaded_profile: {...options.loaded_profile,
      interaction_learning: {...selection.configuration, policy: {mode: 'apply-scoped'}}}});
  assert.equal(matching.inspectLearningState().mode, 'apply-scoped');
  matching.close();
  assert.deepEqual(readFileSync(path), bytes);
});

test('owned Observe reports restored mode without granting lesson application', async context => {
  const f = fixture(context), selection = f.select('observe');
  const wrapper = createCodexAppServerWrapper({loaded_profile: {...loaded.value,
    interaction_learning: selection.configuration}, decision_profile: loaded.decision_profile,
    definition_catalog: loaded.definition_catalog, ontology_snapshot: loaded.ontology_snapshot,
    source_snapshot: loaded.source_snapshot, expected_interaction_learning_mode: 'observe',
    interaction_input_provider: () => ({})});
  context.after(() => wrapper.close());
  assert.equal(wrapper.inspectLearningState().mode, 'observe');
  const result = await wrapper.processClientMessage({jsonrpc: '2.0', id: 1,
    method: 'cyberalchemy/learning/status', params: {}});
  assert.deepEqual(result.to_client[0].result, {available: true, mode: 'observe',
    lesson_application_enabled: false, authority_effect: 'none'});
});

test('managed gateway learning flags cannot be selected by an unmanaged process', async () => {
  for (const flags of [['--managed-learning-mode', 'observe'],
    ['--managed-learning-mode', 'off', '--managed-learning-owner-dir', '/private'],
    ['--managed-learning-mode', 'observe', '--managed-learning-owner-dir', '/private',
      '--managed-learning-mode', 'off']]) {
    const child = spawn(process.execPath, [join(root, 'bin/are-codex-gateway.mjs'),
      '--development-live', '--config', profilePath, '--repository-root', repositoryRoot,
      '--listen', '/unused-test-gateway.sock', ...flags],
    {env: {...process.env, ARE_MANAGED_IPC_REQUIRED: 'bound-by-managed-launcher/v1'},
      stdio: ['ignore', 'ignore', 'pipe']});
    let diagnostic = ''; child.stderr.on('data', bytes => {diagnostic += bytes;});
    const [code] = await once(child, 'close');
    assert.equal(code, 2, diagnostic);
    assert.equal(existsSync('/unused-test-gateway.sock'), false);
  }
});

const nativeBinary = process.env.ARE_TEST_OWNED_CODEX_BINARY
  ?? '/mnt/c/Users/vlad_/.codex/bin/wsl/a9192f889b509711/codex';

test('actual owned Codex startup restores an explicit Observe selection across restart with no model requests',
  {timeout: 180_000}, async context => {
    if (!existsSync(nativeBinary)) {context.skip('exact selected Codex binary unavailable'); return;}
    const version = spawnSync(nativeBinary, ['--version'], {encoding: 'utf8'});
    assert.equal(version.status, 0); assert.equal(version.stdout.trim(), 'codex-cli 0.162.0-alpha.2');
    const f = fixture(context), home = join(f.temporary, 'codex-home'); mkdirSync(home, {mode: 0o700});
    let modelRequests = 0;
    const provider = createServer((_, response) => {modelRequests++; response.writeHead(500); response.end();});
    await new Promise(done => provider.listen(0, '127.0.0.1', done));
    context.after(() => new Promise(done => provider.close(done)));
    writeFileSync(join(home, 'config.toml'),
      `model = "no-model-request-test"\nmodel_provider = "local-no-requests"\n` +
      `[model_providers.local-no-requests]\nname = "Disposable local provider"\n` +
      `base_url = "http://127.0.0.1:${provider.address().port}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n`,
    {mode: 0o600});
    const before = readFileSync(profilePath);
    let lastSelection;
    for (const mode of ['observe', 'observe', 'off']) {
      const child = spawn(process.execPath, [join(root, 'bin/are-managed-session.mjs'),
        ...args.map((arg, index) => index === 3 ? nativeBinary : index === 5 ? f.state : arg),
        '--learning-mode', mode], {env: {...process.env, CODEX_HOME: home},
        stdio: ['ignore', 'pipe', 'pipe', 'ipc']});
      const records = []; let diagnostic = '', stdout = '';
      child.stderr.on('data', bytes => {diagnostic += bytes;});
      child.stdout.on('data', bytes => {
        stdout += bytes;
        const lines = stdout.split('\n'); stdout = lines.pop();
        for (const line of lines) if (line.trim()) records.push(JSON.parse(line));
      });
      try {
        const deadline = Date.now() + 60_000;
        let ready;
        while (!ready && Date.now() < deadline && child.exitCode === null) {
          ready = records.find(row => row.schema_version === 'are.managed-session-ready/v1');
          if (!ready) await new Promise(done => setTimeout(done, 25));
        }
        assert.ok(ready, diagnostic.slice(-8000));
        assert.equal(ready.observed_backend_version, 'codex-cli 0.162.0-alpha.2');
        assert.equal(ready.current_desktop_task_control, false);
        assert.equal(ready.companion_process_started, false);
        assert.deepEqual(ready.managed_learning_selection, managedLearningReadiness(f.select(mode)));
        if (mode === 'observe') {
          if (lastSelection) assert.deepEqual(ready.managed_learning_selection, lastSelection);
          lastSelection = ready.managed_learning_selection;
        }
        const launch = new URL(ready.launch_url);
        const token = new URLSearchParams(launch.hash.slice(1)).get('token');
        const response = await fetch(new URL('/api/state', launch),
          {headers: {authorization: `Bearer ${token}`}, signal: AbortSignal.timeout(10_000)});
        assert.equal(response.status, 200);
        const state = (await response.json()).value;
        assert.equal(state.feedback_available, mode === 'observe');
        assert.equal(state.thread_ids.length, 0);
        assert.equal(modelRequests, 0);
      } finally {
        if (child.exitCode === null) {
          const closed = once(child, 'close'); child.send({schema_version: 'are.managed-session-stop/v1'});
          const timer = setTimeout(() => child.kill('SIGTERM'), 15_000);
          await closed; clearTimeout(timer);
        }
      }
      assert.equal(child.exitCode, 0, diagnostic.slice(-8000));
      assert.deepEqual(readFileSync(profilePath), before);
    }
    assert.equal(modelRequests, 0);
  });
