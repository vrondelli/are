// Disposable actual backend process only; no installed repair/activation CLI.
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {digestValue} from '../../../codex-app-server-wrapper/src/canonical.mjs';
import {createFileGatewaySessionStore} from '../../../codex-app-server-wrapper/src/gateway-session-store.mjs';
import {createConversationBindingContract} from '../../../codex-app-server-wrapper/src/conversation-binding-contract.mjs';
import {acquireReasoningStateWriterLock} from '../../../reasoning-state-runtime/index.mjs';
import {createDshConsumedRequestRecoveryOwner, readDshConsumedRecoveryHistory} from '../../src/web-consumed-request-recovery.mjs';

const require = createRequire(import.meta.url);
const dshRequire = createRequire(require.resolve('@deepseek-ai/dsh/package.json'));
const {Context} = await import(pathToFileURL(dshRequire.resolve('@deepseek-ai/cordis')).href);
const {default: Persistence} = await import(pathToFileURL(dshRequire.resolve('@deepseek-ai/dsh-session-persistence-jsonl')).href);
let source = '';
for await (const chunk of process.stdin) {source += chunk; if (Buffer.byteLength(source) > 65536) throw new Error('fixture-input-limit');}
const config = JSON.parse(source), mode = process.argv[2];
const context = new Context();
const native = new Persistence(context, {root: join(config.home, 'sessions'), compression: 'zstd'});
let store, locked, lease;
const reply = value => process.stdout.write(JSON.stringify({...value, process_id: process.pid}));
try {
  if (mode === 'challenge') {
    try {
      const history = await readDshConsumedRecoveryHistory(native, config.session_id, config.workspace, config.preset_id);
      lease = await native.acquireWriteLease(history.header);
      reply({native_write_acquired: true});
    } catch (error) {reply({native_write_acquired: false, error_type: error.name});}
  } else {
    store = createFileGatewaySessionStore({path: join(config.home, 'are-web-gateway.jsonl')});
    if (mode === 'snapshot') {
      const history = await readDshConsumedRecoveryHistory(native, config.session_id, config.workspace, config.preset_id);
      const session = store.getSession('dsh:web-host-probe');
      const replay = createConversationBindingContract({initial_events: session.conversation_binding_events,
        verify_host_context: () => null, verify_release: () => null});
      const claimed = replay.events().filter(event => ['bound', 'handed-over'].includes(event.kind)
        && event.binding.backend_thread_ref === digestValue({adapter: 'deepseek-harness-web/are-v1', session_id: config.session_id})).at(-1)?.binding;
      if (!claimed) throw new Error('fixture-claimed-session-required');
      reply({request: {home: config.home, session_id: config.session_id,
        expected_gateway_head_digest: store.inspect().head_event_digest,
        expected_native_history_digest: history.history_digest,
        owned_binding: {consumer_id: 'dsh:web-host-probe', binding_id: claimed.binding_id,
          generation: claimed.generation, writer_ref: claimed.writer_ref}},
        native_event_count: history.events.length,
        native_user_count: history.events.filter(event => event.type === 'user/message' && event.data?.source?.kind === 'user').length,
        native_model_count: history.events.filter(event => event.type === 'model/request').length,
        native_terminal_count: history.events.filter(event => event.type === 'turn/end').length,
        binding_status: replay.get(claimed.binding_id).status,
        request_statuses: session.requests.map(row => row.status),
        request_states: session.requests.map(row => ({method: row.method, status: row.status,
          request_key_digest: digestValue(row.request_key), request_digest: row.binding_digest})),
        gateway_mutation_count: session.host_observations.filter(row =>
          ['dsh-queue-edit-observed', 'dsh-queue-remove-observed'].includes(row.kind)).length,
        gateway_terminal_count: session.host_observations.filter(row => row.kind === 'dsh-turn-terminal-observed').length});
    } else if (mode === 'recover') {
      locked = acquireReasoningStateWriterLock({path: join(config.home, 'are-web-gateway.jsonl.objectives.jsonl'),
        owner_id: `disposable-consumed-recovery-${process.pid}`});
      if (!locked.ok) throw new Error('fixture-objective-lock-refused');
      const selectedStore = config.fail_after_terminal === true || config.fail_after_mutation === true ? {...store, append(event) {
        const result = store.append(event);
        if (result.ok && config.fail_after_terminal === true && event.content?.observation?.kind === 'dsh-turn-terminal-observed') {
          throw new Error('dsh-consumed-recovery.fixture-after-terminal-recovery');
        }
        if (result.ok && config.fail_after_mutation === true
          && ['dsh-queue-edit-observed', 'dsh-queue-remove-observed'].includes(event.content?.observation?.kind)) {
          throw new Error('dsh-consumed-recovery.fixture-after-mutation-recovery');
        }
        return result;
      }} : store;
      reply(await createDshConsumedRequestRecoveryOwner({session_store: selectedStore, native_persistence: native,
        workspace: config.workspace, preset_id: config.preset_id}).reconcile({...config.request, writer_lock: locked.lock}));
    } else throw new Error('fixture-mode-invalid');
  }
} finally {await lease?.release(); locked?.lock?.release(); store?.close(); await context.fiber.dispose();}
