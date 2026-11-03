// Disposable process test helper only, never an installed repair/activation CLI.
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {digestValue} from '../../../codex-app-server-wrapper/src/canonical.mjs';
import {createFileGatewaySessionStore} from '../../../codex-app-server-wrapper/src/gateway-session-store.mjs';
import {acquireReasoningStateWriterLock} from '../../../reasoning-state-runtime/index.mjs';
import {createDshFeedbackRecoveryWorkflow} from '../../src/web-feedback-recovery-workflow.mjs';
import {createDshWebGatewayJournalWorker} from '../../src/web-gateway-journal-worker.mjs';
import {createDurableFeedbackRecoveryFixture} from './durable-feedback-recovery.mjs';

const require = createRequire(import.meta.url);
const dshRequire = createRequire(require.resolve('@deepseek-ai/dsh/package.json'));
const {Context} = await import(pathToFileURL(dshRequire.resolve('@deepseek-ai/cordis')).href);
const {default: Persistence} = await import(pathToFileURL(dshRequire.resolve('@deepseek-ai/dsh-session-persistence-jsonl')).href);
const mode = process.argv[2];
let source = '';
for await (const chunk of process.stdin) { source += chunk; if (Buffer.byteLength(source) > 65536) throw new Error('fixture-input-limit'); }
const config = JSON.parse(source);
const reply = value => process.stdout.write(JSON.stringify({...value, process_id: process.pid}));

if (mode === 'create') {
  const h = await createDurableFeedbackRecoveryFixture({compression: config.compression, preserve_home: true});
  try {
    const {writer_lock, ...request} = h.request;
    reply({home: h.home, workspace: h.workspace, preset_id: h.preset_id,
      learning_configuration: h.configuration, compression: config.compression, native_path: h.nativePath,
      request: {...request, native_event_seq: h.event.seq, expected_native_event_digest: digestValue(h.event)}});
  } finally { await h.close(); }
} else if (mode === 'gateway-read') {
  const worker = await createDshWebGatewayJournalWorker({path: join(config.home, 'are-web-gateway.jsonl'),
    store_id: 'are-gateway-sessions:file', learning_configuration: config.learning_configuration});
  try {
    const summary = worker.readLearningFeedback({session_id: config.request.session_id,
      owned_binding: config.request.owned_binding});
    reply({ok: true, status: summary.status, pending_feedback_count: summary.pending_feedback_count,
      retained_lesson_count: summary.retained_lesson_count});
  } finally { await worker.close(); }
} else {
  const context = new Context();
  const native = new Persistence(context, {root: join(config.home, 'sessions'), compression: config.compression});
  if (mode === 'hold-native') {
    const writer = await native.open(config.request.session_id, 'write');
    process.send({kind: 'native-writer-held', process_id: process.pid});
    process.once('message', async message => {
      if (message?.command !== 'release') throw new Error('fixture-release-required');
      await writer.close(); await context.fiber.dispose(); process.disconnect();
    });
  } else if (mode === 'challenge-native') {
    let writer;
    try {
      writer = await native.open(config.request.session_id, 'write');
      reply({native_write_acquired: true});
    } catch (error) { reply({native_write_acquired: false, error_type: error.name}); }
    finally { await writer?.close(); await context.fiber.dispose(); }
  } else if (mode === 'recover') {
    const store = createFileGatewaySessionStore({path: join(config.home, 'are-web-gateway.jsonl')});
    const locked = acquireReasoningStateWriterLock({path: join(config.home, 'are-web-gateway.jsonl.objectives.jsonl'),
      owner_id: `disposable-repair-${process.pid}`});
    try {
      if (!locked.ok) throw new Error('fixture-objective-lock-refused');
      const workflow = createDshFeedbackRecoveryWorkflow({session_store: store, native_persistence: native,
        workspace: config.workspace, preset_id: config.preset_id, learning_configuration: config.learning_configuration});
      reply(await workflow.reconcileAndProject({...config.request, writer_lock: locked.lock}));
    } finally { locked.lock?.release(); store.close(); await context.fiber.dispose(); }
  } else { await context.fiber.dispose(); throw new Error('fixture-mode-invalid'); }
}
