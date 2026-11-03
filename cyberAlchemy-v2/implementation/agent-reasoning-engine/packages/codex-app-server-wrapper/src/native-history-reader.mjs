import {isRecord, nonEmptyString} from './canonical.mjs';

// Read-only persisted history. No resume, model entry, or ledger substitution.
const PAGE_SIZE = 32, MAX_PAGES = 32, MAX_TURNS = 256, MAX_BYTES = 1024 * 1024;
const identity = v => nonEmptyString(v) && v === v.trim() && Buffer.byteLength(v) <= 256;
const cursor = v => v === null || nonEmptyString(v) && Buffer.byteLength(v) <= 1024;
export function validRecoveryHistoryReadRequest(method, params) {
  if (!isRecord(params) || !identity(params.threadId)) return false;
  const keys = Object.keys(params).sort().join(',');
  return method === 'thread/read' ? keys === 'includeTurns,threadId' && params.includeTurns === true
    : method === 'thread/turns/list' && ['itemsView,limit,sortDirection,threadId', 'cursor,itemsView,limit,sortDirection,threadId'].includes(keys)
      && params.itemsView === 'full' && params.limit === PAGE_SIZE && params.sortDirection === 'asc'
      && (!Object.hasOwn(params, 'cursor') || params.cursor !== null && cursor(params.cursor));
}

export async function readCompleteNativeHistory({thread_id, request, assert_current, account_bytes = () => {}}) {
  if (!identity(thread_id) || typeof request !== 'function' || typeof assert_current !== 'function')
    throw Error('history.reader-input-invalid');
  let retainedBytes = 0;
  const read = async (method, params) => {
    assert_current(); const result = await request(method, params); assert_current();
    const bytes = Buffer.byteLength(JSON.stringify(result));
    if (retainedBytes + bytes > MAX_BYTES) throw Error('history.reader-byte-limit');
    account_bytes(retainedBytes + bytes); assert_current(); return {result, bytes};
  };
  const metadata = await read('thread/read', {threadId: thread_id, includeTurns: true});
  if (metadata.result?.thread?.id !== thread_id || !Array.isArray(metadata.result.thread.turns))
    throw Error('history.reader-thread-unverified');
  retainedBytes = metadata.bytes;
  const turns = [], ids = new Set();
  const append = rows => {
    for (const turn of rows) {
      if (!isRecord(turn) || !identity(turn.id) || ids.has(turn.id) || !Array.isArray(turn.items)
        || Object.hasOwn(turn, 'itemsView') && turn.itemsView !== 'full'
        || !['completed', 'interrupted', 'failed', 'inProgress'].includes(turn.status))
        throw Error('history.reader-turn-unverified');
      if (turns.length >= MAX_TURNS) throw Error('history.reader-turn-limit');
      ids.add(turn.id); turns.push(turn);
    }
  };
  if (metadata.result.thread.turns.length && metadata.result.thread.historyMode !== 'paginated' && !metadata.result.deprecationNotice) {
    append(metadata.result.thread.turns); assert_current(); return metadata.result;
  }
  let next = null;
  const seen = new Set();
  for (let index = 0; index < MAX_PAGES; index++) {
    const params = {threadId: thread_id, limit: PAGE_SIZE, sortDirection: 'asc', itemsView: 'full',
      ...(next === null ? {} : {cursor: next})};
    let page;
    try { page = await read('thread/turns/list', params); }
    catch (error) {
      // Older pinned servers can lack pagination. Only an actual unknown-method
      // response allows the already-read legacy snapshot; never a transport error.
      if (index === 0 && metadata.result.thread.historyMode !== 'paginated' && !metadata.result.deprecationNotice && error?.code === 'rpc.response-error'
        && error.details?.code === -32601) {append(metadata.result.thread.turns); assert_current(); return metadata.result;}
      throw error;
    }
    const value = page.result;
    if (!isRecord(value) || !Array.isArray(value.data) || value.data.length > PAGE_SIZE
      || !Object.hasOwn(value, 'nextCursor') || !cursor(value.nextCursor)
      || Object.keys(value).some(k => !['data', 'nextCursor', 'backwardsCursor'].includes(k))
      || Object.hasOwn(value, 'backwardsCursor') && !cursor(value.backwardsCursor))
      throw Error('history.reader-page-unverified');
    append(value.data);
    // Retain only the assembled snapshot, not previous page envelopes.
    retainedBytes = metadata.bytes + Buffer.byteLength(JSON.stringify(turns));
    account_bytes(retainedBytes); assert_current();
    if (value.nextCursor === null) return {...metadata.result, thread: {...metadata.result.thread, turns}};
    if (!value.data.length || seen.has(value.nextCursor)) throw Error('history.reader-cursor-unverified');
    seen.add(value.nextCursor); next = value.nextCursor;
  }
  throw Error('history.reader-page-limit');
}

// Open Questions: acceptance and remaining consumers are tracked by the ARE finishing DAG.
