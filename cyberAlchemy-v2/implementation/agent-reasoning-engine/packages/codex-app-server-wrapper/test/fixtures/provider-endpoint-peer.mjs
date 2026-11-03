// Disposable protocol peer only. No native harness, model, interpreter or service
// is started by this fixture. The token is supplied over test-process IPC only.
import {chmodSync} from 'node:fs';
import {createHmac} from 'node:crypto';
import {createServer} from 'node:net';
import {canonicalJson, digestValue} from '../../src/canonical.mjs';
import {createGatewayProviderHelloResponse, createGatewayProviderResponse, encodeGatewayProviderFrame,
  verifyGatewayProviderHello, verifyGatewayProviderRequest} from '../../src/gateway-provider-endpoint.mjs';

let server;
const sockets = new Set();
function semanticFixture() {
  const value = {purchase_age_days: 12, purchase_amount: 75, receipt_present: true, fraud_hold: false, final_sale: false};
  const source_digest = digestValue(value);
  return {owner_ref: 'commerce-policy-owner@local', created_at: '2026-07-23T12:00:00.000Z', as_of: '2026-07-23T12:05:00.000Z',
    observation_sources: [{source_ref: 'fixture://wrapper/refund-case', value, digest: source_digest}],
    observation_candidates: Object.entries(value).map(([field, v], index) => ({schema_version: 'are.observation-candidate/v1',
      candidate_id: `wrapper:candidate:${index}`, field, value: v, issuer_ref: 'commerce-policy-owner@local',
      source_ref: 'fixture://wrapper/refund-case', source_digest, validator_ref: 'wrapper-fixture-validator@1',
      temporal_scope: {observed_at: '2026-07-23T12:05:00.000Z'}, proposed_posture: 'admitted'})),
    challenge_state: {required_lanes: [{lane_id: 'owner-policy-challenge', status: 'closed', attempt_count: 1}]}};
}
process.on('message', async config => {
  if (config.stop) {for (const socket of sockets) socket.destroy(); server?.close(() => process.exit(0)); return;}
  const {socket_path, token, selection_digest, row, behavior = 'normal'} = config;
  server = createServer(socket => {
    sockets.add(socket); socket.on('error', () => {}); socket.once('close', () => sockets.delete(socket));
    let hello, buffer = '';
    process.send({kind: 'connection'});
    socket.on('data', chunk => {
      buffer += chunk.toString('utf8');
      if (!buffer.endsWith('\n')) return;
      const text = buffer; buffer = '';
      try {
        const frame = JSON.parse(text);
        if (!hello) {
          if (!verifyGatewayProviderHello(frame, {token, selection_digest, consumer_id: row.consumer_id,
            lane: row.lane, provider_kind: frame.provider_kind}) || !row.providers.includes(frame.provider_kind)) {
            socket.destroy(); return;
          }
          hello = frame;
          process.send({kind: 'hello', has_input: Object.hasOwn(frame, 'input'), token_on_wire: text.includes(token)});
          if (behavior === 'stall-hello') return;
          const response = createGatewayProviderHelloResponse(hello, token);
          if (behavior === 'bad-auth' || behavior === 'dsh-semantic-bad-auth' && frame.provider_kind === 'semantic_input_provider') {
            socket.end(encodeGatewayProviderFrame({...response, signature: '0'.repeat(64)})); return;
          }
          socket.write(encodeGatewayProviderFrame(response));
          return;
        }
        if (!verifyGatewayProviderRequest(frame, {hello, token})) {socket.destroy(); return;}
        process.send({kind: 'request', provider_kind: frame.provider_kind, input: frame.input, token_on_wire: text.includes(token)});
        if (behavior === 'stall-response' || behavior === 'dsh-semantic-stall' && frame.provider_kind === 'semantic_input_provider') return;
        const result = behavior.startsWith('dsh-semantic-')
          ? frame.provider_kind === 'objective_provider'
            ? {transition: 'new', objective: {description: 'Research refund eligibility'}, evidence_span: {start: 0, end: frame.input.request.length}}
            : frame.provider_kind === 'semantic_input_provider'
              ? {...semanticFixture(), ...(behavior === 'dsh-semantic-foreign' ? {owner_ref: 'foreign'} : {})}
              : frame.provider_kind === 'correction_provider' ? 'none'
                : {objective: frame.input.objective_hint, target: 'offline refund eligibility', disposition: 'act'}
          : behavior === 'dsh-intent-candidate'
          ? frame.provider_kind === 'objective_provider'
            ? {transition: 'new', objective: {description: 'explain ARE routing architecture'},
              evidence_span: {start: 0, end: frame.input.request.length}}
            : frame.provider_kind === 'correction_provider' ? 'omitted-constraint'
              : {objective: frame.input.objective_hint, target: 'offline DSH routing explanation', disposition: 'act',
                surface_requirements: ['retain the gateway ownership distinction']}
          : behavior === 'objective-candidate'
          ? {transition: 'new', objective: {description: 'explain ARE routing architecture'},
            evidence_span: {start: 0, end: frame.input.request.length}}
          : behavior === 'intent-candidate'
          ? frame.provider_kind === 'correction_provider' ? 'none'
            : {objective: frame.input.objective_hint ?? frame.input.request, target: 'offline-fixture', disposition: 'act'}
          : {fixture: true, provider_kind: frame.provider_kind, input: frame.input};
        let response = createGatewayProviderResponse(frame, result, token);
        if (['wrong-nonce', 'wrong-input', 'wrong-request', 'wrong-scope'].includes(behavior)) {
          const {signature, ...material} = response;
          if (behavior === 'wrong-nonce') material.nonce = '0'.repeat(64);
          if (behavior === 'wrong-input') material.input_digest = '0'.repeat(64);
          if (behavior === 'wrong-request') material.request_id = '0'.repeat(64);
          if (behavior === 'wrong-scope') material.consumer_id = 'codex:other';
          response = {...material, signature: createHmac('sha256', token).update(canonicalJson(material)).digest('hex')};
        }
        if (behavior === 'oversized') {socket.end('x'.repeat(65536)); return;}
        if (behavior === 'malformed') {socket.end('{\n'); return;}
        if (behavior === 'duplicate-key') {socket.end(canonicalJson(response).replace('{', '{"schema_version":"ignored",') + '\n'); return;}
        if (behavior === 'trailing') {
          socket.write(encodeGatewayProviderFrame(response));
          setTimeout(() => {if (!socket.destroyed) socket.end('{}\n');}, 15);
          return;
        }
        if (behavior === 'no-eof') {socket.write(encodeGatewayProviderFrame(response)); return;}
        if (behavior === 'slow-chunks') {
          const bytes = encodeGatewayProviderFrame(response);
          let offset = 0;
          const timer = setInterval(() => {
            if (socket.destroyed) {clearInterval(timer); return;}
            socket.write(bytes.subarray(offset, ++offset));
            if (offset === bytes.length) {clearInterval(timer); socket.end();}
          }, 10);
          return;
        }
        socket.end(encodeGatewayProviderFrame(response));
      } catch {socket.destroy();}
    });
  });
  server.on('error', () => process.exit(2));
  server.listen(socket_path, () => {
    if (process.platform !== 'win32') chmodSync(socket_path, 0o600);
    process.send({kind: 'ready'});
  });
});
process.on('disconnect', () => {for (const socket of sockets) socket.destroy(); server?.close();});
