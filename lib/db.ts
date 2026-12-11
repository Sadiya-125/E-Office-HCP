import "server-only";
import fs from "node:fs";
import path from "node:path";
import { DB_PATH, REMOTE_DB, TURSO_TOKEN, TURSO_URL, ensureDirs } from "./config";

const SCHEMA = /* sql */ `

-- One row per scanned/uploaded document, before and after it becomes a ticket.
CREATE TABLE IF NOT EXISTS scans (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  file_name       TEXT NOT NULL,
  mime_type       TEXT NOT NULL,
  file_size       INTEGER NOT NULL,
  sha256          TEXT NOT NULL,
  stored_path     TEXT NOT NULL,
  source          TEXT NOT NULL DEFAULT 'upload',
  status          TEXT NOT NULL DEFAULT 'pending',   -- processing | pending | ticketed | discarded
  scanned_at      TEXT NOT NULL,                     -- when the paper was scanned / uploaded
  ocr_text        TEXT NOT NULL DEFAULT '',
  ocr_confidence  REAL NOT NULL DEFAULT 0,
  ocr_engine      TEXT NOT NULL DEFAULT '',
  processing_ms   INTEGER NOT NULL DEFAULT 0,
  pages_json      TEXT NOT NULL DEFAULT '[]',
  low_words_json  TEXT NOT NULL DEFAULT '[]',
  fields_json     TEXT NOT NULL DEFAULT '{}',
  extras_json     TEXT NOT NULL DEFAULT '[]',
  dates_json      TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS scans_status ON scans(status, scanned_at);
CREATE INDEX IF NOT EXISTS scans_sha ON scans(sha256);

-- Per-page OCR state. Splitting work by page lets a long document be processed across
-- several short requests, which is what a function-time-limited host (Vercel) allows.
CREATE TABLE IF NOT EXISTS scan_pages (
  scan_id     INTEGER NOT NULL REFERENCES scans(id),
  page        INTEGER NOT NULL,
  method      TEXT NOT NULL,                        -- tesseract | text-layer
  status      TEXT NOT NULL DEFAULT 'waiting',      -- waiting | done
  width       INTEGER NOT NULL DEFAULT 0,
  height      INTEGER NOT NULL DEFAULT 0,
  confidence  REAL NOT NULL DEFAULT 0,
  lines_json  TEXT NOT NULL DEFAULT '[]',
  display_key TEXT NOT NULL DEFAULT '',             -- blob store key for the page image shown to the operator
  ocr_key     TEXT NOT NULL DEFAULT '',             -- blob store key for the cleaned-up image Tesseract reads
  PRIMARY KEY (scan_id, page)
);

-- File blobs. Only used where there is no persistent filesystem (serverless + remote DB);
-- otherwise originals and page images live under DATA_DIR and this table stays empty.
CREATE TABLE IF NOT EXISTS files (
  key  TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  data BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS tickets (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_no       TEXT NOT NULL UNIQUE,
  scan_id         INTEGER REFERENCES scans(id),
  status          TEXT NOT NULL DEFAULT 'New',
  priority        TEXT NOT NULL DEFAULT 'Normal',
  requisition_no  TEXT NOT NULL DEFAULT '',
  subject         TEXT NOT NULL DEFAULT '',
  requested_by    TEXT NOT NULL DEFAULT '',
  addressed_to    TEXT NOT NULL DEFAULT '',
  department      TEXT NOT NULL DEFAULT '',
  reference_no    TEXT NOT NULL DEFAULT '',
  contact         TEXT NOT NULL DEFAULT '',
  description     TEXT NOT NULL DEFAULT '',
  document_date   TEXT,                              -- date on the paper (yyyy-mm-dd)
  scanned_at      TEXT NOT NULL,                     -- date/time it was scanned
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  created_by      TEXT NOT NULL DEFAULT '',
  assigned_to     TEXT NOT NULL DEFAULT '',
  tags_json       TEXT NOT NULL DEFAULT '[]',
  notes           TEXT NOT NULL DEFAULT '',
  extras_json     TEXT NOT NULL DEFAULT '[]',
  ocr_confidence  REAL NOT NULL DEFAULT 0,
  needs_review    INTEGER NOT NULL DEFAULT 0,
  low_fields_json TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS tickets_scanned ON tickets(scanned_at);
CREATE INDEX IF NOT EXISTS tickets_docdate ON tickets(document_date);
CREATE INDEX IF NOT EXISTS tickets_status ON tickets(status);
CREATE INDEX IF NOT EXISTS tickets_dept ON tickets(department);

CREATE TABLE IF NOT EXISTS ticket_events (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL REFERENCES tickets(id),
  at        TEXT NOT NULL,
  actor     TEXT NOT NULL DEFAULT '',
  action    TEXT NOT NULL,
  detail    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS events_ticket ON ticket_events(ticket_id, at);

-- Extra documents attached to a ticket after it was created (a corrected scan,
-- a sanction letter, a second page that arrived separately).
CREATE TABLE IF NOT EXISTS ticket_files (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id  INTEGER NOT NULL REFERENCES tickets(id),
  key        TEXT NOT NULL,                          -- blob store key
  file_name  TEXT NOT NULL,
  mime_type  TEXT NOT NULL,
  file_size  INTEGER NOT NULL,
  added_at   TEXT NOT NULL,
  added_by   TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'processing',     -- processing | done
  pages_json TEXT NOT NULL DEFAULT '[]',
  ocr_text   TEXT NOT NULL DEFAULT '',
  ocr_confidence REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ticket_files_ticket ON ticket_files(ticket_id);

-- Per-page OCR state for attached documents (mirrors scan_pages): attachments are
-- read a few pages per request so long PDFs stay inside function-time limits.
CREATE TABLE IF NOT EXISTS ticket_file_pages (
  file_id     INTEGER NOT NULL REFERENCES ticket_files(id),
  page        INTEGER NOT NULL,
  method      TEXT NOT NULL,                        -- tesseract | text-layer
  status      TEXT NOT NULL DEFAULT 'waiting',      -- waiting | done
  width       INTEGER NOT NULL DEFAULT 0,
  height      INTEGER NOT NULL DEFAULT 0,
  confidence  REAL NOT NULL DEFAULT 0,
  lines_json  TEXT NOT NULL DEFAULT '[]',
  display_key TEXT NOT NULL DEFAULT '',
  ocr_key     TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (file_id, page)
);

CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);

-- Full-text index over every ticket field plus the complete OCR text. rowid = tickets.id
CREATE VIRTUAL TABLE IF NOT EXISTS tickets_fts USING fts5(
  ticket_no, requisition_no, subject, requested_by, addressed_to, department,
  reference_no, contact, description, tags, notes, extras, ocr_text,
  tokenize = 'porter unicode61 remove_diacritics 2'
);
`;

// ---------------------------------------------------------------- async facade

export type SqlValue = null | string | number | bigint | Uint8Array | ArrayBuffer;

/**
 * Async, driver-agnostic subset of SQLite (positional `?` parameters). Every caller goes
 * through this so the same code runs on the built-in node:sqlite file locally and on a
 * remote libSQL database (Turso) on serverless hosts.
 */
export interface Db {
  get<T>(sql: string, ...args: SqlValue[]): Promise<T | undefined>;
  all<T>(sql: string, ...args: SqlValue[]): Promise<T[]>;
  run(sql: string, ...args: SqlValue[]): Promise<{ changes: number; lastId: number }>;
}

type LibsqlClient = import("@libsql/client").Client;

declare global {
  var __reqDb: Db | undefined;
  var __libsqlClient: LibsqlClient | undefined;
}

async function localDb(): Promise<Db> {
  ensureDirs();
  // dynamic import keeps node:sqlite out of remote-only deployments
  const { DatabaseSync } = await import("node:sqlite");
  // timeout: wait up to 10 s for a lock held by another process (a second server, a backup
  // tool) instead of failing at once with "database is locked".
  const conn = new DatabaseSync(DB_PATH, { timeout: 10_000 });
  try {
    conn.exec("PRAGMA busy_timeout = 10000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    conn.exec(SCHEMA);
  } catch (e) {
    conn.close();
    throw new Error(`Could not open the database at ${DB_PATH}: ${(e as Error).message}`);
  }
  return {
    get: <T,>(sql: string, ...args: SqlValue[]) =>
      Promise.resolve(conn.prepare(sql).get(...(args as never[])) as T | undefined),
    all: <T,>(sql: string, ...args: SqlValue[]) => Promise.resolve(conn.prepare(sql).all(...(args as never[])) as T[]),
    run: async (sql, ...args) => {
      const r = conn.prepare(sql).run(...(args as never[]));
      return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) };
    },
  };
}

async function remoteDb(): Promise<Db> {
  // a file: URL needs its parent directory to exist — the driver won't create it
  if (TURSO_URL!.startsWith("file:")) {
    const p = TURSO_URL!.slice(5).split("?")[0];
    if (p) fs.mkdirSync(path.dirname(path.resolve(p)), { recursive: true });
  }
  const { createClient } = await import("@libsql/client");
  const client = createClient({ url: TURSO_URL!, authToken: TURSO_TOKEN });
  globalThis.__libsqlClient = client;
  try {
    await client.executeMultiple(SCHEMA);
  } catch (e) {
    throw new Error(`Could not reach or initialise the remote database (${TURSO_URL}): ${(e as Error).message}`);
  }
  return {
    get: async <T,>(sql: string, ...args: SqlValue[]) => (await client.execute({ sql, args })).rows[0] as T | undefined,
    all: async <T,>(sql: string, ...args: SqlValue[]) => (await client.execute({ sql, args })).rows as T[],
    run: async (sql, ...args) => {
      const r = await client.execute({ sql, args });
      return { changes: r.rowsAffected, lastId: Number(r.lastInsertRowid ?? 0) };
    },
  };
}

export async function db(): Promise<Db> {
  if (!globalThis.__reqDb) {
    globalThis.__reqDb = REMOTE_DB ? await remoteDb() : await localDb();
    await migrate(globalThis.__reqDb);
  }
  return globalThis.__reqDb;
}

/**
 * Columns added after the first deployments — CREATE TABLE IF NOT EXISTS leaves
 * existing tables untouched, so older databases get them via ALTER TABLE here.
 */
async function migrate(conn: Db) {
  const cols = new Set((await conn.all<{ name: string }>("PRAGMA table_info(ticket_files)")).map((c) => c.name));
  const adds: [string, string][] = [
    ["status", "TEXT NOT NULL DEFAULT 'processing'"],
    ["pages_json", "TEXT NOT NULL DEFAULT '[]'"],
    ["ocr_text", "TEXT NOT NULL DEFAULT ''"],
    ["ocr_confidence", "REAL NOT NULL DEFAULT 0"],
  ];
  for (const [col, def] of adds) if (!cols.has(col)) await conn.run(`ALTER TABLE ticket_files ADD COLUMN ${col} ${def}`);
}

/**
 * Run fn inside one write transaction. The `Db` passed to fn is bound to that
 * transaction — helpers must use it (not a fresh `db()` call) or their statements
 * would land outside the transaction.
 */
export async function tx<T>(fn: (conn: Db) => Promise<T>): Promise<T> {
  await db(); // make sure the connection (and remote client) exists
  if (REMOTE_DB) {
    const client = globalThis.__libsqlClient!;
    const trx = await client.transaction("write");
    const conn: Db = {
      get: async <T,>(sql: string, ...args: SqlValue[]) => (await trx.execute({ sql, args })).rows[0] as T | undefined,
      all: async <T,>(sql: string, ...args: SqlValue[]) => (await trx.execute({ sql, args })).rows as T[],
      run: async (sql, ...args) => {
        const r = await trx.execute({ sql, args });
        return { changes: r.rowsAffected, lastId: Number(r.lastInsertRowid ?? 0) };
      },
    };
    try {
      const out = await fn(conn);
      await trx.commit();
      return out;
    } catch (e) {
      await trx.rollback().catch(() => {});
      throw e;
    }
  }
  const conn = await db();
  await conn.run("BEGIN IMMEDIATE");
  try {
    const out = await fn(conn);
    await conn.run("COMMIT");
    return out;
  } catch (e) {
    await conn.run("ROLLBACK").catch(() => {});
    throw e;
  }
}

/** Quick connectivity check used by /api/health. */
export async function dbHealth() {
  const conn = await db();
  const v = await conn.get<{ v: string }>("SELECT sqlite_version() AS v");
  const fts = await conn.get<{ n: number }>("SELECT COUNT(*) AS n FROM tickets_fts");
  return {
    engine: REMOTE_DB ? "libsql" : "sqlite",
    path: REMOTE_DB ? TURSO_URL : DB_PATH,
    sqlite: v?.v,
    indexedTickets: fts?.n ?? 0,
  };
}

export async function nextCounter(conn: Db, name: string): Promise<number> {
  const row = await conn.get<{ value: number }>(
    "INSERT INTO counters(name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1 RETURNING value",
    name,
  );
  return row!.value;
}
