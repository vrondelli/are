import {createHash} from "node:crypto";
import {mkdirSync, statSync} from "node:fs";
import {dirname, resolve} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {pathToFileURL} from "node:url";

const STORE_SCHEMA = "are.evolution-sqlite-ledger-store/v1";
const MAX_BATCH_ENTRIES = 256;
const MAX_BATCH_BYTES = 64 * 1024 * 1024;
const ENTRY_KEY = /^(?:objects\/sha256\/[a-f0-9]{2}\/[a-f0-9]{62}|ledgers\/(?:events|receipts|commits|artifacts)\/[a-zA-Z0-9._-]{1,256}\.json)$/u;
const startupFailures = new WeakMap();
const STARTUP_REASONS = new Set(["EVOLUTION_SQLITE_LEDGER_WAL_UNAVAILABLE", "EVOLUTION_SQLITE_LEDGER_SYNC_UNAVAILABLE",
  "EVOLUTION_SQLITE_LEDGER_SCHEMA_INCOMPATIBLE", "EVOLUTION_SQLITE_LEDGER_CORRUPT", "EVOLUTION_SQLITE_LEDGER_SNAPSHOT_UNAVAILABLE"]);
const nativeCode = error => typeof error?.code === "string" && /^[A-Z0-9_]{1,64}$/.test(error.code) ? error.code : null;

// The original exception keeps its identity. Its private association retains an
// uncertain native handle while the exception is owned by a held caller; only
// bounded facts, never that handle or raw exception text, cross this accessor.
export function describeSqliteEvolutionLedgerStartupFailure(error) {
  return error !== null && (typeof error === "object" || typeof error === "function")
    ? startupFailures.get(error)?.report ?? null : null;
}

function rememberStartupFailure(error, report, database = null) {
  if (error !== null && (typeof error === "object" || typeof error === "function"))
    startupFailures.set(error, {report: Object.freeze(report), database});
}

function entryKey(value) {
  if (typeof value !== "string" || !ENTRY_KEY.test(value)) throw new TypeError("EVOLUTION_SQLITE_LEDGER_KEY_INVALID");
  return value;
}

function entryBytes(value) {
  if (!Buffer.isBuffer(value) || value.length === 0) throw new TypeError("EVOLUTION_SQLITE_LEDGER_BYTES_INVALID");
  return value;
}

function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function openSqliteEvolutionLedgerStore({path, read_only = false, immutable_read = false, fault_injector = null} = {}) {
  if (typeof path !== "string" || path.trim().length === 0) throw new TypeError("EVOLUTION_SQLITE_LEDGER_PATH_REQUIRED");
  if (typeof read_only !== "boolean") throw new TypeError("EVOLUTION_SQLITE_LEDGER_READ_ONLY_INVALID");
  if (typeof immutable_read !== "boolean" || immutable_read && !read_only)
    throw new TypeError("EVOLUTION_SQLITE_LEDGER_IMMUTABLE_READ_INVALID");
  if (fault_injector !== null && typeof fault_injector !== "function") throw new TypeError("EVOLUTION_SQLITE_LEDGER_FAULT_INJECTOR_INVALID");
  const absolutePath = resolve(path);
  let database;
  let snapshot;
  const walEmpty = () => {
    try { return statSync(`${absolutePath}-wal`).size === 0; }
    catch (error) { return error?.code === "ENOENT"; }
  };
  function confirmSnapshot() {
    if (!immutable_read) return;
    const current = statSync(absolutePath);
    if (!current.isFile() || !walEmpty() || !snapshot
      || ["dev", "ino", "size", "mtimeMs", "ctimeMs"].some(key => current[key] !== snapshot[key]))
      throw new Error("EVOLUTION_SQLITE_LEDGER_SNAPSHOT_UNAVAILABLE");
  }
  let stage = read_only ? "open" : "layout";
  try {
    if (!read_only) mkdirSync(dirname(absolutePath), {recursive: true, mode: 0o700});
    if (immutable_read) {
      stage = "snapshot-check";
      snapshot = statSync(absolutePath);
      confirmSnapshot();
    }
    stage = "open";
    const location = immutable_read ? pathToFileURL(absolutePath) : absolutePath;
    if (immutable_read) location.searchParams.set("immutable", "1");
    database = new DatabaseSync(location, {readOnly: read_only});
  } catch (error) {
    rememberStartupFailure(error, {stage, read_only, database_opened: false, database_closed: null,
      initialization_confirmed: false, operation_status: "threw", operation_error_code: nativeCode(error),
      operation_reason: "sqlite-ledger.startup-operation-failed", close_error_code: null, ledger_commit: "not-attempted"});
    throw error;
  }
  let closed = false;
  let closeUnconfirmed = false;
  try {
    if (!read_only) {
      stage = "journal-mode";
      const journalMode = database.prepare("PRAGMA journal_mode=WAL").get()?.journal_mode;
      if (journalMode !== "wal") throw new Error("EVOLUTION_SQLITE_LEDGER_WAL_UNAVAILABLE");
      stage = "synchronous";
      database.exec("PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;");
      if (database.prepare("PRAGMA synchronous").get()?.synchronous !== 2) throw new Error("EVOLUTION_SQLITE_LEDGER_SYNC_UNAVAILABLE");
      stage = "schema-create";
      database.exec("CREATE TABLE IF NOT EXISTS ledger_entries (entry_key TEXT PRIMARY KEY, content BLOB NOT NULL, sha256 TEXT NOT NULL) WITHOUT ROWID; CREATE TABLE IF NOT EXISTS ledger_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;");
      stage = "schema-version";
      const metadata = database.prepare("SELECT value FROM ledger_meta WHERE key='schema_version'").get()?.value;
      if (metadata === undefined) database.prepare("INSERT INTO ledger_meta(key,value) VALUES ('schema_version',?)").run(STORE_SCHEMA);
      else if (metadata !== STORE_SCHEMA) throw new Error("EVOLUTION_SQLITE_LEDGER_SCHEMA_INCOMPATIBLE");
    } else {
      stage = "schema-version";
      const metadata = database.prepare("SELECT value FROM ledger_meta WHERE key='schema_version'").get()?.value;
      if (metadata !== STORE_SCHEMA) throw new Error("EVOLUTION_SQLITE_LEDGER_SCHEMA_INCOMPATIBLE");
    }
    stage = "integrity-check";
    if (database.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok") throw new Error("EVOLUTION_SQLITE_LEDGER_CORRUPT");
    if (immutable_read) { stage = "snapshot-check"; confirmSnapshot(); }
  } catch (error) {
    let databaseClosed = false;
    let closeError;
    try { database.close(); databaseClosed = true; }
    catch (failure) { closeError = failure; }
    rememberStartupFailure(error, {stage, read_only, database_opened: true, database_closed: databaseClosed,
      initialization_confirmed: false, operation_status: "threw", operation_error_code: nativeCode(error),
      operation_reason: STARTUP_REASONS.has(error?.message) ? error.message : "sqlite-ledger.startup-operation-failed",
      close_error_code: nativeCode(closeError), ledger_commit: "not-attempted"}, databaseClosed ? null : database);
    throw error;
  }

  function assertOpen() {
    if (closed || closeUnconfirmed) throw new Error("EVOLUTION_SQLITE_LEDGER_CLOSED");
    confirmSnapshot();
  }

  function read(key, {maximum_bytes = null} = {}) {
    assertOpen();
    const validKey = entryKey(key);
    if (maximum_bytes !== null && (!Number.isSafeInteger(maximum_bytes) || maximum_bytes < 1 || maximum_bytes > MAX_BATCH_BYTES))
      throw new TypeError("EVOLUTION_SQLITE_LEDGER_READ_LIMIT_INVALID");
    // Do not materialize an oversized BLOB in JavaScript before rejecting it.
    const row = maximum_bytes === null
      ? database.prepare("SELECT content,sha256 FROM ledger_entries WHERE entry_key=?").get(validKey)
      : database.prepare("SELECT length(content) AS byte_length, CASE WHEN length(content)<=? THEN content ELSE NULL END AS content,sha256 FROM ledger_entries WHERE entry_key=?").get(maximum_bytes, validKey);
    if (!row) return null;
    if (maximum_bytes !== null && row.byte_length > maximum_bytes) throw new Error("EVOLUTION_SQLITE_LEDGER_READ_LIMIT_EXCEEDED");
    const bytes = Buffer.from(row.content);
    if (digest(bytes) !== row.sha256 || (validKey.startsWith("objects/sha256/")
      && validKey.slice("objects/sha256/".length).replace("/", "") !== row.sha256)) {
      throw new Error("EVOLUTION_SQLITE_LEDGER_ENTRY_CORRUPT");
    }
    return bytes;
  }

  function list(prefix) {
    assertOpen();
    if (typeof prefix !== "string" || !/^(?:objects\/sha256\/|ledgers\/(?:events|receipts|commits|artifacts)\/)$/u.test(prefix)) {
      throw new TypeError("EVOLUTION_SQLITE_LEDGER_PREFIX_INVALID");
    }
    return database.prepare("SELECT entry_key FROM ledger_entries WHERE entry_key>=? AND entry_key<? ORDER BY entry_key")
      .all(prefix, `${prefix}\uffff`).map((row) => row.entry_key);
  }

  function writeBatch(entries) {
    assertOpen();
    if (read_only) throw new Error("EVOLUTION_SQLITE_LEDGER_READ_ONLY");
    if (!Array.isArray(entries) || entries.length < 1 || entries.length > MAX_BATCH_ENTRIES) throw new TypeError("EVOLUTION_SQLITE_LEDGER_BATCH_INVALID");
    const seen = new Set();
    let totalBytes = 0;
    const normalized = entries.map((entry) => {
      const key = entryKey(entry?.key);
      const bytes = entryBytes(entry?.bytes);
      if (seen.has(key)) throw new TypeError("EVOLUTION_SQLITE_LEDGER_DUPLICATE_KEY");
      seen.add(key);
      totalBytes += bytes.length;
      if (totalBytes > MAX_BATCH_BYTES) throw new TypeError("EVOLUTION_SQLITE_LEDGER_BATCH_TOO_LARGE");
      const sha256 = digest(bytes);
      if (key.startsWith("objects/sha256/")
        && key.slice("objects/sha256/".length).replace("/", "") !== sha256) {
        throw new TypeError("EVOLUTION_SQLITE_LEDGER_OBJECT_DIGEST_MISMATCH");
      }
      return {key, bytes, sha256};
    });
    let created = 0;
    database.exec("BEGIN IMMEDIATE");
    try {
      const find = database.prepare("SELECT content,sha256 FROM ledger_entries WHERE entry_key=?");
      const insert = database.prepare("INSERT INTO ledger_entries(entry_key,content,sha256) VALUES (?,?,?)");
      for (const entry of normalized) {
        const prior = find.get(entry.key);
        if (prior) {
          if (prior.sha256 !== entry.sha256 || !Buffer.from(prior.content).equals(entry.bytes)) {
            throw new Error("EVOLUTION_SQLITE_LEDGER_CONTENT_CONFLICT");
          }
        } else {
          insert.run(entry.key, entry.bytes, entry.sha256);
          created += 1;
        }
      }
      fault_injector?.("before-commit");
      database.exec("COMMIT");
    } catch (error) {
      try { database.exec("ROLLBACK"); } catch {}
      throw error;
    }
    fault_injector?.("after-commit");
    return Object.freeze({created, replayed: normalized.length - created});
  }

  return Object.freeze({schema_version: STORE_SCHEMA, read_only, read, list, writeBatch,
    confirmReadSnapshot() { assertOpen(); },
    close() {
      if (closed) return;
      closeUnconfirmed = true;
      database.close();
      closed = true;
      closeUnconfirmed = false;
    }});
}
