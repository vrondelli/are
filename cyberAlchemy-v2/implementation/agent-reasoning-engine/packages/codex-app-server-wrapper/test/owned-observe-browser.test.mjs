import assert from 'node:assert/strict';
import test from 'node:test';
import {spawn, spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, truncateSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {restoreNativeContextMessage, NATIVE_CONTEXT_CHUNK_SCHEMA,
  NATIVE_CONTEXT_CHUNK_PREFIX} from '../src/plan-requirement-projection.mjs';
import {readGatewayThreadObservation} from '../src/thread-observation-client.mjs';
import {readGatewayDecisionObservation} from '../src/decision-observation-client.mjs';
import {readAdapterObservation} from '../src/adapter-observation-client.mjs';
import {bindNativeOwnerExpectation} from '../scripts/observe-owner-probe-contract.mjs';
import {isHostedReadFailureDiagnostic} from '../src/diagnostics.mjs';
import {verifyInstalledSuccessorExecutable} from '../src/installed-successor-executable.mjs';
import {selectObserveCodexFixture, deriveObserveFixtureProfile} from './fixtures/observe-codex-selection.mjs';
import {requireProviderContextFrames} from '../scripts/prepared-provider-frames.mjs';
import {verifyReasoningStateLog} from '../index.mjs';
import {digestValue} from '../src/canonical.mjs';

const root = resolve(import.meta.dirname, '..'), repositoryRoot = resolve(root, '../../../../..');
const checkoutRoot = join(repositoryRoot, 'cyberAlchemy-v2');
const codexSelection = selectObserveCodexFixture(process.env);
const binary = codexSelection.command;
const playwrightRoot = process.env.ARE_PLAYWRIGHT_ROOT, browserPath = process.env.ARE_CHROMIUM;
const companionJoin = process.env.ARE_OBSERVE_COMPANION_BROWSER_JOIN === '1';
if (process.env.ARE_OBSERVE_COMPANION_BROWSER_JOIN !== undefined && !companionJoin)
  throw Error('Observe Companion browser join requires the explicit test value 1.');
const nativeJoin = process.env.ARE_OBSERVE_NATIVE_UI_JOIN === '1';
if (process.env.ARE_OBSERVE_NATIVE_UI_JOIN !== undefined && !nativeJoin)
  throw Error('Observe native UI join requires the explicit test value 1.');
if (nativeJoin) {
  assert.equal(process.env.ARE_NATIVE_GUI_AUTHORIZED, '1', 'Disposable native GUI launch requires separate user authorization.');
  assert.equal(process.platform, 'linux');
  for (const name of ['ARE_NATIVE_COMPANION', 'ARE_NATIVE_ORB'])
    assert.ok(process.env[name]?.startsWith('/') && existsSync(process.env[name]), 'Explicit built native executable required.');
  assert.ok(typeof playwrightRoot === 'string' && playwrightRoot.startsWith('/')
    && typeof browserPath === 'string' && browserPath.startsWith('/') && existsSync(browserPath),
  'Explicit existing browser prerequisites required before native fixture allocation.');
  createRequire(import.meta.url).resolve(playwrightRoot);
}
const selectedPath = resolve(root, '../dsh-gateway-backend-adapter/config/are-finishing-plan-selection.candidate.json');

function responseEvents(number) {
  const id = `resp_owned_observe_${number}`, text = `OBSERVE_TURN_${number}_OK`;
  const item = {id: `msg_${id}`, type: 'message', status: 'completed', role: 'assistant',
    content: [{type: 'output_text', text, annotations: []}]};
  return [
    {type: 'response.created', response: {id, object: 'response', status: 'in_progress', output: []}},
    {type: 'response.output_item.added', output_index: 0, item: {...item, status: 'in_progress'}},
    {type: 'response.content_part.added', item_id: item.id, output_index: 0, content_index: 0,
      part: {type: 'output_text', text: '', annotations: []}},
    {type: 'response.output_text.delta', item_id: item.id, output_index: 0, content_index: 0, delta: text},
    {type: 'response.output_item.done', output_index: 0, item},
    {type: 'response.completed', response: {id, object: 'response', status: 'completed', output: [item],
      usage: {input_tokens: 20, output_tokens: 8, total_tokens: 28, input_tokens_details: {cached_tokens: 0}}}},
  ].map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
}

// Decode actual model input using the production frame restorer. Substring
// counts cannot prove that the full plan survived host transport.
function decodedContexts(body) {
  const values = [], groups = new Map();
  const inspect = value => {
    if (typeof value === 'string') {
      for (let start = 0; start < value.length; start++) {
        if (value[start] !== '{') continue;
        let depth = 0, quoted = false, escaped = false;
        for (let end = start; end < value.length; end++) {
          const c = value[end];
          if (quoted) {
            if (escaped) escaped = false;
            else if (c === '\\') escaped = true;
            else if (c === '"') quoted = false;
          } else if (c === '"') quoted = true;
          else if (c === '{' || c === '[') depth++;
          else if (c === '}' || c === ']') depth--;
          if (depth === 0 && end > start) {
            let parsed; try {parsed = JSON.parse(value.slice(start, end + 1));} catch {break;}
            inspect(parsed); start = end; break;
          }
        }
      }
    } else if (value && typeof value === 'object') {
      if (value.schema_version === NATIVE_CONTEXT_CHUNK_SCHEMA) {
        const key = `${value.source_key}:${value.source_value_digest}`;
        const group = groups.get(key) ?? new Map();
        if (group.has(value.chunk_index)) assert.deepEqual(group.get(value.chunk_index), value);
        group.set(value.chunk_index, value); groups.set(key, group); return;
      }
      values.push(value);
      for (const child of Object.values(value)) inspect(child);
    }
  };
  inspect(body.input);
  for (const group of groups.values()) {
    const rows = [...group.values()].sort((a, b) => a.chunk_index - b.chunk_index);
    assert.equal(rows.length, rows[0].chunk_count);
    const additionalContext = Object.fromEntries(rows.map((row, index) => [
      NATIVE_CONTEXT_CHUNK_PREFIX + String(index).padStart(4, '0'),
      {kind: 'application', value: JSON.stringify(row)}]));
    const restored = restoreNativeContextMessage({params: {additionalContext}});
    for (const entry of Object.values(restored.params.additionalContext)) inspect(entry.value);
  }
  return values;
}

test('actual owned Observe browser records, recovers and dismisses feedback without applying or redispatch',
  {timeout: nativeJoin ? 600_000 : companionJoin ? 360_000 : 240_000,
    skip: !nativeJoin && (process.platform !== 'linux' || !playwrightRoot || !browserPath || !existsSync(binary))},
  async context => {
    // Optional source fixture is read only when this owning browser test runs.
    const selected = JSON.parse(readFileSync(selectedPath, 'utf8'));
    const requirements = selected.feature_obligations.map(row => row.summary).sort();
    if (codexSelection.candidate === 'alpha17') {
      assert.equal(verifyInstalledSuccessorExecutable({command: binary,
        expected_codex_version: codexSelection.expected_version}).ok, true);
    }
    const version = spawnSync(binary, ['--version'], {encoding: 'utf8', timeout: 10000, maxBuffer: 4096});
    assert.equal(version.status, 0, 'observe.codex-version-command-failed');
    assert.equal(version.stdout.trim(), codexSelection.expected_version);
    const scratch = mkdtempSync(join(tmpdir(), 'are-owned-observe-ui-'));
    const stateDir = join(scratch, 'state'), home = join(stateDir, 'codex-home');
    mkdirSync(stateDir, {mode: 0o700}); mkdirSync(home, {mode: 0o700});
    const evolutionSignalLog = join(stateDir, 'evolution-signals.jsonl');
    // Candidate recording requires both a profile opt-in and a private log.
    // Derive only this disposable test profile; ordinary startup stays Off.
    const sourceProfilePath = join(root, codexSelection.profile_ref);
    const sourceProfileBytes = readFileSync(sourceProfilePath);
    const {source: sourceProfile, profile: testProfile} = deriveObserveFixtureProfile(codexSelection, sourceProfileBytes);
    assert.equal(sourceProfile.evolution_signals.enabled, false);
    assert.equal(sourceProfile.semantic_evaluation.enabled, false);
    assert.deepEqual({...testProfile, evolution_signals: sourceProfile.evolution_signals,
      context_projection: sourceProfile.context_projection}, sourceProfile);
    const testProfilePath = join(scratch, 'candidate-recording-profile.json');
    writeFileSync(testProfilePath, JSON.stringify(testProfile), {mode: 0o600});
    let managed, browser, page, companionProbe, nativeProbe, providerError = null, nativeObservationPort;
    const observationToken = randomUUID().repeat(2);
    const bodies = [], providerContexts = [], browserErrors = [], readiness = [], browserDiagnostics = [];
    const diagnosticReads = new Set();
    let browserPhase = 'first-host:load';
    const observePage = observedPage => {
      observedPage.on('pageerror', error => browserErrors.push(error.message));
      observedPage.on('console', message => {if (message.type() === 'error') browserDiagnostics.push(message.text().slice(0, 1000));});
      observedPage.on('requestfailed', request => browserDiagnostics.push({phase: browserPhase,
        path: new URL(request.url()).pathname, failure: request.failure()?.errorText}));
      observedPage.on('response', response => {
        if (response.status() < 400) return;
        const entry = {phase: browserPhase, path: new URL(response.url()).pathname, status: response.status()};
        browserDiagnostics.push(entry);
        if (!/^\/api\/threads\/[^/]+\/runtime$/.test(entry.path)) return;
        const pending = response.json().then(body => {
          // Do not log private detail, native payloads or arbitrary reason text.
          entry.runtime_reason = ['windows-client.history-unavailable', 'windows-client.thread-not-loaded',
            'windows-client.rejoin-required', 'windows-client.gateway-unavailable'].includes(body.reason)
            ? body.reason : body.reason === 'windows-client.request-failed'
              && isHostedReadFailureDiagnostic(body.diagnostic)
              ? body.reason : 'unclassified-runtime-read-failure';
          if (isHostedReadFailureDiagnostic(body.diagnostic)) entry.runtime_diagnostic = body.diagnostic;
        }).catch(() => {entry.runtime_reason = 'runtime-diagnostic-unavailable';});
        diagnosticReads.add(pending);
        pending.finally(() => diagnosticReads.delete(pending));
      });
    };
    const provider = createServer(async (request, response) => {
      try {
        assert.equal(request.method, 'POST'); assert.ok(request.url.endsWith('/responses'));
        let bytes = 0; const parts = [];
        for await (const part of request) {bytes += part.length; assert.ok(bytes <= 2 * 1024 * 1024); parts.push(part);}
        bodies.push(JSON.parse(Buffer.concat(parts).toString('utf8'))); assert.ok(bodies.length <= 2);
        if (codexSelection.lossless_context) {
          // Read the actual current owner before replying. Never let the last
          // turn's state or retained developer history stand in for this wire.
          const privateRecord = JSON.parse(readFileSync(join(stateDir, 'client-state.json'), 'utf8'));
          const current = privateRecord.pending_turn ?? privateRecord.last_turn_result;
          assert.ok(current?.request_binding_digest, 'observe.provider-current-request-required');
          const journalPath = join(stateDir, 'sessions.jsonl');
          assert.ok(statSync(journalPath).size <= 8 * 1024 * 1024, 'observe.provider-journal-bound');
          const receipts = readFileSync(journalPath, 'utf8').trim().split('\n').map(JSON.parse)
            .filter(row => row.event_kind === 'model-entry-verified'
              && row.content.receipt.request_binding_digest === current.request_binding_digest)
            .map(row => row.content.receipt);
          assert.equal(receipts.length, 1, 'observe.provider-unique-current-receipt');
          const directory = join(stateDir, 'reasoning-state'), files = readdirSync(directory).filter(name => name.endsWith('.jsonl'));
          assert.ok(files.length > 0 && files.length <= 32, 'observe.provider-ledger-count-bound');
          const states = []; let ledgerBytes = 0;
          for (const name of files) {
            ledgerBytes += statSync(join(directory, name)).size;
            assert.ok(ledgerBytes <= 64 * 1024 * 1024, 'observe.provider-ledger-byte-bound');
            const log = verifyReasoningStateLog(join(directory, name));
            assert.equal(log.ok, true, 'observe.provider-ledger-integrity');
            for (const row of log.value.records) if (row.record_kind === 'reasoning-state-event'
              && row.value.event_kind === 'semantic-turn-state-prepared'
              && row.value.content.state_digest === receipts[0].semantic_state_digest) states.push(row.value.content.state);
          }
          assert.equal(states.length, 1, 'observe.provider-unique-current-state');
          const decoded = requireProviderContextFrames(bodies.at(-1), {state: states[0], receipt: receipts[0],
            thread_id: threadId, selected_plan: selected});
          providerContexts.push({...decoded, input_digest: digestValue(bodies.at(-1).input),
            receipt_digest: receipts[0].receipt_digest});
        }
        response.writeHead(200, {'content-type': 'text/event-stream'}); response.end(responseEvents(bodies.length));
      } catch (error) {providerError = error.message; response.writeHead(500); response.end();}
    });
    const stop = async () => {
      if (!managed || managed.exitCode !== null || managed.signalCode !== null) return;
      const child = managed, closed = once(child, 'close');
      child.send({schema_version: 'are.managed-session-stop/v1'});
      const timer = setTimeout(() => child.kill('SIGTERM'), 20_000);
      await closed; clearTimeout(timer); assert.equal(child.exitCode, 0); managed = null;
    };
    context.after(async () => {
      assert.deepEqual(readFileSync(sourceProfilePath), sourceProfileBytes, 'Canonical disabled profile remains byte-identical.');
      await Promise.allSettled([...diagnosticReads]);
      context.diagnostic(JSON.stringify({schema_version:'are.observe-provider-attempt/v1',
        provider_requests:bodies.length,owner_verified_context_reads:providerContexts.length,
        provider_verification_error:providerError!==null,external_provider_requests:0,authority_effect:'none'}));
      if (page && !page.isClosed()) context.diagnostic(JSON.stringify({last_status: await page.locator('#status').textContent().catch(() => null), browser_errors: browserErrors, browser_diagnostics: browserDiagnostics}));
      await nativeProbe?.close(); await companionProbe?.close(); await browser?.close(); await stop(); provider.closeAllConnections();
      await new Promise(done => provider.close(done)); rmSync(scratch, {recursive: true, force: true});
    });
    await new Promise(done => provider.listen(0, '127.0.0.1', done));
    if (companionJoin || nativeJoin) {
      const observerUrl = new URL(['..', '..', '..', 'apps', 'desktop-companion', 'scripts',
        'test-observe-owner-browser.mjs'].join('/'), import.meta.url);
      companionProbe = await (await import(observerUrl.href)).createObserveOwnerBrowserProbe('codex');
      assert.throws(()=>companionProbe.suppliedEvidenceSource().read_epoch('completed'),
        /Read the current verified owner stage/,'A read consumer cannot invent or advance the first lifecycle stage.');
    }
    if (nativeJoin) {
      const observerUrl = new URL(['..', '..', '..', 'apps', 'desktop-companion', 'scripts',
        'test-native-owner-ui.mjs'].join('/'), import.meta.url);
      nativeProbe = await (await import(observerUrl.href)).createNativeOwnerUiProbe({launch_authorized: true,
        companion: process.env.ARE_NATIVE_COMPANION, native_orb: process.env.ARE_NATIVE_ORB, token: observationToken,
        supplied_evidence_source:companionProbe.suppliedEvidenceSource()});
    }
    const journalBytes = () => readdirSync(join(stateDir, 'reasoning-state')).filter(name => name.endsWith('.jsonl'))
      .map(name => [name, readFileSync(join(stateDir, 'reasoning-state', name)).toString('base64')]);
    const readOwner = host => readGatewayThreadObservation({socket_path: host.ready.observation_endpoint,
      token: observationToken});
    const readDecisions = host => readGatewayDecisionObservation({socket_path: host.ready.observation_endpoint,
      token: observationToken});
    const readAdapter = host => readAdapterObservation({socket_path: host.ready.observation_endpoint, token: observationToken});
    let retainedDecisionEvidence, retainedDecisionEvidenceVerified = false;
    const decisionEvidence = snapshot => snapshot.decisions.map(row => ({thread_ref: row.thread_ref,
      decision_type: row.decision_type, outcome: row.outcome, decision_digest: row.decision_digest,
      evidence_event_digest: row.evidence_event_digest, event_sequence: row.event_sequence, reason_codes: row.reason_codes}));
    const inspectOwner = async (host, stage, pending) => {
      if (!companionProbe && !nativeProbe) return;
      const before = journalBytes(), calls = bodies.length;
      const [decisions, adapter] = await Promise.all([readDecisions(host), readAdapter(host)]);
      if (stage === 'feedback-pending') retainedDecisionEvidence = decisionEvidence(decisions);
      if (stage === 'restart-pending') {
        assert.deepEqual(decisionEvidence(decisions), retainedDecisionEvidence,
          'Fresh owner rehydrates the exact earlier decision/evidence/sequence, not merely the same count.');
        retainedDecisionEvidenceVerified = true;
      }
      const thread = await readOwner(host), adapterBundle = {snapshot: adapter, endpoint: host.ready.observation_endpoint,
        reads: {thread: () => readOwner(host), adapter: () => readAdapter(host), decision: () => readDecisions(host)}};
      bindNativeOwnerExpectation(thread, stage, pending, decisions, adapterBundle);
      await companionProbe?.inspect(thread, stage, pending, decisions, adapterBundle);
      if(companionProbe) {
        const epoch=companionProbe.suppliedEvidenceSource().read_epoch(stage);
        assert.equal(Object.isFrozen(epoch),true);
        assert.equal(epoch.owner_stage,stage);
        assert.equal(epoch.profile_ref,'are.evolution.supplied-evidence-v1');
        assert.equal(epoch.worker_liveness,'not-observed');
        assert.throws(()=>companionProbe.suppliedEvidenceSource().read_epoch('not-current'),/Read the current verified owner stage/);
      }
      await nativeProbe?.inspect(thread, stage, pending, decisions, adapterBundle);
      assert.deepEqual(journalBytes(), before); assert.equal(bodies.length, calls);
      if (nativeProbe) context.diagnostic(JSON.stringify({schema_version:'are.observe-native-stage/v1',
        stage,pending_feedback:pending,supplied_evidence:companionProbe.suppliedEvidenceSource().read_epoch(stage),
        actual_native_assertions_completed:true,owner_journal_bytes_unchanged:true,
        read_provider_requests:0,provider_requests:bodies.length,authority_effect:'none'}));
    };
    writeFileSync(join(home, 'config.toml'),
      `model_provider = "are_fixture"\nmodel = "are-fixture"\nweb_search = "disabled"\n` +
      `[features]\nshell_tool = false\nunified_exec = false\napps = false\nmulti_agent = false\ngoals = false\nremote_plugin = false\nplugins = false\n` +
      `[model_providers.are_fixture]\nname = "ARE Observe local fixture"\n` +
      `base_url = "http://127.0.0.1:${provider.address().port}/v1"\nwire_api = "responses"\n` +
      `requires_openai_auth = false\nrequest_max_retries = 0\nstream_max_retries = 0\n`, {mode: 0o600});
    const boot = async () => {
      let observationPort;
      if (nativeJoin && nativeObservationPort) observationPort = nativeObservationPort;
      else if (companionJoin || nativeJoin) {
        const reservation = createServer(); await new Promise(done => reservation.listen(0, '127.0.0.1', done));
        observationPort = reservation.address().port; await new Promise(done => reservation.close(done));
        if (nativeJoin) nativeObservationPort = observationPort;
      }
      managed = spawn(process.execPath, [join(root, 'bin/are-managed-session.mjs'),
        '--repository-root', repositoryRoot, '--cwd', checkoutRoot, '--codex-command', binary,
        '--state-dir', stateDir, '--config', testProfilePath,
        '--learning-mode', 'observe', '--plan-selection', selectedPath, '--port', '0',
        '--evolution-signal-log', evolutionSignalLog,
        '--require-objective-continuity', '--require-restricted-host-profile', '--codex-home', home,
        '--guarded-text-turns', '--model-wire-provider-id', 'are_fixture',
        ...(codexSelection.compact_ordinary_context?['--ordinary-compact-context']:[]),
        '--model-wire-upstream', `http://127.0.0.1:${provider.address().port}/v1/responses`,
        ...(companionJoin || nativeJoin ? ['--development-observation-tcp-port', String(observationPort)] : [])],
      {env: {...process.env, CODEX_HOME: home,
        ...(companionJoin || nativeJoin ? {ARE_ADAPTER_OBSERVATION_TOKEN: observationToken} : {})}, stdio: ['ignore', 'pipe', 'pipe', 'ipc']});
      let diagnostics = ''; managed.stderr.on('data', bytes => {diagnostics = (diagnostics + bytes).slice(-8000);});
      const child = managed;
      const ready = await new Promise((done, fail) => {
        const lines = createInterface({input: child.stdout});
        const timer = setTimeout(() => fail(new Error(`owned readiness timeout: ${diagnostics}`)), 30_000);
        lines.on('line', line => {
          let value; try {value = JSON.parse(line);} catch {return;}
          if (value.schema_version === 'are.managed-session-ready/v1') {
            clearTimeout(timer); lines.close(); done(value);
          }
        });
        child.once('exit', code => {clearTimeout(timer); fail(new Error(`owned startup ${code}: ${diagnostics}`));});
      });
      assert.equal(ready.observed_backend_version, codexSelection.expected_version);
      if(codexSelection.compact_ordinary_context) assert.equal(ready.ordinary_compact_context_selected,true);
      assert.equal(ready.model_entry_boundary, 'guarded-text-only-candidate');
      assert.equal(ready.current_desktop_task_control, false); assert.equal(ready.companion_process_started, false);
      assert.equal(ready.plan_context.obligation_count, 35); assert.equal(ready.plan_context.decision_count, 11);
      assert.equal(ready.plan_context.source_count, 12); readiness.push(ready.managed_learning_selection);
      const launch = new URL(ready.launch_url), token = new URLSearchParams(launch.hash.slice(1)).get('token');
      const api = async (path, body) => {
        const response = await fetch(new URL(path, launch), {method: body ? 'POST' : 'GET',
          headers: {authorization: `Bearer ${token}`, ...(body ? {'content-type': 'application/json'} : {})},
          ...(body ? {body: JSON.stringify(body)} : {}), signal: AbortSignal.timeout(15_000)});
        return {status: response.status, data: await response.json()};
      };
      return {ready, api};
    };
    const require = createRequire(import.meta.url), {chromium} = require(playwrightRoot);
    browser = await chromium.launch({executablePath: browserPath, headless: true, args: ['--no-sandbox']});
    const first = await boot(); page = await browser.newPage();
    if (companionProbe) {
      const calls = bodies.length;
      const before = existsSync(join(stateDir, 'reasoning-state')) ? journalBytes() : [];
      await companionProbe.inspectEmptyDecisions(await readDecisions(first));
      assert.equal(bodies.length, calls); assert.equal(calls, 0);
      assert.deepEqual(existsSync(join(stateDir, 'reasoning-state')) ? journalBytes() : [], before);
    }
    assert.deepEqual((await first.api('/api/state')).data.value.feedback_policy,
      {status: 'verified', mode: 'observe', lesson_application_enabled: false});
    observePage(page);
    await page.goto(first.ready.launch_url);
    await page.locator('#status').getByText('Connected — choose a thread', {exact: true}).waitFor();
    assert.equal(await page.locator('#send').isDisabled(), true);
    assert.match(await page.locator('#feedback-note').textContent(), /Observe mode: feedback is recorded, never applied/);
    await page.locator('#start-thread').click();
    await page.waitForFunction(() => Boolean(document.querySelector('#thread-label').textContent.trim())
      && !document.querySelector('#send').disabled);
    const threadId = (await page.locator('#thread-label').textContent()).trim();
    const send = async (text, number) => {
      browserPhase = number === 1 ? 'first-host:turn-1' : 'fresh-host:turn-2';
      await page.locator('#requirement-seed-options').evaluate(element => {element.open = true;});
      await page.locator('#requirements').fill(number === 1 ? requirements.join('\n') : '');
      if (number === 1) await page.locator('#requirements-confirm').check();
      else await page.locator('#requirements-confirm').uncheck();
      await page.locator('#prompt').fill(text);
      const acceptedResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/turns');
      await page.locator('#send').click();
      const accepted = await acceptedResponse;
      const receipt = await accepted.json();
      assert.equal(accepted.status(), 202, JSON.stringify({status: accepted.status(), reason: receipt.reason,
        reason_codes: receipt.value?.reason_codes ?? receipt.reason_codes}));
      await page.waitForFunction(number => document.querySelector('#messages').textContent.includes(`OBSERVE_TURN_${number}_OK`)
        && !document.querySelector('#save-feedback').disabled, number, {timeout: 60_000});
    };
    await send('Research ARE finishing obligations. Do not use tools.', 1);
    await inspectOwner(first, 'completed', 0);
    const text = 'Your last answer was too verbose. From now on, keep responses concise.';
    await page.locator('#prompt').fill(text); await page.locator('#save-feedback').click();
    await page.locator('#dismiss-feedback').waitFor({state: 'visible'});
    assert.equal(await page.locator('#apply-feedback').isVisible(), false);
    assert.equal(await page.locator('#feedback-review-fields').isVisible(), false);
    const key = await page.evaluate(() => JSON.parse(localStorage.getItem('are.pendingFeedback.v1')));
    assert.equal(JSON.stringify(key).includes(text), false); assert.equal(bodies.length, 1);
    const pending = await first.api(`/api/feedback/pending?threadId=${encodeURIComponent(threadId)}`);
    assert.equal(pending.data.value.count, 1);
    const item = pending.data.value.items[0]; assert.equal(item.feedback_id, key.request_key);
    assert.equal(item.text_digest, key.text_digest, 'Browser and owner use the same canonical feedback digest.');
    assert.ok(item.candidate_episode_ref);
    await inspectOwner(first, 'feedback-pending', 1);
    if (companionProbe) {
      const goodPrefix = readFileSync(evolutionSignalLog);
      // Capacity fault belongs only to this test's private candidate file.
      // Restore its exact prefix before shutdown; restart performs repair.
      truncateSync(evolutionSignalLog, 16 * 1024 * 1024);
      const requestKey = `projection-capacity:${randomUUID()}`, correction = 'Disposable projection-capacity correction.';
      const saved = await first.api('/api/feedback', {threadId, requestKey, text: correction});
      assert.equal(saved.status, 202, JSON.stringify(saved.data));
      const failedRead = await readOwner(first);
      const beforeFailureRead = journalBytes(), candidateBytes = readFileSync(evolutionSignalLog), calls = bodies.length;
      await companionProbe.inspectProjectionFailure(failedRead, 2);
      assert.deepEqual(journalBytes(), beforeFailureRead); assert.equal(bodies.length, calls);
      assert.deepEqual(readFileSync(evolutionSignalLog), candidateBytes);
      const dismissed = await first.api('/api/feedback/dismiss', {threadId, requestKey, text: correction});
      assert.equal(dismissed.status, 200, JSON.stringify(dismissed.data));
      truncateSync(evolutionSignalLog, goodPrefix.length);
      assert.deepEqual(readFileSync(evolutionSignalLog), goodPrefix);
      const unrepaired = await readOwner(first);
      assert.equal(unrepaired.threads[0].learning_feedback.evolution_projection.status, 'unavailable');
      assert.equal(unrepaired.threads[0].learning_feedback.pending_feedback_count, 1);
    }
    const before = journalBytes();
    assert.ok(before.length > 0, 'write-free refusal must inspect the actual private reasoning journals');
    await page.locator('#apply-feedback').evaluate(element => element.onclick());
    const refused = await first.api('/api/feedback/apply', {threadId, requestKey: key.request_key, text,
      episodeRef: item.candidate_episode_ref, quote: 'keep responses concise', instruction: 'Keep responses concise.'});
    assert.equal(refused.status, 409);
    assert.deepEqual(refused.data.value.reason_codes, ['learning.feedback-policy-not-applying']);
    assert.deepEqual(journalBytes(), before); assert.equal(bodies.length, 1);
    browserPhase = 'first-host:reload';
    await page.reload(); await page.locator('#dismiss-feedback').waitFor({state: 'visible'});
    assert.equal(await page.locator('#apply-feedback').isVisible(), false);
    assert.match(await page.locator('#feedback-note').textContent(), /This mode cannot apply it/);
    await page.close(); await stop();
    if (companionProbe || nativeProbe) {
      const before = journalBytes(), calls = bodies.length;
      await companionProbe?.inspectStoppedOwner(); await nativeProbe?.inspectStoppedOwner();
      assert.deepEqual(journalBytes(), before); assert.equal(bodies.length, calls);
    }
    const second = await boot(); assert.deepEqual(readiness[1], readiness[0]);
    assert.equal(bodies.length, 1, 'startup must not redispatch the old prompt');
    browserPhase = 'fresh-host:load';
    page = await browser.newPage(); observePage(page);
    await page.goto(second.ready.launch_url);
    await page.locator('#status').getByText('Rejoin required before work', {exact: true}).waitFor();
    assert.equal(await page.locator('#send').isDisabled(), true);
    assert.equal(await page.locator('#thread-label').textContent(), threadId);
    await page.locator('#resume-id').fill(threadId);
    browserPhase = 'fresh-host:resume';
    const resumedResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/threads/resume');
    await page.locator('#resume-thread').click();
    const resumed = await resumedResponse;
    assert.equal(resumed.status(), 200, JSON.stringify(await resumed.json()));
    await page.locator('#status').getByText('Ready', {exact: true}).waitFor();
    await page.waitForFunction(() => !document.querySelector('#find-feedback').disabled);
    await page.locator('#find-feedback').click(); await page.locator('#pending-feedback-list button').click();
    await page.locator('#dismiss-feedback').waitFor({state: 'visible'});
    assert.equal(await page.locator('#apply-feedback').isVisible(), false);
    assert.deepEqual((await second.api(`/api/feedback/pending?threadId=${encodeURIComponent(threadId)}`)).data.value.items, pending.data.value.items);
    const replay = await second.api('/api/feedback', {threadId, requestKey: key.request_key, text});
    assert.equal(replay.status, 202, JSON.stringify(replay.data));
    assert.equal(replay.data.value.disposition, 'pending'); assert.equal(bodies.length, 1);
    await inspectOwner(second, 'restart-pending', 1);
    await page.locator('#prompt').fill(text); await page.locator('#dismiss-feedback').click();
    await page.waitForFunction(() => localStorage.getItem('are.pendingFeedback.v1') === null);
    assert.equal((await second.api(`/api/feedback/pending?threadId=${encodeURIComponent(threadId)}`)).data.value.count, 0);
    assert.equal((await second.api(`/api/feedback/lessons?threadId=${encodeURIComponent(threadId)}`)).data.value.count, 0);
    assert.equal(bodies.length, 1);
    await inspectOwner(second, 'dismissed', 0);
    // The general interpreter is still unselected: an ambiguous new request
    // must not silently advance the recovered objective or call the model.
    const ambiguous = await second.api('/api/turns', {threadId, requestKey: `turn:${randomUUID()}`,
      text: 'Research the remaining ARE finishing work. Do not use tools.', requirements});
    assert.equal(ambiguous.status, 409);
    assert.deepEqual(ambiguous.data.value.reason_codes, ['objective.transition-evidence-required']);
    assert.equal(bodies.length, 1);
    await send('do next', 2);
    await inspectOwner(second, 'continued', 0);
    await Promise.all([...diagnosticReads]);
    assert.equal(browserDiagnostics.some(entry => entry?.runtime_reason === 'unclassified-runtime-read-failure'
      || entry?.runtime_reason === 'runtime-diagnostic-unavailable'), false,
    'Failed runtime reads require a bounded classification; readiness cannot erase their diagnostic.');
    assert.equal(providerError, null); assert.equal(bodies.length, 2); assert.deepEqual(browserErrors, []);
    if (codexSelection.lossless_context) assert.equal(providerContexts.length, bodies.length);
    for (const [index, body] of bodies.entries()) {
      assert.equal(JSON.stringify(body.input).includes('Keep responses concise.'), false);
      let values, plans;
      if (codexSelection.lossless_context) {
        const proof = providerContexts[index];
        assert.equal(proof.input_digest, digestValue(body.input));
        values = Object.values(proof.decoded.message.params.additionalContext)
          .flatMap(entry => entry.value.split('\n').flatMap(line => {try {return [JSON.parse(line)];} catch {return [];}}));
        plans = [proof.decoded.plan].filter(value => value?.thread_ref === threadId);
        const learningView=proof.decoded.message.params.additionalContext['cyberalchemy.are.interaction-learning'];
        if(learningView) assert.deepEqual(JSON.parse(learningView.value).items,[],
          'Observe may retain its empty owner view, never applied lesson instructions.');
        assert.ok(proof.frame.bytes <= 32768);
      } else {
        values = decodedContexts(body);
        plans = values.map(value => value.plan_context).filter(value => value?.thread_ref === threadId);
      }
      assert.ok(plans.length > 0);
      for (const plan of plans) for (const field of ['feature_obligations', 'unresolved_decisions', 'source_refs']) {
        assert.deepEqual(plan[field], selected[field]);
      }
      assert.equal(values.some(value => Object.hasOwn(value, 'learning_context')
        || value.schema_version === 'are.interaction-learning-context/v1'), false);
    }
    if (codexSelection.lossless_context) {
      assert.equal(new Set(providerContexts.map(row => row.receipt_digest)).size, 2);
      context.diagnostic(JSON.stringify({schema_version: 'are.observe-provider-context-proof/v1',
        current_owner_decoded_requests: providerContexts.length,
        native_frame_bytes: providerContexts.map(row => row.frame.bytes), complete_plan_verified: true,
        physical_group_limit: 32768, model_semantics_verified: false, authority_effect: 'none'}));
    }
    if (companionProbe) {
      const before = journalBytes(), calls = bodies.length;
      const joined = await companionProbe.finish(() => readOwner(second), () => readDecisions(second));
      assert.equal(joined.actual_product_cycle_composition, true);
      assert.equal(joined.composed_owning_read_destinations, 6);
      assert.equal(joined.actual_supplied_evidence_composition, true);
      assert.equal(joined.historical_research_fixture, false);
      assert.equal(joined.cycle_reads_byte_invariant, true);
      assert.equal(joined.supplied_evidence_mutations, 'explicit-selected-fixture-only');
      assert.equal(joined.ordinary_selection_exercised, true);
      assert.equal(joined.installed_activation, false);
      assert.match(joined.operational_selection_digest, /^[a-f0-9]{64}$/u);
      assert.equal(joined.supplied_evidence.profile_ref, 'are.evolution.supplied-evidence-v1');
      assert.deepEqual(joined.supplied_evidence.stages.map(({owner_stage, status, completed, cycle_count, commit_count}) =>
        [owner_stage, status, completed, cycle_count, commit_count]), [
        ['completed', 'prepared', 0, 0, 0], ['feedback-pending', 'admitted', 0, 1, 1],
        ['restart-pending', 'partially-settled', 1, 1, 3], ['dismissed', 'partially-settled', 2, 1, 5],
        ['continued', 'settled', 3, 1, 7]]);
      assert.equal(new Set(joined.supplied_evidence.stages.map(row => row.ledger_digest)).size, 5);
      assert.equal(joined.local_appearance, 'not-assessed-by-browser-bridge');
      assert.deepEqual(journalBytes(), before); assert.equal(bodies.length, calls);
      context.diagnostic(JSON.stringify({...joined, owner_journal_bytes_unchanged: true,
        retained_decision_evidence_verified: retainedDecisionEvidenceVerified,
        retained_decision_record_count: retainedDecisionEvidence.length,
        read_provider_requests: 0, provider_requests: bodies.length, external_provider_requests: 0}));
    }
    if (nativeProbe) {
      const before = journalBytes(), calls = bodies.length;
      const joined = await nativeProbe.finish();
      assert.equal(joined.actual_supplied_evidence_composition,true);
      assert.equal(joined.historical_research_fixture,false);
      assert.equal(joined.cycle_reads_byte_invariant,true);
      assert.equal(joined.supplied_evidence_mutations,'none-by-native-probe');
      assert.deepEqual(joined.stages.map(row=>row.supplied_evidence.owner_stage),
        ['completed','feedback-pending','restart-pending','dismissed','continued']);
      assert.deepEqual(journalBytes(), before); assert.equal(bodies.length, calls);
      context.diagnostic(JSON.stringify({...joined, owner_journal_bytes_unchanged: true,
        retained_decision_evidence_verified: retainedDecisionEvidenceVerified,
        read_provider_requests: 0, provider_requests: bodies.length, external_provider_requests: 0}));
    }
    context.diagnostic('Actual0.162 owned Observe: two local model calls, zero external; full35/11/12 before/after restart; pending feedback/reload/recover/dismiss; applying refused without writes; no old-prompt redispatch; no browser errors.');
  });
