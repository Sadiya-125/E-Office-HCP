import "server-only";
import { DatabaseSync } from "node:sqlite";
import { DB_PATH, ensureDirs } from "./config";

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
  status          TEXT NOT NULL DEFAULT 'pending',   -- pending | ticketed | discarded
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

CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);

-- Full-text index over every ticket field plus the complete OCR text. rowid = tickets.id
CREATE VIRTUAL TABLE IF NOT EXISTS tickets_fts USING fts5(
  ticket_no, requisition_no, subject, requested_by, addressed_to, department,
  reference_no, contact, description, tags, notes, extras, ocr_text,
  tokenize = 'porter unicode61 remove_diacritics 2'
);
`;

declare global {
  var __reqDb: DatabaseSync | undefined;
}

export function db(): DatabaseSync {
  if (!globalThis.__reqDb) {
    ensureDirs();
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
    globalThis.__reqDb = conn;
  }
  return globalThis.__reqDb;
}

/** Quick connectivity check used by /api/health. */
export function dbHealth() {
  const conn = db();
  const v = conn.prepare("SELECT sqlite_version() AS v").get() as { v: string };
  const fts = conn.prepare("SELECT COUNT(*) AS n FROM tickets_fts").get() as { n: number };
  return { path: DB_PATH, sqlite: v.v, indexedTickets: fts.n };
}

export function tx<T>(fn: () => T): T {
  const conn = db();
  conn.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    conn.exec("COMMIT");
    return out;
  } catch (e) {
    conn.exec("ROLLBACK");
    throw e;
  }
}

export function nextCounter(name: string): number {
  const row = db()
    .prepare(
      "INSERT INTO counters(name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1 RETURNING value",
    )
    .get(name) as { value: number };
  return row.value;
}
