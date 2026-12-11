import "server-only";
import { ACCEPTED_TYPES, LOW_CONFIDENCE, MAX_UPLOAD_BYTES } from "./config";
import { db, nextCounter, tx, type Db, type SqlValue } from "./db";
import { ocrPageImage, prepareDocument, type OcrLine } from "./ocr";
import { UserError, getScanRow, rowToScan, sniffMime } from "./scans";
import { delBlob, getBlob, putBlob, ticketFilePageKey, ticketFilePageOcrKey } from "./store";
import type {
  ExtraParam,
  FieldKey,
  ScanPage,
  Stats,
  Status,
  Ticket,
  TicketEvent,
  TicketFile,
  TicketListResponse,
} from "./types";
import { FIELD_DEFS, STATUSES } from "./types";

// ------------------------------------------------------------------ mapping

type TicketRow = {
  id: number;
  ticket_no: string;
  scan_id: number | null;
  status: Status;
  priority: string;
  requisition_no: string;
  subject: string;
  requested_by: string;
  addressed_to: string;
  department: string;
  reference_no: string;
  contact: string;
  description: string;
  document_date: string | null;
  scanned_at: string;
  created_at: string;
  updated_at: string;
  created_by: string;
  assigned_to: string;
  tags_json: string;
  notes: string;
  extras_json: string;
  ocr_confidence: number;
  needs_review: number;
  low_fields_json: string;
  file_name?: string | null;
  pages_json?: string | null;
  ocr_text?: string | null;
  snippet?: string | null;
};

/** Ticket fields the operator can edit, mapped to their columns. */
const COLUMNS = {
  requisitionNo: "requisition_no",
  subject: "subject",
  requestedBy: "requested_by",
  addressedTo: "addressed_to",
  department: "department",
  referenceNo: "reference_no",
  contact: "contact",
  description: "description",
  priority: "priority",
  documentDate: "document_date",
  status: "status",
  assignedTo: "assigned_to",
  notes: "notes",
} as const;
type EditableKey = keyof typeof COLUMNS;

function rowToTicket(r: TicketRow, withText = false): Ticket {
  return {
    id: r.id,
    ticketNo: r.ticket_no,
    scanId: r.scan_id,
    status: r.status,
    priority: r.priority,
    requisitionNo: r.requisition_no,
    subject: r.subject,
    requestedBy: r.requested_by,
    addressedTo: r.addressed_to,
    department: r.department,
    referenceNo: r.reference_no,
    contact: r.contact,
    description: r.description,
    documentDate: r.document_date,
    scannedAt: r.scanned_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    createdBy: r.created_by,
    assignedTo: r.assigned_to,
    tags: JSON.parse(r.tags_json),
    notes: r.notes,
    extras: JSON.parse(r.extras_json),
    ocrConfidence: r.ocr_confidence,
    needsReview: !!r.needs_review,
    lowConfidenceFields: JSON.parse(r.low_fields_json),
    fileName: r.file_name ?? "",
    fileUrl: r.scan_id ? `/api/scans/${r.scan_id}/file` : null,
    pages: r.pages_json ? (JSON.parse(r.pages_json) as ScanPage[]) : [],
    ...(withText ? { ocrText: r.ocr_text ?? "" } : {}),
    ...(r.snippet ? { snippet: r.snippet } : {}),
  };
}

const isoDate = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const str = (v: unknown, max = 2000) => (typeof v === "string" ? v.trim().slice(0, max) : "");

async function reindex(conn: Db, id: number) {
  const r = (await conn.get<TicketRow>(
    `SELECT t.*, s.ocr_text FROM tickets t LEFT JOIN scans s ON s.id = t.scan_id WHERE t.id = ?`,
    id,
  ))!;
  await conn.run("DELETE FROM tickets_fts WHERE rowid = ?", id);
  const extras = (JSON.parse(r.extras_json) as ExtraParam[]).map((e) => `${e.label} ${e.value}`).join(" ");
  // attached documents are part of the ticket's searchable text too
  const attachmentTexts = (
    await conn.all<{ ocr_text: string }>("SELECT ocr_text FROM ticket_files WHERE ticket_id = ? AND status = 'done' ORDER BY id", id)
  ).map((a) => a.ocr_text);
  const ocrText = [r.ocr_text, ...attachmentTexts].filter(Boolean).join("\n\n");
  await conn.run(
    `INSERT INTO tickets_fts (rowid, ticket_no, requisition_no, subject, requested_by, addressed_to, department,
       reference_no, contact, description, tags, notes, extras, ocr_text)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    r.ticket_no,
    r.requisition_no,
    r.subject,
    r.requested_by,
    r.addressed_to,
    r.department,
    r.reference_no,
    r.contact,
    r.description,
    (JSON.parse(r.tags_json) as string[]).join(" "),
    r.notes,
    extras,
    ocrText,
  );
}

async function logEvent(conn: Db, ticketId: number, actor: string, action: string, detail = "") {
  await conn.run(
    "INSERT INTO ticket_events (ticket_id, at, actor, action, detail) VALUES (?, ?, ?, ?, ?)",
    ticketId,
    new Date().toISOString(),
    actor,
    action,
    detail,
  );
}

// ------------------------------------------------------------------ create

export type CreateTicketInput = {
  scanId: number;
  fields: Partial<Record<FieldKey, string>>;
  extras?: ExtraParam[];
  tags?: string[];
  notes?: string;
  status?: string;
  assignedTo?: string;
  createdBy?: string;
  flagForReview?: boolean;
};

export async function createTicketFromScan(input: CreateTicketInput): Promise<Ticket> {
  const conn = await db();
  const scanRow = await getScanRow(conn, Number(input.scanId));
  if (!scanRow) throw new UserError("Scan not found", 404);
  if (scanRow.status !== "pending") throw new UserError("This scan has already been turned into a ticket or discarded.", 409);
  const scan = await rowToScan(conn, scanRow);

  const values = {} as Record<FieldKey, string>;
  const lowFields: FieldKey[] = [];
  for (const { key } of FIELD_DEFS) {
    const typed = input.fields[key];
    const value = typed === undefined ? scan.fields[key]?.value ?? "" : str(typed, key === "description" ? 4000 : 500);
    values[key] = value;
    const ocr = scan.fields[key];
    // accepted unchanged from OCR despite low confidence -> remember, show a warning on the ticket
    if (value && ocr?.source === "ocr" && ocr.value === value && (ocr.confidence ?? 100) < LOW_CONFIDENCE) {
      lowFields.push(key);
    }
  }
  const documentDate = isoDate(values.documentDate);
  const needsReview =
    !!input.flagForReview || !values.requisitionNo || !values.subject || !documentDate;
  const status = (STATUSES as readonly string[]).includes(input.status ?? "") ? input.status! : "New";
  const now = new Date().toISOString();
  const actor = str(input.createdBy, 100) || "Staff";
  const tags = (input.tags ?? []).map((t) => str(t, 40)).filter(Boolean).slice(0, 20);
  const extras = (input.extras ?? [])
    .map((e) => ({ label: str(e.label, 80), value: str(e.value, 300), confidence: e.confidence ?? null }))
    .filter((e) => e.label && e.value)
    .slice(0, 60);

  const id = await tx(async (txc) => {
    const year = new Date().getFullYear();
    const ticketNo = `REQ-${year}-${String(await nextCounter(txc, `ticket-${year}`)).padStart(5, "0")}`;
    const row = await txc.get<{ id: number }>(
      `INSERT INTO tickets (ticket_no, scan_id, status, priority, requisition_no, subject, requested_by, addressed_to,
         department, reference_no, contact, description, document_date, scanned_at, created_at, updated_at,
         created_by, assigned_to, tags_json, notes, extras_json, ocr_confidence, needs_review, low_fields_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      ticketNo,
      scan.id,
      status,
      values.priority || "Normal",
      values.requisitionNo,
      values.subject,
      values.requestedBy,
      values.addressedTo,
      values.department,
      values.referenceNo,
      values.contact,
      values.description,
      documentDate,
      scan.scannedAt,
      now,
      now,
      actor,
      str(input.assignedTo, 100),
      JSON.stringify(tags),
      str(input.notes, 4000),
      JSON.stringify(extras),
      scan.ocrConfidence,
      needsReview ? 1 : 0,
      JSON.stringify(lowFields),
    );
    await txc.run("UPDATE scans SET status = 'ticketed' WHERE id = ?", scan.id);
    const corrected = FIELD_DEFS.filter(
      (f) => scan.fields[f.key]?.value !== values[f.key] && values[f.key],
    ).map((f) => f.label);
    await logEvent(
      txc,
      row!.id,
      actor,
      "created",
      `Created from ${scan.fileName} (OCR confidence ${scan.ocrConfidence}%).` +
        (corrected.length ? ` Operator corrected: ${corrected.map((c) => c.replace(/\.$/, "")).join(", ")}.` : ""),
    );
    await reindex(txc, row!.id);
    return row!.id;
  });
  return (await getTicket(id))!;
}

// ------------------------------------------------------------------ read

export async function getTicket(id: number): Promise<(Ticket & { events: TicketEvent[]; attachments: TicketFile[] }) | null> {
  const conn = await db();
  const r = await conn.get<TicketRow>(
    `SELECT t.*, s.file_name, s.pages_json, s.ocr_text FROM tickets t
     LEFT JOIN scans s ON s.id = t.scan_id WHERE t.id = ?`,
    id,
  );
  if (!r) return null;
  const events = await conn.all<TicketEvent>(
    "SELECT id, at, actor, action, detail FROM ticket_events WHERE ticket_id = ? ORDER BY at DESC, id DESC",
    id,
  );
  const fileRows = await conn.all<TicketFileRow>(`SELECT ${TICKET_FILE_COLS} FROM ticket_files WHERE ticket_id = ? ORDER BY id`, id);
  const attachments = await Promise.all(fileRows.map((f) => rowToTicketFile(conn, f)));
  return { ...rowToTicket(r, true), events, attachments };
}

export type ListParams = {
  q?: string;
  status?: string;
  priority?: string;
  department?: string;
  docFrom?: string;
  docTo?: string;
  scanFrom?: string;
  scanTo?: string;
  needsReview?: string;
  noDocDate?: string;
  sort?: string;
  dir?: string;
  page?: string;
  pageSize?: string;
};

const SORTS: Record<string, string> = {
  scannedAt: "t.scanned_at",
  documentDate: "t.document_date",
  ticketNo: "t.id",
  requisitionNo: "t.requisition_no COLLATE NOCASE",
  subject: "t.subject COLLATE NOCASE",
  requestedBy: "t.requested_by COLLATE NOCASE",
  department: "t.department COLLATE NOCASE",
  status: "t.status",
  priority: `CASE t.priority WHEN 'Most Urgent' THEN 4 WHEN 'Immediate' THEN 3 WHEN 'Urgent' THEN 2 ELSE 1 END`,
  updatedAt: "t.updated_at",
  relevance: "bm25(tickets_fts, 4, 8, 6, 4, 2, 3, 6, 2, 1, 3, 1, 2, 1)",
};

/** Turn free text into a safe FTS5 query: every word must match, as a prefix. */
export function toFtsQuery(q: string): string | null {
  const terms = (q.match(/"[^"]+"|\S+/g) ?? [])
    .map((t) => t.replace(/"/g, "").trim())
    .filter((t) => /[\p{L}\p{N}]/u.test(t))
    .slice(0, 12);
  return terms.length ? terms.map((t) => `"${t}"*`).join(" ") : null;
}

/** Local-day bounds for scanned-date filters (scanned_at is stored as a UTC timestamp). */
const dayStart = (d: string) => new Date(`${d}T00:00:00`).toISOString();
const dayEnd = (d: string) => new Date(new Date(`${d}T00:00:00`).getTime() + 86_400_000).toISOString();

function buildWhere(p: ListParams, skip?: "status" | "priority" | "department") {
  const where: string[] = [];
  const args: (string | number)[] = [];
  const fts = p.q ? toFtsQuery(p.q) : null;
  if (fts) {
    where.push("tickets_fts MATCH ?");
    args.push(fts);
  }
  const multi = (col: string, v?: string) => {
    const list = (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!list.length) return;
    where.push(`${col} IN (${list.map(() => "?").join(",")})`);
    args.push(...list);
  };
  if (skip !== "status") multi("t.status", p.status);
  if (skip !== "priority") multi("t.priority", p.priority);
  if (skip !== "department") multi("t.department", p.department);
  const add = (sql: string, arg: string) => {
    where.push(sql);
    args.push(arg);
  };
  if (isoDate(p.docFrom)) add("t.document_date >= ?", p.docFrom!);
  if (isoDate(p.docTo)) add("t.document_date <= ?", p.docTo!);
  if (isoDate(p.scanFrom)) add("t.scanned_at >= ?", dayStart(p.scanFrom!));
  if (isoDate(p.scanTo)) add("t.scanned_at < ?", dayEnd(p.scanTo!));
  if (p.needsReview === "1") where.push("t.needs_review = 1");
  if (p.noDocDate === "1") where.push("t.document_date IS NULL");
  return {
    from: `FROM tickets t ${fts ? "JOIN tickets_fts ON tickets_fts.rowid = t.id" : ""} LEFT JOIN scans s ON s.id = t.scan_id`,
    where: where.length ? `WHERE ${where.join(" AND ")}` : "",
    args,
    fts,
  };
}

function orderBy(p: ListParams, fts: string | null) {
  const key = p.sort && SORTS[p.sort] && (p.sort !== "relevance" || fts) ? p.sort : fts ? "relevance" : "scannedAt";
  const dir = p.dir === "asc" ? "ASC" : p.dir === "desc" ? "DESC" : key === "relevance" ? "ASC" : "DESC";
  // undated documents always sort last
  const nulls = key === "documentDate" ? "t.document_date IS NULL, " : "";
  return `ORDER BY ${nulls}${SORTS[key]} ${dir}, t.id DESC`;
}

export async function listTickets(p: ListParams): Promise<TicketListResponse> {
  const conn = await db();
  const page = Math.max(1, Number(p.page) || 1);
  const pageSize = Math.min(200, Math.max(5, Number(p.pageSize) || 25));
  const { from, where, args, fts } = buildWhere(p);
  const snippet = fts ? `, snippet(tickets_fts, -1, '[[', ']]', '…', 14) AS snippet` : "";
  const rows = await conn.all<TicketRow>(
    `SELECT t.*, s.file_name, s.pages_json ${snippet} ${from} ${where} ${orderBy(p, fts)} LIMIT ? OFFSET ?`,
    ...args,
    pageSize,
    (page - 1) * pageSize,
  );
  const total = (await conn.get<{ n: number }>(`SELECT COUNT(*) AS n ${from} ${where}`, ...args))!.n;

  const facet = async (col: "status" | "priority" | "department") => {
    const w = buildWhere(p, col);
    const out: Record<string, number> = {};
    for (const r of await conn.all<{ k: string; n: number }>(
      `SELECT t.${col} AS k, COUNT(*) AS n ${w.from} ${w.where} GROUP BY t.${col} ORDER BY n DESC LIMIT 50`,
      ...w.args,
    )) {
      if (r.k) out[r.k] = r.n;
    }
    return out;
  };

  return {
    items: rows.map((r) => rowToTicket(r)),
    total,
    page,
    pageSize,
    facets: { status: await facet("status"), priority: await facet("priority"), department: await facet("department") },
  };
}

export async function exportTickets(p: ListParams): Promise<Ticket[]> {
  const conn = await db();
  const { from, where, args, fts } = buildWhere(p);
  const rows = await conn.all<TicketRow>(
    `SELECT t.*, s.file_name ${from} ${where} ${orderBy(p, fts)} LIMIT 20000`,
    ...args,
  );
  return rows.map((r) => rowToTicket(r));
}

// ------------------------------------------------------------------ update

export async function updateTicket(id: number, patch: Record<string, unknown>, actor = "Staff") {
  const conn = await db();
  const current = await conn.get<TicketRow>("SELECT * FROM tickets WHERE id = ?", id);
  if (!current) throw new UserError("Ticket not found", 404);
  const sets: string[] = [];
  const args: SqlValue[] = [];
  const changes: string[] = [];
  let statusChange: { from: string; to: string } | null = null;

  for (const [key, col] of Object.entries(COLUMNS) as [EditableKey, string][]) {
    if (!(key in patch)) continue;
    let value: string | null = str(patch[key], key === "description" || key === "notes" ? 4000 : 500);
    if (key === "documentDate") value = value ? isoDate(value) : null;
    if (key === "status" && !(STATUSES as readonly string[]).includes(value ?? "")) continue;
    const before = (current as unknown as Record<string, string | null>)[col];
    if ((before ?? "") === (value ?? "")) continue;
    sets.push(`${col} = ?`);
    args.push(value);
    if (key === "status") statusChange = { from: before ?? "", to: value ?? "" };
    changes.push(`${key}: “${(before ?? "").toString().slice(0, 60)}” → “${(value ?? "").slice(0, 60)}”`);
  }
  if (Array.isArray(patch.tags)) {
    const tags = patch.tags.map((t) => str(t, 40)).filter(Boolean).slice(0, 20);
    if (JSON.stringify(tags) !== current.tags_json) {
      sets.push("tags_json = ?");
      args.push(JSON.stringify(tags));
      changes.push(`tags: ${tags.join(", ") || "(none)"}`);
    }
  }
  if (Array.isArray(patch.extras)) {
    const extras = (patch.extras as ExtraParam[])
      .map((e) => ({ label: str(e?.label, 80), value: str(e?.value, 300), confidence: e?.confidence ?? null }))
      .filter((e) => e.label && e.value);
    if (JSON.stringify(extras) !== current.extras_json) {
      sets.push("extras_json = ?");
      args.push(JSON.stringify(extras));
      changes.push("additional parameters updated");
    }
  }
  if (typeof patch.needsReview === "boolean" && patch.needsReview !== !!current.needs_review) {
    sets.push("needs_review = ?");
    args.push(patch.needsReview ? 1 : 0);
    changes.push(patch.needsReview ? "flagged for review" : "marked as verified");
  }
  // a status change is worth a line in the notes: append to whatever the notes will be
  if (statusChange) {
    const base = "notes" in patch ? str(patch.notes, 4000) : (current.notes ?? "");
    const stamp = `Status changed: ${statusChange.from} → ${statusChange.to}`;
    const notes = base ? `${base}\n${stamp}` : stamp;
    const idx = sets.indexOf("notes = ?");
    if (idx >= 0) args[idx] = notes;
    else {
      sets.push("notes = ?");
      args.push(notes);
    }
  }
  if (!sets.length) return getTicket(id);

  await tx(async (txc) => {
    await txc.run(`UPDATE tickets SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`, ...args, new Date().toISOString(), id);
    for (const c of changes) await logEvent(txc, id, str(actor, 100) || "Staff", "updated", c);
    await reindex(txc, id);
  });
  return getTicket(id);
}

// ------------------------------------------------------------------ attachments

type TicketFileRow = {
  id: number;
  ticket_id: number;
  key: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  added_at: string;
  added_by: string;
  status: "processing" | "done";
  pages_json: string;
  ocr_text: string;
  ocr_confidence: number;
};

type TicketFilePageRow = {
  file_id: number;
  page: number;
  method: "text-layer" | "tesseract";
  status: "waiting" | "done";
  width: number;
  height: number;
  confidence: number;
  lines_json: string;
  display_key: string;
  ocr_key: string;
};

const TICKET_FILE_COLS =
  "id, ticket_id, key, file_name, mime_type, file_size, added_at, added_by, status, pages_json, ocr_text, ocr_confidence";

async function rowToTicketFile(conn: Db, r: TicketFileRow): Promise<TicketFile> {
  let progress: { done: number; total: number } | null = null;
  if (r.status === "processing") {
    const c = await conn.get<{ total: number; done: number }>(
      "SELECT COUNT(*) AS total, COALESCE(SUM(status = 'done'), 0) AS done FROM ticket_file_pages WHERE file_id = ?",
      r.id,
    );
    progress = { done: c?.done ?? 0, total: c?.total ?? 0 };
  }
  return {
    id: r.id,
    fileName: r.file_name,
    mimeType: r.mime_type,
    fileSize: r.file_size,
    addedAt: r.added_at,
    addedBy: r.added_by,
    status: r.status,
    progress,
    ocrText: r.ocr_text,
    pages: JSON.parse(r.pages_json) as ScanPage[],
  };
}

const attachmentPageUrl = (ticketId: number, fileId: number, page: number) => `/api/tickets/${ticketId}/files/${fileId}/pages/${page}`;

/** Store prepared pages of an attachment: display JPEGs, OCR PNGs, per-page rows. */
async function storeTicketFilePages(conn: Db, ticketId: number, fileId: number, fileName: string, prepared: Awaited<ReturnType<typeof prepareDocument>>) {
  const pages: ScanPage[] = [];
  for (const p of prepared) {
    const displayKey = ticketFilePageKey(fileId, p.page);
    const ocrKey = p.ocrImage ? ticketFilePageOcrKey(fileId, p.page) : "";
    await putBlob(displayKey, p.displayImage, "image/jpeg");
    if (p.ocrImage) await putBlob(ocrKey, p.ocrImage, "image/png");
    const done = p.method === "text-layer"; // digital-PDF text was read during rendering
    await conn.run(
      `INSERT INTO ticket_file_pages (file_id, page, method, status, width, height, confidence, lines_json, display_key, ocr_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      fileId,
      p.page,
      p.method,
      done ? "done" : "waiting",
      p.width,
      p.height,
      p.confidence,
      JSON.stringify(p.lines),
      displayKey,
      ocrKey,
    );
    pages.push({ page: p.page, width: p.width, height: p.height, method: p.method, confidence: p.confidence, imageUrl: attachmentPageUrl(ticketId, fileId, p.page), source: fileName });
  }
  await conn.run("UPDATE ticket_files SET pages_json = ? WHERE id = ?", JSON.stringify(pages), fileId);
}

/** Extra documents attached to a ticket after creation (corrected scan, sanction letter, …). */
export async function addTicketFile(
  ticketId: number,
  opts: { buffer: Buffer; fileName: string; actor?: string },
): Promise<TicketFile> {
  const conn = await db();
  const t = await conn.get<{ id: number }>("SELECT id FROM tickets WHERE id = ?", ticketId);
  if (!t) throw new UserError("Ticket not found", 404);
  const { buffer, fileName } = opts;
  if (!buffer.length) throw new UserError("The file is empty.");
  if (buffer.length > MAX_UPLOAD_BYTES) throw new UserError("The file is larger than 40 MB.", 413);
  const mime = sniffMime(buffer);
  if (!mime || !ACCEPTED_TYPES[mime]) throw new UserError("Unsupported file. Use PDF, JPG, PNG, TIFF, WEBP or BMP.", 415);

  // render + clean every page before storing anything, so an unreadable file leaves no row
  const prepared = await prepareDocument(buffer, mime);
  if (!prepared.length) throw new UserError("No readable pages in this document.", 415);

  const key = `tickets/${ticketId}/${Date.now()}-${fileName.replace(/[^\w.()-]+/g, "_").slice(-60)}`;
  await putBlob(key, buffer, mime);
  const { lastId } = await conn.run(
    "INSERT INTO ticket_files (ticket_id, key, file_name, mime_type, file_size, added_at, added_by, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'processing')",
    ticketId,
    key,
    fileName.slice(0, 200),
    mime,
    buffer.length,
    new Date().toISOString(),
    str(opts.actor, 100),
  );
  await storeTicketFilePages(conn, ticketId, lastId, fileName, prepared);

  const waiting = await conn.get<{ n: number }>("SELECT COUNT(*) AS n FROM ticket_file_pages WHERE file_id = ? AND status = 'waiting'", lastId);
  if (!waiting?.n) await finalizeTicketFile(conn, ticketId, lastId); // purely digital documents finish here

  await logEvent(conn, ticketId, str(opts.actor, 100) || "Staff", "file-added", `Attached ${fileName} (${prepared.length} page${prepared.length === 1 ? "" : "s"})`);
  return rowToTicketFile(conn, (await conn.get<TicketFileRow>(`SELECT ${TICKET_FILE_COLS} FROM ticket_files WHERE id = ?`, lastId))!);
}

/**
 * OCR pending pages of an attachment until `budgetMs` elapses. Repeat until the file's
 * status is "done" — same chunked pattern as processScan for function-time-limited hosts.
 */
export async function processTicketFile(ticketId: number, fileId: number, budgetMs = 25_000) {
  const conn = await db();
  const file = await conn.get<TicketFileRow>(`SELECT ${TICKET_FILE_COLS} FROM ticket_files WHERE ticket_id = ? AND id = ?`, ticketId, fileId);
  if (!file) throw new UserError("File not found", 404);

  if (file.status === "processing") {
    // attachments saved before per-page OCR have no page rows — prepare them on first pass
    const hasPages = await conn.get<{ n: number }>("SELECT COUNT(*) AS n FROM ticket_file_pages WHERE file_id = ?", fileId);
    if (!hasPages?.n) {
      const buf = await getBlob(file.key);
      const prepared = buf && (await prepareDocument(buf, file.mime_type).catch(() => []));
      if (prepared?.length) await storeTicketFilePages(conn, ticketId, fileId, file.file_name, prepared);
      else await conn.run("UPDATE ticket_files SET status = 'done' WHERE id = ?", fileId); // unreadable original: stop retrying
    }

    const t0 = Date.now();
    for (;;) {
      const page = await conn.get<TicketFilePageRow>(
        "SELECT * FROM ticket_file_pages WHERE file_id = ? AND status = 'waiting' ORDER BY page LIMIT 1",
        fileId,
      );
      if (!page) break;
      const png = page.ocr_key ? await getBlob(page.ocr_key) : null;
      const { lines, confidence } = png ? await ocrPageImage(png, page.page) : { lines: [], confidence: 0 };
      await conn.run(
        "UPDATE ticket_file_pages SET status = 'done', lines_json = ?, confidence = ? WHERE file_id = ? AND page = ?",
        JSON.stringify(lines),
        confidence,
        fileId,
        page.page,
      );
      if (Date.now() - t0 > budgetMs) break;
    }

    const c = (await conn.get<{ total: number; done: number }>(
      "SELECT COUNT(*) AS total, COALESCE(SUM(status = 'done'), 0) AS done FROM ticket_file_pages WHERE file_id = ?",
      fileId,
    ))!;
    if (c.done >= c.total) await finalizeTicketFile(conn, ticketId, fileId);
  }

  return { file: await rowToTicketFile(conn, (await conn.get<TicketFileRow>(`SELECT ${TICKET_FILE_COLS} FROM ticket_files WHERE id = ?`, fileId))!) };
}

/** Every page read: total up confidence, store the text and make it searchable on the ticket. */
async function finalizeTicketFile(conn: Db, ticketId: number, fileId: number) {
  const rows = await conn.all<TicketFilePageRow>("SELECT * FROM ticket_file_pages WHERE file_id = ? ORDER BY page", fileId);
  const pagesLines = rows.map((r) => JSON.parse(r.lines_json) as OcrLine[]);
  const text = pagesLines.map((pl) => pl.map((l) => l.text).join("\n")).join("\n\n");
  const allWords = pagesLines.flat().flatMap((l) => l.words);
  const confidence = allWords.length ? Math.round(allWords.reduce((s, w) => s + w.confidence, 0) / allWords.length) : 0;
  await conn.run("UPDATE ticket_files SET status = 'done', ocr_text = ?, ocr_confidence = ? WHERE id = ?", text, confidence, fileId);
  for (const r of rows) if (r.ocr_key) await delBlob(r.ocr_key);
  await reindex(conn, ticketId);
}

export async function getTicketFile(ticketId: number, fileId: number) {
  return (await db()).get<TicketFileRow>(`SELECT ${TICKET_FILE_COLS} FROM ticket_files WHERE ticket_id = ? AND id = ?`, ticketId, fileId);
}

export async function readTicketFile(key: string) {
  return getBlob(key);
}

/** Rendered page image of an attached document. */
export async function ticketFilePageImage(ticketId: number, fileId: number, page: number) {
  const row = await (await db()).get<{ display_key: string }>(
    `SELECT p.display_key FROM ticket_file_pages p JOIN ticket_files f ON f.id = p.file_id
     WHERE p.file_id = ? AND p.page = ? AND f.ticket_id = ?`,
    fileId,
    page,
    ticketId,
  );
  return row ? getBlob(row.display_key) : null;
}

export async function removeTicketFile(ticketId: number, fileId: number, actor?: string) {
  const conn = await db();
  const row = await getTicketFile(ticketId, fileId);
  if (!row) throw new UserError("File not found", 404);
  const pages = await conn.all<{ display_key: string; ocr_key: string }>("SELECT display_key, ocr_key FROM ticket_file_pages WHERE file_id = ?", fileId);
  await conn.run("DELETE FROM ticket_file_pages WHERE file_id = ?", fileId);
  await conn.run("DELETE FROM ticket_files WHERE id = ?", fileId);
  await delBlob(row.key);
  for (const p of pages) {
    await delBlob(p.display_key);
    if (p.ocr_key) await delBlob(p.ocr_key);
  }
  await logEvent(conn, ticketId, str(actor, 100) || "Staff", "file-removed", `Removed ${row.file_name}`);
  await reindex(conn, ticketId);
}

// ------------------------------------------------------------------ stats

export async function stats(): Promise<Stats> {
  const conn = await db();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const one = async (sql: string, ...a: string[]) => (await conn.get<{ n: number }>(sql, ...a))!.n;
  return {
    total: await one("SELECT COUNT(*) n FROM tickets"),
    open: await one("SELECT COUNT(*) n FROM tickets WHERE status <> 'Closed'"),
    scannedToday: await one("SELECT COUNT(*) n FROM tickets WHERE scanned_at >= ?", today.toISOString()),
    needsReview: await one("SELECT COUNT(*) n FROM tickets WHERE needs_review = 1"),
    pendingScans: await one("SELECT COUNT(*) n FROM scans WHERE status IN ('pending', 'processing')"),
  };
}
